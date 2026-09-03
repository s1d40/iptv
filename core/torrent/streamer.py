"""
Camada HTTP do player de torrent: entrega o arquivo de vídeo com suporte a
Range (seek do <video> e do MPV) enquanto o download ainda está em andamento.
"""

import re
import secrets

from core.torrent import engine

# Token interno usado nas URLs entregues ao MPV/FFmpeg, que não carregam o
# cookie de sessão do navegador. Renovado a cada boot do servidor.
STREAM_TOKEN = secrets.token_hex(16)

RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")


def is_valid_stream_token(token):
    return bool(token) and secrets.compare_digest(str(token), STREAM_TOKEN)


def build_stream_url(tid, file_index, with_token=False, host=None):
    url = f"/api/torrent/stream/{tid}/{file_index}"
    if with_token:
        url += f"?k={STREAM_TOKEN}"
    if host:
        url = f"http://{host}{url}"
    return url


def parse_range(range_header, size):
    """Interpreta o cabeçalho Range. Retorna (start, end, is_partial) ou None se inválido."""
    if not range_header:
        return 0, size - 1, False

    match = RANGE_RE.search(range_header)
    if not match:
        return 0, size - 1, False

    raw_start, raw_end = match.group(1), match.group(2)

    if raw_start == "" and raw_end == "":
        return 0, size - 1, False

    if raw_start == "":
        # bytes=-N  → últimos N bytes
        length = int(raw_end)
        if length <= 0:
            return None
        start = max(0, size - length)
        end = size - 1
    else:
        start = int(raw_start)
        end = int(raw_end) if raw_end else size - 1

    if start >= size or start > end:
        return None

    end = min(end, size - 1)
    return start, end, True


def serve_torrent_stream(handler, tid, file_index, head_only=False):
    """
    Responde a uma requisição de vídeo do torrent. Streama em chunks conforme
    as peças chegam, então o navegador começa a tocar sem esperar o download.
    """
    try:
        info = engine.get_file_info(tid, file_index)
    except KeyError:
        handler.send_error_json("Torrent não está mais na sessão.", status_code=404, head_only=head_only)
        return
    except IndexError:
        handler.send_error_json("Arquivo inexistente neste torrent.", status_code=404, head_only=head_only)
        return
    except Exception as e:
        handler.send_error_json(str(e), status_code=409, head_only=head_only)
        return

    size = info["size"]
    if size <= 0:
        handler.send_error_json("Arquivo vazio.", status_code=404, head_only=head_only)
        return

    parsed = parse_range(handler.headers.get("Range", ""), size)
    if parsed is None:
        handler.send_response(416)
        handler.send_header("Content-Range", f"bytes */{size}")
        handler.send_header("Content-Length", "0")
        handler.send_cors_headers()
        handler.end_headers()
        return

    start, end, is_partial = parsed
    length = end - start + 1

    handler.send_response(206 if is_partial else 200)
    handler.send_header("Content-Type", info["mime"])
    handler.send_header("Accept-Ranges", "bytes")
    handler.send_header("Content-Length", str(length))
    if is_partial:
        handler.send_header("Content-Range", f"bytes {start}-{end}/{size}")
    handler.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
    handler.send_header(
        "Content-Disposition",
        f'inline; filename="{info["name"].encode("ascii", "ignore").decode() or "video"}"'
    )
    handler.send_cors_headers()
    handler.end_headers()

    if head_only:
        return

    # Garante que o arquivo pedido continua sendo o priorizado no swarm
    try:
        entry = engine.TORRENTS.get(tid)
        if entry and entry.get("selected_file") != file_index:
            engine.select_file(tid, file_index)
    except Exception:
        pass

    try:
        for chunk in engine.iter_file_range(tid, file_index, start, end):
            handler.wfile.write(chunk)
    except (BrokenPipeError, ConnectionResetError):
        # O player fechou a conexão (seek, pausa ou troca de faixa) - normal.
        return
    except TimeoutError as e:
        print(f"[Torrent Stream] {e}")
        return
    except Exception as e:
        print(f"[Torrent Stream] Erro inesperado: {e}")
        return
