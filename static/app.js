/**
 * IPTV Stream Hub - Client Application Logic
 */

// Estado Global
const state = {
  playlists: [],
  currentPlaylistId: 'ramys_br3',
  channels: [],
  filteredChannels: [],
  activeChannel: null,
  favorites: [],
  activeCategory: 'all',
  searchQuery: '',
  isFavoritesMode: false,
  viewMode: 'grid', // 'grid' | 'list'
  layoutMode: localStorage.getItem('iptv_layout') || 'split', // 'split' | 'top'
  hls: null,
  isUsingProxy: false
};

// Elementos DOM
const elements = {
  video: document.getElementById('videoPlayer'),
  statusOverlay: document.getElementById('playerStatusOverlay'),
  statusMessage: document.getElementById('playerStatusMessage'),
  fallbackActions: document.getElementById('playerFallbackActions'),
  tryProxyBtn: document.getElementById('tryProxyBtn'),
  openMpvFallbackBtn: document.getElementById('openMpvFallbackBtn'),
  
  currentChannelName: document.getElementById('currentChannelName'),
  currentChannelLogo: document.getElementById('currentChannelLogo'),
  currentChannelPlaceholder: document.getElementById('currentChannelPlaceholder'),
  currentChannelCategory: document.getElementById('currentChannelCategory'),
  streamUrlText: document.getElementById('streamUrlText'),
  liveBadge: document.getElementById('liveBadge'),
  qualityBadge: document.getElementById('qualityBadge'),
  
  favCurrentBtn: document.getElementById('favCurrentBtn'),
  playMpvCurrentBtn: document.getElementById('playMpvCurrentBtn'),
  copyStreamUrlBtn: document.getElementById('copyStreamUrlBtn'),
  reloadStreamBtn: document.getElementById('reloadStreamBtn'),
  
  searchInput: document.getElementById('searchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  playlistNav: document.getElementById('playlistNav'),
  refreshPlaylistBtn: document.getElementById('refreshPlaylistBtn'),
  
  currentPlaylistTitle: document.getElementById('currentPlaylistTitle'),
  channelsCountBadge: document.getElementById('channelsCountBadge'),
  categoryPills: document.getElementById('categoryPills'),
  channelsScrollContainer: document.getElementById('channelsScrollContainer'),
  channelsGrid: document.getElementById('channelsGrid'),
  
  viewFavoritesBtn: document.getElementById('viewFavoritesBtn'),
  favoritesCount: document.getElementById('favoritesCount'),
  
  gridModeBtn: document.getElementById('gridModeBtn'),
  listModeBtn: document.getElementById('listModeBtn'),
  layoutSplitBtn: document.getElementById('layoutSplitBtn'),
  layoutTopBtn: document.getElementById('layoutTopBtn'),
  
  addPlaylistBtn: document.getElementById('addPlaylistBtn'),
  addModal: document.getElementById('addModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  cancelModalBtn: document.getElementById('cancelModalBtn'),
  addPlaylistForm: document.getElementById('addPlaylistForm'),
  
  toast: document.getElementById('toastNotification')
};

// Inicialização
document.addEventListener('DOMContentLoaded', async () => {
  applyLayoutMode(state.layoutMode);
  initEventListeners();
  await loadFavorites();
  await loadPlaylists();
  await selectPlaylist('ramys_br3');
});

// Aplicar Modo de Layout (Split vs Top)
function applyLayoutMode(mode) {
  state.layoutMode = mode;
  localStorage.setItem('iptv_layout', mode);
  document.body.className = mode === 'top' ? 'layout-top' : 'layout-split';

  if (elements.layoutSplitBtn && elements.layoutTopBtn) {
    if (mode === 'top') {
      elements.layoutTopBtn.classList.add('active');
      elements.layoutSplitBtn.classList.remove('active');
    } else {
      elements.layoutSplitBtn.classList.add('active');
      elements.layoutTopBtn.classList.remove('active');
    }
  }
}

// Registrar Event Listeners
function initEventListeners() {
  // Alternador de Layout
  if (elements.layoutSplitBtn) {
    elements.layoutSplitBtn.addEventListener('click', () => applyLayoutMode('split'));
  }
  if (elements.layoutTopBtn) {
    elements.layoutTopBtn.addEventListener('click', () => applyLayoutMode('top'));
  }

  // Busca
  elements.searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim().toLowerCase();
    elements.clearSearchBtn.style.display = state.searchQuery ? 'block' : 'none';
    applyFilters();
  });

  elements.clearSearchBtn.addEventListener('click', () => {
    elements.searchInput.value = '';
    state.searchQuery = '';
    elements.clearSearchBtn.style.display = 'none';
    applyFilters();
    elements.searchInput.focus();
  });

  // Atalhos de Teclado
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== elements.searchInput) {
      e.preventDefault();
      elements.searchInput.focus();
    } else if (e.key === 'Escape' && document.activeElement === elements.searchInput) {
      elements.clearSearchBtn.click();
    }
  });

  // Ações do Canal Atual
  elements.favCurrentBtn.addEventListener('click', () => {
    if (state.activeChannel) toggleFavorite(state.activeChannel);
  });

  elements.playMpvCurrentBtn.addEventListener('click', () => {
    if (state.activeChannel) launchMpv(state.activeChannel);
  });

  elements.openMpvFallbackBtn.addEventListener('click', () => {
    if (state.activeChannel) launchMpv(state.activeChannel);
  });

  elements.tryProxyBtn.addEventListener('click', () => {
    if (state.activeChannel) playChannel(state.activeChannel, true);
  });

  elements.copyStreamUrlBtn.addEventListener('click', () => {
    if (state.activeChannel) {
      navigator.clipboard.writeText(state.activeChannel.url);
      showToast('📋 Link do stream copiado!');
    }
  });

  elements.reloadStreamBtn.addEventListener('click', () => {
    if (state.activeChannel) playChannel(state.activeChannel, state.isUsingProxy);
  });

  // Botões de Visualização
  elements.gridModeBtn.addEventListener('click', () => {
    state.viewMode = 'grid';
    elements.gridModeBtn.classList.add('active');
    elements.listModeBtn.classList.remove('active');
    elements.channelsGrid.className = 'channels-grid grid-mode';
  });

  elements.listModeBtn.addEventListener('click', () => {
    state.viewMode = 'list';
    elements.listModeBtn.classList.add('active');
    elements.gridModeBtn.classList.remove('active');
    elements.channelsGrid.className = 'channels-grid list-mode';
  });

  // Favoritos
  elements.viewFavoritesBtn.addEventListener('click', () => {
    state.isFavoritesMode = !state.isFavoritesMode;
    if (state.isFavoritesMode) {
      elements.viewFavoritesBtn.classList.add('primary');
      showFavoritesList();
    } else {
      elements.viewFavoritesBtn.classList.remove('primary');
      selectPlaylist(state.currentPlaylistId);
    }
  });

  // Atualizar Lista Atual
  elements.refreshPlaylistBtn.addEventListener('click', () => {
    selectPlaylist(state.currentPlaylistId, true);
  });

  // Modal de Adição
  elements.addPlaylistBtn.addEventListener('click', () => {
    elements.addModal.style.display = 'flex';
  });

  elements.closeModalBtn.addEventListener('click', () => {
    elements.addModal.style.display = 'none';
  });

  elements.cancelModalBtn.addEventListener('click', () => {
    elements.addModal.style.display = 'none';
  });

  elements.addPlaylistForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('customName').value.trim();
    const url = document.getElementById('customUrl').value.trim();
    const icon = document.getElementById('customIcon').value.trim() || '📺';

    try {
      const res = await fetch('/api/playlists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, url, icon })
      });
      const data = await res.json();
      if (data.status === 'ok') {
        showToast('✅ Playlist adicionada com sucesso!');
        elements.addModal.style.display = 'none';
        elements.addPlaylistForm.reset();
        await loadPlaylists();
        await selectPlaylist(data.playlist.id);
      }
    } catch (err) {
      showToast('❌ Erro ao adicionar playlist: ' + err.message);
    }
  });
}

// Carregar Playlists
async function loadPlaylists() {
  try {
    const res = await fetch('/api/playlists');
    const data = await res.json();
    state.playlists = data;
    renderSidebarNav();
  } catch (err) {
    showToast('❌ Erro ao carregar playlists.');
  }
}

// Renderizar Menu Lateral
function renderSidebarNav() {
  elements.playlistNav.innerHTML = '';
  state.playlists.forEach((pl) => {
    const item = document.createElement('div');
    item.className = `playlist-nav-item ${pl.id === state.currentPlaylistId && !state.isFavoritesMode ? 'active' : ''}`;
    item.innerHTML = `
      <div class="playlist-nav-item-left">
        <span class="icon">${pl.icon}</span>
        <span>${pl.name}</span>
      </div>
      ${pl.id.startsWith('custom_') ? `<button class="mini-del-btn" data-id="${pl.id}" title="Excluir playlist">&times;</button>` : ''}
    `;

    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('mini-del-btn')) {
        e.stopPropagation();
        deleteCustomPlaylist(pl.id);
        return;
      }
      state.isFavoritesMode = false;
      elements.viewFavoritesBtn.classList.remove('primary');
      selectPlaylist(pl.id);
    });

    elements.playlistNav.appendChild(item);
  });
}

// Excluir Playlist Customizada
async function deleteCustomPlaylist(id) {
  if (!confirm('Deseja remover esta playlist?')) return;
  try {
    await fetch(`/api/playlists?id=${id}`, { method: 'DELETE' });
    showToast('🗑️ Playlist removida.');
    await loadPlaylists();
    if (state.currentPlaylistId === id) selectPlaylist('ramys_br3');
  } catch (err) {
    showToast('❌ Erro ao remover playlist.');
  }
}

// Selecionar Playlist e Buscar Canais
async function selectPlaylist(playlistId, forceRefresh = false) {
  state.currentPlaylistId = playlistId;
  state.activeCategory = 'all';
  state.searchQuery = '';
  elements.searchInput.value = '';
  elements.clearSearchBtn.style.display = 'none';

  renderSidebarNav();

  const playlist = state.playlists.find(p => p.id === playlistId) || state.playlists[0];
  elements.currentPlaylistTitle.textContent = playlist ? playlist.name : 'Canais & Filmes';
  elements.channelsGrid.innerHTML = '<div class="spinner" style="margin: 40px auto; grid-column: 1 / -1;"></div>';

  try {
    const res = await fetch(`/api/playlist?id=${playlistId}${forceRefresh ? '&refresh=1' : ''}`);
    const data = await res.json();
    if (data.status === 'ok') {
      state.channels = data.channels || [];
      buildCategoryPills();
      applyFilters();

      // Tocar primeiro canal se não houver stream ativo
      if (!state.activeChannel && state.channels.length > 0) {
        playChannel(state.channels[0]);
      }
    } else {
      showToast('❌ ' + data.message);
      elements.channelsGrid.innerHTML = `<p style="color: var(--text-dim); text-align: center; padding: 30px; grid-column: 1 / -1;">Erro ao carregar lista: ${data.message}</p>`;
    }
  } catch (err) {
    showToast('❌ Falha na conexão com o servidor.');
  }
}

// Construir Filtros de Categoria (Pills)
function buildCategoryPills() {
  const categories = new Set();
  state.channels.forEach(ch => {
    if (ch.category) categories.add(ch.category);
  });

  const sortedCats = Array.from(categories).sort();
  elements.categoryPills.innerHTML = '';

  const allBtn = document.createElement('button');
  allBtn.className = `pill-btn ${state.activeCategory === 'all' ? 'active' : ''}`;
  allBtn.textContent = `Todos (${state.channels.length})`;
  allBtn.addEventListener('click', () => {
    state.activeCategory = 'all';
    updatePillsActiveState();
    applyFilters();
  });
  elements.categoryPills.appendChild(allBtn);

  sortedCats.forEach(cat => {
    const count = state.channels.filter(c => c.category === cat).length;
    const btn = document.createElement('button');
    btn.className = `pill-btn ${state.activeCategory === cat ? 'active' : ''}`;
    btn.textContent = `${cat} (${count})`;
    btn.addEventListener('click', () => {
      state.activeCategory = cat;
      updatePillsActiveState();
      applyFilters();
    });
    elements.categoryPills.appendChild(btn);
  });
}

function updatePillsActiveState() {
  const buttons = elements.categoryPills.querySelectorAll('.pill-btn');
  buttons.forEach(btn => {
    if ((state.activeCategory === 'all' && btn.textContent.startsWith('Todos')) ||
        btn.textContent.startsWith(state.activeCategory + ' (')) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
}

// Aplicar Filtros (Busca + Categoria)
function applyFilters() {
  let list = state.isFavoritesMode ? state.favorites : state.channels;

  if (state.activeCategory !== 'all') {
    list = list.filter(c => c.category === state.activeCategory);
  }

  if (state.searchQuery) {
    list = list.filter(c =>
      c.name.toLowerCase().includes(state.searchQuery) ||
      (c.category && c.category.toLowerCase().includes(state.searchQuery))
    );
  }

  state.filteredChannels = list;
  elements.channelsCountBadge.textContent = `${list.length} ${list.length === 1 ? 'título' : 'títulos'}`;
  renderChannelsGrid();
}

// Renderizar Grade de Canais
function renderChannelsGrid() {
  elements.channelsGrid.innerHTML = '';

  if (state.filteredChannels.length === 0) {
    elements.channelsGrid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px; color: var(--text-dim);">
        <div style="font-size: 3rem; margin-bottom: 12px;">🔍</div>
        <h3>Nenhum título encontrado</h3>
        <p style="font-size: 0.9rem; margin-top: 6px;">Tente ajustar a busca ou escolher outra categoria.</p>
      </div>
    `;
    return;
  }

  const fragment = document.createDocumentFragment();

  state.filteredChannels.forEach(channel => {
    const card = document.createElement('div');
    const isFav = isChannelFavorite(channel);
    const isActive = state.activeChannel && state.activeChannel.url === channel.url;

    card.className = `channel-card ${isActive ? 'active' : ''}`;
    card.innerHTML = `
      <div class="channel-card-top">
        <div class="channel-card-logo-box">
          ${channel.logo ? `<img src="${channel.logo}" alt="${channel.name}" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';">` : ''}
          <span style="font-size: 1.4rem; ${channel.logo ? 'display:none;' : ''}">📺</span>
        </div>
        <button class="channel-card-fav-btn ${isFav ? 'is-fav' : ''}" title="${isFav ? 'Remover dos favoritos' : 'Favoritar'}">
          ${isFav ? '⭐' : '☆'}
        </button>
      </div>
      <div class="channel-card-info">
        <div class="channel-card-name" title="${channel.name}">${channel.name}</div>
        <div class="channel-card-meta">
          <span class="channel-card-cat">${channel.category || 'Geral'}</span>
          ${channel.resolution ? `<span class="channel-card-res">${channel.resolution}</span>` : ''}
        </div>
      </div>
      <div class="channel-card-quick-mpv">
        <button class="btn-card-mpv" title="Abrir no MPV (WSLg)">
          <span>🚀 MPV</span>
        </button>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('.channel-card-fav-btn')) {
        e.stopPropagation();
        toggleFavorite(channel);
        return;
      }
      if (e.target.closest('.btn-card-mpv')) {
        e.stopPropagation();
        launchMpv(channel);
        return;
      }
      playChannel(channel);
    });

    fragment.appendChild(card);
  });

  elements.channelsGrid.appendChild(fragment);
}

// Reproduzir Canal no Player HLS
function playChannel(channel, forceProxy = false) {
  state.activeChannel = channel;
  state.isUsingProxy = forceProxy;

  elements.currentChannelName.textContent = channel.name;
  elements.currentChannelCategory.textContent = channel.category || 'Geral';
  elements.streamUrlText.textContent = channel.url;
  elements.liveBadge.style.display = 'flex';
  
  if (channel.resolution) {
    elements.qualityBadge.textContent = channel.resolution;
    elements.qualityBadge.style.display = 'inline-block';
  } else {
    elements.qualityBadge.style.display = 'none';
  }

  if (channel.logo) {
    elements.currentChannelLogo.src = channel.logo;
    elements.currentChannelLogo.style.display = 'block';
    elements.currentChannelPlaceholder.style.display = 'none';
    elements.currentChannelLogo.onerror = () => {
      elements.currentChannelLogo.style.display = 'none';
      elements.currentChannelPlaceholder.style.display = 'block';
    };
  } else {
    elements.currentChannelLogo.style.display = 'none';
    elements.currentChannelPlaceholder.style.display = 'block';
  }

  const isFav = isChannelFavorite(channel);
  elements.favCurrentBtn.querySelector('.icon').textContent = isFav ? '⭐' : '☆';
  elements.favCurrentBtn.querySelector('span:last-child').textContent = isFav ? 'Favoritado' : 'Favoritar';

  if (state.hls) {
    state.hls.destroy();
    state.hls = null;
  }

  const streamUrl = forceProxy
    ? `/api/proxy?url=${encodeURIComponent(channel.url)}`
    : channel.url;

  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = forceProxy ? 'Tentando via Proxy CORS...' : 'Carregando transmissão...';
  elements.fallbackActions.style.display = 'none';

  if (Hls.isSupported()) {
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 90
    });
    state.hls = hls;

    hls.loadSource(streamUrl);
    hls.attachMedia(elements.video);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      elements.statusOverlay.style.display = 'none';
      elements.video.play().catch(e => console.log('Autoplay:', e));
    });

    hls.on(Hls.Events.ERROR, (event, data) => {
      console.warn('HLS Error:', data);
      if (data.fatal) {
        if (!forceProxy) {
          console.log('Tentando reconexão via proxy CORS...');
          playChannel(channel, true);
        } else {
          elements.statusOverlay.style.display = 'flex';
          elements.statusMessage.textContent = '⚠️ Stream offline ou codec incompatível no navegador.';
          elements.fallbackActions.style.display = 'flex';
        }
      }
    });
  } else if (elements.video.canPlayType('application/vnd.apple.mpegurl')) {
    elements.video.src = streamUrl;
    elements.video.addEventListener('loadedmetadata', () => {
      elements.statusOverlay.style.display = 'none';
      elements.video.play();
    });
  }

  // Destacar card ativo na lista
  const cards = elements.channelsGrid.querySelectorAll('.channel-card');
  cards.forEach(c => {
    if (c.querySelector('.channel-card-name') && c.querySelector('.channel-card-name').textContent === channel.name) {
      c.classList.add('active');
    } else {
      c.classList.remove('active');
    }
  });
}

// Disparar Execução no MPV Local (WSLg)
async function launchMpv(channel) {
  showToast(`🚀 Abrindo "${channel.name}" no MPV (WSLg)...`);
  try {
    const res = await fetch('/api/play-mpv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: channel.url, name: channel.name })
    });
    const data = await res.json();
    if (data.status === 'ok') {
      showToast(`🎬 MPV aberto para ${channel.name}!`);
    } else {
      showToast(`❌ Erro MPV: ${data.error}`);
    }
  } catch (err) {
    showToast(`❌ Falha ao acionar MPV.`);
  }
}

// Favoritos
async function loadFavorites() {
  try {
    const res = await fetch('/api/favorites');
    state.favorites = await res.json();
    updateFavoritesBadge();
  } catch (err) {
    state.favorites = JSON.parse(localStorage.getItem('iptv_favorites') || '[]');
    updateFavoritesBadge();
  }
}

async function saveFavorites() {
  updateFavoritesBadge();
  localStorage.setItem('iptv_favorites', JSON.stringify(state.favorites));
  try {
    await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ favorites: state.favorites })
    });
  } catch (e) {}
}

function isChannelFavorite(channel) {
  return state.favorites.some(f => f.url === channel.url || (f.name === channel.name && f.category === channel.category));
}

function toggleFavorite(channel) {
  const index = state.favorites.findIndex(f => f.url === channel.url || f.name === channel.name);
  if (index >= 0) {
    state.favorites.splice(index, 1);
    showToast(`⭐ "${channel.name}" removido dos favoritos.`);
  } else {
    state.favorites.push(channel);
    showToast(`⭐ "${channel.name}" adicionado aos favoritos!`);
  }
  saveFavorites();
  applyFilters();

  if (state.activeChannel && state.activeChannel.url === channel.url) {
    const isFav = isChannelFavorite(channel);
    elements.favCurrentBtn.querySelector('.icon').textContent = isFav ? '⭐' : '☆';
    elements.favCurrentBtn.querySelector('span:last-child').textContent = isFav ? 'Favoritado' : 'Favoritar';
  }
}

function updateFavoritesBadge() {
  elements.favoritesCount.textContent = state.favorites.length;
}

function showFavoritesList() {
  elements.currentPlaylistTitle.textContent = 'Meus Favoritos';
  state.activeCategory = 'all';
  buildCategoryPills();
  applyFilters();
}

// Toast de Notificação
let toastTimeout = null;
function showToast(msg) {
  elements.toast.textContent = msg;
  elements.toast.style.display = 'block';
  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    elements.toast.style.display = 'none';
  }, 3200);
}
