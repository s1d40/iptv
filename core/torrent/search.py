"""
Busca de filmes em indexadores públicos de torrent (YTS) com cache local.

O YTS expõe uma API JSON estável com pôster, ano, nota IMDb e uma lista de
torrents por qualidade (720p / 1080p / 2160p), incluindo seeds e tamanho.
"""

import os
import json
import time
import urllib.parse
import urllib.request

from core.config import CACHE_DIR, USER_AGENT
from core.torrent.engine import PUBLIC_TRACKERS, human_size

TORRENT_CACHE_DIR = os.path.join(CACHE_DIR, "torrent_search")
os.makedirs(TORRENT_CACHE_DIR, exist_ok=True)

SEARCH_CACHE_TTL = 1800  # 30 minutos

# Ordem importa: o primeiro que responder é usado. yts.mx está com o domínio
# fora do ar (NXDOMAIN), então fica por último.
YTS_MIRRORS = [
    "https://yts.rs/api/v2",
    "https://yts.lt/api/v2",
    "https://yts.am/api/v2",
    "https://yts.mx/api/v2"
]


def build_magnet(info_hash, display_name=""):
    """Monta um magnet completo (com trackers públicos) a partir do infohash."""
    magnet = f"magnet:?xt=urn:btih:{info_hash.lower()}"
    if display_name:
        magnet += f"&dn={urllib.parse.quote(display_name)}"
    magnet += "".join(f"&tr={urllib.parse.quote(t, safe='')}" for t in PUBLIC_TRACKERS)
    return magnet


def _cache_path(key):
    safe = urllib.parse.quote(key, safe="")[:120]
    return os.path.join(TORRENT_CACHE_DIR, f"{safe}.json")


def _cached_get(key, ttl=None):
    path = _cache_path(key)
    if os.path.exists(path):
        try:
            if time.time() - os.path.getmtime(path) < (ttl or SEARCH_CACHE_TTL):
                with open(path, "r", encoding="utf-8") as f:
                    return json.load(f)
        except Exception:
            pass
    return None


def _cached_put(key, value):
    try:
        with open(_cache_path(key), "w", encoding="utf-8") as f:
            json.dump(value, f, ensure_ascii=False)
    except Exception:
        pass


def _yts_request(endpoint, params):
    """Tenta os mirrors do YTS em sequência até um responder."""
    query = urllib.parse.urlencode(params)
    last_err = None
    for base in YTS_MIRRORS:
        url = f"{base}/{endpoint}?{query}"
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json"
            })
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            if data.get("status") == "ok":
                return data.get("data", {})
        except Exception as e:
            last_err = e
            continue
    if last_err:
        print(f"[Torrent Search] Todos os mirrors YTS falharam: {last_err}")
    return {}


def _format_movie(movie):
    torrents = []
    for t in movie.get("torrents", []) or []:
        info_hash = t.get("hash", "")
        if not info_hash:
            continue
        quality = t.get("quality", "?")
        source = (t.get("type") or "").upper()
        torrents.append({
            "quality": quality,
            "source": source,
            "codec": t.get("video_codec", ""),
            "size": t.get("size", ""),
            "size_bytes": t.get("size_bytes", 0),
            "seeds": t.get("seeds", 0),
            "peers": t.get("peers", 0),
            "hash": info_hash,
            "magnet": build_magnet(info_hash, f"{movie.get('title_long', movie.get('title', ''))} [{quality}]")
        })

    # Melhores seeds primeiro dentro de cada qualidade
    quality_rank = {"2160p": 0, "1080p": 1, "720p": 2, "480p": 3, "3D": 4}
    torrents.sort(key=lambda t: (quality_rank.get(t["quality"], 9), -t["seeds"]))

    return {
        "id": movie.get("id"),
        "title": movie.get("title", "Sem título"),
        "title_long": movie.get("title_long", ""),
        "year": movie.get("year"),
        "rating": movie.get("rating", 0),
        "runtime": movie.get("runtime", 0),
        "genres": movie.get("genres", []) or [],
        "summary": movie.get("summary") or movie.get("description_full") or "",
        "language": movie.get("language", ""),
        "poster": movie.get("large_cover_image") or movie.get("medium_cover_image") or "",
        "background": movie.get("background_image_original", ""),
        "imdb_code": movie.get("imdb_code", ""),
        "torrents": torrents,
        "best_seeds": max((t["seeds"] for t in torrents), default=0)
    }


def search_movies(query, limit=30, min_seeds=0, quality="all"):
    """Busca filmes por nome. Retorna a lista já formatada para a interface."""
    query = (query or "").strip()
    if not query:
        return []

    cache_key = f"search_{query.lower()}_{limit}_{quality}"
    cached = _cached_get(cache_key)
    if cached is not None:
        results = cached
    else:
        data = _yts_request("list_movies.json", {
            "query_term": query,
            "limit": min(max(limit, 1), 50),
            "sort_by": "seeds",
            "order_by": "desc",
            "quality": quality if quality != "all" else "all"
        })
        results = [_format_movie(m) for m in data.get("movies", []) or []]
        results = [r for r in results if r["torrents"]]
        if results:
            _cached_put(cache_key, results)

    if min_seeds:
        results = [r for r in results if r["best_seeds"] >= min_seeds]
    return results


def search_by_imdb(imdb_id):
    """Busca o torrent exato de um título usando o IMDb ID vindo do TMDB."""
    imdb_id = (imdb_id or "").strip()
    if not imdb_id:
        return []

    cache_key = f"imdb_{imdb_id}"
    cached = _cached_get(cache_key)
    if cached is not None:
        return cached

    data = _yts_request("list_movies.json", {"query_term": imdb_id, "limit": 5})
    results = [_format_movie(m) for m in data.get("movies", []) or []]
    results = [r for r in results if r["torrents"]]
    if results:
        _cached_put(cache_key, results)
    return results


def popular_movies(page=1, limit=30):
    """Catálogo inicial da aba Torrent: filmes recentes com mais seeds."""
    cache_key = f"popular_{page}_{limit}"
    cached = _cached_get(cache_key)
    if cached is not None:
        return cached

    data = _yts_request("list_movies.json", {
        "limit": min(max(limit, 1), 50),
        "page": page,
        "sort_by": "download_count",
        "order_by": "desc",
        "minimum_rating": 5
    })
    results = [_format_movie(m) for m in data.get("movies", []) or []]
    results = [r for r in results if r["torrents"]]
    if results:
        _cached_put(cache_key, results)
    return results


def format_torrent_label(t):
    return f"{t['quality']} {t['source']} • {t['size']} • {t['seeds']} seeds"


__all__ = [
    "search_movies",
    "search_by_imdb",
    "popular_movies",
    "build_magnet",
    "format_torrent_label",
    "human_size"
]
