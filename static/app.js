/**
 * IPTV Stream Hub - Client Application Logic (High Performance & TMDB VOD Edition)
 * Suporte a Multi-Engine Player, Health Check O(1), TMDB Cinema On-Demand (VidSrc / Videasy / VidKing).
 */

// Estado Global da Aplicação
const state = {
  mode: 'nossa_tv', // 'nossa_tv' | 'cinema_vod' | 'playlist' | 'favorites'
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

  // Cinema VOD (TMDB & Multi-Provider Embeds)
  vodTitles: [],
  activeVodItem: null,
  selectedVodProvider: localStorage.getItem('iptv_vod_provider') || 'videasy',
  selectedSeason: 1,
  selectedEpisode: 1,
  
  // Filtros & Busca
  activeCategory: 'all',
  activeQuality: 'all',
  sortBy: 'default', // 'default' | 'speed' | 'quality' | 'name_asc' | 'name_desc'
  searchQuery: '',
  searchDebounceTimer: null,
  hideOffline: true,
  isFavoritesMode: false,
  recents: [],
  viewMode: 'grid', // 'grid' | 'list'
  layoutMode: localStorage.getItem('iptv_layout') || 'split', // 'split' | 'top'
  cardSize: localStorage.getItem('iptv_card_size') || 'med', // 'small' | 'med' | 'large'
  customPlayerWidth: parseInt(localStorage.getItem('iptv_player_width')) || 540,
  customPlayerHeight: parseInt(localStorage.getItem('iptv_player_height')) || 460,
  isResizing: false,
  
  // Health Check Cache & Scan (O(1) Map Lookup)
  healthMap: {},
  healthMapByUrl: new Map(),
  scanInterval: null,
  isScanning: false,

  // Renderização Progressiva (Batch Loading)
  renderedCount: 0,
  batchSize: 60,
  
  // Motores de Reprodução & Buffering
  selectedEngine: localStorage.getItem('iptv_engine') || 'auto', // 'auto' | 'hls' | 'mpegts' | 'transcode' | 'native'
  activeEngineName: 'auto',
  selectedBuffer: localStorage.getItem('iptv_buffer') || 'max', // 'low' | 'balanced' | 'high' | 'max'
  hlsInstance: null,
  mpegtsPlayer: null,
  activeTranscodeSession: null,
  audioCheckTimeout: null,
  bufferMonitorInterval: null,
  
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
// PERFIS DE BUFFERING INTELIGENTE (ANTI-TRAVAMENTO & DVR CACHE)
// =========================================================================
const BUFFER_PROFILES = {
  low: {
    label: '⚡ Baixa Latência (10s)',
    hls: {
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      maxBufferSize: 80 * 1000 * 1000,
      liveSyncDurationCount: 3,
      liveMaxLatencyDurationCount: 30,
      lowLatencyMode: false,
      maxBufferHole: 0.5,
      backBufferLength: 60
    },
    mpegts: {
      stashInitialSize: 512 * 1024,
      liveBufferLatencyMaxLatency: 10.0,
      liveBufferLatencyMinRemain: 3.0
    }
  },
  balanced: {
    label: '⚖️ Equilibrado (30s)',
    hls: {
      maxBufferLength: 60,
      maxMaxBufferLength: 180,
      maxBufferSize: 150 * 1000 * 1000,
      liveSyncDurationCount: 5,
      liveMaxLatencyDurationCount: 60,
      lowLatencyMode: false,
      maxBufferHole: 0.8,
      backBufferLength: 90
    },
    mpegts: {
      stashInitialSize: 1024 * 1024,
      liveBufferLatencyMaxLatency: 25.0,
      liveBufferLatencyMinRemain: 5.0
    }
  },
  high: {
    label: '🛡️ Anti-Travamento (60s)',
    hls: {
      maxBufferLength: 120,
      maxMaxBufferLength: 360,
      maxBufferSize: 250 * 1000 * 1000,
      liveSyncDurationCount: 7,
      liveMaxLatencyDurationCount: 150, // Permite pausar e voltar sem pular pra frente
      lowLatencyMode: false,
      maxBufferHole: 1.0,
      backBufferLength: 120
    },
    mpegts: {
      stashInitialSize: 2048 * 1024,
      liveBufferLatencyMaxLatency: 45.0,
      liveBufferLatencyMinRemain: 10.0
    }
  },
  max: {
    label: '🍿 Máximo DVR & Cache (120s+)',
    hls: {
      maxBufferLength: 240,
      maxMaxBufferLength: 720,
      maxBufferSize: 400 * 1000 * 1000, // 400 MB de buffer em RAM
      liveSyncDurationCount: 8,
      liveMaxLatencyDurationCount: 300, // Nunca força salto repentino de live edge!
      lowLatencyMode: false,
      maxBufferHole: 1.5,
      backBufferLength: 180
    },
    mpegts: {
      stashInitialSize: 4096 * 1024,
      liveBufferLatencyMaxLatency: 90.0,
      liveBufferLatencyMinRemain: 15.0
    }
  }
};

// Elementos do DOM
const elements = {
  // Brand & Header
  brandHomeBtn: document.getElementById('brandHomeBtn'),
  viewNossaTvBtn: document.getElementById('viewNossaTvBtn'),
  viewCinemaVodBtn: document.getElementById('viewCinemaVodBtn'),
  sidebarNossaTvItem: document.getElementById('sidebarNossaTvItem'),
  sidebarCinemaVodItem: document.getElementById('sidebarCinemaVodItem'),
  sidebarTvOnlineCount: document.getElementById('sidebarTvOnlineCount'),
  sidebarVodCount: document.getElementById('sidebarVodCount'),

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

  // Player Elements
  video: document.getElementById('videoPlayer'),
  embedPlayer: document.getElementById('embedPlayer'),
  videoWrapper: document.getElementById('videoWrapper'),
  emptyPlaceholder: document.getElementById('emptyPlayerPlaceholder'),
  audioVisualizer: document.getElementById('audioVisualizerOverlay'),
  
  statusOverlay: document.getElementById('playerStatusOverlay'),
  statusMessage: document.getElementById('playerStatusMessage'),
  fallbackActions: document.getElementById('playerFallbackActions'),
  tryTranscodeBtn: document.getElementById('tryTranscodeBtn'),
  tryProxyBtn: document.getElementById('tryProxyBtn'),
  openMpvFallbackBtn: document.getElementById('openMpvFallbackBtn'),

  // Controles Cinema VOD
  vodControlsBar: document.getElementById('vodControlsBar'),
  vodServersStrip: document.getElementById('vodServersStrip'),
  vodSeriesSelectors: document.getElementById('vodSeriesSelectors'),
  vodSeasonSelect: document.getElementById('vodSeasonSelect'),
  vodEpisodeSelect: document.getElementById('vodEpisodeSelect'),

  // Autenticação Segura
  loginModalOverlay: document.getElementById('loginModalOverlay'),
  loginForm: document.getElementById('loginForm'),
  loginEmail: document.getElementById('loginEmail'),
  loginPassword: document.getElementById('loginPassword'),
  loginErrorMsg: document.getElementById('loginErrorMsg'),
  loginSubmitBtn: document.getElementById('loginSubmitBtn'),
  userProfileChip: document.getElementById('userProfileChip'),
  userNameText: document.getElementById('userNameText'),
  logoutBtn: document.getElementById('logoutBtn'),
  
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
  fullscreenBtn: document.getElementById('fullscreenBtn'),
  vodFullscreenBtn: document.getElementById('vodFullscreenBtn'),
  floatingFullscreenBtn: document.getElementById('floatingFullscreenBtn'),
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
  cardSizeSmallBtn: document.getElementById('cardSizeSmallBtn'),
  cardSizeMedBtn: document.getElementById('cardSizeMedBtn'),
  cardSizeLargeBtn: document.getElementById('cardSizeLargeBtn'),
  gridModeBtn: document.getElementById('gridModeBtn'),
  listModeBtn: document.getElementById('listModeBtn'),
  layoutSplitBtn: document.getElementById('layoutSplitBtn'),
  layoutTopBtn: document.getElementById('layoutTopBtn'),
  paneResizer: document.getElementById('paneResizer'),
  playerSidebar: document.getElementById('playerSidebar'),
  toggleFiltersBtn: document.getElementById('toggleFiltersBtn'),
  channelsToolbar: document.querySelector('.channels-toolbar'),
  channelsSectionResizer: document.getElementById('channelsSectionResizer'),
  
  addPlaylistBtn: document.getElementById('addPlaylistBtn'),
  addModal: document.getElementById('addModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  cancelModalBtn: document.getElementById('cancelModalBtn'),
  addPlaylistForm: document.getElementById('addPlaylistForm'),
  
  sidebarRecentsItem: document.getElementById('sidebarRecentsItem'),
  sidebarRecentsCount: document.getElementById('sidebarRecentsCount'),
  shortcutsBtn: document.getElementById('shortcutsBtn'),
  shortcutsModal: document.getElementById('shortcutsModal'),
  closeShortcutsBtn: document.getElementById('closeShortcutsBtn'),
  closeShortcutsFooterBtn: document.getElementById('closeShortcutsFooterBtn'),
  playerOsdNotification: document.getElementById('playerOsdNotification'),
  playerOsdIcon: document.getElementById('playerOsdIcon'),
  playerOsdText: document.getElementById('playerOsdText'),
  vodDetailsModal: document.getElementById('vodDetailsModal'),
  closeVodDetailsBtn: document.getElementById('closeVodDetailsBtn'),
  vodDetailsHero: document.getElementById('vodDetailsHero'),
  vodDetailsPoster: document.getElementById('vodDetailsPoster'),
  vodDetailsTypeBadge: document.getElementById('vodDetailsTypeBadge'),
  vodDetailsYear: document.getElementById('vodDetailsYear'),
  vodDetailsRating: document.getElementById('vodDetailsRating'),
  vodDetailsTitle: document.getElementById('vodDetailsTitle'),
  vodDetailsGenres: document.getElementById('vodDetailsGenres'),
  vodDetailsOverview: document.getElementById('vodDetailsOverview'),
  vodDetailsPlayBtn: document.getElementById('vodDetailsPlayBtn'),
  vodDetailsFavBtn: document.getElementById('vodDetailsFavBtn'),
  mobileBottomNav: document.getElementById('mobileBottomNav'),
  
  toast: document.getElementById('toastNotification')
};

// =========================================================================
// UTILITÁRIOS: NORMALIZAÇÃO DE TEXTO E PRÉ-INDEXAÇÃO
// =========================================================================

function normalizeText(str) {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function processChannels(channels) {
  for (let i = 0; i < channels.length; i++) {
    const c = channels[i];
    if (!c._searchStr) {
      const normName = normalizeText(c.name || c.title || '');
      const normCat = normalizeText(c.category || '');
      const normRes = normalizeText(c.resolution || '');
      c._searchStr = `${normName} ${normCat} ${normRes}`;

      const str = `${c.name || c.title || ''} ${c.resolution || ''}`.toUpperCase();
      if (str.includes('4K') || str.includes('UHD')) c._qWeight = 4;
      else if (str.includes('FHD') || str.includes('1080')) c._qWeight = 3;
      else if (str.includes('HD') || str.includes('720')) c._qWeight = 2;
      else c._qWeight = 1;
    }
  }
  return channels;
}

// =========================================================================
// CINEMA & SÉRIES ON-DEMAND (TMDB + VIDSRC / VIDEASY / VIDKING)
// =========================================================================

async function showCinemaVod() {
  state.mode = 'cinema_vod';
  state.isFavoritesMode = false;
  state.activeCategory = 'all';
  state.activeQuality = 'all';
  state.searchQuery = '';
  elements.searchInput.value = '';
  elements.searchInput.placeholder = "Buscar filmes e séries no TMDB & VidSrc (ex: Deadpool, Stranger Things, 4K)...";
  elements.clearSearchBtn.style.display = 'none';

  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.remove('primary');
  if (elements.viewCinemaVodBtn) elements.viewCinemaVodBtn.classList.add('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.remove('primary');
  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.remove('active');
  if (elements.sidebarCinemaVodItem) elements.sidebarCinemaVodItem.classList.add('active');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'none';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'none';

  const navItems = elements.playlistNav.querySelectorAll('.playlist-nav-item');
  navItems.forEach(item => item.classList.remove('active'));

  elements.currentPlaylistTitle.textContent = '🍿 Cinema & Séries (TMDB + VidSrc)';
  elements.channelsGrid.innerHTML = '<div class="spinner" style="margin: 40px auto; grid-column: 1 / -1;"></div>';

  try {
    const res = await fetch('/api/vod/trending');
    const data = await res.json();
    if (data.status === 'ok' && data.titles) {
      state.vodTitles = data.titles;
      state.channels = processChannels(data.titles.map(t => ({
        ...t,
        name: t.title,
        url: `vod://${t.id}`,
        isVod: true,
        logo: t.poster
      })));

      const uniqueCats = Array.from(new Set(data.titles.map(t => t.category))).filter(Boolean);
      buildCategoryControls(uniqueCats.length > 0 ? uniqueCats : ['🎬 Filmes', '📺 Séries']);
      applyFilters();

      if (state.channels.length > 0 && !state.activeVodItem && !state.activeChannel) {
        updateChannelHeader(state.channels[0]);
      }
    }
  } catch (err) {
    showToast('❌ Erro ao carregar catálogo Cinema VOD: ' + err.message);
  }
}

async function searchCinemaVod(query) {
  try {
    elements.channelsGrid.innerHTML = '<div class="spinner" style="margin: 40px auto; grid-column: 1 / -1;"></div>';
    const res = await fetch(`/api/vod/search?q=${encodeURIComponent(query)}`);
    const data = await res.json();
    if (data.status === 'ok' && data.titles) {
      state.channels = processChannels(data.titles.map(t => ({
        ...t,
        name: t.title,
        url: `vod://${t.id}`,
        isVod: true,
        logo: t.poster
      })));
      buildCategoryControls(['🎬 Filme', '📺 Série']);
      applyFilters();
    }
  } catch (err) {
    showToast('❌ Erro na busca TMDB: ' + err.message);
  }
}

function playVodItem(item) {
  state.activeVodItem = item;
  state.activeChannel = item;
  stopCurrentPlayer();
  updateChannelHeader(item);
  saveToRecents(item);

  if (elements.emptyPlaceholder) elements.emptyPlaceholder.style.display = 'none';
  if (elements.statusOverlay) elements.statusOverlay.style.display = 'none';
  if (elements.video) elements.video.style.display = 'none';

  // Exibe o iframe de embed e a barra de controles VOD
  if (elements.embedPlayer) {
    elements.embedPlayer.style.display = 'block';
  }
  if (elements.vodControlsBar) {
    elements.vodControlsBar.style.display = 'flex';
  }

  const isSeries = item.type === 'series' || item.type === 'tv';
  if (elements.vodSeriesSelectors) {
    if (isSeries) {
      elements.vodSeriesSelectors.style.display = 'flex';
      setupSeasonEpisodeSelectors(item);
    } else {
      elements.vodSeriesSelectors.style.display = 'none';
    }
  }

  loadEmbedStream(item);
}

function setupSeasonEpisodeSelectors(item) {
  if (!elements.vodSeasonSelect || !elements.vodEpisodeSelect) return;

  const totalSeasons = item.number_of_seasons || 8;
  elements.vodSeasonSelect.innerHTML = '';
  for (let s = 1; s <= totalSeasons; s++) {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = `T${s}`;
    if (s === state.selectedSeason) opt.selected = true;
    elements.vodSeasonSelect.appendChild(opt);
  }

  elements.vodEpisodeSelect.innerHTML = '';
  for (let ep = 1; ep <= 24; ep++) {
    const opt = document.createElement('option');
    opt.value = ep;
    opt.textContent = `EP ${ep}`;
    if (ep === state.selectedEpisode) opt.selected = true;
    elements.vodEpisodeSelect.appendChild(opt);
  }
}

async function loadEmbedStream(item) {
  const tmdbId = item.tmdb_id || item.id;
  const mtype = (item.type === 'series' || item.type === 'tv') ? 'tv' : 'movie';
  const season = state.selectedSeason || 1;
  const episode = state.selectedEpisode || 1;

  if (elements.vodServersStrip) {
    elements.vodServersStrip.innerHTML = '<span class="vod-server-scanning" style="font-size: 0.72rem; color: #c084fc;">🔍 Escaneando servidores ativos...</span>';
  }

  // URLs diretas rápidas para inicialização instantânea
  const directUrls = {
    twoembed: mtype === 'tv' ? `https://www.2embed.cc/embedtv/${tmdbId}&s=${season}&e=${episode}` : `https://www.2embed.cc/embed/${tmdbId}`,
    smashystream: mtype === 'tv' ? `https://embed.smashystream.com/playere.php?tmdb=${tmdbId}&season=${season}&episode=${episode}` : `https://embed.smashystream.com/playere.php?tmdb=${tmdbId}`,
    multiembed: mtype === 'tv' ? `https://multiembed.mov/?video_id=${tmdbId}&tmdb=1&s=${season}&e=${episode}` : `https://multiembed.mov/?video_id=${tmdbId}&tmdb=1`,
    vidsrc_in: mtype === 'tv' ? `https://vidsrc.in/embed/tv/${tmdbId}/${season}/${episode}` : `https://vidsrc.in/embed/movie/${tmdbId}`,
    vidsrc_to: mtype === 'tv' ? `https://vidsrc.to/embed/tv/${tmdbId}/${season}/${episode}` : `https://vidsrc.to/embed/movie/${tmdbId}`,
    videasy: mtype === 'tv' ? `https://player.videasy.net/tv/${tmdbId}/${season}/${episode}` : `https://player.videasy.net/movie/${tmdbId}`
  };

  let initialProv = state.selectedVodProvider || 'twoembed';
  if (!directUrls[initialProv]) initialProv = 'twoembed';
  if (elements.embedPlayer && (!elements.embedPlayer.src || elements.embedPlayer.src === 'about:blank')) {
    elements.embedPlayer.src = directUrls[initialProv];
    setEngineBadge(`Cinema (${initialProv.toUpperCase()})`, '🍿');
  }

  try {
    const res = await fetch(`/api/vod/resolve?id=${encodeURIComponent(tmdbId)}&type=${mtype}&season=${season}&episode=${episode}`);
    const data = await res.json();

    if (data.status === 'ok' && data.servers && data.servers.length > 0) {
      const servers = data.servers;
      const bestOnline = servers.find(s => s.status === 'online') || servers[0];
      const activeKey = state.selectedVodProvider && servers.some(s => s.key === state.selectedVodProvider && s.status === 'online')
        ? state.selectedVodProvider
        : bestOnline.key;

      state.selectedVodProvider = activeKey;
      setEngineBadge(`Cinema (${activeKey.toUpperCase()})`, '🍿');

      if (elements.vodServersStrip) {
        elements.vodServersStrip.innerHTML = servers.map(s => `
          <button class="vod-server-btn ${s.key === activeKey ? 'active' : ''} ${s.status === 'offline' ? 'offline' : ''}" data-key="${s.key}" data-url="${encodeURIComponent(s.url)}" title="${s.error || (s.latency_ms + 'ms')}">
            <span class="ping-dot"></span>
            <span>${s.name.split(' ')[0]}</span>
            <small style="opacity: 0.8; font-size: 0.65rem;">${s.status === 'online' ? (s.latency_ms + 'ms') : 'Off'}</small>
          </button>
        `).join('');
      }

      const activeServer = servers.find(s => s.key === activeKey);
      const chosenUrl = activeServer ? activeServer.url : (directUrls[activeKey] || directUrls.twoembed);
      if (elements.embedPlayer && elements.embedPlayer.src !== chosenUrl) {
        elements.embedPlayer.src = chosenUrl;
      }
      showToast(`⚡ Fonte ativa: ${activeServer ? activeServer.name : activeKey} (${activeServer && activeServer.latency_ms ? activeServer.latency_ms + 'ms' : 'OK'})`);
    }
  } catch (err) {
    if (elements.embedPlayer && !elements.embedPlayer.src) {
      elements.embedPlayer.src = directUrls.twoembed;
    }
  }
}

// Helper universal de fetch com envio automático de token de autenticação
async function apiFetch(url, options = {}) {
  options.headers = options.headers || {};
  const token = localStorage.getItem('iptv_auth_token');
  if (token) {
    options.headers['Authorization'] = `Bearer ${token}`;
  }
  options.credentials = 'same-origin';
  const res = await fetch(url, options);
  if (res.status === 401) {
    if (elements.loginModalOverlay) elements.loginModalOverlay.style.display = 'flex';
    if (elements.userProfileChip) elements.userProfileChip.style.display = 'none';
  }
  return res;
}

// =========================================================================
// NOSSA TV - CATÁLOGO INTELIGENTE E SINCRONIZAÇÃO AUTOMÁTICA
// =========================================================================

function renderTvCatalogData(data, autoPlayFirst = false, selectedTier = 'stable') {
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
    state.channels = processChannels(data.channels || []);
    const tierNames = {
      stable: '🌟 Nossa TV (Estáveis 100%)',
      intermittent: '⚡ Nossa TV (Intermitentes)',
      dormant: '💤 Nossa TV (Inativos)',
      all: '🌐 Nossa TV (Acervo Completo)'
    };
    elements.currentPlaylistTitle.textContent = tierNames[selectedTier] || '🌟 Nossa TV';
    buildCategoryControls(data.categories || []);
    updateHealthStatsBadge();
    applyFilters(true);

    if (autoPlayFirst && !state.activeChannel && state.channels.length > 0) {
      playChannel(state.channels[0]);
    } else if (!state.activeChannel && state.channels.length > 0) {
      updateChannelHeader(state.channels[0]);
    }
  }
}

async function loadTvCatalog(autoPlayFirst = false, tier = null) {
  const selectedTier = tier || state.activeTier || 'stable';
  state.activeTier = selectedTier;

  // Renderização instantânea se já temos os dados desse tier em memória
  if (state.tvCatalog && state.tvCatalog._cachedTier === selectedTier && state.tvCatalog.channels && state.tvCatalog.channels.length > 0) {
    renderTvCatalogData(state.tvCatalog, autoPlayFirst, selectedTier);
  } else {
    elements.channelsGrid.innerHTML = `
      <div style="grid-column: 1 / -1; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 60px 20px; color: var(--text-dim);">
        <div class="spinner-small" style="width: 28px; height: 28px; margin-bottom: 14px;"></div>
        <p style="font-weight: 600;">Carregando canais da Nossa TV...</p>
      </div>
    `;
  }

  try {
    const res = await apiFetch(`/api/tv/catalog?tier=${selectedTier}`);
    const data = await res.json();
    if (data.status === 'ok') {
      data._cachedTier = selectedTier;
      renderTvCatalogData(data, autoPlayFirst, selectedTier);
    } else {
      if (elements.channelsGrid) {
        elements.channelsGrid.innerHTML = `
          <div style="grid-column: 1 / -1; text-align: center; padding: 50px 20px; color: var(--text-dim);">
            <div style="font-size: 2.5rem; margin-bottom: 10px;">⚠️</div>
            <h3>${data.message || 'Não foi possível carregar os canais.'}</h3>
            <p style="font-size: 0.85rem; margin-top: 6px;">Verifique se sua sessão está ativa ou tente novamente.</p>
          </div>
        `;
      }
    }
  } catch (err) {
    console.error('Erro ao carregar catálogo Nossa TV:', err);
    if (!state.tvCatalog || !state.tvCatalog.channels) {
      elements.channelsGrid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 50px 20px; color: var(--text-dim);">
          <div style="font-size: 2.5rem; margin-bottom: 10px;">🔌</div>
          <h3>Falha de conexão com o catálogo da TV</h3>
          <button onclick="loadTvCatalog(false, '${selectedTier}')" class="action-btn primary" style="margin: 14px auto 0 auto;">🔄 Tentar Novamente</button>
        </div>
      `;
    }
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
  if (elements.searchInput) {
    elements.searchInput.value = '';
    elements.searchInput.placeholder = "Buscar filmes, séries, emissoras, 4K, esportes... (Pressione '/' para focar)";
  }
  if (elements.clearSearchBtn) elements.clearSearchBtn.style.display = 'none';

  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.add('active');
  if (elements.sidebarCinemaVodItem) elements.sidebarCinemaVodItem.classList.remove('active');
  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.add('primary');
  if (elements.viewCinemaVodBtn) elements.viewCinemaVodBtn.classList.remove('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.remove('primary');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'flex';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'flex';
  if (elements.vodControlsBar) elements.vodControlsBar.style.display = 'none';

  // Se o player atual era de VOD (iframe), restaura o player de TV
  if (elements.embedPlayer && elements.embedPlayer.style.display === 'block') {
    elements.embedPlayer.style.display = 'none';
    if (elements.video) elements.video.style.display = 'block';
  }

  const navItems = elements.playlistNav.querySelectorAll('.playlist-nav-item');
  navItems.forEach(item => item.classList.remove('active'));

  loadTvCatalog(false, state.activeTier || 'stable');
}

async function checkAuth() {
  try {
    const res = await fetch('/api/auth/me');
    const data = await res.json();
    if (data.status === 'ok' && data.authenticated && data.user) {
      state.currentUser = data.user;
      if (elements.loginModalOverlay) elements.loginModalOverlay.style.display = 'none';
      if (elements.userProfileChip) elements.userProfileChip.style.display = 'flex';
      if (elements.userNameText) elements.userNameText.textContent = `👤 ${data.user.name || data.user.email.split('@')[0]}`;
      return true;
    }
  } catch (e) {}

  if (elements.loginModalOverlay) elements.loginModalOverlay.style.display = 'flex';
  if (elements.userProfileChip) elements.userProfileChip.style.display = 'none';
  return false;
}

// Inicialização Principal Otimizada
document.addEventListener('DOMContentLoaded', async () => {
  applyLayoutMode(state.layoutMode);
  initPaneResizer();
  if (elements.playerEngineSelect) {
    elements.playerEngineSelect.value = state.selectedEngine;
  }
  if (elements.playerBufferSelect) {
    elements.playerBufferSelect.value = state.selectedBuffer;
  }
  initEventListeners();
  loadRecents();
  initKeyboardShortcuts();
  startBufferMonitoring();

  const isAuthed = await checkAuth();
  if (isAuthed) {
    // Carregamento paralelo não-bloqueante
    await Promise.all([
      loadFavorites(),
      loadHealthCache(),
      loadPlaylists(),
      loadTvStatus()
    ]);

    // Carrega Nossa TV uma única vez
    await loadTvCatalog(false, 'stable');
    setInterval(loadTvStatus, 30000);
  }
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

// Redimensionamento Interativo das Caixas (Drag Resizer & Zoom de Cards)
function applyCustomDimensions() {
  if (state.customPlayerWidth) {
    document.documentElement.style.setProperty('--player-custom-width', `${state.customPlayerWidth}px`);
  }
  if (state.customPlayerHeight) {
    document.documentElement.style.setProperty('--player-custom-height', `${state.customPlayerHeight}px`);
  }
}

function applyCardSize(size) {
  state.cardSize = size;
  localStorage.setItem('iptv_card_size', size);
  if (elements.channelsGrid) {
    elements.channelsGrid.classList.remove('size-small', 'size-med', 'size-large');
    elements.channelsGrid.classList.add(`size-${size}`);
  }
  if (elements.cardSizeSmallBtn && elements.cardSizeMedBtn && elements.cardSizeLargeBtn) {
    elements.cardSizeSmallBtn.classList.toggle('active', size === 'small');
    elements.cardSizeMedBtn.classList.toggle('active', size === 'med');
    elements.cardSizeLargeBtn.classList.toggle('active', size === 'large');
  }
}

function initPaneResizer() {
  applyCustomDimensions();
  applyCardSize(state.cardSize);

  if (!elements.paneResizer) return;

  const onPointerDown = (e) => {
    state.isResizing = true;
    elements.paneResizer.classList.add('dragging');
    document.body.style.cursor = state.layoutMode === 'top' ? 'row-resize' : 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const onPointerMove = (e) => {
    if (!state.isResizing) return;

    if (state.layoutMode === 'split') {
      const clientX = e.clientX || (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
      if (!clientX) return;
      const winWidth = window.innerWidth;
      const newWidth = Math.max(280, Math.min(winWidth * 0.75, winWidth - clientX - 18));
      state.customPlayerWidth = Math.round(newWidth);
      document.documentElement.style.setProperty('--player-custom-width', `${state.customPlayerWidth}px`);
    } else {
      const clientY = e.clientY || (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
      if (!clientY) return;
      const containerRect = elements.paneResizer.parentElement.getBoundingClientRect();
      const newHeight = Math.max(160, Math.min(window.innerHeight - 180, clientY - containerRect.top));
      state.customPlayerHeight = Math.round(newHeight);
      document.documentElement.style.setProperty('--player-custom-height', `${state.customPlayerHeight}px`);
    }
  };

  const onPointerUp = () => {
    if (state.isResizing) {
      state.isResizing = false;
      elements.paneResizer.classList.remove('dragging');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      if (state.layoutMode === 'split') {
        localStorage.setItem('iptv_player_width', state.customPlayerWidth);
      } else {
        localStorage.setItem('iptv_player_height', state.customPlayerHeight);
      }
    }
  };

  elements.paneResizer.addEventListener('mousedown', onPointerDown);
  elements.paneResizer.addEventListener('touchstart', onPointerDown, { passive: true });
  window.addEventListener('mousemove', onPointerMove);
  window.addEventListener('touchmove', onPointerMove, { passive: true });
  window.addEventListener('mouseup', onPointerUp);
  window.addEventListener('touchend', onPointerUp);
}

// Registrar Event Listeners
function initEventListeners() {
  // Login e Logout
  if (elements.loginForm) {
    elements.loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = elements.loginEmail.value.trim();
      const password = elements.loginPassword.value;
      if (elements.loginErrorMsg) elements.loginErrorMsg.style.display = 'none';
      if (elements.loginSubmitBtn) {
        elements.loginSubmitBtn.disabled = true;
        elements.loginSubmitBtn.querySelector('span').textContent = 'Entrando...';
      }

      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
        const data = await res.json();
        if (data.status === 'ok' && data.user) {
          state.currentUser = data.user;
          if (data.token) localStorage.setItem('iptv_auth_token', data.token);
          if (elements.loginModalOverlay) elements.loginModalOverlay.style.display = 'none';
          if (elements.userProfileChip) elements.userProfileChip.style.display = 'flex';
          if (elements.userNameText) elements.userNameText.textContent = `👤 ${data.user.name || data.user.email.split('@')[0]}`;
          showToast(`👋 Bem-vindo, ${data.user.name || data.user.email}!`);
          
          await Promise.all([
            loadFavorites(),
            loadHealthCache(),
            loadPlaylists(),
            loadTvStatus()
          ]);
          await loadTvCatalog(false, 'stable');
        } else {
          if (elements.loginErrorMsg) {
            elements.loginErrorMsg.textContent = data.message || 'Credenciais inválidas';
            elements.loginErrorMsg.style.display = 'block';
          }
        }
      } catch (err) {
        if (elements.loginErrorMsg) {
          elements.loginErrorMsg.textContent = 'Erro ao conectar ao servidor';
          elements.loginErrorMsg.style.display = 'block';
        }
      } finally {
        if (elements.loginSubmitBtn) {
          elements.loginSubmitBtn.disabled = false;
          elements.loginSubmitBtn.querySelector('span').textContent = 'Entrar no App';
        }
      }
    });
  }

  if (elements.logoutBtn) {
    elements.logoutBtn.addEventListener('click', async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST' });
      } catch (e) {}
      localStorage.removeItem('iptv_auth_token');
      state.currentUser = null;
      if (elements.loginModalOverlay) elements.loginModalOverlay.style.display = 'flex';
      if (elements.userProfileChip) elements.userProfileChip.style.display = 'none';
      showToast('Sessão finalizada com sucesso');
    });
  }

  // Navegação Principal Nossa TV
  if (elements.brandHomeBtn) {
    elements.brandHomeBtn.addEventListener('click', showNossaTv);
  }
  if (elements.viewNossaTvBtn) {
    elements.viewNossaTvBtn.addEventListener('click', showNossaTv);
  }
  if (elements.viewCinemaVodBtn) {
    elements.viewCinemaVodBtn.addEventListener('click', showCinemaVod);
  }
  if (elements.sidebarNossaTvItem) {
    elements.sidebarNossaTvItem.addEventListener('click', showNossaTv);
  }
  if (elements.sidebarCinemaVodItem) {
    elements.sidebarCinemaVodItem.addEventListener('click', showCinemaVod);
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

  // Seletor de Servidor VOD Interativo com Ping
  if (elements.vodServersStrip) {
    elements.vodServersStrip.addEventListener('click', (e) => {
      const btn = e.target.closest('.vod-server-btn');
      if (!btn) return;
      const key = btn.getAttribute('data-key');
      const url = decodeURIComponent(btn.getAttribute('data-url'));
      state.selectedVodProvider = key;
      localStorage.setItem('iptv_vod_provider', key);

      elements.vodServersStrip.querySelectorAll('.vod-server-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      if (elements.embedPlayer && url) {
        elements.embedPlayer.src = url;
        setEngineBadge(`Cinema (${key.toUpperCase()})`, '🍿');
        showToast(`🔄 Alternado para: ${btn.textContent.trim()}`);
      }
    });
  }

  // Seletores de Temporada e Episódio
  if (elements.vodSeasonSelect) {
    elements.vodSeasonSelect.addEventListener('change', (e) => {
      state.selectedSeason = parseInt(e.target.value) || 1;
      if (state.activeVodItem) {
        loadEmbedStream(state.activeVodItem);
      }
    });
  }

  if (elements.vodEpisodeSelect) {
    elements.vodEpisodeSelect.addEventListener('change', (e) => {
      state.selectedEpisode = parseInt(e.target.value) || 1;
      if (state.activeVodItem) {
        loadEmbedStream(state.activeVodItem);
      }
    });
  }

  // Seletor de Engine
  if (elements.playerEngineSelect) {
    elements.playerEngineSelect.addEventListener('change', (e) => {
      state.selectedEngine = e.target.value;
      localStorage.setItem('iptv_engine', state.selectedEngine);
      showToast(`⚙️ Modo de reprodução alterado para: ${e.target.options[e.target.selectedIndex].text}`);
      if (state.activeChannel && !state.activeChannel.isVod) {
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
      if (state.activeChannel && !state.activeChannel.isVod) {
        playChannel(state.activeChannel);
      }
    });
  }

  // Botões de Tela Cheia Nativos (Imunes a Anúncios de Iframes)
  if (elements.fullscreenBtn) {
    elements.fullscreenBtn.addEventListener('click', toggleVideoFullscreen);
  }
  if (elements.vodFullscreenBtn) {
    elements.vodFullscreenBtn.addEventListener('click', toggleVideoFullscreen);
  }
  if (elements.floatingFullscreenBtn) {
    elements.floatingFullscreenBtn.addEventListener('click', toggleVideoFullscreen);
  }
  if (elements.videoWrapper) {
    elements.videoWrapper.addEventListener('dblclick', (e) => {
      if (e.target.closest('button') || e.target.closest('select')) return;
      toggleVideoFullscreen();
    });
  }

  // Listeners de Buffer e Controle no elemento Video
  if (elements.video) {
    elements.video.addEventListener('pause', () => {
      if (state.hlsInstance) {
        // Garante que o HLS.js continua buscando e enchendo o buffer mesmo quando o vídeo está pausado!
        state.hlsInstance.startLoad(-1);
      }
      updateBufferHealth();
    });
    elements.video.addEventListener('play', () => {
      if (state.hlsInstance) {
        state.hlsInstance.startLoad();
      }
      updateBufferHealth();
    });
    elements.video.addEventListener('timeupdate', updateBufferHealth);
    elements.video.addEventListener('progress', updateBufferHealth);
  }

  // Botão de Proporção de Tela
  if (elements.aspectRatioBtn) {
    elements.aspectRatioBtn.addEventListener('click', cycleAspectRatio);
  }

  // Picture in Picture
  if (elements.pipBtn) {
    elements.pipBtn.addEventListener('click', togglePictureInPicture);
  }

  // Busca Inteligente com Debounce (120ms)
  elements.searchInput.addEventListener('input', (e) => {
    state.searchQuery = normalizeText(e.target.value);
    elements.clearSearchBtn.style.display = e.target.value ? 'block' : 'none';
    if (state.searchDebounceTimer) clearTimeout(state.searchDebounceTimer);
    state.searchDebounceTimer = setTimeout(() => {
      if (state.mode === 'cinema_vod') {
        if (state.searchQuery) searchCinemaVod(e.target.value);
        else showCinemaVod();
      } else {
        applyFilters();
      }
    }, 150);
  });

  elements.clearSearchBtn.addEventListener('click', () => {
    elements.searchInput.value = '';
    state.searchQuery = '';
    elements.clearSearchBtn.style.display = 'none';
    if (state.mode === 'cinema_vod') showCinemaVod();
    else applyFilters();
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

  // Filtros de Categoria (Pills com Delegação de Eventos)
  if (elements.categoryPills) {
    elements.categoryPills.addEventListener('click', (e) => {
      const btn = e.target.closest('.pill-btn');
      if (!btn) return;
      state.activeCategory = btn.getAttribute('data-category') || 'all';
      if (elements.categorySelect) {
        elements.categorySelect.value = state.activeCategory;
      }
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

  // Delegação de Cliques no Grid de Canais / Cinema VOD
  elements.channelsGrid.addEventListener('click', (e) => {
    const card = e.target.closest('.channel-card');
    if (!card) return;

    const encodedUrl = card.getAttribute('data-url');
    const url = decodeURIComponent(encodedUrl);
    const channel = state.filteredChannels.find(c => c.url === url) || state.channels.find(c => c.url === url);
    if (!channel) return;

    if (e.target.closest('.channel-card-fav-btn')) {
      e.stopPropagation();
      toggleFavorite(channel);
      return;
    }
    if (e.target.closest('.btn-card-info')) {
      e.stopPropagation();
      openVodDetails(channel);
      return;
    }
    if (e.target.closest('.btn-card-mpv')) {
      e.stopPropagation();
      launchMpv(channel);
      return;
    }

    if (channel.isVod || state.mode === 'cinema_vod') {
      playVodItem(channel);
    } else {
      playChannel(channel);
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
    if (state.activeChannel && !state.activeChannel.isVod) playWithHls(state.activeChannel, true);
  });

  elements.tryTranscodeBtn.addEventListener('click', () => {
    if (state.activeChannel && !state.activeChannel.isVod) playWithTranscoder(state.activeChannel);
  });

  elements.copyStreamUrlBtn.addEventListener('click', () => {
    if (state.activeChannel) {
      navigator.clipboard.writeText(state.activeChannel.url);
      showToast('📋 Link copiado!');
    }
  });

  elements.reloadStreamBtn.addEventListener('click', () => {
    if (state.activeChannel) {
      if (state.activeChannel.isVod) playVodItem(state.activeChannel);
      else playChannel(state.activeChannel);
    }
  });

  // Modos de Exibição (Grid vs Lista)
  elements.gridModeBtn.addEventListener('click', () => {
    state.viewMode = 'grid';
    elements.gridModeBtn.classList.add('active');
    elements.listModeBtn.classList.remove('active');
    elements.channelsGrid.className = `channels-grid grid-mode size-${state.cardSize}`;
  });

  elements.listModeBtn.addEventListener('click', () => {
    state.viewMode = 'list';
    elements.listModeBtn.classList.add('active');
    elements.gridModeBtn.classList.remove('active');
    elements.channelsGrid.className = 'channels-grid list-mode';
  });

  // Alternadores de Tamanho dos Cards (P / M / G)
  if (elements.cardSizeSmallBtn) {
    elements.cardSizeSmallBtn.addEventListener('click', () => applyCardSize('small'));
  }
  if (elements.cardSizeMedBtn) {
    elements.cardSizeMedBtn.addEventListener('click', () => applyCardSize('med'));
  }
  if (elements.cardSizeLargeBtn) {
    elements.cardSizeLargeBtn.addEventListener('click', () => applyCardSize('large'));
  }

  // Alternar Visibilidade dos Filtros (Maximizar Altura da Grade de Canais)
  if (elements.toggleFiltersBtn && elements.channelsToolbar) {
    const isFiltersCollapsed = localStorage.getItem('iptv_filters_collapsed') === 'true';
    if (isFiltersCollapsed) {
      elements.channelsToolbar.classList.add('collapsed');
      elements.toggleFiltersBtn.classList.add('collapsed');
    }
    elements.toggleFiltersBtn.addEventListener('click', () => {
      const isCollapsed = elements.channelsToolbar.classList.toggle('collapsed');
      elements.toggleFiltersBtn.classList.toggle('collapsed', isCollapsed);
      localStorage.setItem('iptv_filters_collapsed', isCollapsed);
      showToast(isCollapsed ? '🔼 Filtros recolhidos (+ espaço para a grade de canais)' : '🔽 Painel de filtros expandido');
    });
  }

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

  // Histórico / Recentes
  if (elements.sidebarRecentsItem) {
    elements.sidebarRecentsItem.addEventListener('click', showRecentsList);
  }

  // Atalhos de Teclado Modal
  if (elements.shortcutsBtn) {
    elements.shortcutsBtn.addEventListener('click', openShortcutsModal);
  }
  if (elements.closeShortcutsBtn) {
    elements.closeShortcutsBtn.addEventListener('click', () => {
      if (elements.shortcutsModal) elements.shortcutsModal.style.display = 'none';
    });
  }
  if (elements.closeShortcutsFooterBtn) {
    elements.closeShortcutsFooterBtn.addEventListener('click', () => {
      if (elements.shortcutsModal) elements.shortcutsModal.style.display = 'none';
    });
  }
  if (elements.closeVodDetailsBtn) {
    elements.closeVodDetailsBtn.addEventListener('click', () => {
      if (elements.vodDetailsModal) elements.vodDetailsModal.style.display = 'none';
    });
  }

  // Barra de Navegação Inferior para Smartphones (< 768px)
  if (elements.mobileBottomNav) {
    elements.mobileBottomNav.addEventListener('click', (e) => {
      const btn = e.target.closest('.mobile-nav-item');
      if (!btn) return;
      elements.mobileBottomNav.querySelectorAll('.mobile-nav-item').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.getAttribute('data-target');
      if (target === 'tv') showNossaTv();
      else if (target === 'vod') showCinemaVod();
      else if (target === 'favorites') showFavoritesList();
      else if (target === 'recents') showRecentsList();
      else if (target === 'search') {
        if (elements.searchInput) {
          elements.searchInput.focus();
          elements.searchInput.scrollIntoView({ behavior: 'smooth' });
        }
      }
    });
  }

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

  // Monitor de buffer no elemento de vídeo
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
  if (!elements.video || !elements.video.buffered || elements.video.buffered.length === 0) {
    if (elements.bufferHealthBadge && (!state.activeChannel || state.activeChannel.isVod)) {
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
    const isPaused = elements.video.paused;
    const pauseTag = isPaused ? ' ⏸️' : '';
    elements.bufferHealthBadge.textContent = `🛡️ Buffer: ${bufferAhead.toFixed(1)}s${pauseTag}`;
    elements.bufferHealthBadge.className = 'badge-buffer';
    if (bufferAhead >= 15) {
      elements.bufferHealthBadge.classList.add('green');
    } else if (bufferAhead >= 5) {
      elements.bufferHealthBadge.classList.add('yellow');
    } else {
      elements.bufferHealthBadge.classList.add('red');
    }
  }
}

// =========================================================================
// HEALTH CHECK O(1) & MONITORAMENTO DE STATUS DOS STREAMS
// =========================================================================

async function loadHealthCache() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    if (data.status === 'ok' && data.health) {
      state.healthMap = data.health;
      const map = new Map();
      for (const k in data.health) {
        const entry = data.health[k];
        if (entry && entry.url) {
          map.set(entry.url, entry);
        }
      }
      state.healthMapByUrl = map;
    }
  } catch (e) {}
}

function getChannelHealth(url) {
  if (!url) return null;
  return state.healthMapByUrl.get(url) || null;
}

function updateHealthStatsBadge() {
  let onlineCount = 0;
  let offlineCount = 0;
  const healthMap = state.healthMapByUrl;
  const channels = state.channels;
  const len = channels.length;

  for (let i = 0; i < len; i++) {
    const h = healthMap.get(channels[i].url);
    if (h) {
      if (h.status === 'online' || h.status === 'slow') onlineCount++;
      else if (h.status === 'offline') offlineCount++;
    }
  }

  if (elements.onlineCountText) elements.onlineCountText.textContent = `${onlineCount} Online`;
  if (elements.offlineCountText) elements.offlineCountText.textContent = `${offlineCount} Offline`;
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

        if (!s.is_running || s.percent >= 100) {
          clearInterval(state.scanInterval);
          state.scanInterval = null;
          state.isScanning = false;
          elements.startHealthScanBtn.disabled = false;
          elements.startHealthScanBtn.classList.remove('scanning');
          
          await loadHealthCache();
          updateHealthStatsBadge();
          applyFilters(false);
          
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
  const wrapper = elements.videoWrapper || document.getElementById('videoWrapper');
  if (!wrapper) return;

  const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);

  if (!isFs) {
    if (wrapper.requestFullscreen) {
      wrapper.requestFullscreen().catch(() => {});
    } else if (wrapper.webkitRequestFullscreen) {
      wrapper.webkitRequestFullscreen();
    } else if (wrapper.mozRequestFullScreen) {
      wrapper.mozRequestFullScreen();
    } else if (wrapper.msRequestFullscreen) {
      wrapper.msRequestFullscreen();
    }
    showToast('⛶ Tela Cheia Ativada (Pressione ESC ou F para sair)');
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (document.webkitExitFullscreen) {
      document.webkitExitFullscreen();
    } else if (document.mozCancelFullScreen) {
      document.mozCancelFullScreen();
    } else if (document.msExitFullscreen) {
      document.msExitFullscreen();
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
  const fragment = document.createDocumentFragment();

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

    fragment.appendChild(item);
  });

  elements.playlistNav.appendChild(fragment);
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
  elements.searchInput.placeholder = "Buscar filmes, séries, emissoras, 4K, esportes... (Pressione '/' para focar)";
  elements.clearSearchBtn.style.display = 'none';

  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.remove('active');
  if (elements.sidebarCinemaVodItem) elements.sidebarCinemaVodItem.classList.remove('active');
  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.remove('primary');
  if (elements.viewCinemaVodBtn) elements.viewCinemaVodBtn.classList.remove('primary');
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
      state.channels = processChannels(data.channels || []);
      buildCategoryControls();
      updateHealthStatsBadge();
      applyFilters();

      if (!state.activeChannel && state.channels.length > 0) {
        updateChannelHeader(state.channels[0]);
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
// FILTROS, CATEGORIAS, ORDENAÇÃO E BUSCA O(N)
// =========================================================================

function buildCategoryControls(predefinedCategories = null) {
  const categoryCounts = {};
  const channels = state.channels;
  const len = channels.length;

  for (let i = 0; i < len; i++) {
    const cat = channels[i].category || 'Geral';
    categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
  }

  let sortedCats;
  if (predefinedCategories && predefinedCategories.length > 0) {
    sortedCats = predefinedCategories.filter(c => categoryCounts[c] || true);
  } else {
    sortedCats = Object.keys(categoryCounts).sort();
  }
  
  // 1. Dropdown
  let selectHtml = `<option value="all">📂 Todas as Categorias (${len})</option>`;
  for (let i = 0; i < sortedCats.length; i++) {
    const cat = sortedCats[i];
    const count = categoryCounts[cat] || 0;
    const isSelected = state.activeCategory === cat ? 'selected' : '';
    selectHtml += `<option value="${cat}" ${isSelected}>${cat} (${count})</option>`;
  }
  elements.categorySelect.innerHTML = selectHtml;

  // 2. Pílulas Rápidas
  let pillsHtml = `<button class="pill-btn ${state.activeCategory === 'all' ? 'active' : ''}" data-category="all">Todos (${len})</button>`;
  for (let i = 0; i < sortedCats.length; i++) {
    const cat = sortedCats[i];
    const count = categoryCounts[cat] || 0;
    const isActive = state.activeCategory === cat ? 'active' : '';
    pillsHtml += `<button class="pill-btn ${isActive}" data-category="${cat}">${cat} (${count})</button>`;
  }
  elements.categoryPills.innerHTML = pillsHtml;
}

function updatePillsActiveState() {
  const buttons = elements.categoryPills.querySelectorAll('.pill-btn');
  buttons.forEach(btn => {
    const cat = btn.getAttribute('data-category');
    if (cat === state.activeCategory) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
}

function applyFilters(resetScroll = true) {
  const list = state.isFavoritesMode ? state.favorites : state.channels;
  const activeCategory = state.activeCategory;
  const activeQuality = state.activeQuality;
  const hideOffline = state.hideOffline;
  const searchQuery = state.searchQuery;
  const healthMap = state.healthMapByUrl;

  const result = [];
  const tokens = searchQuery ? searchQuery.split(/\s+/).filter(t => t.length > 0) : null;
  const numTokens = tokens ? tokens.length : 0;
  const targetQuality = activeQuality !== 'all' ? activeQuality.toUpperCase() : null;

  for (let i = 0; i < list.length; i++) {
    const c = list[i];

    // 1. Categoria
    if (activeCategory !== 'all' && c.category && !c.category.includes(activeCategory)) {
      continue;
    }

    // 2. Qualidade
    if (targetQuality && !c.isVod) {
      const nameUpper = (c.name || '').toUpperCase();
      const resUpper = (c.resolution || '').toUpperCase();
      let match = false;
      if (targetQuality === '4K') match = resUpper.includes('4K') || nameUpper.includes('4K') || nameUpper.includes('UHD');
      else if (targetQuality === 'FHD') match = resUpper.includes('1080') || resUpper.includes('FHD') || nameUpper.includes('FHD') || nameUpper.includes('1080');
      else if (targetQuality === 'HD') match = resUpper.includes('720') || resUpper.includes('HD') || nameUpper.includes('720') || nameUpper.includes(' HD');
      else if (targetQuality === 'SD') match = resUpper.includes('SD') || resUpper.includes('480') || nameUpper.includes('SD');
      else match = true;
      if (!match) continue;
    }

    // 3. Ocultar Offline (apenas para canais ao vivo)
    if (hideOffline && !c.isVod) {
      const h = healthMap.get(c.url);
      if (h && h.status === 'offline') {
        continue;
      }
    }

    // 4. Busca Multitermo
    if (numTokens > 0) {
      const s = c._searchStr || '';
      let matchAll = true;
      for (let t = 0; t < numTokens; t++) {
        if (!s.includes(tokens[t])) {
          matchAll = false;
          break;
        }
      }
      if (!matchAll) continue;
    }

    result.push(c);
  }

  // 5. Ordenação
  if (state.sortBy === 'name_asc') {
    result.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  } else if (state.sortBy === 'name_desc') {
    result.sort((a, b) => b.name.localeCompare(a.name, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  } else if (state.sortBy === 'speed') {
    result.sort((a, b) => {
      const ha = healthMap.get(a.url);
      const hb = healthMap.get(b.url);
      const lata = ha && ha.status === 'online' ? ha.latency_ms : 99999;
      const latb = hb && hb.status === 'online' ? hb.latency_ms : 99999;
      return lata - latb;
    });
  } else if (state.sortBy === 'quality') {
    result.sort((a, b) => (b._qWeight || 1) - (a._qWeight || 1));
  }

  state.filteredChannels = result;
  if (elements.channelsCountBadge) {
    elements.channelsCountBadge.textContent = `${result.length} ${result.length === 1 ? 'título' : 'títulos'}`;
  }
  if (elements.visibleCountNumber) {
    elements.visibleCountNumber.textContent = result.length;
  }

  state.renderedCount = 0;
  elements.channelsGrid.innerHTML = '';
  if (resetScroll && elements.channelsScrollContainer) {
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

  if (state.filteredChannels.length === 0) {
    elements.channelsGrid.innerHTML = `
      <div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px; color: var(--text-dim);">
        <div style="font-size: 3rem; margin-bottom: 12px;">🔍</div>
        <h3>Nenhum título encontrado com os filtros atuais</h3>
        <p style="font-size: 0.9rem; margin-top: 6px;">Tente digitar outro nome na barra de busca.</p>
      </div>
    `;
    elements.loadingMoreSentinel.style.display = 'none';
    return;
  }

  const nextBatch = state.filteredChannels.slice(state.renderedCount, state.renderedCount + state.batchSize);
  const cardsHtml = [];
  const healthMap = state.healthMapByUrl;
  const activeUrl = state.activeChannel ? state.activeChannel.url : '';

  for (let i = 0; i < nextBatch.length; i++) {
    const channel = nextBatch[i];
    const isFav = isChannelFavorite(channel);
    const isActive = activeUrl === channel.url;
    const isVod = channel.isVod || state.mode === 'cinema_vod';
    const health = isVod ? null : healthMap.get(channel.url);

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

    let ratingBadgeHtml = '';
    if (channel.rating) {
      ratingBadgeHtml = `<span class="badge-rating" title="Nota TMDB">⭐ ${channel.rating}</span>`;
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

    const cardClass = `channel-card ${isVod ? 'card-vod' : ''} ${isActive ? 'active' : ''} ${health && health.status === 'offline' ? 'card-offline' : ''}`;
    const logoImg = channel.poster || channel.logo;
    const logoHtml = logoImg
      ? `<img src="${logoImg}" alt="${channel.name}" loading="lazy" onerror="this.style.display='none'; if (this.nextElementSibling) this.nextElementSibling.style.display='block';">`
      : '';
    const logoFallbackDisplay = logoImg ? 'display:none;' : '';

    const overviewHtml = channel.overview && channel.overview !== "Sinopse não disponível em português."
      ? `<div class="overview-snippet">${channel.overview}</div>`
      : '';

    cardsHtml.push(`
      <div class="${cardClass}" data-url="${encodeURIComponent(channel.url)}">
        <div class="channel-card-top">
          <div class="channel-card-logo-box">
            ${logoHtml}
            <span style="font-size: 1.4rem; ${logoFallbackDisplay}">${isVod ? '🍿' : '📺'}</span>
          </div>
          <button class="channel-card-fav-btn ${isFav ? 'is-fav' : ''}" title="${isFav ? 'Remover dos favoritos' : 'Favoritar'}">
            ${isFav ? '⭐' : '☆'}
          </button>
        </div>
        <div class="channel-card-info">
          <div class="channel-card-name" title="${channel.name}">${channel.name} ${channel.year ? `<small style="font-weight: normal; color: var(--text-dim);">(${channel.year})</small>` : ''}</div>
          <div class="channel-card-meta">
            <span class="channel-card-cat">${channel.category || 'Geral'}</span>
            ${channel.resolution ? `<span class="channel-card-res">${channel.resolution}</span>` : ''}
            ${ratingBadgeHtml}
            ${tierBadgeHtml}
            ${sourcesBadgeHtml}
            ${healthBadgeHtml}
          </div>
          ${overviewHtml}
        </div>
        <div class="channel-card-quick-mpv">
          ${isVod ? `<button class="btn-card-info" title="Ver Detalhes e Sinopse">ℹ️ Info</button>` : ''}
          <button class="btn-card-mpv" title="${isVod ? 'Assistir On-Demand' : 'Abrir no MPV'}">
            <span>${isVod ? '▶ Assistir' : '🚀 MPV'}</span>
          </button>
        </div>
      </div>
    `);
  }

  elements.channelsGrid.insertAdjacentHTML('beforeend', cardsHtml.join(''));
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
    try {
      state.hlsInstance.destroy();
    } catch (e) {}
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

  if (elements.embedPlayer) {
    elements.embedPlayer.src = 'about:blank';
    elements.embedPlayer.style.display = 'none';
  }
  if (elements.vodControlsBar) {
    elements.vodControlsBar.style.display = 'none';
  }

  if (elements.video) {
    elements.video.style.display = 'block';
    elements.video.removeAttribute('src');
    elements.video.load();
    elements.video.removeAttribute('poster');
  }

  if (elements.audioVisualizer) elements.audioVisualizer.style.display = 'none';
  if (elements.bufferHealthBadge) elements.bufferHealthBadge.style.display = 'none';
}

function updateChannelHeader(channel) {
  elements.currentChannelName.textContent = channel.name || channel.title;
  elements.currentChannelCategory.textContent = channel.category || 'Geral';
  elements.streamUrlText.textContent = channel.url || 'Transmissão On-Demand';
  
  if (channel.isVod) {
    elements.liveBadge.style.display = 'none';
  } else {
    elements.liveBadge.style.display = 'flex';
  }
  
  if (channel.resolution) {
    elements.qualityBadge.textContent = channel.resolution;
    elements.qualityBadge.style.display = 'inline-block';
  } else if (channel.rating) {
    elements.qualityBadge.textContent = `⭐ ${channel.rating}`;
    elements.qualityBadge.style.display = 'inline-block';
  } else {
    elements.qualityBadge.style.display = 'none';
  }

  const health = channel.isVod ? null : getChannelHealth(channel.url);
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

  const logoImg = channel.poster || channel.logo;
  if (logoImg) {
    elements.currentChannelLogo.src = logoImg;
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

  const prevActive = elements.channelsGrid.querySelector('.channel-card.active');
  if (prevActive) prevActive.classList.remove('active');

  const currentCard = elements.channelsGrid.querySelector(`.channel-card[data-url="${CSS.escape(encodeURIComponent(channel.url))}"]`);
  if (currentCard) currentCard.classList.add('active');
}

function setEngineBadge(engineName, icon = '⚡') {
  state.activeEngineName = engineName;
  if (elements.engineBadge) {
    elements.engineBadge.textContent = `${icon} ${engineName}`;
  }
}

function playChannel(channel) {
  state.activeChannel = channel;
  state.activeVodItem = null;
  stopCurrentPlayer();
  updateChannelHeader(channel);
  saveToRecents(channel);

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

  const profile = BUFFER_PROFILES[state.selectedBuffer] || BUFFER_PROFILES.max;

  if (Hls.isSupported()) {
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: profile.hls.backBufferLength || 180,
      maxBufferLength: profile.hls.maxBufferLength,
      maxMaxBufferLength: profile.hls.maxMaxBufferLength,
      maxBufferSize: profile.hls.maxBufferSize,
      liveSyncDurationCount: profile.hls.liveSyncDurationCount,
      liveMaxLatencyDurationCount: profile.hls.liveMaxLatencyDurationCount,
      liveDurationInfinity: true, // Trata live stream como timeline DVR contínua: NUNCA pula pra frente sozinho!
      maxBufferHole: profile.hls.maxBufferHole,
      highBufferWatchdogPeriod: 3,
      nudgeOffset: 0.15,
      nudgeMaxRetry: 5,
      fragLoadingMaxRetry: 8,
      fragLoadingRetryDelay: 500,
      fragLoadingMaxRetryTimeout: 10000,
      manifestLoadingMaxRetry: 6,
      manifestLoadingRetryDelay: 500,
      autoStartLoad: true,
      startFragPrefetch: true
    });
    state.hlsInstance = hls;

    hls.loadSource(streamUrl);
    hls.attachMedia(elements.video);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      elements.statusOverlay.style.display = 'none';
      elements.video.play().catch(() => {});
      monitorVideoTracks(channel);
    });

    // Atualiza medidor de buffer em tempo real conforme fragmentos são baixados
    hls.on(Hls.Events.BUFFER_APPENDED, updateBufferHealth);
    hls.on(Hls.Events.FRAG_BUFFERED, updateBufferHealth);

    let hlsNetworkRetryCount = 0;
    hls.on(Hls.Events.ERROR, (event, data) => {
      console.warn('Hls.js Event Error:', data.type, data.details);
      if (data.fatal) {
        switch (data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            hlsNetworkRetryCount++;
            if (hlsNetworkRetryCount <= 3 && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_ERROR && data.details !== Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT) {
              hls.startLoad();
            } else {
              showToast('🔄 Otimizando reprodução via Transcoder FFmpeg...');
              playWithTranscoder(channel);
            }
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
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
  showToast(`🚀 Abrindo "${channel.name || channel.title}" no MPV (WSLg)...`);
  try {
    const res = await fetch('/api/play-mpv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: channel.url, name: channel.name || channel.title })
    });
    const data = await res.json();
    if (data.status === 'ok') {
      showToast(`🎬 MPV aberto para ${channel.name || channel.title}!`);
    } else {
      showToast(`❌ Erro MPV: ${data.error}`);
    }
  } catch (err) {
    showToast(`❌ Falha ao acionar MPV.`);
  }
}

// =========================================================================
// HISTÓRICO DE REPRODUÇÃO & CONTINUAR ASSISTINDO (RECENTS)
// =========================================================================
function loadRecents() {
  try {
    const raw = localStorage.getItem('iptv_recents');
    state.recents = raw ? JSON.parse(raw) : [];
    updateRecentsBadge();
  } catch (e) {
    state.recents = [];
  }
}

function updateRecentsBadge() {
  if (elements.sidebarRecentsCount) {
    elements.sidebarRecentsCount.textContent = state.recents.length > 0 ? `${state.recents.length} títulos` : 'Histórico vazio';
  }
}

function saveToRecents(item) {
  if (!item || !item.url) return;
  try {
    let recents = state.recents || [];
    recents = recents.filter(r => r.url !== item.url && (item.id ? r.id !== item.id : true));
    const entry = {
      id: item.id,
      name: item.name || item.title,
      url: item.url,
      poster: item.poster || item.logo,
      logo: item.logo || item.poster,
      category: item.category || (item.isVod ? 'Cinema VOD' : 'Geral'),
      isVod: !!item.isVod,
      type: item.type || (item.isVod ? 'movie' : 'channel'),
      overview: item.overview || '',
      rating: item.rating || '',
      year: item.year || '',
      lastWatched: Date.now()
    };
    recents.unshift(entry);
    if (recents.length > 40) recents.pop();
    state.recents = recents;
    localStorage.setItem('iptv_recents', JSON.stringify(recents));
    updateRecentsBadge();
  } catch (e) {}
}

function showRecentsList() {
  state.mode = 'recents';
  state.isFavoritesMode = false;
  
  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.remove('active');
  if (elements.sidebarCinemaVodItem) elements.sidebarCinemaVodItem.classList.remove('active');
  if (elements.sidebarRecentsItem) elements.sidebarRecentsItem.classList.add('active');
  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.remove('primary');
  if (elements.viewCinemaVodBtn) elements.viewCinemaVodBtn.classList.remove('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.remove('primary');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'none';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'none';

  const navItems = elements.playlistNav.querySelectorAll('.playlist-nav-item');
  navItems.forEach(item => item.classList.remove('active'));

  elements.currentPlaylistTitle.textContent = '🕒 Recentes & Continuar Assistindo';
  elements.channelsCountBadge.textContent = `${state.recents.length} títulos`;
  
  if (state.recents.length === 0) {
    elements.channelsGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; padding: 60px 20px; text-align: center;">
        <span style="font-size: 3rem;">🕒</span>
        <h3 style="margin-top: 12px;">Nenhum item recente no histórico</h3>
        <p style="color: var(--text-dim); margin-top: 6px;">Os canais e filmes que você assistir aparecerão aqui automaticamente.</p>
      </div>
    `;
    elements.loadingMoreSentinel.style.display = 'none';
    return;
  }

  processChannels(state.recents.map(r => ({ ...r })));
  buildCategoryControls(Array.from(new Set(state.channels.map(c => c.category).filter(Boolean))));
  applyFilters();
}

// =========================================================================
// OSD HUD (FEEDBACK VISUAL NA TELA) & ATALHOS DE TECLADO
// =========================================================================
let osdTimer = null;
function showPlayerOsd(icon, text) {
  if (!elements.playerOsdNotification) return;
  if (elements.playerOsdIcon) elements.playerOsdIcon.textContent = icon;
  if (elements.playerOsdText) elements.playerOsdText.textContent = text;
  
  elements.playerOsdNotification.style.display = 'flex';
  void elements.playerOsdNotification.offsetWidth;
  elements.playerOsdNotification.classList.add('active');
  
  if (osdTimer) clearTimeout(osdTimer);
  osdTimer = setTimeout(() => {
    elements.playerOsdNotification.classList.remove('active');
    setTimeout(() => {
      if (!elements.playerOsdNotification.classList.contains('active')) {
        elements.playerOsdNotification.style.display = 'none';
      }
    }, 250);
  }, 1400);
}

function initKeyboardShortcuts() {
  window.addEventListener('keydown', (e) => {
    const activeEl = document.activeElement;
    const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');

    if (e.key === 'Escape') {
      closeAllModals();
      return;
    }

    if (isInput) return;

    switch (e.key) {
      case ' ':
      case 'k':
      case 'K':
        e.preventDefault();
        if (elements.video && elements.video.style.display !== 'none') {
          if (elements.video.paused) {
            elements.video.play().catch(() => {});
            showPlayerOsd('▶', 'Reproduzindo');
          } else {
            elements.video.pause();
            showPlayerOsd('⏸', 'Pausado');
          }
        }
        break;

      case 'f':
      case 'F':
        e.preventDefault();
        toggleVideoFullscreen();
        showPlayerOsd('⛶', 'Tela Cheia');
        break;

      case 'm':
      case 'M':
        e.preventDefault();
        if (elements.video && elements.video.style.display !== 'none') {
          elements.video.muted = !elements.video.muted;
          showPlayerOsd(elements.video.muted ? '🔇' : '🔊', elements.video.muted ? 'Mudo Ativado' : 'Som Ativado');
        }
        break;

      case 'ArrowUp':
        e.preventDefault();
        if (elements.video && elements.video.style.display !== 'none') {
          elements.video.volume = Math.min(1, elements.video.volume + 0.05);
          elements.video.muted = false;
          showPlayerOsd('🔊', `Volume: ${Math.round(elements.video.volume * 100)}%`);
        }
        break;

      case 'ArrowDown':
        e.preventDefault();
        if (elements.video && elements.video.style.display !== 'none') {
          elements.video.volume = Math.max(0, elements.video.volume - 0.05);
          showPlayerOsd(elements.video.volume === 0 ? '🔇' : '🔉', `Volume: ${Math.round(elements.video.volume * 100)}%`);
        }
        break;

      case 'ArrowLeft':
        e.preventDefault();
        if (elements.video && elements.video.style.display !== 'none') {
          elements.video.currentTime = Math.max(0, elements.video.currentTime - 10);
          showPlayerOsd('⏪', '-10s');
        }
        break;

      case 'ArrowRight':
        e.preventDefault();
        if (elements.video && elements.video.style.display !== 'none') {
          elements.video.currentTime += 10;
          showPlayerOsd('⏩', '+10s');
        }
        break;

      case '[':
        e.preventDefault();
        playPreviousChannel();
        break;

      case ']':
        e.preventDefault();
        playNextChannel();
        break;

      case '/':
        e.preventDefault();
        if (elements.searchInput) {
          elements.searchInput.focus();
          elements.searchInput.select();
        }
        break;

      case '?':
        e.preventDefault();
        openShortcutsModal();
        break;
    }
  });
}

function playNextChannel() {
  if (!state.filteredChannels || state.filteredChannels.length === 0) return;
  const currentIdx = state.filteredChannels.findIndex(c => c.url === (state.activeChannel && state.activeChannel.url));
  const nextIdx = (currentIdx + 1) % state.filteredChannels.length;
  const nextChannel = state.filteredChannels[nextIdx];
  if (nextChannel) {
    showPlayerOsd('⏭️', nextChannel.name);
    if (nextChannel.isVod) playVodItem(nextChannel);
    else playChannel(nextChannel);
  }
}

function playPreviousChannel() {
  if (!state.filteredChannels || state.filteredChannels.length === 0) return;
  const currentIdx = state.filteredChannels.findIndex(c => c.url === (state.activeChannel && state.activeChannel.url));
  const prevIdx = (currentIdx - 1 + state.filteredChannels.length) % state.filteredChannels.length;
  const prevChannel = state.filteredChannels[prevIdx];
  if (prevChannel) {
    showPlayerOsd('⏮️', prevChannel.name);
    if (prevChannel.isVod) playVodItem(prevChannel);
    else playChannel(prevChannel);
  }
}

// =========================================================================
// MODAIS DE AJUDA & DETALHES DE CONTEÚDO
// =========================================================================
function openShortcutsModal() {
  if (elements.shortcutsModal) elements.shortcutsModal.style.display = 'flex';
}

function closeAllModals() {
  if (elements.shortcutsModal) elements.shortcutsModal.style.display = 'none';
  if (elements.vodDetailsModal) elements.vodDetailsModal.style.display = 'none';
  if (elements.addModal) elements.addModal.style.display = 'none';
}

function openVodDetails(item) {
  if (!elements.vodDetailsModal) return;
  if (elements.vodDetailsTitle) elements.vodDetailsTitle.textContent = item.name || item.title;
  if (elements.vodDetailsOverview) elements.vodDetailsOverview.textContent = item.overview || 'Sinopse não disponível em português.';
  if (elements.vodDetailsPoster) elements.vodDetailsPoster.src = item.poster || item.logo || '';
  if (elements.vodDetailsYear) elements.vodDetailsYear.textContent = item.year || '2026';
  if (elements.vodDetailsRating) elements.vodDetailsRating.textContent = `⭐ ${item.rating || '8.0'}`;
  if (elements.vodDetailsTypeBadge) elements.vodDetailsTypeBadge.textContent = item.type === 'series' || item.type === 'tv' ? 'SÉRIE' : 'FILME';
  if (elements.vodDetailsHero && (item.poster || item.logo)) {
    elements.vodDetailsHero.style.backgroundImage = `url(${item.poster || item.logo})`;
  }
  
  if (elements.vodDetailsPlayBtn) {
    elements.vodDetailsPlayBtn.onclick = () => {
      elements.vodDetailsModal.style.display = 'none';
      playVodItem(item);
    };
  }
  
  if (elements.vodDetailsFavBtn) {
    elements.vodDetailsFavBtn.onclick = () => {
      toggleFavorite(item);
    };
  }
  
  elements.vodDetailsModal.style.display = 'flex';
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
  if (elements.sidebarCinemaVodItem) elements.sidebarCinemaVodItem.classList.remove('active');
  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.remove('primary');
  if (elements.viewCinemaVodBtn) elements.viewCinemaVodBtn.classList.remove('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.add('primary');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'none';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'none';

  const navItems = elements.playlistNav.querySelectorAll('.playlist-nav-item');
  navItems.forEach(item => item.classList.remove('active'));

  elements.currentPlaylistTitle.textContent = '⭐ Meus Favoritos';
  state.activeCategory = 'all';
  processChannels(state.favorites);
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
