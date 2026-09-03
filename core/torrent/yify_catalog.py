"""
Acervo YIFY offline (índice de makkoncept/movie_torrents).

O repositório original tem 10 mil arquivos .torrent (381 MB), mas o que
interessa está nos JSONs de "torrent links": cada título aponta para
`https://yts.am/torrent/download/<INFOHASH>`, e o infohash é tudo que a engine
precisa para montar um magnet. São 2,8 MB de índice em vez de 789 MB de clone.

Como o acervo é de 2019 e não traz contagem de peers, os seeds são consultados
ao vivo nos trackers (scrape UDP) e os metadados vêm do TMDB, casando por
título + ano.
"""

import os
import re
import json
import glob
import time
import threading

from core.config import YIFY_CATALOG_DIR
from core.torrent.search import build_magnet
from core.torrent.tracker_scrape import scrape as scrape_trackers

TITLE_YEAR_RE = re.compile(r"^(.*)\s*\((\d{4})\)\s*$")
HASH_RE = re.compile(r"/([0-9A-Fa-f]{40})\s*$")

# "1080_bluray" -> ("1080p", "BLURAY")
QUALITY_MAP = {
    "2160_bluray": ("2160p", "BLURAY"),
    "2160_web": ("2160p", "WEB"),
    "1080_bluray": ("1080p", "BLURAY"),
    "1080_web": ("1080p", "WEB"),
    "720_bluray": ("720p", "BLURAY"),
    "720_web": ("720p", "WEB"),
    "480_bluray": ("480p", "BLURAY"),
    "480_web": ("480p", "WEB")
}

QUALITY_ORDER = {"2160p": 0, "1080p": 1, "720p": 2, "480p": 3}

_INDEX = None
_INDEX_LOCK = threading.Lock()


def is_available():
    return bool(_catalog_files())


def _catalog_files():
    if not YIFY_CATALOG_DIR or not os.path.isdir(YIFY_CATALOG_DIR):
        return []
    return sorted(glob.glob(os.path.join(YIFY_CATALOG_DIR, "*.json")))


def _parse_entry(raw_title, versions):
    match = TITLE_YEAR_RE.match(raw_title.strip())
    if match:
        title, year = match.group(1).strip(), int(match.group(2))
    else:
        title, year = raw_title.strip(), None

    sources = []
    for key, url in (versions or {}).items():
        if not url:
            continue
        hash_match = HASH_RE.search(str(url).strip())
        if not hash_match:
            continue
        quality, source = QUALITY_MAP.get(key, (key, ""))
        sources.append({
            "quality": quality,
            "source": source,
            "hash": hash_match.group(1).lower()
        })

    if not sources:
        return None

    sources.sort(key=lambda s: QUALITY_ORDER.get(s["quality"], 9))
    return {
        "title": title,
        "year": year,
        "search_key": _normalize(title),
        "sources": sources
    }


def _normalize(text):
    import unicodedata
    text = unicodedata.normalize("NFD", text or "")
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9 ]+", " ", text.lower()).strip()


def get_index():
    """Carrega e mantém o índice em memória (custa ~1s uma única vez)."""
    global _INDEX
    with _INDEX_LOCK:
        if _INDEX is not None:
            return _INDEX

        entries = []
        seen = set()
        for path in _catalog_files():
            try:
                with open(path, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except Exception as e:
                print(f"[YIFY] falha lendo {os.path.basename(path)}: {e}")
                continue

            for raw_title, versions in (data or {}).items():
                entry = _parse_entry(raw_title, versions)
                if not entry:
                    continue
                key = (entry["search_key"], entry["year"])
                if key in seen:
                    continue
                seen.add(key)
                entries.append(entry)

        entries.sort(key=lambda e: (e["title"].lower(), e["year"] or 0))
        _INDEX = entries
        print(f"[YIFY] acervo offline carregado: {len(entries)} filmes")
        return _INDEX


def _to_item(entry, seeds_by_hash=None):
    seeds_by_hash = seeds_by_hash or {}
    torrents = []
    for source in entry["sources"]:
        stats = seeds_by_hash.get(source["hash"], {})
        name = f"{entry['title']} ({entry['year']}) {source['quality']} {source['source']}"
        torrents.append({
            "quality": source["quality"],
            "source": source["source"],
            "codec": "",
            "size": "",
            "size_bytes": 0,
            "seeds": stats.get("seeds", 0),
            "peers": stats.get("peers", 0),
            "hash": source["hash"],
            "raw_name": name,
            "indexer": "YIFY",
            "seeds_known": bool(stats),
            "magnet": build_magnet(source["hash"], name)
        })

    torrents.sort(key=lambda t: (-t["seeds"], QUALITY_ORDER.get(t["quality"], 9)))

    return {
        "id": entry["sources"][0]["hash"],
        "title": entry["title"],
        "title_long": f"{entry['title']} ({entry['year']})" if entry["year"] else entry["title"],
        "year": entry["year"],
        "rating": 0,
        "genres": [],
        "summary": "",
        "poster": "",
        "background": "",
        "imdb_code": "",
        "type": "movie",
        "source": "YIFY",
        "torrents": torrents,
        "best_seeds": max((t["seeds"] for t in torrents), default=0)
    }


def _with_seeds(entries, scrape_seeds=True, timeout=4.0):
    items = [_to_item(e) for e in entries]
    if not scrape_seeds or not items:
        return items

    hashes = [t["hash"] for item in items for t in item["torrents"]]
    try:
        stats = scrape_trackers(hashes, timeout=timeout)
    except Exception as e:
        print(f"[YIFY] scrape de trackers falhou: {e}")
        return items

    if not stats:
        return items

    for item in items:
        for torrent in item["torrents"]:
            info = stats.get(torrent["hash"])
            if info:
                torrent["seeds"] = info["seeds"]
                torrent["peers"] = info["peers"]
                torrent["seeds_known"] = True
        item["torrents"].sort(key=lambda t: (-t["seeds"], QUALITY_ORDER.get(t["quality"], 9)))
        item["best_seeds"] = max((t["seeds"] for t in item["torrents"]), default=0)

    return items


def search(query, limit=40, scrape_seeds=True):
    """Busca no acervo offline por título (sem acento, sem pontuação)."""
    index = get_index()
    if not query or not query.strip():
        return []

    tokens = [t for t in _normalize(query).split() if t]
    if not tokens:
        return []

    exatos, parciais = [], []
    for entry in index:
        key = entry["search_key"]
        if not all(t in key for t in tokens):
            continue
        (exatos if key.startswith(tokens[0]) else parciais).append(entry)
        if len(exatos) >= limit:
            break

    encontrados = (exatos + parciais)[:limit]
    return _with_seeds(encontrados, scrape_seeds=scrape_seeds)


def search_by_year_title(title, year, limit=5):
    """Casamento preciso usado quando o título vem do TMDB/IMDb."""
    index = get_index()
    alvo = _normalize(title)
    candidatos = [e for e in index if e["search_key"] == alvo]
    if year:
        exatos = [e for e in candidatos if e["year"] and abs(e["year"] - int(year)) <= 1]
        if exatos:
            candidatos = exatos
    return _with_seeds(candidatos[:limit])


def browse(page=1, limit=60, scrape_seeds=True):
    """Navegação alfabética paginada (o acervo não tem sinal de popularidade)."""
    index = get_index()
    start = max(0, (page - 1) * limit)
    return _with_seeds(index[start:start + limit], scrape_seeds=scrape_seeds)


def catalog_stats():
    index = get_index()
    anos = [e["year"] for e in index if e["year"]]
    return {
        "available": bool(index),
        "total_movies": len(index),
        "total_torrents": sum(len(e["sources"]) for e in index),
        "year_range": [min(anos), max(anos)] if anos else [],
        "directory": YIFY_CATALOG_DIR
    }
