"""
Serviço de Entrega de Arquivos Estáticos (HTML, CSS, JS, Imagens) com suporte a Gzip.
"""

import os
import gzip
import mimetypes
from core.config import STATIC_DIR

def serve_static_file(handler, path, head_only=False):
    if path == "/" or path == "/index.html":
        file_path = os.path.join(STATIC_DIR, "index.html")
    elif path == "/favicon.ico" and not os.path.exists(os.path.join(STATIC_DIR, "favicon.ico")):
        handler.send_response(204)
        handler.end_headers()
        return True
    else:
        rel_path = path.lstrip("/")
        file_path = os.path.join(STATIC_DIR, rel_path)

    if os.path.exists(file_path) and os.path.isfile(file_path):
        mime_type, _ = mimetypes.guess_type(file_path)
        with open(file_path, "rb") as f:
            content = f.read()

        accept_encoding = handler.headers.get("Accept-Encoding", "") if hasattr(handler, "headers") and handler.headers else ""
        if "gzip" in accept_encoding and len(content) > 1024 and file_path.endswith((".js", ".css", ".html", ".json", ".svg")):
            compressed = gzip.compress(content, compresslevel=4)
            handler.send_response(200)
            handler.send_header("Content-Type", mime_type or "application/octet-stream")
            handler.send_header("Content-Encoding", "gzip")
            handler.send_header("Content-Length", str(len(compressed)))
            if file_path.endswith((".js", ".css", ".html", ".json")):
                handler.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            handler.send_cors_headers()
            handler.end_headers()
            if not head_only:
                handler.wfile.write(compressed)
            return True

        handler.send_response(200)
        handler.send_header("Content-Type", mime_type or "application/octet-stream")
        handler.send_header("Content-Length", str(len(content)))
        if file_path.endswith((".js", ".css", ".html", ".json")):
            handler.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        handler.send_cors_headers()
        handler.end_headers()
        if not head_only:
            handler.wfile.write(content)
        return True
    else:
        handler.send_response(404)
        handler.end_headers()
        if not head_only:
            handler.wfile.write(b"Not Found")
        return False
