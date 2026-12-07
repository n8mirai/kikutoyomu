#!/usr/bin/env node
/**
 * Sango Runtime Verification Harness ("Verification Over Generation")
 * Zero external npm dependencies — drives local Google Chrome via Chrome DevTools Protocol
 * across 5 viewports (375, 768, 1120, 1440, 1920) + verifies backend API invariants.
 *
 * Usage:
 *   node scripts/verify_sango.mjs [--url http://127.0.0.1:41937] [--screenshots /tmp/sango-verify]
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const argVal = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE_URL = argVal('--url', 'http://127.0.0.1:41937').replace(/\/$/, '');
const SHOT_DIR = argVal('--screenshots', '/tmp/sango-verify');
const CHROME_BIN = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(p => p && fs.existsSync(p));

const VIEWPORTS = [
  { name: 'mobile-375', width: 375, height: 812, mobile: true },
  { name: 'tablet-768', width: 768, height: 1024, mobile: true },
  { name: 'break-1120', width: 1120, height: 820, mobile: false },
  { name: 'desktop-1440', width: 1440, height: 900, mobile: false },
  { name: 'wide-1920', width: 1920, height: 1080, mobile: false },
];

const results = [];
let failed = 0;

function record(suite, name, ok, detail = '') {
  results.push({ suite, name, ok, detail });
  if (!ok) failed++;
  const tag = ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  console.log(`  [${tag}] ${suite} :: ${name}${detail ? ` — ${detail}` : ''}`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 1. Backend API & Streaming Invariants
// ---------------------------------------------------------------------------
async function verifyApiInvariants() {
  console.log('\n=== 1. API & Curation Pool Invariants ===');

  // Call 1 (may warm cold disk cache on first-ever boot)
  const t0 = performance.now();
  const r1 = await fetch(`${BASE_URL}/api/yt/home`);
  const d1 = await r1.json();
  const ms1 = Math.round(performance.now() - t0);
  record('api', 'GET /api/yt/home #1 HTTP 200', r1.status === 200, `${ms1}ms, pool=${d1.curation_cache?.pool_size ?? '?'}`);

  // Call 2 (MUST hit RAM/disk curation pool — fast reload + fresh re-surfacing!)
  const t1 = performance.now();
  const r2 = await fetch(`${BASE_URL}/api/yt/home`);
  const d2 = await r2.json();
  const ms2 = Math.round(performance.now() - t1);
  record('api', 'Cached reload latency < 800ms', ms2 < 800, `${ms2}ms (cycles=${d2.curation_cache?.cycle_count ?? '?'})`);

  const hero1 = (d1.hero_picks || []).map(x => x.id);
  const hero2 = (d2.hero_picks || []).map(x => x.id);
  const taste1 = ((d1.shelves || []).find(s => s.id === 'taste')?.items || []).map(x => x.id);
  const taste2 = ((d2.shelves || []).find(s => s.id === 'taste')?.items || []).map(x => x.id);
  const resurfaced = JSON.stringify(hero1) !== JSON.stringify(hero2) || JSON.stringify(taste1) !== JSON.stringify(taste2);
  record('api', 'For-You re-surfaces dynamically across reloads', resurfaced, `hero1[0]=${hero1[0]} vs hero2[0]=${hero2[0]}`);

  // Cross-shelf zero-duplicate guarantee
  const seen = new Set();
  const dups = [];
  for (const h of (d2.hero_picks || [])) {
    if (seen.has(h.id)) dups.push(`hero:${h.id}`);
    seen.add(h.id);
  }
  for (const sh of (d2.shelves || [])) {
    for (const it of (sh.items || [])) {
      if (seen.has(it.id)) dups.push(`${sh.id}:${it.id}`);
      seen.add(it.id);
    }
  }
  record('api', 'Zero cross-shelf duplicate video IDs', dups.length === 0, `${seen.size} unique videos, ${dups.length} dups`);

  // Featured Creators strictly orthogonal to subscribed channels
  const creators = d2.creators || [];
  const subbedInFeatured = creators.filter(c => c.subscribed);
  const cats = new Set(creators.slice(0, 12).map(c => c.category));
  record('api', 'Featured Creators orthogonal & diverse', subbedInFeatured.length === 0 && cats.size >= 4, `count=${creators.length}, subbed=${subbedInFeatured.length}, genres=${cats.size}`);

  // Pure-kana verb headword alignment: みましょう must tokenize to primary headword 見る (never rare 看る)
  const tokRes = await fetch(`${BASE_URL}/api/tokenize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'みましょうさっき書いたピースサインとは' }),
  });
  if (tokRes.ok) {
    const tokJson = await tokRes.json();
    const miTok = (tokJson.tokens || []).find(t => t.surface === 'みましょう');
    record('api', 'Pure-kana みましょう aligns with primary headword 見る', !!miTok && miTok.lemma === '見る', `lemma=${miTok ? miTok.lemma : 'missing'}`);
  } else {
    record('api', 'Pure-kana みましょう aligns with primary headword 見る', false, `HTTP ${tokRes.status}`);
  }

  // Grammar boundary: 確かにそうかもしれない must NOT steal か into そうか + しれない
  const kamoRes = await fetch(`${BASE_URL}/api/tokenize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '確かにそうかもしれない' }),
  });
  if (kamoRes.ok) {
    const kj = await kamoRes.json();
    const surfs = (kj.tokens || []).map(t => t.surface);
    const kamoTok = (kj.tokens || []).find(t => t.surface === 'かもしれない');
    const ok = !surfs.includes('そうか') && surfs.includes('そう') && !!kamoTok && kamoTok.ignore === true;
    record('api', '確かにそうかもしれない parses as そう + かもしれない (not そうか+しれない)', ok, `tokens=${surfs.join(' | ')}`);
  } else {
    record('api', '確かにそうかもしれない parses as そう + かもしれない (not そうか+しれない)', false, `HTTP ${kamoRes.status}`);
  }

  // AnkiConnect host proxy check (owner `default` gets live AnkiConnect v6; non-owner blocked with 403)
  const ankiOkRes = await fetch(`${BASE_URL}/api/anki/proxy?acct=default`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'http://127.0.0.1:8765', payload: { action: 'version', version: 6 } }),
  });
  if (ankiOkRes.ok) {
    const aj = await ankiOkRes.json();
    record('api', 'Host /api/anki/proxy reaches AnkiConnect for owner account', aj && aj.result === 6, `result=${aj?.result}`);
  } else {
    record('api', 'Host /api/anki/proxy reaches AnkiConnect for owner account', false, `HTTP ${ankiOkRes.status}`);
  }

  // Zero-Chrome HLS proxy check (strip native CC + English AI dubs, serve real video bytes)
  const testVid = hero2[0] || taste2[0];
  if (testVid) {
    const hm = await fetch(`${BASE_URL}/api/yt/hls/${encodeURIComponent(testVid)}/master.m3u8?preview=1`);
    const masterTxt = await hm.text();
    const cleanM3u8 = hm.status === 200
      && masterTxt.includes('#EXTM3U')
      && !masterTxt.includes('TYPE=SUBTITLES')
      && !masterTxt.includes('dubbed-auto');
    record('hls', `Preview M3U8 clean (no CC / no AI dub) [${testVid}]`, cleanM3u8, `HTTP ${hm.status}`);
    if (cleanM3u8) {
      const childLine = masterTxt.split('\n').map(s => s.trim()).find(s => s.startsWith('/api/yt/hls/p?'));
      if (childLine) {
        const cr = await fetch(`${BASE_URL}${childLine}`);
        const ctxt = await cr.text();
        const segLine = ctxt.split('\n').map(s => s.trim()).find(s => s.startsWith('/api/yt/hls/p?'));
        if (segLine) {
          const sr = await fetch(`${BASE_URL}${segLine}`);
          const buf = await sr.arrayBuffer();
          record('hls', 'HLS media segment streams valid bytes', sr.status === 200 && buf.byteLength > 8192, `HTTP ${sr.status}, ${buf.byteLength} bytes`);
        }
      }
    }
  }

  // Channel Banner & Metadata Extraction
  try {
    const cr = await fetch(`${BASE_URL}/api/yt/channel/UCFo4kqllbcQ4nV83WCyraiw`);
    const ch = await cr.json();
    const hasBanner = typeof ch.channel_banner === 'string' && ch.channel_banner.startsWith('https://');
    const hasPfp = typeof ch.channel_pfp === 'string' && ch.channel_pfp.startsWith('https://');
    record('api', 'GET /api/yt/channel returns real channel banner & PFP', cr.status === 200 && hasBanner && hasPfp, `banner=${hasBanner ? 'ok' : 'none'}, meta=${ch.channel_meta || ''}`);
  } catch (e) {
    record('api', 'GET /api/yt/channel returns real channel banner & PFP', false, String(e));
  }
}

// ---------------------------------------------------------------------------
// 2. Minimal Zero-Dependency Chrome DevTools Protocol Client
// ---------------------------------------------------------------------------
class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', rej, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.text || JSON.stringify(r.exceptionDetails));
    }
    return r.result?.value;
  }
  async screenshot(outPath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
  }
  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function launchChrome() {
  if (!CHROME_BIN) throw new Error('Google Chrome not found on this machine');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-cdp-'));
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(CHROME_BIN, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await r.json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
  }
  if (!wsUrl) {
    proc.kill('SIGKILL');
    throw new Error('Timed out waiting for Chrome DevTools endpoint');
  }
  const cleanup = () => {
    try { proc.kill('SIGKILL'); } catch {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  };
  return { wsUrl, cleanup };
}

// ---------------------------------------------------------------------------
// 3. Multi-Viewport Live Browser Verification
// ---------------------------------------------------------------------------
async function verifyBrowserViewports() {
  console.log('\n=== 2. Headless Chrome Multi-Viewport Runtime Verification ===');
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const { wsUrl, cleanup } = await launchChrome();
  const cdp = new CdpClient(wsUrl);
  try {
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    // Load Sango once at desktop size and wait for boot
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: BASE_URL });
    await sleep(1800);

    for (const vp of VIEWPORTS) {
      console.log(`\n  --- Viewport: ${vp.name} (${vp.width}x${vp.height}) ---`);
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 1,
        mobile: vp.mobile,
      });
      await cdp.eval(`window.dispatchEvent(new Event('resize'));`);
      await sleep(300);

      // A. Anime Tab Checks
      await cdp.eval(`if (typeof setTab === 'function') setTab('anime');`);
      await sleep(650);
      const animeMetrics = await cdp.eval(`
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const cwRail = document.querySelector('#anime-continue .cw-row');
        const cwCard = document.querySelector('#anime-continue .cw-card');
        const cwVisible = (cwRail && cwCard && cwCard.getBoundingClientRect().width > 0)
          ? (cwRail.clientWidth - 28) / cwCard.getBoundingClientRect().width
          : null;
        const posterRail = document.querySelector('#anime-grid');
        const posterCard = document.querySelector('#anime-grid .poster-card');
        const posterVisible = (posterRail && posterCard && posterCard.getBoundingClientRect().width > 0)
          ? (posterRail.clientWidth - 28) / posterCard.getBoundingClientRect().width
          : null;
        const localAmb = !!document.getElementById('local-ambient-canvas');
        return { overflow, cwVisible, posterVisible, localAmb };
      `);
      record(vp.name, 'Anime zero horizontal overflow', animeMetrics.overflow <= 2, `overflow=${animeMetrics.overflow}px`);
      if (animeMetrics.cwVisible !== null) {
        record(vp.name, 'Anime Continue Watching >= 2 videos visible', animeMetrics.cwVisible >= 1.92, `${animeMetrics.cwVisible.toFixed(2)} visible`);
      }
      if (animeMetrics.posterVisible !== null) {
        record(vp.name, 'Anime Poster Shelf >= 2 posters visible', animeMetrics.posterVisible >= 1.92, `${animeMetrics.posterVisible.toFixed(2)} visible`);
      }
      record(vp.name, 'Anime Liquid Glass ambient canvas present', animeMetrics.localAmb);

      // B. Switch to ImmersionTube (triggers two-beat shizumu -> ukabu!)
      await cdp.eval(`if (typeof setTab === 'function') setTab('yt');`);
      await sleep(1100);

      const ytMetrics = await cdp.eval(`
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const searchEl = document.querySelector('#v-yt .yt-bar');
        const authEl = document.querySelector('#v-yt .yt-auth-wrap');
        const sr = searchEl ? searchEl.getBoundingClientRect() : null;
        const ar = authEl ? authEl.getBoundingClientRect() : null;
        const searchAuthGap = (sr && ar && sr.width > 0 && ar.width > 0) ? Math.round(ar.left - sr.right) : null;

        const ytRail = document.querySelector('#yt-home-stage .yt-shelf-rail');
        const ytCard = document.querySelector('#yt-home-stage .yt-shelf-rail .yt-card');
        const ytVisible = (ytRail && ytCard && ytCard.getBoundingClientRect().width > 0)
          ? (ytRail.clientWidth - 28) / ytCard.getBoundingClientRect().width
          : null;

        const firstCarousel = document.querySelector('#yt-home-stage .yt-shelf .shelf-carousel');
        const canLeftAtZero = firstCarousel ? firstCarousel.dataset.canLeft : null;
        const ytAmb = !!document.getElementById('yt-ambient-canvas');
        const addBtn = document.querySelector('#yt-add');
        const addRect = addBtn ? addBtn.getBoundingClientRect() : null;
        return { overflow, searchAuthGap, ytVisible, canLeftAtZero, ytAmb, addRect };
      `);

      record(vp.name, 'YT zero horizontal overflow', ytMetrics.overflow <= 2, `overflow=${ytMetrics.overflow}px`);
      record(vp.name, 'YT search bar never overlaps PFP avatar', ytMetrics.searchAuthGap !== null && ytMetrics.searchAuthGap >= 4, `gap=${ytMetrics.searchAuthGap}px`);
      if (ytMetrics.ytVisible !== null) {
        record(vp.name, 'YT shelf >= 2 videos visible', ytMetrics.ytVisible >= 1.92, `${ytMetrics.ytVisible.toFixed(2)} visible`);
      }
      if (ytMetrics.canLeftAtZero !== null) {
        record(vp.name, 'YT left < scroll chevron hidden at start', ytMetrics.canLeftAtZero === '0', `data-can-left=${ytMetrics.canLeftAtZero}`);
      }
      record(vp.name, 'YT Liquid Glass ambient canvas present', ytMetrics.ytAmb);

      // Hover test on #yt-add search arrow button — verify ZERO hover jitter!
      if (ytMetrics.addRect && ytMetrics.addRect.width > 0) {
        const cx = Math.round(ytMetrics.addRect.left + ytMetrics.addRect.width / 2);
        const cy = Math.round(ytMetrics.addRect.top + ytMetrics.addRect.height / 2);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cx, y: cy });
        await sleep(160);
        const hoverTop = await cdp.eval(`const r = document.querySelector('#yt-add')?.getBoundingClientRect(); return r ? r.top : null;`);
        const drift = hoverTop !== null ? Math.abs(hoverTop - ytMetrics.addRect.top) : 999;
        record(vp.name, 'YT search arrow hover zero vertical jitter', drift < 2, `drift=${drift.toFixed(1)}px`);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 10 });
      }

      // C. Bottom Nav Parity & Centered PFP Peer Orbit Checks (<= 1120px)
      if (vp.width <= 1120) {
        const navMetrics = await cdp.eval(`
          const vw = window.innerWidth;
          const acct = document.getElementById('b-acct');
          const ar = acct ? acct.getBoundingClientRect() : null;
          const acctCenterDelta = ar ? Math.abs((ar.left + ar.width / 2) - vw / 2) : 999;
          const vis = id => {
            const el = document.getElementById(id);
            if (!el) return false;
            const cs = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
          };
          const leftOk = ['brand-home', 't-books', 't-cards'].every(vis) && !document.getElementById('t-anime') && !document.getElementById('t-yt');
          const rightOk = ['t-seed', 'b-feedback', 'b-set'].every(vis) && !vis('b-media-mode');
          return { acctCenterDelta, leftOk, rightOk };
        `);
        record(vp.name, 'Bottom nav centered PFP', navMetrics.acctCenterDelta <= 48, `delta=${Math.round(navMetrics.acctCenterDelta)}px`);
        record(vp.name, 'Bottom nav full vertical parity (Left + Right)', navMetrics.leftOk && navMetrics.rightOk, `left=${navMetrics.leftOk}, right=${navMetrics.rightOk}`);

        // Click centered PFP and assert Peer Orbit Artifact opens with luminous tether!
        await cdp.eval(`document.getElementById('b-acct')?.click();`);
        await sleep(260);
        const orbitMetrics = await cdp.eval(`
          const pop = document.getElementById('nav-peer-orbit-pop');
          const tether = document.getElementById('sango-orbit-tether');
          const orbs = pop ? pop.querySelectorAll('[data-nav-orbit-peer]').length : 0;
          const open = !!pop && !pop.hidden && pop.classList.contains('orbit-mode');
          const tetherShown = !!tether && tether.classList.contains('show');
          return { open, tetherShown, orbs };
        `);
        record(vp.name, 'Centered PFP opens Peer Orbit Artifact + tether', orbitMetrics.open && orbitMetrics.tetherShown && orbitMetrics.orbs >= 1, `open=${orbitMetrics.open}, tether=${orbitMetrics.tetherShown}, orbs=${orbitMetrics.orbs}`);
        if (vp.name === 'mobile-375' || vp.name === 'tablet-768') {
          await cdp.screenshot(path.join(SHOT_DIR, `${vp.name}-yt-orbit.png`));
        }
        await cdp.eval(`if (typeof closeNavPeerOrbit === 'function') closeNavPeerOrbit(false);`);
      }

      if (vp.name === 'desktop-1440' || vp.name === 'mobile-375') {
        await cdp.screenshot(path.join(SHOT_DIR, `${vp.name}-yt.png`));
      }

      // D. Player View Navbar Visibility + Liquid Glass Checkmark Pill Invariants
      await cdp.eval(`
        const v = document.getElementById('v-yt-play');
        if (v) { v.hidden = false; v.classList.remove('bg-playing'); }
      `);
      await sleep(120);
      const navOnPlayer = await cdp.eval(`
        const nav = document.getElementById('main-nav');
        if (!nav) return { ok: false, reason: 'missing' };
        const nr = nav.getBoundingClientRect();
        const cx = Math.min(window.innerWidth - 4, Math.max(4, nr.left + nr.width / 2));
        const cy = Math.min(window.innerHeight - 4, Math.max(4, nr.top + nr.height / 2));
        const hit = document.elementFromPoint(cx, cy);
        const ok = nr.width > 0 && nr.height > 0 && !!hit && nav.contains(hit);

        // Verify Liquid Glass + -> checkmark subscribe button & green subbed channel pill
        const subBtn = document.getElementById('yt-stage-sub-btn');
        const pill = document.getElementById('yt-stage-ch-pill');
        let checkOk = false;
        let checkDetail = 'missing';
        if (subBtn && pill) {
          const prevHidden = subBtn.hidden;
          const prevTrans = pill.style.transition;
          const plusEl = subBtn.querySelector('.ic-plus');
          const chkEl = subBtn.querySelector('.ic-chk');
          pill.style.transition = 'none';
          if (plusEl) plusEl.style.transition = 'none';
          if (chkEl) chkEl.style.transition = 'none';
          subBtn.hidden = false;
          pill.classList.remove('subbed');
          subBtn.classList.remove('on');
          void subBtn.offsetWidth;
          const unsubPlusVis = !!plusEl && parseFloat(getComputedStyle(plusEl).opacity) > 0.9;
          const unsubChkHid = !!chkEl && parseFloat(getComputedStyle(chkEl).opacity) < 0.1;
          pill.classList.add('subbed');
          subBtn.classList.add('on');
          void pill.offsetWidth;
          const sr = subBtn.getBoundingClientRect();
          const subPlusHid = !!plusEl && parseFloat(getComputedStyle(plusEl).opacity) < 0.1;
          const subChkVis = !!chkEl && parseFloat(getComputedStyle(chkEl).opacity) > 0.9;
          const noSubText = !/subscribe/i.test((subBtn.textContent || '').trim());
          const pillBorder = getComputedStyle(pill).borderColor || '';
          const greenPill = pillBorder.includes('52, 211, 153') || pillBorder.includes('16, 185, 129');
          checkOk = unsubPlusVis && unsubChkHid && subPlusHid && subChkVis && noSubText && sr.width >= 20 && sr.width <= 28 && sr.height >= 20 && sr.height <= 28 && greenPill;
          checkDetail = 'w=' + Math.round(sr.width) + ',plus->chk=' + (unsubPlusVis && subChkVis) + ',border=' + pillBorder;
          pill.classList.remove('subbed');
          subBtn.classList.remove('on');
          pill.style.transition = prevTrans;
          if (plusEl) plusEl.style.transition = '';
          if (chkEl) chkEl.style.transition = '';
          subBtn.hidden = prevHidden;
        }

        // Verify right-hand Recommended sidebar (absorbs extra width so video has zero sidebars) + inline comprehension pills + Theatre button
        const rBtnGone = !document.getElementById('yt-rail-toggle');
        const theatreBtn = document.getElementById('yc-theatre');
        const sideRail = document.getElementById('yt-side-rail');
        const stage = document.querySelector('#v-yt-play .yt-stage');
        const playerBox = document.getElementById('v-yt-play');
        let rightRailOk = true;
        let rightRailDetail = 'narrow';
        if (window.innerWidth > 1120 && sideRail && stage && playerBox) {
          playerBox.classList.remove('rail-hidden');
          // Probe rail via live renderYtNextStrip with sample items to verify Liquid Glass pill chips, 50/50 split & comprehension tag BELOW video stats!
          const prevItems = ytRelatedItems.slice();
          const prevVid = ytCurrentVideo;
          ytCurrentVideo = { id: 'vid0', channel: 'TestCreator', channel_id: 'UC_TEST' };
          ytRelatedItems = [
            { id: 'v1', title: 'テスト動画タイトル', channel: 'TestCreator', channel_id: 'UC_TEST', views: '10万', published: '6時間前', known_pct: 72, category: 'vlog', duration: '12:34' },
            { id: 'v2', title: '関連動画テスト', channel: 'OtherCh', channel_id: 'UC_OTHER', views: '5万', published: '1日前', known_pct: 48, category: 'essays', duration: '15:00' },
          ];
          renderYtNextStrip();
          const rr = sideRail.getBoundingClientRect();
          const sr0 = stage.getBoundingClientRect();
          const chipsWrap = sideRail.querySelector('.yt-rail-chips-wrap.shelf-carousel');
          const firstChip = sideRail.querySelector('.yt-rail-chip');
          const chipSq = !!(firstChip && (parseFloat(getComputedStyle(firstChip).borderRadius) || 0) === 0);
          const chipEdgesOk = !!(chipsWrap && chipSq && chipsWrap.querySelector('.shelf-edge.left') && chipsWrap.querySelector('.shelf-edge.right') && !chipsWrap.querySelector('.yt-rail-chips-next'));
          const chipsCnt = sideRail.querySelectorAll('.yt-rail-chip').length;
          const iframeSlot = document.getElementById('yt-iframe-slot');
          let iframeClipOk = false;
          if (iframeSlot) {
            const testIf = document.createElement('iframe');
            iframeSlot.appendChild(testIf);
            const slotR = iframeSlot.getBoundingClientRect();
            const ifR = testIf.getBoundingClientRect();
            iframeClipOk = getComputedStyle(iframeSlot).overflow === 'hidden' && ifR.top <= slotR.top - 150 && ifR.bottom >= slotR.bottom + 150;
            testIf.remove();
          }
          const badgeEl = sideRail.querySelector('.yt-rail-comp .yt-brain-badge');
          const statsEl = sideRail.querySelector('.yt-rail-stats');
          const thumbEl = sideRail.querySelector('.yt-rail-thumb');
          const metaEl = sideRail.querySelector('.yt-rail-meta');
          const badgeStatic = !!(badgeEl && getComputedStyle(badgeEl).position === 'static');
          const badgeBelowStats = !!(badgeEl && statsEl && badgeEl.getBoundingClientRect().top >= statsEl.getBoundingClientRect().bottom - 1);
          const metaPadTop = metaEl ? parseFloat(getComputedStyle(metaEl).paddingTop) : 0;
          const badgeH = badgeEl ? Math.round(badgeEl.getBoundingClientRect().height) : 0;
          const valEl = badgeEl ? badgeEl.querySelector('.mag-val') : null;
          const tierEl = badgeEl ? badgeEl.querySelector('.mag-tier') : null;
          const valR = valEl ? valEl.getBoundingClientRect() : null;
          const tierR = tierEl ? tierEl.getBoundingClientRect() : null;
          const badgeTextAligned = !!(valR && tierR && Math.abs((valR.top + valR.height / 2) - (tierR.top + tierR.height / 2)) <= 1.5);
          const cardEl = sideRail.querySelector('.yt-rail-card');
          const thumbFlushSq = !!(thumbEl && cardEl
            && (parseFloat(getComputedStyle(thumbEl).borderRadius) || 0) === 0
            && (parseFloat(getComputedStyle(cardEl).borderRadius) || 0) === 0
            && Math.abs(thumbEl.getBoundingClientRect().left - rr.left) <= 2
            && thumbEl.getBoundingClientRect().width >= metaEl.getBoundingClientRect().width);
          const ratio = sr0.height > 0 ? (sr0.width / sr0.height) : 0;
          const exact169 = Math.abs(ratio - (16 / 9)) < 0.04;
          rightRailOk = rBtnGone && !!theatreBtn && rr.width >= 380 && rr.left >= sr0.right - 2 && exact169 && badgeStatic && badgeBelowStats && thumbFlushSq && badgeTextAligned && !!chipsWrap && chipEdgesOk && iframeClipOk && chipsCnt >= 3 && metaPadTop >= 4 && badgeH >= 26 && badgeH <= 30;
          rightRailDetail = 'railW=' + Math.round(rr.width) + ',ratio=' + ratio.toFixed(2) + ',chips=' + chipsCnt + ',edges=' + chipEdgesOk + ',ifClip=' + iframeClipOk + ',flushSq=' + thumbFlushSq + ',txtAlign=' + badgeTextAligned + ',padT=' + metaPadTop + ',badgeH=' + badgeH;
          ytRelatedItems = prevItems;
          ytCurrentVideo = prevVid;
          renderYtNextStrip();
        }

        // Verify theatre mode fills margins edge-to-edge with zero rounded corners
        let theatreOk = false;
        let theatreDetail = 'missing';
        if (stage && playerBox) {
          playerBox.classList.add('rail-hidden');
          const sr = stage.getBoundingClientRect();
          const pr = playerBox.getBoundingClientRect();
          const br = getComputedStyle(stage).borderRadius || '';
          const leftGap = Math.abs(sr.left - pr.left);
          const rightGap = Math.abs(pr.right - sr.right);
          const noRadius = br === '0px' || br === '0px 0px 0px 0px';
          theatreOk = sr.width > 200 && leftGap <= 2 && rightGap <= 2 && noRadius;
          theatreDetail = 'lGap=' + Math.round(leftGap) + 'px,rGap=' + Math.round(rightGap) + 'px,radius=' + br;
          playerBox.classList.remove('rail-hidden');
        }

        // Verify horizontal navbar mode (<= 1120px) keeps subtitles BELOW media player (stage-sub-dock hidden)
        const stageDock = document.getElementById('yt-stage-sub');
        const dockHidden = !stageDock || getComputedStyle(stageDock).display === 'none';

        // Verify channel pill is centered in #yt-sub-head and subtitle select/+ circles match size & middle alignment
        const ytHead = document.getElementById('yt-sub-head');
        const headCenter = ytHead ? ytHead.querySelector('.yt-head-center') : null;
        let chCenterOk = false;
        let chCenterDetail = 'missing';
        if (ytHead && headCenter) {
          const hr = ytHead.getBoundingClientRect();
          const cr = headCenter.getBoundingClientRect();
          const delta = Math.abs((cr.left + cr.width / 2) - (hr.left + hr.width / 2));
          chCenterOk = cr.width > 40 && delta <= 6;
          chCenterDetail = 'delta=' + Math.round(delta) + 'px';
        }

        // Verify subtitle row select square (24x24, 6px radius) & dead-centered + circle (24x24, 12x12 SVG)
        let subBtnsOk = false;
        let subBtnsDetail = 'missing';
        const ytFeed = document.getElementById('yt-feed');
        if (ytFeed) {
          const probeRow = document.createElement('div');
          probeRow.className = 'sub-row past chain-sel';
          probeRow.innerHTML = '<div class="sub-row-inner"><button type="button" class="sub-chain-chk"><svg viewBox="0 0 24 24"></svg></button><div class="sub-meta-float"><button type="button" class="sub-card-btn"><svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button></div><div class="sub-text">発売となりました。めちゃめちゃいい。</div></div>';
          ytFeed.appendChild(probeRow);
          const chkEl = probeRow.querySelector('.sub-chain-chk');
          const plusEl = probeRow.querySelector('.sub-card-btn');
          const plusSvg = plusEl.querySelector('svg');
          const chkR = chkEl.getBoundingClientRect();
          const plusR = plusEl.getBoundingClientRect();
          const svgR = plusSvg.getBoundingClientRect();
          const txtR = probeRow.querySelector('.sub-text').getBoundingClientRect();
          const chkBr = parseFloat(getComputedStyle(chkEl).borderRadius) || 0;
          const plusBr = parseFloat(getComputedStyle(plusEl).borderRadius) || 0;
          const sameSize = Math.abs(chkR.width - plusR.width) <= 1 && Math.abs(chkR.height - plusR.height) <= 1 && Math.round(chkR.width) === 24;
          const chkSquare = chkBr >= 4 && chkBr <= 8;
          const plusCircle = plusBr >= 12;
          const svgCentered = Math.abs((svgR.left + svgR.width / 2) - (plusR.left + plusR.width / 2)) <= 0.6 && Math.abs((svgR.top + svgR.height / 2) - (plusR.top + plusR.height / 2)) <= 0.6;
          const midAligned = Math.abs((chkR.top + chkR.height / 2) - (plusR.top + plusR.height / 2)) <= 2;
          const nearMargins = Math.abs(txtR.left - chkR.right) <= 24 && Math.abs(plusR.left - txtR.right) <= 24;
          subBtnsOk = sameSize && chkSquare && plusCircle && svgCentered && midAligned && nearMargins;
          subBtnsDetail = 'chk=' + Math.round(chkR.width) + 'x' + Math.round(chkR.height) + '(r' + chkBr + '),plus=' + Math.round(plusR.width) + 'x' + Math.round(plusR.height) + ',svgC=' + svgCentered;
          probeRow.remove();
        }

        const v = document.getElementById('v-yt-play');
        if (v) v.hidden = true;
        return { ok, hitId: hit ? (hit.id || hit.className) : 'none', checkOk, checkDetail, theatreOk, theatreDetail, dockHidden, chCenterOk, chCenterDetail, subBtnsOk, subBtnsDetail, rightRailOk, rightRailDetail };
      `);
      record(vp.name, 'Navbar remains visible & unoccluded in video player', navOnPlayer.ok, `hit=${navOnPlayer.hitId}`);
      record(vp.name, 'Theatre mode fills margins edge-to-edge with 0px border-radius', navOnPlayer.theatreOk, navOnPlayer.theatreDetail);
      if (vp.width > 1120) {
        record(vp.name, 'Right-hand Recommended sidebar + Theatre toggle (no R button)', navOnPlayer.rightRailOk, navOnPlayer.rightRailDetail);
      }
      if (vp.width <= 1120) {
        record(vp.name, 'Horizontal nav mode places subtitles under player (not over video)', navOnPlayer.dockHidden, `stageSubHidden=${navOnPlayer.dockHidden}`);
        if (vp.name === 'tablet-768') {
          const hDrag = await cdp.eval(`
            const nav = document.getElementById('main-nav');
            const topZ = document.getElementById('nav-zone-top');
            const botZ = document.getElementById('nav-zone-bot');
            const books = document.getElementById('t-books');
            const bset = document.getElementById('b-set');
            const acct = document.getElementById('b-acct');
            const brand = document.getElementById('brand-home');
            const br0 = books.getBoundingClientRect();
            const sr0 = bset.getBoundingClientRect();
            const origKey = typeof mingoBarStorageKey === 'function' ? mingoBarStorageKey() : null;
            const origSaved = origKey ? localStorage.getItem(origKey) : null;

            books.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: br0.left + br0.width / 2, clientY: br0.top + br0.height / 2, pointerId: 88 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: sr0.left + sr0.width / 2, clientY: br0.top + br0.height / 2, pointerId: 88 }));
            const ovVis = getComputedStyle(topZ).overflowX === 'visible' && getComputedStyle(nav).overflowX === 'visible';
            const movedRight = books.getBoundingClientRect().left > acct.getBoundingClientRect().right - 8;
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: sr0.left + sr0.width / 2, clientY: br0.top + br0.height / 2, pointerId: 88 }));
            const inRightZone = botZ.contains(books);
            const anchorsSafe = topZ.firstElementChild === brand && acct.parentElement === nav;

            if (origKey) {
              if (origSaved === null) localStorage.removeItem(origKey);
              else localStorage.setItem(origKey, origSaved);
              if (typeof applyMingoBarOrder === 'function') applyMingoBarOrder();
            }
            return { ok: ovVis && movedRight && inRightZone && anchorsSafe, detail: 'ovVis=' + ovVis + ',movedR=' + movedRight + ',inRight=' + inRightZone + ',anchors=' + anchorsSafe };
          `);
          record(vp.name, 'Horizontal bottom nav drag moves misc icon cleanly across PFP without clipping', hDrag.ok, hDrag.detail);
        }
      }
      if (vp.name === 'desktop-1440') {
        record(vp.name, 'Player subscribe is Liquid Glass checkmark + green subbed pill', navOnPlayer.checkOk, navOnPlayer.checkDetail);
        record(vp.name, 'Channel pill dead-centered in player header', navOnPlayer.chCenterOk, navOnPlayer.chCenterDetail);
        record(vp.name, 'Subtitle select & + are matching 24px circles beside text margins', navOnPlayer.subBtnsOk, navOnPlayer.subBtnsDetail);

        // Verify Borderless Channel Banner Hero + Top-Left Back Icon + Big Circular Sub/Hide Orbs
        await cdp.eval(`
          if (typeof setTab === 'function') setTab('yt');
          if (typeof openYtChannel === 'function') openYtChannel('UCFo4kqllbcQ4nV83WCyraiw', 'さいとうなおき2');
        `);
        await sleep(2200);
        const chHeroMetrics = await cdp.eval(`
          const hero = document.getElementById('yt-ch-hero');
          const img = hero ? hero.querySelector('.yt-ch-hero-img') : null;
          const back = document.getElementById('yt-ch-top-back');
          const bar = document.querySelector('#v-yt .yt-bar');
          const av = hero ? hero.querySelector('.yt-ch-spot-av') : null;
          const sub = document.getElementById('yt-ch-sub-btn');
          const blk = document.getElementById('yt-ch-blk-btn');
          const hr = hero ? hero.getBoundingClientRect() : null;
          const br = back ? back.getBoundingClientRect() : null;
          const sr = bar ? bar.getBoundingClientRect() : null;
          const avr = av ? av.getBoundingClientRect() : null;
          const subR = sub ? sub.getBoundingClientRect() : null;
          const blkR = blk ? blk.getBoundingClientRect() : null;
          const heroCs = hero ? getComputedStyle(hero) : null;
          const borderless = !!(hero && hr && parseFloat(heroCs.borderRadius) === 0 && parseFloat(heroCs.borderTopWidth) === 0 && Math.abs(hr.width - (window.innerWidth - 68)) <= 4);
          const hasImg = !!(img && img.src && img.src.startsWith('http'));
          const backAligned = !!(back && !back.hidden && br && sr && back.textContent.trim() === '' && Math.abs((br.top + br.height / 2) - (sr.top + sr.height / 2)) <= 3 && br.left < sr.left);
          const expandedPfp = !!(avr && avr.width >= 96);
          const orbsMatch = !!(subR && blkR && Math.round(subR.width) >= 48 && Math.abs(subR.width - blkR.width) <= 1 && Math.abs(subR.height - blkR.height) <= 1 && subR.right <= blkR.left);
          return {
            ok: borderless && hasImg && backAligned && expandedPfp && orbsMatch,
            detail: 'borderless=' + borderless + ',img=' + hasImg + ',back=' + backAligned + ',pfp=' + (avr ? Math.round(avr.width) : 0) + 'px,orbs=' + (subR ? Math.round(subR.width) : 0) + '/' + (blkR ? Math.round(blkR.width) : 0)
          };
        `);
        const chShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOT_DIR, 'desktop-1440-channel.png'), Buffer.from(chShot.data, 'base64'));
        await cdp.eval(`
          const back = document.getElementById('yt-ch-top-back');
          if (back) back.click();
        `);
        await sleep(300);
        const backClosed = await cdp.eval(`
          const back = document.getElementById('yt-ch-top-back');
          return !!(back && back.hidden && !document.getElementById('v-yt')?.classList.contains('in-channel'));
        `);
        record(vp.name, 'Channel page uses borderless banner hero, top-left back icon, expanded PFP & matching orbs', chHeroMetrics.ok && backClosed, `${chHeroMetrics.detail}, closed=${backClosed}`);

        // Verify Overhauled Miniplayer: no stage render bug, BL->TR resize, Liquid Glass play + prev/next subs, flush subtitle bar (no furigana) + right Anki +
        const pipMetrics = await cdp.eval(`
          const pip = document.getElementById('mini-pip');
          const vyt = document.getElementById('v-yt-play');
          const subTab = document.getElementById('pip-sub-tab');
          const subLine = document.getElementById('pip-sub-line');
          const title = document.getElementById('pip-title');
          const playBtn = document.getElementById('pip-play');
          if (!pip || !vyt || !subTab || !subLine) return { ok: false, detail: 'missing' };
          pipPos = null;
          pipWidth = 336;
          pip.hidden = false;
          pip.classList.add('yt-pip-overlay', 'pip-paused', 'has-sub');
          vyt.hidden = false;
          vyt.classList.add('bg-playing', 'pip-active', 'has-sub');
          if (title) title.textContent = 'Miniplayer QA Preview';
          if (playBtn) playBtn.innerHTML = PIP_IC_PLAY;
          subTab.hidden = false;
          subLine.innerHTML = '<span class="tok"><ruby>印刷<rt>いんさつ</rt></ruby></span>した<span class="tok"><ruby>後<rt>あと</rt></ruby></span>に';
          applyPipPos();

          const vidBox = pip.querySelector('.pip-video-box');
          const stage = vyt.querySelector('.yt-stage');
          const amb = vyt.querySelector('.stage-ambient-canvas');
          const vr = vidBox.getBoundingClientRect();
          const sr = stage.getBoundingClientRect();
          const tr = subTab.getBoundingClientRect();
          const rtEl = subLine.querySelector('rt');
          const mineBtn = document.getElementById('pip-mine');
          const prevSub = document.getElementById('pip-prev-sub');
          const nextSub = document.getElementById('pip-next-sub');
          const pr = prevSub.getBoundingClientRect();
          const plyr = playBtn.getBoundingClientRect();
          const nr = nextSub.getBoundingClientRect();
          const mr = mineBtn.getBoundingClientRect();

          const stageMatches = Math.abs(sr.height - vr.height) <= 2 && Math.abs(sr.width - vr.width) <= 2;
          const ambHidden = !amb || getComputedStyle(amb).display === 'none';
          const noBottomBar = !pip.querySelector('.pip-bot') && !pip.querySelector('.pip-hint');
          const centerCtrlsOk = pr.right <= plyr.left && plyr.right <= nr.left && Math.round(plyr.width) === 48;
          const flushSubOk = Math.abs(tr.width - vr.width) <= 1 && Math.abs(tr.top - vr.bottom) <= 2;
          const noFurigana = !rtEl || getComputedStyle(rtEl).display === 'none';
          const mineRightOk = mr.left > tr.left + tr.width * 0.7 && mr.right <= tr.right;

          // Verify default fresh open appears in top-right corner!
          const initR = pip.getBoundingClientRect();
          const defaultTopRight = initR.top <= 26 && (window.innerWidth - initR.right) <= 28;

          // Verify resize keeps TOP-RIGHT corner (where the buttons are!) strictly pinned while BL shrinks toward TR!
          const sizeBtnEl = document.getElementById('pip-size-btn');
          const sb0 = sizeBtnEl.getBoundingClientRect();
          resizePipAnchorTopRight(440);
          const midR = pip.getBoundingClientRect();
          const sb1 = sizeBtnEl.getBoundingClientRect();
          resizePipAnchorTopRight(272);
          const shrunkR = pip.getBoundingClientRect();
          const sb2 = sizeBtnEl.getBoundingClientRect();
          resizePipAnchorTopRight(440);
          const afterR = pip.getBoundingClientRect();
          const resizePinnedTR = midR.width > initR.width + 50
            && Math.abs(midR.right - initR.right) <= 2
            && Math.abs(midR.top - initR.top) <= 2
            && Math.abs(shrunkR.right - initR.right) <= 2
            && Math.abs(shrunkR.top - initR.top) <= 2
            && shrunkR.left > midR.left + 100
            && shrunkR.bottom < midR.bottom - 50
            && Math.abs(sb1.left - sb0.left) <= 2 && Math.abs(sb1.top - sb0.top) <= 2
            && Math.abs(sb2.left - sb0.left) <= 2 && Math.abs(sb2.top - sb0.top) <= 2;

          // Test clicking anywhere on miniplayer video box (outside play/controls) returns to full player
          let clickReturned = false;
          const origSetTab = window.setTab;
          let calledTab = null;
          window.setTab = t => { calledTab = t; };
          const clickPt = { bubbles: true, clientX: afterR.left + 20, clientY: afterR.top + 45, pointerId: 99 };
          vidBox.dispatchEvent(new PointerEvent('pointerdown', clickPt));
          vidBox.dispatchEvent(new PointerEvent('pointerup', clickPt));
          clickReturned = calledTab === 'yt-play';
          window.setTab = origSetTab;

          return {
            ok: stageMatches && ambHidden && noBottomBar && centerCtrlsOk && flushSubOk && noFurigana && mineRightOk && defaultTopRight && resizePinnedTR && clickReturned,
            detail: 'topRight=' + defaultTopRight + ',stage=' + stageMatches + ',ctrls=' + centerCtrlsOk + ',flush=' + flushSubOk + ',noFuri=' + noFurigana + ',pinTR=' + resizePinnedTR + ',clickRet=' + clickReturned
          };
        `);
        const pipShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOT_DIR, 'desktop-1440-pip.png'), Buffer.from(pipShot.data, 'base64'));
        await cdp.eval(`
          const pip = document.getElementById('mini-pip');
          const vyt = document.getElementById('v-yt-play');
          const subTab = document.getElementById('pip-sub-tab');
          if (pip) { pip.hidden = true; pip.classList.remove('yt-pip-overlay', 'pip-paused', 'has-sub'); }
          if (vyt) { vyt.hidden = true; vyt.classList.remove('bg-playing', 'pip-active', 'has-sub'); }
          if (subTab) subTab.hidden = true;
          pipPos = null; pipWidth = 336;
        `);
        record(vp.name, 'Miniplayer render fix, BL->TR resize, Liquid Glass play+sub ctrls & flush no-furigana bar', pipMetrics.ok, pipMetrics.detail);

        // Verify sticky YT top bar on scroll + search results Liquid Glass + on left of search & top-left return button (no Save tab bar)
        const stickySearchMetrics = await cdp.eval(`
          if (typeof setTab === 'function') setTab('yt');
          window.scrollTo(0, 600);
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const barScrolledR = document.querySelector('#v-yt .yt-bar')?.getBoundingClientRect();
          const stickyOk = !!(barScrolledR && Math.abs(barScrolledR.top - 14) <= 3 && window.scrollY >= 200);
          window.scrollTo(0, 0);

          // Simulate active search results
          ytSearchQuery = 'Hello';
          ytSearchResults = [{ id: 'test1234567', title: 'Test Search Video', channel: 'Test', channel_id: 'UC123', duration: 120 }];
          renderYtGrid();
          const noTraceBar = !document.getElementById('yt-search-trace');
          const backBtn = document.getElementById('yt-ch-top-back');
          const saveBtn = document.getElementById('yt-save-tab-ok');
          const barEl = document.querySelector('#v-yt .yt-bar');
          const backR = backBtn?.getBoundingClientRect();
          const saveR = saveBtn?.getBoundingClientRect();
          const barR = barEl?.getBoundingClientRect();
          const searchUiOk = noTraceBar
            && backBtn && !backBtn.hidden && backR.width >= 44
            && saveBtn && !saveBtn.hidden && Math.round(saveR.width) === 46 && Math.round(saveR.height) === 46
            && saveR.right <= barR.left && (barR.left - saveR.right) <= 14
            && backR.right < saveR.left;

          // Clicking top-left back returns cleanly to ImmersionTube home
          if (backBtn) backBtn.click();
          const clearedOk = ytSearchResults === null && backBtn.hidden && saveBtn.hidden;
          return {
            ok: stickyOk && searchUiOk && clearedOk,
            detail: 'stickyTop=' + (barScrolledR ? Math.round(barScrolledR.top) : -1) + 'px(y=' + Math.round(window.scrollY) + '),searchUi=' + searchUiOk + ',cleared=' + clearedOk
          };
        `);
        record(vp.name, 'YT top bar sticks on scroll & search shows top-left back + left Liquid Glass + (no Save tab bar)', stickySearchMetrics.ok, stickySearchMetrics.detail);

        // Verify Merged Watch Hub (Logo replaces separate Anime/YT nav icons + top-left Liquid Glass toggle between Anime <-> ImmersionTube)
        await cdp.eval(`if (typeof setTab === 'function') setTab('anime');`);
        await sleep(700);
        const animeShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOT_DIR, 'desktop-1440-anime.png'), Buffer.from(animeShot.data, 'base64'));
        const mergerCheck = await cdp.eval(`
          const noSeparateIcons = !document.getElementById('t-anime') && !document.getElementById('t-yt');
          const brand = document.getElementById('brand-home');
          const acct = document.getElementById('b-acct');
          const books = document.getElementById('t-books');
          const setBtn = document.getElementById('b-set');
          const mediaBtn = document.getElementById('b-media-mode');
          const br = brand?.getBoundingClientRect();
          const acr = acct?.getBoundingClientRect();
          const bkr = books?.getBoundingClientRect();
          const sr = setBtn?.getBoundingClientRect();
          const sidebarLayoutOk = !!(br && acr && bkr && sr
            && acr.top < 40
            && bkr.top > window.innerHeight * 0.45
            && br.top > sr.top
            && Math.round(br.width) >= 46
            && (!mediaBtn || getComputedStyle(mediaBtn).display === 'none'));
          const animeToYt = document.getElementById('anime-to-yt-btn');
          const animePills = document.querySelector('#anime-top-row .watch-hub-pills');
          const animeBar = document.querySelector('#v-anime .yt-bar');
          const ar = animePills?.getBoundingClientRect();
          const abr = animeBar?.getBoundingClientRect();
          const animeBtns = animePills ? [...animePills.querySelectorAll('button')] : [];
          const animeIconOnly = animeBtns.length === 2 && animeBtns.every(b => b.textContent.trim() === '' && !!b.querySelector('svg'));
          const animeCentered = !!(ar && Math.abs((ar.left + ar.width / 2) - (68 + (window.innerWidth - 68) / 2)) <= 6);
          const animeSearchLeft = !!(abr && ar && abr.right < ar.left);
          const animeQ = document.getElementById('anime-q');
          const animeNoPlaceholder = !!(animeQ && animeQ.getAttribute('placeholder') === '');
          const animeBtnOk = !!(animeToYt && !animeToYt.hidden && animeIconOnly && animeCentered && animeSearchLeft && animeNoPlaceholder);
          const preBarRect = abr ? { l: Math.round(abr.left), t: Math.round(abr.top), w: Math.round(abr.width) } : null;
          const prePillRect = ar ? { l: Math.round(ar.left), t: Math.round(ar.top), w: Math.round(ar.width) } : null;
          if (animeToYt) animeToYt.click();
          // Mid-transition check: top bar (toggle pill + search bar) stays opacity=1 & untouched while body transitions!
          await new Promise(r => setTimeout(r, 95));
          const midTopCs = getComputedStyle(document.getElementById('anime-top-row'));
          const topStaysPinned = parseFloat(midTopCs.opacity) === 1 && midTopCs.filter === 'none';
          return { noSeparateIcons, brandSelected: brand?.getAttribute('aria-selected') === 'true', animeBtnOk: animeBtnOk && topStaysPinned, sidebarLayoutOk, preBarRect, prePillRect };
        `);
        await sleep(900);
        const mergerYtCheck = await cdp.eval(`
          const ytToAnime = document.getElementById('yt-to-anime-btn');
          const ytPills = document.querySelector('#yt-top-row .watch-hub-pills');
          const chBack = document.getElementById('yt-ch-top-back');
          const pr = ytPills?.getBoundingClientRect();
          const barR = document.querySelector('#v-yt .yt-bar')?.getBoundingClientRect();
          const ytBtns = ytPills ? [...ytPills.querySelectorAll('button')] : [];
          const ytIconOnly = ytBtns.length === 2 && ytBtns.every(b => b.textContent.trim() === '' && !!b.querySelector('svg'));
          const ytCentered = !!(pr && Math.abs((pr.left + pr.width / 2) - (68 + (window.innerWidth - 68) / 2)) <= 6);
          const ytBtnOk = curTab === 'yt' && !!(ytToAnime && !ytToAnime.hidden && chBack?.hidden && pr && barR && ytIconOnly && ytCentered && barR.right < pr.left && Math.abs((pr.top + pr.height / 2) - (barR.top + barR.height / 2)) <= 3);
          const postBarRect = barR ? { l: Math.round(barR.left), t: Math.round(barR.top), w: Math.round(barR.width) } : null;
          const postPillRect = pr ? { l: Math.round(pr.left), t: Math.round(pr.top), w: Math.round(pr.width) } : null;
          if (ytToAnime) ytToAnime.click();
          return { ytBtnOk, postBarRect, postPillRect };
        `);
        const barsPixelLocked = !!(mergerCheck.preBarRect && mergerYtCheck.postBarRect
          && Math.abs(mergerCheck.preBarRect.l - mergerYtCheck.postBarRect.l) <= 1
          && Math.abs(mergerCheck.preBarRect.t - mergerYtCheck.postBarRect.t) <= 1
          && Math.abs(mergerCheck.preBarRect.w - mergerYtCheck.postBarRect.w) <= 1
          && mergerCheck.prePillRect && mergerYtCheck.postPillRect
          && Math.abs(mergerCheck.prePillRect.l - mergerYtCheck.postPillRect.l) <= 1
          && Math.abs(mergerCheck.prePillRect.t - mergerYtCheck.postPillRect.t) <= 1);
        await sleep(900);
        const returnedAnime = await cdp.eval(`return curTab === 'anime';`);
        record(vp.name, 'Merged Anime+YT into bottom Coral logo, top PFP, bottom Dict & persistent top bar transition', mergerCheck.noSeparateIcons && mergerCheck.brandSelected && mergerCheck.sidebarLayoutOk && mergerCheck.animeBtnOk && mergerYtCheck.ytBtnOk && barsPixelLocked && returnedAnime, `noIcons=${mergerCheck.noSeparateIcons},sidebar=${mergerCheck.sidebarLayoutOk},animeBtn=${mergerCheck.animeBtnOk},ytBtn=${mergerYtCheck.ytBtnOk},pixelLock=${barsPixelLocked},backAnime=${returnedAnime}`);

        // Verify solid-locked User PFP & Coral logo, tray-only highlight, zero-jitter peer/misc drag, Anime rail, base-text button alignment & Ocean Blue T1 + Yellow Learning
        const navLockCheck = await cdp.eval(`
          const nav = document.getElementById('main-nav');
          const topZ = document.getElementById('nav-zone-top');
          const botZ = document.getElementById('nav-zone-bot');
          const peerTray = document.getElementById('nav-group-peers');
          const miscTray = document.getElementById('nav-group-misc');
          const acct = document.getElementById('b-acct');
          const brand = document.getElementById('brand-home');
          const divEl = document.getElementById('nav-div-friends');
          const origKey = typeof mingoBarStorageKey === 'function' ? mingoBarStorageKey() : null;
          const origSaved = origKey ? localStorage.getItem(origKey) : null;

          // 1. User PFP and Sango Logo MUST be solid locked & OUTSIDE highlight trays
          const tryDrag = (el, toY, inspectMid) => {
            const r = el.getBoundingClientRect();
            el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, pointerId: 77 }));
            nav.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: r.left + r.width / 2, clientY: toY, pointerId: 77 }));
            const wasDragging = el.classList.contains('nav-dragging');
            const midRes = inspectMid ? inspectMid() : null;
            nav.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: r.left + r.width / 2, clientY: toY, pointerId: 77 }));
            return { wasDragging, midRes };
          };
          const acctLocked = !tryDrag(acct, 400).wasDragging && peerTray && !peerTray.contains(acct);
          const brandLocked = !tryDrag(brand, 200).wasDragging && miscTray && !miscTray.contains(brand);

          // 2. Holding 2nd peer at top shifts top peer down, highlights ONLY #nav-group-peers (never #b-acct!), and commits strictly below divider
          const peersBefore = peerTray ? [...peerTray.querySelectorAll('[data-nav-group="peer"]')] : [];
          let peerOk = true;
          if (peersBefore.length >= 2) {
            const firstPeer = peersBefore[0];
            const secondPeer = peersBefore[1];
            const res = tryDrag(secondPeer, 0, () => ({
              trayLit: peerTray.classList.contains('group-active') && !topZ.classList.contains('group-active'),
              firstShiftedDown: (firstPeer.style.transform || '').includes('translateY(') && !firstPeer.style.transform.includes('-'),
            }));
            const peersAfter = [...peerTray.querySelectorAll('[data-nav-group="peer"]')];
            const acctR = acct.getBoundingClientRect();
            const divR = divEl.getBoundingClientRect();
            const p0R = peersAfter[0].getBoundingClientRect();
            peerOk = !!(res.midRes?.trayLit && res.midRes?.firstShiftedDown)
              && peersAfter[0] === secondPeer && topZ.firstElementChild === acct
              && p0R.top >= divR.bottom - 2 && divR.top >= acctR.bottom - 2;
          }

          // 3. Dragging #t-books below #brand-home highlights ONLY #nav-group-misc (never #brand-home!) & keeps #brand-home last
          const books = document.getElementById('t-books');
          const mRes = tryDrag(books, window.innerHeight + 100, () => ({
            trayLit: miscTray && miscTray.classList.contains('group-active') && !botZ.classList.contains('group-active'),
          }));
          const miscAfter = miscTray ? [...miscTray.querySelectorAll('[data-nav-group="misc"]')] : [];
          const miscOk = !!(mRes.midRes?.trayLit)
            && miscAfter[miscAfter.length - 1] === books && botZ.lastElementChild === brand
            && books.getBoundingClientRect().bottom <= brand.getBoundingClientRect().top + 2;

          // 4 & 5. Verify Anime player flush margins (0px padding, exact 16:9, zero bars), right-hand Episodes rail,
          //        base-text button alignment (not furigana!) & Ocean Blue T1 + Yellow Learning highlights!
          const animeRail = document.getElementById('anime-side-rail');
          const lcTheatre = document.getElementById('lc-theatre');
          const vSubs = document.getElementById('v-subs');
          let animeRailOk = false;
          let stageAlignOk = false;
          let alignDetail = '';
          const libList = state?.library || [];
          if (animeRail && lcTheatre && vSubs && libList.length) {
            const firstAnime = libList.find(a => (a.episodes || []).some(e => e.available));
            if (firstAnime) {
              const prevTrack = currentTrack;
              const prevHid = vSubs.hidden;
              const prevCls = vSubs.className;
              const ep = firstAnime.episodes.find(e => e.available);
              currentTrack = { anime: firstAnime, ep };
              vSubs.hidden = false;
              vSubs.className = 'vid-mode';
              if (typeof updateLocalFoldUI === 'function') updateLocalFoldUI();
              if (typeof renderAnimeSideRail === 'function') renderAnimeSideRail(false);
              const lvw = document.getElementById('local-vid-wrap');
              const prevLvwHid = lvw ? lvw.hidden : true;
              if (lvw) lvw.hidden = false;
              const arR = animeRail.getBoundingClientRect();
              const lr = lvw ? lvw.getBoundingClientRect() : null;
              const vPadL = parseFloat(getComputedStyle(vSubs).paddingLeft) || 0;
              const arRatio = lr && lr.height > 0 ? (lr.width / lr.height) : 0;
              const epCards = animeRail.querySelectorAll('.yt-rail-card').length;
              const epThumb = animeRail.querySelector('.yt-rail-thumb');
              const epFlush = !!(epThumb && (parseFloat(getComputedStyle(epThumb).borderRadius) || 0) === 0 && Math.abs(epThumb.getBoundingClientRect().left - arR.left) <= 2);
              animeRailOk = vPadL === 0 && arR.width >= 380 && Math.abs(arRatio - 16/9) < 0.05 && epCards >= 1 && epFlush;

              // Check in-video stage-sub-dock while #v-subs & #local-vid-wrap are visibly mounted!
              const stDock = document.getElementById('local-stage-sub');
              if (stDock) {
                const prevHtml = stDock.innerHTML;
                stDock.innerHTML = '<button class="stage-sub-chk"></button><div class="sub-row t1"><div class="sub-row-inner"><div class="sub-text"><span class="tok st-unknown"><ruby>楽<rt>たの</rt></ruby>しんで</span><span class="tok st-learning"><ruby>帰<rt>かえ</rt></ruby>る</span></div></div></div><button class="stage-sub-mine"></button>';
                if (typeof alignDockButtonsToBaseText === 'function') alignDockButtonsToBaseText(stDock);
                const chk = stDock.querySelector('.stage-sub-chk');
                const mine = stDock.querySelector('.stage-sub-mine');
                const t1Tok = stDock.querySelector('.tok.st-unknown');
                const lrnTok = stDock.querySelector('.tok.st-learning');
                const br = parseFloat(getComputedStyle(chk).borderRadius) || 0;
                const t1Bg = getComputedStyle(t1Tok, '::before').backgroundColor || '';
                const lrnBg = getComputedStyle(lrnTok, '::before').backgroundColor || '';
                const oceanBlueOk = t1Bg.includes('14, 165, 233');
                const yellowLrnOk = lrnBg.includes('250, 204, 21');
                const btnTopVar = parseFloat(stDock.style.getPropertyValue('--sub-btn-top')) || 0;
                const dr = stDock.getBoundingClientRect();
                const centeredOnBase = btnTopVar > dr.height * 0.5 && btnTopVar < dr.height;
                const sameY = Math.abs(chk.getBoundingClientRect().top - mine.getBoundingClientRect().top) <= 1;
                stageAlignOk = br >= 4 && br <= 8 && oceanBlueOk && yellowLrnOk && centeredOnBase && sameY;
                alignDetail = 'br=' + br + ',blue=' + oceanBlueOk + ',yel=' + yellowLrnOk + ',top=' + btnTopVar.toFixed(1) + '/' + dr.height.toFixed(1);
                stDock.innerHTML = prevHtml;
                stDock.style.removeProperty('--sub-btn-top');
              }

              if (lvw) lvw.hidden = prevLvwHid;
              vSubs.hidden = prevHid;
              vSubs.className = prevCls;
              currentTrack = prevTrack;
            }
          }

          // Restore original layout
          if (origKey) {
            if (origSaved === null) localStorage.removeItem(origKey);
            else localStorage.setItem(origKey, origSaved);
            if (typeof applyMingoBarOrder === 'function') applyMingoBarOrder();
          }
          return {
            ok: acctLocked && brandLocked && peerOk && miscOk && stageAlignOk && animeRailOk,
            detail: 'acctLock=' + acctLocked + ',brandLock=' + brandLocked + ',peer=' + peerOk + ',misc=' + miscOk + ',subAlignHl=' + stageAlignOk + '(' + alignDetail + '),animeRail=' + animeRailOk
          };
        `);
        record(vp.name, 'Nav trays/drag, Anime flush rail, base-text sub buttons & Ocean Blue T1 + Yellow Learning', navLockCheck.ok, navLockCheck.detail);

        // Real mouse hover+drag test on #t-books to ensure CSS :hover NEVER overrides drag translateY!
        const booksPos = await cdp.eval(`
          const b = document.getElementById('t-books');
          const r = b ? b.getBoundingClientRect() : null;
          return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, origTop: Math.round(r.top) } : null;
        `);
        let realMiscVisualOk = false;
        let realMiscDetail = 'no-books';
        if (booksPos) {
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: booksPos.x, y: booksPos.y });
          await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: booksPos.x, y: booksPos.y, button: 'left', clickCount: 1 });
          for (let dy = 20; dy <= 200; dy += 30) {
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: booksPos.x, y: booksPos.y + dy, buttons: 1 });
            await sleep(16);
          }
          const midCheck = await cdp.eval(`
            const b = document.getElementById('t-books');
            const br = b.getBoundingClientRect();
            const brandR = document.getElementById('brand-home').getBoundingClientRect();
            return { top: Math.round(br.top), bot: Math.round(br.bottom), brandTop: Math.round(brandR.top) };
          `);
          await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: booksPos.x, y: booksPos.y + 200, button: 'left', clickCount: 1 });
          await sleep(100);
          // Restore default order cleanly
          await cdp.eval(`
            const k = typeof mingoBarStorageKey === 'function' ? mingoBarStorageKey() : null;
            if (k) localStorage.removeItem(k);
            if (typeof navLayoutState !== 'undefined') navLayoutState.misc = DEFAULT_MISC_NAV_ORDER.slice();
            if (typeof syncNavAcctPosition === 'function') syncNavAcctPosition();
          `);
          realMiscVisualOk = (midCheck.top - booksPos.origTop) >= 120 && midCheck.bot <= midCheck.brandTop + 6;
          realMiscDetail = 'origTop=' + booksPos.origTop + ',dragTop=' + midCheck.top + ',brandTop=' + midCheck.brandTop;
        }
        record(vp.name, 'Real mouse drag moves misc button visually (no :hover transform lock) & stops above Coral logo', realMiscVisualOk, realMiscDetail);

        // Verify per-mode subtitle settings caching (Anime vs ImmersionTube) & Coral Sango browser/mobile icons
        const subCacheCheck = await cdp.eval(`
          const origPrefs = JSON.parse(JSON.stringify(userPrefs));
          const prevTab = curTab;
          // 1. Set distinct subtitle prefs in Anime mode
          curTab = 'subs';
          activateSubModePrefs('anime', false);
          userPrefs.sub_font_size = 26;
          userPrefs.sub_height_pct = 12;
          snapshotSubModePrefs('anime');
          applyUserPrefs(false);
          const animePill = document.getElementById('sg-mode-pill')?.textContent || '';

          // 2. Switch to ImmersionTube mode and set distinct subtitle prefs
          curTab = 'yt-play';
          activateSubModePrefs('yt', false);
          userPrefs.sub_font_size = 17;
          userPrefs.sub_height_pct = 4;
          snapshotSubModePrefs('yt');
          applyUserPrefs(false);
          const ytPill = document.getElementById('sg-mode-pill')?.textContent || '';

          // 3. Switch back to Anime -> MUST restore 26px / 12%, then back to YT -> MUST restore 17px / 4%!
          curTab = 'subs';
          activateSubModePrefs('anime', false);
          const backAnimeSz = userPrefs.sub_font_size;
          const backAnimeH = userPrefs.sub_height_pct;
          curTab = 'yt-play';
          activateSubModePrefs('yt', false);
          const backYtSz = userPrefs.sub_font_size;
          const backYtH = userPrefs.sub_height_pct;

          // 4. Verify head icon links carry cache-busted Coral v=coral2
          const favHref = document.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href') || '';
          const appleHref = document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') || '';
          const manHref = document.querySelector('link[rel="manifest"]')?.getAttribute('href') || '';
          const iconsOk = favHref.includes('v=coral2') && appleHref.includes('v=coral2') && manHref.includes('v=coral2');

          // Restore original prefs cleanly
          curTab = prevTab;
          userPrefs = origPrefs;
          applyUserPrefs(false);
          const ok = backAnimeSz === 26 && backAnimeH === 12 && backYtSz === 17 && backYtH === 4 && animePill === 'Anime' && ytPill === 'ImmersionTube' && iconsOk;
          return {
            ok,
            detail: 'anime=' + backAnimeSz + 'px/' + backAnimeH + '%(' + animePill + '),yt=' + backYtSz + 'px/' + backYtH + '%(' + ytPill + '),icons=' + iconsOk
          };
        `);
        record(vp.name, 'Subtitle settings cached per mode (Anime vs YT) & Coral browser/mobile bookmark icons', subCacheCheck.ok, subCacheCheck.detail);

        // Verify interactive vertical & horizontal fault-line resizers (resize + snap-hide lock + edge unlock) on BOTH YT & Anime!
        const faultCheck = await cdp.eval(`
          const testMode = (mode) => {
            const isYt = mode === 'yt';
            const root = document.getElementById(isYt ? 'v-yt-play' : 'v-subs');
            const vSplit = document.getElementById(isYt ? 'yt-v-splitter' : 'local-v-splitter');
            const hSplit = document.getElementById(isYt ? 'yt-h-splitter' : 'local-h-splitter');
            const rail = document.getElementById(isYt ? 'yt-side-rail' : 'anime-side-rail');
            const subBox = document.getElementById(isYt ? 'yt-scroll' : 'sub-scroll');
            const body = root?.querySelector(isYt ? '.yt-play-body' : '.sub-body');
            const main = root?.querySelector(isYt ? '.yt-play-main' : '.sub-main-col');
            if (!root || !vSplit || !hSplit || !rail || !subBox || !body || !main) return { ok: false, detail: 'missing' };

            const prevHid = root.hidden;
            const prevCls = root.className;
            const prevTrack = currentTrack;
            const lvw = !isYt ? document.getElementById('local-vid-wrap') : null;
            const prevLvwHid = lvw ? lvw.hidden : false;
            const prevPane = JSON.parse(JSON.stringify(playerPaneStates[mode]));
            root.hidden = false;
            root.classList.remove('bg-playing', 'audio-only', 'pip-active', 'subs-off', 'rail-hidden', 'prev-subs-hidden');
            if (!isYt) { root.classList.add('vid-mode'); if (lvw) lvw.hidden = false; }
            playerPaneStates[mode] = { railW: null, railHidden: false, subH: null, subHidden: false };
            applyPlayerPaneState(mode);

            // 1. Vertical resize -> widen rail to ~520px
            const br = body.getBoundingClientRect();
            const vr0 = vSplit.getBoundingClientRect();
            vSplit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: vr0.left + 5, clientY: vr0.top + 80, pointerId: 91 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: br.right - 520, clientY: vr0.top + 80, pointerId: 91 }));
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: br.right - 520, clientY: vr0.top + 80, pointerId: 91 }));
            const widenedW = Math.round(rail.getBoundingClientRect().width);

            // 2. Vertical drag past snap threshold -> lock into hidden mode
            const vr1 = vSplit.getBoundingClientRect();
            vSplit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: vr1.left + 5, clientY: vr1.top + 80, pointerId: 92 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: br.right - 60, clientY: vr1.top + 80, pointerId: 92 }));
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: br.right - 60, clientY: vr1.top + 80, pointerId: 92 }));
            const vLocked = root.classList.contains('rail-hidden') && getComputedStyle(rail).display === 'none';

            // 3. Drag right-edge docked vertical handle leftward -> unlock out of hidden mode!
            const vr2 = vSplit.getBoundingClientRect();
            vSplit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: vr2.right - 2, clientY: vr2.top + 80, pointerId: 93 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: br.right - 360, clientY: vr2.top + 80, pointerId: 93 }));
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: br.right - 360, clientY: vr2.top + 80, pointerId: 93 }));
            const vUnlocked = !root.classList.contains('rail-hidden') && Math.round(rail.getBoundingClientRect().width) >= 340;

            // 4. Horizontal resize -> grow previous subtitles box to ~280px
            const mr = main.getBoundingClientRect();
            const hr0 = hSplit.getBoundingClientRect();
            hSplit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: hr0.left + 80, clientY: hr0.top + 5, pointerId: 94 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: hr0.left + 80, clientY: mr.bottom - 280, pointerId: 94 }));
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: hr0.left + 80, clientY: mr.bottom - 280, pointerId: 94 }));
            const customSubH = Math.round(subBox.getBoundingClientRect().height);

            // 4b. Regression test: scrolling old subtitles (showing return-to-live arrow) NEVER shrinks the video player!
            const vidEl = mode === 'yt' ? document.getElementById('yt-stage-fs') : lvw;
            const jumpBtn = document.getElementById(mode === 'yt' ? 'yt-jump-bottom' : 'sub-jump-bottom');
            const prevTraceOff = root.classList.contains('trace-off');
            const prevJumpHid = jumpBtn ? jumpBtn.hidden : true;
            root.classList.add('trace-off');
            if (jumpBtn) jumpBtn.hidden = true;
            const vidHBefore = vidEl ? Math.round(vidEl.getBoundingClientRect().height) : 0;
            if (jumpBtn) jumpBtn.hidden = false;
            const vidHAfter = vidEl ? Math.round(vidEl.getBoundingClientRect().height) : 0;
            const noScrollShrink = vidHBefore > 180 && vidHAfter === vidHBefore;
            if (jumpBtn) jumpBtn.hidden = prevJumpHid;
            if (!prevTraceOff) root.classList.remove('trace-off');

            // 5. Horizontal drag to bottom -> lock into hidden previous-subtitles mode (NOT subs-off!)
            const hr1 = hSplit.getBoundingClientRect();
            hSplit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: hr1.left + 80, clientY: hr1.top + 5, pointerId: 95 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: hr1.left + 80, clientY: mr.bottom - 20, pointerId: 95 }));
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: hr1.left + 80, clientY: mr.bottom - 20, pointerId: 95 }));
            const hLocked = root.classList.contains('prev-subs-hidden') && !root.classList.contains('subs-off') && getComputedStyle(subBox).display === 'none';

            // 6. Drag bottom-edge docked horizontal handle upward -> unlock out of hidden mode!
            const hr2 = hSplit.getBoundingClientRect();
            hSplit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: hr2.left + 80, clientY: hr2.bottom - 2, pointerId: 96 }));
            window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, clientX: hr2.left + 80, clientY: mr.bottom - 200, pointerId: 96 }));
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, clientX: hr2.left + 80, clientY: mr.bottom - 200, pointerId: 96 }));
            const hUnlocked = !root.classList.contains('prev-subs-hidden') && Math.round(subBox.getBoundingClientRect().height) >= 180;

            // Restore clean default state
            playerPaneStates[mode] = prevPane;
            applyPlayerPaneState(mode);
            savePlayerPaneStates();
            if (lvw) lvw.hidden = prevLvwHid;
            root.hidden = prevHid;
            root.className = prevCls;
            currentTrack = prevTrack;
            const ok = Math.abs(widenedW - 520) <= 12 && vLocked && vUnlocked && Math.abs(customSubH - 280) <= 16 && noScrollShrink && hLocked && hUnlocked;
            return { ok, detail: mode + ':w=' + widenedW + ',vL=' + vLocked + ',vU=' + vUnlocked + ',h=' + customSubH + ',noShrink=' + noScrollShrink + ',hL=' + hLocked + ',hU=' + hUnlocked };
          };
          const ytR = testMode('yt');
          const anR = testMode('anime');
          // Verify previous-subtitle row allows full-width click-to-scrub (pointer-events:auto + cursor:pointer) while hover highlight is strictly scoped to .sub-row-inner!
          const subFeed = document.getElementById('yt-feed');
          let boxHoverOk = false;
          if (subFeed) {
            const pRow = document.createElement('div');
            pRow.className = 'sub-row past';
            pRow.innerHTML = '<div class="sub-row-inner"><div class="sub-text">テスト</div></div>';
            subFeed.appendChild(pRow);
            const rowCs = getComputedStyle(pRow);
            boxHoverOk = rowCs.pointerEvents === 'auto' && rowCs.cursor === 'pointer';
            pRow.remove();
          }
          // Verify in-player live subtitle dock uses full player width (no 50% left:50% premature line-break on "５年前 敵の襲撃で負った傷だ")
          let singleLineOk = false;
          {
            const vSubs = document.getElementById('v-subs');
            const lvw = document.getElementById('local-vid-wrap');
            const dock = document.getElementById('local-stage-sub');
            if (vSubs && lvw && dock) {
              const pHid = vSubs.hidden, pCls = vSubs.className, pLvw = lvw.hidden, pHtml = dock.innerHTML;
              vSubs.hidden = false;
              vSubs.className = 'view vid-mode';
              lvw.hidden = false;
              dock.innerHTML = '<div class="sub-row cur"><div class="sub-row-inner"><div class="sub-text">５年前 敵の<ruby>襲撃<rt>しゅうげき</rt></ruby>で<ruby>負<rt>お</rt></ruby>った傷だ</div></div></div>';
              const txtEl = dock.querySelector('.sub-text');
              const dr = dock.getBoundingClientRect();
              const tr = txtEl ? txtEl.getBoundingClientRect() : { height: 999 };
              singleLineOk = dr.width > 320 && tr.height < 88;
              dock.innerHTML = pHtml;
              lvw.hidden = pLvw;
              vSubs.hidden = pHid;
              vSubs.className = pCls;
            }
          }
          // Verify Card Creator settings popover (#cs-opts-pop) works BOTH with no card docked (#cs-empty-state) AND with a card open, with uniform toggles & non-overlapping buttons
          let csOptsOk = false;
          {
            const vCards = document.getElementById('v-cards');
            const csForm = document.getElementById('cs-form');
            const csEmpty = document.getElementById('cs-empty-state');
            const btn = document.getElementById('cs-opts-btn');
            const pop = document.getElementById('cs-opts-pop');
            const imgRow = document.getElementById('cs-opts-img-row');
            const clrBtn = document.getElementById('cs-clr-img');
            const upBtn = document.getElementById('cs-up-img');
            const autoChk = document.getElementById('cs-auto-send-chk');
            if (vCards && csForm && csEmpty && btn && pop && imgRow && clrBtn && upBtn && autoChk) {
              const pVHid = vCards.hidden, pFHid = csForm.hidden, pEHid = csEmpty.hidden, pPopHid = pop.hidden, pImgHid = imgRow.hidden, pClrHid = clrBtn.hidden;
              // 1. Empty state (no card docked): gear button MUST still be visible and open #cs-opts-pop!
              vCards.hidden = false;
              csForm.hidden = true;
              csEmpty.hidden = false;
              pop.hidden = true;
              const emptyBtnR = btn.getBoundingClientRect();
              btn.click();
              const emptyPopOk = emptyBtnR.width >= 30 && emptyBtnR.height >= 30 && !pop.hidden && pop.getBoundingClientRect().width >= 270;
              pop.hidden = true;
              // 2. Card docked state: uniform toggles + non-overlapping Replace Image / Clear
              csEmpty.hidden = true;
              csForm.hidden = false;
              btn.click();
              imgRow.hidden = false;
              clrBtn.hidden = false;
              const pr = pop.getBoundingClientRect();
              const brCs = getComputedStyle(btn);
              const t1 = document.getElementById('cs-mono-toggle').getBoundingClientRect();
              const t2 = document.getElementById('cs-mode-toggle').getBoundingClientRect();
              const t3 = document.getElementById('cs-scope-toggle').getBoundingClientRect();
              const sameToggles = Math.abs(t1.width - t2.width) <= 1 && Math.abs(t2.width - t3.width) <= 1
                && Math.abs(t1.height - t2.height) <= 1 && Math.abs(t2.height - t3.height) <= 1;
              const ur = upBtn.getBoundingClientRect();
              const cr = clrBtn.getBoundingClientRect();
              const imgGapOk = cr.left - ur.right >= 6;
              // 3. Left-justified Anime & ImmersionTube hero cards
              const heroEl = document.querySelector('#anime-hero .hero-content') || document.querySelector('.hero-content');
              const heroLeftOk = !heroEl || getComputedStyle(heroEl).maxWidth === 'none';
              csOptsOk = emptyPopOk && !pop.hidden && pr.width >= 270 && pr.left >= 0 && pr.right <= window.innerWidth + 1
                && parseFloat(brCs.borderRadius) >= 18 && sameToggles && imgGapOk && heroLeftOk;
              imgRow.hidden = pImgHid;
              clrBtn.hidden = pClrHid;
              pop.hidden = pPopHid;
              csEmpty.hidden = pEHid;
              csForm.hidden = pFHid;
              vCards.hidden = pVHid;
            }
          }
          // Regression test: arrow-key scrubbing past co-timed cues (exact MHA Ep 2 06:26 scenario!) never snags
          let scrubOk = false;
          {
            const prevTab = curTab;
            const prevCues = subCues;
            const prevIdx = subCueIdx;
            const prevStep = { ...lastSteppedCue };
            curTab = 'subs';
            subCues = [
              { start: 383.653, end: 385.947, text: '間違っても ネットには書き込むな' },
              { start: 386.155, end: 386.823, text: 'え… ひっ！' },
              { start: 386.823, end: 388.408, text: 'え… ひっ！' },
              { start: 386.823, end: 388.408, text: '（服をまくる音）' },
              { start: 388.408, end: 388.700, text: 'え… ひっ！' },
              { start: 389.659, end: 393.079, text: '５年前 敵の襲撃で負った傷だ' },
            ];
            subCueIdx = 3; // landed on co-timed #80 (386.823)
            lastSteppedCue = { isYt: false, idx: -1, atMs: 0 };
            stepSubtitleCue(-1, true);
            const afterBack1 = subCueIdx; // must jump past co-timed #79 -> index 1 (386.155)!
            stepSubtitleCue(-1, true);
            const afterBack2 = subCueIdx; // must reach index 0 (383.653)!
            stepSubtitleCue(1, true);
            stepSubtitleCue(1, true);
            const afterFwd2 = subCueIdx; // index 2 (386.823)
            stepSubtitleCue(1, true);
            const afterFwd3 = subCueIdx; // must skip co-timed index 3 -> index 4 (388.408)!
            scrubOk = afterBack1 === 1 && afterBack2 === 0 && afterFwd2 === 2 && afterFwd3 === 4;
            curTab = prevTab;
            subCues = prevCues;
            subCueIdx = prevIdx;
            lastSteppedCue = prevStep;
          }
          return { ok: ytR.ok && anR.ok && boxHoverOk && singleLineOk && csOptsOk && scrubOk, detail: ytR.detail + ' | ' + anR.detail + ' | boxHover=' + boxHoverOk + ',singleLine=' + singleLineOk + ',csOpts=' + csOptsOk + ',scrub=' + scrubOk };
        `);
        record(vp.name, 'Vertical & Horizontal fault-line resizers (resize + hide lock + unlock) on YT & Anime', faultCheck.ok, faultCheck.detail);

        // Verify DM/Compare persistent centered toggle + customizable vertical fault line + Anime search bar + Engine-only anime admin
        await sleep(450);
        const dmAndAnimeCheck = await cdp.eval(`
          const prevTab = curTab;
          const prevFold = typeof profFold !== 'undefined' ? profFold : 'stats';
          const prevViewing = typeof viewingProfileId !== 'undefined' ? viewingProfileId : '';
          let homebaseOk = false, peerCompareOk = false, animeSearchOk = false, animeCleanOk = false;
          let detail = '';
          try {
            // 1. Unified 3-Fold Social Homebase ([Profile | DMs | Arena]) + Peer Profile = Compare
            const peerBtn = document.querySelector('#main-nav [data-fr-peer]');
            if (peerBtn) {
              peerBtn.click();
            } else {
              setTab('profile');
            }
            const foldBar = document.getElementById('prof-fold-bar');
            const pills = foldBar ? foldBar.querySelector('.prof-fold-pills') : null;
            const foldBtns = pills ? [...pills.querySelectorAll('[data-prof-fold]')] : [];
            const pR = pills ? pills.getBoundingClientRect() : { left: 0, width: 0, height: 0 };
            const usableCenterX = 68 + (window.innerWidth - 68) / 2;
            const centeredDelta = Math.abs((pR.left + pR.width / 2) - usableCenterX);
            const iconOnlyOk = foldBtns.length === 4 && foldBtns.every(b => !!b.querySelector('svg'));
            const noLegacyBar = !document.getElementById('fr-layout-bar');
            // Peer Profile should show embedded Compare wrap
            const cmpWrap = document.getElementById('prof-peer-compare-wrap');
            peerCompareOk = peerBtn ? (!!cmpWrap && !cmpWrap.hidden && !!document.getElementById('cmp-shell')) : true;
            // Switch to Paper Plane (DMs) fold -> full-viewport DM canvas, hero hidden
            pills?.querySelector('[data-prof-fold="dms"]')?.click();
            const dmsPane = document.getElementById('prof-pane-dms');
            const dmsVis = !!(dmsPane && !dmsPane.hidden && document.getElementById('prof-hero')?.hidden && document.body.classList.contains('dms-locked'));
            // Switch back to Profile fold
            pills?.querySelector('[data-prof-fold="stats"]')?.click();
            const statsVis = !!(dmsPane && dmsPane.hidden && !document.getElementById('prof-hero')?.hidden);
            homebaseOk = centeredDelta <= 6 && pR.height >= 42 && pR.height <= 52 && iconOnlyOk && noLegacyBar && dmsVis && statsVis;

            // 2. Anime tab centered search bar + Engine-only anime admin check
            setTab('anime');
            selectedAnimeId = null;
            renderAnimeView();
            const qInp = document.getElementById('anime-q');
            const aBar = document.querySelector('#v-anime .yt-bar');
            const aBarR = aBar ? aBar.getBoundingClientRect() : { height: 0 };
            const firstAnime = (state.library || [])[0];
            if (qInp && firstAnime) {
              qInp.value = (firstAnime.title || '').slice(0, 4);
              qInp.dispatchEvent(new Event('input', { bubbles: true }));
              const sec = document.getElementById('anime-search-sec');
              const cardsFound = sec ? sec.querySelectorAll('.poster-card').length : 0;
              const heroHid = document.getElementById('anime-hero')?.hidden;
              document.getElementById('anime-q-clr').click();
              const clearedOk = qInp.value === '' && document.getElementById('anime-search-sec').hidden;
              animeSearchOk = aBarR.height >= 42 && cardsFound >= 1 && heroHid && clearedOk;
            }

            // Verify Series Detail has ZERO delete/retime/whisper/upload/add-anime buttons outside Engine
            const noAddCard = !document.getElementById('btn-add-anime');
            if (firstAnime) {
              selectedAnimeId = firstAnime.id;
              renderAnimeView();
              const noDel = !document.getElementById('dr-delete-ask');
              const noRetime = !document.querySelector('[data-ep-retime]');
              const noEpDel = !document.querySelector('[data-ep-del]');
              const noMatch = !document.getElementById('dr-match-subs');
              const noUpload = !document.getElementById('dr-upload');
              animeCleanOk = noAddCard && noDel && noRetime && noEpDel && noMatch && noUpload;
              selectedAnimeId = null;
              renderAnimeView();
            } else {
              animeCleanOk = noAddCard;
            }
            detail = 'homebase=' + homebaseOk + '(d=' + Math.round(centeredDelta) + 'px),peerCmp=' + peerCompareOk + ',animeSearch=' + animeSearchOk + ',animeClean=' + animeCleanOk;
          } finally {
            viewingProfileId = prevViewing;
            profFold = prevFold;
            setTab(prevTab);
          }
          return { ok: homebaseOk && peerCompareOk && animeSearchOk && animeCleanOk, detail };
        `);
        record(vp.name, 'Unified 3-fold Homebase (Profile/DMs/Arena), Peer Compare, Anime search & clean admin', dmAndAnimeCheck.ok, dmAndAnimeCheck.detail);

        // Verify 16:9 landscape-locked card grab animation + grabbed screenshot thumbnail preview + immediate unknown->learning promotion on card creation
        const cardAnimAndLearn = await cdp.eval(`
          const wideRect = computeLandscapeGrabRect({ left: 100, top: 20, width: 1200, height: 320 });
          const tallRect = computeLandscapeGrabRect({ left: 100, top: 20, width: 320, height: 800 });
          const wideRatioOk = Math.abs((wideRect.width / wideRect.height) - (16 / 9)) <= 0.03 && wideRect.width < 1200 && Math.abs((wideRect.left + wideRect.width / 2) - 700) <= 1;
          const tallRatioOk = Math.abs((tallRect.width / tallRect.height) - (16 / 9)) <= 0.03 && tallRect.height < 800 && Math.abs((tallRect.top + tallRect.height / 2) - 420) <= 1;

          // Verify Beat 4 miniature card locks strictly to 16:9 AND uses the grabbed screenshot URL (not a stale canvas or generic cover!)
          const dummyCircle = document.createElement('button');
          dummyCircle.style.cssText = 'position:fixed;left:400px;top:400px;width:24px;height:24px;';
          document.body.appendChild(dummyCircle);
          const testShotUrl = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#2563EB"/></svg>');
          const pre = new Image();
          pre.src = testShotUrl;
          await new Promise(r => { pre.onload = r; pre.onerror = r; if (pre.complete) r(); });
          flyCardFromCircleToNav(dummyCircle, testShotUrl, { canvas: document.createElement('canvas'), ratio: 0.6, matchesCard: false }, pre);
          const finalCardEl = document.querySelector('.fly-final-card');
          const fcR = finalCardEl ? finalCardEl.getBoundingClientRect() : { width: 0, height: 0 };
          const fcImg = finalCardEl ? finalCardEl.querySelector('img') : null;
          const beat4Ok = !!(finalCardEl && Math.abs((parseFloat(finalCardEl.style.width) / parseFloat(finalCardEl.style.height)) - (16 / 9)) <= 0.05 && fcImg && fcImg.src === testShotUrl);
          if (finalCardEl) finalCardEl.remove();
          dummyCircle.remove();

          // Verify POST /api/cards immediately marks previously unknown words as learning (even when anki_synced=false) & reflects on subtitle tokens!
          const testWord = '曖昧模糊';
          const wasKnown = vocab.known.has(testWord);
          const wasLearning = vocab.learning.has(testWord);
          const wasIgnored = vocab.ignored.has(testWord);
          let learnNowOk = false, domReflectedOk = false;
          let createdCardId = '';
          try {
            if (wasKnown || wasLearning || wasIgnored) {
              await api('/api/vocab', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ word: testWord, status: 'unknown' }) });
            }
            const cRes = await api('/api/cards', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                source_kind: 'manual',
                source_title: 'QA Test',
                sentence: '曖昧模糊な記憶だった',
                target_word: testWord,
                explicit_target: false,
                unknown_words: [testWord],
              }),
            });
            createdCardId = cRes.card?.id || '';
            learnNowOk = !!(cRes.vocab && Array.isArray(cRes.vocab.learning) && cRes.vocab.learning.includes(testWord));
            // Verify live DOM highlight updates immediately to .st-learning!
            const subFeed = document.getElementById('sub-feed');
            const testRow = document.createElement('div');
            testRow.className = 'sub-row';
            testRow.innerHTML = '<div class="sub-row-inner"><div class="sub-text"><span class="tok st-unknown" data-word="' + testWord + '" data-surf="' + testWord + '" data-autoign="0">' + testWord + '</span></div></div>';
            subFeed.appendChild(testRow);
            loadVocabFromState(cRes.vocab, cRes.vocab_rev);
            refreshVocabHighlights();
            domReflectedOk = testRow.querySelector('.tok').classList.contains('st-learning');
            testRow.remove();
          } finally {
            if (createdCardId) {
              await api('/api/cards/' + encodeURIComponent(createdCardId), { method: 'DELETE' }).catch(() => {});
            }
            const restoreSt = wasKnown ? 'known' : (wasIgnored ? 'ignore' : 'unknown');
            const rSt = await api('/api/vocab', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ word: testWord, status: restoreSt }) }).catch(() => null);
            if (rSt && rSt.vocab) { loadVocabFromState(rSt.vocab, rSt.vocab_rev); refreshVocabHighlights(); }
          }
          return {
            ok: wideRatioOk && tallRatioOk && beat4Ok && learnNowOk && domReflectedOk,
            detail: 'wide16:9=' + wideRatioOk + ',tall16:9=' + tallRatioOk + ',beat4Thumb=' + beat4Ok + ',learnApi=' + learnNowOk + ',learnDom=' + domReflectedOk
          };
        `);
        record(vp.name, 'Card grab animation locked 16:9, exact screenshot preview & instant unknown->learning reflection', cardAnimAndLearn.ok, cardAnimAndLearn.detail);

        // Verify Profile Page 2-Fold Hub: Full-Bleed Hero + Icon-Only Switcher + Bento (Heatmap & Immersion Score Grade) + Deep Lists + Competitive Arena + Peer Profile Morph!
        await cdp.eval(`
          window._prevProfTab = curTab;
          viewingProfileId = '';
          profFold = 'stats';
          profDeepTab = 'history';
          setTab('profile');
          window.scrollTo(0, 0);
        `);
        await sleep(750);
        const profHeroCheck = await cdp.eval(`
          const hero = document.getElementById('prof-hero');
          const img = document.getElementById('prof-hero-img');
          const sw = document.getElementById('fr-prof-switch-btn');
          const ed = document.getElementById('fr-prof-edit-btn');
          const foldBar = document.getElementById('prof-fold-bar');
          const foldBtns = foldBar ? [...foldBar.querySelectorAll('[data-prof-fold]')] : [];
          const hr = hero ? hero.getBoundingClientRect() : null;
          const cs = hero ? getComputedStyle(hero) : null;
          const fullBleed = !!(hero && hr && Math.abs(hr.width - (window.innerWidth - 68)) <= 4 && Math.abs(hr.top) <= 2 && hr.height >= 400 && parseFloat(cs.borderRadius) === 0);
          const expectedBg = state.active_account?.background_url || (typeof CR_DEFAULT_BG !== 'undefined' ? CR_DEFAULT_BG : '');
          const bgOk = !!(img && !img.hidden && img.dataset.bgUrl === expectedBg && expectedBg.length > 0);
          const actsOk = !!(sw && ed && sw.getBoundingClientRect().width >= 40 && ed.getBoundingClientRect().width >= 40);
          const iconOnlyFold = foldBtns.length === 4 && foldBtns.every(b => !!b.querySelector('svg'));
          const hmCells = document.querySelectorAll('#prof-bento-heatmap .prof-hm-cell').length;
          const gradeCrest = document.querySelector('#prof-bento-grade .prof-grade-ltr')?.textContent?.trim() || '';
          const deepTabsOk = document.querySelectorAll('#prof-deep-tabs [data-prof-deep]').length === 3;
          // Switch to Cards & Words deep tabs to verify zero errors & real rendering
          document.querySelector('#prof-deep-tabs [data-prof-deep="cards"]')?.click();
          const cardsPaneVis = !document.getElementById('prof-deep-cards').hidden;
          document.querySelector('#prof-deep-tabs [data-prof-deep="history"]')?.click();
          return {
            ok: fullBleed && bgOk && actsOk && iconOnlyFold && hmCells >= 91 && gradeCrest.length >= 1 && deepTabsOk && cardsPaneVis,
            detail: 'fullBleed=' + fullBleed + '(w=' + (hr ? Math.round(hr.width) : 0) + ',top=' + (hr ? Math.round(hr.top) : -1) + '),iconFold=' + iconOnlyFold + ',hm=' + hmCells + ',grade=' + gradeCrest + ',cardsVis=' + cardsPaneVis
          };
        `);
        const profShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOT_DIR, 'desktop-1440-profile.png'), Buffer.from(profShot.data, 'base64'));

        // Switch to Fold 2: Top-Left Arena Pill + Center Toggle | Left 5-Tier Rank-Aura Podium + Right Boxless Graph | Bottom Flush Square NASDAQ!
        await cdp.eval(`
          document.querySelector('#prof-fold-bar [data-prof-fold="arena"]')?.click();
          window.scrollTo(0, 0);
        `);
        await sleep(850);
        const arenaCheck = await cdp.eval(`
          const profHeroHid = document.getElementById('prof-hero')?.hidden === true;
          const arenaHero = document.getElementById('arena-hero');
          const ahr = arenaHero ? arenaHero.getBoundingClientRect() : null;
          const arenaFullBleed = !!(arenaHero && !arenaHero.hidden && ahr && Math.abs(ahr.left - 68) <= 2 && Math.abs(ahr.right - window.innerWidth) <= 2 && Math.abs(ahr.top) <= 2 && Math.abs(ahr.height - window.innerHeight) <= 2);
          const lockedOnePage = document.documentElement.classList.contains('arena-locked') && document.documentElement.scrollHeight <= window.innerHeight + 2 && document.documentElement.scrollWidth <= window.innerWidth + 2;
          const pillarSheens = document.querySelectorAll('#arena-podium .arena-pillar .arena-pillar-sheen').length;
          const podCols = document.querySelectorAll('#arena-podium .arena-pod-col').length;
          const hasCrown = !!document.querySelector('#arena-podium .place-1 .arena-hang-crown');
          const hasMedallion = !!document.querySelector('#arena-podium .place-2 .arena-medallion');
          const hasSash = !!document.querySelector('#arena-podium .place-3 .arena-sash');
          const pillarGrades = document.querySelectorAll('#arena-podium .arena-pillar-grade').length;
          const noSeparateGradeTokens = document.querySelectorAll('#arena-podium .arena-pod-val-row').length === 0;
          const place4El = document.querySelector('#arena-podium .place-4');
          const place4HalfVis = !place4El || parseFloat(getComputedStyle(place4El).opacity) < 0.65;
          const noOrbiters = !document.getElementById('arena-orbit-layer');
          const noScrubBlock = !document.getElementById('ag-hit-rect');
          const awards = document.querySelectorAll('#arena-awards .arena-award-card').length;
          const firstAwardEl = document.querySelector('#arena-awards .arena-award-card');
          const firstAwardH = firstAwardEl?.getBoundingClientRect()?.height || 999;
          const firstAwardRadius = firstAwardEl ? parseFloat(getComputedStyle(firstAwardEl).borderRadius) : 99;
          const tickerTrackW = document.getElementById('arena-awards')?.scrollWidth || 0;
          const tickerSquareRichLoop = firstAwardH >= 72 && firstAwardH <= 92 && firstAwardRadius === 0 && tickerTrackW >= window.innerWidth * 3;
          const noBannerHeader = !document.querySelector('#arena-graph-card .arena-graph-title');
          const sunsetIcons = document.querySelectorAll('#arena-awards .arena-award-bg-ic svg').length;
          const tickerR = document.getElementById('arena-awards-shell')?.getBoundingClientRect();
          const tickerAtBottom = !!(tickerR && Math.abs(tickerR.bottom - window.innerHeight) <= 6);
          const locusR = document.getElementById('arena-locus-bar')?.getBoundingClientRect();
          const locusTopLeft = !!(locusR && locusR.top <= 42 && locusR.left < window.innerWidth * 0.28);
          const podR = document.getElementById('arena-podium')?.getBoundingClientRect();
          const graphEl = document.getElementById('arena-graph-card');
          const graphR = graphEl?.getBoundingClientRect();
          const graphCS = graphEl ? getComputedStyle(graphEl) : null;
          const graphBoxless = !!(graphCS && graphCS.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(graphCS.borderTopWidth) === 0);
          const splitLeftRight = !!(podR && graphR && podR.right <= graphR.left + 24 && Math.abs((podR.top + podR.bottom)/2 - (graphR.top + graphR.bottom)/2) < 160);
          const yLabels = [...document.querySelectorAll('#arena-graph-card .arena-graph-svg text')].map(t => t.textContent || '');
          const allRanksShown = yLabels.some(t => t.includes('S+')) && yLabels.some(t => t.includes('D · 0'));
          const deltaNodes = document.querySelectorAll('#arena-graph-card .ag-delta-node .ag-delta-tri').length;
          const dipNodes = document.querySelectorAll('#arena-graph-card .ag-delta-node.is-down .ag-delta-tri').length;
          const curves = document.querySelectorAll('#arena-graph-card .arena-curve-path').length;
          const endNodes = document.querySelectorAll('#arena-graph-card .ag-end-node').length;
          // Switch metric to known_count (unified D->S+!), then streak_days (paired Current vs Max histogram with unified D->S+!), then back to grade
          document.querySelector('#arena-metric-pills [data-arena-metric="known_count"]')?.click();
          const kwLabels = [...document.querySelectorAll('#arena-graph-card .arena-graph-svg text')].map(t => t.textContent || '');
          const switched = document.querySelector('#arena-metric-pills [data-arena-metric="known_count"]')?.classList.contains('on')
            && document.getElementById('arena-graph-card')?.dataset.metric === 'known_count'
            && kwLabels.some(t => t.includes('S+')) && kwLabels.some(t => t.includes('D ·'));
          document.querySelector('#arena-metric-pills [data-arena-metric="streak_days"]')?.click();
          const streakHistCols = document.querySelectorAll('#arena-graph-card .arena-hist-col').length;
          const streakCurBars = document.querySelectorAll('#arena-graph-card .arena-hist-bar-cur').length;
          const streakMaxBars = document.querySelectorAll('#arena-graph-card .arena-hist-bar-max').length;
          const stLabels = [...document.querySelectorAll('#arena-graph-card .arena-graph-svg text')].map(t => t.textContent || '');
          const streakHistOk = streakHistCols >= 2 && streakCurBars === streakHistCols && streakMaxBars === streakHistCols
            && document.querySelectorAll('#arena-graph-card .arena-curve-path').length === 0
            && stLabels.some(t => t.includes('S+')) && stLabels.some(t => t.includes('D ·'));
          document.querySelector('#arena-metric-pills [data-arena-metric="grade"]')?.click();
          return {
            ok: !document.getElementById('prof-pane-arena').hidden && profHeroHid && arenaFullBleed && lockedOnePage && pillarSheens >= 5 && podCols >= 5 && hasCrown && hasMedallion && hasSash && pillarGrades >= 5 && noSeparateGradeTokens && place4HalfVis && noOrbiters && noScrubBlock && awards >= 8 && tickerSquareRichLoop && noBannerHeader && tickerAtBottom && locusTopLeft && splitLeftRight && graphBoxless && sunsetIcons >= 8 && allRanksShown && deltaNodes >= 1 && dipNodes >= 1 && curves >= 2 && endNodes >= 2 && switched && streakHistOk,
            detail: 'edge=' + (ahr ? (Math.round(ahr.left) + '..' + Math.round(ahr.right) + '/' + window.innerWidth) : '-') + ',locked=' + lockedOnePage + ',nasdaq=' + Math.round(firstAwardH) + 'px(w=' + tickerTrackW + '),noHdr=' + noBannerHeader + ',streakHist=' + streakHistCols + ',unifiedTiers=' + switched + '/' + streakHistOk
          };
        `);
        await sleep(450);
        const arenaShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOT_DIR, 'desktop-1440-arena.png'), Buffer.from(arenaShot.data, 'base64'));
        await cdp.eval(`document.querySelector('#arena-metric-pills [data-arena-metric="streak_days"]')?.click();`);
        await sleep(550);
        const streakShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOT_DIR, 'desktop-1440-arena-streak.png'), Buffer.from(streakShot.data, 'base64'));
        await cdp.eval(`document.querySelector('#arena-metric-pills [data-arena-metric="grade"]')?.click();`);

        // Click another user in the Arena Podium/Graph -> morphs Profile Hero into THEIR profile with Back + DM/Compare bar!
        await cdp.eval(`
          const meId = state.active_account?.id || '';
          const otherNode = [...document.querySelectorAll('#arena-podium [data-arena-inspect], #arena-graph-card [data-arena-inspect]')].find(el => el.dataset.arenaInspect && el.dataset.arenaInspect !== meId);
          if (otherNode) otherNode.click();
        `);
        await sleep(700);
        const peerInspectCheck = await cdp.eval(`
          const peerBarVis = !document.getElementById('prof-hero-peer-bar').hidden;
          const ownActsHid = document.getElementById('prof-hero-own-acts').hidden;
          const peerName = document.querySelector('#fr-prof-hero .prof-hero-name')?.textContent?.trim() || '';
          const backBtn = document.getElementById('prof-peer-back');
          const ok = peerBarVis && ownActsHid && peerName.length > 0 && viewingProfileId !== '';
          return { ok, detail: 'peer=' + peerName + ',peerBar=' + peerBarVis };
        `);
        const peerShot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOT_DIR, 'desktop-1440-peer-profile.png'), Buffer.from(peerShot.data, 'base64'));
        await cdp.eval(`
          document.getElementById('prof-peer-back')?.click();
          setTab(window._prevProfTab || 'anime');
        `);
        record(vp.name, 'Profile 2-Fold Hub: Hero, Icon Switcher, 90d Heatmap, Immersion Grade, Arena Podium & Peer Morph', profHeroCheck.ok && arenaCheck.ok && peerInspectCheck.ok, `${profHeroCheck.detail} | ${arenaCheck.detail} | ${peerInspectCheck.detail}`);
      }

      if (vp.name === 'wide-1920') {
        const fullSpaceCheck = await cdp.eval(`
          const prevTab = curTab;
          const measureTab = (tab, sel) => {
            setTab(tab);
            const el = document.querySelector(sel);
            return el ? Math.round(el.getBoundingClientRect().width) : 0;
          };
          const cardsW = measureTab('cards', '.cs-shell');
          const dictW = measureTab('books', '.ds-shell');
          const setW = measureTab('settings', '.settings-page');
          const profW = measureTab('profile', '#v-profile .fr-prof-shell');

          // Verify Engine PIN Lock (2719): locked rejects audit API + opens Netflix 4-box PIN popup, 2719 unlocks all-black Engine + Library tab, Lock re-locks!
          await fetch('/api/engine/lock', { method: 'POST' });
          engineUnlocked = false;
          const lockedAuditRes = await fetch('/api/pipeline/audit');
          const lockedAuditBlocked = lockedAuditRes.status === 403;
          setTab('seed');
          const pinModalOpened = !document.getElementById('acct-modal').hidden
            && !document.getElementById('cr-stage-pin').hidden
            && document.getElementById('v-seed').hidden;
          const badPinRes = await fetch('/api/engine/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '0000' }) });
          const badPinRejected = badPinRes.status === 401;
          // Drive the real 4-box Netflix PIN inputs (2-7-1-9) to verify end-to-end auto-submit & modal close!
          const digits = [...document.querySelectorAll('#nf-pin-boxes .nf-pin-digit')];
          '2719'.split('').forEach((d, i) => {
            digits[i].value = d;
            digits[i].dispatchEvent(new Event('input', { bubbles: true }));
          });
          await new Promise(r => setTimeout(r, 650));
          const goodPinOk = engineUnlocked === true && document.getElementById('acct-modal').hidden && !document.getElementById('v-seed').hidden;

          const seedW = Math.round(document.querySelector('.seed-shell').getBoundingClientRect().width);
          const seedBodyBg = getComputedStyle(document.body).backgroundColor;
          const seedCardCs = getComputedStyle(document.querySelector('#v-seed .seed-card'));
          const seedAllBlack = document.body.classList.contains('seed-mode')
            && seedBodyBg === 'rgb(0, 0, 0)'
            && seedCardCs.backdropFilter === 'none'
            && seedCardCs.backgroundColor === 'rgb(7, 8, 10)';
          // Open Engine Library tab and confirm anime delete/retime admin lives inside Engine
          const libTabBtn = document.querySelector('#lg-tabs [data-lg-tab="library"]');
          if (libTabBtn) libTabBtn.click();
          const hasEngineLibAdmin = !!(document.getElementById('lg-lib-add-btn') && ((state.library || []).length === 0 || document.querySelector('[data-lib-del]')));
          // Re-lock engine cleanly
          await fetch('/api/engine/lock', { method: 'POST' });
          engineUnlocked = false;
          setTab(prevTab);
          const pinOk = lockedAuditBlocked && pinModalOpened && badPinRejected && goodPinOk && hasEngineLibAdmin;
          const ok = cardsW >= 1780 && dictW >= 1780 && setW >= 1760 && profW >= 1760 && seedW >= 1760 && seedAllBlack && pinOk;
          return { ok, detail: 'cards=' + cardsW + ',dict=' + dictW + ',settings=' + setW + ',profile=' + profW + ',seed=' + seedW + ',allBlack=' + seedAllBlack + ',pinLock=' + pinOk };
        `);
        record(vp.name, 'All pages fill wide viewport, Engine all-black theme & PIN lock (2719) + Engine Library admin', fullSpaceCheck.ok, fullSpaceCheck.detail);
      }
    }

    const pageErrors = cdp.events.filter(e => e.method === 'Runtime.exceptionThrown');
    record('runtime', 'Zero uncaught JavaScript exceptions across all 5 viewports', pageErrors.length === 0, `exceptions=${pageErrors.length}`);
  } finally {
    cdp.close();
    cleanup();
  }
}

async function main() {
  console.log(`Sango Verification Harness -> ${BASE_URL}`);
  try {
    await verifyApiInvariants();
    await verifyBrowserViewports();
  } catch (err) {
    console.error('\nFATAL HARNESS ERROR:', err);
    process.exit(1);
  }
  const passed = results.filter(r => r.ok).length;
  console.log(`\n========================================`);
  console.log(`RESULT: ${passed}/${results.length} checks PASSED, ${failed} FAILED`);
  console.log(`Screenshots: ${SHOT_DIR}`);
  console.log(`========================================`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
