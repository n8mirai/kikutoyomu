/* ==========================================================================
   SangOS — Pure Hyprland Tiling Workspace + User Wallpaper + macOS Dock
   - ZERO floating windows. Pure magnetic tiling:
       1 tile  -> Full (crisp 10px outer gap over user's profile wallpaper)
       2 tiles -> Left | Right (live vertical fault line)
       3 tiles -> Left Master | Right-Top + Right-Bottom (vertical + horizontal fault lines)
   - Drag Dock icon OR tile handle -> snap cleanly into Left / Right / Top-Right / Bottom-Right
   - True layout-expanding macOS Dock (width/height grow smoothly in flex flow -> ZERO icon overlap)
   - Right-click .tok[data-word] -> Live Dictionary tile pipe (Shift-hover #dict-pop untouched!)
   - Alt+F -> Shizumu / Ukabu Focus Mode (0px true edge-to-edge)
   - Alt+O -> Instant Classic Rail toggle
   ========================================================================== */

(() => {
  'use strict';

  const MIN_DESKTOP_W = 901;
  const STORAGE_PREFIX = 'sango.os.v3.';
  const VALID_TABS = new Set([
    'anime', 'subs', 'yt', 'yt-play', 'anki', 'books', 'cards', 'profile', 'seed', 'settings'
  ]);

  const APP_META = {
    anime:    { label: 'Watch',      group: 'watch' },
    subs:     { label: 'Anime',      group: 'watch' },
    yt:       { label: 'Tube',       group: 'yt' },
    'yt-play':{ label: 'Tube',       group: 'yt' },
    anki:     { label: 'Anki',       group: 'anki' },
    books:    { label: 'Dictionary', group: 'books' },
    cards:    { label: 'Cards',      group: 'cards' },
    profile:  { label: 'Profile',    group: 'profile' },
    seed:     { label: 'Engine',     group: 'seed' },
    settings: { label: 'Settings',   group: 'settings' }
  };

  const DOCK_APPS = [
    {
      id: 'watch',
      title: 'Watch · Anime',
      resolveTab: () => (typeof currentTrack !== 'undefined' && currentTrack ? 'subs' : 'anime'),
      matches: t => t === 'anime' || t === 'subs',
      svg: `<svg viewBox="0 0 64 64" fill="none" aria-hidden="true"><defs><linearGradient id="sangos-sg-mark" gradientUnits="userSpaceOnUse" x1="16" y1="8" x2="48" y2="58"><stop offset="0%" stop-color="#FF9A4D"/><stop offset="38%" stop-color="#FF5B5B"/><stop offset="76%" stop-color="#F42B5E"/><stop offset="100%" stop-color="#C81854"/></linearGradient></defs><path d="M11 49.5 C21 57.5 43 57.5 53 49.5" stroke="url(#sangos-sg-mark)" stroke-width="5.2" stroke-linecap="round"/><path d="M32 54 C32 45 31.5 39 26.5 32.5 C21.5 26 20 20 23.5 11.5" stroke="url(#sangos-sg-mark)" stroke-width="5.2" stroke-linecap="round"/><path d="M24 27.5 C19.5 24 16 21.5 13 19.5" stroke="url(#sangos-sg-mark)" stroke-width="4.9" stroke-linecap="round"/><path d="M27.5 33.5 C30 27 31.5 22 30.5 16" stroke="url(#sangos-sg-mark)" stroke-width="4.9" stroke-linecap="round"/><path d="M32 51 C33.5 42 36.5 36.5 41.5 31.5 C46 27 49 23.5 49.5 18.5" stroke="url(#sangos-sg-mark)" stroke-width="5.2" stroke-linecap="round"/><path d="M39 33 C39 25 38.5 19.5 39.5 12" stroke="url(#sangos-sg-mark)" stroke-width="5.0" stroke-linecap="round"/></svg>`
    },
    {
      id: 'yt',
      title: 'ImmersionTube',
      resolveTab: () => (typeof ytCurrentVideo !== 'undefined' && ytCurrentVideo ? 'yt-play' : 'yt'),
      matches: t => t === 'yt' || t === 'yt-play',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="4"/><polygon points="10 9 15.5 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>`
    },
    {
      id: 'anki',
      title: 'Anki Reps',
      resolveTab: () => 'anki',
      matches: t => t === 'anki',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2.5 14.9 8.7 21.6 9.6 16.7 14.2 17.9 20.9 12 17.6 6.1 20.9 7.3 14.2 2.4 9.6 9.1 8.7 12 2.5"/></svg>`
    },
    {
      id: 'books',
      title: 'Dictionary & Grammar',
      resolveTab: () => 'books',
      matches: t => t === 'books',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><circle cx="12.5" cy="9.5" r="2.6"/><line x1="14.5" y1="11.5" x2="16.4" y2="13.4"/></svg>`
    },
    {
      id: 'cards',
      title: 'Card Studio',
      resolveTab: () => 'cards',
      matches: t => t === 'cards',
      badgeSrc: '#cs-nav-badge',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="14" height="14" rx="2.5"/><path d="M7 6V4.5A1.5 1.5 0 0 1 8.5 3H19.5A1.5 1.5 0 0 1 21 4.5V15.5A1.5 1.5 0 0 1 19.5 17H17"/><line x1="10" y1="10" x2="10" y2="16"/><line x1="7" y1="13" x2="13" y2="13"/></svg>`
    },
    {
      id: 'profile',
      title: 'Profile · DMs · Arena',
      resolveTab: () => 'profile',
      matches: t => t === 'profile',
      badgeSrc: '#nav-notif-badge',
      isAvatar: true
    },
    {
      id: 'seed',
      title: 'Engine · Atlas · Forge',
      resolveTab: () => 'seed',
      matches: t => t === 'seed',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`
    },
    {
      id: 'settings',
      title: 'Settings',
      resolveTab: () => 'settings',
      matches: t => t === 'settings',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`
    }
  ];

  // Pure Hyprland tiling state (up to 3 simultaneous zero-overlap tiles: left, rightTop, rightBottom)
  // Defaults: Standard Classic Rail (enabled: false), Left-Edge Liquid Glass Dock (dockEdge: 'left')
  const os = {
    enabled: false,
    dockEdge: 'left', // 'left' | 'bottom'
    dockPinned: false,
    focusMode: false,
    splitX: 56, // % master width
    splitY: 52, // % top-right stack height
    tiles: {
      left: 'anime',
      rightTop: null,
      rightBottom: null
    },
    focusedTab: 'anime',
    suppressSetTabSync: false,
    dockHideTimer: null,
    toastTimer: null,
    lastPipedWord: '',
    lastBgUrl: ''
  };

  let wallEl = null;
  let dockZoneEl = null;
  let dockEl = null;
  let dockHoverEl = null;
  let dockAutopilotBtn = null;
  let dockFocusBtn = null;
  let dockEdgeBtn = null;
  let resizeLayerEl = null;
  let resizeHideTimer = null;
  let splitVEl = null;
  let splitHEl = null;
  let snapGhostEl = null;
  let toastEl = null;

  function isDesktop() {
    return window.innerWidth >= MIN_DESKTOP_W;
  }

  function isOn() {
    return os.enabled && isDesktop();
  }

  function storageKey() {
    const acct = (window.SangoAcct && typeof window.SangoAcct.id === 'function' && window.SangoAcct.id()) || 'default';
    return STORAGE_PREFIX + acct;
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(storageKey());
      if (!raw) return;
      const d = JSON.parse(raw);
      if (typeof d.enabled === 'boolean') os.enabled = d.enabled;
      if (d.dockEdge === 'bottom' || d.dockEdge === 'left') os.dockEdge = d.dockEdge;
      if (typeof d.dockPinned === 'boolean') os.dockPinned = d.dockPinned;
      if (typeof d.splitX === 'number' && d.splitX >= 26 && d.splitX <= 74) os.splitX = d.splitX;
      if (typeof d.splitY === 'number' && d.splitY >= 24 && d.splitY <= 76) os.splitY = d.splitY;
    } catch (_) {}
  }

  function savePrefs() {
    try {
      localStorage.setItem(storageKey(), JSON.stringify({
        enabled: os.enabled,
        dockEdge: os.dockEdge,
        dockPinned: os.dockPinned,
        splitX: Math.round(os.splitX * 10) / 10,
        splitY: Math.round(os.splitY * 10) / 10
      }));
    } catch (_) {}
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(os.toastTimer);
    os.toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove('show');
    }, 1700);
  }

  /* ================= USER PROFILE WALLPAPER SYNC ================= */
  function syncWallpaper() {
    if (!wallEl) return;
    let bg = '';
    try {
      const active = (typeof state !== 'undefined' && state && (state.active_account || (state.accounts && state.accounts[0]))) || null;
      if (active && active.background_url) bg = active.background_url;
      else if (typeof CR_DEFAULT_BG !== 'undefined' && CR_DEFAULT_BG) bg = CR_DEFAULT_BG;
    } catch (_) {}
    if (bg !== os.lastBgUrl) {
      os.lastBgUrl = bg;
      document.documentElement.style.setProperty('--sangos-bg-img', bg ? `url("${bg}")` : 'none');
    }
  }

  /* ================= TILING HELPERS ================= */
  function getOpenTabs() {
    const out = [];
    if (os.tiles.left) out.push(os.tiles.left);
    if (os.tiles.rightTop && !out.includes(os.tiles.rightTop)) out.push(os.tiles.rightTop);
    if (os.tiles.rightBottom && !out.includes(os.tiles.rightBottom)) out.push(os.tiles.rightBottom);
    return out;
  }

  function findTileSlot(tab) {
    if (os.tiles.left === tab) return 'left';
    if (os.tiles.rightTop === tab) return 'rightTop';
    if (os.tiles.rightBottom === tab) return 'rightBottom';
    return null;
  }

  function normalizeTiles() {
    // Eliminate duplicates and collapse gaps cleanly
    if (os.tiles.rightTop === os.tiles.left) os.tiles.rightTop = null;
    if (os.tiles.rightBottom === os.tiles.left || os.tiles.rightBottom === os.tiles.rightTop) os.tiles.rightBottom = null;
    if (!os.tiles.rightTop && os.tiles.rightBottom) {
      os.tiles.rightTop = os.tiles.rightBottom;
      os.tiles.rightBottom = null;
    }
    if (!os.tiles.left && os.tiles.rightTop) {
      os.tiles.left = os.tiles.rightTop;
      os.tiles.rightTop = os.tiles.rightBottom;
      os.tiles.rightBottom = null;
    }
    if (!os.tiles.left) {
      os.tiles.left = (typeof curTab !== 'undefined' && VALID_TABS.has(curTab)) ? curTab : 'anime';
    }
  }

  function removeFromAllSlots(tab) {
    if (os.tiles.left === tab) os.tiles.left = null;
    if (os.tiles.rightTop === tab) os.tiles.rightTop = null;
    if (os.tiles.rightBottom === tab) os.tiles.rightBottom = null;
  }

  function isVideoTabOpen() {
    const open = getOpenTabs();
    return open.includes('subs') || open.includes('yt-play');
  }

  function activateTabData(tab) {
    if (typeof setTab !== 'function') return;
    os.suppressSetTabSync = true;
    try {
      setTab(tab);
    } finally {
      os.suppressSetTabSync = false;
    }
  }

  function focusTile(tab) {
    if (!VALID_TABS.has(tab)) return;
    os.focusedTab = tab;
    if (typeof curTab !== 'undefined') curTab = tab;
    applyLayout();
  }

  function snapTile(tab, targetZone) {
    if (!VALID_TABS.has(tab)) return;
    const prevLeft = os.tiles.left;
    const prevRT = os.tiles.rightTop;

    removeFromAllSlots(tab);

    if (targetZone === 'full') {
      os.tiles.left = tab;
      os.tiles.rightTop = null;
      os.tiles.rightBottom = null;
    } else if (targetZone === 'left') {
      if (prevLeft && prevLeft !== tab && !os.tiles.rightTop) {
        os.tiles.rightTop = prevLeft;
      }
      os.tiles.left = tab;
    } else if (targetZone === 'right' || targetZone === 'right-top') {
      if (!os.tiles.left) os.tiles.left = (prevLeft && prevLeft !== tab) ? prevLeft : (prevRT && prevRT !== tab ? prevRT : 'anime');
      if (targetZone === 'right-top' && os.tiles.rightTop && os.tiles.rightTop !== tab && !os.tiles.rightBottom) {
        os.tiles.rightBottom = os.tiles.rightTop;
      }
      os.tiles.rightTop = tab;
    } else if (targetZone === 'right-bottom') {
      if (!os.tiles.left) os.tiles.left = (prevLeft && prevLeft !== tab) ? prevLeft : 'anime';
      if (!os.tiles.rightTop) {
        os.tiles.rightTop = tab;
      } else {
        os.tiles.rightBottom = tab;
      }
    }

    normalizeTiles();
    os.focusedTab = tab;
    os.focusMode = false;
    activateTabData(tab);
    applyLayout();
  }

  function openTileSplit(tab) {
    if (!VALID_TABS.has(tab)) return;
    if (findTileSlot(tab)) {
      focusTile(tab);
      return;
    }
    if (!os.tiles.left) {
      os.tiles.left = tab;
    } else if (!os.tiles.rightTop) {
      os.tiles.rightTop = tab;
    } else if (!os.tiles.rightBottom) {
      os.tiles.rightBottom = tab;
    } else {
      os.tiles.rightBottom = tab;
    }
    normalizeTiles();
    os.focusedTab = tab;
    os.focusMode = false;
    activateTabData(tab);
    applyLayout();
  }

  function openTileInPrimary(tab) {
    if (!VALID_TABS.has(tab)) return;
    if (findTileSlot(tab)) {
      focusTile(tab);
      return;
    }
    const g = APP_META[tab]?.group;
    if (os.tiles.left && APP_META[os.tiles.left]?.group === g) os.tiles.left = tab;
    else if (os.tiles.rightTop && APP_META[os.tiles.rightTop]?.group === g) os.tiles.rightTop = tab;
    else if (os.tiles.rightBottom && APP_META[os.tiles.rightBottom]?.group === g) os.tiles.rightBottom = tab;
    else if (os.focusedTab === os.tiles.rightTop) os.tiles.rightTop = tab;
    else if (os.focusedTab === os.tiles.rightBottom) os.tiles.rightBottom = tab;
    else os.tiles.left = tab;

    normalizeTiles();
    os.focusedTab = tab;
    activateTabData(tab);
    applyLayout();
  }

  function swapTile(tab) {
    const slot = findTileSlot(tab);
    if (!slot) return;
    if (slot === 'left' && os.tiles.rightTop) {
      const tmp = os.tiles.left;
      os.tiles.left = os.tiles.rightTop;
      os.tiles.rightTop = tmp;
    } else if (slot === 'rightTop' && os.tiles.left) {
      const tmp = os.tiles.left;
      os.tiles.left = os.tiles.rightTop;
      os.tiles.rightTop = tmp;
    } else if (slot === 'rightBottom' && os.tiles.rightTop) {
      const tmp = os.tiles.rightTop;
      os.tiles.rightTop = os.tiles.rightBottom;
      os.tiles.rightBottom = tmp;
    }
    applyLayout();
  }

  function closeTile(tab) {
    const open = getOpenTabs();
    if (open.length <= 1) {
      if (tab !== 'anime') openTileInPrimary('anime');
      return;
    }
    removeFromAllSlots(tab);
    normalizeTiles();
    const rem = getOpenTabs();
    os.focusedTab = rem[rem.length - 1] || 'anime';
    os.focusMode = false;
    applyLayout();
  }

  function onTabActivated(t) {
    if (!isOn() || !VALID_TABS.has(t)) return;
    if (!os.suppressSetTabSync) {
      if (findTileSlot(t)) {
        os.focusedTab = t;
      } else {
        const g = APP_META[t]?.group;
        if (os.tiles.left && APP_META[os.tiles.left]?.group === g) os.tiles.left = t;
        else if (os.tiles.rightTop && APP_META[os.tiles.rightTop]?.group === g) os.tiles.rightTop = t;
        else if (os.tiles.rightBottom && APP_META[os.tiles.rightBottom]?.group === g) os.tiles.rightBottom = t;
        else if (os.focusedTab === os.tiles.rightTop) os.tiles.rightTop = t;
        else if (os.focusedTab === os.tiles.rightBottom) os.tiles.rightBottom = t;
        else os.tiles.left = t;
        normalizeTiles();
        os.focusedTab = t;
      }
    }
    applyLayout();
  }

  function shouldPreservePlayback(nextTab) {
    if (!isOn()) return false;
    if (nextTab === 'books' || nextTab === 'cards' || nextTab === 'profile' || nextTab === 'settings' || nextTab === 'seed' || nextTab === 'anki') {
      return isVideoTabOpen();
    }
    return false;
  }

  /* ================= TILE CHROME (HOVER-ONLY, ZERO WINDOW BARS) ================= */
  function ensureTileChrome(pane, tab) {
    if (!pane) return;
    let topZone = pane.querySelector(':scope > .sangos-tile-top-zone');
    if (!topZone) {
      topZone = document.createElement('div');
      topZone.className = 'sangos-tile-top-zone';
      pane.appendChild(topZone);
      topZone.addEventListener('pointerenter', () => pane.classList.add('sangos-chrome-reveal'));
    }

    let chrome = pane.querySelector(':scope > .sangos-tile-chrome');
    if (!chrome) {
      chrome = document.createElement('div');
      chrome.className = 'sangos-tile-chrome';
      const meta = APP_META[tab] || { label: tab };
      chrome.innerHTML = `
        <span class="sangos-tile-title">
          <span>${meta.label}</span>
          <span class="sangos-tile-pipe"></span>
        </span>
        ${tab === 'books' ? `<button type="button" class="sangos-chrome-btn rail-btn" title="Toggle Index Rail"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="9" y1="4" x2="9" y2="20"/></svg></button>` : ''}
        <button type="button" class="sangos-chrome-btn swap-btn" title="Swap Tile"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><polyline points="17 2 21 6 17 10"/><path d="M3 6h18"/><polyline points="7 22 3 18 7 14"/><path d="M21 18H3"/></svg></button>
        <button type="button" class="sangos-chrome-btn close-btn" title="Close Tile"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg></button>
      `;
      pane.appendChild(chrome);

      pane.addEventListener('pointerleave', () => pane.classList.remove('sangos-chrome-reveal'));
      pane.addEventListener('pointermove', (e) => {
        const r = pane.getBoundingClientRect();
        if (e.clientY - r.top > 46 && !chrome.matches(':hover')) {
          pane.classList.remove('sangos-chrome-reveal');
        }
      });
      pane.addEventListener('pointerdown', () => {
        if (!isOn()) return;
        focusTile(pane.id.replace(/^v-/, ''));
      }, { capture: true });

      // Drag tile pill -> pure Hyprland snap zones ONLY (zero floating!)
      chrome.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        e.preventDefault();
        startSnapDrag(tab, e);
      });

      const railBtn = chrome.querySelector('.rail-btn');
      if (railBtn) {
        railBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          pane.classList.toggle('sangos-show-rail');
        });
      }
      chrome.querySelector('.swap-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        swapTile(tab);
      });
      chrome.querySelector('.close-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        closeTile(tab);
      });
    }

    if (tab === 'books') {
      const pipe = chrome.querySelector('.sangos-tile-pipe');
      if (pipe) pipe.textContent = os.lastPipedWord ? `→ ${os.lastPipedWord}` : '';
    }
  }

  /* ================= APPLY HYPRLAND LAYOUT ================= */
  function applyLayout() {
    const on = isOn();
    document.body.classList.toggle('sangos-on', on);
    if (!on) {
      document.body.classList.remove('sangos-multi', 'sangos-split-v', 'sangos-split-h', 'sangos-focus');
      document.querySelectorAll('.view-pane.sangos-tile').forEach(p => {
        p.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal', 'sangos-show-rail');
        p.removeAttribute('data-tile');
      });
      syncClassicNavToggle();
      return;
    }

    syncWallpaper();
    normalizeTiles();

    const openTabs = getOpenTabs();
    const openSet = new Set(openTabs);
    const hasRight = Boolean(os.tiles.rightTop);
    const hasStack = Boolean(os.tiles.rightTop && os.tiles.rightBottom);
    const isMulti = openSet.size > 1;

    if (!openSet.has(os.focusedTab)) os.focusedTab = os.tiles.left;

    document.documentElement.style.setProperty('--sangos-split-x', `${os.splitX}%`);
    document.documentElement.style.setProperty('--sangos-split-y', `${os.splitY}%`);
    document.body.classList.toggle('sangos-multi', isMulti);
    document.body.classList.toggle('sangos-split-v', hasRight);
    document.body.classList.toggle('sangos-split-h', hasStack);
    document.body.classList.toggle('sangos-focus', os.focusMode && isMulti);

    VALID_TABS.forEach(tab => {
      const pane = document.getElementById('v-' + tab);
      if (!pane) return;

      if (!openSet.has(tab)) {
        pane.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal');
        pane.removeAttribute('data-tile');
        if (tab === 'yt-play' && typeof ytCurrentVideo !== 'undefined' && ytCurrentVideo) {
          pane.hidden = false;
          pane.classList.add('bg-playing');
        } else {
          pane.hidden = true;
        }
        return;
      }

      pane.hidden = false;
      if (tab === 'yt-play') pane.classList.remove('bg-playing');
      pane.classList.add('sangos-tile');
      pane.classList.toggle('sangos-focused', tab === os.focusedTab);
      ensureTileChrome(pane, tab);

      if (!hasRight) {
        pane.setAttribute('data-tile', 'full');
      } else if (tab === os.tiles.left) {
        pane.setAttribute('data-tile', 'left');
      } else if (tab === os.tiles.rightTop) {
        pane.setAttribute('data-tile', hasStack ? 'right-top' : 'right');
      } else if (tab === os.tiles.rightBottom) {
        pane.setAttribute('data-tile', 'right-bottom');
      }
    });

    syncDockUI();
    syncClassicNavToggle();
    if (typeof syncMiniPip === 'function') syncMiniPip();
  }

  /* ================= PURE SNAP-ONLY DRAGGING (ZERO FLOATING) ================= */
  function detectSnapZone(clientX, clientY) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (clientX < vw * 0.44) return 'left';
    if (os.tiles.rightTop) {
      if (clientY < vh * 0.48) return 'right-top';
      return 'right-bottom';
    }
    return 'right';
  }

  function showSnapGhost(zone) {
    if (!snapGhostEl) return;
    if (!zone) {
      snapGhostEl.classList.remove('show');
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const sx = Math.round(vw * (os.splitX / 100));
    const sy = Math.round(vh * (os.splitY / 100));

    if (zone === 'left') {
      snapGhostEl.style.left = '0px';
      snapGhostEl.style.top = '0px';
      snapGhostEl.style.width = `${sx}px`;
      snapGhostEl.style.height = `${vh}px`;
    } else if (zone === 'right') {
      snapGhostEl.style.left = `${sx}px`;
      snapGhostEl.style.top = '0px';
      snapGhostEl.style.width = `${vw - sx}px`;
      snapGhostEl.style.height = `${vh}px`;
    } else if (zone === 'right-top') {
      snapGhostEl.style.left = `${sx}px`;
      snapGhostEl.style.top = '0px';
      snapGhostEl.style.width = `${vw - sx}px`;
      snapGhostEl.style.height = `${sy}px`;
    } else if (zone === 'right-bottom') {
      snapGhostEl.style.left = `${sx}px`;
      snapGhostEl.style.top = `${sy}px`;
      snapGhostEl.style.width = `${vw - sx}px`;
      snapGhostEl.style.height = `${vh - sy}px`;
    }
    snapGhostEl.classList.add('show');
  }

  function startSnapDrag(tab, startEv) {
    const sx = startEv.clientX;
    const sy = startEv.clientY;
    let dragging = false;
    let zone = null;

    const onMove = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 16) return;
      if (!dragging) {
        dragging = true;
        document.body.classList.add('sangos-suppress-dock');
      }
      zone = detectSnapZone(ev.clientX, ev.clientY);
      showSnapGhost(zone);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.classList.remove('sangos-suppress-dock');
      showSnapGhost(null);
      if (dragging && zone) {
        snapTile(tab, zone);
        showToast(`Tiled ${APP_META[tab]?.label || tab}`);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  /* ================= 120FPS FROSTED ICON RESIZE VEIL ================= */
  function getAppIconHtml(tab) {
    const app = DOCK_APPS.find(a => a.matches(tab));
    if (!app) return '';
    if (app.isAvatar) {
      const srcPill = document.getElementById('b-acct');
      const srcFace = document.getElementById('b-acct-face');
      const bg = (srcPill && srcPill.style.background) ? srcPill.style.background : '#F59E0B';
      const inner = srcFace ? srcFace.innerHTML : 'N';
      return `<span class="sangos-dock-avatar" style="background:${bg}">${inner}</span>`;
    }
    return app.svg || '';
  }

  function showResizeVeil() {
    if (!resizeLayerEl) return;
    clearTimeout(resizeHideTimer);
    document.documentElement.style.setProperty('--sangos-drag-x', `${os.splitX}%`);
    document.documentElement.style.setProperty('--sangos-drag-y', `${os.splitY}%`);

    const hasStack = Boolean(os.tiles.rightTop && os.tiles.rightBottom);
    const entries = [];
    if (os.tiles.left) entries.push({ slot: 'left', tab: os.tiles.left });
    if (os.tiles.rightTop) entries.push({ slot: hasStack ? 'right-top' : 'right', tab: os.tiles.rightTop });
    if (os.tiles.rightBottom) entries.push({ slot: 'right-bottom', tab: os.tiles.rightBottom });

    resizeLayerEl.innerHTML = entries.map(({ slot, tab }) => {
      const label = APP_META[tab]?.label || tab;
      return `
        <div class="sangos-resize-card" data-slot="${slot}">
          <div class="sangos-resize-icon">${getAppIconHtml(tab)}</div>
          <div class="sangos-resize-label">${label}</div>
        </div>
      `;
    }).join('');
    resizeLayerEl.hidden = false;
    // Force style frame so opacity transitions smoothly from 0 -> 1
    void resizeLayerEl.offsetWidth;
    resizeLayerEl.classList.add('active');
  }

  function hideResizeVeil() {
    if (!resizeLayerEl) return;
    resizeLayerEl.classList.remove('active');
    clearTimeout(resizeHideTimer);
    resizeHideTimer = setTimeout(() => {
      if (resizeLayerEl && !resizeLayerEl.classList.contains('active')) {
        resizeLayerEl.hidden = true;
        resizeLayerEl.innerHTML = '';
      }
    }, 180);
  }

  /* ================= FAULT-LINE SPLITTERS (VERTICAL + HORIZONTAL) ================= */
  function mountSplitters() {
    resizeLayerEl = document.createElement('div');
    resizeLayerEl.id = 'sangos-resize-layer';
    resizeLayerEl.hidden = true;
    document.body.appendChild(resizeLayerEl);

    splitVEl = document.createElement('div');
    splitVEl.id = 'sangos-split-v';
    splitVEl.title = 'Drag to resize split · Double-click for 50/50';
    document.body.appendChild(splitVEl);

    splitVEl.addEventListener('dblclick', () => {
      os.splitX = 50;
      savePrefs();
      applyLayout();
    });
    splitVEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      let draftX = os.splitX;
      let rafPending = false;
      splitVEl.classList.add('dragging');
      document.body.classList.add('sangos-resizing', 'sangos-suppress-dock');
      showResizeVeil();

      const onMove = (ev) => {
        draftX = Math.max(26, Math.min(74, (ev.clientX / window.innerWidth) * 100));
        if (!rafPending) {
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            document.documentElement.style.setProperty('--sangos-drag-x', `${draftX}%`);
          });
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        os.splitX = draftX;
        document.documentElement.style.setProperty('--sangos-split-x', `${os.splitX}%`);
        document.documentElement.style.setProperty('--sangos-drag-x', `${os.splitX}%`);
        splitVEl.classList.remove('dragging');
        document.body.classList.remove('sangos-resizing', 'sangos-suppress-dock');
        hideResizeVeil();
        savePrefs();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    splitHEl = document.createElement('div');
    splitHEl.id = 'sangos-split-h';
    splitHEl.title = 'Drag to resize stack · Double-click for 50/50';
    document.body.appendChild(splitHEl);

    splitHEl.addEventListener('dblclick', () => {
      os.splitY = 50;
      savePrefs();
      applyLayout();
    });
    splitHEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      let draftY = os.splitY;
      let rafPending = false;
      splitHEl.classList.add('dragging');
      document.body.classList.add('sangos-resizing', 'sangos-suppress-dock');
      showResizeVeil();

      const onMove = (ev) => {
        draftY = Math.max(24, Math.min(76, (ev.clientY / window.innerHeight) * 100));
        if (!rafPending) {
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            document.documentElement.style.setProperty('--sangos-drag-y', `${draftY}%`);
          });
        }
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        os.splitY = draftY;
        document.documentElement.style.setProperty('--sangos-split-y', `${os.splitY}%`);
        document.documentElement.style.setProperty('--sangos-drag-y', `${os.splitY}%`);
        splitHEl.classList.remove('dragging');
        document.body.classList.remove('sangos-resizing', 'sangos-suppress-dock');
        hideResizeVeil();
        savePrefs();
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });
  }

  /* ================= SPRING-PHYSICS LIQUID GLASS DOCK =================
     - Fixed baseline center coordinates (eliminates DOM-mutation feedback jitter)
     - Damped spring rAF loop (sleeps completely at rest -> 0% idle CPU)
     - Primary-axis slot expands smoothly in flow (38px -> 48px) while cross-axis stays
       strictly 44px inside the 56px glass capsule (0px box-breakage, 0px overlap)
     - Single gliding magnetic hover pill tracks hovered icon smoothly
     =================================================================== */
  const DOCK_BASE_MAIN = 38;
  const DOCK_MAX_EXTRA = 10;  // 38px -> 48px along primary axis
  const DOCK_MAX_SCALE = 0.24; // 1.00 -> 1.24 inner glyph scale
  const DOCK_RADIUS = 104;
  const dockSpring = {
    btns: [],
    baseOffsets: [], // fixed center offset relative to dock origin along primary axis
    dockOrigin: 0,
    values: [],      // current [0..1] intensity per button
    vels: [],        // spring velocity per button
    targets: [],     // target [0..1] intensity per button
    pointerPos: null,
    hoveredIdx: -1,
    pillPos: 0,
    pillVel: 0,
    pillSize: DOCK_BASE_MAIN,
    pillSizeVel: 0,
    pillInit: false,
    rafId: 0,
    lastTs: 0
  };

  function captureDockBaselines() {
    if (!dockEl) return;
    const isLeft = os.dockEdge === 'left';
    const dRect = dockEl.getBoundingClientRect();
    dockSpring.dockOrigin = isLeft ? dRect.top : dRect.left;
    const btns = Array.from(dockEl.querySelectorAll('.sangos-dock-btn'));
    dockSpring.btns = btns;
    if (dockSpring.values.length !== btns.length) {
      dockSpring.values = btns.map(() => 0);
      dockSpring.vels = btns.map(() => 0);
      dockSpring.targets = btns.map(() => 0);
    }
    // Only record baseline offsets when resting (no active magnification), so baselines stay rock-solid
    const isAtRest = dockSpring.values.every(v => v < 0.02);
    if (isAtRest || dockSpring.baseOffsets.length !== btns.length) {
      dockSpring.baseOffsets = btns.map(btn => {
        const r = btn.getBoundingClientRect();
        return isLeft ? (r.top + r.height / 2 - dRect.top) : (r.left + r.width / 2 - dRect.left);
      });
    }
  }

  function updateDockTargets() {
    const pos = dockSpring.pointerPos;
    const n = dockSpring.btns.length;
    if (pos === null) {
      for (let i = 0; i < n; i++) dockSpring.targets[i] = 0;
      return;
    }
    const rel = pos - dockSpring.dockOrigin;
    for (let i = 0; i < n; i++) {
      const dist = Math.abs(rel - (dockSpring.baseOffsets[i] ?? 0));
      if (dist >= DOCK_RADIUS) {
        dockSpring.targets[i] = 0;
      } else {
        const u = Math.cos((dist / DOCK_RADIUS) * (Math.PI / 2));
        dockSpring.targets[i] = u * u;
      }
    }
  }

  function tickDockSpring(ts) {
    dockSpring.rafId = 0;
    const dt = dockSpring.lastTs ? Math.min(0.032, (ts - dockSpring.lastTs) / 1000) : 0.016;
    dockSpring.lastTs = ts;

    const k = 310; // crisp Apple-like spring stiffness
    const c = 26;  // critical-ish damping (zero ugly wobble)
    let active = false;

    const n = dockSpring.btns.length;
    for (let i = 0; i < n; i++) {
      const x = dockSpring.values[i];
      const v = dockSpring.vels[i];
      const target = dockSpring.targets[i];
      const acc = k * (target - x) - c * v;
      let nv = v + acc * dt;
      let nx = x + nv * dt;
      if (Math.abs(target - nx) < 0.002 && Math.abs(nv) < 0.005) {
        nx = target;
        nv = 0;
      } else {
        active = true;
      }
      nx = Math.max(0, Math.min(1.08, nx));
      dockSpring.values[i] = nx;
      dockSpring.vels[i] = nv;

      const btn = dockSpring.btns[i];
      const mainPx = DOCK_BASE_MAIN + DOCK_MAX_EXTRA * nx;
      const glyphScale = 1 + DOCK_MAX_SCALE * nx;
      btn.style.setProperty('--dock-main', `${mainPx.toFixed(2)}px`);
      btn.style.setProperty('--dock-scale', glyphScale.toFixed(3));
    }

    // Smoothly glide the single magnetic Liquid Glass hover capsule to hovered button
    if (dockHoverEl && dockEl) {
      const idx = dockSpring.hoveredIdx;
      const isLeft = os.dockEdge === 'left';
      if (idx >= 0 && idx < n) {
        const btn = dockSpring.btns[idx];
        const targetPos = isLeft ? btn.offsetTop : btn.offsetLeft;
        const targetSize = isLeft ? btn.offsetHeight : btn.offsetWidth;
        if (!dockSpring.pillInit) {
          dockSpring.pillPos = targetPos;
          dockSpring.pillSize = targetSize;
          dockSpring.pillVel = 0;
          dockSpring.pillSizeVel = 0;
          dockSpring.pillInit = true;
        } else {
          const pk = 420;
          const pc = 32;
          const pAcc = pk * (targetPos - dockSpring.pillPos) - pc * dockSpring.pillVel;
          dockSpring.pillVel += pAcc * dt;
          dockSpring.pillPos += dockSpring.pillVel * dt;
          const sAcc = pk * (targetSize - dockSpring.pillSize) - pc * dockSpring.pillSizeVel;
          dockSpring.pillSizeVel += sAcc * dt;
          dockSpring.pillSize += dockSpring.pillSizeVel * dt;
          if (Math.abs(targetPos - dockSpring.pillPos) > 0.15 || Math.abs(dockSpring.pillVel) > 0.5) {
            active = true;
          }
        }
        if (isLeft) {
          dockHoverEl.style.width = '44px';
          dockHoverEl.style.height = `${dockSpring.pillSize.toFixed(1)}px`;
          dockHoverEl.style.transform = `translate3d(6px, ${dockSpring.pillPos.toFixed(1)}px, 0)`;
        } else {
          dockHoverEl.style.width = `${dockSpring.pillSize.toFixed(1)}px`;
          dockHoverEl.style.height = '44px';
          dockHoverEl.style.transform = `translate3d(${dockSpring.pillPos.toFixed(1)}px, 6px, 0)`;
        }
        dockHoverEl.classList.add('show');
      } else {
        dockHoverEl.classList.remove('show');
        dockSpring.pillInit = false;
      }
    }

    if (active) {
      dockSpring.rafId = requestAnimationFrame(tickDockSpring);
    } else {
      dockSpring.lastTs = 0;
    }
  }

  function kickDockSpring() {
    if (!dockSpring.rafId) {
      dockSpring.lastTs = 0;
      dockSpring.rafId = requestAnimationFrame(tickDockSpring);
    }
  }

  function openDock() {
    clearTimeout(os.dockHideTimer);
    if (dockZoneEl) dockZoneEl.classList.add('dock-open');
  }

  function scheduleCloseDock(delay = 280) {
    clearTimeout(os.dockHideTimer);
    os.dockHideTimer = setTimeout(() => {
      if (dockZoneEl && !os.dockPinned && !dockEl?.matches(':hover')) {
        dockZoneEl.classList.remove('dock-open');
        resetDockSizes();
      }
    }, delay);
  }

  function resetDockSizes() {
    dockSpring.pointerPos = null;
    dockSpring.hoveredIdx = -1;
    updateDockTargets();
    kickDockSpring();
  }

  function handleDockMagnify(ev) {
    if (!dockEl) return;
    const isLeft = os.dockEdge === 'left';
    captureDockBaselines();
    dockSpring.pointerPos = isLeft ? ev.clientY : ev.clientX;
    const btn = ev.target && ev.target.closest ? ev.target.closest('.sangos-dock-btn') : null;
    if (btn) {
      const idx = dockSpring.btns.indexOf(btn);
      if (idx >= 0) dockSpring.hoveredIdx = idx;
    }
    updateDockTargets();
    kickDockSpring();
  }

  function mountDock() {
    dockZoneEl = document.createElement('div');
    dockZoneEl.id = 'sangos-dock-zone';
    dockZoneEl.setAttribute('data-edge', os.dockEdge);
    dockZoneEl.innerHTML = `
      <div class="sangos-dock-sensor" aria-hidden="true"></div>
      <div class="sangos-dock-hint" title="Hover for SangOS Dock"></div>
      <div id="sangos-dock" role="toolbar" aria-label="SangOS Dock">
        <div id="sangos-dock-hover" aria-hidden="true"></div>
      </div>
    `;
    document.body.appendChild(dockZoneEl);
    dockEl = dockZoneEl.querySelector('#sangos-dock');
    dockHoverEl = dockZoneEl.querySelector('#sangos-dock-hover');

    const sensor = dockZoneEl.querySelector('.sangos-dock-sensor');
    const hint = dockZoneEl.querySelector('.sangos-dock-hint');

    [sensor, hint, dockEl].forEach(el => {
      el.addEventListener('pointerenter', openDock);
      el.addEventListener('pointerleave', () => scheduleCloseDock(280));
    });
    hint.addEventListener('click', openDock);
    dockEl.addEventListener('pointerenter', captureDockBaselines);
    dockEl.addEventListener('pointermove', handleDockMagnify);
    dockEl.addEventListener('pointerleave', resetDockSizes);

    for (const app of DOCK_APPS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sangos-dock-btn';
      btn.dataset.dockApp = app.id;
      btn.innerHTML = `
        <span class="sangos-dock-glyph">${app.isAvatar ? `<span class="sangos-dock-avatar" id="sangos-dock-avatar">N</span>` : app.svg}</span>
        <span class="sangos-dock-badge" hidden></span>
        <span class="sangos-dock-dot" aria-hidden="true"></span>
        <span class="sangos-dock-tip">${app.title}</span>
      `;
      btn.addEventListener('pointerdown', (e) => {
        if (e.button === 0) startSnapDrag(app.resolveTab(), e);
      });
      btn.addEventListener('click', (e) => {
        const tab = app.resolveTab();
        if (e.shiftKey) {
          openTileSplit(tab);
          showToast(`Tiled · ${app.title}`);
        } else {
          openTileInPrimary(tab);
        }
      });
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        openTileSplit(app.resolveTab());
        showToast(`Tiled · ${app.title}`);
      });
      dockEl.appendChild(btn);
    }

    const div = document.createElement('span');
    div.className = 'sangos-dock-div';
    dockEl.appendChild(div);

    const addUtilBtn = (id, title, svg, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sangos-dock-btn';
      b.id = id;
      b.innerHTML = `<span class="sangos-dock-glyph">${svg}</span><span class="sangos-dock-tip">${title}</span>`;
      b.addEventListener('click', onClick);
      dockEl.appendChild(b);
      return b;
    };

    dockAutopilotBtn = addUtilBtn(
      'sangos-dock-autopilot',
      'Autopilot',
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.1 5.1L19.2 10.2l-5.1 2.1L12 17.4l-2.1-5.1-5.1-2.1 5.1-2.1L12 3z"/><path d="M19 3v3M17.5 4.5h3"/></svg>`,
      () => {
        const nativeBtn = document.getElementById('nav-autopilot-btn');
        if (nativeBtn) nativeBtn.click();
        setTimeout(syncDockUI, 60);
      }
    );

    dockFocusBtn = addUtilBtn(
      'sangos-dock-focus',
      'Focus Mode (Alt+F)',
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/></svg>`,
      toggleFocusMode
    );

    dockEdgeBtn = addUtilBtn(
      'sangos-dock-edge',
      'Dock Edge (Bottom / Left)',
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="7" y1="16" x2="17" y2="16"/></svg>`,
      toggleDockEdge
    );

    addUtilBtn(
      'sangos-dock-classic',
      'Classic Rail (Alt+O)',
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="9" y1="4" x2="9" y2="20"/></svg>`,
      toggleEnabled
    );
  }

  function syncDockUI() {
    if (!dockZoneEl || !dockEl) return;
    dockZoneEl.setAttribute('data-edge', os.dockEdge);
    dockZoneEl.classList.toggle('dock-pinned', os.dockPinned);

    const openTabs = getOpenTabs();

    for (const app of DOCK_APPS) {
      const btn = dockEl.querySelector(`[data-dock-app="${app.id}"]`);
      if (!btn) continue;
      const isOpen = openTabs.some(t => app.matches(t));
      const isFocused = app.matches(os.focusedTab);
      btn.classList.toggle('is-open', isOpen);
      btn.classList.toggle('is-focused', isFocused);

      if (app.badgeSrc) {
        const src = document.querySelector(app.badgeSrc);
        const dst = btn.querySelector('.sangos-dock-badge');
        if (src && dst) {
          const txt = (src.textContent || '').trim();
          const visible = !src.hidden && txt !== '' && txt !== '0';
          dst.hidden = !visible;
          if (visible) dst.textContent = txt;
        }
      }
      if (app.isAvatar) {
        const srcPill = document.getElementById('b-acct');
        const srcFace = document.getElementById('b-acct-face');
        const dstAv = btn.querySelector('#sangos-dock-avatar');
        if (srcPill && dstAv) {
          if (srcPill.style.background) dstAv.style.background = srcPill.style.background;
          if (srcFace) dstAv.innerHTML = srcFace.innerHTML;
        }
      }
    }

    const apSrc = document.getElementById('nav-autopilot-btn');
    if (apSrc && dockAutopilotBtn) {
      dockAutopilotBtn.classList.toggle('is-on', apSrc.getAttribute('aria-pressed') === 'true');
    }
    if (dockFocusBtn) dockFocusBtn.classList.toggle('is-on', os.focusMode);
    if (dockEdgeBtn) {
      const tip = dockEdgeBtn.querySelector('.sangos-dock-tip');
      if (tip) tip.textContent = os.dockEdge === 'bottom' ? 'Move Dock to Left Edge' : 'Move Dock to Bottom Edge';
    }
  }

  function syncClassicNavToggle() {
    const tray = document.getElementById('nav-group-misc');
    if (!tray) return;
    let btn = document.getElementById('sangos-classic-toggle');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-btn';
      btn.id = 'sangos-classic-toggle';
      btn.title = 'Enter SangOS Tiling Workspace (Alt+O)';
      btn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><line x1="12" y1="4" x2="12" y2="20"/></svg>`;
      btn.addEventListener('click', toggleEnabled);
      tray.appendChild(btn);
    }
    btn.hidden = isOn() || !isDesktop();
  }

  /* ================= RIGHT-CLICK .tok -> LIVE DICTIONARY TILE PIPE ================= */
  function mountTokenRightClickPipe() {
    document.addEventListener('contextmenu', (e) => {
      if (!isOn()) return;
      const tok = e.target && e.target.closest ? e.target.closest('.tok[data-word], .dict-mono-tok[data-word]') : null;
      if (!tok) return;

      const word = (tok.dataset.word || tok.textContent || '').trim();
      const read = (tok.dataset.read || '').trim();
      if (!word) return;

      e.preventDefault();
      os.lastPipedWord = word;

      if (!findTileSlot('books')) {
        if (os.tiles.left && os.tiles.left !== 'books') {
          if (!os.tiles.rightTop) os.tiles.rightTop = 'books';
          else os.tiles.rightBottom = 'books';
        } else {
          os.tiles.left = 'books';
        }
      }
      os.focusMode = false;

      os.suppressSetTabSync = true;
      try {
        if (typeof openInDictStudio === 'function') openInDictStudio(word, read);
      } finally {
        os.suppressSetTabSync = false;
      }

      applyLayout();
      showToast(`Dictionary → ${word}`);
    });
  }

  /* ================= SHORTCUTS & TOGGLES ================= */
  function toggleFocusMode() {
    if (!isOn()) return;
    if (getOpenTabs().length <= 1) {
      os.focusMode = !os.focusMode;
      applyLayout();
      showToast(os.focusMode ? 'Edge-to-Edge Focus' : 'Tiled Gap Restored');
      return;
    }
    os.focusMode = !os.focusMode;
    applyLayout();
    showToast(os.focusMode ? 'Shizumu · Focus Mode' : 'Ukabu · Tiling Restored');
  }

  function toggleDockEdge() {
    os.dockEdge = os.dockEdge === 'left' ? 'bottom' : 'left';
    dockSpring.baseOffsets = [];
    dockSpring.pillInit = false;
    resetDockSizes();
    savePrefs();
    syncDockUI();
    showToast(os.dockEdge === 'left' ? 'Dock on Left Edge' : 'Dock on Bottom Edge');
  }

  function toggleEnabled() {
    os.enabled = !os.enabled;
    savePrefs();
    if (!os.enabled) {
      const target = os.focusedTab || os.tiles.left || 'anime';
      applyLayout();
      if (typeof setTab === 'function') setTab(target);
      showToast('Classic Rail Mode (Alt+O for SangOS)');
    } else {
      os.tiles.left = (typeof curTab !== 'undefined' && VALID_TABS.has(curTab)) ? curTab : 'anime';
      os.focusedTab = os.tiles.left;
      applyLayout();
      showToast('SangOS Hyprland Tiling Active');
    }
  }

  function mountShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (!isDesktop()) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const k = (e.key || '').toLowerCase();
        if (k === 'f') {
          e.preventDefault();
          toggleFocusMode();
        } else if (k === 'o') {
          e.preventDefault();
          toggleEnabled();
        }
      }
    });
  }

  /* ================= BOOT ================= */
  function init() {
    loadPrefs();

    wallEl = document.createElement('div');
    wallEl.id = 'sangos-wallpaper';
    document.body.insertBefore(wallEl, document.body.firstChild);

    snapGhostEl = document.createElement('div');
    snapGhostEl.id = 'sangos-snap-ghost';
    document.body.appendChild(snapGhostEl);

    toastEl = document.createElement('div');
    toastEl.id = 'sangos-toast';
    toastEl.setAttribute('role', 'status');
    document.body.appendChild(toastEl);

    mountSplitters();
    mountDock();
    mountTokenRightClickPipe();
    mountShortcuts();

    const initialTab = (typeof curTab !== 'undefined' && VALID_TABS.has(curTab)) ? curTab : 'anime';
    os.tiles.left = initialTab;
    os.focusedTab = initialTab;

    applyLayout();

    // Keep wallpaper + Dock badges/avatar synced as accounts load or change
    const navEl = document.getElementById('main-nav');
    if (navEl && typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver(() => {
        if (isOn()) {
          syncWallpaper();
          syncDockUI();
        }
      });
      mo.observe(navEl, { subtree: true, childList: true, attributes: true, characterData: true });
    }
    // Poll briefly during initial account hydration so profile background mounts immediately
    let tries = 0;
    const bgPoller = setInterval(() => {
      syncWallpaper();
      if (os.lastBgUrl || ++tries > 15) clearInterval(bgPoller);
    }, 350);

    window.addEventListener('resize', () => applyLayout());
  }

  window.SangOS = {
    isOn,
    isTabVisible: (tab) => isOn() && getOpenTabs().includes(tab),
    onTabActivated,
    shouldPreservePlayback,
    openTileSplit,
    openTileInPrimary,
    snapTile,
    swapTile,
    closeTile,
    toggleFocusMode,
    toggleDockEdge,
    toggleEnabled,
    openDock,
    syncWallpaper,
    getState: () => ({
      enabled: os.enabled,
      active: isOn(),
      dockEdge: os.dockEdge,
      focusMode: os.focusMode,
      splitX: os.splitX,
      splitY: os.splitY,
      tiles: { ...os.tiles },
      focusedTab: os.focusedTab,
      lastPipedWord: os.lastPipedWord,
      wallpaper: os.lastBgUrl
    })
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(init, 40));
  } else {
    setTimeout(init, 40);
  }
})();
