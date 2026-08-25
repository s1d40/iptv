"""
Parser de listas M3U e M3U8 para extração estruturada de metadados dos canais.
"""

import re

def parse_m3u_text(content, max_channels=6000):
    """
    Analisa o texto de uma playlist M3U e retorna lista estruturada de canais.
    """
    channels = []
    lines = content.splitlines()
    cur = {}

    for line in lines:
        line = line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            cur = {}
            logo_m = re.search(r'tvg-logo="([^"]+)"', line)
            cur["logo"] = logo_m.group(1) if logo_m else ""

            grp_m = re.search(r'group-title="([^"]+)"', line)
            cur["category"] = grp_m.group(1) if grp_m else "Geral"

            id_m = re.search(r'tvg-id="([^"]+)"', line)
            cur["tvg_id"] = id_m.group(1) if id_m else ""

            res_m = re.search(r'\((\d{3,4}p|4K|FHD|HD|SD)\)|\[(\d{3,4}p|4K|FHD|HD|SD)\]', line, re.IGNORECASE)
            cur["resolution"] = (res_m.group(1) or res_m.group(2)) if res_m else ""

            parts = line.split(",")
            cur["name"] = parts[-1].strip() if len(parts) > 1 else "Canal"
        elif not line.startswith("#") and "name" in cur:
            cur["url"] = line
            cur["id"] = f"{cur.get('tvg_id', '')}_{cur['name']}_{len(channels)}".replace(" ", "_")
            channels.append(cur)
            cur = {}
            if len(channels) >= max_channels:
                break

    return channels
