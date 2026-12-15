/* ================= SANGO FORGE: LIVE SUBAGENT CUBES, HUMAN TRIAGE & SWARMANDEER PILL ================= */
let forgeStateData = null;
let forgePollTimer = 0;
let forgeFetching = false;
let forgeShowKilled = false;
let forgeSelectedAgent = '';
let forgeHoverAgent = '';
let forgeTriageFilter = 'open';
let forgeTrayOpen = false;
let forgeTrayTab = 'thread';
let forgeAttachedCtx = null;
let forgeSending = false;
let forgeLastFetchAt = 0;
let forgeArcsRaf = 0;

function forgeHeaders(extra = {}) {
  const h = Object.assign({}, extra);
  const pin = (typeof window !== 'undefined' && window._sangoEnginePin) ? String(window._sangoEnginePin) : '';
  if (pin) h['X-Sango-Engine-Pin'] = pin;
  return h;
}

async function forgeApi(url, opts = {}) {
  const headers = forgeHeaders(opts.headers || {});
  return api(url, { ...opts, headers, noCache: true });
}

function forgeRelTime(tsInput) {
  if (!tsInput) return '';
  let ms = 0;
  if (typeof tsInput === 'number') {
    ms = tsInput > 1e12 ? tsInput : tsInput * 1000;
  } else {
    const s = String(tsInput).trim();
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      ms = n > 1e12 ? n : n * 1000;
    } else {
      const parsed = Date.parse(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
      ms = Number.isFinite(parsed) ? parsed : 0;
    }
  }
  if (!ms) return String(tsInput || '').slice(11, 16);
  const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diff < 10) return 'now';
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function forgeTrunc(str, max = 140) {
  const s = String(str || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function forgeStateRank(m) {
  const st = String(m?.state || '').toLowerCase();
  if (st === 'working') return 0;
  if (m?.role === 'coordinator') return 1;
  if (st === 'waiting') return 2;
  if (st === 'stopped') return 3;
  return 4;
}

function isForgeAuthorizedClient() {
  return !!(engineUnlocked && ((typeof state !== 'undefined' && state && state.engine_unlocked) || (typeof window !== 'undefined' && window._sangoEnginePin)));
}

function forgeSyncPillDockVisibility() {
  const dock = $('#forge-cmd-dock');
  if (!dock) return;
  const visible = curTab === 'seed' && isForgeAuthorizedClient();
  dock.hidden = !visible;
  if (!visible && forgeTrayOpen) {
    forgeSetTrayOpen(false);
  }
}

function forgeStopPolling() {
  if (forgePollTimer) {
    clearInterval(forgePollTimer);
    forgePollTimer = 0;
  }
}

function syncEngineForgeLifecycle(forceFetch = false) {
  forgeSyncPillDockVisibility();
  const active = curTab === 'seed' && isForgeAuthorizedClient();
  if (!active) {
    forgeStopPolling();
    return;
  }
  if (forceFetch || !forgeStateData || (Date.now() - forgeLastFetchAt) > 2500) {
    refreshForgeState();
  }
  if (!forgePollTimer) {
    forgePollTimer = setInterval(() => {
      if (curTab !== 'seed' || !isForgeAuthorizedClient()) {
        forgeStopPolling();
        return;
      }
      if (document.hidden) return;
      refreshForgeState();
    }, 3000);
  }
}

async function refreshForgeState() {
  if (forgeFetching || curTab !== 'seed' || !isForgeAuthorizedClient()) return;
  forgeFetching = true;
  try {
    const data = await forgeApi('/api/forge/state');
    forgeStateData = data;
    forgeLastFetchAt = Date.now();
    renderForgeAll();
  } catch (err) {
    if (err && err.status === 403) {
      forgeStopPolling();
      forgeSyncPillDockVisibility();
      const grid = $('#forge-cubes-grid');
      if (grid && !forgeStateData) {
        grid.innerHTML = `<div class="ef-empty">Engine padlock required to inspect Forge.</div>`;
      }
    } else if (!forgeStateData) {
      const grid = $('#forge-cubes-grid');
      if (grid) {
        grid.innerHTML = `<div class="ef-empty">Could not reach Forge backend (${esc(err?.message || 'offline')}).</div>`;
      }
    }
  } finally {
    forgeFetching = false;
  }
}

function forgeVisibleMembers() {
  const list = Array.isArray(forgeStateData?.members) ? forgeStateData.members.slice() : [];
  list.sort((a, b) => forgeStateRank(a) - forgeStateRank(b) || String(a.name || '').localeCompare(String(b.name || '')));
  if (forgeShowKilled) return list;
  const active = list.filter(m => !m.killed && m.state !== 'killed' && m.state !== 'stopped');
  return active.length ? active : list;
}

function renderForgeHeaderAndBadges() {
  const d = forgeStateData;
  const titleEl = $('#forge-swarm-title');
  const metaEl = $('#forge-swarm-meta');
  const dotEl = $('#forge-live-dot');
  const pillDot = $('#forge-pill-dot');
  const navCnt = $('#forge-nav-cnt');
  const goalBar = $('#forge-goal-bar');
  const showBtn = $('#forge-show-killed-btn');
  const dispatchBadge = $('#forge-dispatch-badge');
  const threadCnt = $('#forge-thread-cnt');

  if (!d) return;
  const swarm = d.swarm || {};
  const members = Array.isArray(d.members) ? d.members : [];
  const workingCnt = members.filter(m => m.state === 'working').length;
  const waitingCnt = members.filter(m => !m.killed && m.state === 'waiting').length;
  const killedCnt = members.filter(m => m.killed || m.state === 'killed' || m.state === 'stopped').length;
  const counts = d.feedback_counts || { open: 0, dispatched: 0, resolved: 0, total: 0 };
  const inbox = Array.isArray(d.inbox) ? d.inbox : [];

  if (titleEl) titleEl.textContent = swarm.title || 'Sango Forge';
  if (metaEl) {
    const parts = [];
    if (swarm.found) {
      parts.push(`${workingCnt} working`);
      parts.push(`${waitingCnt} waiting`);
      if (swarm.board_head) parts.push(`#${swarm.board_head}`);
    } else {
      parts.push('No active swarm detected');
    }
    metaEl.textContent = parts.join(' · ');
  }
  if (dotEl) {
    dotEl.className = 'ef-live-dot' + (workingCnt > 0 ? ' is-working' : (swarm.found ? ' is-idle' : ''));
  }
  if (pillDot) {
    pillDot.className = 'ef-pill-dot' + (workingCnt > 0 ? ' is-busy' : '');
    pillDot.title = workingCnt > 0
      ? `Swarmandeer · ${workingCnt} agent${workingCnt === 1 ? '' : 's'} working`
      : 'Swarmandeer ready';
  }
  if (navCnt) {
    const openN = Number(counts.open || 0);
    navCnt.textContent = String(openN);
    navCnt.hidden = openN <= 0;
  }
  if (showBtn) {
    showBtn.setAttribute('aria-pressed', String(forgeShowKilled));
    showBtn.textContent = killedCnt > 0 ? `Show finished (${killedCnt})` : 'Show finished';
  }
  if (goalBar) {
    const g = swarm.goal || {};
    if (g.title || g.line) {
      goalBar.hidden = false;
      goalBar.innerHTML = `${g.title ? `<b>${esc(g.title)}</b>` : ''}${g.line ? `<span>${esc(forgeTrunc(g.line, 180))}</span>` : ''}`;
    } else {
      goalBar.hidden = true;
    }
  }
  if (dispatchBadge) {
    const mode = d.dispatch_available || 'inbox_queue';
    dispatchBadge.textContent = mode === 'conversation_service'
      ? 'Live Tunnel'
      : (mode === 'agy_cli' ? 'agy CLI' : 'Inbox Queue');
  }
  if (threadCnt) {
    threadCnt.textContent = String(inbox.length);
    threadCnt.hidden = inbox.length <= 0;
  }
}

function renderForgeCubes() {
  const grid = $('#forge-cubes-grid');
  if (!grid || !forgeStateData) return;
  const visible = forgeVisibleMembers();
  if (!visible.length) {
    grid.innerHTML = `<div class="ef-empty">No swarm agents found yet. Send a prompt to Swarmandeer below to start a wave.</div>`;
    forgeScheduleArcs();
    return;
  }

  grid.innerHTML = visible.map(m => {
    const name = String(m.name || 'agent');
    const st = String(m.state || (m.killed ? 'killed' : 'waiting')).toLowerCase();
    const isSel = forgeSelectedAgent === name;
    const taskLine = m.task || (m.role === 'coordinator' ? 'Swarm coordinator · routes work & ships waves' : (m.last_post_preview || 'Standing by on message board'));
    const liveFocus = m.focus
      || (m.last_tool_summary ? `${m.last_tool || 'tool'}: ${m.last_tool_summary}` : '')
      || (m.last_tool ? `tool: ${m.last_tool}` : '')
      || (st === 'working' ? 'Working…' : (st === 'waiting' ? 'Asleep on board' : st));
    const age = forgeRelTime(m.last_activity);
    return `
      <button type="button" class="ef-cube st-${esc(st)}${isSel ? ' is-selected' : ''}" data-agent-name="${esc(name)}" aria-pressed="${isSel ? 'true' : 'false'}">
        <div class="ef-cube-top">
          <span class="ef-cube-id">
            <span class="ef-dot st-${esc(st)}"></span>
            <span class="ef-cube-name">${esc(name)}</span>
          </span>
          <span class="ef-cube-state">${esc(st)}</span>
        </div>
        <div class="ef-cube-task">${esc(forgeTrunc(taskLine, 120))}</div>
        <div class="ef-cube-foot">
          <span class="ef-cube-focus" title="${esc(liveFocus)}">${esc(forgeTrunc(liveFocus, 56))}</span>
          ${age ? `<span class="ef-cube-age">${esc(age)}</span>` : ''}
        </div>
      </button>`;
  }).join('');

  grid.querySelectorAll('.ef-cube').forEach(btn => {
    const nm = btn.dataset.agentName || '';
    btn.onclick = () => {
      forgeSelectedAgent = forgeSelectedAgent === nm ? '' : nm;
      renderForgeCubes();
      renderForgeXray();
      forgeScheduleArcs();
    };
    btn.onmouseenter = () => {
      if (forgeHoverAgent !== nm) {
        forgeHoverAgent = nm;
        forgeScheduleArcs();
      }
    };
    btn.onmouseleave = () => {
      if (forgeHoverAgent === nm) {
        forgeHoverAgent = '';
        forgeScheduleArcs();
      }
    };
  });

  forgeScheduleArcs();
}

function forgeScheduleArcs() {
  if (forgeArcsRaf) cancelAnimationFrame(forgeArcsRaf);
  forgeArcsRaf = requestAnimationFrame(() => {
    forgeArcsRaf = 0;
    renderForgeArcsSvg();
  });
}

function renderForgeArcsSvg() {
  const svg = $('#forge-arcs-svg');
  const stage = $('#forge-cubes-stage');
  const grid = $('#forge-cubes-grid');
  if (!svg || !stage || !grid || !forgeStateData) return;
  const view = $('#engine-forge-view');
  if (!view || view.hidden) return;

  const sRect = stage.getBoundingClientRect();
  if (sRect.width < 20 || sRect.height < 20) {
    svg.innerHTML = '';
    return;
  }
  svg.setAttribute('viewBox', `0 0 ${Math.round(sRect.width)} ${Math.round(sRect.height)}`);

  const boxes = new Map();
  grid.querySelectorAll('.ef-cube[data-agent-name]').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    boxes.set(el.dataset.agentName, {
      cx: r.left - sRect.left + r.width / 2,
      cy: r.top - sRect.top + r.height / 2,
      w: r.width,
      h: r.height,
    });
  });

  const arcs = Array.isArray(forgeStateData.arcs) ? forgeStateData.arcs : [];
  const seenPairs = new Map();
  for (let i = arcs.length - 1; i >= 0; i--) {
    const a = arcs[i];
    if (!a || !a.from || !a.to || a.from === a.to) continue;
    if (!boxes.has(a.from) || !boxes.has(a.to)) continue;
    const key = `${a.from}->${a.to}`;
    if (!seenPairs.has(key)) seenPairs.set(key, a);
    if (seenPairs.size >= 10) break;
  }

  if (!seenPairs.size) {
    svg.innerHTML = '';
    return;
  }

  const activeFocus = forgeHoverAgent || forgeSelectedAgent;
  const paths = [];
  let idx = 0;
  for (const arc of seenPairs.values()) {
    const p1 = boxes.get(arc.from);
    const p2 = boxes.get(arc.to);
    const dx = p2.cx - p1.cx;
    const dy = p2.cy - p1.cy;
    const dist = Math.hypot(dx, dy) || 1;
    // Offset slightly inward from centers toward edges
    const ux = dx / dist;
    const uy = dy / dist;
    const x1 = p1.cx + ux * Math.min(34, p1.w * 0.25);
    const y1 = p1.cy + uy * Math.min(24, p1.h * 0.25);
    const x2 = p2.cx - ux * Math.min(34, p2.w * 0.25);
    const y2 = p2.cy - uy * Math.min(24, p2.h * 0.25);
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    const bend = Math.min(48, Math.max(18, dist * 0.16)) * (idx % 2 === 0 ? -1 : 1);
    const cx = mx - uy * bend;
    const cy = my + ux * bend;

    const isHot = !!activeFocus && (arc.from === activeFocus || arc.to === activeFocus);
    const isDim = !!activeFocus && !isHot;
    const cls = isHot ? ' is-hot' : (isDim ? ' is-dim' : '');
    paths.push(
      `<path class="ef-arc-path${cls}" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" />`
      + `<circle class="ef-arc-node${isHot ? ' is-hot' : ''}" cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="${isHot ? 3.2 : 2.3}" />`
    );
    idx++;
  }
  svg.innerHTML = paths.join('');
}

function renderForgeXray() {
  const el = $('#forge-xray');
  if (!el) return;
  if (!forgeSelectedAgent || !forgeStateData) {
    el.hidden = true;
    return;
  }
  const m = (forgeStateData.members || []).find(x => x.name === forgeSelectedAgent);
  if (!m) {
    el.hidden = true;
    return;
  }
  const posts = Array.isArray(m.recent_posts) ? m.recent_posts.slice(-6).reverse() : [];
  const shots = Array.isArray(m.screenshots) ? m.screenshots : [];

  el.hidden = false;
  el.innerHTML = `
    <div class="ef-xray-hd">
      <div class="ef-xray-title">
        <span class="ef-dot st-${esc(m.state || 'waiting')}"></span>
        <span class="ef-xray-name">@${esc(m.name)}</span>
        <span class="ef-xray-pill">${esc(m.state || 'waiting')}</span>
        ${m.model ? `<span class="ef-xray-pill">${esc(m.model)}</span>` : ''}
        ${m.workspace_mode ? `<span class="ef-xray-pill">${esc(m.workspace_mode)}</span>` : ''}
      </div>
      <div class="ef-xray-acts">
        <button type="button" class="ef-act-btn is-primary" id="forge-xray-ask">→ Swarmandeer</button>
        <button type="button" class="ef-icon-btn" id="forge-xray-close" title="Close X-Ray" aria-label="Close X-Ray">✕</button>
      </div>
    </div>
    <div class="ef-xray-meta">
      <div class="ef-xray-kv">
        <span class="ef-xray-k">Focus</span>
        <span class="ef-xray-v">${esc(m.focus || 'Idle / awaiting mention')}</span>
      </div>
      <div class="ef-xray-kv">
        <span class="ef-xray-k">Last Tool</span>
        <span class="ef-xray-v">${esc(m.last_tool ? `${m.last_tool}${m.last_tool_summary ? ' — ' + m.last_tool_summary : ''}` : 'None recorded')}</span>
      </div>
      <div class="ef-xray-kv">
        <span class="ef-xray-k">Activity</span>
        <span class="ef-xray-v">${esc(m.last_activity ? `${forgeRelTime(m.last_activity)} ago` : '—')}${m.last_post_seq ? ` · last post #${m.last_post_seq}` : ''}</span>
      </div>
    </div>
    ${m.task ? `<div class="ef-xray-kv"><span class="ef-xray-k">Assigned Slice</span><span class="ef-xray-v">${esc(m.task)}</span></div>` : ''}
    ${shots.length ? `<div class="ef-xray-shots">${shots.map(s => `<span class="ef-xray-shot-chip" title="${esc(s)}">📷 ${esc(s.split('/').pop() || s)}</span>`).join('')}</div>` : ''}
    <div class="ef-xray-posts">
      ${posts.length ? posts.map(p => `
        <div class="ef-xray-post">
          <div class="ef-xray-post-hd">#${esc(p.seq)} · ${esc(p.time || '')}</div>
          <div>${esc(forgeTrunc(p.text, 340))}</div>
        </div>`).join('') : `<div class="ef-empty-inline">No board posts recorded yet for @${esc(m.name)}.</div>`}
    </div>`;

  const closeBtn = $('#forge-xray-close');
  if (closeBtn) closeBtn.onclick = () => {
    forgeSelectedAgent = '';
    renderForgeCubes();
    renderForgeXray();
    forgeScheduleArcs();
  };
  const askBtn = $('#forge-xray-ask');
  if (askBtn) askBtn.onclick = () => {
    forgeAttachContext({
      kind: 'agent',
      title: `@${m.name}`,
      detail: m.focus || m.task || m.last_post_preview || `Swarm member ${m.name} (${m.state})`,
      ref_id: m.name,
    });
  };
}

function renderForgeSignals() {
  const listEl = $('#forge-signals-list');
  const cntEl = $('#forge-signals-cnt');
  if (!listEl || !forgeStateData) return;
  const arcs = Array.isArray(forgeStateData.arcs) ? forgeStateData.arcs : [];
  if (cntEl) cntEl.textContent = String(arcs.length);
  const recent = arcs.slice(-8).reverse();
  if (!recent.length) {
    listEl.innerHTML = `<div class="ef-empty-inline">No inter-agent @mentions recorded yet.</div>`;
    return;
  }
  listEl.innerHTML = recent.map(a => `
    <div class="ef-sig-row">
      <span class="ef-sig-hop">${esc(a.from)}<span class="ef-sig-arrow">→</span>${esc(a.to)}</span>
      <span class="ef-sig-txt" title="${esc(a.text || '')}">${esc(forgeTrunc(a.text || '', 110))}</span>
      <span class="ef-sig-seq">#${esc(a.seq || '')}</span>
    </div>`).join('');
}

function renderForgeTriage() {
  const listEl = $('#forge-triage-list');
  const openBadge = $('#forge-triage-open-cnt');
  const tfOpen = $('#forge-tf-open');
  const tfDisp = $('#forge-tf-dispatched');
  const tfRes = $('#forge-tf-resolved');
  if (!listEl || !forgeStateData) return;

  const items = Array.isArray(forgeStateData.feedback) ? forgeStateData.feedback : [];
  const counts = forgeStateData.feedback_counts || {
    open: items.filter(i => (i.status || 'open') === 'open').length,
    dispatched: items.filter(i => i.status === 'dispatched').length,
    resolved: items.filter(i => i.status === 'resolved').length,
  };

  if (openBadge) openBadge.textContent = String(counts.open || 0);
  if (tfOpen) tfOpen.textContent = String(counts.open || 0);
  if (tfDisp) tfDisp.textContent = String(counts.dispatched || 0);
  if (tfRes) tfRes.textContent = String(counts.resolved || 0);

  $$('#forge-triage-tabs .ef-triage-tab').forEach(btn => {
    const on = btn.dataset.triageFilter === forgeTriageFilter;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });

  const filtered = items.filter(i => (i.status || 'open') === forgeTriageFilter);
  if (!filtered.length) {
    const emptyMsg = forgeTriageFilter === 'open'
      ? 'Inbox zero — no open human feedback or dictionary bug flags.'
      : (forgeTriageFilter === 'dispatched' ? 'No items currently dispatched to Swarmandeer.' : 'No resolved items yet.');
    listEl.innerHTML = `<div class="ef-empty-inline">${emptyMsg}</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(item => {
    const isFlag = item.source === 'jp_flag';
    const srcLabel = isFlag ? 'Dict Flag' : 'User Feedback';
    const who = item.reporter || 'User';
    const age = forgeRelTime(item.ts_ms || item.created_at);
    const word = item.word || item.surface || '';
    const epTag = [item.anime_id, item.ep_id].filter(Boolean).join(' · ');
    const isResolved = item.status === 'resolved';

    let contentHtml = '';
    if (isFlag) {
      contentHtml += `
        <div class="ef-flag-word-row">
          ${word ? `<span class="ef-flag-word">${esc(word)}</span>` : ''}
          ${item.reading ? `<span class="ef-flag-reading">${esc(item.reading)}</span>` : ''}
          ${epTag ? `<span class="ef-flag-ep">${esc(epTag)}</span>` : ''}
        </div>`;
      if (item.sentence) {
        contentHtml += `<div class="ef-flag-sent">${esc(forgeTrunc(item.sentence, 160))}</div>`;
      }
      if (item.text) {
        contentHtml += `<div class="ef-triage-body">${esc(forgeTrunc(item.text, 220))}</div>`;
      }
    } else {
      const head = item.title || item.category || '';
      if (head) contentHtml += `<div class="ef-flag-word-row"><span class="ef-triage-who">${esc(head)}</span>${item.page ? `<span class="ef-flag-ep">${esc(item.page)}</span>` : ''}</div>`;
      contentHtml += `<div class="ef-triage-body">${esc(forgeTrunc(item.text || '(No message)', 260))}</div>`;
    }

    return `
      <article class="ef-triage-item" data-triage-id="${esc(item.id)}">
        <div class="ef-triage-top">
          <span class="ef-src-tag ${isFlag ? 'is-flag' : 'is-feedback'}">${srcLabel}</span>
          <span class="ef-triage-who">${esc(who)}</span>
          ${age ? `<span class="ef-triage-age">${esc(age)}</span>` : ''}
        </div>
        ${contentHtml}
        <div class="ef-triage-acts">
          <button type="button" class="ef-act-btn is-primary" data-forge-dispatch="${esc(item.id)}">→ Swarmandeer</button>
          <button type="button" class="ef-act-btn is-ok" data-forge-resolve="${esc(item.id)}" data-next-status="${isResolved ? 'open' : 'resolved'}">${isResolved ? '↺ Reopen' : '✓ Resolve'}</button>
        </div>
      </article>`;
  }).join('');

  listEl.querySelectorAll('[data-forge-dispatch]').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.forgeDispatch;
      const item = items.find(x => x.id === id);
      if (!item) return;
      const isFlag = item.source === 'jp_flag';
      const title = isFlag
        ? `Dict Flag: ${item.word || item.surface || 'entry'}`
        : `Feedback: ${forgeTrunc(item.title || item.text || 'report', 36)}`;
      const detailParts = [];
      if (isFlag) {
        if (item.word || item.surface) detailParts.push(`Word: ${item.word || item.surface}${item.reading ? ` (${item.reading})` : ''}`);
        if (item.sentence) detailParts.push(`Sentence: ${item.sentence}`);
        if (item.anime_id || item.ep_id) detailParts.push(`Episode: ${[item.anime_id, item.ep_id].filter(Boolean).join(' / ')}`);
      }
      if (item.text) detailParts.push(`Note: ${item.text}`);
      if (item.reporter) detailParts.push(`Reporter: ${item.reporter}`);
      forgeAttachContext({
        kind: item.source || 'feedback',
        title,
        detail: detailParts.join(' | '),
        ref_id: item.id,
      });
    };
  });

  listEl.querySelectorAll('[data-forge-resolve]').forEach(btn => {
    btn.onclick = async () => {
      const id = btn.dataset.forgeResolve;
      const nextStatus = btn.dataset.nextStatus || 'resolved';
      await forgeMutateTriage(id, nextStatus);
    };
  });
}

async function forgeMutateTriage(id, status) {
  if (!id) return;
  try {
    const res = await forgeApi('/api/forge/triage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    if (forgeStateData && Array.isArray(forgeStateData.feedback)) {
      const target = forgeStateData.feedback.find(i => i.id === id);
      if (target) target.status = status;
      if (res && res.counts) forgeStateData.feedback_counts = res.counts;
    }
    renderForgeHeaderAndBadges();
    renderForgeTriage();
    toast(status === 'resolved' ? 'Marked resolved ✓' : (status === 'dispatched' ? 'Marked dispatched' : 'Reopened item'));
  } catch (err) {
    toast(err?.message || 'Failed to update triage status', true);
  }
}

function forgeRenderContextChip() {
  const chip = $('#forge-ctx-chip');
  const lbl = $('#forge-ctx-lbl');
  const inp = $('#forge-cmd-inp');
  if (!chip || !lbl) return;
  if (!forgeAttachedCtx) {
    chip.hidden = true;
    lbl.textContent = '';
    if (inp) inp.placeholder = 'Talk to Swarmandeer…';
    return;
  }
  chip.hidden = false;
  lbl.textContent = forgeAttachedCtx.title || forgeAttachedCtx.kind || 'Context';
  chip.title = forgeAttachedCtx.detail || forgeAttachedCtx.title || '';
  if (inp) inp.placeholder = `Instructions for ${forgeAttachedCtx.title || 'this item'}…`;
}

function forgeAttachContext(ctx) {
  if (!ctx || typeof ctx !== 'object') return;
  forgeAttachedCtx = {
    kind: String(ctx.kind || 'context'),
    title: String(ctx.title || 'Attached context'),
    detail: String(ctx.detail || ''),
    ref_id: String(ctx.ref_id || ''),
  };
  forgeRenderContextChip();
  const pill = $('#forge-cmd-pill');
  const inp = $('#forge-cmd-inp');
  if (pill) {
    pill.classList.add('is-pulsing');
    setTimeout(() => pill.classList.remove('is-pulsing'), 700);
  }
  if (inp) {
    inp.focus();
  }
}

function forgeSetTrayOpen(open) {
  forgeTrayOpen = !!open;
  const tray = $('#forge-thread-tray');
  const btn = $('#forge-thread-btn');
  if (tray) tray.hidden = !forgeTrayOpen;
  if (btn) btn.setAttribute('aria-expanded', String(forgeTrayOpen));
  if (forgeTrayOpen) renderForgeTray();
}

function renderForgeTray() {
  const body = $('#forge-tray-body');
  if (!body) return;
  $$('#forge-tray-tabs .ef-tray-tab').forEach(btn => {
    const on = btn.dataset.trayTab === forgeTrayTab;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });

  if (!forgeStateData) {
    body.innerHTML = `<div class="ef-empty-inline">Connecting to Swarmandeer…</div>`;
    return;
  }

  if (forgeTrayTab === 'board') {
    const board = Array.isArray(forgeStateData.board) ? forgeStateData.board.slice(-14).reverse() : [];
    if (!board.length) {
      body.innerHTML = `<div class="ef-empty-inline">No swarm board messages yet.</div>`;
      return;
    }
    body.innerHTML = board.map(msg => `
      <div class="ef-msg-item">
        <div class="ef-msg-top">
          <span class="ef-msg-who">@${esc(msg.agent || 'agent')}</span>
          <span>#${esc(msg.seq || '')}</span>
          <span>${esc(msg.time || '')}</span>
        </div>
        <div class="ef-msg-text">${esc(forgeTrunc(msg.text || '', 260))}</div>
      </div>`).join('');
    return;
  }

  const inbox = Array.isArray(forgeStateData.inbox) ? forgeStateData.inbox.slice(-20).reverse() : [];
  if (!inbox.length) {
    body.innerHTML = `<div class="ef-empty-inline">Send a prompt below — or click <b>→ Swarmandeer</b> on any Human Feedback item, Dict Flag, or Atlas source file.</div>`;
    return;
  }
  body.innerHTML = inbox.map(entry => {
    const st = String(entry.status || 'queued_for_swarmandeer');
    const stLabel = st === 'dispatched' ? 'dispatched' : (st === 'replied' ? 'replied' : 'queued');
    const okCls = (st === 'dispatched' || st === 'replied') ? ' is-ok' : '';
    const age = forgeRelTime(entry.ts_ms);
    return `
      <div class="ef-msg-item">
        <div class="ef-msg-top">
          <span class="ef-msg-who">${esc(entry.author || 'You')}</span>
          <span class="ef-msg-status${okCls}">${esc(stLabel)}</span>
          ${age ? `<span>${esc(age)}</span>` : ''}
        </div>
        ${entry.context && entry.context.title ? `<div class="ef-msg-ctx">↳ ${esc(entry.context.title)}</div>` : ''}
        <div class="ef-msg-text">${esc(entry.text || '')}</div>
        ${entry.reply_preview ? `<div class="ef-msg-reply">${esc(entry.reply_preview)}</div>` : ''}
      </div>`;
  }).join('');
}

async function submitForgePrompt(e) {
  if (e) e.preventDefault();
  if (forgeSending) return;
  const inp = $('#forge-cmd-inp');
  const sendBtn = $('#forge-send-btn');
  const rawText = (inp ? inp.value : '').trim();
  const text = rawText || (forgeAttachedCtx ? `Investigate and fix ${forgeAttachedCtx.title}` : '');
  if (!text) {
    if (inp) inp.focus();
    return;
  }

  forgeSending = true;
  if (sendBtn) sendBtn.disabled = true;
  try {
    const payload = {
      text,
      mode: 'swarm',
    };
    if (forgeAttachedCtx) payload.context = forgeAttachedCtx;
    const res = await forgeApi('/api/forge/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (inp) inp.value = '';
    const dispatchedRef = forgeAttachedCtx && (forgeAttachedCtx.kind === 'feedback' || forgeAttachedCtx.kind === 'jp_flag')
      ? forgeAttachedCtx.ref_id
      : '';
    forgeAttachedCtx = null;
    forgeRenderContextChip();

    if (forgeStateData) {
      if (!Array.isArray(forgeStateData.inbox)) forgeStateData.inbox = [];
      if (res && res.entry) forgeStateData.inbox.push(res.entry);
      if (dispatchedRef && Array.isArray(forgeStateData.feedback)) {
        const hit = forgeStateData.feedback.find(f => f.id === dispatchedRef);
        if (hit && hit.status !== 'dispatched') {
          hit.status = 'dispatched';
          if (forgeStateData.feedback_counts) {
            forgeStateData.feedback_counts.open = Math.max(0, (forgeStateData.feedback_counts.open || 0) - 1);
            forgeStateData.feedback_counts.dispatched = (forgeStateData.feedback_counts.dispatched || 0) + 1;
          }
        }
      }
    }
    forgeTrayTab = 'thread';
    forgeSetTrayOpen(true);
    renderForgeAll();
    const modeLbl = res?.dispatch_mode === 'conversation_service'
      ? 'Dispatched to Swarmandeer ✓'
      : 'Queued for Swarmandeer ✓';
    toast(modeLbl);
  } catch (err) {
    toast(err?.message || 'Failed to send prompt to Swarmandeer', true);
  } finally {
    forgeSending = false;
    if (sendBtn) sendBtn.disabled = false;
  }
}

function renderForgeAll() {
  renderForgeHeaderAndBadges();
  renderForgeCubes();
  renderForgeXray();
  renderForgeSignals();
  renderForgeTriage();
  if (forgeTrayOpen) renderForgeTray();
}

/* ================= WIRE FORGE & SWARMANDEER EVENTS ================= */
if ($('#forge-show-killed-btn')) {
  $('#forge-show-killed-btn').onclick = () => {
    forgeShowKilled = !forgeShowKilled;
    renderForgeHeaderAndBadges();
    renderForgeCubes();
  };
}
if ($('#forge-refresh-btn')) {
  $('#forge-refresh-btn').onclick = () => refreshForgeState();
}
$$('#forge-triage-tabs .ef-triage-tab').forEach(btn => {
  btn.onclick = () => {
    forgeTriageFilter = btn.dataset.triageFilter || 'open';
    renderForgeTriage();
  };
});
if ($('#forge-cmd-pill')) {
  $('#forge-cmd-pill').onsubmit = submitForgePrompt;
}
if ($('#forge-ctx-clr')) {
  $('#forge-ctx-clr').onclick = () => {
    forgeAttachedCtx = null;
    forgeRenderContextChip();
    $('#forge-cmd-inp')?.focus();
  };
}
if ($('#forge-thread-btn')) {
  $('#forge-thread-btn').onclick = () => forgeSetTrayOpen(!forgeTrayOpen);
}
if ($('#forge-tray-close')) {
  $('#forge-tray-close').onclick = () => forgeSetTrayOpen(false);
}
$$('#forge-tray-tabs .ef-tray-tab').forEach(btn => {
  btn.onclick = () => {
    forgeTrayTab = btn.dataset.trayTab || 'thread';
    renderForgeTray();
  };
});

document.addEventListener('keydown', e => {
  if (curTab !== 'seed') return;
  if (e.key === 'Escape' && forgeTrayOpen) {
    e.preventDefault();
    e.stopPropagation();
    forgeSetTrayOpen(false);
  }
}, true);

window.addEventListener('resize', () => {
  if (curTab === 'seed' && typeof engineIdeView !== 'undefined' && engineIdeView === 'forge') {
    forgeScheduleArcs();
  }
});

if ($('#forge-swarm-col')) {
  $('#forge-swarm-col').addEventListener('scroll', () => forgeScheduleArcs(), { passive: true });
}

if (typeof window !== 'undefined') {
  window.forgeAttachContext = forgeAttachContext;
  window.syncEngineForgeLifecycle = syncEngineForgeLifecycle;
}
