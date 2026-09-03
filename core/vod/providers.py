"""
Provedores de Vídeo On-Demand (VidSrc, MultiEmbed, 2Embed, SmashyStream) e Scanner Inteligente de Servidores.
"""

import urllib.request
import urllib.parse
import json
import re
import time
import concurrent.futures

USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

VOD_PROVIDERS = {
    "vidlink": {
        "name": "VidLink 🍿 (Legendas CC)",
        "movie_url": "https://vidlink.pro/movie/{id}",
        "tv_url": "https://vidlink.pro/tv/{id}/{season}/{episode}"
    },
    "smashystream": {
        "name": "SmashyStream 🚀 (OpenSubtitles PT-BR)",
        "movie_url": "https://embed.smashystream.com/playere.php?tmdb={id}",
        "tv_url": "https://embed.smashystream.com/playere.php?tmdb={id}&season={season}&episode={episode}"
    },
    "multiembed": {
        "name": "MultiEmbed 🌐 (Multi-Fontes & Dublado)",
        "movie_url": "https://multiembed.mov/?video_id={id}&tmdb=1",
        "tv_url": "https://multiembed.mov/?video_id={id}&tmdb=1&s={season}&e={episode}"
    },
    "videasy": {
        "name": "Videasy.net ⚡ (Legendas CC)",
        "movie_url": "https://player.videasy.net/movie/{id}",
        "tv_url": "https://player.videasy.net/tv/{id}/{season}/{episode}"
    },
    "autoembed": {
        "name": "AutoEmbed 🎯 (Multi-Servidor)",
        "movie_url": "https://autoembed.co/movie/tmdb/{id}",
        "tv_url": "https://autoembed.co/tv/tmdb/{id}/{season}-{episode}"
    },
    "twoembed": {
        "name": "2Embed 🎬 (Ultra Rápido)",
        "movie_url": "https://www.2embed.cc/embed/{id}",
        "tv_url": "https://www.2embed.cc/embedtv/{id}&s={season}&e={episode}"
    },
    "vidsrc_in": {
        "name": "VidSrc.in 📡 (Servidor 1)",
        "movie_url": "https://vidsrc.in/embed/movie/{id}",
        "tv_url": "https://vidsrc.in/embed/tv/{id}/{season}/{episode}"
    },
    "vidsrc_to": {
        "name": "VidSrc.to 📡 (Servidor 2)",
        "movie_url": "https://vidsrc.to/embed/movie/{id}",
        "tv_url": "https://vidsrc.to/embed/tv/{id}/{season}/{episode}"
    }
}

# Títulos em alta e populares com IDs IMDb pré-configurados
CURATED_TRENDING = [
    # Filmes Populares
    {"id": "tt6263850", "title": "Deadpool & Wolverine", "year": 2024, "type": "movie", "category": "Ação / Comédia", "poster": "https://m.media-amazon.com/images/M/MV5BOTk5ODg0OTU5M15BMl5BanBnXkFtZTgwMDQ3MDY3NjM@._V1_.jpg", "cast": "Ryan Reynolds, Hugh Jackman"},
    {"id": "tt15239678", "title": "Duna: Parte 2 (Dune: Part Two)", "year": 2024, "type": "movie", "category": "Ficção Científica", "poster": "https://m.media-amazon.com/images/M/MV5BN2QyZGU4ZDctOWMzMy00NTc5LThlOGQtODhmNDI1NmY5YzAwXkEyXkFqcGc@._V1_.jpg", "cast": "Timothée Chalamet, Zendaya"},
    {"id": "tt15398776", "title": "Oppenheimer", "year": 2023, "type": "movie", "category": "Drama / História", "poster": "https://m.media-amazon.com/images/M/MV5BMDBmYTZjNjUtN2M1MS00MTQ2LTk2ODgtNzc2M2QyZGE5NTVjXkEyXkFqcGc@._V1_.jpg", "cast": "Cillian Murphy, Emily Blunt, Robert Downey Jr."},
    {"id": "tt9362722", "title": "Homem-Aranha: Através do Aranhaverso", "year": 2023, "type": "movie", "category": "Animação / Ação", "poster": "https://m.media-amazon.com/images/M/MV5BNThiZjA3MjItZGY5Ni00ODQ3LWJhNzctYzBlMTdiZTRhZDNhXkEyXkFqcGc@._V1_.jpg", "cast": "Shameik Moore, Hailee Steinfeld"},
    {"id": "tt11315808", "title": "Godzilla e Kong: O Novo Império", "year": 2024, "type": "movie", "category": "Ação / Ficção Científica", "poster": "https://m.media-amazon.com/images/M/MV5BYWI0NDY4YTQtZTNmMS00ZWE1LWJjOTAtYmY5YTE2ZjRiNThiXkEyXkFqcGc@._V1_.jpg", "cast": "Rebecca Hall, Brian Tyree Henry"},
    {"id": "tt10872600", "title": "Homem-Aranha: Sem Volta Para Casa", "year": 2021, "type": "movie", "category": "Ação / Aventura", "poster": "https://m.media-amazon.com/images/M/MV5BMmFiZGZjMmEtMTA0Ni00MzA2LTljMTItZGU0TXBiMTRmNjU3XkEyXkFqcGc@._V1_.jpg", "cast": "Tom Holland, Zendaya, Benedict Cumberbatch"},
    {"id": "tt4154796", "title": "Vingadores: Ultimato (Avengers: Endgame)", "year": 2019, "type": "movie", "category": "Ação / Sci-Fi", "poster": "https://m.media-amazon.com/images/M/MV5BMTc5MDE2ODcwNV5BMl5BanBnXkFtZTgwMzI2NzQ2NzM@._V1_.jpg", "cast": "Robert Downey Jr., Chris Evans, Mark Ruffalo"},
    {"id": "tt1630029", "title": "Avatar: O Caminho da Água", "year": 2022, "type": "movie", "category": "Ficção Científica", "poster": "https://m.media-amazon.com/images/M/MV5BYjhiNjBlODctY2ZiOC00YjVlLWFlNzAtNTVhNzM1YjI1NzMxXkEyXkFqcGc@._V1_.jpg", "cast": "Sam Worthington, Zoe Saldana"},
    {"id": "tt1375666", "title": "A Origem (Inception)", "year": 2010, "type": "movie", "category": "Ficção Científica / Suspense", "poster": "https://m.media-amazon.com/images/M/MV5BMjAxMzY3NjcxNF5BMl5BanBnXkFtZTcwNTI5OTM0Mw@@._V1_.jpg", "cast": "Leonardo DiCaprio, Joseph Gordon-Levitt"},
    {"id": "tt0816692", "title": "Interestelar (Interstellar)", "year": 2014, "type": "movie", "category": "Ficção Científica / Drama", "poster": "https://m.media-amazon.com/images/M/MV5BYzdjMDAxZGItMjI2My00ODA1LTlkNzItOWFjMDU5ZDJlYWY3XkEyXkFqcGc@._V1_.jpg", "cast": "Matthew McConaughey, Anne Hathaway"},
    {"id": "tt0468569", "title": "Batman: O Cavaleiro das Trevas", "year": 2008, "type": "movie", "category": "Ação / Crime", "poster": "https://m.media-amazon.com/images/M/MV5BMTMxNTMwODM0NF5BMl5BanBnXkFtZTcwODAyMTk2Mw@@._V1_.jpg", "cast": "Christian Bale, Heath Ledger"},
    {"id": "tt1745960", "title": "Top Gun: Maverick", "year": 2022, "type": "movie", "category": "Ação / Drama", "poster": "https://m.media-amazon.com/images/M/MV5BMmIwZDMyYWUtNTU0ZS00ODJhLTg2ZmEtMTk5ZmYzODcxODYxXkEyXkFqcGc@._V1_.jpg", "cast": "Tom Cruise, Miles Teller"},

    # Séries Populares
    {"id": "tt4574334", "title": "Stranger Things", "year": 2016, "type": "series", "category": "Ficção Científica / Terror", "poster": "https://m.media-amazon.com/images/M/MV5BMjg2NmM4MDQtYmFjNy00NmVhLTg2YjEtZjQyNmRhMzg2NDQ1XkEyXkFqcGc@._V1_.jpg", "cast": "Millie Bobby Brown, Finn Wolfhard, Winona Ryder"},
    {"id": "tt1190634", "title": "The Boys", "year": 2019, "type": "series", "category": "Ação / Comédia Sombria", "poster": "https://m.media-amazon.com/images/M/MV5BYzA2Nzk5M2EtNWY4Yi00ZDY4LThkZTgtYjhhNzc4NWI3MmE3XkEyXkFqcGc@._V1_.jpg", "cast": "Karl Urban, Jack Quaid, Antony Starr"},
    {"id": "tt11198330", "title": "A Casa do Dragão (House of the Dragon)", "year": 2022, "type": "series", "category": "Fantasia / Drama", "poster": "https://m.media-amazon.com/images/M/MV5BNTBmNGE1YmEtZjViYi00ZDIxLThmZWYtNGE5MzIyMDFkYTc5XkEyXkFqcGc@._V1_.jpg", "cast": "Matt Smith, Emma D'Arcy, Olivia Cooke"},
    {"id": "tt0903747", "title": "Breaking Bad", "year": 2008, "type": "series", "category": "Drama / Crime", "poster": "https://m.media-amazon.com/images/M/MV5BMzc5MjE1NDgyN15BMl5BanBnXkFtZTgwNzg2OTgwMzE@._V1_.jpg", "cast": "Bryan Cranston, Aaron Paul"},
    {"id": "tt0944947", "title": "Game of Thrones", "year": 2011, "type": "series", "category": "Fantasia / Aventura", "poster": "https://m.media-amazon.com/images/M/MV5BMTNhMDJmNmYtNDQ5OS00ODdlLWE0ZDAtZTgyYTIwNDY3OTU4XkEyXkFqcGc@._V1_.jpg", "cast": "Emilia Clarke, Peter Dinklage, Kit Harington"},
    {"id": "tt3581920", "title": "The Last of Us", "year": 2023, "type": "series", "category": "Drama / Pós-Apocalíptico", "poster": "https://m.media-amazon.com/images/M/MV5BYWIzNDM1NmEtYjEzNS00OTQ5LWEwNWQtNmJiODc4MmZkOWQ5XkEyXkFqcGc@._V1_.jpg", "cast": "Pedro Pascal, Bella Ramsey"},
    {"id": "tt11126994", "title": "Arcane: League of Legends", "year": 2021, "type": "series", "category": "Animação / Ficção Científica", "poster": "https://m.media-amazon.com/images/M/MV5BMzMwMmRlZTktNmU3Zi00N2VmLWFmMGYtMGQ4YzA4ZjhkZGIwXkEyXkFqcGc@._V1_.jpg", "cast": "Hailee Steinfeld, Ella Purnell"},
    {"id": "tt4052886", "title": "Lucifer", "year": 2016, "type": "series", "category": "Fantasia / Policial", "poster": "https://m.media-amazon.com/images/M/MV5BYzA2N2E2ZGYtZTY4Ny00OTgyLTk2ZjgtNjhmNjAwMmY5N2FjXkEyXkFqcGc@._V1_.jpg", "cast": "Tom Ellis, Lauren German"},
    {"id": "tt13443470", "title": "Wandinha (Wednesday)", "year": 2022, "type": "series", "category": "Comédia / Mistério", "poster": "https://m.media-amazon.com/images/M/MV5BMDEwOWVlY2EtMWI0ZC00OWVmLWJmZGItYTk3YjYzN2Y0YmFkXkEyXkFqcGc@._V1_.jpg", "cast": "Jenna Ortega, Gwendoline Christie"}
]

PROVIDER_ALIASES = {
    "vidlink": "vidlink",
    "vidlink.pro": "vidlink",
    "autoembed": "autoembed",
    "autoembed.co": "autoembed",
    "vidsrc": "vidsrc_in",
    "vidsrc_xyz": "vidsrc_in",
    "vidsrc.to": "vidsrc_to",
    "vidsrc_to": "vidsrc_to",
    "vidsrc_in": "vidsrc_in",
    "vidsrc.in": "vidsrc_in",
    "twoembed": "twoembed",
    "2embed": "twoembed",
    "smashystream": "smashystream",
    "videasy": "videasy",
    "multiembed": "multiembed"
}

def get_embed_url(provider_key, media_type, item_id, season=1, episode=1):
    """
    Retorna a URL do player embed para o provedor selecionado com resolução de aliases.
    """
    resolved_key = PROVIDER_ALIASES.get(provider_key, provider_key)
    default_prov = VOD_PROVIDERS.get("twoembed") or VOD_PROVIDERS["smashystream"]
    prov = VOD_PROVIDERS.get(resolved_key, default_prov)
    if media_type in ["series", "tv"]:
        tmpl = prov.get("tv_url") or default_prov["tv_url"]
        return tmpl.format(id=item_id, season=season, episode=episode)
    else:
        tmpl = prov.get("movie_url") or default_prov["movie_url"]
        return tmpl.format(id=item_id)

def _probe_single_provider(key, prov_info, media_type, item_id, season, episode, timeout=3.5):
    tmpl = prov_info.get("tv_url" if media_type in ["series", "tv"] else "movie_url", "")
    embed_url = tmpl.format(id=item_id, season=season, episode=episode)
    t0 = time.time()
    try:
        req = urllib.request.Request(
            embed_url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
            }
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            elapsed = int((time.time() - t0) * 1000)
            status_code = resp.status
            if status_code in [200, 301, 302]:
                return {
                    "key": key,
                    "name": prov_info["name"],
                    "url": embed_url,
                    "status": "online",
                    "latency_ms": elapsed,
                    "status_code": status_code
                }
    except Exception as e:
        elapsed = int((time.time() - t0) * 1000)
        return {
            "key": key,
            "name": prov_info["name"],
            "url": embed_url,
            "status": "offline",
            "latency_ms": elapsed,
            "error": str(e)
        }
    return None

def resolve_best_vod_servers(item_id, media_type="movie", season=1, episode=1, max_workers=6, timeout=3.5):
    """
    Escaneia todas as fontes de vídeo em paralelo e retorna lista ordenada por menor latência e disponibilidade.
    """
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as executor:
        futures = {
            executor.submit(_probe_single_provider, k, prov, media_type, item_id, season, episode, timeout): k
            for k, prov in VOD_PROVIDERS.items()
        }
        for future in concurrent.futures.as_completed(futures):
            try:
                res = future.result()
                if res:
                    results.append(res)
            except Exception:
                pass

    # Ordena: primeiro os online com menor latência, depois offline
    results.sort(key=lambda x: (0 if x.get("status") == "online" else 1, x.get("latency_ms", 9999)))
    return results

def search_vod_titles(query):
    """
    Busca títulos (filmes e séries) no IMDb e retorna lista formatada com ID IMDb.
    """
    if not query or not query.strip():
        return get_trending_vod()

    q_clean = query.strip().lower()
    if re.match(r"^tt\d+$", q_clean):
        return [{
            "id": q_clean,
            "title": f"Título ({q_clean})",
            "year": None,
            "type": "movie",
            "category": "Cinema VOD (ID Direto)",
            "poster": "",
            "cast": "Busca direta por código IMDb"
        }]

    first_char = q_clean[0] if q_clean[0].isalnum() else "a"
    search_slug = urllib.parse.quote(q_clean.replace(" ", "_"), safe="")
    api_url = f"https://v2.sg.media-imdb.com/suggestion/{first_char}/{search_slug}.json"

    try:
        req = urllib.request.Request(api_url, headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            raw_items = data.get("d", [])

        results = []
        for item in raw_items:
            imdb_id = item.get("id", "")
            if not imdb_id or not imdb_id.startswith("tt"):
                continue

            title = item.get("l", "Sem título")
            year = item.get("y")
            q_type = (item.get("q") or "").lower()
            
            is_series = "tv" in q_type or "series" in q_type
            media_type = "series" if is_series else "movie"
            category = "📺 Série de TV" if is_series else "🎬 Filme"
            
            poster_obj = item.get("i")
            poster_url = poster_obj.get("imageUrl", "") if isinstance(poster_obj, dict) else ""
            cast = item.get("s", "")

            results.append({
                "id": imdb_id,
                "title": title,
                "year": year,
                "type": media_type,
                "category": category,
                "poster": poster_url,
                "cast": cast
            })

        return results
    except Exception as e:
        print(f"[VOD Search Error] {e}")
        filtered = [
            t for t in CURATED_TRENDING
            if query.lower() in t["title"].lower() or query.lower() in t["category"].lower()
        ]
        return filtered if filtered else get_trending_vod()

def get_trending_vod():
    """
    Retorna o catálogo de títulos populares / tendências.
    """
    return list(CURATED_TRENDING)
