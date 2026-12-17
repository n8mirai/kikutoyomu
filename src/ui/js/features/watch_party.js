/* ================= PHANTOM MULTIPLAYER IMMERSION MODE (ROBUST HOST CLOCK + NAV PORTALS + CALM SUBTITLE PRESENCE) ================= */
const phantomDictCache = new Map();
let watchParty = {
  active: false,
  isHost: false,
  localPaused: false,  // passive guest intentionally paused locally (play resumes & catches up to host!)
  hostId: '',
  partnerId: '',
  peers: [],
  timer: 0,
  raf: 0,
  busy: false,
  lastBgPulseMs: 0,
  mx: 0.5,
  my: 0.5,
  lastSampleMs: 0,
  outPath: [],         // micro-batched [mx, my, dt_ms] recorded at 40Hz
  pathSeq: 0,
  hideActivity: false,
  actionText: '',
  actionSeq: 0,
  seenSeq: new Map(),
  knownPeers: new Set(),
  peerNames: new Map(),
  tracks: new Map(),   // accountId -> cursor, portal & whisper state
  lastSync: null,      // authoritative host clock { rev, host_id, source_kind, source_id, episode_id, title, expected_time, paused, by_id, by_name, receivedAt }
  lastAppliedRev: 0,
  applyingSyncUntil: 0,
  pendingSyncCmd: null,
  lastAutoSwitchKey: '',
  syncLocked: false,
  hadPeers: false,
  dismissedJoinMs: new Map(), // accountId -> last dismissed joined_ms (prevents forcible re-joins!)
  lastYtPlaying: null,
  lastYtTime: 0,
  lastNavSig: '',
  lastSubActivityKey: '',
};

function isPartyPlayerTab(t) {
  return t === 'subs' || t === 'yt-play';
}

function isPeerOnMyView(peerTab) {
  const pt = peerTab || 'subs';
  if (isPartyPlayerTab(curTab) && isPartyPlayerTab(pt)) return true;
  return pt === curTab;
}

function getNavPortalEl(tab, _peerId = '') {
  const t = tab || 'subs';
  if (t === 'cards') return $('#t-cards');
  if (t === 'anime' || t === 'subs' || t === 'wordmap' || t === 'yt' || t === 'yt-play' || t === 'anki') return $('#brand-home');
  if (t === 'books') return $('#t-books');
  if (t === 'seed') return $('#t-seed');
  if (t === 'settings' || t === 'history') return $('#b-set');
  if (t === 'compare' || t === 'profile' || t === 'vocab' || t === 'ai' || t === 'playlists') return $('#b-acct');
  return $('#nav-party-pill') || $('#brand-home');
}

function getNavPortalCoords(tab, peerId = '') {
  let el = getNavPortalEl(tab, peerId);
  let r = el ? el.getBoundingClientRect() : null;
  if (!r || (r.width < 2 && r.height < 2)) {
    el = $('#nav-party-pill') || $('#brand-home');
    r = el ? el.getBoundingClientRect() : null;
  }
  if (!r || (r.width < 2 && r.height < 2)) {
    return { cx: 32, cy: 120, orbX: 46, orbY: 134, el: null };
  }
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  // Sit at bottom-right rim of the nav icon so it NEVER collides with top-right red notification badges!
  const orbX = Math.max(8, Math.min((window.innerWidth || 1) - 8, r.right - 3));
  const orbY = Math.max(8, Math.min((window.innerHeight || 1) - 8, r.bottom - 3));
  return { cx, cy, orbX, orbY, el };
}

function spawnPortalRipple(layer, x, y, dir = 'in') {
  if (!layer || !Number.isFinite(x) || !Number.isFinite(y)) return;
  const r = document.createElement('span');
  r.className = `phantom-portal-ripple ${dir === 'out' ? 'out' : 'in'}`;
  r.style.left = `${x.toFixed(1)}px`;
  r.style.top = `${y.toFixed(1)}px`;
  layer.appendChild(r);
  setTimeout(() => r.remove(), dir === 'out' ? 720 : 560);
}

function clearTrackPortalOrb(tr, withRipple = false, layer = null, cx = null, cy = null) {
  if (!tr) return;
  if (withRipple && layer && Number.isFinite(cx) && Number.isFinite(cy)) {
    spawnPortalRipple(layer, cx, cy, 'out');
  }
  if (tr.portalOrbNode) {
    tr.portalOrbNode.remove();
    tr.portalOrbNode = null;
  }
}

function recordPartyPointerSample(e, force = false) {
  if (!watchParty.active || document.hidden || !document.hasFocus()) return;
  const w = window.innerWidth || 1, h = window.innerHeight || 1;
  const nx = Math.max(0, Math.min(1, e.clientX / w));
  const ny = Math.max(0, Math.min(1, e.clientY / h));
  watchParty.mx = nx;
  watchParty.my = ny;
  const now = performance.now();
  const gap = watchParty.lastSampleMs ? (now - watchParty.lastSampleMs) : 0;
  // Reset cleanly after tab-switch / long idle so we never stitch a huge jump with a fake tiny dt!
  if (gap > 650) {
    watchParty.outPath = [[Number(nx.toFixed(4)), Number(ny.toFixed(4)), 140]];
    watchParty.lastSampleMs = now;
    return;
  }
  const dt = watchParty.lastSampleMs ? Math.min(260, Math.round(gap)) : 28;
  if (force || dt >= 24) {
    watchParty.lastSampleMs = now;
    watchParty.outPath.push([Number(nx.toFixed(4)), Number(ny.toFixed(4)), Math.max(16, dt)]);
    if (watchParty.outPath.length > 24) watchParty.outPath.shift();
  }
}
window.addEventListener('pointermove', e => recordPartyPointerSample(e, false), { passive: true });
window.addEventListener('pointerdown', e => recordPartyPointerSample(e, true), { passive: true });
window.addEventListener('blur', () => { watchParty.lastSampleMs = 0; watchParty.outPath = []; });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { watchParty.lastSampleMs = 0; watchParty.outPath = []; }
});

function syncGuestToHostNow(forcePlay = false) {
  if (!watchParty.active || watchParty.isHost) return false;
  const clk = watchParty.lastSync;
  const primary = watchParty.peers[0];
  const t = clk
    ? Math.max(0, clk.expected_time + (clk.paused ? 0 : (performance.now() - clk.receivedAt) / 1000))
    : Number(primary?.time_secs || 0);
  if (!Number.isFinite(t)) return false;
  watchParty.localPaused = false;
  watchParty.applyingSyncUntil = performance.now() + 950;
  const shouldPlay = forcePlay || (clk ? !clk.paused : true);
  if (activeMediaSource === 'local' && audio) {
    if (Math.abs((audio.currentTime || 0) - t) > 0.45) {
      audio.currentTime = t;
    }
    audio.playbackRate = 1.0;
    if (clk && clk.paused && !forcePlay) {
      if (!audio.paused) audio.pause();
    } else if (shouldPlay && audio.paused) {
      audio.play().catch(() => {});
    }
    if (typeof syncSubtitleToAudio === 'function') syncSubtitleToAudio(true);
    watchParty.syncLocked = true;
    renderNavPartyNode();
    return true;
  }
  if (activeMediaSource === 'yt' && ytAdapter) {
    if (Math.abs((ytAdapter.getTime?.() || 0) - t) > 0.65) {
      ytAdapter.seek(t);
    }
    if (clk && clk.paused && !forcePlay) {
      if (ytAdapter.isPlaying?.()) ytAdapter.pause();
    } else if (shouldPlay && !ytAdapter.isPlaying?.()) {
      ytAdapter.play();
    }
    watchParty.syncLocked = true;
    renderNavPartyNode();
    return true;
  }
  return false;
}

function closePartyPop() {
  const pop = $('#party-pop');
  if (!pop) return;
  pop.hidden = true;
  pop._anchor = null;
  const pill = $('#nav-party-pill');
  if (pill) pill.setAttribute('aria-expanded', 'false');
}

function ensurePhantomPartyDom() {
  let layer = $('#phantom-party-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'phantom-party-layer';
    document.body.appendChild(layer);
  }
  let pop = $('#party-pop');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'party-pop';
    pop.className = 'party-pop';
    pop.hidden = true;
    document.body.appendChild(pop);
    pop.addEventListener('click', e => {
      e.stopPropagation();
      const dmTarget = e.target.closest('[data-party-dm]');
      if (dmTarget) {
        const pid = dmTarget.dataset.partyDm;
        closePartyPop();
        if (pid) { dmActivePeerId = pid; compareTargetId = pid; }
        setTab('compare');
        return;
      }
      const act = e.target.closest('[data-party-act]');
      if (!act) return;
      const k = act.dataset.partyAct;
      closePartyPop();
      if (k === 'close') return;
      if (k === 'leave') { leaveWatchParty(); return; }
      if (k === 'toggle-activity') {
        watchParty.hideActivity = !watchParty.hideActivity;
        if (watchParty.hideActivity) {
          layer.style.display = 'none';
          clearAllPeerSubtitleHighlights();
          for (const [, tr] of watchParty.tracks.entries()) {
            if (tr.node) tr.node.style.opacity = '0';
            if (tr.portalOrbNode) tr.portalOrbNode.style.display = 'none';
            tr.lastLookupKey = '';
            updatePhantomWordWhisper(tr, '', null);
          }
          layer.querySelectorAll('.phantom-card-bloom, .phantom-wake, .phantom-portal-ripple').forEach(el => el.remove());
        } else {
          layer.style.display = '';
          for (const [, tr] of watchParty.tracks.entries()) {
            if (tr.portalOrbNode) tr.portalOrbNode.style.display = '';
          }
          syncPeerSubtitleActivity(watchParty.peers, true);
        }
        toast(watchParty.hideActivity ? 'Peer cursors hidden' : 'Peer cursors visible');
        return;
      }
      if (k === 'dm') {
        const pid = watchParty.peers[0]?.account_id || watchParty.partnerId;
        if (pid) { dmActivePeerId = pid; compareTargetId = pid; }
        setTab('compare');
        return;
      }
      if (k === 'sync') {
        if (watchParty.isHost) {
          pushPartySyncCmd('seek');
          toast('Broadcasted your live timestamp to party');
          return;
        }
        if (syncGuestToHostNow(false)) {
          const clk = watchParty.lastSync;
          const liveT = clk ? (clk.expected_time + (clk.paused ? 0 : (performance.now() - clk.receivedAt) / 1000)) : 0;
          toast(`Synced with host at ${fmtClock(liveT)}`);
        }
      }
    });
    document.addEventListener('click', e => {
      if (!pop.hidden && !pop.contains(e.target) && !(pop._anchor && pop._anchor.contains(e.target))) {
        closePartyPop();
      }
    });
  }
  return { layer, pop };
}

function createRoundedGlassCursorNode(peerId) {
  const node = document.createElement('div');
  node.className = 'phantom-cur';
  node.dataset.phId = peerId;
  const safeId = String(peerId || 'p').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fillId = `phGlassFill-${safeId}`;
  const rimId = `phGlassRim-${safeId}`;
  // Pure rounded, colorless, super-ephemeral water-glass cursor with unique gradient IDs for multi-person rooms!
  node.innerHTML = `
    <svg class="phantom-cur-svg" viewBox="0 0 28 28" aria-hidden="true">
      <defs>
        <linearGradient id="${fillId}" x1="15%" y1="8%" x2="85%" y2="92%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.44"/>
          <stop offset="50%" stop-color="#FFFFFF" stop-opacity="0.15"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.06"/>
        </linearGradient>
        <linearGradient id="${rimId}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.82"/>
          <stop offset="55%" stop-color="#FFFFFF" stop-opacity="0.36"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.16"/>
        </linearGradient>
      </defs>
      <path d="M5.4 3.9 C4.4 3.4 3.4 4.3 3.8 5.4 L9.1 21.1 C9.6 22.5 11.5 22.6 12.2 21.3 L14.9 16.3 C15.2 15.7 15.7 15.2 16.3 14.9 L21.3 12.2 C22.6 11.5 22.5 9.6 21.1 9.1 Z"
            fill="url(#${fillId})" stroke="url(#${rimId})" stroke-width="1.25" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="M6.8 6.6 L10.1 16.2" stroke="#FFFFFF" stroke-opacity="0.34" stroke-width="1.0" stroke-linecap="round"/>
    </svg>`;
  return node;
}

function triggerPhantomRipple(track) {
  if (!track || !track.node || track.portalState !== 'free' || watchParty.hideActivity) return;
  const r = document.createElement('span');
  r.className = 'phantom-ripple';
  track.node.appendChild(r);
  setTimeout(() => r.remove(), 1200);
}

function spawnYuugenWake(layer, px, py, vxPx, vyPx, speedPx) {
  if (!layer) return;
  const existing = layer.querySelectorAll('.phantom-wake');
  if (existing.length >= 6) return;
  const w = document.createElement('span');
  w.className = 'phantom-wake';
  const angDeg = Math.atan2(vyPx, vxPx) * (180 / Math.PI);
  const strength = Math.max(0.08, Math.min(0.20, 0.08 + (speedPx / 1200) * 0.12));
  const sz = Math.round(18 + Math.min(14, speedPx * 0.014));
  w.style.left = `${(px + 9).toFixed(1)}px`;
  w.style.top = `${(py + 10).toFixed(1)}px`;
  w.style.width = `${sz}px`;
  w.style.height = `${Math.round(sz * 0.78)}px`;
  w.style.setProperty('--wk-ang', `${angDeg.toFixed(1)}deg`);
  w.style.setProperty('--wk-op', strength.toFixed(3));
  layer.appendChild(w);
  setTimeout(() => w.remove(), 1420);
}

// Catmull-Rom cubic spline evaluation (C1 smooth curved trajectories between micro-batched waypoints)
function evalCatmullRom(p0, p1, p2, p3, u) {
  const u2 = u * u, u3 = u2 * u;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * u +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * u3
  );
}

function positionPhantomWordWhisper(whisper, tokEl) {
  if (!whisper) return false;
  if (!tokEl || !tokEl.isConnected) {
    whisper.style.visibility = 'hidden';
    return false;
  }
  const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
  const r = tokEl.getBoundingClientRect();
  // Only show whisper when the exact subtitle token is visibly on screen (never float aimlessly over the video!)
  if (r.width < 1 || r.bottom < 16 || r.top > vh - 16) {
    whisper.style.visibility = 'hidden';
    return false;
  }
  whisper.style.visibility = '';
  const ww = Math.min(310, whisper.offsetWidth || 190);
  const wh = whisper.offsetHeight || 28;
  const left = Math.max(12, Math.min(vw - ww - 12, r.left + r.width / 2 - ww / 2));
  const aboveY = r.top - wh - 7;
  const top = aboveY >= 12 ? aboveY : Math.min(vh - wh - 12, r.bottom + 7);
  whisper.style.left = `${left.toFixed(1)}px`;
  whisper.style.top = `${top.toFixed(1)}px`;
  return true;
}

function stepPhantomCursorRaf(now) {
  if (!watchParty.active) {
    watchParty.raf = 0;
    return;
  }
  watchParty.raf = requestAnimationFrame(stepPhantomCursorRaf);
  const { layer } = ensurePhantomPartyDom();
  if (!watchParty.peers.length || watchParty.hideActivity) {
    layer.style.display = 'none';
    return;
  }
  layer.style.display = '';
  const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
  const playTime = now - 160; // 160ms smooth jitter buffer
  const omega = 16.5;         // Critically damped 2D spring

  for (const [peerId, tr] of watchParty.tracks.entries()) {
    const dt = Math.min(0.05, Math.max(0.001, (now - (tr.lastRaf || now)) / 1000));
    tr.lastRaf = now;

    // Keep anchored peer word whisper glued smoothly to its exact subtitle token while scrolling
    if (tr.whisperNode && tr.whisperNode.isConnected) {
      if (isPeerOnMyView(tr.activeTab) && isPartyPlayerTab(curTab)) {
        positionPhantomWordWhisper(tr.whisperNode, tr.whisperAnchorTok);
      } else {
        tr.whisperNode.style.visibility = 'hidden';
      }
    }

    // Advance live pointer target (used when free or emerging out of a nav portal!)
    const q = tr.queue;
    if (q.length >= 2) {
      while (q.length > 2 && q[1].t <= playTime) {
        tr.prevPt = q.shift();
      }
      if (q.length >= 2) {
        const a = q[0], b = q[1];
        const span = Math.max(1, b.t - a.t);
        const u = Math.max(0, Math.min(1, (playTime - a.t) / span));
        const p0 = tr.prevPt || a;
        const p3 = q[2] || b;
        tr.tx = evalCatmullRom(p0.x, a.x, b.x, p3.x, u);
        tr.ty = evalCatmullRom(p0.y, a.y, b.y, p3.y, u);
      } else {
        tr.tx = q[0].x;
        tr.ty = q[0].y;
      }
    } else if (q.length === 1) {
      tr.tx = q[0].x;
      tr.ty = q[0].y;
    }

    const peerTab = tr.activeTab || 'subs';
    const onMyView = isPeerOnMyView(peerTab);

    // === NAV-ICON LIQUID GLASS PORTAL STATE MACHINE ===
    if (!onMyView) {
      // Peer is on another nav page -> glide mouse INTO that nav icon and become a Liquid Glass portal ball!
      if (tr.portalState === 'free' || tr.portalState === 'exiting') {
        tr.portalState = 'entering';
        tr.portalTab = peerTab;
        tr.portalStartAt = now;
        tr.portalFromX = tr.x;
        tr.portalFromY = tr.y;
        tr.sink = 0;
        clearTrackPortalOrb(tr, false);
      } else if (tr.portalState === 'docked' && tr.portalTab !== peerTab) {
        // Peer switched from one off-page nav tab to another (e.g. Cards -> Settings) -> arc cleanly across the nav rail!
        const oldCoords = getNavPortalCoords(tr.portalTab, peerId);
        clearTrackPortalOrb(tr, true, layer, oldCoords.cx, oldCoords.cy);
        tr.portalState = 'entering';
        tr.portalTab = peerTab;
        tr.portalStartAt = now;
        tr.portalFromX = oldCoords.cx / vw;
        tr.portalFromY = oldCoords.cy / vh;
        tr.x = tr.portalFromX;
        tr.y = tr.portalFromY;
      }

      const targetCoords = getNavPortalCoords(tr.portalTab || peerTab, peerId);
      if (tr.portalState === 'entering') {
        const p = Math.min(1, Math.max(0, (now - tr.portalStartAt) / 380));
        const ease = p < 0.5 ? (4 * p * p * p) : (1 - Math.pow(-2 * p + 2, 3) / 2);
        const startX = tr.portalFromX * vw;
        const startY = tr.portalFromY * vh;
        const curX = startX + (targetCoords.cx - startX) * ease;
        const curY = startY + (targetCoords.cy - startY) * ease;
        tr.x = curX / vw;
        tr.y = curY / vh;
        if (tr.node) {
          const sc = Math.max(0.20, 1.0 - ease * 0.78);
          const op = Math.max(0.08, 0.64 * (1 - ease * 0.82));
          const rot = ease * 26;
          const bl = ease * 1.4;
          tr.node.style.transform = `translate3d(${(curX - 5).toFixed(2)}px, ${(curY - 5).toFixed(2)}px, 0) rotate(${rot.toFixed(1)}deg) scale(${sc.toFixed(3)})`;
          tr.node.style.opacity = op.toFixed(3);
          tr.node.style.filter = bl > 0.1 ? `blur(${bl.toFixed(2)}px)` : '';
        }
        if (p >= 1) {
          tr.portalState = 'docked';
          if (tr.node) tr.node.style.opacity = '0';
          spawnPortalRipple(layer, targetCoords.cx, targetCoords.cy, 'in');
          const orb = document.createElement('span');
          orb.className = 'phantom-portal-orb';
          orb.style.left = `${targetCoords.orbX.toFixed(1)}px`;
          orb.style.top = `${targetCoords.orbY.toFixed(1)}px`;
          layer.appendChild(orb);
          tr.portalOrbNode = orb;
        }
      } else if (tr.portalState === 'docked') {
        if (tr.node) tr.node.style.opacity = '0';
        if (!tr.portalOrbNode || !tr.portalOrbNode.isConnected) {
          const orb = document.createElement('span');
          orb.className = 'phantom-portal-orb';
          layer.appendChild(orb);
          tr.portalOrbNode = orb;
        }
        tr.portalOrbNode.style.display = '';
        tr.portalOrbNode.style.left = `${targetCoords.orbX.toFixed(1)}px`;
        tr.portalOrbNode.style.top = `${targetCoords.orbY.toFixed(1)}px`;
      }
      continue;
    }

    // Peer IS on our current view! If they were in a nav portal, emerge smoothly OUT of that nav icon!
    if (tr.portalState === 'docked' || tr.portalState === 'entering') {
      const exitCoords = getNavPortalCoords(tr.portalTab || 'cards', peerId);
      clearTrackPortalOrb(tr, true, layer, exitCoords.cx, exitCoords.cy);
      tr.x = exitCoords.cx / vw;
      tr.y = exitCoords.cy / vh;
      if (Number.isFinite(tr.latestMx) && Number.isFinite(tr.latestMy)) {
        tr.tx = tr.latestMx;
        tr.ty = tr.latestMy;
      }
      tr.vx = 0;
      tr.vy = 0;
      tr.queue = [];
      tr.prevPt = null;
      tr.sink = 0;
      tr.lastMoveAt = now;
      tr.portalState = 'exiting';
      tr.portalStartAt = now;
    }

    // Critically-damped 2D spring step (zero overshoot, zero jitter!)
    const exp = Math.exp(-omega * dt);
    const dx = tr.x - tr.tx;
    const dy = tr.y - tr.ty;
    tr.x = tr.tx + (dx + (tr.vx + omega * dx) * dt) * exp;
    tr.vx = (tr.vx - omega * (tr.vx + omega * dx) * dt) * exp;
    tr.y = tr.ty + (dy + (tr.vy + omega * dy) * dt) * exp;
    tr.vy = (tr.vy - omega * (tr.vy + omega * dy) * dt) * exp;

    if (tr.node) {
      const px = Math.max(2, Math.min(vw - 26, tr.x * vw));
      const py = Math.max(2, Math.min(vh - 26, tr.y * vh));
      const vxPx = tr.vx * vw;
      const vyPx = tr.vy * vh;
      const speedPx = Math.hypot(vxPx, vyPx);

      let emergeK = 1;
      if (tr.portalState === 'exiting') {
        const ep = Math.min(1, Math.max(0, (now - tr.portalStartAt) / 340));
        emergeK = 1 - Math.pow(1 - ep, 3);
        if (ep >= 1) tr.portalState = 'free';
      }

      // 沈む (Shizumu): the longer AFK, the deeper it sinks — all the way to 0 over playback!
      const afkSec = Math.max(0, (now - tr.lastMoveAt) / 1000);
      const rawSink = Math.max(0, Math.min(1, (afkSec - 1.1) / 9.5));
      const targetSink = rawSink * rawSink * (3 - 2 * rawSink);
      const easeRate = targetSink < (tr.sink || 0) ? 7.5 : 1.9;
      tr.sink = (tr.sink || 0) + (targetSink - (tr.sink || 0)) * (1 - Math.exp(-easeRate * dt));
      const s = tr.sink;

      // Subtle hydro-slosh banking as it moves through water
      const targetTilt = Math.max(-6.5, Math.min(6.5, vxPx * 0.011));
      tr.tilt = (tr.tilt || 0) + (targetTilt - (tr.tilt || 0)) * (1 - Math.exp(-10 * dt));
      const sloshStretch = Math.min(0.055, speedPx * 0.00008);

      const sinkY = s * 16.0;
      const sc = (1.0 - s * 0.24) * (0.28 + 0.72 * emergeK);
      const op = s > 0.992 ? 0 : 0.58 * Math.max(0, 1 - s) * (0.18 + 0.82 * emergeK);
      const blurPx = s * 3.4 + (1 - emergeK) * 1.6;

      tr.node.style.transform = `translate3d(${px.toFixed(2)}px, ${(py + sinkY).toFixed(2)}px, 0) rotate(${tr.tilt.toFixed(2)}deg) scale(${(sc * (1 + sloshStretch)).toFixed(3)}, ${(sc * (1 - sloshStretch * 0.65)).toFixed(3)})`;
      tr.node.style.opacity = op.toFixed(3);
      tr.node.style.filter = blurPx > 0.08 ? `blur(${blurPx.toFixed(2)}px)` : '';

      // 幽玄 (Yūgen): faint non-distracting water-wake slosh when gliding across the surface
      if (speedPx > 46 && s < 0.55 && emergeK > 0.7) {
        const distSinceWake = Math.hypot(px - (tr.lastWakeX ?? px), py - (tr.lastWakeY ?? py));
        if ((now - (tr.lastWakeAt || 0)) >= 115 && distSinceWake >= 24) {
          tr.lastWakeAt = now;
          tr.lastWakeX = px;
          tr.lastWakeY = py;
          spawnYuugenWake(layer, px, py, vxPx, vyPx, speedPx);
        }
      }
    }
  }
}

function findPeerSubtitleTarget(feed, word, cueIdx) {
  if (!feed) return { row: null, tok: null };
  let row = null;
  const stageDock = feed.id === 'yt-feed' ? $('#yt-stage-sub') : (feed.id === 'sub-feed' ? $('#local-stage-sub') : null);
  if (stageDock && stageDock.offsetParent !== null) {
    if (typeof cueIdx === 'number' && cueIdx >= 0) {
      row = stageDock.querySelector(`.sub-row[data-sub-idx="${cueIdx}"]`);
    } else {
      row = stageDock.querySelector('.sub-row');
    }
  }
  if (!row && typeof cueIdx === 'number' && cueIdx >= 0) {
    row = feed.querySelector(`.sub-row[data-sub-idx="${cueIdx}"]`);
  }
  if (!row) {
    row = (stageDock && stageDock.offsetParent !== null ? stageDock.querySelector('.sub-row') : null) || feed.querySelector('.sub-row.cur');
  }
  let tok = null;
  if (row && word) {
    try {
      tok = row.querySelector(`.tok[data-word="${CSS.escape(word)}"]`);
    } catch {}
  }
  return { row, tok };
}

async function updatePhantomWordWhisper(tr, word, tokEl, peerName = '') {
  const { layer } = ensurePhantomPartyDom();
  if (!word || !tokEl) {
    tr.whisperAnchorTok = null;
    if (tr.whisperNode) {
      const old = tr.whisperNode;
      tr.whisperNode = null;
      old.classList.remove('show');
      old.classList.add('fading');
      setTimeout(() => old.remove(), 300);
    }
    return;
  }
  tr.whisperAnchorTok = tokEl;
  if (!tr.whisperNode || !tr.whisperNode.isConnected) {
    const g = document.createElement('div');
    g.className = 'phantom-word-whisper';
    layer.appendChild(g);
    tr.whisperNode = g;
  }
  const g = tr.whisperNode;
  g.dataset.word = word;
  const whoHtml = (watchParty.peers.length > 1 && peerName)
    ? `<span class="phantom-wh-who">${esc(peerName)}</span>`
    : '';

  const paintWhisper = (entries) => {
    if (tr.whisperNode !== g || g.dataset.word !== word) return;
    const top = Array.isArray(entries) && entries.length ? entries[0] : null;
    const head = (top && top.reading && top.reading !== top.word) ? top.reading : (top?.word || word);
    const defs = top?.senses?.[0]?.defs?.slice(0, 2).join('; ') || '';
    const jlpt = (top?.jlpt && top.jlpt.length) ? `<span class="phantom-wh-jlpt">${esc(top.jlpt[0])}</span>` : '';
    g.innerHTML = `
      <span class="phantom-wh-orb" aria-hidden="true"></span>
      ${whoHtml}
      <span class="phantom-wh-rd">${esc(head)}</span>
      ${defs ? `<span class="phantom-wh-sep">·</span><span class="phantom-wh-def">${esc(defs)}</span>` : ''}
      ${jlpt}`;
    positionPhantomWordWhisper(g, tr.whisperAnchorTok);
    requestAnimationFrame(() => { if (tr.whisperNode === g) g.classList.add('show'); });
  };

  let entries = phantomDictCache.get(word);
  if (entries) {
    paintWhisper(entries);
    return;
  }
  // Quick minimalist placeholder before API reply arrives
  g.innerHTML = `<span class="phantom-wh-orb" aria-hidden="true"></span>${whoHtml}<span class="phantom-wh-rd">${esc(word)}</span>`;
  positionPhantomWordWhisper(g, tokEl);
  requestAnimationFrame(() => { if (tr.whisperNode === g) g.classList.add('show'); });

  try {
    const res = await api(`/api/dict?q=${encodeURIComponent(word)}&lemma=${encodeURIComponent(word)}`);
    entries = Array.isArray(res.entries) ? res.entries : [];
    if (entries.length) phantomDictCache.set(word, entries);
  } catch {
    entries = [];
  }
  paintWhisper(entries);
}

function clearAllPeerSubtitleHighlights() {
  document.querySelectorAll('.sub-row.phantom-row').forEach(el => el.classList.remove('phantom-row'));
  document.querySelectorAll('.tok.phantom-hover').forEach(el => el.classList.remove('phantom-hover'));
  document.querySelectorAll('.tok.phantom-hl').forEach(el => el.classList.remove('phantom-hl'));
  watchParty.lastSubActivityKey = '';
}

function syncPeerSubtitleActivity(peers, force = false) {
  if (watchParty.hideActivity) {
    clearAllPeerSubtitleHighlights();
    for (const [, tr] of watchParty.tracks.entries()) {
      if (tr.lastLookupKey || tr.whisperNode) {
        tr.lastLookupKey = '';
        updatePhantomWordWhisper(tr, '', null);
      }
    }
    return;
  }
  const feed = curTab === 'yt-play' ? $('#yt-feed') : (curTab === 'subs' ? $('#sub-feed') : null);
  const sig = `${curTab}|` + peers.map(p => `${p.account_id}:${p.active_tab || ''}:${p.lookup_cue ?? -1}:${p.lookup_word || ''}:${p.hover_cue ?? -1}:${p.hover_word || ''}`).join(';');
  if (!force && sig === watchParty.lastSubActivityKey) return;
  watchParty.lastSubActivityKey = sig;

  document.querySelectorAll('.sub-row.phantom-row').forEach(el => el.classList.remove('phantom-row'));
  document.querySelectorAll('.tok.phantom-hover').forEach(el => el.classList.remove('phantom-hover'));
  document.querySelectorAll('.tok.phantom-hl').forEach(el => el.classList.remove('phantom-hl'));

  for (const p of peers) {
    const tr = watchParty.tracks.get(p.account_id);
    if (!tr) continue;
    const peerInPlayer = feed && isPeerOnMyView(p.active_tab || 'subs');
    if (!peerInPlayer) {
      if (tr.lastLookupKey) {
        tr.lastLookupKey = '';
        updatePhantomWordWhisper(tr, '', null);
      }
      continue;
    }

    const lkWord = (p.lookup_word || '').trim();
    const lkCue = typeof p.lookup_cue === 'number' ? p.lookup_cue : -1;
    const hvWord = (p.hover_word || '').trim();
    const hvCue = typeof p.hover_cue === 'number' ? p.hover_cue : -1;

    // Layer 1 + 2a: Soft hover whisper on exact cue row + exact token
    if (hvWord) {
      const hv = findPeerSubtitleTarget(feed, hvWord, hvCue);
      if (hv.row) hv.row.classList.add('phantom-row');
      if (hv.tok && !(lkWord && hvWord === lkWord && hvCue === lkCue)) {
        hv.tok.classList.add('phantom-hover');
      }
    }

    // Layer 1 + 2b + 3: Active lookup glass ring + single-line mist whisper above exact token
    if (lkWord) {
      const lk = findPeerSubtitleTarget(feed, lkWord, lkCue);
      if (lk.row) lk.row.classList.add('phantom-row');
      if (lk.tok) lk.tok.classList.add('phantom-hl');
      const lkKey = `${lkCue}:${lkWord}`;
      if (lkKey !== tr.lastLookupKey || force) {
        if (lkKey !== tr.lastLookupKey) triggerPhantomRipple(tr);
        tr.lastLookupKey = lkKey;
        updatePhantomWordWhisper(tr, lkWord, lk.tok, p.display_name || '');
      }
    } else if (tr.lastLookupKey) {
      tr.lastLookupKey = '';
      updatePhantomWordWhisper(tr, '', null);
    }
  }
}

function spawnPhantomCardBloom(tr, word, peerName = '') {
  if (watchParty.hideActivity) return;
  const { layer } = ensurePhantomPartyDom();
  const vw = window.innerWidth || 1, vh = window.innerHeight || 1;
  let x = vw - 126, y = 86;
  if (tr && tr.portalState === 'docked') {
    const c = getNavPortalCoords(tr.portalTab || 'cards');
    x = Math.min(vw - 110, Math.max(108, c.cx + 96));
    y = Math.min(vh - 80, Math.max(64, c.cy));
  } else if (tr && tr.whisperAnchorTok && tr.whisperAnchorTok.isConnected) {
    const r = tr.whisperAnchorTok.getBoundingClientRect();
    if (r.width > 0 && r.bottom > 0 && r.top < vh) {
      x = Math.max(96, Math.min(vw - 96, r.left + r.width / 2));
      y = Math.max(64, Math.min(vh - 86, r.top - 12));
    }
  } else if (tr && tr.sink < 0.8) {
    x = Math.max(96, Math.min(vw - 96, tr.x * vw));
    y = Math.max(76, Math.min(vh - 96, tr.y * vh - 12));
  }
  const el = document.createElement('div');
  el.className = 'phantom-card-bloom';
  el.style.left = `${x.toFixed(1)}px`;
  el.style.top = `${y.toFixed(1)}px`;
  const subLbl = (watchParty.peers.length > 1 && peerName) ? `${peerName} · Card Mined` : 'Card Mined';
  el.innerHTML = `
    <span class="phantom-card-ic" aria-hidden="true">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="14" height="16" rx="2.5"/><path d="M7 4V3a1.5 1.5 0 0 1 1.5-1.5h11A1.5 1.5 0 0 1 21 3v13a1.5 1.5 0 0 1-1.5 1.5H17"/></svg>
    </span>
    <span class="phantom-card-meta">
      <span class="phantom-card-word">${esc(word || 'Card')}</span>
      <span class="phantom-card-sub">${esc(subLbl)}</span>
    </span>`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 2850);
}

function renderNavPartyNode() {
  const pill = $('#nav-party-pill');
  if (!pill) return;
  if (!watchParty.active) {
    pill.hidden = true;
    pill.innerHTML = '';
    watchParty.lastNavSig = '';
    closePartyPop();
    return;
  }
  const meId = state.active_account?.id || activeClientAccountId;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || {};
  const peers = watchParty.peers.length
    ? watchParty.peers
    : [(state.accounts || []).find(a => a.id === (watchParty.hostId || watchParty.partnerId) && a.id !== meId)].filter(Boolean);
  const totalCount = peers.length + 1;
  const statusKind = watchParty.localPaused ? 'local-paused' : (watchParty.syncLocked ? 'synced' : 'syncing');
  const sig = `${meAcct.avatar_url || ''}|${totalCount}|${statusKind}|${peers.slice(0, 2).map(p => `${p.account_id || p.id}:${p.avatar_url || ''}`).join(',')}`;
  pill.hidden = false;
  const allNames = ['You', ...peers.map(p => p.display_name || p.username || 'Friend')].join(', ');
  pill.title = `Watch Party (${totalCount}) · ${allNames}`;
  if (sig === watchParty.lastNavSig && pill.children.length) return;
  watchParty.lastNavSig = sig;

  const stackPeers = peers.slice(0, 2);
  const stackHtml = stackPeers.map(p => {
    const col = p.avatar_color || '#6366F1';
    const face = p.avatar_url
      ? `<img src="${esc(p.avatar_url)}" alt="">`
      : esc(((p.display_name || p.username || '?')[0] || '?').toUpperCase());
    return `<span class="npp-av" style="background:${esc(col)}">${face}</span>`;
  }).join('');
  const dotCls = watchParty.localPaused ? ' local-paused' : (watchParty.syncLocked ? '' : ' syncing');
  const dotTitle = watchParty.localPaused
    ? 'Locally paused · Press Play to rejoin live'
    : (watchParty.syncLocked ? 'Playback synced' : 'Syncing playback…');
  pill.innerHTML = `
    <span class="npp-stack">${stackHtml || '<span class="npp-av" style="background:#6366F1">P</span>'}</span>
    <span class="npp-cnt">${totalCount}</span>
    <span class="nav-party-sync-dot${dotCls}" title="${dotTitle}"></span>`;
}

function partyTabLabel(tab) {
  if (!tab || tab === 'subs' || tab === 'yt-play') return 'Watching together';
  if (tab === 'cards') return 'In Card Studio';
  if (tab === 'compare') return 'In Friends Hub';
  if (tab === 'settings') return 'In Settings';
  if (tab === 'profile') return 'In Profile';
  if (tab === 'anime' || tab === 'yt') return 'Browsing library';
  return 'In Sango';
}

function renderPartyPopInner(pop, anchorEl) {
  const meId = state.active_account?.id || activeClientAccountId;
  const meAcct = (state.accounts || []).find(a => a.id === meId) || state.active_account || { id: meId, display_name: 'You' };
  const peers = watchParty.peers.length
    ? watchParty.peers
    : [(state.accounts || []).find(a => a.id === (watchParty.hostId || watchParty.partnerId) && a.id !== meId)].filter(Boolean);
  const primary = peers[0] || { display_name: 'Friend' };
  const totalCount = peers.length + 1;
  const clk = watchParty.lastSync;
  const liveClockSecs = clk
    ? (clk.expected_time + (clk.paused ? 0 : (performance.now() - clk.receivedAt) / 1000))
    : Number(primary.time_secs || 0);
  const hostClockSecs = watchParty.isHost
    ? Number(activeMediaSource === 'yt' ? (ytAdapter?.getTime?.() || liveClockSecs) : (audio?.currentTime || liveClockSecs))
    : liveClockSecs;
  const statusPill = watchParty.isHost
    ? `<span class="party-status-tag host">Host · ${fmtClock(hostClockSecs)}</span>`
    : (watchParty.localPaused
      ? `<span class="party-status-tag paused">Paused locally</span>`
      : `<span class="party-status-tag ${watchParty.syncLocked ? 'synced' : 'syncing'}">${watchParty.syncLocked ? 'Synced' : 'Syncing'} · ${fmtClock(liveClockSecs)}</span>`);
  const syncBtnLabel = watchParty.isHost
    ? `Broadcast ${fmtClock(hostClockSecs)}`
    : (watchParty.localPaused ? `Rejoin Live ${fmtClock(liveClockSecs)}` : `Sync ${fmtClock(liveClockSecs)}`);
  const mediaTitle = clk?.title || getMyPartyPlaybackSnapshot().title || primary.title || 'Active session';

  const hostId = watchParty.hostId || (watchParty.isHost ? meId : watchParty.partnerId);
  const rosterMembers = [
    {
      id: meId,
      name: `${meAcct.display_name || meAcct.username || 'You'} (You)`,
      avatar_url: meAcct.avatar_url || '',
      avatar_color: meAcct.avatar_color || '#6366F1',
      isHost: watchParty.isHost || hostId === meId,
      sub: watchParty.isHost ? 'Driving room playback' : (watchParty.localPaused ? 'Paused locally' : (watchParty.syncLocked ? 'Synced live' : 'Syncing…')),
      isMe: true,
    },
    ...peers.map(p => {
      const pid = p.account_id || p.id;
      const isH = pid === hostId;
      let sub = partyTabLabel(p.active_tab);
      if (p.lookup_word) sub = `Looking up 「${p.lookup_word}」`;
      else if (p.paused && isPartyPlayerTab(p.active_tab || 'subs')) sub = isH ? 'Host paused' : 'Paused locally';
      else if (isH) sub = 'Driving room playback';
      return {
        id: pid,
        name: p.display_name || p.username || 'Friend',
        avatar_url: p.avatar_url || '',
        avatar_color: p.avatar_color || '#6366F1',
        isHost: isH,
        sub,
        isMe: false,
      };
    }),
  ];
  rosterMembers.sort((a, b) => Number(b.isHost) - Number(a.isHost));
  const rosterRowsHtml = rosterMembers.map(m => {
    const face = m.avatar_url
      ? `<img src="${esc(m.avatar_url)}" alt="">`
      : esc(((m.name || '?')[0] || '?').toUpperCase());
    const dmAttr = m.isMe ? '' : ` data-party-dm="${esc(m.id)}" title="Open DM with ${esc(m.name)}"`;
    return `
      <div class="party-roster-row"${dmAttr}>
        <span class="party-roster-av" style="background:${esc(m.avatar_color)}">${face}</span>
        <div class="party-roster-info">
          <span class="party-roster-name"><span>${esc(m.name)}</span>${m.isHost ? '<span class="party-host-tag">Host</span>' : ''}</span>
          <span class="party-roster-sub">${esc(m.sub)}</span>
        </div>
      </div>`;
  }).join('');

  pop.innerHTML = `
    <div class="party-pop-hd">
      <div class="party-pop-title"><span>Watch Party</span><span class="party-pop-cnt">${totalCount}</span></div>
      ${statusPill}
    </div>
    <div class="party-pop-now">
      <div class="party-pop-media">${esc(mediaTitle)}</div>
      <button type="button" class="party-pop-sync-btn" data-party-act="sync">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
        <span>${esc(syncBtnLabel)}</span>
      </button>
    </div>
    <div class="party-pop-roster">${rosterRowsHtml}</div>
    <div class="party-pop-acts">
      <button type="button" class="party-pop-btn" data-party-act="dm" title="${peers.length > 1 ? 'Open Friends Hub' : `DM ${esc(primary.display_name || 'Friend')}`}">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
        <span>${peers.length > 1 ? 'Chat' : 'DM'}</span>
      </button>
      <button type="button" class="party-pop-btn" data-party-act="toggle-activity">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${watchParty.hideActivity
          ? '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>'
          : '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><line x1="1" y1="1" x2="23" y2="23"/>'}</svg>
        <span>${watchParty.hideActivity ? 'Show' : 'Quiet'}</span>
      </button>
      <button type="button" class="party-pop-btn danger" data-party-act="leave">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        <span>Leave</span>
      </button>
    </div>`;
  pop._anchor = anchorEl;
  const r = anchorEl.getBoundingClientRect();
  const isBottomDock = r.top > window.innerHeight - 130;
  if (typeof placeGlassPopoverNear === 'function') {
    placeGlassPopoverNear(pop, anchorEl, { preferSide: isBottomDock ? 'above' : 'right', fallbackW: 268, fallbackH: 260 });
  }
}

function openPartyPopMenu(anchorEl) {
  const { pop } = ensurePhantomPartyDom();
  if (!pop || !anchorEl || !watchParty.active) return;
  if (!pop.hidden) {
    closePartyPop();
    return;
  }
  if (typeof closeDmSharePop === 'function') closeDmSharePop();
  pop.hidden = false;
  renderPartyPopInner(pop, anchorEl);
  anchorEl.setAttribute('aria-expanded', 'true');
}

if ($('#nav-party-pill')) {
  $('#nav-party-pill').addEventListener('click', e => {
    e.stopPropagation();
    openPartyPopMenu($('#nav-party-pill'));
  });
}

window.addEventListener('pagehide', () => {
  if (!watchParty.active) return;
  try {
    if (navigator.sendBeacon) navigator.sendBeacon('/api/party/leave', new Blob(['{}'], { type: 'application/json' }));
  } catch {}
});

function partyNotifyAction(text) {
  if (!watchParty.active || !text) return;
  watchParty.actionText = String(text).slice(0, 80);
  watchParty.actionSeq = Date.now();
}

function getMyPartyPlaybackSnapshot() {
  if (activeMediaSource === 'local' && currentTrack) {
    return {
      source_kind: 'anime',
      source_id: currentTrack.anime.id,
      episode_id: currentTrack.ep.id,
      title: `${currentTrack.anime.title} · EP ${pad(currentTrack.ep.number)}`,
      time_secs: Number(audio?.currentTime || 0),
      paused: !!audio?.paused,
    };
  }
  if (activeMediaSource === 'yt' && ytCurrentVideo) {
    return {
      source_kind: 'youtube',
      source_id: ytCurrentVideo.id,
      episode_id: '',
      title: ytCurrentVideo.title || 'ImmersionTube',
      time_secs: Number(ytAdapter?.getTime?.() || 0),
      paused: !ytAdapter?.isPlaying?.(),
    };
  }
  return { source_kind: '', source_id: '', episode_id: '', title: '', time_secs: 0, paused: true };
}

function pushPartySyncCmd(kind, overrideSnap = null) {
  // ONLY the host drives playback — guests are strictly passive and can NEVER drag the host!
  if (!watchParty.active || !watchParty.isHost) return;
  if (kind !== 'seed' && performance.now() < watchParty.applyingSyncUntil) return;
  const snap = overrideSnap || getMyPartyPlaybackSnapshot();
  if (!snap.source_id) return;
  watchParty.pendingSyncCmd = { kind, ...snap };
  if (!watchParty.busy) pulseWatchParty();
}

function applyPartySyncClock(sync, rttMs = 0) {
  if (!sync || !sync.source_id) return;
  const now = performance.now();
  const meId = state.active_account?.id || activeClientAccountId;
  watchParty.lastSync = { ...sync, receivedAt: now };

  // Host NEVER gets dragged around by anyone — host is strictly the source of truth!
  if (watchParty.isHost || (sync.host_id && sync.host_id === meId)) {
    watchParty.syncLocked = true;
    return;
  }

  const targetTime = Math.max(0, Number(sync.expected_time || 0) + (sync.paused ? 0 : Math.min(0.6, rttMs / 2000)));

  // 1. Ensure guest has the same episode/video loaded (NEVER yank guest out of Card Creator if they're editing!)
  const snap = getMyPartyPlaybackSnapshot();
  const sameMedia = snap.source_kind === sync.source_kind
    && snap.source_id === sync.source_id
    && (sync.source_kind !== 'anime' || snap.episode_id === sync.episode_id);

  if (!sameMedia) {
    watchParty.syncLocked = false;
    const swKey = `${sync.rev}:${sync.source_kind}:${sync.source_id}:${sync.episode_id}`;
    if (watchParty.lastAutoSwitchKey !== swKey && sync.by_id !== meId) {
      watchParty.lastAutoSwitchKey = swKey;
      watchParty.localPaused = false;
      watchParty.applyingSyncUntil = now + 2600;
      const shouldFocusPlayer = isPartyPlayerTab(curTab);
      if (sync.source_kind === 'anime' && sync.source_id) {
        playAnime(sync.source_id, sync.episode_id || null);
        if (shouldFocusPlayer) setTab('subs');
      } else if (sync.source_kind === 'youtube' && sync.source_id) {
        openYtVideo({ id: sync.source_id, title: sync.title || 'ImmersionTube', has_subs: false });
      }
    }
    return;
  }

  const isNewRev = sync.rev > watchParty.lastAppliedRev;
  if (isNewRev) watchParty.lastAppliedRev = sync.rev;
  const fromPartner = sync.by_id && sync.by_id !== meId;

  // 2. Passive guest local pause: NEVER force-unpause or yank them until they press Play themselves!
  if (watchParty.localPaused) {
    watchParty.syncLocked = false;
    if (sync.source_kind === 'anime' && audio && !audio.paused && sync.paused) {
      watchParty.applyingSyncUntil = now + 700;
      audio.pause();
    }
    return;
  }

  // 3. Apply authoritative host play/pause + smooth zero-drift lock
  if (sync.source_kind === 'anime' && audio) {
    if (audio.readyState < 1) { watchParty.syncLocked = false; return; }
    const myTime = Number(audio.currentTime || 0);
    const drift = myTime - targetTime;
    const wantPaused = !!sync.paused;

    if ((isNewRev && fromPartner) || (wantPaused !== !!audio.paused && now >= watchParty.applyingSyncUntil)) {
      watchParty.applyingSyncUntil = now + 950;
      if (wantPaused && !audio.paused) {
        audio.pause();
      } else if (!wantPaused && audio.paused) {
        applySavedVolumeToMedia(audio); // Party mode NEVER overrides user's cached local volume/mute!
        audio.play().catch(() => {});
      }
    }

    const hardThresh = wantPaused ? 0.45 : 1.35;
    if ((isNewRev && fromPartner && Math.abs(drift) > 0.35) || Math.abs(drift) > hardThresh) {
      watchParty.applyingSyncUntil = now + 950;
      audio.playbackRate = 1.0;
      audio.currentTime = targetTime;
      if (typeof syncSubtitleToAudio === 'function') syncSubtitleToAudio(true);
      watchParty.syncLocked = Math.abs(drift) < 2.2;
    } else if (!wantPaused && Math.abs(drift) > 0.35) {
      audio.playbackRate = drift > 0 ? 0.96 : 1.04;
      watchParty.syncLocked = true;
    } else {
      if (audio.playbackRate !== 1.0) audio.playbackRate = 1.0;
      watchParty.syncLocked = true;
    }
  } else if (sync.source_kind === 'youtube' && ytAdapter) {
    const myTime = Number(ytAdapter.getTime?.() || 0);
    const myPlaying = !!ytAdapter.isPlaying?.();
    const drift = myTime - targetTime;
    const wantPaused = !!sync.paused;

    if ((isNewRev && fromPartner) || (wantPaused === myPlaying && now >= watchParty.applyingSyncUntil)) {
      watchParty.applyingSyncUntil = now + 1100;
      if (wantPaused && myPlaying) ytAdapter.pause();
      else if (!wantPaused && !myPlaying) {
        try {
          if (ytPlayer?.setVolume) ytPlayer.setVolume(Math.round(getSavedVolume() * 100));
          if (getSavedMuted()) ytPlayer?.mute?.();
          else ytPlayer?.unMute?.();
        } catch {}
        ytAdapter.play();
      }
    }
    if ((isNewRev && fromPartner && Math.abs(drift) > 0.5) || Math.abs(drift) > 1.6) {
      watchParty.applyingSyncUntil = now + 1100;
      ytAdapter.seek(targetTime);
      watchParty.syncLocked = Math.abs(drift) < 2.5;
    } else {
      watchParty.syncLocked = true;
    }
  }
}

function syncPhantomPeersState(peers) {
  const { layer } = ensurePhantomPartyDom();
  const activeIds = new Set(peers.map(p => p.account_id));
  const now = performance.now();

  for (const [id, tr] of watchParty.tracks.entries()) {
    if (!activeIds.has(id)) {
      if (tr.node) tr.node.remove();
      if (tr.portalOrbNode) tr.portalOrbNode.remove();
      if (tr.whisperNode) tr.whisperNode.remove();
      watchParty.tracks.delete(id);
    }
  }

  for (const p of peers) {
    const peerTab = p.active_tab || 'subs';
    let tr = watchParty.tracks.get(p.account_id);
    if (!tr) {
      const node = createRoundedGlassCursorNode(p.account_id);
      layer.appendChild(node);
      const startOffPage = !isPeerOnMyView(peerTab);
      tr = {
        queue: [],
        lastPathSeq: 0,
        prevPt: null,
        x: p.mx || 0.5,
        y: p.my || 0.5,
        vx: 0,
        vy: 0,
        tx: p.mx || 0.5,
        ty: p.my || 0.5,
        sink: 0.75,
        tilt: 0,
        lastMoveAt: now,
        lastRaf: now,
        lastWakeAt: 0,
        lastWakeX: null,
        lastWakeY: null,
        activeTab: peerTab,
        portalState: startOffPage ? 'docked' : 'free',
        portalTab: startOffPage ? peerTab : '',
        portalStartAt: now,
        portalFromX: p.mx || 0.5,
        portalFromY: p.my || 0.5,
        portalOrbNode: null,
        lastLookupKey: '',
        lastPaused: false,
        latestMx: Number(p.mx ?? 0.5),
        latestMy: Number(p.my ?? 0.5),
        node,
        whisperNode: null,
        whisperAnchorTok: null,
      };
      watchParty.tracks.set(p.account_id, tr);
    } else {
      if (!tr.node || !tr.node.isConnected) {
        tr.node = createRoundedGlassCursorNode(p.account_id);
        layer.appendChild(tr.node);
      }
      tr.activeTab = peerTab;
      if (Number.isFinite(Number(p.mx))) tr.latestMx = Number(p.mx);
      if (Number.isFinite(Number(p.my))) tr.latestMy = Number(p.my);
    }

    // Enqueue fresh micro-batched path points (strictly deduplicated by path_seq!)
    if (p.path_seq && p.path_seq !== tr.lastPathSeq && Array.isArray(p.path) && p.path.length) {
      tr.lastPathSeq = p.path_seq;
      const firstPt = p.path[0];
      const jumpDist = Math.hypot(Number(firstPt[0]) - tr.x, Number(firstPt[1]) - tr.y);
      if (tr.portalState === 'free' && ((tr.sink || 0) >= 0.84 || (jumpDist > 0.28 && p.path.length <= 2))) {
        tr.queue = [];
        tr.prevPt = null;
        tr.x = tr.tx = Number(firstPt[0]);
        tr.y = tr.ty = Number(firstPt[1]);
        tr.vx = 0;
        tr.vy = 0;
        tr.sink = Math.max(tr.sink || 0, 0.88);
      }
      const totalDt = p.path.reduce((s, pt) => s + Math.max(12, Math.min(220, Number(pt[2]) || 25)), 0);
      let tCursor = Math.max(now - totalDt, tr.queue.length ? tr.queue[tr.queue.length - 1].t : now - totalDt);
      for (const pt of p.path) {
        tCursor += Math.max(12, Math.min(220, Number(pt[2]) || 25));
        tr.queue.push({ x: Number(pt[0]), y: Number(pt[1]), t: tCursor });
      }
      if (tr.queue.length > 48) tr.queue.splice(0, tr.queue.length - 48);
      tr.lastMoveAt = now;
    }

    if (p.paused && !tr.lastPaused) {
      triggerPhantomRipple(tr);
    }
    tr.lastPaused = !!p.paused;
  }

  syncPeerSubtitleActivity(peers, false);
  renderNavPartyNode();
  if (watchParty.active && !watchParty.raf) {
    watchParty.raf = requestAnimationFrame(stepPhantomCursorRaf);
  }
}

async function pulseWatchParty() {
  if (!watchParty.active || watchParty.busy) return;
  watchParty.busy = true;
  const batch = watchParty.outPath.length ? watchParty.outPath.splice(0, watchParty.outPath.length) : [];
  if (batch.length) watchParty.pathSeq++;

  const snap = getMyPartyPlaybackSnapshot();
  const now = performance.now();

  // Detect YouTube play/pause/seek changes locally
  if (snap.source_kind === 'youtube' && now >= watchParty.applyingSyncUntil) {
    const isPlaying = !snap.paused;
    if (watchParty.isHost) {
      if (!watchParty.pendingSyncCmd && watchParty.lastYtPlaying !== null && watchParty.lastYtPlaying !== isPlaying) {
        watchParty.pendingSyncCmd = { kind: isPlaying ? 'play' : 'pause', ...snap };
      } else if (!watchParty.pendingSyncCmd && watchParty.lastYtPlaying !== null && Math.abs(snap.time_secs - watchParty.lastYtTime) > 2.8) {
        watchParty.pendingSyncCmd = { kind: 'seek', ...snap };
      }
    } else if (watchParty.lastYtPlaying !== null && watchParty.lastYtPlaying !== isPlaying) {
      // Passive YouTube guest paused or resumed locally!
      if (!isPlaying && !(watchParty.lastSync && watchParty.lastSync.paused)) {
        watchParty.localPaused = true;
        watchParty.syncLocked = false;
      } else if (isPlaying && watchParty.localPaused) {
        syncGuestToHostNow(true);
      }
    }
    watchParty.lastYtPlaying = isPlaying;
    watchParty.lastYtTime = snap.time_secs;
  }

  // Passively read exact lookup + hover token & cue index (zero extra requests, zero playback disruption!)
  const inSubPlayer = isPartyPlayerTab(curTab);
  const lkTok = (inSubPlayer && popOpen && popWord && popAnchorEl && popAnchorEl.isConnected) ? popAnchorEl : null;
  const lkRow = lkTok ? lkTok.closest('.sub-row[data-sub-idx]') : null;
  const lookupWord = (inSubPlayer && popOpen && popWord) ? popWord : '';
  const lookupCue = lkRow ? Number(lkRow.dataset.subIdx) : -1;

  const hvTok = (inSubPlayer && hoveredTokEl && hoveredTokEl.isConnected) ? hoveredTokEl : null;
  const hvRow = hvTok ? hvTok.closest('.sub-row[data-sub-idx]') : null;
  const hoverWord = (hvTok && hvRow) ? (hvTok.dataset.word || '') : '';
  const hoverCue = hvRow ? Number(hvRow.dataset.subIdx) : -1;

  const syncCmd = watchParty.pendingSyncCmd;
  watchParty.pendingSyncCmd = null;
  const t0 = performance.now();
  try {
    const targetHost = watchParty.hostId || watchParty.partnerId;
    const res = await api('/api/party/pulse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host_id: targetHost,
        partner_id: targetHost,
        ...snap,
        active_tab: curTab || 'subs',
        mx: watchParty.mx,
        my: watchParty.my,
        path: batch,
        path_seq: watchParty.pathSeq,
        lookup_word: lookupWord,
        lookup_cue: Number.isFinite(lookupCue) ? lookupCue : -1,
        hover_word: hoverWord,
        hover_cue: Number.isFinite(hoverCue) ? hoverCue : -1,
        action_text: watchParty.actionText,
        action_seq: watchParty.actionSeq,
        ...(syncCmd ? { sync_cmd: syncCmd } : {}),
      }),
    });
    const rttMs = Math.max(0, performance.now() - t0);

    // ONLY terminate Watch Party on explicit server leave signal (NEVER drop on transient empty poll or tab switch!)
    if (res.party_ended === true) {
      await leaveWatchParty(true);
      toast(res.ended_by ? `${res.ended_by} left the Watch Party` : 'Watch Party ended');
      return;
    }

    const meId = state.active_account?.id || activeClientAccountId;
    if (res.room_host_id) {
      watchParty.hostId = res.room_host_id;
      watchParty.partnerId = res.room_host_id;
      // Seamless host migration: if former host left a 3+ person room and server promoted us!
      if (!watchParty.isHost && res.room_host_id === meId) {
        watchParty.isHost = true;
        watchParty.localPaused = false;
        watchParty.syncLocked = true;
        toast('You are now hosting the Watch Party');
        if (snap.source_id) watchParty.pendingSyncCmd = { kind: 'seed', ...snap };
      }
    }

    const peers = Array.isArray(res.peers) ? res.peers : [];
    const activeIds = new Set(peers.map(p => p.account_id));
    if (peers.length > 0) watchParty.hadPeers = true;

    // Announce individual guest departures cleanly in 3+ person rooms!
    if (watchParty.hadPeers) {
      for (const oldId of [...watchParty.knownPeers]) {
        if (!activeIds.has(oldId)) {
          watchParty.knownPeers.delete(oldId);
          const oldName = watchParty.peerNames.get(oldId);
          watchParty.peerNames.delete(oldId);
          if (oldName) toast(`${oldName} left the Watch Party`);
        }
      }
    }

    watchParty.peers = peers;
    syncPhantomPeersState(peers);

    for (const p of peers) {
      if (p.display_name) watchParty.peerNames.set(p.account_id, p.display_name);
      if (!watchParty.knownPeers.has(p.account_id)) {
        watchParty.knownPeers.add(p.account_id);
        toast(`${p.display_name} joined the Watch Party!`);
      }
      if (p.action_seq && p.action_text && watchParty.seenSeq.get(p.account_id) !== p.action_seq) {
        watchParty.seenSeq.set(p.account_id, p.action_seq);
        if (!watchParty.hideActivity) {
          const minedMatch = p.action_text.match(/^Mined\s*「([^」]+)」/);
          if (minedMatch) {
            spawnPhantomCardBloom(watchParty.tracks.get(p.account_id), minedMatch[1], p.display_name || '');
          } else if (!p.action_text.includes('joined your watch party') && p.action_text !== 'Paused' && p.action_text !== 'Playing') {
            toast(`${p.display_name}: ${p.action_text}`);
          }
        }
      }
    }

    if (res.sync) {
      applyPartySyncClock(res.sync, rttMs);
    } else if (watchParty.isHost && snap.source_id) {
      watchParty.pendingSyncCmd = { kind: 'seed', ...snap };
    }
    renderNavPartyNode();
    const partyPop = $('#party-pop');
    if (partyPop && !partyPop.hidden && $('#nav-party-pill')) {
      renderPartyPopInner(partyPop, $('#nav-party-pill'));
    }
  } catch {} finally {
    watchParty.busy = false;
  }
}

function startWatchPartyLoop() {
  clearInterval(watchParty.timer);
  watchParty.lastBgPulseMs = 0;
  watchParty.timer = setInterval(() => {
    if (!watchParty.active) return;
    if (document.visibilityState === 'visible') {
      pulseWatchParty();
    } else {
      // Keep calm background heartbeat every ~1.8s when tab is hidden so checking another tab NEVER drops the party!
      const now = Date.now();
      if (now - watchParty.lastBgPulseMs >= 1800) {
        watchParty.lastBgPulseMs = now;
        pulseWatchParty();
      }
    }
  }, 220);
  if (!watchParty.raf) watchParty.raf = requestAnimationFrame(stepPhantomCursorRaf);
}

async function joinWatchParty(hostId, info = {}) {
  watchParty.active = true;
  watchParty.isHost = false;
  watchParty.localPaused = false;
  watchParty.hadPeers = false;
  watchParty.hostId = hostId || '';
  watchParty.partnerId = hostId || '';
  watchParty.lastSync = null;
  watchParty.lastAppliedRev = 0;
  watchParty.syncLocked = false;
  watchParty.lastAutoSwitchKey = '';
  watchParty.lastSubActivityKey = '';
  watchParty.applyingSyncUntil = performance.now() + 2600;
  watchParty.knownPeers.clear();
  watchParty.peerNames.clear();
  if (hostId) watchParty.knownPeers.add(hostId);
  if (info.source_kind === 'anime' && info.source_id) {
    playAnime(info.source_id, info.episode_id || null);
    setTab('subs');
  } else if (info.source_kind === 'youtube' && info.source_id) {
    openYtVideo({ id: info.source_id, title: info.title || 'ImmersionTube', has_subs: false });
  }
  try {
    const t0 = performance.now();
    const res = await api('/api/party/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host_id: hostId, active_tab: curTab || 'subs', ...info }),
    });
    const rttMs = Math.max(0, performance.now() - t0);
    if (res.room_host_id) {
      watchParty.hostId = res.room_host_id;
      watchParty.partnerId = res.room_host_id;
    }
    if (Array.isArray(res.peers)) {
      watchParty.peers = res.peers;
      if (res.peers.length > 0) watchParty.hadPeers = true;
      for (const p of res.peers) {
        watchParty.knownPeers.add(p.account_id);
        if (p.display_name) watchParty.peerNames.set(p.account_id, p.display_name);
      }
    }
    if (res.sync) applyPartySyncClock(res.sync, rttMs);
  } catch {}
  syncPhantomPeersState(watchParty.peers);
  startWatchPartyLoop();
  const cnt = watchParty.peers.length + 1;
  toast(cnt >= 3 ? `Joined Watch Party (${cnt} watching) · Syncing…` : 'Joined Watch Party · Syncing…');
}

function handleIncomingWatchParty(incoming) {
  if (!incoming || !incoming.length) return;
  if (watchParty.active) return; // Active rooms automatically pick up additional guests on next 220ms pulse!
  const fresh = incoming.filter(j => {
    const jms = Number(j.joined_ms || 0);
    return jms > 0 && (watchParty.dismissedJoinMs.get(j.account_id) || 0) < jms;
  });
  if (!fresh.length) return;
  // Only accept an incoming party join when you are actively in a player (Anime or ImmersionTube)!
  if (!isPartyPlayerTab(curTab)) return;
  const meId = state.active_account?.id || activeClientAccountId;
  watchParty.active = true;
  watchParty.isHost = true;
  watchParty.localPaused = false;
  watchParty.hadPeers = true;
  watchParty.hostId = meId;
  watchParty.partnerId = meId;
  watchParty.lastSync = null;
  watchParty.lastAppliedRev = 0;
  watchParty.syncLocked = true;
  watchParty.lastSubActivityKey = '';
  watchParty.knownPeers.clear();
  watchParty.peerNames.clear();
  for (const j of fresh) {
    watchParty.knownPeers.add(j.account_id);
    if (j.display_name) watchParty.peerNames.set(j.account_id, j.display_name);
  }
  watchParty.peers = fresh;
  const names = fresh.map(j => j.display_name || 'Friend').join(', ');
  toast(`${names} joined your immersion!`);
  syncPhantomPeersState(fresh);
  startWatchPartyLoop();
  pushPartySyncCmd('seed');
}

async function leaveWatchParty(silent = false) {
  for (const p of watchParty.peers) {
    if (p.account_id) watchParty.dismissedJoinMs.set(p.account_id, Math.max(Number(p.joined_ms || 0), Date.now()));
  }
  if (watchParty.partnerId) {
    watchParty.dismissedJoinMs.set(watchParty.partnerId, Date.now());
  }
  watchParty.active = false;
  watchParty.isHost = false;
  watchParty.localPaused = false;
  watchParty.hadPeers = false;
  watchParty.hostId = '';
  watchParty.partnerId = '';
  watchParty.peers = [];
  watchParty.outPath = [];
  watchParty.lastSync = null;
  watchParty.lastAppliedRev = 0;
  watchParty.pendingSyncCmd = null;
  watchParty.syncLocked = false;
  watchParty.knownPeers.clear();
  watchParty.peerNames.clear();
  if (audio && audio.playbackRate !== 1.0) audio.playbackRate = 1.0;
  clearInterval(watchParty.timer);
  if (watchParty.raf) { cancelAnimationFrame(watchParty.raf); watchParty.raf = 0; }
  for (const [, tr] of watchParty.tracks.entries()) {
    if (tr.node) tr.node.remove();
    if (tr.portalOrbNode) tr.portalOrbNode.remove();
    if (tr.whisperNode) tr.whisperNode.remove();
  }
  watchParty.tracks.clear();
  clearAllPeerSubtitleHighlights();
  renderNavPartyNode();
  try { await api('/api/party/leave', { method: 'POST' }); } catch {}
  if (!silent) toast('Left Watch Party');
}

audio.addEventListener('pause', () => {
  if (!watchParty.active) return;
  if (performance.now() < watchParty.applyingSyncUntil || audio.ended || !currentTrack) return;
  if (watchParty.isHost) {
    partyNotifyAction('Paused');
    pushPartySyncCmd('pause');
  } else {
    // Passive peer can pause freely at any time without fighting host sync!
    watchParty.localPaused = true;
    watchParty.syncLocked = false;
    renderNavPartyNode();
  }
});
audio.addEventListener('play', () => {
  if (!watchParty.active) return;
  if (performance.now() < watchParty.applyingSyncUntil) return;
  if (watchParty.isHost) {
    partyNotifyAction('Playing');
    pushPartySyncCmd('play');
  } else if (watchParty.localPaused) {
    // Passive peer hit Play -> clear local pause & smoothly catch back up to host!
    syncGuestToHostNow(false);
  }
});
audio.addEventListener('seeked', () => {
  if (!watchParty.active || !watchParty.isHost) return;
  if (performance.now() < watchParty.applyingSyncUntil) return;
  pushPartySyncCmd('seek');
});
// Re-apply authoritative party clock as soon as newly loaded episode metadata is ready!
audio.addEventListener('loadedmetadata', () => {
  if (watchParty.active && !watchParty.isHost && !watchParty.localPaused && watchParty.lastSync) {
    setTimeout(() => {
      if (watchParty.active && !watchParty.isHost && !watchParty.localPaused && watchParty.lastSync) {
        const elapsed = performance.now() - watchParty.lastSync.receivedAt;
        applyPartySyncClock({
          ...watchParty.lastSync,
          expected_time: watchParty.lastSync.expected_time + (watchParty.lastSync.paused ? 0 : elapsed / 1000),
        }, 0);
      }
    }, 120);
  }
});

if ($('#dm-msgs')) {
  $('#dm-msgs').addEventListener('click', async e => {
    const delBtn = e.target.closest('[data-dm-del]');
    if (delBtn) {
      e.stopPropagation();
      const msgId = delBtn.dataset.dmDel;
      if (!msgId) return;
      if (!delBtn.classList.contains('armed')) {
        $$('#dm-msgs .dm-del-btn.armed').forEach(b => {
          b.classList.remove('armed');
          if (b._origHtml) b.innerHTML = b._origHtml;
          clearTimeout(b._armTimer);
        });
        delBtn._origHtml = delBtn.innerHTML;
        delBtn.classList.add('armed');
        delBtn.textContent = 'Delete?';
        delBtn._armTimer = setTimeout(() => {
          delBtn.classList.remove('armed');
          if (delBtn._origHtml) delBtn.innerHTML = delBtn._origHtml;
        }, 3500);
        return;
      }
      clearTimeout(delBtn._armTimer);
      delBtn.disabled = true;
      delBtn.textContent = '…';
      try {
        await api('/api/dms/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message_id: msgId }),
        });
        if (dmState && Array.isArray(dmState.messages)) {
          dmState.messages = dmState.messages.filter(m => m.id !== msgId);
        }
        renderDmsView(true);
        if (curTab === 'compare') renderFriendsRoster();
        toast('Message deleted');
      } catch (err) {
        toast(err.message || 'Could not delete message', true);
        delBtn.disabled = false;
        delBtn.classList.remove('armed');
        if (delBtn._origHtml) delBtn.innerHTML = delBtn._origHtml;
      }
      return;
    }
    const openDict = e.target.closest('[data-dm-open-dict]');
    if (openDict) {
      e.stopPropagation();
      const w = openDict.dataset.dmOpenDict;
      const rd = openDict.dataset.dmOpenRead || '';
      if (w) {
        setTab('books');
        if (typeof setDictStudioMode === 'function') setDictStudioMode('words');
        if (typeof selectDictStudioWord === 'function') selectDictStudioWord(w, rd, true);
      }
      return;
    }
    const openGrammar = e.target.closest('[data-dm-open-grammar]');
    if (openGrammar) {
      e.stopPropagation();
      const gid = openGrammar.dataset.dmOpenGrammar || '';
      if (gid) {
        setTab('books');
        if (typeof setDictStudioMode === 'function') setDictStudioMode('grammar');
        setTimeout(() => {
          if (typeof dgJumpToGrammarPoint === 'function') dgJumpToGrammarPoint(gid);
        }, 120);
      }
      return;
    }
    const watch = e.target.closest('[data-dm-watch-id]');
    if (watch) {
      const k = watch.dataset.dmWatchKind, id = watch.dataset.dmWatchId, ep = watch.dataset.dmWatchEp, title = watch.dataset.dmWatchTitle;
      if (k === 'anime' && id) { playAnime(id, ep || null); setTab('subs'); }
      else if (k === 'youtube' && id) { openYtVideo({ id, title: title || 'YouTube', has_subs: false }); }
      return;
    }
    const caJump = e.target.closest('[data-ca-jump]');
    if (caJump) { e.stopPropagation(); jumpFromCardArtifact(caJump); return; }
    const play = e.target.closest('[data-dm-play]');
    if (play) { e.stopPropagation(); toggleCardArtifactPlay(play); return; }
    const clone = e.target.closest('[data-dm-clone]');
    if (clone) {
      const plusSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
      const checkSvg = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
      clone.disabled = true;
      clone.style.opacity = '.6';
      try {
        const res = await api('/api/cards/clone', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from_account: clone.dataset.dmFrom, card_id: clone.dataset.dmClone }),
        });
        if (res.card) {
          if (res.anki_card_counts) state.anki_card_counts = res.anki_card_counts;
          mingoCards = [res.card, ...mingoCards];
          mingoCardsLoaded = true;
          selectedCardId = res.card.id;
          if (getAnkiConfig().auto_send !== false) await pushCardToAnki(res.card, true);
          clone.style.opacity = '';
          clone.classList.add('saved');
          clone.innerHTML = checkSvg;
          clone.title = 'Saved to your deck';
          toast(`Saved 「${res.card.target_word || 'card'}」 to your deck!`);
        }
      } catch (err) { toast(err.message || 'Could not save card', true); clone.disabled = false; clone.style.opacity = ''; clone.innerHTML = plusSvg; }
    }
  });
}

/* ============================================================================
 * COUCH PARTY (LOCAL CO-IMMERSION) — One screen, multi-account credit!
 * Toggle friends who are sitting with you watching anime or ImmersionTube so
 * every account gets watch-time history, episode completions, and passive
 * subtitle exposures (without leaking personal word lookups/marks).
 * ============================================================================ */
const COUCH_PARTY_STORAGE_PREFIX = 'sango_couch_party_v1:';
const COUCH_PARTY_IDLE_MS = 3 * 60 * 60 * 1000; // 3 hours idle auto-clear
const COUCH_PARTY_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="3.5"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a3.5 3.5 0 0 1 0 6.74"/></svg>`;

let couchPartyAnchorEl = null;
let couchPartyLastTouchMs = 0;

function couchPartyCurrentAcctId() {
  if (typeof SangoAcct !== 'undefined' && typeof SangoAcct.id === 'function') {
    const id = SangoAcct.id();
    if (id) return String(id);
  }
  if (typeof activeClientAccountId !== 'undefined' && activeClientAccountId) {
    return String(activeClientAccountId);
  }
  return String(state?.active_account?.id || 'default');
}

function couchPartyStorageKey(acctId) {
  return COUCH_PARTY_STORAGE_PREFIX + String(acctId || couchPartyCurrentAcctId());
}

function readCouchPartyRaw(acctId) {
  try {
    const raw = localStorage.getItem(couchPartyStorageKey(acctId));
    if (!raw) return { members: [], lastActiveMs: 0 };
    const parsed = JSON.parse(raw);
    const members = Array.isArray(parsed?.members)
      ? parsed.members.map(x => String(x || '').trim()).filter(Boolean)
      : [];
    const lastActiveMs = Number(parsed?.lastActiveMs) || 0;
    return { members, lastActiveMs };
  } catch {
    return { members: [], lastActiveMs: 0 };
  }
}

function writeCouchPartyRaw(acctId, members, lastActiveMs = Date.now()) {
  try {
    const key = couchPartyStorageKey(acctId);
    if (!members || !members.length) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify({ members, lastActiveMs }));
    }
  } catch {}
}

function couchPartyAvailablePeers(myId) {
  const me = String(myId || couchPartyCurrentAcctId());
  const list = Array.isArray(state?.accounts) ? state.accounts : [];
  return list.filter(a => a && a.id && String(a.id) !== me);
}

function getCouchPartyMembers(opts = {}) {
  const myId = couchPartyCurrentAcctId();
  const data = readCouchPartyRaw(myId);
  if (!data.members.length) return [];

  // Auto-clear safeguard after 3 hours of idle/no playback so solo watching tomorrow never miscredits friends!
  const now = Date.now();
  if (data.lastActiveMs > 0 && (now - data.lastActiveMs) > COUCH_PARTY_IDLE_MS) {
    writeCouchPartyRaw(myId, [], 0);
    if (!opts.silent && typeof toast === 'function') {
      toast('Couch Party cleared after 3h idle');
    }
    setTimeout(() => syncCouchPartyUI(), 0);
    return [];
  }

  const allAccts = Array.isArray(state?.accounts) ? state.accounts : [];
  const hasCatalog = allAccts.length > 0;
  const validSet = hasCatalog ? new Set(allAccts.map(a => String(a.id))) : null;
  const clean = [];
  for (const id of data.members) {
    if (!id || id === myId || clean.includes(id)) continue;
    if (validSet && !validSet.has(id)) continue;
    clean.push(id);
    if (clean.length >= 12) break;
  }
  if (clean.length !== data.members.length) {
    writeCouchPartyRaw(myId, clean, data.lastActiveMs || now);
  }
  return clean;
}

function getCouchPartyMemberRecords() {
  const ids = getCouchPartyMembers({ silent: true });
  if (!ids.length) return [];
  const accts = Array.isArray(state?.accounts) ? state.accounts : [];
  return ids.map(id => accts.find(a => String(a.id) === id)).filter(Boolean);
}

function touchCouchPartyActivity(force = false) {
  const now = Date.now();
  if (!force && (now - couchPartyLastTouchMs) < 30000) return;
  const myId = couchPartyCurrentAcctId();
  const data = readCouchPartyRaw(myId);
  if (!data.members.length) return;
  couchPartyLastTouchMs = now;
  writeCouchPartyRaw(myId, data.members, now);
}

async function flushSessionBeforeCouchPartyChange() {
  try {
    if (typeof sessionActive !== 'undefined' && sessionActive
      && typeof sessionAccruedSecs !== 'undefined' && sessionAccruedSecs >= 3
      && typeof stopBackendSession === 'function') {
      await stopBackendSession(true, true);
    }
  } catch {}
}

async function toggleCouchPartyMember(targetAcctId) {
  const tid = String(targetAcctId || '').trim();
  const myId = couchPartyCurrentAcctId();
  if (!tid || tid === myId) return;

  // Flush currently accrued seconds under the PREVIOUS party roster so every minute credits the exact people in the room!
  await flushSessionBeforeCouchPartyChange();

  const cur = getCouchPartyMembers({ silent: true });
  const idx = cur.indexOf(tid);
  if (idx >= 0) cur.splice(idx, 1);
  else if (cur.length < 12) cur.push(tid);

  couchPartyLastTouchMs = Date.now();
  writeCouchPartyRaw(myId, cur, couchPartyLastTouchMs);
  syncCouchPartyUI();

  const pop = document.getElementById('couch-party-pop');
  if (pop && !pop.hidden) {
    renderCouchPartyPopInner(pop);
    requestAnimationFrame(() => positionCouchPartyPop(pop, couchPartyAnchorEl));
  }
}

async function clearCouchParty(silent = false) {
  const myId = couchPartyCurrentAcctId();
  const prev = getCouchPartyMembers({ silent: true });
  if (!prev.length) {
    closeCouchPartyPop();
    return;
  }
  await flushSessionBeforeCouchPartyChange();
  writeCouchPartyRaw(myId, [], 0);
  syncCouchPartyUI();
  const pop = document.getElementById('couch-party-pop');
  if (pop && !pop.hidden) {
    renderCouchPartyPopInner(pop);
    requestAnimationFrame(() => positionCouchPartyPop(pop, couchPartyAnchorEl));
  }
  if (!silent && typeof toast === 'function') toast('Couch Party cleared');
}

function buildCouchPartyAvatarHtml(acct, sizeCls = '') {
  const col = acct?.avatar_color || '#6366F1';
  const init = ((acct?.display_name || acct?.username || '?').trim()[0] || '?').toUpperCase();
  const face = acct?.avatar_url
    ? `<img src="${esc(acct.avatar_url)}" alt="" onerror="this.remove();this.parentNode.textContent='${esc(init)}'">`
    : esc(init);
  return `<span class="cp-av${sizeCls ? ' ' + sizeCls : ''}" style="--cp-col:${esc(col)}">${face}</span>`;
}

function syncCouchPartyUI() {
  const recs = getCouchPartyMemberRecords();
  const myAcct = state?.active_account || null;
  const active = recs.length > 0;
  const namesList = [
    myAcct?.display_name || myAcct?.username || 'You',
    ...recs.map(r => r.display_name || r.username || r.id),
  ];
  const tipText = active
    ? `Couch Party (${namesList.join(', ')}) · Click to edit`
    : 'Couch Party · Immerse together on one screen';

  const stackHtml = active
    ? `<span class="cp-av-stack">${recs.slice(0, 3).map(r => buildCouchPartyAvatarHtml(r, 'is-mini')).join('')}${recs.length > 3 ? `<span class="cp-av-more">+${recs.length - 3}</span>` : ''}</span><span class="cp-live-dot" aria-hidden="true"></span>`
    : COUCH_PARTY_ICON_SVG;

  document.querySelectorAll('[data-couch-party-btn]').forEach(btn => {
    btn.classList.toggle('has-party', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.title = tipText;
    btn.innerHTML = stackHtml;
  });

  // Zero dock bloat: reflect active Couch Party subtly on the existing Profile PFP button (right-click -> Couch Party)
  const pfpBtn = document.getElementById('sangos-dock-pfp');
  if (pfpBtn) {
    pfpBtn.classList.toggle('has-couch-party', active);
    const tipEl = pfpBtn.querySelector('.sangos-dock-tip');
    if (tipEl) {
      tipEl.textContent = active
        ? `Profile · Party (${recs.map(r => r.display_name || r.username).join(', ')})`
        : 'Profile · Right-click for Party';
    }
  }
}

function syncCouchPartyMount() {
  const pop = document.getElementById('couch-party-pop');
  if (!pop) return;
  const fsEl = (typeof getActiveFsEl === 'function') ? getActiveFsEl() : document.fullscreenElement;
  const targetParent = fsEl || document.body;
  if (pop.parentElement !== targetParent) targetParent.appendChild(pop);
}

function positionCouchPartyPop(pop, anchorEl) {
  if (!pop) return;
  const rect = anchorEl?.getBoundingClientRect?.();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const popW = Math.min(284, vw - 24);
  pop.style.width = `${popW}px`;
  const popH = Math.min(pop.offsetHeight || 260, vh - 32);

  if (!rect || (rect.width === 0 && rect.height === 0)) {
    pop.style.left = `${Math.max(12, Math.round((vw - popW) / 2))}px`;
    pop.style.top = `${Math.max(12, Math.round(vh - popH - 86))}px`;
    return;
  }

  let left = rect.left + rect.width / 2 - popW / 2;
  let top = rect.top - popH - 12;

  // If anchored near the left vertical dock, pop out smoothly to the right of the dock!
  if ((anchorEl.id === 'sangos-dock-pfp' || anchorEl.id === 'sangos-dock-party') && rect.left < 96 && rect.top > 80 && rect.bottom < vh - 80) {
    left = rect.right + 14;
    top = rect.top + rect.height / 2 - popH / 2;
  } else if (top < 14) {
    top = rect.bottom + 12;
  }

  left = Math.max(12, Math.min(vw - popW - 12, left));
  top = Math.max(12, Math.min(vh - popH - 12, top));
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

function renderCouchPartyPopInner(pop) {
  const myId = couchPartyCurrentAcctId();
  const activeIds = new Set(getCouchPartyMembers({ silent: true }));
  const peers = couchPartyAvailablePeers(myId).slice().sort((a, b) => {
    const aOn = activeIds.has(String(a.id)) ? 0 : 1;
    const bOn = activeIds.has(String(b.id)) ? 0 : 1;
    if (aOn !== bOn) return aOn - bOn;
    return String(a.display_name || a.username || '').localeCompare(String(b.display_name || b.username || ''));
  });
  const totalWatching = 1 + activeIds.size;

  const rowsHtml = peers.length
    ? peers.map(p => {
      const pid = String(p.id);
      const isOn = activeIds.has(pid);
      const name = p.display_name || p.username || pid;
      return `
        <button type="button" class="cp-row${isOn ? ' is-on' : ''}" data-cp-toggle="${esc(pid)}" aria-pressed="${isOn ? 'true' : 'false'}">
          ${buildCouchPartyAvatarHtml(p)}
          <span class="cp-row-meta">
            <span class="cp-row-name">${esc(name)}</span>
            ${p.username ? `<span class="cp-row-handle">@${esc(p.username)}</span>` : ''}
          </span>
          <span class="cp-check" aria-hidden="true">
            ${isOn ? `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>` : ''}
          </span>
        </button>`;
    }).join('')
    : `<div class="cp-empty">No other accounts yet.</div>`;

  pop.innerHTML = `
    <div class="cp-hd">
      <div class="cp-title">
        <span>Couch Party</span>
        <span class="cp-cnt${activeIds.size ? ' is-live' : ''}">${activeIds.size ? `${totalWatching} watching` : 'Solo'}</span>
      </div>
      ${activeIds.size ? `<button type="button" class="cp-clear-btn" data-cp-clear="1">Clear</button>` : ''}
    </div>
    <div class="cp-list">${rowsHtml}</div>
    ${activeIds.size ? `<div class="cp-foot">Shared: time, completions &amp; cues · 3h idle clear</div>` : ''}
  `;
}

function ensureCouchPartyPopEl() {
  let pop = document.getElementById('couch-party-pop');
  if (pop) return pop;
  pop = document.createElement('div');
  pop.id = 'couch-party-pop';
  pop.className = 'couch-party-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Couch Party');
  pop.addEventListener('pointerdown', e => e.stopPropagation());
  pop.addEventListener('click', e => {
    e.stopPropagation();
    const tog = e.target.closest('[data-cp-toggle]');
    if (tog) {
      toggleCouchPartyMember(tog.dataset.cpToggle);
      return;
    }
    if (e.target.closest('[data-cp-clear]')) {
      clearCouchParty(false);
    }
  });
  document.body.appendChild(pop);
  return pop;
}

function closeCouchPartyPop() {
  const pop = document.getElementById('couch-party-pop');
  if (pop) pop.hidden = true;
  couchPartyAnchorEl = null;
  document.getElementById('local-vid-wrap')?.classList.remove('party-open');
  document.getElementById('yt-stage-fs')?.classList.remove('party-open');
}

function openCouchPartyPop(anchorEl) {
  const pop = ensureCouchPartyPopEl();
  syncCouchPartyMount();
  couchPartyAnchorEl = anchorEl || null;
  renderCouchPartyPopInner(pop);
  pop.hidden = false;
  if (anchorEl?.closest?.('#local-vid-wrap')) document.getElementById('local-vid-wrap')?.classList.add('party-open');
  if (anchorEl?.closest?.('#yt-stage-fs')) document.getElementById('yt-stage-fs')?.classList.add('party-open');
  requestAnimationFrame(() => positionCouchPartyPop(pop, couchPartyAnchorEl));
}

function toggleCouchPartyPop(anchorEl) {
  const pop = document.getElementById('couch-party-pop');
  if (pop && !pop.hidden && (!anchorEl || couchPartyAnchorEl === anchorEl)) {
    closeCouchPartyPop();
    return;
  }
  openCouchPartyPop(anchorEl);
}

// Capture phase so player cinema bars (#local-cinema-bar, #yt-cinema-bar, .fs-hud)
// which call e.stopPropagation() can NEVER swallow clicks on the Party button!
document.addEventListener('click', e => {
  const pop = document.getElementById('couch-party-pop');
  if (pop && !pop.hidden && pop.contains(e.target)) return;
  const btn = e.target.closest?.('[data-couch-party-btn]');
  if (btn) {
    e.preventDefault();
    e.stopPropagation();
    toggleCouchPartyPop(btn);
    return;
  }
  if (pop && !pop.hidden) {
    closeCouchPartyPop();
  }
}, true);

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const pop = document.getElementById('couch-party-pop');
    if (pop && !pop.hidden) closeCouchPartyPop();
  }
});

window.addEventListener('resize', () => {
  const pop = document.getElementById('couch-party-pop');
  if (pop && !pop.hidden && couchPartyAnchorEl) positionCouchPartyPop(pop, couchPartyAnchorEl);
});

window.addEventListener('storage', e => {
  if (e.key && e.key.startsWith(COUCH_PARTY_STORAGE_PREFIX)) {
    syncCouchPartyUI();
    const pop = document.getElementById('couch-party-pop');
    if (pop && !pop.hidden) renderCouchPartyPopInner(pop);
  }
});

// Check 3h idle auto-clear once per minute
setInterval(() => {
  getCouchPartyMembers({ silent: false });
}, 60000);

window.getCouchPartyMembers = getCouchPartyMembers;
window.touchCouchPartyActivity = touchCouchPartyActivity;
window.toggleCouchPartyMember = toggleCouchPartyMember;
window.clearCouchParty = clearCouchParty;
window.syncCouchPartyUI = syncCouchPartyUI;
window.syncCouchPartyMount = syncCouchPartyMount;
window.openCouchPartyPop = openCouchPartyPop;
window.toggleCouchPartyPop = toggleCouchPartyPop;
window.closeCouchPartyPop = closeCouchPartyPop;

