"""
Normalizador de nomes de canais e categorizador inteligente para a Nossa TV.
"""

import re

CATEGORIES = [
    "📺 Canais Abertos",
    "🍿 Filmes & Séries",
    "⚽ Esportes",
    "📰 Notícias",
    "👶 Infantil & Animes",
    "🌿 Documentários",
    "🎭 Variedades & TV Show",
    "🎵 Música & Rádios",
    "🌍 Lusofonia & Internacional"
]

def clean_channel_name(raw_name):
    """
    Remove tags ruidosas de IPTV mantendo o nome limpo e a resolução detectada.
    Ex: '| BR | GLOBO SP FHD [4K] (2026)' -> 'Globo SP', '4K'
    """
    if not raw_name:
        return "Canal TV", None
        
    name = raw_name.strip()
    
    # 1. Detectar Resolução
    name_upper = name.upper()
    resolution = None
    if "4K" in name_upper or "UHD" in name_upper or "2160" in name_upper:
        resolution = "4K"
    elif "FHD" in name_upper or "1080" in name_upper:
        resolution = "FHD"
    elif "HD" in name_upper or "720" in name_upper:
        resolution = "HD"
    elif "SD" in name_upper or "480" in name_upper:
        resolution = "SD"
        
    # 2. Limpar ruídos e tags comuns
    # Remove prefixos como 'BR:', 'BR - ', '[BR]', '|BR|', 'CANAIS |', etc.
    name = re.sub(r'^(?:BR\s*[:\-\|]\s*|\[BR\]|\(BR\)|\(BRA\)|\bBR\b\s*[:\-\|]\s*|\bCANAIS\b\s*[:\-\|]\s*|\bCANAL\b\s*[:\-\|]\s*)', '', name, flags=re.IGNORECASE)
    name = re.sub(r'^(?:TV\s*[:\-\|]\s*|HD\s*[:\-\|]\s*|FHD\s*[:\-\|]\s*)', '', name, flags=re.IGNORECASE)
    
    # Remove tags entre colchetes ou parênteses com resolução ou ruído
    name = re.sub(r'\[(?:4K|UHD|FHD|1080P?|720P?|HD|SD|H265|HEVC|BR|BRA|AO VIVO|LIVE|VIP|LOCAL)\]', '', name, flags=re.IGNORECASE)
    name = re.sub(r'\((?:4K|UHD|FHD|1080P?|720P?|HD|SD|H265|HEVC|BR|BRA|AO VIVO|LIVE|VIP|LOCAL|\d{4})\)', '', name, flags=re.IGNORECASE)
    
    # Remove palavras soltas de resolução no final ou meio
    name = re.sub(r'\b(?:4K|UHD|FHD|1080p|720p|H\.?265|HEVC)\b', '', name, flags=re.IGNORECASE)
    name = re.sub(r'\s*\|\s*(?:FHD|HD|SD|4K|BR|VOD|FILMES|SERIES)\s*\|?', '', name, flags=re.IGNORECASE)
    
    # Limpa múltiplos espaços e traços soltos
    name = re.sub(r'[\-_\|]+$', '', name).strip()
    name = re.sub(r'^[\-_\|]+', '', name).strip()
    name = re.sub(r'\s{2,}', ' ', name).strip()
    
    if not name:
        name = raw_name.strip()
        
    # Ajuste de capitalização agradável (se estiver tudo em maiúsculo e grande)
    if name.isupper() and len(name) > 4:
        # Mantém siglas conhecidas
        siglas = {"SBT", "ESPN", "CNN", "HBO", "TNT", "MTV", "GNT", "VIVA", "AXN", "TLC", "FX", "AMC", "E!", "DW", "RT", "BBC", "MAX"}
        words = name.split()
        capitalized = [w if w in siglas else w.capitalize() for w in words]
        name = " ".join(capitalized)
        
    return name, resolution

def categorize_channel(name, group_title="", url=""):
    """
    Classifica um canal em uma das 9 categorias oficiais da Nossa TV.
    """
    combined = f"{name} {group_title} {url}".lower()
    
    # 1. Infantil & Animes
    if any(k in combined for k in [
        "desenho", "infantil", "kids", "cartoon", "nick", "disney", "anime", 
        "bob esponja", "avatar", "tooncami", "gloob", "baby", "pokemon", "naruto", "animax"
    ]):
        return "👶 Infantil & Animes"
        
    # 2. Esportes
    if any(k in combined for k in [
        "sport", "esporte", "premiere", "espn", "cazé", "cazetv", "bandsports", 
        "combate", "ufc", "futebol", "fut", "conmebol", "nfl", "nba", "racing", 
        "motor", "fifa", "canal do futebol", "gol", "tnt sports"
    ]):
        return "⚽ Esportes"
        
    # 3. Notícias
    if any(k in combined for k in [
        "news", "noticia", "notícia", "globonews", "cnn", "jovem pan", "jp news", 
        "record news", "bandnews", "bloomberg", "euronews", "band news"
    ]):
        return "📰 Notícias"
        
    # 4. Canais Abertos Brasil
    if any(k in combined for k in [
        "globo", "sbt", "record tv", "record ", "band ", "bandeirantes", "cultura", 
        "rede tv", "redetv", "rede brasil", "tv brasil", "gazeta", "tv aparecida", 
        "rito", "futura", "tv senado", "tv camara", "canal aberto"
    ]) and not any(k in combined for k in ["globonews", "sportv", "gloob"]):
        return "📺 Canais Abertos"
        
    # 5. Filmes & Séries
    if any(k in combined for k in [
        "filme", "serie", "série", "movie", "cinema", "hbo", "telecine", "paramount", 
        "warner", "tnt", "space", "universal", "sony", "axn", "megapix", "studio", 
        "cinemax", "prime", "netflix", "vod", "sobdemanda", "pluto tv filmes", "cine"
    ]):
        return "🍿 Filmes & Séries"
        
    # 6. Documentários & Cultura
    if any(k in combined for k in [
        "discovery", "history", "nat geo", "national geographic", "animal planet", 
        "investigacao", "investigação", "curiosidade", "ciência", "science", "documentario", 
        "documentário", "arte 1", "curta", "h&h", "home & health"
    ]):
        return "🌿 Documentários"
        
    # 7. Música & Rádios
    if any(k in combined for k in [
        "music", "musica", "música", "mtv", "multishow", "radio", "rádio", "fm", "clip", 
        "hits", "sertanejo", "funk", "rock", "pop", "som", "dance", "dj"
    ]):
        return "🎵 Música & Rádios"
        
    # 8. Variedades & TV Show
    if any(k in combined for k in [
        "viva", "gnt", "comedy", "comedia", "comédia", "e!", "tlc", "food", "hgtv", 
        "reality", "bbb", "a fazenda", "masterchef", "show", "entretenimento", "lifestyle"
    ]):
        return "🎭 Variedades & TV Show"
        
    # 9. Internacionais & Lusofonia
    if any(k in combined for k in [
        "portugal", "rtp", "sic", "tvi", "internacional", "mundo", "dw", "rt ", "tve", 
        "rai", "angola", "mocambique", "lusofonia"
    ]):
        return "🌍 Lusofonia & Internacional"
        
    # Fallback inteligente com base no grupo original
    grp_lower = group_title.lower()
    if "filme" in grp_lower or "serie" in grp_lower or "vod" in grp_lower:
        return "🍿 Filmes & Séries"
    if "abert" in grp_lower or "brasil" in grp_lower:
        return "📺 Canais Abertos"
        
    return "📺 Canais Abertos"
