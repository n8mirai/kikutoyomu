/**
 * Sango Verification Suite — Zero-Dependency Chrome DevTools Protocol (CDP) Driver
 * Supports hardware Metal WebGL on macOS, full network 4xx/5xx auditing,
 * console/exception tracking, FPS measurement, pointer/keyboard dispatch, and screenshots.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep } from './http.mjs';

export const CHROME_BIN = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find(p => p && fs.existsSync(p));

export class ChromeDriver {
  constructor(opts = {}) {
    this.proc = null;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
    this.jsExceptions = [];
    this.consoleErrors = [];
    this.networkFailures = [];
    this.baseUrl = (opts.baseUrl || 'http://127.0.0.1:41937').replace(/\/$/, '');
    this.profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-verify-cdp-'));
    this.port = 9500 + Math.floor(Math.random() * 400);
    this.ignoreNetworkPatterns = [
      /\/api\/anki\/proxy/,     // Optional desktop AnkiConnect host check
      /\/logo\//,               // Intentional 404 fallback when a series has no transparent title logo PNG
      /\/banner\//,             // Intentional 404 fallback when a series has no custom wide banner image
      /\/card-media\//,         // Optional screenshot media for text-only / migrated Anki cards
      /favicon\.ico$/,
      /fonts\.googleapis\.com/,
      /fonts\.gstatic\.com/,
      /ytimg\.com/,
      /ggpht\.com/,
      /googleusercontent\.com/,
      /tmdb\.org/,
      /metahub\.space/,
      /tvmaze\.com/,
      /anilist\.co/,
    ];
  }

  async launch(width = 1440, height = 900, dpr = 2) {
    if (!CHROME_BIN) throw new Error('Google Chrome / Chromium not found (set CHROME_BIN)');
    const isMac = process.platform === 'darwin';
    const args = [
      '--headless=new',
      `--remote-debugging-port=${this.port}`,
      `--user-data-dir=${this.profileDir}`,
      `--window-size=${width},${height}`,
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--use-gl=angle',
      ...(isMac ? ['--use-angle=metal'] : []),
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      'about:blank',
    ];
    this.proc = spawn(CHROME_BIN, args, { stdio: 'ignore' });

    let wsUrl = null;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/json/list`);
        const list = await res.json();
        const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) {
          wsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {}
      await sleep(100);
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
        const text = (msg.params.args || []).map(a => a.value ?? a.description ?? '').join(' ').trim();
        if (text) this.consoleErrors.push(text);
      } else if (msg.method === 'Network.responseReceived') {
        const r = msg.params?.response;
        if (r && r.status >= 400 && r.url && r.url.startsWith(this.baseUrl)) {
          const ignored = this.ignoreNetworkPatterns.some(re => re.test(r.url));
          if (!ignored) {
            this.networkFailures.push({ status: r.status, url: r.url });
          }
        }
      }
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.setViewport(width, height, dpr);
  }

  async setViewport(width, height, dpr = 2) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: dpr,
      mobile: width <= 768,
    });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const txt = res.exceptionDetails.exception?.description || res.exceptionDetails.text;
      throw new Error(`CDP eval failed: ${txt}`);
    }
    return res.result?.value;
  }

  async waitFor(predicateExpr, timeoutMs = 12000, pollMs = 80) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const val = await this.eval(predicateExpr);
        if (val) return val;
      } catch {}
      await sleep(pollMs);
    }
    return null;
  }

  async navigate(route = '/profile', userQuery = 'nathan') {
    const t0 = performance.now();
    await this.send('Page.navigate', { url: `${this.baseUrl}${route}` });
    await this.waitFor(`typeof setTab === 'function' && !!document.getElementById('v-profile')`, 15000);
    await sleep(350);
    await this.selectUser(userQuery);
    return +(performance.now() - t0).toFixed(1);
  }

  async selectUser(userQuery = '') {
    await this.eval(`(async () => {
      const want = ${JSON.stringify(String(userQuery || '').toLowerCase())};
      const gate = document.getElementById('acct-gate');
      if (gate && !gate.hidden) {
        const cards = Array.from(gate.querySelectorAll('.acct-card'));
        let pick = want ? cards.find(c => (c.textContent || '').toLowerCase().includes(want)) : null;
        if (!pick) pick = cards[0];
        if (pick) { pick.click(); await new Promise(r => setTimeout(r, 700)); }
      } else if (want && typeof switchAccount === 'function') {
        try {
          const res = await fetch('/api/accounts').then(r => r.json());
          const u = (res.accounts || []).find(a =>
            (a.username || '').toLowerCase() === want ||
            (a.display_name || '').toLowerCase() === want ||
            (a.id || '').toLowerCase() === want
          );
          if (u && typeof meAccount !== 'undefined' && meAccount?.id !== u.id) {
            await switchAccount(u.id);
            await new Promise(r => setTimeout(r, 600));
          }
        } catch {}
      }
    })()`);
  }

  async setTheme(theme = 'dark') {
    const norm = theme === 'light' ? 'washi' : theme;
    await this.eval(`(() => {
      if (typeof applyTheme === 'function') applyTheme(${JSON.stringify(norm)});
      else {
        localStorage.setItem('kiku_theme', ${JSON.stringify(norm)});
        document.documentElement.setAttribute('data-theme', ${JSON.stringify(norm)});
      }
    })()`);
    await sleep(260);
  }

  async gotoView(tab, fold = null) {
    await this.eval(`(async () => {
      const t = ${JSON.stringify(tab)};
      if (typeof setTab === 'function' && (typeof curTab === 'undefined' || curTab !== t)) {
        setTab(t);
        await new Promise(r => setTimeout(r, 320));
      }
      const f = ${JSON.stringify(fold)};
      if (f) {
        const fb = document.querySelector('[data-prof-fold="' + f + '"]');
        if (fb) { fb.click(); await new Promise(r => setTimeout(r, 420)); }
      }
    })()`);
    await sleep(250);
  }

  async mouseMove(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  }

  async mouseClick(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async pressKey(key) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
  }

  async measureFps(frames = 40) {
    return this.eval(`new Promise(resolve => {
      const times = [];
      let prev = performance.now();
      function step(now) {
        times.push(now - prev);
        prev = now;
        if (times.length < ${frames}) requestAnimationFrame(step);
        else {
          times.sort((a, b) => a - b);
          const avg = times.reduce((a, b) => a + b, 0) / times.length;
          resolve({
            avgMs: +avg.toFixed(2),
            medMs: +times[Math.floor(times.length / 2)].toFixed(2),
            p95Ms: +times[Math.min(times.length - 1, Math.floor(times.length * 0.95))].toFixed(2),
            fps: +(1000 / Math.max(0.1, avg)).toFixed(1),
          });
        }
      }
      requestAnimationFrame(step);
    })`);
  }

  async screenshot(outPath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    return outPath;
  }

  resetErrorLogs() {
    this.jsExceptions.length = 0;
    this.consoleErrors.length = 0;
    this.networkFailures.length = 0;
  }

  async close() {
    try { this.ws?.close(); } catch {}
    try { this.proc?.kill('SIGKILL'); } catch {}
    await sleep(100);
    try { fs.rmSync(this.profileDir, { recursive: true, force: true }); } catch {}
  }
}
