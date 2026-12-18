/* ================= CARTOGRAPHIC LIVING VECTOR ATLAS (3-ISLAND + LIVE CODE INSPECTOR) ================= */
let engineAtlasOpen = false;
let engineAtlasData = null;
let engineAtlasLoading = false;
let engineAtlasError = '';
let engineAtlasFocusId = null;
let engineAtlasFocusBiome = null;
let engineAtlasRotXray = false;
let engineAtlasBpOn = false;
let engineAtlasBpPhase = 'ALL';
let engineAtlasBpSelectedId = '';
let engineAtlasFollowActive = true;
let engineAtlasLastFollowedKey = '';
let engineAtlasUserInteractedAt = 0;
let engineAtlasLiveForgeState = null;
let engineAtlasHoverId = null;
let engineAtlasHoverFeatKey = '';
let engineAtlasSvgBuiltAt = '';
const engineAtlasEdgeMeta = [];
const engineAtlasCircleObstacles = []; // { cx, cy, r } for circle-repelling edge labels

// Spacious 3-Island World Space: 1840 x 1200 (generous margins & open corridors)
const EA_WORLD = { x: 0, y: 0, w: 1840, h: 1200 };
const EA_MIN_ZOOM = 0.45;
const EA_MAX_ZOOM = 28.0;

const engineAtlasCam = { x: 0, y: 0, w: 1840, h: 1200 };
let engineAtlasHomeCam = { x: 0, y: 0, w: 1840, h: 1200 };
let engineAtlasAnimRaf = 0;
let engineAtlasDrag = null;
let engineAtlasSuppressClick = false;
const engineAtlasCameraTargets = {}; // id -> { cx, cy, rw, rh, pad, fileMeta? }
const EA_ANCHORS = {};

// Live Code Viewer State (real source lines fetched from /api/engine/atlas/file)
let engineAtlasCodeOpenId = '';
let engineAtlasCodeState = null; // { path, lang, total_lines, lines[], has_more, meta, filter }
const engineAtlasCodeCache = new Map(); // path -> { lang, total_lines, lines[], has_more }

const EA_FLOW_COL = {
  http: '#38BDF8',
  io: '#4ADE80',
  rpc: '#A78BFA',
  call: '#FBBF24',
};
const EA_HEALTH_COL = {
  healthy: '#4ADE80',
  pressure: '#FBBF24',
  rot: '#FB7185',
};

// 4 Generously Spaced Circular Brain Biomes inside Mac mini (x 560..1804, y 216..1116)
// Top row cy=442 (y: 276..608), Bottom row cy=842 (y: 676..1008) -> 68px clean corridor between rows!
// Left col cx=896, Right col cx=1474 -> 246px clean corridor between columns!
const EA_BIOMES = [
  {
    id: 'biome_jp',
    name: 'Japanese Brain',
    short: 'JAPANESE',
    cx: 896,
    cy: 442,
    r: 166,
    accent: '#FBBF24',
    tint: 'rgba(251,191,36,0.055)',
    engineId: 'eng_jp',
    utils: ['util_dict', 'util_cards'],
  },
  {
    id: 'biome_auto',
    name: 'Autonomous & Media',
    short: 'AUTONOMOUS',
    cx: 1474,
    cy: 442,
    r: 166,
    accent: '#38BDF8',
    tint: 'rgba(56,189,248,0.055)',
    engineId: 'eng_auto',
    utils: ['util_player', 'util_ops'],
  },
  {
    id: 'biome_3d',
    name: '3D Arena & Social',
    short: '3D & SOCIAL',
    cx: 896,
    cy: 842,
    r: 166,
    accent: '#A78BFA',
    tint: 'rgba(167,139,250,0.06)',
    engineId: 'eng_3d',
    utils: ['util_social', 'util_legacy'],
  },
  {
    id: 'biome_anki',
    name: 'Anki Sync',
    short: 'ANKI SYNC',
    cx: 1474,
    cy: 842,
    r: 152,
    accent: '#F472B6',
    tint: 'rgba(244,114,182,0.06)',
    engineId: 'eng_anki',
    utils: ['util_anki'],
  },
];

// Software Factory Transformer Stages (Left Island: x 24..476, y 216..1116)
const EA_FACTORY_STAGES = [
  {
    id: 'fac_dev',
    num: '01',
    name: 'DEV LOOP',
    sub: '3ms SANGO_DEV_UI · sango-cli',
    loopLabel: '↻ 3ms',
    y: 298,
    match: f => /sango-cli|shot|dev|map|check|deploy|rollback/i.test(f),
  },
  {
    id: 'fac_verify',
    num: '02',
    name: 'VERIFY GATE',
    sub: '8-tier lint · API · Chrome E2E',
    loopLabel: '↻ Gate',
    y: 500,
    match: f => /verify|static|suite|cdp|runner|report/i.test(f),
  },
  {
    id: 'fac_eval',
    num: '03',
    name: 'GOLDEN EVAL',
    sub: 'Gemini Teacher ↔ Rust Student',
    loopLabel: '↻ Eval',
    y: 702,
    match: f => /golden|eval|oracle|audit/i.test(f),
  },
  {
    id: 'fac_atlas',
    num: '04',
    name: 'DEPLOY',
    sub: 'Atlas sync · kiku.prev rollback',
    loopLabel: '↻ Safe',
    y: 904,
    match: () => true,
  },
];

function eaShortFile(rel) {
  const s = String(rel || '');
  const parts = s.split('/');
  return parts[parts.length - 1] || s;
}

function eaTrunc(s, max) {
  const str = String(s || '');
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

function eaWrapTwoLines(raw, maxPerLine = 11) {
  const words = String(raw || '').replace(/\s+/g, ' ').trim().split(' ');
  if (words.length <= 1) return [eaTrunc(raw, maxPerLine), ''];
  let l1 = '';
  let l2 = '';
  for (const w of words) {
    if (!l1 || (l1.length + 1 + w.length <= maxPerLine && !l2)) {
      l1 = l1 ? `${l1} ${w}` : w;
    } else {
      l2 = l2 ? `${l2} ${w}` : w;
    }
  }
  return [eaTrunc(l1, maxPerLine), eaTrunc(l2, maxPerLine)];
}

function eaViewportAspect() {
  const svg = $('#engine-atlas-svg');
  if (!svg) return EA_WORLD.w / EA_WORLD.h;
  const r = svg.getBoundingClientRect();
  if (r.width > 40 && r.height > 40) return r.width / r.height;
  return EA_WORLD.w / EA_WORLD.h;
}

function eaFitBox(cx, cy, rw, rh, pad = 1.14) {
  const aspect = eaViewportAspect();
  let w = rw * pad;
  let h = rh * pad;
  if (w / h > aspect) h = w / aspect;
  else w = h * aspect;
  const minW = EA_WORLD.w / EA_MAX_ZOOM;
  if (w < minW) {
    w = minW;
    h = w / aspect;
  }
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

function eaComputeHomeCam() {
  const cam = eaFitBox(EA_WORLD.w / 2, EA_WORLD.h / 2, EA_WORLD.w, EA_WORLD.h, 1.04);
  engineAtlasHomeCam = cam;
  return cam;
}

function setEngineAtlasOpen(open) {
  if (typeof setEngineIdeView === 'function') {
    setEngineIdeView(open ? 'forge' : 'engine');
    return;
  }
  engineAtlasOpen = !!open;
  const wb = $('#engine-workbench');
  const av = $('#engine-atlas-view');
  if (wb) wb.hidden = engineAtlasOpen;
  if (av) av.hidden = !engineAtlasOpen;
  if (!engineAtlasOpen) eaCloseCodeLens(false);
  if (engineAtlasOpen) {
    if (engineAtlasData) renderEngineAtlas(true);
    if (!engineAtlasLoading) loadEngineAtlas(false);
  }
}

async function loadEngineAtlas(forceRefresh = false) {
  if (engineAtlasLoading) return;
  engineAtlasLoading = true;
  engineAtlasError = '';
  const kpi = $('#engine-atlas-kpi');
  if (kpi) kpi.textContent = 'Scanning codebase…';
  try {
    const data = await api(forceRefresh ? '/api/engine/atlas?refresh=1' : '/api/engine/atlas');
    engineAtlasData = data;
    engineAtlasSvgBuiltAt = '';
  } catch (e) {
    engineAtlasError = e?.message || 'Failed to load Architecture Atlas';
  } finally {
    engineAtlasLoading = false;
    if (engineAtlasOpen) renderEngineAtlas(true);
  }
}

function findEngineAtlasTarget(rawQuery) {
  const d = engineAtlasData;
  if (!d) return null;
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return null;
  if ('software factory'.includes(q) || q === 'factory') return { sysId: d.factory.id, label: d.factory.name };
  if ('cloudflare'.includes(q) || q === 'r2' || q === 'tunnel') return { sysId: 'cloud_cf', label: 'Cloudflare Cloud' };
  for (const b of EA_BIOMES) {
    if (b.name.toLowerCase().includes(q) || b.id.includes(q)) return { sysId: b.id, label: b.name };
  }
  for (const s of (d.systems || [])) {
    if (s.id.toLowerCase() === q || s.name.toLowerCase().includes(q)) {
      return { sysId: s.id, label: `${s.name} (Rot ${s.rotScore}/100)` };
    }
    for (const f of (s.features || [])) {
      if (String(f.name || '').toLowerCase().includes(q)) return { sysId: s.id, feat: f, label: `${s.name} / ${f.name}` };
    }
  }
  for (const db of (d.databases || [])) {
    if (db.id.toLowerCase() === q || db.name.toLowerCase().includes(q)) {
      return { sysId: db.id, label: `${db.name} (${db.sizeLabel})` };
    }
  }
  return null;
}

let engineAtlasBpId = '';

function eaActiveBlueprint(d) {
  const list = (d && Array.isArray(d.blueprints)) ? d.blueprints.filter(Boolean) : [];
  if (!list.length) return null;
  if (engineAtlasBpId) {
    const picked = list.find(b => b.id === engineAtlasBpId);
    if (picked) return picked;
  }
  return list.find(b => b.status === 'in_progress')
    || list.find(b => b.status === 'shaped')
    || list.find(b => b.status !== 'shipped')
    || list[list.length - 1];
}

function eaFindBpNode(d, id) {
  const bp = eaActiveBlueprint(d);
  if (!bp) return null;
  return (bp.nodes || []).find(n => n.id === id) || null;
}

function eaNodeTitle(d, id) {
  if (!id) return 'Factory · Cloudflare · Mac mini';
  if (String(id).startsWith('file::')) return eaShortFile(String(id).split('::')[2] || id);
  if (id === 'mac_mini') return 'Mac mini';
  if (id === 'cloud_cf') return 'Cloudflare Cloud';
  const bpn = eaFindBpNode(d, id);
  if (bpn) return `✦ ${bpn.label}`;
  const bm = EA_BIOMES.find(b => b.id === id);
  if (bm) return bm.name;
  const fs = EA_FACTORY_STAGES.find(s => s.id === id);
  if (fs) return `Factory · ${fs.name}`;
  if (!d) return id;
  if (d.factory && d.factory.id === id) return d.factory.name;
  const s = (d.systems || []).find(x => x.id === id);
  if (s) return s.name;
  const db = (d.databases || []).find(x => x.id === id);
  if (db) return db.name;
  const ex = (d.externals || []).find(x => x.id === id);
  if (ex) return ex.name;
  return id;
}

function eaBiomeOfNode(id) {
  const s = String(id || '');
  const check = s.startsWith('file::') ? s.split('::')[1] : s;
  for (const b of EA_BIOMES) {
    if (b.id === check || b.engineId === check || b.utils.includes(check)) return b.id;
  }
  return null;
}

function eaNeighbors(d, id) {
  const s = new Set([id]);
  if (!d || !id) return s;
  const bm = EA_BIOMES.find(b => b.id === id);
  const seeds = bm ? [bm.engineId, ...bm.utils] : [id];
  for (const sid of seeds) {
    s.add(sid);
    for (const fl of (d.l1Flows || [])) {
      if (fl.from === sid) s.add(fl.to);
      if (fl.to === sid) s.add(fl.from);
    }
    const bp = engineAtlasBpOn ? eaActiveBlueprint(d) : null;
    if (bp) {
      for (const fl of (bp.edges || [])) {
        if (engineAtlasBpPhase !== 'ALL' && fl.phase && fl.phase !== engineAtlasBpPhase) continue;
        if (fl.from === sid) s.add(fl.to);
        if (fl.to === sid) s.add(fl.from);
      }
    }
  }
  return s;
}

// ---------------- LIVE INTERACTIVE CODE VIEWER (REAL FILE LINES!) ----------------

function eaHighlightCodeLine(raw, lang) {
  const line = String(raw || '');
  const trimmed = line.trimStart();
  if (
    (lang === 'rust' || lang === 'js') && (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*'))
    || (lang === 'css' && (trimmed.startsWith('/*') || trimmed.startsWith('*')))
    || (lang === 'toml' && trimmed.startsWith('#'))
  ) {
    return `<span class="ea-tok-cm">${esc(line)}</span>`;
  }
  const kwRe = lang === 'rust'
    ? /\b(pub|fn|let|mut|const|struct|enum|impl|match|if|else|for|while|loop|return|use|mod|async|await|where|type|trait|static|ref|move|true|false|Some|None|Ok|Err|Self|self)\b/g
    : /\b(const|let|var|function|async|await|return|if|else|for|while|switch|case|break|continue|import|export|from|default|new|class|try|catch|finally|throw|typeof|true|false|null|undefined)\b/g;
  // Tokenize strings first so keywords inside strings stay green
  let out = '';
  let i = 0;
  const strRe = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)/g;
  let m;
  while ((m = strRe.exec(line)) !== null) {
    const before = line.slice(i, m.index);
    out += esc(before)
      .replace(kwRe, '<span class="ea-tok-kw">$1</span>')
      .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="ea-tok-num">$1</span>');
    out += `<span class="ea-tok-str">${esc(m[0])}</span>`;
    i = m.index + m[0].length;
  }
  const tail = line.slice(i);
  const cmIdx = (lang === 'rust' || lang === 'js') ? tail.indexOf('//') : -1;
  if (cmIdx >= 0) {
    out += esc(tail.slice(0, cmIdx))
      .replace(kwRe, '<span class="ea-tok-kw">$1</span>')
      .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="ea-tok-num">$1</span>');
    out += `<span class="ea-tok-cm">${esc(tail.slice(cmIdx))}</span>`;
  } else {
    out += esc(tail)
      .replace(kwRe, '<span class="ea-tok-kw">$1</span>')
      .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="ea-tok-num">$1</span>');
  }
  return out;
}

function eaRenderCodeLensBody() {
  const body = $('#engine-atlas-code-body');
  const stats = $('#engine-atlas-code-stats');
  const moreBtn = $('#engine-atlas-code-more');
  const st = engineAtlasCodeState;
  if (!body || !st) return;
  const q = String(st.filter || '').trim().toLowerCase();
  const rows = [];
  let matched = 0;
  for (let idx = 0; idx < st.lines.length; idx++) {
    const ln = st.lines[idx];
    if (q && !ln.toLowerCase().includes(q)) continue;
    matched++;
    rows.push(`<div class="ea-code-row"><span class="ea-code-ln">${idx + 1}</span><span class="ea-code-src">${eaHighlightCodeLine(ln, st.lang)}</span></div>`);
  }
  body.innerHTML = rows.length
    ? rows.join('')
    : `<div style="padding:18px 20px;color:#64748B">No lines matching "${esc(q)}" in loaded slice (${st.lines.length}/${st.total_lines} lines).</div>`;
  if (stats) {
    const rotStr = st.meta ? ` · Rot ${st.meta.rot || 0}` : '';
    const filtStr = q ? ` · ${matched} matches` : '';
    stats.textContent = `${st.lines.length}/${st.total_lines} lines${rotStr}${filtStr}`;
  }
  if (moreBtn) moreBtn.hidden = !st.has_more;
}

async function eaOpenCodeLensByPath(rel) {
  if (!rel) return;
  const hit = Object.entries(engineAtlasCameraTargets).find(([, spec]) => spec && spec.fileMeta && spec.fileMeta.rel === rel);
  if (hit) {
    eaOpenCodeLens(hit[0]);
    return;
  }
  const tmpId = `file::bp::${rel}`;
  engineAtlasCameraTargets[tmpId] = { cx: 1182, cy: 666, rw: 200, rh: 120, pad: 1.4, fileMeta: { rel, loc: 0, rot: 0 } };
  eaOpenCodeLens(tmpId);
}

async function eaOpenCodeLens(tileId) {
  const spec = engineAtlasCameraTargets[tileId];
  const meta = spec && spec.fileMeta;
  const lens = $('#engine-atlas-code-lens');
  const pathEl = $('#engine-atlas-code-path');
  const body = $('#engine-atlas-code-body');
  const findEl = $('#engine-atlas-code-find');
  if (!lens || !meta || !meta.rel) return;

  engineAtlasCodeOpenId = tileId;
  lens.hidden = false;
  eaRenderBpHud(engineAtlasData);
  if (pathEl) pathEl.textContent = meta.rel;
  if (findEl) findEl.value = '';

  const cached = engineAtlasCodeCache.get(meta.rel);
  if (cached) {
    engineAtlasCodeState = { path: meta.rel, ...cached, meta, filter: '' };
    eaRenderCodeLensBody();
    return;
  }

  if (body) body.innerHTML = `<div style="padding:18px 20px;color:#94A3B8">Loading ${esc(meta.rel)}…</div>`;
  try {
    const res = await api(`/api/engine/atlas/file?path=${encodeURIComponent(meta.rel)}&start=1&limit=260`);
    const entry = {
      lang: res.lang || 'text',
      total_lines: res.total_lines || (res.lines || []).length,
      lines: Array.isArray(res.lines) ? res.lines : [],
      has_more: !!res.has_more,
    };
    engineAtlasCodeCache.set(meta.rel, entry);
    if (engineAtlasCodeOpenId !== tileId) return;
    engineAtlasCodeState = { path: meta.rel, ...entry, meta, filter: '' };
    eaRenderCodeLensBody();
  } catch (e) {
    if (body) body.innerHTML = `<div style="padding:18px 20px;color:#FB7185">Could not load ${esc(meta.rel)}: ${esc(e?.message || 'error')}</div>`;
  }
}

async function eaLoadMoreCodeLines() {
  const st = engineAtlasCodeState;
  if (!st || !st.has_more) return;
  const nextStart = st.lines.length + 1;
  try {
    const res = await api(`/api/engine/atlas/file?path=${encodeURIComponent(st.path)}&start=${nextStart}&limit=300`);
    const extra = Array.isArray(res.lines) ? res.lines : [];
    st.lines = st.lines.concat(extra);
    st.has_more = !!res.has_more;
    engineAtlasCodeCache.set(st.path, {
      lang: st.lang,
      total_lines: st.total_lines,
      lines: st.lines,
      has_more: st.has_more,
    });
    eaRenderCodeLensBody();
  } catch (_) {}
}

function eaCloseCodeLens(stepOut = true) {
  const lens = $('#engine-atlas-code-lens');
  if (lens) lens.hidden = true;
  const wasFile = engineAtlasCodeOpenId;
  engineAtlasCodeOpenId = '';
  engineAtlasCodeState = null;
  eaRenderBpHud(engineAtlasData);
  if (stepOut && wasFile && String(wasFile).startsWith('file::')) {
    const parent = String(wasFile).split('::')[1];
    if (parent && parent !== 'bp' && engineAtlasCameraTargets[parent]) {
      eaFocusTarget(parent);
      return;
    }
    if (parent !== 'bp') eaStepOutCamera();
  }
}

// Clean Dot-Free Square Code Tiles (ZERO macOS dots! Clicking/zooming opens live real source code!)
function eaRenderFileWafers(files, cx, topY, boxW, maxCols = 3, maxRows = 2, compact = false, parentId = '') {
  if (!files || !files.length) return '';
  const shown = files.slice(0, maxCols * maxRows);
  const gapX = compact ? 2.4 : 4.2;
  const gapY = compact ? 2.4 : 4.2;
  const tileW = (boxW - gapX * (maxCols - 1)) / maxCols;
  const tileH = compact ? Math.min(13.6, tileW * 0.66) : Math.min(22, tileW * 0.64);
  const startX = cx - boxW / 2;
  let out = '';
  shown.forEach((f, idx) => {
    const col = idx % maxCols;
    const row = Math.floor(idx / maxCols);
    const x = startX + col * (tileW + gapX);
    const y = topY + row * (tileH + gapY);
    const rCol = f.rot >= 58 ? '#FB7185' : (f.rot >= 32 ? '#FBBF24' : '#4ADE80');
    const locTxt = f.loc >= 1000 ? `${(f.loc / 1000).toFixed(1)}k` : `${f.loc || 0}`;
    const relPath = String(f.file || f.rel || '');
    const shortName = eaShortFile(relPath);
    const tileId = `file::${parentId}::${relPath}`;
    engineAtlasCameraTargets[tileId] = {
      cx: x + tileW / 2,
      cy: y + tileH / 2,
      rw: tileW,
      rh: tileH,
      pad: 1.5,
      fileMeta: { rel: relPath, loc: f.loc || 0, tests: f.tests || 0, rot: f.rot || 0, role: f.role || '' },
    };

    const nameSz = Math.min(2.15, tileH * 0.16);
    const metaSz = Math.min(1.85, tileH * 0.14);
    const maxCh = Math.max(9, Math.floor((tileW - 2.6) / (nameSz * 0.62)));
    const tip = `${relPath} · ${f.loc || 0} LOC · ${f.tests || 0} tests · Rot ${f.rot || 0} · Click to inspect real source`;

    // Minimal geometric syntax lines inside the dark code slab (no macOS dots!)
    const barY1 = y + tileH * 0.66;
    const barY2 = y + tileH * 0.80;
    out += `
      <g class="ea-wafer" data-file-tip="${esc(tip)}" data-zoom-target="${esc(tileId)}">
        <rect class="ea-ide-frame" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${tileW.toFixed(2)}" height="${tileH.toFixed(2)}" rx="1.6"
              fill="#060A11" stroke="${rCol}" stroke-opacity="0.52" stroke-width="0.55" />
        <rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${tileW.toFixed(2)}" height="1.4" rx="0.7" fill="${rCol}" fill-opacity="0.82" />
        <text x="${(x + 1.6).toFixed(2)}" y="${(y + tileH * 0.34).toFixed(2)}" font-size="${nameSz.toFixed(2)}" font-weight="700" fill="#F1F5F9" font-family="ui-monospace, monospace">${esc(eaTrunc(shortName, maxCh))}</text>
        <text x="${(x + 1.6).toFixed(2)}" y="${(y + tileH * 0.54).toFixed(2)}" font-size="${metaSz.toFixed(2)}" font-weight="700" fill="${rCol}" font-family="ui-monospace, monospace">${locTxt}L · R${f.rot || 0}</text>
        <rect x="${(x + 1.6).toFixed(2)}" y="${barY1.toFixed(2)}" width="${(tileW * 0.52).toFixed(2)}" height="0.85" rx="0.4" fill="rgba(56,189,248,0.34)" />
        <rect x="${(x + 1.6).toFixed(2)}" y="${barY2.toFixed(2)}" width="${(tileW * 0.72).toFixed(2)}" height="0.85" rx="0.4" fill="rgba(148,163,184,0.22)" />
      </g>`;
  });
  if (files.length > shown.length) {
    const moreY = topY + Math.ceil(shown.length / maxCols) * (tileH + gapY) + 2.4;
    out += `<text x="${cx}" y="${moreY.toFixed(1)}" text-anchor="middle" font-size="${compact ? 2.2 : 3.0}" fill="#64748B" font-family="ui-monospace, monospace">+${files.length - shown.length} more files</text>`;
  }
  return out;
}

function eaBuildWorldSvgOnce(d) {
  const svg = $('#engine-atlas-svg');
  if (!svg || !d) return;
  if (engineAtlasSvgBuiltAt === d.generatedAt && svg.childElementCount > 0) return;
  engineAtlasSvgBuiltAt = d.generatedAt || String(Date.now());
  engineAtlasEdgeMeta.length = 0;
  engineAtlasCircleObstacles.length = 0;
  Object.keys(EA_ANCHORS).forEach(k => delete EA_ANCHORS[k]);
  Object.keys(engineAtlasCameraTargets).forEach(k => delete engineAtlasCameraTargets[k]);

  const sysById = new Map((d.systems || []).map(s => [s.id, s]));
  const dbById = new Map((d.databases || []).map(b => [b.id, b]));
  const extById = new Map((d.externals || []).map(e => [e.id, e]));

  engineAtlasCameraTargets.mac_mini = { cx: 1182, cy: 666, rw: 1244, rh: 900, pad: 1.08 };
  engineAtlasCameraTargets.cloud_cf = { cx: 1182, cy: 100, rw: 1244, rh: 152, pad: 1.24 };
  engineAtlasCameraTargets[d.factory.id] = { cx: 250, cy: 666, rw: 452, rh: 900, pad: 1.12 };

  const defs = `
    <defs>
      <marker id="ea-m-http" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#38BDF8"/></marker>
      <marker id="ea-m-io" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#4ADE80"/></marker>
      <marker id="ea-m-rpc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#A78BFA"/></marker>
      <marker id="ea-m-call" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#FBBF24"/></marker>
      <marker id="ea-m-cf" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#FB923C"/></marker>
      <marker id="ea-m-bp" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#22D3EE"/></marker>
      <pattern id="ea-dot-grid" width="40" height="40" patternUnits="userSpaceOnUse">
        <circle cx="2" cy="2" r="1" fill="rgba(148,163,184,0.11)" />
      </pattern>
      <linearGradient id="ea-mac-rim" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="rgba(226,232,240,0.34)" />
        <stop offset="55%" stop-color="rgba(148,163,184,0.14)" />
        <stop offset="100%" stop-color="rgba(56,189,248,0.28)" />
      </linearGradient>
    </defs>`;

  const bgGrid = `<rect x="-2600" y="-1800" width="7400" height="4800" fill="url(#ea-dot-grid)" pointer-events="none" />`;

  // ==================== ISLAND 1 (TOP): CLOUDFLARE CLOUD (SEPARATE FROM MAC MINI) ====================
  const r2Db = dbById.get('db_media');
  const r2Size = r2Db?.sizeLabel ? r2Db.sizeLabel.replace(/\s*\+\s*local subs/i, '') : '~426 GB R2';
  const r2Stores = (r2Db?.stores || []).slice(0, 4);
  const r2Chips = r2Stores.map((st, si) => {
    const sy = 92 + si * 15;
    return `
      <rect x="1222" y="${sy}" width="530" height="12.5" rx="3" fill="#130B05" stroke="rgba(251,146,60,0.35)" stroke-width="0.7" />
      <text x="1230" y="${sy + 8.8}" font-size="7.2" font-weight="600" fill="#FDBA74" font-family="ui-monospace, monospace">${esc(eaTrunc(st, 64))}</text>`;
  }).join('');

  EA_ANCHORS.ext_browser = { x: 896, y: 162, r: 16 };
  EA_ANCHORS.db_media = { x: 1474, y: 162, r: 16 };
  engineAtlasCameraTargets.ext_browser = { cx: 886, cy: 114, rw: 580, rh: 96, pad: 1.5 };
  engineAtlasCameraTargets.db_media = { cx: 1486, cy: 114, rw: 580, rh: 96, pad: 1.5 };

  const cloudflareIslandSvg = `
    <g id="ea-cloudflare-island">
      <rect x="560" y="22" width="1244" height="154" rx="26" fill="rgba(251,146,60,0.04)" stroke="#FB923C" stroke-opacity="0.48" stroke-width="2" stroke-dasharray="10 6" pointer-events="none" />
      <text x="590" y="52" font-size="18.5" font-weight="900" letter-spacing="0.11em" fill="#FB923C" font-family="ui-monospace, monospace" pointer-events="none">CLOUDFLARE CLOUD</text>
      <text x="1774" y="52" text-anchor="end" font-size="14" font-weight="700" fill="#FDBA74" fill-opacity="0.82" font-family="ui-monospace, monospace" pointer-events="none">EXTERNAL EDGE · OUTSIDE MAC MINI</text>

      <g class="bp-node" data-l1="ext_browser" data-zoom-target="ext_browser">
        <rect class="bp-card-bg" x="590" y="68" width="586" height="92" rx="14" fill="#0B111C" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="1.6" />
        <text x="883" y="106" text-anchor="middle" font-size="21" font-weight="800" fill="#F8FAFC">Edge Worker Tunnel ← Users</text>
        <text x="883" y="136" text-anchor="middle" font-size="14.5" font-weight="700" fill="#7DD3FC" font-family="ui-monospace, monospace">sango.n8kako-mingo.workers.dev</text>
      </g>

      <g class="bp-node" data-l1="db_media" data-zoom-target="db_media">
        <rect class="bp-card-bg" x="1202" y="68" width="572" height="92" rx="14" fill="#140D07" stroke="#FB923C" stroke-opacity="0.62" stroke-width="1.6" />
        <g class="ea-lod-util-mid">
          <text x="1488" y="106" text-anchor="middle" font-size="21" font-weight="800" fill="#F8FAFC">R2 Video Vault</text>
          <text x="1488" y="136" text-anchor="middle" font-size="15.5" font-weight="800" fill="#FB923C" font-family="ui-monospace, monospace">${esc(r2Size)} · Streamed from Cloud</text>
        </g>
        <g class="ea-lod-feat">
          <text x="1488" y="85" text-anchor="middle" font-size="11" font-weight="800" fill="#FB923C" font-family="ui-monospace, monospace">R2 CLOUD OBJECT STORE (${esc(r2Size)})</text>
          ${r2Chips}
        </g>
      </g>

      <g pointer-events="none">
        <line class="ea-bus-flow" x1="896" y1="176" x2="896" y2="210" stroke="#38BDF8" stroke-opacity="0.82" stroke-width="2.6" marker-end="url(#ea-m-http)" />
        <line class="ea-bus-flow" x1="1474" y1="176" x2="1474" y2="210" stroke="#FB923C" stroke-opacity="0.82" stroke-width="2.6" marker-end="url(#ea-m-cf)" />
      </g>
    </g>`;

  // ==================== ISLAND 2 (LEFT): SOFTWARE FACTORY (TRANSFORMER WITH LOOPS) ====================
  const factoryFiles = (d.factory && d.factory.rustFiles) || [];
  const buckets = EA_FACTORY_STAGES.map(() => []);
  for (const f of factoryFiles) {
    const rel = f.file || f.rel || '';
    const idx = EA_FACTORY_STAGES.findIndex(st => st.match(rel));
    buckets[idx >= 0 ? idx : buckets.length - 1].push(f);
  }

  const factoryStagesSvg = EA_FACTORY_STAGES.map((st, idx) => {
    const bx = 56;
    const bw = 312;
    const bh = 160;
    const by = st.y;
    const cx = bx + bw / 2;
    engineAtlasCameraTargets[st.id] = { cx, cy: by + bh / 2, rw: bw + 80, rh: bh + 20, pad: 1.38 };
    const nextArrow = idx < EA_FACTORY_STAGES.length - 1
      ? `<line x1="${cx}" y1="${by + bh}" x2="${cx}" y2="${EA_FACTORY_STAGES[idx + 1].y - 6}" stroke="#4ADE80" stroke-opacity="0.6" stroke-width="2.2" marker-end="url(#ea-m-io)" pointer-events="none" />`
      : '';
    const lx = bx + bw;
    const loopTop = by + 26;
    const loopBot = by + bh - 24;
    const loopMid = (loopTop + loopBot) / 2;
    const loopArc = `
      <g pointer-events="none">
        <path class="ea-loop-arc" d="M ${lx} ${loopBot} C ${lx + 80} ${loopBot}, ${lx + 80} ${loopTop}, ${lx + 6} ${loopTop}"
              fill="none" stroke="#4ADE80" stroke-opacity="0.68" stroke-width="2" marker-end="url(#ea-m-io)" />
        <text x="${lx + 48}" y="${loopMid + 5}" text-anchor="middle" font-size="13.5" font-weight="800" fill="#86EFAC" font-family="ui-monospace, monospace">${esc(st.loopLabel)}</text>
      </g>`;
    const stFiles = buckets[idx];
    const wafers = eaRenderFileWafers(stFiles, cx, by + 48, bw - 26, 4, 3, false, st.id);
    return `
      ${nextArrow}
      ${loopArc}
      <g class="bp-node" data-l1="${esc(d.factory.id)}" data-zoom-target="${esc(st.id)}" data-stage-name="${esc(st.name)}" data-stage-sub="${esc(st.sub)}">
        <rect class="bp-card-bg" x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="14"
              fill="#07120C" stroke="#4ADE80" stroke-opacity="0.5" stroke-width="1.6" />
        <rect x="${bx}" y="${by}" width="5" height="${bh}" rx="2.5" fill="#4ADE80" fill-opacity="0.78" />
        <g class="ea-lod-core-mid">
          <text x="${bx + 22}" y="${by + 64}" font-size="21" font-weight="900" letter-spacing="0.04em" fill="#F8FAFC" font-family="ui-monospace, monospace">${st.num} · ${esc(st.name)}</text>
          <text x="${bx + 22}" y="${by + 96}" font-size="14" font-weight="600" fill="#86EFAC" font-family="ui-monospace, monospace">${stFiles.length} ${stFiles.length === 1 ? 'script' : 'scripts'}</text>
          <text class="ea-lod-util" x="${bx + 22}" y="${by + 122}" font-size="11.5" font-weight="500" fill="#94A3B8">${esc(st.sub)}</text>
        </g>
        <g class="ea-lod-micro">
          <text x="${bx + 16}" y="${by + 22}" font-size="11" font-weight="800" fill="#4ADE80" font-family="ui-monospace, monospace">${st.num} · ${esc(st.name)} (${stFiles.length})</text>
          <text x="${bx + 16}" y="${by + 37}" font-size="8.8" fill="#94A3B8">${esc(st.sub)}</text>
          ${wafers}
        </g>
      </g>`;
  }).join('');

  const outerResidualLoop = `
    <path class="ea-loop-arc" d="M 56 984 C 4 984, 4 378, 50 378"
          fill="none" stroke="#4ADE80" stroke-opacity="0.38" stroke-width="2" marker-end="url(#ea-m-io)" pointer-events="none" />`;

  const factoryToMacBus = `
    <g pointer-events="none">
      <line class="ea-bus-flow" x1="476" y1="654" x2="554" y2="654" stroke="#4ADE80" stroke-opacity="0.9" stroke-width="3.2" marker-end="url(#ea-m-io)" />
      <text x="515" y="640" text-anchor="middle" font-size="12.5" font-weight="900" fill="#86EFAC" font-family="ui-monospace, monospace">DEPLOY</text>
    </g>`;

  const factoryIslandSvg = `
    <g id="ea-factory-chamber">
      <rect x="24" y="216" width="452" height="900" rx="28" fill="#050B08" stroke="#4ADE80" stroke-opacity="0.38" stroke-width="2" stroke-dasharray="10 7" pointer-events="none" />
      <g class="bp-node" data-l1="${esc(d.factory.id)}" data-zoom-target="${esc(d.factory.id)}">
        <rect class="bp-card-bg" x="44" y="234" width="412" height="40" rx="10" fill="#091810" stroke="#4ADE80" stroke-opacity="0.52" stroke-width="1.3" />
        <text x="250" y="260" text-anchor="middle" font-size="17.5" font-weight="900" letter-spacing="0.09em" fill="#4ADE80" font-family="ui-monospace, monospace">SOFTWARE FACTORY · ${factoryFiles.length}</text>
      </g>
      ${outerResidualLoop}
      ${factoryStagesSvg}
    </g>
    ${factoryToMacBus}`;

  // ==================== ISLAND 3 (RIGHT): MAC MINI ABSTRACT SCHEMATIC ====================
  const macMiniShellSvg = `
    <g id="ea-mac-chassis" pointer-events="none">
      <rect x="560" y="216" width="1244" height="900" rx="42" fill="#060A13" stroke="url(#ea-mac-rim)" stroke-width="2.6" />
      <rect x="574" y="230" width="1216" height="872" rx="32" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="1.2" />
      <g class="ea-lod-macro-big">
        <circle cx="608" cy="256" r="5.5" fill="#4ADE80" />
        <circle cx="608" cy="256" r="11" fill="#4ADE80" fill-opacity="0.2" />
        <text x="630" y="262" font-size="18.5" font-weight="900" letter-spacing="0.11em" fill="#F8FAFC" font-family="ui-monospace, monospace">MAC MINI · LOCALHOST:41937</text>
        <text x="1772" y="262" text-anchor="end" font-size="14.5" font-weight="800" fill="#94A3B8" font-family="ui-monospace, monospace">${d.totalFiles} FILES · ${(d.totalLoc / 1000).toFixed(0)}K LOC · ROT ${d.avgSystemRot}</text>
      </g>
      <line x1="594" y1="1026" x2="1770" y2="1026" stroke="rgba(74,222,128,0.18)" stroke-dasharray="5 6" />
    </g>`;

  // ==================== 4 SPACIOUS CIRCULAR BRAIN BIOMES INSIDE MAC MINI ====================
  const biomesSvg = EA_BIOMES.map(bm => {
    engineAtlasCameraTargets[bm.id] = { cx: bm.cx, cy: bm.cy, rw: bm.r * 2, rh: bm.r * 2, pad: 1.26 };
    const eng = sysById.get(bm.engineId);
    const utilObjs = bm.utils.map(uid => sysById.get(uid)).filter(Boolean);
    const totalBiomeLoc = (eng?.loc || 0) + utilObjs.reduce((acc, u) => acc + (u.loc || 0), 0);
    const maxBiomeRot = Math.max(eng?.rotScore || 0, ...utilObjs.map(u => u.rotScore || 0));
    const biomeHealthCol = maxBiomeRot >= 50 ? '#FB7185' : (maxBiomeRot >= 30 ? '#FBBF24' : '#4ADE80');

    // Spacious inner spacing: 52px vertical corridor between Brain Core & Utilities, 48px between sibling Utilities!
    const engR = 44;
    const engCx = bm.cx;
    const engCy = bm.cy - 92;
    EA_ANCHORS[bm.engineId] = { x: engCx, y: engCy, r: engR };
    engineAtlasCameraTargets[bm.engineId] = { cx: engCx, cy: engCy, rw: engR * 2, rh: engR * 2, pad: 1.5 };
    engineAtlasCircleObstacles.push({ cx: engCx, cy: engCy, r: engR });

    const uCount = utilObjs.length;
    const uCoords = uCount === 1
      ? [{ cx: bm.cx, cy: bm.cy + 58, r: 58 }]
      : [
          { cx: bm.cx - 78, cy: bm.cy + 58, r: 54 },
          { cx: bm.cx + 78, cy: bm.cy + 58, r: 54 },
        ];

    const macroHints = `
      <g class="ea-lod-util-hint" pointer-events="none">
        <circle cx="${engCx}" cy="${engCy}" r="${engR * 0.62}" fill="none" stroke="${bm.accent}" stroke-width="1.2" />
        ${uCoords.map(uc => `<circle cx="${uc.cx}" cy="${uc.cy}" r="${uc.r * 0.6}" fill="none" stroke="${bm.accent}" stroke-width="1.1" stroke-dasharray="3 4" />`).join('')}
      </g>`;

    const macroOverlay = `
      <g class="ea-lod-macro-big" pointer-events="none">
        <text x="${bm.cx}" y="${bm.cy - 10}" text-anchor="middle" font-size="27" font-weight="900" letter-spacing="0.06em" fill="#F8FAFC">${esc(bm.short)}</text>
        <text x="${bm.cx}" y="${bm.cy + 24}" text-anchor="middle" font-size="17" font-weight="800" fill="${biomeHealthCol}" font-family="ui-monospace, monospace">${(totalBiomeLoc / 1000).toFixed(1)}kL · R${maxBiomeRot}</text>
        <text x="${bm.cx}" y="${bm.cy + 52}" text-anchor="middle" font-size="13.5" font-weight="700" fill="${bm.accent}" font-family="ui-monospace, monospace">${utilObjs.length + 1} cores · zoom in</text>
      </g>`;

    const filaments = uCoords.map(uc => `
      <line class="ea-lod-util" x1="${engCx}" y1="${engCy + engR + 1}" x2="${uc.cx}" y2="${uc.cy - uc.r - 1}"
            stroke="${bm.accent}" stroke-opacity="0.34" stroke-width="1.3" stroke-dasharray="4 4" pointer-events="none" />`).join('');

    const engFiles = [...(eng?.rustFiles || []), ...(eng?.uiFiles || [])];
    const engCol = EA_HEALTH_COL[eng?.health] || '#4ADE80';
    const engWafers = eaRenderFileWafers(engFiles, engCx, engCy - 2, 66, 3, 2, true, eng?.id || bm.engineId);

    const engSvg = eng ? `
      <g class="bp-node ea-lod-util" data-l1="${esc(eng.id)}" data-zoom-target="${esc(eng.id)}" data-biome="${esc(bm.id)}">
        <circle class="bp-card-bg" cx="${engCx}" cy="${engCy}" r="${engR}" fill="#0A0F1A" stroke="${bm.accent}" stroke-opacity="0.78" stroke-width="1.8" />
        <text x="${engCx}" y="${engCy - 22}" text-anchor="middle" font-size="6.2" font-weight="800" letter-spacing="0.09em" fill="${bm.accent}" font-family="ui-monospace, monospace">BRAIN CORE</text>
        <text x="${engCx}" y="${engCy - 9}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#F8FAFC">${esc(eng.name.replace(' Engine', ''))}</text>
        <g class="ea-lod-core-mid">
          <text x="${engCx}" y="${engCy + 9}" text-anchor="middle" font-size="8.4" font-weight="700" fill="${engCol}" font-family="ui-monospace, monospace">${(eng.loc / 1000).toFixed(1)}kL · R${eng.rotScore}</text>
          <text x="${engCx}" y="${engCy + 22}" text-anchor="middle" font-size="6.8" fill="#94A3B8" font-family="ui-monospace, monospace">${engFiles.length} files · ${eng.tests || 0}t</text>
        </g>
        <g class="ea-lod-micro">${engWafers}</g>
      </g>` : '';

    const utilsSvg = utilObjs.map((u, ui) => {
      const uc = uCoords[ui];
      EA_ANCHORS[u.id] = { x: uc.cx, y: uc.cy, r: uc.r };
      engineAtlasCameraTargets[u.id] = { cx: uc.cx, cy: uc.cy, rw: uc.r * 2, rh: uc.r * 2, pad: 1.44 };
      engineAtlasCircleObstacles.push({ cx: uc.cx, cy: uc.cy, r: uc.r });
      const uCol = EA_HEALTH_COL[u.health] || '#4ADE80';
      const uFiles = [...(u.uiFiles || []), ...(u.rustFiles || [])];
      const feats = u.features || [];

      const fShown = feats.slice(0, 6);
      const fOrbR = fShown.length <= 4 ? 10.4 : 8.9;
      const fCols = fShown.length <= 4 ? 2 : 3;
      const fStepX = fOrbR * 2 + 3.4;
      const fStepY = fOrbR * 2 + 2.0;
      const fRows = Math.ceil(fShown.length / fCols);
      const fBaseY = uc.cy - 12;
      const featPetals = fShown.map((f, fi) => {
        const row = Math.floor(fi / fCols);
        const colsInRow = row === fRows - 1 ? (fShown.length - row * fCols) : fCols;
        const col = fi % fCols;
        const fcx = uc.cx + (col - (colsInRow - 1) / 2) * fStepX;
        const fcy = fBaseY + row * fStepY;
        const isWarn = String(f.name || '').includes('⚠') || f.status === 'rotted';
        const [l1, l2] = eaWrapTwoLines(f.name, 11);
        return `
          <g class="bp-feat" data-l1="${esc(u.id)}" data-feat-idx="${fi}" data-zoom-target="${esc(u.id)}">
            <circle cx="${fcx.toFixed(1)}" cy="${fcy.toFixed(1)}" r="${fOrbR}"
                    fill="${isWarn ? 'rgba(251,113,133,0.18)' : '#0B1322'}"
                    stroke="${isWarn ? '#FB7185' : 'rgba(56,189,248,0.48)'}" stroke-width="0.72" />
            <text x="${fcx.toFixed(1)}" y="${(l2 ? fcy - 1.1 : fcy + 1.1).toFixed(1)}" text-anchor="middle" font-size="2.85" font-weight="700" fill="${isWarn ? '#FDA4AF' : '#F1F5F9'}">${esc(l1)}</text>
            ${l2 ? `<text x="${fcx.toFixed(1)}" y="${(fcy + 2.9).toFixed(1)}" text-anchor="middle" font-size="2.75" font-weight="600" fill="${isWarn ? '#FDA4AF' : '#CBD5E1'}">${esc(l2)}</text>` : ''}
          </g>`;
      }).join('');

      const wafersTopY = fBaseY + (fRows - 1) * fStepY + fOrbR + 2.8;
      const uWafers = eaRenderFileWafers(uFiles, uc.cx, wafersTopY, uc.r * 1.16, 3, 2, true, u.id);

      return `
        <g class="bp-node ea-lod-util" data-l1="${esc(u.id)}" data-zoom-target="${esc(u.id)}" data-biome="${esc(bm.id)}">
          <circle class="bp-card-bg" cx="${uc.cx}" cy="${uc.cy}" r="${uc.r}" fill="#080D16" stroke="${uCol}" stroke-opacity="0.52" stroke-width="1.5" />
          <text x="${uc.cx}" y="${uc.cy - 33}" text-anchor="middle" font-size="5.8" font-weight="800" letter-spacing="0.08em" fill="#64748B" font-family="ui-monospace, monospace">UTILITY · ${feats.length} FEATS</text>
          <text x="${uc.cx}" y="${uc.cy - 22}" text-anchor="middle" font-size="9.0" font-weight="800" fill="#F8FAFC">${esc(u.name)}</text>
          <g class="ea-lod-util-mid">
            <text x="${uc.cx}" y="${uc.cy + 4}" text-anchor="middle" font-size="8.4" font-weight="700" fill="${uCol}" font-family="ui-monospace, monospace">${(u.loc / 1000).toFixed(1)}kL · R${u.rotScore}</text>
            <text x="${uc.cx}" y="${uc.cy + 17}" text-anchor="middle" font-size="6.9" fill="#94A3B8" font-family="ui-monospace, monospace">${uFiles.length} files · ${feats.length} feats</text>
          </g>
          <g class="ea-lod-feat">${featPetals}</g>
          <g class="ea-lod-micro">${uWafers}</g>
        </g>`;
    }).join('');

    return `
      <g class="ea-biome" data-biome-id="${esc(bm.id)}">
        <circle class="ea-biome-ring" data-l1="${esc(bm.id)}" data-zoom-target="${esc(bm.id)}"
                cx="${bm.cx}" cy="${bm.cy}" r="${bm.r}"
                fill="${bm.tint}" stroke="${bm.accent}" stroke-opacity="0.44" stroke-width="2.2" stroke-dasharray="10 6" />
        <text class="ea-lod-util ea-biome-title" data-biome-label="${esc(bm.id)}" x="${bm.cx}" y="${bm.cy - bm.r - 14}" text-anchor="middle" font-size="11.5" font-weight="800" letter-spacing="0.1em" fill="${bm.accent}" font-family="ui-monospace, monospace">${esc(bm.name.toUpperCase())} · ${(totalBiomeLoc / 1000).toFixed(1)}K LOC</text>
        ${macroHints}
        ${macroOverlay}
        ${filaments}
        ${engSvg}
        ${utilsSvg}
      </g>`;
  }).join('');

  // ==================== LOCAL MAC MINI SSD DATABASES ====================
  const localDbs = (d.databases || []).filter(b => b.id !== 'db_media');
  const dbW = 276;
  const dbH = 66;
  const dbGap = 20;
  const dbTotalW = localDbs.length * dbW + Math.max(0, localDbs.length - 1) * dbGap;
  const dbStartX = 1182 - dbTotalW / 2;
  const dbY = 1038;

  const localDbsSvg = localDbs.map((db, idx) => {
    const x = dbStartX + idx * (dbW + dbGap);
    const cx = x + dbW / 2;
    EA_ANCHORS[db.id] = { x: cx, y: dbY, r: 12 };
    engineAtlasCameraTargets[db.id] = { cx, cy: dbY + dbH / 2, rw: dbW, rh: dbH, pad: 1.65 };
    const shortName = db.name.replace('Japanese ', '').replace(' Store', '').replace(' Collection', '');
    const shortSize = String(db.sizeLabel || 'Live').replace(' on disk', '').replace('Live via ', '');
    const stores = (db.stores || []).slice(0, 3);
    const storeChips = stores.map((st, si) => {
      const sy = dbY + 23 + si * 12.5;
      return `
        <rect x="${x + 8}" y="${sy}" width="${dbW - 16}" height="10.2" rx="2.4" fill="#040806" stroke="rgba(74,222,128,0.34)" stroke-width="0.6" />
        <text x="${x + 12}" y="${sy + 7.4}" font-size="5.6" font-weight="600" fill="#86EFAC" font-family="ui-monospace, monospace">${esc(eaTrunc(st, 42))}</text>`;
    }).join('');
    return `
      <g class="bp-node" data-l1="${esc(db.id)}" data-zoom-target="${esc(db.id)}">
        <rect class="bp-card-bg" x="${x}" y="${dbY}" width="${dbW}" height="${dbH}" rx="11"
              fill="#07130D" stroke="#4ADE80" stroke-opacity="0.52" stroke-width="1.5" />
        <g class="ea-lod-util-mid">
          <text x="${cx}" y="${dbY + 28}" text-anchor="middle" font-size="15.5" font-weight="800" fill="#F8FAFC">${esc(shortName)}</text>
          <text x="${cx}" y="${dbY + 50}" text-anchor="middle" font-size="13.5" font-weight="800" fill="#4ADE80" font-family="ui-monospace, monospace">${esc(shortSize)}</text>
        </g>
        <g class="ea-lod-feat">
          <text x="${cx}" y="${dbY + 15}" text-anchor="middle" font-size="8.4" font-weight="800" fill="#4ADE80" font-family="ui-monospace, monospace">${esc(db.name)} (${esc(shortSize)})</text>
          ${storeChips}
        </g>
      </g>`;
  }).join('');

  // ==================== EXTERNAL INTEGRATIONS FOOTER ====================
  const extWeb = extById.get('ext_web');
  const extAnki = extById.get('ext_anki');
  EA_ANCHORS.ext_web = { x: 896, y: 1162, r: 16 };
  EA_ANCHORS.ext_anki = { x: 1474, y: 1162, r: 16 };
  engineAtlasCameraTargets.ext_web = { cx: 896, cy: 1162, rw: 460, rh: 50, pad: 1.8 };
  engineAtlasCameraTargets.ext_anki = { cx: 1474, cy: 1162, rw: 400, rh: 50, pad: 1.8 };

  const bottomExternalsSvg = `
    <g id="ea-bottom-externals">
      ${extWeb ? `
        <line x1="896" y1="1116" x2="896" y2="1138" stroke="#A78BFA" stroke-opacity="0.48" stroke-width="1.8" stroke-dasharray="4 4" pointer-events="none" />
        <g class="bp-node" data-l1="ext_web" data-zoom-target="ext_web">
          <rect class="bp-card-bg" x="666" y="1138" width="460" height="48" rx="24" fill="#0B0E17" stroke="#A78BFA" stroke-opacity="0.52" stroke-width="1.5" />
          <text x="896" y="1168" text-anchor="middle" font-size="16.5" font-weight="800" fill="#E2E8F0">External APIs · YT · Kitsunekko · AniList</text>
        </g>` : ''}
      ${extAnki ? `
        <line x1="1474" y1="1116" x2="1474" y2="1138" stroke="#F472B6" stroke-opacity="0.48" stroke-width="1.8" stroke-dasharray="4 4" pointer-events="none" />
        <g class="bp-node" data-l1="ext_anki" data-zoom-target="ext_anki">
          <rect class="bp-card-bg" x="1274" y="1138" width="400" height="48" rx="24" fill="#130A11" stroke="#F472B6" stroke-opacity="0.52" stroke-width="1.5" />
          <text x="1474" y="1168" text-anchor="middle" font-size="16.5" font-weight="800" fill="#FBCFE8">Local Anki Desktop (:8765)</text>
        </g>` : ''}
    </g>`;

  // ==================== VERIFIED DATA-FLOW ARCS ====================
  const edgesSvg = (d.l1Flows || []).map((fl, idx) => {
    const a = EA_ANCHORS[fl.from];
    const b = EA_ANCHORS[fl.to];
    if (!a || !b) return '';
    const col = EA_FLOW_COL[fl.kind] || '#38BDF8';
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;
    const x1 = a.x + ux * (a.r || 16);
    const y1 = a.y + uy * (a.r || 16);
    const x2 = b.x - ux * ((b.r || 16) + 5);
    const y2 = b.y - uy * ((b.r || 16) + 5);
    const bend = Math.min(46, dist * 0.13) * ((idx % 2 === 0) ? 1 : -1);
    const mx = (x1 + x2) / 2 - uy * bend;
    const my = (y1 + y2) / 2 + ux * bend;
    const pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    const lx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
    const ly = 0.25 * y1 + 0.5 * my + 0.25 * y2;
    engineAtlasEdgeMeta.push({ idx, from: fl.from, to: fl.to, label: fl.label, col, lx, ly });
    return `
      <g class="bp-edge" data-edge-idx="${idx}" data-from="${esc(fl.from)}" data-to="${esc(fl.to)}">
        <path d="${pathD}" fill="none" stroke="${col}" stroke-width="1.6"
              stroke-opacity="0.22"
              stroke-dasharray="${fl.kind === 'rpc' ? '6 5' : 'none'}"
              marker-end="url(#ea-m-${esc(fl.kind)})" />
      </g>`;
  }).join('');

  // ==================== LIVE BLUEPRINT WORKSPACE OVERLAY (PROPOSED ORBS & ARCS) ====================
  const activeBp = eaActiveBlueprint(d);
  let bpLayerSvg = '';
  if (activeBp) {
    const bpAccent = activeBp.accent || '#22D3EE';
    const bpR = 38;
    const bpNodesSvg = (activeBp.nodes || []).map(n => {
      const cx = Number(n.x || 1142);
      const cy = Number(n.y || 560);
      EA_ANCHORS[n.id] = { x: cx, y: cy, r: bpR };
      engineAtlasCameraTargets[n.id] = { cx, cy, rw: bpR * 3.4, rh: bpR * 3.4, pad: 1.65 };
      engineAtlasCircleObstacles.push({ cx, cy, r: bpR + 4 });
      const [l1, l2] = eaWrapTwoLines(n.short || n.label, 12);
      const tCount = (n.touchFiles || []).length;
      return `
        <g class="bp-node ea-bp-node" data-l1="${esc(n.id)}" data-bp-node="${esc(n.id)}" data-bp-phase="${esc(n.phase || 'P1')}" data-zoom-target="${esc(n.id)}">
          <circle cx="${cx}" cy="${cy}" r="${bpR + 5}" fill="none" stroke="${bpAccent}" stroke-opacity="0.28" stroke-width="1.3" stroke-dasharray="4 4" pointer-events="none" />
          <circle class="bp-card-bg ea-bp-ring" cx="${cx}" cy="${cy}" r="${bpR}" fill="#05131C" fill-opacity="0.94" stroke="${bpAccent}" stroke-opacity="0.86" stroke-width="2" stroke-dasharray="7 4" />
          <rect x="${cx - 14}" y="${cy - bpR - 8}" width="28" height="14" rx="7" fill="#061924" stroke="${bpAccent}" stroke-width="1.1" />
          <text x="${cx}" y="${cy - bpR + 1.8}" text-anchor="middle" font-size="8.2" font-weight="900" fill="#67E8F9" font-family="ui-monospace, monospace">${esc(n.phase || 'P1')}</text>
          <text x="${cx}" y="${l2 ? cy - 2 : cy + 4}" text-anchor="middle" font-size="10.2" font-weight="800" fill="#E0F2FE">${esc(l1)}</text>
          ${l2 ? `<text x="${cx}" y="${cy + 11.5}" text-anchor="middle" font-size="9.8" font-weight="700" fill="#A5F3FC">${esc(l2)}</text>` : ''}
          <text x="${cx}" y="${cy + 25}" text-anchor="middle" font-size="7.4" font-weight="700" fill="#38BDF8" font-family="ui-monospace, monospace">✦ ${tCount} ${tCount === 1 ? 'file' : 'files'}</text>
        </g>`;
    }).join('');

    const bpEdgesSvg = (activeBp.edges || []).map((fl, bidx) => {
      const a = EA_ANCHORS[fl.from];
      const b = EA_ANCHORS[fl.to];
      if (!a || !b) return '';
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ux = dx / dist;
      const uy = dy / dist;
      const x1 = a.x + ux * (a.r || 18);
      const y1 = a.y + uy * (a.r || 18);
      const x2 = b.x - ux * ((b.r || 18) + 6);
      const y2 = b.y - uy * ((b.r || 18) + 6);
      const bend = Math.min(44, dist * 0.14) * ((bidx % 2 === 0) ? 1 : -1);
      const mx = (x1 + x2) / 2 - uy * bend;
      const my = (y1 + y2) / 2 + ux * bend;
      const pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      const lx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
      const ly = 0.25 * y1 + 0.5 * my + 0.25 * y2;
      const eIdx = engineAtlasEdgeMeta.length;
      engineAtlasEdgeMeta.push({ idx: eIdx, from: fl.from, to: fl.to, label: `✦ ${fl.label}`, col: bpAccent, lx, ly, isBp: true, phase: fl.phase || 'P1' });
      return `
        <g class="bp-edge ea-bp-edge" data-edge-idx="${eIdx}" data-from="${esc(fl.from)}" data-to="${esc(fl.to)}" data-bp-phase="${esc(fl.phase || 'P1')}">
          <path d="${pathD}" fill="none" stroke="${bpAccent}" stroke-width="2.1"
                stroke-opacity="0.62" marker-end="url(#ea-m-bp)" />
        </g>`;
    }).join('');

    bpLayerSvg = `<g id="ea-blueprint-layer">${bpEdgesSvg}${bpNodesSvg}</g>`;
  }

  svg.innerHTML = `${defs}${bgGrid}${cloudflareIslandSvg}${macMiniShellSvg}${factoryIslandSvg}${bottomExternalsSvg}${edgesSvg}${biomesSvg}${localDbsSvg}${bpLayerSvg}<g id="ea-edge-labels" pointer-events="none"></g><g id="ea-live-layer"></g>`;
  eaBindSvgEvents(svg);
  if (engineAtlasLiveForgeState) eaRenderLiveForgeOverlay();
}

function eaApplyL1Highlights() {
  const svg = $('#engine-atlas-svg');
  const d = engineAtlasData;
  if (!svg || !d) return;
  const hid = engineAtlasHoverId;
  const nbrs = hid ? eaNeighbors(d, hid) : null;

  svg.classList.toggle('bp-off', !engineAtlasBpOn);

  svg.querySelectorAll('.bp-node').forEach(el => {
    const id = el.dataset.l1;
    const isBp = el.classList.contains('ea-bp-node');
    const phase = el.dataset.bpPhase || '';
    let dim = false;
    if (isBp && engineAtlasBpPhase !== 'ALL' && phase !== engineAtlasBpPhase) {
      dim = true;
    } else if (nbrs) {
      dim = !nbrs.has(id);
    } else if (engineAtlasRotXray) {
      const sys = (d.systems || []).find(s => s.id === id);
      dim = !sys || sys.health === 'healthy';
    }
    el.classList.toggle('dim', dim);
    if (isBp) el.classList.toggle('is-selected', id === engineAtlasBpSelectedId);
  });

  svg.querySelectorAll('.ea-biome').forEach(el => {
    const bid = el.dataset.biomeId;
    if (!nbrs) {
      el.classList.remove('dim');
      return;
    }
    const bm = EA_BIOMES.find(b => b.id === bid);
    const touched = bm && (nbrs.has(bid) || nbrs.has(bm.engineId) || bm.utils.some(u => nbrs.has(u)));
    el.classList.toggle('dim', !touched);
  });

  const labelLayer = svg.querySelector('#ea-edge-labels');
  const hotLabels = [];
  const bmHover = EA_BIOMES.find(b => b.id === hid);
  const hotSet = bmHover ? new Set([bmHover.engineId, ...bmHover.utils]) : (hid ? new Set([hid]) : null);

  svg.querySelectorAll('.bp-edge').forEach(el => {
    const from = el.dataset.from;
    const to = el.dataset.to;
    const isBp = el.classList.contains('ea-bp-edge');
    const phase = el.dataset.bpPhase || '';
    if (isBp && (!engineAtlasBpOn || (engineAtlasBpPhase !== 'ALL' && phase !== engineAtlasBpPhase))) {
      el.classList.remove('hot');
      el.classList.add('dim');
      return;
    }
    const hot = !!hotSet && (hotSet.has(from) || hotSet.has(to));
    const dim = !!hotSet && !hot;
    el.classList.toggle('hot', hot);
    el.classList.toggle('dim', dim);
    if (hot) {
      const meta = engineAtlasEdgeMeta[Number(el.dataset.edgeIdx)];
      if (meta) hotLabels.push(meta);
    }
  });

  if (labelLayer) {
    // Sleek minimal tags + circle-repulsion + 2D de-overlap solver so tags NEVER cover circle rims or each other!
    const placed = hotLabels.map(m => {
      const w = Math.max(54, m.label.length * 4.5 + 12);
      const h = 14;
      return { ...m, x: m.lx, y: m.ly, w, h };
    });
    for (let iter = 0; iter < 10; iter++) {
      // 1. Repel gently outside any Brain Core or Utility circle so text never covers a circle rim
      for (const p of placed) {
        for (const obs of engineAtlasCircleObstacles) {
          const dx = p.x - obs.cx;
          const dy = p.y - obs.cy;
          const dist = Math.hypot(dx, dy) || 0.01;
          const minDist = obs.r + p.h * 0.72 + 4;
          if (dist < minDist) {
            const push = (minDist - dist) * 0.65;
            p.x += (dx / dist) * push;
            p.y += (dy / dist) * push;
          }
        }
      }
      // 2. De-overlap label-to-label
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i];
          const b = placed[j];
          const ox = (a.w / 2 + b.w / 2 + 5) - Math.abs(a.x - b.x);
          const oy = (a.h / 2 + b.h / 2 + 4) - Math.abs(a.y - b.y);
          if (ox > 0 && oy > 0) {
            if (oy <= ox) {
              const dir = a.y <= b.y ? -1 : 1;
              a.y += dir * (oy / 2 + 0.8);
              b.y -= dir * (oy / 2 + 0.8);
            } else {
              const dir = a.x <= b.x ? -1 : 1;
              a.x += dir * (ox / 2 + 0.8);
              b.x -= dir * (ox / 2 + 0.8);
            }
          }
        }
      }
    }
    labelLayer.innerHTML = placed.map(m => `
      <g transform="translate(${(m.x - m.w / 2).toFixed(1)}, ${(m.y - m.h / 2).toFixed(1)})">
        <rect width="${m.w.toFixed(1)}" height="${m.h}" rx="3.5" fill="rgba(4,7,13,0.92)" stroke="${m.col}" stroke-opacity="0.72" stroke-width="0.9" />
        <text x="${(m.w / 2).toFixed(1)}" y="9.8" text-anchor="middle" font-size="7.2" font-weight="700" fill="#E2E8F0" font-family="ui-monospace, monospace">${esc(m.label)}</text>
      </g>`).join('');
  }
}

function eaUpdateReadout(hoverId = null, featObj = null, customText = '') {
  const el = $('#engine-atlas-readout');
  const d = engineAtlasData;
  if (!el || !d) return;
  if (customText) {
    el.innerHTML = `<span><b>Inspect</b> — ${esc(customText)}</span><span class="ea-readout-hint">Click to view real source · Esc zooms out</span>`;
    return;
  }
  if (!hoverId) {
    el.innerHTML = `<span>Scroll or pinch to zoom · Click any Biome, Utility, or Code Square to inspect live source · Drag to pan</span><span class="ea-readout-hint">0 resets · Esc zooms out</span>`;
    return;
  }
  if (featObj) {
    const parent = (d.systems || []).find(s => s.id === hoverId);
    el.innerHTML = `<span><b>${esc(parent?.name || '')} › ${esc(featObj.name)}</b> — ${esc(featObj.detail || featObj.what || '')}</span><span class="ea-readout-hint">Click to zoom in</span>`;
    return;
  }
  const bm = EA_BIOMES.find(b => b.id === hoverId);
  if (bm) {
    el.innerHTML = `<span><b>${esc(bm.name)}</b> — Click or scroll in to unpack Brain Core, Utilities, circular Features &amp; live source files</span><span class="ea-readout-hint">Zoom into biome</span>`;
    return;
  }
  const bpn = eaFindBpNode(d, hoverId);
  if (bpn) {
    el.innerHTML = `<span><b style="color:#67E8F9">✦ ${esc(bpn.phase)} · ${esc(bpn.label)}</b> — ${esc(bpn.what)}</span><span class="ea-readout-hint">Blueprint · Click to inspect touch files</span>`;
    return;
  }
  if (d.factory && d.factory.id === hoverId) {
    el.innerHTML = `<span><b>${esc(d.factory.name)}</b> — ${esc(d.factory.what || d.factory.tagline)} (${(d.factory.loc / 1000).toFixed(1)}kL · ${d.factory.rustFiles.length} scripts)</span><span class="ea-readout-hint">Click stage to zoom in</span>`;
    return;
  }
  const sys = (d.systems || []).find(s => s.id === hoverId);
  if (sys) {
    const fcnt = sys.uiFiles.length + sys.rustFiles.length;
    el.innerHTML = `<span><b>${esc(sys.name)}</b> — ${esc(sys.what || sys.tagline)}</span><span class="ea-readout-hint">${(sys.loc / 1000).toFixed(1)}kL · ${fcnt} files · ${sys.tests} tests · Rot ${sys.rotScore}/100</span>`;
    return;
  }
  const db = (d.databases || []).find(x => x.id === hoverId);
  if (db) {
    el.innerHTML = `<span><b>${esc(db.name)}</b> — ${esc(db.what || db.kind)}</span><span class="ea-readout-hint">${esc(db.sizeLabel || 'Live')} · Click to inspect paths</span>`;
    return;
  }
  const ex = (d.externals || []).find(x => x.id === hoverId);
  if (ex) {
    el.innerHTML = `<span><b>${esc(ex.name)}</b> — ${esc(ex.sub || '')}</span><span class="ea-readout-hint">External boundary</span>`;
  }
}

function eaFindNearestFileInCenter() {
  const cx = engineAtlasCam.x + engineAtlasCam.w / 2;
  const cy = engineAtlasCam.y + engineAtlasCam.h / 2;
  let bestId = '';
  let bestDist = Infinity;
  for (const [id, spec] of Object.entries(engineAtlasCameraTargets)) {
    if (!spec.fileMeta) continue;
    const dx = Math.abs(cx - spec.cx);
    const dy = Math.abs(cy - spec.cy);
    if (dx <= spec.rw * 0.7 && dy <= spec.rh * 0.7) {
      const dist = Math.hypot(dx, dy);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = id;
      }
    }
  }
  return bestId;
}

function eaApplyCamera() {
  const svg = $('#engine-atlas-svg');
  if (!svg) return;
  svg.setAttribute(
    'viewBox',
    `${engineAtlasCam.x.toFixed(2)} ${engineAtlasCam.y.toFixed(2)} ${engineAtlasCam.w.toFixed(2)} ${engineAtlasCam.h.toFixed(2)}`
  );
  const relZoom = engineAtlasHomeCam.w / engineAtlasCam.w;
  const pctEl = $('#engine-atlas-zoom-reset');
  if (pctEl) pctEl.textContent = `${Math.round(relZoom * 100)}%`;

  const rect = svg.getBoundingClientRect();
  const pxPerUnit = rect.width > 40 ? (rect.width / engineAtlasCam.w) : (1200 / engineAtlasCam.w);
  const lod = pxPerUnit >= 9.5 ? 'code' : (pxPerUnit >= 3.25 ? 'micro' : (pxPerUnit >= 1.85 ? 'feature' : (pxPerUnit >= 1.05 ? 'biome' : 'macro')));
  svg.classList.toggle('lod-macro', lod === 'macro');
  svg.classList.toggle('lod-biome', lod === 'biome');
  svg.classList.toggle('lod-feature', lod === 'feature');
  svg.classList.toggle('lod-micro', lod === 'micro');
  svg.classList.toggle('lod-code', lod === 'code');

  const lodEl = $('#engine-atlas-lod');
  if (lodEl) {
    lodEl.textContent = lod === 'code' ? 'CODE' : (lod === 'micro' ? 'FILES' : (lod === 'feature' ? 'FEATURES' : (lod === 'biome' ? 'BIOMES' : 'MACHINE')));
  }

  // Auto-open live real source Code Viewer when user manually zooms deep onto a file square!
  if (lod === 'code' && !engineAtlasCodeOpenId && !engineAtlasAnimRaf) {
    const hitFile = eaFindNearestFileInCenter();
    if (hitFile) eaOpenCodeLens(hitFile);
  } else if (lod !== 'code' && engineAtlasCodeOpenId && !engineAtlasAnimRaf) {
    eaCloseCodeLens(false);
  }
}

function eaCancelAnim() {
  if (engineAtlasAnimRaf) {
    cancelAnimationFrame(engineAtlasAnimRaf);
    engineAtlasAnimRaf = 0;
  }
}

function eaAnimateTo(targetCam, duration = 360, onDone = null) {
  eaCancelAnim();
  const s = { ...engineAtlasCam };
  const t0 = performance.now();
  const tick = now => {
    const p = Math.min(1, (now - t0) / duration);
    const ease = 1 - Math.pow(1 - p, 3);
    engineAtlasCam.x = s.x + (targetCam.x - s.x) * ease;
    engineAtlasCam.y = s.y + (targetCam.y - s.y) * ease;
    engineAtlasCam.w = s.w + (targetCam.w - s.w) * ease;
    engineAtlasCam.h = s.h + (targetCam.h - s.h) * ease;
    eaApplyCamera();
    if (p < 1) {
      engineAtlasAnimRaf = requestAnimationFrame(tick);
    } else {
      engineAtlasAnimRaf = 0;
      if (typeof onDone === 'function') onDone();
    }
  };
  engineAtlasAnimRaf = requestAnimationFrame(tick);
}

function eaRenderBpHud(d) {
  const hud = $('#engine-atlas-bp-hud');
  if (!hud) return;
  const bp = engineAtlasBpOn ? eaActiveBlueprint(d) : null;
  if (!bp || engineAtlasCodeOpenId) {
    hud.hidden = true;
    return;
  }
  hud.hidden = false;
  const phases = bp.phases || [];
  const pillsHtml = [
    `<button type="button" class="ea-bp-pill${engineAtlasBpPhase === 'ALL' ? ' is-on' : ''}" data-bp-phase-btn="ALL">ALL (${(bp.nodes || []).length})</button>`,
    ...phases.map(p => `<button type="button" class="ea-bp-pill${engineAtlasBpPhase === p.id ? ' is-on' : ''}" data-bp-phase-btn="${esc(p.id)}" title="${esc(p.title)}">${esc(p.id)}</button>`),
  ].join('');

  const selNode = engineAtlasBpSelectedId ? eaFindBpNode(d, engineAtlasBpSelectedId) : null;
  const activePhaseObj = selNode
    ? phases.find(p => p.id === selNode.phase)
    : (engineAtlasBpPhase !== 'ALL' ? phases.find(p => p.id === engineAtlasBpPhase) : null);

  let detailHtml = '';
  if (selNode) {
    const filesHtml = (selNode.touchFiles || []).map(tf => {
      const short = eaShortFile(tf.path);
      if (tf.isNew && !tf.exists) {
        return `<span class="ea-bp-file is-new" title="New file to create: ${esc(tf.path)}">+ ${esc(short)}</span>`;
      }
      return `<button type="button" class="ea-bp-file" data-bp-open-file="${esc(tf.path)}" title="Inspect live source: ${esc(tf.path)}">${esc(short)}</button>`;
    }).join('');
    detailHtml = `
      <div class="ea-bp-detail">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <b style="color:#67E8F9">✦ ${esc(selNode.phase)} · ${esc(selNode.label)}</b>
          <button type="button" class="ea-bp-pill" data-bp-clear-sel="1">✕</button>
        </div>
        <div class="ea-bp-what">${esc(selNode.what)}</div>
        ${activePhaseObj ? `<div class="ea-bp-exit">Exit: ${esc(activePhaseObj.exit)}</div>` : ''}
        <div class="ea-bp-files">${filesHtml}</div>
      </div>`;
  } else if (activePhaseObj) {
    detailHtml = `
      <div class="ea-bp-detail">
        <div class="ea-bp-what"><b style="color:#67E8F9">${esc(activePhaseObj.id)} · ${esc(activePhaseObj.title)}</b></div>
        <div class="ea-bp-exit">Exit: ${esc(activePhaseObj.exit)}</div>
      </div>`;
  } else {
    detailHtml = `<div class="ea-bp-what">${esc(bp.summary || '')}</div>`;
  }

  const bpList = (d && Array.isArray(d.blueprints)) ? d.blueprints.filter(Boolean) : [];
  const bpSwitchHtml = bpList.length > 1
    ? `<div class="ea-bp-phases" style="margin-bottom:6px">${bpList.map(item => {
        const shortName = String(item.shortTitle || item.title || item.id).split('—')[0].split(':')[0].trim().slice(0, 22);
        const isLive = item.status === 'in_progress';
        return `<button type="button" class="ea-bp-pill${item.id === bp.id ? ' on' : ''}" data-bp-pick-id="${esc(item.id)}" title="${esc(item.title || '')} (${esc(item.status || '')})">${isLive ? '● ' : ''}${esc(shortName)}</button>`;
      }).join('')}</div>`
    : '';

  const recentShips = ((bp && Array.isArray(bp.recentShips) && bp.recentShips.length)
    ? bp.recentShips
    : (d && Array.isArray(d.recentShips) ? d.recentShips : [])).slice(0, 5);
  const shipsHtml = recentShips.length
    ? `<div class="ea-bp-detail" style="margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.08)">
        <div style="font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--faint);margin-bottom:4px">Recent Ships</div>
        ${recentShips.map(s => `<div style="font-size:11px;line-height:1.45;color:var(--muted)"><b style="color:var(--text)">${esc(s.title || '')}</b>${s.impact ? ` — ${esc(s.impact)}` : ''}</div>`).join('')}
      </div>`
    : '';

  hud.innerHTML = `
    <div class="ea-bp-hud-hd">
      <span class="ea-bp-hud-title">✦ ${esc(bp.title)}</span>
      <span class="ea-bp-status">${esc(bp.status || 'idea')}</span>
    </div>
    ${bpSwitchHtml}
    <div class="ea-bp-phases">${pillsHtml}</div>
    ${detailHtml}
    ${shipsHtml}`;

  hud.querySelectorAll('[data-bp-pick-id]').forEach(btn => {
    btn.onclick = () => {
      engineAtlasBpId = btn.dataset.bpPickId || '';
      engineAtlasBpPhase = 'ALL';
      engineAtlasBpSelectedId = '';
      renderEngineAtlas(false);
    };
  });

  hud.querySelectorAll('[data-bp-phase-btn]').forEach(btn => {
    btn.onclick = () => {
      engineAtlasBpPhase = btn.dataset.bpPhaseBtn || 'ALL';
      if (engineAtlasBpPhase !== 'ALL' && engineAtlasBpSelectedId) {
        const cur = eaFindBpNode(d, engineAtlasBpSelectedId);
        if (cur && cur.phase !== engineAtlasBpPhase) engineAtlasBpSelectedId = '';
      }
      eaApplyL1Highlights();
      eaRenderBpHud(d);
    };
  });
  const clearBtn = hud.querySelector('[data-bp-clear-sel]');
  if (clearBtn) {
    clearBtn.onclick = () => {
      engineAtlasBpSelectedId = '';
      eaResetCamera(true);
      eaApplyL1Highlights();
      eaRenderBpHud(d);
    };
  }
  hud.querySelectorAll('[data-bp-open-file]').forEach(btn => {
    btn.onclick = () => eaOpenCodeLensByPath(btn.dataset.bpOpenFile);
  });
}

function eaResetCamera(animate = true) {
  eaCloseCodeLens(false);
  engineAtlasFocusId = null;
  engineAtlasFocusBiome = null;
  engineAtlasBpSelectedId = '';
  const home = eaComputeHomeCam();
  if (animate) eaAnimateTo(home, 340);
  else {
    eaCancelAnim();
    Object.assign(engineAtlasCam, home);
    eaApplyCamera();
  }
  eaRenderBreadcrumb(engineAtlasData);
  const backBtn = $('#engine-atlas-back');
  if (backBtn) backBtn.hidden = true;
}

function eaFocusTarget(targetId) {
  const spec = engineAtlasCameraTargets[targetId];
  if (!spec) return;
  if (!spec.fileMeta) eaCloseCodeLens(false);
  const cam = eaFitBox(spec.cx, spec.cy, spec.rw, spec.rh, spec.pad);
  const bm = EA_BIOMES.find(b => b.id === targetId);
  const bpn = eaFindBpNode(engineAtlasData, targetId);
  engineAtlasBpSelectedId = bpn ? bpn.id : '';
  if (bm) {
    engineAtlasFocusBiome = bm.id;
    engineAtlasFocusId = bm.id;
  } else {
    engineAtlasFocusId = targetId;
    engineAtlasFocusBiome = bpn ? bpn.parentBiome : eaBiomeOfNode(targetId);
  }
  eaAnimateTo(cam, 360, () => {
    if (spec.fileMeta) eaOpenCodeLens(targetId);
  });
  eaRenderBreadcrumb(engineAtlasData);
  eaApplyL1Highlights();
  eaRenderBpHud(engineAtlasData);
  const backBtn = $('#engine-atlas-back');
  if (backBtn) backBtn.hidden = false;
}

function eaStepOutCamera() {
  if (engineAtlasCodeOpenId) {
    eaCloseCodeLens(true);
    return true;
  }
  if (engineAtlasFocusId && String(engineAtlasFocusId).startsWith('file::')) {
    const parent = String(engineAtlasFocusId).split('::')[1];
    if (parent && engineAtlasCameraTargets[parent]) {
      eaFocusTarget(parent);
      return true;
    }
  }
  if (engineAtlasFocusId && engineAtlasFocusBiome && engineAtlasFocusId !== engineAtlasFocusBiome) {
    eaFocusTarget(engineAtlasFocusBiome);
    return true;
  }
  if (engineAtlasFocusId || (engineAtlasHomeCam.w / engineAtlasCam.w) > 1.15) {
    eaResetCamera(true);
    return true;
  }
  return false;
}

function eaClientToSvg(svg, clientX, clientY) {
  const ctm = svg.getScreenCTM();
  if (ctm && typeof DOMPoint !== 'undefined') {
    const pt = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: pt.x, y: pt.y };
  }
  const rect = svg.getBoundingClientRect();
  const rx = rect.width ? (clientX - rect.left) / rect.width : 0.5;
  const ry = rect.height ? (clientY - rect.top) / rect.height : 0.5;
  return {
    x: engineAtlasCam.x + rx * engineAtlasCam.w,
    y: engineAtlasCam.y + ry * engineAtlasCam.h,
  };
}

function eaZoomAt(factor, anchorSvgX = null, anchorSvgY = null) {
  eaCancelAnim();
  const curZoom = engineAtlasHomeCam.w / engineAtlasCam.w;
  const nextZoom = Math.min(EA_MAX_ZOOM, Math.max(EA_MIN_ZOOM, curZoom * factor));
  const aspect = eaViewportAspect();
  const nextW = engineAtlasHomeCam.w / nextZoom;
  const nextH = nextW / aspect;
  const ax = anchorSvgX === null ? (engineAtlasCam.x + engineAtlasCam.w / 2) : anchorSvgX;
  const ay = anchorSvgY === null ? (engineAtlasCam.y + engineAtlasCam.h / 2) : anchorSvgY;
  const rx = (ax - engineAtlasCam.x) / engineAtlasCam.w;
  const ry = (ay - engineAtlasCam.y) / engineAtlasCam.h;
  engineAtlasCam.w = nextW;
  engineAtlasCam.h = nextH;
  engineAtlasCam.x = ax - rx * nextW;
  engineAtlasCam.y = ay - ry * nextH;
  eaApplyCamera();
  const backBtn = $('#engine-atlas-back');
  if (backBtn) backBtn.hidden = !(engineAtlasFocusId || nextZoom > 1.15);
}

function eaClearHover() {
  if (engineAtlasHoverId === null && !engineAtlasHoverFeatKey) return;
  engineAtlasHoverId = null;
  engineAtlasHoverFeatKey = '';
  eaApplyL1Highlights();
  eaUpdateReadout(null, null);
}

function eaBindSvgEvents(svg) {
  if (!svg || svg._eaBound) return;
  svg._eaBound = true;

  svg.addEventListener('pointermove', e => {
    if (!engineAtlasData) return;
    if (engineAtlasDrag) {
      const dx = e.clientX - engineAtlasDrag.startX;
      const dy = e.clientY - engineAtlasDrag.startY;
      if (!engineAtlasDrag.moved && Math.hypot(dx, dy) > 4) {
        engineAtlasDrag.moved = true;
        engineAtlasSuppressClick = true;
        engineAtlasUserInteractedAt = Date.now();
        eaCancelAnim();
        svg.classList.add('is-panning');
        try { svg.setPointerCapture(e.pointerId); } catch (_) {}
        eaClearHover();
      }
      if (engineAtlasDrag.moved) {
        const rect = svg.getBoundingClientRect();
        const scale = (rect.width / engineAtlasDrag.camW) || 1;
        engineAtlasCam.x = engineAtlasDrag.camX - dx / scale;
        engineAtlasCam.y = engineAtlasDrag.camY - dy / scale;
        eaApplyCamera();
      }
      return;
    }

    const waferEl = e.target && e.target.closest ? e.target.closest('.ea-wafer') : null;
    if (waferEl && svg.contains(waferEl)) {
      const tip = waferEl.dataset.fileTip || '';
      const key = `file::${tip}`;
      if (engineAtlasHoverFeatKey !== key) {
        engineAtlasHoverFeatKey = key;
        eaUpdateReadout(null, null, tip);
      }
      return;
    }

    const featEl = e.target && e.target.closest ? e.target.closest('.bp-feat') : null;
    if (featEl && svg.contains(featEl)) {
      const sid = featEl.dataset.l1;
      const idx = Number(featEl.dataset.featIdx);
      const featKey = `${sid}::${idx}`;
      if (engineAtlasHoverId !== sid || engineAtlasHoverFeatKey !== featKey) {
        const sys = (engineAtlasData.systems || []).find(s => s.id === sid);
        const feat = sys?.features?.[idx] || null;
        const idChanged = engineAtlasHoverId !== sid;
        engineAtlasHoverId = sid;
        engineAtlasHoverFeatKey = featKey;
        if (idChanged) eaApplyL1Highlights();
        eaUpdateReadout(sid, feat);
      }
      return;
    }

    const nodeEl = e.target && e.target.closest ? e.target.closest('.bp-node') : null;
    if (nodeEl && svg.contains(nodeEl)) {
      const nid = nodeEl.dataset.l1;
      const stageName = nodeEl.dataset.stageName || '';
      const stageKey = stageName ? `stage::${stageName}` : '';
      if (nid && (engineAtlasHoverId !== nid || engineAtlasHoverFeatKey !== stageKey)) {
        const idChanged = engineAtlasHoverId !== nid;
        engineAtlasHoverId = nid;
        engineAtlasHoverFeatKey = stageKey;
        if (idChanged) eaApplyL1Highlights();
        if (stageName) eaUpdateReadout(null, null, `${stageName} — ${nodeEl.dataset.stageSub || ''}`);
        else eaUpdateReadout(nid, null);
      }
      return;
    }

    const ringEl = e.target && e.target.closest ? e.target.closest('.ea-biome-ring') : null;
    if (ringEl && svg.contains(ringEl)) {
      const bid = ringEl.dataset.l1;
      if (bid && (engineAtlasHoverId !== bid || engineAtlasHoverFeatKey !== '')) {
        engineAtlasHoverId = bid;
        engineAtlasHoverFeatKey = '';
        eaApplyL1Highlights();
        eaUpdateReadout(bid, null);
      }
      return;
    }

    eaClearHover();
  });

  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    engineAtlasDrag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      camX: engineAtlasCam.x,
      camY: engineAtlasCam.y,
      camW: engineAtlasCam.w,
      camH: engineAtlasCam.h,
      moved: false,
    };
    engineAtlasSuppressClick = false;
  });

  const endPan = () => {
    if (!engineAtlasDrag) return;
    const pid = engineAtlasDrag.pointerId;
    const moved = engineAtlasDrag.moved;
    engineAtlasDrag = null;
    svg.classList.remove('is-panning');
    try { if (svg.hasPointerCapture && svg.hasPointerCapture(pid)) svg.releasePointerCapture(pid); } catch (_) {}
    if (moved) setTimeout(() => { engineAtlasSuppressClick = false; }, 0);
  };
  svg.addEventListener('pointerup', endPan);
  svg.addEventListener('pointercancel', endPan);

  svg.addEventListener('pointerleave', () => {
    if (engineAtlasDrag) return;
    eaClearHover();
  });

  svg.addEventListener('wheel', e => {
    if (!engineAtlasData) return;
    e.preventDefault();
    engineAtlasUserInteractedAt = Date.now();
    const pt = eaClientToSvg(svg, e.clientX, e.clientY);
    const dy = Math.max(-180, Math.min(180, e.deltaY));
    const factor = Math.exp(-dy * (e.ctrlKey ? 0.008 : 0.0022));
    eaZoomAt(factor, pt.x, pt.y);
  }, { passive: false });

  svg.addEventListener('dblclick', e => {
    const hit = e.target && e.target.closest ? e.target.closest('[data-zoom-target]') : null;
    if (!hit) eaResetCamera(true);
  });

  svg.addEventListener('click', e => {
    if (engineAtlasSuppressClick) {
      engineAtlasSuppressClick = false;
      return;
    }
    const targetEl = e.target && e.target.closest ? e.target.closest('[data-zoom-target]') : null;
    if (targetEl && svg.contains(targetEl)) {
      const tid = targetEl.dataset.zoomTarget;
      if (tid) {
        eaClearHover();
        eaFocusTarget(tid);
      }
    }
  });
}

function eaRenderBreadcrumb(d) {
  const crumb = $('#engine-atlas-crumb');
  if (!crumb) return;
  const parts = [];
  if (!engineAtlasFocusId) {
    parts.push(`<span class="ea-crumb-cur">Factory · Cloudflare · Mac mini</span>`);
  } else {
    parts.push(`<button type="button" class="ea-crumb-btn" data-ea-crumb="root">Overview</button>`);
    if (engineAtlasFocusBiome && engineAtlasFocusId !== engineAtlasFocusBiome) {
      parts.push(`<span class="ea-crumb-sep">›</span>`);
      parts.push(`<button type="button" class="ea-crumb-btn" data-ea-crumb="${esc(engineAtlasFocusBiome)}">${esc(eaNodeTitle(d, engineAtlasFocusBiome))}</button>`);
    }
    if (String(engineAtlasFocusId).startsWith('file::')) {
      const parentId = String(engineAtlasFocusId).split('::')[1];
      if (parentId && parentId !== engineAtlasFocusBiome && engineAtlasCameraTargets[parentId]) {
        parts.push(`<span class="ea-crumb-sep">›</span>`);
        parts.push(`<button type="button" class="ea-crumb-btn" data-ea-crumb="${esc(parentId)}">${esc(eaNodeTitle(d, parentId))}</button>`);
      }
    }
    parts.push(`<span class="ea-crumb-sep">›</span>`);
    parts.push(`<span class="ea-crumb-cur">${esc(eaNodeTitle(d, engineAtlasFocusId))}</span>`);
  }
  crumb.innerHTML = parts.join('');
  crumb.querySelectorAll('[data-ea-crumb]').forEach(btn => {
    btn.onclick = () => {
      const dest = btn.dataset.eaCrumb;
      if (dest === 'root') eaResetCamera(true);
      else eaFocusTarget(dest);
    };
  });
}

function renderEngineAtlas(forceReset = false) {
  const l1Wrap = $('#engine-atlas-l1');
  const l2Wrap = $('#engine-atlas-l2');
  const backBtn = $('#engine-atlas-back');
  const rotBtn = $('#engine-atlas-rot');
  const bpBtn = $('#engine-atlas-bp');
  const kpiEl = $('#engine-atlas-kpi');
  if (!l1Wrap) return;

  if (l2Wrap) l2Wrap.hidden = true;
  l1Wrap.hidden = false;

  if (bpBtn) {
    const bp = eaActiveBlueprint(engineAtlasData);
    bpBtn.hidden = !bp;
    bpBtn.textContent = engineAtlasBpOn ? '✦ Blueprints: On' : '✦ Blueprints: Off';
    bpBtn.classList.toggle('is-on', engineAtlasBpOn);
  }

  if (rotBtn) {
    rotBtn.textContent = engineAtlasRotXray ? 'Rot X-Ray: On' : 'Rot X-Ray: Off';
    rotBtn.classList.toggle('danger', engineAtlasRotXray);
    rotBtn.classList.toggle('sec', !engineAtlasRotXray);
  }

  if (engineAtlasError && !engineAtlasData) {
    if (kpiEl) kpiEl.textContent = engineAtlasError;
    return;
  }
  const d = engineAtlasData;
  if (!d) return;

  if (kpiEl) {
    const rotCol = d.avgSystemRot >= 50 ? 'var(--cli-err)' : (d.avgSystemRot >= 30 ? 'var(--cli-warn)' : 'var(--cli-ok)');
    kpiEl.innerHTML = `<b>${d.totalFiles}</b> files · <b>${(d.totalLoc / 1000).toFixed(1)}k</b> LOC · Rot <b style="color:${rotCol}">${d.avgSystemRot}/100</b> · <b style="color:var(--cli-ok)">${d.verifiedFlowCount}/${d.totalFlowCount}</b> links`;
  }
  eaBuildWorldSvgOnce(d);
  if (forceReset && !engineAtlasFocusId) {
    eaResetCamera(false);
  } else {
    eaComputeHomeCam();
    eaApplyCamera();
  }
  if (backBtn) {
    backBtn.textContent = '← Zoom Out';
    backBtn.hidden = !(engineAtlasFocusId || (engineAtlasHomeCam.w / engineAtlasCam.w) > 1.15);
  }
  eaRenderBreadcrumb(d);
  eaApplyL1Highlights();
  eaRenderBpHud(d);
  eaRenderLiveForgeOverlay();
  eaUpdateReadout(engineAtlasHoverId, null);
}

/* ================= LIVE REACTIVE FORGE OVERLAY (WORKERS, HEAT & SIGNAL ARCS ON ATLAS) ================= */
function eaFindFileTargetId(relPath) {
  const clean = String(relPath || '').trim().replace(/^\/+/, '');
  if (!clean) return '';
  const suffix = `::${clean}`;
  for (const id of Object.keys(engineAtlasCameraTargets)) {
    if (id.startsWith('file::') && id.endsWith(suffix)) return id;
  }
  const base = eaShortFile(clean);
  if (base) {
    for (const id of Object.keys(engineAtlasCameraTargets)) {
      if (id.startsWith('file::') && id.endsWith(`/${base}`)) return id;
    }
  }
  // Biome heuristic fallback for brand-new files not yet in chart_semantics.json
  if (clean.includes('forge') || clean.includes('atlas') || clean.includes('seed')) return 'util_ops';
  if (clean.includes('anki') || clean.includes('card')) return 'util_anki';
  if (clean.includes('dict') || clean.includes('grammar') || clean.includes('vocab') || clean.includes('morph')) return 'biome_jp';
  if (clean.includes('arena') || clean.includes('profile') || clean.includes('compare') || clean.includes('dm')) return 'biome_3d';
  if (clean.includes('yt') || clean.includes('sub') || clean.includes('player') || clean.includes('media')) return 'biome_auto';
  return 'mac_mini';
}

function eaTargetCoord(targetId) {
  if (!targetId) return null;
  const cam = engineAtlasCameraTargets[targetId];
  if (cam) return { x: cam.cx, y: cam.cy, r: Math.max(10, Math.min(28, (cam.rw || 20) * 0.45)) };
  const anc = EA_ANCHORS[targetId];
  if (anc) return { x: anc.x, y: anc.y, r: anc.r || 18 };
  return null;
}

function eaRenderLiveForgeOverlay() {
  const layer = $('#ea-live-layer');
  if (!layer) return;
  const st = engineAtlasLiveForgeState;
  if (!st || !engineAtlasData) {
    layer.innerHTML = '';
    return;
  }

  const heat = Array.isArray(st.atlas_heat) ? st.atlas_heat : [];
  const members = Array.isArray(st.members) ? st.members : [];
  const arcs = Array.isArray(st.arcs) ? st.arcs : [];

  const chunks = [];
  const agentPos = new Map();
  const seenHotCoords = new Set();

  // 1. Pulsing heat halos on actively mutated / dirty files
  heat.slice(0, 14).forEach(h => {
    const tid = eaFindFileTargetId(h.path);
    const pt = eaTargetCoord(tid);
    if (!pt) return;
    const key = `${Math.round(pt.x)},${Math.round(pt.y)}`;
    if (seenHotCoords.has(key)) return;
    seenHotCoords.add(key);

    const isGpt = String(h.provider || '').toLowerCase() === 'gpt';
    const isWorkspace = h.agent === 'workspace';
    const col = isGpt ? '#34D399' : (isWorkspace ? '#F59E0B' : '#38BDF8');
    const r0 = Math.max(11, Math.min(22, pt.r));
    const diffStat = (h.added || h.removed) ? ` (+${h.added}/-${h.removed})` : '';
    const tip = `${h.path}${diffStat} · ${h.agent}`;

    chunks.push(`
      <g class="ea-live-hot" data-zoom-target="${esc(tid)}" style="cursor:pointer">
        <title>${esc(tip)}</title>
        <circle class="ea-live-ring" cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${r0.toFixed(1)}" stroke="${col}" />
        <circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${(r0 * 0.55).toFixed(1)}" fill="${col}" fill-opacity="0.28" stroke="${col}" stroke-width="1.6" />
      </g>`);
  });

  // 2. Floating Worker Orbit Badges tethered to the exact file/biome each active worker is touching
  const activeWorkers = members.filter(m => !m.killed && m.state !== 'killed' && (m.state === 'working' || (Array.isArray(m.touched_files) && m.touched_files.length)));
  activeWorkers.slice(0, 8).forEach((m, idx) => {
    const fp = (Array.isArray(m.touched_files) && m.touched_files[0]) || m.preview_file || '';
    const tid = fp ? eaFindFileTargetId(fp) : (m.name === 'coordinator' ? 'util_ops' : 'biome_auto');
    const pt = eaTargetCoord(tid);
    if (!pt) return;

    const isGpt = String(m.provider || '').toLowerCase() === 'gpt';
    const isWorking = m.state === 'working';
    const col = isGpt ? '#34D399' : '#38BDF8';
    const angle = (-0.75 + idx * 0.85);
    const ox = Math.cos(angle) * 62;
    const oy = Math.sin(angle) * 44 - 16;
    const bx = Math.max(82, Math.min(EA_WORLD.w - 82, pt.x + ox));
    const by = Math.max(46, Math.min(EA_WORLD.h - 46, pt.y + oy));
    agentPos.set(m.name, { x: bx, y: by, col });

    const label = m.name === 'coordinator' ? 'Architect' : `@${m.name}`;
    const tag = isGpt ? 'GPT' : 'AGY';
    const fullLbl = `${tag} · ${label}`;
    const bw = Math.max(76, fullLbl.length * 6.4 + 22);
    const bh = 22;

    chunks.push(`
      <g class="ea-live-worker" data-zoom-target="${esc(tid)}" style="cursor:pointer">
        <path class="ea-live-tether" d="M ${bx.toFixed(1)} ${by.toFixed(1)} Q ${((bx + pt.x) / 2).toFixed(1)} ${(Math.min(by, pt.y) - 18).toFixed(1)} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}" stroke="${col}" stroke-opacity="${isWorking ? '0.92' : '0.45'}" />
        <g class="ea-live-badge" transform="translate(${(bx - bw / 2).toFixed(1)}, ${(by - bh / 2).toFixed(1)})">
          <rect width="${bw.toFixed(1)}" height="${bh}" rx="11" fill="rgba(7,10,16,0.92)" stroke="${col}" stroke-width="${isWorking ? '1.8' : '1.1'}" />
          <circle cx="10" cy="11" r="3.4" fill="${col}" fill-opacity="${isWorking ? '1' : '0.55'}" />
          <text x="19" y="14.4" font-size="9.5" font-weight="800" fill="#F8FAFC" font-family="ui-monospace, monospace">${esc(fullLbl)}</text>
        </g>
      </g>`);
  });

  // 3. Inter-agent signal arcs sweeping across the Atlas when agents @mention each other
  arcs.slice(-6).forEach((a, idx) => {
    const p1 = agentPos.get(a.from);
    const p2 = agentPos.get(a.to);
    if (!p1 || !p2) return;
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2 - 34 - (idx % 2) * 18;
    chunks.push(`
      <path class="ea-live-tether" d="M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}" stroke="#F59E0B" stroke-opacity="0.72" pointer-events="none" />`);
  });

  layer.innerHTML = chunks.join('');
}

function eaSyncForgeTelemetry(forgeState) {
  engineAtlasLiveForgeState = forgeState || null;
  if (!engineAtlasData) return;
  eaRenderLiveForgeOverlay();

  // Respectful Follow Active: glide to newly mutated working file only if user hasn't panned in the last 8s
  if (!engineAtlasFollowActive || engineAtlasCodeOpenId || (Date.now() - engineAtlasUserInteractedAt) < 8000) {
    return;
  }
  const heat = Array.isArray(forgeState?.atlas_heat) ? forgeState.atlas_heat : [];
  const activeEdit = heat.find(h => h.action === 'edit' && h.agent !== 'workspace');
  if (!activeEdit || !activeEdit.path) return;
  const key = `${activeEdit.agent}:${activeEdit.path}`;
  if (key === engineAtlasLastFollowedKey) return;
  engineAtlasLastFollowedKey = key;
  const tid = eaFindFileTargetId(activeEdit.path);
  const pt = eaTargetCoord(tid);
  if (pt) {
    const cam = eaFitBox(pt.x, pt.y, 440, 320, 1.25);
    eaAnimateTo(cam, 520);
  }
}

function eaFocusFilePath(relPath) {
  if (!relPath || !engineAtlasData) return;
  const tid = eaFindFileTargetId(relPath);
  if (!tid) return;
  engineAtlasUserInteractedAt = Date.now();
  eaFocusTarget(tid);
}

function eaFocusAgent(agentName) {
  if (!agentName || !engineAtlasLiveForgeState || !engineAtlasData) return;
  const m = (engineAtlasLiveForgeState.members || []).find(x => x.name === agentName);
  const fp = m && ((Array.isArray(m.touched_files) && m.touched_files[0]) || m.preview_file);
  if (fp) {
    const tid = eaFindFileTargetId(fp);
    const pt = eaTargetCoord(tid);
    if (pt) {
      engineAtlasUserInteractedAt = Date.now();
      eaAnimateTo(eaFitBox(pt.x, pt.y, 420, 300, 1.25), 420);
    }
  }
}

if ($('#engine-atlas-follow')) {
  $('#engine-atlas-follow').onclick = () => {
    engineAtlasFollowActive = !engineAtlasFollowActive;
    const btn = $('#engine-atlas-follow');
    if (btn) {
      btn.classList.toggle('is-on', engineAtlasFollowActive);
      btn.setAttribute('aria-pressed', String(engineAtlasFollowActive));
      btn.textContent = engineAtlasFollowActive ? '● Follow' : '○ Follow';
    }
  };
}

if (typeof window !== 'undefined') {
  window.eaSyncForgeTelemetry = eaSyncForgeTelemetry;
  window.eaFocusFilePath = eaFocusFilePath;
  window.eaFocusAgent = eaFocusAgent;
}

window.addEventListener('resize', () => {
  if (!engineAtlasOpen || !engineAtlasData) return;
  if (!engineAtlasFocusId) eaResetCamera(false);
  else eaFocusTarget(engineAtlasFocusId);
});

if ($('#engine-atlas-close')) {
  $('#engine-atlas-close').onclick = () => setEngineAtlasOpen(false);
}
if ($('#engine-atlas-code-ask')) {
  $('#engine-atlas-code-ask').onclick = () => {
    const st = engineAtlasCodeState;
    if (!st || !st.path || typeof forgeAttachContext !== 'function') return;
    forgeAttachContext({
      kind: 'atlas_file',
      title: `Atlas: ${eaShortFile(st.path)}`,
      detail: `${st.path} (${st.total_lines || st.lines.length} lines)`,
      ref_id: st.path,
    });
  };
}
if ($('#engine-atlas-back')) {
  $('#engine-atlas-back').onclick = () => eaStepOutCamera();
}
if ($('#engine-atlas-bp')) {
  $('#engine-atlas-bp').onclick = () => {
    engineAtlasBpOn = !engineAtlasBpOn;
    if (!engineAtlasBpOn) engineAtlasBpSelectedId = '';
    renderEngineAtlas(false);
  };
}
if ($('#engine-atlas-rot')) {
  $('#engine-atlas-rot').onclick = () => {
    engineAtlasRotXray = !engineAtlasRotXray;
    renderEngineAtlas(false);
  };
}
if ($('#engine-atlas-refresh')) {
  $('#engine-atlas-refresh').onclick = () => loadEngineAtlas(true);
}
if ($('#engine-atlas-zoom-in')) {
  $('#engine-atlas-zoom-in').onclick = () => eaZoomAt(1.35);
}
if ($('#engine-atlas-zoom-out')) {
  $('#engine-atlas-zoom-out').onclick = () => eaZoomAt(1 / 1.35);
}
if ($('#engine-atlas-zoom-reset')) {
  $('#engine-atlas-zoom-reset').onclick = () => eaResetCamera(true);
}
if ($('#engine-atlas-code-close')) {
  $('#engine-atlas-code-close').onclick = () => eaCloseCodeLens(true);
}
if ($('#engine-atlas-code-more')) {
  $('#engine-atlas-code-more').onclick = () => eaLoadMoreCodeLines();
}
if ($('#engine-atlas-code-find')) {
  $('#engine-atlas-code-find').oninput = e => {
    if (!engineAtlasCodeState) return;
    engineAtlasCodeState.filter = e.target.value || '';
    eaRenderCodeLensBody();
  };
}
document.addEventListener('keydown', e => {
  if (curTab !== 'seed' || !engineAtlasOpen) return;
  if (e.key === 'Escape' && engineAtlasCodeOpenId) {
    e.preventDefault();
    eaCloseCodeLens(true);
    return;
  }
  if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (e.key === '+' || e.key === '=') { e.preventDefault(); eaZoomAt(1.3); return; }
  if (e.key === '-' || e.key === '_') { e.preventDefault(); eaZoomAt(1 / 1.3); return; }
  if (e.key === '0') { e.preventDefault(); eaResetCamera(true); return; }
  if (e.key !== 'Escape') return;
  if (!eaStepOutCamera()) {
    setEngineAtlasOpen(false);
  }
});
