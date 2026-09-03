"""
Subpacote de Handlers HTTP do IPTV Hub com Proteção de Autenticação.
"""

import urllib.parse
from core.handlers.base import BaseIPTVHandler
from core.handlers.api import handle_api_get, handle_api_post, handle_api_delete
from core.handlers.static import serve_static_file
from core.auth import is_authorized
from core.torrent import is_valid_stream_token

class IPTVRequestHandler(BaseIPTVHandler):
    """
    Handler HTTP Principal que delega para a API REST ou Servidor de Arquivos Estáticos com proteção de login.
    """
    def do_HEAD(self):
        self.do_GET(head_only=True)

    def do_GET(self, head_only=False):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        # Se for endpoint de API
        if path.startswith("/api/"):
            # Stream de torrent aberto com token interno: usado pelo MPV e pelo
            # FFmpeg, que não enviam o cookie de sessão do navegador.
            if (path.startswith("/api/torrent/stream/") or path == "/api/torrent/subtitle") \
                    and is_valid_stream_token(query.get("k", [""])[0]):
                if handle_api_get(self, path, query, head_only=head_only):
                    return
                self.send_error_json("API endpoint not found", status_code=404, head_only=head_only)
                return

            # Endpoints de autenticação pública
            if path in ["/api/auth/login", "/api/auth/me"]:
                if handle_api_get(self, path, query, head_only=head_only):
                    return
                self.send_error_json("API endpoint not found", status_code=404, head_only=head_only)
                return

            # Proteção: verificar se usuário está autenticado
            if not is_authorized(self):
                self.send_error_json("Acesso não autorizado. Faça login para continuar.", status_code=401, head_only=head_only)
                return

            if handle_api_get(self, path, query, head_only=head_only):
                return
            self.send_error_json("API endpoint not found", status_code=404, head_only=head_only)
            return

        # Caso contrário, servir frontend estático (HTML, JS, CSS)
        serve_static_file(self, path, head_only=head_only)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        data = self.parse_post_json()

        if path.startswith("/api/"):
            # Endpoints públicos de login
            if path == "/api/auth/login":
                if handle_api_post(self, path, data):
                    return
                self.send_error_json("API endpoint not found", status_code=404)
                return

            # Proteção
            if not is_authorized(self):
                self.send_error_json("Acesso não autorizado. Faça login para continuar.", status_code=401)
                return

            if handle_api_post(self, path, data):
                return
            self.send_error_json("API endpoint not found", status_code=404)
            return

        self.send_error_json("Not Found", status_code=404)

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path.startswith("/api/"):
            if not is_authorized(self):
                self.send_error_json("Acesso não autorizado. Faça login para continuar.", status_code=401)
                return

            if handle_api_delete(self, path, query):
                return
            self.send_error_json("API endpoint not found", status_code=404)
            return

        self.send_error_json("Not Found", status_code=404)

    def log_message(self, format, *args):
        # Suprime logs excessivos de polling e chunks
        if any(k in args[0] for k in ["/api/proxy", "/api/transcode/file", "/api/health/scan-progress", "/api/torrent/stream", "/api/torrent/status"]):
            return
        super().log_message(format, *args)
