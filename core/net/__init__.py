"""
Infraestrutura de rede compartilhada do IPTV Hub.
"""

from core.net.dnscache import (
    install_dns_cache,
    uninstall_dns_cache,
    cache_stats as dns_cache_stats,
    clear_cache as clear_dns_cache
)
