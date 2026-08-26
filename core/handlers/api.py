"""
Dispatcher e Roteador de Endpoints de API REST do IPTV Hub.
"""

import os
import time
import urllib.parse
from core.config import TRANSCODE_BASE_DIR
from core.playlists import (
    get_all_playlists,
    fetch_playlist_content,
    get_favorites,
    save_favorites,
    get_custom_playlists,
    save_custom_playlists
)
from core.health import (
    STREAM_HEALTH_CACHE,
    HEALTH_LOCK,
    ACTIVE_SCANS,
    check_stream_health,
    start_playlist_health_scan
)
from core.stream import (
    handle_proxy_request,
    probe_stream,
    start_or_get_transcoder,
    stop_transcoder_session,
    ACTIVE_TRANSCODERS,
    TRANSCODER_LOCK
)
from core.external import launch_mpv_async, stop_mpv
from core.tv import (
    get_tv_catalog,
    get_tv_status,
    trigger_tv_sync
)
from core.vod import (
    search_vod_titles,
    get_trending_vod,
    get_embed_url,
    resolve_best_vod_servers,
    VOD_PROVIDERS,
    get_trending_tmdb,
    search_tmdb_titles,
    get_tmdb_details
)
from core.auth import (
    authenticate,
    validate_token,
    logout,
    get_token_from_request
)

def handle_api_get(handler, path, query, head_only=False):
    """
    Roteia requisições GET para os módulos correspondentes.
    """
    # Autenticação - Informações do Usuário Atual
    if path == "/api/auth/me":
        token = get_token_from_request(handler)
        session = validate_token(token)
        if session:
            handler.send_json_response({"status": "ok", "authenticated": True, "user": session}, head_only=head_only)
        else:
            handler.send_json_response({"status": "unauthorized", "authenticated": False}, status_code=401, head_only=head_only)
        return True

    # 0. Nossa TV (Catálogo Unificado & Acervo Permanente com Tiers)
    if path == "/api/tv/catalog":
        tier = query.get("tier", ["stable"])[0]
        catalog = get_tv_catalog(tier_filter=tier)
        handler.send_json_response(catalog, head_only=head_only)
        return True

    elif path == "/api/tv/acervo":
        from core.tv.acervo import get_acervo_summary
        summary = get_acervo_summary()
        handler.send_json_response(summary, head_only=head_only)
        return True

    elif path == "/api/tv/status" or path == "/api/tv/sync-progress":
        status_info = get_tv_status()
        handler.send_json_response(status_info, head_only=head_only)
        return True

    # 1. Playlists
    elif path == "/api/playlists":
        all_playlists = get_all_playlists()
        handler.send_json_response(all_playlists, head_only=head_only)
        return True

    # 2. Canais de uma Playlist
    elif path == "/api/playlist":
        playlist_id = query.get("id", ["ramys_vod"])[0]
        url = query.get("url", [""])[0]
        force_refresh = "refresh" in query

        if not url:
            all_playlists = get_all_playlists()
            target = next((p for p in all_playlists if p["id"] == playlist_id), None)
            url = target["url"] if target else all_playlists[0]["url"]

        try:
            channels = fetch_playlist_content(url, force_refresh=force_refresh)
            handler.send_json_response({
                "status": "ok",
                "total": len(channels),
                "channels": channels
            }, head_only=head_only)
        except Exception as e:
            handler.send_error_json(str(e), status_code=500, head_only=head_only)
        return True

    # 3. Favoritos
    elif path == "/api/favorites":
        favs = get_favorites()
        handler.send_json_response(favs, head_only=head_only)
        return True

    # 4. Status de Saúde dos Streams
    elif path == "/api/health":
        with HEALTH_LOCK:
            handler.send_json_response({
                "status": "ok",
                "health": STREAM_HEALTH_CACHE
            }, head_only=head_only)
        return True

    # 5. Progresso de Varredura de Saúde
    elif path == "/api/health/scan-progress":
        scan_id = query.get("scan_id", [""])[0]
        scan_info = ACTIVE_SCANS.get(scan_id, {"is_running": False, "percent": 100})
        handler.send_json_response({"status": "ok", "scan": scan_info}, head_only=head_only)
        return True

    # 6. Probe de Codec & Resolução
    elif path == "/api/probe":
        target_url = query.get("url", [""])[0]
        if not target_url:
            handler.send_error_json("Parâmetro url obrigatório", status_code=400, head_only=head_only)
            return True
        result = probe_stream(target_url)
        handler.send_json_response(result, head_only=head_only)
        return True

    # 7. Iniciar Sessão de Transcodificação FFmpeg
    elif path == "/api/transcode/session":
        target_url = query.get("url", [""])[0]
        if not target_url:
            handler.send_error_json("Parâmetro url obrigatório", status_code=400, head_only=head_only)
            return True
        try:
            session_hash, _ = start_or_get_transcoder(target_url)
            playlist_url = f"/api/transcode/file/{session_hash}/live.m3u8"
            handler.send_json_response({
                "status": "ok",
                "session": session_hash,
                "playlist": playlist_url
            }, head_only=head_only)
        except Exception as e:
            handler.send_error_json(str(e), status_code=500, head_only=head_only)
        return True

    # 8. Servir Arquivos da Transcodificação (/api/transcode/file/<hash>/<fname>)
    elif path.startswith("/api/transcode/file/"):
        parts = path.split("/")[4:]
        if len(parts) >= 2:
            shash, fname = parts[0], parts[1]
            target_file = os.path.join(TRANSCODE_BASE_DIR, shash, fname)

            with TRANSCODER_LOCK:
                if shash in ACTIVE_TRANSCODERS:
                    ACTIVE_TRANSCODERS[shash]["last_access"] = time.time()

            # Espera dinâmica caso o arquivo esteja sendo finalizado pelo FFmpeg
            for _ in range(10):
                if os.path.exists(target_file) and os.path.isfile(target_file) and os.path.getsize(target_file) > 0:
                    break
                time.sleep(0.25)

            if os.path.exists(target_file) and os.path.isfile(target_file):
                mime = "application/vnd.apple.mpegurl" if fname.endswith(".m3u8") else "video/mp2t"
                with open(target_file, "rb") as f:
                    data = f.read()
                handler.send_response(200)
                handler.send_header("Content-Type", mime)
                handler.send_header("Content-Length", str(len(data)))
                handler.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
                handler.send_cors_headers()
                handler.end_headers()
                if not head_only:
                    handler.wfile.write(data)
                return True
        handler.send_response(404)
        handler.end_headers()
        return True

    # 9. Proxy CORS/HLS
    elif path == "/api/proxy":
        target_url = query.get("url", [""])[0]
        if not target_url:
            handler.send_error_json("URL parameter required", status_code=400, head_only=head_only)
            return True
        try:
            status_code, content_type, raw_data = handle_proxy_request(target_url, client_headers=handler.headers)
            handler.send_response(status_code)
            handler.send_header("Content-Type", content_type)
            handler.send_header("Content-Length", str(len(raw_data)))
            handler.send_cors_headers()
            handler.end_headers()
            if not head_only:
                handler.wfile.write(raw_data)
        except Exception as e:
            err_bytes = f"Proxy error: {e}".encode("utf-8")
            handler.send_response(502)
            handler.send_header("Content-Type", "text/plain; charset=utf-8")
            handler.send_header("Content-Length", str(len(err_bytes)))
            handler.send_cors_headers()
            handler.end_headers()
            if not head_only:
                handler.wfile.write(err_bytes)
        return True

    # 10. Cinema On-Demand (TMDB + VidSrc, Videasy, VidKing, MultiEmbed)
    elif path == "/api/vod/trending":
        page = int(query.get("page", ["1"])[0])
        mtype = query.get("type", ["all"])[0]
        try:
            trending = get_trending_tmdb(media_type=mtype, page=page)
            if not trending:
                trending = get_trending_vod()
        except Exception:
            trending = get_trending_vod()
        handler.send_json_response({"status": "ok", "total": len(trending), "titles": trending}, head_only=head_only)
        return True

    elif path == "/api/vod/search":
        q = query.get("q", [""])[0]
        page = int(query.get("page", ["1"])[0])
        try:
            results = search_tmdb_titles(q, page=page)
            if not results:
                results = search_vod_titles(q)
        except Exception:
            results = search_vod_titles(q)
        handler.send_json_response({"status": "ok", "query": q, "total": len(results), "titles": results}, head_only=head_only)
        return True

    elif path == "/api/vod/details":
        tmdb_id = query.get("id", [""])[0]
        mtype = query.get("type", ["movie"])[0]
        if not tmdb_id:
            handler.send_error_json("Parâmetro id obrigatório", status_code=400, head_only=head_only)
            return True
        details = get_tmdb_details(mtype, tmdb_id)
        if details:
            handler.send_json_response({"status": "ok", "details": details}, head_only=head_only)
        else:
            handler.send_error_json("Título não encontrado", status_code=404, head_only=head_only)
        return True

    elif path == "/api/vod/providers":
        handler.send_json_response({"status": "ok", "providers": VOD_PROVIDERS}, head_only=head_only)
        return True

    elif path == "/api/vod/resolve":
        item_id = query.get("id", [""])[0]
        mtype = query.get("type", ["movie"])[0]
        season = int(query.get("season", ["1"])[0])
        episode = int(query.get("episode", ["1"])[0])

        if not item_id:
            handler.send_error_json("Parâmetro id obrigatório", status_code=400, head_only=head_only)
            return True

        resolved = resolve_best_vod_servers(item_id, media_type=mtype, season=season, episode=episode)
        handler.send_json_response({
            "status": "ok",
            "id": item_id,
            "type": mtype,
            "season": season,
            "episode": episode,
            "servers": resolved
        }, head_only=head_only)
        return True

    elif path == "/api/vod/embed-url":
        item_id = query.get("id", [""])[0]
        mtype = query.get("type", ["movie"])[0]
        prov = query.get("provider", ["vidsrc"])[0]
        season = int(query.get("season", ["1"])[0])
        episode = int(query.get("episode", ["1"])[0])

        if not item_id:
            handler.send_error_json("Parâmetro id obrigatório", status_code=400, head_only=head_only)
            return True

        embed = get_embed_url(prov, mtype, item_id, season=season, episode=episode)
        handler.send_json_response({
            "status": "ok",
            "provider": prov,
            "id": item_id,
            "type": mtype,
            "season": season,
            "episode": episode,
            "embed_url": embed
        }, head_only=head_only)
        return True

    return False

def handle_api_post(handler, path, data):
    """
    Roteia requisições POST para os módulos correspondentes.
    """
    # Autenticação - Login
    if path == "/api/auth/login":
        email = data.get("email", "")
        password = data.get("password", "")
        res, err = authenticate(email, password)
        if err:
            handler.send_error_json(err, status_code=401)
            return True
        
        # Enviar Cookie de Sessão (HttpOnly, SameSite=Lax, Max-Age=30 dias)
        token = res["token"]
        cookie_val = f"iptv_session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000"
        handler.send_response(200)
        handler.send_header("Content-Type", "application/json; charset=utf-8")
        handler.send_header("Set-Cookie", cookie_val)
        handler.send_cors_headers()
        handler.end_headers()
        
        import json
        payload = json.dumps({"status": "ok", "token": token, "user": res["user"]}).encode("utf-8")
        handler.wfile.write(payload)
        return True

    # Autenticação - Logout
    elif path == "/api/auth/logout":
        token = get_token_from_request(handler)
        logout(token)
        cookie_val = "iptv_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
        handler.send_response(200)
        handler.send_header("Content-Type", "application/json; charset=utf-8")
        handler.send_header("Set-Cookie", cookie_val)
        handler.send_cors_headers()
        handler.end_headers()
        handler.wfile.write(b'{"status":"ok"}')
        return True

    # 0. Nossa TV - Sincronização / Varredura Agendada Imediata
    elif path == "/api/tv/sync":
        started = trigger_tv_sync(force=True)
        status_info = get_tv_status()
        handler.send_json_response({
            "status": "ok" if started else "busy",
            "message": "Sincronização iniciada em background" if started else "Varredura já em andamento",
            "sync": status_info
        })
        return True

    # 1. Health Scan em Lote
    elif path == "/api/health/scan":
        playlist_id = data.get("playlist_id", "default")
        urls = data.get("urls", [])
        if not urls:
            handler.send_error_json("Lista de URLs obrigatória", status_code=400)
            return True
        scan_id = start_playlist_health_scan(playlist_id, urls)
        handler.send_json_response({"status": "ok", "scan_id": scan_id, "total": len(urls)})
        return True

    # 2. Health Check Individual
    elif path == "/api/health/check-single":
        url = data.get("url", "")
        if not url:
            handler.send_error_json("URL obrigatória", status_code=400)
            return True
        result = check_stream_health(url)
        handler.send_json_response({"status": "ok", "health": result})
        return True

    # 3. Adicionar Playlist Customizada
    elif path == "/api/playlists":
        name = data.get("name", "").strip()
        url = data.get("url", "").strip()
        icon = data.get("icon", "📺")
        category = data.get("category", "Custom")

        if not name or not url:
            handler.send_error_json("Nome e URL são obrigatórios", status_code=400)
            return True

        customs = get_custom_playlists()
        new_item = {
            "id": f"custom_{int(time.time())}",
            "name": name,
            "icon": icon,
            "category": category,
            "url": url,
            "description": "Playlist adicionada pelo usuário."
        }
        customs.append(new_item)
        save_custom_playlists(customs)
        handler.send_json_response({"status": "ok", "playlist": new_item}, status_code=201)
        return True

    # 4. Salvar Favoritos
    elif path == "/api/favorites":
        favs = data.get("favorites", [])
        save_favorites(favs)
        handler.send_json_response({"status": "ok"})
        return True

    # 5. Parar Transcoder
    elif path == "/api/transcode/stop":
        session_hash = data.get("session", "")
        if session_hash:
            stop_transcoder_session(session_hash)
        handler.send_json_response({"status": "ok"})
        return True

    # 6. Abrir MPV
    elif path == "/api/play-mpv":
        stream_url = data.get("url", "")
        channel_name = data.get("name", "IPTV Stream")
        if not stream_url:
            handler.send_error_json("URL inválida", status_code=400)
            return True
        launch_mpv_async(stream_url, channel_name=channel_name)
        handler.send_json_response({"status": "ok", "message": f"MPV iniciado para {channel_name}"})
        return True

    # 7. Fechar MPV
    elif path == "/api/mpv/stop":
        stop_mpv()
        handler.send_json_response({"status": "ok", "message": "MPV fechado"})
        return True

    return False

def handle_api_delete(handler, path, query):
    """
    Roteia requisições DELETE.
    """
    if path == "/api/playlists":
        playlist_id = query.get("id", [""])[0]
        if playlist_id:
            customs = get_custom_playlists()
            customs = [p for p in customs if p["id"] != playlist_id]
            save_custom_playlists(customs)
            handler.send_json_response({"status": "ok"})
            return True
    return False
