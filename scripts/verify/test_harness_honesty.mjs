/**
 * Deterministic Regression Tests for Verification Harness Honesty (SG-028..SG-032)
 * Zero external dependencies. Uses node:test, node:assert/strict, and ephemeral local servers.
 *
 * Run:
 *   node --test scripts/verify/test_harness_honesty.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import { httpRaw, benchEndpoint, VerifyReporter } from './lib/http.mjs';
import { runPerfBudgetsSuite } from './suites/03_perf_budgets.mjs';
import { runLiveGoldenChecks } from '../sango-eval.mjs';
import {
  parseBatchVerdicts,
  auditBatchWithRetries,
  runPrecisionAudit,
} from '../audit_grammar_precision.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');

async function startHttpServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  };
}

async function startTcpServer(onConnection) {
  const server = net.createServer(onConnection);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  };
}

function makeValidRoutePayload(urlStr) {
  const u = new URL(urlStr, 'http://127.0.0.1');
  const p = u.pathname;
  if (p === '/') {
    return {
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><head><title>Sango</title></head><body>${'x'.repeat(2048)}</body></html>`,
    };
  }
  if (p === '/vendor/three.module.min.js') {
    return {
      contentType: 'application/javascript; charset=utf-8',
      body: `export const REVISION = "170"; // ${'a'.repeat(2048)}`,
    };
  }
  let obj = {};
  if (p === '/api/state') {
    obj = {
      library: [{ id: 'steins-gate', episodes: [{ id: 'ep-01' }] }],
      accounts: [{ id: 'default' }, { id: 'peer-1' }],
      pad: 's'.repeat(1500),
    };
  } else if (p === '/api/anime/comprehension') {
    obj = { series: { 'steins-gate': 88.5 } };
  } else if (p.startsWith('/api/subtitles/')) {
    obj = { cues: [{ id: 1, text: 'テスト' }], pad: 's'.repeat(1500) };
  } else if (p.startsWith('/api/corpus/')) {
    obj = { words: [{ word: '食べる', count: 5 }], pad: 's'.repeat(1500) };
  } else if (p === '/api/compare') {
    obj = { overlap: { shared_known_count: 10 }, pad: 's'.repeat(1500) };
  } else if (p === '/api/arena') {
    obj = { week: { label: 'W1', total_days: 7 }, users: [], pad: 's'.repeat(1500) };
  } else if (p === '/api/dict') {
    obj = { entries: [{ word: '食べる', reading: 'たべる' }], pad: 's'.repeat(1500) };
  } else if (p === '/api/dict/search') {
    obj = { results: [{ word: '食べる' }], pad: 's'.repeat(1500) };
  } else if (p === '/api/dict/detail') {
    obj = { word: '経験', senses: ['experience'], pad: 's'.repeat(1500) };
  } else if (p === '/api/dict/examples') {
    obj = { examples: [] };
  } else if (p === '/api/dms') {
    obj = { unchanged: true, ver: 1 };
  } else if (p === '/api/pipeline/jobs') {
    obj = { jobs: [], ignored_warnings: [], pad: 's'.repeat(1500) };
  } else if (p === '/api/yt/home') {
    obj = { hero_picks: [], shelves: [], pad: 's'.repeat(1500) };
  }
  return {
    contentType: 'application/json; charset=utf-8',
    body: JSON.stringify(obj),
  };
}

// ============================================================================
// SG-028: Truncated Content-Length / early socket close must reject promptly
// ============================================================================
test('SG-028: truncated body after headers rejects promptly (never hangs)', async () => {
  const srv = await startTcpServer((socket) => {
    socket.once('data', () => {
      socket.write(
        'HTTP/1.1 200 OK\r\n' +
        'Content-Type: application/json\r\n' +
        'Content-Length: 100\r\n' +
        'Connection: close\r\n\r\n' +
        '{',
      );
      setTimeout(() => socket.destroy(), 2);
    });
  });

  try {
    const t0 = performance.now();
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () => httpRaw(`${srv.baseUrl}/cut`, { timeoutMs: 250 })),
    );
    const elapsedMs = performance.now() - t0;

    for (const r of results) {
      assert.equal(r.status, 'rejected', 'truncated socket must reject');
    }
    assert.ok(elapsedMs < 600, `expected prompt rejection, took ${elapsedMs.toFixed(1)}ms`);
  } finally {
    await srv.close();
  }
});

test('SG-028: stalled body enforces wall-clock deadline and full body succeeds', async () => {
  const openSockets = new Set();
  const srv = await startTcpServer((socket) => {
    openSockets.add(socket);
    socket.on('close', () => openSockets.delete(socket));
    socket.once('data', (buf) => {
      const reqLine = buf.toString('utf8').split('\r\n')[0] || '';
      if (reqLine.includes('/stall')) {
        socket.write(
          'HTTP/1.1 200 OK\r\n' +
          'Content-Type: text/plain\r\n' +
          'Content-Length: 100\r\n\r\n' +
          'x',
        );
        // Intentionally never send remaining 99 bytes or close
      } else {
        const payload = JSON.stringify({ ok: true });
        socket.end(
          'HTTP/1.1 200 OK\r\n' +
          'Content-Type: application/json\r\n' +
          `Content-Length: ${Buffer.byteLength(payload)}\r\n` +
          'Connection: close\r\n\r\n' +
          payload,
        );
      }
    });
  });

  try {
    const t0 = performance.now();
    await assert.rejects(
      () => httpRaw(`${srv.baseUrl}/stall`, { timeoutMs: 120 }),
      /timeout|deadline|aborted|closed/i,
    );
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 500, `deadline should fire promptly, took ${elapsedMs.toFixed(1)}ms`);

    const okRes = await httpRaw(`${srv.baseUrl}/ok`, { timeoutMs: 500 });
    assert.equal(okRes.status, 200);
    assert.deepEqual(okRes.json, { ok: true });
  } finally {
    for (const s of openSockets) s.destroy();
    await srv.close();
  }
});

// ============================================================================
// SG-029: HTTP batch must fail on any non-2xx slot & separate failed timings
// ============================================================================
test('SG-029: benchEndpoint fails when 4/5 samples return 503 and rotates failure across all 5 slots', async () => {
  // Part 1: Exact repro — warmup 200, then 4x 503, then 1x 200
  let call = 0;
  const srv1 = await startHttpServer((req, res) => {
    const idx = call++;
    if (idx === 0 || idx === 5) {
      const gz = zlib.gzipSync(Buffer.from(JSON.stringify({ ok: true })));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(gz);
    } else {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('service unavailable');
    }
  });

  try {
    const batch = await benchEndpoint(srv1.baseUrl, '/probe', { warmup: 1, runs: 5, expectedStatus: 200 });
    assert.equal(batch.ok, false, '4/5 503 batch must fail');
    assert.equal(batch.status, 503, 'failing batch status must not report 200');
    assert.equal(batch.passedCount, 1);
    assert.equal(batch.failedCount, 4);
    assert.equal(batch.samples.length, 5);
    assert.equal(batch.validTimings.length, 1);
    assert.equal(batch.failedTimings.length, 4);
  } finally {
    await srv1.close();
  }

  // Part 2: Rotate a single 503 failure through all 5 timed slots (0..4), then verify 5 valid samples pass
  let failSlot = 0;
  let reqCount = 0;
  const srv2 = await startHttpServer((req, res) => {
    const idx = reqCount++;
    // idx 0 is warmup; timed slots are idx 1..5 -> slot = idx - 1
    const slot = idx - 1;
    if (slot === failSlot) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      res.end('transient 503');
      return;
    }
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify({ ok: true, slot })));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
    res.end(gz);
  });

  try {
    for (let slot = 0; slot < 5; slot++) {
      failSlot = slot;
      reqCount = 0;
      const r = await benchEndpoint(srv2.baseUrl, '/rotate', { warmup: 1, runs: 5, expectedStatus: 200 });
      assert.equal(r.ok, false, `failure at slot ${slot} must fail batch`);
      assert.equal(r.status, 503, `failure at slot ${slot} must surface status 503`);
      assert.equal(r.failedCount, 1);
      assert.equal(r.passedCount, 4);
      assert.equal(r.samples[slot].ok, false);
      assert.equal(r.samples[slot].status, 503);
    }

    // All 5 valid must pass
    failSlot = -999;
    reqCount = 0;
    const okBatch = await benchEndpoint(srv2.baseUrl, '/rotate', { warmup: 1, runs: 5, expectedStatus: 200 });
    assert.equal(okBatch.ok, true);
    assert.equal(okBatch.status, 200);
    assert.equal(okBatch.passedCount, 5);
    assert.equal(okBatch.failedCount, 0);
    assert.equal(okBatch.validTimings.length, 5);
    assert.equal(okBatch.failedTimings.length, 0);
  } finally {
    await srv2.close();
  }
});

test('SG-029: 03_perf_budgets suite fails route with intermittent 503s', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-sg029-'));
  let arenaTimedCalls = 0;
  const srv = await startHttpServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/api/arena') {
      const n = arenaTimedCalls++;
      // Warmup (0) -> 200, next 4 (1..4) -> 503, final (5) -> 200
      if (n >= 1 && n <= 4) {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('overloaded');
        return;
      }
    }
    const { contentType, body } = makeValidRoutePayload(req.url);
    const gz = zlib.gzipSync(Buffer.from(body, 'utf8'));
    res.writeHead(200, { 'Content-Type': contentType, 'Content-Encoding': 'gzip' });
    res.end(gz);
  });

  try {
    const reporter = new VerifyReporter({ quiet: true });
    await runPerfBudgetsSuite({ root: tmpRoot, baseUrl: srv.baseUrl, reporter });
    const arenaCheck = reporter.checks.find(c => c.name === 'SLA GET /api/arena');
    assert.ok(arenaCheck, 'expected SLA GET /api/arena check');
    assert.equal(arenaCheck.status, 'fail', '4/5 503 on /api/arena must fail SLA check');
    assert.equal(reporter.totals().fail, 1, 'only /api/arena should fail');
  } finally {
    await srv.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// SG-030: Corrupt gzip, truncated gzip, and empty bodies must fail
// ============================================================================
test('SG-030: httpRaw rejects corrupt, truncated, and empty gzip payloads', async () => {
  const validPayload = JSON.stringify({ hello: 'world', pad: 'x'.repeat(256) });
  const validGz = zlib.gzipSync(Buffer.from(validPayload, 'utf8'));

  const srv = await startHttpServer((req, res) => {
    if (req.url === '/corrupt') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(Buffer.from('broken'));
    } else if (req.url === '/truncated') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(validGz.subarray(0, 12));
    } else if (req.url === '/empty-gz') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(Buffer.alloc(0));
    } else {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(validGz);
    }
  });

  try {
    await assert.rejects(
      () => httpRaw(`${srv.baseUrl}/corrupt`),
      (err) => err.code === 'EGZIP_DECODE' && /gzip decode failed/i.test(err.message),
    );
    await assert.rejects(
      () => httpRaw(`${srv.baseUrl}/truncated`),
      (err) => err.code === 'EGZIP_DECODE' && /gzip decode failed/i.test(err.message),
    );
    await assert.rejects(
      () => httpRaw(`${srv.baseUrl}/empty-gz`),
      (err) => err.code === 'EGZIP_DECODE' && /gzip decode failed/i.test(err.message),
    );

    const okRes = await httpRaw(`${srv.baseUrl}/valid`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.enc, 'gzip');
    assert.equal(okRes.json?.hello, 'world');
  } finally {
    await srv.close();
  }
});

test('SG-030: 03_perf_budgets fails all 17 checks on corrupt gzip, truncated gzip, and empty bodies; passes only on valid gzip', async () => {
  let mode = 'corrupt';
  const srv = await startHttpServer((req, res) => {
    const { contentType, body } = makeValidRoutePayload(req.url);
    const gz = zlib.gzipSync(Buffer.from(body, 'utf8'));
    if (mode === 'corrupt') {
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Encoding': 'gzip' });
      res.end(Buffer.from('broken'));
    } else if (mode === 'truncated') {
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Encoding': 'gzip' });
      res.end(gz.subarray(0, Math.min(12, gz.length - 1)));
    } else if (mode === 'empty') {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(Buffer.alloc(0));
    } else {
      res.writeHead(200, { 'Content-Type': contentType, 'Content-Encoding': 'gzip' });
      res.end(gz);
    }
  });

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-sg030-'));
  try {
    for (const badMode of ['corrupt', 'truncated', 'empty']) {
      mode = badMode;
      const reporter = new VerifyReporter({ quiet: true });
      await runPerfBudgetsSuite({ root: tmpRoot, baseUrl: srv.baseUrl, reporter });
      const totals = reporter.totals();
      assert.equal(totals.total, 17, `${badMode}: expected 17 SLA checks`);
      assert.equal(totals.pass, 0, `${badMode}: expected 0 passes, got ${totals.pass}`);
      assert.equal(totals.fail, 17, `${badMode}: expected all 17 checks to fail`);
    }

    mode = 'valid';
    const okReporter = new VerifyReporter({ quiet: true });
    await runPerfBudgetsSuite({ root: tmpRoot, baseUrl: srv.baseUrl, reporter: okReporter });
    const okTotals = okReporter.totals();
    assert.equal(okTotals.total, 17);
    assert.equal(okTotals.pass, 17, `valid gzip fixture should pass all 17 checks, failures: ${JSON.stringify(okReporter.checks.filter(c => c.status === 'fail'))}`);
    assert.equal(okTotals.fail, 0);
  } finally {
    await srv.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// SG-031: sango-eval.mjs fails on HTTP 500 / malformed tokens & exits non-zero in --json mode
// ============================================================================
test('SG-031: runLiveGoldenChecks rejects HTTP 500 and HTTP 200 empty-object/empty-array tokens', async () => {
  let statusCode = 500;
  let tokenPayload = { tokens: [{}] };
  let dictPayload = { entries: [{}] };

  const srv = await startHttpServer((req, res) => {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    if (req.url.startsWith('/api/tokenize')) {
      res.end(JSON.stringify(tokenPayload));
    } else {
      res.end(JSON.stringify(dictPayload));
    }
  });

  try {
    // 1. Exact SG-031 repro: HTTP 500 with {"tokens":[{}]}
    const res500 = await runLiveGoldenChecks(srv.baseUrl);
    assert.equal(res500.total, 17);
    assert.equal(res500.passed, 0, 'HTTP 500 must produce 0/17 passed');
    assert.equal(res500.failed, 17);

    // 2. HTTP 200 with malformed empty token object {"tokens":[{}]} (tests undefined === undefined bug)
    statusCode = 200;
    tokenPayload = { tokens: [{}] };
    dictPayload = { entries: [{}] };
    const resEmptyObj = await runLiveGoldenChecks(srv.baseUrl);
    assert.equal(resEmptyObj.total, 17);
    assert.equal(resEmptyObj.passed, 0, 'empty token/dict objects must produce 0/17 passed');
    assert.equal(resEmptyObj.failed, 17);

    // 3. HTTP 200 with empty arrays {"tokens":[]} and {"entries":[]}
    tokenPayload = { tokens: [] };
    dictPayload = { entries: [] };
    const resEmptyArr = await runLiveGoldenChecks(srv.baseUrl);
    assert.equal(resEmptyArr.total, 17);
    assert.equal(resEmptyArr.passed, 0, 'empty arrays must produce 0/17 passed');
    assert.equal(resEmptyArr.failed, 17);

    // 4. Positive sanity: valid HTTP 200 responses matching golden expectations pass cleanly
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-sg031-'));
    try {
      const tmpGolden = path.join(tmpDir, 'golden.jsonl');
      fs.writeFileSync(
        tmpGolden,
        [
          JSON.stringify({ id: 'tok_ok', kind: 'tokenize', sentence: 'ちげぇ', expect_lemma: '違う', forbid_lemma: 'ちげ', note: 'valid tok' }),
          JSON.stringify({ id: 'dict_ok', kind: 'dict', query: '取り込む', expect_word: '取り込む', expect_components: true, note: 'valid dict' }),
        ].join('\n') + '\n',
        'utf8',
      );
      tokenPayload = { tokens: [{ surface: 'ちげぇ', lemma: '違う' }] };
      dictPayload = { entries: [{ word: '取り込む', reading: 'とりこむ' }], components: [{ lemma: '取る' }, { lemma: '込む' }] };
      const resValid = await runLiveGoldenChecks(srv.baseUrl, { goldenPath: tmpGolden });
      assert.equal(resValid.total, 2);
      assert.equal(resValid.passed, 2);
      assert.equal(resValid.failed, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    await srv.close();
  }
});

test('SG-031: sango-eval.mjs CLI exits non-zero in BOTH text and --json modes on HTTP 500 invalid responses', async () => {
  const srv = await startHttpServer((req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    if (req.url.startsWith('/api/tokenize')) {
      res.end(JSON.stringify({ tokens: [{}] }));
    } else {
      res.end(JSON.stringify({ entries: [] }));
    }
  });

  const evalScript = path.join(REPO_ROOT, 'scripts', 'sango-eval.mjs');

  async function runCli(args) {
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, [evalScript, ...args], {
        cwd: REPO_ROOT,
        maxBuffer: 4 * 1024 * 1024,
      });
      return { code: 0, stdout, stderr };
    } catch (e) {
      return { code: e.code ?? 1, stdout: e.stdout || '', stderr: e.stderr || '' };
    }
  }

  try {
    const [textRun, jsonRun] = await Promise.all([
      runCli(['--golden', '--live', srv.baseUrl]),
      runCli(['--json', '--golden', '--live', srv.baseUrl]),
    ]);

    assert.notEqual(textRun.code, 0, 'text mode must exit non-zero on golden failures');
    assert.match(textRun.stdout, /\[GOLDEN\] 0\/17 passed \(17 failed\)/);

    assert.notEqual(jsonRun.code, 0, '--json mode must exit non-zero on golden failures');
    const parsed = JSON.parse(jsonRun.stdout);
    assert.equal(parsed.golden.total, 17);
    assert.equal(parsed.golden.passed, 0);
    assert.equal(parsed.golden.failed, 17);
  } finally {
    await srv.close();
  }
});

// ============================================================================
// SG-032: audit_grammar_precision.mjs must reject omitted/duplicate/malformed verdicts
// ============================================================================
test('SG-032: parseBatchVerdicts rejects missing, duplicate, and malformed judgments', () => {
  const expected = ['c0', 'c1', 'c2'];

  // Empty array -> all missing, zero valid
  const empty = parseBatchVerdicts([], expected);
  assert.equal(empty.validVerdicts.size, 0);
  assert.deepEqual(empty.missingIds, ['c0', 'c1', 'c2']);
  assert.equal(empty.complete, false);

  // Duplicate ID -> neither copy accepted as valid
  const dup = parseBatchVerdicts(
    [
      { id: 'c0', ok: true },
      { id: 'c0', ok: true },
      { id: 'c1', ok: true },
      { id: 'c2', ok: false, bad_phrase: '気になる' },
    ],
    expected,
  );
  assert.equal(dup.complete, false);
  assert.deepEqual(dup.duplicateIds, ['c0']);
  assert.equal(dup.validVerdicts.has('c0'), false, 'duplicate ID must not be counted as valid');
  assert.equal(dup.validVerdicts.size, 2);

  // Malformed ok values (string, null, missing, non-object)
  const malformed = parseBatchVerdicts(
    [
      { id: 'c0', ok: 'true' },
      { id: 'c1', ok: null },
      { id: 'c2' },
      'not-an-object',
    ],
    expected,
  );
  assert.equal(malformed.complete, false);
  assert.equal(malformed.validVerdicts.size, 0);
  assert.deepEqual(malformed.malformedIds, ['c0', 'c1', 'c2']);
  assert.equal(malformed.malformedEntries, 1);

  // Non-array response
  const nonArr = parseBatchVerdicts(null, expected);
  assert.equal(nonArr.complete, false);
  assert.equal(nonArr.validVerdicts.size, 0);
  assert.equal(nonArr.unresolvedIds.length, 3);
});

test('SG-032: runPrecisionAudit produces 0 passes and refuses to publish on empty/incomplete responses', async () => {
  const sampleCorpus = {
    entries: [
      {
        id: 'g-1',
        pattern: '〜気はない',
        meaning_short: 'no intention of',
        matchers: { patterns: ['気はない'] },
        sample_cues: [
          { jp: 'そんな気はないよ', hl_text: '気はない', en: 'I have no intention of that' },
          { jp: 'とても気になる', hl_text: '気にな', en: 'I am very curious' },
        ],
      },
      {
        id: 'g-2',
        pattern: '〜はずだ',
        meaning_short: 'should be',
        matchers: { patterns: ['はずだ'] },
        sample_cues: [
          { jp: '来るはずだ', hl_text: 'はずだ', en: 'should come' },
        ],
      },
    ],
  };

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-sg032-'));
  try {
    // 1. Empty model response [] -> 0 passes, 3 unresolved, incomplete, refuses to write output file
    const outEmpty = path.join(tmpDir, 'empty_guards.json');
    let emptyCalls = 0;
    const emptyRes = await runPrecisionAudit({
      corpus: sampleCorpus,
      outGuardsPath: outEmpty,
      batchSize: 10,
      concurrency: 1,
      maxOmissionRetries: 2,
      quiet: true,
      invokeModel: async () => {
        emptyCalls++;
        return [];
      },
    });
    assert.equal(emptyRes.totalChecks, 3);
    assert.equal(emptyRes.ok, 0, 'empty model response must yield 0 OK');
    assert.equal(emptyRes.flagged, 0);
    assert.equal(emptyRes.unresolved, 3);
    assert.equal(emptyRes.complete, false);
    assert.equal(emptyRes.published, false);
    assert.equal(emptyCalls, 3, 'initial attempt + 2 omission retries');
    assert.equal(fs.existsSync(outEmpty), false, 'incomplete audit must NOT write guards file');

    // 2. Duplicate + malformed judgments -> unresolved, refuses to publish
    const outBad = path.join(tmpDir, 'bad_guards.json');
    const badRes = await runPrecisionAudit({
      corpus: sampleCorpus,
      outGuardsPath: outBad,
      batchSize: 10,
      concurrency: 1,
      maxOmissionRetries: 1,
      quiet: true,
      invokeModel: async () => [
        { id: 'c0', ok: true },
        { id: 'c0', ok: false }, // duplicate!
        { id: 'c1', ok: 'false' }, // malformed non-boolean!
        // c2 missing!
      ],
    });
    assert.equal(badRes.ok, 0);
    assert.equal(badRes.flagged, 0);
    assert.equal(badRes.unresolved, 3);
    assert.equal(badRes.complete, false);
    assert.equal(badRes.published, false);
    assert.equal(fs.existsSync(outBad), false);

    // 3. Omission recovered on retry -> completes cleanly and publishes guards file
    const outRecovered = path.join(tmpDir, 'recovered_guards.json');
    let round = 0;
    const recRes = await runPrecisionAudit({
      corpus: sampleCorpus,
      outGuardsPath: outRecovered,
      batchSize: 10,
      concurrency: 1,
      maxOmissionRetries: 2,
      quiet: true,
      invokeModel: async (items) => {
        round++;
        if (round === 1) {
          assert.equal(items.length, 3);
          // Omit c2 on first call; return c0=true, c1=false
          return [
            { id: 'c0', ok: true, bad_phrase: '', bad_pattern: '' },
            { id: 'c1', ok: false, bad_phrase: '気になる', bad_pattern: '' },
          ];
        }
        // Retry should only ask for the single omitted item
        assert.equal(items.length, 1);
        return [{ id: 'c0', ok: true, bad_phrase: '', bad_pattern: '' }];
      },
    });
    assert.equal(recRes.complete, true);
    assert.equal(recRes.published, true);
    assert.equal(recRes.ok, 2);
    assert.equal(recRes.flagged, 1);
    assert.equal(recRes.unresolved, 0);
    assert.equal(fs.existsSync(outRecovered), true);
    const written = JSON.parse(fs.readFileSync(outRecovered, 'utf8'));
    assert.equal(written.complete, true);
    assert.equal(written.ok, 2);
    assert.equal(written.flagged, 1);
    assert.equal(written.unresolved, 0);
    assert.deepEqual(written.entries, [
      { id: 'g-1', pattern: '〜気はない', add_negative_guards: ['気になる'] },
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SG-032: auditBatchWithRetries tracks batch exceptions as unresolved without faking passes', async () => {
  const items = [
    { grammar_id: 'g-1', pattern: 'p', meaning_short: 'm', hl_text: 'h', jp: 'テスト1' },
    { grammar_id: 'g-2', pattern: 'p', meaning_short: 'm', hl_text: 'h', jp: 'テスト2' },
  ];
  const res = await auditBatchWithRetries(
    items,
    async () => {
      throw new Error('HTTP 503');
    },
    { maxOmissionRetries: 1 },
  );
  assert.equal(res.complete, false);
  assert.equal(res.verdictsByIndex.size, 0);
  assert.equal(res.unresolved.length, 2);
  assert.equal(res.batchErrors.length, 2);
});
