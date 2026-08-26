"""
Classe Base e Utilitários HTTP para Handlers com suporte completo a CORS, JSON e Gzip.
"""

import http.server
import json
import gzip

class BaseIPTVHandler(http.server.BaseHTTPRequestHandler):
    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS, DELETE")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Range, User-Agent, Referer, Accept-Encoding")
        self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Content-Type, Content-Encoding")

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_cors_headers()
        self.end_headers()

    def send_json_response(self, data, status_code=200, head_only=False):
        payload = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode("utf-8")
        accept_encoding = self.headers.get("Accept-Encoding", "") if hasattr(self, "headers") and self.headers else ""
        
        if "gzip" in accept_encoding and len(payload) > 1024:
            compressed = gzip.compress(payload, compresslevel=4)
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Content-Length", str(len(compressed)))
            self.send_cors_headers()
            self.end_headers()
            if not head_only:
                self.wfile.write(compressed)
        else:
            self.send_response(status_code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_cors_headers()
            self.end_headers()
            if not head_only:
                self.wfile.write(payload)

    def send_error_json(self, message, status_code=400, head_only=False):
        self.send_json_response({"status": "error", "message": message}, status_code=status_code, head_only=head_only)

    def parse_post_json(self):
        content_len = int(self.headers.get("Content-Length", 0))
        if content_len > 0:
            raw = self.rfile.read(content_len)
            try:
                return json.loads(raw.decode("utf-8"))
            except Exception:
                return {}
        return {}

