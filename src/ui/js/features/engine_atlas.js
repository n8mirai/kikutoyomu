/* ================= FULL-WIDTH ENGINE ARCHITECTURE ATLAS (FAITHFUL SVG BLUEPRINT) ================= */
let engineAtlasOpen = false;
let engineAtlasData = null;
let engineAtlasLoading = false;
let engineAtlasError = '';
let engineAtlasSelectedId = null;
let engineAtlasSelectedFeat = null;
let engineAtlasRotXray = false;
let engineAtlasHoverId = null;
let engineAtlasHoverFeatKey = '';
let engineAtlasSvgBuiltAt = '';
const engineAtlasEdgeMeta = [];

const EA_W = 1360;
const EA_H = 820;
const EA_MIN_ZOOM = 0.55;
const EA_MAX_ZOOM = 6.0;
const engineAtlasCam = { x: 0, y: 0, w: EA_W, h: EA_H };
let engineAtlasDrag = null;
let engineAtlasSuppressClick = false;
const EA_U_W = 176;
const EA_U_GAP = 10;
const EA_U_START = 34;
const EA_UTIL_ORDER = ['util_dict', 'util_player', 'util_social', 'util_cards', 'util_anki', 'util_ops', 'util_legacy'];
const eaUtilX = id => EA_U_START + EA_UTIL_ORDER.indexOf(id) * (EA_U_W + EA_U_GAP) + EA_U_W / 2;

const EA_POS = {
  ext_browser: { x: 230, y: 88, w: 300, h: 42, type: 'ext' },
  ext_web:     { x: 680, y: 88, w: 440, h: 42, type: 'ext' },
  ext_anki:    { x: 1130, y: 88, w: 280, h: 42, type: 'ext' },

  eng_jp:      { x: 204, y: 198, w: 312, h: 72, type: 'engine' },
  eng_3d:      { x: 528, y: 198, w: 274, h: 72, type: 'engine' },
  eng_auto:    { x: 848, y: 198, w: 306, h: 72, type: 'engine' },
  eng_anki:    { x: 1164, y: 198, w: 272, h: 72, type: 'engine' },

  util_dict:   { x: eaUtilX('util_dict'),   y: 316, w: EA_U_W, h: 52, laneBot: 584, type: 'utility' },
  util_player: { x: eaUtilX('util_player'), y: 316, w: EA_U_W, h: 52, laneBot: 584, type: 'utility' },
  util_social: { x: eaUtilX('util_social'), y: 316, w: EA_U_W, h: 52, laneBot: 584, type: 'utility' },
  util_cards:  { x: eaUtilX('util_cards'),  y: 316, w: EA_U_W, h: 52, laneBot: 584, type: 'utility' },
  util_anki:   { x: eaUtilX('util_anki'),   y: 316, w: EA_U_W, h: 52, laneBot: 584, type: 'utility' },
  util_ops:    { x: eaUtilX('util_ops'),    y: 316, w: EA_U_W, h: 52, laneBot: 584, type: 'utility' },
  util_legacy: { x: eaUtilX('util_legacy'), y: 316, w: EA_U_W, h: 52, laneBot: 584, type: 'utility' },

  db_media:    { x: 186, y: 710, w: 248, h: 82, type: 'db' },
  db_dicts:    { x: 446, y: 710, w: 228, h: 80, type: 'db' },
  db_user:     { x: 696, y: 710, w: 228, h: 80, type: 'db' },
  db_yt_pipe:  { x: 938, y: 710, w: 210, h: 76, type: 'db' },
  db_anki:     { x: 1168, y: 710, w: 210, h: 76, type: 'db' },
};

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

function setEngineAtlasOpen(open) {
  engineAtlasOpen = !!open;
  const wb = $('#engine-workbench');
  const av = $('#engine-atlas-view');
  const btn = $('#seed-atlas-btn');
  if (wb) wb.hidden = engineAtlasOpen;
  if (av) av.hidden = !engineAtlasOpen;
  if (btn) btn.classList.toggle('is-open', engineAtlasOpen);
  if (engineAtlasOpen) {
    if (!engineAtlasData && !engineAtlasLoading) loadEngineAtlas(false);
    else renderEngineAtlas(true);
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
  if ('software factory'.includes(q) || q === 'factory') {
    return { sysId: d.factory.id, label: d.factory.name };
  }
  for (const s of (d.systems || [])) {
    if (s.id.toLowerCase() === q || s.name.toLowerCase().includes(q)) {
      return { sysId: s.id, label: `${s.name} (Rot ${s.rotScore}/100)` };
    }
    for (const f of (s.features || [])) {
      if (String(f.name || '').toLowerCase().includes(q)) {
        return { sysId: s.id, feat: f, label: `${s.name} / ${f.name}` };
      }
    }
  }
  for (const db of (d.databases || [])) {
    if (db.id.toLowerCase() === q || db.name.toLowerCase().includes(q)) {
      return { sysId: db.id, label: `${db.name} (${db.sizeLabel})` };
    }
  }
  return null;
}

function eaNodeTitle(d, id) {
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

function eaCylinderPath(x, y, w, h) {
  const rx = w / 2;
  const ry = 9;
  const top = y - h / 2 + ry;
  const bot = y + h / 2 - ry;
  return {
    body: `M ${x - rx} ${top} L ${x - rx} ${bot} A ${rx} ${ry} 0 0 0 ${x + rx} ${bot} L ${x + rx} ${top}`,
    topCx: x,
    topCy: top,
    rx,
    ry,
  };
}

function eaNeighbors(d, id) {
  const s = new Set([id]);
  for (const fl of (d.l1Flows || [])) {
    if (fl.from === id) s.add(fl.to);
    if (fl.to === id) s.add(fl.from);
  }
  return s;
}

function eaBuildL1SvgOnce(d) {
  const svg = $('#engine-atlas-svg');
  if (!svg || !d) return;
  if (engineAtlasSvgBuiltAt === d.generatedAt && svg.childElementCount > 0) return;
  engineAtlasSvgBuiltAt = d.generatedAt || String(Date.now());
  engineAtlasEdgeMeta.length = 0;

  const defs = `
    <defs>
      <marker id="ea-m-http" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#38BDF8"/></marker>
      <marker id="ea-m-io" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#4ADE80"/></marker>
      <marker id="ea-m-rpc" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#A78BFA"/></marker>
      <marker id="ea-m-call" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#FBBF24"/></marker>
    </defs>`;

  const factoryFrame = `
    <g>
      <rect x="14" y="10" width="${EA_W - 28}" height="${EA_H - 20}" rx="16" fill="none" stroke="#4ADE80" stroke-opacity="0.34" stroke-width="1.5" stroke-dasharray="8 6" pointer-events="none" />
      <g class="bp-node" data-l1="${esc(d.factory.id)}" data-open="${esc(d.factory.id)}">
        <rect class="bp-card-bg" x="28" y="18" width="${EA_W - 56}" height="28" rx="8" fill="#09130D" stroke="#4ADE80" stroke-opacity="0.45" stroke-width="1.1" />
        <text x="44" y="36" font-size="11.5" font-weight="800" letter-spacing="0.08em" fill="#4ADE80" font-family="ui-monospace, monospace">00 · SOFTWARE FACTORY</text>
        <text x="${EA_W - 44}" y="36" text-anchor="end" font-size="10.5" font-weight="600" fill="#64748B" font-family="ui-monospace, monospace">R${d.factory.rotScore}</text>
      </g>
    </g>`;

  const bands = `
    <g opacity="0.62" pointer-events="none">
      <text x="34" y="60" font-size="10" font-weight="800" letter-spacing="0.10em" fill="#94A3B8" font-family="ui-monospace, monospace">01 · ENTRY</text>
      <line x1="34" y1="122" x2="${EA_W - 34}" y2="122" stroke="rgba(255,255,255,0.09)" stroke-dasharray="3 5" />
      <text x="34" y="142" font-size="10" font-weight="800" letter-spacing="0.10em" fill="#FBBF24" font-family="ui-monospace, monospace">02 · BRAIN ENGINES</text>
      <line x1="34" y1="252" x2="${EA_W - 34}" y2="252" stroke="rgba(255,255,255,0.09)" stroke-dasharray="3 5" />
      <text x="34" y="272" font-size="10" font-weight="800" letter-spacing="0.10em" fill="#38BDF8" font-family="ui-monospace, monospace">03 · UTILITIES &amp; FEATURES</text>
      <line x1="34" y1="614" x2="${EA_W - 34}" y2="614" stroke="rgba(255,255,255,0.09)" stroke-dasharray="3 5" />
      <text x="34" y="636" font-size="10" font-weight="800" letter-spacing="0.10em" fill="#4ADE80" font-family="ui-monospace, monospace">04 · DATABASES</text>
    </g>`;

  const edgesSvg = (d.l1Flows || []).map((fl, idx) => {
    const a = EA_POS[fl.from];
    const b = EA_POS[fl.to];
    if (!a || !b) return '';
    const col = EA_FLOW_COL[fl.kind] || '#38BDF8';
    const down = b.y >= a.y;
    const x1 = a.x;
    const x2 = b.x;
    const y1 = (down && a.laneBot && b.type === 'db') ? a.laneBot : (a.y + (down ? a.h / 2 : -a.h / 2));
    const y2 = b.y + (down ? -b.h / 2 : b.h / 2);
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const pathD = `M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`;
    const lx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
    const ly = 0.25 * y1 + 0.5 * my + 0.25 * y2;
    engineAtlasEdgeMeta.push({ idx, from: fl.from, to: fl.to, label: fl.label, col, lx, ly });
    return `
      <g class="bp-edge" data-edge-idx="${idx}" data-from="${esc(fl.from)}" data-to="${esc(fl.to)}">
        <path d="${pathD}" fill="none" stroke="${col}" stroke-width="1.35"
              stroke-opacity="0.30"
              stroke-dasharray="${fl.kind === 'rpc' ? '5 4' : 'none'}"
              marker-end="url(#ea-m-${esc(fl.kind)})" />
      </g>`;
  }).join('');

  const extSvg = (d.externals || []).map(ex => {
    const p = EA_POS[ex.id];
    if (!p) return '';
    return `
      <g class="bp-node" data-l1="${esc(ex.id)}" transform="translate(${p.x - p.w / 2}, ${p.y - p.h / 2})">
        <rect class="bp-card-bg" width="${p.w}" height="${p.h}" rx="21" fill="#0B0E14" stroke="rgba(255,255,255,0.18)" stroke-width="1.3" />
        <text x="${p.w / 2}" y="25" text-anchor="middle" font-size="12.5" font-weight="700" fill="#E2E8F0">${esc(ex.name)}</text>
      </g>`;
  }).join('');

  const sysSvg = (d.systems || []).map(s => {
    const p = EA_POS[s.id];
    if (!p) return '';
    const col = EA_HEALTH_COL[s.health] || '#4ADE80';
    if (s.layer === 'engine') {
      return `
        <g class="bp-node" data-l1="${esc(s.id)}" data-open="${esc(s.id)}" transform="translate(${p.x - p.w / 2}, ${p.y - p.h / 2})">
          <rect class="bp-card-bg" width="${p.w}" height="${p.h}" rx="12" fill="#0A0D14" stroke="rgba(167,139,250,0.34)" stroke-width="1.4" />
          <rect x="0" y="0" width="${p.w}" height="4" rx="2" fill="${col}" />
          <text x="16" y="42" font-size="15" font-weight="800" fill="#F8FAFC">${esc(s.name)}</text>
          <rect x="${p.w - 48}" y="24" width="34" height="20" rx="5" fill="rgba(255,255,255,0.06)" stroke="${col}" stroke-opacity="0.6" />
          <text x="${p.w - 31}" y="38" text-anchor="middle" font-size="10" font-weight="800" fill="${col}" font-family="ui-monospace, monospace">R${s.rotScore}</text>
        </g>`;
    }
    const feats = s.features || [];
    const laneTop = p.y - p.h / 2;
    const laneH = (p.laneBot || 584) - laneTop;
    const featStartY = p.h + 10;
    const featStep = 34;
    const featSvg = feats.map((f, idx) => {
      const fy = featStartY + idx * featStep;
      const isWarn = String(f.name || '').includes('⚠') || f.status === 'rotted';
      const fStroke = isWarn ? '#FB7185' : 'rgba(255,255,255,0.13)';
      const fFill = isWarn ? 'rgba(251,113,133,0.10)' : '#0D1119';
      const fText = isWarn ? '#FDA4AF' : '#CBD5E1';
      return `
        <g class="bp-feat" data-l1="${esc(s.id)}" data-open="${esc(s.id)}" data-feat-idx="${idx}" transform="translate(8, ${fy})">
          <rect width="${p.w - 16}" height="28" rx="6" fill="${fFill}" stroke="${fStroke}" stroke-width="1" />
          <text x="${(p.w - 16) / 2}" y="18" text-anchor="middle" font-size="10.8" font-weight="600" fill="${fText}">${esc(f.name)}</text>
        </g>`;
    }).join('');

    return `
      <g class="bp-node" data-l1="${esc(s.id)}" data-open="${esc(s.id)}" transform="translate(${p.x - p.w / 2}, ${laneTop})">
        <rect class="bp-card-bg" width="${p.w}" height="${laneH}" rx="12" fill="#080B11" stroke="rgba(56,189,248,0.22)" stroke-width="1.3" />
        <rect x="0" y="0" width="${p.w}" height="4" rx="2" fill="${col}" />
        <line x1="8" y1="${p.h}" x2="${p.w - 8}" y2="${p.h}" stroke="rgba(255,255,255,0.08)" />
        <text x="12" y="31" font-size="13" font-weight="800" fill="#F8FAFC">${esc(s.name)}</text>
        <text x="${p.w - 10}" y="31" text-anchor="end" font-size="9.5" font-weight="800" fill="${col}" font-family="ui-monospace, monospace">R${s.rotScore}</text>
        ${featSvg}
      </g>`;
  }).join('');

  const dbSvg = (d.databases || []).map(db => {
    const p = EA_POS[db.id];
    if (!p) return '';
    const cy = eaCylinderPath(p.x, p.y, p.w, p.h);
    return `
      <g class="bp-node" data-l1="${esc(db.id)}" data-open="${esc(db.id)}">
        <path class="bp-card-bg" d="${cy.body}" fill="#08110C" stroke="#4ADE80" stroke-opacity="0.52" stroke-width="1.4" />
        <ellipse cx="${cy.topCx}" cy="${cy.topCy}" rx="${cy.rx}" ry="${cy.ry}" fill="#0D1D14" stroke="#4ADE80" stroke-opacity="0.65" stroke-width="1.4" />
        <text x="${p.x}" y="${p.y + 4}" text-anchor="middle" font-size="12.8" font-weight="800" fill="#F8FAFC">${esc(db.name)}</text>
        <text x="${p.x}" y="${p.y + 22}" text-anchor="middle" font-size="10.2" font-weight="600" fill="#4ADE80" font-family="ui-monospace, monospace">${esc(db.sizeLabel || 'Live')}</text>
      </g>`;
  }).join('');

  svg.innerHTML = `${defs}${factoryFrame}${bands}${edgesSvg}${extSvg}${sysSvg}${dbSvg}<g id="ea-edge-labels" pointer-events="none"></g>`;
  eaBindSvgEvents(svg);
}

function eaApplyL1Highlights() {
  const svg = $('#engine-atlas-svg');
  const d = engineAtlasData;
  if (!svg || !d) return;
  const hid = engineAtlasHoverId;
  const nbrs = hid ? eaNeighbors(d, hid) : null;

  svg.querySelectorAll('.bp-node').forEach(el => {
    const id = el.dataset.l1;
    let dim = false;
    if (nbrs) {
      dim = !nbrs.has(id);
    } else if (engineAtlasRotXray) {
      const sys = (d.systems || []).find(s => s.id === id);
      dim = !sys || sys.health === 'healthy';
    }
    el.classList.toggle('dim', dim);
  });

  const labelLayer = svg.querySelector('#ea-edge-labels');
  const hotLabels = [];
  svg.querySelectorAll('.bp-edge').forEach(el => {
    const from = el.dataset.from;
    const to = el.dataset.to;
    const hot = !!hid && (from === hid || to === hid);
    const dim = !!hid && !hot;
    el.classList.toggle('hot', hot);
    el.classList.toggle('dim', dim);
    if (hot) {
      const meta = engineAtlasEdgeMeta[Number(el.dataset.edgeIdx)];
      if (meta) hotLabels.push(meta);
    }
  });
  if (labelLayer) {
    labelLayer.innerHTML = hotLabels.map(m => {
      const w = Math.max(76, m.label.length * 6.5 + 16);
      return `<g transform="translate(${m.lx - w / 2}, ${m.ly - 10})">
        <rect width="${w}" height="20" rx="5" fill="#05070B" stroke="${m.col}" stroke-width="1.1" />
        <text x="${w / 2}" y="13.5" text-anchor="middle" font-size="10" font-weight="700" fill="#F8FAFC" font-family="ui-monospace, monospace">${esc(m.label)}</text>
      </g>`;
    }).join('');
  }
}

function eaUpdateReadout(hoverId = null, featObj = null) {
  const el = $('#engine-atlas-readout');
  const d = engineAtlasData;
  if (!el || !d) return;
  if (engineAtlasSelectedId) {
    el.innerHTML = `<span>Click any connected flow pill or breadcrumb above to jump across floors</span><span class="ea-readout-hint">Esc steps back</span>`;
    return;
  }
  if (!hoverId) {
    el.innerHTML = `<span>Hover any node or feature to trace flows · Scroll to zoom · Drag to pan · Click to open</span><span class="ea-readout-hint">0 resets zoom · Esc closes</span>`;
    return;
  }
  if (featObj) {
    const parent = (d.systems || []).find(s => s.id === hoverId);
    el.innerHTML = `<span><b>${esc(parent?.name || '')} › ${esc(featObj.name)}</b> — ${esc(featObj.detail || featObj.what || '')}</span><span class="ea-readout-hint">Click to inspect</span>`;
    return;
  }
  if (d.factory && d.factory.id === hoverId) {
    el.innerHTML = `<span><b>${esc(d.factory.name)}</b> — ${esc(d.factory.what || d.factory.tagline)} (${(d.factory.loc / 1000).toFixed(1)}kL · ${d.factory.rustFiles.length} scripts)</span><span class="ea-readout-hint">Click to inspect</span>`;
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
    el.innerHTML = `<span><b>${esc(db.name)}</b> — ${esc(db.what || db.kind)}</span><span class="ea-readout-hint">${esc(db.sizeLabel || 'Live')} · Click to inspect</span>`;
    return;
  }
  const ex = (d.externals || []).find(x => x.id === hoverId);
  if (ex) {
    el.innerHTML = `<span><b>${esc(ex.name)}</b> — ${esc(ex.sub || '')}</span><span class="ea-readout-hint">External boundary</span>`;
  }
}

function eaApplyCamera() {
  const svg = $('#engine-atlas-svg');
  if (!svg) return;
  svg.setAttribute(
    'viewBox',
    `${engineAtlasCam.x.toFixed(2)} ${engineAtlasCam.y.toFixed(2)} ${engineAtlasCam.w.toFixed(2)} ${engineAtlasCam.h.toFixed(2)}`
  );
  const pctEl = $('#engine-atlas-zoom-reset');
  if (pctEl) {
    const z = Math.round((EA_W / engineAtlasCam.w) * 100);
    pctEl.textContent = `${z}%`;
  }
}

function eaResetCamera() {
  engineAtlasCam.x = 0;
  engineAtlasCam.y = 0;
  engineAtlasCam.w = EA_W;
  engineAtlasCam.h = EA_H;
  eaApplyCamera();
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
  const curZoom = EA_W / engineAtlasCam.w;
  const nextZoom = Math.min(EA_MAX_ZOOM, Math.max(EA_MIN_ZOOM, curZoom * factor));
  const nextW = EA_W / nextZoom;
  const nextH = EA_H / nextZoom;
  const ax = anchorSvgX === null ? (engineAtlasCam.x + engineAtlasCam.w / 2) : anchorSvgX;
  const ay = anchorSvgY === null ? (engineAtlasCam.y + engineAtlasCam.h / 2) : anchorSvgY;
  const rx = (ax - engineAtlasCam.x) / engineAtlasCam.w;
  const ry = (ay - engineAtlasCam.y) / engineAtlasCam.h;
  engineAtlasCam.w = nextW;
  engineAtlasCam.h = nextH;
  engineAtlasCam.x = ax - rx * nextW;
  engineAtlasCam.y = ay - ry * nextH;
  eaApplyCamera();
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
    if (engineAtlasSelectedId || !engineAtlasData) return;
    if (engineAtlasDrag) {
      const dx = e.clientX - engineAtlasDrag.startX;
      const dy = e.clientY - engineAtlasDrag.startY;
      if (!engineAtlasDrag.moved && Math.hypot(dx, dy) > 4) {
        engineAtlasDrag.moved = true;
        engineAtlasSuppressClick = true;
        svg.classList.add('is-panning');
        try { svg.setPointerCapture(e.pointerId); } catch (_) {}
        eaClearHover();
      }
      if (engineAtlasDrag.moved) {
        const rect = svg.getBoundingClientRect();
        const scale = Math.min(rect.width / engineAtlasDrag.camW, rect.height / engineAtlasDrag.camH) || 1;
        engineAtlasCam.x = engineAtlasDrag.camX - dx / scale;
        engineAtlasCam.y = engineAtlasDrag.camY - dy / scale;
        eaApplyCamera();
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
      if (nid && (engineAtlasHoverId !== nid || engineAtlasHoverFeatKey !== '')) {
        const idChanged = engineAtlasHoverId !== nid;
        engineAtlasHoverId = nid;
        engineAtlasHoverFeatKey = '';
        if (idChanged) eaApplyL1Highlights();
        eaUpdateReadout(nid, null);
      }
      return;
    }

    // Mouse moved onto empty canvas outside all boxes: clear hover immediately
    eaClearHover();
  });

  svg.addEventListener('pointerdown', e => {
    if (engineAtlasSelectedId || e.button !== 0) return;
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

  const endPan = e => {
    if (!engineAtlasDrag) return;
    const pid = engineAtlasDrag.pointerId;
    const moved = engineAtlasDrag.moved;
    engineAtlasDrag = null;
    svg.classList.remove('is-panning');
    try { if (svg.hasPointerCapture && svg.hasPointerCapture(pid)) svg.releasePointerCapture(pid); } catch (_) {}
    if (moved) {
      setTimeout(() => { engineAtlasSuppressClick = false; }, 0);
    }
  };
  svg.addEventListener('pointerup', endPan);
  svg.addEventListener('pointercancel', endPan);

  svg.addEventListener('pointerleave', () => {
    if (engineAtlasSelectedId || engineAtlasDrag) return;
    eaClearHover();
  });

  svg.addEventListener('wheel', e => {
    if (engineAtlasSelectedId || !engineAtlasData) return;
    e.preventDefault();
    const pt = eaClientToSvg(svg, e.clientX, e.clientY);
    const dy = Math.max(-180, Math.min(180, e.deltaY));
    const factor = Math.exp(-dy * (e.ctrlKey ? 0.008 : 0.0022));
    eaZoomAt(factor, pt.x, pt.y);
  }, { passive: false });

  svg.addEventListener('dblclick', e => {
    if (engineAtlasSelectedId) return;
    const hit = e.target && e.target.closest ? e.target.closest('[data-open]') : null;
    if (!hit) eaResetCamera();
  });

  svg.addEventListener('click', e => {
    if (engineAtlasSuppressClick) {
      engineAtlasSuppressClick = false;
      return;
    }
    const featEl = e.target && e.target.closest ? e.target.closest('.bp-feat') : null;
    if (featEl && svg.contains(featEl)) {
      e.stopPropagation();
      const sid = featEl.dataset.open;
      const idx = Number(featEl.dataset.featIdx);
      const sys = (engineAtlasData?.systems || []).find(s => s.id === sid);
      const feat = sys?.features?.[idx] || null;
      if (sys && feat) {
        eaClearHover();
        engineAtlasSelectedId = sid;
        engineAtlasSelectedFeat = feat;
        renderEngineAtlas(true);
      }
      return;
    }
    const openEl = e.target && e.target.closest ? e.target.closest('[data-open]') : null;
    if (openEl && svg.contains(openEl)) {
      const tid = openEl.dataset.open;
      if (tid) {
        eaClearHover();
        engineAtlasSelectedId = tid;
        engineAtlasSelectedFeat = null;
        renderEngineAtlas(true);
      }
    }
  });
}

function eaRenderFilesTable(title, files) {
  if (!files || !files.length) return '';
  return `<div class="seed-card" style="gap:6px">
    <div class="seed-card-title">${esc(title)} (${files.length})</div>
    <div class="lg-tbl-wrap" style="max-height:none"><table class="lg-tbl">
      <thead><tr><th>File</th><th>Floor</th><th>LOC</th><th>Tests</th><th>Rot</th></tr></thead>
      <tbody>${files.map(f => {
        const fl = f.floor || 'core';
        const rotCls = f.rot >= 58 ? 'failed' : (f.rot >= 32 ? 'warning' : 'done');
        const notes = (f.reasons && f.reasons.length) ? f.reasons.join(' · ') : '';
        return `<tr>
          <td><div style="color:#F8FAFC;font-weight:600">${esc(f.file || f.rel)}</div><div style="font-size:9.8px;color:rgba(255,255,255,.44)">${esc(f.role || '')}</div></td>
          <td><span class="ea-floor-tag ${esc(fl)}">${esc(fl)}</span></td>
          <td style="white-space:nowrap;font-variant-numeric:tabular-nums">${Number(f.loc || 0).toLocaleString()}</td>
          <td style="white-space:nowrap;font-variant-numeric:tabular-nums">${f.tests || 0}</td>
          <td><span class="lg-cell-pill ${rotCls}">R${f.rot || 0}</span>${notes ? ` <span style="font-size:10px;color:rgba(255,255,255,.55)">${esc(notes)}</span>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
  </div>`;
}

function eaRenderBreadcrumb(d) {
  const crumb = $('#engine-atlas-crumb');
  if (!crumb) return;
  const parts = [];
  if (!engineAtlasSelectedId) {
    parts.push(`<span class="ea-crumb-cur">Building-Stack Atlas</span>`);
  } else {
    parts.push(`<button type="button" class="ea-crumb-btn" data-ea-crumb="root">Building-Stack Atlas</button>`);
    const parentName = eaNodeTitle(d, engineAtlasSelectedId);
    parts.push(`<span class="ea-crumb-sep">›</span>`);
    if (engineAtlasSelectedFeat) {
      parts.push(`<button type="button" class="ea-crumb-btn" data-ea-crumb="parent">${esc(parentName)}</button>`);
      parts.push(`<span class="ea-crumb-sep">›</span>`);
      parts.push(`<span class="ea-crumb-cur">${esc(engineAtlasSelectedFeat.name)}</span>`);
    } else {
      parts.push(`<span class="ea-crumb-cur">${esc(parentName)}</span>`);
    }
  }
  crumb.innerHTML = parts.join('');
  crumb.querySelectorAll('[data-ea-crumb]').forEach(btn => {
    btn.onclick = () => {
      if (btn.dataset.eaCrumb === 'root') {
        engineAtlasSelectedId = null;
        engineAtlasSelectedFeat = null;
      } else {
        engineAtlasSelectedFeat = null;
      }
      renderEngineAtlas(true);
    };
  });
}

function renderEngineAtlas(_force = false) {
  const l1Wrap = $('#engine-atlas-l1');
  const l2Wrap = $('#engine-atlas-l2');
  const backBtn = $('#engine-atlas-back');
  const rotBtn = $('#engine-atlas-rot');
  const kpiEl = $('#engine-atlas-kpi');
  if (!l1Wrap || !l2Wrap) return;

  if (backBtn) backBtn.hidden = !engineAtlasSelectedId;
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
  eaRenderBreadcrumb(d);

  if (!engineAtlasSelectedId) {
    l2Wrap.hidden = true;
    l1Wrap.hidden = false;
    eaBuildL1SvgOnce(d);
    eaApplyCamera();
    eaApplyL1Highlights();
    eaUpdateReadout(engineAtlasHoverId, null);
    return;
  }

  // LEVEL 2 FULL-WIDTH INSPECTOR
  l1Wrap.hidden = true;
  l2Wrap.hidden = false;
  eaUpdateReadout(null, null);

  const sys = (d.factory && d.factory.id === engineAtlasSelectedId)
    ? d.factory
    : (d.systems || []).find(s => s.id === engineAtlasSelectedId);
  const db = !sys ? (d.databases || []).find(x => x.id === engineAtlasSelectedId) : null;
  const node = sys || db;
  if (!node) {
    engineAtlasSelectedId = null;
    engineAtlasSelectedFeat = null;
    renderEngineAtlas();
    return;
  }
  const flowsIn = (d.l1Flows || []).filter(fl => fl.to === node.id);
  const flowsOut = (d.l1Flows || []).filter(fl => fl.from === node.id);

  if (db) {
    l2Wrap.innerHTML = `
      <div class="ea-l2-hd">
        <div>
          <div class="ea-l2-title">
            <span>${esc(db.name)}</span>
            <span class="ea-floor-tag feature">DATABASE</span>
            <span class="seed-badge complete">${esc(db.sizeLabel || 'Live')}</span>
          </div>
          <div class="ea-l2-what">${esc(db.what || '')}</div>
        </div>
      </div>
      <div class="ea-l2-grid">
        <div class="seed-card" style="gap:8px">
          <div class="seed-card-title">Stored Artifacts</div>
          ${(db.stores || []).map(p => `<code style="padding:5px 8px;border-radius:6px;background:#04060A;border:1px solid rgba(255,255,255,.09);font-size:11px;color:#7DD3FC">${esc(p)}</code>`).join('')}
        </div>
        <div class="seed-card" style="gap:8px">
          <div class="seed-card-title">Connected Systems (${flowsIn.length + flowsOut.length})</div>
          <div class="ea-l2-flows">
            ${flowsIn.map(fl => `<button type="button" class="ea-flow-btn" data-ea-open="${esc(fl.from)}">← ${esc(eaNodeTitle(d, fl.from))} · ${esc(fl.label)} ${fl.verifiedRefs ? `<span class="ea-vref">${fl.verifiedRefs} refs</span>` : ''}</button>`).join('')}
            ${flowsOut.map(fl => `<button type="button" class="ea-flow-btn" data-ea-open="${esc(fl.to)}">→ ${esc(eaNodeTitle(d, fl.to))} · ${esc(fl.label)} ${fl.verifiedRefs ? `<span class="ea-vref">${fl.verifiedRefs} refs</span>` : ''}</button>`).join('')}
          </div>
        </div>
      </div>`;
  } else {
    const feat = engineAtlasSelectedFeat;
    const floorLabel = sys.layer === 'factory' ? 'FACTORY' : (sys.layer === 'engine' ? 'ENGINE' : 'UTILITY');
    const rotCls = sys.health === 'rot' ? 'rot' : (sys.health === 'pressure' ? 'pressure' : '');
    l2Wrap.innerHTML = `
      <div class="ea-l2-hd">
        <div>
          <div class="ea-l2-title">
            <span>${esc(feat ? feat.name : sys.name)}</span>
            <span class="ea-floor-tag ${esc(sys.layer === 'utility' ? 'utility' : sys.layer)}">${feat ? 'FEATURE' : floorLabel}</span>
            <span class="ea-rot-pill ${rotCls}">Rot ${sys.rotScore}/100</span>
          </div>
          <div class="ea-l2-what">${esc(feat ? (feat.detail || feat.what || sys.what) : (sys.what || sys.tagline))}</div>
        </div>
        <div style="display:flex;gap:12px;font-size:11px;color:rgba(255,255,255,.58);font-variant-numeric:tabular-nums">
          <span>LOC <b style="color:#fff">${Number(sys.loc || 0).toLocaleString()}</b></span>
          <span>Tests <b style="color:var(--cli-ok)">${sys.tests || 0}</b></span>
          <span>Unwraps <b style="color:${(sys.unwraps || 0) >= 60 ? 'var(--cli-warn)' : '#fff'}">${sys.unwraps || 0}</b></span>
          <span>Dead #id <b style="color:${sys.orphans ? 'var(--cli-err)' : 'var(--cli-ok)'}">${sys.orphans || 0}</b></span>
        </div>
      </div>
      <div class="ea-l2-grid">
        <div style="display:flex;flex-direction:column;gap:10px">
          ${(sys.features && sys.features.length) ? `<div class="seed-card" style="gap:8px">
            <div class="seed-card-title">Features (${sys.features.length})</div>
            <div class="ea-feat-list">
              ${sys.features.map((f, idx) => `<button type="button" class="ea-feat-chip${feat && feat.name === f.name ? ' on' : ''}" data-ea-feat="${esc(sys.id)}::${idx}">${esc(f.name)}</button>`).join('')}
            </div>
          </div>` : ''}
          ${(flowsIn.length || flowsOut.length) ? `<div class="seed-card" style="gap:8px">
            <div class="seed-card-title">Verified Data Flows (${flowsIn.length} in · ${flowsOut.length} out)</div>
            <div class="ea-l2-flows">
              ${flowsIn.map(fl => {
                const canJump = !fl.from.startsWith('ext_');
                return `<button type="button" class="ea-flow-btn" ${canJump ? `data-ea-open="${esc(fl.from)}"` : 'disabled'}>← ${esc(eaNodeTitle(d, fl.from))} · ${esc(fl.label)} ${fl.verifiedRefs ? `<span class="ea-vref">${fl.verifiedRefs} refs</span>` : ''}</button>`;
              }).join('')}
              ${flowsOut.map(fl => {
                const canJump = !fl.to.startsWith('ext_');
                return `<button type="button" class="ea-flow-btn" ${canJump ? `data-ea-open="${esc(fl.to)}"` : 'disabled'}>→ ${esc(eaNodeTitle(d, fl.to))} · ${esc(fl.label)} ${fl.verifiedRefs ? `<span class="ea-vref">${fl.verifiedRefs} refs</span>` : ''}</button>`;
              }).join('')}
            </div>
          </div>` : ''}
        </div>
        <div style="display:flex;flex-direction:column;gap:10px">
          ${eaRenderFilesTable('UI / Frontend Files', sys.uiFiles)}
          ${eaRenderFilesTable('Rust / Backend & Script Files', sys.rustFiles)}
        </div>
      </div>`;
  }

  l2Wrap.querySelectorAll('[data-ea-open]').forEach(btn => {
    btn.onclick = () => {
      engineAtlasSelectedId = btn.dataset.eaOpen;
      engineAtlasSelectedFeat = null;
      renderEngineAtlas();
    };
  });
  l2Wrap.querySelectorAll('[data-ea-feat]').forEach(btn => {
    btn.onclick = () => {
      const [sid, idxStr] = String(btn.dataset.eaFeat || '').split('::');
      const s = (engineAtlasData?.systems || []).find(x => x.id === sid);
      const f = s?.features?.[Number(idxStr)] || null;
      if (s && f) {
        engineAtlasSelectedId = sid;
        engineAtlasSelectedFeat = (engineAtlasSelectedFeat && engineAtlasSelectedFeat.name === f.name) ? null : f;
        renderEngineAtlas();
      }
    };
  });
}

if ($('#seed-atlas-btn')) {
  $('#seed-atlas-btn').onclick = () => setEngineAtlasOpen(!engineAtlasOpen);
}
if ($('#engine-atlas-close')) {
  $('#engine-atlas-close').onclick = () => setEngineAtlasOpen(false);
}
if ($('#engine-atlas-back')) {
  $('#engine-atlas-back').onclick = () => {
    if (engineAtlasSelectedFeat) {
      engineAtlasSelectedFeat = null;
    } else {
      engineAtlasSelectedId = null;
    }
    renderEngineAtlas();
  };
}
if ($('#engine-atlas-rot')) {
  $('#engine-atlas-rot').onclick = () => {
    engineAtlasRotXray = !engineAtlasRotXray;
    renderEngineAtlas();
  };
}
if ($('#engine-atlas-refresh')) {
  $('#engine-atlas-refresh').onclick = () => loadEngineAtlas(true);
}
if ($('#engine-atlas-zoom-in')) {
  $('#engine-atlas-zoom-in').onclick = () => eaZoomAt(1.28);
}
if ($('#engine-atlas-zoom-out')) {
  $('#engine-atlas-zoom-out').onclick = () => eaZoomAt(1 / 1.28);
}
if ($('#engine-atlas-zoom-reset')) {
  $('#engine-atlas-zoom-reset').onclick = () => eaResetCamera();
}
document.addEventListener('keydown', e => {
  if (curTab !== 'seed' || !engineAtlasOpen) return;
  if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (!engineAtlasSelectedId) {
    if (e.key === '+' || e.key === '=') { e.preventDefault(); eaZoomAt(1.25); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); eaZoomAt(1 / 1.25); return; }
    if (e.key === '0') { e.preventDefault(); eaResetCamera(); return; }
  }
  if (e.key !== 'Escape') return;
  if (engineAtlasSelectedFeat) {
    engineAtlasSelectedFeat = null;
    renderEngineAtlas();
  } else if (engineAtlasSelectedId) {
    engineAtlasSelectedId = null;
    renderEngineAtlas();
  } else {
    setEngineAtlasOpen(false);
  }
});
