"""
Integração Oficial TMDB (The Movie Database) para Metadados, Capas HD e Catálogo VOD Expandido.
"""

import os
import json
import time
import urllib.request
import urllib.parse
import concurrent.futures
from core.config import DATA_DIR, CACHE_DIR, USER_AGENT

TMDB_CONFIG_FILE = os.path.join(DATA_DIR, "tmdb_config.json")
TMDB_CACHE_DIR = os.path.join(CACHE_DIR, "tmdb")
os.makedirs(TMDB_CACHE_DIR, exist_ok=True)

# Mapeamento de Gêneros TMDB para Português
TMDB_GENRES = {
    28: "Ação",
    12: "Aventura",
    16: "Animação",
    35: "Comédia",
    80: "Crime",
    99: "Documentário",
    18: "Drama",
    10751: "Família",
    14: "Fantasia",
    36: "História",
    27: "Terror",
    10402: "Música",
    9648: "Mistério",
    10749: "Romance",
    878: "Ficção Científica",
    10770: "Cinema TV",
    53: "Suspense",
    10752: "Guerra",
    37: "Faroeste",
    10759: "Ação & Aventura",
    10762: "Kids",
    10763: "Notícias",
    10764: "Reality",
    10765: "Sci-Fi & Fantasia",
    10766: "Novela",
    10767: "Talk Show",
    10768: "Guerra & Política"
}

def get_tmdb_api_key():
    if os.path.exists(TMDB_CONFIG_FILE):
        try:
            with open(TMDB_CONFIG_FILE, "r", encoding="utf-8") as f:
                cfg = json.load(f)
                return cfg.get("api_key") or "a5baf22a8c9d322f58bc1a846eb476ad"
        except Exception:
            pass
    return os.environ.get("TMDB_API_KEY", "a5baf22a8c9d322f58bc1a846eb476ad")

def fetch_tmdb_api(endpoint, params=None, cache_ttl=3600):
    """
    Executa requisição à API v3 do TMDB em português com cache local inteligente.
    """
    if params is None:
        params = {}
    
    api_key = get_tmdb_api_key()
    params["api_key"] = api_key
    params.setdefault("language", "pt-BR")
    
    query_str = urllib.parse.urlencode(params)
    full_url = f"https://api.themoviedb.org/3{endpoint}?{query_str}"
    
    # Cache key
    cache_key = urllib.parse.quote(f"{endpoint}_{query_str}".replace("/", "_"), safe="")[:80]
    cache_file = os.path.join(TMDB_CACHE_DIR, f"{cache_key}.json")
    
    now = time.time()
    if os.path.exists(cache_file):
        try:
            if now - os.path.getmtime(cache_file) < cache_ttl:
                with open(cache_file, "r", encoding="utf-8") as f:
                    return json.load(f)
        except Exception:
            pass
            
    req = urllib.request.Request(full_url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            try:
                with open(cache_file, "w", encoding="utf-8") as f:
                    json.dump(data, f, ensure_ascii=False)
            except Exception:
                pass
            return data
    except Exception as e:
        print(f"[TMDB Error] {endpoint}: {e}")
        if os.path.exists(cache_file):
            try:
                with open(cache_file, "r", encoding="utf-8") as f:
                    return json.load(f)
            except Exception:
                pass
        return {}

def format_tmdb_item(item, forced_category=None):
    """
    Padroniza o objeto TMDB para a interface do nosso player com gêneros ricos.
    """
    media_type = item.get("media_type")
    if not media_type:
        media_type = "tv" if "first_air_date" in item or "name" in item else "movie"
        
    title = item.get("title") or item.get("name") or "Sem título"
    original_title = item.get("original_title") or item.get("original_name") or ""
    overview = item.get("overview") or "Sinopse não disponível em português."
    vote_avg = round(item.get("vote_average", 0.0), 1)
    
    date_str = item.get("release_date") or item.get("first_air_date") or ""
    year = date_str.split("-")[0] if date_str else None
    
    poster_path = item.get("poster_path")
    poster_url = f"https://image.tmdb.org/t/p/w500{poster_path}" if poster_path else ""
    
    backdrop_path = item.get("backdrop_path")
    backdrop_url = f"https://image.tmdb.org/t/p/original{backdrop_path}" if backdrop_path else ""
    
    is_series = media_type in ["tv", "series"]
    
    genre_ids = item.get("genre_ids", [])
    genre_names = [TMDB_GENRES[gid] for gid in genre_ids if gid in TMDB_GENRES]
    
    if forced_category:
        category = forced_category
    elif genre_names:
        category = f"{'📺 Série' if is_series else '🎬 Filme'} • {genre_names[0]}"
    else:
        category = "📺 Séries" if is_series else "🎬 Filmes"
    
    return {
        "id": item.get("id"),
        "tmdb_id": item.get("id"),
        "title": title,
        "original_title": original_title,
        "overview": overview,
        "year": year,
        "rating": vote_avg,
        "type": "series" if is_series else "movie",
        "category": category,
        "genres": genre_names,
        "poster": poster_url,
        "backdrop": backdrop_url,
        "vote_count": item.get("vote_count", 0)
    }

def get_trending_tmdb(media_type="all", time_window="week", page=1):
    """
    Retorna um catálogo rico e volumoso (mais de 200 títulos) cobrindo filmes e séries em alta.
    """
    tasks = [
        ("/trending/movie/week", {"page": 1}, "🎬 Filmes (Em Alta)"),
        ("/trending/movie/week", {"page": 2}, "🎬 Filmes (Em Alta)"),
        ("/trending/movie/week", {"page": 3}, "🎬 Filmes (Lançamentos)"),
        ("/movie/popular", {"page": 1}, "🎬 Filmes (Populares)"),
        ("/movie/popular", {"page": 2}, "🎬 Filmes (Populares)"),
        ("/movie/top_rated", {"page": 1}, "⭐ Mais Bem Avaliados"),
        ("/trending/tv/week", {"page": 1}, "📺 Séries (Em Alta)"),
        ("/trending/tv/week", {"page": 2}, "📺 Séries (Em Alta)"),
        ("/tv/popular", {"page": 1}, "📺 Séries (Populares)"),
        ("/tv/popular", {"page": 2}, "📺 Séries (Populares)"),
        ("/tv/top_rated", {"page": 1}, "⭐ Séries Clássicas")
    ]
    
    collected = []
    seen_ids = set()
    
    def worker(task):
        endpoint, params, cat = task
        data = fetch_tmdb_api(endpoint, params)
        res = []
        for it in data.get("results", []):
            if it.get("poster_path") and it.get("id"):
                formatted = format_tmdb_item(it, forced_category=cat)
                res.append(formatted)
        return res
        
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        results_lists = list(executor.map(worker, tasks))
        for res_list in results_lists:
            for item in res_list:
                uid = f"{item['type']}_{item['id']}"
                if uid not in seen_ids:
                    seen_ids.add(uid)
                    collected.append(item)
                    
    return collected

def search_tmdb_titles(query, page=1):
    """
    Busca inteligente e expandida no TMDB em múltiplos tipos (filmes e séries).
    """
    if not query or not query.strip():
        return get_trending_tmdb()
        
    # Busca 2 páginas simultâneas de resultados de pesquisa
    p1 = fetch_tmdb_api("/search/multi", {"query": query.strip(), "page": page, "include_adult": "false"})
    p2 = fetch_tmdb_api("/search/multi", {"query": query.strip(), "page": page + 1, "include_adult": "false"})
    
    raw_results = p1.get("results", []) + p2.get("results", [])
    collected = []
    seen_ids = set()
    
    for it in raw_results:
        mtype = it.get("media_type")
        if mtype in ["movie", "tv"] and (it.get("poster_path") or it.get("backdrop_path")):
            uid = f"{mtype}_{it.get('id')}"
            if uid not in seen_ids:
                seen_ids.add(uid)
                collected.append(format_tmdb_item(it))
                
    return collected

def get_tmdb_details(media_type, tmdb_id):
    """
    Retorna detalhes completos (temporadas, episódios, duração, gêneros, trailers).
    """
    endpoint = f"/{media_type}/{tmdb_id}"
    data = fetch_tmdb_api(endpoint, {"append_to_response": "videos,credits,external_ids"})
    
    if not data or "id" not in data:
        return None
        
    formatted = format_tmdb_item(data)
    formatted["genres"] = [g.get("name") for g in data.get("genres", [])]
    formatted["runtime"] = data.get("runtime") or (data.get("episode_run_time", [None])[0] if data.get("episode_run_time") else None)
    formatted["number_of_seasons"] = data.get("number_of_seasons", 1)
    formatted["number_of_episodes"] = data.get("number_of_episodes", 1)
    formatted["seasons"] = [
        {
            "season_number": s.get("season_number"),
            "name": s.get("name"),
            "episode_count": s.get("episode_count"),
            "poster": f"https://image.tmdb.org/t/p/w300{s.get('poster_path')}" if s.get("poster_path") else ""
        }
        for s in data.get("seasons", []) if s.get("season_number", 0) > 0
    ]
    
    ext = data.get("external_ids", {})
    if ext.get("imdb_id"):
        formatted["imdb_id"] = ext.get("imdb_id")
        
    return formatted
