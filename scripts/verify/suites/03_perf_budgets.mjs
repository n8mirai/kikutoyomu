/**
 * Tier 3: Performance, Concurrency & Wire-Payload SLA Budgets
 * Guards Sango's 100x optimization against silent latency or gzip regressions,
 * and tracks rolling trends in data/verify/perf_history.json (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { benchEndpoint, httpRaw } from '../lib/http.mjs';

export async function runPerfBudgetsSuite(ctx) {
  const { root, baseUrl, reporter } = ctx;
  reporter.beginTier('perf', 'Performance, Concurrency & Gzip Wire-Size Budgets');

  // Discover dynamic IDs for subtitles/corpus/dms/compare
  const st = (await httpRaw(`${baseUrl}/api/state`)).json || {};
  const show = (st.library || []).find(x => (x.episodes || []).length > 0);
  const showId = show?.id || 'steins-gate';
  const epId = show?.episodes?.[0]?.id || 'ep-01';
  const dmVer = (await httpRaw(`${baseUrl}/api/dms`)).json?.ver ?? 1;
  const peerId = (st.accounts || []).find(a => a.id !== 'default')?.id || 'u-schoenin-17163';

  // Hard SLA budgets (generous enough for background load, tight enough to catch any regression!)
  const specs = [
    { name: 'HTML /', path: '/', maxMedMs: 15, requireGzip: true, maxWireKB: 900 },
    { name: 'Vendor Three.js', path: '/vendor/three.module.min.js', maxMedMs: 12, requireGzip: true, maxWireKB: 250 },
    { name: 'GET /api/state', path: '/api/state', maxMedMs: 25, requireGzip: true, maxWireKB: 260 },
    { name: 'GET /api/anime/comprehension', path: '/api/anime/comprehension', maxMedMs: 12, requireGzip: false, maxWireKB: 40 },
    { name: `GET /api/subtitles/${showId}/${epId}`, path: `/api/subtitles/${encodeURIComponent(showId)}/${encodeURIComponent(epId)}`, maxMedMs: 20, requireGzip: true, maxWireKB: 180 },
    { name: `GET /api/corpus/${showId}`, path: `/api/corpus/${encodeURIComponent(showId)}`, maxMedMs: 20, requireGzip: true, maxWireKB: 140 },
    { name: 'GET /api/compare', path: `/api/compare?with=${encodeURIComponent(peerId)}`, maxMedMs: 20, requireGzip: true, maxWireKB: 250 },
    { name: 'GET /api/arena', path: '/api/arena', maxMedMs: 20, requireGzip: true, maxWireKB: 40 },
    { name: 'GET /api/dict (hover)', path: `/api/dict?q=${encodeURIComponent('食べる')}`, maxMedMs: 20, requireGzip: true, maxWireKB: 60 },
    { name: 'GET /api/dict/search (JP)', path: `/api/dict/search?q=${encodeURIComponent('食')}`, maxMedMs: 15, requireGzip: true, maxWireKB: 40 },
    { name: 'GET /api/dict/search (EN)', path: '/api/dict/search?q=mountain', maxMedMs: 30, requireGzip: true, maxWireKB: 40 },
    { name: 'GET /api/dict/detail', path: `/api/dict/detail?word=${encodeURIComponent('経験')}`, maxMedMs: 15, requireGzip: true, maxWireKB: 40 },
    { name: 'GET /api/dict/examples (miss)', path: `/api/dict/examples?word=${encodeURIComponent('詮索')}`, maxMedMs: 15, requireGzip: false, maxWireKB: 20 },
    { name: `GET /api/dms?if_ver=${dmVer}`, path: `/api/dms?if_ver=${dmVer}`, maxMedMs: 10, requireGzip: false, maxWireKB: 8 },
    { name: 'GET /api/pipeline/jobs', path: '/api/pipeline/jobs', maxMedMs: 25, requireGzip: true, maxWireKB: 500 },
    { name: 'GET /api/yt/home (warm)', path: '/api/yt/home', maxMedMs: 120, requireGzip: true, maxWireKB: 120, runs: 3 },
  ];

  // Load previous baseline history (if present) for regression drift alerts
  const histFile = path.join(root, 'data', 'verify', 'perf_history.json');
  let history = [];
  if (fs.existsSync(histFile)) {
    try { history = JSON.parse(fs.readFileSync(histFile, 'utf8')); } catch {}
  }
  const prevBest = {};
  for (const h of history) {
    for (const m of (h.metrics || [])) {
      if (prevBest[m.name] === undefined || m.medMs < prevBest[m.name]) {
        prevBest[m.name] = m.medMs;
      }
    }
  }

  const runMetrics = [];
  for (const sp of specs) {
    const r = await benchEndpoint(baseUrl, sp.path, { warmup: 1, runs: sp.runs || 5 });
    const wireKB = +(r.wireBytes / 1024).toFixed(1);
    const rawKB = +(r.rawBytes / 1024).toFixed(1);
    const gzipOk = !sp.requireGzip || r.enc === 'gzip' || r.rawBytes <= 1024;
    const msOk = r.medMs <= sp.maxMedMs;
    const sizeOk = wireKB <= sp.maxWireKB;
    const ok = r.status === 200 && gzipOk && msOk && sizeOk;

    const metric = {
      name: sp.name,
      medMs: r.medMs,
      p95Ms: r.p95Ms,
      budgetMs: sp.maxMedMs,
      wireKB,
      rawKB,
      enc: r.enc,
      ok,
    };
    runMetrics.push(metric);
    reporter.recordPerf(metric);

    reporter.check(
      `SLA ${sp.name}`,
      ok,
      `med=${r.medMs}ms (<= ${sp.maxMedMs}ms), wire=${wireKB} KB ${r.enc} (raw ${rawKB} KB)`,
    );

    const best = prevBest[sp.name];
    if (ok && best !== undefined && best >= 1.0 && r.medMs > best * 3.0) {
      reporter.warn(`Perf drift on ${sp.name}`, `${r.medMs}ms vs historical best ${best}ms (>3x slower)`);
    }
  }

  // Concurrent 6x Dictionary Burst (verifies RwLock parallel read throughput!)
  const words = ['食べる', '見る', '経験', '世界', '時間', '友達'];
  const tb0 = performance.now();
  const burstRes = await Promise.all(
    words.map(w => httpRaw(`${baseUrl}/api/dict?q=${encodeURIComponent(w)}`)),
  );
  const burstMs = +(performance.now() - tb0).toFixed(2);
  const all200 = burstRes.every(r => r.status === 200);
  const burstMetric = { name: '6x Concurrent Dict Burst', medMs: burstMs, p95Ms: burstMs, budgetMs: 60, wireKB: 0, rawKB: 0, enc: 'gzip', ok: all200 && burstMs <= 60 };
  runMetrics.push(burstMetric);
  reporter.recordPerf(burstMetric);
  reporter.check(
    'SLA 6x Concurrent Dict Burst (RwLock parallelism)',
    all200 && burstMs <= 60,
    `${burstMs}ms (<= 60ms)`,
  );

  // Persist rolling performance history (last 50 runs)
  try {
    fs.mkdirSync(path.dirname(histFile), { recursive: true });
    history.push({ ts: new Date().toISOString(), metrics: runMetrics });
    if (history.length > 50) history = history.slice(-50);
    fs.writeFileSync(histFile, JSON.stringify(history, null, 2));
  } catch {}

  reporter.endTier();
}
