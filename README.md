# 📺 IPTV Stream Hub

<div align="center">

![Python](https://img.shields.io/badge/Python-3.8%2B-blue?style=for-the-badge&logo=python&logoColor=white)
![Platform](https://img.shields.io/badge/Platform-WSL2%20%7C%20Linux%20%7C%20macOS%20%7C%20Windows-green?style=for-the-badge&logo=linux&logoColor=white)
![MPV](https://img.shields.io/badge/Player-MPV%20%2B%20HLS.js-purple?style=for-the-badge&logo=vlc&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-orange?style=for-the-badge)
![Dependencies](https://img.shields.io/badge/Dependencies-Zero%20External-brightgreen?style=for-the-badge)

**Reprodutor e gerenciador moderno de IPTV com Web App responsivo, Player MPV integrado com aceleração gráfica, CLI interativo e serviço em background.**

*Modern, fast IPTV player and streaming hub featuring a responsive web dashboard, decoupled hardware-accelerated MPV integration, interactive terminal CLI, and zero external Python dependencies.*

[Recursos](#-recursos-principais--features) • [Instalação](#-instalação-rápida--quick-start) • [Comandos CLI](#-gerenciamento-cli-iptv) • [Web Player](#-web-app--navegador) • [Player Terminal](#-player-de-terminal-mpv) • [API REST](#-api-rest-integrada) • [Estrutura](#-estrutura-do-projeto) • [Aviso Legal](#-aviso-legal--disclaimer)

</div>

---

## ✨ Recursos Principais / Features

- 🌐 **Web App Moderno & Responsivo (Dark Mode)**:
  - Layouts alternáveis: **Dividido (Split-Screen)** com player fixo lateral e scroll independente, ou **Topo Fixo**.
  - Visualização em **Grade (Grid)** ou **Lista Compacta**.
  - Reprodutor Web nativo via **HLS.js** compatível com streams `.m3u8` e `.ts`.
  - Filtro instantâneo por categorias (pills) e busca rápida em tempo real (atalho `/`).
  - Gerenciamento de **Favoritos** persistentes e suporte a **Playlists Personalizadas (M3U/M3U8)**.

- 🚀 **Integração MPV de Alta Performance (WSLg / Linux / Desktop)**:
  - Botão *"Abrir no MPV"* direto do Web App ou via terminal.
  - Execução desacoplada com aceleração de hardware (GPU), reconexão automática e buffer inteligente de 150MB.

- 🧲 **Player Torrent Integrado (libtorrent)**:
  - Cole um **magnet link**, URL de `.torrent` ou infohash e assista **enquanto baixa** (download sequencial + prioridade de peças).
  - Catálogo **"Mais peers"**: listas Top 100 ordenadas por seeds, com abas de Filmes e Séries e filtro de seeds mínimos.
  - Busca simultânea em **YTS** (filmes), **The Pirate Bay** (tudo), **EZTV** (séries/episódios), **indexador brasileiro** (dublado PT-BR) e **acervo YIFY offline**, com pôster e sinopse puxados do TMDB.
  - **Legendas PT-BR automáticas**: usa as que vierem dentro do torrent e busca no OpenSubtitles pelo IMDb ID, convertendo tudo para WebVTT (funciona no navegador e no MPV).
  - Botão **"Ver via Torrent"** dentro do Cinema VOD: casa o título do TMDB com o torrent pelo IMDb ID.
  - Reprodução no navegador via HTTP com `Range` (seek real), remux barato por FFmpeg quando o contêiner não é compatível, ou MPV com um clique.

- 🛡️ **Proxy CORS e Streaming Embutido**:
  - Servidor proxy inteligente que contorna bloqueios de CORS do navegador e reescreve links HLS em tempo real.

- 📟 **CLI Interativo de Terminal (`play_iptv.py`)**:
  - Catálogo interativo no terminal com navegação por categorias, busca instantânea e reprodução direta com MPV.

- ⚡ **Gerenciador de Linha de Comando (`iptv`)**:
  - Controle completo do ciclo de vida: `start`, `stop`, `restart`, `status`, `logs`, `open`, `cli`, `autostart`.

- 🔄 **Serviço em Background & Autostart (Systemd)**:
  - Inicialização automática no boot do sistema operacional através de `systemd --user`.

- 🪶 **Zero Dependências Externas em Python**:
  - Construído 100% sobre a biblioteca padrão do Python 3 (`http.server`, `socketserver`, `urllib`, `json`, `threading`, `subprocess`).

---

## 🍿 Playlists Públicas Integradas

O catálogo já vem pré-configurado com diversas listas públicas e curadas:

| Categoria | Descrição |
| :--- | :--- |
| 🍿 **Filmes & Séries VOD** | Acervo sob demanda de filmes e séries dublados e legendados em PT-BR |
| ⚡ **Brasil TV (FHD/4K)** | Canais abertos, variedades, esportes, filmes e entretenimento |
| 🎥 **Séries Sob Demanda** | Clássicos, episódios completos e produções sob demanda |
| 🧸 **Infantil & Desenhos** | Animações, desenhos educativos e clássicos infantis |
| 🍿 **Pluto TV Brasil 24/7** | Maratonas 24 horas (Filmes, Séries, Bob Esponja, Avatar, Animes) |
| 🎬 **Filmes & Séries Globais** | Cinema clássico, comédia, entretenimento e maratonas mundiais (*iptv-org*) |
| 🇧🇷 **Brasil Abertos & Lusofonia** | Emissoras abertas do Brasil, Portugal e países de língua portuguesa |
| ⚽ **Esportes, Notícias & Doc** | Esportes ao vivo, jornalismo 24h, ciência e documentários |
| 🌍 **Mundial (Free-TV)** | Coletânea de canais abertos internacionais |

---

## 🚀 Instalação Rápida / Quick Start

### 1. Clonar o Repositório

```bash
git clone https://github.com/s1d40/iptv.git
cd iptv
```

### 2. Executar o Instalador Automático

```bash
chmod +x install.sh
./install.sh
```

O script configurará as permissões, vinculará o comando `iptv` ao seu diretório `~/.local/bin` e verificará os pré-requisitos.

### 3. Pré-requisitos (Opcionais / Recomendados)

- **Python 3.8+** (já incluso na maioria das distribuições)
- **MPV Player** (para reprodução de alta performance com aceleração de hardware):
  ```bash
  # Ubuntu / Debian / WSL
  sudo apt update && sudo apt install -y mpv
  
  # Fedora
  sudo dnf install mpv
  
  # Arch Linux
  sudo pacman -S mpv
  ```

---

## ⚡ Gerenciamento CLI (`iptv`)

Com o comando `iptv` no seu terminal, você controla todas as funções:

```bash
iptv <comando>
```

| Comando | Descrição |
| :--- | :--- |
| `iptv start` | Inicia o servidor Web em segundo plano (background) |
| `iptv stop` | Para o servidor Web |
| `iptv restart` | Reinicia o servidor Web |
| `iptv status` | Exibe o status (ONLINE/OFFLINE), PID, porta e URL |
| `iptv open` | Inicia e abre o Web App diretamente no seu navegador padrão |
| `iptv logs` | Acompanha os logs em tempo real (`tail -f`) |
| `iptv cli` | Abre o reprodutor interativo de terminal com MPV |
| `iptv autostart enable` | Ativa o início automático no boot via `systemd` |
| `iptv autostart disable` | Desativa o início automático no boot |

---

## 🌐 Web App & Navegador

Após iniciar o servidor (`iptv start` ou `python3 server.py`), acesse:

👉 **[http://localhost:8080](http://localhost:8080)**

### Recursos da Interface Web:
- **Atalho de Busca (`/`)**: Pressione a barra para focar na busca imediatamente.
- **Player Fixo**: O vídeo continua tocando perfeitamente enquanto você pesquisa outros canais ou muda de categoria.
- **Botão MPV (WSL/Linux)**: Transfira a reprodução com 1 clique para uma janela dedicada do MPV com aceleração de vídeo.
- **Adicionar Lista**: Adicione qualquer URL M3U pública e navegue por seus canais instantaneamente.
- **Favoritos**: Marque canais com estrela (⭐) para acesso rápido.

---

## 📟 Player de Terminal (MPV)

Se preferir utilizar diretamente pelo terminal sem abrir o navegador:

```bash
iptv cli
# ou
python3 play_iptv.py
```

- Navegue pelos menus numéricos de categorias.
- Digite palavras-chave para filtrar filmes, séries ou emissoras.
- Pressione o número correspondente para reproduzir instantaneamente no **MPV**.
- Pressione `q` no player para retornar à pesquisa.

---

## 🛠️ API REST Integrada

O servidor expõe endpoints RESTful para integração com outros reprodutores e ferramentas:

| Método | Endpoint | Descrição |
| :--- | :--- | :--- |
| `GET` | `/api/playlists` | Retorna todas as listas padrão e personalizadas |
| `GET` | `/api/playlist?id=<id>&refresh=1` | Obtém e analisa os canais de uma playlist (com cache) |
| `POST` | `/api/playlists` | Adiciona uma nova lista M3U personalizada (`{ name, url, icon }`) |
| `DELETE` | `/api/playlists?id=<id>` | Remove uma lista personalizada |
| `GET` | `/api/favorites` | Retorna a lista de itens favoritados |
| `POST` | `/api/favorites` | Atualiza a lista de favoritos (`{ favorites: [...] }`) |
| `GET` | `/api/proxy?url=<stream_url>` | Proxy HLS com bypass de CORS e reescrita de manifesto |
| `POST` | `/api/play-mpv` | Lança o player MPV nativo para a URL fornecida (`{ url, name }`) |
| `GET` | `/api/torrent/engine` | Estado da engine libtorrent (disponível, versão, pasta de download) |
| `GET` | `/api/torrent/search?q=<nome>&type=movie\|series` | Busca em YTS + TPB + EZTV ao mesmo tempo (aceita `imdb_id=`, `min_seeds=`, `source=yts`) |
| `GET` | `/api/torrent/top?kind=all\|movies\|series` | Lista "mais peers": Top 100 por categoria, ordenada por seeds |
| `GET` | `/api/torrent/yify?q=&page=` | Acervo YIFY offline com seeds consultados ao vivo |
| `GET` | `/api/torrent/subtitles?id=&file=&imdb_id=` | Legendas disponíveis (do torrent + OpenSubtitles) |
| `GET` | `/api/torrent/subtitle?source=&ref=` | Entrega a legenda escolhida em WebVTT |
| `POST` | `/api/torrent/add` | Adiciona magnet / `.torrent` / infohash (`{ source }`) e já escolhe o maior vídeo |
| `GET` | `/api/torrent/status?id=<hash>` | Progresso, velocidade, peers e se já dá para começar a assistir |
| `GET` | `/api/torrent/files?id=<hash>` | Lista os arquivos do torrent |
| `POST` | `/api/torrent/select` | Prioriza outro arquivo do torrent (`{ id, file_index }`) |
| `GET` | `/api/torrent/stream/<hash>/<indice>` | Vídeo em streaming com suporte a `Range` (toca enquanto baixa) |
| `GET` | `/api/torrent/playback?id=&file=` | Diz se o navegador toca direto, se precisa de FFmpeg ou se é caso de MPV |
| `POST` | `/api/torrent/play-mpv` | Abre o arquivo do torrent no MPV (`{ id, file_index }`) |
| `POST` | `/api/torrent/remove` | Para o torrent (`{ id, delete_files }`) |

---

## 📁 Estrutura do Projeto

```
iptv/
├── bin/
│   └── iptv                # Utilitário CLI de gerenciamento
├── data/                   # Armazenamento de cache, favoritos e listas customizadas
│   ├── cache/              # Cache local de arquivos M3U baixados
│   └── torrents/           # Downloads de torrent (mude com IPTV_TORRENT_DIR)
├── logs/                   # Logs de execução do servidor
├── core/                   # Backend modular
│   ├── auth/               # Login PBKDF2 e sessões
│   ├── health/             # Verificação profunda de streams (manifesto + segmento)
│   ├── playlists/          # Download, cache e parsing de M3U
│   ├── stream/             # Proxy CORS/HLS, ffprobe e transcodificação FFmpeg
│   ├── torrent/            # Engine libtorrent, busca YTS e streaming com Range
│   ├── tv/                 # Acervo permanente, scheduler de 8h e catálogo unificado
│   └── vod/                # TMDB e provedores de embed
├── static/                 # Frontend Web SPA
│   ├── app.js              # Lógica da aplicação, HLS.js e integração de API
│   ├── index.html          # Interface responsiva moderna (Dark Theme)
│   └── style.css           # Estilos visuais e transições
├── install.sh              # Script de instalação e configuração automática
├── play_iptv.py            # Player interativo para terminal (CLI + MPV)
├── server.py               # Servidor Web, REST API e Proxy HLS (Pure Python)
├── requirements.txt        # Especificações do ambiente
├── LICENSE                 # Licença MIT
└── README.md               # Documentação do projeto
```

---

## 🧲 Player Torrent

O player torrent usa **libtorrent** rodando dentro do próprio servidor: as peças
são baixadas em ordem sequencial, o começo do arquivo tem prioridade máxima e o
vídeo é servido por HTTP com suporte a `Range` — ou seja, dá para assistir (e
adiantar) enquanto o download acontece.

### Instalação da engine

```bash
# Opção 1 - sem sudo (wheel oficial do PyPI)
pip install --user --break-system-packages libtorrent

# Opção 2 - pacote do sistema
sudo apt install -y python3-libtorrent
```

Depois reinicie o servidor (`iptv restart`). Sem a biblioteca, o app continua
funcionando normalmente e a aba Torrent mostra a instrução de instalação.

### Como usar

1. Abra a aba **🧲 Torrent** (ou tecle <kbd>3</kbd>).
2. Escolha entre **🔥 Mais peers**, **🎬 Filmes** ou **📺 Séries** — as listas já vêm
   ordenadas por seeds, e o seletor "Mínimo de seeds" corta o que baixa devagar.
3. Ou busque pelo nome (procura nas três fontes ao mesmo tempo), ou cole um
   **magnet link** e aperte Enter — colar já dispara a reprodução.
4. O player começa sozinho assim que houver buffer inicial. Se o arquivo for
   MKV/HEVC, use o botão **🚀 MPV**, que aguenta qualquer codec sem consumir CPU.

### Fontes de catálogo

| Fonte | Conteúdo | Observação |
| :--- | :--- | :--- |
| **YTS** | Filmes | Pôster, nota IMDb e qualidades separadas (720p/1080p/2160p) |
| **The Pirate Bay** (apibay) | Filmes e séries | Listas Top 100 já ordenadas por seeders |
| **EZTV** | Séries e episódios | Temporada/episódio identificados, casa por IMDb ID |
| **Indexador BR** (self-hosted) | Filmes e séries **dublados** | Comando Torrents, BluDV, Torrent dos Filmes, Starck, Rede e Vaca Torrent |
| **Acervo YIFY** (offline) | 10.255 filmes (1908–2019) | Índice local de 2,8 MB; seeds consultados ao vivo nos trackers |

Títulos vindos do TPB e do EZTV não têm capa, então o app busca pôster, nota e
sinopse no **TMDB** pelo nome já limpo do release (`Dune.Part.Two.2024.2160p...`
vira `Dune Part Two`).

> **Indexador bloqueado?** Vários provedores brasileiros bloqueiam TPB e EZTV por
> DNS. Nesse caso a aba mostra exatamente quais fontes não responderam e sugere
> trocar o DNS (1.1.1.1 / 8.8.8.8) ou usar VPN. O **download em si não passa pelo
> indexador**: colar um magnet link continua funcionando normalmente.

### Legendas

O botão **💬 Legendas** aparece no player assim que um torrent começa a tocar. Ele reúne:

1. **Legendas de dentro do torrent** (`.srt`, `.ass`, `.sub`) — a engine já as baixa junto
   com o vídeo, com prioridade máxima. Funciona sem nenhuma configuração.
2. **OpenSubtitles**, casando pelo **IMDb ID** que vem do TMDB. Sem chave de API o app usa
   o endpoint legado (gratuito); com `OPENSUBTITLES_API_KEY` configurada, usa a API v1,
   que tem cota maior e resultados melhores.

Tudo é convertido para **WebVTT** no servidor (SRT e ASS/SSA suportados, com detecção de
UTF-8 / CP1252 para não quebrar acento), a propaganda que o OpenSubtitles injeta no
primeiro bloco é removida, e o resultado fica em cache por 30 dias. A legenda escolhida
também é passada para o **MPV** via `--sub-file`.

### Acervo YIFY offline

O índice em `data/catalogs/yify/` vem do repositório [makkoncept/movie_torrents](https://github.com/makkoncept/movie_torrents)
(arquivado). Os 381 MB de arquivos `.torrent` do repositório **não são necessários**: o
infohash está embutido na URL de download de cada versão, e o app monta o magnet com
trackers públicos atuais. Como o acervo é de 2019 e não guarda contagem de peers, os
**seeds são consultados ao vivo** por scrape UDP nos trackers (BEP 15) — um único pacote
resolve até 74 torrents. Busca em português funciona: o TMDB traduz o título para o
original em inglês antes de procurar no índice.

### Variáveis de ambiente

| Variável | Padrão | Para que serve |
| :--- | :--- | :--- |
| `IPTV_PORT` | `8080` | Porta do servidor web |
| `IPTV_TORRENT_DIR` | `data/torrents` | Onde os downloads são gravados (aponte para um HD maior) |
| `IPTV_TORRENT_PORT` | `6881` | Porta de escuta do BitTorrent |
| `IPTV_TORRENT_UPLOAD_KB` | `512` | Limite de upload em KB/s (`0` = ilimitado) |
| `IPTV_TORRENT_IDLE` | `1800` | Segundos sem uso até o torrent ser pausado |
| `IPTV_TORRENT_INDEXER_URL` | `http://localhost:7006` | Indexador brasileiro auto-hospedado |
| `IPTV_YIFY_CATALOG_DIR` | `data/catalogs/yify` | Índice do acervo YIFY offline |
| `OPENSUBTITLES_API_KEY` | *(vazio)* | Chave opcional da API v1 do OpenSubtitles |
| `IPTV_SUBTITLE_LANGS` | `pt-BR,pt,en` | Idiomas de legenda, na ordem de preferência |
| `IPTV_SCAN_WORKERS` | `24` | Threads na varredura de canais |

---

## 🌐 Resiliência de rede (DNS)

O servidor instala um **cache de DNS em processo** no boot. Isso existe por um motivo
concreto: o acervo tem dezenas de milhares de streams e a varredura roda com muitas
threads — sem cache, o proxy DNS do WSL2 (um NAT em modo usuário do Windows) recebe uma
rajada de consultas UDP, começa a descartar pacotes, e o resolvedor do sistema passa a
levar ~20s por nome. Isso degrada a máquina inteira, não só o app (`git clone`, `apt`...).

O módulo `core/net/dnscache.py` resolve em três camadas:

1. **Cache** com TTL (300s para sucesso, 30s para falha) — 22 mil checagens viram algumas
   centenas de consultas reais.
2. **Fallback para DNS público** (1.1.1.1 / 8.8.8.8 / 9.9.9.9) por consulta UDP direta,
   quando o resolvedor do sistema falha.
3. **Disjuntor**: após 3 falhas ou respostas acima de 2s, passa a consultar o DNS público
   primeiro por 2 minutos — o que derruba a resolução de ~10s para milissegundos.

Falha de DNS também **não conta mais como canal offline**: o health check devolve status
`unknown` e o scheduler descarta a amostra, para que uma oscilação da sua rede não derrube
o tier de um canal bom no acervo.

---

## ⚖️ Aviso Legal / Disclaimer

Este projeto é um reprodutor de mídia e agregador de links de código aberto destinado apenas para fins educacionais e de uso pessoal. 

- O projeto **não hospeda, distribui ou transmite nenhum conteúdo audiovisual**.
- Todas as transmissões e listas são obtidas de fontes públicas disponibilizadas abertamente na internet pelos próprios canais e provedores (como canais abertos, Pluto TV e projetos comunitários como *iptv-org*).
- Os desenvolvedores não se responsabilizam pelo conteúdo de fluxos de terceiros.
- O player torrent é uma **ferramenta de transporte P2P**: ele não indexa nem hospeda conteúdo, apenas reproduz o que o usuário informa por magnet link ou escolhe em indexadores públicos. Verifique a legislação local e use somente com material que você tenha direito de acessar.

---

## 📄 Licença

Distribuído sob a licença **MIT**. Consulte [`LICENSE`](LICENSE) para mais informações.

---

<div align="center">
Desenvolvido com ☕ e Python por <a href="https://github.com/s1d40">s1d40</a>.
</div>
