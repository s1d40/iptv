"""
Verificação profunda de streams IPTV: status HTTP, payload real, manifesto HLS
e — o ponto que separa "responde" de "reproduz" — o primeiro segmento de vídeo.

Um canal pode devolver 200 OK no .m3u8 e mesmo assim não tocar: manifesto sem
segmentos, variante apontando para um host morto ou segmento retornando 403.
Esses casos são detectados aqui e classificados como offline com o motivo.
"""

import time
import socket
import hashlib
import urllib.parse
import urllib.request
import urllib.error
from core.config import USER_AGENT
from core.health.cache import STREAM_HEALTH_CACHE, HEALTH_LOCK

MAX_VARIANT_DEPTH = 2
SEGMENT_PROBE_BYTES = 8192


def _build_headers(url, range_bytes=4096):
    """
    Cabeçalhos que imitam um player real. Vários servidores IPTV recusam
    requisições sem Referer/Origin do próprio domínio.
    """
    parsed = urllib.parse.urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Encoding": "identity",
        "Connection": "close"
    }
    if range_bytes:
        headers["Range"] = f"bytes=0-{range_bytes - 1}"
    if origin:
        headers["Referer"] = origin + "/"
        headers["Origin"] = origin
    return headers


def _fetch(url, timeout, range_bytes=4096, read_bytes=4096):
    """Faz a requisição e devolve (código, content-type, primeiros bytes, url final)."""
    req = urllib.request.Request(url, headers=_build_headers(url, range_bytes))
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        chunk = resp.read(read_bytes)
        return resp.status, resp.headers.get("Content-Type", "").lower(), chunk, resp.geturl()


def _is_dns_failure(err):
    """Detecta erro de resolução de nome, inclusive embrulhado em URLError."""
    if isinstance(err, socket.gaierror):
        return True
    reason = getattr(err, "reason", None)
    if isinstance(reason, socket.gaierror):
        return True
    text = str(err).lower()
    return any(k in text for k in (
        "name or service not known",
        "temporary failure in name resolution",
        "nodename nor servname",
        "getaddrinfo failed",
        "name resolution"
    ))


def _looks_html(chunk):
    low = chunk[:512].lower()
    return b"<!doctype" in low or b"<html" in low or b"<head" in low


def _is_mpegts(chunk):
    """MPEG-TS real tem o byte de sincronismo 0x47 a cada 188 bytes."""
    if not chunk or chunk[0] != 0x47:
        return False
    hits = 1
    for offset in (188, 376, 564):
        if len(chunk) > offset and chunk[offset] == 0x47:
            hits += 1
    return hits >= 2 or len(chunk) < 376


def _is_fmp4(chunk):
    head = chunk[:64]
    return b"ftyp" in head or b"moof" in head or b"styp" in head or b"moov" in head


def _is_media_payload(chunk, ctype):
    if _is_mpegts(chunk) or _is_fmp4(chunk):
        return True
    if chunk[:3] == b"ID3" or chunk[:2] == b"\xff\xfb" or chunk[:2] == b"\xff\xf1":  # AAC/MP3
        return True
    return any(k in ctype for k in ("video/", "audio/", "mp2t", "octet-stream", "mp4"))


def _is_hls(chunk, ctype, url):
    return (
        chunk.startswith(b"#EXTM3U")
        or b"#EXTINF" in chunk[:2048]
        or "mpegurl" in ctype
        or ".m3u8" in url.lower()
    )


def _parse_hls(text, base_url):
    """Extrai variantes (master) e segmentos (media playlist) já em URL absoluta."""
    variants = []
    segments = []
    expect_variant = False

    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-STREAM-INF"):
            expect_variant = True
            continue
        if line.startswith("#EXTINF"):
            expect_variant = False
            continue
        if line.startswith("#"):
            continue

        absolute = urllib.parse.urljoin(base_url, line)
        if expect_variant:
            variants.append(absolute)
            expect_variant = False
        else:
            segments.append(absolute)

    # Numa media playlist, tudo que não é variante é segmento
    if variants and not segments:
        return {"is_master": True, "variants": variants, "segments": []}
    return {"is_master": False, "variants": variants, "segments": segments}


def _result(url, status, latency, code=0, ctype="", error=None, verified=None, reason=None, detail=None):
    return {
        "url": url,
        "status": status,
        "latency_ms": latency,
        "http_code": code,
        "content_type": ctype,
        "last_checked": int(time.time()),
        "error": error,
        "verified": verified,     # manifest | segment | payload
        "reason": reason,         # código curto do motivo da falha
        "detail": detail          # informação extra (variante testada, etc.)
    }


def _probe_segment(segment_url, timeout):
    """Baixa o começo do primeiro segmento para provar que o vídeo realmente flui."""
    try:
        code, ctype, chunk, _ = _fetch(
            segment_url, timeout, range_bytes=SEGMENT_PROBE_BYTES, read_bytes=SEGMENT_PROBE_BYTES
        )
    except urllib.error.HTTPError as e:
        return False, f"Segmento recusado pelo servidor (HTTP {e.code})", "segment_http"
    except Exception as e:
        if _is_dns_failure(e):
            return False, "DNS não resolveu o host do segmento", "dns_error"
        return False, f"Segmento inacessível: {type(e).__name__}", "segment_unreachable"

    if not chunk:
        return False, "Segmento vazio: o canal está no ar mas não transmite nada", "segment_empty"
    if _looks_html(chunk):
        return False, "Segmento devolveu página HTML (bloqueio ou erro)", "segment_html"
    if not _is_media_payload(chunk, ctype):
        return False, "Segmento não contém vídeo válido", "segment_invalid"
    return True, None, None


def _check(url, timeout, deep, depth=0):
    start_t = time.perf_counter()

    try:
        code, ctype, chunk, final_url = _fetch(url, timeout)
    except urllib.error.HTTPError as e:
        latency = round((time.perf_counter() - start_t) * 1000)
        return _result(url, "offline", latency, e.code, "",
                       error=f"HTTP {e.code}: {e.reason}", reason="http_error")
    except Exception as e:
        latency = round((time.perf_counter() - start_t) * 1000)
        # Falha de DNS não diz nada sobre o canal: é a nossa rede que está ruim.
        # Marcar como offline aqui envenenaria o histórico do acervo.
        if _is_dns_failure(e):
            return _result(url, "unknown", latency, 0, "",
                           error="DNS não resolveu o endereço (problema da sua rede, não do canal)",
                           reason="dns_error")
        return _result(url, "offline", latency, 0, "",
                       error=f"{type(e).__name__}: {e}", reason="unreachable")

    latency = round((time.perf_counter() - start_t) * 1000)
    status = "online" if latency < 2000 else "slow"

    if _looks_html(chunk) and not _is_hls(chunk, ctype, final_url):
        return _result(url, "offline", latency, code, ctype,
                       error="Servidor devolveu página HTML em vez de transmissão",
                       reason="html_page")

    # ---------------------------------------------------------------- HLS
    if _is_hls(chunk, ctype, final_url):
        # O manifesto pode ter sido cortado pelo Range: relê inteiro (são poucos KB)
        text = chunk.decode("utf-8", errors="ignore")
        if "#EXT-X-ENDLIST" not in text and len(chunk) >= 4096:
            try:
                _, _, full, _ = _fetch(final_url, timeout, range_bytes=0, read_bytes=262144)
                if full.startswith(b"#EXTM3U"):
                    text = full.decode("utf-8", errors="ignore")
            except Exception:
                pass

        parsed = _parse_hls(text, final_url)

        if parsed["is_master"]:
            if depth >= MAX_VARIANT_DEPTH:
                return _result(url, status, latency, code, ctype,
                               verified="manifest", detail="master aninhado demais")
            variant = parsed["variants"][0]
            sub = _check(variant, timeout, deep, depth + 1)
            sub["url"] = url
            sub["latency_ms"] = latency
            if sub["status"] == "offline" and not (sub.get("reason") or "").startswith("variant"):
                sub["error"] = f"Variante do master falhou: {sub.get('error')}"
                sub["reason"] = "variant_dead"
            sub["detail"] = f"variante testada: {variant[:120]}"
            return sub

        if not parsed["segments"]:
            return _result(url, "offline", latency, code, ctype,
                           error="Manifesto HLS sem nenhum segmento (canal parado)",
                           reason="no_segments")

        if not deep:
            return _result(url, status, latency, code, ctype, verified="manifest")

        ok, err, reason = _probe_segment(parsed["segments"][0], min(timeout + 1.5, 6.0))
        if not ok:
            if reason == "dns_error":
                return _result(url, "unknown", latency, code, ctype, error=err, reason=reason)
            return _result(url, "offline", latency, code, ctype, error=err, reason=reason,
                           detail="o manifesto responde, mas o vídeo não")
        return _result(url, status, latency, code, ctype, verified="segment")

    # ------------------------------------------------------- TS / MP4 direto
    if _is_media_payload(chunk, ctype):
        return _result(url, status, latency, code, ctype, verified="payload")

    if len(chunk) < 188:
        return _result(url, "offline", latency, code, ctype,
                       error="Transmissão vazia ou truncada", reason="empty")

    return _result(url, "offline", latency, code, ctype,
                   error="Conteúdo recebido não é vídeo nem manifesto", reason="not_media")


def check_stream_health(url, timeout=3.5, deep=True, retries=1):
    """
    Verifica a disponibilidade real de um stream.

    deep=True    também baixa o primeiro segmento do HLS (pega os canais que
                 "respondem ping" mas não reproduzem).
    retries      novas tentativas apenas para falhas de rede transitórias.
    """
    url_hash = hashlib.md5(url.encode("utf-8")).hexdigest()

    result = _check(url, timeout, deep)
    attempt = 0
    while (
        attempt < retries
        and result["status"] in ("offline", "unknown")
        and result.get("reason") in ("unreachable", "segment_unreachable", "dns_error")
    ):
        attempt += 1
        time.sleep(0.2)
        result = _check(url, timeout, deep)

    with HEALTH_LOCK:
        STREAM_HEALTH_CACHE[url_hash] = result
    return result
