"""
Scheduler Autônomo e Motor de Sincronização Periódica (8 Horas) para a Nossa TV.

Funcionalidades:
1. Mantém o Acervo Permanente de streams (nunca descarta links).
2. Executa a varredura a cada 8 horas (ou no boot se o catálogo estiver desatualizado).
3. Classifica os canais em Tiers de Confiabilidade:
   - 🟢 Estáveis (100% Funcionais)
   - 🟡 Intermitentes (Oscilando / Às vezes funcionam)
   - 🔴 Inativos / Dormindo (Nunca funcionam / Múltiplas falhas)
4. Gera o catálogo consolidado da Nossa TV e expõe status e progresso em tempo real.
"""

import time
import json
import os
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
from core.tv.acervo import (
    get_acervo,
    save_acervo,
    ingest_raw_channels,
    record_stream_check,
    get_streams_to_probe,
    get_acervo_summary,
    get_curated_catalog
)

CATALOG_LOCK = threading.Lock()
TV_CATALOG_CACHE = None

TV_SYNC_STATE = {
    "is_syncing": False,
    "progress": 0,
    "current_step": "Aguardando próximo ciclo do scheduler (8h)...",
    "last_sync": 0,
    "next_sync": 0,
    "total_candidates": 0,
    "checked_count": 0,
    "verified_online": 0,
    "filtered_offline": 0,
    "stable_count": 0,
    "intermittent_count": 0,
    "dormant_count": 0,
    "total_acervo": 0
}

def get_tv_catalog(tier_filter="stable"):
    """
    Retorna o catálogo da Nossa TV filtrado por tier (padrão: 'stable' - 100% ativos).
    """
    global TV_CATALOG_CACHE
    
    with CATALOG_LOCK:
        if TV_CATALOG_CACHE is not None and tier_filter == "stable":
            return TV_CATALOG_CACHE
            
        if os.path.exists(TV_CATALOG_FILE) and tier_filter == "stable":
            try:
                with open(TV_CATALOG_FILE, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    if isinstance(data, dict) and "channels" in data:
                        TV_CATALOG_CACHE = data
                        return TV_CATALOG_CACHE
            except Exception:
                pass
                
    # Gera catálogo dinamicamente a partir do Acervo Permanente
    channels = get_curated_catalog(tier_filter=tier_filter)
    cat_stats = {}
    for c in channels:
        cat = c["category"]
        cat_stats[cat] = cat_stats.get(cat, 0) + 1
        
    acervo_summary = get_acervo_summary()
    return {
        "status": "ok",
        "tier_filter": tier_filter,
        "last_sync": TV_SYNC_STATE["last_sync"] or int(time.time()),
        "next_sync": TV_SYNC_STATE["next_sync"] or int(time.time() + CATALOG_SCAN_INTERVAL),
        "acervo_stats": acervo_summary,
        "stats": {
            "total_channels": len(channels),
            "categories": cat_stats
        },
        "categories": [cat for cat in CATEGORIES if cat in cat_stats],
        "channels": channels
    }

def get_tv_status():
    """
    Retorna o status atual do scheduler, estatísticas do acervo e progresso da varredura.
    """
    catalog = get_tv_catalog(tier_filter="stable")
    last_sync = TV_SYNC_STATE["last_sync"] or catalog.get("last_sync", 0)
    next_sync = TV_SYNC_STATE["next_sync"] or catalog.get("next_sync", int(time.time() + CATALOG_SCAN_INTERVAL))
    acervo_summary = get_acervo_summary()
    
    return {
        "status": "ok",
        "is_syncing": TV_SYNC_STATE["is_syncing"],
        "progress": TV_SYNC_STATE["progress"],
        "current_step": TV_SYNC_STATE["current_step"],
        "last_sync": last_sync,
        "next_sync": next_sync,
        "acervo": acervo_summary,
        "stats": {
            "total_candidates": TV_SYNC_STATE["total_candidates"] or catalog.get("stats", {}).get("total_channels", 0),
            "checked_count": TV_SYNC_STATE["checked_count"],
            "verified_online": TV_SYNC_STATE["verified_online"] or acervo_summary.get("stable", 0),
            "filtered_offline": TV_SYNC_STATE["filtered_offline"] or acervo_summary.get("dormant", 0),
            "stable": acervo_summary.get("stable", 0),
            "intermittent": acervo_summary.get("intermittent", 0),
            "dormant": acervo_summary.get("dormant", 0),
            "total_streams": acervo_summary.get("total_streams", 0)
        }
    }

def run_tv_catalog_sync(force=False):
    """
    Executa o pipeline autônomo da Nossa TV:
    1. Baixa todas as listas de origem (padrão + customizadas).
    2. Ingesta todos os streams no Acervo Permanente (nunca exclui).
    3. Seleciona streams para teste (100% estáveis/intermitentes/novos + amostragem inativa).
    4. Testa conectividade concorrente (40 workers).
    5. Atualiza histórico, uptime e Tiers de confiabilidade no acervo.
    6. Consolida e exporta o catálogo verificado da Nossa TV.
    """
    global TV_CATALOG_CACHE
    
    if TV_SYNC_STATE["is_syncing"] and not force:
        return False
        
    TV_SYNC_STATE["is_syncing"] = True
    TV_SYNC_STATE["progress"] = 5
    TV_SYNC_STATE["checked_count"] = 0
    TV_SYNC_STATE["verified_online"] = 0
    TV_SYNC_STATE["filtered_offline"] = 0
    TV_SYNC_STATE["current_step"] = "Coletando e catalogando listas no acervo permanente..."
    
    start_time = time.time()
    
    try:
        # 1. Coletar e Ingestar todas as listas disponíveis no Acervo Permanente
        all_playlists = list(DEFAULT_PLAYLISTS)
        customs = get_custom_playlists()
        all_playlists.extend(customs)
        
        for pl in all_playlists:
            try:
                chs = fetch_playlist_content(pl["url"], force_refresh=force)
                ingest_raw_channels(chs, playlist_id=pl.get("id", "default"))
            except Exception as e:
                print(f"[Nossa TV Sync] Erro ao carregar {pl.get('name')}: {e}")
                
        TV_SYNC_STATE["progress"] = 20
        TV_SYNC_STATE["current_step"] = "Selecionando streams por nível de confiabilidade (Tiers)..."
        
        # 2. Obter lista de streams prioritários para testar
        streams_to_test = get_streams_to_probe(max_dormant_probes=300)
        
        # Priorizar canais ao vivo (Abertos, Esportes, Notícias, Infantil)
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
        streams_to_test.sort(key=lambda s: priority_weights.get(s.get("category", ""), 50))
        
        total_targets = len(streams_to_test)
        TV_SYNC_STATE["total_candidates"] = total_targets
        TV_SYNC_STATE["current_step"] = f"Testando conexões de {total_targets} streams em tempo real..."
        
        # 3. Teste de saúde concorrente
        checked = 0
        last_flush_count = 0
        
        def probe_stream(stream):
            url = stream.get("url")
            if not url:
                return stream, False, 0, False
            # deep=True pega os canais que respondem no manifesto mas não entregam vídeo;
            # retries=0 mantém a varredura em lote rápida (o acervo já mede uptime no tempo)
            health = check_stream_health(url, timeout=2.5, deep=True, retries=0)
            status = health.get("status")
            is_online = status in ["online", "slow"]
            lat = health.get("latency_ms", 999) if is_online else 9999
            # status "unknown" = falha de DNS da nossa rede. Não conta como
            # amostra: senão uma oscilação local derruba o tier de canal bom.
            return stream, is_online, lat, status == "unknown"

        with concurrent.futures.ThreadPoolExecutor(max_workers=CATALOG_MAX_WORKERS) as executor:
            future_to_stream = {executor.submit(probe_stream, s): s for s in streams_to_test}
            for future in concurrent.futures.as_completed(future_to_stream):
                try:
                    s_data, is_on, lat, dns_failed = future.result()
                    checked += 1
                    TV_SYNC_STATE["checked_count"] = checked

                    if dns_failed:
                        # Nossa rede falhou, não o canal: não registra amostra
                        # nem conta como offline nas estatísticas da varredura.
                        TV_SYNC_STATE["dns_failures"] = TV_SYNC_STATE.get("dns_failures", 0) + 1
                    else:
                        # Atualiza o registro permanente no Acervo
                        record_stream_check(s_data["url"], is_on, latency_ms=lat)

                        if is_on:
                            TV_SYNC_STATE["verified_online"] += 1
                        else:
                            TV_SYNC_STATE["filtered_offline"] += 1
                        
                    # Progresso escala de 20% a 95%
                    TV_SYNC_STATE["progress"] = 20 + round((checked / total_targets) * 75) if total_targets > 0 else 95

                    # Salva incrementalmente a cada 40 checagens para manter a interface atualizada
                    if checked - last_flush_count >= 40:
                        last_flush_count = checked
                        save_acervo()
                        
                        # Atualiza cache em memória para a Nossa TV
                        active_chs = get_curated_catalog(tier_filter="stable")
                        cat_stats_temp = {}
                        for c in active_chs:
                            cat = c["category"]
                            cat_stats_temp[cat] = cat_stats_temp.get(cat, 0) + 1
                            
                        temp_catalog = {
                            "status": "ok",
                            "last_sync": int(time.time()),
                            "next_sync": int(time.time()) + CATALOG_SCAN_INTERVAL,
                            "scan_duration_secs": round(time.time() - start_time, 1),
                            "acervo_stats": get_acervo_summary(),
                            "stats": {
                                "total_scanned": checked,
                                "verified_online": len(active_chs),
                                "categories": cat_stats_temp
                            },
                            "categories": [cat for cat in CATEGORIES if cat in cat_stats_temp],
                            "channels": active_chs
                        }
                        with CATALOG_LOCK:
                            TV_CATALOG_CACHE = temp_catalog
                except Exception:
                    pass
                    
        TV_SYNC_STATE["current_step"] = "Consolidando e salvando acervo e catálogo da Nossa TV..."
        TV_SYNC_STATE["progress"] = 98
        
        # 4. Salvar Acervo Permanente no disco
        save_acervo()
        acervo_stats = get_acervo_summary()
        
        # 5. Gerar catálogo estável verificado
        stable_channels = get_curated_catalog(tier_filter="stable")
        
        # Ordenação por: Categoria oficial -> Latência -> Nome
        category_order = {cat: idx for idx, cat in enumerate(CATEGORIES)}
        stable_channels.sort(key=lambda c: (
            category_order.get(c["category"], 99),
            c.get("latency_ms", 9999),
            c["name"].lower()
        ))
        
        cat_stats = {}
        for c in stable_channels:
            cat = c["category"]
            cat_stats[cat] = cat_stats.get(cat, 0) + 1
            
        sync_now = int(time.time())
        next_sync = sync_now + CATALOG_SCAN_INTERVAL
        
        final_catalog = {
            "status": "ok",
            "last_sync": sync_now,
            "next_sync": next_sync,
            "scan_duration_secs": round(time.time() - start_time, 1),
            "acervo_stats": acervo_stats,
            "stats": {
                "total_scanned": total_targets,
                "verified_online": len(stable_channels),
                "categories": cat_stats
            },
            "categories": [cat for cat in CATEGORIES if cat in cat_stats],
            "channels": stable_channels
        }
        
        # Salva atomicamente o catálogo no disco
        with CATALOG_LOCK:
            with open(TV_CATALOG_FILE, "w", encoding="utf-8") as f:
                json.dump(final_catalog, f, ensure_ascii=False, separators=(',', ':'))
            TV_CATALOG_CACHE = final_catalog
            
        TV_SYNC_STATE["last_sync"] = sync_now
        TV_SYNC_STATE["next_sync"] = next_sync
        TV_SYNC_STATE["progress"] = 100
        TV_SYNC_STATE["current_step"] = f"Concluído! {len(stable_channels)} canais ativos disponíveis de {acervo_stats.get('total_streams', 0)} no acervo."
        
        print(f"[Nossa TV Scheduler] ✅ Sincronização concluída: {len(stable_channels)} canais estáveis ativos de {acervo_stats.get('total_streams', 0)} streams arquivados.")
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
    
    catalog = get_tv_catalog(tier_filter="stable")
    last_sync = catalog.get("last_sync", 0)
    now = int(time.time())
    
    if last_sync == 0 or (now - last_sync) > CATALOG_SCAN_INTERVAL:
        print("[Nossa TV Scheduler] 🚀 Acervo desatualizado ou inicial. Iniciando sincronização em background...")
        trigger_tv_sync(force=False)
    else:
        print(f"[Nossa TV Scheduler] 🟢 Catálogo verificado ativo com {len(catalog.get('channels', []))} canais. Próximo scan em {round((last_sync + CATALOG_SCAN_INTERVAL - now) / 3600, 1)}h.")
        
    while True:
        try:
            # Dorme 1 minuto entre verificações de tempo
            time.sleep(60)
            now = int(time.time())
            catalog = get_tv_catalog(tier_filter="stable")
            last_sync = catalog.get("last_sync", 0)
            
            if (now - last_sync) >= CATALOG_SCAN_INTERVAL:
                print("[Nossa TV Scheduler] ⏰ Ciclo de 8 horas atingido. Acordando scheduler para varredura de canais...")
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
