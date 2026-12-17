/* ================= YT APP + TOP-TO-BOTTOM WATERFALL PLAYER ================= */
let ytCurrentVideo = null;
const ytCatFeeds = new Map(); // cat -> { items: FeedVideo[], wave: number, loading: boolean, hasMore: boolean }
let ytCat = 'foryou';
let ytCues = [];
let ytCueIdx = -1;
let ytMaxSeen = -1;
let ytOffset = 0;
let ytSubsOn = true;
let ytRailOn = true;
let ytAudioOnly = appAudioMode;
let ytAutoScroll = true;
let ytSearchQuery = '';
let ytSearchLocalized = '';
let ytSearchCont = null;
let ytSearchLoadingMore = false;
let ytSuggestedTab = '';
let ytSearchResults = null; // null when browsing feed, Array when viewing search results
const ytCustomTabCache = new Map(); // tabId -> { items: FeedVideo[], continuation: string|null, localizedQuery: string, loading: boolean }
let ytChannelView = null; // null or { id, name, pfp, items, continuation, loading }
let ytRelatedItems = [];
let ytNextOpen = false;
let ytRevealAll = false;
let ytUserAtTop = true;
let ytPlayer = null;
let ytApiLoading = false;
let ytApiReady = false;
let ytPendingId = null;
let ytPendingStart = 0;
let ytPollTimer = 0;
let ytLastProgSaveMs = 0;
let ytSessionRunning = false;
let ytFlipTimer = 0;
let ytSessionSeq = 0;
let ytSessionVideoId = '';
let ytSessionWatchedSecs = 0;
let ytSessionLastTickPos = -1;
let ytSessionLastTickMs = 0;
let ytSessionCompleted = false;
let ytSessionCompletionKey = '';

function resetYtPlaySession(videoId = '') {
  ytSessionSeq += 1;
  ytSessionVideoId = String(videoId || '');
  ytSessionWatchedSecs = 0;
  ytSessionLastTickPos = -1;
  ytSessionLastTickMs = 0;
  ytSessionCompleted = false;
  ytSessionCompletionKey = ytSessionVideoId ? `${ytSessionVideoId}:${ytSessionSeq}:${Date.now()}` : '';
}

function ytRequiredWatchSecs(dur) {
  const d = Number(dur) || 0;
  if (d <= 0) return 10;
  if (d < 60) return Math.min(d * 0.85, Math.max(4, d * 0.60));
  return Math.min(30, d * 0.50);
}

function trackYtWatchTick(nowMs = Date.now(), opts = {}) {
  if (!ytCurrentVideo) return;
  const vid = String(ytCurrentVideo.id || '');
  if (!vid) return;
  if (vid !== ytSessionVideoId) {
    resetYtPlaySession(vid);
  }
  const pos = ytAdapter.getTime();
  const dur = ytAdapter.getDuration() || ytCurrentVideo.duration_secs || 0;
  const playing = ytAdapter.isPlaying();

  // Genuine replay detection: after a prior completion, restarting near the beginning starts a new play session.
  if (ytSessionCompleted && dur > 0 && pos < Math.min(15, dur * 0.15)) {
    resetYtPlaySession(vid);
  }

  const allowFlush = Boolean(opts && opts.allowEndedFlush);
  if (!playing && !allowFlush) {
    ytSessionLastTickPos = -1;
    ytSessionLastTickMs = 0;
    return;
  }

  if (ytSessionLastTickPos >= 0 && ytSessionLastTickMs > 0) {
    const dtPos = pos - ytSessionLastTickPos;
    const dtWall = Math.max(0, (nowMs - ytSessionLastTickMs) / 1000);
    // Credit only continuous forward playback (reject jumps/seeks).
    const maxPlausibleDelta = Math.max(0.6, Math.min(3.5, dtWall * 2.5 + 0.6));
    if (dtPos > 0 && dtPos <= maxPlausibleDelta && dtWall <= 5.0) {
      ytSessionWatchedSecs += dtPos;
    }
  }

  if (playing) {
    ytSessionLastTickPos = pos;
    ytSessionLastTickMs = nowMs;
  } else {
    ytSessionLastTickPos = -1;
    ytSessionLastTickMs = 0;
  }
}

// Clean VideoAdapter interface — YouTube IFrame now, mpv JSON-IPC plugs into this exact interface later!
const ytAdapter = {
  getTime() {
    try { return (ytPlayer && typeof ytPlayer.getCurrentTime === 'function') ? (ytPlayer.getCurrentTime() || 0) : 0; }
    catch (e) { return 0; }
  },
  getDuration() {
    try { return (ytPlayer && typeof ytPlayer.getDuration === 'function') ? (ytPlayer.getDuration() || 0) : 0; }
    catch (e) { return 0; }
  },
  isPlaying() {
    try { return !!(ytPlayer && typeof ytPlayer.getPlayerState === 'function' && ytPlayer.getPlayerState() === 1); }
    catch (e) { return false; }
  },
  play() { try { if (ytPlayer?.playVideo) ytPlayer.playVideo(); } catch (e) {} },
  pause() {
    try { if (ytPlayer?.pauseVideo) ytPlayer.pauseVideo(); } catch (e) {}
    try {
      const flushFn = window['__sangoFlushAttention'];
      if (typeof flushFn === 'function') flushFn(false);
    } catch {}
  },
  toggle() { if (this.isPlaying()) this.pause(); else this.play(); },
  seek(sec) {
    ytSessionLastTickPos = -1;
    ytSessionLastTickMs = 0;
    try { if (ytPlayer?.seekTo) ytPlayer.seekTo(Math.max(0, sec), true); } catch (e) {}
  }
};

async function saveYtProgress(forceCompleted = false, useBeacon = false) {
  if (!ytCurrentVideo) return;
  const vid = String(ytCurrentVideo.id || '');
  if (vid && vid !== ytSessionVideoId) {
    resetYtPlaySession(vid);
  }
  trackYtWatchTick(Date.now(), { allowEndedFlush: Boolean(forceCompleted) });

  const pos = ytAdapter.getTime();
  const dur = ytAdapter.getDuration() || ytCurrentVideo.duration_secs || 0;
  if (!forceCompleted && pos < 2) return;

  const nearEnd = dur > 20 && (pos >= dur - 12 || (pos / dur) >= 0.95);
  const reachedEnd = Boolean(forceCompleted || nearEnd);
  const hasWatchedEnough = ytSessionWatchedSecs >= ytRequiredWatchSecs(dur);
  const shouldComplete = Boolean(!ytSessionCompleted && reachedEnd && hasWatchedEnough);
  let completionKey = '';
  if (shouldComplete) {
    ytSessionCompleted = true;
    completionKey = ytSessionCompletionKey || `${vid}:${ytSessionSeq}:${Date.now()}`;
  }

  const payload = {
    anime_id: 'yt',
    episode_id: ytCurrentVideo.id,
    position_secs: reachedEnd ? 0 : pos,
    duration_secs: dur,
    completed: shouldComplete
  };
  if (completionKey) {
    payload.completion_key = completionKey;
  }
  if (shouldComplete && typeof getCouchPartyMembers === 'function') {
    const pm = getCouchPartyMembers({ silent: true });
    if (pm.length) payload.party_members = pm;
  }
  if (!state.progress) state.progress = {};
  const key = progressKey('yt', ytCurrentVideo.id);
  const prev = state.progress[key] || { position_secs: 0, duration_secs: dur, completions: 0, last_played_at: '' };
  state.progress[key] = {
    position_secs: payload.position_secs,
    duration_secs: dur || prev.duration_secs,
    completions: prev.completions + (shouldComplete ? 1 : 0),
    last_played_at: new Date().toISOString()
  };
  if (typeof maybeSendYtWatchSignal === 'function') {
    maybeSendYtWatchSignal(ytCurrentVideo, pos, dur || prev.duration_secs || 0);
  }
  if (useBeacon) {
    const q = activeClientAccountId ? `?acct=${encodeURIComponent(activeClientAccountId)}` : '';
    navigator.sendBeacon(`/api/progress${q}`, new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    return;
  }
  try {
    const res = await api('/api/progress', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.progress) state.progress[key] = res.progress;
  } catch (e) {}
}

let ytTraceStage = 0; // 0 = 1-line trace, 1 = Video synopsis (with clickable channel PFP for channel info)
let ytChannelOpen = false;
let ytCardRenderKey = '';
let ytAiAutoInflight = new Set();

function updateYtTraceUI() {
  const wrap = $('#yt-trace-wrap');
  const lineEl = $('#yt-trace-line');
  const ytActive = (typeof isTraceMediaActive === 'function') ? isTraceMediaActive('yt') : !!ytCurrentVideo;
  const traceEnabled = (typeof fsTraceOn !== 'undefined') ? !!fsTraceOn : (userPrefs?.show_trace !== false);
  if (!ytCurrentVideo || !ytActive || !synData) {
    if (wrap) wrap.hidden = true;
    if (lineEl) lineEl.textContent = '';
    return;
  }
  const beats = synData.beats || [];
  let text = '';
  if (beats.length) {
    const t = ytAdapter.getTime() + ytOffset;
    let idx = -1;
    for (let i = 0; i < beats.length; i++) {
      // Beat 0 starting at 0..1s displays immediately; later beats keep +1s trailing buffer so Trace never spoils upcoming lines
      const threshold = (i === 0 && Number(beats[0].start) <= 1.0) ? Number(beats[0].start) : (Number(beats[i].start) + 1.0);
      if (t >= threshold) idx = i;
      else break;
    }
    text = idx >= 0 ? (beats[idx]?.text || '') : '';
  }
  if (!text && !beats.length) text = synData.episode_summary || synData.series_summary || '';
  if (!text) {
    if (wrap) wrap.hidden = true;
    if (lineEl) lineEl.textContent = '';
    return;
  }
  if (lineEl && lineEl.textContent !== text) {
    lineEl.classList.remove('fresh');
    void lineEl.offsetWidth;
    lineEl.textContent = text;
    lineEl.classList.add('fresh');
  }
  if (wrap) wrap.hidden = !traceEnabled;
  const fsTr = $('#fs-trace-yt');
  if (fsTr && fsTr.textContent !== text) fsTr.textContent = text;
}

async function loadSynopsisForYt(videoId) {
  ytTraceStage = 0;
  try {
    const res = await api(`/api/yt/${encodeURIComponent(videoId)}/synopsis`);
    if (!ytCurrentVideo || ytCurrentVideo.id !== videoId) return;
    synData = res;
    synBeatIdx = -1;
    updateYtTraceUI();

    if (!res.ai_generated && state.config?.has_ai_auth && ytCues.length && !ytAiAutoInflight.has(videoId)) {
      ytAiAutoInflight.add(videoId);
      updateYtTraceUI();
      api(`/api/yt/${encodeURIComponent(videoId)}/synopsis/generate`, { method: 'POST' })
        .then(gen => {
          if (ytCurrentVideo && ytCurrentVideo.id === videoId) {
            synData = gen;
            synBeatIdx = -1;
            updateYtTraceUI();
          }
        })
        .catch(() => {})
        .finally(() => { ytAiAutoInflight.delete(videoId); updateYtTraceUI(); });
    }
  } catch (e) {}
}

async function askYtInlineAi() {}

/* ================= EPISODE SYNOPSIS POPOVER (? hover icon in Episode Lists) ================= */
const epSynopsisCache = new Map();
function closeEpisodeSynopsisPop() {
  const pop = $('#ep-syn-pop');
  if (pop) pop.hidden = true;
}
async function openEpisodeSynopsisPop(animeId, epId, titleLabel, anchorEl) {
  const pop = $('#ep-syn-pop');
  if (!pop || !anchorEl) return;
  const key = `${animeId}/${epId}`;
  const r = anchorEl.getBoundingClientRect();
  const pw = Math.min(340, window.innerWidth - 24);
  let left = r.left - pw - 10;
  if (left < 12) left = Math.min(window.innerWidth - pw - 12, r.right + 10);
  let top = Math.max(12, Math.min(window.innerHeight - 190, r.top - 10));
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  pop.hidden = false;
  pop.dataset.epKey = key;

  const draw = (bodyHtml) => {
    if (pop.dataset.epKey !== key) return;
    pop.innerHTML = `
      <div class="ep-syn-hd">
        <span class="ep-syn-title">${esc(titleLabel)}</span>
        <button type="button" class="modal-x" id="ep-syn-x" style="width:22px;height:22px;font-size:13px">×</button>
      </div>
      <div class="ep-syn-body">${bodyHtml}</div>`;
    if ($('#ep-syn-x')) $('#ep-syn-x').onclick = e => { e.stopPropagation(); closeEpisodeSynopsisPop(); };
  };

  if (epSynopsisCache.has(key)) {
    draw(esc(epSynopsisCache.get(key)));
    return;
  }
  draw(`<span style="color:var(--faint)">Loading episode synopsis…</span>`);
  try {
    let res = await api(`/api/synopsis/${encodeURIComponent(animeId)}/${encodeURIComponent(epId)}`);
    let txt = (res.episode_summary || '').trim();
    if (!txt && state.config?.has_ai_auth) {
      draw(`<span style="color:var(--faint)">Generating spoiler-free synopsis…</span>`);
      res = await api(`/api/synopsis/${encodeURIComponent(animeId)}/${encodeURIComponent(epId)}/generate`, { method: 'POST' });
      txt = (res.episode_summary || '').trim();
    }
    if (txt) {
      epSynopsisCache.set(key, txt);
      draw(esc(txt));
    } else {
      draw(`<span style="color:var(--faint)">No synopsis available for this episode yet.</span>`);
    }
  } catch (err) {
    draw(`<span style="color:var(--faint)">Could not load synopsis: ${esc(err.message || 'error')}</span>`);
  }
}

/* ================= DEDICATED AI AGENT APP ================= */
let aiChatHistory = [];
let aiCalCandidates = [];
let aiCalDismissed = new Set();
let aiCalLoaded = false;

function renderCalChipHtml(c, extraStyle = '') {
  return `
    <span class="ai-cal-chip" data-cal-chip="${esc(c.word)}"${extraStyle ? ` style="${extraStyle}"` : ''}>
      <button class="ai-cal-btn no" data-cal-no="${esc(c.word)}" title="Don't know (Priority Purple)"><span>×</span></button>
      <span class="ai-cal-mid tok" data-word="${esc(c.word)}" data-surf="${esc(c.word)}" data-pos="" data-ctx="${esc(c.word)}" data-autoign="0">
        <span class="cal-w">${esc(c.word)}</span>
      </span>
      <button class="ai-cal-btn yes" data-cal-yes="${esc(c.word)}" title="Mark known"><span>✓</span></button>
    </span>`;
}

async function loadAiCalibration(force = false) {
  if (aiCalLoaded && !force) return;
  try {
    const ex = [...aiCalDismissed].join(',');
    const qs = ex ? `?exclude=${encodeURIComponent(ex)}` : '';
    const res = await api('/api/knowledge/calibrate' + qs);
    aiCalCandidates = (res.candidates || []).filter(c => !aiCalDismissed.has(c.word));
    aiCalLoaded = true;
    renderAiCalibrationBar();
  } catch (e) {}
}

function renderAiCalibrationBar() {}

function renderMd(raw) {
  const safe = esc(raw || '');
  const inline = s => s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  const lines = safe.split('\n');
  let html = '', inUl = false, inOl = false;
  const closeLists = () => {
    if (inUl) { html += '</ul>'; inUl = false; }
    if (inOl) { html += '</ol>'; inOl = false; }
  };
  for (const line of lines) {
    const t = line.trim();
    if (!t) { closeLists(); continue; }
    const ulM = t.match(/^[\*\-•]\s+(.*)$/);
    const olM = t.match(/^\d+\.\s+(.*)$/);
    if (ulM) {
      if (inOl) { html += '</ol>'; inOl = false; }
      if (!inUl) { html += '<ul>'; inUl = true; }
      html += `<li>${inline(ulM[1])}</li>`;
    } else if (olM) {
      if (inUl) { html += '</ul>'; inUl = false; }
      if (!inOl) { html += '<ol>'; inOl = true; }
      html += `<li>${inline(olM[1])}</li>`;
    } else {
      closeLists();
      html += `<p>${inline(t)}</p>`;
    }
  }
  closeLists();
  return html;
}

function renderAiMessages() {
  const box = $('#ai-msgs');
  if (!aiChatHistory.length) {
    box.innerHTML = `<div class="ai-msg model"><p>Ask me about your Japanese immersion, grammar, or vocabulary.</p></div>`;
    return;
  }
  box.innerHTML = aiChatHistory.map((m, idx) => {
    const isLast = idx === aiChatHistory.length - 1;
    const acts = (m.actions || []).map(a => `<span class="ai-act-tag">${esc(a.summary)}</span>`).join('');
    const body = m.role === 'model' ? renderMd(m.text) : `<p>${esc(m.text)}</p>`;
    const textBubble = (m.text || acts)
      ? `<div class="ai-msg ${m.role}${isLast ? ' fresh' : ''}">${body}${acts ? `<div>${acts}</div>` : ''}</div>`
      : '';
    const cals = (m.calibration || []);
    const calBubble = cals.length
      ? `<div class="ai-msg model ai-cal-bubble${isLast ? ' fresh' : ''}" data-cal-group="${idx}"><div class="ai-msg-cals" style="margin-top:0;padding-top:0;border-top:0">${cals.map((c, ci) => renderCalChipHtml(c, `--stagger:${ci * 55}ms`)).join('')}</div></div>`
      : '';
    return textBubble + calBubble;
  }).join('');
  box.scrollTop = box.scrollHeight;
}

function renderAiApp() {
  renderAiMessages();
}

let monoReadinessData = null;
let monoReadinessSeq = 0;
let monoReadinessTimer = null;
async function loadMonolingualReadiness(silent = false) {
  const seq = ++monoReadinessSeq;
  try {
    const res = await api('/api/monolingual/readiness');
    if (seq !== monoReadinessSeq) return; // Drop stale out-of-order responses!
    monoReadinessData = res;
    renderVocabRankCard();
    if (typeof renderCalDictRow === 'function') renderCalDictRow(false);
  } catch {}
}
function scheduleMonolingualReadinessRefresh(delayMs = 650) {
  clearTimeout(monoReadinessTimer);
  monoReadinessTimer = setTimeout(() => {
    monoReadinessTimer = null;
    loadMonolingualReadiness(true);
  }, delayMs);
}

function renderMonolingualReadinessCard() {
  renderVocabRankCard();
  if (typeof syncCardMonoToggle === 'function') syncCardMonoToggle();
}

if ($('#vp-rank-card')) {
  $('#vp-rank-card').addEventListener('click', async e => {
    const mBtn = e.target.closest('[data-set-mono-mode]');
    if (mBtn) {
      await setAnkiMonoMode(mBtn.dataset.setMonoMode);
      return;
    }
    const chip = e.target.closest('[data-mono-blocker]');
    if (chip) {
      openDictPop(chip);
    }
  });
}

let vpTab = 'learning';
let vpPageLimit = 220;
let _vpSearchTimer = 0;
function renderVocabPlayground(resetPage = true) {
  if (!monoReadinessData || !monoReadinessData.loaded) loadMonolingualReadiness(true);
  if (vpTab === 'cal' || vpTab === 'priority') vpTab = 'learning';
  if (resetPage) vpPageLimit = 220;
  $$('[data-vp-tab]').forEach(b => b.classList.toggle('on', b.dataset.vpTab === vpTab));
  if ($('#vp-tab-lrn')) $('#vp-tab-lrn').textContent = `Learning (${vocab.learning.size})`;
  if ($('#vp-tab-kn')) $('#vp-tab-kn').textContent = `Known (${vocab.known.size})`;
  if ($('#vp-list-pane')) $('#vp-list-pane').hidden = false;
  if ($('#vp-list-search')) $('#vp-list-search').hidden = false;
  const set = vpTab === 'learning' ? vocab.learning : vocab.known;
  const q = ($('#vp-list-search')?.value || '').trim().toLowerCase();
  const words = q ? [...set].filter(w => w.toLowerCase().includes(q)) : [...set];
  const wl = $('#vp-word-list');
  if (!wl) return;
  if (!words.length) {
    wl.innerHTML = `<div class="sub-empty-box" style="width:100%">${q ? 'No matching words' : 'Empty'}</div>`;
    return;
  }
  const slice = words.slice(0, vpPageLimit);
  const moreHtml = words.length > vpPageLimit
    ? `<button type="button" class="btn-ghost" data-vp-more="1" style="width:100%;margin-top:8px;justify-content:center">Show more (${(words.length - vpPageLimit).toLocaleString()} remaining)</button>`
    : '';
  wl.innerHTML = slice.map(w => `<span class="h-word-chip tok${vpTab === 'priority' ? ' priority' : ''}" data-word="${esc(w)}" data-surf="${esc(w)}" data-pos="" data-ctx="${esc(w)}" data-autoign="0" style="display:inline-flex;align-items:center;gap:5px"><span>${esc(w)}</span><button type="button" data-vp-rm="${esc(w)}" title="Remove from ${esc(vpTab)}" style="border:0;background:none;color:var(--faint);cursor:pointer;padding:0 1px;font-size:13px;line-height:1;opacity:.65" onmouseover="this.style.opacity='1';this.style.color='#F87171'" onmouseout="this.style.opacity='.65';this.style.color='var(--faint)'">×</button></span>`).join('') + moreHtml;
}
if ($('#vp-list-search')) {
  $('#vp-list-search').addEventListener('input', () => {
    if (_vpSearchTimer) clearTimeout(_vpSearchTimer);
    _vpSearchTimer = setTimeout(() => renderVocabPlayground(true), 120);
  });
}
if ($('#vp-word-list')) {
  $('#vp-word-list').addEventListener('click', e => {
    if (e.target.closest('[data-vp-more]')) {
      vpPageLimit += 260;
      renderVocabPlayground(false);
      return;
    }
    const rm = e.target.closest('[data-vp-rm]');
    if (rm) {
      e.stopPropagation();
      const w = rm.dataset.vpRm;
      if (w) {
        rm.closest('.h-word-chip')?.remove();
        setWordStatus(w, 'unknown');
      }
      return;
    }
    const chip = e.target.closest('.h-word-chip.tok');
    if (chip) {
      e.stopPropagation();
      openDictPop(chip);
    }
  });
}
if ($('#vp-pills')) {
  $('#vp-pills').addEventListener('click', e => {
    const b = e.target.closest('[data-vp-tab]');
    if (b) { vpTab = b.dataset.vpTab; renderVocabPlayground(); }
  });
}

async function sendAiAppMsg() {
  const inp = $('#ai-input');
  const txt = inp.value.trim();
  if (!txt) return;
  inp.value = '';
  const prevHistory = aiChatHistory.slice(-10).map(m => ({ role: m.role, text: m.text }));
  const visibleTokens = [];
  aiChatHistory.push({ role: 'user', text: txt });
  aiChatHistory.push({ role: 'model', text: 'Thinking…', pending: true });
  renderAiMessages(); // NEVER re-render top calibration tokens when chatting!
  const btn = $('#ai-send'); btn.disabled = true;
  try {
    const res = await api('/api/ai/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: txt, history: prevHistory, visible_tokens: visibleTokens })
    });
    if (res.vocab_changed && res.vocab) { loadVocabFromState(res.vocab, res.vocab_rev); refreshVocabHighlights(); }
    aiChatHistory = aiChatHistory.filter(m => !m.pending);
    aiChatHistory.push({
      role: 'model',
      text: res.reply || '',
      actions: res.actions || [],
      calibration: res.calibration || []
    });
    renderAiMessages();
  } catch (e) {
    aiChatHistory = aiChatHistory.filter(m => !m.pending);
    aiChatHistory.push({ role: 'model', text: e.message });
    renderAiMessages();
  } finally { btn.disabled = false; }
}

$('#ai-send').onclick = sendAiAppMsg;
$('#ai-input').addEventListener('keydown', e => { if (e.key === 'Enter') sendAiAppMsg(); });

const aiBubbleResults = new Map(); // groupId -> { known: [], priority: [] }

async function sendAiAutoFollowup(summaryText) {
  const prevHistory = aiChatHistory.slice(-10).map(m => ({ role: m.role, text: m.text }));
  aiChatHistory.push({ role: 'model', text: 'Thinking…', pending: true });
  renderAiMessages();
  try {
    const res = await api('/api/ai/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: summaryText, history: prevHistory, visible_tokens: [] })
    });
    if (res.vocab_changed && res.vocab) { loadVocabFromState(res.vocab, res.vocab_rev); refreshVocabHighlights(); }
    aiChatHistory = aiChatHistory.filter(m => !m.pending);
    aiChatHistory.push({
      role: 'model',
      text: res.reply || '',
      actions: res.actions || [],
      calibration: res.calibration || []
    });
    renderAiMessages();
  } catch (e) {
    aiChatHistory = aiChatHistory.filter(m => !m.pending);
    renderAiMessages();
  }
}

function dismissCalChipsForWord(w, status, explicitChip = null, showToast = false) {
  if (!w) return;
  if (status !== 'known') aiCalDismissed.add(w);
  aiCalCandidates = aiCalCandidates.filter(c => c.word !== w);

  const targets = new Set();
  if (explicitChip) targets.add(explicitChip);
  document.querySelectorAll(`#v-ai [data-cal-chip="${CSS.escape(w)}"]:not(.sinking):not(.gone), #home-profile-sec [data-cal-chip="${CSS.escape(w)}"]:not(.sinking):not(.gone)`).forEach(el => targets.add(el));
  if (!targets.size) return;

  if (showToast) {
    const lbl = status === 'known' ? 'Known'
      : status === 'learning' ? 'Learning'
      : status === 'ignore' ? 'Ignored'
      : 'Priority watch';
    toast(`${w} → ${lbl}`);
  }

  targets.forEach(chip => {
    if (chip.classList.contains('sinking')) return;
    if (popOpen && popAnchorEl && chip.contains(popAnchorEl)) closeDictPop(false);
    chip.classList.add('sinking');
    const bubble = chip.closest('[data-cal-group]');
    if (bubble) {
      const gid = bubble.dataset.calGroup;
      if (!aiBubbleResults.has(gid)) aiBubbleResults.set(gid, { known: [], learning: [], priority: [] });
      const rec = aiBubbleResults.get(gid);
      if (status === 'known') rec.known.push(w);
      else if (status === 'learning') rec.learning.push(w);
      else if (status === 'priority') rec.priority.push(w);
    }
    setTimeout(() => {
      chip.classList.add('gone');
      if (bubble) {
        const rem = bubble.querySelectorAll('[data-cal-chip]:not(.sinking)');
        if (rem.length === 0) {
          const gid = bubble.dataset.calGroup;
          const rec = aiBubbleResults.get(gid) || { known: [], learning: [], priority: [] };
          aiBubbleResults.delete(gid);
          const msgObj = aiChatHistory[Number(gid)];
          if (msgObj) msgObj.calibration = [];
          const learnPart = rec.learning?.length ? ` Marked learning: [${rec.learning.join('、')}].` : '';
          const summary = `I finished sorting those words! Marked known: [${rec.known.join('、') || 'none'}].${learnPart} Flagged unknown/priority purple: [${rec.priority.join('、') || 'none'}]. Give a brief, encouraging reaction or tip.`;
          sendAiAutoFollowup(summary);
        }
      }
      if (isVocabPlaygroundVisible()) {
        if ($('#vp-tab-lrn')) $('#vp-tab-lrn').textContent = `Learning (${vocab.learning.size})`;
        if ($('#vp-tab-kn')) $('#vp-tab-kn').textContent = `Known (${vocab.known.size})`;
      }
    }, 830);
  });
}

function handleCalChipClick(e) {
  const yes = e.target.closest('[data-cal-yes]');
  const no = e.target.closest('[data-cal-no]');
  if (!yes && !no) return;
  const w = yes ? yes.dataset.calYes : no.dataset.calNo;
  const chip = e.target.closest('[data-cal-chip]');
  if (chip && chip.classList.contains('sinking')) return;
  const st = yes ? 'known' : 'unknown';
  dismissCalChipsForWord(w, st, chip, true);
  setWordStatus(w, st);
}
$('#v-ai').addEventListener('click', handleCalChipClick);
if ($('#home-profile-sec')) $('#home-profile-sec').addEventListener('click', handleCalChipClick);

function ensureYtIframeApi(onReady) {
  if (ytApiReady && window.YT && window.YT.Player) { onReady(); return; }
  const prev = window.onYouTubeIframeAPIReady;
  window.onYouTubeIframeAPIReady = () => {
    ytApiReady = true;
    if (prev) try { prev(); } catch (e) {}
    onReady();
  };
  if (!ytApiLoading) {
    ytApiLoading = true;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  }
}

let sangoHlsPromise = null;
function ensureHlsJs() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (sangoHlsPromise) return sangoHlsPromise;
  sangoHlsPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js';
    s.onload = () => resolve(window.Hls || null);
    s.onerror = () => { sangoHlsPromise = null; reject(new Error('hls.js load failed')); };
    document.head.appendChild(s);
  });
  return sangoHlsPromise;
}

function isNativeHlsSafari(videoEl) {
  const ua = navigator.userAgent || '';
  const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|CriOS|FxiOS/.test(ua);
  return isSafari && !!videoEl && !!videoEl.canPlayType && videoEl.canPlayType('application/vnd.apple.mpegurl') !== '';
}

function disableNativeVideoCaptions(videoEl) {
  if (!videoEl || !videoEl.textTracks) return;
  try {
    for (let i = 0; i < videoEl.textTracks.length; i++) {
      videoEl.textTracks[i].mode = 'disabled';
    }
  } catch {}
}

function attachYtHlsStream(videoEl, m3u8Url, opts = {}) {
  const { startSecs = 0, isPreview = false, onReady = null, onFatal = null } = opts;
  let hlsInst = null;
  let tornDown = false;
  let failedOnce = false;
  const fail = (reason) => {
    if (tornDown || failedOnce) return;
    failedOnce = true;
    try { if (hlsInst) { hlsInst.destroy(); hlsInst = null; } } catch {}
    if (onFatal) onFatal(reason);
  };

  videoEl.addEventListener('loadedmetadata', () => {
    disableNativeVideoCaptions(videoEl);
    if (startSecs > 0 && isFinite(videoEl.duration) && startSecs < videoEl.duration - 1) {
      try { videoEl.currentTime = startSecs; } catch {}
    }
    if (onReady) onReady();
  }, { once: true });

  videoEl.addEventListener('error', () => fail('video_error'));

  if (isNativeHlsSafari(videoEl)) {
    videoEl.src = m3u8Url;
    videoEl.load();
    videoEl.play().catch(() => {});
  } else {
    ensureHlsJs().then(Hls => {
      if (tornDown) return;
      if (Hls && Hls.isSupported()) {
        hlsInst = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          startPosition: startSecs > 0 ? startSecs : -1,
          maxBufferLength: isPreview ? 12 : 30,
          maxMaxBufferLength: isPreview ? 20 : 60,
          backBufferLength: isPreview ? 0 : 20,
          renderTextTracksNatively: false,
          enableWebVTT: false,
          enableCEA708Captions: false,
        });
        hlsInst.on(Hls.Events.MANIFEST_PARSED, () => {
          if (tornDown) return;
          disableNativeVideoCaptions(videoEl);
          videoEl.play().catch(() => {});
        });
        hlsInst.on(Hls.Events.ERROR, (_, data) => {
          if (!data || !data.fatal || tornDown) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            try { hlsInst.recoverMediaError(); return; } catch {}
          }
          fail(data.details || 'hls_fatal');
        });
        hlsInst.loadSource(m3u8Url);
        hlsInst.attachMedia(videoEl);
      } else if (videoEl.canPlayType && videoEl.canPlayType('application/vnd.apple.mpegurl')) {
        videoEl.src = m3u8Url;
        videoEl.load();
        videoEl.play().catch(() => {});
      } else {
        fail('hls_unsupported');
      }
    }).catch(() => fail('hls_script_failed'));
  }

  return () => {
    tornDown = true;
    try { if (hlsInst) { hlsInst.destroy(); hlsInst = null; } } catch {}
    try {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
    } catch {}
  };
}

function mountYtIframeFallback(videoId, startSecs = 0) {
  const ambC = $('#yt-ambient-canvas');
  if (ambC) {
    try { ambC.getContext('2d')?.clearRect(0, 0, ambC.width, ambC.height); } catch {}
    ambC.style.backgroundImage = `url("https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg")`;
  }
  ensureYtIframeApi(() => {
    if (ytPendingId !== videoId) return;
    try { if (ytPlayer && typeof ytPlayer.destroy === 'function') ytPlayer.destroy(); } catch {}
    ytPlayer = null;
    $('#yt-iframe-slot').innerHTML = '<div id="yt-iframe-el"></div>';
    ytPlayer = new window.YT.Player('yt-iframe-el', {
      videoId,
      width: '100%',
      height: '100%',
      playerVars: { controls: 0, fs: 0, disablekb: 1, rel: 0, modestbranding: 1, playsinline: 1, autoplay: 1, start: Math.floor(Math.max(0, startSecs || 0)), cc_load_policy: 0, iv_load_policy: 3 },
      events: {
        onReady: e => {
          try { e.target.unloadModule('captions'); e.target.unloadModule('cc'); } catch (_) {}
          if (ytPendingId && ytPendingId !== videoId && ytPlayer?.loadVideoById) {
            ytPlayer.loadVideoById({ videoId: ytPendingId, startSeconds: ytPendingStart });
          }
        },
        onStateChange: e => {
          if (e.data === 1) {
            try { e.target.unloadModule('captions'); e.target.unloadModule('cc'); } catch (_) {}
            const ytSc = $('#yt-scroll');
            if (curTab === 'yt-play' && (!ytUserAtBottom || (!ytAudioOnly && ytSc && ytSc.scrollTop > 4))) {
              scrollYtToBottom(true);
            }
            if (ytCurrentVideo && !ytSessionRunning) {
              ytSessionRunning = true;
              startBackendSession('yt', ytCurrentVideo.id, null);
            }
          } else if (e.data === 2 || e.data === 0) {
            saveYtProgress(e.data === 0, false);
            ytSessionLastTickPos = -1;
            ytSessionLastTickMs = 0;
            if (ytSessionRunning) {
              ytSessionRunning = false;
              stopBackendSession(true);
            }
          }
          renderDock();
        }
      }
    });
  });
}

// Real-Time Liquid Glass Ambient Side-Bar Color Averaging Engine (ImmersionTube + Anime!)
const _ambientSamplers = new WeakMap();
function attachStageAmbientSampler(videoEl, canvasId, fallbackThumbUrl = '') {
  const canvas = document.getElementById(canvasId);
  if (!videoEl || !canvas) return () => {};
  const prevStop = _ambientSamplers.get(canvas);
  if (prevStop) { try { prevStop(); } catch {} }
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
  canvas.style.backgroundImage = fallbackThumbUrl ? `url("${fallbackThumbUrl}")` : '';
  let alive = true;
  let rafId = 0;
  let lastDraw = 0;
  let firstSnap = true;

  const paintFrame = (forceInstant = false) => {
    if (!alive || !ctx || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) return;
    try {
      ctx.globalAlpha = (forceInstant || firstSnap) ? 1.0 : 0.26;
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      firstSnap = false;
      if (canvas.style.backgroundImage) canvas.style.backgroundImage = '';
    } catch {}
  };

  const tick = (ts) => {
    if (!alive) return;
    if (!videoEl.paused && !videoEl.ended && document.visibilityState === 'visible') {
      if (ts - lastDraw >= 180) {
        lastDraw = ts;
        paintFrame(false);
      }
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = 0;
    }
  };

  const kick = () => {
    if (!alive) return;
    paintFrame(false);
    if (!rafId && !videoEl.paused && !videoEl.ended) rafId = requestAnimationFrame(tick);
  };
  const onSnap = () => paintFrame(true);

  videoEl.addEventListener('loadeddata', onSnap);
  videoEl.addEventListener('seeked', onSnap);
  videoEl.addEventListener('play', kick);
  videoEl.addEventListener('playing', kick);
  if (videoEl.readyState >= 2) kick();

  const stop = () => {
    alive = false;
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    videoEl.removeEventListener('loadeddata', onSnap);
    videoEl.removeEventListener('seeked', onSnap);
    videoEl.removeEventListener('play', kick);
    videoEl.removeEventListener('playing', kick);
  };
  _ambientSamplers.set(canvas, stop);
  return stop;
}
if ($('#audio')) attachStageAmbientSampler($('#audio'), 'local-ambient-canvas');

function mountYtPlayer(videoId, startSecs = 0) {
  if (String(videoId || '') !== ytSessionVideoId) {
    resetYtPlaySession(videoId);
  }
  ytPendingId = videoId;
  ytPendingStart = Math.floor(Math.max(0, startSecs || 0));
  try { if (ytPlayer && typeof ytPlayer.destroy === 'function') ytPlayer.destroy(); } catch {}
  ytPlayer = null;

  const slot = $('#yt-iframe-slot');
  if (!slot) return;
  slot.innerHTML = '';

  const vid = document.createElement('video');
  vid.id = 'yt-native-video';
  vid.playsInline = true;
  vid.setAttribute('playsinline', '');
  vid.setAttribute('webkit-playsinline', '');
  vid.autoplay = true;
  vid.controls = false;
  vid.disableRemotePlayback = false;
  applySavedVolumeToMedia(vid);
  vid.addEventListener('loadedmetadata', () => applySavedVolumeToMedia(vid));
  vid.addEventListener('play', () => applySavedVolumeToMedia(vid));
  slot.appendChild(vid);

  const stopAmbient = attachStageAmbientSampler(
    vid,
    'yt-ambient-canvas',
    `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`
  );
  let cleanupHls = null;
  const onPlayEvent = () => {
    disableNativeVideoCaptions(vid);
    const ytSc = $('#yt-scroll');
    if (curTab === 'yt-play' && (!ytUserAtBottom || (!ytAudioOnly && ytSc && ytSc.scrollTop > 4))) {
      scrollYtToBottom(true);
    }
    if (ytCurrentVideo && !ytSessionRunning) {
      ytSessionRunning = true;
      startBackendSession('yt', ytCurrentVideo.id, null);
    }
    renderDock();
  };
  const onPauseOrEnd = (ended) => {
    saveYtProgress(ended, false);
    ytSessionLastTickPos = -1;
    ytSessionLastTickMs = 0;
    if (ytSessionRunning) {
      ytSessionRunning = false;
      stopBackendSession(true);
    }
    renderDock();
  };

  vid.addEventListener('play', onPlayEvent);
  vid.addEventListener('playing', onPlayEvent);
  vid.addEventListener('pause', () => onPauseOrEnd(false));
  vid.addEventListener('ended', () => onPauseOrEnd(true));

  const adapter = {
    _isNative: true,
    _video: vid,
    getCurrentTime: () => (isFinite(vid.currentTime) ? vid.currentTime : 0),
    getDuration: () => (isFinite(vid.duration) ? vid.duration : 0),
    getPlayerState: () => {
      if (vid.ended) return 0;
      if (!vid.paused && !vid.ended && vid.readyState >= 2) return 1;
      if (!vid.paused && vid.readyState < 2) return 3;
      return 2;
    },
    playVideo: () => { vid.play().catch(() => {}); },
    pauseVideo: () => { try { vid.pause(); } catch {} },
    seekTo: (sec) => {
      try {
        const t = Math.max(0, Number(sec) || 0);
        if (isFinite(vid.duration) && vid.duration > 0) vid.currentTime = Math.min(vid.duration - 0.1, t);
        else vid.currentTime = t;
      } catch {}
    },
    setPlaybackRate: (r) => { try { vid.playbackRate = Number(r) || 1; } catch {} },
    isMuted: () => !!vid.muted,
    mute: () => { vid.muted = true; },
    unMute: () => { vid.muted = false; },
    setVolume: (v) => {
      const nv = Math.max(0, Math.min(100, Number(v) || 0)) / 100;
      vid.volume = nv;
      if (nv > 0) vid.muted = false;
    },
    loadVideoById: ({ videoId: nextId, startSeconds = 0 }) => {
      mountYtPlayer(nextId, startSeconds);
    },
    destroy: () => {
      if (stopAmbient) { try { stopAmbient(); } catch {} }
      if (cleanupHls) { cleanupHls(); cleanupHls = null; }
      try { vid.remove(); } catch {}
    }
  };
  ytPlayer = adapter;

  const m3u8Url = `/api/yt/hls/${encodeURIComponent(videoId)}/master.m3u8`;
  cleanupHls = attachYtHlsStream(vid, m3u8Url, {
    startSecs: ytPendingStart,
    isPreview: false,
    onFatal: () => {
      if (ytPendingId !== videoId) return;
      mountYtIframeFallback(videoId, ytPendingStart);
    }
  });
}

async function ensureYtFeed(force = false, catOverride = null) {
  const cat = catOverride || ytCat;
  if (cat === 'saved' || cat.startsWith('custom:')) return;
  let slot = ytCatFeeds.get(cat);
  if (slot && slot.loading) return;
  if (slot && slot.items.length && !force) return;
  if (!slot || force) {
    slot = { items: [], wave: 0, loading: true, hasMore: true };
    ytCatFeeds.set(cat, slot);
  } else {
    slot.loading = true;
  }
  renderYtGrid();
  try {
    const res = await api(`/api/yt/feed?cat=${encodeURIComponent(cat)}&wave=0${force ? '&refresh=1' : ''}`);
    slot.items = res.items || [];
    slot.wave = 0;
    slot.hasMore = res.has_more !== false;
    if (!slot.items.length) ytCatFeeds.delete(cat);
  } catch (e) {
    ytCatFeeds.delete(cat);
  }
  finally {
    slot.loading = false;
    if (ytCat === cat) renderYtGrid();
  }
}

async function loadMoreYt() {
  // 1. Channel browse pagination
  if (ytChannelView) {
    if (ytChannelView.loading || !ytChannelView.continuation) return;
    ytChannelView.loading = true;
    renderYtSentinel();
    try {
      const res = await api(`/api/yt/channel/${encodeURIComponent(ytChannelView.id)}?continuation=${encodeURIComponent(ytChannelView.continuation)}`);
      const seen = new Set(ytChannelView.items.map(x => x.id));
      for (const it of (res.items || [])) {
        if (!seen.has(it.id)) { seen.add(it.id); ytChannelView.items.push(it); }
      }
      ytChannelView.continuation = res.continuation || null;
    } catch (e) { ytChannelView.continuation = null; }
    finally { ytChannelView.loading = false; renderYtGrid(); }
    return;
  }
  // 2. Active search pagination
  if (ytSearchResults !== null) {
    if (ytSearchLoadingMore || !ytSearchCont) return;
    ytSearchLoadingMore = true;
    renderYtSentinel();
    try {
      const res = await api('/api/yt/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: ytSearchQuery, localized_query: ytSearchLocalized, continuation: ytSearchCont })
      });
      const seen = new Set(ytSearchResults.map(x => x.id));
      for (const it of (res.items || [])) {
        if (!seen.has(it.id)) { seen.add(it.id); ytSearchResults.push(it); }
      }
      ytSearchCont = res.continuation || null;
    } catch (e) { ytSearchCont = null; }
    finally { ytSearchLoadingMore = false; renderYtGrid(); }
    return;
  }
  // 3. Custom saved tab pagination
  if (ytCat.startsWith('custom:')) {
    const tid = ytCat.slice(7);
    const tab = (state.config?.yt_tabs || []).find(t => t.id === tid);
    const meta = ytCustomTabCache.get(tid);
    if (!tab || !meta || meta.loading || !meta.continuation) return;
    meta.loading = true;
    renderYtSentinel();
    try {
      const res = await api('/api/yt/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: tab.query, localized_query: meta.localizedQuery, continuation: meta.continuation })
      });
      const seen = new Set(meta.items.map(x => x.id));
      for (const it of (res.items || [])) {
        if (!seen.has(it.id)) { seen.add(it.id); meta.items.push(it); }
      }
      meta.continuation = res.continuation || null;
    } catch (e) { meta.continuation = null; }
    finally { meta.loading = false; renderYtGrid(); }
    return;
  }
  // 4. Built-in hybrid category infinite waves
  if (ytCat === 'saved') return;
  const slot = ytCatFeeds.get(ytCat);
  if (!slot || slot.loading || !slot.hasMore || slot.wave >= 12) return;
  slot.loading = true;
  renderYtSentinel();
  try {
    const nextWave = slot.wave + 1;
    const res = await api(`/api/yt/feed?cat=${encodeURIComponent(ytCat)}&wave=${nextWave}`);
    const seen = new Set(slot.items.map(x => x.id));
    let added = 0;
    for (const it of (res.items || [])) {
      if (!seen.has(it.id)) { seen.add(it.id); slot.items.push(it); added++; }
    }
    slot.wave = nextWave;
    slot.hasMore = added > 0 && nextWave < 12;
  } catch (e) { slot.hasMore = false; }
  finally { slot.loading = false; renderYtGrid(); }
}

let ytHomeData = null; // { hero_picks, creators, shelves, favorite_genres, ... }
let ytHomeLoading = false;
let ytHeroIdx = 0;
let ytHomeItemMap = new Map(); // videoId -> FeedVideo for quick lookup from Hero & Shelves
const ytWatchSignaledIds = new Set();

function maybeSendYtWatchSignal(video, pos, dur) {
  if (!video || !video.id || ytWatchSignaledIds.has(video.id)) return;
  const ratio = dur > 30 ? Math.min(1, pos / dur) : (pos >= 240 ? 0.5 : 0);
  if (ratio < 0.35 && pos < 240) return;
  ytWatchSignaledIds.add(video.id);
  api('/api/yt/taste/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'watch_signal',
      video_id: video.id,
      channel_id: video.channel_id || '',
      category: video.category || '',
      title: video.title || '',
      ratio,
    }),
  }).catch(() => {});
}

async function ensureYtHome(force = false) {
  if (ytHomeLoading) return;
  if (ytHomeData && !force) return;
  ytHomeLoading = true;
  if (ytCat === 'foryou' && !ytChannelView && ytSearchResults === null) renderYtGrid();
  try {
    const res = await api(`/api/yt/home${force ? '?refresh=1' : ''}`);
    ytHomeData = res || null;
    ytHeroIdx = 0;
    ytHomeItemMap.clear();
    for (const v of (res?.hero_picks || [])) ytHomeItemMap.set(v.id, v);
    for (const sh of (res?.shelves || [])) {
      for (const v of (sh.items || [])) ytHomeItemMap.set(v.id, v);
    }
    if (state.config && Array.isArray(res?.favorite_genres)) {
      state.config.yt_favorite_genres = res.favorite_genres;
    }
    if (state.config && res?.yt_oauth_pfp && !state.config.yt_oauth_pfp) {
      state.config.yt_oauth_pfp = res.yt_oauth_pfp;
      if (typeof syncProfileYtOAuthUi === 'function') syncProfileYtOAuthUi();
    }
  } catch (e) {
    // Fallback gracefully to classic foryou feed
    ytHomeData = null;
  } finally {
    ytHomeLoading = false;
    if (ytCat === 'foryou' && !ytChannelView && ytSearchResults === null) renderYtGrid();
  }
}

function purgeVideoFromClientFeeds(vid) {
  if (!vid) return;
  ytHomeItemMap.delete(vid);
  if (ytHomeData) {
    if (Array.isArray(ytHomeData.hero_picks)) {
      ytHomeData.hero_picks = ytHomeData.hero_picks.filter(v => v.id !== vid);
    }
    if (Array.isArray(ytHomeData.shelves)) {
      for (const sh of ytHomeData.shelves) {
        if (Array.isArray(sh.items)) sh.items = sh.items.filter(v => v.id !== vid);
      }
    }
  }
  for (const [, slot] of ytCatFeeds) {
    if (slot && Array.isArray(slot.items)) slot.items = slot.items.filter(v => v.id !== vid);
  }
  for (const [, meta] of ytCustomTabCache) {
    if (meta && Array.isArray(meta.items)) meta.items = meta.items.filter(v => v.id !== vid);
  }
  if (Array.isArray(ytSearchResults)) ytSearchResults = ytSearchResults.filter(v => v.id !== vid);
  if (ytSubsFeedCache && Array.isArray(ytSubsFeedCache.items)) {
    ytSubsFeedCache.items = ytSubsFeedCache.items.filter(v => v.id !== vid);
  }
  if (Array.isArray(ytRelatedItems)) ytRelatedItems = ytRelatedItems.filter(v => v.id !== vid);
}

async function sendYtTasteFeedback(payload, toastMsg = '') {
  try {
    const res = await api('/api/yt/taste/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (state.config) {
      if (Array.isArray(res.favorite_genres)) state.config.yt_favorite_genres = res.favorite_genres;
      if (Array.isArray(res.dismissed_ids)) state.config.yt_dismissed_ids = res.dismissed_ids;
    }
    if (payload.action === 'not_interested' && payload.video_id) {
      purgeVideoFromClientFeeds(payload.video_id);
      if (curTab === 'yt') renderYtGrid();
    } else if (payload.action === 'toggle_genre') {
      ytHomeData = null;
      ytCatFeeds.clear(); ytHomeData = null;
      if (curTab === 'yt') ensureYtHome(true);
    }
    if (toastMsg) toast(toastMsg);
  } catch (e) {
    toast(e.message || 'Could not update taste', true);
  }
}

async function openYtChannel(channelId, channelName = '', channelPfp = '') {
  if (!channelId) return;
  ytSearchResults = null;
  ytChannelView = {
    id: channelId, name: channelName || 'Channel', pfp: channelPfp || '',
    banner: '', meta: '',
    tagline: '', category: '', channel_tier: 'native', known_pct: 0,
    manual_cc_rate: 0, avg_wpm: 0, profiled: false, subTab: 'latest',
    items: [], continuation: null, loading: true
  };
  renderYtGrid();
  try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch {}
  try {
    const res = await api(`/api/yt/channel/${encodeURIComponent(channelId)}`);
    if (ytChannelView && ytChannelView.id === channelId) {
      ytChannelView.name = res.channel_name || ytChannelView.name;
      ytChannelView.pfp = res.channel_pfp || ytChannelView.pfp;
      ytChannelView.banner = res.channel_banner || '';
      ytChannelView.meta = res.channel_meta || '';
      ytChannelView.tagline = res.tagline || '';
      ytChannelView.category = res.category || '';
      ytChannelView.channel_tier = res.channel_tier || 'native';
      ytChannelView.known_pct = Number(res.known_pct || 0);
      ytChannelView.manual_cc_rate = Number(res.manual_cc_rate || 0);
      ytChannelView.avg_wpm = Number(res.avg_wpm || 0);
      ytChannelView.profiled = !!res.profiled;
      ytChannelView.items = res.items || [];
      ytChannelView.continuation = res.continuation || null;
    }
  } catch (e) { toast('Could not load channel', true); }
  finally {
    if (ytChannelView && ytChannelView.id === channelId) {
      ytChannelView.loading = false;
      renderYtGrid();
    }
  }
}

function ytProgBarHtml(vid) {
  const pr = getProgress('yt', vid);
  if (!pr || pr.position_secs < 3 || !pr.duration_secs) return '';
  const pct = Math.min(100, (pr.position_secs / pr.duration_secs) * 100);
  return `<div class="yt-prog-track"><div class="yt-prog-fill" style="width:${pct.toFixed(1)}%"></div></div>`;
}

const YT_BUILTIN_TABS = [
  { id: 'foryou', label: 'For You' },
  { id: 'essays', label: 'Essays' },
  { id: 'vlog', label: 'Vlog' },
  { id: 'talk', label: 'Talk & Comedy' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'tech', label: 'Tech & Craft' },
  { id: 'news', label: 'Docs & News' },
  { id: 'learner', label: 'Learner Shelf' },
  { id: 'subs', label: 'Subscriptions' },
  { id: 'watchlater', label: 'Watch Later' },
  { id: 'all', label: 'All Native' },
  { id: 'saved', label: 'Saved' }
];

let ytSubsFeedCache = null; // { items: [], loading: boolean }
function getYtWatchLater() { return state.config?.yt_watch_later || []; }
function getYtSubscriptions() { return state.config?.yt_subscriptions || []; }
function isYtWatchLater(vid) { return getYtWatchLater().some(x => x.id === vid); }
function isYtSubscribed(chId) { return !!chId && getYtSubscriptions().some(x => x.channel_id === chId); }

async function toggleYtWatchLater(item) {
  if (!item || !item.id) return;
  try {
    const res = await api('/api/yt/watch-later/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: item.id,
        title: item.title || '',
        channel: item.channel || '',
        channel_id: item.channel_id || '',
        channel_pfp: item.channel_pfp || '',
        duration: item.duration || '',
        duration_secs: item.duration_secs || 0,
      }),
    });
    if (state.config) state.config.yt_watch_later = res.watch_later || [];
    syncYtPlayerActionBtns();
    if (curTab === 'yt') {
    if (typeof syncProfileYtOAuthUi === 'function') syncProfileYtOAuthUi();
    renderYtGrid();
  }
    toast(res.saved ? 'Saved to Watch Later' : 'Removed from Watch Later');
  } catch (e) { toast(e.message || 'Watch Later failed', true); }
}

async function toggleYtSubscription(ch) {
  if (!ch || !ch.channel_id) { toast('Channel ID not available for this video', true); return; }
  try {
    const res = await api('/api/yt/subscriptions/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel_id: ch.channel_id,
        name: ch.name || 'Channel',
        pfp: ch.pfp || '',
      }),
    });
    if (state.config) state.config.yt_subscriptions = res.subscriptions || [];
    ytSubsFeedCache = null; // Refresh aggregated feed next view
    syncYtPlayerActionBtns();
    if (curTab === 'yt') {
    if (typeof syncProfileYtOAuthUi === 'function') syncProfileYtOAuthUi();
    renderYtGrid();
  }
    toast(res.subscribed ? `Subscribed to ${ch.name || 'channel'}` : `Unsubscribed from ${ch.name || 'channel'}`);
  } catch (e) { toast(e.message || 'Subscription failed', true); }
}

function getYtBlockedChannels() { return state.config?.yt_blocked_channels || []; }
function isYtChannelBlocked(chId, chName) {
  const list = getYtBlockedChannels();
  if (!list.length) return false;
  const cn = (chName || '').trim().toLowerCase();
  return list.some(b =>
    (chId && b.channel_id && b.channel_id === chId) ||
    (cn && b.name && b.name.trim().toLowerCase() === cn)
  );
}
function purgeChannelFromClientFeeds(chId, chName) {
  const cn = (chName || '').trim().toLowerCase();
  const isMatch = v =>
    (chId && v.channel_id && v.channel_id === chId) ||
    (cn && v.channel && v.channel.trim().toLowerCase() === cn);
  if (ytHomeData) {
    if (Array.isArray(ytHomeData.hero_picks)) ytHomeData.hero_picks = ytHomeData.hero_picks.filter(v => !isMatch(v));
    if (Array.isArray(ytHomeData.creators)) {
      ytHomeData.creators = ytHomeData.creators.filter(c => !(chId && c.channel_id === chId) && !(cn && (c.name || '').trim().toLowerCase() === cn));
    }
    if (Array.isArray(ytHomeData.shelves)) {
      for (const sh of ytHomeData.shelves) {
        if (Array.isArray(sh.items)) sh.items = sh.items.filter(v => !isMatch(v));
      }
    }
  }
  for (const [, slot] of ytCatFeeds) {
    if (slot && Array.isArray(slot.items)) slot.items = slot.items.filter(v => !isMatch(v));
  }
  for (const [, meta] of ytCustomTabCache) {
    if (meta && Array.isArray(meta.items)) meta.items = meta.items.filter(v => !isMatch(v));
  }
  if (Array.isArray(ytSearchResults)) ytSearchResults = ytSearchResults.filter(v => !isMatch(v));
  if (ytSubsFeedCache && Array.isArray(ytSubsFeedCache.items)) {
    ytSubsFeedCache.items = ytSubsFeedCache.items.filter(v => !isMatch(v));
  }
  if (Array.isArray(ytRelatedItems)) ytRelatedItems = ytRelatedItems.filter(v => !isMatch(v));
}

async function blockYtChannel(ch, unblock = false) {
  const chId = (ch?.channel_id || '').trim();
  const chName = (ch?.name || ch?.channel || '').trim();
  if (!chId && !chName) return;
  try {
    const res = await api('/api/yt/block-channel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel_id: chId, name: chName, unblock: !!unblock }),
    });
    if (state.config) {
      state.config.yt_blocked_channels = res.blocked_channels || [];
      if (res.subscriptions) state.config.yt_subscriptions = res.subscriptions;
    }
    if (!unblock) {
      purgeChannelFromClientFeeds(chId, chName);
      if (ytChannelView && ((chId && ytChannelView.id === chId) || (chName && ytChannelView.name === chName))) {
        ytChannelView = null;
      }
      if (curTab === 'yt') renderYtGrid();
      if (typeof renderYtUpNext === 'function' && curTab === 'yt-play') renderYtUpNext();
      toast(`Won't recommend "${chName || 'channel'}"`);
    } else {
      ytCatFeeds.clear(); ytHomeData = null;
      if (curTab === 'yt') renderYtGrid();
      toast(`Restored "${chName || 'channel'}"`);
    }
  } catch (e) { toast(e.message || 'Could not update channel filter', true); }
}

async function loadYtSubsFeed(force = false) {
  const subs = getYtSubscriptions();
  if (!subs.length) {
    ytSubsFeedCache = { items: [], loading: false };
    if (ytCat === 'subs') renderYtGrid();
    return;
  }
  if (!force && ytSubsFeedCache && !ytSubsFeedCache.loading) return;
  ytSubsFeedCache = { items: ytSubsFeedCache?.items || [], loading: true };
  if (ytCat === 'subs') renderYtGrid();
  try {
    const res = await api('/api/yt/subscriptions/feed');
    ytSubsFeedCache = { items: res.items || [], loading: false };
  } catch (e) {
    ytSubsFeedCache = { items: [], loading: false };
  }
  if (ytCat === 'subs') renderYtGrid();
}

function syncYtPlayerActionBtns() {
  const wlBtn = $('#yt-play-wl');
  if (wlBtn && ytCurrentVideo) {
    const saved = isYtWatchLater(ytCurrentVideo.id);
    wlBtn.classList.toggle('on', saved);
    wlBtn.title = saved ? 'In Watch Later (click to remove)' : 'Save to Watch Later';
    const svg = wlBtn.querySelector('svg path');
    if (svg) svg.setAttribute('fill', saved ? 'currentColor' : 'none');
  }
  const subBtn = $('#yt-stage-sub-btn');
  const chPill = $('#yt-stage-ch-pill');
  if (subBtn) {
    if (ytCurrentVideo && ytCurrentVideo.channel_id) {
      const subbed = isYtSubscribed(ytCurrentVideo.channel_id);
      subBtn.hidden = false;
      subBtn.classList.toggle('on', subbed);
      subBtn.setAttribute('aria-pressed', subbed ? 'true' : 'false');
      subBtn.setAttribute('aria-label', subbed ? 'Subscribed (click to unsubscribe)' : 'Subscribe');
      subBtn.title = subbed ? 'Subscribed (click to unsubscribe)' : 'Subscribe';
      if (chPill) chPill.classList.toggle('subbed', subbed);
    } else {
      subBtn.hidden = true;
      subBtn.classList.remove('on');
      if (chPill) chPill.classList.remove('subbed');
    }
  }
}

function sortYtItems(items) {
  const arr = (items || []).slice();
  if (ytSortMode === 'comp') {
    arr.sort((a, b) => (b.known_pct || 0) - (a.known_pct || 0) || (b.score || 0) - (a.score || 0));
  } else if (ytSortMode === 'views') {
    arr.sort((a, b) => (b.view_count || 0) - (a.view_count || 0) || (b.score || 0) - (a.score || 0));
  } else if (ytSortMode === 'short') {
    arr.sort((a, b) => {
      const da = a.duration_secs || 999999, db = b.duration_secs || 999999;
      return da - db || (b.score || 0) - (a.score || 0);
    });
  } else if (ytSortMode === 'long') {
    arr.sort((a, b) => (b.duration_secs || 0) - (a.duration_secs || 0) || (b.score || 0) - (a.score || 0));
  } else if (ytSortMode === 'newest') {
    arr.sort((a, b) => (b.published || '').localeCompare(a.published || ''));
  }
  return arr;
}

function renderYtPills() {
  const pillsEl = $('#yt-pills');
  if (pillsEl) { pillsEl.hidden = true; pillsEl.innerHTML = ''; }
}

function fmtYtPublished(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (!s) return '';
  // Convert raw ISO-8601 timestamps (e.g. "2026-12-03T08:18:29+00:00") into clean relative time
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const ms = Date.parse(s);
    if (isFinite(ms)) {
      const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
      if (diffSec < 3600) return `${Math.max(1, Math.floor(diffSec / 60))}分前`;
      if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}時間前`;
      const days = Math.floor(diffSec / 86400);
      if (days < 7) return `${days}日前`;
      if (days < 30) return `${Math.floor(days / 7)}週間前`;
      if (days < 365) return `${Math.floor(days / 30)}か月前`;
      return `${Math.floor(days / 365)}年前`;
    }
  }
  return s;
}

async function loadYtCustomTab(tabId) {
  const tab = (state.config?.yt_tabs || []).find(t => t.id === tabId);
  if (!tab) return;
  if (ytCustomTabCache.has(tabId)) { renderYtGrid(); return; }
  ytCustomTabCache.set(tabId, { items: [], continuation: null, localizedQuery: '', loading: true });
  if (ytCat === 'custom:' + tabId) {
    $('#yt-grid').innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">Loading ${esc(tab.label)}…</div>`;
  }
  try {
    const res = await api('/api/yt/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: tab.query })
    });
    const items = res.items || [];
    if (!items.length) {
      ytCustomTabCache.delete(tabId);
    } else {
      ytCustomTabCache.set(tabId, {
        items,
        continuation: res.continuation || null,
        localizedQuery: res.localized_query || tab.query,
        loading: false
      });
    }
  } catch (e) {
    ytCustomTabCache.delete(tabId);
  }
  if (ytCat === 'custom:' + tabId) renderYtGrid();
}

function ytCardHtml(v, dataAttr, savedIds) {
  let compPct = (v && typeof v.known_pct === 'number' && v.known_pct > 0) ? v.known_pct : null;
  if (compPct === null && v && v.tier) {
    const t = String(v.tier).toUpperCase();
    compPct = t === 'T1' ? 72 : (t === 'T2' ? 48 : (t === 'T3' ? 24 : null));
  }
  const compHtml = compPct !== null
    ? `<div class="yt-card-comp">${renderBrainMeterForPct(compPct, { size: 'xs', showPct: false, showLabel: true })}</div>`
    : '';
  const dur = v.duration ? `<span class="yt-dur">${esc(v.duration)}</span>` : '';
  const chInit = esc(((v.channel || 'Y').trim()[0] || 'Y').toUpperCase());
  const avInner = v.channel_pfp
    ? `<img src="${esc(v.channel_pfp)}" alt="${esc(v.channel || '')}" loading="lazy" onerror="this.remove()">`
    : chInit;
  const avAttrs = v.channel_id
    ? `data-yt-ch-id="${esc(v.channel_id)}" data-yt-ch-name="${esc(v.channel || '')}" data-yt-ch-pfp="${esc(v.channel_pfp || '')}" title="Open ${esc(v.channel || 'channel')} Spotlight"`
    : (v.channel ? `data-yt-ch-search="${esc(v.channel)}" title="Search ${esc(v.channel)}"` : '');
  const metaParts = [v.views, fmtYtPublished(v.published)].filter(Boolean).join(' · ');
  const wlSaved = isYtWatchLater(v.id);
  const ccPill = v.manual_cc
    ? `<span class="yt-cc-pill manual" title="Manual Japanese subtitles">手動 CC</span>`
    : (v.has_cc ? `<span class="yt-cc-pill" title="Japanese captions available">CC</span>` : '');
  const reasonPill = v.taste_reason && v.taste_reason !== 'Manual JP CC'
    ? `<span class="yt-reason-pill">${esc(v.taste_reason)}</span>`
    : '';
  const hoverPills = (ccPill || reasonPill)
    ? `<div class="yt-card-hover-pills">${ccPill}${reasonPill}</div>`
    : '';
  const muteBtn = `<button type="button" class="yt-card-orb" data-yt-prev-mute="1" title="Toggle preview audio" aria-label="Toggle preview audio"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg></button>`;
  const moreBtn = `<button type="button" class="yt-card-orb" data-yt-more-id="${esc(v.id)}" data-yt-more-chid="${esc(v.channel_id || '')}" data-yt-more-cat="${esc(v.category || '')}" data-yt-more-title="${esc(v.title || '')}" title="More like this">✦</button>`;
  const wlBtn = `<button type="button" class="yt-card-orb${wlSaved ? ' on' : ''}" data-yt-wl-id="${esc(v.id)}" data-yt-wl-title="${esc(v.title || '')}" data-yt-wl-ch="${esc(v.channel || '')}" data-yt-wl-chid="${esc(v.channel_id || '')}" data-yt-wl-pfp="${esc(v.channel_pfp || '')}" data-yt-wl-dur="${esc(v.duration || '')}" data-yt-wl-durs="${v.duration_secs || 0}" title="${wlSaved ? 'Remove from Watch Later' : 'Save to Watch Later'}"><svg width="12" height="12" viewBox="0 0 24 24" fill="${wlSaved ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg></button>`;
  const shareBtn = `<button type="button" class="yt-card-orb" data-yt-dm-id="${esc(v.id)}" data-yt-dm-title="${esc(v.title || '')}" data-yt-dm-ch="${esc(v.channel || '')}" title="Share to DM"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></button>`;
  const dismissBtn = `<button type="button" class="yt-card-orb danger" data-yt-dis-id="${esc(v.id)}" data-yt-dis-chid="${esc(v.channel_id || '')}" title="Not interested">×</button>`;
  return `
    <div class="yt-card" ${dataAttr}="${esc(v.id)}" data-yt-preview-vid="${esc(v.id)}">
      <div class="yt-card-thumb">
        <img src="https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg" alt="${esc(v.title)}" loading="lazy">
        <div class="yt-card-acts">${muteBtn}${wlBtn}${moreBtn}${shareBtn}${dismissBtn}</div>
        ${hoverPills}
        ${dur}
        ${ytProgBarHtml(v.id)}
      </div>
      <div class="yt-card-below">
        <button type="button" class="yt-card-av-btn" ${avAttrs}>${avInner}</button>
        <div class="yt-card-info">
          <div class="yt-card-title">${esc(v.title)}</div>
          <div class="yt-card-sub-row">
            <div class="yt-card-ch-col">
              ${v.channel ? `<button type="button" class="yt-card-ch-link" ${avAttrs}>${esc(v.channel)}</button>` : ''}
              ${metaParts ? `<div class="yt-card-meta">${esc(metaParts)}</div>` : ''}
            </div>
            ${compHtml}
          </div>
        </div>
      </div>
    </div>`;
}

// Live Zero-Chrome Native HLS Hover Preview Engine (ZERO YouTube logo, ZERO title bar, ZERO CC!)
let ytPrevTimer = 0;
let ytPrevCard = null;
let ytPrevVideo = null;
let ytPrevCleanup = null;
let ytPrevMuted = true;

function stopYtCardPreview() {
  if (ytPrevTimer) { clearTimeout(ytPrevTimer); ytPrevTimer = 0; }
  if (ytPrevCleanup) { try { ytPrevCleanup(); } catch {} ytPrevCleanup = null; }
  if (ytPrevVideo) { try { ytPrevVideo.remove(); } catch {} ytPrevVideo = null; }
  if (ytPrevCard) { ytPrevCard.classList.remove('is-previewing'); ytPrevCard = null; }
  ytPrevMuted = true;
}

function scheduleYtCardPreview(card) {
  if (!card || card === ytPrevCard) return;
  stopYtCardPreview();
  const vid = card.dataset.ytPreviewVid;
  if (!vid) return;
  ytPrevCard = card;
  ytPrevTimer = setTimeout(() => {
    ytPrevTimer = 0;
    if (!ytPrevCard || ytPrevCard !== card || !card.isConnected || curTab !== 'yt') return;
    const thumb = card.querySelector('.yt-card-thumb');
    if (!thumb) return;
    const vEl = document.createElement('video');
    vEl.className = 'yt-preview-video';
    vEl.muted = true;
    vEl.defaultMuted = true;
    vEl.playsInline = true;
    vEl.setAttribute('playsinline', '');
    vEl.setAttribute('webkit-playsinline', '');
    vEl.autoplay = true;
    vEl.loop = true;
    vEl.controls = false;
    vEl.addEventListener('playing', () => {
      if (vEl === ytPrevVideo) vEl.classList.add('ready');
    }, { once: true });
    thumb.appendChild(vEl);
    ytPrevVideo = vEl;
    card.classList.add('is-previewing');
    const previewUrl = `/api/yt/hls/${encodeURIComponent(vid)}/master.m3u8?preview=1`;
    ytPrevCleanup = attachYtHlsStream(vEl, previewUrl, {
      isPreview: true,
      onFatal: () => {
        if (vEl === ytPrevVideo) stopYtCardPreview();
      }
    });
  }, 360);
}

function toggleYtPreviewMute(btn) {
  if (!ytPrevVideo) return;
  ytPrevMuted = !ytPrevMuted;
  try {
    ytPrevVideo.muted = ytPrevMuted;
    if (!ytPrevMuted) {
      ytPrevVideo.volume = 0.85;
      ytPrevVideo.play().catch(() => {});
    }
  } catch {}
  if (btn) {
    btn.classList.toggle('on', !ytPrevMuted);
    btn.innerHTML = ytPrevMuted
      ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`
      : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  }
}

function getYtContinueWatchingItems() {
  const prog = state.progress || {};
  const knownById = new Map();
  for (const v of (state.youtube || [])) knownById.set(v.id, v);
  for (const [id, v] of ytHomeItemMap.entries()) {
    if (!knownById.has(id)) knownById.set(id, v);
  }
  const out = [];
  for (const [k, p] of Object.entries(prog)) {
    if (!k.startsWith('yt::') || !p || p.position_secs < 15) continue;
    const vid = k.slice(4);
    if (p.duration_secs > 0 && (p.position_secs / p.duration_secs) >= 0.92) continue;
    const meta = knownById.get(vid);
    if (!meta) continue;
    out.push({
      id: vid,
      title: meta.title || vid,
      channel: meta.channel || '',
      channel_id: meta.channel_id || '',
      channel_pfp: meta.channel_pfp || '',
      duration: meta.duration || (p.duration_secs ? fmtClock(p.duration_secs) : ''),
      duration_secs: Math.round(p.duration_secs || meta.duration_secs || 0),
      known_pct: meta.known_pct || 0,
      has_cc: !!(meta.has_cc || meta.has_subs),
      manual_cc: !!meta.manual_cc,
      last_played_at: p.last_played_at || '',
    });
  }
  out.sort((a, b) => (b.last_played_at || '').localeCompare(a.last_played_at || ''));
  return out.slice(0, 10);
}

function renderYtHome(savedIds) {
  const stage = $('#yt-home-stage');
  const vYt = $('#v-yt');
  if (!stage) return;
  if (!ytHomeData) {
    if (vYt) vYt.classList.remove('has-hero');
    if (!ytHomeLoading) ensureYtHome(false);
    stage.innerHTML = `<div class="sub-empty-box">Curating your Native Japanese ImmersionTube…</div>`;
    return;
  }
  const picks = ytHomeData.hero_picks || [];
  if (vYt) vYt.classList.toggle('has-hero', picks.length > 0);
  let heroHtml = '';
  if (picks.length) {
    if (ytHeroIdx >= picks.length) ytHeroIdx = 0;
    const slidesHtml = picks.map((h, idx) => {
      const hWl = isYtWatchLater(h.id);
      const hPct = (typeof h.known_pct === 'number' && h.known_pct > 0) ? h.known_pct : null;
      const hBrain = hPct !== null ? renderBrainMeterForPct(hPct, { size: 'lg', pill: true, showPct: true, showLabel: true }) : '';
      const hPfp = h.channel_pfp ? `<img src="${esc(h.channel_pfp)}" alt="" onerror="this.remove()">` : '';
      const hMeta = [h.duration, h.views, fmtYtPublished(h.published)].filter(Boolean).join(' · ');
      return `
        <div class="hero-slide${idx === ytHeroIdx ? ' active' : ''}" data-yt-hero-slide="${idx}">
          <div class="hero-bg">
            <img src="https://i.ytimg.com/vi/${encodeURIComponent(h.id)}/maxresdefault.jpg" alt="${esc(h.title)}" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='https://i.ytimg.com/vi/${encodeURIComponent(h.id)}/hqdefault.jpg'}">
          </div>
          <div class="hero-content">
            <h1 class="hero-title-fb">${esc(h.title)}</h1>
            <div class="hero-meta">
              ${hBrain}
              <button type="button" class="hero-ch-chip${isYtSubscribed(h.channel_id) ? ' subbed' : ''}" data-yt-ch-id="${esc(h.channel_id || '')}" data-yt-ch-name="${esc(h.channel || '')}" data-yt-ch-pfp="${esc(h.channel_pfp || '')}">
                ${hPfp}<span>${esc(h.channel || 'Creator')}</span>
              </button>
              ${hMeta ? `<span>${esc(hMeta)}</span>` : ''}
            </div>
            <div class="hero-acts">
              <button type="button" class="hero-play-btn" data-yt-home-open="${esc(h.id)}">
                ${IC_PLAY}<span>Watch Now</span>
              </button>
              <button type="button" class="hero-info-btn" data-yt-wl-id="${esc(h.id)}" data-yt-wl-title="${esc(h.title || '')}" data-yt-wl-ch="${esc(h.channel || '')}" data-yt-wl-chid="${esc(h.channel_id || '')}" data-yt-wl-pfp="${esc(h.channel_pfp || '')}" data-yt-wl-dur="${esc(h.duration || '')}" data-yt-wl-durs="${h.duration_secs || 0}" title="${hWl ? 'Saved in Watch Later' : 'Save to Watch Later'}">
                <svg width="17" height="17" viewBox="0 0 24 24" fill="${hWl ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
              </button>
              <button type="button" class="hero-info-btn" data-yt-more-id="${esc(h.id)}" data-yt-more-chid="${esc(h.channel_id || '')}" data-yt-more-cat="${esc(h.category || '')}" data-yt-more-title="${esc(h.title || '')}" title="More like this (boosts Taste)">✦</button>
            </div>
          </div>
        </div>`;
    }).join('');
    const dotsHtml = picks.length > 1
      ? `<div class="hero-dots">${picks.map((_, idx) => `<button type="button" class="hero-dot${idx === ytHeroIdx ? ' on' : ''}" data-yt-hero-dot="${idx}" aria-label="Slide ${idx + 1}"></button>`).join('')}</div>
         <button type="button" class="hero-nav left" data-yt-hero-step="-1" aria-label="Previous"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
         <button type="button" class="hero-nav right" data-yt-hero-step="1" aria-label="Next"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>`
      : '';
    heroHtml = `<div class="hero-carousel" id="yt-hero">${slidesHtml}${dotsHtml}</div>`;
  }

  // Featured Creators Rail — Diverse & Orthogonal to Subscriptions + Anime Edge-Fade Scroll Chevrons!
  const creators = ytHomeData.creators || [];
  let creatorsHtml = '';
  if (creators.length) {
    creatorsHtml = `
      <div class="yt-creators-sec">
        <div class="yt-sec-hd">
          <div class="yt-sec-hd-l">
            <div class="yt-sec-title">Featured Creators</div>
          </div>
        </div>
        <div class="shelf-carousel">
          <button type="button" class="shelf-edge left" data-shelf-dir="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
          <div class="yt-creators-rail">
            ${creators.map(c => {
              const init = esc(((c.name || 'C').trim()[0] || 'C').toUpperCase());
              const av = c.pfp ? `<img src="${esc(c.pfp)}" alt="${esc(c.name)}" loading="lazy" onerror="this.remove()">` : `<span class="yt-cr-av-init">${init}</span>`;
              return `
                <button type="button" class="yt-creator-orb" data-yt-ch-id="${esc(c.channel_id)}" data-yt-ch-name="${esc(c.name)}" data-yt-ch-pfp="${esc(c.pfp || '')}" title="${esc(c.tagline || c.name)}">
                  <div class="yt-cr-av-ring${c.subscribed ? ' subbed' : ''}">
                    ${av}
                    ${c.subscribed ? `<span class="yt-cr-sub-dot">✓</span>` : ''}
                  </div>
                  <span class="yt-cr-name">${esc(c.name)}</span>
                </button>`;
            }).join('')}
          </div>
          <button type="button" class="shelf-edge right" data-shelf-dir="1" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
        </div>
      </div>`;
  }

  // Continue Watching + Native Editorial Shelves
  const contItems = getYtContinueWatchingItems();
  const favGenres = state.config?.yt_favorite_genres || ytHomeData.favorite_genres || [];
  const allShelves = [];
  if (contItems.length) {
    allShelves.push({ id: 'continue', title: 'Continue Watching', cat: 'saved', items: contItems });
  }
  for (const sh of (ytHomeData.shelves || [])) {
    if (sh.is_learner || sh.id === 'learner') continue;
    if (sh.items && sh.items.length) allShelves.push(sh);
  }

  const pinnableGenres = new Set(['essays', 'vlog', 'talk', 'gaming', 'tech', 'news']);
  const shelvesHtml = allShelves.map(sh => {
    const isPinned = favGenres.includes(sh.id);
    const pinBtn = pinnableGenres.has(sh.id)
      ? `<button type="button" class="yt-sec-seeall${isPinned ? ' pinned' : ''}" data-yt-pin-genre="${esc(sh.id)}" title="${isPinned ? 'Unpin favorite genre' : 'Boost & pin this genre in Taste'}">${isPinned ? '★ Pinned' : '☆ Pin'}</button>`
      : '';
    const seeAllBtn = sh.cat && sh.cat !== 'foryou'
      ? `<button type="button" class="yt-sec-seeall" data-yt-seeall="${esc(sh.cat)}">See All →</button>`
      : '';
    return `
      <div class="yt-shelf">
        <div class="yt-sec-hd">
          <div class="yt-sec-hd-l">
            <div class="yt-sec-title">${esc(sh.title)}</div>
          </div>
          <div class="yt-sec-acts">${pinBtn}${seeAllBtn}</div>
        </div>
        <div class="shelf-carousel">
          <button type="button" class="shelf-edge left" data-shelf-dir="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
          <div class="yt-shelf-rail">
            ${sh.items.map(v => ytCardHtml(v, 'data-yt-home-open', savedIds)).join('')}
          </div>
          <button type="button" class="shelf-edge right" data-shelf-dir="1" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
        </div>
      </div>`;
  }).join('');

  stage.innerHTML = heroHtml + creatorsHtml + shelvesHtml;
  initShelfCarousels(stage);
}

function renderYtSentinel() {
  const el = $('#yt-sentinel');
  if (!el) return;
  let loading = false;
  let hasMore = false;
  if (ytChannelView) {
    loading = ytChannelView.loading;
    hasMore = !!ytChannelView.continuation;
  } else if (ytSearchResults !== null) {
    loading = ytSearchLoadingMore;
    hasMore = !!ytSearchCont;
  } else if (ytCat === 'foryou') {
    loading = ytHomeLoading;
    hasMore = false;
  } else if (ytCat.startsWith('custom:')) {
    const meta = ytCustomTabCache.get(ytCat.slice(7));
    loading = !!(meta && meta.loading);
    hasMore = !!(meta && meta.continuation);
  } else if (ytCat !== 'saved' && ytCat !== 'watchlater' && ytCat !== 'subs') {
    const slot = ytCatFeeds.get(ytCat);
    loading = !!(slot && slot.loading);
    hasMore = !!(slot && slot.hasMore && slot.items.length > 0 && slot.wave < 12);
  }
  if (loading) {
    el.innerHTML = `<span style="font-size:12px;color:var(--faint)">Loading more Japanese videos…</span>`;
  } else if (hasMore) {
    el.innerHTML = `<button class="yt-more-btn" id="yt-load-more">Load more</button>`;
    $('#yt-load-more').onclick = () => loadMoreYt();
  } else {
    el.innerHTML = '';
  }
}

function renderYtGrid() {
  stopYtCardPreview();
  renderYtPills();
  const savedIds = new Set((state.youtube || []).map(v => v.id));
  const vYt = $('#v-yt');
  const homeStage = $('#yt-home-stage');
  const gridEl = $('#yt-grid');

  // Full-bleed Borderless Channel Banner Hero View
  const chHead = $('#yt-ch-head');
  const chTopBack = $('#yt-ch-top-back');
  const saveOrb = $('#yt-save-tab-ok');
  if (ytChannelView) {
    if (vYt) {
      vYt.classList.add('has-hero', 'in-channel', 'has-top-back');
    }
    if (chTopBack) {
      chTopBack.hidden = false;
      chTopBack.title = 'Back to ImmersionTube';
      chTopBack.onclick = () => { ytChannelView = null; renderYtGrid(); };
    }
    if (saveOrb) saveOrb.hidden = true;
    if (homeStage) { homeStage.hidden = true; homeStage.innerHTML = ''; }
    if (gridEl) gridEl.hidden = false;
    chHead.hidden = false;
    const init = esc(((ytChannelView.name || 'C').trim()[0] || 'C').toUpperCase());
    const subbed = isYtSubscribed(ytChannelView.id);
    const pfp = ytChannelView.pfp
      ? `<img class="yt-ch-spot-av${subbed ? ' subbed' : ''}" src="${esc(ytChannelView.pfp)}" alt="" onerror="this.remove()">`
      : `<div class="yt-ch-spot-av${subbed ? ' subbed' : ''}">${init}</div>`;
    const tierBadge = ytChannelView.channel_tier === 'learner'
      ? `<span class="yt-cc-pill manual">Learner Shelf</span>`
      : `<span class="yt-ch-stat-pill">Native Creator</span>`;
    const compPill = ytChannelView.known_pct > 0
      ? renderBrainMeterForPct(ytChannelView.known_pct, { size: 'md', showPct: true, showLabel: true })
      : '';
    const ccRatePill = ytChannelView.manual_cc_rate > 0
      ? `<span class="yt-ch-stat-pill">CC ${Math.round(ytChannelView.manual_cc_rate * 100)}%</span>`
      : '';
    const wpmPill = ytChannelView.avg_wpm > 0
      ? `<span class="yt-ch-stat-pill">${ytChannelView.avg_wpm} WPM</span>`
      : '';
    const firstVidId = ytChannelView.items?.[0]?.id || '';
    const bannerSrc = ytChannelView.banner
      || (firstVidId ? `https://i.ytimg.com/vi/${esc(firstVidId)}/maxresdefault.jpg` : '');
    const bannerFallback = firstVidId ? `https://i.ytimg.com/vi/${esc(firstVidId)}/hqdefault.jpg` : '';
    const bannerImg = bannerSrc
      ? `<img class="yt-ch-hero-img${ytChannelView.banner ? ' is-banner' : ' is-fallback'}" src="${esc(bannerSrc)}" alt="" onerror="if(!this.dataset.fb&&'${bannerFallback}'){this.dataset.fb='1';this.src='${bannerFallback}';}else{this.remove();}">`
      : '';
    const subTab = ytChannelView.subTab || 'latest';
    chHead.innerHTML = `
      <div class="yt-ch-hero" id="yt-ch-hero">
        <div class="yt-ch-hero-bg">${bannerImg}</div>
        <div class="yt-ch-hero-content">
          <div class="yt-ch-hero-row">
            ${pfp}
            <div class="yt-ch-spot-info">
              <div class="yt-ch-spot-name"><span>${esc(ytChannelView.name)}</span>${tierBadge}</div>
              ${ytChannelView.meta ? `<div class="yt-ch-spot-meta">${esc(ytChannelView.meta)}</div>` : ''}
              ${ytChannelView.tagline ? `<div class="yt-ch-spot-tag">${esc(ytChannelView.tagline)}</div>` : ''}
              <div class="yt-ch-spot-stats">${compPill}${ccRatePill}${wpmPill}</div>
            </div>
            <div class="yt-ch-hero-acts">
              <button type="button" class="yt-ch-orb-btn sub${subbed ? ' on' : ''}" id="yt-ch-sub-btn" title="${subbed ? 'Subscribed — click to unsubscribe' : 'Subscribe'}" aria-label="${subbed ? 'Unsubscribe' : 'Subscribe'}">
                <svg class="ic-plus" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                <svg class="ic-chk" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>
              </button>
              <button type="button" class="yt-ch-orb-btn hide" id="yt-ch-blk-btn" title="Don't recommend this channel" aria-label="Don't recommend this channel">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
          </div>
          <div class="yt-ch-spot-tabs">
            <button type="button" class="yt-ch-tab-pill${subTab === 'latest' ? ' on' : ''}" data-yt-ch-subtab="latest">Latest</button>
            <button type="button" class="yt-ch-tab-pill${subTab === 'popular' ? ' on' : ''}" data-yt-ch-subtab="popular">Popular</button>
            <button type="button" class="yt-ch-tab-pill${subTab === 'sweet' ? ' on' : ''}" data-yt-ch-subtab="sweet">Best For Your Level</button>
          </div>
        </div>
      </div>`;
    $('#yt-ch-blk-btn').onclick = () => blockYtChannel({ channel_id: ytChannelView.id, name: ytChannelView.name });
    $('#yt-ch-sub-btn').onclick = () => toggleYtSubscription({
      channel_id: ytChannelView.id,
      name: ytChannelView.name,
      pfp: ytChannelView.pfp,
    });
    chHead.querySelectorAll('[data-yt-ch-subtab]').forEach(btn => {
      btn.onclick = () => { ytChannelView.subTab = btn.dataset.ytChSubtab; renderYtGrid(); };
    });
    if (ytChannelView.loading && !ytChannelView.items.length) {
      gridEl.innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">Loading ${esc(ytChannelView.name)}…</div>`;
    } else {
      let list = ytChannelView.items.slice();
      if (subTab === 'popular') {
        list.sort((a, b) => (b.view_count || 0) - (a.view_count || 0));
      } else if (subTab === 'sweet') {
        list.sort((a, b) => (b.score || 0) - (a.score || 0) || (b.known_pct || 0) - (a.known_pct || 0));
      } else {
        list = sortYtItems(list);
      }
      gridEl.innerHTML = list.length
        ? list.map(v => ytCardHtml(v, 'data-yt-ch-item', savedIds)).join('')
        : `<div class="sub-empty-box" style="grid-column:1/-1">No videos found</div>`;
    }
    renderYtSentinel();
    return;
  }
  if (vYt) vYt.classList.remove('in-channel');
  chHead.hidden = true;

  // Active search results view -> YouTube Grid + top-left return button + Liquid Glass + on left of search
  if (ytSearchResults !== null) {
    if (vYt) {
      vYt.classList.remove('has-hero');
      vYt.classList.add('has-top-back');
    }
    if (chTopBack) {
      chTopBack.hidden = false;
      chTopBack.title = 'Back to ImmersionTube';
      chTopBack.onclick = () => {
        ytSearchResults = null; ytSearchQuery = ''; ytSearchLocalized = ''; ytSearchCont = null; ytSuggestedTab = '';
        const inp = $('#yt-url'); if (inp) inp.value = '';
        renderYtGrid();
      };
    }
    if (saveOrb) saveOrb.hidden = false;
    if (homeStage) { homeStage.hidden = true; homeStage.innerHTML = ''; }
    if (gridEl) gridEl.hidden = false;
    const sorted = sortYtItems(ytSearchResults);
    gridEl.innerHTML = sorted.length
      ? sorted.map(v => ytCardHtml(v, 'data-yt-search-item', savedIds)).join('')
      : `<div class="sub-empty-box" style="grid-column:1/-1">No results found</div>`;
    renderYtSentinel();
    return;
  }
  if (vYt) vYt.classList.remove('has-top-back');
  if (chTopBack) chTopBack.hidden = true;
  if (saveOrb) saveOrb.hidden = true;

  // Apple TV / Anime-Style Full-Bleed Hero Home ("For You")!
  if (ytCat === 'foryou') {
    if (homeStage) homeStage.hidden = false;
    if (gridEl) { gridEl.hidden = true; gridEl.innerHTML = ''; }
    renderYtHome(savedIds);
    renderYtSentinel();
    return;
  }

  // All other views (Learner Shelf, Genre Grid, Subs, Watch Later, Saved) -> Clean YouTube Grid with Back-to-Home header
  if (vYt) vYt.classList.remove('has-hero');
  if (homeStage) { homeStage.hidden = true; homeStage.innerHTML = ''; }
  if (gridEl) gridEl.hidden = false;
  const viewTitles = {
    learner: ['Learner Shelf', 'Comprehensible Input podcasts & clear-speech Japanese channels'],
    essays: ['Deep Dives, Science & Linguistics', ''],
    vlog: ['Daily Vlogs, Tokyo & Travel', ''],
    talk: ['Podcasts, Banter & Comedy', ''],
    gaming: ['Story & Commentary Gaming', ''],
    tech: ['Tech, Craft & Cooking', ''],
    news: ['Documentaries & Current Affairs', ''],
    subs: ['Subscriptions', 'Latest uploads from your subscribed Japanese channels'],
    watchlater: ['Watch Later', ''],
    saved: ['Saved Videos', ''],
    all: ['All Native Japanese', ''],
  };
  const vt = viewTitles[ytCat];
  if (vt && chHead) {
    chHead.hidden = false;
    chHead.innerHTML = `
      <div class="yt-learner-hd">
        <div style="display:flex;align-items:center;gap:12px">
          <button type="button" class="btn-sub" id="yt-subview-back" style="padding:6px 12px;font-size:12px">← Home</button>
          <div>
            <div class="yt-sec-title">${esc(vt[0])}</div>
            ${vt[1] ? `<div class="yt-sec-sub">${esc(vt[1])}</div>` : ''}
          </div>
        </div>
      </div>`;
    $('#yt-subview-back').onclick = () => { ytCat = 'foryou'; renderYtGrid(); };
  }

  if (ytCat === 'watchlater') {
    const list = sortYtItems(getYtWatchLater());
    $('#yt-grid').innerHTML = list.length
      ? list.map(v => ytCardHtml(v, 'data-yt-wl-open', savedIds)).join('')
      : `<div class="sub-empty-box" style="grid-column:1/-1">Your Watch Later list is empty — tap the bookmark icon on any video card or inside the player to save it for later.</div>`;
    renderYtSentinel();
    return;
  }

  if (ytCat === 'subs') {
    const subs = getYtSubscriptions();
    if (!subs.length) {
      $('#yt-grid').innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">No subscribed channels yet — click any channel name or open a video and hit <b>Subscribe</b> to build your Japanese subscription feed.</div>`;
      renderYtSentinel();
      return;
    }
    const stripHtml = `<div class="yt-subs-strip">${subs.map(s => `
      <button type="button" class="yt-sub-ch-chip" data-yt-ch-id="${esc(s.channel_id)}" data-yt-ch-name="${esc(s.name)}" data-yt-ch-pfp="${esc(s.pfp || '')}">
        ${s.pfp ? `<img src="${esc(s.pfp)}" alt="" onerror="this.remove()">` : `<span class="yt-sub-ch-init">${esc(((s.name || 'C').trim()[0] || 'C').toUpperCase())}</span>`}
        <span>${esc(s.name)}</span>
      </button>`).join('')}</div>`;
    if (!ytSubsFeedCache) {
      $('#yt-grid').innerHTML = stripHtml + `<div class="sub-empty-box" style="grid-column:1/-1">Loading latest videos from your ${subs.length} channel${subs.length === 1 ? '' : 's'}…</div>`;
      loadYtSubsFeed(false);
      renderYtSentinel();
      return;
    }
    if (ytSubsFeedCache.loading && !ytSubsFeedCache.items.length) {
      $('#yt-grid').innerHTML = stripHtml + `<div class="sub-empty-box" style="grid-column:1/-1">Loading latest videos from your subscriptions…</div>`;
      renderYtSentinel();
      return;
    }
    const sorted = sortYtItems(ytSubsFeedCache.items);
    $('#yt-grid').innerHTML = stripHtml + (sorted.length
      ? sorted.map(v => ytCardHtml(v, 'data-yt-sub-item', savedIds)).join('')
      : `<div class="sub-empty-box" style="grid-column:1/-1">No recent videos found — click ↻ to refresh.</div>`);
    renderYtSentinel();
    return;
  }

  if (ytCat === 'saved') {
    const vids = state.youtube || [];
    $('#yt-grid').innerHTML = vids.map(v => `
      <div class="yt-card" data-yt-open="${esc(v.id)}">
        <div class="yt-card-thumb">
          <img src="https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg" alt="${esc(v.title)}" loading="lazy">
          ${v.has_subs ? `<span class="yt-sub-dot" title="JP subtitles ready"></span>` : ''}
          <button class="yt-card-del" data-yt-del="${esc(v.id)}" title="Remove">×</button>
          ${ytProgBarHtml(v.id)}
        </div>
        <div class="yt-card-body">
          <div class="yt-card-title">${esc(v.title)}</div>
          ${v.channel ? `<div class="yt-card-meta">${esc(v.channel)}</div>` : ''}
        </div>
      </div>`).join('');
    renderYtSentinel();
    return;
  }

  if (ytCat.startsWith('custom:')) {
    const tid = ytCat.slice(7);
    if (!ytCustomTabCache.has(tid)) { loadYtCustomTab(tid); return; }
    const meta = ytCustomTabCache.get(tid);
    const list = sortYtItems(meta?.items || []);
    if (meta?.loading && !list.length) {
      $('#yt-grid').innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">Loading…</div>`;
    } else {
      $('#yt-grid').innerHTML = list.map(v => ytCardHtml(v, 'data-yt-custom-item', savedIds)).join('');
    }
    renderYtSentinel();
    return;
  }

  const slot = ytCatFeeds.get(ytCat);
  if (!slot) { ensureYtFeed(false, ytCat); return; }
  if (slot.loading && !slot.items.length) {
    $('#yt-grid').innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">Loading ImmersionTube…</div>`;
    renderYtSentinel();
    return;
  }

  $('#yt-grid').innerHTML = sortYtItems(slot.items).map(v => ytCardHtml(v, 'data-yt-feed', savedIds)).join('');
  renderYtSentinel();
}

function syncYtRailFade() {
  const strip = $('#yt-rail-strip');
  if (!strip) return;
  const maxScroll = Math.max(0, strip.scrollWidth - strip.clientWidth);
  strip.classList.toggle('fade-l', strip.scrollLeft > 4);
  strip.classList.toggle('fade-r', maxScroll > 4 && strip.scrollLeft < maxScroll - 4);
}
window.addEventListener('resize', syncYtRailFade, { passive: true });

let ytRailChip = 'all';

function getYtRailChips(items) {
  const chips = [{ id: 'all', label: 'All' }];
  const curChId = ytCurrentVideo?.channel_id || '';
  const curChName = (ytCurrentVideo?.channel || '').trim();
  const hasFromCh = items.some(v =>
    (curChId && v.channel_id && v.channel_id === curChId)
    || (curChName && v.channel && v.channel.trim() === curChName)
  );
  if (hasFromCh && curChName) {
    const shortCh = curChName.length > 16 ? curChName.slice(0, 15) + '…' : curChName;
    chips.push({ id: 'channel', label: `From ${shortCh}` });
  }
  const hasSweet = items.some(v => (typeof v.known_pct === 'number' && v.known_pct >= 45) || v.tier === 'T1');
  if (hasSweet) chips.push({ id: 'sweet', label: 'Sweet Spot' });
  const hasRelated = items.some(v =>
    !((curChId && v.channel_id && v.channel_id === curChId) || (curChName && v.channel && v.channel.trim() === curChName))
  );
  if (hasRelated) chips.push({ id: 'related', label: 'Related' });
  chips.push({ id: 'unwatched', label: 'Unwatched' });
  const catNames = {
    vlog: 'Vlog', essays: 'Essays', talk: 'Talk', gaming: 'Gaming',
    tech: 'Tech', news: 'Docs & News', learner: 'Learner'
  };
  const seenCat = new Set();
  for (const v of items) {
    const c = (v.category || '').toLowerCase();
    if (catNames[c] && !seenCat.has(c)) {
      seenCat.add(c);
      chips.push({ id: 'cat:' + c, label: catNames[c] });
    }
  }
  return chips;
}

function filterYtRailItems(items, chip) {
  if (!chip || chip === 'all') return items;
  const curChId = ytCurrentVideo?.channel_id || '';
  const curChName = (ytCurrentVideo?.channel || '').trim();
  const isSameCh = v =>
    (curChId && v.channel_id && v.channel_id === curChId)
    || (curChName && v.channel && v.channel.trim() === curChName);
  if (chip === 'channel') return items.filter(isSameCh);
  if (chip === 'related') return items.filter(v => !isSameCh(v));
  if (chip === 'sweet') {
    return items.slice().sort((a, b) => (b.known_pct || 0) - (a.known_pct || 0));
  }
  if (chip === 'unwatched') {
    return items.filter(v => {
      const pr = getProgress('yt', v.id);
      return !pr || pr.position_secs < 10;
    });
  }
  if (chip.startsWith('cat:')) {
    const c = chip.slice(4);
    return items.filter(v => (v.category || '').toLowerCase() === c);
  }
  return items;
}

function renderYtNextStrip() {
  const drawer = $('#yt-next-drawer');
  const strip = $('#yt-next-strip');
  const rail = $('#yt-side-rail');
  const btn = $('#yt-next-toggle');
  if (btn) btn.classList.toggle('on', ytNextOpen);
  if (drawer) drawer.classList.toggle('open', ytNextOpen && ytRelatedItems.length > 0);
  if (!ytRelatedItems.length) {
    if (strip) strip.innerHTML = '';
    if (rail) rail.innerHTML = `<div class="yt-rail-strip" id="yt-rail-strip"><div class="yt-rail-empty">Finding Japanese recommendations…</div></div>`;
    return;
  }
  if (strip) {
    strip.innerHTML = ytRelatedItems.slice(0, 20).map(v => {
      const badge = ytBrainBadgeHtml(v, 'xs');
      const dur = v.duration ? `<span class="yt-dur">${esc(v.duration)}</span>` : '';
      return `
        <div class="yt-next-card" data-yt-rel="${esc(v.id)}" title="${esc(v.title)}">
          <img src="https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg" alt="" loading="lazy">
          ${badge}${dur}
          <div class="yt-card-veil"><div class="yt-card-title">${esc(v.title)}</div><div class="yt-card-ch">${esc(v.channel)}</div></div>
        </div>`;
    }).join('');
  }
  if (rail) {
    const chips = getYtRailChips(ytRelatedItems);
    if (!chips.some(c => c.id === ytRailChip)) ytRailChip = 'all';
    const filtered = filterYtRailItems(ytRelatedItems, ytRailChip);
    const displayList = filtered.length ? filtered : ytRelatedItems;
    const chipsHtml = chips.map(c =>
      `<button type="button" class="yt-rail-chip${c.id === ytRailChip ? ' on' : ''}" data-yt-rail-chip="${esc(c.id)}">${esc(c.label)}</button>`
    ).join('');
    const cardsHtml = displayList.slice(0, 24).map(v => {
      const badge = ytBrainBadgeHtml(v, 'sm');
      const dur = v.duration ? `<span class="yt-dur">${esc(v.duration)}</span>` : '';
      const pfp = v.channel_pfp ? `<img class="yt-card-pfp" src="${esc(v.channel_pfp)}" alt="" loading="lazy" onerror="this.remove()">` : '';
      const stats = [v.views, fmtYtPublished(v.published)].filter(Boolean).join(' · ');
      return `
        <div class="yt-rail-card" data-yt-rel="${esc(v.id)}" title="${esc(v.title)}">
          <div class="yt-rail-thumb">
            <img src="https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg" alt="" loading="lazy">
            ${dur}
          </div>
          <div class="yt-rail-meta">
            <div class="yt-rail-title">${esc(v.title)}</div>
            <div class="yt-rail-ch">${pfp}<span>${esc(v.channel || '')}</span></div>
            ${stats ? `<div class="yt-rail-stats">${esc(stats)}</div>` : ''}
            ${badge ? `<div class="yt-rail-comp">${badge}</div>` : ''}
          </div>
        </div>`;
    }).join('');
    rail.innerHTML = `
      <div class="yt-rail-chips-wrap shelf-carousel">
        <button type="button" class="shelf-edge left" data-shelf-dir="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
        <div class="yt-rail-chips" id="yt-rail-chips">${chipsHtml}</div>
        <button type="button" class="shelf-edge right" data-shelf-dir="1" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
      </div>
      <div class="yt-rail-strip" id="yt-rail-strip">${cardsHtml}</div>`;
    if (typeof initShelfCarousels === 'function') initShelfCarousels(rail);
  }
}

async function loadRelatedForYt(videoId) {
  ytRelatedItems = [];
  ytRailChip = 'all';
  renderYtNextStrip();
  try {
    const res = await api(`/api/yt/${encodeURIComponent(videoId)}/related`);
    if (!ytCurrentVideo || ytCurrentVideo.id !== videoId) return;
    if (res.channel_pfp) ytCurrentVideo.channel_pfp = res.channel_pfp;
    if (res.channel_id) ytCurrentVideo.channel_id = res.channel_id;
    if (res.channel_name && !ytCurrentVideo.channel) ytCurrentVideo.channel = res.channel_name;
    ytRelatedItems = res.items || [];
    updateYtTraceUI();
    renderYtNextStrip();
  } catch (e) {}
}

function syncYtHeadMount(inVideo) {
  const head = $('#yt-sub-head');
  const stage = $('#yt-stage-fs');
  const inner = $('#v-yt-play .yt-play-inner');
  if (!head || !inner) return;
  const mountInsideVideo = inVideo && stage && window.innerWidth > 680;
  if (mountInsideVideo) {
    if (head.parentElement !== stage) stage.appendChild(head);
  } else {
    if (head.parentElement !== inner) inner.insertBefore(head, inner.firstChild);
  }
}
if ($('#yt-sub-head')) {
  $('#yt-sub-head').addEventListener('click', e => e.stopPropagation());
}

function updateYtHeadUI() {
  if (ytCurrentVideo) activeMediaSource = 'yt';
  $('#v-yt-play').classList.toggle('subs-off', !ytSubsOn && !ytAudioOnly);
  $('#v-yt-play').classList.toggle('rail-hidden', !ytRailOn && !ytAudioOnly);
  $('#v-yt-play').classList.toggle('audio-only', ytAudioOnly);
  syncYtHeadMount(!ytAudioOnly);
  if (typeof syncSubGearMount === 'function' && curTab === 'yt-play') syncSubGearMount();
  $('#yt-subs-toggle')?.classList.toggle('on', ytSubsOn || ytAudioOnly);
  $('#yc-cc')?.classList.toggle('on', ytSubsOn || ytAudioOnly);
  const thBtn = $('#yc-theatre');
  if (thBtn) {
    const inTheatre = !ytRailOn;
    thBtn.classList.toggle('on', inTheatre);
    thBtn.setAttribute('aria-pressed', inTheatre ? 'true' : 'false');
    thBtn.title = inTheatre ? 'Default view · Show recommended (T)' : 'Theatre mode (T)';
  }
  $('#yt-play-title').textContent = ytCurrentVideo ? ytCurrentVideo.title : '';
  syncYtTitleMarquee();
  if (curTab === 'yt-play' && $('#sg-off-val')) {
    $('#sg-off-val').textContent = `${ytOffset > 0 ? '+' : ''}${ytOffset.toFixed(1)}s`;
  }
}
function syncYtTitleMarquee() {
  const wrap = $('#yt-play-title-wrap');
  const titleEl = $('#yt-play-title');
  if (!wrap || !titleEl) return;
  wrap.classList.remove('is-overflow');
  wrap.style.removeProperty('--yt-title-shift');
  wrap.style.removeProperty('--yt-title-dur');
  requestAnimationFrame(() => {
    const overflow = Math.ceil(titleEl.scrollWidth - wrap.clientWidth);
    if (overflow > 6) {
      wrap.style.setProperty('--yt-title-shift', `-${overflow + 24}px`);
      wrap.style.setProperty('--yt-title-dur', `${Math.max(8, Math.min(24, (overflow / 28) + 6)).toFixed(1)}s`);
      wrap.classList.add('is-overflow');
    }
  });
}
window.addEventListener('resize', () => { if (curTab === 'yt-play') syncYtTitleMarquee(); });
async function toggleYtSubs() {
  if (modeTransitioning) return;
  const vyt = $('#v-yt-play');
  const stage = $('#yt-stage-fs');
  const trace = $('#yt-trace-wrap');
  const sc = $('#yt-scroll');
  const rail = $('#yt-side-rail');
  const nextSubsOn = !ytSubsOn;

  if (!vyt || !stage || ytAudioOnly || curTab !== 'yt-play') {
    ytSubsOn = nextSubsOn;
    ytUserAtTop = true;
    updateYtHeadUI();
    if (ytSubsOn) syncYtSubtitles(true);
    return;
  }

  modeTransitioning = true;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  try {
    // 1. Capture pre-layout rects of Video + Trace, and smoothly tuck outgoing subtitles & rail
    const rStage0 = stage.getBoundingClientRect();
    const rTrace0 = (trace && !trace.hidden && !vyt.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    if (ytRailOn) vyt.classList.add('rail-out');
    if (!nextSubsOn && sc) {
      await animEl(sc, [
        { opacity: 1, transform: 'translateY(0px)' },
        { opacity: 0, transform: 'translateY(-12px)' }
      ], 220, EASE);
    } else if (ytRailOn) {
      await waitMs(220);
    }

    // 2. Flip subs-off layout class
    ytSubsOn = nextSubsOn;
    ytUserAtTop = true;
    updateYtHeadUI();
    if (ytSubsOn) syncYtSubtitles(true);

    // 3. Measure post-layout rects and FLIP-animate Video + Trace smoothly into their new size!
    const rStage1 = stage.getBoundingClientRect();
    const rTrace1 = (trace && !trace.hidden && !vyt.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    const dxS = rStage0.left - rStage1.left;
    const dyS = rStage0.top - rStage1.top;
    const sxS = rStage1.width > 1 ? rStage0.width / rStage1.width : 1;
    const syS = rStage1.height > 1 ? rStage0.height / rStage1.height : 1;

    const anims = [
      animEl(stage, [
        { transformOrigin: 'top left', transform: `translate(${dxS}px,${dyS}px) scale(${sxS},${syS})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scale(1,1)' }
      ], 440, EASE)
    ];
    if (trace && rTrace0 && rTrace1) {
      const dxT = rTrace0.left - rTrace1.left;
      const dyT = rTrace0.top - rTrace1.top;
      const sxT = rTrace1.width > 1 ? rTrace0.width / rTrace1.width : 1;
      anims.push(animEl(trace, [
        { transformOrigin: 'top left', transform: `translate(${dxT}px,${dyT}px) scaleX(${sxT})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scaleX(1)' }
      ], 440, EASE));
    }
    if (nextSubsOn && sc) {
      sc.getAnimations().forEach(a => a.cancel());
      anims.push(animEl(sc, [
        { opacity: 0, transform: 'translateY(-12px)' },
        { opacity: 1, transform: 'translateY(0px)' }
      ], 420, EASE));
    }
    requestAnimationFrame(() => vyt.classList.remove('rail-out'));
    await Promise.all(anims);
  } finally {
    stage.getAnimations().forEach(a => a.cancel());
    if (trace) trace.getAnimations().forEach(a => a.cancel());
    if (sc) { sc.getAnimations().forEach(a => a.cancel()); sc.style.opacity = ''; sc.style.transform = ''; }
    vyt.classList.remove('rail-out');
    modeTransitioning = false;
  }
}

let ytCamRaf = 0, ytCamY = 0, ytCamInited = false, ytCamLastMs = 0, isYtCamScrolling = false, ytUserAtBottom = true;

function computeContinuousYtTargetY() {
  if (!ytAudioOnly) return 0;
  const sc = $('#yt-scroll');
  const feed = $('#yt-feed');
  if (!sc || !feed || !ytCues.length) return null;
  const rows = feed.children;
  if (!rows.length || !rows[0].classList.contains('sub-row')) return null;

  const anchorIdx = ytCueIdx >= 0 ? ytCueIdx : Math.max(0, ytMaxSeen);
  const curEl = rows[anchorIdx];
  if (!curEl) return null;

  const mainCol = $('#v-yt-play .yt-play-main');
  const scRect = sc.getBoundingClientRect();
  const mainRect = mainCol ? mainCol.getBoundingClientRect() : scRect;
  const vidH = Math.min(Math.round(window.innerHeight * (window.innerWidth <= 680 ? 0.34 : 0.54)), Math.round(mainRect.width * 9 / 16));
  const tw = $('#yt-trace-wrap');
  const traceH = (tw && !tw.hidden) ? tw.getBoundingClientRect().height : 0;
  const desiredCurTop = mainRect.top + vidH + 10 + (traceH ? traceH + 14 : 4);
  const desiredMidInSc = (desiredCurTop - scRect.top) + curEl.offsetHeight * 0.5;
  const focal = Math.max(sc.clientHeight * 0.42, Math.min(sc.clientHeight * 0.72, desiredMidInSc));

  const curMid = curEl.offsetTop + curEl.offsetHeight * 0.5;
  let desiredMid = curMid;
  if (anchorIdx + 1 < ytCues.length && rows[anchorIdx + 1]) {
    const t = ytAdapter.getTime() + ytOffset;
    const c0 = ytCues[anchorIdx];
    const c1 = ytCues[anchorIdx + 1];
    const span = Math.max(0.6, Math.min(8.0, c1.start - c0.start));
    if (t >= c0.start) {
      const frac = Math.max(0, Math.min(1, (t - c0.start) / span));
      const nextMid = rows[anchorIdx + 1].offsetTop + rows[anchorIdx + 1].offsetHeight * 0.5;
      desiredMid = curMid + (nextMid - curMid) * frac;
    }
  }
  return Math.max(0, desiredMid - focal);
}

function updateYtDepthOptics() {
  const sc = $('#yt-scroll');
  const feed = $('#yt-feed');
  if (!sc || !feed || curTab !== 'yt-play' || !ytAudioOnly) return;
  const viewH = sc.clientHeight || 1;
  const scrollTop = sc.scrollTop;
  const rows = feed.children;
  const len = rows.length;
  if (!len) return;
  const minY = scrollTop - 220;
  const maxY = scrollTop + viewH + 220;

  // Binary search first visible row (ZERO style writes before reads — eliminates 60,000 forced layouts/sec!)
  let lo = 0, hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].offsetTop + rows[mid].offsetHeight < minY) lo = mid + 1;
    else hi = mid;
  }

  const updates = [];
  const edgeZone = 0.25;
  for (let i = lo; i < len; i++) {
    const r = rows[i];
    if (!r.classList.contains('sub-row')) continue;
    const top = r.offsetTop;
    if (top > maxY) break;
    const h = r.offsetHeight;
    if (top + h < minY) continue;
    const mid = top + h * 0.5;
    const ny = (mid - scrollTop) / viewH;
    let e = 1;
    if (ny < edgeZone) e = Math.max(0, ny / edgeZone);
    else if (ny > 1 - edgeZone) e = Math.max(0, (1 - ny) / edgeZone);
    const s = e * e * (3 - 2 * e);
    updates.push(r, (0.915 + 0.085 * s).toFixed(4), ((1 - s) * 7.5).toFixed(2) + 'px', (0.08 + 0.92 * s).toFixed(3));
  }

  for (let j = 0; j < updates.length; j += 4) {
    const r = updates[j];
    if (r.style.opacity) r.style.opacity = '';
    if (r.style.filter) r.style.filter = '';
    r.style.setProperty('--depth-s', updates[j + 1]);
    r.style.setProperty('--depth-b', updates[j + 2]);
    r.style.setProperty('--depth-o', updates[j + 3]);
  }
}

function tickYtCamera(now) {
  ytCamRaf = 0;
  if (curTab !== 'yt-play' || !ytAudioOnly || !ytCues.length || !ytAutoScroll || modeTransitioning) {
    ytCamLastMs = 0;
    return;
  }
  const dt = ytCamLastMs ? Math.min(0.1, (now - ytCamLastMs) / 1000) : 0.016;
  ytCamLastMs = now;
  const sc = $('#yt-scroll');
  const inHarness = ytUserAtBottom && !isAutoScrollPausedByDict();
  let settled = false;
  if (inHarness) {
    const target = computeContinuousYtTargetY();
    if (target !== null) {
      if (!ytCamInited) { ytCamY = sc.scrollTop; ytCamInited = true; }
      const diff = target - ytCamY;
      const speed = Math.abs(diff) > 36 ? 9.0 : 3.2;
      const alpha = 1 - Math.exp(-speed * dt);
      if (Math.abs(diff) < 0.35) {
        ytCamY = target;
        settled = true;
      } else {
        ytCamY = ytCamY + diff * alpha;
      }
      if (Math.abs(sc.scrollTop - ytCamY) > 0.25) {
        isYtCamScrolling = true;
        sc.scrollTop = ytCamY;
        isYtCamScrolling = false;
        updateYtDepthOptics();
      }
    } else {
      settled = true;
    }
  } else {
    ytCamY = sc.scrollTop;
    settled = true;
  }
  const isYtPlaying = typeof ytAdapter !== 'undefined' && typeof ytAdapter.isPlaying === 'function' ? ytAdapter.isPlaying() : true;
  if (curTab === 'yt-play' && ytAudioOnly && ytAutoScroll && (isYtPlaying || !settled)) {
    ytCamRaf = requestAnimationFrame(tickYtCamera);
  } else {
    ytCamLastMs = 0;
  }
}

function ensureYtCameraRunning() {
  if (!ytCamRaf && curTab === 'yt-play' && ytAudioOnly && ytAutoScroll && ytCues.length && !modeTransitioning) {
    ytCamLastMs = performance.now();
    ytCamRaf = requestAnimationFrame(tickYtCamera);
  }
}

function scrollYtToBottom(smooth = true) {
  const sc = $('#yt-scroll');
  ytUserAtBottom = true;
  ytUserAtTop = true;
  if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = true;
  if (!ytAudioOnly) {
    if (sc) {
      sc.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
      if (sc._syncInspect) sc._syncInspect(true);
    }
    ytCamY = 0;
    ytCamInited = true;
    updateYtWaterfallDepth();
    return;
  }
  const target = computeContinuousYtTargetY();
  if (target !== null) {
    if (smooth && ytAutoScroll) {
      ytCamY = sc.scrollTop;
      ytCamInited = true;
    } else {
      isYtCamScrolling = true;
      sc.scrollTop = target;
      ytCamY = target;
      ytCamInited = true;
      isYtCamScrolling = false;
    }
    updateYtDepthOptics();
  }
  ensureYtCameraRunning();
}

function updateYtWaterfallDepth() {
  const feed = $('#yt-feed');
  if (ytAudioOnly) {
    updateYtDepthOptics();
    return;
  }
  const sc = $('#yt-scroll');
  const inspecting = !!(sc && (sc.classList.contains('subs-inspect') || sc.scrollTop > 4));
  const allRows = [...feed.querySelectorAll('.sub-row')];
  const pastRows = allRows.filter(r => !r.classList.contains('submerged') && (ytRevealAll || !r.classList.contains('cur')));
  applyCylinderShizumu(pastRows, ytRevealAll || inspecting, allRows);
}

function rebuildYtFeed() {
  if (typeof clearSubChain === 'function') clearSubChain('youtube');
  updateYtHeadUI();
  const feed = $('#yt-feed');
  feed.classList.toggle('reveal-all', ytRevealAll);
  feed.innerHTML = '';
  if (!ytCues.length) {
    feed.innerHTML = `<div class="sub-empty-box">No Japanese subtitles found for this video</div>`;
    if (typeof syncStageSubDock === 'function') syncStageSubDock(true, true);
    return;
  }
  const revealThrough = Math.max(ytCueIdx, ytMaxSeen);
  const frag = document.createDocumentFragment();
  for (let i = 0; i < ytCues.length; i++) {
    const submerged = !ytRevealAll && i > revealThrough;
    frag.appendChild(createSubRowEl(ytCues[i], i, submerged));
  }
  feed.appendChild(frag);
  if (typeof applyLearningHighlightCooldown === 'function') {
    applyLearningHighlightCooldown(feed, ytCues, typeof getActiveSubEpKey === 'function' ? getActiveSubEpKey(true) : '');
  }
  applyYtCueStates(false);
}

function applyYtCueStates(forceScroll = false) {
  const feed = $('#yt-feed');
  const rows = feed.querySelectorAll('.sub-row');
  if (!rows.length) {
    if (typeof syncStageSubDock === 'function') syncStageSubDock(true, true);
    return;
  }
  const revealThrough = Math.max(ytCueIdx, ytMaxSeen);
  const newlyRevealed = [];
  const isVid = !ytAudioOnly;
  rows.forEach((r, i) => {
    const isCur = i === ytCueIdx;
    const isPast = i < ytCueIdx || (ytCueIdx < 0 && i <= ytMaxSeen);
    const shouldSub = !ytRevealAll && i > revealThrough;
    const wasSub = r.classList.contains('submerged');
    const wasCur = r.classList.contains('cur');
    const wasHiddenInFeed = wasSub || (isVid && !ytRevealAll && wasCur);
    const nowHiddenInFeed = shouldSub || (isVid && !ytRevealAll && isCur);
    if (wasSub !== shouldSub) {
      r.classList.toggle('submerged', shouldSub);
    }
    if (wasHiddenInFeed && !nowHiddenInFeed) {
      newlyRevealed.push(r);
    }
    r.classList.toggle('cur', isCur);
    r.classList.toggle('past', !isCur && isPast);
    if (isCur && !wasCur && ytAdapter.isPlaying() && typeof recordLiveLearningHighlight === 'function') {
      recordLiveLearningHighlight(r, typeof getActiveSubEpKey === 'function' ? getActiveSubEpKey(true) : '');
    }
    if (wasSub && !shouldSub && isCur) {
      if (r.classList.contains('has-priority')) playPriorityChime();
      else if (r.classList.contains('t1') && !r.classList.contains('star-hl-none')) playT1Ping(parseFloat(r.dataset.t1Score || '0.85'));
    }
  });
  if (typeof syncStageSubDock === 'function') syncStageSubDock(true);
  updateYtWaterfallDepth();

  // Audio mode uses seamless 60fps bottom-to-top scrolling ukabu reader; Video mode uses snappy top-to-bottom waterfall!
  if (ytAudioOnly) {
    if (forceScroll) scrollYtToBottom(true);
    else ensureYtCameraRunning();
    return;
  }

  // Dynamic FLIP liquid pour: when the active cue hands off to the next line inside the player,
  // the previous line drips smoothly downward out into the waterfall below!
  if (!ytRevealAll && newlyRevealed.length > 0 && newlyRevealed.length <= 3 && ytUserAtTop) {
    let dh = 0;
    for (const r of newlyRevealed) {
      dh += r.offsetHeight + 6;
      r.classList.remove('yt-fresh');
      void r.offsetWidth;
      r.classList.add('yt-fresh');
      setTimeout(() => r.classList.remove('yt-fresh'), 580);
    }
    if (dh > 0) {
      clearTimeout(ytFlipTimer);
      const durMs = Math.min(720, Math.max(400, Math.round(310 + dh * 2.1)));
      feed.style.transition = 'none';
      feed.style.transform = `translate3d(0,${-dh}px,0)`;
      void feed.offsetHeight;
      feed.style.transition = `transform ${durMs}ms cubic-bezier(.19,1,.22,1)`;
      feed.style.transform = 'translate3d(0,0,0)';
      ytFlipTimer = setTimeout(() => { feed.style.transition = ''; feed.style.transform = ''; }, durMs + 40);
    }
  }

  if (ytAutoScroll && (ytUserAtTop || forceScroll)) {
    const sc = $('#yt-scroll');
    if (!ytRevealAll) {
      if (sc.scrollTop > 2) sc.scrollTo({ top: 0, behavior: forceScroll ? 'smooth' : 'auto' });
    } else if (ytCueIdx >= 0 && rows[ytCueIdx]) {
      rows[ytCueIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}

const ytAttnState = {
  videoId: '',
  prevIdx: -1,
  lastTime: -1,
  emitted: new Set(),
  lastReplayKey: '',
  lastReplayMs: 0,
};

function emitYtAttentionCue(kind, cue, activePlaying) {
  try {
    const pushFn = window['__sangoPushAttention'];
    if (typeof pushFn !== 'function' || !cue || !ytCurrentVideo || !ytCurrentVideo.id) return;
    const wordsFn = window['__sangoAttentionCueWords'];
    const enHiddenFn = window['__sangoEnHidden'];
    const words = typeof wordsFn === 'function' ? wordsFn(cue) : [];
    const sentence = String(cue.text || '').replace(/\s+/g, ' ').trim();
    if (!words.length && !sentence) return;
    const vidEl = document.querySelector('#yt-player-host video');
    const stSec = Number(cue.start) || 0;
    const enSec = (Number(cue.end) > stSec) ? Number(cue.end) : (stSec + 2.5);
    pushFn({
      kind,
      words,
      media_id: String(ytCurrentVideo.channel_id || ytCurrentVideo.id),
      ep_key: `yt/${ytCurrentVideo.id}`,
      active_playing: !!activePlaying,
      tab_visible: document.visibilityState === 'visible',
      en_hidden: typeof enHiddenFn === 'function' ? enHiddenFn(vidEl) : true,
      hover_ms: 0,
      sentence: sentence.slice(0, 240),
      start_sec: stSec,
      end_sec: enSec,
      ts_ms: Date.now(),
    });
  } catch {}
}

function trackYtAttentionProgress(t, active) {
  if (!ytCurrentVideo || !ytCurrentVideo.id || !ytCues.length) return;
  const vid = String(ytCurrentVideo.id);
  if (ytAttnState.videoId !== vid) {
    ytAttnState.videoId = vid;
    ytAttnState.prevIdx = -1;
    ytAttnState.lastTime = t;
    ytAttnState.emitted.clear();
    return;
  }
  const playing = ytAdapter.isPlaying();
  if (ytAttnState.lastTime > 0 && t < ytAttnState.lastTime - 1.2 && (ytAttnState.lastTime - t) <= 45) {
    const targetIdx = active >= 0 ? active : ytCues.findIndex(c => {
      const st = Number(c.start) || 0;
      return st >= t - 0.5 && st <= t + 2.0;
    });
    if (targetIdx >= 0 && ytCues[targetIdx]) {
      const now = Date.now();
      const rKey = `yt/${vid}#${targetIdx}`;
      if (rKey !== ytAttnState.lastReplayKey || now - ytAttnState.lastReplayMs >= 1500) {
        ytAttnState.lastReplayKey = rKey;
        ytAttnState.lastReplayMs = now;
        emitYtAttentionCue('replay', ytCues[targetIdx], playing);
      }
    }
  } else if (ytAttnState.prevIdx >= 0 && ytAttnState.prevIdx < ytCues.length && !ytAttnState.emitted.has(ytAttnState.prevIdx)) {
    const prevCue = ytCues[ytAttnState.prevIdx];
    const prevStart = Number(prevCue.start) || 0;
    const prevEnd = (Number(prevCue.end) > prevStart) ? Number(prevCue.end) : (prevStart + 2.5);
    const advancedForward = (active > ytAttnState.prevIdx) || (t > prevEnd + 0.15 && ytAttnState.lastTime >= 0 && (t - ytAttnState.lastTime) < 5.0);
    if (advancedForward && playing && document.visibilityState === 'visible') {
      ytAttnState.emitted.add(ytAttnState.prevIdx);
      emitYtAttentionCue('exposure', prevCue, true);
    }
  }
  if (active >= 0) ytAttnState.prevIdx = active;
  ytAttnState.lastTime = t;
}

function syncYtSubtitles(force = false) {
  const onYtTab = curTab === 'yt-play' || (typeof isTraceMediaActive === 'function' && isTraceMediaActive('yt'));
  if (!onYtTab && !(ytCurrentVideo && ytAdapter.isPlaying())) return;
  trackYtWatchTick();
  // Periodically cache YT watch timestamp every 4s for seamless resume!
  if (ytCurrentVideo && ytAdapter.isPlaying() && Date.now() - ytLastProgSaveMs >= 4000) {
    ytLastProgSaveMs = Date.now();
    saveYtProgress(false, false);
  }
  if (onYtTab) updateEphemeralSynopsis();
  if (!ytCues.length) return;
  const t = ytAdapter.getTime() + ytOffset;
  const holdingStageLookup = popOpen && !!popAnchorEl?.closest('#yt-stage-sub, #fs-sub-yt, #pip-sub-tab');
  let active = -1;
  let latestPassed = -1;
  for (let i = 0; i < ytCues.length; i++) {
    const endT = (Number(ytCues[i].end) > Number(ytCues[i].start)) ? ytCues[i].end : (ytCues[i].start + 2.5);
    if (t >= ytCues[i].start - 0.08 && t <= endT + 0.35) {
      active = i;
      latestPassed = i;
    } else if (t > endT + 0.35) {
      latestPassed = i;
      active = (t <= endT + SUB_LINGER_SECS || holdingStageLookup) ? i : -1;
    } else {
      break;
    }
  }
  // Hold the active YT stage cue frozen through incoming subtitles while a lookup is open
  if (holdingStageLookup && ytCueIdx >= 0 && !force) {
    active = ytCueIdx;
  }
  trackYtAttentionProgress(t, active);
  if (active === ytCueIdx && latestPassed === ytMaxSeen && !force) return;
  ytCueIdx = active;
  ytMaxSeen = latestPassed;
  if (onYtTab) applyYtCueStates(force);
}

async function openYtVideo(video, prefetchedCues = null) {
  if (typeof stopYtCardPreview === 'function') stopYtCardPreview();
  pipDismissedKey = '';
  // Already loaded on this exact YouTube video? Resume straight where we left off without reloading iframe!
  if (ytCurrentVideo && ytCurrentVideo.id === video.id && ytPlayer) {
    if (currentTrack) pauseLocalMediaForSwitch();
    activeMediaSource = 'yt';
    setTab('yt-play');
    return;
  }
  // Keep any loaded Anime episode in paused standby so returning to Anime resumes right where the user left off!
  if (currentTrack) pauseLocalMediaForSwitch();
  ytCurrentVideo = video;
  resetYtPlaySession(video?.id || '');
  activeMediaSource = 'yt';
  ytCues = prefetchedCues || [];
  ytCueIdx = -1;
  ytMaxSeen = -1;
  ytOffset = video?.id ? readSavedTrackOffset(`sango.ytoff.v1.${video.id}`) : 0;
  ytSubsOn = true;
  ytAudioOnly = appAudioMode;
  ytUserAtTop = true;
  ensureYtChannelFreq(video.channel_id || '', video.channel || '', video.id || '');
  ytLastProgSaveMs = Date.now();
  synData = null; synBeatIdx = -1; setSynopsisStage(0);

  // Seamless timestamp pickup from cached progress!
  const prog = getProgress('yt', video.id);
  const startSecs = (prog && prog.position_secs > 3 && (!prog.duration_secs || prog.position_secs < prog.duration_secs - 12))
    ? prog.position_secs
    : 0;

  setTab('yt-play');
  if (typeof syncRouteUrl === 'function') syncRouteUrl('push');
  updateYtHeadUI();
  mountYtPlayer(video.id, startSecs);

  if (!prefetchedCues) {
    $('#yt-feed').innerHTML = `<div class="sub-empty-box">Loading Japanese subtitles…</div>`;
    try {
      // Save to watched YT library & fetch subtitles cleanly in one call
      const alreadySaved = (state.youtube || []).some(v => v.id === video.id);
      if (!alreadySaved) {
        const res = await api('/api/yt/add', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: video.id })
        });
        if (res.videos) state.youtube = res.videos;
        if (res.video) {
          ytCurrentVideo = { ...res.video, channel_id: video.channel_id || '', channel_pfp: video.channel_pfp || '' };
        }
        ytCues = res.cues || [];
      } else {
        const res = await api(`/api/yt/${encodeURIComponent(video.id)}/subtitles`);
        ytCues = res.cues || [];
        if (res.has_platform_offset && Number.isFinite(Number(res.offset_secs))) {
          ytOffset = Math.round(Number(res.offset_secs) * 100) / 100;
          saveTrackOffset(`sango.ytoff.v1.${video.id}`, ytOffset);
        }
      }
    } catch (e) { ytCues = []; }
  }
  rebuildYtFeed();
  syncYtSubtitles(true);
  loadSynopsisForYt(video.id);
  loadRelatedForYt(video.id);
  clearInterval(ytPollTimer);
  ytPollTimer = setInterval(() => syncYtSubtitles(false), 140);
}

async function addYtUrl() {
  const inp = $('#yt-url');
  const raw = inp.value.trim();
  if (!raw) return;
  const btn = $('#yt-add');
  btn.disabled = true;
  const looksLikeUrl = /(youtube\.com|youtu\.be)/i.test(raw) || /^[a-zA-Z0-9_-]{11}$/.test(raw);
  try {
    if (looksLikeUrl) {
      const res = await api('/api/yt/add', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: raw })
      });
      state.youtube = res.videos || state.youtube;
      inp.value = '';
      ytSearchResults = null;
      ytChannelView = null;
      renderYtGrid();
      if (res.video) openYtVideo(res.video, res.cues || []);
    } else {
      ytChannelView = null;
      ytSearchQuery = raw;
      ytSearchCont = null;
      ytSearchLocalized = '';
      $('#yt-grid').innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">Searching Japanese YouTube…</div>`;
      const res = await api('/api/yt/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: raw })
      });
      ytSearchResults = res.items || [];
      ytSearchCont = res.continuation || null;
      ytSearchLocalized = res.localized_query || raw;
      ytSuggestedTab = res.suggested_category || raw;
      renderYtGrid();
    }
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
}

async function saveCustomYtTabs(tabs) {
  const res = await api('/api/config', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ yt_tabs: tabs })
  });
  state.config = res.config;
}

$('#yt-add').onclick = addYtUrl;
$('#yt-url').addEventListener('keydown', e => { if (e.key === 'Enter') addYtUrl(); });
$('#yt-save-tab-ok').onclick = async () => {
  const label = (ytSuggestedTab || ytSearchQuery || '').trim();
  if (!label || !ytSearchQuery) return;
  const cur = (state.config?.yt_tabs || []).slice();
  const id = 't-' + Date.now();
  cur.push({ id, label, query: ytSearchQuery });
  await saveCustomYtTabs(cur);
  ytCustomTabCache.set(id, {
    items: (ytSearchResults || []).slice(),
    continuation: ytSearchCont,
    localizedQuery: ytSearchLocalized || ytSearchQuery,
    loading: false
  });
  ytSearchResults = null;
  ytSearchCont = null;
  ytCat = 'custom:' + id;
  $('#yt-url').value = '';
  renderYtGrid();
  toast(`Saved "${label}"`);
};
$('#yt-pills').addEventListener('click', async e => {
  const rm = e.target.closest('[data-yt-rmtab]');
  if (rm) {
    e.stopPropagation();
    const tid = rm.dataset.ytRmtab;
    const next = (state.config?.yt_tabs || []).filter(t => t.id !== tid);
    await saveCustomYtTabs(next);
    if (ytCat === 'custom:' + tid) ytCat = 'foryou';
    renderYtGrid();
    return;
  }
  const b = e.target.closest('[data-yt-cat]');
  if (b) { ytSearchResults = null; ytChannelView = null; ytCat = b.dataset.ytCat; renderYtGrid(); }
});
async function handleYtBrowseClick(e) {
  const prevMute = e.target.closest('[data-yt-prev-mute]');
  if (prevMute) {
    e.stopPropagation();
    toggleYtPreviewMute(prevMute);
    return;
  }
  const heroDot = e.target.closest('[data-yt-hero-dot]');
  if (heroDot) {
    e.stopPropagation();
    const nextIdx = Number(heroDot.dataset.ytHeroDot || 0);
    const picks = ytHomeData?.hero_picks || [];
    if (picks.length) {
      ytHeroIdx = ((nextIdx % picks.length) + picks.length) % picks.length;
      const host = $('#yt-hero');
      if (host) {
        host.querySelectorAll('.hero-slide').forEach(s => s.classList.toggle('active', Number(s.dataset.ytHeroSlide) === ytHeroIdx));
        host.querySelectorAll('.hero-dot').forEach(d => d.classList.toggle('on', Number(d.dataset.ytHeroDot) === ytHeroIdx));
      }
    }
    return;
  }
  const heroStep = e.target.closest('[data-yt-hero-step]');
  if (heroStep) {
    e.stopPropagation();
    const step = Number(heroStep.dataset.ytHeroStep || 1);
    const picks = ytHomeData?.hero_picks || [];
    if (picks.length > 1) {
      ytHeroIdx = ((ytHeroIdx + step) % picks.length + picks.length) % picks.length;
      const host = $('#yt-hero');
      if (host) {
        host.querySelectorAll('.hero-slide').forEach(s => s.classList.toggle('active', Number(s.dataset.ytHeroSlide) === ytHeroIdx));
        host.querySelectorAll('.hero-dot').forEach(d => d.classList.toggle('on', Number(d.dataset.ytHeroDot) === ytHeroIdx));
      }
    }
    return;
  }
  const railArrow = e.target.closest('[data-yt-rail-dir]');
  if (railArrow) {
    e.stopPropagation();
    const dir = Number(railArrow.dataset.ytRailDir || 1);
    const rail = railArrow.closest('.yt-shelf-rail-wrap')?.querySelector('.yt-shelf-rail');
    if (rail) rail.scrollBy({ left: dir * Math.max(320, rail.clientWidth * 0.78), behavior: 'smooth' });
    return;
  }
  const pinGenreBtn = e.target.closest('[data-yt-pin-genre]');
  if (pinGenreBtn) {
    e.stopPropagation();
    const g = pinGenreBtn.dataset.ytPinGenre;
    const wasPinned = pinGenreBtn.classList.contains('pinned');
    sendYtTasteFeedback({ action: 'toggle_genre', genre: g }, wasPinned ? `Unpinned ${g}` : `★ Pinned ${g} in your Taste`);
    return;
  }
  const seeAllBtn = e.target.closest('[data-yt-seeall]');
  if (seeAllBtn) {
    e.stopPropagation();
    ytSearchResults = null;
    ytChannelView = null;
    ytCat = seeAllBtn.dataset.ytSeeall || 'all';
    renderYtGrid();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const moreBtn = e.target.closest('[data-yt-more-id]');
  if (moreBtn) {
    e.stopPropagation();
    sendYtTasteFeedback({
      action: 'more_like_this',
      video_id: moreBtn.dataset.ytMoreId || '',
      channel_id: moreBtn.dataset.ytMoreChid || '',
      category: moreBtn.dataset.ytMoreCat || '',
      title: moreBtn.dataset.ytMoreTitle || '',
    }, '✦ Boosted in your Taste Profile');
    return;
  }
  const disBtn = e.target.closest('[data-yt-dis-id]');
  if (disBtn) {
    e.stopPropagation();
    sendYtTasteFeedback({
      action: 'not_interested',
      video_id: disBtn.dataset.ytDisId || '',
      channel_id: disBtn.dataset.ytDisChid || '',
    }, 'Hidden from ImmersionTube');
    return;
  }
  const dmBtn = e.target.closest('[data-yt-dm-id]');
  if (dmBtn && typeof openDmSharePop === 'function') {
    e.stopPropagation();
    const vid = dmBtn.dataset.ytDmId;
    openDmSharePop(dmBtn, {
      content: {
        kind: 'youtube',
        id: vid,
        title: dmBtn.dataset.ytDmTitle || 'YouTube Video',
        subtitle: dmBtn.dataset.ytDmCh || 'ImmersionTube',
        episode_id: '',
        thumb_url: `https://i.ytimg.com/vi/${encodeURIComponent(vid)}/hqdefault.jpg`,
      }
    }, 'video');
    return;
  }
  const blkBtn = e.target.closest('[data-yt-blk-chid],[data-yt-blk-ch]');
  if (blkBtn) {
    e.stopPropagation();
    blockYtChannel({
      channel_id: blkBtn.dataset.ytBlkChid || '',
      name: blkBtn.dataset.ytBlkCh || '',
    });
    return;
  }
  const wlBtn = e.target.closest('[data-yt-wl-id]');
  if (wlBtn) {
    e.stopPropagation();
    toggleYtWatchLater({
      id: wlBtn.dataset.ytWlId,
      title: wlBtn.dataset.ytWlTitle || '',
      channel: wlBtn.dataset.ytWlCh || '',
      channel_id: wlBtn.dataset.ytWlChid || '',
      channel_pfp: wlBtn.dataset.ytWlPfp || '',
      duration: wlBtn.dataset.ytWlDur || '',
      duration_secs: Number(wlBtn.dataset.ytWlDurs || 0),
    });
    return;
  }
  const chBtn = e.target.closest('[data-yt-ch-id]');
  if (chBtn) {
    e.stopPropagation();
    openYtChannel(chBtn.dataset.ytChId, chBtn.dataset.ytChName, chBtn.dataset.ytChPfp);
    return;
  }
  const chSearch = e.target.closest('[data-yt-ch-search]');
  if (chSearch) {
    e.stopPropagation();
    $('#yt-url').value = chSearch.dataset.ytChSearch;
    addYtUrl();
    return;
  }
  const del = e.target.closest('[data-yt-del]');
  if (del) {
    e.stopPropagation();
    const res = await api(`/api/yt/${encodeURIComponent(del.dataset.ytDel)}`, { method: 'DELETE' });
    state.youtube = res.videos || [];
    renderYtGrid();
    return;
  }
  const homeCard = e.target.closest('[data-yt-home-open]');
  if (homeCard) {
    const vid = homeCard.dataset.ytHomeOpen;
    const item = ytHomeItemMap.get(vid) || (state.youtube || []).find(x => x.id === vid);
    if (item) {
      openYtVideo({
        id: item.id, title: item.title, channel: item.channel,
        channel_id: item.channel_id, channel_pfp: item.channel_pfp,
        category: item.category || '', duration_secs: item.duration_secs || 0,
        has_subs: !!item.has_subs
      });
    }
    return;
  }
  const chCard = e.target.closest('[data-yt-ch-item]');
  if (chCard && ytChannelView) {
    const item = ytChannelView.items.find(x => x.id === chCard.dataset.ytChItem);
    if (item) openYtVideo({ id: item.id, title: item.title, channel: item.channel, channel_id: item.channel_id, channel_pfp: item.channel_pfp, category: item.category || '', has_subs: false });
    return;
  }
  const sCard = e.target.closest('[data-yt-search-item]');
  if (sCard) {
    const item = (ytSearchResults || []).find(x => x.id === sCard.dataset.ytSearchItem);
    if (item) openYtVideo({ id: item.id, title: item.title, channel: item.channel, channel_id: item.channel_id, channel_pfp: item.channel_pfp, category: item.category || '', has_subs: false });
    return;
  }
  const cCard = e.target.closest('[data-yt-custom-item]');
  if (cCard) {
    const meta = ytCustomTabCache.get(ytCat.slice(7));
    const item = (meta?.items || []).find(x => x.id === cCard.dataset.ytCustomItem);
    if (item) openYtVideo({ id: item.id, title: item.title, channel: item.channel, channel_id: item.channel_id, channel_pfp: item.channel_pfp, category: item.category || '', has_subs: false });
    return;
  }
  const wlCard = e.target.closest('[data-yt-wl-open]');
  if (wlCard) {
    const item = getYtWatchLater().find(x => x.id === wlCard.dataset.ytWlOpen);
    if (item) openYtVideo({ id: item.id, title: item.title, channel: item.channel, channel_id: item.channel_id, channel_pfp: item.channel_pfp, duration_secs: item.duration_secs, has_subs: false });
    return;
  }
  const subCard = e.target.closest('[data-yt-sub-item]');
  if (subCard && ytSubsFeedCache) {
    const item = (ytSubsFeedCache.items || []).find(x => x.id === subCard.dataset.ytSubItem);
    if (item) openYtVideo({ id: item.id, title: item.title, channel: item.channel, channel_id: item.channel_id, channel_pfp: item.channel_pfp, duration_secs: item.duration_secs, has_subs: false });
    return;
  }
  const feedCard = e.target.closest('[data-yt-feed]');
  if (feedCard) {
    const vid = feedCard.dataset.ytFeed;
    const slot = ytCatFeeds.get(ytCat);
    const item = (slot?.items || []).find(x => x.id === vid);
    if (item) openYtVideo({ id: item.id, title: item.title, channel: item.channel, channel_id: item.channel_id, channel_pfp: item.channel_pfp, category: item.category || '', has_subs: false });
    return;
  }
  const card = e.target.closest('[data-yt-open]');
  if (card) {
    const v = (state.youtube || []).find(x => x.id === card.dataset.ytOpen);
    if (v) openYtVideo(v);
  }
}
$('#yt-grid').addEventListener('click', handleYtBrowseClick);
$('#yt-home-stage').addEventListener('click', handleYtBrowseClick);
// Live hover preview playback delegation (desktop pointer hover -> smooth Liquid Glass + muted YouTube preview)
function bindYtHoverPreviewContainer(container) {
  if (!container) return;
  container.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const card = e.target.closest('.yt-card[data-yt-preview-vid]');
    if (!card) return;
    if (ytPrevCard && ytPrevCard !== card) stopYtCardPreview();
    scheduleYtCardPreview(card);
  });
  container.addEventListener('pointerout', e => {
    if (!ytPrevCard) return;
    const rel = e.relatedTarget;
    if (rel && ytPrevCard.contains(rel)) return;
    if (e.target.closest('.yt-card') === ytPrevCard) stopYtCardPreview();
  });
}
bindYtHoverPreviewContainer($('#yt-grid'));
bindYtHoverPreviewContainer($('#yt-home-stage'));

// Google PFP quick views
if ($('#yt-auth-pop')) {
  $('#yt-auth-pop').addEventListener('click', e => {
    const qv = e.target.closest('[data-yt-quick-view]');
    if (!qv) return;
    ytSearchResults = null;
    ytChannelView = null;
    ytCat = qv.dataset.ytQuickView;
    $('#yt-auth-pop').hidden = true;
    renderYtGrid();
  });
}
$('#yt-next-toggle').onclick = () => { ytNextOpen = !ytNextOpen; renderYtNextStrip(); };
function handleRelatedCardClick(e) {
  const chip = e.target.closest('[data-yt-rail-chip]');
  if (chip) {
    ytRailChip = chip.dataset.ytRailChip || 'all';
    renderYtNextStrip();
    return;
  }
  const scrollBtn = e.target.closest('[data-yt-rail-scroll]');
  if (scrollBtn) {
    const chRow = $('#yt-rail-chips');
    if (chRow) {
      const atEnd = chRow.scrollLeft + chRow.clientWidth >= chRow.scrollWidth - 8;
      chRow.scrollBy({ left: atEnd ? -chRow.scrollWidth : 180, behavior: 'smooth' });
    }
    return;
  }
  const card = e.target.closest('[data-yt-rel]');
  if (!card) return;
  const item = ytRelatedItems.find(x => x.id === card.dataset.ytRel);
  if (item) {
    ytNextOpen = false;
    openYtVideo({ id: item.id, title: item.title, channel: item.channel, channel_id: item.channel_id, channel_pfp: item.channel_pfp, has_subs: false });
  }
}
$('#yt-next-strip').addEventListener('click', handleRelatedCardClick);
$('#yt-side-rail').addEventListener('click', handleRelatedCardClick);
if ('IntersectionObserver' in window) {
  const ytIo = new IntersectionObserver(entries => {
    if (curTab === 'yt' && entries.some(en => en.isIntersecting)) loadMoreYt();
  }, { rootMargin: '260px 0px' });
  ytIo.observe($('#yt-sentinel'));
}
$('#yt-back').onclick = () => {
  closeDictPop(false);
  closeSubGearPop();
  clearYtMedia();
  pipDismissedKey = '';
  renderDock();
  ytChannelView = null;
  setTab('yt');
};
async function animateYtModeTransition(toAudio) {
  const myGen = ++modeAnimGen;
  const stale = () => myGen !== modeAnimGen;

  const vyt = $('#v-yt-play');
  const mainCol = $('#v-yt-play .yt-play-main');
  const sc = $('#yt-scroll');
  const feed = $('#yt-feed');
  const stageWrap = $('#v-yt-play .yt-stage-wrap');
  const traceWrap = $('#yt-trace-wrap');
  const dock = $('#dock');

  ytAudioOnly = toAudio;
  if (ytAudioOnly) ytSubsOn = true;

  if (!vyt || !mainCol || !sc || !feed || !stageWrap || curTab !== 'yt-play' || window.innerWidth <= 680 || isTouchMobile()) {
    modeTransitioning = false;
    updateYtHeadUI();
    renderDock();
    return;
  }

  modeTransitioning = true;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  const DUR = 360;
  const rail = $('#yt-side-rail');

  const clearInline = () => {
    stageWrap.classList.remove('flip-vid');
    stageWrap.getAnimations().forEach(a => a.cancel());
    stageWrap.style.left = '';
    stageWrap.style.top = '';
    stageWrap.style.width = '';
    stageWrap.style.height = '';
    stageWrap.style.clipPath = '';
    stageWrap.style.webkitClipPath = '';
    stageWrap.style.transform = '';
    stageWrap.style.opacity = '';
    mainCol.getAnimations().forEach(a => a.cancel());
    mainCol.style.transform = '';
    if (rail) {
      rail.getAnimations().forEach(a => a.cancel());
      rail.style.position = '';
      rail.style.left = '';
      rail.style.top = '';
      rail.style.width = '';
      rail.style.height = '';
      rail.style.zIndex = '';
      rail.style.display = '';
      rail.style.transform = '';
      rail.style.opacity = '';
      rail.style.pointerEvents = '';
    }
    sc.getAnimations().forEach(a => a.cancel());
    sc.style.transform = '';
    sc.style.opacity = '';
    sc.style.clipPath = '';
    sc.style.webkitClipPath = '';
    vyt.classList.remove('rail-out');
  };

  try {
    const rMain0 = mainCol.getBoundingClientRect();
    const curRow0 = $('#yt-feed .sub-row.cur') || $('#yt-feed .sub-row:not(.submerged)');
    const rCur0 = curRow0 ? curRow0.getBoundingClientRect() : null;

    if (!toAudio) {
      // ================= IMMERSIONTUBE AUDIO -> VIDEO (ONE UNIFIED CRISP MOTION, CONSTANT SIZE, ZERO BLUR) =================
      if (dock) dock.classList.add('dock-out');
      document.body.classList.remove('has-dock');

      // Clear any Audio inline depth blur/opacity before switching so rows stay razor sharp
      feed.querySelectorAll('.sub-row').forEach(r => {
        r.style.removeProperty('--depth-s');
        r.style.removeProperty('--depth-b');
        r.style.removeProperty('--depth-o');
        r.style.filter = '';
        r.style.opacity = '';
      });

      updateYtHeadUI();
      sc.scrollTop = 0;
      updateYtWaterfallDepth();

      const rMain1 = mainCol.getBoundingClientRect();
      const curRow1 = $('#yt-feed .sub-row.cur') || $('#yt-feed .sub-row:not(.submerged)');
      const rCur1 = curRow1 ? curRow1.getBoundingClientRect() : null;
      const dx = Math.round(rMain0.left - rMain1.left);
      const dy = (rCur0 && rCur1) ? Math.max(-140, Math.min(140, Math.round(rCur0.top - rCur1.top))) : 0;

      const anims = [
        animEl(stageWrap, [
          { clipPath: 'inset(0px 0px 100% 0px)', opacity: 0.01 },
          { clipPath: 'inset(0px 0px 0px 0px)', opacity: 1 }
        ], DUR, EASE)
      ];
      if (Math.abs(dx) > 1) {
        anims.push(animEl(mainCol, [
          { transform: `translate3d(${dx}px,0,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (Math.abs(dy) > 1) {
        anims.push(animEl(sc, [
          { transform: `translate3d(0,${dy}px,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (rail && !vyt.classList.contains('rail-hidden')) {
        anims.push(animEl(rail, [
          { transform: 'translate3d(0,-12px,0)', opacity: 0 },
          { transform: 'translate3d(0,0,0)', opacity: 1 }
        ], DUR, EASE));
      }
      feed.querySelectorAll('.sub-row.past:not(.submerged)').forEach(r => {
        anims.push(animEl(r, [{ opacity: 0 }, { opacity: r.style.opacity || '1' }], DUR, EASE));
      });

      await Promise.all(anims);
      if (stale()) return clearInline();
      clearInline();
      modeTransitioning = false;
      renderDock();
    } else {
      // ================= IMMERSIONTUBE VIDEO -> AUDIO (ONE UNIFIED CRISP MOTION, CONSTANT SIZE, ZERO BLUR) =================
      const rVid0 = stageWrap.getBoundingClientRect();
      const rRail0 = (rail && !vyt.classList.contains('rail-hidden')) ? rail.getBoundingClientRect() : null;

      // Pin live YouTube stage & rail at exact sizes so nothing jumps or reloads while collapsing out
      stageWrap.classList.add('flip-vid');
      stageWrap.style.left = rVid0.left + 'px';
      stageWrap.style.top = rVid0.top + 'px';
      stageWrap.style.width = rVid0.width + 'px';
      stageWrap.style.height = rVid0.height + 'px';
      if (rRail0 && rRail0.width > 1) {
        rail.style.position = 'fixed';
        rail.style.left = rRail0.left + 'px';
        rail.style.top = rRail0.top + 'px';
        rail.style.width = rRail0.width + 'px';
        rail.style.height = rRail0.height + 'px';
        rail.style.zIndex = '45';
        rail.style.display = 'flex';
        rail.style.pointerEvents = 'none';
      }

      // Switch directly to Audio layout (bottom-to-top subtitles, centered same-width column)
      updateYtHeadUI();
      feed.querySelectorAll('.sub-row').forEach(r => { r.style.opacity = ''; r.style.filter = ''; });
      scrollYtToBottom(false);

      const rMain1 = mainCol.getBoundingClientRect();
      const curRow1 = $('#yt-feed .sub-row.cur') || $('#yt-feed .sub-row:not(.submerged)');
      const rCur1 = curRow1 ? curRow1.getBoundingClientRect() : null;
      const dx = Math.round(rMain0.left - rMain1.left);
      const dy = (rCur0 && rCur1) ? Math.max(-140, Math.min(140, Math.round(rCur0.top - rCur1.top))) : 0;

      const anims = [
        animEl(stageWrap, [
          { transform: 'translate3d(0,0,0)', clipPath: 'inset(0px 0px 0px 0px)', opacity: 1 },
          { transform: `translate3d(${-dx}px,0,0)`, clipPath: 'inset(0px 0px 100% 0px)', opacity: 0 }
        ], DUR, EASE)
      ];
      if (Math.abs(dx) > 1) {
        anims.push(animEl(mainCol, [
          { transform: `translate3d(${dx}px,0,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (Math.abs(dy) > 1) {
        anims.push(animEl(sc, [
          { transform: `translate3d(0,${dy}px,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (rRail0 && rRail0.width > 1) {
        anims.push(animEl(rail, [
          { transform: 'translate3d(0,0,0)', opacity: 1 },
          { transform: 'translate3d(0,-12px,0)', opacity: 0 }
        ], DUR, EASE));
      }
      feed.querySelectorAll('.sub-row.past:not(.submerged)').forEach(r => {
        anims.push(animEl(r, [{ opacity: 0 }, { opacity: '1' }], DUR, EASE));
      });

      await Promise.all(anims);
      if (stale()) return clearInline();

      clearInline();
      modeTransitioning = false;
      ytCamInited = false;
      ytUserAtBottom = true;
      ensureYtCameraRunning();
      renderDock();
    }
  } catch {
    clearInline();
    modeTransitioning = false;
    updateYtHeadUI();
    renderDock();
  }
}

async function toggleYtRail() {
  if (modeTransitioning) return;
  const vyt = $('#v-yt-play');
  const stage = $('#yt-stage-fs');
  const trace = $('#yt-trace-wrap');
  const sc = $('#yt-scroll');
  const nextRailOn = !ytRailOn;

  if (!vyt || !stage || ytAudioOnly || curTab !== 'yt-play') {
    ytRailOn = nextRailOn;
    updateYtHeadUI();
    if (typeof syncPlayerPaneRailHidden === 'function') syncPlayerPaneRailHidden('yt', !ytRailOn);
    return;
  }

  modeTransitioning = true;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  try {
    const rStage0 = stage.getBoundingClientRect();
    const rTrace0 = (trace && !trace.hidden && !vyt.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    if (!nextRailOn) {
      vyt.classList.add('rail-out');
      await waitMs(220);
    }

    ytRailOn = nextRailOn;
    if (nextRailOn) vyt.classList.add('rail-out');
    updateYtHeadUI();
    if (typeof syncPlayerPaneRailHidden === 'function') syncPlayerPaneRailHidden('yt', !ytRailOn);

    const rStage1 = stage.getBoundingClientRect();
    const rTrace1 = (trace && !trace.hidden && !vyt.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    const dxS = rStage0.left - rStage1.left;
    const dyS = rStage0.top - rStage1.top;
    const sxS = rStage1.width > 1 ? rStage0.width / rStage1.width : 1;
    const syS = rStage1.height > 1 ? rStage0.height / rStage1.height : 1;

    const anims = [
      animEl(stage, [
        { transformOrigin: 'top left', transform: `translate(${dxS}px,${dyS}px) scale(${sxS},${syS})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scale(1,1)' }
      ], 440, EASE)
    ];
    if (trace && rTrace0 && rTrace1) {
      const dxT = rTrace0.left - rTrace1.left;
      const dyT = rTrace0.top - rTrace1.top;
      const sxT = rTrace1.width > 1 ? rTrace0.width / rTrace1.width : 1;
      anims.push(animEl(trace, [
        { transformOrigin: 'top left', transform: `translate(${dxT}px,${dyT}px) scaleX(${sxT})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scaleX(1)' }
      ], 440, EASE));
    }
    if (nextRailOn) requestAnimationFrame(() => vyt.classList.remove('rail-out'));
    await Promise.all(anims);
  } finally {
    stage.getAnimations().forEach(a => a.cancel());
    if (trace) trace.getAnimations().forEach(a => a.cancel());
    if (sc) sc.getAnimations().forEach(a => a.cancel());
    vyt.classList.remove('rail-out');
    modeTransitioning = false;
  }
}

if ($('#yt-subs-toggle')) $('#yt-subs-toggle').onclick = toggleYtSubs;
if ($('#yc-cc')) $('#yc-cc').onclick = e => { e.stopPropagation(); toggleYtSubs(); };
if ($('#yc-theatre')) $('#yc-theatre').onclick = e => { e.stopPropagation(); toggleYtRail(); };

// Unified Subtitle Settings Gear Popover (contained strictly inside the video playback box & fullscreen!)
function getSubGearHostStage() {
  const fsEl = typeof getActiveFsEl === 'function' ? getActiveFsEl() : null;
  if (fsEl) return fsEl;
  // On mobile portrait (<= 680px), mount popovers as spacious viewport bottom sheets instead of clipping inside the 208px video box!
  if (window.innerWidth <= 680) return null;
  if (curTab === 'subs' && !localAudioOnly && isVideoFilename(currentTrack?.ep?.filename)) {
    return $('#local-vid-wrap');
  }
  if (curTab === 'yt-play' && !ytAudioOnly) {
    return $('#yt-stage-fs');
  }
  return null;
}
function syncSubGearMount() {
  const pop = $('#sub-gear-pop');
  if (!pop) return;
  const host = getSubGearHostStage();
  if (host) {
    if (pop.parentElement !== host) host.appendChild(pop);
    pop.classList.add('in-stage');
  } else {
    if (pop.parentElement !== document.body) document.body.appendChild(pop);
    pop.classList.remove('in-stage');
  }
  $('#local-vid-wrap')?.classList.toggle('gear-open', !pop.hidden && pop.parentElement === $('#local-vid-wrap'));
  $('#yt-stage-fs')?.classList.toggle('gear-open', !pop.hidden && pop.parentElement === $('#yt-stage-fs'));
  syncMobileBackdrop();
}
function closeSubGearPop() {
  const pop = $('#sub-gear-pop');
  if (!pop) return;
  pop.hidden = true;
  $('#local-vid-wrap')?.classList.remove('gear-open');
  $('#yt-stage-fs')?.classList.remove('gear-open');
  syncMobileBackdrop();
}
function toggleSubGearPop(anchorEl) {
  const pop = $('#sub-gear-pop');
  if (!pop) return;
  const opening = pop.hidden;
  if (opening) {
    if (typeof closeSubEpPop === 'function') closeSubEpPop();
    syncSubGearMount();
    const isFromTop = !!(anchorEl && (anchorEl.closest('.fs-hud') || anchorEl.closest('.sub-head')));
    pop.classList.toggle('from-top', isFromTop);
    pop.hidden = false;
    if (typeof activateSubModePrefs === 'function') activateSubModePrefs(getActiveSubMode(), false);
    else applyUserPrefs(false);
    $('#sg-trace-sw')?.classList.toggle('on', fsTraceOn);
    const off = curTab === 'yt-play' ? ytOffset : subOffset;
    $('#sg-off-val').textContent = `${off > 0 ? '+' : ''}${off.toFixed(1)}s`;
    $('#local-vid-wrap')?.classList.toggle('gear-open', pop.parentElement === $('#local-vid-wrap'));
    $('#yt-stage-fs')?.classList.toggle('gear-open', pop.parentElement === $('#yt-stage-fs'));
    if (getActiveFsEl()) bumpFsHud(true);
    else if (pop.parentElement === $('#local-vid-wrap')) bumpLocalCinemaBar(true);
    else if (pop.parentElement === $('#yt-stage-fs')) bumpYtCinemaBar(true);
    syncMobileBackdrop();
  } else {
    closeSubGearPop();
  }
}
function handlePrefControlClick(e) {
  const traceSw = e.target.closest('[data-action="toggle-trace"]');
  if (traceSw) {
    toggleFsTrace();
    return true;
  }
  const wtBtn = e.target.closest('.sg-wt-btn[data-sub-weight]');
  if (wtBtn) {
    userPrefs.sub_font_weight = Number(wtBtn.dataset.subWeight) || 500;
    applyUserPrefs(false);
    persistUserPrefs();
    return true;
  }
  const starBtn = e.target.closest('.sg-star-btn[data-star-pref]');
  if (starBtn) {
    const k = starBtn.dataset.starPref;
    userPrefs[k] = userPrefs[k] === false;
    applyUserPrefs(false);
    refreshVocabHighlights();
    persistUserPrefs();
    return true;
  }
  const sw = e.target.closest('.sw[data-pref]');
  if (!sw) return false;
  const k = sw.dataset.pref;
  const curVal = (k === 'sub_satin_on' || k === 'show_trace' || k === 'show_grammar_underlines' || k === 'show_learning_hl') ? (userPrefs[k] !== false) : !!userPrefs[k];
  userPrefs[k] = !curVal;
  applyUserPrefs(k === 'reveal_all_lines');
  if (k === 'auto_scroll' && userPrefs.auto_scroll) {
    if (curTab === 'subs') scrollSubsToBottom(true);
    if (curTab === 'yt-play') { ytUserAtTop = true; applyYtCueStates(true); }
  }
  persistUserPrefs();
  return true;
}
if ($('#sub-gear-pop')) {
  $('#sub-gear-pop').addEventListener('click', e => {
    if (e.target.closest('[data-close-gear]')) { e.stopPropagation(); closeSubGearPop(); return; }
    handlePrefControlClick(e);
    e.stopPropagation();
  });
  $('#sub-gear-pop').addEventListener('pointerdown', e => e.stopPropagation());
}
if ($('#yt-sub-gear')) $('#yt-sub-gear').onclick = e => { e.stopPropagation(); toggleSubGearPop(e.currentTarget); };
if ($('#sub-gear')) $('#sub-gear').onclick = e => { e.stopPropagation(); toggleSubGearPop(e.currentTarget); };
if ($('#lc-gear')) $('#lc-gear').onclick = e => { e.stopPropagation(); toggleSubGearPop(e.currentTarget); };
if ($('#yc-gear')) $('#yc-gear').onclick = e => { e.stopPropagation(); toggleSubGearPop(e.currentTarget); };
if ($('#lc-eps')) $('#lc-eps').onclick = e => { e.stopPropagation(); toggleSubEpPop(e.currentTarget); };
if ($('#lc-next-ep')) $('#lc-next-ep').onclick = e => { e.stopPropagation(); playNextLocalEpisode(); };
if ($('#sub-ep-pop')) {
  $('#sub-ep-pop').addEventListener('click', e => e.stopPropagation());
  $('#sub-ep-pop').addEventListener('pointerdown', e => e.stopPropagation());
}
document.addEventListener('click', e => {
  const gp = $('#sub-gear-pop');
  if (gp && !gp.hidden && !gp.contains(e.target) && !e.target.closest('#yt-sub-gear,#sub-gear,#lc-gear,#yc-gear,[data-fs-gear]')) {
    closeSubGearPop();
  }
  const ep = $('#sub-ep-pop');
  if (ep && !ep.hidden && !ep.contains(e.target) && !e.target.closest('#lc-eps,#sub-eps-btn,[data-fs-eps]')) {
    closeSubEpPop();
  }
});
window.addEventListener('resize', () => {
  if (typeof syncMobileFsRotation === 'function') syncMobileFsRotation();
  if (curTab === 'subs') syncLocalHeadMount(!localAudioOnly && isVideoFilename(currentTrack?.ep?.filename));
  if (curTab === 'yt-play') syncYtHeadMount(!ytAudioOnly);
  if (curTab === 'subs' || curTab === 'yt-play') syncSubGearMount();
  if (!$('#mini-pip')?.hidden) applyPipPos();
  syncMobileBackdrop();
}, { passive: true });
$('#sg-size').oninput = e => {
  userPrefs.sub_font_size = Number(e.target.value) || 20;
  applyUserPrefs(false);
  persistUserPrefs();
};
{
  const setSubHeight = (val, syncAll = false) => {
    userPrefs.sub_height_pct = Math.max(0, Math.min(75, Math.round(Number(val) || 0)));
    applyUserPrefs(false);
    persistUserPrefs(syncAll ? { syncAllModes: true } : null);
  };
  const endSubHeightDrag = () => document.body.classList.remove('sub-height-dragging');
  window.addEventListener('pointerup', endSubHeightDrag, { passive: true });
  window.addEventListener('pointercancel', endSubHeightDrag, { passive: true });
  ['#sg-sub-height', '#s-sub-height'].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    const isGlobal = sel === '#s-sub-height';
    const onH = e => setSubHeight(e.target.value, isGlobal);
    el.oninput = onH;
    el.onchange = onH;
    el.ondblclick = () => setSubHeight(0, isGlobal);
    el.addEventListener('pointerdown', () => document.body.classList.add('sub-height-dragging'), { passive: true });
  });
  ['#sg-sub-height-val', '#s-sub-height-val'].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    const isGlobal = sel === '#s-sub-height-val';
    el.onclick = e => {
      e.stopPropagation();
      if ((Number(userPrefs.sub_height_pct) || 0) !== 0) setSubHeight(0, isGlobal);
    };
  });
}
if ($('#sg-satin-depth')) {
  const onSatinDepth = e => {
    userPrefs.sub_satin_depth = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    applyUserPrefs(false);
    persistUserPrefs();
  };
  $('#sg-satin-depth').oninput = onSatinDepth;
  $('#sg-satin-depth').onchange = onSatinDepth;
}
if ($('#sg-satin-spread')) {
  const onSatinSpread = e => {
    userPrefs.sub_satin_spread = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    applyUserPrefs(false);
    persistUserPrefs();
  };
  $('#sg-satin-spread').oninput = onSatinSpread;
  $('#sg-satin-spread').onchange = onSatinSpread;
}
if ($('#sg-stroke-size')) {
  const onStrokeSize = e => {
    userPrefs.sub_stroke_size = Math.max(0.4, Math.min(4.0, Number(e.target.value) || 1.2));
    applyUserPrefs(false);
    persistUserPrefs();
  };
  $('#sg-stroke-size').oninput = onStrokeSize;
  $('#sg-stroke-size').onchange = onStrokeSize;
}
$('#s-font-size').oninput = e => {
  userPrefs.sub_font_size = Number(e.target.value) || 20;
  applyUserPrefs(false);
  persistUserPrefs({ syncAllModes: true });
};
$$('[data-font-family-sel]').forEach(sel => {
  sel.onchange = e => {
    userPrefs.sub_font_family = e.target.value || 'gothic';
    applyUserPrefs(false);
    persistUserPrefs(sel.id === 's-font-family' ? { syncAllModes: true } : null);
  };
});
function applyLiveSubOffsetDelta(delta) {
  if (curTab === 'yt-play') {
    ytOffset = delta === null ? 0 : Math.round((ytOffset + delta) * 10) / 10;
    if (ytCurrentVideo?.id) {
      saveTrackOffset(`sango.ytoff.v1.${ytCurrentVideo.id}`, ytOffset);
      if (typeof persistPlatformTrackOffset === 'function') {
        persistPlatformTrackOffset('yt', ytCurrentVideo.id, ytOffset, delta === null);
      }
    }
    updateYtHeadUI();
    syncYtSubtitles(true);
    if (typeof updateSubChainUI === 'function') updateSubChainUI('youtube');
  } else {
    subOffset = delta === null ? 0 : Math.round((subOffset + delta) * 10) / 10;
    if (currentTrack?.anime?.id && currentTrack?.ep?.id) {
      saveTrackOffset(`sango.suboff.v1.${currentTrack.anime.id}/${currentTrack.ep.id}`, subOffset);
      if (typeof persistPlatformTrackOffset === 'function') {
        persistPlatformTrackOffset(currentTrack.anime.id, currentTrack.ep.id, subOffset, delta === null);
      }
    }
    updateSubHeadUI();
    syncSubtitleToAudio(true);
    if (typeof updateSubChainUI === 'function') updateSubChainUI('anime');
  }
  const off = curTab === 'yt-play' ? ytOffset : subOffset;
  if ($('#sg-off-val')) $('#sg-off-val').textContent = `${off > 0 ? '+' : ''}${off.toFixed(1)}s`;
}

// Ctrl + ←/→ or Shift + ←/→: snap previous (-1) or next (+1) subtitle directly to current playhead!
function snapSubtitleToPlayhead(dir) {
  const isYt = activeMediaSource === 'yt'
    ? (typeof ytCues !== 'undefined' && ytCues.length > 0)
    : (curTab === 'yt-play' && typeof ytCues !== 'undefined' && ytCues.length > 0);
  const cues = isYt ? (typeof ytCues !== 'undefined' ? ytCues : []) : (typeof subCues !== 'undefined' ? subCues : []);
  if (!cues || !cues.length) return false;
  const playhead = isYt ? (Number(ytAdapter.getTime()) || 0) : (Number(audio.currentTime) || 0);
  const curOff = Number(isYt ? ytOffset : subOffset) || 0;
  const tSub = playhead + curOff;

  let activeIdx = -1;
  let lastPastIdx = -1;
  let firstFutureIdx = -1;
  for (let i = 0; i < cues.length; i++) {
    const s = Number(cues[i].start) || 0;
    const e = (Number(cues[i].end) > s) ? Number(cues[i].end) : (s + 2.5);
    if (s > tSub + 0.04) {
      firstFutureIdx = i;
      break;
    }
    if (tSub >= s - 0.04 && tSub <= e + 0.04) {
      activeIdx = i;
    }
    if (s < tSub - 0.02) lastPastIdx = i;
  }

  let targetIdx = dir < 0
    ? (activeIdx >= 0 ? activeIdx - 1 : lastPastIdx)
    : (activeIdx >= 0 ? activeIdx + 1 : firstFutureIdx);
  // Skip cues sharing the exact same start timestamp as tSub so every press moves timing cleanly
  while (targetIdx >= 0 && targetIdx < cues.length && Math.abs((Number(cues[targetIdx].start) || 0) - tSub) < 0.02) {
    targetIdx += dir < 0 ? -1 : 1;
  }
  if (targetIdx < 0 || targetIdx >= cues.length) {
    toast(dir < 0 ? 'Already at the first subtitle' : 'Already at the last subtitle');
    return false;
  }

  const targetCue = cues[targetIdx];
  const nextOff = Math.round(((Number(targetCue.start) || 0) - playhead) * 100) / 100;
  if (isYt) {
    ytOffset = nextOff;
    if (ytCurrentVideo?.id) {
      saveTrackOffset(`sango.ytoff.v1.${ytCurrentVideo.id}`, ytOffset);
      if (typeof persistPlatformTrackOffset === 'function') {
        persistPlatformTrackOffset('yt', ytCurrentVideo.id, ytOffset, true);
      }
    }
    updateYtHeadUI();
    syncYtSubtitles(true);
    if (typeof syncStageSubDock === 'function') syncStageSubDock(true, true);
    if (typeof updateSubChainUI === 'function') updateSubChainUI('youtube');
  } else {
    subOffset = nextOff;
    if (currentTrack?.anime?.id && currentTrack?.ep?.id) {
      saveTrackOffset(`sango.suboff.v1.${currentTrack.anime.id}/${currentTrack.ep.id}`, subOffset);
      if (typeof persistPlatformTrackOffset === 'function') {
        persistPlatformTrackOffset(currentTrack.anime.id, currentTrack.ep.id, subOffset, true);
      }
    }
    updateSubHeadUI();
    syncSubtitleToAudio(true);
    if (typeof syncStageSubDock === 'function') syncStageSubDock(false, true);
    if (typeof updateSubChainUI === 'function') updateSubChainUI('anime');
  }
  if (typeof syncFullscreenOverlay === 'function') syncFullscreenOverlay();
  if ($('#sg-off-val')) $('#sg-off-val').textContent = `${nextOff > 0 ? '+' : ''}${nextOff.toFixed(1)}s`;
  const preview = String(targetCue.text || '').replace(/\s+/g, ' ').trim().slice(0, 26);
  toast(`⏱ Synced ${dir < 0 ? 'prev' : 'next'} sub (${nextOff > 0 ? '+' : ''}${nextOff.toFixed(1)}s)${preview ? ` · ${preview}` : ''}`);
  return true;
}
$('#sg-off-m').onclick = () => applyLiveSubOffsetDelta(-0.5);
$('#sg-off-p').onclick = () => applyLiveSubOffsetDelta(+0.5);
if ($('#sg-off-val')) {
  $('#sg-off-val').style.cursor = 'pointer';
  $('#sg-off-val').title = 'Click to reset subtitle sync to 0.0s';
  $('#sg-off-val').onclick = () => applyLiveSubOffsetDelta(null);
}
document.addEventListener('click', e => {
  // Handled directly inside #sub-gear-pop before stopPropagation(); handle Settings page & other surfaces here!
  if ($('#sub-gear-pop')?.contains(e.target)) return;
  handlePrefControlClick(e);
});
if ($('#yt-jump-bottom')) $('#yt-jump-bottom').onclick = () => scrollYtToBottom(true);
$('#yt-scroll').addEventListener('wheel', e => {
  if (!ytAutoScroll) return;
  if (!ytAudioOnly) {
    const sc = $('#yt-scroll');
    if (e.deltaY > 0) {
      ytUserAtTop = false;
      if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = !(curTab === 'yt-play' && sc.scrollTop > 40);
    } else if (e.deltaY < 0 && sc.scrollTop + e.deltaY <= 4) {
      ytUserAtTop = true;
      if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = true;
    }
    return;
  }
  if (e.deltaY < 0) {
    ytUserAtBottom = false;
    if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = !(curTab === 'yt-play');
  } else if (e.deltaY > 0 && !ytUserAtBottom) {
    const target = computeContinuousYtTargetY();
    if (target !== null && $('#yt-scroll').scrollTop + e.deltaY >= target - 120) {
      ytUserAtBottom = true;
      ytCamY = $('#yt-scroll').scrollTop;
      ytCamInited = true;
      if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = true;
      ensureYtCameraRunning();
    }
  }
}, { passive: true });
$('#yt-scroll').addEventListener('scroll', () => {
  const sc = $('#yt-scroll');
  if (ytAudioOnly) {
    updateYtDepthOptics();
    if (isYtCamScrolling) return;
    ytCamY = sc.scrollTop;
    ytCamInited = true;
    if (!ytAutoScroll) return;
    const target = computeContinuousYtTargetY();
    if (target !== null) {
      if (sc.scrollTop < target - 110) ytUserAtBottom = false;
      else if (sc.scrollTop >= target - 100) { ytUserAtBottom = true; ensureYtCameraRunning(); }
      if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = !(curTab === 'yt-play' && !ytUserAtBottom);
    }
    return;
  }
  const top = sc.scrollTop;
  if (top > 4) ytUserAtTop = false;
  else ytUserAtTop = true;
  if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = !(curTab === 'yt-play' && top > 36);
  updateYtWaterfallDepth();
}, { passive: true });
const ytFeedEl = $('#yt-feed');
ytFeedEl.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  shiftHeld = !!e.shiftKey;
  const tok = e.target.closest('.tok');
  if (tok) { hoveredTokEl = tok; if (e.shiftKey || shiftHeld) openDictPop(tok, e); }
});
ytFeedEl.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const tok = e.target.closest('.tok');
  if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
  if (tok && hoveredTokEl === tok) { hoveredTokEl = null; if (popOpen) scheduleCloseDictPop(); }
});
ytFeedEl.addEventListener('click', e => {
  const chainChk = e.target.closest('[data-chain-cue]');
  if (chainChk) {
    e.stopPropagation();
    toggleSubChainCue('youtube', +chainChk.dataset.chainCue, !!e.shiftKey);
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
    mineSubtitleCue('youtube', +mineBtn.dataset.mineCue, mineBtn);
    return;
  }
  const tok = e.target.closest('.tok');
  if (tok) {
    if (typeof hasActiveTextSelection === 'function' && hasActiveTextSelection()) return;
    if (tok.dataset.annot === '1') return;
    e.stopPropagation();
    const w = tok.dataset.word;
    const curSt = getWordStatus(w, tok.dataset.autoign === '1');
    if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
    setWordStatus(w, 'known');
    return;
  }
  if (typeof hasActiveTextSelection === 'function' && hasActiveTextSelection()) return;
  // Clicking anywhere on the subtitle row (including left/right margins outside the text box) moves playback straight to it!
  const row = e.target.closest('.sub-row[data-sub-idx]');
  if (row) {
    const idx = +row.dataset.subIdx;
    const cue = ytCues[idx];
    if (cue) {
      const wasReplay = idx <= Math.max(ytCueIdx, ytMaxSeen);
      const cueDur = Math.max(0.05, (cue.end || cue.start + 1) - cue.start);
      const nudge = Math.min(0.02, Math.max(0.005, cueDur * 0.25));
      ytAdapter.seek(Math.max(0, cue.start - ytOffset + nudge));
      closeDictPop(false);
      ytCueIdx = idx;
      syncYtSubtitles(true);
      ytCueIdx = idx;
      if (wasReplay && ytCurrentVideo?.id) {
        const now = Date.now();
        const rKey = `yt/${ytCurrentVideo.id}#${idx}`;
        if (rKey !== ytAttnState.lastReplayKey || now - ytAttnState.lastReplayMs >= 1500) {
          ytAttnState.lastReplayKey = rKey;
          ytAttnState.lastReplayMs = now;
          emitYtAttentionCue('replay', cue, ytAdapter.isPlaying());
        }
      }
    }
  }
});

