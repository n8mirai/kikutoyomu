/* ================= sango2anki NATIVE ANKI REP REVIEWER (08d_anki_rep.js) ================= */

const s2aState = {
  connected: false,
  mode: 'offline', // 'tunnel' | 'host-local' | 'offline'
  agentName: '',
  version: '',
  token: '',
  todayReviewed: 0,
  decks: [],
  deckStats: {},
  collapsedDecks: new Set(),
  ignoredDecks: new Set(),
  ignoredHydrated: false,
  showHiddenDecks: false,
  activeDeck: null,
  currentCard: null,
  showAnswer: false,
  frontSounds: [],
  backSounds: [],
  autoSync: localStorage.getItem('sango.s2a.autoSync') !== '0',
  busy: false,
  syncing: false,
  doneCount: 0,
  activeAudio: null,
  tunnelTab: 'node', // 'node' | 'python'
};

async function s2aRpc(action, params = {}) {
  const res = await api('/api/anki/tunnel/rpc', {
    method: 'POST',
    body: JSON.stringify({ action, params }),
  });
  if (res && res.error) {
    throw new Error(String(res.error));
  }
  return res ? res.result : null;
}

function s2aCleanIvl(raw) {
  return String(raw || '').replace(/[\u2068\u2069]/g, '').trim();
}

function s2aMediaUrl(filename) {
  const acct = activeClientAccountId || state.active_account?.id || '';
  const qs = acct ? `?acct=${encodeURIComponent(acct)}` : '';
  return `/api/anki/media/${encodeURIComponent(filename)}${qs}`;
}

function s2aStopAudio() {
  if (s2aState.activeAudio) {
    try { s2aState.activeAudio.pause(); s2aState.activeAudio.currentTime = 0; } catch {}
    s2aState.activeAudio = null;
  }
}

function s2aPlayAudioQueue(files, idx = 0) {
  if (!Array.isArray(files) || idx >= files.length) return;
  s2aStopAudio();
  const a = new Audio(s2aMediaUrl(files[idx]));
  s2aState.activeAudio = a;
  a.onended = () => {
    if (s2aState.activeAudio === a) {
      s2aState.activeAudio = null;
      s2aPlayAudioQueue(files, idx + 1);
    }
  };
  a.onerror = () => {
    if (s2aState.activeAudio === a) s2aState.activeAudio = null;
  };
  a.play().catch(() => {});
}

function s2aOrderedFieldSounds(card) {
  const fields = card && card.fields ? Object.values(card.fields) : [];
  fields.sort((a, b) => Number(a?.order ?? 999) - Number(b?.order ?? 999));
  const out = [];
  for (const f of fields) {
    const val = String(f?.value || '');
    const re = /\[sound:([^\]]+)\]/gi;
    let m;
    while ((m = re.exec(val)) !== null) {
      const fn = m[1].trim();
      if (fn) out.push(fn);
    }
  }
  return out;
}

function s2aExtractSoundsForSide(card, html, side) {
  const fieldSounds = s2aOrderedFieldSounds(card);
  const qPlayMatches = String(card?.question || '').match(/\[anki:play:q:\d+\]/gi) || [];
  const qCount = qPlayMatches.length;
  const out = [];
  const re = /\[sound:([^\]]+)\]|\[anki:play:(q|a):(\d+)\]/gi;
  let m;
  while ((m = re.exec(String(html || ''))) !== null) {
    let fn = '';
    if (m[1]) {
      fn = m[1].trim();
    } else if (m[2] && m[3] !== undefined) {
      const idx = Number(m[3]);
      if (m[2].toLowerCase() === 'q') {
        fn = fieldSounds[idx] || '';
      } else {
        fn = fieldSounds[qCount + idx] || fieldSounds[idx] || '';
      }
    }
    if (fn && (!side || side === 'q' || !out.includes(fn))) out.push(fn);
  }
  return out;
}

function s2aSoundBtnHtml(fname) {
  const clean = String(fname || '').trim();
  const safeAttr = clean.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  // Exact Anki Desktop DOM element (`a.replay-button.soundLink > svg.playImage`) without href="#" so no ugly link tooltip appears!
  return `<a class="replay-button soundLink" role="button" tabindex="0" data-s2a-sound="${safeAttr}" title="Replay audio (R)" aria-label="Replay audio"><svg class="playImage" viewBox="0 0 64 64" version="1.1"><circle cx="32" cy="32" r="29"/><path d="M56.502,32.391l-37.502,21.651l0,-43.302l37.502,21.651Z"/></svg></a>`;
}

function s2aRewriteAnkiHtml(rawHtml, card) {
  let html = String(rawHtml || '');
  const fieldSounds = s2aOrderedFieldSounds(card);
  const qCount = (String(card?.question || '').match(/\[anki:play:q:\d+\]/gi) || []).length;

  // 1a. Replace Anki 23/24/25 [anki:play:q:N] / [anki:play:a:N] placeholders with real audio buttons
  html = html.replace(/\[anki:play:(q|a):(\d+)\]/gi, (_m, side, idxStr) => {
    const idx = Number(idxStr);
    const fn = String(side).toLowerCase() === 'q'
      ? (fieldSounds[idx] || '')
      : (fieldSounds[qCount + idx] || fieldSounds[idx] || '');
    return fn ? s2aSoundBtnHtml(fn) : '';
  });
  // 1b. Replace legacy [sound:filename.mp3] with Anki-native circular replay audio button
  html = html.replace(/\[sound:([^\]]+)\]/gi, (_m, fname) => s2aSoundBtnHtml(fname));
  // 2. Rewrite relative src="..." attributes (img, audio, source, video) to /api/anki/media/<name>
  html = html.replace(/\b(src|poster)\s*=\s*(["'])([^"']+)\2/gi, (full, attr, q, val) => {
    const v = String(val || '').trim();
    if (!v || /^(https?:|data:|blob:|\/|#)/i.test(v)) return full;
    return `${attr}=${q}${s2aMediaUrl(v)}${q}`;
  });
  // 3. Rewrite relative CSS url(...) (e.g. @font-face src: url('_YUMIN.ttf') or background-image)
  html = html.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (full, q, val) => {
    const v = String(val || '').trim();
    if (!v || /^(https?:|data:|blob:|\/|#)/i.test(v)) return full;
    return `url(${q || '"'}${s2aMediaUrl(v)}${q || '"'})`;
  });
  return html;
}

function s2aBuildCardIframeDoc(card, showAnswer) {
  const rawHtml = showAnswer ? (card.answer || card.question || '') : (card.question || '');
  const rewritten = s2aRewriteAnkiHtml(rawHtml, card);
  const isWashi = document.documentElement.dataset.theme === 'washi';
  const isRounded = document.documentElement.getAttribute('data-corners') === 'rounded';
  const cardOrd = Number(card.ord || 0) + 1;
  const bodyCls = isWashi
    ? `card card${cardOrd}`
    : `card card${cardOrd} nightMode night_mode`;

  // Exact Anki Desktop document structure (`<body class="card cardN nightMode"><div id="qa">...</div></body>`).
  // When Rounded Edges is OFF (default), let card containers (.sg-wrap / .sg-hero / .sg-answer) fill the full viewport
  // edge-to-edge with zero box borders or wasted padding, and fit cleanly in 1 viewport without phantom scrolling!
  const sharpCardCss = isRounded
    ? `#qa { padding: 64px 0 92px; box-sizing: border-box; }`
    : `body.card { padding: 0 !important; }
  #qa { padding: 0; margin: 0; box-sizing: border-box; min-height: 100%; display: flex; flex-direction: column; }
  .sg-wrap { max-width: none !important; width: 100% !important; margin: 0 !important; padding: 0 !important; gap: 0 !important; flex: 1; display: flex; flex-direction: column; }
  .sg-hero, .sg-answer { width: 100% !important; max-width: none !important; border-radius: 0 !important; border-left: none !important; border-right: none !important; margin: 0 !important; box-shadow: none !important; }
  .sg-hero { border-top: none !important; }
  .sg-pic { border-radius: 0 !important; max-height: min(38vh, 360px); background: rgba(0,0,0,.38); overflow: hidden; display: flex; align-items: center; justify-content: center; }
  .sg-pic img { width: auto !important; max-width: 100% !important; height: auto !important; max-height: min(38vh, 360px) !important; object-fit: contain !important; border-radius: 0 !important; display: block; }
  .sg-answer { flex: 1; padding: 18px 28px !important; }
  .sg-src { padding: 8px 28px 10px !important; margin: 0 !important; }`;
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  html { height: 100%; margin: 0; padding: 0; overflow-x: hidden; }
  body { margin: 0; min-height: 100%; box-sizing: border-box; overflow-x: hidden; }
  body.nightMode { background: #1c1c1e; color: #f2f2f7; }
  a.replay-button { text-decoration: none; display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; margin: 3px; cursor: pointer; }
  a.replay-button svg.playImage { width: 34px; height: 34px; }
  a.replay-button svg.playImage circle { fill: #fff; stroke: #414141; stroke-width: 2; }
  a.replay-button svg.playImage path { fill: #414141; }
  body.nightMode a.replay-button svg.playImage circle { fill: #2c2c2e; stroke: #8e8e93; }
  body.nightMode a.replay-button svg.playImage path { fill: #f2f2f7; }
</style>
</head>
<body class="${bodyCls}">
<div id="qa">
${rewritten}
</div>
<style>
  /* Post-template guard: prevent 100vh+padding phantom scrollbar & honor sharp full-bleed layout */
  html, body.card { min-height: 100% !important; height: auto !important; box-sizing: border-box !important; }
  ${sharpCardCss}
</style>
<script>
  document.addEventListener('click', function(ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('[data-s2a-sound]') : null;
    if (btn) {
      ev.preventDefault();
      window.parent.postMessage({ type: 's2a-play-sound', file: btn.getAttribute('data-s2a-sound') }, '*');
    }
  });
  document.addEventListener('keydown', function(ev) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var tag = (ev.target && ev.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if ([' ', 'Enter', '1', '2', '3', '4', 'r', 'R', 'z', 'Z', 'Escape'].indexOf(ev.key) >= 0) {
      ev.preventDefault();
      window.parent.postMessage({ type: 's2a-key', key: ev.key }, '*');
    }
  });
${'<'}/script>
</body>
</html>`;
}

function s2aUpdateTopBarUI() {
  const dot = $('#s2a-status-dot');
  const lbl = $('#s2a-status-label');
  const todayEl = $('#s2a-today-num');
  if (dot) {
    dot.classList.toggle('on', !!s2aState.connected);
    dot.classList.toggle('warn', !s2aState.connected);
  }
  if (lbl) {
    if (s2aState.connected && s2aState.mode === 'tunnel') {
      lbl.textContent = `sango2anki · ${s2aState.agentName || 'Tunnel'}`;
    } else if (s2aState.connected && s2aState.mode === 'host-local') {
      lbl.textContent = `sango2anki · Local ${s2aState.version || 'v6'}`;
    } else {
      lbl.textContent = 'Connect sango2anki';
    }
  }
  if (todayEl) todayEl.textContent = String(s2aState.todayReviewed || 0);
}

function s2aTunnelCmd(kind = 'node') {
  const origin = location.origin;
  const tok = s2aState.token || '<YOUR_TOKEN>';
  if (kind === 'python') {
    return `curl -sS ${origin}/api/anki/tunnel/client.py | python3 - --server ${origin} --token ${tok}`;
  }
  return `curl -sS ${origin}/api/anki/tunnel/client.mjs | node - --server ${origin} --token ${tok}`;
}

function s2aRenderTunnelModal() {
  const m = $('#s2a-tunnel-modal');
  if (!m) return;
  const statusTxt = s2aState.connected
    ? (s2aState.mode === 'tunnel'
      ? `Connected via sango2anki tunnel (${s2aState.agentName || 'desktop'} · ${s2aState.version || 'AnkiConnect'})`
      : `Connected directly to Host AnkiConnect (${s2aState.version || 'v6'}) — works on localhost & remotely over HTTPS`)
    : 'Not connected yet — run the 1-line bridge command on the computer where Anki Desktop is open.';
  const stEl = $('#s2a-modal-status');
  if (stEl) {
    stEl.innerHTML = `<span class="s2a-dot ${s2aState.connected ? 'on' : 'warn'}"></span><span>${esc(statusTxt)}</span>`;
  }
  const cmdEl = $('#s2a-modal-cmd');
  if (cmdEl) cmdEl.textContent = s2aTunnelCmd(s2aState.tunnelTab);
  $$('#s2a-modal-tabs [data-s2a-tab]').forEach(b => {
    b.classList.toggle('on', b.getAttribute('data-s2a-tab') === s2aState.tunnelTab);
  });
}

async function s2aEnsureToken(rotate = false) {
  if (!rotate && s2aState.token) return s2aState.token;
  const res = await api('/api/anki/tunnel/token', { method: 'POST', body: '{}' });
  if (res && res.token) {
    s2aState.token = res.token;
    s2aRenderTunnelModal();
    if (rotate) toast('Generated new sango2anki tunnel token');
  }
  return s2aState.token;
}

function s2aOpenTunnelModal() {
  const m = $('#s2a-tunnel-modal');
  if (!m) return;
  m.hidden = false;
  s2aRenderTunnelModal();
  if (!s2aState.token) s2aEnsureToken(false).catch(() => {});
}

function s2aCloseTunnelModal() {
  const m = $('#s2a-tunnel-modal');
  if (m) m.hidden = true;
}

function s2aBuildDeckTree(deckNames, statsMap) {
  const statsByName = {};
  for (const id of Object.keys(statsMap || {})) {
    const row = statsMap[id];
    if (row && row.name) statsByName[row.name] = row;
  }
  // AnkiConnect's getDeckStats returns leaf name for subdecks; match by full path when unambiguous or by full name
  const nodes = [];
  const sorted = [...(deckNames || [])].sort((a, b) => a.localeCompare(b));
  const hasChildrenSet = new Set();
  for (const full of sorted) {
    const parts = full.split('::');
    for (let i = 1; i < parts.length; i++) {
      hasChildrenSet.add(parts.slice(0, i).join('::'));
    }
  }
  for (const full of sorted) {
    const parts = full.split('::');
    const depth = parts.length - 1;
    const leaf = parts[parts.length - 1];
    // Find stat entry matching full name first, else leaf name
    let st = statsByName[full];
    if (!st) {
      for (const id of Object.keys(statsMap || {})) {
        const row = statsMap[id];
        if (row && row.name === leaf) {
          st = row;
          break;
        }
      }
    }
    nodes.push({
      full,
      leaf,
      depth,
      parent: depth > 0 ? parts.slice(0, -1).join('::') : '',
      hasChildren: hasChildrenSet.has(full),
      newCount: Number(st?.new_count || 0),
      learnCount: Number(st?.learn_count || 0),
      reviewCount: Number(st?.review_count || 0),
      totalInDeck: Number(st?.total_in_deck || 0),
    });
  }
  return nodes;
}

function s2aSyncReviewOverlayState(reviewing) {
  const on = !!reviewing && curTab === 'anki';
  document.body.classList.toggle('anki-reviewing', on);
  if ($('#s2a-rev-overlay-left')) $('#s2a-rev-overlay-left').hidden = !on;
  if ($('#s2a-rev-overlay-right')) $('#s2a-rev-overlay-right').hidden = !on;
}

function s2aIgnoredStorageKey() {
  const aid = state?.active_account?.id || activeClientAccountId || 'default';
  return `sango.s2a.ignoredDecks.v1.${aid}`;
}

function s2aHydrateIgnoredDecks() {
  const srv = state?.config?.prefs?.ignored_anki_decks;
  if (Array.isArray(srv) && !s2aState.ignoredHydrated) {
    s2aState.ignoredHydrated = true;
    s2aState.ignoredDecks = new Set(srv.map(String));
    try { localStorage.setItem(s2aIgnoredStorageKey(), JSON.stringify([...s2aState.ignoredDecks])); } catch {}
    return;
  }
  if (!s2aState.ignoredDecks.size) {
    try {
      const raw = localStorage.getItem(s2aIgnoredStorageKey());
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) s2aState.ignoredDecks = new Set(arr.map(String));
      }
    } catch {}
  }
}

function s2aPersistIgnoredDecks() {
  const list = [...s2aState.ignoredDecks].sort();
  try { localStorage.setItem(s2aIgnoredStorageKey(), JSON.stringify(list)); } catch {}
  if (typeof userPrefs !== 'undefined' && userPrefs) {
    userPrefs.ignored_anki_decks = list;
    if (typeof persistUserPrefs === 'function') persistUserPrefs();
  }
}

function s2aIsDeckIgnored(fullName) {
  if (s2aState.ignoredDecks.has(fullName)) return true;
  const parts = String(fullName || '').split('::');
  for (let i = 1; i < parts.length; i++) {
    if (s2aState.ignoredDecks.has(parts.slice(0, i).join('::'))) return true;
  }
  return false;
}

function s2aToggleIgnoreDeck(fullName, hide = true) {
  if (hide) {
    s2aState.ignoredDecks.add(fullName);
    toast(`Hidden "${fullName}" on Sango`);
  } else {
    s2aState.ignoredDecks.delete(fullName);
    toast(`Restored "${fullName}"`);
  }
  s2aPersistIgnoredDecks();
  s2aRenderDecksView();
}

function s2aRenderDecksView() {
  const decksWrap = $('#s2a-decks-stage');
  const revWrap = $('#s2a-review-stage');
  if (!decksWrap || !revWrap) return;

  s2aHydrateIgnoredDecks();
  s2aSyncReviewOverlayState(false);
  decksWrap.hidden = false;
  revWrap.hidden = true;
  s2aUpdateTopBarUI();

  if (!s2aState.connected) {
    decksWrap.innerHTML = `
      <div class="s2a-connect-card">
        <h2>Connect Anki with <code>sango2anki</code></h2>
        <p>Run this 1-line bridge on the computer where Anki Desktop is open to rep &amp; sync your decks inside Sango.</p>
        <div class="s2a-cmd-box">
          <div class="s2a-cmd-code" id="s2a-inline-cmd">${esc(s2aTunnelCmd('node'))}</div>
          <button type="button" class="s2a-study-btn" id="s2a-inline-copy">Copy</button>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <button type="button" class="s2a-pill-btn" id="s2a-inline-retry">Check Connection</button>
          <button type="button" class="s2a-tool-btn" id="s2a-inline-setup">Setup Guide &amp; Python Option</button>
        </div>
      </div>`;
    const copyBtn = $('#s2a-inline-copy');
    if (copyBtn) copyBtn.onclick = async () => {
      await s2aEnsureToken(false);
      const txt = s2aTunnelCmd('node');
      if ($('#s2a-inline-cmd')) $('#s2a-inline-cmd').textContent = txt;
      navigator.clipboard?.writeText(txt).then(() => toast('Copied sango2anki tunnel command')).catch(() => {});
    };
    const retryBtn = $('#s2a-inline-retry');
    if (retryBtn) retryBtn.onclick = () => s2aRefreshAll(true);
    const setupBtn = $('#s2a-inline-setup');
    if (setupBtn) setupBtn.onclick = () => s2aOpenTunnelModal();
    return;
  }

  const nodes = s2aBuildDeckTree(s2aState.decks, s2aState.deckStats);
  const visibleNodes = nodes.filter(n => !s2aIsDeckIgnored(n.full));
  const ignoredList = [...s2aState.ignoredDecks].filter(d => s2aState.decks.includes(d));

  const eyeOffSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

  const rowsHtml = visibleNodes.filter(n => {
    if (n.depth === 0) return true;
    const parts = n.full.split('::');
    for (let i = 1; i < parts.length; i++) {
      if (s2aState.collapsedDecks.has(parts.slice(0, i).join('::'))) return false;
    }
    return true;
  }).map(n => {
    const collapsed = s2aState.collapsedDecks.has(n.full);
    const padPx = n.depth * 24;
    const chevron = n.hasChildren
      ? `<button type="button" class="s2a-deck-toggle" data-s2a-toggle="${esc(n.full)}" aria-label="Toggle subdecks">${collapsed ? '▸' : '▾'}</button>`
      : `<span style="width:24px;display:inline-block;flex:none"></span>`;
    return `
      <div class="s2a-deck-row ${n.depth > 0 ? 'is-child' : ''}" data-s2a-deck="${esc(n.full)}">
        <div class="s2a-deck-name-wrap" style="padding-left:${padPx}px">
          ${chevron}
          <span class="s2a-deck-name">${esc(n.leaf)}</span>
        </div>
        <div class="s2a-deck-count new ${n.newCount ? '' : 'zero'}">${n.newCount}</div>
        <div class="s2a-deck-count lrn ${n.learnCount ? '' : 'zero'}">${n.learnCount}</div>
        <div class="s2a-deck-count due ${n.reviewCount ? '' : 'zero'}">${n.reviewCount}</div>
        <button type="button" class="s2a-deck-hide-btn" data-s2a-hide="${esc(n.full)}" title="Ignore deck on Sango" aria-label="Ignore ${esc(n.leaf)} on Sango">${eyeOffSvg}</button>
      </div>`;
  }).join('');

  const hiddenBarHtml = ignoredList.length ? `
    <div class="s2a-hidden-bar">
      <span>${ignoredList.length} ignored deck${ignoredList.length === 1 ? '' : 's'}</span>
      <div class="s2a-hidden-chips">
        ${s2aState.showHiddenDecks
          ? ignoredList.map(d => `<button type="button" class="s2a-hidden-chip" data-s2a-unhide="${esc(d)}" title="Restore deck">${esc(d)} <span>+</span></button>`).join('') +
            `<button type="button" class="s2a-tool-btn" id="s2a-toggle-hidden" style="height:26px;font-size:11px">Hide</button>`
          : `<button type="button" class="s2a-tool-btn" id="s2a-toggle-hidden" style="height:26px;font-size:11px">Manage ignored</button>`}
      </div>
    </div>` : '';

  decksWrap.innerHTML = `
    <div class="s2a-deck-card">
      <div class="s2a-deck-head">
        <span>Deck</span>
        <span class="col-num">New</span>
        <span class="col-num">Learn</span>
        <span class="col-num">Due</span>
        <span></span>
      </div>
      <div id="s2a-deck-rows">${rowsHtml || '<div style="padding:36px;text-align:center;color:var(--muted)">No visible decks.</div>'}</div>
      ${hiddenBarHtml}
    </div>`;

  decksWrap.querySelectorAll('[data-s2a-toggle]').forEach(btn => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const d = btn.getAttribute('data-s2a-toggle');
      if (!d) return;
      if (s2aState.collapsedDecks.has(d)) s2aState.collapsedDecks.delete(d);
      else s2aState.collapsedDecks.add(d);
      s2aRenderDecksView();
    });
  });
  decksWrap.querySelectorAll('[data-s2a-hide]').forEach(btn => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const d = btn.getAttribute('data-s2a-hide');
      if (d) s2aToggleIgnoreDeck(d, true);
    });
  });
  decksWrap.querySelectorAll('[data-s2a-unhide]').forEach(btn => {
    btn.addEventListener('click', () => {
      const d = btn.getAttribute('data-s2a-unhide');
      if (d) s2aToggleIgnoreDeck(d, false);
    });
  });
  const togHid = $('#s2a-toggle-hidden');
  if (togHid) togHid.onclick = () => {
    s2aState.showHiddenDecks = !s2aState.showHiddenDecks;
    s2aRenderDecksView();
  };
  decksWrap.querySelectorAll('[data-s2a-deck]').forEach(row => {
    row.addEventListener('click', () => {
      const d = row.getAttribute('data-s2a-deck');
      if (d) s2aStartDeck(d);
    });
  });
}

function s2aRenderActiveCard() {
  const decksWrap = $('#s2a-decks-stage');
  const revWrap = $('#s2a-review-stage');
  const frameShell = $('#s2a-frame-shell');
  const dock = $('#s2a-dock');
  const crumb = $('#s2a-review-deck-name');
  const countsEl = $('#s2a-review-counts');
  if (!decksWrap || !revWrap || !frameShell || !dock) return;

  decksWrap.hidden = true;
  revWrap.hidden = false;
  s2aSyncReviewOverlayState(true);
  s2aUpdateTopBarUI();

  if (crumb) crumb.textContent = s2aState.currentCard?.deckName || s2aState.activeDeck || 'Anki';
  if (countsEl) {
    // Show active deck remaining counts from deckStats
    const stEntry = Object.values(s2aState.deckStats || {}).find(
      s => s && (s.name === s2aState.activeDeck || s.name === String(s2aState.activeDeck || '').split('::').pop())
    );
    countsEl.innerHTML = `<span class="new" title="New">${Number(stEntry?.new_count || 0)}</span><span class="lrn" title="Learning">${Number(stEntry?.learn_count || 0)}</span><span class="due" title="Due">${Number(stEntry?.review_count || 0)}</span>`;
  }

  const autoBtn = $('#s2a-autosync-btn');
  if (autoBtn) {
    autoBtn.classList.toggle('on', !!s2aState.autoSync);
    autoBtn.textContent = s2aState.autoSync ? 'Auto-Sync' : 'Sync: Manual';
  }

  const card = s2aState.currentCard;
  if (!card) {
    s2aStopAudio();
    frameShell.innerHTML = `
      <div class="s2a-done-panel">
        <h3>Congratulations! You finished this deck</h3>
        <p>${s2aState.doneCount > 0 ? `Completed ${s2aState.doneCount} rep${s2aState.doneCount === 1 ? '' : 's'} this session.` : 'No more due cards in this deck right now.'} Every answer is saved in Anki.</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:6px">
          <button type="button" class="s2a-pill-btn" id="s2a-done-sync">Sync AnkiWeb Now</button>
          <button type="button" class="s2a-study-btn" id="s2a-done-back" style="height:40px;padding:0 18px;font-size:13px">Back to Decks</button>
        </div>
      </div>`;
    dock.innerHTML = '';
    dock.hidden = true;
    if ($('#s2a-done-sync')) $('#s2a-done-sync').onclick = () => s2aSyncAnkiWeb();
    if ($('#s2a-done-back')) $('#s2a-done-back').onclick = () => s2aExitReview();
    return;
  }

  dock.hidden = false;
  let frame = /** @type {HTMLIFrameElement | null} */ ($('#s2a-card-frame'));
  if (!frame) {
    frameShell.innerHTML = '<iframe id="s2a-card-frame" class="s2a-card-frame" sandbox="allow-scripts allow-same-origin" title="Anki Card"></iframe>';
    frame = /** @type {HTMLIFrameElement | null} */ ($('#s2a-card-frame'));
  }
  if (frame) {
    frame.srcdoc = s2aBuildCardIframeDoc(card, s2aState.showAnswer);
  }

  // Audio autoplay: front sounds on question; newly revealed sounds on answer flip
  if (!s2aState.showAnswer) {
    if (s2aState.frontSounds.length) s2aPlayAudioQueue(s2aState.frontSounds);
  } else {
    const newBack = s2aState.backSounds.filter(f => !s2aState.frontSounds.includes(f));
    if (newBack.length) s2aPlayAudioQueue(newBack);
  }

  if (!s2aState.showAnswer) {
    dock.innerHTML = `<button type="button" class="s2a-show-btn" id="s2a-show-ans-btn">Show Answer <span class="s2a-kbd">Space</span></button>`;
    const sb = $('#s2a-show-ans-btn');
    if (sb) sb.onclick = () => s2aFlipAnswer();
  } else {
    const btns = Array.isArray(card.buttons) && card.buttons.length ? card.buttons : [1, 2, 3, 4];
    const ivls = Array.isArray(card.nextReviews) ? card.nextReviews : [];
    const labelMap = btns.length === 2
      ? { 1: ['Again', 'e1'], 2: ['Good', 'e3'] }
      : (btns.length === 3
        ? { 1: ['Again', 'e1'], 2: ['Good', 'e3'], 3: ['Easy', 'e4'] }
        : { 1: ['Again', 'e1'], 2: ['Hard', 'e2'], 3: ['Good', 'e3'], 4: ['Easy', 'e4'] });
    dock.innerHTML = `<div class="s2a-ease-grid">${btns.map((ease, idx) => {
      const [lbl, cls] = labelMap[ease] || [`Ease ${ease}`, 'e3'];
      const ivl = s2aCleanIvl(ivls[idx] || '');
      return `<button type="button" class="s2a-ease-btn ${cls}" data-s2a-ease="${ease}">
        <span class="ivl">${esc(ivl || '—')}</span>
        <span class="lbl">${esc(lbl)} <span class="s2a-kbd">${idx + 1}</span></span>
      </button>`;
    }).join('')}</div>`;
    dock.querySelectorAll('[data-s2a-ease]').forEach(btn => {
      btn.addEventListener('click', () => {
        const e = Number(btn.getAttribute('data-s2a-ease'));
        if (e) s2aAnswerCard(e);
      });
    });
  }
}

async function s2aLoadCurrentCard() {
  const card = await s2aRpc('guiCurrentCard', {});
  s2aState.currentCard = card && card.cardId ? card : null;
  s2aState.showAnswer = false;
  if (s2aState.currentCard) {
    s2aState.frontSounds = s2aExtractSoundsForSide(s2aState.currentCard, s2aState.currentCard.question, 'q');
    s2aState.backSounds = s2aExtractSoundsForSide(s2aState.currentCard, s2aState.currentCard.answer, 'a');
  } else {
    s2aState.frontSounds = [];
    s2aState.backSounds = [];
  }
  s2aRenderActiveCard();
}

async function s2aStartDeck(deckName) {
  if (s2aState.busy) return;
  s2aState.busy = true;
  s2aState.activeDeck = deckName;
  s2aState.doneCount = 0;
  try {
    await s2aRpc('guiDeckReview', { name: deckName });
    await s2aLoadCurrentCard();
  } catch (err) {
    toast(`Could not start Anki deck: ${err?.message || err}`);
    s2aState.activeDeck = null;
    s2aRenderDecksView();
  } finally {
    s2aState.busy = false;
  }
}

async function s2aFlipAnswer() {
  if (!s2aState.currentCard || s2aState.showAnswer || s2aState.busy) return;
  s2aState.showAnswer = true;
  s2aRenderActiveCard();
  try {
    await s2aRpc('guiShowAnswer', {});
  } catch {}
}

async function s2aAnswerCard(ease) {
  if (!s2aState.currentCard || s2aState.busy) return;
  s2aState.busy = true;
  s2aStopAudio();
  try {
    if (!s2aState.showAnswer) {
      await s2aRpc('guiShowAnswer', {});
    }
    const ok = await s2aRpc('guiAnswerCard', { ease });
    if (ok === false) {
      toast('Anki could not apply that answer — refreshing card');
    } else {
      s2aState.doneCount++;
      s2aState.todayReviewed++;
    }
    await s2aLoadCurrentCard();
    // Refresh deck stats quietly in background
    if (s2aState.decks.length) {
      s2aRpc('getDeckStats', { decks: s2aState.decks }).then(st => {
        if (st) {
          s2aState.deckStats = st;
          const countsEl = $('#s2a-review-counts');
          if (countsEl && s2aState.activeDeck) {
            const stEntry = Object.values(st).find(
              s => s && (s.name === s2aState.activeDeck || s.name === String(s2aState.activeDeck).split('::').pop())
            );
            countsEl.innerHTML = `<span class="new">${Number(stEntry?.new_count || 0)}</span><span class="lrn">${Number(stEntry?.learn_count || 0)}</span><span class="due">${Number(stEntry?.review_count || 0)}</span>`;
          }
        }
      }).catch(() => {});
    }
    // Auto-sync to AnkiWeb on deck completion!
    if (!s2aState.currentCard && s2aState.autoSync && s2aState.doneCount > 0) {
      s2aSyncAnkiWeb(true);
    }
  } catch (err) {
    toast(`Answer failed: ${err?.message || err}`);
  } finally {
    s2aState.busy = false;
  }
}

async function s2aUndo() {
  if (s2aState.busy) return;
  s2aState.busy = true;
  s2aStopAudio();
  try {
    await s2aRpc('guiUndo', {});
    await s2aLoadCurrentCard();
    toast('Undid last Anki review');
  } catch (err) {
    toast(`Undo unavailable: ${err?.message || err}`);
  } finally {
    s2aState.busy = false;
  }
}

async function s2aSuspendCard() {
  if (!s2aState.currentCard || s2aState.busy) return;
  s2aState.busy = true;
  s2aStopAudio();
  try {
    await s2aRpc('suspend', { cards: [s2aState.currentCard.cardId] });
    toast('Suspended card in Anki');
    if (s2aState.activeDeck) {
      await s2aRpc('guiDeckReview', { name: s2aState.activeDeck });
    }
    await s2aLoadCurrentCard();
  } catch (err) {
    toast(`Suspend failed: ${err?.message || err}`);
  } finally {
    s2aState.busy = false;
  }
}

async function s2aSyncAnkiWeb(silent = false) {
  if (s2aState.syncing) return;
  s2aState.syncing = true;
  const syncBtn = $('#s2a-sync-btn');
  if (syncBtn) syncBtn.classList.add('syncing');
  try {
    await s2aRpc('sync', {});
    if (!silent) toast('Synced AnkiWeb via sango2anki');
    // Also refresh decks & Sango vocab sync if enabled
    if (!s2aState.activeDeck) await s2aLoadDecksAndStats();
    if (typeof syncAnkiVocabAndMaturity === 'function') {
      syncAnkiVocabAndMaturity(true, false).catch(() => {});
    }
  } catch (err) {
    if (!silent) toast(`AnkiWeb sync failed: ${err?.message || err}`);
  } finally {
    s2aState.syncing = false;
    if (syncBtn) syncBtn.classList.remove('syncing');
  }
}

async function s2aExitReview() {
  s2aStopAudio();
  const hadReps = s2aState.doneCount > 0;
  s2aState.activeDeck = null;
  s2aState.currentCard = null;
  s2aState.showAnswer = false;
  await s2aLoadDecksAndStats();
  s2aRenderDecksView();
  if (hadReps && s2aState.autoSync) {
    s2aSyncAnkiWeb(true);
  }
}

async function s2aLoadDecksAndStats() {
  const [decks, today] = await Promise.all([
    s2aRpc('deckNames', {}),
    s2aRpc('getNumCardsReviewedToday', {}).catch(() => 0),
  ]);
  s2aState.decks = Array.isArray(decks) ? decks : [];
  s2aState.todayReviewed = Number(today || 0);
  if (s2aState.decks.length) {
    s2aState.deckStats = (await s2aRpc('getDeckStats', { decks: s2aState.decks }).catch(() => ({}))) || {};
  } else {
    s2aState.deckStats = {};
  }
}

async function s2aRefreshAll(force = false) {
  try {
    const st = await api('/api/anki/tunnel/status');
    s2aState.connected = !!st?.connected;
    s2aState.mode = st?.mode || 'offline';
    s2aState.agentName = st?.agent_name || '';
    s2aState.version = st?.version || '';
    if (st?.token) s2aState.token = st.token;
    s2aUpdateTopBarUI();
    s2aRenderTunnelModal();

    if (s2aState.connected) {
      await s2aLoadDecksAndStats();
      if (s2aState.activeDeck && !force) {
        s2aRenderActiveCard();
      } else {
        s2aRenderDecksView();
      }
    } else {
      if (!s2aState.token) await s2aEnsureToken(false).catch(() => {});
      s2aRenderDecksView();
    }
  } catch {
    s2aState.connected = false;
    s2aState.mode = 'offline';
    s2aRenderDecksView();
  }
}

function renderAnkiRepView() {
  s2aUpdateTopBarUI();
  if (!s2aState.connected && !s2aState.decks.length) {
    s2aRefreshAll(false);
  } else if (s2aState.activeDeck) {
    s2aRenderActiveCard();
  } else {
    s2aRefreshAll(false);
  }
}

function s2aHandleReviewKey(key) {
  if (curTab !== 'anki' || !s2aState.activeDeck) return false;
  if (key === 'Escape') {
    s2aExitReview();
    return true;
  }
  if (key === 'r' || key === 'R') {
    const list = s2aState.showAnswer && s2aState.backSounds.length ? s2aState.backSounds : s2aState.frontSounds;
    if (list.length) s2aPlayAudioQueue(list);
    return true;
  }
  if (key === 'z' || key === 'Z') {
    s2aUndo();
    return true;
  }
  if (!s2aState.currentCard) return false;
  if (!s2aState.showAnswer) {
    if (key === ' ' || key === 'Enter') {
      s2aFlipAnswer();
      return true;
    }
    return false;
  }
  const btns = Array.isArray(s2aState.currentCard.buttons) && s2aState.currentCard.buttons.length
    ? s2aState.currentCard.buttons
    : [1, 2, 3, 4];
  if (key === ' ' || key === 'Enter') {
    // Space on answer defaults to Good (2 in 2-button mode, 3 in 4-button mode)
    const goodEase = btns.length <= 3 ? (btns[1] || 2) : 3;
    s2aAnswerCard(goodEase);
    return true;
  }
  const num = Number(key);
  if (num >= 1 && num <= btns.length) {
    s2aAnswerCard(btns[num - 1]);
    return true;
  }
  return false;
}

(function bindS2aEvents() {
  if ($('#s2a-status-btn')) $('#s2a-status-btn').onclick = () => s2aOpenTunnelModal();
  if ($('#s2a-sync-btn')) $('#s2a-sync-btn').onclick = () => s2aSyncAnkiWeb(false);
  if ($('#s2a-back-decks')) $('#s2a-back-decks').onclick = () => s2aExitReview();
  if ($('#s2a-undo-btn')) $('#s2a-undo-btn').onclick = () => s2aUndo();
  if ($('#s2a-suspend-btn')) $('#s2a-suspend-btn').onclick = () => s2aSuspendCard();
  if ($('#s2a-replay-btn')) $('#s2a-replay-btn').onclick = () => {
    const list = s2aState.showAnswer && s2aState.backSounds.length ? s2aState.backSounds : s2aState.frontSounds;
    if (list.length) s2aPlayAudioQueue(list);
  };
  if ($('#s2a-autosync-btn')) $('#s2a-autosync-btn').onclick = () => {
    s2aState.autoSync = !s2aState.autoSync;
    localStorage.setItem('sango.s2a.autoSync', s2aState.autoSync ? '1' : '0');
    s2aRenderActiveCard();
  };

  if ($('#s2a-modal-close')) $('#s2a-modal-close').onclick = () => s2aCloseTunnelModal();
  if ($('#s2a-tunnel-modal')) {
    $('#s2a-tunnel-modal').addEventListener('click', (ev) => {
      if (ev.target === $('#s2a-tunnel-modal')) s2aCloseTunnelModal();
    });
  }
  $$('#s2a-modal-tabs [data-s2a-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      s2aState.tunnelTab = btn.getAttribute('data-s2a-tab') || 'node';
      s2aRenderTunnelModal();
    });
  });
  if ($('#s2a-modal-copy')) $('#s2a-modal-copy').onclick = () => {
    const txt = s2aTunnelCmd(s2aState.tunnelTab);
    navigator.clipboard?.writeText(txt).then(() => toast('Copied sango2anki tunnel command')).catch(() => {});
  };
  if ($('#s2a-modal-rotate')) $('#s2a-modal-rotate').onclick = () => s2aEnsureToken(true);
  if ($('#s2a-modal-ping')) $('#s2a-modal-ping').onclick = () => s2aRefreshAll(false);

  window.addEventListener('message', (ev) => {
    const d = ev && ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 's2a-play-sound' && d.file) {
      s2aPlayAudioQueue([String(d.file)]);
    } else if (d.type === 's2a-key' && d.key) {
      s2aHandleReviewKey(String(d.key));
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (curTab !== 'anki' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const tag = (ev.target && /** @type {HTMLElement} */ (ev.target).tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (s2aHandleReviewKey(ev.key)) ev.preventDefault();
  });
})();
