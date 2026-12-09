/* ================= NATIVE ENGINE ARCHITECTURE ATLAS ================= */
let engineAtlasData = null;
let engineAtlasLoading = false;
let engineAtlasError = '';
let engineAtlasSelectedId = null;
let engineAtlasSelectedFeat = null;
let engineAtlasRotXray = false;
let engineAtlasWide = false;
let engineAtlasRenderSig = '';

async function loadEngineAtlas(forceRefresh = false) {
  if (engineAtlasLoading) return;
  engineAtlasLoading = true;
  engineAtlasError = '';
  if (engineCoreFilter === 'atlas') renderEngineAtlas(true);
  try {
    const data = await api(forceRefresh ? '/api/engine/atlas?refresh=1' : '/api/engine/atlas');
    engineAtlasData = data;
    const badge = $('#ec-cnt-atlas');
    if (badge && data) {
      badge.textContent = `R${data.avgSystemRot}`;
      badge.classList.toggle('warn', Number(data.avgSystemRot) >= 32);
    }
  } catch (e) {
    engineAtlasError = e?.message || 'Failed to load Architecture Atlas';
  } finally {
    engineAtlasLoading = false;
    if (engineCoreFilter === 'atlas') renderEngineAtlas(true);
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
      return { sysId: s.id, label: `${s.name} (Rot ${s.rotScore}/100 · ${(s.loc / 1000).toFixed(1)}kL)` };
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

function eaRotBadge(score, health) {
  const cls = health === 'rot' ? 'rot' : (health === 'pressure' ? 'pressure' : '');
  return `<span class="ea-rot-pill ${cls}">R${score}</span>`;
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

function eaRenderFilesTable(title, files) {
  if (!files || !files.length) return '';
  return `<div class="seed-card" style="gap:6px">
    <div class="seed-card-title">${esc(title)} (${files.length})</div>
    <div class="lg-tbl-wrap" style="max-height:none"><table class="lg-tbl">
      <thead><tr><th>File</th><th>Floor</th><th>LOC</th><th>Tests</th><th>Rot / Notes</th></tr></thead>
      <tbody>${files.map(f => {
        const fl = f.floor || 'core';
        const rotCls = f.rot >= 58 ? 'failed' : (f.rot >= 32 ? 'warning' : 'done');
        const notes = (f.reasons && f.reasons.length) ? f.reasons.join(' · ') : (f.role || '');
        return `<tr>
          <td><div style="color:#F8FAFC;font-weight:600">${esc(f.file || f.rel)}</div><div style="font-size:9.8px;color:rgba(255,255,255,.44)">${esc(f.role || '')}</div></td>
          <td><span class="ea-floor-tag ${esc(fl)}">${esc(fl)}</span></td>
          <td style="white-space:nowrap;font-variant-numeric:tabular-nums">${Number(f.loc || 0).toLocaleString()}</td>
          <td style="white-space:nowrap;font-variant-numeric:tabular-nums">${f.tests || 0}</td>
          <td><span class="lg-cell-pill ${rotCls}">R${f.rot || 0}</span>${notes && notes !== f.role ? ` <span style="font-size:10px;color:rgba(255,255,255,.55)">${esc(notes)}</span>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
  </div>`;
}

function renderEngineAtlas(force = false) {
  const stage = $('#engine-atlas-stage');
  if (!stage) return;

  const backBtn = $('#engine-atlas-back');
  const rotBtn = $('#engine-atlas-rot');
  const wideBtn = $('#engine-atlas-wide');
  if (backBtn) backBtn.hidden = !engineAtlasSelectedId;
  if (rotBtn) {
    rotBtn.textContent = engineAtlasRotXray ? 'Rot X-Ray: On' : 'Rot X-Ray: Off';
    rotBtn.classList.toggle('danger', engineAtlasRotXray);
    rotBtn.classList.toggle('sec', !engineAtlasRotXray);
  }
  if (wideBtn) {
    wideBtn.textContent = engineAtlasWide ? 'Split CLI' : 'Full View';
    wideBtn.classList.toggle('glass-accent', engineAtlasWide);
    wideBtn.classList.toggle('sec', !engineAtlasWide);
  }
  stage.classList.toggle('rot-xray', engineAtlasRotXray);

  if (!engineAtlasData && !engineAtlasLoading && !engineAtlasError) {
    loadEngineAtlas(false);
    return;
  }
  if (engineAtlasLoading && !engineAtlasData) {
    stage.innerHTML = '<div class="seed-empty">Scanning Sango Building-Stack Atlas &amp; live code graph…</div>';
    return;
  }
  if (engineAtlasError && !engineAtlasData) {
    stage.innerHTML = `<div class="seed-empty" style="color:var(--cli-err)">${esc(engineAtlasError)}</div>`;
    return;
  }
  const d = engineAtlasData;
  if (!d) return;

  const sig = `${d.generatedAt}|${engineAtlasSelectedId || ''}|${engineAtlasSelectedFeat?.name || ''}|${engineAtlasRotXray ? 1 : 0}`;
  if (!force && engineAtlasRenderSig === sig && stage.childElementCount > 0) return;
  engineAtlasRenderSig = sig;

  const rotClass = d.avgSystemRot >= 58 ? 'err' : (d.avgSystemRot >= 32 ? 'warn' : 'ok');
  const unmappedN = (d.unmappedFiles || []).length;
  const violN = (d.floorViolations || []).length;
  const kpiHtml = `<div class="ea-kpis">
    <span class="ea-kpi ok">FILES <b>${d.totalFiles}/${d.totalFiles}</b></span>
    <span class="ea-kpi">LOC <b>${(d.totalLoc / 1000).toFixed(1)}k</b></span>
    <span class="ea-kpi">FEATURES <b>${d.totalFeatures}</b></span>
    <span class="ea-kpi ${rotClass}">ROT INDEX <b>${d.avgSystemRot}/100</b></span>
    <span class="ea-kpi ${d.totalMonoliths > 3 ? 'warn' : 'ok'}">MONOLITHS <b>${d.totalMonoliths}</b></span>
    <span class="ea-kpi ok">LINKS <b>${d.verifiedFlowCount}/${d.totalFlowCount} verified</b></span>
    <span class="ea-kpi ${violN ? 'err' : 'ok'}">FLOOR VIOLATIONS <b>${violN}</b></span>
    ${unmappedN ? `<span class="ea-kpi err">UNMAPPED <b>${unmappedN}</b></span>` : ''}
    <span class="ea-kpi" style="margin-left:auto;border:0;padding:0;color:rgba(255,255,255,.38)">${esc(d.generatedAt || '')}</span>
  </div>`;

  // LEVEL 2 DRILL-IN
  if (engineAtlasSelectedId) {
    const sys = (d.factory && d.factory.id === engineAtlasSelectedId)
      ? d.factory
      : (d.systems || []).find(s => s.id === engineAtlasSelectedId);
    const db = !sys ? (d.databases || []).find(x => x.id === engineAtlasSelectedId) : null;
    const node = sys || db;
    if (!node) {
      engineAtlasSelectedId = null;
      engineAtlasSelectedFeat = null;
      renderEngineAtlas(true);
      return;
    }
    const flowsIn = (d.l1Flows || []).filter(fl => fl.to === node.id);
    const flowsOut = (d.l1Flows || []).filter(fl => fl.from === node.id);

    if (db) {
      stage.innerHTML = `${kpiHtml}<div class="ea-l2">
        <div class="ea-l2-hd">
          <div>
            <div class="ea-l2-title">
              <span>${esc(db.name)}</span>
              <span class="ea-floor-tag feature">DATABASE</span>
              <span class="seed-badge complete">${esc(db.sizeLabel || 'Live')}</span>
            </div>
            <div class="ea-l2-what">${esc(db.what || db.tagline || '')}</div>
          </div>
        </div>
        ${(db.paths && db.paths.length) ? `<div class="seed-card"><div class="seed-card-title">On-Disk / Storage Paths</div><div style="display:flex;flex-wrap:wrap;gap:6px">${db.paths.map(p => `<code style="padding:3px 7px;border-radius:5px;background:#04060A;border:1px solid rgba(255,255,255,.1);font-size:11px;color:#7DD3FC">${esc(p)}</code>`).join('')}</div></div>` : ''}
        <div class="seed-card">
          <div class="seed-card-title">Connected Systems (${flowsIn.length + flowsOut.length})</div>
          <div class="ea-l2-flows">
            ${flowsIn.map(fl => `<button type="button" class="ea-flow-btn" data-ea-open="${esc(fl.from)}">← ${esc(eaNodeTitle(d, fl.from))} · ${esc(fl.label)} ${fl.verifiedRefs ? `<span class="ea-vref">${fl.verifiedRefs} refs</span>` : ''}</button>`).join('')}
            ${flowsOut.map(fl => `<button type="button" class="ea-flow-btn" data-ea-open="${esc(fl.to)}">→ ${esc(eaNodeTitle(d, fl.to))} · ${esc(fl.label)} ${fl.verifiedRefs ? `<span class="ea-vref">${fl.verifiedRefs} refs</span>` : ''}</button>`).join('')}
          </div>
        </div>
      </div>`;
    } else {
      const feat = engineAtlasSelectedFeat;
      const allFiles = [...(sys.uiFiles || []), ...(sys.rustFiles || [])];
      const featFiles = feat && Array.isArray(feat.files) && feat.files.length
        ? allFiles.filter(f => feat.files.includes(f.file || f.rel))
        : null;
      const uiList = featFiles ? (sys.uiFiles || []).filter(f => feat.files.includes(f.file || f.rel)) : (sys.uiFiles || []);
      const rsList = featFiles ? (sys.rustFiles || []).filter(f => feat.files.includes(f.file || f.rel)) : (sys.rustFiles || []);
      const floorLabel = sys.layer === 'factory' ? 'FACTORY' : (sys.layer === 'engine' ? 'ENGINE' : 'UTILITY');

      stage.innerHTML = `${kpiHtml}<div class="ea-l2">
        <div class="ea-l2-hd">
          <div>
            <div class="ea-l2-title">
              <span>${esc(feat ? `${sys.name} / ${feat.name}` : sys.name)}</span>
              <span class="ea-floor-tag ${esc(sys.layer === 'utility' ? 'utility' : sys.layer)}">${feat ? 'FEATURE' : floorLabel}</span>
              ${eaRotBadge(sys.rotScore, sys.health)}
              ${feat ? `<button type="button" class="seed-btn sec xs" data-ea-open="${esc(sys.id)}">Parent: ${esc(sys.name)}</button>` : ''}
            </div>
            <div class="ea-l2-what">${esc(feat ? (feat.what || feat.detail || sys.what) : (sys.what || sys.tagline))}</div>
          </div>
          <div style="display:flex;gap:10px;font-size:11px;color:rgba(255,255,255,.56);font-variant-numeric:tabular-nums">
            <span>LOC <b style="color:#fff">${Number(sys.loc || 0).toLocaleString()}</b></span>
            <span>Tests <b style="color:var(--cli-ok)">${sys.tests || 0}</b></span>
            <span>Unwraps <b style="color:${(sys.unwraps || 0) >= 60 ? 'var(--cli-warn)' : '#fff'}">${sys.unwraps || 0}</b></span>
            <span>Dead #id <b style="color:${sys.orphans ? 'var(--cli-err)' : 'var(--cli-ok)'}">${sys.orphans || 0}</b></span>
          </div>
        </div>
        ${(!feat && sys.features && sys.features.length) ? `<div class="seed-card" style="gap:6px">
          <div class="seed-card-title">Owned Features (${sys.features.length}) — click to inspect feature files</div>
          <div class="ea-feat-list" style="border:0;padding:0">
            ${sys.features.map((f, idx) => `<button type="button" class="ea-feat-chip ${String(f.name || '').includes('⚠') ? 'warn' : ''}" data-ea-feat="${esc(sys.id)}::${idx}">${esc(f.name)}</button>`).join('')}
          </div>
        </div>` : ''}
        ${(flowsIn.length || flowsOut.length) ? `<div class="seed-card" style="gap:6px">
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
        ${eaRenderFilesTable('UI / Frontend Files', uiList)}
        ${eaRenderFilesTable('Rust / Backend & Script Files', rsList)}
      </div>`;
    }
    bindEngineAtlasEvents(stage);
    return;
  }

  // LEVEL 1: BUILDING STACK
  const engines = (d.systems || []).filter(s => s.layer === 'engine');
  const utilities = (d.systems || []).filter(s => s.layer === 'utility');

  stage.innerHTML = `${kpiHtml}
    <div class="ea-factory-wrap">
      <div class="ea-factory-hd" data-ea-open="${esc(d.factory.id)}" data-ea-node="${esc(d.factory.id)}">
        <div>
          <span class="ea-factory-title">00 ${esc(d.factory.name)}</span>
          <span class="ea-factory-sub" style="margin-left:8px">${esc(d.factory.tagline)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;font-size:10.5px;color:rgba(255,255,255,.55)">
          <span>${(d.factory.uiFiles.length + d.factory.rustFiles.length)} scripts · ${(d.factory.loc / 1000).toFixed(1)}kL</span>
          ${eaRotBadge(d.factory.rotScore, d.factory.health)}
        </div>
      </div>

      <div class="ea-floor">
        <div class="ea-floor-hd"><span><span class="ea-floor-num">01</span>ENTRY &amp; EXTERNAL BRIDGES</span><span>Inbound / Outbound Boundaries</span></div>
        <div class="ea-ext-row">
          ${(d.externals || []).map(ex => `<div class="ea-node ea-ext" data-ea-node="${esc(ex.id)}">
            <div class="ea-node-top"><span class="ea-node-name">${esc(ex.name)}</span></div>
            <div class="ea-node-tag">${esc(ex.tagline || '')}</div>
          </div>`).join('')}
        </div>
      </div>

      <div class="ea-floor">
        <div class="ea-floor-hd"><span><span class="ea-floor-num">02</span>BRAIN ENGINES</span><span>Core computational &amp; media intelligence · downward-only deps</span></div>
        <div class="ea-eng-grid">
          ${engines.map(s => `<div class="ea-node ea-eng rot-${esc(s.health)}" data-ea-open="${esc(s.id)}" data-ea-node="${esc(s.id)}">
            <div class="ea-node-top">
              <span class="ea-node-name">${esc(s.name)}</span>
              ${eaRotBadge(s.rotScore, s.health)}
            </div>
            <div class="ea-node-tag">${esc(s.tagline || '')}</div>
            <div class="ea-node-meta">
              <span>${(s.loc / 1000).toFixed(1)}kL</span>
              <span>· ${(s.uiFiles.length + s.rustFiles.length)}f</span>
              ${s.tests ? `<span style="color:var(--cli-ok)">· ${s.tests}t</span>` : ''}
            </div>
          </div>`).join('')}
        </div>
      </div>

      <div class="ea-floor">
        <div class="ea-floor-hd"><span><span class="ea-floor-num">03</span>UTILITIES &amp; PER-UTILITY FEATURES</span><span>Click any utility or feature chip to drill into its UI → Rust → DB stack</span></div>
        <div class="ea-util-grid">
          ${utilities.map(s => `<div class="ea-node ea-util rot-${esc(s.health)}" data-ea-open="${esc(s.id)}" data-ea-node="${esc(s.id)}">
            <div class="ea-node-top">
              <span class="ea-node-name">${esc(s.name)}</span>
              ${eaRotBadge(s.rotScore, s.health)}
            </div>
            <div class="ea-node-tag">${esc(s.tagline || '')}</div>
            ${(s.features && s.features.length) ? `<div class="ea-feat-list">
              ${s.features.map((f, idx) => `<button type="button" class="ea-feat-chip ${String(f.name || '').includes('⚠') ? 'warn' : ''}" data-ea-feat="${esc(s.id)}::${idx}">${esc(f.name)}</button>`).join('')}
            </div>` : ''}
            <div class="ea-node-meta">
              <span>${(s.loc / 1000).toFixed(1)}kL</span>
              <span>· ${(s.uiFiles.length + s.rustFiles.length)}f</span>
              ${s.tests ? `<span style="color:var(--cli-ok)">· ${s.tests}t</span>` : ''}
            </div>
          </div>`).join('')}
        </div>
      </div>

      <div class="ea-floor">
        <div class="ea-floor-hd"><span><span class="ea-floor-num">04</span>PERSISTENT DATABASES &amp; CACHES</span><span>Measured live on disk</span></div>
        <div class="ea-db-grid">
          ${(d.databases || []).map(db => `<div class="ea-node ea-db rot-healthy" data-ea-open="${esc(db.id)}" data-ea-node="${esc(db.id)}">
            <div class="ea-node-top"><span class="ea-node-name">${esc(db.name)}</span></div>
            <div class="ea-node-tag">${esc(db.tagline || '')}</div>
            <div class="ea-node-meta"><span style="color:var(--cli-ok)">${esc(db.sizeLabel || 'Live')}</span></div>
          </div>`).join('')}
        </div>
      </div>
    </div>
    <div class="ea-hover-bar" id="ea-hover-bar">
      <span>Hover any floor box to trace verified data flows · Click any Engine, Utility, Feature chip, or Database to inspect files</span>
      <span style="color:rgba(255,255,255,.38)">CLI: <code>atlas &lt;name&gt;</code> · <code>atlas rot</code></span>
    </div>`;

  bindEngineAtlasEvents(stage);
}

function bindEngineAtlasEvents(stage) {
  if (!stage || stage._eaBound) return;
  stage._eaBound = true;
  stage.addEventListener('click', e => {
    const featBtn = e.target.closest('[data-ea-feat]');
    if (featBtn && stage.contains(featBtn)) {
      e.stopPropagation();
      const [sysId, idxStr] = String(featBtn.dataset.eaFeat || '').split('::');
      const sys = (engineAtlasData?.systems || []).find(s => s.id === sysId);
      const feat = sys?.features?.[Number(idxStr)] || null;
      if (sys && feat) {
        engineAtlasSelectedId = sysId;
        engineAtlasSelectedFeat = feat;
        renderEngineAtlas(true);
      }
      return;
    }
    const openEl = e.target.closest('[data-ea-open]');
    if (openEl && stage.contains(openEl)) {
      const targetId = openEl.dataset.eaOpen;
      if (targetId) {
        engineAtlasSelectedId = targetId;
        engineAtlasSelectedFeat = null;
        renderEngineAtlas(true);
      }
    }
  });
  stage.addEventListener('mouseover', e => {
    if (engineAtlasSelectedId || !engineAtlasData) return;
    const nodeEl = e.target.closest('[data-ea-node]');
    if (!nodeEl || !stage.contains(nodeEl)) return;
    const nid = nodeEl.dataset.eaNode;
    if (!nid || stage._eaHoverId === nid) return;
    stage._eaHoverId = nid;
    const connected = new Set([nid]);
    const matchingFlows = [];
    for (const fl of (engineAtlasData.l1Flows || [])) {
      if (fl.from === nid || fl.to === nid) {
        connected.add(fl.from);
        connected.add(fl.to);
        matchingFlows.push(fl);
      }
    }
    stage.querySelectorAll('[data-ea-node]').forEach(el => {
      const id = el.dataset.eaNode;
      el.classList.toggle('ea-hot', id === nid);
      el.classList.toggle('ea-dim', matchingFlows.length > 0 && !connected.has(id));
    });
    const bar = $('#ea-hover-bar');
    if (bar) {
      const title = eaNodeTitle(engineAtlasData, nid);
      const flowSummary = matchingFlows.slice(0, 4).map(fl => {
        const peer = fl.from === nid ? `→ ${eaNodeTitle(engineAtlasData, fl.to)}` : `← ${eaNodeTitle(engineAtlasData, fl.from)}`;
        return `${peer} (${fl.label})`;
      }).join(' · ');
      bar.innerHTML = `<span><b>${esc(title)}</b>${flowSummary ? ` · ${esc(flowSummary)}` : ' · click to inspect files'}</span><span style="color:var(--cli-ok)">${matchingFlows.length} verified flow${matchingFlows.length === 1 ? '' : 's'}</span>`;
    }
  });
  stage.addEventListener('mouseleave', () => {
    if (engineAtlasSelectedId) return;
    stage._eaHoverId = '';
    stage.querySelectorAll('[data-ea-node]').forEach(el => {
      el.classList.remove('ea-hot', 'ea-dim');
    });
    const bar = $('#ea-hover-bar');
    if (bar) {
      bar.innerHTML = '<span>Hover any floor box to trace verified data flows · Click any Engine, Utility, Feature chip, or Database to inspect files</span><span style="color:rgba(255,255,255,.38)">CLI: <code>atlas &lt;name&gt;</code> · <code>atlas rot</code></span>';
    }
  });
}

if ($('#engine-atlas-back')) {
  $('#engine-atlas-back').onclick = () => {
    engineAtlasSelectedId = null;
    engineAtlasSelectedFeat = null;
    renderEngineAtlas(true);
  };
}
if ($('#engine-atlas-rot')) {
  $('#engine-atlas-rot').onclick = () => {
    engineAtlasRotXray = !engineAtlasRotXray;
    renderEngineAtlas(true);
  };
}
if ($('#engine-atlas-wide')) {
  $('#engine-atlas-wide').onclick = () => {
    engineAtlasWide = !engineAtlasWide;
    const wb = $('.engine-workbench');
    if (wb) wb.classList.toggle('atlas-wide', engineCoreFilter === 'atlas' && engineAtlasWide);
    renderEngineAtlas(true);
  };
}
if ($('#engine-atlas-refresh')) {
  $('#engine-atlas-refresh').onclick = () => loadEngineAtlas(true);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && curTab === 'seed' && engineCoreFilter === 'atlas' && engineAtlasSelectedId) {
    engineAtlasSelectedId = null;
    engineAtlasSelectedFeat = null;
    renderEngineAtlas(true);
  }
});
