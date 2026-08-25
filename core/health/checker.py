"""
Verificação individual precisa de status, payload real e latência (ping) de streams IPTV.
"""

import time
import hashlib
import urllib.request
import urllib.error
from core.config import USER_AGENT
from core.health.cache import STREAM_HEALTH_CACHE, HEALTH_LOCK

def check_stream_health(url, timeout=3.5):
    """
    Verifica a disponibilidade real e mede a latência em ms de um stream.
    Garante que os dados recebidos são de vídeo/áudio ou manifesto HLS válido,
    e não páginas HTML de erro, bloqueio ou redirecionamentos mortos.
    """
    url_hash = hashlib.md5(url.encode('utf-8')).hexdigest()
    start_t = time.perf_counter()
    
    try:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Range": "bytes=0-2048",
                "Accept": "*/*"
            }
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            # Lê o primeiro bloco de dados para comprovar que a transmissão está ativa
            chunk = resp.read(2048)
            latency = round((time.perf_counter() - start_t) * 1000)
            code = resp.status
            ctype = resp.headers.get("Content-Type", "").lower()
            
            # Validação real do payload recebido
            is_html = b"<!doctype" in chunk.lower() or b"<html" in chunk.lower() or b"<head" in chunk.lower()
            is_hls = chunk.startswith(b"#EXTM3U") or b"#EXTINF" in chunk or "mpegurl" in ctype
            is_ts = (len(chunk) > 0 and chunk[0] == 0x47) or "mp2t" in ctype or "video/" in ctype or "octet-stream" in ctype
            
            # Se retornou página HTML de erro / Cloudflare em vez de vídeo
            if is_html and not is_hls:
                result = {
                    "url": url,
                    "status": "offline",
                    "latency_ms": latency,
                    "http_code": code,
                    "content_type": ctype,
                    "last_checked": int(time.time()),
                    "error": "Servidor retornou página HTML em vez de transmissão"
                }
            # Se não retornou dados de mídia suficientes
            elif not is_hls and not is_ts and len(chunk) < 188:
                result = {
                    "url": url,
                    "status": "offline",
                    "latency_ms": latency,
                    "http_code": code,
                    "content_type": ctype,
                    "last_checked": int(time.time()),
                    "error": "Transmissão vazia ou corrompida"
                }
            else:
                status = "online" if latency < 2000 else "slow"
                result = {
                    "url": url,
                    "status": status,
                    "latency_ms": latency,
                    "http_code": code,
                    "content_type": ctype,
                    "last_checked": int(time.time()),
                    "error": None
                }
    except urllib.error.HTTPError as e:
        latency = round((time.perf_counter() - start_t) * 1000)
        # Erros HTTP 4xx e 5xx são offline
        result = {
            "url": url,
            "status": "offline",
            "latency_ms": latency,
            "http_code": e.code,
            "content_type": "",
            "last_checked": int(time.time()),
            "error": f"HTTP {e.code}: {e.reason}"
        }
    except Exception as e:
        latency = round((time.perf_counter() - start_t) * 1000)
        result = {
            "url": url,
            "status": "offline",
            "latency_ms": latency,
            "http_code": 0,
            "content_type": "",
            "last_checked": int(time.time()),
            "error": str(e)
        }
    
    with HEALTH_LOCK:
        STREAM_HEALTH_CACHE[url_hash] = result
    return result
