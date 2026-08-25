"""
Agendador de Varredura e Construtor do Catálogo Verificado da Nossa TV (8 em 8 horas).
"""

import os
import time
import json
import threading
import concurrent.futures
from core.config import (
    DEFAULT_PLAYLISTS,
    TV_CATALOG_FILE,
    CATALOG_SCAN_INTERVAL,
    CATALOG_MAX_WORKERS
)
from core.playlists.fetcher import fetch_playlist_content
from core.playlists.storage import get_custom_playlists
from core.health.checker import check_stream_health
from core.tv.categorizer import clean_channel_name, categorize_channel, CATEGORIES
from core.tv.deduplicator import group_channels_by_entity

CATALOG_LOCK = threading.Lock()
TV_CATALOG_CACHE = None

TV_SYNC_STATE = {
    "is_syncing": False,
    "last_sync": 0,
    "next_sync": 0,
    "progress": 0,
    "total_candidates": 0,
    "checked_count": 0,
    "verified_online": 0,
    "filtered_offline": 0,
    "current_step": "Aguardando agendamento (8h)"
}

def get_tv_catalog():
    """
    Retorna o catálogo consolidado da Nossa TV.
    Lê do cache em memória ou do disco (data/tv_catalog.json).
    """
    global TV_CATALOG_CACHE
    with CATALOG_LOCK:
        if TV_CATALOG_CACHE:
            return TV_CATALOG_CACHE
            
        if os.path.exists(TV_CATALOG_FILE):
            try:
                with open(TV_CATALOG_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    TV_CATALOG_CACHE = data
                    return data
            except Exception:
                pass
                
    return {
        "status": "ok",
        "last_sync": 0,
        "next_sync": int(time.time() + CATALOG_SCAN_INTERVAL),
        "stats": {
            "total_scanned": 0,
            "verified_online": 0,
            "filtered_offline": 0,
            "categories": {}
        },
        "categories": CATEGORIES,
        "channels": []
    }

def get_tv_status():
    """
    Retorna o status atual do scheduler e progresso da varredura.
    """
    catalog = get_tv_catalog()
    last_sync = TV_SYNC_STATE["last_sync"] or catalog.get("last_sync", 0)
    next_sync = TV_SYNC_STATE["next_sync"] or catalog.get("next_sync", int(time.time() + CATALOG_SCAN_INTERVAL))
    
    return {
        "status": "ok",
        "is_syncing": TV_SYNC_STATE["is_syncing"],
        "progress": TV_SYNC_STATE["progress"],
        "current_step": TV_SYNC_STATE["current_step"],
        "last_sync": last_sync,
        "next_sync": next_sync,
        "stats": {
            "total_candidates": TV_SYNC_STATE["total_candidates"] or catalog.get("stats", {}).get("total_scanned", 0),
            "checked_count": TV_SYNC_STATE["checked_count"],
            "verified_online": TV_SYNC_STATE["verified_online"] or catalog.get("stats", {}).get("verified_online", 0),
            "filtered_offline": TV_SYNC_STATE["filtered_offline"] or catalog.get("stats", {}).get("filtered_offline", 0)
        }
    }

def run_tv_catalog_sync(force=False):
    """
    Executa o pipeline completo de sincronização da Nossa TV:
    1. Baixa todas as listas ativas (padrão + customizadas).
    2. Agrega, limpa títulos e categoriza canais.
    3. Deduplica canais repetidos.
    4. Testa saúde real (concorrente com 25 workers).
    5. Descarta canais offline e seleciona a melhor fonte funcional.
    6. Salva e atualiza o catálogo verificado.
    """
    global TV_CATALOG_CACHE
    
    if TV_SYNC_STATE["is_syncing"] and not force:
        return False
        
    TV_SYNC_STATE["is_syncing"] = True
    TV_SYNC_STATE["progress"] = 5
    TV_SYNC_STATE["checked_count"] = 0
    TV_SYNC_STATE["verified_online"] = 0
    TV_SYNC_STATE["filtered_offline"] = 0
    TV_SYNC_STATE["current_step"] = "Baixando e analisando todas as listas de canais..."
    
    start_time = time.time()
    
    try:
        # 1. Coletar todas as listas disponíveis
        all_playlists = list(DEFAULT_PLAYLISTS)
        customs = get_custom_playlists()
        all_playlists.extend(customs)
        
        raw_channels = []
        for pl in all_playlists:
            try:
                chs = fetch_playlist_content(pl["url"], force_refresh=force)
                for ch in chs:
                    clean_name, res = clean_channel_name(ch.get("name", ""))
                    cat = categorize_channel(clean_name, ch.get("category", ""), ch.get("url", ""))
                    raw_channels.append({
                        "name": clean_name,
                        "raw_name": ch.get("name", ""),
                        "url": ch.get("url", ""),
                        "logo": ch.get("logo", ""),
                        "category": cat,
                        "resolution": res or ch.get("resolution", "")
                    })
            except Exception as e:
                print(f"[Nossa TV Sync] Erro ao carregar {pl.get('name')}: {e}")
                
        TV_SYNC_STATE["progress"] = 20
        TV_SYNC_STATE["current_step"] = "Deduplicando e agrupando canais..."
        
        # 2. Deduplicação inteligente
        unique_entities = group_channels_by_entity(raw_channels)
        
        # Prioriza canais ao vivo (Abertos, Esportes, Notícias, Infantil) antes de filmes VOD gigantescos
        priority_weights = {
            "📺 Canais Abertos": 1,
            "⚽ Esportes": 2,
            "📰 Notícias": 3,
            "👶 Infantil & Animes": 4,
            "🍿 Filmes & Séries": 5,
            "🌿 Documentários": 6,
            "🎭 Variedades & TV Show": 7,
            "🎵 Música & Rádios": 8,
            "🌍 Lusofonia & Internacional": 9
        }
        unique_entities.sort(key=lambda e: priority_weights.get(e.get("category", ""), 50))

        total_entities = len(unique_entities)
        TV_SYNC_STATE["total_candidates"] = total_entities
        TV_SYNC_STATE["current_step"] = f"Testando conexões de {total_entities} canais em tempo real..."
        
        # 3. Teste de saúde concorrente
        verified_channels = []
        checked = 0
        last_flush_count = 0
        
        def test_entity(entity):
            # Testa fontes da entidade até achar uma ativa de alta qualidade
            sources = entity.get("sources", [])
            for src in sources:
                url = src.get("url")
                if not url:
                    continue
                health = check_stream_health(url, timeout=2.5)
                if health.get("status") in ["online", "slow"]:
                    return {
                        "id": entity["id"],
                        "name": entity["name"],
                        "category": entity["category"],
                        "url": url,
                        "logo": entity["logo"] or src.get("logo", ""),
                        "resolution": src.get("resolution") or entity.get("resolution") or "HD",
                        "status": health.get("status"),
                        "latency_ms": health.get("latency_ms", 999),
                        "last_checked": health.get("last_checked", int(time.time()))
                    }
            return None

        with concurrent.futures.ThreadPoolExecutor(max_workers=CATALOG_MAX_WORKERS) as executor:
            future_to_entity = {executor.submit(test_entity, ent): ent for ent in unique_entities}
            for future in concurrent.futures.as_completed(future_to_entity):
                try:
                    res = future.result()
                    checked += 1
                    TV_SYNC_STATE["checked_count"] = checked
                    
                    if res:
                        verified_channels.append(res)
                        TV_SYNC_STATE["verified_online"] += 1
                    else:
                        TV_SYNC_STATE["filtered_offline"] += 1
                        
                    # Progresso escala de 20% a 95%
                    TV_SYNC_STATE["progress"] = 20 + round((checked / total_entities) * 75) if total_entities > 0 else 95

                    # Salva incrementalmente a cada 30 novos canais verificados para alimentar o frontend imediatamente
                    if len(verified_channels) - last_flush_count >= 30:
                        last_flush_count = len(verified_channels)
                        cat_stats_temp = {}
                        for c in verified_channels:
                            cat = c["category"]
                            cat_stats_temp[cat] = cat_stats_temp.get(cat, 0) + 1
                        
                        temp_catalog = {
                            "status": "ok",
                            "last_sync": int(time.time()),
                            "next_sync": int(time.time()) + CATALOG_SCAN_INTERVAL,
                            "scan_duration_secs": round(time.time() - start_time, 1),
                            "stats": {
                                "total_scanned": total_entities,
                                "verified_online": len(verified_channels),
                                "filtered_offline": checked - len(verified_channels),
                                "categories": cat_stats_temp
                            },
                            "categories": [cat for cat in CATEGORIES if cat in cat_stats_temp],
                            "channels": list(verified_channels)
                        }
                        with CATALOG_LOCK:
                            TV_CATALOG_CACHE = temp_catalog
                except Exception:
                    pass
                    
        TV_SYNC_STATE["current_step"] = "Consolidando e salvando catálogo da Nossa TV..."
        TV_SYNC_STATE["progress"] = 98
        
        # 4. Ordenação e agrupamento final
        # Ordena por: Categoria oficial -> Latência (ping mais rápido) -> Nome
        category_order = {cat: idx for idx, cat in enumerate(CATEGORIES)}
        verified_channels.sort(key=lambda c: (
            category_order.get(c["category"], 99),
            c.get("latency_ms", 9999),
            c["name"].lower()
        ))
        
        # Contagem por categoria
        cat_stats = {}
        for c in verified_channels:
            cat = c["category"]
            cat_stats[cat] = cat_stats.get(cat, 0) + 1
            
        sync_now = int(time.time())
        next_sync = sync_now + CATALOG_SCAN_INTERVAL
        
        final_catalog = {
            "status": "ok",
            "last_sync": sync_now,
            "next_sync": next_sync,
            "scan_duration_secs": round(time.time() - start_time, 1),
            "stats": {
                "total_scanned": total_entities,
                "verified_online": len(verified_channels),
                "filtered_offline": total_entities - len(verified_channels),
                "categories": cat_stats
            },
            "categories": [cat for cat in CATEGORIES if cat in cat_stats],
            "channels": verified_channels
        }
        
        # Salva atomicamente no disco
        with CATALOG_LOCK:
            with open(TV_CATALOG_FILE, "w", encoding="utf-8") as f:
                json.dump(final_catalog, f, ensure_ascii=False, indent=2)
            TV_CATALOG_CACHE = final_catalog
            
        TV_SYNC_STATE["last_sync"] = sync_now
        TV_SYNC_STATE["next_sync"] = next_sync
        TV_SYNC_STATE["progress"] = 100
        TV_SYNC_STATE["current_step"] = f"Concluído! {len(verified_channels)} canais ativos disponíveis."
        
        print(f"[Nossa TV Scheduler] ✅ Catálogo atualizado com sucesso: {len(verified_channels)} canais online de {total_entities} testados.")
        return True
    except Exception as e:
        print(f"[Nossa TV Sync Error] {e}")
        TV_SYNC_STATE["current_step"] = f"Erro na sincronização: {e}"
        return False
    finally:
        TV_SYNC_STATE["is_syncing"] = False

def trigger_tv_sync(force=False):
    """
    Aciona uma sincronização imediata em background (assíncrona).
    """
    if TV_SYNC_STATE["is_syncing"]:
        return False
    threading.Thread(target=run_tv_catalog_sync, args=(force,), daemon=True).start()
    return True

def tv_scheduler_loop():
    """
    Loop perpétuo do Scheduler que acorda a cada 8 horas (ou executa o primeiro scan se o catálogo estiver vazio/antigo).
    """
    # Espera 2 segundos após boot do servidor para iniciar o loop
    time.sleep(2.0)
    
    # 1. Checa se o catálogo atual já existe e é recente (< 8 horas)
    catalog = get_tv_catalog()
    last_sync = catalog.get("last_sync", 0)
    now = int(time.time())
    
    if last_sync == 0 or (now - last_sync) > CATALOG_SCAN_INTERVAL:
        print("[Nossa TV Scheduler] 🚀 Catálogo não encontrado ou expirado. Iniciando primeira sincronização em background...")
        trigger_tv_sync(force=False)
    else:
        print(f"[Nossa TV Scheduler] 🟢 Catálogo verificado ativo com {len(catalog.get('channels', []))} canais. Próximo scan em {round((last_sync + CATALOG_SCAN_INTERVAL - now) / 3600, 1)}h.")
        
    while True:
        try:
            # Dorme 1 minuto entre verificações de tempo
            time.sleep(60)
            now = int(time.time())
            catalog = get_tv_catalog()
            last_sync = catalog.get("last_sync", 0)
            
            if (now - last_sync) >= CATALOG_SCAN_INTERVAL:
                print("[Nossa TV Scheduler] ⏰ Ciclo de 8 horas atingido. Acordando scheduler para varredura automática de canais...")
                run_tv_catalog_sync(force=True)
        except Exception as e:
            print(f"[Nossa TV Scheduler Exception] {e}")
            time.sleep(60)

def start_tv_scheduler():
    """
    Inicia a thread daemon do Scheduler da Nossa TV.
    """
    t = threading.Thread(target=tv_scheduler_loop, daemon=True, name="TVSchedulerThread")
    t.start()
    return t
