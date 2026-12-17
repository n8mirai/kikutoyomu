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
    const rk = resolveProfileRank(profPublicCache.get(p.id)?.data, acctRec || p, kc);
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

  // Also render self-contained Friends Rail inside #prof-dm-rail so Sangoland DMs works 100% natively without #main-nav!
  const dmRail = $('#prof-dm-rail');
  if (dmRail) {
    if (!peers.length) {
      dmRail.innerHTML = `<div class="prof-dm-rail-empty">No friends yet</div>`;
    } else {
      dmRail.innerHTML = `
        <div class="prof-dm-rail-hd">Friends <span class="prof-dm-rail-cnt">${peers.length}</span></div>
        <div class="prof-dm-rail-list">
          ${peers.map(p => {
            const st = formatPresenceStatus(p.id);
            const unread = dmState?.unread_by_peer?.[p.id] || 0;
            const isSel = dmActivePeerId === p.id;
            const acctRec = acctById[p.id];
            const kc = Number(acctRec?.known_count ?? p.known_count ?? 0);
            const rk = resolveProfileRank(profPublicCache.get(p.id)?.data, acctRec || p, kc);
            const pCol = p.avatar_color || '#6366F1';
            const subTxt = st.dot === 'live' ? st.text : (st.dot === 'online' ? 'Online' : rk.full_title);
            return `
              <div class="prof-dm-peer${isSel ? ' on' : ''}${st.dot === 'live' ? ' is-live' : ''}" data-dm-rail-peer="${esc(p.id)}" style="--f-col:${esc(pCol)}" role="button" tabindex="0">
                <div class="prof-dm-peer-av">
                  ${renderCompareAvatarHtml(p, 'fr-av')}
                  <span class="fr-dot ${st.dot}"></span>
                </div>
                <div class="prof-dm-peer-meta">
                  <div class="prof-dm-peer-top">
                    <span class="prof-dm-peer-name">${esc(p.display_name || p.username)}</span>
                    <span class="prof-dm-peer-rk" style="--rk-c:${esc(rk.color)}">${esc(rk.jp)}</span>
                  </div>
                  <div class="prof-dm-peer-sub">${esc(subTxt)}</div>
                </div>
                ${unread > 0 ? `<span class="prof-dm-peer-badge">${unread > 99 ? '99+' : unread}</span>` : ''}
                <button type="button" class="prof-dm-peer-prof" data-dm-rail-inspect="${esc(p.id)}" title="View ${esc(p.display_name || p.username)}'s Profile" aria-label="View Profile">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                </button>
              </div>`;
          }).join('')}
        </div>`;
    }
  }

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

let profFold = 'stats';          // 'stats' | 'dms' | 'arena' | 'notifs'
let profDeepTab = 'history';     // legacy compat
let profDeepQuery = '';
let viewingProfileId = '';       // '' = active logged-in user; else peer account id
let profPeerWordSubTab = 'known';
const profPublicCache = new Map(); // acctId -> { data, ts, sig }
const profPublicInFlight = new Map(); // acctId -> Promise
let profCardAudio = null;

function getMyProfileCacheSig() {
  const vr = typeof vocabRev === 'number' ? vocabRev : 0;
  const gs = typeof dgSettledCount === 'number' ? dgSettledCount : -1;
  return `${vr}:${gs}`;
}

function fmtRankRoman(s) {
  return String(s || '').replace(/Ⅲ/g, 'III').replace(/Ⅱ/g, 'II').replace(/Ⅰ/g, 'I');
}

function resolveProfileRank(pub, acctOrId, fallbackKnown) {
  if (pub?.rank) return pub.rank;
  if (typeof getAccountRank === 'function') return getAccountRank(acctOrId, fallbackKnown);
  if (acctOrId && typeof acctOrId === 'object' && acctOrId.rank) return acctOrId.rank;
  return computeImmersionRank(fallbackKnown);
}

function syncAccountRankMirror(acctId, rankObj) {
  if (!acctId || !rankObj) return;
  if (state?.active_account && state.active_account.id === acctId) {
    state.active_account.rank = rankObj;
  }
  const rec = (state?.accounts || []).find(a => a.id === acctId);
  if (rec) rec.rank = rankObj;
}

// Living Timeline Seed state (Seed 3 + By-Title Iconic Grouped Ledger!)
let profTimelineRange = '7d';    // '7d' | '30d' | 'all'
let profSelectedDay = null;      // 'YYYY-MM-DD' | null
let profActiveRing = null;       // null | 'input' | 'absorption' | 'retention'
let profLedgerMode = 'title';    // 'title' (default: By Title / Modality) | 'day' (By Day)
let profLedgerFilter = 'all';    // 'all' | 'anime' | 'yt' | 'study'
let profLedgerQuery = '';
let profPeerLens = 'trade';      // 'trade' (default: Trade Desk) | 'activity' (Peer's Living Timeline + Ledger)
const profExpandedGroups = new Set();

function syncPeerLensVisibility() {
  const isPeer = !!viewingProfileId && viewingProfileId !== (state.active_account?.id || '');
  const showSeedAndLedger = !isPeer || profPeerLens === 'activity';
  if ($('#prof-seed-root')) $('#prof-seed-root').hidden = !showSeedAndLedger;
  if ($('#prof-activity-root')) $('#prof-activity-root').hidden = !showSeedAndLedger;
  if ($('#prof-ledger-root')) $('#prof-ledger-root').hidden = !showSeedAndLedger;
  if ($('#prof-drawer-absorption')) $('#prof-drawer-absorption').hidden = isPeer;
  if (!showSeedAndLedger) {
    if ($('#prof-drawer-input')) $('#prof-drawer-input').hidden = true;
    if ($('#prof-drawer-retention')) $('#prof-drawer-retention').hidden = true;
  }
  const tradeBody = $('#cmp-trade-body');
  if (tradeBody) tradeBody.hidden = isPeer && profPeerLens !== 'trade';
  document.querySelectorAll('#cmp-shell [data-peer-lens]').forEach(btn => {
    const on = btn.dataset.peerLens === profPeerLens;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });
}

window.setProfilePeerLens = function setProfilePeerLens(lens) {
  profPeerLens = lens === 'activity' ? 'activity' : 'trade';
  syncPeerLensVisibility();
  if (profPeerLens === 'activity') {
    const tid = viewingProfileId || state.active_account?.id || '';
    const pub = profPublicCache.get(tid)?.data || null;
    if (pub) renderLivingTimelineSeed(pub);
  }
};

function isHistoryEntryYt(h) {
  const aid = String(h?.anime_id || '');
  const title = String(h?.anime_title || '');
  return aid === 'yt' || aid.startsWith('yt-') || aid === 'youtube' || /^YT\s*·/i.test(title);
}

function localYmdFromDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function localYmdFromIso(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 10);
  return localYmdFromDate(d);
}

function openPeerProfile(peerId) {
  if (!peerId) return;
  const me = state.active_account;
  viewingProfileId = (me && peerId === me.id) ? '' : peerId;
  profFold = 'stats';
  profPeerLens = 'trade';
  profSelectedDay = null;
  profActiveRing = null;
  if (typeof curTab !== 'undefined' && curTab !== 'profile' && typeof setTab === 'function') {
    setTab('profile');
  } else {
    renderMyProfilePane();
  }
}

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
  const myId = state?.active_account?.id || '';
  const isMeTarget = !!myId && acctId === myId;
  const liveSig = isMeTarget ? getMyProfileCacheSig() : '';
  const cached = profPublicCache.get(acctId);
  const sigStale = isMeTarget && !!cached && cached.sig !== liveSig;
  if (!force && cached && !sigStale && (Date.now() - cached.ts) < 20000) return cached.data;
  if (profPublicInFlight.has(acctId)) return profPublicInFlight.get(acctId);
  const req = (async () => {
    try {
      const data = await api(`/api/profile/public?id=${encodeURIComponent(acctId)}`);
      if (data && data.ok) {
        profPublicCache.set(acctId, { data, ts: Date.now(), sig: liveSig });
        if (data.rank) syncAccountRankMirror(acctId, data.rank);
        return data;
      }
    } catch {}
    return cached ? cached.data : null;
  })();
  profPublicInFlight.set(acctId, req);
  try {
    return await req;
  } finally {
    if (profPublicInFlight.get(acctId) === req) profPublicInFlight.delete(acctId);
  }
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
  const isDan = /N1|N2|ぺらぺら/.test(rkJp);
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
        <div class="prof-hero-sub">${knownN.toLocaleString()}語${rk?.pillars ? `${Number(rk.coverage_pct) > 0 ? ` · ~${Math.round(Number(rk.coverage_pct))}% cov` : ''}${Number(rk.tier || 0) >= 6 && toNext === 0 ? ' · Summit' : ` · ${Number(rk.pct || 0)}% → ${esc(fmtRankRoman(rk.next_label || ''))}`}` : (toNext > 0 ? ` · あと${toNext.toLocaleString()}語` : '')}${rk?.subtitle ? ` · ${esc(rk.subtitle)}` : (rk?.desc ? ` · ${esc(rk.desc)}` : '')}</div>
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

  hmCard.innerHTML = `
    <div class="prof-bento-hd">
      <span class="prof-bento-title">6 Months</span>
      <span class="prof-bento-sub">${active90}d · ${fmtHoursShort(st.week_secs || 0)} 7d</span>
    </div>
    <div class="prof-hm-wrap">
      <div class="prof-hm-grid">
        ${hm.map(d => `<span class="prof-hm-cell lv-${d.level || 0}" title="${esc(d.date)} · ${d.secs ? fmtHoursShort(d.secs) : 'No immersion'}${d.sessions ? ` (${d.sessions} session${d.sessions === 1 ? '' : 's'})` : ''}"></span>`).join('')}
      </div>
      <div class="prof-hm-foot">
        <span>26 weeks ago → Today</span>
        <span class="prof-hm-legend">Less <i class="prof-hm-cell lv-0"></i><i class="prof-hm-cell lv-1"></i><i class="prof-hm-cell lv-2"></i><i class="prof-hm-cell lv-3"></i><i class="prof-hm-cell lv-4"></i> More</span>
      </div>
    </div>`;

  const gr = pub.grade || { score: 0, grade: 'D', color: '#64748B', label: 'Idle', breakdown: {} };
  const bd = gr.breakdown || {};
  const pctBar = (v, max) => Math.min(100, Math.round(((Number(v) || 0) / Math.max(1, max)) * 100));
  const hrs = Array.isArray(pub.hour_buckets) && pub.hour_buckets.length === 24 ? pub.hour_buckets : new Array(24).fill(0);
  const maxHr = Math.max(1, ...hrs);
  const peakHr = Number(st.peak_hour ?? 20);

  grCard.innerHTML = `
    <div class="prof-bento-hd">
      <span class="prof-bento-title">Weekly Grade</span>
      <span class="prof-bento-sub" style="color:${esc(gr.color || '#F59E0B')}">${esc(gr.label || '')}</span>
    </div>
    <div class="prof-grade-top" style="--gr-c:${esc(gr.color || '#F59E0B')}">
      <div class="prof-grade-crest" data-grade="${esc(gr.grade || 'C')}">
        <span class="prof-grade-ltr">${esc(gr.grade || 'C')}</span>
        <span class="prof-grade-num">${gr.score || 0} pts</span>
      </div>
      <div class="prof-grade-bars">
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>7d Immersion Hours (${bd.hours_7d || 0}h)</span><span>${bd.hours_pts || 0} / ${bd.hours_max || 40}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.hours_pts, bd.hours_max || 40)}%;background:#FB7185"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>Streak Consistency (${bd.streak_days || 0}d)</span><span>${bd.streak_pts || 0} / ${bd.streak_max || 15}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.streak_pts, bd.streak_max || 15)}%;background:#F59E0B"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>Anki / RWKV Retention (${bd.has_anki_data ? `${Math.round(bd.retention_pct || 0)}% · ${bd.reviews_7d || 0} reps` : 'Not synced'})</span><span>${bd.retention_pts || 0} / ${bd.retention_max || 20}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.retention_pts, bd.retention_max || 20)}%;background:#34D399"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>7d Growth (+${bd.words_7d || 0}w · ${bd.cards_7d || 0} cards)</span><span>${bd.growth_pts || 0} / ${bd.growth_max || 15}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.growth_pts, bd.growth_max || 15)}%;background:#38BDF8"></div></div>
        </div>
        <div class="prof-gb-row">
          <div class="prof-gb-meta"><span>Rank Standing</span><span>${bd.rank_pts || 0} / ${bd.rank_max || 10}</span></div>
          <div class="prof-gb-track"><div class="prof-gb-fill" style="width:${pctBar(bd.rank_pts, bd.rank_max || 10)}%;background:#A78BFA"></div></div>
        </div>
      </div>
    </div>
    <div class="prof-rhythm-box">
      <div class="prof-bento-hd">
        <span class="prof-bento-title" style="font-size:11px">Daily Rhythm</span>
        <span class="prof-bento-sub">${fmtHour12(peakHr)}</span>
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
  const lrn = pub.learning_words || [];
  const kn = pub.known_words || [];
  if (profPeerWordSubTab === 'priority') profPeerWordSubTab = 'learning';
  if ($('#vp-tab-lrn')) { $('#vp-tab-lrn').textContent = `Learning (${lrn.length})`; $('#vp-tab-lrn').classList.toggle('on', profPeerWordSubTab === 'learning'); }
  if ($('#vp-tab-kn')) { $('#vp-tab-kn').textContent = `Known (${kn.length})`; $('#vp-tab-kn').classList.toggle('on', profPeerWordSubTab === 'known'); }
  const q = (profDeepQuery || '').trim().toLowerCase();
  const src = profPeerWordSubTab === 'learning' ? lrn : kn;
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

// 2,136 real Japanese kanji ordered by combined JPDB × BCCWJ immersion frequency (0ms first-paint canon for the Monolith Banner)
const SANGO_KANJI_2136 = '言思私見行来事人出一自分何中様知時無今考聞前方持本年為日顔入彼二話場的十目手使所仕成間上同葉作声有三物男少当合家必要違気者会後良因次子取多受居問題誰対悪呼待世界食性強下書意味置感早相教度大頭部心以高好緒変生女屋関係達姿然続動力五立死戻始僕座音在先四得体終買向他口供歳開通月初理由別最第歩活長法特名全結果読俺六国答新存形用飲状況残不与忘水外内求八情七認若乗夜説明御回態調足番万化円決普報小選楽起笑重走進止返覚道守君学校近張働直簡単可能切九未送現点訳員伝頃備及信解夢配離確族驚消昔済深困過付示千皆表落代絶安元側業舞約朝風原地期欲住実身例険許容利百経失条似我願夫広母準色平頑余逃処完車娘等程丈急社父件写真花寝計嫌胸殺探光難美質応掛定識研究語引指白共山毎局面店神金画貴含集遣木頂加非常描育料発友際参婚戦機首助午途電海市唯頼既帰保町談運軽労低怖親再渡任優昨着影響象腕触耳逆増否数故和奥告構型打議勝周遊空正負肩技術効比額判断図査繰限価泣突壁届連記協量喜験痛流命域愛詳環境論血反腰瞬予制敵赤飛危怒激去絡横妻並憶客窓詰静格隠隣厳髪売紹介文捨嬉責黒麗川振雨接黙背此息囲押奴更恐避従主病寸迎叫遅注零越氏涙号位基降役異素至興支差像仲系矢線火追整施管夏半駄望雰設想払建抱般省右述勢東服室式念評移勉院古幸京短種類眠其珍改疲席字束権組各規村努握致弱甘歴史品奇値暗易伸申精遠具功警除争冷展察映訪習階希狙産左暮織企犬借熱腹害辺個都積派枚慣放治薄減門士導紙策土駅段尋投凄視義歌込諦抜敗庭疑恥提貰将悩央眺援奪択倒伴絵襲包扱忙民酒匂療裕寧館健康政府団満練担裏医商契委納誘迫嘘案森務資船又馬交互街緊証休輝謝薬猫寒割礼適景捕狭営叩費台器億床徒石超雪転齢護罪細試救春寂迷晴攻撃邪妙即辛兄宅旅拠率両天丁録王角筈占県丸令鹿悲被浮亡肌苦唇偶抑穴訴焼随慌速慮標推複雑汗秘密震摘極課徴耐慢冬椅照印検討魚監登肉沢防茶掲銀寄酷範算距己軍専了於妹固公模魔洗犯園授島勧較箇福閉材鼻週復秋噂膝観冗弟倍挨拶路星曲繋鍵香扉西師巨北飯姉踏英傷野区造促仮項益貸障或闇到城南旨収律箱訓悟隊机温覗純拡恋撮太陽廊袋患維青械緑婦底傾惑抵吸略末瞳久剣換脳鳥巻魂暇抗輩混乱是覆挟購鋭卒菜飽昭喉趣杯破壊携帯魅荷雇歯豊析章挙臣纏舌老掴玄臓鳴折揃築捜微褒鉄靴雲頬刺揺幾秒仰骨把端武球殊渉載販科吐濃依偉弁暑志紀督禁吹厚怪招染癖穏句井便掃油飾鏡悔暴操波脱職踊奮拾属呟漂総季節謎濡承勇針勿柔堂層充昼僅夕炎官催徐財沈装橋裁順幅幼衝伺燃翌誕懐宣控躍卵症恵退祈塗揮昇鮮咲喋善殴浴慎皮盛才工宙補崩根如爆永隙縁埋製釈旦刻宇陥独尽草秀戒衛虫勤請糸布誌片群譲呉預桜漏徹汚巡陰替焦懸寺玉柱植那筋涯犠牲礎騒泊潰削諸戸頷田氷審停旧爪兎誤添塩宿跡遂泳継看煙米殆領鬼均圧措拭宗叱散猶敷兵革菓岩党呂遥粋採締測脇貫獄乾績融稼拒演農欠盗隅則溜栄挑索匹税庁辿募泉敢勘堪該湯溶脚枝狂祭蹴副闘侵批級株殿尊斉修概留噛履射版誇獲喧司液烈砂候輸給皿皇災顎核遺統鍋餌絞縛林傍庫騙漫浅州膨芸執港毒源飼沿詞胞唱畑眼溢憩酔塵棚聴列逮但競賛滑干誓舎棄詩屈毛敬掻膚刀晩博兼囁尻弾養肝奏刑暫伏郷眉哀雄帽損蓋柄縄銃妊娠輪璧札撫盾孫排腐贈透棒嵐睨滅粧嫁講称丘牛歓陣掌却児駆曜酬宜著蔵池板伯嬢威裸童快陸緩厄免呆硬需胆胃凡塔延衣就磨緯糖濯賞霧谷粉富捧拍幕蘇祖墓閣侭蛇怯辞鍛枠恨据霊羨湖臭荒遮祝嫉妬僚紅翼編黄戚診洋這羽儀矛封託践貢献袖裾慰憧聖憎惜幹紐誉冊瓶淡沸拘序愚岸巣頻繁沖繊劇且塞掘痩駐釣脅暖滞吉班穫刷露灰孤刃署猿劣紛潜華敏坂謂忠償乳河逸冒貿双筆嘩凍尾松臨縦倉励祉汁鎖傘裂熟坊叶軒罰豆涼贅剰秩鈍漢籠芝杖獣遇肯窺廃晒姫還貧鼓剤歪宝漸馴燥賢滲麻往垂雷尖豪顧航斜覧只稿哲浸創阪稀網幽豚縮曖昧箸嘗舗樹浜遭凝愉妨筒嘆噌兆僧宮曇紫泥賑滝肘稽肢虎乏枕喫擦稚睡揉乃粒煮軸迅寿酸澄賃竜軟房翻咳赴軌郡盤欄泡芯圏狩枯嗅錯典詐欺肺縫畳甲崖銘銭漁盟糧帳阻蓄剥埃吊脂漠湿庶券竹票旗衆貨妥醤湧卓巧郎乙鶏鈴婆隔吠鐘砕痺遡拳醜弓塊噴缶紳肪里惚訂挿猛艦栽培芽葬脈偽痴些煩清郵庇隷槍斐綻渋唐戯熊誠仏怠潮尤恩玩披江灯彩襟克薦慕騎併郊賭奉癌跳朴赦渦債惨鞄胡鬱塀躊躇斬諾循塾溺憲唾潤衰柵幻爺罠抽癒潔鼠鑑匠捻韓梅羊径津侍蝶妄撒雌帝棟沼炒爽唸絆溝拝耗莫濁顕湾徳膜宛貯焚詮狼尚偏汲詫寮晶彫廷云俳蜜苛俯堵衡炭邸咄嗟杉訟蔑餅宴皺懲拓麦酢卑讐欧薔薇雅眩枢鋼匙瞼辱娯呪砲儲齎煽罵殻憂茹虚瓦戴籍醒堅蒸冴畜洒滴召旋撤邦沙汰鉛嵌絹菌倣飢捲臆盆荘繕釘炉茂茎貝没腫昆斎窮疾殖峠簿笛墨岡騰碗稲迚謙綺閲凌壺桃踵蚊虹謀姓曰括襖虜洪麓粘忽股鎧賜侮揚拐髭垣搬奢賠剖愕鉱傑鉢跨艶崎藩蜂征桁浄飴汽痙攣恰陛鞭俗壇綴瞭胴貼架繍佇壮懇寛鹸刊牙朗苗竿捉凶呈綱紡奨賊偵窒檻弄訝袈裟檎某芋藤痕呑摩釜狐堀陶卸亀搭雛竦峰脆銅摂牧疎嘲腿須綿霞慨撲郭倫腸拗岳符幣喪俄蕾舶藁賀旬粗虐馳吟浪甚葛蕎峙蛍崇岬隻瀬拷貌弧婿垢卿駒棋憐墜佐斡槌紋賄伊錆凹咎鎌囚穂啓鯨忍珠梯耽尿煉麺漬顰姻遍穀逞椒喘悠阿呻錠洞窟朽躱冠瞑汝碑憤刹獅耕唆傲椀薪蜘蛛妃絨毯擁萎粥磁牽紺炊喚屑狡暦孕享疫箋諭遜姪伐蛋巾儚躓嚇扇羅啜龍烏弊拉狽爵渇縞暁刈妖跪禄轄摯惧愈縋櫛琴巫亭扶鞘諺蝋燭摺膳猟瞥堤謹舟嗜韻閃丼柳箒剃攫鱗槽遽砦轟侶葡萄泌鷹儘骸弦蛙宥陳肥痢沌菊宰禅閥鶴捗屡輿塚栗逝壌';
const SANGO_KANJI_CHARS = Array.from(SANGO_KANJI_2136);
const profKanjiCache = new Map();
let profKanjiResizeObs = null;
let profKanjiThemeObs = null;

function buildProfKanjiIndex(wordsIterable, cacheKey) {
  if (cacheKey && profKanjiCache.has(cacheKey)) return profKanjiCache.get(cacheKey);
  const byChar = new Map();
  if (wordsIterable) {
    for (const w of wordsIterable) {
      if (!w || typeof w !== 'string') continue;
      let seen = null;
      for (const ch of w) {
        const cp = ch.codePointAt(0);
        if (cp >= 0x4E00 && cp <= 0x9FFF) {
          if (!seen) seen = new Set();
          if (seen.has(ch)) continue;
          seen.add(ch);
          let arr = byChar.get(ch);
          if (!arr) { arr = []; byChar.set(ch, arr); }
          if (arr.length < 8) arr.push(w);
          else arr._extra = (arr._extra || 0) + 1;
        }
      }
    }
  }
  let reinforcedCount = 0;
  for (const arr of byChar.values()) {
    const total = arr.length + (arr._extra || 0);
    if (total >= 2) reinforcedCount++;
  }
  const res = { byChar, rawCount: byChar.size, reinforcedCount };
  if (cacheKey) {
    if (profKanjiCache.size > 16) profKanjiCache.clear();
    profKanjiCache.set(cacheKey, res);
  }
  return res;
}

function showProfMonolithTip(tipEl, hostEl, clientX, clientY, titleHtml, subHtml) {
  if (!tipEl || !hostEl) return;
  const hr = hostEl.getBoundingClientRect();
  const lx = Math.max(96, Math.min(hr.width - 96, clientX - hr.left));
  const ly = Math.max(44, clientY - hr.top - 12);
  tipEl.innerHTML = `<div class="pkt-hd">${titleHtml}</div>${subHtml ? `<div class="pkt-sub">${subHtml}</div>` : ''}`;
  tipEl.style.left = `${lx.toFixed(1)}px`;
  tipEl.style.top = `${ly.toFixed(1)}px`;
  tipEl.hidden = false;
  tipEl.classList.add('show');
}

function hideProfMonolithTip(tipEl) {
  if (!tipEl) return;
  tipEl.classList.remove('show');
  tipEl.hidden = true;
}

function mountProfKanjiCanvas(canvas, kanjiIndex, heroEl, tipEl) {
  if (!canvas || !heroEl) return;
  const total = SANGO_KANJI_CHARS.length;
  let hoverIdx = -1;
  let rafId = 0;
  let layout = null;

  const paint = () => {
    rafId = 0;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(rect.width * dpr);
    const ph = Math.round(rect.height * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const isWashi = document.documentElement.dataset.theme === 'washi';
    const aspect = rect.width / Math.max(120, rect.height);
    const cols = Math.max(36, Math.min(82, Math.round(Math.sqrt(total * aspect * 1.05))));
    const rows = Math.ceil(total / cols);
    const cellW = rect.width / cols;
    const cellH = rect.height / rows;
    const baseSize = Math.max(7.2, Math.min(cellW * 0.84, cellH * 0.84));
    layout = { cols, rows, cellW, cellH, total };

    const hoverCol = hoverIdx >= 0 ? (hoverIdx % cols) : -99;
    const hoverRow = hoverIdx >= 0 ? Math.floor(hoverIdx / cols) : -99;

    // Dynamically measure foreground text & bubble rects so kanji gently soften right behind them at ANY viewport width (zero boxes!)
    const cRect = rect;
    const quietZones = [];
    const addQuietEl = (sel, padX, padY, minAlpha) => {
      const qEl = heroEl.querySelector(sel);
      if (!qEl) return;
      const qr = qEl.getBoundingClientRect();
      if (!qr.width || !qr.height) return;
      quietZones.push({
        cx: (qr.left - cRect.left) + qr.width * 0.5,
        cy: (qr.top - cRect.top) + qr.height * 0.5,
        rx: Math.max(84, qr.width * 0.56 + padX),
        ry: Math.max(46, qr.height * 0.58 + padY),
        minAlpha,
      });
    };
    addQuietEl('.prof-monolith-left', 26, 20, 0.22);
    addQuietEl('.prof-vocab-field', 26, 20, 0.22);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const fontReg = `500 ${baseSize.toFixed(1)}px "Zen Kaku Gothic New","Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif`;
    const fontBold = `700 ${baseSize.toFixed(1)}px "Zen Kaku Gothic New","Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif`;
    const fontHeavy = `800 ${(baseSize * 1.04).toFixed(1)}px "Zen Kaku Gothic New","Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif`;

    for (let i = 0; i < total; i++) {
      const col = i % cols;
      const row = (i / cols) | 0;
      const cx = col * cellW + cellW * 0.5;
      const cy = row * cellH + cellH * 0.5;
      const ch = SANGO_KANJI_CHARS[i];
      const words = kanjiIndex.byChar.get(ch);
      const cnt = words ? (words.length + (words._extra || 0)) : 0;

      let quietFactor = 1;
      for (let z = 0; z < quietZones.length; z++) {
        const qz = quietZones[z];
        const d = Math.hypot((cx - qz.cx) / qz.rx, (cy - qz.cy) / qz.ry);
        if (d < 1) {
          const f = qz.minAlpha + (1 - qz.minAlpha) * d * d;
          if (f < quietFactor) quietFactor = f;
        }
      }

      // Hover proximity magnetic bloom
      let prox = 0;
      if (hoverIdx >= 0) {
        const dist = Math.hypot(col - hoverCol, row - hoverRow);
        if (dist < 3.4) prox = 1 - dist / 3.4;
      }

      if (i === hoverIdx) continue; // Draw hovered glyph crisp on top after pass

      if (cnt >= 4) {
        ctx.font = fontHeavy;
        const a = Math.min(1, (isWashi ? 0.88 : 0.90) * quietFactor + prox * 0.35);
        ctx.fillStyle = isWashi ? `rgba(154, 52, 18, ${a.toFixed(3)})` : `rgba(253, 224, 138, ${a.toFixed(3)})`;
      } else if (cnt >= 2) {
        ctx.font = fontBold;
        const a = Math.min(1, (isWashi ? 0.76 : 0.76) * quietFactor + prox * 0.35);
        ctx.fillStyle = isWashi ? `rgba(180, 83, 9, ${a.toFixed(3)})` : `rgba(251, 191, 36, ${a.toFixed(3)})`;
      } else if (cnt === 1) {
        ctx.font = fontReg;
        const a = Math.min(1, (isWashi ? 0.44 : 0.38) * quietFactor + prox * 0.38);
        ctx.fillStyle = isWashi ? `rgba(217, 119, 6, ${a.toFixed(3)})` : `rgba(245, 158, 11, ${a.toFixed(3)})`;
      } else {
        ctx.font = fontReg;
        const a = Math.min(0.75, (isWashi ? 0.082 : 0.082) * (0.6 + 0.4 * quietFactor) + prox * 0.40);
        ctx.fillStyle = isWashi ? `rgba(24, 19, 26, ${a.toFixed(3)})` : `rgba(220, 212, 245, ${a.toFixed(3)})`;
      }
      ctx.fillText(ch, cx, cy);
    }

    // Crisp luminous spotlight on the exact hovered glyph
    if (hoverIdx >= 0 && hoverIdx < total) {
      const ch = SANGO_KANJI_CHARS[hoverIdx];
      const words = kanjiIndex.byChar.get(ch);
      const cnt = words ? (words.length + (words._extra || 0)) : 0;
      const hx = hoverCol * cellW + cellW * 0.5;
      const hy = hoverRow * cellH + cellH * 0.5;
      const haloR = Math.max(15, baseSize * 1.45);
      const grad = ctx.createRadialGradient(hx, hy, 2, hx, hy, haloR);
      if (cnt > 0) {
        grad.addColorStop(0, isWashi ? 'rgba(180,83,9,0.28)' : 'rgba(251,191,36,0.34)');
        grad.addColorStop(1, 'rgba(251,191,36,0)');
      } else {
        grad.addColorStop(0, isWashi ? 'rgba(15,23,42,0.16)' : 'rgba(255,255,255,0.18)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(hx, hy, haloR, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = `900 ${(baseSize * 1.55).toFixed(1)}px "Zen Kaku Gothic New","Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif`;
      ctx.fillStyle = cnt > 0 ? (isWashi ? '#9A3412' : '#FEF3C7') : (isWashi ? '#0F172A' : '#FFFFFF');
      ctx.fillText(ch, hx, hy);
    }
  };

  const schedulePaint = () => {
    if (!rafId) rafId = requestAnimationFrame(paint);
  };

  canvas.onpointermove = ev => {
    if (!layout) return;
    const r = canvas.getBoundingClientRect();
    const col = Math.floor((ev.clientX - r.left) / layout.cellW);
    const row = Math.floor((ev.clientY - r.top) / layout.cellH);
    const idx = (col >= 0 && col < layout.cols && row >= 0 && row < layout.rows) ? (row * layout.cols + col) : -1;
    if (idx < 0 || idx >= layout.total) {
      if (hoverIdx !== -1) { hoverIdx = -1; schedulePaint(); }
      hideProfMonolithTip(tipEl);
      return;
    }
    if (idx !== hoverIdx) {
      hoverIdx = idx;
      schedulePaint();
    }
    const ch = SANGO_KANJI_CHARS[idx];
    const words = kanjiIndex.byChar.get(ch);
    const cnt = words ? (words.length + (words._extra || 0)) : 0;
    const statusCls = cnt >= 2 ? 'is-solid' : (cnt === 1 ? 'is-one' : 'is-unseen');
    const statusLbl = cnt >= 2 ? `Solid · ${cnt} words` : (cnt === 1 ? '1 word' : 'Unseen · Click to look up');
    const titleHtml = `<span class="pkt-kanji">${esc(ch)}</span><span class="pkt-rank">#${idx + 1}</span><span class="pkt-badge ${statusCls}">${statusLbl}</span>`;
    const subHtml = words && words.length ? words.slice(0, 5).map(w => esc(w)).join(' · ') + (cnt > 5 ? ` +${cnt - 5}` : '') : '';
    showProfMonolithTip(tipEl, heroEl, ev.clientX, ev.clientY, titleHtml, subHtml);
  };

  canvas.onpointerleave = () => {
    if (hoverIdx !== -1) { hoverIdx = -1; schedulePaint(); }
    hideProfMonolithTip(tipEl);
  };

  canvas.onclick = () => {
    if (hoverIdx < 0 || hoverIdx >= total) return;
    const ch = SANGO_KANJI_CHARS[hoverIdx];
    hideProfMonolithTip(tipEl);
    if (typeof setTab === 'function') setTab('books');
    if (typeof setDictStudioMode === 'function') setDictStudioMode('dict');
    if (typeof syncDictSearchInputs === 'function') {
      syncDictSearchInputs(ch);
    } else {
      const qInp = $('#ds-search-inp');
      if (qInp) qInp.value = ch;
      if (typeof dsQuery !== 'undefined') dsQuery = ch;
    }
    if (typeof runDictStudioSearch === 'function') runDictStudioSearch(true);
  };

  if (profKanjiResizeObs) { try { profKanjiResizeObs.disconnect(); } catch {} }
  if (typeof ResizeObserver !== 'undefined') {
    profKanjiResizeObs = new ResizeObserver(() => schedulePaint());
    profKanjiResizeObs.observe(canvas);
  }
  if (profKanjiThemeObs) { try { profKanjiThemeObs.disconnect(); } catch {} }
  if (typeof MutationObserver !== 'undefined') {
    profKanjiThemeObs = new MutationObserver(() => schedulePaint());
    profKanjiThemeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }
  schedulePaint();
}

function renderProfVocabBubblesHtml(rk, knownN) {
  const effVocab = Math.max(0, Math.round(Number(rk?.effective_vocab ?? rk?.pillars?.vocab?.value ?? knownN) || 0));
  const fullCount = Math.floor(effVocab / 100);
  const partialFrac = (effVocab % 100) / 100;
  const covRounded = Number(rk?.coverage_pct) > 0 ? Math.round(Number(rk.coverage_pct)) : 0;
  const horizonSlots = fullCount < 45 ? 45 : (fullCount < 80 ? 80 : Math.min(140, Math.ceil((fullCount + 8) / 20) * 20));
  const gridCols = horizonSlots <= 45 ? 15 : (horizonSlots <= 80 ? 16 : 20);

  const tierOfBubble = i => {
    if (i < 8) return { col: '#94A3B8', lbl: 'N5 Core', sz: 18 };
    if (i < 20) return { col: '#34D399', lbl: 'N4 Core', sz: 17 };
    if (i < 45) return { col: '#38BDF8', lbl: 'N3 Core', sz: 16 };
    if (i < 80) return { col: '#A78BFA', lbl: 'N2 Core', sz: 14 };
    if (i < 140) return { col: '#FB7185', lbl: 'N1 Core', sz: 12 };
    return { col: '#FBBF24', lbl: 'ぺらぺら', sz: 12 };
  };

  let orbs = '';
  for (let i = 0; i < horizonSlots; i++) {
    const t = tierOfBubble(i);
    const isFull = i < fullCount;
    const isCharging = i === fullCount && partialFrac >= 0.04;
    const isN2Mark = i === 44;
    const cls = isFull ? 'is-full' : (isCharging ? 'is-charge' : 'is-ghost');
    const chargePct = Math.round(partialFrac * 100);
    const tipTitle = `#${i + 1} · ${t.lbl}`;
    const tipSub = isFull
      ? `${(i * 100 + 1).toLocaleString()}–${((i + 1) * 100).toLocaleString()} core · Mastered`
      : isCharging
        ? `${chargePct}/100 toward #${i + 1} (${effVocab.toLocaleString()} core)`
        : (isN2Mark ? '✦ N2 Horizon · 4,500 core' : `${(i * 100 + 1).toLocaleString()}–${((i + 1) * 100).toLocaleString()} core`);
    orbs += `<span class="prof-vb-orb ${cls}${isN2Mark ? ' is-n2-mark' : ''}" style="--vb-c:${t.col};--vb-sz:${t.sz}px${isCharging ? `;--vb-fill:${chargePct}%` : ''}" data-mtip-t="${esc(tipTitle)}" data-mtip-s="${esc(tipSub)}"></span>`;
  }

  return `
    <div class="prof-vocab-field">
      <button type="button" class="prof-vocab-hd" data-seed-act="known" title="Browse all ${knownN.toLocaleString()} known words">
        <span class="prof-vocab-num">${effVocab.toLocaleString()}</span>
        <span class="prof-vocab-lbl">core${covRounded > 0 ? ` · ~${covRounded}% cov` : ''}</span>
        <span class="prof-vocab-cnt">${fullCount}○</span>
      </button>
      <div class="prof-vb-grid" style="--vb-cols:${gridCols}" data-seed-act="known" role="button" tabindex="0" aria-label="${fullCount} core vocabulary bubbles (${effVocab.toLocaleString()} core words)">
        ${orbs}
      </div>
    </div>`;
}

function renderProfGrammarSpineHtml(pub, rk) {
  const gs = pub?.grammar_summary;
  const fallbackTotals = [
    { level: 'N5', settled: 0, reading: 0, total: 82 },
    { level: 'N4', settled: 0, reading: 0, total: 133 },
    { level: 'N3', settled: 0, reading: 0, total: 140 },
    { level: 'N2', settled: 0, reading: 0, total: 142 },
    { level: 'N1', settled: 0, reading: 0, total: 237 },
  ];
  const levels = (gs && Array.isArray(gs.levels) && gs.levels.length) ? gs.levels : fallbackTotals;
  const gSettled = Number(gs?.total ? gs.settled : (rk?.grammar_settled ?? rk?.pillars?.grammar?.settled ?? 0));
  const gTotal = Number(gs?.total || rk?.grammar_total || rk?.pillars?.grammar?.total || 734);
  const gReading = Number(gs?.total ? gs.reading : (rk?.grammar_reading ?? rk?.pillars?.grammar?.reading ?? 0));
  const gramLvl = Number(rk?.pillars?.grammar?.level || 0);

  const cellsHtml = levels.map((lv, idx) => {
    const tot = Math.max(1, Number(lv.total) || 1);
    const set = Math.max(0, Number(lv.settled) || 0);
    const rd = Math.max(0, Number(lv.reading) || 0);
    const vPct = Math.min(100, Math.round((set * 100) / tot));
    const rPct = Math.min(100 - vPct, Math.round((rd * 100) / tot));
    const floorPct = Math.max(vPct, Math.min(100, Math.round(Math.max(0, Math.min(1, gramLvl - idx)) * 100)));
    const tipTitle = `${lv.level} Grammar Charge`;
    const tipSub = `${set}/${tot} settled (${vPct}%)${rd > 0 ? ` · ${rd} active` : ''}${floorPct > vPct ? ` · ~${floorPct}% immersion floor` : ''}`;
    return `
      <div class="prof-gc-cell" data-mtip-t="${esc(tipTitle)}" data-mtip-s="${esc(tipSub)}">
        <div class="prof-gc-meta">
          <span class="prof-gc-lv${vPct > 0 || floorPct >= 20 ? ' is-lit' : ''}">${esc(lv.level)}</span>
          <span class="prof-gc-num">${set}/${tot}</span>
        </div>
        <div class="prof-gc-track">
          ${floorPct > 0 ? `<span class="prof-gc-floor" style="width:${floorPct}%"></span>` : ''}
          ${vPct > 0 ? `<span class="prof-gc-core" style="width:${vPct}%"></span>` : ''}
          ${rPct > 0 ? `<span class="prof-gc-read" style="left:${vPct}%;width:${Math.max(2, rPct)}%"></span>` : ''}
        </div>
      </div>`;
  }).join('');

  return `
    <div class="prof-gram-spine" data-pillar-open="grammar" role="button" tabindex="0" aria-label="Open Grammar Cinema — ${gSettled} of ${gTotal} grammar points settled">
      <div class="prof-gram-spine-hd">
        <span class="prof-gram-spine-l">
          <i class="prof-gram-dot"></i>
          <span class="prof-gram-k">Grammar</span>
          <strong class="prof-gram-v">${gSettled} / ${gTotal}</strong>
          ${gReading > 0 ? `<span class="prof-gram-act">${gReading} active</span>` : ''}
        </span>
        <span class="prof-gram-go">Cinema ↗</span>
      </div>
      <div class="prof-gc-rail">
        ${cellsHtml}
      </div>
    </div>`;
}

function syncProfileRingDrawers(pub, rkArg = null) {
  const dIn = $('#prof-drawer-input');
  const dAb = $('#prof-drawer-absorption');
  const dRe = $('#prof-drawer-retention');
  const isPeer = !!viewingProfileId;
  if (dIn) dIn.hidden = profActiveRing !== 'input';
  if (dRe) dRe.hidden = profActiveRing !== 'retention';
  if (dAb) dAb.hidden = isPeer;
  if ($('#prof-grammar-drawer')) $('#prof-grammar-drawer').hidden = true;

  if (!isPeer && typeof renderVocabRankCard === 'function') {
    rankMapExpanded = true;
    renderVocabRankCard();
  }
}

function getProfileHistorySource(pub) {
  const isMe = !viewingProfileId && (!pub || pub.is_me);
  const src = isMe && Array.isArray(state.history) && state.history.length
    ? state.history
    : (Array.isArray(pub?.history) ? pub.history : []);
  return src;
}

function renderLivingTimelineSeed(pub) {
  const root = $('#prof-seed-root');
  if (!root) return;
  const me = state.active_account;
  const isPeer = !!viewingProfileId;
  const acc = isPeer ? (pub?.account || (state.accounts || []).find(a => a.id === viewingProfileId) || me) : (me || pub?.account);
  if (!acc) return;

  const knownN = isPeer ? Number(pub?.stats?.known_count || 0) : (typeof vocab !== 'undefined' ? vocab.known.size : Number(pub?.stats?.known_count || 0));
  if (!isPeer && pub?.rank && state?.active_account) {
    syncAccountRankMirror(state.active_account.id, pub.rank);
  }
  const rk = resolveProfileRank(pub, acc, knownN);
  const st = pub?.stats || state.stats || {};
  const gr = pub?.grade || { score: 0, grade: 'C', color: '#F59E0B', label: '', breakdown: {} };
  const bd = gr.breakdown || {};
  const gs = pub?.grammar_summary || { total: 0, settled: 0, reading: 0, levels: [] };
  const dailyReviews = pub?.daily_reviews || {};
  const allHist = getProfileHistorySource(pub);

  // Build local-day buckets for Timeline (7d / 30d / All-Time 26w)
  const todayDt = new Date();
  todayDt.setHours(0, 0, 0, 0);
  const dayAgg = new Map();
  for (const h of allHist) {
    const ymd = localYmdFromIso(h.started_at);
    if (!ymd) continue;
    let rec = dayAgg.get(ymd);
    if (!rec) { rec = { anime: 0, yt: 0, words: 0, lookups: 0, sessions: 0 }; dayAgg.set(ymd, rec); }
    const sec = Math.max(0, Number(h.duration_secs) || 0);
    if (isHistoryEntryYt(h)) rec.yt += sec;
    else rec.anime += sec;
    rec.words += Number(h.words_marked_known || 0);
    rec.lookups += Number(h.words_looked_up || 0);
    rec.sessions += 1;
  }

  let bars = [];
  let rangeStartYmd = '';
  if (profTimelineRange === '7d' || profTimelineRange === '30d') {
    const nDays = profTimelineRange === '7d' ? 7 : 30;
    for (let i = nDays - 1; i >= 0; i--) {
      const d = new Date(todayDt.getTime() - i * 86400000);
      const ymd = localYmdFromDate(d);
      if (i === nDays - 1) rangeStartYmd = ymd;
      const rec = dayAgg.get(ymd) || { anime: 0, yt: 0, words: 0, lookups: 0, sessions: 0 };
      const rev = Number(dailyReviews[ymd] || 0);
      const lbl = nDays === 7
        ? d.toLocaleDateString(undefined, { weekday: 'short' })
        : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      bars.push({
        key: ymd,
        isDay: true,
        label: lbl,
        fullDate: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        anime: rec.anime,
        yt: rec.yt,
        total: rec.anime + rec.yt,
        reviews: rev,
        words: rec.words,
        lookups: rec.lookups,
      });
    }
  } else {
    // 'all': 20 weekly buckets ending this week
    const nWeeks = 20;
    for (let w = nWeeks - 1; w >= 0; w--) {
      let anime = 0, yt = 0, reviews = 0, words = 0, lookups = 0;
      const endD = new Date(todayDt.getTime() - w * 7 * 86400000);
      const startD = new Date(endD.getTime() - 6 * 86400000);
      for (let j = 0; j < 7; j++) {
        const d = new Date(startD.getTime() + j * 86400000);
        const ymd = localYmdFromDate(d);
        const rec = dayAgg.get(ymd);
        if (rec) { anime += rec.anime; yt += rec.yt; words += rec.words; lookups += rec.lookups; }
        reviews += Number(dailyReviews[ymd] || 0);
      }
      const key = `${localYmdFromDate(startD)}..${localYmdFromDate(endD)}`;
      bars.push({
        key,
        isDay: false,
        startYmd: localYmdFromDate(startD),
        endYmd: localYmdFromDate(endD),
        label: startD.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        fullDate: `${startD.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${endD.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
        anime, yt, total: anime + yt, reviews, words, lookups,
      });
    }
  }

  // Compute slice summary for currently selected day OR active window
  const sliceHist = allHist.filter(h => {
    const ymd = localYmdFromIso(h.started_at);
    if (profSelectedDay) {
      if (profSelectedDay.includes('..')) {
        const [a, b] = profSelectedDay.split('..');
        return ymd >= a && ymd <= b;
      }
      return ymd === profSelectedDay;
    }
    if (profTimelineRange === 'all') return true;
    return ymd >= rangeStartYmd;
  });
  let sliceSecs = 0, sliceWords = 0, sliceLookups = 0;
  const sliceTitles = new Set();
  for (const h of sliceHist) {
    sliceSecs += Math.max(0, Number(h.duration_secs) || 0);
    sliceWords += Number(h.words_marked_known || 0);
    sliceLookups += Number(h.words_looked_up || 0);
    sliceTitles.add(isHistoryEntryYt(h) ? `yt:${h.anime_title || h.episode_id}` : `a:${h.anime_id}`);
  }
  let sliceReviews = 0;
  for (const b of bars) {
    if (!profSelectedDay || b.key === profSelectedDay) sliceReviews += b.reviews;
  }

  const weekSecs = Number(st.week_secs || 0);
  const hasAnki = !!bd.has_anki_data;

  const maxBarSec = Math.max(300, ...bars.map(b => b.total));
  const maxBarRev = Math.max(10, ...bars.map(b => b.reviews));

  const peers = (state.accounts || []).filter(a => a.id !== (me?.id || ''));
  const peerChipsHtml = !isPeer && peers.length ? `
    <div class="prof-seed-peers" title="Inspect friend profile & compare">
      ${peers.slice(0, 5).map(p => {
        const prk = resolveProfileRank(profPublicCache.get(p.id)?.data, p, p.known_count || 0);
        return `
        <button type="button" class="prof-seed-peer-orb" data-seed-peer="${esc(p.id)}" title="${esc(p.display_name || p.username)} (${esc(prk.full_title)})">
          ${renderCompareAvatarHtml(p, 'prof-seed-peer-av')}
        </button>`;
      }).join('')}
    </div>` : '';

  const selBarObj = profSelectedDay ? bars.find(b => b.key === profSelectedDay) : null;
  const sliceLabel = selBarObj
    ? selBarObj.fullDate
    : (profTimelineRange === '7d' ? 'Last 7 days' : profTimelineRange === '30d' ? 'Last 30 days' : 'All time');

  const rkSunset = fmtRankRoman(rk.full_title || rk.jp);
  const rkNext = fmtRankRoman(rk.next_label || '');
  const hasPillars = !!rk.pillars;
  const isSummit = hasPillars ? (Number(rk.tier || 0) >= 6 && Number(rk.to_next || 0) === 0) : (Number(rk.to_next || 0) <= 0);
  const kanjiKnownN = Number(st.kanji_known || rk.kanji_raw || 0);
  const gramTotalN = Number(gs.total || rk.grammar_total || 0);
  const gramSettledN = Number(gs.total ? gs.settled : (rk.grammar_settled || 0));
  const covRounded = Number(rk.coverage_pct) > 0 ? Math.round(Number(rk.coverage_pct)) : 0;

  const sunsetTip = hasPillars
    ? [
        `${rkSunset}${isSummit ? ' (Summit)' : (rkNext ? ` (${Number(rk.pct || 0)}% → ${rkNext})` : '')}`,
        covRounded > 0 ? `Core ~${covRounded}% cov` : '',
        `${kanjiKnownN.toLocaleString()}字`,
        gramTotalN > 0 ? `${gramSettledN}/${gramTotalN} grammar` : '',
        `Weekly ${gr.grade || 'C'} (${gr.score || 0})`,
      ].filter(Boolean).join(' · ')
    : `Japanese Rank ${rkSunset} · Weekly Standing (${gr.score || 0} pts)`;

  const kanjiWordsSrc = isPeer ? (pub?.known_words || []) : (typeof vocab !== 'undefined' ? vocab.known : (pub?.known_words || []));
  const kanjiCacheKey = `${acc.id || 'me'}:${knownN}`;
  const kanjiIdx = buildProfKanjiIndex(kanjiWordsSrc, kanjiCacheKey);
  const kanjiKnownDisp = Math.max(kanjiKnownN, kanjiIdx.rawCount);
  const kanjiSolidDisp = kanjiIdx.reinforcedCount || Number(rk?.kanji_effective || 0);
  const joyoPct = Math.min(100, Math.round((kanjiKnownDisp * 100) / 2136));
  const vocabBubblesHtml = renderProfVocabBubblesHtml(rk, knownN);
  const gramSpineHtml = renderProfGrammarSpineHtml(pub, rk);

  const monolithBannerHtml = `
    <header class="prof-orbital-hero prof-monolith-hero${isPeer ? ' is-peer-monolith' : ''}" style="--rk-c:${esc(rk.color || '#38BDF8')};--gr-c:${esc(gr.color || '#F59E0B')}">
      <div class="prof-monolith-stage">
        <canvas class="prof-kanji-canvas" id="prof-kanji-canvas" aria-label="${kanjiKnownDisp.toLocaleString()} of 2,136 Japanese kanji mastered"></canvas>
        <div class="prof-kanji-tip" id="prof-kanji-tip" hidden></div>
        ${!isPeer ? `
        <div class="prof-orbital-utils">
          ${peerChipsHtml}
          <button type="button" class="prof-seed-act" data-seed-act="known" title="Browse Known Words">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
            <span>${knownN.toLocaleString()}</span>
          </button>
          <button type="button" class="prof-seed-act" data-seed-act="edit" title="Edit Profile">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>
          </button>
        </div>` : ''}
        <div class="prof-monolith-fg">
          <div class="prof-monolith-left">
            ${!isPeer ? `
            <div class="prof-orbital-sunset" title="${esc(sunsetTip)}">
              <span class="prof-sunset-rk">${esc(rkSunset)}</span>
              <span class="prof-sunset-dot">·</span>
              <span class="prof-sunset-gr">${esc(gr.grade || 'C')}<small>${gr.score != null ? gr.score : ''}</small></span>
            </div>` : ''}
            <div class="prof-orbit-core">
              <div class="prof-orbital-top">
                ${!isPeer ? `<div class="prof-seed-av-wrap prof-orbital-av">${renderCompareAvatarHtml(acc, 'prof-seed-av')}</div>` : ''}
                <div class="prof-orbital-id">
                  ${!isPeer ? `
                  <div class="prof-seed-name-row">
                    <h1 class="prof-seed-name">${esc(acc.display_name || acc.username)}</h1>
                    <span class="prof-seed-rk-meta">${isSummit ? 'Summit' : `${Number(rk.pct || 0)}% → <b>${esc(rkNext)}</b>`}</span>
                  </div>` : ''}
                  <div class="prof-kanji-hero-row">
                    <span class="prof-kanji-hero-num">${kanjiKnownDisp.toLocaleString()}<small>字</small></span>
                    <span class="prof-kanji-hero-meta">/ 2,136 · ${joyoPct}% · ${kanjiSolidDisp.toLocaleString()} solid</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div class="prof-monolith-right">
            ${vocabBubblesHtml}
          </div>
        </div>
      </div>
      ${gramSpineHtml}
    </header>`;

  root.innerHTML = monolithBannerHtml;

  const actRoot = $('#prof-activity-root');
  if (actRoot) {
    actRoot.innerHTML = `
    <section class="prof-timeline-card prof-activity-strip">
      <div class="prof-tl-zone">
        <div class="prof-tl-head">
          <div class="prof-tl-summary">
            <span class="prof-tl-slice-lbl">${esc(sliceLabel)}</span>
            <span class="prof-tl-slice-nums">
              <b>${fmtHoursShort(sliceSecs)}</b>
              ${sliceTitles.size ? `· ${sliceTitles.size} title${sliceTitles.size === 1 ? '' : 's'}` : ''}
              ${sliceWords > 0 ? `· +${sliceWords}語` : ''}
              ${sliceReviews > 0 ? `· ${sliceReviews} reps` : ''}
            </span>
            ${profSelectedDay ? `<button type="button" class="prof-tl-clear" data-tl-clear="1" title="Clear day filter">✕</button>` : ''}
          </div>
          <div class="prof-tl-right">
            <div class="prof-act-toggles">
              <button type="button" class="prof-act-pill${profActiveRing === 'input' ? ' on' : ''}" data-seed-ring="input" title="${fmtHoursShort(st.total_secs || 0)} total · Open 6-month heatmap">
                <i style="background:#FB7185"></i>${fmtHoursShort(weekSecs)} · ${Number(st.streak_days || 0)}d <span>▾</span>
              </button>
              <button type="button" class="prof-act-pill${profActiveRing === 'retention' ? ' on' : ''}" data-seed-ring="retention" title="Weekly Immersion Grade breakdown">
                <i style="background:#34D399"></i>${hasAnki ? `${Math.round(bd.retention_pct || 0)}% R` : `${esc(gr.grade || 'C')} ${gr.score || 0}`} · ${Number(st.cards_count || 0)} cards <span>▾</span>
              </button>
            </div>
            <div class="prof-tl-ranges" role="tablist" aria-label="Timeline range">
              <button type="button" class="prof-tl-rbtn${profTimelineRange === '7d' ? ' on' : ''}" data-tl-range="7d">7d</button>
              <button type="button" class="prof-tl-rbtn${profTimelineRange === '30d' ? ' on' : ''}" data-tl-range="30d">30d</button>
              <button type="button" class="prof-tl-rbtn${profTimelineRange === 'all' ? ' on' : ''}" data-tl-range="all">All</button>
            </div>
          </div>
        </div>
        <div class="prof-tl-bars range-${profTimelineRange}">
          ${bars.map((b, idx) => {
            const totalPct = b.total > 0 ? Math.max(8, Math.round((b.total / maxBarSec) * 100)) : 0;
            const animePct = b.total > 0 ? Math.round((b.anime / b.total) * totalPct) : 0;
            const ytPct = Math.max(0, totalPct - animePct);
            const revPip = b.reviews > 0 ? Math.max(4, Math.min(18, Math.round((b.reviews / maxBarRev) * 16))) : 0;
            const isSel = profSelectedDay === b.key;
            const showTick = profTimelineRange === '7d' || idx === 0 || idx === bars.length - 1 || idx === Math.floor(bars.length / 2);
            const tip = `${b.fullDate} · ${fmtHoursShort(b.total)}${b.anime ? ` (${fmtHoursShort(b.anime)} Anime)` : ''}${b.yt ? ` (${fmtHoursShort(b.yt)} Tube)` : ''}${b.reviews ? ` · ${b.reviews} reps` : ''}${b.words ? ` · +${b.words}語` : ''}`;
            return `
              <button type="button" class="prof-tl-col${isSel ? ' is-sel' : ''}${b.total === 0 && b.reviews === 0 ? ' is-empty' : ''}" data-tl-day="${esc(b.key)}" title="${esc(tip)}">
                <span class="prof-tl-stack">
                  ${revPip ? `<span class="prof-tl-seg seg-rev" style="height:${revPip}%"></span>` : ''}
                  ${ytPct ? `<span class="prof-tl-seg seg-yt" style="height:${ytPct}%"></span>` : ''}
                  ${animePct ? `<span class="prof-tl-seg seg-anime" style="height:${animePct}%"></span>` : ''}
                </span>
                <span class="prof-tl-lbl">${showTick ? esc(b.label) : ''}</span>
              </button>`;
          }).join('')}
        </div>
        <div class="prof-tl-legend">
          <span><i style="background:#FB7185"></i>Anime</span>
          <span><i style="background:#38BDF8"></i>Tube</span>
          <span><i style="background:#34D399"></i>Reps</span>
        </div>
      </div>
    </section>`;
  }

  // Mount live HiDPI 2,136 Kanji Canvas + crisp hover tooltips for bubbles & grammar cells
  const heroStage = root.querySelector('.prof-monolith-hero');
  const kCanvas = $('#prof-kanji-canvas');
  const kTip = $('#prof-kanji-tip');
  if (kCanvas && heroStage) {
    mountProfKanjiCanvas(kCanvas, kanjiIdx, heroStage, kTip);
  }
  if (heroStage && kTip) {
    heroStage.querySelectorAll('[data-mtip-t]').forEach(el => {
      el.addEventListener('pointerenter', ev => {
        showProfMonolithTip(kTip, heroStage, ev.clientX, ev.clientY, `<span>${esc(el.dataset.mtipT || '')}</span>`, esc(el.dataset.mtipS || ''));
      });
      el.addEventListener('pointermove', ev => {
        showProfMonolithTip(kTip, heroStage, ev.clientX, ev.clientY, `<span>${esc(el.dataset.mtipT || '')}</span>`, esc(el.dataset.mtipS || ''));
      });
      el.addEventListener('pointerleave', () => hideProfMonolithTip(kTip));
    });
  }

  syncProfileRingDrawers(pub, rk);
  renderIconicLedger(pub, sliceHist, sliceReviews);
  syncPeerLensVisibility();
  if (!isPeer && typeof startCompareOrbits === 'function') startCompareOrbits();
  if (!isPeer && me?.id) {
    const cEntry = profPublicCache.get(me.id);
    if (cEntry && cEntry.sig !== getMyProfileCacheSig() && !profPublicInFlight.has(me.id)) {
      fetchPublicProfileData(me.id, true).then(fresh => {
        if (!fresh || fresh === cEntry.data || viewingProfileId || (state.active_account?.id || '') !== me.id) return;
        if (curTab === 'profile' && profFold === 'stats') {
          renderProfileBento(fresh);
          syncProfileDeepPanes(fresh);
        }
      });
    }
  }
}

function renderIconicLedger(pub, sliceHist = null, sliceReviews = 0) {
  const root = $('#prof-ledger-root');
  if (!root) return;
  const isMe = !viewingProfileId && (!pub || pub.is_me);
  const allHist = sliceHist || getProfileHistorySource(pub);
  const cardCounts = (pub && pub.anki_card_counts) ? pub.anki_card_counts : (state.anki_card_counts || {});
  const progressMap = isMe ? (state.progress || {}) : {};
  const q = (profLedgerQuery || '').trim().toLowerCase();
  const gr = pub?.grade || {};
  const bd = gr.breakdown || {};
  const gs = pub?.grammar_summary || { total: 0, settled: 0, reading: 0, levels: [] };

  // Filter raw sessions by modality & search
  const filtered = allHist.filter(h => {
    const isYt = isHistoryEntryYt(h);
    if (profLedgerFilter === 'anime' && isYt) return false;
    if (profLedgerFilter === 'yt' && !isYt) return false;
    if (profLedgerFilter === 'study') return false;
    if (q) {
      const hay = `${h.anime_title || ''} ${h.episode_title || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Build grouped iconic rows (By Title/Modality OR By Day)
  let bodyHtml = '';

  const buildShowGroups = (rows, keyPrefix = '') => {
    const map = new Map();
    for (const h of rows) {
      const isYt = isHistoryEntryYt(h);
      const cleanCh = String(h.anime_title || '').replace(/^YT\s*·\s*/i, '').trim();
      const genericCh = !cleanCh || /^youtube$/i.test(cleanCh);
      const gKey = isYt
        ? `${keyPrefix}yt:${genericCh ? h.episode_id : cleanCh}`
        : `${keyPrefix}anime:${h.anime_id}`;
      let g = map.get(gKey);
      if (!g) {
        const libA = !isYt && typeof getAnime === 'function' ? getAnime(h.anime_id) : null;
        const art = isYt
          ? `https://i.ytimg.com/vi/${encodeURIComponent(h.episode_id)}/hqdefault.jpg`
          : (libA?.has_cover && typeof coverUrl === 'function' ? coverUrl(libA) : (h.episode_id ? `/api/thumb/${encodeURIComponent(h.anime_id)}/${encodeURIComponent(h.episode_id)}` : ''));
        const epsTotal = libA?.episodes?.length || 0;
        let epsDone = 0;
        if (!isYt && epsTotal && progressMap) {
          for (const ep of libA.episodes) {
            const pr = progressMap[`${h.anime_id}/${ep.id}`];
            if (pr && pr.completions > 0) epsDone++;
          }
        }
        g = {
          key: gKey,
          kind: isYt ? 'yt' : 'anime',
          aid: h.anime_id,
          title: isYt ? (genericCh ? (h.episode_title || 'YouTube Video') : cleanCh) : (libA?.title || h.anime_title || h.anime_id),
          mediaType: isYt ? 'TUBE' : String(libA?.media_type || 'ANIME').toUpperCase(),
          art,
          secs: 0,
          words: 0,
          lookups: 0,
          cards: isYt ? Number(cardCounts[h.episode_id] || 0) : Number(cardCounts[h.anime_id] || 0),
          epsTotal,
          epsDone,
          epIds: new Set(),
          items: [],
          lastAt: h.started_at || '',
        };
        map.set(gKey, g);
      } else if (isYt) {
        const extraC = Number(cardCounts[h.episode_id] || 0);
        if (!g.epIds.has(h.episode_id)) g.cards += extraC;
      }
      g.secs += Math.max(0, Number(h.duration_secs) || 0);
      g.words += Number(h.words_marked_known || 0);
      g.lookups += Number(h.words_looked_up || 0);
      if (h.episode_id) g.epIds.add(h.episode_id);
      if (h.started_at && h.started_at > g.lastAt) g.lastAt = h.started_at;
      g.items.push(h);
    }
    const arr = [...map.values()].sort((a, b) => b.secs - a.secs);
    const maxSecs = Math.max(1, arr[0]?.secs || 1);
    return arr.map(g => {
      const exp = profExpandedGroups.has(g.key);
      const pct = Math.max(4, Math.round((g.secs / maxSecs) * 100));
      const subParts = [
        `${g.items.length} session${g.items.length === 1 ? '' : 's'}`,
        g.kind === 'anime' && g.epsTotal > 0 ? `${g.epsDone}/${g.epsTotal} eps` : `${g.epIds.size} ${g.kind === 'yt' ? 'vid' : 'ep'}${g.epIds.size === 1 ? '' : 's'}`
      ];
      return `
        <div class="prof-lg-row${exp ? ' is-open' : ''} kind-${g.kind}" data-lg-key="${esc(g.key)}">
          <div class="prof-lg-main" data-lg-toggle="${esc(g.key)}" role="button" tabindex="0">
            <div class="prof-lg-art ${g.kind === 'yt' ? 'is-yt' : ''}">
              ${g.art ? `<img src="${esc(g.art)}" alt="" loading="lazy" onerror="this.style.display='none'">` : `<span class="prof-lg-art-fb">${g.kind === 'yt' ? '▶' : '巻'}</span>`}
            </div>
            <div class="prof-lg-info">
              <div class="prof-lg-title-row">
                <span class="prof-lg-title">${esc(g.title)}</span>
                <span class="prof-lg-tag tag-${g.kind}">${esc(g.mediaType)}</span>
              </div>
              <div class="prof-lg-sub">
                <span>${esc(subParts.join(' · '))}</span>
                ${g.words > 0 ? `<span class="prof-lg-chip chip-w">+${g.words}語</span>` : ''}
                ${g.cards > 0 ? `<span class="prof-lg-chip chip-c">${g.cards} cards</span>` : ''}
                ${g.lookups > 0 ? `<span class="prof-lg-chip chip-l">${g.lookups} lookups</span>` : ''}
              </div>
              <div class="prof-lg-meter"><span style="width:${pct}%"></span></div>
            </div>
            <div class="prof-lg-right">
              <span class="prof-lg-dur">${fmtHoursShort(g.secs)}</span>
              <span class="prof-lg-chev">▸</span>
            </div>
          </div>
          ${exp ? `
            <div class="prof-lg-children">
              ${g.items.slice(0, 20).map(h => {
                const tStr = h.started_at ? new Date(h.started_at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
                const kw = Array.isArray(h.known_words) ? h.known_words.slice(0, 6) : [];
                const lw = Array.isArray(h.looked_up_words) ? h.looked_up_words.slice(0, 6) : [];
                const pw = Array.isArray(h.party_with) ? h.party_with.filter(Boolean) : [];
                return `
                  <div class="prof-lg-subrow">
                    <div class="prof-lg-sub-l">
                      <span class="prof-lg-ep">${esc(h.episode_title || h.episode_id)}</span>
                      <span class="prof-lg-ts">${esc(tStr)}${pw.length ? ` <span class="prof-lg-party" title="Couch Party with ${esc(pw.join(', '))}">w/ ${esc(pw.join(', '))}</span>` : ''}</span>
                      ${kw.length || lw.length ? `
                        <div class="prof-lg-words">
                          ${kw.map(w => `<span class="prof-lg-w is-kn">${esc(w)}</span>`).join('')}
                          ${lw.map(w => `<span class="prof-lg-w is-lu">${esc(w)}</span>`).join('')}
                        </div>` : ''}
                    </div>
                    <div class="prof-lg-sub-r">
                      <span class="prof-lg-subdur">${fmtClock(h.duration_secs)}</span>
                      <button type="button" class="prof-lg-play" data-lg-open="${g.kind}" data-lg-aid="${esc(h.anime_id)}" data-lg-eid="${esc(h.episode_id)}" data-lg-title="${esc(h.episode_title || '')}" data-lg-ch="${esc(String(h.anime_title || '').replace(/^YT\s*·\s*/i, ''))}" title="Resume">▶</button>
                    </div>
                  </div>`;
              }).join('')}
            </div>` : ''}
        </div>`;
    }).join('');
  };

  if (profLedgerFilter !== 'study') {
    if (profLedgerMode === 'day') {
      const byDay = new Map();
      const todayYmd = localYmdFromDate(new Date());
      const yestYmd = localYmdFromDate(new Date(Date.now() - 86400000));
      for (const h of filtered) {
        const ymd = localYmdFromIso(h.started_at);
        if (!byDay.has(ymd)) {
          const d = new Date(h.started_at);
          const lbl = ymd === todayYmd ? 'Today' : (ymd === yestYmd ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }));
          byDay.set(ymd, { ymd, lbl, secs: 0, words: 0, rows: [] });
        }
        const b = byDay.get(ymd);
        b.secs += Math.max(0, Number(h.duration_secs) || 0);
        b.words += Number(h.words_marked_known || 0);
        b.rows.push(h);
      }
      bodyHtml = [...byDay.values()].map(d => `
        <div class="prof-lg-day-hd">
          <span>${esc(d.lbl)}${d.words > 0 ? ` <small>+${d.words}語</small>` : ''}</span>
          <span class="prof-lg-day-dur">${fmtHoursShort(d.secs)}</span>
        </div>
        ${buildShowGroups(d.rows, `${d.ymd}:`)}
      `).join('');
    } else {
      bodyHtml = buildShowGroups(filtered);
    }
  }

  // Study Modality Iconic Rows (Anki/RWKV Reps + Bayesian Grammar)
  let studyHtml = '';
  if (profLedgerFilter === 'all' || profLedgerFilter === 'study') {
    const showAnki = !q || 'anki reps srs retention rwkv cards'.includes(q);
    const showGram = !q || 'grammar jlpt n5 n4 n3 n2 n1 cinema'.includes(q);
    const rows = [];
    if (showAnki) {
      const rPct = bd.has_anki_data ? `${Math.round(bd.retention_pct || 0)}% R` : 'Anki offline';
      const repsCount = sliceReviews || bd.reviews_7d || 0;
      rows.push(`
        <div class="prof-lg-row kind-study" data-study-jump="retention">
          <div class="prof-lg-main" data-study-act="retention" role="button" tabindex="0">
            <div class="prof-lg-art is-study-anki">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 16.8 6.4 19.7l1.1-6.2L3 9.1l6.2-.9L12 2.5z"/></svg>
            </div>
            <div class="prof-lg-info">
              <div class="prof-lg-title-row">
                <span class="prof-lg-title">Anki · RWKV Memory</span>
                <span class="prof-lg-tag tag-study">SRS</span>
              </div>
              <div class="prof-lg-sub">
                <span>${esc(rPct)}</span>
                ${bd.rwkv_mean_r ? `<span class="prof-lg-chip chip-c">mean R ${Math.round(bd.rwkv_mean_r * 100)}%</span>` : ''}
                ${Number(pub?.stats?.cards_count || 0) > 0 ? `<span class="prof-lg-chip chip-w">${Number(pub.stats.cards_count).toLocaleString()} cards</span>` : ''}
              </div>
            </div>
            <div class="prof-lg-right">
              <span class="prof-lg-dur">${repsCount > 0 ? `${repsCount} reps` : '—'}</span>
              <span class="prof-lg-chev">▾</span>
            </div>
          </div>
        </div>`);
    }
    if (showGram && gs.total > 0) {
      const gPct = Math.round((gs.settled * 100) / Math.max(1, gs.total));
      rows.push(`
        <div class="prof-lg-row kind-grammar" data-study-jump="absorption">
          <div class="prof-lg-main" data-study-act="absorption" role="button" tabindex="0">
            <div class="prof-lg-art is-study-gram">文</div>
            <div class="prof-lg-info">
              <div class="prof-lg-title-row">
                <span class="prof-lg-title">Grammar Mastery</span>
                <span class="prof-lg-tag tag-gram">N5–N1</span>
              </div>
              <div class="prof-lg-sub">
                <span>${gs.settled} / ${gs.total} settled (${gPct}%)</span>
                ${(gs.levels || []).map(lv => `<span class="prof-lg-chip chip-l">${esc(lv.level)} ${lv.settled}/${lv.total}</span>`).join('')}
              </div>
            </div>
            <div class="prof-lg-right">
              <span class="prof-lg-dur">${gPct}%</span>
              <span class="prof-lg-chev">▾</span>
            </div>
          </div>
        </div>`);
    }
    if (rows.length) {
      studyHtml = rows.join('');
    }
  }

  const emptyHtml = (!bodyHtml && !studyHtml)
    ? `<div class="sub-empty-box">${profSelectedDay ? 'No entries on this day.' : (q ? `No matches for “${esc(profLedgerQuery)}”.` : 'No entries yet.')}</div>`
    : '';

  root.innerHTML = `
    <div class="prof-lg-bar">
      <div class="prof-lg-bar-l">
        <div class="prof-lg-seg" role="tablist" aria-label="Group entries by">
          <button type="button" class="prof-lg-seg-btn${profLedgerMode === 'title' ? ' on' : ''}" data-lg-mode="title">By Title</button>
          <button type="button" class="prof-lg-seg-btn${profLedgerMode === 'day' ? ' on' : ''}" data-lg-mode="day">By Day</button>
        </div>
        <div class="prof-lg-filters" role="tablist" aria-label="Modality filter">
          <button type="button" class="prof-lg-fbtn${profLedgerFilter === 'all' ? ' on' : ''}" data-lg-filter="all">All</button>
          <button type="button" class="prof-lg-fbtn${profLedgerFilter === 'anime' ? ' on' : ''}" data-lg-filter="anime">Anime</button>
          <button type="button" class="prof-lg-fbtn${profLedgerFilter === 'yt' ? ' on' : ''}" data-lg-filter="yt">Tube</button>
          <button type="button" class="prof-lg-fbtn${profLedgerFilter === 'study' ? ' on' : ''}" data-lg-filter="study">Study</button>
        </div>
      </div>
      <input id="prof-ledger-search" class="prof-deep-search" type="search" value="${esc(profLedgerQuery)}" placeholder="Filter…" autocomplete="off">
    </div>
    <div class="prof-lg-list">
      ${bodyHtml}
      ${studyHtml}
      ${emptyHtml}
    </div>
  `;
}

function syncProfileDeepPanes(pub) {
  renderLivingTimelineSeed(pub);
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
  const isProfileVis = curTab === 'profile' || (window.SangOS && typeof window.SangOS.isTabVisible === 'function' && window.SangOS.isTabVisible('profile'));
  const lockArena = isArena && isProfileVis;
  const lockDms = isDms && isProfileVis;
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
    const onNotifs = isProfileVis && isNotifs;
    $('#b-notifs').setAttribute('aria-selected', String(onNotifs));
    if ($('#b-acct') && isProfileVis) $('#b-acct').setAttribute('aria-selected', String(!onNotifs));
  }
  if ($('#prof-hero')) $('#prof-hero').hidden = true; // Superseded by compact Living Timeline Rank Spine!
  if ($('#arena-hero')) $('#arena-hero').hidden = !isArena;
  if (!isArena && typeof stopArenaAtmosphere === 'function') stopArenaAtmosphere();
  if ($('#prof-pane-dms')) $('#prof-pane-dms').hidden = !isDms;
  if ($('#prof-pane-notifs')) $('#prof-pane-notifs').hidden = !isNotifs;
  if ($('#home-profile-sec')) $('#home-profile-sec').hidden = !isStats;
  if ($('#prof-pane-stats')) $('#prof-pane-stats').hidden = !isStats;
  if ($('#prof-pane-arena')) $('#prof-pane-arena').hidden = !isArena;
  if ($('#prof-hero-peer-bar')) $('#prof-hero-peer-bar').hidden = !isPeer;
  if ($('#prof-peer-compare-wrap')) $('#prof-peer-compare-wrap').hidden = !isPeer;
  syncPeerLensVisibility();
  renderFriendsRoster();

  // Keep DM & Compare target synced whenever inspecting a peer so Paper Plane -> DMs opens THEIR thread immediately!
  if (isPeer) {
    dmActivePeerId = targetId;
    compareTargetId = targetId;
  }

  // Immediate hero paint from cached public data or live local state so there is zero blank flash
  const cachedPub = profPublicCache.get(targetId)?.data || null;
  if (!isPeer) {
    const rk = resolveProfileRank(cachedPub, me, vocab.known.size);
    const cardsTotal = cachedPub?.stats?.cards_count ?? Object.values(state.anki_card_counts || {}).reduce((a, b) => a + (Number(b) || 0), 0);
    renderProfileHeroContent(me, rk, cachedPub?.grade || null, state.stats || {}, vocab.known.size, vocab.learning.size, cardsTotal);
  } else if (cachedPub) {
    const peerRk = resolveProfileRank(cachedPub, cachedPub.account, cachedPub.stats?.known_count || 0);
    renderProfileHeroContent(cachedPub.account, peerRk, cachedPub.grade, cachedPub.stats, cachedPub.stats?.known_count || 0, cachedPub.stats?.learning_count || 0, cachedPub.stats?.cards_count || 0);
  }

  if (isArena) {
    if (lockArena) ensureArenaScript().then(() => {
      const stillVis = curTab === 'profile' || (window.SangOS && typeof window.SangOS.isTabVisible === 'function' && window.SangOS.isTabVisible('profile'));
      if (stillVis && profFold === 'arena') return loadArenaData(false);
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
      const staleVocab = typeof compareLoadedVocabRev === 'number' && typeof vocabRev === 'number' && compareLoadedVocabRev !== vocabRev;
      if (!alreadyLoadedSamePeer) {
        loadCompareView(targetId, false);
      } else if (staleVocab) {
        loadCompareView(targetId, true);
      }
    }
    fetchPublicProfileData(targetId, false).then(pub => {
      if (!pub) return;
      const curTarget = viewingProfileId || state.active_account?.id || '';
      if (curTarget !== targetId) return;
      if (pub.is_me) {
        if (pub.rank && state?.active_account) syncAccountRankMirror(state.active_account.id, pub.rank);
        const rk = resolveProfileRank(pub, state.active_account || pub.account, vocab.known.size);
        renderProfileHeroContent(state.active_account || pub.account, rk, pub.grade, pub.stats || state.stats || {}, vocab.known.size, vocab.learning.size, pub.stats?.cards_count || 0);
      } else {
        const peerRk = resolveProfileRank(pub, pub.account, pub.stats?.known_count || 0);
        renderProfileHeroContent(pub.account, peerRk, pub.grade, pub.stats, pub.stats?.known_count || 0, pub.stats?.learning_count || 0, pub.stats?.cards_count || 0);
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
// Delegated handlers for Living Timeline Seed (#prof-seed-root), Iconic Ledger (#prof-ledger-root) & Self-Contained DM Friends Rail (#prof-dm-rail)
if ($('#prof-seed-root')) {
  $('#prof-seed-root').addEventListener('click', e => {
    const back = e.target.closest('#prof-seed-back-btn');
    if (back) {
      viewingProfileId = '';
      profSelectedDay = null;
      profActiveRing = null;
      renderMyProfilePane();
      return;
    }
    const animeOrb = e.target.closest('[data-seed-anime]');
    if (animeOrb) {
      const aid = animeOrb.dataset.seedAnime;
      if (aid) {
        selectedAnimeId = aid;
        setTab('anime');
        if (typeof renderAnimeView === 'function') renderAnimeView();
      }
      return;
    }
    const peerBtn = e.target.closest('[data-seed-peer]');
    if (peerBtn) {
      openPeerProfile(peerBtn.dataset.seedPeer);
      return;
    }
    const actBtn = e.target.closest('[data-seed-act]');
    if (actBtn) {
      const a = actBtn.dataset.seedAct;
      if (a === 'edit') {
        openAccountsModal(false);
        if (typeof openCreateAccountEditor === 'function' && state.active_account) {
          openCreateAccountEditor(state.active_account);
        }
      } else if (a === 'known') {
        const tid = viewingProfileId || state.active_account?.id || '';
        if (typeof openKnownWordsExplorer === 'function') openKnownWordsExplorer(tid);
      }
      return;
    }
    const gramOpen = e.target.closest('[data-pillar-open="grammar"]');
    if (gramOpen) {
      if (typeof setTab === 'function') setTab('books');
      if (typeof setDictStudioMode === 'function') setDictStudioMode('grammar');
      return;
    }
    const ringBtn = e.target.closest('[data-seed-ring]');
    if (ringBtn) {
      const r = ringBtn.dataset.seedRing;
      profActiveRing = profActiveRing === r ? null : r;
      const tid = viewingProfileId || state.active_account?.id || '';
      const pub = profPublicCache.get(tid)?.data || null;
      renderLivingTimelineSeed(pub);
      return;
    }
    const rngBtn = e.target.closest('[data-tl-range]');
    if (rngBtn) {
      profTimelineRange = rngBtn.dataset.tlRange || '7d';
      profSelectedDay = null;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const clrBtn = e.target.closest('[data-tl-clear]');
    if (clrBtn) {
      profSelectedDay = null;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const dayBtn = e.target.closest('[data-tl-day]');
    if (dayBtn) {
      const k = dayBtn.dataset.tlDay;
      profSelectedDay = profSelectedDay === k ? null : k;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
    }
  });
}

if ($('#prof-activity-root')) {
  $('#prof-activity-root').addEventListener('click', e => {
    const ringBtn = e.target.closest('[data-seed-ring]');
    if (ringBtn) {
      const r = ringBtn.dataset.seedRing;
      profActiveRing = profActiveRing === r ? null : r;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const rngBtn = e.target.closest('[data-tl-range]');
    if (rngBtn) {
      profTimelineRange = rngBtn.dataset.tlRange || '7d';
      profSelectedDay = null;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const clrBtn = e.target.closest('[data-tl-clear]');
    if (clrBtn) {
      profSelectedDay = null;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const dayBtn = e.target.closest('[data-tl-day]');
    if (dayBtn) {
      const k = dayBtn.dataset.tlDay;
      profSelectedDay = profSelectedDay === k ? null : k;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
    }
  });
}

if ($('#prof-ledger-root')) {
  $('#prof-ledger-root').addEventListener('click', e => {
    const modeBtn = e.target.closest('[data-lg-mode]');
    if (modeBtn) {
      profLedgerMode = modeBtn.dataset.lgMode === 'day' ? 'day' : 'title';
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const filtBtn = e.target.closest('[data-lg-filter]');
    if (filtBtn) {
      profLedgerFilter = filtBtn.dataset.lgFilter || 'all';
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const playBtn = e.target.closest('[data-lg-open]');
    if (playBtn) {
      e.stopPropagation();
      if (playBtn.dataset.lgOpen === 'yt') {
        openYtVideo({ id: playBtn.dataset.lgEid, title: playBtn.dataset.lgTitle || '', channel: playBtn.dataset.lgCh || '' });
      } else if (playBtn.dataset.lgAid) {
        playAnime(playBtn.dataset.lgAid, playBtn.dataset.lgEid || null);
        setTab('subs');
      }
      return;
    }
    const studyBtn = e.target.closest('[data-study-act]');
    if (studyBtn) {
      const targetRing = studyBtn.dataset.studyAct;
      profActiveRing = profActiveRing === targetRing ? null : targetRing;
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      return;
    }
    const tog = e.target.closest('[data-lg-toggle]');
    if (tog) {
      const k = tog.dataset.lgToggle;
      if (profExpandedGroups.has(k)) profExpandedGroups.delete(k);
      else profExpandedGroups.add(k);
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
    }
  });
  $('#prof-ledger-root').addEventListener('input', e => {
    if (e.target && e.target.id === 'prof-ledger-search') {
      profLedgerQuery = e.target.value || '';
      const tid = viewingProfileId || state.active_account?.id || '';
      renderLivingTimelineSeed(profPublicCache.get(tid)?.data || null);
      const nextInp = $('#prof-ledger-search');
      if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(nextInp.value.length, nextInp.value.length); }
    }
  });
}

if ($('#prof-grammar-drawer')) {
  $('#prof-grammar-drawer').addEventListener('click', e => {
    const gramBtn = e.target.closest('[data-pillar-open="grammar"]');
    if (!gramBtn) return;
    if (typeof setTab === 'function') setTab('books');
    if (typeof setDictStudioMode === 'function') setDictStudioMode('grammar');
  });
}

if ($('#prof-dm-rail')) {
  $('#prof-dm-rail').addEventListener('click', e => {
    const inspectBtn = e.target.closest('[data-dm-rail-inspect]');
    if (inspectBtn) {
      e.stopPropagation();
      openPeerProfile(inspectBtn.dataset.dmRailInspect);
      return;
    }
    const row = e.target.closest('[data-dm-rail-peer]');
    if (!row) return;
    const pid = row.dataset.dmRailPeer;
    if (!pid) return;
    dmActivePeerId = pid;
    compareTargetId = pid;
    renderFriendsRoster();
    if (typeof renderDmsView === 'function') renderDmsView();
    if ((dmState?.unread_by_peer?.[pid] || 0) > 0) markDmRead(pid);
  });
}

window.addEventListener('resize', () => {
  if (curTab === 'profile') renderFriendsHub();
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
    if (curTab === 'profile') renderFriendsRoster();
  } catch {}
}

