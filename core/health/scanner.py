"""
Varredura concorrente em lote de streams IPTV em segundo plano.
"""

import time
import hashlib
import threading
import concurrent.futures
from core.health.checker import check_stream_health
from core.health.cache import save_health_cache

ACTIVE_SCANS = {}

def start_playlist_health_scan(playlist_id, urls):
    """
    Inicia uma varredura concorrente com até 20 workers simultâneos.
    """
    scan_id = f"scan_{int(time.time())}_{hashlib.md5(playlist_id.encode()).hexdigest()[:6]}"
    
    ACTIVE_SCANS[scan_id] = {
        "scan_id": scan_id,
        "playlist_id": playlist_id,
        "total": len(urls),
        "checked": 0,
        "online": 0,
        "offline": 0,
        "slow": 0,
        "percent": 0,
        "is_running": True,
        "start_time": time.time()
    }

    def scan_worker():
        scan_state = ACTIVE_SCANS[scan_id]
        total = len(urls)
        checked = 0
        save_counter = 0

        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as executor:
            future_to_url = {executor.submit(check_stream_health, u): u for u in urls}
            for future in concurrent.futures.as_completed(future_to_url):
                try:
                    res = future.result()
                    checked += 1
                    status = res.get("status", "offline")
                    if status == "online":
                        scan_state["online"] += 1
                    elif status == "slow":
                        scan_state["slow"] += 1
                    else:
                        scan_state["offline"] += 1

                    scan_state["checked"] = checked
                    scan_state["percent"] = round((checked / total) * 100) if total > 0 else 100

                    save_counter += 1
                    if save_counter >= 30:
                        save_health_cache()
                        save_counter = 0
                except Exception:
                    pass

        scan_state["is_running"] = False
        scan_state["percent"] = 100
        save_health_cache()

    threading.Thread(target=scan_worker, daemon=True).start()
    return scan_id
