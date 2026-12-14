#!/usr/bin/env node
/**
 * Sango 2-Level Building-Stack Architecture Blueprint & Structural Rot Tracker (`scripts/sango-chart.mjs`)
 * Zero external dependencies.
 *   Level 1: Software Factory outer envelope wrapping:
 *            01 Entry & Bridges -> 02 Brain Engines -> 03 Utilities + Per-Utility Features -> 04 Databases
 *            Uses single-build SVG + delegated events (ZERO innerHTML rebuild on hover so clicks NEVER drop!).
 *   Level 2: Click Software Factory, any Engine, any Utility, any Feature chip, or any Database cylinder
 *            to zoom inside its UI -> Rust -> Storage breakdown & Structural Rot scores.
 *
 * Usage:
 *   node scripts/sango-chart.mjs [--out /path/to/sango_architecture_atlas.html]
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function walkCode(dir, depth = 0, out = []) {
  const abs = path.join(ROOT, dir);
  if (depth > 4 || !fs.existsSync(abs)) return out;
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'target') continue;
    const rel = path.join(dir, ent.name);
    if (ent.isDirectory()) walkCode(rel, depth + 1, out);
    else if (/\.(rs|js|mjs|css|html|py)$/.test(ent.name)) out.push(rel.replace(/\\/g, '/'));
  }
  return out;
}

function dirSizeBytes(relPath, depth = 0) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs) || depth > 3) return 0;
  const st = fs.statSync(abs);
  if (st.isFile()) return st.size;
  if (!st.isDirectory()) return 0;
  let total = 0;
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    total += dirSizeBytes(path.join(relPath, ent.name), depth + 1);
  }
  return total;
}

function fmtBytes(b) {
  if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB';
  if (b >= 1e6) return (b / 1e6).toFixed(0) + ' MB';
  if (b >= 1e3) return (b / 1e3).toFixed(0) + ' KB';
  return b + ' B';
}

const allDiskFiles = [...walkCode('src'), ...walkCode('tools'), ...walkCode('scripts')].sort();
const legacyIdsPath = path.join(ROOT, 'scripts', 'verify', 'legacy_ids.json');
const legacyIds = new Set(fs.existsSync(legacyIdsPath) ? JSON.parse(fs.readFileSync(legacyIdsPath, 'utf8')) : []);
const nowSec = Math.floor(Date.now() / 1000);

// Single-pass git timestamp index (~30ms instead of 95 sequential git spawns)
const gitMtimeByFile = new Map();
try {
  const logOut = execSync('git log --name-only --format="TS:%ct" -n 400', {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  let curTs = 0;
  for (const rawLine of logOut.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('TS:')) {
      curTs = Number(line.slice(3)) || 0;
    } else if (curTs && !gitMtimeByFile.has(line)) {
      gitMtimeByFile.set(line, curTs);
    }
  }
} catch {}

function scanFile(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  const txt = fs.readFileSync(abs, 'utf8');
  const loc = txt.split('\n').length;
  let ageDays = 0;
  const tsNum = gitMtimeByFile.get(rel);
  if (tsNum) {
    ageDays = Number(Math.max(0, (nowSec - tsNum) / 86400).toFixed(1));
  } else {
    try {
      const mSec = fs.statSync(abs).mtimeMs / 1000;
      ageDays = Number(Math.max(0, (nowSec - mSec) / 86400).toFixed(1));
    } catch {}
  }
  const unwraps = rel.endsWith('.rs') ? (txt.match(/\.unwrap\(\)/g) || []).length : 0;
  const dead = rel.endsWith('.rs') ? (txt.match(/allow\(dead_code\)/g) || []).length : 0;
  const tests = rel.endsWith('.rs') ? (txt.match(/#\[test\]/g) || []).length : 0;
  let orphans = 0;
  if (rel.startsWith('src/ui/js/')) {
    for (const m of txt.matchAll(/['"]#([a-zA-Z][a-zA-Z0-9_-]+)['"]/g)) {
      if (legacyIds.has(m[1])) orphans++;
    }
  }

  let rot = 0;
  const reasons = [];
  if (loc >= 6500) { rot += 42; reasons.push(`${(loc / 1000).toFixed(1)}kL mega-monolith`); }
  else if (loc >= 4500) { rot += 26; reasons.push(`${(loc / 1000).toFixed(1)}kL monolith`); }
  if (unwraps >= 80) { rot += 24; reasons.push(`${unwraps} .unwrap()`); }
  else if (unwraps >= 40) { rot += 12; reasons.push(`${unwraps} .unwrap()`); }
  if (dead >= 3) { rot += 18; reasons.push(`${dead} allow(dead_code)`); }
  else if (dead > 0) { rot += 6; reasons.push(`${dead} dead_code`); }
  if (orphans > 0) { rot += Math.min(35, orphans * 5); reasons.push(`${orphans} dead #id`); }
  if (rel.endsWith('.rs') && loc >= 1500 && tests === 0) { rot += 18; reasons.push('0 Rust unit tests'); }
  if (tests >= 4) rot = Math.max(0, rot - 12);
  rot = Math.min(100, rot);

  return { rel, loc, ageDays, unwraps, dead, tests, orphans, rot, reasons };
}

const fileMetrics = new Map();
const fileContents = new Map();
for (const f of allDiskFiles) {
  const m = scanFile(f);
  if (m) fileMetrics.set(f, m);
  const abs = path.join(ROOT, f);
  if (fs.existsSync(abs)) fileContents.set(f, fs.readFileSync(abs, 'utf8'));
}

const semantics = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'chart_semantics.json'), 'utf8'));
const mappedFiles = new Set();
const fileToSystem = new Map();
const staleMappedFiles = [];

function inferFloor(rel) {
  if (rel.startsWith('src/ui/js/engines/')) return 'engine';
  if (rel.startsWith('src/ui/js/utilities/')) return 'utility';
  if (rel.startsWith('src/ui/js/features/')) return 'feature';
  if (rel.startsWith('src/dict/') || rel === 'src/morph.rs' || rel === 'src/deinflect.rs' || rel === 'src/yomitan_rules.rs' || rel === 'src/vocab.rs' || rel === 'src/knowledge.rs' || rel === 'src/ext_dict.rs') return 'engine';
  if (rel.startsWith('src/pipeline.rs') || rel === 'src/seeder.rs' || rel === 'src/kitsunekko.rs' || rel === 'src/subs.rs' || rel === 'src/media_db.rs' || rel === 'src/media_parser.rs' || rel === 'src/cloud_sync.rs' || rel === 'src/anki_tunnel.rs') return 'engine';
  if (rel.startsWith('src/server/')) return 'utility';
  if (rel.startsWith('src/integrations/')) return 'integration';
  if (rel.startsWith('scripts/')) return 'factory';
  return 'core';
}

function buildNode(spec) {
  const enrichFile = item => {
    mappedFiles.add(item.file);
    fileToSystem.set(item.file, spec.id);
    if (!fileMetrics.has(item.file)) staleMappedFiles.push(item.file);
    const m = fileMetrics.get(item.file) || { rel: item.file, loc: 0, ageDays: 0, unwraps: 0, dead: 0, tests: 0, orphans: 0, rot: 0, reasons: [] };
    return { ...item, ...m, floor: inferFloor(item.file) };
  };
  const uiFiles = (spec.uiFiles || []).map(enrichFile);
  const rustFiles = (spec.rustFiles || []).map(enrichFile);
  const all = [...uiFiles, ...rustFiles];
  const loc = all.reduce((a, f) => a + f.loc, 0);
  const tests = all.reduce((a, f) => a + f.tests, 0);
  const unwraps = all.reduce((a, f) => a + f.unwraps, 0);
  const dead = all.reduce((a, f) => a + f.dead, 0);
  const orphans = all.reduce((a, f) => a + f.orphans, 0);
  const monoliths = all.filter(f => f.loc >= 4500).length;
  const maxFileRot = all.reduce((a, f) => Math.max(a, f.rot), 0);
  const avgRot = all.length ? Math.round(all.reduce((a, f) => a + f.rot, 0) / all.length) : 0;
  let rotScore = Math.round(maxFileRot * 0.65 + avgRot * 0.35);
  if (spec.forceRotFloor) rotScore = Math.max(rotScore, spec.forceRotFloor);
  const health = rotScore >= 58 ? 'rot' : (rotScore >= 32 ? 'pressure' : 'healthy');
  return {
    id: spec.id,
    layer: spec.layer || 'factory',
    name: spec.name,
    tagline: spec.tagline,
    importance: spec.importance || 0.7,
    what: spec.what,
    features: spec.features || [],
    uiFiles,
    rustFiles,
    dbs: spec.dbs || [],
    loc,
    tests,
    unwraps,
    dead,
    orphans,
    monoliths,
    rotScore,
    health,
  };
}

const factory = buildNode({ ...semantics.factory, layer: 'factory' });
const systems = semantics.systems.map(buildNode);

const databases = semantics.databases.map(db => {
  let diskBytes = 0;
  for (const p of (db.scanPaths || [])) diskBytes += dirSizeBytes(p);
  const sizeLabel = db.staticSizeNote
    ? db.staticSizeNote
    : (diskBytes > 0 ? fmtBytes(diskBytes) + ' on disk' : 'Live');
  return { ...db, diskBytes, sizeLabel };
});

// Live corpus telemetry (subtitle cues & eval flags)
let corpusCues = 0, corpusEps = 0;
const mediaDir = path.join(ROOT, 'media');
if (fs.existsSync(mediaDir)) {
  for (const d of fs.readdirSync(mediaDir)) {
    const tokDir = path.join(mediaDir, d, '.tokens');
    if (!fs.existsSync(tokDir)) continue;
    for (const f of fs.readdirSync(tokDir)) {
      if (!f.endsWith('.json')) continue;
      corpusEps++;
      try {
        const j = JSON.parse(fs.readFileSync(path.join(tokDir, f), 'utf8'));
        corpusCues += j.cue_count || 0;
      } catch {}
    }
  }
}
const flagsPath = path.join(ROOT, 'data', 'eval', 'jp_flags.jsonl');
const goldenPath = path.join(ROOT, 'data', 'eval', 'jp_golden.jsonl');
const evalFlags = fs.existsSync(flagsPath) ? fs.readFileSync(flagsPath, 'utf8').split('\n').filter(Boolean).length : 0;
const evalGoldens = fs.existsSync(goldenPath) ? fs.readFileSync(goldenPath, 'utf8').split('\n').filter(Boolean).length : 0;
const totalFeatures = systems.reduce((a, s) => a + (s.features ? s.features.length : 0), 0);

const ignoreUnmapped = new Set(['src/ui/head.html', 'src/ui/tail.html']);
const unmappedFiles = allDiskFiles.filter(f => !mappedFiles.has(f) && !ignoreUnmapped.has(f));

// ─── PHASE 3: SELF-VERIFYING CODE CALL-GRAPH & FLOOR-DIRECTION SCANNER ───
// Derive real Rust module imports, JS cross-floor calls, and DB path references directly from source files.
const rustModToSys = {
  dict: 'eng_jp', morph: 'eng_jp', deinflect: 'eng_jp', yomitan_rules: 'eng_jp',
  ext_dict: 'eng_jp', vocab: 'eng_jp', knowledge: 'eng_jp', scoring: 'eng_jp',
  pipeline: 'eng_auto', seeder: 'eng_auto', kitsunekko: 'eng_auto', subs: 'eng_auto',
  media_db: 'eng_auto', media_parser: 'eng_auto', cloud_sync: 'eng_auto', pipeline_runner: 'eng_auto',
  anki_tunnel: 'eng_anki', routes_anki: 'eng_anki', routes_tql: 'eng_anki',
  library: 'util_player', skip: 'util_player', youtube: 'util_player',
  routes_yt: 'util_player', routes_media_stream: 'util_player', routes_library_session: 'util_player',
  routes_dict_vocab: 'util_dict',
  routes_cards: 'util_cards',
  routes_social: 'util_social', routes_arena: 'util_social', routes_watch_party: 'util_social', routes_accounts: 'util_social',
  auth: 'util_social', models: 'util_social', timeutil: 'util_social',
  telemetry: 'util_ops',
  integrations: 'util_legacy', agent: 'util_legacy', synopsis: 'util_legacy', oauth: 'util_legacy', toggl: 'util_legacy',
};

const dbPathSignals = {
  db_media: [/\.skip_segments/, /\.tokens/, /series_meta\.json/, /media_root/, /remote_stream_url/],
  db_dicts: [/jmdict/, /jmnedict/, /monolingual-ja/, /pitch_accents/, /sudachi/],
  db_user: [/profile\.json/, /vocab\.json/, /dms\.json/, /notifications/, /synopses\.json/, /jp_flags/, /\/cards/],
  db_yt_pipe: [/jobs\.json/, /hls_cache/, /yt_curation_pool/, /kitsunekko-index/, /ignored_warnings/],
  db_anki: [/8765/, /anki_tunnel/, /AnkiConnect/, /sango2anki/],
};

// Map JS top-level functions -> defining file & floor
const jsFnOwner = new Map();
for (const [rel, txt] of fileContents.entries()) {
  if (!rel.startsWith('src/ui/js/')) continue;
  for (const m of txt.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) {
    jsFnOwner.set(m[1], { file: rel, sys: fileToSystem.get(rel), floor: inferFloor(rel) });
  }
}

// Count real verified references between system pairs (from -> to) and detect upward floor violations
const edgeEvidence = new Map(); // "sysA->sysB" => count
const bumpEvidence = (a, b, n = 1) => {
  if (!a || !b || a === b) return;
  const k = `${a}->${b}`;
  edgeEvidence.set(k, (edgeEvidence.get(k) || 0) + n);
};

const floorViolations = [];
const engineForbiddenFns = new Set([
  'joinWatchParty', 'leaveWatchParty', 'startWatchPartyLoop',
  'startDmWordGame', 'startDmDrawGame', 'startDmPokerGame',
  'openGameArena', 'openFeedbackModal', 'openOnboardingWizard',
]);

for (const [rel, txt] of fileContents.entries()) {
  const srcSys = fileToSystem.get(rel);
  if (!srcSys) continue;
  if (rel.endsWith('.rs')) {
    for (const m of txt.matchAll(/\b(?:crate|super)::([a-z0-9_]+)/g)) {
      const targetSys = rustModToSys[m[1]];
      if (targetSys && targetSys !== srcSys) {
        bumpEvidence(srcSys, targetSys);
        bumpEvidence(targetSys, srcSys);
      }
    }
    for (const [dbId, patterns] of Object.entries(dbPathSignals)) {
      let hits = 0;
      for (const re of patterns) if (re.test(txt)) hits++;
      if (hits > 0) bumpEvidence(srcSys, dbId, hits);
    }
    // Cross-boundary HTTP /api/* bridge calls from UI JS -> Rust Engines/Utilities
    const apiPrefixToSys = [
      ['/api/anki/', 'eng_anki'],
      ['/api/pipeline/', 'eng_auto'],
      ['/api/seeder/', 'eng_auto'],
      ['/api/dict', 'eng_jp'],
      ['/api/vocab', 'eng_jp'],
      ['/api/tokenize', 'eng_jp'],
    ];
    for (const [prefix, targetSys] of apiPrefixToSys) {
      if (txt.includes(prefix) && targetSys !== srcSys) {
        bumpEvidence(srcSys, targetSys);
        bumpEvidence(targetSys, srcSys);
      }
    }
  } else if (rel.startsWith('src/ui/js/')) {
    const srcFloor = inferFloor(rel);
    for (const m of txt.matchAll(/\b([A-Za-z_$][\w$]{4,})\s*\(/g)) {
      const fn = m[1];
      const owner = jsFnOwner.get(fn);
      if (!owner || owner.file === rel) continue;
      if (owner.sys && owner.sys !== srcSys) {
        bumpEvidence(srcSys, owner.sys);
        bumpEvidence(owner.sys, srcSys);
      }
      if (srcFloor === 'engine' && owner.floor === 'feature' && engineForbiddenFns.has(fn)) {
        floorViolations.push(`${rel} (engine) calls ${fn}() in ${owner.file} (feature)`);
      }
    }
    for (const [dbId, patterns] of Object.entries(dbPathSignals)) {
      let hits = 0;
      for (const re of patterns) if (re.test(txt)) hits++;
      if (hits > 0) bumpEvidence(srcSys, dbId, hits);
    }
    // Cross-boundary HTTP /api/* bridge calls from UI JS -> Rust Engines/Utilities
    const apiPrefixToSys = [
      ['/api/anki/', 'eng_anki'],
      ['/api/pipeline/', 'eng_auto'],
      ['/api/seeder/', 'eng_auto'],
      ['/api/dict', 'eng_jp'],
      ['/api/vocab', 'eng_jp'],
      ['/api/tokenize', 'eng_jp'],
    ];
    for (const [prefix, targetSys] of apiPrefixToSys) {
      if (txt.includes(prefix) && targetSys !== srcSys) {
        bumpEvidence(srcSys, targetSys);
        bumpEvidence(targetSys, srcSys);
      }
    }
  }
}

const verifiedL1Flows = semantics.l1Flows.map(fl => {
  const isExt = fl.from.startsWith('ext_') || fl.to.startsWith('ext_');
  const refs = edgeEvidence.get(`${fl.from}->${fl.to}`) || 0;
  return { ...fl, verifiedRefs: refs, verified: isExt || refs > 0 };
});
const verifiedFlowCount = verifiedL1Flows.filter(f => f.verified).length;
const totalLoc = [...fileMetrics.values()].reduce((a, m) => a + m.loc, 0);
const totalMonoliths = [...fileMetrics.values()].filter(m => m.loc >= 4500).length;
const totalDeadCode = [...fileMetrics.values()].reduce((a, m) => a + m.dead, 0);
const totalUnwraps = [...fileMetrics.values()].reduce((a, m) => a + m.unwraps, 0);
const weightedNodes = systems.filter(s => s.loc > 0);
const avgSystemRot = Math.round(weightedNodes.reduce((a, s) => a + s.rotScore, 0) / Math.max(1, weightedNodes.length));

// Load optional Live Blueprint Workspace Overlay (`scripts/atlas_blueprints.json`)
// Strictly separate from `chart_semantics.json` so unshipped ideas never pollute reality / Rule F.
let blueprints = [];
const bpPath = path.join(ROOT, 'scripts', 'atlas_blueprints.json');
if (fs.existsSync(bpPath)) {
  try {
    const rawBp = JSON.parse(fs.readFileSync(bpPath, 'utf8'));
    const list = Array.isArray(rawBp?.blueprints) ? rawBp.blueprints : [];
    blueprints = list.map(bp => ({
      ...bp,
      nodes: (bp.nodes || []).map(n => ({
        ...n,
        touchFiles: (n.touchFiles || []).map(tf => {
          const isNew = String(tf).startsWith('new:');
          const rel = isNew ? String(tf).slice(4) : String(tf);
          return {
            path: rel,
            isNew,
            exists: fs.existsSync(path.join(ROOT, rel)),
          };
        }),
      })),
    }));
  } catch {}
}

const payload = {
  generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z',
  totalFiles: allDiskFiles.length,
  totalLoc,
  totalMonoliths,
  totalDeadCode,
  totalUnwraps,
  totalFeatures,
  orphanedIdTotal: legacyIds.size,
  avgSystemRot,
  corpusCues,
  corpusEps,
  evalFlags,
  evalGoldens,
  unmappedFiles,
  staleMappedFiles,
  floorViolations,
  verifiedFlowCount,
  totalFlowCount: verifiedL1Flows.length,
  factory,
  externals: semantics.externals,
  systems,
  databases,
  l1Flows: verifiedL1Flows,
  blueprints,
};

if (process.argv.includes('--json')) {
  await new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(payload), err => (err ? reject(err) : resolve()));
  });
  process.exit(0);
}

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sango — Complete Building-Stack Atlas &amp; Rot Tracker</title>
  <script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>
  <style>
    :root {
      --background: #121318;
      --foreground: #f4f4f6;
      --card: #1b1d24;
      --border: rgba(255, 255, 255, 0.14);
      --muted-foreground: #9ca3af;
      --primary: #3b82f6;
      --primary-foreground: #ffffff;
      --chart-1: #38bdf8;
      --chart-2: #a78bfa;
      --success: #22c55e;
      --warning: #f59e0b;
      --error: #ef4444;
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; overflow: hidden; }
    .bp-node { cursor: pointer; transition: opacity 140ms ease; }
    .bp-node:hover .bp-card-bg { filter: brightness(1.14); }
    .bp-node.dim { opacity: 0.16; }
    .bp-feat { cursor: pointer; transition: opacity 140ms ease; }
    .bp-feat:hover rect { stroke: var(--primary); fill: color-mix(in srgb, var(--primary) 14%, var(--card)); }
    .bp-feat.dim { opacity: 0.16; }
    .bp-edge { transition: opacity 140ms ease; pointer-events: none; }
    .bp-edge.dim { opacity: 0.05; }
    .bp-edge.hot path { stroke-width: 2.5; stroke-opacity: 0.96; stroke-dasharray: 8 6; animation: flowDash 1.4s linear infinite; }
    @keyframes flowDash { to { stroke-dashoffset: -28; } }
  </style>
</head>
<body class="bg-[var(--background)] text-[var(--foreground)] antialiased m-0 p-0 flex flex-col h-screen">
  <!-- SLIM TOP BAR -->
  <header class="flex-none flex flex-wrap items-center justify-between gap-2.5 px-4 py-2 border-b border-[var(--border)] bg-[var(--card)] text-xs">
    <div class="flex items-center gap-2.5 min-w-0">
      <button id="back-btn" class="hidden px-2.5 py-1 rounded-md border border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold cursor-pointer">← Building Stack</button>
      <span id="hdr-title" class="font-bold text-sm tracking-tight">Sango Complete Atlas</span>
      <span id="hdr-meta" class="font-mono text-[var(--muted-foreground)] hidden md:inline"></span>
    </div>
    <div class="flex items-center gap-2 flex-wrap">
      <div id="rot-pill" class="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] font-mono flex items-center gap-2"></div>
      <button id="btn-rot-mode" class="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] font-medium cursor-pointer">Rot X-Ray: Off</button>
    </div>
  </header>

  <!-- MAIN STAGE: LEVEL 1 BUILDING-STACK SVG OR LEVEL 2 DRILL-DOWN -->
  <div id="stage-l1" class="flex-1 relative overflow-hidden bg-[var(--background)]">
    <svg id="l1-svg" class="w-full h-full block"></svg>
  </div>

  <div id="stage-l2" class="hidden flex-1 overflow-y-auto bg-[var(--background)] p-4 sm:p-6"></div>

  <!-- SLIM BOTTOM DATA-FLOW & EXPLAINER BAR -->
  <footer id="readout" class="flex-none border-t border-[var(--border)] bg-[var(--card)] px-4 py-2 text-xs"></footer>

  <script>
    const DATA = ${JSON.stringify(payload)};
    const HEALTH_COL = {
      healthy:  'var(--success)',
      pressure: 'var(--warning)',
      rot:      'var(--error)',
    };
    const FLOW_COL = {
      http: 'var(--chart-1)',
      io:   'var(--success)',
      rpc:  'var(--chart-2)',
      call: 'var(--warning)',
    };

    const sysMap = new Map([[DATA.factory.id, DATA.factory], ...DATA.systems.map(s => [s.id, s])]);
    const dbMap = new Map(DATA.databases.map(d => [d.id, d]));
    const extMap = new Map(DATA.externals.map(e => [e.id, e]));

    let activeL2 = null;
    let hoverId = null;
    let rotXray = false;

    const backBtn = document.getElementById('back-btn');
    const hdrTitle = document.getElementById('hdr-title');
    const hdrMeta = document.getElementById('hdr-meta');
    const rotPill = document.getElementById('rot-pill');
    const stageL1 = document.getElementById('stage-l1');
    const stageL2 = document.getElementById('stage-l2');
    const svg = document.getElementById('l1-svg');
    const readout = document.getElementById('readout');

    hdrMeta.textContent = (DATA.totalLoc / 1000).toFixed(1) + 'k LOC · ' + DATA.totalFiles + ' files · ' + DATA.totalFeatures + ' features · ' + DATA.verifiedFlowCount + '/' + DATA.totalFlowCount + ' links verified · ' + DATA.floorViolations.length + ' floor violations' + (DATA.unmappedFiles.length ? ' · +' + DATA.unmappedFiles.length + ' unmapped' : ' · 100% mapped');
    const rotCol = DATA.avgSystemRot >= 50 ? 'var(--error)' : (DATA.avgSystemRot >= 30 ? 'var(--warning)' : 'var(--success)');
    rotPill.innerHTML = '<span class="text-[var(--muted-foreground)]">Rot Index</span><b style="color:' + rotCol + '">' + DATA.avgSystemRot + '/100</b><span class="text-[var(--muted-foreground)]">· ' + DATA.totalMonoliths + ' monoliths · ' + DATA.totalDeadCode + ' dead_code</span>';

    // ─── LEVEL 1: BUILDING STACK WITH PER-UTILITY FEATURE COLUMNS ───
    const W = 1360, H = 820;

    // 7 utility columns evenly spaced inside the building envelope (x = 34..1326, width = 1292 -> 7 * 176 + 6 * 10 = 1292)
    const U_W = 176, U_GAP = 10, U_START = 34;
    const utilOrder = ['util_dict', 'util_player', 'util_social', 'util_cards', 'util_anki', 'util_ops', 'util_legacy'];
    const utilX = id => U_START + utilOrder.indexOf(id) * (U_W + U_GAP) + U_W / 2;

    const L1_POS = {
      // FLOOR 01: ENTRY & EXTERNAL BRIDGES (y = 88)
      ext_browser: { x: 230, y: 88, w: 300, h: 46, type: 'ext' },
      ext_web:     { x: 680, y: 88, w: 440, h: 46, type: 'ext' },
      ext_anki:    { x: 1130, y: 88, w: 280, h: 46, type: 'ext' },

      // FLOOR 02: BRAIN ENGINES (y = 204)
      eng_jp:      { x: 204, y: 204, w: 312, h: 94, type: 'engine' },
      eng_3d:      { x: 528, y: 204, w: 274, h: 90, type: 'engine' },
      eng_auto:    { x: 848, y: 204, w: 306, h: 94, type: 'engine' },
      eng_anki:    { x: 1164, y: 204, w: 272, h: 90, type: 'engine' },

      // FLOOR 03 + 04: UTILITIES (top card y=322, h=70) + PER-UTILITY FEATURES STACK (y=364..574, total lane bottom = 582)
      util_dict:   { x: utilX('util_dict'),   y: 332, w: U_W, h: 72, laneBot: 586, type: 'utility' },
      util_player: { x: utilX('util_player'), y: 332, w: U_W, h: 72, laneBot: 586, type: 'utility' },
      util_social: { x: utilX('util_social'), y: 332, w: U_W, h: 72, laneBot: 586, type: 'utility' },
      util_cards:  { x: utilX('util_cards'),  y: 332, w: U_W, h: 72, laneBot: 586, type: 'utility' },
      util_anki:   { x: utilX('util_anki'),   y: 332, w: U_W, h: 72, laneBot: 586, type: 'utility' },
      util_ops:    { x: utilX('util_ops'),    y: 332, w: U_W, h: 72, laneBot: 586, type: 'utility' },
      util_legacy: { x: utilX('util_legacy'), y: 332, w: U_W, h: 72, laneBot: 586, type: 'utility' },

      // FLOOR 05: REAL DATABASES & STORAGE CYLINDERS (y = 708)
      db_media:    { x: 186, y: 708, w: 248, h: 90, type: 'db' },
      db_dicts:    { x: 446, y: 708, w: 228, h: 86, type: 'db' },
      db_user:     { x: 696, y: 708, w: 228, h: 86, type: 'db' },
      db_yt_pipe:  { x: 938, y: 708, w: 210, h: 80, type: 'db' },
      db_anki:     { x: 1168, y: 708, w: 210, h: 80, type: 'db' },
    };

    function l1Neighbors(id) {
      const s = new Set([id]);
      for (const fl of DATA.l1Flows) {
        if (fl.from === id) s.add(fl.to);
        if (fl.to === id) s.add(fl.from);
      }
      return s;
    }

    function cylinderPath(x, y, w, h) {
      const rx = w / 2, ry = 10;
      const top = y - h / 2 + ry;
      const bot = y + h / 2 - ry;
      return {
        body: \`M \${x - rx} \${top} L \${x - rx} \${bot} A \${rx} \${ry} 0 0 0 \${x + rx} \${bot} L \${x + rx} \${top}\`,
        topCx: x, topCy: top, rx, ry,
      };
    }

    // Store precomputed edge label coordinates for lightweight hover overlay (NEVER rebuild SVG DOM on hover!)
    const EDGE_META = [];

    function buildL1Once() {
      EDGE_META.length = 0;

      const defs = \`
        <defs>
          <marker id="m-http" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--chart-1)"/></marker>
          <marker id="m-io" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--success)"/></marker>
          <marker id="m-rpc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--chart-2)"/></marker>
          <marker id="m-call" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--warning)"/></marker>
        </defs>\`;

      const facStats = (DATA.factory.loc / 1000).toFixed(1) + 'kL · ' + DATA.factory.rustFiles.length + ' scripts · ' + DATA.evalGoldens + ' goldens';
      const factoryFrame = \`
        <g>
          <rect x="14" y="10" width="\${W - 28}" height="\${H - 20}" rx="16" fill="none" stroke="var(--success)" stroke-opacity="0.46" stroke-width="1.8" stroke-dasharray="8 6" />
          <g class="bp-node" data-l1="sys_factory" data-open="sys_factory">
            <rect class="bp-card-bg" x="28" y="18" width="\${W - 56}" height="28" rx="8" fill="color-mix(in srgb, var(--success) 10%, var(--card))" stroke="var(--success)" stroke-opacity="0.55" stroke-width="1.2" />
            <text x="42" y="36" font-size="11.5" font-weight="800" letter-spacing="0.06em" fill="var(--success)" font-family="ui-monospace, monospace">SOFTWARE FACTORY (ENVELOPE) — 93 Checks · tsc · clippy · Goldens · Sandbox · 354k-Cue JP Eval</text>
            <text x="\${W - 42}" y="36" text-anchor="end" font-size="11" font-weight="700" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">\${facStats} · click to open inside →</text>
          </g>
        </g>\`;

      const bands = \`
        <g opacity="0.62" pointer-events="none">
          <text x="34" y="60" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">01 · ENTRY &amp; EXTERNAL BRIDGES</text>
          <line x1="34" y1="124" x2="\${W - 34}" y2="124" stroke="var(--border)" stroke-dasharray="3 5" />
          <text x="34" y="144" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--warning)" font-family="ui-monospace, monospace">02 · BRAIN ENGINES (CORE MACHINERY)</text>
          <line x1="34" y1="266" x2="\${W - 34}" y2="266" stroke="var(--border)" stroke-dasharray="3 5" />
          <text x="34" y="286" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--chart-1)" font-family="ui-monospace, monospace">03 &amp; 04 · UTILITIES &amp; THEIR FEATURES (EVERY FEATURE GROUPED UNDER ITS PARENT UTILITY — CLICK ANY BOX OR FEATURE)</text>
          <line x1="34" y1="612" x2="\${W - 34}" y2="612" stroke="var(--border)" stroke-dasharray="3 5" />
          <text x="34" y="634" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--success)" font-family="ui-monospace, monospace">05 · DATABASES &amp; PERSISTENT STORAGE (FOUNDATION)</text>
        </g>\`;

      const edgesSvg = DATA.l1Flows.map((fl, idx) => {
        const a = L1_POS[fl.from], b = L1_POS[fl.to];
        if (!a || !b) return '';
        const col = FLOW_COL[fl.kind] || 'var(--chart-1)';
        const down = b.y >= a.y;
        const x1 = a.x, x2 = b.x;
        // Utility -> DB arrows exit cleanly from the bottom of the Utility's feature column (laneBot)!
        const y1 = (down && a.laneBot && b.type === 'db') ? a.laneBot : (a.y + (down ? a.h / 2 : -a.h / 2));
        const y2 = b.y + (down ? -b.h / 2 : b.h / 2);
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const d = \`M \${x1} \${y1} Q \${mx} \${my} \${x2} \${y2}\`;
        const lx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
        const ly = 0.25 * y1 + 0.5 * my + 0.25 * y2;
        EDGE_META.push({ idx, from: fl.from, to: fl.to, label: fl.label, col, lx, ly });
        return \`
          <g class="bp-edge" data-edge-idx="\${idx}" data-from="\${fl.from}" data-to="\${fl.to}">
            <path d="\${d}" fill="none" stroke="\${col}" stroke-width="1.3"
                  stroke-opacity="0.28"
                  stroke-dasharray="\${fl.kind === 'rpc' ? '5 4' : 'none'}"
                  marker-end="url(#m-\${fl.kind})" />
          </g>\`;
      }).join('');

      const extSvg = DATA.externals.map(e => {
        const p = L1_POS[e.id];
        return \`
          <g class="bp-node" data-l1="\${e.id}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
            <rect class="bp-card-bg" width="\${p.w}" height="\${p.h}" rx="23" fill="var(--card)" stroke="var(--border)" stroke-width="1.5" />
            <text x="\${p.w / 2}" y="19" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--foreground)">\${e.name}</text>
            <text x="\${p.w / 2}" y="35" text-anchor="middle" font-size="11" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">\${e.sub}</text>
          </g>\`;
      }).join('');

      const sysSvg = DATA.systems.map(s => {
        const p = L1_POS[s.id];
        if (!p) return '';
        const col = HEALTH_COL[s.health];
        const rotLabel = s.health === 'rot' ? ('ROT ' + s.rotScore) : (s.health === 'pressure' ? ('PRESSURE ' + s.rotScore) : 'CLEAN');
        const filesCnt = s.uiFiles.length + s.rustFiles.length;
        const locStr = (s.loc / 1000).toFixed(1) + 'kL';

        if (s.layer === 'engine') {
          return \`
            <g class="bp-node" data-l1="\${s.id}" data-open="\${s.id}" data-health="\${s.health}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
              <rect class="bp-card-bg" width="\${p.w}" height="\${p.h}" rx="12" fill="var(--card)" stroke="\${col}" stroke-width="2.2" />
              <rect width="\${p.w}" height="5" rx="2.5" fill="\${col}" />
              <text x="14" y="28" font-size="15" font-weight="800" fill="var(--foreground)">\${s.name}</text>
              <text x="14" y="47" font-size="11" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(0, 2).join('·').trim()}</text>
              <text x="14" y="63" font-size="11" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(2).join('·').trim()}</text>
              <text x="14" y="\${p.h - 10}" font-size="11" font-family="ui-monospace, monospace" fill="var(--muted-foreground)">\${locStr} · \${filesCnt} files</text>
              <text x="\${p.w - 12}" y="\${p.h - 10}" text-anchor="end" font-size="11" font-weight="700" font-family="ui-monospace, monospace" fill="\${col}">\${rotLabel}</text>
            </g>\`;
        }

        // Utility card + its own vertical stack of clickable Feature chips directly below it!
        const topY = p.y - p.h / 2;
        const leftX = p.x - p.w / 2;
        const laneH = (p.laneBot || (p.y + p.h / 2)) - topY;
        const feats = s.features || [];
        const featChips = feats.map((ft, fi) => {
          const fy = p.h + 8 + fi * 33;
          const isRotFeat = ft.status === 'rotted';
          const barCol = isRotFeat ? 'var(--error)' : col;
          const strokeCol = isRotFeat ? 'var(--error)' : 'var(--border)';
          const fillCol = isRotFeat ? 'color-mix(in srgb, var(--error) 10%, var(--background))' : 'var(--background)';
          return \`
            <g class="bp-feat" data-l1="\${s.id}" data-open="\${s.id}" data-feat-idx="\${fi}" transform="translate(8, \${fy})">
              <rect width="\${p.w - 16}" height="28" rx="6" fill="\${fillCol}" stroke="\${strokeCol}" stroke-width="\${isRotFeat ? '1.3' : '1.1'}" />
              <rect width="3.5" height="28" rx="1.5" fill="\${barCol}" opacity="0.9" />
              <text x="10" y="18" font-size="10.5" font-weight="600" fill="\${isRotFeat ? 'var(--error)' : 'var(--foreground)'}">\${ft.name}</text>
            </g>\`;
        }).join('');

        return \`
          <g class="bp-node" data-l1="\${s.id}" data-open="\${s.id}" data-health="\${s.health}" transform="translate(\${leftX}, \${topY})">
            <!-- Outer per-utility feature container -->
            <rect width="\${p.w}" height="\${laneH}" rx="11" fill="color-mix(in srgb, var(--card) 55%, var(--background))" stroke="var(--border)" stroke-width="1.1" />
            <!-- Utility header box -->
            <rect class="bp-card-bg" width="\${p.w}" height="\${p.h}" rx="10" fill="var(--card)" stroke="\${col}" stroke-width="1.7" />
            <rect width="\${p.w}" height="4" rx="2" fill="\${col}" />
            <text x="10" y="23" font-size="13" font-weight="800" fill="var(--foreground)">\${s.name}</text>
            <text x="10" y="39" font-size="10" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(0, 2).join('·').trim()}</text>
            <text x="10" y="\${p.h - 9}" font-size="10" font-family="ui-monospace, monospace" fill="var(--muted-foreground)">\${locStr} · \${filesCnt}f</text>
            <text x="\${p.w - 9}" y="\${p.h - 9}" text-anchor="end" font-size="10" font-weight="700" font-family="ui-monospace, monospace" fill="\${col}">\${rotLabel}</text>
            \${featChips}
          </g>\`;
      }).join('');

      const dbSvg = DATA.databases.map(d => {
        const p = L1_POS[d.id];
        const cy = cylinderPath(p.x, p.y, p.w, p.h);
        const col = d.id === 'db_anki' ? 'var(--chart-2)' : 'var(--success)';
        return \`
          <g class="bp-node" data-l1="\${d.id}" data-open="\${d.id}">
            <path class="bp-card-bg" d="\${cy.body}" fill="var(--card)" stroke="\${col}" stroke-width="1.8" />
            <ellipse cx="\${cy.topCx}" cy="\${cy.topCy}" rx="\${cy.rx}" ry="\${cy.ry}" fill="color-mix(in srgb, \${col} 18%, var(--card))" stroke="\${col}" stroke-width="1.8" />
            <text x="\${p.x}" y="\${p.y}" text-anchor="middle" font-size="13" font-weight="800" fill="var(--foreground)">\${d.name}</text>
            <text x="\${p.x}" y="\${p.y + 18}" text-anchor="middle" font-size="11" font-family="ui-monospace, monospace" fill="\${col}" font-weight="700">\${d.sizeLabel}</text>
            <text x="\${p.x}" y="\${p.y + 33}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">\${d.kind}</text>
          </g>\`;
      }).join('');

      svg.setAttribute('viewBox', \`0 0 \${W} \${H}\`);
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.innerHTML = defs + factoryFrame + bands + edgesSvg + extSvg + sysSvg + dbSvg + '<g id="l1-hot-labels" pointer-events="none"></g>';
    }

    // Lightweight class-only visual update on hover/X-Ray — NEVER destroys DOM nodes so clicks are 100% reliable!
    function applyL1Highlights() {
      const nb = hoverId ? l1Neighbors(hoverId) : null;
      svg.querySelectorAll('.bp-node').forEach(el => {
        const id = el.dataset.l1;
        const health = el.dataset.health;
        const dim = (nb && !nb.has(id)) || (rotXray && health === 'healthy');
        el.classList.toggle('dim', !!dim);
      });
      const labelsLayer = document.getElementById('l1-hot-labels');
      const placedPills = [];
      const pills = [];
      svg.querySelectorAll('.bp-edge').forEach(el => {
        const from = el.dataset.from, to = el.dataset.to;
        const hot = hoverId && (from === hoverId || to === hoverId);
        const dim = hoverId && !hot;
        el.classList.toggle('hot', !!hot);
        el.classList.toggle('dim', !!dim);
        if (hot) {
          const m = EDGE_META[Number(el.dataset.edgeIdx)];
          if (m) {
            const pw = m.label.length * 6.9 + 16;
            let ly = m.ly;
            for (const prev of placedPills) {
              if (Math.abs(m.lx - prev.x) < (pw + prev.w) / 2 + 6 && Math.abs(ly - prev.y) < 22) {
                ly = prev.y + 23;
              }
            }
            placedPills.push({ x: m.lx, y: ly, w: pw });
            pills.push(\`<rect x="\${m.lx - pw / 2}" y="\${ly - 10}" width="\${pw}" height="20" rx="5" fill="var(--card)" stroke="\${m.col}" stroke-width="1.3" /><text x="\${m.lx}" y="\${ly + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="\${m.col}" font-family="ui-monospace, monospace">\${m.label}</text>\`);
          }
        }
      });
      if (labelsLayer) labelsLayer.innerHTML = pills.join('');
    }

    // Single delegated click + hover listeners on SVG (zero DOM churn -> clicks ALWAYS work!)
    svg.addEventListener('click', e => {
      const featEl = e.target.closest('[data-feat-idx]');
      if (featEl) {
        openLevel2(featEl.dataset.open, Number(featEl.dataset.featIdx));
        return;
      }
      const openEl = e.target.closest('[data-open]');
      if (openEl) {
        openLevel2(openEl.dataset.open, -1);
      }
    });
    svg.addEventListener('pointerover', e => {
      const featEl = e.target.closest('[data-feat-idx]');
      const nodeEl = e.target.closest('[data-l1]');
      const id = nodeEl ? nodeEl.dataset.l1 : null;
      if (id !== hoverId) {
        hoverId = id;
        applyL1Highlights();
      }
      if (featEl && sysMap.has(featEl.dataset.open)) {
        const s = sysMap.get(featEl.dataset.open);
        const ft = s.features?.[Number(featEl.dataset.featIdx)];
        if (ft) {
          readout.innerHTML = \`<div class="flex flex-wrap items-center gap-x-3 gap-y-1"><span class="font-bold text-sm">\${s.name} › \${ft.name}</span><span class="text-[var(--foreground)]">\${ft.detail}</span><span class="text-[var(--primary)] font-semibold ml-auto">Click to open inside →</span></div>\`;
          return;
        }
      }
      updateL1Readout(id);
    });
    svg.addEventListener('pointerleave', () => {
      hoverId = null;
      applyL1Highlights();
      updateL1Readout(null);
    });

    function updateL1Readout(id) {
      if (!id) {
        readout.innerHTML = \`
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span class="font-semibold">Click Software Factory, any Engine, Utility, Feature chip, or Database cylinder to zoom inside</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--chart-1)"></span>HTTP</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--warning)"></span>Engine → Utility</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--success)"></span>DB Read/Write</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--chart-2)"></span>RPC/Bridge</span>
            </div>
            <span class="font-mono text-[var(--muted-foreground)]">\${DATA.generatedAt}</span>
          </div>\`;
        return;
      }
      const obj = sysMap.get(id) || dbMap.get(id) || extMap.get(id);
      if (!obj) return;
      const hint = sysMap.has(id) || dbMap.has(id) ? '<span class="text-[var(--primary)] font-semibold ml-auto">Click to open inside →</span>' : '';
      readout.innerHTML = \`
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span class="font-bold text-sm">\${obj.name}</span>
          <span class="text-[var(--foreground)]">\${obj.what}</span>
          \${hint}
        </div>\`;
    }

    // ─── LEVEL 2: DRILL-IN INTERNAL ARCHITECTURE ───
    function renderFileCard(f) {
      const col = f.rot >= 55 ? 'var(--error)' : (f.rot >= 25 ? 'var(--warning)' : 'var(--success)');
      const badge = f.reasons.length ? f.reasons.join(' · ') : (f.tests ? f.tests + ' Rust tests' : 'clean');
      const floorTag = f.floor ? \`<span class="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--border)] text-[var(--muted-foreground)]">\${f.floor}</span>\` : '';
      return \`
        <div class="p-3 rounded-lg bg-[var(--card)] border border-[var(--border)] space-y-1.5" style="border-left: 4px solid \${col}">
          <div class="flex items-start justify-between gap-2">
            <span class="text-xs font-bold text-[var(--foreground)]">\${f.role}</span>
            <div class="flex items-center gap-1.5 shrink-0">\${floorTag}<span class="text-xs font-mono text-[var(--muted-foreground)]">\${f.loc.toLocaleString()} L</span></div>
          </div>
          <div class="text-xs font-mono text-[var(--muted-foreground)] break-all">\${f.file}</div>
          <div class="flex items-center justify-between gap-2 pt-0.5 text-xs font-mono">
            <span style="color:\${col}" class="font-semibold">\${badge}</span>
            <span class="text-[var(--muted-foreground)]">rot \${f.rot}/100</span>
          </div>
        </div>\`;
    }

    function openLevel2(id, focusFeatIdx = -1) {
      activeL2 = id;
      backBtn.classList.remove('hidden');
      stageL1.classList.add('hidden');
      stageL2.classList.remove('hidden');

      if (sysMap.has(id)) {
        const s = sysMap.get(id);
        const col = HEALTH_COL[s.health];
        const layerBadge = s.layer.toUpperCase();
        const featFocus = (focusFeatIdx >= 0 && s.features?.[focusFeatIdx]) ? s.features[focusFeatIdx] : null;
        hdrTitle.textContent = featFocus ? (s.name + ' › ' + featFocus.name) : (s.name + ' — ' + layerBadge + ' Blueprint');
        const linkedDbs = s.dbs.map(did => dbMap.get(did)).filter(Boolean);
        const relatedFlows = DATA.l1Flows.filter(fl => fl.from === id || fl.to === id);

        stageL2.innerHTML = \`
          <div class="max-w-[1260px] mx-auto space-y-5">
            <div class="p-4 rounded-xl bg-[var(--card)] border border-[var(--border)] flex flex-wrap items-start justify-between gap-4" style="border-top: 4px solid \${col}">
              <div class="space-y-1 max-w-2xl">
                <div class="flex items-center gap-2.5 flex-wrap">
                  <span class="text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-[var(--border)] text-[var(--muted-foreground)]">\${layerBadge}</span>
                  <h2 class="text-lg font-bold">\${s.name}</h2>
                  <span class="text-xs font-mono font-bold px-2 py-0.5 rounded" style="background:color-mix(in srgb, \${col} 18%, transparent);color:\${col}">ROT \${s.rotScore}/100</span>
                  <span class="text-xs font-mono text-[var(--muted-foreground)]">\${s.loc.toLocaleString()} LOC · \${s.tests} Rust tests · \${s.unwraps} unwrap · \${s.dead} dead_code</span>
                </div>
                <p class="text-xs text-[var(--foreground)] leading-relaxed">\${s.what}</p>
              </div>
              <div class="flex flex-wrap gap-1.5 text-xs font-mono">
                \${relatedFlows.map(fl => {
                  const fc = FLOW_COL[fl.kind];
                  const isOut = fl.from === id;
                  const peerId = isOut ? fl.to : fl.from;
                  const peer = (sysMap.get(peerId) || dbMap.get(peerId) || extMap.get(peerId))?.name || peerId;
                  return \`<span class="px-2 py-1 rounded border" style="border-color:color-mix(in srgb, \${fc} 45%, transparent);color:\${fc};background:color-mix(in srgb, \${fc} 12%, transparent)">\${isOut ? '→ ' : '← '}\${fl.label} (\${peer})</span>\`;
                }).join('')}
              </div>
            </div>

            \${s.features && s.features.length ? \`
              <div class="space-y-2">
                <h3 class="text-xs font-bold uppercase tracking-wider font-mono text-[var(--chart-1)]">Features Powered by \${s.name} (\${s.features.length})</h3>
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  \${s.features.map((ft, fi) => \`
                    <div class="l2-feat-card p-3 rounded-lg border \${fi === focusFeatIdx ? 'hi border-[var(--primary)] ring-1 ring-[var(--primary)]' : (ft.status === 'rotted' ? 'border-[var(--error)]' : 'bg-[var(--card)] border-[var(--border)]')} space-y-1" style="\${fi === focusFeatIdx ? 'background:color-mix(in srgb, var(--primary) 12%, var(--card))' : (ft.status === 'rotted' ? 'background:color-mix(in srgb, var(--error) 8%, var(--card))' : '')}">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-xs font-bold \${ft.status === 'rotted' ? 'text-[var(--error)]' : 'text-[var(--foreground)]'}">\${ft.name}</span>
                        <div class="flex items-center gap-1">
                          \${ft.status === 'rotted' ? '<span class="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--error)] text-white">NEEDS HARDENING</span>' : ''}
                          \${fi === focusFeatIdx ? '<span class="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[var(--primary)] text-[var(--primary-foreground)]">SELECTED</span>' : ''}
                        </div>
                      </div>
                      <div class="text-xs text-[var(--muted-foreground)] leading-relaxed">\${ft.detail}</div>
                    </div>
                  \`).join('')}
                </div>
              </div>
            \` : ''}

            <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
              <section class="space-y-2.5">
                <div class="flex items-center justify-between pb-1.5 border-b border-[var(--border)]">
                  <h3 class="text-xs font-bold uppercase tracking-wider font-mono" style="color:var(--chart-1)">1. What You See (Browser UI)</h3>
                  <span class="text-xs font-mono text-[var(--muted-foreground)]">\${s.uiFiles.length} files</span>
                </div>
                \${s.uiFiles.length ? s.uiFiles.map(renderFileCard).join('') : '<div class="p-4 rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--muted-foreground)]">Backend / CLI only — no dedicated browser UI files.</div>'}
              </section>

              <section class="space-y-2.5">
                <div class="flex items-center justify-between pb-1.5 border-b border-[var(--border)]">
                  <h3 class="text-xs font-bold uppercase tracking-wider font-mono" style="color:var(--warning)">2. What Thinks (Rust / Logic)</h3>
                  <span class="text-xs font-mono text-[var(--muted-foreground)]">\${s.rustFiles.length} files</span>
                </div>
                \${s.rustFiles.length ? s.rustFiles.map(renderFileCard).join('') : '<div class="p-4 rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--muted-foreground)]">Powered by upstream Brain Engines.</div>'}
              </section>

              <section class="space-y-2.5">
                <div class="flex items-center justify-between pb-1.5 border-b border-[var(--border)]">
                  <h3 class="text-xs font-bold uppercase tracking-wider font-mono" style="color:var(--success)">3. Where It Lives (Databases)</h3>
                  <span class="text-xs font-mono text-[var(--muted-foreground)]">\${linkedDbs.length} stores</span>
                </div>
                \${linkedDbs.length ? linkedDbs.map(d => \`
                  <button type="button" data-jump-db="\${d.id}" class="w-full text-left p-3.5 rounded-lg bg-[var(--card)] border border-[var(--border)] hover:border-[var(--primary)] space-y-2 cursor-pointer" style="border-left:4px solid var(--success)">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-bold">\${d.name}</span>
                      <span class="text-xs font-mono font-bold" style="color:var(--success)">\${d.sizeLabel}</span>
                    </div>
                    <p class="text-xs text-[var(--muted-foreground)]">\${d.what}</p>
                    <div class="flex flex-wrap gap-1">
                      \${d.stores.map(st => \`<span class="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--background)] border border-[var(--border)]">\${st}</span>\`).join('')}
                    </div>
                  </button>
                \`).join('') : '<div class="p-4 rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--muted-foreground)]">Stateless / reads source tree directly.</div>'}
              </section>
            </div>
          </div>\`;

        stageL2.querySelectorAll('[data-jump-db]').forEach(b => { b.onclick = () => openLevel2(b.dataset.jumpDb); });
        readout.innerHTML = '<div class="flex items-center justify-between text-xs"><span class="text-[var(--muted-foreground)]">Left bar shows per-file Structural Rot (oversized files, .unwrap() density, dead_code, missing tests)</span><span class="font-mono text-[var(--muted-foreground)]">Click ← Building Stack or press Esc</span></div>';
      } else if (dbMap.has(id)) {
        const d = dbMap.get(id);
        hdrTitle.textContent = d.name + ' — Storage Blueprint';
        const writers = DATA.systems.filter(s => s.dbs.includes(id));
        stageL2.innerHTML = \`
          <div class="max-w-[960px] mx-auto space-y-5">
            <div class="p-5 rounded-xl bg-[var(--card)] border border-[var(--border)] space-y-2" style="border-top: 4px solid var(--success)">
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <h2 class="text-lg font-bold">\${d.name}</h2>
                <span class="text-xs font-mono font-bold px-2.5 py-1 rounded" style="background:color-mix(in srgb, var(--success) 16%, transparent);color:var(--success)">\${d.sizeLabel} · \${d.kind}</span>
              </div>
              <p class="text-xs text-[var(--foreground)]">\${d.what}</p>
              <div class="pt-2 flex flex-wrap gap-2">
                \${d.stores.map(st => \`<span class="text-xs font-mono px-2.5 py-1 rounded-md bg-[var(--background)] border border-[var(--border)]">\${st}</span>\`).join('')}
              </div>
            </div>
            <div class="space-y-2">
              <h3 class="text-xs font-bold uppercase tracking-wider font-mono text-[var(--muted-foreground)]">Engines &amp; Utilities Reading / Writing This Store (\${writers.length})</h3>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                \${writers.map(s => \`
                  <button type="button" data-jump-sys="\${s.id}" class="text-left p-3.5 rounded-xl bg-[var(--card)] border border-[var(--border)] hover:border-[var(--primary)] space-y-1 cursor-pointer">
                    <div class="flex items-center justify-between">
                      <span class="text-sm font-bold">\${s.name}</span>
                      <span class="text-xs font-mono" style="color:\${HEALTH_COL[s.health]}">\${s.layer.toUpperCase()} · ROT \${s.rotScore}</span>
                    </div>
                    <div class="text-xs text-[var(--muted-foreground)]">\${s.what}</div>
                  </button>
                \`).join('')}
              </div>
            </div>
          </div>\`;
        stageL2.querySelectorAll('[data-jump-sys]').forEach(b => { b.onclick = () => openLevel2(b.dataset.jumpSys); });
        readout.innerHTML = '<div class="flex items-center justify-between text-xs"><span class="text-[var(--muted-foreground)]">Click any connected node to inspect its files</span><span class="font-mono text-[var(--muted-foreground)]">Press Esc to return</span></div>';
      }
    }

    function closeLevel2() {
      activeL2 = null;
      backBtn.classList.add('hidden');
      hdrTitle.textContent = 'Sango Complete Atlas';
      stageL2.classList.add('hidden');
      stageL1.classList.remove('hidden');
      hoverId = null;
      applyL1Highlights();
      updateL1Readout(null);
    }

    backBtn.onclick = closeLevel2;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && activeL2) closeLevel2(); });
    document.getElementById('btn-rot-mode').onclick = e => {
      rotXray = !rotXray;
      e.target.textContent = rotXray ? 'Rot X-Ray: On' : 'Rot X-Ray: Off';
      e.target.className = rotXray
        ? 'px-2.5 py-1 rounded-md border border-[var(--error)] bg-[var(--error)] text-white font-semibold cursor-pointer'
        : 'px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] font-medium cursor-pointer';
      if (!activeL2) applyL1Highlights();
    };

    buildL1Once();
    updateL1Readout(null);
  </script>
</body>
</html>
`;

const outIdx = process.argv.indexOf('--out');
const outPath = (outIdx > 0 && process.argv[outIdx + 1])
  ? path.resolve(process.argv[outIdx + 1])
  : path.join(ROOT, 'data', 'verify', 'sango_org_chart.html');

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html, 'utf8');
console.log(`[sango-chart] Generated Self-Verifying Building-Stack Atlas -> ${outPath}`);
console.log(`  Files: ${allDiskFiles.length} | LOC: ${totalLoc} | Features: ${totalFeatures} | Rot Index: ${avgSystemRot}/100 | Monoliths: ${totalMonoliths} | Verified Links: ${verifiedFlowCount}/${verifiedL1Flows.length} | Floor Violations: ${floorViolations.length} | Unmapped: ${unmappedFiles.length} | Stale: ${staleMappedFiles.length}`);
if (unmappedFiles.length) console.log('  Unmapped:', unmappedFiles.join(', '));
if (staleMappedFiles.length) console.log('  Stale:', staleMappedFiles.join(', '));
if (floorViolations.length) console.log('  Violations:', floorViolations.join('; '));
