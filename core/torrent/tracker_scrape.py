"""
Consulta de seeds/leechers direto nos trackers (UDP scrape, BEP 15).

Catálogos offline — como o acervo YIFY — só têm infohash, sem contagem de
peers. Sem isso não dá para saber se um filme de 2016 ainda tem alguém
compartilhando. O scrape resolve em uma ida e volta: um único pacote UDP
devolve o número de seeders de até 74 torrents.
"""

import time
import socket
import struct
import random
import threading
import urllib.parse

PROTOCOL_ID = 0x41727101980  # constante do protocolo UDP tracker
ACTION_CONNECT = 0
ACTION_SCRAPE = 2
MAX_HASHES_PER_PACKET = 74

TRACKERS = [
    ("tracker.opentrackr.org", 1337),
    ("open.demonii.com", 1337),
    ("open.stealth.si", 80),
    ("explodie.org", 6969)
]

CACHE_TTL = 900  # 15 minutos
_CACHE = {}
_LOCK = threading.Lock()


def _connect(sock, addr, timeout):
    transaction_id = random.randint(0, 0xFFFFFFFF)
    packet = struct.pack(">QII", PROTOCOL_ID, ACTION_CONNECT, transaction_id)
    sock.sendto(packet, addr)

    deadline = time.time() + timeout
    while time.time() < deadline:
        data, _ = sock.recvfrom(2048)
        if len(data) < 16:
            continue
        action, resp_transaction, connection_id = struct.unpack(">IIQ", data[:16])
        if resp_transaction == transaction_id and action == ACTION_CONNECT:
            return connection_id
    raise TimeoutError("tracker não respondeu ao connect")


def _scrape_batch(sock, addr, connection_id, hashes, timeout):
    transaction_id = random.randint(0, 0xFFFFFFFF)
    packet = struct.pack(">QII", connection_id, ACTION_SCRAPE, transaction_id)
    for info_hash in hashes:
        packet += bytes.fromhex(info_hash)
    sock.sendto(packet, addr)

    deadline = time.time() + timeout
    while time.time() < deadline:
        data, _ = sock.recvfrom(4096)
        if len(data) < 8:
            continue
        action, resp_transaction = struct.unpack(">II", data[:8])
        if resp_transaction != transaction_id or action != ACTION_SCRAPE:
            continue

        results = {}
        body = data[8:]
        for i, info_hash in enumerate(hashes):
            offset = i * 12
            if offset + 12 > len(body):
                break
            seeders, completed, leechers = struct.unpack(">III", body[offset:offset + 12])
            results[info_hash] = {
                "seeds": seeders,
                "completed": completed,
                "peers": leechers
            }
        return results
    raise TimeoutError("tracker não respondeu ao scrape")


def scrape(info_hashes, timeout=4.0, use_cache=True):
    """
    Devolve {infohash: {seeds, peers, completed}} para os hashes consultados.
    Hash que nenhum tracker conhece simplesmente não aparece no resultado.
    """
    hashes = []
    results = {}
    now = time.time()

    for raw in info_hashes:
        h = (raw or "").strip().lower()
        if len(h) != 40:
            continue
        if use_cache:
            with _LOCK:
                cached = _CACHE.get(h)
            if cached and now - cached[0] < CACHE_TTL:
                results[h] = cached[1]
                continue
        hashes.append(h)

    if not hashes:
        return results

    for host, port in TRACKERS:
        pendentes = [h for h in hashes if h not in results]
        if not pendentes:
            break

        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.settimeout(timeout)
        try:
            # getaddrinfo (e não gethostbyname) para aproveitar o cache de DNS
            # e o fallback para servidores públicos do core.net
            infos = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_DGRAM)
            addr = infos[0][4]
            connection_id = _connect(sock, addr, timeout)
            for i in range(0, len(pendentes), MAX_HASHES_PER_PACKET):
                lote = pendentes[i:i + MAX_HASHES_PER_PACKET]
                try:
                    results.update(_scrape_batch(sock, addr, connection_id, lote, timeout))
                except Exception:
                    break
        except Exception:
            continue
        finally:
            sock.close()

    if use_cache and results:
        with _LOCK:
            for h, value in results.items():
                _CACHE[h] = (now, value)

    return results
