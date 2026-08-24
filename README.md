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

---

## 📁 Estrutura do Projeto

```
iptv/
├── bin/
│   └── iptv                # Utilitário CLI de gerenciamento
├── data/                   # Armazenamento de cache, favoritos e listas customizadas
│   └── cache/              # Cache local de arquivos M3U baixados
├── logs/                   # Logs de execução do servidor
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

## ⚖️ Aviso Legal / Disclaimer

Este projeto é um reprodutor de mídia e agregador de links de código aberto destinado apenas para fins educacionais e de uso pessoal. 

- O projeto **não hospeda, distribui ou transmite nenhum conteúdo audiovisual**.
- Todas as transmissões e listas são obtidas de fontes públicas disponibilizadas abertamente na internet pelos próprios canais e provedores (como canais abertos, Pluto TV e projetos comunitários como *iptv-org*).
- Os desenvolvedores não se responsabilizam pelo conteúdo de fluxos de terceiros.

---

## 📄 Licença

Distribuído sob a licença **MIT**. Consulte [`LICENSE`](LICENSE) para mais informações.

---

<div align="center">
Desenvolvido com ☕ e Python por <a href="https://github.com/s1d40">s1d40</a>.
</div>
