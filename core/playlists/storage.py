"""
Persistência de Playlists Customizadas e Favoritos em arquivos JSON.
"""

import os
import json
from core.config import (
    CUSTOM_PLAYLISTS_FILE,
    FAVORITES_FILE,
    DEFAULT_PLAYLISTS
)

def get_custom_playlists():
    if os.path.exists(CUSTOM_PLAYLISTS_FILE):
        try:
            with open(CUSTOM_PLAYLISTS_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return []
    return []

def save_custom_playlists(playlists):
    with open(CUSTOM_PLAYLISTS_FILE, "w", encoding="utf-8") as f:
        json.dump(playlists, f, ensure_ascii=False, indent=2)

def get_all_playlists():
    return list(DEFAULT_PLAYLISTS) + get_custom_playlists()

def get_favorites():
    if os.path.exists(FAVORITES_FILE):
        try:
            with open(FAVORITES_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return []
    return []

def save_favorites(favs):
    with open(FAVORITES_FILE, "w", encoding="utf-8") as f:
        json.dump(favs, f, ensure_ascii=False, indent=2)
