"""
Cache e Persistência do Histórico de Saúde dos Streams.

O arquivo cresce a cada varredura e é enviado inteiro para o navegador no
carregamento da página, então entradas velhas são podadas ao salvar.
"""

import os
import json
import time
import threading
from core.config import HEALTH_CACHE_FILE

HEALTH_LOCK = threading.Lock()

# Resultados mais antigos que isso não dizem mais nada sobre o canal
HEALTH_ENTRY_TTL = 7 * 24 * 3600


def _prune(cache, now=None):
    now = now or time.time()
    fresh = {}
    for key, entry in cache.items():
        if not isinstance(entry, dict):
            continue
        checked = entry.get("last_checked", 0)
        # Entradas sem data são de versões antigas: mantém uma vez, sem data nova
        if not checked or now - checked <= HEALTH_ENTRY_TTL:
            fresh[key] = entry
    return fresh


def load_health_cache():
    if os.path.exists(HEALTH_CACHE_FILE):
        try:
            with open(HEALTH_CACHE_FILE, "r", encoding="utf-8") as f:
                return _prune(json.load(f))
        except Exception:
            return {}
    return {}


STREAM_HEALTH_CACHE = load_health_cache()


def save_health_cache():
    try:
        with HEALTH_LOCK:
            pruned = _prune(STREAM_HEALTH_CACHE)
            removed = len(STREAM_HEALTH_CACHE) - len(pruned)
            if removed > 0:
                STREAM_HEALTH_CACHE.clear()
                STREAM_HEALTH_CACHE.update(pruned)
            snapshot = dict(STREAM_HEALTH_CACHE)

        with open(HEALTH_CACHE_FILE, "w", encoding="utf-8") as f:
            json.dump(snapshot, f, ensure_ascii=False, separators=(',', ':'))
    except Exception:
        pass
