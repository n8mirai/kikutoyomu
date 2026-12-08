/* ================= BOOKS APP (MINIMALIST AOZORA SHELF) ================= */
/* ============================================================================
   DICTIONARY STUDIO (#v-books) — Modeled 1:1 after Card Creator (#v-cards)
   Unified truth store, JMdict + recursive 国語辞典 + real anime examples,
   DM word sharing & 1-click Anki card creation!
   ============================================================================ */
let dsQuery = '';
let dsFilter = 'learning'; // 'all' | 'learning' (unified Calibrate + Mono + Priority + Learn!) | 'priority' | 'known' | 'recent'
let dsResults = [];
let dsLearnSkipped = new Set();
let dsSelectedWord = '';
let dsSelectedReading = '';
let dsEnRevealed = false;
let dsDetail = null;
let dsExamples = [];
let dsExamplesLoading = false;
let dsPickedExIdx = -1;
let dsHistoryTrail = [];
let dsSearchTimer = null;
let dsSearchSeq = 0;
let dsDetailSeq = 0;
let dsExSeq = 0;
let dsLastCreatedCardId = '';
let dsRecentWords = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem('sango_dict_recent_v1') || '[]');
    return Array.isArray(raw) ? raw.slice(0, 40) : [];
  } catch { return []; }
})();
let dsInited = false;

function syncDictSearchInputs(val) {
  dsQuery = val;
  const a = $('#ds-search-inp');
  const b = $('#ds-port-search-inp');
  if (a && a.value !== val) a.value = val;
  if (b && b.value !== val) b.value = val;
  if ($('#ds-search-clr')) $('#ds-search-clr').hidden = !val;
  if ($('#ds-port-search-clr')) $('#ds-port-search-clr').hidden = !val;
}

function syncDictStudioBg() {
  const pane = $('#v-books');
  if (!pane) return;
  const active = state.active_account || (state.accounts || [])[0];
  const bg = (active && active.background_url) ? active.background_url : (typeof CR_DEFAULT_BG !== 'undefined' ? CR_DEFAULT_BG : '');
  pane.style.setProperty('--cs-bg-img', bg ? `url("${bg}")` : 'none');
}

function recordDictRecent(entry) {
  if (!entry || !entry.word) return;
  const item = {
    word: entry.word,
    canonical_word: entry.canonical_word || entry.word,
    reading: entry.reading || '',
    gloss: entry.senses?.[0]?.defs?.slice(0, 3).join('; ') || '',
    jlpt: entry.jlpt || [],
    dict_stars: entry.dict_stars || 0,
  };
  dsRecentWords = [item, ...dsRecentWords.filter(x => x.word !== item.word)].slice(0, 40);
  try { localStorage.setItem('sango_dict_recent_v1', JSON.stringify(dsRecentWords)); } catch {}
}

function dsResolveStatus(word, serverStatus = '') {
  const w = String(word || '').trim();
  if (!w) return 'unknown';
  const canon = vocabAliasMap.get(w) || w;
  if (vocab.known.has(canon) || vocab.known.has(w)) return 'known';
  if (vocab.learning.has(canon) || vocab.learning.has(w)) return 'learning';
  if (vocab.priority.has(canon) || vocab.priority.has(w)) return 'priority';
  if (vocab.ignored.has(canon) || vocab.ignored.has(w)) return 'ignore';
  if (serverStatus) return serverStatus;
  return 'unknown';
}

function dsRenderStarsHtml(starsVal) {
  const s = Math.max(0, Math.min(5, Number(starsVal || 0)));
  const full = Math.floor(s);
  const half = (s - full) >= 0.45 ? 1 : 0;
  let html = '<span style="display:inline-flex;align-items:center;gap:1px;font-size:12px;letter-spacing:.5px">';
  for (let i = 0; i < 5; i++) {
    if (i < full) html += '<span style="color:#FBBF24">★</span>';
    else if (i === full && half) html += '<span style="color:#C084FC">★</span>';
    else html += '<span style="color:rgba(255,255,255,.22)">★</span>';
  }
  html += '</span>';
  return html;
}

function renderDictStudioRail() {
  const listEl = $('#ds-rail-list');
  if (!listEl) return;
  const items = dsFilter === 'recent' && !dsQuery.trim()
    ? dsRecentWords.map(r => ({
        word: r.word,
        canonical_word: r.canonical_word || r.word,
        reading: r.reading || '',
        senses: r.gloss ? [{ defs: [r.gloss] }] : [],
        jlpt: r.jlpt || [],
        status: dsResolveStatus(r.canonical_word || r.word),
      }))
    : dsResults;

  if (!items.length) {
    const emptyMsg = dsQuery.trim()
      ? `No entries found for “${esc(dsQuery.trim())}”.`
      : (dsFilter === 'recent'
        ? 'No recent lookups yet — search any word above.'
        : (dsFilter === 'all'
          ? 'Type kanji, hiragana, romaji, or English — or tap Learn / Priority / Known to browse your words.'
          : `No ${esc(dsFilter)} words yet.`));
    listEl.innerHTML = `<div style="padding:22px 12px;text-align:center;font-size:12px;color:rgba(255,255,255,.58);line-height:1.5">${emptyMsg}</div>`;
    return;
  }

  listEl.innerHTML = items.map(it => {
    const canon = it.canonical_word || it.word;
    const st = dsResolveStatus(canon, it.status || '');
    const on = it.word === dsSelectedWord && (!dsSelectedReading || !it.reading || it.reading === dsSelectedReading);
    const isMono = !!it.is_mono_word;
    const gloss = it.senses?.[0]?.defs?.slice(0, 3).join('; ') || '';
    const jlpt = it.jlpt?.[0] ? `<span class="mcard-pill" style="padding:1px 6px;font-size:9.5px">${esc(it.jlpt[0])}</span>` : '';
    const monoTag = isMono ? `<span class="ds-mono-badge" title="Core 国語辞典 defining word${it.mono_def_hits ? ` · unlocks ${it.mono_def_hits} defs` : ''}">国語</span>` : '';
    const showQuickKnown = dsFilter === 'learning' && !dsQuery.trim() && st !== 'known';
    return `
      <div class="ds-rail-item${on ? ' on' : ''}${isMono ? ' is-mono' : ''}" data-ds-pick="${esc(it.word)}" data-ds-read="${esc(it.reading || '')}" role="button" tabindex="0">
        <div class="ds-rail-row1">
          <span class="ds-st-dot ${esc(st)}" data-ds-dot="${esc(canon)}" title="${esc(st)}"></span>
          <span class="ds-rail-w">${esc(it.word)}</span>
          ${it.reading && it.reading !== it.word ? `<span class="ds-rail-r">${esc(it.reading)}</span>` : ''}
          ${monoTag}
          ${jlpt}
        </div>
        <div class="ds-rail-row2">
          <div class="ds-rail-gloss">${esc(gloss)}</div>
          <div class="ds-rail-acts">
            ${showQuickKnown ? `<button type="button" class="cs-ic-btn kn" data-ds-rail-known="${esc(canon)}" title="Mark Known" aria-label="Mark Known" style="font-size:12px;font-weight:800">✓</button>` : ''}
            <button type="button" class="cs-ic-btn" data-ds-rail-dm="${esc(canon)}" title="Send word in DMs" aria-label="Send word">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            </button>
            <button type="button" class="cs-ic-btn" data-ds-rail-card="${esc(it.word)}" data-ds-rail-read="${esc(it.reading || '')}" title="Create Anki Card" aria-label="Create Card" style="font-size:14px;font-weight:800">+</button>
          </div>
        </div>
      </div>`;
  }).join('');
}

// ============================================================================
// UNIFIED SANGO TOKEN & RUBY RENDERER (Single Source of Truth!)
// Renders native <ruby>/<rt> with BASE-ONLY ::before highlight pills, dynamic
// furigana clearance, truth-store known hiding, annotation hiding, AND full
// .tok context attributes so Shift+Hover / Tap #dict-pop works EVERYWHERE!
// ============================================================================
function renderSangoTokensHtml(tokens, opts = {}) {
  const {
    targetWords = [],
    clickableJump = true,
    hideKnownFuri = true,
    alwaysFuriTarget = true,
    sentence = '',
    animeId = '',
    title = '',
  } = opts;
  const targetSet = new Set(targetWords.filter(Boolean));
  const fullSent = sentence || (tokens || []).map(t => t.surface || '').join('');
  let charOff = 0;
  return (tokens || []).map(tk => {
    const surf = tk.surface || '';
    const myOff = charOff;
    charOff += surf.length;
    const lem = tk.lemma || surf;
    const read = tk.reading || '';
    const pos = tk.pos || '';
    const subPos = tk.sub_pos || '';
    const isAnnot = !!tk.annotation;
    const isPunct = pos === '記号' || !/[\u3040-\u30FF\u4E00-\u9FFF々]/.test(surf);
    const isIgn = !!tk.ignore || isAnnot || isPunct;
    const isTgt = !isIgn && (targetSet.has(lem) || targetSet.has(surf));
    const st = dsResolveStatus(lem, tk.status || '');
    const hasKanji = /[\u4E00-\u9FFF々]/.test(surf);
    const showFuri = hasKanji && read && read !== surf && !isAnnot && (
      (isTgt && alwaysFuriTarget)
      || (!isIgn && (!hideKnownFuri || st !== 'known'))
    );
    const inner = showFuri ? `<ruby>${esc(surf)}<rt>${esc(read)}</rt></ruby>` : esc(surf);
    if (isPunct || isAnnot) {
      return `<span class="sango-tok ign">${inner}</span>`;
    }
    const ctxAttrs = ` data-word="${esc(lem)}" data-surf="${esc(surf)}" data-pos="${esc(pos)}" data-subpos="${esc(subPos)}" data-read="${esc(read)}" data-off="${myOff}" data-autoign="${tk.ignore ? '1' : '0'}" data-sent="${esc(fullSent)}"${animeId ? ` data-anime="${esc(animeId)}"` : ''}${title ? ` data-title="${esc(title)}"` : ''}`;
    if (isTgt) {
      return `<span class="tok sango-tok hl-target has-pill"${ctxAttrs}>${inner}</span>`;
    }
    if (isIgn) {
      return `<span class="tok sango-tok ign"${ctxAttrs}>${inner}</span>`;
    }
    const jumpAttr = clickableJump
      ? ` data-ds-jump="${esc(lem)}" data-ds-jump-read="${esc(read)}" title="Shift+Hover to preview · Click to open ${esc(lem)}"`
      : '';
    return `<span class="tok sango-tok${clickableJump ? ' clickable' : ''} st-${esc(st)}"${ctxAttrs}${jumpAttr}>${inner}</span>`;
  }).join('');
}

// Unified Shift+Hover (PC) & Tap (Mobile) #dict-pop binder for ANY container using renderSangoTokensHtml!
function bindUnifiedTokLookup(containerEl) {
  if (!containerEl || containerEl._sangoTokBound) return;
  containerEl._sangoTokBound = true;
  containerEl.addEventListener('mouseover', e => {
    const tok = e.target.closest('.tok[data-word]');
    if (!tok) return;
    hoveredTokEl = tok;
    if (e.shiftKey || shiftHeld) openDictPop(tok, e);
  });
  containerEl.addEventListener('mouseout', e => {
    const tok = e.target.closest('.tok[data-word]');
    if (!tok) return;
    if (hoveredTokEl === tok) hoveredTokEl = null;
    if (popOpen && !isMobileMode()) scheduleCloseDictPop();
  });
}

// ============================================================================
// EPHEMERAL SINGULARITY-FOUNTAIN LIQUID GLASS VIDEO CLIP EMBED (#clip-pop)
// Fountains upward/outward from the clicked Play orb like an inverted gravity well,
// preloads complete MP4 Blob into RAM for locked 0ms A/V sync, shows middle-left/right
// orbs on hover only, and drains right back into the Play orb when playback ends!
// ============================================================================
let clipPopOpen = false;
let clipPopData = null;
let clipAnchorEl = null;
let clipAnchorOffset = null; // { dx, dy, popW, popH } locked relative to anchorEl on scroll!
let clipLoadingBtn = null;
let clipCloseTimer = 0;
let clipEndTimer = 0;
let clipVeilTimer = 0;
let clipPlaySeq = 0;
let clipFetchAbort = null;
const clipBlobCache = new Map(); // url -> objectURL (LRU max 16)

function clearClipLoadingBtn() {
  if (clipLoadingBtn) {
    clipLoadingBtn.classList.remove('is-clip-loading');
    clipLoadingBtn = null;
  }
}

function cacheClipBlobUrl(key, blobUrl) {
  if (clipBlobCache.has(key)) {
    const old = clipBlobCache.get(key);
    if (old !== blobUrl) { try { URL.revokeObjectURL(old); } catch {} }
    clipBlobCache.delete(key);
  }
  clipBlobCache.set(key, blobUrl);
  while (clipBlobCache.size > 16) {
    const firstKey = clipBlobCache.keys().next().value;
    const oldUrl = clipBlobCache.get(firstKey);
    clipBlobCache.delete(firstKey);
    try { URL.revokeObjectURL(oldUrl); } catch {}
  }
}

function triggerClipFountainVeil(mode, left, top, popW, popH, anchorEl) {
  const svg = $('#clip-fountain-veil');
  const fillP = $('#clip-fountain-fill');
  const edgeP = $('#clip-fountain-edge');
  const grad = $('#clip-fountain-grad');
  if (!svg || !fillP || !edgeP) return;
  clearTimeout(clipVeilTimer);
  svg.classList.remove('bloom', 'drain');
  if (!anchorEl || !anchorEl.isConnected) return;
  const r = anchorEl.getBoundingClientRect();
  if (!r.width && !r.height) return;
  const ax = r.left + r.width / 2;
  const ay = r.top + r.height / 2;
  const cy = top + popH / 2;
  const above = cy < ay; // true => fountains UP from button; false => cascades DOWN
  const edgeY = above ? (top + popH * 0.84) : (top + popH * 0.16);
  const lx = left + popW * 0.08;
  const rx = left + popW * 0.92;
  // Hyperbolic trumpet funnel: stays narrow near the button singularity, then flares smoothly wide!
  const midY = ay + (edgeY - ay) * 0.56;
  const neck = 5;
  const dFill = [
    `M ${(ax - neck).toFixed(1)} ${ay.toFixed(1)}`,
    `C ${(ax - neck).toFixed(1)} ${midY.toFixed(1)}, ${(lx + (ax - lx) * 0.16).toFixed(1)} ${edgeY.toFixed(1)}, ${lx.toFixed(1)} ${edgeY.toFixed(1)}`,
    `L ${rx.toFixed(1)} ${edgeY.toFixed(1)}`,
    `C ${(rx - (rx - ax) * 0.16).toFixed(1)} ${edgeY.toFixed(1)}, ${(ax + neck).toFixed(1)} ${midY.toFixed(1)}, ${(ax + neck).toFixed(1)} ${ay.toFixed(1)}`,
    'Z'
  ].join(' ');
  const dEdge = [
    `M ${(ax - neck).toFixed(1)} ${ay.toFixed(1)}`,
    `C ${(ax - neck).toFixed(1)} ${midY.toFixed(1)}, ${(lx + (ax - lx) * 0.16).toFixed(1)} ${edgeY.toFixed(1)}, ${lx.toFixed(1)} ${edgeY.toFixed(1)}`,
    `M ${(ax - neck * 0.45).toFixed(1)} ${ay.toFixed(1)}`,
    `C ${(ax - neck * 0.45).toFixed(1)} ${midY.toFixed(1)}, ${(lx + (ax - lx) * 0.56).toFixed(1)} ${edgeY.toFixed(1)}, ${(lx + (rx - lx) * 0.28).toFixed(1)} ${edgeY.toFixed(1)}`,
    `M ${(ax + neck * 0.45).toFixed(1)} ${ay.toFixed(1)}`,
    `C ${(ax + neck * 0.45).toFixed(1)} ${midY.toFixed(1)}, ${(rx - (rx - ax) * 0.56).toFixed(1)} ${edgeY.toFixed(1)}, ${(rx - (rx - lx) * 0.28).toFixed(1)} ${edgeY.toFixed(1)}`,
    `M ${(ax + neck).toFixed(1)} ${ay.toFixed(1)}`,
    `C ${(ax + neck).toFixed(1)} ${midY.toFixed(1)}, ${(rx - (rx - ax) * 0.16).toFixed(1)} ${edgeY.toFixed(1)}, ${rx.toFixed(1)} ${edgeY.toFixed(1)}`
  ].join(' ');
  if (grad) {
    grad.setAttribute('y1', above ? '1' : '0');
    grad.setAttribute('y2', above ? '0' : '1');
  }
  fillP.setAttribute('d', dFill);
  edgeP.setAttribute('d', dEdge);
  void svg.getBoundingClientRect();
  svg.classList.add(mode);
  clipVeilTimer = setTimeout(() => svg.classList.remove('bloom', 'drain'), 620);
}

function updateClipFountainOrigin(pop, left, top, popW, popH, anchorEl) {
  let dx = 0;
  let dy = Math.round(popH * 0.65);
  if (anchorEl && anchorEl.isConnected) {
    const r = anchorEl.getBoundingClientRect();
    if (r.width || r.height) {
      const ax = r.left + r.width / 2;
      const ay = r.top + r.height / 2;
      const cx = left + popW / 2;
      const cy = top + popH / 2;
      dx = Math.max(-popW, Math.min(popW, Math.round(ax - cx)));
      dy = Math.max(-popH * 1.8, Math.min(popH * 1.8, Math.round(ay - cy)));
    }
  }
  pop.style.setProperty('--f-dx', `${dx}px`);
  pop.style.setProperty('--f-dy', `${dy}px`);
}

function closeClipPop(immediate = false, fromEnded = false) {
  const pop = $('#clip-pop');
  const vid = $('#clip-pop-vid');
  clearTimeout(clipCloseTimer);
  clearTimeout(clipEndTimer);
  clearClipLoadingBtn();
  if (clipFetchAbort) { try { clipFetchAbort.abort(); } catch {} clipFetchAbort = null; }
  clipPlaySeq++;
  const anchor = clipAnchorEl;
  clipPopOpen = false;
  clipPopData = null;
  if (vid) {
    vid.oncanplaythrough = null;
    vid.onplaying = null;
    vid.onerror = null;
    try { vid.pause(); } catch {}
  }
  if (!pop || immediate || !pop.classList.contains('open')) {
    clipAnchorEl = null;
    clipAnchorOffset = null;
    if (vid) { vid.removeAttribute('src'); try { vid.load(); } catch {} }
    if (pop) {
      pop.classList.remove('open', 'dream-closing', 'dream-ended', 'is-loading', 'controls-shown');
      pop.style.left = '-9999px'; pop.style.top = '-9999px';
    }
    return;
  }
  const rect = pop.getBoundingClientRect();
  updateClipFountainOrigin(pop, rect.left, rect.top, rect.width || 400, rect.height || 225, anchor);
  triggerClipFountainVeil('drain', rect.left, rect.top, rect.width || 400, rect.height || 225, anchor);
  pop.classList.remove('controls-shown');
  pop.classList.add('dream-closing');
  if (fromEnded) pop.classList.add('dream-ended');
  else pop.classList.remove('dream-ended');
  const dur = fromEnded ? 560 : 400;
  clipCloseTimer = setTimeout(() => {
    pop.classList.remove('open', 'dream-closing', 'dream-ended', 'is-loading', 'controls-shown');
    if (!clipPopOpen) {
      clipAnchorEl = null;
      clipAnchorOffset = null;
      pop.style.left = '-9999px'; pop.style.top = '-9999px';
      if (vid) { vid.removeAttribute('src'); try { vid.load(); } catch {} }
    }
  }, dur);
}

function positionClipPop(anchorEl) {
  const pop = $('#clip-pop');
  if (!pop) return { left: 16, top: 16, popW: 400, popH: 225 };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const popW = Math.min(420, vw - 36);
  const popH = Math.round(popW * 9 / 16);
  const pad = 16;
  let left = Math.max(pad, Math.round((vw - popW) / 2));
  let top = Math.max(pad, Math.round((vh - popH) / 2));
  clipAnchorOffset = null;
  if (anchorEl && anchorEl.isConnected) {
    const r = anchorEl.getBoundingClientRect();
    const cardEl = anchorEl.closest('.ds-ex-card');
    const sentEl = cardEl?.querySelector('.ds-ex-sent') || cardEl;
    const cardRect = cardEl ? cardEl.getBoundingClientRect() : r;
    const subRect = sentEl ? sentEl.getBoundingClientRect() : r;
    // Center hologram cleanly above the immersion sentence card so it reads like anime subtitles below!
    const cx = cardEl ? (cardRect.left + cardRect.width / 2) : (r.left + r.width / 2);
    left = Math.round(cx - popW / 2);
    if (left < pad) left = pad;
    if (left + popW > vw - pad) left = vw - popW - pad;
    // Project high enough that the bottom of the hologram sits just above the subtitle bar (.ds-ex-sent)
    const aboveTop = Math.round(subRect.top - popH - 10);
    if (aboveTop >= 12) {
      top = aboveTop;
    } else {
      // Near very top of viewport: fall back below card so the subtitle bar stays unobstructed!
      const belowTop = Math.round(cardRect.bottom + 12);
      top = (belowTop + popH <= vh - 12) ? belowTop : Math.max(12, aboveTop);
    }
    clipAnchorOffset = { dx: left - r.left, dy: top - r.top, popW, popH };
  }
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  updateClipFountainOrigin(pop, left, top, popW, popH, anchorEl);
  return { left, top, popW, popH };
}

function syncClipPopScroll() {
  if (!clipAnchorOffset || !clipAnchorEl || !clipAnchorEl.isConnected) return;
  const pop = $('#clip-pop');
  if (!pop || (!pop.classList.contains('open') && !pop.classList.contains('dream-closing'))) return;
  const r = clipAnchorEl.getBoundingClientRect();
  pop.style.left = `${Math.round(r.left + clipAnchorOffset.dx)}px`;
  pop.style.top = `${Math.round(r.top + clipAnchorOffset.dy)}px`;
}
window.addEventListener('scroll', syncClipPopScroll, { capture: true, passive: true });
window.addEventListener('resize', syncClipPopScroll, { passive: true });

function warmClipAudioEngine() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!window.__sangoClipAc) window.__sangoClipAc = new AC();
    const ac = window.__sangoClipAc;
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    const buf = ac.createBuffer(1, 512, ac.sampleRate || 48000);
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.connect(ac.destination);
    src.start(0);
  } catch {}
}

function waitForLiveClipClock(vid, seq, maxWaitMs = 950) {
  return new Promise(resolve => {
    const t0 = performance.now();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const check = () => {
      if (done || seq !== clipPlaySeq || !clipPopOpen) return finish();
      // Audio is the HTML5 media master clock: once currentTime advances >= 0.02s, OS audio + video are BOTH live!
      if (!vid.paused && vid.readyState >= 3 && vid.currentTime >= 0.02) return finish();
      if (performance.now() - t0 >= maxWaitMs) return finish();
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

async function openClipPop(ex, anchorEl) {
  const pop = $('#clip-pop');
  const vid = $('#clip-pop-vid');
  const ld = $('#clip-pop-loading');
  if (!pop || !vid || !ex) return;

  // Wake macOS/iOS CoreAudio & Bluetooth output IMMEDIATELY on click so there is zero cold-start silence!
  warmClipAudioEngine();

  // Pause main player audio so clip audio never clashes
  if (typeof audio !== 'undefined' && audio && !audio.paused) {
    try { audio.pause(); if (typeof renderDock === 'function') renderDock(); } catch {}
  }
  if (typeof ytAdapter !== 'undefined' && ytAdapter && ytAdapter.isPlaying && ytAdapter.isPlaying()) {
    try { ytAdapter.pause(); } catch {}
  }

  clearTimeout(clipCloseTimer);
  clearTimeout(clipEndTimer);
  clearClipLoadingBtn();
  if (clipFetchAbort) { try { clipFetchAbort.abort(); } catch {} clipFetchAbort = null; }
  const seq = ++clipPlaySeq;
  clipPopData = ex;
  clipAnchorEl = anchorEl || null;
  clipPopOpen = true;

  // Hide any prior preview cleanly without flashing before the new clip is 100% live
  pop.classList.remove('open', 'dream-closing', 'dream-ended', 'controls-shown');
  vid.oncanplaythrough = null;
  vid.onplaying = null;
  vid.onerror = null;
  vid.muted = getSavedMuted();
  vid.volume = getSavedVolume();
  try { vid.pause(); } catch {}

  if (anchorEl && anchorEl.classList) {
    anchorEl.classList.add('is-clip-loading');
    clipLoadingBtn = anchorEl;
  }

  // Load crisp transparent anime logo from Sango's Logo Database!
  const logoImg = $('#clip-pop-logo');
  const logoFb = $('#clip-pop-logo-fb');
  if (logoImg && logoFb) {
    logoFb.textContent = ex.anime_title || '';
    logoFb.hidden = true;
    logoImg.hidden = false;
    logoImg.alt = ex.anime_title || '';
    logoImg.onerror = () => { logoImg.hidden = true; logoFb.hidden = !logoFb.textContent; };
    logoImg.onload = () => { logoImg.hidden = false; logoFb.hidden = true; };
    logoImg.src = `/logo/${encodeURIComponent(ex.anime_id || '')}?title=${encodeURIComponent(ex.anime_title || '')}`;
  }

  const aid = encodeURIComponent(ex.anime_id || '');
  const eid = encodeURIComponent(ex.episode_id || '');
  const qs = `start=${encodeURIComponent(String(ex.start_secs || 0))}&end=${encodeURIComponent(String(ex.end_secs || 0))}`;
  const url = `/api/clip/${aid}/${eid}?${qs}`;

  // 1) Preload full MP4 into RAM Blob while Play orb shows subtle loading ring
  let blobUrl = clipBlobCache.get(url);
  if (!blobUrl) {
    const ac = new AbortController();
    clipFetchAbort = ac;
    try {
      const resp = await fetch(url, { signal: ac.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      if (seq !== clipPlaySeq || !clipPopOpen) return;
      blobUrl = URL.createObjectURL(blob);
      cacheClipBlobUrl(url, blobUrl);
    } catch (err) {
      clearClipLoadingBtn();
      if (err?.name === 'AbortError' || seq !== clipPlaySeq || !clipPopOpen) return;
      if (ld) { ld.hidden = false; ld.textContent = 'Tap Expand to open episode'; }
      const pos = positionClipPop(anchorEl);
      pop.classList.remove('dream-closing', 'dream-ended', 'open');
      pop.classList.add('controls-shown');
      void pop.offsetWidth;
      pop.classList.add('open');
      triggerClipFountainVeil('bloom', pos.left, pos.top, pos.popW, pos.popH, anchorEl);
      return;
    } finally {
      if (clipFetchAbort === ac) clipFetchAbort = null;
    }
  }
  if (seq !== clipPlaySeq || !clipPopOpen) return;

  // 2) Position #clip-pop while still visibility:hidden so the <video> decoder initializes at full size!
  positionClipPop(anchorEl);

  // 3) Wait until full MP4 is decoded in <video> (canplaythrough), THEN start playback hidden & wait
  //    for the audio-driven media clock to tick live BEFORE launching the fountain animation!
  let started = false;
  const eruptWhenAudioLive = async () => {
    if (started || seq !== clipPlaySeq || !clipPopOpen) return;
    started = true;
    vid.oncanplaythrough = null;
    if (ld) ld.hidden = true;
    try { vid.currentTime = 0; } catch {}
    vid.muted = getSavedMuted();
    vid.volume = getSavedVolume();

    let playBlocked = false;
    try {
      await vid.play();
      // Wait for real OS audio output + first rendered frame to roll (eliminates 1s cold-start silence!)
      await waitForLiveClipClock(vid, seq, 950);
    } catch {
      playBlocked = true;
    }
    if (seq !== clipPlaySeq || !clipPopOpen) return;

    clearClipLoadingBtn();
    const pos = positionClipPop(anchorEl);
    pop.classList.remove('dream-closing', 'dream-ended', 'open');
    if (playBlocked) pop.classList.add('controls-shown');
    else pop.classList.remove('controls-shown');
    void pop.offsetWidth;
    pop.classList.add('open');
    triggerClipFountainVeil('bloom', pos.left, pos.top, pos.popW, pos.popH, anchorEl);
  };

  vid.onerror = () => {
    clearClipLoadingBtn();
    if (seq !== clipPlaySeq || !clipPopOpen) return;
    if (ld) { ld.hidden = false; ld.textContent = 'Tap Expand to open episode'; }
    const pos = positionClipPop(anchorEl);
    pop.classList.remove('dream-closing', 'dream-ended', 'open');
    pop.classList.add('controls-shown');
    void pop.offsetWidth;
    pop.classList.add('open');
    triggerClipFountainVeil('bloom', pos.left, pos.top, pos.popW, pos.popH, anchorEl);
  };
  vid.oncanplaythrough = eruptWhenAudioLive;
  vid.preload = 'auto';
  vid.src = blobUrl;
  vid.load();
  if (vid.readyState >= 4) eruptWhenAudioLive();
}

$('#clip-pop-vid')?.addEventListener('ended', () => {
  if (!clipPopOpen) return;
  clearTimeout(clipEndTimer);
  const seq = clipPlaySeq;
  clipEndTimer = setTimeout(() => {
    if (clipPopOpen && seq === clipPlaySeq) closeClipPop(false, true);
  }, 140);
});
$('#clip-dream-frame')?.addEventListener('click', e => {
  e.stopPropagation();
  const pop = $('#clip-pop');
  const vid = $('#clip-pop-vid');
  if (!vid) return;
  if (vid.paused || vid.ended) {
    clearTimeout(clipEndTimer);
    if (vid.ended) vid.currentTime = 0;
    vid.play().catch(() => {});
    if (pop) pop.classList.remove('controls-shown');
  } else {
    vid.pause();
    if (pop) pop.classList.add('controls-shown');
  }
});
$('#clip-pop-close')?.addEventListener('click', e => { e.stopPropagation(); closeClipPop(); });
$('#clip-pop-expand')?.addEventListener('click', e => {
  e.stopPropagation();
  const ex = clipPopData;
  closeClipPop(true);
  if (!ex) return;
  playAnime(ex.anime_id, ex.episode_id);
  setTab('subs');
  const targetSec = Math.max(0, Number(ex.start_secs || 0) - 0.15);
  const seekOnce = () => { try { audio.currentTime = targetSec; } catch {} };
  if (audio.readyState >= 1 && currentTrack?.ep?.id === ex.episode_id) seekOnce();
  else audio.addEventListener('loadedmetadata', seekOnce, { once: true });
});
document.addEventListener('click', e => {
  if (!clipPopOpen) return;
  if (e.target.closest('#clip-pop') || e.target.closest('#dict-pop') || e.target.closest('[data-ds-ex-play]')) return;
  closeClipPop();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && clipPopOpen) closeClipPop();
});

function renderDictStudioCrumbs() {
  const el = $('#ds-crumbs');
  if (!el) return;
  if (dsHistoryTrail.length <= 1) {
    el.innerHTML = `<span style="font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:rgba(255,255,255,.52)">Sango Dictionary · Sudachi</span>`;
    return;
  }
  el.innerHTML = dsHistoryTrail.slice(-5).map((h, idx, arr) => {
    const isLast = idx === arr.length - 1;
    return isLast
      ? `<span class="ds-crumb" style="background:rgba(255,255,255,.18);color:#fff;cursor:default">${esc(h.word)}</span>`
      : `<button type="button" class="ds-crumb" data-ds-crumb="${esc(h.word)}" data-ds-crumb-read="${esc(h.reading || '')}">${esc(h.word)}</button><span style="color:rgba(255,255,255,.35);font-size:11px">›</span>`;
  }).join('');
}

function renderDictStudioExamples() {
  const listEl = $('#ds-ex-list');
  const cntEl = $('#ds-ex-cnt');
  if (!listEl) return;
  if (dsExamplesLoading) {
    if (cntEl) cntEl.textContent = 'Scanning…';
    listEl.innerHTML = `<div style="font-size:12.5px;color:rgba(255,255,255,.56);padding:6px 2px">Searching your anime library for real sentences…</div>`;
    return;
  }
  if (!dsExamples.length) {
    if (cntEl) cntEl.textContent = '0 matches';
    listEl.innerHTML = `<div style="font-size:12.5px;color:rgba(255,255,255,.56);padding:6px 2px">No matching subtitle lines found in your local anime library yet — you can still create a vocab card below.</div>`;
    return;
  }
  if (cntEl) cntEl.textContent = `${dsExamples.length} sentence${dsExamples.length === 1 ? '' : 's'}`;
  const targetWord = dsDetail?.entry?.word || dsSelectedWord;
  const targetCanon = dsDetail?.canonical_word || targetWord;

  listEl.innerHTML = dsExamples.map((ex, idx) => {
    const toks = Array.isArray(ex.tokens) ? ex.tokens : [];
    const sentHtml = toks.length
      ? renderSangoTokensHtml(toks, {
          targetWords: [targetWord, targetCanon],
          clickableJump: true,
          sentence: ex.sentence || '',
          animeId: ex.anime_id || '',
          title: ex.anime_title || '',
        })
      : esc(ex.sentence || '');

    const ts = fmtClock(Math.floor(ex.start_secs || 0));
    const thumb = ex.cover_url ? `<img class="ds-ex-thumb" src="${esc(ex.cover_url)}" alt="" loading="lazy">` : '';
    const minedCardId = ex._minedCardId || '';
    return `
      <div class="ds-ex-card" data-ds-ex-idx="${idx}">
        <div class="ds-ex-sent">${sentHtml}</div>
        <div class="ds-ex-meta">
          <div class="ds-ex-src">
            ${thumb}
            <span style="font-weight:700;color:rgba(255,255,255,.88)">${esc(ex.anime_title || 'Anime')}</span>
            <span>Ep ${esc(String(ex.episode_number || ''))} · ${esc(ts)}</span>
          </div>
          <div class="ds-ex-acts">
            <button type="button" class="sango-orb" data-ds-ex-play="${idx}" title="Play clip with audio" aria-label="Play clip">
              <svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="8 5 19 12 8 19 8 5"/></svg>
            </button>
            <button type="button" class="sango-orb${minedCardId ? ' is-anki-star' : ''}" data-ds-ex-card="${idx}" title="${minedCardId ? 'Open Anki Card in Card Creator' : 'Create Anki Card from this scene'}" aria-label="Create Anki Card">
              ${minedCardId
                ? (typeof IC_ANKI_STAR !== 'undefined' ? IC_ANKI_STAR : '★')
                : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'}
            </button>
          </div>
        </div>
      </div>`;
  }).join('');
}

function renderDictStudioDetail() {
  const emptyEl = $('#ds-empty');
  const viewEl = $('#ds-entry-view');
  if (!emptyEl || !viewEl) return;
  if (!dsDetail || !dsDetail.entry) {
    emptyEl.hidden = false;
    viewEl.hidden = true;
    return;
  }
  emptyEl.hidden = true;
  viewEl.hidden = false;

  const e = dsDetail.entry;
  const canon = dsDetail.canonical_word || e.word;
  const st = dsResolveStatus(canon, dsDetail.status || '');
  const isMonoWord = !!dsDetail.is_mono_word;
  $('#ds-stage')?.classList.toggle('is-mono', isMonoWord);
  renderDictStudioCrumbs();

  const hasSepRead = !!(e.reading && e.reading !== e.word);
  $('#ds-headword').innerHTML = (!hasSepRead && e.pitch?.length)
    ? renderPitchKanaHtml(e.word, e.pitch)
    : esc(e.word);
  $('#ds-reading').innerHTML = hasSepRead
    ? (e.pitch?.length ? renderPitchKanaHtml(e.reading, e.pitch) : esc(e.reading))
    : '';

  const pitchBox = $('#ds-pitch-box');
  if (pitchBox) {
    if (e.pitch && e.pitch.length && typeof renderPitchSvgGraph === 'function') {
      pitchBox.hidden = false;
      pitchBox.innerHTML = renderPitchSvgGraph(e.reading || e.word, e.pitch);
    } else {
      pitchBox.hidden = true;
      pitchBox.innerHTML = '';
    }
  }

  const metaParts = [];
  if (isMonoWord) {
    const h = Number(dsDetail.mono_def_hits || 0);
    metaParts.push(`<span class="ds-pill mono-core">国語辞典${h > 0 ? ` · ${h} defs` : ''}</span>`);
  }
  if (e.jlpt?.length) metaParts.push(`<span class="ds-pill jlpt">${esc(e.jlpt[0])}</span>`);
  metaParts.push(`<span class="ds-pill">${dsRenderStarsHtml(dsDetail.dict_stars)}</span>`);
  if (e.freq?.jpdb) metaParts.push(`<span class="ds-pill freq">JPDB #${Number(e.freq.jpdb).toLocaleString()}</span>`);
  if (e.freq?.bccwj) metaParts.push(`<span class="ds-pill freq">BCCWJ #${Number(e.freq.bccwj).toLocaleString()}</span>`);
  if (dsDetail.library_hits > 0) metaParts.push(`<span class="ds-pill lib">${dsDetail.library_hits}× in your anime</span>`);
  if (e.other_forms?.length) {
    const alts = e.other_forms.slice(0, 4).map(f => f.word === e.word ? f.reading : f.word).filter(Boolean);
    if (alts.length) metaParts.push(`<span class="ds-pill alt">Also: ${esc(alts.join(' · '))}</span>`);
  }
  $('#ds-meta-strip').innerHTML = metaParts.join('');

  $$('#ds-status-bar .ds-st-btn').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.dsSt === st);
  });

  // 1. Determine whether this word qualifies for a monolingual-first 3D flip card!
  const sensesTile = $('#ds-senses-tile');
  const monoTile = $('#ds-mono-tile');
  const monoDefs = e.mono_defs || [];
  const monoToks = dsDetail.mono_tokenized || [];
  const senses = e.senses || [];
  const forceMonoMode = (state.config?.anki_monolingual_mode === 'always' || state.config?.monolingual_mode === 'always');
  const monoQualified = monoDefs.length > 0 && (!!e.mono_ready || forceMonoMode);

  const sensesRowsHtml = senses.length
    ? senses.map((s, idx) => {
        const pos = s.pos?.length ? `<span class="ds-sense-pos">${esc(s.pos.slice(0, 3).join(', '))}</span>` : '';
        const info = s.info?.length ? `<span class="ds-sense-info">(${esc(s.info.slice(0, 2).join('; '))})</span>` : '';
        return `
          <div class="ds-sense-row">
            <span class="ds-sense-num">${idx + 1}</span>
            <div class="ds-sense-body">${pos}<span class="ds-sense-def">${esc((s.defs || []).join('; '))}</span>${info}</div>
          </div>`;
      }).join('')
    : `<div style="font-size:13px;color:rgba(255,255,255,.55)">No English JMdict gloss available.</div>`;

  const monoRowsHtml = monoDefs.map((defText, idx) => {
    const toks = monoToks[idx];
    if (Array.isArray(toks) && toks.length) {
      return `<div class="ds-mono-item">${renderSangoTokensHtml(toks, { targetWords: [], clickableJump: true, sentence: defText })}</div>`;
    }
    return `<div class="ds-mono-item">${esc(defText)}</div>`;
  }).join('');

  const allStudioMonoToks = Array.isArray(monoToks) ? monoToks.flat().filter(Boolean) : [];
  const liveStudioStats = (allStudioMonoToks.length && typeof computeLiveMonoStats === 'function')
    ? computeLiveMonoStats(allStudioMonoToks, [e.word, e.reading])
    : null;
  const effPct = liveStudioStats ? liveStudioStats.pct : (typeof e.mono_comp_pct === 'number' ? e.mono_comp_pct : null);
  const effReady = liveStudioStats ? liveStudioStats.ready : !!e.mono_ready;
  const monoSrc = e.mono_source ? ` · ${e.mono_source}` : '';
  const pct = typeof effPct === 'number' ? `${effPct}% understood${effReady ? ' · Ready ✓' : ''}` : '';
  const monoQualifiedEff = monoDefs.length > 0 && (effReady || state.config?.anki_monolingual_mode === 'always' || state.config?.monolingual_mode === 'always');

  if (monoQualifiedEff && senses.length) {
    // Qualifying monolingual: hide separate English tile and mount a single 3D flip card at the top!
    if (sensesTile) sensesTile.hidden = true;
    monoTile.hidden = false;
    monoTile.classList.add('mono-qualified');
    monoTile.innerHTML = `
      <div class="ds-flip-stage">
        <div class="ds-flip-inner${dsEnRevealed ? ' flipped' : ''}" id="ds-flip-inner">
          <div class="ds-flip-face front" data-ds-reveal-en="1">
            <div class="ds-tile-hd">
              <span>国語辞典 · Monolingual${esc(monoSrc)}</span>
              ${pct ? `<span class="ds-mono-pct-ready">${esc(pct)}</span>` : ''}
            </div>
            <div class="ds-sense-list">${monoRowsHtml}</div>
            <div class="dict-flip-foot">Click to reveal</div>
          </div>
          <div class="ds-flip-face back" data-ds-reveal-en="1">
            <div class="ds-tile-hd">
              <span>Meanings · English</span>
              <span>${senses.length} sense${senses.length === 1 ? '' : 's'}</span>
            </div>
            <div class="ds-sense-list">${sensesRowsHtml}</div>
            <div class="dict-flip-foot back-foot">Click to flip back</div>
          </div>
        </div>
      </div>`;
    syncFlipCardHeight($('#ds-flip-inner'), true);
    requestAnimationFrame(() => syncFlipCardHeight($('#ds-flip-inner'), true));
  } else {
    // Non-qualifying (or no English senses): standard stacked layout
    if (sensesTile) sensesTile.hidden = false;
    $('#ds-sense-cnt').textContent = senses.length ? `${senses.length} sense${senses.length === 1 ? '' : 's'}` : '';
    $('#ds-sense-list').innerHTML = sensesRowsHtml;
    monoTile.classList.remove('mono-qualified');
    if (monoDefs.length) {
      monoTile.hidden = false;
      monoTile.innerHTML = `
        <div class="ds-tile-hd">
          <span>国語辞典 · Monolingual${esc(monoSrc)}</span>
          <span id="ds-mono-pct">${esc(pct)}</span>
        </div>
        <div class="ds-sense-list" id="ds-mono-list">${monoRowsHtml}</div>`;
    } else {
      monoTile.hidden = true;
    }
  }

  // 3. Top-right Open Card pill (appears cleanly right after creating a card)
  const openCsBtn = $('#ds-top-open-cs');
  if (openCsBtn) openCsBtn.hidden = !dsLastCreatedCardId;

  renderDictStudioExamples();
}

async function runDictStudioSearch(autoSelectFirst = false) {
  const mySeq = ++dsSearchSeq;
  const q = dsQuery.trim();
  const filt = dsFilter;
  if ($('#ds-learn-refresh')) $('#ds-learn-refresh').hidden = !(filt === 'learning' && !q);

  if (filt === 'recent' && !q) {
    if ($('#ds-romaji-hint')) $('#ds-romaji-hint').hidden = true;
    renderDictStudioRail();
    if (autoSelectFirst && !dsSelectedWord && dsRecentWords.length) {
      selectDictStudioWord(dsRecentWords[0].word, dsRecentWords[0].reading, false);
    }
    return;
  }
  if (!q && filt === 'all') {
    dsResults = [];
    if ($('#ds-romaji-hint')) $('#ds-romaji-hint').hidden = true;
    renderDictStudioRail();
    return;
  }
  try {
    let res;
    if (!q && filt === 'learning') {
      // Unified Calibrate + Monolingual Dictionary Words + Priority + Learning feed!
      const p = new URLSearchParams({ limit: '48' });
      if (dsLearnSkipped.size) p.set('exclude', [...dsLearnSkipped].join(','));
      res = await api(`/api/dict/learn?${p.toString()}`);
    } else {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (filt && filt !== 'recent') params.set('filter', filt);
      params.set('limit', '40');
      res = await api(`/api/dict/search?${params.toString()}`);
    }
    if (mySeq !== dsSearchSeq) return;
    dsResults = res.results || [];
    if ($('#ds-rail-count') && res.dict_words) {
      $('#ds-rail-count').textContent = `${Math.round(res.dict_words / 1000)}k`;
    }
    const rHint = $('#ds-romaji-hint');
    if (rHint) {
      if (q && res.romaji_kana) {
        rHint.hidden = false;
        rHint.textContent = `${q} → ${res.romaji_kana}`;
      } else {
        rHint.hidden = true;
      }
    }
    renderDictStudioRail();
    if (autoSelectFirst && dsResults.length) {
      const top = dsResults[0];
      selectDictStudioWord(top.word, top.reading || '', false);
    }
  } catch (err) {
    console.warn('dict search error', err);
  }
}

async function selectDictStudioWord(word, reading = '', pushTrail = true) {
  const w = String(word || '').trim();
  if (!w) return;
  dsSelectedWord = w;
  dsSelectedReading = String(reading || '').trim();
  dsEnRevealed = false;
  dsPickedExIdx = -1;
  dsLastCreatedCardId = '';
  if (curTab === 'books' && typeof syncRouteUrl === 'function') syncRouteUrl(pushTrail ? 'push' : 'replace');
  if (pushTrail) {
    const last = dsHistoryTrail[dsHistoryTrail.length - 1];
    if (!last || last.word !== w) {
      dsHistoryTrail.push({ word: w, reading: dsSelectedReading });
      if (dsHistoryTrail.length > 16) dsHistoryTrail.shift();
    }
  } else if (!dsHistoryTrail.length) {
    dsHistoryTrail = [{ word: w, reading: dsSelectedReading }];
  }
  renderDictStudioRail();

  const myDetSeq = ++dsDetailSeq;
  const myExSeq = ++dsExSeq;
  dsExamples = [];
  dsExamplesLoading = true;
  try {
    const p = new URLSearchParams({ word: w });
    if (dsSelectedReading) p.set('reading', dsSelectedReading);
    const det = await api(`/api/dict/detail?${p.toString()}`);
    if (myDetSeq !== dsDetailSeq) return;
    dsDetail = det;
    if (det && det.entry) {
      recordDictRecent({
        ...det.entry,
        canonical_word: det.canonical_word,
        dict_stars: det.dict_stars,
      });
    }
    renderDictStudioDetail();
    renderDictStudioRail();
  } catch (err) {
    console.warn('dict detail error', err);
    return;
  }

  // Load real anime library sentences in parallel (non-blocking!)
  try {
    const ep = new URLSearchParams({ word: dsDetail?.entry?.word || w, limit: '10' });
    const rd = dsDetail?.entry?.reading || dsSelectedReading;
    if (rd) ep.set('reading', rd);
    const exRes = await api(`/api/dict/examples?${ep.toString()}`);
    if (myExSeq !== dsExSeq) return;
    dsExamples = exRes.examples || [];
    dsExamplesLoading = false;
    renderDictStudioExamples();
  } catch {
    if (myExSeq !== dsExSeq) return;
    dsExamples = [];
    dsExamplesLoading = false;
    renderDictStudioExamples();
  }
}

async function createCardFromDict(word, reading = '', exampleObj = null, openStudio = false, triggerBtn = null) {
  const targetWord = String(word || dsDetail?.entry?.word || dsSelectedWord || '').trim();
  if (!targetWord) return;
  const prevHtml = triggerBtn ? triggerBtn.innerHTML : '';
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.style.opacity = '.6'; }
  try {
    const payload = exampleObj
      ? {
          source_kind: 'anime',
          source_id: exampleObj.anime_id,
          source_title: `${exampleObj.anime_title || 'Anime'} · Ep ${exampleObj.episode_number || ''}`,
          episode_id: exampleObj.episode_id,
          start_secs: Number(exampleObj.start_secs || 0),
          end_secs: Number(exampleObj.end_secs || (Number(exampleObj.start_secs || 0) + 3)),
          sentence: exampleObj.sentence || '',
          target_word: targetWord,
          explicit_target: true,
        }
      : {
          source_kind: 'manual',
          source_title: 'Dictionary',
          sentence: '',
          target_word: targetWord,
          explicit_target: true,
        };
    const res = await api('/api/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const card = res.card;
    if (res.vocab) {
      loadVocabFromState(res.vocab, res.vocab_rev);
      const canonTarget = (res.canonical_target || targetWord).trim();
      if (targetWord && canonTarget && targetWord !== canonTarget && typeof migrateWordEverywhere === 'function') {
        migrateWordEverywhere(targetWord, canonTarget);
      }
      refreshVocabHighlights();
      if (canonTarget && vocab.learning.has(canonTarget)) syncDictStudioStatusInPlace(canonTarget, 'learning');
      if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
      if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
    }
    if (card) {
      if (exampleObj) exampleObj._minedCardId = card.id;
      mingoCards = [card, ...mingoCards.filter(c => c.id !== card.id)];
      mingoCardsLoaded = true;
      if (typeof rebuildMinedSentenceMap === 'function') rebuildMinedSentenceMap();
      if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(false);
      dsLastCreatedCardId = card.id;
      csRailTab = 'queued';
      selectedCardId = card.id;
      toast(exampleObj ? `Card created for 「${targetWord}」 with scene audio & frame` : `Card created for 「${targetWord}」 in Card Creator`);
      renderDictStudioDetail();
      if (openStudio) {
        setTab('cards');
        renderCardsStudio(true);
      }
    }
  } catch (err) {
    toast(`Could not create card: ${err?.message || 'error'}`);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.style.opacity = '';
      if (!exampleObj?._minedCardId) triggerBtn.innerHTML = prevHtml;
    }
  }
}

function openInDictStudio(word, reading = '') {
  const w = String(word || '').trim();
  if (!w) return;
  dsFilter = 'all';
  setTab('books');
  syncDictSearchInputs(w);
  $$('#ds-rail-tabs .cs-seg-btn').forEach(b => b.classList.toggle('on', b.dataset.dsRtab === 'all'));
  runDictStudioSearch(false);
  selectDictStudioWord(w, reading, true);
}

function syncDictStudioStatusInPlace(word, status) {
  if (!word) return;
  const w = String(word).trim();
  if (dsDetail?.entry && (dsDetail.entry.word === w || dsDetail.canonical_word === w)) {
    dsDetail.status = status;
    $$('#ds-status-bar .ds-st-btn').forEach(btn => {
      btn.classList.toggle('on', btn.dataset.dsSt === status);
    });
  }
  if (dsFilter === 'learning' && !dsQuery.trim() && (status === 'known' || status === 'ignore')) {
    const wasSelected = dsSelectedWord === w || dsDetail?.canonical_word === w;
    dsResults = dsResults.filter(it => it.word !== w && (it.canonical_word || it.word) !== w);
    renderDictStudioRail();
    if (wasSelected && dsResults.length) {
      selectDictStudioWord(dsResults[0].word, dsResults[0].reading || '', false);
    }
    return;
  }
  $$(`#ds-rail-list .ds-st-dot`).forEach(dot => {
    if (dot.dataset.dsDot === w) {
      dot.className = `ds-st-dot ${status}`;
    }
  });
  if (dsDetail?.entry && Array.isArray(dsDetail.mono_def_tokens) && dsDetail.mono_def_tokens.length && typeof computeLiveMonoStats === 'function') {
    const allToks = dsDetail.mono_def_tokens.flat().filter(Boolean);
    if (allToks.length) {
      const liveSt = computeLiveMonoStats(allToks, [dsDetail.entry.word, dsDetail.entry.reading]);
      const pctEl = $('#ds-mono-tile .ds-mono-pct-ready') || $('#ds-mono-pct');
      if (pctEl) pctEl.textContent = `${liveSt.pct}% understood${liveSt.ready ? ' · Ready ✓' : ''}`;
    }
  }
}

function initDictStudioBindings() {
  if (dsInited) return;
  dsInited = true;

  const bindSearchInput = (el, clrEl) => {
    if (!el) return;
    el.addEventListener('input', () => {
      syncDictSearchInputs(el.value);
      if (el.value.trim() && dsFilter !== 'all') {
        dsFilter = 'all';
        $$('#ds-rail-tabs .cs-seg-btn').forEach(x => x.classList.toggle('on', x.dataset.dsRtab === 'all'));
      }
      clearTimeout(dsSearchTimer);
      dsSearchTimer = setTimeout(() => runDictStudioSearch(el.id === 'ds-port-search-inp' && !!el.value.trim()), 120);
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(dsSearchTimer);
        runDictStudioSearch(true);
      } else if (e.key === 'Escape' && el.value) {
        syncDictSearchInputs('');
        runDictStudioSearch(false);
      }
    });
    if (clrEl) {
      clrEl.onclick = () => {
        syncDictSearchInputs('');
        el.focus();
        runDictStudioSearch(false);
      };
    }
  };
  bindSearchInput($('#ds-search-inp'), $('#ds-search-clr'));
  bindSearchInput($('#ds-port-search-inp'), $('#ds-port-search-clr'));

  $('#ds-learn-refresh')?.addEventListener('click', () => {
    dsLearnSkipped.clear();
    runDictStudioSearch(false);
  });

  $('#ds-rail-tabs')?.addEventListener('click', e => {
    const b = e.target.closest('[data-ds-rtab]');
    if (!b) return;
    dsFilter = b.dataset.dsRtab || 'all';
    if (dsFilter === 'learning' && dsQuery.trim()) syncDictSearchInputs('');
    $$('#ds-rail-tabs .cs-seg-btn').forEach(x => x.classList.toggle('on', x === b));
    runDictStudioSearch(false);
  });

  $('#ds-rail-list')?.addEventListener('click', e => {
    const knBtn = e.target.closest('[data-ds-rail-known]');
    if (knBtn) {
      e.stopPropagation();
      const w = knBtn.dataset.dsRailKnown;
      if (w) setWordStatus(w, 'known');
      return;
    }
    const dmBtn = e.target.closest('[data-ds-rail-dm]');
    if (dmBtn) {
      e.stopPropagation();
      const w = dmBtn.dataset.dsRailDm;
      openDmSharePop(dmBtn, { word: w }, `Word 「${w}」`);
      return;
    }
    const cardBtn = e.target.closest('[data-ds-rail-card]');
    if (cardBtn) {
      e.stopPropagation();
      createCardFromDict(cardBtn.dataset.dsRailCard, cardBtn.dataset.dsRailRead || '', null, false, cardBtn);
      return;
    }
    const item = e.target.closest('[data-ds-pick]');
    if (!item) return;
    selectDictStudioWord(item.dataset.dsPick, item.dataset.dsRead || '', true);
    if (window.matchMedia('(max-width: 900px), (max-aspect-ratio: 10/11)').matches) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  bindUnifiedTokLookup($('#ds-stage'));
  bindUnifiedTokLookup($('#clip-pop'));
  $('#clip-pop')?.addEventListener('click', e => {
    const tok = e.target.closest('.tok[data-word]');
    if (tok && (isTapLookupDevice() || e.shiftKey)) {
      e.stopPropagation();
      openDictPop(tok);
    }
  });

  $('#ds-stage')?.addEventListener('click', e => {
    const tok = e.target.closest('.tok[data-word]');
    if (tok && (isTapLookupDevice() || e.shiftKey)) {
      e.stopPropagation();
      openDictPop(tok);
      return;
    }
    const jump = e.target.closest('[data-ds-jump]');
    if (jump) {
      e.stopPropagation();
      selectDictStudioWord(jump.dataset.dsJump, jump.dataset.dsJumpRead || '', true);
      return;
    }
    const revEn = e.target.closest('[data-ds-reveal-en]');
    if (revEn) {
      e.stopPropagation();
      dsEnRevealed = !dsEnRevealed;
      const inner = $('#ds-flip-inner');
      if (inner) {
        inner.classList.toggle('flipped', dsEnRevealed);
        syncFlipCardHeight(inner);
      } else {
        renderDictStudioDetail();
      }
      return;
    }
    const crumb = e.target.closest('[data-ds-crumb]');
    if (crumb) {
      const w = crumb.dataset.dsCrumb;
      const idx = dsHistoryTrail.findIndex(x => x.word === w);
      if (idx >= 0) dsHistoryTrail = dsHistoryTrail.slice(0, idx + 1);
      selectDictStudioWord(w, crumb.dataset.dsCrumbRead || '', false);
      return;
    }
    const stBtn = e.target.closest('[data-ds-st]');
    if (stBtn && dsDetail?.entry) {
      const canon = dsDetail.canonical_word || dsDetail.entry.word;
      setWordStatus(canon, stBtn.dataset.dsSt);
      return;
    }
    const playBtn = e.target.closest('[data-ds-ex-play]');
    if (playBtn) {
      e.stopPropagation();
      const ex = dsExamples[Number(playBtn.dataset.dsExPlay)];
      if (!ex) return;
      openClipPop(ex, playBtn);
      return;
    }
    const exCardBtn = e.target.closest('[data-ds-ex-card]');
    if (exCardBtn) {
      const ex = dsExamples[Number(exCardBtn.dataset.dsExCard)];
      if (!ex || !dsDetail?.entry) return;
      if (ex._minedCardId) {
        selectedCardId = ex._minedCardId;
        setTab('cards');
        renderCardsStudio(true);
        return;
      }
      createCardFromDict(dsDetail.entry.word, dsDetail.entry.reading || '', ex, false, exCardBtn);
      return;
    }
  });

  $('#ds-top-dm')?.addEventListener('click', e => {
    e.stopPropagation();
    if (!dsDetail?.entry) return;
    const w = dsDetail.canonical_word || dsDetail.entry.word;
    openDmSharePop(e.currentTarget, { word: w }, `Word 「${w}」`);
  });
  $('#ds-top-card')?.addEventListener('click', e => {
    if (!dsDetail?.entry) return;
    const pickedEx = dsPickedExIdx >= 0 ? dsExamples[dsPickedExIdx] : null;
    createCardFromDict(dsDetail.entry.word, dsDetail.entry.reading || '', pickedEx, false, e.currentTarget);
  });
  $('#ds-top-open-cs')?.addEventListener('click', () => {
    if (dsLastCreatedCardId) selectedCardId = dsLastCreatedCardId;
    setTab('cards');
    renderCardsStudio(true);
  });
}

function renderBooksView() {
  initDictStudioBindings();
  syncDictStudioBg();
  $$('#ds-rail-tabs .cs-seg-btn').forEach(b => b.classList.toggle('on', b.dataset.dsRtab === dsFilter));
  if (!dsResults.length && dsFilter === 'learning' && !dsQuery.trim()) {
    runDictStudioSearch(!dsSelectedWord);
  } else {
    renderDictStudioRail();
  }
  renderDictStudioDetail();
}
if ($('#seed-bulk-btn')) $('#seed-bulk-btn').onclick = () => openBulkModal(selectedAnimeId || 'auto');

// Global safeguard: never let dragging/clicking any thumbnail or avatar start a native browser image ghost-drag!
document.addEventListener('dragstart', e => {
  if (e.target && (e.target.tagName === 'IMG' || e.target.closest('.card, .cw-card, .yt-card, .ca-card, .book-card, nav'))) {
    e.preventDefault();
  }
});

// Delegated anime card click handler across All Anime (#anime-grid), Smart Shelves (#anime-smart-shelves), and Anime Search (#anime-search-sec)!
function handleAnimeCardClick(e) {
  const ov = e.target.closest('[data-ov]');
  if (ov) { e.stopPropagation(); const a = ov.dataset.ov; if (a === 'toggle') togglePlayPause(); else if (a === 'next') playQueueIndex(queueIdx + 1); else if (a === 'stop') stopAndClear(); return; }
  const infoBtn = e.target.closest('[data-info-anime]');
  if (infoBtn) {
    e.stopPropagation();
    const id = infoBtn.dataset.infoAnime;
    const job = state.ingest_jobs && state.ingest_jobs[id];
    if (job) { toast(job.label || 'Still preparing anime…'); return; }
    selectedAnimeId = id;
    renderAnimeView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const fab = e.target.closest('[data-play-anime]');
  if (fab) {
    e.stopPropagation();
    const id = fab.dataset.playAnime;
    const job = state.ingest_jobs && state.ingest_jobs[id];
    if (job) { toast(job.label || 'Still preparing anime…'); return; }
    playAnime(id);
    setTab('subs');
    return;
  }
  const card = e.target.closest('[data-anime]');
  if (card) {
    const id = card.dataset.anime;
    const job = state.ingest_jobs && state.ingest_jobs[id];
    if (job) { toast(job.label || 'Still preparing anime…'); return; }
    if (window.innerWidth <= 680) {
      // Mobile: 1 tap on an anime card -> BOOM, immediately watching with subtitles! (Tap `i` for episodes drawer)
      playAnime(id);
      setTab('subs');
      return;
    }
    selectedAnimeId = id;
    renderAnimeView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
$('#anime-grid').addEventListener('click', handleAnimeCardClick);
if ($('#anime-smart-shelves')) $('#anime-smart-shelves').addEventListener('click', handleAnimeCardClick);
if ($('#anime-search-sec')) $('#anime-search-sec').addEventListener('click', handleAnimeCardClick);

// Playlists top bar
$('#pl-top').addEventListener('click', e => {
  if (e.target.closest('#pl-new-btn')) { $('#pl-create-bar').hidden = false; $('#pl-new-name').focus(); return; }
  const p = e.target.closest('[data-pl-sel]');
  if (p) { selectedPlaylistId = p.dataset.plSel; renderPlaylistsView(); }
});
async function doCreatePl() {
  const name = $('#pl-new-name').value.trim(); if (!name) return;
  const res = await api('/api/playlists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, description: '', items: [] }) });
  state.playlists = res.playlists; selectedPlaylistId = res.playlist.id;
  $('#pl-new-name').value = ''; $('#pl-create-bar').hidden = true; renderPlaylistsView();
}
$('#pl-create-ok').onclick = doCreatePl;
$('#pl-create-cancel').onclick = () => { $('#pl-create-bar').hidden = true; };
$('#pl-new-name').addEventListener('keydown', e => { if (e.key === 'Enter') doCreatePl(); });

// Subtitles, Smart Auto-Scroll, Shift+Hover Popout Dictionary & Instant Word Tagging
$('#d-sub-btn').onclick = toggleSubsTab;
$('#sub-back').onclick = () => {
  closeDictPop(false);
  closeSubGearPop();
  clearLocalMedia();
  pipDismissedKey = '';
  renderDock();
  selectedAnimeId = null;
  setTab('anime');
};
$('#sub-jump-bottom').onclick = () => scrollSubsToBottom(true);

// Harness scroll model:
// - Scrolling UP releases the harness immediately (zero fighting)
// - Scrolling DOWN into (or past) the live subtitle placement clicks straight back into the harness!
const subScrollEl = $('#sub-scroll');
bindWaterfallInspect(subScrollEl, () => !!$('#v-subs')?.classList.contains('vid-mode'), updateSubWaterfallDepth);
bindWaterfallInspect($('#yt-scroll'), () => !ytAudioOnly, updateYtWaterfallDepth);
subScrollEl.addEventListener('wheel', e => {
  if (!subAutoScroll) return;
  if ($('#v-subs')?.classList.contains('vid-mode')) {
    if (e.deltaY > 0) {
      userAtBottom = false;
      $('#sub-jump-bottom').hidden = !(curTab === 'subs' && subScrollEl.scrollTop > 40);
    } else if (e.deltaY < 0 && subScrollEl.scrollTop + e.deltaY <= 4) {
      userAtBottom = true;
      $('#sub-jump-bottom').hidden = true;
    }
    return;
  }
  if (e.deltaY < 0) {
    // User scrolled upward -> release harness
    userAtBottom = false;
    $('#sub-jump-bottom').hidden = !(curTab === 'subs');
  } else if (e.deltaY > 0 && !userAtBottom) {
    // User scrolled downward -> check if falling back into the live subtitle harness
    const target = computeContinuousSubTargetY();
    if (target !== null && subScrollEl.scrollTop + e.deltaY >= target - 120) {
      userAtBottom = true;
      subCamY = subScrollEl.scrollTop;
      subCamInited = true;
      $('#sub-jump-bottom').hidden = true;
      ensureSubCameraRunning();
    }
  }
}, { passive: true });
subScrollEl.addEventListener('scroll', () => {
  if ($('#v-subs')?.classList.contains('vid-mode')) {
    userAtBottom = subScrollEl.scrollTop <= 4;
    $('#sub-jump-bottom').hidden = !(curTab === 'subs' && subScrollEl.scrollTop > 36);
    updateSubWaterfallDepth();
    return;
  }
  updateSubDepthOptics();
  if (isCamScrolling || Date.now() < progScrollUntil) return;
  subCamY = subScrollEl.scrollTop;
  subCamInited = true;
  if (!subAutoScroll) return;
  const target = computeContinuousSubTargetY();
  if (target !== null) {
    if (subScrollEl.scrollTop < target - 110) {
      userAtBottom = false;
    } else if (subScrollEl.scrollTop >= target - 100) {
      // Fell back into (or past) the live subtitle placement -> click right back into harness!
      userAtBottom = true;
      ensureSubCameraRunning();
    }
    $('#sub-jump-bottom').hidden = !(curTab === 'subs' && !userAtBottom);
  }
}, { passive: true });
audio.addEventListener('play', () => {
  if (curTab === 'subs' && (!userAtBottom || ($('#v-subs')?.classList.contains('vid-mode') && subScrollEl && subScrollEl.scrollTop > 4))) {
    scrollSubsToBottom(true);
  } else {
    ensureSubCameraRunning();
  }
});

// Ephemeral Unrolling Synopsis Scroll:
// Click 1 -> Unroll Episode synopsis | Click 2 -> Unroll Series synopsis | Click 3 or roll-down arrow -> Roll back down
$('#syn-lip').onclick = () => {
  setSynopsisStage(synStage === 0 ? 1 : (synStage === 1 ? 2 : 0));
};
$('#syn-ep-sec').onclick = e => {
  if (e.target.closest('[data-syn-collapse]')) return;
  if (synStage === 1) setSynopsisStage(2);
};
$$('[data-syn-collapse]').forEach(btn => btn.onclick = e => {
  e.stopPropagation();
  setSynopsisStage(0);
});
$('#syn-gen-ai').onclick = e => {
  e.stopPropagation();
  generateAiSynopsisForCurrent();
};
document.addEventListener('click', e => {
  if (synStage > 0 && !$('#syn-scroll').contains(e.target)) {
    setSynopsisStage(0);
  }
});

// Word Map controls & Shift+Hover / Click interactions
$('#wm-back').onclick = () => { closeDictPop(false); setTab(wmReturnTab); };
$('#wm-scope-ep').onclick = () => { wmScope = 'ep'; loadWordMapData(); };
$('#wm-scope-all').onclick = () => { wmScope = 'all'; loadWordMapData(); };
$$('[data-wm-f]').forEach(b => b.onclick = () => { wmFilter = b.dataset.wmF; renderWordMapGrid(); });

const wmGridEl = $('#wm-grid');
wmGridEl.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  shiftHeld = !!e.shiftKey;
  const tok = e.target.closest('.tok');
  if (tok) { hoveredTokEl = tok; if (e.shiftKey || shiftHeld) openDictPop(tok, e); }
});
wmGridEl.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const tok = e.target.closest('.tok');
  if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
  if (tok && hoveredTokEl === tok) { hoveredTokEl = null; if (popOpen) scheduleCloseDictPop(); }
});
wmGridEl.addEventListener('click', e => {
  const tok = e.target.closest('.tok'); if (!tok) return;
  e.stopPropagation();
  const w = tok.dataset.word;
  const curSt = getWordStatus(w, false);
  if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
  setWordStatus(w, 'known');
});

// Theme swatches in Settings
$('#theme-row').addEventListener('click', e => {
  const b = e.target.closest('[data-theme]');
  if (b) applyTheme(b.dataset.theme);
});

// Hover tracking + Shift+Hover Yomitan popout
const subFeedEl = $('#sub-feed');
subFeedEl.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  shiftHeld = !!e.shiftKey;
  const tok = e.target.closest('.tok');
  if (tok) {
    hoveredTokEl = tok;
    if (e.shiftKey || shiftHeld) openDictPop(tok, e);
  }
});
subFeedEl.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const tok = e.target.closest('.tok');
  if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
  if (tok && hoveredTokEl === tok) {
    hoveredTokEl = null;
    if (popOpen) scheduleCloseDictPop();
  }
});

// Single click on a word toggles known/unknown; clicking anywhere else on the subtitle card seeks playback to it!
subFeedEl.addEventListener('click', e => {
  const chainChk = e.target.closest('[data-chain-cue]');
  if (chainChk) {
    e.stopPropagation();
    toggleSubChainCue('anime', +chainChk.dataset.chainCue, !!e.shiftKey);
    return;
  }
  const starBtn = e.target.closest('[data-open-anki-star]');
  if (starBtn) {
    e.stopPropagation();
    openMinedCardById(starBtn.dataset.openAnkiStar);
    return;
  }
  const mineBtn = e.target.closest('[data-mine-cue]');
  if (mineBtn) {
    e.stopPropagation();
    mineSubtitleCue('anime', +mineBtn.dataset.mineCue, mineBtn);
    return;
  }
  const tok = e.target.closest('.tok');
  if (tok) {
    if (tok.dataset.annot === '1') return;
    e.stopPropagation();
    const w = tok.dataset.word;
    const curSt = getWordStatus(w, tok.dataset.autoign === '1');
    if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
    setWordStatus(w, 'known');
    return;
  }
  // Clicking anywhere on the subtitle row (including left/right margins outside the text box) moves playback straight to it!
  const row = e.target.closest('.sub-row[data-sub-idx]');
  if (row) {
    const idx = +row.dataset.subIdx;
    const cue = subCues[idx];
    if (cue) {
      const cueDur = Math.max(0.05, (cue.end || cue.start + 1) - cue.start);
      const nudge = Math.min(0.02, Math.max(0.005, cueDur * 0.25));
      safeSeekLocal(Math.max(0, cue.start - subOffset + nudge));
      closeDictPop(false);
      subCueIdx = idx;
      syncSubtitleToAudio(true);
      subCueIdx = idx;
    }
  }
});

const dictPopEl = $('#dict-pop');
dictPopEl.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') clearTimeout(popCloseTimer); });
dictPopEl.addEventListener('pointerleave', e => {
  if (e.pointerType !== 'touch') {
    scheduleCloseSubDictPop();
    if (!subPopPinned) scheduleCloseDictPop();
  }
});
// Click or Shift+Hover Nested Lookup inside Monolingual Definitions (no accidental passive popups!)
dictPopEl.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  const mTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
  if (!mTok) return;
  hoveredMonoTokEl = mTok;
  if (e.shiftKey) {
    clearTimeout(subPopCloseTimer);
    clearTimeout(subPopHoverTimer);
    openSubDictPop(mTok, false);
  }
});
dictPopEl.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  const mTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
  if (mTok) {
    hoveredMonoTokEl = mTok;
    if (e.shiftKey && (!subPopOpen || subPopAnchorEl !== mTok)) {
      openSubDictPop(mTok, false);
    }
  } else if (hoveredMonoTokEl) {
    hoveredMonoTokEl = null;
  }
}, { passive: true });
dictPopEl.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const mTok = e.target.closest('.dict-mono-tok[data-word]');
  if (!mTok) return;
  if (e.relatedTarget && mTok.contains(e.relatedTarget)) return;
  if (hoveredMonoTokEl === mTok) hoveredMonoTokEl = null;
  clearTimeout(subPopHoverTimer);
  scheduleCloseSubDictPop();
});
dictPopEl.addEventListener('click', e => {
  e.stopPropagation(); // Prevent detached re-rendered More/Tag buttons from bubbling to document and closing the popup!
  if (e.target.closest('[data-pop-close]')) { closeDictPop(true); return; }
  if (e.target.closest('[data-pop-back]')) { popBackDictPop(); return; }
  const compChip = e.target.closest('[data-pop-comp-word]');
  if (compChip) {
    const cw = compChip.dataset.popCompWord || '';
    const cr = compChip.dataset.popCompRead || '';
    if (cw) drillIntoDictPop(cw, cr, popMeta?.ctxInfo?.sentence || '');
    return;
  }
  if (e.target.closest('[data-pop-flag]')) {
    if (popMeta) {
      popMeta.flagOpen = !popMeta.flagOpen;
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
  const flagCat = e.target.closest('[data-pop-flag-cat]');
  if (flagCat && popMeta) {
    const category = flagCat.dataset.popFlagCat || 'wrong_word';
    const topE = (popData && popData[0]) || {};
    const ctx = popMeta.ctxInfo || {};
    popMeta.flagOpen = false;
    popMeta.flagSent = true;
    renderDictPop();
    api('/api/dict/flag', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category,
        surface: ctx.surf || ctx.word || popWord || '',
        word: topE.word || popWord || '',
        lemma: ctx.lemma || topE.word || '',
        reading: topE.reading || ctx.read || '',
        sentence: ctx.sentence || '',
        anime_id: currentTrack?.anime?.id || '',
        ep_id: currentTrack?.ep?.id || '',
      }),
    }).catch(() => {});
    return;
  }
  const monoTokClick = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
  if (monoTokClick) {
    openSubDictPop(monoTokClick, true);
    return;
  }
  if (e.target.closest('[data-pop-mono-more]')) {
    popMonoDictsOpen = !popMonoDictsOpen;
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  if ((e.target.closest('[data-pop-dict]') || e.target.closest('.dict-word')) && popWord && typeof openInDictStudio === 'function') {
    const rd = (popData && popData[0] && popData[0].reading) || '';
    const w = (popData && popData[0] && popData[0].word) || popWord;
    closeDictPop(false);
    if (typeof closeClipPop === 'function' && clipPopOpen) closeClipPop();
  if (typeof stopActiveCardArtifact === 'function') stopActiveCardArtifact();
    openInDictStudio(w, rd);
    return;
  }
  const mineBtn = e.target.closest('[data-pop-mine]');
  if (mineBtn && popWord) { mineDictLookup(mineBtn); return; }
  const dmBtn = e.target.closest('[data-pop-dm]');
  if (dmBtn && popWord) { openDmSharePop(dmBtn, { word: popWord }, `Word 「${popWord}」`); return; }
  const pickCand = e.target.closest('[data-pop-pick-idx]');
  if (pickCand && Array.isArray(popData) && popData.length > 1) {
    const idx = Number(pickCand.dataset.popPickIdx);
    if (idx > 0 && idx < popData.length) {
      const next = popData.slice();
      const [picked] = next.splice(idx, 1);
      next.unshift(picked);
      popData = next;
      if (picked && picked.word) popWord = picked.word;
      popExpanded = false;
      popMonoIdx = -1;
      popEnRevealed = false;
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
  const pickMono = e.target.closest('[data-pop-mono-idx]');
  if (pickMono) {
    popMonoIdx = Number(pickMono.dataset.popMonoIdx) || 0;
    closeSubDictPop();
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  const more = e.target.closest('[data-pop-more]');
  if (more) {
    popExpanded = !popExpanded;
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  const revEn = e.target.closest('[data-pop-reveal-en]');
  if (revEn) {
    const wasExpanded = popExpanded;
    popEnRevealed = !popEnRevealed;
    if (!popEnRevealed) popExpanded = false;
    const inner = $('#dict-pop [data-dict-flip-inner]');
    if (inner) {
      inner.classList.toggle('flipped', popEnRevealed);
      syncFlipCardHeight(inner);
      if (!popEnRevealed && wasExpanded) {
        setTimeout(() => {
          if (!popEnRevealed && !popExpanded) {
            inner.querySelector('.back .dict-more')?.remove();
            const mb = inner.querySelector('.back [data-pop-more]');
            if (mb) mb.textContent = 'More ▾';
          }
        }, 260);
      }
    } else {
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
  const ctxBtn = e.target.closest('[data-pop-ctx]');
  if (ctxBtn) { toggleContextualDict(); return; }
  const stBtn = e.target.closest('[data-set-st]');
  if (stBtn && popWord) {
    const st = stBtn.dataset.setSt;
    const targetW = getActivePopWord();
    setWordStatus(targetW, st);
    if (isTouchMobile()) {
      const lbl = st === 'known' ? 'Known' : (st === 'learning' ? 'Learning' : (st === 'ignore' ? 'Ignored' : 'Unknown'));
      toast(`${targetW} → ${lbl}`);
    }
    return;
  }
});
const pipSubTabEl = $('#pip-sub-tab');
if (pipSubTabEl) {
  pipSubTabEl.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') clearTimeout(popCloseTimer); });
  pipSubTabEl.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch' && !$('#pip-dict-body')?.hidden) scheduleCloseDictPop(); });
  pipSubTabEl.addEventListener('click', e => {
    if (e.target.closest('[data-pop-close]')) { e.stopPropagation(); closeDictPop(true); return; }
    const pipCompChip = e.target.closest('[data-pop-comp-word]');
    if (pipCompChip) {
      e.stopPropagation();
      const cw = pipCompChip.dataset.popCompWord || '';
      const cr = pipCompChip.dataset.popCompRead || '';
      if (cw) drillIntoDictPop(cw, cr, popMeta?.ctxInfo?.sentence || '');
      return;
    }
    if (e.target.closest('[data-pop-flag]')) {
      e.stopPropagation();
      if (popMeta) { popMeta.flagOpen = !popMeta.flagOpen; renderDictPop(); }
      return;
    }
    const pipFlagCat = e.target.closest('[data-pop-flag-cat]');
    if (pipFlagCat && popMeta) {
      e.stopPropagation();
      const category = pipFlagCat.dataset.popFlagCat || 'wrong_word';
      const topE = (popData && popData[0]) || {};
      const ctx = popMeta.ctxInfo || {};
      popMeta.flagOpen = false;
      popMeta.flagSent = true;
      renderDictPop();
      api('/api/dict/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          surface: ctx.surf || ctx.word || popWord || '',
          word: topE.word || popWord || '',
          lemma: ctx.lemma || topE.word || '',
          reading: topE.reading || ctx.read || '',
          sentence: ctx.sentence || '',
          anime_id: currentTrack?.anime?.id || '',
          ep_id: currentTrack?.ep?.id || '',
        }),
      }).catch(() => {});
      return;
    }
    if (e.target.closest('[data-pop-dict]') && popWord && typeof openInDictStudio === 'function') {
      e.stopPropagation();
      const rd = (popData && popData[0] && popData[0].reading) || '';
      const w = (popData && popData[0] && popData[0].word) || popWord;
      closeDictPop(false);
      openInDictStudio(w, rd);
      return;
    }
    const mineBtn = e.target.closest('[data-pop-mine]');
    if (mineBtn && popWord) { e.stopPropagation(); mineDictLookup(mineBtn); return; }
    const dmBtn = e.target.closest('[data-pop-dm]');
    if (dmBtn && popWord) { e.stopPropagation(); openDmSharePop(dmBtn, { word: popWord }, `Word 「${popWord}」`); return; }
    const pickCand = e.target.closest('[data-pop-pick-idx]');
    if (pickCand && Array.isArray(popData) && popData.length > 1) {
      e.stopPropagation();
      const idx = Number(pickCand.dataset.popPickIdx);
    if (idx > 0 && idx < popData.length) {
      const next = popData.slice();
      const [picked] = next.splice(idx, 1);
      next.unshift(picked);
      popData = next;
      if (picked && picked.word) popWord = picked.word;
      popExpanded = false;
      popMonoIdx = -1;
      popMonoDictsOpen = false;
      popEnRevealed = false;
      closeSubDictPop();
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
    if (e.target.closest('[data-pop-back]')) { e.stopPropagation(); popBackDictPop(); return; }
    const monoTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
    if (monoTok) { e.stopPropagation(); openSubDictPop(monoTok, true); return; }
    const monoMore = e.target.closest('[data-pop-mono-more]');
    if (monoMore) { e.stopPropagation(); popMonoDictsOpen = !popMonoDictsOpen; renderDictPop(); return; }
    const pickMono = e.target.closest('[data-pop-mono-idx]');
    if (pickMono) {
      e.stopPropagation();
      popMonoIdx = Number(pickMono.dataset.popMonoIdx) || 0;
      renderDictPop();
      return;
    }
    const more = e.target.closest('[data-pop-more]');
    if (more) { e.stopPropagation(); popExpanded = !popExpanded; renderDictPop(); return; }
    const revEn = e.target.closest('[data-pop-reveal-en]');
    if (revEn) {
      e.stopPropagation();
      const wasExpanded = popExpanded;
      popEnRevealed = !popEnRevealed;
      if (!popEnRevealed) popExpanded = false;
      const inner = $('#pip-dict-body [data-dict-flip-inner]');
      if (inner) {
        inner.classList.toggle('flipped', popEnRevealed);
        syncFlipCardHeight(inner);
        if (!popEnRevealed && wasExpanded) {
          setTimeout(() => {
            if (!popEnRevealed && !popExpanded) {
              inner.querySelector('.back .dict-more')?.remove();
              const mb = inner.querySelector('.back [data-pop-more]');
              if (mb) mb.textContent = 'More ▾';
            }
          }, 260);
        }
      } else {
        renderDictPop();
      }
      return;
    }
    const ctxBtn = e.target.closest('[data-pop-ctx]');
    if (ctxBtn) { e.stopPropagation(); toggleContextualDict(); return; }
    const stBtn = e.target.closest('[data-set-st]');
    if (stBtn && popWord) { e.stopPropagation(); setWordStatus(getActivePopWord(), stBtn.dataset.setSt); return; }
  });
}
const dictSubPopEl = $('#dict-sub-pop');
if (dictSubPopEl) {
  dictSubPopEl.addEventListener('pointerenter', () => {
    clearTimeout(subPopCloseTimer);
    clearTimeout(popCloseTimer);
  });
  dictSubPopEl.addEventListener('pointerleave', () => {
    scheduleCloseSubDictPop();
    if (!subPopPinned) scheduleCloseDictPop();
  });
  dictSubPopEl.addEventListener('click', e => {
    e.stopPropagation();
    const top = (Array.isArray(subPopData) && subPopData[0]) || null;
    const targetW = (top && top.word) ? top.word : subPopWord;
    const targetRd = (top && top.reading) || '';
    if (e.target.closest('[data-sub-close]')) { closeSubDictPop(); return; }
    if (e.target.closest('[data-sub-dict]') && targetW && typeof openInDictStudio === 'function') {
      closeDictPop(false);
      if (typeof closeClipPop === 'function' && clipPopOpen) closeClipPop();
      if (typeof stopActiveCardArtifact === 'function') stopActiveCardArtifact();
      openInDictStudio(targetW, targetRd);
      return;
    }
    const dmBtn = e.target.closest('[data-sub-dm]');
    if (dmBtn && targetW) { openDmSharePop(dmBtn, { word: targetW }, `Word 「${targetW}」`); return; }
    const mineBtn = e.target.closest('[data-sub-mine]');
    if (mineBtn && targetW && typeof createCardFromDict === 'function') {
      createCardFromDict(targetW, targetRd, null, false, mineBtn);
      return;
    }
    const subMonoTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
    if (subMonoTok) {
      openSubDictPop(subMonoTok, true);
      return;
    }
    if (e.target.closest('[data-sub-mono-more]')) {
      subPopMonoDictsOpen = !subPopMonoDictsOpen;
      renderSubDictPop();
      return;
    }
    const pickMono = e.target.closest('[data-sub-mono-idx]');
    if (pickMono) {
      subPopMonoIdx = Number(pickMono.dataset.subMonoIdx) || 0;
      renderSubDictPop();
      return;
    }
    if (e.target.closest('[data-sub-more]')) {
      subPopExpanded = !subPopExpanded;
      renderSubDictPop();
      return;
    }
    if (e.target.closest('[data-sub-reveal-en]')) {
      subPopEnRevealed = !subPopEnRevealed;
      if (!subPopEnRevealed) subPopExpanded = false;
      const inner = $('#dict-sub-pop [data-sub-flip-inner]');
      if (inner) {
        inner.classList.toggle('flipped', subPopEnRevealed);
        syncFlipCardHeight(inner);
      } else {
        renderSubDictPop();
      }
      return;
    }
    const stBtn = e.target.closest('[data-sub-st]');
    if (stBtn && targetW) {
      setWordStatus(targetW, stBtn.dataset.subSt);
      renderSubDictPop();
      if (popOpen) renderDictPop();
      return;
    }
  });
}

document.addEventListener('click', e => {
  if (popOpen && !e.target.closest('#dict-pop') && !e.target.closest('#dict-sub-pop') && !e.target.closest('#pip-dict-body') && !e.target.closest('.tok') && !e.target.closest('#dm-share-pop')) {
    closeDictPop(true);
  }
  const epPop = $('#ep-syn-pop');
  if (epPop && !epPop.hidden && !e.target.closest('#ep-syn-pop') && !e.target.closest('[data-ep-syn]') && !e.target.closest('[data-rail-syn]')) {
    closeEpisodeSynopsisPop();
  }
});

/* ================= FEEDBACK BIN ================= */
let fbCategory = 'bug';
let fbIsAdmin = false;
function renderFeedbackList(items) {
  const list = $('#fb-list');
  if (!items || !items.length) {
    list.innerHTML = `<div style="text-align:center;padding:18px 8px;font-size:12.5px;color:var(--faint)">No notes in the bin yet.</div>`;
    return;
  }
  list.innerHTML = items.map(it => {
    const dt = it.created_at ? new Date(it.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const cat = it.category || 'note';
    return `
      <div class="fb-item${it.resolved ? ' resolved' : ''}">
        <div class="fb-item-hd">
          <span class="fb-tag ${esc(cat)}">${esc(cat)}</span>
          <strong style="color:var(--text)">${esc(it.author_name || it.username || 'User')}</strong>
          <span>${esc(dt)}</span>
          ${it.page ? `<span style="opacity:.75">· ${esc(it.page)}</span>` : ''}
          <span class="sp"></span>
          ${fbIsAdmin ? `<button class="icon-btn" data-fb-res="${esc(it.id)}" title="${it.resolved ? 'Reopen' : 'Mark resolved'}" style="width:24px;height:24px;font-size:12px">${it.resolved ? '↺' : '✓'}</button>` : ''}
          <button class="icon-btn" data-fb-del="${esc(it.id)}" title="Delete" style="width:24px;height:24px;font-size:13px">×</button>
        </div>
        <div class="fb-item-txt">${esc(it.text || '')}</div>
      </div>`;
  }).join('');
}
async function openFeedbackModal() {
  const dev = `${curTab} · ${window.innerWidth}×${window.innerHeight}`;
  $('#fb-ctx-hint').textContent = dev;
  $('#fb-modal').hidden = false;
  setTimeout(() => $('#fb-text')?.focus(), 40);
  try {
    const res = await api('/api/feedback');
    fbIsAdmin = !!res.is_admin;
    $('#fb-title').textContent = fbIsAdmin ? 'Feedback Bin (All Users)' : 'Feedback Bin';
    renderFeedbackList(res.items || []);
  } catch (e) { toast(e.message, true); }
}
$('#b-feedback').onclick = openFeedbackModal;
$('#fb-close').onclick = () => { $('#fb-modal').hidden = true; };
$('#fb-modal').addEventListener('click', e => { if (e.target === $('#fb-modal')) $('#fb-modal').hidden = true; });
$('#fb-text').addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); $('#fb-send').click(); }
});
$('#fb-cats').addEventListener('click', e => {
  const b = e.target.closest('[data-fb-cat]');
  if (!b) return;
  fbCategory = b.dataset.fbCat;
  $$('#fb-cats .fb-cat').forEach(x => x.classList.toggle('on', x === b));
});
$('#fb-send').onclick = async () => {
  const text = $('#fb-text').value.trim();
  if (!text) { toast('Write a quick note first', true); return; }
  const btn = $('#fb-send'); btn.disabled = true;
  try {
    const page = `${curTab} (${window.innerWidth}x${window.innerHeight})`;
    const res = await api('/api/feedback', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: fbCategory, text, page })
    });
    $('#fb-text').value = '';
    renderFeedbackList(res.items || []);
    toast('Dropped in Feedback Bin!');
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
};
$('#fb-list').addEventListener('click', async e => {
  const resBtn = e.target.closest('[data-fb-res]');
  if (resBtn) {
    try {
      const r = await api(`/api/feedback/${encodeURIComponent(resBtn.dataset.fbRes)}`, { method: 'PUT' });
      renderFeedbackList(r.items || []);
    } catch (err) { toast(err.message, true); }
    return;
  }
  const delBtn = e.target.closest('[data-fb-del]');
  if (delBtn) {
    try {
      const r = await api(`/api/feedback/${encodeURIComponent(delBtn.dataset.fbDel)}`, { method: 'DELETE' });
      renderFeedbackList(r.items || []);
    } catch (err) { toast(err.message, true); }
  }
});

// Vocab export & import in Settings
$('#s-vocab-exp').onclick = () => { window.location.href = '/api/vocab/export?format=json'; };
$('#s-vocab-imp').onclick = () => $('#vocab-file-input').click();
$('#vocab-file-input').onchange = async e => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try {
    const text = await f.text();
    const res = await api('/api/vocab/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, status: 'known' }) });
    loadVocabFromState(res.vocab, res.vocab_rev);
    refreshVocabHighlights();
    toast(`Imported ${res.imported} words`);
  } catch (err) { toast(err.message, true); }
};

// Dock scrub & controls (works in BOTH Audio-Only mode AND background playback!)
const scrub = $('#d-scrub');
function seekAt(e) {
  const r = scrub.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  if (isDockShowingYt()) {
    const dur = safeYtDuration();
    if (dur > 0) {
      ytAdapter.seek(frac * dur);
      syncYtSubtitles(true);
    }
    updateLiveTimers();
    return;
  }
  const dur = safeLocalDuration();
  if (!(dur > 0)) return;
  if (safeSeekLocal(frac * dur)) {
    syncSubtitleToAudio(true);
    updateLiveTimers();
  }
}
let scrubbing = false;
scrub.addEventListener('pointerdown', e => { scrubbing = true; scrub.setPointerCapture(e.pointerId); seekAt(e); });
scrub.addEventListener('pointermove', e => { if (scrubbing) seekAt(e); });
scrub.addEventListener('pointerup', () => {
  scrubbing = false;
  if (isDockShowingYt()) saveYtProgress(false, false);
  else saveTrackProgress(false, false);
});

$('#d-play').onclick = () => {
  if (isDockShowingYt()) {
    ytAdapter.toggle();
    setTimeout(renderDock, 120);
    return;
  }
  togglePlayPause();
};
const openActiveDockPlayer = () => {
  if (isDockShowingYt()) {
    if (curTab !== 'yt-play') setTab('yt-play');
  } else if (currentTrack && curTab !== 'subs') {
    setTab('subs');
  }
};
$('#d-thumb').onclick = openActiveDockPlayer;
$('#d-title').onclick = openActiveDockPlayer;
if ($('#d-time')) $('#d-time').onclick = openActiveDockPlayer;
$('#d-prev').onclick = () => playQueueIndex(queueIdx - 1);
$('#d-next').onclick = () => playQueueIndex(queueIdx + 1);
$('#d-speed').onclick = () => { speedIdx = (speedIdx + 1) % SPEEDS.length; audio.playbackRate = SPEEDS[speedIdx]; renderDock(); };

// Bulk upload modal & global drop
$('#bu-target').onchange = renderBulkPreview;
$('#bu-cancel').onclick = () => { $('#bulk-modal').hidden = true; };
$('#bulk-modal').addEventListener('click', e => { if (e.target === $('#bulk-modal')) $('#bulk-modal').hidden = true; });
$('#bu-pick-files').onclick = () => $('#bu-files-input').click();
$('#bu-pick-folder').onclick = () => $('#bu-folder-input').click();
$('#bu-files-input').onchange = e => { pendingBulkFiles = [...pendingBulkFiles, ...e.target.files]; e.target.value = ''; renderBulkPreview(); };
$('#bu-folder-input').onchange = e => { pendingBulkFiles = [...pendingBulkFiles, ...e.target.files]; e.target.value = ''; renderBulkPreview(); };
$('#bu-start').onclick = runBulkUpload;
const buDrop = $('#bu-drop');
buDrop.addEventListener('dragover', e => { e.preventDefault(); buDrop.classList.add('over'); });
buDrop.addEventListener('dragleave', () => buDrop.classList.remove('over'));
buDrop.addEventListener('drop', e => { e.preventDefault(); buDrop.classList.remove('over'); if (e.dataTransfer.files.length) { pendingBulkFiles = [...pendingBulkFiles, ...e.dataTransfer.files]; renderBulkPreview(); } });

let dragDepth = 0;
function clearDropVeil() { dragDepth = 0; $('#drop-veil').hidden = true; }
window.addEventListener('dragenter', e => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  if (curTab !== 'seed' || !engineUnlocked) return;
  dragDepth++;
  if ($('#bulk-modal').hidden) $('#drop-veil').hidden = false;
});
window.addEventListener('dragover', e => { if (curTab === 'seed' && engineUnlocked && e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) $('#drop-veil').hidden = true; });
window.addEventListener('dragend', clearDropVeil);
$('#drop-veil').addEventListener('click', clearDropVeil);
window.addEventListener('drop', e => {
  clearDropVeil();
  if (curTab !== 'seed' || !engineUnlocked) return;
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  const torrents = files.filter(f => f.name.toLowerCase().endsWith('.torrent'));
  if (torrents.length) {
    importTorrentFiles(torrents);
    return;
  }
  if (!$('#bulk-modal').hidden) return;
  openBulkModal('auto', files);
});

// Add anime modal (Engine-only)
$('#am-cancel').onclick = () => { $('#add-modal').hidden = true; };
$('#add-modal').addEventListener('click', e => { if (e.target === $('#add-modal')) $('#add-modal').hidden = true; });
$('#am-ok').onclick = async () => {
  const title = $('#am-title').value.trim(); if (!title) return;
  try {
    const media_type = $('#am-type') ? $('#am-type').value : 'anime';
    const res = await api('/api/anime', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, jp_title: $('#am-jp').value.trim(), media_type }) });
    state.library = res.library;
    $('#am-title').value = ''; $('#am-jp').value = ''; $('#add-modal').hidden = true;
    renderAll();
    if (curTab === 'seed' && typeof refreshSeedStatus === 'function') {
      refreshSeedStatus();
    }
    toast(`Created media "${title}"`);
  } catch (err) { toast(err.message || 'Could not create media', true); }
};

if ($('#s-open-profile-hub')) {
  $('#s-open-profile-hub').onclick = () => {
    if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
    if (typeof profFold !== 'undefined') profFold = 'stats';
    if (typeof profDeepTab !== 'undefined') profDeepTab = 'history';
    setTab('profile');
  };
}
// Production Settings Page (4 Tabs + Built-in vs Toggl Tracking + Accounts + Onboarding)
$('#brand-home').onclick = () => {
  if (curTab === 'yt') {
    if (ytCat !== 'foryou' || ytChannelView || ytSearchResults !== null) {
      ytCat = 'foryou';
      ytChannelView = null;
      ytSearchResults = null;
      const inp = $('#yt-url'); if (inp) inp.value = '';
      renderYtGrid();
    }
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
    return;
  }
  if (curTab === 'yt-play') {
    setTab('yt');
    return;
  }
  if (curTab === 'anime') {
    let changed = false;
    if (selectedAnimeId) { selectedAnimeId = null; changed = true; }
    if (typeof animeSearchQuery !== 'undefined' && animeSearchQuery) {
      animeSearchQuery = '';
      if ($('#anime-q')) $('#anime-q').value = '';
      changed = true;
    }
    if (changed) renderAnimeView();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
    return;
  }
  if (curTab === 'subs') {
    selectedAnimeId = null;
    setTab('anime');
    return;
  }
  const target = window.lastWatchHub === 'yt' ? 'yt' : 'anime';
  if (target === 'anime') selectedAnimeId = null;
  setTab(target);
};
$('#b-set').onclick = () => setTab(curTab === 'settings' ? (lastNonSubTab === 'settings' ? 'yt' : lastNonSubTab) : 'settings');
$('#set-tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-set-tab]');
  if (!b) return;
  const t = b.dataset.setTab;
  $$('#set-tabs .set-tab').forEach(x => x.classList.toggle('on', x === b));
  $$('#pop [data-set-pane]').forEach(x => { x.hidden = x.dataset.setPane !== t; });
  if (t === 'account') renderHistoryView();
  if (curTab === 'settings' && typeof syncRouteUrl === 'function') syncRouteUrl('replace');
});
let selectedTrackMode = 'builtin';
$('#s-track-seg').addEventListener('click', e => {
  const b = e.target.closest('[data-track-mode]');
  if (!b) return;
  selectedTrackMode = b.dataset.trackMode;
  state.config.tracking_mode = selectedTrackMode;
  $$('#s-track-seg .seg-btn').forEach(x => x.classList.toggle('on', x === b));
  $('#s-builtin-note').hidden = selectedTrackMode === 'toggl';
  $('#s-toggl-fields').hidden = selectedTrackMode !== 'toggl';
});
$('#s-connect').onclick = async () => {
  const btn = $('#s-connect'); btn.disabled = true;
  try {
    const res = await api('/api/toggl/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: $('#s-token').value.trim() || null }) });
    state.config = res.config; $('#s-token').value = '';
    const t = res.toggl;
    $('#s-toggl-status').innerHTML = `<span style="color:var(--g2)">${esc(t.fullname || t.email)}</span>`;
    populateWsProj(t.workspaces, t.projects, state.config.toggl_workspace_id || t.default_workspace_id, state.config.toggl_project_id);
    syncSettingsUI(); updateGoalBar(); toast('Toggl connected');
  } catch (e) { $('#s-toggl-status').innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
  finally { btn.disabled = false; }
};
$('#s-ws').onchange = async () => {
  const wid = Number($('#s-ws').value); if (!wid) return;
  const res = await api(`/api/toggl/projects?workspace_id=${wid}`);
  populateWsProj(togglWorkspaces, res.projects, wid, null);
};
$('#s-save').onclick = async () => {
  const ws = $('#s-ws'), pr = $('#s-proj'), wid = ws.value ? Number(ws.value) : null, pid = pr.value ? Number(pr.value) : null;
  const activeTm = ($('#s-track-seg .seg-btn.on')?.dataset.trackMode) || 'builtin';
  const res = await api('/api/config', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tracking_mode: activeTm,
      prefs: userPrefs,
      toggl_api_token: $('#s-token').value.trim() || null,
      gemini_api_key: $('#s-gemini').value.trim() || null,
      jimaku_api_key: ($('#s-jimaku')?.value || '').trim() || null,
      cloud_sync_url: $('#s-cloud-url').value.trim(),
      cloud_sync_secret: $('#s-cloud-sec').value.trim() || null,
      toggl_workspace_id: wid, toggl_workspace_name: wid ? ws.options[ws.selectedIndex]?.text || '' : '',
      toggl_project_id: pid, clear_toggl_project: !pid, toggl_project_name: pid ? pr.options[pr.selectedIndex]?.text || '' : '',
      toggl_tags: $('#s-tags').value.split(',').map(s => s.trim()).filter(Boolean),
      toggl_tag_anime: $('#s-tag-anime').checked, toggl_auto_sync: $('#s-auto').checked,
      toggl_min_seconds: Number($('#s-min').value) || 5, daily_goal_minutes: Number($('#s-goal').value) || 60,
      anki: typeof collectAnkiConfigFromUI === 'function' ? collectAnkiConfigFromUI() : undefined
    })
  });
  state.config = res.config; $('#s-token').value = ''; $('#s-gemini').value = ''; if ($('#s-jimaku')) $('#s-jimaku').value = ''; $('#s-cloud-sec').value = ''; syncSettingsUI(); updateGoalBar(); toast('Settings saved');
};
$('#s-open-root').onclick = () => api('/api/open-media-root', { method: 'POST' });
$('#s-rescan').onclick = async () => { state.library = (await api('/api/rescan', { method: 'POST' })).library; renderAll(); toast('Rescanned'); };

// Curated & User-Imported Monolingual Dictionaries Manager (MDX / Yomitan .zip)
let sDictLoadedAt = 0;
function renderSettingsDictionaries(data) {
  const listEl = $('#s-dict-list');
  const sumEl = $('#s-dict-summary');
  if (!listEl || !sumEl) return;
  const dicts = Array.isArray(data?.dictionaries) ? data.dictionaries : [];
  const fb = Number(data?.fallback_wiktionary_entries || 0);
  const enabledCount = dicts.filter(d => d.enabled).length;
  const totalEntries = dicts.filter(d => d.enabled).reduce((a, d) => a + (Number(d.entry_count) || 0), 0);
  if (!dicts.length) {
    sumEl.textContent = fb > 0
      ? `Using fallback Wiktionary (${fb.toLocaleString()} entries). Import a Yomitan .zip or MDict .mdx dictionary.`
      : 'No monolingual dictionaries installed yet. Import a Yomitan .zip or MDict .mdx dictionary.';
    listEl.innerHTML = '';
    return;
  }
  sumEl.textContent = `${enabledCount}/${dicts.length} active · ${totalEntries.toLocaleString()} curated entries${fb > 0 ? ` (+ ${fb.toLocaleString()} Wiktionary fallback)` : ''}`;
  const builtinIds = new Set(['sankoku8', 'meikyo3', 'smk8', 'daijisen', 'daijirin4', 'reikai9']);
  listEl.innerHTML = dicts.map(d => {
    const isBuiltin = builtinIds.has(d.id);
    const fmt = (d.format || 'dict').replace('yomitan_zip', 'Yomitan').toUpperCase();
    return `
    <div class="sdict-row" data-sdict-id="${esc(d.id)}">
      <div class="sdict-meta">
        <div class="sdict-title">
          <span>${esc(d.full_name || d.short_name || d.id)}</span>
          <span class="sdict-badge">${esc(d.short_name || d.id)}</span>
          <span class="sdict-badge">${esc(fmt)}</span>
        </div>
        <div class="sdict-sub">${(Number(d.entry_count) || 0).toLocaleString()} entries</div>
      </div>
      <div class="sdict-acts">
        ${isBuiltin ? '' : `<button type="button" class="sdict-del" data-sdict-del="${esc(d.id)}" title="Remove dictionary">×</button>`}
        <button type="button" class="sw${d.enabled ? ' on' : ''}" data-sdict-toggle="${esc(d.id)}" data-enabled="${d.enabled ? '1' : '0'}" title="Enable or disable"></button>
      </div>
    </div>
  `;
  }).join('');
}
async function loadSettingsDictionaries(force = false) {
  if (!force && Date.now() - sDictLoadedAt < 2500 && $('#s-dict-list')?.children.length) return;
  try {
    const data = await api('/api/dictionaries');
    sDictLoadedAt = Date.now();
    renderSettingsDictionaries(data);
  } catch (e) {
    if ($('#s-dict-summary')) $('#s-dict-summary').textContent = 'Dictionary engine still loading…';
  }
}
if ($('#s-dict-list')) {
  $('#s-dict-list').addEventListener('click', async e => {
    const tog = e.target.closest('[data-sdict-toggle]');
    if (tog) {
      const id = tog.dataset.sdictToggle;
      const next = tog.dataset.enabled !== '1';
      tog.disabled = true;
      try {
        const res = await api('/api/dictionaries/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, enabled: next }),
        });
        dictClientCache.clear();
        renderSettingsDictionaries(res);
      } catch (err) { toast(err.message || 'Toggle failed'); }
      finally { tog.disabled = false; }
      return;
    }
    const del = e.target.closest('[data-sdict-del]');
    if (del) {
      const id = del.dataset.sdictDel;
      del.disabled = true;
      try {
        const res = await api(`/api/dictionaries/${encodeURIComponent(id)}`, { method: 'DELETE' });
        dictClientCache.clear();
        renderSettingsDictionaries(res);
        toast('Dictionary removed');
      } catch (err) { toast(err.message || 'Delete failed'); }
      finally { del.disabled = false; }
    }
  });
}
if ($('#s-dict-import-btn') && $('#s-dict-file')) {
  $('#s-dict-import-btn').onclick = () => $('#s-dict-file').click();
  $('#s-dict-file').onchange = async () => {
    const file = $('#s-dict-file').files?.[0];
    $('#s-dict-file').value = '';
    if (!file) return;
    const btn = $('#s-dict-import-btn');
    btn.disabled = true;
    const oldTxt = btn.textContent;
    btn.textContent = 'Importing…';
    try {
      const buf = await file.arrayBuffer();
      const headers = {};
      const acct = activeClientAccountId || '';
      if (acct) headers['X-Sango-Account'] = acct;
      const r = await fetch(`/api/dictionaries/import?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers,
        body: buf,
      });
      const res = await r.json();
      if (!r.ok) throw new Error(res.error || 'Import failed');
      dictClientCache.clear();
      renderSettingsDictionaries(res);
      toast(`Imported ${res.imported?.full_name || res.imported?.short_name || file.name} (${(res.imported?.entry_count || 0).toLocaleString()} entries)`);
    } catch (err) {
      toast(err.message || 'Dictionary import failed');
    } finally {
      btn.disabled = false;
      btn.textContent = oldTxt;
    }
  };
}
$('#s-switch-acct').onclick = () => { openAccountsModal(); };
$('#s-rerun-ob').onclick = () => { openOnboardingWizard(); };

// Crunchyroll Profile Sign-In Gate + Netflix Mid-Screen PIN + Anime/Live-Action Profile Studio
const CR_DEFAULT_BG = 'https://static.tvmaze.com/uploads/images/original_untouched/469/1173039.jpg';
const CR_HEADINGS = [
  "Who's diving in today?",
  "Who's going on an adventure?",
  "Who's chasing new horizons?",
  "Who's stepping into another world?",
  "Ready to immerse?",
  "Whose journey continues?",
  "Who's tuning in today?",
  "One more episode, one more word.",
  "Who's exploring beyond the horizon?",
  "Who's growing today?",
  "Where are we drifting today?",
  "Who's listening closely today?",
  "Who's turning the next page?",
  "Whose world are we stepping into?",
  "Ready for the next horizon?",
  "Who's soaking it all in?"
];
let crCurrentHeading = CR_HEADINGS[0];
function pickNextCrHeading() {
  const pool = CR_HEADINGS.filter(h => h !== crCurrentHeading);
  crCurrentHeading = pool[Math.floor(Math.random() * pool.length)] || CR_HEADINGS[0];
  return crCurrentHeading;
}
let pendingLoginAcctId = null;
let pendingPinPurpose = 'login'; // 'login' | 'edit'
let pendingEditPinVerified = '';
let regAvatarColor = '#F59E0B';
let acctWelcomeMode = false;
let crManageMode = false;
let crActiveStage = 'pick'; // 'pick' | 'pin' | 'edit'
let crBgSlot = 'a';
let crBgCurUrl = '';
let profileCatalog = null;
let profileSearchResults = null;
let crPkTab = 'avatars'; // 'avatars' | 'backgrounds'
let crPkCat = 'all';     // 'all' | 'anime' | 'live_action'
let crEditMode = 'create'; // 'create' | 'edit'
let crEditingAcctId = null;
let crDraftAvatar = '';
let crDraftBg = '';
let crSearchTimer = 0;

let crBgHoverTimer = 0;
let crBgGen = 0;

function setCrBackdrop(url, immediate = false) {
  const target = (url || '').trim() || CR_DEFAULT_BG;
  clearTimeout(crBgHoverTimer);
  if (target === crBgCurUrl) return;
  const gen = ++crBgGen;
  const applyBg = () => {
    if (gen !== crBgGen) return;
    crBgCurUrl = target;
    const nextSlot = crBgSlot === 'a' ? 'b' : 'a';
    const curEl = $('#cr-bg-' + crBgSlot);
    const nxtEl = $('#cr-bg-' + nextSlot);
    if (!nxtEl || !curEl) return;
    nxtEl.style.backgroundImage = `url("${target.replace(/"/g, '\\"')}")`;
    requestAnimationFrame(() => {
      if (gen !== crBgGen) return;
      nxtEl.classList.add('on');
      curEl.classList.remove('on');
      crBgSlot = nextSlot;
    });
  };
  if (immediate) {
    applyBg();
    return;
  }
  const img = new Image();
  img.onload = applyBg;
  img.onerror = applyBg;
  img.src = target;
}

function scheduleCrBackdrop(url, delayMs = 240) {
  clearTimeout(crBgHoverTimer);
  const target = (url || '').trim() || CR_DEFAULT_BG;
  if (target === crBgCurUrl) return;
  crBgHoverTimer = setTimeout(() => setCrBackdrop(target, false), delayMs);
}

async function ensureProfileCatalog() {
  if (profileCatalog) return profileCatalog;
  try {
    profileCatalog = await api('/api/profiles/catalog');
  } catch {
    profileCatalog = { series: [], backgrounds: [] };
  }
  return profileCatalog;
}

function transitionCrStage(nextStage) {
  const gate = $('#acct-modal');
  const stageEls = {
    pick: $('#cr-stage-pick'),
    pin: $('#cr-stage-pin'),
    edit: $('#cr-stage-edit'),
  };
  const prevEl = stageEls[crActiveStage];
  const nextEl = stageEls[nextStage];
  if (!nextEl) return;
  gate.classList.toggle('pin-blur', nextStage === 'pin');
  gate.classList.toggle('edit-blur', nextStage === 'edit');
  if (prevEl && prevEl !== nextEl && !prevEl.hidden) {
    prevEl.classList.remove('ukabu-in');
    prevEl.classList.add('shizumu-out');
    setTimeout(() => {
      prevEl.hidden = true;
      prevEl.classList.remove('shizumu-out');
      nextEl.hidden = false;
      nextEl.classList.remove('shizumu-out');
      nextEl.classList.add('ukabu-in');
    }, 240);
  } else {
    Object.values(stageEls).forEach(el => { if (el) { el.hidden = el !== nextEl; el.classList.remove('shizumu-out', 'ukabu-in'); } });
    nextEl.classList.add('ukabu-in');
  }
  crActiveStage = nextStage;
}

function renderCrProfilesGrid() {
  const list = state.accounts || [];
  const stage = $('#cr-stage-pick');
  stage.classList.toggle('managing', crManageMode);
  $('#cr-heading').textContent = crManageMode ? 'Manage Profiles' : crCurrentHeading;
  const mbtn = $('#cr-manage-btn');
  mbtn.textContent = crManageMode ? 'DONE' : 'MANAGE PROFILES';
  mbtn.classList.toggle('done', crManageMode);
  $('#cr-logout-btn').hidden = acctWelcomeMode || !state.active_account;

  const lockSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  const pencilSvg = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`;
  const plusSvg = `<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;

  const cards = list.map((a, idx) => {
    const init = (a.display_name || a.username || 'M').trim()[0].toUpperCase();
    const avHtml = a.avatar_url
      ? `<img src="${esc(a.avatar_url)}" alt="" onerror="this.remove();this.parentNode.insertAdjacentHTML('afterbegin','<span class=cr-av-init>${esc(init)}</span>')">`
      : `<span class="cr-av-init">${esc(init)}</span>`;
    const ringStyle = a.avatar_url
      ? `background:#14121E;border-color:${esc(a.avatar_color || '#F59E0B')}`
      : `background:${esc(a.avatar_color || '#F59E0B')}`;
    const rk = computeImmersionRank(a.known_count || 0);
    return `
      <button type="button" class="cr-prof" data-pick-acct="${esc(a.id)}" style="--stagger:${idx * 55}ms">
        <div class="cr-av-ring" style="${ringStyle}">
          ${avHtml}
          <span class="cr-edit-veil">${pencilSvg}</span>
          ${a.has_pin ? `<span class="cr-lock-dot" title="PIN protected">${lockSvg}</span>` : ''}
        </div>
        <span class="cr-prof-name">${esc(a.display_name)}</span>
        <span class="rank-pill" style="--rk-c:${rk.color};margin-top:3px;font-size:10px;padding:1.5px 7px">${esc(rk.jp)} ${esc(rk.sub)} · ${rk.known_count.toLocaleString()}</span>
      </button>`;
  }).join('');

  const addCard = `
    <button type="button" class="cr-prof add-new" id="cr-add-new" style="--stagger:${list.length * 55}ms">
      <div class="cr-av-ring">${plusSvg}</div>
      <span class="cr-prof-name">Add New</span>
    </button>`;

  const gridEl = $('#acct-list');
  const totalTiles = list.length + 1;
  gridEl.dataset.count = String(totalTiles);
  gridEl.classList.toggle('cr-balanced-4', totalTiles === 8);
  gridEl.classList.toggle('cr-balanced-5', totalTiles >= 9);
  gridEl.innerHTML = cards + addCard;
}

function closeAccountsGateAnimated(afterFn = null) {
  const gate = $('#acct-modal');
  if (!gate || gate.hidden) { if (afterFn) afterFn(); return; }
  gate.classList.add('closing');
  setTimeout(() => {
    gate.hidden = true;
    gate.classList.remove('closing', 'pin-blur', 'edit-blur');
    if (afterFn) afterFn();
  }, 390);
}

async function openAccountsModal(welcomeMode = false) {
  acctWelcomeMode = !!welcomeMode;
  crManageMode = false;
  pickNextCrHeading();
  pendingLoginAcctId = null;
  pendingEditPinVerified = '';
  const gate = $('#acct-modal');
  gate.classList.remove('closing', 'pin-blur', 'edit-blur');
  $('#acct-close').hidden = acctWelcomeMode;

  // Refresh latest accounts list so avatars/backdrops stay fresh across browsers
  try {
    const info = await api('/api/accounts');
    if (info?.accounts) state.accounts = info.accounts;
  } catch {}

  const active = state.active_account || (state.accounts || [])[0];
  crBgCurUrl = '';
  setCrBackdrop(active?.background_url || CR_DEFAULT_BG);
  renderCrProfilesGrid();
  crActiveStage = 'pick';
  $('#cr-stage-pick').hidden = false;
  $('#cr-stage-pin').hidden = true;
  $('#cr-stage-edit').hidden = true;
  $('#cr-stage-pick').classList.remove('shizumu-out');
  $('#cr-stage-pick').classList.add('ukabu-in');
  gate.hidden = false;
  ensureProfileCatalog();
}

function openNetflixPinStage(acc, purpose = 'login') {
  pendingLoginAcctId = acc.id;
  pendingPinPurpose = purpose;
  const init = (acc.display_name || acc.username || 'M').trim()[0].toUpperCase();
  const av = $('#nf-pin-av');
  av.style.background = acc.avatar_color || '#F59E0B';
  av.innerHTML = acc.avatar_url
    ? `<img src="${esc(acc.avatar_url)}" alt="" onerror="this.remove();this.parentNode.textContent='${esc(init)}'">`
    : esc(init);
  $('#nf-pin-eyebrow').textContent = `${acc.display_name} · Profile Lock is currently on.`;
  $('#nf-pin-title').textContent = purpose === 'edit'
    ? 'Enter your PIN to edit this profile.'
    : 'Enter your PIN to access this profile.';
  $('#nf-pin-err').textContent = '';
  $('#nf-pin-boxes').hidden = false;
  $('#nf-pin-boxes').classList.remove('err', 'shake');
  $('#nf-pin-custom').hidden = true;
  $('#nf-pin-alt-toggle').textContent = 'Use custom-length PIN';
  $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
  $('#acct-pin-in').value = '';
  setCrBackdrop(acc.background_url || CR_DEFAULT_BG);
  transitionCrStage('pin');
  setTimeout(() => $('#nf-pin-boxes .nf-pin-digit')?.focus(), 300);
}

let pendingEnginePinOnSuccess = null;

function openEnginePinStage(onSuccess = null) {
  pendingLoginAcctId = '__engine__';
  pendingPinPurpose = 'engine';
  pendingEnginePinOnSuccess = typeof onSuccess === 'function' ? onSuccess : null;
  const gate = $('#acct-modal');
  if (!gate) return;
  gate.classList.remove('closing', 'edit-blur');
  gate.classList.add('pin-blur');
  if ($('#acct-close')) $('#acct-close').hidden = false;
  const av = $('#nf-pin-av');
  if (av) {
    av.style.background = '#090A0D';
    av.innerHTML = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#F8FAFC" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`;
  }
  $('#nf-pin-eyebrow').textContent = 'Pipeline Engine · Lock is currently on.';
  $('#nf-pin-title').textContent = 'Enter your PIN to access the Engine.';
  $('#nf-pin-err').textContent = '';
  $('#nf-pin-boxes').hidden = false;
  $('#nf-pin-boxes').classList.remove('err', 'shake');
  $('#nf-pin-custom').hidden = true;
  $('#nf-pin-alt-toggle').textContent = 'Use custom-length PIN';
  $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
  $('#acct-pin-in').value = '';
  $('#cr-stage-pick').hidden = true;
  $('#cr-stage-edit').hidden = true;
  $('#cr-stage-pin').hidden = false;
  $('#cr-stage-pin').classList.remove('shizumu-out');
  $('#cr-stage-pin').classList.add('ukabu-in');
  crActiveStage = 'pin';
  setCrBackdrop('');
  gate.hidden = false;
  setTimeout(() => $('#nf-pin-boxes .nf-pin-digit')?.focus(), 140);
}

async function submitNetflixPin(pinVal) {
  if (!pendingLoginAcctId || !pinVal) return;
  if (pendingPinPurpose === 'engine') {
    try {
      await api('/api/engine/unlock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pinVal })
      });
      engineUnlocked = true;
      if (state) state.engine_unlocked = true;
      const cb = pendingEnginePinOnSuccess;
      pendingEnginePinOnSuccess = null;
      pendingLoginAcctId = null;
      pendingPinPurpose = 'login';
      toast('Pipeline Engine unlocked');
      closeAccountsGateAnimated(() => { if (typeof cb === 'function') cb(); });
    } catch (err) {
      $('#nf-pin-err').textContent = 'Whoops, wrong PIN. Please try again.';
      const boxes = $('#nf-pin-boxes');
      boxes.classList.add('err');
      boxes.classList.remove('shake');
      void boxes.offsetWidth;
      boxes.classList.add('shake');
      setTimeout(() => {
        $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
        if (!boxes.hidden) $('#nf-pin-boxes .nf-pin-digit')?.focus();
        else $('#acct-pin-in')?.select();
      }, 340);
    }
    return;
  }
  const acc = (state.accounts || []).find(a => a.id === pendingLoginAcctId);
  try {
    const res = await api('/api/accounts/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: pendingLoginAcctId, pin: pinVal })
    });
    if (pendingPinPurpose === 'edit' && acc) {
      pendingEditPinVerified = pinVal;
      openProfileEditor(acc);
      return;
    }
    await finishAccountSwitch(`Signed in as ${acc?.display_name || 'profile'}`, res.active_account?.id || pendingLoginAcctId);
  } catch (err) {
    $('#nf-pin-err').textContent = 'Whoops, wrong PIN. Please try again.';
    const boxes = $('#nf-pin-boxes');
    boxes.classList.add('err');
    boxes.classList.remove('shake');
    void boxes.offsetWidth;
    boxes.classList.add('shake');
    setTimeout(() => {
      $$('#nf-pin-boxes .nf-pin-digit').forEach(inp => { inp.value = ''; inp.classList.remove('filled'); });
      if (!boxes.hidden) $('#nf-pin-boxes .nf-pin-digit')?.focus();
      else $('#acct-pin-in')?.select();
    }, 340);
  }
}

function syncProfileEditorPreview() {
  const dn = ($('#reg-name').value || '').trim() || (crEditMode === 'edit' ? 'Profile' : 'New Profile');
  const init = dn[0].toUpperCase();
  const av = $('#cr-ed-av');
  av.style.background = crDraftAvatar ? '#14121E' : regAvatarColor;
  av.style.borderColor = regAvatarColor || 'rgba(255,255,255,.78)';
  av.innerHTML = (crDraftAvatar
    ? `<img src="${esc(crDraftAvatar)}" alt="" onerror="this.remove();this.parentNode.insertAdjacentText('afterbegin','${esc(init)}')">`
    : esc(init))
    + `<div class="cr-ed-av-veil"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></div>`;
  if ($('#cr-clear-av')) $('#cr-clear-av').hidden = !crDraftAvatar;
  if ($('#cr-clear-bg')) $('#cr-clear-bg').hidden = !crDraftBg;
  $('#cr-ed-hero-title').textContent = dn;
  const bgUrl = crDraftBg || CR_DEFAULT_BG;
  $('#cr-ed-hero').style.backgroundImage = `url("${bgUrl.replace(/"/g, '\\"')}")`;
  setCrBackdrop(bgUrl);
  $$('#reg-colors .acct-col').forEach(x => x.classList.toggle('on', x.dataset.col === regAvatarColor));
}

function renderProfilePickerList() {
  const host = $('#cr-pk-scroll');
  if (!host) return;
  const src = profileSearchResults || profileCatalog || { series: [], backgrounds: [] };
  const q = ($('#cr-pk-search')?.value || '').trim().toLowerCase();

  if (crPkTab === 'avatars') {
    let series = (src.series || []).filter(s => crPkCat === 'all' || (s.category || 'anime') === crPkCat);
    if (q && !profileSearchResults) {
      series = series.filter(s =>
        (s.title || '').toLowerCase().includes(q) ||
        (s.native || '').toLowerCase().includes(q) ||
        (s.avatars || []).some(a => (a.name || '').toLowerCase().includes(q) || (a.native || '').toLowerCase().includes(q))
      );
    }
    if (!series.length) {
      host.innerHTML = `<div style="padding:28px 10px;text-align:center;color:rgba(255,255,255,.52);font-size:12.5px">No local matches — press <b>Enter</b> to search all of AniList &amp; Japanese Live-Action dramas!</div>`;
      return;
    }
    host.innerHTML = series.map(s => {
      const isLa = s.category === 'live_action';
      const avs = (s.avatars || []).filter(a => !q || profileSearchResults || (s.title || '').toLowerCase().includes(q) || (a.name || '').toLowerCase().includes(q) || (a.native || '').toLowerCase().includes(q));
      return `
        <div>
          <div class="cr-series-hd">
            <span class="cr-series-title">${esc(s.title)} <span class="cr-series-badge${isLa ? ' la' : ''}">${isLa ? 'Live Action' : 'Anime'}</span></span>
            ${s.native ? `<span class="cr-series-jp">${esc(s.native)}</span>` : ''}
          </div>
          <div class="cr-av-grid">
            ${avs.map(a => `
              <button type="button" class="cr-av-opt${crDraftAvatar === a.url ? ' on' : ''}" data-pick-av="${esc(a.url)}" title="${esc(a.name)}${a.native ? ' (' + esc(a.native) + ')' : ''}">
                <div class="cr-av-opt-img"><img src="${esc(a.url)}" alt="" loading="lazy"></div>
              </button>`).join('')}
          </div>
        </div>`;
    }).join('');
  } else {
    let bgs = (src.backgrounds || []).filter(b => crPkCat === 'all' || (b.category || 'anime') === crPkCat);
    if (q && !profileSearchResults) {
      bgs = bgs.filter(b => (b.title || '').toLowerCase().includes(q) || (b.native || '').toLowerCase().includes(q));
    }
    if (!bgs.length) {
      host.innerHTML = `<div style="padding:28px 10px;text-align:center;color:rgba(255,255,255,.52);font-size:12.5px">No local backdrops matched — press <b>Enter</b> to search AniList &amp; J-dramas live!</div>`;
      return;
    }
    host.innerHTML = `<div class="cr-bg-grid">${bgs.map(b => `
      <button type="button" class="cr-bg-opt${crDraftBg === b.url ? ' on' : ''}" data-pick-bg="${esc(b.url)}" title="${esc(b.title)}">
        <img src="${esc(b.url)}" alt="" loading="lazy">
        <span class="cr-bg-opt-lbl">${esc(b.title)}</span>
      </button>`).join('')}</div>`;
  }
}

async function openProfileEditor(acc = null) {
  crEditMode = acc ? 'edit' : 'create';
  crEditingAcctId = acc ? acc.id : null;
  regAvatarColor = acc?.avatar_color || '#F59E0B';
  crDraftAvatar = acc?.avatar_url || '';
  crDraftBg = acc?.background_url || '';
  profileSearchResults = null;
  $('#cr-pk-search').value = '';
  $('#reg-name').value = acc ? acc.display_name : '';
  $('#reg-user').value = acc ? acc.username : '';
  $('#reg-user').dataset.edited = acc ? '1' : '';
  $('#reg-pin').value = '';
  $('#ed-cur-pin').value = pendingEditPinVerified || '';
  $('#ed-clear-pin').checked = false;

  const isEdit = !!acc;
  $('#cr-ed-user-wrap').hidden = isEdit;
  $('#cr-ed-curpin-wrap').hidden = !(isEdit && acc.has_pin && !pendingEditPinVerified);
  $('#cr-ed-clearpin-wrap').hidden = !(isEdit && acc.has_pin);
  $('#cr-ed-pin-lbl').textContent = isEdit
    ? (acc.has_pin ? 'New PIN (leave blank to keep)' : 'Add Profile PIN (4 digits, optional)')
    : 'Profile PIN (4 digits, optional)';
  $('#cr-ed-del').hidden = !(isEdit && acc.id !== 'default');
  $('#reg-go').textContent = isEdit ? 'Save Profile' : (acctWelcomeMode ? 'Create & Start' : 'Create Profile');

  syncProfileEditorPreview();
  syncProfileYtOAuthUi();
  transitionCrStage('edit');
  await ensureProfileCatalog();
  renderProfilePickerList();
}

async function runLiveCatalogSearch(rawQuery) {
  const q = (rawQuery || '').trim();
  if (q.length < 2) { profileSearchResults = null; renderProfilePickerList(); return; }
  const host = $('#cr-pk-scroll');
  host.innerHTML = `<div style="padding:28px 10px;text-align:center;color:rgba(255,255,255,.6);font-size:12.5px">Searching AniList &amp; Japanese live-action dramas for “${esc(q)}”…</div>`;
  try {
    const res = await api(`/api/profiles/catalog?q=${encodeURIComponent(q)}`);
    if (($('#cr-pk-search')?.value || '').trim() !== q) return;
    profileSearchResults = res;
    renderProfilePickerList();
  } catch {
    profileSearchResults = null;
    renderProfilePickerList();
  }
}

$('#b-acct').onclick = e => {
  if (isBottomNavMode() && typeof openNavPeerOrbit === 'function') {
    e.stopPropagation();
    openNavPeerOrbit($('#b-acct'));
    return;
  }
  if (curTab === 'profile') {
    if ((typeof viewingProfileId !== 'undefined' && viewingProfileId) || (typeof profFold !== 'undefined' && profFold !== 'stats')) {
      viewingProfileId = '';
      profFold = 'stats';
      if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
      return;
    }
    setTab('anime');
    return;
  }
  if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
  if (typeof profFold !== 'undefined') profFold = 'stats';
  setTab('profile');
};
$('#acct-close').onclick = () => { if (!acctWelcomeMode) closeAccountsGateAnimated(); };
$('#cr-manage-btn').onclick = () => { crManageMode = !crManageMode; renderCrProfilesGrid(); };
$('#cr-logout-btn').onclick = () => {
  clearLocalMedia();
  clearYtMedia();
  setClientAccountId('');
  fetch('/api/accounts/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  state.active_account = null;
  acctWelcomeMode = true;
  crManageMode = false;
  $('#acct-close').hidden = true;
  renderCrProfilesGrid();
};

// Hovering a profile smoothly crossfades the full-screen Crunchyroll backdrop after a calm 240ms hover delay (zero flicker!)
$('#acct-list').addEventListener('pointerenter', e => {
  const btn = e.target.closest('[data-pick-acct]');
  if (!btn) return;
  const acc = (state.accounts || []).find(a => a.id === btn.dataset.pickAcct);
  if (acc) scheduleCrBackdrop(acc.background_url || CR_DEFAULT_BG, 240);
}, true);
$('#acct-list').addEventListener('pointerleave', () => {
  clearTimeout(crBgHoverTimer);
});

$('#acct-list').addEventListener('click', async e => {
  if (e.target.closest('#cr-add-new')) {
    pendingEditPinVerified = '';
    openProfileEditor(null);
    return;
  }
  const btn = e.target.closest('[data-pick-acct]');
  if (!btn) return;
  const id = btn.dataset.pickAcct;
  const acc = (state.accounts || []).find(a => a.id === id);
  if (!acc) return;

  if (crManageMode) {
    pendingEditPinVerified = '';
    if (acc.has_pin && acc.id !== state.active_account?.id) {
      openNetflixPinStage(acc, 'edit');
    } else {
      openProfileEditor(acc);
    }
    return;
  }

  if (!acctWelcomeMode && id === state.active_account?.id) {
    closeAccountsGateAnimated();
    return;
  }
  if (acc.has_pin) {
    openNetflixPinStage(acc, 'login');
    return;
  }
  try {
    const res = await api('/api/accounts/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: id })
    });
    await finishAccountSwitch(`Signed in as ${acc.display_name}`, res.active_account?.id || id);
  } catch (err) { toast(err.message, true); }
});

// Netflix 4-box PIN interactions (auto-advance, backspace, paste, auto-submit on 4th digit!)
const nfPinDigits = $$('#nf-pin-boxes .nf-pin-digit');
nfPinDigits.forEach((inp, idx) => {
  inp.addEventListener('input', () => {
    $('#nf-pin-err').textContent = '';
    $('#nf-pin-boxes').classList.remove('err');
    const v = inp.value.replace(/\s+/g, '');
    inp.value = v.slice(-1);
    inp.classList.toggle('filled', !!inp.value);
    if (inp.value && idx < nfPinDigits.length - 1) {
      nfPinDigits[idx + 1].focus();
    } else if (nfPinDigits.every(x => x.value.length === 1)) {
      submitNetflixPin(nfPinDigits.map(x => x.value).join(''));
    }
  });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Backspace' && !inp.value && idx > 0) {
      e.preventDefault();
      nfPinDigits[idx - 1].value = '';
      nfPinDigits[idx - 1].classList.remove('filled');
      nfPinDigits[idx - 1].focus();
    } else if (e.key === 'Enter') {
      const val = nfPinDigits.map(x => x.value).join('');
      if (val) submitNetflixPin(val);
    }
  });
  inp.addEventListener('paste', e => {
    const txt = (e.clipboardData?.getData('text') || '').trim();
    if (!txt) return;
    e.preventDefault();
    if (txt.length > 4) {
      $('#nf-pin-boxes').hidden = true;
      $('#nf-pin-custom').hidden = false;
      $('#acct-pin-in').value = txt;
      submitNetflixPin(txt);
      return;
    }
    txt.slice(0, 4).split('').forEach((ch, i) => {
      if (nfPinDigits[i]) { nfPinDigits[i].value = ch; nfPinDigits[i].classList.add('filled'); }
    });
    if (txt.length >= 4) submitNetflixPin(txt.slice(0, 4));
  });
});
$('#nf-pin-alt-toggle').onclick = () => {
  const showCustom = $('#nf-pin-custom').hidden;
  $('#nf-pin-custom').hidden = !showCustom;
  $('#nf-pin-boxes').hidden = showCustom;
  $('#nf-pin-alt-toggle').textContent = showCustom ? 'Use 4-digit PIN boxes' : 'Use custom-length PIN';
  if (showCustom) $('#acct-pin-in').focus();
  else nfPinDigits[0]?.focus();
};
$('#acct-pin-go').onclick = () => submitNetflixPin($('#acct-pin-in').value.trim());
$('#acct-pin-in').addEventListener('keydown', e => { if (e.key === 'Enter') submitNetflixPin($('#acct-pin-in').value.trim()); });
$('#nf-pin-cancel').onclick = () => {
  pendingLoginAcctId = null;
  if (pendingPinPurpose === 'engine') {
    pendingPinPurpose = 'login';
    pendingEnginePinOnSuccess = null;
    closeAccountsGateAnimated();
    return;
  }
  transitionCrStage('pick');
};

// Profile Studio controls
$('#reg-colors').addEventListener('click', e => {
  const c = e.target.closest('[data-col]');
  if (!c) return;
  regAvatarColor = c.dataset.col;
  syncProfileEditorPreview();
});
$('#reg-name').addEventListener('input', e => {
  if (!$('#reg-user').dataset.edited) {
    $('#reg-user').value = e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20);
  }
  syncProfileEditorPreview();
});
$('#reg-user').addEventListener('input', () => { $('#reg-user').dataset.edited = '1'; });
let crUploadTarget = 'av';
let crCropState = null; // { target, file, imgEl, objUrl, natW, natH, baseScale, zoom, ox, oy, dragging, sx, sy, sox, soy }

function closeProfileCropper() {
  const m = $('#cr-crop-modal');
  if (m) m.hidden = true;
  if (crCropState?.objUrl) URL.revokeObjectURL(crCropState.objUrl);
  crCropState = null;
}

function clampAndRenderCrop() {
  const cs = crCropState;
  const stage = $('#cr-crop-stage'), img = $('#cr-crop-img');
  if (!cs || !stage || !img) return;
  const sw = stage.clientWidth || (cs.target === 'bg' ? 520 : 300);
  const sh = stage.clientHeight || (cs.target === 'bg' ? 292 : 300);
  cs.baseScale = Math.max(sw / cs.natW, sh / cs.natH);
  const scale = cs.baseScale * cs.zoom;
  const dispW = cs.natW * scale;
  const dispH = cs.natH * scale;
  const maxX = Math.max(0, (dispW - sw) / 2);
  const maxY = Math.max(0, (dispH - sh) / 2);
  cs.ox = Math.max(-maxX, Math.min(maxX, cs.ox));
  cs.oy = Math.max(-maxY, Math.min(maxY, cs.oy));
  img.style.width = `${dispW}px`;
  img.style.height = `${dispH}px`;
  img.style.transform = `translate(calc(-50% + ${cs.ox}px), calc(-50% + ${cs.oy}px))`;
  if ($('#cr-crop-zval')) $('#cr-crop-zval').textContent = `${cs.zoom.toFixed(1)}×`;
}

async function uploadProfileMediaBlob(blob, ext, target) {
  const r = await fetch(`/api/profiles/upload?ext=${encodeURIComponent(ext)}`, {
    method: 'POST',
    headers: activeClientAccountId ? { 'X-Mingo-Account': activeClientAccountId } : {},
    body: blob
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Upload failed');
  if (target === 'bg') crDraftBg = data.url;
  else crDraftAvatar = data.url;
  syncProfileEditorPreview();
  toast(target === 'bg' ? 'Custom backdrop uploaded' : 'Custom avatar uploaded');
}

function openProfileCropper(file, target) {
  const m = $('#cr-crop-modal'), stage = $('#cr-crop-stage'), img = $('#cr-crop-img');
  if (!m || !stage || !img) return;
  if (crCropState?.objUrl) URL.revokeObjectURL(crCropState.objUrl);
  const objUrl = URL.createObjectURL(file);
  stage.classList.toggle('mode-av', target !== 'bg');
  stage.classList.toggle('mode-bg', target === 'bg');
  $('#cr-crop-title').textContent = target === 'bg' ? 'Crop Custom Backdrop (16:9)' : 'Crop Profile Picture';
  $('#cr-crop-sub').textContent = 'Drag to reposition · Scroll or slide to zoom';
  const isGif = /\.gif$/i.test(file.name || '') || file.type === 'image/gif';
  if ($('#cr-crop-gif-raw')) $('#cr-crop-gif-raw').hidden = !isGif;
  if ($('#cr-crop-zoom')) $('#cr-crop-zoom').value = '1';
  m.hidden = false;
  img.onload = () => {
    crCropState = {
      target, file, objUrl,
      natW: img.naturalWidth || 1, natH: img.naturalHeight || 1,
      baseScale: 1, zoom: 1, ox: 0, oy: 0, dragging: false, sx: 0, sy: 0, sox: 0, soy: 0,
    };
    requestAnimationFrame(clampAndRenderCrop);
  };
  img.onerror = () => {
    toast('Could not load image', true);
    closeProfileCropper();
  };
  img.src = objUrl;
}

$('#cr-up-av').onclick = e => { e.stopPropagation(); crUploadTarget = 'av'; $('#cr-file-inp').click(); };
$('#cr-up-bg').onclick = e => { e.stopPropagation(); crUploadTarget = 'bg'; $('#cr-file-inp').click(); };
$('#cr-file-inp').onchange = e => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f) return;
  openProfileCropper(f, crUploadTarget);
};
$('#cr-clear-av').onclick = e => { e.stopPropagation(); crDraftAvatar = ''; syncProfileEditorPreview(); renderProfilePickerList(); };
$('#cr-clear-bg').onclick = e => { e.stopPropagation(); crDraftBg = ''; syncProfileEditorPreview(); renderProfilePickerList(); };

if ($('#cr-crop-stage')) {
  const stg = $('#cr-crop-stage');
  stg.addEventListener('pointerdown', e => {
    if (!crCropState) return;
    stg.setPointerCapture(e.pointerId);
    crCropState.dragging = true;
    crCropState.sx = e.clientX; crCropState.sy = e.clientY;
    crCropState.sox = crCropState.ox; crCropState.soy = crCropState.oy;
  });
  stg.addEventListener('pointermove', e => {
    if (!crCropState || !crCropState.dragging) return;
    crCropState.ox = crCropState.sox + (e.clientX - crCropState.sx);
    crCropState.oy = crCropState.soy + (e.clientY - crCropState.sy);
    clampAndRenderCrop();
  });
  const endDrag = () => { if (crCropState) crCropState.dragging = false; };
  stg.addEventListener('pointerup', endDrag);
  stg.addEventListener('pointercancel', endDrag);
  stg.addEventListener('wheel', e => {
    if (!crCropState) return;
    e.preventDefault();
    const nz = Math.max(1, Math.min(3.5, crCropState.zoom * (e.deltaY < 0 ? 1.08 : 0.925)));
    crCropState.zoom = nz;
    if ($('#cr-crop-zoom')) $('#cr-crop-zoom').value = String(nz);
    clampAndRenderCrop();
  }, { passive: false });
}
if ($('#cr-crop-zoom')) {
  $('#cr-crop-zoom').addEventListener('input', e => {
    if (!crCropState) return;
    crCropState.zoom = Math.max(1, Math.min(3.5, parseFloat(e.target.value) || 1));
    clampAndRenderCrop();
  });
}
if ($('#cr-crop-reset')) {
  $('#cr-crop-reset').onclick = () => {
    if (!crCropState) return;
    crCropState.zoom = 1; crCropState.ox = 0; crCropState.oy = 0;
    if ($('#cr-crop-zoom')) $('#cr-crop-zoom').value = '1';
    clampAndRenderCrop();
  };
}
if ($('#cr-crop-cancel')) $('#cr-crop-cancel').onclick = closeProfileCropper;
if ($('#cr-crop-x')) $('#cr-crop-x').onclick = closeProfileCropper;
if ($('#cr-crop-gif-raw')) {
  $('#cr-crop-gif-raw').onclick = async () => {
    const cs = crCropState;
    if (!cs) return;
    const btn = $('#cr-crop-gif-raw');
    btn.disabled = true; btn.textContent = 'Uploading…';
    try {
      await uploadProfileMediaBlob(cs.file, 'gif', cs.target);
      closeProfileCropper();
    } catch (err) {
      toast(err.message || 'Upload failed', true);
    } finally {
      btn.disabled = false; btn.textContent = 'Upload Animated GIF Uncropped';
    }
  };
}
if ($('#cr-crop-apply')) {
  $('#cr-crop-apply').onclick = async () => {
    const cs = crCropState;
    const stage = $('#cr-crop-stage'), img = $('#cr-crop-img');
    if (!cs || !stage || !img) return;
    const btn = $('#cr-crop-apply');
    btn.disabled = true; btn.textContent = 'Uploading…';
    try {
      const sw = stage.clientWidth || (cs.target === 'bg' ? 520 : 300);
      const sh = stage.clientHeight || (cs.target === 'bg' ? 292 : 300);
      const outW = cs.target === 'bg' ? 1600 : 512;
      const outH = cs.target === 'bg' ? 900 : 512;
      const scale = cs.baseScale * cs.zoom;
      const dispW = cs.natW * scale;
      const dispH = cs.natH * scale;
      const imgLeft = (sw - dispW) / 2 + cs.ox;
      const imgTop = (sh - dispH) / 2 + cs.oy;
      const srcX = Math.max(0, -imgLeft / scale);
      const srcY = Math.max(0, -imgTop / scale);
      const srcW = Math.min(cs.natW - srcX, sw / scale);
      const srcH = Math.min(cs.natH - srcY, sh / scale);
      const canvas = document.createElement('canvas');
      canvas.width = outW; canvas.height = outH;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, outW, outH);
      const blob = await new Promise((resolve, reject) =>
        canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not encode crop')), 'image/jpeg', 0.91)
      );
      await uploadProfileMediaBlob(blob, 'jpg', cs.target);
      closeProfileCropper();
    } catch (err) {
      toast(err.message || 'Crop upload failed', true);
    } finally {
      btn.disabled = false; btn.textContent = 'Crop & Upload';
    }
  };
}

// ImmersionTube: 1-Click Google YouTube Sign-In (Subscriptions + Fresh Recommendations)
function syncProfileYtOAuthUi() {
  const cfg = state.config || {};
  const connected = !!cfg.yt_oauth_connected;
  const email = cfg.yt_oauth_email || '';
  const subsCnt = (cfg.yt_subscriptions || []).length;
  const likedCnt = cfg.yt_oauth_liked_count || 0;
  const topBtn = $('#yt-auth-btn');
  const gIcon = $('#yt-auth-gicon');
  const gPfp = $('#yt-auth-pfp');
  const gInit = $('#yt-auth-init');
  const gDot = $('#yt-auth-dot');
  const gLbl = $('#yt-auth-lbl');
  const pfpUrl = cfg.yt_oauth_pfp || '';
  const badge = $('#cr-yt-oauth-badge');
  const connBtn = $('#cr-yt-oauth-btn');
  const syncBtn = $('#cr-yt-sync-btn');
  const discBtn = $('#cr-yt-disc-btn');
  const stEl = $('#cr-yt-imp-st');
  const redirEl = $('#cr-yt-redir-uri');
  const cidEl = $('#cr-yt-cid');
  const freshEl = $('#cr-yt-fresh-mixup');
  if (topBtn) {
    topBtn.classList.toggle('connected', connected);
    topBtn.title = connected ? (email || 'YouTube Account') : 'Sign in with Google';
  }
  if (gIcon) gIcon.style.display = connected ? 'none' : '';
  if (gDot) gDot.hidden = !connected;
  if (gPfp && gInit) {
    if (connected && pfpUrl) {
      if (gPfp.getAttribute('src') !== pfpUrl) gPfp.src = pfpUrl;
      gPfp.hidden = false;
      gInit.hidden = true;
      gPfp.onerror = () => { gPfp.hidden = true; gInit.hidden = false; };
    } else if (connected) {
      gPfp.hidden = true;
      gInit.textContent = (email || 'Y').trim()[0].toUpperCase();
      gInit.hidden = false;
    } else {
      gPfp.hidden = true;
      gInit.hidden = true;
    }
  }
  if (gLbl) {
    gLbl.textContent = connected ? '' : 'Sign in';
  }
  if (redirEl) redirEl.value = `${location.origin}/api/oauth/youtube/callback`;
  if (cidEl && !cidEl.value && cfg.google_oauth_client_id) cidEl.value = cfg.google_oauth_client_id;
  if (freshEl) freshEl.checked = cfg.prefs?.yt_fresh_mixup !== false;
  if (badge) {
    badge.textContent = connected ? (email || 'Connected') : 'Not signed in';
    badge.style.background = connected ? 'rgba(52,211,153,.18)' : 'var(--bg2)';
    badge.style.color = connected ? '#34D399' : 'var(--muted)';
  }
  if (connBtn) connBtn.textContent = connected ? 'Switch Google Account' : 'Sign in with Google';
  if (syncBtn) syncBtn.hidden = !connected;
  if (discBtn) discBtn.hidden = !connected;
  if (stEl) {
    if (connected) {
      stEl.style.color = '#34D399';
      stEl.textContent = `Signed in ✓ · ${subsCnt} JP channel${subsCnt === 1 ? '' : 's'} synced${likedCnt ? ` · ${likedCnt} taste signals` : ''}.`;
    } else {
      stEl.style.color = 'var(--muted)';
      stEl.textContent = 'Sign in with Google to automatically sync your Japanese subscriptions & power fresh recommendations.';
    }
  }
}

if ($('#yt-auth-btn')) {
  $('#yt-auth-btn').addEventListener('click', e => {
    e.stopPropagation();
    const cfg = state.config || {};
    const pop = $('#yt-auth-pop');
    // If not signed in AND host Google Client ID is already configured -> 1-CLICK direct Google Sign-In!
    if (!cfg.yt_oauth_connected && (cfg.google_oauth_client_id || '').trim()) {
      startYtOAuthFlow();
      return;
    }
    if (pop) {
      const opening = pop.hidden;
      pop.hidden = !opening;
      if (opening) {
        syncProfileYtOAuthUi();
        if (!cfg.yt_oauth_connected && !(cfg.google_oauth_client_id || '').trim() && $('#cr-yt-setup-box')) {
          $('#cr-yt-setup-box').hidden = false;
        }
      }
    }
  });
}
document.addEventListener('click', e => {
  const pop = $('#yt-auth-pop');
  if (pop && !pop.hidden && !e.target.closest('#yt-auth-wrap')) pop.hidden = true;
});
// Handle same-tab OAuth redirect (mobile Safari / popup-blocked browsers)
if (new URLSearchParams(location.search).get('yt_oauth') === 'ok') {
  try { history.replaceState(null, '', location.pathname); } catch {}
  setTimeout(() => { setTab('yt'); syncYtOAuthNow(); }, 450);
}

async function syncYtOAuthNow() {
  const stEl = $('#cr-yt-imp-st');
  const jpOnly = $('#cr-yt-jp-only') ? $('#cr-yt-jp-only').checked : true;
  if (stEl) {
    stEl.style.color = 'rgba(255,255,255,.78)';
    stEl.textContent = 'Syncing your YouTube subscriptions & Japanese taste signals…';
  }
  try {
    const res = await api('/api/oauth/youtube/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filter_japanese: jpOnly }),
    });
    if (res.config) state.config = res.config;
    else if (state.config && Array.isArray(res.subscriptions)) state.config.yt_subscriptions = res.subscriptions;
    ytCatFeeds.clear(); ytHomeData = null;
    syncProfileYtOAuthUi();
    if (stEl) {
      stEl.style.color = '#34D399';
      stEl.textContent = `Synced ${res.total_scanned || 0} subs → +${res.added || 0} JP channels & ${res.liked_jp_count || 0} JP taste signals ✓ (Fresh Mixup ready!)`;
    }
    toast(`YouTube OAuth synced ✓ (+${res.added || 0} JP channels)`);
    if (curTab === 'yt') {
      renderYtPills();
      if (ytCat === 'subs') loadYtSubsFeed(true);
      else ensureYtFeed(true, ytCat);
    }
  } catch (e) {
    if (stEl) { stEl.style.color = '#F87171'; stEl.textContent = e.message || 'YouTube sync failed'; }
    toast(e.message || 'YouTube sync failed', true);
  }
}

async function startYtOAuthFlow(overrideCid = '', overrideCsec = '') {
  const stEl = $('#cr-yt-imp-st');
  const cid = (overrideCid || $('#cr-yt-cid')?.value || state.config?.google_oauth_client_id || '').trim();
  const csec = (overrideCsec || $('#cr-yt-csec')?.value || '').trim();
  if (!cid) {
    const sb = $('#cr-yt-setup-box');
    if (sb) sb.hidden = false;
    $('#cr-yt-cid')?.focus();
    if (stEl) {
      stEl.style.color = '#FBBF24';
      stEl.textContent = 'Paste your Google OAuth Client ID once below to enable 1-click Google sign-in for everyone.';
    }
    return;
  }
  try {
    const res = await api('/api/oauth/youtube/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: cid, client_secret: csec || undefined }),
    });
    if (res.auth_url) {
      const pop = window.open(res.auth_url, 'sango_yt_oauth', 'width=520,height=680');
      if (!pop) location.href = res.auth_url;
      if (stEl) {
        stEl.style.color = '#FBBF24';
        stEl.textContent = 'Finish signing in with Google in the popup window…';
      }
    }
  } catch (e) {
    if (stEl) { stEl.style.color = '#F87171'; stEl.textContent = e.message || 'OAuth start failed'; }
    toast(e.message || 'Could not start Google OAuth', true);
  }
}

window.addEventListener('message', e => {
  if (e.data === 'sango-yt-oauth-ok') {
    if ($('#cr-yt-setup-box')) $('#cr-yt-setup-box').hidden = true;
    syncYtOAuthNow();
  }
});

if ($('#cr-yt-oauth-btn')) $('#cr-yt-oauth-btn').onclick = () => startYtOAuthFlow();
if ($('#cr-yt-setup-toggle')) $('#cr-yt-setup-toggle').onclick = () => {
  const sb = $('#cr-yt-setup-box');
  if (sb) sb.hidden = !sb.hidden;
  syncProfileYtOAuthUi();
};
if ($('#cr-yt-setup-go')) $('#cr-yt-setup-go').onclick = () => startYtOAuthFlow($('#cr-yt-cid')?.value || '', $('#cr-yt-csec')?.value || '');
if ($('#cr-yt-copy-redir')) $('#cr-yt-copy-redir').onclick = () => {
  const u = $('#cr-yt-redir-uri')?.value || `${location.origin}/api/oauth/youtube/callback`;
  navigator.clipboard?.writeText(u);
  toast('Redirect URI copied ✓');
};
if ($('#cr-yt-sync-btn')) $('#cr-yt-sync-btn').onclick = () => syncYtOAuthNow();
if ($('#cr-yt-disc-btn')) $('#cr-yt-disc-btn').onclick = async () => {
  try {
    const res = await api('/api/oauth/youtube/disconnect', { method: 'POST' });
    if (res.config) state.config = res.config;
    ytCatFeeds.clear(); ytHomeData = null;
    syncProfileYtOAuthUi();
    toast('YouTube OAuth disconnected');
  } catch (e) { toast(e.message || 'Disconnect failed', true); }
};
if ($('#cr-yt-fresh-mixup')) $('#cr-yt-fresh-mixup').onchange = async e => {
  const nextPrefs = { ...(state.config?.prefs || {}), yt_fresh_mixup: !!e.target.checked };
  try {
    const res = await api('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefs: nextPrefs }) });
    if (res.config) state.config = res.config;
    ytCatFeeds.clear(); ytHomeData = null;
    if (curTab === 'yt') { renderYtPills(); ensureYtFeed(true, ytCat); }
    toast(e.target.checked ? 'Fresh Mixup ON (watch history excluded)' : 'Classic recommendations ON');
  } catch {}
};

// Manual CSV / OPML / URLs fallback parser
function parseYtSubsText(rawText) {
  const txt = String(rawText || '').trim();
  if (!txt) return [];
  const out = [];
  const seen = new Set();
  const pushItem = (channel_id, name, url) => {
    const k = (channel_id || url || name || '').trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ channel_id: (channel_id || '').trim(), name: (name || '').trim(), url: (url || '').trim() });
  };
  if (txt.startsWith('[') || txt.startsWith('{')) {
    try {
      const j = JSON.parse(txt);
      const arr = Array.isArray(j) ? j : (j.subscriptions || j.items || []);
      for (const it of arr) {
        const cid = it.channel_id || it.channelId || it.snippet?.resourceId?.channelId || '';
        const nm = it.name || it.title || it.snippet?.title || '';
        const u = it.url || '';
        if (cid || u || nm) pushItem(cid, nm, u);
      }
      if (out.length) return out;
    } catch {}
  }
  if (txt.includes('xmlUrl=') && txt.includes('channel_id=')) {
    const rx = /title="([^"]*)"[^>]*xmlUrl="[^"]*channel_id=([A-Za-z0-9_-]{18,})"/g;
    let m;
    while ((m = rx.exec(txt)) !== null) pushItem(m[2], m[1], '');
    if (out.length) return out;
  }
  const lines = txt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    if (/^channel\s*id\s*,/i.test(line)) continue;
    const mCsv = line.match(/^"?(UC[A-Za-z0-9_-]{18,})"?\s*,\s*"?([^",]*)"?\s*,\s*"?(.*?)"?$/);
    if (mCsv) {
      pushItem(mCsv[1], mCsv[3].replace(/""/g, '"'), mCsv[2]);
      continue;
    }
    if (line.includes('youtube.com/') || line.includes('youtu.be/') || line.startsWith('@')) {
      pushItem('', '', line);
    } else if (/^UC[A-Za-z0-9_-]{18,}$/.test(line)) {
      pushItem(line, '', '');
    }
  }
  return out;
}

async function runProfileYtSubsImport(channels) {
  const stEl = $('#cr-yt-imp-st');
  if (!channels || !channels.length) {
    if (stEl) stEl.textContent = 'No YouTube channels found in that file or text.';
    return;
  }
  const jpOnly = $('#cr-yt-jp-only') ? $('#cr-yt-jp-only').checked : true;
  if (stEl) {
    stEl.style.color = 'rgba(255,255,255,.72)';
    stEl.textContent = `Scanning ${channels.length} channel${channels.length === 1 ? '' : 's'}${jpOnly ? ' for Japanese content' : ''}…`;
  }
  try {
    const res = await api('/api/yt/subscriptions/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channels, filter_japanese: jpOnly }),
    });
    if (state.config && Array.isArray(res.subscriptions)) {
      state.config.yt_subscriptions = res.subscriptions;
    }
    const added = res.added || 0;
    const skipped = res.skipped_non_jp || 0;
    if (stEl) {
      stEl.style.color = '#34D399';
      stEl.textContent = added > 0
        ? `Imported ${added} Japanese channel${added === 1 ? '' : 's'} ✓${skipped ? ` (${skipped} non-JP skipped)` : ''}`
        : `Checked ${res.total_scanned || channels.length} channels — all matching Japanese channels already subscribed${skipped ? ` (${skipped} non-JP skipped)` : ''}.`;
    }
    toast(added > 0 ? `Imported ${added} YouTube channels ✓` : 'Subscriptions up to date');
    if (curTab === 'yt' && ytCat === 'subs') loadYtSubsFeed(true);
  } catch (e) {
    if (stEl) { stEl.style.color = '#F87171'; stEl.textContent = e.message || 'Import failed'; }
    toast(e.message || 'YouTube import failed', true);
  }
}

if ($('#cr-yt-csv-btn')) $('#cr-yt-csv-btn').onclick = () => $('#cr-yt-csv-inp')?.click();
if ($('#cr-yt-csv-inp')) {
  $('#cr-yt-csv-inp').onchange = e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const r = new FileReader();
    r.onload = () => runProfileYtSubsImport(parseYtSubsText(r.result));
    r.readAsText(f);
  };
}
if ($('#cr-yt-paste-toggle')) {
  $('#cr-yt-paste-toggle').onclick = () => {
    const box = $('#cr-yt-paste-box');
    if (!box) return;
    box.hidden = !box.hidden;
    if (!box.hidden) $('#cr-yt-paste-txt')?.focus();
  };
}
if ($('#cr-yt-paste-go')) {
  $('#cr-yt-paste-go').onclick = () => {
    const txt = $('#cr-yt-paste-txt')?.value || '';
    runProfileYtSubsImport(parseYtSubsText(txt));
  };
}
$('#cr-ed-av').onclick = () => { crUploadTarget = 'av'; $('#cr-file-inp').click(); };

$('#cr-pk-tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-pk-tab]');
  if (!b) return;
  crPkTab = b.dataset.pkTab;
  $$('#cr-pk-tabs .cr-pk-tab').forEach(x => x.classList.toggle('on', x === b));
  renderProfilePickerList();
});
$('#cr-pk-cats').addEventListener('click', e => {
  const b = e.target.closest('[data-pk-cat]');
  if (!b) return;
  crPkCat = b.dataset.pkCat;
  $$('#cr-pk-cats .cr-pk-cat').forEach(x => x.classList.toggle('on', x === b));
  renderProfilePickerList();
});
$('#cr-pk-search').addEventListener('input', e => {
  clearTimeout(crSearchTimer);
  const q = e.target.value.trim();
  if (!q) { profileSearchResults = null; renderProfilePickerList(); return; }
  profileSearchResults = null;
  renderProfilePickerList();
  // Auto-query AniList + TVMaze if local catalog has 0 matches after short pause
  crSearchTimer = setTimeout(() => {
    const src = profileCatalog || { series: [], backgrounds: [] };
    const ql = q.toLowerCase();
    const localHits = crPkTab === 'avatars'
      ? (src.series || []).some(s => (s.title || '').toLowerCase().includes(ql) || (s.avatars || []).some(a => (a.name || '').toLowerCase().includes(ql)))
      : (src.backgrounds || []).some(b => (b.title || '').toLowerCase().includes(ql));
    if (!localHits && q.length >= 3) runLiveCatalogSearch(q);
  }, 480);
});
$('#cr-pk-search').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); clearTimeout(crSearchTimer); runLiveCatalogSearch(e.target.value); }
});
$('#cr-pk-scroll').addEventListener('click', e => {
  const avBtn = e.target.closest('[data-pick-av]');
  if (avBtn) {
    crDraftAvatar = avBtn.dataset.pickAv;
    syncProfileEditorPreview();
    renderProfilePickerList();
    return;
  }
  const bgBtn = e.target.closest('[data-pick-bg]');
  if (bgBtn) {
    crDraftBg = bgBtn.dataset.pickBg;
    syncProfileEditorPreview();
    renderProfilePickerList();
  }
});
$('#cr-ed-cancel').onclick = () => {
  const active = state.active_account || (state.accounts || [])[0];
  setCrBackdrop(active?.background_url || CR_DEFAULT_BG);
  transitionCrStage('pick');
};
$('#cr-ed-del').onclick = async () => {
  if (!crEditingAcctId || crEditingAcctId === 'default') return;
  const acc = (state.accounts || []).find(a => a.id === crEditingAcctId);
  if (!confirm(`Delete profile "${acc?.display_name || crEditingAcctId}" and its saved progress?`)) return;
  try {
    const res = await api(`/api/accounts/${encodeURIComponent(crEditingAcctId)}`, { method: 'DELETE' });
    state.accounts = res.accounts || [];
    if (activeClientAccountId === crEditingAcctId) {
      await finishAccountSwitch('Profile deleted', IS_LOCAL_HOST ? 'default' : '');
    } else {
      renderCrProfilesGrid();
      transitionCrStage('pick');
      toast('Profile deleted');
    }
  } catch (err) { toast(err.message, true); }
};

async function finishAccountSwitch(msg, newAcctId = null) {
  resetClientVocabSyncState();
  if (newAcctId !== null) setClientAccountId(newAcctId);
  acctWelcomeMode = false;
  ytCat = 'foryou';
  ytCatFeeds.clear(); ytHomeData = null;
  ytCustomTabCache.clear();
  ytSubsFeedCache = null;
  ytSearchResults = null;
  ytChannelView = null;
  aiCalLoaded = false;
  aiChatHistory = [];
  aiCalCandidates = [];
  aiCalDismissed.clear();
  mingoCards = [];
  mingoCardsLoaded = false;
  selectedCardId = null;
  compareData = null;
  compareTargetId = '';
  if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
  if (typeof profPublicCache !== 'undefined') profPublicCache.clear();
  if (typeof arenaData !== 'undefined') arenaData = null;
  dmState = null;
  dmActivePeerId = '';
  epCompCache.clear();
  closeAccountsGateAnimated(async () => {
    await loadState();
    renderAiMessages();
    toast(msg);
  });
}

$('#reg-go').onclick = async () => {
  const display_name = $('#reg-name').value.trim();
  const pin = $('#reg-pin').value.trim();
  if (!display_name) { toast('Enter a profile name', true); return; }

  if (crEditMode === 'edit' && crEditingAcctId) {
    const payload = {
      display_name,
      avatar_color: regAvatarColor,
      avatar_url: crDraftAvatar,
      background_url: crDraftBg,
    };
    const curPin = pendingEditPinVerified || $('#ed-cur-pin').value.trim();
    if (curPin) payload.current_pin = curPin;
    if ($('#ed-clear-pin').checked) payload.clear_pin = true;
    else if (pin) payload.pin = pin;
    try {
      const res = await api(`/api/accounts/${encodeURIComponent(crEditingAcctId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.accounts) state.accounts = res.accounts;
      if (state.active_account?.id === crEditingAcctId) {
        state.active_account = (state.accounts || []).find(a => a.id === crEditingAcctId) || state.active_account;
        syncSettingsUI();
      }
      renderCrProfilesGrid();
      transitionCrStage('pick');
      toast('Profile updated');
    } catch (err) { toast(err.message, true); }
    return;
  }

  const username = $('#reg-user').value.trim() || display_name.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  try {
    const res = await api('/api/accounts/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        display_name, username, pin,
        avatar_color: regAvatarColor,
        avatar_url: crDraftAvatar,
        background_url: crDraftBg
      })
    });
    if (res.accounts) state.accounts = res.accounts;
    await finishAccountSwitch(`Welcome to Sango, ${display_name}!`, res.active_account?.id || '');
  } catch (err) { toast(err.message, true); }
};

// 4-Step Liquid Glass Onboarding Wizard
const OB_INTERESTS = ['Gaming', 'Vlogs', 'Podcasts', 'Tech', 'Cooking', 'Horror Games', 'Anime', 'Travel', 'Science', 'News', 'Comedy', 'Music'];
let obStep = 0;
let obData = { theme: 'washi', level: 'beginner', tracking_mode: 'builtin', daily_goal_minutes: 45, interests: ['Vlogs', 'Podcasts', 'Gaming'] };
function openOnboardingWizard() {
  obStep = 0;
  obData = {
    theme: userPrefs.theme || 'washi',
    level: 'beginner',
    tracking_mode: state.config?.tracking_mode || 'builtin',
    daily_goal_minutes: state.config?.daily_goal_minutes || 45,
    interests: ['Vlogs', 'Podcasts', 'Gaming']
  };
  renderOnboardingStep();
  $('#onboard-modal').hidden = false;
}
function renderOnboardingStep() {
  $$('#ob-dots .ob-dot').forEach((d, idx) => d.classList.toggle('on', idx === obStep));
  $('#ob-back').hidden = obStep === 0;
  $('#ob-next').textContent = obStep === 3 ? 'Start Immersing' : 'Continue';
  const body = $('#ob-body');
  const name = state.active_account?.display_name || 'there';
  if (obStep === 0) {
    body.innerHTML = `
      <div class="ob-head">
        <svg width="46" height="46" viewBox="0 0 64 64" fill="none" style="filter:drop-shadow(0 6px 18px rgba(251,113,133,.32))">
          <defs><linearGradient id="ob-sg" gradientUnits="userSpaceOnUse" x1="12" y1="12" x2="52" y2="52"><stop offset="0%" stop-color="#FFC6B8"/><stop offset="52%" stop-color="#FB7185"/><stop offset="100%" stop-color="#E11D48"/></linearGradient></defs>
          <path d="M49.3 27.0A18 18 0 1 1 37.0 14.7" stroke="url(#ob-sg)" stroke-width="5.2" stroke-linecap="round"/>
          <path d="M21.5 34.8C26 28.2 38 35.8 42.5 29.2" stroke="url(#ob-sg)" stroke-width="4.8" stroke-linecap="round"/>
          <circle cx="44.7" cy="19.3" r="3.3" fill="url(#ob-sg)"/>
        </svg>
        <h2>Welcome to Sango, ${esc(name)}</h2>
        <p>Your personal Japanese immersion desk. Pick your visual look to get started.</p>
      </div>
      <div class="ob-grid">
        ${[['washi','Porcelain Light','Crisp liquid glass'],['sumi','Midnight Ink','Crisp dark slate'],['split-flame','Split Flame','Violet & coral glow'],['matcha','Kyoto Matcha','Deep forest calm']].map(([id,lbl,sub]) =>
          `<button class="ob-opt${obData.theme === id ? ' on' : ''}" data-ob-theme="${id}"><strong>${lbl}</strong><span>${sub}</span></button>`
        ).join('')}
      </div>`;
  } else if (obStep === 1) {
    body.innerHTML = `
      <div class="ob-head">
        <h2>Your Japanese Level</h2>
        <p>Sango calibrates T+1 sentence highlighting and video recommendations around what you already know.</p>
      </div>
      <div class="ob-grid">
        ${[['starter','Just Starting','Fresh slate · build from zero'],['n4','Beginner (N5–N4)','Seed ~95 everyday core words'],['intermediate','Intermediate (N3–N2)','Seed ~200 core & daily words'],['advanced','Advanced (N1+)','Seed core + focus on native nuance']].map(([id,lbl,sub]) =>
          `<button class="ob-opt${obData.level === id ? ' on' : ''}" data-ob-lvl="${id}"><strong>${lbl}</strong><span>${sub}</span></button>`
        ).join('')}
      </div>`;
  } else if (obStep === 2) {
    body.innerHTML = `
      <div class="ob-head">
        <h2>Time Tracking</h2>
        <p>Track immersion streaks and watch stats natively inside Sango, or sync with Toggl Track.</p>
      </div>
      <div class="ob-grid">
        <button class="ob-opt${obData.tracking_mode === 'builtin' ? ' on' : ''}" data-ob-tm="builtin"><strong>Built-in Sango</strong><span>Zero setup · streaks, daily goal & word stats</span></button>
        <button class="ob-opt${obData.tracking_mode === 'toggl' ? ' on' : ''}" data-ob-tm="toggl"><strong>Toggl Track</strong><span>Sync sessions with your Toggl workspace</span></button>
      </div>
      <div style="display:flex;flex-direction:column;align-items:center;gap:8px;margin-bottom:4px">
        <span style="font-size:12px;font-weight:500;color:var(--muted)">Daily immersion goal</span>
        <div class="ob-stepper">
          <button class="ob-step-btn" id="ob-goal-m" title="Decrease 15 min">−</button>
          <span class="ob-step-val" id="ob-goal-val">${obData.daily_goal_minutes} min</span>
          <button class="ob-step-btn" id="ob-goal-p" title="Increase 15 min">+</button>
        </div>
      </div>`;
    $('#ob-goal-m').onclick = () => { obData.daily_goal_minutes = Math.max(15, obData.daily_goal_minutes - 15); $('#ob-goal-val').textContent = `${obData.daily_goal_minutes} min`; };
    $('#ob-goal-p').onclick = () => { obData.daily_goal_minutes = Math.min(360, obData.daily_goal_minutes + 15); $('#ob-goal-val').textContent = `${obData.daily_goal_minutes} min`; };
  } else {
    body.innerHTML = `
      <div class="ob-head">
        <h2>What do you enjoy watching?</h2>
        <p>Pick a few topics — Sango will build your Japanese ImmersionTube tabs around them.</p>
      </div>
      <div class="ob-chips">
        ${OB_INTERESTS.map(t => `<button class="ob-chip${obData.interests.includes(t) ? ' on' : ''}" data-ob-int="${esc(t)}">${esc(t)}</button>`).join('')}
      </div>`;
  }
}
$('#ob-body').addEventListener('click', e => {
  const th = e.target.closest('[data-ob-theme]');
  if (th) { obData.theme = th.dataset.obTheme; userPrefs.theme = obData.theme; applyTheme(obData.theme); renderOnboardingStep(); return; }
  const lv = e.target.closest('[data-ob-lvl]');
  if (lv) { obData.level = lv.dataset.obLvl; renderOnboardingStep(); return; }
  const tm = e.target.closest('[data-ob-tm]');
  if (tm) { obData.tracking_mode = tm.dataset.obTm; renderOnboardingStep(); return; }
  const ic = e.target.closest('[data-ob-int]');
  if (ic) {
    const val = ic.dataset.obInt;
    if (obData.interests.includes(val)) obData.interests = obData.interests.filter(x => x !== val);
    else obData.interests.push(val);
    renderOnboardingStep();
  }
});
$('#ob-back').onclick = () => { if (obStep > 0) { obStep--; renderOnboardingStep(); } };
async function completeOnboarding() {
  try {
    await api('/api/accounts/onboarding', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(obData)
    });
    $('#onboard-modal').hidden = true;
    ytCatFeeds.clear(); ytHomeData = null;
    await loadState();
    setTab('yt');
    toast('Sango is ready!');
  } catch (e) { toast(e.message, true); }
}
$('#ob-skip').onclick = completeOnboarding;
$('#ob-next').onclick = () => { if (obStep < 3) { obStep++; renderOnboardingStep(); } else completeOnboarding(); };

// Cloud Profile Sync (Cloudflare Worker + R2 union-merge for known words, history, progress & playlists)
$('#s-cloud-sync').onclick = async () => {
  const btn = $('#s-cloud-sync'); btn.disabled = true; btn.textContent = 'Syncing…';
  try {
    const res = await api('/api/cloud/sync', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: $('#s-cloud-url').value.trim() || null,
        secret: $('#s-cloud-sec').value.trim() || null
      })
    });
    state.config = res.config;
    state.history = res.history || state.history;
    state.progress = res.progress || state.progress;
    state.playlists = res.playlists || state.playlists;
    state.stats = res.stats || state.stats;
    if (res.vocab) loadVocabFromState(res.vocab, res.vocab_rev);
    $('#s-cloud-sec').value = '';
    syncSettingsUI();
    renderAll();
    refreshVocabHighlights();
    toast('Cloud profile synced');
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; btn.textContent = 'Sync'; }
};

// Theme swatch click persistence per account
$('#theme-row').addEventListener('click', e => {
  const sw = e.target.closest('[data-theme]');
  if (!sw) return;
  userPrefs.theme = sw.dataset.theme;
  applyTheme(userPrefs.theme);
  persistUserPrefs();
});

// Keyboard (including Shift+Hover trigger & 1/2/3/4 instant word tagging!)
// Global delegated lookup: EVERY .tok app-wide (Subtitles, YT, Word Map, AI, History) is lookup-able via click OR Shift+hover!
window.addEventListener('blur', () => { shiftHeld = false; });
window.addEventListener('focus', () => {
  if (shiftHeld && hoveredTokEl && hoveredTokEl.isConnected && (!popOpen || popAnchorEl !== hoveredTokEl)) {
    openDictPop(hoveredTokEl);
  }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) shiftHeld = false; });
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  lastPointerX = e.clientX; lastPointerY = e.clientY;
  shiftHeld = !!e.shiftKey;
  if (e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body')) return;
  const tok = e.target && e.target.closest ? e.target.closest('.tok') : null;
  if (tok) {
    hoveredTokEl = tok;
    if (e.shiftKey) openDictPop(tok, e);
  }
});
// Works even BEFORE clicking back into an unfocused window: every pointermove carries OS e.shiftKey!
document.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  lastPointerX = e.clientX; lastPointerY = e.clientY;
  shiftHeld = !!e.shiftKey;
  if (e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body')) return;
  const tok = e.target && e.target.closest ? e.target.closest('.tok') : null;
  if (tok) {
    hoveredTokEl = tok;
    if (e.shiftKey) {
      if (!popOpen || popAnchorEl !== tok) {
        openDictPop(tok, e);
      } else {
        const surfChars = [...(tok.dataset.surf || tok.dataset.word || '')].length;
        if (surfChars > 1) {
          const nextOff = Math.min(getClickedCharOffset(tok, e), surfChars - 1);
          if (nextOff !== popCharOff) openDictPop(tok, e);
        }
      }
    }
  } else if (hoveredTokEl && !(e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body'))) {
    hoveredTokEl = null;
  }
}, { passive: true });
document.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  if (e.target && e.target.closest && e.target.closest('#dict-pop,#dict-sub-pop,#pip-dict-body')) return;
  const tok = e.target && e.target.closest ? e.target.closest('.tok') : null;
  if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
  if (tok && hoveredTokEl === tok) {
    hoveredTokEl = null;
    if (popOpen) scheduleCloseDictPop();
  }
});
document.addEventListener('click', e => {
  if (e.target.closest('[data-cal-yes],[data-cal-no],[data-seek-cue],[data-mine-cue],[data-chain-cue],[data-pop-mine],[data-fs-mine],#pip-mine,#dict-pop,#dict-sub-pop,.cmp-word-box')) return;
  // Click-to-lookup is for token chips in Vocab and History (subtitles & Word Overlap use click=toggle Known, Shift=dictionary!)
  const tok = e.target.closest('#v-ai .tok, #home-profile-sec .tok, .h-word-chip.tok');
  if (tok) { openDictPop(tok); }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Shift') {
    shiftHeld = true;
    if (typeof hoveredMonoTokEl !== 'undefined' && hoveredMonoTokEl && hoveredMonoTokEl.isConnected) {
      openSubDictPop(hoveredMonoTokEl, false);
      return;
    }
    if (hoveredTokEl) openDictPop(hoveredTokEl);
    return;
  }
  const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA');
  if (e.altKey && e.key === '1') { e.preventDefault(); selectedAnimeId = null; setTab('anime'); return; }
  if (e.altKey && e.key === '2') { e.preventDefault(); setTab('yt'); return; }
  if (e.altKey && e.key === '3') { e.preventDefault(); setTab('books'); return; }
  if (e.altKey && e.key === '4') { e.preventDefault(); setTab('vocab'); return; }
  if (e.altKey && e.key === '5') { e.preventDefault(); setTab('cards'); return; }
  if (e.altKey && e.key === '6') { e.preventDefault(); setTab('compare'); return; }
  if (e.key === 'Escape') {
    if (typeof exitPseudoFullscreen === 'function' && exitPseudoFullscreen()) return;
    if ($('#cr-crop-modal') && !$('#cr-crop-modal').hidden) { closeProfileCropper(); return; }
    if ($('#ep-syn-pop') && !$('#ep-syn-pop').hidden) { closeEpisodeSynopsisPop(); return; }
    if ($('#sub-ep-pop') && !$('#sub-ep-pop').hidden) { closeSubEpPop(); return; }
    if (!$('#sub-gear-pop').hidden) { closeSubGearPop(); return; }
    if (!$('#fb-modal').hidden) { $('#fb-modal').hidden = true; return; }
    if (!$('#acct-modal').hidden) {
      if (crActiveStage === 'pin' && pendingPinPurpose === 'engine') {
        pendingLoginAcctId = null;
        pendingPinPurpose = 'login';
        pendingEnginePinOnSuccess = null;
        closeAccountsGateAnimated();
      } else if (crActiveStage === 'pin' || crActiveStage === 'edit') {
        const active = state.active_account || (state.accounts || [])[0];
        setCrBackdrop(active?.background_url || CR_DEFAULT_BG);
        transitionCrStage('pick');
      } else if (!acctWelcomeMode) {
        closeAccountsGateAnimated();
      }
      return;
    }
    if (!$('#onboard-modal').hidden) { $('#onboard-modal').hidden = true; return; }
    if (typeof subPopOpen !== 'undefined' && subPopOpen) { closeSubDictPop(); return; }
    if (popOpen) { closeDictPop(true); return; }
    if (synStage > 0) { setSynopsisStage(0); return; }
    if (curTab === 'cards' && cardReturnTab && !typing) {
      returnFromCardStudio();
      return;
    }
    if (curTab === 'yt-play') { clearInterval(ytPollTimer); setTab('yt'); return; }
    if (curTab === 'wordmap') { setTab(wmReturnTab); return; }
    if (curTab === 'subs') { setTab(lastNonSubTab); return; }
    if (curTab === 'anime' && selectedAnimeId) { selectedAnimeId = null; renderAnimeView(); return; }
    if ($('#engine-import-modal') && !$('#engine-import-modal').hidden) { $('#engine-import-modal').hidden = true; return; }
    $('#add-modal').hidden = true; $('#bulk-modal').hidden = true; return;
  }
  if (typing) return;
  // Instant 1/2/3/4 tagging for active lookup or hovered word
  const activeWord = (typeof subPopOpen !== 'undefined' && subPopOpen && subPopWord)
    ? ((subPopData && subPopData[0] && subPopData[0].word) || subPopWord)
    : (popOpen ? getActivePopWord() : (hoveredTokEl ? hoveredTokEl.dataset.word : ''));
  if ((curTab === 'subs' || curTab === 'wordmap' || curTab === 'yt-play' || curTab === 'ai' || isVocabPlaygroundVisible() || (typeof subPopOpen !== 'undefined' && subPopOpen)) && activeWord && !e.altKey && !e.ctrlKey) {
    const tagAndRefresh = (st) => {
      e.preventDefault();
      setWordStatus(activeWord, st);
      if (typeof subPopOpen !== 'undefined' && subPopOpen) {
        if (typeof renderSubDictPop === 'function') renderSubDictPop();
        if (popOpen && typeof renderDictPop === 'function') renderDictPop();
      }
    };
    if (e.key === '1' || e.key === '!') { tagAndRefresh('known'); return; }
    if (e.key === '2' || e.key === '@') { tagAndRefresh('learning'); return; }
    if (e.key === '3' || e.key === '#') { tagAndRefresh('unknown'); return; }
    if (e.key === '4' || e.key === '$') { tagAndRefresh('ignore'); return; }
  }
  // Ctrl + ArrowLeft / ArrowRight: snap previous or next subtitle directly to current playhead!
  if (e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const hasSubPlayer = (curTab === 'subs' && subCues.length > 0)
      || (curTab === 'yt-play' && ytCues.length > 0)
      || (activeMediaSource === 'local' && subCues.length > 0)
      || (activeMediaSource === 'yt' && ytCues.length > 0);
    if (hasSubPlayer && typeof snapSubtitleToPlayhead === 'function') {
      e.preventDefault();
      snapSubtitleToPlayhead(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
  }
  // Subtitle package stepping (A / D and ArrowLeft / ArrowRight) & 1-key Card Mining (C)
  if (!e.metaKey && !e.ctrlKey && !e.altKey) {
    const hasSubPlayer = (curTab === 'subs' && subCues.length > 0)
      || (curTab === 'yt-play' && ytCues.length > 0)
      || (activeMediaSource === 'local' && subCues.length > 0)
      || (activeMediaSource === 'yt' && ytCues.length > 0);
    if (hasSubPlayer && (e.key === 'a' || e.key === 'A' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      stepSubtitleCue(-1);
      return;
    }
    if (hasSubPlayer && (e.key === 'd' || e.key === 'D' || e.key === 'ArrowRight')) {
      e.preventDefault();
      stepSubtitleCue(1);
      return;
    }
    if (e.key === 'c' || e.key === 'C') {
      if (popOpen && popWord) {
        e.preventDefault();
        mineDictLookup($('#dict-pop [data-pop-mine]') || $('#pip-dict-body [data-pop-mine]'));
        return;
      }
      if (hasSubPlayer) {
        e.preventDefault();
        const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
        const fsBtn = isFs ? (document.fullscreenElement || document.webkitFullscreenElement).querySelector('[data-fs-mine]') : null;
        mineActiveSubtitle(null, fsBtn);
        return;
      }
    }
  }
  if (curTab === 'yt-play') {
    if (e.code === 'Space') { e.preventDefault(); ytAdapter.toggle(); return; }
    if (e.key === 'f' || e.key === 'F') { e.preventDefault(); togglePlayerFullscreen('yt'); return; }
    if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      if (document.fullscreenElement || document.webkitFullscreenElement) toggleFsTrace();
      else toggleYtRail();
      return;
    }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); toggleYtRail(); return; }
    if (e.key === 's' || e.key === 'S') {
      if (document.fullscreenElement) { toggleFsSubs(); return; }
      toggleYtSubs(); return;
    }
    if (e.key === 'j' || e.key === 'J') { ytAdapter.seek(ytAdapter.getTime() - 10); return; }
    if (e.key === 'l' || e.key === 'L') { ytAdapter.seek(ytAdapter.getTime() + 10); return; }
  }
  if (curTab === 'subs') {
    if (e.key === 'f' || e.key === 'F') { if (isVideoFilename(currentTrack?.ep?.filename) && !localAudioOnly) { e.preventDefault(); togglePlayerFullscreen('local'); } return; }
    if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      if (document.fullscreenElement || document.webkitFullscreenElement) toggleFsTrace();
      else toggleLocalRail();
      return;
    }
    if (e.key === 'r' || e.key === 'R' || e.key === 'e' || e.key === 'E') { e.preventDefault(); toggleSubEpPop($('#lc-eps')); return; }
    if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      if (document.fullscreenElement) { toggleFsSubs(); return; }
      toggleLocalSubs(); return;
    }
  }
  if (e.code === 'Space') {
    if (activeMediaSource === 'yt' && ytCurrentVideo) { e.preventDefault(); ytAdapter.toggle(); setTimeout(renderDock, 120); }
    else if (activeMediaSource === 'local' && currentTrack) { e.preventDefault(); togglePlayPause(); }
  }
  else if (e.key === 's' || e.key === 'S') { toggleSubsTab(); }
  else if (e.key === 'j' || e.key === 'J') {
    if (activeMediaSource === 'yt' && ytCurrentVideo) ytAdapter.seek(ytAdapter.getTime() - 10);
    else if (activeMediaSource === 'local' && currentTrack) audio.currentTime = Math.max(0, audio.currentTime - 10);
  }
  else if (e.key === 'l' || e.key === 'L') {
    if (activeMediaSource === 'yt' && ytCurrentVideo) ytAdapter.seek(ytAdapter.getTime() + 10);
    else if (activeMediaSource === 'local' && currentTrack) audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10);
  }
  else if (e.key === 'n' || e.key === 'N') { if (activeMediaSource === 'local' && currentTrack) playQueueIndex(queueIdx + 1); }
  else if (e.key === 'p' || e.key === 'P') { if (activeMediaSource === 'local' && currentTrack) playQueueIndex(queueIdx - 1); }
});
document.addEventListener('keyup', e => {
  if (e.key === 'Shift') {
    shiftHeld = false;
    if (popOpen) scheduleCloseDictPop();
    if ($('#sub-scroll')?._syncInspect) $('#sub-scroll')._syncInspect(false);
    if ($('#yt-scroll')?._syncInspect) $('#yt-scroll')._syncInspect(false);
  }
});

/* ================= FULL-SCREEN SUBTITLE OVERLAY + MINGO CINEMA BAR + LIVE STYLE EDITOR ================= */
let fsTraceOn = true;
let fsSubsOn = true;
let fsIdleTimer = 0;
let cinemaIdleTimer = 0;
let ytSpeedIdx = 1;
const YT_SPEEDS = [0.75, 1, 1.25, 1.5, 2];

let fsStyle = { size: 28, bgOp: 72, stroke: 1.2, bottom: 74, color: '#FFFFFF' };
try {
  const savedFs = JSON.parse(localStorage.getItem('mingo_fs_style') || 'null');
  if (savedFs) fsStyle = { ...fsStyle, ...savedFs };
} catch {}

function applyFsStyle() {
  const r = document.documentElement.style;
  r.setProperty('--fs-size', fsStyle.size + 'px');
  r.setProperty('--fs-bg-op', (fsStyle.bgOp / 100).toFixed(2));
  r.setProperty('--fs-stroke', fsStyle.stroke + 'px');
  r.setProperty('--fs-bottom', fsStyle.bottom + 'px');
  r.setProperty('--fs-color', fsStyle.color);
  if ($('#fs-sz')) { $('#fs-sz').value = fsStyle.size; $('#fs-sz-val').textContent = fsStyle.size + 'px'; }
  if ($('#fs-bg')) { $('#fs-bg').value = fsStyle.bgOp; $('#fs-bg-val').textContent = fsStyle.bgOp + '%'; }
  if ($('#fs-st')) { $('#fs-st').value = fsStyle.stroke; $('#fs-st-val').textContent = fsStyle.stroke + 'px'; }
  if ($('#fs-bt')) { $('#fs-bt').value = fsStyle.bottom; $('#fs-bt-val').textContent = fsStyle.bottom + 'px'; }
  $$('#fs-colors .fs-sw').forEach(b => b.classList.toggle('on', b.dataset.fsCol === fsStyle.color));
  try { localStorage.setItem('mingo_fs_style', JSON.stringify(fsStyle)); } catch {}
}
applyFsStyle();

if ($('#fs-sz')) $('#fs-sz').oninput = e => { fsStyle.size = Number(e.target.value) || 28; applyFsStyle(); };
if ($('#fs-bg')) $('#fs-bg').oninput = e => { fsStyle.bgOp = Number(e.target.value); applyFsStyle(); };
if ($('#fs-st')) $('#fs-st').oninput = e => { fsStyle.stroke = Number(e.target.value); applyFsStyle(); };
if ($('#fs-bt')) $('#fs-bt').oninput = e => { fsStyle.bottom = Number(e.target.value) || 74; applyFsStyle(); };
if ($('#fs-colors')) {
  $('#fs-colors').addEventListener('click', e => {
    const sw = e.target.closest('[data-fs-col]');
    if (!sw) return;
    fsStyle.color = sw.dataset.fsCol;
    applyFsStyle();
  });
}

function toggleFsStylePop() {
  const sp = $('#fs-style-pop');
  if (!sp) return;
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (fsEl && sp.parentElement !== fsEl) fsEl.appendChild(sp);
  sp.hidden = !sp.hidden;
  if (!sp.hidden) applyFsStyle();
}

// Mingo Cinema Control Bar for YouTube (replaces competing YT controls completely!)
function syncYtStageChannelPill() {
  const btn = $('#yt-stage-ch-btn');
  if (!btn || !ytCurrentVideo) return;
  const name = ytCurrentVideo.channel || 'Channel';
  $('#yt-stage-ch-name').textContent = name;
  const pfpSlot = $('#yt-stage-ch-pfp');
  if (pfpSlot) {
    if (ytCurrentVideo.channel_pfp) {
      pfpSlot.innerHTML = `<img src="${esc(ytCurrentVideo.channel_pfp)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block">`;
    } else {
      pfpSlot.textContent = (name.trim()[0] || 'Y').toUpperCase();
    }
  }
  syncYtPlayerActionBtns();
}
if ($('#yt-play-wl')) {
  $('#yt-play-wl').onclick = e => {
    e.stopPropagation();
    if (!ytCurrentVideo) return;
    toggleYtWatchLater({
      id: ytCurrentVideo.id,
      title: ytCurrentVideo.title || '',
      channel: ytCurrentVideo.channel || '',
      channel_id: ytCurrentVideo.channel_id || '',
      channel_pfp: ytCurrentVideo.channel_pfp || '',
      duration_secs: ytAdapter.getDuration() || ytCurrentVideo.duration_secs || 0,
    });
  };
}
if ($('#yt-stage-sub-btn')) {
  $('#yt-stage-sub-btn').onclick = e => {
    e.stopPropagation();
    if (!ytCurrentVideo || !ytCurrentVideo.channel_id) return;
    toggleYtSubscription({
      channel_id: ytCurrentVideo.channel_id,
      name: ytCurrentVideo.channel || 'Channel',
      pfp: ytCurrentVideo.channel_pfp || '',
    });
  };
}
if ($('#yt-stage-ch-btn')) {
  $('#yt-stage-ch-btn').onclick = e => {
    e.stopPropagation();
    if (!ytCurrentVideo) return;
    const curFs = document.fullscreenElement || document.webkitFullscreenElement;
    if (curFs) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
    if (ytCurrentVideo.channel_id) {
      setTab('yt');
      openYtChannel(ytCurrentVideo.channel_id, ytCurrentVideo.channel || '', ytCurrentVideo.channel_pfp || '');
    } else if (ytCurrentVideo.channel) {
      setTab('yt');
      $('#yt-url').value = ytCurrentVideo.channel;
      addYtUrl();
    }
  };
}
function syncYtCinemaBar() {
  const stage = $('#yt-stage-fs');
  if (!stage || curTab !== 'yt-play') return;
  syncYtStageChannelPill();
  const playing = ytAdapter.isPlaying();
  stage.classList.toggle('cinema-paused', !playing);
  const pb = $('#yc-play');
  if (pb && pb.dataset.playing !== (playing ? '1' : '0')) {
    pb.dataset.playing = playing ? '1' : '0';
    pb.innerHTML = playing ? IC_PAUSE : IC_PLAY;
  }
  const cpb = $('#yt-center-play');
  if (cpb && cpb.dataset.playing !== (playing ? '1' : '0')) {
    cpb.dataset.playing = playing ? '1' : '0';
    cpb.innerHTML = playing ? IC_PAUSE_LG : IC_PLAY_LG;
    cpb.setAttribute('aria-label', playing ? 'Pause video' : 'Play video');
  }
  const cur = safeFinitePos(ytAdapter.getTime());
  const dur = safeYtDuration();
  const fill = $('#yc-fill');
  if (fill) fill.style.width = dur > 0 ? Math.min(100, (cur / dur) * 100).toFixed(2) + '%' : '0%';
  const tm = $('#yc-time');
  if (tm) tm.textContent = dur > 0 ? `${fmtClock(cur)} / ${fmtClock(dur)}` : fmtClock(cur);
}
let ytCinemaWakeTimer = 0;
function hideYtCinemaChrome() {
  const stage = $('#yt-stage-fs');
  if (!stage) return;
  clearTimeout(ytCinemaWakeTimer);
  ytCinemaWakeTimer = 0;
  clearTimeout(cinemaIdleTimer);
  stage.classList.remove('cinema-show');
  stage.classList.add('cinema-chrome-hidden');
  const ov = stage.querySelector('.fs-overlay');
  if (ov) ov.classList.add('fs-idle');
  if (typeof closeSubGearPop === 'function' && !$('#sub-gear-pop')?.hidden) closeSubGearPop();
  if ($('#fs-style-pop') && !$('#fs-style-pop').hidden) $('#fs-style-pop').hidden = true;
  if (popOpen) closeDictPop(true);
}
function bumpYtCinemaBar(immediate = false) {
  const stage = $('#yt-stage-fs');
  if (!stage) return;
  stage.classList.remove('cinema-chrome-hidden');
  const isShown = stage.classList.contains('cinema-show') || stage.classList.contains('cinema-paused');
  const showNow = () => {
    clearTimeout(ytCinemaWakeTimer);
    ytCinemaWakeTimer = 0;
    stage.classList.remove('cinema-chrome-hidden');
    stage.classList.add('cinema-show');
    clearTimeout(cinemaIdleTimer);
    cinemaIdleTimer = setTimeout(() => {
      if (stage.classList.contains('gear-open')) return;
      stage.classList.remove('cinema-show');
    }, isTouchMobile() ? 3600 : 2200);
  };
  if (immediate || isShown) {
    showNow();
  } else if (!ytCinemaWakeTimer) {
    ytCinemaWakeTimer = setTimeout(showNow, 175);
  }
}

/* YouTube-Style Double-Tap Left / Right -> Previous / Next Subtitle (rotation-aware for portrait & rotated landscape!) */
const dtFlashTimers = new WeakMap();
function getStageRelX(stageEl, shieldEl, clientX, clientY) {
  const r = shieldEl.getBoundingClientRect();
  if (!r.width || !r.height) return 0.5;
  if (stageEl && stageEl.classList.contains('mobile-fs-rotated')) {
    return Math.max(0, Math.min(1, (clientY - r.top) / r.height));
  }
  return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
}
function showDoubleTapFlash(flashEl, zone, streak = 1) {
  if (!flashEl) return;
  flashEl.classList.remove('left', 'right', 'show');
  flashEl.classList.add(zone < 0 ? 'left' : 'right');
  const lbl = zone < 0
    ? (streak > 1 ? `Prev ×${streak}` : 'Prev sub')
    : (streak > 1 ? `Next ×${streak}` : 'Next sub');
  flashEl.innerHTML = `<span class="dt-chev">${zone < 0 ? '«' : '»'}</span><span>${lbl}</span>`;
  void flashEl.offsetWidth;
  flashEl.classList.add('show');
  clearTimeout(dtFlashTimers.get(flashEl));
  dtFlashTimers.set(flashEl, setTimeout(() => {
    flashEl.classList.remove('show');
  }, 520));
}

const ytShield = $('#yt-touch-shield');
if (ytShield) {
  let shieldClickTimer = 0;
  let dtPendingTimer = 0, dtPendingZone = 0, dtPendingAt = 0;
  let dtLastZone = 0, dtLastAt = 0, dtStreak = 0;
  ytShield.addEventListener('click', e => {
    e.stopPropagation();
    if (window._mobDragJustEndedAt && (Date.now() - window._mobDragJustEndedAt) < 280) return;
    if (popOpen) { closeDictPop(true); return; }
    if (!$('#sub-gear-pop')?.hidden || !$('#fs-style-pop')?.hidden) { hideYtCinemaChrome(); return; }
    const stage = $('#yt-stage-fs');
    const inFs = !!getActiveFsEl();
    if (isTouchMobile() || inFs) {
      const toggleTwoTapChrome = () => {
        const ov = stage?.querySelector('.fs-overlay');
        const chromeHidden = stage?.classList.contains('cinema-chrome-hidden');
        const shown = !chromeHidden && (
          stage?.classList.contains('cinema-show')
          || stage?.classList.contains('cinema-paused')
          || (inFs && ov && !ov.classList.contains('fs-idle'))
        );
        if (shown) {
          hideYtCinemaChrome();
        } else {
          bumpYtCinemaBar(true);
          if (inFs) bumpFsHud(true);
          syncYtCinemaBar();
        }
      };
      const relX = getStageRelX(stage, ytShield, e.clientX, e.clientY);
      const zone = relX < 0.36 ? -1 : (relX > 0.64 ? 1 : 0);
      if (isTouchMobile() && zone !== 0) {
        const now = Date.now();
        const flashEl = $('#yt-dt-flash');
        if (zone === dtLastZone && (now - dtLastAt) < 650) {
          dtStreak++;
          dtLastAt = now;
          stepSubtitleCue(zone, true);
          showDoubleTapFlash(flashEl, zone, dtStreak);
          return;
        }
        if (dtPendingTimer && zone === dtPendingZone && (now - dtPendingAt) < 360) {
          clearTimeout(dtPendingTimer);
          dtPendingTimer = 0;
          dtLastZone = zone;
          dtLastAt = now;
          dtStreak = 1;
          stepSubtitleCue(zone, true);
          showDoubleTapFlash(flashEl, zone, 1);
          return;
        }
        clearTimeout(dtPendingTimer);
        dtPendingZone = zone;
        dtPendingAt = now;
        dtPendingTimer = setTimeout(() => {
          dtPendingTimer = 0;
          toggleTwoTapChrome();
        }, 250);
        return;
      }
      clearTimeout(dtPendingTimer);
      dtPendingTimer = 0;
      toggleTwoTapChrome();
      return;
    }
    bumpYtCinemaBar(true);
    if (shieldClickTimer) {
      clearTimeout(shieldClickTimer);
      shieldClickTimer = 0;
      togglePlayerFullscreen('yt');
    } else {
      shieldClickTimer = setTimeout(() => {
        shieldClickTimer = 0;
        ytAdapter.toggle();
        setTimeout(syncYtCinemaBar, 120);
      }, 210);
    }
  });
}
if ($('#yt-center-play')) {
  $('#yt-center-play').onclick = e => {
    e.stopPropagation();
    bumpYtCinemaBar(true);
    if (getActiveFsEl()) bumpFsHud(true);
    ytAdapter.toggle();
    setTimeout(syncYtCinemaBar, 120);
  };
}
if ($('#yt-stage-fs')) {
  $('#yt-stage-fs').addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' && !isPhoneDevice() && !isTouchMobile()) bumpYtCinemaBar(false);
  }, { passive: true });
  $('#yt-stage-fs').addEventListener('pointerleave', e => {
    if (e.pointerType === 'touch') return;
    clearTimeout(ytCinemaWakeTimer);
    ytCinemaWakeTimer = 0;
    clearTimeout(cinemaIdleTimer);
    if (!$('#yt-stage-fs').classList.contains('gear-open')) {
      $('#yt-stage-fs').classList.remove('cinema-show');
    }
  });
}
if ($('#yt-cinema-bar')) $('#yt-cinema-bar').addEventListener('click', e => e.stopPropagation());
if ($('#yc-play')) $('#yc-play').onclick = e => { e.stopPropagation(); ytAdapter.toggle(); setTimeout(syncYtCinemaBar, 120); };
if ($('#yc-fs')) $('#yc-fs').onclick = e => { e.stopPropagation(); togglePlayerFullscreen('yt'); };
if ($('#yc-spd')) $('#yc-spd').onclick = e => {
  e.stopPropagation();
  ytSpeedIdx = (ytSpeedIdx + 1) % YT_SPEEDS.length;
  const r = YT_SPEEDS[ytSpeedIdx];
  try { if (ytPlayer?.setPlaybackRate) ytPlayer.setPlaybackRate(r); } catch {}
  $('#yc-spd').textContent = r + '×';
};
if ($('#yc-mute')) $('#yc-mute').onclick = e => {
  e.stopPropagation();
  try {
    const nextMuted = !(ytPlayer?.isMuted ? ytPlayer.isMuted() : getSavedMuted());
    if (nextMuted) ytPlayer?.mute?.();
    else ytPlayer?.unMute?.();
    saveVolumePrefs(getSavedVolume(), nextMuted);
  } catch {}
};
if ($('#yc-vol')) $('#yc-vol').oninput = e => {
  const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
  const v01 = pct / 100;
  try {
    if (ytPlayer?.setVolume) {
      if (v01 > 0) ytPlayer.unMute?.();
      ytPlayer.setVolume(pct);
    }
  } catch {}
  saveVolumePrefs(v01, v01 <= 0);
};
const ycScrub = $('#yc-scrub');
if (ycScrub) {
  let ycScrubbing = false;
  const seekYc = e => {
    const r = ycScrub.getBoundingClientRect();
    const rot = $('#yt-stage-fs')?.classList.contains('mobile-fs-rotated');
    const span = rot ? r.height : r.width;
    if (!(span > 0)) return;
    const frac = Math.max(0, Math.min(1, rot ? ((e.clientY - r.top) / r.height) : ((e.clientX - r.left) / r.width)));
    const dur = safeYtDuration();
    if (dur > 0) { ytAdapter.seek(frac * dur); syncYtSubtitles(true); syncYtCinemaBar(); }
  };
  ycScrub.addEventListener('pointerdown', e => { e.stopPropagation(); ycScrubbing = true; ycScrub.setPointerCapture(e.pointerId); seekYc(e); });
  ycScrub.addEventListener('pointermove', e => { if (ycScrubbing) seekYc(e); });
  ycScrub.addEventListener('pointerup', () => { ycScrubbing = false; saveYtProgress(false, false); });
}

function lowerOutSubDock(dock) {
  if (!dock) return;
  clearTimeout(dock._lowerTimer);
  dock._lowerTimer = 0;
  dock.dataset.curKey = '';
  dock.dataset.cueIdx = '';
  const row = dock.querySelector('.sub-row');
  if (!row) {
    dock.classList.remove('is-lowering');
    if (dock.innerHTML !== '') dock.innerHTML = '';
    return;
  }
  if (dock.classList.contains('is-lowering')) return;
  dock.classList.add('is-lowering');
  row.classList.remove('stage-fresh');
  row.classList.add('stage-lowering');
  dock._lowerTimer = setTimeout(() => {
    dock._lowerTimer = 0;
    dock.classList.remove('is-lowering');
    if (dock.dataset.curKey === '') dock.innerHTML = '';
  }, 290);
}

function alignDockButtonsToBaseText(dock) {
  if (!dock) return;
  const subText = dock.querySelector('.sub-text');
  if (!subText) { dock.style.removeProperty('--sub-btn-top'); return; }
  const dr = dock.getBoundingClientRect();
  if (dr.height < 4) return;
  let minTop = Infinity, maxBot = -Infinity;
  const walker = document.createTreeWalker(subText, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      if (n.parentElement && n.parentElement.closest('rt, rp')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const range = document.createRange();
  let node;
  while ((node = walker.nextNode())) {
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.height > 0 && rect.width > 0) {
      if (rect.top < minTop) minTop = rect.top;
      if (rect.bottom > maxBot) maxBot = rect.bottom;
    }
  }
  if (minTop < maxBot && isFinite(minTop)) {
    const midY = ((minTop + maxBot) / 2) - dr.top;
    dock.style.setProperty('--sub-btn-top', `${midY.toFixed(1)}px`);
  } else {
    dock.style.removeProperty('--sub-btn-top');
  }
}

function syncStageSubDock(isYt = false, force = false) {
  const dock = $(isYt ? '#yt-stage-sub' : '#local-stage-sub');
  if (!dock) return;
  if (!force && popOpen && popAnchorEl && dock.contains(popAnchorEl)) return;
  const curRow = $(isYt ? '#yt-feed .sub-row.cur' : '#sub-feed .sub-row.cur');
  const cues = isYt ? ytCues : subCues;
  if (!curRow) {
    if (dock.dataset.curKey !== '' || dock.innerHTML !== '') {
      lowerOutSubDock(dock);
    }
    return;
  }
  clearTimeout(dock._lowerTimer);
  dock._lowerTimer = 0;
  dock.classList.remove('is-lowering');
  const idxNum = Number(curRow.dataset.subIdx);
  const cueObj = cues[idxNum];
  const normTxt = cueObj ? (cueObj.text || '').replace(/\s+/g, ' ').trim() : '';
  const starId = (typeof findMinedCardForCue === 'function' && normTxt) ? findMinedCardForCue(normTxt) : '';
  const srcKey = isYt ? 'youtube' : 'anime';
  const chainSet = (typeof subChainSel !== 'undefined' && subChainSel[srcKey]) ? subChainSel[srcKey] : null;
  const isChained = !!(chainSet && chainSet.has(idxNum));
  const hasChain = !!(chainSet && chainSet.size > 0);
  const starSig = `${userPrefs.hl_star_1!==false?1:0}${userPrefs.hl_star_2!==false?1:0}${userPrefs.hl_star_3!==false?1:0}${userPrefs.hl_star_4!==false?1:0}${userPrefs.hl_star_5!==false?1:0}`;
  const vSig = `${vocab.known.size}|${vocab.learning.size}|${vocab.ignored.size}|${vocab.priority.size}|${starSig}|${isChained?1:0}|${hasChain?1:0}`;
  const t1v = curRow.style.getPropertyValue('--t1-v') || '';
  const key = `${idxNum}|${curRow.className}|${t1v}|${starId}|${vSig}`;
  if (!force && dock.dataset.curKey === key) return;

  // Preserve active mining orb animation if mining this exact same subtitle cue
  const prevCueIdx = dock.dataset.cueIdx || '';
  const cueSwitched = prevCueIdx !== String(idxNum);
  const prevMine = dock.querySelector('.stage-sub-mine.mining');
  const sameCueMining = prevMine && !cueSwitched;

  dock.dataset.curKey = key;
  dock.dataset.cueIdx = String(idxNum);
  dock.classList.toggle('has-chain', hasChain);
  const clone = curRow.cloneNode(true);
  clone.removeAttribute('id');
  clone.classList.toggle('stage-fresh', cueSwitched);
  clone.style.opacity = '1';
  clone.style.filter = 'none';
  clone.style.transform = 'none';
  dock.innerHTML = '';
  const chkBtn = document.createElement('button');
  chkBtn.type = 'button';
  chkBtn.className = 'stage-sub-chk' + (isChained ? ' on' : '');
  chkBtn.dataset.stageSubChk = String(idxNum);
  chkBtn.setAttribute('aria-label', 'Select subtitle to chain');
  chkBtn.title = 'Select to chain multiple subtitles (Shift+Click for range)';
  chkBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  dock.appendChild(chkBtn);
  dock.appendChild(clone);
  if (typeof applyVideoSubFilterToNodes === 'function') applyVideoSubFilterToNodes();

  let mineBtn;
  if (sameCueMining) {
    mineBtn = prevMine;
  } else {
    mineBtn = document.createElement('button');
    mineBtn.type = 'button';
    mineBtn.className = 'stage-sub-mine';
    if (starId) {
      mineBtn.classList.add('is-anki-star');
      mineBtn.dataset.openAnkiStar = starId;
      mineBtn.title = 'Anki Card — click to open in Card Creator';
      mineBtn.innerHTML = IC_ANKI_STAR;
    } else {
      mineBtn.dataset.stageSubMine = '1';
      mineBtn.title = (isChained && chainSet && chainSet.size > 1)
        ? `Mine ${chainSet.size} chained subtitles (C)`
        : 'Create Anki Card (C)';
      mineBtn.innerHTML = IC_CAP_PLUS;
    }
  }
  dock.appendChild(mineBtn);
  alignDockButtonsToBaseText(dock);
}

function syncFullscreenOverlay() {
  ['#fs-overlay-yt', '#fs-overlay-local'].forEach(sel => {
    const ov = $(sel);
    if (!ov) return;
    ov.classList.toggle('fs-trace-off', !fsTraceOn);
    ov.classList.toggle('fs-subs-off', !fsSubsOn);
    const trBtn = ov.querySelector('[data-fs-trace]');
    const sbBtn = ov.querySelector('[data-fs-subs]');
    if (trBtn) trBtn.classList.toggle('on', fsTraceOn);
    if (sbBtn) sbBtn.classList.toggle('on', fsSubsOn);
  });

  const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.querySelector('.ipad-pseudo-fs');
  if (!fsEl) return;
  const isYt = fsEl.id === 'yt-stage-fs';
  const trEl = $(isYt ? '#fs-trace-yt' : '#fs-trace-local');
  const subEl = $(isYt ? '#fs-sub-yt' : '#fs-sub-local');
  const titleEl = $(isYt ? '#fs-title-yt' : '#fs-title-local');
  if (titleEl) {
    const srcTitle = $(isYt ? '#yt-play-title' : '#sub-head-title');
    const ttl = (srcTitle?.textContent || '').trim();
    if (titleEl.textContent !== ttl) titleEl.textContent = ttl;
  }

  if (trEl) {
    const srcTrace = $(isYt ? '#yt-trace-line' : '#local-trace-line');
    const txt = (srcTrace?.textContent || '').trim();
    if (trEl.textContent !== txt) trEl.textContent = txt;
  }
  if (subEl && !(popOpen && popAnchorEl && subEl.contains(popAnchorEl))) {
    const curRow = $(isYt ? '#yt-feed .sub-row.cur' : '#sub-feed .sub-row.cur');
    const cues = isYt ? ytCues : subCues;
    const fsIdxNum = curRow ? Number(curRow.dataset.subIdx) : -1;
    const cueObj = curRow ? cues[fsIdxNum] : null;
    const fsStarId = (cueObj && typeof findMinedCardForCue === 'function')
      ? findMinedCardForCue((cueObj.text || '').replace(/\s+/g, ' ').trim())
      : '';
    const fsSrcKey = isYt ? 'youtube' : 'anime';
    const fsChainSet = (typeof subChainSel !== 'undefined' && subChainSel[fsSrcKey]) ? subChainSel[fsSrcKey] : null;
    const fsIsChained = !!(fsChainSet && fsIdxNum >= 0 && fsChainSet.has(fsIdxNum));
    const fsHasChain = !!(fsChainSet && fsChainSet.size > 0);
    const starSig = `${userPrefs.hl_star_1!==false?1:0}${userPrefs.hl_star_2!==false?1:0}${userPrefs.hl_star_3!==false?1:0}${userPrefs.hl_star_4!==false?1:0}${userPrefs.hl_star_5!==false?1:0}`;
    const vSig = `${vocab.known.size}|${vocab.learning.size}|${vocab.ignored.size}|${vocab.priority.size}|${starSig}|${fsIsChained?1:0}|${fsHasChain?1:0}`;
    const key = curRow ? (curRow.dataset.subIdx + '|' + curRow.className + '|' + fsStarId + '|' + vSig) : '';
    if (subEl.dataset.curKey !== key) {
      if (curRow) {
        clearTimeout(subEl._lowerTimer);
        subEl._lowerTimer = 0;
        subEl.classList.remove('is-lowering');
        subEl.classList.toggle('has-chain', fsHasChain);
        subEl.dataset.curKey = key;
        const clone = curRow.cloneNode(true);
        clone.removeAttribute('id');
        clone.style.opacity = '1';
        clone.style.filter = 'none';
        clone.style.transform = 'none';
        subEl.innerHTML = '';
        const fsChk = document.createElement('button');
        fsChk.type = 'button';
        fsChk.className = 'fs-sub-chk' + (fsIsChained ? ' on' : '');
        fsChk.dataset.fsSubChk = String(fsIdxNum);
        fsChk.setAttribute('aria-label', 'Select subtitle to chain');
        fsChk.title = 'Select to chain multiple subtitles (Shift+Click for range)';
        fsChk.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
        subEl.appendChild(fsChk);
        subEl.appendChild(clone);
        if (typeof applyVideoSubFilterToNodes === 'function') applyVideoSubFilterToNodes();
        const mineDot = document.createElement('button');
        mineDot.type = 'button';
        mineDot.className = 'fs-sub-mine';
        mineDot.dataset.fsSubMine = '1';
        if (fsStarId) {
          mineDot.classList.add('is-anki-star');
          mineDot.removeAttribute('data-fs-sub-mine');
          mineDot.dataset.openAnkiStar = fsStarId;
          mineDot.title = 'Anki Card — click to open in Card Creator';
          mineDot.innerHTML = IC_ANKI_STAR;
        } else {
          mineDot.title = (fsIsChained && fsChainSet && fsChainSet.size > 1)
            ? `Mine ${fsChainSet.size} chained subtitles (C)`
            : 'Create Anki Card (C)';
          mineDot.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
        }
        subEl.appendChild(mineDot);
        alignDockButtonsToBaseText(subEl);
      } else {
        lowerOutSubDock(subEl);
      }
    }
  }
}

function toggleFsTrace() {
  fsTraceOn = !fsTraceOn;
  userPrefs.show_trace = fsTraceOn;
  $('#v-yt-play')?.classList.toggle('trace-off', !fsTraceOn);
  $('#v-subs')?.classList.toggle('trace-off', !fsTraceOn);
  $('#sg-trace-sw')?.classList.toggle('on', fsTraceOn);
  syncFullscreenOverlay();
  bumpFsHud();
  persistUserPrefs();
}
function toggleFsSubs() { fsSubsOn = !fsSubsOn; syncFullscreenOverlay(); bumpFsHud(); }

function getActiveFsEl() {
  return document.fullscreenElement || document.webkitFullscreenElement || document.querySelector('.ipad-pseudo-fs');
}

let mobileAutoFsActive = false;
let mobileFsManualExitLandscape = false;
function getActiveMobileVideoStage() {
  if (curTab === 'subs' && !localAudioOnly && isVideoFilename(currentTrack?.ep?.filename)) return $('#local-vid-wrap');
  if (curTab === 'yt-play' && !ytAudioOnly) return $('#yt-stage-fs');
  return null;
}

function syncMobileFsRotation() {
  const isPhone = isPhoneDevice();
  const isLandscape = window.innerWidth > window.innerHeight;
  const activeStage = getActiveMobileVideoStage();
  let fsEl = getActiveFsEl();

  if (isPhone && activeStage) {
    if (isLandscape) {
      // Strictly 2 modes on mobile (Portrait OR Fullscreen Landscape — NEVER desktop half-mode with previous subtitles!)
      if (!fsEl && !mobileFsManualExitLandscape) {
        mobileAutoFsActive = true;
        enterPseudoFullscreen(activeStage);
        return;
      }
      if (fsEl) mobileAutoFsActive = true;
    } else {
      mobileFsManualExitLandscape = false;
      if (fsEl && mobileAutoFsActive) {
        mobileAutoFsActive = false;
        exitAnyFullscreen();
        return;
      }
    }
  } else if (!isLandscape) {
    mobileFsManualExitLandscape = false;
  }

  fsEl = getActiveFsEl();
  const isNarrowDevice = Math.min(window.innerWidth, window.innerHeight) <= 680 || isTouchMobile();
  const wantRotate = !!(fsEl && isNarrowDevice && window.innerHeight > window.innerWidth);
  ['#local-vid-wrap', '#yt-stage-fs'].forEach(sel => {
    const el = $(sel);
    if (el) el.classList.toggle('mobile-fs-rotated', wantRotate && el === fsEl);
  });
  document.body.classList.toggle('mobile-fs-rotated', wantRotate);
}

function exitPseudoFullscreen() {
  const pf = document.querySelector('.ipad-pseudo-fs');
  if (pf) {
    pf.classList.remove('ipad-pseudo-fs', 'mobile-fs-rotated');
    document.body.classList.remove('pseudo-fs-active', 'mobile-fs-rotated');
    try { screen.orientation?.unlock?.(); } catch {}
    onFullscreenChange();
    return true;
  }
  return false;
}

function exitAnyFullscreen() {
  let did = exitPseudoFullscreen();
  const curFs = document.fullscreenElement || document.webkitFullscreenElement;
  if (curFs) {
    did = true;
    try { screen.orientation?.unlock?.(); } catch {}
    if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
  }
  return did;
}

function enterPseudoFullscreen(target) {
  if (!target) return;
  if (typeof dismissAllMobileSheets === 'function') dismissAllMobileSheets(false);
  target.classList.add('ipad-pseudo-fs');
  document.body.classList.add('pseudo-fs-active');
  try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch {}
  syncMobileFsRotation();
  onFullscreenChange();
}

function togglePlayerFullscreen(kind) {
  if (getActiveFsEl()) {
    mobileAutoFsActive = false;
    if (isPhoneDevice() && window.innerWidth > window.innerHeight) {
      mobileFsManualExitLandscape = true;
      try { screen.orientation?.lock?.('portrait').catch(() => {}); } catch {}
    }
    exitAnyFullscreen();
    return;
  }
  mobileFsManualExitLandscape = false;
  mobileAutoFsActive = false;
  const target = kind === 'yt' ? $('#yt-stage-fs') : $('#local-vid-wrap');
  if (!target) return;
  if (typeof dismissAllMobileSheets === 'function') dismissAllMobileSheets(false);
  const isPhone = isPhoneDevice();
  const isPortrait = window.innerHeight > window.innerWidth;
  if (isPhone && isPortrait) {
    // Portrait phone: try native Fullscreen + hardware landscape lock on Android; if unavailable (iOS Safari) or lock denied (portrait-lock on), immediately enter smooth CSS-rotated landscape pseudo-fullscreen!
    const canTryNativeLock = !!(target.requestFullscreen && screen.orientation && typeof screen.orientation.lock === 'function' && /Android/i.test(navigator.userAgent));
    if (canTryNativeLock) {
      target.requestFullscreen().then(() => {
        screen.orientation.lock('landscape').catch(() => {
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          enterPseudoFullscreen(target);
        });
      }).catch(() => enterPseudoFullscreen(target));
    } else {
      enterPseudoFullscreen(target);
    }
    return;
  }
  if (isPhone) {
    enterPseudoFullscreen(target);
    return;
  }
  if (target.requestFullscreen) {
    target.requestFullscreen().catch(() => enterPseudoFullscreen(target));
  } else if (target.webkitRequestFullscreen) {
    try { target.webkitRequestFullscreen(); }
    catch { enterPseudoFullscreen(target); }
  } else {
    enterPseudoFullscreen(target);
  }
}

window.addEventListener('orientationchange', () => setTimeout(syncMobileFsRotation, 80), { passive: true });

let fsHudWakeTimer = 0;
function bumpFsHud(immediate = false) {
  const fsEl = getActiveFsEl();
  if (!fsEl) return;
  const ov = fsEl.querySelector('.fs-overlay');
  if (!ov) return;
  const isShown = !ov.classList.contains('fs-idle');
  const showNow = () => {
    clearTimeout(fsHudWakeTimer);
    fsHudWakeTimer = 0;
    ov.classList.remove('fs-idle');
    clearTimeout(fsIdleTimer);
    fsIdleTimer = setTimeout(() => {
      const sp = $('#fs-style-pop');
      const gp = $('#sub-gear-pop');
      const ep = $('#sub-ep-pop');
      if ((sp && !sp.hidden) || (gp && !gp.hidden) || (ep && !ep.hidden) || popOpen) return;
      if (getActiveFsEl()) ov.classList.add('fs-idle');
    }, isTouchMobile() ? 3600 : 2400);
  };
  if (immediate || isShown) {
    showNow();
  } else if (!fsHudWakeTimer) {
    fsHudWakeTimer = setTimeout(showNow, 175);
  }
}

function onFullscreenChange() {
  const fsEl = getActiveFsEl();
  const dp = $('#dict-pop');
  const dsp = $('#dict-sub-pop');
  const sp = $('#fs-style-pop');
  const gp = $('#sub-gear-pop');
  const tp = $('#toast');
  if (fsEl) {
    syncMobileFsRotation();
    // Reparent #dict-pop, #dict-sub-pop, #sub-gear-pop, #fs-style-pop & #toast inside fullscreen element so they render ABOVE fullscreen video!
    if (dp && dp.parentElement !== fsEl) fsEl.appendChild(dp);
    if (dsp && dsp.parentElement !== fsEl) fsEl.appendChild(dsp);
    if (sp && sp.parentElement !== fsEl) fsEl.appendChild(sp);
    if (tp && tp.parentElement !== fsEl) fsEl.appendChild(tp);
    if (typeof syncSubGearMount === 'function') syncSubGearMount();
    syncFullscreenOverlay();
    bumpFsHud(true);
    if (fsEl.id === 'local-vid-wrap') bumpLocalCinemaBar(true);
    else if (fsEl.id === 'yt-stage-fs') bumpYtCinemaBar(true);
    syncMobileBackdrop();
  } else {
    clearTimeout(fsIdleTimer);
    clearTimeout(fsHudWakeTimer);
    fsHudWakeTimer = 0;
    try { screen.orientation?.unlock?.(); } catch {}
    ['#local-vid-wrap', '#yt-stage-fs'].forEach(sel => $(sel)?.classList.remove('mobile-fs-rotated', 'cinema-chrome-hidden'));
    document.body.classList.remove('mobile-fs-rotated', 'pseudo-fs-active');
    if (dp && dp.parentElement !== document.body) document.body.appendChild(dp);
    if (dsp && dsp.parentElement !== document.body) document.body.appendChild(dsp);
    if (sp) { sp.hidden = true; if (sp.parentElement !== document.body) document.body.appendChild(sp); }
    if (tp && tp.parentElement !== document.body) document.body.appendChild(tp);
    if (gp && !gp.hidden) closeSubGearPop();
    if (typeof closeSubEpPop === 'function') closeSubEpPop();
    if (typeof syncSubGearMount === 'function') syncSubGearMount();
    closeDictPop(false);
    syncMobileBackdrop();
  }
}
document.addEventListener('fullscreenchange', onFullscreenChange);
document.addEventListener('webkitfullscreenchange', onFullscreenChange);

['#yt-stage-fs', '#local-vid-wrap'].forEach(sel => {
  const stage = $(sel);
  if (!stage) return;
  stage.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' && !isPhoneDevice() && !isTouchMobile()) bumpFsHud(false);
  }, { passive: true });
  stage.addEventListener('pointerleave', () => { clearTimeout(fsHudWakeTimer); fsHudWakeTimer = 0; });
  $$('[data-fs-mine]', stage).forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    mineActiveSubtitle(sel === '#yt-stage-fs' ? 'youtube' : 'anime', b);
  }));
  $$('[data-fs-trace]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFsTrace(); }));
  $$('[data-fs-subs]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFsSubs(); }));
  $$('[data-fs-style]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFsStylePop(); }));
  $$('[data-fs-next]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); playNextLocalEpisode(); }));
  $$('[data-fs-eps]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleSubEpPop(b); }));
  $$('[data-fs-gear]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleSubGearPop(b); }));
  $$('[data-fs-exit]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); togglePlayerFullscreen(); }));
  stage.addEventListener('click', e => {
    const sp = $('#fs-style-pop');
    if (sp && !sp.hidden && !e.target.closest('#fs-style-pop') && !e.target.closest('[data-fs-style]')) sp.hidden = true;
    const gp = $('#sub-gear-pop');
    if (gp && !gp.hidden && !gp.contains(e.target) && !e.target.closest('#yt-sub-gear,#sub-gear,#lc-gear,#yc-gear,[data-fs-gear]')) closeSubGearPop();
    const ep = $('#sub-ep-pop');
    if (ep && !ep.hidden && !ep.contains(e.target) && !e.target.closest('#lc-eps,#sub-eps-btn,[data-fs-eps]')) closeSubEpPop();
    if (popOpen && !e.target.closest('#dict-pop') && !e.target.closest('#dict-sub-pop') && !e.target.closest('.tok')) closeDictPop(true);
  });
  const stageDock = stage.querySelector('.stage-sub-dock');
  if (stageDock) {
    const isYtStage = sel === '#yt-stage-fs';
    stageDock.addEventListener('pointerover', e => {
      if (e.pointerType === 'touch') return;
      shiftHeld = !!e.shiftKey;
      const tok = e.target.closest('.tok');
      if (tok) { hoveredTokEl = tok; if (e.shiftKey || shiftHeld) openDictPop(tok, e); }
    });
    stageDock.addEventListener('pointerout', e => {
      if (e.pointerType === 'touch') return;
      const tok = e.target.closest('.tok');
      if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
      if (tok && hoveredTokEl === tok) { hoveredTokEl = null; if (popOpen) scheduleCloseDictPop(); }
    });
    stageDock.addEventListener('click', e => {
      e.stopPropagation();
      const stageChk = e.target.closest('[data-stage-sub-chk]');
      if (stageChk) {
        toggleSubChainCue(isYtStage ? 'youtube' : 'anime', +stageChk.dataset.stageSubChk, !!e.shiftKey);
        return;
      }
      const openStar = e.target.closest('[data-open-anki-star]');
      if (openStar) {
        openMinedCardById(openStar.dataset.openAnkiStar);
        return;
      }
      const subMine = e.target.closest('[data-stage-sub-mine]');
      if (subMine) {
        mineActiveSubtitle(isYtStage ? 'youtube' : 'anime', subMine);
        return;
      }
      const tok = e.target.closest('.tok');
      if (!tok || tok.dataset.annot === '1') return;
      const w = tok.dataset.word;
      const curSt = getWordStatus(w, tok.dataset.autoign === '1');
      if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
      setWordStatus(w, 'known');
      syncStageSubDock(isYtStage, true);
    });
  }
  const dock = stage.querySelector('.fs-sub-dock');
  if (!dock) return;
  dock.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    shiftHeld = !!e.shiftKey;
    const tok = e.target.closest('.tok');
    if (tok) { hoveredTokEl = tok; if (e.shiftKey || shiftHeld) openDictPop(tok, e); }
  });
  dock.addEventListener('pointerout', e => {
    if (e.pointerType === 'touch') return;
    const tok = e.target.closest('.tok');
    if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
    if (tok && hoveredTokEl === tok) { hoveredTokEl = null; if (popOpen) scheduleCloseDictPop(); }
  });
  dock.addEventListener('click', e => {
    const fsChk = e.target.closest('[data-fs-sub-chk]');
    if (fsChk) {
      e.stopPropagation();
      toggleSubChainCue(sel === '#yt-stage-fs' ? 'youtube' : 'anime', +fsChk.dataset.fsSubChk, !!e.shiftKey);
      return;
    }
    const subMine = e.target.closest('[data-fs-sub-mine]');
    if (subMine) {
      e.stopPropagation();
      mineActiveSubtitle(sel === '#yt-stage-fs' ? 'youtube' : 'anime', subMine);
      return;
    }
    const tok = e.target.closest('.tok');
    if (!tok || tok.dataset.annot === '1') return;
    e.stopPropagation();
    const w = tok.dataset.word;
    const curSt = getWordStatus(w, tok.dataset.autoign === '1');
    if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
    setWordStatus(w, 'known');
    dock.dataset.curKey = '';
    setTimeout(syncFullscreenOverlay, 30);
  });
});

