#!/usr/bin/env node
/**
 * Sango Agentic Engineering Lever (`scripts/sango-cli.mjs`)
 * Zero external npm dependencies.
 *
 * Subcommands:
 *   lint    — Fast (<1s) mechanical UI/manifest/DOM/CSS/JS guardrails
 *   shot    — Targeted headless Chrome screenshots + JS error check
 *   check   — Fast smoke check (lint + health + chrome drift + Arena ticker)
 *   verify  — Full 8-tier verification suite (static, api, perf, ui, arena3d, responsive, visual + HTML report)
 *   map     — Generate/verify compact machine-checked FEATURE_MAP.md
 *   deploy  — lint -> cargo test --release -> cargo build --release -> AMFI-safe install -> health check
 *
 * Examples:
 *   node scripts/sango-cli.mjs lint
 *   node scripts/sango-cli.mjs shot arena --theme dark,washi --metric grade,larp_count --user schoenin
 *   node scripts/sango-cli.mjs shot profile --theme dark,washi --viewport 1440x900,390x844
 *   node scripts/sango-cli.mjs check
 *   node scripts/sango-cli.mjs map --write
 *   node scripts/sango-cli.mjs deploy
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const UI_DIR = path.join(ROOT, 'src', 'ui');

const CHROME_BIN = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find(p => p && fs.existsSync(p));

const VIEW_SPECS = {
  profile:  { route: '/profile', tab: 'profile',  fold: 'stats',  title: 'Profile & Peer Compare' },
  dms:      { route: '/profile', tab: 'profile',  fold: 'dms',    title: 'Direct Messages & Games' },
  arena:    { route: '/profile', tab: 'profile',  fold: 'arena',  title: 'Competitive Arena' },
  notifs:   { route: '/profile', tab: 'profile',  fold: 'notifs', title: 'Notifications Inbox' },
  anime:    { route: '/anime',   tab: 'anime',    fold: null,     title: 'Anime Library & Browse' },
  youtube:  { route: '/youtube', tab: 'yt',       fold: null,     title: 'YouTube Immersion' },
  dict:     { route: '/dict',    tab: 'books',    fold: null,     title: 'Dictionary & Lookup' },
  cards:    { route: '/cards',   tab: 'cards',    fold: null,     title: 'Anki Card Creator' },
  seeder:   { route: '/seeder',  tab: 'seed',     fold: null,     title: 'Pipeline & Seeder Mission Control' },
  settings: { route: '/settings',tab: 'settings', fold: null,     title: 'Settings' },
};

const ARENA_METRICS = [
  'grade', 'week_secs', 'total_secs', 'known_count',
  'cards_count', 'streak_days', 'night_owl_secs', 'game_wins', 'larp_count',
];

function parseArgs(argv) {
  const cmd = argv[0] || 'help';
  const positionals = [];
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        flags[a.slice(2)] = argv[++i];
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      positionals.push(a);
    }
  }
  return { cmd, positionals, flags };
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function countLines(filePath) {
  const contents = fs.readFileSync(filePath, 'utf8');
  return contents ? contents.split('\n').length - Number(contents.endsWith('\n')) : 0;
}

function listFiles(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const walk = d => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && ent.name.endsWith(ext)) out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

function stripCssCommentsAndStrings(src) {
  let out = '';
  let i = 0;
  let inStr = null;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (inStr) {
      if (c === '\\') { i += 2; continue; }
      if (c === inStr) inStr = null;
      i++;
      continue;
    }
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      inStr = c;
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// ============================================================================
// 1. LINT — Fast (<1s) Mechanical Guardrails
// ============================================================================
function runLint() {
  const t0 = Date.now();
  const failures = [];
  const warnings = [];

  const manifestPath = path.join(UI_DIR, 'manifest.txt');
  const manifestLines = fs.readFileSync(manifestPath, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#'));
  const manifestSet = new Set(manifestLines);

  // Rule 1: Manifest <-> disk integrity
  for (const rel of manifestLines) {
    const abs = path.join(UI_DIR, rel);
    if (!fs.existsSync(abs)) {
      failures.push(`manifest.txt references missing file: ${rel}`);
    }
  }
  const cssFiles = listFiles(path.join(UI_DIR, 'css'), '.css');
  const jsFiles = listFiles(path.join(UI_DIR, 'js'), '.js');
  for (const f of [...cssFiles, ...jsFiles]) {
    const rel = path.relative(UI_DIR, f).replace(/\\/g, '/');
    if (!manifestSet.has(rel)) {
      failures.push(`Unregistered UI file not listed in src/ui/manifest.txt: ${rel}`);
    }
  }

  // Rule 2: Zero literal `</script` in JS partials + `node --check` syntax validation
  for (const jf of jsFiles) {
    const rel = path.relative(ROOT, jf);
    const src = fs.readFileSync(jf, 'utf8');
    if (/<\/script/i.test(src)) {
      failures.push(`Forbidden literal </script> in ${rel} (bricks inline HTML <script>)`);
    }
    const syn = spawnSync(process.execPath, ['--check', jf], { encoding: 'utf8' });
    if (syn.status !== 0) {
      failures.push(`JS syntax error in ${rel}: ${(syn.stderr || syn.stdout || '').trim()}`);
    }
  }

  // Rule 3: Balanced CSS braces across every stylesheet
  for (const cf of cssFiles) {
    const rel = path.relative(ROOT, cf);
    const stripped = stripCssCommentsAndStrings(fs.readFileSync(cf, 'utf8'));
    let depth = 0;
    for (let i = 0; i < stripped.length; i++) {
      if (stripped[i] === '{') depth++;
      else if (stripped[i] === '}') {
        depth--;
        if (depth < 0) {
          failures.push(`Unbalanced extra '}' in ${rel}`);
          break;
        }
      }
    }
    if (depth > 0) {
      failures.push(`Unclosed '{' (${depth} unclosed) in ${rel}`);
    }
  }

  // Rule 4: Zero duplicate `id="..."` in body.html
  const bodyPath = path.join(UI_DIR, 'body.html');
  const bodyHtml = fs.readFileSync(bodyPath, 'utf8');
  const bodyIds = new Map();
  const bodyLines = bodyHtml.split('\n');
  for (let li = 0; li < bodyLines.length; li++) {
    const line = bodyLines[li];
    const re = /(?:^|[\s<])id="([^"]+)"/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const id = m[1];
      if (bodyIds.has(id)) {
        failures.push(`Duplicate id="#${id}" in src/ui/body.html (lines ${bodyIds.get(id)} & ${li + 1})`);
      } else {
        bodyIds.set(id, li + 1);
      }
    }
  }

  // Rule 5: Static #id reference hygiene (collect dynamically assigned IDs across JS too)
  const knownIds = new Set(bodyIds.keys());
  const headHtml = fs.readFileSync(path.join(UI_DIR, 'head.html'), 'utf8');
  for (const m of headHtml.matchAll(/(?:^|[\s<])id="([^"]+)"/g)) knownIds.add(m[1]);
  const allJsText = jsFiles.map(f => ({ file: path.relative(ROOT, f), src: fs.readFileSync(f, 'utf8') }));
  for (const { src } of allJsText) {
    for (const m of src.matchAll(/\bid\s*=\s*["'`]([a-zA-Z0-9_-]+)["'`]/g)) knownIds.add(m[1]);
    for (const m of src.matchAll(/\.id\s*=\s*['"]([a-zA-Z0-9_-]+)['"]/g)) knownIds.add(m[1]);
    for (const m of src.matchAll(/setAttribute\(\s*['"]id['"]\s*,\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g)) knownIds.add(m[1]);
  }
  const missingIds = new Map();
  for (const { file, src } of allJsText) {
    const refRe = /(?:\$\(\s*['"]#([a-zA-Z][a-zA-Z0-9_-]*)['"]\s*\)|getElementById\(\s*['"]([a-zA-Z][a-zA-Z0-9_-]*)['"]\s*\))/g;
    let m;
    while ((m = refRe.exec(src)) !== null) {
      const id = m[1] || m[2];
      // Skip SVG defs/filter/clip prefixes or intentionally dynamic suffixes
      if (!knownIds.has(id) && !id.endsWith('-') && !id.startsWith('ag-')) {
        if (!missingIds.has(id)) missingIds.set(id, file);
      }
    }
  }
  if (missingIds.size > 0) {
    const sample = [...missingIds.entries()].slice(0, 10).map(([id, f]) => `#${id} (${f})`).join(', ');
    warnings.push(`${missingIds.size} static #id lookup(s) not matched to a literal HTML id (may be legacy/optional): ${sample}`);
  }

  // Gardener radar: flag mega-files > 5,000 LOC as advisory
  const megaFiles = [];
  for (const f of [...cssFiles, ...jsFiles, ...listFiles(path.join(ROOT, 'src'), '.rs')]) {
    const lines = countLines(f);
    if (lines >= 5000) megaFiles.push(`${path.relative(ROOT, f)} (${lines} LOC)`);
  }

  const ms = Date.now() - t0;
  console.log(`\n[sango lint] Checked ${jsFiles.length} JS, ${cssFiles.length} CSS, body.html (${bodyIds.size} unique IDs), manifest.txt in ${ms}ms`);
  if (megaFiles.length) {
    console.log(`  Gardener radar (>5k LOC): ${megaFiles.join(' | ')}`);
  }
  for (const w of warnings) console.log(`  WARN: ${w}`);
  if (failures.length) {
    for (const f of failures) console.error(`  FAIL: ${f}`);
    return false;
  }
  console.log('  PASS: All mechanical guardrails green.');
  return true;
}

// ============================================================================
// CDP Browser Session Helper (zero npm deps)
// ============================================================================
class ChromeSession {
  constructor() {
    this.proc = null;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.jsExceptions = [];
    this.consoleErrors = [];
    this.profileDir = path.join(os.tmpdir(), `sango-cli-cdp-${process.pid}-${Date.now()}`);
    this.port = 9350 + (process.pid % 400);
  }

  async launch(width = 1440, height = 900) {
    if (!CHROME_BIN) throw new Error('Google Chrome / Chromium not found (set CHROME_BIN)');
    fs.mkdirSync(this.profileDir, { recursive: true });
    this.proc = spawn(CHROME_BIN, [
      '--headless=new',
      `--remote-debugging-port=${this.port}`,
      `--user-data-dir=${this.profileDir}`,
      `--window-size=${width},${height}`,
      '--force-device-scale-factor=2',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--use-gl=angle',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-gpu-sandbox',
      'about:blank',
    ], { stdio: 'ignore' });

    let wsUrl = null;
    for (let i = 0; i < 45; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/json/list`);
        const list = await res.json();
        const page = list.find(t => t.type === 'page');
        if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
      } catch {}
      await sleep(120);
    }
    if (!wsUrl) throw new Error('Chrome CDP never became ready');

    this.ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        const txt = d?.exception?.description || d?.text || JSON.stringify(msg.params);
        this.jsExceptions.push(txt);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        this.consoleErrors.push((msg.params.args || []).map(a => a.value || a.description).join(' '));
      }
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.setViewport(width, height);
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 2,
      mobile: width <= 768,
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
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      const txt = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
      throw new Error(`Eval failed: ${txt}`);
    }
    return res.result?.value;
  }

  async screenshot(outFile) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, Buffer.from(data, 'base64'));
    return outFile;
  }

  async close() {
    try { this.ws?.close(); } catch {}
    try { this.proc?.kill('SIGKILL'); } catch {}
    await sleep(120);
    try { fs.rmSync(this.profileDir, { recursive: true, force: true }); } catch {}
  }
}

async function openAndSelectUser(cdp, baseUrl, route, userQuery) {
  await cdp.send('Page.navigate', { url: `${baseUrl}${route}` });
  await sleep(1400);
  await cdp.eval(`(async () => {
    const want = ${JSON.stringify((userQuery || '').toLowerCase())};
    const gate = document.getElementById('acct-gate');
    if (gate && !gate.hidden) {
      const cards = Array.from(gate.querySelectorAll('.acct-card'));
      let pick = want ? cards.find(c => (c.textContent || '').toLowerCase().includes(want)) : null;
      if (!pick) pick = cards[0];
      if (pick) { pick.click(); await new Promise(r => setTimeout(r, 950)); }
    } else if (want && typeof switchAccount === 'function') {
      try {
        const res = await fetch('/api/accounts').then(r => r.json());
        const u = (res.accounts || []).find(a =>
          (a.username || '').toLowerCase() === want || (a.display_name || '').toLowerCase() === want
        );
        if (u && typeof meAccount !== 'undefined' && meAccount?.id !== u.id) {
          await switchAccount(u.id);
          await new Promise(r => setTimeout(r, 700));
        }
      } catch {}
    }
  })()`);
}

async function setTheme(cdp, theme) {
  const norm = theme === 'light' ? 'washi' : theme;
  await cdp.eval(`(() => {
    localStorage.setItem('kiku_theme', ${JSON.stringify(norm)});
    document.documentElement.setAttribute('data-theme', ${JSON.stringify(norm)});
    if (typeof renderArenaView === 'function' && document.getElementById('arena-hero') && !document.getElementById('arena-hero').hidden) {
      renderArenaView();
    }
  })()`);
  await sleep(350);
}

async function navigateView(cdp, viewName) {
  const spec = VIEW_SPECS[viewName];
  if (!spec) throw new Error(`Unknown view "${viewName}". Valid views: ${Object.keys(VIEW_SPECS).join(', ')}`);
  await cdp.eval(`(async () => {
    const wantTab = ${JSON.stringify(spec.tab)};
    if (typeof setTab === 'function' && (typeof curTab === 'undefined' || curTab !== wantTab)) {
      setTab(wantTab);
      await new Promise(r => setTimeout(r, 650));
    }
    const fold = ${JSON.stringify(spec.fold)};
    if (fold) {
      const fb = document.querySelector('[data-prof-fold="' + fold + '"]');
      if (fb) { fb.click(); await new Promise(r => setTimeout(r, 900)); }
    }
  })()`);
  await sleep(700);
}

// ============================================================================
// 2. SHOT — Fast Targeted Screenshot Capture
// ============================================================================
async function runShot(positionals, flags) {
  const view = positionals[0] || 'profile';
  if (!VIEW_SPECS[view]) {
    console.error(`Unknown view "${view}". Choose one of: ${Object.keys(VIEW_SPECS).join(', ')}`);
    return false;
  }
  const baseUrl = String(flags.url || 'http://127.0.0.1:41937').replace(/\/$/, '');
  const themes = String(flags.theme || 'dark').split(',').map(s => s.trim()).filter(Boolean);
  const metrics = view === 'arena' && flags.metric
    ? String(flags.metric).split(',').map(s => s.trim()).filter(Boolean)
    : [null];
  const viewports = String(flags.viewport || '1440x900').split(',').map(vp => {
    const [w, h] = vp.trim().toLowerCase().split('x').map(Number);
    return { w: w || 1440, h: h || 900, tag: `${w || 1440}x${h || 900}` };
  });
  const user = flags.user || '';
  const scrollY = Number(flags.scroll || 0);
  const hours = flags.hour ? String(flags.hour).split(',').filter(Boolean).map(Number) : [null];
  const outDir = flags.out || path.join(os.tmpdir(), 'sango-shots');

  // Detect dev-hot header
  const headRes = await fetch(`${baseUrl}/profile`, { method: 'HEAD' });
  const uiMode = headRes.headers.get('x-sango-ui') || 'embedded-release';
  console.log(`[sango shot] Target: ${baseUrl} (HTTP ${headRes.status}, UI: ${uiMode})`);

  const cdp = new ChromeSession();
  const captured = [];
  try {
    await cdp.launch(viewports[0].w, viewports[0].h);
    await openAndSelectUser(cdp, baseUrl, VIEW_SPECS[view].route, user);
    await navigateView(cdp, view);

    for (const vp of viewports) {
      await cdp.setViewport(vp.w, vp.h);
      await sleep(250);
      for (const theme of themes) {
        await setTheme(cdp, theme);
        for (const hr of hours) {
          if (view === 'arena' && hr !== null && Number.isFinite(hr)) {
            await cdp.eval(`(() => { window.__arenaTimeHour = ${hr}; if (typeof renderArenaView === 'function') renderArenaView(); })()`);
            await sleep(320);
          }
          for (const metric of metrics) {
            if (view === 'arena' && metric) {
              await cdp.eval(`(async () => {
                const card = document.querySelector('.arena-award-card[data-arena-select-metric=${JSON.stringify(metric)}]');
                if (card) card.click();
                await new Promise(r => setTimeout(r, 700));
              })()`);
              await sleep(500);
            }
            if (scrollY > 0) {
              await cdp.eval(`(() => {
                const pane = document.querySelector('.view-pane:not([hidden])');
                if (pane) pane.scrollTop = ${scrollY};
                window.scrollTo(0, ${scrollY});
              })()`);
              await sleep(250);
            }
            const parts = [view, theme];
            if (hr !== null && Number.isFinite(hr)) parts.push(`h${String(hr).replace('.', 'p')}`);
            if (metric) parts.push(metric);
            if (viewports.length > 1 || vp.tag !== '1440x900') parts.push(vp.tag);
            if (scrollY > 0) parts.push(`y${scrollY}`);
            const outFile = path.join(outDir, `${parts.join('_')}.png`);
            await cdp.screenshot(outFile);
            captured.push(outFile);
            console.log(`  SHOT: ${outFile}`);
          }
        }
      }
    }
  } finally {
    await cdp.close();
  }

  console.log(`  JS exceptions: ${cdp.jsExceptions.length} | Console errors: ${cdp.consoleErrors.length}`);
  if (cdp.consoleErrors.length) {
    for (const e of cdp.consoleErrors) console.warn(`  CONSOLE_ERR: ${e}`);
  }
  if (cdp.jsExceptions.length) {
    for (const e of cdp.jsExceptions) console.error(`  JS_EXCEPTION: ${e}`);
    return false;
  }
  return true;
}

// ============================================================================
// 3. CHECK — Static Lint + Live API Health + Runtime Layout/Interaction Invariants
// ============================================================================
async function runCheck(flags) {
  if (!runLint()) return false;

  const baseUrl = String(flags.url || 'http://127.0.0.1:41937').replace(/\/$/, '');
  const tunnelUrl = flags.tunnel === 'off' ? null : String(flags.tunnel || 'https://sango.n8kako-mingo.workers.dev').replace(/\/$/, '');
  const failures = [];

  console.log(`\n[sango check] Probing API health on ${baseUrl}...`);
  for (const ep of ['/api/accounts', '/api/arena', '/api/seeder/status']) {
    try {
      const r = await fetch(`${baseUrl}${ep}`);
      console.log(`  ${ep} -> HTTP ${r.status}`);
      if (r.status !== 200) failures.push(`Local ${ep} returned HTTP ${r.status}`);
    } catch (e) {
      failures.push(`Local ${ep} unreachable: ${e.message}`);
    }
  }
  const headUi = await fetch(`${baseUrl}/profile`, { method: 'HEAD' }).catch(() => null);
  console.log(`  /profile UI mode: ${headUi?.headers?.get('x-sango-ui') || 'embedded-release'}`);

  if (tunnelUrl) {
    try {
      const tr = await fetch(`${tunnelUrl}/api/accounts`);
      console.log(`  Tunnel ${tunnelUrl}/api/accounts -> HTTP ${tr.status}`);
      if (tr.status !== 200) failures.push(`Tunnel returned HTTP ${tr.status}`);
    } catch (e) {
      failures.push(`Tunnel unreachable: ${e.message}`);
    }
  }

  if (failures.length) {
    for (const f of failures) console.error(`  FAIL: ${f}`);
    return false;
  }

  console.log('\n[sango check] Running live Chrome runtime invariants (1440x900)...');
  const cdp = new ChromeSession();
  try {
    await cdp.launch(1440, 900);
    await openAndSelectUser(cdp, baseUrl, '/profile', flags.user || '');

    // Invariant A: Persistent top-right chrome drift == 0px across Profile, Profile-scrolled, DMs, Arena, Notifs
    const rectOf = async () => cdp.eval(`(() => {
      const n = document.getElementById('fr-prof-notif-btn')?.getBoundingClientRect();
      const s = document.getElementById('fr-prof-switch-btn')?.getBoundingClientRect();
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      return {
        notif: n ? { x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.width) } : null,
        sw: s ? { x: Math.round(s.x), y: Math.round(s.y), w: Math.round(s.width) } : null,
        overflow,
      };
    })()`);

    const states = [];
    await navigateView(cdp, 'profile');
    states.push({ name: 'profile', ...(await rectOf()) });

    await cdp.eval(`(() => { const p = document.getElementById('v-profile'); if (p) p.scrollTop = 450; })()`);
    await sleep(250);
    states.push({ name: 'profile-scrolled', ...(await rectOf()) });

    for (const v of ['dms', 'arena', 'notifs']) {
      await navigateView(cdp, v);
      states.push({ name: v, ...(await rectOf()) });
    }

    const base = states[0];
    for (const st of states) {
      if (!st.notif || !st.sw || st.notif.w === 0 || st.sw.w === 0) {
        failures.push(`Persistent top-right buttons missing/hidden on ${st.name}`);
      } else {
        const dx = Math.abs(st.notif.x - base.notif.x) + Math.abs(st.sw.x - base.sw.x);
        const dy = Math.abs(st.notif.y - base.notif.y) + Math.abs(st.sw.y - base.sw.y);
        if (dx > 1 || dy > 1) {
          failures.push(`Chrome drift on ${st.name}: notif=${JSON.stringify(st.notif)} vs baseline=${JSON.stringify(base.notif)}`);
        }
      }
      if (st.overflow > 2) {
        failures.push(`Horizontal overflow (+${st.overflow}px) on ${st.name}`);
      }
    }
    console.log(`  Persistent chrome across 5 states: baseline notif=(${base.notif?.x},${base.notif?.y}) switch=(${base.sw?.x},${base.sw?.y})`);

    // Invariant B: Arena WebGL2 3D ready + drag-vs-click NASDAQ ticker & Circus Mode switch
    await navigateView(cdp, 'arena');
    await sleep(600);
    const arenaCheck = await cdp.eval(`(async () => {
      const shell = document.getElementById('arena-awards-shell');
      if (!shell) return { ok: false, err: 'missing #arena-awards-shell' };
      const cv = document.getElementById('arena-webgl-canvas');
      const webglReady = !!window.__arena3dReady && !!cv && cv.width > 0 && cv.height > 0;
      const r = shell.getBoundingClientRect();
      const beforeOffset = arenaTicker.offset;
      const beforeMetric = arenaMetric;
      const cx = r.left + r.width * 0.6, cy = r.top + r.height * 0.5;
      shell.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: cx, clientY: cy }));
      for (let i = 1; i <= 8; i++) {
        shell.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: cx - i * 30, clientY: cy }));
        await new Promise(res => setTimeout(res, 16));
      }
      shell.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: cx - 240, clientY: cy }));
      const card = shell.querySelector('.arena-award-card[data-arena-select-metric="larp_count"]');
      if (card) card.click();
      await new Promise(res => setTimeout(res, 80));
      const suppressed = arenaMetric === beforeMetric;
      const moved = Math.abs(arenaTicker.offset - beforeOffset);
      await new Promise(res => setTimeout(res, 380));
      // Real pointerdown -> pointerup click directly on a visible drifting cloud card (catches setPointerCapture hijacks!)
      const visCard = [...shell.querySelectorAll('.arena-award-card')].find(el => {
        const cr = el.getBoundingClientRect();
        return cr.left > 120 && cr.right < 1340 && el.dataset.arenaSelectMetric && el.dataset.arenaSelectMetric !== arenaMetric;
      });
      let realClickOk = false;
      let pickedMetric = '';
      if (visCard) {
        pickedMetric = visCard.dataset.arenaSelectMetric;
        const vr = visCard.getBoundingClientRect();
        const vx = vr.left + vr.width * 0.5, vy = vr.top + vr.height * 0.5;
        visCard.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 2, clientX: vx, clientY: vy }));
        await new Promise(res => setTimeout(res, 32));
        visCard.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 2, clientX: vx + 1, clientY: vy }));
        await new Promise(res => setTimeout(res, 180));
        realClickOk = arenaMetric === pickedMetric;
      }
      // Verify hover slows clouds down rather than stopping them!
      shell.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, pointerId: 3 }));
      await new Promise(res => setTimeout(res, 420));
      const hoverSpd = arenaTicker.curSpeed;
      const hoverSlowsNotStops = hoverSpd > 3 && hoverSpd < arenaTicker.autoSpeed * 0.65;
      shell.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, pointerId: 3 }));
      // Switch to Circus Mode via pointer tap on larp_count card
      const card2 = shell.querySelector('.arena-award-card[data-arena-select-metric="larp_count"]');
      if (card2) {
        card2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 4, clientX: 500, clientY: cy }));
        card2.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 4, clientX: 500, clientY: cy }));
      }
      await new Promise(res => setTimeout(res, 500));
      return {
        ok: webglReady && moved > 120 && suppressed && realClickOk && hoverSlowsNotStops && arenaMetric === 'larp_count' && document.getElementById('arena-hero')?.classList.contains('is-circus-mode'),
        webglReady,
        canvasW: cv ? cv.width : 0,
        canvasH: cv ? cv.height : 0,
        moved: Math.round(moved),
        suppressed,
        realClickOk,
        pickedMetric,
        hoverSpd: Math.round(hoverSpd * 10) / 10,
        hoverSlowsNotStops,
        metric: arenaMetric,
        circus: !!document.getElementById('arena-hero')?.classList.contains('is-circus-mode'),
      };
    })()`);
    console.log(`  Arena 3D WebGL, scrubber & Circus check: ${JSON.stringify(arenaCheck)}`);
    if (!arenaCheck.ok) failures.push(`Arena 3D/scrubber/circus invariant failed: ${JSON.stringify(arenaCheck)}`);

    if (cdp.jsExceptions.length) {
      for (const e of cdp.jsExceptions) failures.push(`Uncaught JS exception: ${e}`);
    }
  } finally {
    await cdp.close();
  }

  if (failures.length) {
    for (const f of failures) console.error(`  FAIL: ${f}`);
    return false;
  }
  console.log('  PASS: All runtime invariants green (0px chrome drift, 0 overflow, 0 JS exceptions).');
  return true;
}

// ============================================================================
// 4. MAP — Auto-Generate Machine-Verified Compact FEATURE_MAP.md
// ============================================================================
function buildFeatureMap() {
  const parts = fs.readFileSync(path.join(UI_DIR, 'manifest.txt'), 'utf8')
    .split(/\r?\n/).map(s => s.trim()).filter(s => s && !s.startsWith('#'))
    .map(name => ({ name, loc: countLines(path.join(UI_DIR, name)) }));
  const uiCss = parts.filter(f => f.name.endsWith('.css'));
  const uiJs = parts.filter(f => f.name.endsWith('.js'));
  const rustFiles = listFiles(path.join(ROOT, 'src'), '.rs')
    .map(f => ({ name: path.relative(ROOT, f).replace(/\\/g, '/'), loc: countLines(f) }))
    .sort((a, b) => b.loc - a.loc);
  const totalUi = parts.reduce((a, b) => a + b.loc, 0);
  const totalRs = rustFiles.reduce((a, b) => a + b.loc, 0);

  return `# Sango Feature Map (Machine-Generated)

> Auto-generated via \`node scripts/sango-cli.mjs map --write\`. Do not add prose speculation — keep facts verified from code.
> Codebase snapshot: **${totalRs.toLocaleString('en-US')} LOC Rust** + **${totalUi.toLocaleString('en-US')} LOC UI** (\`src/ui/manifest.txt\`).

## 1. Fast Inner Loop (Zero-Rebuild UI Iteration)
- **Instant UI Hot-Reload (~3ms, no Cargo build):** Run server with \`SANGO_DEV_UI=1 ./kiku --no-open\`. Verify header \`X-Sango-Ui: dev-hot\`.
- **Static Guardrails (<1s):** \`node scripts/sango-cli.mjs lint\`
- **Targeted Screenshots:** \`node scripts/sango-cli.mjs shot <view> --theme dark,washi [--metric grade,larp_count] [--user schoenin] [--viewport 1440x900]\`
- **Fast Smoke Check:** \`node scripts/sango-cli.mjs check\`
- **Test a local release with tunnel disabled:** \`npm run verify:candidate\`
- **Full 8-Tier Verification Suite (required before shipping):** \`node scripts/sango-cli.mjs verify\` (\`--quick\`, \`--tier=...\`, \`--update-goldens\`)
- **Release Deploy (macOS AMFI-safe + \`kiku.prev\` backup):** \`node scripts/sango-cli.mjs deploy\` (never kills \`cloudflared\`)
- **Instant Binary Rollback:** \`node scripts/sango-cli.mjs rollback\` (AMFI-safe fresh-inode restore from \`./kiku.prev\`)
- **Runtime Observability:** \`GET /api/debug/telemetry\` (live per-route p50/p95 latencies + client JS error ring buffer)

## 2. Views, Routes, Selectors & Owners

| View | URL Route | Nav / Fold Selector | Primary JS Owner | Primary CSS Owners | Quick Shot Command |
|---|---|---|---|---|---|
| **Profile** | \`/profile\` | \`#b-acct\` → \`[data-prof-fold="stats"]\` | \`src/ui/js/features/profile_notifs.js\` | \`01_tokens_glass.css\`, \`04_player_responsive.css\` | \`sango-cli.mjs shot profile --theme dark,washi\` |
| **DMs & Games** | \`/profile\` | \`#b-acct\` → \`[data-prof-fold="dms"]\` | \`src/ui/js/features/dms_sharing.js\`, \`dm_games.js\` | \`01_tokens_glass.css\`, \`04_player_responsive.css\` | \`sango-cli.mjs shot dms --theme dark,washi\` |
| **Watch Party** | \`/watch/...\` | Party Orbit / DM Join | \`src/ui/js/features/watch_party.js\` | \`01_tokens_glass.css\`, \`04_player_responsive.css\` | \`src/server/routes_watch_party.rs\` |
| **Arena** | \`/profile\` | \`#b-acct\` → \`[data-prof-fold="arena"]\` | \`src/ui/js/engines/arena3d.js\` | \`05_arena.css\` | \`sango-cli.mjs shot arena --theme dark,washi --metric grade,larp_count\` |
| **Notifications** | \`/profile\` | \`#fr-prof-notif-btn\` (\`[data-prof-fold="notifs"]\`) | \`src/ui/js/features/profile_notifs.js\` | \`01_tokens_glass.css\` | \`sango-cli.mjs shot notifs\` |
| **Anime Library** | \`/anime\` | Default landing view | \`src/ui/js/utilities/anime_media.js\` | \`02_subtitles_dict.css\`, \`04_player_responsive.css\` | \`sango-cli.mjs shot anime\` |
| **Player / Subs** | \`/watch/...\` | Click episode card | \`src/ui/js/utilities/subtitles_dict.js\`, \`features/fullscreen_cinema.js\` | \`02_subtitles_dict.css\`, \`04_player_responsive.css\` | \`sango-cli.mjs shot anime\` |
| **YouTube** | \`/youtube\` | Nav / \`/youtube\` | \`src/ui/js/utilities/youtube_player.js\` | \`03_dock_yt_apps.css\` | \`sango-cli.mjs shot youtube\` |
| **Dictionary** | \`/dict\` | \`#t-books\` | \`src/ui/js/utilities/subtitles_dict.js\`, \`dict_studio.js\`, \`features/books_feedback.js\` | \`02_subtitles_dict.css\` | \`sango-cli.mjs shot dict\` |
| **Anki Cards** | \`/cards\` | \`#t-cards\` | \`src/ui/js/utilities/cards_compare.js\`, \`anki_sync.js\` | \`03_dock_yt_apps.css\` | \`sango-cli.mjs shot cards\` |
| **Seeder / Pipeline** | \`/seeder\` | \`#t-seed\` | \`src/ui/js/utilities/nav_engine.js\` | \`03_dock_yt_apps.css\` | \`sango-cli.mjs shot seeder\` |

## 3. Critical DOM & Theme Tokens
- **Theme attribute:** \`document.documentElement.dataset.theme\` = \`"dark"\` (default) or \`"washi"\` (Light Mode).
- **Account picker gate:** \`#acct-gate:not([hidden]) .acct-card\`
- **Persistent social chrome (0px drift invariant):** \`#prof-fold-bar\` (\`position: fixed\`), \`#fr-prof-notif-btn\`, \`#fr-prof-switch-btn\`
- **Arena NASDAQ ticker:** \`#arena-awards-shell\` (JS drag scrubber \`arenaTicker\`), cards use \`[data-arena-select-metric="<metric>"]\`.
  - Metrics: ${ARENA_METRICS.map(m => `\`${m}\``).join(', ')}.
  - \`larp_count\` toggles \`#arena-hero.is-circus-mode\`.

## 4. Backend Domain Map (Top Rust Modules)
${rustFiles.slice(0, 12).map(f => `- \`${f.name}\` (${f.loc.toLocaleString('en-US')} LOC)`).join('\n')}

## 5. UI Bundle Manifest Order (\`src/ui/manifest.txt\`)
- **CSS:** ${uiCss.map(f => `\`${path.basename(f.name)}\` (${f.loc})`).join(', ')}
- **JS:** ${uiJs.map(f => `\`${path.basename(f.name)}\` (${f.loc})`).join(', ')}
`;
}

function runMap(flags) {
  const md = buildFeatureMap();
  const outPath = path.join(ROOT, 'FEATURE_MAP.md');
  if (flags.write) {
    fs.writeFileSync(outPath, md, 'utf8');
    console.log(`[sango map] Wrote ${outPath} (${md.split('\n').length} lines)`);
  } else {
    process.stdout.write(md);
  }
  return true;
}

// ============================================================================
// 5. DEPLOY — Mechanical Release Pipeline (Never Touches cloudflared)
// ============================================================================
async function runDeploy(flags) {
  if (!runLint()) return false;

  if (!flags['skip-tests']) {
    console.log('\n[sango deploy] Running cargo test --release (avoids target/debug bloat)...');
    const t = spawnSync('cargo', ['test', '--release'], { cwd: ROOT, stdio: 'inherit' });
    if (t.status !== 0) return false;
  }

  console.log('\n[sango deploy] Building release binary...');
  const b = spawnSync('cargo', ['build', '--release'], { cwd: ROOT, stdio: 'inherit' });
  if (b.status !== 0) return false;

  console.log('\n[sango deploy] Installing fresh inode binary (macOS AMFI-safe)...');
  const kikuPath = path.join(ROOT, 'kiku');
  const prevPath = path.join(ROOT, 'kiku.prev');
  const builtPath = path.join(ROOT, 'target', 'release', 'kiku');
  if (fs.existsSync(kikuPath)) {
    try { fs.unlinkSync(prevPath); } catch {}
    fs.copyFileSync(kikuPath, prevPath);
    fs.chmodSync(prevPath, 0o755);
    console.log(`  Backed up previous binary to ${prevPath}`);
  }
  try { fs.unlinkSync(kikuPath); } catch {}
  fs.copyFileSync(builtPath, kikuPath);
  fs.chmodSync(kikuPath, 0o755);
  const st = fs.statSync(kikuPath);
  console.log(`  Installed ${kikuPath} (${(st.size / (1024 * 1024)).toFixed(1)} MB)`);
  console.log('  NOTE: Restart ONLY the ./kiku daemon (NEVER kill cloudflared / start-sango-tunnel.sh).');
  console.log('  ROLLBACK: Run `node scripts/sango-cli.mjs rollback` to restore ./kiku.prev at any time.');
  console.log('  TIP:  Launch with `SANGO_DEV_UI=1 exec ./kiku --no-open` during active UI work for ~3ms hot reload.');
  return true;
}

function runRollback() {
  const kikuPath = path.join(ROOT, 'kiku');
  const prevPath = path.join(ROOT, 'kiku.prev');
  if (!fs.existsSync(prevPath)) {
    console.error(`[sango rollback] No backup binary found at ${prevPath}`);
    return false;
  }
  const tmpPath = path.join(ROOT, 'kiku.rollback.tmp');
  fs.copyFileSync(prevPath, tmpPath);
  fs.chmodSync(tmpPath, 0o755);
  try { fs.unlinkSync(kikuPath); } catch {}
  fs.renameSync(tmpPath, kikuPath);
  const st = fs.statSync(kikuPath);
  console.log(`[sango rollback] Restored ${kikuPath} from ${prevPath} (${(st.size / (1024 * 1024)).toFixed(1)} MB, fresh inode).`);
  console.log('  NOTE: Restart ONLY the ./kiku daemon (NEVER kill cloudflared / start-sango-tunnel.sh).');
  return true;
}

function printHelp() {
  console.log(`Sango CLI Lever (scripts/sango-cli.mjs)

Usage:
  node scripts/sango-cli.mjs lint
  node scripts/sango-cli.mjs shot <view> [--theme dark,washi] [--metric grade,larp_count] [--user schoenin] [--viewport 1440x900] [--scroll 0] [--out /tmp/sango-shots]
  node scripts/sango-cli.mjs check [--url http://127.0.0.1:41937] [--tunnel https://sango.n8kako-mingo.workers.dev|off]
  node scripts/sango-cli.mjs verify [--quick] [--tier=static,api,perf,sandbox,ui,arena3d,responsive,visual] [--candidate] [--sandbox-release] [--skip-rust] [--update-goldens] [--init-fixture-goldens] [--tunnel=off] [--json]
  node scripts/sango-cli.mjs map [--write]
  node scripts/sango-cli.mjs chart [--out /path/to/chart.html]
  node scripts/sango-cli.mjs eval [--json] [--golden] [--live http://127.0.0.1:41937]
  node scripts/sango-cli.mjs deploy [--skip-tests]
  node scripts/sango-cli.mjs rollback

Views: ${Object.keys(VIEW_SPECS).join(', ')}
Arena metrics: ${ARENA_METRICS.join(', ')}`);
}

const { cmd, positionals, flags } = parseArgs(process.argv.slice(2));
let ok = true;
try {
  if (cmd === 'lint') ok = runLint();
  else if (cmd === 'shot') ok = await runShot(positionals, flags);
  else if (cmd === 'check') ok = await runCheck(flags);
  else if (cmd === 'verify') {
    const { runVerificationSuite } = await import('./verify/runner.mjs');
    ok = await runVerificationSuite(process.argv.slice(3));
  }
  else if (cmd === 'map') ok = runMap(flags);
  else if (cmd === 'chart') {
    const r = spawnSync('node', [path.join(__dirname, 'sango-chart.mjs'), ...process.argv.slice(3)], { stdio: 'inherit', cwd: ROOT });
    ok = r.status === 0;
  }
  else if (cmd === 'eval') {
    const r = spawnSync('node', [path.join(__dirname, 'sango-eval.mjs'), ...process.argv.slice(3)], { stdio: 'inherit', cwd: ROOT });
    ok = r.status === 0;
  }
  else if (cmd === 'deploy') ok = await runDeploy(flags);
  else if (cmd === 'rollback') ok = runRollback();
  else printHelp();
} catch (err) {
  console.error(`[sango ${cmd}] ERROR:`, err?.message || err);
  ok = false;
}
process.exit(ok ? 0 : 1);
