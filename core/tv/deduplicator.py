"""
Agrupamento e Deduplicação Inteligente de Canais para a Nossa TV.
"""

import unicodedata
import re

def normalize_key(name):
    """
    Gera uma chave única canônica para identificar o mesmo canal em playlists diferentes.
    Ex: 'GLOBO SP 1080P' e 'Globo SP (FHD)' -> 'globo sp'
    """
    if not name:
        return ""
        
    text = name.strip().lower()
    # Remove acentos
    text = unicodedata.normalize('NFD', text)
    text = ''.join(c for c in text if unicodedata.category(c) != 'Mn')
    
    # Remove resoluções e ruídos
    text = re.sub(r'\b(?:4k|uhd|fhd|1080p?|720p?|hd|sd|hevc|h265)\b', '', text)
    text = re.sub(r'[^a-z0-9\s]', ' ', text)
    text = re.sub(r'\s+', ' ', text).strip()
    return text

def group_channels_by_entity(raw_channels):
    """
    Agrupa canais de todas as listas em entidades únicas com lista de URLs candidatas.
    Retorna uma lista de canais únicos prontos para teste de saúde.
    """
    grouped = {}
    
    for ch in raw_channels:
        name = ch.get("name", "").strip()
        url = ch.get("url", "").strip()
        logo = ch.get("logo", "")
        category = ch.get("category", "")
        resolution = ch.get("resolution", None)
        
        if not url or not name:
            continue
            
        key = normalize_key(name)
        if not key:
            key = url
            
        if key not in grouped:
            grouped[key] = {
                "id": f"tv_{key.replace(' ', '_')[:32]}",
                "name": name,
                "clean_name": name,
                "category": category,
                "resolution": resolution,
                "logo": logo,
                "sources": []
            }
            
        # Adiciona a fonte caso ainda não esteja na lista
        existing_urls = [s["url"] for s in grouped[key]["sources"]]
        if url not in existing_urls:
            grouped[key]["sources"].append({
                "url": url,
                "raw_name": name,
                "resolution": resolution,
                "logo": logo
            })
            
        # Se encontrou um logo melhor
        if not grouped[key]["logo"] and logo:
            grouped[key]["logo"] = logo
            
    return list(grouped.values())
