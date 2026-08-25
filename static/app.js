/**
 * IPTV Stream Hub - Client Application Logic
 * Suporte a Multi-Engine Player, Health Check Concorrente, Busca Inteligente e Filtros Avançados.
 */

// Estado Global da Aplicação
const state = {
  mode: 'nossa_tv', // 'nossa_tv' | 'playlist' | 'favorites'
  activeTier: 'stable', // 'stable' | 'intermittent' | 'dormant' | 'all'
  tvCatalog: null,
  tvStatus: null,
  isTvSyncing: false,
  tvSyncInterval: null,

  playlists: [],
  currentPlaylistId: 'manotv',
  channels: [],
  filteredChannels: [],
  activeChannel: null,
  favorites: [],
  
  // Filtros & Busca
  activeCategory: 'all',
  activeQuality: 'all',
  sortBy: 'default', // 'default' | 'speed' | 'quality' | 'name_asc' | 'name_desc'
  searchQuery: '',
  hideOffline: true,
  isFavoritesMode: false,
  viewMode: 'grid', // 'grid' | 'list'
  layoutMode: localStorage.getItem('iptv_layout') || 'split', // 'split' | 'top'
  
  // Health Check Cache & Scan
  healthMap: {}, // url -> { status, latency_ms, last_checked }
  scanInterval: null,
  isScanning: false,

  // Renderização Progressiva (Batch Loading)
  renderedCount: 0,
  batchSize: 50,
  
  // Motores de Reprodução & Buffering
  selectedEngine: 'auto', // 'auto' | 'hls' | 'mpegts' | 'transcode' | 'native'
  activeEngineName: 'auto',
  selectedBuffer: localStorage.getItem('iptv_buffer') || 'high', // 'low' | 'balanced' | 'high' | 'max'
  hlsInstance: null,
  mpegtsPlayer: null,
  activeTranscodeSession: null,
  audioCheckTimeout: null,
  
  // Proporção de Tela
  aspectRatioIndex: 0,
  aspectRatios: [
    { label: '16:9', class: 'ratio-16-9' },
    { label: 'Ajustar', class: 'ratio-contain' },
    { label: 'Preencher', class: 'ratio-cover' },
    { label: '4:3', class: 'ratio-4-3' }
  ]
};

// =========================================================================
// PERFIS DE BUFFERING INTELIGENTE (ANTI-TRAVAMENTO)
// =========================================================================
const BUFFER_PROFILES = {
  low: {
    label: '⚡ Baixa Latência (5s)',
    hls: {
      maxBufferLength: 15,
      maxMaxBufferLength: 30,
      maxBufferSize: 60 * 1000 * 1000,
      liveSyncDurationCount: 2,
      liveMaxLatencyDurationCount: 6,
      lowLatencyMode: true,
      maxBufferHole: 0.5
    },
    mpegts: {
      stashInitialSize: 256 * 1024,
      liveBufferLatencyMaxLatency: 6.0,
      liveBufferLatencyMinRemain: 2.0
    }
  },
  balanced: {
    label: '⚖️ Equilibrado (15s)',
    hls: {
      maxBufferLength: 45,
      maxMaxBufferLength: 90,
      maxBufferSize: 90 * 1000 * 1000,
      liveSyncDurationCount: 4,
      liveMaxLatencyDurationCount: 12,
      lowLatencyMode: false,
      maxBufferHole: 0.8
    },
    mpegts: {
      stashInitialSize: 512 * 1024,
      liveBufferLatencyMaxLatency: 15.0,
      liveBufferLatencyMinRemain: 5.0
    }
  },
  high: {
    label: '🛡️ Anti-Travamento (30s)',
    hls: {
      maxBufferLength: 90,
      maxMaxBufferLength: 180,
      maxBufferSize: 150 * 1000 * 1000,
      liveSyncDurationCount: 7,
      liveMaxLatencyDurationCount: 22,
      lowLatencyMode: false,
      maxBufferHole: 1.0
    },
    mpegts: {
      stashInitialSize: 1024 * 1024,
      liveBufferLatencyMaxLatency: 30.0,
      liveBufferLatencyMinRemain: 10.0
    }
  },
  max: {
    label: '🍿 Máximo VOD (60s)',
    hls: {
      maxBufferLength: 150,
      maxMaxBufferLength: 300,
      maxBufferSize: 250 * 1000 * 1000,
      liveSyncDurationCount: 10,
      liveMaxLatencyDurationCount: 35,
      lowLatencyMode: false,
      maxBufferHole: 1.5
    },
    mpegts: {
      stashInitialSize: 2048 * 1024,
      liveBufferLatencyMaxLatency: 60.0,
      liveBufferLatencyMinRemain: 15.0
    }
  }
};

// Elementos do DOM
const elements = {
  // Brand & Header
  brandHomeBtn: document.getElementById('brandHomeBtn'),
  viewNossaTvBtn: document.getElementById('viewNossaTvBtn'),
  sidebarNossaTvItem: document.getElementById('sidebarNossaTvItem'),
  sidebarTvOnlineCount: document.getElementById('sidebarTvOnlineCount'),

  // Scheduler Banner & Acervo Pills
  tvSchedulerBanner: document.getElementById('tvSchedulerBanner'),
  bannerTitle: document.getElementById('bannerTitle'),
  tvOnlineBadge: document.getElementById('tvOnlineBadge'),
  tvSyncMetaText: document.getElementById('tvSyncMetaText'),
  acervoStatsStrip: document.getElementById('acervoStatsStrip'),
  acervoTotalPill: document.getElementById('acervoTotalPill'),
  acervoStablePill: document.getElementById('acervoStablePill'),
  acervoIntermittentPill: document.getElementById('acervoIntermittentPill'),
  acervoDormantPill: document.getElementById('acervoDormantPill'),
  triggerTvSyncBtn: document.getElementById('triggerTvSyncBtn'),
  syncBtnLabel: document.getElementById('syncBtnLabel'),

  // Tier Filter Row & Chips
  tierFilterRow: document.getElementById('tierFilterRow'),
  tierChips: document.getElementById('tierChips'),

  // Sincronização Progress Bar
  tvSyncProgressContainer: document.getElementById('tvSyncProgressContainer'),
  tvSyncStepText: document.getElementById('tvSyncStepText'),
  tvSyncStatsPill: document.getElementById('tvSyncStatsPill'),
  tvSyncPercent: document.getElementById('tvSyncPercent'),
  tvSyncProgressBarFill: document.getElementById('tvSyncProgressBarFill'),

  video: document.getElementById('videoPlayer'),
  videoWrapper: document.getElementById('videoWrapper'),
  emptyPlaceholder: document.getElementById('emptyPlayerPlaceholder'),
  audioVisualizer: document.getElementById('audioVisualizerOverlay'),
  
  statusOverlay: document.getElementById('playerStatusOverlay'),
  statusMessage: document.getElementById('playerStatusMessage'),
  fallbackActions: document.getElementById('playerFallbackActions'),
  tryTranscodeBtn: document.getElementById('tryTranscodeBtn'),
  tryProxyBtn: document.getElementById('tryProxyBtn'),
  openMpvFallbackBtn: document.getElementById('openMpvFallbackBtn'),
  
  currentChannelName: document.getElementById('currentChannelName'),
  currentChannelLogo: document.getElementById('currentChannelLogo'),
  currentChannelPlaceholder: document.getElementById('currentChannelPlaceholder'),
  currentChannelCategory: document.getElementById('currentChannelCategory'),
  streamUrlText: document.getElementById('streamUrlText'),
  liveBadge: document.getElementById('liveBadge'),
  qualityBadge: document.getElementById('qualityBadge'),
  engineBadge: document.getElementById('engineBadge'),
  bufferHealthBadge: document.getElementById('bufferHealthBadge'),
  channelHealthBadge: document.getElementById('channelHealthBadge'),
  
  playerEngineSelect: document.getElementById('playerEngineSelect'),
  playerBufferSelect: document.getElementById('playerBufferSelect'),
  aspectRatioBtn: document.getElementById('aspectRatioBtn'),
  aspectRatioLabel: document.getElementById('aspectRatioLabel'),
  pipBtn: document.getElementById('pipBtn'),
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
  visibleCountNumber: document.getElementById('visibleCountNumber'),
  categorySelect: document.getElementById('categorySelect'),
  categoryPills: document.getElementById('categoryPills'),
  qualityChips: document.getElementById('qualityChips'),
  sortSelect: document.getElementById('sortSelect'),
  
  hideOfflineToggle: document.getElementById('hideOfflineToggle'),
  healthStatsBadge: document.getElementById('healthStatsBadge'),
  onlineCountText: document.getElementById('onlineCountText'),
  offlineCountText: document.getElementById('offlineCountText'),
  startHealthScanBtn: document.getElementById('startHealthScanBtn'),
  
  healthScanProgressContainer: document.getElementById('healthScanProgressContainer'),
  scanProgressText: document.getElementById('scanProgressText'),
  scanProgressPercent: document.getElementById('scanProgressPercent'),
  scanProgressBarFill: document.getElementById('scanProgressBarFill'),
  scanStatsPill: document.getElementById('scanStatsPill'),
  
  channelsScrollContainer: document.getElementById('channelsScrollContainer'),
  channelsGrid: document.getElementById('channelsGrid'),
  loadingMoreSentinel: document.getElementById('loadingMoreSentinel'),
  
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

// =========================================================================
// UTILITÁRIOS: NORMALIZAÇÃO DE TEXTO E BUSCA INTELIGENTE
// =========================================================================

function normalizeText(str) {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

// =========================================================================
// NOSSA TV - CATÁLOGO INTELIGENTE E SINCRONIZAÇÃO AUTOMÁTICA (8 HORAS)
// =========================================================================

// =========================================================================
// NOSSA TV - CATÁLOGO INTELIGENTE E SINCRONIZAÇÃO AUTOMÁTICA (8 HORAS)
// =========================================================================

async function loadTvCatalog(autoPlayFirst = false, tier = null) {
  try {
    const selectedTier = tier || state.activeTier || 'stable';
    state.activeTier = selectedTier;

    const res = await fetch(`/api/tv/catalog?tier=${selectedTier}`);
    const data = await res.json();
    if (data.status === 'ok') {
      state.tvCatalog = data;
      const count = data.channels ? data.channels.length : 0;
      if (elements.sidebarTvOnlineCount) {
        elements.sidebarTvOnlineCount.textContent = `${count} canais ativos`;
      }
      if (elements.tvOnlineBadge) {
        elements.tvOnlineBadge.textContent = `${count} Ativos`;
      }

      // Atualizar contadores do Acervo Permanente
      const acervo = data.acervo_stats || {};
      if (elements.acervoTotalPill) {
        elements.acervoTotalPill.textContent = `📁 ${acervo.total_streams || 0} no Acervo`;
      }
      if (elements.acervoStablePill) {
        elements.acervoStablePill.textContent = `🟢 ${acervo.stable || 0} Estáveis`;
      }
      if (elements.acervoIntermittentPill) {
        elements.acervoIntermittentPill.textContent = `🟡 ${acervo.intermittent || 0} Intermitentes`;
      }
      if (elements.acervoDormantPill) {
        elements.acervoDormantPill.textContent = `🔴 ${acervo.dormant || 0} Inativos`;
      }

      if (state.mode === 'nossa_tv') {
        state.channels = data.channels || [];
        const tierNames = {
          stable: '🌟 Nossa TV (Estáveis 100%)',
          intermittent: '⚡ Nossa TV (Intermitentes)',
          dormant: '💤 Nossa TV (Inativos)',
          all: '🌐 Nossa TV (Acervo Completo)'
        };
        elements.currentPlaylistTitle.textContent = tierNames[selectedTier] || '🌟 Nossa TV';
        buildCategoryControls(data.categories);
        updateHealthStatsBadge();
        applyFilters();

        if (autoPlayFirst && !state.activeChannel && state.channels.length > 0) {
          playChannel(state.channels[0]);
        }
      }
    }
  } catch (err) {
    console.error('Erro ao carregar catálogo Nossa TV:', err);
  }
}

async function loadTvStatus() {
  try {
    const res = await fetch('/api/tv/status');
    const data = await res.json();
    if (data.status === 'ok') {
      state.tvStatus = data;
      updateTvSchedulerBanner(data);
    }
  } catch (err) {}
}

function updateTvSchedulerBanner(statusData) {
  if (!elements.tvSyncMetaText) return;

  const now = Math.floor(Date.now() / 1000);
  const lastSync = statusData.last_sync || 0;
  const nextSync = statusData.next_sync || (now + 28800);
  const isSyncing = statusData.is_syncing || false;

  // Atualiza pílulas do acervo se disponíveis
  const acervo = statusData.acervo || statusData.stats || {};
  if (elements.acervoTotalPill && (acervo.total_streams || acervo.total_candidates)) {
    elements.acervoTotalPill.textContent = `📁 ${acervo.total_streams || acervo.total_candidates || 0} no Acervo`;
  }
  if (elements.acervoStablePill && acervo.stable !== undefined) {
    elements.acervoStablePill.textContent = `🟢 ${acervo.stable} Estáveis`;
  }
  if (elements.acervoIntermittentPill && acervo.intermittent !== undefined) {
    elements.acervoIntermittentPill.textContent = `🟡 ${acervo.intermittent} Intermitentes`;
  }
  if (elements.acervoDormantPill && acervo.dormant !== undefined) {
    elements.acervoDormantPill.textContent = `🔴 ${acervo.dormant} Inativos`;
  }

  if (isSyncing) {
    elements.tvSyncMetaText.textContent = `⚡ Varredura em andamento: ${statusData.current_step || 'Testando streams...'}`;
    if (elements.triggerTvSyncBtn) {
      elements.triggerTvSyncBtn.classList.add('syncing');
      elements.triggerTvSyncBtn.disabled = true;
      if (elements.syncBtnLabel) elements.syncBtnLabel.textContent = 'Sincronizando...';
    }
    if (elements.tvSyncProgressContainer) {
      elements.tvSyncProgressContainer.style.display = 'block';
      elements.tvSyncPercent.textContent = `${statusData.progress || 0}%`;
      elements.tvSyncProgressBarFill.style.width = `${statusData.progress || 0}%`;
      elements.tvSyncStepText.textContent = statusData.current_step || 'Processando...';
      const online = statusData.stats?.verified_online || 0;
      const offline = statusData.stats?.filtered_offline || 0;
      elements.tvSyncStatsPill.textContent = `${online} 🟢 / ${offline} 🔴`;
    }
    if (!state.tvSyncInterval) {
      pollTvSyncProgress();
    }
  } else {
    if (elements.triggerTvSyncBtn) {
      elements.triggerTvSyncBtn.classList.remove('syncing');
      elements.triggerTvSyncBtn.disabled = false;
      if (elements.syncBtnLabel) elements.syncBtnLabel.textContent = 'Sincronizar Agora';
    }
    if (elements.tvSyncProgressContainer) {
      elements.tvSyncProgressContainer.style.display = 'none';
    }

    let lastSyncStr = 'Nunca';
    if (lastSync > 0) {
      const diffMin = Math.max(0, Math.floor((now - lastSync) / 60));
      if (diffMin < 1) lastSyncStr = 'agora há pouco';
      else if (diffMin < 60) lastSyncStr = `há ${diffMin} min`;
      else {
        const diffHours = Math.floor(diffMin / 60);
        lastSyncStr = `há ${diffHours}h ${diffMin % 60}m`;
      }
    }

    let nextSyncStr = 'em breve';
    if (nextSync > now) {
      const remainMin = Math.floor((nextSync - now) / 60);
      if (remainMin < 60) nextSyncStr = `em ${remainMin} min`;
      else {
        const remainHours = Math.floor(remainMin / 60);
        nextSyncStr = `em ${remainHours}h ${remainMin % 60}m`;
      }
    }

    elements.tvSyncMetaText.textContent = `Atualizado ${lastSyncStr} • Próxima varredura automática ${nextSyncStr}`;
  }
}

async function triggerTvSync() {
  if (state.isTvSyncing) return;
  state.isTvSyncing = true;
  showToast('🔄 Iniciando varredura no acervo e atualização de canais...');
  
  if (elements.triggerTvSyncBtn) {
    elements.triggerTvSyncBtn.classList.add('syncing');
    elements.triggerTvSyncBtn.disabled = true;
    if (elements.syncBtnLabel) elements.syncBtnLabel.textContent = 'Iniciando...';
  }

  try {
    const res = await fetch('/api/tv/sync', { method: 'POST' });
    const data = await res.json();
    if (data.status === 'ok' || data.status === 'busy') {
      pollTvSyncProgress();
    }
  } catch (err) {
    showToast('❌ Erro ao acionar sincronização: ' + err.message);
    state.isTvSyncing = false;
    if (elements.triggerTvSyncBtn) {
      elements.triggerTvSyncBtn.classList.remove('syncing');
      elements.triggerTvSyncBtn.disabled = false;
    }
  }
}

function pollTvSyncProgress() {
  if (state.tvSyncInterval) clearInterval(state.tvSyncInterval);
  
  state.tvSyncInterval = setInterval(async () => {
    try {
      const res = await fetch('/api/tv/status');
      const data = await res.json();
      if (data.status === 'ok') {
        updateTvSchedulerBanner(data);
        if (!data.is_syncing) {
          clearInterval(state.tvSyncInterval);
          state.tvSyncInterval = null;
          state.isTvSyncing = false;
          await loadTvCatalog(false, state.activeTier);
          showToast(`✅ Nossa TV atualizada com ${data.stats?.verified_online || data.stats?.stable || 0} canais 100% ativos!`);
        }
      }
    } catch (e) {
      clearInterval(state.tvSyncInterval);
      state.tvSyncInterval = null;
      state.isTvSyncing = false;
    }
  }, 1200);
}

function showNossaTv() {
  state.mode = 'nossa_tv';
  state.isFavoritesMode = false;
  state.activeCategory = 'all';
  state.activeQuality = 'all';
  state.searchQuery = '';
  elements.searchInput.value = '';
  elements.clearSearchBtn.style.display = 'none';

  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.add('active');
  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.add('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.remove('primary');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'flex';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'flex';

  const navItems = elements.playlistNav.querySelectorAll('.playlist-nav-item');
  navItems.forEach(item => item.classList.remove('active'));

  loadTvCatalog(false, state.activeTier || 'stable');
}

// Inicialização Principal
document.addEventListener('DOMContentLoaded', async () => {
  applyLayoutMode(state.layoutMode);
  if (elements.playerEngineSelect) {
    elements.playerEngineSelect.value = state.selectedEngine;
  }
  if (elements.playerBufferSelect) {
    elements.playerBufferSelect.value = state.selectedBuffer;
  }
  initEventListeners();
  startBufferMonitoring();
  await loadFavorites();
  await loadHealthCache();
  await loadPlaylists();
  await loadTvCatalog(true);
  await loadTvStatus();
  showNossaTv();
  setInterval(loadTvStatus, 30000);
});

// Layout (Split vs Top)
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
  // Navegação Principal Nossa TV
  if (elements.brandHomeBtn) {
    elements.brandHomeBtn.addEventListener('click', showNossaTv);
  }
  if (elements.viewNossaTvBtn) {
    elements.viewNossaTvBtn.addEventListener('click', showNossaTv);
  }
  if (elements.sidebarNossaTvItem) {
    elements.sidebarNossaTvItem.addEventListener('click', showNossaTv);
  }
  if (elements.triggerTvSyncBtn) {
    elements.triggerTvSyncBtn.addEventListener('click', triggerTvSync);
  }

  // Alternador de Layout
  if (elements.layoutSplitBtn) {
    elements.layoutSplitBtn.addEventListener('click', () => applyLayoutMode('split'));
  }
  if (elements.layoutTopBtn) {
    elements.layoutTopBtn.addEventListener('click', () => applyLayoutMode('top'));
  }

  // Seletor de Engine
  if (elements.playerEngineSelect) {
    elements.playerEngineSelect.addEventListener('change', (e) => {
      state.selectedEngine = e.target.value;
      localStorage.setItem('iptv_engine', state.selectedEngine);
      showToast(`⚙️ Modo de reprodução alterado para: ${e.target.options[e.target.selectedIndex].text}`);
      if (state.activeChannel) {
        playChannel(state.activeChannel);
      }
    });
  }

  // Seletor de Buffer (Anti-Travamento)
  if (elements.playerBufferSelect) {
    elements.playerBufferSelect.addEventListener('change', (e) => {
      state.selectedBuffer = e.target.value;
      localStorage.setItem('iptv_buffer', state.selectedBuffer);
      const prof = BUFFER_PROFILES[state.selectedBuffer];
      showToast(`🛡️ Buffer alterado para: ${prof ? prof.label : e.target.value}`);
      if (state.activeChannel) {
        playChannel(state.activeChannel);
      }
    });
  }

  // Botão de Proporção de Tela
  if (elements.aspectRatioBtn) {
    elements.aspectRatioBtn.addEventListener('click', cycleAspectRatio);
  }

  // Picture in Picture
  if (elements.pipBtn) {
    elements.pipBtn.addEventListener('click', togglePictureInPicture);
  }

  // Busca Inteligente
  elements.searchInput.addEventListener('input', (e) => {
    state.searchQuery = normalizeText(e.target.value);
    elements.clearSearchBtn.style.display = e.target.value ? 'block' : 'none';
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
    } else if (e.key.toLowerCase() === 'f' && document.activeElement.tagName !== 'INPUT') {
      toggleVideoFullscreen();
    } else if (e.key.toLowerCase() === 'p' && document.activeElement.tagName !== 'INPUT') {
      togglePictureInPicture();
    }
  });

  // Filtros de Categoria (Dropdown)
  if (elements.categorySelect) {
    elements.categorySelect.addEventListener('change', (e) => {
      state.activeCategory = e.target.value;
      updatePillsActiveState();
      applyFilters();
    });
  }

  // Filtros de Nível de Confiabilidade (Tiers do Acervo)
  if (elements.tierChips) {
    elements.tierChips.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip-tier-btn');
      if (!btn) return;
      elements.tierChips.querySelectorAll('.chip-tier-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeTier = btn.getAttribute('data-tier') || 'stable';
      loadTvCatalog(false, state.activeTier);
    });
  }

  // Filtros de Qualidade (Chips)
  if (elements.qualityChips) {
    elements.qualityChips.addEventListener('click', (e) => {
      const btn = e.target.closest('.chip-btn');
      if (!btn) return;
      elements.qualityChips.querySelectorAll('.chip-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.activeQuality = btn.getAttribute('data-quality');
      applyFilters();
    });
  }

  // Ordenação
  if (elements.sortSelect) {
    elements.sortSelect.addEventListener('change', (e) => {
      state.sortBy = e.target.value;
      applyFilters();
    });
  }

  // Toggle Ocultar Offline
  if (elements.hideOfflineToggle) {
    elements.hideOfflineToggle.addEventListener('change', (e) => {
      state.hideOffline = e.target.checked;
      applyFilters();
      showToast(state.hideOffline ? '👁️ Canais offline ocultados da lista' : '👁️ Exibindo todos os canais');
    });
  }

  // Botão Iniciar Varredura de Saúde
  if (elements.startHealthScanBtn) {
    elements.startHealthScanBtn.addEventListener('click', triggerHealthScan);
  }

  // Infinite Scroll / Scroll Independente da Grade
  elements.channelsScrollContainer.addEventListener('scroll', () => {
    const { scrollTop, scrollHeight, clientHeight } = elements.channelsScrollContainer;
    if (scrollTop + clientHeight >= scrollHeight - 300) {
      loadMoreChannels();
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
    if (state.activeChannel) playWithHls(state.activeChannel, true);
  });

  elements.tryTranscodeBtn.addEventListener('click', () => {
    if (state.activeChannel) playWithTranscoder(state.activeChannel);
  });

  elements.copyStreamUrlBtn.addEventListener('click', () => {
    if (state.activeChannel) {
      navigator.clipboard.writeText(state.activeChannel.url);
      showToast('📋 Link original copiado!');
    }
  });

  elements.reloadStreamBtn.addEventListener('click', () => {
    if (state.activeChannel) playChannel(state.activeChannel);
  });

  // Modos de Exibição (Grid vs Lista)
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

  // Atualizar Playlist
  elements.refreshPlaylistBtn.addEventListener('click', () => {
    selectPlaylist(state.currentPlaylistId, true);
  });

  // Modal Customizado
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

  // Monitor de buffer & anti-travamento no elemento de vídeo
  let stallRecoveryTimeout = null;
  
  elements.video.addEventListener('waiting', () => {
    if (elements.bufferHealthBadge) {
      elements.bufferHealthBadge.className = 'badge-buffer red';
      elements.bufferHealthBadge.textContent = '⏳ Buffering...';
    }
    if (stallRecoveryTimeout) clearTimeout(stallRecoveryTimeout);
    stallRecoveryTimeout = setTimeout(() => {
      if (elements.video && elements.video.readyState < 3 && !elements.video.paused) {
        try {
          elements.video.currentTime += 0.15;
        } catch (e) {}
      }
    }, 3500);
  });

  elements.video.addEventListener('stalled', () => {
    if (elements.bufferHealthBadge) {
      elements.bufferHealthBadge.className = 'badge-buffer red';
      elements.bufferHealthBadge.textContent = '⚠️ Stream Lento...';
    }
  });

  // Limpeza de overlay quando vídeo inicia
  elements.video.addEventListener('playing', () => {
    if (stallRecoveryTimeout) {
      clearTimeout(stallRecoveryTimeout);
      stallRecoveryTimeout = null;
    }
    elements.statusOverlay.style.display = 'none';
    if (elements.emptyPlaceholder) elements.emptyPlaceholder.style.display = 'none';
    updateBufferHealth();
  });

  elements.video.addEventListener('timeupdate', updateBufferHealth);
  elements.video.addEventListener('progress', updateBufferHealth);
}

// =========================================================================
// MONITORAMENTO DE BUFFER EM TEMPO REAL
// =========================================================================

function startBufferMonitoring() {
  if (state.bufferMonitorInterval) clearInterval(state.bufferMonitorInterval);
  state.bufferMonitorInterval = setInterval(updateBufferHealth, 600);
}

function updateBufferHealth() {
  if (!elements.video || elements.video.paused || !elements.video.buffered || elements.video.buffered.length === 0) {
    if (elements.bufferHealthBadge && (!state.activeChannel || elements.video.paused)) {
      elements.bufferHealthBadge.style.display = 'none';
    }
    return;
  }

  const ct = elements.video.currentTime;
  let bufferAhead = 0;
  for (let i = 0; i < elements.video.buffered.length; i++) {
    const start = elements.video.buffered.start(i);
    const end = elements.video.buffered.end(i);
    if (ct >= start - 0.5 && ct <= end) {
      bufferAhead = Math.max(0, end - ct);
      break;
    }
  }

  if (elements.bufferHealthBadge) {
    elements.bufferHealthBadge.style.display = 'inline-flex';
    elements.bufferHealthBadge.textContent = `🛡️ Buffer: ${bufferAhead.toFixed(1)}s`;
    elements.bufferHealthBadge.className = 'badge-buffer';
    if (bufferAhead >= 10) {
      elements.bufferHealthBadge.classList.add('green');
    } else if (bufferAhead >= 3) {
      elements.bufferHealthBadge.classList.add('yellow');
    } else {
      elements.bufferHealthBadge.classList.add('red');
    }
  }
}

// =========================================================================
// HEALTH CHECK & MONITORAMENTO DE STATUS DOS STREAMS
// =========================================================================

async function loadHealthCache() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.status === 'ok' && data.health) {
      state.healthMap = data.health;
    }
  } catch (e) {}
}

function getChannelHealth(url) {
  // Busca pela URL direta ou hash
  for (const k in state.healthMap) {
    const entry = state.healthMap[k];
    if (entry && (entry.url === url || k === url)) {
      return entry;
    }
  }
  return null;
}

function updateHealthStatsBadge() {
  let onlineCount = 0;
  let offlineCount = 0;
  let slowCount = 0;

  state.channels.forEach(ch => {
    const h = getChannelHealth(ch.url);
    if (h) {
      if (h.status === 'online') onlineCount++;
      else if (h.status === 'slow') { onlineCount++; slowCount++; }
      else if (h.status === 'offline') offlineCount++;
    }
  });

  elements.onlineCountText.textContent = `${onlineCount} Online`;
  elements.offlineCountText.textContent = `${offlineCount} Offline`;
}

async function triggerHealthScan() {
  if (state.isScanning) return;
  if (!state.channels || state.channels.length === 0) {
    showToast('⚠️ Nenhum canal na lista para verificar.');
    return;
  }

  state.isScanning = true;
  elements.startHealthScanBtn.disabled = true;
  elements.startHealthScanBtn.classList.add('scanning');
  elements.healthScanProgressContainer.style.display = 'block';
  elements.scanProgressBarFill.style.width = '0%';
  elements.scanProgressPercent.textContent = '0%';
  elements.scanProgressText.textContent = `Iniciando verificação de ${state.channels.length} canais...`;

  const urls = state.channels.map(c => c.url);

  try {
    const res = await fetch('/api/health/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlist_id: state.currentPlaylistId, urls })
    });
    const data = await res.json();

    if (data.status === 'ok' && data.scan_id) {
      pollScanProgress(data.scan_id);
    }
  } catch (err) {
    showToast('❌ Erro ao iniciar verificação.');
    state.isScanning = false;
    elements.startHealthScanBtn.disabled = false;
  }
}

function pollScanProgress(scanId) {
  if (state.scanInterval) clearInterval(state.scanInterval);

  state.scanInterval = setInterval(async () => {
    try {
      const res = await fetch(`/api/health/scan-progress?scan_id=${scanId}`);
      const data = await res.json();

      if (data.status === 'ok' && data.scan) {
        const s = data.scan;
        elements.scanProgressBarFill.style.width = `${s.percent}%`;
        elements.scanProgressPercent.textContent = `${s.percent}%`;
        elements.scanProgressText.textContent = `Verificando (${s.checked}/${s.total})...`;
        elements.scanStatsPill.textContent = `${s.online} 🟢 / ${s.offline} 🔴`;

        // Recarregar cache de saúde e atualizar lista dinamicamente
        await loadHealthCache();
        updateHealthStatsBadge();
        applyFilters(false); // atualiza sem resetar scroll

        if (!s.is_running || s.percent >= 100) {
          clearInterval(state.scanInterval);
          state.scanInterval = null;
          state.isScanning = false;
          elements.startHealthScanBtn.disabled = false;
          elements.startHealthScanBtn.classList.remove('scanning');
          setTimeout(() => {
            elements.healthScanProgressContainer.style.display = 'none';
          }, 3000);
          showToast(`✅ Verificação concluída! ${s.online} canais online, ${s.offline} offline.`);
        }
      }
    } catch (e) {
      clearInterval(state.scanInterval);
      state.isScanning = false;
      elements.startHealthScanBtn.disabled = false;
    }
  }, 1200);
}

// =========================================================================
// CONTROLES DE PROPORÇÃO DE TELA E PIP
// =========================================================================

function cycleAspectRatio() {
  state.aspectRatioIndex = (state.aspectRatioIndex + 1) % state.aspectRatios.length;
  const currentRatio = state.aspectRatios[state.aspectRatioIndex];
  
  state.aspectRatios.forEach(r => elements.video.classList.remove(r.class));
  elements.video.classList.add(currentRatio.class);
  if (elements.aspectRatioLabel) elements.aspectRatioLabel.textContent = currentRatio.label;
  showToast(`📐 Proporção: ${currentRatio.label}`);
}

async function togglePictureInPicture() {
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture();
    } else if (elements.video && document.pictureInPictureEnabled) {
      await elements.video.requestPictureInPicture();
    }
  } catch (err) {
    showToast('⚠️ Picture-in-Picture indisponível para este stream.');
  }
}

function toggleVideoFullscreen() {
  if (!document.fullscreenElement) {
    if (elements.videoWrapper.requestFullscreen) {
      elements.videoWrapper.requestFullscreen();
    }
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen();
    }
  }
}

// =========================================================================
// GERENCIAMENTO DE PLAYLISTS E CANAIS
// =========================================================================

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

function renderSidebarNav() {
  elements.playlistNav.innerHTML = '';
  state.playlists.forEach((pl) => {
    const item = document.createElement('div');
    const isThisActive = state.mode === 'playlist' && pl.id === state.currentPlaylistId;
    item.className = `playlist-nav-item ${isThisActive ? 'active' : ''}`;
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
      selectPlaylist(pl.id);
    });

    elements.playlistNav.appendChild(item);
  });
}

async function deleteCustomPlaylist(id) {
  if (!confirm('Deseja remover esta playlist?')) return;
  try {
    await fetch(`/api/playlists?id=${id}`, { method: 'DELETE' });
    showToast('🗑️ Playlist removida.');
    await loadPlaylists();
    if (state.currentPlaylistId === id) showNossaTv();
  } catch (err) {
    showToast('❌ Erro ao remover playlist.');
  }
}

async function selectPlaylist(playlistId, forceRefresh = false) {
  state.mode = 'playlist';
  state.isFavoritesMode = false;
  state.currentPlaylistId = playlistId;
  state.activeCategory = 'all';
  state.activeQuality = 'all';
  state.searchQuery = '';
  elements.searchInput.value = '';
  elements.clearSearchBtn.style.display = 'none';

  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.remove('active');
  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.remove('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.remove('primary');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'none';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'none';

  renderSidebarNav();

  const playlist = state.playlists.find(p => p.id === playlistId) || state.playlists[0];
  elements.currentPlaylistTitle.textContent = playlist ? playlist.name : 'Canais & Filmes';
  elements.channelsGrid.innerHTML = '<div class="spinner" style="margin: 40px auto; grid-column: 1 / -1;"></div>';

  try {
    const res = await fetch(`/api/playlist?id=${playlistId}${forceRefresh ? '&refresh=1' : ''}`);
    const data = await res.json();
    if (data.status === 'ok') {
      state.channels = data.channels || [];
      buildCategoryControls();
      updateHealthStatsBadge();
      applyFilters();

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

// =========================================================================
// FILTROS, CATEGORIAS, ORDENAÇÃO E BUSCA INTELIGENTE
// =========================================================================

function buildCategoryControls(predefinedCategories = null) {
  const categories = new Set();
  if (predefinedCategories && predefinedCategories.length > 0) {
    predefinedCategories.forEach(c => categories.add(c));
  } else {
    state.channels.forEach(ch => {
      if (ch.category) categories.add(ch.category);
    });
  }

  const sortedCats = Array.from(categories).sort();
  
  // 1. Preencher Dropdown de Categorias
  elements.categorySelect.innerHTML = `<option value="all">📂 Todas as Categorias (${state.channels.length})</option>`;
  sortedCats.forEach(cat => {
    const count = state.channels.filter(c => c.category === cat).length;
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = `${cat} (${count})`;
    elements.categorySelect.appendChild(opt);
  });

  // 2. Preencher Pílulas Rápidas
  elements.categoryPills.innerHTML = '';
  const allBtn = document.createElement('button');
  allBtn.className = `pill-btn ${state.activeCategory === 'all' ? 'active' : ''}`;
  allBtn.textContent = `Todos (${state.channels.length})`;
  allBtn.addEventListener('click', () => {
    state.activeCategory = 'all';
    elements.categorySelect.value = 'all';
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
      elements.categorySelect.value = cat;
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

function applyFilters(resetScroll = true) {
  let list = state.isFavoritesMode ? state.favorites : state.channels;

  // 1. Filtro de Categoria
  if (state.activeCategory !== 'all') {
    list = list.filter(c => c.category === state.activeCategory);
  }

  // 2. Filtro de Qualidade / Resolução
  if (state.activeQuality !== 'all') {
    list = list.filter(c => {
      const nameUpper = (c.name || '').toUpperCase();
      const resUpper = (c.resolution || '').toUpperCase();
      const target = state.activeQuality.toUpperCase();

      if (target === '4K') return resUpper.includes('4K') || nameUpper.includes('4K') || nameUpper.includes('UHD');
      if (target === 'FHD') return resUpper.includes('1080') || resUpper.includes('FHD') || nameUpper.includes('FHD') || nameUpper.includes('1080');
      if (target === 'HD') return resUpper.includes('720') || resUpper.includes('HD') || nameUpper.includes('720') || nameUpper.includes(' HD');
      if (target === 'SD') return resUpper.includes('SD') || resUpper.includes('480') || nameUpper.includes('SD');
      return true;
    });
  }

  // 3. Filtro Ocultar Offline
  if (state.hideOffline) {
    list = list.filter(c => {
      const h = getChannelHealth(c.url);
      return !h || h.status !== 'offline';
    });
  }

  // 4. Busca Inteligente Multitermo Sem Acentos
  if (state.searchQuery) {
    const tokens = state.searchQuery.split(/\s+/).filter(t => t.length > 0);
    list = list.filter(c => {
      const normalizedName = normalizeText(c.name);
      const normalizedCat = normalizeText(c.category);
      const normalizedRes = normalizeText(c.resolution);
      const combined = `${normalizedName} ${normalizedCat} ${normalizedRes}`;
      
      // Todos os termos digitados devem estar presentes
      return tokens.every(token => combined.includes(token));
    });
  }

  // 5. Ordenação
  if (state.sortBy === 'name_asc') {
    list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  } else if (state.sortBy === 'name_desc') {
    list.sort((a, b) => b.name.localeCompare(a.name, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  } else if (state.sortBy === 'speed') {
    list.sort((a, b) => {
      const ha = getChannelHealth(a.url);
      const hb = getChannelHealth(b.url);
      const lata = ha && ha.status === 'online' ? ha.latency_ms : 99999;
      const latb = hb && hb.status === 'online' ? hb.latency_ms : 99999;
      return lata - latb;
    });
  } else if (state.sortBy === 'quality') {
    const getQualityWeight = (c) => {
      const str = `${c.name} ${c.resolution}`.toUpperCase();
      if (str.includes('4K') || str.includes('UHD')) return 4;
      if (str.includes('FHD') || str.includes('1080')) return 3;
      if (str.includes('HD') || str.includes('720')) return 2;
      return 1;
    };
    list.sort((a, b) => getQualityWeight(b) - getQualityWeight(a));
  }

  state.filteredChannels = list;
  elements.channelsCountBadge.textContent = `${list.length} ${list.length === 1 ? 'título' : 'títulos'}`;
  elements.visibleCountNumber.textContent = list.length;

  state.renderedCount = 0;
  elements.channelsGrid.innerHTML = '';
  if (resetScroll) {
    elements.channelsScrollContainer.scrollTop = 0;
  }
  loadMoreChannels();
}

// Renderização Progressiva em Lotes (60fps mesmo com 10.000 canais)
function loadMoreChannels() {
  if (state.renderedCount >= state.filteredChannels.length) {
    elements.loadingMoreSentinel.style.display = 'none';
    return;
  }

  const nextBatch = state.filteredChannels.slice(state.renderedCount, state.renderedCount + state.batchSize);
  const fragment = document.createDocumentFragment();

  if (state.filteredChannels.length === 0) {
    elements.channelsGrid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px; color: var(--text-dim);">
        <div style="font-size: 3rem; margin-bottom: 12px;">🔍</div>
        <h3>Nenhum título encontrado com os filtros atuais</h3>
        <p style="font-size: 0.9rem; margin-top: 6px;">Tente desmarcar "Ocultar Offline" ou selecionar outra categoria.</p>
      </div>
    `;
    elements.loadingMoreSentinel.style.display = 'none';
    return;
  }

  nextBatch.forEach(channel => {
    const card = document.createElement('div');
    const isFav = isChannelFavorite(channel);
    const isActive = state.activeChannel && state.activeChannel.url === channel.url;
    const health = getChannelHealth(channel.url);

    let healthBadgeHtml = '';
    if (health) {
      if (health.status === 'online') {
        healthBadgeHtml = `<span class="badge-card-ping green" title="Online (${health.latency_ms}ms)">🟢 ${health.latency_ms}ms</span>`;
      } else if (health.status === 'slow') {
        healthBadgeHtml = `<span class="badge-card-ping yellow" title="Lento (${health.latency_ms}ms)">🟡 ${(health.latency_ms / 1000).toFixed(1)}s</span>`;
      } else {
        healthBadgeHtml = `<span class="badge-card-ping red" title="Offline">🔴 Offline</span>`;
      }
    }

    let tierBadgeHtml = '';
    if (channel.tier === 'stable') {
      tierBadgeHtml = `<span class="badge-tier-pill stable" title="Canal Estável (${channel.uptime_pct || 100}% uptime)">🟢 Estável</span>`;
    } else if (channel.tier === 'intermittent') {
      tierBadgeHtml = `<span class="badge-tier-pill intermittent" title="Canal Intermitente / Oscilante">🟡 Intermitente</span>`;
    } else if (channel.tier === 'dormant') {
      tierBadgeHtml = `<span class="badge-tier-pill dormant" title="Canal Inativo">🔴 Inativo</span>`;
    }

    let sourcesBadgeHtml = '';
    if (channel.sources_count && channel.sources_count > 1) {
      sourcesBadgeHtml = `<span class="count-pill" style="font-size:0.65rem; background:rgba(56,189,248,0.12); color:#38bdf8; border-color:rgba(56,189,248,0.3);" title="${channel.sources_count} fontes redundantes no acervo">🔗 ${channel.sources_count} fontes</span>`;
    }

    card.className = `channel-card ${isActive ? 'active' : ''} ${health && health.status === 'offline' ? 'card-offline' : ''}`;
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
          ${tierBadgeHtml}
          ${sourcesBadgeHtml}
          ${healthBadgeHtml}
        </div>
      </div>
      <div class="channel-card-quick-mpv">
        <button class="btn-card-mpv" title="Abrir no MPV (Opcional)">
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
  state.renderedCount += nextBatch.length;

  if (state.renderedCount < state.filteredChannels.length) {
    elements.loadingMoreSentinel.style.display = 'flex';
  } else {
    elements.loadingMoreSentinel.style.display = 'none';
  }
}

// =========================================================================
// REPRODUÇÃO MULTI-ENGINE WEB (HLS, MPEG-TS, TRANSCODER & NATIVE)
// =========================================================================

function stopCurrentPlayer() {
  if (state.audioCheckTimeout) {
    clearTimeout(state.audioCheckTimeout);
    state.audioCheckTimeout = null;
  }

  if (state.hlsInstance) {
    state.hlsInstance.destroy();
    state.hlsInstance = null;
  }

  if (state.mpegtsPlayer) {
    try {
      state.mpegtsPlayer.pause();
      state.mpegtsPlayer.unload();
      state.mpegtsPlayer.detachMediaElement();
      state.mpegtsPlayer.destroy();
    } catch (e) {}
    state.mpegtsPlayer = null;
  }

  if (state.activeTranscodeSession) {
    fetch('/api/transcode/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session: state.activeTranscodeSession })
    }).catch(() => {});
    state.activeTranscodeSession = null;
  }

  elements.video.removeAttribute('src');
  elements.video.load();
  elements.video.removeAttribute('poster');
  if (elements.audioVisualizer) elements.audioVisualizer.style.display = 'none';
  if (elements.bufferHealthBadge) elements.bufferHealthBadge.style.display = 'none';
}

function updateChannelHeader(channel) {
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

  const health = getChannelHealth(channel.url);
  if (health && elements.channelHealthBadge) {
    elements.channelHealthBadge.style.display = 'inline-block';
    if (health.status === 'online') {
      elements.channelHealthBadge.className = 'badge-card-ping green';
      elements.channelHealthBadge.textContent = `🟢 ${health.latency_ms}ms`;
    } else if (health.status === 'slow') {
      elements.channelHealthBadge.className = 'badge-card-ping yellow';
      elements.channelHealthBadge.textContent = `🟡 ${(health.latency_ms / 1000).toFixed(1)}s`;
    } else {
      elements.channelHealthBadge.className = 'badge-card-ping red';
      elements.channelHealthBadge.textContent = '🔴 Offline';
    }
  } else if (elements.channelHealthBadge) {
    elements.channelHealthBadge.style.display = 'none';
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

  const cards = elements.channelsGrid.querySelectorAll('.channel-card');
  cards.forEach(c => {
    const cardName = c.querySelector('.channel-card-name');
    if (cardName && cardName.textContent === channel.name) {
      c.classList.add('active');
    } else {
      c.classList.remove('active');
    }
  });
}

function setEngineBadge(engineName, icon = '⚡') {
  state.activeEngineName = engineName;
  if (elements.engineBadge) {
    elements.engineBadge.textContent = `${icon} ${engineName}`;
  }
}

function playChannel(channel) {
  state.activeChannel = channel;
  stopCurrentPlayer();
  updateChannelHeader(channel);

  if (elements.emptyPlaceholder) elements.emptyPlaceholder.style.display = 'none';
  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = 'Iniciando transmissão...';
  elements.fallbackActions.style.display = 'none';

  const url = (channel.url || '').toLowerCase();
  const isHls = url.endsWith('.m3u8') || url.includes('.m3u8') || url.includes('master') || url.includes('playlist') || url.includes('stitcher.pluto.tv');
  const isTs = url.endsWith('.ts') || url.includes('.ts') || url.includes('/live/') || /\/\d+$/.test(url);
  const engineMode = state.selectedEngine;

  if (engineMode === 'transcode') {
    playWithTranscoder(channel);
  } else if (engineMode === 'native' && (url.endsWith('.mp4') || url.endsWith('.webm'))) {
    playWithNative(channel);
  } else if (engineMode === 'mpegts' && isTs) {
    playWithMpegts(channel);
  } else if (isHls) {
    playWithHls(channel, true);
  } else if (isTs) {
    if (typeof mpegts !== 'undefined' && mpegts.isSupported()) {
      playWithMpegts(channel);
    } else {
      playWithTranscoder(channel);
    }
  } else if (url.endsWith('.mp4') || url.endsWith('.webm')) {
    playWithNative(channel);
  } else {
    playWithHls(channel, true);
  }
}

function playWithHls(channel, useProxy = true) {
  setEngineBadge('HLS.js', '📡');
  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = useProxy ? 'Conectando via HLS Proxy...' : 'Conectando via HLS Direto...';

  const streamUrl = useProxy
    ? `/api/proxy?url=${encodeURIComponent(channel.url)}`
    : channel.url;

  const profile = BUFFER_PROFILES[state.selectedBuffer] || BUFFER_PROFILES.high;

  if (Hls.isSupported()) {
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: profile.hls.lowLatencyMode,
      backBufferLength: 60,
      maxBufferLength: profile.hls.maxBufferLength,
      maxMaxBufferLength: profile.hls.maxMaxBufferLength,
      maxBufferSize: profile.hls.maxBufferSize,
      liveSyncDurationCount: profile.hls.liveSyncDurationCount,
      liveMaxLatencyDurationCount: profile.hls.liveMaxLatencyDurationCount,
      maxBufferHole: profile.hls.maxBufferHole,
      highBufferWatchdogPeriod: 2,
      nudgeOffset: 0.15,
      nudgeMaxRetry: 5,
      fragLoadingMaxRetry: 6,
      fragLoadingRetryDelay: 500,
      fragLoadingMaxRetryTimeout: 8000,
      manifestLoadingMaxRetry: 4,
      manifestLoadingRetryDelay: 500,
      autoStartLoad: true
    });
    state.hlsInstance = hls;

    hls.loadSource(streamUrl);
    hls.attachMedia(elements.video);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      elements.statusOverlay.style.display = 'none';
      elements.video.play().catch(() => {});
      monitorVideoTracks(channel);
    });

    let hlsNetworkRetryCount = 0;
    hls.on(Hls.Events.ERROR, (event, data) => {
      console.warn('Hls.js Event Error:', data.type, data.details);
      if (data.fatal) {
        switch (data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            hlsNetworkRetryCount++;
            if (hlsNetworkRetryCount <= 2 && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_ERROR && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT) {
              console.log('Recuperando erro de rede HLS...');
              hls.startLoad();
            } else {
              console.warn('Falha persistente de rede HLS ou manifest inválido. Acionando Transcoder FFmpeg...');
              showToast('🔄 Otimizando reprodução via Transcoder FFmpeg...');
              playWithTranscoder(channel);
            }
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            console.log('Recuperando erro de mídia HLS...');
            hls.recoverMediaError();
            break;
          default:
            playWithTranscoder(channel);
            break;
        }
      } else if (data.details === Hls.ErrorDetails.BUFFER_STALLED_ERROR || data.details === Hls.ErrorDetails.BUFFER_NUDGE_ON_STALL) {
        try {
          elements.video.currentTime += 0.15;
        } catch (e) {}
      }
    });
  } else if (elements.video.canPlayType('application/vnd.apple.mpegurl')) {
    elements.video.src = streamUrl;
    elements.video.play().catch(() => {});
  } else {
    playWithTranscoder(channel);
  }
}

function playWithMpegts(channel) {
  if (typeof mpegts === 'undefined' || !mpegts.isSupported()) {
    playWithTranscoder(channel);
    return;
  }

  setEngineBadge('MPEG-TS', '🎞️');
  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = 'Carregando stream MPEG-TS com buffer resiliente...';

  const streamUrl = `/api/proxy?url=${encodeURIComponent(channel.url)}`;
  const profile = BUFFER_PROFILES[state.selectedBuffer] || BUFFER_PROFILES.high;

  try {
    const player = mpegts.createPlayer({
      type: 'mse',
      isLive: true,
      url: streamUrl,
      cors: true
    }, {
      enableWorker: true,
      lazyLoad: false,
      stashInitialSize: profile.mpegts.stashInitialSize,
      enableStashBuffer: true,
      liveBufferLatencyChasing: false,
      liveBufferLatencyMaxLatency: profile.mpegts.liveBufferLatencyMaxLatency,
      liveBufferLatencyMinRemain: profile.mpegts.liveBufferLatencyMinRemain,
      autoCleanupSourceBuffer: true,
      autoCleanupMaxBackwardDuration: 60,
      autoCleanupMinBackwardDuration: 30
    });

    state.mpegtsPlayer = player;
    player.attachMediaElement(elements.video);
    player.load();
    player.play().catch(() => {});

    player.on(mpegts.Events.ERROR, () => {
      playWithTranscoder(channel);
    });

    player.on(mpegts.Events.MEDIA_INFO, (info) => {
      elements.statusOverlay.style.display = 'none';
      if (!info.hasVideo && info.hasAudio) {
        if (elements.audioVisualizer) elements.audioVisualizer.style.display = 'flex';
      }
    });

    monitorVideoTracks(channel);
  } catch (err) {
    playWithTranscoder(channel);
  }
}

function tryBackupStream(channel) {
  if (channel && channel.backup_urls && channel.backup_urls.length > 0) {
    if (!channel._tried_backups) channel._tried_backups = [];
    channel._tried_backups.push(channel.url);
    const nextUrl = channel.backup_urls.find(u => !channel._tried_backups.includes(u));
    if (nextUrl) {
      showToast(`🔄 Alternando para stream reserva do acervo (${channel.name})...`);
      const backupChannel = { ...channel, url: nextUrl };
      playChannel(backupChannel);
      return true;
    }
  }
  return false;
}

async function playWithTranscoder(channel) {
  setEngineBadge('Transcoder FFmpeg', '🔄');
  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = 'Inicializando motor FFmpeg em tempo real...';

  try {
    const res = await fetch(`/api/transcode/session?url=${encodeURIComponent(channel.url)}`);
    const data = await res.json();

    if (data.status === 'ok' && data.playlist) {
      state.activeTranscodeSession = data.session;
      
      if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 45,
          maxBufferLength: 60,
          maxMaxBufferLength: 120,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 10,
          maxBufferHole: 0.8,
          nudgeOffset: 0.15,
          nudgeMaxRetry: 5
        });
        state.hlsInstance = hls;

        hls.loadSource(data.playlist);
        hls.attachMedia(elements.video);

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          elements.statusOverlay.style.display = 'none';
          elements.video.play().catch(() => {});
        });

        hls.on(Hls.Events.ERROR, (event, errData) => {
          if (errData.fatal) {
            if (errData.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            } else if (errData.type === Hls.ErrorTypes.NETWORK_ERROR) {
              hls.startLoad();
            } else {
              if (tryBackupStream(channel)) return;
              elements.statusOverlay.style.display = 'flex';
              elements.statusMessage.textContent = '⚠️ Stream indisponível na fonte transmissora.';
              elements.fallbackActions.style.display = 'flex';
            }
          }
        });
      } else {
        elements.video.src = data.playlist;
        elements.video.play().catch(() => {});
      }
    } else {
      throw new Error(data.message || 'Erro ao gerar stream');
    }
  } catch (err) {
    if (tryBackupStream(channel)) return;
    elements.statusOverlay.style.display = 'flex';
    elements.statusMessage.textContent = '⚠️ Não foi possível reproduzir este canal no momento.';
    elements.fallbackActions.style.display = 'flex';
  }
}

function playWithNative(channel) {
  setEngineBadge('Nativo MP4', '🌐');
  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = 'Carregando mídia...';

  const streamUrl = `/api/proxy?url=${encodeURIComponent(channel.url)}`;
  elements.video.src = streamUrl;
  elements.video.play().then(() => {
    elements.statusOverlay.style.display = 'none';
  }).catch(() => {
    playWithTranscoder(channel);
  });
}

function monitorVideoTracks(channel) {
  if (state.audioCheckTimeout) clearTimeout(state.audioCheckTimeout);

  state.audioCheckTimeout = setTimeout(() => {
    if (elements.video && !elements.video.paused) {
      if (elements.video.videoWidth === 0 && elements.video.currentTime > 0.5) {
        const nameLower = channel.name.toLowerCase();
        const catLower = (channel.category || '').toLowerCase();
        if (nameLower.includes('radio') || nameLower.includes('fm') || catLower.includes('radio') || catLower.includes('musica')) {
          if (elements.audioVisualizer) elements.audioVisualizer.style.display = 'flex';
        } else {
          showToast('🔄 Otimizando compatibilidade de vídeo via FFmpeg...');
          playWithTranscoder(channel);
        }
      } else {
        if (elements.audioVisualizer) elements.audioVisualizer.style.display = 'none';
      }
    }
  }, 3500);
}

// MPV Externo (Opcional)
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
  state.mode = 'favorites';
  state.isFavoritesMode = true;
  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.remove('active');
  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.remove('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.add('primary');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'none';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'none';

  const navItems = elements.playlistNav.querySelectorAll('.playlist-nav-item');
  navItems.forEach(item => item.classList.remove('active'));

  elements.currentPlaylistTitle.textContent = '⭐ Meus Favoritos';
  state.activeCategory = 'all';
  buildCategoryControls();
  applyFilters();
}

// Toast
let toastTimeout = null;
function showToast(msg) {
  elements.toast.textContent = msg;
  elements.toast.style.display = 'block';
  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    elements.toast.style.display = 'none';
  }, 3200);
}
