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

