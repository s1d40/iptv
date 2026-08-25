"""
Subpacote de Playlists do IPTV Hub.
"""

from core.playlists.parser import parse_m3u_text
from core.playlists.fetcher import fetch_playlist_content, get_cache_path
from core.playlists.storage import (
    get_custom_playlists,
    save_custom_playlists,
    get_all_playlists,
    get_favorites,
    save_favorites
)
