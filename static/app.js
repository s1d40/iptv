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

  // Torrent (libtorrent + YTS)
  torrentEngine: null,
  torrentMovies: [],
  torrentKind: 'all',          // all | movies | series | yify
  availableSubtitles: [],
  activeSubtitle: null,
  torrentMinSeeds: 10,
  activeTorrent: null,        // { id, file_index, name, poster, magnet }
  pendingVodDetailItem: null, // título aberto no modal de detalhes
  torrentPollTimer: null,
  torrentAutoPlayed: false,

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
  vodSubtitleHelpBtn: document.getElementById('vodSubtitleHelpBtn'),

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
  vodSubtitleHelpBtn: document.getElementById('vodSubtitleHelpBtn'),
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

  // Torrent (painel, modal e ações)
  viewTorrentBtn: document.getElementById('viewTorrentBtn'),
  sidebarTorrentItem: document.getElementById('sidebarTorrentItem'),
  sidebarTorrentCount: document.getElementById('sidebarTorrentCount'),
  torrentPanel: document.getElementById('torrentPanel'),
  torrentMagnetInput: document.getElementById('torrentMagnetInput'),
  torrentAddBtn: document.getElementById('torrentAddBtn'),
  torrentEngineStatus: document.getElementById('torrentEngineStatus'),
  torrentEngineText: document.getElementById('torrentEngineText'),
  torrentEngineWarning: document.getElementById('torrentEngineWarning'),
  torrentEngineWarningMsg: document.getElementById('torrentEngineWarningMsg'),
  torrentInstallCmd: document.getElementById('torrentInstallCmd'),
  torrentActiveBox: document.getElementById('torrentActiveBox'),
  torrentActiveName: document.getElementById('torrentActiveName'),
  torrentActiveState: document.getElementById('torrentActiveState'),
  torrentPlayWebBtn: document.getElementById('torrentPlayWebBtn'),
  torrentPlayMpvBtn: document.getElementById('torrentPlayMpvBtn'),
  torrentFilesBtn: document.getElementById('torrentFilesBtn'),
  torrentRemoveBtn: document.getElementById('torrentRemoveBtn'),
  torrentProgressFill: document.getElementById('torrentProgressFill'),
  torrentBufferMark: document.getElementById('torrentBufferMark'),
  torrentStatPercent: document.getElementById('torrentStatPercent'),
  torrentStatSpeed: document.getElementById('torrentStatSpeed'),
  torrentStatPeers: document.getElementById('torrentStatPeers'),
  torrentStatSize: document.getElementById('torrentStatSize'),
  torrentStatReady: document.getElementById('torrentStatReady'),
  torrentModal: document.getElementById('torrentModal'),
  closeTorrentModalBtn: document.getElementById('closeTorrentModalBtn'),
  torrentModalTitle: document.getElementById('torrentModalTitle'),
  torrentModalSubtitle: document.getElementById('torrentModalSubtitle'),
  torrentModalList: document.getElementById('torrentModalList'),
  torrentChips: document.getElementById('torrentChips'),
  subtitlesBtn: document.getElementById('subtitlesBtn'),
  subtitlesBtnLabel: document.getElementById('subtitlesBtnLabel'),
  subtitlesModal: document.getElementById('subtitlesModal'),
  closeSubtitlesBtn: document.getElementById('closeSubtitlesBtn'),
  subtitlesModalInfo: document.getElementById('subtitlesModalInfo'),
  subtitlesList: document.getElementById('subtitlesList'),
  torrentMinSeeds: document.getElementById('torrentMinSeeds'),
  vodDetailsTorrentBtn: document.getElementById('vodDetailsTorrentBtn'),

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
  if (elements.torrentPanel) elements.torrentPanel.style.display = 'none';
  if (elements.viewTorrentBtn) elements.viewTorrentBtn.classList.remove('primary');
  if (elements.sidebarTorrentItem) elements.sidebarTorrentItem.classList.remove('active');
  document.body.classList.remove('mode-torrent');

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
    vidlink: mtype === 'tv' ? `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}` : `https://vidlink.pro/movie/${tmdbId}`,
    smashystream: mtype === 'tv' ? `https://embed.smashystream.com/playere.php?tmdb=${tmdbId}&season=${season}&episode=${episode}` : `https://embed.smashystream.com/playere.php?tmdb=${tmdbId}`,
    multiembed: mtype === 'tv' ? `https://multiembed.mov/?video_id=${tmdbId}&tmdb=1&s=${season}&e=${episode}` : `https://multiembed.mov/?video_id=${tmdbId}&tmdb=1`,
    videasy: mtype === 'tv' ? `https://player.videasy.net/tv/${tmdbId}/${season}/${episode}` : `https://player.videasy.net/movie/${tmdbId}`,
    autoembed: mtype === 'tv' ? `https://autoembed.co/tv/tmdb/${tmdbId}/${season}-${episode}` : `https://autoembed.co/movie/tmdb/${tmdbId}`,
    twoembed: mtype === 'tv' ? `https://www.2embed.cc/embedtv/${tmdbId}&s=${season}&e=${episode}` : `https://www.2embed.cc/embed/${tmdbId}`,
    vidsrc_in: mtype === 'tv' ? `https://vidsrc.in/embed/tv/${tmdbId}/${season}/${episode}` : `https://vidsrc.in/embed/movie/${tmdbId}`,
    vidsrc_to: mtype === 'tv' ? `https://vidsrc.to/embed/tv/${tmdbId}/${season}/${episode}` : `https://vidsrc.to/embed/movie/${tmdbId}`
  };

  let initialProv = state.selectedVodProvider || 'vidlink';
  if (!directUrls[initialProv]) initialProv = 'vidlink';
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
      const chosenUrl = activeServer ? activeServer.url : (directUrls[activeKey] || directUrls.vidlink);
      if (elements.embedPlayer && elements.embedPlayer.src !== chosenUrl) {
        elements.embedPlayer.src = chosenUrl;
      }
      showToast(`⚡ Fonte ativa: ${activeServer ? activeServer.name : activeKey} (${activeServer && activeServer.latency_ms ? activeServer.latency_ms + 'ms' : 'OK'})`);
    }
  } catch (err) {
    if (elements.embedPlayer && !elements.embedPlayer.src) {
      elements.embedPlayer.src = directUrls.vidlink;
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

  // O scheduler termina a varredura em background e chama esta função a
  // qualquer momento. Se o usuário estiver no Cinema ou no Torrent, a grade é
  // dele: só atualizamos os dados em memória e os contadores do topo.
  const grade = () => state.mode === 'nossa_tv';

  // Renderização instantânea se já temos os dados desse tier em memória
  if (state.tvCatalog && state.tvCatalog._cachedTier === selectedTier && state.tvCatalog.channels && state.tvCatalog.channels.length > 0) {
    renderTvCatalogData(state.tvCatalog, autoPlayFirst, selectedTier);
  } else if (grade()) {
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
      if (elements.channelsGrid && grade()) {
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
    if (grade() && (!state.tvCatalog || !state.tvCatalog.channels)) {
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
  if (elements.torrentPanel) elements.torrentPanel.style.display = 'none';
  if (elements.viewTorrentBtn) elements.viewTorrentBtn.classList.remove('primary');
  if (elements.sidebarTorrentItem) elements.sidebarTorrentItem.classList.remove('active');
  document.body.classList.remove('mode-torrent');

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

  // Guia de Legendas PT-BR
  if (elements.vodSubtitleHelpBtn) {
    elements.vodSubtitleHelpBtn.addEventListener('click', () => {
      showToast('💡 Como ativar Legendas: Passe o mouse no vídeo, clique no ícone "CC" ou na engrenagem ⚙️ e selecione "Portuguese / Português". Se não houver, troque de servidor na barra acima (SmashyStream, VidLink ou MultiEmbed)!', 8000);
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
      } else if (state.mode === 'torrent') {
        if (state.searchQuery) searchTorrents(e.target.value);
        else loadTorrentMovies();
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
    else if (state.mode === 'torrent') loadTorrentMovies();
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

    // Modo Torrent: os cards vêm do indexador, não da lista de canais
    if (card.dataset.torrentIdx !== undefined) {
      const movie = state.torrentMovies[parseInt(card.dataset.torrentIdx, 10)];
      if (!movie) return;
      if (e.target.closest('.btn-card-mpv')) {
        e.stopPropagation();
        const best = movie.torrents[0];
        if (best) {
          startTorrent(best.magnet, {
            title: `${movie.title} ${best.quality}`,
            poster: movie.poster,
            movieTitle: movie.title,
            year: movie.year || '',
            imdb_id: movie.imdb_code || '',
            tmdb_id: movie.tmdb_id || ''
          });
        }
        return;
      }
      openTorrentOptions(movie);
      return;
    }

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
      else if (target === 'torrent') showTorrentView();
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

  initTorrentEvents();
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
  if (elements.torrentPanel) elements.torrentPanel.style.display = 'none';
  if (elements.viewTorrentBtn) elements.viewTorrentBtn.classList.remove('primary');
  if (elements.sidebarTorrentItem) elements.sidebarTorrentItem.classList.remove('active');
  document.body.classList.remove('mode-torrent');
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
        const verified = health.verified === 'segment'
          ? ` — vídeo verificado (o primeiro segmento realmente carregou)`
          : '';
        healthBadgeHtml = `<span class="badge-card-ping green" title="Online (${health.latency_ms}ms)${verified}">${health.verified === 'segment' ? '✅' : '🟢'} ${health.latency_ms}ms</span>`;
      } else if (health.status === 'slow') {
        healthBadgeHtml = `<span class="badge-card-ping yellow" title="Lento (${health.latency_ms}ms)">🟡 ${(health.latency_ms / 1000).toFixed(1)}s</span>`;
      } else {
        const why = health.error ? escapeAttr(health.error) : 'Offline';
        healthBadgeHtml = `<span class="badge-card-ping red" title="${why}">🔴 ${healthShortLabel(health)}</span>`;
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
  if (elements.subtitlesBtn) elements.subtitlesBtn.style.display = 'none';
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
      elements.channelHealthBadge.textContent = `${health.verified === 'segment' ? '✅' : '🟢'} ${health.latency_ms}ms`;
      elements.channelHealthBadge.title = health.verified === 'segment'
        ? 'Vídeo verificado: o primeiro segmento carregou de verdade'
        : 'Servidor respondeu ao manifesto';
    } else if (health.status === 'slow') {
      elements.channelHealthBadge.className = 'badge-card-ping yellow';
      elements.channelHealthBadge.textContent = `🟡 ${(health.latency_ms / 1000).toFixed(1)}s`;
      elements.channelHealthBadge.title = 'Servidor lento para responder';
    } else {
      elements.channelHealthBadge.className = 'badge-card-ping red';
      elements.channelHealthBadge.textContent = `🔴 ${healthShortLabel(health)}`;
      elements.channelHealthBadge.title = health.error || 'Offline';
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

// Rótulo curto do motivo da falha, para caber no badge do card
const HEALTH_LABELS = {
  http_error: 'Recusado',
  unreachable: 'Sem resposta',
  html_page: 'Bloqueado',
  no_segments: 'Sem sinal',
  segment_http: 'Sinal morto',
  segment_unreachable: 'Sinal morto',
  segment_empty: 'Sem vídeo',
  segment_html: 'Bloqueado',
  segment_invalid: 'Sem vídeo',
  variant_dead: 'Sinal morto',
  empty: 'Vazio',
  not_media: 'Não é vídeo'
};

function healthShortLabel(health) {
  return HEALTH_LABELS[health && health.reason] || 'Offline';
}

function escapeAttr(str) {
  return String(str).replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Explica, em português claro, por que um canal não abriu
function describeChannelProblem(channel) {
  const health = channel && !channel.isVod ? getChannelHealth(channel.url) : null;
  if (health && health.error) return health.error;
  return 'A fonte não respondeu com vídeo válido.';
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
            } else if (tryBackupStream(channel)) {
              // A fonte morreu: outra URL do mesmo canal no acervo tem muito
              // mais chance de funcionar do que jogar FFmpeg no link quebrado.
              return;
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
              elements.statusMessage.textContent = '⚠️ ' + describeChannelProblem(channel);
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
    elements.statusMessage.textContent = '⚠️ ' + describeChannelProblem(channel);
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
    if (elements.torrentPanel) elements.torrentPanel.style.display = 'none';
  if (elements.viewTorrentBtn) elements.viewTorrentBtn.classList.remove('primary');
  if (elements.sidebarTorrentItem) elements.sidebarTorrentItem.classList.remove('active');
  document.body.classList.remove('mode-torrent');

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

      case '1':
        e.preventDefault();
        showNossaTv();
        break;

      case '2':
        e.preventDefault();
        showCinemaVod();
        break;

      case '3':
        e.preventDefault();
        showTorrentView();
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
  if (elements.torrentModal) elements.torrentModal.style.display = 'none';
  if (elements.shortcutsModal) elements.shortcutsModal.style.display = 'none';
  if (elements.vodDetailsModal) elements.vodDetailsModal.style.display = 'none';
  if (elements.addModal) elements.addModal.style.display = 'none';
}

function openVodDetails(item) {
  if (!elements.vodDetailsModal) return;
  state.pendingVodDetailItem = item;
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
  if (elements.torrentPanel) elements.torrentPanel.style.display = 'none';
  if (elements.viewTorrentBtn) elements.viewTorrentBtn.classList.remove('primary');
  if (elements.sidebarTorrentItem) elements.sidebarTorrentItem.classList.remove('active');
  document.body.classList.remove('mode-torrent');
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
// =========================================================================
// PLAYER TORRENT (libtorrent + busca YTS)
// =========================================================================

function humanBytes(n) {
  if (!n || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

async function checkTorrentEngine() {
  try {
    const res = await apiFetch('/api/torrent/engine');
    const data = await res.json();
    state.torrentEngine = data.engine || null;
  } catch (err) {
    state.torrentEngine = { available: false, message: 'Servidor não respondeu.' };
  }

  const eng = state.torrentEngine || {};
  if (elements.torrentEngineStatus) {
    elements.torrentEngineStatus.classList.toggle('offline', !eng.available);
  }
  if (elements.torrentEngineText) {
    elements.torrentEngineText.textContent = eng.available
      ? `libtorrent ${eng.version} • pronto`
      : 'engine indisponível';
  }
  if (elements.torrentEngineWarning) {
    elements.torrentEngineWarning.style.display = eng.available ? 'none' : 'block';
    if (!eng.available) {
      if (elements.torrentEngineWarningMsg) elements.torrentEngineWarningMsg.textContent = eng.message || '';
      if (elements.torrentInstallCmd) {
        elements.torrentInstallCmd.textContent = eng.install_cmd || 'pip install --user --break-system-packages libtorrent';
      }
    }
  }
  if (elements.sidebarTorrentCount) {
    elements.sidebarTorrentCount.textContent = eng.available
      ? 'Magnet + busca de filmes'
      : 'Engine não instalada';
  }
  return eng.available;
}

async function showTorrentView() {
  state.mode = 'torrent';
  state.isFavoritesMode = false;
  state.activeCategory = 'all';
  state.activeQuality = 'all';
  state.searchQuery = '';

  if (elements.searchInput) {
    elements.searchInput.value = '';
    elements.searchInput.placeholder = 'Buscar filme ou série via torrent (ex: Duna, The Last of Us, One Piece)...';
  }
  if (elements.clearSearchBtn) elements.clearSearchBtn.style.display = 'none';

  if (elements.viewNossaTvBtn) elements.viewNossaTvBtn.classList.remove('primary');
  if (elements.viewCinemaVodBtn) elements.viewCinemaVodBtn.classList.remove('primary');
  if (elements.viewFavoritesBtn) elements.viewFavoritesBtn.classList.remove('primary');
  if (elements.viewTorrentBtn) elements.viewTorrentBtn.classList.add('primary');
  if (elements.sidebarNossaTvItem) elements.sidebarNossaTvItem.classList.remove('active');
  if (elements.sidebarCinemaVodItem) elements.sidebarCinemaVodItem.classList.remove('active');
  if (elements.sidebarTorrentItem) elements.sidebarTorrentItem.classList.add('active');
  if (elements.tvSchedulerBanner) elements.tvSchedulerBanner.style.display = 'none';
  if (elements.tierFilterRow) elements.tierFilterRow.style.display = 'none';
  if (elements.torrentPanel) elements.torrentPanel.style.display = 'block';

  // A barra de filtros (categoria, qualidade, offline, scan) é da lista de
  // canais e não faz sentido aqui — e, pior, repintava a grade se clicada.
  document.body.classList.add('mode-torrent');

  // Zera a lista de canais para que nenhum resto da aba anterior possa ser
  // renderizado por cima dos torrents.
  state.channels = [];
  state.filteredChannels = [];
  state.renderedCount = 0;

  const navItems = elements.playlistNav.querySelectorAll('.playlist-nav-item');
  navItems.forEach(item => item.classList.remove('active'));

  elements.currentPlaylistTitle.textContent = '🧲 Torrent — Filmes P2P';

  await checkTorrentEngine();
  await restoreActiveTorrent();
  await loadTorrentMovies();
}

const TORRENT_KIND_LABELS = {
  all: '🔥 Mais peers agora',
  movies: '🎬 Filmes com mais seeds',
  series: '📺 Séries com mais seeds',
  yify: '📀 Acervo YIFY (offline, 10 mil filmes)'
};

function torrentLoadingHtml(msg) {
  return `
    <div style="grid-column: 1 / -1; text-align: center; padding: 40px 20px; color: var(--text-dim);">
      <div class="spinner" style="margin: 0 auto 14px;"></div>
      <p style="font-size: 0.85rem;">${msg}</p>
    </div>`;
}

// Catálogo "mais peers": Top 100 do TPB por categoria + populares do YTS
async function loadTorrentMovies(page = 1) {
  const ehYify = state.torrentKind === 'yify';
  elements.channelsGrid.innerHTML = torrentLoadingHtml(
    ehYify
      ? 'Lendo o acervo local e consultando os seeds nos trackers...'
      : 'Consultando indexadores e ordenando por seeds...'
  );

  try {
    const url = ehYify
      ? `/api/torrent/yify?page=${page}`
      : `/api/torrent/top?kind=${state.torrentKind}&min_seeds=${state.torrentMinSeeds}`;
    const res = await apiFetch(url);
    const data = await res.json();

    let filmes = data.movies || [];
    if (ehYify && state.torrentMinSeeds) {
      filmes = filmes.filter(m => m.best_seeds >= state.torrentMinSeeds);
    }
    renderTorrentMovies(filmes, TORRENT_KIND_LABELS[state.torrentKind], data.sources);

    if (ehYify && data.catalog && elements.sidebarTorrentCount) {
      elements.sidebarTorrentCount.textContent = `${data.catalog.total_movies} filmes no acervo`;
    }
  } catch (err) {
    renderTorrentMovies([], 'Catálogo indisponível');
  }
}

// Busca simultânea em YTS (filmes), TPB (tudo) e EZTV (séries)
async function searchTorrents(query) {
  if (state.torrentKind === 'yify') {
    elements.channelsGrid.innerHTML = torrentLoadingHtml(`Procurando "${query}" no acervo local...`);
    try {
      const res = await apiFetch(`/api/torrent/yify?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      renderTorrentMovies(data.movies || [], `Acervo YIFY: "${query}"`);
    } catch (err) {
      renderTorrentMovies([], 'Falha na busca do acervo');
    }
    return;
  }

  elements.channelsGrid.innerHTML = torrentLoadingHtml(`Buscando "${query}" em YTS, TPB, EZTV e no acervo...`);
  const mediaType = state.torrentKind === 'movies' ? 'movie' : (state.torrentKind === 'series' ? 'series' : 'all');
  try {
    const res = await apiFetch(
      `/api/torrent/search?q=${encodeURIComponent(query)}&type=${mediaType}&min_seeds=${state.torrentMinSeeds}`
    );
    const data = await res.json();
    renderTorrentMovies(data.movies || [], `Resultados para "${query}"`, data.sources);
  } catch (err) {
    renderTorrentMovies([], 'Falha na busca');
  }
}

function refreshTorrentCatalog() {
  const query = elements.searchInput ? elements.searchInput.value.trim() : '';
  if (query) searchTorrents(query);
  else loadTorrentMovies();
}

function renderTorrentMovies(movies, subtitle, sources) {
  state.torrentMovies = movies;
  state.filteredChannels = [];
  state.renderedCount = 0;

  if (elements.channelsCountBadge) {
    elements.channelsCountBadge.textContent = `${movies.length} ${movies.length === 1 ? 'filme' : 'filmes'}`;
  }
  if (elements.visibleCountNumber) elements.visibleCountNumber.textContent = movies.length;
  if (elements.loadingMoreSentinel) elements.loadingMoreSentinel.style.display = 'none';

  if (!movies.length) {
    const failed = (sources && sources.failed) || [];
    const ok = (sources && sources.ok) || [];
    const allDown = failed.length > 0 && ok.length === 0;

    elements.channelsGrid.innerHTML = allDown
      ? `
      <div style="grid-column: 1 / -1; text-align: center; padding: 50px 20px; color: var(--text-dim);">
        <div style="font-size: 2.6rem; margin-bottom: 10px;">🚧</div>
        <h3>Nenhum indexador respondeu</h3>
        <p style="font-size: 0.88rem; margin-top: 8px; line-height: 1.7;">
          Fontes sem resposta: <strong>${failed.join(', ')}</strong>.<br>
          Muito provedor no Brasil bloqueia esses sites por DNS. Testes rápidos:
          trocar o DNS do sistema (1.1.1.1 ou 8.8.8.8), usar VPN, ou simplesmente
          <strong>colar o magnet link</strong> no campo acima — o download em si não passa pelo indexador
          e continua funcionando normalmente.
        </p>
      </div>`
      : `
      <div style="grid-column: 1 / -1; text-align: center; padding: 50px 20px; color: var(--text-dim);">
        <div style="font-size: 2.6rem; margin-bottom: 10px;">🧲</div>
        <h3>Nada encontrado nos indexadores</h3>
        <p style="font-size: 0.88rem; margin-top: 8px; line-height: 1.6;">
          Tente baixar o filtro de seeds, trocar a aba (Filmes / Séries) ou escrever o título em inglês.<br>
          Qualquer conteúdo também toca colando o <strong>magnet link</strong> no campo acima.
        </p>
      </div>`;
    if (allDown) showToast('⚠️ Nenhum indexador respondeu — o magnet link continua funcionando.');
    return;
  }

  if (sources && sources.failed && sources.failed.length && sources.ok && sources.ok.length) {
    console.info('[Torrent] fontes fora do ar:', sources.failed.join(', '));
  }

  const cards = movies.map((m, idx) => {
    const best = m.torrents[0] || {};
    const qualities = m.torrents.slice(0, 4).map(t =>
      `<span class="torrent-q-pill" title="${t.size} • ${t.seeds} seeds • ${t.source}">${t.quality}</span>`
    ).join('');
    const seedClass = m.best_seeds > 100 ? 'green' : (m.best_seeds > 20 ? 'yellow' : 'red');

    const sourcePill = m.source ? `<span class="torrent-source-pill" title="Indexador de origem">${m.source}</span>` : '';
    let episodePill = '';
    if (m.season) {
      episodePill = m.episode
        ? `<span class="torrent-episode-pill">T${m.season}E${String(m.episode).padStart(2, '0')}</span>`
        : `<span class="torrent-episode-pill">Temporada ${m.season}</span>`;
    } else if (m.type === 'series') {
      episodePill = `<span class="torrent-episode-pill">SÉRIE</span>`;
    }

    return `
      <div class="channel-card card-vod torrent-movie-card" data-torrent-idx="${idx}">
        <div class="channel-card-top">
          <div class="channel-card-logo-box">
            ${m.poster ? `<img src="${m.poster}" alt="${m.title}" loading="lazy" onerror="this.style.display='none'">` : ''}
            <span style="font-size: 1.4rem; ${m.poster ? 'display:none;' : ''}">🧲</span>
          </div>
          <span class="badge-card-ping ${seedClass}" title="Seeds disponíveis no melhor torrent">🌱 ${m.best_seeds}</span>
        </div>
        <div class="channel-card-info">
          <div class="channel-card-name" title="${escapeAttr(best.raw_name || m.title)}">${m.title}${m.year ? ` <small style="font-weight: normal; color: var(--text-dim);">(${m.year})</small>` : ''}</div>
          <div class="channel-card-meta">
            <span class="channel-card-cat">${(m.genres || []).slice(0, 2).join(' • ') || (m.type === 'series' ? 'Série' : 'Filme')}</span>
            ${m.rating ? `<span class="badge-rating">⭐ ${m.rating}</span>` : ''}
            ${episodePill}
            ${sourcePill}
          </div>
          <div class="torrent-q-row">${qualities}<span class="torrent-q-pill" style="background:rgba(148,163,184,0.12);color:#cbd5e1;border-color:rgba(148,163,184,0.25);">${best.size || ''}</span></div>
        </div>
        <div class="channel-card-quick-mpv">
          <button class="btn-card-info" title="Ver todas as qualidades">ℹ️ Opções</button>
          <button class="btn-card-mpv" title="Assistir na melhor qualidade (${best.quality || '?'})">
            <span>▶ ${best.quality || 'Assistir'}</span>
          </button>
        </div>
      </div>`;
  }).join('');

  elements.channelsGrid.innerHTML = cards;
  if (subtitle) showToast(`🧲 ${subtitle}: ${movies.length} título(s)`);
}

function openTorrentResultsList(items, title, subtitle) {
  if (!elements.torrentModal) return;
  elements.torrentModalTitle.textContent = title;
  elements.torrentModalSubtitle.innerHTML = `<p class="torrent-modal-summary">${subtitle || ''}</p>`;

  elements.torrentModalList.innerHTML = items.map(item => {
    const t = item.torrents[0] || {};
    const ep = item.season
      ? (item.episode ? `T${item.season}E${String(item.episode).padStart(2, '0')}` : `Temporada ${item.season}`)
      : (item.year || '');
    return `
      <button class="torrent-option" data-magnet="${encodeURIComponent(t.magnet || '')}" data-label="${encodeURIComponent(item.title)}">
        <span class="torrent-option-quality">${t.quality || '?'}</span>
        <span class="torrent-option-meta">
          <span title="${escapeAttr(t.raw_name || item.title)}">${item.title} ${ep ? '• ' + ep : ''}</span>
          <span>${t.size || ''}${item.source ? ' • ' + item.source : ''}</span>
        </span>
        <span class="torrent-option-seeds ${t.seeds > 100 ? 'green' : (t.seeds > 20 ? 'yellow' : 'red')}">🌱 ${t.seeds || 0}</span>
        <span class="torrent-option-go">▶</span>
      </button>`;
  }).join('');

  const primeiro = items[0] || {};
  elements.torrentModalList.dataset.poster = primeiro.poster || '';
  elements.torrentModalList.dataset.movieTitle = primeiro.title || '';
  elements.torrentModalList.dataset.year = primeiro.year || '';
  elements.torrentModalList.dataset.imdb = primeiro.imdb_code || '';
  elements.torrentModalList.dataset.tmdb = primeiro.tmdb_id || '';
  elements.torrentModal.style.display = 'flex';
}

function openTorrentOptions(movie) {
  if (!elements.torrentModal) return;
  elements.torrentModalTitle.textContent = movie.title + (movie.year ? ` (${movie.year})` : '');
  elements.torrentModalSubtitle.innerHTML = `
    ${movie.rating ? `<span class="badge-rating">⭐ ${movie.rating}</span>` : ''}
    <span class="torrent-modal-genres">${(movie.genres || []).join(' • ')}</span>
    <p class="torrent-modal-summary">${(movie.summary || '').slice(0, 320)}</p>
  `;

  elements.torrentModalList.innerHTML = movie.torrents.map((t, i) => `
    <button class="torrent-option" data-magnet="${encodeURIComponent(t.magnet)}" data-label="${encodeURIComponent(movie.title + ' ' + t.quality)}">
      <span class="torrent-option-quality">${t.quality}</span>
      <span class="torrent-option-meta">
        <span>${t.source || 'WEB'}${t.codec ? ' • ' + t.codec : ''}</span>
        <span>${t.size}</span>
      </span>
      <span class="torrent-option-seeds ${t.seeds > 100 ? 'green' : (t.seeds > 20 ? 'yellow' : 'red')}">🌱 ${t.seeds} seeds</span>
      <span class="torrent-option-go">▶</span>
    </button>
  `).join('');

  elements.torrentModalList.dataset.poster = movie.poster || '';
  elements.torrentModalList.dataset.movieTitle = movie.title || '';
  elements.torrentModalList.dataset.year = movie.year || '';
  elements.torrentModalList.dataset.imdb = movie.imdb_code || '';
  elements.torrentModalList.dataset.tmdb = movie.tmdb_id || '';
  elements.torrentModal.style.display = 'flex';
}

// ------------------------------------------------------------ ciclo de vida
async function startTorrent(source, meta = {}) {
  if (state.torrentEngine && state.torrentEngine.available === false) {
    showToast('❌ Engine de torrent não instalada. Veja a instrução no painel.');
    if (state.mode !== 'torrent') showTorrentView();
    return;
  }

  if (elements.torrentModal) elements.torrentModal.style.display = 'none';
  if (state.mode !== 'torrent') await showTorrentView();

  showToast('🧲 Conectando ao swarm e buscando metadados...');
  if (elements.torrentActiveBox) elements.torrentActiveBox.style.display = 'block';
  if (elements.torrentActiveName) elements.torrentActiveName.textContent = meta.title || 'Obtendo metadados...';
  if (elements.torrentActiveState) elements.torrentActiveState.textContent = 'CONECTANDO';
  if (elements.torrentStatReady) elements.torrentStatReady.style.display = 'none';

  try {
    const res = await apiFetch('/api/torrent/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, wait: 12 })
    });
    const data = await res.json();

    if (res.status === 503) {
      await checkTorrentEngine();
      showToast('❌ ' + (data.message || 'Engine de torrent indisponível.'));
      return;
    }
    if (data.status !== 'ok') {
      showToast('❌ ' + (data.message || 'Não foi possível adicionar o torrent.'));
      if (elements.torrentActiveBox) elements.torrentActiveBox.style.display = 'none';
      return;
    }

    state.activeTorrent = {
      id: data.id,
      file_index: data.selected ? data.selected.index : null,
      name: (data.torrent && data.torrent.name) || meta.title || 'Torrent',
      poster: meta.poster || '',
      magnet: source,
      // Metadados usados depois para achar legenda pelo IMDb
      title: meta.movieTitle || meta.title || '',
      year: meta.year || '',
      imdb_id: meta.imdb_id || '',
      tmdb_id: meta.tmdb_id || ''
    };
    state.torrentAutoPlayed = false;
    startTorrentPolling();
  } catch (err) {
    showToast('❌ Falha ao contatar o servidor: ' + err.message);
  }
}

async function restoreActiveTorrent() {
  if (state.activeTorrent) {
    startTorrentPolling();
    return;
  }
  try {
    const res = await apiFetch('/api/torrent/list');
    const data = await res.json();
    const list = (data.torrents || []).filter(t => !t.paused);
    if (!list.length) return;
    const last = list.sort((a, b) => b.last_access - a.last_access)[0];
    state.activeTorrent = {
      id: last.id,
      file_index: last.selected_file,
      name: last.name,
      poster: ''
    };
    state.torrentAutoPlayed = true; // não começa a tocar sozinho ao reabrir a aba
    if (elements.torrentActiveBox) elements.torrentActiveBox.style.display = 'block';
    startTorrentPolling();
  } catch (err) { /* sem torrent ativo */ }
}

function startTorrentPolling() {
  stopTorrentPolling();
  pollTorrentStatus();
  state.torrentPollTimer = setInterval(pollTorrentStatus, 1500);
}

function stopTorrentPolling() {
  if (state.torrentPollTimer) {
    clearInterval(state.torrentPollTimer);
    state.torrentPollTimer = null;
  }
}

async function pollTorrentStatus() {
  const active = state.activeTorrent;
  if (!active) { stopTorrentPolling(); return; }

  try {
    const res = await apiFetch(`/api/torrent/status?id=${active.id}`);
    if (res.status === 404) {
      state.activeTorrent = null;
      stopTorrentPolling();
      if (elements.torrentActiveBox) elements.torrentActiveBox.style.display = 'none';
      return;
    }
    const data = await res.json();
    const t = data.torrent;
    if (!t) return;

    active.name = t.file_name || t.name;
    if (active.file_index === null && t.selected_file !== null && t.selected_file !== undefined) {
      active.file_index = t.selected_file;
    }

    if (elements.torrentActiveName) elements.torrentActiveName.textContent = active.name;
    if (elements.torrentActiveState) elements.torrentActiveState.textContent = (t.state_label || '').toUpperCase();
    if (elements.torrentProgressFill) elements.torrentProgressFill.style.width = `${t.file_percent ?? t.progress}%`;
    if (elements.torrentStatPercent) elements.torrentStatPercent.textContent = `${(t.file_percent ?? t.progress).toFixed(1)}%`;
    if (elements.torrentStatSpeed) elements.torrentStatSpeed.textContent = `⬇ ${t.download_rate_human}`;
    if (elements.torrentStatPeers) elements.torrentStatPeers.textContent = `👥 ${t.num_peers} peers (${t.num_seeds} seeds)`;
    if (elements.torrentStatSize) elements.torrentStatSize.textContent = t.file_size_human || t.total_done_human;

    // Metadados chegaram mas nenhum arquivo foi escolhido ainda
    if (t.has_metadata && (active.file_index === null || active.file_index === undefined)) {
      await autoSelectTorrentFile();
    }

    const ready = !!t.ready_to_play;
    if (elements.torrentStatReady) {
      elements.torrentStatReady.style.display = ready ? 'inline-flex' : 'none';
    }

    if (ready && !state.torrentAutoPlayed) {
      state.torrentAutoPlayed = true;
      playTorrentInBrowser();
    }
  } catch (err) { /* rede instável: tenta no próximo tick */ }
}

async function autoSelectTorrentFile() {
  const active = state.activeTorrent;
  if (!active) return;
  try {
    const res = await apiFetch(`/api/torrent/files?id=${active.id}`);
    const data = await res.json();
    const suggested = data.suggested;
    if (!suggested) {
      showToast('⚠️ Este torrent não tem nenhum arquivo de vídeo.');
      return;
    }
    await apiFetch('/api/torrent/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: active.id, file_index: suggested.index })
    });
    active.file_index = suggested.index;
    active.name = suggested.name;
  } catch (err) { /* tenta de novo no próximo tick */ }
}

// ------------------------------------------------------------ reprodução
async function playTorrentInBrowser() {
  const active = state.activeTorrent;
  if (!active || active.file_index === null || active.file_index === undefined) {
    showToast('⏳ Ainda aguardando os metadados do torrent...');
    return;
  }

  if (elements.emptyPlaceholder) elements.emptyPlaceholder.style.display = 'none';
  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = 'Analisando o arquivo baixado...';
  elements.fallbackActions.style.display = 'none';

  try {
    const res = await apiFetch(`/api/torrent/playback?id=${active.id}&file=${active.file_index}`);
    const data = await res.json();
    if (data.status !== 'ok') throw new Error(data.message || 'Falha ao analisar o arquivo');

    const pb = data.playback;
    const item = {
      name: pb.name,
      url: pb.stream_url,
      category: '🧲 Torrent',
      isVod: true,
      isTorrent: true,
      logo: active.poster,
      resolution: pb.resolution || ''
    };

    state.activeVodItem = null;
    stopCurrentPlayer();
    state.activeChannel = item;
    updateChannelHeader(item);
    if (elements.emptyPlaceholder) elements.emptyPlaceholder.style.display = 'none';

    if (elements.subtitlesBtn) elements.subtitlesBtn.style.display = 'inline-flex';
    state.activeSubtitle = null;
    if (elements.subtitlesBtnLabel) elements.subtitlesBtnLabel.textContent = 'Legendas';

    if (pb.mode === 'native') {
      setEngineBadge('Torrent P2P', '🧲');
      elements.statusMessage.textContent = 'Iniciando reprodução direta...';
      elements.video.src = pb.stream_url;
      elements.video.play().then(() => {
        elements.statusOverlay.style.display = 'none';
      }).catch(() => {
        elements.statusOverlay.style.display = 'none';
      });
      showToast(`🧲 ${pb.reason}`);
    } else {
      await playTorrentWithTranscoder(pb);
    }
  } catch (err) {
    elements.statusOverlay.style.display = 'flex';
    elements.statusMessage.textContent = '⚠️ ' + err.message;
    elements.fallbackActions.style.display = 'flex';
  }
}

async function playTorrentWithTranscoder(pb) {
  const active = state.activeTorrent;
  setEngineBadge('Torrent + FFmpeg', '🔄');
  elements.statusOverlay.style.display = 'flex';
  elements.statusMessage.textContent = pb.copy_video
    ? 'Reempacotando o vídeo para o navegador (sem reencodar)...'
    : 'Convertendo o vídeo para o navegador (usa CPU)...';

  if (pb.prefer_mpv) {
    showToast('💡 Este arquivo é pesado para o navegador — o botão MPV vai rodar bem melhor.');
  }

  try {
    const res = await apiFetch(`/api/torrent/transcode?id=${active.id}&file=${active.file_index}`);
    const data = await res.json();
    if (data.status !== 'ok') throw new Error(data.message || 'FFmpeg não iniciou');

    state.activeTranscodeSession = data.session;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        backBufferLength: 120,
        maxBufferLength: 90,
        maxMaxBufferLength: 300,
        maxBufferHole: 1.0
      });
      state.hlsInstance = hls;
      hls.loadSource(data.playlist);
      hls.attachMedia(elements.video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        elements.statusOverlay.style.display = 'none';
        elements.video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (evt, errData) => {
        if (!errData.fatal) return;
        if (errData.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else if (errData.type === Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
        else {
          elements.statusOverlay.style.display = 'flex';
          elements.statusMessage.textContent = '⚠️ Conversão falhou. Tente abrir no MPV.';
          elements.fallbackActions.style.display = 'flex';
        }
      });
    } else {
      elements.video.src = data.playlist;
      elements.video.play().catch(() => {});
    }
  } catch (err) {
    elements.statusOverlay.style.display = 'flex';
    elements.statusMessage.textContent = '⚠️ ' + err.message + ' — tente o MPV.';
    elements.fallbackActions.style.display = 'flex';
  }
}

async function playTorrentInMpv() {
  const active = state.activeTorrent;
  if (!active || active.file_index === null) {
    showToast('⏳ Aguardando os metadados do torrent...');
    return;
  }
  showToast('🚀 Abrindo no MPV...');
  try {
    const res = await apiFetch('/api/torrent/play-mpv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: active.id,
        file_index: active.file_index,
        // A legenda escolhida na interface vai junto para o MPV
        subtitle_source: state.activeSubtitle ? state.activeSubtitle.source : '',
        subtitle_file: state.activeSubtitle ? state.activeSubtitle.file_index : 0,
        subtitle_ref: state.activeSubtitle ? state.activeSubtitle.ref : ''
      })
    });
    const data = await res.json();
    showToast(data.status === 'ok' ? `🎬 ${data.message}` : `❌ ${data.message}`);
  } catch (err) {
    showToast('❌ Falha ao acionar o MPV.');
  }
}

async function openTorrentFilesModal() {
  const active = state.activeTorrent;
  if (!active) return;
  try {
    const res = await apiFetch(`/api/torrent/files?id=${active.id}`);
    const data = await res.json();
    const files = data.files || [];
    if (!files.length) {
      showToast('⏳ Metadados ainda não chegaram.');
      return;
    }

    elements.torrentModalTitle.textContent = 'Arquivos do torrent';
    elements.torrentModalSubtitle.innerHTML =
      `<p class="torrent-modal-summary">Escolha qual arquivo reproduzir. O escolhido passa a ter prioridade no download.</p>`;
    elements.torrentModalList.innerHTML = files.map(f => `
      <button class="torrent-option ${f.index === active.file_index ? 'active' : ''}" data-file-index="${f.index}" ${f.is_video ? '' : 'data-nonvideo="1"'}>
        <span class="torrent-option-quality">${f.is_video ? '🎬' : '📄'}</span>
        <span class="torrent-option-meta">
          <span title="${f.path}">${f.name}</span>
          <span>${f.size_human} • ${f.percent}% baixado</span>
        </span>
        <span class="torrent-option-go">${f.index === active.file_index ? '✓' : '▶'}</span>
      </button>
    `).join('');
    elements.torrentModal.style.display = 'flex';
  } catch (err) {
    showToast('❌ Não foi possível listar os arquivos.');
  }
}

async function selectTorrentFile(fileIndex) {
  const active = state.activeTorrent;
  if (!active) return;
  elements.torrentModal.style.display = 'none';
  try {
    await apiFetch('/api/torrent/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: active.id, file_index: fileIndex })
    });
    active.file_index = fileIndex;
    state.torrentAutoPlayed = true;
    showToast('🧲 Priorizando o arquivo escolhido...');
    playTorrentInBrowser();
  } catch (err) {
    showToast('❌ Falha ao trocar de arquivo.');
  }
}

async function removeActiveTorrent() {
  const active = state.activeTorrent;
  if (!active) return;
  if (!confirm(`Parar "${active.name}" e remover da sessão?`)) return;
  const deleteFiles = confirm('Apagar também o que já foi baixado no disco?\n\nOK = apagar   |   Cancelar = manter os arquivos');

  try {
    await apiFetch('/api/torrent/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: active.id, delete_files: deleteFiles })
    });
  } catch (err) { /* segue removendo da interface */ }

  stopTorrentPolling();
  state.activeTorrent = null;
  state.torrentAutoPlayed = false;
  if (elements.torrentActiveBox) elements.torrentActiveBox.style.display = 'none';
  if (state.activeChannel && state.activeChannel.isTorrent) stopCurrentPlayer();
  showToast(deleteFiles ? '🗑️ Torrent e arquivos removidos.' : '⏹️ Torrent removido da sessão.');
}

// ------------------------------------------------------------ legendas
async function openSubtitlesModal() {
  const active = state.activeTorrent;
  const item = state.activeChannel;
  if (!elements.subtitlesModal) return;

  elements.subtitlesModal.style.display = 'flex';
  elements.subtitlesList.innerHTML = torrentLoadingHtml('Procurando legendas no torrent e no OpenSubtitles...');
  elements.subtitlesModalInfo.innerHTML =
    `<p class="torrent-modal-summary">${(item && item.name) || 'Filme atual'}</p>`;

  const params = new URLSearchParams();
  if (active) {
    params.set('id', active.id);
    if (active.file_index !== null && active.file_index !== undefined) {
      params.set('file', active.file_index);
    }
  }
  // O IMDb ID vem do TMDB; sem ele, busca pelo título
  if (active && active.imdb_id) params.set('imdb_id', active.imdb_id);
  if (active && active.tmdb_id) params.set('tmdb_id', active.tmdb_id);
  if (active && active.title) params.set('title', active.title);
  if (active && active.year) params.set('year', active.year);

  try {
    const res = await apiFetch(`/api/torrent/subtitles?${params.toString()}`);
    const data = await res.json();
    state.availableSubtitles = data.subtitles || [];
    renderSubtitlesList(state.availableSubtitles, data.imdb_id);
  } catch (err) {
    elements.subtitlesList.innerHTML =
      `<p class="torrent-modal-summary">❌ Falha ao buscar legendas: ${err.message}</p>`;
  }
}

function renderSubtitlesList(legendas, imdbId) {
  if (!legendas.length) {
    elements.subtitlesList.innerHTML = `
      <p class="torrent-modal-summary">
        Nenhuma legenda encontrada.<br>
        Torrents do YTS raramente trazem legenda embutida, e a busca online depende
        do IMDb ID do filme${imdbId ? ` (usado: <strong>${imdbId}</strong>)` : ''}.<br>
        Para mais resultados, configure <code>OPENSUBTITLES_API_KEY</code> no ambiente do servidor.
      </p>`;
    return;
  }

  const ativa = state.activeSubtitle;
  elements.subtitlesList.innerHTML = `
    <button class="torrent-option ${!ativa ? 'active' : ''}" data-sub-off="1">
      <span class="torrent-option-quality">🚫</span>
      <span class="torrent-option-meta"><span>Sem legenda</span><span>Desliga a faixa atual</span></span>
      <span class="torrent-option-go">${!ativa ? '✓' : ''}</span>
    </button>
  ` + legendas.map(l => `
    <button class="torrent-option ${ativa && ativa.id === l.id ? 'active' : ''}"
            data-sub-id="${l.id}">
      <span class="torrent-option-quality">${l.source === 'torrent' ? '📦' : '🌐'}</span>
      <span class="torrent-option-meta">
        <span title="${escapeAttr(l.name)}">${l.language_label}</span>
        <span>${escapeAttr((l.name || '').slice(0, 60))}${l.downloads ? ' • ⬇ ' + l.downloads : ''}</span>
      </span>
      <span class="torrent-option-go">${ativa && ativa.id === l.id ? '✓' : '▶'}</span>
    </button>
  `).join('');
}

function subtitleUrl(legenda) {
  if (legenda.source === 'torrent') {
    return `/api/torrent/subtitle?source=torrent&id=${state.activeTorrent.id}&file=${legenda.file_index}`;
  }
  return `/api/torrent/subtitle?source=${encodeURIComponent(legenda.source)}&ref=${encodeURIComponent(legenda.ref)}`;
}

function applySubtitle(legenda) {
  const video = elements.video;
  if (!video) return;

  // Remove faixas anteriores para não empilhar legenda sobre legenda
  video.querySelectorAll('track').forEach(t => t.remove());
  for (let i = 0; i < video.textTracks.length; i++) {
    video.textTracks[i].mode = 'disabled';
  }

  if (!legenda) {
    state.activeSubtitle = null;
    if (elements.subtitlesBtnLabel) elements.subtitlesBtnLabel.textContent = 'Legendas';
    showToast('🚫 Legenda desativada');
    return;
  }

  const track = document.createElement('track');
  track.kind = 'subtitles';
  track.label = legenda.language_label;
  track.srclang = (legenda.language || 'pt').split('-')[0];
  track.src = subtitleUrl(legenda);
  track.default = true;
  video.appendChild(track);

  // O navegador só ativa a faixa depois de carregar o arquivo
  const ativar = () => {
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = video.textTracks[i].label === legenda.language_label ? 'showing' : 'disabled';
    }
  };
  track.addEventListener('load', ativar);
  setTimeout(ativar, 400);

  state.activeSubtitle = legenda;
  if (elements.subtitlesBtnLabel) elements.subtitlesBtnLabel.textContent = legenda.language_label.split(' ')[0];
  showToast(`💬 Legenda ativada: ${legenda.language_label}`);
}

function initSubtitleEvents() {
  if (elements.subtitlesBtn) elements.subtitlesBtn.addEventListener('click', openSubtitlesModal);
  if (elements.closeSubtitlesBtn) {
    elements.closeSubtitlesBtn.addEventListener('click', () => {
      elements.subtitlesModal.style.display = 'none';
    });
  }
  if (elements.subtitlesModal) {
    elements.subtitlesModal.addEventListener('click', (e) => {
      if (e.target === elements.subtitlesModal) elements.subtitlesModal.style.display = 'none';
    });
  }
  if (elements.subtitlesList) {
    elements.subtitlesList.addEventListener('click', (e) => {
      const btn = e.target.closest('.torrent-option');
      if (!btn) return;
      elements.subtitlesModal.style.display = 'none';

      if (btn.dataset.subOff) {
        applySubtitle(null);
        renderSubtitlesList(state.availableSubtitles);
        return;
      }
      const legenda = state.availableSubtitles.find(l => l.id === btn.dataset.subId);
      if (legenda) applySubtitle(legenda);
    });
  }
}

// ------------------------------------------------- integração com o Cinema VOD
async function findTorrentForVodItem(item) {
  const isSeries = item.type === 'series' || item.type === 'tv';
  const mediaType = isSeries ? 'series' : 'movie';
  showToast('🧲 Procurando torrents deste título...');

  try {
    let movies = [];

    // Casar pelo IMDb ID é bem mais preciso que por nome (YTS para filme, EZTV para série)
    const detRes = await apiFetch(`/api/vod/details?id=${item.tmdb_id || item.id}&type=${isSeries ? 'tv' : 'movie'}`);
    const det = await detRes.json();
    const imdbId = det.details && det.details.imdb_id;
    if (imdbId) {
      const res = await apiFetch(`/api/torrent/search?imdb_id=${encodeURIComponent(imdbId)}&type=${mediaType}`);
      movies = (await res.json()).movies || [];
    }

    if (!movies.length) {
      const title = item.original_title || item.name || item.title;
      const res = await apiFetch(
        `/api/torrent/search?q=${encodeURIComponent(title)}&type=${mediaType}&min_seeds=1`
      );
      movies = (await res.json()).movies || [];
    }

    if (!movies.length) {
      showToast('⚠️ Nenhum torrent encontrado para este título. Tente o nome em inglês na aba Torrent.');
      return;
    }

    if (elements.vodDetailsModal) elements.vodDetailsModal.style.display = 'none';

    // Série tem vários episódios; filme normalmente vem num item só com várias qualidades
    if (isSeries || movies.length > 1) {
      openTorrentResultsList(
        movies,
        item.name || item.title,
        isSeries
          ? 'Episódios e temporadas encontrados. Os de mais seeds baixam mais rápido.'
          : 'Versões encontradas nos indexadores, ordenadas por seeds.'
      );
    } else {
      openTorrentOptions(movies[0]);
    }
  } catch (err) {
    showToast('❌ Falha na busca de torrents: ' + err.message);
  }
}

// ------------------------------------------------------------ eventos
function initTorrentEvents() {
  initSubtitleEvents();
  if (elements.viewTorrentBtn) elements.viewTorrentBtn.addEventListener('click', showTorrentView);
  if (elements.sidebarTorrentItem) elements.sidebarTorrentItem.addEventListener('click', showTorrentView);

  const submitMagnet = () => {
    const value = elements.torrentMagnetInput.value.trim();
    if (!value) return;
    startTorrent(value, { title: 'Torrent manual' });
    elements.torrentMagnetInput.value = '';
  };

  if (elements.torrentAddBtn) elements.torrentAddBtn.addEventListener('click', submitMagnet);
  if (elements.torrentMagnetInput) {
    elements.torrentMagnetInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitMagnet(); }
    });
    // Colar um magnet já dispara a reprodução
    elements.torrentMagnetInput.addEventListener('paste', (e) => {
      const text = (e.clipboardData || window.clipboardData).getData('text') || '';
      if (text.trim().startsWith('magnet:')) {
        e.preventDefault();
        elements.torrentMagnetInput.value = text.trim();
        submitMagnet();
      }
    });
  }

  if (elements.torrentChips) {
    elements.torrentChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.torrent-chip');
      if (!chip) return;
      elements.torrentChips.querySelectorAll('.torrent-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.torrentKind = chip.dataset.kind;
      refreshTorrentCatalog();
    });
  }

  if (elements.torrentMinSeeds) {
    elements.torrentMinSeeds.value = String(state.torrentMinSeeds);
    elements.torrentMinSeeds.addEventListener('change', (e) => {
      state.torrentMinSeeds = parseInt(e.target.value, 10) || 0;
      refreshTorrentCatalog();
    });
  }

  if (elements.torrentPlayWebBtn) elements.torrentPlayWebBtn.addEventListener('click', () => {
    state.torrentAutoPlayed = true;
    playTorrentInBrowser();
  });
  if (elements.torrentPlayMpvBtn) elements.torrentPlayMpvBtn.addEventListener('click', playTorrentInMpv);
  if (elements.torrentFilesBtn) elements.torrentFilesBtn.addEventListener('click', openTorrentFilesModal);
  if (elements.torrentRemoveBtn) elements.torrentRemoveBtn.addEventListener('click', removeActiveTorrent);

  if (elements.closeTorrentModalBtn) {
    elements.closeTorrentModalBtn.addEventListener('click', () => {
      elements.torrentModal.style.display = 'none';
    });
  }
  if (elements.torrentModal) {
    elements.torrentModal.addEventListener('click', (e) => {
      if (e.target === elements.torrentModal) elements.torrentModal.style.display = 'none';
    });
  }

  // Cliques nas opções do modal (qualidades ou arquivos internos)
  if (elements.torrentModalList) {
    elements.torrentModalList.addEventListener('click', (e) => {
      const btn = e.target.closest('.torrent-option');
      if (!btn) return;

      if (btn.dataset.fileIndex !== undefined) {
        selectTorrentFile(parseInt(btn.dataset.fileIndex, 10));
        return;
      }
      const magnet = btn.dataset.magnet ? decodeURIComponent(btn.dataset.magnet) : '';
      const label = btn.dataset.label ? decodeURIComponent(btn.dataset.label) : 'Torrent';
      if (magnet) {
        const ds = elements.torrentModalList.dataset;
        startTorrent(magnet, {
          title: label,
          poster: ds.poster || '',
          movieTitle: ds.movieTitle || '',
          year: ds.year || '',
          imdb_id: ds.imdb || '',
          tmdb_id: ds.tmdb || ''
        });
      }
    });
  }

  if (elements.vodDetailsTorrentBtn) {
    elements.vodDetailsTorrentBtn.addEventListener('click', () => {
      if (state.pendingVodDetailItem) findTorrentForVodItem(state.pendingVodDetailItem);
    });
  }
}

let toastTimeout = null;
function showToast(msg, type) {
  // O tipo é deduzido do emoji quando não vem explícito, para que todas as
  // chamadas existentes já ganhem a cor certa.
  if (!type) {
    if (msg.startsWith('❌')) type = 'error';
    else if (msg.startsWith('⚠️') || msg.startsWith('⏳')) type = 'warn';
    else if (msg.startsWith('✅') || msg.startsWith('🎬') || msg.startsWith('⚡')) type = 'success';
    else type = 'info';
  }

  elements.toast.textContent = msg;
  elements.toast.className = `toast toast-${type}`;
  elements.toast.style.display = 'block';
  if (toastTimeout) clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    elements.toast.style.display = 'none';
  }, type === 'error' ? 6000 : (type === 'warn' ? 4800 : 3200));
}
