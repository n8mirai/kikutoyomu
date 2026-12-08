#!/usr/bin/env node
/**
 * Sango Living Architecture Org Chart & Data-Flow Generator (`scripts/sango-chart.mjs`)
 * Zero external dependencies. Scans live git + static metrics and merges them with
 * `scripts/chart_semantics.json` to emit a self-contained interactive SVG Org Chart.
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

function walk(dir, depth = 0, out = []) {
  const abs = path.join(ROOT, dir);
  if (depth > 4 || !fs.existsSync(abs)) return out;
  for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'target') continue;
    const rel = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(rel, depth + 1, out);
    else if (/\.(rs|js|mjs|css|html|py)$/.test(ent.name)) out.push(rel.replace(/\\/g, '/'));
  }
  return out;
}

const allDiskFiles = [...walk('src'), ...walk('tools'), ...walk('scripts')].sort();
const legacyIdsPath = path.join(ROOT, 'scripts', 'verify', 'legacy_ids.json');
const legacyIds = new Set(fs.existsSync(legacyIdsPath) ? JSON.parse(fs.readFileSync(legacyIdsPath, 'utf8')) : []);
const nowSec = Math.floor(Date.now() / 1000);

function scanFile(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  const txt = fs.readFileSync(abs, 'utf8');
  const loc = txt.split('\n').length;
  let ageDays = 0;
  let lastRel = 'untracked';
  try {
    const tsStr = execSync(`git log -1 --format=%ct -- ${JSON.stringify(rel)}`, { cwd: ROOT, encoding: 'utf8' }).trim();
    if (tsStr) {
      ageDays = Number(Math.max(0, (nowSec - Number(tsStr)) / 86400).toFixed(1));
      lastRel = execSync(`git log -1 --format=%cr -- ${JSON.stringify(rel)}`, { cwd: ROOT, encoding: 'utf8' }).trim();
    }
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
  return { rel, loc, ageDays, lastRel, unwraps, dead, tests, orphans };
}

const fileMetrics = new Map();
for (const f of allDiskFiles) {
  const m = scanFile(f);
  if (m) fileMetrics.set(f, m);
}

const semantics = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'chart_semantics.json'), 'utf8'));
const mappedFiles = new Set();

function enrichNode(node) {
  const files = node.files || [];
  let loc = 0, tests = 0, unwraps = 0, dead = 0, orphans = 0;
  let minAge = 9999;
  let existingFiles = [];
  for (const f of files) {
    mappedFiles.add(f);
    const m = fileMetrics.get(f);
    if (!m) continue;
    existingFiles.push(f);
    loc += m.loc;
    tests += m.tests;
    unwraps += m.unwraps;
    dead += m.dead;
    orphans += m.orphans;
    if (m.ageDays < minAge) minAge = m.ageDays;
  }
  if (minAge === 9999) minAge = 0;

  // Principled sediment classification (age alone != dusty!)
  let strata = node.forceStrata || 'bedrock';
  if (!node.forceStrata) {
    if (orphans >= 5 || (dead >= 4 && tests === 0)) {
      strata = 'dusty';
    } else if (loc >= 5000 || unwraps >= 90) {
      strata = 'monolith';
    } else if (minAge <= 0.6 && (tests >= 2 || existingFiles.some(f => f.startsWith('scripts/') || f.includes('anki_rep') || f.includes('anki_tunnel') || f.includes('pipeline') || f.includes('media_db') || f.includes('knowledge')))) {
      strata = 'fresh';
    } else {
      strata = 'bedrock';
    }
  }

  const fmtLoc = loc >= 1000 ? `${(loc / 1000).toFixed(1)}kL` : `${loc}L`;
  const badges = [fmtLoc];
  if (orphans > 0) badges.push(`${orphans} dead #`);
  else if (unwraps >= 60) badges.push(`${unwraps} unw`);
  else if (dead >= 3) badges.push(`${dead} dead_code`);
  else if (tests > 0) badges.push(`${tests}t`);
  else badges.push(strata === 'dusty' ? `${minAge}d` : 'wired');

  return {
    id: node.id,
    name: node.name,
    deptName: node.deptName || '',
    files: existingFiles,
    sub: badges.join(' · '),
    loc,
    tests,
    unwraps,
    dead,
    orphans,
    ageDays: minAge,
    strata,
    what: node.what,
    inFlows: node.inFlows || [],
    outFlows: node.outFlows || [],
  };
}

const tree = {
  ...enrichNode(semantics.root),
  divisions: semantics.divisions.map(div => ({
    ...enrichNode(div),
    depts: div.depts.map(dept => ({
      ...enrichNode(dept),
      leaves: (dept.leaves || []).map(lf => enrichNode(lf)),
    })),
  })),
};

const ignoreUnmapped = new Set(['src/ui/head.html', 'src/ui/tail.html']);
const unmappedFiles = allDiskFiles.filter(f => !mappedFiles.has(f) && !ignoreUnmapped.has(f));
const totalLoc = [...fileMetrics.values()].reduce((a, m) => a + m.loc, 0);
const generatedAt = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z';

const payload = {
  generatedAt,
  totalFiles: allDiskFiles.length,
  totalLoc,
  orphanedIdTotal: legacyIds.size,
  unmappedFiles,
  org: tree,
  flows: semantics.flows,
};

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sango — Living Org Chart &amp; Data-Flow Map</title>
  <script src="https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js"></script>
  <style>
    * { box-sizing: border-box; }
    html, body { height: 100%; overflow: hidden; }
    #canvas-wrap { cursor: grab; user-select: none; touch-action: none; }
    #canvas-wrap.dragging { cursor: grabbing; }
    .org-node { cursor: pointer; transition: opacity 140ms ease; }
    .org-node.dim { opacity: 0.14; }
    .org-edge { transition: opacity 140ms ease; }
    .org-edge.dim { opacity: 0.07; }
    .dept-box { transition: opacity 140ms ease; }
    .dept-box.dim { opacity: 0.16; }
  </style>
</head>
<body class="bg-[var(--background)] text-[var(--foreground)] antialiased m-0 p-0 flex flex-col h-screen">
  <header class="flex-none flex flex-wrap items-center justify-between gap-2.5 px-4 py-2 border-b border-[var(--border)] bg-[var(--card)] text-xs">
    <div class="flex items-center gap-2.5 min-w-0">
      <span class="font-bold text-sm tracking-tight">Sango Living Org Chart</span>
      <span id="meta-pill" class="font-mono text-[var(--muted-foreground)] hidden md:inline"></span>
    </div>

    <div class="flex items-center gap-2 flex-wrap">
      <div class="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--background)] p-0.5" id="filter-bar">
        <button data-f="all" class="fbtn px-2 py-1 rounded font-semibold bg-[var(--primary)] text-[var(--primary-foreground)]">All</button>
        <button data-f="dusty" class="fbtn px-2 py-1 rounded font-medium flex items-center gap-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"><span class="w-2.5 h-2.5 rounded-full" style="background:var(--error)"></span>Dusty</button>
        <button data-f="monolith" class="fbtn px-2 py-1 rounded font-medium flex items-center gap-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"><span class="w-2.5 h-2.5 rounded-full" style="background:var(--warning)"></span>Monolith</button>
        <button data-f="bedrock" class="fbtn px-2 py-1 rounded font-medium flex items-center gap-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"><span class="w-2.5 h-2.5 rounded-full" style="background:var(--chart-1)"></span>Bedrock</button>
        <button data-f="fresh" class="fbtn px-2 py-1 rounded font-medium flex items-center gap-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"><span class="w-2.5 h-2.5 rounded-full" style="background:var(--success)"></span>Fresh</button>
      </div>

      <button id="btn-flows" class="px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] font-medium">Data Flows: Hover</button>

      <div class="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--background)] overflow-hidden font-mono">
        <button id="zoom-out" class="px-2 py-1 hover:bg-[var(--card)]">−</button>
        <button id="zoom-fit" class="px-2 py-1 border-x border-[var(--border)] hover:bg-[var(--card)]">Fit</button>
        <button id="zoom-in" class="px-2 py-1 hover:bg-[var(--card)]">+</button>
      </div>
    </div>
  </header>

  <div id="canvas-wrap" class="flex-1 relative overflow-hidden bg-[var(--background)]">
    <svg id="org-svg" class="w-full h-full block"></svg>
  </div>

  <!-- SLIM 3-COLUMN DATA-FLOW READOUT BAR (IN -> WHAT IT IS -> OUT) -->
  <footer id="readout" class="flex-none border-t border-[var(--border)] bg-[var(--card)] px-4 py-2.5 text-xs"></footer>

  <script>
    const DATA = ${JSON.stringify(payload)};
    const STRATA_COL = {
      fresh:    'var(--success)',
      bedrock:  'var(--chart-1)',
      monolith: 'var(--warning)',
      dusty:    'var(--error)',
    };
    const FLOW_COL = {
      http: 'var(--chart-1)',
      io:   'var(--success)',
      rpc:  'var(--chart-2)',
      call: 'var(--warning)',
    };

    const metaEl = document.getElementById('meta-pill');
    const unmapNote = DATA.unmappedFiles.length ? ' · +' + DATA.unmappedFiles.length + ' unmapped' : ' · 100% mapped';
    metaEl.textContent = (DATA.totalLoc / 1000).toFixed(1) + 'k LOC · ' + DATA.totalFiles + ' files · ' + DATA.orphanedIdTotal + ' dead #id' + unmapNote;

    // ─── COMPACT STACKED-SPINE ORG LAYOUT ───
    const COL_W = 196;
    const COL_GAP = 14;
    const DIV_GAP = 30;
    const LEAF_H = 46;
    const LEAF_GAP = 8;
    const LEAF_INDENT = 16;
    const Y_ROOT = 42;
    const Y_DIV = 128;
    const Y_DEPT = 224;
    const Y_LEAF_START = 288;

    const nodes = [];
    const treeEdges = [];
    const deptFrames = [];
    const byId = new Map();

    function regNode(n, x, y, w, h, parent) {
      const obj = { ...n, x, y, w, h, parent, children: [] };
      nodes.push(obj);
      byId.set(obj.id, obj);
      if (parent) parent.children.push(obj);
      return obj;
    }

    let curX = 28;
    const divLayouts = [];
    for (const div of DATA.org.divisions) {
      const divStart = curX;
      const deptLayouts = [];
      div.depts.forEach((dept, idx) => {
        const colLeft = curX;
        deptLayouts.push({ dept, colLeft, colCenter: colLeft + COL_W / 2 });
        curX += COL_W + (idx < div.depts.length - 1 ? COL_GAP : 0);
      });
      const divEnd = curX;
      divLayouts.push({ div, divStart, divEnd, divCenter: (divStart + divEnd) / 2, deptLayouts });
      curX += DIV_GAP;
    }

    const totalW = curX - DIV_GAP + 28;
    const rootNode = regNode(DATA.org, totalW / 2, Y_ROOT, 224, 48, null);
    let maxBottom = Y_LEAF_START + 100;

    for (const dl of divLayouts) {
      const divW = Math.max(216, Math.max(dl.div.name.length * 8.2, dl.div.sub.length * 7.4) + 32);
      const divNode = regNode(dl.div, dl.divCenter, Y_DIV, divW, 48, rootNode);
      treeEdges.push({ kind: 'bus', p: rootNode, c: divNode });

      for (const dpl of dl.deptLayouts) {
        const deptNode = regNode(dpl.dept, dpl.colCenter, Y_DEPT, COL_W, 46, divNode);
        treeEdges.push({ kind: 'bus', p: divNode, c: deptNode });

        let ly = Y_LEAF_START;
        const leafW = COL_W - LEAF_INDENT;
        for (const lf of (dpl.dept.leaves || [])) {
          const lx = dpl.colLeft + LEAF_INDENT + leafW / 2;
          const lfNode = regNode(lf, lx, ly + LEAF_H / 2, leafW, LEAF_H, deptNode);
          treeEdges.push({ kind: 'spine', p: deptNode, c: lfNode, spineX: dpl.colLeft + 7 });
          ly += LEAF_H + LEAF_GAP;
        }
        const frameBottom = Math.max(Y_DEPT + 30, ly + 4);
        maxBottom = Math.max(maxBottom, frameBottom + 20);
        deptFrames.push({
          id: deptNode.id,
          name: dpl.dept.deptName,
          strata: dpl.dept.strata,
          x: dpl.colLeft - 6,
          y: Y_DEPT - 42,
          w: COL_W + 12,
          h: frameBottom - (Y_DEPT - 42),
          memberIds: [deptNode.id, ...(dpl.dept.leaves || []).map(l => l.id)],
        });
      }
    }

    const W = totalW;
    const H = maxBottom + 24;

    let filterStrata = 'all';
    let showAllFlows = false;
    let selectedId = null;
    let hoverId = null;
    let vx = 0, vy = 0, scale = 1;

    const wrap = document.getElementById('canvas-wrap');
    const svg = document.getElementById('org-svg');
    const readout = document.getElementById('readout');

    function fitView() {
      const r = wrap.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const sx = (r.width - 20) / W;
      const sy = (r.height - 20) / H;
      scale = Math.min(1.15, Math.max(0.35, Math.min(sx, sy)));
      vx = (r.width - W * scale) / 2;
      vy = Math.max(8, (r.height - H * scale) / 2);
      applyTransform();
    }

    function applyTransform() {
      const g = document.getElementById('viewport-g');
      if (g) g.setAttribute('transform', 'translate(' + vx.toFixed(1) + ',' + vy.toFixed(1) + ') scale(' + scale.toFixed(3) + ')');
    }

    function connectedSet(id) {
      const s = new Set([id]);
      let cur = byId.get(id);
      while (cur && cur.parent) { s.add(cur.parent.id); cur = cur.parent; }
      const addKids = n => { for (const k of (n.children || [])) { s.add(k.id); addKids(k); } };
      if (byId.get(id)) addKids(byId.get(id));
      for (const fl of DATA.flows) {
        if (fl.from === id) s.add(fl.to);
        if (fl.to === id) s.add(fl.from);
      }
      return s;
    }

    function locBarRatio(loc) {
      return Math.max(0.08, Math.min(1, Math.sqrt(Math.max(100, loc)) / Math.sqrt(9000)));
    }

    function render() {
      const focusId = selectedId || hoverId;
      const conn = focusId ? connectedSet(focusId) : null;

      const defs = \`
        <defs>
          <marker id="arr-http" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--chart-1)"/></marker>
          <marker id="arr-io" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--success)"/></marker>
          <marker id="arr-rpc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--chart-2)"/></marker>
          <marker id="arr-call" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="var(--warning)"/></marker>
        </defs>\`;

      const framesSvg = deptFrames.map(fr => {
        const isDust = fr.strata === 'dusty';
        const anyHit = !conn
          ? (filterStrata === 'all' || fr.memberIds.some(mid => byId.get(mid)?.strata === filterStrata))
          : fr.memberIds.some(mid => conn.has(mid));
        const stroke = isDust ? 'var(--error)' : 'var(--border)';
        const fill = isDust
          ? 'color-mix(in srgb, var(--error) 7%, transparent)'
          : 'color-mix(in srgb, var(--card) 48%, transparent)';
        return \`
          <g class="dept-box \${anyHit ? '' : 'dim'}">
            <rect x="\${fr.x}" y="\${fr.y}" width="\${fr.w}" height="\${fr.h}" rx="10"
                  fill="\${fill}" stroke="\${stroke}" stroke-width="\${isDust ? 1.5 : 1}"
                  stroke-dasharray="\${isDust ? '5 4' : '3 3'}" />
            <text x="\${fr.x + 9}" y="\${fr.y + 14}" font-size="11.5" font-weight="800" letter-spacing="0.06em"
                  fill="\${isDust ? 'var(--error)' : 'var(--muted-foreground)'}" font-family="ui-monospace, monospace">\${fr.name}</text>
          </g>\`;
      }).join('');

      const edgesSvg = treeEdges.map(e => {
        const { p, c } = e;
        const dim = (conn && (!conn.has(p.id) || !conn.has(c.id))) ||
                    (!conn && filterStrata !== 'all' && p.strata !== filterStrata && c.strata !== filterStrata);
        const isDust = c.strata === 'dusty';
        let d = '';
        if (e.kind === 'bus') {
          const y1 = p.y + p.h / 2;
          const y2 = c.y - c.h / 2;
          const midY = y1 + (y2 - y1) * 0.5;
          d = \`M \${p.x} \${y1} L \${p.x} \${midY} L \${c.x} \${midY} L \${c.x} \${y2}\`;
        } else {
          const sx = e.spineX;
          d = \`M \${sx} \${p.y + p.h / 2} L \${sx} \${c.y} L \${c.x - c.w / 2} \${c.y}\`;
        }
        return \`<path class="org-edge \${dim ? 'dim' : ''}" d="\${d}" fill="none"
                  stroke="\${isDust ? 'var(--error)' : 'var(--muted-foreground)'}"
                  stroke-opacity="\${dim ? 0.08 : 0.6}" stroke-width="\${e.kind === 'bus' ? 1.8 : 1.4}" />\`;
      }).join('');

      const flowsSvg = DATA.flows.map(fl => {
        const a = byId.get(fl.from), b = byId.get(fl.to);
        if (!a || !b) return '';
        const hot = focusId && (fl.from === focusId || fl.to === focusId);
        if (!showAllFlows && !hot) return '';
        const mx = (a.x + b.x) / 2;
        const arch = Math.min(115, 36 + Math.abs(a.x - b.x) * 0.085);
        const my = Math.min(a.y, b.y) - arch;
        const d = \`M \${a.x} \${a.y} Q \${mx} \${my} \${b.x} \${b.y}\`;
        const col = FLOW_COL[fl.kind] || 'var(--chart-1)';
        return \`
          <g>
            <path d="\${d}" fill="none" stroke="\${col}" stroke-width="\${hot ? 2.4 : 1.35}"
                  stroke-opacity="\${hot ? 0.94 : (focusId ? 0.07 : 0.48)}" stroke-dasharray="6 4"
                  marker-end="url(#arr-\${fl.kind})" />
            \${hot ? \`
              <rect x="\${mx - fl.label.length * 3.6 - 7}" y="\${my + 2}" width="\${fl.label.length * 7.2 + 14}" height="18" rx="4" fill="var(--card)" stroke="\${col}" stroke-width="1" />
              <text x="\${mx}" y="\${my + 14}" text-anchor="middle" font-size="11.5" font-weight="700" fill="\${col}" font-family="ui-monospace, monospace">\${fl.label}</text>
            \` : ''}
          </g>\`;
      }).join('');

      const nodesSvg = nodes.map(n => {
        const col = STRATA_COL[n.strata] || 'var(--chart-1)';
        const matchF = filterStrata === 'all' || n.strata === filterStrata;
        const dim = (conn && !conn.has(n.id)) || (!conn && !matchF);
        const isSel = selectedId === n.id;
        const rx = n.x - n.w / 2;
        const ry = n.y - n.h / 2;
        const barW = Math.round((n.w - 16) * locBarRatio(n.loc));
        return \`
          <g class="org-node \${dim ? 'dim' : ''}" data-nid="\${n.id}" transform="translate(\${rx}, \${ry})">
            <rect width="\${n.w}" height="\${n.h}" rx="7"
                  fill="var(--card)" stroke="\${isSel ? 'var(--primary)' : col}"
                  stroke-width="\${isSel ? 2.8 : 1.6}" />
            <rect width="5" height="\${n.h}" rx="2.5" fill="\${col}" />
            <text x="12" y="19" font-size="12.5" font-weight="700" fill="var(--foreground)"
                  font-family="ui-sans-serif, system-ui, sans-serif">\${n.name}</text>
            <text x="12" y="34" font-size="11.5" fill="var(--muted-foreground)"
                  font-family="ui-monospace, monospace">\${n.sub}</text>
            <rect x="12" y="\${n.h - 4.5}" width="\${barW}" height="2.2" rx="1" fill="\${col}" fill-opacity="0.72" />
          </g>\`;
      }).join('');

      svg.innerHTML = \`\${defs}<g id="viewport-g">\${framesSvg}\${edgesSvg}\${flowsSvg}\${nodesSvg}</g>\`;
      applyTransform();

      svg.querySelectorAll('.org-node').forEach(g => {
        const id = g.dataset.nid;
        g.addEventListener('mouseenter', () => { hoverId = id; updateReadout(id); render(); });
        g.addEventListener('mouseleave', () => { hoverId = null; updateReadout(selectedId); render(); });
        g.addEventListener('click', e => {
          e.stopPropagation();
          selectedId = selectedId === id ? null : id;
          updateReadout(selectedId);
          render();
        });
      });
    }

    function pillHtml(fl) {
      const col = FLOW_COL[fl.kind] || 'var(--chart-1)';
      return \`<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono" style="background:color-mix(in srgb, \${col} 15%, transparent);color:\${col};border:1px solid color-mix(in srgb, \${col} 35%, transparent)">\${fl.label}</span>\`;
    }

    function updateReadout(id) {
      if (!id || !byId.has(id)) {
        readout.innerHTML = \`
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span class="font-semibold">Hover or click any module to trace IN → ROLE → OUT data flows</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--chart-1)"></span>HTTP/JSON</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--success)"></span>Disk/R2 I/O</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--chart-2)"></span>RPC/Tunnel</span>
              <span class="inline-flex items-center gap-1.5 font-mono text-[var(--muted-foreground)]"><span class="w-2 h-2 rounded-full" style="background:var(--warning)"></span>In-Process</span>
            </div>
            <span class="font-mono text-[var(--muted-foreground)]">generated \${DATA.generatedAt}</span>
          </div>\`;
        return;
      }
      const n = byId.get(id);
      const col = STRATA_COL[n.strata];
      const ins = [...(n.inFlows || [])];
      const outs = [...(n.outFlows || [])];
      for (const fl of DATA.flows) {
        if (fl.to === id) ins.push({ kind: fl.kind, label: (byId.get(fl.from)?.name || fl.from) + ': ' + fl.label });
        if (fl.from === id) outs.push({ kind: fl.kind, label: fl.label + ' → ' + (byId.get(fl.to)?.name || fl.to) });
      }
      readout.innerHTML = \`
        <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
          <div class="md:col-span-3 space-y-1">
            <div class="font-mono font-bold text-[var(--muted-foreground)]">IN ←</div>
            <div class="flex flex-wrap gap-1">\${ins.slice(0, 4).map(pillHtml).join('') || '<span class="text-[var(--muted-foreground)]">Entry point</span>'}</div>
          </div>
          <div class="md:col-span-6 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-full" style="background:\${col}"></span>
              <span class="font-bold text-sm">\${n.name}</span>
              <span class="font-mono text-[var(--muted-foreground)]">\${n.sub}</span>
              <span class="px-1.5 py-0 rounded font-mono font-semibold" style="background:color-mix(in srgb, \${col} 18%, transparent);color:\${col}">\${n.strata.toUpperCase()}</span>
            </div>
            <div class="text-[var(--foreground)]">\${n.what}</div>
            <div class="font-mono text-[var(--muted-foreground)] truncate" title="\${(n.files || []).join(', ')}">\${(n.files || []).join(' · ')}</div>
          </div>
          <div class="md:col-span-3 space-y-1">
            <div class="font-mono font-bold text-[var(--muted-foreground)]">OUT →</div>
            <div class="flex flex-wrap gap-1">\${outs.slice(0, 4).map(pillHtml).join('') || '<span class="text-[var(--muted-foreground)]">Terminal leaf</span>'}</div>
          </div>
        </div>\`;
    }

    let dragging = false, sx = 0, sy = 0;
    wrap.addEventListener('pointerdown', e => {
      if (e.target.closest('.org-node')) return;
      dragging = true; sx = e.clientX - vx; sy = e.clientY - vy;
      wrap.classList.add('dragging');
      wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', e => {
      if (!dragging) return;
      vx = e.clientX - sx; vy = e.clientY - sy;
      applyTransform();
    });
    wrap.addEventListener('pointerup', () => { dragging = false; wrap.classList.remove('dragging'); });
    wrap.addEventListener('click', e => {
      if (!e.target.closest('.org-node') && selectedId) { selectedId = null; updateReadout(null); render(); }
    });
    wrap.addEventListener('wheel', e => {
      e.preventDefault();
      const r = wrap.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const next = Math.min(2.4, Math.max(0.35, scale * factor));
      vx = mx - (mx - vx) * (next / scale);
      vy = my - (my - vy) * (next / scale);
      scale = next;
      applyTransform();
    }, { passive: false });

    document.getElementById('zoom-in').onclick = () => { scale = Math.min(2.4, scale * 1.2); applyTransform(); };
    document.getElementById('zoom-out').onclick = () => { scale = Math.max(0.35, scale * 0.83); applyTransform(); };
    document.getElementById('zoom-fit').onclick = fitView;

    document.getElementById('btn-flows').onclick = e => {
      showAllFlows = !showAllFlows;
      e.target.textContent = showAllFlows ? 'Data Flows: All' : 'Data Flows: Hover';
      e.target.className = showAllFlows
        ? 'px-2.5 py-1.5 rounded-lg border border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] font-medium'
        : 'px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)] hover:text-[var(--foreground)] font-medium';
      render();
    };

    document.querySelectorAll('.fbtn').forEach(btn => {
      btn.onclick = () => {
        filterStrata = btn.dataset.f;
        document.querySelectorAll('.fbtn').forEach(b => {
          const on = b.dataset.f === filterStrata;
          b.className = on
            ? 'fbtn px-2 py-1 rounded font-semibold bg-[var(--primary)] text-[var(--primary-foreground)] flex items-center gap-1.5'
            : 'fbtn px-2 py-1 rounded font-medium flex items-center gap-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]';
        });
        render();
      };
    });

    window.addEventListener('resize', fitView);
    render();
    updateReadout(null);
    requestAnimationFrame(fitView);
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
console.log(`[sango-chart] Generated ${outPath}`);
console.log(`  Files scanned: ${allDiskFiles.length} | Total LOC: ${totalLoc} | Dead #ids: ${legacyIds.size} | Unmapped: ${unmappedFiles.length}`);
if (unmappedFiles.length) {
  console.log('  Unmapped files (add to scripts/chart_semantics.json):', unmappedFiles.join(', '));
}
