"""
Cache e Persistência do Histórico de Saúde dos Streams.
"""

import os
import json
import threading
from core.config import HEALTH_CACHE_FILE

HEALTH_LOCK = threading.Lock()

def load_health_cache():
    if os.path.exists(HEALTH_CACHE_FILE):
        try:
            with open(HEALTH_CACHE_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            return {}
    return {}

STREAM_HEALTH_CACHE = load_health_cache()

def save_health_cache():
    try:
        with open(HEALTH_CACHE_FILE, "w", encoding="utf-8") as f:
            with HEALTH_LOCK:
                json.dump(STREAM_HEALTH_CACHE, f, ensure_ascii=False, separators=(',', ':'))
    except Exception:
        pass
