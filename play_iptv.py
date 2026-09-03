#!/usr/bin/env python3
"""
IPTV Player CLI para WSL / Linux
Catálogo Completo: Filmes & Séries VOD, Ramys 2026, mariosanthos, Pluto TV e iptv-org.
"""

import sys
import re
import urllib.request
import subprocess
import os

PLAYLIST_PRESETS = {
    # Filmes & Séries
    "1": ("🍿 Filmes & Séries VOD (Ramys 2026)", "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/Filmes-Series.m3u8"),
    "2": ("🎥 Séries Sob Demanda (mariosanthos)", "https://raw.githubusercontent.com/mariosanthos/IPTV/main/sobdemanda"),
    "3": ("🍿 Pluto TV Brasil (24/7 Filmes, Séries, Bob Esponja, Anime)", "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/br_pluto.m3u"),
    "4": ("🎬 Filmes & Cinema (Mundial / iptv-org)", "https://iptv-org.github.io/iptv/categories/movies.m3u"),
    "5": ("📺 Séries de TV (Mundial / iptv-org)", "https://iptv-org.github.io/iptv/categories/series.m3u"),
    "6": ("😂 Comédia & Sitcoms (iptv-org)", "https://iptv-org.github.io/iptv/categories/comedy.m3u"),
    "7": ("🎞️ Cinema Clássico & Retrô (iptv-org)", "https://iptv-org.github.io/iptv/categories/classic.m3u"),
    "8": ("👶 Animação, Anime & Desenhos (iptv-org)", "https://iptv-org.github.io/iptv/categories/animation.m3u"),
    "9": ("🧸 Infantil & Desenhos (mariosanthos)", "https://raw.githubusercontent.com/mariosanthos/IPTV/main/Infantilm3u"),
    
    # Canais ao Vivo
    "10": ("⚡ Brasil TV 2026 (Ramys FHD/4K)", "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/CanaisBR03.m3u8"),
    "11": ("📺 Brasil Completo 01 (Ramys)", "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/CanaisBR01.m3u8"),
    "12": ("🇧🇷 Brasil Abertos (iptv-org)", "https://iptv-org.github.io/iptv/countries/br.m3u"),
    "13": ("🌐 Lusofonia (Todos em Português)", "https://iptv-org.github.io/iptv/languages/por.m3u"),
    "14": ("🇵🇹 Portugal (iptv-org)", "https://iptv-org.github.io/iptv/countries/pt.m3u"),
    "15": ("⚽ Esportes & Aventura", "https://iptv-org.github.io/iptv/categories/sports.m3u"),
    "16": ("📰 Notícias (News)", "https://iptv-org.github.io/iptv/categories/news.m3u"),
    "17": ("🌍 Mundial (Free-TV)", "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8"),
}

def fetch_m3u(url_or_path):
    print(f"\n⏳ Carregando playlist: {url_or_path}...")
    if url_or_path.startswith("http://") or url_or_path.startswith("https://"):
        req = urllib.request.Request(
            url_or_path,
            headers={
                "User-Agent": "IPTVSmartersPro",
                "Accept": "*/*"
            }
        )
        with urllib.request.urlopen(req, timeout=20) as resp:
            content = resp.read().decode("utf-8", errors="ignore")
    else:
        with open(url_or_path, "r", encoding="utf-8", errors="ignore") as f:
            content = f.read()
    return content

def parse_m3u(content, limit=4000):
    channels = []
    lines = content.splitlines()
    current_name = None
    current_group = "Geral"

    for line in lines:
        line = line.strip()
        if not line:
            continue
        if line.startswith("#EXTINF:"):
            group_match = re.search(r'group-title="([^"]+)"', line)
            if group_match:
                current_group = group_match.group(1)
            else:
                current_group = "Geral"

            name_parts = line.split(",")
            if len(name_parts) > 1:
                current_name = name_parts[-1].strip()
            else:
                current_name = "Canal Desconhecido"
        elif not line.startswith("#"):
            if current_name:
                channels.append({
                    "name": current_name,
                    "group": current_group,
                    "url": line
                })
                current_name = None
                current_group = "Geral"
                if len(channels) >= limit:
                    break

    return channels

def play_channel(channel):
    print(f"\n▶️  Reproduzindo: \033[1;32m{channel['name']}\033[0m ({channel['group']})")
    print(f"🔗 URL: {channel['url']}")
    print("💡 Dica: Pressione \033[1;33mq\033[0m na janela do player para fechar e voltar ao menu.\n")
    try:
        subprocess.run([
            "mpv",
            "--title=" + channel["name"],
            "--user-agent=IPTVSmartersPro",
            "--force-window=yes",
            "--keep-open=no",
            "--network-timeout=15",
            "--cache=yes",
            "--cache-secs=60",
            "--demuxer-max-bytes=250M",
            "--demuxer-max-back-bytes=100M",
            "--demuxer-readahead-secs=60",
            "--demuxer-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
            "--stream-lavf-o=reconnect=1,reconnect_streamed=1,reconnect_delay_max=5",
            "--slang=por,pob,pt,pt-BR,eng,en",
            "--alang=por,pob,pt,pt-BR,eng,en",
            "--sub-auto=fuzzy",
            "--sub-visibility=yes",
            channel["url"]
        ])
    except Exception as e:
        print(f"Erro ao executar mpv: {e}")

def main():
    print("=" * 65)
    print(" 🎬  IPTV Hub CLI - Filmes, Séries, VOD & TV (WSL / Linux + MPV)")
    print("=" * 65)

    while True:
        print("\n--- 🍿 FILMES, SÉRIES & VOD ---")
        for key in ["1", "2", "3", "4", "5", "6", "7", "8", "9"]:
            name, _ = PLAYLIST_PRESETS[key]
            print(f" [\033[1;36m{key}\033[0m] {name}")

        print("\n--- 📺 CANAIS DE TV AO VIVO ---")
        for key in ["10", "11", "12", "13", "14", "15", "16", "17"]:
            name, _ = PLAYLIST_PRESETS[key]
            print(f" [\033[1;36m{key}\033[0m] {name}")

        print("\n [\033[1;36mC\033[0m] Inserir URL ou arquivo M3U personalizado")
        print(" [\033[1;31m0\033[0m] Sair")

        choice = input("\nOpção: ").strip().lower()
        if choice in ["0", "exit", "q"]:
            print("\nAté logo!")
            break

        playlist_url = None
        if choice in PLAYLIST_PRESETS:
            _, playlist_url = PLAYLIST_PRESETS[choice]
        elif choice == "c":
            playlist_url = input("Digite a URL ou caminho do arquivo M3U: ").strip()
            if not playlist_url:
                continue
        else:
            print("Opção inválida.")
            continue

        try:
            content = fetch_m3u(playlist_url)
            channels = parse_m3u(content)
            if not channels:
                print("❌ Nenhum item encontrado nesta playlist.")
                continue
            print(f"✅ {len(channels)} títulos/canais carregados com sucesso!")
        except Exception as e:
            print(f"❌ Erro ao baixar playlist: {e}")
            continue

        while True:
            print("\n" + "-" * 50)
            search_query = input("🔍 Digite o nome do filme/série/canal (ENTER = primeiros 25, 'V' = voltar menu): ").strip()
            if search_query.lower() == "v":
                break

            if search_query:
                filtered = [c for c in channels if search_query.lower() in c["name"].lower() or search_query.lower() in c["group"].lower()]
            else:
                filtered = channels[:25]

            if not filtered:
                print(f"Nenhum título correspondente a '{search_query}'.")
                continue

            print(f"\n--- Resultados ({len(filtered)} títulos encontrados) ---")
            for idx, ch in enumerate(filtered[:50], 1):
                print(f" [\033[1;33m{idx}\033[0m] \033[1m{ch['name']}\033[0m \033[90m[{ch['group']}]\033[0m")

            if len(filtered) > 50:
                print(f"... e mais {len(filtered) - 50} títulos. Refine a busca para encontrar o desejado.")

            ch_choice = input("\nDigite o número para assistir (ou 'B' para nova busca): ").strip()
            if ch_choice.lower() == "b" or not ch_choice:
                continue

            try:
                ch_idx = int(ch_choice) - 1
                if 0 <= ch_idx < len(filtered[:50]):
                    play_channel(filtered[ch_idx])
                else:
                    print("Número fora do intervalo.")
            except ValueError:
                print("Entrada inválida.")

if __name__ == "__main__":
    main()
