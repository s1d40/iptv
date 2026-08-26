"""
Módulo de Cinema e Séries On-Demand (TMDB + Auto-Scanner Multi-Servidores).
"""

from core.vod.providers import (
    search_vod_titles,
    get_trending_vod,
    get_embed_url,
    resolve_best_vod_servers,
    VOD_PROVIDERS
)
from core.vod.tmdb import (
    get_trending_tmdb,
    search_tmdb_titles,
    get_tmdb_details
)
