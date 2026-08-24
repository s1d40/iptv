#!/usr/bin/env python3
"""
IPTV Web Server com API, Proxy CORS, Cache em Disco e Launcher MPV Estável para WSL / Linux.
"""

import http.server
import socketserver
import urllib.request
import urllib.parse
import json
import re
import os
import sys
import hashlib
import threading
import subprocess
import time
import mimetypes

PORT = 8080
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DATA_DIR = os.path.join(BASE_DIR, "data")
CACHE_DIR = os.path.join(DATA_DIR, "cache")
os.makedirs(CACHE_DIR, exist_ok=True)

CUSTOM_PLAYLISTS_FILE = os.path.join(DATA_DIR, "custom_playlists.json")
FAVORITES_FILE = os.path.join(DATA_DIR, "favorites.json")

DEFAULT_PLAYLISTS = [
    # --- FILMES, SÉRIES & VOD BRASIL ---
    {
        "id": "ramys_vod",
        "name": "🍿 Filmes & Séries VOD (Ramys)",
        "icon": "🎬",
        "category": "Filmes & Séries",
        "url": "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/Filmes-Series.m3u8",
        "description": "Acervo gigantesco sob demanda de filmes e séries dublados e legendados em PT-BR."
    },
    {
        "id": "ramys_br3",
        "name": "⚡ Brasil TV 2026 (Ramys FHD/4K)",
        "icon": "⚡",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/CanaisBR03.m3u8",
        "description": "Canais ao vivo em 4K, FHD e HD (Filmes, Séries, Variedades, Esportes)."
    },
    {
        "id": "ramys_br1",
        "name": "📺 Brasil Completo 01 (Ramys)",
        "icon": "📡",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/CanaisBR01.m3u8",
        "description": "Amplo acervo de canais nacionais, filmes, séries e regionais."
    },
    {
        "id": "mariosanthos_vod",
        "name": "🎥 Séries Sob Demanda (mariosanthos)",
        "icon": "📼",
        "category": "Filmes & Séries",
        "url": "https://raw.githubusercontent.com/mariosanthos/IPTV/main/sobdemanda",
        "description": "Séries e episódios clássicos completos hospedados no GitHub."
    },
    {
        "id": "mariosanthos_kids",
        "name": "👶 Infantil & Desenhos (mariosanthos)",
        "icon": "🧸",
        "category": "Infantil",
        "url": "https://raw.githubusercontent.com/mariosanthos/IPTV/main/Infantilm3u",
        "description": "Canais e episódios de animações e desenhos infantis."
    },
    {
        "id": "mariosanthos_geral",
        "name": "📺 Canais & Filmes (mariosanthos)",
        "icon": "📺",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/mariosanthos/IPTV/main/lista%20m3u",
        "description": "Lista de canais abertos e entretenimento."
    },
    {
        "id": "br_pluto",
        "name": "🍿 Pluto TV Brasil (24/7 Filmes & Séries)",
        "icon": "🍿",
        "category": "Filmes & Séries",
        "url": "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/br_pluto.m3u",
        "description": "Canais 24h gratuitos: Filmes, Séries, Bob Esponja, Avatar, Documentários, Animes."
    },
    # --- CATEGORIAS GLOBAIS DE CINEMA & TV (IPTV-ORG) ---
    {
        "id": "movies",
        "name": "🎬 Filmes & Cinema (Mundial)",
        "icon": "🎥",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/movies.m3u",
        "description": "Canais 24/7 dedicados a filmes e produções cinematográficas do mundo inteiro."
    },
    {
        "id": "series",
        "name": "📺 Séries de TV (Mundial)",
        "icon": "📺",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/series.m3u",
        "description": "Canais com maratonas de séries clássicas, dramas e produções modernas."
    },
    {
        "id": "comedy",
        "name": "😂 Comédia & Sitcoms (Mundial)",
        "icon": "🤣",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/comedy.m3u",
        "description": "Canais de comédia, pegadinhas, stand-up e sitcoms."
    },
    {
        "id": "classic",
        "name": "🎞️ Cinema Clássico & Retrô",
        "icon": "📽️",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/classic.m3u",
        "description": "Grandes clássicos do cinema, produções vintage e cinema mudo/dourado."
    },
    {
        "id": "entertainment",
        "name": "🎭 Entretenimento & Variedades",
        "icon": "🎪",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/entertainment.m3u",
        "description": "Programas de auditório, reality shows e talk shows."
    },
    {
        "id": "animation",
        "name": "👶 Animação & Anime",
        "icon": "🎌",
        "category": "Infantil",
        "url": "https://iptv-org.github.io/iptv/categories/animation.m3u",
        "description": "Canais de desenhos animados, animes e animações japonesas e ocidentais."
    },
    {
        "id": "family",
        "name": "👨‍👩‍👧‍👦 Família & Kids",
        "icon": "🎈",
        "category": "Infantil",
        "url": "https://iptv-org.github.io/iptv/categories/family.m3u",
        "description": "Conteúdo familiar e filmes para todas as idades."
    },
    # --- CANAIS ABERTOS & NACIONAIS ---
    {
        "id": "br",
        "name": "🇧🇷 Brasil (iptv-org Abertos)",
        "icon": "🇧🇷",
        "category": "Canais Abertos",
        "url": "https://iptv-org.github.io/iptv/countries/br.m3u",
        "description": "Rede Brasil, TV Cultura, TV Brasil, emissoras legislativas e regionais."
    },
    {
        "id": "por",
        "name": "🌐 Lusofonia (Todos em Português)",
        "icon": "🌐",
        "category": "Canais Abertos",
        "url": "https://iptv-org.github.io/iptv/languages/por.m3u",
        "description": "Todos os canais em língua portuguesa ao redor do mundo."
    },
    {
        "id": "pt",
        "name": "🇵🇹 Portugal (iptv-org)",
        "icon": "🇵🇹",
        "category": "Canais Abertos",
        "url": "https://iptv-org.github.io/iptv/countries/pt.m3u",
        "description": "Canais e emissoras de Portugal."
    },
    {
        "id": "sports",
        "name": "⚽ Esportes & Aventura",
        "icon": "⚽",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/sports.m3u",
        "description": "Transmissões de futebol, automobilismo, esportes radicais e eventos."
    },
    {
        "id": "news",
        "name": "📰 Notícias & Jornalismo",
        "icon": "📰",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/news.m3u",
        "description": "Canais globais e regionais de notícias ao vivo 24 horas."
    },
    {
        "id": "documentary",
        "name": "🌿 Documentários & Ciência",
        "icon": "🌿",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/documentary.m3u",
        "description": "História, natureza, ciência, tecnologia e vida selvagem."
    },
    {
        "id": "music",
        "name": "🎵 Música & Clipes",
        "icon": "🎵",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/music.m3u",
        "description": "Clipes musicais, shows ao vivo e rádios visuais."
    },
    {
        "id": "global",
        "name": "🌍 Mundial (Free-TV)",
        "icon": "🌍",
        "category": "Outros",
        "url": "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8",
        "description": "Coleção curada Free-TV com os principais canais abertos mundiais."
    }
]

MEMORY_CACHE = {}
CACHE_TTL = 3600

def get_cache_path(url):
    h = hashlib.md5(url.encode('utf-8')).hexdigest()
    return os.path.join(CACHE_DIR, f"{h}.m3u")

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

def parse_m3u_text(content, max_channels=6000):
    channels = []
    lines = content.splitlines()
    cur = {}

    for line in lines:
        line = line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            cur = {}
            logo_m = re.search(r'tvg-logo="([^"]+)"', line)
            cur["logo"] = logo_m.group(1) if logo_m else ""

            grp_m = re.search(r'group-title="([^"]+)"', line)
            cur["category"] = grp_m.group(1) if grp_m else "Geral"

            id_m = re.search(r'tvg-id="([^"]+)"', line)
            cur["tvg_id"] = id_m.group(1) if id_m else ""

            res_m = re.search(r'\((\d{3,4}p|4K|FHD|HD|SD)\)|\[(\d{3,4}p|4K|FHD|HD|SD)\]', line, re.IGNORECASE)
            cur["resolution"] = (res_m.group(1) or res_m.group(2)) if res_m else ""

            parts = line.split(",")
            cur["name"] = parts[-1].strip() if len(parts) > 1 else "Canal"
        elif not line.startswith("#") and "name" in cur:
            cur["url"] = line
            cur["id"] = f"{cur.get('tvg_id', '')}_{cur['name']}_{len(channels)}".replace(" ", "_")
            channels.append(cur)
            cur = {}
            if len(channels) >= max_channels:
                break

    return channels

def fetch_playlist_content(url, force_refresh=False):
    now = time.time()
    if not force_refresh and url in MEMORY_CACHE:
        cached_time, cached_data = MEMORY_CACHE[url]
        if now - cached_time < CACHE_TTL:
            return cached_data

    cache_file = get_cache_path(url)
    content = None

    if not force_refresh and os.path.exists(cache_file):
        mtime = os.path.getmtime(cache_file)
        if now - mtime < CACHE_TTL:
            with open(cache_file, "r", encoding="utf-8", errors="ignore") as f:
                content = f.read()

    if not content:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": "IPTVSmartersPro",
                "Accept": "*/*"
            }
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            content = resp.read().decode("utf-8", errors="ignore")
            try:
                with open(cache_file, "w", encoding="utf-8", errors="ignore") as f:
                    f.write(content)
            except Exception:
                pass

    channels = parse_m3u_text(content)
    MEMORY_CACHE[url] = (now, channels)
    return channels

class IPTVRequestHandler(http.server.BaseHTTPRequestHandler):
    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS, DELETE")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Range, User-Agent")

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_cors_headers()
        self.end_headers()

    def do_HEAD(self):
        self.do_GET(head_only=True)

    def do_GET(self, head_only=False):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        # 1. API: Listar playlists disponíveis
        if path == "/api/playlists":
            all_playlists = list(DEFAULT_PLAYLISTS) + get_custom_playlists()
            data = json.dumps(all_playlists, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_cors_headers()
            self.end_headers()
            if not head_only:
                self.wfile.write(data)
            return

        # 2. API: Obter canais de uma playlist
        elif path == "/api/playlist":
            playlist_id = query.get("id", ["ramys_vod"])[0]
            url = query.get("url", [""])[0]
            force_refresh = "refresh" in query

            if not url:
                all_playlists = DEFAULT_PLAYLISTS + get_custom_playlists()
                target = next((p for p in all_playlists if p["id"] == playlist_id), None)
                if target:
                    url = target["url"]
                else:
                    url = DEFAULT_PLAYLISTS[0]["url"]

            try:
                channels = fetch_playlist_content(url, force_refresh=force_refresh)
                payload = json.dumps({
                    "status": "ok",
                    "total": len(channels),
                    "channels": channels
                }, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(payload)))
                self.send_cors_headers()
                self.end_headers()
                if not head_only:
                    self.wfile.write(payload)
            except Exception as e:
                err_payload = json.dumps({"status": "error", "message": str(e)}).encode("utf-8")
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(err_payload)))
                self.send_cors_headers()
                self.end_headers()
                if not head_only:
                    self.wfile.write(err_payload)
            return

        # 3. API: Favoritos
        elif path == "/api/favorites":
            favs = get_favorites()
            payload = json.dumps(favs, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_cors_headers()
            self.end_headers()
            if not head_only:
                self.wfile.write(payload)
            return

        # 4. API: Proxy de Stream HLS & TS (Resolve CORS e repassa User-Agent)
        elif path == "/api/proxy":
            target_url = query.get("url", [""])[0]
            if not target_url:
                self.send_response(400)
                self.end_headers()
                if not head_only:
                    self.wfile.write(b"URL parameter required")
                return

            try:
                headers = {
                    "User-Agent": "IPTVSmartersPro",
                    "Accept": "*/*"
                }
                if "Range" in self.headers:
                    headers["Range"] = self.headers["Range"]

                req = urllib.request.Request(target_url, headers=headers)
                with urllib.request.urlopen(req, timeout=12) as resp:
                    status_code = resp.status
                    content_type = resp.headers.get("Content-Type", "application/octet-stream")
                    raw_data = resp.read()

                    if "mpegurl" in content_type or target_url.endswith(".m3u8") or raw_data.startswith(b"#EXTM3U"):
                        text = raw_data.decode("utf-8", errors="ignore")
                        base_url = target_url.rsplit("/", 1)[0] + "/"
                        new_lines = []
                        for l in text.splitlines():
                            l_strip = l.strip()
                            if l_strip and not l_strip.startswith("#"):
                                abs_url = urllib.parse.urljoin(base_url, l_strip)
                                proxied_url = f"/api/proxy?url={urllib.parse.quote(abs_url, safe='')}"
                                new_lines.append(proxied_url)
                            else:
                                new_lines.append(l)
                        raw_data = "\n".join(new_lines).encode("utf-8")
                        content_type = "application/vnd.apple.mpegurl"

                    self.send_response(status_code)
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Length", str(len(raw_data)))
                    self.send_cors_headers()
                    self.end_headers()
                    if not head_only:
                        self.wfile.write(raw_data)
            except Exception as e:
                err_msg = f"Proxy error: {e}".encode("utf-8")
                self.send_response(502)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(err_msg)))
                self.send_cors_headers()
                self.end_headers()
                if not head_only:
                    self.wfile.write(err_msg)
            return

        # 5. Servir Arquivos Estáticos
        if path == "/" or path == "/index.html":
            file_path = os.path.join(STATIC_DIR, "index.html")
        else:
            rel_path = path.lstrip("/")
            file_path = os.path.join(STATIC_DIR, rel_path)

        if os.path.exists(file_path) and os.path.isfile(file_path):
            mime_type, _ = mimetypes.guess_type(file_path)
            with open(file_path, "rb") as f:
                content = f.read()
            self.send_response(200)
            self.send_header("Content-Type", mime_type or "application/octet-stream")
            self.send_header("Content-Length", str(len(content)))
            self.send_cors_headers()
            self.end_headers()
            if not head_only:
                self.wfile.write(content)
        else:
            self.send_response(404)
            self.end_headers()
            if not head_only:
                self.wfile.write(b"Not Found")

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        content_len = int(self.headers.get("Content-Length", 0))
        post_body = self.rfile.read(content_len) if content_len > 0 else b"{}"

        try:
            data = json.loads(post_body.decode("utf-8"))
        except Exception:
            data = {}

        # 1. API: Adicionar Playlist Customizada
        if path == "/api/playlists":
            name = data.get("name", "").strip()
            url = data.get("url", "").strip()
            icon = data.get("icon", "📺")
            category = data.get("category", "Custom")

            if not name or not url:
                self.send_response(400)
                self.send_cors_headers()
                self.end_headers()
                self.wfile.write(json.dumps({"error": "Nome e URL são obrigatórios"}).encode("utf-8"))
                return

            customs = get_custom_playlists()
            new_id = f"custom_{int(time.time())}"
            new_item = {
                "id": new_id,
                "name": name,
                "icon": icon,
                "category": category,
                "url": url,
                "description": "Playlist adicionada pelo usuário."
            }
            customs.append(new_item)
            save_custom_playlists(customs)

            self.send_response(201)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(json.dumps({"status": "ok", "playlist": new_item}).encode("utf-8"))
            return

        # 2. API: Salvar Favoritos
        elif path == "/api/favorites":
            favs = data.get("favorites", [])
            save_favorites(favs)
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(json.dumps({"status": "ok"}).encode("utf-8"))
            return

        # 3. API: Abrir Canal no MPV (Execução Estável e Desacoplada no WSLg)
        elif path == "/api/play-mpv":
            stream_url = data.get("url", "")
            channel_name = data.get("name", "IPTV Stream")
            if not stream_url:
                self.send_response(400)
                self.send_cors_headers()
                self.end_headers()
                self.wfile.write(json.dumps({"error": "URL inválida"}).encode("utf-8"))
                return

            def launch_mpv():
                try:
                    cmd = [
                        "mpv",
                        f"--title={channel_name}",
                        "--user-agent=IPTVSmartersPro",
                        "--force-window=yes",
                        "--idle=yes",
                        "--keep-open=yes",
                        "--cache=yes",
                        "--cache-secs=30",
                        "--demuxer-max-bytes=150M",
                        "--demuxer-max-back-bytes=50M",
                        "--demuxer-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
                        "--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
                        "--autofit=70%x70%",
                        stream_url
                    ]
                    # stdin DEVNULL e start_new_session evitam que o MPV feche ao perder o terminal
                    subprocess.Popen(
                        cmd,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        start_new_session=True
                    )
                except Exception as e:
                    print(f"Erro ao abrir MPV: {e}")

            threading.Thread(target=launch_mpv, daemon=True).start()

            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_cors_headers()
            self.end_headers()
            self.wfile.write(json.dumps({"status": "ok", "message": f"MPV iniciado para {channel_name}"}).encode("utf-8"))
            return

        self.send_response(404)
        self.end_headers()

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path == "/api/playlists":
            playlist_id = query.get("id", [""])[0]
            if playlist_id:
                customs = get_custom_playlists()
                customs = [p for p in customs if p["id"] != playlist_id]
                save_custom_playlists(customs)
                self.send_response(200)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", "15")
                self.send_cors_headers()
                self.end_headers()
                self.wfile.write(b'{"status":"ok"}')
                return

        self.send_response(404)
        self.end_headers()

    def log_message(self, format, *args):
        if "api/proxy" in args[0]:
            return
        super().log_message(format, *args)

class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

def run():
    server_address = ("", PORT)
    httpd = ThreadedHTTPServer(server_address, IPTVRequestHandler)
    print(f"\n=======================================================")
    print(f" 🚀 IPTV Web App rodando em: \033[1;32mhttp://localhost:{PORT}\033[0m")
    print(f" 📺 Launcher MPV Estabilizado (reconect, cache 30s, buffer 150M)")
    print(f"=======================================================\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nDesligando servidor...")
        httpd.shutdown()

if __name__ == "__main__":
    run()
