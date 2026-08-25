"""
Download e Cache em Disco de Playlists M3U.
"""

import os
import time
import hashlib
import urllib.request
from core.config import CACHE_DIR, CACHE_TTL, USER_AGENT
from core.playlists.parser import parse_m3u_text

MEMORY_CACHE = {}

def get_cache_path(url):
    h = hashlib.md5(url.encode('utf-8')).hexdigest()
    return os.path.join(CACHE_DIR, f"{h}.m3u")

def fetch_playlist_content(url, force_refresh=False):
    """
    Busca o conteúdo M3U de uma URL, utilizando cache em memória e em disco.
    """
    now = time.time()
    if not force_refresh and url in MEMORY_CACHE:
        cached_time, cached_data = MEMORY_CACHE[url]
        if now - cached_time < CACHE_TTL:
            return cached_data

    cache_file = get_cache_path(url)
    content = None

    if not force_refresh and os.path.exists(cache_file):
        mtime = os.path.getmtime(cache_file)
        if now - mtime < CACHE_TTL:
            with open(cache_file, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()

    if not content:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "*/*"
            }
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            content = resp.read().decode("utf-8", errors="ignore")
            try:
                with open(cache_file, "w", encoding="utf-8", errors="ignore") as f:
                    f.write(content)
            except Exception:
                pass

    channels = parse_m3u_text(content)
    MEMORY_CACHE[url] = (now, channels)
    return channels
