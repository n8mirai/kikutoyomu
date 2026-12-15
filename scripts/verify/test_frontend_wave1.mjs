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
  return {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    checked: false,
    multiple: false,
    accept: '',
    paused: true,
    currentTime: 0,
    duration: 0,
    playbackRate: 1,
    volume: 1,
    muted: false,
    dataset: {},
    style: {
      setProperty() {},
      removeProperty() {},
    },
    className: '',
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
      if (k === 'multiple') this.multiple = true;
      if (k === 'accept') this.accept = String(v);
    },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === 'multiple') this.multiple = false;
    },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener() {},
    dispatchEvent(ev) {
      const fns = listeners.get(ev.type) || [];
      for (const fn of fns) fn(ev);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    matches() { return false; },
    appendChild(ch) { return ch; },
    insertBefore(ch) { return ch; },
    remove() {},
    children: [],
    parentElement: null,
    click() { this._clicked = (this._clicked || 0) + 1; },
    focus() {},
    select() {},
    pause() { this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); },
    getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 100, right: 100, bottom: 100 }; },
    _listeners: listeners,
  };
}

function createSandbox(opts = {}) {
  const localStorage = makeStorage();
  const sessionStorage = makeStorage();
  const elements = new Map();
  const getEl = (sel) => {
    const id = sel.startsWith('#') ? sel.slice(1) : sel;
    if (!elements.has(id)) {
      const tag = id === 'audio' ? 'audio' : (id.includes('inp') ? 'input' : 'div');
      elements.set(id, makeFakeElement(tag, id));
    }
    return elements.get(id);
  };
  const winListeners = new Map();
  const docListeners = new Map();
  const toasts = [];
  const beacons = [];
  const intervals = [];

  const sandbox = {
    console,
    Math,
    Date,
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
    Blob: class FakeBlob {
      constructor(parts, blobOpts = {}) {
        this.parts = parts;
        this.type = blobOpts.type || '';
      }
      text() { return Promise.resolve(this.parts.join('')); }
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
    setTimeout(fn, ms, ...args) {
      const t = setTimeout(fn, ms, ...args);
      if (t && typeof t.unref === 'function') t.unref();
      return t;
    },
    clearTimeout,
    setInterval(fn, ms) {
      const id = intervals.length + 1;
      intervals.push({ id, fn, ms });
      return id;
    },
    clearInterval() {},
    requestAnimationFrame(fn) { return setTimeout(() => fn(Date.now()), 0); },
    cancelAnimationFrame(id) { clearTimeout(id); },
    performance: { now: () => Date.now() },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    innerWidth: 1280,
    innerHeight: 760,
    getQueuedCards: () => [],
    location: { hostname: '127.0.0.1', pathname: '/', search: '', hash: '', href: 'http://127.0.0.1:8787/' },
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
    confirm: opts.confirm || (() => true),
    fetch: opts.fetch || (async () => ({ ok: true, status: 200, json: async () => ({}) })),
    document: {
      visibilityState: 'visible',
      documentElement: makeFakeElement('html'),
      body: makeFakeElement('body'),
      getElementById(id) { return getEl('#' + id); },
      querySelector(sel) {
        if (sel.startsWith('#') && !sel.includes(' ')) return getEl(sel);
        return null;
      },
      querySelectorAll() { return []; },
      createElement(tag) { return makeFakeElement(tag); },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
      removeEventListener() {},
    },
    $: (sel) => (sel.startsWith('#') && !sel.includes(' ')) ? getEl(sel) : null,
    $$: () => [],
    esc: (s) => String(s ?? ''),
    pad: (n) => String(n).padStart(2, '0'),
    fmtClock: (s) => String(s),
    fmtHuman: (s) => `${s}s`,
    renderAll() {},
    renderDock() {},
    renderHistoryView() {},
    renderAnimeView() {},
    refreshSeedStatus() {},
    renderCardDeckRail() {},
    renderCardsStudio() {},
    rebuildSubtitleFeed() {},
    updateEphemeralSynopsis() {},
    ensureSeriesFreq() {},
    closeDictPop() {},
    syncSettingsUI() {},
    renderAiMessages() {},
    loadState: async () => {},
    clearLocalMedia() {},
    clearYtMedia() {},
    beginEnginePendingOp() {},
    endEnginePendingOp() {},
    ytSessionRunning: false,
    ytCurrentVideo: null,
    ytAdapter: { isPlaying: () => false, getTime: () => 0, pause() {} },
    activeMediaSource: 'local',
    mingoCards: [],
    mingoCardsLoaded: true,
    selectedCardId: null,
    csSentTokensCache: new Map(),
    popOpen: false,
    popWord: '',
    popData: null,
    popAnchorEl: null,
    subCues: [],
    subCueIdx: -1,
    subMaxSeen: -1,
    subRenderedCount: 0,
    subOffset: 0,
    pingedCues: new Set(),
    idleRenderedIdx: -2,
    synData: null,
    synBeatIdx: -1,
    synStage: 0,
    lastProgressSaveMs: 0,
    ytLastProgSaveMs: 0,
    vpTab: 'overview',
    _toasts: toasts,
    _beacons: beacons,
    _elements: elements,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  sandbox.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  };
  sandbox.removeEventListener = () => {};
  sandbox.dispatchEvent = () => {};
  return vm.createContext(sandbox);
}

function loadScript(ctx, relPath) {
  const code = readUi(relPath);
  vm.runInContext(code, ctx, { filename: relPath });
}

// Wrap core_vocab.js with toast capture after loading
function loadCoreVocab(ctx) {
  loadScript(ctx, 'src/ui/js/engines/core_vocab.js');
  vm.runInContext(`
    toast = function(msg, err = false) { _toasts.push({ msg, err }); };
    refreshVocabHighlights = function() {};
    syncActiveAccountKnownCountLocal = function() {};
    isVocabPlaygroundVisible = function() { return false; };
  `, ctx);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/* =========================================================================
 * SG-006: Queued setWordStatus PUTs must NEVER follow the next profile
 * ========================================================================= */
test('SG-006: queued setWordStatus PUTs under A never dispatch under B or stale gen A', async () => {
  const firstGate = deferred();
  const requests = [];
  let putCount = 0;

  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      const headers = init.headers || {};
      const acctHeader = headers['X-Mingo-Account'] || headers['X-Sango-Account'] || '';
      const body = init.body ? JSON.parse(init.body) : {};
      requests.push({ url, method: init.method || 'GET', acctHeader, body });
      if (url === '/api/vocab' && ++putCount === 1) {
        await firstGate.promise;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          canonical_word: body.word,
          vocab_rev: putCount,
          vocab: { known: [body.word], learning: [], ignored: [], priority: [], unignored: [] },
        }),
      };
    },
  });
  loadCoreVocab(ctx);

  vm.runInContext(`setClientAccountId('acct-A');`, ctx);
  // Queue 50 writes under A (same failure class as 1,000 in the reproduction trace)
  const promises = vm.runInContext(`
    const ps = [];
    for (let i = 0; i < 50; i++) {
      ps.push(setWordStatus('単語' + i, 'known'));
    }
    ps;
  `, ctx);

  // Wait one tick so the first PUT enters fetch and blocks on firstGate
  await new Promise(r => setImmediate(r));
  assert.equal(requests.length, 1, 'only first PUT should be in-flight before switch');
  assert.equal(requests[0].acctHeader, 'acct-A');

  // Switch to profile B while 49 PUTs are queued behind the held first PUT
  vm.runInContext(`setClientAccountId('acct-B');`, ctx);
  // Release the held PUT from A
  firstGate.resolve();
  await Promise.all(promises);

  assert.equal(requests.length, 1, 'none of the 49 queued A writes may be dispatched after switching to B');
  assert.equal(requests.filter(r => r.acctHeader === 'acct-B').length, 0, 'zero requests belonging to A may carry B header');
  const bKnowsAWord = vm.runInContext(`vocab.known.has('単語0') || vocab.known.has('単語1')`, ctx);
  assert.equal(bKnowsAWord, false, 'A response must not pollute B local vocab');

  // Also test A -> B -> A: stale gen writes never leak even back to A
  const gate2 = deferred();
  let blocked2 = false;
  ctx.fetch = async (url, init = {}) => {
    const headers = init.headers || {};
    const acctHeader = headers['X-Mingo-Account'] || headers['X-Sango-Account'] || '';
    const body = init.body ? JSON.parse(init.body) : {};
    requests.push({ url, method: init.method || 'GET', acctHeader, body });
    if (url === '/api/vocab' && !blocked2) {
      blocked2 = true;
      await gate2.promise;
    }
    return { ok: true, status: 200, json: async () => ({ canonical_word: body.word, vocab_rev: 10 }) };
  };
  requests.length = 0;
  vm.runInContext(`setClientAccountId('acct-A');`, ctx);
  const p1 = vm.runInContext(`setWordStatus('旧語1', 'known')`, ctx);
  const p2 = vm.runInContext(`setWordStatus('旧語2', 'known')`, ctx);
  await new Promise(r => setImmediate(r));
  vm.runInContext(`setClientAccountId('acct-B'); setClientAccountId('acct-A');`, ctx);
  gate2.resolve();
  await Promise.all([p1, p2]);
  assert.equal(requests.length, 1, 'second queued write from gen-1 A must not dispatch after A -> B -> A');
});

/* =========================================================================
 * SG-007: In-flight Anki sync must never send A's cards to B
 * ========================================================================= */
test('SG-007: suspended Anki sync under A discards all 400 cards when switched to B', async () => {
  const cardsInfoGate = deferred();
  const findCardsGate = deferred();
  const apiCalls = [];

  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      const headers = init.headers || {};
      apiCalls.push({
        url,
        acct: headers['X-Mingo-Account'] || headers['X-Sango-Account'] || '',
        body: init.body ? JSON.parse(init.body) : null,
      });
      return { ok: true, status: 200, json: async () => ({ mature_count: 1, learning_count: 0, total_anki_words: 1 }) };
    },
  });
  loadCoreVocab(ctx);
  loadScript(ctx, 'src/ui/js/utilities/anki_sync.js');

  const syntheticCards = Array.from({ length: 400 }, (_, i) => ({
    cardId: 1000 + i,
    note: 2000 + i,
    deckName: 'Sango::Mining',
    modelName: 'Sango Card',
    fields: { Word: { value: `猫${i}` } },
    interval: 30,
    reps: 5,
    lapses: 0,
    queue: 2,
  }));

  let mode = 'cardsInfo';
  ctx.ankiInvoke = async (action) => {
    if (action === 'findCards') {
      if (mode === 'findCards') await findCardsGate.promise;
      return syntheticCards.map(c => c.cardId);
    }
    if (action === 'cardsInfo') {
      await cardsInfoGate.promise;
      return syntheticCards;
    }
    if (action === 'notesInfo') return [];
    return [];
  };

  vm.runInContext(`
    setClientAccountId('acct-A');
    state.config = { anki: { auto_sync_vocab: true, deck: 'Sango::Mining', tracked_decks: ['Sango::Mining'], maturity_days: 21 } };
    ankiLiveState.connected = true;
    ankiLiveState.decks = ['Sango::Mining'];
  `, ctx);

  // Suspend at cardsInfo, switch A -> B, then release 400 A cards
  const syncPromise = vm.runInContext(`syncAnkiVocabAndMaturity(true, true)`, ctx);
  await new Promise(r => setImmediate(r));
  vm.runInContext(`setClientAccountId('acct-B');`, ctx);
  cardsInfoGate.resolve();
  const res = await syncPromise;

  assert.equal(res, null, 'stale Anki sync must return null');
  assert.equal(apiCalls.filter(c => c.url === '/api/anki/sync-vocab').length, 0, 'ZERO sync-vocab POSTs may reach B');
  assert.equal(vm.runInContext(`ankiSrsSyncBusy`, ctx), false, 'B must not be left blocked by ankiSrsSyncBusy');

  // Also test suspension at findCards
  mode = 'findCards';
  vm.runInContext(`
    ankiLiveState.connected = true;
    ankiLiveState.decks = ['Sango::Mining'];
  `, ctx);
  const syncPromise2 = vm.runInContext(`syncAnkiVocabAndMaturity(true, true)`, ctx);
  await new Promise(r => setImmediate(r));
  vm.runInContext(`setClientAccountId('acct-A');`, ctx);
  findCardsGate.resolve();
  const res2 = await syncPromise2;
  assert.equal(res2, null);
  assert.equal(apiCalls.filter(c => c.url === '/api/anki/sync-vocab').length, 0, 'suspension at findCards must also block stale write');
});

/* =========================================================================
 * SG-008: Late subtitle GET responses must never poison next profile's cache
 * ========================================================================= */
test('SG-008: 40 delayed A subtitle GETs never poison B or gen-3 A cache (A->B and A->B->A)', async () => {
  const gates = new Map();
  let fetchCalls = [];

  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      const acct = init.headers?.['X-Mingo-Account'] || init.headers?.['X-Sango-Account'] || '';
      const callIdx = fetchCalls.length;
      fetchCalls.push({ url, acct });
      const gateKey = `${acct}::${url}`;
      if (gates.has(gateKey)) {
        const g = gates.get(gateKey);
        gates.delete(gateKey);
        await g.promise;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ owner: acct, callIdx, url, cues: [{ text: `${acct}:${url}` }] }),
      };
    },
  });
  loadCoreVocab(ctx);

  // 1) A -> B with 40 distinct subtitle URLs
  vm.runInContext(`setClientAccountId('acct-A');`, ctx);
  const aPromises = [];
  for (let i = 1; i <= 40; i++) {
    const url = `/api/subtitles/show1/ep${i}`;
    gates.set(`acct-A::${url}`, deferred());
  }
  const aGatesSnapshot = [...gates.values()];
  for (let i = 1; i <= 40; i++) {
    aPromises.push(vm.runInContext(`api('/api/subtitles/show1/ep${i}')`, ctx));
  }
  await new Promise(r => setImmediate(r));

  // Switch to B while all 40 A GETs are in-flight, then release A's responses
  vm.runInContext(`setClientAccountId('acct-B');`, ctx);
  for (const g of aGatesSnapshot) g.resolve();
  await Promise.all(aPromises);

  // Now B fetches all 40 subtitle URLs: EVERY SINGLE ONE must return B's fresh data!
  for (let i = 1; i <= 40; i++) {
    const res = await vm.runInContext(`api('/api/subtitles/show1/ep${i}')`, ctx);
    assert.equal(res.owner, 'acct-B', `ep${i} for B must not return A cached data`);
  }

  // 2) A -> B -> A: late gen-1 A response must NOT poison gen-3 A cache!
  vm.runInContext(`setClientAccountId('acct-A');`, ctx);
  const staleUrl = '/api/subtitles/show2/ep99';
  const gen1Gate = deferred();
  gates.set(`acct-A::${staleUrl}`, gen1Gate);

  const staleReq = vm.runInContext(`api('${staleUrl}')`, ctx);
  await new Promise(r => setImmediate(r));
  // Switch A -> B -> A so activeClientAccountId is acct-A again, but generation bumped twice
  vm.runInContext(`setClientAccountId('acct-B'); setClientAccountId('acct-A');`, ctx);
  gen1Gate.resolve();
  const staleData = await staleReq;
  assert.equal(staleData.owner, 'acct-A');

  // Next lookup by gen-3 A MUST fetch fresh from network, NOT hit gen-1's stale cache entry!
  const beforeCount = fetchCalls.length;
  const freshData = await vm.runInContext(`api('${staleUrl}')`, ctx);
  assert.equal(fetchCalls.length, beforeCount + 1, 'gen-3 A must fetch fresh instead of reading gen-1 stale cache');
  assert.notEqual(freshData.callIdx, staleData.callIdx, 'gen-3 A response must be fresh, not gen-1');
});

/* =========================================================================
 * SG-009: Per-account owned attention telemetry queue
 * ========================================================================= */
test('SG-009: attention events stay owned by enqueueing account across switches & batch limit', async () => {
  const posts = [];
  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      posts.push({
        url,
        acctHeader: init.headers?.['X-Mingo-Account'] || '',
        sangoHeader: init.headers?.['X-Sango-Account'] || '',
        body: init.body ? JSON.parse(init.body) : null,
      });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  loadCoreVocab(ctx);
  loadScript(ctx, 'src/ui/js/utilities/subtitles_dict.js');

  // 1) Switch after 1 event: A queues 1 exposure, switch to B, flush -> ZERO A events sent to B
  vm.runInContext(`
    setClientAccountId('acct-A');
    window.__sangoPushAttention({ kind: 'cue_seen', words: ['秘密A'] });
    setClientAccountId('acct-B');
    window.__sangoFlushAttention(false);
  `, ctx);
  assert.equal(posts.length, 0, 'flushing under B must NOT send A queued events');

  // 2) Switch just before batch limit (23 more events under A -> 23 queued + 1 from before = 24? Let's flush A first to start clean)
  vm.runInContext(`
    setClientAccountId('acct-A');
    window.__sangoFlushAttention(false);
  `, ctx);
  assert.equal(posts.length, 1, 'returning to A flushes A quarantined event');
  assert.equal(posts[0].acctHeader, 'acct-A');
  assert.equal(posts[0].sangoHeader, 'acct-A');
  assert.equal(posts[0].body.account_id, 'acct-A');
  assert.deepEqual(posts[0].body.events.map(e => e.words[0]), ['秘密A']);

  posts.length = 0;
  // Queue 23 events (1 below batch limit 24) as A, switch to B, queue 1 event as B
  vm.runInContext(`
    for (let i = 0; i < 23; i++) {
      window.__sangoPushAttention({ kind: 'cue_seen', words: ['A語' + i] });
    }
    setClientAccountId('acct-B');
    window.__sangoPushAttention({ kind: 'cue_seen', words: ['B語0'] });
  `, ctx);
  assert.equal(posts.length, 0, 'B 1st event must NOT combine with A 23 events to trigger batch flush');

  vm.runInContext(`window.__sangoFlushAttention(false);`, ctx);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].acctHeader, 'acct-B');
  assert.equal(posts[0].body.account_id, 'acct-B');
  assert.deepEqual(posts[0].body.events.map(e => e.words[0]), ['B語0']);

  // Switch back to A and push 1 more event -> hits batch limit 24 for A and flushes ONLY A's 24 events to A
  vm.runInContext(`
    setClientAccountId('acct-A');
    window.__sangoPushAttention({ kind: 'cue_seen', words: ['A語23'] });
  `, ctx);
  assert.equal(posts.length, 2);
  assert.equal(posts[1].acctHeader, 'acct-A');
  assert.equal(posts[1].body.account_id, 'acct-A');
  assert.equal(posts[1].body.events.length, 24);
  assert.ok(posts[1].body.events.every(e => e.words[0].startsWith('A語')));
});

/* =========================================================================
 * SG-010: Delayed grammar detail fetch never promotes words onto next profile
 * ========================================================================= */
test('SG-010: delayed grammar point detail reply never promotes words after A->B or A->B->A', async () => {
  let detailGate = deferred();
  const vocabPuts = [];

  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      const acct = init.headers?.['X-Mingo-Account'] || init.headers?.['X-Sango-Account'] || '';
      const body = init.body ? JSON.parse(init.body) : {};
      if (url.startsWith('/api/grammar/point')) {
        await detailGate.promise;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            point: {
              id: 'gp-kedo',
              pattern: '〜けど',
              pattern_tokens: [{ surface: 'けど', lemma: 'けど', pos: '助詞', reading: 'けど' }],
            },
          }),
        };
      }
      if (url === '/api/grammar/progress') {
        return { ok: true, status: 200, json: async () => ({ state: 'settled', continuum_prob: 0.95 }) };
      }
      if (url === '/api/vocab') {
        vocabPuts.push({ acct, word: body.word, status: body.status });
        return { ok: true, status: 200, json: async () => ({ canonical_word: body.word, vocab_rev: 1 }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  loadCoreVocab(ctx);
  loadScript(ctx, 'src/ui/js/features/grammar_book.js');

  // 1) A -> B
  vm.runInContext(`
    setClientAccountId('acct-A');
    dgPoints = [{ id: 'gp-kedo', pattern: '〜けど', state: 'reading', continuum_prob: 0.4 }];
    dgPointIndex.set('gp-kedo', dgPoints[0]);
  `, ctx);

  await vm.runInContext(`dgPersistGrammarState('gp-kedo', 'settled', true)`, ctx);
  // Switch to B (calls resetGrammarBookState & bumps SangoAcct gen) before detail reply resolves
  vm.runInContext(`setClientAccountId('acct-B');`, ctx);
  detailGate.resolve();
  await new Promise(r => setTimeout(r, 20));

  assert.equal(vocabPuts.length, 0, 'delayed detail reply from A must NOT send vocab PUT for けど to B');
  assert.equal(vm.runInContext(`vocab.known.has('けど')`, ctx), false);

  // 2) A -> B -> A
  detailGate = deferred();
  vm.runInContext(`
    setClientAccountId('acct-A');
    dgPoints = [{ id: 'gp-kedo', pattern: '〜けど', state: 'reading', continuum_prob: 0.4 }];
    dgPointIndex.set('gp-kedo', dgPoints[0]);
  `, ctx);
  await vm.runInContext(`dgPersistGrammarState('gp-kedo', 'settled', true)`, ctx);
  vm.runInContext(`setClientAccountId('acct-B'); setClientAccountId('acct-A');`, ctx);
  detailGate.resolve();
  await new Promise(r => setTimeout(r, 20));

  assert.equal(vocabPuts.length, 0, 'delayed detail reply from gen-1 A must NOT enqueue write after A -> B -> A');
});

/* =========================================================================
 * SG-014 (client half): Anki import/push requires explicit Sango card ID / verified link
 * ========================================================================= */
test('SG-014: pushCardToAnki and syncAnkiVocabAndMaturity never bind or overwrite unrelated notes by word alone', async () => {
  const ankiCalls = [];
  const apiCalls = [];

  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : null;
      apiCalls.push({ url, method: init.method || 'GET', body });
      if (url.startsWith('/api/cards/')) {
        return { ok: true, status: 200, json: async () => ({ card: { id: 'card-2', ...body } }) };
      }
      return { ok: true, status: 200, json: async () => ({ mature_count: 1, learning_count: 1, total_anki_words: 2 }) };
    },
  });
  loadCoreVocab(ctx);
  loadScript(ctx, 'src/ui/js/utilities/anki_sync.js');

  const ankiNotes = new Map([
    [101, { noteId: 101, modelName: 'Sango Card', tags: ['sango', 'sango::card::card-1'], fields: { Word: { value: '食べる' } } }],
    [202, { noteId: 202, modelName: 'Kaishi 1.5k', tags: ['kaishi'], fields: { Word: { value: '食べる' } } }],
  ]);
  let nextNewNoteId = 900;

  ctx.ankiInvoke = async (action, params = {}) => {
    ankiCalls.push({ action, params });
    if (action === 'notesInfo') {
      return (params.notes || []).map(id => ankiNotes.get(id)).filter(Boolean);
    }
    if (action === 'addNote') {
      return ++nextNewNoteId;
    }
    if (action === 'findCards') return [1001, 2002];
    if (action === 'cardsInfo') {
      return [
        { cardId: 1001, note: 101, deckName: 'Sango::Mining', modelName: 'Sango Card', fields: { Word: { value: '食べる' } }, interval: 30, reps: 4, lapses: 0, queue: 2 },
        { cardId: 2002, note: 202, deckName: 'Kaishi 1.5k', modelName: 'Kaishi 1.5k', fields: { Word: { value: '食べる' } }, interval: 40, reps: 6, lapses: 0, queue: 2 },
      ];
    }
    return null;
  };
  ctx.ankiEnsureModelAndDeck = async () => ['Word', 'Reading', 'Pitch', 'Sentence', 'SentenceAudio', 'Definitions', 'Picture', 'Source', 'Notes'];

  vm.runInContext(`
    setClientAccountId('acct-A');
    state.config = { anki: { auto_sync_vocab: true, deck: 'Sango::Mining', note_type: 'Sango Card', tracked_decks: ['Sango::Mining', 'Kaishi 1.5k'], maturity_days: 21 } };
    ankiLiveState.connected = true;
    ankiLiveState.decks = ['Sango::Mining', 'Kaishi 1.5k'];
    mingoCards = [
      { id: 'card-1', target_word: '食べる', sentence: '朝ごはんを食べる。', anki_note_id: 101, anki_synced: true },
      { id: 'card-2', target_word: '食べる', sentence: '寿司を食べる。', anki_note_id: 202, anki_synced: false },
    ];
  `, ctx);

  // 1) card-2 pointing at unrelated foreign note 202 must NOT overwrite note 202 -> must call addNote with sango::card::card-2!
  const pushForeign = await vm.runInContext(`pushCardToAnki(mingoCards[1], true)`, ctx);
  assert.equal(pushForeign.ok, true);
  assert.equal(ankiCalls.filter(c => c.action === 'updateNoteFields').length, 0, 'unrelated foreign note 202 must NEVER be overwritten');
  const addCall1 = ankiCalls.find(c => c.action === 'addNote');
  assert.ok(addCall1, 'must create a dedicated Anki note instead');
  assert.ok(addCall1.params.note.tags.includes('sango::card::card-2'), 'new note must carry explicit sango::card::card-2 tag');

  // 2) card-2 pointing at card-1's note 101 must NOT overwrite card-1's note!
  ankiCalls.length = 0;
  const pushOtherCard = await vm.runInContext(`
    pushCardToAnki({ id: 'card-2', target_word: '食べる', sentence: '寿司を食べる。', anki_note_id: 101, anki_synced: true }, true)
  `, ctx);
  assert.equal(pushOtherCard.ok, true);
  assert.equal(ankiCalls.filter(c => c.action === 'updateNoteFields').length, 0, 'note 101 belonging to card-1 must NEVER be overwritten by card-2');
  assert.equal(ankiCalls.filter(c => c.action === 'addNote').length, 1);

  // 3) card-1 updating its OWN verified note 101 IS allowed
  ankiCalls.length = 0;
  const pushOwn = await vm.runInContext(`pushCardToAnki(mingoCards[0], true)`, ctx);
  assert.equal(pushOwn.ok, true);
  assert.equal(ankiCalls.filter(c => c.action === 'updateNoteFields' && c.params.note.id === 101).length, 1);

  // 4) syncAnkiVocabAndMaturity sends explicit sango_card_id ONLY for note 101, null for unrelated note 202, and link_mode=explicit_id_only
  apiCalls.length = 0;
  vm.runInContext(`
    mingoCards = [
      { id: 'card-1', target_word: '食べる', sentence: '朝ごはんを食べる。', anki_note_id: 101, anki_synced: true },
      { id: 'card-2', target_word: '食べる', sentence: '寿司を食べる。', anki_note_id: null, anki_synced: false },
    ];
  `, ctx);
  await vm.runInContext(`syncAnkiVocabAndMaturity(true, true)`, ctx);
  const syncCall = apiCalls.find(c => c.url === '/api/anki/sync-vocab');
  assert.ok(syncCall, 'sync-vocab should be called');
  assert.equal(syncCall.body.link_mode, 'explicit_id_only');
  const note101Entry = syncCall.body.cards.find(c => c.note_id === 101);
  const note202Entry = syncCall.body.cards.find(c => c.note_id === 202);
  assert.equal(note101Entry.sango_card_id, 'card-1');
  assert.equal(note202Entry.sango_card_id, null, 'unrelated Kaishi note must NOT carry any sango_card_id');
});

/* =========================================================================
 * SG-015 (client half): Episode-specific subtitle upload restricts to single non-archive file
 * ========================================================================= */
test('SG-015: episode subtitle upload rejects multi-file & ZIP drops and restricts picker to single file', async () => {
  // 1) Static HTML check: #engine-sub-file-inp must NOT have static `multiple` attribute
  const bodyHtml = readUi('src/ui/body.html');
  const inpMatch = bodyHtml.match(/<input[^>]*id="engine-sub-file-inp"[^>]*>/i);
  assert.ok(inpMatch, 'body.html must contain #engine-sub-file-inp');
  assert.equal(/\bmultiple\b/i.test(inpMatch[0]), false, '#engine-sub-file-inp must not hardcode multiple');

  // 2) Runtime nav_engine.js check
  const uploads = [];
  let confirmAnswer = true;
  const ctx = createSandbox({
    confirm: () => confirmAnswer,
    fetch: async (url, init = {}) => {
      if (String(url).includes('/upload-sub')) {
        uploads.push({ url, filename: decodeURIComponent(init.headers?.['X-Filename'] || '') });
        return { ok: true, status: 200, json: async () => ({ attached: [{ episode_id: 'ep-3', cue_count: 120 }] }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  loadCoreVocab(ctx);
  loadScript(ctx, 'src/ui/js/utilities/nav_engine.js');

  vm.runInContext(`
    setClientAccountId('acct-A');
    state.library = [{
      id: 'show-1',
      title: 'Test Show',
      episodes: [
        { id: 'ep-3', number: 3, title: 'Ep 3', has_subtitles: false },
        { id: 'ep-4', number: 4, title: 'Ep 4', has_subtitles: true },
      ]
    }];
  `, ctx);

  // Picker config: episode upload sets multiple=false & excludes .zip
  vm.runInContext(`triggerEngineSubUpload('show-1', 'ep-3');`, ctx);
  assert.equal(vm.runInContext(`$('#engine-sub-file-inp').multiple`, ctx), false);
  assert.equal(vm.runInContext(`$('#engine-sub-file-inp').accept.includes('.zip')`, ctx), false);

  // Picker config: series batch upload enables multiple=true & includes .zip
  vm.runInContext(`triggerEngineSubUpload('show-1', '');`, ctx);
  assert.equal(vm.runInContext(`$('#engine-sub-file-inp').multiple`, ctx), true);
  assert.equal(vm.runInContext(`$('#engine-sub-file-inp').accept.includes('.zip')`, ctx), true);

  const mkFile = (name) => ({ name, arrayBuffer: async () => new ArrayBuffer(8) });

  // Reject 2 SRT files targeted at episode 3
  const multiRes = await ctx.handleEngineSubUploadFiles([mkFile('ep01.srt'), mkFile('ep03.srt')], 'show-1', 'ep-3');
  assert.equal(multiRes.ok, false);
  assert.equal(uploads.length, 0, 'multi-file selection for one episode must dispatch ZERO uploads');

  // Reject out-of-order ZIP targeted at episode 3
  const zipRes = await ctx.handleEngineSubUploadFiles([mkFile('season1_out_of_order.zip')], 'show-1', 'ep-3');
  assert.equal(zipRes.ok, false);
  assert.equal(uploads.length, 0, 'ZIP archive for single episode must dispatch ZERO uploads');

  // Decline overwrite confirmation on ep-4 (already has_subtitles: true)
  confirmAnswer = false;
  const cancelRes = await ctx.handleEngineSubUploadFiles([mkFile('ep04.srt')], 'show-1', 'ep-4');
  assert.equal(cancelRes.cancelled, true);
  assert.equal(uploads.length, 0, 'declined replacement must dispatch ZERO uploads');

  // Accept 1 unambiguous SRT for ep-3
  confirmAnswer = true;
  const okRes = await ctx.handleEngineSubUploadFiles([mkFile('ep03.srt')], 'show-1', 'ep-3');
  assert.equal(okRes.ok, true);
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].url, '/api/anime/show-1/upload-sub?episode_id=ep-3');
  assert.equal(uploads[0].filename, 'ep03.srt');
});

/* =========================================================================
 * SG-020 (client half): Stable logical session_id across checkpoints + min session
 * ========================================================================= */
test('SG-020: 20x45s checkpoints share one logical session_id (900s once at 60s min), 30s isolated logs 0s', async () => {
  const bodyHtml = readUi('src/ui/body.html');
  assert.match(bodyHtml, /id="s-min"[^>]*max="600"/, 'body.html keeps #s-min up to 600s');

  // Minimal in-memory server model matching Worker 3's logical session accumulation + seq dedup
  const minSessionSecs = 60;
  const sessions = new Map();
  let committedTotal = 0;
  let commitCount = 0;
  const stopPayloads = [];

  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      const body = init.body ? JSON.parse(init.body) : {};
      if (url === '/api/session/start') {
        const sid = `ses-${sessions.size + 1}`;
        sessions.set(sid, { accum: 0, seenSeqs: new Set(), committed: 0 });
        return { ok: true, status: 200, json: async () => ({ active_session: { id: sid }, stats: { today_secs: committedTotal } }) };
      }
      if (url === '/api/session/stop') {
        stopPayloads.push(body);
        const s = sessions.get(body.session_id) || { accum: 0, seenSeqs: new Set(), committed: 0 };
        sessions.set(body.session_id, s);
        if (!s.seenSeqs.has(body.checkpoint_seq)) {
          s.seenSeqs.add(body.checkpoint_seq);
          s.accum += Number(body.seconds ?? body.elapsed_secs ?? 0);
        }
        let logged = null;
        if (s.accum >= minSessionSecs) {
          const delta = s.accum - s.committed;
          if (delta > 0) {
            s.committed += delta;
            committedTotal += delta;
            if (!body.checkpoint) commitCount++;
            logged = { duration_secs: s.committed };
          }
        }
        return { ok: true, status: 200, json: async () => ({ active_session: body.checkpoint ? { id: body.session_id } : null, stats: { today_secs: committedTotal }, logged }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  loadCoreVocab(ctx);
  loadScript(ctx, 'src/ui/js/utilities/subtitles_dict.js');

  vm.runInContext(`setClientAccountId('acct-A');`, ctx);
  await vm.runInContext(`startBackendSession('anime-1', 'ep-1', null)`, ctx);

  // Deliver 20 consecutive 45s checkpoints, then stop
  for (let i = 0; i < 20; i++) {
    vm.runInContext(`sessionAccruedSecs = 45;`, ctx);
    await vm.runInContext(`stopBackendSession(true, true)`, ctx);
  }
  await vm.runInContext(`stopBackendSession(true, false)`, ctx);

  assert.equal(stopPayloads.length, 21, '20 checkpoints + 1 final stop');
  const uniqueSids = new Set(stopPayloads.map(p => p.session_id));
  assert.equal(uniqueSids.size, 1, 'all 20 checkpoints + stop must share one stable logical session_id');
  assert.deepEqual(stopPayloads.map(p => p.checkpoint_seq), Array.from({ length: 21 }, (_, i) => i + 1));
  assert.equal(committedTotal, 900, '20 x 45s must record 900s once at 60s minimum');

  // Now isolated 30s session -> records nothing
  const beforeShort = committedTotal;
  await vm.runInContext(`startBackendSession('anime-1', 'ep-2', null)`, ctx);
  vm.runInContext(`sessionAccruedSecs = 30;`, ctx);
  await vm.runInContext(`stopBackendSession(true, false)`, ctx);
  assert.equal(committedTotal, beforeShort, 'isolated 30s session below 60s minimum must record nothing');
});

/* =========================================================================
 * SG-022: Failed checkpoints retain accrued seconds & retry until acknowledged
 * ========================================================================= */
test('SG-022: both pre-delivery rejection and post-delivery dropped response commit 52s exactly once', async () => {
  async function runScenario(mode) {
    const serverSessions = new Map();
    let failedOnce = false;
    let stopRequests = [];

    const ctx = createSandbox({
      fetch: async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : {};
        if (url === '/api/session/start') {
          const sid = `ses-${mode}`;
          serverSessions.set(sid, { seenSeqs: new Set(), committed: 0 });
          return { ok: true, status: 200, json: async () => ({ active_session: { id: sid }, stats: { today_secs: 0 } }) };
        }
        if (url === '/api/session/stop') {
          stopRequests.push(body);
          const s = serverSessions.get(body.session_id) || { seenSeqs: new Set(), committed: 0 };
          serverSessions.set(body.session_id, s);

          if (!failedOnce && mode === 'reject-before-delivery') {
            failedOnce = true;
            throw new Error('Network offline before delivery');
          }

          // Server processes & deduplicates by (session_id, checkpoint_seq)
          if (!s.seenSeqs.has(body.checkpoint_seq)) {
            s.seenSeqs.add(body.checkpoint_seq);
            s.committed += Number(body.seconds ?? body.elapsed_secs ?? 0);
          }

          if (!failedOnce && mode === 'drop-after-delivery') {
            failedOnce = true;
            throw new Error('Connection dropped after server committed');
          }

          return {
            ok: true,
            status: 200,
            json: async () => ({
              active_session: body.checkpoint ? { id: body.session_id } : null,
              stats: { today_secs: s.committed },
              logged: !body.checkpoint ? { duration_secs: s.committed } : null,
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    loadCoreVocab(ctx);
    loadScript(ctx, 'src/ui/js/utilities/subtitles_dict.js');

    vm.runInContext(`setClientAccountId('acct-A');`, ctx);
    await vm.runInContext(`startBackendSession('anime-1', 'ep-1', null)`, ctx);

    // Accrue 45s and fire checkpoint -> fails!
    vm.runInContext(`sessionAccruedSecs = 45;`, ctx);
    await vm.runInContext(`stopBackendSession(true, true)`, ctx);

    // CRITICAL SG-022 assertion: immediately after failure, client MUST still show 45s (NOT 0s!)
    const secsAfterFailure = vm.runInContext(`currentSessionSecs()`, ctx);
    assert.equal(secsAfterFailure, 45, `[${mode}] client must retain 45s immediately after failed checkpoint`);
    assert.equal(vm.runInContext(`sessionPendingIntervals.length`, ctx), 1);
    assert.equal(vm.runInContext(`sessionPendingIntervals[0].checkpoint_seq`, ctx), 1);

    // Accrue 7 more seconds -> live total must be 52s
    vm.runInContext(`sessionAccruedSecs += 7;`, ctx);
    assert.equal(vm.runInContext(`currentSessionSecs()`, ctx), 52, `[${mode}] client must show 52s after accruing 7 more seconds`);

    // Stop -> retries seq 1 (45s) then sends seq 2 (7s, checkpoint: false)
    await vm.runInContext(`stopBackendSession(false, false)`, ctx);

    assert.equal(vm.runInContext(`sessionPendingIntervals.length`, ctx), 0, `[${mode}] all intervals acknowledged`);
    const committed = serverSessions.get(`ses-${mode}`).committed;
    assert.equal(committed, 52, `[${mode}] server must commit exactly 52s once`);
    // Verify seq 1 was retried with identical (session_id, checkpoint_seq, seconds)
    const seq1Calls = stopRequests.filter(r => r.checkpoint_seq === 1);
    assert.equal(seq1Calls.length, 2, `[${mode}] seq 1 must be attempted initially and retried once`);
    assert.equal(seq1Calls[0].session_id, seq1Calls[1].session_id);
    assert.equal(seq1Calls[0].seconds, 45);
    assert.equal(seq1Calls[1].seconds, 45);
  }

  await runScenario('reject-before-delivery');
  await runScenario('drop-after-delivery');
});

/* =========================================================================
 * SG-006..SG-010 integration: accounts_onboarding.js prepareOutgoingAccountSwitch
 * ========================================================================= */
test('SG-006..SG-010: prepareOutgoingAccountSwitch flushes outgoing A telemetry and bumps generation before switch', async () => {
  const calls = [];
  const ctx = createSandbox({
    fetch: async (url, init = {}) => {
      calls.push({
        url,
        acct: init.headers?.['X-Mingo-Account'] || init.headers?.['X-Sango-Account'] || '',
        body: init.body ? JSON.parse(init.body) : null,
      });
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
  });
  loadCoreVocab(ctx);
  loadScript(ctx, 'src/ui/js/utilities/subtitles_dict.js');
  loadScript(ctx, 'src/ui/js/features/accounts_onboarding.js');

  vm.runInContext(`
    setClientAccountId('acct-A');
    window.__sangoPushAttention({ kind: 'cue_seen', words: ['事前フラッシュ'] });
  `, ctx);
  const genBefore = vm.runInContext(`SangoAcct.gen()`, ctx);
  await vm.runInContext(`prepareOutgoingAccountSwitch()`, ctx);
  const genAfter = vm.runInContext(`SangoAcct.gen()`, ctx);

  assert.equal(genAfter, genBefore + 1, 'prepareOutgoingAccountSwitch must bump SangoAcct generation synchronously');
  const telePosts = calls.filter(c => c.url.startsWith('/api/autopilot/telemetry'));
  assert.equal(telePosts.length, 1, 'outgoing account telemetry must flush before server switch');
  assert.equal(telePosts[0].acct, 'acct-A');
  assert.equal(telePosts[0].body.account_id, 'acct-A');
  assert.deepEqual(telePosts[0].body.events.map(e => e.words[0]), ['事前フラッシュ']);
});
