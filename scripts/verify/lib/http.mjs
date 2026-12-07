/**
 * Sango Verification Suite — HTTP, Gzip, Latency & Assertion Context Helpers
 * Zero external npm dependencies. Uses raw node:http/https to measure exact compressed wire bytes.
 */
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';

export function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

export function httpRaw(fullUrl, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(fullUrl);
    const mod = u.protocol === 'https:' ? https : http;
    const method = (opts.method || 'GET').toUpperCase();
    const headers = {
      'Accept-Encoding': 'gzip',
      ...(opts.headers || {}),
    };
    let bodyBuf = null;
    if (opts.body !== undefined) {
      bodyBuf = Buffer.isBuffer(opts.body)
        ? opts.body
        : Buffer.from(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body), 'utf8');
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      headers['Content-Length'] = String(bodyBuf.length);
    }

    const t0 = performance.now();
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers,
        timeout: opts.timeoutMs || 15000,
      },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          const ms = performance.now() - t0;
          const wireBuf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || 'none').toLowerCase();
          let rawBuf = wireBuf;
          if (enc === 'gzip' && wireBuf.length > 0) {
            try {
              rawBuf = zlib.gunzipSync(wireBuf);
            } catch {}
          }
          let json = null;
          const ct = String(res.headers['content-type'] || '');
          if (ct.includes('json') || (rawBuf.length > 0 && (rawBuf[0] === 0x7b || rawBuf[0] === 0x5b))) {
            try {
              json = JSON.parse(rawBuf.toString('utf8'));
            } catch {}
          }
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            enc,
            ms,
            wireBytes: wireBuf.length,
            rawBytes: rawBuf.length,
            text: rawBuf.toString('utf8'),
            rawBuf,
            json,
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`HTTP timeout (${opts.timeoutMs || 15000}ms) for ${method} ${fullUrl}`));
    });
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export async function benchEndpoint(baseUrl, relPath, opts = {}) {
  const warmup = opts.warmup ?? 1;
  const runs = opts.runs ?? 5;
  const url = `${baseUrl}${relPath}`;
  for (let i = 0; i < warmup; i++) {
    await httpRaw(url, opts);
  }
  const samples = [];
  let last = null;
  for (let i = 0; i < runs; i++) {
    last = await httpRaw(url, opts);
    samples.push(last.ms);
  }
  samples.sort((a, b) => a - b);
  const medMs = samples[Math.floor(samples.length / 2)];
  const p95Ms = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))];
  return {
    status: last.status,
    enc: last.enc,
    wireBytes: last.wireBytes,
    rawBytes: last.rawBytes,
    minMs: +samples[0].toFixed(2),
    medMs: +medMs.toFixed(2),
    p95Ms: +p95Ms.toFixed(2),
    maxMs: +samples[samples.length - 1].toFixed(2),
    json: last.json,
  };
}

export class VerifyReporter {
  constructor(opts = {}) {
    this.quiet = !!opts.quiet;
    this.checks = [];
    this.tiers = [];
    this.perfMetrics = [];
    this.visuals = [];
    this.startedAt = Date.now();
  }

  beginTier(id, title) {
    const tier = { id, title, startedAt: Date.now(), finishedAt: 0, pass: 0, fail: 0, warn: 0, skip: 0 };
    this.tiers.push(tier);
    this._activeTier = tier;
    if (!this.quiet) {
      console.log(`\n\x1b[1m\x1b[36m━━━ [${id.toUpperCase()}] ${title} ━━━\x1b[0m`);
    }
    return tier;
  }

  endTier() {
    if (this._activeTier) {
      this._activeTier.finishedAt = Date.now();
      const dt = this._activeTier.finishedAt - this._activeTier.startedAt;
      if (!this.quiet) {
        const t = this._activeTier;
        const color = t.fail > 0 ? '\x1b[31m' : '\x1b[32m';
        console.log(
          `${color}  Summary [${t.id}]: ${t.pass} pass, ${t.fail} fail${t.warn ? `, ${t.warn} warn` : ''}${t.skip ? `, ${t.skip} skip` : ''} (${(dt / 1000).toFixed(2)}s)\x1b[0m`,
        );
      }
      this._activeTier = null;
    }
  }

  check(name, ok, detail = '', extra = null) {
    const status = ok ? 'pass' : 'fail';
    const tierId = this._activeTier?.id || 'general';
    const entry = { tier: tierId, name, status, detail: String(detail || ''), extra };
    this.checks.push(entry);
    if (this._activeTier) {
      if (ok) this._activeTier.pass++;
      else this._activeTier.fail++;
    }
    if (!this.quiet) {
      const badge = ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
      console.log(`  [${badge}] ${name}${detail ? ` \x1b[90m— ${detail}\x1b[0m` : ''}`);
    }
    return ok;
  }

  warn(name, detail = '') {
    const tierId = this._activeTier?.id || 'general';
    this.checks.push({ tier: tierId, name, status: 'warn', detail: String(detail || '') });
    if (this._activeTier) this._activeTier.warn++;
    if (!this.quiet) {
      console.log(`  [\x1b[33mWARN\x1b[0m] ${name}${detail ? ` \x1b[90m— ${detail}\x1b[0m` : ''}`);
    }
  }

  skip(name, detail = '') {
    const tierId = this._activeTier?.id || 'general';
    this.checks.push({ tier: tierId, name, status: 'skip', detail: String(detail || '') });
    if (this._activeTier) this._activeTier.skip++;
    if (!this.quiet) {
      console.log(`  [\x1b[90mSKIP\x1b[0m] ${name}${detail ? ` — ${detail}` : ''}`);
    }
  }

  recordPerf(metric) {
    this.perfMetrics.push(metric);
  }

  recordVisual(item) {
    this.visuals.push(item);
  }

  totals() {
    let pass = 0, fail = 0, warn = 0, skip = 0;
    for (const c of this.checks) {
      if (c.status === 'pass') pass++;
      else if (c.status === 'fail') fail++;
      else if (c.status === 'warn') warn++;
      else skip++;
    }
    return { pass, fail, warn, skip, total: this.checks.length, durationMs: Date.now() - this.startedAt };
  }
}
