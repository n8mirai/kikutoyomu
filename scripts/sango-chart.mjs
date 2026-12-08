#!/usr/bin/env node
/**
 * Sango 2-Level Zoomable Architecture Blueprint & Structural Rot Tracker (`scripts/sango-chart.mjs`)
 * Zero external dependencies.
 *   Level 1: 10,000-ft Product Systems (sized by importance) + Real Databases (cylinders with live disk sizes) + External Bridges
 *   Level 2: Click any System or Database to zoom inside its UI -> Rust -> Storage internal wiring & Structural Rot breakdown.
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

  // Principled Structural Rot Score (0-100): measures REAL rot/pressure, NOT file age!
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

const systems = semantics.systems.map(sys => {
  const enrichFile = item => {
    mappedFiles.add(item.file);
    const m = fileMetrics.get(item.file) || { rel: item.file, loc: 0, ageDays: 0, unwraps: 0, dead: 0, tests: 0, orphans: 0, rot: 0, reasons: [] };
    return { ...item, ...m };
  };
  const uiFiles = (sys.uiFiles || []).map(enrichFile);
  const rustFiles = (sys.rustFiles || []).map(enrichFile);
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
  if (sys.forceRotFloor) rotScore = Math.max(rotScore, sys.forceRotFloor);

  const health = rotScore >= 58 ? 'rot' : (rotScore >= 32 ? 'pressure' : 'healthy');
  return {
    id: sys.id,
    name: sys.name,
    tagline: sys.tagline,
    importance: sys.importance,
    what: sys.what,
    uiFiles,
    rustFiles,
    dbs: sys.dbs || [],
    loc,
    tests,
    unwraps,
    dead,
    orphans,
    monoliths,
    rotScore,
    health,
  };
});

const databases = semantics.databases.map(db => {
  let diskBytes = 0;
  for (const p of (db.scanPaths || [])) diskBytes += dirSizeBytes(p);
  const sizeLabel = db.staticSizeNote
    ? db.staticSizeNote
    : (diskBytes > 0 ? fmtBytes(diskBytes) + ' on disk' : 'Live');
  return { ...db, diskBytes, sizeLabel };
});

const ignoreUnmapped = new Set(['src/ui/head.html', 'src/ui/tail.html']);
const unmappedFiles = allDiskFiles.filter(f => !mappedFiles.has(f) && !ignoreUnmapped.has(f));
const totalLoc = [...fileMetrics.values()].reduce((a, m) => a + m.loc, 0);
const totalMonoliths = [...fileMetrics.values()].filter(m => m.loc >= 4500).length;
const totalDeadCode = [...fileMetrics.values()].reduce((a, m) => a + m.dead, 0);
const totalUnwraps = [...fileMetrics.values()].reduce((a, m) => a + m.unwraps, 0);
const avgSystemRot = Math.round(systems.reduce((a, s) => a + s.rotScore, 0) / systems.length);

const payload = {
  generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z',
  totalFiles: allDiskFiles.length,
  totalLoc,
  totalMonoliths,
  totalDeadCode,
  totalUnwraps,
  orphanedIdTotal: legacyIds.size,
  avgSystemRot,
  unmappedFiles,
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
  <title>Sango — 2-Level Architecture Blueprint &amp; Rot Tracker</title>
  <script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { height: 100%; overflow: hidden; }
    .bp-node { cursor: pointer; transition: opacity 150ms ease, transform 150ms ease; }
    .bp-node.dim { opacity: 0.18; }
    .bp-edge { transition: opacity 150ms ease; }
    .bp-edge.dim { opacity: 0.08; }
    @keyframes flowDash { to { stroke-dashoffset: -28; } }
    .flow-anim { animation: flowDash 1.4s linear infinite; }
  </style>
</head>
<body class="bg-[var(--background)] text-[var(--foreground)] antialiased m-0 p-0 flex flex-col h-screen">
  <!-- SLIM TOP BAR -->
  <header class="flex-none flex flex-wrap items-center justify-between gap-2.5 px-4 py-2 border-b border-[var(--border)] bg-[var(--card)] text-xs">
    <div class="flex items-center gap-2.5 min-w-0">
      <button id="back-btn" class="hidden px-2.5 py-1 rounded-md border border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] font-semibold">← System Map</button>
      <span id="hdr-title" class="font-bold text-sm tracking-tight">Sango System Blueprint</span>
      <span id="hdr-meta" class="font-mono text-[var(--muted-foreground)] hidden md:inline"></span>
    </div>
    <div class="flex items-center gap-2 flex-wrap">
      <div id="rot-pill" class="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] font-mono flex items-center gap-2"></div>
      <button id="btn-rot-mode" class="px-2.5 py-1 rounded-md border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] font-medium">Rot X-Ray: Off</button>
    </div>
  </header>

  <!-- MAIN STAGE: LEVEL 1 SVG BLUEPRINT OR LEVEL 2 DRILL-DOWN -->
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

    const sysMap = new Map(DATA.systems.map(s => [s.id, s]));
    const dbMap = new Map(DATA.databases.map(d => [d.id, d]));
    const extMap = new Map(DATA.externals.map(e => [e.id, e]));

    let activeL2 = null; // null = Level 1 System Map; system/db id = Level 2 drill-in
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

    hdrMeta.textContent = (DATA.totalLoc / 1000).toFixed(1) + 'k LOC · ' + DATA.totalFiles + ' files · ' + DATA.orphanedIdTotal + ' dead #id' + (DATA.unmappedFiles.length ? ' · +' + DATA.unmappedFiles.length + ' unmapped' : ' · 100% mapped');
    const rotCol = DATA.avgSystemRot >= 50 ? 'var(--error)' : (DATA.avgSystemRot >= 30 ? 'var(--warning)' : 'var(--success)');
    rotPill.innerHTML = '<span class="text-[var(--muted-foreground)]">Rot Index</span><b style="color:' + rotCol + '">' + DATA.avgSystemRot + '/100</b><span class="text-[var(--muted-foreground)]">· ' + DATA.totalMonoliths + ' monoliths · ' + DATA.totalDeadCode + ' dead_code</span>';

    // ─── LEVEL 1: PROPORTIONAL 3-STRATUM SYSTEM BLUEPRINT ───
    // Fixed logical coordinate space (1260 x 650) with SVG preserveAspectRatio="xMidYMid meet"
    // so it fills 100% of desktop & side-pane cleanly at razor-sharp readability!
    const W = 1260, H = 640;

    // Hand-tuned balanced positions with PROPORTIONAL WIDTH & HEIGHT reflecting real system importance!
    const L1_POS = {
      // STRATUM 1: ENTRY & EXTERNAL WORLD (y ~ 56)
      ext_browser: { x: 205, y: 56, w: 300, h: 52, type: 'ext' },
      ext_web:     { x: 644, y: 56, w: 432, h: 52, type: 'ext' },
      ext_anki:    { x: 1066, y: 56, w: 280, h: 52, type: 'ext' },

      // STRATUM 2: CORE PRODUCT SYSTEMS (y ~ 244 — BIGGER BOXES = CORE PILLARS!)
      sys_watch:   { x: 140, y: 244, w: 236, h: 118, type: 'sys' },
      sys_brain:   { x: 398, y: 244, w: 236, h: 118, type: 'sys' },
      sys_social:  { x: 652, y: 244, w: 228, h: 112, type: 'sys' },
      sys_engine:  { x: 898, y: 244, w: 220, h: 108, type: 'sys' },
      sys_anki:    { x: 1134, y: 244, w: 204, h: 98, type: 'sys' },

      // Secondary flank wings sitting cleanly in unobstructed lanes below main row
      sys_factory: { x: 286, y: 386, w: 204, h: 76, type: 'sys' },
      sys_legacy:  { x: 786, y: 386, w: 204, h: 76, type: 'sys' },

      // STRATUM 3: REAL DATABASES & STORAGE CYLINDERS (y ~ 538 — scaled by storage gravity!)
      db_media:    { x: 160, y: 538, w: 248, h: 98, type: 'db' },
      db_dicts:    { x: 426, y: 538, w: 232, h: 92, type: 'db' },
      db_user:     { x: 676, y: 538, w: 224, h: 90, type: 'db' },
      db_yt_pipe:  { x: 912, y: 538, w: 196, h: 82, type: 'db' },
      db_anki:     { x: 1134, y: 538, w: 196, h: 82, type: 'db' },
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
      const rx = w / 2, ry = 11;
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

      // Subtle architectural stratum guide bands
      const bands = \`
        <g opacity="0.55">
          <text x="20" y="22" font-size="11.5" font-weight="800" letter-spacing="0.08em" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">01 · ENTRY &amp; EXTERNAL BRIDGES</text>
          <line x1="20" y1="112" x2="\${W - 20}" y2="112" stroke="var(--border)" stroke-dasharray="4 5" />
          <text x="20" y="136" font-size="11.5" font-weight="800" letter-spacing="0.08em" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">02 · SANGO CORE SYSTEMS (SIZE = IMPORTANCE · CLICK ANY SYSTEM TO OPEN INSIDE)</text>
          <line x1="20" y1="444" x2="\${W - 20}" y2="444" stroke="var(--border)" stroke-dasharray="4 5" />
          <text x="20" y="468" font-size="11.5" font-weight="800" letter-spacing="0.08em" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">03 · DATABASES &amp; PERSISTENT STORAGE</text>
        </g>\`;

      // Directional data-flow edges (paths behind nodes, active hover pills rendered on top!)
      const edgePaths = [];
      const edgeLabels = [];
      for (const fl of DATA.l1Flows) {
        const a = L1_POS[fl.from], b = L1_POS[fl.to];
        if (!a || !b) continue;
        const hot = focus && (fl.from === focus || fl.to === focus);
        const dim = focus && !hot;
        const col = FLOW_COL[fl.kind] || 'var(--chart-1)';

        let x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y;
        const isHoriz = Math.abs(a.y - b.y) < 30;
        if (isHoriz) {
          // Route horizontal system-to-system calls over the top edges so arrows & hover pills never collide with boxes
          const dir = b.x > a.x ? 1 : -1;
          x1 = a.x + dir * (a.w * 0.24);
          x2 = b.x - dir * (b.w * 0.24);
          y1 = a.y - a.h / 2;
          y2 = b.y - b.h / 2;
        } else {
          const down = b.y > a.y;
          y1 = a.y + (down ? a.h / 2 : -a.h / 2);
          y2 = b.y + (down ? -b.h / 2 : b.h / 2);
        }
        const mx = (x1 + x2) / 2;
        const archLift = Math.abs(x2 - x1) > 340 ? 72 : 38;
        const my = isHoriz ? (Math.min(y1, y2) - archLift) : ((y1 + y2) / 2);
        const d = \`M \${x1} \${y1} Q \${mx} \${my} \${x2} \${y2}\`;
        // Exact quadratic Bezier midpoint (t = 0.5) so hover pills sit squarely on the curve
        const lx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
        const ly = 0.25 * y1 + 0.5 * my + 0.25 * y2;

        edgePaths.push(\`
          <g class="bp-edge \${dim ? 'dim' : ''}">
            <path d="\${d}" fill="none" stroke="\${col}" stroke-width="\${hot ? 2.6 : 1.5}"
                  stroke-opacity="\${hot ? 0.95 : 0.42}"
                  stroke-dasharray="\${hot ? '8 6' : (fl.kind === 'rpc' ? '5 4' : 'none')}"
                  class="\${hot ? 'flow-anim' : ''}"
                  marker-end="url(#m-\${fl.kind})" />
          </g>\`);
        if (hot) {
          const pw = fl.label.length * 7.2 + 16;
          edgeLabels.push(\`
            <g pointer-events="none">
              <rect x="\${lx - pw / 2}" y="\${ly - 10}" width="\${pw}" height="20" rx="5" fill="var(--card)" stroke="\${col}" stroke-width="1.3" />
              <text x="\${lx}" y="\${ly + 4}" text-anchor="middle" font-size="11.5" font-weight="700" fill="\${col}" font-family="ui-monospace, monospace">\${fl.label}</text>
            </g>\`);
        }
      }
      const edgesSvg = edgePaths.join('');
      const labelsSvg = edgeLabels.join('');

      // External bridge nodes
      const extSvg = DATA.externals.map(e => {
        const p = L1_POS[e.id];
        const dim = nb && !nb.has(e.id);
        return \`
          <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${e.id}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
            <rect width="\${p.w}" height="\${p.h}" rx="26" fill="var(--card)" stroke="var(--border)" stroke-width="1.6" />
            <text x="\${p.w / 2}" y="22" text-anchor="middle" font-size="13" font-weight="700" fill="var(--foreground)">\${e.name}</text>
            <text x="\${p.w / 2}" y="39" text-anchor="middle" font-size="11.5" fill="var(--muted-foreground)" font-family="ui-monospace, monospace">\${e.sub}</text>
          </g>\`;
      }).join('');

      // Core Product System nodes (sized by importance + live Rot badge!)
      const sysSvg = DATA.systems.map(s => {
        const p = L1_POS[s.id];
        const col = HEALTH_COL[s.health];
        const dim = (nb && !nb.has(s.id)) || (rotXray && s.health === 'healthy');
        const isSmall = p.h <= 80;
        const fill = rotXray && s.health !== 'healthy'
          ? \`color-mix(in srgb, \${col} 16%, var(--card))\`
          : 'var(--card)';
        const rotLabel = s.health === 'rot' ? ('ROT ' + s.rotScore) : (s.health === 'pressure' ? ('PRESSURE ' + s.rotScore) : 'CLEAN');
        const locStr = (s.loc / 1000).toFixed(1) + 'kL';
        const filesCnt = s.uiFiles.length + s.rustFiles.length;
        return \`
          <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${s.id}" data-open="\${s.id}" transform="translate(\${p.x - p.w / 2}, \${p.y - p.h / 2})">
            <rect width="\${p.w}" height="\${p.h}" rx="12" fill="\${fill}" stroke="\${col}" stroke-width="\${s.importance >= 0.9 ? 2.4 : 1.7}" />
            <rect width="\${p.w}" height="5" rx="2.5" fill="\${col}" />
            <text x="14" y="\${isSmall ? 26 : 30}" font-size="\${s.importance >= 0.9 ? 15.5 : 13.5}" font-weight="800" fill="var(--foreground)">\${s.name}</text>
            \${!isSmall ? \`
              <text x="14" y="49" font-size="11.5" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(0, 2).join('·').trim()}</text>
              <text x="14" y="65" font-size="11.5" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(2).join('·').trim()}</text>
            \` : \`
              <text x="14" y="44" font-size="11.5" fill="var(--muted-foreground)">\${s.tagline.split('·').slice(0, 2).join('·').trim()}</text>
            \`}
            <text x="14" y="\${p.h - 11}" font-size="11.5" font-family="ui-monospace, monospace" fill="var(--muted-foreground)">\${locStr} · \${filesCnt} files</text>
            <text x="\${p.w - 12}" y="\${p.h - 11}" text-anchor="end" font-size="11.5" font-weight="700" font-family="ui-monospace, monospace" fill="\${col}">\${rotLabel}</text>
          </g>\`;
      }).join('');

      // Real Database Cylinder nodes!
      const dbSvg = DATA.databases.map(d => {
        const p = L1_POS[d.id];
        const dim = nb && !nb.has(d.id);
        const cy = cylinderPath(p.x, p.y, p.w, p.h);
        const col = d.id === 'db_anki' ? 'var(--chart-2)' : 'var(--success)';
        return \`
          <g class="bp-node \${dim ? 'dim' : ''}" data-l1="\${d.id}" data-open="\${d.id}">
            <path d="\${cy.body}" fill="var(--card)" stroke="\${col}" stroke-width="1.8" />
            <ellipse cx="\${cy.topCx}" cy="\${cy.topCy}" rx="\${cy.rx}" ry="\${cy.ry}" fill="color-mix(in srgb, \${col} 18%, var(--card))" stroke="\${col}" stroke-width="1.8" />
            <text x="\${p.x}" y="\${p.y + 1}" text-anchor="middle" font-size="13.5" font-weight="800" fill="var(--foreground)">\${d.name}</text>
            <text x="\${p.x}" y="\${p.y + 19}" text-anchor="middle" font-size="11.5" font-family="ui-monospace, monospace" fill="\${col}" font-weight="700">\${d.sizeLabel}</text>
            <text x="\${p.x}" y="\${p.y + 34}" text-anchor="middle" font-size="11.5" fill="var(--muted-foreground)">\${d.kind}</text>
          </g>\`;
      }).join('');

      svg.setAttribute('viewBox', \`0 0 \${W} \${H}\`);
      svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      svg.innerHTML = defs + bands + edgesSvg + extSvg + sysSvg + dbSvg + labelsSvg;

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
              <span class="font-semibold">Click any System or Database cylinder to zoom inside its files &amp; rot breakdown</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--chart-1)"></span>HTTP</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--success)"></span>DB Read/Write</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--chart-2)"></span>RPC/Bridge</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--warning)"></span>Internal Call</span>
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

    // ─── LEVEL 2: DRILL-IN INTERNAL ARCHITECTURE (UI -> RUST ENGINE -> DATABASES) ───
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
        hdrTitle.textContent = s.name + ' — Internal Blueprint';
        const linkedDbs = s.dbs.map(did => dbMap.get(did)).filter(Boolean);
        const relatedFlows = DATA.l1Flows.filter(fl => fl.from === id || fl.to === id);

        stageL2.innerHTML = \`
          <div class="max-w-[1260px] mx-auto space-y-5">
            <!-- SYSTEM HEADER -->
            <div class="p-4 rounded-xl bg-[var(--card)] border border-[var(--border)] flex flex-wrap items-start justify-between gap-4" style="border-top: 4px solid \${col}">
              <div class="space-y-1 max-w-2xl">
                <div class="flex items-center gap-2.5 flex-wrap">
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
                  const peer = (sysMap.get(isOut ? fl.to : fl.from) || dbMap.get(isOut ? fl.to : fl.from) || extMap.get(isOut ? fl.to : fl.from))?.name || (isOut ? fl.to : fl.from);
                  return \`<span class="px-2 py-1 rounded border" style="border-color:color-mix(in srgb, \${fc} 45%, transparent);color:\${fc};background:color-mix(in srgb, \${fc} 12%, transparent)">\${isOut ? '→ ' : '← '}\${fl.label} (\${peer})</span>\`;
                }).join('')}
              </div>
            </div>

            <!-- 3-STAGE HORIZONTAL FLOW: WHAT YOU SEE -> WHAT THINKS -> WHERE IT LIVES -->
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
                \${s.rustFiles.map(renderFileCard).join('')}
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

        stageL2.querySelectorAll('[data-jump-db]').forEach(b => {
          b.onclick = () => openLevel2(b.dataset.jumpDb);
        });
        readout.innerHTML = '<div class="flex items-center justify-between text-xs"><span class="text-[var(--muted-foreground)]">Files sorted by role · left bar color shows per-file Structural Rot (LOC monoliths, .unwrap() density, dead_code, missing tests)</span><span class="font-mono text-[var(--muted-foreground)]">Press Esc to return</span></div>';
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
              <h3 class="text-xs font-bold uppercase tracking-wider font-mono text-[var(--muted-foreground)]">Systems Reading / Writing This Store (\${writers.length})</h3>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                \${writers.map(s => \`
                  <button type="button" data-jump-sys="\${s.id}" class="text-left p-3.5 rounded-xl bg-[var(--card)] border border-[var(--border)] hover:border-[var(--primary)] space-y-1">
                    <div class="flex items-center justify-between">
                      <span class="text-sm font-bold">\${s.name}</span>
                      <span class="text-xs font-mono" style="color:\${HEALTH_COL[s.health]}">ROT \${s.rotScore}</span>
                    </div>
                    <div class="text-xs text-[var(--muted-foreground)]">\${s.what}</div>
                  </button>
                \`).join('')}
              </div>
            </div>
          </div>\`;
        stageL2.querySelectorAll('[data-jump-sys]').forEach(b => {
          b.onclick = () => openLevel2(b.dataset.jumpSys);
        });
        readout.innerHTML = '<div class="flex items-center justify-between text-xs"><span class="text-[var(--muted-foreground)]">Click any connected System to inspect its UI + Rust code</span><span class="font-mono text-[var(--muted-foreground)]">Press Esc to return</span></div>';
      }
    }

    function closeLevel2() {
      activeL2 = null;
      backBtn.classList.add('hidden');
      hdrTitle.textContent = 'Sango System Blueprint';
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
console.log(`[sango-chart] Generated 2-level blueprint -> ${outPath}`);
console.log(`  Files: ${allDiskFiles.length} | LOC: ${totalLoc} | Rot Index: ${avgSystemRot}/100 | Monoliths: ${totalMonoliths} | dead_code: ${totalDeadCode} | Dead #ids: ${legacyIds.size} | Unmapped: ${unmappedFiles.length}`);
if (unmappedFiles.length) console.log('  Unmapped:', unmappedFiles.join(', '));
