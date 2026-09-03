"""
Indexadores públicos de torrent além do YTS: séries, listas "top seeds" e
busca combinada.

Fontes:
  * YTS   -> filmes, com pôster, nota e qualidades separadas (via search.py)
  * TPB   -> API JSON do apibay: busca geral e listas Top 100 por categoria,
             já ordenadas por seeders (é daqui que sai a lista "mais peers")
  * EZTV  -> API JSON de séries, com temporada/episódio e seeds

Tudo é normalizado no mesmo formato que a interface já usa para o YTS, então
um resultado do TPB vira um "filme" com um único torrent dentro.
"""

import re
import json
import time
import urllib.parse
import urllib.request
import concurrent.futures

from core.config import USER_AGENT, TORRENT_INDEXER_URL
from core.torrent.engine import human_size
from core.torrent import yify_catalog
from core.torrent.search import (
    build_magnet,
    _cached_get,
    _cached_put,
    search_movies as yts_search,
    popular_movies as yts_popular
)

# ---------------------------------------------------------------- endpoints

TPB_MIRRORS = [
    "https://apibay.org",
    "https://thepiratebay.party/apibay",
    "https://tpb.party/apibay"
]

EZTV_MIRRORS = [
    "https://eztvx.to/api",
    "https://eztv.re/api",
    "https://eztv.wf/api"
]

# Indexador brasileiro auto-hospedado (felipemarinho97/torrent-indexer).
# É a única fonte daqui com conteúdo DUBLADO em PT-BR, então tem prioridade
# na busca. Os nomes abaixo são as rotas /indexers/<nome> do projeto.
BR_INDEXER_SITES = [
    "comando_torrents",
    "bludv",
    "torrent-dos-filmes",
    "starck-filmes",
    "rede_torrent",
    "vaca_torrent"
]

# Categorias do TPB usadas nas listas Top 100
TPB_TOP_LISTS = {
    "movies": ("201", "🎬 Filmes"),
    "hd_movies": ("207", "🎬 Filmes HD"),
    "series": ("205", "📺 Séries"),
    "hd_series": ("208", "📺 Séries HD"),
    "video": ("200", "🎞️ Vídeo em geral")
}

REQUEST_TIMEOUT = 7
# Orçamento total de espera: o usuário não pode ficar 40s olhando o spinner
# só porque um mirror caiu. O que chegou dentro do prazo já é exibido.
GATHER_DEADLINE = 12
ENRICH_DEADLINE = 6
# Quando ninguém responde, lembra disso por pouco tempo para o próximo clique
# não repetir a espera inteira.
EMPTY_CACHE_TTL = 120

# ------------------------------------------------------- parsing de release

RESOLUTION_RE = re.compile(r"\b(2160p|4k|uhd|1080p|720p|480p|360p)\b", re.I)
SOURCE_RE = re.compile(r"\b(bluray|blu-ray|bdrip|brrip|web-?dl|webrip|web|hdtv|hdrip|dvdrip|remux|cam|ts)\b", re.I)
EPISODE_RE = re.compile(r"\bS(\d{1,2})[\s._-]?E(\d{1,3})\b", re.I)
SEASON_RE = re.compile(r"\b(?:season|temporada)[\s._-]?(\d{1,2})\b", re.I)
YEAR_RE = re.compile(r"\b(19\d{2}|20\d{2})\b")

# Tudo a partir daqui é ruído técnico do nome do release
NOISE_RE = re.compile(
    r"\b(2160p|4k|uhd|1080p|720p|480p|bluray|blu-ray|bdrip|brrip|web-?dl|webrip|hdtv|hdrip|"
    r"dvdrip|remux|x264|x265|h264|h265|hevc|avc|aac|ac3|dts|ddp?5\.1|10bit|hdr|dual|dublado|"
    r"legendado|nacional|multi|s\d{1,2}e\d{1,3}|complete)\b",
    re.I
)


def _normalize_release_name(name):
    """Transforma 'Duna.Parte.2.2024.1080p.WEB-DL.x264' em 'Duna Parte 2'."""
    cleaned = re.sub(r"[._]+", " ", name or "").strip()
    match = NOISE_RE.search(cleaned)
    if match:
        cleaned = cleaned[:match.start()]
    else:
        year = YEAR_RE.search(cleaned)
        if year and year.start() > 3:
            cleaned = cleaned[:year.start()]
    cleaned = re.sub(r"[\[\(\{].*?[\]\)\}]", " ", cleaned)
    # Ano e "Season N" já viram campos próprios: fora do título eles só atrapalham
    # a busca de pôster no TMDB.
    cleaned = re.sub(r"\s*\b(?:19|20)\d{2}\b\s*$", "", cleaned)
    cleaned = re.sub(r"\s*\b(?:season|temporada)\s*\d{1,2}\b\s*$", "", cleaned, flags=re.I)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" -–—.")
    return cleaned or (name or "").strip()


def _detect_quality(name):
    match = RESOLUTION_RE.search(name or "")
    if not match:
        return "SD"
    value = match.group(1).lower()
    return "2160p" if value in ("4k", "uhd") else value


def _detect_source(name):
    match = SOURCE_RE.search(name or "")
    return match.group(1).upper().replace("BLU-RAY", "BLURAY") if match else ""


def _detect_episode(name):
    match = EPISODE_RE.search(name or "")
    if match:
        return int(match.group(1)), int(match.group(2))
    season = SEASON_RE.search(name or "")
    if season:
        return int(season.group(1)), None
    return None, None


def _year_of(name):
    match = YEAR_RE.search(name or "")
    return int(match.group(1)) if match else None


# --------------------------------------------------------------- requisição

def _get_json(mirrors, path, params=None, timeout=REQUEST_TIMEOUT):
    """Tenta cada mirror em sequência até um devolver JSON válido."""
    query = f"?{urllib.parse.urlencode(params)}" if params else ""
    last_err = None
    for base in mirrors:
        url = f"{base}{path}{query}"
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": USER_AGENT,
                "Accept": "application/json"
            })
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8", errors="ignore"))
        except Exception as e:
            last_err = e
            continue
    if last_err:
        print(f"[Indexers] Todos os mirrors falharam em {path}: {last_err}")
    return None


def _gather(tasks, deadline=GATHER_DEADLINE, status=None):
    """
    Roda as buscas em paralelo e devolve o que tiver chegado até o prazo.
    Fonte lenta ou fora do ar não segura as outras.

    Se `status` for um dict, ele recebe quais fontes responderam e quais não —
    a interface usa isso para avisar que o provedor pode estar bloqueando o
    indexador, em vez de mostrar uma lista vazia sem explicação.
    """
    results = []
    ok, failed = [], []
    if not tasks:
        return results

    executor = concurrent.futures.ThreadPoolExecutor(max_workers=len(tasks))
    futures = {executor.submit(fn): name for name, fn in tasks}
    try:
        for future in concurrent.futures.as_completed(futures, timeout=deadline):
            name = futures[future]
            try:
                items = future.result() or []
                results.extend(items)
                ok.append(name)
            except Exception as e:
                failed.append(name)
                print(f"[Indexers] {name} falhou: {e}")
    except concurrent.futures.TimeoutError:
        pendentes = [futures[f] for f in futures if not f.done()]
        failed.extend(pendentes)
        print(f"[Indexers] prazo esgotado; ignorando: {', '.join(pendentes)}")
    finally:
        # Não bloqueia o request: as threads pendentes morrem sozinhas
        executor.shutdown(wait=False, cancel_futures=True)

    if status is not None:
        status["ok"] = ok
        status["failed"] = failed
    return results


# -------------------------------------------------------------- item padrão

def _make_item(title, torrent, media_type="movie", year=None, poster="", extra=None):
    """Monta o objeto no formato que a interface já consome (igual ao do YTS)."""
    item = {
        "id": torrent["hash"],
        "title": title,
        "title_long": torrent.get("raw_name", title),
        "year": year,
        "rating": 0,
        "genres": [],
        "summary": "",
        "poster": poster,
        "background": "",
        "imdb_code": (extra or {}).get("imdb_code", ""),
        "type": media_type,
        "source": torrent.get("indexer", ""),
        "torrents": [torrent],
        "best_seeds": torrent.get("seeds", 0)
    }
    if extra:
        item.update({k: v for k, v in extra.items() if k not in item or not item[k]})
    return item


def _make_torrent(name, info_hash, seeds, peers, size_bytes, indexer):
    return {
        "quality": _detect_quality(name),
        "source": _detect_source(name),
        "codec": "",
        "size": human_size(size_bytes),
        "size_bytes": int(size_bytes or 0),
        "seeds": int(seeds or 0),
        "peers": int(peers or 0),
        "hash": info_hash,
        "raw_name": name,
        "indexer": indexer,
        "magnet": build_magnet(info_hash, name)
    }


# ------------------------------------------------------------------ The Pirate Bay

def _tpb_parse(rows, indexer="TPB"):
    items = []
    for row in rows or []:
        info_hash = (row.get("info_hash") or "").strip()
        # A API devolve uma linha sentinela quando não há resultado
        if not info_hash or info_hash == "0000000000000000000000000000000000000000":
            continue
        if row.get("name", "").lower().startswith("no results"):
            continue

        name = row.get("name", "")
        category = str(row.get("category", ""))
        season, episode = _detect_episode(name)
        is_series = category in ("205", "208") or season is not None

        torrent = _make_torrent(
            name, info_hash, row.get("seeders"), row.get("leechers"),
            row.get("size", 0), indexer
        )
        extra = {"imdb_code": row.get("imdb") or ""}
        if season is not None:
            extra["season"] = season
        if episode is not None:
            extra["episode"] = episode

        items.append(_make_item(
            _normalize_release_name(name),
            torrent,
            media_type="series" if is_series else "movie",
            year=_year_of(name),
            extra=extra
        ))
    return items


def tpb_search(query, category=0):
    data = _get_json(TPB_MIRRORS, "/q.php", {"q": query, "cat": category})
    return _tpb_parse(data)


def tpb_top(kind="video"):
    category, _label = TPB_TOP_LISTS.get(kind, TPB_TOP_LISTS["video"])
    data = _get_json(TPB_MIRRORS, f"/precompiled/data_top100_{category}.json")
    return _tpb_parse(data)


# ------------------------------------------------- Indexador brasileiro (self-hosted)

def _br_rows(payload):
    """A resposta pode vir como {"results": [...]} ou como lista pura."""
    if isinstance(payload, dict):
        for key in ("results", "data", "torrents", "items"):
            if isinstance(payload.get(key), list):
                return payload[key]
        return []
    if isinstance(payload, list):
        return payload
    return []


def _br_audio_tags(audio):
    """
    Converte o campo `audio` do indexador em selos legíveis.
    Aceita lista de strings ou de objetos, e nomes em inglês ou português.
    """
    tags = []
    for entry in audio or []:
        name = entry if isinstance(entry, str) else (
            entry.get("language") or entry.get("name") or entry.get("audio") or ""
        )
        low = str(name).lower()
        if any(k in low for k in ("portug", "pt-br", "pt_br", "brazil", "dublado")):
            tags.append("DUBLADO")
        elif any(k in low for k in ("english", "ingl", "eng")):
            tags.append("INGLÊS")
        elif low.strip():
            tags.append(str(name).upper()[:12])
    # Sem repetir e mantendo a ordem
    return list(dict.fromkeys(tags))


def _br_parse(payload):
    items = []
    for row in _br_rows(payload):
        if not isinstance(row, dict):
            continue

        magnet = row.get("magnet_link") or row.get("magnet") or ""
        info_hash = (row.get("info_hash") or row.get("infoHash") or "").strip()
        if not info_hash and magnet:
            match = re.search(r"btih:([0-9a-fA-F]{40}|[a-zA-Z2-7]{32})", magnet)
            info_hash = match.group(1) if match else ""
        if not info_hash and not magnet:
            continue

        raw_name = row.get("title") or row.get("original_title") or "Torrent"
        seeds = row.get("seed_count", row.get("seeders", 0)) or 0
        peers = row.get("leech_count", row.get("leechers", 0)) or 0

        torrent = _make_torrent(raw_name, info_hash or magnet, seeds, peers, 0, "BR")
        # O indexador entrega o tamanho já formatado ("2.5 GB") e o magnet com
        # os trackers dos sites brasileiros: melhor usar os originais.
        if row.get("size"):
            torrent["size"] = str(row["size"])
            torrent["size_bytes"] = 0
        if magnet:
            torrent["magnet"] = magnet

        audio_tags = _br_audio_tags(row.get("audio"))
        torrent["audio"] = audio_tags

        season, episode = _detect_episode(raw_name)
        is_series = season is not None

        year = row.get("year")
        try:
            year = int(str(year)[:4]) if year else _year_of(raw_name)
        except (TypeError, ValueError):
            year = _year_of(raw_name)

        title = row.get("original_title") or row.get("title") or raw_name
        items.append(_make_item(
            _normalize_release_name(title),
            torrent,
            media_type="series" if is_series else "movie",
            year=year,
            extra={
                "imdb_code": row.get("imdb") or "",
                "audio": audio_tags,
                "season": season,
                "episode": episode,
                "details_url": row.get("details") or ""
            }
        ))
    return items


def br_indexer_available(timeout=3):
    """Diz se o serviço do indexador brasileiro está de pé."""
    if not TORRENT_INDEXER_URL:
        return False
    try:
        req = urllib.request.Request(TORRENT_INDEXER_URL + "/", headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status < 500
    except Exception:
        return False


def br_indexer_search(query, site=None, filter_results=True):
    """
    Busca no indexador brasileiro. Sem `site`, usa a rota /search, que consulta
    todos os sites de uma vez; com `site`, vai direto em /indexers/<site>.
    """
    if not TORRENT_INDEXER_URL:
        return []

    path = f"/indexers/{site}" if site else "/search"
    params = {"q": query}
    if filter_results:
        params["filter_results"] = "true"

    payload = _get_json([TORRENT_INDEXER_URL], path, params)
    if payload is None and not site:
        # Versões mais antigas não têm /search: cai para os indexadores um a um
        combined = []
        for name in BR_INDEXER_SITES[:3]:
            combined.extend(_br_parse(_get_json([TORRENT_INDEXER_URL], f"/indexers/{name}", params)))
        return combined
    return _br_parse(payload)


# ------------------------------------------------------------------------ EZTV

def _eztv_parse(payload):
    items = []
    for row in (payload or {}).get("torrents", []) or []:
        info_hash = (row.get("hash") or "").strip()
        if not info_hash:
            continue

        name = row.get("title") or row.get("filename") or "Episódio"
        torrent = _make_torrent(
            name, info_hash, row.get("seeds"), row.get("peers"),
            row.get("size_bytes", 0), "EZTV"
        )
        # O EZTV já entrega o magnet pronto, com trackers próprios
        if row.get("magnet_url"):
            torrent["magnet"] = row["magnet_url"]

        season = int(row.get("season") or 0) or None
        episode = int(row.get("episode") or 0) or None
        imdb = row.get("imdb_id") or ""

        items.append(_make_item(
            _normalize_release_name(name),
            torrent,
            media_type="series",
            year=None,
            poster=row.get("large_screenshot") or "",
            extra={
                "imdb_code": f"tt{imdb}" if imdb and not imdb.startswith("tt") else imdb,
                "season": season,
                "episode": episode
            }
        ))
    return items


def eztv_search(query=None, imdb_id=None, limit=100, page=1):
    params = {"limit": min(max(limit, 1), 100), "page": page}
    if imdb_id:
        params["imdb_id"] = imdb_id.replace("tt", "")
    payload = _get_json(EZTV_MIRRORS, "/get-torrents", params)
    items = _eztv_parse(payload)

    if query:
        tokens = [t for t in re.split(r"\s+", query.lower()) if t]
        items = [
            i for i in items
            if all(t in (i["title"] + " " + i["torrents"][0]["raw_name"]).lower() for t in tokens)
        ]
    return items


def yify_smart_search(query, limit=20):
    """
    Busca no acervo YIFY offline. Os títulos lá são todos em inglês, então
    quando a busca em português não acha nada, o TMDB resolve o nome original
    e o ano — e aí o casamento é exato.
    """
    if not yify_catalog.is_available():
        return []

    resultados = yify_catalog.search(query, limit=limit)
    if resultados:
        # Já achou no índice local: não faz sentido pagar uma ida ao TMDB só
        # para traduzir um título que evidentemente já estava em inglês.
        return resultados

    # O acervo YIFY é todo em inglês. Pedimos ao TMDB a versão em inglês do
    # título: para "Cidade de Deus" o original também é português, então só o
    # campo `title` da busca em en-US entrega "City of God".
    candidatos = []
    try:
        from core.vod.tmdb import fetch_tmdb_api, format_tmdb_item
        dados = fetch_tmdb_api("/search/multi", {
            "query": query,
            "language": "en-US",
            "include_adult": "false"
        })
        for bruto in (dados.get("results") or [])[:5]:
            if bruto.get("media_type") not in (None, "movie"):
                continue
            item = format_tmdb_item(bruto)
            if item.get("type") == "movie":
                candidatos.append(item)
    except Exception:
        candidatos = []

    vistos = {i["id"] for i in resultados}
    for tmdb_item in candidatos:
        # `title` vem em inglês (busca en-US); `original_title` cobre o caso do
        # filme estrangeiro cujo nome de catálogo é o original.
        nomes = [n for n in (tmdb_item.get("title"), tmdb_item.get("original_title")) if n]
        achados = []
        for nome in nomes:
            achados = yify_catalog.search_by_year_title(nome, tmdb_item.get("year"))
            if achados:
                break

        for item in achados:
            if item["id"] in vistos:
                continue
            vistos.add(item["id"])
            # Já aproveita os metadados do TMDB que motivaram o casamento
            item["poster"] = tmdb_item.get("poster") or ""
            item["rating"] = tmdb_item.get("rating") or 0
            item["summary"] = tmdb_item.get("overview") or ""
            item["genres"] = tmdb_item.get("genres") or []
            item["tmdb_id"] = tmdb_item.get("id")
            resultados.append(item)

    return resultados[:limit]


# ------------------------------------------------- enriquecimento com pôster

def _enrich_with_tmdb(items, max_items=48):
    """
    TPB e EZTV não têm capa. Busca no TMDB pelo título limpo (com cache em
    disco do módulo de VOD) para a grade não ficar só com texto.
    """
    from core.vod.tmdb import search_tmdb_titles

    targets = [i for i in items[:max_items] if not i.get("poster")]
    if not targets:
        return items

    # Títulos repetidos (vários episódios da mesma série) fazem uma busca só
    by_title = {}
    for item in targets:
        by_title.setdefault(item["title"].lower(), []).append(item)

    def lookup(title_key):
        group = by_title[title_key]
        query = group[0]["title"]
        if len(query) < 3:
            return
        try:
            results = search_tmdb_titles(query)
        except Exception:
            return
        if not results:
            return

        # Com o ano em mãos o casamento fica muito mais preciso (há dezenas de
        # refilmagens com o mesmo nome no catálogo).
        ano = group[0].get("year")
        best = results[0]
        if ano:
            try:
                melhor_por_ano = next(
                    (r for r in results if r.get("year") and abs(int(r["year"]) - int(ano)) <= 1),
                    None
                )
                best = melhor_por_ano or best
            except (TypeError, ValueError):
                pass
        for item in group:
            item["poster"] = best.get("poster") or ""
            item["rating"] = best.get("rating") or 0
            item["summary"] = best.get("overview") or ""
            item["genres"] = best.get("genres") or []
            item["tmdb_id"] = best.get("id")
            item["media_type_tmdb"] = best.get("type")
            if not item.get("year"):
                item["year"] = best.get("year")

    executor = concurrent.futures.ThreadPoolExecutor(max_workers=8)
    futures = [executor.submit(lookup, key) for key in by_title.keys()]
    try:
        for _ in concurrent.futures.as_completed(futures, timeout=ENRICH_DEADLINE):
            pass
    except concurrent.futures.TimeoutError:
        print("[Indexers] busca de pôsteres no TMDB estourou o prazo")
    finally:
        executor.shutdown(wait=False, cancel_futures=True)

    return items


# --------------------------------------------------------------- API pública

def _dedupe(items):
    seen = set()
    unique = []
    for item in items:
        key = item["torrents"][0]["hash"].lower()
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    return unique


def _sort_by_seeds(items):
    return sorted(items, key=lambda i: i.get("best_seeds", 0), reverse=True)


def search_everywhere(query, media_type="all", min_seeds=0, limit=60, enrich=True, status=None):
    """
    Busca o mesmo termo em YTS (filmes), TPB (tudo) e EZTV (séries) ao mesmo
    tempo e devolve tudo junto, ordenado por seeds.
    """
    if not query or not query.strip():
        return []

    query = query.strip()
    cache_key = f"multi_{media_type}_{query.lower()}_{limit}"
    cached = _cached_get(cache_key)
    if cached is not None:
        return [i for i in cached if i.get("best_seeds", 0) >= min_seeds]
    if _cached_get(cache_key + "_vazio", ttl=EMPTY_CACHE_TTL) is not None:
        return []

    tasks = [("indexador_br", lambda: br_indexer_search(query))]
    if media_type in ("all", "movie"):
        tasks.append(("acervo_yify", lambda: yify_smart_search(query)))
        tasks.append(("yts", lambda: yts_search(query, limit=30)))
        tasks.append(("tpb_movies", lambda: tpb_search(query, category=201)))
        tasks.append(("tpb_hd_movies", lambda: tpb_search(query, category=207)))
    if media_type in ("all", "series"):
        tasks.append(("eztv", lambda: eztv_search(query=query)))
        tasks.append(("tpb_series", lambda: tpb_search(query, category=205)))
        tasks.append(("tpb_hd_series", lambda: tpb_search(query, category=208)))

    results = _sort_by_seeds(_dedupe(_gather(tasks, status=status)))[:limit]
    if enrich and results:
        results = _enrich_with_tmdb(results)

    if results:
        _cached_put(cache_key, results)
    else:
        _cached_put(cache_key + "_vazio", [])

    return [i for i in results if i.get("best_seeds", 0) >= min_seeds]


def top_seeded(kind="all", limit=60, enrich=True, status=None):
    """
    Lista "mais peers": Top 100 do TPB por categoria, complementada com os
    filmes mais baixados do YTS. Sempre ordenada por seeds.
    """
    cache_key = f"top_{kind}_{limit}"
    cached = _cached_get(cache_key)
    if cached is not None:
        return cached
    if _cached_get(cache_key + "_vazio", ttl=EMPTY_CACHE_TTL) is not None:
        return []

    if kind == "movies":
        tasks = [
            ("tpb_hd_movies", lambda: tpb_top("hd_movies")),
            ("tpb_movies", lambda: tpb_top("movies")),
            ("yts_popular", lambda: yts_popular(limit=30))
        ]
    elif kind == "series":
        tasks = [
            ("tpb_hd_series", lambda: tpb_top("hd_series")),
            ("tpb_series", lambda: tpb_top("series")),
            ("eztv_latest", lambda: eztv_search(limit=100))
        ]
    else:
        tasks = [
            ("tpb_hd_movies", lambda: tpb_top("hd_movies")),
            ("tpb_hd_series", lambda: tpb_top("hd_series")),
            ("tpb_video", lambda: tpb_top("video")),
            ("yts_popular", lambda: yts_popular(limit=30))
        ]

    results = _sort_by_seeds(_dedupe(_gather(tasks, status=status)))[:limit]
    if enrich and results:
        results = _enrich_with_tmdb(results)

    if results:
        _cached_put(cache_key, results)
    else:
        _cached_put(cache_key + "_vazio", [])
    return results


def series_by_imdb(imdb_id, limit=100):
    """Episódios de uma série específica, casando pelo IMDb ID vindo do TMDB."""
    items = eztv_search(imdb_id=imdb_id, limit=limit)
    return _sort_by_seeds(items)
