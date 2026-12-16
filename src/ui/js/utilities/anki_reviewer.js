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
  rwkv: {
    available: false,
    installed: false,
    fsrs_enabled: false,
    has_checkpoint: false,
    checkpoint_status: 'unknown',
    model: '',
    live_session: { active: false, deck_name: '- RWKV Live Session', source_deck_name: '', reviews_done: 0, remaining: null },
  },
  rwkvLive: false,
  rwkvSourceDeck: '',
  rwkvSummary: null,
  rwkvSyncInFlight: false,
  rwkvLastFullSyncMs: 0,
  rwkvLastLightSyncMs: 0,
  rwkvPendingCardIds: new Set(),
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

const S2A_TRANS_FIELD_NAMES = [
  'SentenceTranslation',
  'Sentence Translation',
  'SentenceEnglish',
  'Sentence English',
  'Sentence-English',
  'Sentence_Translation',
  'SentenceMeaning',
  'Sentence Meaning',
  'Translation',
  'EnglishSentence',
  'English Sentence',
];

function s2aCleanFieldHtmlText(raw) {
  return String(raw || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function s2aExtractSentenceTranslation(card) {
  if (!card || !card.fields || typeof card.fields !== 'object') return '';
  const entries = Object.entries(card.fields);
  for (const name of S2A_TRANS_FIELD_NAMES) {
    const hit = entries.find(([k]) => k.toLowerCase() === name.toLowerCase());
    if (!hit) continue;
    const raw = String(hit[1]?.value || '').trim();
    if (!raw) continue;
    if (s2aCleanFieldHtmlText(raw)) return raw;
  }
  return '';
}

function s2aBuildTransToggleHtml(transHtml, extraCls = '') {
  const cls = extraCls ? `sg-trans-toggle ${extraCls}` : 'sg-trans-toggle';
  return `<details class="${cls}"><summary class="sg-trans-eye" title="Show/hide sentence translation (T)" aria-label="Toggle sentence translation"><span class="sg-eye-ic sg-eye-off" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg></span><span class="sg-eye-ic sg-eye-on" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg></span><span class="sg-trans-lbl">Translation</span></summary><div class="sg-trans-body">${transHtml}</div></details>`;
}

function s2aSanitizeCss(cssText) {
  return String(cssText || '')
    .replace(/<\/style/gi, '')
    .replace(/@import\b[^;]*(?:;|$)/gi, '')
    .replace(/expression\s*\(/gi, 'blocked(')
    .replace(/-moz-binding\s*:/gi, 'blocked:')
    .replace(/behavior\s*:/gi, 'blocked:')
    .replace(/(?:javascript|vbscript)\s*:/gi, 'blocked:')
    .replace(/data\s*:\s*(?:text\/html|application\/xhtml|image\/svg\+xml)/gi, 'blocked:');
}

function s2aIsDangerousUrl(rawVal) {
  const decoded = String(rawVal || '')
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);?/g, (_m, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/[\u0000-\u0020]+/g, '')
    .toLowerCase();
  return /^(?:javascript|vbscript|file):/.test(decoded)
    || /^data:(?:text\/html|application\/xhtml|image\/svg\+xml)/.test(decoded);
}

const S2A_SCRIPT_BLOCK_RE = /<script\b[^>]*>[\s\S]*?(?:<\/script\s*>|$)/gi;
const S2A_PAIRED_BLOCKED_TAGS_RE = /<(iframe|object|applet|frameset|foreignobject)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const S2A_BLOCKED_SINGLE_TAGS_RE = /<\/?(?:script|iframe|object|embed|applet|base|meta|link|frame|frameset|foreignobject)\b[^>]*>/gi;
const S2A_URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'poster', 'data', 'background']);

function s2aSanitizeTagAttrs(tagStr) {
  return tagStr.replace(
    /^<([a-zA-Z][a-zA-Z0-9:-]*)(\s[\s\S]*?)?(\/?)>$/,
    (_full, tagName, attrBlob, selfClose) => {
      if (!attrBlob) return `<${tagName}${selfClose}>`;
      const kept = [];
      const attrRe = /([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
      let m;
      while ((m = attrRe.exec(attrBlob)) !== null) {
        const rawName = m[1];
        const name = rawName.toLowerCase();
        if (/^on/.test(name) || name === 'srcdoc' || name === 'action' || name === 'formaction') {
          continue;
        }
        const hasVal = m[2] !== undefined || m[3] !== undefined || m[4] !== undefined;
        if (!hasVal) {
          kept.push(rawName);
          continue;
        }
        let val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
        if (name === 'style') {
          val = s2aSanitizeCss(val);
        } else if (S2A_URL_ATTRS.has(name) && s2aIsDangerousUrl(val)) {
          continue;
        }
        const escapedVal = String(val).replace(/"/g, '&quot;');
        kept.push(`${rawName}="${escapedVal}"`);
      }
      const attrsOut = kept.length ? ` ${kept.join(' ')}` : '';
      return `<${tagName}${attrsOut}${selfClose}>`;
    }
  );
}

function s2aSanitizeAnkiHtml(html) {
  let out = String(html || '');
  // 1. Pre-strip dangerous executable / container / navigation-hijack tags before DOM parsing
  let prev;
  do {
    prev = out;
    out = out
      .replace(S2A_SCRIPT_BLOCK_RE, '')
      .replace(S2A_PAIRED_BLOCKED_TAGS_RE, '')
      .replace(S2A_BLOCKED_SINGLE_TAGS_RE, '');
  } while (out !== prev);

  // Sanitize CSS inside <style> blocks
  out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_m, open, css, close) => {
    return `${s2aSanitizeTagAttrs(open)}${s2aSanitizeCss(css)}${close}`;
  });

  // 2. Authoritative DOMParser pass in browser environments (inert document: zero script execution or network loads)
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(`<!doctype html><html><head></head><body>${out}</body></html>`, 'text/html');
      const blockedSel = 'script, iframe, object, embed, applet, base, meta, link, frame, frameset, foreignobject';
      doc.body.querySelectorAll(blockedSel).forEach(el => el.remove());
      doc.body.querySelectorAll('*').forEach(el => {
        const tag = (el.tagName || '').toLowerCase();
        if (tag === 'style') {
          el.textContent = s2aSanitizeCss(el.textContent || '');
        }
        const attrs = Array.from(el.attributes || []);
        for (const attr of attrs) {
          const name = String(attr.name || '').toLowerCase();
          if (/^on/.test(name) || name === 'srcdoc' || name === 'action' || name === 'formaction') {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === 'style') {
            el.setAttribute(attr.name, s2aSanitizeCss(attr.value || ''));
            continue;
          }
          if (S2A_URL_ATTRS.has(name) && s2aIsDangerousUrl(attr.value || '')) {
            el.removeAttribute(attr.name);
          }
        }
      });
      return doc.body.innerHTML;
    } catch {
      // Fall through to pure attribute sanitizer below
    }
  }

  // 3. Deterministic pure sanitizer fallback (Node / non-DOM environments)
  return out.replace(/<[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*?)?\/?>/g, tag => s2aSanitizeTagAttrs(tag));
}

function s2aEnsureTransToggleHtml(html, card) {
  const src = String(html || '');
  // If the Anki card template already rendered <details class="sg-trans-toggle">, keep it untouched
  if (/<details\b[^>]*\bsg-trans-toggle\b/i.test(src)) return src;
  const rawTransHtml = s2aExtractSentenceTranslation(card);
  const transHtml = rawTransHtml ? s2aSanitizeAnkiHtml(rawTransHtml) : '';
  if (!transHtml) return src;

  const isSangoCard = /<div\b[^>]*class=["'][^"']*\bsg-(?:answer|sent|wrap)\b/i.test(src)
    || /sango/i.test(String(card?.modelName || ''));

  // On Sango cards whose template has not been upgraded yet, inject right inside .sg-answer (under .sg-sent)
  if (isSangoCard) {
    const answerOpenRe = /(<div\b[^>]*class=["'][^"']*\bsg-answer\b[^"']*["'][^>]*>)/i;
    if (answerOpenRe.test(src)) {
      return src.replace(answerOpenRe, `$1${s2aBuildTransToggleHtml(transHtml)}`);
    }
    const sentRe = /(<div\b[^>]*class=["'][^"']*\bsg-sent\b[^"']*["'][^>]*>[\s\S]*?<\/div>)/i;
    if (sentRe.test(src)) {
      return src.replace(sentRe, `$1${s2aBuildTransToggleHtml(transHtml, 's2a-trans-standalone')}`);
    }
    return `${src}${s2aBuildTransToggleHtml(transHtml, 's2a-trans-standalone')}`;
  }

  // On non-Sango decks, avoid duplicating a sentence translation the template already visibly prints
  const plainTrans = s2aCleanFieldHtmlText(transHtml).toLowerCase();
  if (plainTrans.length >= 3 && s2aCleanFieldHtmlText(src).toLowerCase().includes(plainTrans)) {
    return src;
  }

  const toggleHtml = s2aBuildTransToggleHtml(transHtml, 's2a-trans-standalone');
  const hrRe = /(<hr\b[^>]*id=["']?answer["']?[^>]*\/?>)/i;
  if (hrRe.test(src)) {
    return src.replace(hrRe, `$1${toggleHtml}`);
  }
  return `${src}${toggleHtml}`;
}

function s2aBuildCardIframeDoc(card, showAnswer) {
  const rawHtml = showAnswer ? (card.answer || card.question || '') : (card.question || '');
  let rewritten = s2aRewriteAnkiHtml(rawHtml, card);
  if (showAnswer) {
    rewritten = s2aEnsureTransToggleHtml(rewritten, card);
  }
  rewritten = s2aSanitizeAnkiHtml(rewritten);
  const isWashi = document.documentElement.dataset.theme === 'washi';
  const isRounded = document.documentElement.getAttribute('data-corners') === 'rounded';
  const cardOrd = Number(card.ord || 0) + 1;
  const bodyCls = isWashi
    ? `card card${cardOrd}`
    : `card card${cardOrd} nightMode night_mode`;

  // Exact Anki Desktop document structure (`<body class="card cardN nightMode"><div id="qa">...</div></body>`).
  // Critical scroll fix: override `.card { min-height: 100vh !important }` combined with padding so short cards NEVER
  // create phantom overflow scrollbars; only genuinely tall cards scroll!
  const qaPad = isRounded ? 'padding: 64px 0 92px;' : 'padding: 0;';
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; base-uri 'none';">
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
  /* Guaranteed SentenceTranslation eye visibility toggle styles (Dark Obsidian + Washi Paper) */
  .sg-trans-toggle { position: relative; z-index: 1; border-bottom: 1px solid rgba(255,255,255,.10); text-align: left; }
  .sg-trans-toggle:last-child { border-bottom: 0; }
  .sg-trans-toggle.s2a-trans-standalone {
    max-width: 660px; margin: 12px auto 0; border-radius: 14px; overflow: hidden;
    border: 1px solid rgba(255,255,255,.12);
    background: linear-gradient(168deg, rgba(31,20,44,.76) 0%, rgba(18,12,28,.82) 100%);
  }
  .sg-trans-eye {
    list-style: none; display: flex; align-items: center; gap: 8px;
    padding: 11px 24px; cursor: pointer; user-select: none;
    font-size: 12.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
    color: rgba(235,222,248,.68); transition: color .15s ease, background .15s ease;
    -webkit-tap-highlight-color: transparent;
  }
  .sg-trans-eye::-webkit-details-marker, .sg-trans-eye::marker { display: none; content: ""; }
  .sg-trans-eye:hover { color: #FFF7FA; background: rgba(255,255,255,.04); }
  .sg-eye-ic { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; flex: none; }
  .sg-eye-ic svg { width: 15px; height: 15px; display: block; }
  .sg-trans-toggle:not([open]) .sg-eye-on { display: none; }
  .sg-trans-toggle[open] .sg-eye-off { display: none; }
  .sg-trans-toggle[open] .sg-trans-eye { color: #FF94A8; }
  .sg-trans-body {
    padding: 12px 24px 15px; font-size: 17px; font-weight: 550; line-height: 1.55; color: #FFF7FA;
    background: linear-gradient(90deg, rgba(255,154,77,.14) 0%, rgba(244,43,94,.10) 55%, rgba(244,43,94,.02) 100%);
    border-left: 4px solid #FF5B79; border-top: 1px solid rgba(255,255,255,.08);
  }
  body:not(.nightMode):not(.night_mode) .sg-trans-toggle { border-bottom-color: rgba(28,25,23,.09); }
  body:not(.nightMode):not(.night_mode) .sg-trans-toggle.s2a-trans-standalone {
    border-color: rgba(28,25,23,.12);
    background: linear-gradient(165deg, rgba(255,255,255,.84) 0%, rgba(255,251,248,.76) 100%);
    box-shadow: 0 8px 22px rgba(180,68,94,.08);
  }
  body:not(.nightMode):not(.night_mode) .sg-trans-eye { color: #73657A; }
  body:not(.nightMode):not(.night_mode) .sg-trans-eye:hover { color: #18131A; background: rgba(28,25,23,.035); }
  body:not(.nightMode):not(.night_mode) .sg-trans-toggle[open] .sg-trans-eye { color: #E11D48; }
  body:not(.nightMode):not(.night_mode) .sg-trans-body {
    color: #18131A;
    background: linear-gradient(90deg, rgba(255,154,77,.16) 0%, rgba(244,43,94,.08) 60%, rgba(255,255,255,.10) 100%);
    border-left-color: #E11D48; border-top-color: rgba(28,25,23,.08);
  }
</style>
</head>
<body class="${bodyCls}">
<div id="qa">
${rewritten}
</div>
<style>
  /* Post-template guard: keep border-box & prevent 100vh+padding phantom scrollbar on short cards */
  html, body.card { min-height: 100% !important; height: auto !important; box-sizing: border-box !important; }
  #qa { ${qaPad} box-sizing: border-box; }
</style>
</body>
</html>`;
}

function s2aBindCardFrameListeners(frame) {
  if (!frame || frame._s2aBound) return;
  frame._s2aBound = true;
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    if (!doc) return;
    doc.addEventListener('click', (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest('[data-s2a-sound]') : null;
      if (btn) {
        ev.preventDefault();
        const file = btn.getAttribute('data-s2a-sound');
        if (file) s2aPlayAudioQueue([String(file)]);
      }
    });
    doc.addEventListener('keydown', (ev) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const tag = (ev.target && /** @type {HTMLElement} */ (ev.target).tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (ev.key === 't' || ev.key === 'T') {
        const det = doc.querySelector('details.sg-trans-toggle');
        if (det) {
          ev.preventDefault();
          /** @type {HTMLDetailsElement} */ (det).open = !(/** @type {HTMLDetailsElement} */ (det).open);
          return;
        }
      }
      if ([' ', 'Enter', '1', '2', '3', '4', 'r', 'R', 'z', 'Z', 'Escape'].includes(ev.key)) {
        ev.preventDefault();
        s2aHandleReviewKey(ev.key);
      }
    });
  });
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
    const rwkvReady = !!(s2aState.rwkv && s2aState.rwkv.available && s2aState.rwkv.installed && s2aState.rwkv.has_checkpoint);
    const rwkvWarm = !!(s2aState.rwkv && s2aState.rwkv.available && s2aState.rwkv.installed && !s2aState.rwkv.has_checkpoint && s2aState.rwkv.building_checkpoint);
    if (s2aState.connected && s2aState.mode === 'tunnel') {
      const hasUniRwkv = !!(s2aState.rwkvSummary && s2aState.rwkvSummary.has_data);
      lbl.textContent = hasUniRwkv
        ? `sango2anki · ${s2aState.agentName || 'Tunnel'} · RWKV`
        : `sango2anki · ${s2aState.agentName || 'Tunnel'}`;
    } else if (s2aState.connected && s2aState.mode === 'host-local') {
      lbl.textContent = rwkvReady
        ? 'sango2anki · RWKV'
        : (rwkvWarm ? 'sango2anki · RWKV warming…' : `sango2anki · Local ${s2aState.version || 'v6'}`);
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
  // Always hide RWKV4Anki's internal scratch deck from the user's deck list
  const visibleNodes = nodes.filter(n => n.full !== '- RWKV Live Session' && !s2aIsDeckIgnored(n.full));
  const ignoredList = [...s2aState.ignoredDecks].filter(d => d !== '- RWKV Live Session' && s2aState.decks.includes(d));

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

  if (crumb) {
    const baseName = s2aState.currentCard?.deckName || s2aState.activeDeck || 'Anki';
    crumb.textContent = s2aState.rwkvLive
      ? `RWKV · ${s2aState.rwkvSourceDeck || baseName}`
      : baseName;
  }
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
    frameShell.innerHTML = '<iframe id="s2a-card-frame" class="s2a-card-frame" sandbox="allow-same-origin" title="Anki Card"></iframe>';
    frame = /** @type {HTMLIFrameElement | null} */ ($('#s2a-card-frame'));
  }
  if (frame) {
    s2aBindCardFrameListeners(frame);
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

function s2aExtractWordForRwkv(ci) {
  if (!ci || !ci.fields) return '';
  if (typeof extractJpWordFromAnkiFields === 'function') {
    const customWord = (typeof getAnkiConfig === 'function' ? getAnkiConfig()?.field_map?.word : '') || '';
    const w = extractJpWordFromAnkiFields(ci.fields, customWord, ci.modelName || '', ci.deckName || '');
    if (w) return w;
  }
  const preferred = ['Word', 'Expression', 'Vocab', 'Vocabulary', 'Target', 'TargetWord', 'Front', '単語', '見出し語'];
  const entries = Object.entries(ci.fields);
  const pickField = (name) => {
    const f = entries.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return f ? String(f[1]?.value || '') : '';
  };
  let raw = '';
  for (const name of preferred) {
    const v = pickField(name);
    if (v && /[\u3040-\u30ff\u3400-\u9fff]/.test(v)) { raw = v; break; }
  }
  if (!raw) {
    const ordered = Object.values(ci.fields).sort((a, b) => Number(a?.order ?? 999) - Number(b?.order ?? 999));
    for (const f of ordered) {
      const v = String(f?.value || '');
      if (v && /[\u3040-\u30ff\u3400-\u9fff]/.test(v)) { raw = v; break; }
    }
  }
  if (!raw) return '';
  const cleaned = raw
    .replace(/\[sound:[^\]]+\]/gi, ' ')
    .replace(/<rt[^>]*>[\s\S]*?<\/rt>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  const m = cleaned.match(/[\u3040-\u30ff\u3400-\u9fff々〆ヶー]{1,20}/);
  return m ? m[0] : '';
}

async function s2aSyncUniversalRwkv(opts = {}) {
  if (!s2aState.connected || s2aState.rwkvSyncInFlight) return null;
  const light = !!opts.light;
  const force = !!opts.force;
  const now = Date.now();
  if (!force) {
    if (light && (now - s2aState.rwkvLastLightSyncMs) < 45000) return null;
    if (!light && (now - s2aState.rwkvLastFullSyncMs) < 300000) return null;
  }
  s2aState.rwkvSyncInFlight = true;
  try {
    const rawByDay = await s2aRpc('getNumCardsReviewedByDay', {}).catch(() => null);
    const reviewsByDay = Array.isArray(rawByDay)
      ? rawByDay
          .filter(row => Array.isArray(row) && row.length >= 2 && typeof row[0] === 'string')
          .slice(0, 30)
          .map(row => [String(row[0]).slice(0, 10), Math.max(0, Number(row[1]) || 0)])
      : [];

    /** @type {number[]} */
    let cardIds = [];
    if (Array.isArray(opts.cardIds) && opts.cardIds.length) {
      cardIds = opts.cardIds.map(Number).filter(n => Number.isFinite(n) && n > 0).slice(0, 60);
    } else if (!light) {
      const visibleDecks = (s2aState.decks || []).filter(
        d => d && d !== '- RWKV Live Session' && !s2aIsDeckIgnored(d)
      );
      if (visibleDecks.length) {
        const [recentIds, studiedIds] = await Promise.all([
          s2aRpc('findCards', { query: 'rated:30 -is:suspended' }).catch(() => []),
          s2aRpc('findCards', { query: '-is:new -is:suspended' }).catch(() => []),
        ]);
        const idSet = new Set();
        if (Array.isArray(recentIds)) {
          for (const id of recentIds) {
            if (idSet.size >= 500) break;
            idSet.add(Number(id));
          }
        }
        if (Array.isArray(studiedIds)) {
          for (const id of studiedIds) {
            if (idSet.size >= 500) break;
            idSet.add(Number(id));
          }
        }
        cardIds = [...idSet].filter(n => Number.isFinite(n) && n > 0);
      }
    }

    const cards = [];
    const lastRevMs = Number(opts.lastReviewedAtMs || 0);
    for (let i = 0; i < cardIds.length; i += 200) {
      const batch = cardIds.slice(i, i + 200);
      const infos = await s2aRpc('cardsInfo', { cards: batch }).catch(() => null);
      if (!Array.isArray(infos)) continue;
      for (const ci of infos) {
        if (!ci || (ci.deckName && s2aIsDeckIgnored(ci.deckName))) continue;
        const word = s2aExtractWordForRwkv(ci);
        if (!word) continue;
        /** @type {Record<string, any>} */
        const entry = {
          word,
          note_id: Number(ci.note) || 0,
          interval: Number(ci.interval) || 0,
          reps: Number(ci.reps) || 0,
          lapses: Number(ci.lapses) || 0,
          due: Number(ci.due) || 0,
        };
        if (lastRevMs > 0) entry.last_review_ms = lastRevMs;
        cards.push(entry);
      }
    }

    if (!reviewsByDay.length && !cards.length) return null;

    const res = await api('/api/anki/rwkv/sync-revlog', {
      method: 'POST',
      body: JSON.stringify({
        source: s2aState.mode === 'tunnel' ? 'sango2anki' : (s2aState.mode || 'sango2anki'),
        now_ms: Date.now(),
        reviews_by_day: reviewsByDay,
        cards,
      }),
    });
    if (res && res.ok) {
      s2aState.rwkvSummary = res.summary || res;
      const doneMs = Date.now();
      s2aState.rwkvLastLightSyncMs = doneMs;
      if (!light) s2aState.rwkvLastFullSyncMs = doneMs;
      s2aUpdateTopBarUI();
    }
    return res;
  } catch {
    return null;
  } finally {
    s2aState.rwkvSyncInFlight = false;
  }
}

async function s2aLoadRwkvStatus() {
  try {
    const [st, sum] = await Promise.all([
      api('/api/anki/rwkv/status').catch(() => null),
      api('/api/anki/rwkv/summary').catch(() => null),
    ]);
    if (sum && sum.ok) {
      s2aState.rwkvSummary = sum.summary || sum;
    }
    if (st && st.ok) {
      s2aState.rwkv = {
        available: !!st.available,
        installed: !!st.installed,
        fsrs_enabled: !!st.fsrs_enabled,
        has_checkpoint: !!st.has_checkpoint,
        building_checkpoint: !!st.building_checkpoint,
        checkpoint_status: String(st.checkpoint_status || 'unknown'),
        model: String(st.model || ''),
        live_session: st.live_session || { active: false, deck_name: '- RWKV Live Session', source_deck_name: '', reviews_done: 0, remaining: null },
      };
      s2aUpdateTopBarUI();
      return s2aState.rwkv;
    }
  } catch {}
  s2aState.rwkv.available = false;
  s2aUpdateTopBarUI();
  return s2aState.rwkv;
}

async function s2aStartDeck(deckName) {
  if (s2aState.busy) return;
  s2aState.busy = true;
  s2aState.rwkvLive = false;
  s2aState.rwkvSourceDeck = '';
  s2aState.activeDeck = deckName;
  s2aState.doneCount = 0;
  try {
    // Transparently use RWKV4Anki whenever available & ready — zero extra buttons!
    const rwkvReady = !!(s2aState.rwkv && s2aState.rwkv.available && s2aState.rwkv.installed && s2aState.rwkv.has_checkpoint);
    let startedWithRwkv = false;
    if (rwkvReady && deckName !== '- RWKV Live Session') {
      try {
        const res = await api('/api/anki/rwkv/start', {
          method: 'POST',
          body: JSON.stringify({ deck: deckName }),
        });
        if (res && res.ok && res.ready) {
          s2aState.rwkvLive = true;
          s2aState.rwkvSourceDeck = deckName;
          s2aState.activeDeck = (res.status?.live_session?.deck_name) || '- RWKV Live Session';
          startedWithRwkv = true;
        }
      } catch {}
    }
    if (!startedWithRwkv) {
      await s2aRpc('guiDeckReview', { name: deckName });
    }
    await s2aLoadCurrentCard();
  } catch (err) {
    toast(`Could not start Anki deck: ${err?.message || err}`);
    s2aState.rwkvLive = false;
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
  const answeredCardId = Number(s2aState.currentCard.cardId || 0);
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
      if (answeredCardId > 0) s2aState.rwkvPendingCardIds.add(answeredCardId);
    }
    await s2aLoadCurrentCard();
    // Quietly sync revlog & answered card state to Universal RWKV hub (owner & peers, non-blocking)
    if (ok !== false && (s2aState.rwkvPendingCardIds.size >= 3 || !s2aState.currentCard)) {
      const batchIds = [...s2aState.rwkvPendingCardIds];
      s2aState.rwkvPendingCardIds.clear();
      s2aSyncUniversalRwkv({
        light: true,
        force: !s2aState.currentCard,
        cardIds: batchIds,
        lastReviewedAtMs: Date.now(),
      }).catch(() => {});
    }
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
    if (s2aState.activeDeck && !s2aState.rwkvLive) {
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
  const wasRwkv = !!s2aState.rwkvLive;
  s2aState.activeDeck = null;
  s2aState.rwkvLive = false;
  s2aState.rwkvSourceDeck = '';
  s2aState.currentCard = null;
  s2aState.showAnswer = false;
  if (wasRwkv) {
    // Quietly tear down temporary `- RWKV Live Session` deck in background
    await api('/api/anki/rwkv/stop', { method: 'POST', body: '{}' }).catch(() => {});
  }
  await Promise.all([s2aLoadDecksAndStats(), s2aLoadRwkvStatus()]);
  s2aRenderDecksView();
  if (hadReps || s2aState.rwkvPendingCardIds.size > 0) {
    const batchIds = [...s2aState.rwkvPendingCardIds];
    s2aState.rwkvPendingCardIds.clear();
    s2aSyncUniversalRwkv({
      light: true,
      force: true,
      cardIds: batchIds,
      lastReviewedAtMs: Date.now(),
    }).catch(() => {});
  }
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
      if (typeof ankiUpgradeSangoModelIfNeeded === 'function') {
        ankiUpgradeSangoModelIfNeeded(false, s2aRpc).catch(() => {});
      }
      await Promise.all([s2aLoadDecksAndStats(), s2aLoadRwkvStatus()]);
      // Silent, throttled Universal RWKV sync for BOTH owner & remote sango2anki peers (zero buttons!)
      s2aSyncUniversalRwkv({ light: false, force: !!force }).catch(() => {});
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
  if ((key === 't' || key === 'T') && s2aState.showAnswer) {
    const frame = /** @type {HTMLIFrameElement | null} */ ($('#s2a-card-frame'));
    const det = frame?.contentDocument?.querySelector('details.sg-trans-toggle');
    if (det) {
      /** @type {HTMLDetailsElement} */ (det).open = !(/** @type {HTMLDetailsElement} */ (det).open);
      return true;
    }
    return false;
  }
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

  document.addEventListener('keydown', (ev) => {
    if (curTab !== 'anki' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const tag = (ev.target && /** @type {HTMLElement} */ (ev.target).tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if (s2aHandleReviewKey(ev.key)) ev.preventDefault();
  });

  // Live Dark Obsidian <-> Washi Paper & corner-mode sync inside active Anki card iframe
  if (typeof MutationObserver !== 'undefined') {
    const themeObs = new MutationObserver(() => {
      const frame = /** @type {HTMLIFrameElement | null} */ ($('#s2a-card-frame'));
      const doc = frame?.contentDocument;
      if (!doc || !doc.body) return;
      const isWashi = document.documentElement.dataset.theme === 'washi';
      doc.body.classList.toggle('nightMode', !isWashi);
      doc.body.classList.toggle('night_mode', !isWashi);
      const qa = doc.getElementById('qa');
      if (qa) {
        const isRounded = document.documentElement.getAttribute('data-corners') === 'rounded';
        qa.style.padding = isRounded ? '64px 0 92px' : '0';
      }
    });
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-corners'] });
  }
})();
