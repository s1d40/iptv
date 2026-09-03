#!/usr/bin/env python3
"""
IPTV Stream Hub - Servidor HTTP Multithreaded.
Ponto de entrada que inicializa a aplicação e gerencia o ciclo de vida do servidor.
"""

import socketserver
import http.server
import sys
from core.config import PORT
from core.net import install_dns_cache, dns_cache_stats
from core.handlers import IPTVRequestHandler
from core.stream import cleanup_all_transcoders
from core.health import save_health_cache
from core.external import cleanup_all_mpv
from core.torrent import shutdown_torrents, is_available as torrent_ready
from core.tv import start_tv_scheduler

class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

def run():
    # Cache de DNS: sem ele a varredura com dezenas de threads satura o proxy
    # DNS do WSL2 e a resolução de nomes da máquina inteira fica lenta.
    install_dns_cache()

    # Inicializa o Scheduler da Nossa TV (varredura a cada 8 horas em background)
    start_tv_scheduler()

    server_address = ("", PORT)
    httpd = ThreadedHTTPServer(server_address, IPTVRequestHandler)
    print(f"\n=======================================================")
    print(f" 🚀 IPTV Stream Hub & Nossa TV - Servidor Modular Ativo!")
    print(f" 🌐 Acesse no seu navegador: \033[1;32mhttp://localhost:{PORT}\033[0m")
    print(f" 📺 Nossa TV: Scheduler automático ativo (varredura a cada 8h)")
    print(f" 🛡️ Buffer Anti-Travamento & Auto-Recuperação Ativos")
    print(f" 🧠 Cache de DNS ativo (evita saturar o resolvedor do WSL)")
    print(f" 🧲 Player Torrent: {'ativo' if torrent_ready() else 'inativo (rode: sudo apt install -y python3-libtorrent)'}")
    print(f"=======================================================\n")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nDesligando servidor e finalizando processos...")
        cleanup_all_transcoders()
        cleanup_all_mpv()
        shutdown_torrents()
        save_health_cache()
        httpd.shutdown()
        sys.exit(0)

if __name__ == "__main__":
    run()
