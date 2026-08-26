"""
Acervo Permanente de Listas & Streams IPTV e Classificação por Confiabilidade (Tiers).

Regras Centrais:
1. O backend NUNCA exclui streams do acervo.
2. Cada stream tem um histórico contínuo (taxa de uptime, falhas consecutivas, latência média).
3. Streams são classificados em 3 Tiers dinâmicos:
   - 🟢 stable (Estáveis / Alta Confiança): Canais com alto uptime e sinal ativo comprovado.
   - 🟡 intermittent (Intermitentes / Às vezes funcionam): Canais com oscilação ou que já funcionaram no passado.
   - 🔴 dormant (Inativos / Raramente ou Nunca funcionam): Canais sem sinal em múltiplas checagens consecutivas.
"""

import os
import json
import time
import threading
from core.config import TV_ACERVO_FILE
from core.tv.categorizer import clean_channel_name, categorize_channel
from core.tv.deduplicator import normalize_key

ACERVO_LOCK = threading.Lock()
ACERVO_CACHE = None

def _load_acervo_from_disk():
    """
    Carrega o banco de dados permanente do acervo do disco.
    """
    if os.path.exists(TV_ACERVO_FILE):
        try:
            with open(TV_ACERVO_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict) and "streams" in data:
                    return data
        except Exception as e:
            print(f"[Acervo] Erro ao ler {TV_ACERVO_FILE}: {e}")
            
    return {
        "version": 2,
        "created_at": int(time.time()),
        "updated_at": int(time.time()),
        "stats": {
            "total_streams": 0,
            "stable": 0,
            "intermittent": 0,
            "dormant": 0
        },
        "streams": {}  # url -> stream_record
    }

def get_acervo():
    """
    Retorna o acervo permanente (thread-safe com cache em memória).
    """
    global ACERVO_CACHE
    with ACERVO_LOCK:
        if ACERVO_CACHE is None:
            ACERVO_CACHE = _load_acervo_from_disk()
        return ACERVO_CACHE

def save_acervo():
    """
    Salva o acervo permanente atomicamente no disco.
    """
    global ACERVO_CACHE
    with ACERVO_LOCK:
        if ACERVO_CACHE is None:
            return
            
        ACERVO_CACHE["updated_at"] = int(time.time())
        # Atualiza estatísticas globais
        streams = ACERVO_CACHE.get("streams", {})
        stable_count = 0
        intermittent_count = 0
        dormant_count = 0
        
        for s in streams.values():
            t = s.get("tier", "dormant")
            if t == "stable":
                stable_count += 1
            elif t == "intermittent":
                intermittent_count += 1
            else:
                dormant_count += 1
                
        ACERVO_CACHE["stats"] = {
            "total_streams": len(streams),
            "stable": stable_count,
            "intermittent": intermittent_count,
            "dormant": dormant_count
        }
        
        try:
            temp_file = f"{TV_ACERVO_FILE}.tmp"
            with open(temp_file, "w", encoding="utf-8") as f:
                json.dump(ACERVO_CACHE, f, ensure_ascii=False, separators=(',', ':'))
            os.replace(temp_file, TV_ACERVO_FILE)
        except Exception as e:
            print(f"[Acervo] Erro ao salvar {TV_ACERVO_FILE}: {e}")

def ingest_raw_channels(raw_channels, playlist_id="default"):
    """
    Ingesta canais extraídos de listas M3U no acervo permanente.
    NUNCA apaga streams existentes; apenas adiciona novos e mescla metadados.
    """
    acervo = get_acervo()
    now = int(time.time())
    new_count = 0
    
    with ACERVO_LOCK:
        streams = acervo.setdefault("streams", {})
        
        for ch in raw_channels:
            url = ch.get("url", "").strip()
            raw_name = ch.get("name", "").strip()
            if not url or not raw_name:
                continue
                
            clean_name, res = clean_channel_name(raw_name)
            cat = categorize_channel(clean_name, ch.get("category", ""), url)
            canon_key = normalize_key(clean_name) or normalize_key(raw_name) or url
            canon_id = f"tv_{canon_key.replace(' ', '_')[:32]}"
            
            if url in streams:
                # Já existe no acervo permanente: atualiza metadados complementares
                entry = streams[url]
                if playlist_id and playlist_id not in entry.get("sources_playlists", []):
                    entry.setdefault("sources_playlists", []).append(playlist_id)
                if not entry.get("logo") and ch.get("logo"):
                    entry["logo"] = ch.get("logo")
                if not entry.get("resolution") and res:
                    entry["resolution"] = res
            else:
                # Novo stream descoberto
                streams[url] = {
                    "url": url,
                    "canonical_id": canon_id,
                    "canonical_key": canon_key,
                    "name": clean_name or raw_name,
                    "raw_name": raw_name,
                    "category": cat,
                    "logo": ch.get("logo", ""),
                    "resolution": res or ch.get("resolution", "HD"),
                    "sources_playlists": [playlist_id] if playlist_id else [],
                    "first_seen": now,
                    "last_checked": 0,
                    "last_seen_online": 0,
                    "status": "untested",
                    "latency_ms": 0,
                    "total_checks": 0,
                    "successful_checks": 0,
                    "consecutive_fails": 0,
                    "reliability_score": 50.0,
                    "tier": "intermittent"
                }
                new_count += 1
                
    if new_count > 0:
        save_acervo()
        print(f"[Acervo] 📥 {new_count} novos streams adicionados ao acervo permanente.")
        
    return new_count

def record_stream_check(url, is_online, latency_ms=0, status_code=200):
    """
    Registra o resultado de uma verificação de saúde e recalcula a pontuação de confiabilidade e o Tier.
    """
    acervo = get_acervo()
    now = int(time.time())
    
    with ACERVO_LOCK:
        streams = acervo.setdefault("streams", {})
        if url not in streams:
            return
            
        entry = streams[url]
        entry["last_checked"] = now
        entry["total_checks"] = entry.get("total_checks", 0) + 1
        
        if is_online:
            entry["successful_checks"] = entry.get("successful_checks", 0) + 1
            entry["consecutive_fails"] = 0
            entry["last_seen_online"] = now
            entry["status"] = "slow" if latency_ms > 2000 else "online"
            entry["latency_ms"] = latency_ms
        else:
            entry["consecutive_fails"] = entry.get("consecutive_fails", 0) + 1
            entry["status"] = "offline"
            
        total = entry["total_checks"]
        success = entry["successful_checks"]
        consec_fails = entry["consecutive_fails"]
        uptime_pct = (success / total * 100.0) if total > 0 else 0.0
        
        # Cálculo da Pontuação de Confiabilidade (0 a 100)
        # - Base: Uptime histórico (60% do peso)
        # - Recência: Estar online agora (+30 pontos)
        # - Penalidade por falhas consecutivas: -15 pontos por falha
        score = uptime_pct * 0.6
        if is_online:
            score += 35.0
            if latency_ms < 500:
                score += 5.0
        else:
            score = max(0.0, score - (consec_fails * 15.0))
            
        entry["reliability_score"] = round(max(0.0, min(100.0, score)), 1)
        
        # Determinação do Tier
        if is_online:
            # Se está online e o histórico é bom (ou é canal novo recém-testado com sucesso)
            if uptime_pct >= 50.0 or total <= 3:
                entry["tier"] = "stable"
            else:
                entry["tier"] = "intermittent"
        else:
            # Se está offline no momento:
            # - Se já funcionou no passado e tem poucas falhas consecutivas: Tier Intermitente (às vezes funciona)
            # - Se nunca funcionou (0 sucessos) ou falhou 4+ vezes consecutivas: Tier Inativo / Dormant
            if success > 0 and consec_fails < 4:
                entry["tier"] = "intermittent"
            else:
                entry["tier"] = "dormant"

def get_streams_to_probe(max_dormant_probes=250):
    """
    Retorna a lista de streams prioritários para a varredura do Scheduler:
    1. 100% dos canais 'stable' e 'intermittent' e 'untested'.
    2. Uma amostragem rotativa dos canais 'dormant' para detectar ressurgimentos sem sobrecarregar a rede.
    """
    acervo = get_acervo()
    streams = list(acervo.get("streams", {}).values())
    
    high_priority = []
    dormant_candidates = []
    
    for s in streams:
        t = s.get("tier", "dormant")
        if t in ["stable", "intermittent"] or s.get("status") == "untested":
            high_priority.append(s)
        else:
            dormant_candidates.append(s)
            
    # Ordena os inativos pelos menos recentemente checados
    dormant_candidates.sort(key=lambda s: s.get("last_checked", 0))
    sample_dormant = dormant_candidates[:max_dormant_probes]
    
    return high_priority + sample_dormant

def get_acervo_summary():
    """
    Retorna o resumo do acervo permanente para a API e frontend.
    """
    acervo = get_acervo()
    stats = acervo.get("stats", {})
    return {
        "status": "ok",
        "total_streams": stats.get("total_streams", 0),
        "stable": stats.get("stable", 0),
        "intermittent": stats.get("intermittent", 0),
        "dormant": stats.get("dormant", 0),
        "updated_at": acervo.get("updated_at", 0)
    }

def get_curated_catalog(tier_filter="stable"):
    """
    Gera o catálogo consolidado da Nossa TV a partir do Acervo Permanente.
    Agrupa canais por entidade única, selecionando a melhor fonte disponível.
    
    tier_filter:
      - 'stable': Apenas canais com sinal 100% verificado e estável (Padrão Nossa TV).
      - 'intermittent': Canais com sinal intermitente / oscilante.
      - 'dormant': Canais inativos no momento.
      - 'all': Todos os canais com tags de confiabilidade.
    """
    acervo = get_acervo()
    streams = list(acervo.get("streams", {}).values())
    
    # Agrupa por entidade canônica
    grouped = {}
    for s in streams:
        key = s.get("canonical_key") or s.get("canonical_id") or s.get("url")
        if key not in grouped:
            grouped[key] = {
                "id": s.get("canonical_id", f"tv_{key[:24]}"),
                "name": s.get("name", "Sem Nome"),
                "category": s.get("category", "Geral"),
                "logo": s.get("logo", ""),
                "resolution": s.get("resolution", "HD"),
                "sources": []
            }
            
        grouped[key]["sources"].append(s)
        if not grouped[key]["logo"] and s.get("logo"):
            grouped[key]["logo"] = s.get("logo")
            
    curated_channels = []
    
    for entity in grouped.values():
        sources = entity["sources"]
        # Ordena fontes da entidade:
        # 1. Tier: 'stable' > 'intermittent' > 'dormant'
        # 2. Status: 'online' > 'slow' > 'untested' > 'offline'
        # 3. Reliability score decrescente
        # 4. Latência crescente
        tier_weight = {"stable": 3, "intermittent": 2, "dormant": 1}
        status_weight = {"online": 3, "slow": 2, "untested": 1, "offline": 0}
        
        sources.sort(key=lambda src: (
            tier_weight.get(src.get("tier"), 0),
            status_weight.get(src.get("status"), 0),
            src.get("reliability_score", 0),
            -src.get("latency_ms", 9999)
        ), reverse=True)
        
        best_source = sources[0]
        entity_tier = best_source.get("tier", "dormant")
        
        # Filtro de Tier solicitado
        if tier_filter == "stable" and (entity_tier != "stable" or best_source.get("status") not in ["online", "slow"]):
            continue
        elif tier_filter == "intermittent" and entity_tier != "intermittent":
            continue
        elif tier_filter == "dormant" and entity_tier != "dormant":
            continue
            
        # Total de fontes alternativas no acervo
        online_sources_count = sum(1 for s in sources if s.get("status") in ["online", "slow"])
        
        curated_channels.append({
            "id": entity["id"],
            "name": entity["name"],
            "category": entity["category"],
            "url": best_source["url"],
            "logo": entity["logo"] or best_source.get("logo", ""),
            "resolution": best_source.get("resolution") or entity.get("resolution") or "HD",
            "status": best_source.get("status", "untested"),
            "latency_ms": best_source.get("latency_ms", 0),
            "tier": entity_tier,
            "reliability_score": best_source.get("reliability_score", 50.0),
            "uptime_pct": round((best_source.get("successful_checks", 0) / max(1, best_source.get("total_checks", 1))) * 100.0, 1),
            "total_checks": best_source.get("total_checks", 0),
            "consecutive_fails": best_source.get("consecutive_fails", 0),
            "last_seen_online": best_source.get("last_seen_online", 0),
            "sources_count": len(sources),
            "online_sources_count": online_sources_count,
            "backup_urls": [s["url"] for s in sources if s["url"] != best_source["url"]]
        })
        
    return curated_channels
