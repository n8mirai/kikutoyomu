import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function readUi(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return [...map.keys()][i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    _dump() { return Object.fromEntries(map.entries()); },
  };
}

function makeFakeElement(tag = 'div', id = '') {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  const qsCache = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    title: '',
    value: '',
    textContent: '',
    _innerHTML: '',
    get innerHTML() { return this._innerHTML; },
    set innerHTML(v) {
      this._innerHTML = String(v ?? '');
      qsCache.clear();
      if (this._innerHTML === '') this.children.length = 0;
    },
    srcdoc: '',
    hidden: false,
    disabled: false,
    open: false,
    offsetWidth: 100,
    offsetHeight: 100,
    width: 64,
    height: 36,
    readyState: 0,
    paused: true,
    ended: false,
    dataset: {},
    style: {
      setProperty(k, v) { this[k] = v; },
      removeProperty(k) { delete this[k]; },
    },
    getContext() {
      return { globalAlpha: 1, clearRect() {}, drawImage() {} };
    },
    get className() { return [...classes].join(' '); },
    set className(v) {
      classes.clear();
      String(v || '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
    },
    classList: {
      add(...cs) { cs.forEach(c => classes.add(c)); },
      remove(...cs) { cs.forEach(c => classes.delete(c)); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) { classes.delete(c); return false; }
          classes.add(c); return true;
        }
        if (force) classes.add(c); else classes.delete(c);
        return !!force;
      },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') this.id = String(v);
      if (k === 'class') this.className = String(v);
    },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const fns = [...(listeners.get(ev.type) || [])];
      for (const fn of fns) fn(ev);
    },
    querySelector(sel) {
      const mId = sel.match(/^#([\w-]+)$/);
      if (mId) {
        const hit = this._find(ch => ch.id === mId[1]);
        if (hit) return hit;
      }
      const mCls = sel.match(/^\.([\w-]+)$/);
      if (mCls) {
        const hit = this._find(ch => ch.classList.contains(mCls[1]));
        if (hit) return hit;
      }
      const mAttr = sel.match(/^\[([\w-]+)="([^"]+)"\]$/);
      if (mAttr) {
        const hit = this._find(ch => ch.getAttribute(mAttr[1]) === mAttr[2]);
        if (hit) return hit;
      }
      if (qsCache.has(sel)) return qsCache.get(sel);
      if (this._innerHTML) {
        const needle = mCls ? mCls[1] : (mAttr ? `${mAttr[1]}="${mAttr[2]}"` : (mId ? `id="${mId[1]}"` : ''));
        if (needle && this._innerHTML.includes(needle)) {
          const stub = makeFakeElement('div');
          if (mCls) stub.classList.add(mCls[1]);
          if (mAttr) stub.setAttribute(mAttr[1], mAttr[2]);
          if (mId) stub.id = mId[1];
          qsCache.set(sel, stub);
          return stub;
        }
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (sel.startsWith('.') && ch.classList.contains(sel.slice(1))) out.push(ch);
          else if (sel.startsWith('#') && ch.id === sel.slice(1)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
    _find(pred) {
      for (const ch of this.children) {
        if (pred(ch)) return ch;
        const deeper = ch._find(pred);
        if (deeper) return deeper;
      }
      return null;
    },
    closest() { return null; },
    matches() { return false; },
    appendChild(ch) {
      ch.parentElement = this;
      this.children.push(ch);
      return ch;
    },
    insertBefore(ch, ref) {
      ch.parentElement = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, ch);
      else this.children.push(ch);
      return ch;
    },
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
    },
    children: [],
    parentElement: null,
    focus() {},
    getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 100, right: 100, bottom: 100 }; },
    _listeners: listeners,
  };
  return el;
}

function createSandbox(opts = {}) {
  const localStorage = makeStorage();
  const sessionStorage = makeStorage();
  const elements = new Map();
  const body = makeFakeElement('body');
  const docEl = makeFakeElement('html');

  const getEl = (sel) => {
    const id = sel.startsWith('#') ? sel.slice(1) : sel;
    if (elements.has(id)) return elements.get(id);
    const inBody = body._find(ch => ch.id === id);
    if (inBody) return inBody;
    if (opts.autoCreateElements !== false) {
      const el = makeFakeElement(id === 'audio' ? 'audio' : 'div', id);
      elements.set(id, el);
      return el;
    }
    return null;
  };

  const winListeners = new Map();
  const docListeners = new Map();
  const rafQueue = new Map();
  let nextRafId = 1;
  const timers = new Map();
  let nextTimerId = 1;
  const beacons = [];
  const toasts = [];
  const audioPlayed = [];
  let nowMs = opts.initialNowMs || 1_700_000_000_000;

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(nowMs);
      else super(...args);
    }
    static now() { return nowMs; }
  }

  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.currentTime = 0;
      audioPlayed.push(src);
    }
    pause() {}
    play() { return Promise.resolve(); }
  }

  const sandbox = {
    console,
    Math,
    Date: opts.fakeClock ? FakeDate : Date,
    JSON,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Error,
    TypeError,
    RegExp,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Symbol,
    URL,
    URLSearchParams,
    Audio: FakeAudio,
    Blob: class FakeBlob {
      constructor(parts, blobOpts = {}) {
        this.parts = parts;
        this.type = blobOpts.type || '';
      }
    },
    CustomEvent: class FakeCustomEvent {
      constructor(type, init = {}) { this.type = type; this.detail = init.detail; }
    },
    Element: class FakeElement {},
    CSS: { escape: (s) => String(s) },
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    parseFloat,
    isFinite,
    isNaN,
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval() { return nextTimerId++; },
    clearInterval() {},
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { rafQueue.delete(id); },
    performance: { now: () => nowMs },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    innerWidth: 1280,
    innerHeight: 760,
    location: { hostname: '127.0.0.1', origin: 'http://127.0.0.1:8787', pathname: '/', search: '', hash: '', href: 'http://127.0.0.1:8787/' },
    history: { replaceState() {}, pushState() {} },
    localStorage,
    sessionStorage,
    navigator: {
      sendBeacon(url, blob) {
        beacons.push({ url, body: blob?.parts ? blob.parts.join('') : String(blob || '') });
        return true;
      },
      userAgent: 'node-test',
    },
    document: {
      readyState: 'complete',
      hidden: false,
      visibilityState: 'visible',
      documentElement: docEl,
      body,
      activeElement: body,
      getElementById(id) { return getEl('#' + id); },
      querySelector(sel) {
        if (sel.startsWith('#') && !sel.includes(' ')) return getEl(sel);
        return body.querySelector(sel);
      },
      querySelectorAll(sel) { return body.querySelectorAll(sel); },
      createElement(tag) { return makeFakeElement(tag); },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = docListeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
      dispatchEvent(ev) {
        const fns = [...(docListeners.get(ev.type) || [])];
        for (const fn of fns) fn(ev);
      },
    },
    $: (sel) => (sel.startsWith('#') && !sel.includes(' ')) ? getEl(sel) : body.querySelector(sel),
    $$: () => [],
    esc: (s) => String(s ?? ''),
    toast: (msg) => { toasts.push(String(msg)); },
    api: opts.api || (async () => ({})),
    state: { active_account: { id: 'acct1' }, progress: {}, youtube: [] },
    activeClientAccountId: 'acct1',
    curTab: 'anki',
    appAudioMode: false,
    currentTrack: null,
    activeMediaSource: 'yt',
    popOpen: false,
    popAnchorEl: null,
    synData: null,
    synBeatIdx: -1,
    SUB_LINGER_SECS: 1.5,
    progressKey: (a, e) => `${a}/${e}`,
    getProgress: () => null,
    renderDock() {},
    setTab() {},
    updateEphemeralSynopsis() {},
    startBackendSession() {},
    stopBackendSession() {},
    applySavedVolumeToMedia() {},
    disableNativeVideoCaptions() {},
    _elements: elements,
    _winListeners: winListeners,
    _docListeners: docListeners,
    _rafQueue: rafQueue,
    _timers: timers,
    _beacons: beacons,
    _toasts: toasts,
    _audioPlayed: audioPlayed,
    _flushRaf() {
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, fn] of entries) fn(nowMs);
    },
    _flushTimers() {
      const entries = [...timers.entries()];
      timers.clear();
      for (const [, t] of entries) t.fn();
    },
    _advanceNow(ms) { nowMs += ms; return nowMs; },
    _getNow() { return nowMs; },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  };
  sandbox.removeEventListener = (type, fn) => {
    const arr = winListeners.get(type);
    if (!arr) return;
    const idx = arr.indexOf(fn);
    if (idx >= 0) arr.splice(idx, 1);
  };
  sandbox.dispatchEvent = (ev) => {
    const fns = [...(winListeners.get(ev.type) || [])];
    for (const fn of fns) fn(ev);
  };
  return vm.createContext(sandbox);
}

function loadScript(ctx, relPath) {
  vm.runInContext(readUi(relPath), ctx, { filename: relPath });
}

/* =========================================================================
   SEC-004: Anki Reviewer HTML Sanitization & Iframe Sandbox Isolation
   ========================================================================= */

test('SEC-004: s2aSanitizeAnkiHtml strips script/iframe/event-handlers/javascript: while preserving safe card markup', () => {
  const ctx = createSandbox();
  loadScript(ctx, 'src/ui/js/utilities/anki_reviewer.js');

  const hostile = [
    '<style>@import url("https://evil.example/a.css"); .card { color: red; width: expression(alert(1)); }</style>',
    '<div class="sg-sent" onclick="parent.document.title=\'pwned\'">',
    '<ruby>漢字<rt>かんじ</rt><rp>(</rp></ruby>',
    '</div>',
    '<script>parent.localStorage.clear();</script>',
    '<SCRIPT src="https://evil.example/x.js">alert(1)</SCRIPT>',
    '<img src="pic.jpg" onerror="fetch(\'/api/state\')" onmouseover=alert(2)>',
    '<a href="javascript:alert(3)" xlink:href="&#x6a;avascript:alert(4)">click</a>',
    '<a href="data:text/html,<script>alert(5)</script>">data-xss</a>',
    '<iframe src="https://evil.example/phish" srcdoc="<script>alert(6)</script>"></iframe>',
    '<object data="evil.swf"></object><embed src="evil.swf"><base href="https://evil.example/">',
    '<meta http-equiv="refresh" content="0;url=https://evil.example/">',
    '<form action="https://evil.example/steal"><button formaction="javascript:alert(7)">Go</button></form>',
    '<audio src="/api/anki/media/voice.mp3" controls></audio>',
  ].join('');

  const cleaned = ctx.s2aSanitizeAnkiHtml(hostile);

  assert.doesNotMatch(cleaned, /<script\b/i, 'must strip <script>');
  assert.doesNotMatch(cleaned, /<iframe\b/i, 'must strip <iframe>');
  assert.doesNotMatch(cleaned, /<object\b/i, 'must strip <object>');
  assert.doesNotMatch(cleaned, /<embed\b/i, 'must strip <embed>');
  assert.doesNotMatch(cleaned, /<base\b/i, 'must strip <base>');
  assert.doesNotMatch(cleaned, /<meta\b/i, 'must strip <meta>');
  assert.doesNotMatch(cleaned, /\bonerror\s*=/i, 'must strip onerror=');
  assert.doesNotMatch(cleaned, /\bonclick\s*=/i, 'must strip onclick=');
  assert.doesNotMatch(cleaned, /\bonmouseover\s*=/i, 'must strip onmouseover=');
  assert.doesNotMatch(cleaned, /javascript\s*:/i, 'must strip javascript: URLs');
  assert.doesNotMatch(cleaned, /data\s*:\s*text\/html/i, 'must strip data:text/html URLs');
  assert.doesNotMatch(cleaned, /\bformaction\s*=/i, 'must strip formaction=');
  assert.doesNotMatch(cleaned, /\baction\s*=/i, 'must strip form action=');
  assert.doesNotMatch(cleaned, /@import\b/i, 'must strip CSS @import');
  assert.doesNotMatch(cleaned, /expression\s*\(/i, 'must strip CSS expression()');

  // Safe Anki formatting must remain intact
  assert.match(cleaned, /<ruby>漢字<rt>かんじ<\/rt><rp>\(<\/rp><\/ruby>/);
  assert.match(cleaned, /<div class="sg-sent">/);
  assert.match(cleaned, /<img src="pic\.jpg">/);
  assert.match(cleaned, /<audio src="\/api\/anki\/media\/voice\.mp3" controls>/);
  assert.match(cleaned, /\.card\s*\{\s*color:\s*red;/);
});

test('SEC-004: rendered Anki iframe never combines allow-scripts + allow-same-origin and enforces CSP script-src none', () => {
  const ctx = createSandbox({ autoCreateElements: true });
  loadScript(ctx, 'src/ui/js/utilities/anki_reviewer.js');

  const card = {
    cardId: 42,
    ord: 0,
    deckName: 'Core2k',
    modelName: 'Sango',
    question: '<div class="sg-sent">猫[sound:neko.mp3]</div><script>parent.document.body.innerHTML="xss"</script><img src="cat.png" onerror="alert(1)">',
    answer: '<div class="sg-answer"><div class="sg-sent">猫</div></div><iframe src="javascript:alert(2)"></iframe>',
    fields: {
      SentenceTranslation: { value: 'A cat <script>alert(9)</script><img src=x onerror=alert(10)>', order: 1 },
    },
    buttons: [1, 2, 3, 4],
  };

  const docHtml = ctx.s2aBuildCardIframeDoc(card, true);
  assert.match(
    docHtml,
    /<meta\s+http-equiv="Content-Security-Policy"\s+content="script-src 'none'; object-src 'none'; base-uri 'none';">/i,
    'srcdoc must enforce script-src none CSP'
  );
  assert.doesNotMatch(docHtml, /<script\b/i, 'srcdoc must contain zero <script> tags');
  assert.doesNotMatch(docHtml, /\bonerror\s*=/i, 'srcdoc must strip onerror from both card HTML and SentenceTranslation');
  assert.doesNotMatch(docHtml, /<iframe\b/i, 'srcdoc must strip nested iframes');

  // Render active card and inspect the injected iframe sandbox attribute in #s2a-frame-shell
  const frameShell = ctx.$('#s2a-frame-shell');
  const createdFrame = makeFakeElement('iframe', 's2a-card-frame');
  // Intercept innerHTML assignment on frameShell so $('#s2a-card-frame') resolves ONLY after render creates it
  let shellHtml = '';
  let frameCreated = false;
  Object.defineProperty(frameShell, 'innerHTML', {
    get() { return shellHtml; },
    set(v) {
      shellHtml = String(v);
      const m = shellHtml.match(/<iframe\b([^>]*)>/i);
      if (m) {
        const sb = m[1].match(/\bsandbox="([^"]*)"/i);
        if (sb) createdFrame.setAttribute('sandbox', sb[1]);
        frameCreated = true;
        ctx._elements.set('s2a-card-frame', createdFrame);
      }
    },
  });
  const origDollar = ctx.$;
  ctx.$ = (sel) => {
    if (sel === '#s2a-card-frame' && !frameCreated) return null;
    return origDollar(sel);
  };
  ctx._elements.delete('s2a-card-frame');

  ctx._testCard = card;
  vm.runInContext(`
    s2aState.activeDeck = 'Core2k';
    s2aState.currentCard = globalThis._testCard;
    s2aState.showAnswer = false;
    s2aRenderActiveCard();
  `, ctx);

  const sandboxAttr = createdFrame.getAttribute('sandbox') || '';
  const tokens = sandboxAttr.split(/\s+/).filter(Boolean);
  assert.ok(!(tokens.includes('allow-scripts') && tokens.includes('allow-same-origin')), 'sandbox must NEVER combine allow-scripts and allow-same-origin');
  assert.ok(!tokens.includes('allow-scripts'), 'sandbox must NOT include allow-scripts');
  assert.ok(tokens.includes('allow-same-origin'), 'sandbox should preserve allow-same-origin for parent DOM & media access');

  // Verify parent-side load listener handles replay click directly without iframe scripts
  const fakeDoc = makeFakeElement('document');
  createdFrame.contentDocument = fakeDoc;
  createdFrame.dispatchEvent({ type: 'load' });

  const fakeBtn = makeFakeElement('a');
  fakeBtn.setAttribute('data-s2a-sound', 'neko.mp3');
  fakeBtn.closest = (sel) => (sel === '[data-s2a-sound]' ? fakeBtn : null);
  let prevented = false;
  fakeDoc.dispatchEvent({
    type: 'click',
    target: fakeBtn,
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.ok(ctx._audioPlayed.some(src => src.includes('/api/anki/media/neko.mp3')), 'parent load listener must play audio on sound click');
});

/* =========================================================================
   UI-001: SangOS Seam Drag & Smart-Snap Cleanup on Blur / Visibility Loss
   ========================================================================= */

test('UI-001: SangOS seam drag restores origRatio, hides resize veil, clears body classes on blur & visibilitychange, and is idempotent', () => {
  const ctx = createSandbox({ autoCreateElements: true });
  ctx.localStorage.setItem('sango.sangos.v1', JSON.stringify({
    enabled: true,
    activePreset: 2,
    dockEdge: 'bottom',
    focusMode: false,
  }));
  loadScript(ctx, 'src/ui/js/features/sangos_desk.js');
  // Flush the 40ms startup init timer
  ctx._flushTimers();

  assert.ok(ctx.SangOS, 'SangOS API must be mounted');
  if (!ctx.SangOS.isOn()) ctx.SangOS.toggleEnabled(true);
  ctx.SangOS.switchPreset(2, false);

  const initialState = ctx.SangOS.getState();
  assert.equal(initialState.tree.type, 'split', 'preset 2 must have a root split');
  const origRatio = initialState.tree.ratio;

  const seamsLayer = ctx.document.getElementById('sangos-seams-layer');
  const resizeLayer = ctx.document.getElementById('sangos-resize-layer');
  assert.ok(seamsLayer && seamsLayer.children.length > 0, 'at least one seam element must be rendered');
  const seamEl = seamsLayer.children[0];

  // --- Scenario A: window blur mid-drag ---
  seamEl.dispatchEvent({ type: 'pointerdown', clientX: 640, clientY: 380, preventDefault() {} });
  assert.equal(ctx.document.body.classList.contains('sangos-resizing'), true);
  assert.equal(ctx.document.body.classList.contains('sangos-suppress-dock'), true);
  assert.equal(seamEl.classList.contains('dragging'), true);
  assert.equal(resizeLayer.hidden, false);
  assert.equal(resizeLayer.classList.contains('active'), true);

  // Move pointer to shift draft ratio far from origRatio and flush RAF
  ctx.dispatchEvent({ type: 'pointermove', clientX: 980, clientY: 380 });
  ctx._flushRaf();
  assert.notEqual(ctx.SangOS.getState().tree.ratio, origRatio, 'ratio should transiently update during drag');

  // Fire window blur -> must revert ratio, hide veil immediately, clear classes, detach listeners
  ctx.dispatchEvent({ type: 'blur' });

  assert.equal(ctx.SangOS.getState().tree.ratio, origRatio, 'window blur must restore origRatio');
  assert.equal(resizeLayer.hidden, true, 'window blur must immediately hide resize veil');
  assert.equal(resizeLayer.classList.contains('active'), false, 'resize veil active class must be removed');
  assert.equal(ctx.document.body.classList.contains('sangos-resizing'), false, 'sangos-resizing must be removed');
  assert.equal(ctx.document.body.classList.contains('sangos-suppress-dock'), false, 'sangos-suppress-dock must be removed');
  assert.equal(seamEl.classList.contains('dragging'), false, 'dragging class must be removed');
  assert.equal((ctx._winListeners.get('pointermove') || []).length, 0, 'pointermove listener must be removed');
  assert.equal((ctx._docListeners.get('visibilitychange') || []).length, 0, 'visibilitychange listener must be removed');

  // Idempotency: firing blur / pointercancel / pointerup again does not alter ratio or throw
  ctx.dispatchEvent({ type: 'blur' });
  ctx.dispatchEvent({ type: 'pointercancel' });
  ctx.dispatchEvent({ type: 'pointerup' });
  assert.equal(ctx.SangOS.getState().tree.ratio, origRatio);

  // --- Scenario B: document visibilitychange (hidden) mid-drag with pending RAF ---
  const seamEl2 = seamsLayer.children[0];
  seamEl2.dispatchEvent({ type: 'pointerdown', clientX: 640, clientY: 380, preventDefault() {} });
  ctx.dispatchEvent({ type: 'pointermove', clientX: 320, clientY: 380 });
  // Intentionally do NOT flush RAF before visibilitychange: cleanup must cancel the queued RAF too!
  ctx.document.hidden = true;
  ctx.document.dispatchEvent({ type: 'visibilitychange' });
  ctx._flushRaf(); // Any cancelled RAF must NOT overwrite origRatio

  assert.equal(ctx.SangOS.getState().tree.ratio, origRatio, 'visibilitychange(hidden) must restore origRatio and cancel pending RAF');
  assert.equal(resizeLayer.hidden, true, 'visibilitychange(hidden) must immediately hide resize veil');
  assert.equal(ctx.document.body.classList.contains('sangos-resizing'), false);
  assert.equal(ctx.document.body.classList.contains('sangos-suppress-dock'), false);
  ctx.document.hidden = false;

  // --- Scenario C: normal pointerup commits the new ratio ---
  const seamEl3 = seamsLayer.children[0];
  seamEl3.dispatchEvent({ type: 'pointerdown', clientX: 640, clientY: 380, preventDefault() {} });
  ctx.dispatchEvent({ type: 'pointermove', clientX: 960, clientY: 380 });
  ctx.dispatchEvent({ type: 'pointerup' });
  assert.ok(Math.abs(ctx.SangOS.getState().tree.ratio - 0.75) < 0.02, 'pointerup must commit draftRatio');
  assert.equal(ctx.document.body.classList.contains('sangos-resizing'), false);
});

test('UI-001: SangOS whole-tile smart-snap drag & dock reorder clean up cleanly on blur and visibilitychange without committing', () => {
  const ctx = createSandbox({ autoCreateElements: true });
  loadScript(ctx, 'src/ui/js/features/sangos_desk.js');
  ctx._flushTimers();
  if (!ctx.SangOS.isOn()) ctx.SangOS.toggleEnabled(true);
  ctx.SangOS.switchPreset(2, false);

  const snapGhost = ctx.document.getElementById('sangos-snap-ghost');
  const chromeLayer = ctx.document.getElementById('sangos-chrome-layer');
  const stageSlot = chromeLayer.children.find(ch => ch.dataset.chromeAtom === 'stage');
  assert.ok(stageSlot, 'stage chrome slot must exist');
  const chromeBar = stageSlot.querySelector('.sangos-tile-chrome');
  assert.ok(chromeBar, 'tile chrome pill must exist');
  const stagePane = ctx.document.getElementById('sangos-atom-stage');
  assert.ok(stagePane, 'stage tile must exist');

  const treeBefore = JSON.stringify(ctx.SangOS.getState().tree);

  // 1) Whole-tile drag from tile chrome pill: lifts immediately at 0ms, moves whole tile, cleans up on visibilitychange
  chromeBar.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 200, clientY: 20, target: chromeBar, preventDefault() {} });
  assert.equal(chromeBar.classList.contains('is-grabbed'), true, 'tile chrome must grab at 0ms');
  assert.equal(stagePane.classList.contains('sangos-drag-source'), true, 'whole tile must lift at 0ms');
  ctx.dispatchEvent({ type: 'pointermove', clientX: 900, clientY: 300 });
  assert.equal(ctx.document.body.classList.contains('sangos-suppress-dock'), true);
  assert.ok(stagePane.style.transform.includes('translate3d'), 'whole tile must translate with pointer');

  ctx.document.hidden = true;
  ctx.document.dispatchEvent({ type: 'visibilitychange' });

  assert.equal(chromeBar.classList.contains('is-grabbed'), false, 'is-grabbed must clear on visibilitychange');
  assert.equal(stagePane.classList.contains('sangos-drag-source'), false, 'sangos-drag-source must clear on visibilitychange');
  assert.equal(stagePane.style.transform, '', 'tile transform must reset on visibilitychange');
  assert.equal(snapGhost.classList.contains('show'), false, 'snap ghost must hide on visibilitychange');
  assert.equal(ctx.document.body.classList.contains('sangos-suppress-dock'), false, 'suppress-dock must be removed');
  assert.equal(JSON.stringify(ctx.SangOS.getState().tree), treeBefore, 'cancelled smart-snap drag must NOT commit a drop');
  assert.equal((ctx._winListeners.get('pointermove') || []).length, 0);
  assert.equal((ctx._docListeners.get('visibilitychange') || []).length, 0);

  // Repeat whole-tile drag with window blur
  ctx.document.hidden = false;
  chromeBar.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 200, clientY: 20, target: chromeBar, preventDefault() {} });
  ctx.dispatchEvent({ type: 'pointermove', clientX: 850, clientY: 350 });
  ctx.dispatchEvent({ type: 'blur' });

  assert.equal(stagePane.classList.contains('sangos-drag-source'), false, 'sangos-drag-source must clear on blur');
  assert.equal(stagePane.style.transform, '', 'tile transform must reset on blur');
  assert.equal(snapGhost.classList.contains('show'), false, 'snap ghost must hide on blur');
  assert.equal(ctx.document.body.classList.contains('sangos-suppress-dock'), false);
  assert.equal(JSON.stringify(ctx.SangOS.getState().tree), treeBefore, 'blur-cancelled drag must NOT commit a drop');

  // 2) Sangoland Default Mode + Sculptural Bottom Dock invariants:
  //    - Sangoland is ON by default on desktop, dockEdge='bottom', bare wallpaper (null tree)
  //    - Profile PFP floats freely on the left OUTSIDE #sangos-dock (no box!)
  //    - #sangos-dock holds 3 pure daily immersion apps: Watch (Naruto swirl), Dictionary, Cards
  //    - #sangos-dock-side sits OUTSIDE #sangos-dock with stacked Preset (top) & Settings (bottom)
  //    - + splits an Empty tile, Dock click pours into Empty & always splits without overwriting
  const freshCtx = createSandbox({ autoCreateElements: true });
  loadScript(freshCtx, 'src/ui/js/features/sangos_desk.js');
  freshCtx._flushTimers();
  assert.equal(freshCtx.SangOS.isOn(), true, 'Sangoland must be enabled by default on desktop');
  assert.equal(freshCtx.SangOS.getState().dockEdge, 'bottom', 'Dock must default to bottom edge');
  assert.equal(freshCtx.SangOS.getState().tree, null, 'Law A: fresh Sangoland must default to bare wallpaper (null tree)');
  assert.equal(freshCtx.document.body.classList.contains('sangos-desktop-empty'), true, 'body must carry sangos-desktop-empty on 0 windows');

  const fZone = freshCtx.document.getElementById('sangos-dock-zone');
  const fCluster = fZone.querySelector('#sangos-dock-cluster');
  const fDock = fZone.querySelector('#sangos-dock');
  assert.equal(fDock.querySelector('#sangos-dock-hover'), null, 'single-box dock must not render #sangos-dock-hover');
  const fPfp = fCluster.children.find(ch => ch.id === 'sangos-dock-pfp');
  assert.ok(fPfp && fCluster.children[0] === fPfp, 'free circular Profile PFP must sit on the left OUTSIDE #sangos-dock');
  const fCore = fDock.querySelector('.sangos-dock-core');
  assert.deepEqual(fCore.children.map(ch => ch.dataset.dockAtom), ['stage', 'books', 'cards'], 'dock pill must hold the 3 core daily immersion apps');

  const fSide = fCluster.children.find(ch => ch.id === 'sangos-dock-side');
  assert.ok(fSide, 'stacked side boxes container must sit OUTSIDE #sangos-dock');
  assert.deepEqual(fSide.children.map(ch => ch.id), ['sangos-dock-presets', 'sangos-dock-settings'], 'side stack must be Preset on top, Settings on bottom');
  const presetBtn = fSide.children[0];
  presetBtn.dispatchEvent({ type: 'click', preventDefault() {} });
  assert.equal(freshCtx.SangOS.getState().activePreset, 1, 'clicking Presets from bare desktop loads Preset 1');
  assert.ok(freshCtx.SangOS.getState().tree !== null, 'Preset 1 must open tiles');
  freshCtx.SangOS.switchPreset(0);
  assert.equal(freshCtx.SangOS.getState().tree, null, 'switching to Preset 0 returns to Bare Desktop');

  // Dock click 1 -> opens full screen; + button -> splits a real Empty launcher tile; Dock click 2 -> pours into Empty!
  const watchBtn = fCore.children.find(ch => ch.dataset.dockAtom === 'stage');
  const booksBtn = fCore.children.find(ch => ch.dataset.dockAtom === 'books');
  const cardsBtn = fCore.children.find(ch => ch.dataset.dockAtom === 'cards');
  watchBtn.dispatchEvent({ type: 'click', shiftKey: false, preventDefault() {} });
  assert.equal(freshCtx.SangOS.getState().tree?.atom, 'stage', 'first dock click opens Watch full screen');

  const watchSlot = freshCtx.document.getElementById('sangos-chrome-layer').children.find(ch => ch.dataset.chromeAtom === 'stage');
  const plusBtn = watchSlot.querySelector('.sangos-tile-chrome').querySelector('.split-new-btn');
  plusBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
  assert.ok(String(freshCtx.SangOS.getState().focusedAtom).startsWith('launcher:'), '+ button must split and focus a real Empty launcher tile');

  booksBtn.dispatchEvent({ type: 'click', shiftKey: false, preventDefault() {} });
  assert.equal(freshCtx.SangOS.getState().focusedAtom, 'books', 'clicking Dock icon pours into focused Empty launcher tile');
  cardsBtn.dispatchEvent({ type: 'click', shiftKey: false, preventDefault() {} });
  const openJson = JSON.stringify(freshCtx.SangOS.getState().tree);
  assert.ok(openJson.includes('"stage"') && openJson.includes('"books"') && openJson.includes('"cards"'), 'Law A: 3rd Dock click must Dwindle-split alongside, never silently overwrite');
  freshCtx.SangOS.setCardsMode('anki');
  assert.equal(freshCtx.SangOS.getState().cardsMode, 'anki', 'unified Cards tile switches cleanly to Anki Reps mode');

  // Dock icon free-floating drag cleanup on blur
  const dockZone = ctx.document.getElementById('sangos-dock-zone');
  const dockEl = dockZone.querySelector('#sangos-dock');
  const coreWrap = dockEl.querySelector('.sangos-dock-core');
  assert.ok(coreWrap, 'dock core reorder container must exist');
  const dockBtn = coreWrap.children.find(ch => ch.classList.contains('sangos-dock-btn'));
  assert.ok(dockBtn, 'reorderable dock button must exist');
  const origOrder = coreWrap.children.map(ch => ch.dataset.dockAtom);

  dockBtn.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 30, clientY: 120, preventDefault() {} });
  ctx.dispatchEvent({ type: 'pointermove', clientX: 380, clientY: 260 });
  assert.equal(dockBtn.classList.contains('is-reordering'), true, 'dock icon must enter reordering state');
  assert.equal(dockBtn.classList.contains('is-drag-placeholder'), true, 'dock slot must become placeholder while icon floats');
  assert.equal(dockEl.classList.contains('is-reordering'), true, 'dock container must enter reordering state');
  assert.ok(ctx.document.body.children.some(el => el.classList && el.classList.contains('sangos-dock-floater')), 'free-floating icon must attach to body');
  ctx.dispatchEvent({ type: 'blur' });

  assert.equal(dockBtn.classList.contains('is-reordering'), false, 'dock icon reordering must clear on blur');
  assert.equal(dockBtn.classList.contains('is-drag-placeholder'), false, 'dock placeholder must clear on blur');
  assert.equal(dockEl.classList.contains('is-reordering'), false, 'dock container reordering must clear on blur');
  assert.equal(ctx.document.body.children.some(el => el.classList && el.classList.contains('sangos-dock-floater')), false, 'floater must be removed cleanly on blur');
  assert.deepEqual(coreWrap.children.map(ch => ch.dataset.dockAtom), origOrder, 'cancelled dock reorder must restore original order');
  assert.equal((ctx._winListeners.get('pointermove') || []).length, 0);
});

/* =========================================================================
   UI-002: ImmersionTube Completion Latch & Watched-Time Threshold
   ========================================================================= */

test('UI-002: seeking 0 -> 95/100s yields 0 completions; real watch + duplicate saves yield 1; genuine replay yields 2', async () => {
  const progressCalls = [];
  const serverProgress = {};

  const ctx = createSandbox({
    fakeClock: true,
    initialNowMs: 1_700_000_000_000,
    api: async (url, init = {}) => {
      if (url === '/api/progress') {
        const body = JSON.parse(init.body || '{}');
        progressCalls.push(body);
        const key = `${body.anime_id}/${body.episode_id}`;
        const prev = serverProgress[key] || { position_secs: 0, duration_secs: body.duration_secs, completions: 0 };
        const next = {
          position_secs: body.position_secs,
          duration_secs: body.duration_secs || prev.duration_secs,
          completions: prev.completions + (body.completed ? 1 : 0),
          last_played_at: '2026-01-01T00:00:00Z',
        };
        serverProgress[key] = next;
        return { key, progress: next };
      }
      return {};
    },
  });

  loadScript(ctx, 'src/ui/js/utilities/youtube_player.js');

  let curPos = 0;
  let curDur = 100;
  let curState = 1; // 1 = playing, 2 = paused, 0 = ended
  const fakePlayer = {
    getCurrentTime: () => curPos,
    getDuration: () => curDur,
    getPlayerState: () => curState,
    seekTo(sec) { curPos = sec; },
    playVideo() { curState = 1; },
    pauseVideo() { curState = 2; },
  };

  vm.runInContext(`
    ytCurrentVideo = { id: 'vid100', duration_secs: 100 };
    resetYtPlaySession('vid100');
  `, ctx);
  ctx.ytPlayer = fakePlayer;
  vm.runInContext(`ytPlayer = globalThis.ytPlayer;`, ctx);

  // 1) Seek straight from 0s -> 95/100s without real playback ticks
  curPos = 0;
  ctx.trackYtWatchTick(ctx._getNow());
  vm.runInContext('ytAdapter.seek(95);', ctx);
  ctx._advanceNow(1000);
  ctx.trackYtWatchTick(ctx._getNow());
  await ctx.saveYtProgress(false, false);
  curPos = 100;
  curState = 0;
  await ctx.saveYtProgress(true, false);

  assert.equal(ctx.state.progress['yt/vid100']?.completions || 0, 0, 'seeking 0 -> 95/100s must record 0 completions');
  assert.ok(progressCalls.every(c => c.completed === false), 'no completion payload should be sent after pure seek');

  // 2) Real continuous watch for 40 seconds, then multiple near-end/ended saveYtProgress calls
  curState = 1;
  curPos = 0;
  ctx.resetYtPlaySession('vid100');
  for (let s = 0; s <= 40; s++) {
    curPos = s;
    ctx.trackYtWatchTick(ctx._getNow());
    ctx._advanceNow(1000);
  }
  // Reach near-end (95s) and fire duplicate saves (interval + pause + ended)
  curPos = 95;
  await ctx.saveYtProgress(false, false);
  curPos = 97;
  curState = 2;
  await ctx.saveYtProgress(false, false);
  curPos = 100;
  curState = 0;
  await ctx.saveYtProgress(true, false);

  const completedCallsAfterFirst = progressCalls.filter(c => c.completed === true);
  assert.equal(completedCallsAfterFirst.length, 1, 'duplicate near-end saves must count as exactly 1 completion');
  assert.equal(ctx.state.progress['yt/vid100'].completions, 1);
  assert.ok(
    typeof completedCallsAfterFirst[0].completion_key === 'string' && completedCallsAfterFirst[0].completion_key.startsWith('vid100:'),
    'completion payload must include a per-session completion_key'
  );

  // 3) Genuine replay from near start (pos = 1s < 15s) -> watch 35s -> near end => 2nd completion with distinct key
  curState = 1;
  curPos = 1;
  ctx.trackYtWatchTick(ctx._getNow()); // triggers replay reset!
  for (let s = 2; s <= 37; s++) {
    ctx._advanceNow(1000);
    curPos = s;
    ctx.trackYtWatchTick(ctx._getNow());
  }
  curPos = 96;
  await ctx.saveYtProgress(false, false);
  curPos = 100;
  curState = 0;
  await ctx.saveYtProgress(true, false);

  const completedCallsAfterReplay = progressCalls.filter(c => c.completed === true);
  assert.equal(completedCallsAfterReplay.length, 2, 'genuine replay must record 2nd completion without double-counting');
  assert.equal(ctx.state.progress['yt/vid100'].completions, 2);
  assert.notEqual(
    completedCallsAfterReplay[0].completion_key,
    completedCallsAfterReplay[1].completion_key,
    'replay must generate a fresh completion_key'
  );

  // 4) Short clip (< 60s) requires >= 60% watched before completing
  curDur = 30;
  curState = 1;
  curPos = 0;
  vm.runInContext(`
    ytCurrentVideo = { id: 'short30', duration_secs: 30 };
    resetYtPlaySession('short30');
  `, ctx);
  // Watch only 10s (< 18s required), then seek to 28s and end -> 0 completions
  for (let s = 0; s <= 10; s++) {
    curPos = s;
    ctx.trackYtWatchTick(ctx._getNow());
    ctx._advanceNow(1000);
  }
  vm.runInContext('ytAdapter.seek(28);', ctx);
  curPos = 30;
  curState = 0;
  await ctx.saveYtProgress(true, false);
  assert.equal(ctx.state.progress['yt/short30']?.completions || 0, 0, 'short clip with <60% watched must not complete');

  // Watch 20s (>= 18s required) and end -> 1 completion
  curState = 1;
  curPos = 0;
  ctx.resetYtPlaySession('short30');
  for (let s = 0; s <= 20; s++) {
    curPos = s;
    ctx.trackYtWatchTick(ctx._getNow());
    ctx._advanceNow(1000);
  }
  curPos = 29;
  await ctx.saveYtProgress(false, false);
  curPos = 30;
  curState = 0;
  await ctx.saveYtProgress(true, false);
  assert.equal(ctx.state.progress['yt/short30']?.completions, 1, 'short clip with >=60% watched completes once');
});
