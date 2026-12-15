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
    const timeoutMs = opts.timeoutMs || 15000;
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

    let settled = false;
    let gotResponse = false;
    let deadlineTimer = null;

    const finishResolve = (val) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      resolve(val);
    };
    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const t0 = performance.now();
    const req = mod.request(
      {
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers,
        timeout: timeoutMs,
      },
      res => {
        gotResponse = true;
        let ended = false;
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('error', err => finishReject(err));
        res.on('aborted', () => {
          const err = new Error(`HTTP response aborted for ${method} ${fullUrl}`);
          err.code = 'ECONNRESET';
          finishReject(err);
        });
        res.on('close', () => {
          if (!ended && !res.complete) {
            const err = new Error(`HTTP response closed prematurely for ${method} ${fullUrl}`);
            err.code = 'ECONNRESET';
            finishReject(err);
          }
        });
        res.on('end', () => {
          ended = true;
          if (!res.complete) {
            const err = new Error(`HTTP response incomplete for ${method} ${fullUrl}`);
            err.code = 'ECONNRESET';
            return finishReject(err);
          }
          const ms = performance.now() - t0;
          const status = res.statusCode || 0;
          const wireBuf = Buffer.concat(chunks);
          const expectsBody = method !== 'HEAD' && status !== 204 && status !== 304;
          const clHeader = res.headers['content-length'];
          if (expectsBody && clHeader !== undefined) {
            const expectedBytes = Number(clHeader);
            if (Number.isFinite(expectedBytes) && expectedBytes >= 0 && wireBuf.length !== expectedBytes) {
              const err = new Error(`HTTP truncated body (${wireBuf.length}/${expectedBytes} bytes) for ${method} ${fullUrl}`);
              err.code = 'ETRUNCATED';
              return finishReject(err);
            }
          }

          const enc = String(res.headers['content-encoding'] || 'none').trim().toLowerCase() || 'none';
          let rawBuf = wireBuf;
          if (expectsBody && (enc === 'gzip' || enc === 'x-gzip')) {
            if (wireBuf.length === 0) {
              const err = new Error(`Gzip decode failed (empty body) for ${method} ${fullUrl}`);
              err.code = 'EGZIP_DECODE';
              return finishReject(err);
            }
            try {
              rawBuf = zlib.gunzipSync(wireBuf);
            } catch (e) {
              const err = new Error(`Gzip decode failed (${e.message}) for ${method} ${fullUrl}`);
              err.code = 'EGZIP_DECODE';
              err.cause = e;
              return finishReject(err);
            }
          } else if (expectsBody && enc === 'deflate') {
            if (wireBuf.length === 0) {
              const err = new Error(`Deflate decode failed (empty body) for ${method} ${fullUrl}`);
              err.code = 'EDEFLATE_DECODE';
              return finishReject(err);
            }
            try {
              rawBuf = zlib.inflateSync(wireBuf);
            } catch (e) {
              const err = new Error(`Deflate decode failed (${e.message}) for ${method} ${fullUrl}`);
              err.code = 'EDEFLATE_DECODE';
              err.cause = e;
              return finishReject(err);
            }
          } else if (expectsBody && enc === 'br') {
            if (wireBuf.length === 0) {
              const err = new Error(`Brotli decode failed (empty body) for ${method} ${fullUrl}`);
              err.code = 'EBR_DECODE';
              return finishReject(err);
            }
            try {
              rawBuf = zlib.brotliDecompressSync(wireBuf);
            } catch (e) {
              const err = new Error(`Brotli decode failed (${e.message}) for ${method} ${fullUrl}`);
              err.code = 'EBR_DECODE';
              err.cause = e;
              return finishReject(err);
            }
          }

          let json = null;
          let jsonError = null;
          const ct = String(res.headers['content-type'] || '');
          if (ct.includes('json') || (rawBuf.length > 0 && (rawBuf[0] === 0x7b || rawBuf[0] === 0x5b))) {
            try {
              json = JSON.parse(rawBuf.toString('utf8'));
            } catch (e) {
              jsonError = e.message;
            }
          }
          finishResolve({
            status,
            headers: res.headers,
            enc,
            ms,
            wireBytes: wireBuf.length,
            rawBytes: rawBuf.length,
            text: rawBuf.toString('utf8'),
            rawBuf,
            json,
            jsonError,
          });
        });
      },
    );

    deadlineTimer = setTimeout(() => {
      const err = new Error(`HTTP deadline exceeded (${timeoutMs}ms) for ${method} ${fullUrl}`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
      finishReject(err);
    }, timeoutMs);
    deadlineTimer.unref?.();

    req.on('timeout', () => {
      const err = new Error(`HTTP timeout (${timeoutMs}ms) for ${method} ${fullUrl}`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
      finishReject(err);
    });
    req.on('error', err => finishReject(err));
    req.on('close', () => {
      if (!settled && !gotResponse) {
        const err = new Error(`HTTP connection closed before response for ${method} ${fullUrl}`);
        err.code = 'ECONNRESET';
        finishReject(err);
      }
    });
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export async function benchEndpoint(baseUrl, relPath, opts = {}) {
  const warmup = opts.warmup ?? 1;
  const runs = opts.runs ?? 5;
  const expectedStatus = opts.expectedStatus ?? 200;
  const requireGzip = !!opts.requireGzip;
  const allowEmpty = !!opts.allowEmpty;
  const maxWireBytes = typeof opts.maxWireBytes === 'number' ? opts.maxWireBytes : null;
  const validate = typeof opts.validate === 'function' ? opts.validate : null;
  const url = `${baseUrl}${relPath}`;

  const statusMatches = (status) => {
    if (Array.isArray(expectedStatus)) return expectedStatus.includes(status);
    if (typeof expectedStatus === 'function') return !!expectedStatus(status);
    return status === expectedStatus;
  };

  const evaluateSample = (r) => {
    const errors = [];
    if (!statusMatches(r.status)) {
      errors.push(`unexpected status ${r.status}`);
    }
    if (!allowEmpty && r.rawBytes <= 0) {
      errors.push('empty body');
    }
    if (requireGzip && r.enc !== 'gzip' && !(r.rawBytes > 0 && r.rawBytes <= 1024)) {
      errors.push(`expected gzip encoding, got ${r.enc}`);
    }
    if (maxWireBytes !== null && r.wireBytes > maxWireBytes) {
      errors.push(`wireBytes ${r.wireBytes} > ${maxWireBytes}`);
    }
    if (validate && errors.length === 0) {
      let valid = false;
      let reason = '';
      try {
        const v = validate(r);
        if (typeof v === 'string') {
          valid = v.length === 0;
          reason = v;
        } else {
          valid = !!v;
          reason = valid ? '' : 'invalid response shape';
        }
      } catch (e) {
        valid = false;
        reason = e?.message || 'validator threw';
      }
      if (!valid) errors.push(reason || 'invalid response shape');
    }
    return errors;
  };

  const warmupErrors = [];
  for (let i = 0; i < warmup; i++) {
    try {
      const wr = await httpRaw(url, opts);
      const wErrs = evaluateSample(wr);
      if (wErrs.length) warmupErrors.push({ run: i, status: wr.status, errors: wErrs });
    } catch (e) {
      warmupErrors.push({ run: i, status: 0, errors: [e?.message || String(e)] });
    }
  }

  const samples = [];
  const validTimings = [];
  const failedTimings = [];
  let lastValid = null;
  let lastAny = null;
  let maxWire = 0;
  let maxRaw = 0;

  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    try {
      const res = await httpRaw(url, opts);
      lastAny = res;
      if (res.wireBytes > maxWire) maxWire = res.wireBytes;
      if (res.rawBytes > maxRaw) maxRaw = res.rawBytes;
      const errors = evaluateSample(res);
      const ok = errors.length === 0;
      samples.push({
        run: i,
        ok,
        status: res.status,
        enc: res.enc,
        ms: +res.ms.toFixed(2),
        wireBytes: res.wireBytes,
        rawBytes: res.rawBytes,
        errors,
      });
      if (ok) {
        validTimings.push(res.ms);
        lastValid = res;
      } else {
        failedTimings.push(res.ms);
      }
    } catch (e) {
      const ms = performance.now() - t0;
      samples.push({
        run: i,
        ok: false,
        status: 0,
        enc: 'error',
        ms: +ms.toFixed(2),
        wireBytes: 0,
        rawBytes: 0,
        errors: [e?.message || String(e)],
      });
      failedTimings.push(ms);
    }
  }

  const failedSamples = samples.filter(s => !s.ok);
  const firstFailure = failedSamples[0] || null;
  const firstEncFailure = samples.find(s => s.errors.some(e => e.includes('gzip') || e.includes('decode')));
  const sortedValid = [...validTimings].sort((a, b) => a - b);
  const hasValid = sortedValid.length > 0;
  const medMs = hasValid ? sortedValid[Math.floor(sortedValid.length / 2)] : null;
  const p95Ms = hasValid ? sortedValid[Math.min(sortedValid.length - 1, Math.floor(sortedValid.length * 0.95))] : null;

  return {
    ok: failedSamples.length === 0 && validTimings.length === runs && runs > 0,
    status: firstFailure ? firstFailure.status : (lastValid?.status ?? 0),
    statuses: samples.map(s => s.status),
    enc: firstEncFailure ? firstEncFailure.enc : (lastValid?.enc ?? lastAny?.enc ?? 'error'),
    wireBytes: maxWire,
    rawBytes: maxRaw,
    minMs: hasValid ? +sortedValid[0].toFixed(2) : null,
    medMs: hasValid ? +medMs.toFixed(2) : null,
    p95Ms: hasValid ? +p95Ms.toFixed(2) : null,
    maxMs: hasValid ? +sortedValid[sortedValid.length - 1].toFixed(2) : null,
    validTimings: sortedValid.map(v => +v.toFixed(2)),
    failedTimings: failedTimings.map(v => +v.toFixed(2)),
    passedCount: validTimings.length,
    failedCount: failedSamples.length,
    samples,
    warmupErrors,
    errors: failedSamples.flatMap(s => s.errors.map(e => `run#${s.run}: ${e}`)),
    json: lastValid?.json ?? null,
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
