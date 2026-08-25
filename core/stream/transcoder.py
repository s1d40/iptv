"""
Gerenciador de Sessões de Transcodificação FFmpeg em Tempo Real.
"""

import os
import time
import shutil
import hashlib
import threading
import subprocess
import urllib.request
from core.config import TRANSCODE_BASE_DIR, USER_AGENT

ACTIVE_TRANSCODERS = {}
TRANSCODER_LOCK = threading.Lock()

def stop_transcoder_session(session_hash):
    """
    Finaliza o processo FFmpeg de uma sessão e remove seus arquivos temporários.
    """
    with TRANSCODER_LOCK:
        if session_hash in ACTIVE_TRANSCODERS:
            session = ACTIVE_TRANSCODERS.pop(session_hash)
            proc = session.get("process")
            if proc:
                try:
                    proc.terminate()
                    proc.wait(timeout=1.0)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
            sdir = session.get("dir")
            if sdir and os.path.exists(sdir):
                try:
                    shutil.rmtree(sdir, ignore_errors=True)
                except Exception:
                    pass

def start_or_get_transcoder(url):
    """
    Inicia ou reaproveita uma sessão FFmpeg gerando HLS padrão para o navegador.
    """
    session_hash = hashlib.md5(url.encode('utf-8')).hexdigest()[:12]
    
    with TRANSCODER_LOCK:
        if session_hash in ACTIVE_TRANSCODERS:
            session = ACTIVE_TRANSCODERS[session_hash]
            proc = session.get("process")
            if proc and proc.poll() is None:
                session["last_access"] = time.time()
                return session_hash, session["dir"]
            else:
                stop_transcoder_session(session_hash)

        session_dir = os.path.join(TRANSCODE_BASE_DIR, session_hash)
        if os.path.exists(session_dir):
            shutil.rmtree(session_dir, ignore_errors=True)
        os.makedirs(session_dir, exist_ok=True)

        m3u8_out = os.path.join(session_dir, "live.m3u8")

        # Resolve URL canônica caso haja redirecionamento
        resolved_url = url
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=3.0) as r:
                resolved_url = r.geturl()
        except Exception:
            resolved_url = url

        cmd = [
            "ffmpeg",
            "-y",
            "-fflags", "+genpts+discardcorrupt",
            "-analyzeduration", "10000000",
            "-probesize", "10000000",
            "-reconnect", "1",
            "-reconnect_at_eof", "1",
            "-reconnect_streamed", "1",
            "-reconnect_delay_max", "5",
            "-rw_timeout", "10000000",
            "-user_agent", USER_AGENT,
            "-i", resolved_url,
            "-map", "0:v:0?",
            "-map", "0:a:0?",
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-tune", "zerolatency",
            "-crf", "23",
            "-maxrate", "4000k",
            "-bufsize", "8000k",
            "-pix_fmt", "yuv420p",
            "-c:a", "aac",
            "-b:a", "128k",
            "-ar", "44100",
            "-f", "hls",
            "-hls_time", "3",
            "-hls_list_size", "10",
            "-hls_flags", "delete_segments+split_by_time+temp_file",
            m3u8_out
        ]

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdin=subprocess.DEVNULL,
            start_new_session=True
        )

        ACTIVE_TRANSCODERS[session_hash] = {
            "process": proc,
            "dir": session_dir,
            "url": url,
            "last_access": time.time()
        }

    # Aguardar até 2.5s pelo primeiro manifesto
    m3u8_path = os.path.join(session_dir, "live.m3u8")
    for _ in range(10):
        time.sleep(0.25)
        if os.path.exists(m3u8_path):
            break

    return session_hash, session_dir

def cleanup_all_transcoders():
    """
    Encerra todas as sessões ativas (ao desligar o servidor).
    """
    with TRANSCODER_LOCK:
        for shash in list(ACTIVE_TRANSCODERS.keys()):
            stop_transcoder_session(shash)

def transcoder_cleaner_worker():
    """
    Thread de limpeza periódica de sessões inativas (> 25 segundos).
    """
    while True:
        time.sleep(10)
        now = time.time()
        to_kill = []
        with TRANSCODER_LOCK:
            for shash, session in list(ACTIVE_TRANSCODERS.items()):
                if now - session.get("last_access", now) > 25:
                    to_kill.append(shash)
        for shash in to_kill:
            stop_transcoder_session(shash)

cleaner_thread = threading.Thread(target=transcoder_cleaner_worker, daemon=True)
cleaner_thread.start()
