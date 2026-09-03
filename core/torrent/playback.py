"""
Decisão de reprodução para arquivos de torrent.

Um torrent pode vir em MP4 (o navegador toca direto), em MKV/AVI com codecs
compatíveis (dá para remuxar barato via FFmpeg) ou em algo que só o MPV
aguenta. Este módulo escolhe o caminho e informa a interface.
"""

import os
import time

from core.stream.probe import probe_stream
from core.torrent import engine

# Contêineres que o <video> do navegador abre nativamente
BROWSER_CONTAINERS = (".mp4", ".m4v", ".mov", ".webm")
BROWSER_VIDEO_CODECS = ("h264", "avc1", "vp8", "vp9", "av1")
BROWSER_AUDIO_CODECS = ("aac", "mp3", "opus", "vorbis")


def wait_for_head(tid, file_index, timeout=45.0):
    """Aguarda o início do arquivo para que o ffprobe consiga ler o cabeçalho."""
    entry = engine.TORRENTS.get(tid)
    if not entry:
        return False
    handle = entry["handle"]
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            ti = handle.torrent_file()
            if ti is not None and engine._head_ready(handle, ti, file_index, needed_bytes=2 * 1024 * 1024):
                return True
        except Exception:
            pass
        time.sleep(0.4)
    return False


def analyze(tid, file_index, probe_timeout=8.0):
    """
    Retorna o modo de reprodução recomendado para o arquivo escolhido.

    mode:
      native    -> tocar direto no <video> via /api/torrent/stream (com seek real)
      transcode -> passar pelo FFmpeg (remux barato quando os codecs permitem)
      mpv       -> abrir no MPV (codecs que o navegador não decodifica)
    """
    info = engine.get_file_info(tid, file_index)
    ext = os.path.splitext(info["name"])[1].lower()

    result = {
        "id": tid,
        "file_index": file_index,
        "name": info["name"],
        "size": info["size"],
        "size_human": engine.human_size(info["size"]),
        "mime": info["mime"],
        "extension": ext,
        "probe": None
    }

    probe = None
    if wait_for_head(tid, file_index, timeout=probe_timeout):
        try:
            probe = probe_stream(info["disk_path"], timeout=6.0)
        except Exception:
            probe = None

    if probe and probe.get("ok"):
        result["probe"] = probe
        vcodec = (probe.get("video_codec") or "").lower()
        acodec = (probe.get("audio_codec") or "").lower()
        video_ok = any(c in vcodec for c in BROWSER_VIDEO_CODECS)
        audio_ok = any(c in acodec for c in BROWSER_AUDIO_CODECS)
        container_ok = ext in BROWSER_CONTAINERS

        if probe.get("height"):
            result["resolution"] = f"{probe.get('height')}p"

        if container_ok and video_ok and audio_ok:
            result["mode"] = "native"
            result["reason"] = f"Contêiner {ext[1:].upper()} com {vcodec}/{acodec}: o navegador toca direto."
        elif video_ok:
            result["mode"] = "transcode"
            result["reason"] = (
                f"Vídeo {vcodec or '?'} é compatível, mas o contêiner {ext[1:].upper() or '?'} não. "
                "FFmpeg reempacota sem reencodar."
            )
            result["copy_video"] = True
            result["copy_audio"] = audio_ok
        else:
            result["mode"] = "transcode"
            result["reason"] = (
                f"Vídeo em {vcodec or 'codec desconhecido'}: o navegador não decodifica. "
                "FFmpeg reencoda (usa CPU) — o MPV é mais leve aqui."
            )
            result["copy_video"] = False
            result["copy_audio"] = audio_ok
            result["prefer_mpv"] = True
    else:
        # Sem probe (poucos peers ainda): decide pela extensão
        if ext in BROWSER_CONTAINERS:
            result["mode"] = "native"
            result["reason"] = f"Arquivo {ext[1:].upper()}: reprodução nativa no navegador."
        else:
            result["mode"] = "transcode"
            result["reason"] = f"Arquivo {ext[1:].upper() or 'desconhecido'}: será reempacotado pelo FFmpeg."
            result["copy_video"] = True
            result["copy_audio"] = True

    return result
