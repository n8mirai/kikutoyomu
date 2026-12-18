'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(Math.floor(n)).padStart(2, '0');

// Lightweight rate-limited runtime JS error beacon -> POST /api/telemetry/error
(function initSangoErrorBeacon() {
  if (typeof window === 'undefined' || window.__sangoTelemetryInit) return;
  window.__sangoTelemetryInit = true;
  /** @type {number[]} */
  const sentTimes = [];
  const seenKeys = new Set();
  function sendTelemetryError(kind, message, source, line, col, stack) {
    try {
      const msg = String(message || '').trim().slice(0, 500);
      if (!msg) return;
      const now = Date.now();
      while (sentTimes.length && now - sentTimes[0] > 60_000) sentTimes.shift();
      if (sentTimes.length >= 10) return;
      const key = `${kind}|${msg}|${source || ''}|${line || 0}`;
      if (seenKeys.has(key)) return;
      if (seenKeys.size > 40) seenKeys.clear();
      seenKeys.add(key);
      sentTimes.push(now);
      const tab = (typeof curTab !== 'undefined' && curTab) ? String(curTab) : '';
      const payload = JSON.stringify({
        kind: String(kind || 'error').slice(0, 48),
        message: msg,
        source: String(source || '').slice(0, 250),
        line: Number(line || 0) || 0,
        col: Number(col || 0) || 0,
        stack: String(stack || '').slice(0, 1000),
        tab,
        url: String(location.pathname || '/').slice(0, 250),
      });
      if (navigator.sendBeacon) {
        const blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon('/api/telemetry/error', blob)) return;
      }
      fetch('/api/telemetry/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true,
      }).catch(() => {});
    } catch {}
  }
  window.addEventListener('error', (ev) => {
    const err = ev && ev.error;
    sendTelemetryError(
      'error',
      (err && err.message) || (ev && ev.message) || 'Unknown runtime error',
      (ev && ev.filename) || '',
      (ev && ev.lineno) || 0,
      (ev && ev.colno) || 0,
      (err && err.stack) || '',
    );
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev && ev.reason;
    const msg = (r && typeof r === 'object' && r.message) ? r.message : String(r || 'Unhandled promise rejection');
    const stack = (r && typeof r === 'object' && r.stack) ? r.stack : '';
    sendTelemetryError('unhandledrejection', msg, '', 0, 0, stack);
  });
})();

const IC_PLAY = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style="margin-left:2px"><polygon points="6,4 20,12 6,20"/></svg>`;
const IC_PAUSE = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`;
const IC_PLAY_LG = `<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" style="margin-left:3px"><polygon points="6,4 20,12 6,20"/></svg>`;
const IC_PAUSE_LG = `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.2" height="16" rx="1.2"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.2"/></svg>`;
const IC_NEXT = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>`;
const IC_STOP = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>`;
const IC_PLUS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
const IC_UP = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`;
const IC_DOWN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
const IC_X = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
const IC_UPLOAD = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`;
const IC_FOLDER = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
const IC_TRASH = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`;
const IC_BARS = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`;

function fmtClock(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '00:00';
  const whole = Math.floor(n);
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
function fmtHuman(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '0s';
  const whole = Math.floor(n);
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}
function safeFinitePos(v) {
  const n = Number(v);
  return (Number.isFinite(n) && n >= 0) ? n : 0;
}
function safeLocalDuration() {
  const d = audio ? Number(audio.duration) : 0;
  if (Number.isFinite(d) && d > 0) return d;
  const epDur = Number(currentTrack?.ep?.duration_secs || 0);
  if (Number.isFinite(epDur) && epDur > 0) return epDur;
  const pr = currentTrack ? getProgress(currentTrack.anime.id, currentTrack.ep.id) : null;
  const prDur = Number(pr?.duration_secs || 0);
  if (Number.isFinite(prDur) && prDur > 0) return prDur;
  if (Array.isArray(subCues) && subCues.length) {
    const lastEnd = Number(subCues[subCues.length - 1]?.end || 0);
    if (Number.isFinite(lastEnd) && lastEnd > 0) return lastEnd;
  }
  try {
    if (audio?.seekable && audio.seekable.length > 0) {
      const se = Number(audio.seekable.end(audio.seekable.length - 1));
      if (Number.isFinite(se) && se > 0) return se;
    }
  } catch {}
  return 0;
}
function safeYtDuration() {
  const d = typeof ytAdapter !== 'undefined' ? Number(ytAdapter.getDuration()) : 0;
  if (Number.isFinite(d) && d > 0) return d;
  const vd = Number(ytCurrentVideo?.duration_secs || 0);
  if (Number.isFinite(vd) && vd > 0) return vd;
  if (Array.isArray(ytCues) && ytCues.length) {
    const lastEnd = Number(ytCues[ytCues.length - 1]?.end || 0);
    if (Number.isFinite(lastEnd) && lastEnd > 0) return lastEnd;
  }
  return 0;
}
function safeSeekLocal(targetSecs) {
  if (!audio) return false;
  const raw = Number(targetSecs);
  if (!Number.isFinite(raw)) return false;
  let t = Math.max(0, raw);
  const nativeDur = Number(audio.duration);
  if (Number.isFinite(nativeDur) && nativeDur > 0) {
    t = Math.min(t, Math.max(0, nativeDur - 0.15));
  } else {
    // Live-transcoding HLS / fragmented MP4: clamp safely to currently seekable range so Safari NEVER throws or stalls!
    try {
      if (audio.seekable && audio.seekable.length > 0) {
        const sEnd = Number(audio.seekable.end(audio.seekable.length - 1));
        if (Number.isFinite(sEnd) && sEnd > 0) {
          if (t > sEnd + 3) {
            t = Math.max(0, sEnd - 0.5);
            toast(`Stream buffering (${fmtClock(sEnd)} ready so far)…`);
          } else {
            t = Math.min(t, sEnd);
          }
        }
      }
    } catch {}
  }
  if (!Number.isFinite(t)) return false;
  try {
    audio.currentTime = t;
    syncMediaSessionPosition();
    return true;
  } catch {
    return false;
  }
}
let lastMediaSessionTrackKey = '';
let warmAudioNode = null;
let warmAudioGain = null;
let warmAudioStopTimer = 0;
let warmAudioReleaseTimer = 0;

// Keep iOS AVAudioSession & Bluetooth/CarPlay audio route warm for 25s after pause -> 0ms instant unpause!
function keepAudioRouteWarm() {
  if (!isTouchMobile() && !/iPad|iPhone|iPod|Macintosh/i.test(navigator.userAgent)) return;
  clearTimeout(warmAudioReleaseTimer);
  warmAudioReleaseTimer = 0;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    if (!warmAudioNode) {
      warmAudioNode = audioCtx.createOscillator();
      warmAudioNode.type = 'sine';
      warmAudioNode.frequency.value = 40;
      warmAudioGain = audioCtx.createGain();
      const now = audioCtx.currentTime;
      warmAudioGain.gain.setValueAtTime(0.000001, now);
      warmAudioGain.gain.linearRampToValueAtTime(0.000012, now + 0.015);
      warmAudioNode.connect(warmAudioGain);
      warmAudioGain.connect(audioCtx.destination);
      warmAudioNode.start();
    }
    clearTimeout(warmAudioStopTimer);
    warmAudioStopTimer = setTimeout(releaseAudioRouteWarm, 25000);
  } catch {}
}
function releaseAudioRouteWarm() {
  clearTimeout(warmAudioStopTimer);
  clearTimeout(warmAudioReleaseTimer);
  warmAudioStopTimer = 0;
  warmAudioReleaseTimer = 0;
  try { if (warmAudioNode) { warmAudioNode.stop(); warmAudioNode.disconnect(); } } catch {}
  try { if (warmAudioGain) warmAudioGain.disconnect(); } catch {}
  warmAudioNode = null;
  warmAudioGain = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') releaseAudioRouteWarm();
});

function syncMediaSessionMetadata(force = false) {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  if (activeMediaSource === 'local' && currentTrack) {
    const { anime, ep } = currentTrack;
    const key = `local:${anime.id}:${ep.id}`;
    if (!force && key === lastMediaSessionTrackKey) return;
    lastMediaSessionTrackKey = key;
    const epLbl = ep.title || `Episode ${pad(ep.number)}`;
    const artSrc = anime.has_cover
      ? new URL(coverUrl(anime), location.origin).href
      : new URL(`/api/thumb/${encodeURIComponent(anime.id)}/${encodeURIComponent(ep.id)}`, location.origin).href;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${anime.title} · EP ${pad(ep.number)}`,
        artist: epLbl,
        album: 'Sango',
        artwork: [{ src: artSrc, sizes: '512x512', type: 'image/jpeg' }],
      });
    } catch {}
  } else if (activeMediaSource === 'yt' && ytCurrentVideo) {
    const key = `yt:${ytCurrentVideo.id}`;
    if (!force && key === lastMediaSessionTrackKey) return;
    lastMediaSessionTrackKey = key;
    const thumb = `https://i.ytimg.com/vi/${encodeURIComponent(ytCurrentVideo.id)}/hqdefault.jpg`;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: ytCurrentVideo.title || 'ImmersionTube',
        artist: ytCurrentVideo.channel || 'Sango',
        album: 'ImmersionTube',
        artwork: [{ src: thumb, sizes: '480x360', type: 'image/jpeg' }],
      });
    } catch {}
  }
}
function syncMediaSessionPosition() {
  if (!('mediaSession' in navigator)) return;
  try {
    if (activeMediaSource === 'local' && currentTrack) {
      navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
      const dur = safeLocalDuration();
      const pos = Math.min(dur, safeFinitePos(audio.currentTime));
      const rate = Number.isFinite(audio.playbackRate) && audio.playbackRate > 0 ? audio.playbackRate : 1;
      if (typeof navigator.mediaSession.setPositionState === 'function' && Number.isFinite(dur) && dur > 0) {
        navigator.mediaSession.setPositionState({ duration: dur, playbackRate: rate, position: pos });
      }
    } else if (activeMediaSource === 'yt' && ytCurrentVideo) {
      const playing = typeof ytAdapter !== 'undefined' && ytAdapter.isPlaying();
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      const dur = safeYtDuration();
      const pos = Math.min(dur, safeFinitePos(typeof ytAdapter !== 'undefined' ? ytAdapter.getTime() : 0));
      if (typeof navigator.mediaSession.setPositionState === 'function' && Number.isFinite(dur) && dur > 0) {
        navigator.mediaSession.setPositionState({ duration: dur, playbackRate: 1, position: pos });
      }
    }
  } catch {}
}
function initMediaSessionHandlers() {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setActionHandler !== 'function') return;
  const setH = (act, fn) => { try { navigator.mediaSession.setActionHandler(act, fn); } catch {} };
  setH('play', () => {
    if (activeMediaSource === 'yt' && ytCurrentVideo) ytAdapter.play();
    else if (currentTrack && audio.paused) togglePlayPause();
  });
  setH('pause', () => {
    if (activeMediaSource === 'yt' && ytCurrentVideo) ytAdapter.pause();
    else if (currentTrack && !audio.paused) togglePlayPause();
  });
  setH('seekbackward', d => {
    const step = (d && Number.isFinite(d.seekOffset)) ? d.seekOffset : 10;
    if (activeMediaSource === 'yt' && ytCurrentVideo) {
      ytAdapter.seek(Math.max(0, safeFinitePos(ytAdapter.getTime()) - step));
      syncYtSubtitles(true);
    } else if (currentTrack) {
      safeSeekLocal(safeFinitePos(audio.currentTime) - step);
      syncSubtitleToAudio(true);
      syncLocalCinemaBar();
    }
  });
  setH('seekforward', d => {
    const step = (d && Number.isFinite(d.seekOffset)) ? d.seekOffset : 10;
    if (activeMediaSource === 'yt' && ytCurrentVideo) {
      const dur = safeYtDuration();
      ytAdapter.seek(dur > 0 ? Math.min(dur, safeFinitePos(ytAdapter.getTime()) + step) : safeFinitePos(ytAdapter.getTime()) + step);
      syncYtSubtitles(true);
    } else if (currentTrack) {
      safeSeekLocal(safeFinitePos(audio.currentTime) + step);
      syncSubtitleToAudio(true);
      syncLocalCinemaBar();
    }
  });
  setH('seekto', d => {
    if (!d || !Number.isFinite(d.seekTime)) return;
    if (activeMediaSource === 'yt' && ytCurrentVideo) {
      ytAdapter.seek(Math.max(0, d.seekTime));
      syncYtSubtitles(true);
    } else if (currentTrack) {
      safeSeekLocal(d.seekTime);
      syncSubtitleToAudio(true);
      syncLocalCinemaBar();
    }
  });
  setH('previoustrack', () => {
    if (activeMediaSource === 'local' && queueIdx > 0) playQueueIndex(queueIdx - 1);
  });
  setH('nexttrack', () => {
    if (activeMediaSource === 'local' && queueIdx + 1 < queue.length) playQueueIndex(queueIdx + 1);
  });
  setH('stop', () => {
    if (activeMediaSource === 'yt' && ytCurrentVideo) ytAdapter.pause();
    else if (currentTrack) stopAndClear();
  });
}

/* ================= Natural Episode Auto-Sort ================= */
const natCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function parseSeasonEp(name) {
  const s = String(name || '').toUpperCase();
  const se = s.match(/S(\d{1,2})\s*E(\d{1,4})/);
  if (se) return [Number(se[1]) || 1, Number(se[2])];
  const ep = s.match(/(?:^|[^A-Z])(?:EP(?:ISODE)?|E)[\s._#-]*(\d{1,4})/);
  if (ep) return [1, Number(ep[1])];
  const lead = s.trim().match(/^(\d{1,4})/);
  if (lead) return [1, Number(lead[1])];
  const nums = [...s.matchAll(/(\d{1,4})(?!KB|P\b)/g)].map(m => Number(m[1])).filter(n => n > 0 && n < 1000 && n !== 720 && n !== 480);
  return [1, nums.length ? nums[nums.length - 1] : 99999];
}
function sortFilesNaturally(files) {
  return [...files].sort((a, b) => {
    const [sa, ea] = parseSeasonEp(a.name), [sb, eb] = parseSeasonEp(b.name);
    if (sa !== sb) return sa - sb;
    if (ea !== eb) return ea - eb;
    return natCollator.compare(a.name, b.name);
  });
}
function guessDestinationLabel(file, targetVal) {
  if (targetVal && targetVal !== 'auto') return getAnime(targetVal)?.title || targetVal;
  const hay = ((file.webkitRelativePath || '') + ' ' + file.name).toLowerCase();
  const comp = hay.replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]/g, '');
  if (/mha|bnha|myhero|heroacademia|bokunohero|ヒロアカ|僕のヒーロー/.test(comp)) return 'My Hero Academia';
  if (/monster|モンスター|tenma|johan/.test(comp)) return 'Monster';
  if (/greatpretender|pretender|グレートプリテンダー/.test(comp)) return 'Great Pretender';
  if (/deathnote|デスノート/.test(comp)) return 'Death Note';
  if (/spyxfamily|spyfamily|スパイファミリー/.test(comp)) return 'Spy × Family';
  if (/fmab|fullmetal|brotherhood|鋼の錬金術師/.test(comp)) return 'Fullmetal Alchemist';
  if (/steinsgate|シュタインズ/.test(comp)) return 'Steins;Gate';
  if (/attackontitan|shingeki|進撃の巨人/.test(comp)) return 'Attack on Titan';
  if (/toshishun|garasudo|botchan|gongitsune|goodbye|kazetachinu|hyakunin/.test(comp)) return 'Japanese Stories';
  for (const a of state.library) {
    const tComp = a.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (hay.includes(a.id) || (tComp.length >= 4 && comp.includes(tComp))) return a.title;
  }
  const dir = (file.webkitRelativePath || '').split('/')[0];
  return (dir && dir !== file.name) ? dir : 'My Hero Academia';
}

/* ================= Toast & API ================= */
let toastT = 0;
function toast(msg, err = false) {
  $('#toast-msg').textContent = msg;
  $('#toast').className = 'on' + (err ? ' err' : '');
  clearTimeout(toastT);
  toastT = setTimeout(() => { $('#toast').className = ''; }, err ? 3800 : 2200);
}
const IS_LOCAL_HOST = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
let activeClientAccountId = localStorage.getItem('mingo_account_id') || '';
if (IS_LOCAL_HOST && !activeClientAccountId) {
  activeClientAccountId = 'default';
  localStorage.setItem('mingo_account_id', 'default');
}
let vocabRev = 0;
let vocabWriteChain = Promise.resolve();
const pendingWordOps = new Map(); // word -> { status, seq, altWord }
const vocabAliasMap = new Map();  // rawWord -> canonicalWord
let sangoAcctGen = 1;
let sangoCacheEpoch = 1;

function bumpAcctGen(newId) {
  sangoAcctGen++;
  sangoCacheEpoch++;
  if (newId !== undefined) {
    const next = newId || '';
    activeClientAccountId = next;
    if (activeClientAccountId) localStorage.setItem('mingo_account_id', activeClientAccountId);
    else localStorage.removeItem('mingo_account_id');
    resetAllPerAccountClientState();
  }
  return sangoAcctGen;
}

const SangoAcct = {
  gen() { return sangoAcctGen; },
  id() { return activeClientAccountId || ''; },
  snapshot() { return { gen: sangoAcctGen, id: activeClientAccountId || '' }; },
  isCurrent(gen, id) {
    if (gen !== sangoAcctGen) return false;
    if (id !== undefined && String(id || '') !== String(activeClientAccountId || '')) return false;
    return true;
  },
  assertCurrent(gen, id) {
    if (!this.isCurrent(gen, id)) {
      const err = new Error('Stale account generation');
      err.isStaleAccount = true;
      throw err;
    }
    return true;
  },
  headers(id) {
    const aid = id !== undefined ? String(id || '') : (activeClientAccountId || '');
    if (!aid) return {};
    return { 'X-Mingo-Account': aid, 'X-Sango-Account': aid };
  },
  bump(newId) {
    return bumpAcctGen(newId);
  }
};
window.SangoAcct = SangoAcct;

function resetClientVocabSyncState() {
  vocabRev = 0;
  vocabWriteChain = Promise.resolve();
  pendingWordOps.clear();
  vocabAliasMap.clear();
  try {
    if (typeof vocab !== 'undefined' && vocab) {
      vocab.known?.clear();
      vocab.learning?.clear();
      vocab.ignored?.clear();
      vocab.priority?.clear();
      vocab.unignored?.clear();
    }
  } catch {}
}
// Account-scoped SWR Page & Data Cache (memory + sessionStorage) for instant Back/Forward/Reload!
const sangoApiMemCache = new Map(); // cacheKey -> { data, ts, ttl }
const SANGO_API_CACHE_MAX = 48;
function sangoCachePolicyForUrl(url) {
  if (typeof url !== 'string') return 0;
  if (url.startsWith('/api/subtitles/') || (url.startsWith('/api/yt/') && url.endsWith('/subtitles'))) return 5 * 60 * 1000;
  if (url.startsWith('/api/dict-studio/detail') || url.startsWith('/api/wordmap')) return 2 * 60 * 1000;
  if (url === '/api/dictionaries') return 60 * 1000;
  return 0;
}
function sangoCacheKey(url, acctId = activeClientAccountId) {
  return `${acctId || 'default'}::${url}`;
}
function clearSangoPageCache(prefix = '') {
  sangoCacheEpoch++;
  if (!prefix) {
    sangoApiMemCache.clear();
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('sango.pc.')) sessionStorage.removeItem(k);
      }
    } catch {}
    return;
  }
  for (const k of [...sangoApiMemCache.keys()]) {
    if (k.includes(prefix)) sangoApiMemCache.delete(k);
  }
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('sango.pc.') && k.includes(prefix)) sessionStorage.removeItem(k);
    }
  } catch {}
}
function readSangoSessionCache(key, ttl) {
  try {
    const raw = sessionStorage.getItem('sango.pc.' + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (Date.now() - (parsed.ts || 0)) > ttl) {
      sessionStorage.removeItem('sango.pc.' + key);
      return null;
    }
    return parsed.data;
  } catch { return null; }
}
function writeSangoSessionCache(key, data) {
  try {
    const raw = JSON.stringify({ ts: Date.now(), data });
    if (raw.length > 350_000) return; // Keep sessionStorage nimble
    sessionStorage.setItem('sango.pc.' + key, raw);
  } catch {
    // Evict oldest page-cache entries cleanly if sessionStorage is tight
    try {
      let removed = 0;
      for (let i = sessionStorage.length - 1; i >= 0 && removed < 6; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('sango.pc.')) { sessionStorage.removeItem(k); removed++; }
      }
    } catch {}
  }
}

function resetAllPerAccountClientState() {
  resetClientVocabSyncState();
  clearSangoPageCache();
  if (typeof resetAutopilotClientState === 'function') resetAutopilotClientState();
  if (typeof resetDictStudioState === 'function') resetDictStudioState();
  if (typeof resetGrammarBookState === 'function') resetGrammarBookState();
  if (typeof resetDictPopupAndSpanState === 'function') resetDictPopupAndSpanState();
  if (typeof resetSessionAccountState === 'function') resetSessionAccountState();
  if (typeof sangoUndoStack !== 'undefined' && Array.isArray(sangoUndoStack)) sangoUndoStack.length = 0;
  if (typeof dmLiveVer !== 'undefined') dmLiveVer = 0;
  if (typeof resetAnkiSyncAccountState === 'function') resetAnkiSyncAccountState();
  if (typeof ankiLiveState !== 'undefined' && ankiLiveState && typeof ankiLiveState === 'object') {
    ankiLiveState.connected = false;
    ankiLiveState.decks = [];
    ankiLiveState.models = [];
  }
}

function setClientAccountId(id) {
  const next = id || '';
  const changed = next !== activeClientAccountId;
  if (changed) {
    bumpAcctGen(next);
  } else {
    activeClientAccountId = next;
    if (activeClientAccountId) localStorage.setItem('mingo_account_id', activeClientAccountId);
    else localStorage.removeItem('mingo_account_id');
  }
}
async function api(url, opts = {}) {
  const method = String(opts.method || 'GET').toUpperCase();
  const reqAcctId = opts.accountId !== undefined ? String(opts.accountId || '') : (activeClientAccountId || '');
  const reqAcctGen = opts.acctGen !== undefined ? opts.acctGen : sangoAcctGen;
  const reqCacheEpoch = sangoCacheEpoch;
  if (opts.acctGen !== undefined && !SangoAcct.isCurrent(reqAcctGen, reqAcctId)) {
    const err = new Error('Cancelled stale account request');
    err.isStaleAccount = true;
    throw err;
  }
  const ttl = (method === 'GET' && !opts.noCache) ? sangoCachePolicyForUrl(url) : 0;
  const ck = ttl > 0 ? sangoCacheKey(url, reqAcctId) : '';
  if (ttl > 0) {
    const hit = sangoApiMemCache.get(ck);
    if (hit && (Date.now() - hit.ts) <= ttl) return hit.data;
    const ssHit = readSangoSessionCache(ck, ttl);
    if (ssHit !== null) {
      sangoApiMemCache.set(ck, { data: ssHit, ts: Date.now(), ttl });
      return ssHit;
    }
  } else if (method !== 'GET') {
    // Auto-invalidate related page caches on mutations so stale pages NEVER linger
    if (url.startsWith('/api/vocab') || url.startsWith('/api/cards')) clearSangoPageCache('/api/wordmap');
    if (url.startsWith('/api/dictionaries')) clearSangoPageCache('/api/dict-studio/detail');
    if (url.startsWith('/api/subtitles')) clearSangoPageCache('/api/subtitles/');
  }
  const headers = Object.assign({}, SangoAcct.headers(reqAcctId), opts.headers || {});
  const fetchOpts = { credentials: 'same-origin', ...opts, headers };
  delete fetchOpts.acctGen;
  delete fetchOpts.accountId;
  delete fetchOpts.noCache;
  const res = await fetch(url, fetchOpts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.authRequired = !!data.auth_required;
    throw err;
  }
  if (
    ttl > 0
    && ck
    && reqAcctGen === sangoAcctGen
    && reqAcctId === (activeClientAccountId || '')
    && reqCacheEpoch === sangoCacheEpoch
  ) {
    if (sangoApiMemCache.size >= SANGO_API_CACHE_MAX) {
      const oldestKey = sangoApiMemCache.keys().next().value;
      if (oldestKey) sangoApiMemCache.delete(oldestKey);
    }
    sangoApiMemCache.set(ck, { data, ts: Date.now(), ttl });
    writeSangoSessionCache(ck, data);
  }
  if (
    method === 'POST'
    && (url === '/api/cards' || url === '/api/cards/clone')
    && data && data.card
    && reqAcctGen === sangoAcctGen
    && typeof window.hotLoadCardInCreator === 'function'
  ) {
    try { window.hotLoadCardInCreator(data.card); } catch {}
  }
  return data;
}

/* ================= State ================= */
let state = {
  config: {}, library: [], playlists: [], history: [], active_session: null,
  stats: { today_secs: 0, total_secs: 0, session_count: 0, streak_days: 0, per_anime: [] },
  progress: {}
};
let curTab = 'anime';
let selectedAnimeId = null;
let selectedPlaylistId = null;
let showPlAddBar = false;
let togglWorkspaces = [], togglProjects = [];
let pendingBulkFiles = [];

/* ================= Audio & Session ================= */
const audio = $('#audio');
const SANGO_VOL_KEY = 'sango.vol.v1';
const SANGO_MUTE_KEY = 'sango.muted.v1';

function getSavedVolume() {
  try {
    const raw = localStorage.getItem(SANGO_VOL_KEY);
    if (raw !== null && raw !== '') {
      const n = parseFloat(raw);
      if (isFinite(n)) return Math.max(0, Math.min(1, n));
    }
  } catch {}
  return 1;
}
function getSavedMuted() {
  try { return localStorage.getItem(SANGO_MUTE_KEY) === '1'; } catch { return false; }
}
function syncVolumeControlsUI(vol01 = getSavedVolume(), isMuted = getSavedMuted()) {
  const pct = String(Math.round((isMuted ? 0 : vol01) * 100));
  const rawPct = String(Math.round(vol01 * 100));
  if ($('#lc-vol') && !$('#lc-vol').matches(':active')) $('#lc-vol').value = isMuted ? '0' : rawPct;
  if ($('#lc-mute')) $('#lc-mute').style.opacity = (isMuted || vol01 <= 0) ? '.45' : '1';
  if ($('#yc-vol') && !$('#yc-vol').matches(':active')) $('#yc-vol').value = isMuted ? '0' : rawPct;
  if ($('#yc-mute')) $('#yc-mute').style.opacity = (isMuted || vol01 <= 0) ? '.45' : '1';
  return pct;
}
function saveVolumePrefs(vol01, isMuted) {
  const clamped = Math.max(0, Math.min(1, Number(vol01)));
  const finalVol = isFinite(clamped) ? clamped : getSavedVolume();
  const finalMuted = !!isMuted;
  try {
    localStorage.setItem(SANGO_VOL_KEY, finalVol.toFixed(3));
    localStorage.setItem(SANGO_MUTE_KEY, finalMuted ? '1' : '0');
  } catch {}
  try {
    if (audio) { audio.volume = finalVol; audio.muted = finalMuted; }
    const ytV = document.getElementById('yt-native-video');
    if (ytV) { ytV.volume = finalVol; ytV.muted = finalMuted; }
  } catch {}
  syncVolumeControlsUI(finalVol, finalMuted);
}
function applySavedVolumeToMedia(el) {
  if (!el) return;
  const v = getSavedVolume();
  const m = getSavedMuted();
  try {
    if (Math.abs((el.volume ?? 1) - v) > 0.004) el.volume = v;
    if (!!el.muted !== m) el.muted = m;
  } catch {}
  syncVolumeControlsUI(v, m);
}
applySavedVolumeToMedia(audio);
if (audio) {
  audio.addEventListener('loadedmetadata', () => applySavedVolumeToMedia(audio));
  audio.addEventListener('play', () => applySavedVolumeToMedia(audio));
}
const SPEEDS = [1.0, 1.25, 1.5, 0.75];
let speedIdx = 0;
let queue = [], queueIdx = -1, currentTrack = null;
let sessionStartedMs = 0, sessionActive = false;
let sessionAccruedSecs = 0;
let sessionLastTickMs = 0;
let sessionLastMediaPos = -1;
let sessionId = null;
let sessionCheckpointSeq = 0;
let sessionPendingIntervals = [];
let sessionLastRetryMs = 0;
let lastUserActivityMs = Date.now();
let unattendedAutoAdvanceCount = 0;
const SANGO_TAB_ID = Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
const sangoPlaybackLockChannel = (typeof BroadcastChannel !== 'undefined') ? new BroadcastChannel('sango-playback-lock') : null;

function markUserActivity() {
  lastUserActivityMs = Date.now();
  unattendedAutoAdvanceCount = 0;
}
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => {
  window.addEventListener(ev, markUserActivity, { passive: true, capture: true });
});

function broadcastPlaybackClaim() {
  const msg = { type: 'claim', tabId: SANGO_TAB_ID, acct: activeClientAccountId || 'default', ts: Date.now() };
  try { if (sangoPlaybackLockChannel) sangoPlaybackLockChannel.postMessage(msg); } catch {}
  try { localStorage.setItem('sango.playback.claim', JSON.stringify(msg)); } catch {}
}
function handleRemotePlaybackClaim(msg) {
  if (!msg || msg.type !== 'claim' || msg.tabId === SANGO_TAB_ID) return;
  const myAcct = activeClientAccountId || 'default';
  if (msg.acct && msg.acct !== myAcct) return;
  // Another tab for the same account started playback — pause this tab cleanly so two tabs NEVER double-play or double-log!
  let pausedAny = false;
  if (audio && !audio.paused) { try { audio.pause(); pausedAny = true; } catch {} }
  if (typeof ytAdapter !== 'undefined' && ytAdapter && ytAdapter.isPlaying && ytAdapter.isPlaying()) {
    try { ytAdapter.pause(); pausedAny = true; } catch {}
  }
  if (pausedAny && sessionActive) {
    stopBackendSession(true, false).catch(() => {});
  }
}
if (sangoPlaybackLockChannel) {
  sangoPlaybackLockChannel.onmessage = e => handleRemotePlaybackClaim(e.data);
}
window.addEventListener('storage', e => {
  if (e.key === 'sango.playback.claim' && e.newValue) {
    try { handleRemotePlaybackClaim(JSON.parse(e.newValue)); } catch {}
  }
});

/* ================= Vocab Store, Auto-Ignore & Krashen i+1 Heatmap ================= */
const jaSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
  ? new Intl.Segmenter('ja', { granularity: 'word' })
  : null;

const vocab = { known: new Set(), learning: new Set(), ignored: new Set(), priority: new Set(), unignored: new Set() };
function vocabStateSig() {
  const aid = (typeof state !== 'undefined' && state.active_account?.id) || activeClientAccountId || 'default';
  return `${aid}:${vocabRev}:${vocab.known.size}:${vocab.ignored.size}:${vocab.unignored.size}:${vocab.learning.size}`;
}

// Grammatical particles, auxiliaries, copula fragments & tiny kana noise auto-ignored for clean T1/T2/T3
const AUTO_IGNORE_KANA = new Set([
  'です','ます','まし','ませ','でし','でした','ません','から','まで','より','ほど','だけ','しか',
  'ので','のに','けど','けれど','けれども','でも','なら','たら','たり','って','ちゃ','じゃ','では',
  'には','とは','への','かも','など','こそ','さえ','すら','つつ','ながら','ない','なく','なかっ',
  'なかった','れる','られ','せる','させ','たい','たく','てい','てる','てた','ていた','しまっ','しまう',
  'しまい','しまった','よう','そう','らし','らしい','みたい','でしょ','でしょう','だろ','だろう',
  'だっ','だった','あっ','いっ','おっ','んだ','んです','もの','こと','ところ','ため','たち','ども',
  'さん','くん','ちゃん','さま','っけ','かな','かしら','ばかり','くらい','ぐらい','という','として',
  'による','において','について','これ','それ','あれ','どれ','ここ','そこ','あそこ','どこ','この',
  'その','あの','どの','こう','そう','ああ','どう','いる','ある','する','なる','くる','いく','おる',
  'して','した','され','でき','できる','おり','あり','なり','てき','きた','きて','いけ','ゆく',
  'いま','います','いました','いません','いて','いた','いませ'
]);

function isAutoIgnoredToken(word, isWordLike) {
  if (!isWordLike || !word) return true;
  const w = word.trim();
  if (!w) return true;
  // Brackets, parentheses, grammar symbols, punctuation, numbers, ASCII symbols
  if (/^[\s\p{P}\p{S}0-9０-９a-zA-Z「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`\-+=/*\\|_<>]+$/u.test(w)) return true;
  // Single hiragana OR single katakana
  if (/^[\u3040-\u309F\u30A0-\u30FF]$/.test(w)) return true;
  // Pure small kana / prolonged marks / iteration marks / tiny gibberish kana fragments
  if (/^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮー々ゝゞヽヾ]+$/.test(w)) return true;
  // Repeated identical kana (e.g. ああ, ええ, おお, んん, アー)
  if (w.length <= 3 && /^(.)\1+$/.test(w)) return true;
  // Common 2-char katakana whisper artifacts (only kana, <=2 chars)
  if (/^[\u30A0-\u30FF]{1,2}$/.test(w)) return true;
  // Pure hiragana grammatical particles/auxiliaries
  if (AUTO_IGNORE_KANA.has(w)) return true;
  return false;
}

function getWordStatus(word, autoIgnored) {
  const w = vocabAliasMap.get(word) || word;
  if (vocab.ignored.has(w) || vocab.ignored.has(word)) return 'ignore';
  if (vocab.known.has(w) || vocab.known.has(word)) return 'known';
  if ((w === 'いい' || word === 'いい') && vocab.known.has('良い')) return 'known';
  if ((w === '良い' || word === '良い') && vocab.known.has('いい')) return 'known';
  if (vocab.learning.has(w) || vocab.learning.has(word)) return 'learning';
  if (vocab.priority.has(w) || vocab.priority.has(word)) return 'unknown';
  if (vocab.unignored.has(w) || vocab.unignored.has(word)) return 'unknown';
  if (autoIgnored) return 'ignore';
  return 'unknown';
}

// Sango Immersion Rank Ladder: honest JLPT / Joyo / Nation anchors (fallback when server Rank v2 not yet hydrated)
const SANGO_RANKS = [
  [1, 'N5',     'N5',        '#94A3B8', 'Foundations — kana rhythm, particles & core daily words',    0,     265,   535,   800],
  [2, 'N4',     'N4',        '#34D399', 'Everyday speech — slice-of-life & vlogs opening up',        800,  1200,  1600,  2000],
  [3, 'N3',     'N3',        '#38BDF8', 'Immersion takeoff — plot-driven anime clicks',             2000,  2835,  3665,  4500],
  [4, 'N2',     'N2',        '#A78BFA', 'Monolingual unlock — 国語辞典 & native drama flow',        4500,  5665,  6835,  8000],
  [5, 'N1',     'N1',        '#FB7185', 'High fluency — novels, news & nuance effortless',          8000, 10000, 12000, 14000],
  [6, 'ぺらぺら', 'Pera Pera', '#FACC15', 'Native-effortless flow — ペラペラ',                       14000, 17600, 21300, 25000],
];
function computeImmersionRank(knownOrRank) {
  if (knownOrRank && typeof knownOrRank === 'object' && knownOrRank.full_title) {
    return knownOrRank;
  }
  const n = Math.max(0, Number(knownOrRank) || 0);
  let idx = 0;
  for (let i = SANGO_RANKS.length - 1; i >= 0; i--) {
    if (n >= SANGO_RANKS[i][5]) { idx = i; break; }
  }
  const [tier, jp, en, color, subtitle, f3, f2, f1, nextT] = SANGO_RANKS[idx];
  const isTop = idx + 1 >= SANGO_RANKS.length;
  let sub, curFloor, nextAt, nextLabel;
  if (isTop) {
    sub = ''; curFloor = f3; nextAt = nextT; nextLabel = 'ぺらぺら';
  } else if (n < f2) {
    sub = 'Ⅲ'; curFloor = f3; nextAt = f2; nextLabel = `${jp} Ⅱ`;
  } else if (n < f1) {
    sub = 'Ⅱ'; curFloor = f2; nextAt = f1; nextLabel = `${jp} Ⅰ`;
  } else {
    const nextName = SANGO_RANKS[idx + 1][1];
    sub = 'Ⅰ'; curFloor = f1; nextAt = nextT;
    nextLabel = (idx + 2 >= SANGO_RANKS.length) ? nextName : `${nextName} Ⅲ`;
  }
  const span = Math.max(1, nextAt - curFloor);
  const pct = n >= nextAt ? 100 : Math.min(100, Math.round(((n - curFloor) * 100) / span));
  return {
    tier, jp, en, sub, color, subtitle,
    full_title: sub ? `${jp} ${sub}` : jp,
    known_count: n, cur_floor: curFloor, next_at: nextAt,
    next_label: nextLabel, to_next: Math.max(0, nextAt - n), pct,
  };
}
function getAccountRank(acctOrId, fallbackKnownCount = null) {
  if (acctOrId && typeof acctOrId === 'object') {
    if (acctOrId.rank && typeof acctOrId.rank === 'object' && acctOrId.rank.full_title) {
      return acctOrId.rank;
    }
    if (acctOrId.full_title && acctOrId.jp && acctOrId.tier != null) {
      return acctOrId;
    }
  }
  const active = (typeof state !== 'undefined' && state?.active_account) || null;
  const accounts = (typeof state !== 'undefined' && Array.isArray(state?.accounts)) ? state.accounts : [];
  let lookupId = '';
  if (typeof acctOrId === 'string') {
    lookupId = acctOrId.trim();
  } else if (acctOrId && typeof acctOrId === 'object' && acctOrId.id) {
    lookupId = String(acctOrId.id);
  }
  if (!lookupId && (acctOrId == null || acctOrId === '')) {
    if (active?.rank && active.rank.full_title) return active.rank;
    lookupId = active?.id || (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '') || '';
  }
  let matched = null;
  if (lookupId) {
    if (active && active.id === lookupId && active.rank && active.rank.full_title) {
      return active.rank;
    }
    matched = accounts.find(a => a && a.id === lookupId) || null;
    if (matched?.rank && matched.rank.full_title) {
      return matched.rank;
    }
  }
  const objKnown = (acctOrId && typeof acctOrId === 'object') ? acctOrId.known_count : null;
  const fallback = fallbackKnownCount ?? objKnown ?? matched?.known_count ?? (acctOrId == null || acctOrId === '' ? active?.known_count : null) ?? 0;
  return computeImmersionRank(fallback);
}
function syncActiveAccountRankLocal(rankObj, acctId = null) {
  if (!rankObj || typeof rankObj !== 'object' || !rankObj.full_title) return;
  const targetId = acctId || state.active_account?.id || (typeof activeClientAccountId !== 'undefined' ? activeClientAccountId : '');
  if (state.active_account && (!targetId || state.active_account.id === targetId)) {
    state.active_account.rank = rankObj;
  }
  if (targetId && Array.isArray(state.accounts)) {
    const rec = state.accounts.find(a => a && a.id === targetId);
    if (rec) rec.rank = rankObj;
  }
}
function formatRankPillarsTooltip(rk) {
  if (!rk || !rk.pillars) return rk?.subtitle || '';
  const norm = s => String(s || '').trim().replace(/Ⅲ/g, 'III').replace(/Ⅱ/g, 'II').replace(/Ⅰ/g, 'I');
  const v = rk.pillars.vocab || {};
  const k = rk.pillars.kanji || {};
  const g = rk.pillars.grammar || {};
  const cov = Math.round(Number(v.coverage_pct ?? rk.coverage_pct ?? 0));
  const kanjiRaw = Number(k.raw ?? rk.kanji_raw ?? 0);
  const gSet = Number(g.settled ?? rk.grammar_settled ?? 0);
  const gTot = Number(g.total ?? rk.grammar_total ?? 0);
  return `Vocab ${norm(v.rank || rk.full_title)} (~${cov}% cov) · Kanji ${norm(k.rank)} (${kanjiRaw}字) · Grammar ${norm(g.rank)} (${gSet}/${gTot})`;
}
let rankMapExpanded = localStorage.getItem('sango_rank_map_open') !== '0';
let rankGraphScale = localStorage.getItem('sango_rank_graph_scale') || 'horizon'; // 'horizon' | 'full'

function buildKnownWordTimeline(myKnown) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const dailyMap = new Map();
  const savedDaily = (state.vocab && state.vocab.daily_known) || {};
  for (const [d, v] of Object.entries(savedDaily)) {
    if (d && Number.isFinite(Number(v))) dailyMap.set(d, Math.max(0, Number(v)));
  }
  dailyMap.set(todayStr, myKnown);

  // Also mine real daily immersion session deltas from state.history so even existing accounts get a rich real curve!
  const hist = Array.isArray(state.history) ? state.history : [];
  const gainsByDay = new Map();
  const minsByDay = new Map();
  for (const s of hist) {
    const day = String(s.ended_at || s.started_at || '').slice(0, 10);
    if (!day || day.length !== 10) continue;
    const g = Number(s.words_marked_known || 0) + (Array.isArray(s.known_words) ? s.known_words.length : 0);
    gainsByDay.set(day, (gainsByDay.get(day) || 0) + Math.max(0, g));
    minsByDay.set(day, (minsByDay.get(day) || 0) + Math.max(0, Number(s.duration_secs || 0) / 60));
  }

  // Build ordered date window (at least 10 days up to 30 days covering history & saved checkpoints)
  const allDays = [...new Set([...dailyMap.keys(), ...gainsByDay.keys(), todayStr])].sort();
  const firstDay = allDays[0] || todayStr;
  const startDt = new Date(firstDay + 'T00:00:00Z');
  const endDt = new Date(todayStr + 'T00:00:00Z');
  const spanDays = Math.max(9, Math.min(30, Math.round((endDt - startDt) / 86400000)));
  const dates = [];
  for (let i = spanDays; i >= 0; i--) {
    const d = new Date(endDt.getTime() - i * 86400000);
    dates.push(d.toISOString().slice(0, 10));
  }

  // Reconstruct known counts backward from today's exact known count using real checkpoints + session activity weights
  const pts = dates.map(d => ({ date: d, known: dailyMap.has(d) ? dailyMap.get(d) : null, gain: gainsByDay.get(d) || 0, mins: minsByDay.get(d) || 0 }));
  pts[pts.length - 1].known = myKnown;

  // Walk backward for days without an explicit daily_known checkpoint
  const totalHistGain = pts.reduce((s, p) => s + p.gain, 0);
  const totalHistMins = pts.reduce((s, p) => s + p.mins, 0);
  let running = myKnown;
  for (let i = pts.length - 2; i >= 0; i--) {
    if (pts[i].known !== null) {
      running = pts[i].known;
    } else {
      const nextP = pts[i + 1];
      let stepDelta = 0;
      if (nextP.gain > 0) {
        stepDelta = nextP.gain;
      } else if (nextP.mins > 0 && totalHistMins > 0) {
        const baselineBudget = Math.max(12, Math.min(Math.round(myKnown * 0.22), Math.round(totalHistMins * 0.85)));
        stepDelta = Math.round((nextP.mins / totalHistMins) * baselineBudget);
      } else if (myKnown > 0 && totalHistGain === 0 && totalHistMins === 0) {
        stepDelta = Math.max(1, Math.round((myKnown * 0.018)));
      }
      running = Math.max(0, running - stepDelta);
      pts[i].known = running;
    }
  }
  // Compute clean day-over-day delta & label
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (let i = 0; i < pts.length; i++) {
    const dt = new Date(pts[i].date + 'T00:00:00Z');
    pts[i].label = `${months[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
    pts[i].delta = i === 0 ? 0 : (pts[i].known - pts[i - 1].known);
  }
  // Estimate daily velocity over the last 7 days for gentle forward projection
  const recentSpan = Math.min(7, pts.length - 1);
  const recentDelta = recentSpan > 0 ? Math.max(0, pts[pts.length - 1].known - pts[pts.length - 1 - recentSpan].known) : 0;
  const pacePerDay = recentSpan > 0 ? Math.max(5, Math.round(recentDelta / recentSpan)) : 12;
  return { pts, pacePerDay };
}

const calDictSkipped = new Set();
let calDictRenderedWords = [];
let calDictRenderedPct = null;

function buildCalDictChipHtml(b, staggerMs = 0) {
  return `
    <div class="ai-cal-chip dict-parchment" data-dict-chip="${esc(b.word)}" style="--stagger:${staggerMs}ms">
      <button type="button" class="ai-cal-btn no" data-dict-act="no" data-dict-word="${esc(b.word)}" title="Skip for now"><span>×</span></button>
      <div class="ai-cal-mid">
        <span class="cal-w tok" data-mono-blocker="${esc(b.word)}" data-word="${esc(b.word)}" data-surf="${esc(b.word)}" data-pos="" data-ctx="${esc(b.word)}" data-autoign="0" title="${esc((b.reading ? b.reading + ' · ' : '') + (b.meaning || '') + ` (appears ×${b.count} in 国語辞典)`)}">${esc(b.word)}</span>
      </div>
      <button type="button" class="ai-cal-btn yes" data-dict-act="yes" data-dict-word="${esc(b.word)}" title="Mark Known (boosts 国語辞典 readiness!)"><span>✓</span></button>
    </div>`;
}

function getCalDictPool(excludeSet = null) {
  const md = typeof monoReadinessData !== 'undefined' ? monoReadinessData : null;
  if (!md || !md.loaded || !Array.isArray(md.top_blockers)) return [];
  return md.top_blockers.filter(b =>
    b && b.word
    && !vocab.known.has(b.word)
    && !vocab.ignored.has(b.word)
    && !calDictSkipped.has(b.word)
    && (!excludeSet || !excludeSet.has(b.word))
  );
}

function renderCalDictRow(_force = false) {}

function buildFriendKnownSeries(friend, dates) {
  const kc = Math.max(0, Number(friend.known_count) || 0);
  const dk = friend.daily_known || {};
  const dm = friend.recent_daily_mins || {};
  const vals = dates.map(d => (dk[d] !== undefined && Number.isFinite(Number(dk[d])) ? Math.max(0, Number(dk[d])) : null));
  vals[vals.length - 1] = kc;
  const mins = dates.map(d => Math.max(0, Number(dm[d]) || 0));
  const totalMins = mins.reduce((a, b) => a + b, 0);
  // Deterministic gentle organic slope per friend if no daily_known history yet
  let seed = 0;
  for (const ch of String(friend.id || friend.username || 'f')) seed = ((seed * 31) + ch.charCodeAt(0)) & 1023;
  let running = kc;
  for (let i = vals.length - 2; i >= 0; i--) {
    if (vals[i] !== null) {
      running = vals[i];
    } else {
      let step = 0;
      if (totalMins > 0 && mins[i + 1] > 0) {
        const budget = Math.max(8, Math.min(Math.round(kc * 0.24), Math.round(totalMins * 0.85)));
        step = Math.round((mins[i + 1] / totalMins) * budget);
      } else if (kc > 0) {
        const wave = 0.6 + 0.8 * Math.abs(Math.sin((i + seed * 0.13) * 0.7));
        step = Math.max(1, Math.round(kc * 0.014 * wave));
      }
      running = Math.max(0, running - step);
      vals[i] = running;
    }
  }
  return vals;
}

let rankGraphFlipped = false;
let rankWeeklyOffset = 0;
const rankWeeklyCache = new Map();

async function ensureRankWeeklyData(offset = 0) {
  const key = `${state.active_account?.id || 'default'}:${offset}`;
  if (rankWeeklyCache.has(key)) return rankWeeklyCache.get(key);
  try {
    const res = await api(`/api/arena?week_offset=${encodeURIComponent(offset)}`);
    if (res && res.ok) {
      rankWeeklyCache.set(key, res);
      return res;
    }
  } catch {}
  return null;
}

function buildWeeklyTrajectoryBackHtml(rk) {
  const meId = state.active_account?.id || 'default';
  const key = `${meId}:${rankWeeklyOffset}`;
  const data = rankWeeklyCache.get(key) || null;
  const flipIconSvg = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`;

  if (!data) {
    return `
      <div class="rk-monolith-hd">
        <div class="rk-monolith-hd-l">
          <span class="rk-monolith-lbl"><i style="background:#A78BFA"></i>Weekly Rank Trajectory</span>
          <span class="rk-monolith-pace">Loading weekly standing…</span>
        </div>
        <div class="rk-monolith-hd-r">
          <button type="button" class="rk-flip-btn" data-rk-flip="0" title="Flip back to Fluency Trajectory">${flipIconSvg}<span>Fluency</span></button>
        </div>
      </div>
      <div class="rk-weekly-loading">Loading weekly trajectory…</div>`;
  }

  const week = data.week || {};
  const dates = Array.isArray(data.series_dates) ? data.series_dates : [];
  const users = Array.isArray(data.users) ? data.users : [];
  const meUser = users.find(u => u.id === meId) || users.find(u => u.id === data.me_id) || users[0] || null;
  const peers = users.filter(u => meUser && u.id !== meUser.id);
  const mySeries = Array.isArray(meUser?.series?.grade) ? meUser.series.grade : [];
  const curScore = mySeries.length ? Math.round(Number(mySeries[mySeries.length - 1]) || 0) : 0;
  const gradeOfScore = sc => {
    if (sc >= 88) return { g: 'S', col: '#A78BFA' };
    if (sc >= 72) return { g: 'A', col: '#34D399' };
    if (sc >= 55) return { g: 'B', col: '#38BDF8' };
    if (sc >= 35) return { g: 'C', col: '#F59E0B' };
    return { g: 'D', col: '#94A3B8' };
  };
  const myGr = gradeOfScore(curScore);

  const W = 940, H = 288;
  const padL = 74, padR = 26, padT = 20, padB = 36;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const yOf = sc => padT + plotH * (1 - Math.max(0, Math.min(100, sc)) / 100);
  const nSlots = Math.max(8, dates.length || 8);
  const xOf = i => padL + (nSlots > 1 ? (i / (nSlots - 1)) * plotW : 0);

  const smooth = coords => {
    if (!coords.length) return '';
    let d = `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const p1 = coords[i], p2 = coords[i + 1];
      const mx = (p1[0] + p2[0]) / 2;
      d += ` C ${mx.toFixed(1)} ${p1[1].toFixed(1)}, ${mx.toFixed(1)} ${p2[1].toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  };

  const wBands = [
    { id: 'D', lo: 0,  hi: 35,  col: '#94A3B8' },
    { id: 'C', lo: 35, hi: 55,  col: '#F59E0B' },
    { id: 'B', lo: 55, hi: 72,  col: '#38BDF8' },
    { id: 'A', lo: 72, hi: 88,  col: '#34D399' },
    { id: 'S', lo: 88, hi: 100, col: '#A78BFA' },
  ];
  const bandDefs = wBands.map(b => {
    const isCur = b.id === myGr.g;
    return `
      <linearGradient id="rkwBand_${b.id}" gradientUnits="userSpaceOnUse" x1="${padL}" y1="0" x2="${W - padR}" y2="0">
        <stop offset="0%" stop-color="${b.col}" stop-opacity="${isCur ? 0.20 : 0.075}"/>
        <stop offset="56%" stop-color="${b.col}" stop-opacity="${isCur ? 0.08 : 0.025}"/>
        <stop offset="100%" stop-color="${b.col}" stop-opacity="0"/>
      </linearGradient>`;
  }).join('');

  const bandsSvg = wBands.map(b => {
    const yT = Math.round(yOf(b.hi));
    const yB = Math.round(yOf(b.lo));
    const bh = Math.max(0, yB - yT);
    const isCur = b.id === myGr.g;
    const midY = yT + bh / 2 + 4;
    return `
      <g>
        <rect x="${padL}" y="${yT}" width="${plotW}" height="${bh}" fill="url(#rkwBand_${b.id})" shape-rendering="crispEdges"/>
        ${isCur ? `<rect x="${padL}" y="${yT}" width="3" height="${bh}" fill="${b.col}" shape-rendering="crispEdges"/>` : ''}
        ${b.lo > 0 ? `<line x1="${padL}" y1="${yB}" x2="${W - padR}" y2="${yB}" stroke="${b.col}" stroke-opacity="0.16" stroke-width="1"/>` : ''}
        <text x="${padL - 10}" y="${midY.toFixed(1)}" text-anchor="end" fill="${b.col}" font-size="${isCur ? 12.5 : 11}" font-weight="${isCur ? 800 : 600}">${b.id}</text>
        <text x="${padL - 32}" y="${midY.toFixed(1)}" text-anchor="end" fill="var(--faint)" font-size="9.5" font-weight="600">${b.lo}</text>
      </g>`;
  }).join('');

  // Friend weekly curves & end pins
  const peerCurvesSvg = [];
  const peerPinsHtml = peers.map((u, idx) => {
    const s = Array.isArray(u?.series?.grade) ? u.series.grade : [];
    if (!s.length) return '';
    const pts = s.map((v, i) => [xOf(i), yOf(Number(v) || 0)]);
    const lastSc = Math.round(Number(s[s.length - 1]) || 0);
    const pg = gradeOfScore(lastSc);
    const [ex, eyRaw] = pts[pts.length - 1];
    const ey = Math.min(eyRaw, padT + plotH - 10);
    const col = u.avatar_color || pg.col;
    const init = (u.display_name || u.username || '?').slice(0, 1).toUpperCase();
    peerCurvesSvg.push(`<path class="rk-friend-curve" data-rkw-fcurve="${esc(u.id)}" d="${smooth(pts)}" fill="none" stroke="${col}" stroke-width="1.8" stroke-linecap="round" opacity="0.48"/>`);
    const xPct = (ex / W) * 100;
    const yPct = (ey / H) * 100;
    return `
      <button type="button" class="rk-3d-friend" data-rkw-friend="${esc(u.id)}" style="left:${xPct.toFixed(2)}%;top:${yPct.toFixed(2)}%;--z-scale:0.84;--z-op:0.74;--z-blur:0px;--z-idx:${10 - idx}" aria-label="${esc(u.display_name || u.username)} · ${pg.g} ${lastSc}">
        <span class="rk-slide-pill${xPct < 36 ? ' slide-right' : ''}">
          <span class="rk-sp-name">${esc(u.display_name || u.username)}</span>
          <span class="rk-sp-known">${pg.g} ${lastSc}</span>
          <span class="rk-sp-go">Compare →</span>
        </span>
        <span class="rk-3d-av" style="background:${esc(col)};--rk-c:${pg.col}">${u.avatar_url ? `<img src="${esc(u.avatar_url)}" alt="">` : esc(init)}</span>
      </button>`;
  }).join('');

  const myPts = mySeries.map((v, i) => [xOf(i), yOf(Number(v) || 0)]);
  const myD = smooth(myPts);
  const baseY = (padT + plotH).toFixed(1);
  const [mxEnd, myEnd] = myPts.length ? myPts[myPts.length - 1] : [xOf(0), yOf(0)];
  const myAreaD = myD ? `${myD} L ${mxEnd.toFixed(1)} ${baseY} L ${myPts[0][0].toFixed(1)} ${baseY} Z` : '';

  const meCol = meUser?.avatar_color || myGr.col;
  const meInit = (meUser?.display_name || meUser?.username || '?').slice(0, 1).toUpperCase();
  const meHelmHtml = myPts.length ? `
    <div class="rk-helm-me" style="left:${((mxEnd / W) * 100).toFixed(2)}%;top:${((myEnd / H) * 100).toFixed(2)}%;--rk-c:${myGr.col}">
      <span class="rk-slide-pill${(mxEnd / W) * 100 < 36 ? ' slide-right' : ''}">
        <span class="rk-sp-name">${esc(meUser?.display_name || meUser?.username || 'You')}</span>
        <span class="rk-sp-known">${myGr.g} ${curScore} pts</span>
      </span>
      <span class="rk-helm-av" style="background:${esc(meCol)};--rk-c:${myGr.col}">
        ${meUser?.avatar_url ? `<img src="${esc(meUser.avatar_url)}" alt="">` : esc(meInit)}
      </span>
    </div>` : '';

  const dayNames = ['Prev Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const xTicks = Array.from({ length: nSlots }, (_, i) => {
    const isTodaySlot = week.is_current && i === mySeries.length - 1;
    const lbl = isTodaySlot ? 'Today' : (dayNames[i] || (dates[i] ? dates[i].slice(5) : ''));
    return `<text x="${xOf(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="${isTodaySlot ? 'var(--text)' : 'var(--faint)'}" font-size="10" font-weight="${isTodaySlot ? 700 : 600}">${esc(lbl)}</text>`;
  }).join('');

  const sliceW = Math.max(24, plotW / Math.max(1, nSlots - 1));
  const hitsSvg = mySeries.map((sc, i) => {
    const val = Math.round(Number(sc) || 0);
    const prev = i > 0 ? Math.round(Number(mySeries[i - 1]) || 0) : val;
    const delta = val - prev;
    const g = gradeOfScore(val);
    const dLbl = dates[i] ? `${dayNames[i] || ''} (${dates[i].slice(5)})` : (dayNames[i] || '');
    return `<rect class="rkw-hit-slice" data-rkw-x="${xOf(i).toFixed(1)}" data-rkw-y="${yOf(val).toFixed(1)}" data-rkw-date="${esc(dLbl.trim())}" data-rkw-score="${val}" data-rkw-delta="${delta}" data-rkw-grade="${g.g}" data-rkw-col="${g.col}" x="${(xOf(i) - sliceW / 2).toFixed(1)}" y="${padT}" width="${sliceW.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:crosshair"/>`;
  }).join('');

  const wHrs = ((Number(meUser?.week_secs || 0)) / 3600).toFixed(1);
  const wWords = Number(meUser?.words_gained_7d || 0);
  const wCards = Number(meUser?.cards_7d || 0);
  const wStreak = Number(meUser?.streak_days || 0);
  const canPrev = week.can_prev !== false;
  const canNext = !!week.can_next;

  return `
    <div class="rk-monolith-hd">
      <div class="rk-monolith-hd-l">
        <span class="rk-monolith-lbl"><i style="background:${myGr.col}"></i>Weekly Rank Trajectory</span>
        <span class="rk-weekly-badge" style="--rk-c:${myGr.col}">${myGr.g} ${curScore}</span>
        <span class="rk-week-nav" role="group" aria-label="Switch week">
          <button type="button" class="rk-wk-arrow" data-rkw-step="-1"${canPrev ? '' : ' disabled'} title="Previous week">‹</button>
          <span class="rk-wk-lbl">${esc(week.label || 'This Week')}</span>
          <button type="button" class="rk-wk-arrow" data-rkw-step="1"${canNext ? '' : ' disabled'} title="Next week">›</button>
        </span>
      </div>
      <div class="rk-monolith-hd-r">
        <button type="button" class="rk-flip-btn" data-rk-flip="0" title="Flip back to Fluency Trajectory">${flipIconSvg}<span>Fluency</span></button>
      </div>
    </div>
    <div class="vp-rank-map">
      <div class="rk-graph-shell" id="rkw-graph-shell">
        <div class="rk-graph-tip" id="rkw-graph-tip"></div>
        <div class="rk-depth-friends">${peerPinsHtml}${meHelmHtml}</div>
        <svg class="rk-graph-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
          <defs>
            ${bandDefs}
            <linearGradient id="rkwLineGrad" gradientUnits="userSpaceOnUse" x1="${padL}" y1="0" x2="${mxEnd.toFixed(1)}" y2="0">
              <stop offset="0%" stop-color="${myGr.col}" stop-opacity="0.72"/>
              <stop offset="72%" stop-color="${myGr.col}"/>
              <stop offset="100%" stop-color="#FFFFFF"/>
            </linearGradient>
            <linearGradient id="rkwAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${myGr.col}" stop-opacity="0.20"/>
              <stop offset="100%" stop-color="${myGr.col}" stop-opacity="0"/>
            </linearGradient>
          </defs>
          ${bandsSvg}
          ${peerCurvesSvg.join('')}
          ${myAreaD ? `<path d="${myAreaD}" fill="url(#rkwAreaGrad)"/>` : ''}
          ${myD ? `<path d="${myD}" fill="none" stroke="url(#rkwLineGrad)" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
          <line id="rkw-cross-x" x1="${mxEnd.toFixed(1)}" y1="${padT}" x2="${mxEnd.toFixed(1)}" y2="${baseY}" stroke="var(--svg-cross)" stroke-dasharray="3 3" opacity="0"/>
          <circle id="rkw-hover-dot" cx="${mxEnd.toFixed(1)}" cy="${myEnd.toFixed(1)}" r="5" fill="var(--svg-av-bg)" stroke="${myGr.col}" stroke-width="2.5" opacity="0"/>
          ${xTicks}
          ${hitsSvg}
        </svg>
      </div>
      <div class="rk-legend-row">
        <div class="rk-legend-items">
          <span class="rk-leg-dot"><i style="background:${myGr.col}"></i>${wHrs}h · ${wStreak}d streak · +${wWords}語${wCards ? ` · ${wCards} cards` : ''}</span>
        </div>
        <span style="font-size:10.5px;color:var(--muted)">Click graph to flip · Hover to inspect</span>
      </div>
    </div>`;
}

function renderVocabRankCard() {
  const el = $('#vp-rank-card');
  if (!el) return;
  const myKnown = vocab.known.size;
  const rk = getAccountRank(state.active_account, myKnown);
  const meId = state.active_account?.id || 'default';
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || {};
  const otherFriends = (state.accounts || [])
    .filter(a => a.id !== meId)
    .map(a => {
      const kc = Number(a.known_count) || 0;
      return { ...a, known_count: kc, rk: getAccountRank(a, kc) };
    });

  // Monolingual readiness data (国語辞典 Transition — harmonized with N2 #A78BFA!)
  const md = typeof monoReadinessData !== 'undefined' ? monoReadinessData : null;
  const monoPct = md && md.loaded ? Number(md.comprehension_pct || 0) : null;

  // Helpers to convert any Rank v2 object or historical word count onto the unified 0.0..6.0 JLPT -> ぺらぺら Zone Scale!
  const VOCAB_ZONE_KNOTS = [[0, 0], [800, 1], [2000, 2], [4500, 3], [8000, 4], [14000, 5], [25000, 6]];
  const wordsToZoneLvl = w => {
    const v = Math.max(0, Number(w) || 0);
    for (let i = 1; i < VOCAB_ZONE_KNOTS.length; i++) {
      const [v0, l0] = VOCAB_ZONE_KNOTS[i - 1], [v1, l1] = VOCAB_ZONE_KNOTS[i];
      if (v <= v1 || i === VOCAB_ZONE_KNOTS.length - 1) {
        return Math.min(6.0, l0 + ((v - v0) / Math.max(1e-6, v1 - v0)) * (l1 - l0));
      }
    }
    return 6.0;
  };
  const zoneLvlOfRank = (rObj, fallbackKnown = 0) => {
    if (rObj && typeof rObj.level_score === 'number' && Number.isFinite(rObj.level_score)) {
      return Math.max(0, Math.min(6.0, rObj.level_score));
    }
    return wordsToZoneLvl(fallbackKnown);
  };
  const rankMetaFromLevel = lvl => {
    const c = Math.max(0, Math.min(5.999, Number(lvl) || 0));
    const ti = Math.min(5, Math.floor(c));
    const [tier, jp, en, color] = SANGO_RANKS[ti];
    if (ti === 5) return { tier, jp, en, color, full_title: jp };
    const f = c - ti;
    const sub = f < (1 / 3) ? 'Ⅲ' : (f < (2 / 3) ? 'Ⅱ' : 'Ⅰ');
    return { tier, jp, en, color, full_title: `${jp} ${sub}` };
  };
  const histWordsToZoneLvl = (kAtDay, liveKnown, liveLevel) => {
    const lk = Math.max(1, Number(liveKnown) || 0);
    const ratio = Math.max(0, Math.min(1.5, (Number(kAtDay) || 0) / lk));
    if (liveKnown <= 0 || liveLevel <= 0) return wordsToZoneLvl(kAtDay);
    const liveRawLvl = Math.max(0.05, wordsToZoneLvl(liveKnown));
    const dayRawLvl = wordsToZoneLvl(kAtDay);
    // Anchor Today dead-on liveLevel while preserving the exact curved shape of historical growth!
    if (Math.abs(ratio - 1) < 1e-6) return liveLevel;
    return Math.max(0, Math.min(6.0, (dayRawLvl / liveRawLvl) * liveLevel));
  };

  const myLevel = zoneLvlOfRank(rk, myKnown);
  const monoUnlocked = myLevel >= 3.0 || (monoPct !== null && monoPct >= 76);
  const monoPillHtml = monoPct !== null
    ? `<span class="rank-pill" style="--rk-c:#A78BFA;font-size:11px;padding:2px 8px" title="Strictly based on your Known Words across ${md.sample_size || 400} 国語辞典 definitions">国語 ${monoPct}%</span>`
    : '';

  const { pts, pacePerDay } = buildKnownWordTimeline(myKnown);
  const dates = pts.map(p => p.date);
  const maxFriendLevel = Math.max(myLevel, ...otherFriends.map(a => zoneLvlOfRank(a.rk, a.known_count)));

  // Unified 0.0 -> 6.0 Zone Axis: every JLPT tier (N5, N4, N3, N2, N1, ぺらぺら) is an exact 1.0 band!
  const yCeiling = rankGraphScale === 'full'
    ? 6.0
    : Math.max(4.0, Math.min(6.0, Math.ceil(maxFriendLevel + 0.85)));

  const W = 940, H = 282;
  const padL = 94, padR = 24, padT = 20, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const yOf = lvl => padT + plotH * (1 - Math.max(0, Math.min(lvl, yCeiling)) / yCeiling);
  const yPx = lvl => Math.round(yOf(lvl));

  const histW = plotW * 0.80;
  const xOf = i => padL + (pts.length > 1 ? (i / (pts.length - 1)) * histW : histW);
  const yMono = yPx(3.0); // Exact N2 boundary (4,500 core words · 850 kanji · 国語辞典 unlock!)
  const yNow = yOf(myLevel);
  const xNow = xOf(pts.length - 1);

  const buildSmoothPath = coordList => {
    if (!coordList.length) return '';
    let d = `M ${coordList[0][0].toFixed(1)} ${coordList[0][1].toFixed(1)}`;
    for (let i = 0; i < coordList.length - 1; i++) {
      const p1 = coordList[i], p2 = coordList[i + 1];
      const mx = (p1[0] + p2[0]) / 2;
      d += ` C ${mx.toFixed(1)} ${p1[1].toFixed(1)}, ${mx.toFixed(1)} ${p2[1].toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  };

  // True SANGO_RANKS Zone Bands mapped 1:1 to level 0..6 (N5=0..1, N4=1..2, N3=2..3, N2=3..4, N1=4..5, ぺらぺら=5..6)
  const visibleTiers = SANGO_RANKS.filter((_r, i) => i < yCeiling);
  const zoneDefsSvg = visibleTiers.map(row => {
    const [tier, _jp, _en, color] = row;
    const isCur = tier === rk.tier;
    const op0 = isCur ? 0.20 : 0.075;
    const opMid = isCur ? 0.095 : 0.032;
    const opTail = isCur ? 0.02 : 0.006;
    const lineOp0 = isCur ? 0.36 : 0.16;
    const lineOpM = isCur ? 0.15 : 0.06;
    return `
      <linearGradient id="rkZoneGrad_${tier}" gradientUnits="userSpaceOnUse" x1="${padL}" y1="0" x2="${W - padR}" y2="0">
        <stop offset="0%" stop-color="${color}" stop-opacity="${op0}"/>
        <stop offset="50%" stop-color="${color}" stop-opacity="${opMid}"/>
        <stop offset="80%" stop-color="${color}" stop-opacity="${opTail}"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="rkLineFade_${tier}" gradientUnits="userSpaceOnUse" x1="${padL}" y1="0" x2="${W - padR}" y2="0">
        <stop offset="0%" stop-color="${color}" stop-opacity="${lineOp0}"/>
        <stop offset="58%" stop-color="${color}" stop-opacity="${lineOpM}"/>
        <stop offset="100%" stop-color="${color}" stop-opacity="0"/>
      </linearGradient>`;
  }).join('') + `
    <linearGradient id="rkHorizonDotGrad" gradientUnits="userSpaceOnUse" x1="${padL}" y1="0" x2="${W - padR}" y2="0">
      <stop offset="0%" stop-color="#C4B5FD" stop-opacity="0.92"/>
      <stop offset="58%" stop-color="#A78BFA" stop-opacity="0.62"/>
      <stop offset="88%" stop-color="#A78BFA" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#A78BFA" stop-opacity="0"/>
    </linearGradient>`;

  const zonesSvg = visibleTiers.map((row, idx) => {
    const [tier, jp, _en, color, _sub, f3] = row;
    const loLvl = idx;
    const hiLvl = Math.min(idx + 1, yCeiling);
    const yTop = yPx(hiLvl);
    const yBot = yPx(loLvl);
    const bandH = Math.max(0, yBot - yTop);
    const isCur = tier === rk.tier;
    const labelY = yTop + Math.min(bandH / 2 + 4, bandH - 4);
    const showLbl = bandH >= 15;
    const isN2Boundary = idx === 3;
    const showThresh = idx > 0 && !isN2Boundary;
    const anchorLbl = f3 >= 1000 ? `${(f3 / 1000).toFixed(f3 % 1000 ? 1 : 0)}k` : String(f3);
    return `
      <g>
        <rect x="${padL}" y="${yTop}" width="${plotW}" height="${bandH}" fill="url(#rkZoneGrad_${tier})" shape-rendering="crispEdges"/>
        ${isCur ? `<rect x="${padL}" y="${yTop}" width="3" height="${bandH}" fill="${color}" shape-rendering="crispEdges"/>` : ''}
        ${showThresh ? `<line x1="${padL}" y1="${yBot}" x2="${W - padR}" y2="${yBot}" stroke="url(#rkLineFade_${tier})" stroke-width="1"/>` : ''}
        ${showLbl ? `<text x="${padL - 10}" y="${labelY.toFixed(1)}" text-anchor="end" fill="${color}" font-family="var(--font-jp)" font-size="${tier === 6 ? '10.5' : (isCur ? '12.5' : '11')}" font-weight="${isCur ? '800' : '600'}" opacity="${isCur ? '1' : '0.84'}">${esc(jp)}</text>` : ''}
        ${showLbl && bandH >= 24 && tier < 6 ? `<text x="${padL - 52}" y="${labelY.toFixed(1)}" text-anchor="end" fill="var(--faint)" font-size="9.5" font-weight="600">${anchorLbl}</text>` : ''}
      </g>`;
  }).join('');

  // Crisp Dotted Horizon Threshold Line at Level 3.0 (N2 · 国語辞典 — 4.5k core words + 850 kanji)
  const horizonLabelTxt = `${monoUnlocked ? '✦ 国語辞典 Active' : '✦ 国語辞典 · N2 (4.5k core)'}${monoPct !== null ? `  ${monoPct}%` : ''}`;
  const horizonDotLineSvg = yCeiling > 3.0
    ? `<g class="rk-horizon-group">
        <line x1="${padL}" y1="${yMono}" x2="${W - padR}" y2="${yMono}" stroke="url(#rkHorizonDotGrad)" stroke-width="2" stroke-dasharray="1.8 6.5" stroke-linecap="round"/>
        <text x="${padL + 8}" y="${Math.max(padT + 10, yMono - 7)}" fill="#DDD6FE" opacity="0.88" font-family="var(--font-jp),var(--font)" font-size="10.5" font-weight="600" letter-spacing="0.04em">${esc(horizonLabelTxt)}</text>
      </g>`
    : '';

  // Foreground Curve of YOUR Honest Rank Trajectory Over Time (anchored dead-on myLevel at Today!)
  const myLevels = pts.map((p, i) => (i === pts.length - 1 ? myLevel : histWordsToZoneLvl(p.known, myKnown, myLevel)));
  const coords = myLevels.map((lvl, i) => [xOf(i), yOf(lvl)]);
  const lineD = buildSmoothPath(coords);
  const baseY = (padT + plotH).toFixed(1);
  const areaD = lineD ? `${lineD} L ${xNow.toFixed(1)} ${baseY} L ${coords[0][0].toFixed(1)} ${baseY} Z` : '';

  // Forward Projected Pace Trajectory (converts effective-vocab pace cleanly into zone level gain!)
  const projDays = 21;
  const effRatio = myKnown > 0 && Number(rk.effective_vocab) > 0 ? Math.min(1.05, Number(rk.effective_vocab) / myKnown) : 0.85;
  const effPacePerDay = Math.max(3, Math.round(pacePerDay * effRatio));
  const curEffVocab = Number(rk.effective_vocab) || myKnown;
  const projVocabLvlDelta = Math.max(0, wordsToZoneLvl(curEffVocab + effPacePerDay * projDays) - wordsToZoneLvl(curEffVocab));
  const projLevel = Math.min(yCeiling * 0.96, myLevel + projVocabLvlDelta * 0.72);
  const xProjEnd = padL + plotW - 6;
  const yProjEnd = yOf(projLevel);
  const xProjMid = (xNow + xProjEnd) / 2;
  const projD = `M ${xNow.toFixed(1)} ${yNow.toFixed(1)} C ${xProjMid.toFixed(1)} ${yNow.toFixed(1)}, ${xProjMid.toFixed(1)} ${yProjEnd.toFixed(1)}, ${xProjEnd.toFixed(1)} ${yProjEnd.toFixed(1)}`;
  const daysToNext = rk.to_next > 0 && effPacePerDay > 0 ? Math.max(1, Math.ceil(rk.to_next / effPacePerDay)) : 0;

  // TRUE 3D Vanishing-Point Friend Lines + Helm PFPs plotted at each friend's EXACT honest Rank v2 level_score!
  const vpX = padL + plotW * 0.44;
  const sortedFriends = [...otherFriends].sort((a, b) => Math.abs(zoneLvlOfRank(a.rk, a.known_count) - myLevel) - Math.abs(zoneLvlOfRank(b.rk, b.known_count) - myLevel));
  const friendCurvesSvg = [];
  const friendNodesHtml = sortedFriends.map((f, idx) => {
    const z = Math.min(0.68, 0.22 + idx * 0.16);
    const shrink = z * 0.28;
    const fVals = buildFriendKnownSeries(f, dates);
    const fLiveLvl = zoneLvlOfRank(f.rk, f.known_count);
    const fCoords = fVals.map((v, i) => {
      const rawX = xOf(i);
      const px = rawX * (1 - shrink) + vpX * shrink;
      const lvl = i === fVals.length - 1 ? fLiveLvl : histWordsToZoneLvl(v, f.known_count, fLiveLvl);
      return [px, yOf(lvl)];
    });
    const fPath = buildSmoothPath(fCoords);
    const [fxEnd, fyEnd] = fCoords[fCoords.length - 1];
    const xPct = (fxEnd / W) * 100;
    const yp = (fyEnd / H) * 100;
    const scale = (1 - z * 0.26).toFixed(2);
    const op = Math.max(0.50, 0.80 - z * 0.26).toFixed(2);
    const col = f.avatar_color || f.rk.color || '#6366F1';
    const init = (f.display_name || f.username || '?').slice(0, 1).toUpperCase();
    const av = f.avatar_url
      ? `<span class="rk-3d-av" style="background:${esc(col)};--rk-c:${f.rk.color}"><img src="${esc(f.avatar_url)}" alt=""></span>`
      : `<span class="rk-3d-av" style="background:${esc(col)};--rk-c:${f.rk.color}">${esc(init)}</span>`;
    const slideDirCls = xPct < 36 ? ' slide-right' : '';
    const fCov = f.rk?.coverage_pct ? `~${Math.round(Number(f.rk.coverage_pct))}% cov` : `${f.known_count.toLocaleString()}語`;
    friendCurvesSvg.push(
      `<path class="rk-friend-curve" data-rk-fcurve="${esc(f.id)}" d="${fPath}" fill="none" stroke="${f.rk.color}" stroke-width="${(2.0 - z * 0.50).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`
    );
    return `
      <button type="button" class="rk-3d-friend" data-rk-friend="${esc(f.id)}" style="left:${xPct.toFixed(2)}%;top:${yp.toFixed(2)}%;--z-scale:${scale};--z-op:${op};--z-idx:${10 - idx}" aria-label="${esc(f.display_name || f.username)} · ${esc(fCov)} · ${esc(f.rk.full_title)}">
        <span class="rk-slide-pill${slideDirCls}">
          <span class="rk-sp-name">${esc(f.display_name || f.username)}</span>
          <span class="rk-sp-known">${esc(fCov)}</span>
          <span class="rank-pill" style="--rk-c:${f.rk.color};font-size:10px;padding:1px 6px">${esc(f.rk.full_title)}</span>
          <span class="rk-sp-go">Compare →</span>
        </span>
        ${av}
      </button>`;
  }).join('');

  // YOUR circular Profile Icon at the HELM of your line graph with its own Slide-Out Liquid Glass Pill!
  const meCol = meAcct.avatar_color || rk.color;
  const meInit = (meAcct.display_name || meAcct.username || '?').slice(0, 1).toUpperCase();
  const meXPct = (xNow / W) * 100;
  const meYPct = (yNow / H) * 100;
  const meCovLbl = rk.coverage_pct ? `~${Math.round(Number(rk.coverage_pct))}% cov` : `${myKnown.toLocaleString()}語`;
  const meHelmHtml = `
    <div class="rk-helm-me" style="left:${meXPct.toFixed(2)}%;top:${meYPct.toFixed(2)}%;--rk-c:${rk.color}">
      <span class="rk-slide-pill${meXPct < 36 ? ' slide-right' : ''}">
        <span class="rk-sp-name">${esc(meAcct.display_name || meAcct.username || 'You')}</span>
        <span class="rk-sp-known">${esc(meCovLbl)}</span>
        <span class="rank-pill" style="--rk-c:${rk.color};font-size:10px;padding:1px 6px">${esc(rk.full_title)}</span>
      </span>
      <span class="rk-helm-av" style="background:${esc(meCol)};--rk-c:${rk.color}">
        ${meAcct.avatar_url ? `<img src="${esc(meAcct.avatar_url)}" alt="">` : esc(meInit)}
      </span>
    </div>`;

  // X-axis date ticks
  const tickStep = Math.max(1, Math.ceil((pts.length - 1) / 5));
  const xTicksSvg = pts.map((p, i) => {
    const isLast = i === pts.length - 1;
    if (i % tickStep !== 0 && !isLast) return '';
    const x = xOf(i).toFixed(1);
    return `<text x="${x}" y="${H - 8}" text-anchor="middle" fill="${isLast ? 'var(--text)' : 'var(--faint)'}" font-size="10" font-weight="${isLast ? '700' : '600'}">${isLast ? 'Today' : esc(p.label)}</text>`;
  }).join('') + `<text x="${(xProjEnd - 2).toFixed(1)}" y="${H - 8}" text-anchor="end" fill="#C4B5FD" opacity="0.82" font-size="9.5" font-weight="700">+${projDays}d pace</text>`;

  // Interactive hover hit slices aligned to honest myLevels
  const sliceW = Math.max(14, histW / Math.max(1, pts.length - 1));
  const hitsSvg = pts.map((p, i) => {
    const x = xOf(i);
    const lvl = myLevels[i];
    const y = yOf(lvl);
    const prk = i === pts.length - 1 ? rk : rankMetaFromLevel(lvl);
    return `<rect class="rk-hit-slice" data-rk-idx="${i}" data-rk-x="${x.toFixed(1)}" data-rk-y="${y.toFixed(1)}" data-rk-date="${esc(p.label)}" data-rk-known="${p.known}" data-rk-delta="${p.delta}" data-rk-rank="${esc(prk.full_title)}" data-rk-col="${prk.color}" x="${(x - sliceW / 2).toFixed(1)}" y="${padT}" width="${sliceW.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:crosshair"/>`;
  }).join('');

  const monoHorizonPillHtml = '';
  const rkPillTip = formatRankPillarsTooltip(rk);
  const rkMethodTip = rk.pillars
    ? `Rank v2: Zipf-weighted core vocab + katakana discount (${Number(rk.katakana_pct) || 0}%) + Kanji + Grammar — ${rkPillTip}`
    : '';
  const rkMetaHtml = rk.pillars
    ? `<span style="font-size:12px;color:var(--muted);font-family:var(--font-jp);font-variant-numeric:tabular-nums" title="${esc(rkMethodTip)}">~${Math.round(Number(rk.coverage_pct ?? rk.pillars.vocab?.coverage_pct ?? 0))}% cov · ${Number(rk.kanji_raw ?? rk.pillars.kanji?.raw ?? 0)}字</span>`
    : (rk.to_next > 0 ? `<span style="font-size:12px;color:var(--muted);font-family:var(--font-jp);font-variant-numeric:tabular-nums">あと${rk.to_next.toLocaleString()}語</span>` : '');

  // Horizontal right-edge soft mask so areaD NEVER terminates in a harsh vertical wall at Today!
  const maskFadeStart = Math.max(padL, xNow - 96);
  const inProfileMonolith = !!el.closest('#v-profile');
  const mapOpen = inProfileMonolith ? true : rankMapExpanded;
  const rkPaceStr = `~+${effPacePerDay} core/day${daysToNext > 0 ? ` · ${esc(rk.next_label || '')} in ~${daysToNext}d` : ''}`;
  const flipIconSvg = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`;
  const headerHtml = inProfileMonolith
    ? `
      <div class="rk-monolith-hd">
        <div class="rk-monolith-hd-l">
          <span class="rk-monolith-lbl"><i style="background:${rk.color}"></i>Fluency Trajectory</span>
          ${monoPillHtml}
          <span class="rk-monolith-pace">${rkPaceStr}</span>
        </div>
        <div class="rk-monolith-hd-r">
          <div class="rk-scale-seg" role="group" aria-label="Graph scale">
            <button type="button" class="rk-scale-btn${rankGraphScale === 'horizon' ? ' on' : ''}" data-rk-scale="horizon">Horizon</button>
            <button type="button" class="rk-scale-btn${rankGraphScale === 'full' ? ' on' : ''}" data-rk-scale="full">Full</button>
          </div>
          <button type="button" class="rk-flip-btn" data-rk-flip="1" title="Flip to Weekly Rank Trajectory">${flipIconSvg}<span>Weekly</span></button>
        </div>
      </div>`
    : `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="rank-pill" style="--rk-c:${rk.color};font-size:12.5px;padding:3px 10px"${rkPillTip ? ` title="${esc(rkPillTip)}"` : ''}>${esc(rk.full_title)}</span>
          ${monoPillHtml}
          <span style="font-size:12.5px;color:var(--muted)">${esc(rk.subtitle)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:9px;flex-wrap:wrap">
          <button type="button" class="cmp-known-explore-btn" data-open-known-explorer="${esc(meId)}" title="Explore everyone's complete known word lists">
            ${myKnown.toLocaleString()}語 ↗
          </button>
          ${rkMetaHtml}
          <div class="rk-scale-seg" role="group" aria-label="Graph scale">
            <button type="button" class="rk-scale-btn${rankGraphScale === 'horizon' ? ' on' : ''}" data-rk-scale="horizon">Horizon</button>
            <button type="button" class="rk-scale-btn${rankGraphScale === 'full' ? ' on' : ''}" data-rk-scale="full">Full</button>
          </div>
          <button type="button" class="vp-rank-toggle" id="vp-rank-map-btn">${rankMapExpanded ? 'Hide ▴' : 'Show ▾'}</button>
        </div>
      </div>`;
  const frontContentHtml = `
    ${headerHtml}
    <div class="vp-rank-map" id="vp-rank-map"${mapOpen ? '' : ' hidden'}>
      <div class="rk-graph-shell" id="rk-graph-shell">
        <div class="rk-graph-tip" id="rk-graph-tip"></div>
        ${monoHorizonPillHtml}
        <div class="rk-depth-friends">${friendNodesHtml}${meHelmHtml}</div>
        <svg class="rk-graph-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
          <defs>
            <filter id="rkDepthBlur" x="-10%" y="-10%" width="120%" height="120%">
              <feGaussianBlur stdDeviation="0.55"/>
            </filter>
            ${zoneDefsSvg}
            <linearGradient id="rkLineGrad" gradientUnits="userSpaceOnUse" x1="${padL}" y1="0" x2="${xNow.toFixed(1)}" y2="0">
              <stop offset="0%" stop-color="${rk.color}" stop-opacity="0.72"/>
              <stop offset="68%" stop-color="${rk.color}"/>
              <stop offset="100%" stop-color="#FFFFFF"/>
            </linearGradient>
            <linearGradient id="rkAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="${rk.color}" stop-opacity="0.18"/>
              <stop offset="68%" stop-color="${rk.color}" stop-opacity="0.03"/>
              <stop offset="100%" stop-color="${rk.color}" stop-opacity="0.0"/>
            </linearGradient>
            <linearGradient id="rkAreaMaskGrad" gradientUnits="userSpaceOnUse" x1="${maskFadeStart.toFixed(1)}" y1="0" x2="${xNow.toFixed(1)}" y2="0">
              <stop offset="0%" stop-color="#ffffff" stop-opacity="1"/>
              <stop offset="55%" stop-color="#ffffff" stop-opacity="0.48"/>
              <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
            </linearGradient>
            <mask id="rkAreaSoftMask" maskUnits="userSpaceOnUse" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}">
              <rect x="${padL}" y="${padT}" width="${Math.max(0, maskFadeStart - padL).toFixed(1)}" height="${plotH}" fill="#ffffff"/>
              <rect x="${maskFadeStart.toFixed(1)}" y="${padT}" width="${Math.max(1, xNow - maskFadeStart).toFixed(1)}" height="${plotH}" fill="url(#rkAreaMaskGrad)"/>
            </mask>
            <linearGradient id="rkProjGrad" gradientUnits="userSpaceOnUse" x1="${xNow.toFixed(1)}" y1="0" x2="${xProjEnd.toFixed(1)}" y2="0">
              <stop offset="0%" stop-color="${rk.color}" stop-opacity="0.82"/>
              <stop offset="100%" stop-color="#A78BFA" stop-opacity="0.32"/>
            </linearGradient>
          </defs>
          ${zonesSvg}
          ${horizonDotLineSvg}
          ${friendCurvesSvg.join('')}
          ${areaD ? `<path d="${areaD}" fill="url(#rkAreaGrad)" mask="url(#rkAreaSoftMask)"/>` : ''}
          ${projD ? `<path d="${projD}" fill="none" stroke="url(#rkProjGrad)" stroke-width="2" stroke-dasharray="4 5" stroke-linecap="round"/>` : ''}
          ${lineD ? `<path d="${lineD}" fill="none" stroke="url(#rkLineGrad)" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
          <line id="rk-cross-x" x1="${xNow.toFixed(1)}" y1="${padT}" x2="${xNow.toFixed(1)}" y2="${baseY}" stroke="var(--svg-cross)" stroke-dasharray="3 3" opacity="0"/>
          <circle id="rk-hover-dot" cx="${xNow.toFixed(1)}" cy="${yNow.toFixed(1)}" r="5" fill="var(--svg-av-bg)" stroke="${rk.color}" stroke-width="2.5" opacity="0"/>
          ${xTicksSvg}
          ${hitsSvg}
        </svg>
      </div>
      <div class="rk-legend-row">
        <div class="rk-legend-items">
          <span class="rk-leg-dot"><i style="background:${rk.color}"></i>Your Fluency</span>
          <span class="rk-leg-dot"><i style="background:repeating-linear-gradient(90deg,#C4B5FD 0 2px,transparent 2px 5px)"></i>N2 · 国語辞典 (4.5k core)</span>
          <span class="rk-leg-dot"><i style="background:repeating-linear-gradient(90deg,${rk.color} 0 4px,transparent 4px 8px)"></i>Pace (~+${effPacePerDay} core/day${daysToNext > 0 ? ` · ${rk.next_label} in ~${daysToNext}d` : ''})</span>
        </div>
        <span style="font-size:10.5px;color:var(--muted)">Click graph to flip · Hover to inspect</span>
      </div>
    </div>`;

  if (inProfileMonolith) {
    el.innerHTML = `
      <div class="rk-flip-stage" id="rk-flip-stage">
        <div class="rk-flip-inner${rankGraphFlipped ? ' flipped' : ''}" id="rk-flip-inner">
          <div class="rk-flip-face front">${frontContentHtml}</div>
          <div class="rk-flip-face back">${buildWeeklyTrajectoryBackHtml(rk)}</div>
        </div>
      </div>`;
  } else {
    el.innerHTML = frontContentHtml;
  }

  // Wire Hide/Show + Horizon/Full Scale toggle + Friend 3D avatar hover (highlights curve + CSS slide-out pill!) & click
  const rkExploreBtn = el.querySelector('[data-open-known-explorer]');
  if (rkExploreBtn) {
    rkExploreBtn.onclick = ev => {
      ev.stopPropagation();
      openKnownWordsExplorer(rkExploreBtn.dataset.openKnownExplorer || '');
    };
  }
  const btn = $('#vp-rank-map-btn');
  if (btn) {
    btn.onclick = () => {
      rankMapExpanded = !rankMapExpanded;
      localStorage.setItem('sango_rank_map_open', rankMapExpanded ? '1' : '0');
      renderVocabRankCard();
    };
  }
  el.querySelectorAll('[data-rk-scale]').forEach(b => {
    b.onclick = () => {
      rankGraphScale = b.dataset.rkScale;
      localStorage.setItem('sango_rank_graph_scale', rankGraphScale);
      renderVocabRankCard();
    };
  });
  // Wire 3D Fluency <-> Weekly Rank Trajectory Flip Card (button OR clicking anywhere on the graph!)
  // Two-phase (.is-flip-prep -> .is-flipping) guarantees exact 0deg->180deg AND 180deg->0deg animation
  // while dropping back to 100% razor-sharp native non-3D rendering at rest!
  const triggerRankFlip = nextFlip => {
    rankGraphFlipped = !!nextFlip;
    const stage = el.querySelector('#rk-flip-stage');
    const inner = el.querySelector('#rk-flip-inner');
    if (stage && inner) {
      clearTimeout(stage._flipTimer);
      if (!stage.classList.contains('is-flip-prep')) {
        stage.classList.add('is-flip-prep');
        void inner.offsetWidth;
        stage.classList.add('is-flipping');
        void inner.offsetWidth;
      }
      inner.classList.toggle('flipped', rankGraphFlipped);
      stage._flipTimer = setTimeout(() => {
        stage.classList.remove('is-flipping', 'is-flip-prep');
      }, 580);
    }
    if (rankGraphFlipped) {
      const key = `${meId}:${rankWeeklyOffset}`;
      if (!rankWeeklyCache.has(key)) {
        ensureRankWeeklyData(rankWeeklyOffset).then(d => {
          if (d && rankGraphFlipped) renderVocabRankCard();
        });
      }
    }
  };
  el.querySelectorAll('[data-rk-flip]').forEach(b => {
    b.onclick = ev => {
      ev.stopPropagation();
      triggerRankFlip(b.dataset.rkFlip === '1');
    };
  });
  const flipStageEl = el.querySelector('#rk-flip-stage');
  if (flipStageEl) {
    flipStageEl.addEventListener('click', ev => {
      if (ev.target.closest('button, a, input, [data-rk-scale], [data-rkw-step], [data-rk-flip], [data-rk-friend], [data-rkw-friend], .rk-3d-friend, .rk-helm-me')) return;
      triggerRankFlip(!rankGraphFlipped);
    });
  }
  el.querySelectorAll('[data-rkw-step]').forEach(b => {
    b.onclick = () => {
      if (b.disabled) return;
      const step = Number(b.dataset.rkwStep || 0);
      rankWeeklyOffset = Math.min(0, rankWeeklyOffset + step);
      ensureRankWeeklyData(rankWeeklyOffset).then(() => renderVocabRankCard());
    };
  });
  el.querySelectorAll('[data-rkw-friend]').forEach(fb => {
    const fid = fb.dataset.rkwFriend;
    fb.addEventListener('pointerenter', () => {
      const p = el.querySelector(`[data-rkw-fcurve="${CSS.escape(fid)}"]`);
      if (p) p.classList.add('hi');
    });
    fb.addEventListener('pointerleave', () => {
      const p = el.querySelector(`[data-rkw-fcurve="${CSS.escape(fid)}"]`);
      if (p) p.classList.remove('hi');
    });
    fb.onclick = () => {
      if (fid && typeof openPeerProfile === 'function') openPeerProfile(fid);
    };
  });
  const wShell = $('#rkw-graph-shell');
  const wTip = $('#rkw-graph-tip');
  const wCrossX = $('#rkw-cross-x');
  const wDot = $('#rkw-hover-dot');
  if (wShell && wTip) {
    el.querySelectorAll('.rkw-hit-slice').forEach(sl => {
      sl.addEventListener('pointerenter', () => {
        const x = Number(sl.dataset.rkwX || 0);
        const y = Number(sl.dataset.rkwY || 0);
        const sc = Number(sl.dataset.rkwScore || 0);
        const delta = Number(sl.dataset.rkwDelta || 0);
        const col = sl.dataset.rkwCol || '#38BDF8';
        if (wCrossX) { wCrossX.setAttribute('x1', x); wCrossX.setAttribute('x2', x); wCrossX.setAttribute('opacity', '1'); }
        if (wDot) { wDot.setAttribute('cx', x); wDot.setAttribute('cy', y); wDot.setAttribute('stroke', col); wDot.setAttribute('opacity', '1'); }
        const xPct = (x / W) * 100;
        const yPct = (y / H) * 100;
        wTip.classList.toggle('flip-left', xPct > 62);
        wTip.style.left = `${xPct.toFixed(2)}%`;
        wTip.style.top = `${yPct.toFixed(2)}%`;
        const dStr = delta > 0 ? `<span style="color:#34D399;font-weight:700">+${delta}</span>` : (delta < 0 ? `<span style="color:#FB7185;font-weight:700">${delta}</span>` : '');
        wTip.innerHTML = `<span style="font-size:11px;opacity:.75">${esc(sl.dataset.rkwDate || '')}</span><b style="font-size:12.5px;color:${col}">${esc(sl.dataset.rkwGrade || '')} ${sc}</b>${dStr}`;
        wTip.classList.add('show');
      });
    });
    wShell.addEventListener('pointerleave', () => {
      wTip.classList.remove('show');
      if (wCrossX) wCrossX.setAttribute('opacity', '0');
      if (wDot) wDot.setAttribute('opacity', '0');
    });
  }
  if (inProfileMonolith && !rankWeeklyCache.has(`${meId}:${rankWeeklyOffset}`)) {
    // Pre-warm current week's data quietly in background so flipping feels instantaneous!
    ensureRankWeeklyData(rankWeeklyOffset).then(d => {
      if (d && rankGraphFlipped) renderVocabRankCard();
    });
  }
  const shell = $('#rk-graph-shell');
  const tip = $('#rk-graph-tip');
  const crossX = $('#rk-cross-x');
  const hDot = $('#rk-hover-dot');
  el.querySelectorAll('[data-rk-friend]').forEach(fb => {
    const fid = fb.dataset.rkFriend;
    fb.addEventListener('pointerenter', () => {
      const p = el.querySelector(`[data-rk-fcurve="${CSS.escape(fid)}"]`);
      if (p) p.classList.add('hi');
      if (tip) tip.classList.remove('show');
      if (crossX) crossX.setAttribute('opacity', '0');
      if (hDot) hDot.setAttribute('opacity', '0');
    });
    fb.addEventListener('pointerleave', () => {
      const p = el.querySelector(`[data-rk-fcurve="${CSS.escape(fid)}"]`);
      if (p) p.classList.remove('hi');
    });
    fb.onclick = ev => {
      if (isTouchMobile() && !fb.classList.contains('touch-open')) {
        ev.preventDefault();
        ev.stopPropagation();
        el.querySelectorAll('.touch-open').forEach(n => n.classList.remove('touch-open'));
        fb.classList.add('touch-open');
        const p = el.querySelector(`[data-rk-fcurve="${CSS.escape(fid)}"]`);
        if (p) p.classList.add('hi');
        return;
      }
      if (fid && typeof openPeerProfile === 'function') openPeerProfile(fid);
      else if (fid && typeof setTab === 'function') { viewingProfileId = fid; profFold = 'stats'; setTab('profile'); }
    };
  });
  const meHelm = el.querySelector('.rk-helm-me');
  if (meHelm) {
    meHelm.addEventListener('pointerenter', () => {
      if (tip) tip.classList.remove('show');
      if (crossX) crossX.setAttribute('opacity', '0');
      if (hDot) hDot.setAttribute('opacity', '0');
    });
    meHelm.addEventListener('click', ev => {
      if (!isTouchMobile()) return;
      ev.stopPropagation();
      const willOpen = !meHelm.classList.contains('touch-open');
      el.querySelectorAll('.touch-open').forEach(n => n.classList.remove('touch-open'));
      if (willOpen) meHelm.classList.add('touch-open');
    });
  }
  if (shell) {
    shell.addEventListener('click', ev => {
      if (!ev.target.closest('.rk-3d-friend,.rk-helm-me')) {
        el.querySelectorAll('.touch-open').forEach(n => n.classList.remove('touch-open'));
        el.querySelectorAll('[data-rk-fcurve].hi').forEach(p => p.classList.remove('hi'));
      }
    });
  }
  if (shell && tip) {
    shell.addEventListener('pointermove', ev => {
      if (ev.target.closest('.rk-3d-friend,.rk-helm-me')) {
        tip.classList.remove('show');
        return;
      }
      const sl = ev.target.closest('.rk-hit-slice');
      if (!sl) return;
      const sx = Number(sl.dataset.rkX), sy = Number(sl.dataset.rkY);
      const known = Number(sl.dataset.rkKnown || 0);
      const delta = Number(sl.dataset.rkDelta || 0);
      const col = sl.dataset.rkCol || rk.color;
      if (crossX) { crossX.setAttribute('x1', sx); crossX.setAttribute('x2', sx); crossX.setAttribute('opacity', '1'); }
      if (hDot) { hDot.setAttribute('cx', sx); hDot.setAttribute('cy', sy); hDot.setAttribute('stroke', col); hDot.setAttribute('opacity', '1'); }
      tip.innerHTML = `
        <span class="rk-tip-date">${esc(sl.dataset.rkDate || '')}</span>
        <span class="rk-tip-main"><span>${known.toLocaleString()}語</span><span class="rank-pill" style="--rk-c:${col};font-size:10px;padding:1px 6px">${esc(sl.dataset.rkRank || '')}</span></span>
        ${delta > 0 ? `<span class="rk-tip-sub"><b style="color:#6EE7B7">+${delta.toLocaleString()}語</b></span>` : ''}`;
      const xPctDot = (sx / W) * 100;
      const yPctDot = Math.max(12, Math.min(86, (sy / H) * 100));
      tip.style.left = `${xPctDot.toFixed(2)}%`;
      tip.style.top = `${yPctDot.toFixed(2)}%`;
      tip.classList.toggle('flip-left', xPctDot > 56);
      tip.classList.add('show');
    });
    shell.addEventListener('pointerleave', () => {
      tip.classList.remove('show');
      if (crossX) crossX.setAttribute('opacity', '0');
      if (hDot) hDot.setAttribute('opacity', '0');
    });
  }
}

function migrateWordEverywhere(fromWord, toWord) {
  if (!fromWord || !toWord || fromWord === toWord) return;
  vocabAliasMap.set(fromWord, toWord);
  document.querySelectorAll('.tok[data-word]').forEach(el => {
    if (el.dataset.word === fromWord) el.dataset.word = toWord;
  });
  // Also migrate in-memory subtitle token arrays so re-renders / stage-sub-dock / fullscreen never snap back!
  if (Array.isArray(subCues)) {
    for (const cue of subCues) {
      if (Array.isArray(cue?.tokens)) {
        for (const tk of cue.tokens) {
          if (tk && tk.lemma === fromWord) tk.lemma = toWord;
        }
      }
    }
  }
  if (Array.isArray(ytCues)) {
    for (const cue of ytCues) {
      if (Array.isArray(cue?.tokens)) {
        for (const tk of cue.tokens) {
          if (tk && tk.lemma === fromWord) tk.lemma = toWord;
        }
      }
    }
  }
}

function syncActiveAccountKnownCountLocal() {
  const n = vocab.known.size;
  if (state.active_account) {
    state.active_account.known_count = n;
    if (state.active_account.rank && typeof state.active_account.rank === 'object') {
      state.active_account.rank.known_count = n;
    }
  }
  const activeId = activeClientAccountId || state.active_account?.id;
  if (activeId && Array.isArray(state.accounts)) {
    const rec = state.accounts.find(a => a.id === activeId);
    if (rec) {
      rec.known_count = n;
      if (rec.rank && typeof rec.rank === 'object') rec.rank.known_count = n;
    }
  }
  const el = $('#s-vocab-cnt');
  if (el) el.textContent = `${n} known`;
  if ($('#vp-tab-lrn')) $('#vp-tab-lrn').textContent = `Learning (${vocab.learning.size})`;
  if ($('#vp-tab-kn')) $('#vp-tab-kn').textContent = `Known (${n})`;
}

function applyWordStatusToSets(w, status, _altWord = '', wasAutoIgnored = false) {
  const wasIgn = vocab.ignored.has(w) || vocab.unignored.has(w);
  vocab.known.delete(w);
  vocab.learning.delete(w);
  vocab.ignored.delete(w);
  vocab.priority.delete(w);
  vocab.unignored.delete(w);
  if (status === 'known') vocab.known.add(w);
  else if (status === 'learning') vocab.learning.add(w);
  else if (status === 'ignore') vocab.ignored.add(w);
  else if (status === 'priority') vocab.priority.add(w);
  else if (wasAutoIgnored || wasIgn) vocab.unignored.add(w);
}

function loadVocabFromState(v, rev = null) {
  if (!v) return false;
  if (typeof rev === 'number' && rev > 0) {
    if (rev < vocabRev) return false; // Reject stale out-of-order server snapshot!
    vocabRev = rev;
  }
  state.vocab = v;
  vocab.known = new Set(v.known || []);
  vocab.learning = new Set(v.learning || []);
  vocab.ignored = new Set(v.ignored || []);
  vocab.priority = new Set(v.priority || []);
  vocab.unignored = new Set(v.unignored || []);
  // Preserve any still-in-flight optimistic word clicks so concurrent polls / Anki sync NEVER wipe them!
  for (const [pw, op] of pendingWordOps.entries()) {
    const targetW = vocabAliasMap.get(pw) || pw;
    applyWordStatusToSets(targetW, op.status, op.altWord, op.wasAutoIgnored);
  }
  syncActiveAccountKnownCountLocal();
  if (typeof renderVocabRankCard === 'function') renderVocabRankCard();
  return true;
}

let vocabPutSeq = 0;
function setWordStatus(word, status, _unused = '', skipCompareRerender = false, wasAutoIgnoredOpt = null) {
  const rawWord = String(word || '').trim();
  if (!rawWord) return Promise.resolve();
  const reqWord = vocabAliasMap.get(rawWord) || rawWord;
  const prevStatusForUndo = typeof getWordStatus === 'function' ? getWordStatus(reqWord, false) : 'unknown';
  const prevProbForUndo = (typeof dictContCache !== 'undefined' && dictContCache instanceof Map && typeof dictContCache.get(reqWord)?.data?.prob === 'number')
    ? dictContCache.get(reqWord).data.prob
    : (typeof apUiState !== 'undefined' && apUiState?.probs && typeof apUiState.probs[reqWord] === 'number' ? apUiState.probs[reqWord] : null);
  const myPutSeq = ++vocabPutSeq;
  const altWord = (popWord === reqWord || popWord === rawWord) && popData?.[0]?.word && popData[0].word !== reqWord
    ? popData[0].word
    : '';
  let wasAutoIgnored = !!wasAutoIgnoredOpt;
  if (!wasAutoIgnored && status === 'unknown') {
    if (vocab.ignored.has(reqWord) || vocab.unignored.has(reqWord) || vocab.ignored.has(rawWord) || vocab.unignored.has(rawWord)) {
      wasAutoIgnored = true;
    } else if ((popWord === reqWord || popWord === rawWord) && popAnchorEl?.dataset.autoign === '1') {
      wasAutoIgnored = true;
    } else {
      try {
        if (document.querySelector(`.tok[data-autoign="1"][data-word="${CSS.escape(reqWord)}"]`)) {
          wasAutoIgnored = true;
        }
      } catch {}
    }
  }
  pendingWordOps.set(reqWord, { status, seq: myPutSeq, altWord, wasAutoIgnored });

  applyWordStatusToSets(reqWord, status, altWord, wasAutoIgnored);
  if (rawWord !== reqWord) applyWordStatusToSets(rawWord, status, altWord, wasAutoIgnored);
  if (typeof syncContinuumForVocabStatus === 'function') {
    syncContinuumForVocabStatus(reqWord, status, rawWord);
  }
  syncActiveAccountKnownCountLocal();
  if (curTab === 'profile' && typeof renderVocabRankCard === 'function') renderVocabRankCard();

  // Instant surgical zero-flash DOM highlight & T1/T2/T3 recalculation (only rows containing this word!)
  refreshVocabHighlights(reqWord);
  if (curTab === 'wordmap') updateWordMapStatusInPlace(reqWord);
  if (curTab === 'cards' && typeof renderCardSentenceFurigana === 'function') renderCardSentenceFurigana(false);
  if (typeof dismissCalChipsForWord === 'function' && (status === 'known' || status === 'learning' || status === 'ignore' || status === 'priority')) {
    dismissCalChipsForWord(reqWord, status, null, true);
  }
  if (popOpen && (popWord === reqWord || popWord === rawWord || getActivePopWord() === reqWord || getActivePopWord() === rawWord)) renderDictPop();
  if (typeof syncKnownExplorerWordInPlace === 'function') syncKnownExplorerWordInPlace(reqWord, status);
  if (typeof syncDictStudioStatusInPlace === 'function') syncDictStudioStatusInPlace(reqWord, status);
  if (prevStatusForUndo !== status && typeof sangoPushUndo === 'function') {
    const restoreWord = reqWord;
    const restoreSt = prevStatusForUndo || 'unknown';
    const restoreProb = prevProbForUndo;
    sangoPushUndo(`${restoreWord} → ${status}`, async () => {
      if (restoreSt === 'ignore' || restoreProb === null || !Number.isFinite(restoreProb)) {
        await setWordStatus(restoreWord, restoreSt);
      } else {
        await setWordContinuumProb(restoreWord, restoreProb);
      }
    });
  }

  // Strict FIFO write serialization: guarantees rapid clicks ALWAYS execute in click order on the server
  // and EVERY canonical_word migration runs (never dropped by rapid clicks!).
  const acctSnapshot = SangoAcct.id();
  const acctGenSnap = SangoAcct.gen();
  const task = vocabWriteChain.then(async () => {
    // SG-006: Never dispatch queued writes after an account switch or generation bump!
    if (!SangoAcct.isCurrent(acctGenSnap, acctSnapshot)) return;
    try {
      const res = await api('/api/vocab', {
        method: 'PUT',
        keepalive: true,
        acctGen: acctGenSnap,
        accountId: acctSnapshot,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          word: reqWord,
          status,
          alt_word: altWord,
          was_auto_ignored: wasAutoIgnored,
          account_id: acctSnapshot,
        })
      });
      // Ignore response if user switched accounts while in-flight
      if (!SangoAcct.isCurrent(acctGenSnap, acctSnapshot)) return;
      const canon = (res && res.canonical_word) ? String(res.canonical_word).trim() : reqWord;
      if (canon && canon !== reqWord) {
        migrateWordEverywhere(reqWord, canon);
      }
      if (canon && rawWord !== canon) {
        vocabAliasMap.set(rawWord, canon);
      }
      if (canon && canon !== reqWord && typeof syncContinuumForVocabStatus === 'function') {
        syncContinuumForVocabStatus(canon, status, rawWord);
      }
      const curPending = pendingWordOps.get(reqWord);
      if (curPending && curPending.seq === myPutSeq) {
        pendingWordOps.delete(reqWord);
      }
      if (res && res.rank && res.rank.full_title) {
        syncActiveAccountRankLocal(res.rank, acctSnapshot);
      }
      if (res && res.vocab) {
        const migrated = !!(canon && canon !== reqWord);
        if (typeof res.vocab_rev === 'number' && res.vocab_rev >= vocabRev) vocabRev = res.vocab_rev;
        if (migrated || pendingWordOps.size === 0) {
          loadVocabFromState(res.vocab, res.vocab_rev);
        }
        // Skip redundant 2nd full-feed DOM sweep when optimistic status already updated the exact affected rows!
        if (migrated) {
          refreshVocabHighlights(canon);
        }
        if (canon && (popWord === reqWord || popWord === rawWord) && popOpen) {
          popWord = canon;
          renderDictPop();
        }
        if (typeof syncKnownExplorerWordInPlace === 'function') {
          syncKnownExplorerWordInPlace(canon || reqWord, getWordStatus(canon || reqWord, false));
        }
      }
      // Run panel updates only once the burst of rapid clicks drains — NEVER wipe/re-fetch Flex when marking tokens!
      if (pendingWordOps.size === 0) {
        const onPeerCompare = typeof isFrCmpVisible === 'function' && isFrCmpVisible();
        if (onPeerCompare) {
          if (!skipCompareRerender && typeof syncCompareFlexWordInPlace === 'function') {
            syncCompareFlexWordInPlace(canon || reqWord, getWordStatus(canon || reqWord, false), rawWord);
          }
          syncActiveAccountKnownCountLocal();
        } else if (isVocabPlaygroundVisible()) {
          if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
          syncActiveAccountKnownCountLocal();
          if (vpTab !== 'cal' && typeof renderVocabPlayground === 'function') renderVocabPlayground();
          if (typeof scheduleMonolingualReadinessRefresh === 'function') scheduleMonolingualReadinessRefresh(650);
        }
      }
    } catch (e) {
      if (e?.isStaleAccount || !SangoAcct.isCurrent(acctGenSnap, acctSnapshot)) return;
      const curPending = pendingWordOps.get(reqWord);
      if (curPending && curPending.seq === myPutSeq) pendingWordOps.delete(reqWord);
      toast(e.message || 'Could not save word status', true);
      // Re-sync authoritative vocab from server so UI never diverges
      try {
        const fresh = await api('/api/state', { acctGen: acctGenSnap, accountId: acctSnapshot });
        if (fresh && fresh.vocab && SangoAcct.isCurrent(acctGenSnap, acctSnapshot)) {
          loadVocabFromState(fresh.vocab, fresh.vocab_rev);
          refreshVocabHighlights();
        }
      } catch {}
    }
  });
  vocabWriteChain = task.catch(() => {});
  return task;
}

let userPrefs = {
  t1_highlight: true,
  purple_guess: true,
  show_learning_hl: true,
  cue_sounds: true,
  auto_pause_lookup: true,
  auto_scroll: true,
  reveal_all_lines: false,
  dim_past_lines: true,
  show_unknown_underlines: true,
  show_grammar_underlines: true,
  show_furigana: true,
  hide_annotations: false,
  show_trace: true,
  contextual_dict: true,
  hl_star_1: true,
  hl_star_2: true,
  hl_star_3: true,
  hl_star_4: true,
  hl_star_5: true,
  liquid_glass: true,
  rounded_edges: false,
  sub_font_size: 20,
  sub_font_family: 'gothic',
  sub_font_weight: 500,
  sub_satin_on: true,
  sub_satin_depth: 82,
  sub_satin_spread: 24,
  sub_stroke_on: false,
  sub_stroke_size: 1.2,
  sub_height_pct: 0,
  sub_mode_prefs: {},
  default_audio_only: false,
  theme: 'washi'
};
const SUB_MODE_PREF_KEYS = [
  'sub_font_family',
  'sub_font_weight',
  'sub_font_size',
  'sub_height_pct',
  'sub_satin_on',
  'sub_satin_depth',
  'sub_satin_spread',
  'sub_stroke_on',
  'sub_stroke_size',
  'show_trace',
  'show_furigana',
  'hide_annotations',
  'auto_pause_lookup',
  'auto_scroll',
  'reveal_all_lines',
  'dim_past_lines',
  't1_highlight',
  'hl_star_1',
  'hl_star_2',
  'hl_star_3',
  'hl_star_4',
  'hl_star_5',
  'purple_guess',
  'show_learning_hl',
  'show_unknown_underlines',
  'show_grammar_underlines',
  'cue_sounds',
];
let activeSubPrefsMode = 'anime';

function getActiveSubMode() {
  if (typeof curTab !== 'undefined') {
    if (curTab === 'yt-play' || curTab === 'yt') return 'yt';
    if (curTab === 'subs' || curTab === 'anime') return 'anime';
  }
  if (typeof activeMediaSource !== 'undefined' && activeMediaSource === 'yt') return 'yt';
  return activeSubPrefsMode === 'yt' ? 'yt' : 'anime';
}

function ensureSubModeBuckets() {
  if (!userPrefs.sub_mode_prefs || typeof userPrefs.sub_mode_prefs !== 'object' || Array.isArray(userPrefs.sub_mode_prefs)) {
    userPrefs.sub_mode_prefs = {};
  }
  ['anime', 'yt'].forEach(m => {
    if (!userPrefs.sub_mode_prefs[m] || typeof userPrefs.sub_mode_prefs[m] !== 'object' || Array.isArray(userPrefs.sub_mode_prefs[m])) {
      const seed = {};
      SUB_MODE_PREF_KEYS.forEach(k => {
        if (userPrefs[k] !== undefined) seed[k] = userPrefs[k];
      });
      userPrefs.sub_mode_prefs[m] = seed;
    }
  });
}

function snapshotSubModePrefs(mode = null) {
  ensureSubModeBuckets();
  const m = mode === 'yt' ? 'yt' : (mode === 'anime' ? 'anime' : getActiveSubMode());
  const bucket = userPrefs.sub_mode_prefs[m];
  SUB_MODE_PREF_KEYS.forEach(k => {
    if (userPrefs[k] !== undefined) bucket[k] = userPrefs[k];
  });
}

function activateSubModePrefs(mode, rebuildFeeds = false) {
  ensureSubModeBuckets();
  const m = mode === 'yt' ? 'yt' : 'anime';
  activeSubPrefsMode = m;
  const bucket = userPrefs.sub_mode_prefs[m] || {};
  SUB_MODE_PREF_KEYS.forEach(k => {
    if (bucket[k] !== undefined) userPrefs[k] = bucket[k];
  });
  applyUserPrefs(rebuildFeeds);
  if (typeof refreshVocabHighlights === 'function') refreshVocabHighlights();
  if (typeof syncStageSubDock === 'function') {
    if (m === 'yt') syncStageSubDock(true, true);
    else syncStageSubDock(false, true);
  }
}
const SUB_FONT_STACKS = {
  gothic: '"Zen Kaku Gothic New","Noto Sans JP","Hiragino Kaku Gothic ProN","Yu Gothic UI",sans-serif',
  noto: '"Noto Sans JP","Hiragino Sans","Yu Gothic UI",sans-serif',
  mincho: '"Shippori Mincho","Hiragino Mincho ProN","Yu Mincho",serif',
  maru: '"Zen Maru Gothic","Hiragino Maru Gothic ProN","Noto Sans JP",sans-serif',
  kyokasho: '"Klee One","UD Digi Kyokasho N-R","Hiragino Maru Gothic ProN",serif',
  mplus: '"M PLUS 1p","Noto Sans JP",sans-serif',
  system: '"Hiragino Sans","Yu Gothic UI","Meiryo",system-ui,sans-serif',
};
let ytSortMode = 'smart'; // 'smart' | 'comp' | 'views' | 'short' | 'long' | 'newest'

function applyLiquidGlass(on) {
  const enabled = on !== false;
  document.documentElement.setAttribute('data-glass', enabled ? 'on' : 'off');
  try { localStorage.setItem('sango.liquidGlass', enabled ? '1' : '0'); } catch (e) {}
}

function applyRoundedEdges(on) {
  const enabled = !!on;
  if (enabled) document.documentElement.setAttribute('data-corners', 'rounded');
  else document.documentElement.removeAttribute('data-corners');
  try { localStorage.setItem('sango.roundedEdges', enabled ? '1' : '0'); } catch (e) {}
  if (typeof curTab !== 'undefined' && curTab === 'anki' && typeof s2aState !== 'undefined' && s2aState.activeDeck && typeof s2aRenderActiveCard === 'function') {
    s2aRenderActiveCard();
  }
}

function applyVideoSubFilterToNodes(shadowStr, newRow = null) {
  const sh = shadowStr || window._lastVidSubShadow || '0 1px 3px rgba(0,0,0,0.76), 0 2px 10px rgba(0,0,0,0.52)';
  // A cue change only adds a clone. Preference changes still refresh every dock.
  const nodes = newRow ? $$('.sub-text', newRow) : $$('#sg-backdrop-preview-txt, .fs-sub-dock .sub-text, .stage-sub-dock .sub-text');
  nodes.forEach(el => {
    el.style.setProperty('-webkit-filter', 'none', 'important');
    el.style.setProperty('filter', 'none', 'important');
    el.style.setProperty('-webkit-text-stroke', '0px transparent', 'important');
    el.style.setProperty('text-shadow', sh, 'important');
  });
}

function prefsCacheKey(acctId) {
  return 'sango.prefs.v1.' + (acctId || state?.active_account?.id || activeClientAccountId || 'default');
}
function prefsDirtyKey(acctId) {
  return 'sango.prefs.dirty.v1.' + (acctId || state?.active_account?.id || activeClientAccountId || 'default');
}
function writeLocalPrefsCache(markDirty = false, acctId = null) {
  try {
    localStorage.setItem(prefsCacheKey(acctId), JSON.stringify(userPrefs));
    if (markDirty) localStorage.setItem(prefsDirtyKey(acctId), '1');
  } catch {}
}
function readLocalPrefsCache(acctId = null) {
  try {
    const raw = localStorage.getItem(prefsCacheKey(acctId));
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return (obj && typeof obj === 'object') ? obj : null;
  } catch { return null; }
}

function applyUserPrefs(rebuildFeeds = false) {
  applyLiquidGlass(userPrefs.liquid_glass !== false);
  applyRoundedEdges(!!userPrefs.rounded_edges);
  document.body.classList.toggle('no-t1-hl', !userPrefs.t1_highlight);
  document.body.classList.toggle('no-purple-hl', !userPrefs.purple_guess);
  document.body.classList.toggle('no-learning-hl', userPrefs.show_learning_hl === false);
  document.body.classList.toggle('no-dim-past', !userPrefs.dim_past_lines);
  document.body.classList.toggle('no-unk-ul', !userPrefs.show_unknown_underlines);
  document.body.classList.toggle('no-gram-ul', userPrefs.show_grammar_underlines === false);
  document.body.classList.toggle('no-furigana', userPrefs.show_furigana === false);
  document.body.classList.toggle('hide-annotations', !!userPrefs.hide_annotations);
  if ($('#s-pref-furi')) $('#s-pref-furi').checked = userPrefs.show_furigana !== false;
  if ($('#s-pref-hide-annot')) $('#s-pref-hide-annot').checked = !!userPrefs.hide_annotations;
  // Sync persisted Trace bar state across video stage, fullscreen HUD, and Player Settings
  fsTraceOn = userPrefs.show_trace !== false;
  $('#v-yt-play')?.classList.toggle('trace-off', !fsTraceOn);
  $('#v-subs')?.classList.toggle('trace-off', !fsTraceOn);
  $('#sangos-atom-stage')?.classList.toggle('trace-off', !fsTraceOn);
  $('#sangos-atom-waterfall')?.classList.toggle('trace-off', !fsTraceOn);
  $('#sg-trace-sw')?.classList.toggle('on', fsTraceOn);
  if (typeof updateEphemeralSynopsis === 'function') updateEphemeralSynopsis();
  if (typeof syncFullscreenOverlay === 'function') syncFullscreenOverlay();
  subAutoPause = !!userPrefs.auto_pause_lookup;
  subAutoScroll = !!userPrefs.auto_scroll;
  ytAutoScroll = !!userPrefs.auto_scroll;
  const prevRev = subRevealAll;
  subRevealAll = !!userPrefs.reveal_all_lines;
  ytRevealAll = !!userPrefs.reveal_all_lines;
  const sz = Math.max(12, Math.min(34, Number(userPrefs.sub_font_size) || 20));
  const famKey = SUB_FONT_STACKS[userPrefs.sub_font_family] ? userPrefs.sub_font_family : 'gothic';
  if (typeof window.ensureSubtitleFontLoaded === 'function') {
    const famNames = { noto: 'Noto Sans JP', mincho: 'Shippori Mincho', maru: 'Zen Maru Gothic', kyokasho: 'Klee One', mplus: 'M PLUS 1p' };
    if (famNames[famKey]) window.ensureSubtitleFontLoaded(famNames[famKey]);
  }
  const wtVal = [400, 500, 700].includes(Number(userPrefs.sub_font_weight)) ? Number(userPrefs.sub_font_weight) : 500;
  document.documentElement.style.setProperty('--sub-size', sz + 'px');
  document.documentElement.style.setProperty('--sub-font', SUB_FONT_STACKS[famKey]);
  document.documentElement.style.setProperty('--sub-weight', String(wtVal));
  if ($('#v-subs')) $('#v-subs').style.setProperty('--sub-size', sz + 'px');
  if ($('#idle-veil')) $('#idle-veil').style.setProperty('--sub-size', sz + 'px');
  if ($('#v-yt-play')) $('#v-yt-play').style.setProperty('--sub-size', sz + 'px');
  if ($('#sg-size')) $('#sg-size').value = String(sz);
  if ($('#sg-size-val')) $('#sg-size-val').textContent = sz + 'px';
  if ($('#s-font-size')) $('#s-font-size').value = String(sz);
  if ($('#s-font-val')) $('#s-font-val').textContent = sz + 'px';
  const subH = Math.max(0, Math.min(75, Math.round(Number(userPrefs.sub_height_pct) || 0)));
  document.documentElement.style.setProperty('--sub-height', subH + '%');
  if ($('#sg-sub-height')) $('#sg-sub-height').value = String(subH);
  if ($('#sg-sub-height-val')) $('#sg-sub-height-val').textContent = subH + '%';
  if ($('#s-sub-height')) $('#s-sub-height').value = String(subH);
  if ($('#s-sub-height-val')) $('#s-sub-height-val').textContent = subH + '%';
  $$('[data-font-family-sel]').forEach(sel => { sel.value = famKey; });
  $$('.sg-wt-btn[data-sub-weight]').forEach(b => {
    b.classList.toggle('on', Number(b.dataset.subWeight) === wtVal);
  });
  // Dead-simple pure CSS text-shadow satin underglow (ZERO filter: drop-shadow, ZERO -webkit-text-stroke!)
  // Always renders strictly behind pure white glyphs and NEVER darkens target-word ::before highlight pills!
  const satinOn = userPrefs.sub_satin_on !== false;
  const satinDepth = Math.max(0, Math.min(100, Number(userPrefs.sub_satin_depth ?? 82)));
  const satinSpread = Math.max(0, Math.min(100, Number(userPrefs.sub_satin_spread ?? 24)));
  const strokeOn = userPrefs.sub_stroke_on === true;
  const strokeSize = Math.max(0.4, Math.min(4.0, Number(userPrefs.sub_stroke_size ?? 1.2)));
  const shParts = [];
  if (strokeOn && strokeSize > 0.05) {
    const s = Number(Math.min(3.0, strokeSize).toFixed(2));
    const d = Number((s * 0.72).toFixed(2));
    const sc = 'rgba(0,0,0,0.88)';
    shParts.push(
      `${s}px 0 0.5px ${sc}`,
      `${-s}px 0 0.5px ${sc}`,
      `0 ${s}px 0.5px ${sc}`,
      `0 ${-s}px 0.5px ${sc}`,
      `${d}px ${d}px 0.5px ${sc}`,
      `${-d}px ${d}px 0.5px ${sc}`,
      `${d}px ${-d}px 0.5px ${sc}`,
      `${-d}px ${-d}px 0.5px ${sc}`
    );
  }
  if (satinOn && satinDepth > 0) {
    const dFrac = satinDepth / 100;
    const spFrac = satinSpread / 100;
    const aCore = (0.28 + dFrac * 0.57).toFixed(2);
    const aOuter = (0.14 + dFrac * 0.46).toFixed(2);
    const rTight = (1.5 + spFrac * 5.0).toFixed(1);
    const rOuter = (4.0 + spFrac * 16.0).toFixed(1);
    shParts.push(
      `0 1px ${rTight}px rgba(0,0,0,${aCore})`,
      `0 2px ${rOuter}px rgba(0,0,0,${aOuter})`
    );
  }
  const vidShadowStr = shParts.length ? shParts.join(', ') : 'none';
  const rtShadowStr = (satinOn || strokeOn)
    ? '0 1px 2.5px rgba(0,0,0,0.82), 0 0 6px rgba(0,0,0,0.50)'
    : 'none';
  window._lastVidSubShadow = vidShadowStr;
  document.documentElement.style.setProperty('--vid-sub-shadow', vidShadowStr);
  document.documentElement.style.setProperty('--vid-rt-shadow', rtShadowStr);
  applyVideoSubFilterToNodes(vidShadowStr);
  if ($('#sg-satin-depth')) $('#sg-satin-depth').value = String(satinDepth);
  if ($('#sg-satin-depth-val')) $('#sg-satin-depth-val').textContent = `${Math.round(satinDepth)}%`;
  if ($('#sg-satin-spread')) $('#sg-satin-spread').value = String(satinSpread);
  if ($('#sg-satin-spread-val')) $('#sg-satin-spread-val').textContent = `${Math.round(satinSpread)}%`;
  if ($('#sg-stroke-size')) $('#sg-stroke-size').value = String(Number(strokeSize.toFixed(1)));
  if ($('#sg-stroke-size-val')) $('#sg-stroke-size-val').textContent = `${strokeSize.toFixed(1)}px`;
  if ($('#sg-satin-depth-row')) $('#sg-satin-depth-row').hidden = !satinOn;
  if ($('#sg-satin-spread-row')) $('#sg-satin-spread-row').hidden = !satinOn;
  if ($('#sg-stroke-size-row')) $('#sg-stroke-size-row').hidden = !strokeOn;
  $$('.sw[data-pref]').forEach(b => {
    const v = userPrefs[b.dataset.pref];
    b.classList.toggle('on', (b.dataset.pref === 'sub_satin_on' || b.dataset.pref === 'show_trace' || b.dataset.pref === 'show_grammar_underlines' || b.dataset.pref === 'show_learning_hl') ? v !== false : !!v);
  });
  $$('.sg-star-btn[data-star-pref]').forEach(b => {
    b.classList.toggle('on', userPrefs[b.dataset.starPref] !== false);
  });
  const modePill = $('#sg-mode-pill');
  if (modePill) {
    const m = getActiveSubMode();
    modePill.textContent = m === 'yt' ? 'ImmersionTube' : 'Anime';
  }
  if (rebuildFeeds && prevRev !== subRevealAll) {
    if (curTab === 'subs' && subCues.length) { rebuildSubtitleFeed(); syncSubtitleToAudio(false); }
    if (curTab === 'yt-play' && ytCues.length) { rebuildYtFeed(); syncYtSubtitles(true); }
  }
}

let prefSaveTimer = 0;
function flushPendingPrefsKeepalive() {
  if (!prefSaveTimer) return;
  clearTimeout(prefSaveTimer);
  prefSaveTimer = 0;
  try {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, SangoAcct.headers());
    fetch('/api/config', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ prefs: userPrefs }),
      keepalive: true
    }).then(r => {
      if (r && r.ok) { try { localStorage.removeItem(prefsDirtyKey()); } catch {} }
    }).catch(() => {});
  } catch {}
}
window.addEventListener('pagehide', flushPendingPrefsKeepalive);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingPrefsKeepalive();
});
function persistUserPrefs(opts = null) {
  if (opts && opts.syncAllModes) {
    snapshotSubModePrefs('anime');
    snapshotSubModePrefs('yt');
  } else {
    snapshotSubModePrefs(getActiveSubMode());
  }
  const acctSnap = state?.active_account?.id || activeClientAccountId || 'default';
  writeLocalPrefsCache(true, acctSnap);
  clearTimeout(prefSaveTimer);
  prefSaveTimer = setTimeout(async () => {
    prefSaveTimer = 0;
    try {
      const res = await api('/api/config', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefs: userPrefs })
      });
      if (res.config) state.config = res.config;
      try { localStorage.removeItem(prefsDirtyKey(acctSnap)); } catch {}
    } catch (e) {}
  }, 180);
}

/* ================= Organic 浮かぶ (Surfacing Water-Droplet) Frequency-Scaled Chime for T1 (i+1) ================= */
let audioCtx = null;
function playT1Ping(freqVal = 0.85) {
  if (!userPrefs.cue_sounds) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const v = Math.max(0.2, Math.min(1.0, Number(freqVal) || 0.85));

    // Scale cutoff brightness & gentle volume smoothly by Schoenin's T1 frequency score
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(850 + v * 1100, now);
    lp.Q.setValueAtTime(0.7, now);
    lp.connect(audioCtx.destination);

    // Layer 1: Buoyant bubble rising gently to the surface (pitch & volume scale with word commonality)
    const osc1 = audioCtx.createOscillator();
    const g1 = audioCtx.createGain();
    osc1.type = 'sine';
    const baseHz = 340 + v * 70;
    osc1.frequency.setValueAtTime(baseHz, now);
    osc1.frequency.exponentialRampToValueAtTime(baseHz * (1.35 + v * 0.18), now + 0.12);
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.018 + v * 0.044, now + 0.024);
    g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.34 + v * 0.12);
    osc1.connect(g1);
    g1.connect(lp);
    osc1.start(now);
    osc1.stop(now + 0.50);

    // Layer 2: Soft glassy surface-ripple harmonic blooms on mid/high-value T1 words
    if (v >= 0.45) {
      const osc2 = audioCtx.createOscillator();
      const g2 = audioCtx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(980 + v * 260, now + 0.055);
      g2.gain.setValueAtTime(0.0001, now + 0.055);
      g2.gain.linearRampToValueAtTime(0.004 + (v - 0.4) * 0.024, now + 0.11);
      g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
      osc2.connect(g2);
      g2.connect(lp);
      osc2.start(now + 0.055);
      osc2.stop(now + 0.62);
    }
  } catch (e) {}
}

// Legendary Purple Priority Chime: delicate crystalline two-note shimmer when a flagged high-confidence word appears in the wild!
function playPriorityChime() {
  if (!userPrefs.cue_sounds) return;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3400, now);
    lp.connect(audioCtx.destination);
    // Warm ascending violet fifth (F#5 -> C#6)
    [[739.99, 0.0, 0.026, 0.42], [1108.73, 0.075, 0.020, 0.56]].forEach(([freq, delay, peak, dur]) => {
      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + delay);
      g.gain.setValueAtTime(0.0001, now + delay);
      g.gain.linearRampToValueAtTime(peak, now + delay + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      osc.connect(g); g.connect(lp);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.03);
    });
  } catch (e) {}
}

/* ================= Bayesian 0.xx Continuum & Autopilot Client Helpers ================= */
const autopilotState = {
  enabled: true,
  max_daily_cards: 10,
  auto_transitions: true,
  accepted_today: 0,
  remaining_today: 10,
  /** @type {Array<{word:string,reading:string,gloss:string,prob:number,freq_rank:number|null,sus_primed:boolean,reason:string,sentence:string,media_id:string,ep_key:string,start_sec:number,end_sec:number,score:number,show_title:string,ep_label:string,pitch:string[],pitch_nums:number[],en_translation:string,frame_url:string,audio_url:string}>} */
  candidates: [],
  /** @type {Record<string, number>} */
  probs: {},
  loaded: false,
  loading: false,
};
const autopilotWordProbCache = new Map(); // word -> { data, ts }
let autopilotQueueInflight = null;

function resetAutopilotClientState() {
  autopilotState.candidates = [];
  autopilotState.probs = {};
  autopilotState.loaded = false;
  autopilotState.loading = false;
  autopilotState.accepted_today = 0;
  autopilotState.remaining_today = autopilotState.max_daily_cards;
  autopilotWordProbCache.clear();
  autopilotQueueInflight = null;
}

function applyAutopilotQueueResponse(res) {
  if (!res || typeof res !== 'object') return autopilotState;
  if (typeof res.enabled === 'boolean') autopilotState.enabled = res.enabled;
  if (Number.isFinite(Number(res.max_daily_cards))) {
    autopilotState.max_daily_cards = Math.max(0, Math.min(50, Math.round(Number(res.max_daily_cards))));
  }
  if (typeof res.auto_transitions === 'boolean') autopilotState.auto_transitions = res.auto_transitions;
  if (Number.isFinite(Number(res.accepted_today))) {
    autopilotState.accepted_today = Math.max(0, Math.round(Number(res.accepted_today)));
  }
  if (Number.isFinite(Number(res.remaining_today))) {
    autopilotState.remaining_today = Math.max(0, Math.round(Number(res.remaining_today)));
  } else {
    autopilotState.remaining_today = Math.max(0, autopilotState.max_daily_cards - autopilotState.accepted_today);
  }
  if (Array.isArray(res.candidates)) autopilotState.candidates = res.candidates;
  if (res.probs && typeof res.probs === 'object') autopilotState.probs = res.probs;
  autopilotState.loaded = true;
  return autopilotState;
}

async function loadAutopilotQueue(force = false) {
  if (!force && autopilotQueueInflight) return autopilotQueueInflight;
  autopilotState.loading = true;
  const acctSnap = activeClientAccountId;
  const req = api('/api/autopilot/queue', { noCache: true })
    .then(res => {
      if (acctSnap === activeClientAccountId) applyAutopilotQueueResponse(res);
      return autopilotState;
    })
    .catch(() => autopilotState)
    .finally(() => {
      autopilotState.loading = false;
      if (autopilotQueueInflight === req) autopilotQueueInflight = null;
    });
  autopilotQueueInflight = req;
  return req;
}

async function updateAutopilotConfig(patch) {
  const body = {};
  if (patch && typeof patch.enabled === 'boolean') body.enabled = patch.enabled;
  if (patch && patch.max_daily_cards !== undefined && Number.isFinite(Number(patch.max_daily_cards))) {
    body.max_daily_cards = Math.max(0, Math.min(50, Math.round(Number(patch.max_daily_cards))));
  }
  if (patch && typeof patch.auto_transitions === 'boolean') body.auto_transitions = patch.auto_transitions;
  const res = await api('/api/autopilot/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  applyAutopilotQueueResponse(res);
  return loadAutopilotQueue(true);
}

async function dismissAutopilotWord(word) {
  const clean = String(word || '').trim();
  if (!clean) return { ok: false, word: '', dismissed: false };
  const prevCand = (autopilotState.candidates || []).find(c => c && c.word === clean) || null;
  autopilotState.candidates = autopilotState.candidates.filter(c => c && c.word !== clean);
  autopilotWordProbCache.delete(clean);
  const res = await api('/api/autopilot/dismiss', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word: clean }),
  });
  if (typeof sangoPushUndo === 'function') {
    sangoPushUndo(`Dismiss 「${clean}」`, async () => {
      await api('/api/autopilot/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ word: clean, undo: true }),
      });
      if (prevCand && !autopilotState.candidates.some(c => c && c.word === clean)) {
        autopilotState.candidates.unshift(prevCand);
      }
      autopilotWordProbCache.delete(clean);
      await loadAutopilotQueue(true).catch(() => {});
      if (typeof renderCardsStudio === 'function' && typeof curTab !== 'undefined' && curTab === 'cards') {
        renderCardsStudio(false);
      }
    });
  }
  return res;
}

async function acceptAutopilotWord(word) {
  const clean = String(word || '').trim();
  if (!clean) return { ok: false, word: '', accepted_today: autopilotState.accepted_today, max_daily_cards: autopilotState.max_daily_cards, remaining_today: autopilotState.remaining_today };
  autopilotState.candidates = autopilotState.candidates.filter(c => c && c.word !== clean);
  autopilotState.accepted_today += 1;
  autopilotState.remaining_today = Math.max(0, autopilotState.max_daily_cards - autopilotState.accepted_today);
  autopilotWordProbCache.delete(clean);
  const res = await api('/api/autopilot/accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ word: clean }),
  });
  applyAutopilotQueueResponse(res);
  return res;
}

async function fetchWordContinuumProb(word, reading = '') {
  const clean = String(word || '').trim();
  if (!clean) return null;
  const key = reading ? `${clean}|${reading}` : clean;
  const cached = autopilotWordProbCache.get(key) || autopilotWordProbCache.get(clean);
  if (cached && (Date.now() - cached.ts) < 15_000) return cached.data;
  try {
    const qs = new URLSearchParams({ w: clean });
    if (reading) qs.set('r', String(reading).trim());
    const res = await api(`/api/autopilot/word?${qs.toString()}`, { noCache: true });
    if (res && typeof res.prob === 'number') {
      const entry = {
        word: String(res.word || clean),
        prob: Number(res.prob),
        band: String(res.band || (res.prob >= 0.70 ? 'known' : (res.prob >= 0.30 ? 'learning' : 'unknown'))),
        rwkv_r: (res.rwkv_r === null || res.rwkv_r === undefined) ? null : Number(res.rwkv_r),
        attentive_days: Number(res.attentive_days || 0),
        lookups: Number(res.lookups || 0),
        sus_primed: !!res.sus_primed,
      };
      if (autopilotWordProbCache.size > 200) autopilotWordProbCache.clear();
      autopilotWordProbCache.set(key, { data: entry, ts: Date.now() });
      autopilotState.probs[entry.word] = entry.prob;
      return entry;
    }
  } catch {}
  return null;
}

function purgeContinuumProbCacheForWord(word) {
  const clean = String(word || '').trim();
  if (!clean) return;
  autopilotWordProbCache.delete(clean);
  const prefix = clean + '|';
  for (const k of [...autopilotWordProbCache.keys()]) {
    if (k.startsWith(prefix)) autopilotWordProbCache.delete(k);
  }
}

function emitContinuumUpdated(word, prob, band, status, rawWord = '') {
  const clean = String(word || '').trim();
  const num = Number(prob);
  if (!clean || !Number.isFinite(num)) return;
  const clamped = Math.max(0, Math.min(1, Math.round(num * 100) / 100));
  const resolvedBand = String(band || (clamped >= 0.70 ? 'known' : (clamped >= 0.30 ? 'learning' : 'unknown')));
  const prev = autopilotWordProbCache.get(clean)?.data || (rawWord ? autopilotWordProbCache.get(rawWord)?.data : null) || null;
  purgeContinuumProbCacheForWord(clean);
  if (rawWord && rawWord !== clean) purgeContinuumProbCacheForWord(rawWord);
  const entry = {
    word: clean,
    prob: clamped,
    band: resolvedBand,
    rwkv_r: prev ? prev.rwkv_r : null,
    attentive_days: prev ? prev.attentive_days : 0,
    lookups: prev ? prev.lookups : 0,
    sus_primed: prev ? prev.sus_primed : false,
  };
  autopilotWordProbCache.set(clean, { data: entry, ts: Date.now() });
  autopilotState.probs[clean] = clamped;
  if (rawWord && rawWord !== clean) autopilotState.probs[rawWord] = clamped;
  try {
    window.dispatchEvent(new CustomEvent('sango:continuum-updated', {
      detail: { word: clean, rawWord: rawWord || clean, prob: clamped, band: resolvedBand, status: status || resolvedBand },
    }));
  } catch {}
}

function syncContinuumForVocabStatus(word, status, rawWord = '') {
  const clean = String(word || '').trim();
  if (!clean) return;
  if (status === 'known') {
    emitContinuumUpdated(clean, 0.95, 'known', 'known', rawWord);
  } else if (status === 'learning') {
    emitContinuumUpdated(clean, 0.50, 'learning', 'learning', rawWord);
  } else if (status === 'unknown') {
    emitContinuumUpdated(clean, 0.05, 'unknown', 'unknown', rawWord);
  } else {
    purgeContinuumProbCacheForWord(clean);
    if (rawWord && rawWord !== clean) purgeContinuumProbCacheForWord(rawWord);
    delete autopilotState.probs[clean];
    if (rawWord) delete autopilotState.probs[rawWord];
  }
}

async function setWordContinuumProb(word, prob, opts = null) {
  const rawWord = String(word || '').trim();
  const numProb = Number(prob);
  if (!rawWord || !Number.isFinite(numProb)) return null;
  const reqWord = vocabAliasMap.get(rawWord) || rawWord;
  const prevStatusForUndo = typeof getWordStatus === 'function' ? getWordStatus(reqWord, false) : 'unknown';
  const prevProbForUndo = (typeof dictContCache !== 'undefined' && dictContCache instanceof Map && typeof dictContCache.get(reqWord)?.data?.prob === 'number')
    ? dictContCache.get(reqWord).data.prob
    : (typeof apUiState !== 'undefined' && apUiState?.probs && typeof apUiState.probs[reqWord] === 'number' ? apUiState.probs[reqWord] : null);
  const clamped = Math.max(0, Math.min(1, Math.round(numProb * 100) / 100));
  const targetStatus = clamped >= 0.70 ? 'known' : (clamped >= 0.30 ? 'learning' : 'unknown');
  const acctSnap = SangoAcct.id();
  const acctGenSnap = SangoAcct.gen();
  if (typeof sangoPushUndo === 'function' && (prevProbForUndo === null || Math.abs(prevProbForUndo - clamped) >= 0.01 || prevStatusForUndo !== targetStatus)) {
    const restoreWord = reqWord;
    const restoreSt = prevStatusForUndo || 'unknown';
    const restoreProb = prevProbForUndo;
    sangoPushUndo(`${restoreWord} (${clamped.toFixed(2)})`, async () => {
      if (restoreSt === 'ignore' || restoreProb === null || !Number.isFinite(restoreProb)) {
        await setWordStatus(restoreWord, restoreSt);
      } else {
        await setWordContinuumProb(restoreWord, restoreProb);
      }
    });
  }

  // Optimistic local state + highlight sync for instant drag feel
  applyWordStatusToSets(reqWord, targetStatus, '', false);
  if (rawWord !== reqWord) applyWordStatusToSets(rawWord, targetStatus, '', false);
  if (opts && opts.clearOverride) {
    purgeContinuumProbCacheForWord(reqWord);
    if (rawWord && rawWord !== reqWord) purgeContinuumProbCacheForWord(rawWord);
    delete autopilotState.probs[reqWord];
    if (rawWord) delete autopilotState.probs[rawWord];
    if (typeof dictContCache !== 'undefined' && dictContCache instanceof Map) {
      dictContCache.delete(reqWord);
      if (rawWord) dictContCache.delete(rawWord);
    }
    if (typeof apUiState !== 'undefined' && apUiState?.probs) {
      delete apUiState.probs[reqWord];
      if (rawWord) delete apUiState.probs[rawWord];
    }
  } else {
    emitContinuumUpdated(reqWord, clamped, targetStatus, targetStatus, rawWord);
  }
  syncActiveAccountKnownCountLocal();
  refreshVocabHighlights(reqWord);
  if (typeof syncDictStudioStatusInPlace === 'function') syncDictStudioStatusInPlace(reqWord, targetStatus);
  if (typeof syncKnownExplorerWordInPlace === 'function') syncKnownExplorerWordInPlace(reqWord, targetStatus);

  const reqBody = { word: reqWord, prob: clamped, account_id: acctSnap };
  if (opts && Number(opts.flexCooldownDays) > 0) {
    reqBody.flex_cooldown_days = Math.max(1, Math.min(365, Math.round(Number(opts.flexCooldownDays))));
  }
  if (opts && opts.clearFlexCooldown) {
    reqBody.clear_flex_cooldown = true;
  }
  if (opts && opts.clearOverride) {
    reqBody.clear_override = true;
  }
  const res = await api('/api/autopilot/word', {
    method: 'POST',
    keepalive: true,
    acctGen: acctGenSnap,
    accountId: acctSnap,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reqBody),
  });
  if (!SangoAcct.isCurrent(acctGenSnap, acctSnap)) return null;

  const canon = (res && res.word) ? String(res.word).trim() : reqWord;
  const finalProb = (res && typeof res.prob === 'number') ? res.prob : clamped;
  const finalBand = (res && res.band) ? String(res.band) : (finalProb >= 0.70 ? 'known' : (finalProb >= 0.30 ? 'learning' : 'unknown'));
  const finalStatus = (res && res.status) ? String(res.status) : targetStatus;

  if (canon && canon !== reqWord) migrateWordEverywhere(reqWord, canon);
  if (canon && rawWord !== canon) vocabAliasMap.set(rawWord, canon);
  if (res && res.vocab) {
    loadVocabFromState(res.vocab, res.vocab_rev);
  } else {
    applyWordStatusToSets(canon, finalStatus, '', false);
    syncActiveAccountKnownCountLocal();
  }
  if (finalStatus === 'known' || finalStatus === 'learning') {
    autopilotState.candidates = autopilotState.candidates.filter(c => c && c.word !== canon && c.word !== reqWord);
  }
  if (opts && opts.clearOverride) {
    purgeContinuumProbCacheForWord(canon);
    if (rawWord && rawWord !== canon) purgeContinuumProbCacheForWord(rawWord);
    delete autopilotState.probs[canon];
    if (rawWord) delete autopilotState.probs[rawWord];
    if (typeof dictContCache !== 'undefined' && dictContCache instanceof Map) {
      dictContCache.delete(canon);
      if (rawWord) dictContCache.delete(rawWord);
    }
    if (typeof apUiState !== 'undefined' && apUiState?.probs) {
      delete apUiState.probs[canon];
      if (rawWord) delete apUiState.probs[rawWord];
    }
  } else {
    emitContinuumUpdated(canon, finalProb, finalBand, finalStatus, rawWord);
  }

  refreshVocabHighlights(canon);
  if (curTab === 'wordmap' && typeof updateWordMapStatusInPlace === 'function') updateWordMapStatusInPlace(canon);
  if (curTab === 'cards' && typeof renderCardSentenceFurigana === 'function') renderCardSentenceFurigana(false);
  if (typeof syncKnownExplorerWordInPlace === 'function') syncKnownExplorerWordInPlace(canon, finalStatus);
  if (typeof syncDictStudioStatusInPlace === 'function') syncDictStudioStatusInPlace(canon, finalStatus);
  if (popOpen && (popWord === canon || popWord === reqWord || popWord === rawWord || getActivePopWord() === canon)) {
    renderDictPop();
  }

  return {
    word: canon,
    prob: finalProb,
    band: finalBand,
    status: finalStatus,
    vocab_rev: res && typeof res.vocab_rev === 'number' ? res.vocab_rev : vocabRev,
  };
}

// ============================================================================
// UNIVERSAL CTRL+Z / CMD+Z UNDO STACK (Words, Grammar, Continuum, Cards)
// Never hijacks text editing inside inputs, textareas, or contenteditable nodes.
// ============================================================================
const SANGO_UNDO_MAX = 30;
let sangoUndoStack = [];
let sangoUndoing = false;
let sangoSuppressUndoDepth = 0;
let sangoUndoAcct = '';

function sangoWithoutUndo(fn) {
  sangoSuppressUndoDepth++;
  try {
    return fn();
  } finally {
    sangoSuppressUndoDepth = Math.max(0, sangoSuppressUndoDepth - 1);
  }
}

function sangoPushUndo(label, undoFn) {
  if (sangoUndoing || sangoSuppressUndoDepth > 0 || typeof undoFn !== 'function') return;
  const curAcct = typeof activeClientAccountId !== 'undefined' ? String(activeClientAccountId || '') : '';
  if (sangoUndoAcct && sangoUndoAcct !== curAcct) {
    sangoUndoStack = [];
  }
  sangoUndoAcct = curAcct;
  sangoUndoStack.push({
    label: String(label || 'action'),
    undo: undoFn,
    acct: curAcct,
    ts: Date.now(),
  });
  if (sangoUndoStack.length > SANGO_UNDO_MAX) {
    sangoUndoStack.splice(0, sangoUndoStack.length - SANGO_UNDO_MAX);
  }
}

function sangoRegisterCardUndo(cardId, label, extraCleanup = null) {
  const cid = String(cardId || '').trim();
  if (!cid) return;
  sangoPushUndo(label || 'Create card', async () => {
    try {
      await api(`/api/cards/${encodeURIComponent(cid)}`, { method: 'DELETE' });
    } catch {}
    if (typeof mingoCards !== 'undefined' && Array.isArray(mingoCards)) {
      mingoCards = mingoCards.filter(c => c && c.id !== cid);
    }
    if (typeof rebuildMinedSentenceMap === 'function') rebuildMinedSentenceMap();
    if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(false);
    if (typeof extraCleanup === 'function') {
      try { extraCleanup(); } catch {}
    }
    if (typeof curTab !== 'undefined' && curTab === 'cards' && typeof renderCardsStudio === 'function') {
      renderCardsStudio(false);
    }
  });
}

async function sangoPerformUndo() {
  if (sangoUndoing) return false;
  const curAcct = typeof activeClientAccountId !== 'undefined' ? String(activeClientAccountId || '') : '';
  while (sangoUndoStack.length && sangoUndoStack[sangoUndoStack.length - 1].acct !== curAcct) {
    sangoUndoStack.pop();
  }
  const entry = sangoUndoStack.pop();
  if (!entry) {
    if (typeof toast === 'function') toast('Nothing to undo');
    return false;
  }
  sangoUndoing = true;
  try {
    await entry.undo();
    if (typeof toast === 'function') toast(`Undid: ${entry.label}`);
    return true;
  } catch (err) {
    console.warn('sangoPerformUndo failed', err);
    if (typeof toast === 'function') toast('Could not undo last action');
    return false;
  } finally {
    sangoUndoing = false;
  }
}

if (!window._sangoGlobalUndoBound) {
  window._sangoGlobalUndoBound = true;
  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
    if ((e.key || '').toLowerCase() !== 'z' && e.code !== 'KeyZ') return;
    const ae = document.activeElement;
    if (ae) {
      const tag = (ae.tagName || '').toUpperCase();
      if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && !ae.readOnly && !ae.disabled) return;
      if (ae.isContentEditable) return;
    }
    // If actively reviewing Anki cards (and no newer global undo entry), undo the last Anki review via guiUndo!
    const ankiPane = document.getElementById('v-anki');
    const ankiVisible = !!(ankiPane && !ankiPane.hidden && ankiPane.offsetParent !== null);
    if (ankiVisible && typeof s2aState !== 'undefined' && s2aState && s2aState.mode === 'review' && !s2aState.busy && typeof s2aUndo === 'function' && !sangoUndoStack.length) {
      e.preventDefault();
      e.stopPropagation();
      s2aUndo();
      return;
    }
    if (!sangoUndoStack.length) return;
    e.preventDefault();
    e.stopPropagation();
    sangoPerformUndo();
  }, true);
}



