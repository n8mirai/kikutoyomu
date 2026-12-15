/**
 * Tier 3: Performance, Concurrency & Wire-Payload SLA Budgets
 * Guards Sango's 100x optimization against silent latency or gzip regressions,
 * and tracks rolling trends in data/verify/perf_history.json (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { benchEndpoint, httpRaw } from '../lib/http.mjs';

function jsonShape(check, label) {
  return (r) => {
    if (r.jsonError) return `invalid JSON (${r.jsonError})`;
    if (!r.json || typeof r.json !== 'object' || Array.isArray(r.json)) {
      return `expected JSON object (${label})`;
    }
    return check(r.json) ? '' : `invalid ${label} payload shape`;
  };
}

export async function runPerfBudgetsSuite(ctx) {
  const { root, baseUrl, reporter } = ctx;
  reporter.beginTier('perf', 'Performance, Concurrency & Gzip Wire-Size Budgets');

  // Discover dynamic IDs for subtitles/corpus/dms/compare (tolerate discovery failure so all SLA checks run & fail honestly)
  let st = {};
  try {
    st = (await httpRaw(`${baseUrl}/api/state`)).json || {};
  } catch {}
  const show = (st.library || []).find(x => (x.episodes || []).length > 0);
  const showId = show?.id || 'steins-gate';
  const epId = show?.episodes?.[0]?.id || 'ep-01';
  let dmVer = 1;
  try {
    dmVer = (await httpRaw(`${baseUrl}/api/dms`)).json?.ver ?? 1;
  } catch {}
  const peerId = (st.accounts || []).find(a => a.id !== 'default')?.id || 'u-schoenin-17163';

  // Hard SLA budgets (generous enough for background load, tight enough to catch any regression!)
  const specs = [
    {
      name: 'HTML /',
      path: '/',
      maxMedMs: 15,
      requireGzip: true,
      maxWireKB: 900,
      validate: r => (r.rawBytes > 0 && /<!doctype\s+html|<html/i.test(r.text) ? '' : 'expected HTML document'),
    },
    {
      name: 'Vendor Three.js',
      path: '/vendor/three.module.min.js',
      maxMedMs: 12,
      requireGzip: true,
      maxWireKB: 250,
      validate: r => (r.rawBytes > 0 && r.text.trim().length > 0 ? '' : 'expected non-empty JS asset'),
    },
    {
      name: 'GET /api/state',
      path: '/api/state',
      maxMedMs: 25,
      requireGzip: true,
      maxWireKB: 260,
      validate: jsonShape(j => Array.isArray(j.library) && Array.isArray(j.accounts), '/api/state'),
    },
    {
      name: 'GET /api/anime/comprehension',
      path: '/api/anime/comprehension',
      maxMedMs: 12,
      requireGzip: false,
      maxWireKB: 40,
      validate: jsonShape(() => true, '/api/anime/comprehension'),
    },
    {
      name: `GET /api/subtitles/${showId}/${epId}`,
      path: `/api/subtitles/${encodeURIComponent(showId)}/${encodeURIComponent(epId)}`,
      maxMedMs: 20,
      requireGzip: true,
      maxWireKB: 180,
      validate: jsonShape(j => Array.isArray(j.cues), '/api/subtitles'),
    },
    {
      name: `GET /api/corpus/${showId}`,
      path: `/api/corpus/${encodeURIComponent(showId)}`,
      maxMedMs: 20,
      requireGzip: true,
      maxWireKB: 140,
      validate: jsonShape(j => Array.isArray(j.words), '/api/corpus'),
    },
    {
      name: 'GET /api/compare',
      path: `/api/compare?with=${encodeURIComponent(peerId)}`,
      maxMedMs: 20,
      requireGzip: true,
      maxWireKB: 250,
      validate: jsonShape(j => j.overlap && typeof j.overlap === 'object', '/api/compare'),
    },
    {
      name: 'GET /api/arena',
      path: '/api/arena',
      maxMedMs: 20,
      requireGzip: true,
      maxWireKB: 40,
      validate: jsonShape(j => j.week && typeof j.week === 'object', '/api/arena'),
    },
    {
      name: 'GET /api/dict (hover)',
      path: `/api/dict?q=${encodeURIComponent('食べる')}`,
      maxMedMs: 20,
      requireGzip: true,
      maxWireKB: 60,
      validate: jsonShape(j => Array.isArray(j.entries), '/api/dict'),
    },
    {
      name: 'GET /api/dict/search (JP)',
      path: `/api/dict/search?q=${encodeURIComponent('食')}`,
      maxMedMs: 15,
      requireGzip: true,
      maxWireKB: 40,
      validate: jsonShape(j => Array.isArray(j.results) || Array.isArray(j.entries), '/api/dict/search'),
    },
    {
      name: 'GET /api/dict/search (EN)',
      path: '/api/dict/search?q=mountain',
      maxMedMs: 30,
      requireGzip: true,
      maxWireKB: 40,
      validate: jsonShape(j => Array.isArray(j.results) || Array.isArray(j.entries), '/api/dict/search'),
    },
    {
      name: 'GET /api/dict/detail',
      path: `/api/dict/detail?word=${encodeURIComponent('経験')}`,
      maxMedMs: 15,
      requireGzip: true,
      maxWireKB: 40,
      validate: jsonShape(() => true, '/api/dict/detail'),
    },
    {
      name: 'GET /api/dict/examples (miss)',
      path: `/api/dict/examples?word=${encodeURIComponent('詮索')}`,
      maxMedMs: 15,
      requireGzip: false,
      maxWireKB: 20,
      validate: jsonShape(j => Array.isArray(j.examples), '/api/dict/examples'),
    },
    {
      name: `GET /api/dms?if_ver=${dmVer}`,
      path: `/api/dms?if_ver=${dmVer}`,
      maxMedMs: 10,
      requireGzip: false,
      maxWireKB: 8,
      validate: jsonShape(
        j => 'unchanged' in j || 'ver' in j || Array.isArray(j.messages) || Array.isArray(j.threads),
        '/api/dms',
      ),
    },
    {
      name: 'GET /api/pipeline/jobs',
      path: '/api/pipeline/jobs',
      maxMedMs: 25,
      requireGzip: true,
      maxWireKB: 500,
      validate: jsonShape(j => Array.isArray(j.jobs), '/api/pipeline/jobs'),
    },
    {
      name: 'GET /api/yt/home (warm)',
      path: '/api/yt/home',
      maxMedMs: 120,
      requireGzip: true,
      maxWireKB: 120,
      runs: 3,
      validate: jsonShape(j => Array.isArray(j.shelves) || Array.isArray(j.hero_picks), '/api/yt/home'),
    },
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
      if (m.ok !== false && typeof m.medMs === 'number' && Number.isFinite(m.medMs)) {
        if (prevBest[m.name] === undefined || m.medMs < prevBest[m.name]) {
          prevBest[m.name] = m.medMs;
        }
      }
    }
  }

  const runMetrics = [];
  for (const sp of specs) {
    const r = await benchEndpoint(baseUrl, sp.path, {
      warmup: 1,
      runs: sp.runs || 5,
      expectedStatus: 200,
      requireGzip: sp.requireGzip,
      maxWireBytes: Math.round(sp.maxWireKB * 1024),
      validate: sp.validate,
    });
    const wireKB = +(r.wireBytes / 1024).toFixed(1);
    const rawKB = +(r.rawBytes / 1024).toFixed(1);
    const gzipOk = !sp.requireGzip || r.enc === 'gzip' || (r.rawBytes > 0 && r.rawBytes <= 1024);
    const msOk = typeof r.medMs === 'number' && Number.isFinite(r.medMs) && r.medMs <= sp.maxMedMs;
    const sizeOk = wireKB <= sp.maxWireKB;
    const ok = r.ok && r.status === 200 && gzipOk && msOk && sizeOk;

    const metric = {
      name: sp.name,
      medMs: r.medMs,
      p95Ms: r.p95Ms,
      budgetMs: sp.maxMedMs,
      wireKB,
      rawKB,
      enc: r.enc,
      passedCount: r.passedCount,
      failedCount: r.failedCount,
      ok,
    };
    runMetrics.push(metric);
    reporter.recordPerf(metric);

    const medDisp = typeof r.medMs === 'number' ? `${r.medMs}ms` : 'N/A';
    const errDetail = r.errors?.length ? ` | FAIL: ${r.errors.slice(0, 2).join('; ')}` : '';
    reporter.check(
      `SLA ${sp.name}`,
      ok,
      `med=${medDisp} (<= ${sp.maxMedMs}ms), wire=${wireKB} KB ${r.enc} (raw ${rawKB} KB)${errDetail}`,
    );

    const best = prevBest[sp.name];
    if (ok && best !== undefined && best >= 1.0 && r.medMs > best * 3.0) {
      reporter.warn(`Perf drift on ${sp.name}`, `${r.medMs}ms vs historical best ${best}ms (>3x slower)`);
    }
  }

  // Concurrent 6x Dictionary Burst (verifies RwLock parallel read throughput!)
  const words = ['食べる', '見る', '経験', '世界', '時間', '友達'];
  const tb0 = performance.now();
  const burstSettled = await Promise.allSettled(
    words.map(w => httpRaw(`${baseUrl}/api/dict?q=${encodeURIComponent(w)}`)),
  );
  const burstMs = +(performance.now() - tb0).toFixed(2);
  const burstErrors = [];
  for (let i = 0; i < burstSettled.length; i++) {
    const item = burstSettled[i];
    if (item.status === 'rejected') {
      burstErrors.push(`${words[i]}: ${item.reason?.message || item.reason}`);
      continue;
    }
    const r = item.value;
    if (r.status !== 200) {
      burstErrors.push(`${words[i]}: HTTP ${r.status}`);
    } else if (r.rawBytes <= 0 || !r.json || !Array.isArray(r.json.entries)) {
      burstErrors.push(`${words[i]}: invalid /api/dict payload`);
    }
  }
  const allOk = burstErrors.length === 0;
  const burstMetric = {
    name: '6x Concurrent Dict Burst',
    medMs: allOk ? burstMs : null,
    p95Ms: allOk ? burstMs : null,
    budgetMs: 60,
    wireKB: 0,
    rawKB: 0,
    enc: 'gzip',
    ok: allOk && burstMs <= 60,
  };
  runMetrics.push(burstMetric);
  reporter.recordPerf(burstMetric);
  reporter.check(
    'SLA 6x Concurrent Dict Burst (RwLock parallelism)',
    allOk && burstMs <= 60,
    allOk ? `${burstMs}ms (<= 60ms)` : `${burstMs}ms | FAIL: ${burstErrors.slice(0, 2).join('; ')}`,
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
