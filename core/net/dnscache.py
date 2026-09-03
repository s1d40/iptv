"""
Cache de resolução DNS em processo.

O acervo tem dezenas de milhares de streams espalhados por algumas centenas de
hosts, e a varredura roda com muitas threads ao mesmo tempo. Sem cache, cada
checagem dispara um getaddrinfo novo e o proxy DNS do WSL2 (um NAT em modo
usuário) começa a descartar pacotes UDP — o glibc então espera 5s por tentativa,
e a máquina inteira fica com "DNS lento", inclusive fora do app (git, apt...).

Guardar o resultado por alguns minutos elimina a rajada: 22 mil checagens viram
algumas centenas de consultas reais.
"""

import time
import struct
import random
import socket
import threading

# Resolvedores públicos usados quando o DNS do sistema falha. No WSL2 o
# nameserver padrão é um proxy do Windows que costuma engasgar; sem esta
# alternativa o app inteiro (playlists, TMDB, indexadores, legendas) para.
FALLBACK_SERVERS = ["1.1.1.1", "8.8.8.8", "9.9.9.9"]
FALLBACK_TIMEOUT = 3.0

TTL_SUCCESS = 300      # 5 min
TTL_FAILURE = 30       # host morto não é reconsultado a cada stream
MAX_ENTRIES = 4000

# Disjuntor: depois de algumas falhas (ou lentidão) seguidas do resolvedor do
# sistema, passamos a consultar os servidores públicos primeiro por um tempo.
# Sem isso, cada nome novo pagaria os ~10s de timeout do resolvedor quebrado.
BREAKER_THRESHOLD = 3
BREAKER_WINDOW = 120
SLOW_RESOLUTION = 2.0

_CACHE = {}
_LOCK = threading.Lock()
_ORIGINAL_GETADDRINFO = None
_ORIGINAL_GETHOSTBYNAME = None

STATS = {"hits": 0, "misses": 0, "negative_hits": 0, "fallback": 0, "breaker_open": 0}

_BREAKER = {"failures": 0, "open_until": 0.0}


def _breaker_aberto():
    return time.time() < _BREAKER["open_until"]


def _registrar_falha():
    _BREAKER["failures"] += 1
    if _BREAKER["failures"] >= BREAKER_THRESHOLD:
        _BREAKER["open_until"] = time.time() + BREAKER_WINDOW
        _BREAKER["failures"] = 0
        STATS["breaker_open"] += 1
        print("[DNS] resolvedor do sistema instável; usando servidores públicos por "
              f"{BREAKER_WINDOW}s")


def _registrar_sucesso():
    _BREAKER["failures"] = 0


def _dns_query_a(host, server, timeout=FALLBACK_TIMEOUT):
    """Consulta A crua por UDP, sem depender do resolvedor do sistema."""
    transaction = random.randint(0, 0xFFFF)
    packet = struct.pack(">HHHHHH", transaction, 0x0100, 1, 0, 0, 0)
    for parte in host.split("."):
        if not parte:
            continue
        packet += bytes([len(parte)]) + parte.encode("idna")
    packet += b"\x00" + struct.pack(">HH", 1, 1)  # QTYPE=A, QCLASS=IN

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(timeout)
    try:
        sock.sendto(packet, (server, 53))
        data, _ = sock.recvfrom(4096)
    finally:
        sock.close()

    if len(data) < 12 or struct.unpack(">H", data[:2])[0] != transaction:
        return []
    if data[3] & 0x0F != 0:  # RCODE != 0 (NXDOMAIN, SERVFAIL...)
        return []

    qdcount, ancount = struct.unpack(">HH", data[4:8])
    pos = 12
    for _ in range(qdcount):  # pula a pergunta
        while pos < len(data) and data[pos] != 0:
            pos += data[pos] + 1
        pos += 5

    enderecos = []
    for _ in range(ancount):
        if pos + 12 > len(data):
            break
        if data[pos] & 0xC0 == 0xC0:      # ponteiro de compressão
            pos += 2
        else:
            while pos < len(data) and data[pos] != 0:
                pos += data[pos] + 1
            pos += 1
        rtype, _rclass, _ttl, rdlength = struct.unpack(">HHIH", data[pos:pos + 10])
        pos += 10
        if rtype == 1 and rdlength == 4:
            enderecos.append(socket.inet_ntoa(data[pos:pos + 4]))
        pos += rdlength

    return enderecos


def _resolve_fallback(host, port, family, type_, proto):
    """Monta a resposta no formato do getaddrinfo a partir dos resolvedores públicos."""
    for server in FALLBACK_SERVERS:
        enderecos = []
        # UDP perde pacote: uma segunda tentativa por servidor custa pouco e
        # evita falha intermitente de resolução.
        for _ in range(2):
            try:
                enderecos = _dns_query_a(host, server)
            except Exception:
                enderecos = []
            if enderecos:
                break
        if not enderecos:
            continue

        if isinstance(port, str):
            try:
                port = socket.getservbyname(port)
            except Exception:
                port = 80
        port = int(port or 0)

        socktype = type_ or socket.SOCK_STREAM
        protocolo = proto or (socket.IPPROTO_TCP if socktype == socket.SOCK_STREAM else socket.IPPROTO_UDP)
        return [(socket.AF_INET, socktype, protocolo, "", (ip, port)) for ip in enderecos]
    return []


def _cached_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    key = (host, port, family, type, proto, flags)
    now = time.time()

    with _LOCK:
        entry = _CACHE.get(key)
        if entry:
            stored_at, result, error = entry
            ttl = TTL_FAILURE if error else TTL_SUCCESS
            if now - stored_at < ttl:
                if error:
                    STATS["negative_hits"] += 1
                    raise error
                STATS["hits"] += 1
                return result
        STATS["misses"] += 1

    pode_alternativo = bool(host) and family in (0, socket.AF_INET)
    result = error = None

    # Disjuntor aberto: vai direto no DNS público, que responde em milissegundos
    if pode_alternativo and _breaker_aberto():
        try:
            alternativo = _resolve_fallback(host, port, family, type, proto)
        except Exception:
            alternativo = []
        if alternativo:
            STATS["fallback"] += 1
            result = alternativo

    if result is None:
        inicio = time.time()
        try:
            result = _ORIGINAL_GETADDRINFO(host, port, family, type, proto, flags)
            if time.time() - inicio > SLOW_RESOLUTION:
                _registrar_falha()   # respondeu, mas demorando demais
            else:
                _registrar_sucesso()
        except socket.gaierror as err:
            error = err
            _registrar_falha()
            # O resolvedor do sistema falhou: tenta os servidores públicos.
            # É isso que mantém o app de pé quando o proxy DNS do WSL2 engasga.
            if pode_alternativo:
                try:
                    alternativo = _resolve_fallback(host, port, family, type, proto)
                except Exception:
                    alternativo = []
                if alternativo:
                    STATS["fallback"] += 1
                    result, error = alternativo, None
        except Exception:
            # Erros que não são de resolução passam direto, sem cachear
            raise

    with _LOCK:
        if len(_CACHE) >= MAX_ENTRIES:
            _CACHE.clear()
        _CACHE[key] = (now, result, error)

    if error:
        raise error
    return result


def _cached_gethostbyname(host):
    """Bibliotecas antigas usam gethostbyname; apoia no mesmo cache/fallback."""
    return _cached_getaddrinfo(host, 0, socket.AF_INET, socket.SOCK_STREAM)[0][4][0]


def install_dns_cache():
    """Ativa o cache. Idempotente."""
    global _ORIGINAL_GETADDRINFO, _ORIGINAL_GETHOSTBYNAME
    if _ORIGINAL_GETADDRINFO is not None:
        return False
    _ORIGINAL_GETADDRINFO = socket.getaddrinfo
    _ORIGINAL_GETHOSTBYNAME = socket.gethostbyname
    socket.getaddrinfo = _cached_getaddrinfo
    socket.gethostbyname = _cached_gethostbyname
    return True


def uninstall_dns_cache():
    global _ORIGINAL_GETADDRINFO, _ORIGINAL_GETHOSTBYNAME
    if _ORIGINAL_GETADDRINFO is None:
        return False
    socket.getaddrinfo = _ORIGINAL_GETADDRINFO
    if _ORIGINAL_GETHOSTBYNAME:
        socket.gethostbyname = _ORIGINAL_GETHOSTBYNAME
    _ORIGINAL_GETADDRINFO = None
    _ORIGINAL_GETHOSTBYNAME = None
    return True


def cache_stats():
    with _LOCK:
        total = STATS["hits"] + STATS["negative_hits"] + STATS["misses"]
        return {
            "entries": len(_CACHE),
            "hits": STATS["hits"],
            "negative_hits": STATS["negative_hits"],
            "misses": STATS["misses"],
            "fallback": STATS["fallback"],
            "hit_rate": round(((STATS["hits"] + STATS["negative_hits"]) / total) * 100, 1) if total else 0.0
        }


def clear_cache():
    with _LOCK:
        _CACHE.clear()
