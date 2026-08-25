"""
Configurações globais, caminhos de diretórios e constantes do IPTV Stream Hub.
"""

import os
import tempfile

PORT = 8080
BASE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DATA_DIR = os.path.join(BASE_DIR, "data")
CACHE_DIR = os.path.join(DATA_DIR, "cache")
TRANSCODE_BASE_DIR = os.path.join(tempfile.gettempdir(), "iptv_hub_transcode")

os.makedirs(CACHE_DIR, exist_ok=True)
os.makedirs(TRANSCODE_BASE_DIR, exist_ok=True)

CUSTOM_PLAYLISTS_FILE = os.path.join(DATA_DIR, "custom_playlists.json")
FAVORITES_FILE = os.path.join(DATA_DIR, "favorites.json")
HEALTH_CACHE_FILE = os.path.join(DATA_DIR, "stream_health.json")
TV_CATALOG_FILE = os.path.join(DATA_DIR, "tv_catalog.json")
TV_ACERVO_FILE = os.path.join(DATA_DIR, "tv_acervo.json")

CACHE_TTL = 3600  # 1 hora de cache para listas M3U individuais
CATALOG_SCAN_INTERVAL = 8 * 3600  # 8 horas (28800 segundos) para varredura automática da Nossa TV
CATALOG_MAX_WORKERS = 40  # Threads simultâneas para teste acelerado de canais
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 IPTVSmartersPro"
