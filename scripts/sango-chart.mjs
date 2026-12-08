#!/usr/bin/env node
/**
 * Sango 2-Level Building-Stack Architecture Blueprint & Structural Rot Tracker (`scripts/sango-chart.mjs`)
 * Zero external dependencies.
 *   Level 1: Software Factory outer frame wrapping:
 *            01 Entry & Bridges -> 02 Brain Engines -> 03 Utilities -> 04 Features -> 05 Databases
 *   Level 2: Click the Software Factory frame, any Engine/Utility/Feature, or any Database cylinder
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

function scanFile(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  const txt = fs.readFileSync(abs, 'utf8');
  const loc = txt.split('\n').length;
  let ageDays = 0;
  try {
    const tsStr = execSync(`git log -1 --format=%ct -- ${JSON.stringify(rel)}`, { cwd: ROOT, encoding: 'utf8' }).trim();
    if (tsStr) ageDays = Number(Math.max(0, (nowSec - Number(tsStr)) / 86400).toFixed(1));
  } catch {}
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
for (const f of allDiskFiles) {
  const m = scanFile(f);
  if (m) fileMetrics.set(f, m);
}

const semantics = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'chart_semantics.json'), 'utf8'));
const mappedFiles = new Set();

function buildNode(spec) {
  const enrichFile = item => {
    mappedFiles.add(item.file);
    const m = fileMetrics.get(item.file) || { rel: item.file, loc: 0, ageDays: 0, unwraps: 0, dead: 0, tests: 0, orphans: 0, rot: 0, reasons: [] };
    return { ...item, ...m };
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
    poweredBy: spec.poweredBy || [],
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
// Inherit pressure indicator lightly on pure-feature nodes from their primary powering utilities/engines so Rot X-Ray stays honest
const sysById = new Map(systems.map(s => [s.id, s]));
for (const s of systems) {
  if (s.layer === 'feature' && s.loc === 0 && s.poweredBy.length) {
    const parentRots = s.poweredBy.map(pid => sysById.get(pid)?.rotScore || 0);
    s.rotScore = Math.round(Math.max(...parentRots) * 0.6);
    s.health = s.rotScore >= 58 ? 'rot' : (s.rotScore >= 32 ? 'pressure' : 'healthy');
  }
}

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

const ignoreUnmapped = new Set(['src/ui/head.html', 'src/ui/tail.html']);
const unmappedFiles = allDiskFiles.filter(f => !mappedFiles.has(f) && !ignoreUnmapped.has(f));
const totalLoc = [...fileMetrics.values()].reduce((a, m) => a + m.loc, 0);
const totalMonoliths = [...fileMetrics.values()].filter(m => m.loc >= 4500).length;
const totalDeadCode = [...fileMetrics.values()].reduce((a, m) => a + m.dead, 0);
const totalUnwraps = [...fileMetrics.values()].reduce((a, m) => a + m.unwraps, 0);
const weightedNodes = systems.filter(s => s.loc > 0);
const avgSystemRot = Math.round(weightedNodes.reduce((a, s) => a + s.rotScore, 0) / Math.max(1, weightedNodes.length));

const payload = {
  generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z',
  totalFiles: allDiskFiles.length,
  totalLoc,
  totalMonoliths,
  totalDeadCode,
  totalUnwraps,
  orphanedIdTotal: legacyIds.size,
  avgSystemRot,
  corpusCues,
  corpusEps,
  evalFlags,
  evalGoldens,
  unmappedFiles,
  factory,
  externals: semantics.externals,
  systems,
  databases,
  l1Flows: semantics.l1Flows,
};

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sango — Building-Stack Architecture Blueprint &amp; Rot Tracker</title>
  <script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { height: 100%; overflow: hidden; }
    .bp-node { cursor: pointer; transition: opacity 150ms ease; }
    .bp-node.dim { opacity: 0.16; }
    .bp-edge { transition: opacity 150ms ease; }
    .bp-edge.dim { opacity: 0.06; }
    @keyframes flowDash { to { stroke-dashoffset: -28; } }
    .flow-anim { animation: flowDash 1.4s linear infinite; }
  </style>
</head>
<body class="bg-[var(--background)] text-[var(--foreground)] antialiased m-0 p-0 flex flex-col h-screen">
  <!-- SLIM TOP BAR -->
  <header class="flex-none flex flex-wrap items-center justify-between gap-2.5 px-4 py-2 border-b border-[var(--border)] bg-[var(--card)] text-xs">
    <div class="flex items-center gap-2.5 min-w-0">
      <button id="back-btn" class="hidden px-2.5 py-1 rounded-md border border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold">← Building Stack</button>
      <span id="hdr-title" class="font-bold text-sm tracking-tight">Sango Building Stack</span>
      <span id="hdr-meta" class="font-mono text-[var(--muted-foreground)] hidden md:inline"></span>
    </div>
    <div class="flex items-center gap-2 flex-wrap">
      <div id="rot-pill" class="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] font-mono flex items-center gap-2"></div>
      <button id="btn-rot-mode" class="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] font-medium">Rot X-Ray: Off</button>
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

    const cuesK = DATA.corpusCues ? (Math.round(DATA.corpusCues / 1000) + 'k cues') : '';
    hdrMeta.textContent = (DATA.totalLoc / 1000).toFixed(1) + 'k LOC · ' + DATA.totalFiles + ' files · ' + cuesK + ' · ' + DATA.orphanedIdTotal + ' dead #id' + (DATA.unmappedFiles.length ? ' · +' + DATA.unmappedFiles.length + ' unmapped' : ' · 100% mapped');
    const rotCol = DATA.avgSystemRot >= 50 ? 'var(--error)' : (DATA.avgSystemRot >= 30 ? 'var(--warning)' : 'var(--success)');
    rotPill.innerHTML = '<span class="text-[var(--muted-foreground)]">Rot Index</span><b style="color:' + rotCol + '">' + DATA.avgSystemRot + '/100</b><span class="text-[var(--muted-foreground)]">· ' + DATA.totalMonoliths + ' monoliths · ' + DATA.totalDeadCode + ' dead_code</span>';

    // ─── LEVEL 1: BUILDING STACK WRAPPED BY SOFTWARE FACTORY ───
    const W = 1320, H = 760;

    const L1_POS = {
      // FLOOR 01: ENTRY & EXTERNAL BRIDGES (y = 94)
      ext_browser: { x: 222, y: 94, w: 300, h: 48, type: 'ext' },
      ext_web:     { x: 658, y: 94, w: 432, h: 48, type: 'ext' },
      ext_anki:    { x: 1094, y: 94, w: 280, h: 48, type: 'ext' },

      // FLOOR 02: BRAIN ENGINES (y = 216 — Heavy Core Machinery)
      eng_jp:      { x: 204, y: 216, w: 304, h: 98, type: 'engine' },
      eng_3d:      { x: 516, y: 216, w: 264, h: 92, type: 'engine' },
      eng_auto:    { x: 822, y: 216, w: 294, h: 98, type: 'engine' },
      eng_anki:    { x: 1126, y: 216, w: 256, h: 90, type: 'engine' },

      // FLOOR 03: UTILITIES (y = 354 — Reusable Primitives powered by Engines)
      util_dict:   { x: 148, y: 354, w: 194, h: 80, type: 'utility' },
      util_player: { x: 358, y: 354, w: 198, h: 80, type: 'utility' },
      util_social: { x: 574, y: 354, w: 204, h: 80, type: 'utility' },
      util_cards:  { x: 786, y: 354, w: 190, h: 80, type: 'utility' },
      util_anki:   { x: 988, y: 354, w: 186, h: 80, type: 'utility' },
      util_legacy: { x: 1178, y: 354, w: 164, h: 72, type: 'utility' },

      // FLOOR 04: FEATURES (y = 478 — User-Facing Surfaces trickling out of Utilities)
      feat_skip:     { x: 152, y: 478, w: 184, h: 64, type: 'feature' },
      feat_arena:    { x: 354, y: 478, w: 188, h: 64, type: 'feature' },
      feat_profile:  { x: 556, y: 478, w: 188, h: 64, type: 'feature' },
      feat_games:    { x: 758, y: 478, w: 188, h: 64, type: 'feature' },
      feat_autoheal: { x: 964, y: 478, w: 196, h: 64, type: 'feature' },
      feat_studio:   { x: 1168, y: 478, w: 180, h: 64, type: 'feature' },

      // FLOOR 05: DATABASES & PERSISTENT STORAGE (y = 638 — Foundation Cylinders)
      db_media:    { x: 184, y: 638, w: 244, h: 92, type: 'db' },
      db_dicts:    { x: 438, y: 638, w: 224, h: 88, type: 'db' },
      db_user:     { x: 682, y: 638, w: 222, h: 88, type: 'db' },
      db_yt_pipe:  { x: 916, y: 638, w: 202, h: 82, type: 'db' },
      db_anki:     { x: 1138, y: 638, w: 202, h: 82, type: 'db' },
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

    function renderL1() {
      const focus = hoverId;
      const nb = focus ? l1Neighbors(focus) : null;

      const defs = \`
        <defs>
          <marker id="m-http" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--chart-1)"/></marker>
          <marker id="m-io" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--success)"/></marker>
          <marker id="m-rpc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--chart-2)"/></marker>
          <marker id="m-call" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--warning)"/></marker>
        </defs>\`;

      // OUTER BUILDING PERIMETER: SOFTWARE FACTORY WRAPPING EVERYTHING!
      const facStats = (DATA.factory.loc / 1000).toFixed(1) + 'kL · ' + DATA.factory.rustFiles.length + ' scripts · ' + (DATA.corpusCues ? Math.round(DATA.corpusCues / 1000) + 'k JP cues' : '') + (DATA.evalGoldens ? ' · ' + DATA.evalGoldens + ' goldens' : '');
      const factoryFrame = \`
        <g>
          <rect x="14" y="10" width="\${W - 28}" height="\${H - 20}" rx="16" fill="none" stroke="var(--success)" stroke-opacity="0.48" stroke-width="1.8" stroke-dasharray="8 6" />
          <g class="bp-node" data-l1="sys_factory" data-open="sys_factory">
            <rect x="28" y="18" width="\${W - 56}" height="28" rx="8" fill="color-mix(in srgb, var(--success) 10%, var(--card))" stroke="var(--success)" stroke-opacity="0.55" stroke-width="1.2" />
            <text x="42" y="36" font-size="11.5" font-weight="800" letter-spacing="0.06em" fill="var(--success)" font-family="ui-monospace, monospace">SOFTWARE FACTORY (ENVELOPE) — 94 Checks · tsc · clippy · Goldens · Sandbox · 354k-Cue JP Eval</text>
            <text x="\${W - 42}" y="36" text-anchor="end" font-size="11" font-weight="700" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">\${facStats} · click to inspect →</text>
          </g>
        </g>\`;

      // Floor separator guides inside the building
      const bands = \`
        <g opacity="0.62">
          <text x="34" y="64" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">01 · ENTRY &amp; EXTERNAL BRIDGES</text>
          <line x1="34" y1="132" x2="\${W - 34}" y2="132" stroke="var(--border)" stroke-dasharray="3 5" />
          <text x="34" y="152" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--warning)" font-family="ui-monospace, monospace">02 · BRAIN ENGINES (CORE MACHINERY — POWERING UTILITIES &amp; FEATURES)</text>
          <line x1="34" y1="282" x2="\${W - 34}" y2="282" stroke="var(--border)" stroke-dasharray="3 5" />
          <text x="34" y="302" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--chart-1)" font-family="ui-monospace, monospace">03 · UTILITIES (REUSABLE APP PRIMITIVES)</text>
          <line x1="34" y1="414" x2="\${W - 34}" y2="414" stroke="var(--border)" stroke-dasharray="3 5" />
          <text x="34" y="434" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--foreground)" font-family="ui-monospace, monospace">04 · FEATURES (TRICKLING DOWN TO USER-FACING SURFACES)</text>
          <line x1="34" y1="534" x2="\${W - 34}" y2="534" stroke="var(--border)" stroke-dasharray="3 5" />
          <text x="34" y="556" font-size="10.5" font-weight="800" letter-spacing="0.09em" fill="var(--success)" font-family="ui-monospace, monospace">05 · DATABASES &amp; PERSISTENT STORAGE (FOUNDATION)</text>
        </g>\`;

      // Directional flow edges (paths behind nodes, active hover pills rendered on top with zero overlap!)
      const edgePaths = [];
      const placedPills = [];
      const edgeLabels = [];
      for (const fl of DATA.l1Flows) {
        const a = L1_POS[fl.from], b = L1_POS[fl.to];
        if (!a || !b) continue;
        const hot = focus && (fl.from === focus || fl.to === focus);
        const dim = focus && !hot;
        const col = FLOW_COL[fl.kind] || 'var(--chart-1)';

        const down = b.y >= a.y;
        const x1 = a.x, x2 = b.x;
        const y1 = a.y + (down ? a.h / 2 : -a.h / 2);
        const y2 = b.y + (down ? -b.h / 2 : b.h / 2);
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const d = \`M \${x1} \${y1} Q \${mx} \${my} \${x2} \${y2}\`;
        const lx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
        let ly = 0.25 * y1 + 0.5 * my + 0.25 * y2;

        edgePaths.push(\`
          <g class="bp-edge \${dim ? 'dim' : ''}">
            <path d="\${d}" fill="none" stroke="\${col}" stroke-width="\${hot ? 2.5 : 1.3}"
                  stroke-opacity="\${hot ? 0.95 : 0.28}"
                  stroke-dasharray="\${hot ? '8 6' : (fl.kind === 'rpc' ? '5 4' : 'none')}"
                  class="\${hot ? 'flow-anim' : ''}"
                  marker-end="url(#m-\${fl.kind})" />
          </g>\`);
        if (hot) {
          const pw = fl.label.length * 6.9 + 16;
          for (const prev of placedPills) {
            if (Math.abs(lx - prev.x) < (pw + prev.w) / 2 + 6 && Math.abs(ly - prev.y) < 22) {
              ly = prev.y + 23;
            }
          }
          placedPills.push({ x: lx, y: ly, w: pw });
          edgeLabels.push(\`
            <g pointer-events="none">
              <rect x="\${lx - pw / 2}" y="\${ly - 10}" width="\${pw}" height="20" rx="5" fill="var(--card)" stroke="\${col}" stroke-width="1.3" />
              <text x="\${lx}" y="\${ly + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="\${col}" font-family="ui-monospace, monospace">\${fl.label}</text>
            </g>\`);
        }
      }
      const edgesSvg = edgePaths.join('');
      const labelsSvg = edgeLabels.join('');

      // Floor 01: External Bridge pills
      const extSvg = DATA.externals.map(e => {
        const p = L1_POS[e.id];
        const dim = nb && !nb.has(e.id);
        return \`
          <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${e.id}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
            <rect width="\${p.w}" height="\${p.h}" rx="24" fill="var(--card)" stroke="var(--border)" stroke-width="1.5" />
            <text x="\${p.w / 2}" y="20" text-anchor="middle" font-size="12.5" font-weight="700" fill="var(--foreground)">\${e.name}</text>
            <text x="\${p.w / 2}" y="36" text-anchor="middle" font-size="11" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">\${e.sub}</text>
          </g>\`;
      }).join('');

      // Floors 02 (Engines), 03 (Utilities), 04 (Features)
      const sysSvg = DATA.systems.map(s => {
        const p = L1_POS[s.id];
        if (!p) return '';
        const col = HEALTH_COL[s.health];
        const dim = (nb && !nb.has(s.id)) || (rotXray && s.health === 'healthy');
        const fill = rotXray && s.health !== 'healthy'
          ? \`color-mix(in srgb, \${col} 18%, var(--card))\`
          : 'var(--card)';
        const rotLabel = s.health === 'rot' ? ('ROT ' + s.rotScore) : (s.health === 'pressure' ? ('PRESSURE ' + s.rotScore) : 'CLEAN');
        const filesCnt = s.uiFiles.length + s.rustFiles.length;

        if (s.layer === 'engine') {
          const locStr = (s.loc / 1000).toFixed(1) + 'kL';
          return \`
            <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${s.id}" data-open="\${s.id}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
              <rect width="\${p.w}" height="\${p.h}" rx="12" fill="\${fill}" stroke="\${col}" stroke-width="2.2" />
              <rect width="\${p.w}" height="5" rx="2.5" fill="\${col}" />
              <text x="14" y="28" font-size="15" font-weight="800" fill="var(--foreground)">\${s.name}</text>
              <text x="14" y="47" font-size="11" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(0, 2).join('·').trim()}</text>
              <text x="14" y="63" font-size="11" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(2).join('·').trim()}</text>
              <text x="14" y="\${p.h - 11}" font-size="11" font-family="ui-monospace, monospace" fill="var(--muted-foreground)">\${locStr} · \${filesCnt} files</text>
              <text x="\${p.w - 12}" y="\${p.h - 11}" text-anchor="end" font-size="11" font-weight="700" font-family="ui-monospace, monospace" fill="\${col}">\${rotLabel}</text>
            </g>\`;
        }

        if (s.layer === 'utility') {
          const locStr = (s.loc / 1000).toFixed(1) + 'kL';
          const shortTag = s.tagline.split('·').slice(0, 2).join('·').trim();
          return \`
            <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${s.id}" data-open="\${s.id}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
              <rect width="\${p.w}" height="\${p.h}" rx="10" fill="\${fill}" stroke="\${col}" stroke-width="1.6" />
              <rect width="\${p.w}" height="4" rx="2" fill="\${col}" />
              <text x="12" y="26" font-size="13.5" font-weight="800" fill="var(--foreground)">\${s.name}</text>
              <text x="12" y="44" font-size="10.5" fill="var(--muted-foreground)">\${shortTag}</text>
              <text x="12" y="\${p.h - 10}" font-size="10.5" font-family="ui-monospace, monospace" fill="var(--muted-foreground)">\${locStr} · \${filesCnt}f</text>
              <text x="\${p.w - 10}" y="\${p.h - 10}" text-anchor="end" font-size="10.5" font-weight="700" font-family="ui-monospace, monospace" fill="\${col}">\${rotLabel}</text>
            </g>\`;
        }

        // Feature pill (Floor 04)
        const fSub = s.tagline.split('·').slice(0, 2).join('·').trim();
        const via = s.poweredBy.length ? ('via ' + s.poweredBy.length + ' util/eng') : (filesCnt + ' dedicated');
        return \`
          <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${s.id}" data-open="\${s.id}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
            <rect width="\${p.w}" height="\${p.h}" rx="10" fill="\${fill}" stroke="var(--border)" stroke-width="1.4" />
            <rect width="4" height="\${p.h}" rx="2" fill="\${col}" />
            <text x="14" y="23" font-size="13" font-weight="700" fill="var(--foreground)">\${s.name}</text>
            <text x="14" y="40" font-size="10.5" fill="var(--muted-foreground)">\${fSub}</text>
            <text x="14" y="55" font-size="10" font-family="ui-monospace, monospace" fill="var(--muted-foreground)">\${via}</text>
          </g>\`;
      }).join('');

      // Floor 05: Real Database Cylinder nodes
      const dbSvg = DATA.databases.map(d => {
        const p = L1_POS[d.id];
        const dim = nb && !nb.has(d.id);
        const cy = cylinderPath(p.x, p.y, p.w, p.h);
        const col = d.id === 'db_anki' ? 'var(--chart-2)' : 'var(--success)';
        return \`
          <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${d.id}" data-open="\${d.id}">
            <path d="\${cy.body}" fill="var(--card)" stroke="\${col}" stroke-width="1.8" />
            <ellipse cx="\${cy.topCx}" cy="\${cy.topCy}" rx="\${cy.rx}" ry="\${cy.ry}" fill="color-mix(in srgb, \${col} 18%, var(--card))" stroke="\${col}" stroke-width="1.8" />
            <text x="\${p.x}" y="\${p.y}" text-anchor="middle" font-size="13" font-weight="800" fill="var(--foreground)">\${d.name}</text>
            <text x="\${p.x}" y="\${p.y + 18}" text-anchor="middle" font-size="11" font-family="ui-monospace, monospace" fill="\${col}" font-weight="700">\${d.sizeLabel}</text>
            <text x="\${p.x}" y="\${p.y + 33}" text-anchor="middle" font-size="10.5" fill="var(--muted-foreground)">\${d.kind}</text>
          </g>\`;
      }).join('');

      svg.setAttribute('viewBox', \`0 0 \${W} \${H}\`);
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.innerHTML = defs + factoryFrame + bands + edgesSvg + extSvg + sysSvg + dbSvg + labelsSvg;

      svg.querySelectorAll('[data-l1]').forEach(el => {
        const id = el.dataset.l1;
        el.addEventListener('mouseenter', () => { hoverId = id; renderL1(); updateL1Readout(id); });
        el.addEventListener('mouseleave', () => { hoverId = null; renderL1(); updateL1Readout(null); });
        if (el.dataset.open) {
          el.addEventListener('click', () => openLevel2(el.dataset.open));
        }
      });
    }

    function updateL1Readout(id) {
      if (!id) {
        readout.innerHTML = \`
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span class="font-semibold">Click Software Factory, any Engine / Utility / Feature, or Database to zoom inside</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--chart-1)"></span>HTTP</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--warning)"></span>Engine → Util → Feature</span>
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
      return \`
        <div class="p-3 rounded-lg bg-[var(--card)] border border-[var(--border)] space-y-1.5" style="border-left: 4px solid \${col}">
          <div class="flex items-start justify-between gap-2">
            <span class="text-xs font-bold text-[var(--foreground)]">\${f.role}</span>
            <span class="text-xs font-mono text-[var(--muted-foreground)] shrink-0">\${f.loc.toLocaleString()} L</span>
          </div>
          <div class="text-xs font-mono text-[var(--muted-foreground)] break-all">\${f.file}</div>
          <div class="flex items-center justify-between gap-2 pt-0.5 text-xs font-mono">
            <span style="color:\${col}" class="font-semibold">\${badge}</span>
            <span class="text-[var(--muted-foreground)]">rot \${f.rot}/100</span>
          </div>
        </div>\`;
    }

    function openLevel2(id) {
      activeL2 = id;
      backBtn.classList.remove('hidden');
      stageL1.classList.add('hidden');
      stageL2.classList.remove('hidden');

      if (sysMap.has(id)) {
        const s = sysMap.get(id);
        const col = HEALTH_COL[s.health];
        const layerBadge = s.layer.toUpperCase();
        hdrTitle.textContent = s.name + ' — ' + layerBadge + ' Blueprint';
        const linkedDbs = s.dbs.map(did => dbMap.get(did)).filter(Boolean);
        const relatedFlows = DATA.l1Flows.filter(fl => fl.from === id || fl.to === id);
        const parents = (s.poweredBy || []).map(pid => sysMap.get(pid)).filter(Boolean);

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

            \${parents.length ? \`
              <div class="space-y-2">
                <h3 class="text-xs font-bold uppercase tracking-wider font-mono text-[var(--warning)]">Powered By (Click to Inspect Upstream Engine / Utility)</h3>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  \${parents.map(p => \`
                    <button type="button" data-jump-sys="\${p.id}" class="text-left p-3 rounded-lg bg-[var(--card)] border border-[var(--border)] hover:border-[var(--primary)] space-y-1">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-xs font-bold">\${p.name}</span>
                        <span class="text-xs font-mono" style="color:\${HEALTH_COL[p.health]}">\${(p.loc / 1000).toFixed(1)}kL · ROT \${p.rotScore}</span>
                      </div>
                      <div class="text-xs text-[var(--muted-foreground)]">\${p.tagline}</div>
                    </button>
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
                \${s.uiFiles.length ? s.uiFiles.map(renderFileCard).join('') : '<div class="p-4 rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--muted-foreground)]">' + (parents.length ? 'UI rendered via upstream Utilities listed above.' : 'Backend / CLI only — no dedicated browser UI files.') + '</div>'}
              </section>

              <section class="space-y-2.5">
                <div class="flex items-center justify-between pb-1.5 border-b border-[var(--border)]">
                  <h3 class="text-xs font-bold uppercase tracking-wider font-mono" style="color:var(--warning)">2. What Thinks (Rust / Logic)</h3>
                  <span class="text-xs font-mono text-[var(--muted-foreground)]">\${s.rustFiles.length} files</span>
                </div>
                \${s.rustFiles.length ? s.rustFiles.map(renderFileCard).join('') : '<div class="p-4 rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--muted-foreground)]">' + (parents.length ? 'Logic powered by upstream Engines listed above.' : 'Pure browser UI layer.') + '</div>'}
              </section>

              <section class="space-y-2.5">
                <div class="flex items-center justify-between pb-1.5 border-b border-[var(--border)]">
                  <h3 class="text-xs font-bold uppercase tracking-wider font-mono" style="color:var(--success)">3. Where It Lives (Databases)</h3>
                  <span class="text-xs font-mono text-[var(--muted-foreground)]">\${linkedDbs.length} stores</span>
                </div>
                \${linkedDbs.length ? linkedDbs.map(d => \`
                  <button type="button" data-jump-db="\${d.id}" class="w-full text-left p-3.5 rounded-lg bg-[var(--card)] border border-[var(--border)] hover:border-[var(--primary)] space-y-2" style="border-left:4px solid var(--success)">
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
        stageL2.querySelectorAll('[data-jump-sys]').forEach(b => { b.onclick = () => openLevel2(b.dataset.jumpSys); });
        readout.innerHTML = '<div class="flex items-center justify-between text-xs"><span class="text-[var(--muted-foreground)]">Left bar shows per-file Structural Rot (LOC monoliths, .unwrap() density, dead_code, missing tests)</span><span class="font-mono text-[var(--muted-foreground)]">Press Esc to return</span></div>';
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
              <h3 class="text-xs font-bold uppercase tracking-wider font-mono text-[var(--muted-foreground)]">Engines, Utilities &amp; Features Using This Store (\${writers.length})</h3>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                \${writers.map(s => \`
                  <button type="button" data-jump-sys="\${s.id}" class="text-left p-3.5 rounded-xl bg-[var(--card)] border border-[var(--border)] hover:border-[var(--primary)] space-y-1">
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
      hdrTitle.textContent = 'Sango Building Stack';
      stageL2.classList.add('hidden');
      stageL1.classList.remove('hidden');
      renderL1();
      updateL1Readout(null);
    }

    backBtn.onclick = closeLevel2;
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && activeL2) closeLevel2(); });
    document.getElementById('btn-rot-mode').onclick = e => {
      rotXray = !rotXray;
      e.target.textContent = rotXray ? 'Rot X-Ray: On' : 'Rot X-Ray: Off';
      e.target.className = rotXray
        ? 'px-2.5 py-1 rounded-md border border-[var(--error)] bg-[var(--error)] text-white font-semibold'
        : 'px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] font-medium';
      if (!activeL2) renderL1();
    };

    renderL1();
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
console.log(`[sango-chart] Generated Building-Stack blueprint -> ${outPath}`);
console.log(`  Files: ${allDiskFiles.length} | LOC: ${totalLoc} | Cues: ${corpusCues} | Rot Index: ${avgSystemRot}/100 | Monoliths: ${totalMonoliths} | dead_code: ${totalDeadCode} | Dead #ids: ${legacyIds.size} | Unmapped: ${unmappedFiles.length}`);
if (unmappedFiles.length) console.log('  Unmapped:', unmappedFiles.join(', '));
