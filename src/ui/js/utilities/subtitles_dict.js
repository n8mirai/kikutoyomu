/* ================= Zero-Flash Incremental Top-Down Subtitles ================= */
let lastNonSubTab = 'anime';
let subCues = [];
let subCueIdx = -1;
let subMaxSeen = -1;
let subRenderedCount = 0;
let subOffset = 0;
let subRevealAll = false;
let subAutoPause = true;
let subAutoScroll = true;
let subGenerating = false;
let pingedCues = new Set();
let userAtBottom = true;
let progScrollUntil = 0;
let subCamY = 0;
let subCamInited = false;
let subCamRaf = 0;
let subCamLastMs = 0;
let isCamScrolling = false;
const SUB_ACTIVE_PAUSE_MS = 2200; // Pause auto-scroll while actively using the app!

// Yomitan-style Shift+Hover Popout Dictionary state
let shiftHeld = false;
let hoveredTokEl = null;
let popOpen = false;
let popWord = '';
let popCtx = '';
let popAnchorEl = null;
let popData = null;
let popExpanded = false;
let popMonoIdx = -1;
let popMonoDictsOpen = false;
let popEnRevealed = false;
const popHistoryStack = []; // Breadcrumb stack for nested word drill-downs
let popCharOff = 0;

// Nested Sub-Lookup Popup (#dict-sub-pop) state — opens on Click or Shift+Hover inside monolingual defs
let subPopOpen = false;
let subPopWord = '';
let subPopData = null;
let subPopAnchorEl = null;
let subPopPinned = false;
let subPopMonoIdx = -1;
let subPopMonoDictsOpen = false;
let subPopEnRevealed = false;
let subPopExpanded = false;
let subPopSent = '';
let hoveredMonoTokEl = null;
let subPopHoverTimer = 0;
let subPopCloseTimer = 0;
let subPopSeq = 0;
const subDictCache = new Map();
let lastPointerX = 0;
let lastPointerY = 0;
let popCloseTimer = 0;
let pausedByDict = false;
const dictClientCache = new Map();
const dictCtxClientCache = new Map();
let popMeta = null;
let popCtxTimer = 0;
let popCtxAbort = null;
let popLookupSeq = 0;

// Ephemeral Unrolling Synopsis Scroll state (stage: 0 = 1-line trace, 1 = Episode, 2 = Series)
let synData = null;
let synBeatIdx = -1;
let synStage = 0;
let synGenerating = false;

// Word Map & Series Frequency Statistics state
let wmAnimeId = null;
let wmEpisodeId = null;
let wmScope = 'all';   // 'ep' | 'all'
let wmFilter = 'all';  // 'all' | 'unknown' | 'learning' | 'known'
let wmReturnTab = 'anime';
let wmEntries = [];    // [{ word, count, ctx }]
const seriesFreqCache = new Map();    // animeId -> { byWord, totalTypes, totalTokens, files, meanLog, stdLog, lines }
const seriesFreqInflight = new Map(); // animeId -> Promise

function applyTheme(name) {
  const t = name || 'split-flame';
  if (t === 'split-flame') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  $$('#theme-row .swatch').forEach(b => b.classList.toggle('on', b.dataset.theme === t));
  try { localStorage.setItem('kiku.theme', t); } catch (e) {}
  if (typeof renderArenaView === 'function' && typeof arenaData !== 'undefined' && arenaData && curTab === 'profile' && typeof profFold !== 'undefined' && profFold === 'arena') {
    renderArenaView();
  }
}

function getAnime(id) { return state.library.find(a => a.id === id); }
function getEpisode(aid, eid) { const a = getAnime(aid); return a ? a.episodes.find(e => e.id === eid) : null; }
function coverUrl(a) { return a && a.has_cover ? `/cover/${encodeURIComponent(a.id)}?v=2` : ''; }
function sessionUnackedSecsForSession(sid = sessionId) {
  if (!Array.isArray(sessionPendingIntervals) || !sessionPendingIntervals.length) return 0;
  let sum = 0;
  for (const iv of sessionPendingIntervals) {
    if (!iv) continue;
    if (sid && iv.session_id !== sid) continue;
    sum += Number(iv.seconds) || 0;
  }
  return sum;
}
function currentSessionSecs() {
  if (!sessionActive) return 0;
  return Math.max(0, Math.floor(sessionUnackedSecsForSession(sessionId) + sessionAccruedSecs));
}
function tickSessionAccumulator(liveActive, paused) {
  if (!liveActive || paused) {
    sessionLastTickMs = 0;
    sessionLastMediaPos = -1;
    return;
  }
  const now = Date.now();
  const mediaPos = ytSessionRunning
    ? (typeof ytAdapter !== 'undefined' && ytAdapter ? safeFinitePos(ytAdapter.getTime()) : -1)
    : safeFinitePos(audio.currentTime);
  if (!sessionLastTickMs) {
    sessionLastTickMs = now;
    sessionLastMediaPos = mediaPos;
    return;
  }
  const dt = (now - sessionLastTickMs) / 1000;
  sessionLastTickMs = now;
  const prevPos = sessionLastMediaPos;
  sessionLastMediaPos = mediaPos;
  if (dt <= 0) return;
  // Compare actual media playback advancement vs wall clock:
  // - Background audio / locked iPhone (throttled timer, dt=5-60s): mediaPos genuinely advanced -> credit real playback time!
  // - Laptop OS sleep / frozen player (dt=minutes/hours, mediaPos=0): mediaPos didn't move -> credit 0s!
  // - Manual seek scrub (dt=1s, mediaPos jumped +300s): capped to wall dt!
  if (prevPos >= 0 && mediaPos >= 0) {
    const mediaDelta = mediaPos - prevPos;
    if (dt > 4.0) {
      if (dt <= 90 && mediaDelta > 0.2 && mediaDelta <= dt * 2.2) {
        const rate = (!ytSessionRunning && audio && audio.playbackRate > 0) ? audio.playbackRate : 1.0;
        sessionAccruedSecs += Math.min(dt, mediaDelta / rate);
      }
      return;
    }
    if (Math.abs(mediaDelta) < 0.04) return;
    sessionAccruedSecs += Math.min(dt, 2.5);
  } else {
    if (dt > 4.0) return;
    sessionAccruedSecs += Math.min(dt, 2.0);
  }
}

function applySubFontSize(px) {
  const v = Math.max(15, Math.min(34, Number(px) || 20));
  $('#v-subs').style.setProperty('--sub-size', v + 'px');
  $('#idle-veil').style.setProperty('--sub-size', v + 'px');
  if ($('#v-yt-play')) $('#v-yt-play').style.setProperty('--sub-size', v + 'px');
  if ($('#sg-size')) $('#sg-size').value = String(v);
  if ($('#sg-size-val')) $('#sg-size-val').textContent = v + 'px';
  if ($('#s-font-size')) $('#s-font-size').value = String(v);
  if ($('#s-font-val')) $('#s-font-val').textContent = v + 'px';
  try { localStorage.setItem('mingo.subSize', String(v)); } catch (e) {}
}

function readSavedTrackOffset(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0;
  } catch { return 0; }
}
function saveTrackOffset(key, val) {
  try {
    const v = Math.round((Number(val) || 0) * 10) / 10;
    if (!v) localStorage.removeItem(key);
    else localStorage.setItem(key, String(v));
  } catch {}
}

const _platformSubOffTimers = new Map();
function persistPlatformTrackOffset(animeId, episodeId, val, immediate = false) {
  if (!animeId || !episodeId) return;
  const v = Math.round((Number(val) || 0) * 100) / 100;
  const key = `${animeId}/${episodeId}`;
  clearTimeout(_platformSubOffTimers.get(key));
  const send = () => {
    _platformSubOffTimers.delete(key);
    api('/api/subtitles/offset', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anime_id: String(animeId), episode_id: String(episodeId), offset_secs: v })
    }).catch(() => {});
  };
  if (immediate) send();
  else _platformSubOffTimers.set(key, setTimeout(send, 380));
}

let subLoadSeq = 0;
async function loadSubtitlesForTrack(animeId, episodeId) {
  const mySubSeq = ++subLoadSeq;
  const subAcctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const subAcctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  subCues = []; subCueIdx = -1; subMaxSeen = -1; subRenderedCount = 0;
  subOffset = (animeId && episodeId) ? readSavedTrackOffset(`sango.suboff.v1.${animeId}/${episodeId}`) : 0;
  pingedCues = new Set(); idleRenderedIdx = -2;
  synData = null; synBeatIdx = -1; setSynopsisStage(0);
  closeDictPop(false);
  ensureSeriesFreq(animeId); // Preload series-wide Zipf frequency stats in background for 1-5★ dict hovers
  loadSynopsisForTrack(animeId, episodeId);
  try {
    const res = await api(`/api/subtitles/${encodeURIComponent(animeId)}/${encodeURIComponent(episodeId)}`, {
      acctGen: subAcctGen,
      accountId: subAcctId,
    });
    if (mySubSeq !== subLoadSeq) return;
    if (typeof SangoAcct !== 'undefined' && !SangoAcct.isCurrent(subAcctGen, subAcctId)) return;
    subCues = res.cues || [];
    if (res.has_platform_offset && Number.isFinite(Number(res.offset_secs))) {
      subOffset = Math.round(Number(res.offset_secs) * 100) / 100;
      if (animeId && episodeId) {
        saveTrackOffset(`sango.suboff.v1.${animeId}/${episodeId}`, subOffset);
      }
    }
  } catch (e) {
    if (e?.isStaleAccount || mySubSeq !== subLoadSeq) return;
    if (typeof SangoAcct !== 'undefined' && !SangoAcct.isCurrent(subAcctGen, subAcctId)) return;
    subCues = [];
  }
  if (mySubSeq !== subLoadSeq) return;
  if (typeof SangoAcct !== 'undefined' && !SangoAcct.isCurrent(subAcctGen, subAcctId)) return;
  rebuildSubtitleFeed();
  updateEphemeralSynopsis();
}

function setSynopsisStage(stage) {
  synStage = Math.max(0, Math.min(2, stage));
  const sc = $('#syn-scroll');
  if (sc) sc.dataset.stage = String(synStage);
}

const localAiAutoInflight = new Set();
async function loadSynopsisForTrack(animeId, episodeId) {
  try {
    const res = await api(`/api/synopsis/${encodeURIComponent(animeId)}/${encodeURIComponent(episodeId)}`);
    if (!currentTrack || currentTrack.anime.id !== animeId || currentTrack.ep.id !== episodeId) return;
    synData = res;
    synBeatIdx = -1;
    renderSynopsisScrollContent();
    updateEphemeralSynopsis();

    // Auto-generate rich Gemini Trace for Anime episodes just like ImmersionTube (cached permanently!)
    const key = `${animeId}::${episodeId}`;
    if (!res.ai_generated && state.config?.has_ai_auth && !localAiAutoInflight.has(key)) {
      localAiAutoInflight.add(key);
      api(`/api/synopsis/${encodeURIComponent(animeId)}/${encodeURIComponent(episodeId)}/generate`, { method: 'POST' })
        .then(gen => {
          if (currentTrack && currentTrack.anime.id === animeId && currentTrack.ep.id === episodeId) {
            synData = gen;
            synBeatIdx = -1;
            renderSynopsisScrollContent();
            updateEphemeralSynopsis();
          }
        })
        .catch(() => {})
        .finally(() => localAiAutoInflight.delete(key));
    }
  } catch (e) {}
}

function renderSynopsisScrollContent() {
  if (!synData) return;
  const isYt = curTab === 'yt-play' && !!ytCurrentVideo;
  if (!isYt && !currentTrack) return;
  $('#syn-ep-title').textContent = isYt ? (ytCurrentVideo.title || '') : (currentTrack.ep.title || '');
  $('#syn-ep-text').textContent = synData.episode_summary || 'No synopsis yet. Add a Gemini API key in Settings and click ✦ AI.';
  $('#syn-ser-title').textContent = synData.series_title || (isYt ? (ytCurrentVideo.channel || 'YouTube') : (currentTrack.anime.title || ''));
  $('#syn-ser-text').textContent = synData.series_summary || 'No channel/series synopsis available.';
  const aiBtn = $('#syn-gen-ai');
  aiBtn.disabled = synGenerating;
  aiBtn.textContent = synGenerating ? 'Generating…' : (synData.ai_generated ? '✦ Refresh' : '✦ AI');
}

let localSynScope = 'ep'; // 'ep' | 'series'
function renderLocalTraceCard() {}

function isTraceMediaActive(kind) {
  const inSangos = document.body.classList.contains('sangos-on');
  if (kind === 'yt') {
    if (!ytCurrentVideo) return false;
    if (curTab === 'yt-play') return true;
    if (!inSangos) return false;
    const stageEl = document.getElementById('sangos-atom-stage');
    const wfEl = document.getElementById('sangos-atom-waterfall');
    const stagePlaying = !!(stageEl && !stageEl.hidden && !stageEl.classList.contains('is-browsing'));
    const wfVisible = !!(wfEl && !wfEl.hidden);
    if (!stagePlaying && !wfVisible) return false;
    if (typeof activeMediaSource !== 'undefined' && activeMediaSource === 'local' && currentTrack) return false;
    return true;
  }
  if (!currentTrack) return false;
  if (curTab === 'subs') return true;
  if (!inSangos) return false;
  const stageEl = document.getElementById('sangos-atom-stage');
  const wfEl = document.getElementById('sangos-atom-waterfall');
  const stagePlaying = !!(stageEl && !stageEl.hidden && !stageEl.classList.contains('is-browsing'));
  const wfVisible = !!(wfEl && !wfEl.hidden);
  if (!stagePlaying && !wfVisible) return false;
  if (typeof activeMediaSource !== 'undefined' && activeMediaSource === 'yt' && ytCurrentVideo) return false;
  return true;
}

function updateEphemeralSynopsis() {
  const wrap = $('#local-trace-wrap');
  const lineEl = $('#local-trace-line');
  const isYt = isTraceMediaActive('yt');
  if (isYt) {
    if (wrap) wrap.hidden = true;
    updateYtTraceUI();
    return;
  }
  const isSub = isTraceMediaActive('local');
  const traceEnabled = (typeof fsTraceOn !== 'undefined') ? !!fsTraceOn : (userPrefs?.show_trace !== false);
  if (!isSub || !synData) {
    if (wrap) wrap.hidden = true;
    return;
  }

  let text = '';
  let nextIdx = -1;
  const beats = synData.beats || [];
  if (beats.length) {
    const t = audio.currentTime + subOffset;
    for (let i = 0; i < beats.length; i++) {
      // Beat 0 starting at 0..1s displays immediately at episode start; all later beats require +1s trailing buffer so Trace never spoils upcoming lines
      const threshold = (i === 0 && Number(beats[0].start) <= 1.0) ? Number(beats[0].start) : (Number(beats[i].start) + 1.0);
      if (t >= threshold) nextIdx = i;
      else break;
    }
    text = nextIdx >= 0 ? (beats[nextIdx]?.text || '') : '';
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
  const fsTr = $('#fs-trace-local');
  if (fsTr && fsTr.textContent !== text) fsTr.textContent = text;
}

async function generateAiSynopsisForCurrent() {
  const isYt = curTab === 'yt-play' && !!ytCurrentVideo;
  if ((!isYt && !currentTrack) || synGenerating) return;
  if (!state.config?.has_ai_auth) {
    toast('Add a free Gemini API key in Settings first', true);
    return;
  }
  synGenerating = true;
  renderSynopsisScrollContent();
  try {
    const url = isYt
      ? `/api/yt/${encodeURIComponent(ytCurrentVideo.id)}/synopsis/generate`
      : `/api/synopsis/${encodeURIComponent(currentTrack.anime.id)}/${encodeURIComponent(currentTrack.ep.id)}/generate`;
    const res = await api(url, { method: 'POST' });
    synData = res;
    synBeatIdx = -1;
    toast('Context trace generated');
  } catch (e) {
    toast(e.message, true);
  } finally {
    synGenerating = false;
    renderSynopsisScrollContent();
    updateEphemeralSynopsis();
  }
}

async function generateSubtitlesForCurrent() {
  if (!currentTrack || subGenerating) return;
  subGenerating = true;
  rebuildSubtitleFeed();
  try {
    const res = await api(`/api/subtitles/${encodeURIComponent(currentTrack.anime.id)}/${encodeURIComponent(currentTrack.ep.id)}/generate`, { method: 'POST' });
    subCues = res.cues || [];
    if (res.has_platform_offset && Number.isFinite(Number(res.offset_secs))) {
      subOffset = Math.round(Number(res.offset_secs) * 100) / 100;
      if (currentTrack?.anime?.id && currentTrack?.ep?.id) {
        saveTrackOffset(`sango.suboff.v1.${currentTrack.anime.id}/${currentTrack.ep.id}`, subOffset);
      }
    }
    if (res.library) state.library = res.library;
    subCueIdx = -1; subMaxSeen = -1; subRenderedCount = 0; pingedCues = new Set();
    toast(`Synced ${subCues.length} lines`);
  } catch (e) {
    toast(e.message, true);
  } finally {
    subGenerating = false;
    rebuildSubtitleFeed();
    syncSubtitleToAudio(true);
  }
}

function segmentJapanese(text) {
  if (!jaSegmenter) return [{ segment: text, isWordLike: true }];
  return [...jaSegmenter.segment(text)];
}

function computeRowTier(rowEl) {
  const unknownSet = new Set();
  let t1Tok = null;
  let hasPriority = false;
  let visibleHlCount = 0;
  rowEl.querySelectorAll('.tok').forEach(tok => {
    const w = tok.dataset.word;
    const isAnnot = tok.dataset.annot === '1';
    const st = isAnnot ? 'ignore' : getWordStatus(w, tok.dataset.autoign === '1');
    const isPri = !isAnnot && vocab.priority.has(w);
    if (isPri) hasPriority = true;
    tok.classList.remove('st-known', 'st-learning', 'st-unknown', 'st-ignore', 'star-muted');
    tok.classList.add('st-' + st);
    tok.classList.toggle('priority', isPri);
    if (!isAnnot && (st === 'unknown' || st === 'learning')) {
      unknownSet.add(w);
      if (!t1Tok) t1Tok = tok;
      const dStars = tok.dataset.dstars ? parseFloat(tok.dataset.dstars) : 2.5;
      const ctxWrap = getActiveContextFreqInfo(w, tok.dataset.surf);
      const agg = computeAggregateFreq(dStars, ctxWrap?.info || null);
      const starBucket = agg.totalStars >= 5 ? 5 : Math.max(1, agg.totalStars);
      tok.dataset.starBucket = String(starBucket);
      const starOn = userPrefs['hl_star_' + starBucket] !== false;
      tok.classList.toggle('star-muted', !starOn && !isPri);
      if (starOn || isPri) visibleHlCount++;
    }
  });
  rowEl.classList.toggle('has-priority', hasPriority);
  rowEl.classList.toggle('star-hl-none', unknownSet.size > 0 && visibleHlCount === 0);
  const n = unknownSet.size;
  rowEl.classList.remove('t1', 't2', 't3');
  const tagEl = rowEl.querySelector('.tier-tag');
  if (n === 1) {
    rowEl.classList.add('t1');
    // Schoenin's Frequency-Gradiented T1: vibrancy scales smoothly from rare (0.22) to high-freq / series favorite (1.00)
    const dStars = t1Tok && t1Tok.dataset.dstars ? parseFloat(t1Tok.dataset.dstars) : 2.5;
    const ctxWrap = t1Tok ? getActiveContextFreqInfo(t1Tok.dataset.word, t1Tok.dataset.surf) : null;
    const agg = computeAggregateFreq(dStars, ctxWrap?.info || null);
    rowEl.style.setProperty('--t1-v', agg.vibrancy.toFixed(2));
    rowEl.dataset.t1Score = agg.vibrancy.toFixed(2);
    if (tagEl) tagEl.textContent = 'T1';
    return 1;
  }
  rowEl.style.removeProperty('--t1-v');
  delete rowEl.dataset.t1Score;
  if (n === 2) { rowEl.classList.add('t2'); if (tagEl) tagEl.textContent = 'T2'; return 2; }
  if (n === 3) { rowEl.classList.add('t3'); if (tagEl) tagEl.textContent = 'T3'; return 3; }
  if (tagEl) tagEl.textContent = '';
  return n;
}

let _epCompRefreshTimer = 0;
function scheduleEpCompRefreshAfterVocab() {
  if (typeof epCompCache === 'undefined') return;
  epCompCache.clear();
  if (typeof animeWordStatsCache !== 'undefined') animeWordStatsCache.clear();
  if (_epCompRefreshTimer) clearTimeout(_epCompRefreshTimer);
  _epCompRefreshTimer = setTimeout(() => {
    _epCompRefreshTimer = 0;
    if (curTab !== 'anime' && curTab !== 'subs') return;
    if (currentTrack?.anime?.id) ensureAnimeEpComprehension(currentTrack.anime.id);
    if (selectedAnimeId && selectedAnimeId !== currentTrack?.anime?.id) ensureAnimeEpComprehension(selectedAnimeId);
  }, 750);
}

const LEARNING_HL_COOLDOWN_SECS = 180; // Yellow learning words highlight at most once every 3 minutes
const lrnHlLastLiveByWord = new Map(); // word -> { epKey, wallMs } for cross-episode cooldown carryover

function getActiveSubEpKey(isYt = false) {
  if (isYt) return ytCurrentVideo?.id ? `yt:${ytCurrentVideo.id}` : '';
  return (currentTrack?.anime?.id && currentTrack?.ep?.id)
    ? `anime:${currentTrack.anime.id}/${currentTrack.ep.id}`
    : '';
}

function recordLiveLearningHighlight(curRow, epKey) {
  if (!curRow || !epKey || userPrefs.show_learning_hl === false) return;
  const now = Date.now();
  curRow.querySelectorAll('.tok.st-learning:not(.lrn-cooled):not(.priority)').forEach(tok => {
    const w = (tok.dataset.word || '').trim();
    if (w) lrnHlLastLiveByWord.set(w, { epKey, wallMs: now });
  });
}

function applyLearningHighlightCooldown(feedEl, cues, epKey = '') {
  if (!feedEl || !feedEl.children.length) return;
  const rows = feedEl.querySelectorAll('.sub-row');
  if (!rows.length) return;
  const lastShownSec = new Map();
  const now = Date.now();
  const cdMs = LEARNING_HL_COOLDOWN_SECS * 1000;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const idx = Number(row.dataset.subIdx);
    const cue = Array.isArray(cues) && idx >= 0 && idx < cues.length ? cues[idx] : null;
    const tSec = (cue && Number.isFinite(Number(cue.start))) ? Number(cue.start) : (i * 3);
    row.querySelectorAll('.tok').forEach(tok => {
      if (!tok.classList.contains('st-learning') || tok.classList.contains('priority')) {
        tok.classList.remove('lrn-cooled');
        return;
      }
      const w = (tok.dataset.word || '').trim();
      if (!w) {
        tok.classList.remove('lrn-cooled');
        return;
      }
      let cooled = false;
      if (lastShownSec.has(w)) {
        if ((tSec - lastShownSec.get(w)) < LEARNING_HL_COOLDOWN_SECS) cooled = true;
      } else if (epKey) {
        const prevLive = lrnHlLastLiveByWord.get(w);
        if (prevLive && prevLive.epKey !== epKey) {
          const elapsedMs = now - prevLive.wallMs;
          if (elapsedMs >= 0 && elapsedMs < cdMs) {
            const remSecs = (cdMs - elapsedMs) / 1000;
            if (tSec < remSecs) cooled = true;
          }
        }
      }
      tok.classList.toggle('lrn-cooled', cooled);
      if (!cooled) lastShownSec.set(w, tSec);
    });
  }
}

function refreshVocabHighlights(changedWord = '') {
  const cw = String(changedWord || '').trim();
  const updateFeed = feedEl => {
    if (!feedEl || !feedEl.children.length) return;
    if (cw) {
      let escW = cw;
      try { escW = CSS.escape(cw); } catch {}
      const matchedRows = new Set();
      feedEl.querySelectorAll(`.tok[data-word="${escW}"]`).forEach(tok => {
        const row = tok.closest('.sub-row');
        if (row) matchedRows.add(row);
      });
      matchedRows.forEach(computeRowTier);
    } else {
      feedEl.querySelectorAll('.sub-row').forEach(computeRowTier);
    }
  };
  updateFeed($('#sub-feed'));
  updateFeed($('#yt-feed'));
  applyLearningHighlightCooldown($('#sub-feed'), subCues, getActiveSubEpKey(false));
  applyLearningHighlightCooldown($('#yt-feed'), typeof ytCues !== 'undefined' ? ytCues : [], getActiveSubEpKey(true));
  const pipLine = $('#pip-sub-line');
  if (pipLine && pipLine.children.length) computeRowTier(pipLine);
  if (typeof syncStageSubDock === 'function') {
    if (curTab === 'subs' || !cw) syncStageSubDock(false, true);
    if (curTab === 'yt-play' || !cw) syncStageSubDock(true, true);
  }
  if (typeof syncFullscreenOverlay === 'function' && getActiveFsEl()) {
    const fsDock = getActiveFsEl().querySelector('.fs-sub-dock');
    if (fsDock) fsDock.dataset.curKey = '';
    syncFullscreenOverlay();
  }
  // App-wide live token underline refresh across Grammar Book, Word Dict, Dict Popups, DMs & Anki!
  let tokSel = '.tok[data-word], .dict-mono-tok[data-word]';
  if (cw) {
    let escW = cw;
    try { escW = CSS.escape(cw); } catch {}
    tokSel = `.tok[data-word="${escW}"], .dict-mono-tok[data-word="${escW}"]`;
  }
  document.querySelectorAll(tokSel).forEach(tok => {
    if (tok.closest('#sub-feed, #yt-feed, #pip-sub-line')) return;
    const w = (tok.dataset.word || '').trim();
    if (!w) return;
    const autoIgn = tok.dataset.autoign === '1';
    const st = getWordStatus(w, autoIgn);
    const isPurple = !!(vocab && vocab.purple && vocab.purple.has(w));
    tok.classList.remove('st-known', 'st-learning', 'st-unknown', 'st-ignored', 'st-ignore', 'st-purple', 'ign');
    if (st === 'ignore') {
      tok.classList.add('ign');
    } else {
      tok.classList.add(`st-${st}`);
      if (isPurple && st !== 'known') tok.classList.add('st-purple');
    }
  });
  scheduleEpCompRefreshAfterVocab();
}

function kataToHira(s) {
  return String(s || '').replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}
function hasKanjiChar(s) {
  return /[\u4E00-\u9FFF\u3400-\u4DBF々]/.test(String(s || ''));
}
// Kanji-aligned furigana: places <ruby> ONLY over kanji runs, keeping okurigana & kana prefixes/bridges clean!
// Examples: 食べる/たべる -> <ruby>食<rt>た</rt></ruby>べる, 差し込む/さしこむ -> <ruby>差<rt>さ</rt></ruby>し<ruby>込<rt>こ</rt></ruby>む
function renderKanjiRubyHtml(surface, reading, extraCls = '') {
  const surf = String(surface || '');
  const rawRead = String(reading || '').trim();
  if (!surf || !rawRead || !hasKanjiChar(surf)) return esc(surf);
  const read = kataToHira(rawRead);
  if (!read || kataToHira(surf) === read) return esc(surf);

  const isKanji = ch => /[\u4E00-\u9FFF\u3400-\u4DBF々]/.test(ch);
  const segs = [];
  for (const ch of surf) {
    const k = isKanji(ch);
    if (segs.length && segs[segs.length - 1].k === k) segs[segs.length - 1].t += ch;
    else segs.push({ k, t: ch });
  }
  const clsAttr = extraCls ? ` class="${extraCls}"` : '';
  // Fast path: pure kanji token
  if (segs.length === 1 && segs[0].k) {
    return `<ruby${clsAttr}>${esc(surf)}<rt>${esc(read)}</rt></ruby>`;
  }
  // Align kana segments as anchors in reading (left-to-right greedy with suffix fallback)
  let rIdx = 0;
  let out = '';
  let ok = true;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (!seg.k) {
      const h = kataToHira(seg.t);
      if (read.startsWith(h, rIdx)) {
        out += esc(seg.t);
        rIdx += h.length;
      } else {
        ok = false;
        break;
      }
    } else {
      // Kanji segment: find next kana anchor if any
      const next = segs[i + 1];
      if (!next) {
        const sub = read.slice(rIdx);
        if (!sub) { ok = false; break; }
        out += `<ruby${clsAttr}>${esc(seg.t)}<rt>${esc(sub)}</rt></ruby>`;
        rIdx = read.length;
      } else {
        const nextH = kataToHira(next.t);
        // Find anchor in reading after at least 1 char for this kanji run
        const searchFrom = rIdx + 1;
        const found = i + 1 === segs.length - 1
          ? (read.endsWith(nextH) && read.length - nextH.length >= searchFrom ? read.length - nextH.length : -1)
          : read.indexOf(nextH, searchFrom);
        if (found < 0) { ok = false; break; }
        out += `<ruby${clsAttr}>${esc(seg.t)}<rt>${esc(read.slice(rIdx, found))}</rt></ruby>`;
        rIdx = found;
      }
    }
  }
  if (ok && rIdx === read.length) return out;
  return `<ruby${clsAttr}>${esc(surf)}<rt>${esc(read)}</rt></ruby>`;
}

/* ================= Phase B: Layer 2 Non-Destructive Wholesale Grammar Spans ================= */
window._sangoGrammarSpanState = window._sangoGrammarSpanState || Object.create(null);
window._sangoGrammarSpanAcct = window._sangoGrammarSpanAcct || '';

function resetDictPopupAndSpanState() {
  if (typeof closeDictPop === 'function') closeDictPop(false);
  if (typeof closeSubDictPop === 'function') closeSubDictPop();
  if (typeof dictClientCache !== 'undefined' && dictClientCache instanceof Map) dictClientCache.clear();
  if (typeof subDictCache !== 'undefined' && subDictCache instanceof Map) subDictCache.clear();
  if (typeof dictCtxClientCache !== 'undefined' && dictCtxClientCache instanceof Map) dictCtxClientCache.clear();
  window._sangoGrammarSpanState = Object.create(null);
  window._sangoGrammarSpanAcct = '';
}

function ensureGrammarSpanCacheAcct() {
  const acct = (typeof activeClientAccountId !== 'undefined' && activeClientAccountId) ? String(activeClientAccountId) : '';
  if (window._sangoGrammarSpanAcct !== acct) {
    window._sangoGrammarSpanState = Object.create(null);
    window._sangoGrammarSpanAcct = acct;
  }
  return window._sangoGrammarSpanState;
}

function readLiveGrammarSpanFromTok(tokEl) {
  if (!tokEl || !tokEl.dataset || !tokEl.dataset.gspanId) return null;
  const cache = ensureGrammarSpanCacheAcct();
  const id = String(tokEl.dataset.gspanId || '');
  if (!id) return null;
  const cached = cache[id] || null;
  const rawProb = parseFloat(tokEl.dataset.gspanProb || '0');
  const prob = (cached && typeof cached.prob === 'number') ? cached.prob : (Number.isFinite(rawProb) ? rawProb : 0);
  const st = (cached && cached.state) ? cached.state : String(tokEl.dataset.gspanState || 'unseen');
  const ignored = !!(cached && cached.ignored);
  const onCurve = cached
    ? (!ignored && st !== 'settled' && prob < 0.82)
    : (tokEl.dataset.gspanCurve === '1');
  return {
    id,
    pattern: String(tokEl.dataset.gspanPat || cached?.pattern || ''),
    reading: String(tokEl.dataset.gspanRead || ''),
    meaning_short: String(tokEl.dataset.gspanMean || ''),
    jlpt: String(tokEl.dataset.gspanJlpt || ''),
    prob: Math.max(0, Math.min(1, Math.round(prob * 100) / 100)),
    state: st,
    ignored,
    on_curve: onCurve,
  };
}

function clearGrammarSpanPeerHighlight() {
  document.querySelectorAll('.dg-span-wrap.is-peer-hover').forEach(el => {
    el.classList.remove('is-peer-hover');
  });
  document.querySelectorAll('.tok.dg-span-peer-hover').forEach(el => {
    el.classList.remove('dg-span-peer-hover');
  });
}

function setGrammarSpanPeerHighlight(tokEl) {
  clearGrammarSpanPeerHighlight();
  if (!tokEl || !tokEl.dataset || !tokEl.dataset.gspanId) return;
  const wrap = tokEl.closest('.dg-span-wrap');
  if (wrap) {
    wrap.classList.add('is-peer-hover');
    return;
  }
  const gid = tokEl.dataset.gspanId;
  const gidx = tokEl.dataset.gspanIdx || '';
  const scope = tokEl.closest('.sub-text, .yt-sub-text, .fs-sub-line, .stage-sub-line, .pip-sub-line, .sub-line, .yt-sub-line') || tokEl.parentElement;
  if (!scope) return;
  scope.querySelectorAll(`.tok[data-gspan-id="${CSS.escape(gid)}"]`).forEach(el => {
    if (!gidx || !el.dataset.gspanIdx || el.dataset.gspanIdx === gidx) {
      el.classList.add('dg-span-peer-hover');
    }
  });
}

function refreshGrammarSpanHighlights(gid, prob, state, ignored = false) {
  const id = String(gid || '').trim();
  if (!id) return;
  const cache = ensureGrammarSpanCacheAcct();
  const prev = cache[id] || {};
  const clamped = (typeof prob === 'number' && Number.isFinite(prob))
    ? Math.max(0, Math.min(1, Math.round(prob * 100) / 100))
    : (typeof prev.prob === 'number' ? prev.prob : 0);
  const effState = String(state || (clamped >= 0.82 ? 'settled' : (clamped >= 0.35 ? 'reading' : 'unseen')));
  const isIgn = !!ignored;
  const onCurve = !isIgn && effState !== 'settled' && clamped < 0.82;
  cache[id] = {
    pattern: prev.pattern || '',
    prob: clamped,
    state: effState,
    ignored: isIgn,
    on_curve: onCurve,
  };
  // Keep in-memory cue arrays synced so Stage/Waterfall re-renders never resurrect cleared underlines!
  const patchCueSpans = (cues) => {
    if (!Array.isArray(cues)) return;
    for (let i = 0; i < cues.length; i++) {
      const spans = cues[i]?.grammar_spans;
      if (!Array.isArray(spans) || !spans.length) continue;
      for (let j = 0; j < spans.length; j++) {
        if (spans[j] && spans[j].grammar_id === id) {
          spans[j].continuum_prob = clamped;
          spans[j].state = effState;
          spans[j].on_curve = onCurve;
        }
      }
    }
  };
  if (typeof subCues !== 'undefined') patchCueSpans(subCues);
  if (typeof ytCues !== 'undefined') patchCueSpans(ytCues);
  document.querySelectorAll(`.dg-span-wrap[data-gspan-wrap-id="${CSS.escape(id)}"]`).forEach(wrap => {
    wrap.classList.toggle('dg-span-curve', onCurve);
  });
  document.querySelectorAll(`.tok[data-gspan-id="${CSS.escape(id)}"]`).forEach(el => {
    el.dataset.gspanProb = clamped.toFixed(2);
    el.dataset.gspanState = effState;
    el.dataset.gspanCurve = onCurve ? '1' : '0';
    if (!el.closest('.dg-span-wrap')) {
      el.classList.toggle('dg-span-curve', onCurve);
    }
  });
  if (popOpen && popMeta && popMeta.grammarSpan && popMeta.grammarSpan.id === id) {
    const prevOnCurve = !!popMeta.grammarSpan.on_curve;
    const willSwapSlot = prevOnCurve !== onCurve;
    const popRoot = (popAnchorEl && popAnchorEl.closest?.('#pip-sub-tab')) ? $('#pip-dict-body') : $('#dict-pop');
    const stackBefore = willSwapSlot && popRoot ? popRoot.querySelector('.dict-body-stack') : null;
    const gramBefore = stackBefore ? stackBefore.querySelector('.dict-grammar-card') : null;
    const defBefore = stackBefore ? stackBefore.querySelector('.dict-flip, .dict-mono-box, .dict-tile') : null;
    const gramRect0 = gramBefore ? gramBefore.getBoundingClientRect() : null;
    const defRect0 = defBefore ? defBefore.getBoundingClientRect() : null;

    popMeta.grammarSpan = {
      ...popMeta.grammarSpan,
      prob: clamped,
      state: effState,
      ignored: isIgn,
      on_curve: onCurve,
    };
    renderDictPop();

    // Shizumu (recede) -> Slide-Under -> Ukabu (rise back up) when Grammar Card swaps between top & bottom!
    if (willSwapSlot && gramRect0 && defRect0 && popRoot) {
      const stackAfter = popRoot.querySelector('.dict-body-stack');
      const gramAfter = stackAfter ? stackAfter.querySelector('.dict-grammar-card') : null;
      const defAfter = stackAfter ? stackAfter.querySelector('.dict-flip, .dict-mono-box, .dict-tile') : null;
      if (gramAfter && defAfter && typeof gramAfter.animate === 'function') {
        const gramRect1 = gramAfter.getBoundingClientRect();
        const defRect1 = defAfter.getBoundingClientRect();
        const dyGram = gramRect0.top - gramRect1.top;
        const dyDef = defRect0.top - defRect1.top;
        if (Math.abs(dyGram) >= 8) {
          gramAfter.style.position = 'relative';
          gramAfter.style.zIndex = '1';
          defAfter.style.position = 'relative';
          defAfter.style.zIndex = '3';
          const gAnim = gramAfter.animate([
            { transform: `translateY(${dyGram}px) scale(1)`, opacity: 1, offset: 0 },
            { transform: `translateY(${dyGram}px) scale(0.935)`, opacity: 0.56, offset: 0.24 },
            { transform: `translateY(${dyGram * 0.42}px) scale(0.91)`, opacity: 0.36, offset: 0.54 },
            { transform: `translateY(0px) scale(0.95)`, opacity: 0.72, offset: 0.78 },
            { transform: 'translateY(0px) scale(1)', opacity: 1, offset: 1 },
          ], { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
          const dAnim = defAfter.animate([
            { transform: `translateY(${dyDef}px) scale(1)`, offset: 0 },
            { transform: `translateY(${dyDef}px) scale(1.015)`, offset: 0.20 },
            { transform: 'translateY(0px) scale(1.01)', offset: 0.72 },
            { transform: 'translateY(0px) scale(1)', offset: 1 },
          ], { duration: 460, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
          const cleanup = () => {
            gramAfter.style.zIndex = '';
            defAfter.style.zIndex = '';
          };
          gAnim.onfinish = cleanup;
          gAnim.oncancel = cleanup;
          void dAnim;
        }
      }
    }
  }
}

function renderCueTokensHtml(cue, forAmbient = false) {
  const fullText = cue.text || '';
  const puncRe = /^[\s\p{P}\p{S}「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`]+$/u;

  // Prefer backend MeCab / IPADIC morphological tokens (accurate hiragana verbs, lemmas, readings & POS!)
  if (Array.isArray(cue.tokens) && cue.tokens.length) {
    // Phase B: Map non-destructive Layer 2 grammar spans onto unified flush wrappers (.dg-span-wrap)
    const gCache = ensureGrammarSpanCacheAcct();
    const gSpanByTok = new Map();
    const gWrapOpen = new Map();
    const gWrapClose = new Set();
    if (Array.isArray(cue.grammar_spans) && cue.grammar_spans.length) {
      cue.grammar_spans.forEach((sp, si) => {
        if (!sp || !sp.grammar_id) return;
        const lo = (typeof sp.bleed_start_tok === 'number' && sp.bleed_start_tok >= 0) ? sp.bleed_start_tok : sp.start_tok;
        const hi = Math.min(cue.tokens.length, Number(sp.end_tok) || 0);
        if (lo < 0 || hi <= lo) return;
        let crossesNewline = false;
        let totalSpanChars = 0;
        for (let idx = lo; idx < hi; idx++) {
          const s = cue.tokens[idx]?.surface || '';
          if (s === '\n') { crossesNewline = true; break; }
          totalSpanChars += [...s].length;
        }
        if (crossesNewline) return;
        // Skip overlapping wrapper if any token is already claimed
        for (let idx = lo; idx < hi; idx++) {
          if (gSpanByTok.has(idx)) return;
        }
        const ov = gCache[sp.grammar_id] || null;
        const effProb = (ov && typeof ov.prob === 'number') ? ov.prob : Number(sp.continuum_prob || 0);
        const effState = (ov && ov.state) ? ov.state : String(sp.state || 'unseen');
        const effOnCurve = ov ? (!ov.ignored && effState !== 'settled' && effProb < 0.82) : !!sp.on_curve;
        const hasBleed = typeof sp.bleed_start_tok === 'number' && sp.bleed_start_tok < sp.start_tok;
        const wrapBleedPct = hasBleed
          ? Math.round(Math.max(4, Math.min(72, (Number(sp.bleed_char_offset || 0) / Math.max(1, totalSpanChars)) * 100)))
          : 0;
        gWrapOpen.set(lo, { sp, spanIdx: si, effOnCurve, hasBleed, wrapBleedPct });
        gWrapClose.add(hi - 1);
        for (let idx = lo; idx < hi; idx++) {
          gSpanByTok.set(idx, {
            sp,
            spanIdx: si,
            effProb,
            effState,
            effOnCurve,
          });
        }
      });
    }

    let charPos = 0;
    const unknownSet = new Set();
    let hasVisible = false;
    let lineHasVisible = false;
    let lineHadAnnot = false;
    let prevWasAnnot = false;
    const html = cue.tokens.map((tk, ti) => {
      const wrapStart = gWrapOpen.get(ti);
      const wrapOpenHtml = wrapStart
        ? `<span class="dg-span-wrap${wrapStart.effOnCurve ? ' dg-span-curve' : ''}${wrapStart.hasBleed ? ' dg-span-bleed' : ''}" data-gspan-wrap-id="${esc(wrapStart.sp.grammar_id)}" data-gspan-wrap-idx="${wrapStart.spanIdx}"${wrapStart.hasBleed ? ` style="--dg-bleed-pct:${wrapStart.wrapBleedPct}%"` : ''}>`
        : '';
      const wrapCloseHtml = gWrapClose.has(ti) ? '</span>' : '';

      const surf = tk.surface || '';
      const lemma = tk.lemma || surf;
      const reading = tk.reading || '';
      const pos = charPos;
      charPos += surf.length;
      if (surf === '\n') {
        const annotBr = !lineHasVisible && lineHadAnnot;
        lineHasVisible = false;
        lineHadAnnot = false;
        prevWasAnnot = false;
        if (annotBr) return '<br class="tok-annot-br">';
        let nextSurf = '';
        for (let nj = ti + 1; nj < cue.tokens.length; nj++) {
          const ns = (cue.tokens[nj]?.surface || '').trim();
          if (ns) { nextSurf = ns; break; }
        }
        const isDialogueBreak = /^[-－―—・（(「『]/.test(nextSurf);
        return isDialogueBreak ? '<br>' : '<span class="sub-soft-br"> </span>';
      }
      const isWs = /^\s+$/.test(surf);
      const isAnnot = !!tk.annotation || (isWs && prevWasAnnot);
      if (isAnnot) {
        lineHadAnnot = true;
        prevWasAnnot = true;
      } else if (!isWs) {
        hasVisible = true;
        lineHasVisible = true;
        prevWasAnnot = false;
      }
      if (tk.pos === '記号' || puncRe.test(surf)) {
        return `${wrapOpenHtml}<span class="tok-punc${isAnnot ? ' tok-annot' : ''}">${esc(surf)}</span>${wrapCloseHtml}`;
      }
      const autoIgn = !!tk.ignore || isAnnot;
      const st = isAnnot ? 'ignore' : getWordStatus(lemma, autoIgn);
      const likelyCls = (!isAnnot && tk.likely) ? ' likely' : '';
      const annotCls = isAnnot ? ' tok-annot' : '';
      const innerHtml = (!isAnnot && reading && hasKanjiChar(surf)) ? renderKanjiRubyHtml(surf, reading) : esc(surf);
      if (!isAnnot && (st === 'unknown' || st === 'learning')) unknownSet.add(lemma);

      const gInfo = !isAnnot ? gSpanByTok.get(ti) : null;
      const gCls = gInfo ? ' dg-gspan' : '';
      let gAttrs = '';
      if (gInfo && !forAmbient) {
        gAttrs = ` data-gspan-id="${esc(gInfo.sp.grammar_id)}" data-gspan-idx="${gInfo.spanIdx}" data-gspan-pat="${esc(gInfo.sp.pattern || '')}" data-gspan-read="${esc(gInfo.sp.reading || '')}" data-gspan-mean="${esc(gInfo.sp.meaning_short || '')}" data-gspan-jlpt="${esc(gInfo.sp.jlpt || '')}" data-gspan-prob="${gInfo.effProb.toFixed(2)}" data-gspan-state="${esc(gInfo.effState)}" data-gspan-curve="${gInfo.effOnCurve ? '1' : '0'}"`;
      }

      if (forAmbient) {
        return `${wrapOpenHtml}<span class="tok st-${st}${likelyCls}${annotCls}${gCls}">${innerHtml}</span>${wrapCloseHtml}`;
      }
      const ctx = fullText.slice(pos, pos + 14).replace(/\s+/g, '');
      const dStarsAttr = (!isAnnot && tk.dict_stars) ? ` data-dstars="${tk.dict_stars}"` : '';
      return `${wrapOpenHtml}<span class="tok${likelyCls}${annotCls}${gCls}" data-word="${esc(lemma)}" data-surf="${esc(surf)}" data-pos="${esc(tk.pos || '')}" data-subpos="${esc(tk.sub_pos || '')}" data-read="${esc(reading)}" data-off="${pos}" data-ctx="${esc(ctx)}" data-autoign="${autoIgn ? '1' : '0'}" data-annot="${isAnnot ? '1' : '0'}" data-likely="${(!isAnnot && tk.likely) ? '1' : '0'}"${dStarsAttr}${gAttrs}>${innerHtml}</span>${wrapCloseHtml}`;
    }).join('');
    return { html, unknownCount: unknownSet.size, annotOnly: !hasVisible };
  }

  // Fallback if MeCab tokens unavailable
  const segs = segmentJapanese(fullText);
  let charPos = 0;
  let annotDepth = 0;
  const unknownSet = new Set();
  let hasVisible = false;
  let lineHasVisible = false;
  let lineHadAnnot = false;
  let prevWasAnnot = false;
  const html = segs.map((s, si) => {
    const t = s.segment;
    const pos = charPos;
    charPos += t.length;
    if (t === '\n') {
      const annotBr = !lineHasVisible && lineHadAnnot;
      lineHasVisible = false;
      lineHadAnnot = false;
      prevWasAnnot = false;
      if (annotBr) return '<br class="tok-annot-br">';
      let nextSeg = '';
      for (let nj = si + 1; nj < segs.length; nj++) {
        const ns = (segs[nj]?.segment || '').trim();
        if (ns) { nextSeg = ns; break; }
      }
      const isDialogueBreak = /^[-－―—・（(「『]/.test(nextSeg);
      return isDialogueBreak ? '<br>' : '<span class="sub-soft-br"> </span>';
    }
    const isWs = /^\s+$/.test(t);
    let isAnnot = annotDepth > 0 || (isWs && prevWasAnnot);
    for (const ch of t) {
      if ('（([［《〔'.includes(ch)) { annotDepth++; isAnnot = true; }
      else if ('）)]］》〕'.includes(ch)) { isAnnot = true; if (annotDepth > 0) annotDepth--; }
      else if (annotDepth > 0) { isAnnot = true; }
    }
    if (isAnnot) {
      lineHadAnnot = true;
      prevWasAnnot = true;
    } else if (!isWs) {
      hasVisible = true;
      lineHasVisible = true;
      prevWasAnnot = false;
    }
    const autoIgn = isAnnot || isAutoIgnoredToken(t, s.isWordLike);
    if (!s.isWordLike || puncRe.test(t)) {
      return `<span class="tok-punc${isAnnot ? ' tok-annot' : ''}">${esc(t)}</span>`;
    }
    const st = isAnnot ? 'ignore' : getWordStatus(t, autoIgn);
    const annotCls = isAnnot ? ' tok-annot' : '';
    if (!isAnnot && (st === 'unknown' || st === 'learning')) unknownSet.add(t);
    if (forAmbient) {
      return `<span class="tok st-${st}${annotCls}">${esc(t)}</span>`;
    }
    const ctx = fullText.slice(pos, pos + 14).replace(/\s+/g, '');
    return `<span class="tok${annotCls}" data-word="${esc(t)}" data-surf="${esc(t)}" data-pos="" data-ctx="${esc(ctx)}" data-autoign="${autoIgn ? '1' : '0'}" data-annot="${isAnnot ? '1' : '0'}">${esc(t)}</span>`;
  }).join('');
  return { html, unknownCount: unknownSet.size, annotOnly: !hasVisible };
}

function createSubRowEl(cue, idx, submerged) {
  const row = document.createElement('div');
  row.className = 'sub-row' + (submerged ? ' submerged' : '');
  row.dataset.subIdx = String(idx);

  const { html: tokensHtml, annotOnly } = renderCueTokensHtml(cue, false);
  if (annotOnly) row.classList.add('is-annot-only');

  const normSent = (cue.text || '').replace(/\s+/g, ' ').trim();
  const minedCardId = typeof findMinedCardForCue === 'function' ? findMinedCardForCue(normSent) : '';
  row.innerHTML = `
    <div class="sub-row-inner">
      <button type="button" class="sub-chain-chk" data-chain-cue="${idx}" aria-label="Select subtitle to chain" title="Select to chain multiple subtitles (Shift+Click for range)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
      </button>
      <div class="sub-meta-float">
        ${minedCardId
          ? `<button type="button" class="sub-card-btn is-anki-star" data-open-anki-star="${esc(minedCardId)}" title="Anki Card — click to open in Card Creator">${IC_ANKI_STAR}</button>`
          : `<button type="button" class="sub-card-btn" data-mine-cue="${idx}" title="Create Anki Card (C)"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>`}
      </div>
      <div class="sub-text">${tokensHtml}</div>
    </div>`;
  if (minedCardId) row.classList.add('has-anki-star');

  computeRowTier(row);
  return row;
}

function updateSubHeadUI() {
  $('#d-sub-btn').classList.toggle('on', curTab === 'subs');
  $('#sub-head-title').textContent = currentTrack ? currentTrack.ep.title : '';
  if (curTab === 'subs' && $('#sg-off-val')) {
    $('#sg-off-val').textContent = `${subOffset > 0 ? '+' : ''}${subOffset.toFixed(1)}s`;
  }
}

// Called ONLY when track changes, Reveal All toggles, or generating state changes — NEVER on tick or hover!
// Places all cues once so scrollHeight never jumps mid-playback (zero scroll jerking!).
function rebuildSubtitleFeed() {
  if (typeof clearSubChain === 'function') clearSubChain('anime');
  updateSubHeadUI();
  const feed = $('#sub-feed');
  feed.innerHTML = '';
  subRenderedCount = 0;
  subCamInited = false;

  if (!currentTrack) {
    feed.innerHTML = `<div class="sub-empty-box">Play an episode to follow subtitles</div>`;
    if (typeof syncStageSubDock === 'function') syncStageSubDock(false, true);
    return;
  }
  if (subGenerating) {
    feed.innerHTML = `<div class="sub-empty-box"><span>Syncing Japanese audio with local Whisper…</span></div>`;
    if (typeof syncStageSubDock === 'function') syncStageSubDock(false, true);
    return;
  }
  if (!subCues.length) {
    feed.innerHTML = `<div class="sub-empty-box">No Japanese subtitles available for this episode yet.</div>`;
    if (typeof syncStageSubDock === 'function') syncStageSubDock(false, true);
    return;
  }

  const revealThrough = Math.max(subCueIdx, subMaxSeen);
  const frag = document.createDocumentFragment();
  for (let i = 0; i < subCues.length; i++) {
    const submerged = !subRevealAll && i > revealThrough;
    frag.appendChild(createSubRowEl(subCues[i], i, submerged));
  }
  feed.classList.toggle('reveal-all', subRevealAll);
  feed.appendChild(frag);
  subRenderedCount = subCues.length;
  applyLearningHighlightCooldown(feed, subCues, getActiveSubEpKey(false));
  applyCueStatesInPlace(false);
  requestAnimationFrame(() => {
    if (curTab === 'subs') {
      if ($('#v-subs')?.classList.contains('vid-mode')) {
        const sc = $('#sub-scroll');
        if (sc) sc.scrollTop = 0;
        updateSubWaterfallDepth();
        return;
      }
      const target = computeContinuousSubTargetY();
      if (target !== null) {
        const sc = $('#sub-scroll');
        isCamScrolling = true;
        sc.scrollTop = target;
        subCamY = target;
        subCamInited = true;
        isCamScrolling = false;
      }
      updateSubDepthOptics();
      ensureSubCameraRunning();
    }
  });
}

function computeContinuousSubTargetY() {
  if ($('#v-subs')?.classList.contains('vid-mode')) return 0;
  const sc = $('#sub-scroll');
  const feed = $('#sub-feed');
  if (!sc || !feed || !subCues.length) return null;
  const rows = feed.children;
  if (!rows.length || !rows[0].classList.contains('sub-row')) return null;

  const anchorIdx = subCueIdx >= 0 ? subCueIdx : Math.max(0, subMaxSeen);
  const curEl = rows[anchorIdx];
  if (!curEl) return null;

  let focal = sc.clientHeight * 0.50;
  if (isVideoFilename(currentTrack?.ep?.filename)) {
    const mainCol = $('.sub-main-col');
    const scRect = sc.getBoundingClientRect();
    const mainRect = mainCol ? mainCol.getBoundingClientRect() : scRect;
    const vidH = Math.min(Math.round(window.innerHeight * (window.innerWidth <= 680 ? 0.34 : 0.54)), Math.round(mainRect.width * 9 / 16));
    const tw = $('#local-trace-wrap');
    const traceH = (tw && !tw.hidden) ? tw.getBoundingClientRect().height : 0;
    const desiredCurTop = mainRect.top + vidH + 10 + (traceH ? traceH + 14 : 4);
    const desiredMidInSc = (desiredCurTop - scRect.top) + curEl.offsetHeight * 0.5;
    focal = Math.max(sc.clientHeight * 0.42, Math.min(sc.clientHeight * 0.72, desiredMidInSc));
  }
  const curMid = curEl.offsetTop + curEl.offsetHeight * 0.5;
  let desiredMid = curMid;

  // Continuously interpolate between current sentence and next sentence so scroll glides at calm constant velocity!
  if (anchorIdx + 1 < subCues.length && rows[anchorIdx + 1]) {
    const t = audio.currentTime + subOffset;
    const c0 = subCues[anchorIdx];
    const c1 = subCues[anchorIdx + 1];
    const span = Math.max(0.6, Math.min(8.0, c1.start - c0.start));
    if (t >= c0.start) {
      const frac = Math.max(0, Math.min(1, (t - c0.start) / span));
      const nextMid = rows[anchorIdx + 1].offsetTop + rows[anchorIdx + 1].offsetHeight * 0.5;
      desiredMid = curMid + (nextMid - curMid) * frac;
    }
  }
  return Math.max(0, desiredMid - focal);
}

// Top-down water-surface optics: binary-search visible rows + pure read pass -> batched write pass (ZERO layout thrashing!)
function updateSubDepthOptics() {
  const sc = $('#sub-scroll');
  const feed = $('#sub-feed');
  if (!sc || !feed || curTab !== 'subs') return;
  const viewH = sc.clientHeight || 1;
  const scrollTop = sc.scrollTop;
  const rows = feed.children;
  const len = rows.length;
  if (!len) return;
  const minY = scrollTop - 220;
  const maxY = scrollTop + viewH + 220;

  // Binary search first row near minY
  let lo = 0, hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].offsetTop + rows[mid].offsetHeight < minY) lo = mid + 1;
    else hi = mid;
  }

  // Phase 1: pure layout READS only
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

  // Phase 2: pure style WRITES only
  for (let j = 0; j < updates.length; j += 4) {
    const r = updates[j];
    r.style.setProperty('--depth-s', updates[j + 1]);
    r.style.setProperty('--depth-b', updates[j + 2]);
    r.style.setProperty('--depth-o', updates[j + 3]);
  }
}

function isAutoScrollPausedByDict() {
  return popOpen || shiftHeld;
}

function tickSubCamera(now) {
  subCamRaf = 0;
  if (curTab !== 'subs' || !subCues.length || subGenerating || !subAutoScroll || modeTransitioning || $('#v-subs')?.classList.contains('vid-mode')) {
    subCamLastMs = 0;
    return;
  }
  const dt = subCamLastMs ? Math.min(0.1, (now - subCamLastMs) / 1000) : 0.016;
  subCamLastMs = now;

  const sc = $('#sub-scroll');
  const inHarness = userAtBottom && !isAutoScrollPausedByDict();
  let settled = false;

  if (inHarness) {
    const target = computeContinuousSubTargetY();
    if (target !== null) {
      if (!subCamInited) { subCamY = sc.scrollTop; subCamInited = true; }
      const diff = target - subCamY;
      const speed = Math.abs(diff) > 36 ? 9.0 : 3.2;
      const alpha = 1 - Math.exp(-speed * dt);
      if (Math.abs(diff) < 0.35) {
        subCamY = target;
        settled = true;
      } else {
        subCamY = subCamY + diff * alpha;
      }
      if (Math.abs(sc.scrollTop - subCamY) > 0.25) {
        isCamScrolling = true;
        sc.scrollTop = subCamY;
        isCamScrolling = false;
        updateSubDepthOptics();
      }
    } else {
      settled = true;
    }
  } else {
    subCamY = sc.scrollTop;
    settled = true;
  }

  // Stop burning 60-120Hz rAF when audio is paused and camera has settled!
  if (curTab === 'subs' && subAutoScroll && (!audio.paused || !settled)) {
    subCamRaf = requestAnimationFrame(tickSubCamera);
  } else {
    subCamLastMs = 0;
  }
}

function ensureSubCameraRunning() {
  if ($('#v-subs')?.classList.contains('vid-mode')) return;
  if (!subCamRaf && curTab === 'subs' && subAutoScroll && subCues.length && !subGenerating) {
    subCamLastMs = performance.now();
    subCamRaf = requestAnimationFrame(tickSubCamera);
  }
}

function scrollSubsToBottom(smooth = true) {
  const sc = $('#sub-scroll');
  userAtBottom = true;
  $('#sub-jump-bottom').hidden = true;
  if ($('#v-subs')?.classList.contains('vid-mode')) {
    if (sc) {
      sc.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
      if (sc._syncInspect) sc._syncInspect(true);
    }
    subCamY = 0;
    subCamInited = true;
    updateSubWaterfallDepth();
    return;
  }
  const target = computeContinuousSubTargetY();
  if (target !== null) {
    if (smooth && subAutoScroll) {
      // Let the unified 60fps harness spring glide cleanly to target (zero fight with native scrollTo!)
      subCamY = sc.scrollTop;
      subCamInited = true;
    } else if (smooth) {
      progScrollUntil = Date.now() + 650;
      sc.scrollTo({ top: target, behavior: 'smooth' });
      subCamY = target;
      subCamInited = true;
    } else {
      isCamScrolling = true;
      sc.scrollTop = target;
      subCamY = target;
      subCamInited = true;
      isCamScrolling = false;
    }
    updateSubDepthOptics();
  }
  ensureSubCameraRunning();
}

function applyCylinderShizumu(rows, inspectOn, allRows = null) {
  const clearRow = r => {
    delete r.dataset.cylGone;
    r.style.removeProperty('--cyl-t');
    r.style.removeProperty('--cyl-f');
    r.style.removeProperty('--cyl-o');
    r.style.transform = '';
    r.style.opacity = '';
    r.style.filter = '';
  };
  if (inspectOn) {
    (allRows || rows).forEach(clearRow);
    return;
  }
  // Always keep the active live subtitle (.cur) flat & razor-sharp when mounted in narrow/portrait layout
  if (allRows) {
    allRows.forEach(r => { if (r.classList.contains('cur')) clearRow(r); });
  }
  const n = rows.length;
  rows.forEach((r, idx) => {
    const d = (n - 1) - idx; // 0 = most recent old sub right beneath the video / live cue
    if (d >= 4) {
      // Buried rows are already opacity 0: strip 3D transform + 9px Gaussian blur to avoid hundreds of invisible GPU layers!
      if (r.dataset.cylGone !== '1' || r.style.opacity !== '0') {
        r.dataset.cylGone = '1';
        r.style.removeProperty('--depth-s');
        r.style.removeProperty('--depth-b');
        r.style.removeProperty('--depth-o');
        r.style.removeProperty('--cyl-t');
        r.style.removeProperty('--cyl-f');
        r.style.setProperty('--cyl-o', '0');
        r.style.transform = '';
        r.style.filter = '';
        r.style.opacity = '0';
      }
      return;
    }
    delete r.dataset.cylGone;
    r.style.removeProperty('--depth-s');
    r.style.removeProperty('--depth-b');
    r.style.removeProperty('--depth-o');
    const tiltDeg = Math.min(46, 6 + d * 11);
    const scale = Math.max(0.78, 0.992 - d * 0.048);
    const op = d === 0 ? 0.80 : d === 1 ? 0.44 : d === 2 ? 0.17 : 0.04;
    const blur = d === 0 ? 0.4 : Math.min(9.0, 1.9 + (d - 1) * 2.5);
    const wfSide = getSangosWaterfallSide();
    let tf = `perspective(760px) rotateX(-${tiltDeg.toFixed(1)}deg) scale(${scale.toFixed(4)})`;
    if (wfSide === 'left') {
      tf = `perspective(760px) rotateY(${Math.min(34, 4 + d * 8).toFixed(1)}deg) scale(${scale.toFixed(4)})`;
    } else if (wfSide === 'right') {
      tf = `perspective(760px) rotateY(-${Math.min(34, 4 + d * 8).toFixed(1)}deg) scale(${scale.toFixed(4)})`;
    } else if (wfSide === 'above') {
      tf = `perspective(760px) rotateX(${tiltDeg.toFixed(1)}deg) scale(${scale.toFixed(4)})`;
    }
    const fl = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
    const opStr = op.toFixed(3);
    r.style.setProperty('--cyl-t', tf);
    r.style.setProperty('--cyl-f', fl);
    r.style.setProperty('--cyl-o', opStr);
    r.style.transform = tf;
    r.style.filter = fl === 'none' ? '' : fl;
    r.style.opacity = opStr;
  });
}

function getSangosWaterfallSide() {
  if (typeof window === 'undefined' || !window.SangOS || !window.SangOS.isOn()) return 'below';
  const wf = document.getElementById('sangos-atom-waterfall');
  return (wf && !wf.hidden && wf.dataset.wfSide) ? wf.dataset.wfSide : 'below';
}

function isWaterfallAtRestScroll(scrollEl) {
  if (!scrollEl) return true;
  const side = getSangosWaterfallSide();
  if (side === 'left') {
    const maxL = Math.max(0, scrollEl.scrollWidth - scrollEl.clientWidth);
    return maxL - scrollEl.scrollLeft <= 6;
  }
  if (side === 'right') return scrollEl.scrollLeft <= 6;
  if (side === 'above') {
    const maxT = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
    return maxT - scrollEl.scrollTop <= 6;
  }
  return scrollEl.scrollTop <= 4;
}

function bindWaterfallInspect(scrollEl, isVidFn, refreshFn) {
  if (!scrollEl || scrollEl._inspectBound) return;
  scrollEl._inspectBound = true;
  let pointerInside = false;
  let overSubBox = false;
  let enterTimer = 0;
  let leaveTimer = 0;
  let afkTimer = 0;
  let lastMoveX = -1, lastMoveY = -1;

  const setInspect = (on) => {
    const had = scrollEl.classList.contains('subs-inspect');
    if (had === on) return;
    scrollEl.classList.toggle('subs-inspect', on);
    refreshFn();
  };
  const clearAfk = () => {
    clearTimeout(afkTimer);
    afkTimer = 0;
    scrollEl.classList.remove('sub-mouse-afk');
  };
  const armAfkDefocus = () => {
    clearTimeout(afkTimer);
    afkTimer = setTimeout(() => {
      afkTimer = 0;
      if (!pointerInside || popOpen || shiftHeld) return;
      scrollEl.classList.add('sub-mouse-afk');
      if (isWaterfallAtRestScroll(scrollEl)) setInspect(false);
    }, 2600);
  };
  const scheduleLeave = (delayMs = 220, ignorePointer = false) => {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      if ((ignorePointer || !overSubBox) && isWaterfallAtRestScroll(scrollEl) && !popOpen && !shiftHeld) {
        setInspect(false);
      }
    }, delayMs);
  };

  scrollEl.addEventListener('pointerenter', e => {
    if (e.pointerType === 'touch') return;
    pointerInside = true;
    clearAfk();
    overSubBox = !!(e.target && e.target.closest && e.target.closest('.sub-row-inner'));
    if (!isVidFn()) return;
    if (overSubBox) {
      clearTimeout(leaveTimer);
      clearTimeout(enterTimer);
      enterTimer = setTimeout(() => {
        if (overSubBox && isVidFn()) setInspect(true);
      }, 200);
      armAfkDefocus();
    }
  });
  scrollEl.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    if (Math.hypot(e.clientX - lastMoveX, e.clientY - lastMoveY) < 2) return;
    lastMoveX = e.clientX;
    lastMoveY = e.clientY;
    pointerInside = true;
    clearAfk();
    const hitBox = !!(e.target && e.target.closest && e.target.closest('.sub-row-inner'));
    if (!isVidFn()) {
      overSubBox = hitBox;
      if (hitBox) armAfkDefocus();
      return;
    }
    if (hitBox) {
      overSubBox = true;
      clearTimeout(leaveTimer);
      if (!scrollEl.classList.contains('subs-inspect') && !enterTimer) {
        enterTimer = setTimeout(() => {
          enterTimer = 0;
          if (overSubBox && isVidFn()) setInspect(true);
        }, 200);
      }
      armAfkDefocus();
    } else {
      overSubBox = false;
      clearTimeout(enterTimer);
      enterTimer = 0;
      if (isWaterfallAtRestScroll(scrollEl) && !popOpen && !shiftHeld) scheduleLeave(200, false);
    }
  }, { passive: true });
  scrollEl.addEventListener('pointerleave', () => {
    pointerInside = false;
    overSubBox = false;
    clearTimeout(enterTimer);
    enterTimer = 0;
    clearAfk();
    if (!isVidFn()) return;
    if (isWaterfallAtRestScroll(scrollEl) && !popOpen && !shiftHeld) scheduleLeave(200, true);
  });
  scrollEl.addEventListener('wheel', e => {
    if (!isVidFn()) return;
    clearTimeout(enterTimer);
    enterTimer = 0;
    clearTimeout(leaveTimer);
    clearAfk();
    const wfSide = getSangosWaterfallSide();
    if (wfSide === 'left' || wfSide === 'right') {
      // Translate vertical wheel smoothly into horizontal tategaki history scroll!
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (wfSide === 'left' ? -e.deltaY : e.deltaY);
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && e.deltaY !== 0) {
        e.preventDefault();
        scrollEl.scrollLeft += delta;
      }
      const movingIntoHistory = wfSide === 'left' ? delta < 0 : delta > 0;
      if (movingIntoHistory || !isWaterfallAtRestScroll(scrollEl)) {
        setInspect(true);
        if (pointerInside) armAfkDefocus();
      } else {
        scheduleLeave(180, true);
      }
      return;
    }
    if (wfSide === 'above') {
      if (e.deltaY < 0 || !isWaterfallAtRestScroll(scrollEl)) {
        setInspect(true);
        if (pointerInside) armAfkDefocus();
      } else {
        scheduleLeave(180, true);
      }
      return;
    }
    if (e.deltaY > 0 || scrollEl.scrollTop > 4) {
      setInspect(true);
      if (pointerInside) armAfkDefocus();
    } else if (e.deltaY < 0 && scrollEl.scrollTop + e.deltaY <= 4) {
      // Scrolling back up to the top restores the 3D previous-subtitle fade cleanly!
      scheduleLeave(180, true);
    }
  }, { passive: false });
  scrollEl.addEventListener('touchstart', () => {
    if (!isVidFn()) return;
    clearTimeout(enterTimer);
    enterTimer = 0;
    clearTimeout(leaveTimer);
    clearAfk();
    setInspect(true);
  }, { passive: true });
  scrollEl.addEventListener('touchend', () => {
    if (!isVidFn()) return;
    if (isWaterfallAtRestScroll(scrollEl)) scheduleLeave(1400, true);
  }, { passive: true });
  scrollEl.addEventListener('touchcancel', () => {
    if (!isVidFn()) return;
    if (isWaterfallAtRestScroll(scrollEl)) scheduleLeave(400, true);
  }, { passive: true });
  scrollEl.addEventListener('scroll', () => {
    if (!isVidFn()) return;
    if (!isWaterfallAtRestScroll(scrollEl)) {
      clearTimeout(enterTimer);
      enterTimer = 0;
      clearTimeout(leaveTimer);
      setInspect(true);
    } else if (!popOpen && !shiftHeld) {
      scheduleLeave(overSubBox ? 900 : 200, !overSubBox);
    }
  }, { passive: true });
  scrollEl._syncInspect = (forceOff = false) => {
    clearTimeout(enterTimer);
    enterTimer = 0;
    clearTimeout(leaveTimer);
    clearAfk();
    if (forceOff || (!overSubBox && isWaterfallAtRestScroll(scrollEl) && !popOpen && !shiftHeld)) {
      setInspect(false);
    }
  };
}

// A normal video feed is a visible prefix ending at the current cue, then
// submerged rows. Remember the *rendered* position (seeks may set the player
// index before repainting). Replacing the first row invalidates the snapshot.
const renderedCuePositions = new WeakMap();
function videoCueWindow(rows, current, latest, enabled) {
  const first = rows[0];
  const prev = renderedCuePositions.get(first);
  const normal = enabled && !modeTransitioning && current === latest && current >= 0 && current < rows.length;
  if (normal) {
    renderedCuePositions.set(first, { current, count: rows.length, depthReady: false });
    if (prev && prev.count === rows.length) {
      const from = Math.min(prev.current, current);
      return {
        from,
        until: Math.max(prev.current, current) + 1,
        depthFrom: prev.depthReady ? Math.max(0, from - 4) : null,
      };
    }
  } else {
    // Audio pre-reveal, silence, lookup holds, reveal-all and mode changes.
    renderedCuePositions.delete(first);
  }
  return { from: 0, until: rows.length, depthFrom: null };
}

function paintVideoWaterfall(feed, clear, depthFrom) {
  const rows = feed.children;
  const pos = renderedCuePositions.get(rows[0]);
  if (pos) pos.depthReady = !clear;
  if (pos && !clear && depthFrom != null) {
    // Only the last four visible rows have depth. Include the old four too
    // on forward seeks so lines that just left the window get buried.
    const past = [];
    for (let i = depthFrom; i < pos.current; i++) past.push(rows[i]);
    applyCylinderShizumu(past, false, [rows[pos.current]]);
    return;
  }
  const all = [...feed.querySelectorAll('.sub-row')];
  const past = clear ? [] : all.filter(r => !r.classList.contains('submerged') && !r.classList.contains('cur'));
  applyCylinderShizumu(past, clear, all);
}

let subFlipTimer = 0;
function updateSubWaterfallDepth(depthFrom = null) {
  const feed = $('#sub-feed');
  if (!feed) return;
  if (!$('#v-subs')?.classList.contains('vid-mode')) {
    updateSubDepthOptics();
    return;
  }
  const sc = $('#sub-scroll');
  const inspecting = !!(sc && (sc.classList.contains('subs-inspect') || !isWaterfallAtRestScroll(sc)));
  paintVideoWaterfall(feed, subRevealAll || inspecting, depthFrom);
}

function applyCueStatesInPlace(shouldSnap) {
  const feed = $('#sub-feed');
  const rows = feed.children;
  const t = audio.currentTime + subOffset;
  const isVid = $('#v-subs')?.classList.contains('vid-mode');
  const revealThrough = Math.max(subCueIdx, subMaxSeen);
  const newlyRevealed = [];
  feed.classList.toggle('reveal-all', subRevealAll);

  const span = videoCueWindow(rows, subCueIdx, subMaxSeen, isVid && !subRevealAll);
  for (let i = span.from; i < span.until; i++) {
    const r = rows[i];
    if (!r.classList.contains('sub-row')) continue;
    const idx = Number(r.dataset.subIdx);
    const isCur = idx === subCueIdx;
    const isPast = idx < subCueIdx || (subCueIdx < 0 && idx <= subMaxSeen);
    // In Video waterfall mode, NEVER pre-reveal future lines above cur (matches ImmersionTube 1:1!)
    // In Audio-only mode, smoothly surface approaching lines 0.55s early from the bottom.
    const approaching = !isVid && subCues[idx] && t >= subCues[idx].start - 0.55;
    const shouldSub = !subRevealAll && idx > revealThrough && !approaching;
    const wasSub = r.classList.contains('submerged');
    const wasCur = r.classList.contains('cur');
    const wasHiddenInFeed = wasSub || (isVid && !subRevealAll && wasCur);
    const nowHiddenInFeed = shouldSub || (isVid && !subRevealAll && isCur);
    if (wasSub !== shouldSub) {
      r.classList.toggle('submerged', shouldSub);
    }
    if (wasHiddenInFeed && !nowHiddenInFeed) {
      newlyRevealed.push(r);
    }
    r.classList.toggle('cur', isCur);
    r.classList.toggle('past', !isCur && isPast);
    r.classList.toggle('future', !isCur && !isPast);
    if (isCur && !wasCur && !audio.paused) {
      recordLiveLearningHighlight(r, getActiveSubEpKey(false));
    }
  }
  if (typeof syncStageSubDock === 'function') syncStageSubDock(false);

  const wfVisible = curTab === 'subs' || (typeof window !== 'undefined' && window.SangOS && window.SangOS.isOn() && window.SangOS.isTabVisible('waterfall'));
  if (wfVisible) {
    if (isVid) {
      updateSubWaterfallDepth(span.depthFrom);
      const wfSide = getSangosWaterfallSide();
      // Axis-aware FLIP liquid pour: flows away from the Stage seam (down, up, right->left, or left->right!)
      if (!subRevealAll && newlyRevealed.length > 0 && newlyRevealed.length <= 3 && userAtBottom) {
        let delta = 0;
        const isVert = wfSide === 'left' || wfSide === 'right';
        for (const r of newlyRevealed) {
          delta += isVert ? (r.offsetWidth + 10) : (r.offsetHeight + 6);
          r.classList.remove('yt-fresh');
          void r.offsetWidth;
          r.classList.add('yt-fresh');
          setTimeout(() => r.classList.remove('yt-fresh'), 580);
        }
        if (delta > 0) {
          clearTimeout(subFlipTimer);
          const durMs = Math.min(720, Math.max(400, Math.round(310 + delta * 2.0)));
          feed.style.transition = 'none';
          if (wfSide === 'left') {
            feed.style.transform = `translate3d(${delta}px,0,0)`;
          } else if (wfSide === 'right') {
            feed.style.transform = `translate3d(${-delta}px,0,0)`;
          } else if (wfSide === 'above') {
            feed.style.transform = `translate3d(0,${delta}px,0)`;
          } else {
            feed.style.transform = `translate3d(0,${-delta}px,0)`;
          }
          void feed.offsetHeight;
          feed.style.transition = `transform ${durMs}ms cubic-bezier(.19,1,.22,1)`;
          feed.style.transform = 'translate3d(0,0,0)';
          subFlipTimer = setTimeout(() => { feed.style.transition = ''; feed.style.transform = ''; }, durMs + 40);
        }
      }
      if (subAutoScroll && (userAtBottom || shouldSnap) && !isAutoScrollPausedByDict()) {
        const sc = $('#sub-scroll');
        if (sc && !subRevealAll) {
          if (wfSide === 'left') {
            const targetL = Math.max(0, sc.scrollWidth - sc.clientWidth);
            if (Math.abs(sc.scrollLeft - targetL) > 2) sc.scrollLeft = targetL;
          } else if (wfSide === 'right') {
            if (sc.scrollLeft > 2) sc.scrollLeft = 0;
          } else if (wfSide === 'above') {
            const targetT = Math.max(0, sc.scrollHeight - sc.clientHeight);
            if (Math.abs(sc.scrollTop - targetT) > 2) sc.scrollTop = targetT;
          } else if (sc.scrollTop > 2) {
            sc.scrollTo({ top: 0, behavior: shouldSnap ? 'smooth' : 'auto' });
          }
        } else if (subRevealAll && subCueIdx >= 0 && rows[subCueIdx]) {
          rows[subCueIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    } else {
      // Clear any leftover video-mode inline opacity/filter/cylinder transform before audio depth optics run
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].style.opacity) rows[i].style.opacity = '';
        if (rows[i].style.filter) rows[i].style.filter = '';
        if (rows[i].style.transform) rows[i].style.transform = '';
      }
      if (shouldSnap && subAutoScroll && userAtBottom && !isAutoScrollPausedByDict()) {
        scrollSubsToBottom(true);
      }
      updateSubDepthOptics();
      ensureSubCameraRunning();
    }
  }
}

// Runs smoothly every ~160ms — ZERO innerHTML rebuilds, identical sticky-active cue logic & FLIP waterfall as ImmersionTube!
const SUB_LINGER_SECS = 5.0; // Lower main video subtitle to join the waterfall after 5s of silence

// Cue timing is fixed for the lifetime of a track array. Shared by the player,
// mini-player and attention tracker, but never keyed by an account or media ID.
const subtitleCursors = new WeakMap();
function subtitlePosition(cues, t, holding = false, linger = SUB_LINGER_SECS) {
  let cursor = subtitleCursors.get(cues);
  if (!cursor || cursor.length !== cues.length) {
    cursor = { length: cues.length, time: -Infinity, index: -1 };
    subtitleCursors.set(cues, cursor);
  }
  // A passed prefix stays passed as time advances. Recheck its final cue
  // (linger and lookup can change), then visit only newly reached cues.
  // On a rewind, replay the original scan even for unsorted/overlapping cues.
  const from = typeof t === 'number' && typeof cursor.time === 'number' && t >= cursor.time ? Math.max(0, cursor.index) : 0;
  let active = -1;
  let latestPassed = -1;
  for (let i = from; i < cues.length; i++) {
    const cue = cues[i];
    const endT = Number(cue.end) > Number(cue.start) ? cue.end : cue.start + 2.5;
    if (t >= cue.start - 0.08 && t <= endT + 0.35) {
      active = i;
    } else if (t > endT + 0.35) {
      active = (t <= endT + linger || holding) ? i : -1;
    } else {
      break;
    }
    latestPassed = i;
  }
  cursor.index = latestPassed;
  cursor.time = t;
  return { active, latestPassed };
}

function syncSubtitleToAudio(forceScroll = false) {
  if (!subCues.length || subGenerating) return;
  const t = audio.currentTime + subOffset;
  const isVid = $('#v-subs')?.classList.contains('vid-mode');
  const holdingStageLookup = popOpen && !!popAnchorEl?.closest('#local-stage-sub, #fs-sub-local, #pip-sub-tab');
  const { active, latestPassed } = subtitlePosition(subCues, t, holdingStageLookup);
  let found = active;
  // Hold the active stage cue frozen through incoming subtitles while a dictionary lookup is open
  // (even when pause-on-hover is OFF) so new cues never rip the anchor out from under your lookup!
  if (holdingStageLookup && subCueIdx >= 0 && !forceScroll) {
    found = subCueIdx;
  }

  const cueChanged = found !== subCueIdx;
  const maxChanged = latestPassed !== subMaxSeen;
  subMaxSeen = latestPassed;
  if (cueChanged) subCueIdx = found;

  if (subRenderedCount !== subCues.length) {
    rebuildSubtitleFeed();
    return;
  }

  // Skip redundant full-feed DOM sweeps when cue hasn't changed (BOTH video AND audio modes!)
  if (!cueChanged && !maxChanged && !forceScroll) {
    if (!isVid && !audio.paused) ensureSubCameraRunning();
    updateEphemeralSynopsis();
    return;
  }

  applyCueStatesInPlace(forceScroll);
  updateEphemeralSynopsis();
  if (cueChanged) {
    if (idleP > 0.04) renderIdleSubtitles();
    // Priority Purple chime (for flagged high-confidence unknown words!) or organic T1 (i+1) chime
    if (found >= 0 && !audio.paused && !pingedCues.has(found)) {
      const curRow = $('#sub-feed').children[found];
      if (curRow && curRow.classList.contains('has-priority')) {
        pingedCues.add(found);
        playPriorityChime();
      } else if (curRow && curRow.classList.contains('t1') && !curRow.classList.contains('star-hl-none')) {
        pingedCues.add(found);
        playT1Ping(parseFloat(curRow.dataset.t1Score || '0.85'));
      }
    }
  }
}

let lastPointerWasTouch = false;
document.addEventListener('pointerdown', e => {
  lastPointerWasTouch = (e.pointerType === 'touch' || e.pointerType === 'pen');
}, { passive: true, capture: true });

// Keep DM composer & popovers cleanly above the iPadOS / iOS virtual keyboard!
if (window.visualViewport) {
  const syncVisualViewportKb = () => {
    const vv = window.visualViewport;
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--vv-kb', `${kb}px`);
    document.body.classList.toggle('kb-open', kb > 110);
  };
  window.visualViewport.addEventListener('resize', syncVisualViewportKb, { passive: true });
  window.visualViewport.addEventListener('scroll', syncVisualViewportKb, { passive: true });
}

// ================= UNIFIED DEVICE-MODE TRUTH SOURCE (PC vs Mobile) =================
// Interaction mechanics belong STRICTLY to `isMobileMode()` (`html.mode-mobile` vs `html.mode-pc`) —
// NEVER browser window width! A narrow window on PC keeps Shift+hover floating dict, Click=Known,
// desktop /stream/, hover HUDs, and scroll-wheel fade across ALL window dimensions.
const isMobileMode = () => /iPad|iPhone|iPod|Android|Mobile/i.test(navigator.userAgent)
  || (window.matchMedia('(hover: none) and (pointer: coarse)').matches && !window.matchMedia('(pointer: fine)').matches);
const isPhoneDevice = () => isMobileMode() && Math.min(window.innerWidth, window.innerHeight) <= 680;
const isTouchMobile = () => lastPointerWasTouch || isMobileMode();
const isTapLookupDevice = () => isMobileMode();
function syncDeviceModeClass() {
  const mob = isMobileMode();
  document.documentElement.classList.toggle('mode-mobile', mob);
  document.documentElement.classList.toggle('mode-pc', !mob);
}
syncDeviceModeClass();
window.addEventListener('resize', syncDeviceModeClass, { passive: true });

function syncMobileBackdrop() {
  const bd = $('#mobile-sheet-backdrop');
  if (!bd) return;
  const inFs = typeof getActiveFsEl === 'function' && !!getActiveFsEl();
  const isMobSheet = window.innerWidth <= 680 && !inFs;
  const isDictBottomSheet = isMobileMode() && isMobSheet;
  const dp = $('#dict-pop');
  const dictShown = !!(isDictBottomSheet && popOpen && dp && dp.classList.contains('open') && dp.parentElement === document.body);
  const gearEl = $('#sub-gear-pop');
  const gearShown = !!(isMobSheet && gearEl && !gearEl.hidden && !gearEl.classList.contains('in-stage'));
  const epEl = $('#sub-ep-pop');
  const epShown = !!(isMobSheet && epEl && !epEl.hidden && !epEl.classList.contains('in-stage'));
  bd.classList.toggle('open', dictShown || gearShown || epShown);
}
function dismissAllMobileSheets(resumePlayback = true) {
  closeDictPop(resumePlayback);
  if (typeof closeSubGearPop === 'function' && !$('#sub-gear-pop')?.hidden) closeSubGearPop();
  if (typeof closeSubEpPop === 'function' && !$('#sub-ep-pop')?.hidden) closeSubEpPop();
  if (typeof closeDmSharePop === 'function') closeDmSharePop(false);
  if (typeof closePartyPop === 'function') closePartyPop();
  else if ($('#dm-share-pop') && !$('#dm-share-pop').hidden) $('#dm-share-pop').hidden = true;
  if ($('#ep-syn-pop') && !$('#ep-syn-pop').hidden) $('#ep-syn-pop').hidden = true;
  $('#mobile-sheet-backdrop')?.classList.remove('open');
}
if ($('#mobile-sheet-backdrop')) {
  $('#mobile-sheet-backdrop').addEventListener('click', e => {
    e.stopPropagation();
    dismissAllMobileSheets(true);
  });
}

/* ================= Yomitan-style Shift+Hover Popout Dictionary (Tap Bottom Sheet strictly on Mobile!) ================= */
function positionDictPop(anchorEl) {
  const pop = $('#dict-pop');
  if (!anchorEl) return;
  if (isMobileMode() && window.innerWidth <= 680) {
    pop.style.left = '';
    pop.style.top = '';
    pop.style.bottom = '';
    pop.style.maxHeight = '';
    return;
  }
  const vv = window.visualViewport;
  const vw = vv ? vv.width : window.innerWidth;
  const vh = vv ? vv.height : window.innerHeight;
  const vTop = vv ? vv.offsetTop : 0;
  const r = anchorEl.getBoundingClientRect();
  const pw = Math.min(350, vw - 20);
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(10, Math.min(left, vw - pw - 10));
  pop.style.left = left + 'px';

  // Poker tokens on the 3D table always prefer opening cleanly ABOVE the hovered token
  const isPokerToken = !!(anchorEl.closest && anchorEl.closest('#td-poker-stage'));
  const bottomGuard = window.innerWidth <= 1120 ? 78 : 88;
  const spaceBelow = (vTop + vh) - r.bottom - bottomGuard;
  const spaceAbove = r.top - vTop - 16;
  if (isPokerToken && spaceAbove >= 140) {
    pop.style.top = 'auto';
    pop.style.bottom = Math.max(10, (window.innerHeight - r.top) + 12) + 'px';
    pop.style.maxHeight = Math.max(160, Math.min(360, spaceAbove - 10)) + 'px';
    return;
  }
  if (spaceBelow >= 175 || spaceBelow >= spaceAbove) {
    pop.style.top = Math.max(vTop + 10, r.bottom + 8) + 'px';
    pop.style.bottom = 'auto';
    pop.style.maxHeight = Math.max(160, Math.min(380, spaceBelow + 56)) + 'px';
  } else {
    pop.style.top = 'auto';
    pop.style.bottom = Math.max(10, (window.innerHeight - r.top) + 8) + 'px';
    pop.style.maxHeight = Math.max(160, Math.min(380, spaceAbove - 10)) + 'px';
  }
}

function activeSeriesIdForDict() {
  if (curTab === 'wordmap' && wmAnimeId) return wmAnimeId;
  if (currentTrack?.anime?.id) return currentTrack.anime.id;
  return wmAnimeId || null;
}

function renderPitchKanaHtml(text, pitchArr) {
  if (!text) return '';
  if (!pitchArr || !pitchArr.length) return esc(text);
  const downstep = parseInt(pitchArr[0], 10);
  if (isNaN(downstep) || downstep < 0) return esc(text);
  // Split kana string into Japanese morae (attaching small combining kana ゃゅょぁぃぅぇぉ to prior char)
  const chars = [...text];
  const morae = [];
  const smallSet = new Set(['ゃ','ゅ','ょ','ぁ','ぃ','ぅ','ぇ','ぉ','ゎ','ャ','ュ','ョ','ァ','ィ','ゥ','ェ','ォ','ヮ']);
  for (const ch of chars) {
    if (smallSet.has(ch) && morae.length) morae[morae.length - 1] += ch;
    else morae.push(ch);
  }
  if (!morae.length) return esc(text);
  const spans = morae.map((m, idx) => {
    let hi = false, drop = false;
    if (downstep === 0) {
      hi = idx >= 1;
    } else if (downstep === 1) {
      hi = idx === 0;
      drop = idx === 0;
    } else {
      hi = idx >= 1 && idx < downstep;
      drop = idx === downstep - 1;
    }
    const cls = 'pm' + (hi ? ' hi' : '') + (drop ? ' drop' : '');
    return `<span class="${cls}">${esc(m)}</span>`;
  }).join('');
  return `<span class="pitch-word" title="Tokyo pitch accent">${spans}</span>`;
}

function extractTokenContext(tokEl) {
  const word = tokEl.dataset.word || '';
  const surf = tokEl.dataset.surf || word;
  const pos = tokEl.dataset.pos || '';
  const subPos = tokEl.dataset.subpos || '';
  const read = tokEl.dataset.read || '';
  const legacyCtx = tokEl.dataset.ctx || surf;

  let sentence = '';
  let before = '';
  let after = '';
  let prevCue = '';
  let nextCue = '';
  let ts = null;
  let videoId = '';
  let animeId = activeSeriesIdForDict() || '';
  let title = '';
  let channel = '';

  const subRow = tokEl.closest('.sub-row[data-sub-idx]');
  const isPip = !!tokEl.closest('#pip-sub-tab');
  let cue = null;
  let cues = null;
  let cueIdx = -1;
  let isYt = false;

  if (subRow) {
    cueIdx = +subRow.dataset.subIdx;
    isYt = !!(subRow.closest('#yt-feed') || subRow.closest('#fs-overlay-yt') || subRow.closest('#yt-stage-sub'));
    cues = isYt ? ytCues : subCues;
    cue = cues && cues[cueIdx] ? cues[cueIdx] : null;
  } else if (isPip) {
    isYt = activeMediaSource === 'yt';
    cues = isYt ? ytCues : subCues;
    cueIdx = isYt ? ytCueIdx : subCueIdx;
    if (cueIdx < 0) cueIdx = Math.max(0, isYt ? ytMaxSeen : subMaxSeen);
    cue = cues && cues[cueIdx] ? cues[cueIdx] : null;
  }

  if (cue) {
    sentence = (cue.text || '').replace(/\s+/g, ' ').trim();
    ts = typeof cue.start === 'number' ? cue.start : null;
    if (cues && cueIdx > 0 && cues[cueIdx - 1]) prevCue = (cues[cueIdx - 1].text || '').replace(/\s+/g, ' ').trim();
    if (cues && cueIdx >= 0 && cues[cueIdx + 1]) nextCue = (cues[cueIdx + 1].text || '').replace(/\s+/g, ' ').trim();
    if (isYt && ytCurrentVideo) {
      videoId = ytCurrentVideo.id || '';
      title = ytCurrentVideo.title || '';
      channel = ytCurrentVideo.channel || '';
      animeId = '';
    } else if (!isYt && currentTrack) {
      animeId = currentTrack.anime?.id || animeId;
      title = currentTrack.anime?.title || '';
    }
  } else {
    // Fallback for Dictionary Studio, Clip Popover, DM cards, AI messages, or inline Japanese sentence containers
    const dsSent = tokEl.dataset.sent || '';
    const dsAid = tokEl.dataset.anime || '';
    const dsTitle = tokEl.dataset.title || '';
    if (dsAid) animeId = dsAid;
    if (dsTitle) title = dsTitle;
    if (dsSent) {
      sentence = dsSent;
    } else {
      const sentBox = tokEl.closest('.sub-text, .ca-sent, .dm-txt, .ai-msg-body, .ds-ex-sent, .ds-mono-item, .clip-pop-sub');
      if (sentBox) {
        const fullTxt = (sentBox.textContent || '').replace(/\s+/g, ' ').trim();
        if (fullTxt.length >= surf.length + 2 && fullTxt.length <= 220) {
          sentence = fullTxt;
        }
      } else if (legacyCtx.length > surf.length + 2) {
        sentence = legacyCtx;
      }
    }
  }

  if (sentence && surf) {
    const rawOff = tokEl.dataset.off !== undefined ? Number(tokEl.dataset.off) : -1;
    let idx = -1;
    if (rawOff >= 0 && sentence.slice(rawOff, rawOff + surf.length) === surf) {
      idx = rawOff;
    } else {
      idx = sentence.indexOf(surf);
    }
    if (idx >= 0) {
      before = sentence.slice(0, idx);
      after = sentence.slice(idx + surf.length);
    }
  }

  return {
    word,
    surf,
    pos,
    subPos,
    read,
    legacyCtx,
    sentence,
    before,
    after,
    prevCue,
    nextCue,
    ts,
    videoId,
    animeId,
    title,
    channel,
  };
}

function applyContextualResultToPop(contextual, rawEntries) {
  if (!contextual || !popMeta) return;
  popMeta.contextual = contextual;
  popMeta.cachedContextual = contextual;
  popMeta.ctxLoading = false;

  // Deep-clone entries array lightly so sense promotion doesn't mutate cached raw entries across sentences
  let entries = Array.isArray(rawEntries)
    ? rawEntries.map(e => ({ ...e, senses: Array.isArray(e.senses) ? e.senses.map(s => ({ ...s })) : [] }))
    : [];

  if (contextual.regrounded_entry && contextual.regrounded_entry.word) {
    const rg = {
      ...contextual.regrounded_entry,
      senses: Array.isArray(contextual.regrounded_entry.senses)
        ? contextual.regrounded_entry.senses.map(s => ({ ...s }))
        : [],
    };
    entries = [rg, ...entries.filter(e => !(e.word === rg.word && e.reading === rg.reading))];
    // Keep popWord anchored to the token's canonical dictionary lemma so marking Known/Unknown
    // ALWAYS applies to the exact boiled-down dictionary word — never hijacked by an alternate sense!
  } else if (typeof contextual.selected_entry_idx === 'number' && contextual.selected_entry_idx >= 0 && entries[contextual.selected_entry_idx]) {
    const ei = contextual.selected_entry_idx;
    if (ei > 0) {
      const [chosen] = entries.splice(ei, 1);
      entries.unshift(chosen);
    }
    const top = entries[0];
    const si = contextual.selected_sense_idx;
    if (typeof si === 'number' && si > 0 && top.senses[si]) {
      const [chosenSense] = top.senses.splice(si, 1);
      top.senses.unshift(chosenSense);
    }
  }

  popData = entries;
}

async function requestContextualDict(ctxInfo, lookupSeq, rawEntries, force = false) {
  if (!ctxInfo || !ctxInfo.sentence || ctxInfo.sentence.length < 3) return;
  const ctxKey = `${ctxInfo.animeId || ctxInfo.videoId}|${ctxInfo.surf}|${ctxInfo.word}|${ctxInfo.sentence.slice(0, 120)}`;
  if (!force && dictCtxClientCache.has(ctxKey)) {
    if (popOpen && popLookupSeq === lookupSeq && popMeta) {
      popMeta.ctxOpen = true;
      applyContextualResultToPop(dictCtxClientCache.get(ctxKey), rawEntries);
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }

  if (popCtxAbort) { try { popCtxAbort.abort(); } catch {} }
  const ctrl = new AbortController();
  popCtxAbort = ctrl;

  if (popMeta && popLookupSeq === lookupSeq) {
    popMeta.ctxLoading = true;
    popMeta.ctxOpen = true;
    renderDictPop();
  }

  try {
    const res = await api('/api/dict/context', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        q: ctxInfo.surf,
        lemma: ctxInfo.word,
        pos: ctxInfo.pos,
        sub_pos: ctxInfo.subPos,
        read: ctxInfo.read,
        before: ctxInfo.before,
        after: ctxInfo.after,
        sentence: ctxInfo.sentence,
        prev_cue: ctxInfo.prevCue,
        next_cue: ctxInfo.nextCue,
        anime_id: ctxInfo.animeId,
        video_id: ctxInfo.videoId,
        title: ctxInfo.title,
        channel: ctxInfo.channel,
        ts: ctxInfo.ts,
        force: !!force,
      }),
    });
    if (ctrl.signal.aborted) return;
    if (res && res.ok && res.contextual) {
      dictCtxClientCache.set(ctxKey, res.contextual);
      if (popOpen && popLookupSeq === lookupSeq && popMeta) {
        popMeta.ctxOpen = true;
        applyContextualResultToPop(res.contextual, rawEntries);
        renderDictPop();
        if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
      }
    } else if (popOpen && popLookupSeq === lookupSeq && popMeta) {
      popMeta.ctxLoading = false;
      popMeta.ctxOpen = false;
      renderDictPop();
      if (res && res.error) toast(res.error, true);
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    if (popOpen && popLookupSeq === lookupSeq && popMeta) {
      popMeta.ctxLoading = false;
      popMeta.ctxOpen = false;
      renderDictPop();
    }
  }
}

function toggleContextualDict() {
  if (!popMeta || !popMeta.ctxInfo) return;
  if (popMeta.ctxLoading) return;
  if (popMeta.ctxOpen && popMeta.contextual) {
    popMeta.ctxOpen = false;
    // Restore clean local statistically-ranked entries when collapsing AI drawer
    if (Array.isArray(popMeta.rawEntries) && popMeta.rawEntries.length) {
      popData = popMeta.rawEntries;
      if (popMeta.ctxInfo.word) popWord = popMeta.ctxInfo.word;
    }
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  const existing = popMeta.contextual || popMeta.cachedContextual || null;
  if (existing && existing.contextual_meaning) {
    popMeta.ctxOpen = true;
    applyContextualResultToPop(existing, popMeta.rawEntries || popData || []);
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  requestContextualDict(popMeta.ctxInfo, popLookupSeq, popMeta.rawEntries || popData || [], false);
}

const IC_DICT_CTX = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.2L14.35 9.65L21.8 12L14.35 14.35L12 21.8L9.65 14.35L2.2 12L9.65 9.65Z"/></svg>';
const IC_DICT_SEND = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';
const IC_DICT_ADD = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
const IC_ST_KNOWN = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
const IC_ST_LEARNING = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.05" stroke-linecap="round" stroke-linejoin="round"><circle cx="6.5" cy="14" r="3.5"/><circle cx="17.5" cy="14" r="3.5"/><path d="M10 14h4"/><path d="M3 13.5l1.3-4.6A2 2 0 0 1 6.2 7.5H7.5"/><path d="M21 13.5l-1.3-4.6A2 2 0 0 0 17.8 7.5H16.5"/></svg>';
const IC_ST_UNKNOWN = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 8.5a3.7 3.7 0 0 1 7.2 1.2c0 2.5-3.7 3.2-3.7 5.3"/><circle cx="12" cy="19.2" r="1.2" fill="currentColor" stroke="none"/></svg>';
const IC_ST_IGNORE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>';

function getActivePopWord() {
  const topEntry = (popData && popData.length) ? popData[0] : null;
  return (topEntry && topEntry.word) ? topEntry.word : popWord;
}

function computeLiveMonoStats(defTokens, excludeWords = []) {
  if (!Array.isArray(defTokens) || !defTokens.length) return null;
  const exSet = new Set(excludeWords.filter(Boolean));
  let known = 0;
  let total = 0;
  const unknowns = [];
  for (const tk of defTokens) {
    if (!tk || tk.annotation) continue;
    const surf = tk.surface || '';
    const lem = tk.lemma || surf;
    const pos = tk.pos || '';
    if (!lem || pos === '記号' || !/[\u3040-\u30FF\u4E00-\u9FFF々]/.test(surf || lem)) continue;
    const st = getWordStatus(lem, !!tk.ignore);
    if (st === 'ignore') continue;
    if (exSet.has(lem) || exSet.has(surf)) continue;
    total++;
    if (st === 'known') {
      known++;
    } else if (!unknowns.includes(lem)) {
      unknowns.push(lem);
    }
  }
  const pct = total === 0 ? 0 : (unknowns.length > 0 ? Math.min(99, Math.floor((known * 100) / total)) : 100);
  const ready = total > 0 && (unknowns.length === 0 || (total >= 5 && unknowns.length <= 1 && pct >= 80));
  return { known, total, unknowns, pct, ready };
}

function renderMonoDefTokensHtml(defText, defTokens, excludeWords = []) {
  if (!Array.isArray(defTokens) || !defTokens.length) return esc(defText || '');
  const exSet = new Set(excludeWords.filter(Boolean));
  const fullSent = defText || defTokens.map(t => t.surface || '').join('');
  return defTokens.map(tk => {
    const surf = tk.surface || '';
    const lem = tk.lemma || surf;
    const read = tk.reading || '';
    const pos = tk.pos || '';
    const isAnnot = !!tk.annotation;
    const isPunct = pos === '記号' || !/[\u3040-\u30FF\u4E00-\u9FFF々]/.test(surf);
    const isIgn = !!tk.ignore || isAnnot || isPunct;
    const st = getWordStatus(lem, !!tk.ignore);
    const isEx = exSet.has(lem) || exSet.has(surf);
    const hasKanji = /[\u4E00-\u9FFF々]/.test(surf);
    const showFuri = hasKanji && read && read !== surf && !isAnnot && !isIgn && st !== 'known';
    const inner = showFuri ? `<ruby>${esc(surf)}<rt>${esc(read)}</rt></ruby>` : esc(surf);
    if (isPunct || isAnnot) return `<span>${inner}</span>`;
    if (isIgn || st === 'ignore') {
      return `<span class="tok dict-mono-tok ign" data-mono-tok="1" data-word="${esc(lem)}" data-surf="${esc(surf)}" data-read="${esc(read)}" data-autoign="1" data-sent="${esc(fullSent)}">${inner}</span>`;
    }
    const likelyCls = (st === 'unknown' && tk.likely) ? ' likely' : '';
    return `<span class="tok dict-mono-tok st-${esc(isEx ? 'known' : st)}${likelyCls}" data-mono-tok="1" data-word="${esc(lem)}" data-surf="${esc(surf)}" data-read="${esc(read)}" data-autoign="0" data-sent="${esc(fullSent)}" title="Click or Shift+Hover to look up ${esc(lem)}">${inner}</span>`;
  }).join('');
}

function positionSubDictPop(tokEl) {
  const sp = $('#dict-sub-pop');
  if (!sp) return;
  const pop = $('#dict-pop');
  const pr = pop && pop.classList.contains('open') ? pop.getBoundingClientRect() : null;
  const r = tokEl ? tokEl.getBoundingClientRect() : pr;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(416, vw - 24);
  const h = Math.min(sp.offsetHeight || (pr ? pr.height : 280), vh - 24);

  // Align flush with #dict-pop's top edge, right beside it (right preferred, left fallback)
  let left = r ? r.left : 12;
  let top = pr ? pr.top : (r ? r.bottom + 8 : 12);
  if (pr && pr.right + w + 14 <= vw) {
    left = pr.right + 10;
    top = Math.max(12, Math.min(vh - h - 12, pr.top));
  } else if (pr && pr.left - w - 14 >= 0) {
    left = pr.left - w - 10;
    top = Math.max(12, Math.min(vh - h - 12, pr.top));
  } else if (pr) {
    left = Math.max(12, Math.min(vw - w - 12, pr.left));
    top = pr.bottom + 10;
    if (top + h > vh - 12) top = Math.max(12, pr.top - h - 10);
  } else {
    left = Math.max(12, Math.min(vw - w - 12, left));
    top = Math.max(12, Math.min(vh - h - 12, top));
  }
  sp.style.left = `${Math.round(left)}px`;
  sp.style.top = `${Math.round(top)}px`;
}

// Single-Source-of-Truth Dictionary Popup HTML Builder (used by BOTH #dict-pop AND nested #dict-sub-pop — ZERO duplicate legacy markup!)
function buildDictPopHtml(cfg) {
  const {
    word,
    data,
    meta = null,
    anchorEl = null,
    expanded = false,
    monoIdx = -1,
    monoDictsOpen = false,
    enRevealed = false,
    historyStack = [],
    isSub = false,
  } = cfg;
  const topEntry = (Array.isArray(data) && data.length) ? data[0] : null;
  const topWord = topEntry ? topEntry.word : null;
  const activeHeadword = topWord || word;
  const autoIgn = !isSub && anchorEl?.dataset.autoign === '1' && activeHeadword === anchorEl?.dataset.word;
  const curSt = getWordStatus(activeHeadword, autoIgn);
  const ctxWrap = isSub ? null : getActiveContextFreqInfo(activeHeadword, topWord);
  const anchorDStars = (!isSub && anchorEl?.dataset.dstars) ? parseFloat(anchorEl.dataset.dstars) : null;
  const freqHtml = renderAggregateFreqStars(topEntry, ctxWrap, anchorDStars);
  const ctxOpen = !isSub && !!meta?.ctxOpen;
  const ctxRes = ctxOpen ? (meta?.contextual || null) : null;
  const ctxLoading = !isSub && !!meta?.ctxLoading;
  const lowConf = !isSub && !!meta?.lowConfidence && !ctxRes;
  const localPhrase = (!isSub && meta?.matchedPhrase) || '';
  const canAskAi = !isSub && !!(meta?.aiAvailable && meta?.ctxInfo?.sentence && meta.ctxInfo.sentence.length >= 3);

  const IC_DICT_BOOK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><circle cx="12.5" cy="9.5" r="2.7"/><line x1="14.6" y1="11.6" x2="16.4" y2="13.4"/></svg>';
  const IC_DICT_FLAG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
  const flagSent = !isSub && !!meta?.flagSent;
  const flagOpen = !isSub && !!meta?.flagOpen;
  const topActsHtml = `
    <div class="dict-top-acts">
      ${canAskAi ? `<button type="button" class="dict-orb dict-orb-ai${ctxOpen && ctxRes ? ' on' : ''}${ctxLoading ? ' loading' : ''}" data-pop-ctx="1" title="${ctxOpen && ctxRes ? 'Hide AI context' : 'Ask AI about this sentence'}" aria-label="Context explanation">${IC_DICT_CTX}</button>` : ''}
      ${!isSub ? `<button type="button" class="dict-orb dict-orb-flag${flagOpen ? ' on' : ''}${flagSent ? ' sent' : ''}" data-pop-flag="1" title="${flagSent ? 'Flagged for eval' : 'Flag parser/dict issue'}" aria-label="Flag issue">${flagSent ? '✓' : IC_DICT_FLAG}</button>` : ''}
      <button type="button" class="dict-orb dict-orb-dict" data-pop-dict="1" title="Open in Dictionary" aria-label="Open in Dictionary">${IC_DICT_BOOK}</button>
      <button type="button" class="dict-orb dict-orb-dm" data-pop-dm="1" title="Send word in DMs" aria-label="Send word in DMs">${IC_DICT_SEND}</button>
      <button type="button" class="dict-orb dict-orb-mine" data-pop-mine="1" title="Create Anki Card (C)" aria-label="Create Anki Card">${IC_DICT_ADD}</button>
      <button type="button" class="dict-orb dict-orb-close" data-pop-close="1" title="Close" aria-label="Close">×</button>
    </div>`;
  const flagBarHtml = flagOpen ? `
    <div class="dict-flag-bar">
      <button type="button" class="dict-flag-chip" data-pop-flag-cat="wrong_word">wrong word</button>
      <button type="button" class="dict-flag-chip" data-pop-flag-cat="bad_split">bad split</button>
      <button type="button" class="dict-flag-chip" data-pop-flag-cat="stylized">slang / …</button>
      <button type="button" class="dict-flag-chip" data-pop-flag-cat="timing">timing</button>
    </div>` : '';

  const gspan = !isSub ? (meta?.grammarSpan || null) : null;
  let grammarCardHtml = '';
  if (gspan && gspan.id) {
    const gp = Math.max(0, Math.min(1, Number(gspan.prob || 0)));
    const gst = gspan.state || (gp >= 0.82 ? 'settled' : (gp >= 0.35 ? 'reading' : 'unseen'));
    const gBand = gst === 'settled' || gp >= 0.82 ? 'settled' : (gst === 'reading' || gp >= 0.35 ? 'learning' : 'unseen');
    const gJlpt = gspan.jlpt ? `<span class="dgc-jlpt">${esc(gspan.jlpt)}</span>` : '';
    const gRead = (gspan.reading && gspan.reading !== gspan.pattern) ? `<span class="dgc-read">${esc(gspan.reading)}</span>` : '';
    grammarCardHtml = `
      <div class="dict-grammar-card band-${gBand}${gspan.on_curve ? ' is-curve' : ' is-settled'}" data-dgc-id="${esc(gspan.id)}">
        <div class="dgc-top">
          <div class="dgc-ident">
            <span class="dgc-kicker">Grammar</span>
            ${gJlpt}
            <span class="dgc-pat">${esc(gspan.pattern || gspan.id)}</span>
            ${gRead}
          </div>
          <button type="button" class="dgc-jump" data-pop-grammar-open="${esc(gspan.id)}" title="Open in Grammar Book">Book ↗</button>
        </div>
        ${gspan.meaning_short ? `<div class="dgc-mean">${esc(gspan.meaning_short)}</div>` : ''}
        <div class="dgc-ctrl">
          <div class="dgc-seg" role="group" aria-label="Grammar familiarity">
            <button type="button" class="${gBand === 'unseen' ? 'on' : ''}" data-pop-grammar-id="${esc(gspan.id)}" data-pop-grammar-pat="${esc(gspan.pattern || '')}" data-pop-grammar-st="unseen" title="Mark grammar unseen">?</button>
            <span class="dgc-div" aria-hidden="true"></span>
            <button type="button" class="${gBand === 'learning' ? 'on' : ''}" data-pop-grammar-id="${esc(gspan.id)}" data-pop-grammar-pat="${esc(gspan.pattern || '')}" data-pop-grammar-st="reading" title="Mark grammar on learning curve">め</button>
            <span class="dgc-div" aria-hidden="true"></span>
            <button type="button" class="${gBand === 'settled' ? 'on' : ''}" data-pop-grammar-id="${esc(gspan.id)}" data-pop-grammar-pat="${esc(gspan.pattern || '')}" data-pop-grammar-st="settled" title="Settle grammar (hide underglow)">✓</button>
          </div>
          <span class="dgc-prob">${gp.toFixed(2)}</span>
        </div>
      </div>`;
  }

  let bodyHtml = '';
  if (data === null) {
    bodyHtml = `
      <div class="dict-top-bar">
        <div class="dict-hero-col">
          <div class="dict-head"><span class="dict-word" data-pop-dict="1">${esc(word)}</span></div>
          ${freqHtml ? `<div class="dict-meta-row">${freqHtml}</div>` : ''}
        </div>
        ${topActsHtml}
      </div>
      <div class="dict-body-stack">
        ${grammarCardHtml}
        <div class="dict-tile"><div class="dict-def-main" style="color:var(--faint)">Looking up…</div></div>
      </div>`;
  } else if (!data.length && !ctxRes) {
    bodyHtml = `
      <div class="dict-top-bar">
        <div class="dict-hero-col">
          <div class="dict-head"><span class="dict-word" data-pop-dict="1">${esc(word)}</span></div>
          ${freqHtml ? `<div class="dict-meta-row">${freqHtml}</div>` : ''}
        </div>
        ${topActsHtml}
      </div>
      <div class="dict-body-stack">
        ${grammarCardHtml}
        <div class="dict-tile"><div class="dict-def-main" style="color:var(--faint)">${ctxLoading ? 'Analyzing sentence…' : 'No definition found'}</div></div>
      </div>`;
  } else {
    const top = topEntry || {
      word: ctxRes?.headword || word,
      reading: ctxRes?.reading || '',
      jlpt: [],
      senses: [],
      pitch: [],
      mono_defs: [],
    };
    const s0 = top.senses && top.senses[0] ? top.senses[0] : null;
    const hasMore = (top.senses && top.senses.length > 1) || (data && data.length > 1);
    const jlpt = top.jlpt && top.jlpt.length ? `<span class="dict-jlpt">${esc(top.jlpt[0])}</span>` : '';
    const inflChip = top.inflection && top.inflection.length
      ? `<span class="dict-infl-chip">${esc(top.inflection.slice(0, 2).join(' · '))}</span>`
      : '';
    const phraseChip = localPhrase && localPhrase !== top.word
      ? `<span class="dict-phrase-chip">${esc(localPhrase)}</span>`
      : '';
    const selChip = !isSub && meta?.isSelection
      ? `<span class="dict-sel-chip" title="Direct highlighted selection lookup">${esc(meta.selectedText && meta.selectedText !== top.word ? `Selection · ${meta.selectedText}` : 'Selection')}</span>`
      : '';
    const hasSeparateReading = !!(top.reading && top.reading !== top.word);
    const wordHtml = !hasSeparateReading && top.pitch && top.pitch.length
      ? renderPitchKanaHtml(top.word, top.pitch)
      : esc(top.word);
    const readHtml = hasSeparateReading
      ? `<span class="dict-read">${top.pitch && top.pitch.length ? renderPitchKanaHtml(top.reading, top.pitch) : esc(top.reading)}</span>`
      : '';
    const metaRowHtml = (jlpt || inflChip || phraseChip || selChip || freqHtml)
      ? `<div class="dict-meta-row">${jlpt}${inflChip}${phraseChip}${selChip}${freqHtml}</div>`
      : '';

    let candBarHtml = '';
    if (Array.isArray(data) && data.length > 1) {
      const uniqueCands = [];
      const seenKeys = new Set();
      data.forEach((e, idx) => {
        const k = `${e.word}|${e.reading || ''}`;
        if (!seenKeys.has(k) && uniqueCands.length < 4) {
          seenKeys.add(k);
          uniqueCands.push({ e, idx });
        }
      });
      if (uniqueCands.length > 1) {
        candBarHtml = `<div class="dict-cand-bar">${uniqueCands.map(({ e, idx }) => {
          const tag = e.is_expression ? '<em>expr</em>' : (e.reading && e.reading !== e.word && uniqueCands.some(u => u.e.word === e.word && u.e.reading !== e.reading) ? `<em>${esc(e.reading)}</em>` : '');
          return `<button type="button" class="dict-cand-pill${idx === 0 ? ' on' : ''}" data-pop-pick-idx="${idx}" title="${esc((e.senses?.[0]?.defs || []).slice(0, 2).join('; '))}">${esc(e.word)}${tag}</button>`;
        }).join('')}</div>`;
      }
    }

    let aiTileHtml = '';
    if (ctxOpen && ctxRes && ctxRes.contextual_meaning) {
      const phraseNote = ctxRes.phrase && ctxRes.phrase !== top.word ? ` · ${esc(ctxRes.phrase)}` : '';
      const posNote = ctxRes.pos ? `<span>${esc(ctxRes.pos)}</span>` : '';
      aiTileHtml = `
        <div class="dict-tile dict-ai-tile">
          <div class="dict-tile-hd"><span>Context${phraseNote}</span>${posNote}</div>
          <div class="dict-def-main">${esc(ctxRes.contextual_meaning)}</div>
          ${ctxRes.nuance ? `<div class="dict-ai-nuance">${esc(ctxRes.nuance)}</div>` : ''}
        </div>`;
    }

    let moreHtml = '';
    if (expanded && hasMore) {
      const extraSenses = (top.senses || []).slice(1).map((s, i) =>
        `<div class="dict-sense"><span class="dict-pos">${i + 2}. ${esc(s.pos.slice(0, 2).join(', '))}</span>${esc(s.defs.join('; '))}${s.info && s.info.length ? ` <span style="color:var(--faint);font-size:11px">(${esc(s.info[0])})</span>` : ''}</div>`
      ).join('');
      const otherEntries = (data || []).slice(1, 4).map(e =>
        `<div class="dict-sense"><b>${esc(e.word)}</b> ${e.reading && e.reading !== e.word ? `<span style="color:var(--cool2)">${esc(e.reading)}</span> ` : ''}— ${esc(e.senses[0]?.defs.join('; ') || '')}</div>`
      ).join('');
      moreHtml = `<div class="dict-more">${extraSenses}${otherEntries}</div>`;
    }

    const monoGroups = Array.isArray(top.mono_groups) ? top.mono_groups.filter(g => g && Array.isArray(g.defs) && g.defs.length) : [];
    const excludeHw = [top.word, top.reading, word].filter(Boolean);
    const groupLiveStats = monoGroups.map(g => {
      const live = Array.isArray(g.def_tokens) && g.def_tokens[0]?.length
        ? computeLiveMonoStats(g.def_tokens[0], excludeHw)
        : null;
      const pct = live ? live.pct : (typeof g.comp_pct === 'number' ? g.comp_pct : null);
      const ready = live ? live.ready : !!g.ready;
      return { pct, ready };
    });

    let bestReadyIdx = -1;
    let bestReadyPct = -1;
    groupLiveStats.forEach((st, idx) => {
      if (st.ready && (typeof st.pct === 'number' ? st.pct : 0) > bestReadyPct) {
        bestReadyIdx = idx;
        bestReadyPct = typeof st.pct === 'number' ? st.pct : 0;
      }
    });
    const activeMonoIdx = (monoIdx >= 0 && monoIdx < monoGroups.length)
      ? monoIdx
      : (bestReadyIdx >= 0 ? bestReadyIdx : 0);
    const activeMonoGroup = monoGroups.length ? monoGroups[activeMonoIdx] : null;
    const activeLive = groupLiveStats[activeMonoIdx] || null;
    const hasAiMono = !!(ctxRes && ctxRes.mono_gloss);
    const monoText = hasAiMono
      ? ctxRes.mono_gloss
      : (activeMonoGroup ? activeMonoGroup.defs[0] : ((top.mono_defs && top.mono_defs.length) ? top.mono_defs[0] : ''));
    const monoDefTokens0 = (!hasAiMono && activeMonoGroup && Array.isArray(activeMonoGroup.def_tokens))
      ? (activeMonoGroup.def_tokens[0] || null)
      : null;
    const monoPctVal = activeLive && typeof activeLive.pct === 'number'
      ? activeLive.pct
      : (typeof top.mono_comp_pct === 'number' ? top.mono_comp_pct : null);
    const monoReadyVal = activeLive ? activeLive.ready : !!top.mono_ready;
    const anyMonoReady = bestReadyIdx >= 0 || (monoGroups.length === 0 && !!top.mono_ready);
    const forceMonoMode = (state.config?.anki_monolingual_mode === 'always' || state.config?.monolingual_mode === 'always');
    const monoQualified = !!monoText && (monoReadyVal || anyMonoReady || forceMonoMode);

    const extraSensesList = (!hasAiMono && activeMonoGroup && activeMonoGroup.defs.length > 1)
      ? activeMonoGroup.defs.slice(1, 3)
      : [];
    const hasMonoMore = !hasAiMono && (monoGroups.length > 1 || extraSensesList.length > 0);
    const moreLabel = monoDictsOpen
      ? 'Show less ▴'
      : (monoGroups.length > 1
        ? `Show more · ${monoGroups.length} dicts ▾`
        : `Show more (${extraSensesList.length + 1} senses) ▾`);

    const monoDrawerHtml = (hasMonoMore && monoDictsOpen)
      ? `<div class="dict-mono-drawer">
          ${extraSensesList.length ? `<div class="dict-mono-extra">${extraSensesList.map((d, i) => {
            const toks = activeMonoGroup?.def_tokens?.[i + 1] || null;
            return `<div class="dict-mono-def-line" style="font-size:14px">${i + 2}. ${renderMonoDefTokensHtml(d, toks, excludeHw)}</div>`;
          }).join('')}</div>` : ''}
          ${monoGroups.length > 1 ? `<div class="dict-mono-tabs">${monoGroups.map((g, i) => {
            const gs = groupLiveStats[i] || {};
            return `<button type="button" class="dict-mono-tab${i === activeMonoIdx ? ' on' : ''}${gs.ready ? ' is-ready' : ''}" data-pop-mono-idx="${i}" title="${esc(g.full_name || g.name)}${typeof gs.pct === 'number' ? ` (${gs.pct}% understood)` : ''}">${esc(g.name || g.full_name)}${typeof gs.pct === 'number' ? ` ${gs.pct}%` : ''}</button>`;
          }).join('')}</div>` : ''}
        </div>`
      : '';

    const monoMoreBtnHtml = hasMonoMore
      ? `<div class="dict-mono-more-row"><button type="button" class="dict-mono-more-btn" data-pop-mono-more="1">${moreLabel}</button></div>`
      : '';

    const monoLabel = hasAiMono
      ? '国語辞典 · AI'
      : (activeMonoGroup ? `国語辞典 · ${esc(activeMonoGroup.name || activeMonoGroup.full_name)}` : '国語辞典');
    const monoMainHtml = `<div class="dict-mono-def-line">${hasAiMono ? esc(monoText) : renderMonoDefTokensHtml(monoText, monoDefTokens0, excludeHw)}</div>`;
    const s0Text = s0 ? s0.defs.join('; ') : '';
    let defsBlockHtml = '';
    if (monoQualified && s0) {
      defsBlockHtml = `
        <div class="dict-flip-stage">
          <div class="dict-flip-inner${enRevealed ? ' flipped' : ''}" data-dict-flip-inner="1">
            <div class="dict-flip-face front dict-mono-box mono-qualified" data-pop-reveal-en="1">
              <div class="dict-mono-hd">
                <span><span class="dict-mono-badge">${monoLabel}</span></span>
                <span>${typeof monoPctVal === 'number' ? `${monoPctVal}% understood${monoReadyVal ? ' · ✓' : ''}` : ''}</span>
              </div>
              ${monoMainHtml}
              ${monoMoreBtnHtml}
              ${monoDrawerHtml}
              <div class="dict-flip-foot">Click to reveal English</div>
            </div>
            <div class="dict-flip-face back dict-tile" data-pop-reveal-en="1">
              <div class="dict-tile-hd"><span>English</span></div>
              <div class="dict-def-main${lowConf ? ' low-conf' : ''}"><span class="dict-pos">${esc(s0.pos.slice(0, 2).join(', '))}</span>${esc(s0Text)}</div>
              ${moreHtml}
              ${hasMore ? `<button type="button" class="dict-expand-btn" data-pop-more="1">${expanded ? 'Less ▴' : 'More ▾'}</button>` : ''}
              <div class="dict-flip-foot back-foot">Click to flip back</div>
            </div>
          </div>
        </div>`;
    } else {
      const defTileHtml = s0
        ? `<div class="dict-tile">
            <div class="dict-def-main${lowConf ? ' low-conf' : ''}"><span class="dict-pos">${esc(s0.pos.slice(0, 2).join(', '))}</span>${esc(s0Text)}</div>
            ${moreHtml}
            ${hasMore ? `<button type="button" class="dict-expand-btn" data-pop-more="1">${expanded ? 'Less ▴' : 'More ▾'}</button>` : ''}
          </div>`
        : '';
      const monoBoxHtml = monoText
        ? `<div class="dict-mono-box${monoQualified ? ' mono-qualified' : ''}">
            <div class="dict-mono-hd">
              <span>${monoQualified ? `<span class="dict-mono-badge">${monoLabel}</span>` : monoLabel}</span>
              <span>${typeof monoPctVal === 'number' ? `${monoPctVal}% understood${monoReadyVal ? ' · ✓' : ''}` : ''}</span>
            </div>
            ${monoMainHtml}
            ${monoMoreBtnHtml}
            ${monoDrawerHtml}
          </div>`
        : '';
      defsBlockHtml = monoQualified ? (monoBoxHtml + defTileHtml) : (defTileHtml + monoBoxHtml);
    }

    const backBtnHtml = !isSub && historyStack.length
      ? `<button type="button" class="dict-back-btn" data-pop-back="1">← Back to ${esc(historyStack[historyStack.length - 1].word)}</button>`
      : '';
    const comps = !isSub && Array.isArray(meta?.components) ? meta.components : [];
    const compBarHtml = comps.length >= 2
      ? `<div class="dict-comp-bar">${comps.map((c, ci) => `${ci > 0 ? '<span class="dict-comp-plus">+</span>' : ''}<button type="button" class="dict-comp-chip" data-pop-comp-word="${esc(c.lemma || c.surface)}" data-pop-comp-read="${esc(c.reading || '')}" title="${esc(c.gloss || '')}">${esc(c.surface)}${c.lemma && c.lemma !== c.surface ? `<span class="dict-comp-lem">→${esc(c.lemma)}</span>` : ''}</button>`).join('')}</div>`
      : '';

    bodyHtml = `
      ${backBtnHtml}
      <div class="dict-top-bar">
        <div class="dict-hero-col">
          <div class="dict-head">${wordHtml ? `<span class="dict-word"${isSub ? ' data-pop-dict="1"' : ''}>${wordHtml}</span>` : ''}${readHtml}</div>
          ${metaRowHtml}
        </div>
        ${topActsHtml}
      </div>
      ${flagBarHtml}
      ${compBarHtml}
      <div class="dict-body-stack">
        ${candBarHtml}
        ${(gspan && gspan.on_curve) ? grammarCardHtml : ''}
        ${aiTileHtml}
        ${defsBlockHtml}
        ${(gspan && !gspan.on_curve) ? grammarCardHtml : ''}
      </div>`;
  }

  const tagsHtml = `
    <div class="dict-status-bar">
      <button type="button" class="vtag-ic known${curSt === 'known' ? ' on' : ''}" data-set-st="known" title="Known (1)" aria-label="Known">${IC_ST_KNOWN}<span class="vtag-lbl">Known</span></button>
      <button type="button" class="vtag-ic learning${curSt === 'learning' ? ' on' : ''}" data-set-st="learning" title="Learning (2)" aria-label="Learning">${IC_ST_LEARNING}<span class="vtag-lbl">Learn</span></button>
      <button type="button" class="vtag-ic unknown${curSt === 'unknown' ? ' on' : ''}" data-set-st="unknown" title="Unknown (3)" aria-label="Unknown">${IC_ST_UNKNOWN}<span class="vtag-lbl">Unknown</span></button>
      <button type="button" class="vtag-ic ignore${curSt === 'ignore' ? ' on' : ''}" data-set-st="ignore" title="Ignore (4)" aria-label="Ignore">${IC_ST_IGNORE}<span class="vtag-lbl">Ignore</span></button>
    </div>`;

  return { activeHeadword, bodyHtml, tagsHtml };
}

function renderSubDictPop() {
  const sp = $('#dict-sub-pop');
  if (!sp) return;
  if (!subPopOpen || !subPopWord) {
    sp.classList.remove('open');
    return;
  }
  const { activeHeadword, bodyHtml, tagsHtml } = buildDictPopHtml({
    word: subPopWord,
    data: subPopData,
    expanded: subPopExpanded,
    monoIdx: subPopMonoIdx,
    monoDictsOpen: subPopMonoDictsOpen,
    enRevealed: subPopEnRevealed,
    isSub: true,
  });
  sp.dataset.popActiveWord = activeHeadword;
  sp.innerHTML = bodyHtml + tagsHtml;
  sp.classList.add('open');
  if (typeof attachContinuumBarToPop === 'function') attachContinuumBarToPop(sp);
  syncFlipCardHeight(sp.querySelector('[data-dict-flip-inner]'), true);
  positionSubDictPop(subPopAnchorEl);
}

async function openSubDictPop(tokEl, pinned = false) {
  if (!tokEl) return;
  const word = (tokEl.dataset.word || tokEl.dataset.surf || '').trim();
  const surf = (tokEl.dataset.surf || word).trim();
  const read = (tokEl.dataset.read || '').trim();
  const sent = (tokEl.dataset.sent || '').trim();
  if (!word) return;
  clearTimeout(subPopCloseTimer);
  clearTimeout(popCloseTimer);
  if (subPopAnchorEl && subPopAnchorEl !== tokEl) subPopAnchorEl.classList.remove('sub-lookup-active');
  subPopAnchorEl = tokEl;
  subPopAnchorEl.classList.add('sub-lookup-active');
  if (pinned) subPopPinned = true;

  const key = `${word}|${read}`;
  if (subPopOpen && subPopWord === word && subPopData !== null) {
    positionSubDictPop(tokEl);
    return;
  }
  const mySeq = ++subPopSeq;
  subPopOpen = true;
  subPopWord = word;
  subPopSent = sent;
  subPopMonoIdx = -1;
  subPopMonoDictsOpen = false;
  subPopEnRevealed = false;
  subPopExpanded = false;
  subPopData = subDictCache.has(key) ? subDictCache.get(key) : null;
  renderSubDictPop();
  if (subPopData !== null) return;

  try {
    const pushFn = window['__sangoPushAttention'];
    if (typeof pushFn === 'function') {
      const isYtCtx = curTab === 'yt-play' && !!ytCurrentVideo;
      const mediaId = isYtCtx ? (ytCurrentVideo.channel_id || ytCurrentVideo.id || '') : (currentTrack?.anime?.id || '');
      const epKey = isYtCtx ? `yt/${ytCurrentVideo.id || ''}` : (currentTrack?.anime?.id && currentTrack?.ep?.id ? `${currentTrack.anime.id}/${currentTrack.ep.id}` : '');
      const enHiddenFn = window['__sangoEnHidden'];
      pushFn({
        kind: 'lookup',
        word,
        media_id: mediaId,
        ep_key: epKey,
        active_playing: isYtCtx ? ytAdapter.isPlaying() : !audio.paused,
        tab_visible: document.visibilityState === 'visible',
        en_hidden: typeof enHiddenFn === 'function' ? enHiddenFn(audio) : true,
        hover_ms: 0,
        sentence: (sent || '').slice(0, 240),
        start_sec: 0,
        end_sec: 0,
        ts_ms: Date.now(),
      });
    }
  } catch {}

  try {
    const qs = new URLSearchParams({ q: surf || word, lemma: word });
    if (read) qs.set('read', read);
    const res = await api(`/api/dict?${qs.toString()}`);
    const entries = Array.isArray(res?.entries) ? res.entries : [];
    subDictCache.set(key, entries);
    if (subPopOpen && subPopSeq === mySeq) {
      subPopData = entries;
      renderSubDictPop();
    }
  } catch {
    if (subPopOpen && subPopSeq === mySeq) {
      subPopData = [];
      renderSubDictPop();
    }
  }
}

function scheduleCloseSubDictPop() {
  if (subPopPinned) return;
  clearTimeout(subPopHoverTimer);
  clearTimeout(subPopCloseTimer);
  subPopCloseTimer = setTimeout(() => {
    if (subPopPinned) return;
    const sp = $('#dict-sub-pop');
    if (sp && sp.matches(':hover')) return;
    if (subPopAnchorEl && subPopAnchorEl.matches(':hover')) return;
    closeSubDictPop();
  }, 240);
}

function closeSubDictPop() {
  clearTimeout(subPopHoverTimer);
  clearTimeout(subPopCloseTimer);
  subPopSeq++;
  subPopOpen = false;
  subPopPinned = false;
  subPopWord = '';
  subPopSent = '';
  subPopData = null;
  subPopMonoIdx = -1;
  subPopMonoDictsOpen = false;
  subPopEnRevealed = false;
  subPopExpanded = false;
  hoveredMonoTokEl = null;
  if (subPopAnchorEl) { subPopAnchorEl.classList.remove('sub-lookup-active'); subPopAnchorEl = null; }
  const sp = $('#dict-sub-pop');
  if (sp) sp.classList.remove('open');
}

async function drillIntoDictPop(word, reading = '', sentence = '') {
  if (!word) return;
  closeSubDictPop();
  if (popOpen && popWord) {
    popHistoryStack.push({
      word: popWord,
      data: popData,
      meta: popMeta,
      monoIdx: popMonoIdx,
      monoDictsOpen: popMonoDictsOpen,
      expanded: popExpanded,
      enRevealed: popEnRevealed,
    });
    if (popHistoryStack.length > 8) popHistoryStack.shift();
  }
  const mySeq = ++popLookupSeq;
  popWord = word;
  popData = null;
  popExpanded = false;
  popMonoIdx = -1;
  popMonoDictsOpen = false;
  popEnRevealed = false;
  popMeta = { ctxInfo: { word, surf: word, read: reading, sentence }, aiAvailable: false, lowConfidence: false, matchedPhrase: '', ctxOpen: false, ctxLoading: false, contextual: null, rawEntries: [] };
  renderDictPop();
  try {
    const qs = new URLSearchParams({ q: word, lemma: word });
    if (reading) qs.set('read', reading);
    const res = await api(`/api/dict?${qs.toString()}`);
    if (popOpen && popLookupSeq === mySeq) {
      popData = Array.isArray(res?.entries) ? res.entries : [];
      if (popData.length && popData[0].word && !popData[0].is_expression) popWord = popData[0].word;
      popMeta.rawEntries = popData;
      popMeta.components = Array.isArray(res?.components) ? res.components : [];
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
  } catch {
    if (popOpen && popLookupSeq === mySeq) { popData = []; renderDictPop(); }
  }
}

function popBackDictPop() {
  closeSubDictPop();
  const prev = popHistoryStack.pop();
  if (!prev) return;
  popLookupSeq++;
  popWord = prev.word;
  popData = prev.data;
  popMeta = prev.meta;
  popMonoIdx = prev.monoIdx;
  popMonoDictsOpen = prev.monoDictsOpen;
  popExpanded = prev.expanded;
  popEnRevealed = prev.enRevealed;
  renderDictPop();
  if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
}

function renderDictPop() {
  const pop = $('#dict-pop');
  if (!popOpen || !popWord) { pop.classList.remove('open'); return; }
  const { activeHeadword, bodyHtml, tagsHtml } = buildDictPopHtml({
    word: popWord,
    data: popData,
    meta: popMeta,
    anchorEl: popAnchorEl,
    expanded: popExpanded,
    monoIdx: popMonoIdx,
    monoDictsOpen: popMonoDictsOpen,
    enRevealed: popEnRevealed,
    historyStack: popHistoryStack,
    isSub: false,
  });

  const isPipTok = !!(popAnchorEl && popAnchorEl.closest('#pip-sub-tab'));
  const pipDict = $('#pip-dict-body');

  if (isPipTok && pipDict) {
    pop.classList.remove('open');
    pipDict.style.position = 'relative';
    pipDict.dataset.popActiveWord = activeHeadword;
    pipDict.innerHTML = `<button type="button" class="pip-dict-close" data-pop-close="1" title="Close">×</button>` + bodyHtml + tagsHtml;
    pipDict.hidden = false;
    if (typeof attachContinuumBarToPop === 'function') attachContinuumBarToPop(pipDict);
    syncFlipCardHeight(pipDict.querySelector('[data-dict-flip-inner]'), true);
    syncMobileBackdrop();
    requestAnimationFrame(() => { syncFlipCardHeight(pipDict.querySelector('[data-dict-flip-inner]'), true); applyPipPos(); });
    return;
  }

  if (pipDict) { pipDict.hidden = true; pipDict.innerHTML = ''; }
  pop.dataset.popActiveWord = activeHeadword;
  pop.innerHTML = `<div class="dict-sheet-handle" aria-hidden="true"></div>` + bodyHtml + tagsHtml;
  pop.classList.add('open');
  if (typeof attachContinuumBarToPop === 'function') attachContinuumBarToPop(pop);
  syncFlipCardHeight(pop.querySelector('[data-dict-flip-inner]'), true);
  syncMobileBackdrop();
}

function syncFlipCardHeight(inner, instant = false) {
  if (!inner) return;
  // Dictionary Studio (.ds-flip-inner) uses pure CSS normal-flow height on the active face
  // so it can NEVER collapse or overlap Immersion Sentences below it!
  if (inner.classList.contains('ds-flip-inner')) {
    inner.style.height = '';
    return;
  }
  const face = inner.classList.contains('flipped')
    ? inner.querySelector('.back')
    : inner.querySelector('.front');
  if (!face) return;
  const h = Math.ceil(face.offsetHeight || face.scrollHeight || 0);
  if (h <= 0) return;
  if (instant) {
    const prev = inner.style.transition;
    inner.style.transition = 'none';
    inner.style.height = `${h}px`;
    void inner.offsetHeight;
    inner.style.transition = prev;
  } else {
    inner.style.height = `${h}px`;
  }
}

function getClickedCharOffset(tokEl, evt) {
  if (!tokEl) return 0;
  const x = (evt && typeof evt.clientX === 'number') ? evt.clientX : lastPointerX;
  const y = (evt && typeof evt.clientY === 'number') ? evt.clientY : lastPointerY;
  if (!x && !y) return 0;
  const rect = tokEl.getBoundingClientRect();
  if (x < rect.left - 4 || x > rect.right + 4 || y < rect.top - 4 || y > rect.bottom + 4) return 0;

  let hitNode = null;
  let hitOffset = 0;
  try {
    if (document.caretPositionFromPoint) {
      const cp = document.caretPositionFromPoint(x, y);
      if (cp) { hitNode = cp.offsetNode; hitOffset = cp.offset; }
    } else if (document.caretRangeFromPoint) {
      const cr = document.caretRangeFromPoint(x, y);
      if (cr) { hitNode = cr.startContainer; hitOffset = cr.startOffset; }
    }
  } catch {}
  if (!hitNode || !tokEl.contains(hitNode)) return 0;
  if (hitNode.nodeType === Node.TEXT_NODE && hitNode.parentElement?.closest('rt,rp')) return 0;
  if (hitNode.nodeType !== Node.TEXT_NODE) return 0;

  // Refine caret offset to the exact glyph bounding box under (x, y) (so clicking the right half of char i stays on char i!)
  let refined = hitOffset;
  const txt = hitNode.nodeValue || '';
  if (txt.length > 0) {
    try {
      const r = document.createRange();
      if (hitOffset > 0) {
        r.setStart(hitNode, hitOffset - 1);
        r.setEnd(hitNode, hitOffset);
        const cr = r.getBoundingClientRect();
        if (cr.width > 0 && x >= cr.left - 1 && x <= cr.right + 1) {
          refined = hitOffset - 1;
        }
      }
      if (refined === hitOffset && hitOffset < txt.length) {
        r.setStart(hitNode, hitOffset);
        r.setEnd(hitNode, hitOffset + 1);
        const cr = r.getBoundingClientRect();
        if (cr.width > 0 && x >= cr.left - 1 && x <= cr.right + 1) {
          refined = hitOffset;
        }
      }
    } catch {}
  }

  let acc = 0;
  const walker = document.createTreeWalker(tokEl, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      return n.parentElement?.closest('rt,rp') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
    }
  });
  let cur;
  while ((cur = walker.nextNode())) {
    const val = cur.nodeValue || '';
    if (cur === hitNode) {
      const clamped = Math.max(0, Math.min(refined, val.length));
      acc += [...val.slice(0, clamped)].length;
      return acc;
    }
    acc += [...val].length;
  }
  return 0;
}

let popInFlightKey = '';
let popSelectionLocked = false;

function hasActiveTextSelection() {
  try {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    return sel.toString().trim().length > 0;
  } catch {
    return false;
  }
}

function getCleanTextWithoutRuby(node) {
  if (!node) return '';
  try {
    const clone = node.cloneNode(true);
    if (clone.querySelectorAll) {
      clone.querySelectorAll('rt, rp').forEach(el => el.remove());
    }
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  } catch {
    return (node.textContent || '').replace(/\s+/g, ' ').trim();
  }
}

function getActiveJapaneseSelection() {
  try {
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) {
      return null;
    }
    const range = sel.getRangeAt(0);
    const anc = range.commonAncestorContainer;
    const ancEl = anc.nodeType === Node.ELEMENT_NODE ? anc : anc.parentElement;
    if (!ancEl) return null;
    if (ancEl.closest('input, textarea, [contenteditable="true"]')) return null;

    // Clone selection fragment and strip <rt>/<rp> so furigana never pollutes highlighted Kanji!
    const frag = range.cloneContents();
    frag.querySelectorAll('rt, rp').forEach(el => el.remove());
    let text = (frag.textContent || '').replace(/[\r\n\t\s\u3000]+/g, '');
    text = text.replace(/^[「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`]+|[「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`]+$/g, '');
    const chars = [...text];
    if (chars.length < 1 || chars.length > 36) return null;
    if (!/[\u3040-\u30FF\u4E00-\u9FFF々ー]/.test(text)) return null;

    let rect = range.getBoundingClientRect();
    if ((!rect || (rect.width === 0 && rect.height === 0)) && range.getClientRects().length) {
      rect = range.getClientRects()[0];
    }
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    // Extract clean surrounding sentence + media context for mining / context / AI
    const sentContainer = ancEl.closest('.sub-text, .yt-sub-text, .fs-sub-line, .stage-sub-line, .pip-sub-line, .dg-scene-sub, .dg-beat-sub, .dg-ex-jp, .dict-ex-jp, .dm-msg-text, .dict-mono-def, .dpop-mono-def, p, li, .sub-row');
    let sentence = sentContainer ? getCleanTextWithoutRuby(sentContainer) : '';
    if (sentence.length > 220) sentence = sentence.slice(0, 220);

    let animeId = '';
    let videoId = '';
    let title = '';
    let ts = null;
    const subRow = ancEl.closest('.sub-row');
    if (subRow) {
      const idx = Number(subRow.dataset.subIdx ?? subRow.dataset.idx);
      if (subRow.closest('#yt-feed, #yt-scroll, #v-yt-play')) {
        videoId = (typeof ytCurrentVideo !== 'undefined' && ytCurrentVideo?.id) ? ytCurrentVideo.id : '';
        title = (typeof ytCurrentVideo !== 'undefined' && ytCurrentVideo?.title) ? ytCurrentVideo.title : '';
        if (Number.isFinite(idx) && typeof ytCues !== 'undefined' && ytCues[idx]) ts = ytCues[idx].start;
      } else {
        animeId = (typeof currentTrack !== 'undefined' && currentTrack?.anime?.id) ? currentTrack.anime.id : '';
        title = (typeof currentTrack !== 'undefined' && currentTrack?.anime?.title) ? currentTrack.anime.title : '';
        if (Number.isFinite(idx) && typeof subCues !== 'undefined' && subCues[idx]) ts = subCues[idx].start;
      }
    } else if (ancEl.closest('.stage-sub-dock, .fs-sub-dock, .pip-sub-line')) {
      if (ancEl.closest('#yt-stage-fs') || (typeof activeMediaSource !== 'undefined' && activeMediaSource === 'yt')) {
        videoId = (typeof ytCurrentVideo !== 'undefined' && ytCurrentVideo?.id) ? ytCurrentVideo.id : '';
        title = (typeof ytCurrentVideo !== 'undefined' && ytCurrentVideo?.title) ? ytCurrentVideo.title : '';
      } else {
        animeId = (typeof currentTrack !== 'undefined' && currentTrack?.anime?.id) ? currentTrack.anime.id : '';
        title = (typeof currentTrack !== 'undefined' && currentTrack?.anime?.title) ? currentTrack.anime.title : '';
      }
    }

    const snappedRect = {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    };
    const virtualAnchor = {
      getBoundingClientRect: () => snappedRect,
      closest: selStr => (ancEl && ancEl.closest ? ancEl.closest(selStr) : null),
      dataset: {},
      classList: { add() {}, remove() {} },
    };
    return {
      text,
      sentence: sentence || text,
      animeId,
      videoId,
      title,
      ts,
      ancEl,
      virtualAnchor,
    };
  } catch {
    return null;
  }
}

function mapServerGrammarMatch(gm) {
  if (!gm || !gm.grammar_id) return null;
  const cache = ensureGrammarSpanCacheAcct();
  const ov = cache[gm.grammar_id] || null;
  const prob = (ov && typeof ov.prob === 'number') ? ov.prob : Number(gm.continuum_prob || 0);
  const st = (ov && ov.state) ? ov.state : String(gm.state || 'unseen');
  const ignored = !!(ov && ov.ignored);
  const onCurve = ov ? (!ignored && st !== 'settled' && prob < 0.82) : !!gm.on_curve;
  return {
    id: String(gm.grammar_id),
    pattern: String(gm.pattern || gm.grammar_id),
    reading: String(gm.reading || ''),
    meaning_short: String(gm.meaning_short || ''),
    jlpt: String(gm.jlpt || ''),
    prob: Math.max(0, Math.min(1, Math.round(prob * 100) / 100)),
    state: st,
    ignored,
    on_curve: onCurve,
  };
}

async function openDictPopForSelection(selInfo) {
  const info = selInfo || getActiveJapaneseSelection();
  if (!info || !info.text) return false;
  clearTimeout(popCloseTimer);
  clearTimeout(popCtxTimer);
  if (popCtxAbort) { try { popCtxAbort.abort(); } catch {} popCtxAbort = null; }

  const text = info.text;
  const sentence = info.sentence || text;
  const animeId = info.animeId || '';
  const videoId = info.videoId || '';
  const title = info.title || '';

  if (popAnchorEl && popAnchorEl.classList) popAnchorEl.classList.remove('active-lookup');
  clearGrammarSpanPeerHighlight();
  popAnchorEl = info.virtualAnchor;
  popSelectionLocked = true;

  const isPipTok = !!info.ancEl?.closest?.('#pip-sub-tab');
  const inWatchParty = typeof watchParty !== 'undefined' && watchParty.active;
  if (subAutoPause && !inWatchParty && !audio.paused && (curTab === 'subs' || isPipTok)) { audio.pause(); pausedByDict = true; renderDock(); }
  if (subAutoPause && !inWatchParty && (curTab === 'yt-play' || isPipTok) && ytAdapter.isPlaying()) { ytAdapter.pause(); pausedByDict = true; }

  const cacheKey = `SEL|${animeId || videoId}|${text}|${sentence.slice(0, 64)}`;
  const ctxCacheKey = sentence ? `${animeId || videoId}|${text}|${text}|${sentence.slice(0, 120)}` : '';
  const mySeq = ++popLookupSeq;

  closeSubDictPop();
  popHistoryStack.length = 0;
  popExpanded = false;
  popMonoIdx = -1;
  popMonoDictsOpen = false;
  popEnRevealed = false;
  popOpen = true;
  popWord = text;
  popCtx = sentence;
  popCharOff = 0;

  const ctxInfo = {
    word: text,
    surf: text,
    pos: '',
    subPos: '',
    read: '',
    legacyCtx: text,
    sentence,
    before: '',
    after: '',
    animeId,
    videoId,
    title,
    ts: info.ts,
  };

  const cachedPkg = dictClientCache.get(cacheKey) || null;
  popData = cachedPkg ? cachedPkg.entries : null;
  if (popData && popData.length && popData[0].word && !popData[0].is_expression) {
    popWord = popData[0].word;
  }
  popMeta = {
    ctxInfo,
    rawEntries: cachedPkg ? cachedPkg.entries : [],
    components: cachedPkg ? (cachedPkg.components || []) : [],
    matchedPhrase: cachedPkg ? cachedPkg.matchedPhrase : '',
    localHint: cachedPkg ? cachedPkg.localHint : '',
    lowConfidence: cachedPkg ? cachedPkg.lowConfidence : false,
    aiAvailable: cachedPkg ? cachedPkg.aiAvailable : false,
    cachedContextual: (ctxCacheKey && dictCtxClientCache.has(ctxCacheKey)) ? dictCtxClientCache.get(ctxCacheKey) : null,
    contextual: null,
    ctxOpen: false,
    ctxLoading: false,
    grammarSpan: cachedPkg ? mapServerGrammarMatch(cachedPkg.grammarMatch) : null,
    isSelection: true,
    selectedText: text,
  };

  if (!isPipTok) positionDictPop(info.virtualAnchor);
  renderDictPop();
  if (cachedPkg) {
    popInFlightKey = '';
    return true;
  }

  popInFlightKey = cacheKey;
  if (window._dictAbortCtrl) {
    try { window._dictAbortCtrl.abort(); } catch {}
  }
  const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  window._dictAbortCtrl = abortCtrl;
  try {
    const params = new URLSearchParams();
    params.set('q', text);
    params.set('lemma', text);
    params.set('exact_sel', '1');
    if (sentence) params.set('sent', sentence.slice(0, 160));
    if (title) params.set('title', title.slice(0, 80));
    if (animeId) params.set('anime_id', animeId);

    const res = await api(`/api/dict?${params.toString()}`, abortCtrl ? { signal: abortCtrl.signal } : {});
    if (popInFlightKey === cacheKey) popInFlightKey = '';
    if (!popOpen || popLookupSeq !== mySeq) return true;
    const entries = res.entries || [];
    const pkg = {
      entries,
      components: Array.isArray(res.components) ? res.components : [],
      matchedPhrase: res.matched_phrase || '',
      localHint: res.local_context_hint || '',
      lowConfidence: !!res.low_confidence,
      aiAvailable: !!res.ai_available,
      grammarMatch: res.grammar_match || null,
    };
    if (entries.length || res.grammar_match) {
      if (dictClientCache.size >= 400) {
        const oldest = dictClientCache.keys().next().value;
        if (oldest !== undefined) dictClientCache.delete(oldest);
      }
      dictClientCache.set(cacheKey, pkg);
    }
    popData = entries;
    if (entries.length && entries[0].word && !entries[0].is_expression) {
      popWord = entries[0].word;
    }
    popMeta = {
      ctxInfo,
      rawEntries: entries,
      components: pkg.components,
      matchedPhrase: pkg.matchedPhrase,
      localHint: pkg.localHint,
      lowConfidence: pkg.lowConfidence,
      aiAvailable: pkg.aiAvailable,
      cachedContextual: (res.contextual && res.contextual.contextual_meaning) ? res.contextual : (ctxCacheKey && dictCtxClientCache.has(ctxCacheKey) ? dictCtxClientCache.get(ctxCacheKey) : null),
      contextual: null,
      ctxOpen: false,
      ctxLoading: false,
      grammarSpan: mapServerGrammarMatch(res.grammar_match),
      isSelection: true,
      selectedText: text,
    };
    renderDictPop();
    if (!isPipTok) positionDictPop(info.virtualAnchor);
  } catch (e) {
    if (popInFlightKey === cacheKey) popInFlightKey = '';
    if (popOpen && popLookupSeq === mySeq) { popData = []; renderDictPop(); }
  }
  return true;
}

async function openDictPop(tokEl, evt = null) {
  // Never let hover pointerover events hijack or spazz an active Highlight+Shift Selection popup!
  if (popOpen && popSelectionLocked && evt && (evt.type === 'pointerover' || evt.type === 'mouseover')) {
    return;
  }
  popSelectionLocked = false;
  if (!tokEl) return;
  clearTimeout(popCloseTimer);
  clearTimeout(popCtxTimer);
  if (popCtxAbort) { try { popCtxAbort.abort(); } catch {} popCtxAbort = null; }

  const ctxInfo = extractTokenContext(tokEl);
  const { word, surf, pos, subPos, read, legacyCtx, sentence, before, after, animeId, videoId, title } = ctxInfo;
  if (!word) return;
  const surfChars = [...(surf || '')].length;
  // Only enable Yomitan character-offset slicing inside actual multi-token sentences/subtitles/defs;
  // NEVER slice standalone vocab/Flex/compare chips (prevents hovering `い` on `しか無い` from looking up `胃`!)
  const isSentenceTok = !!tokEl.closest('.sub-line, .yt-sub-line, .dpop-mono-def, .dict-ex-jp, .dpop-ctx-line, #pip-sub-tab');
  let charOff = (isSentenceTok && surfChars > 1) ? Math.min(getClickedCharOffset(tokEl, evt), surfChars - 1) : 0;
  const strictOff = !!(evt && evt.altKey && charOff > 0);
  if (!strictOff && charOff > 0 && charOff === surfChars - 1) {
    const lastCh = [...(surf || '')][charOff] || '';
    if (/^[\u3040-\u30FFー]$/.test(lastCh)) charOff = 0;
  }

  if (popAnchorEl && popAnchorEl !== tokEl) popAnchorEl.classList.remove('active-lookup');
  popAnchorEl = tokEl;
  popAnchorEl.classList.add('active-lookup');
  setGrammarSpanPeerHighlight(tokEl);
  const gspanInfo = readLiveGrammarSpanFromTok(tokEl);
  const isPipTok = !!tokEl.closest('#pip-sub-tab');
  const inWatchParty = typeof watchParty !== 'undefined' && watchParty.active;

  // In Watch Party mode, NEVER auto-pause playback on dictionary lookup (keeps playback rock-solid!)
  if (subAutoPause && !inWatchParty && !audio.paused && (curTab === 'subs' || isPipTok)) { audio.pause(); pausedByDict = true; renderDock(); }
  if (subAutoPause && !inWatchParty && (curTab === 'yt-play' || isPipTok) && ytAdapter.isPlaying()) { ytAdapter.pause(); pausedByDict = true; }

  // Include sentence context window + exact char_off in client cache key so different offsets/sentences NEVER stomp each other!
  const cacheKey = `${animeId || videoId}|${word}|${surf}|${charOff}|${strictOff ? 1 : 0}|${pos}|${subPos}|${read}|${before.slice(-16)}|${after.slice(0, 16)}`;
  const ctxCacheKey = sentence ? `${animeId || videoId}|${surf}|${word}|${sentence.slice(0, 120)}` : '';
  const sameLookup = popOpen && popWord === word && popCtx === (sentence || legacyCtx) && popCharOff === charOff && !strictOff;
  // If an identical /api/dict fetch is already in flight (e.g. pointer wiggled over <ruby>/<rt>),
  // keep it alive instead of bumping popLookupSeq and stranding the popup on "Looking up…"
  if (sameLookup && popData === null && popInFlightKey === cacheKey) {
    if (!isPipTok) positionDictPop(tokEl);
    return;
  }
  const mySeq = ++popLookupSeq;

  popOpen = true;
  popWord = word;
  popCtx = sentence || legacyCtx;
  popCharOff = charOff;
  if (!sameLookup) {
    closeSubDictPop();
    popHistoryStack.length = 0;
    popExpanded = false;
    popMonoIdx = -1;
    popMonoDictsOpen = false;
    popEnRevealed = false;
    const cachedPkg = dictClientCache.get(cacheKey) || null;
    popData = cachedPkg ? cachedPkg.entries : null;
    if (popData && popData.length && popData[0].word && !popData[0].is_expression) {
      popWord = popData[0].word;
    }
    popMeta = {
      ctxInfo,
      rawEntries: cachedPkg ? cachedPkg.entries : [],
      components: cachedPkg ? (cachedPkg.components || []) : [],
      matchedPhrase: cachedPkg ? cachedPkg.matchedPhrase : '',
      localHint: cachedPkg ? cachedPkg.localHint : '',
      lowConfidence: cachedPkg ? cachedPkg.lowConfidence : false,
      aiAvailable: cachedPkg ? cachedPkg.aiAvailable : false,
      cachedContextual: (ctxCacheKey && dictCtxClientCache.has(ctxCacheKey)) ? dictCtxClientCache.get(ctxCacheKey) : null,
      contextual: null,
      ctxOpen: false,
      ctxLoading: false,
      grammarSpan: gspanInfo,
    };
    try {
      const pushFn = window['__sangoPushAttention'];
      if (typeof pushFn === 'function') {
        const hoverMsFn = window['__sangoTokHoverMs'];
        const enHiddenFn = window['__sangoEnHidden'];
        const isYtCtx = !!videoId || (curTab === 'yt-play' && !!ytCurrentVideo);
        const effMediaId = isYtCtx
          ? (ytCurrentVideo?.channel_id || videoId || ytCurrentVideo?.id || '')
          : (animeId || currentTrack?.anime?.id || '');
        const effEpKey = isYtCtx
          ? ((videoId || ytCurrentVideo?.id) ? `yt/${videoId || ytCurrentVideo?.id}` : '')
          : ((currentTrack?.anime?.id && currentTrack?.ep?.id) ? `${currentTrack.anime.id}/${currentTrack.ep.id}` : animeId);
        const stSec = typeof ctxInfo.ts === 'number' && Number.isFinite(ctxInfo.ts) ? ctxInfo.ts : 0;
        pushFn({
          kind: 'lookup',
          word: popWord || word,
          media_id: effMediaId,
          ep_key: effEpKey,
          active_playing: isYtCtx ? ytAdapter.isPlaying() : !audio.paused,
          tab_visible: document.visibilityState === 'visible',
          en_hidden: typeof enHiddenFn === 'function' ? enHiddenFn(audio) : true,
          hover_ms: typeof hoverMsFn === 'function' ? hoverMsFn(tokEl) : 0,
          sentence: (sentence || '').slice(0, 240),
          start_sec: stSec,
          end_sec: stSec,
          ts_ms: Date.now(),
        });
      }
    } catch {}
  }

  if (!isPipTok) positionDictPop(tokEl);
  renderDictPop();

  if (dictClientCache.has(cacheKey)) {
    popInFlightKey = '';
    return;
  }

  popInFlightKey = cacheKey;
  if (window._dictAbortCtrl) {
    try { window._dictAbortCtrl.abort(); } catch {}
  }
  const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  window._dictAbortCtrl = abortCtrl;
  try {
    const params = new URLSearchParams();
    params.set('q', surf);
    params.set('lemma', word);
    if (charOff > 0) params.set('char_off', String(charOff));
    if (strictOff) params.set('strict_off', '1');
    if (pos) params.set('pos', pos);
    if (subPos) params.set('sub_pos', subPos);
    if (read) params.set('read', read);
    if (legacyCtx) params.set('ctx', legacyCtx);
    if (before) params.set('before', before.slice(-48));
    if (after) params.set('after', after.slice(0, 48));
    if (sentence) params.set('sent', sentence.slice(0, 160));
    if (title) params.set('title', title.slice(0, 80));
    if (animeId) params.set('anime_id', animeId);

    const res = await api(`/api/dict?${params.toString()}`, abortCtrl ? { signal: abortCtrl.signal } : {});
    if (popInFlightKey === cacheKey) popInFlightKey = '';
    if (!popOpen || popLookupSeq !== mySeq) return;
    const entries = res.entries || [];
    if (!entries.length && res.dict_words === 0) {
      // Server is still finishing 2s JMdict boot load — auto-retry cleanly instead of showing "No definition found"!
      setTimeout(() => { if (popOpen && popLookupSeq === mySeq) openDictPop(tokEl); }, 1100);
      return;
    }
    const pkg = {
      entries,
      components: Array.isArray(res.components) ? res.components : [],
      matchedPhrase: res.matched_phrase || '',
      localHint: res.local_context_hint || '',
      lowConfidence: !!res.low_confidence,
      aiAvailable: !!res.ai_available,
    };
    if (entries.length) {
      if (dictClientCache.size >= 400) {
        const oldest = dictClientCache.keys().next().value;
        if (oldest !== undefined) dictClientCache.delete(oldest);
      }
      dictClientCache.set(cacheKey, pkg);
    }
    if (res.contextual && res.contextual.contextual_meaning && ctxCacheKey) {
      dictCtxClientCache.set(ctxCacheKey, res.contextual);
    }
    popData = entries;
    // If Yomitan deterministic deinflection promoted a grammatically valid lemma over a Viterbi error,
    // keep popWord aligned with popData[0] — but NEVER let a 1-char kana entry (e.g. `ね`) hijack a multi-char parser token!
    if (entries.length && entries[0].word && !entries[0].is_expression) {
      const topW = entries[0].word;
      const topIsSingleKana = [...topW].length === 1 && /^[\u3040-\u30FF]$/.test(topW);
      if (!(topIsSingleKana && [...word].length >= 2)) {
        popWord = topW;
      }
    }
    popMeta = {
      ctxInfo,
      rawEntries: entries,
      components: pkg.components,
      matchedPhrase: pkg.matchedPhrase,
      localHint: pkg.localHint,
      lowConfidence: pkg.lowConfidence,
      aiAvailable: pkg.aiAvailable,
      cachedContextual: (res.contextual && res.contextual.contextual_meaning) ? res.contextual : (ctxCacheKey && dictCtxClientCache.has(ctxCacheKey) ? dictCtxClientCache.get(ctxCacheKey) : null),
      contextual: null,
      ctxOpen: false,
      ctxLoading: false,
      grammarSpan: readLiveGrammarSpanFromTok(tokEl) || gspanInfo,
    };
    renderDictPop();
    if (!isPipTok) positionDictPop(tokEl);
  } catch (e) {
    if (popInFlightKey === cacheKey) popInFlightKey = '';
    if (popOpen && popLookupSeq === mySeq) { popData = []; renderDictPop(); }
  }
}

function scheduleCloseDictPop() {
  if (isMobileMode() || popSelectionLocked) return;
  clearTimeout(popCloseTimer);
  const subOpenNow = !!(typeof subPopOpen !== 'undefined' && subPopOpen);
  popCloseTimer = setTimeout(() => {
    const pop = $('#dict-pop');
    const subPop = $('#dict-sub-pop');
    const pipSub = $('#pip-sub-tab');
    if (pop.matches(':hover') || (subPop && subPop.classList.contains('open') && subPop.matches(':hover')) || (pipSub && !$('#pip-dict-body')?.hidden && pipSub.matches(':hover'))) return;
    if (shiftHeld && hoveredTokEl) return;
    closeDictPop(true);
  }, subOpenNow ? 280 : 180);
}

function closeDictPop(resumeIfPaused) {
  popSelectionLocked = false;
  clearGrammarSpanPeerHighlight();
  closeSubDictPop();
  popHistoryStack.length = 0;
  clearTimeout(popCloseTimer);
  clearTimeout(popCtxTimer);
  if (popCtxAbort) { try { popCtxAbort.abort(); } catch {} popCtxAbort = null; }
  popLookupSeq++;
  const wasPip = !!(popAnchorEl && popAnchorEl.closest('#pip-sub-tab'));
  const wasLocalStageHold = !!(popAnchorEl && popAnchorEl.closest('#local-stage-sub, #fs-sub-local, #pip-sub-tab'));
  const wasYtStageHold = !!(popAnchorEl && popAnchorEl.closest('#yt-stage-sub, #fs-sub-yt, #pip-sub-tab'));
  if (popAnchorEl) { popAnchorEl.classList.remove('active-lookup'); popAnchorEl = null; }
  $$('.tok.active-lookup').forEach(el => el.classList.remove('active-lookup'));
  popOpen = false; popWord = ''; popExpanded = false; popMonoIdx = -1; popMonoDictsOpen = false; popEnRevealed = false; popCharOff = 0; popMeta = null;
  const dp = $('#dict-pop');
  if (dp) dp.classList.remove('open');
  syncMobileBackdrop();
  const pipDict = $('#pip-dict-body');
  if (pipDict) { pipDict.hidden = true; pipDict.innerHTML = ''; }
  const inWatchParty = typeof watchParty !== 'undefined' && watchParty.active;
  if (resumeIfPaused && pausedByDict && !inWatchParty) {
    pausedByDict = false;
    if (curTab === 'yt-play' || (wasPip && $('#v-yt-play')?.classList.contains('pip-active'))) ytAdapter.play();
    else { audio.play().catch(() => {}); renderDock(); }
  } else {
    pausedByDict = false;
  }
  if ($('#sub-scroll')?._syncInspect) $('#sub-scroll')._syncInspect(false);
  if ($('#yt-scroll')?._syncInspect) $('#yt-scroll')._syncInspect(false);
  // Snap stage subtitles immediately back to live playback timestamp once a held lookup closes
  if (wasLocalStageHold && typeof syncSubtitleToAudio === 'function' && subCues.length) {
    syncSubtitleToAudio(true);
  }
  if (wasYtStageHold && typeof syncYtSubtitles === 'function' && typeof ytCues !== 'undefined' && ytCues.length) {
    syncYtSubtitles(true);
  }
}

/* ================= Per-Episode Audio Progress Caching & Play Counts ================= */
let lastProgressSaveMs = 0;
let trackCompletedSent = false;
let pendingResumeSecs = 0;

function progressKey(aid, eid) { return `${aid}/${eid}`; }
function getProgress(aid, eid) { return (state.progress && state.progress[progressKey(aid, eid)]) || null; }

async function saveTrackProgress(forceCompleted = false, useBeacon = false) {
  if (!currentTrack) return;
  const aid = currentTrack.anime.id, eid = currentTrack.ep.id;
  const dur = safeLocalDuration();
  const pos = safeFinitePos(audio.currentTime);
  const nearEnd = dur > 15 && (pos >= dur - 10 || (pos / dur) >= 0.95);
  const shouldComplete = (forceCompleted || nearEnd) && !trackCompletedSent;
  if (shouldComplete) trackCompletedSent = true;
  if (!shouldComplete && !forceCompleted && pos < 1 && !nearEnd) return;

  const key = progressKey(aid, eid);
  const partyMembers = (shouldComplete && typeof getCouchPartyMembers === 'function')
    ? getCouchPartyMembers({ silent: true })
    : [];
  const payload = {
    anime_id: aid,
    episode_id: eid,
    position_secs: (shouldComplete || nearEnd) ? 0 : pos,
    duration_secs: dur,
    completed: shouldComplete
  };
  if (partyMembers.length) payload.party_members = partyMembers;

  // Update local cache immediately
  if (!state.progress) state.progress = {};
  const prev = state.progress[key] || { position_secs: 0, duration_secs: dur, completions: 0, last_played_at: '' };
  state.progress[key] = {
    position_secs: payload.position_secs,
    duration_secs: dur || prev.duration_secs,
    completions: prev.completions + (shouldComplete ? 1 : 0),
    last_played_at: new Date().toISOString()
  };

  if (useBeacon) {
    const q = activeClientAccountId ? `?acct=${encodeURIComponent(activeClientAccountId)}` : '';
    navigator.sendBeacon(`/api/progress${q}`, new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    return;
  }
  try {
    const res = await api('/api/progress', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.progress) state.progress[key] = res.progress;
  } catch (e) {}
}

/* ================= Live Timers & Goal ================= */
function fmtCompactSession(secs) {
  const s = Math.max(0, Math.floor(secs || 0));
  if (s >= 3600) return `${Math.floor(s / 3600)}hr`;
  if (s >= 60) return `${Math.floor(s / 60)}min`;
  return '<1m';
}
function updateLiveTimers() {
  const liveActive = !!(sessionActive && (currentTrack || ytSessionRunning));
  const paused = liveActive ? (ytSessionRunning ? !ytAdapter.isPlaying() : audio.paused) : true;
  tickSessionAccumulator(liveActive, paused);
  const secs = currentSessionSecs();
  const clockStr = fmtClock(secs);
  const todayTotalSecs = (state.stats?.today_secs || 0) + (liveActive ? secs : 0);
  const compactStr = fmtCompactSession(todayTotalSecs);
  const acctBtn = $('#b-acct');
  const acctOv = $('#acct-live-ov');
  const acctTxt = $('#acct-live-txt');
  const isToggl = !!(state.active_session && state.active_session.toggl_live);
  const acc = state.active_account;
  const who = acc ? `${acc.display_name} (@${acc.username})` : 'Profile';

  if (todayTotalSecs > 0 || liveActive) {
    if (acctOv) acctOv.hidden = false;
    if (acctTxt) acctTxt.textContent = compactStr;
    if (acctBtn) {
      acctBtn.classList.toggle('live-on', liveActive);
      acctBtn.classList.toggle('live-idle', !liveActive);
      acctBtn.classList.toggle('toggl-live', liveActive && isToggl);
      acctBtn.classList.toggle('live-paused', liveActive && paused);
      const statusTxt = !liveActive
        ? 'Today'
        : (paused ? 'Paused' : (isToggl ? 'Toggl Live' : 'Tracking'));
      acctBtn.title = `${fmtHuman(todayTotalSecs)} today · ${statusTxt} · ${who}`;
    }
  } else {
    if (acctOv) acctOv.hidden = true;
    if (acctBtn) {
      acctBtn.classList.remove('live-on', 'live-idle', 'toggl-live', 'live-paused');
      acctBtn.title = `${who} · Switch profile`;
    }
  }

  const ovClock = $('#active-ov-clock');
  if (ovClock) ovClock.textContent = clockStr;
  let pct = 0;
  let dockTimeStr = '';
  if (activeMediaSource === 'yt' && ytCurrentVideo) {
    const cur = safeFinitePos(ytAdapter.getTime());
    const dur = safeYtDuration();
    pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    dockTimeStr = dur > 0 ? `${fmtClock(cur)} / ${fmtClock(dur)}` : fmtClock(cur);
  } else if (activeMediaSource === 'local' && currentTrack) {
    const cur = safeFinitePos(audio.currentTime);
    const dur = safeLocalDuration();
    pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    dockTimeStr = dur > 0 ? `${fmtClock(cur)} / ${fmtClock(dur)}` : fmtClock(cur);
  }
  const ovProg = $('#active-ov-prog');
  if (ovProg) ovProg.style.width = pct + '%';
  $('#d-fill').style.width = pct + '%';
  const dtEl = $('#d-time');
  if (dtEl && dtEl.textContent !== dockTimeStr) dtEl.textContent = dockTimeStr;

  // Self-healing live tracking:
  if (liveActive && !paused && typeof touchCouchPartyActivity === 'function') {
    touchCouchPartyActivity(false);
  }
  // 1) If local media is playing without an active session (e.g. started via Watch Party sync or native video click), start one automatically!
  if (activeMediaSource === 'local' && currentTrack && !audio.paused && !sessionActive && !sessionStartInFlight) {
    startBackendSession(currentTrack.anime.id, currentTrack.ep.id, currentTrack.playlistId).catch(() => {});
  }
  // 2) If local media paused externally (e.g. Watch Party pause or native controls), close session cleanly so paused time never logs!
  if (activeMediaSource === 'local' && audio.paused && sessionActive && !ytSessionRunning && !sessionStopInFlight) {
    stopBackendSession(true, false).catch(() => {});
  }
  // 3) Periodic 45-second live checkpoint while actively playing -> commits history to disk so restarts/midnight/crashes NEVER lose watch time!
  // SG-020/SG-022: Trigger new checkpoint from newly accrued seconds (not unacked retries), and retry failed intervals cleanly on backoff.
  const freshAccruedSecs = Math.max(0, Math.floor(sessionAccruedSecs));
  if (liveActive && !paused && freshAccruedSecs >= 45 && !sessionStopInFlight) {
    stopBackendSession(true, true).catch(() => {});
  } else if (sessionPendingIntervals.length > 0 && !sessionStopInFlight && (Date.now() - sessionLastRetryMs >= 5000)) {
    flushPendingSessionCheckpoints(true).catch(() => {});
  }

  // Periodically cache progress every 4s while playing (Audio OR background YT!)
  if (currentTrack && !audio.paused && Date.now() - lastProgressSaveMs >= 4000) {
    lastProgressSaveMs = Date.now();
    saveTrackProgress(false, false);
    if (curTab === 'subs' && typeof syncRouteUrl === 'function') syncRouteUrl('replace');
  }
  if (ytCurrentVideo && ytAdapter.isPlaying() && Date.now() - ytLastProgSaveMs >= 4000) {
    ytLastProgSaveMs = Date.now();
    saveYtProgress(false, false);
    if (curTab === 'yt-play' && typeof syncRouteUrl === 'function') syncRouteUrl('replace');
  }

  syncSubtitleToAudio();
  updateGoalBar();
}

function updateGoalBar() {
  const goalSecs = Math.max(60, (state.config.daily_goal_minutes || 60) * 60);
  const livePlaying = sessionActive && (ytSessionRunning ? ytAdapter.isPlaying() : !audio.paused);
  const totalToday = (state.stats.today_secs || 0) + (livePlaying ? currentSessionSecs() : 0);
  const pct = Math.min(100, Math.round((totalToday / goalSecs) * 100));
  $('#progress').style.width = pct + '%';
  $('#progress').classList.toggle('full', pct >= 100);
  const togglReady = !!(state.config.has_toggl_token && state.config.toggl_workspace_id && state.config.toggl_auto_sync);
  $('#vdot').className = 'dot-badge' + (togglReady ? ' on' : '');
}

let sessionStartInFlight = false;
let sessionStopInFlight = false;
let sessionStopQueued = null;
let sessionMeta = null;

function makeClientSessionId() {
  return 'ses-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
}

function resetSessionAccountState() {
  sessionActive = false;
  sessionStartedMs = 0;
  sessionAccruedSecs = 0;
  sessionLastTickMs = 0;
  sessionLastMediaPos = -1;
  sessionMeta = null;
  sessionId = null;
  sessionCheckpointSeq = 0;
  sessionStopQueued = null;
  // Quarantine/drop any unacknowledged intervals belonging to another account so they never flush to the new profile
  const curId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  const curGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  sessionPendingIntervals = sessionPendingIntervals.filter(iv => iv && iv.account_id === curId && (!curGen || iv.acct_gen === curGen));
  if (typeof syncCouchPartyUI === 'function') syncCouchPartyUI();
}

async function startBackendSession(animeId, episodeId, playlistId) {
  if (!animeId || !episodeId) return;
  const key = `${animeId}::${episodeId}`;
  if (sessionStartInFlight) return;
  if (sessionActive && sessionMeta && sessionMeta.key === key) return;
  const acctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const acctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  sessionStartInFlight = true;
  try {
    const partyMembers = (typeof getCouchPartyMembers === 'function') ? getCouchPartyMembers() : [];
    if (partyMembers.length && typeof touchCouchPartyActivity === 'function') touchCouchPartyActivity(true);
    const res = await api('/api/session/start', {
      method: 'POST',
      acctGen,
      accountId: acctId,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        anime_id: animeId,
        episode_id: episodeId,
        playlist_id: playlistId || null,
        party_members: partyMembers
      })
    });
    if (typeof SangoAcct !== 'undefined' && !SangoAcct.isCurrent(acctGen, acctId)) return;
    state.active_session = res.active_session;
    state.history = res.history || state.history;
    state.stats = res.stats || state.stats;
    sessionId = res.active_session?.id || makeClientSessionId();
    sessionCheckpointSeq = 0;
    sessionMeta = { key, session_id: sessionId, anime_id: animeId, episode_id: episodeId, playlist_id: playlistId || null };
    sessionStartedMs = Date.now();
    sessionAccruedSecs = 0;
    sessionLastTickMs = Date.now();
    sessionLastMediaPos = -1;
    sessionActive = true;
    broadcastPlaybackClaim();
    if (res.active_session?.toggl_error) toast('Toggl: ' + res.active_session.toggl_error, true);
  } catch (e) {} finally {
    sessionStartInFlight = false;
  }
  renderAll();
}

async function flushPendingSessionCheckpoints(silent = false) {
  if (sessionStopInFlight || !sessionPendingIntervals.length) return;
  sessionStopInFlight = true;
  sessionLastRetryMs = Date.now();
  let committedFinal = false;
  let committedAny = false;
  try {
    while (sessionPendingIntervals.length > 0) {
      const iv = sessionPendingIntervals[0];
      if (!iv) {
        sessionPendingIntervals.shift();
        continue;
      }
      if (typeof SangoAcct !== 'undefined' && iv.acct_gen && !SangoAcct.isCurrent(iv.acct_gen, iv.account_id)) {
        // Stale account interval: discard cleanly without sending under the new profile
        sessionPendingIntervals.shift();
        continue;
      }
      try {
        const res = await api('/api/session/stop', {
          method: 'POST',
          acctGen: iv.acct_gen,
          accountId: iv.account_id,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            session_id: iv.session_id,
            checkpoint_seq: iv.checkpoint_seq,
            elapsed_secs: iv.seconds,
            seconds: iv.seconds,
            anime_id: iv.anime_id || null,
            episode_id: iv.episode_id || null,
            playlist_id: iv.playlist_id || null,
            checkpoint: !!iv.checkpoint,
            account_id: iv.account_id || null,
            party_members: Array.isArray(iv.party_members) ? iv.party_members : [],
          })
        });
        // Server acknowledged this exact (session_id, checkpoint_seq) — safe to remove!
        sessionPendingIntervals.shift();
        committedAny = true;
        if (!iv.checkpoint) committedFinal = true;
        if (typeof SangoAcct === 'undefined' || !iv.acct_gen || SangoAcct.isCurrent(iv.acct_gen, iv.account_id)) {
          state.active_session = iv.checkpoint ? (res.active_session || state.active_session) : null;
          state.history = res.history || state.history;
          state.stats = res.stats || state.stats;
          if (!iv.checkpoint && !silent && res.logged) {
            toast(res.logged.toggl_synced ? `${fmtHuman(res.logged.duration_secs)} → Toggl` : `Logged ${fmtHuman(res.logged.duration_secs)}`);
          }
        }
      } catch (e) {
        if (e?.isStaleAccount) {
          sessionPendingIntervals.shift();
          continue;
        }
        // SG-022: Keep unacknowledged interval in sessionPendingIntervals for retry with the exact same (session_id, checkpoint_seq)!
        break;
      }
    }
  } finally {
    sessionStopInFlight = false;
  }
  if (sessionStopQueued) {
    const nextStop = sessionStopQueued;
    sessionStopQueued = null;
    await stopBackendSession(nextStop.silent, nextStop.checkpoint);
    return;
  }
  if (committedFinal) renderAll();
  else if (committedAny && (curTab === 'settings' || curTab === 'history')) renderHistoryView();
}

async function stopBackendSession(silent = false, checkpoint = false) {
  if (!sessionActive && !sessionPendingIntervals.length) return;
  if (sessionStopInFlight) {
    // Never drop a final stop if a periodic checkpoint is still in-flight!
    if (!checkpoint) sessionStopQueued = { silent, checkpoint: false };
    return;
  }
  const acctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const acctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  const meta = sessionMeta || (ytSessionRunning && ytCurrentVideo
    ? { anime_id: 'yt', episode_id: ytCurrentVideo.id, playlist_id: null }
    : (currentTrack ? { anime_id: currentTrack.anime.id, episode_id: currentTrack.ep.id, playlist_id: currentTrack.playlistId || null } : null));

  if (sessionActive) {
    if (!sessionId) {
      sessionId = meta?.session_id || state.active_session?.id || makeClientSessionId();
    }
    const freshSecs = Math.max(0, Math.floor(sessionAccruedSecs));
    const snapParty = (typeof getCouchPartyMembers === 'function') ? getCouchPartyMembers({ silent: true }) : [];
    if (checkpoint) {
      if (freshSecs > 0) {
        sessionPendingIntervals.push({
          session_id: sessionId,
          checkpoint_seq: ++sessionCheckpointSeq,
          seconds: freshSecs,
          anime_id: meta?.anime_id || null,
          episode_id: meta?.episode_id || null,
          playlist_id: meta?.playlist_id || null,
          checkpoint: true,
          account_id: acctId,
          acct_gen: acctGen,
          party_members: snapParty,
        });
        sessionAccruedSecs = Math.max(0, sessionAccruedSecs - freshSecs);
        sessionStartedMs = Date.now();
        sessionLastTickMs = Date.now();
        sessionLastMediaPos = -1;
      }
    } else {
      sessionPendingIntervals.push({
        session_id: sessionId,
        checkpoint_seq: ++sessionCheckpointSeq,
        seconds: freshSecs,
        anime_id: meta?.anime_id || null,
        episode_id: meta?.episode_id || null,
        playlist_id: meta?.playlist_id || null,
        checkpoint: false,
        account_id: acctId,
        acct_gen: acctGen,
        party_members: snapParty,
      });
      sessionActive = false;
      sessionStartedMs = 0;
      sessionAccruedSecs = 0;
      sessionLastTickMs = 0;
      sessionLastMediaPos = -1;
      sessionMeta = null;
      sessionId = null;
    }
  }
  await flushPendingSessionCheckpoints(silent);
}

let localPlayGen = 0;
let pendingHlsResumeSecs = 0;
async function playQueueIndex(idx, resumeOverrideSecs = null, autoPlay = true) {
  if (idx < 0 || idx >= queue.length) return;
  const myPlayGen = ++localPlayGen;
  pendingHlsResumeSecs = 0;
  // Preserve any ImmersionTube video in paused standby so user can switch back without losing their spot!
  if (ytCurrentVideo) pauseYtMediaForSwitch();
  // Fire-and-forget previous progress save so we NEVER break iOS Safari's synchronous tap gesture token before audio.play()!
  if (currentTrack) saveTrackProgress(false, false).catch(() => {});

  const item = queue[idx];
  const anime = getAnime(item.animeId), ep = getEpisode(item.animeId, item.episodeId);
  if (!anime || !ep || !ep.available || !ep.filename) {
    const next = queue.findIndex((q, i) => i > idx && getEpisode(q.animeId, q.episodeId)?.available);
    if (next >= 0) return playQueueIndex(next);
    toast('No playable media available for this episode');
    return;
  }
  queueIdx = idx;
  currentTrack = { anime, ep, playlistId: item.playlistId || null };
  activeMediaSource = 'local';
  trackCompletedSent = false;
  lastProgressSaveMs = Date.now();

  // Check cached progress to resume seamlessly (if >3s in and not near the end)
  // NEVER let stale local saved progress override an active Watch Party's shared clock!
  const prog = getProgress(anime.id, ep.id);
  const estDur = (prog && Number.isFinite(prog.duration_secs) && prog.duration_secs > 0) ? prog.duration_secs : (ep.duration_secs || 0);
  if (resumeOverrideSecs !== null && Number.isFinite(resumeOverrideSecs) && resumeOverrideSecs >= 0) {
    pendingResumeSecs = resumeOverrideSecs;
  } else if (typeof watchParty !== 'undefined' && watchParty.active && !watchParty.isHost) {
    const clk = watchParty.lastSync;
    pendingResumeSecs = (clk && clk.source_id === anime.id && clk.episode_id === ep.id)
      ? Math.max(0, clk.expected_time + (clk.paused ? 0 : (performance.now() - clk.receivedAt) / 1000))
      : 0;
  } else {
    pendingResumeSecs = (prog && prog.position_secs > 3 && (estDur <= 15 || prog.position_secs < estDur - 10))
      ? prog.position_secs
      : 0;
  }
  if (typeof watchParty !== 'undefined' && watchParty.active && watchParty.isHost && performance.now() >= watchParty.applyingSyncUntil) {
    pushPartySyncCmd('media', {
      source_kind: 'anime',
      source_id: anime.id,
      episode_id: ep.id,
      title: `${anime.title} · EP ${pad(ep.number)}`,
      time_secs: pendingResumeSecs || 0,
      paused: false,
    });
  }

  // IMPORTANT (iOS Safari): mount <video id="audio"> inside #local-vid-wrap BEFORE setting audio.src!
  // Reparenting a <video> element after setting .src aborts AVPlayer loading on iOS WebKit.
  localAudioOnly = appAudioMode;
  syncLocalVideoMode();
  syncSubEpisodePicker();
  syncMediaSessionMetadata();
  loadSubtitlesForTrack(anime.id, ep.id);

  // Smart mobile & Safari codec routing + Driving-Grade Audio-Only M4A + Universal Desktop Dolby AAC remux!
  const isMkv = /\.mkv$/i.test(ep.filename || '');
  const isVideoFile = isVideoFilename(ep.filename);
  const canNativeHls = !!(audio.canPlayType('application/vnd.apple.mpegurl') || audio.canPlayType('application/x-mpegURL'));
  const isAppleWebKit = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    || (/Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|OPR|Android/.test(navigator.userAgent));
  const isMobileDevice = /iPad|iPhone|iPod|Android|Mobile/i.test(navigator.userAgent);
  const encAid = encodeURIComponent(anime.id), encFn = encodeURIComponent(ep.filename);
  const rawStreamUrl = `/stream/${encAid}/${encFn}`;
  const aacStreamUrl = `/stream-aac/${encAid}/${encFn}`;
  const m4aStreamUrl = `/stream-m4a/${encAid}/${encFn}`;
  const hlsStreamUrl = `/hls/${encAid}/${encFn}/index.m3u8`;
  const mp4FallbackUrl = `/stream-mp4/${encAid}/${encFn}`;

  audio.dataset.streamFallback = '0';
  audio.dataset.hlsUrl = hlsStreamUrl;
  audio.dataset.mp4Url = mp4FallbackUrl;
  audio.dataset.m4aUrl = m4aStreamUrl;
  renderDock(); renderAll();

  // Helper: asynchronously probe real media duration in background so HLS/MP4 NEVER show Infinity:NaN!
  const probeDurInBg = () => {
    if (!Number.isFinite(ep.duration_secs) || ep.duration_secs <= 0) {
      api(`/api/media/probe/${encAid}/${encFn}`).then(p => {
        if (p && Number.isFinite(p.duration_secs) && p.duration_secs > 0) {
          ep.duration_secs = p.duration_secs;
          if (currentTrack?.ep?.id === ep.id) {
            syncLocalCinemaBar();
            updateLiveTimers();
            syncMediaSessionPosition();
          }
        }
      }).catch(() => {});
    }
  };

  if (localAudioOnly && isVideoFile) {
    // Driving-grade Audio-Only mode: lightweight faststart .m4a (exact finite duration, instant 206 seek, works locked in car, 18x less data!)
    audio.dataset.streamFallback = 'm4a';
    audio.src = m4aStreamUrl;
    audio.load();
    probeDurInBg();
    // Pre-warm NEXT episode's .m4a in background so 5-hour drives transition in 0ms!
    const nxt = queue[idx + 1];
    if (nxt && nxt.animeId === anime.id) {
      const nxtEp = getEpisode(nxt.animeId, nxt.episodeId);
      if (nxtEp?.available && isVideoFilename(nxtEp.filename)) {
        fetch(`/api/media/prepare-m4a/${encodeURIComponent(nxt.animeId)}/${encodeURIComponent(nxtEp.filename)}`, { method: 'POST' }).catch(() => {});
      }
    }
  } else if (isMkv && isAppleWebKit && canNativeHls) {
    // Synchronous HLS start (zero await before audio.play() -> preserves iOS user-gesture token!)
    audio.dataset.streamFallback = 'hls';
    audio.src = hlsStreamUrl;
    audio.load();
    probeDurInBg();
    toast('Loading mobile stream…');
  } else if (isMkv && isMobileDevice) {
    // Android / non-Safari mobile: start compatible stream immediately without blocking gesture token
    const fb = canNativeHls ? hlsStreamUrl : mp4FallbackUrl;
    audio.dataset.streamFallback = canNativeHls ? 'hls' : 'mp4';
    audio.src = fb;
    audio.load();
    probeDurInBg();
    toast('Loading mobile stream…');
  } else if (isMkv) {
    let targetUrl = rawStreamUrl;
    try {
      const probe = await api(`/api/media/probe/${encAid}/${encFn}`);
      if (myPlayGen !== localPlayGen) return;
      if (probe && Number.isFinite(probe.duration_secs) && probe.duration_secs > 0) {
        ep.duration_secs = probe.duration_secs;
      }
      if (probe?.needs_aac_remux) {
        if (!probe.aac_ready) {
          const codecLbl = (probe.audio_codec || 'Dolby').toUpperCase();
          toast(`Converting ${codecLbl} audio → AAC (one-time per episode)…`);
          for (let tries = 0; tries < 150; tries++) {
            if (myPlayGen !== localPlayGen) return;
            const prep = await api(`/api/media/prepare-aac/${encAid}/${encFn}`, { method: 'POST' });
            if (myPlayGen !== localPlayGen) return;
            if (prep?.ready) break;
            if (prep?.error) throw new Error(prep.error);
            await new Promise(r => setTimeout(r, 500));
          }
        }
        targetUrl = aacStreamUrl;
        audio.dataset.streamFallback = 'aac';
        // Background pre-warm the NEXT episode so binge-watching starts in 0ms!
        const nxt = queue[idx + 1];
        if (nxt && nxt.animeId === anime.id) {
          const nxtEp = getEpisode(nxt.animeId, nxt.episodeId);
          if (nxtEp?.available && /\.mkv$/i.test(nxtEp.filename || '')) {
            fetch(`/api/media/prepare-aac/${encodeURIComponent(nxt.animeId)}/${encodeURIComponent(nxtEp.filename)}`, { method: 'POST' }).catch(() => {});
          }
        }
      }
    } catch (pe) {
      if (myPlayGen !== localPlayGen) return;
    }
    audio.src = targetUrl;
    audio.load();
  } else {
    audio.src = rawStreamUrl;
    audio.load();
  }
  if (myPlayGen !== localPlayGen) return;
  audio.playbackRate = SPEEDS[speedIdx];
  if (autoPlay) {
    try {
      await audio.play();
      syncMediaSessionMetadata();
      syncMediaSessionPosition();
      await startBackendSession(anime.id, ep.id, item.playlistId);
    } catch (e) {
      // Auto-retry compat stream if native MKV fails on mobile Chrome / Firefox / Safari
      if (isMkv && (audio.dataset.streamFallback === '0' || audio.dataset.streamFallback === 'aac')) {
        const fb = localAudioOnly ? m4aStreamUrl : (canNativeHls ? hlsStreamUrl : mp4FallbackUrl);
        audio.dataset.streamFallback = localAudioOnly ? 'm4a' : (canNativeHls ? 'hls' : 'mp4');
        toast('Switching to compatible stream…');
        audio.src = fb;
        audio.load();
        try {
          await audio.play();
          syncMediaSessionMetadata();
          syncMediaSessionPosition();
          await startBackendSession(anime.id, ep.id, item.playlistId);
        } catch (e2) {
          if (e2?.name !== 'AbortError') toast('Tap Play to start');
        }
      } else if (e?.name !== 'AbortError') {
        toast('Tap Play to start');
      }
    }
  } else {
    syncMediaSessionMetadata();
  }
  syncLocalCinemaBar();
  renderDock(); renderAll();
  if (typeof syncRouteUrl === 'function' && curTab === 'subs') syncRouteUrl('push');
}

function ensureLocalStreamMatchesMode() {
  if (activeMediaSource !== 'local' || !currentTrack || !isVideoFilename(currentTrack.ep?.filename)) return;
  const fb = audio.dataset.streamFallback || '0';
  const curPos = safeFinitePos(audio.currentTime);
  const wasPlaying = !audio.paused;
  // Switching from Audio-Only M4A -> Video Mode: reload video stream at exact timestamp!
  if (!localAudioOnly && fb === 'm4a') {
    playQueueIndex(queueIdx, curPos).then(() => {
      if (!wasPlaying) audio.pause();
    });
    return;
  }
  // Switching from heavy mobile HLS/MP4 video -> Audio-Only Driving Mode: swap to lightweight faststart M4A!
  if (localAudioOnly && (fb === 'hls' || fb === 'mp4')) {
    playQueueIndex(queueIdx, curPos).then(() => {
      if (!wasPlaying) audio.pause();
    });
  }
}

audio.addEventListener('error', () => {
  if (activeMediaSource !== 'local' || !currentTrack) return;
  const fbNow = audio.dataset.streamFallback || '0';
  if (fbNow === 'm4a') {
    // Fallback to raw stream if m4a extraction failed
    audio.dataset.streamFallback = '0';
    audio.src = `/stream/${encodeURIComponent(currentTrack.anime.id)}/${encodeURIComponent(currentTrack.ep.filename)}`;
    audio.play().catch(() => {});
    return;
  }
  if ((fbNow === '0' || fbNow === 'aac') && /\.mkv$/i.test(currentTrack.ep?.filename || '')) {
    const canHls = !!(audio.canPlayType('application/vnd.apple.mpegurl') || audio.canPlayType('application/x-mpegURL'));
    const fb = localAudioOnly ? audio.dataset.m4aUrl : (canHls ? audio.dataset.hlsUrl : audio.dataset.mp4Url);
    if (fb) {
      audio.dataset.streamFallback = localAudioOnly ? 'm4a' : (canHls ? 'hls' : 'mp4');
      toast('Switching to compatible stream…');
      audio.src = fb;
      audio.play().catch(() => {});
    }
  }
});

function applyPendingLocalResume() {
  const target = pendingResumeSecs || pendingHlsResumeSecs;
  if (!(target > 0)) return;
  const dur = safeLocalDuration();
  if (dur > 15 && target >= dur - 10) {
    pendingResumeSecs = 0;
    pendingHlsResumeSecs = 0;
    return;
  }
  const nativeDur = Number(audio.duration);
  if (Number.isFinite(nativeDur) && nativeDur > 15) {
    pendingResumeSecs = 0;
    pendingHlsResumeSecs = 0;
    safeSeekLocal(target);
    syncSubtitleToAudio(true);
    return;
  }
  // HLS still transcoding: only seek once seekable range reaches target
  try {
    if (audio.seekable && audio.seekable.length > 0) {
      const sEnd = Number(audio.seekable.end(audio.seekable.length - 1));
      if (Number.isFinite(sEnd) && sEnd >= target) {
        pendingResumeSecs = 0;
        pendingHlsResumeSecs = 0;
        safeSeekLocal(target);
        syncSubtitleToAudio(true);
        return;
      }
    }
  } catch {}
  pendingHlsResumeSecs = target;
  pendingResumeSecs = 0;
}

audio.addEventListener('loadedmetadata', () => {
  // Lock video container & matching subtitle column to exact stream aspect ratio -> ZERO black bars & exact alignment!
  const lvw = $('#local-vid-wrap');
  const vSubs = $('#v-subs');
  if (audio.videoWidth > 0 && audio.videoHeight > 0) {
    const ar = (audio.videoWidth / audio.videoHeight).toFixed(6);
    if (lvw) lvw.style.setProperty('--vid-ar', ar);
    if (vSubs) vSubs.style.setProperty('--vid-ar', ar);
  }
  if (Number.isFinite(audio.duration) && audio.duration > 0 && currentTrack?.ep) {
    currentTrack.ep.duration_secs = audio.duration;
  }
  applyPendingLocalResume();
  syncLocalCinemaBar();
  syncMediaSessionMetadata();
  syncMediaSessionPosition();
});
audio.addEventListener('durationchange', () => {
  if (Number.isFinite(audio.duration) && audio.duration > 0 && currentTrack?.ep) {
    currentTrack.ep.duration_secs = audio.duration;
  }
  if (pendingHlsResumeSecs > 0) applyPendingLocalResume();
  syncLocalCinemaBar();
  syncMediaSessionPosition();
});
audio.addEventListener('progress', () => {
  if (pendingHlsResumeSecs > 0) applyPendingLocalResume();
});
audio.addEventListener('play', () => {
  clearTimeout(warmAudioReleaseTimer);
  warmAudioReleaseTimer = setTimeout(() => {
    if (!audio.paused) releaseAudioRouteWarm();
  }, 350);
  syncMediaSessionMetadata(false);
  syncMediaSessionPosition();
  syncLocalCinemaBar();
  renderDock();
});
audio.addEventListener('pause', () => {
  if (currentTrack && !audio.ended) keepAudioRouteWarm();
  syncMediaSessionPosition();
  syncLocalCinemaBar();
  renderDock();
  try {
    const flushFn = window['__sangoFlushAttention'];
    if (typeof flushFn === 'function') flushFn(false);
  } catch {}
});
audio.addEventListener('ratechange', () => syncMediaSessionPosition());
initMediaSessionHandlers();

function playAnime(animeId, startEpId = null, resumeOverrideSecs = null, autoPlay = true) {
  pipDismissedKey = '';
  const anime = getAnime(animeId); if (!anime) return;
  const playable = anime.episodes.filter(e => e.available);
  if (!playable.length) { selectedAnimeId = animeId; setTab('anime'); toast('No playable episodes available yet'); return; }
  queue = playable.map(e => ({ animeId: anime.id, episodeId: e.id, playlistId: null }));

  let chosenEpId = startEpId;
  if (!chosenEpId) {
    // Auto-resume the most recently played in-progress episode of this anime!
    let best = null, bestTime = '';
    for (const e of playable) {
      const p = getProgress(anime.id, e.id);
      if (p && p.position_secs > 3 && p.last_played_at > bestTime) {
        best = e.id; bestTime = p.last_played_at;
      }
    }
    if (best) chosenEpId = best;
  }
  const targetEpId = chosenEpId || queue[0]?.episodeId;
  // Already loaded on this exact anime & episode? Resume right where we left off without reloading <video>!
  if (currentTrack && currentTrack.anime.id === anime.id && currentTrack.ep.id === targetEpId && audio.src) {
    if (ytCurrentVideo) pauseYtMediaForSwitch();
    activeMediaSource = 'local';
    setTab('subs');
    return;
  }
  playQueueIndex(chosenEpId ? Math.max(0, queue.findIndex(q => q.episodeId === chosenEpId)) : 0, resumeOverrideSecs, autoPlay);
}

function playPlaylist(plId, startIdx = 0) {
  const pl = state.playlists.find(p => p.id === plId); if (!pl) return;
  const items = pl.items.map(it => ({ animeId: it.anime_id, episodeId: it.episode_id, playlistId: pl.id }))
    .filter(it => getEpisode(it.animeId, it.episodeId)?.available);
  if (!items.length) return toast('No MP3s in playlist yet');
  queue = items;
  playQueueIndex(Math.min(startIdx, queue.length - 1));
}

async function togglePlayPause() {
  pausedByDict = false;
  if (!currentTrack) {
    const ready = state.library.find(a => a.episodes.some(e => e.available));
    return ready ? playAnime(ready.id) : toast('No playable anime in library yet');
  }
  if (audio.paused) {
    // Fire audio.play() FIRST synchronously (zero UI work ahead of hardware play -> 0ms unpause latency!)
    const playPromise = audio.play();
    requestAnimationFrame(() => { syncLocalCinemaBar(); renderDock(); });
    try { await playPromise; } catch (e) { toast('Playback blocked — click Play again', true); }
    syncLocalCinemaBar();
    renderDock();
    if (!audio.paused && !sessionActive) {
      startBackendSession(currentTrack.anime.id, currentTrack.ep.id, currentTrack.playlistId).catch(() => {});
    }
  } else {
    keepAudioRouteWarm();
    audio.pause();
    syncLocalCinemaBar();
    renderDock();
    saveTrackProgress(false, false).catch(() => {});
    stopBackendSession(false).catch(() => {});
  }
}

async function stopAndClear() {
  audio.pause();
  await saveTrackProgress(false, false);
  await stopBackendSession(false);
  renderDock(); renderAll();
}

audio.addEventListener('ended', async () => {
  await saveTrackProgress(true, false);
  await stopBackendSession(false);
  if (queueIdx + 1 < queue.length) {
    const idleMs = Date.now() - lastUserActivityMs;
    if (idleMs >= 30 * 60 * 1000) {
      unattendedAutoAdvanceCount++;
      if (unattendedAutoAdvanceCount >= 2) {
        unattendedAutoAdvanceCount = 0;
        toast('Auto-play paused (inactive) — press play to continue');
        renderDock(); renderAll();
        return;
      }
    }
    playQueueIndex(queueIdx + 1);
  } else {
    renderDock(); renderAll();
  }
});
window.addEventListener('beforeunload', () => {
  if (currentTrack) saveTrackProgress(false, true);
  if (curTab === 'yt-play' && ytCurrentVideo) saveYtProgress(false, true);
  // Flush active session & batch-commit any pending local history to Toggl on app close (scoped to THIS user account via ?acct=!)
  const curAcct = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : activeClientAccountId;
  const q = curAcct ? `?acct=${encodeURIComponent(curAcct)}` : '';
  const meta = sessionMeta || (ytSessionRunning && ytCurrentVideo
    ? { anime_id: 'yt', episode_id: ytCurrentVideo.id, playlist_id: null }
    : (currentTrack ? { anime_id: currentTrack.anime.id, episode_id: currentTrack.ep.id, playlist_id: currentTrack.playlistId || null } : null));
  const curParty = (typeof getCouchPartyMembers === 'function') ? getCouchPartyMembers({ silent: true }) : [];
  for (const iv of sessionPendingIntervals) {
    if (!iv || (iv.account_id && curAcct && iv.account_id !== curAcct)) continue;
    navigator.sendBeacon(`/api/session/stop${q}`, new Blob([JSON.stringify({
      session_id: iv.session_id,
      checkpoint_seq: iv.checkpoint_seq,
      elapsed_secs: iv.seconds,
      seconds: iv.seconds,
      anime_id: iv.anime_id || null,
      episode_id: iv.episode_id || null,
      playlist_id: iv.playlist_id || null,
      checkpoint: !!iv.checkpoint,
      account_id: iv.account_id || null,
      party_members: Array.isArray(iv.party_members) ? iv.party_members : curParty,
    })], { type: 'application/json' }));
  }
  const freshTailSecs = sessionActive ? Math.max(0, Math.floor(sessionAccruedSecs)) : null;
  navigator.sendBeacon(`/api/toggl/flush${q}`, new Blob([JSON.stringify({
    session_id: sessionId || meta?.session_id || null,
    checkpoint_seq: sessionActive ? (sessionCheckpointSeq + 1) : null,
    elapsed_secs: freshTailSecs,
    seconds: freshTailSecs,
    anime_id: meta?.anime_id || null,
    episode_id: meta?.episode_id || null,
    playlist_id: meta?.playlist_id || null,
    party_members: curParty,
  })], { type: 'application/json' }));
  try {
    const flushFn = window['__sangoFlushAttention'];
    if (typeof flushFn === 'function') flushFn(true);
  } catch {}
});

/* ================= ENGINEERED HUMAN ATTENTION TELEMETRY QUEUE ================= */
(function initSangoAttentionTelemetry() {
  if (window['__sangoPushAttention']) return;
  // SG-009: Per-account owned attention queues — events are strictly bound to their owner account
  // at enqueue time and quarantined if the profile switches before flushing.
  const queuesByAcct = new Map(); // acctId -> Event[]
  const MAX_Q = 160;
  const BATCH_MAX = 64;
  let lastHoverEl = null;
  let lastHoverStartMs = 0;

  function currentAttentionAcctId() {
    if (typeof SangoAcct !== 'undefined' && typeof SangoAcct.id === 'function') return SangoAcct.id();
    return (typeof activeClientAccountId !== 'undefined' && activeClientAccountId) ? String(activeClientAccountId) : '';
  }

  function getAcctQueue(acctId, create = false) {
    const key = String(acctId || '');
    if (!key) return null;
    let q = queuesByAcct.get(key);
    if (!q && create) {
      q = [];
      queuesByAcct.set(key, q);
    }
    return q || null;
  }

  document.addEventListener('pointerover', e => {
    const target = /** @type {Element | null} */ (e.target instanceof Element ? e.target : null);
    const tok = target ? target.closest('.tok') : null;
    if (tok && tok !== lastHoverEl) {
      lastHoverEl = tok;
      lastHoverStartMs = Date.now();
    }
  }, { passive: true, capture: true });

  function getTokHoverMs(tokEl) {
    if (tokEl && tokEl === lastHoverEl && lastHoverStartMs > 0) {
      return Math.max(0, Math.min(30000, Date.now() - lastHoverStartMs));
    }
    return 0;
  }

  function isEnSubHidden(mediaEl) {
    try {
      if (typeof userPrefs !== 'undefined' && userPrefs && userPrefs.show_en_subs === true) return false;
      const el = mediaEl || (typeof audio !== 'undefined' ? audio : null);
      if (el && el.textTracks && el.textTracks.length) {
        for (let i = 0; i < el.textTracks.length; i++) {
          const tr = el.textTracks[i];
          if (tr && tr.mode === 'showing') {
            const lang = String(tr.language || '').toLowerCase();
            const label = String(tr.label || '').toLowerCase();
            if (lang.startsWith('en') || label.includes('english') || label === 'en') {
              return false;
            }
          }
        }
      }
      if (document.body.classList.contains('en-subs-visible')) return false;
    } catch {}
    return true;
  }

  function extractCueWords(cue) {
    if (!cue) return [];
    const seen = new Set();
    const out = [];
    const addWord = (raw, autoIgn) => {
      if (!raw || autoIgn) return;
      const w = String(raw).trim();
      if (!w || w.length > 24 || seen.has(w)) return;
      if (!/[\u3040-\u30FF\u4E00-\u9FFF々]/.test(w)) return;
      if (typeof isAutoIgnoredToken === 'function' && isAutoIgnoredToken(w, true)) return;
      seen.add(w);
      out.push(w);
    };
    if (Array.isArray(cue.tokens) && cue.tokens.length) {
      for (let i = 0; i < cue.tokens.length && out.length < 24; i++) {
        const tk = cue.tokens[i];
        if (!tk || tk.auto_ignore) continue;
        addWord(tk.lemma || tk.surface || '', false);
      }
    } else if (cue.text && typeof segmentJapanese === 'function') {
      const segs = segmentJapanese(cue.text);
      for (let i = 0; i < segs.length && out.length < 24; i++) {
        const s = segs[i];
        if (!s || !s.isWordLike) continue;
        addWord(s.segment, false);
      }
    }
    return out;
  }

  function flushAttention(useBeacon = false, explicitAcctId = null) {
    const curAcct = currentAttentionAcctId();
    const targetAcct = (explicitAcctId !== null && explicitAcctId !== undefined)
      ? String(explicitAcctId || '')
      : curAcct;
    // SG-009: Never flush events without an owner, and never flush another account's quarantined queue
    // while a different profile is active!
    if (!targetAcct || targetAcct !== curAcct) return false;
    const q = getAcctQueue(targetAcct, false);
    if (!q || !q.length) return false;
    const events = q.splice(0, BATCH_MAX);
    if (!q.length) queuesByAcct.delete(targetAcct);
    const partyMembers = (typeof getCouchPartyMembers === 'function') ? getCouchPartyMembers({ silent: true }) : [];
    const bodyObj = { account_id: targetAcct, events };
    if (partyMembers.length) bodyObj.party_members = partyMembers;
    const body = JSON.stringify(bodyObj);
    const url = `/api/autopilot/telemetry?acct=${encodeURIComponent(targetAcct)}`;
    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        if (navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return true;
      } catch {}
    }
    try {
      const acctHeaders = (typeof SangoAcct !== 'undefined' && typeof SangoAcct.headers === 'function')
        ? SangoAcct.headers(targetAcct)
        : { 'X-Mingo-Account': targetAcct, 'X-Sango-Account': targetAcct };
      const headers = Object.assign({ 'Content-Type': 'application/json' }, acctHeaders);
      fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body,
        keepalive: !!useBeacon,
      }).catch(() => {});
      return true;
    } catch {}
    return false;
  }

  function pushAttention(ev) {
    if (!ev || typeof ev !== 'object' || !ev.kind) return;
    const ownerAcct = currentAttentionAcctId();
    if (!ownerAcct) return;
    const q = getAcctQueue(ownerAcct, true);
    const item = Object.assign({ ts_ms: Date.now(), account_id: ownerAcct }, ev);
    q.push(item);
    if (q.length > MAX_Q) q.splice(0, q.length - MAX_Q);
    if (q.length >= 24) flushAttention(false, ownerAcct);
  }

  setInterval(() => flushAttention(false), 15000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAttention(true);
  }, { passive: true });
  window.addEventListener('pagehide', () => flushAttention(true), { passive: true });

  window['__sangoPushAttention'] = pushAttention;
  window['__sangoFlushAttention'] = flushAttention;
  window['__sangoAttentionQueueSize'] = (acctId = null) => {
    const k = acctId !== null && acctId !== undefined ? String(acctId) : currentAttentionAcctId();
    const q = getAcctQueue(k, false);
    return q ? q.length : 0;
  };
  window['__sangoAttentionCueWords'] = extractCueWords;
  window['__sangoEnHidden'] = isEnSubHidden;
  window['__sangoTokHoverMs'] = getTokHoverMs;
})();

