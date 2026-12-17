/* ================= BOOKS APP (MINIMALIST AOZORA SHELF) ================= */
/* ============================================================================
   DICTIONARY STUDIO (#v-books) — Modeled 1:1 after Card Creator (#v-cards)
   Unified truth store, JMdict + recursive 国語辞典 + real anime examples,
   DM word sharing & 1-click Anki card creation!
   ============================================================================ */
let dsQuery = '';
let dsFilter = 'learning'; // 'all' (Search + Recent!) | 'learning' (Learn) | 'known' (Known)
let dsResultsOffset = 0;
let dsResultsHasMore = false;
let dsResultsTotal = 0;
let dsResultsLoadingMore = false;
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
function dsRecentStorageKey() {
  const acct = (typeof activeClientAccountId !== 'undefined' && activeClientAccountId) ? String(activeClientAccountId) : 'default';
  return `sango_dict_recent_v1:${acct}`;
}
function loadDictRecentForAccount() {
  try {
    const key = dsRecentStorageKey();
    let rawStr = localStorage.getItem(key);
    // One-time migration for legacy default account only (never leaks into peer accounts!)
    if (!rawStr && key === 'sango_dict_recent_v1:default') {
      rawStr = localStorage.getItem('sango_dict_recent_v1');
    }
    const raw = JSON.parse(rawStr || '[]');
    return Array.isArray(raw) ? raw.slice(0, 40) : [];
  } catch { return []; }
}
let dsRecentWords = loadDictRecentForAccount();
let dsInited = false;

function resetDictStudioState() {
  clearTimeout(dsSearchTimer);
  dsSearchSeq++;
  dsDetailSeq++;
  dsExSeq++;
  dsQuery = '';
  dsResultsOffset = 0;
  dsResultsHasMore = false;
  dsResultsTotal = 0;
  dsResultsLoadingMore = false;
  dsResults = [];
  dsLearnSkipped.clear();
  dsSelectedWord = '';
  dsSelectedReading = '';
  dsEnRevealed = false;
  dsDetail = null;
  dsExamples = [];
  dsExamplesLoading = false;
  dsPickedExIdx = -1;
  dsHistoryTrail = [];
  dsLastCreatedCardId = '';
  dsRecentWords = loadDictRecentForAccount();
  if (typeof dictContCache !== 'undefined' && dictContCache instanceof Map) dictContCache.clear();
  syncDictSearchInputs('');
}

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
  if (typeof syncGrammarBookOnBooksView === 'function') syncGrammarBookOnBooksView();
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
  try { localStorage.setItem(dsRecentStorageKey(), JSON.stringify(dsRecentWords)); } catch {}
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
    else html += '<span style="color:var(--sg-star-empty,rgba(255,255,255,.22))">★</span>';
  }
  html += '</span>';
  return html;
}

function dsProbForRow(canon, st) {
  const cached = dictContCache.get(canon)?.data;
  if (cached && typeof cached.prob === 'number' && Number.isFinite(cached.prob)) {
    return Math.max(0, Math.min(1, Math.round(cached.prob * 100) / 100));
  }
  if (apUiState.probs && typeof apUiState.probs[canon] === 'number' && Number.isFinite(apUiState.probs[canon])) {
    return Math.max(0, Math.min(1, Math.round(apUiState.probs[canon] * 100) / 100));
  }
  if (st === 'known') return 1.00;
  if (st === 'learning' || st === 'priority') return 0.50;
  return 0.08;
}

function dsSyncRailRowLive(word, prob, explicitStatus = '') {
  const w = String(word || '').trim();
  if (!w) return;
  const p = Math.max(0, Math.min(1, Math.round(Number(prob) * 100) / 100));
  const band = apBandForProb(p);
  const st = explicitStatus || band;
  const isKn = st === 'known' || p >= 0.70;
  const isLrn = !isKn && (st === 'learning' || st === 'priority' || p >= 0.30);
  document.querySelectorAll(`#ds-rail-list .ds-rail-item[data-ds-canon="${CSS.escape(w)}"]`).forEach(row => {
    row.dataset.contProb = p.toFixed(2);
    row.classList.remove('band-unknown', 'band-learning', 'band-known');
    row.classList.add(`band-${band}`);
    row.classList.toggle('is-settled', isKn);
    row.classList.toggle('is-learning', isLrn);
    const fill = row.querySelector('.ds-row-fill');
    if (fill) fill.style.transform = `scaleX(${p.toFixed(3)})`;
    const probEl = row.querySelector('.ds-row-prob');
    if (probEl) probEl.textContent = p.toFixed(2);
    const chk = row.querySelector('.ds-rail-chk');
    if (chk) {
      chk.classList.toggle('is-settled', isKn);
      chk.classList.toggle('is-learning', isLrn);
      chk.setAttribute('aria-pressed', isKn ? 'true' : 'false');
    }
    const dot = row.querySelector('.ds-st-dot');
    if (dot) dot.className = `ds-st-dot ${st}`;
  });
}

function dsSyncKnownCountDisplay() {
  const el = $('#ds-rail-count');
  if (el && typeof vocab !== 'undefined' && vocab?.known) {
    el.textContent = `${vocab.known.size.toLocaleString()} known`;
  }
}

function dsSyncRailFilterButtons() {
  const isSearch = dsFilter === 'all' || dsFilter === 'recent';
  const sBtn = $('#ds-search-mode-btn');
  if (sBtn) {
    sBtn.classList.toggle('on', isSearch);
    sBtn.setAttribute('aria-pressed', isSearch ? 'true' : 'false');
  }
  $$('#ds-rail-tabs .cs-seg-btn').forEach(x => {
    const on = !isSearch && x.dataset.dsRtab === dsFilter;
    x.classList.toggle('on', on);
    x.setAttribute('aria-selected', on ? 'true' : 'false');
  });
}

function renderDictStudioRail() {
  const listEl = $('#ds-rail-list');
  if (!listEl) return;
  dsSyncRailFilterButtons();
  dsSyncKnownCountDisplay();
  const showingRecent = (dsFilter === 'all' || dsFilter === 'recent') && !dsQuery.trim();
  const items = showingRecent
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
      : (showingRecent
        ? 'Type kanji, hiragana, romaji, or English — recent lookups appear here.'
        : `No ${esc(dsFilter)} words yet.`);
    listEl.innerHTML = `<div style="padding:22px 12px;text-align:center;font-size:12px;color:var(--faint);line-height:1.5">${emptyMsg}</div>`;
    return;
  }

  const recentHdr = showingRecent
    ? `<div class="dg-spine-divider" aria-hidden="true"><span>Recent</span></div>`
    : '';

  listEl.innerHTML = recentHdr + items.map(it => {
    const canon = it.canonical_word || it.word;
    const st = dsResolveStatus(canon, it.status || '');
    const p = dsProbForRow(canon, st);
    const band = apBandForProb(p);
    const isKn = st === 'known' || p >= 0.70;
    const isLrn = !isKn && (st === 'learning' || st === 'priority' || p >= 0.30);
    const on = it.word === dsSelectedWord && (!dsSelectedReading || !it.reading || it.reading === dsSelectedReading);
    const isMono = !!it.is_mono_word;
    const gloss = it.senses?.[0]?.defs?.slice(0, 2).join('; ') || '';
    const monoTag = isMono ? `<span class="ds-rail-mono-dot" title="Core 国語辞典 defining word">国</span>` : '';
    return `
      <div class="ds-rail-item dg-spine-row band-${band}${on ? ' on is-focus' : ''}${isKn ? ' is-settled' : ''}${isLrn ? ' is-learning' : ''}${isMono ? ' is-mono' : ''}" data-ds-pick="${esc(it.word)}" data-ds-read="${esc(it.reading || '')}" data-ds-canon="${esc(canon)}" data-cont-prob="${p.toFixed(2)}" role="listitem" tabindex="0" title="${esc(it.word)} · ${p.toFixed(2)} (drag horizontally to adjust)">
        <span class="ds-row-fill dg-row-fill" style="transform:scaleX(${p.toFixed(3)})" aria-hidden="true"></span>
        <button type="button" class="dg-spine-chk ds-rail-chk${isKn ? ' is-settled' : ''}${isLrn ? ' is-learning' : ''}" data-ds-rail-toggle="${esc(canon)}" aria-pressed="${isKn ? 'true' : 'false'}" title="${isKn ? 'Known (click to mark unknown)' : 'Mark known'}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
        </button>
        <span class="ds-st-dot ${esc(st)}" data-ds-dot="${esc(canon)}" hidden></span>
        <div class="ds-rail-main">
          <div class="ds-rail-row1">
            <span class="ds-rail-w">${esc(it.word)}</span>
            ${it.reading && it.reading !== it.word ? `<span class="ds-rail-r">${esc(it.reading)}</span>` : ''}
            ${monoTag}
          </div>
          ${gloss ? `<div class="ds-rail-gloss">${esc(gloss)}</div>` : ''}
        </div>
        <div class="ds-rail-tail">
          <span class="ds-row-prob dg-row-prob" aria-hidden="true">${p.toFixed(2)}</span>
          <div class="ds-rail-acts">
            <button type="button" class="cs-ic-btn" data-ds-rail-dm="${esc(canon)}" title="Send word in DMs" aria-label="Send word">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            </button>
            <button type="button" class="cs-ic-btn" data-ds-rail-card="${esc(it.word)}" data-ds-rail-read="${esc(it.reading || '')}" title="Create Anki Card" aria-label="Create Card" style="font-size:13px;font-weight:800">+</button>
          </div>
        </div>
      </div>`;
  }).join('') + ((!showingRecent && dsResultsHasMore)
    ? `<button type="button" class="dg-load-more" data-ds-load-more="1" style="margin:8px auto 12px">${dsResultsLoadingMore ? 'Loading…' : `Load more (${items.length.toLocaleString()} / ${dsResultsTotal.toLocaleString()})`}</button>`
    : '');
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
    const cardEl = anchorEl.closest('.ds-ex-card, .dg-ex-row');
    const sentEl = cardEl?.querySelector('.ds-ex-sent, .dg-ex-jp') || cardEl;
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
  if (e.target.closest('#clip-pop') || e.target.closest('#dict-pop') || e.target.closest('[data-ds-ex-play]') || e.target.closest('[data-dg-ex-play]')) return;
  closeClipPop();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && clipPopOpen) closeClipPop();
});

function renderDictStudioCrumbs() {
  const el = $('#ds-crumbs');
  if (!el) return;
  if (dsHistoryTrail.length <= 1) {
    el.innerHTML = `<span class="ds-crumb-title">Sango Dictionary · Sudachi</span>`;
    return;
  }
  el.innerHTML = dsHistoryTrail.slice(-5).map((h, idx, arr) => {
    const isLast = idx === arr.length - 1;
    return isLast
      ? `<span class="ds-crumb is-cur">${esc(h.word)}</span>`
      : `<button type="button" class="ds-crumb" data-ds-crumb="${esc(h.word)}" data-ds-crumb-read="${esc(h.reading || '')}">${esc(h.word)}</button><span class="ds-crumb-sep">›</span>`;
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
    metaParts.push(`<span class="ds-meta-bit is-mono">国語辞典${h > 0 ? ` · ${h} defs` : ''}</span>`);
  }
  if (e.jlpt?.length) metaParts.push(`<span class="ds-meta-bit">${esc(e.jlpt[0])}</span>`);
  metaParts.push(`<span class="ds-meta-bit">${dsRenderStarsHtml(dsDetail.dict_stars)}</span>`);
  if (e.freq?.jpdb) metaParts.push(`<span class="ds-meta-bit">JPDB #${Number(e.freq.jpdb).toLocaleString()}</span>`);
  if (e.freq?.bccwj) metaParts.push(`<span class="ds-meta-bit">BCCWJ #${Number(e.freq.bccwj).toLocaleString()}</span>`);
  if (dsDetail.library_hits > 0) metaParts.push(`<span class="ds-meta-bit">${dsDetail.library_hits}× in your anime</span>`);
  if (e.other_forms?.length) {
    const alts = e.other_forms.slice(0, 4).map(f => f.word === e.word ? f.reading : f.word).filter(Boolean);
    if (alts.length) metaParts.push(`<span class="ds-meta-bit is-jp">Also ${esc(alts.join(' · '))}</span>`);
  }
  const dsMetaEl = $('#ds-meta-strip');
  if (dsMetaEl) {
    dsMetaEl.innerHTML = metaParts.join('<span class="ds-meta-sep" aria-hidden="true">·</span>');
    if (typeof hydrateDictStudioContinuumPill === 'function') {
      hydrateDictStudioContinuumPill(dsMetaEl, canon, e.reading || '');
    }
  }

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

async function runDictStudioSearch(autoSelectFirst = false, append = false) {
  const mySeq = append ? dsSearchSeq : ++dsSearchSeq;
  const q = dsQuery.trim();
  const filt = dsFilter;
  if ($('#ds-learn-refresh')) $('#ds-learn-refresh').hidden = !(filt === 'learning' && !q);

  if (!append) {
    dsResultsOffset = 0;
    dsResultsHasMore = false;
    dsResultsTotal = 0;
    dsResultsLoadingMore = false;
  } else {
    if (dsResultsLoadingMore || !dsResultsHasMore) return;
    dsResultsLoadingMore = true;
  }

  if (!q && (filt === 'all' || filt === 'recent')) {
    dsResults = [];
    if ($('#ds-romaji-hint')) $('#ds-romaji-hint').hidden = true;
    renderDictStudioRail();
    if (autoSelectFirst && !dsSelectedWord && dsRecentWords.length) {
      selectDictStudioWord(dsRecentWords[0].word, dsRecentWords[0].reading, false);
    }
    return;
  }
  try {
    let res;
    const pageLimit = (!q && filt === 'known') ? 80 : 48;
    if (!q && filt === 'learning') {
      // Unified Calibrate + Monolingual Dictionary Words + Learning feed!
      const p = new URLSearchParams({ limit: '48' });
      if (dsLearnSkipped.size) p.set('exclude', [...dsLearnSkipped].join(','));
      res = await api(`/api/dict/learn?${p.toString()}`);
    } else {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (filt && filt !== 'recent' && filt !== 'all') params.set('filter', filt);
      params.set('limit', String(pageLimit));
      if (append && dsResultsOffset > 0) params.set('offset', String(dsResultsOffset));
      res = await api(`/api/dict/search?${params.toString()}`);
    }
    if (mySeq !== dsSearchSeq) return;
    const incoming = res.results || [];
    if (append) {
      const seen = new Set(dsResults.map(r => `${r.word}|${r.reading || ''}`));
      for (const r of incoming) {
        const k = `${r.word}|${r.reading || ''}`;
        if (!seen.has(k)) {
          seen.add(k);
          dsResults.push(r);
        }
      }
      dsResultsOffset += pageLimit;
    } else {
      dsResults = incoming;
      dsResultsOffset = pageLimit;
    }
    dsResultsHasMore = !!res.has_more;
    dsResultsTotal = Number(res.total || dsResults.length);
    dsResultsLoadingMore = false;
    dsSyncKnownCountDisplay();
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
    if (card && card.id && typeof sangoRegisterCardUndo === 'function') {
      sangoRegisterCardUndo(card.id, `Card 「${targetWord}」`, () => {
        if (dsLastCreatedCardId === card.id) {
          dsLastCreatedCardId = '';
          const openBtn = $('#ds-top-open-cs');
          if (openBtn) openBtn.hidden = true;
        }
      });
    }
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
  if (typeof setDictStudioMode === 'function') setDictStudioMode('words');
  dsFilter = 'all';
  setTab('books');
  syncDictSearchInputs(w);
  dsSyncRailFilterButtons();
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
        dsSyncRailFilterButtons();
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

  $('#ds-port-rail-btn')?.addEventListener('click', () => {
    const shell = $('#books-unified-shell');
    const splitter = $('#books-v-splitter');
    const pane = $('#v-books');
    if (shell && shell.classList.contains('is-rail-collapsed') && splitter) {
      splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: false }));
    }
    if (pane && document.body.classList.contains('sangos-on')) {
      pane.classList.toggle('sangos-show-rail');
    }
  });

  $('#ds-learn-refresh')?.addEventListener('click', () => {
    dsLearnSkipped.clear();
    runDictStudioSearch(false);
  });

  $('#ds-search-mode-btn')?.addEventListener('click', () => {
    if (dsFilter !== 'all') {
      dsFilter = 'all';
      dsSyncRailFilterButtons();
      runDictStudioSearch(false);
    }
    $('#ds-search-inp')?.focus();
  });

  $('#ds-rail-tabs')?.addEventListener('click', e => {
    const b = e.target.closest('[data-ds-rtab]');
    if (!b) return;
    const clicked = b.dataset.dsRtab === 'known' ? 'known' : 'learning';
    dsFilter = (dsFilter === clicked) ? (clicked === 'learning' ? 'known' : 'learning') : clicked;
    if (dsFilter === 'learning' && dsQuery.trim()) syncDictSearchInputs('');
    dsSyncRailFilterButtons();
    runDictStudioSearch(false);
  });

  const dsRailListEl = $('#ds-rail-list');
  if (dsRailListEl) {
    dsBindRailRowDrag(dsRailListEl);
    dsRailListEl.addEventListener('scroll', () => {
      if (!dsResultsHasMore || dsResultsLoadingMore) return;
      if (dsRailListEl.scrollTop + dsRailListEl.clientHeight >= dsRailListEl.scrollHeight - 240) {
        runDictStudioSearch(false, true);
      }
    }, { passive: true });
    dsRailListEl.addEventListener('click', e => {
      const moreBtn = e.target.closest('[data-ds-load-more]');
      if (moreBtn) {
        e.stopPropagation();
        runDictStudioSearch(false, true);
        return;
      }
      const togBtn = e.target.closest('[data-ds-rail-toggle]');
      if (togBtn) {
        e.stopPropagation();
        const w = togBtn.dataset.dsRailToggle;
        if (w) {
          const curSt = dsResolveStatus(w);
          const nextSt = curSt === 'known' ? 'unknown' : 'known';
          const nextP = apProbForManualStatus(nextSt);
          dsSyncRailRowLive(w, nextP, nextSt);
          setWordStatus(w, nextSt);
        }
        return;
      }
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
  }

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

  if (typeof initGrammarBookBindings === 'function') initGrammarBookBindings();
}

/* ============================================================================
   PHASE 4: AUTOPILOT · FOR YOU QUEUE + DAILY CAP + 0.xx CONTINUUM METER
   ============================================================================ */
let apUiState = {
  enabled: true,
  max_daily_cards: 10,
  auto_transitions: true,
  accepted_today: 0,
  remaining_today: 10,
  candidates: [],
  probs: {},
  loaded: false,
  loading: false,
};
let apUiLastFetchTs = 0;
let apUiLastAcctId = '';
let apUiPatchingRail = false;
let apUiRailObserver = null;
let apUiCapSaveTimer = 0;
let apUiInited = false;
let apPreviewWord = '';
let apPreviewCard = null;
let apPreviewSeq = 0;
const apUiMiningWords = new Set();
const apTrackedCardIds = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem('sango_ap_card_ids_v1') || '[]');
    return new Set(Array.isArray(raw) ? raw.slice(-200) : []);
  } catch { return new Set(); }
})();

function trackAutopilotCardId(cardId) {
  const id = String(cardId || '').trim();
  if (!id) return;
  apTrackedCardIds.add(id);
  try { localStorage.setItem('sango_ap_card_ids_v1', JSON.stringify([...apTrackedCardIds].slice(-200))); } catch {}
}

function isTrackedAutopilotCardId(cardId) {
  return !!(cardId && apTrackedCardIds.has(String(cardId)));
}

function apClampDailyCap(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 10;
  return Math.max(0, Math.min(50, n));
}

function apBandForProb(prob, explicitBand = '') {
  if (explicitBand === 'unknown' || explicitBand === 'learning' || explicitBand === 'known') return explicitBand;
  const p = Number(prob);
  if (!Number.isFinite(p) || p < 0.30) return 'unknown';
  if (p < 0.70) return 'learning';
  return 'known';
}

function apBandLabel(band) {
  if (band === 'known') return 'Known';
  if (band === 'learning') return 'Learning';
  return 'Unknown';
}

function apApplyStateSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return;
  if (typeof snap.enabled === 'boolean') apUiState.enabled = snap.enabled;
  if (snap.max_daily_cards != null) apUiState.max_daily_cards = apClampDailyCap(snap.max_daily_cards);
  if (typeof snap.auto_transitions === 'boolean') apUiState.auto_transitions = snap.auto_transitions;
  if (snap.accepted_today != null) apUiState.accepted_today = Math.max(0, Number(snap.accepted_today) || 0);
  if (snap.remaining_today != null) {
    apUiState.remaining_today = Math.max(0, Number(snap.remaining_today) || 0);
  } else {
    apUiState.remaining_today = Math.max(0, apUiState.max_daily_cards - apUiState.accepted_today);
  }
  if (Array.isArray(snap.candidates)) apUiState.candidates = snap.candidates;
  if (snap.probs && typeof snap.probs === 'object') apUiState.probs = snap.probs;
  apUiState.loaded = true;
}

function apHighlightTargetInSentence(sentence, word) {
  const s = String(sentence || '');
  const w = String(word || '').trim();
  if (!s || !w) return esc(s);
  const idx = s.indexOf(w);
  if (idx < 0) return esc(s);
  return `${esc(s.slice(0, idx))}<mark>${esc(w)}</mark>${esc(s.slice(idx + w.length))}`;
}

function apIsQueueTab() {
  try {
    return typeof csRailTab === 'undefined' || csRailTab === 'queued';
  } catch {
    return true;
  }
}

function apResolveMediaMeta(cand) {
  const rawMedia = String(cand?.media_id || '').trim();
  const rawEp = String(cand?.ep_key || '').trim();
  const isYt = rawMedia === 'yt' || rawMedia.startsWith('yt:') || rawEp.startsWith('yt:');
  const candFrame = String(cand?.frame_url || '').trim();
  const candAudio = String(cand?.audio_url || '').trim();
  const candShow = String(cand?.show_title || '').trim();
  const candEpLbl = String(cand?.ep_label || '').trim();

  if (isYt) {
    const ytId = rawMedia.startsWith('yt:')
      ? rawMedia.slice(3)
      : (rawEp.startsWith('yt:') ? rawEp.slice(3) : (rawEp || rawMedia));
    const fallbackThumb = ytId ? `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/mqdefault.jpg` : '';
    return {
      sourceKind: 'youtube',
      sourceId: ytId,
      episodeId: '',
      sourceLabel: candShow || 'YouTube',
      thumbUrl: candFrame || fallbackThumb,
      fallbackThumb,
      audioUrl: candAudio,
      hasMedia: !!(candAudio || ytId),
    };
  }

  const libList = (typeof state !== 'undefined' && Array.isArray(state?.library)) ? state.library : [];
  const anime = rawMedia ? libList.find(a => a && a.id === rawMedia) : null;
  let epId = rawEp;
  if (epId.includes('::')) epId = epId.split('::').slice(1).join('::');
  else if (epId.includes(':')) epId = epId.split(':').slice(1).join(':');
  else if (epId.includes('/')) epId = epId.split('/').slice(1).join('/');
  const eps = Array.isArray(anime?.episodes) ? anime.episodes : [];
  const ep = epId ? eps.find(e => e && (e.id === epId || rawEp.endsWith(e.id))) : null;
  const title = candShow || anime?.title || '';
  const epNum = ep?.number || ep?.episode_number || ep?.ep_num || '';
  const epTag = candEpLbl || (epNum ? `Ep ${epNum}` : '');
  const sourceLabel = title
    ? (epTag ? `${title} · ${epTag}` : title)
    : 'Autopilot';
  const resolvedEpId = (ep && ep.id) || epId;
  const fallbackCover = (anime?.has_cover && typeof coverUrl === 'function') ? coverUrl(anime) : '';
  const epThumb = (rawMedia && resolvedEpId)
    ? `/api/thumb/${encodeURIComponent(rawMedia)}/${encodeURIComponent(resolvedEpId)}`
    : fallbackCover;
  return {
    sourceKind: rawMedia ? 'anime' : 'manual',
    sourceId: rawMedia,
    episodeId: resolvedEpId,
    sourceLabel,
    thumbUrl: candFrame || epThumb,
    fallbackThumb: epThumb || fallbackCover,
    audioUrl: candAudio,
    hasMedia: !!(candAudio || (rawMedia && resolvedEpId)),
  };
}

function apExtractPitchArray(cand) {
  const raw = cand?.pitch_nums || cand?.pitch;
  if (Array.isArray(raw)) {
    return raw.map(v => String(v).trim()).filter(v => v !== '' && !Number.isNaN(Number(v)));
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) return [String(raw)];
  if (typeof raw === 'string' && raw.trim()) {
    return raw.split(',').map(s => s.trim()).filter(Boolean);
  }
  return [];
}

async function previewAutopilotCandidateInEditor(word) {
  const w = String(word || '').trim();
  if (!w) return;
  const cand = (apUiState.candidates || []).find(c => c.word === w);
  if (!cand) return;
  apPreviewWord = w;
  const mySeq = ++apPreviewSeq;
  if (typeof selectedCardId !== 'undefined') selectedCardId = null;

  const meta = apResolveMediaMeta(cand);
  const pitchArr = apExtractPitchArray(cand);
  const enTrans = String(cand.en_translation || cand.sentence_translation || '').trim();
  const previewCard = {
    id: `ap:${w}`,
    _isApPreview: true,
    _apWord: w,
    source_kind: meta.sourceKind,
    source_id: meta.sourceId,
    episode_id: meta.episodeId,
    target_word: w,
    target_reading: cand.reading || '',
    target_pitch: pitchArr,
    sentence: cand.sentence || '',
    sentence_translation: enTrans,
    source_title: meta.sourceLabel,
    image_url: meta.thumbUrl,
    audio_url: meta.audioUrl,
    start_secs: Number(cand.start_sec || 0),
    end_secs: Number(cand.end_sec || (Number(cand.start_sec || 0) + 3)),
    definitions: cand.gloss
      ? [{ word: w, reading: cand.reading || '', pitch: pitchArr, pos: '', meaning: cand.gloss, is_monolingual: false, english_fallback: cand.gloss }]
      : [],
    notes: '',
    anki_synced: false,
  };
  apPreviewCard = previewCard;
  const ed = $('#cs-editor');
  if (ed) ed.dataset.cardId = previewCard.id;
  if (typeof populateCardEditor === 'function') populateCardEditor(previewCard);
  $$('#cs-rail-list .cs-deck-item').forEach(el => {
    el.classList.toggle('on', el.classList.contains('is-autopilot') && el.dataset.apWord === w);
  });

  // Hydrate full pitch accent & monolingual 国語辞典 definition when not already present on candidate
  try {
    const p = new URLSearchParams({ word: w });
    if (cand.reading) p.set('reading', cand.reading);
    const det = await api(`/api/dict/detail?${p.toString()}`);
    if (mySeq !== apPreviewSeq || apPreviewWord !== w || !apPreviewCard) return;
    const entry = det?.entry;
    if (!entry) return;

    let changed = false;
    if (!previewCard.target_reading && entry.reading) {
      previewCard.target_reading = entry.reading;
      changed = true;
    }
    const detPitch = Array.isArray(entry.pitch) ? entry.pitch.map(v => String(v)) : [];
    if (!previewCard.target_pitch.length && detPitch.length) {
      previewCard.target_pitch = detPitch;
      changed = true;
    }
    const monoDefs = Array.isArray(entry.mono_defs) ? entry.mono_defs : [];
    const monoPct = typeof entry.mono_comp_pct === 'number' ? Math.round(entry.mono_comp_pct) : 0;
    const forceMono = (state?.config?.anki_monolingual_mode === 'always' || state?.config?.monolingual_mode === 'always');
    const useMono = monoDefs.length > 0 && (!!entry.mono_ready || forceMono);
    const enGloss = cand.gloss || (entry.senses?.[0]?.defs?.slice(0, 3).join('; ') || '');
    const pos = entry.senses?.[0]?.pos?.[0] || '';
    const nextDef = useMono
      ? {
          word: w,
          reading: previewCard.target_reading,
          pitch: previewCard.target_pitch,
          pos,
          meaning: monoDefs[0],
          is_monolingual: true,
          mono_comp_pct: monoPct,
          english_fallback: enGloss,
        }
      : {
          word: w,
          reading: previewCard.target_reading,
          pitch: previewCard.target_pitch,
          pos,
          meaning: enGloss,
          is_monolingual: false,
          mono_comp_pct: monoPct,
          english_fallback: enGloss,
        };
    if (nextDef.meaning) {
      previewCard.definitions = [nextDef];
      changed = true;
    }
    if (changed && typeof populateCardEditor === 'function') {
      populateCardEditor(previewCard);
    }
  } catch {}
}

function syncAutopilotControlStrip() {
  const navBtn = $('#nav-autopilot-btn');
  if (navBtn) {
    navBtn.classList.toggle('on', !!apUiState.enabled);
    navBtn.setAttribute('aria-pressed', apUiState.enabled ? 'true' : 'false');
    navBtn.title = apUiState.enabled ? 'Autopilot (On)' : 'Autopilot (Off)';
  }
  const navDot = $('#ap-nav-dot');
  if (navDot) navDot.hidden = !apUiState.enabled;

  const budgetEl = $('#cs-ap-budget');
  if (budgetEl) {
    budgetEl.textContent = `${apUiState.accepted_today}/${apUiState.max_daily_cards}`;
  }

  const capInp = $('#cs-ap-cap-inp');
  if (capInp && document.activeElement !== capInp) {
    capInp.value = String(apUiState.max_daily_cards);
  }
  const decBtn = $('#cs-ap-cap-dec');
  const incBtn = $('#cs-ap-cap-inc');
  if (decBtn) decBtn.disabled = apUiState.max_daily_cards <= 0;
  if (incBtn) incBtn.disabled = apUiState.max_daily_cards >= 50;
}

function renderAutopilotRailIntoList() {
  const list = $('#cs-rail-list');
  if (!list || apUiPatchingRail) return;
  apUiPatchingRail = true;
  try {
    list.querySelectorAll('.cs-deck-item.is-autopilot').forEach(el => el.remove());

    const isQueueTab = apIsQueueTab();
    if (!isQueueTab || !apUiState.enabled) return;

    const q = ($('#cs-search')?.value || '').trim().toLowerCase();
    const allCands = Array.isArray(apUiState.candidates) ? apUiState.candidates : [];
    const filtered = q
      ? allCands.filter(c =>
          String(c.word || '').toLowerCase().includes(q)
          || String(c.reading || '').toLowerCase().includes(q)
          || String(c.gloss || '').toLowerCase().includes(q)
          || String(c.sentence || '').toLowerCase().includes(q)
        )
      : allCands;

    if (!filtered.length) return;

    const hasManualItems = !!list.querySelector('.cs-deck-item:not(.is-autopilot)');
    if (!hasManualItems) {
      [...list.children].forEach(ch => {
        if (!ch.classList.contains('cs-deck-item')) ch.remove();
      });
    }

    const tmp = document.createElement('div');
    tmp.innerHTML = filtered.map(c => {
      const w = String(c.word || '');
      const isMining = apUiMiningWords.has(w);
      const isActive = !selectedCardId && apPreviewWord === w;
      const meta = apResolveMediaMeta(c);
      const onErrAttr = meta.fallbackThumb && meta.fallbackThumb !== meta.thumbUrl
        ? `this.onerror=null;this.src='${esc(meta.fallbackThumb)}'`
        : `this.style.display='none'`;
      return `
        <div class="cs-deck-item is-autopilot${isActive ? ' on' : ''}" data-ap-word="${esc(w)}" role="button" tabindex="0" title="Autopilot · Click to preview">
          <button type="button" class="cs-ic-btn cs-rail-dm" data-ap-dm="${esc(w)}" title="Send word in DMs" style="width:24px;height:24px;border-radius:8px;flex:none">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          </button>
          <div class="cs-deck-thumb">${meta.thumbUrl ? `<img src="${esc(meta.thumbUrl)}" alt="" loading="lazy" onerror="${onErrAttr}">` : esc(w.slice(0, 3))}</div>
          <div class="cs-deck-info">
            <div class="cs-deck-word">${esc(w)}</div>
            <div class="cs-deck-sent">${esc(c.sentence || c.gloss || 'Click to preview…')}</div>
            <div class="cs-deck-meta">
              ${meta.hasMedia ? '<span>♪</span>' : ''}
              <span>${esc(meta.sourceLabel)}</span>
            </div>
          </div>
          <div class="cs-deck-acts">
            <button type="button" class="cs-ic-btn add-anki" data-ap-mine="${esc(w)}"${isMining ? ' disabled' : ''} title="Create card in Anki (sango-autopilot)" style="font-size:14px;font-weight:700">${isMining ? '…' : '+'}</button>
            <button type="button" class="cs-ic-btn del" data-ap-dismiss="${esc(w)}" title="Dismiss recommendation">×</button>
          </div>
        </div>`;
    }).join('');

    const frag = document.createDocumentFragment();
    while (tmp.firstElementChild) frag.appendChild(tmp.firstElementChild);
    list.prepend(frag);
  } finally {
    if (apUiRailObserver) apUiRailObserver.takeRecords();
    apUiPatchingRail = false;
  }
}

function apCurrentAcctId() {
  return (typeof activeClientAccountId === 'string' && activeClientAccountId)
    || (typeof state !== 'undefined' && state?.active_account?.id)
    || 'default';
}

function syncAutopilotRailUi() {
  syncAutopilotControlStrip();
  renderAutopilotRailIntoList();
  const list = $('#cs-rail-list');
  if (list && !list.children.length && typeof renderCardDeckRail === 'function') {
    renderCardDeckRail();
  }
}

async function refreshAutopilotQueueUi(force = false) {
  const acctNow = apCurrentAcctId();
  if (acctNow !== apUiLastAcctId) {
    apUiLastAcctId = acctNow;
    dictContCache.clear();
    apUiLastFetchTs = 0;
    force = true;
  }
  const now = Date.now();
  if (!force && apUiState.loaded && (now - apUiLastFetchTs < 12000)) {
    syncAutopilotRailUi();
    return apUiState;
  }
  if (apUiState.loading) return apUiState;
  apUiState.loading = true;
  try {
    const loader = globalThis['loadAutopilotQueue'];
    let res = null;
    if (typeof loader === 'function') {
      res = await loader(!!force);
    } else {
      res = await api('/api/autopilot/queue');
    }
    apApplyStateSnapshot(res);
    apUiLastFetchTs = Date.now();
  } catch (e) {
    console.warn('[Sango] Autopilot queue fetch error:', e);
  } finally {
    apUiState.loading = false;
    syncAutopilotRailUi();
  }
  return apUiState;
}

async function applyAutopilotConfigPatch(patch) {
  if (!patch || typeof patch !== 'object') return;
  if (typeof patch.enabled === 'boolean') apUiState.enabled = patch.enabled;
  if (patch.max_daily_cards != null) {
    apUiState.max_daily_cards = apClampDailyCap(patch.max_daily_cards);
    apUiState.remaining_today = Math.max(0, apUiState.max_daily_cards - apUiState.accepted_today);
  }
  syncAutopilotRailUi();
  try {
    const updater = globalThis['updateAutopilotConfig'];
    let res = null;
    if (typeof updater === 'function') {
      res = await updater(patch);
    } else {
      res = await api('/api/autopilot/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
    }
    apApplyStateSnapshot(res);
    if (!Array.isArray(res?.candidates)) {
      await refreshAutopilotQueueUi(true);
    } else {
      apUiLastFetchTs = Date.now();
      syncAutopilotRailUi();
    }
  } catch (e) {
    toast(e?.message || 'Could not update Autopilot settings', true);
    await refreshAutopilotQueueUi(true);
  }
}

async function dismissAutopilotCandidateUi(word) {
  const w = String(word || '').trim();
  if (!w) return;
  apUiState.candidates = (apUiState.candidates || []).filter(c => c.word !== w);
  syncAutopilotRailUi();
  try {
    const dismisser = globalThis['dismissAutopilotWord'];
    if (typeof dismisser === 'function') {
      await dismisser(w);
    } else {
      await api('/api/autopilot/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word: w }),
      });
    }
  } catch (e) {
    console.warn('[Sango] Autopilot dismiss failed:', e);
  }
}

async function mineAutopilotCandidate(word) {
  const w = String(word || '').trim();
  if (!w || apUiMiningWords.has(w)) return;
  const cand = (apUiState.candidates || []).find(c => c.word === w);
  if (!cand) return;

  apUiMiningWords.add(w);
  syncAutopilotRailUi();
  try {
    const rawMedia = String(cand.media_id || '').trim();
    const rawEp = String(cand.ep_key || '').trim();
    const meta = apResolveMediaMeta(cand);
    const enTrans = String(cand.en_translation || cand.sentence_translation || '').trim();
    const pitchArr = apExtractPitchArray(cand);
    const isYt = rawMedia === 'yt' || rawMedia.startsWith('yt:') || rawEp.startsWith('yt:');
    let payload;
    if (isYt) {
      const ytId = rawMedia.startsWith('yt:')
        ? rawMedia.slice(3)
        : (rawEp.startsWith('yt:') ? rawEp.slice(3) : (rawEp || rawMedia));
      payload = {
        source_kind: 'youtube',
        source_id: ytId,
        source_title: meta.sourceLabel || 'YouTube',
        start_secs: Number(cand.start_sec || 0),
        end_secs: Number(cand.end_sec || (Number(cand.start_sec || 0) + 3)),
        sentence: cand.sentence || '',
        sentence_translation: enTrans,
        target_word: w,
        target_reading: cand.reading || '',
        target_pitch: pitchArr,
        explicit_target: true,
      };
    } else if (rawMedia && rawEp) {
      payload = {
        source_kind: 'anime',
        source_id: rawMedia,
        episode_id: meta.episodeId,
        source_title: meta.sourceLabel || 'Anime',
        start_secs: Number(cand.start_sec || 0),
        end_secs: Number(cand.end_sec || (Number(cand.start_sec || 0) + 3)),
        sentence: cand.sentence || '',
        sentence_translation: enTrans,
        target_word: w,
        target_reading: cand.reading || '',
        target_pitch: pitchArr,
        explicit_target: true,
      };
    } else {
      payload = {
        source_kind: 'manual',
        source_title: meta.sourceLabel || 'Autopilot',
        sentence: cand.sentence || '',
        sentence_translation: enTrans,
        target_word: w,
        target_reading: cand.reading || '',
        target_pitch: pitchArr,
        explicit_target: true,
      };
    }

    const res = await api('/api/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const card = res.card;
    if (card && card.id && typeof sangoRegisterCardUndo === 'function') {
      sangoRegisterCardUndo(card.id, `Card 「${w}」`);
    }
    if (res.vocab) {
      loadVocabFromState(res.vocab, res.vocab_rev);
      refreshVocabHighlights();
      if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
      if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
    }
    if (card) {
      card._fromAutopilot = true;
      trackAutopilotCardId(card.id);
      mingoCards = [card, ...mingoCards.filter(c => c.id !== card.id)];
      mingoCardsLoaded = true;
      if (typeof rebuildMinedSentenceMap === 'function') rebuildMinedSentenceMap();
      if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(false);
      selectedCardId = card.id;
    }

    // Notify backend autopilot accept budget & update local queue state
    try {
      const accepter = globalThis['acceptAutopilotWord'];
      let accRes = null;
      if (typeof accepter === 'function') {
        accRes = await accepter(w);
      } else {
        accRes = await api('/api/autopilot/accept', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ word: w }),
        });
      }
      if (accRes && typeof accRes === 'object') {
        if (accRes.accepted_today != null) apUiState.accepted_today = Number(accRes.accepted_today) || 0;
        if (accRes.max_daily_cards != null) apUiState.max_daily_cards = apClampDailyCap(accRes.max_daily_cards);
        if (accRes.remaining_today != null) apUiState.remaining_today = Math.max(0, Number(accRes.remaining_today) || 0);
      }
    } catch (e) {
      console.warn('[Sango] Autopilot accept failed:', e);
    }
    apUiState.candidates = (apUiState.candidates || []).filter(c => c.word !== w);
    dictContCache.delete(w);

    let pushed = false;
    if (card && typeof pushCardToAnki === 'function') {
      const pushRes = await pushCardToAnki(card, true);
      pushed = !!pushRes?.ok;
    }
    if (typeof renderCardsStudio === 'function') renderCardsStudio(true);
    syncAutopilotRailUi();

    if (pushed) {
      toast(`✦ Mined 「${w}」 to Anki (sango-autopilot) ✓`);
    } else if (card) {
      toast(`✦ Queued 「${w}」 in Card Creator — connect Anki to sync`);
    }
  } catch (e) {
    toast(`Could not mine 「${w}」: ${e?.message || 'error'}`, true);
  } finally {
    apUiMiningWords.delete(w);
    syncAutopilotRailUi();
  }
}

function initAutopilotCardsUi() {
  if (apUiInited) return;
  apUiInited = true;

  const navApBtn = $('#nav-autopilot-btn');
  if (navApBtn) {
    navApBtn.addEventListener('click', () => {
      const next = !apUiState.enabled;
      applyAutopilotConfigPatch({ enabled: next });
      toast(next ? 'Autopilot on' : 'Autopilot off');
    });
  }

  const commitCap = val => {
    const next = apClampDailyCap(val);
    apUiState.max_daily_cards = next;
    apUiState.remaining_today = Math.max(0, next - apUiState.accepted_today);
    syncAutopilotControlStrip();
    clearTimeout(apUiCapSaveTimer);
    apUiCapSaveTimer = setTimeout(() => {
      applyAutopilotConfigPatch({ max_daily_cards: next });
    }, 220);
  };

  const decBtn = $('#cs-ap-cap-dec');
  const incBtn = $('#cs-ap-cap-inc');
  const capInp = $('#cs-ap-cap-inp');
  if (decBtn) decBtn.addEventListener('click', () => commitCap(apUiState.max_daily_cards - 1));
  if (incBtn) incBtn.addEventListener('click', () => commitCap(apUiState.max_daily_cards + 1));
  if (capInp) {
    capInp.addEventListener('change', () => commitCap(capInp.value));
    capInp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        capInp.blur();
        commitCap(capInp.value);
      }
    });
  }

  const pushBtn = $('#cs-anki-push-btn');
  if (pushBtn) {
    pushBtn.addEventListener('click', e => {
      if (apPreviewWord && !selectedCardId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const w = apPreviewWord;
        apPreviewWord = '';
        apPreviewCard = null;
        mineAutopilotCandidate(w);
      }
    }, true);
  }

  const railTabs = $('#cs-rail-tabs');
  if (railTabs) {
    railTabs.addEventListener('click', () => {
      apPreviewWord = '';
      apPreviewCard = null;
      requestAnimationFrame(syncAutopilotRailUi);
    });
  }
  const searchInp = $('#cs-search');
  if (searchInp) {
    searchInp.addEventListener('input', () => {
      requestAnimationFrame(renderAutopilotRailIntoList);
    });
  }

  const list = $('#cs-rail-list');
  if (list) {
    // Capture-phase delegation handles Autopilot native rows before cards_compare.js click listener
    list.addEventListener('click', e => {
      const targetEl = e.target instanceof Element ? e.target : null;
      if (!targetEl) return;
      const dmBtn = targetEl.closest('[data-ap-dm]');
      if (dmBtn) {
        e.stopPropagation();
        const w = dmBtn.getAttribute('data-ap-dm') || '';
        if (w && typeof openDmSharePop === 'function') openDmSharePop(dmBtn, { word: w }, `Word 「${w}」`);
        return;
      }
      const mineBtn = targetEl.closest('[data-ap-mine]');
      if (mineBtn) {
        e.stopPropagation();
        const w = mineBtn.getAttribute('data-ap-mine') || '';
        if (apPreviewWord === w) { apPreviewWord = ''; apPreviewCard = null; }
        mineAutopilotCandidate(w);
        return;
      }
      const disBtn = targetEl.closest('[data-ap-dismiss]');
      if (disBtn) {
        e.stopPropagation();
        const w = disBtn.getAttribute('data-ap-dismiss') || '';
        if (apPreviewWord === w) {
          apPreviewWord = '';
          apPreviewCard = null;
          if (typeof renderCardsStudio === 'function') renderCardsStudio(true);
        }
        dismissAutopilotCandidateUi(w);
        return;
      }
      const apRow = targetEl.closest('.cs-deck-item.is-autopilot[data-ap-word]');
      if (apRow) {
        e.stopPropagation();
        previewAutopilotCandidateInEditor(apRow.getAttribute('data-ap-word') || '');
        return;
      }
      if (targetEl.closest('[data-sel-card]')) {
        apPreviewWord = '';
        apPreviewCard = null;
      }
    }, true);

    apUiRailObserver = new MutationObserver(records => {
      if (apUiPatchingRail) return;
      const hasExternalMutation = records.some(rec =>
        [...rec.addedNodes, ...rec.removedNodes].some(n => !(n instanceof Element && n.classList.contains('is-autopilot')))
      );
      if (hasExternalMutation) renderAutopilotRailIntoList();
    });
    apUiRailObserver.observe(list, { childList: true });
  }

  const cardsPane = $('#v-cards');
  if (cardsPane) {
    const paneObs = new MutationObserver(() => {
      if (!cardsPane.hidden) refreshAutopilotQueueUi(true);
    });
    paneObs.observe(cardsPane, { attributes: true, attributeFilter: ['hidden'] });
  }

  syncAutopilotControlStrip();
  refreshAutopilotQueueUi(false);
}

/* ============================================================================
   DICTIONARY POPUP & STUDIO 0.xx ACQUISITION CONTINUUM METER
   ============================================================================ */
const dictContCache = new Map(); // word -> { data, ts }
let dictContFetchSeq = 0;
let dictContObserverBound = false;

async function fetchWordContinuumCached(word, reading = '') {
  const w = String(word || '').trim();
  if (!w) return null;
  const acctNow = apCurrentAcctId();
  if (acctNow !== apUiLastAcctId) {
    apUiLastAcctId = acctNow;
    dictContCache.clear();
    apUiLastFetchTs = 0;
  }
  const cached = dictContCache.get(w);
  if (cached && (Date.now() - cached.ts < 20000)) return cached.data;
  try {
    const helper = globalThis['fetchWordContinuumProb'];
    let data = null;
    if (typeof helper === 'function') {
      data = await helper(w, reading || '');
    } else {
      const p = new URLSearchParams({ w });
      if (reading) p.set('r', reading);
      const res = await api(`/api/autopilot/word?${p.toString()}`);
      if (res && typeof res.prob === 'number') data = res;
    }
    if (data && typeof data.prob === 'number') {
      if (dictContCache.size > 240) {
        const oldest = dictContCache.keys().next().value;
        if (oldest !== undefined) dictContCache.delete(oldest);
      }
      dictContCache.set(w, { data, ts: Date.now() });
      return data;
    }
  } catch {}
  return null;
}

function apApplyMagneticDetent(rawRatio) {
  const r = Math.max(0, Math.min(1, Number(rawRatio) || 0));
  if (r <= 0.012) return 0;
  if (r >= 0.988) return 1;
  // Subtle velvet magnetic resistance around regime thresholds (0.30 and 0.70) without staircase quantization
  if (Math.abs(r - 0.30) <= 0.015) {
    return 0.30 + (r - 0.30) * 0.55;
  }
  if (Math.abs(r - 0.70) <= 0.015) {
    return 0.70 + (r - 0.70) * 0.55;
  }
  return r;
}

function apPlayContinuumDetentTick(band) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(8);
    }
  } catch {}
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!window.__sangoTickAc) window.__sangoTickAc = new AC();
    const ac = window.__sangoTickAc;
    if (ac.state !== 'running') {
      ac.resume().catch(() => {});
      if (ac.state !== 'running') return;
    }
    const now = ac.currentTime;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    const freq = band === 'known' ? 740 : (band === 'learning' ? 560 : 410);
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, now + 0.016);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.032, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + 0.02);
  } catch {}
}

function buildDictContinuumBarHtml(word, data, extraCls = '') {
  const p = Math.max(0, Math.min(1, Number(data?.prob) || 0));
  const pct = Math.round(p * 100);
  const band = apBandForProb(p, data?.band || '');
  const bandLbl = apBandLabel(band);
  const rwkvHtml = (typeof data?.rwkv_r === 'number' && Number.isFinite(data.rwkv_r))
    ? `<span class="dict-cont-tag rwkv" title="RWKV retrievability ${Math.round(data.rwkv_r * 100)}%">RWKV ${data.rwkv_r.toFixed(2)}</span>`
    : '';
  const susHtml = data?.sus_primed
    ? `<span class="dict-cont-tag sus" title="Poker SUS scrutiny active">SUS</span>`
    : '';
  const cls = extraCls ? ` ${extraCls}` : '';
  return `
    <div class="dict-cont-bar band-${band}${cls}" data-cont-word="${esc(word)}" data-cont-prob="${p.toFixed(2)}">
      <span class="dict-cont-val">${p.toFixed(2)}</span>
      <div class="dict-cont-track" role="slider" tabindex="0" aria-label="Knowledge probability" aria-valuemin="0" aria-valuemax="1" aria-valuenow="${p.toFixed(2)}" title="Drag or click to set 0.00–1.00">
        <div class="dict-cont-fill" style="width:${pct}%"></div>
        <span class="dict-cont-tick t30" aria-hidden="true"></span>
        <span class="dict-cont-tick t70" aria-hidden="true"></span>
        <div class="dict-cont-regimes" aria-hidden="true">
          <span class="r-unk">Unk</span>
          <span class="r-lrn">Learn</span>
          <span class="r-kn">Known</span>
        </div>
        <span class="dict-cont-thumb" style="left:${pct}%" aria-hidden="true"></span>
      </div>
      <span class="dict-cont-band">${bandLbl}</span>
      ${rwkvHtml}
      ${susHtml}
    </div>`;
}

function updateContinuumBarLive(bar, prob, detentPulse = false) {
  if (!bar) return;
  const raw = Math.max(0, Math.min(1, Number(prob) || 0));
  const p = Math.round(raw * 100) / 100;
  const pctStr = (raw * 100).toFixed(2);
  const band = apBandForProb(p);
  bar.dataset.contProb = p.toFixed(2);
  if (!bar.classList.contains(`band-${band}`)) {
    bar.classList.remove('band-unknown', 'band-learning', 'band-known');
    bar.classList.add(`band-${band}`);
  }
  bar.classList.toggle('is-full', raw >= 0.99);
  const valEl = bar._cValEl || (bar._cValEl = bar.querySelector('.dict-cont-val'));
  if (valEl) {
    const txt = p.toFixed(2);
    if (valEl.textContent !== txt) valEl.textContent = txt;
  }
  const fillEl = bar._cFillEl || (bar._cFillEl = bar.querySelector('.dict-cont-fill'));
  if (fillEl) fillEl.style.width = `${pctStr}%`;
  const thumbEl = bar._cThumbEl || (bar._cThumbEl = bar.querySelector('.dict-cont-thumb'));
  if (thumbEl) {
    thumbEl.style.left = `${pctStr}%`;
    thumbEl.classList.toggle('at-edge', raw <= 0.015 || raw >= 0.96);
    if (detentPulse) {
      thumbEl.classList.remove('is-detent');
      requestAnimationFrame(() => thumbEl.classList.add('is-detent'));
      clearTimeout(thumbEl._detentT);
      thumbEl._detentT = setTimeout(() => thumbEl.classList.remove('is-detent'), 190);
    }
  }
  const bandEl = bar._cBandEl || (bar._cBandEl = bar.querySelector('.dict-cont-band'));
  if (bandEl) {
    const lbl = apBandLabel(band);
    if (bandEl.textContent !== lbl) bandEl.textContent = lbl;
  }
  const trackEl = bar._cTrackEl || (bar._cTrackEl = bar.querySelector('.dict-cont-track'));
  if (trackEl) trackEl.setAttribute('aria-valuenow', p.toFixed(2));
}

function apSyncBarsForWord(word, prob, explicitBand = '') {
  const w = String(word || '').trim();
  if (!w || !Number.isFinite(Number(prob))) return;
  const p = Math.max(0, Math.min(1, Math.round(Number(prob) * 100) / 100));
  const band = apBandForProb(p, explicitBand);
  const prev = dictContCache.get(w)?.data || {};
  dictContCache.set(w, { data: { ...prev, prob: p, band }, ts: Date.now() });
  if (apUiState.probs) apUiState.probs[w] = p;
  document.querySelectorAll(`.dict-cont-bar[data-cont-word="${CSS.escape(w)}"]`).forEach(el => {
    if (!el.classList.contains('is-dragging')) updateContinuumBarLive(el, p);
  });
  dsSyncRailRowLive(w, p, band);
}

function apProbForManualStatus(st) {
  if (st === 'known') return 1.00;
  if (st === 'learning' || st === 'priority') return 0.50;
  if (st === 'unknown') return 0.05;
  return null;
}

async function commitContinuumBarValue(bar, word, prob) {
  const w = String(word || '').trim();
  if (!w) return;
  const p = Math.max(0, Math.min(1, Math.round(Number(prob) * 100) / 100));
  const prev = dictContCache.get(w)?.data || {};
  const band = apBandForProb(p);
  dictContCache.set(w, { data: { ...prev, prob: p, band }, ts: Date.now() });
  updateContinuumBarLive(bar, p);

  try {
    const setter = globalThis['setWordContinuumProb'];
    let res = null;
    if (typeof setter === 'function') {
      res = await setter(w, p);
    } else {
      res = await api('/api/autopilot/word', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word: w, prob: p }),
      });
    }
    const finalProb = (res && typeof res.prob === 'number') ? res.prob : p;
    const finalBand = (res && res.band) || apBandForProb(finalProb);
    const finalStatus = (res && res.status) || finalBand;
    dictContCache.set(w, { data: { ...prev, ...(res || {}), prob: finalProb, band: finalBand }, ts: Date.now() });
    if (apUiState.probs) apUiState.probs[w] = finalProb;

    apSyncBarsForWord(w, finalProb, finalBand);
    const popRoot = bar.closest('#dict-pop, #pip-dict-body');
    if (popRoot) {
      popRoot.querySelectorAll('[data-set-st]').forEach(btn => {
        btn.classList.toggle('on', btn.dataset.setSt === finalStatus);
      });
    }
    if (typeof syncDictStudioStatusInPlace === 'function') {
      syncDictStudioStatusInPlace(w, finalStatus);
    }
  } catch (err) {
    dictContCache.delete(w);
    console.warn('[Sango] continuum override error:', err);
  }
}

function bindContinuumDrag(rootEl) {
  if (!rootEl || rootEl._contDragBound) return;
  rootEl._contDragBound = true;

  const probFromPointer = (track, clientX) => {
    const r = track.getBoundingClientRect();
    if (!r.width) return 0;
    return apApplyMagneticDetent((clientX - r.left) / r.width);
  };

  rootEl.addEventListener('dragstart', e => {
    if (e.target instanceof Element && e.target.closest('.dict-cont-bar')) e.preventDefault();
  });

  rootEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target instanceof Element ? e.target : null;
    const track = targetEl ? targetEl.closest('.dict-cont-track') : null;
    if (!track) return;
    const bar = track.closest('.dict-cont-bar');
    if (!bar) return;

    e.preventDefault();
    const startX = e.clientX;
    const trackRect = track.getBoundingClientRect();
    let moved = false;
    let committed = false;
    let rafId = 0;
    let latestClientX = startX;
    const word = bar.dataset.contWord || '';
    let lastBand = apBandForProb(Number(bar.dataset.contProb || 0));
    let curProb = Number(bar.dataset.contProb || 0);
    bar.classList.add('is-pressing');

    // Warm AudioContext quietly on pointerdown so crossing ticks fire cleanly
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        if (!window.__sangoTickAc) window.__sangoTickAc = new AC();
        if (window.__sangoTickAc.state === 'suspended') window.__sangoTickAc.resume().catch(() => {});
      }
    } catch {}

    const applyFrame = () => {
      rafId = 0;
      if (committed || !trackRect.width) return;
      curProb = apApplyMagneticDetent((latestClientX - trackRect.left) / trackRect.width);
      const curBand = apBandForProb(curProb);
      const crossed = curBand !== lastBand;
      updateContinuumBarLive(bar, curProb, crossed);
      if (word) dsSyncRailRowLive(word, curProb, curBand);
      if (crossed) {
        apPlayContinuumDetentTick(curBand);
        lastBand = curBand;
      }
    };

    const onMove = ev => {
      latestClientX = ev.clientX;
      if (!moved && Math.abs(latestClientX - startX) < 3) return;
      if (!moved) {
        moved = true;
        bar.classList.add('is-dragging');
        try { track.setPointerCapture(ev.pointerId); } catch {}
      }
      if (!rafId) rafId = requestAnimationFrame(applyFrame);
    };

    const onEnd = ev => {
      if (committed) return;
      committed = true;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      track.removeEventListener('lostpointercapture', onEnd);
      bar.classList.remove('is-pressing', 'is-dragging');
      if (!moved) return;
      if (ev && typeof ev.clientX === 'number' && trackRect.width) {
        curProb = apApplyMagneticDetent((ev.clientX - trackRect.left) / trackRect.width);
      }
      const finalRounded = Math.round(curProb * 100) / 100;
      try { if (ev && typeof ev.pointerId === 'number' && track.hasPointerCapture(ev.pointerId)) track.releasePointerCapture(ev.pointerId); } catch {}
      // Suppress trailing synthetic click on underlying status button after a drag scrub
      const swallowClick = ce => { ce.preventDefault(); ce.stopImmediatePropagation(); };
      bar.addEventListener('click', swallowClick, { capture: true, once: true });
      setTimeout(() => bar.removeEventListener('click', swallowClick, { capture: true }), 90);
      commitContinuumBarValue(bar, word, finalRounded);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    track.addEventListener('lostpointercapture', onEnd);
  });

  rootEl.addEventListener('keydown', e => {
    const targetEl = e.target instanceof Element ? e.target : null;
    const track = targetEl ? targetEl.closest('.dict-cont-track') : null;
    if (!track) return;
    const bar = track.closest('.dict-cont-bar');
    if (!bar) return;
    let delta = 0;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = 0.05;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -0.05;
    else if (e.key === 'Home') delta = -1;
    else if (e.key === 'End') delta = 1;
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = Number(bar.dataset.contProb || 0);
    const next = Math.max(0, Math.min(1, Math.round((cur + delta) * 100) / 100));
    commitContinuumBarValue(bar, bar.dataset.contWord || '', next);
  });
}

function dsBindRailRowDrag(listEl) {
  if (!listEl || listEl._dsRailDragBound) return;
  listEl._dsRailDragBound = true;

  listEl.addEventListener('dragstart', e => {
    if (e.target instanceof Element && e.target.closest('.ds-rail-item')) e.preventDefault();
  });

  listEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target instanceof Element ? e.target : null;
    if (!targetEl || targetEl.closest('button')) return;
    const row = targetEl.closest('.ds-rail-item[data-ds-canon]');
    if (!row) return;
    const canon = row.dataset.dsCanon || '';
    if (!canon) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const rowRect = row.getBoundingClientRect();
    let scrubbing = false;
    let aborted = false;
    let committed = false;
    let rafId = 0;
    let latestClientX = startX;
    let curProb = Number(row.dataset.contProb || 0);
    let lastBand = apBandForProb(curProb);

    const applyRowFrame = () => {
      rafId = 0;
      if (committed || aborted || !rowRect.width) return;
      curProb = apApplyMagneticDetent((latestClientX - rowRect.left) / rowRect.width);
      const curBand = apBandForProb(curProb);
      const crossed = curBand !== lastBand;
      dsSyncRailRowLive(canon, curProb, curBand);
      document.querySelectorAll(`.dict-cont-bar[data-cont-word="${CSS.escape(canon)}"]`).forEach(bar => {
        updateContinuumBarLive(bar, curProb, crossed);
      });
      if (crossed) {
        apPlayContinuumDetentTick(curBand);
        lastBand = curBand;
      }
    };

    const onMove = ev => {
      if (aborted) return;
      latestClientX = ev.clientX;
      const dx = latestClientX - startX;
      const dy = ev.clientY - startY;
      if (!scrubbing) {
        if (Math.abs(dy) >= 8 && Math.abs(dy) >= Math.abs(dx)) {
          aborted = true;
          cleanup();
          return;
        }
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        scrubbing = true;
        row.classList.add('is-scrubbing');
        try { row.setPointerCapture(ev.pointerId); } catch {}
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) {
            if (!window.__sangoTickAc) window.__sangoTickAc = new AC();
            if (window.__sangoTickAc.state === 'suspended') window.__sangoTickAc.resume().catch(() => {});
          }
        } catch {}
      }
      if (!rafId) rafId = requestAnimationFrame(applyRowFrame);
    };

    const cleanup = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      row.removeEventListener('lostpointercapture', finish);
    };

    const finish = ev => {
      if (committed) return;
      committed = true;
      cleanup();
      if (!scrubbing) return;
      row.classList.remove('is-scrubbing');
      if (ev && typeof ev.clientX === 'number' && rowRect.width) {
        curProb = apApplyMagneticDetent((ev.clientX - rowRect.left) / rowRect.width);
      }
      const finalRounded = Math.round(curProb * 100) / 100;
      try { if (ev && typeof ev.pointerId === 'number' && row.hasPointerCapture(ev.pointerId)) row.releasePointerCapture(ev.pointerId); } catch {}
      const swallowClick = ce => { ce.preventDefault(); ce.stopImmediatePropagation(); };
      row.addEventListener('click', swallowClick, { capture: true, once: true });
      setTimeout(() => row.removeEventListener('click', swallowClick, { capture: true }), 100);
      const cap = document.querySelector(`.dict-cont-bar[data-cont-word="${CSS.escape(canon)}"]`);
      commitContinuumBarValue(cap, canon, finalRounded);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    row.addEventListener('lostpointercapture', finish);
  });
}

function insertContinuumBarIntoPop(popEl, word, data) {
  if (!popEl || !data || typeof data.prob !== 'number') return;
  const stBar = popEl.querySelector('.dict-status-bar');
  if (!stBar) return;

  const p = Math.max(0, Math.min(1, Number(data.prob) || 0));
  const band = apBandForProb(p, data.band || '');

  // If already fused into stBar, simply update in place cleanly
  const existing = stBar.querySelector('.dict-cont-bar.is-fused');
  if (existing) {
    existing.dataset.contWord = word;
    updateContinuumBarLive(existing, p);
    return;
  }

  // Fuse [Unknown | Learning | Known] directly into ONE unified continuum-status capsule, keeping Ignore flush beside it!
  const btnUnk = stBar.querySelector('[data-set-st="unknown"]');
  const btnLrn = stBar.querySelector('[data-set-st="learning"]');
  const btnKn = stBar.querySelector('[data-set-st="known"]');
  const btnIgn = stBar.querySelector('[data-set-st="ignore"]');
  if (!btnUnk || !btnLrn || !btnKn) return;

  const pct = Math.round(p * 100);
  const capsule = document.createElement('div');
  capsule.className = `dict-cont-bar is-fused band-${band}`;
  capsule.dataset.contWord = word;
  capsule.dataset.contProb = p.toFixed(2);
  capsule.innerHTML = `
    <div class="dict-cont-track" role="slider" tabindex="0" aria-label="Knowledge continuum" aria-valuemin="0" aria-valuemax="1" aria-valuenow="${p.toFixed(2)}" title="Click status or drag 0.00–1.00">
      <div class="dict-cont-fill" style="width:${pct}%"></div>
      <span class="dict-cont-tick t30" aria-hidden="true"></span>
      <span class="dict-cont-tick t70" aria-hidden="true"></span>
      <span class="dict-cont-thumb" style="left:${pct}%" aria-hidden="true"></span>
      <div class="dict-cont-segs"></div>
      <span class="dict-cont-val">${p.toFixed(2)}</span>
    </div>`;

  const segs = capsule.querySelector('.dict-cont-segs');
  if (segs) {
    segs.appendChild(btnUnk);
    segs.appendChild(btnLrn);
    segs.appendChild(btnKn);
  }
  stBar.classList.add('is-fused-bar');
  stBar.innerHTML = '';
  stBar.appendChild(capsule);
  if (btnIgn) stBar.appendChild(btnIgn);
}

async function attachContinuumBarToPop(popEl) {
  if (!popEl) return;
  if ((popEl.id === 'dict-pop' || popEl.id === 'dict-sub-pop') && !popEl.classList.contains('open')) return;
  if (popEl.id === 'pip-dict-body' && popEl.hidden) return;
  const wordEl = popEl.querySelector('.dict-word');
  const stBar = popEl.querySelector('.dict-status-bar');
  if (!wordEl || !stBar) return;

  const resolvePopWord = el => {
    const dsW = (el.dataset.popActiveWord || '').trim();
    if (dsW) return dsW;
    if (el.id === 'dict-sub-pop' && typeof subPopWord === 'string' && subPopWord.trim()) return subPopWord.trim();
    if (el.id !== 'dict-sub-pop' && typeof popWord === 'string' && popWord.trim()) return popWord.trim();
    return (el.querySelector('.dict-word')?.textContent || '').trim();
  };
  const activeWord = resolvePopWord(popEl);
  if (!activeWord) return;
  const reading = (popEl.querySelector('.dict-read')?.textContent || '').trim();

  // Instant synchronous fusion on frame 0 (ZERO flash of old unfused 4-button row!)
  const cached = dictContCache.get(activeWord);
  if (cached && (Date.now() - cached.ts < 20000)) {
    insertContinuumBarIntoPop(popEl, activeWord, cached.data);
    return;
  }
  const knownQuickProb = apUiState.probs && typeof apUiState.probs[activeWord] === 'number'
    ? apUiState.probs[activeWord]
    : null;
  const localSt = typeof getWordStatus === 'function' ? getWordStatus(activeWord) : 'unknown';
  const fallbackProb = knownQuickProb !== null
    ? knownQuickProb
    : (apProbForManualStatus(localSt) ?? 0.08);
  insertContinuumBarIntoPop(popEl, activeWord, { prob: fallbackProb });

  const mySeq = ++dictContFetchSeq;
  const data = await fetchWordContinuumCached(activeWord, reading);
  if (!data) return;
  if ((popEl.id === 'dict-pop' || popEl.id === 'dict-sub-pop') && !popEl.classList.contains('open')) return;
  const curWordNow = resolvePopWord(popEl);
  if (curWordNow !== activeWord) return;
  insertContinuumBarIntoPop(popEl, activeWord, data);
}

async function hydrateDictStudioContinuumPill(_metaEl, word, reading = '') {
  const cap = $('#ds-cont-capsule');
  if (!cap || !word) return;
  cap.dataset.contWord = word;
  bindContinuumDrag($('#ds-status-bar'));
  const data = await fetchWordContinuumCached(word, reading);
  if (!data || !cap.isConnected) return;
  const curCanon = dsDetail?.canonical_word || dsDetail?.entry?.word || '';
  if (curCanon !== word) return;
  updateContinuumBarLive(cap, data.prob);
}

function initDictPopContinuumUi() {
  if (dictContObserverBound) return;
  dictContObserverBound = true;

  const watchPop = el => {
    if (!el) return;
    bindContinuumDrag(el);
    let patching = false;
    const obs = new MutationObserver(() => {
      if (patching || el.querySelector('.dict-cont-bar')) return;
      patching = true;
      Promise.resolve().then(() => {
        patching = false;
        attachContinuumBarToPop(el);
      });
    });
    obs.observe(el, { childList: true });
    // 2-Way Sync: immediately animate continuum bar when user clicks Known / Learning / Unknown in popup
    el.addEventListener('click', e => {
      const targetEl = e.target instanceof Element ? e.target : null;
      const stBtn = targetEl ? targetEl.closest('[data-set-st]') : null;
      if (!stBtn) return;
      const st = stBtn.getAttribute('data-set-st') || '';
      const w = (el.dataset.popActiveWord || '').trim()
        || (el.id === 'dict-sub-pop' && typeof subPopWord === 'string' ? subPopWord.trim() : '')
        || (el.id !== 'dict-sub-pop' && typeof popWord === 'string' ? popWord.trim() : '')
        || (el.querySelector('.dict-word')?.textContent || '').trim();
      if (!w) return;
      const mapped = apProbForManualStatus(st);
      if (mapped !== null) {
        apSyncBarsForWord(w, mapped);
      } else {
        dictContCache.delete(w);
        setTimeout(() => attachContinuumBarToPop(el), 180);
      }
    });
  };
  watchPop($('#dict-pop'));
  watchPop($('#dict-sub-pop'));
  watchPop($('#pip-dict-body'));

  // 2-Way Sync: Dictionary Studio status buttons -> animate continuum bar immediately
  $('#ds-status-bar')?.addEventListener('click', e => {
    const targetEl = e.target instanceof Element ? e.target : null;
    const stBtn = targetEl ? targetEl.closest('[data-ds-st]') : null;
    if (!stBtn || !dsDetail?.entry) return;
    const st = stBtn.getAttribute('data-ds-st') || '';
    const canon = dsDetail.canonical_word || dsDetail.entry.word;
    const mapped = apProbForManualStatus(st);
    if (canon && mapped !== null) apSyncBarsForWord(canon, mapped);
  });

  // 2-Way Sync: listen for backend/core_vocab sango:continuum-updated events globally
  window.addEventListener('sango:continuum-updated', ev => {
    const d = ev?.detail;
    if (!d || !d.word || typeof d.prob !== 'number') return;
    apSyncBarsForWord(d.word, d.prob, d.band || '');
    const rawW = d.rawWord || d.raw_word || '';
    if (rawW && rawW !== d.word) apSyncBarsForWord(rawW, d.prob, d.band || '');
  });
}

queueMicrotask(() => {
  initAutopilotCardsUi();
  initDictPopContinuumUi();
});

