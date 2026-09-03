"""
Configurações globais, caminhos de diretórios e constantes do IPTV Stream Hub.
"""

import os
import tempfile

PORT = int(os.environ.get("IPTV_PORT", "8080"))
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

# --- Torrent (libtorrent) ---
# Diretório onde os filmes baixados via torrent ficam. Pode ser redirecionado
# para um HD maior com a variável de ambiente IPTV_TORRENT_DIR.
TORRENT_DIR = os.environ.get("IPTV_TORRENT_DIR") or os.path.join(DATA_DIR, "torrents")
TORRENT_PORT = int(os.environ.get("IPTV_TORRENT_PORT", "6881"))
TORRENT_UPLOAD_LIMIT_KB = int(os.environ.get("IPTV_TORRENT_UPLOAD_KB", "512"))  # 0 = ilimitado
TORRENT_IDLE_TIMEOUT = int(os.environ.get("IPTV_TORRENT_IDLE", "1800"))  # pausa após 30min sem uso

# Indexador brasileiro auto-hospedado (felipemarinho97/torrent-indexer):
# raspa Comando Torrents, BluDV, Torrent dos Filmes, Starck Filmes, Rede Torrent
# e Vaca Torrent — é a fonte com conteúdo dublado em PT-BR.
# Suba com docker compose e aponte a URL aqui (o padrão do projeto é a porta 7006).
TORRENT_INDEXER_URL = os.environ.get("IPTV_TORRENT_INDEXER_URL", "http://localhost:7006").rstrip("/")

# Acervo YIFY offline (índice do repositório makkoncept/movie_torrents):
# 10.260 filmes com o infohash embutido na URL de download. São só 2,8 MB de
# JSON — os arquivos .torrent do repositório original não são necessários.
YIFY_CATALOG_DIR = os.environ.get("IPTV_YIFY_CATALOG_DIR") or os.path.join(DATA_DIR, "catalogs", "yify")

# Legendas: chave opcional da API do OpenSubtitles (opensubtitles.com/consumers).
# Sem ela, só são usadas as legendas que vierem dentro do próprio torrent.
OPENSUBTITLES_API_KEY = os.environ.get("OPENSUBTITLES_API_KEY", "")
SUBTITLE_LANGUAGES = os.environ.get("IPTV_SUBTITLE_LANGS", "pt-BR,pt,en")

os.makedirs(TORRENT_DIR, exist_ok=True)

CACHE_TTL = 3600  # 1 hora de cache para listas M3U individuais
CATALOG_SCAN_INTERVAL = 8 * 3600  # 8 horas (28800 segundos) para varredura automática da Nossa TV
# Threads simultâneas na varredura. Com o cache de DNS ativo o gargalo deixa de
# ser a resolução de nomes, mas manter isso moderado evita saturar o proxy de
# rede do WSL2 (que degrada o DNS da máquina inteira, não só do app).
CATALOG_MAX_WORKERS = int(os.environ.get("IPTV_SCAN_WORKERS", "24"))
USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 IPTVSmartersPro"
