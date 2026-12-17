/* ============================================================================
   SANGO GRAMMAR BOOK — DIRECTION 1: CONTINUOUS SCROLLYTELLING CINEMA
   Non-Linear N5–N1 + Spoken Chapters · 60fps Scroll-Choreographed Cinema Stage
   Golden Oracle Scene Breakdowns · Monochrome SVG Constellation Map
   100% App-Wide Japanese Brain Shift+Hover Tokenization
   ============================================================================ */

let dgMode = 'words'; // 'words' | 'grammar'
let dgViewMode = 'notes'; // 'notes' (Textbook default) | 'cinema' (Watched-Episode Special)
let dgInited = false;
let dgLoading = false;
let dgLoadingMore = false;
let dgMapOpen = false;
let dgMapLoaded = false;
let dgLoadedAcctId = '';
let dgQuery = '';
let dgConstellation = '';
let dgChapter = ''; // '' (All) | 'N5' | 'N4' | 'N3' | 'N2' | 'N1' | 'Spoken'
let dgSearchTimer = 0;
let dgStreamSeq = 0;
let dgMapSeq = 0;
let dgFocusTimer = 0;
let dgScrollRaf = 0;
let dgReadingMarkTimer = 0;
let dgFocusedId = '';
let dgTotal = 0;
let dgFilteredTotal = 0;
let dgSettledCount = 0;
let dgPoints = [];
let dgSpine = [];
let dgConstellations = [];
let dgChapters = [];
let dgMapNodes = [];
let dgCinemaP = 0;
let dgCinemaTargetP = 0;
let dgCinemaRenderP = 0;
let dgCinemaLoopRaf = 0;
let dgCinemaLastTs = 0;
let dgCinemaAnim = null; // { from, to, t0, dur }
let dgCinemaLastScrollTop = 0;
let dgCinemaLastScrollDir = 1;
let dgCinemaSyncingScroll = false;
let dgCinemaCache = null;
let dgCinemaBeat = 1;
let dgCinemaAutoPlayedId = '';
let dgCinemaAutoPlay = false;
let dgCinemaAutoStepTimer = 0;
let dgCinemaAutoTimer = 0;
let dgModeSwapTimer = 0;
const DG_POPCORN_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11h16v7.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V11z"/><path d="M4 11L3.35 7.9a1.2 1.2 0 0 1 .93-1.42L18.1 3.7a1.2 1.2 0 0 1 1.42.93l.65 3.1L4 11z"/><line x1="7.9" y1="6.85" x2="10.1" y2="9.75"/><line x1="12.9" y1="5.8" x2="15.1" y2="8.7"/><polygon points="10.2 13.4 15.2 15.8 10.2 18.2" fill="currentColor" stroke="none"/></svg>`;
let dgCinemaReplayedId = '';
let dgCinemaAutoAdvancing = false;
let dgCinemaHandoffTimer = 0;
let dgCinemaSnapTimer = 0;
let dgCinemaSnapping = false;
let dgCinemaCamTarget = { dx: 0, dy: 165, frameW: 960, frameH: 540, measured: false };
let dgCinemaAudio = null;
let dgCinemaAudioKey = '';
let dgUserGestured = false;

const dgClipBlobCache = new Map();
const dgClipInflight = new Map();
const DG_CLIP_CACHE_MAX = 14;

const dgPointIndex = new Map();
const dgQueuedKeys = new Set();
const dgOpenScenes = new Set();
const dgDictExtraCache = new Map();
const dgDictExtraInFlight = new Set();

const DG_CANONICAL_CHAPTERS = [
  { id: 'N5', label: 'N5', sub: 'Core Foundations' },
  { id: 'N4', label: 'N4', sub: 'Everyday Connectors' },
  { id: 'N3', label: 'N3', sub: 'Natural Fluency' },
  { id: 'N2', label: 'N2', sub: 'Nuance & Written Flow' },
  { id: 'N1', label: 'N1', sub: 'Literary & High Register' },
  { id: 'Spoken', label: 'Spoken', sub: 'Anime & Casual Cadence' },
];

let dgCinemaTimeline = {
  b1End: 0.11,
  b2Start: 0.12,
  b2End: 0.22,
  b3Start: 0.23,
  b3End: 0.44,
  b4Start: 0.45,
  b4End: 0.58,
  zoomInEnd: 0.63,
  oStart: 0.62,
  oEnd: 0.82,
  zoomOutEnd: 0.87,
  b6Start: 0.86,
  b6End: 0.97,
  detents: [0.03, 0.17, 0.34, 0.52, 0.72, 0.91],
  targets: { 1: 0.03, 2: 0.17, 3: 0.34, 4: 0.52, 5: 0.72, 6: 0.91 },
};

function dgBuildCinemaTimeline(b3Count, b5Count) {
  const n3 = Math.max(1, Number(b3Count) || 1);
  const n5 = Math.max(1, Number(b5Count) || 1);
  // Generous calm pixel budgets across all 6 directed beats (including Beat 6 Post-Spotlight Replay!)
  const pxB1 = 700;
  const pxGap = 70;
  const pxB2 = 700;
  const pxB3 = n3 * 760;
  const pxB4 = 1050;
  const pxZoomIn = 400;
  const pxOracle = n5 * 760;
  const pxZoomOut = 420;
  const pxB6 = 1050;
  const pxTail = 220;

  const totalPx = pxB1 + pxGap + pxB2 + pxGap + pxB3 + pxGap + pxB4 + pxZoomIn + pxOracle + pxZoomOut + pxB6 + pxTail;
  const at = x => x / totalPx;
  let c = 0;
  const b1End = at(c += pxB1);
  c += pxGap;
  const b2Start = at(c);
  const b2End = at(c += pxB2);
  c += pxGap;
  const b3Start = at(c);
  const b3End = at(c += pxB3);
  c += pxGap;
  const b4Start = at(c);
  const b4End = at(c += pxB4);
  const zoomInEnd = at(c += pxZoomIn);
  const oStart = Math.max(b4End + at(pxZoomIn * 0.65), zoomInEnd - at(100));
  const oEnd = at(c += pxOracle);
  const zoomOutEnd = at(c += pxZoomOut);
  const b6Start = zoomOutEnd - at(60);
  const b6End = at(c += pxB6);

  const detents = [
    Math.min(0.03, b1End * 0.35),
    (b2Start + b2End) * 0.5,
  ];
  const b3Slice = (b3End - b3Start) / n3;
  for (let i = 0; i < n3; i++) {
    detents.push(b3Start + (i + 0.5) * b3Slice);
  }
  detents.push((b4Start + b4End) * 0.5);
  const oSlice = (oEnd - oStart) / n5;
  for (let i = 0; i < n5; i++) {
    detents.push(oStart + (i + 0.5) * oSlice);
  }
  const b6Mid = (zoomOutEnd + b6End) * 0.5;
  detents.push(b6Mid);

  dgCinemaTimeline = {
    totalPx,
    b1End,
    b2Start,
    b2End,
    b3Start,
    b3End,
    b4Start,
    b4End,
    zoomInEnd,
    oStart,
    oEnd,
    zoomOutEnd,
    b6Start,
    b6End,
    detents,
    targets: {
      1: detents[0],
      2: detents[1],
      3: detents[2],
      4: (b4Start + b4End) * 0.5,
      5: detents[detents.length - 1 - n5],
      6: b6Mid,
    },
  };
  return dgCinemaTimeline;
}

function dgScheduleCinemaDetentSnap() {
  clearTimeout(dgCinemaSnapTimer);
  if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema') return;
  if (dgCinemaAutoAdvancing || dgCinemaAnim) return;
  dgCinemaSnapTimer = setTimeout(() => {
    if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema' || dgCinemaAutoAdvancing || dgCinemaAnim) return;
    const stream = $('#dg-stream');
    const runway = $('#dg-stream-track .dg-cinema-runway');
    const vp = $('#dg-stream-track .dg-cinema-viewport');
    if (!stream || !runway || !vp) return;
    const prevBuf = dgCinemaPrevBuf();
    const scrollable = Math.max(1, runway.offsetHeight - vp.offsetHeight);
    const p = dgClamp01((stream.scrollTop - prevBuf) / scrollable);
    // Don't snap if user is right inside top/bottom chapter handoff edges
    if ((prevBuf > 0 && stream.scrollTop < prevBuf - 10) || p >= 0.965) return;

    const detents = dgCinemaTimeline.detents || [];
    if (!detents.length) return;

    // Direction-aware magnetic detent: if user scrolled down > 22% past a detent, glide FORWARD (never yank backwards!)
    let bestP = detents[0];
    const hiIdx = detents.findIndex(d => d >= p);
    if (hiIdx <= 0) {
      bestP = detents[0];
    } else if (hiIdx === -1) {
      bestP = detents[detents.length - 1];
    } else {
      const lo = detents[hiIdx - 1];
      const hi = detents[hiIdx];
      const frac = (p - lo) / Math.max(0.0001, hi - lo);
      if (dgCinemaLastScrollDir > 0) {
        bestP = frac >= 0.22 ? hi : lo;
      } else {
        bestP = frac <= 0.78 ? lo : hi;
      }
    }
    const targetTop = prevBuf + Math.round(bestP * scrollable);
    if (Math.abs(targetTop - stream.scrollTop) < 12) return;

    dgAnimateCinemaToP(bestP, 260);
  }, 320);
}

function dgCinemaBeatTarget(beatNum) {
  const b = Math.max(1, Math.min(6, Number(beatNum) || 1));
  return dgCinemaTimeline.targets[b] ?? 0;
}

function dgStepCinemaDetent(delta) {
  if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema') return;
  const detents = dgCinemaTimeline.detents || [];
  if (!detents.length) return;
  clearTimeout(dgCinemaSnapTimer);
  // Step from targetP so rapid clicks/taps (→ → →) advance cleanly without lagging!
  const p = dgCinemaAnim ? dgCinemaAnim.to : dgCinemaTargetP;
  let curIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < detents.length; i++) {
    const d = Math.abs(detents[i] - p);
    if (d < bestDist) { bestDist = d; curIdx = i; }
  }
  const nextIdx = curIdx + (delta >= 0 ? 1 : -1);
  if (nextIdx >= detents.length) {
    dgAdvanceInfiniteCinema();
    return;
  }
  if (nextIdx < 0) {
    dgRetreatInfiniteCinema();
    return;
  }
  dgAnimateCinemaToP(detents[nextIdx], 320);
}

function dgSyncAutoPlayBtn() {
  document.querySelectorAll('[data-dg-autoplay-toggle]').forEach(btn => {
    btn.classList.toggle('is-autoplay-on', !!dgCinemaAutoPlay);
    btn.setAttribute('aria-pressed', dgCinemaAutoPlay ? 'true' : 'false');
    btn.title = dgCinemaAutoPlay ? 'Pause Cinema auto-play (P)' : 'Auto-play Cinema lesson (P)';
    btn.innerHTML = dgCinemaAutoPlay
      ? `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><rect x="6.5" y="5.5" width="4" height="13" rx="1.2"/><rect x="13.5" y="5.5" width="4" height="13" rx="1.2"/></svg>`
      : `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="8 5.5 19 12 8 18.5 8 5.5"/></svg>`;
  });
}

function dgStopCinemaAutoPlay() {
  clearTimeout(dgCinemaAutoTimer);
  clearTimeout(dgCinemaAutoStepTimer);
  dgCinemaAutoTimer = 0;
  dgCinemaAutoStepTimer = 0;
  if (dgCinemaAutoPlay) {
    dgCinemaAutoPlay = false;
    dgSyncAutoPlayBtn();
  }
}

function dgCinemaAutoDelayMs() {
  const b = dgCinemaBeat || 1;
  if (b === 1) return 1800;
  if (b === 2) return 2250;
  if (b === 3) {
    const seg = document.querySelector('#dg-stream-track .dg-b3-subbeat.is-active, #dg-stream-track [data-dg-b3-seg].is-active');
    const words = seg ? String(seg.textContent || '').trim().split(/\s+/).filter(Boolean).length : 12;
    return Math.max(2600, Math.min(5800, Math.round(words * 240 + 1350)));
  }
  if (b === 4 || b === 6) {
    const vid = $('#dg-cinema-video');
    if (vid && Number.isFinite(vid.duration) && vid.duration > 0.5) {
      const rem = Math.max(0.6, vid.duration - (vid.currentTime || 0));
      return Math.min(12000, Math.round((rem + 0.75) * 1000));
    }
    return 4800;
  }
  if (b === 5) {
    const seg = document.querySelector('#dg-stream-track .dg-b5-subbeat.is-active, #dg-stream-track [data-dg-b5-seg].is-active');
    const words = seg ? String(seg.textContent || '').trim().split(/\s+/).filter(Boolean).length : 14;
    return Math.max(2800, Math.min(6200, Math.round(words * 245 + 1500)));
  }
  return 2600;
}

function dgScheduleCinemaAutoStep() {
  clearTimeout(dgCinemaAutoTimer);
  clearTimeout(dgCinemaAutoStepTimer);
  dgCinemaAutoTimer = 0;
  dgCinemaAutoStepTimer = 0;
  const booksEl = document.getElementById('v-books');
  if (!dgCinemaAutoPlay || dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema' || (booksEl && booksEl.hidden)) {
    if (booksEl && booksEl.hidden && dgCinemaAutoPlay) dgStopCinemaAutoPlay();
    return;
  }
  const delay = dgCinemaAutoDelayMs();
  dgCinemaAutoTimer = setTimeout(() => {
    dgCinemaAutoTimer = 0;
    const bEl = document.getElementById('v-books');
    if (!dgCinemaAutoPlay || dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema' || (bEl && bEl.hidden)) {
      if (bEl && bEl.hidden && dgCinemaAutoPlay) dgStopCinemaAutoPlay();
      return;
    }
    const detents = dgCinemaTimeline.detents || [];
    if (!detents.length) { dgStopCinemaAutoPlay(); return; }
    const p = dgCinemaAnim ? dgCinemaAnim.to : dgCinemaTargetP;
    let curIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < detents.length; i++) {
      const d = Math.abs(detents[i] - p);
      if (d < bestDist) { bestDist = d; curIdx = i; }
    }
    const nextIdx = curIdx + 1;
    if (nextIdx >= detents.length) {
      dgStopCinemaAutoPlay();
      return;
    }
    dgAnimateCinemaToP(detents[nextIdx], 560);
    dgCinemaAutoStepTimer = setTimeout(() => {
      dgCinemaAutoStepTimer = 0;
      if (dgCinemaAutoPlay) dgScheduleCinemaAutoStep();
    }, 620);
  }, delay);
}

function dgStartCinemaAutoPlay() {
  const booksEl = document.getElementById('v-books');
  if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema' || (booksEl && booksEl.hidden)) return;
  dgUserGestured = true;
  dgCinemaAutoPlay = true;
  dgSyncAutoPlayBtn();
  dgScheduleCinemaAutoStep();
}

function dgToggleCinemaAutoPlay() {
  if (dgCinemaAutoPlay) dgStopCinemaAutoPlay();
  else dgStartCinemaAutoPlay();
}

const DG_CONSTELLATION_ANCHORS = {
  foundations: { cx: 410, cy: 405, rx: 285, ry: 170, en: 'Foundations', jp: '基礎' },
  conditionals: { cx: 1100, cy: 405, rx: 280, ry: 165, en: 'Conditionals', jp: '条件' },
  contrast: { cx: 1790, cy: 405, rx: 285, ry: 170, en: 'Contrast', jp: '逆接' },
  spoken: { cx: 400, cy: 845, rx: 290, ry: 180, en: 'Spoken', jp: '口語' },
  causation: { cx: 1100, cy: 755, rx: 275, ry: 155, en: 'Causation', jp: '原因' },
  aspect_regret: { cx: 1790, cy: 860, rx: 295, ry: 180, en: 'Aspect & Regret', jp: '相・後悔' },
  nuance_formal: { cx: 1100, cy: 1105, rx: 375, ry: 150, en: 'Nuance & Formal', jp: '文語・表現' },
};

function dgClamp01(v) {
  return v <= 0 ? 0 : (v >= 1 ? 1 : v);
}

function dgRamp(p, a, b) {
  if (b <= a) return p >= b ? 1 : 0;
  return dgClamp01((p - a) / (b - a));
}

function dgEase(t) {
  const x = dgClamp01(t);
  return x * x * (3 - 2 * x);
}

function dgIsMobileFlow() {
  return window.matchMedia('(max-width: 900px), (orientation: portrait)').matches;
}

function dgShortMapLabel(pattern) {
  let s = String(pattern || '').trim();
  s = s.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.includes(' / ')) s = s.split(' / ')[0].trim();
  if (s.length > 11) s = `${s.slice(0, 10)}…`;
  return s || String(pattern || '');
}

function dgActiveAccountId() {
  const active = state && (state.active_account || (state.accounts || [])[0]);
  return String((active && active.id) || 'default');
}

function dgNormalizeChapter(raw, constellation = '') {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'N5' || s === 'N4' || s === 'N3' || s === 'N2' || s === 'N1') return s;
  if (s === 'SPOKEN' || String(constellation || '').toLowerCase() === 'spoken') return 'Spoken';
  return '';
}

function dgFindHighlightRange(jp, ex) {
  const text = String(jp || '');
  if (!text || !ex) return null;
  const hlText = String(ex.hl_text || '').trim();
  const s = typeof ex.hl_start === 'number' ? ex.hl_start : null;
  const e = typeof ex.hl_end === 'number' ? ex.hl_end : null;
  if (s !== null && e !== null && s >= 0 && e > s && e <= text.length) {
    if (!hlText || text.slice(s, e) === hlText) return [s, e];
  }
  if (hlText) {
    const idx = text.indexOf(hlText);
    if (idx >= 0) return [idx, idx + hlText.length];
  }
  return null;
}

function dgResolveAudioUrl(ex) {
  if (!ex) return '';
  if (typeof ex.audio_url === 'string' && ex.audio_url.trim()) return ex.audio_url.trim();
  const animeId = String(ex.anime_id || '');
  const epId = String(ex.ep_id || ex.episode_id || '');
  if (!animeId || !epId) return '';
  const startSec = Number(ex.start_sec ?? ex.start_secs ?? 0);
  const endSec = Number(ex.end_sec ?? ex.end_secs ?? (startSec + 3.5));
  return `/api/autopilot/audio?anime=${encodeURIComponent(animeId)}&ep=${encodeURIComponent(epId)}&start=${startSec.toFixed(2)}&end=${endSec.toFixed(2)}`;
}

function dgResolveFrameUrl(ex) {
  if (!ex) return '';
  if (typeof ex.frame_url === 'string' && ex.frame_url.trim()) return ex.frame_url.trim();
  const animeId = String(ex.anime_id || '');
  const epId = String(ex.ep_id || ex.episode_id || '');
  if (!animeId || !epId) return '';
  const startSec = Number(ex.start_sec ?? ex.start_secs ?? 0);
  const endSec = Number(ex.end_sec ?? ex.end_secs ?? (startSec + 3.5));
  const mid = Math.max(0, (startSec + endSec) * 0.5);
  return `/api/autopilot/frame?anime=${encodeURIComponent(animeId)}&ep=${encodeURIComponent(epId)}&t=${mid.toFixed(2)}`;
}

function dgResolveClipUrl(ex) {
  if (!ex) return '';
  const animeId = String(ex.anime_id || '');
  const epId = String(ex.ep_id || ex.episode_id || '');
  if (!animeId || !epId) return '';
  const startSec = Math.max(0, Number(ex.start_sec ?? ex.start_secs ?? 0));
  const rawEnd = Number(ex.end_sec ?? ex.end_secs ?? (startSec + 3.4));
  const clipStart = Math.max(0, startSec - 0.15);
  const clipEnd = Math.max(clipStart + 1.9, rawEnd + 0.35);
  return `/api/clip/${encodeURIComponent(animeId)}/${encodeURIComponent(epId)}?start=${clipStart.toFixed(2)}&end=${clipEnd.toFixed(2)}&hd=1`;
}

function dgPreloadCinemaClip(ex) {
  const url = dgResolveClipUrl(ex);
  if (!url) return Promise.resolve('');
  if (dgClipBlobCache.has(url)) {
    const cached = dgClipBlobCache.get(url);
    dgClipBlobCache.delete(url);
    dgClipBlobCache.set(url, cached);
    return Promise.resolve(cached);
  }
  if (dgClipInflight.has(url)) return dgClipInflight.get(url);
  const prom = fetch(url)
    .then(r => (r.ok ? r.blob() : null))
    .then(blob => {
      dgClipInflight.delete(url);
      if (!blob || blob.size < 1024) return '';
      const blobUrl = URL.createObjectURL(blob);
      dgClipBlobCache.set(url, blobUrl);
      while (dgClipBlobCache.size > DG_CLIP_CACHE_MAX) {
        const oldestKey = dgClipBlobCache.keys().next().value;
        const oldestVal = dgClipBlobCache.get(oldestKey);
        dgClipBlobCache.delete(oldestKey);
        if (oldestVal) {
          try { URL.revokeObjectURL(oldestVal); } catch {}
        }
      }
      return blobUrl;
    })
    .catch(() => {
      dgClipInflight.delete(url);
      return '';
    });
  dgClipInflight.set(url, prom);
  return prom;
}

function dgPauseCinemaVideo(freezeMid = false) {
  const vid = $('#dg-cinema-video');
  if (!vid) return;
  vid.dataset.wantPlay = '0';
  try {
    if (!vid.paused) vid.pause();
    if (freezeMid && vid.readyState >= 2 && Number.isFinite(vid.duration) && vid.duration > 0.6 && vid.currentTime < 0.08) {
      vid.currentTime = Math.min(vid.duration - 0.15, vid.duration * 0.42);
    }
  } catch {}
  dgSyncCinemaVideoHud(vid);
}

function dgSyncCinemaVideoHud(vid) {
  const wrap = vid ? vid.closest('.dg-cinema-frame-box') : $('#dg-stream-track .dg-cinema-frame-box');
  if (!wrap || !vid) return;
  const unmuteBtn = wrap.querySelector('[data-dg-vid-unmute]');
  const replayBtn = wrap.querySelector('[data-dg-vid-replay]');
  const isPlaying = !vid.paused && !vid.ended && vid.readyState >= 2;
  wrap.classList.toggle('is-playing', isPlaying);
  wrap.classList.toggle('is-ended', !!vid.ended);
  if (unmuteBtn) unmuteBtn.hidden = !(vid.muted && isPlaying);
  if (replayBtn) {
    replayBtn.setAttribute('aria-label', isPlaying ? 'Pause scene' : 'Replay scene');
    replayBtn.title = isPlaying ? 'Pause scene (Space)' : 'Replay scene (Space)';
    replayBtn.innerHTML = isPlaying
      ? '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="8 5 19 12 8 19 8 5"/></svg>';
  }
}

function dgPlayCinemaVideo(opts = {}) {
  const { restart = true, forceUnmute = false } = opts;
  const vid = $('#dg-cinema-video');
  if (!vid) return;
  if (!vid.src) {
    vid.dataset.wantPlay = '1';
    return;
  }
  vid.dataset.wantPlay = '0';
  try {
    if (restart || vid.ended) vid.currentTime = 0;
  } catch {}
  if (forceUnmute || dgUserGestured) vid.muted = false;
  const attempt = vid.play();
  if (attempt && typeof attempt.then === 'function') {
    attempt.then(() => {
      dgSyncCinemaVideoHud(vid);
    }).catch(() => {
      // Browser blocked unmuted autoplay: still play smoothly muted so the scene moves!
      vid.muted = true;
      const mutedAttempt = vid.play();
      if (mutedAttempt && typeof mutedAttempt.then === 'function') {
        mutedAttempt.then(() => dgSyncCinemaVideoHud(vid)).catch(() => dgSyncCinemaVideoHud(vid));
      } else {
        dgSyncCinemaVideoHud(vid);
      }
    });
  } else {
    dgSyncCinemaVideoHud(vid);
  }
}

function dgAttachCinemaVideo(pt) {
  const vid = $('#dg-cinema-video');
  if (!vid || !pt) return;
  const ex0 = Array.isArray(pt.examples) && pt.examples[0] ? pt.examples[0] : null;
  const clipUrl = dgResolveClipUrl(ex0);
  if (!clipUrl) return;
  const myId = String(pt.id || '');

  vid.addEventListener('play', () => dgSyncCinemaVideoHud(vid));
  vid.addEventListener('pause', () => dgSyncCinemaVideoHud(vid));
  vid.addEventListener('ended', () => dgSyncCinemaVideoHud(vid));
  vid.addEventListener('volumechange', () => dgSyncCinemaVideoHud(vid));
  vid.addEventListener('loadeddata', () => {
    vid.classList.add('is-ready');
    if (dgCinemaBeat === 5 && vid.currentTime < 0.08 && Number.isFinite(vid.duration) && vid.duration > 0.6) {
      try { vid.currentTime = vid.duration * 0.42; } catch {}
    }
    if (vid.dataset.wantPlay === '1' && dgCinemaBeat === 4 && dgFocusedId === myId) {
      dgPlayCinemaVideo({ restart: true });
    }
  });

  dgPreloadCinemaClip(ex0).then(blobUrl => {
    if (!blobUrl || dgFocusedId !== myId) return;
    const liveVid = $('#dg-cinema-video');
    if (!liveVid || liveVid.getAttribute('data-dg-vid-pt') !== myId) return;
    if (liveVid.src !== blobUrl) {
      liveVid.src = blobUrl;
      liveVid.load();
    }
    // Quietly preload the next grammar point's clip so infinite scroll feels instantaneous
    const idx = dgPoints.findIndex(p => p.id === myId);
    const nextPt = idx >= 0 ? dgPoints[idx + 1] : null;
    if (nextPt && Array.isArray(nextPt.examples) && nextPt.examples[0]) {
      dgPreloadCinemaClip(nextPt.examples[0]);
    }
  });
}

function renderGrammarTokensHtml(tokens, opts = {}) {
  const {
    sentence = '',
    hlRange = null,
    animeId = '',
    title = '',
    hideKnownFuri = true,
  } = opts;
  const list = Array.isArray(tokens) ? tokens : [];
  const fullSent = sentence || list.map(t => t.surface || '').join('');
  if (!list.length) {
    const clean = fullSent.trim();
    if (!clean) return '';
    return `<span class="tok sango-tok jp-tok st-unknown" data-word="${esc(clean)}" data-surf="${esc(clean)}" data-pos="" data-subpos="" data-read="" data-off="0" data-autoign="0" data-sent="${esc(fullSent)}">${esc(fullSent)}</span>`;
  }

  let charOff = 0;
  let inHlGroup = false;
  let out = '';
  for (const tk of list) {
    const surf = String(tk.surface || '');
    const tokStart = charOff;
    charOff += surf.length;
    const tokEnd = charOff;

    const lem = String(tk.lemma || surf);
    const read = String(tk.reading || '');
    const pos = String(tk.pos || '');
    const subPos = String(tk.sub_pos || '');
    const isAnnot = !!tk.annotation;
    const hasJp = /[\u3040-\u30FF\u4E00-\u9FFF々]/.test(surf);
    const isPunct = pos === '記号' || !hasJp;
    const isIgn = !!tk.ignore || isAnnot || isPunct;
    const inHl = !!(hlRange && tokEnd > hlRange[0] && tokStart < hlRange[1]);
    const hlCls = inHl ? ' dg-hl' : '';

    if (inHl && !inHlGroup) {
      out += '<span class="dg-span-wrap dg-span-curve dg-hl-group" data-dg-hl="1">';
      inHlGroup = true;
    } else if (!inHl && inHlGroup) {
      out += '</span>';
      inHlGroup = false;
    }

    const rawStatus = tk.status === 'ignored' ? 'ignore' : String(tk.status || '');
    const st = typeof dsResolveStatus === 'function' ? dsResolveStatus(lem, rawStatus) : (rawStatus || 'unknown');
    const hasKanji = /[\u4E00-\u9FFF々]/.test(surf);
    const showFuri = hasKanji && read && read !== surf && !isAnnot && (!hideKnownFuri || st !== 'known');
    const inner = showFuri ? `<ruby>${esc(surf)}<rt>${esc(read)}</rt></ruby>` : esc(surf);

    if (isPunct || isAnnot) {
      out += `<span class="sango-tok ign${hlCls}">${inner}</span>`;
      continue;
    }
    const ctxAttrs = ` data-word="${esc(lem)}" data-surf="${esc(surf)}" data-pos="${esc(pos)}" data-subpos="${esc(subPos)}" data-read="${esc(read)}" data-off="${tokStart}" data-autoign="${tk.ignore ? '1' : '0'}" data-sent="${esc(fullSent)}"${animeId ? ` data-anime="${esc(animeId)}"` : ''}${title ? ` data-title="${esc(title)}"` : ''}`;
    if (isIgn) {
      out += `<span class="tok sango-tok jp-tok ign${hlCls}"${ctxAttrs}>${inner}</span>`;
    } else {
      out += `<span class="tok sango-tok jp-tok st-${esc(st)}${hlCls}"${ctxAttrs}>${inner}</span>`;
    }
  }
  if (inHlGroup) out += '</span>';
  return out;
}

function dgStopCinemaAudio() {
  dgStopCinemaAutoPlay();
  dgPauseCinemaVideo(false);
  if (dgCinemaAudio) {
    try {
      dgCinemaAudio.pause();
      dgCinemaAudio.currentTime = 0;
    } catch {}
  }
  dgCinemaAudioKey = '';
  dgSyncAudioButtons();
}

function dgSyncAudioButtons() {
  const stage = $('#dict-grammar-stage');
  if (!stage) return;
  stage.querySelectorAll('[data-dg-scene-audio]').forEach(btn => {
    const k = btn.getAttribute('data-dg-scene-audio') || '';
    const playing = !!k && k === dgCinemaAudioKey;
    btn.classList.toggle('is-playing', playing);
    btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
    btn.innerHTML = playing
      ? `<span class="dg-wave" aria-hidden="true"><i></i><i></i><i></i></span><span>Playing</span>`
      : `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="8 5 19 12 8 19 8 5"/></svg><span>Play Scene</span>`;
  });
}

function dgPlaySceneAudio(ptId, idx, opts = {}) {
  const { autoplay = false, fallbackBtn = null } = opts;
  const pt = dgPointIndex.get(String(ptId || ''));
  const ex = pt && Array.isArray(pt.examples) ? pt.examples[idx] : null;
  if (!ex) return;
  const url = dgResolveAudioUrl(ex);
  if (!url) return;
  const key = dgExampleKey(pt.id, idx);

  if (!autoplay && dgCinemaAudioKey === key && dgCinemaAudio && !dgCinemaAudio.paused) {
    dgStopCinemaAudio();
    return;
  }

  if (!dgCinemaAudio) {
    dgCinemaAudio = new Audio();
    dgCinemaAudio.preload = 'auto';
    dgCinemaAudio.addEventListener('ended', () => {
      dgCinemaAudioKey = '';
      dgSyncAudioButtons();
    });
    dgCinemaAudio.addEventListener('pause', () => {
      if (dgCinemaAudio && dgCinemaAudio.ended) return;
      if (dgCinemaAudioKey) {
        dgCinemaAudioKey = '';
        dgSyncAudioButtons();
      }
    });
  }

  try {
    dgCinemaAudio.pause();
    dgCinemaAudio.src = url;
    dgCinemaAudio.currentTime = 0;
  } catch {}

  dgCinemaAudioKey = key;
  dgSyncAudioButtons();

  const p = dgCinemaAudio.play();
  if (p && typeof p.then === 'function') {
    p.then(() => {
      dgSyncAudioButtons();
    }).catch(() => {
      dgCinemaAudioKey = '';
      dgSyncAudioButtons();
      // Gracefully ignore autoplay policy blocks; only fall back on explicit click
      if (!autoplay && fallbackBtn && typeof openClipPop === 'function' && ex.anime_id && (ex.ep_id || ex.episode_id)) {
        openClipPop({
          anime_id: ex.anime_id,
          episode_id: ex.ep_id || ex.episode_id,
          anime_title: ex.show_title || ex.anime_title || 'Anime',
          start_secs: Number(ex.start_sec ?? ex.start_secs ?? 0),
          end_secs: Number(ex.end_sec ?? ex.end_secs ?? (Number(ex.start_sec ?? 0) + 3.5)),
          sentence: ex.jp || '',
        }, fallbackBtn);
      }
    });
  }
}

function dgSyncSettledDisplay() {
  const countEl = $('#dg-settled-count');
  if (countEl) countEl.textContent = `${dgSettledCount} settled`;
}

function dgDerivedChapters() {
  if (Array.isArray(dgChapters) && dgChapters.length) {
    return dgChapters;
  }
  const counts = new Map(DG_CANONICAL_CHAPTERS.map(c => [c.id, { id: c.id, label: c.label, total: 0, settled: 0 }]));
  for (const item of dgSpine) {
    const cid = dgNormalizeChapter(item.jlpt, item.constellation) || 'N3';
    const slot = counts.get(cid);
    if (!slot) continue;
    slot.total++;
    if (item.state === 'settled') slot.settled++;
  }
  return DG_CANONICAL_CHAPTERS.map(c => counts.get(c.id));
}

function dgRenderChaptersHtml() {
  const chapters = dgDerivedChapters();
  const totalAll = Math.max(dgTotal || 0, chapters.reduce((acc, c) => acc + Number(c.total || 0), 0));
  const settledAll = dgSettledCount || 0;

  const activeCh = dgChapter
    ? chapters.find(c => String(c.id || '').toLowerCase() === dgChapter.toLowerCase())
    : null;
  const meterLabel = activeCh ? String(activeCh.label || activeCh.id) : 'All Chapters';
  const meterSettled = activeCh ? Number(activeCh.settled || 0) : settledAll;
  const meterTotal = activeCh ? Number(activeCh.total || 0) : totalAll;
  const meterPct = meterTotal > 0 ? Math.min(100, Math.round((meterSettled / meterTotal) * 100)) : 0;

  const tabsHtml = [
    `<button type="button" class="dg-ch-tab${!dgChapter ? ' on' : ''}" data-dg-chapter="" role="tab" aria-selected="${!dgChapter ? 'true' : 'false'}" title="All · ${settledAll} of ${totalAll} settled">All</button>`,
    ...chapters.map(ch => {
      const id = String(ch.id || '');
      const lbl = String(ch.label || id);
      const total = Number(ch.total || 0);
      const settled = Number(ch.settled || 0);
      const on = dgChapter.toLowerCase() === id.toLowerCase();
      return `<button type="button" class="dg-ch-tab${on ? ' on' : ''}" data-dg-chapter="${esc(id)}" role="tab" aria-selected="${on ? 'true' : 'false'}" title="${esc(lbl)} · ${settled} of ${total} settled">${esc(lbl)} <span class="dg-ch-tab-cnt">${settled}/${total}</span></button>`;
    }),
  ].join('');

  return `
    <div class="dg-textbook-chapters" role="tablist" aria-label="Grammar chapters">
      <div class="dg-ch-strip">${tabsHtml}</div>
      <div class="dg-ch-meter">
        <div class="dg-ch-meter-row">
          <span class="dg-ch-meter-lbl">${esc(meterLabel)}</span>
          <span class="dg-ch-meter-stat">${meterSettled} / ${meterTotal} settled</span>
        </div>
        <div class="dg-ch-meter-track" aria-hidden="true"><span class="dg-ch-meter-fill" style="width:${meterPct}%"></span></div>
      </div>
    </div>`;
}

function dgRenderJlptRail() {
  const rail = $('#dg-jlpt-rail');
  if (!rail) return;
  const chapters = dgDerivedChapters();
  const tiers = ['N5', 'N4', 'N3', 'N2', 'N1'];
  rail.innerHTML = tiers.map(tid => {
    const ch = chapters.find(c => String(c.id || '').toUpperCase() === tid) || { id: tid, settled: 0, total: 0 };
    const total = Number(ch.total || 0);
    const settled = Number(ch.settled || 0);
    const pct = total > 0 ? Math.min(100, Math.round((settled / total) * 100)) : 0;
    const active = dgChapter.toUpperCase() === tid;
    return `
      <button type="button" class="dg-jlpt-tier${active ? ' on' : ''}" data-dg-jlpt-tier="${tid}" title="${tid} · ${settled} / ${total} settled (${pct}%)" aria-label="${tid} ${pct}% settled">
        <span class="dg-jlpt-lbl">${tid}</span>
        <span class="dg-jlpt-bar" aria-hidden="true"><span class="dg-jlpt-fill" style="--dg-pct:${pct}%;width:${pct}%"></span></span>
      </button>`;
  }).join('');
}

function dgRenderChapters() {
  // Chapters & Progress live inside Textbook mode, the Chapters view, and the right-edge N5-N1 tiered rail
  const tbHost = $('#dg-textbook-chapters-host');
  if (tbHost) tbHost.innerHTML = dgRenderChaptersHtml();
  dgRenderJlptRail();
  if (dgMapOpen) dgRenderMapIndex();
}

function dgOrderedSpineItems() {
  const source = dgSpine.length
    ? dgSpine
    : dgPoints.map(p => ({
        id: p.id,
        pattern: p.pattern,
        state: p.state,
        continuum_prob: p.continuum_prob,
        priority: !!p.priority,
        ignored: !!p.ignored,
        constellation: p.constellation,
        jlpt: p.jlpt,
      }));
  // Learned (settled) ABOVE active frontier so scrolling UP reveals learned grammar;
  // "Up next" sorted by closeness to Known (priority ★ first, then descending continuum prob, then curriculum order);
  // Ignored (—) sits calmly at the bottom.
  const learned = [];
  const upcoming = [];
  const ignored = [];
  source.forEach((item, origIdx) => {
    const p = dgResolveProb(item);
    const settled = item.state === 'settled' || p >= DG_SETTLED_MIN;
    const wrapped = { item, p, origIdx };
    if (item.ignored) ignored.push(wrapped);
    else if (settled) learned.push(wrapped);
    else upcoming.push(wrapped);
  });
  upcoming.sort((a, b) => {
    const priDiff = (b.item.priority ? 1 : 0) - (a.item.priority ? 1 : 0);
    if (priDiff !== 0) return priDiff;
    const probDiff = b.p - a.p;
    if (Math.abs(probDiff) >= 0.005) return probDiff;
    return a.origIdx - b.origIdx;
  });
  return [
    ...learned.map(w => w.item),
    ...upcoming.map(w => w.item),
    ...ignored.map(w => w.item),
  ];
}

function dgGetWatchedCinemaExample(pt) {
  if (!pt || !Array.isArray(pt.examples)) return null;
  for (const ex of pt.examples) {
    if (ex && ex.seen_by_user && ex.anime_id && ex.ep_id && (dgResolveFrameUrl(ex) || dgResolveClipUrl(ex))) {
      return ex;
    }
  }
  return null;
}

function dgPointHasWatchedCinema(pt) {
  return !!dgGetWatchedCinemaExample(pt);
}

function dgSyncViewSegButtons() {
  const chBtn = $('#dg-map-toggle');
  const cBtn = $('#dg-view-cinema');
  const tBtn = $('#dg-view-textbook');
  const isCh = !!dgMapOpen;
  const isCin = !isCh && dgViewMode === 'cinema';
  const isTb = !isCh && dgViewMode === 'notes';
  const focusedPt = dgPointIndex.get(dgFocusedId) || dgPoints[0] || null;
  const hasWatchedCinema = dgPointHasWatchedCinema(focusedPt);
  if (chBtn) {
    chBtn.classList.toggle('on', isCh);
    chBtn.setAttribute('aria-selected', isCh ? 'true' : 'false');
    chBtn.setAttribute('aria-pressed', isCh ? 'true' : 'false');
  }
  if (cBtn) {
    cBtn.classList.toggle('on', isCin);
    cBtn.classList.toggle('has-watched-cinema', hasWatchedCinema);
    cBtn.setAttribute('aria-selected', isCin ? 'true' : 'false');
    cBtn.title = hasWatchedCinema
      ? 'Cinema unlocked from an episode you watched'
      : 'Cinema (unlocks when you watch an episode with this grammar)';
  }
  if (tBtn) {
    tBtn.classList.toggle('on', isTb);
    tBtn.setAttribute('aria-selected', isTb ? 'true' : 'false');
  }
}

let dgSpineDidInitialCenter = false;

function dgRenderSpine() {
  const listEl = $('#dg-spine-list');
  if (!listEl) return;
  const prevScrollTop = listEl.scrollTop;
  dgSyncSettledDisplay();
  dgSyncViewSegButtons();
  dgRenderChapters();

  const ordered = dgOrderedSpineItems();
  if (!ordered.length) {
    listEl.innerHTML = '';
    return;
  }

  let upDividerInserted = false;
  let ignDividerInserted = false;
  const hasLearned = ordered.some(x => !x.ignored && (x.state === 'settled' || dgResolveProb(x) >= DG_SETTLED_MIN));
  const hasUpcoming = ordered.some(x => !x.ignored && !(x.state === 'settled' || dgResolveProb(x) >= DG_SETTLED_MIN));

  const dmSvg = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>`;

  listEl.innerHTML = ordered.map(item => {
    const id = String(item.id || '');
    const p = dgResolveProb(item);
    const band = dgBandForProb(p);
    const isFocus = id === dgFocusedId;
    const isIgnored = !!item.ignored;
    const isSettled = !isIgnored && (item.state === 'settled' || p >= DG_SETTLED_MIN);
    const isLearning = !isIgnored && !isSettled && (item.state === 'reading' || p >= DG_LEARNING_MIN);
    const isQueued = dgQueuedKeys.has(`pt:${id}`);
    let divider = '';
    if (!isIgnored && !isSettled && !upDividerInserted && hasLearned) {
      upDividerInserted = true;
      divider = `<div class="dg-spine-divider" aria-hidden="true"><span>Up next</span></div>`;
    } else if (isIgnored && !ignDividerInserted && (hasLearned || hasUpcoming)) {
      ignDividerInserted = true;
      divider = `<div class="dg-spine-divider is-ign" aria-hidden="true"><span>Ignored</span></div>`;
    }
    const chkIcon = isIgnored
      ? '<span aria-hidden="true" style="font-size:11px;line-height:1">—</span>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
    const hasCinema = dgPointHasWatchedCinema(dgPointIndex.get(id));
    const cinemaOutHtml = hasCinema
      ? `<button type="button" class="dg-spine-cinema-out" data-dg-launch-cinema="${esc(id)}" title="Cinema unlocked from an episode you watched — click to watch" aria-label="Launch unlocked Cinema scene">${DG_POPCORN_SVG}</button>`
      : `<span class="dg-spine-cinema-spacer" aria-hidden="true"></span>`;
    return `${divider}
      <div class="dg-spine-entry">
        <div class="dg-spine-row band-${band}${isFocus ? ' is-focus' : ''}${isSettled ? ' is-settled' : ''}${isLearning ? ' is-learning' : ''}${isIgnored ? ' is-ignored' : ''}" data-dg-spine-row="${esc(id)}" data-dg-id="${esc(id)}" data-cont-prob="${p.toFixed(2)}" role="listitem" title="${esc(item.pattern || '')} · ${p.toFixed(2)} (drag horizontally to adjust)">
          <span class="dg-row-fill" style="transform:scaleX(${p.toFixed(3)})" aria-hidden="true"></span>
          <button type="button" class="dg-spine-chk${isSettled ? ' is-settled' : ''}${isLearning ? ' is-learning' : ''}${isIgnored ? ' is-ignored' : ''}" data-dg-spine-check="${esc(id)}" aria-pressed="${isSettled ? 'true' : 'false'}" title="${isSettled ? 'Settled (click to mark unknown)' : 'Mark settled'}">
            ${chkIcon}
          </button>
          <button type="button" class="dg-spine-item${isFocus ? ' is-focus' : ''}${isSettled ? ' is-settled' : ''}${isIgnored ? ' is-ignored' : ''}" data-dg-spine-id="${esc(id)}" title="${esc(item.pattern || '')}">
            <span class="dg-spine-lbl">${esc(item.pattern || '')}</span>
          </button>
          <div class="dg-spine-tail">
            <span class="dg-row-prob" aria-hidden="true">${p.toFixed(2)}</span>
            <div class="dg-spine-acts">
              <button type="button" class="cs-ic-btn" data-dg-share-dm="${esc(id)}" title="Send grammar in DMs" aria-label="Send grammar in DMs">${dmSvg}</button>
              <button type="button" class="cs-ic-btn${isQueued ? ' is-queued' : ''}" data-dg-make-card="${esc(id)}" title="${isQueued ? 'Queued in Card Creator' : 'Create Anki Card'}" aria-label="Create Anki Card">${isQueued ? '✓' : '+'}</button>
            </div>
          </div>
        </div>
        ${cinemaOutHtml}
      </div>`;
  }).join('');

  if (!dgSpineDidInitialCenter) {
    dgSpineDidInitialCenter = true;
    requestAnimationFrame(() => dgSyncSpineActive(true));
  } else {
    listEl.scrollTop = prevScrollTop;
  }
}

function dgSyncSpineActive(center = false, preserveScroll = false) {
  const listEl = $('#dg-spine-list');
  if (!listEl) return;
  let activeRow = null;
  listEl.querySelectorAll('.dg-spine-row').forEach(row => {
    const on = row.dataset.dgSpineRow === dgFocusedId;
    row.classList.toggle('is-focus', on);
    const btn = row.querySelector('.dg-spine-item');
    if (btn) btn.classList.toggle('is-focus', on);
    if (on) activeRow = row;
  });
  if (activeRow && !dgMapOpen && !preserveScroll) {
    // Scroll ONLY #dg-spine-list directly (NEVER scrollIntoView, which leaks scroll to outer stage/document and clips top chrome!)
    const rowTop = activeRow.offsetTop;
    const rowBot = rowTop + activeRow.offsetHeight;
    const viewTop = listEl.scrollTop;
    const viewBot = viewTop + listEl.clientHeight;
    if (center) {
      listEl.scrollTop = Math.max(0, Math.round(rowTop - listEl.clientHeight * 0.44));
    } else if (rowTop < viewTop + 12) {
      listEl.scrollTop = Math.max(0, rowTop - 16);
    } else if (rowBot > viewBot - 12) {
      listEl.scrollTop = Math.max(0, rowBot - listEl.clientHeight + 16);
    }
  }
}

// Canonical Golden Oracle Rich Formatter (SANGO_ORACLE_FORMAT_V1 — see docs/GOLDEN_ORACLE_FORMAT.md)
// Safely transforms [[target]], 「日本語」, **bold**, *italic*, -> / →, vs, ||, and bare inline Japanese
// into consistent, expressive Sango typography across Cinema and Textbook modes.
function dgFormatProseHtml(text, opts = {}) {
  const joinBeats = opts && opts.joinBeats !== false;
  let s = esc(String(text || ''));
  if (!s) return '';

  // Placeholder stash protects already-rendered HTML spans from downstream regexes
  const stash = [];
  const put = (html) => {
    const idx = stash.length;
    stash.push(html);
    return `\uE000${idx}\uE001`;
  };

  // 1. Optional explicit Cinema beat pause separator (||)
  s = s.replace(/\s*\|\|\s*/g, joinBeats ? put('<span class="dg-fmt-beat-sep" aria-hidden="true"></span> ') : ' ');

  // 2. [[target]] spotlight callouts (e.g. [[でさえ]], [[〜ばいいのに]])
  s = s.replace(/\[\[([^\]\n]+)\]\]/g, (_, inner) => put(`<span class="dg-fmt-target">${inner.trim()}</span>`));

  // 3. 「日本語」 quoted scene/grammar chunks (works automatically on ALL existing Oracle lessons too!)
  s = s.replace(/「([^」\n]+)」/g, (_, inner) => put(`<span class="dg-fmt-jp-q"><span class="dg-fmt-br">「</span>${inner}<span class="dg-fmt-br">」</span></span>`));

  // 4. **strong** core emotional/conceptual emphasis
  s = s.replace(/\*\*([^*\n]+)\*\*/g, (_, inner) => put(`<strong class="dg-fmt-em">${inner}</strong>`));

  // 5. *italic* spoken inflection / nuance stress
  s = s.replace(/\*([^*\n]+)\*/g, (_, inner) => put(`<em class="dg-fmt-ital">${inner}</em>`));

  // 6. Directional nuance arrows (-> or →) and contrast markers (vs / vs.)
  s = s.replace(/\s*(?:-&gt;|→)\s*/g, () => put('<span class="dg-fmt-arrow">→</span>'));
  s = s.replace(/\s+\bvs\.?\b\s+/gi, () => ` ${put('<span class="dg-fmt-vs">vs</span>')} `);

  // 7. Upgrade short inline straight single quotes (e.g. 'aha!', 'to be') to crisp typographic curly quotes
  s = s.replace(/(^|[\s(])&#39;([^&#\n]{1,36}?)&#39;(?=[\s.,!?;:)\]]|$)/g, '$1“$2”');

  // 8. Auto-enrich bare inline Japanese phrases (kanji/kana/〜) inside English prose
  s = s.replace(/([〜～]?[\u3040-\u30FF\u4E00-\u9FFF々][\u3040-\u30FF\u4E00-\u9FFF々ー〜～・]*)/g, (m) => put(`<span class="dg-fmt-jp">${m}</span>`));

  // Restore all stashed HTML spans cleanly (including nested tokens like **[[target]]** or **「日本語」**)
  for (let pass = 0; pass < 4 && /\uE000\d+\uE001/.test(s); pass++) {
    s = s.replace(/\uE000(\d+)\uE001/g, (_, i) => stash[Number(i)] || '');
  }
  return s;
}

function dgExampleKey(ptId, idx) {
  return `${ptId}::${idx}`;
}

const DG_LEARNING_MIN = 0.30;
const DG_SETTLED_MIN = 0.82;

function dgBandForProb(prob) {
  const p = Number(prob);
  if (!Number.isFinite(p) || p < DG_LEARNING_MIN) return 'unknown';
  if (p < DG_SETTLED_MIN) return 'learning';
  return 'known';
}

function dgStateForProb(prob) {
  const p = Number(prob);
  if (!Number.isFinite(p) || p < DG_LEARNING_MIN) return 'unseen';
  if (p < DG_SETTLED_MIN) return 'reading';
  return 'settled';
}

function dgProbForState(st) {
  if (st === 'settled') return 1.00;
  if (st === 'reading') return 0.52;
  return 0.08;
}

function dgResolveProb(pt) {
  if (!pt) return 0.12;
  if (typeof pt.continuum_prob === 'number' && Number.isFinite(pt.continuum_prob)) {
    return Math.max(0, Math.min(1, Math.round(pt.continuum_prob * 100) / 100));
  }
  return dgProbForState(pt.state);
}

function dgApplyMagneticDetent(rawRatio) {
  const r = Math.max(0, Math.min(1, Number(rawRatio) || 0));
  if (r <= 0.012) return 0;
  if (r >= 0.988) return 1;
  if (Math.abs(r - DG_LEARNING_MIN) <= 0.015) {
    return DG_LEARNING_MIN + (r - DG_LEARNING_MIN) * 0.55;
  }
  if (Math.abs(r - DG_SETTLED_MIN) <= 0.015) {
    return DG_SETTLED_MIN + (r - DG_SETTLED_MIN) * 0.55;
  }
  return r;
}

function dgSyncSpineRowLive(gid, prob, explicitState = '') {
  const id = String(gid || '');
  if (!id) return;
  const raw = Math.max(0, Math.min(1, Number(prob) || 0));
  const p = Math.round(raw * 100) / 100;
  const band = dgBandForProb(p);
  const st = explicitState || dgStateForProb(p);
  const settledNow = st === 'settled' || p >= DG_SETTLED_MIN;
  const learningNow = !settledNow && (st === 'reading' || p >= DG_LEARNING_MIN);
  const spineRow = document.querySelector(`#dg-spine-list .dg-spine-row[data-dg-spine-row="${CSS.escape(id)}"]`);
  if (!spineRow) return;
  spineRow.dataset.contProb = p.toFixed(2);
  if (!spineRow.classList.contains(`band-${band}`)) {
    spineRow.classList.remove('band-unknown', 'band-learning', 'band-known');
    spineRow.classList.add(`band-${band}`);
  }
  spineRow.classList.toggle('is-settled', settledNow);
  spineRow.classList.toggle('is-learning', learningNow);
  const fill = spineRow._gFillEl || (spineRow._gFillEl = spineRow.querySelector('.dg-row-fill'));
  if (fill) fill.style.transform = `scaleX(${raw.toFixed(4)})`;
  const probEl = spineRow._gProbEl || (spineRow._gProbEl = spineRow.querySelector('.dg-row-prob'));
  if (probEl) {
    const txt = p.toFixed(2);
    if (probEl.textContent !== txt) probEl.textContent = txt;
  }
  const chk = spineRow._gChkEl || (spineRow._gChkEl = spineRow.querySelector('.dg-spine-chk'));
  if (chk) {
    chk.classList.toggle('is-settled', settledNow);
    chk.classList.toggle('is-learning', learningNow);
    chk.setAttribute('aria-pressed', settledNow ? 'true' : 'false');
    chk.title = settledNow ? 'Settled (click to mark unknown)' : 'Mark settled';
  }
  const itemBtn = spineRow._gItemEl || (spineRow._gItemEl = spineRow.querySelector('.dg-spine-item'));
  if (itemBtn) itemBtn.classList.toggle('is-settled', settledNow);
}

function dgUpdateContinuumBarLive(bar, prob, detentPulse = false) {
  if (!bar) return;
  const raw = Math.max(0, Math.min(1, Number(prob) || 0));
  const p = Math.round(raw * 100) / 100;
  const pctStr = (raw * 100).toFixed(2);
  const band = dgBandForProb(p);
  const st = dgStateForProb(p);
  bar.dataset.contProb = p.toFixed(2);
  if (!bar.classList.contains(`band-${band}`)) {
    bar.classList.remove('band-unknown', 'band-learning', 'band-known');
    bar.classList.add(`band-${band}`);
  }
  bar.classList.toggle('is-full', raw >= 0.99);
  const valEl = bar._gValEl || (bar._gValEl = bar.querySelector('.dg-cont-val'));
  if (valEl) {
    const txt = p.toFixed(2);
    if (valEl.textContent !== txt) valEl.textContent = txt;
  }
  const fillEl = bar._gFillEl || (bar._gFillEl = bar.querySelector('.dict-cont-fill'));
  if (fillEl) fillEl.style.width = `${pctStr}%`;
  const thumbEl = bar._gThumbEl || (bar._gThumbEl = bar.querySelector('.dict-cont-thumb'));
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
  const trackEl = bar._gTrackEl || (bar._gTrackEl = bar.querySelector('.dg-cont-track'));
  if (trackEl) trackEl.setAttribute('aria-valuenow', p.toFixed(2));
  const segBtns = bar._gSegBtns || (bar._gSegBtns = Array.from(bar.querySelectorAll('[data-dg-cont-st]')));
  for (const btn of segBtns) {
    const on = btn.getAttribute('data-dg-cont-st') === st;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

function dgBuildContinuumBarHtml(pt, extraCls = '') {
  const id = String((pt && pt.id) || '');
  const p = dgResolveProb(pt);
  const pct = Math.round(p * 100);
  const band = dgBandForProb(p);
  const st = dgStateForProb(p);
  const cls = extraCls ? ` ${extraCls}` : '';
  const edgeCls = (p <= 0.02 || p >= 0.95) ? ' at-edge' : '';
  return `
    <div class="dg-cont-bar dict-cont-bar is-fused band-${band}${p >= 0.99 ? ' is-full' : ''}${cls}" data-dg-cont-id="${esc(id)}" data-cont-prob="${p.toFixed(2)}">
      <div class="dg-cont-track dict-cont-track" role="slider" tabindex="0" aria-label="Grammar acquisition continuum" aria-valuemin="0" aria-valuemax="1" aria-valuenow="${p.toFixed(2)}" title="Click status or drag 0.00–1.00">
        <div class="dict-cont-fill" style="width:${pct}%"></div>
        <span class="dict-cont-tick t30" aria-hidden="true"></span>
        <span class="dict-cont-tick t82" aria-hidden="true"></span>
        <span class="dict-cont-thumb${edgeCls}" style="left:${pct}%" aria-hidden="true"></span>
        <div class="dg-cont-segs dict-cont-segs">
          <button type="button" class="${st === 'unseen' ? 'on' : ''}" data-dg-cont-st="unseen" aria-pressed="${st === 'unseen' ? 'true' : 'false'}" title="Unknown (nudges core anchor word down)" aria-label="Unknown">?</button>
          <button type="button" class="${st === 'reading' ? 'on' : ''}" data-dg-cont-st="reading" aria-pressed="${st === 'reading' ? 'true' : 'false'}" title="Learning (active on today's curve)" aria-label="Learning">め</button>
          <button type="button" class="${st === 'settled' ? 'on' : ''}" data-dg-cont-st="settled" aria-pressed="${st === 'settled' ? 'true' : 'false'}" title="Settled / Known (≥ 0.82)" aria-label="Known">✓</button>
        </div>
        <span class="dg-cont-val dict-cont-val">${p.toFixed(2)}</span>
      </div>
    </div>`;
}

function dgBindContinuumDrag(rootEl) {
  if (!rootEl || rootEl._dgContDragBound) return;
  rootEl._dgContDragBound = true;

  const probFromPointer = (track, clientX) => {
    const r = track.getBoundingClientRect();
    if (!r.width) return 0;
    return dgApplyMagneticDetent((clientX - r.left) / r.width);
  };

  rootEl.addEventListener('dragstart', e => {
    if (e.target instanceof Element && e.target.closest('.dg-cont-bar')) e.preventDefault();
  });

  rootEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target instanceof Element ? e.target : null;
    const track = targetEl ? targetEl.closest('.dg-cont-track') : null;
    if (!track) return;
    const bar = track.closest('.dg-cont-bar');
    if (!bar) return;

    const gid = bar.dataset.dgContId || '';
    if (!gid) return;
    e.preventDefault();
    const startX = e.clientX;
    const trackRect = track.getBoundingClientRect();
    let moved = false;
    let committed = false;
    let rafId = 0;
    let latestClientX = startX;
    let curProb = Number(bar.dataset.contProb || 0);
    let lastBand = dgBandForProb(curProb);
    bar.classList.add('is-pressing');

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
      curProb = dgApplyMagneticDetent((latestClientX - trackRect.left) / trackRect.width);
      const curBand = dgBandForProb(curProb);
      const crossed = curBand !== lastBand;
      dgUpdateContinuumBarLive(bar, curProb, crossed);
      dgSyncSpineRowLive(gid, curProb);
      if (crossed) {
        if (typeof apPlayContinuumDetentTick === 'function') apPlayContinuumDetentTick(curBand);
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

    const finish = ev => {
      if (committed) return;
      committed = true;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      track.removeEventListener('lostpointercapture', finish);
      bar.classList.remove('is-pressing', 'is-dragging');
      if (!moved) return;
      if (ev && typeof ev.clientX === 'number' && trackRect.width) {
        curProb = dgApplyMagneticDetent((ev.clientX - trackRect.left) / trackRect.width);
      }
      const finalRounded = Math.round(curProb * 100) / 100;
      try { if (ev && typeof ev.pointerId === 'number' && track.hasPointerCapture(ev.pointerId)) track.releasePointerCapture(ev.pointerId); } catch {}
      const swallowClick = ce => { ce.preventDefault(); ce.stopImmediatePropagation(); };
      bar.addEventListener('click', swallowClick, { capture: true, once: true });
      setTimeout(() => bar.removeEventListener('click', swallowClick, { capture: true }), 90);
      dgPersistGrammarState(gid, dgStateForProb(finalRounded), false, finalRounded);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    track.addEventListener('lostpointercapture', finish);
  });

  rootEl.addEventListener('keydown', e => {
    const targetEl = e.target instanceof Element ? e.target : null;
    const track = targetEl ? targetEl.closest('.dg-cont-track') : null;
    if (!track) return;
    const bar = track.closest('.dg-cont-bar');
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
    const gid = bar.dataset.dgContId || '';
    dgUpdateContinuumBarLive(bar, next, false);
    dgSyncSpineRowLive(gid, next);
    dgPersistGrammarState(gid, dgStateForProb(next), false, next);
  });
}

function dgBindSpineRowDrag(listEl) {
  if (!listEl || listEl._dgSpineDragBound) return;
  listEl._dgSpineDragBound = true;

  listEl.addEventListener('dragstart', e => {
    if (e.target instanceof Element && e.target.closest('.dg-spine-row')) e.preventDefault();
  });

  listEl.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const targetEl = e.target instanceof Element ? e.target : null;
    if (!targetEl || targetEl.closest('.dg-spine-chk, .dg-spine-acts')) return;
    const row = targetEl.closest('.dg-spine-row[data-dg-spine-row]');
    if (!row) return;
    const gid = row.dataset.dgSpineRow || '';
    if (!gid) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const rowRect = row.getBoundingClientRect();
    let scrubbing = false;
    let aborted = false;
    let committed = false;
    let rafId = 0;
    let latestClientX = startX;
    let curProb = Number(row.dataset.contProb || 0);
    let lastBand = dgBandForProb(curProb);

    const applyRowFrame = () => {
      rafId = 0;
      if (committed || aborted || !rowRect.width) return;
      curProb = dgApplyMagneticDetent((latestClientX - rowRect.left) / rowRect.width);
      const curBand = dgBandForProb(curProb);
      const crossed = curBand !== lastBand;
      dgSyncSpineRowLive(gid, curProb);
      document.querySelectorAll(`.dg-cont-bar[data-dg-cont-id="${CSS.escape(gid)}"]`).forEach(bar => {
        dgUpdateContinuumBarLive(bar, curProb, crossed);
      });
      if (crossed) {
        if (typeof apPlayContinuumDetentTick === 'function') apPlayContinuumDetentTick(curBand);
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
        if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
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
        curProb = dgApplyMagneticDetent((ev.clientX - rowRect.left) / rowRect.width);
      }
      const finalRounded = Math.round(curProb * 100) / 100;
      try { if (ev && typeof ev.pointerId === 'number' && row.hasPointerCapture(ev.pointerId)) row.releasePointerCapture(ev.pointerId); } catch {}
      const swallowClick = ce => { ce.preventDefault(); ce.stopImmediatePropagation(); };
      row.addEventListener('click', swallowClick, { capture: true, once: true });
      setTimeout(() => row.removeEventListener('click', swallowClick, { capture: true }), 100);
      dgPersistGrammarState(gid, dgStateForProb(finalRounded), false, finalRounded);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    row.addEventListener('lostpointercapture', finish);
  });
}

function dgViewToggleHtml() {
  return `
    <div class="dg-view-toggle" role="group" aria-label="Grammar view mode">
      <button type="button" class="dg-vt-btn${dgViewMode === 'cinema' ? ' on' : ''}" data-dg-view-mode="cinema" aria-pressed="${dgViewMode === 'cinema' ? 'true' : 'false'}">Cinema</button>
      <span class="dg-vt-sep" aria-hidden="true">·</span>
      <button type="button" class="dg-vt-btn${dgViewMode === 'notes' ? ' on' : ''}" data-dg-view-mode="notes" aria-pressed="${dgViewMode === 'notes' ? 'true' : 'false'}">Textbook</button>
    </div>`;
}

function dgRenderCinemaExRowHtml(pt, ex, idx, extraCls = '') {
  const id = String(pt.id || '');
  const jp = String((ex && ex.jp) || '');
  const en = String((ex && ex.en) || '').trim();
  const animeId = String((ex && ex.anime_id) || '');
  const epId = String((ex && (ex.ep_id || ex.episode_id)) || '');
  const showTitle = String((ex && (ex.show_title || ex.anime_title)) || '');
  const epLabel = String((ex && ex.ep_label) || '');
  const audioUrl = dgResolveAudioUrl(ex);
  const hasClip = !!audioUrl;
  const hlRange = dgFindHighlightRange(jp, ex);
  const jpHtml = renderGrammarTokensHtml(ex && ex.tokens, {
    sentence: jp,
    hlRange,
    animeId,
    title: showTitle,
    hideKnownFuri: true,
  });
  const srcText = showTitle ? `${showTitle}${epLabel ? ` · ${epLabel}` : ''}` : '';
  const exKey = dgExampleKey(id, idx);
  const queued = dgQueuedKeys.has(exKey);
  const playing = dgCinemaAudioKey === exKey;
  const seenByUser = !!(ex && ex.seen_by_user);

  const playSceneBtn = hasClip
    ? `<button type="button" class="dg-play-scene-btn${playing ? ' is-playing' : ''}" data-dg-scene-audio="${esc(exKey)}" data-dg-ex-play="${esc(id)}" data-dg-ex-idx="${idx}" aria-pressed="${playing ? 'true' : 'false'}" title="Play scene audio">
         ${playing
           ? `<span class="dg-wave" aria-hidden="true"><i></i><i></i><i></i></span><span>Playing</span>`
           : `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="8 5 19 12 8 19 8 5"/></svg><span>Play Scene</span>`}
       </button>`
    : '';

  const addBtnHtml = `<button type="button" class="dg-ex-act${queued ? ' is-queued' : ''}" data-dg-ex-card="${esc(id)}" data-dg-ex-idx="${idx}" title="${queued ? 'Queued in Card Creator' : 'Queue sentence in Card Creator'}" aria-label="Queue in Card Creator">
      ${queued
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'}
    </button>`;

  const seenHtml = seenByUser ? `<span class="dg-ex-seen">from a scene you watched</span>` : '';
  const subHtml = (en || srcText || seenHtml || playSceneBtn)
    ? `<div class="dg-ex-sub">${en ? `<span class="dg-ex-en">${esc(en)}</span>` : ''}${srcText ? `<span class="dg-ex-src">${esc(srcText)}</span>` : ''}${seenHtml}${playSceneBtn}</div>`
    : '';

  return `
    <div class="dg-ex-row ${extraCls}" data-dg-ex-idx="${idx}">
      <div class="dg-ex-top">
        <div class="dg-ex-jp" data-dg-jp-pt="${esc(id)}" data-dg-jp-idx="${idx}">${jpHtml}</div>
        <div class="dg-ex-acts">${addBtnHtml}</div>
      </div>
      ${subHtml}
    </div>`;
}

// Normalize contractions and em-dash spacing BEFORE sentence/quote segmentation
// (ONLY convert interior contractions like he's/don't — NEVER touch closing quotes ending in s'!)
function dgNormalizeProsePunct(text) {
  let s = String(text || '').replace(/\r\n/g, '\n');
  s = s.replace(/([A-Za-z])'([A-Za-z])/g, '$1’$2');
  s = s.replace(/([A-Za-z0-9’"'*\]」)])—([A-Za-z0-9’"'*\[「(])/g, '$1 — $2');
  return s;
}

// Strict left-to-right quote scanner: short inline glosses ('even', 'aha!') are consumed in order
// so their closing quote can NEVER mis-pair with a later spoken voice quote!
function dgScanVoiceSpans(block) {
  const spans = [];
  const n = block.length;
  let i = 0;
  let parenDepth = 0;
  while (i < n) {
    const ch = block[i];
    if (ch === '(' || ch === '（') { parenDepth++; i++; continue; }
    if ((ch === ')' || ch === '）') && parenDepth > 0) { parenDepth--; i++; continue; }
    if (ch === '«' || ch === '"' || ch === '\'') {
      const closeCh = ch === '«' ? '»' : ch;
      let j = i + 1;
      while (j < n && block[j] !== closeCh) j++;
      if (j < n) {
        const inner = block.slice(i + 1, j).trim();
        const words = inner.split(/\s+/).filter(Boolean).length;
        const afterQuote = block.slice(j + 1);
        const resumesMidClause = /^\s*(?:—|,?\s*(?:and|or|which|that|because|while|so|to|you|it|he|she|they)\b)/i.test(afterQuote) && !/[.!?]$/.test(inner);
        const isCanonical = ch === '«';
        const isStandaloneVoice = isCanonical || (
          parenDepth === 0 &&
          inner.length >= 18 &&
          words >= 4 &&
          !resumesMidClause &&
          (/[!?.,]$/.test(inner) || /[:—]\s*$/.test(block.slice(0, i)) || i === 0 || /[.!?]\s*(?:or\s+)?$/i.test(block.slice(0, i)))
        );
        if (isStandaloneVoice) {
          let end = j + 1;
          let jp = '';
          const jpM = afterQuote.match(/^\s*[\(（]([^)）]*[\u3040-\u30FF\u4E00-\u9FFF々][^)）]*)[\)）]\.?/);
          if (jpM) {
            jp = jpM[1].trim();
            end += jpM[0].length;
          }
          spans.push({ start: i, end, text: inner, jp });
        }
        i = j + 1;
        continue;
      }
    }
    i++;
  }
  return spans;
}

// Split a pure Forward Explanation block into crisp, single-sentence sub-beats (zero mid-quote cuts!)
function dgSplitForwardSentences(text) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return [];
  const out = [];
  let buf = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let inDouble = false;
  let inSingle = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = i + 1 < raw.length ? raw[i + 1] : '';
    if (ch === '(' || ch === '（' || ch === '「' || ch === '«') parenDepth++;
    else if ((ch === ')' || ch === '）' || ch === '」' || ch === '»') && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === '"') inDouble = !inDouble;
    else if (ch === '\'') inSingle = !inSingle;

    buf += ch;
    if (parenDepth === 0 && bracketDepth === 0 && !inDouble && !inSingle) {
      const isSentEnd = (ch === '.' || ch === '!' || ch === '?') && (next === ' ' || next === '');
      const isJpEnd = ch === '。' || ch === '！' || ch === '？';
      if ((isSentEnd && buf.trim().length >= 16) || isJpEnd) {
        out.push(buf.trim());
        buf = '';
      }
    }
  }
  if (buf.trim()) out.push(buf.trim());
  const merged = [];
  for (const seg of out) {
    if (merged.length && seg.length < 14) merged[merged.length - 1] += ' ' + seg;
    else merged.push(seg);
  }
  return merged;
}

// Standardized Sub-Beat Parser (SANGO_ORACLE_FORMAT_V1 — audited 0/517 bad fragments):
// Cleanly separates Forward Explanation (kind: 'explain') vs Spoken Voice (kind: 'voice', optional .jp & .lead)
// across ALL Cinema Beat 3, Beat 5 Golden Oracle, and Textbook explanations!
function dgBuildExplanationSubBeats(text, opts = {}) {
  const defaultCls = opts.defaultCls || 'is-explain';
  const defaultEyebrow = opts.eyebrow || '';
  const rawFull = dgNormalizeProsePunct(text).trim();
  if (!rawFull) return [];

  const explicitBlocks = rawFull
    .split(/\s*\|\|\s*|\n{2,}/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const subBeats = [];
  const pushExplain = (txt) => {
    let cleaned = String(txt || '')
      .replace(/^[\s,;—–\-.)]+/, '')
      .replace(/\s*\(\s*$/, '')
      .replace(/\s+\b(?:or|and)\b\s*$/i, '')
      .trim();
    if (!cleaned || cleaned.length < 8) return;
    cleaned = cleaned.replace(/[:;—–\-]\s*$/, '.');
    if (!/[.!?。！？]$/.test(cleaned)) cleaned += '.';
    if (/^[a-z]/.test(cleaned)) cleaned = cleaned[0].toUpperCase() + cleaned.slice(1);
    for (const sent of dgSplitForwardSentences(cleaned)) {
      if (sent.length >= 8) {
        subBeats.push({ kind: 'explain', cls: defaultCls, eyebrow: defaultEyebrow, text: sent, jp: '' });
      }
    }
  };

  for (const block of explicitBlocks) {
    const spans = dgScanVoiceSpans(block);
    let cursor = 0;
    let pendingLead = '';
    for (const sp of spans) {
      const before = block.slice(cursor, sp.start);
      const beforeTrim = before
        .replace(/^\s*(?:[,;—–\-.)]+|\bor\b|\band\b)\s*/i, '')
        .replace(/\s*\(\s*$/, '')
        .trim();
      if (beforeTrim) {
        const introClean = beforeTrim.replace(/[:;—–\-]\s*$/, '').trim();
        if (introClean.length >= 26 && /[.!?]|^[A-Z]/.test(introClean)) {
          const leadM = introClean.match(/^(.*?[.!?])\s+([^.!?]{2,28})$/);
          if (leadM) {
            pushExplain(leadM[1]);
            const cand = leadM[2].replace(/^(?:or|and)\s+/i, '').trim();
            if (cand && !/^(?:or|and|like|e\.g\.|for example)$/i.test(cand)) pendingLead = cand;
          } else {
            pushExplain(introClean);
            pendingLead = '';
          }
        } else if (introClean && !/^(?:or|and|like|e\.g\.|for example)$/i.test(introClean)) {
          pendingLead = introClean;
        }
      }

      subBeats.push({
        kind: 'voice',
        cls: defaultCls,
        eyebrow: pendingLead || 'Spoken feel',
        text: sp.text.replace(/^['"“”]+|['"“”]+$/g, '').trim(),
        jp: sp.jp,
      });
      pendingLead = '';
      cursor = sp.end;
      if (block[cursor] === '.') cursor++;
    }
    const tail = block.slice(cursor).trim();
    if (tail) pushExplain(tail);
  }

  return subBeats.length ? subBeats : [{ kind: 'explain', cls: defaultCls, eyebrow: defaultEyebrow, text: rawFull, jp: '' }];
}

function dgSplitSpokenClauses(text) {
  return dgBuildExplanationSubBeats(text).map(sb => sb.jp ? `${sb.text} (${sb.jp})` : sb.text);
}

function dgRenderSubBeatHtml(sb, dataAttr, idx, mode = 'b3') {
  const isVoice = sb.kind === 'voice';
  const baseCls = mode === 'b5' ? `dg-oracle-line ${sb.cls || 'is-why'}` : 'dg-b3-sub';
  const voiceCls = isVoice ? ' dg-sub-voice' : ' dg-sub-explain';
  const eyebrow = sb.eyebrow
    ? `<span class="dg-sub-eyebrow">${esc(sb.eyebrow)}</span>`
    : '';
  const bodyCls = mode === 'b5' ? 'dg-oracle-text' : 'dg-b3-line';
  const innerHtml = isVoice
    ? `<span class="dg-voice-q" aria-hidden="true">“</span>${dgFormatProseHtml(sb.text, { joinBeats: false })}<span class="dg-voice-q" aria-hidden="true">”</span>`
    : dgFormatProseHtml(sb.text, { joinBeats: false });
  const jpHtml = sb.jp ? `<div class="dg-voice-jp">${dgFormatProseHtml(sb.jp, { joinBeats: false })}</div>` : '';
  return `
    <div class="dg-ukabu-line dg-sub-card ${baseCls}${voiceCls}" ${dataAttr}="${idx}">
      ${eyebrow}
      <p class="${bodyCls}">${innerHtml}</p>
      ${jpHtml}
    </div>`;
}

function dgRenderStructureFormulaHtml(structureText) {
  const raw = String(structureText || '').trim();
  if (!raw) return '';
  // Split on `+` while keeping `/` variants legible inside each segment
  const parts = raw.split(/\s*\+\s*/).filter(Boolean);
  const renderTerm = (term) => {
    const t = term.trim();
    if (!t) return '';
    // Pure or predominantly Japanese grammar anchor (e.g. とする, ようとしない, ことにする)
    if (/[\u3040-\u30FF\u4E00-\u9FFF]/.test(t) && !/^[A-Za-z]/.test(t)) {
      return `<span class="dg-f-jp">${esc(t)}</span>`;
    }
    // Slot with parenthetical conjugation constraint, e.g. "Verb (Volitional)" or "Verb (Dictionary Form / ない)"
    const m = t.match(/^([^()]+?)\s*\(([^()]+)\)\s*$/);
    if (m) {
      const slotName = m[1].trim();
      const conj = m[2].trim();
      return `<span class="dg-f-slot-grp"><span class="dg-f-slot">${esc(slotName)}</span><span class="dg-f-conj">${esc(conj)}</span></span>`;
    }
    return `<span class="dg-f-slot">${esc(t)}</span>`;
  };
  const segHtml = parts.map(part => {
    // Split top-level `/` outside parentheses
    const alts = [];
    let cur = '';
    let depth = 0;
    for (let i = 0; i < part.length; i++) {
      const ch = part[i];
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === '/' && depth === 0) {
        if (cur.trim()) alts.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) alts.push(cur.trim());
    return `<span class="dg-f-seg">${alts.map(renderTerm).join('<span class="dg-f-slash" aria-hidden="true">/</span>')}</span>`;
  }).join('<span class="dg-f-plus" aria-hidden="true">+</span>');

  return `<div class="dg-formula-rail" aria-label="Grammar formation"><span class="dg-formula-k">Form</span><div class="dg-formula-eq">${segHtml}</div></div>`;
}

function dgRenderMeaningLeadHtml(meaningShort) {
  const raw = String(meaningShort || '').trim();
  if (!raw) return '';
  const clauses = raw.split(/\s*;\s*/).filter(Boolean);
  const fmtSlot = s => esc(s).replace(/~/g, '<span class="dg-gloss-tilde">〜</span>');
  const primary = fmtSlot(clauses[0] || raw);
  const rest = clauses.slice(1).map(c => `<span class="dg-gloss-alt">${fmtSlot(c)}</span>`).join('<span class="dg-gloss-dot" aria-hidden="true">·</span>');
  return `<div class="dg-gloss-lead"><span class="dg-gloss-primary">${primary}</span>${rest ? `<span class="dg-gloss-alts">${rest}</span>` : ''}</div>`;
}

function dgRenderNotesProseHtml(text) {
  const subs = dgBuildExplanationSubBeats(text);
  if (!subs.length) return '';
  if (subs.every(s => s.kind !== 'voice')) {
    return `<p class="dg-intuition is-lead">${dgFormatProseHtml(text)}</p>`;
  }
  // Group consecutive spoken vignettes into a Tufte small-multiples grid, with JAPANESE FIRST!
  const blocks = [];
  let seenVoice = false;
  let i = 0;
  while (i < subs.length) {
    if (subs[i].kind === 'voice') {
      seenVoice = true;
      const voices = [];
      while (i < subs.length && subs[i].kind === 'voice') {
        voices.push(subs[i]);
        i++;
      }
      const gridCls = voices.length >= 2 ? 'dg-notes-voice-grid is-multi' : 'dg-notes-voice-grid';
      const cardsHtml = voices.map(sb => {
        const hasJp = !!(sb.jp && sb.jp.trim());
        const enQuote = `“${dgFormatProseHtml(sb.text)}”`;
        if (hasJp) {
          return `<div class="dg-notes-voice has-jp"><span class="dg-notes-voice-jp">${dgFormatProseHtml(sb.jp)}</span><span class="dg-notes-voice-en">${enQuote}</span></div>`;
        }
        return `<div class="dg-notes-voice"><span class="dg-notes-voice-en is-solo">${enQuote}</span></div>`;
      }).join('');
      blocks.push(`<div class="${gridCls}">${cardsHtml}</div>`);
    } else {
      const cls = seenVoice ? 'dg-intuition is-nuance' : 'dg-intuition is-lead';
      const prefix = seenVoice ? '<span class="dg-nuance-cue" aria-hidden="true">✦</span>' : '';
      blocks.push(`<p class="${cls}">${prefix}${dgFormatProseHtml(subs[i].text)}</p>`);
      i++;
    }
  }
  return `<div class="dg-intuition-stack">${blocks.join('')}</div>`;
}

function dgNextChapterId(cur) {
  const order = DG_CANONICAL_CHAPTERS.map(c => c.id);
  if (!cur) return '';
  const idx = order.findIndex(id => id.toLowerCase() === cur.toLowerCase());
  if (idx < 0 || idx >= order.length - 1) return '';
  return order[idx + 1];
}

function dgSplitPatternHeading(rawPattern) {
  const s = String(rawPattern || '').trim();
  // Separate optional trailing English parenthetical e.g. "Question Word + 〜か (Embedded Question)"
  // so Beat 1 stays on ONE unbroken monumental line with the note whispered cleanly underneath!
  const m = s.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (m && m[1].trim().length >= 2) {
    return { main: m[1].trim(), note: m[2].trim() };
  }
  return { main: s, note: '' };
}

function dgPrevPreviewPoint(focusedId) {
  const ordered = dgOrderedSpineItems();
  const sIdx = ordered.findIndex(s => s.id === focusedId);
  if (sIdx > 0) return ordered[sIdx - 1];
  const idx = dgPoints.findIndex(p => p.id === focusedId);
  if (idx > 0) return dgPoints[idx - 1];
  return null;
}

function dgNextPreviewPoint(focusedId) {
  const ordered = dgOrderedSpineItems();
  const sIdx = ordered.findIndex(s => s.id === focusedId);
  if (sIdx >= 0 && sIdx + 1 < ordered.length) return ordered[sIdx + 1];
  const idx = dgPoints.findIndex(p => p.id === focusedId);
  if (idx >= 0 && idx + 1 < dgPoints.length) return dgPoints[idx + 1];
  return null;
}

function dgUkabuWindow(p, start, end, opts = {}) {
  const { fadeIn = 0.045, fadeOut = 0.045, yDist = 22, maxBlur = 8, startVisible = false } = opts;
  const inT = startVisible ? 1 : dgEase(dgRamp(p, start, Math.min(end, start + fadeIn)));
  const outT = dgEase(dgRamp(p, Math.max(start, end - fadeOut), end));
  const op = inT * (1 - outT);
  const y = yDist * (1 - inT) - yDist * outT;
  const blur = maxBlur * (1 - inT) + maxBlur * outT;
  const scale = 0.965 + 0.035 * inT - 0.025 * outT;
  return { op, y, blur, scale };
}

function dgFitCinemaSingleLines() {
  if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema') return;
  const vp = $('#dg-stream-track .dg-cinema-viewport');
  if (!vp) return;
  const isMob = dgIsMobileFlow();

  if (!isMob) {
    // 1) Beat 1 monumental title: strictly ONE unbroken line, smoothly scaled to fit stage width
    const b1Title = vp.querySelector('.dg-b1-pattern');
    const b1Layer = vp.querySelector('.dg-b1');
    if (b1Title && b1Layer) {
      b1Title.style.fontSize = '';
      const maxW = Math.max(240, b1Layer.clientWidth - 36);
      let size = parseFloat(getComputedStyle(b1Title).fontSize) || 64;
      if (b1Title.scrollWidth > maxW && maxW > 0) {
        size = Math.max(24, Math.floor(size * (maxW / b1Title.scrollWidth) * 0.96));
        b1Title.style.fontSize = `${size}px`;
        if (b1Title.scrollWidth > maxW) {
          size = Math.max(22, Math.floor(size * (maxW / b1Title.scrollWidth) * 0.97));
          b1Title.style.fontSize = `${size}px`;
        }
      }
    }

    // 2) Beat 4/5 media-player subtitle: strictly ONE unbroken cinema line on desktop
    const subJp = vp.querySelector('.dg-player-sub-dock .dg-ex-jp');
    const frameBox = vp.querySelector('.dg-cinema-frame-box');
    if (subJp && frameBox) {
      subJp.style.fontSize = '';
      const maxW = Math.max(260, frameBox.clientWidth - 72);
      let size = parseFloat(getComputedStyle(subJp).fontSize) || 30;
      if (subJp.scrollWidth > maxW && maxW > 0) {
        size = Math.max(15, Math.floor(size * (maxW / subJp.scrollWidth) * 0.96));
        subJp.style.fontSize = `${size}px`;
        if (subJp.scrollWidth > maxW) {
          size = Math.max(14, Math.floor(size * (maxW / subJp.scrollWidth) * 0.97));
          subJp.style.fontSize = `${size}px`;
        }
      }
    }
  } else {
    // On mobile, reset any desktop inline font-size so clean responsive CSS controls wrapping
    const b1Title = vp.querySelector('.dg-b1-pattern');
    if (b1Title) b1Title.style.fontSize = '';
    const subJp = vp.querySelector('.dg-player-sub-dock .dg-ex-jp');
    if (subJp) subJp.style.fontSize = '';
  }

  dgMeasureCameraTarget();
}

function dgMeasureCameraTarget() {
  const vp = $('#dg-stream-track .dg-cinema-viewport');
  if (!vp) return;
  const frameBox = vp.querySelector('.dg-cinema-frame-box');
  const subRig = vp.querySelector('.dg-camera-sub-rig');
  if (!frameBox || !subRig) return;
  const fr = frameBox.getBoundingClientRect();
  if (!fr.width || !fr.height) return;

  // Normalize out any parent transform scale (e.g. b45El at scale(0.968) on Beat 1!)
  const rawW = frameBox.offsetWidth || fr.width;
  const rawH = frameBox.offsetHeight || fr.height;
  const scaleX = rawW > 0 ? (fr.width / rawW) : 1;
  const scaleY = rawH > 0 ? (fr.height / rawH) : 1;

  // Measure at neutral camera transform (scale 1, translate 0) so target coordinates stay rock-solid
  const prevT = subRig.style.transform;
  subRig.style.transform = 'none';
  const hls = [...subRig.querySelectorAll('.dg-ex-jp .dg-hl-group, .dg-ex-jp .dg-hl')];
  let cx = fr.left + fr.width * 0.5;
  let cy = fr.bottom - 52 * scaleY;
  if (hls.length) {
    let minL = Infinity, maxR = -Infinity, minT = Infinity, maxB = -Infinity;
    for (const el of hls) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        if (r.left < minL) minL = r.left;
        if (r.right > maxR) maxR = r.right;
        if (r.top < minT) minT = r.top;
        if (r.bottom > maxB) maxB = r.bottom;
      }
    }
    if (minL < maxR && minT < maxB) {
      cx = (minL + maxR) * 0.5;
      cy = (minT + maxB) * 0.5;
    }
  } else {
    const subEl = subRig.querySelector('.dg-ex-jp');
    if (subEl) {
      const r = subEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cx = r.left + r.width * 0.5;
        cy = r.top + r.height * 0.5;
      }
    }
  }
  subRig.style.transform = prevT;

  const dx = (cx - (fr.left + fr.width * 0.5)) / Math.max(0.25, scaleX);
  const rawDy = (cy - (fr.top + fr.height * 0.5)) / Math.max(0.25, scaleY);
  // Subtitle lives in bottom dock: guard against stale 0/negative measurement so Beat 5 always lifts into upper third!
  const dy = Math.max(rawH * 0.24, rawDy);

  dgCinemaCamTarget = {
    dx,
    dy,
    frameW: rawW,
    frameH: rawH,
    measured: true,
  };
}

function dgRenderCinemaHtml(pt) {
  const id = String(pt.id || '');
  const isSettled = pt.state === 'settled';
  const pattern = String(pt.pattern || '');
  const { main: patMain, note: patNote } = dgSplitPatternHeading(pattern);
  const reading = String(pt.reading || '');
  const showReading = reading && reading !== pattern && reading !== patMain && reading !== patMain.replace(/^[〜～]+/, '');
  const chapterLabel = dgNormalizeChapter(pt.jlpt, pt.constellation) || 'Grammar';
  const constMeta = dgConstellations.find(c => c.id === pt.constellation);
  const constName = (constMeta && constMeta.name) || (DG_CONSTELLATION_ANCHORS[pt.constellation] && DG_CONSTELLATION_ANCHORS[pt.constellation].en) || '';

  // Preserve exact spaces in ASCII/mixed titles like "Question Word + 〜か" (MeCab strips spaces from pattern_tokens!)
  const hasAsciiSpaces = /[A-Za-z]\s+[A-Za-z]/.test(patMain);
  const patternHtml = (!hasAsciiSpaces && !patNote && Array.isArray(pt.pattern_tokens) && pt.pattern_tokens.length)
    ? renderGrammarTokensHtml(pt.pattern_tokens, { sentence: patMain, hideKnownFuri: true })
    : esc(patMain);

  const examples = Array.isArray(pt.examples) ? pt.examples : [];
  const ex0 = examples[0] || { jp: pattern, en: pt.meaning_short || '', tokens: pt.pattern_tokens || [] };

  const jp = String((ex0 && ex0.jp) || '');
  const en = String((ex0 && ex0.en) || '').trim();
  const animeId = String((ex0 && ex0.anime_id) || '');
  const showTitle = String((ex0 && (ex0.show_title || ex0.anime_title)) || '');
  const epLabel = String((ex0 && ex0.ep_label) || '');
  const srcText = showTitle ? `${showTitle}${epLabel ? ` · ${epLabel}` : ''}` : '';
  const hlRange = dgFindHighlightRange(jp, ex0);
  const jpHtml = renderGrammarTokensHtml(ex0 && ex0.tokens, {
    sentence: jp,
    hlRange,
    animeId,
    title: showTitle,
    hideKnownFuri: true,
  });

  const frame0 = dgResolveFrameUrl(ex0);
  const clipUrl = dgResolveClipUrl(ex0);
  const exKey = dgExampleKey(id, 0);
  const queued = dgQueuedKeys.has(exKey);

  // Beat 3: Standardized Forward Explanation vs Spoken Voice sub-beats (ONE sub-beat ukabu/shizumu at a time!)
  const b3SubBeats = dgBuildExplanationSubBeats(pt.intuition || pt.meaning_short || '', { defaultCls: 'is-explain' });
  const spokenHtml = b3SubBeats.map((sb, i) => dgRenderSubBeatHtml(sb, 'data-dg-b3-seg', i, 'b3')).join('');
  const b3DotsHtml = b3SubBeats.length > 1
    ? `<div class="dg-subbeat-dots dg-b3-subdots" role="tablist" aria-label="Explanation sub-beats">${b3SubBeats.map((_, i) => `<button type="button" class="dg-subbeat-pip${i === 0 ? ' on' : ''}" data-dg-sub-beat="3" data-dg-sub-idx="${i}" aria-label="Sub-beat ${i + 1} of ${b3SubBeats.length}"></button>`).join('')}</div>`
    : '';

  // Beat 5: Standardized Golden Oracle sub-beats (The Moment · Why Here · Spoken Feel · In The Line)
  const ol = ex0 && ex0.oracle_lesson && typeof ex0.oracle_lesson === 'object' ? ex0.oracle_lesson : null;
  const oracleSubBeats = [];
  if (ol && ol.scene_setup) {
    dgBuildExplanationSubBeats(ol.scene_setup, { defaultCls: 'is-setup', eyebrow: 'The moment' }).forEach(sb => oracleSubBeats.push(sb));
  }
  if (ol && ol.why_here) {
    dgBuildExplanationSubBeats(ol.why_here, { defaultCls: 'is-why', eyebrow: 'Why here' }).forEach(sb => oracleSubBeats.push(sb));
  }
  if (ol && ol.spotlight_note) {
    dgBuildExplanationSubBeats(ol.spotlight_note, { defaultCls: 'is-spot', eyebrow: 'In the line' }).forEach(sb => oracleSubBeats.push(sb));
  }
  if (!oracleSubBeats.length) {
    if (pt.intuition) dgBuildExplanationSubBeats(pt.intuition, { defaultCls: 'is-why', eyebrow: 'Why here' }).forEach(sb => oracleSubBeats.push(sb));
    if (pt.structure) oracleSubBeats.push({ kind: 'explain', cls: 'is-spot', eyebrow: 'Form', text: pt.structure, jp: '' });
  }
  const oracleStepsHtml = oracleSubBeats.map((sb, i) => dgRenderSubBeatHtml(sb, 'data-dg-b5-seg', i, 'b5')).join('');
  const b5DotsHtml = oracleSubBeats.length > 1
    ? `<div class="dg-subbeat-dots dg-b5-subdots" role="tablist" aria-label="Spotlight sub-beats">${oracleSubBeats.map((_, i) => `<button type="button" class="dg-subbeat-pip${i === 0 ? ' on' : ''}" data-dg-sub-beat="5" data-dg-sub-idx="${i}" aria-label="Spotlight part ${i + 1} of ${oracleSubBeats.length}"></button>`).join('')}</div>`
    : '';

  const mediaMarkup = clipUrl
    ? `<video id="dg-cinema-video" class="dg-cinema-video" data-dg-vid-pt="${esc(id)}" playsinline disablePictureInPicture disableRemotePlayback controlsList="nodownload nofullscreen noremoteplayback" preload="auto"${frame0 ? ` poster="${esc(frame0)}"` : ''}></video>`
    : (frame0
      ? `<img class="dg-cinema-frame-img" src="${esc(frame0)}" alt="" loading="eager" decoding="async">`
      : `<div class="dg-cinema-frame-fallback" aria-hidden="true"></div>`);

  const vidHudMarkup = clipUrl
    ? `<div class="dg-vid-hud">
         <button type="button" class="dg-vid-unmute" data-dg-vid-unmute="1" hidden>Tap for sound</button>
         <button type="button" class="dg-vid-replay" data-dg-vid-replay="1" aria-label="Replay scene" title="Replay scene (Space)">
           <svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="8 5 19 12 8 19 8 5"/></svg>
         </button>
       </div>`
    : '';

  const addBtnHtml = `<button type="button" class="dg-ex-act${queued ? ' is-queued' : ''}" data-dg-ex-card="${esc(id)}" data-dg-ex-idx="0" title="${queued ? 'Queued in Card Creator' : 'Queue sentence in Card Creator'}" aria-label="Queue in Card Creator">
      ${queued
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'}
    </button>`;

  const prevPt = dgPrevPreviewPoint(id);
  const prevHandoffHtml = prevPt
    ? `<div class="dg-cinema-prev-handoff" aria-hidden="true"><span class="dg-handoff-lbl">↑ Previous · ${esc(prevPt.pattern || '')}</span></div>`
    : '';

  const nextPt = dgNextPreviewPoint(id);
  const nextCh = !nextPt ? dgNextChapterId(dgChapter) : '';
  const handoffLabel = nextPt
    ? `↓ Next · ${nextPt.pattern}`
    : (nextCh ? `↓ Continue into ${nextCh}` : 'Scroll to continue');

  const tl = dgBuildCinemaTimeline(b3SubBeats.length, oracleSubBeats.length);
  const runPx = dgIsMobileFlow() ? Math.round(tl.totalPx * 0.48) : Math.round(tl.totalPx);
  const runwayStyle = ` style="height:calc(${runPx}px + var(--dg-stream-h, calc(100dvh - 72px)))"`;

  const isPri = !!pt.priority && !pt.ignored;
  const isIgn = !!pt.ignored;
  const ptQueued = dgQueuedKeys.has(`pt:${id}`);

  return `
    <article class="dg-lesson is-focus is-cinema${isSettled ? ' is-settled' : ''}${isPri ? ' is-priority' : ''}${isIgn ? ' is-ignored' : ''}" data-grammar-id="${esc(id)}">
      ${prevHandoffHtml}
      <div class="dg-cinema-runway"${runwayStyle}>
        <div class="dg-cinema-viewport" data-beat="1" data-cinema-id="${esc(id)}">
          <div class="dg-top-acts" aria-label="Grammar actions">
            <button type="button" class="cs-shot-dm-btn dg-act-btn" data-dg-share-dm="${esc(id)}" title="Send grammar in DMs" aria-label="Send grammar in DMs">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
            </button>
            <button type="button" class="cs-shot-dm-btn dg-act-btn${ptQueued ? ' is-queued' : ''}" data-dg-make-card="${esc(id)}" title="${ptQueued ? 'Queued in Card Creator' : 'Create Anki Card for this grammar'}" aria-label="Create Anki Card">
              ${ptQueued
                ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>'
                : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'}
            </button>
          </div>
          <div class="dg-cinema-stage">
            <!-- BEAT 1: GRAMMAR PARTICLE ONLY (Single unbroken monumental line, ukabu/shizumu) -->
            <section class="dg-beat-layer dg-b1" aria-label="Grammar particle">
              <h2 class="dg-pattern dg-b1-pattern">${patternHtml}</h2>
              ${patNote ? `<div class="dg-b1-note">${esc(patNote)}</div>` : ''}
              ${showReading ? `<div class="dg-b1-reading">${esc(reading)}</div>` : ''}
              <button type="button" class="dg-b1-cue" data-dg-beat-jump="2" aria-label="Scroll to continue">↓</button>
            </section>

            <!-- BEAT 2: TRANSLATION ONLY (ukabu/shizumu) -->
            <section class="dg-beat-layer dg-b2" aria-label="Translation">
              <div class="dg-b2-anchor">${esc(patMain)}</div>
              <p class="dg-b2-meaning">${esc(pt.meaning_short || '')}</p>
              ${pt.structure ? `<div class="dg-b2-form">${esc(pt.structure)}</div>` : ''}
            </section>

            <!-- BEAT 3: STANDARDIZED FORWARD EXPLANATION vs SPOKEN VOICE SUB-BEATS -->
            <section class="dg-beat-layer dg-b3" aria-label="Explanation">
              <div class="dg-b3-stage">${spokenHtml}</div>
              ${b3DotsHtml}
            </section>

            <!-- BEAT 4 (REAL VIDEO + UNBROKEN MEDIA-PLAYER SUBTITLES) & BEAT 5 (TRUE CAMERA ZOOM+PAN ONTO TARGET + PIECEMEAL ORACLE) -->
            <section class="dg-beat-layer dg-b45" aria-label="Scene and breakdown">
              <div class="dg-b45-wrap">
                <div class="dg-cinema-frame-box">
                  <div class="dg-camera-bg">
                    ${mediaMarkup}
                  </div>
                  <div class="dg-cinema-scrim" aria-hidden="true"></div>
                  <div class="dg-cinema-vignette" aria-hidden="true"></div>
                  ${vidHudMarkup}

                  <!-- Subtitle STAYS PUT in layout — all Beat 5 motion is a pure continuous camera zoom+pan! -->
                  <div class="dg-camera-sub-rig">
                    <div class="dg-player-sub-dock">
                      <div class="dg-ex-row is-primary" data-dg-ex-idx="0">
                        <div class="dg-ex-top">
                          <div class="dg-ex-jp" data-dg-jp-pt="${esc(id)}" data-dg-jp-idx="0">${jpHtml}</div>
                          <div class="dg-ex-acts">${addBtnHtml}</div>
                        </div>
                        ${(en || srcText || jp) ? `<div class="dg-ex-sub">${en ? `<span class="dg-ex-en">${esc(en)}</span>` : `<span class="dg-ex-en is-translating" data-dg-need-en="${esc(jp)}"></span>`}${srcText ? `<span class="dg-ex-src">${esc(srcText)}</span>` : ''}</div>` : ''}
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Piecemeal ukabu/shizumu Oracle explanation: overlaid lower-half on desktop, cleanly below 16:9 frame on mobile! -->
                <div class="dg-oracle-stage">
                  ${oracleStepsHtml}
                </div>
                ${b5DotsHtml}
              </div>
            </section>

            <div class="dg-beat-rail" role="navigation" aria-label="Cinema beats">
              <button type="button" class="dg-beat-dot-btn on" data-dg-beat-jump="1" title="Particle"><span class="dg-beat-dot-lbl">Particle</span><span class="dg-beat-dot-pip"></span></button>
              <button type="button" class="dg-beat-dot-btn" data-dg-beat-jump="2" title="Meaning"><span class="dg-beat-dot-lbl">Meaning</span><span class="dg-beat-dot-pip"></span></button>
              <button type="button" class="dg-beat-dot-btn" data-dg-beat-jump="3" title="Intuition"><span class="dg-beat-dot-lbl">Intuition</span><span class="dg-beat-dot-pip"></span></button>
              <button type="button" class="dg-beat-dot-btn" data-dg-beat-jump="4" title="Scene"><span class="dg-beat-dot-lbl">Scene</span><span class="dg-beat-dot-pip"></span></button>
              <button type="button" class="dg-beat-dot-btn" data-dg-beat-jump="5" title="Spotlight"><span class="dg-beat-dot-lbl">Spotlight</span><span class="dg-beat-dot-pip"></span></button>
              <button type="button" class="dg-beat-dot-btn" data-dg-beat-jump="6" title="Replay"><span class="dg-beat-dot-lbl">Replay</span><span class="dg-beat-dot-pip"></span></button>
            </div>

            <div class="dg-step-arrows" aria-label="Cinema navigation and continuum">
              <button type="button" class="dg-step-btn" data-dg-step-detent="-1" title="Previous beat (←)" aria-label="Previous beat">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
              </button>
              <button type="button" class="dg-step-btn dg-autoplay-btn${dgCinemaAutoPlay ? ' is-autoplay-on' : ''}" data-dg-autoplay-toggle="1" aria-pressed="${dgCinemaAutoPlay ? 'true' : 'false'}" title="Auto-play Cinema lesson (P)" aria-label="Auto-play Cinema">
                <svg viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"><polygon points="8 5.5 19 12 8 18.5 8 5.5"/></svg>
              </button>
              ${dgBuildContinuumBarHtml(pt, 'is-cinema-dock')}
              <button type="button" class="dg-side-btn is-ign${isIgn ? ' on' : ''}" data-dg-toggle-ignore="${esc(id)}" aria-pressed="${isIgn ? 'true' : 'false'}" title="${isIgn ? 'Ignored (click to restore)' : 'Ignore (skip in active queue)'}" aria-label="Ignore">—</button>
              <button type="button" class="dg-step-btn" data-dg-step-detent="1" title="Next beat (→)" aria-label="Next beat">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
              </button>
            </div>
          </div>
        </div>
      </div>
      <div class="dg-cinema-handoff" aria-hidden="true">
        <span class="dg-handoff-lbl">${esc(handoffLabel)}</span>
      </div>
    </article>`;
}

function dgRenderUpNextItemHtml(pt) {
  const id = String(pt.id || '');
  const isSettled = pt.state === 'settled';
  const ch = dgNormalizeChapter(pt.jlpt, pt.constellation);
  return `
    <article class="dg-lesson dg-upnext-item${isSettled ? ' is-settled' : ''}" data-grammar-id="${esc(id)}" data-dg-jump-id="${esc(id)}">
      <div class="dg-upnext-main">
        <span class="dg-upnext-pat">${esc(pt.pattern || '')}</span>
        ${pt.meaning_short ? `<span class="dg-upnext-gloss">${esc(pt.meaning_short)}</span>` : ''}
      </div>
      <span class="dg-upnext-meta">${isSettled ? 'Settled ✓' : (ch || '')}</span>
    </article>`;
}

function dgDefaultStarsForPoint(pt) {
  const j = String((pt && pt.jlpt) || '').toUpperCase();
  if (j === 'N5') return 4.8;
  if (j === 'N4') return 4.2;
  if (j === 'N3') return 3.5;
  if (j === 'N2') return 2.6;
  if (j === 'N1') return 1.8;
  if (j === 'SPOKEN') return 4.0;
  return 3.0;
}

function dgResolveExampleCoverUrl(ex) {
  if (!ex) return '';
  if (ex.cover_url) return String(ex.cover_url);
  const aid = String(ex.anime_id || '').trim();
  if (!aid) return '';
  const animeObj = typeof getAnime === 'function'
    ? getAnime(aid)
    : ((typeof state !== 'undefined' && Array.isArray(state.library))
      ? state.library.find(a => a && a.id === aid)
      : null);
  if (animeObj && animeObj.has_cover) {
    return typeof coverUrl === 'function' ? coverUrl(animeObj) : `/cover/${encodeURIComponent(aid)}?v=2`;
  }
  return '';
}

function dgExtractDictAnchorCandidates(pt) {
  if (!pt) return [];
  const rawPat = String(pt.pattern || '').split(/[\/／・(（]/)[0]
    .replace(/[〜～…\s+＋・]+/g, '')
    .trim();
  const rawRead = String(pt.reading || '').split(/[\/／・(（]/)[0]
    .replace(/[〜～…\s+＋・]+/g, '')
    .trim();
  const cands = [];
  const seen = new Set();
  const push = (s, pitchOnly = false) => {
    const clean = String(s || '').trim();
    if (!clean || !/[\u3040-\u30FF\u4E00-\u9FFF々]/.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    cands.push({ word: clean, pitchOnly });
  };
  push(rawPat, false);
  const stripCopula = s => {
    for (const suf of ['である', 'です', 'だ']) {
      if (s.endsWith(suf) && s.length - suf.length >= 2) return s.slice(0, -suf.length);
    }
    return '';
  };
  push(stripCopula(rawPat), false);
  push(rawRead, false);
  push(stripCopula(rawRead), false);
  const anchors = ['わけ', 'はず', 'つもり', 'ばかり', 'もの', 'こと', 'ため', 'まま', 'とおり', 'せい', 'おかげ'];
  for (const a of anchors) {
    if (rawPat.includes(a) || rawRead.includes(a)) {
      push(a, true);
      break;
    }
  }
  return cands.slice(0, 4);
}

function dgBuildGrammarMonoSectionHtml(extra) {
  if (!extra || !Array.isArray(extra.monoDefs) || !extra.monoDefs.length) return '';
  const monoDefs = extra.monoDefs;
  const monoToks = Array.isArray(extra.monoToks) ? extra.monoToks : [];
  const monoRowsHtml = monoDefs.slice(0, 4).map((defText, idx) => {
    const toks = monoToks[idx];
    if (Array.isArray(toks) && toks.length && typeof renderSangoTokensHtml === 'function') {
      return `<div class="ds-mono-item">${renderSangoTokensHtml(toks, { targetWords: [], clickableJump: true, sentence: defText })}</div>`;
    }
    return `<div class="ds-mono-item">${esc(defText)}</div>`;
  }).join('');
  const allToks = monoToks.flat().filter(Boolean);
  const liveStats = (allToks.length && typeof computeLiveMonoStats === 'function')
    ? computeLiveMonoStats(allToks, [extra.word || '', extra.reading || ''])
    : null;
  const effPct = liveStats ? liveStats.pct : (typeof extra.monoCompPct === 'number' ? extra.monoCompPct : null);
  const effReady = liveStats ? liveStats.ready : !!extra.monoReady;
  const monoSrc = extra.monoSource ? ` · ${extra.monoSource}` : '';
  const pct = typeof effPct === 'number' ? `${effPct}% understood${effReady ? ' · Ready ✓' : ''}` : '';
  return `
    <div class="ds-tile-hd">
      <span>国語辞典 · Monolingual${esc(monoSrc)}</span>
      <span${effReady ? ' class="ds-mono-pct-ready"' : ''}>${esc(pct)}</span>
    </div>
    <div class="ds-sense-list">${monoRowsHtml}</div>`;
}

function dgApplyDictExtraToDom(ptId, extra) {
  if (!ptId || !extra) return;
  const escId = CSS.escape(String(ptId));
  const pitchEl = document.querySelector(`[data-dg-pitch-for="${escId}"]`);
  if (pitchEl) {
    if (extra.pitchHtml) {
      pitchEl.innerHTML = extra.pitchHtml;
      pitchEl.hidden = false;
    } else {
      pitchEl.hidden = true;
    }
  }
  const monoEl = document.querySelector(`[data-dg-mono-for="${escId}"]`);
  if (monoEl) {
    const html = dgBuildGrammarMonoSectionHtml(extra);
    if (html) {
      monoEl.innerHTML = html;
      monoEl.hidden = false;
    } else {
      monoEl.hidden = true;
    }
  }
  const badgeEl = document.querySelector(`[data-dg-mono-badge-for="${escId}"]`);
  if (badgeEl) badgeEl.hidden = !(extra.monoDefs && extra.monoDefs.length);
  const sepEl = document.querySelector(`[data-dg-mono-sep-for="${escId}"]`);
  if (sepEl) sepEl.hidden = !(extra.monoDefs && extra.monoDefs.length);
  const hitsEl = document.querySelector(`[data-dg-hits-for="${escId}"]`);
  if (hitsEl && extra.libHits > 0) {
    const baseHits = Number(hitsEl.getAttribute('data-dg-base-hits') || 0);
    const effHits = Math.max(baseHits, extra.libHits);
    if (effHits > 0) {
      hitsEl.textContent = `${effHits}× in your anime`;
      hitsEl.hidden = false;
      const hSep = document.querySelector(`[data-dg-hits-sep-for="${escId}"]`);
      if (hSep) hSep.hidden = false;
    }
  }
}

async function dgHydrateLessonDictExtras() {
  if (dgViewMode === 'cinema' || dgMapOpen || !dgPoints.length) return;
  const idx = dgPoints.findIndex(p => p && p.id === dgFocusedId);
  const center = idx >= 0 ? idx : 0;
  const targets = [];
  for (const offset of [0, 1, -1, 2]) {
    const pt = dgPoints[center + offset];
    if (pt && pt.id && !dgDictExtraCache.has(pt.id) && !dgDictExtraInFlight.has(pt.id)) {
      targets.push(pt);
    }
  }
  if (!targets.length) return;
  for (const pt of targets) {
    const ptId = String(pt.id);
    dgDictExtraInFlight.add(ptId);
    (async () => {
      try {
        const cands = dgExtractDictAnchorCandidates(pt);
        let pitch = null;
        let pitchReading = '';
        let monoDefs = [];
        let monoToks = [];
        let monoSource = '';
        let monoCompPct = null;
        let monoReady = false;
        let libHits = 0;
        let word = '';
        let reading = '';
        for (const item of cands) {
          if (pitch && monoDefs.length) break;
          if (item.pitchOnly && pitch) continue;
          const cand = item.word;
          const res = await api(`/api/dict/detail?word=${encodeURIComponent(cand)}`);
          const e = res && res.entry ? res.entry : null;
          if (!e) continue;
          if (!pitch && Array.isArray(e.pitch) && e.pitch.length) {
            pitch = e.pitch;
            pitchReading = e.reading || e.word || cand;
          }
          if (!item.pitchOnly && !monoDefs.length && Array.isArray(e.mono_defs) && e.mono_defs.length) {
            monoDefs = e.mono_defs;
            monoToks = Array.isArray(res.mono_tokenized) ? res.mono_tokenized : [];
            monoSource = e.mono_source || '';
            monoCompPct = typeof e.mono_comp_pct === 'number' ? e.mono_comp_pct : null;
            monoReady = !!e.mono_ready;
            word = e.word || cand;
            reading = e.reading || '';
          }
          if (!item.pitchOnly && Number(res.library_hits || 0) > libHits) {
            libHits = Number(res.library_hits || 0);
          }
        }
        const pitchHtml = (pitch && pitch.length && typeof renderPitchSvgGraph === 'function')
          ? renderPitchSvgGraph(pitchReading, pitch)
          : '';
        const extra = { pitchHtml, monoDefs, monoToks, monoSource, monoCompPct, monoReady, libHits, word, reading };
        dgDictExtraCache.set(ptId, extra);
        dgApplyDictExtraToDom(ptId, extra);
      } catch {} finally {
        dgDictExtraInFlight.delete(ptId);
      }
    })();
  }
}

function dgRenderLessonHtml(pt) {
  const id = String(pt.id || '');
  const isFocus = id === dgFocusedId;
  const isSettled = pt.state === 'settled';
  const pattern = String(pt.pattern || '');
  const reading = String(pt.reading || '');
  const showReading = reading && reading !== pattern && reading !== pattern.replace(/^[〜～]+/, '');

  const hasAsciiSpaces = /[A-Za-z]\s+[A-Za-z]/.test(pattern);
  const patternHtml = (!hasAsciiSpaces && Array.isArray(pt.pattern_tokens) && pt.pattern_tokens.length)
    ? renderGrammarTokensHtml(pt.pattern_tokens, { sentence: pattern, hideKnownFuri: true })
    : esc(pattern);

  const cachedExtra = dgDictExtraCache.get(id) || null;
  const hasCachedMono = !!(cachedExtra && cachedExtra.monoDefs && cachedExtra.monoDefs.length);
  const cachedPitchHtml = (cachedExtra && cachedExtra.pitchHtml) ? cachedExtra.pitchHtml : '';
  const cachedMonoHtml = hasCachedMono ? dgBuildGrammarMonoSectionHtml(cachedExtra) : '';

  const examples = Array.isArray(pt.examples) ? pt.examples : [];
  const baseHits = Math.max(examples.length, Number(pt.corpus_hits || pt.library_hits || 0));
  const effHits = Math.max(baseHits, Number(cachedExtra?.libHits || 0));

  const nearList = Array.isArray(pt.near) ? pt.near.slice(0, 4) : [];
  const nearFooterHtml = nearList.length
    ? `<div class="dg-near-footer"><span class="dg-formula-k">Compare</span><div class="dg-near-pills">${nearList.map(n => {
        const nid = typeof n === 'string' ? n : String(n.id || '');
        const npat = typeof n === 'string' ? n : String(n.pattern || n.id || '');
        const ntitle = (n && typeof n === 'object' && n.meaning_short) ? ` title="${esc(n.meaning_short)}"` : '';
        return `<button type="button" class="dg-near-pill" data-dg-jump-id="${esc(nid)}"${ntitle}>${esc(npat)}</button>`;
      }).join('')}</div></div>`
    : '';

  const structureText = String(pt.structure || '').trim();
  const formulaRailHtml = dgRenderStructureFormulaHtml(structureText);

  const starsHtml = typeof dsRenderStarsHtml === 'function'
    ? dsRenderStarsHtml(dgDefaultStarsForPoint(pt))
    : '';

  const metaBits = [];
  if (pt.jlpt) metaBits.push(`<span class="ds-meta-bit is-jlpt">${esc(pt.jlpt)}</span>`);
  if (starsHtml) metaBits.push(`<span class="ds-meta-bit">${starsHtml}</span>`);
  const hitsPart = `<span class="ds-meta-sep" data-dg-hits-sep-for="${esc(id)}" aria-hidden="true"${effHits > 0 ? '' : ' hidden'}>·</span><span class="ds-meta-bit is-lib" data-dg-hits-for="${esc(id)}" data-dg-base-hits="${baseHits}"${effHits > 0 ? '' : ' hidden'}>${effHits}× in your anime</span>`;

  const metaStripHtml = `
    <div class="ds-meta-strip dg-meta-strip">
      <span class="ds-meta-bit is-mono" data-dg-mono-badge-for="${esc(id)}"${hasCachedMono ? '' : ' hidden'}>国語辞典</span><span class="ds-meta-sep" data-dg-mono-sep-for="${esc(id)}" aria-hidden="true"${hasCachedMono ? '' : ' hidden'}>·</span>${metaBits.join('<span class="ds-meta-sep" aria-hidden="true">·</span>')}${hitsPart}
    </div>`;

  const examplesHtml = examples.map((ex, idx) => {
    const jp = String(ex.jp || '');
    const en = String(ex.en || '').trim();
    const animeId = String(ex.anime_id || '');
    const showTitle = String(ex.show_title || ex.anime_title || '');
    const epLabel = String(ex.ep_label || '');
    const hasClip = !!dgResolveAudioUrl(ex);
    const hlRange = dgFindHighlightRange(jp, ex);
    const jpHtml = renderGrammarTokensHtml(ex.tokens, {
      sentence: jp,
      hlRange,
      animeId,
      title: showTitle,
      hideKnownFuri: true,
    });
    const tsStr = (typeof ex.start_sec === 'number' && typeof fmtClock === 'function' && (showTitle || epLabel || ex.start_sec > 0))
      ? fmtClock(Math.floor(ex.start_sec))
      : '';
    const epMeta = [epLabel, tsStr].filter(Boolean).join(' · ');
    const thumbUrl = dgResolveExampleCoverUrl(ex);
    const thumbHtml = thumbUrl ? `<img class="ds-ex-thumb" src="${esc(thumbUrl)}" alt="" loading="lazy">` : '';
    const exKey = dgExampleKey(id, idx);
    const queued = dgQueuedKeys.has(exKey);
    const prevJp = String(ex.prev_jp || '').trim();
    const prevEn = String(ex.prev_en || '').trim();
    const nextJp = String(ex.next_jp || '').trim();
    const nextEn = String(ex.next_en || '').trim();
    const hasSceneCtx = !!(prevJp || nextJp);
    const sceneOpen = hasSceneCtx && dgOpenScenes.has(exKey);
    const seenByUser = !!ex.seen_by_user;
    const ol = ex.oracle_lesson && typeof ex.oracle_lesson === 'object' ? ex.oracle_lesson : null;

    const playBtnHtml = hasClip
      ? `<button type="button" class="sango-orb dg-ex-act" data-dg-ex-play="${esc(id)}" data-dg-ex-idx="${idx}" title="Play scene clip" aria-label="Play clip">
           <svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="8 5 19 12 8 19 8 5"/></svg>
         </button>`
      : '';

    const addBtnHtml = `<button type="button" class="sango-orb dg-ex-act${queued ? ' is-queued' : ''}" data-dg-ex-card="${esc(id)}" data-dg-ex-idx="${idx}" title="${queued ? 'Queued in Card Creator' : 'Create Anki Card from this scene'}" aria-label="Create Anki Card">
        ${queued
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'}
      </button>`;

    const seenHtml = seenByUser ? `<span class="dg-ex-seen">watched</span>` : '';
    const sceneBtnHtml = hasSceneCtx
      ? `<button type="button" class="dg-scene-toggle" data-dg-scene-key="${esc(exKey)}" aria-expanded="${sceneOpen ? 'true' : 'false'}">${sceneOpen ? 'Hide scene' : 'Scene'}</button>`
      : '';

    const prevBeatHtml = prevJp
      ? `<div class="dg-scene-beat is-prev"${sceneOpen ? '' : ' hidden'}><div class="dg-scene-jp">${esc(prevJp)}</div>${prevEn ? `<div class="dg-scene-en">${esc(prevEn)}</div>` : ''}</div>`
      : '';
    const nextBeatHtml = nextJp
      ? `<div class="dg-scene-beat is-next"${sceneOpen ? '' : ' hidden'}><div class="dg-scene-jp">${esc(nextJp)}</div>${nextEn ? `<div class="dg-scene-en">${esc(nextEn)}</div>` : ''}</div>`
      : '';

    const enHtml = en
      ? `<div class="dg-ex-en">${esc(en)}</div>`
      : `<div class="dg-ex-en is-translating" data-dg-need-en="${esc(jp)}"></div>`;

    const oracleWhisper = ol && ol.why_here
      ? `<div class="dg-notes-oracle">${ol.scene_setup ? `<strong>${dgFormatProseHtml(ol.scene_setup)}</strong> ` : ''}${dgFormatProseHtml(ol.why_here)}</div>`
      : '';

    return `
      <div class="dg-ex-row ds-ex-card${sceneOpen ? ' is-scene-open' : ''}" data-dg-ex-idx="${idx}">
        ${prevBeatHtml}
        <div class="dg-ex-jp ds-ex-sent" data-dg-jp-pt="${esc(id)}" data-dg-jp-idx="${idx}">${jpHtml}</div>
        ${enHtml}
        <div class="ds-ex-meta">
          <div class="ds-ex-src">
            ${thumbHtml}
            ${showTitle ? `<strong style="font-weight:700;color:rgba(255,255,255,.88)">${esc(showTitle)}</strong>` : ''}
            ${epMeta ? `<span>${esc(epMeta)}</span>` : ''}
            ${seenHtml}
            ${sceneBtnHtml}
          </div>
          <div class="ds-ex-acts">${playBtnHtml}${addBtnHtml}</div>
        </div>
        ${oracleWhisper}
        ${nextBeatHtml}
      </div>`;
  }).join('');

  const isPri = !!pt.priority && !pt.ignored;
  const isIgn = !!pt.ignored;
  const ptQueued = dgQueuedKeys.has(`pt:${id}`);
  const watchedEx = dgGetWatchedCinemaExample(pt);
  const watchedTitle = watchedEx ? String(watchedEx.show_title || watchedEx.anime_title || '').trim() : '';
  const watchedEp = watchedEx ? String(watchedEx.ep_label || '').trim() : '';
  const watchedSrc = watchedTitle ? `${watchedTitle}${watchedEp ? ` · ${watchedEp}` : ''}` : 'Watched episode';
  const cinemaHeroHtml = watchedEx
    ? `<button type="button" class="dg-cinema-hero-orb-btn" data-dg-launch-cinema="${esc(id)}" title="Cinema unlocked · ${esc(watchedSrc)}" aria-label="Watch Cinema (${esc(watchedSrc)})">
         ${DG_POPCORN_SVG}
       </button>`
    : '';

  const meaningRowHtml = pt.meaning_short ? dgRenderMeaningLeadHtml(pt.meaning_short) : '';
  const intuitionHtml = pt.intuition ? dgRenderNotesProseHtml(pt.intuition) : '';
  const regRaw = String(pt.register || '').trim();
  const regKey = regRaw.toLowerCase();
  const regToneCls = /casual|spoken|colloq|slang/.test(regKey)
    ? ' is-spoken'
    : (/formal|literary|written|keigo|polite/.test(regKey) ? ' is-formal' : '');
  const regBadgeHtml = regRaw ? `<span class="dg-reg-chip${regToneCls}">${esc(regRaw)}</span>` : '';

  return `
    <article class="dg-lesson${isFocus ? ' is-focus' : ''}${isSettled ? ' is-settled' : ''}${isPri ? ' is-priority' : ''}${isIgn ? ' is-ignored' : ''}${watchedEx ? ' has-cinema-unlock' : ''}" data-grammar-id="${esc(id)}">
      <div class="ds-topbar dg-lesson-topbar">
        <div class="ds-crumbs"><span class="ds-crumb-title">Sango Dictionary · Grammar</span></div>
        <div class="ds-top-acts">
          <button type="button" class="cs-shot-dm-btn" data-dg-share-dm="${esc(id)}" title="Send grammar in DMs" aria-label="Send grammar in DMs">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          </button>
          <button type="button" class="cs-shot-dm-btn${ptQueued ? ' is-queued' : ''}" data-dg-make-card="${esc(id)}" title="${ptQueued ? 'Queued in Card Creator' : 'Create Anki Card for this grammar'}" aria-label="Create Anki Card">
            ${ptQueued
              ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>'
              : '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'}
          </button>
        </div>
      </div>

      <header class="ds-hero dg-head dg-lesson-hero">
        <div class="ds-hero-main">
          <div class="dg-hero-left">
            ${cinemaHeroHtml}
            <div class="ds-word-stack dg-title-group">
              <h2 class="dg-pattern ds-headword">${patternHtml}</h2>
              ${showReading ? `<div class="dg-reading ds-reading">${esc(reading)}</div>` : ''}
            </div>
          </div>
          <div class="ds-pitch-box dg-pitch-box" data-dg-pitch-for="${esc(id)}"${cachedPitchHtml ? '' : ' hidden'}>${cachedPitchHtml}</div>
        </div>
        ${metaStripHtml}
        <div class="ds-status-bar is-fused-bar dg-status-bar">
          ${dgBuildContinuumBarHtml(pt, 'is-textbook-head')}
          <button type="button" class="ds-st-btn ds-st-side dg-side-btn is-ign${isIgn ? ' on' : ''}" data-dg-toggle-ignore="${esc(id)}" aria-pressed="${isIgn ? 'true' : 'false'}" title="${isIgn ? 'Ignored (click to restore)' : 'Ignore (skip in active queue)'}" aria-label="Ignore">—</button>
        </div>
      </header>

      <div class="ds-sections-stack">
        ${(formulaRailHtml || meaningRowHtml || intuitionHtml || nearFooterHtml) ? `
        <div class="ds-tile dg-notes-core-tile">
          <div class="ds-tile-hd"><span>Meaning &amp; Intuition</span>${regBadgeHtml}</div>
          ${formulaRailHtml}
          ${meaningRowHtml}
          ${intuitionHtml}
          ${nearFooterHtml}
        </div>` : ''}

        <div class="ds-tile" data-dg-mono-for="${esc(id)}"${cachedMonoHtml ? '' : ' hidden'}>${cachedMonoHtml}</div>

        <div class="ds-tile">
          <div class="ds-tile-hd">
            <span>Immersion Sentences · Your Library</span>
            <span>${examples.length} sentence${examples.length === 1 ? '' : 's'}</span>
          </div>
          ${examplesHtml
            ? `<div class="ds-ex-list dg-examples">${examplesHtml}</div>`
            : `<div style="font-size:12.5px;color:var(--faint);padding:4px 0">No local anime sentences matched yet for this grammar point.</div>`}
        </div>
      </div>
    </article>`;
}

function dgRenderCinemaLockedHtml(pt) {
  const id = String((pt && pt.id) || '');
  const pat = String((pt && pt.pattern) || '');
  const unlockedPeer = dgPoints.find(p => p && p.id !== id && dgPointHasWatchedCinema(p)) || null;
  const peerBtn = unlockedPeer
    ? `<button type="button" class="dg-cinema-lock-btn is-primary" data-dg-launch-cinema="${esc(unlockedPeer.id)}">✦ Jump to unlocked scene · ${esc(unlockedPeer.pattern || '')}</button>`
    : '';
  return `
    <div class="dg-cinema-locked" data-grammar-id="${esc(id)}">
      <div class="dg-cinema-locked-spark" aria-hidden="true">✦</div>
      <h2 class="dg-cinema-locked-title">${esc(pat)}</h2>
      <p class="dg-cinema-locked-desc">Cinema unlocks automatically once you watch an episode featuring this grammar — zero spoilers from unwatched episodes.</p>
      <div class="dg-cinema-locked-acts">
        <button type="button" class="dg-cinema-lock-btn" data-dg-view-mode="notes">Read in Textbook</button>
        ${peerBtn}
      </div>
    </div>`;
}

function dgBindCinemaFrameFallback() {
  const img = $('#dg-stream-track .dg-cinema-frame-img');
  if (!img) return;
  img.addEventListener('error', () => {
    const box = img.parentElement;
    if (box && !box.querySelector('.dg-cinema-frame-fallback')) {
      const fb = document.createElement('div');
      fb.className = 'dg-cinema-frame-fallback';
      fb.setAttribute('aria-hidden', 'true');
      box.insertBefore(fb, img);
    }
    img.hidden = true;
  });
}

function dgRenderStream() {
  const stream = $('#dg-stream');
  const track = $('#dg-stream-track');
  if (!track) return;

  if (stream) stream.classList.toggle('is-cinema-mode', dgViewMode === 'cinema');

  if (dgLoading && !dgPoints.length) {
    track.innerHTML = `<div class="dg-empty">Loading…</div>`;
    return;
  }
  if (!dgPoints.length) {
    track.innerHTML = `<div class="dg-empty">${dgQuery.trim() ? 'No matching grammar.' : 'No grammar entries.'}</div>`;
    return;
  }

  const hasMore = dgPoints.length < dgFilteredTotal;

  if (dgViewMode === 'cinema') {
    const focused = dgPointIndex.get(dgFocusedId) || dgPoints[0];
    if (focused && focused.id !== dgFocusedId) dgFocusedId = focused.id;

    if (!dgPointHasWatchedCinema(focused)) {
      dgStopCinemaAudio();
      if (stream) stream.classList.remove('is-cinema-mode');
      track.innerHTML = dgRenderCinemaLockedHtml(focused);
      dgSyncViewSegButtons();
      return;
    }

    track.innerHTML = dgRenderCinemaHtml(focused);

    dgBindCinemaFrameFallback();
    dgAttachCinemaVideo(focused);
    dgCinemaCamTarget.measured = false;
    dgCinemaP = 0;
    dgCinemaBeat = 1;
    dgCinemaAnim = null;
    dgCinemaTargetP = dgCinemaBeatTarget(1);
    dgCinemaRenderP = dgCinemaTargetP;
    dgCinemaP = dgCinemaTargetP;
    dgSyncCinemaViewportHeight();
    dgBuildCinemaCache();
    // Seat cleanly at the top of the runway (just below the top prev-handoff buffer if present!)
    if (stream) {
      const prevBufEl = track.querySelector('.dg-cinema-prev-handoff');
      const prevBuf = prevBufEl ? prevBufEl.offsetHeight : 0;
      dgCinemaSyncingScroll = true;
      stream.scrollTop = prevBuf;
      dgCinemaLastScrollTop = prevBuf;
      dgCinemaSyncingScroll = false;
    }
    requestAnimationFrame(() => {
      dgSyncCinemaViewportHeight();
      dgBuildCinemaCache();
      dgFitCinemaSingleLines();
      dgApplyCinemaFrame(dgCinemaRenderP);
      // Cinema Mode defaults to autoplay cleanly on entry / lesson load
      if (dgMode === 'grammar' && !dgMapOpen && dgViewMode === 'cinema') {
        dgStartCinemaAutoPlay();
      }
    });
    dgApplyCinemaFrame(dgCinemaRenderP);
  } else {
    track.innerHTML = `
      <div id="dg-textbook-chapters-host">${dgRenderChaptersHtml()}</div>`
      + dgPoints.map(dgRenderLessonHtml).join('')
      + (hasMore ? `<button type="button" class="dg-load-more">More</button>` : '');
  }

  const moreBtn = track.querySelector('.dg-load-more');
  if (moreBtn) {
    moreBtn.addEventListener('click', () => loadMoreGrammarStream());
  }

  dgHydrateMissingTokens();
  dgHydrateMissingExampleEn();
  dgHydrateLessonDictExtras();
  dgUpdateFocusVisuals();
}

const dgEnHydrateInFlight = new Set();
async function dgHydrateMissingExampleEn() {
  const missing = [];
  const seen = new Set();
  // Always prioritize the currently focused lesson FIRST so on-screen examples translate immediately!
  const focusedPt = dgFocusedId ? dgPointIndex.get(dgFocusedId) : null;
  const orderedPts = focusedPt
    ? [focusedPt, ...dgPoints.filter(p => p && p.id !== focusedPt.id)]
    : dgPoints;
  for (const pt of orderedPts) {
    for (const ex of (pt.examples || [])) {
      const jp = String((ex && ex.jp) || '').trim();
      const en = String((ex && ex.en) || '').trim();
      if (jp && !en && !seen.has(jp) && !dgEnHydrateInFlight.has(jp)) {
        seen.add(jp);
        missing.push(jp);
        if (missing.length >= 16) break;
      }
    }
    if (missing.length >= 16) break;
  }
  if (!missing.length) return;
  missing.forEach(s => dgEnHydrateInFlight.add(s));
  try {
    const res = await api('/api/grammar/translate-examples', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sentences: missing }),
    });
    const map = (res && res.translations && typeof res.translations === 'object') ? res.translations : {};
    let applied = 0;
    for (const pt of dgPoints) {
      for (const ex of (pt.examples || [])) {
        const jp = String((ex && ex.jp) || '').trim();
        if (jp && !String(ex.en || '').trim() && typeof map[jp] === 'string' && map[jp].trim()) {
          ex.en = map[jp].trim();
          applied++;
        }
      }
    }
    if (applied > 0) {
      document.querySelectorAll('[data-dg-need-en]').forEach(el => {
        const jp = (el.getAttribute('data-dg-need-en') || '').trim();
        if (jp && typeof map[jp] === 'string' && map[jp].trim()) {
          el.textContent = map[jp].trim();
          el.classList.remove('is-translating');
          el.removeAttribute('data-dg-need-en');
        }
      });
    }
  } catch {
  } finally {
    missing.forEach(s => dgEnHydrateInFlight.delete(s));
  }
}

function dgSyncCinemaViewportHeight() {
  const stream = $('#dg-stream');
  if (!stream) return;
  const h = stream.clientHeight;
  if (h > 180) {
    stream.style.setProperty('--dg-stream-h', `${h}px`);
  }
}

function dgCinemaPrevBuf() {
  const el = $('#dg-stream-track .dg-cinema-prev-handoff');
  return el ? el.offsetHeight : 0;
}

function dgBuildCinemaCache() {
  const vp = $('#dg-stream-track .dg-cinema-viewport');
  const runway = $('#dg-stream-track .dg-cinema-runway');
  if (!vp || !runway) {
    dgCinemaCache = null;
    return null;
  }
  dgCinemaCache = {
    vp,
    runway,
    b1: vp.querySelector('.dg-b1'),
    b2: vp.querySelector('.dg-b2'),
    b3Layer: vp.querySelector('.dg-b3'),
    b3Segs: [...vp.querySelectorAll('[data-dg-b3-seg]')],
    b3Pips: [...vp.querySelectorAll('.dg-b3-subdots .dg-subbeat-pip')],
    b45El: vp.querySelector('.dg-b45'),
    bgRig: vp.querySelector('.dg-camera-bg'),
    subRig: vp.querySelector('.dg-camera-sub-rig'),
    b5Segs: [...vp.querySelectorAll('[data-dg-b5-seg]')],
    b5Pips: [...vp.querySelectorAll('.dg-b5-subdots .dg-subbeat-pip')],
    beatBtns: [...vp.querySelectorAll('.dg-beat-dot-btn')],
  };
  return dgCinemaCache;
}

function dgEnsureCinemaLoop() {
  if (dgCinemaLoopRaf) return;
  dgCinemaLastTs = performance.now();
  dgCinemaLoopRaf = requestAnimationFrame(dgCinemaTick);
}

function dgAnimateCinemaToP(targetP, durationMs = 320) {
  const clamped = dgClamp01(targetP);
  clearTimeout(dgCinemaSnapTimer);
  dgCinemaTargetP = clamped;
  dgCinemaAnim = {
    from: dgCinemaRenderP,
    to: clamped,
    t0: performance.now(),
    dur: Math.max(120, durationMs),
  };
  dgEnsureCinemaLoop();
}

function dgCinemaTick(now) {
  dgCinemaLoopRaf = 0;
  if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema') {
    dgCinemaAnim = null;
    return;
  }
  const dt = Math.min(0.05, Math.max(0.001, (now - dgCinemaLastTs) / 1000));
  dgCinemaLastTs = now;

  let keepGoing = false;
  if (dgCinemaAnim) {
    const t = dgClamp01((now - dgCinemaAnim.t0) / dgCinemaAnim.dur);
    const eased = 1 - Math.pow(1 - t, 3);
    const nextP = dgCinemaAnim.from + (dgCinemaAnim.to - dgCinemaAnim.from) * eased;
    dgCinemaRenderP = nextP;
    dgCinemaTargetP = dgCinemaAnim.to;
    const stream = $('#dg-stream');
    const c = dgCinemaCache || dgBuildCinemaCache();
    if (stream && c && c.runway && c.vp) {
      const prevBuf = dgCinemaPrevBuf();
      const scrollable = Math.max(1, c.runway.offsetHeight - c.vp.offsetHeight);
      const top = prevBuf + Math.round(nextP * scrollable);
      dgCinemaSyncingScroll = true;
      stream.scrollTop = top;
      dgCinemaLastScrollTop = top;
      dgCinemaSyncingScroll = false;
    }
    if (t >= 1) {
      dgCinemaRenderP = dgCinemaAnim.to;
      dgCinemaAnim = null;
    } else {
      keepGoing = true;
    }
  } else {
    const diff = dgCinemaTargetP - dgCinemaRenderP;
    if (Math.abs(diff) <= 0.00025) {
      dgCinemaRenderP = dgCinemaTargetP;
    } else {
      const alpha = 1 - Math.exp(-16 * dt);
      dgCinemaRenderP += diff * alpha;
      keepGoing = true;
    }
  }

  dgApplyCinemaFrame(dgCinemaRenderP);
  if (keepGoing) {
    dgCinemaLoopRaf = requestAnimationFrame(dgCinemaTick);
  }
}

function dgPositionCinemaAt(targetP, smooth = false) {
  const clamped = dgClamp01(targetP);
  clearTimeout(dgCinemaSnapTimer);
  if (smooth) {
    dgAnimateCinemaToP(clamped, 320);
    return;
  }
  dgCinemaAnim = null;
  dgCinemaTargetP = clamped;
  dgCinemaRenderP = clamped;
  const stream = $('#dg-stream');
  const c = dgCinemaCache || dgBuildCinemaCache();
  if (stream && c && c.runway && c.vp) {
    const prevBuf = dgCinemaPrevBuf();
    const scrollable = Math.max(1, c.runway.offsetHeight - c.vp.offsetHeight);
    const top = prevBuf + Math.round(clamped * scrollable);
    dgCinemaSyncingScroll = true;
    stream.scrollTop = top;
    dgCinemaLastScrollTop = top;
    dgCinemaSyncingScroll = false;
  }
  dgApplyCinemaFrame(clamped);
}

async function dgRetreatInfiniteCinema() {
  if (dgCinemaAutoAdvancing) return;
  const prevRef = dgPrevPreviewPoint(dgFocusedId);
  if (!prevRef || !prevRef.id) return;
  dgCinemaAutoAdvancing = true;
  clearTimeout(dgCinemaHandoffTimer);

  if (!dgPointIndex.has(prevRef.id)) {
    try {
      const res = await api(`/api/grammar/point?id=${encodeURIComponent(prevRef.id)}`);
      if (res && res.point) {
        dgPoints.unshift(res.point);
        dgPointIndex.set(res.point.id, res.point);
      }
    } catch {}
  }
  const prevPt = dgPointIndex.get(prevRef.id);
  if (!prevPt) {
    dgCinemaHandoffTimer = setTimeout(() => { dgCinemaAutoAdvancing = false; }, 450);
    return;
  }

  dgStopCinemaAudio();
  dgCinemaAutoPlayedId = prevPt.id;
  dgCinemaReplayedId = prevPt.id;
  dgFocusedId = prevPt.id;
  dgRenderStream();
  dgPositionCinemaAt(dgCinemaBeatTarget(6), false);
  const vp = $('#dg-stream-track .dg-cinema-viewport');
  if (vp) {
    vp.classList.add('is-entering');
    requestAnimationFrame(() => {
      dgFitCinemaSingleLines();
      dgUpdateCinemaScroll();
      requestAnimationFrame(() => vp.classList.remove('is-entering'));
    });
  }
  dgSyncSpineActive();
  dgCinemaHandoffTimer = setTimeout(() => { dgCinemaAutoAdvancing = false; }, 680);
}

async function dgAdvanceInfiniteCinema() {
  if (dgCinemaAutoAdvancing) return;
  dgCinemaAutoAdvancing = true;
  clearTimeout(dgCinemaHandoffTimer);

  const completedId = dgFocusedId;
  const completedPt = dgPointIndex.get(completedId);
  // Automatically mark the completed grammar point as settled (known) on scroll-through!
  if (completedId && (!completedPt || completedPt.state !== 'settled')) {
    dgPersistGrammarState(completedId, 'settled', true);
  }

  let idx = dgPoints.findIndex(p => p.id === completedId);
  if (idx >= dgPoints.length - 2 && dgPoints.length < dgFilteredTotal && !dgLoadingMore) {
    await loadMoreGrammarStream();
    idx = dgPoints.findIndex(p => p.id === completedId);
  }

  const nextPt = idx >= 0 && idx + 1 < dgPoints.length ? dgPoints[idx + 1] : null;
  if (nextPt) {
    dgStopCinemaAudio();
    dgCinemaAutoPlayedId = '';
    dgCinemaReplayedId = '';
    dgFocusedId = nextPt.id;
    dgRenderStream();
    dgPositionCinemaAt(0.0, false);
    const vp = $('#dg-stream-track .dg-cinema-viewport');
    if (vp) {
      vp.classList.add('is-entering');
      requestAnimationFrame(() => {
        dgFitCinemaSingleLines();
        dgUpdateCinemaScroll();
        requestAnimationFrame(() => vp.classList.remove('is-entering'));
      });
    }
    dgSyncSpineActive();
    dgCinemaHandoffTimer = setTimeout(() => { dgCinemaAutoAdvancing = false; }, 680);
    return;
  }

  const nextCh = dgNextChapterId(dgChapter);
  if (nextCh) {
    dgStopCinemaAudio();
    dgChapter = nextCh;
    dgFocusedId = '';
    dgCinemaAutoPlayedId = '';
    dgRenderChapters();
    const stream = $('#dg-stream');
    if (stream) stream.scrollTop = 0;
    await loadGrammarStream(true);
    dgCinemaHandoffTimer = setTimeout(() => { dgCinemaAutoAdvancing = false; }, 680);
    return;
  }

  dgCinemaHandoffTimer = setTimeout(() => { dgCinemaAutoAdvancing = false; }, 680);
}

function dgApplyUkabuEl(el, st) {
  if (!el) return;
  // Pure GPU-composited properties ONLY (opacity + translate3d + scale — ZERO per-frame Gaussian blur paint!)
  el.style.opacity = st.op.toFixed(3);
  el.style.transform = `translate3d(0, ${st.y.toFixed(1)}px, 0) scale(${st.scale.toFixed(4)})`;
  el.classList.toggle('is-active', st.op > 0.02);
}

function dgUpdateCinemaScroll() {
  if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema') return;
  if (dgCinemaSyncingScroll) return;
  const stream = $('#dg-stream');
  const c = dgCinemaCache && document.contains(dgCinemaCache.vp) ? dgCinemaCache : dgBuildCinemaCache();
  if (!stream || !c || !c.runway || !c.vp) return;

  const curTop = stream.scrollTop;
  // Async scroll events dispatched by our own programmatic dgCinemaTick scrollTop sync have curTop === dgCinemaLastScrollTop!
  // Never let our own programmatic scroll sync cancel dgCinemaAnim mid-glide!
  if (dgCinemaAnim && Math.abs(curTop - dgCinemaLastScrollTop) <= 3) {
    return;
  }
  if (Math.abs(curTop - dgCinemaLastScrollTop) > 0.5) {
    dgCinemaLastScrollDir = curTop >= dgCinemaLastScrollTop ? 1 : -1;
    dgCinemaLastScrollTop = curTop;
  }
  dgCinemaAnim = null;

  const prevBuf = dgCinemaPrevBuf();
  const scrollable = Math.max(1, c.runway.offsetHeight - c.vp.offsetHeight);
  const p = dgClamp01((curTop - prevBuf) / scrollable);

  // Backward scroll handoff into previous grammar title!
  if (prevBuf > 0 && curTop <= 18 && !dgCinemaAutoAdvancing) {
    dgRetreatInfiniteCinema();
    return;
  }

  // Forward Infinite Scroll: scrolling past Beat 6 tail settles current point and flows into next!
  const maxScroll = Math.max(1, stream.scrollHeight - stream.clientHeight);
  if (curTop >= maxScroll - 24 && p >= 0.985 && !dgCinemaAutoAdvancing && dgFocusedId) {
    clearTimeout(dgCinemaSnapTimer);
    dgAdvanceInfiniteCinema();
    return;
  }

  dgCinemaTargetP = p;
  dgEnsureCinemaLoop();
  dgScheduleCinemaDetentSnap();
}

function dgApplyCinemaFrame(pIn) {
  if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema') return;
  const c = dgCinemaCache && document.contains(dgCinemaCache.vp) ? dgCinemaCache : dgBuildCinemaCache();
  if (!c || !c.vp) return;
  const { vp } = c;
  const p = dgClamp01(pIn);
  const prevBeat = dgCinemaBeat;
  dgCinemaP = p;

  const tl = dgCinemaTimeline;
  const beat = p < tl.b2Start
    ? 1
    : (p < tl.b3Start
      ? 2
      : (p < tl.b4Start
        ? 3
        : (p < tl.b4End
          ? 4
          : (p < tl.zoomOutEnd ? 5 : 6))));
  dgCinemaBeat = beat;

  // Beat 1: Particle
  const b1Fade = Math.min(0.045, tl.b1End * 0.36);
  const b1St = dgUkabuWindow(p, 0.0, tl.b1End, { fadeIn: 0.01, fadeOut: b1Fade, yDist: 18, maxBlur: 0, startVisible: true });
  dgApplyUkabuEl(c.b1, b1St);

  // Beat 2: Translation
  const b2Fade = Math.min(0.036, (tl.b2End - tl.b2Start) * 0.30);
  const b2St = dgUkabuWindow(p, tl.b2Start, tl.b2End, { fadeIn: b2Fade, fadeOut: b2Fade, yDist: 20, maxBlur: 0 });
  dgApplyUkabuEl(c.b2, b2St);

  // Beat 3: Standardized Forward Explanation & Spoken Voice sub-beats
  const b3Visible = p >= tl.b3Start - 0.005 && p <= tl.b3End + 0.005;
  if (c.b3Layer) {
    c.b3Layer.style.opacity = b3Visible ? '1' : '0';
    c.b3Layer.classList.toggle('is-active', b3Visible);
  }
  if (c.b3Segs.length) {
    const n = c.b3Segs.length;
    const slice = (tl.b3End - tl.b3Start) / n;
    const gap = Math.min(0.010, slice * 0.12);
    let bestB3 = 0, bestB3Op = -1;
    for (let idx = 0; idx < n; idx++) {
      const s0 = tl.b3Start + idx * slice + (idx > 0 ? gap * 0.5 : 0);
      const s1 = tl.b3Start + (idx + 1) * slice - (idx < n - 1 ? gap * 0.5 : 0);
      const fade = Math.min(0.028, (s1 - s0) * 0.24);
      const st = dgUkabuWindow(p, s0, s1, { fadeIn: fade, fadeOut: fade, yDist: 18, maxBlur: 0 });
      dgApplyUkabuEl(c.b3Segs[idx], st);
      if (st.op > bestB3Op) { bestB3Op = st.op; bestB3 = idx; }
    }
    for (let idx = 0; idx < c.b3Pips.length; idx++) {
      c.b3Pips[idx].classList.toggle('on', idx === bestB3);
    }
  }

  // Beat 4, 5 & 6: Scene container on pure GPU compositor layer (ZERO video blur repaint!)
  const b4InSpan = Math.min(0.04, (tl.b4End - tl.b4Start) * 0.28);
  const b45In = dgEase(dgRamp(p, tl.b4Start, tl.b4Start + b4InSpan));
  const b45Out = dgEase(dgRamp(p, tl.b6End, 0.994));
  const b45Op = b45In * (1 - b45Out);
  const b45Scale = 0.968 + 0.032 * b45In - 0.018 * b45Out;
  const b45Y = (1 - b45In) * 14 - b45Out * 12;
  if (c.b45El) {
    c.b45El.style.opacity = b45Op.toFixed(3);
    c.b45El.style.transform = `translate3d(0, ${b45Y.toFixed(1)}px, 0) scale(${b45Scale.toFixed(4)})`;
    c.b45El.classList.toggle('is-active', b45Op > 0.02);
  }

  // Beat 5: TRUE 2D CAMERA ZOOM & PAN ONTO TARGET GRAMMAR PARTICLE -> HOLD -> ZOOM OUT!
  const frameBoxNow = vp.querySelector('.dg-cinema-frame-box');
  const liveW = frameBoxNow ? frameBoxNow.offsetWidth : 0;
  if (b45Op > 0.05 && (!dgCinemaCamTarget.measured || (liveW > 120 && Math.abs(liveW - dgCinemaCamTarget.frameW) > 12))) {
    dgFitCinemaSingleLines();
  }
  const zoomIn = dgEase(dgRamp(p, tl.b4End, tl.zoomInEnd));
  const zoomOut = dgEase(dgRamp(p, tl.oEnd, tl.zoomOutEnd));
  const focusAmt = zoomIn * (1 - zoomOut);
  const isMob = dgIsMobileFlow();

  const S = 1 + (isMob ? 0.34 : 0.48) * focusAmt;
  const { dx, dy, frameW, frameH } = dgCinemaCamTarget;
  // On desktop, lift zoomed target cleanly into the UPPER THIRD (~25% from top) well clear of the Oracle stage below!
  const targetY = isMob ? 0 : -frameH * 0.25;
  const subTx = (-S * dx) * focusAmt;
  const subTy = (targetY - S * dy) * focusAmt;

  const vidS = 1 + (isMob ? 0.20 : 0.34) * focusAmt;
  const maxPanX = (vidS - 1) * frameW * 0.48;
  const maxPanY = (vidS - 1) * frameH * 0.48;
  const bgTx = Math.max(-maxPanX, Math.min(maxPanX, subTx * 0.65));
  const bgTy = Math.max(-maxPanY, Math.min(maxPanY, subTy * 0.45));

  if (c.bgRig) {
    c.bgRig.style.transform = `translate3d(${bgTx.toFixed(1)}px, ${bgTy.toFixed(1)}px, 0) scale(${vidS.toFixed(4)})`;
  }
  if (c.subRig) {
    c.subRig.style.transform = `translate3d(${subTx.toFixed(1)}px, ${subTy.toFixed(1)}px, 0) scale(${S.toFixed(4)})`;
  }

  const dimOp = 0.82 * focusAmt;
  const scrimOp = b45In * (1 - 0.65 * focusAmt);

  // Beat 5 Oracle Sub-Beats
  if (c.b5Segs.length) {
    const n = c.b5Segs.length;
    const slice = (tl.oEnd - tl.oStart) / n;
    const gap = Math.min(0.008, slice * 0.10);
    let bestB5 = 0, bestB5Op = -1;
    for (let idx = 0; idx < n; idx++) {
      const s0 = tl.oStart + idx * slice + (idx > 0 ? gap * 0.5 : 0);
      const s1 = tl.oStart + (idx + 1) * slice - (idx < n - 1 ? gap * 0.5 : 0);
      const fade = Math.min(0.022, (s1 - s0) * 0.22);
      const st = dgUkabuWindow(p, s0, s1, { fadeIn: fade, fadeOut: fade, yDist: 14, maxBlur: 0 });
      dgApplyUkabuEl(c.b5Segs[idx], st);
      if (st.op > bestB5Op) { bestB5Op = st.op; bestB5 = idx; }
    }
    for (let idx = 0; idx < c.b5Pips.length; idx++) {
      c.b5Pips[idx].classList.toggle('on', idx === bestB5);
    }
  }

  vp.style.setProperty('--dg-p', p.toFixed(4));
  vp.style.setProperty('--dg-focus-amt', focusAmt.toFixed(3));
  vp.style.setProperty('--dg-scrim-op', scrimOp.toFixed(3));
  vp.style.setProperty('--dg-dim-op', dimOp.toFixed(3));

  if (vp.dataset.beat !== String(beat)) {
    vp.dataset.beat = String(beat);
    for (const btn of c.beatBtns) {
      const b = Number(btn.getAttribute('data-dg-beat-jump') || 0);
      btn.classList.toggle('on', b === beat);
      btn.setAttribute('aria-current', b === beat ? 'step' : 'false');
    }
  }

  // Video Choreography: Beat 4 plays, Beat 5 pauses, Beat 6 replays once, Beats 1-3 pause
  if (beat === 4 && (prevBeat !== 4 || (dgFocusedId && dgCinemaAutoPlayedId !== dgFocusedId))) {
    dgCinemaAutoPlayedId = dgFocusedId;
    dgPlayCinemaVideo({ restart: true });
  } else if (beat === 6 && (prevBeat !== 6 || (dgFocusedId && dgCinemaReplayedId !== dgFocusedId))) {
    dgCinemaReplayedId = dgFocusedId;
    dgPlayCinemaVideo({ restart: true });
  } else if (beat === 5 && prevBeat !== 5) {
    dgPauseCinemaVideo(true);
  } else if (beat < 4 && prevBeat >= 4) {
    dgPauseCinemaVideo(false);
  }
}

function dgGlideToBeat(beatNum) {
  dgPositionCinemaAt(dgCinemaBeatTarget(beatNum), true);
}

async function dgHydrateMissingTokens() {
  const acctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const acctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : dgActiveAccountId();
  const bookSeq = dgStreamSeq;
  const isStillValid = () => bookSeq === dgStreamSeq && ((typeof SangoAcct !== 'undefined') ? SangoAcct.isCurrent(acctGen, acctId) : (acctId === dgActiveAccountId()));
  const missing = [];
  for (const pt of dgPoints) {
    const exs = Array.isArray(pt.examples) ? pt.examples : [];
    exs.forEach((ex, idx) => {
      if (ex && ex.jp && (!Array.isArray(ex.tokens) || !ex.tokens.length) && !ex._tokHydrated) {
        ex._tokHydrated = true;
        missing.push({ pt, ex, idx });
      }
    });
  }
  if (!missing.length) return;
  for (const item of missing.slice(0, 6)) {
    if (!isStillValid()) return;
    try {
      const res = await api('/api/tokenize', {
        method: 'POST',
        acctGen,
        accountId: acctId,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: item.ex.jp }),
      });
      if (!isStillValid()) return;
      if (res && Array.isArray(res.tokens) && res.tokens.length) {
        item.ex.tokens = res.tokens;
        const el = document.querySelector(`.dg-ex-jp[data-dg-jp-pt="${CSS.escape(String(item.pt.id))}"][data-dg-jp-idx="${item.idx}"]`);
        if (el) {
          el.innerHTML = renderGrammarTokensHtml(item.ex.tokens, {
            sentence: item.ex.jp,
            hlRange: dgFindHighlightRange(item.ex.jp, item.ex),
            animeId: item.ex.anime_id || '',
            title: item.ex.show_title || item.ex.anime_title || '',
            hideKnownFuri: true,
          });
        }
      }
    } catch (e) {
      if (e?.isStaleAccount || !isStillValid()) return;
    }
  }
}

let dgProgrammaticScrollUntil = 0;

function dgUpdateFocusVisuals(preserveSpineScroll = false) {
  const track = $('#dg-stream-track');
  if (!track) return;
  track.querySelectorAll('.dg-lesson').forEach(el => {
    el.classList.toggle('is-focus', el.dataset.grammarId === dgFocusedId);
  });
  dgSyncSpineActive(false, preserveSpineScroll);
}

function dgSetFocusedId(id, markReadingDelayed = true, preserveSpineScroll = false) {
  const nextId = String(id || '');
  if (!nextId || nextId === dgFocusedId) return;
  dgFocusedId = nextId;
  dgUpdateFocusVisuals(preserveSpineScroll);
  dgHydrateMissingExampleEn();
  dgHydrateLessonDictExtras();
  clearTimeout(dgReadingMarkTimer);
  if (markReadingDelayed) {
    dgReadingMarkTimer = setTimeout(() => {
      if (dgMode !== 'grammar' || dgMapOpen || dgFocusedId !== nextId) return;
      const pt = dgPointIndex.get(nextId);
      if (pt && pt.state === 'unseen') {
        dgPersistGrammarState(nextId, 'reading', true);
      }
    }, 1200);
  }
}

function dgComputeFocalLesson() {
  if (dgMode !== 'grammar' || dgMapOpen) return;
  if (dgViewMode === 'cinema') {
    dgUpdateCinemaScroll();
    return;
  }
  if (performance.now() < dgProgrammaticScrollUntil) return;

  const stream = $('#dg-stream');
  const track = $('#dg-stream-track');
  if (!stream || !track) return;
  const lessons = track.querySelectorAll('.dg-lesson');
  if (!lessons.length) return;

  const isMobileFlow = dgIsMobileFlow();
  const containerRect = isMobileFlow
    ? { top: 0, height: window.innerHeight }
    : stream.getBoundingClientRect();
  if (!containerRect.height) return;

  const focalY = containerRect.top + containerRect.height * 0.36;
  let bestId = dgFocusedId;
  let bestDist = Infinity;

  lessons.forEach(el => {
    const r = el.getBoundingClientRect();
    const mid = r.top + Math.min(r.height * 0.35, 110);
    const dist = Math.abs(mid - focalY);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = el.dataset.grammarId || '';
    }
  });

  if (bestId && bestId !== dgFocusedId) {
    dgSetFocusedId(bestId, true);
  }

  // Gentle auto-pagination near bottom of stream
  if (!isMobileFlow && !dgLoadingMore && dgPoints.length < dgFilteredTotal) {
    const remain = stream.scrollHeight - stream.scrollTop - stream.clientHeight;
    if (remain < 420) loadMoreGrammarStream();
  }
}

function dgScheduleFocalCheck() {
  if (dgScrollRaf) return;
  dgScrollRaf = requestAnimationFrame(() => {
    dgScrollRaf = 0;
    dgComputeFocalLesson();
  });
}

function dgScrollLessonIntoFocus(id, smooth = false, preserveSpineScroll = false) {
  const targetId = String(id || '');
  if (!targetId) return;
  if (dgViewMode === 'cinema') {
    const changed = targetId !== dgFocusedId;
    if (changed) {
      dgStopCinemaAudio();
      dgCinemaAutoPlayedId = '';
      dgFocusedId = targetId;
      dgRenderStream();
    }
    dgPositionCinemaAt(0.0, false);
    dgSyncSpineActive(false, preserveSpineScroll);
    clearTimeout(dgReadingMarkTimer);
    dgReadingMarkTimer = setTimeout(() => {
      if (dgMode !== 'grammar' || dgMapOpen || dgFocusedId !== targetId) return;
      const pt = dgPointIndex.get(targetId);
      if (pt && pt.state === 'unseen') {
        dgPersistGrammarState(targetId, 'reading', true);
      }
    }, 1200);
    return;
  }

  dgProgrammaticScrollUntil = performance.now() + 420;
  dgSetFocusedId(targetId, true, preserveSpineScroll);
  const el = document.querySelector(`#dg-stream-track .dg-lesson[data-grammar-id="${CSS.escape(targetId)}"]`);
  if (!el) return;
  const stream = $('#dg-stream');
  if (stream) {
    const topTarget = Math.max(0, el.offsetTop - 18);
    if (smooth) {
      try {
        stream.scrollTo({ top: topTarget, behavior: 'smooth' });
      } catch {
        stream.scrollTop = topTarget;
      }
    } else {
      stream.scrollTop = topTarget;
    }
  } else {
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  }
}

async function openGrammarPointInStudio(gid) {
  const targetId = String(gid || '').trim();
  if (!targetId) return;
  if (typeof setTab === 'function') setTab('books');
  if (typeof setDictStudioMode === 'function') setDictStudioMode('grammar');
  const acctId = dgActiveAccountId();
  if (!dgPoints.length || dgLoadedAcctId !== acctId) {
    await loadGrammarStream(false);
  }
  await dgJumpToGrammarPoint(targetId);
}

async function dgJumpToGrammarPoint(id, fromSpineClick = false) {
  const targetId = String(id || '').trim();
  if (!targetId) return;

  dgStopCinemaAudio();
  if (dgMapOpen) dgToggleMap(false);

  if (dgPointIndex.has(targetId)) {
    // Instant direct jump (no redundant smooth-scroll transition, zero spine jitter!)
    dgScrollLessonIntoFocus(targetId, false, fromSpineClick);
    return;
  }

  try {
    const res = await api(`/api/grammar/point?id=${encodeURIComponent(targetId)}`);
    if (!res || !res.point) {
      toast('Grammar point unavailable');
      return;
    }
    const pt = res.point;
    if (typeof res.total === 'number') dgTotal = res.total;
    if (typeof res.settled_count === 'number') dgSettledCount = res.settled_count;

    const curIdx = dgPoints.findIndex(p => p.id === dgFocusedId);
    const insertAt = curIdx >= 0 ? curIdx + 1 : 0;
    dgPoints.splice(insertAt, 0, pt);
    dgPointIndex.set(pt.id, pt);
    dgFocusedId = pt.id;
    dgCinemaAutoPlayedId = '';
    dgProgrammaticScrollUntil = performance.now() + 420;
    dgRenderStream();
    dgRenderSpine();
    dgScrollLessonIntoFocus(pt.id, false, fromSpineClick);
  } catch (err) {
    console.warn('grammar point load error', err);
    toast('Could not load grammar point');
  }
}

function dgSetViewMode(nextMode) {
  const m = nextMode === 'notes' ? 'notes' : 'cinema';
  if (dgMapOpen) dgToggleMap(false);
  if (m === dgViewMode) {
    dgSyncViewSegButtons();
    return;
  }
  clearTimeout(dgModeSwapTimer);
  dgStopCinemaAudio();
  const track = $('#dg-stream-track');
  const applySwap = () => {
    dgViewMode = m;
    dgSyncViewSegButtons();
    dgRenderStream();
    const stream = $('#dg-stream');
    if (stream && dgViewMode === 'notes') stream.scrollTop = 0;
    if (dgViewMode === 'notes' && dgFocusedId) {
      requestAnimationFrame(() => dgScrollLessonIntoFocus(dgFocusedId, false));
    }
    if (track) {
      track.classList.remove('is-mode-shizumu');
      track.classList.add('is-mode-ukabu');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => track.classList.remove('is-mode-ukabu'));
      });
    }
  };
  if (track && dgPoints.length) {
    track.classList.add('is-mode-shizumu');
    dgModeSwapTimer = setTimeout(applySwap, 165);
  } else {
    applySwap();
  }
}

function dgSelectChapter(chapterId) {
  const next = String(chapterId || '').trim();
  if (next === dgChapter && !dgMapOpen) return;
  dgStopCinemaAudio();
  dgChapter = next;
  dgFocusedId = '';
  dgCinemaAutoPlayedId = '';
  if (dgMapOpen) dgToggleMap(false);
  dgRenderChapters();
  const stream = $('#dg-stream');
  if (stream) stream.scrollTop = 0;
  loadGrammarStream(true);
}

async function dgPromoteGrammarWordsToKnown(targetId, ptOpt, promotedSnaps = null, guard = null) {
  if (typeof setWordStatus !== 'function') return [];
  // SG-010: Bind grammar word promotion strictly to initiating account, generation, and book reset sequence.
  const acctGen = (guard && guard.acctGen !== undefined)
    ? guard.acctGen
    : ((typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0);
  const acctId = (guard && guard.acctId !== undefined)
    ? guard.acctId
    : ((typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : ''));
  const bookSeq = (guard && guard.bookSeq !== undefined) ? guard.bookSeq : dgStreamSeq;
  const isStillValid = () => {
    if (bookSeq !== dgStreamSeq) return false;
    if (typeof SangoAcct !== 'undefined') return SangoAcct.isCurrent(acctGen, acctId);
    return acctId === (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  };
  if (!isStillValid()) return [];

  let pt = ptOpt || dgPointIndex.get(targetId) || null;
  if (!pt || !Array.isArray(pt.pattern_tokens) || !pt.pattern_tokens.length) {
    try {
      const res = await api(`/api/grammar/point?id=${encodeURIComponent(targetId)}`, {
        acctGen,
        accountId: acctId,
      });
      if (!isStillValid()) return [];
      if (res && res.point) {
        pt = res.point;
        if (!dgPointIndex.has(pt.id)) dgPointIndex.set(pt.id, pt);
      }
    } catch (e) {
      if (e?.isStaleAccount || !isStillValid()) return [];
    }
  }
  if (!isStillValid() || !pt) return [];

  const promoted = [];
  const seen = new Set();
  const tryPromote = (word, reading = '') => {
    if (!isStillValid()) return;
    const w = String(word || '').trim();
    if (!w || seen.has(w)) return;
    if (!/[\u3040-\u30FF\u4E00-\u9FFF々]/.test(w)) return;
    if (/^[〜～・\s、。！？…()（）/]+$/.test(w)) return;
    seen.add(w);
    const cur = typeof getWordStatus === 'function' ? getWordStatus(w) : '';
    if (cur !== 'known' && cur !== 'ignore') {
      if (Array.isArray(promotedSnaps)) {
        promotedSnaps.push({ word: w, prevStatus: cur || 'unknown', reading: reading || '' });
      }
      if (!isStillValid()) return;
      if (typeof sangoWithoutUndo === 'function') {
        sangoWithoutUndo(() => setWordStatus(w, 'known', reading || '', true));
      } else {
        setWordStatus(w, 'known', reading || '', true);
      }
      promoted.push(w);
    }
  };

  // Promote ONLY genuine lexical content words from the grammar point's parsed tokens.
  // NEVER dump raw multi-token grammar clauses (e.g. `てくれない`, `んだけど`, `んですが`, `じゃねえ`)
  // or function particles/auxiliaries or ambiguous kana inflections (`くれない` -> `紅`!) into vocab.known!
  const rawPat = String(pt.pattern || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s*（[^）]*）\s*/g, ' ');
  const tokens = Array.isArray(pt.pattern_tokens) ? pt.pattern_tokens : [];
  for (const tk of tokens) {
    if (!tk || tk.annotation) continue;
    const pos = String(tk.pos || '');
    const subPos = String(tk.sub_pos || '');
    if (
      pos === '記号' || pos === '補助記号' || pos === '空白' ||
      pos === '助詞' || pos === '助動詞' || pos === '接続詞' ||
      pos === '感動詞' || pos === '接頭辞' || pos === '接尾辞' ||
      subPos === '非自立' || subPos === '非自立可能'
    ) continue;
    const surf = String(tk.surface || '').trim();
    const lem = String(tk.lemma || surf).trim();
    const reading = String(tk.reading || '').trim();
    if (!lem || lem.length < 1) continue;
    // Guard against kana-only surface shifting to an unrelated kanji homophone (e.g. くれない -> 紅)!
    const surfHasKanji = /[\u4E00-\u9FFF々]/.test(surf);
    const lemHasKanji = /[\u4E00-\u9FFF々]/.test(lem);
    if (!surfHasKanji && lemHasKanji && !rawPat.includes(lem)) continue;
    // Skip single-kana particles/stems that slipped through POS tagging
    if (!lemHasKanji && lem.length < 2) continue;
    tryPromote(lem, reading);
  }
  return promoted;
}

async function dgPersistGrammarState(id, nextState, silent = false, explicitProb = null) {
  const targetId = String(id || '');
  if (!targetId) return;
  const acctGen = (typeof SangoAcct !== 'undefined') ? SangoAcct.gen() : 0;
  const acctId = (typeof SangoAcct !== 'undefined') ? SangoAcct.id() : (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  const bookSeq = dgStreamSeq;
  const isStillValid = () => bookSeq === dgStreamSeq && ((typeof SangoAcct !== 'undefined') ? SangoAcct.isCurrent(acctGen, acctId) : (acctId === activeClientAccountId));
  if (!silent) clearTimeout(dgReadingMarkTimer);
  const pt = dgPointIndex.get(targetId);
  const spineItem = dgSpine.find(s => s.id === targetId);
  const mapNode = dgMapNodes.find(n => n.id === targetId);

  const hasProb = typeof explicitProb === 'number' && Number.isFinite(explicitProb);
  const clampedProb = hasProb ? Math.max(0, Math.min(1, Math.round(explicitProb * 100) / 100)) : null;
  const resolvedState = hasProb ? dgStateForProb(clampedProb) : nextState;

  const spanSnap = (typeof ensureGrammarSpanCacheAcct === 'function') ? (ensureGrammarSpanCacheAcct()[targetId] || null) : null;
  const prevState = (pt && pt.state) || (spineItem && spineItem.state) || (spanSnap && spanSnap.state) || 'unseen';
  const prevProb = (pt || spineItem)
    ? dgResolveProb(pt || spineItem)
    : (spanSnap && typeof spanSnap.prob === 'number' ? spanSnap.prob : 0);
  const wasSettled = prevState === 'settled';
  const willSettle = resolvedState === 'settled';

  const promotedWordSnaps = [];
  if (!silent && typeof sangoPushUndo === 'function') {
    const undoPat = String((pt && pt.pattern) || (spineItem && spineItem.pattern) || (spanSnap && spanSnap.pattern) || targetId);
    const undoPrevState = prevState;
    const undoPrevProb = prevProb;
    if (undoPrevState !== resolvedState || (hasProb && Math.abs(undoPrevProb - clampedProb) >= 0.01)) {
      sangoPushUndo(`${undoPat} → ${hasProb ? clampedProb.toFixed(2) : resolvedState}`, async () => {
        if (!isStillValid()) return;
        await dgPersistGrammarState(targetId, undoPrevState, false, undoPrevProb);
        if (!isStillValid()) return;
        if (promotedWordSnaps.length && typeof setWordStatus === 'function') {
          for (const snap of promotedWordSnaps) {
            if (!isStillValid()) return;
            if (typeof sangoWithoutUndo === 'function') {
              sangoWithoutUndo(() => setWordStatus(snap.word, snap.prevStatus, snap.reading, true));
            } else {
              setWordStatus(snap.word, snap.prevStatus, snap.reading, true);
            }
          }
        }
      });
    }
  }

  // When marking a grammar point known/settled, also update the user's known word space
  // with the parsed Japanese words/particles that make up this grammar point (bundled into the same atomic undo)!
  if (willSettle && !wasSettled) {
    dgPromoteGrammarWordsToKnown(targetId, pt, promotedWordSnaps, { acctGen, acctId, bookSeq });
  }

  const optimisticProb = hasProb
    ? clampedProb
    : (resolvedState === 'reading' && silent
      ? dgResolveProb(pt || spineItem)
      : dgProbForState(resolvedState));

  if (pt) {
    pt.state = resolvedState;
    if (hasProb || !(resolvedState === 'reading' && silent)) pt.continuum_prob = optimisticProb;
  }
  if (spineItem) {
    spineItem.state = resolvedState;
    if (hasProb || !(resolvedState === 'reading' && silent)) spineItem.continuum_prob = optimisticProb;
  }
  if (mapNode) {
    mapNode.state = resolvedState;
    if (hasProb || !(resolvedState === 'reading' && silent)) mapNode.continuum_prob = optimisticProb;
  }

  if (wasSettled !== willSettle) {
    const delta = willSettle ? 1 : -1;
    dgSettledCount = Math.max(0, dgSettledCount + delta);
    const chId = dgNormalizeChapter((pt && pt.jlpt) || (spineItem && spineItem.jlpt), (pt && pt.constellation) || (spineItem && spineItem.constellation));
    if (chId && Array.isArray(dgChapters)) {
      const chObj = dgChapters.find(c => String(c.id || '').toLowerCase() === chId.toLowerCase());
      if (chObj) chObj.settled = Math.max(0, Math.min(Number(chObj.total || 0), Number(chObj.settled || 0) + delta));
    }
  }

  const syncDomProb = (st, pr) => {
    const settledNow = st === 'settled' || pr >= DG_SETTLED_MIN;
    const lessonEl = document.querySelector(`#dg-stream-track .dg-lesson[data-grammar-id="${CSS.escape(targetId)}"]`);
    if (lessonEl) {
      lessonEl.classList.toggle('is-settled', settledNow);
    }
    document.querySelectorAll(`.dg-cont-bar[data-dg-cont-id="${CSS.escape(targetId)}"]`).forEach(bar => {
      if (!bar.classList.contains('is-dragging')) dgUpdateContinuumBarLive(bar, pr, false);
    });
    dgSyncSpineRowLive(targetId, pr, st);
    if (typeof refreshGrammarSpanHighlights === 'function') {
      const ignNow = !!(pt?.ignored ?? spineItem?.ignored ?? mapNode?.ignored ?? spanSnap?.ignored);
      refreshGrammarSpanHighlights(targetId, pr, st, ignNow);
    }
  };

  syncDomProb(resolvedState, optimisticProb);
  const probMoved = !silent && Math.abs(optimisticProb - prevProb) >= 0.01;
  if (wasSettled !== willSettle || probMoved) {
    // Re-order the grammar spine immediately: Known above `Up next`, and `Up next` sorted by closeness to Known!
    dgRenderSpine();
  } else {
    dgSyncSettledDisplay();
    dgRenderChapters();
  }

  const bodyObj = { id: targetId, state: resolvedState };
  if (hasProb) {
    bodyObj.prob = clampedProb;
  } else if (!(resolvedState === 'reading' && silent)) {
    bodyObj.prob = optimisticProb;
  }

  try {
    const res = await api('/api/grammar/progress', {
      method: 'POST',
      acctGen,
      accountId: acctId,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj),
    });
    if (!isStillValid()) return;
    if (res && typeof res.continuum_prob === 'number' && Number.isFinite(res.continuum_prob)) {
      let serverProb = Math.max(0, Math.min(1, Math.round(res.continuum_prob * 100) / 100));
      let serverState = res.state || dgStateForProb(serverProb);
      // Passive focus ('reading' + silent) must NEVER flip an active grammar point into green Known/settled!
      if (resolvedState === 'reading' && silent && !wasSettled) {
        serverProb = Math.min(serverProb, 0.80);
        if (serverState === 'settled') serverState = 'reading';
      }
      if (pt) {
        pt.continuum_prob = serverProb;
        pt.state = serverState;
        if (typeof res.priority === 'boolean') pt.priority = res.priority;
        if (typeof res.ignored === 'boolean') pt.ignored = res.ignored;
      }
      if (spineItem) {
        spineItem.continuum_prob = serverProb;
        spineItem.state = serverState;
        if (typeof res.priority === 'boolean') spineItem.priority = res.priority;
        if (typeof res.ignored === 'boolean') spineItem.ignored = res.ignored;
      }
      if (mapNode) {
        mapNode.continuum_prob = serverProb;
        mapNode.state = serverState;
        if (typeof res.priority === 'boolean') mapNode.priority = res.priority;
        if (typeof res.ignored === 'boolean') mapNode.ignored = res.ignored;
      }
      const settledAfterServer = serverState === 'settled' || serverProb >= DG_SETTLED_MIN;
      syncDomProb(serverState, serverProb);
      if (settledAfterServer !== willSettle) {
        dgRenderSpine();
      }
      dgSyncFlagDom(targetId, !!(pt?.priority ?? spineItem?.priority), !!(pt?.ignored ?? spineItem?.ignored));
    }
    if (res && typeof res.settled_count === 'number') {
      dgSettledCount = res.settled_count;
      dgSyncSettledDisplay();
    }
    if (res && Array.isArray(res.chapters)) {
      dgChapters = res.chapters;
      dgRenderChapters();
    }
    if (res && typeof res.total === 'number') dgTotal = res.total;
    if (res && Array.isArray(res.punished_words) && res.punished_words.length) {
      for (const pw of res.punished_words) {
        if (!pw || !pw.word || typeof pw.prob !== 'number') continue;
        if (typeof dictContCache !== 'undefined' && dictContCache instanceof Map) {
          dictContCache.delete(pw.word);
        }
        window.dispatchEvent(new CustomEvent('sango:continuum-updated', {
          detail: { word: pw.word, prob: pw.prob, band: pw.band || '' },
        }));
      }
      if (!silent) {
        const summary = res.punished_words
          .map(pw => `${pw.word} → ${Number(pw.prob).toFixed(2)}`)
          .join(', ');
        toast(`Core anchor nudged: ${summary}`);
      }
    }
    if (dgMapOpen) dgRenderMap();
  } catch (err) {
    if (err?.isStaleAccount || !isStillValid()) return;
    if (!silent) toast('Could not save progress');
    console.warn('grammar progress error', err);
  }
}

async function loadGrammarStream(reset = true) {
  const mySeq = ++dgStreamSeq;
  if (reset) {
    dgLoading = true;
    dgPoints = [];
    dgPointIndex.clear();
    dgRenderStream();
  }
  const params = new URLSearchParams({ limit: '24', offset: '0' });
  if (dgQuery.trim()) params.set('q', dgQuery.trim());
  if (dgConstellation) params.set('constellation', dgConstellation);
  if (dgChapter) params.set('chapter', dgChapter);

  try {
    const res = await api(`/api/grammar/stream?${params.toString()}`);
    if (mySeq !== dgStreamSeq) return;
    dgLoading = false;
    dgLoadedAcctId = dgActiveAccountId();
    dgTotal = Number(res.total || 0);
    dgFilteredTotal = Number(res.filtered_total ?? res.total ?? 0);
    dgSettledCount = Number(res.settled_count || 0);
    dgPoints = Array.isArray(res.points) ? res.points : [];
    dgPointIndex.clear();
    dgPoints.forEach(p => dgPointIndex.set(p.id, p));
    if (Array.isArray(res.spine)) dgSpine = res.spine;
    if (Array.isArray(res.constellations)) dgConstellations = res.constellations;
    if (Array.isArray(res.chapters)) dgChapters = res.chapters;

    if (!dgFocusedId || !dgPointIndex.has(dgFocusedId)) {
      const preferred = res.reading_id && dgPointIndex.has(res.reading_id)
        ? res.reading_id
        : (dgPoints[0] ? dgPoints[0].id : '');
      dgFocusedId = preferred;
    }

    dgRenderStream();
    dgRenderSpine();
    if (dgViewMode === 'notes' && dgFocusedId && res.reading_id === dgFocusedId && dgPoints.length > 1 && dgPoints[0].id !== dgFocusedId) {
      requestAnimationFrame(() => dgScrollLessonIntoFocus(dgFocusedId, false));
    }
  } catch (err) {
    if (mySeq !== dgStreamSeq) return;
    dgLoading = false;
    console.warn('grammar stream error', err);
    const track = $('#dg-stream-track');
    if (track) track.innerHTML = `<div class="dg-empty">Grammar stream unavailable.</div>`;
  }
}

async function loadMoreGrammarStream() {
  if (dgLoadingMore || dgLoading || dgPoints.length >= dgFilteredTotal) return;
  dgLoadingMore = true;
  const mySeq = dgStreamSeq;
  const params = new URLSearchParams({
    limit: '24',
    offset: String(dgPoints.length),
  });
  if (dgQuery.trim()) params.set('q', dgQuery.trim());
  if (dgConstellation) params.set('constellation', dgConstellation);
  if (dgChapter) params.set('chapter', dgChapter);

  try {
    const res = await api(`/api/grammar/stream?${params.toString()}`);
    if (mySeq !== dgStreamSeq) return;
    const more = Array.isArray(res.points) ? res.points : [];
    let added = 0;
    for (const pt of more) {
      if (!dgPointIndex.has(pt.id)) {
        dgPoints.push(pt);
        dgPointIndex.set(pt.id, pt);
        added++;
      }
    }
    if (typeof res.filtered_total === 'number') dgFilteredTotal = res.filtered_total;
    if (added > 0) dgRenderStream();
  } catch (err) {
    console.warn('grammar load more error', err);
  } finally {
    dgLoadingMore = false;
  }
}

async function loadGrammarMap(force = false) {
  if (dgMapLoaded && !force && dgMapNodes.length) {
    dgRenderMapIndex();
    return;
  }
  const host = $('#dg-map-index');
  if (host && !dgMapNodes.length) {
    host.innerHTML = `<div class="dg-idx-inner"><div class="dg-empty">Loading chapters…</div></div>`;
  }
  const mySeq = ++dgMapSeq;
  try {
    const res = await api('/api/grammar/map');
    if (mySeq !== dgMapSeq) return;
    dgMapLoaded = true;
    dgTotal = Number(res.total || dgTotal);
    dgSettledCount = Number(res.settled_count ?? dgSettledCount);
    if (Array.isArray(res.constellations)) dgConstellations = res.constellations;
    if (Array.isArray(res.chapters)) dgChapters = res.chapters;
    dgMapNodes = Array.isArray(res.nodes) ? res.nodes : [];
    dgRenderMapIndex();
  } catch (err) {
    if (mySeq !== dgMapSeq) return;
    console.warn('grammar chapters error', err);
    if (host) host.innerHTML = `<div class="dg-idx-inner"><div class="dg-empty">Chapters unavailable.</div></div>`;
  }
}

function dgRenderMapIndex() {
  const host = $('#dg-map-index');
  if (!host) return;
  dgSyncSettledDisplay();

  const chapters = dgDerivedChapters();
  const totalAll = Math.max(dgTotal || 0, chapters.reduce((acc, c) => acc + Number(c.total || 0), 0));
  const settledAll = dgSettledCount || 0;
  const allPct = totalAll > 0 ? Math.min(100, Math.round((settledAll / totalAll) * 100)) : 0;

  const q = dgQuery.trim().toLowerCase();
  const byCh = new Map(DG_CANONICAL_CHAPTERS.map(c => [c.id, []]));
  for (const n of dgMapNodes) {
    const cid = dgNormalizeChapter(n.jlpt, n.constellation) || 'N3';
    if (q) {
      const hay = `${n.pattern || ''} ${n.reading || ''} ${n.meaning_short || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }
    if (byCh.has(cid)) byCh.get(cid).push(n);
  }

  const cardsHtml = chapters.map(ch => {
    const cid = String(ch.id || '');
    const meta = DG_CANONICAL_CHAPTERS.find(c => c.id.toLowerCase() === cid.toLowerCase());
    const sub = meta ? meta.sub : '';
    const total = Number(ch.total || 0);
    const settled = Number(ch.settled || 0);
    const pct = total > 0 ? Math.min(100, Math.round((settled / total) * 100)) : 0;
    const on = dgChapter.toLowerCase() === cid.toLowerCase();
    return `
      <button type="button" class="dg-ch-card${on ? ' on' : ''}" data-dg-chapter="${esc(on ? '' : cid)}" aria-pressed="${on ? 'true' : 'false'}">
        <div class="dg-ch-card-top">
          <span class="dg-ch-card-id">${esc(ch.label || cid)}</span>
          <span class="dg-ch-card-pct">${pct}%</span>
        </div>
        <div class="dg-ch-card-sub">${esc(sub)}</div>
        <div class="dg-ch-card-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
        <div class="dg-ch-card-stat">${settled} / ${total} settled</div>
      </button>`;
  }).join('');

  const sectionsHtml = chapters
    .filter(c => !dgChapter || String(c.id || '').toLowerCase() === dgChapter.toLowerCase())
    .map(ch => {
      const cid = String(ch.id || '');
      const meta = DG_CANONICAL_CHAPTERS.find(c => c.id.toLowerCase() === cid.toLowerCase());
      const sub = meta ? meta.sub : '';
      const items = byCh.get(cid) || [];
      if (!items.length) return '';
      const settled = items.filter(x => x.state === 'settled').length;
      const pct = items.length ? Math.round((settled / items.length) * 100) : 0;
      const rowsHtml = items.map(n => {
        const isSettled = n.state === 'settled';
        const isCur = n.id === dgFocusedId;
        return `
          <button type="button" class="dg-idx-row${isSettled ? ' is-settled' : ''}${isCur ? ' is-cur' : ''}" data-dg-jump-id="${esc(n.id)}">
            <span class="dg-idx-dot" aria-hidden="true"></span>
            <span class="dg-idx-pat">${esc(n.pattern || '')}</span>
            <span class="dg-idx-mean">${esc(n.meaning_short || '')}</span>
          </button>`;
      }).join('');
      return `
        <section class="dg-idx-chapter" data-dg-chapter-group="${esc(cid)}">
          <header class="dg-idx-ch-hdr">
            <div class="dg-idx-ch-title">
              <h3>${esc(ch.label || cid)}</h3>
              ${sub ? `<span class="dg-idx-ch-sub">${esc(sub)}</span>` : ''}
            </div>
            <div class="dg-idx-ch-meta">
              <span class="dg-idx-ch-stat">${settled} / ${items.length} settled (${pct}%)</span>
              <div class="dg-idx-ch-bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
              <button type="button" class="dg-idx-tb-btn" data-dg-open-textbook="${esc(cid)}">Textbook →</button>
            </div>
          </header>
          <div class="dg-idx-grid">${rowsHtml}</div>
        </section>`;
    }).filter(Boolean).join('');

  host.innerHTML = `
    <div class="dg-idx-inner">
      <header class="dg-idx-topbar">
        <div class="dg-idx-overview">
          <h2 class="dg-idx-h1">Grammar Chapters</h2>
          <span class="dg-idx-total">${settledAll} / ${totalAll} settled · ${allPct}%</span>
        </div>
        <div class="dg-idx-top-acts">
          ${dgChapter ? `<button type="button" class="dg-idx-clear-btn" data-dg-chapter="">Show All Chapters</button>` : ''}
          <button type="button" class="dg-map-ctrl-btn" id="dg-map-close" data-dg-map-close="1" title="Return to Cinema (Esc)">Back to Cinema</button>
        </div>
      </header>
      <div class="dg-idx-overall-bar" aria-hidden="true"><span style="width:${allPct}%"></span></div>
      <div class="dg-ch-cards" role="tablist" aria-label="Chapters overview">${cardsHtml}</div>
      ${sectionsHtml || '<div class="dg-empty">No matching grammar entries.</div>'}
    </div>`;
}

function dgRenderMap() {
  dgRenderMapIndex();
}

function dgToggleMap(forceOpen = null) {
  const next = typeof forceOpen === 'boolean' ? forceOpen : !dgMapOpen;
  dgMapOpen = next;
  if (dgMapOpen) dgStopCinemaAudio();
  const stage = $('#dict-grammar-stage');
  const mapEl = $('#dg-map');
  if (stage) stage.classList.toggle('is-map-open', dgMapOpen);
  if (mapEl) mapEl.hidden = !dgMapOpen;
  dgSyncViewSegButtons();
  if (dgMapOpen) {
    loadGrammarMap(false);
  } else {
    requestAnimationFrame(() => dgComputeFocalLesson());
  }
}

function dgSyncFlagDom(gid, isPri, isIgn) {
  const id = String(gid || '');
  if (!id) return;
  const escId = CSS.escape(id);
  document.querySelectorAll(`[data-dg-toggle-priority="${escId}"]`).forEach(btn => {
    btn.classList.toggle('on', !!isPri);
    btn.setAttribute('aria-pressed', isPri ? 'true' : 'false');
    btn.title = isPri ? 'Priority active (click to clear)' : 'Priority (float to top of queue)';
  });
  document.querySelectorAll(`[data-dg-toggle-ignore="${escId}"]`).forEach(btn => {
    btn.classList.toggle('on', !!isIgn);
    btn.setAttribute('aria-pressed', isIgn ? 'true' : 'false');
    btn.title = isIgn ? 'Ignored (click to restore)' : 'Ignore (skip in active queue)';
  });
  const lessonEl = document.querySelector(`#dg-stream-track .dg-lesson[data-grammar-id="${escId}"]`);
  if (lessonEl) {
    lessonEl.classList.toggle('is-priority', !!isPri);
    lessonEl.classList.toggle('is-ignored', !!isIgn);
  }
}

async function dgToggleGrammarFlag(gid, flag) {
  const targetId = String(gid || '');
  if (!targetId) return;
  const pt = dgPointIndex.get(targetId);
  const spineItem = dgSpine.find(s => s.id === targetId);
  const mapNode = dgMapNodes.find(n => n.id === targetId);
  const curPri = !!(pt?.priority ?? spineItem?.priority ?? mapNode?.priority);
  const curIgn = !!(pt?.ignored ?? spineItem?.ignored ?? mapNode?.ignored);
  const nextPri = flag === 'priority' ? !curPri : (flag === 'ignored' && !curIgn ? false : curPri);
  const nextIgn = flag === 'ignored' ? !curIgn : (flag === 'priority' && !curPri ? false : curIgn);
  const pat = String((pt && pt.pattern) || (spineItem && spineItem.pattern) || targetId);

  if (pt) { pt.priority = nextPri; pt.ignored = nextIgn; }
  if (spineItem) { spineItem.priority = nextPri; spineItem.ignored = nextIgn; }
  if (mapNode) { mapNode.priority = nextPri; mapNode.ignored = nextIgn; }
  dgSyncFlagDom(targetId, nextPri, nextIgn);
  dgRenderSpine();
  dgSyncSpineActive(false);

  if (typeof sangoPushUndo === 'function') {
    sangoPushUndo(`${pat} (${nextIgn ? 'ignored' : 'restored'})`, async () => {
      await dgToggleGrammarFlag(targetId, flag);
    });
  }

  const body = { id: targetId };
  if (flag === 'priority') body.priority = nextPri;
  else body.ignored = nextIgn;

  try {
    const res = await api('/api/grammar/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const srvPri = typeof res?.priority === 'boolean' ? res.priority : nextPri;
    const srvIgn = typeof res?.ignored === 'boolean' ? res.ignored : nextIgn;
    if (pt) { pt.priority = srvPri; pt.ignored = srvIgn; }
    if (spineItem) { spineItem.priority = srvPri; spineItem.ignored = srvIgn; }
    if (mapNode) { mapNode.priority = srvPri; mapNode.ignored = srvIgn; }
    dgSyncFlagDom(targetId, srvPri, srvIgn);
    dgRenderSpine();
    dgSyncSpineActive(false);
    if (typeof refreshGrammarSpanHighlights === 'function') {
      const curPr = dgResolveProb(pt || spineItem || mapNode);
      const curSt = (pt && pt.state) || (spineItem && spineItem.state) || dgStateForProb(curPr);
      refreshGrammarSpanHighlights(targetId, curPr, curSt, srvIgn);
    }
    if (dgMapOpen) dgRenderMap();
    if (flag === 'priority') {
      toast(srvPri ? `Priority ★ 「${pat}」` : `Cleared priority on 「${pat}」`);
    } else {
      toast(srvIgn ? `Ignored — 「${pat}」` : `Restored 「${pat}」`);
    }
  } catch (err) {
    toast('Could not update grammar flag');
    console.warn('grammar flag error', err);
  }
}

function dgShareGrammarInDm(gid, anchorEl) {
  const id = String(gid || '');
  if (!id || typeof openDmSharePop !== 'function') return;
  const pt = dgPointIndex.get(id);
  const sp = dgSpine.find(s => s.id === id);
  const pat = String((pt && pt.pattern) || (sp && sp.pattern) || id);
  const payload = pt
    ? {
        grammar: {
          id,
          pattern: pat,
          reading: String(pt.reading || ''),
          meaning: String(pt.meaning_short || ''),
          jlpt: dgNormalizeChapter(pt.jlpt, pt.constellation) || String(pt.jlpt || ''),
          structure: String(pt.structure || ''),
        },
      }
    : { grammar: id };
  openDmSharePop(anchorEl, payload, `Grammar 「${pat}」`);
}

async function dgQueueGrammarPointCard(ptId, triggerBtn) {
  const id = String(ptId || '');
  if (!id) return;
  const key = `pt:${id}`;
  if (dgQueuedKeys.has(key)) {
    toast('Already queued in Card Creator');
    return;
  }
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.style.opacity = '.55';
  }
  try {
    let pt = dgPointIndex.get(id);
    if (!pt) {
      const resPt = await api(`/api/grammar/point?id=${encodeURIComponent(id)}`);
      if (resPt && resPt.point) {
        pt = resPt.point;
        dgPointIndex.set(id, pt);
      }
    }
    if (!pt) {
      toast('Could not load grammar point');
      return;
    }
    const examples = Array.isArray(pt.examples) ? pt.examples : [];
    const ex = examples.find(e => e && e.seen_by_user && e.anime_id && (e.ep_id || e.episode_id))
      || examples.find(e => e && e.anime_id && (e.ep_id || e.episode_id))
      || examples[0]
      || null;
    const pat = String(pt.pattern || id).trim();
    const meaningParts = [];
    if (pt.meaning_short) meaningParts.push(String(pt.meaning_short).trim());
    if (pt.structure) meaningParts.push(`[${String(pt.structure).trim()}]`);
    const contextualMeaning = meaningParts.join(' · ');
    const jlptLbl = dgNormalizeChapter(pt.jlpt, pt.constellation) || String(pt.jlpt || '').trim();
    const contextualPos = jlptLbl ? `Grammar · ${jlptLbl}` : 'Grammar';

    const animeId = ex ? String(ex.anime_id || '') : '';
    const epId = ex ? String(ex.ep_id || ex.episode_id || '') : '';
    const startSec = ex ? Number(ex.start_sec ?? ex.start_secs ?? 0) : 0;
    const endSec = ex ? Number(ex.end_sec ?? ex.end_secs ?? (startSec + 3.5)) : 0;
    const showTitle = ex ? String(ex.show_title || ex.anime_title || 'Anime') : '';
    const epLabel = ex ? String(ex.ep_label || '') : '';

    const payload = (animeId && epId && ex)
      ? {
          source_kind: 'anime',
          source_id: animeId,
          source_title: epLabel ? `${showTitle} · ${epLabel}` : showTitle,
          episode_id: epId,
          start_secs: startSec,
          end_secs: endSec,
          sentence: String(ex.jp || pat),
          target_word: pat,
          explicit_target: true,
          contextual_meaning: contextualMeaning,
          contextual_reading: String(pt.reading || ''),
          contextual_pos: contextualPos,
        }
      : {
          source_kind: 'manual',
          source_title: `Grammar · ${pat}`,
          sentence: (ex && ex.jp) ? String(ex.jp) : pat,
          target_word: pat,
          explicit_target: true,
          contextual_meaning: contextualMeaning,
          contextual_reading: String(pt.reading || ''),
          contextual_pos: contextualPos,
        };

    const res = await api('/api/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res && res.vocab && typeof loadVocabFromState === 'function') {
      loadVocabFromState(res.vocab, res.vocab_rev);
      if (typeof refreshVocabHighlights === 'function') refreshVocabHighlights();
    }
    if (res && res.card) {
      dgQueuedKeys.add(key);
      if (res.card.id && typeof sangoRegisterCardUndo === 'function') {
        sangoRegisterCardUndo(res.card.id, `Card 「${pat}」`, () => {
          dgQueuedKeys.delete(key);
          document.querySelectorAll(`[data-dg-make-card="${CSS.escape(id)}"]`).forEach(btn => {
            btn.classList.remove('is-queued');
            btn.title = 'Create Anki Card for this grammar';
            btn.innerHTML = btn.classList.contains('cs-ic-btn')
              ? '+'
              : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
          });
        });
      }
      if (typeof mingoCards !== 'undefined' && Array.isArray(mingoCards)) {
        mingoCards = [res.card, ...mingoCards.filter(c => c.id !== res.card.id)];
        mingoCardsLoaded = true;
      }
      if (typeof rebuildMinedSentenceMap === 'function') rebuildMinedSentenceMap();
      if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(false);
      document.querySelectorAll(`[data-dg-make-card="${CSS.escape(id)}"]`).forEach(btn => {
        btn.classList.add('is-queued');
        btn.title = 'Queued in Card Creator';
        btn.innerHTML = btn.classList.contains('cs-ic-btn')
          ? '✓'
          : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
      });
      toast(`Queued grammar card 「${pat}」`);
    }
  } catch (err) {
    toast(`Queue failed: ${(err && err.message) || 'error'}`);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.style.opacity = '';
    }
  }
}

async function dgQueueExampleCard(ptId, idx, triggerBtn) {
  const pt = dgPointIndex.get(ptId);
  if (!pt || !Array.isArray(pt.examples) || !pt.examples[idx]) return;
  const ex = pt.examples[idx];
  const key = dgExampleKey(ptId, idx);
  if (dgQueuedKeys.has(key)) {
    toast('Already queued in Card Creator');
    return;
  }

  let targetWord = String(pt.pattern || '').replace(/^[〜～]+/, '').trim() || String(pt.pattern || '');
  if (Array.isArray(ex.tokens) && ex.tokens.length) {
    const candidate = ex.tokens.find(t => {
      if (!t || t.ignore || t.annotation) return false;
      const w = String(t.lemma || t.surface || '');
      if (!/[\u3040-\u30FF\u4E00-\u9FFF々]/.test(w)) return false;
      const st = typeof dsResolveStatus === 'function' ? dsResolveStatus(w, t.status || '') : (t.status || 'unknown');
      return st !== 'known';
    });
    if (candidate) targetWord = String(candidate.lemma || candidate.surface || targetWord);
  }

  const animeId = String(ex.anime_id || '');
  const epId = String(ex.ep_id || ex.episode_id || '');
  const startSec = Number(ex.start_sec ?? ex.start_secs ?? 0);
  const endSec = Number(ex.end_sec ?? ex.end_secs ?? (startSec + 3.5));
  const showTitle = String(ex.show_title || ex.anime_title || 'Anime');
  const epLabel = String(ex.ep_label || '');

  const payload = (animeId && epId)
    ? {
        source_kind: 'anime',
        source_id: animeId,
        source_title: epLabel ? `${showTitle} · ${epLabel}` : showTitle,
        episode_id: epId,
        start_secs: startSec,
        end_secs: endSec,
        sentence: String(ex.jp || ''),
        target_word: targetWord,
        explicit_target: true,
      }
    : {
        source_kind: 'manual',
        source_title: `Grammar · ${pt.pattern || ''}`,
        sentence: String(ex.jp || ''),
        target_word: targetWord,
        explicit_target: true,
      };

  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.style.opacity = '.55';
  }
  try {
    const res = await api('/api/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res && res.vocab && typeof loadVocabFromState === 'function') {
      loadVocabFromState(res.vocab, res.vocab_rev);
      if (typeof refreshVocabHighlights === 'function') refreshVocabHighlights();
    }
    if (res && res.card) {
      dgQueuedKeys.add(key);
      if (res.card.id && typeof sangoRegisterCardUndo === 'function') {
        sangoRegisterCardUndo(res.card.id, `Card 「${targetWord}」`, () => {
          dgQueuedKeys.delete(key);
          if (triggerBtn) {
            triggerBtn.classList.remove('is-queued');
            triggerBtn.title = 'Queue sentence in Card Creator';
            triggerBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
          }
        });
      }
      if (typeof mingoCards !== 'undefined' && Array.isArray(mingoCards)) {
        mingoCards = [res.card, ...mingoCards.filter(c => c.id !== res.card.id)];
        mingoCardsLoaded = true;
      }
      if (typeof rebuildMinedSentenceMap === 'function') rebuildMinedSentenceMap();
      if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(false);
      if (triggerBtn) {
        triggerBtn.classList.add('is-queued');
        triggerBtn.title = 'Queued in Card Creator';
        triggerBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
      }
      toast(`Queued 「${targetWord}」`);
    }
  } catch (err) {
    toast(`Queue failed: ${(err && err.message) || 'error'}`);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.style.opacity = '';
    }
  }
}

function dgStepFocus(delta) {
  if (!dgPoints.length) return;
  const idx = dgPoints.findIndex(p => p.id === dgFocusedId);
  const nextIdx = Math.max(0, Math.min(dgPoints.length - 1, (idx < 0 ? 0 : idx) + delta));
  const target = dgPoints[nextIdx];
  if (target) dgScrollLessonIntoFocus(target.id, dgViewMode !== 'cinema');
}

function resetGrammarBookState() {
  if (typeof dgStopCinemaAudio === 'function') dgStopCinemaAudio();
  clearTimeout(dgReadingMarkTimer);
  dgReadingMarkTimer = 0;
  dgStreamSeq++;
  dgLoading = false;
  dgPoints = [];
  dgPointIndex.clear();
  dgSpine = [];
  dgChapters = [];
  dgMapNodes = [];
  dgMapLoaded = false;
  dgLoadedAcctId = '';
  dgFocusedId = '';
  dgSettledCount = 0;
  dgTotal = 0;
  dgCinemaAutoPlayedId = '';
  dgDictExtraCache.clear();
  dgDictExtraInFlight.clear();
}

function setDictStudioMode(mode) {
  const next = mode === 'grammar' ? 'grammar' : 'words';
  if (next !== 'grammar') dgStopCinemaAudio();
  dgMode = next;
  const pane = $('#v-books');
  const stage = $('#dict-grammar-stage');
  const dsStage = $('#ds-stage');
  const dsRailPanel = $('#ds-rail-panel');
  const dgSpinePanel = $('#dg-spine');
  const wordsBtn = $('#dict-mode-words');
  const gramBtn = $('#dict-mode-grammar');

  if (pane) pane.classList.toggle('is-grammar-mode', next === 'grammar');
  if (stage) stage.hidden = next !== 'grammar';
  if (dsStage) dsStage.hidden = next === 'grammar';
  if (dsRailPanel) dsRailPanel.hidden = next === 'grammar';
  if (dgSpinePanel) dgSpinePanel.hidden = next !== 'grammar';
  if (wordsBtn) {
    wordsBtn.classList.toggle('on', next === 'words');
    wordsBtn.setAttribute('aria-selected', next === 'words' ? 'true' : 'false');
  }
  if (gramBtn) {
    gramBtn.classList.toggle('on', next === 'grammar');
    gramBtn.setAttribute('aria-selected', next === 'grammar' ? 'true' : 'false');
  }

  if (next === 'grammar') {
    const acctId = dgActiveAccountId();
    if (!dgPoints.length || dgLoadedAcctId !== acctId) {
      dgMapLoaded = false;
      loadGrammarStream(true);
    } else {
      requestAnimationFrame(() => dgComputeFocalLesson());
    }
  }
}

function syncGrammarBookOnBooksView() {
  initGrammarBookBindings();
  if (dgMode === 'grammar') {
    const acctId = dgActiveAccountId();
    if (!dgPoints.length || dgLoadedAcctId !== acctId) {
      dgMapLoaded = false;
      loadGrammarStream(true);
    } else {
      requestAnimationFrame(() => dgComputeFocalLesson());
    }
  }
}

function initGrammarBookBindings() {
  if (dgInited) return;
  dgInited = true;

  const markGesture = () => { dgUserGestured = true; };
  window.addEventListener('pointerdown', markGesture, { passive: true, once: true });
  window.addEventListener('keydown', markGesture, { passive: true, once: true });

  $('#dict-mode-words')?.addEventListener('click', () => setDictStudioMode('words'));
  $('#dict-mode-grammar')?.addEventListener('click', () => setDictStudioMode('grammar'));

  $('#dg-map-close')?.addEventListener('click', () => dgToggleMap(false));

  // Chapters & Progress interactions (chapter cards, Textbook jump, point jump, close)
  $('#dg-map-index')?.addEventListener('click', e => {
    const closeBtn = e.target.closest('[data-dg-map-close]');
    if (closeBtn) {
      dgToggleMap(false);
      return;
    }
    const tbBtn = e.target.closest('[data-dg-open-textbook]');
    if (tbBtn) {
      const cid = String(tbBtn.getAttribute('data-dg-open-textbook') || '').trim();
      dgViewMode = 'notes';
      dgSelectChapter(cid);
      return;
    }
    const chBtn = e.target.closest('[data-dg-chapter]');
    if (chBtn) {
      dgChapter = String(chBtn.getAttribute('data-dg-chapter') || '').trim();
      dgRenderMapIndex();
      return;
    }
    const jumpBtn = e.target.closest('[data-dg-jump-id]');
    if (jumpBtn) {
      dgJumpToGrammarPoint(jumpBtn.getAttribute('data-dg-jump-id') || '');
    }
  });

  const searchInp = $('#dg-search-inp');
  const searchClr = $('#dg-search-clr');
  if (searchInp) {
    searchInp.addEventListener('input', () => {
      dgQuery = searchInp.value;
      if (searchClr) searchClr.hidden = !dgQuery;
      clearTimeout(dgSearchTimer);
      dgSearchTimer = setTimeout(() => {
        if (dgMapOpen) dgRenderMap();
        else loadGrammarStream(true);
      }, 150);
    });
    searchInp.addEventListener('keydown', e => {
      if (e.key === 'Escape' && searchInp.value) {
        searchInp.value = '';
        dgQuery = '';
        if (searchClr) searchClr.hidden = true;
        if (dgMapOpen) dgRenderMap();
        else loadGrammarStream(true);
      }
    });
  }
  if (searchClr) {
    searchClr.addEventListener('click', () => {
      if (searchInp) { searchInp.value = ''; searchInp.focus(); }
      dgQuery = '';
      searchClr.hidden = true;
      if (dgMapOpen) dgRenderMap();
      else loadGrammarStream(true);
    });
  }

  // Docked Glossary toggle button (left of #dg-search-inp)
  $('#dg-map-toggle')?.addEventListener('click', () => dgToggleMap());

  // 2-Way Single-Click Liquid Glass Toggle: Cinema | Book
  $('#dg-view-seg')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-dg-view-mode]');
    if (!btn) return;
    const mode = btn.getAttribute('data-dg-view-mode') || 'cinema';
    if (!dgMapOpen && dgViewMode === mode) {
      dgSetViewMode(mode === 'cinema' ? 'notes' : 'cinema');
    } else {
      dgSetViewMode(mode);
    }
  });

  // Right-edge tiered N5-N1 progress rail clicks -> jump/filter cleanly
  $('#dg-jlpt-rail')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-dg-jlpt-tier]');
    if (!btn) return;
    const tid = btn.getAttribute('data-dg-jlpt-tier') || '';
    dgSelectChapter(dgChapter.toUpperCase() === tid.toUpperCase() ? '' : tid);
  });

  // Spine navigation + Liquid Glass checkmark toggle + horizontal continuum row scrub
  const spineListEl = $('#dg-spine-list');
  if (spineListEl) {
    dgBindSpineRowDrag(spineListEl);
    spineListEl.addEventListener('click', e => {
      const cinOut = e.target.closest('[data-dg-launch-cinema]');
      if (cinOut) {
        e.stopPropagation();
        const gid = cinOut.getAttribute('data-dg-launch-cinema') || '';
        dgUserGestured = true;
        if (gid) dgFocusedId = gid;
        dgSetViewMode('cinema');
        return;
      }
      const dmBtn = e.target.closest('[data-dg-share-dm]');
      if (dmBtn) {
        e.stopPropagation();
        dgShareGrammarInDm(dmBtn.dataset.dgShareDm || '', dmBtn);
        return;
      }
      const mkBtn = e.target.closest('[data-dg-make-card]');
      if (mkBtn) {
        e.stopPropagation();
        dgQueueGrammarPointCard(mkBtn.dataset.dgMakeCard || '', mkBtn);
        return;
      }
      const chk = e.target.closest('[data-dg-spine-check]');
      if (chk) {
        e.stopPropagation();
        const gid = chk.getAttribute('data-dg-spine-check') || '';
        const sp = dgSpine.find(s => s.id === gid) || dgPointIndex.get(gid);
        const nextState = (sp && sp.state === 'settled') ? 'unseen' : 'settled';
        dgPersistGrammarState(gid, nextState, false, dgProbForState(nextState));
        return;
      }
      const row = e.target.closest('[data-dg-spine-id], .dg-spine-row[data-dg-spine-row]');
      if (!row) return;
      const gid = row.dataset.dgSpineId || row.dataset.dgSpineRow || '';
      if (gid) dgJumpToGrammarPoint(gid, true);
    });
  }

  // Reading stream & Cinema Shift+Hover + click + haptic continuum interactions
  const streamEl = $('#dg-stream');
  if (streamEl) {
    if (typeof bindUnifiedTokLookup === 'function') bindUnifiedTokLookup(streamEl);
    dgBindContinuumDrag(streamEl);
    if (typeof ResizeObserver === 'function' && !streamEl._dgResizeObs) {
      streamEl._dgResizeObs = new ResizeObserver(() => {
        const h = streamEl.clientHeight;
        if (h > 120) streamEl.style.setProperty('--dg-stream-h', `${h}px`);
      });
      streamEl._dgResizeObs.observe(streamEl);
    }
    streamEl.addEventListener('scroll', dgScheduleFocalCheck, { passive: true });
    streamEl.addEventListener('wheel', () => { dgStopCinemaAutoPlay(); clearTimeout(dgCinemaSnapTimer); dgCinemaAnim = null; }, { passive: true });
    let dgTouchX = 0, dgTouchY = 0;
    streamEl.addEventListener('touchstart', ev => {
      if (!ev.target || !ev.target.closest('[data-dg-autoplay-toggle]')) {
        dgStopCinemaAutoPlay();
      }
      clearTimeout(dgCinemaSnapTimer);
      dgCinemaAnim = null;
      if (ev.touches && ev.touches.length === 1) {
        dgTouchX = ev.touches[0].clientX;
        dgTouchY = ev.touches[0].clientY;
      }
    }, { passive: true });
    streamEl.addEventListener('touchend', ev => {
      if (dgMode !== 'grammar' || dgMapOpen || dgViewMode !== 'cinema' || !dgIsMobileFlow()) return;
      if (!ev.changedTouches || ev.changedTouches.length !== 1) return;
      const dx = ev.changedTouches[0].clientX - dgTouchX;
      const dy = ev.changedTouches[0].clientY - dgTouchY;
      if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        dgUserGestured = true;
        dgStepCinemaDetent(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
    streamEl.addEventListener('click', e => {
      const chBtn = e.target.closest('[data-dg-chapter]');
      if (chBtn) {
        e.stopPropagation();
        dgSelectChapter(chBtn.getAttribute('data-dg-chapter') || '');
        return;
      }

      const autoBtn = e.target.closest('[data-dg-autoplay-toggle]');
      if (autoBtn) {
        e.stopPropagation();
        dgToggleCinemaAutoPlay();
        return;
      }

      const modeBtn = e.target.closest('[data-dg-view-mode]');
      if (modeBtn) {
        e.stopPropagation();
        dgSetViewMode(modeBtn.getAttribute('data-dg-view-mode') || 'cinema');
        return;
      }

      const unmuteBtn = e.target.closest('[data-dg-vid-unmute]');
      if (unmuteBtn) {
        e.stopPropagation();
        dgUserGestured = true;
        dgPlayCinemaVideo({ restart: true, forceUnmute: true });
        return;
      }

      const replayBtn = e.target.closest('[data-dg-vid-replay]');
      if (replayBtn) {
        e.stopPropagation();
        dgUserGestured = true;
        const vid = $('#dg-cinema-video');
        if (vid && !vid.paused && !vid.ended) {
          dgPauseCinemaVideo(false);
        } else {
          dgPlayCinemaVideo({ restart: true, forceUnmute: true });
        }
        return;
      }

      const clickedFrame = e.target.closest('.dg-cinema-frame-box');
      if (clickedFrame && !e.target.closest('.tok, button, a')) {
        const vid = clickedFrame.querySelector('#dg-cinema-video');
        if (vid && (dgCinemaBeat === 4 || dgCinemaBeat === 6)) {
          e.stopPropagation();
          dgUserGestured = true;
          if (vid.muted) {
            dgPlayCinemaVideo({ restart: true, forceUnmute: true });
          } else if (!vid.paused && !vid.ended) {
            dgPauseCinemaVideo(false);
          } else {
            dgPlayCinemaVideo({ restart: true, forceUnmute: true });
          }
          return;
        }
      }

      const stepBtn = e.target.closest('[data-dg-step-detent]');
      if (stepBtn) {
        e.stopPropagation();
        dgUserGestured = true;
        dgStepCinemaDetent(Number(stepBtn.getAttribute('data-dg-step-detent') || 1));
        return;
      }
      const subPip = e.target.closest('[data-dg-sub-beat]');
      if (subPip) {
        e.stopPropagation();
        dgUserGestured = true;
        const bNum = Number(subPip.getAttribute('data-dg-sub-beat') || 3);
        const sIdx = Number(subPip.getAttribute('data-dg-sub-idx') || 0);
        const tl = dgCinemaTimeline;
        if (bNum === 3) {
          const n = Math.max(1, document.querySelectorAll('#dg-stream [data-dg-b3-seg]').length);
          const targetP = tl.b3Start + ((sIdx + 0.5) / n) * (tl.b3End - tl.b3Start);
          dgPositionCinemaAt(targetP, true);
        } else if (bNum === 5) {
          const n = Math.max(1, document.querySelectorAll('#dg-stream [data-dg-b5-seg]').length);
          const targetP = tl.oStart + ((sIdx + 0.5) / n) * (tl.oEnd - tl.oStart);
          dgPositionCinemaAt(targetP, true);
        }
        return;
      }

      const beatBtn = e.target.closest('[data-dg-beat-jump]');
      if (beatBtn) {
        e.stopPropagation();
        dgUserGestured = true;
        dgGlideToBeat(Number(beatBtn.getAttribute('data-dg-beat-jump') || 1));
        return;
      }

      const nextBtn = e.target.closest('[data-dg-next-grammar]');
      if (nextBtn) {
        e.stopPropagation();
        dgStepFocus(1);
        return;
      }

      const launchCinBtn = e.target.closest('[data-dg-launch-cinema]');
      if (launchCinBtn) {
        e.stopPropagation();
        const gid = launchCinBtn.getAttribute('data-dg-launch-cinema') || '';
        dgUserGestured = true;
        if (gid) dgFocusedId = gid;
        dgSetViewMode('cinema');
        return;
      }

      const jumpWord = e.target.closest('[data-ds-jump]');
      if (jumpWord && !e.shiftKey) {
        e.stopPropagation();
        if (typeof openInDictStudio === 'function') {
          openInDictStudio(jumpWord.dataset.dsJump || '', jumpWord.dataset.dsJumpRead || '');
        }
        return;
      }

      const sceneBtn = e.target.closest('[data-dg-scene-key]');
      if (sceneBtn) {
        e.stopPropagation();
        const sk = sceneBtn.getAttribute('data-dg-scene-key') || '';
        const row = sceneBtn.closest('.dg-ex-row');
        if (sk && row) {
          const openNow = !dgOpenScenes.has(sk);
          if (openNow) dgOpenScenes.add(sk);
          else dgOpenScenes.delete(sk);
          row.classList.toggle('is-scene-open', openNow);
          sceneBtn.setAttribute('aria-expanded', openNow ? 'true' : 'false');
          sceneBtn.textContent = openNow ? 'Hide scene' : 'Scene';
          row.querySelectorAll('.dg-scene-beat').forEach(b => { b.hidden = !openNow; });
        }
        return;
      }

      const playBtn = e.target.closest('[data-dg-ex-play]');
      if (playBtn) {
        e.stopPropagation();
        dgUserGestured = true;
        dgPlaySceneAudio(playBtn.dataset.dgExPlay || '', Number(playBtn.dataset.dgExIdx), {
          autoplay: false,
          fallbackBtn: playBtn,
        });
        return;
      }

      const cardBtn = e.target.closest('[data-dg-ex-card]');
      if (cardBtn) {
        e.stopPropagation();
        dgQueueExampleCard(cardBtn.dataset.dgExCard || '', Number(cardBtn.dataset.dgExIdx), cardBtn);
        return;
      }

      const priBtn = e.target.closest('[data-dg-toggle-priority]');
      if (priBtn) {
        e.stopPropagation();
        dgToggleGrammarFlag(priBtn.dataset.dgTogglePriority || '', 'priority');
        return;
      }
      const ignBtn = e.target.closest('[data-dg-toggle-ignore]');
      if (ignBtn) {
        e.stopPropagation();
        dgToggleGrammarFlag(ignBtn.dataset.dgToggleIgnore || '', 'ignored');
        return;
      }
      const dmBtn = e.target.closest('[data-dg-share-dm]');
      if (dmBtn) {
        e.stopPropagation();
        dgShareGrammarInDm(dmBtn.dataset.dgShareDm || '', dmBtn);
        return;
      }
      const mkBtn = e.target.closest('[data-dg-make-card]');
      if (mkBtn) {
        e.stopPropagation();
        dgQueueGrammarPointCard(mkBtn.dataset.dgMakeCard || '', mkBtn);
        return;
      }

      const contStBtn = e.target.closest('[data-dg-cont-st]');
      if (contStBtn) {
        e.stopPropagation();
        const bar = contStBtn.closest('.dg-cont-bar');
        const gid = (bar && bar.dataset.dgContId) || '';
        const st = contStBtn.getAttribute('data-dg-cont-st') || 'reading';
        const targetProb = dgProbForState(st);
        if (bar) dgUpdateContinuumBarLive(bar, targetProb, true);
        if (typeof apPlayContinuumDetentTick === 'function') apPlayContinuumDetentTick(dgBandForProb(targetProb));
        if (gid) dgPersistGrammarState(gid, st, false, targetProb);
        return;
      }

      if (e.target.closest('.dg-cont-bar')) {
        e.stopPropagation();
        return;
      }

      const settleBtn = e.target.closest('[data-dg-settle]');
      if (settleBtn) {
        e.stopPropagation();
        const gid = settleBtn.dataset.dgSettle || '';
        const pt = dgPointIndex.get(gid);
        const nextState = (pt && pt.state === 'settled') ? 'unseen' : 'settled';
        dgPersistGrammarState(gid, nextState, false, dgProbForState(nextState));
        return;
      }

      const jumpBtn = e.target.closest('[data-dg-jump-id]');
      if (jumpBtn) {
        e.stopPropagation();
        dgJumpToGrammarPoint(jumpBtn.dataset.dgJumpId || '');
        return;
      }

      const lessonEl = e.target.closest('.dg-lesson[data-grammar-id]');
      const tok = e.target.closest('.tok[data-word]');
      if (tok && !(dgViewMode === 'cinema' && !e.shiftKey && tok.closest('.dg-b1-pattern'))) {
        if (lessonEl && !lessonEl.classList.contains('is-focus') && !e.shiftKey) {
          dgScrollLessonIntoFocus(lessonEl.dataset.grammarId || '', true);
          return;
        }
        e.stopPropagation();
        if (typeof openDictPop === 'function') openDictPop(tok, e);
        return;
      }

      if (lessonEl && !lessonEl.classList.contains('is-focus')) {
        dgScrollLessonIntoFocus(lessonEl.dataset.grammarId || '', true);
        return;
      }

      // Click-through Cinema lessons (Desktop & Mobile!):
      // Clicking the Cinema stage outside subtitle tokens/buttons/continuum steps smoothly to the next (or left-20% / Shift -> previous) beat!
      if (dgViewMode === 'cinema' && !dgMapOpen && !e.target.closest('button, a, input, .dg-cont-bar') && (!e.target.closest('.tok, .sango-tok') || e.target.closest('.dg-b1-pattern'))) {
        const sel = window.getSelection ? String(window.getSelection() || '').trim() : '';
        if (!sel) {
          const stageEl = e.target.closest('.dg-cinema-stage');
          if (stageEl) {
            dgUserGestured = true;
            const sr = stageEl.getBoundingClientRect();
            const relX = sr.width > 0 ? (e.clientX - sr.left) / sr.width : 0.5;
            dgStepCinemaDetent((e.shiftKey || relX < 0.20) ? -1 : 1);
          }
        }
      }
    });
  }

  // Mobile/portrait document-level scroll listener
  window.addEventListener('scroll', () => {
    if (dgMode === 'grammar' && !dgMapOpen && typeof curTab !== 'undefined' && curTab === 'books') {
      dgScheduleFocalCheck();
    }
  }, { passive: true });
  window.addEventListener('resize', () => {
    if (dgMode === 'grammar' && !dgMapOpen && typeof curTab !== 'undefined' && curTab === 'books') {
      clearTimeout(dgFocusTimer);
      dgFocusTimer = setTimeout(() => {
        dgSyncCinemaViewportHeight();
        dgCinemaCamTarget.measured = false;
        dgFitCinemaSingleLines();
        dgComputeFocalLesson();
      }, 90);
    }
  }, { passive: true });

  // Calm keyboard navigation in Grammar mode (Cinema Beats + Grammar Stepping + Chapters)
  document.addEventListener('keydown', e => {
    if (typeof curTab === 'undefined' || curTab !== 'books' || dgMode !== 'grammar') return;
    const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
    if (e.key === 'Escape' && dgMapOpen) {
      e.preventDefault();
      dgToggleMap(false);
      return;
    }
    if (tag === 'input' || tag === 'textarea' || (document.activeElement && (document.activeElement.isContentEditable || document.activeElement.closest('.dg-cont-bar')))) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === 'm' || e.key === 'M') {
      e.preventDefault();
      dgToggleMap();
    } else if (!dgMapOpen && dgViewMode === 'cinema' && !dgIsMobileFlow() && (e.key === 'ArrowRight' || e.key === 'ArrowDown')) {
      e.preventDefault();
      dgStopCinemaAutoPlay();
      dgUserGestured = true;
      dgStepCinemaDetent(1);
    } else if (!dgMapOpen && dgViewMode === 'cinema' && !dgIsMobileFlow() && (e.key === 'ArrowLeft' || e.key === 'ArrowUp')) {
      e.preventDefault();
      dgStopCinemaAutoPlay();
      dgUserGestured = true;
      dgStepCinemaDetent(-1);
    } else if (!dgMapOpen && dgViewMode === 'cinema' && (e.key === 'p' || e.key === 'P')) {
      e.preventDefault();
      dgToggleCinemaAutoPlay();
    } else if (!dgMapOpen && dgViewMode === 'cinema' && e.key === ' ' && (dgCinemaBeat === 4 || dgCinemaBeat === 6)) {
      e.preventDefault();
      dgUserGestured = true;
      const vid = $('#dg-cinema-video');
      if (vid && !vid.paused && !vid.ended) dgPauseCinemaVideo(false);
      else dgPlayCinemaVideo({ restart: true, forceUnmute: true });
    } else if (!dgMapOpen && (e.key === 'j' || (dgViewMode === 'notes' && (e.key === 'ArrowDown' || e.key === 'ArrowRight')))) {
      e.preventDefault();
      dgStepFocus(1);
    } else if (!dgMapOpen && (e.key === 'k' || (dgViewMode === 'notes' && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')))) {
      e.preventDefault();
      dgStepFocus(-1);
    } else if (!dgMapOpen && (e.key === 's' || e.key === 'S') && dgFocusedId) {
      e.preventDefault();
      const pt = dgPointIndex.get(dgFocusedId);
      const nextState = (pt && pt.state === 'settled') ? 'unseen' : 'settled';
      dgPersistGrammarState(dgFocusedId, nextState, false, dgProbForState(nextState));
    }
  });
}
