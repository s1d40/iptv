"""
Proxy HLS / MPEG-TS resiliente a CORS, redirecionamentos e bloqueio por Referer.

Duas rotas distintas:

* Manifestos HLS  -> baixados por inteiro, reescritos (todas as URLs passam a
  apontar de volta para o proxy) e devolvidos de uma vez.
* Mídia (TS, MP4, fMP4) -> repassada em fluxo contínuo, sem bufferizar na
  memória, preservando Range/Content-Range para que o seek funcione e para que
  uma transmissão ao vivo infinita não trave o servidor.
"""

import re
import time
import urllib.error
import urllib.parse
import urllib.request

from core.config import USER_AGENT

SNIFF_BYTES = 8192
MAX_MANIFEST_BYTES = 8 * 1024 * 1024
CHUNK_SIZE = 64 * 1024
UPSTREAM_TIMEOUT = 15


def _upstream_headers(target_url, client_headers=None):
    """Cabeçalhos de um player real: vários servidores exigem Referer do próprio domínio."""
    client_headers = client_headers or {}
    parsed = urllib.parse.urlparse(target_url)
    origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "*/*",
        "Accept-Encoding": "identity"
    }
    if origin:
        headers["Referer"] = origin + "/"
        headers["Origin"] = origin

    for name in ("Range", "If-Modified-Since", "If-None-Match"):
        value = client_headers.get(name) if hasattr(client_headers, "get") else None
        if value:
            headers[name] = value
    return headers


def _open_upstream(target_url, client_headers=None, max_retries=2, timeout=UPSTREAM_TIMEOUT):
    """Abre a conexão com o servidor de origem, com novas tentativas em falha de rede."""
    last_err = None
    for attempt in range(max_retries + 1):
        try:
            req = urllib.request.Request(target_url, headers=_upstream_headers(target_url, client_headers))
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError:
            raise
        except Exception as err:
            last_err = err
            if attempt < max_retries:
                time.sleep(0.15 * (attempt + 1))
                continue
    raise last_err


def _proxied(url):
    return f"/api/proxy?url={urllib.parse.quote(url, safe='')}"


def rewrite_hls_manifest(text, base_url):
    """Reescreve segmentos, sub-playlists e tags com URI= para passarem pelo proxy."""
    def rewrite_uri_match(match):
        absolute = urllib.parse.urljoin(base_url, match.group(1))
        return f'URI="{_proxied(absolute)}"'

    lines = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            if 'URI="' in line:
                lines.append(re.sub(r'URI="([^"]+)"', rewrite_uri_match, line))
            else:
                lines.append(line)
        else:
            lines.append(_proxied(urllib.parse.urljoin(base_url, line)))
    return "\n".join(lines).encode("utf-8")


def _looks_like_hls(chunk, content_type, url):
    return (
        chunk.startswith(b"#EXTM3U")
        or b"#EXTINF" in chunk[:2048]
        or "mpegurl" in content_type.lower()
        or ".m3u8" in url.lower()
    )


def handle_proxy_request(target_url, client_headers=None, max_retries=2):
    """
    Modo compatível: devolve (status, content_type, bytes) já resolvidos.
    Continua servindo para manifestos e arquivos pequenos; para mídia contínua
    prefira stream_proxy(), que não carrega tudo na memória.
    """
    resp = _open_upstream(target_url, client_headers, max_retries)
    with resp:
        status_code = resp.status
        content_type = resp.headers.get("Content-Type", "application/octet-stream")
        canonical_url = resp.geturl()
        chunk = resp.read(SNIFF_BYTES)

        if _looks_like_hls(chunk, content_type, canonical_url):
            data = chunk + resp.read(MAX_MANIFEST_BYTES)
            text = data.decode("utf-8", errors="ignore")
            return status_code, "application/vnd.apple.mpegurl", rewrite_hls_manifest(text, canonical_url)

        data = chunk + resp.read(MAX_MANIFEST_BYTES)
        if canonical_url.endswith(".ts") or target_url.endswith(".ts"):
            content_type = "video/mp2t"
        return status_code, content_type, data


def stream_proxy(handler, target_url, head_only=False):
    """
    Repassa o stream para o cliente. Manifestos são reescritos; mídia é
    encaminhada em blocos, preservando os cabeçalhos de Range.
    """
    try:
        resp = _open_upstream(target_url, handler.headers)
    except urllib.error.HTTPError as e:
        _send_error(handler, f"Origem respondeu HTTP {e.code}: {e.reason}", e.code, head_only)
        return
    except Exception as e:
        _send_error(handler, f"Não foi possível conectar à origem: {e}", 502, head_only)
        return

    with resp:
        status_code = resp.status
        content_type = resp.headers.get("Content-Type", "application/octet-stream")
        canonical_url = resp.geturl()

        try:
            chunk = resp.read(SNIFF_BYTES)
        except Exception as e:
            _send_error(handler, f"Origem cortou a conexão: {e}", 502, head_only)
            return

        # ------------------------------------------------------- manifesto HLS
        if _looks_like_hls(chunk, content_type, canonical_url):
            try:
                chunk += resp.read(MAX_MANIFEST_BYTES)
            except Exception:
                pass
            body = rewrite_hls_manifest(chunk.decode("utf-8", errors="ignore"), canonical_url)
            handler.send_response(200)
            handler.send_header("Content-Type", "application/vnd.apple.mpegurl")
            handler.send_header("Content-Length", str(len(body)))
            handler.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            handler.send_cors_headers()
            handler.end_headers()
            if not head_only:
                handler.wfile.write(body)
            return

        # ------------------------------------------------- mídia (fluxo contínuo)
        if canonical_url.endswith(".ts") or target_url.endswith(".ts"):
            content_type = "video/mp2t"

        handler.send_response(status_code)
        handler.send_header("Content-Type", content_type)
        handler.send_header("Accept-Ranges", "bytes")

        # Range/tamanho vindos da origem precisam chegar ao player para o seek funcionar
        for header in ("Content-Range", "Content-Length"):
            value = resp.headers.get(header)
            if value:
                handler.send_header(header, value)
        handler.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        handler.send_cors_headers()
        handler.end_headers()

        if head_only:
            return

        try:
            handler.wfile.write(chunk)
            while True:
                block = resp.read(CHUNK_SIZE)
                if not block:
                    break
                handler.wfile.write(block)
        except (BrokenPipeError, ConnectionResetError):
            # O player trocou de canal, pausou ou deu seek: encerramento normal.
            return
        except Exception:
            return


def _send_error(handler, message, status_code, head_only=False):
    payload = message.encode("utf-8")
    handler.send_response(status_code if 400 <= status_code < 600 else 502)
    handler.send_header("Content-Type", "text/plain; charset=utf-8")
    handler.send_header("Content-Length", str(len(payload)))
    handler.send_cors_headers()
    handler.end_headers()
    if not head_only:
        try:
            handler.wfile.write(payload)
        except Exception:
            pass
