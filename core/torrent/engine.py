"""
Engine de Torrent (libtorrent) com download sequencial e leitura por faixa de bytes.

Responsável por manter a sessão BitTorrent viva, priorizar as peças necessárias
para reprodução imediata (streaming) e entregar bytes do arquivo em disco
conforme as peças vão sendo baixadas.
"""

import os
import re
import time
import threading
import urllib.request
import urllib.parse

from core.config import (
    TORRENT_DIR,
    TORRENT_IDLE_TIMEOUT,
    TORRENT_UPLOAD_LIMIT_KB,
    TORRENT_PORT,
    USER_AGENT
)

# ---------------------------------------------------------------------------
# Estado global da sessão
# ---------------------------------------------------------------------------

_LT = None
_LT_ERROR = None
_SESSION = None
_SESSION_LOCK = threading.RLock()

# id (infohash hex) -> {"handle", "save_path", "added_at", "last_access", "source", "selected_file"}
TORRENTS = {}

INSTALL_HINT = "sudo apt install -y python3-libtorrent"

VIDEO_EXTS = (
    ".mp4", ".mkv", ".avi", ".mov", ".m4v", ".webm", ".wmv", ".flv",
    ".mpg", ".mpeg", ".ts", ".m2ts", ".ogv", ".3gp", ".divx", ".vob", ".rmvb"
)

MIME_BY_EXT = {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".mov": "video/quicktime",
    ".webm": "video/webm",
    ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo",
    ".wmv": "video/x-ms-wmv",
    ".flv": "video/x-flv",
    ".ts": "video/mp2t",
    ".m2ts": "video/mp2t",
    ".mpg": "video/mpeg",
    ".mpeg": "video/mpeg",
    ".ogv": "video/ogg",
    ".3gp": "video/3gpp",
    ".vob": "video/mpeg",
    ".srt": "text/plain; charset=utf-8",
    ".ass": "text/plain; charset=utf-8",
    ".sub": "text/plain; charset=utf-8"
}

# Trackers públicos anexados a magnets "pelados" (só infohash) para acelerar o swarm
PUBLIC_TRACKERS = [
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.tracker.cl:1337/announce",
    "udp://tracker.openbittorrent.com:6969/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://tracker.dler.org:6969/announce",
    "udp://explodie.org:6969/announce",
    "udp://opentracker.i2p.rocks:6969/announce",
    "udp://tracker.moeking.me:6969/announce",
    "udp://p4p.arenabg.com:1337/announce",
    "udp://tracker.internetwarriors.net:1337/announce"
]

# Peças baixadas antecipadamente à frente da posição de leitura
READAHEAD_PIECES = 12
# Tamanho aproximado do "miolo inicial" priorizado ao selecionar um arquivo
HEAD_PRIORITY_BYTES = 12 * 1024 * 1024
# Tamanho do fim do arquivo priorizado (índice/moov atom de MP4 costuma ficar no final)
TAIL_PRIORITY_BYTES = 4 * 1024 * 1024


# ---------------------------------------------------------------------------
# Disponibilidade da biblioteca
# ---------------------------------------------------------------------------

def _load_lt():
    global _LT, _LT_ERROR
    if _LT is not None or _LT_ERROR is not None:
        return _LT
    try:
        import libtorrent as lt
        _LT = lt
    except Exception as e:
        _LT_ERROR = str(e)
        _LT = None
    return _LT


def is_available():
    return _load_lt() is not None


def availability_info():
    lt = _load_lt()
    if lt is not None:
        return {
            "available": True,
            "version": getattr(lt, "__version__", "?"),
            "download_dir": TORRENT_DIR,
            "message": "Engine de torrent pronta."
        }
    return {
        "available": False,
        "version": None,
        "download_dir": TORRENT_DIR,
        "install_cmd": INSTALL_HINT,
        "message": (
            "A biblioteca libtorrent não está instalada. "
            f"Rode no terminal: {INSTALL_HINT}  e reinicie o servidor."
        )
    }


class TorrentUnavailable(Exception):
    pass


def _require_lt():
    lt = _load_lt()
    if lt is None:
        raise TorrentUnavailable(availability_info()["message"])
    return lt


# ---------------------------------------------------------------------------
# Sessão libtorrent
# ---------------------------------------------------------------------------

def get_session():
    global _SESSION
    with _SESSION_LOCK:
        if _SESSION is not None:
            return _SESSION

        lt = _require_lt()
        os.makedirs(TORRENT_DIR, exist_ok=True)

        desired = {
            "user_agent": "qBittorrent/4.6.2",
            "listen_interfaces": f"0.0.0.0:{TORRENT_PORT},[::]:{TORRENT_PORT}",
            "enable_dht": True,
            "enable_lsd": True,
            "enable_upnp": True,
            "enable_natpmp": True,
            "announce_to_all_trackers": True,
            "announce_to_all_tiers": True,
            "connections_limit": 400,
            "active_downloads": 6,
            "active_seeds": 4,
            "active_limit": 12,
            "alert_queue_size": 2000,
            "download_rate_limit": 0,
            "upload_rate_limit": max(0, TORRENT_UPLOAD_LIMIT_KB) * 1024,
            "aio_threads": 8,
            "peer_connect_timeout": 8,
            "request_timeout": 15,
            "strict_end_game_mode": False,
            "seed_time_limit": 0,
            "auto_manage_prefer_seeds": False
        }

        # Filtra chaves inexistentes na versão instalada (2.0 removeu várias de 1.x)
        try:
            valid_keys = set(lt.default_settings().keys())
            settings = {k: v for k, v in desired.items() if k in valid_keys}
        except Exception:
            settings = desired

        _SESSION = lt.session(settings)
        try:
            _SESSION.add_dht_router("router.bittorrent.com", 6881)
            _SESSION.add_dht_router("dht.transmissionbt.com", 6881)
            _SESSION.add_dht_router("router.utorrent.com", 6881)
        except Exception:
            pass

        _start_janitor()
        return _SESSION


# ---------------------------------------------------------------------------
# Utilitários internos
# ---------------------------------------------------------------------------

def _infohash_of(handle):
    """Retorna o infohash em hex, compatível com libtorrent 1.x e 2.x."""
    try:
        ihs = handle.info_hashes()
        v1 = str(ihs.v1)
        if v1 and v1.strip("0"):
            return v1
        return str(ihs.v2)
    except Exception:
        pass
    try:
        return str(handle.info_hash())
    except Exception:
        return str(handle.status().info_hash)


def _param_set(params, key, value):
    if isinstance(params, dict):
        params[key] = value
    else:
        setattr(params, key, value)


def _param_get(params, key, default=None):
    if isinstance(params, dict):
        return params.get(key, default)
    return getattr(params, key, default)


def _augment_magnet(magnet):
    """Anexa trackers públicos a magnets sem tracker (comuns em buscas por hash)."""
    if "&tr=" in magnet or "?tr=" in magnet:
        return magnet
    extra = "".join(f"&tr={urllib.parse.quote(t, safe='')}" for t in PUBLIC_TRACKERS)
    return magnet + extra


def _fetch_torrent_bytes(url):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read()


def _torrent_info_from_bytes(lt, data):
    import tempfile
    fd, tmp_path = tempfile.mkstemp(suffix=".torrent")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        return lt.torrent_info(tmp_path)
    finally:
        try:
            os.unlink(tmp_path)
        except Exception:
            pass


def _entry(tid):
    entry = TORRENTS.get(tid)
    if not entry:
        raise KeyError(f"Torrent '{tid}' não encontrado na sessão.")
    return entry


def is_video_file(path):
    return path.lower().endswith(VIDEO_EXTS)


def mime_for(path):
    ext = os.path.splitext(path)[1].lower()
    return MIME_BY_EXT.get(ext, "application/octet-stream")


# ---------------------------------------------------------------------------
# API pública: adicionar / consultar / remover
# ---------------------------------------------------------------------------

def add_torrent(source, wait_metadata=8.0):
    """
    Adiciona um magnet, URL/caminho de .torrent ou infohash puro à sessão.
    Retorna o id (infohash hex).
    """
    lt = _require_lt()
    ses = get_session()

    src = (source or "").strip()
    if not src:
        raise ValueError("Informe um magnet link, URL de .torrent ou infohash.")

    if re.fullmatch(r"[0-9a-fA-F]{40}", src):
        src = "magnet:?xt=urn:btih:" + src.lower()

    if src.startswith("magnet:"):
        params = lt.parse_magnet_uri(_augment_magnet(src))
    elif src.startswith("http://") or src.startswith("https://"):
        ti = _torrent_info_from_bytes(lt, _fetch_torrent_bytes(src))
        params = lt.add_torrent_params()
        _param_set(params, "ti", ti)
    elif os.path.exists(src):
        ti = lt.torrent_info(src)
        params = lt.add_torrent_params()
        _param_set(params, "ti", ti)
    else:
        raise ValueError("Formato não reconhecido. Use magnet:, URL .torrent ou infohash de 40 caracteres.")

    os.makedirs(TORRENT_DIR, exist_ok=True)
    _param_set(params, "save_path", TORRENT_DIR)

    try:
        flags = _param_get(params, "flags", 0) or 0
        flags |= lt.torrent_flags.sequential_download
        flags &= ~lt.torrent_flags.auto_managed
        flags &= ~lt.torrent_flags.paused
        _param_set(params, "flags", flags)
    except Exception:
        pass

    with _SESSION_LOCK:
        handle = ses.add_torrent(params)
        try:
            handle.set_sequential_download(True)
        except Exception:
            pass
        try:
            handle.resume()
        except Exception:
            pass

        tid = _infohash_of(handle)
        now = time.time()
        if tid in TORRENTS:
            TORRENTS[tid]["last_access"] = now
        else:
            TORRENTS[tid] = {
                "handle": handle,
                "save_path": TORRENT_DIR,
                "added_at": now,
                "last_access": now,
                "source": src,
                "selected_file": None
            }

    if wait_metadata and wait_metadata > 0:
        wait_for_metadata(tid, timeout=wait_metadata)

    return tid


def wait_for_metadata(tid, timeout=60.0):
    """Aguarda os metadados do magnet (lista de arquivos). Retorna True se chegaram."""
    entry = _entry(tid)
    handle = entry["handle"]
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if handle.status().has_metadata:
                return True
        except Exception:
            pass
        time.sleep(0.25)
    try:
        return bool(handle.status().has_metadata)
    except Exception:
        return False


def has_metadata(tid):
    try:
        return bool(_entry(tid)["handle"].status().has_metadata)
    except Exception:
        return False


def _torrent_info(handle):
    try:
        ti = handle.torrent_file()
    except Exception:
        ti = None
    if ti is None:
        raise RuntimeError("Metadados do torrent ainda não foram baixados.")
    return ti


def list_files(tid):
    """Lista os arquivos do torrent (requer metadados)."""
    entry = _entry(tid)
    handle = entry["handle"]
    ti = _torrent_info(handle)
    fs = ti.files()

    try:
        progress = handle.file_progress()
    except Exception:
        progress = []

    files = []
    for i in range(fs.num_files()):
        path = fs.file_path(i)
        size = fs.file_size(i)
        done = progress[i] if i < len(progress) else 0
        files.append({
            "index": i,
            "path": path,
            "name": os.path.basename(path),
            "size": size,
            "size_human": human_size(size),
            "is_video": is_video_file(path),
            "downloaded": done,
            "percent": round((done / size) * 100, 1) if size else 0.0
        })
    return files


def pick_best_video(files):
    """Escolhe o maior arquivo de vídeo, ignorando amostras (samples)."""
    videos = [f for f in files if f["is_video"] and "sample" not in f["name"].lower()]
    if not videos:
        videos = [f for f in files if f["is_video"]]
    if not videos:
        return None
    return max(videos, key=lambda f: f["size"])


def select_file(tid, file_index):
    """
    Prioriza um arquivo para streaming: zera os demais, liga download sequencial
    e antecipa o início (e o fim) do arquivo escolhido.
    """
    entry = _entry(tid)
    handle = entry["handle"]
    ti = _torrent_info(handle)
    fs = ti.files()

    if file_index < 0 or file_index >= fs.num_files():
        raise IndexError("Índice de arquivo inválido.")

    priorities = [0] * fs.num_files()
    priorities[file_index] = 4
    # Mantém legendas soltas do mesmo torrent (são minúsculas e úteis no MPV)
    for i in range(fs.num_files()):
        if fs.file_path(i).lower().endswith((".srt", ".ass", ".sub", ".vtt")):
            priorities[i] = 4

    try:
        handle.prioritize_files(priorities)
    except Exception:
        for i, p in enumerate(priorities):
            try:
                handle.file_priority(i, p)
            except Exception:
                pass

    try:
        handle.set_sequential_download(True)
    except Exception:
        pass

    piece_len = ti.piece_length()
    offset = fs.file_offset(file_index)
    size = fs.file_size(file_index)
    first_piece = offset // piece_len
    last_piece = (offset + max(size - 1, 0)) // piece_len

    head_pieces = max(1, HEAD_PRIORITY_BYTES // piece_len)
    tail_pieces = max(1, TAIL_PRIORITY_BYTES // piece_len)

    for n, p in enumerate(range(first_piece, min(first_piece + head_pieces, last_piece + 1))):
        _prioritize_piece(handle, p, 7, deadline_ms=300 + n * 40)
    for n, p in enumerate(range(max(first_piece, last_piece - tail_pieces + 1), last_piece + 1)):
        _prioritize_piece(handle, p, 6, deadline_ms=4000 + n * 40)

    entry["selected_file"] = file_index
    entry["last_access"] = time.time()
    return True


def prioritize_extra_file(tid, file_index, deadline_ms=400):
    """
    Sobe a prioridade de um arquivo pequeno (legenda, capa) sem mexer no vídeo
    que está sendo reproduzido. Usado para buscar o .srt de dentro do torrent.
    """
    entry = _entry(tid)
    handle = entry["handle"]
    ti = _torrent_info(handle)
    fs = ti.files()

    if file_index < 0 or file_index >= fs.num_files():
        raise IndexError("Índice de arquivo inválido.")

    try:
        handle.file_priority(file_index, 7)
    except Exception:
        pass

    piece_len = ti.piece_length()
    offset = fs.file_offset(file_index)
    size = fs.file_size(file_index)
    primeira = offset // piece_len
    ultima = (offset + max(size - 1, 0)) // piece_len

    for n, piece in enumerate(range(primeira, ultima + 1)):
        _prioritize_piece(handle, piece, 7, deadline_ms=deadline_ms + n * 30)
    return True


def _prioritize_piece(handle, piece, priority, deadline_ms=None):
    try:
        if handle.have_piece(piece):
            return
    except Exception:
        pass
    try:
        handle.piece_priority(piece, priority)
    except Exception:
        pass
    if deadline_ms is not None:
        try:
            handle.set_piece_deadline(piece, int(deadline_ms))
        except Exception:
            pass


STATE_LABELS = {
    "checking_files": "Verificando arquivos",
    "downloading_metadata": "Buscando metadados no DHT",
    "downloading": "Baixando",
    "finished": "Concluído",
    "seeding": "Semeando",
    "allocating": "Alocando espaço",
    "checking_resume_data": "Verificando dados"
}


def get_status(tid):
    entry = _entry(tid)
    handle = entry["handle"]
    st = handle.status()

    state_name = str(st.state).split(".")[-1]
    selected = entry.get("selected_file")

    info = {
        "id": tid,
        "name": st.name or "Obtendo metadados...",
        "has_metadata": bool(st.has_metadata),
        "state": state_name,
        "state_label": STATE_LABELS.get(state_name, state_name),
        "progress": round(st.progress * 100, 2),
        "download_rate": int(st.download_rate),
        "upload_rate": int(st.upload_rate),
        "download_rate_human": human_rate(st.download_rate),
        "num_peers": int(st.num_peers),
        "num_seeds": int(st.num_seeds),
        "total_done": int(st.total_done),
        "total_wanted": int(getattr(st, "total_wanted", 0)),
        "total_done_human": human_size(st.total_done),
        "selected_file": selected,
        "added_at": entry["added_at"],
        "last_access": entry["last_access"],
        "save_path": entry["save_path"],
        "paused": bool(getattr(st, "paused", False))
    }

    if st.has_metadata and selected is not None:
        try:
            ti = _torrent_info(handle)
            fs = ti.files()
            fprog = handle.file_progress()
            fsize = fs.file_size(selected)
            fdone = fprog[selected] if selected < len(fprog) else 0
            info["file_name"] = os.path.basename(fs.file_path(selected))
            info["file_size"] = fsize
            info["file_size_human"] = human_size(fsize)
            info["file_percent"] = round((fdone / fsize) * 100, 1) if fsize else 0.0
            info["ready_to_play"] = _head_ready(handle, ti, selected)
        except Exception:
            pass

    return info


def _head_ready(handle, ti, file_index, needed_bytes=4 * 1024 * 1024):
    """Indica se já há buffer inicial suficiente para começar a reproduzir."""
    fs = ti.files()
    piece_len = ti.piece_length()
    offset = fs.file_offset(file_index)
    size = fs.file_size(file_index)
    first_piece = offset // piece_len
    needed = max(1, min(needed_bytes, size) // piece_len)
    last = (offset + max(size - 1, 0)) // piece_len
    for p in range(first_piece, min(first_piece + needed, last + 1)):
        try:
            if not handle.have_piece(p):
                return False
        except Exception:
            return False
    return True


def list_torrents():
    out = []
    for tid in list(TORRENTS.keys()):
        try:
            out.append(get_status(tid))
        except Exception:
            continue
    return out


def remove_torrent(tid, delete_files=False):
    lt = _load_lt()
    entry = TORRENTS.pop(tid, None)
    if not entry:
        return False
    with _SESSION_LOCK:
        ses = _SESSION
        if ses is None:
            return False
        try:
            if delete_files:
                flag = getattr(lt, "options_t", None)
                opt = getattr(flag, "delete_files", None) if flag else None
                if opt is None:
                    opt = getattr(lt.session, "delete_files", 1)
                ses.remove_torrent(entry["handle"], opt)
            else:
                ses.remove_torrent(entry["handle"])
        except Exception:
            try:
                ses.remove_torrent(entry["handle"])
            except Exception:
                return False
    return True


def get_file_info(tid, file_index):
    entry = _entry(tid)
    handle = entry["handle"]
    ti = _torrent_info(handle)
    fs = ti.files()
    if file_index < 0 or file_index >= fs.num_files():
        raise IndexError("Índice de arquivo inválido.")
    rel_path = fs.file_path(file_index)
    return {
        "index": file_index,
        "path": rel_path,
        "name": os.path.basename(rel_path),
        "size": fs.file_size(file_index),
        "offset": fs.file_offset(file_index),
        "mime": mime_for(rel_path),
        "disk_path": os.path.join(entry["save_path"], rel_path)
    }


# ---------------------------------------------------------------------------
# Leitura por faixa de bytes (streaming)
# ---------------------------------------------------------------------------

def _ensure_pieces(handle, first, last, timeout=180.0, cancel=None):
    """Prioriza e aguarda as peças de [first, last]. Lê à frente para não engasgar."""
    pending = [p for p in range(first, last + 1) if not _have(handle, p)]
    if pending:
        for n, p in enumerate(pending):
            _prioritize_piece(handle, p, 7, deadline_ms=100 + n * 30)

    # Readahead: peças seguintes com prioridade alta mas prazo mais folgado
    for n, p in enumerate(range(last + 1, last + 1 + READAHEAD_PIECES)):
        _prioritize_piece(handle, p, 6, deadline_ms=2000 + n * 200)

    if not pending:
        return True

    deadline = time.time() + timeout
    while time.time() < deadline:
        if cancel is not None and cancel():
            return False
        if all(_have(handle, p) for p in range(first, last + 1)):
            return True
        time.sleep(0.1)
    return False


def _have(handle, piece):
    try:
        return bool(handle.have_piece(piece))
    except Exception:
        return False


def _read_disk(path, offset, length, retries=60):
    """Lê bytes já baixados do arquivo em disco, tolerando o atraso de flush."""
    last_data = b""
    for _ in range(retries):
        try:
            with open(path, "rb") as f:
                f.seek(offset)
                data = f.read(length)
            if len(data) == length:
                return data
            last_data = data
        except FileNotFoundError:
            pass
        except OSError:
            pass
        time.sleep(0.15)
    return last_data


def iter_file_range(tid, file_index, start, end, chunk_size=512 * 1024, piece_timeout=180.0, cancel=None):
    """
    Gera os bytes do arquivo entre [start, end], aguardando as peças necessárias.
    Levanta TimeoutError caso o swarm não entregue uma peça a tempo.
    """
    entry = _entry(tid)
    handle = entry["handle"]
    ti = _torrent_info(handle)
    fs = ti.files()

    file_offset = fs.file_offset(file_index)
    file_size = fs.file_size(file_index)
    piece_len = ti.piece_length()
    disk_path = os.path.join(entry["save_path"], fs.file_path(file_index))

    end = min(end, file_size - 1)
    pos = start

    while pos <= end:
        if cancel is not None and cancel():
            return

        n = min(chunk_size, end - pos + 1)
        abs_start = file_offset + pos
        abs_end = abs_start + n - 1
        first_piece = abs_start // piece_len
        last_piece = abs_end // piece_len

        if not _ensure_pieces(handle, first_piece, last_piece, timeout=piece_timeout, cancel=cancel):
            if cancel is not None and cancel():
                return
            raise TimeoutError(
                f"Sem peers suficientes: a peça {first_piece} não chegou em {int(piece_timeout)}s."
            )

        data = _read_disk(disk_path, pos, n)
        if not data:
            raise IOError("Falha ao ler os dados baixados do disco.")

        entry["last_access"] = time.time()
        yield data
        pos += len(data)


# ---------------------------------------------------------------------------
# Manutenção
# ---------------------------------------------------------------------------

_JANITOR_STARTED = False


def _janitor_worker():
    while True:
        time.sleep(60)
        now = time.time()
        for tid, entry in list(TORRENTS.items()):
            try:
                if now - entry.get("last_access", now) > TORRENT_IDLE_TIMEOUT:
                    handle = entry["handle"]
                    st = handle.status()
                    if not getattr(st, "paused", False):
                        handle.pause()
                        print(f"[Torrent] Pausado por inatividade: {st.name}")
            except Exception:
                continue


def _start_janitor():
    global _JANITOR_STARTED
    if _JANITOR_STARTED:
        return
    _JANITOR_STARTED = True
    threading.Thread(target=_janitor_worker, daemon=True).start()


def shutdown():
    """Pausa a sessão e libera os handles ao desligar o servidor."""
    global _SESSION
    with _SESSION_LOCK:
        if _SESSION is None:
            return
        try:
            for entry in TORRENTS.values():
                try:
                    entry["handle"].pause()
                except Exception:
                    pass
            _SESSION.pause()
        except Exception:
            pass
        _SESSION = None


# ---------------------------------------------------------------------------
# Formatação
# ---------------------------------------------------------------------------

def human_size(num_bytes):
    try:
        num = float(num_bytes)
    except (TypeError, ValueError):
        return "0 B"
    for unit in ["B", "KB", "MB", "GB", "TB"]:
        if abs(num) < 1024.0:
            return f"{num:.1f} {unit}" if unit != "B" else f"{int(num)} B"
        num /= 1024.0
    return f"{num:.1f} PB"


def human_rate(bytes_per_sec):
    return human_size(bytes_per_sec) + "/s"
