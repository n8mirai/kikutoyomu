function fmtNotifAgo(unixSecs) {
  const ts = Number(unixSecs) || 0;
  if (!ts) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

async function loadNotifications(silent = true) {
  if (!state?.active_account?.id) return;
  try {
    const res = await api('/api/notifications');
    if (res && res.ok) {
      notifState = {
        notifications: Array.isArray(res.notifications) ? res.notifications : [],
        unread_count: Number(res.unread_count) || 0,
        loaded: true,
      };
      updateNotifBadges(notifState.unread_count);
      if (curTab === 'profile' && profFold === 'notifs') renderNotificationsPane();
    }
  } catch (e) {
    if (!silent) console.warn('[Sango] Notifications fetch failed', e);
  }
}

async function markNotificationRead(id = '', all = false) {
  try {
    const res = await api('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify(all ? { all: true } : { id }),
    });
    if (res && res.ok) {
      notifState.notifications = Array.isArray(res.notifications) ? res.notifications : notifState.notifications;
      notifState.unread_count = Number(res.unread_count) || 0;
      notifState.loaded = true;
      updateNotifBadges(notifState.unread_count);
      if (curTab === 'profile' && profFold === 'notifs') renderNotificationsPane();
    }
  } catch {}
}

function renderNotificationsPane() {
  const listEl = $('#prof-notifs-list');
  const subEl = $('#prof-notifs-sub');
  const markBtn = $('#prof-notifs-mark-all');
  if (!listEl) return;

  $$('#prof-notifs-filters [data-nf-filter]').forEach(b => {
    const on = b.dataset.nfFilter === notifFilter;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });

  const all = notifState.notifications || [];
  const unreadCnt = notifState.unread_count || 0;
  if (subEl) {
    subEl.textContent = unreadCnt > 0
      ? `${unreadCnt} unread notification${unreadCnt === 1 ? '' : 's'}`
      : (all.length ? `All caught up · ${all.length} recent` : 'All caught up');
  }
  if (markBtn) markBtn.hidden = unreadCnt <= 0;

  const shown = all.filter(it => {
    if (notifFilter === 'unread') return !it.read;
    if (notifFilter === 'social') return it.kind === 'dm' || it.kind === 'game';
    if (notifFilter === 'system') return it.kind === 'anki_patch' || it.kind === 'card_clone' || it.kind === 'system' || it.kind === 'rank';
    return true;
  });

  if (!shown.length) {
    listEl.innerHTML = `<div class="sub-empty-box" style="margin-top:8px">${notifFilter === 'unread' ? 'No unread notifications — you’re all caught up.' : 'No notifications yet.'}</div>`;
    return;
  }

  const kindMeta = k => {
    if (k === 'game') return { tag: 'Game', col: '#A78BFA', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="4"/><path d="M6 12h4M8 10v4"/><circle cx="15.5" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="18" cy="13" r="1" fill="currentColor" stroke="none"/></svg>' };
    if (k === 'anki_patch') return { tag: 'Audio Sync', col: '#34D399', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>' };
    if (k === 'card_clone') return { tag: 'Card', col: '#38BDF8', icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="14" height="14" rx="2.5"/><path d="M7 6V4.5A1.5 1.5 0 0 1 8.5 3H19.5A1.5 1.5 0 0 1 21 4.5V15.5A1.5 1.5 0 0 1 19.5 17H17"/></svg>' };
    return { tag: 'DM', col: '#F59E0B', icon: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>' };
  };

  listEl.innerHTML = shown.map(it => {
    const km = kindMeta(it.kind);
    const col = it.actor_color || km.col;
    const init = esc(((it.actor_name || 'S').trim()[0] || 'S').toUpperCase());
    const avHtml = it.actor_avatar
      ? `<div class="prof-nf-av" style="--nf-c:${esc(col)}"><img src="${esc(it.actor_avatar)}" alt="" onerror="this.remove()"></div>`
      : (it.actor_id
          ? `<div class="prof-nf-av is-init" style="--nf-c:${esc(col)}">${init}</div>`
          : `<div class="prof-nf-av is-ic" style="--nf-c:${esc(col)}">${km.icon}</div>`);
    return `<button type="button" class="prof-notif-card${it.read ? '' : ' is-unread'}" data-nf-id="${esc(it.id)}" data-nf-tab="${esc(it.action_tab || '')}" data-nf-peer="${esc(it.action_peer_id || '')}">
      ${avHtml}
      <div class="prof-nf-body">
        <div class="prof-nf-top">
          <span class="prof-nf-title">${esc(it.title || 'Notification')}</span>
          <span class="prof-nf-time">${esc(fmtNotifAgo(it.created_at))}</span>
        </div>
        ${it.body ? `<div class="prof-nf-msg jp">${esc(it.body)}</div>` : ''}
        <div class="prof-nf-meta">
          <span class="prof-nf-tag" style="--nf-c:${esc(km.col)}">${esc(km.tag)}</span>
          ${it.read ? '' : '<span class="prof-nf-new">New</span>'}
        </div>
      </div>
      ${it.read ? '' : '<span class="prof-nf-dot" aria-label="Unread"></span>'}
    </button>`;
  }).join('');

  listEl.querySelectorAll('.prof-notif-card').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.nfId || '';
      const tab = btn.dataset.nfTab || '';
      const peer = btn.dataset.nfPeer || '';
      if (id) markNotificationRead(id, false);
      if (tab === 'dms') {
        if (peer) { dmActivePeerId = peer; compareTargetId = peer; viewingProfileId = peer; markDmRead(peer); }
        profFold = 'dms';
        renderMyProfilePane();
      } else if (tab === 'profile' && peer) {
        viewingProfileId = peer;
        profFold = 'stats';
        renderMyProfilePane();
      } else if (tab === 'arena') {
        profFold = 'arena';
        renderMyProfilePane();
      } else if (tab === 'cards') {
        setTab('cards');
      }
    };
  });
}

function buildMyPresencePayload() {
  if (activeMediaSource === 'local' && currentTrack && !audio.paused) {
    const isAud = localAudioOnly || !isVideoFilename(currentTrack.ep?.filename);
    return {
      activity: isAud ? 'listening' : 'watching',
      title: `${currentTrack.anime.title} · EP ${pad(currentTrack.ep.number)}`,
      source_kind: 'anime',
      source_id: currentTrack.anime.id,
      episode_id: currentTrack.ep.id,
    };
  }
  if (activeMediaSource === 'yt' && ytCurrentVideo && ytAdapter.isPlaying()) {
    return {
      activity: ytAudioOnly ? 'listening' : 'watching',
      title: ytCurrentVideo.title || 'ImmersionTube',
      source_kind: 'youtube',
      source_id: ytCurrentVideo.id,
      episode_id: '',
    };
  }
  if (curTab === 'cards') return { activity: 'mining', title: 'Card Studio', source_kind: '', source_id: '', episode_id: '' };
  if (isVocabPlaygroundVisible()) return { activity: 'calibrating', title: 'Word Playground', source_kind: '', source_id: '', episode_id: '' };
  return { activity: 'online', title: 'Browsing Sango', source_kind: '', source_id: '', episode_id: '' };
}

async function pingMyPresence() {
  if (!state.active_account?.id) return;
  try {
    const res = await api('/api/presence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildMyPresencePayload()),
    });
    if (res.presences) presenceMap = res.presences;
    if (res.party_rooms) partyRoomsMap = res.party_rooms;
    if (res.now_unix) presenceNowUnix = res.now_unix;
    if (Array.isArray(res.party_incoming) && res.party_incoming.length && typeof handleIncomingWatchParty === 'function') {
      handleIncomingWatchParty(res.party_incoming);
    }
    renderFriendsRoster();
  } catch {}
}

let _lastNotifPollMs = 0;
async function refreshDmUnreadBadge(forceFull = false) {
  try {
    const qs = (!forceFull && dmLiveVer > 0 && dmState) ? `?if_ver=${encodeURIComponent(dmLiveVer)}` : '';
    const res = await api(`/api/dms${qs}`);
    if (res.presences) presenceMap = res.presences;
    if (res.party_rooms) partyRoomsMap = res.party_rooms;
    if (res.now_unix) presenceNowUnix = res.now_unix;
    if (res.unchanged) {
      const nowMs = Date.now();
      if (nowMs - _lastNotifPollMs > 30000) {
        _lastNotifPollMs = nowMs;
        loadNotifications(true);
      }
      return;
    }
    dmState = res;
    if (res.ver) dmLiveVer = res.ver;
    updateDmUnreadBadge(res.unread_total || 0);
    renderFriendsRoster();
    if (curTab === 'profile' && profFold === 'dms') renderDmsView(true);
    _lastNotifPollMs = Date.now();
    loadNotifications(true);
  } catch {}
}
setTimeout(() => { _lastNotifPollMs = Date.now(); loadNotifications(true); }, 1800);
setInterval(() => {
  if (document.visibilityState === 'visible') {
    pingMyPresence();
    refreshDmUnreadBadge(false);
  }
}, 10000);
audio.addEventListener('play', () => pingMyPresence());
audio.addEventListener('pause', () => pingMyPresence());

function formatPresenceStatus(acctId) {
  const p = presenceMap[acctId];
  const room = partyRoomsMap?.[acctId] && partyRoomsMap[acctId].count >= 2 ? partyRoomsMap[acctId] : null;
  if (room) {
    const joinObj = room.source_id
      ? { source_kind: room.source_kind, source_id: room.source_id, episode_id: room.episode_id || '', title: room.title || '' }
      : (p && p.source_id ? p : null);
    const titleStr = room.title || p?.title || 'Watch Party';
    return {
      cls: 'live',
      dot: 'live',
      text: `Party of ${room.count} · ${titleStr}`,
      joinable: joinObj,
      partyRoom: room,
    };
  }
  if (!p || !p.updated_unix) return { cls: '', dot: '', text: 'Offline', joinable: null, partyRoom: null };
  const age = Math.max(0, (presenceNowUnix || Math.floor(Date.now() / 1000)) - p.updated_unix);
  if (age > 75) {
    const mins = Math.max(1, Math.round(age / 60));
    const ago = mins < 60 ? `${mins}m ago` : `${Math.round(mins / 60)}h ago`;
    return { cls: '', dot: '', text: `Last seen ${ago}`, joinable: null, partyRoom: null };
  }
  if (p.activity === 'watching') {
    return { cls: 'live', dot: 'live', text: `Watching ${p.title || 'video'}`, joinable: p.source_id ? p : null, partyRoom: null };
  }
  if (p.activity === 'listening') {
    return { cls: 'live', dot: 'live', text: `Listening to ${p.title || 'audio'}`, joinable: p.source_id ? p : null, partyRoom: null };
  }
  if (p.activity === 'mining') return { cls: 'busy', dot: 'busy', text: 'Mining Anki Cards', joinable: null, partyRoom: null };
  if (p.activity === 'calibrating') return { cls: 'busy', dot: 'busy', text: 'Calibrating Vocab', joinable: null, partyRoom: null };
  return { cls: '', dot: 'online', text: 'Online', joinable: null, partyRoom: null };
}

function renderFriendsRoster() {
  if (typeof navDragActive !== 'undefined' && navDragActive) return;
  const nav = $('#main-nav');
  const peerTray = $('#nav-group-peers') || $('#nav-zone-top');
  if (!nav || !peerTray) return;
  const me = state.active_account;
  const acctById = Object.fromEntries((state.accounts || []).map(a => [a.id, a]));
  const peers = dmState?.peers || (state.accounts || []).filter(a => a.id !== me?.id);
  const peerIds = new Set(peers.map(p => p.id));

  // Remove stale friend buttons for deleted/switched accounts
  nav.querySelectorAll('[data-fr-peer]').forEach(btn => {
    if (!peerIds.has(btn.dataset.frPeer)) btn.remove();
  });

  const todayYmd = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  // Update or insert each friend PFP directly as a draggable [data-nav-id="friend:<id>"] nav item inside #nav-group-peers!
  peers.forEach(p => {
    const navId = `friend:${p.id}`;
    const st = formatPresenceStatus(p.id);
    const unread = dmState?.unread_by_peer?.[p.id] || 0;
    const isSel = curTab === 'profile' && (
      (profFold === 'stats' && viewingProfileId === p.id) ||
      (profFold === 'dms' && dmActivePeerId === p.id)
    );
    const acctRec = acctById[p.id];
    const kc = Number(acctRec?.known_count ?? p.known_count ?? 0);
    const rk = computeImmersionRank(kc);
    const pCol = p.avatar_color || '#6366F1';
    const fallbackTodaySecs = Math.round((Number(acctRec?.recent_daily_mins?.[todayYmd]) || 0) * 60);
    const todaySecs = typeof p.today_secs === 'number' ? p.today_secs : fallbackTodaySecs;
    const showDailyOv = todaySecs > 0 || st.dot === 'live';
    const dailyTxt = showDailyOv && typeof fmtCompactSession === 'function' ? fmtCompactSession(todaySecs) : '';
    const todayTip = todaySecs > 0 && typeof fmtHuman === 'function' ? ` · ${fmtHuman(todaySecs)} today` : '';
    const room = st.partyRoom;
    const partyWho = room && Array.isArray(room.member_names) ? ` (${room.member_names.join(', ')})` : '';
    const tip = `${p.display_name || p.username} (${rk.jp})${todayTip} · ${st.text}${partyWho} · Drag to rearrange`;
    let btn = nav.querySelector(`[data-nav-id="${CSS.escape(navId)}"]`);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.frPeer = p.id;
      btn.dataset.navId = navId;
      btn.dataset.navGroup = 'peer';
      peerTray.appendChild(btn);
    }
    btn.dataset.navGroup = 'peer';
    btn.className = `fr-card${isSel ? ' on' : ''}${st.dot === 'live' ? ' is-live' : ''}`;
    btn.style.setProperty('--f-col', pCol);
    btn.title = tip;
    btn.setAttribute('aria-label', tip);
    btn.innerHTML = `
      <div class="fr-av-wrap">
        ${renderCompareAvatarHtml(p, 'fr-av')}
        ${showDailyOv ? `<span class="acct-live-ov fr-live-ov${st.dot === 'live' ? ' is-live' : ''}">${esc(dailyTxt)}</span>` : ''}
        <span class="fr-dot ${st.dot}"></span>
        ${room && room.count >= 2 ? `<span class="fr-party-pip" title="Watch Party of ${room.count}">${room.count}</span>` : ''}
        ${unread > 0 ? `<span class="fr-card-badge">${unread > 99 ? '99+' : unread}</span>` : ''}
      </div>`;
  });

  if (typeof applyMingoBarOrder === 'function') applyMingoBarOrder();
}

async function loadFriendsHub() {
  pingMyPresence();
  try {
    dmState = await api('/api/dms');
    if (dmState.presences) presenceMap = dmState.presences;
    if (dmState.party_rooms) partyRoomsMap = dmState.party_rooms;
    if (dmState.now_unix) presenceNowUnix = dmState.now_unix;
    updateDmUnreadBadge(dmState.unread_total || 0);
    const peers = dmState.peers || [];
    if (!dmActivePeerId || !peers.some(p => p.id === dmActivePeerId)) {
      dmActivePeerId = compareTargetId && peers.some(p => p.id === compareTargetId) ? compareTargetId : (peers[0]?.id || '');
    }
    compareTargetId = dmActivePeerId;
  } catch {}
  renderFriendsHub();
  if (isFrChatVisible() && dmActivePeerId && (dmState?.unread_by_peer?.[dmActivePeerId] || 0) > 0) {
    markDmRead(dmActivePeerId);
  }
  if (isFrCmpVisible() && dmActivePeerId) {
    loadCompareView(dmActivePeerId, false);
  }
}

let profFold = 'stats';          // 'stats' | 'arena'
let profDeepTab = 'history';     // 'history' | 'cards' | 'words'
let profDeepQuery = '';
let viewingProfileId = '';       // '' = active logged-in user; else peer account id
let profPeerWordSubTab = 'known';
const profPublicCache = new Map(); // acctId -> { data, ts }
let profCardAudio = null;

function fmtHoursShort(s) {
  const m = Math.round((Number(s) || 0) / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

function fmtHour12(hr) {
  const h = ((Number(hr) || 0) % 24 + 24) % 24;
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
}

async function fetchPublicProfileData(acctId, force = false) {
  if (!acctId) return null;
  const cached = profPublicCache.get(acctId);
  if (!force && cached && (Date.now() - cached.ts) < 20000) return cached.data;
  try {
    const data = await api(`/api/profile/public?id=${encodeURIComponent(acctId)}`);
    if (data && data.ok) {
      profPublicCache.set(acctId, { data, ts: Date.now() });
      return data;
    }
  } catch {}
  return cached ? cached.data : null;
}

function renderProfileHeroContent(acc, rk, gradeObj, stats, knownN, learningN, cardsTotal) {
  const heroWrap = $('#prof-hero');
  const hero = $('#fr-prof-hero');
  const bgEl = $('#prof-hero-bg');
  const imgEl = $('#prof-hero-img');
  const pane = $('#home-profile-sec');
  if (!hero || !acc) return;
  const col = acc.avatar_color || '#F59E0B';
  if (pane) pane.style.setProperty('--me-col', col);
  if (heroWrap) heroWrap.style.setProperty('--me-col', col);

  if (imgEl && bgEl) {
    const bgUrl = acc.background_url
      ? acc.background_url
      : (typeof CR_DEFAULT_BG !== 'undefined' ? CR_DEFAULT_BG : '');
    if (bgUrl) {
      if (imgEl.dataset.bgUrl !== bgUrl) {
        imgEl.dataset.bgUrl = bgUrl;
        imgEl.hidden = false;
        imgEl.src = bgUrl;
        imgEl.alt = (acc.display_name || acc.username || 'Profile') + ' background';
        imgEl.onerror = () => { imgEl.hidden = true; };
      } else {
        imgEl.hidden = false;
      }
    } else {
      imgEl.dataset.bgUrl = '';
      imgEl.hidden = true;
    }
  }

  const rkJp = rk?.full_title || `${rk?.jp || ''}${rk?.sub ? ' ' + rk.sub : ''}`.trim();
  const isDan = /段|皆伝/.test(rkJp);
  const toNext = rk?.to_next || 0;
  const grBadgeHtml = gradeObj
    ? renderAuraGradePill(gradeObj.grade, gradeObj.score, gradeObj.color, `Weekly Immersion Score Grade (${gradeObj.score} pts · ${gradeObj.label || ''})`)
    : '';
  const isMeHero = !!(state.active_account && acc.id === state.active_account.id);
  const editOrbHtml = isMeHero
    ? `<button type="button" class="prof-hero-orb prof-hero-edit-orb" id="fr-prof-edit-btn" title="Edit Profile" aria-label="Edit Profile"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.95" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/></svg></button>`
    : '';
  hero.innerHTML = `
    <div class="prof-hero-id">
      ${renderCompareAvatarHtml(acc, 'prof-hero-av')}
      <div class="prof-hero-titles">
        <div class="prof-hero-name-row">
          <h1 class="hero-title-fb prof-hero-name">${esc(acc.display_name || acc.username)}</h1>
          <span class="rank-pill prof-hero-rank${isDan ? ' is-dan' : ''}" style="--rk-c:${esc(rk?.color || '#38BDF8')}">${esc(rkJp)}</span>
          ${grBadgeHtml}
        </div>
        <div class="prof-hero-sub">${knownN.toLocaleString()}語${toNext > 0 ? ` · あと${toNext.toLocaleString()}語` : ''}${rk?.subtitle ? ` · ${esc(rk.subtitle)}` : (rk?.desc ? ` · ${esc(rk.desc)}` : '')}</div>
        <div class="rank-bar-track prof-hero-bar"><div class="rank-bar-fill" style="width:${rk?.pct || 0}%;background:${esc(rk?.color || '#38BDF8')}"></div></div>
      </div>
      ${editOrbHtml}
    </div>
    <div class="home-prof-stats prof-hero-stats">
      <span class="home-stat-chip"><small>Total</small>${fmtHoursShort(stats?.total_secs || 0)}</span>
      <span class="home-stat-chip"><small>Today</small>${fmtHoursShort(stats?.today_secs || 0)}</span>
      <span class="home-stat-chip"><small>Streak</small>${Number(stats?.streak_days || 0)}d</span>
      <span class="home-stat-chip"><small>Known</small>${knownN.toLocaleString()}</span>
      <span class="home-stat-chip"><small>Learning</small>${learningN.toLocaleString()}</span>
      ${cardsTotal > 0 ? `<span class="home-stat-chip"><small>Cards</small>${cardsTotal.toLocaleString()}</span>` : ''}
    </div>`;
}

function renderAuraGradePill(grade, score, color, title = '', extraStyle = '') {
  const g = String(grade || 'C');
  const col = color || '#F59E0B';
  return `<span class="prof-grade-pill" data-grade="${esc(g)}" style="--gr-c:${esc(col)}${extraStyle ? ';' + extraStyle : ''}"${title ? ` title="${esc(title)}"` : ''}><span class="gr-glyph">${esc(g)}</span>${score != null ? `<small>${score}</small>` : ''}</span>`;
}

function renderProfileBento(pub) {
  const hmCard = $('#prof-bento-heatmap');
  const grCard = $('#prof-bento-grade');
  if (!hmCard || !grCard) return;
  if (!pub) {
    hmCard.innerHTML = `<div class="prof-bento-loading">Loading 90-day immersion heatmap…</div>`;
    grCard.innerHTML = `<div class="prof-bento-loading">Computing Weekly Immersion Score Grade…</div>`;
    return;
  }
  const st = pub.stats || {};
  const hm = pub.heatmap_90d || [];
  const active90 = hm.filter(d => d.secs >= 30).length;
  const animeS = Number(st.anime_secs || 0);
  const ytS = Number(st.yt_secs || 0);
  const totSrc = Math.max(1, animeS + ytS);
  const animePct = Math.round((animeS / totSrc) * 100);
  const ytPct = (animeS + ytS) > 0 ? (100 - animePct) : 0;

  hmCard.innerHTML = `
    <div class="prof-bento-hd">
      <span class="prof-bento-title">6-Month Immersion Heatmap</span>
      <span class="prof-bento-sub">${active90} active days · ${fmtHoursShort(st.week_secs || 0)} last 7d</span>
    </div>
    <div class="prof-hm-wrap">
      <div class="prof-hm-grid">
        ${hm.map(d => `<span class="prof-hm-cell lv-${d.level || 0}" title="${esc(d.date)} · ${d.secs ? fmtHoursShort(d.secs) : 'No immersion'}${d.sessions ? ` (${d.sessions} session${d.sessions === 1 ? '' : 's'})` : ''}"></span>`).join('')}
      </div>
      <div class="prof-hm-foot">
        <span>26 weeks ago → Today</span>
        <span class="prof-hm-legend">Less <i class="prof-hm-cell lv-0"></i><i class="prof-hm-cell lv-1"></i><i class="prof-hm-cell lv-2"></i><i class="prof-hm-cell lv-3"></i><i class="prof-hm-cell lv-4"></i> More</span>
      </div>
    </div>
    <div class="prof-split-box">
      <div class="prof-split-lbls">
        <span>Anime ${animePct}% (${fmtHoursShort(animeS)})</span>
        <span>ImmersionTube ${ytPct}% (${fmtHoursShort(ytS)})</span>
      </div>
      <div class="prof-split-track">
        <div class="prof-split-anime" style="width:${animePct}%"></div>
        <div class="prof-split-yt" style="width:${ytPct}%"></div>
      </div>
    </div>
    <div class="prof-mini-metrics">
      <span class="prof-mini-pill"><b>${Number(st.kanji_known || 0).toLocaleString()}</b>Kanji</span>
      <span class="prof-mini-pill"><b>${Number(st.session_count || 0).toLocaleString()}</b>Sessions</span>
      <span class="prof-mini-pill"><b>${fmtHoursShort(st.avg_session_secs || 0)}</b>Avg Session</span>
      <span class="prof-mini-pill"><b>${Number(st.episodes_completed || 0).toLocaleString()}</b>Eps Done</span>
      ${st.game_played > 0 ? `<span class="prof-mini-pill"><b>${st.game_wins}W/${st.game_played}</b>Word Games</span>` : ''}
    </div>`;

  const gr = pub.grade || { score: 0, grade: 'D', color: '#64748B', label: 'Idle', breakdown: {} };
  const bd = gr.breakdown || {};
  const pctBar = (v, max) => Math.min(100, Math.round(((Number(v) || 0) / Math.max(1, max)) * 100));
  const hrs = Array.isArray(pub.hour_buckets) && pub.hour_buckets.length === 24 ? pub.hour_buckets : new Array(24).fill(0);
  const maxHr = Math.max(1, ...hrs);
  const peakHr = Number(st.peak_hour ?? 20);

  grCard.innerHTML = `
    <div class="prof-bento-hd">
      <span class="prof-bento-title">Weekly Immersion Score Grade</span>
      <span class="prof-bento-sub" style="color:${esc(gr.color || '#F59E0B')}">${esc(gr.label || '')}</span>
    </div>
    <div class="prof-grade-top" style="--gr-c:${esc(gr.color || '#F59E0B')}">
      <div class="prof-grade-crest" data-grade="${esc(gr.grade || 'C')}">
        <span class="prof-grade-ltr">${esc(gr.grade || 'C')}</span>
        <span class="prof-grade-num">${gr.score || 0} pts</span>
      </div>
      <div class="prof-grade-bars">
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>7d Immersion Hours (${bd.hours_7d || 0}h)</span><span>${bd.hours_pts || 0} / ${bd.hours_max || 50}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.hours_pts, bd.hours_max || 50)}%;background:#F59E0B"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>Streak Consistency (${bd.streak_days || 0}d)</span><span>${bd.streak_pts || 0} / ${bd.streak_max || 20}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.streak_pts, bd.streak_max || 20)}%;background:#34D399"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>7d Growth (+${bd.words_7d || 0}w · ${bd.cards_7d || 0} cards)</span><span>${bd.growth_pts || 0} / ${bd.growth_max || 20}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.growth_pts, bd.growth_max || 20)}%;background:#38BDF8"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>Vocab Rank Bonus</span><span>${bd.rank_pts || 0} / ${bd.rank_max || 10}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.rank_pts, bd.rank_max || 10)}%;background:#A78BFA"></div></div>
        </div>
      </div>
    </div>
    <div class="prof-rhythm-box">
      <div class="prof-bento-hd">
        <span class="prof-bento-title" style="font-size:11px">24-Hour Immersion Rhythm</span>
        <span class="prof-bento-sub">Peak: ${fmtHour12(peakHr)}</span>
      </div>
      <div class="prof-hr-bars">
        ${hrs.map((v, hr) => {
          const hPct = v > 0 ? Math.max(12, Math.round((v / maxHr) * 100)) : 7;
          const cls = v > 0 ? (hr === peakHr ? 'peak' : 'active') : '';
          return `<span class="prof-hr-bar ${cls}" style="height:${hPct}%" title="${fmtHour12(hr)} · ${fmtHoursShort(v)}"></span>`;
        }).join('')}
      </div>
      <div class="prof-hr-axis"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span></div>
    </div>`;
}

function renderProfilePeerHistory(pub) {
  const hList = $('#h-list');
  if (!hList) return;
  const q = (profDeepQuery || '').trim().toLowerCase();
  const rowsSrc = q
    ? (pub?.history || []).filter(h =>
        (h.anime_title || '').toLowerCase().includes(q)
        || (h.episode_title || '').toLowerCase().includes(q)
      )
    : (pub?.history || []);
  if (!rowsSrc.length) {
    hList.innerHTML = `<div class="sub-empty-box">${q ? `No watch history matched “${esc(profDeepQuery)}”.` : 'No watch history logged yet.'}</div>`;
    return;
  }
  const groups = new Map(), todayKey = new Date().toDateString(), yestKey = new Date(Date.now() - 864e5).toDateString();
  for (const h of rowsSrc) {
    const d = new Date(h.started_at), key = d.toDateString();
    const label = key === todayKey ? 'Today' : (key === yestKey ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    if (!groups.has(key)) groups.set(key, { key, label, secs: 0, rows: [] });
    const g = groups.get(key); g.secs += h.duration_secs; g.rows.push(h);
  }
  hList.innerHTML = [...groups.values()].map(g => `
    <div class="day-lbl"><span>${esc(g.label)} <span style="opacity:.6;font-weight:500">· ${g.rows.length}</span></span><span>${fmtHuman(g.secs)}</span></div>
    <div class="wa-grid">
      ${g.rows.map(h => {
        const isYt = h.anime_id === 'yt';
        const a = isYt ? null : getAnime(h.anime_id);
        const fallbackCover = a?.has_cover ? coverUrl(a) : '';
        const bgSrc = isYt
          ? `https://i.ytimg.com/vi/${encodeURIComponent(h.episode_id)}/hqdefault.jpg`
          : (h.episode_id ? `/api/thumb/${encodeURIComponent(h.anime_id)}/${encodeURIComponent(h.episode_id)}` : fallbackCover);
        const tStr = h.started_at ? new Date(h.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
        return `<article class="wa-card" data-wa-open="${isYt ? 'yt' : 'anime'}" data-wa-aid="${esc(h.anime_id)}" data-wa-eid="${esc(h.episode_id)}" data-wa-title="${esc(h.episode_title)}" data-wa-ch="${esc((h.anime_title || '').replace(/^YT\s*·\s*/i, ''))}">
          <div class="wa-art">${bgSrc ? `<img src="${bgSrc}" alt="" loading="lazy" onerror="${fallbackCover ? `this.onerror=null;this.src='${esc(fallbackCover)}'` : 'this.style.display=\'none\''}">` : ''}</div>
          <div class="wa-vignette"></div>
          <div class="wa-top"><div class="wa-top-l"></div><div class="wa-top-r"><span class="wa-dur">${fmtClock(h.duration_secs)}</span></div></div>
          <div class="wa-tray">
            <div class="wa-title">${esc(h.episode_title)}</div>
            <div class="wa-sub">${esc(h.anime_title)}${tStr ? ` · ${tStr}` : ''}</div>
          </div>
        </article>`;
      }).join('')}
    </div>`).join('');
  $$('.wa-card', hList).forEach(card => card.onclick = () => {
    if (card.dataset.waOpen === 'yt') {
      openYtVideo({ id: card.dataset.waEid, title: card.dataset.waTitle || '', channel: card.dataset.waCh || '' });
    } else if (card.dataset.waAid) {
      playAnime(card.dataset.waAid, card.dataset.waEid || null);
      setTab('subs');
    }
  });
}

function renderProfileCardsShowcase(pub) {
  const grid = $('#prof-cards-grid');
  if (!grid) return;
  const isMe = !pub || pub.is_me;
  const srcCards = (pub && Array.isArray(pub.cards)) ? pub.cards : (typeof mingoCards !== 'undefined' ? mingoCards : []);
  const q = (profDeepQuery || '').trim().toLowerCase();
  const shown = q
    ? srcCards.filter(c =>
        (c.target_word || '').toLowerCase().includes(q)
        || (c.reading || '').toLowerCase().includes(q)
        || (c.sentence || '').toLowerCase().includes(q)
        || (c.source_title || '').toLowerCase().includes(q)
      )
    : srcCards;

  if (!shown.length) {
    grid.innerHTML = `<div class="sub-empty-box" style="grid-column:1/-1">${q ? `No cards matched “${esc(profDeepQuery)}”.` : 'No mined cards yet — click + on any subtitle line to forge your first card!'}</div>`;
    return;
  }
  const ownerId = pub?.account?.id || state.active_account?.id || '';
  grid.innerHTML = shown.slice(0, 60).map(c => {
    const firstDef = (c.definitions && c.definitions[0]) || null;
    const gloss = firstDef ? ((firstDef.english || firstDef.mono || '').replace(/\s+/g, ' ').trim()) : '';
    const reading = c.reading || firstDef?.reading || '';
    const imgUrl = c.image_url || '';
    const audUrl = c.audio_url || '';
    return `<article class="prof-card-tile">
      <div class="prof-card-media">
        ${imgUrl ? `<img src="${esc(imgUrl)}" alt="" loading="lazy" onerror="this.remove()">` : `<div class="prof-card-media-fb jp">${esc((c.target_word || '語').slice(0, 2))}</div>`}
        ${audUrl ? `<button type="button" class="prof-card-audio-orb" data-pcard-audio="${esc(audUrl)}" title="Play sentence audio" aria-label="Play audio"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg></button>` : ''}
      </div>
      <div class="prof-card-body">
        <div class="prof-card-top">
          <div><span class="prof-card-word jp tok" data-word="${esc(c.target_word || '')}" data-surf="${esc(c.target_word || '')}" data-autoign="0">${esc(c.target_word || 'Card')}</span>${reading && reading !== c.target_word ? `<span class="prof-card-rd jp">${esc(reading)}</span>` : ''}</div>
          ${c.anki_synced ? `<span style="font-size:10px;font-weight:800;color:#34D399">ANKI ✓</span>` : ''}
        </div>
        ${c.sentence ? `<div class="prof-card-sent jp">${esc(c.sentence)}</div>` : ''}
        ${gloss ? `<div class="prof-card-gloss">${esc(gloss)}</div>` : ''}
        <div class="prof-card-ft">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.source_title || 'Sango')}</span>
          ${isMe
            ? `<button type="button" class="prof-card-act" data-pcard-edit="${esc(c.id)}">Edit in Studio</button>`
            : `<button type="button" class="prof-card-act" data-pcard-clone="${esc(c.id)}" data-pcard-owner="${esc(ownerId)}">+ Clone Card</button>`}
        </div>
      </div>
    </article>`;
  }).join('');

  grid.querySelectorAll('[data-pcard-audio]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const src = btn.dataset.pcardAudio;
      if (!src) return;
      try {
        if (profCardAudio) { profCardAudio.pause(); }
        profCardAudio = new Audio(src);
        profCardAudio.play().catch(() => {});
      } catch {}
    };
  });
  grid.querySelectorAll('[data-pcard-edit]').forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      if (typeof selectedCardId !== 'undefined') selectedCardId = btn.dataset.pcardEdit;
      setTab('cards');
      if (typeof renderCardsStudio === 'function') renderCardsStudio(true);
    };
  });
  grid.querySelectorAll('[data-pcard-clone]').forEach(btn => {
    btn.onclick = async e => {
      e.stopPropagation();
      btn.disabled = true; btn.textContent = 'Cloning…';
      try {
        const res = await api('/api/cards/clone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from_account: btn.dataset.pcardOwner, card_id: btn.dataset.pcardClone }),
        });
        if (res.card && typeof mingoCards !== 'undefined') {
          mingoCards = [res.card, ...mingoCards.filter(x => x.id !== res.card.id)];
          if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(true);
        }
        if (res.vocab) { loadVocabFromState(res.vocab, res.vocab_rev); refreshVocabHighlights(); }
        btn.textContent = 'Cloned ✓';
        toast('Card cloned into your Card Creator!');
      } catch (err) {
        btn.disabled = false; btn.textContent = '+ Clone Card';
        toast(err.message || 'Clone failed', true);
      }
    };
  });
}

function renderProfilePeerWords(pub) {
  const listEl = $('#vp-word-list');
  if (!listEl || !pub) return;
  const pri = pub.priority_words || [];
  const lrn = pub.learning_words || [];
  const kn = pub.known_words || [];
  if ($('#vp-tab-pri')) { $('#vp-tab-pri').textContent = `Priority (${pri.length})`; $('#vp-tab-pri').classList.toggle('on', profPeerWordSubTab === 'priority'); }
  if ($('#vp-tab-lrn')) { $('#vp-tab-lrn').textContent = `Learning (${lrn.length})`; $('#vp-tab-lrn').classList.toggle('on', profPeerWordSubTab === 'learning'); }
  if ($('#vp-tab-kn')) { $('#vp-tab-kn').textContent = `Known (${kn.length})`; $('#vp-tab-kn').classList.toggle('on', profPeerWordSubTab === 'known'); }
  const q = (profDeepQuery || '').trim().toLowerCase();
  const src = profPeerWordSubTab === 'priority' ? pri : (profPeerWordSubTab === 'learning' ? lrn : kn);
  const shown = q ? src.filter(w => w.toLowerCase().includes(q)) : src;
  if (!shown.length) {
    listEl.innerHTML = `<div class="sub-empty-box">${q ? `No words matched “${esc(profDeepQuery)}”.` : 'Empty'}</div>`;
    return;
  }
  const lim = 360;
  listEl.innerHTML = shown.slice(0, lim).map(w => {
    const mine = vocab.known.has(w) ? 'st-known' : (vocab.learning.has(w) ? 'st-learning' : 'st-unknown');
    return `<span class="h-word-chip tok ${mine}" data-word="${esc(w)}" data-surf="${esc(w)}" data-autoign="0">${esc(w)}</span>`;
  }).join('') + (shown.length > lim ? `<div style="width:100%;font-size:11.5px;color:var(--faint);padding-top:8px">Showing ${lim} of ${shown.length.toLocaleString()} words — use the filter bar to narrow down.</div>` : '');
}

function syncProfileDeepPanes(pub) {
  const isMe = !pub || pub.is_me;
  const histCnt = isMe ? (state.history || []).length : (pub.history || []).length;
  const cardsCnt = (pub && typeof pub.stats?.cards_count === 'number')
    ? pub.stats.cards_count
    : Object.values(state.anki_card_counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);
  const wordsCnt = isMe ? vocab.known.size : Number(pub.stats?.known_count || 0);
  if ($('#prof-cnt-history')) $('#prof-cnt-history').textContent = String(histCnt);
  if ($('#prof-cnt-cards')) $('#prof-cnt-cards').textContent = String(cardsCnt);
  if ($('#prof-cnt-words')) $('#prof-cnt-words').textContent = wordsCnt.toLocaleString();

  $$('#prof-deep-tabs [data-prof-deep]').forEach(b => {
    b.classList.toggle('on', b.dataset.profDeep === profDeepTab);
  });
  if ($('#prof-deep-history')) $('#prof-deep-history').hidden = profDeepTab !== 'history';
  if ($('#prof-deep-cards')) $('#prof-deep-cards').hidden = profDeepTab !== 'cards';
  if ($('#prof-deep-words')) $('#prof-deep-words').hidden = profDeepTab !== 'words';

  if (profDeepTab === 'history') {
    if (isMe) renderHistoryView(profDeepQuery);
    else renderProfilePeerHistory(pub);
  } else if (profDeepTab === 'cards') {
    renderProfileCardsShowcase(pub);
  } else {
    if (isMe) {
      if ($('#vp-list-search')) $('#vp-list-search').value = profDeepQuery;
      if (typeof renderVocabPlayground === 'function') renderVocabPlayground();
    } else {
      renderProfilePeerWords(pub);
    }
  }
}

// Release shells reference a classic script so it shares the application's
// global bindings. In hot mode the manifest already includes the engine.
let arenaScriptPromise = null;
function ensureArenaScript() {
  if (typeof loadArenaData === 'function') return Promise.resolve();
  if (arenaScriptPromise) return arenaScriptPromise;
  const src = document.querySelector('script[data-arena-src]')?.getAttribute('data-arena-src');
  if (!src) return Promise.reject(new Error('Missing Arena bundle'));
  arenaScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve(undefined);
    script.onerror = () => {
      script.remove();
      arenaScriptPromise = null;
      reject(new Error('Arena unavailable. Reload to retry.'));
    };
    document.head.appendChild(script);
  });
  return arenaScriptPromise;
}

const devLabNavBtn = $('#b-dev-lab');
if (devLabNavBtn) devLabNavBtn.onclick = async () => {
  if (!isNathanProfile() || devLabNavBtn.disabled) return;
  devLabNavBtn.disabled = true;
  try {
    await ensureArenaScript();
    toggleArenaDevPanel();
  } catch (err) {
    toast(err.message, true);
  } finally {
    devLabNavBtn.disabled = false;
  }
};

function renderMyProfilePane() {
  const pane = $('#home-profile-sec');
  const hero = $('#fr-prof-hero');
  if (!pane || !hero) return;
  const me = state.active_account;
  if (!me) return;
  if (viewingProfileId && viewingProfileId === me.id) viewingProfileId = '';
  const isPeer = !!viewingProfileId;
  const targetId = isPeer ? viewingProfileId : me.id;

  // Sync top-level 3-fold Social Homebase switcher (Profile & Peer Compare | DMs | Arena)
  $$('#prof-fold-bar [data-prof-fold]').forEach(b => {
    const on = b.dataset.profFold === profFold;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
  });
  const isArena = profFold === 'arena';
  const isDms = profFold === 'dms';
  const isNotifs = profFold === 'notifs';
  const isStats = !isArena && !isDms && !isNotifs;
  const lockArena = isArena && curTab === 'profile';
  const lockDms = isDms && curTab === 'profile';
  document.body.classList.toggle('arena-locked', lockArena);
  document.documentElement.classList.toggle('arena-locked', lockArena);
  document.body.classList.toggle('dms-locked', lockDms);
  document.documentElement.classList.toggle('dms-locked', lockDms);
  if ($('#v-profile')) {
    $('#v-profile').classList.toggle('arena-mode', isArena);
    $('#v-profile').classList.toggle('dms-mode', isDms);
    $('#v-profile').classList.toggle('notifs-mode', isNotifs);
  }
  if ($('#b-notifs')) {
    const onNotifs = curTab === 'profile' && isNotifs;
    $('#b-notifs').setAttribute('aria-selected', String(onNotifs));
    if ($('#b-acct') && curTab === 'profile') $('#b-acct').setAttribute('aria-selected', String(!onNotifs));
  }
  if ($('#prof-hero')) $('#prof-hero').hidden = !isStats;
  if ($('#arena-hero')) $('#arena-hero').hidden = !isArena;
  if (!isArena && typeof stopArenaAtmosphere === 'function') stopArenaAtmosphere();
  if ($('#prof-pane-dms')) $('#prof-pane-dms').hidden = !isDms;
  if ($('#prof-pane-notifs')) $('#prof-pane-notifs').hidden = !isNotifs;
  if ($('#home-profile-sec')) $('#home-profile-sec').hidden = !isStats;
  if ($('#prof-pane-stats')) $('#prof-pane-stats').hidden = !isStats;
  if ($('#prof-pane-arena')) $('#prof-pane-arena').hidden = !isArena;
  if ($('#prof-hero-peer-bar')) $('#prof-hero-peer-bar').hidden = !isPeer;
  if ($('#vp-rank-card')) $('#vp-rank-card').hidden = isPeer;
  if ($('#vp-mono-card') && isPeer) $('#vp-mono-card').hidden = true;
  if ($('#prof-peer-compare-wrap')) $('#prof-peer-compare-wrap').hidden = !isPeer;
  renderFriendsRoster();

  // Keep DM & Compare target synced whenever inspecting a peer so Paper Plane -> DMs opens THEIR thread immediately!
  if (isPeer) {
    dmActivePeerId = targetId;
    compareTargetId = targetId;
  }

  // Immediate hero paint from cached public data or live local state so there is zero blank flash
  const cachedPub = profPublicCache.get(targetId)?.data || null;
  if (!isPeer) {
    const rk = computeImmersionRank(vocab.known.size);
    const cardsTotal = cachedPub?.stats?.cards_count ?? Object.values(state.anki_card_counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);
    renderProfileHeroContent(me, rk, cachedPub?.grade || null, state.stats || {}, vocab.known.size, vocab.learning.size, cardsTotal);
  } else if (cachedPub) {
    renderProfileHeroContent(cachedPub.account, cachedPub.rank, cachedPub.grade, cachedPub.stats, cachedPub.stats?.known_count || 0, cachedPub.stats?.learning_count || 0, cachedPub.stats?.cards_count || 0);
  }

  if (isArena) {
    if (lockArena) ensureArenaScript().then(() => {
      if (curTab === 'profile' && profFold === 'arena') return loadArenaData(false);
    }).catch(err => toast(err.message, true));
  } else if (isNotifs) {
    renderNotificationsPane();
    loadNotifications(false);
  } else if (isDms) {
    // Pick active peer for DMs: prefer currently inspected peer, else existing active peer, else first available peer
    const allPeers = (dmState?.peers || (state.accounts || []).filter(a => a.id !== me.id));
    if (isPeer) dmActivePeerId = targetId;
    if (!dmActivePeerId || !allPeers.some(p => p.id === dmActivePeerId)) {
      dmActivePeerId = allPeers[0]?.id || '';
    }
    if (dmActivePeerId) compareTargetId = dmActivePeerId;
    loadFriendsHub();
  } else {
    renderProfileBento(cachedPub);
    syncProfileDeepPanes(cachedPub);
    if (isPeer && typeof loadCompareView === 'function') {
      const alreadyLoadedSamePeer = !!(compareData && compareData.them && compareData.them.id === targetId && $('#cmp-shell')?.children?.length > 0);
      if (!alreadyLoadedSamePeer) {
        loadCompareView(targetId, false);
      }
    }
    fetchPublicProfileData(targetId, false).then(pub => {
      if (!pub) return;
      const curTarget = viewingProfileId || state.active_account?.id || '';
      if (curTarget !== targetId) return;
      if (pub.is_me) {
        const rk = computeImmersionRank(vocab.known.size);
        renderProfileHeroContent(state.active_account || pub.account, rk, pub.grade, pub.stats || state.stats || {}, vocab.known.size, vocab.learning.size, pub.stats?.cards_count || 0);
      } else {
        renderProfileHeroContent(pub.account, pub.rank, pub.grade, pub.stats, pub.stats?.known_count || 0, pub.stats?.learning_count || 0, pub.stats?.cards_count || 0);
      }
      if (profFold === 'stats') {
        renderProfileBento(pub);
        syncProfileDeepPanes(pub);
      }
    });
  }

  if ($('#fr-prof-switch-btn')) {
    $('#fr-prof-switch-btn').onclick = () => openAccountsModal(false);
  }
  if ($('#prof-peer-back')) {
    $('#prof-peer-back').onclick = () => {
      viewingProfileId = '';
      profDeepQuery = '';
      if ($('#prof-deep-search')) $('#prof-deep-search').value = '';
      renderMyProfilePane();
    };
  }
}

// Delegated Edit Profile handler inside hero spotlight (survives async hero re-renders!)
if ($('#fr-prof-hero')) {
  $('#fr-prof-hero').addEventListener('click', e => {
    if (!e.target.closest('#fr-prof-edit-btn')) return;
    openAccountsModal(false);
    if (typeof openCreateAccountEditor === 'function' && state.active_account) {
      openCreateAccountEditor(state.active_account);
    }
  });
}

// Wire Unified Social Homebase Switcher ([Profile | DMs | Arena] + Persistent Top-Right [Notifications | Switch User])!
if ($('#prof-fold-bar')) {
  $('#prof-fold-bar').addEventListener('click', e => {
    const b = e.target.closest('[data-prof-fold]');
    if (!b) return;
    const next = b.dataset.profFold;
    if (next === 'notifs' && profFold === 'notifs') {
      profFold = 'stats';
    } else {
      profFold = (next === 'arena' || next === 'dms' || next === 'notifs') ? next : 'stats';
    }
    renderMyProfilePane();
  });
}
if ($('#b-notifs')) {
  $('#b-notifs').onclick = () => {
    if (curTab === 'profile' && profFold === 'notifs') {
      profFold = 'stats';
      renderMyProfilePane();
    } else {
      profFold = 'notifs';
      if (curTab !== 'profile') setTab('profile');
      else renderMyProfilePane();
    }
  };
}
if ($('#prof-notifs-filters')) {
  $('#prof-notifs-filters').addEventListener('click', e => {
    const b = e.target.closest('[data-nf-filter]');
    if (!b) return;
    notifFilter = b.dataset.nfFilter || 'all';
    renderNotificationsPane();
  });
}
if ($('#prof-notifs-mark-all')) {
  $('#prof-notifs-mark-all').onclick = () => markNotificationRead('', true);
}
if ($('#prof-deep-tabs')) {
  $('#prof-deep-tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-prof-deep]');
    if (!b) return;
    profDeepTab = b.dataset.profDeep || 'history';
    const targetId = viewingProfileId || state.active_account?.id || '';
    syncProfileDeepPanes(profPublicCache.get(targetId)?.data || null);
  });
}
if ($('#prof-deep-search')) {
  $('#prof-deep-search').addEventListener('input', e => {
    profDeepQuery = e.target.value || '';
    const targetId = viewingProfileId || state.active_account?.id || '';
    syncProfileDeepPanes(profPublicCache.get(targetId)?.data || null);
  });
}
if ($('#vp-pills')) {
  $('#vp-pills').addEventListener('click', e => {
    if (!viewingProfileId) return;
    const b = e.target.closest('[data-vp-tab]');
    if (!b) return;
    e.stopImmediatePropagation();
    profPeerWordSubTab = b.dataset.vpTab || 'known';
    renderProfilePeerWords(profPublicCache.get(viewingProfileId)?.data || null);
  }, true);
}

function syncFriendsLayoutBar() {
  $$('#fr-layout-bar [data-fr-tab]').forEach(btn => {
    const on = btn.dataset.frTab === friendsSubTab;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });
}

function renderFriendsHub() {
  renderFriendsRoster();
  if ($('#fr-chat-pane')) $('#fr-chat-pane').hidden = false;
  if (isFrChatVisible()) renderDmsView();
  if (isFrCmpVisible() && typeof startCompareOrbits === 'function') startCompareOrbits();
}
window.addEventListener('resize', () => {
  if (curTab === 'compare') renderFriendsHub();
}, { passive: true });

async function markDmRead(peerId) {
  if (!peerId) return;
  try {
    const res = await api('/api/dms/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peer_id: peerId }),
    });
    if (dmState) {
      (dmState.messages || []).forEach(m => { if (m.from_account === peerId) m.read = true; });
      if (dmState.unread_by_peer) dmState.unread_by_peer[peerId] = 0;
      dmState.unread_total = res.unread_total || 0;
    }
    updateDmUnreadBadge(res.unread_total || 0);
    if (curTab === 'compare') renderFriendsRoster();
  } catch {}
}

