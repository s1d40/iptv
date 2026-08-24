#!/usr/bin/env bash
#
# IPTV Stream Hub - Setup & Installation Script
#

set -e

GREEN="\033[1;32m"
BLUE="\033[1;34m"
CYAN="\033[1;36m"
YELLOW="\033[1;33m"
BOLD="\033[1m"
RESET="\033[0m"

echo -e "${BLUE}=====================================================${RESET}"
echo -e "  📺 ${CYAN}${BOLD}Instalador do IPTV Stream Hub${RESET}"
echo -e "${BLUE}=====================================================${RESET}"

PROJECT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" >/dev/null 2>&1 && pwd )"
BIN_DIR="$HOME/.local/bin"

# 1. Permissões de Execução
echo -e "\n${BLUE}1.${RESET} Configurando permissões de execução..."
chmod +x "$PROJECT_DIR/bin/iptv" "$PROJECT_DIR/play_iptv.py" "$PROJECT_DIR/server.py"

# 2. Criar diretórios necessários
echo -e "${BLUE}2.${RESET} Criando pastas de dados e logs..."
mkdir -p "$PROJECT_DIR/data/cache" "$PROJECT_DIR/logs" "$BIN_DIR"

# 3. Criar symlink em ~/.local/bin/iptv
echo -e "${BLUE}3.${RESET} Vinculando comando ${CYAN}iptv${RESET} em ${BIN_DIR}..."
ln -sf "$PROJECT_DIR/bin/iptv" "$BIN_DIR/iptv"

# 4. Verificar PATH
if [[ ":$PATH:" != *":$BIN_DIR:"* ]]; then
    echo -e "${YELLOW}⚠️  Aviso: $BIN_DIR não está no seu PATH.${RESET}"
    echo -e "   Adicione a linha abaixo ao seu ~/.bashrc ou ~/.zshrc:"
    echo -e "   ${CYAN}export PATH=\"\$HOME/.local/bin:\$PATH\"${RESET}"
fi

# 5. Verificar dependências opcionais
echo -e "\n${BLUE}4.${RESET} Verificando dependências do sistema..."
if command -v python3 >/dev/null 2>&1; then
    PY_VER=$(python3 --version)
    echo -e "  ${GREEN}✓${RESET} Python: $PY_VER"
else
    echo -e "  ${YELLOW}✗ Python3 não encontrado! Por favor, instale o python3.${RESET}"
fi

if command -v mpv >/dev/null 2>&1; then
    MPV_VER=$(mpv --version | head -n 1)
    echo -e "  ${GREEN}✓${RESET} MPV: $MPV_VER"
else
    echo -e "  ${YELLOW}ℹ️  MPV não encontrado. Para reprodução nativa acelerada, instale via:${RESET}"
    echo -e "     ${CYAN}sudo apt install mpv${RESET}"
fi

echo -e "\n${GREEN}=====================================================${RESET}"
echo -e "  🎉 ${BOLD}Instalação concluída com sucesso!${RESET}"
echo -e "${GREEN}=====================================================${RESET}"
echo -e "\nAgora você pode usar o comando ${CYAN}iptv${RESET} no seu terminal:"
echo -e "  • ${YELLOW}iptv start${RESET}    - Iniciar o servidor Web"
echo -e "  • ${YELLOW}iptv open${RESET}     - Abrir no navegador (http://localhost:8080)"
echo -e "  • ${YELLOW}iptv cli${RESET}      - Abrir Player interativo de Terminal com MPV"
echo -e "  • ${YELLOW}iptv status${RESET}   - Ver status do servidor"
echo -e "  • ${YELLOW}iptv help${RESET}     - Ver todos os comandos"
echo ""
