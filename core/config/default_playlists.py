"""
Coleção completa de playlists (Ramys VOD/Canais, mariosanthos, Pluto TV, IPTV-org, Free-TV, etc.).
"""

DEFAULT_PLAYLISTS = [
    # --- MANO TV BRASIL (AO VIVO & VOD) ---
    {
        "id": "manotv",
        "name": "🔥 ManoTV Brasil (2000+ Canais & Séries)",
        "icon": "🔥",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/ManoLimah/Manoteste/refs/heads/main/ManoTV.m3u",
        "description": "Canais Globo (RJ, SP, MG, BA, RS), Abertos, Séries, Doramas e Entretenimento."
    },
    # --- FILMES, SÉRIES & VOD BRASIL (RAMYS) ---
    {
        "id": "ramys_vod",
        "name": "🍿 Filmes & Séries VOD (Ramys)",
        "icon": "🎬",
        "category": "Filmes & Séries",
        "url": "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/Filmes-Series.m3u8",
        "description": "Acervo sob demanda de filmes e séries dublados e legendados em PT-BR."
    },
    {
        "id": "ramys_br3",
        "name": "⚡ Brasil TV 2026 (Ramys FHD/4K)",
        "icon": "⚡",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/CanaisBR03.m3u8",
        "description": "Canais ao vivo em 4K, FHD e HD (Filmes, Séries, Variedades, Esportes)."
    },
    {
        "id": "ramys_br1",
        "name": "📺 Brasil Completo 01 (Ramys)",
        "icon": "📡",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/Ramys/Iptv-Brasil-2026/master/CanaisBR01.m3u8",
        "description": "Amplo acervo de canais nacionais, filmes, séries e regionais."
    },
    # --- MARIOSANTHOS VOD & KIDS ---
    {
        "id": "mariosanthos_vod",
        "name": "🎥 Séries Sob Demanda (mariosanthos)",
        "icon": "📼",
        "category": "Filmes & Séries",
        "url": "https://raw.githubusercontent.com/mariosanthos/IPTV/main/sobdemanda",
        "description": "Séries completas e episódios clássicos hospedados no GitHub."
    },
    {
        "id": "mariosanthos_kids",
        "name": "👶 Infantil & Desenhos (mariosanthos)",
        "icon": "🧸",
        "category": "Infantil",
        "url": "https://raw.githubusercontent.com/mariosanthos/IPTV/main/Infantilm3u",
        "description": "Canais e episódios de animações e desenhos infantis."
    },
    {
        "id": "mariosanthos_geral",
        "name": "📺 Canais & Filmes (mariosanthos)",
        "icon": "📺",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/mariosanthos/IPTV/main/lista%20m3u",
        "description": "Lista de canais abertos e entretenimento."
    },
    # --- PLUTO TV & ABERTOS ---
    {
        "id": "br_pluto",
        "name": "🍿 Pluto TV Brasil (24/7 Filmes & Séries)",
        "icon": "🍿",
        "category": "Filmes & Séries",
        "url": "https://raw.githubusercontent.com/iptv-org/iptv/master/streams/br_pluto.m3u",
        "description": "Canais 24h gratuitos: Filmes, Séries, Bob Esponja, Avatar, Documentários, Animes."
    },
    {
        "id": "br",
        "name": "🇧🇷 Brasil (iptv-org Abertos)",
        "icon": "🇧🇷",
        "category": "Canais Brasil",
        "url": "https://iptv-org.github.io/iptv/countries/br.m3u",
        "description": "Rede Brasil, TV Cultura, TV Brasil, emissoras regionais e legislativas."
    },
    {
        "id": "freetv_br",
        "name": "📡 Brasil Free-TV Ao Vivo",
        "icon": "📺",
        "category": "Canais Brasil",
        "url": "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_brazil.m3u8",
        "description": "Transmissões ao vivo curadas pela Free-TV."
    },
    # --- CATEGORIAS GLOBAIS DE CINEMA & TV (IPTV-ORG) ---
    {
        "id": "movies",
        "name": "🎬 Filmes & Cinema (Mundial)",
        "icon": "🎥",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/movies.m3u",
        "description": "Canais 24/7 dedicados a filmes e cinema do mundo inteiro."
    },
    {
        "id": "series",
        "name": "📺 Séries de TV (Mundial)",
        "icon": "📺",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/series.m3u",
        "description": "Canais com maratonas de séries e produções clássicas."
    },
    {
        "id": "comedy",
        "name": "😂 Comédia & Sitcoms (Mundial)",
        "icon": "🤣",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/comedy.m3u",
        "description": "Canais de comédia, pegadinhas e sitcoms."
    },
    {
        "id": "classic",
        "name": "🎞️ Cinema Clássico & Retrô",
        "icon": "📽️",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/classic.m3u",
        "description": "Grandes clássicos do cinema mundial e produções vintage."
    },
    {
        "id": "entertainment",
        "name": "🎭 Entretenimento & Variedades",
        "icon": "🎪",
        "category": "Filmes & Séries",
        "url": "https://iptv-org.github.io/iptv/categories/entertainment.m3u",
        "description": "Programas de variedades, reality shows e talk shows."
    },
    {
        "id": "animation",
        "name": "👶 Animação & Anime",
        "icon": "🎌",
        "category": "Infantil",
        "url": "https://iptv-org.github.io/iptv/categories/animation.m3u",
        "description": "Canais de desenhos animados, animes e produções infantis."
    },
    {
        "id": "family",
        "name": "👨‍👩‍👧‍👦 Família & Kids",
        "icon": "🎈",
        "category": "Infantil",
        "url": "https://iptv-org.github.io/iptv/categories/family.m3u",
        "description": "Conteúdo familiar e filmes para todas as idades."
    },
    {
        "id": "sports",
        "name": "⚽ Esportes & Aventura",
        "icon": "⚽",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/sports.m3u",
        "description": "Transmissões de automobilismo, esportes radicais e eventos."
    },
    {
        "id": "news",
        "name": "📰 Notícias & Jornalismo",
        "icon": "📰",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/news.m3u",
        "description": "Canais globais de notícias 24 horas."
    },
    {
        "id": "documentary",
        "name": "🌿 Documentários & Ciência",
        "icon": "🌿",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/documentary.m3u",
        "description": "História, natureza, ciência e vida selvagem."
    },
    {
        "id": "music",
        "name": "🎵 Música & Clipes",
        "icon": "🎵",
        "category": "Outros",
        "url": "https://iptv-org.github.io/iptv/categories/music.m3u",
        "description": "Clipes musicais, shows ao vivo e rádios visuais."
    },
    {
        "id": "por",
        "name": "🌐 Lusofonia (Todos em Português)",
        "icon": "🌐",
        "category": "Canais Brasil",
        "url": "https://iptv-org.github.io/iptv/languages/por.m3u",
        "description": "Todos os canais em língua portuguesa ao redor do mundo."
    },
    {
        "id": "pt",
        "name": "🇵🇹 Portugal (iptv-org)",
        "icon": "🇵🇹",
        "category": "Canais Brasil",
        "url": "https://iptv-org.github.io/iptv/countries/pt.m3u",
        "description": "Canais e emissoras de Portugal."
    },
    {
        "id": "global",
        "name": "🌍 Mundial (Free-TV Global)",
        "icon": "🌍",
        "category": "Outros",
        "url": "https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8",
        "description": "Coleção curada Free-TV com os principais canais abertos mundiais."
    }
]
