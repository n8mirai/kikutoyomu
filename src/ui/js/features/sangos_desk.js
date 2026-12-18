/* ==========================================================================
   Sangoland — Atomic Obsidian DIY Immersion OS + Hyprland Dwindle BSP Engine
   - Default boot: Standard Classic Rail (Alt+O or classic rail icon enters Sangoland).
   - Pure mathematical Hyprland Dwindle Binary Space Partitioning tree:
       Node = { type: 'leaf', id, atom }
            | { type: 'split', id, dir: 'v'|'h', ratio, a: Node, b: Node }
     * Zero orphan states: closing any leaf collapses its parent split cleanly.
     * Dwindle auto-split: splits target along longer axis (W >= H ? 'v' : 'h').
     * 4-edge smart-split + center swap drag-and-drop from Dock OR tile handle.
     * Dynamic N-seam fault lines with 120fps Windows-style frosted icon resize veil.
   - Atomic Decomposed Media Player:
       * `stage`     -> Live Video Stage (#local-vid-wrap or .yt-stage-wrap)
       * `waterfall` -> Separable Subtitle Waterfall (#sub-scroll/#yt-scroll + bottom bar)
       * `catalog`   -> Unified Media Hub (#v-anime) — clicking episodes plays straight
                        into Stage + Waterfall without hijacking your workspace!
       * `yt`, `books`, `cards`, `anki`, `profile`, `seed`, `settings`
     * Toggling back to Classic Rail (Alt+O) restores every detached DOM node back
       to its exact original anchor inside #v-subs / #v-yt-play (100% non-destructive).
   - 4 Editable Workspace Presets (Alt+1..4 or Dock top pill):
       1: Studio  (Catalog | Stage / Waterfall)
       2: Immerse (Stage / Waterfall | Dictionary)
       3: Mine    (Stage / Waterfall | Dictionary / Card Studio)
       4: Study   (Anki Reps | Dictionary & Grammar)
   ========================================================================== */

(() => {
  'use strict';

  const MIN_DESKTOP_W = 901;
  const STORAGE_PREFIX = 'sango.land.v4.';
  const LEGACY_STORAGE_PREFIX = 'sango.land.v3.';

  // All composable atomic tiles in Sangoland (plus dynamic `launcher:<n>` empty-tab slots!)
  // Unified Option 1 architecture:
  //   - `stage`     = Watch (Media Catalog + Live Video Stage; Waterfall tears off from the player bar!)
  //   - `waterfall` = Separable Subtitle Waterfall (torn off from Watch or summoned via preset)
  //   - `books`     = Dictionary & Grammar
  //   - `cards`     = Unified Cards & Anki (Studio | Review switcher inside one tile!)
  //   - `profile`   = Profile · DMs · Arena · Stats
  //   - `seed`      = Engine · Seeder · Atlas (quietly accessed from Settings, evicted from Dock)
  //   - `settings`  = Settings & Workspace
  const VALID_ATOMS = new Set([
    'stage', 'waterfall', 'books', 'cards', 'profile', 'seed', 'settings'
  ]);

  function normalizeAtomId(atom) {
    if (atom === 'catalog' || atom === 'yt') return 'stage';
    if (atom === 'anki') return 'cards';
    return atom;
  }
  function isLauncherAtom(atom) {
    return typeof atom === 'string' && atom.startsWith('launcher:');
  }
  function isVoidAtom(atom) {
    return typeof atom === 'string' && atom.startsWith('void:');
  }
  function isValidAtom(atom) {
    const a = normalizeAtomId(atom);
    return VALID_ATOMS.has(a) || isLauncherAtom(a) || isVoidAtom(a);
  }
  let _launcherSeq = 1;
  function nextLauncherAtom() {
    return `launcher:${_launcherSeq++}`;
  }
  let _voidSeq = 1;
  function nextVoidAtom() {
    return `void:${_voidSeq++}`;
  }

  const ATOM_META = {
    stage:     { label: 'Watch',       viewId: 'sangos-atom-stage',     isVirtual: true },
    waterfall: { label: 'Waterfall',   viewId: 'sangos-atom-waterfall', isVirtual: true },
    books:     { label: 'Dictionary',  viewId: 'v-books' },
    cards:     { label: 'Cards',       viewId: 'sangos-atom-cards',     isVirtual: true },
    profile:   { label: 'Profile',     viewId: 'v-profile' },
    seed:      { label: 'Engine',      viewId: 'v-seed' },
    settings:  { label: 'Settings',    viewId: 'v-settings' }
  };

  function getAtomLabel(atom) {
    if (isLauncherAtom(atom)) return 'New Tab';
    const a = normalizeAtomId(atom);
    return ATOM_META[a]?.label || a;
  }

  // Sculptural Bottom Dock Assembly:
  //   Left (outside dock, NO box): Free circular Profile PFP reflecting active user avatar
  //   Center (inside liquid-glass dock): 3 core daily immersion apps — Watch (Naruto swirl), Dictionary, Cards
  //   Right (outside dock): Two compact stacked liquid-glass boxes — Presets (top) & Settings (bottom)
  const DOCK_ATOMS = [
    {
      atom: 'stage',
      title: 'Watch · Media & Player',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.3 5.4L17.4 8.2C15.5 7.0 13.2 6.6 11.1 7.4C9.0 8.2 7.4 10.1 6.0 12.7L3.4 18.2L13.5 18.5C17.2 18.5 19.6 16.0 19.5 13.0C19.4 10.3 17.1 8.9 14.3 9.1C11.6 9.3 10.1 11.2 10.4 13.3C10.7 15.1 12.4 16.0 14.1 15.6C15.5 15.2 16.2 13.9 15.7 12.7C15.4 12.0 14.7 11.8 14.2 12.2"/><path d="M7.7 10.3C7.2 13.4 8.3 16.8 11.2 18.4"/></svg>`
    },
    {
      atom: 'books',
      title: 'Dictionary & Grammar',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><circle cx="12.5" cy="9.5" r="2.6"/><line x1="14.5" y1="11.5" x2="16.4" y2="13.4"/></svg>`
    },
    {
      atom: 'cards',
      title: 'Cards & Anki',
      badgeSrc: '#cs-nav-badge',
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="14" height="14" rx="2.5"/><path d="M7 6V4.5A1.5 1.5 0 0 1 8.5 3H19.5A1.5 1.5 0 0 1 21 4.5V15.5A1.5 1.5 0 0 1 19.5 17H17"/><line x1="10" y1="10" x2="10" y2="16"/><line x1="7" y1="13" x2="13" y2="13"/></svg>`
    },
    {
      atom: 'profile',
      title: 'Profile · DMs · Arena',
      badgeSrc: '#nav-notif-badge',
      isAvatar: true,
      isOutsideLeft: true
    },
    {
      atom: 'settings',
      title: 'Settings & Engine',
      isUtility: true,
      svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`
    }
  ];

  // Extra icons for non-dock atoms (Waterfall & Engine) used in Empty Launcher & Resize Veil
  const EXTRA_ATOM_SVGS = {
    waterfall: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="11" x2="16" y2="11"/><line x1="4" y1="16" x2="20" y2="16"/><line x1="4" y1="20" x2="12" y2="20"/></svg>`,
    seed: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`
  };

  /* ================= PURE HYPRLAND DWINDLE BSP TREE ENGINE ================= */
  let _nodeSeq = 1;
  function nextNodeId(prefix = 'n') {
    return `${prefix}${_nodeSeq++}`;
  }
  function leaf(atom) {
    return { type: 'leaf', id: nextNodeId('l'), atom };
  }
  function split(dir, ratio, a, b) {
    return {
      type: 'split',
      id: nextNodeId('s'),
      dir: dir === 'h' ? 'h' : 'v',
      ratio: Math.max(0.18, Math.min(0.82, Number(ratio) || 0.5)),
      a,
      b
    };
  }

  // Factory workspace presets (4 clean Sangoland layouts — cycled via 1 single Presets button!)
  const PRESET_DEFS = [
    {
      id: 1,
      name: 'Watch · Video + Vertical Subs',
      build: () => split('v', 0.64, leaf('stage'), leaf('waterfall'))
    },
    {
      id: 2,
      name: 'Immerse · Watch + Subs + Dict',
      build: () => split('v', 0.60, split('h', 0.62, leaf('stage'), leaf('waterfall')), leaf('books'))
    },
    {
      id: 3,
      name: 'Mine · Watch + Subs + Dict + Cards',
      build: () => split(
        'v',
        0.56,
        split('h', 0.60, leaf('stage'), leaf('waterfall')),
        split('h', 0.52, leaf('books'), leaf('cards'))
      )
    },
    {
      id: 4,
      name: 'Study · Cards/Anki + Dictionary',
      build: () => split('v', 0.52, leaf('cards'), leaf('books'))
    }
  ];

  function cloneTree(node) {
    if (!node) return null;
    if (node.type === 'leaf') return leaf(node.atom);
    return split(node.dir, node.ratio, cloneTree(node.a), cloneTree(node.b));
  }

  function sanitizeTree(node, seen = new Set()) {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'leaf') {
      const atom = normalizeAtomId(node.atom);
      if (!VALID_ATOMS.has(atom) || seen.has(atom)) return null;
      seen.add(atom);
      return leaf(atom);
    }
    if (node.type === 'split') {
      const a = sanitizeTree(node.a, seen);
      const b = sanitizeTree(node.b, seen);
      if (a && b) return split(node.dir, node.ratio, a, b);
      return a || b || null;
    }
    return null;
  }

  function serializeTree(node) {
    if (!node) return null;
    if (node.type === 'leaf') return { type: 'leaf', atom: node.atom };
    return {
      type: 'split',
      dir: node.dir,
      ratio: Math.round(node.ratio * 1000) / 1000,
      a: serializeTree(node.a),
      b: serializeTree(node.b)
    };
  }

  function collectAtoms(node, out = []) {
    if (!node) return out;
    if (node.type === 'leaf') {
      out.push(node.atom);
      return out;
    }
    collectAtoms(node.a, out);
    collectAtoms(node.b, out);
    return out;
  }

  function hasAtom(node, atom) {
    if (!node) return false;
    if (node.type === 'leaf') return node.atom === atom;
    return hasAtom(node.a, atom) || hasAtom(node.b, atom);
  }

  function removeAtomFromTree(node, atom) {
    if (!node) return null;
    if (node.type === 'leaf') return node.atom === atom ? null : node;
    const na = removeAtomFromTree(node.a, atom);
    const nb = removeAtomFromTree(node.b, atom);
    if (!na && !nb) return null;
    if (!na) return nb;
    if (!nb) return na;
    node.a = na;
    node.b = nb;
    return node;
  }

  function replaceAtomInTree(node, oldAtom, newAtom) {
    if (!node) return false;
    if (node.type === 'leaf') {
      if (node.atom === oldAtom) {
        node.atom = newAtom;
        return true;
      }
      return false;
    }
    return replaceAtomInTree(node.a, oldAtom, newAtom) || replaceAtomInTree(node.b, oldAtom, newAtom);
  }

  function swapAtomsInTree(node, atomA, atomB) {
    if (!node || atomA === atomB) return;
    if (node.type === 'leaf') {
      if (node.atom === atomA) node.atom = atomB;
      else if (node.atom === atomB) node.atom = atomA;
      return;
    }
    swapAtomsInTree(node.a, atomA, atomB);
    swapAtomsInTree(node.b, atomA, atomB);
  }

  function splitLeafInTree(node, targetAtom, newAtom, dir, placeFirst, ratio = 0.5) {
    if (!node) return leaf(newAtom);
    if (node.type === 'leaf') {
      if (node.atom === targetAtom) {
        const fresh = leaf(newAtom);
        return placeFirst ? split(dir, ratio, fresh, node) : split(dir, ratio, node, fresh);
      }
      return node;
    }
    node.a = splitLeafInTree(node.a, targetAtom, newAtom, dir, placeFirst, ratio);
    node.b = splitLeafInTree(node.b, targetAtom, newAtom, dir, placeFirst, ratio);
    return node;
  }

  function findSplitNode(node, splitId) {
    if (!node || node.type === 'leaf') return null;
    if (node.id === splitId) return node;
    return findSplitNode(node.a, splitId) || findSplitNode(node.b, splitId);
  }

  function collapseSplitBranch(node, splitId, keepSide) {
    if (!node || node.type === 'leaf') return node;
    if (node.id === splitId) {
      return keepSide === 'a' ? node.a : node.b;
    }
    node.a = collapseSplitBranch(node.a, splitId, keepSide);
    node.b = collapseSplitBranch(node.b, splitId, keepSide);
    return node;
  }

  // Exact integer-pixel BSP rectangle & seam solver (zero gaps, zero overlap, arbitrary nesting)
  function solveBspLayout(node, bounds, leafRects = new Map(), seams = []) {
    if (!node) return { leafRects, seams };
    const x = Math.round(bounds.x);
    const y = Math.round(bounds.y);
    const w = Math.max(0, Math.round(bounds.w));
    const h = Math.max(0, Math.round(bounds.h));

    if (node.type === 'leaf') {
      leafRects.set(node.atom, { x, y, w, h });
      return { leafRects, seams };
    }

    if (node.dir === 'v') {
      const splitW = Math.round(w * node.ratio);
      const rectA = { x, y, w: splitW, h };
      const rectB = { x: x + splitW, y, w: w - splitW, h };
      seams.push({
        splitId: node.id,
        dir: 'v',
        x: x + splitW,
        y,
        length: h,
        parentRect: { x, y, w, h },
        node
      });
      solveBspLayout(node.a, rectA, leafRects, seams);
      solveBspLayout(node.b, rectB, leafRects, seams);
    } else {
      const splitH = Math.round(h * node.ratio);
      const rectA = { x, y, w, h: splitH };
      const rectB = { x, y: y + splitH, w, h: h - splitH };
      seams.push({
        splitId: node.id,
        dir: 'h',
        x,
        y: y + splitH,
        length: w,
        parentRect: { x, y, w, h },
        node
      });
      solveBspLayout(node.a, rectA, leafRects, seams);
      solveBspLayout(node.b, rectB, leafRects, seams);
    }
    return { leafRects, seams };
  }

  /* ================= STATE ================= */
  const os = {
    enabled: true,          // Default: Sangoland Atomic Desktop (Alt+O or Settings switches to Classic Rail)
    dockEdge: 'bottom',     // Default: Bottom macOS Liquid Glass Dock
    dockPinned: false,
    focusMode: false,
    activePreset: 1,
    watchViewMode: 'browse', // 'browse' (Anime/Tube catalog) | 'playing' (active video stage)
    watchBrowseKind: 'anime', // 'anime' | 'yt'
    cardsMode: 'cards',      // 'cards' (Card Studio) | 'anki' (Anki Reps)
    workspaces: {
      1: null,
      2: null,
      3: null,
      4: null
    },
    focusedAtom: null,
    settingsFloatOpen: false,
    settingsRect: null,
    dockOrder: null,
    lastRects: new Map(),
    lastSeams: [],
    suppressSetTabSync: false,
    dockHideTimer: null,
    toastTimer: null,
    lastPipedWord: '',
    lastBgUrl: '',
    lastAvatarKey: ''
  };

  let wallEl = null;
  let stageAtomEl = null;
  let stageBrowseEl = null;
  let waterfallAtomEl = null;
  let stageMountEl = null;
  let stageIdleEl = null;
  let wfMountEl = null;
  let wfIdleEl = null;
  let cardsAtomEl = null;
  let cardsMountEl = null;
  let seamsLayerEl = null;
  let chromeLayerEl = null;
  let resizeLayerEl = null;
  const chromeSlots = new Map();
  let resizeHideTimer = null;
  let settleTimer = null;

  function triggerLayoutSettle(ms = 260) {
    if (!isOn()) return;
    document.body.classList.add('sangos-settling');
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      document.body.classList.remove('sangos-settling');
    }, ms);
  }
  let dockZoneEl = null;
  let dockClusterEl = null;
  let dockEl = null;
  let dockPresetBtn = null;
  let presetMenuEl = null;
  let dockCtxEl = null;
  let dockAutopilotBtn = null;
  let dockFocusBtn = null;
  let snapGhostEl = null;
  let snapBarEl = null;
  let snapFlyoutTimer = 0;
  let snapFlyoutHideTimer = 0;
  let snapFlyoutAtom = null;
  let dragChipEl = null;
  let emptyDesktopEl = null;
  let homeOrbsEl = null;
  let toastEl = null;

  // Original DOM anchors for 100% lossless Classic Rail restoration
  const detachedAnchors = new Map();
  // Dynamic Quick-Launch landing tiles keyed by `launcher:<n>`
  const launcherHosts = new Map();

  function ensureLauncherHost(launcherAtom) {
    let el = launcherHosts.get(launcherAtom);
    if (el && el.isConnected) return el;
    const mainEl = document.querySelector('main') || document.body;
    el = document.createElement('section');
    el.className = 'sangos-launcher-host';
    el.dataset.launcherId = launcherAtom;
    el.hidden = true;
    mainEl.appendChild(el);
    launcherHosts.set(launcherAtom, el);
    return el;
  }

  function getOrderedDockAtomIds() {
    const coreApps = DOCK_ATOMS.filter(a => !a.isUtility && !a.isOutsideLeft);
    const byId = new Map(coreApps.map(a => [a.atom, a]));
    const coreIds = [];
    if (Array.isArray(os.dockOrder) && os.dockOrder.length) {
      for (const id of os.dockOrder) {
        if (byId.has(id)) {
          coreIds.push(id);
          byId.delete(id);
        }
      }
    }
    for (const rest of byId.keys()) coreIds.push(rest);
    return ['profile', ...coreIds, 'settings'];
  }

  function renderLauncherContent(launcherAtom, openSet) {
    const el = ensureLauncherHost(launcherAtom);
    let inner = el.querySelector(':scope > .sangos-launcher-inner');
    if (!inner) {
      inner = document.createElement('div');
      inner.className = 'sangos-launcher-inner';
      const byAtom = new Map(DOCK_ATOMS.map(a => [a.atom, a]));
      const cardsHtml = getOrderedDockAtomIds().map(id => {
        const app = byAtom.get(id);
        if (!app) return '';
        const iconHtml = app.isAvatar ? getAtomIconHtml('profile') : app.svg;
        return `
          <button type="button" class="sangos-launch-card" data-launch-atom="${app.atom}" title="Launch ${ATOM_META[app.atom]?.label || app.atom}">
            ${iconHtml}
            <span>${ATOM_META[app.atom]?.label || app.atom}</span>
          </button>
        `;
      }).join('');
      const presetsHtml = PRESET_DEFS.map(p => `
        <button type="button" class="sangos-launcher-preset-chip" data-launch-preset="${p.id}">
          ${p.id} · ${p.name.split('·')[0].trim()}
        </button>
      `).join('');

      inner.innerHTML = `
        <div class="sangos-launcher-head">
          <span class="sangos-launcher-kicker">Sangoland</span>
          <div class="sangos-launcher-title">Open a tile here</div>
        </div>
        <div class="sangos-launcher-grid">${cardsHtml}</div>
        <div class="sangos-launcher-presets">${presetsHtml}</div>
      `;

      // Single delegated listener on persistent DOM — never destroyed on focus/layout updates
      inner.addEventListener('click', (e) => {
        const atomBtn = e.target.closest('[data-launch-atom]');
        if (atomBtn) {
          e.stopPropagation();
          launchAtomIntoSlot(launcherAtom, atomBtn.dataset.launchAtom);
          return;
        }
        const presetBtn = e.target.closest('[data-launch-preset]');
        if (presetBtn) {
          e.stopPropagation();
          switchPreset(Number(presetBtn.dataset.launchPreset), false);
        }
      });

      el.appendChild(inner);
    }

    // Keep launcher card order 100% synced to user's live Dock preference (`[profile, ...dockOrder, settings]`)
    const grid = inner.querySelector('.sangos-launcher-grid');
    if (grid) {
      for (const id of getOrderedDockAtomIds()) {
        const btn = grid.querySelector(`[data-launch-atom="${id}"]`);
        if (btn) grid.appendChild(btn);
      }
    }

    // Hide already-open atoms so the launcher shows only remaining tiles cleanly (e.g. a symmetric 4-tile row)
    let visibleCount = 0;
    inner.querySelectorAll('[data-launch-atom]').forEach(btn => {
      const a = btn.dataset.launchAtom;
      const isOpen = openSet.has(a);
      btn.hidden = isOpen;
      if (!isOpen) visibleCount++;
      const label = ATOM_META[a]?.label || a;
      btn.title = `Launch ${label}`;
      if (a === 'profile') {
        const av = btn.querySelector('.sangos-dock-avatar');
        if (av) applyAvatarToEl(av);
      }
    });
    if (grid) {
      grid.hidden = visibleCount === 0;
      const cols = Math.max(1, Math.min(4, visibleCount));
      grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    }
  }

  function launchAtomIntoSlot(launcherAtom, chosenAtom) {
    if (!VALID_ATOMS.has(chosenAtom)) return;
    let tree = activeTree();
    if (hasAtom(tree, chosenAtom)) {
      // Already open elsewhere -> swap it cleanly into this launcher's slot & collapse duplicate
      tree = removeAtomFromTree(tree, chosenAtom);
    }
    if (!replaceAtomInTree(tree, launcherAtom, chosenAtom)) {
      tree = leaf(chosenAtom);
    }
    setActiveTree(tree);
    os.focusedAtom = chosenAtom;
    os.focusMode = false;
    activateAtomData(chosenAtom);
    savePrefs();
    applyLayout();
  }

  function activeTree() {
    if (!Object.prototype.hasOwnProperty.call(os.workspaces, os.activePreset)) {
      os.workspaces[os.activePreset] = null; // Law A: default to bare wallpaper desktop (0 windows)
    }
    return os.workspaces[os.activePreset]; // null -> pure Desktop Wallpaper!
  }

  function setActiveTree(tree) {
    os.workspaces[os.activePreset] = tree || null;
  }

  function isDesktop() {
    return window.innerWidth >= MIN_DESKTOP_W;
  }

  function isOn() {
    return os.enabled && isDesktop();
  }

  let loadedStorageKey = '';
  function storageKey() {
    const acct = (window.SangoAcct && typeof window.SangoAcct.id === 'function' && window.SangoAcct.id()) || 'default';
    return STORAGE_PREFIX + acct;
  }

  function loadPrefs() {
    loadedStorageKey = storageKey();
    try {
      const raw = localStorage.getItem(loadedStorageKey);
      if (!raw) {
        // One-time lightweight migration of core dockOrder from v2 while defaulting dockEdge='bottom' & bare desktop
        const acct = (window.SangoAcct && typeof window.SangoAcct.id === 'function' && window.SangoAcct.id()) || 'default';
        const legacyRaw = localStorage.getItem(LEGACY_STORAGE_PREFIX + acct);
        if (legacyRaw) {
          const ld = JSON.parse(legacyRaw);
          if (Array.isArray(ld.dockOrder) && ld.dockOrder.length) {
            const seen = new Set();
            os.dockOrder = ld.dockOrder
              .map(normalizeAtomId)
              .filter(a => typeof a === 'string' && VALID_ATOMS.has(a) && !seen.has(a) && seen.add(a));
          }
        }
        return;
      }
      const d = JSON.parse(raw);
      if (typeof d.enabled === 'boolean') os.enabled = d.enabled;
      if (d.dockEdge === 'left' || d.dockEdge === 'bottom') os.dockEdge = d.dockEdge;
      if (typeof d.dockPinned === 'boolean') os.dockPinned = d.dockPinned;
      if (d.cardsMode === 'cards' || d.cardsMode === 'anki') os.cardsMode = d.cardsMode;
      if (Array.isArray(d.dockOrder) && d.dockOrder.length) {
        const seen = new Set();
        os.dockOrder = d.dockOrder
          .map(normalizeAtomId)
          .filter(a => typeof a === 'string' && VALID_ATOMS.has(a) && !seen.has(a) && seen.add(a));
      }
      if (typeof d.activePreset === 'number' && d.activePreset >= 1 && d.activePreset <= 4) {
        os.activePreset = d.activePreset;
      }
      if (d.workspaces && typeof d.workspaces === 'object') {
        for (const p of PRESET_DEFS) {
          const rawWs = d.workspaces[String(p.id)];
          if (rawWs === null) {
            os.workspaces[p.id] = null;
          } else {
            const parsed = sanitizeTree(rawWs);
            if (parsed) os.workspaces[p.id] = parsed;
          }
        }
      }
    } catch (_) {}
  }

  function savePrefs() {
    try {
      const ws = {};
      for (const p of PRESET_DEFS) {
        ws[String(p.id)] = serializeTree(os.workspaces[p.id]);
      }
      localStorage.setItem(storageKey(), JSON.stringify({
        enabled: os.enabled,
        dockEdge: os.dockEdge,
        dockPinned: os.dockPinned,
        cardsMode: os.cardsMode,
        dockOrder: os.dockOrder,
        activePreset: os.activePreset,
        workspaces: ws
      }));
    } catch (_) {}
  }

  function showToast(msg) {
    if (typeof toast === 'function') {
      toast(msg);
      return;
    }
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(os.toastTimer);
    os.toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove('show');
    }, 1700);
  }

  /* ================= ACTIVE USER AVATAR (PFP) HELPER ================= */
  function getActiveAvatarSpec() {
    try {
      const acc = (typeof state !== 'undefined' && state && (state.active_account || (state.accounts && state.accounts[0]))) || null;
      if (acc) {
        const bg = acc.avatar_color || '#F59E0B';
        const init = ((acc.display_name || acc.username || 'N').trim()[0] || 'N').toUpperCase();
        if (acc.avatar_url) {
          const safeUrl = (typeof esc === 'function') ? esc(acc.avatar_url) : String(acc.avatar_url).replace(/"/g, '&quot;');
          return { bg, html: `<img src="${safeUrl}" alt="" draggable="false">`, hasImg: true, key: `${bg}|${acc.avatar_url}` };
        }
        const safeInit = (typeof esc === 'function') ? esc(init) : init;
        return { bg, html: safeInit, hasImg: false, key: `${bg}|${init}` };
      }
    } catch (_) {}
    const srcPill = document.getElementById('b-acct');
    const srcFace = document.getElementById('b-acct-face');
    const bg = (srcPill && srcPill.style.background) ? srcPill.style.background : '#F59E0B';
    const html = (srcFace && srcFace.innerHTML && srcFace.innerHTML.trim()) ? srcFace.innerHTML : 'N';
    return { bg, html, hasImg: html.includes('<img'), key: `${bg}|${html}` };
  }

  function applyAvatarToEl(el) {
    if (!el) return;
    const spec = getActiveAvatarSpec();
    el.style.background = spec.bg;
    if (el.dataset.avKey !== spec.key) {
      el.dataset.avKey = spec.key;
      el.innerHTML = spec.html;
    }
    os.lastAvatarKey = spec.key;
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

  /* ================= ATOMIC MEDIA PLAYER REPARENTING (LOSSLESS) ================= */
  function rememberAnchor(el) {
    if (!el || detachedAnchors.has(el)) return;
    const parent = el.parentNode;
    if (!parent) return;
    const marker = document.createComment(`sangos-anchor:${el.id || el.className || 'node'}`);
    parent.insertBefore(marker, el);
    detachedAnchors.set(el, marker);
  }

  function moveToHost(el, host) {
    if (!el || !host) return;
    rememberAnchor(el);
    if (el.parentNode !== host) host.appendChild(el);
  }

  function restoreNode(el) {
    const marker = detachedAnchors.get(el);
    if (!el || !marker || !marker.parentNode) return;
    if (el.parentNode !== marker.parentNode || el.previousSibling !== marker) {
      marker.parentNode.insertBefore(el, marker.nextSibling);
    }
  }

  function restoreAllDetachedAtoms() {
    for (const el of detachedAnchors.keys()) {
      restoreNode(el);
    }
  }

  function detectActiveMediaKind() {
    const hasLocal = typeof currentTrack !== 'undefined' && !!currentTrack;
    const hasYt = typeof ytCurrentVideo !== 'undefined' && !!ytCurrentVideo;
    if (typeof activeMediaSource !== 'undefined') {
      if (activeMediaSource === 'yt' && hasYt) return 'yt';
      if (activeMediaSource === 'local' && hasLocal) return 'local';
    }
    if (hasLocal) return 'local';
    if (hasYt) return 'yt';
    return 'none';
  }

  function syncAtomicMediaMounts(openSet) {
    const vAnime = document.getElementById('v-anime');
    const vYt = document.getElementById('v-yt');
    const vCards = document.getElementById('v-cards');
    const vAnki = document.getElementById('v-anki');
    const localVid = document.getElementById('local-vid-wrap');
    const localScroll = document.getElementById('sub-scroll');
    const localBottom = document.getElementById('local-bottom-bar');
    const ytStageWrap = document.querySelector('#v-yt-play .yt-stage-wrap');
    const ytScroll = document.getElementById('yt-scroll');
    const ytBottom = document.getElementById('yt-bottom-bar');

    const kind = detectActiveMediaKind();
    const stageOpen = openSet.has('stage');
    const wfOpen = openSet.has('waterfall');
    const cardsOpen = openSet.has('cards');
    const vSubsForCc = document.getElementById('v-subs');
    const vYtForCc = document.getElementById('v-yt-play');

    if (kind === 'none' && os.watchViewMode === 'playing') {
      os.watchViewMode = 'browse';
    }

    const traceOff = (typeof fsTraceOn !== 'undefined')
      ? !fsTraceOn
      : (typeof userPrefs !== 'undefined' && userPrefs && userPrefs.show_trace === false);
    if (stageAtomEl) {
      const subsOff = (kind === 'yt')
        ? !!(vYtForCc && vYtForCc.classList.contains('subs-off'))
        : !!(vSubsForCc && vSubsForCc.classList.contains('subs-off'));
      stageAtomEl.classList.toggle('subs-off', subsOff);
      stageAtomEl.classList.toggle('trace-off', traceOff);
      stageAtomEl.classList.toggle('is-browsing', os.watchViewMode !== 'playing' || kind === 'none');
    }

    const showPlayer = !!(stageOpen && stageMountEl && stageBrowseEl && os.watchViewMode === 'playing' && kind !== 'none');

    // Unified Watch atom (#sangos-atom-stage): hosts Catalog (Anime/Tube) OR Live Video Stage!
    if (stageOpen && stageMountEl && stageBrowseEl) {
      if (showPlayer) {
        if (vAnime) { restoreNode(vAnime); vAnime.hidden = true; }
        if (vYt) { restoreNode(vYt); vYt.hidden = true; }
        stageBrowseEl.hidden = true;
        stageMountEl.hidden = false;
        if (kind === 'local' && localVid) {
          if (ytStageWrap) restoreNode(ytStageWrap);
          moveToHost(localVid, stageMountEl);
          localVid.hidden = false;
        } else if (kind === 'yt' && ytStageWrap) {
          if (localVid) restoreNode(localVid);
          moveToHost(ytStageWrap, stageMountEl);
        }
        if (stageIdleEl) stageIdleEl.hidden = true;
      } else {
        if (localVid) restoreNode(localVid);
        if (ytStageWrap) restoreNode(ytStageWrap);
        stageMountEl.hidden = true;
        stageBrowseEl.hidden = false;
        if (stageIdleEl) stageIdleEl.hidden = true;
        if (os.watchBrowseKind === 'yt' && vYt) {
          if (vAnime) { restoreNode(vAnime); vAnime.hidden = true; }
          moveToHost(vYt, stageBrowseEl);
          vYt.hidden = false;
        } else if (vAnime) {
          if (vYt) { restoreNode(vYt); vYt.hidden = true; }
          moveToHost(vAnime, stageBrowseEl);
          vAnime.hidden = false;
        }
      }
    } else {
      if (localVid) restoreNode(localVid);
      if (ytStageWrap) restoreNode(ytStageWrap);
      if (vAnime) { restoreNode(vAnime); vAnime.hidden = true; }
      if (vYt) { restoreNode(vYt); vYt.hidden = true; }
    }

    // Unified Cards & Anki atom (#sangos-atom-cards): clean Studio | Review switcher!
    if (cardsOpen && cardsMountEl) {
      if (os.cardsMode === 'anki' && vAnki) {
        if (vCards) { restoreNode(vCards); vCards.hidden = true; }
        moveToHost(vAnki, cardsMountEl);
        vAnki.hidden = false;
      } else if (vCards) {
        if (vAnki) { restoreNode(vAnki); vAnki.hidden = true; }
        moveToHost(vCards, cardsMountEl);
        vCards.hidden = false;
      }
      if (cardsAtomEl) {
        cardsAtomEl.querySelectorAll('[data-srs-mode]').forEach(btn => {
          const on = btn.dataset.srsMode === os.cardsMode;
          btn.classList.toggle('on', on);
          btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
      }
    } else {
      if (vCards) { restoreNode(vCards); vCards.hidden = true; }
      if (vAnki) { restoreNode(vAnki); vAnki.hidden = true; }
    }

    // Waterfall atom (100% separable via player tear-off handle!)
    // Trace bar (#local-bottom-bar / #yt-bottom-bar) mounts in Waterfall when open,
    // OR directly below the video inside Stage when Waterfall is closed so Trace is ALWAYS visible!
    const vSubsEl = document.getElementById('v-subs');
    const isLocalVidMode = !!(vSubsEl && vSubsEl.classList.contains('vid-mode') && !vSubsEl.classList.contains('audio-only'));
    if (waterfallAtomEl) {
      waterfallAtomEl.classList.toggle('vid-mode', kind === 'local' ? isLocalVidMode : kind === 'yt');
      waterfallAtomEl.classList.toggle('audio-only', !!(vSubsEl && vSubsEl.classList.contains('audio-only')));
      waterfallAtomEl.classList.toggle('trace-off', traceOff);
    }
    if (wfOpen && wfMountEl) {
      if (kind === 'local' && localScroll) {
        if (ytScroll) restoreNode(ytScroll);
        if (ytBottom) restoreNode(ytBottom);
        moveToHost(localScroll, wfMountEl);
        if (localBottom) moveToHost(localBottom, wfMountEl);
        if (wfIdleEl) wfIdleEl.hidden = true;
        if (isLocalVidMode) {
          localScroll.scrollTop = 0;
          if (typeof updateSubWaterfallDepth === 'function') updateSubWaterfallDepth();
        }
      } else if (kind === 'yt' && ytScroll) {
        if (localScroll) restoreNode(localScroll);
        if (localBottom) restoreNode(localBottom);
        moveToHost(ytScroll, wfMountEl);
        if (ytBottom) moveToHost(ytBottom, wfMountEl);
        if (wfIdleEl) wfIdleEl.hidden = true;
        ytScroll.scrollTop = 0;
      } else {
        if (localScroll) restoreNode(localScroll);
        if (localBottom) restoreNode(localBottom);
        if (ytScroll) restoreNode(ytScroll);
        if (ytBottom) restoreNode(ytBottom);
        if (wfIdleEl) wfIdleEl.hidden = false;
      }
    } else {
      if (localScroll) restoreNode(localScroll);
      if (ytScroll) restoreNode(ytScroll);
      // When Waterfall is closed, dock the Trace/bottom bar cleanly underneath the live Video Stage!
      if (showPlayer && stageMountEl) {
        if (kind === 'local' && localBottom) {
          if (ytBottom) restoreNode(ytBottom);
          moveToHost(localBottom, stageMountEl);
        } else if (kind === 'yt' && ytBottom) {
          if (localBottom) restoreNode(localBottom);
          moveToHost(ytBottom, stageMountEl);
        } else {
          if (localBottom) restoreNode(localBottom);
          if (ytBottom) restoreNode(ytBottom);
        }
      } else {
        if (localBottom) restoreNode(localBottom);
        if (ytBottom) restoreNode(ytBottom);
      }
    }
    if (typeof updateEphemeralSynopsis === 'function') updateEphemeralSynopsis();
  }

  function resumeLastMediaFromIdle() {
    try {
      const hist = (typeof state !== 'undefined' && state && Array.isArray(state.history)) ? state.history : [];
      const lib = (typeof state !== 'undefined' && state && Array.isArray(state.library)) ? state.library : [];
      for (const h of hist) {
        const anime = lib.find(a => a.id === h.anime_id || a.title === h.anime_title);
        if (anime && Array.isArray(anime.episodes) && anime.episodes.length) {
          const ep = anime.episodes.find(e => e.id === h.episode_id) || anime.episodes[0];
          if (typeof playAnime === 'function') {
            playAnime(anime.id, ep.id);
            if (typeof setTab === 'function') setTab('subs');
            return;
          }
        }
      }
      if (lib.length && lib[0].episodes && lib[0].episodes.length && typeof playAnime === 'function') {
        playAnime(lib[0].id, lib[0].episodes[0].id);
        if (typeof setTab === 'function') setTab('subs');
        return;
      }
    } catch (_) {}
    openAtomSplit('catalog');
    showToast('Pick any title from Catalog');
  }

  function mountAtomHostContainers() {
    const mainEl = document.querySelector('main') || document.body;

    stageAtomEl = document.createElement('section');
    stageAtomEl.id = 'sangos-atom-stage';
    stageAtomEl.className = 'sangos-atom-host';
    stageAtomEl.hidden = true;
    stageAtomEl.innerHTML = `
      <div class="sangos-browse-mount"></div>
      <div class="sangos-stage-mount" hidden></div>
      <div class="sangos-atom-idle" hidden></div>
    `;
    stageBrowseEl = stageAtomEl.querySelector('.sangos-browse-mount');
    stageMountEl = stageAtomEl.querySelector('.sangos-stage-mount');
    stageIdleEl = stageAtomEl.querySelector('.sangos-atom-idle');
    mainEl.appendChild(stageAtomEl);

    waterfallAtomEl = document.createElement('section');
    waterfallAtomEl.id = 'sangos-atom-waterfall';
    waterfallAtomEl.className = 'sangos-atom-host';
    waterfallAtomEl.hidden = true;
    waterfallAtomEl.innerHTML = `
      <div class="sangos-wf-mount"></div>
      <div class="sangos-atom-idle">
        <div class="sangos-idle-orb">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="11" x2="16" y2="11"/><line x1="4" y1="16" x2="20" y2="16"/><line x1="4" y1="20" x2="12" y2="20"/></svg>
        </div>
        <div class="sangos-idle-title">Subtitle Waterfall</div>
        <div class="sangos-idle-sub">Start any show or video in Watch — live Japanese subtitles stream right here. Drag this tile to any side for vertical tategaki.</div>
      </div>
    `;
    wfMountEl = waterfallAtomEl.querySelector('.sangos-wf-mount');
    wfIdleEl = waterfallAtomEl.querySelector('.sangos-atom-idle');
    mainEl.appendChild(waterfallAtomEl);

    // Unified Cards & Anki virtual tile (Studio | Review segmented switcher!)
    cardsAtomEl = document.createElement('section');
    cardsAtomEl.id = 'sangos-atom-cards';
    cardsAtomEl.className = 'sangos-atom-host';
    cardsAtomEl.hidden = true;
    cardsAtomEl.innerHTML = `
      <div class="sangos-srs-bar">
        <div class="sangos-srs-pills" role="tablist" aria-label="Cards mode">
          <button type="button" class="sangos-srs-btn on" data-srs-mode="cards" role="tab" aria-selected="true">Studio <span class="sangos-srs-cnt" id="sangos-srs-q-cnt" hidden>0</span></button>
          <button type="button" class="sangos-srs-btn" data-srs-mode="anki" role="tab" aria-selected="false">Anki Reps</button>
        </div>
      </div>
      <div class="sangos-cards-mount"></div>
    `;
    cardsMountEl = cardsAtomEl.querySelector('.sangos-cards-mount');
    cardsAtomEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-srs-mode]');
      if (!btn) return;
      setCardsMode(btn.dataset.srsMode);
    });
    mainEl.appendChild(cardsAtomEl);
  }

  function setCardsMode(mode) {
    if (mode !== 'cards' && mode !== 'anki') return;
    os.cardsMode = mode;
    savePrefs();
    activateAtomData('cards');
    applyLayout();
  }

  /* ================= TAB <-> ATOM BRIDGE ================= */
  function atomToUnderlyingTab(atom) {
    const a = normalizeAtomId(atom);
    if (a === 'stage') {
      if (os.watchViewMode === 'playing' && detectActiveMediaKind() !== 'none') {
        return detectActiveMediaKind() === 'yt' ? 'yt-play' : 'subs';
      }
      return os.watchBrowseKind === 'yt' ? 'yt' : 'anime';
    }
    if (a === 'waterfall') {
      return detectActiveMediaKind() === 'yt' ? 'yt-play' : 'subs';
    }
    if (a === 'cards') {
      return os.cardsMode === 'anki' ? 'anki' : 'cards';
    }
    return a;
  }

  function getAtomElement(atom) {
    if (isLauncherAtom(atom)) return ensureLauncherHost(atom);
    const meta = ATOM_META[normalizeAtomId(atom)];
    return meta ? document.getElementById(meta.viewId) : null;
  }

  function activateAtomData(atom) {
    const a = normalizeAtomId(atom);
    if (a === 'waterfall' || isLauncherAtom(a)) return;
    if (typeof setTab !== 'function') return;
    const tab = atomToUnderlyingTab(a);
    os.suppressSetTabSync = true;
    try {
      setTab(tab);
    } finally {
      os.suppressSetTabSync = false;
    }
  }

  /* ================= HYPRLAND TREE OPERATIONS ================= */
  function focusAtom(atom) {
    if (!isValidAtom(atom)) return;
    if (!hasAtom(activeTree(), atom)) return;
    if (os.focusedAtom === atom) return;
    os.focusedAtom = atom;
    if (!isLauncherAtom(atom) && typeof curTab !== 'undefined') curTab = atomToUnderlyingTab(atom);
    if (os.focusMode) {
      applyLayout();
      return;
    }
    // Lightweight focus class swap — never rebuild DOM or seams mid-pointerdown!
    document.querySelectorAll('.sangos-tile.sangos-focused').forEach(el => {
      if (el.dataset.sangosAtom !== atom) el.classList.remove('sangos-focused');
    });
    const nextEl = getAtomElement(atom);
    if (nextEl) nextEl.classList.add('sangos-focused');
    for (const [slotAtom, slotEl] of chromeSlots.entries()) {
      slotEl.classList.toggle('sangos-focused', slotAtom === atom);
    }
    syncDockUI();
  }

  // Hyprland Dwindle insert: opens full screen on empty desktop, or splits focused tile along longer axis
  function openAtomSplit(rawAtom, targetAtom = null) {
    const atom = normalizeAtomId(rawAtom);
    if (!isValidAtom(atom)) return;
    if (rawAtom === 'anki') os.cardsMode = 'anki';
    else if (rawAtom === 'cards') os.cardsMode = 'cards';
    if (rawAtom === 'catalog') { os.watchBrowseKind = 'anime'; os.watchViewMode = 'browse'; }
    else if (rawAtom === 'yt') { os.watchBrowseKind = 'yt'; os.watchViewMode = 'browse'; }
    let tree = activeTree();
    if (!tree) {
      setActiveTree(leaf(atom));
      os.focusedAtom = atom;
      os.focusMode = false;
      activateAtomData(atom);
      savePrefs();
      applyLayout();
      return;
    }
    if (hasAtom(tree, atom)) {
      focusAtom(atom);
      activateAtomData(atom);
      applyLayout();
      return;
    }
    if (!targetAtom && VALID_ATOMS.has(atom)) {
      const firstVoid = collectAtoms(tree).find(isVoidAtom);
      if (firstVoid) {
        triggerLayoutSettle();
        launchAtomIntoSlot(firstVoid, atom);
        return;
      }
    }
    const anchor = (targetAtom && hasAtom(tree, targetAtom))
      ? targetAtom
      : (hasAtom(tree, os.focusedAtom) ? os.focusedAtom : collectAtoms(tree)[0]);
    if (isLauncherAtom(anchor) && VALID_ATOMS.has(atom)) {
      triggerLayoutSettle();
      launchAtomIntoSlot(anchor, atom);
      return;
    }
    const rect = os.lastRects.get(anchor) || { w: window.innerWidth, h: window.innerHeight };
    const dir = rect.w >= rect.h ? 'v' : 'h';
    tree = splitLeafInTree(tree, anchor, atom, dir, false, 0.5);
    setActiveTree(tree);
    os.focusedAtom = atom;
    os.focusMode = false;
    activateAtomData(atom);
    savePrefs();
    triggerLayoutSettle();
    applyLayout();
  }

  function ensureFloatingSettingsChrome(el) {
    if (!el || el._sangosFloatBound) return;
    el._sangosFloatBound = true;

    const bar = document.createElement('div');
    bar.className = 'sangos-float-bar';
    bar.innerHTML = `
      <div class="sangos-mac-lights" role="group" aria-label="Settings window controls">
        <button type="button" class="sangos-light light-close" id="sangos-float-settings-close" title="Close Settings (Esc)" aria-label="Close Settings">
          <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="2.5" y1="2.5" x2="9.5" y2="9.5"/><line x1="9.5" y1="2.5" x2="2.5" y2="9.5"/></svg>
        </button>
      </div>
      <span class="sangos-float-drag-pill" aria-hidden="true"></span>
      <span class="sangos-float-spacer" aria-hidden="true"></span>
    `;
    if (typeof el.prepend === 'function') el.prepend(bar);
    else if (typeof el.insertBefore === 'function') el.insertBefore(bar, el.firstChild || null);
    else if (typeof el.appendChild === 'function') el.appendChild(bar);

    const resizeGrip = document.createElement('div');
    resizeGrip.className = 'sangos-float-resize';
    resizeGrip.title = 'Resize Settings';
    el.appendChild(resizeGrip);

    bar.querySelector('#sangos-float-settings-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFloatingSettings(false);
    });

    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      if (!isOn() || !os.settingsFloatOpen) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = r.left;
      const origY = r.top;
      el.classList.add('is-float-dragging');
      const onMove = (ev) => {
        const nx = Math.max(12, Math.min(window.innerWidth - r.width - 12, origX + (ev.clientX - startX)));
        const ny = Math.max(12, Math.min(window.innerHeight - 64, origY + (ev.clientY - startY)));
        el.style.left = `${Math.round(nx)}px`;
        el.style.top = `${Math.round(ny)}px`;
        os.settingsRect = { x: Math.round(nx), y: Math.round(ny), w: Math.round(r.width), h: Math.round(r.height) };
      };
      const onUp = () => {
        el.classList.remove('is-float-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    resizeGrip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !isOn() || !os.settingsFloatOpen) return;
      e.preventDefault();
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const origW = r.width;
      const origH = r.height;
      el.classList.add('is-float-dragging');
      const onMove = (ev) => {
        const maxW = Math.max(420, window.innerWidth - r.left - 16);
        const maxH = Math.max(360, window.innerHeight - r.top - 20);
        const nw = Math.max(440, Math.min(maxW, origW + (ev.clientX - startX)));
        const nh = Math.max(380, Math.min(maxH, origH + (ev.clientY - startY)));
        el.style.width = `${Math.round(nw)}px`;
        el.style.height = `${Math.round(nh)}px`;
        os.settingsRect = { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(nw), h: Math.round(nh) };
      };
      const onUp = () => {
        el.classList.remove('is-float-dragging');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOn() && os.settingsFloatOpen) {
        if (typeof popOpen !== 'undefined' && popOpen) return;
        toggleFloatingSettings(false);
      }
    });
  }

  function syncFloatingSettings() {
    const el = document.getElementById('v-settings');
    if (!el) return;
    if (!isOn()) {
      el.classList.remove('sangos-float-window', 'is-float-dragging');
      return;
    }
    ensureFloatingSettingsChrome(el);
    if (!os.settingsFloatOpen) {
      el.classList.remove('sangos-float-window', 'sangos-tile', 'sangos-focused');
      el.hidden = true;
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const defW = Math.min(820, Math.max(460, vw - 110));
    const defH = Math.min(640, Math.max(420, vh - 148));
    const rect = os.settingsRect || {
      x: Math.round((vw - defW) / 2),
      y: Math.round(Math.max(28, (vh - defH) / 2 - 18)),
      w: Math.round(defW),
      h: Math.round(defH),
    };
    const w = Math.max(440, Math.min(vw - 32, rect.w));
    const h = Math.max(380, Math.min(vh - 48, rect.h));
    const x = Math.max(16, Math.min(vw - w - 16, rect.x));
    const y = Math.max(16, Math.min(vh - Math.min(h, 120) - 16, rect.y));
    os.settingsRect = { x, y, w, h };

    el.classList.remove('sangos-tile', 'sangos-focused');
    el.classList.add('sangos-float-window');
    el.hidden = false;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    delete el.dataset.sangosAtom;
  }

  function toggleFloatingSettings(forceState = null) {
    const next = forceState === null ? !os.settingsFloatOpen : !!forceState;
    os.settingsFloatOpen = next;
    const tree = activeTree();
    if (tree && hasAtom(tree, 'settings')) {
      setActiveTree(removeAtomFromTree(tree, 'settings'));
      savePrefs();
      applyLayout();
    }
    if (next) activateAtomData('settings');
    syncFloatingSettings();
    syncDockUI();
  }

  // Law A — Single click in Dock is always additive & safe (never silently overwrites a live tile!):
  // 1. Bare desktop -> opens full screen
  // 2. Already open -> focuses it
  // 3. Focused Empty (+) tile -> pours into that empty slot
  // 4. Otherwise -> Dwindle-splits cleanly alongside
  function openAtomFromDock(rawAtom, forceSplit = false) {
    const atom = normalizeAtomId(rawAtom);
    if (!isValidAtom(atom)) return;
    if (atom === 'settings') {
      toggleFloatingSettings();
      return;
    }
    let tree = activeTree();
    if (!tree) {
      openAtomSplit(atom);
      return;
    }
    if (hasAtom(tree, atom)) {
      focusAtom(atom);
      if (atom === 'profile' && !document.querySelector('#prof-seed-root .prof-monolith-hero')) {
        activateAtomData('profile');
      }
      return;
    }
    const allOpen = collectAtoms(tree);
    const target = hasAtom(tree, os.focusedAtom) ? os.focusedAtom : (allOpen.find(a => !isVoidAtom(a)) || allOpen[0]);
    if (isLauncherAtom(target) && !forceSplit) {
      launchAtomIntoSlot(target, atom);
      return;
    }
    // If Windows 11 Snap Bar left transparent wallpaper void slots, fill the first void slot cleanly!
    const firstVoid = !forceSplit ? allOpen.find(isVoidAtom) : null;
    if (firstVoid) {
      launchAtomIntoSlot(firstVoid, atom);
      return;
    }
    openAtomSplit(atom, target);
  }

  function computeTreeAfterDrop(tree, dragAtom, targetAtom, edge) {
    let next = cloneTree(tree);
    const alreadyOpen = hasAtom(next, dragAtom);
    if (edge === 'center') {
      if (alreadyOpen) {
        swapAtomsInTree(next, dragAtom, targetAtom);
      } else {
        replaceAtomInTree(next, targetAtom, dragAtom);
      }
    } else {
      if (alreadyOpen) {
        next = removeAtomFromTree(next, dragAtom);
        if (!next || !hasAtom(next, targetAtom)) {
          next = leaf(targetAtom);
        }
      }
      const dir = (edge === 'left' || edge === 'right') ? 'v' : 'h';
      const placeFirst = (edge === 'left' || edge === 'top');
      let ratio = 0.5;
      const isMediaPair = (dragAtom === 'waterfall' && targetAtom === 'stage') || (dragAtom === 'stage' && targetAtom === 'waterfall');
      if (isMediaPair) {
        const firstIsStage = placeFirst ? (dragAtom === 'stage') : (targetAtom === 'stage');
        if (dir === 'h') {
          ratio = firstIsStage ? 0.72 : 0.28;
        } else {
          ratio = firstIsStage ? 0.70 : 0.30;
        }
      }
      next = splitLeafInTree(next, targetAtom, dragAtom, dir, placeFirst, ratio);
    }
    return next;
  }

  // Smart-drop from Dock or tile handle onto any open tile:
  // edge = 'left' | 'right' | 'top' | 'bottom' | 'center' (swap)
  function dropAtomOnTarget(dragAtom, targetAtom, edge) {
    if (!isValidAtom(dragAtom) || !isValidAtom(targetAtom)) return;
    if (dragAtom === targetAtom) return;
    const tree = computeTreeAfterDrop(activeTree(), dragAtom, targetAtom, edge);

    setActiveTree(tree);
    os.focusedAtom = dragAtom;
    os.focusMode = false;
    activateAtomData(dragAtom);
    savePrefs();
    triggerLayoutSettle();
    applyLayout();
  }

  // Red Close button: closes tile cleanly & returns space to neighbors.
  // Closing the last remaining window lands on the Home Screen (wallpaper + jump-in tiles).
  function closeAtomToLauncher(atom) {
    minimizeAtom(atom);
  }

  // Yellow Minimize button: collapses tile immediately & returns space to neighbors
  // (Collapsing the last remaining tile clears the workspace down to the pure Desktop Wallpaper!)
  function minimizeAtom(atom) {
    let tree = activeTree();
    if (!tree) return;
    tree = removeAtomFromTree(tree, atom);
    const remAll = collectAtoms(tree);
    const remReal = remAll.filter(a => !isVoidAtom(a));
    // If no real tiles remain (only empty snap voids), return cleanly to bare wallpaper!
    if (remReal.length === 0) tree = null;
    setActiveTree(tree);
    os.focusedAtom = remReal[remReal.length - 1] || null;
    os.focusMode = false;
    savePrefs();
    triggerLayoutSettle();
    applyLayout();
  }

  function closeAtom(atom) {
    closeAtomToLauncher(atom);
  }

  function switchPreset(presetId, resetFactory = false) {
    if (typeof presetId !== 'number' || !Number.isInteger(presetId)) return;
    if (presetId === 0) {
      // Bare Desktop Wallpaper (0 windows)
      os.workspaces[os.activePreset] = null;
      os.focusedAtom = null;
      os.focusMode = false;
      savePrefs();
      applyLayout();
      showToast('Bare Desktop');
      return;
    }
    if (presetId < 1 || presetId > 4) return;
    if (resetFactory || !os.workspaces[presetId]) {
      const def = PRESET_DEFS.find(p => p.id === presetId) || PRESET_DEFS[0];
      os.workspaces[presetId] = def.build();
    }
    os.activePreset = presetId;
    os.focusMode = false;
    const atoms = collectAtoms(activeTree());
    if (!atoms.includes(os.focusedAtom)) os.focusedAtom = atoms[0] || 'stage';
    // Hydrate views present in the preset
    for (const a of atoms) {
      if (a !== 'waterfall') activateAtomData(a);
    }
    savePrefs();
    triggerLayoutSettle();
    applyLayout();
    const def = PRESET_DEFS.find(p => p.id === presetId);
    showToast(resetFactory ? `Reset · ${def ? def.name : 'Preset ' + presetId}` : `Preset ${presetId} · ${def ? def.name : ''}`);
  }

  function cyclePreset() {
    const isEmpty = !activeTree();
    if (isEmpty) {
      switchPreset(1, false);
      return;
    }
    if (os.activePreset >= 4) {
      switchPreset(0, false);
      return;
    }
    switchPreset(os.activePreset + 1, false);
  }

  // Hyprland directional focus (Alt+H/J/K/L or Alt+Arrows)
  function focusDirection(dir) {
    if (!isOn()) return;
    const curRect = os.lastRects.get(os.focusedAtom);
    if (!curRect) return;
    const cx = curRect.x + curRect.w / 2;
    const cy = curRect.y + curRect.h / 2;
    let bestAtom = null;
    let bestScore = Infinity;

    for (const [atom, r] of os.lastRects.entries()) {
      if (atom === os.focusedAtom) continue;
      const nx = r.x + r.w / 2;
      const ny = r.y + r.h / 2;
      const dx = nx - cx;
      const dy = ny - cy;
      if (dir === 'left' && dx >= -10) continue;
      if (dir === 'right' && dx <= 10) continue;
      if (dir === 'up' && dy >= -10) continue;
      if (dir === 'down' && dy <= 10) continue;
      const primary = (dir === 'left' || dir === 'right') ? Math.abs(dx) : Math.abs(dy);
      const ortho = (dir === 'left' || dir === 'right') ? Math.abs(dy) : Math.abs(dx);
      const score = primary + ortho * 1.8;
      if (score < bestScore) {
        bestScore = score;
        bestAtom = atom;
      }
    }
    if (bestAtom) focusAtom(bestAtom);
  }

  /* ================= UNIFIED WATCH + CARDS ACTIVATION BRIDGE ================= */
  function onTabActivated(t) {
    if (!isOn()) return;
    if (os.suppressSetTabSync) {
      applyLayout();
      return;
    }

    // Unified Watch tile:
    // - Clicking an episode ('subs') or YouTube video ('yt-play') plays straight inside Watch!
    // - Clicking Back (<) or Anime/Tube switcher flips Watch seamlessly to Browse mode!
    if (t === 'subs' || t === 'yt-play') {
      os.watchViewMode = 'playing';
      if (!hasAtom(activeTree(), 'stage')) {
        openAtomSplit('stage');
        return;
      }
      os.focusedAtom = 'stage';
      os.focusMode = false;
      applyLayout();
      return;
    }

    if (t === 'anime' || t === 'yt') {
      os.watchBrowseKind = t === 'yt' ? 'yt' : 'anime';
      os.watchViewMode = 'browse';
      if (!hasAtom(activeTree(), 'stage')) {
        openAtomSplit('stage');
        return;
      }
      os.focusedAtom = 'stage';
      applyLayout();
      return;
    }

    if (t === 'anki' || t === 'cards') {
      os.cardsMode = t === 'anki' ? 'anki' : 'cards';
      if (!hasAtom(activeTree(), 'cards')) {
        openAtomSplit('cards');
        return;
      }
      os.focusedAtom = 'cards';
      applyLayout();
      return;
    }

    const mappedAtom = normalizeAtomId(t);
    if (mappedAtom === 'settings') {
      toggleFloatingSettings(true);
      return;
    }
    if (!VALID_ATOMS.has(mappedAtom)) {
      applyLayout();
      return;
    }

    if (hasAtom(activeTree(), mappedAtom)) {
      os.focusedAtom = mappedAtom;
      applyLayout();
    } else {
      openAtomSplit(mappedAtom);
    }
  }

  function shouldPreservePlayback(nextTab) {
    if (!isOn()) return false;
    if (!hasAtom(activeTree(), 'stage')) return false;
    return nextTab === 'books' || nextTab === 'cards' || nextTab === 'profile' ||
      nextTab === 'settings' || nextTab === 'seed' || nextTab === 'anki';
  }

  /* ================= MACOS TRAFFIC-LIGHT TILE CONTROL BAR ================= */
  function ensureTileChrome(pane, atom, rect = null) {
    if (!pane || !chromeLayerEl) return;
    if (!pane._sangosFocusBound) {
      pane._sangosFocusBound = true;
      pane.addEventListener('pointerdown', () => {
        if (!isOn()) return;
        const a = pane.dataset.sangosAtom;
        if (a) focusAtom(a);
      }, { capture: true });
    }

    let slot = chromeSlots.get(atom);
    if (!slot || !slot.isConnected) {
      slot = document.createElement('div');
      slot.className = 'sangos-chrome-slot';
      slot.dataset.chromeAtom = atom;

      const topZone = document.createElement('div');
      topZone.className = 'sangos-tile-top-zone';
      slot.appendChild(topZone);

      const chrome = document.createElement('div');
      chrome.className = 'sangos-tile-chrome';
      const label = getAtomLabel(atom);

      chrome.innerHTML = `
        <div class="sangos-mac-lights" role="group" aria-label="Tile window controls">
          <button type="button" class="sangos-light light-close" title="Close Tab" aria-label="Close">
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="2.5" y1="2.5" x2="9.5" y2="9.5"/><line x1="9.5" y1="2.5" x2="2.5" y2="9.5"/></svg>
          </button>
          <button type="button" class="sangos-light light-min" title="Minimize / Collapse Tile" aria-label="Minimize">
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="2" y1="6" x2="10" y2="6"/></svg>
          </button>
          <button type="button" class="sangos-light light-full" title="Fullscreen / Focus Tile (Alt+F)" aria-label="Fullscreen">
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="7 2 10 2 10 5"/><polyline points="5 10 2 10 2 7"/><line x1="10" y1="2" x2="6.6" y2="5.4"/><line x1="2" y1="10" x2="5.4" y2="6.6"/></svg>
          </button>
        </div>
        <span class="sangos-chrome-sep" aria-hidden="true"></span>
        <span class="sangos-tile-title" title="Drag ${label}">
          <span class="sangos-drag-grip" aria-hidden="true"><svg width="8" height="12" viewBox="0 0 8 12" fill="currentColor"><circle cx="2" cy="2.5" r="1.1"/><circle cx="6" cy="2.5" r="1.1"/><circle cx="2" cy="6" r="1.1"/><circle cx="6" cy="6" r="1.1"/><circle cx="2" cy="9.5" r="1.1"/><circle cx="6" cy="9.5" r="1.1"/></svg></span>
          <span class="sangos-tile-pipe"></span>
        </span>
        <button type="button" class="sangos-chrome-btn split-new-btn" title="Split New Tile"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>
      `;
      slot.appendChild(chrome);
      chromeLayerEl.appendChild(slot);
      chromeSlots.set(atom, slot);

      let hideTimer = 0;
      const showSlot = () => {
        clearTimeout(hideTimer);
        slot.classList.add('sangos-chrome-reveal');
      };
      const scheduleHide = () => {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          if (!chrome.matches(':hover') && !topZone.matches(':hover')) {
            slot.classList.remove('sangos-chrome-reveal');
          }
        }, 160);
      };
      topZone.addEventListener('pointerenter', showSlot);
      topZone.addEventListener('pointerleave', scheduleHide);
      chrome.addEventListener('pointerenter', showSlot);
      chrome.addEventListener('pointerleave', scheduleHide);

      chrome.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        e.preventDefault();
        const curPane = getAtomElement(atom);
        startSmartSnapDrag(atom, e, curPane, chrome);
      });

      chrome.querySelector('.light-close').addEventListener('click', (e) => {
        e.stopPropagation();
        slot.classList.remove('sangos-chrome-reveal');
        closeAtom(atom);
      });
      chrome.querySelector('.light-min').addEventListener('click', (e) => {
        e.stopPropagation();
        slot.classList.remove('sangos-chrome-reveal');
        minimizeAtom(atom);
      });
      const fullBtn = chrome.querySelector('.light-full');
      fullBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeSnapBar();
        os.focusedAtom = atom;
        toggleFocusMode();
      });
      // Windows 11 Maximize-button hover -> compact Snap Layouts flyout!
      fullBtn.addEventListener('pointerenter', () => {
        if (!isOn()) return;
        clearTimeout(snapFlyoutHideTimer);
        clearTimeout(snapFlyoutTimer);
        snapFlyoutTimer = setTimeout(() => {
          if (fullBtn.matches(':hover')) {
            openSnapBarFlyout(atom, fullBtn.getBoundingClientRect());
          }
        }, 250);
      });
      fullBtn.addEventListener('pointerleave', () => {
        clearTimeout(snapFlyoutTimer);
        scheduleCloseSnapFlyout();
      });

      chrome.querySelector('.split-new-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        slot.classList.remove('sangos-chrome-reveal');
        openAtomSplit(nextLauncherAtom(), atom);
      });
    }

    slot.hidden = false;
    slot.classList.toggle('sangos-focused', atom === os.focusedAtom);
    if (os.focusMode && atom === os.focusedAtom) {
      slot.style.left = '0px';
      slot.style.top = '0px';
      slot.style.width = `${window.innerWidth}px`;
    } else if (os.focusMode) {
      slot.hidden = true;
    } else if (rect) {
      slot.style.left = `${rect.x}px`;
      slot.style.top = `${rect.y}px`;
      slot.style.width = `${rect.w}px`;
    }

    if (atom === 'books') {
      const pipe = slot.querySelector('.sangos-tile-pipe');
      if (pipe) pipe.textContent = os.lastPipedWord ? `→ ${os.lastPipedWord}` : '';
    }
  }

  /* ================= DYNAMIC N-SEAM SPLITTERS & 120FPS FROSTED RESIZE VEIL ================= */
  function getAtomIconHtml(atom) {
    if (isLauncherAtom(atom)) {
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
    }
    const a = normalizeAtomId(atom);
    const app = DOCK_ATOMS.find(x => x.atom === a);
    if (!app) return EXTRA_ATOM_SVGS[a] || '';
    if (app.isAvatar) {
      const spec = getActiveAvatarSpec();
      return `<span class="sangos-dock-avatar" style="background:${spec.bg}">${spec.html}</span>`;
    }
    return app.svg || '';
  }

  function updateResizeVeilRects(rectMap, closingAtoms = null) {
    if (!resizeLayerEl) return;
    const gap = 6;
    for (const [atom, r] of rectMap.entries()) {
      const card = resizeLayerEl.querySelector(`[data-veil-atom="${atom}"]`);
      if (!card) continue;
      card.style.left = `${r.x + gap}px`;
      card.style.top = `${r.y + gap}px`;
      card.style.width = `${Math.max(40, r.w - gap * 2)}px`;
      card.style.height = `${Math.max(40, r.h - gap * 2)}px`;
      const isClosing = !!(closingAtoms && closingAtoms.has(atom));
      card.classList.toggle('is-closing', isClosing);
    }
  }

  function showResizeVeil(rectMap) {
    if (!resizeLayerEl) return;
    clearTimeout(resizeHideTimer);
    const html = [];
    for (const atom of rectMap.keys()) {
      if (isVoidAtom(atom)) continue;
      html.push(`
        <div class="sangos-resize-card" data-veil-atom="${atom}">
          <div class="sangos-resize-icon">
            <span class="sangos-resize-glyph">${getAtomIconHtml(atom)}</span>
            <span class="sangos-resize-close-x" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
            </span>
          </div>
        </div>
      `);
    }
    resizeLayerEl.innerHTML = html.join('');
    updateResizeVeilRects(rectMap);
    resizeLayerEl.hidden = false;
    void resizeLayerEl.offsetWidth;
    resizeLayerEl.classList.add('active');
  }

  function hideResizeVeil(immediate = false) {
    if (!resizeLayerEl) return;
    resizeLayerEl.classList.remove('active');
    clearTimeout(resizeHideTimer);
    if (immediate) {
      resizeLayerEl.hidden = true;
      resizeLayerEl.innerHTML = '';
      return;
    }
    resizeHideTimer = setTimeout(() => {
      if (resizeLayerEl && !resizeLayerEl.classList.contains('active')) {
        resizeLayerEl.hidden = true;
        resizeLayerEl.innerHTML = '';
      }
    }, 180);
  }

  function renderSeams(seams) {
    if (!seamsLayerEl) return;
    seamsLayerEl.innerHTML = '';
    for (const seam of seams) {
      const el = document.createElement('div');
      el.className = `sangos-seam dir-${seam.dir}`;
      el.title = 'Drag to resize · Double-click for 50/50';
      if (seam.dir === 'v') {
        el.style.left = `${seam.x - 5}px`;
        el.style.top = `${seam.y}px`;
        el.style.width = '10px';
        el.style.height = `${seam.length}px`;
      } else {
        el.style.left = `${seam.x}px`;
        el.style.top = `${seam.y - 5}px`;
        el.style.width = `${seam.length}px`;
        el.style.height = '10px';
      }

      el.addEventListener('dblclick', () => {
        const node = findSplitNode(activeTree(), seam.splitId);
        if (node) {
          node.ratio = 0.5;
          savePrefs();
          applyLayout();
        }
      });

      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const node = findSplitNode(activeTree(), seam.splitId);
        if (!node) return;
        const pRect = seam.parentRect;
        const origRatio = node.ratio;
        let draftRatio = origRatio;
        let closeSide = null; // 'a' | 'b' | null when dragged all the way to close
        let rafPending = false;
        let rafId = 0;
        let finished = false;

        el.classList.add('dragging');
        document.body.classList.add('sangos-resizing', 'sangos-suppress-dock');
        showResizeVeil(os.lastRects);

        const onMove = (ev) => {
          if (finished) return;
          const spanPx = Math.max(1, seam.dir === 'v' ? pRect.w : pRect.h);
          const rawPos = seam.dir === 'v' ? (ev.clientX - pRect.x) : (ev.clientY - pRect.y);
          const rawRatio = Math.max(0, Math.min(1, rawPos / spanPx));
          if (rawRatio < 0.08 || rawPos < 84) {
            closeSide = 'a';
            draftRatio = 0.06;
          } else if (rawRatio > 0.92 || (spanPx - rawPos) < 84) {
            closeSide = 'b';
            draftRatio = 0.94;
          } else {
            closeSide = null;
            draftRatio = Math.max(0.14, Math.min(0.86, rawRatio));
          }
          if (!rafPending) {
            rafPending = true;
            rafId = requestAnimationFrame(() => {
              rafId = 0;
              rafPending = false;
              if (finished) return;
              node.ratio = draftRatio;
              const solved = solveBspLayout(activeTree(), { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });
              const closingSet = closeSide
                ? new Set(collectAtoms(closeSide === 'a' ? node.a : node.b))
                : null;
              updateResizeVeilRects(solved.leafRects, closingSet);
              if (seam.dir === 'v') {
                el.style.left = `${Math.round(pRect.x + pRect.w * draftRatio) - 5}px`;
              } else {
                el.style.top = `${Math.round(pRect.y + pRect.h * draftRatio) - 5}px`;
              }
            });
          }
        };

        const cleanup = (commit) => {
          if (finished) return;
          finished = true;
          if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
          }
          rafPending = false;
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onCancel);
          window.removeEventListener('blur', onCancel);
          document.removeEventListener('visibilitychange', onVisibilityChange);
          el.classList.remove('dragging');
          document.body.classList.remove('sangos-resizing', 'sangos-suppress-dock');
          hideResizeVeil(!commit);

          if (commit && closeSide) {
            const closingAtoms = collectAtoms(closeSide === 'a' ? node.a : node.b);
            const keepSide = closeSide === 'a' ? 'b' : 'a';
            const nextTree = collapseSplitBranch(activeTree(), seam.splitId, keepSide);
            setActiveTree(nextTree);
            const rem = collectAtoms(activeTree());
            if (!rem.includes(os.focusedAtom)) os.focusedAtom = rem[rem.length - 1] || null;
            os.focusMode = false;
            savePrefs();
            applyLayout();
            const closedLbl = closingAtoms.length === 1 ? getAtomLabel(closingAtoms[0]) : `${closingAtoms.length} tiles`;
            showToast(`Closed ${closedLbl}`);
            return;
          }

          node.ratio = commit ? draftRatio : origRatio;
          if (commit) savePrefs();
          applyLayout();
        };

        const onUp = () => cleanup(true);
        const onCancel = () => cleanup(false);
        const onVisibilityChange = () => {
          if (document.hidden) cleanup(false);
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('blur', onCancel);
        document.addEventListener('visibilitychange', onVisibilityChange);
      });

      seamsLayerEl.appendChild(el);
    }
  }

  /* ================= APPLY RECURSIVE BSP LAYOUT ================= */
  const NON_VIRTUAL_VIEW_IDS = [
    'v-anime', 'v-subs', 'v-yt', 'v-yt-play', 'v-anki', 'v-books', 'v-cards', 'v-profile', 'v-seed', 'v-settings'
  ];

  function computeWaterfallSide(rectMap) {
    const sr = rectMap.get('stage');
    const wr = rectMap.get('waterfall');
    if (!sr || !wr) return 'below';
    const scx = sr.x + sr.w / 2;
    const scy = sr.y + sr.h / 2;
    const wcx = wr.x + wr.w / 2;
    const wcy = wr.y + wr.h / 2;
    const dx = wcx - scx;
    const dy = wcy - scy;
    const nx = Math.abs(dx) / Math.max(1, (sr.w + wr.w) / 2);
    const ny = Math.abs(dy) / Math.max(1, (sr.h + wr.h) / 2);
    if (nx >= ny) return dx < 0 ? 'left' : 'right';
    return dy < 0 ? 'above' : 'below';
  }

  function anchorWaterfallScrollToSeam(side) {
    if (!waterfallAtomEl) return;
    const sc = waterfallAtomEl.querySelector('#sub-scroll, #yt-scroll');
    if (!sc || sc.classList.contains('subs-inspect')) return;
    if (side === 'above') {
      sc.scrollTop = sc.scrollHeight;
    } else if (side === 'below') {
      sc.scrollTop = 0;
    } else if (side === 'left') {
      sc.scrollLeft = sc.scrollWidth;
      sc.scrollTop = 0;
    } else if (side === 'right') {
      sc.scrollLeft = 0;
      sc.scrollTop = 0;
    }
  }

  let wfFeedObserver = null;
  function ensureWaterfallScrollSync() {
    if (!waterfallAtomEl || wfFeedObserver || typeof MutationObserver === 'undefined') return;
    wfFeedObserver = new MutationObserver(() => {
      if (!isOn() || !waterfallAtomEl || waterfallAtomEl.hidden) return;
      const side = waterfallAtomEl.dataset.wfSide;
      if (side === 'left' || side === 'above') {
        requestAnimationFrame(() => anchorWaterfallScrollToSeam(side));
      }
    });
    wfFeedObserver.observe(waterfallAtomEl, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  }

  function syncSympatheticWaterfallOrientation(rectMap) {
    const side = computeWaterfallSide(rectMap);
    const sr = rectMap.get('stage');
    const wr = rectMap.get('waterfall');
    if (stageAtomEl) {
      if (sr && wr) {
        stageAtomEl.dataset.wfSide = side;
      } else {
        delete stageAtomEl.dataset.wfSide;
      }
    }
    if (waterfallAtomEl) {
      const prevSide = waterfallAtomEl.dataset.wfSide;
      waterfallAtomEl.dataset.wfSide = side;
      if (sr && wr && (side === 'left' || side === 'right')) {
        // Align vertical Waterfall columns directly onto Stage's exact live vertical band!
        const availH = Math.max(180, wr.h - 44);
        const stageSubH = Math.max(160, Math.min(availH - 12, sr.h - 20));
        const rawTop = (sr.y + sr.h / 2) - wr.y - stageSubH / 2;
        const stageTopInWf = Math.max(6, Math.min(availH - stageSubH - 4, rawTop));
        waterfallAtomEl.style.setProperty('--sangos-wf-stage-top', `${Math.round(stageTopInWf)}px`);
        waterfallAtomEl.style.setProperty('--sangos-wf-stage-h', `${Math.round(stageSubH)}px`);
      } else {
        waterfallAtomEl.style.removeProperty('--sangos-wf-stage-top');
        waterfallAtomEl.style.removeProperty('--sangos-wf-stage-h');
      }
      ensureWaterfallScrollSync();
      requestAnimationFrame(() => {
        anchorWaterfallScrollToSeam(side);
        if (prevSide !== side && typeof updateSubWaterfallDepth === 'function') {
          updateSubWaterfallDepth();
        }
      });
    }
  }

  function applyLayout() {
    const on = isOn();
    document.body.classList.toggle('sangos-on', on);

    if (!on) {
      clearTimeout(settleTimer);
      document.body.classList.remove('sangos-multi', 'sangos-desktop-empty', 'sangos-focus', 'sangos-resizing', 'sangos-tile-dragging', 'sangos-settling', 'sangos-suppress-dock');
      hideResizeVeil();
      restoreAllDetachedAtoms();
      if (stageAtomEl) {
        stageAtomEl.hidden = true;
        delete stageAtomEl.dataset.wfSide;
        stageAtomEl.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal');
      }
      if (waterfallAtomEl) {
        waterfallAtomEl.hidden = true;
        delete waterfallAtomEl.dataset.wfSide;
        waterfallAtomEl.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal');
      }
      if (cardsAtomEl) {
        cardsAtomEl.hidden = true;
        cardsAtomEl.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal');
      }
      for (const lEl of launcherHosts.values()) {
        lEl.hidden = true;
        lEl.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal');
      }
      for (const slotEl of chromeSlots.values()) {
        slotEl.hidden = true;
        slotEl.classList.remove('sangos-focused', 'sangos-chrome-reveal');
      }
      NON_VIRTUAL_VIEW_IDS.forEach(vid => {
        const p = document.getElementById(vid);
        if (!p) return;
        p.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal', 'sangos-show-rail', 'sangos-float-window', 'is-float-dragging');
        p.style.left = '';
        p.style.top = '';
        p.style.width = '';
        p.style.height = '';
        delete p.dataset.sangosAtom;
      });
      syncClassicNavToggle();
      return;
    }

    syncWallpaper();

    let tree = activeTree();
    if (tree && hasAtom(tree, 'settings')) {
      tree = removeAtomFromTree(tree, 'settings');
      setActiveTree(tree);
      os.settingsFloatOpen = true;
    }
    const openAtoms = collectAtoms(tree);
    const realAtoms = openAtoms.filter(a => !isVoidAtom(a));
    const openSet = new Set(openAtoms);
    const isMulti = openAtoms.length > 1;
    const isEmptyDesktop = realAtoms.length === 0;

    if (!isEmptyDesktop && (!openSet.has(os.focusedAtom) || isVoidAtom(os.focusedAtom))) {
      os.focusedAtom = realAtoms[0];
    } else if (isEmptyDesktop) {
      os.focusedAtom = null;
    }

    const solved = tree
      ? solveBspLayout(tree, { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight })
      : { leafRects: new Map(), seams: [] };
    os.lastRects = solved.leafRects;
    os.lastSeams = solved.seams;

    document.body.classList.toggle('sangos-multi', isMulti);
    document.body.classList.toggle('sangos-desktop-empty', isEmptyDesktop);
    document.body.classList.toggle('sangos-focus', os.focusMode && isMulti);

    // Mount / unmount atomic Stage & Waterfall DOM nodes cleanly
    syncAtomicMediaMounts(openSet);

    // Keep container player views (#v-subs, #v-yt-play) hidden while their atoms live in Stage/Waterfall
    const vSubs = document.getElementById('v-subs');
    if (vSubs) {
      vSubs.classList.remove('sangos-tile', 'sangos-focused');
      vSubs.hidden = true;
    }
    const vYtPlay = document.getElementById('v-yt-play');
    if (vYtPlay) {
      vYtPlay.classList.remove('sangos-tile', 'sangos-focused');
      if (typeof ytCurrentVideo !== 'undefined' && ytCurrentVideo && !openSet.has('stage')) {
        vYtPlay.hidden = false;
        vYtPlay.classList.add('bg-playing');
      } else {
        vYtPlay.hidden = true;
        vYtPlay.classList.remove('bg-playing');
      }
    }

    // Hide any unused launcher host elements
    for (const [lAtom, lEl] of launcherHosts.entries()) {
      if (!openSet.has(lAtom)) {
        lEl.hidden = true;
        lEl.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal');
      }
    }

    // Position every fixed valid atom + any active dynamic launcher tiles from exact BSP solver rects
    const allManaged = [...VALID_ATOMS, ...openAtoms.filter(isLauncherAtom)];
    for (const atom of allManaged) {
      if (atom === 'settings') continue; // Settings floats freely as a loose rounded utility tile!
      const el = getAtomElement(atom);
      if (!el) continue;

      if (!openSet.has(atom)) {
        el.classList.remove('sangos-tile', 'sangos-focused', 'sangos-chrome-reveal');
        el.hidden = true;
        el.style.left = '';
        el.style.top = '';
        el.style.width = '';
        el.style.height = '';
        delete el.dataset.sangosAtom;
        const slotEl = chromeSlots.get(atom);
        if (slotEl) {
          slotEl.hidden = true;
          slotEl.classList.remove('sangos-focused', 'sangos-chrome-reveal');
        }
        continue;
      }

      const r = os.lastRects.get(atom);
      if (!r) continue;
      if (isLauncherAtom(atom)) renderLauncherContent(atom, openSet);
      el.hidden = false;
      el.classList.add('sangos-tile');
      el.classList.toggle('sangos-focused', atom === os.focusedAtom);
      el.dataset.sangosAtom = atom;
      el.style.left = `${r.x}px`;
      el.style.top = `${r.y}px`;
      el.style.width = `${r.w}px`;
      el.style.height = `${r.h}px`;
      ensureTileChrome(el, atom, r);
    }
    for (const [slotAtom, slotEl] of chromeSlots.entries()) {
      if (!openSet.has(slotAtom)) {
        slotEl.hidden = true;
        slotEl.classList.remove('sangos-focused', 'sangos-chrome-reveal');
      }
    }

    // Spatially sympathetic Waterfall + Stage caption orientation (below / above / left / right)
    syncSympatheticWaterfallOrientation(os.lastRects);

    renderSeams(os.lastSeams);
    syncDockUI();
    syncFloatingSettings();
    syncClassicNavToggle();
    if (typeof syncMiniPip === 'function') syncMiniPip();
  }

  /* ================= WINDOWS 11 SNAP LAYOUTS BAR + CALM SWAP / AERO SNAP ================= */
  const SNAP_TEMPLATES = [
    {
      id: 'halves',
      zones: [
        { x: 0, y: 0, w: 0.5, h: 1, r: '6px 2px 2px 6px' },
        { x: 0.5, y: 0, w: 0.5, h: 1, r: '2px 6px 6px 2px' }
      ],
      build: (s) => split('v', 0.5, leaf(s[0]), leaf(s[1]))
    },
    {
      id: 'wide-left',
      zones: [
        { x: 0, y: 0, w: 0.67, h: 1, r: '6px 2px 2px 6px' },
        { x: 0.67, y: 0, w: 0.33, h: 1, r: '2px 6px 6px 2px' }
      ],
      build: (s) => split('v', 0.67, leaf(s[0]), leaf(s[1]))
    },
    {
      id: 'left-2right',
      zones: [
        { x: 0, y: 0, w: 0.5, h: 1, r: '6px 2px 2px 6px' },
        { x: 0.5, y: 0, w: 0.5, h: 0.5, r: '2px 6px 2px 2px' },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5, r: '2px 2px 6px 2px' }
      ],
      build: (s) => split('v', 0.5, leaf(s[0]), split('h', 0.5, leaf(s[1]), leaf(s[2])))
    },
    {
      id: 'quad',
      zones: [
        { x: 0, y: 0, w: 0.5, h: 0.5, r: '6px 2px 2px 2px' },
        { x: 0.5, y: 0, w: 0.5, h: 0.5, r: '2px 6px 2px 2px' },
        { x: 0, y: 0.5, w: 0.5, h: 0.5, r: '2px 2px 2px 6px' },
        { x: 0.5, y: 0.5, w: 0.5, h: 0.5, r: '2px 2px 6px 2px' }
      ],
      build: (s) => split('h', 0.5, split('v', 0.5, leaf(s[0]), leaf(s[1])), split('v', 0.5, leaf(s[2]), leaf(s[3])))
    },
    {
      id: 'cols-3',
      zones: [
        { x: 0, y: 0, w: 1 / 3, h: 1, r: '6px 2px 2px 6px' },
        { x: 1 / 3, y: 0, w: 1 / 3, h: 1, r: '2px' },
        { x: 2 / 3, y: 0, w: 1 / 3, h: 1, r: '2px 6px 6px 2px' }
      ],
      build: (s) => split('v', 1 / 3, leaf(s[0]), split('v', 0.5, leaf(s[1]), leaf(s[2])))
    },
    {
      id: 'focus-center',
      zones: [
        { x: 0, y: 0, w: 0.25, h: 1, r: '6px 2px 2px 6px' },
        { x: 0.25, y: 0, w: 0.5, h: 1, r: '2px' },
        { x: 0.75, y: 0, w: 0.25, h: 1, r: '2px 6px 6px 2px' }
      ],
      build: (s) => split('v', 0.25, leaf(s[0]), split('v', 2 / 3, leaf(s[1]), leaf(s[2])))
    }
  ];

  function applySnapTemplate(templateId, zoneIdx, targetAtom) {
    const tpl = SNAP_TEMPLATES.find(t => t.id === templateId);
    if (!tpl || zoneIdx < 0 || zoneIdx >= tpl.zones.length) return;
    const atom = normalizeAtomId(targetAtom);
    if (!isValidAtom(atom)) return;

    const existing = collectAtoms(activeTree()).filter(a => a !== atom && !isLauncherAtom(a) && !isVoidAtom(a));
    const slots = new Array(tpl.zones.length);
    slots[zoneIdx] = atom;
    let ei = 0;
    for (let i = 0; i < slots.length; i++) {
      if (slots[i]) continue;
      if (ei < existing.length) {
        slots[i] = existing[ei++];
      } else {
        // Leave unfilled snap slots as pure transparent desktop wallpaper voids (no empty-launcher spam!)
        slots[i] = nextVoidAtom();
      }
    }

    const nextTree = tpl.build(slots);
    setActiveTree(nextTree);
    os.focusedAtom = atom;
    os.focusMode = false;
    activateAtomData(atom);
    savePrefs();
    triggerLayoutSettle();
    applyLayout();
  }

  function populateSnapBarIcons(activeAtom) {
    if (!snapBarEl) return;
    const others = collectAtoms(activeTree()).filter(a => a !== activeAtom && !isLauncherAtom(a) && !isVoidAtom(a));
    snapBarEl.querySelectorAll('.sangos-snap-tpl').forEach(tplEl => {
      const zones = tplEl.querySelectorAll('.sangos-snap-zone');
      zones.forEach((zEl, idx) => {
        zEl.classList.remove('is-hot');
        const ic = zEl.querySelector('.sangos-snap-zone-ic');
        if (!ic) return;
        // Show existing companion tile icons gently inside open slots (like Windows 11 Snap Bar!)
        if (others.length > 0 && idx > 0 && idx - 1 < others.length) {
          ic.innerHTML = getAtomIconHtml(others[idx - 1]);
          ic.hidden = false;
        } else {
          ic.innerHTML = '';
          ic.hidden = true;
        }
      });
    });
  }

  function mountSnapBar() {
    if (snapBarEl) return;
    snapBarEl = document.createElement('div');
    snapBarEl.id = 'sangos-snap-bar';
    snapBarEl.setAttribute('aria-label', 'Snap Layouts');
    snapBarEl.innerHTML = SNAP_TEMPLATES.map(tpl => {
      const zHtml = tpl.zones.map((z, idx) => {
        const l = (z.x * 100).toFixed(3);
        const t = (z.y * 100).toFixed(3);
        const w = (z.w * 100).toFixed(3);
        const h = (z.h * 100).toFixed(3);
        return `
          <button type="button" class="sangos-snap-zone" data-tpl="${tpl.id}" data-zone="${idx}"
            style="left:calc(${l}% + 1.5px);top:calc(${t}% + 1.5px);width:calc(${w}% - 3px);height:calc(${h}% - 3px);border-radius:${z.r};"
            tabindex="-1">
            <span class="sangos-snap-zone-ic" hidden></span>
          </button>
        `;
      }).join('');
      return `<div class="sangos-snap-tpl" data-tpl="${tpl.id}">${zHtml}</div>`;
    }).join('');

    // Interactive hover + click when opened as Maximize-button flyout
    snapBarEl.addEventListener('pointerenter', () => {
      clearTimeout(snapFlyoutHideTimer);
    });
    snapBarEl.addEventListener('pointerleave', () => {
      if (snapBarEl.classList.contains('is-flyout')) {
        showSmartGhost(null);
        scheduleCloseSnapFlyout();
      }
    });
    snapBarEl.addEventListener('pointerover', (e) => {
      if (!snapBarEl.classList.contains('is-flyout') || !snapFlyoutAtom) return;
      const zBtn = e.target.closest('.sangos-snap-zone');
      snapBarEl.querySelectorAll('.sangos-snap-zone.is-hot').forEach(z => z.classList.remove('is-hot'));
      if (!zBtn) {
        showSmartGhost(null);
        return;
      }
      zBtn.classList.add('is-hot');
      const tpl = SNAP_TEMPLATES.find(t => t.id === zBtn.dataset.tpl);
      const zIdx = Number(zBtn.dataset.zone);
      if (tpl && tpl.zones[zIdx]) {
        showGhostRect(zoneToScreenRect(tpl.zones[zIdx]));
      }
    });
    snapBarEl.addEventListener('click', (e) => {
      const zBtn = e.target.closest('.sangos-snap-zone');
      if (!zBtn || !snapFlyoutAtom) return;
      e.stopPropagation();
      const target = snapFlyoutAtom;
      const tplId = zBtn.dataset.tpl;
      const zIdx = Number(zBtn.dataset.zone);
      closeSnapBar();
      applySnapTemplate(tplId, zIdx, target);
    });

    document.body.appendChild(snapBarEl);
  }

  function zoneToScreenRect(z) {
    const pad = 8;
    const x = Math.round(z.x * window.innerWidth) + pad;
    const y = Math.round(z.y * window.innerHeight) + pad;
    const w = Math.max(40, Math.round(z.w * window.innerWidth) - pad * 2);
    const h = Math.max(40, Math.round(z.h * window.innerHeight) - pad * 2);
    return { x, y, w, h };
  }

  function openSnapBarFlyout(atom, anchorRect) {
    if (!snapBarEl) return;
    snapFlyoutAtom = atom;
    populateSnapBarIcons(atom);
    snapBarEl.classList.remove('is-peek', 'is-open');
    snapBarEl.classList.add('is-flyout');
    const barW = Math.min(window.innerWidth - 24, 540);
    const cx = anchorRect ? (anchorRect.left + anchorRect.width / 2) : (window.innerWidth / 2);
    const left = Math.max(barW / 2 + 12, Math.min(window.innerWidth - barW / 2 - 12, cx));
    const top = anchorRect ? Math.min(window.innerHeight - 92, anchorRect.bottom + 10) : 48;
    snapBarEl.style.left = `${Math.round(left)}px`;
    snapBarEl.style.top = `${Math.round(top)}px`;
  }

  function scheduleCloseSnapFlyout() {
    clearTimeout(snapFlyoutHideTimer);
    snapFlyoutHideTimer = setTimeout(() => {
      if (snapBarEl && snapBarEl.classList.contains('is-flyout') && !snapBarEl.matches(':hover')) {
        closeSnapBar();
      }
    }, 180);
  }

  function closeSnapBar() {
    clearTimeout(snapFlyoutTimer);
    clearTimeout(snapFlyoutHideTimer);
    snapFlyoutAtom = null;
    if (!snapBarEl) return;
    snapBarEl.classList.remove('is-peek', 'is-open', 'is-flyout');
    snapBarEl.style.left = '';
    snapBarEl.style.top = '';
    snapBarEl.querySelectorAll('.sangos-snap-zone.is-hot').forEach(z => z.classList.remove('is-hot'));
    showSmartGhost(null);
  }

  function hitTestSnapBar(clientX, clientY) {
    if (!snapBarEl || !snapBarEl.classList.contains('is-open')) return null;
    const zones = snapBarEl.querySelectorAll('.sangos-snap-zone');
    let hit = null;
    for (const zEl of zones) {
      const r = zEl.getBoundingClientRect();
      const inside = clientX >= r.left - 2 && clientX <= r.right + 2 && clientY >= r.top - 2 && clientY <= r.bottom + 2;
      zEl.classList.toggle('is-hot', inside);
      if (inside) {
        const tpl = SNAP_TEMPLATES.find(t => t.id === zEl.dataset.tpl);
        const zoneIdx = Number(zEl.dataset.zone);
        if (tpl && tpl.zones[zoneIdx]) {
          hit = { kind: 'template', templateId: tpl.id, zoneIdx, screenRect: zoneToScreenRect(tpl.zones[zoneIdx]) };
        }
      }
    }
    return hit;
  }

  function detectSmartDrop(clientX, clientY, dragAtom) {
    // 1. Top Windows 11 Snap Bar zone hit takes top priority
    const barHit = hitTestSnapBar(clientX, clientY);
    if (barHit) return barHit;

    // 2. Outer monitor edge Windows Aero Half-Snap (Left 50% / Right 50%)
    if (clientX <= 22) {
      return { kind: 'template', templateId: 'halves', zoneIdx: 0, screenRect: zoneToScreenRect(SNAP_TEMPLATES[0].zones[0]) };
    }
    if (clientX >= window.innerWidth - 22) {
      return { kind: 'template', templateId: 'halves', zoneIdx: 1, screenRect: zoneToScreenRect(SNAP_TEMPLATES[0].zones[1]) };
    }

    // 3. Calm canvas interaction:
    //    - Stage <-> Waterfall pair: generous edge snapping (bottom 38% of Stage or top 38% of Waterfall
    //      effortlessly docks horizontal subs underneath the player; left/right 24% docks vertical subs!)
    //    - Other already-open tiles -> clean whole-tile Swap (ZERO twitchy vertical edge slicing!)
    //    - Brand-new torn-off tile (e.g. Waterfall) -> clean directional split on target tile
    const alreadyOpen = hasAtom(activeTree(), dragAtom);
    for (const [atom, r] of os.lastRects.entries()) {
      if (clientX >= r.x && clientX <= r.x + r.w && clientY >= r.y && clientY <= r.y + r.h) {
        if (atom === dragAtom) return null;
        const rx = (clientX - r.x) / Math.max(1, r.w);
        const ry = (clientY - r.y) / Math.max(1, r.h);
        const isMediaPair = (dragAtom === 'waterfall' && atom === 'stage') || (dragAtom === 'stage' && atom === 'waterfall');
        if (isMediaPair) {
          if (dragAtom === 'waterfall' && atom === 'stage') {
            if (ry >= 0.62) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'bottom' };
            if (ry <= 0.20) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'top' };
            if (rx <= 0.24) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'left' };
            if (rx >= 0.76) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'right' };
            return { kind: 'tile', targetAtom: atom, rect: r, edge: 'bottom' };
          }
          // Dragging Media Player (stage) onto Waterfall: top 38% or center snaps Player right ABOVE horizontal subs!
          if (ry <= 0.38) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'top' };
          if (ry >= 0.80) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'bottom' };
          if (rx <= 0.24) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'left' };
          if (rx >= 0.76) return { kind: 'tile', targetAtom: atom, rect: r, edge: 'right' };
          return { kind: 'tile', targetAtom: atom, rect: r, edge: 'top' };
        }
        if (alreadyOpen) {
          return { kind: 'tile', targetAtom: atom, rect: r, edge: 'center' };
        }
        const dLeft = rx;
        const dRight = 1 - rx;
        const dTop = ry;
        const dBottom = 1 - ry;
        const minEdge = Math.min(dLeft, dRight, dTop, dBottom);
        let edge = 'right';
        if (minEdge === dLeft) edge = 'left';
        else if (minEdge === dRight) edge = 'right';
        else if (minEdge === dTop) edge = 'top';
        else edge = 'bottom';
        return { kind: 'tile', targetAtom: atom, rect: r, edge };
      }
    }
    return null;
  }

  function showGhostRect(gr) {
    if (!snapGhostEl) return;
    if (!gr) {
      snapGhostEl.classList.remove('show');
      return;
    }
    snapGhostEl.style.left = `${gr.x}px`;
    snapGhostEl.style.top = `${gr.y}px`;
    snapGhostEl.style.width = `${gr.w}px`;
    snapGhostEl.style.height = `${gr.h}px`;
    snapGhostEl.classList.add('show');
  }

  function showSmartGhost(drop, dragAtom) {
    if (!snapGhostEl) return;
    if (!drop) {
      snapGhostEl.classList.remove('show');
      return;
    }
    if (drop.kind === 'template' && drop.screenRect) {
      showGhostRect(drop.screenRect);
      return;
    }
    const { edge, targetAtom } = drop;
    const previewTree = computeTreeAfterDrop(activeTree(), dragAtom, targetAtom, edge);
    const solved = solveBspLayout(previewTree, { x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });
    const gr = solved.leafRects.get(dragAtom);
    if (!gr) {
      snapGhostEl.classList.remove('show');
      return;
    }
    const pad = 8;
    showGhostRect({
      x: gr.x + pad,
      y: gr.y + pad,
      w: Math.max(40, gr.w - pad * 2),
      h: Math.max(40, gr.h - pad * 2)
    });
  }

  function updateDragChip(clientX, clientY, dragAtom, drop) {
    if (!dragChipEl) return;
    const label = getAtomLabel(dragAtom);
    dragChipEl.innerHTML = `${getAtomIconHtml(dragAtom)}<span>${label}</span>`;
    const cx = Math.min(window.innerWidth - 180, Math.max(12, clientX + 16));
    const cy = Math.min(window.innerHeight - 48, Math.max(12, clientY + 14));
    dragChipEl.style.transform = `translate3d(${Math.round(cx)}px, ${Math.round(cy)}px, 0) scale(1)`;
    dragChipEl.classList.add('show');
  }

  function hideDragChip() {
    if (!dragChipEl) return;
    dragChipEl.classList.remove('show');
    dragChipEl.style.transform = 'translate3d(-9999px, -9999px, 0) scale(.94)';
  }

  function startSmartSnapDrag(atom, startEv, sourcePane = null, sourceChrome = null) {
    closeSnapBar();
    const sx = startEv.clientX;
    const sy = startEv.clientY;
    const sourceSlot = sourceChrome ? sourceChrome.closest('.sangos-chrome-slot') : chromeSlots.get(atom);
    let dragging = false;
    let snapBarExpanded = false;
    let currentDrop = null;
    let finished = false;

    // Immediate 0ms tactile WHOLE-TILE grab feedback — all tiles soften into rounded glass cards!
    document.body.classList.add('sangos-tile-dragging');
    if (sourceChrome) sourceChrome.classList.add('is-grabbed');
    if (sourcePane) {
      sourcePane.classList.add('sangos-drag-source');
      sourcePane.style.transform = 'translate3d(0px, 0px, 0) scale(0.955)';
    } else {
      updateDragChip(sx, sy, atom, null);
    }

    const onMove = (ev) => {
      if (finished) return;
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!dragging && Math.hypot(dx, dy) < 4) return;
      if (!dragging) {
        dragging = true;
        document.body.classList.add('sangos-suppress-dock');
        if (sourcePane) sourcePane.classList.add('sangos-tile-moving');
        if (sourceSlot) sourceSlot.classList.add('sangos-slot-moving');
        if (snapBarEl) {
          populateSnapBarIcons(atom);
          snapBarEl.style.left = '';
          snapBarEl.style.top = '';
          snapBarEl.classList.remove('is-flyout', 'is-open');
          snapBarEl.classList.add('is-peek');
        }
      }
      if (sourcePane) {
        sourcePane.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0) scale(0.92)`;
        if (sourceSlot) {
          sourceSlot.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0)`;
        }
      } else {
        updateDragChip(ev.clientX, ev.clientY, atom, currentDrop);
      }

      // Windows 11 top-center Snap Bar choreography with smooth hysteresis
      if (snapBarEl) {
        if (!snapBarExpanded && ev.clientY <= 66) {
          snapBarExpanded = true;
          snapBarEl.classList.remove('is-peek');
          snapBarEl.classList.add('is-open');
        } else if (snapBarExpanded && ev.clientY > 142) {
          snapBarExpanded = false;
          snapBarEl.classList.remove('is-open');
          snapBarEl.classList.add('is-peek');
          snapBarEl.querySelectorAll('.sangos-snap-zone.is-hot').forEach(z => z.classList.remove('is-hot'));
        }
      }

      currentDrop = detectSmartDrop(ev.clientX, ev.clientY, atom);
      showSmartGhost(currentDrop, atom);
    };

    const cleanup = (commit) => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.body.classList.remove('sangos-suppress-dock', 'sangos-tile-dragging');
      if (sourceChrome) sourceChrome.classList.remove('is-grabbed');
      if (sourcePane) {
        sourcePane.classList.remove('sangos-drag-source', 'sangos-tile-moving');
        sourcePane.style.transform = '';
      }
      if (sourceSlot) {
        sourceSlot.classList.remove('sangos-slot-moving');
        sourceSlot.style.transform = '';
      }
      hideDragChip();
      closeSnapBar();
      if (commit && dragging) {
        triggerLayoutSettle(280);
        if (!activeTree()) {
          openAtomSplit(atom);
        } else if (currentDrop && currentDrop.kind === 'template') {
          applySnapTemplate(currentDrop.templateId, currentDrop.zoneIdx, atom);
        } else if (currentDrop && currentDrop.kind === 'tile') {
          dropAtomOnTarget(atom, currentDrop.targetAtom, currentDrop.edge);
        }
      }
    };

    const onUp = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onVisibilityChange = () => {
      if (document.hidden) cleanup(false);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  /* ================= SPRING-PHYSICS MACOS LIQUID GLASS DOCK ================= */
  const DOCK_BASE_MAIN = 46;
  const DOCK_MAX_EXTRA = 18;
  const DOCK_MAX_SCALE = 0.34;
  const DOCK_RADIUS = 132;
  const dockSpring = {
    btns: [],
    baseOffsets: [],
    dockOrigin: 0,
    values: [],
    vels: [],
    targets: [],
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

    const k = 310;
    const c = 26;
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
      if (dockEl?.classList.contains('is-reordering')) return;
      if (presetMenuEl && !presetMenuEl.hidden) return;
      if (dockCtxEl && !dockCtxEl.hidden) return;
      if (dockZoneEl && !os.dockPinned && !dockClusterEl?.matches(':hover')) {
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
    if (!dockEl || dockEl.classList.contains('is-reordering')) return;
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

  function closePresetMenu() {
    if (presetMenuEl) presetMenuEl.hidden = true;
  }

  function closeDockCtxMenu() {
    if (dockCtxEl) dockCtxEl.hidden = true;
  }

  function openDockCtxMenu(atom, anchorEl) {
    if (!dockCtxEl) return;
    closePresetMenu();
    const a = normalizeAtomId(atom);
    const label = getAtomLabel(a);
    const isOpen = hasAtom(activeTree(), a);
    const isFocused = isOpen && os.focusedAtom === a;
    const rows = [];
    if (a === 'profile') {
      const cpRecs = typeof getCouchPartyMembers === 'function' ? getCouchPartyMembers({ silent: true }) : [];
      const cpActive = cpRecs.length > 0;
      const cpLabel = cpActive ? `Couch Party · ${cpRecs.length + 1} watching` : 'Couch Party…';
      rows.push(`<button type="button" class="sangos-pm-item${cpActive ? ' is-party-live' : ''}" data-ctx-act="couch-party" data-ctx-atom="profile"><span class="sangos-pm-num"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3.5"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a3.5 3.5 0 0 1 0 6.74"/></svg></span><span class="sangos-pm-name">${cpLabel}</span></button>`);
      if (cpActive) {
        rows.push(`<button type="button" class="sangos-pm-item is-danger" data-ctx-act="couch-party-clear" data-ctx-atom="profile"><span class="sangos-pm-num">✕</span><span class="sangos-pm-name">End Couch Party</span></button>`);
      }
      rows.push(`<div class="sangos-pm-sep"></div>`);
    }
    if (isOpen) {
      rows.push(`<button type="button" class="sangos-pm-item${isFocused ? ' is-active' : ''}" data-ctx-act="focus" data-ctx-atom="${a}"><span class="sangos-pm-num">◎</span><span class="sangos-pm-name">Focus ${label}</span></button>`);
      rows.push(`<button type="button" class="sangos-pm-item" data-ctx-act="full" data-ctx-atom="${a}"><span class="sangos-pm-num">⤢</span><span class="sangos-pm-name">${os.focusMode && isFocused ? 'Exit Fullscreen' : 'Fullscreen'}</span></button>`);
      rows.push(`<button type="button" class="sangos-pm-item" data-ctx-act="snap-l" data-ctx-atom="${a}"><span class="sangos-pm-num">◧</span><span class="sangos-pm-name">Snap Left</span></button>`);
      rows.push(`<button type="button" class="sangos-pm-item" data-ctx-act="snap-r" data-ctx-atom="${a}"><span class="sangos-pm-num">◨</span><span class="sangos-pm-name">Snap Right</span></button>`);
      rows.push(`<div class="sangos-pm-sep"></div>`);
      rows.push(`<button type="button" class="sangos-pm-item is-danger" data-ctx-act="close" data-ctx-atom="${a}"><span class="sangos-pm-num">✕</span><span class="sangos-pm-name">Close ${label}</span></button>`);
    } else {
      rows.push(`<button type="button" class="sangos-pm-item" data-ctx-act="open" data-ctx-atom="${a}"><span class="sangos-pm-num">↗</span><span class="sangos-pm-name">Open ${label}</span></button>`);
      rows.push(`<button type="button" class="sangos-pm-item" data-ctx-act="split" data-ctx-atom="${a}"><span class="sangos-pm-num">⊞</span><span class="sangos-pm-name">Split Alongside</span></button>`);
      rows.push(`<button type="button" class="sangos-pm-item" data-ctx-act="snap-l" data-ctx-atom="${a}"><span class="sangos-pm-num">◧</span><span class="sangos-pm-name">Snap Left</span></button>`);
      rows.push(`<button type="button" class="sangos-pm-item" data-ctx-act="snap-r" data-ctx-atom="${a}"><span class="sangos-pm-num">◨</span><span class="sangos-pm-name">Snap Right</span></button>`);
    }
    dockCtxEl.innerHTML = `<div class="sangos-pm-head">${label}</div>${rows.join('')}`;
    dockCtxEl.hidden = false;
    // Position cleanly anchored to the clicked Dock icon
    if (anchorEl) {
      const r = anchorEl.getBoundingClientRect();
      const mw = 196;
      const mh = dockCtxEl.offsetHeight || 180;
      if (os.dockEdge === 'left') {
        const left = Math.min(window.innerWidth - mw - 12, r.right + 12);
        const top = Math.max(12, Math.min(window.innerHeight - mh - 12, r.top + r.height / 2 - mh / 2));
        dockCtxEl.style.left = `${Math.round(left)}px`;
        dockCtxEl.style.top = `${Math.round(top)}px`;
      } else {
        const left = Math.max(12, Math.min(window.innerWidth - mw - 12, r.left + r.width / 2 - mw / 2));
        const top = Math.max(12, r.top - mh - 12);
        dockCtxEl.style.left = `${Math.round(left)}px`;
        dockCtxEl.style.top = `${Math.round(top)}px`;
      }
    }
    openDock();
  }

  function setDockEdge(edge) {
    if (edge !== 'bottom' && edge !== 'left') return;
    if (os.dockEdge === edge) return;
    os.dockEdge = edge;
    resetDockSizes();
    dockSpring.baseOffsets = [];
    savePrefs();
    syncDockUI();
    showToast(edge === 'bottom' ? 'Dock moved to Bottom' : 'Dock moved to Left');
  }

  function mountDock() {
    dockZoneEl = document.createElement('div');
    dockZoneEl.id = 'sangos-dock-zone';
    dockZoneEl.setAttribute('data-edge', os.dockEdge);
    dockZoneEl.innerHTML = `
      <div class="sangos-dock-sensor" aria-hidden="true"></div>
      <div class="sangos-dock-hint" title="Hover for Sangoland Dock"></div>
      <div id="sangos-preset-menu" role="menu" aria-label="Workspace Presets" hidden></div>
      <div id="sangos-dock-cluster">
        <div id="sangos-dock" role="toolbar" aria-label="Sangoland Dock"></div>
      </div>
    `;
    document.body.appendChild(dockZoneEl);
    presetMenuEl = dockZoneEl.querySelector('#sangos-preset-menu');
    dockClusterEl = dockZoneEl.querySelector('#sangos-dock-cluster');
    dockEl = dockZoneEl.querySelector('#sangos-dock');

    dockCtxEl = document.createElement('div');
    dockCtxEl.id = 'sangos-dock-ctx';
    dockCtxEl.setAttribute('role', 'menu');
    dockCtxEl.setAttribute('aria-label', 'App Window Actions');
    dockCtxEl.hidden = true;
    document.body.appendChild(dockCtxEl);
    dockCtxEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ctx-act]');
      if (!btn) return;
      e.stopPropagation();
      const act = btn.dataset.ctxAct;
      const atom = btn.dataset.ctxAtom;
      closeDockCtxMenu();
      if (act === 'focus') focusAtom(atom);
      else if (act === 'open') openAtomFromDock(atom, false);
      else if (act === 'split') openAtomSplit(atom);
      else if (act === 'full') {
        if (!hasAtom(activeTree(), atom)) openAtomFromDock(atom, false);
        os.focusedAtom = atom;
        toggleFocusMode();
      } else if (act === 'snap-l') applySnapTemplate('halves', 0, atom);
      else if (act === 'snap-r') applySnapTemplate('halves', 1, atom);
      else if (act === 'close') closeAtom(atom);
      else if (act === 'couch-party') {
        if (typeof openCouchPartyPop === 'function') {
          openCouchPartyPop(document.getElementById('sangos-dock-pfp'));
        }
      } else if (act === 'couch-party-clear') {
        if (typeof clearCouchParty === 'function') clearCouchParty(false);
      }
    });

    const sensor = dockZoneEl.querySelector('.sangos-dock-sensor');
    const hint = dockZoneEl.querySelector('.sangos-dock-hint');

    [sensor, hint, dockClusterEl, presetMenuEl, dockCtxEl].forEach(el => {
      el.addEventListener('pointerenter', openDock);
      el.addEventListener('pointerleave', () => scheduleCloseDock(280));
    });
    hint.addEventListener('click', openDock);
    dockEl.addEventListener('pointerenter', captureDockBaselines);
    dockEl.addEventListener('pointermove', handleDockMagnify);
    dockEl.addEventListener('pointerleave', resetDockSizes);

    // Populate sleek right-click Preset & Dock Quick Menu
    const renderPresetMenu = () => {
      if (!presetMenuEl) return;
      const isEmpty = !activeTree();
      const rows = PRESET_DEFS.map(p => {
        const isAct = !isEmpty && os.activePreset === p.id;
        return `<button type="button" class="sangos-pm-item${isAct ? ' is-active' : ''}" data-pm-preset="${p.id}">
          <span class="sangos-pm-num">${p.id}</span>
          <span class="sangos-pm-name">${p.name}</span>
        </button>`;
      }).join('');
      presetMenuEl.innerHTML = `
        <div class="sangos-pm-head">Workspaces</div>
        ${rows}
        <div class="sangos-pm-sep"></div>
        <button type="button" class="sangos-pm-item${isEmpty ? ' is-active' : ''}" data-pm-preset="0">
          <span class="sangos-pm-num">○</span>
          <span class="sangos-pm-name">Bare Wallpaper</span>
        </button>
        <button type="button" class="sangos-pm-item" data-pm-act="edge">
          <span class="sangos-pm-num">⇄</span>
          <span class="sangos-pm-name">Move Dock to ${os.dockEdge === 'bottom' ? 'Left' : 'Bottom'}</span>
        </button>
        <button type="button" class="sangos-pm-item" data-pm-act="classic">
          <span class="sangos-pm-num">◧</span>
          <span class="sangos-pm-name">Classic Rail (Alt+O)</span>
        </button>
      `;
    };
    presetMenuEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      e.stopPropagation();
      closePresetMenu();
      if (btn.dataset.pmPreset !== undefined) {
        switchPreset(Number(btn.dataset.pmPreset), false);
      } else if (btn.dataset.pmAct === 'edge') {
        setDockEdge(os.dockEdge === 'bottom' ? 'left' : 'bottom');
      } else if (btn.dataset.pmAct === 'classic') {
        toggleEnabled();
      }
    });
    document.addEventListener('pointerdown', (e) => {
      if (presetMenuEl && !presetMenuEl.hidden && !presetMenuEl.contains(e.target) && !dockPresetBtn?.contains(e.target)) {
        closePresetMenu();
      }
      if (dockCtxEl && !dockCtxEl.hidden && !dockCtxEl.contains(e.target)) {
        closeDockCtxMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closePresetMenu();
        closeDockCtxMenu();
      }
    });

    // Right-clicking empty dock shell opens the quick preset/dock menu
    dockEl.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.sangos-dock-btn[data-dock-atom]')) return;
      e.preventDefault();
      renderPresetMenu();
      presetMenuEl.hidden = !presetMenuEl.hidden;
    });

    // Core 3 Daily Immersion Apps inside the Liquid-Glass Dock pill: Watch (Naruto), Dictionary, Cards
    const coreApps = DOCK_ATOMS.filter(a => !a.isUtility && !a.isOutsideLeft);
    const profileApp = DOCK_ATOMS.find(a => a.isOutsideLeft);
    const settingsApp = DOCK_ATOMS.find(a => a.atom === 'settings');
    const orderedCore = (() => {
      if (!Array.isArray(os.dockOrder) || !os.dockOrder.length) return coreApps;
      const byId = new Map(coreApps.map(a => [a.atom, a]));
      const out = [];
      for (const id of os.dockOrder) {
        if (byId.has(id)) {
          out.push(byId.get(id));
          byId.delete(id);
        }
      }
      for (const rest of byId.values()) out.push(rest);
      return out;
    })();

    const coreWrap = document.createElement('div');
    coreWrap.className = 'sangos-dock-core';
    dockEl.appendChild(coreWrap);

    let dockDragSuppressClick = false;
    const startDockIconReorder = (btn, startEv) => {
      const isLeft = os.dockEdge === 'left';
      const sx = startEv.clientX;
      const sy = startEv.clientY;
      const origOrderEls = Array.from(coreWrap.querySelectorAll(':scope > .sangos-dock-btn'));
      let reordering = false;
      let inDockCorridor = true;
      let floaterEl = null;
      let returnTimer = 0;
      let finished = false;

      const restoreOrigOrder = () => {
        origOrderEls.forEach(el => coreWrap.appendChild(el));
      };

      const positionFloater = (cx, cy, outOfDock) => {
        if (!floaterEl) return;
        const sc = outOfDock ? 1.06 : 1.16;
        floaterEl.style.transform = `translate3d(${Math.round(cx - 21)}px, ${Math.round(cy - 21)}px, 0) scale(${sc})`;
        floaterEl.classList.toggle('is-out-of-dock', outOfDock);
      };

      const onMove = (ev) => {
        if (finished) return;
        const dx = ev.clientX - sx;
        const dy = ev.clientY - sy;
        if (!reordering && Math.hypot(dx, dy) < 5) return;
        if (!reordering) {
          reordering = true;
          dockDragSuppressClick = true;
          btn.classList.add('is-reordering', 'is-drag-placeholder');
          dockEl.classList.add('is-reordering');
          openDock();
          resetDockSizes();

          // Spawn a real free-floating physical icon tile under the cursor (pullable anywhere!)
          floaterEl = document.createElement('div');
          floaterEl.className = 'sangos-dock-floater';
          const glyphSrc = btn.querySelector('.sangos-dock-glyph');
          const badgeSrc = btn.querySelector('.sangos-dock-badge');
          if (glyphSrc) floaterEl.innerHTML = `<span class="sangos-dock-glyph">${glyphSrc.innerHTML}</span>`;
          if (badgeSrc && !badgeSrc.hidden) {
            floaterEl.innerHTML += `<span class="sangos-dock-badge">${badgeSrc.textContent || ''}</span>`;
          }
          document.body.appendChild(floaterEl);
        }

        const dRect = dockEl.getBoundingClientRect();
        const hasDockRect = dRect.width > 0 && dRect.height > 0;
        const corridorPad = 52;
        inDockCorridor = !hasDockRect || (
          ev.clientX >= dRect.left - corridorPad &&
          ev.clientX <= dRect.right + corridorPad &&
          ev.clientY >= dRect.top - corridorPad &&
          ev.clientY <= dRect.bottom + corridorPad
        );

        positionFloater(ev.clientX, ev.clientY, !inDockCorridor);

        if (!inDockCorridor) {
          // Pulled out into no man's land -> home slot visibly opens back up for spring-return!
          restoreOrigOrder();
          return;
        }

        const pos = isLeft ? ev.clientY : ev.clientX;
        const siblings = Array.from(coreWrap.querySelectorAll(':scope > .sangos-dock-btn'));
        for (const sib of siblings) {
          if (sib === btn) continue;
          const r = sib.getBoundingClientRect();
          const mid = isLeft ? (r.top + r.height / 2) : (r.left + r.width / 2);
          const btnIdx = siblings.indexOf(btn);
          const sibIdx = siblings.indexOf(sib);
          if (btnIdx < sibIdx && pos > mid) {
            coreWrap.insertBefore(btn, sib.nextSibling);
            break;
          } else if (btnIdx > sibIdx && pos < mid) {
            coreWrap.insertBefore(btn, sib);
            break;
          }
        }
      };

      const finishFloater = (animateBack) => {
        clearTimeout(returnTimer);
        const f = floaterEl;
        floaterEl = null;
        if (!f) {
          btn.classList.remove('is-reordering', 'is-drag-placeholder');
          dockEl.classList.remove('is-reordering');
          return;
        }
        const tr = btn.getBoundingClientRect();
        const canAnimate = animateBack && tr.width > 0 && tr.height > 0;
        if (!canAnimate) {
          f.remove();
          btn.classList.remove('is-reordering', 'is-drag-placeholder');
          dockEl.classList.remove('is-reordering');
          return;
        }
        const tx = Math.round(tr.left + tr.width / 2 - 21);
        const ty = Math.round(tr.top + tr.height / 2 - 21);
        f.classList.add('is-returning');
        f.classList.remove('is-out-of-dock');
        f.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(1)`;
        const settle = () => {
          clearTimeout(returnTimer);
          f.remove();
          btn.classList.remove('is-reordering', 'is-drag-placeholder');
          dockEl.classList.remove('is-reordering');
          scheduleCloseDock(340);
        };
        f.addEventListener('transitionend', settle, { once: true });
        returnTimer = setTimeout(settle, 240);
      };

      const cleanup = (commit) => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('blur', onCancel);
        document.removeEventListener('visibilitychange', onVis);

        if (commit && reordering && inDockCorridor) {
          os.dockOrder = Array.from(coreWrap.querySelectorAll(':scope > .sangos-dock-btn'))
            .map(el => el.dataset.dockAtom)
            .filter(Boolean);
          savePrefs();
          captureDockBaselines();
          finishFloater(true);
          // Sync any open Empty (+) launcher tiles immediately to the new dock order!
          const openSetNow = new Set(collectAtoms(activeTree()));
          for (const lAtom of openSetNow) {
            if (isLauncherAtom(lAtom)) renderLauncherContent(lAtom, openSetNow);
          }
        } else if (reordering) {
          restoreOrigOrder();
          captureDockBaselines();
          finishFloater(commit); // smooth spring-return from no man's land on pointerup; instant remove on blur/cancel
        } else {
          btn.classList.remove('is-reordering', 'is-drag-placeholder');
          dockEl.classList.remove('is-reordering');
        }
        if (reordering) {
          setTimeout(() => { dockDragSuppressClick = false; }, 60);
        }
      };

      const onUp = () => cleanup(true);
      const onCancel = () => cleanup(false);
      const onVis = () => { if (document.hidden) cleanup(false); };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('blur', onCancel);
      document.addEventListener('visibilitychange', onVis);
    };

    const makeAtomDockBtn = (app, reorderable) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sangos-dock-btn';
      btn.dataset.dockAtom = app.atom;
      btn.innerHTML = `
        <span class="sangos-dock-glyph">${app.isAvatar ? `<span class="sangos-dock-avatar" id="sangos-dock-avatar">N</span>` : app.svg}</span>
        <span class="sangos-dock-badge" hidden></span>
        <span class="sangos-dock-dot" aria-hidden="true"></span>
        <span class="sangos-dock-tip">${app.title}</span>
      `;
      if (reorderable) {
        btn.addEventListener('pointerdown', (e) => {
          if (e.button === 0) startDockIconReorder(btn, e);
        });
      }
      btn.addEventListener('click', (e) => {
        if (dockDragSuppressClick) {
          e.preventDefault();
          return;
        }
        openAtomFromDock(app.atom, e.shiftKey);
      });
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDockCtxMenu(app.atom, btn);
      });
      return btn;
    };

    for (const app of orderedCore) {
      coreWrap.appendChild(makeAtomDockBtn(app, true));
    }

    // Circular user Profile PFP cleanly inside the Dock capsule (left on Bottom Dock / top on Left Dock, no square box!)
    if (profileApp) {
      const pfpBtn = document.createElement('button');
      pfpBtn.type = 'button';
      pfpBtn.id = 'sangos-dock-pfp';
      pfpBtn.className = 'sangos-dock-pfp-btn';
      pfpBtn.dataset.dockAtom = 'profile';
      pfpBtn.innerHTML = `
        <span class="sangos-dock-avatar" id="sangos-dock-avatar">N</span>
        <span class="sangos-dock-badge" hidden></span>
        <span class="sangos-dock-dot" aria-hidden="true"></span>
        <span class="sangos-dock-tip">${profileApp.title}</span>
      `;
      pfpBtn.addEventListener('click', (e) => {
        openAtomFromDock('profile', e.shiftKey);
      });
      pfpBtn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDockCtxMenu('profile', pfpBtn);
      });
      dockEl.insertBefore(pfpBtn, coreWrap);
      const divL = document.createElement('span');
      divL.className = 'sangos-dock-div';
      dockEl.insertBefore(divL, coreWrap);
    }

    const divR = document.createElement('span');
    divR.className = 'sangos-dock-div';
    dockEl.appendChild(divR);

    // Compact stacked pair inside the Dock capsule (Preset + Settings)!
    const sideStack = document.createElement('div');
    sideStack.id = 'sangos-dock-side';

    dockPresetBtn = document.createElement('button');
    dockPresetBtn.type = 'button';
    dockPresetBtn.className = 'sangos-side-box';
    dockPresetBtn.id = 'sangos-dock-presets';
    dockPresetBtn.innerHTML = `
      <span class="sangos-preset-num" aria-hidden="true">0</span>
      <span class="sangos-dock-tip">Presets · Click to cycle · Right-click menu</span>
    `;
    dockPresetBtn.addEventListener('click', () => {
      closePresetMenu();
      cyclePreset();
    });
    dockPresetBtn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      renderPresetMenu();
      presetMenuEl.hidden = !presetMenuEl.hidden;
    });
    sideStack.appendChild(dockPresetBtn);

    if (settingsApp) {
      const setBtn = document.createElement('button');
      setBtn.type = 'button';
      setBtn.className = 'sangos-side-box';
      setBtn.id = 'sangos-dock-settings';
      setBtn.dataset.dockAtom = 'settings';
      setBtn.innerHTML = `
        ${settingsApp.svg}
        <span class="sangos-dock-tip">${settingsApp.title}</span>
      `;
      setBtn.addEventListener('click', (e) => {
        openAtomFromDock('settings', e.shiftKey);
      });
      setBtn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openDockCtxMenu('settings', setBtn);
      });
      sideStack.appendChild(setBtn);
    }

    dockEl.appendChild(sideStack);
  }

  function syncSettingsWorkspaceControls() {
    const bBot = document.getElementById('s-sangos-edge-bottom');
    const bLeft = document.getElementById('s-sangos-edge-left');
    if (bBot) bBot.classList.toggle('on', os.dockEdge === 'bottom');
    if (bLeft) bLeft.classList.toggle('on', os.dockEdge === 'left');
    const modeBtn = document.getElementById('s-sangos-mode-btn');
    if (modeBtn) {
      modeBtn.textContent = isOn() ? 'Switch to Classic Rail' : 'Enter Sangoland';
    }
  }

  function syncDockUI() {
    if (!dockZoneEl || !dockEl) return;
    dockZoneEl.setAttribute('data-edge', os.dockEdge);
    dockZoneEl.classList.toggle('dock-pinned', os.dockPinned);

    const tree = activeTree();
    const openSet = new Set(collectAtoms(tree));

    if (dockPresetBtn) {
      const numEl = dockPresetBtn.querySelector('.sangos-preset-num');
      const tip = dockPresetBtn.querySelector('.sangos-dock-tip');
      const nextText = tree ? String(os.activePreset) : '0';
      if (numEl) {
        if (numEl.textContent !== nextText) {
          numEl.textContent = nextText;
          numEl.classList.remove('is-pop');
          void numEl.offsetWidth;
          numEl.classList.add('is-pop');
        }
        numEl.classList.toggle('is-bare', !tree);
      }
      if (tip) {
        const def = PRESET_DEFS.find(p => p.id === os.activePreset);
        tip.textContent = tree
          ? `Preset ${os.activePreset} · ${def ? def.name.split('·')[0].trim() : ''} (Click next · Right-click list)`
          : 'Bare Wallpaper · Click for Preset 1 (Right-click list)';
      }
    }

    for (const app of DOCK_ATOMS) {
      const btn = dockClusterEl?.querySelector(`[data-dock-atom="${app.atom}"]`);
      if (!btn) continue;
      btn.classList.toggle('is-open', openSet.has(app.atom));
      btn.classList.toggle('is-focused', app.atom === os.focusedAtom);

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
        const dstAv = btn.querySelector('#sangos-dock-avatar');
        if (dstAv) applyAvatarToEl(dstAv);
      }
    }

    const setDockBtn = document.getElementById('sangos-dock-settings');
    if (setDockBtn) {
      setDockBtn.classList.toggle('is-open', !!os.settingsFloatOpen);
      setDockBtn.classList.toggle('is-focused', !!os.settingsFloatOpen);
    }
    if (typeof syncCouchPartyUI === 'function') syncCouchPartyUI();

    // Sync unified Cards Studio queue count pill
    const srsCnt = document.getElementById('sangos-srs-q-cnt');
    const csBadge = document.getElementById('cs-nav-badge');
    if (srsCnt && csBadge) {
      const txt = (csBadge.textContent || '').trim();
      const vis = !csBadge.hidden && txt !== '' && txt !== '0';
      srsCnt.hidden = !vis;
      if (vis) srsCnt.textContent = txt;
    }

    // Sync Waterfall tear-off button state in player bars
    const wfIsOpen = openSet.has('waterfall');
    ['lc-wf-tear', 'yc-wf-tear'].forEach(id => {
      const b = document.getElementById(id);
      if (!b) return;
      b.classList.toggle('on', wfIsOpen);
      b.setAttribute('aria-pressed', wfIsOpen ? 'true' : 'false');
    });

    // Sync Sangoland Home Screen persistent top-right orbs (Engine/Forge · Notifications · Switch Profile)
    document.body.classList.toggle('sangos-bare', isOn() && !tree);
    if (homeOrbsEl) {
      const notifSrc = document.getElementById('prof-notif-unread-pip');
      const notifDst = document.getElementById('sangos-home-notif-pip');
      if (notifSrc && notifDst) notifDst.hidden = !!notifSrc.hidden;
      const engBtn = document.getElementById('sangos-home-engine-btn');
      if (engBtn) engBtn.classList.toggle('is-open', openSet.has('seed'));
    }

    const apSrc = document.getElementById('nav-autopilot-btn');
    if (apSrc && dockAutopilotBtn) {
      dockAutopilotBtn.classList.toggle('is-on', apSrc.getAttribute('aria-pressed') === 'true');
    }
    if (dockFocusBtn) dockFocusBtn.classList.toggle('is-on', os.focusMode);
    if (isOn()) {
      const stageFocused = os.focusMode && os.focusedAtom === 'stage';
      ['lc-theatre', 'yc-theatre'].forEach(id => {
        const b = document.getElementById(id);
        if (!b) return;
        b.classList.toggle('on', stageFocused);
        b.setAttribute('aria-pressed', stageFocused ? 'true' : 'false');
        b.title = stageFocused ? 'Exit Focus Cinema (T / Alt+F)' : 'Focus Cinema Stage (T / Alt+F)';
      });
    }
    syncSettingsWorkspaceControls();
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
      btn.title = 'Enter Sangoland Atomic Workspace (Alt+O)';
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

      if (!hasAtom(activeTree(), 'books')) {
        openAtomSplit('books');
      } else {
        os.focusMode = false;
      }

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
    os.focusMode = !os.focusMode;
    applyLayout();
    showToast(os.focusMode ? 'Shizumu · Focus Mode' : 'Ukabu · BSP Layout Restored');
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
      const targetTab = atomToUnderlyingTab(os.focusedAtom || 'catalog');
      applyLayout();
      if (typeof setTab === 'function') setTab(targetTab);
      showToast('Classic Rail Mode (Alt+O for Sangoland)');
    } else {
      const atoms = collectAtoms(activeTree());
      for (const a of atoms) {
        if (a !== 'stage' && a !== 'waterfall') activateAtomData(a);
      }
      applyLayout();
      showToast(`Sangoland Active · Preset ${os.activePreset}`);
    }
  }

  function mountShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (!isDesktop()) return;
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const k = (e.key || '').toLowerCase();

      if (!e.shiftKey && k === 'o') {
        e.preventDefault();
        toggleEnabled();
        return;
      }
      if (!isOn()) return;

      if (!e.shiftKey && k === 'f') {
        e.preventDefault();
        toggleFocusMode();
      } else if (e.shiftKey && k === 'q') {
        e.preventDefault();
        closeAtom(os.focusedAtom);
      } else if (!e.shiftKey && (k === 'h' || k === 'arrowleft')) {
        e.preventDefault();
        focusDirection('left');
      } else if (!e.shiftKey && (k === 'l' || k === 'arrowright')) {
        e.preventDefault();
        focusDirection('right');
      } else if (!e.shiftKey && (k === 'k' || k === 'arrowup')) {
        e.preventDefault();
        focusDirection('up');
      } else if (!e.shiftKey && (k === 'j' || k === 'arrowdown')) {
        e.preventDefault();
        focusDirection('down');
      } else if (!e.shiftKey && (k === '1' || k === '2' || k === '3' || k === '4')) {
        // Only intercept Alt+1..4 for Sangoland presets when not inside an input
        const tag = (document.activeElement && document.activeElement.tagName) || '';
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          e.preventDefault();
          switchPreset(Number(k), false);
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

    mountAtomHostContainers();

    resizeLayerEl = document.createElement('div');
    resizeLayerEl.id = 'sangos-resize-layer';
    resizeLayerEl.hidden = true;
    document.body.appendChild(resizeLayerEl);

    seamsLayerEl = document.createElement('div');
    seamsLayerEl.id = 'sangos-seams-layer';
    document.body.appendChild(seamsLayerEl);

    chromeLayerEl = document.createElement('div');
    chromeLayerEl.id = 'sangos-chrome-layer';
    document.body.appendChild(chromeLayerEl);

    snapGhostEl = document.createElement('div');
    snapGhostEl.id = 'sangos-snap-ghost';
    document.body.appendChild(snapGhostEl);

    dragChipEl = document.createElement('div');
    dragChipEl.id = 'sangos-drag-chip';
    document.body.appendChild(dragChipEl);

    emptyDesktopEl = document.createElement('div');
    emptyDesktopEl.id = 'sangos-empty-desktop';
    const homeCardsHtml = DOCK_ATOMS.map(app => {
      const iconHtml = app.isAvatar ? getAtomIconHtml('profile') : app.svg;
      return `
        <button type="button" class="sangos-launch-card" data-home-atom="${app.atom}" title="Open ${ATOM_META[app.atom]?.label || app.atom}">
          ${iconHtml}
          <span>${ATOM_META[app.atom]?.label || app.atom}</span>
        </button>
      `;
    }).join('');
    const homePresetsHtml = PRESET_DEFS.map(p => `
      <button type="button" class="sangos-launcher-preset-chip" data-home-preset="${p.id}">
        ${p.id} · ${p.name.split('·')[0].trim()}
      </button>
    `).join('');
    emptyDesktopEl.innerHTML = `
      <div class="sangos-launcher-inner sangos-home-jump">
        <div class="sangos-launcher-head">
          <span class="sangos-launcher-kicker">Sangoland</span>
          <div class="sangos-launcher-title">Jump in</div>
        </div>
        <div class="sangos-launcher-grid">${homeCardsHtml}</div>
        <div class="sangos-launcher-presets">${homePresetsHtml}</div>
      </div>
    `;
    emptyDesktopEl.addEventListener('click', (e) => {
      const atomBtn = e.target.closest('[data-home-atom]');
      if (atomBtn) {
        e.stopPropagation();
        openAtomSplit(atomBtn.dataset.homeAtom);
        return;
      }
      const presetBtn = e.target.closest('[data-home-preset]');
      if (presetBtn) {
        e.stopPropagation();
        switchPreset(Number(presetBtn.dataset.homePreset), false);
      }
    });
    document.body.appendChild(emptyDesktopEl);

    // Persistent top-right liquid-glass orbs on the Sangoland home screen (Engine/Forge · Notifications · Switch Profile)
    homeOrbsEl = document.createElement('div');
    homeOrbsEl.id = 'sangos-home-orbs';
    homeOrbsEl.setAttribute('aria-label', 'Sangoland quick actions');
    homeOrbsEl.innerHTML = `
      <button type="button" class="prof-hero-orb sangos-home-orb" id="sangos-home-engine-btn" title="Engine / Forge" aria-label="Engine / Forge">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
      </button>
      <button type="button" class="prof-hero-orb prof-notif-orb sangos-home-orb" id="sangos-home-notif-btn" title="Notifications" aria-label="Notifications">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
        <span class="prof-dm-pip prof-orb-pip" id="sangos-home-notif-pip" hidden></span>
      </button>
      <button type="button" class="prof-hero-orb sangos-home-orb" id="sangos-home-switch-btn" title="Switch Profile" aria-label="Switch Profile">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 11h-6"/><path d="m19 8 3 3-3 3"/><path d="M16 17h6"/><path d="m19 20-3-3 3-3"/></svg>
      </button>
    `;
    homeOrbsEl.addEventListener('click', (e) => {
      const engBtn = e.target.closest('#sangos-home-engine-btn');
      if (engBtn) {
        e.stopPropagation();
        if (typeof engineUnlocked !== 'undefined' && !engineUnlocked && typeof openEnginePinStage === 'function') {
          openEnginePinStage(() => openAtomSplit('seed'));
        } else {
          openAtomSplit('seed');
        }
        return;
      }
      const notifBtn = e.target.closest('#sangos-home-notif-btn');
      if (notifBtn) {
        e.stopPropagation();
        if (typeof profFold !== 'undefined') profFold = 'notifs';
        openAtomSplit('profile');
        if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
        return;
      }
      const switchBtn = e.target.closest('#sangos-home-switch-btn');
      if (switchBtn) {
        e.stopPropagation();
        if (typeof openAccountsModal === 'function') openAccountsModal(false);
      }
    });
    document.body.appendChild(homeOrbsEl);

    toastEl = document.createElement('div');
    toastEl.id = 'sangos-toast';
    toastEl.setAttribute('role', 'status');
    document.body.appendChild(toastEl);

    // Wire Stage player CC & Theatre buttons in Sangoland so they act natively on Stage atom
    const syncStageSubsOff = () => {
      if (!isOn() || !stageAtomEl) return;
      const k = detectActiveMediaKind();
      const srcView = document.getElementById(k === 'yt' ? 'v-yt-play' : 'v-subs');
      stageAtomEl.classList.toggle('subs-off', !!(srcView && srcView.classList.contains('subs-off')));
    };
    ['v-subs', 'v-yt-play'].forEach(vid => {
      const el = document.getElementById(vid);
      if (el && typeof MutationObserver !== 'undefined') {
        new MutationObserver(syncStageSubsOff).observe(el, { attributes: true, attributeFilter: ['class'] });
      }
    });
    ['lc-cc', 'yc-cc'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('click', () => {
        if (isOn()) queueMicrotask(syncStageSubsOff);
      });
    });
    ['lc-theatre', 'yc-theatre'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('click', (e) => {
        if (!isOn()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        os.focusedAtom = 'stage';
        toggleFocusMode();
      }, true);
    });
    // Grabby Waterfall tear-off handle inside BOTH local & YouTube video player bars!
    // Click = toggle Waterfall cleanly beside Watch; Drag = tear off onto ANY edge (left/right/top/bottom)!
    ['lc-wf-tear', 'yc-wf-tear'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      let suppressClick = false;
      btn.addEventListener('pointerdown', (e) => {
        if (!isOn() || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const sx = e.clientX;
        const sy = e.clientY;
        let toreOff = false;
        const onMove = (mv) => {
          if (toreOff) return;
          if (Math.hypot(mv.clientX - sx, mv.clientY - sy) >= 5) {
            toreOff = true;
            suppressClick = true;
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            startSmartSnapDrag('waterfall', mv, null, null);
          }
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (toreOff) setTimeout(() => { suppressClick = false; }, 60);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
      btn.addEventListener('click', (e) => {
        if (!isOn()) return;
        e.preventDefault();
        e.stopPropagation();
        if (suppressClick) return;
        if (hasAtom(activeTree(), 'waterfall')) {
          minimizeAtom('waterfall');
          showToast('Subtitle Waterfall tucked away');
        } else {
          openAtomSplit('waterfall', 'stage');
          showToast('Subtitle Waterfall opened · Drag to any edge');
        }
      });
    });

    // Wire Settings -> Sangoland Workspace & Engine controls
    const edgeBotBtn = document.getElementById('s-sangos-edge-bottom');
    const edgeLeftBtn = document.getElementById('s-sangos-edge-left');
    if (edgeBotBtn) edgeBotBtn.addEventListener('click', () => setDockEdge('bottom'));
    if (edgeLeftBtn) edgeLeftBtn.addEventListener('click', () => setDockEdge('left'));
    const modeBtn = document.getElementById('s-sangos-mode-btn');
    if (modeBtn) modeBtn.addEventListener('click', () => toggleEnabled());
    const openEngBtn = document.getElementById('s-open-engine-btn');
    if (openEngBtn) {
      openEngBtn.addEventListener('click', () => {
        if (isOn()) {
          openAtomSplit('seed');
        } else if (typeof setTab === 'function') {
          setTab('seed');
        }
      });
    }

    const lcEpsBtn = document.getElementById('lc-eps');
    if (lcEpsBtn) {
      lcEpsBtn.addEventListener('click', (e) => {
        if (!isOn()) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (typeof closeSubEpPop === 'function') closeSubEpPop();
        os.watchBrowseKind = 'anime';
        os.watchViewMode = 'browse';
        applyLayout();
      }, true);
    }

    mountDock();
    mountSnapBar();
    mountTokenRightClickPipe();
    mountShortcuts();

    applyLayout();
    if (isOn() && typeof state !== 'undefined' && state?.active_account) {
      for (const a of collectAtoms(activeTree())) {
        if (a !== 'waterfall' && !isVoidAtom(a)) activateAtomData(a);
      }
    }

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
    let tries = 0;
    const bgPoller = setInterval(() => {
      syncWallpaper();
      const spec = getActiveAvatarSpec();
      if (spec.key !== os.lastAvatarKey) syncDockUI();
      if ((os.lastBgUrl && spec.hasImg) || ++tries > 24) clearInterval(bgPoller);
    }, 300);

    window.addEventListener('resize', () => applyLayout());
  }

  window.SangOS = {
    isOn,
    syncAccountPrefs: () => {
      const key = storageKey();
      if (key !== loadedStorageKey) {
        loadPrefs();
        applyLayout();
      }
    },
    isTabVisible: (tab) => {
      if (!isOn()) return false;
      const open = new Set(collectAtoms(activeTree()));
      if (tab === 'subs') return open.has('stage') && os.watchViewMode === 'playing' && detectActiveMediaKind() === 'local';
      if (tab === 'yt-play') return open.has('stage') && os.watchViewMode === 'playing' && detectActiveMediaKind() === 'yt';
      if (tab === 'anime') return open.has('stage') && os.watchViewMode !== 'playing' && os.watchBrowseKind !== 'yt';
      if (tab === 'yt') return open.has('stage') && os.watchViewMode !== 'playing' && os.watchBrowseKind === 'yt';
      if (tab === 'anki') return open.has('cards') && os.cardsMode === 'anki';
      if (tab === 'cards') return open.has('cards') && os.cardsMode !== 'anki';
      return open.has(tab);
    },
    onTabActivated,
    shouldPreservePlayback,
    applySnapTemplate,
    openAtomSplit,
    openTileSplit: openAtomSplit,
    dropAtomOnTarget,
    closeAtom,
    switchPreset,
    cyclePreset,
    setCardsMode,
    setDockEdge,
    focusAtom,
    focusDirection,
    toggleFocusMode,
    toggleDockEdge,
    toggleEnabled,
    openDock,
    syncWallpaper,
    applyLayout,
    getState: () => ({
      enabled: os.enabled,
      active: isOn(),
      dockEdge: os.dockEdge,
      focusMode: os.focusMode,
      activePreset: os.activePreset,
      watchViewMode: os.watchViewMode,
      cardsMode: os.cardsMode,
      atoms: collectAtoms(activeTree()),
      tree: serializeTree(activeTree()),
      focusedAtom: os.focusedAtom,
      mediaKind: detectActiveMediaKind(),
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
