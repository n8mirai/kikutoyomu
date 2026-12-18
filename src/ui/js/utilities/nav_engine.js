/* ================= NAV & EVENTS ================= */
let lastNonFriendsTab = 'anime';
function isVocabPlaygroundVisible() {
  return false;
}

let appPaletteAcctKey = '';
async function syncAppAmbientPalette(force = false) {
  const me = state.active_account || (state.accounts || [])[0];
  if (!me) return;
  const key = `${me.id}|${me.avatar_url || ''}|${me.background_url || ''}|${me.avatar_color || ''}`;
  const fallback = me.avatar_color || '#F59E0B';
  if (!force && appPaletteAcctKey === key) return;
  appPaletteAcctKey = key;
  document.documentElement.style.setProperty('--app-pfp', fallback);
  try {
    const p = await api('/api/palette');
    if (p && p.pfp) document.documentElement.style.setProperty('--app-pfp', p.pfp);
    if (p && p.pfp2) document.documentElement.style.setProperty('--app-pfp2', p.pfp2);
    if (p && p.bg1) document.documentElement.style.setProperty('--app-bg1', p.bg1);
    if (p && p.bg2) document.documentElement.style.setProperty('--app-bg2', p.bg2);
  } catch {}
}

let savedSubScrollTop = null;
let savedYtScrollTop = null;
let engineUnlocked = false;
let engineIdeView = 'forge'; // 'forge' (primary) | 'engine'

function setEngineIdeView(nextView, opts = {}) {
  // Collapse legacy 3-tab 'atlas' into unified 'forge' (The Glass Floor: Cubicles + Reactive Atlas)
  const view = (nextView === 'forge' || nextView === 'atlas') ? 'forge' : 'engine';
  engineIdeView = view;
  const wb = $('#engine-workbench');
  const sh = $('#seed-head');
  const cli = $('#engine-cli-pane');
  const chat = $('#forge-chat-col');
  const av = $('#engine-atlas-view');
  const fv = $('#engine-forge-view');

  if (wb) wb.hidden = view !== 'engine';
  if (sh) sh.hidden = view !== 'engine';
  if (cli) cli.hidden = view !== 'engine';
  if (chat) chat.hidden = view !== 'forge';
  if (fv) fv.hidden = view !== 'forge';
  if (av) av.hidden = (typeof forgeGraphMode !== 'undefined' ? forgeGraphMode !== 'atlas' : true);

  if (typeof engineAtlasOpen !== 'undefined') {
    engineAtlasOpen = view === 'forge' && (typeof forgeWbTab !== 'undefined' ? forgeWbTab === 'graph' : false) && (typeof forgeGraphMode !== 'undefined' ? forgeGraphMode === 'atlas' : false);
  }

  $$('#engine-ide-bar [data-ide-view]').forEach(btn => {
    const on = btn.dataset.ideView === view;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-selected', String(on));
  });

  const onSeed = curTab === 'seed' || !!($('#v-seed') && !$('#v-seed').hidden);
  document.body.classList.toggle('ide-engine-view', onSeed && view === 'engine');
  document.body.classList.toggle('ide-atlas-view', onSeed && view === 'forge');
  document.body.classList.toggle('ide-forge-view', onSeed && view === 'forge');

  if (view !== 'forge' && typeof eaCloseCodeLens === 'function') {
    eaCloseCodeLens(false);
  }
  if (view === 'forge' && !opts.skipAtlasLoad) {
    if (typeof engineAtlasData !== 'undefined' && engineAtlasData && typeof renderEngineAtlas === 'function') {
      requestAnimationFrame(() => renderEngineAtlas(true));
    }
    if (typeof engineAtlasLoading !== 'undefined' && !engineAtlasLoading && typeof loadEngineAtlas === 'function') {
      loadEngineAtlas(false);
    }
  }
  if (typeof syncEngineForgeLifecycle === 'function') {
    syncEngineForgeLifecycle(view === 'forge');
  }
  if (view === 'forge' && typeof forgeScheduleArcs === 'function') {
    forgeScheduleArcs();
  }
}
function setTab(t) {
  if (t === 'vocab') t = 'profile';
  if (t === 'compare') {
    if (typeof profFold !== 'undefined') profFold = window._openSocialFold || 'dms';
    window._openSocialFold = '';
    t = 'profile';
  }
  if (t === 'seed' && !engineUnlocked) {
    if (typeof openEnginePinStage === 'function') {
      openEnginePinStage(() => setTab('seed'));
    }
    return;
  }
  if (t !== 'subs' && t !== 'yt-play') {
    if (typeof mobileAutoFsActive !== 'undefined') { mobileAutoFsActive = false; mobileFsManualExitLandscape = false; }
    if (typeof exitAnyFullscreen === 'function' && getActiveFsEl()) exitAnyFullscreen();
  }
  if (typeof dismissAllMobileSheets === 'function') dismissAllMobileSheets(false);
  else {
    if (typeof closeSubGearPop === 'function') closeSubGearPop();
    if (typeof closeSubEpPop === 'function') closeSubEpPop();
    if (popOpen) closeDictPop(false);
    if (typeof syncMobileBackdrop === 'function') syncMobileBackdrop();
  }
  if (modeTransitioning) {
    modeAnimGen++;
    modeTransitioning = false;
  }
  if (curTab === 'subs' && t !== 'subs') {
    const sc = $('#sub-scroll');
    if (sc) savedSubScrollTop = sc.scrollTop;
    cardReturnTab = 'subs';
  } else if (curTab === 'yt-play' && t !== 'yt-play') {
    cardReturnTab = 'yt-play';
    saveYtProgress(false, false);
  }
  if (t !== 'subs' && t !== 'wordmap' && t !== 'yt-play') lastNonSubTab = t;
  if (t !== 'compare' && t !== 'subs' && t !== 'wordmap' && t !== 'yt-play') lastNonFriendsTab = t;
  // Never wipe Anime when visiting ImmersionTube (or vice versa) — pause cleanly in standby so returning resumes at the exact frame!
  if (t === 'yt-play') {
    if (currentTrack) pauseLocalMediaForSwitch();
    if (ytCurrentVideo) activeMediaSource = 'yt';
  } else if (t === 'subs') {
    if (ytCurrentVideo) pauseYtMediaForSwitch();
    if (currentTrack) activeMediaSource = 'local';
  } else if (t === 'yt' && activeMediaSource === 'local' && !localAudioOnly) {
    const keepLive = window.SangOS && typeof window.SangOS.shouldPreservePlayback === 'function' && window.SangOS.shouldPreservePlayback(t);
    if (!keepLive) pauseLocalMediaForSwitch();
  } else if (t === 'anime' && activeMediaSource === 'yt' && !ytAudioOnly) {
    const keepLive = window.SangOS && typeof window.SangOS.shouldPreservePlayback === 'function' && window.SangOS.shouldPreservePlayback(t);
    if (!keepLive) pauseYtMediaForSwitch();
  } else if (t === 'cards') {
    const keepLive = window.SangOS && typeof window.SangOS.shouldPreservePlayback === 'function' && window.SangOS.shouldPreservePlayback(t);
    if (!keepLive) {
      if (activeMediaSource === 'local' && !localAudioOnly && currentTrack) pauseLocalMediaForSwitch();
      if (activeMediaSource === 'yt' && !ytAudioOnly && ytCurrentVideo) pauseYtMediaForSwitch();
    }
  }
  if (typeof closeDmSharePop === 'function') closeDmSharePop(false);
  if (typeof closePartyPop === 'function') closePartyPop();
  const prevTab = curTab;
  const watchHubs = new Set(['anime', 'yt', 'anki']);
  const doUkabuShizumu = prevTab !== t && watchHubs.has(prevTab) && watchHubs.has(t);
  const myUkabuGen = (window._ukabuTabGen = (window._ukabuTabGen || 0) + 1);
  // Cancel any in-flight animations on #v-anime / #v-yt / #v-anki & their hub bodies immediately
  ['#v-anime', '#v-yt', '#v-anki', '#anime-hub-body', '#yt-hub-body', '#anki-hub-body'].forEach(sel => {
    const el = $(sel);
    if (!el) return;
    el.getAnimations().forEach(a => a.cancel());
    el.style.opacity = '';
    el.style.transform = '';
    el.style.filter = '';
  });
  ['#v-anime', '#v-yt', '#v-anki'].forEach(sel => {
    const el = $(sel);
    if (el) el.classList.remove('no-pane-anim');
  });

  const applyTabVisibility = () => {
    curTab = t;
    if (t === 'anime' || t === 'subs') window.lastWatchHub = 'anime';
    else if (t === 'yt' || t === 'yt-play') window.lastWatchHub = 'yt';
    else if (t === 'anki') window.lastWatchHub = 'anki';
    document.body.classList.toggle('ai-mode', t === 'ai');
    document.body.classList.toggle('friends-mode', t === 'compare');
    document.body.classList.toggle('cards-mode', t === 'cards');
    document.body.classList.toggle('dict-mode', t === 'books');
    document.body.classList.toggle('seed-mode', t === 'seed');
    document.body.classList.toggle('ide-engine-view', t === 'seed' && engineIdeView === 'engine');
    document.body.classList.toggle('ide-atlas-view', t === 'seed' && engineIdeView === 'atlas');
    document.body.classList.toggle('ide-forge-view', t === 'seed' && engineIdeView === 'forge');
    if (typeof syncEngineForgeLifecycle === 'function') syncEngineForgeLifecycle(false);
    document.body.classList.toggle('yt-browse-mode', t === 'yt');
    document.body.classList.toggle('anime-browse-mode', t === 'anime');
    document.body.classList.toggle('anki-browse-mode', t === 'anki');
    document.documentElement.classList.toggle('anki-locked', t === 'anki');
    document.body.classList.toggle('anki-locked', t === 'anki');
    document.body.classList.toggle('anki-reviewing', t === 'anki' && typeof s2aState !== 'undefined' && !!s2aState.activeDeck);
    document.body.classList.toggle('profile-browse-mode', t === 'profile');
    const lockArena = t === 'profile' && typeof profFold !== 'undefined' && profFold === 'arena';
    const lockDms = t === 'profile' && typeof profFold !== 'undefined' && profFold === 'dms';
    document.body.classList.toggle('arena-locked', lockArena);
    document.documentElement.classList.toggle('arena-locked', lockArena);
    document.body.classList.toggle('dms-locked', lockDms);
    document.documentElement.classList.toggle('dms-locked', lockDms);
    if (typeof closeClipPop === 'function' && clipPopOpen) closeClipPop();
    if (typeof stopActiveCardArtifact === 'function') stopActiveCardArtifact();
    if (t !== 'profile' && typeof stopArenaAtmosphere === 'function') stopArenaAtmosphere();
    document.body.classList.toggle('mobile-player-open', t === 'subs' || t === 'yt-play' || t === 'wordmap');
    if (typeof syncCardsNavBadge === 'function') syncCardsNavBadge(false);
    ['anime', 'profile', 'yt', 'yt-play', 'anki', 'books', 'seed', 'ai', 'cards', 'compare', 'playlists', 'history', 'subs', 'wordmap', 'settings'].forEach(k => {
      const v = $('#v-' + k);
      if (!v) return;
      if (k === 'yt-play') {
        const keepBg = t !== 'yt-play' && !!ytCurrentVideo;
        v.hidden = !keepBg && t !== 'yt-play';
        v.classList.toggle('bg-playing', keepBg);
      } else {
        v.hidden = k !== t;
      }
      const tb = k === 'settings' ? $('#b-set') : (k === 'profile' ? $('#b-acct') : $('#t-' + k));
      if (tb) tb.setAttribute('aria-selected', String(k === t || (k === 'yt' && t === 'yt-play') || (k === 'anime' && t === 'subs')));
    });
    if ($('#brand-home')) {
      $('#brand-home').setAttribute('aria-selected', String(t === 'anime' || t === 'yt' || t === 'anki' || t === 'subs' || t === 'yt-play'));
    }
    if ($('#b-notifs')) {
      const onNotifs = t === 'profile' && typeof profFold !== 'undefined' && profFold === 'notifs';
      $('#b-notifs').setAttribute('aria-selected', String(onNotifs));
      if ($('#b-acct') && onNotifs) $('#b-acct').setAttribute('aria-selected', 'false');
    }
    if (typeof stopYtCardPreview === 'function' && t !== 'yt') stopYtCardPreview();
    if ($('#t-friends-mob')) $('#t-friends-mob').setAttribute('aria-selected', String(t === 'compare'));
    if (t === 'settings') syncSettingsUI();
    if ((t === 'cards' || t === 'settings') && !ankiLiveState.connected && typeof ankiConnectAndDiscover === 'function') {
      ankiConnectAndDiscover(true, true);
    }
    if (t === 'subs') {
      if (typeof activateSubModePrefs === 'function') activateSubModePrefs('anime', true);
      requestAnimationFrame(() => {
        const sc = $('#sub-scroll');
        if (sc && savedSubScrollTop !== null) sc.scrollTop = savedSubScrollTop;
        if (typeof syncSubtitleToAudio === 'function') syncSubtitleToAudio(false);
        if (typeof syncMobileFsRotation === 'function') syncMobileFsRotation();
      });
    } else if (t === 'yt-play') {
      if (typeof activateSubModePrefs === 'function') activateSubModePrefs('yt', true);
      requestAnimationFrame(() => {
        if (typeof syncYtSubtitles === 'function') syncYtSubtitles(false);
        if (typeof syncMobileFsRotation === 'function') syncMobileFsRotation();
      });
    }
    $('#sub-jump-bottom').hidden = !(t === 'subs' && !userAtBottom);
    if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = !(t === 'yt-play' && (ytAudioOnly ? !ytUserAtBottom : !ytUserAtTop));
    if (t !== 'subs') { setSynopsisStage(0); $('#syn-anchor').hidden = true; }
    else { updateEphemeralSynopsis(); }
    if (typeof syncSkipIntroButton === 'function') syncSkipIntroButton();
    if (typeof pingMyPresence === 'function') pingMyPresence();
    if (typeof watchParty !== 'undefined' && watchParty.active && typeof syncPeerSubtitleActivity === 'function') {
      syncPeerSubtitleActivity(watchParty.peers, true);
    }
    renderAll();
    if (window.SangOS && typeof window.SangOS.onTabActivated === 'function') {
      window.SangOS.onTabActivated(t);
    }
    if (typeof syncRouteUrl === 'function') syncRouteUrl('push');
  };

  if (doUkabuShizumu) {
    const outEl = $('#v-' + prevTab);
    const inEl = $('#v-' + t);
    const outBody = outEl ? outEl.querySelector('.watch-hub-body') : null;
    const inBody = inEl ? inEl.querySelector('.watch-hub-body') : null;
    if (outEl && !outEl.hidden && inEl && outBody && inBody) {
      // Update merged logo & top-bar toggle pill highlight immediately while keeping top bar 100% stationary!
      if ($('#brand-home')) $('#brand-home').setAttribute('aria-selected', String(t === 'anime' || t === 'yt' || t === 'anki'));
      outEl.querySelectorAll('.watch-hub-pills [data-watch-hub]').forEach(btn => {
        const on = btn.dataset.watchHub === t;
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-selected', String(on));
      });
      if (typeof stopYtCardPreview === 'function') stopYtCardPreview();
      // Beat 1: Pure compositor-only sink & fade (zero full-page GPU blur!)
      const sinkAnim = outBody.animate([
        { opacity: 1, transform: 'scale(1) translateY(0px)' },
        { opacity: 0, transform: 'scale(0.985) translateY(6px)' }
      ], { duration: 115, easing: 'cubic-bezier(.4,0,.85,1)', fill: 'forwards' });
      sinkAnim.finished.catch(() => {}).then(() => {
        if (window._ukabuTabGen !== myUkabuGen) return;
        outBody.getAnimations().forEach(a => a.cancel());
        // Restore outgoing pill state for next time we return
        outEl.querySelectorAll('.watch-hub-pills [data-watch-hub]').forEach(btn => {
          const on = btn.dataset.watchHub === prevTab;
          btn.classList.toggle('on', on);
          btn.setAttribute('aria-selected', String(on));
        });
        // Beat 2: Suppress .view-pane tabIn so top bar (search + centered toggle pill) NEVER blinks or shifts!
        inEl.classList.add('no-pane-anim');
        inEl.querySelectorAll('.watch-hub-pills [data-watch-hub]').forEach(btn => {
          const on = btn.dataset.watchHub === t;
          btn.classList.toggle('on', on);
          btn.setAttribute('aria-selected', String(on));
        });
        window.scrollTo({ top: 0, behavior: 'instant' });
        applyTabVisibility();
        const emergeAnim = inBody.animate([
          { opacity: 0, transform: 'scale(0.985) translateY(6px)' },
          { opacity: 1, transform: 'scale(1) translateY(0px)' }
        ], { duration: 220, easing: 'cubic-bezier(.19,1,.22,1)', fill: 'forwards' });
        emergeAnim.finished.catch(() => {}).then(() => {
          if (window._ukabuTabGen !== myUkabuGen) return;
          inBody.getAnimations().forEach(a => a.cancel());
          if (typeof initShelfCarousels === 'function') initShelfCarousels(inEl);
        });
      });
      return;
    }
  }

  applyTabVisibility();
}
function toggleSubsTab() {
  if (activeMediaSource === 'yt' && ytCurrentVideo) {
    if (curTab === 'yt-play') { closeDictPop(false); setTab(lastNonSubTab); }
    else setTab('yt-play');
    return;
  }
  if (curTab === 'subs') { closeDictPop(false); setTab(lastNonSubTab); }
  else if (currentTrack) {
    userAtBottom = true;
    setTab('subs');
    if (subRenderedCount !== subCues.length) rebuildSubtitleFeed();
    syncSubtitleToAudio(false);
    requestAnimationFrame(() => scrollSubsToBottom(false));
  }
}
function renderAll() {
  const isVis = (t) => curTab === t || (window.SangOS && typeof window.SangOS.isTabVisible === 'function' && window.SangOS.isTabVisible(t));
  if (typeof syncAppAmbientPalette === 'function') syncAppAmbientPalette(false);
  if (typeof renderFriendsRoster === 'function') renderFriendsRoster();
  if (isVis('anime')) renderAnimeView();
  if (isVis('profile')) {
    if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
    if (typeof profFold !== 'undefined' && profFold === 'stats' && typeof profDeepTab !== 'undefined' && profDeepTab === 'words' && typeof renderVocabPlayground === 'function') {
      renderVocabPlayground();
    }
  }
  if (isVis('yt')) {
    if (typeof syncProfileYtOAuthUi === 'function') syncProfileYtOAuthUi();
    renderYtGrid();
  }
  if (isVis('anki') && typeof renderAnkiRepView === 'function') renderAnkiRepView();
  if (isVis('books')) renderBooksView();
  if (isVis('seed')) renderSeedView();
  if (curTab === 'ai') renderAiApp();
  if (isVis('cards')) renderCardsStudio();
  if (curTab === 'compare') loadFriendsHub();
  if (curTab === 'settings') { syncSettingsUI(); renderHistoryView(); if (typeof loadSettingsDictionaries === 'function') loadSettingsDictionaries(); }
  if (curTab === 'playlists') renderPlaylistsView();
  if (curTab === 'history') renderHistoryView();
  if (curTab === 'subs') { updateSubHeadUI(); applyCueStatesInPlace(false); }
  renderDock(); updateGoalBar(); updateLiveTimers();
}
/* ================= SPA URL ROUTING, BACK/FORWARD HISTORY & INSTANT RELOAD STATE CACHE ================= */
let routerRestoring = false;
let routerBootDone = false;
let routerLastUrl = '';
const routerScrollMap = new Map(); // pathname -> scrollY

function routerNavStorageKey(acctId = '') {
  const aid = acctId || state.active_account?.id || activeClientAccountId || 'default';
  return `sango.navState.v1.${aid}`;
}
function routerBootShellKey(acctId = '') {
  const aid = acctId || activeClientAccountId || 'default';
  return `sango.bootShell.v1.${aid}`;
}
function buildCurrentRouteUrl() {
  switch (curTab) {
    case 'anime':
      return selectedAnimeId ? `/anime/${encodeURIComponent(selectedAnimeId)}` : '/anime';
    case 'subs':
      if (currentTrack?.anime?.id && currentTrack?.ep?.id) {
        const t = Math.floor(safeFinitePos(audio.currentTime));
        const qs = t > 3 ? `?t=${t}` : '';
        return `/watch/${encodeURIComponent(currentTrack.anime.id)}/${encodeURIComponent(currentTrack.ep.id)}${qs}`;
      }
      return '/anime';
    case 'yt':
      return '/youtube';
    case 'anki':
      return '/anki';
    case 'yt-play':
      if (ytCurrentVideo?.id) {
        const t = Math.floor(safeFinitePos(typeof ytAdapter !== 'undefined' && ytAdapter ? ytAdapter.getTime() : 0));
        const qs = t > 3 ? `?t=${t}` : '';
        return `/youtube/${encodeURIComponent(ytCurrentVideo.id)}${qs}`;
      }
      return '/youtube';
    case 'books':
      if (typeof dsSelectedWord !== 'undefined' && dsSelectedWord) {
        const r = (typeof dsSelectedReading !== 'undefined' && dsSelectedReading) ? `?r=${encodeURIComponent(dsSelectedReading)}` : '';
        return `/dict/${encodeURIComponent(dsSelectedWord)}${r}`;
      }
      return '/dict';
    case 'cards':
      return selectedCardId ? `/cards/${encodeURIComponent(selectedCardId)}` : '/cards';
    case 'wordmap':
      if (wmAnimeId) {
        return wmEpisodeId
          ? `/wordmap/${encodeURIComponent(wmAnimeId)}/${encodeURIComponent(wmEpisodeId)}`
          : `/wordmap/${encodeURIComponent(wmAnimeId)}`;
      }
      return '/anime';
    case 'profile': return '/profile';
    case 'compare':
      return (typeof compareTargetId !== 'undefined' && compareTargetId)
        ? `/friends/${encodeURIComponent(compareTargetId)}`
        : '/friends';
    case 'playlists': return '/playlists';
    case 'seed': return '/seeder';
    case 'ai': return '/ai';
    case 'settings': {
      const st = $('#set-tabs .set-tab.on')?.dataset?.setTab || 'immersion';
      return st && st !== 'immersion' ? `/settings?tab=${encodeURIComponent(st)}` : '/settings';
    }
    case 'history': return '/history';
    default: return '/anime';
  }
}
function buildCurrentPageTitle() {
  switch (curTab) {
    case 'subs':
      return currentTrack ? `${currentTrack.anime.title} Ep ${currentTrack.ep.number} · Sango` : 'Watch · Sango';
    case 'anime': {
      const a = selectedAnimeId ? getAnime(selectedAnimeId) : null;
      return a ? `${a.title} · Sango` : 'Anime · Sango';
    }
    case 'yt-play':
      return ytCurrentVideo?.title ? `${ytCurrentVideo.title} · Sango` : 'YouTube · Sango';
    case 'yt': return 'YouTube · Sango';
    case 'books':
      return (typeof dsSelectedWord !== 'undefined' && dsSelectedWord)
        ? `${dsSelectedWord} · Dictionary · Sango`
        : 'Dictionary · Sango';
    case 'cards': return 'Cards · Sango';
    case 'profile': return 'Profile · Sango';
    case 'compare': return 'Friends · Sango';
    case 'playlists': return 'Playlists · Sango';
    case 'seed': return 'Seeder · Sango';
    case 'ai': return 'AI · Sango';
    case 'settings': return 'Settings · Sango';
    case 'history': return 'History · Sango';
    case 'wordmap': return 'Word Map · Sango';
    default: return 'Sango';
  }
}
function saveNavStateSnapshot(url) {
  try {
    const snap = {
      url,
      tab: curTab,
      selectedAnimeId: selectedAnimeId || null,
      animeId: currentTrack?.anime?.id || null,
      epId: currentTrack?.ep?.id || null,
      ytId: ytCurrentVideo?.id || null,
      cardId: selectedCardId || null,
      dsWord: (typeof dsSelectedWord !== 'undefined' && dsSelectedWord) ? dsSelectedWord : '',
      dsReading: (typeof dsSelectedReading !== 'undefined' && dsSelectedReading) ? dsSelectedReading : '',
      scrollY: Math.round(window.scrollY || 0),
      ts: Date.now(),
    };
    sessionStorage.setItem(routerNavStorageKey(), JSON.stringify(snap));
  } catch {}
}
function syncRouteUrl(mode = 'push') {
  if (routerRestoring || !routerBootDone) return;
  const nextUrl = buildCurrentRouteUrl();
  const prevPath = (routerLastUrl || location.pathname).split('?')[0];
  const nextPath = nextUrl.split('?')[0];
  if (prevPath) {
    routerScrollMap.set(prevPath, Math.round(window.scrollY || 0));
  }
  const title = buildCurrentPageTitle();
  document.title = title;
  saveNavStateSnapshot(nextUrl);
  // Only push a new browser history entry when the logical route path changed;
  // timestamp `?t=` or in-place query updates always use replaceState so Back never stalls!
  const shouldPush = mode === 'push' && nextPath !== prevPath && (location.pathname + location.search) !== nextUrl;
  const histState = { url: nextUrl, tab: curTab, scrollY: 0 };
  try {
    if (shouldPush) {
      history.pushState(histState, title, nextUrl);
    } else if ((location.pathname + location.search) !== nextUrl) {
      history.replaceState(histState, title, nextUrl);
    }
  } catch {}
  routerLastUrl = nextUrl;
}
function parseRouteFromUrl(pathname, search = '') {
  const clean = String(pathname || '/').replace(/\/+$/, '') || '/';
  const parts = clean === '/' ? [] : clean.slice(1).split('/').map(p => {
    try { return decodeURIComponent(p); } catch { return p; }
  });
  const params = new URLSearchParams(search || '');
  const head = (parts[0] || '').toLowerCase();
  return { head, parts, params, pathname: clean, full: clean + (search || '') };
}
async function applyRouteFromUrl(pathname, search = '', isInitialReload = false) {
  const { head, parts, params, pathname: cleanPath } = parseRouteFromUrl(pathname, search);
  routerRestoring = true;
  try {
    if (!head || head === 'index.html' || head === 'anime') {
      const aid = (head === 'anime' && parts[1]) ? parts[1] : null;
      selectedAnimeId = (aid && getAnime(aid)) ? aid : null;
      setTab('anime');
    } else if (head === 'watch' && parts[1] && parts[2]) {
      const aid = parts[1], eid = parts[2];
      const tParam = Number(params.get('t'));
      const resumeOverride = Number.isFinite(tParam) && tParam >= 0 ? tParam : null;
      if (getAnime(aid) && getEpisode(aid, eid)) {
        // On browser reload, restore paused at the exact timestamp; on Back/Forward if already loaded, switch seamlessly!
        const alreadyLoaded = currentTrack && currentTrack.anime.id === aid && currentTrack.ep.id === eid && audio.src;
        if (alreadyLoaded) {
          activeMediaSource = 'local';
          setTab('subs');
        } else {
          setTab('subs');
          playAnime(aid, eid, resumeOverride, !isInitialReload);
        }
      } else {
        selectedAnimeId = getAnime(aid) ? aid : null;
        setTab('anime');
      }
    } else if (head === 'youtube') {
      const vid = parts[1] || '';
      if (vid) {
        const existing = (state.youtube || []).find(v => v.id === vid) || { id: vid, title: vid, channel: '' };
        if (ytCurrentVideo && ytCurrentVideo.id === vid && ytPlayer) {
          activeMediaSource = 'yt';
          setTab('yt-play');
        } else {
          openYtVideo(existing);
        }
      } else {
        setTab('yt');
      }
    } else if (head === 'anki') {
      setTab('anki');
    } else if (head === 'dict' || head === 'books') {
      const word = parts[1] || '';
      const rd = params.get('r') || '';
      setTab('books');
      if (word && typeof selectDictStudioWord === 'function') {
        selectDictStudioWord(word, rd, false);
      }
    } else if (head === 'cards') {
      if (parts[1]) selectedCardId = parts[1];
      setTab('cards');
    } else if (head === 'wordmap' && parts[1]) {
      if (getAnime(parts[1]) && typeof openWordMap === 'function') {
        openWordMap(parts[1], parts[2] || null);
      } else {
        setTab('anime');
      }
    } else if (head === 'profile') {
      setTab('profile');
    } else if (head === 'friends') {
      if (parts[1] && typeof compareTargetId !== 'undefined') compareTargetId = parts[1];
      setTab('compare');
    } else if (head === 'playlists') {
      setTab('playlists');
    } else if (head === 'seeder') {
      engineIdeView = 'engine';
      setTab('seed');
    } else if (head === 'atlas') {
      engineIdeView = 'atlas';
      setTab('seed');
    } else if (head === 'forge') {
      engineIdeView = 'forge';
      setTab('seed');
    } else if (head === 'ai') {
      setTab('ai');
    } else if (head === 'history') {
      setTab('history');
    } else if (head === 'settings') {
      setTab('settings');
      const tabName = params.get('tab');
      if (tabName) {
        const btn = $(`#set-tabs [data-set-tab="${CSS.escape(tabName)}"]`);
        if (btn) btn.click();
      }
    } else {
      selectedAnimeId = null;
      setTab('anime');
    }
    const savedY = routerScrollMap.get(cleanPath);
    if (typeof savedY === 'number') {
      requestAnimationFrame(() => window.scrollTo(0, savedY));
    }
  } finally {
    routerRestoring = false;
    routerLastUrl = buildCurrentRouteUrl();
    document.title = buildCurrentPageTitle();
    saveNavStateSnapshot(routerLastUrl);
  }
}
window.addEventListener('popstate', () => {
  if (!routerBootDone) return;
  applyRouteFromUrl(location.pathname, location.search, false);
});
function hydrateCachedBootShell() {
  try {
    const raw = sessionStorage.getItem(routerBootShellKey());
    if (!raw) return;
    const cached = JSON.parse(raw);
    if (!cached || !cached.state || (Date.now() - (cached.ts || 0)) > 12 * 3600 * 1000) return;
    state = { ...state, ...cached.state };
    if (state.vocab) loadVocabFromState(state.vocab, state.vocab_rev || 0);
    renderAll();
  } catch {}
}
function persistCachedBootShell(acctId) {
  try {
    // Store lightweight shell (library, playlists, stats, progress, youtube, config, active_account) for 0ms reload paint!
    const shell = {
      active_account: state.active_account,
      config: state.config,
      library: state.library,
      playlists: state.playlists,
      stats: state.stats,
      progress: state.progress,
      youtube: state.youtube,
      anki_card_counts: state.anki_card_counts,
    };
    const raw = JSON.stringify({ ts: Date.now(), state: shell });
    if (raw.length <= 800_000) {
      sessionStorage.setItem(routerBootShellKey(acctId), raw);
    }
  } catch {}
}

async function loadState() {
  if (!routerBootDone) hydrateCachedBootShell();
  try {
    state = await api('/api/state');
  } catch (err) {
    if (err && (err.status === 401 || err.authRequired)) {
      setClientAccountId('');
      try {
        const info = await api('/api/accounts');
        state.accounts = info.accounts || [];
        state.active_account = null;
      } catch {}
      openAccountsModal(true);
      return;
    }
    throw err;
  }
  // Keep client account id mirrored to the server's HMAC-verified session account
  engineUnlocked = !!state.engine_unlocked;
  if (state.active_account?.id && state.active_account.id !== activeClientAccountId) {
    setClientAccountId(state.active_account.id);
  }
  if (window.SangOS && typeof window.SangOS.syncAccountPrefs === 'function') {
    window.SangOS.syncAccountPrefs();
  }
  if (typeof syncArenaDevNavIcon === 'function') syncArenaDevNavIcon();
  if (typeof syncCouchPartyUI === 'function') syncCouchPartyUI();
  loadVocabFromState(state.vocab, state.vocab_rev);
  const resolvedAcctId = state.active_account?.id || activeClientAccountId || 'default';
  const scheduleBootIdle = fn => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 1800 });
    else setTimeout(fn, 600);
  };
  scheduleBootIdle(() => persistCachedBootShell(resolvedAcctId));
  const cachedPrefs = readLocalPrefsCache(resolvedAcctId);
  let hasDirtyLocalPrefs = false;
  try { hasDirtyLocalPrefs = localStorage.getItem(prefsDirtyKey(resolvedAcctId)) === '1'; } catch {}
  if (hasDirtyLocalPrefs && cachedPrefs) {
    userPrefs = { ...userPrefs, ...(state.config?.prefs || {}), ...cachedPrefs };
    if (userPrefs.theme) applyTheme(userPrefs.theme);
    persistUserPrefs();
  } else if (state.config?.prefs) {
    userPrefs = { ...userPrefs, ...state.config.prefs };
    if (userPrefs.theme) applyTheme(userPrefs.theme);
    writeLocalPrefsCache(false, resolvedAcctId);
  } else if (cachedPrefs) {
    userPrefs = { ...userPrefs, ...cachedPrefs };
    if (userPrefs.theme) applyTheme(userPrefs.theme);
  }
  if (typeof ensureSubModeBuckets === 'function') ensureSubModeBuckets();
  if (typeof activateSubModePrefs === 'function') activateSubModePrefs(getActiveSubMode(), false);
  else applyUserPrefs(false);
  if (curTab === 'settings') syncSettingsUI();
  if (typeof syncProfileYtOAuthUi === 'function') syncProfileYtOAuthUi();
  if (curTab === 'history' || curTab === 'profile') renderHistoryView();
  applyMingoBarOrder();
  if (typeof loadPlayerPaneStates === 'function') loadPlayerPaneStates();
  if (!routerBootDone) {
    routerBootDone = true;
    const p = location.pathname;
    if (p && p !== '/' && p !== '/index.html') {
      await applyRouteFromUrl(p, location.search, true);
    } else {
      let restored = false;
      try {
        const raw = sessionStorage.getItem(routerNavStorageKey(resolvedAcctId));
        if (raw) {
          const snap = JSON.parse(raw);
          if (snap && snap.url && (Date.now() - (snap.ts || 0)) < 6 * 3600 * 1000) {
            const [sp, sq] = String(snap.url).split('?');
            await applyRouteFromUrl(sp, sq ? '?' + sq : '', true);
            restored = true;
          }
        }
      } catch {}
      if (!restored) renderAll();
      syncRouteUrl('replace');
    }
  } else {
    renderAll();
  }
  // Defer non-critical background probes off the boot critical path!
  scheduleBootIdle(() => {
    if (state.engine_unlocked || curTab === 'seed') refreshSeedStatus();
    if (typeof refreshDmUnreadBadge === 'function') refreshDmUnreadBadge();
    if (typeof pingMyPresence === 'function') pingMyPresence();
  });
  setTimeout(() => {
    if (typeof ankiConnectAndDiscover === 'function') ankiConnectAndDiscover(true);
  }, 1800);
  if (state.config && state.config.onboarded === false) {
    openOnboardingWizard();
  }
}

if ($('#anime-to-yt-btn')) {
  $('#anime-to-yt-btn').onclick = () => {
    setTab('yt');
  };
}
if ($('#yt-to-anime-btn')) {
  $('#yt-to-anime-btn').onclick = () => {
    selectedAnimeId = null;
    setTab('anime');
  };
}
if ($('#anime-to-anki-btn')) $('#anime-to-anki-btn').onclick = () => setTab('anki');
if ($('#yt-to-anki-btn')) $('#yt-to-anki-btn').onclick = () => setTab('anki');
if ($('#anki-to-anime-btn')) {
  $('#anki-to-anime-btn').onclick = () => {
    selectedAnimeId = null;
    setTab('anime');
  };
}
if ($('#anki-to-yt-btn')) $('#anki-to-yt-btn').onclick = () => setTab('yt');
$('#t-books').onclick = () => setTab('books');
$('#t-seed').onclick = () => setTab('seed');
if ($('#t-cards')) $('#t-cards').onclick = () => setTab('cards');
if ($('#t-friends-mob')) $('#t-friends-mob').onclick = () => setTab('compare');

/* ================= SCOPED NAV CUSTOMIZATION (PEERS ONLY BELOW USER PFP + BOTTOM MISC TOOLS ONLY ABOVE LOGO) ================= */
const DEFAULT_MISC_NAV_ORDER = ['t-books', 't-cards', 't-seed', 'b-notifs', 'b-feedback', 'b-set'];
let navLayoutState = { peers: [], misc: DEFAULT_MISC_NAV_ORDER.slice() };
let navDragActive = false;
let navSyncDeferred = false;

function isBottomNavMode() {
  return window.innerWidth <= 1120;
}
function mingoBarStorageKey() {
  const aid = state.active_account?.id || activeClientAccountId || 'default';
  return 'mingo_nav_layout_v4_' + aid;
}
function readNavLayoutFromDom() {
  const nav = $('#main-nav');
  if (!nav) return navLayoutState;
  const peers = [...nav.querySelectorAll('[data-nav-group="peer"][data-nav-id]')].map(el => el.dataset.navId);
  const misc = [...nav.querySelectorAll('[data-nav-group="misc"][data-nav-id]')].map(el => el.dataset.navId);
  return {
    peers,
    misc: misc.length ? misc : DEFAULT_MISC_NAV_ORDER.slice(),
  };
}
function loadMingoBarLayout() {
  try {
    const raw = localStorage.getItem(mingoBarStorageKey());
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && Array.isArray(saved.peers) && Array.isArray(saved.misc)) {
        navLayoutState = {
          peers: saved.peers.filter(id => typeof id === 'string' && id.startsWith('friend:')),
          misc: saved.misc.filter(id => DEFAULT_MISC_NAV_ORDER.includes(id)),
        };
        return navLayoutState;
      }
    }
  } catch {}
  navLayoutState = { peers: [], misc: DEFAULT_MISC_NAV_ORDER.slice() };
  return navLayoutState;
}
function saveMingoBarOrder() {
  navLayoutState = readNavLayoutFromDom();
  try { localStorage.setItem(mingoBarStorageKey(), JSON.stringify(navLayoutState)); } catch {}
}
function syncNavAcctPosition() {
  if (navDragActive) {
    navSyncDeferred = true;
    return;
  }
  const nav = $('#main-nav');
  const topZ = $('#nav-zone-top');
  const botZ = $('#nav-zone-bot');
  const peerTray = $('#nav-group-peers') || topZ;
  const miscTray = $('#nav-group-misc') || botZ;
  const acct = $('#b-acct');
  const divEl = $('#nav-div-friends');
  const mobFriends = $('#t-friends-mob');
  const brandHome = $('#brand-home');
  if (!nav || !topZ || !botZ || !acct) return;

  // Collect all peer and misc elements cleanly across both zones/trays
  const peerMap = new Map();
  nav.querySelectorAll('[data-nav-group="peer"][data-nav-id]').forEach(el => peerMap.set(el.dataset.navId, el));
  const miscMap = new Map();
  nav.querySelectorAll('[data-nav-group="misc"][data-nav-id]').forEach(el => miscMap.set(el.dataset.navId, el));

  // Build deterministic ordered lists respecting saved user order + appending any new peers/tools
  const orderedPeers = [];
  navLayoutState.peers.forEach(id => {
    const el = peerMap.get(id);
    if (el) { orderedPeers.push(el); peerMap.delete(id); }
  });
  peerMap.forEach(el => orderedPeers.push(el));

  const orderedMisc = [];
  navLayoutState.misc.forEach(id => {
    const el = miscMap.get(id);
    if (el) { orderedMisc.push(el); miscMap.delete(id); }
  });
  DEFAULT_MISC_NAV_ORDER.forEach(id => {
    const el = miscMap.get(id);
    if (el) { orderedMisc.push(el); miscMap.delete(id); }
  });
  miscMap.forEach(el => orderedMisc.push(el));

  if (isBottomNavMode()) {
    // Horizontal bottom bar (<=1120px): symmetrical 3 - [PFP] - 3 layout!
    if (brandHome) topZ.appendChild(brandHome);
    orderedMisc.slice(0, 2).forEach(el => topZ.appendChild(el));
    if (mobFriends) topZ.appendChild(mobFriends);
    if (divEl) topZ.appendChild(divEl);
    if (peerTray !== topZ) topZ.appendChild(peerTray);
    orderedPeers.forEach(el => peerTray.appendChild(el));
    // Center: pinned User PFP
    if (acct.parentElement !== nav || acct.nextElementSibling !== botZ) {
      nav.insertBefore(acct, botZ);
    }
    // Right zone: remaining misc tools inside miscTray (display:contents on <=1120px)
    if (miscTray !== botZ) botZ.appendChild(miscTray);
    orderedMisc.slice(2).forEach(el => miscTray.appendChild(el));
  } else {
    // Desktop vertical dock (>1120px):
    // Top zone: SOLID LOCKED User PFP -> divider -> #nav-group-peers (ONLY peers highlighted!)
    topZ.appendChild(acct);
    if (mobFriends) topZ.appendChild(mobFriends);
    if (divEl) topZ.appendChild(divEl);
    if (peerTray !== topZ) topZ.appendChild(peerTray);
    orderedPeers.forEach(el => peerTray.appendChild(el));
    // Bottom zone: #nav-group-misc (ONLY misc buttons highlighted!) -> SOLID LOCKED Coral Sango logo
    if (miscTray !== botZ) botZ.appendChild(miscTray);
    orderedMisc.forEach(el => miscTray.appendChild(el));
    if (brandHome) botZ.appendChild(brandHome);
  }
}
function applyMingoBarOrder() {
  loadMingoBarLayout();
  syncNavAcctPosition();
}
(function initMingoBarReorder() {
  const nav = $('#main-nav');
  const topZ = $('#nav-zone-top');
  const botZ = $('#nav-zone-bot');
  const peerTray = $('#nav-group-peers');
  const miscTray = $('#nav-group-misc');
  if (!nav || !topZ || !botZ) return;

  // Static-slot GPU-transform reorder engine:
  // - Zero DOM mutations during drag
  // - Zero live getBoundingClientRect() calls during pointermove (eliminates FLIP feedback jitter!)
  // - Clamped strictly within the active group tray (User PFP & Coral Sango Logo are NEVER included!)
  let draggingEl = null, dragGroup = null, startY = 0, startX = 0, grabOffsetY = 0, grabOffsetX = 0;
  let moved = false, suppressClickUntil = 0, isHoriz = false, touchTimer = 0, touchReady = false;
  let activePointerId = null;
  let origEls = [];
  let slotCenters = [];
  let origIdx = -1;
  let currentIdx = -1;

  nav.addEventListener('click', e => {
    if (Date.now() < suppressClickUntil) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);

  const getGroupEls = (group) => {
    if (group === 'peer') {
      const host = peerTray || topZ;
      return [...host.querySelectorAll('[data-nav-group="peer"]')].filter(el => el.offsetParent !== null);
    }
    if (group === 'misc') {
      if (isHoriz) {
        return [
          ...topZ.querySelectorAll('[data-nav-group="misc"]'),
          ...botZ.querySelectorAll('[data-nav-group="misc"]'),
        ].filter(el => el.offsetParent !== null);
      }
      const host = miscTray || botZ;
      return [...host.querySelectorAll('[data-nav-group="misc"]')].filter(el => el.offsetParent !== null);
    }
    return [];
  };

  nav.addEventListener('dragstart', e => {
    e.preventDefault();
  });

  const cancelTouchHold = () => {
    if (touchTimer) { clearTimeout(touchTimer); touchTimer = 0; }
    touchReady = false;
  };

  const applySiblingSlots = () => {
    for (let i = 0; i < origEls.length; i++) {
      if (i === origIdx) continue;
      let visIdx = i;
      if (currentIdx < origIdx && i >= currentIdx && i < origIdx) visIdx = i + 1;
      else if (currentIdx > origIdx && i > origIdx && i <= currentIdx) visIdx = i - 1;
      const delta = slotCenters[visIdx] - slotCenters[i];
      origEls[i].style.transform = Math.abs(delta) > 0.2
        ? (isHoriz ? `translateX(${delta.toFixed(1)}px)` : `translateY(${delta.toFixed(1)}px)`)
        : '';
    }
  };

  const startDragVisual = () => {
    if (!draggingEl) return;
    moved = true;
    navDragActive = true;
    navSyncDeferred = false;
    // Snapshot clean untransformed slot centers ONCE at drag activation!
    origEls = getGroupEls(dragGroup);
    origIdx = origEls.indexOf(draggingEl);
    currentIdx = origIdx;
    slotCenters = origEls.map(el => {
      el.style.transform = '';
      const r = el.getBoundingClientRect();
      return isHoriz ? (r.left + r.width / 2) : (r.top + r.height / 2);
    });
    draggingEl.classList.add('nav-dragging');
    nav.classList.add('nav-reordering');
    // Highlight ONLY the reorderable group tray — NEVER #b-acct (User PFP) or #brand-home (Sango Logo)!
    if (dragGroup === 'peer' && peerTray) peerTray.classList.add('group-active');
    else if (dragGroup === 'misc' && miscTray && !isHoriz) miscTray.classList.add('group-active');
  };

  nav.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    // STRICT SCOPE: Only peer profiles and bottom misc buttons can be customized — NEVER User PFP or Coral Logo!
    const btn = e.target.closest('.nav-zone [data-nav-group]');
    if (!btn) return;
    const group = btn.dataset.navGroup;
    if (group !== 'peer' && group !== 'misc') return;
    isHoriz = isBottomNavMode();
    if (isHoriz && group === 'peer') return;
    const groupEls = getGroupEls(group);
    if (groupEls.length < 2) return;

    draggingEl = btn;
    dragGroup = group;
    activePointerId = e.pointerId;
    startY = e.clientY;
    startX = e.clientX;
    const r = btn.getBoundingClientRect();
    grabOffsetY = e.clientY - (r.top + r.height / 2);
    grabOffsetX = e.clientX - (r.left + r.width / 2);
    moved = false;
    origEls = [];
    slotCenters = [];
    origIdx = -1;
    currentIdx = -1;
    cancelTouchHold();
    if (e.pointerType === 'touch') {
      touchTimer = setTimeout(() => {
        touchTimer = 0;
        if (!draggingEl) return;
        touchReady = true;
        startDragVisual();
        draggingEl.style.transform = 'scale(1.10)';
        try { draggingEl.setPointerCapture(activePointerId); } catch {}
      }, 200);
    } else {
      e.preventDefault();
      touchReady = true;
      try { btn.setPointerCapture(e.pointerId); } catch {}
    }
  });

  const onPointerMove = e => {
    if (!draggingEl || !dragGroup) return;
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    const dy0 = e.clientY - startY;
    const dx0 = e.clientX - startX;
    if (!touchReady) {
      // In horizontal bottom bar mode, an intentional horizontal swipe starts drag cleanly!
      if (isHoriz && Math.abs(dx0) > 10 && Math.abs(dx0) > Math.abs(dy0) * 1.35) {
        cancelTouchHold();
        touchReady = true;
        try { draggingEl.setPointerCapture(activePointerId); } catch {}
      } else if (Math.hypot(dx0, dy0) > 10) {
        cancelTouchHold();
        draggingEl = null;
        dragGroup = null;
        return;
      } else {
        return;
      }
    }
    if (!moved && Math.hypot(dx0, dy0) < 6) return;
    if (!moved) startDragVisual();
    if (origIdx < 0 || slotCenters.length < 2) return;

    const rawPos = isHoriz ? (e.clientX - grabOffsetX) : (e.clientY - grabOffsetY);
    const minPos = slotCenters[0];
    const maxPos = slotCenters[slotCenters.length - 1];
    const clampedPos = Math.max(minPos, Math.min(maxPos, rawPos));

    // Deterministic slot index with 4px hysteresis deadband around static midpoints (zero jitter/oscillation!)
    let nextIdx = currentIdx;
    while (nextIdx > 0 && clampedPos < (slotCenters[nextIdx - 1] + slotCenters[nextIdx]) / 2 - 4) {
      nextIdx--;
    }
    while (nextIdx < slotCenters.length - 1 && clampedPos > (slotCenters[nextIdx] + slotCenters[nextIdx + 1]) / 2 + 4) {
      nextIdx++;
    }
    if (nextIdx !== currentIdx) {
      currentIdx = nextIdx;
      applySiblingSlots();
    }

    const dragDelta = clampedPos - slotCenters[origIdx];
    draggingEl.style.transform = isHoriz
      ? `translateX(${dragDelta.toFixed(1)}px) scale(1.10)`
      : `translateY(${dragDelta.toFixed(1)}px) scale(1.10)`;
  };
  window.addEventListener('pointermove', onPointerMove);

  const finishDrag = (revert = false) => {
    cancelTouchHold();
    if (!draggingEl) return;
    const wasMoved = moved;
    const el = draggingEl;
    const group = dragGroup;
    const snapEls = origEls.slice();
    const fromIdx = origIdx;
    const toIdx = currentIdx;

    navDragActive = false;
    nav.classList.remove('nav-reordering');
    if (peerTray) peerTray.classList.remove('group-active');
    if (miscTray) miscTray.classList.remove('group-active');
    el.classList.remove('nav-dragging');

    // Clear transforms without reverse animation when committing new DOM order
    const shouldCommit = !revert && wasMoved && fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx && snapEls.length >= 2;
    if (shouldCommit) {
      snapEls.forEach(item => { item.style.transition = 'none'; item.style.transform = ''; });
      const finalEls = snapEls.slice();
      const [movedItem] = finalEls.splice(fromIdx, 1);
      finalEls.splice(toIdx, 0, movedItem);
      const finalIds = finalEls.map(item => item.dataset.navId).filter(Boolean);
      if (group === 'peer') navLayoutState.peers = finalIds;
      else if (group === 'misc') navLayoutState.misc = finalIds;
      syncNavAcctPosition();
      try { localStorage.setItem(mingoBarStorageKey(), JSON.stringify(navLayoutState)); } catch {}
      // Re-enable smooth CSS transitions on next frame
      requestAnimationFrame(() => {
        snapEls.forEach(item => { item.style.transition = ''; });
      });
    } else {
      snapEls.forEach(item => { item.style.transform = ''; });
      el.style.transform = '';
      if (navSyncDeferred) syncNavAcctPosition();
    }
    navSyncDeferred = false;

    draggingEl = null;
    dragGroup = null;
    moved = false;
    activePointerId = null;
    origEls = [];
    slotCenters = [];
    origIdx = -1;
    currentIdx = -1;
    if (wasMoved) {
      suppressClickUntil = Date.now() + 260;
    }
  };
  window.addEventListener('pointerup', e => {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    finishDrag(false);
  });
  window.addEventListener('pointercancel', e => {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    finishDrag(true);
  });
  window.addEventListener('blur', () => finishDrag(true));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && draggingEl) {
      e.preventDefault();
      finishDrag(true);
    }
  });
  applyMingoBarOrder();
  window.addEventListener('resize', () => {
    finishDrag(true);
    syncNavAcctPosition();
    if (typeof closePartyPop === 'function') closePartyPop();
  });
})();

/* ================= INTERACTIVE VERTICAL & HORIZONTAL FAULT-LINE RESIZERS (APP-WIDE ENGINE + YT/ANIME) ================= */
const DEFAULT_PANE_STATE = () => ({ railW: null, railHidden: false, subH: null, subHidden: false });
let playerPaneStates = { anime: DEFAULT_PANE_STATE(), yt: DEFAULT_PANE_STATE(), custom: {} };
const appFaultLineRegistry = new Map(); // id -> config

function playerPaneStorageKey() {
  const aid = state?.active_account?.id || activeClientAccountId || 'default';
  return 'sango.panes.v1.' + aid;
}
function savePlayerPaneStates() {
  try { localStorage.setItem(playerPaneStorageKey(), JSON.stringify(playerPaneStates)); } catch {}
}
function getAppFaultLineState(id) {
  if (!playerPaneStates.custom || typeof playerPaneStates.custom !== 'object') playerPaneStates.custom = {};
  if (!playerPaneStates.custom[id]) playerPaneStates.custom[id] = { size: null, locked: null };
  return playerPaneStates.custom[id];
}
function applyAppFaultLine(id, dragging = false) {
  const cfg = appFaultLineRegistry.get(id);
  if (!cfg) return;
  const st = getAppFaultLineState(id);
  const splitter = typeof cfg.splitter === 'function' ? cfg.splitter() : cfg.splitter;
  const locked = typeof cfg.getLocked === 'function' ? cfg.getLocked(st) : st.locked;
  if (splitter) {
    splitter.classList.toggle('is-edge-locked', !!locked);
    splitter.classList.toggle('is-edge-left', locked === 'start' && (cfg.axis || 'v') === 'v');
    splitter.classList.toggle('is-edge-right', locked === 'end' && (cfg.axis || 'v') === 'v');
    if (!dragging) {
      splitter.classList.remove('tip-right');
      const tip = splitter.querySelector('.pane-snap-tip');
      if (tip) {
        if (locked === 'start') tip.textContent = `Show ${cfg.labels?.primary || 'Left'} →`;
        else if (locked === 'end') tip.textContent = `← Show ${cfg.labels?.secondary || 'Right'}`;
        else tip.textContent = '';
      }
    }
  }
  if (typeof cfg.onApply === 'function') cfg.onApply({ size: st.size, locked, dragging });
}
function syncAppFaultLineState(id, patch, persist = true) {
  const st = getAppFaultLineState(id);
  if (patch && typeof patch === 'object') {
    if ('size' in patch) st.size = patch.size;
    if ('locked' in patch) st.locked = patch.locked;
  }
  applyAppFaultLine(id, false);
  if (persist) savePlayerPaneStates();
}
function registerAppFaultLine(id, cfg) {
  appFaultLineRegistry.set(id, cfg);
  const splitter = typeof cfg.splitter === 'function' ? cfg.splitter() : cfg.splitter;
  if (!splitter || splitter.dataset.flBound === id) {
    applyAppFaultLine(id, false);
    return;
  }
  splitter.dataset.flBound = id;
  const axis = cfg.axis || 'v';
  const minVp = cfg.minViewport ?? 981;
  const minPrimary = cfg.minPrimary ?? 260;
  const minSecondary = cfg.minSecondary ?? 320;
  const snapStartPx = cfg.snapStartPx ?? null;
  const snapEndPx = cfg.snapEndPx ?? null;
  const unlockPullPx = cfg.unlockPullPx ?? 24;
  let drag = null;

  const canDragFaultLine = () => {
    if (!splitter || !splitter.isConnected) return false;
    if (getComputedStyle(splitter).display === 'none') return false;
    const cont = typeof cfg.container === 'function' ? cfg.container() : cfg.container;
    if (!cont) return window.innerWidth >= minVp;
    const rect = cont.getBoundingClientRect();
    const span = axis === 'v' ? rect.width : rect.height;
    return span >= 280;
  };

  splitter.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType !== 'touch') return;
    if (!canDragFaultLine()) return;
    e.preventDefault();
    e.stopPropagation();
    const st = getAppFaultLineState(id);
    const curLocked = typeof cfg.getLocked === 'function' ? cfg.getLocked(st) : st.locked;
    drag = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startedLocked: curLocked || null,
      unlocked: false,
      willSnap: null, // 'start' | 'end' | null
      prevSize: st.size,
    };
    splitter.classList.add('dragging');
    document.body.classList.add('pane-resizing', axis === 'v' ? 'pane-resizing-v' : 'pane-resizing-h');
    try { splitter.setPointerCapture(e.pointerId); } catch {}
  });

  splitter.addEventListener('dblclick', e => {
    e.preventDefault();
    e.stopPropagation();
    if (!canDragFaultLine()) return;
    const st = getAppFaultLineState(id);
    const curLocked = typeof cfg.getLocked === 'function' ? cfg.getLocked(st) : st.locked;
    if (curLocked) {
      st.locked = null;
    } else {
      st.size = null;
    }
    if (typeof cfg.onReset === 'function') cfg.onReset(st);
    applyAppFaultLine(id, false);
    savePlayerPaneStates();
  });

  window.addEventListener('pointermove', e => {
    if (!drag) return;
    if (drag.pointerId !== null && e.pointerId !== drag.pointerId) return;
    const cont = typeof cfg.container === 'function' ? cfg.container() : cfg.container;
    if (!cont) return;
    const rect = cont.getBoundingClientRect();
    const startInset = typeof cfg.startInset === 'function' ? cfg.startInset(cont) : (cfg.startInset || 0);
    const usableStart = (axis === 'v' ? rect.left : rect.top) + startInset;
    const usableEnd = axis === 'v' ? rect.right : rect.bottom;
    const usableLen = usableEnd - usableStart;
    // Adapt minPrimary/minSecondary cleanly on compact Sangoland tiles so fault lines ALWAYS drag smoothly!
    const effMinPrimary = Math.min(minPrimary, Math.max(140, Math.round(usableLen * 0.26)));
    const effMinSecondary = Math.min(minSecondary, Math.max(160, Math.round(usableLen * 0.36)));
    if (usableLen < effMinPrimary + 80) return;

    const pos = axis === 'v' ? e.clientX : e.clientY;
    const startPos = axis === 'v' ? drag.startX : drag.startY;
    const distFromStart = pos - usableStart;
    const distFromEnd = usableEnd - pos;
    const st = getAppFaultLineState(id);
    const tip = splitter.querySelector('.pane-snap-tip');

    if (drag.startedLocked && !drag.unlocked) {
      if (drag.startedLocked === 'start') {
        if (pos - startPos < unlockPullPx && (snapStartPx === null || distFromStart < snapStartPx)) {
          if (tip) tip.textContent = `Pull to show ${cfg.labels?.primary || 'Left'} →`;
          splitter.classList.add('tip-right');
          return;
        }
      } else if (drag.startedLocked === 'end') {
        if (startPos - pos < unlockPullPx && (snapEndPx === null || distFromEnd < snapEndPx)) {
          if (tip) tip.textContent = `← Pull to show ${cfg.labels?.secondary || 'Right'}`;
          splitter.classList.remove('tip-right');
          return;
        }
      }
      drag.unlocked = true;
      st.locked = null;
      if (typeof cfg.onUnlock === 'function') cfg.onUnlock(st);
    }

    const effSnapStart = snapStartPx !== null ? Math.min(snapStartPx, Math.round(effMinPrimary * 0.72)) : null;
    const effSnapEnd = snapEndPx !== null ? Math.min(snapEndPx, Math.round(effMinSecondary * 0.72)) : null;
    const maxPrimary = Math.max(effMinPrimary, Math.round(usableLen - effMinSecondary));
    if (effSnapStart !== null && distFromStart < effSnapStart) {
      drag.willSnap = 'start';
      splitter.classList.add('will-snap', 'tip-right');
      if (tip) tip.textContent = `← Hide ${cfg.labels?.primary || 'Left'}`;
      st.locked = null;
      st.size = effMinPrimary;
      applyAppFaultLine(id, true);
    } else if (effSnapEnd !== null && distFromEnd < effSnapEnd) {
      drag.willSnap = 'end';
      splitter.classList.add('will-snap');
      splitter.classList.remove('tip-right');
      if (tip) tip.textContent = `Hide ${cfg.labels?.secondary || 'Right'} →`;
      st.locked = null;
      st.size = maxPrimary;
      applyAppFaultLine(id, true);
    } else {
      drag.willSnap = null;
      splitter.classList.remove('will-snap', 'tip-right');
      if (tip) tip.textContent = '';
      st.locked = null;
      st.size = Math.max(effMinPrimary, Math.min(maxPrimary, Math.round(distFromStart)));
      applyAppFaultLine(id, true);
    }
  });

  const endDrag = (cancelled = false) => {
    if (!drag) return;
    const { willSnap, prevSize, startedLocked, unlocked } = drag;
    drag = null;
    splitter.classList.remove('dragging', 'will-snap', 'tip-right');
    document.body.classList.remove('pane-resizing', 'pane-resizing-v', 'pane-resizing-h');
    const st = getAppFaultLineState(id);
    if (!cancelled) {
      if (willSnap) {
        st.locked = willSnap;
        st.size = (typeof prevSize === 'number' && prevSize >= minPrimary) ? prevSize : null;
      } else if (startedLocked && !unlocked) {
        st.locked = startedLocked;
      } else {
        st.locked = null;
      }
      if (typeof cfg.onCommit === 'function') cfg.onCommit(st);
    }
    applyAppFaultLine(id, false);
    savePlayerPaneStates();
  };

  window.addEventListener('pointerup', e => {
    if (drag && (drag.pointerId === null || e.pointerId === drag.pointerId)) endDrag(false);
  });
  window.addEventListener('pointercancel', e => {
    if (drag && (drag.pointerId === null || e.pointerId === drag.pointerId)) endDrag(true);
  });
  window.addEventListener('blur', () => endDrag(true));

  applyAppFaultLine(id, false);
}
function getPaneEls(mode) {
  if (mode === 'yt') {
    return {
      root: $('#v-yt-play'),
      body: $('#v-yt-play .yt-play-body'),
      main: $('#v-yt-play .yt-play-main'),
      rail: $('#yt-side-rail'),
      vSplit: $('#yt-v-splitter'),
      hSplit: $('#yt-h-splitter'),
      subBox: $('#yt-scroll'),
      railName: 'Recommended',
    };
  }
  return {
    root: $('#v-subs'),
    body: $('#v-subs .sub-body'),
    main: $('#v-subs .sub-main-col'),
    rail: $('#anime-side-rail'),
    vSplit: $('#local-v-splitter'),
    hSplit: $('#local-h-splitter'),
    subBox: $('#sub-scroll'),
    railName: 'Episodes',
  };
}
function applyPlayerPaneState(mode, skipFoldSync = false) {
  const m = mode === 'yt' ? 'yt' : 'anime';
  const st = playerPaneStates[m] || (playerPaneStates[m] = DEFAULT_PANE_STATE());
  const els = getPaneEls(m);
  if (!els.root) return;

  if (typeof st.railW === 'number' && isFinite(st.railW) && st.railW >= 220) {
    els.root.classList.add('has-custom-rail');
    els.root.style.setProperty('--custom-rail-w', Math.round(st.railW) + 'px');
  } else {
    els.root.classList.remove('has-custom-rail');
    els.root.style.removeProperty('--custom-rail-w');
  }

  if (typeof st.subH === 'number' && isFinite(st.subH) && st.subH >= 80) {
    els.root.classList.add('has-custom-sub-h');
    els.root.style.setProperty('--custom-sub-h', Math.round(st.subH) + 'px');
  } else {
    els.root.classList.remove('has-custom-sub-h');
    els.root.style.removeProperty('--custom-sub-h');
  }

  els.root.classList.toggle('prev-subs-hidden', !!st.subHidden);

  if (els.vSplit) {
    els.vSplit.classList.toggle('is-edge-locked', !!st.railHidden);
    const tip = els.vSplit.querySelector('.pane-snap-tip');
    if (tip && !els.vSplit.classList.contains('dragging')) {
      tip.textContent = st.railHidden ? `← Show ${els.railName}` : '';
    }
  }
  if (els.hSplit) {
    els.hSplit.classList.toggle('is-edge-locked', !!st.subHidden);
    const tip = els.hSplit.querySelector('.pane-snap-tip');
    if (tip && !els.hSplit.classList.contains('dragging')) {
      tip.textContent = st.subHidden ? '↑ Show previous subtitles' : '';
    }
  }

  if (!skipFoldSync) {
    if (m === 'yt') {
      try { ytRailOn = !st.railHidden; } catch {}
      if (typeof updateYtHeadUI === 'function') {
        try { updateYtHeadUI(); } catch { els.root.classList.toggle('rail-hidden', !!st.railHidden); }
      } else {
        els.root.classList.toggle('rail-hidden', !!st.railHidden);
      }
    } else {
      try { localRailOn = !st.railHidden; } catch {}
      if (typeof updateLocalFoldUI === 'function') {
        try { updateLocalFoldUI(); } catch { els.root.classList.toggle('rail-hidden', !!st.railHidden); }
      } else {
        els.root.classList.toggle('rail-hidden', !!st.railHidden);
      }
    }
  }
}
function syncPlayerPaneRailHidden(mode, hidden) {
  const m = mode === 'yt' ? 'yt' : 'anime';
  const st = playerPaneStates[m] || (playerPaneStates[m] = DEFAULT_PANE_STATE());
  st.railHidden = !!hidden;
  applyPlayerPaneState(m, true);
  savePlayerPaneStates();
}
function loadPlayerPaneStates() {
  let loaded = null;
  try {
    const raw = localStorage.getItem(playerPaneStorageKey());
    if (raw) loaded = JSON.parse(raw);
  } catch {}
  playerPaneStates = {
    anime: { ...DEFAULT_PANE_STATE(), ...(loaded?.anime || {}) },
    yt: { ...DEFAULT_PANE_STATE(), ...(loaded?.yt || {}) },
    custom: (loaded?.custom && typeof loaded.custom === 'object') ? { ...loaded.custom } : {},
  };
  applyPlayerPaneState('anime');
  applyPlayerPaneState('yt');
  for (const id of appFaultLineRegistry.keys()) applyAppFaultLine(id, false);
}

(function initPlayerFaultLines() {
  let active = null; // { mode, axis: 'v'|'h', splitter, pointerId, startX, startY, startedLocked, unlocked, willSnap, prevRailW, prevSubH }

  const bindSplitter = (mode, axis) => {
    const els = getPaneEls(mode);
    const splitter = axis === 'v' ? els.vSplit : els.hSplit;
    if (!splitter) return;

    splitter.addEventListener('pointerdown', e => {
      if (e.button !== 0 && e.pointerType !== 'touch') return;
      if (window.innerWidth <= 1120) return;
      e.preventDefault();
      e.stopPropagation();
      const st = playerPaneStates[mode] || (playerPaneStates[mode] = DEFAULT_PANE_STATE());
      active = {
        mode,
        axis,
        splitter,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startedLocked: axis === 'v' ? !!st.railHidden : !!st.subHidden,
        unlocked: false,
        willSnap: false,
        prevRailW: st.railW,
        prevSubH: st.subH,
      };
      splitter.classList.add('dragging');
      document.body.classList.add('pane-resizing', axis === 'v' ? 'pane-resizing-v' : 'pane-resizing-h');
      try { splitter.setPointerCapture(e.pointerId); } catch {}
    });

    splitter.addEventListener('dblclick', e => {
      e.preventDefault();
      e.stopPropagation();
      const st = playerPaneStates[mode] || (playerPaneStates[mode] = DEFAULT_PANE_STATE());
      if (axis === 'v') {
        if (st.railHidden) st.railHidden = false;
        else st.railW = null;
      } else {
        if (st.subHidden) st.subHidden = false;
        else st.subH = null;
      }
      applyPlayerPaneState(mode);
      savePlayerPaneStates();
    });
  };

  bindSplitter('yt', 'v');
  bindSplitter('yt', 'h');
  bindSplitter('anime', 'v');
  bindSplitter('anime', 'h');

  window.addEventListener('pointermove', e => {
    if (!active) return;
    if (active.pointerId !== null && e.pointerId !== active.pointerId) return;
    const { mode, axis, splitter } = active;
    const els = getPaneEls(mode);
    const st = playerPaneStates[mode];
    const tip = splitter.querySelector('.pane-snap-tip');

    if (axis === 'v') {
      const br = els.body ? els.body.getBoundingClientRect() : null;
      if (!br || br.width < 400) return;
      const distFromRight = br.right - e.clientX;
      const maxRailW = Math.max(260, Math.round(br.width * 0.65));
      const SNAP_HIDE_W = 175;
      const UNLOCK_PULL_PX = 24;

      if (active.startedLocked && !active.unlocked) {
        if (active.startX - e.clientX < UNLOCK_PULL_PX && distFromRight < SNAP_HIDE_W) {
          if (tip) tip.textContent = `← Pull to show ${els.railName}`;
          return;
        }
        active.unlocked = true;
        st.railHidden = false;
      }

      if (distFromRight < SNAP_HIDE_W) {
        active.willSnap = true;
        splitter.classList.add('will-snap');
        if (tip) tip.textContent = `Hide ${els.railName} →`;
        // Keep rail visually clamped at min preview width until release locks it
        st.railW = Math.max(220, Math.round(distFromRight));
        st.railHidden = false;
        applyPlayerPaneState(mode);
      } else {
        active.willSnap = false;
        splitter.classList.remove('will-snap');
        if (tip) tip.textContent = '';
        st.railHidden = false;
        st.railW = Math.max(220, Math.min(maxRailW, Math.round(distFromRight)));
        applyPlayerPaneState(mode);
      }
    } else {
      const mr = els.main ? els.main.getBoundingClientRect() : null;
      if (!mr || mr.height < 260) return;
      const distFromBottom = mr.bottom - e.clientY;
      const maxSubH = Math.max(120, Math.round(mr.height * 0.64));
      const SNAP_HIDE_H = 74;
      const UNLOCK_PULL_PX = 22;

      if (active.startedLocked && !active.unlocked) {
        if (active.startY - e.clientY < UNLOCK_PULL_PX && distFromBottom < SNAP_HIDE_H) {
          if (tip) tip.textContent = '↑ Pull to show previous subtitles';
          return;
        }
        active.unlocked = true;
        st.subHidden = false;
      }

      if (distFromBottom < SNAP_HIDE_H) {
        active.willSnap = true;
        splitter.classList.add('will-snap');
        if (tip) tip.textContent = '↓ Hide previous subtitles';
        st.subH = Math.max(82, Math.round(distFromBottom));
        st.subHidden = false;
        applyPlayerPaneState(mode);
      } else {
        active.willSnap = false;
        splitter.classList.remove('will-snap');
        if (tip) tip.textContent = '';
        st.subHidden = false;
        st.subH = Math.max(82, Math.min(maxSubH, Math.round(distFromBottom)));
        applyPlayerPaneState(mode);
      }
    }
  });

  const endPaneDrag = (cancelled = false) => {
    if (!active) return;
    const { mode, axis, splitter, willSnap, prevRailW, prevSubH, startedLocked, unlocked } = active;
    const st = playerPaneStates[mode];
    splitter.classList.remove('dragging', 'will-snap');
    document.body.classList.remove('pane-resizing', 'pane-resizing-v', 'pane-resizing-h');
    active = null;

    if (!cancelled) {
      if (axis === 'v') {
        if (willSnap) {
          st.railHidden = true;
          st.railW = (typeof prevRailW === 'number' && prevRailW >= 220) ? prevRailW : null;
        } else if (startedLocked && !unlocked) {
          st.railHidden = true;
        }
      } else {
        if (willSnap) {
          st.subHidden = true;
          st.subH = (typeof prevSubH === 'number' && prevSubH >= 82) ? prevSubH : null;
        } else if (startedLocked && !unlocked) {
          st.subHidden = true;
        }
      }
    }
    applyPlayerPaneState(mode);
    savePlayerPaneStates();
    // Re-align in-video subtitle buttons if dock resized
    if (typeof syncStageSubDock === 'function') {
      syncStageSubDock(mode === 'yt', true);
    }
  };

  window.addEventListener('pointerup', e => {
    if (active && (active.pointerId === null || e.pointerId === active.pointerId)) endPaneDrag(false);
  });
  window.addEventListener('pointercancel', e => {
    if (active && (active.pointerId === null || e.pointerId === active.pointerId)) endPaneDrag(true);
  });
  window.addEventListener('blur', () => endPaneDrag(true));

  // Register platform-wide adjustable fault-line splitters (/sweep pane-splitters)
  function initAppFaultLines() {
    // 1. Dictionary & Grammar Book left navigation rail
    const booksShell = $('#books-unified-shell');
    const booksSplit = $('#books-v-splitter');
    if (booksShell && booksSplit) {
      registerAppFaultLine('books-rail', {
        axis: 'v',
        splitter: booksSplit,
        container: booksShell,
        minViewport: 861,
        minPrimary: 210,
        minSecondary: 360,
        snapStartPx: 140,
        labels: { primary: 'Sidebar', secondary: 'Stage' },
        onApply: ({ size, locked }) => {
          const collapsed = locked === 'start';
          booksShell.classList.toggle('is-rail-collapsed', collapsed);
          if (!collapsed && typeof size === 'number' && isFinite(size) && size >= 140) {
            booksShell.style.setProperty('--books-rail-w', `${Math.round(size)}px`);
          } else {
            booksShell.style.removeProperty('--books-rail-w');
          }
        },
      });
      const toggleBooksRail = () => {
        const vBooks = $('#v-books');
        const isNarrowTile = !!(vBooks && vBooks.classList.contains('sangos-tile') && vBooks.getBoundingClientRect().width <= 560);
        if (isNarrowTile) {
          vBooks.classList.toggle('sangos-show-rail');
          return;
        }
        const collapsed = booksShell.classList.contains('is-rail-collapsed');
        syncAppFaultLineState('books-rail', { locked: collapsed ? null : 'start' }, true);
      };
      const railToggleBtn = $('#books-rail-toggle-btn');
      if (railToggleBtn && !railToggleBtn.dataset.bound) {
        railToggleBtn.dataset.bound = '1';
        railToggleBtn.addEventListener('click', e => { e.stopPropagation(); toggleBooksRail(); });
      }
    }

    // 2. Card Creator / Anki Studio queue rail (right side)
    const cardsShell = $('#v-cards > .cs-shell');
    const cardsSplit = $('#cards-v-splitter');
    if (cardsShell && cardsSplit) {
      registerAppFaultLine('cards-rail', {
        axis: 'v',
        splitter: cardsSplit,
        container: cardsShell,
        minViewport: 981,
        minPrimary: 380,
        minSecondary: 250,
        snapEndPx: 170,
        labels: { primary: 'Editor', secondary: 'Your Cards' },
        onApply: ({ size, locked }) => {
          const collapsed = locked === 'end';
          cardsShell.classList.toggle('is-rail-collapsed', collapsed);
          if (!collapsed && typeof size === 'number' && isFinite(size)) {
            const totalW = cardsShell.getBoundingClientRect().width;
            const railW = totalW > 0 ? Math.max(160, Math.min(580, Math.round(totalW - size))) : null;
            if (railW) cardsShell.style.setProperty('--cs-rail-w', `${railW}px`);
          } else {
            cardsShell.style.removeProperty('--cs-rail-w');
          }
        },
      });
    }

    // 3a. Unified Engine ⇄ Forge Seamless Left Dock fault line (single shared splitter!)
    const seedRoot = $('#v-seed');
    const unifiedShell = $('#ide-unified-shell');
    const dockSplit = $('#engine-v-splitter');
    if (unifiedShell && dockSplit) {
      registerAppFaultLine('ide-left-dock', {
        axis: 'v',
        splitter: dockSplit,
        container: unifiedShell,
        minViewport: 921,
        minPrimary: 220,
        minSecondary: 360,
        snapStartPx: 130,
        labels: { primary: 'Dock', secondary: 'Workspace' },
        onApply: ({ size, locked }) => {
          const collapsed = locked === 'start';
          unifiedShell.classList.toggle('is-dock-collapsed', collapsed);
          if (!collapsed && typeof size === 'number' && isFinite(size)) {
            const w = Math.max(220, Math.min(500, Math.round(size)));
            if (seedRoot) seedRoot.style.setProperty('--ef-left-w', `${w}px`);
          } else if (seedRoot) {
            seedRoot.style.removeProperty('--ef-left-w');
          }
          if (typeof forgeScheduleArcs === 'function') forgeScheduleArcs();
          if (typeof engineAtlasData !== 'undefined' && engineAtlasData && typeof renderEngineAtlas === 'function') {
            requestAnimationFrame(() => renderEngineAtlas(false));
          }
        },
      });
    }

    // 3b. Sango Forge Frontier IDE — Center Thread ⇄ Right Workbench fault line
    const forgeWs = $('#engine-forge-view .ef-workspace');
    const forgeSplit = $('#forge-v-splitter');
    if (forgeWs && forgeSplit) {
      registerAppFaultLine('forge-atlas-v3', {
        axis: 'v',
        splitter: forgeSplit,
        container: forgeWs,
        minViewport: 921,
        minPrimary: 360,
        minSecondary: 280,
        snapEndPx: 140,
        labels: { primary: 'Thread', secondary: 'Workbench' },
        onApply: ({ size, locked }) => {
          const wbCollapsed = locked === 'end';
          forgeWs.classList.toggle('is-rail-collapsed', wbCollapsed);
          forgeWs.classList.remove('is-atlas-expanded');
          const wbBtn = $('#forge-atlas-toggle-btn');
          if (wbBtn) {
            wbBtn.classList.toggle('is-active', !wbCollapsed);
            wbBtn.setAttribute('aria-pressed', String(!wbCollapsed));
          }
          if (!wbCollapsed && typeof size === 'number' && isFinite(size)) {
            const totalW = forgeWs.getBoundingClientRect().width;
            const wbW = totalW > 0 ? Math.max(280, Math.min(totalW - 340, Math.round(totalW - size))) : null;
            if (wbW) forgeWs.style.setProperty('--ef-atlas-w', `${wbW}px`);
          } else {
            forgeWs.style.removeProperty('--ef-atlas-w');
          }
          if (typeof forgeScheduleArcs === 'function') forgeScheduleArcs();
          if (!wbCollapsed && typeof engineAtlasData !== 'undefined' && engineAtlasData && typeof renderEngineAtlas === 'function') {
            requestAnimationFrame(() => renderEngineAtlas(false));
          }
        },
      });
    }

    // 4. Profile Direct Messages Friends Rail (left side in Sangoland)
    const dmPane = $('#fr-chat-pane');
    const dmSplit = $('#prof-dm-v-splitter');
    if (dmPane && dmSplit) {
      registerAppFaultLine('dm-rail', {
        axis: 'v',
        splitter: dmSplit,
        container: dmPane,
        minViewport: 601,
        minPrimary: 196,
        minSecondary: 240,
        snapStartPx: 120,
        labels: { primary: 'Friends', secondary: 'Chat' },
        onApply: ({ size, locked }) => {
          const collapsed = locked === 'start';
          dmPane.classList.toggle('is-dm-rail-collapsed', collapsed);
          if (!collapsed && typeof size === 'number' && isFinite(size) && size >= 140) {
            dmPane.style.setProperty('--dm-rail-w', `${Math.round(size)}px`);
          } else {
            dmPane.style.removeProperty('--dm-rail-w');
          }
        },
      });
    }
  }

  // Defer initial state hydration until after all modular UI scripts initialize their top-level bindings
  setTimeout(() => { initAppFaultLines(); loadPlayerPaneStates(); }, 0);
})();

/* ================= APP-WIDE VIDEO / AUDIO MODE + CURTAIN FLIP TRANSITION ================= */
const IC_MODE_VIDEO = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="14" height="12" rx="2.5"/><polygon points="22 8 16 12 22 16 22 8"/></svg>`;
const IC_MODE_AUDIO = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/></svg>`;
let appAudioMode = localStorage.getItem('mingo_audio_mode') === '1';
let localAudioOnly = appAudioMode;
let modeTransitioning = false;
let modeAnimGen = 0;

function syncAppMediaModeBtn() {
  const btn = $('#b-media-mode');
  if (btn) {
    btn.classList.toggle('audio-on', appAudioMode);
    btn.innerHTML = appAudioMode ? IC_MODE_AUDIO : IC_MODE_VIDEO;
    btn.title = appAudioMode ? 'Audio Mode (click to switch to Video Mode)' : 'Video Mode (click to switch to Audio Mode)';
  }
  const pillHtml = appAudioMode ? `${IC_MODE_AUDIO}<span>Audio</span>` : `${IC_MODE_VIDEO}<span>Video</span>`;
  ['#sub-mode-btn', '#yt-mode-btn'].forEach(sel => {
    const b = $(sel);
    if (!b) return;
    b.classList.toggle('audio-on', appAudioMode);
    b.innerHTML = pillHtml;
    b.title = appAudioMode ? 'Audio-Only Driving Mode (tap for Video)' : 'Video Mode (tap for Audio-Only Driving Mode)';
  });
}

function setAppAudioMode(toAudio) {
  if (modeTransitioning && toAudio === appAudioMode) return;
  appAudioMode = !!toAudio;
  try { localStorage.setItem('mingo_audio_mode', appAudioMode ? '1' : '0'); } catch {}
  syncAppMediaModeBtn();
  if (curTab === 'subs') {
    ytAudioOnly = appAudioMode;
    updateYtHeadUI();
    animateLocalModeTransition(appAudioMode);
    ensureLocalStreamMatchesMode();
  } else if (curTab === 'yt-play') {
    localAudioOnly = appAudioMode;
    syncLocalVideoMode();
    animateYtModeTransition(appAudioMode);
  } else {
    localAudioOnly = appAudioMode;
    ytAudioOnly = appAudioMode;
    syncLocalVideoMode();
    updateYtHeadUI();
    ensureLocalStreamMatchesMode();
    renderDock();
  }
}
if ($('#b-media-mode')) {
  syncAppMediaModeBtn();
  $('#b-media-mode').onclick = () => setAppAudioMode(!appAudioMode);
}
if ($('#sub-mode-btn')) $('#sub-mode-btn').onclick = e => { e.stopPropagation(); setAppAudioMode(!appAudioMode); };
if ($('#yt-mode-btn')) $('#yt-mode-btn').onclick = e => { e.stopPropagation(); setAppAudioMode(!appAudioMode); };
if ($('#sub-eps-btn')) $('#sub-eps-btn').onclick = e => { e.stopPropagation(); toggleSubEpPop(e.currentTarget); };

function isVideoFilename(fn) {
  return /\.(mp4|mkv|webm|mov|m4v)$/i.test(fn || '');
}
function syncLocalHeadMount(inVideo) {
  const head = $('#local-sub-head');
  const wrap = $('#local-vid-wrap');
  const inner = $('#v-subs .sub-inner');
  if (!head || !inner) return;
  // On mobile portrait (<= 680px), keep player header cleanly docked ABOVE video so Back, Audio/Video & Settings are ALWAYS 1 tap away!
  const mountInsideVideo = inVideo && wrap && window.innerWidth > 680;
  if (mountInsideVideo) {
    if (head.parentElement !== wrap) wrap.appendChild(head);
  } else {
    if (head.parentElement !== inner) inner.insertBefore(head, inner.firstChild);
  }
}
if ($('#local-sub-head')) {
  $('#local-sub-head').addEventListener('click', e => e.stopPropagation());
}

function syncLocalVideoMode() {
  const wrap = $('#local-vid-wrap');
  const vsubs = $('#v-subs');
  const isVid = isVideoFilename(currentTrack?.ep?.filename);
  const inAudioOnly = !isVid || localAudioOnly;
  if (vsubs) {
    vsubs.classList.remove('phase-sink');
    vsubs.classList.toggle('vid-mode', !inAudioOnly);
    vsubs.classList.toggle('audio-only', inAudioOnly);
    if (typeof updateLocalFoldUI === 'function') updateLocalFoldUI();
  }
  syncLocalHeadMount(!inAudioOnly);
  if (typeof syncSubGearMount === 'function' && curTab === 'subs') syncSubGearMount();
  if (!wrap) return;
  if (isVid) {
    if (audio.parentElement !== wrap) wrap.insertBefore(audio, wrap.firstChild);
    audio.classList.remove('hidden-media');
    audio.controls = false;
    wrap.hidden = false;
  } else {
    audio.classList.add('hidden-media');
    audio.controls = false;
    wrap.hidden = true;
  }
  renderDock();
}

function waitMs(ms) { return new Promise(r => setTimeout(r, ms)); }
function makeFlipClone(el, rect) {
  if (!el || !rect || rect.width < 2 || rect.height < 2) return null;
  const c = el.cloneNode(true);
  c.removeAttribute('id');
  c.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  c.classList.add('flip-hero');
  c.style.removeProperty('--depth-b');
  c.style.removeProperty('--depth-o');
  c.style.removeProperty('--depth-s');
  c.style.left = rect.left + 'px';
  c.style.top = rect.top + 'px';
  c.style.width = rect.width + 'px';
  c.style.height = rect.height + 'px';
  c.style.visibility = 'visible';
  c.style.opacity = '1';
  c.style.filter = 'none';
  c.style.transform = 'none';
  return c;
}
function makeScrollCurtain(sc, rect, isVidMode, feedEl = $('#sub-feed')) {
  const feed = feedEl || $('#sub-feed');
  if (!sc || !feed || !rect || rect.width < 2 || rect.height < 2) return null;
  const wrap = document.createElement('div');
  wrap.className = 'flip-curtain ' + (isVidMode ? 'curtain-vid' : 'curtain-aud');
  wrap.style.left = rect.left + 'px';
  wrap.style.top = rect.top + 'px';
  wrap.style.width = rect.width + 'px';
  wrap.style.height = rect.height + 'px';
  const f = feed.cloneNode(true);
  f.removeAttribute('id');
  f.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
  const cRow = f.querySelector('.sub-row.cur');
  if (cRow) cRow.style.visibility = 'hidden';
  if (!isVidMode && sc.scrollTop > 0) f.style.marginTop = (-sc.scrollTop) + 'px';
  wrap.appendChild(f);
  return wrap;
}
function animEl(el, keyframes, duration, easing = 'cubic-bezier(.22,1,.36,1)') {
  if (!el) return Promise.resolve();
  const a = el.animate(keyframes, { duration, easing, fill: 'forwards' });
  return a.finished.catch(() => {});
}

async function animateLocalModeTransition(toAudio) {
  const myGen = ++modeAnimGen;
  const stale = () => myGen !== modeAnimGen;

  const vsubs = $('#v-subs');
  const sc = $('#sub-scroll');
  const vidWrap = $('#local-vid-wrap');
  const traceWrap = $('#local-trace-wrap');
  const dock = $('#dock');

  localAudioOnly = toAudio;

  const isVid = isVideoFilename(currentTrack?.ep?.filename);
  if (!vsubs || !sc || !vidWrap || !isVid || curTab !== 'subs' || window.innerWidth <= 680 || isTouchMobile()) {
    modeTransitioning = false;
    syncLocalVideoMode();
    syncSubEpisodePicker();
    renderDock();
    return;
  }

  modeTransitioning = true;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  const DUR = 360;
  const mainCol = $('.sub-main-col');
  const rail = null;

  const clearInline = () => {
    vidWrap.classList.remove('flip-vid');
    vidWrap.getAnimations().forEach(a => a.cancel());
    vidWrap.style.left = '';
    vidWrap.style.top = '';
    vidWrap.style.width = '';
    vidWrap.style.height = '';
    vidWrap.style.clipPath = '';
    vidWrap.style.webkitClipPath = '';
    vidWrap.style.transform = '';
    vidWrap.style.opacity = '';
    if (mainCol) {
      mainCol.getAnimations().forEach(a => a.cancel());
      mainCol.style.transform = '';
    }
    if (rail) {
      rail.getAnimations().forEach(a => a.cancel());
      rail.style.position = '';
      rail.style.left = '';
      rail.style.top = '';
      rail.style.width = '';
      rail.style.height = '';
      rail.style.zIndex = '';
      rail.style.display = '';
      rail.style.transform = '';
      rail.style.opacity = '';
      rail.style.pointerEvents = '';
    }
    sc.getAnimations().forEach(a => a.cancel());
    sc.style.transform = '';
    sc.style.opacity = '';
    sc.style.clipPath = '';
    sc.style.webkitClipPath = '';
    vsubs.classList.remove('rail-out', 'phase-sink');
  };

  try {
    const rMain0 = mainCol.getBoundingClientRect();
    const curRow0 = $('#sub-feed .sub-row.cur') || $('#sub-feed .sub-row:not(.submerged)');
    const rCur0 = curRow0 ? curRow0.getBoundingClientRect() : null;

    if (!toAudio) {
      // ================= AUDIO -> VIDEO (ONE UNIFIED CRISP MOTION, CONSTANT SIZE, ZERO BLUR) =================
      if (audio.parentElement !== vidWrap) vidWrap.insertBefore(audio, vidWrap.firstChild);
      audio.classList.remove('hidden-media');
      audio.controls = false;
      vidWrap.hidden = false;
      if (dock) dock.classList.add('dock-out');
      document.body.classList.remove('has-dock');

      // Strip Audio inline depth blur/opacity before switching so rows stay razor sharp
      $('#sub-feed').querySelectorAll('.sub-row').forEach(r => {
        r.style.removeProperty('--depth-s');
        r.style.removeProperty('--depth-b');
        r.style.removeProperty('--depth-o');
        r.style.filter = '';
        r.style.opacity = '';
      });

      vsubs.classList.remove('audio-only');
      vsubs.classList.add('vid-mode');
      syncLocalHeadMount(true);
      syncSubEpisodePicker();
      sc.scrollTop = 0;
      updateSubWaterfallDepth();

      const rMain1 = mainCol.getBoundingClientRect();
      const curRow1 = $('#sub-feed .sub-row.cur') || $('#sub-feed .sub-row:not(.submerged)');
      const rCur1 = curRow1 ? curRow1.getBoundingClientRect() : null;
      const dx = Math.round(rMain0.left - rMain1.left);
      const dy = (rCur0 && rCur1) ? Math.max(-140, Math.min(140, Math.round(rCur0.top - rCur1.top))) : 0;

      const anims = [
        animEl(vidWrap, [
          { clipPath: 'inset(0px 0px 100% 0px)', opacity: 0.01 },
          { clipPath: 'inset(0px 0px 0px 0px)', opacity: 1 }
        ], DUR, EASE)
      ];
      if (Math.abs(dx) > 1) {
        anims.push(animEl(mainCol, [
          { transform: `translate3d(${dx}px,0,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (Math.abs(dy) > 1) {
        anims.push(animEl(sc, [
          { transform: `translate3d(0,${dy}px,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (rail && !rail.hidden) {
        anims.push(animEl(rail, [
          { transform: 'translate3d(0,-12px,0)', opacity: 0 },
          { transform: 'translate3d(0,0,0)', opacity: 1 }
        ], DUR, EASE));
      }
      $('#sub-feed').querySelectorAll('.sub-row.past:not(.submerged)').forEach(r => {
        anims.push(animEl(r, [{ opacity: 0 }, { opacity: r.style.opacity || '1' }], DUR, EASE));
      });

      await Promise.all(anims);
      if (stale()) return clearInline();
      clearInline();
      modeTransitioning = false;
      renderDock();
    } else {
      // ================= VIDEO -> AUDIO (ONE UNIFIED CRISP MOTION, CONSTANT SIZE, ZERO BLUR) =================
      const rVid0 = vidWrap.getBoundingClientRect();
      const rRail0 = (rail && !rail.hidden) ? rail.getBoundingClientRect() : null;

      // Keep real video & rail pinned at their exact sizes while transitioning out in one motion
      vidWrap.classList.add('flip-vid');
      vidWrap.style.left = rVid0.left + 'px';
      vidWrap.style.top = rVid0.top + 'px';
      vidWrap.style.width = rVid0.width + 'px';
      vidWrap.style.height = rVid0.height + 'px';
      if (rRail0 && rRail0.width > 1) {
        rail.style.position = 'fixed';
        rail.style.left = rRail0.left + 'px';
        rail.style.top = rRail0.top + 'px';
        rail.style.width = rRail0.width + 'px';
        rail.style.height = rRail0.height + 'px';
        rail.style.zIndex = '45';
        rail.style.display = 'flex';
        rail.style.pointerEvents = 'none';
      }

      // Switch directly to Audio layout (bottom-to-top subtitles, centered same-width column)
      vsubs.classList.remove('vid-mode');
      vsubs.classList.add('audio-only');
      syncLocalHeadMount(false);
      $('#sub-feed').querySelectorAll('.sub-row').forEach(r => { r.style.opacity = ''; r.style.filter = ''; r.style.transform = ''; });
      scrollSubsToBottom(false);

      const rMain1 = mainCol.getBoundingClientRect();
      const curRow1 = $('#sub-feed .sub-row.cur') || $('#sub-feed .sub-row:not(.submerged)');
      const rCur1 = curRow1 ? curRow1.getBoundingClientRect() : null;
      const dx = Math.round(rMain0.left - rMain1.left);
      const dy = (rCur0 && rCur1) ? Math.max(-140, Math.min(140, Math.round(rCur0.top - rCur1.top))) : 0;

      const anims = [
        animEl(vidWrap, [
          { transform: 'translate3d(0,0,0)', clipPath: 'inset(0px 0px 0px 0px)', opacity: 1 },
          { transform: `translate3d(${-dx}px,0,0)`, clipPath: 'inset(0px 0px 100% 0px)', opacity: 0 }
        ], DUR, EASE)
      ];
      if (Math.abs(dx) > 1) {
        anims.push(animEl(mainCol, [
          { transform: `translate3d(${dx}px,0,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (Math.abs(dy) > 1) {
        anims.push(animEl(sc, [
          { transform: `translate3d(0,${dy}px,0)` },
          { transform: 'translate3d(0,0,0)' }
        ], DUR, EASE));
      }
      if (rRail0 && rRail0.width > 1) {
        anims.push(animEl(rail, [
          { transform: 'translate3d(0,0,0)', opacity: 1 },
          { transform: 'translate3d(0,-12px,0)', opacity: 0 }
        ], DUR, EASE));
      }
      $('#sub-feed').querySelectorAll('.sub-row.past:not(.submerged)').forEach(r => {
        anims.push(animEl(r, [{ opacity: 0 }, { opacity: '1' }], DUR, EASE));
      });

      await Promise.all(anims);
      if (stale()) return clearInline();

      clearInline();
      syncSubEpisodePicker();
      modeTransitioning = false;
      subCamInited = false;
      userAtBottom = true;
      ensureSubCameraRunning();
      renderDock();
    }
  } catch {
    clearInline();
    modeTransitioning = false;
    syncLocalVideoMode();
    syncSubEpisodePicker();
  }
}

function syncEpStripFade() {}
window.addEventListener('resize', syncEpStripFade, { passive: true });

let subEpPopExpandedId = null;

function getNextLocalEpisode() {
  const anime = currentTrack?.anime;
  const curId = currentTrack?.ep?.id;
  if (!anime || !curId) return null;
  const avail = (anime.episodes || []).filter(e => e.available);
  const idx = avail.findIndex(e => e.id === curId);
  if (idx < 0 || idx + 1 >= avail.length) return null;
  return avail[idx + 1];
}

function playNextLocalEpisode() {
  const nextEp = getNextLocalEpisode();
  if (!nextEp || !currentTrack?.anime) return;
  closeSubEpPop();
  closeSubGearPop();
  playAnime(currentTrack.anime.id, nextEp.id);
}

function syncNextEpBtn() {
  const epCount = currentTrack?.anime?.episodes?.length || 0;
  const singleEp = epCount <= 1;
  const nextEp = getNextLocalEpisode();
  const cleanNext = nextEp
    ? ((nextEp.title || '').replace(/\./g, ' ').replace(/\s*(1080p|720p|2160p|WEB-DL|BluRay|NF|DUAL|H\s*264|AAC.*|MSubs.*).*/i, '').trim() || `Episode ${pad(nextEp.number)}`)
    : '';
  const titleStr = nextEp ? `Next: EP ${pad(nextEp.number)} · ${cleanNext}` : 'No next episode';
  const btn = $('#lc-next-ep');
  if (btn) {
    btn.hidden = singleEp;
    btn.disabled = !nextEp;
    btn.title = titleStr;
  }
  const epsBtn = $('#lc-eps');
  if (epsBtn) epsBtn.hidden = singleEp;
  const subEpsBtn = $('#sub-eps-btn');
  if (subEpsBtn) subEpsBtn.hidden = singleEp;
  const fsEpsBtn = $('#fs-overlay-local [data-fs-eps]');
  if (fsEpsBtn) fsEpsBtn.hidden = singleEp;
  const fsBtn = $('#fs-overlay-local [data-fs-next]');
  if (fsBtn) {
    fsBtn.hidden = singleEp || !nextEp;
    fsBtn.title = titleStr;
  }
}

function closeSubEpPop() {
  const pop = $('#sub-ep-pop');
  if (!pop) return;
  pop.hidden = true;
  pop.classList.remove('in-stage');
  $('#local-vid-wrap')?.classList.remove('eps-open');
  syncMobileBackdrop();
}

function fetchEpisodeSynopsisIntoPop(animeId, epId, synEl) {
  if (!synEl) return;
  const key = `${animeId}/${epId}`;
  if (epSynopsisCache.has(key)) {
    synEl.textContent = epSynopsisCache.get(key);
    return;
  }
  api(`/api/synopsis/${encodeURIComponent(animeId)}/${encodeURIComponent(epId)}`)
    .then(res => {
      const txt = (res && res.episode_summary || '').trim();
      if (txt) {
        epSynopsisCache.set(key, txt);
        if (synEl.isConnected) synEl.textContent = txt;
      }
    })
    .catch(() => {});
}

function renderSubEpPop() {
  const pop = $('#sub-ep-pop');
  if (!pop) return;
  const anime = currentTrack?.anime;
  if (!anime) { pop.hidden = true; return; }
  const avail = (anime.episodes || []).filter(e => e.available);
  const seasons = getSeasonListForAnime(avail);
  const curEpSeason = String((currentTrack?.ep?.season === undefined || currentTrack?.ep?.season === null) ? 1 : currentTrack.ep.season);
  const selKey = seasons.length > 1 ? (animeSeasonSel.get(anime.id) ?? curEpSeason) : 'all';
  const visible = selKey === 'all'
    ? avail
    : avail.filter(ep => String((ep.season === undefined || ep.season === null) ? 1 : ep.season) === selKey);

  const curEpId = currentTrack?.ep?.id || '';
  if (!subEpPopExpandedId || !visible.some(e => e.id === subEpPopExpandedId)) {
    subEpPopExpandedId = visible.some(e => e.id === curEpId) ? curEpId : (visible[0]?.id || '');
  }

  const cover = anime.has_cover ? coverUrl(anime) : '';
  const curSeasonLbl = selKey === 'all'
    ? `All (${avail.length})`
    : String((seasons.find(s => s.key === selKey) || seasons[0])?.label || '').replace(/\s*[▾▼]\s*$/, '');
  const seasonSelHtml = seasons.length > 1
    ? `<span class="ep-pop-season-pill" title="Select season">
        <span class="season-lbl">${esc(curSeasonLbl)}</span>
        <svg class="season-chev" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
        <select class="season-sel-native" id="ep-pop-season-sel" aria-label="Select season">
          ${seasons.map(s => `<option value="${s.key}"${selKey === s.key ? ' selected' : ''}>${esc(String(s.label || '').replace(/\s*[▾▼]\s*$/, ''))}</option>`).join('')}
          <option value="all"${selKey === 'all' ? ' selected' : ''}>All (${avail.length})</option>
        </select>
      </span>`
    : '';

  const rowsHtml = visible.map(ep => {
    const isCur = ep.id === curEpId;
    const isExp = ep.id === subEpPopExpandedId;
    const cleanTitle = (ep.title || '').replace(/\./g, ' ').replace(/\s*(1080p|720p|2160p|WEB-DL|BluRay|NF|DUAL|H\s*264|AAC.*|MSubs.*).*/i, '').trim() || `Episode ${pad(ep.number)}`;
    const thumbSrc = `/api/thumb/${encodeURIComponent(anime.id)}/${encodeURIComponent(ep.id)}`;
    const pr = getProgress(anime.id, ep.id);
    const dur = (pr && pr.duration_secs) || ep.duration_secs || 0;
    let pct = 0;
    if (pr && pr.completions > 0 && (!pr.position_secs || pr.position_secs < 10)) pct = 100;
    else if (pr && pr.position_secs > 0 && dur > 0) pct = Math.min(100, Math.round((pr.position_secs / dur) * 100));
    const compEntry = (typeof epCompCache !== 'undefined') ? epCompCache.get(anime.id) : null;
    const compSt = (ep.has_subtitles && compEntry && compEntry.episodes) ? compEntry.episodes[ep.id] : null;
    const compPct = (compSt && typeof compSt.pct === 'number') ? compSt.pct : null;
    const synKey = `${anime.id}/${ep.id}`;
    const cachedSyn = epSynopsisCache.get(synKey) || '';
    const fallbackDesc = [
      ep.duration_secs ? fmtClock(ep.duration_secs) : '',
      ep.has_subtitles ? 'JP Subtitles' : 'No subtitles',
      compPct !== null ? `${compPct}% understood` : '',
    ].filter(Boolean).join(' · ');

    const badgeHtml = isCur
      ? `<span class="ep-pop-thumb-badge"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="10" width="3" height="8" rx="1.5"/><rect x="10.5" y="5" width="3" height="14" rx="1.5"/><rect x="18" y="8" width="3" height="11" rx="1.5"/></svg>Now Playing</span>`
      : `<span class="ep-pop-thumb-badge"><span class="ep-pop-play-orb"><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg></span></span>`;

    return `
      <button type="button" class="ep-pop-row${isCur ? ' cur' : ''}${isExp ? ' expanded' : ''}" data-ep-pop-id="${esc(ep.id)}">
        <div class="ep-pop-row-hd">
          <span class="ep-pop-num">${pad(ep.number)}</span>
          <span class="ep-pop-title">${esc(cleanTitle)}</span>
          <span class="ep-pop-meta-r">
            ${ep.has_subtitles ? `<span class="ep-pop-comp" data-ep-comp-badge="${esc(anime.id)}|${esc(ep.id)}"${compPct === null ? ' hidden' : ''}>${compPct !== null ? `${compPct}%` : ''}</span>` : ''}
            ${pct > 0 ? `<span class="ep-pop-prog"><span class="ep-pop-prog-fill" style="width:${pct}%"></span></span>` : ''}
          </span>
        </div>
        <div class="ep-pop-body">
          <div class="ep-pop-thumb">
            <img src="${thumbSrc}" alt="" loading="lazy" onerror="${cover ? `this.onerror=null;this.src='${esc(cover)}'` : 'this.style.display=\'none\''}">
            ${badgeHtml}
          </div>
          <div class="ep-pop-desc">
            <div class="ep-pop-syn" data-ep-syn-slot="${esc(ep.id)}">${esc(cachedSyn || fallbackDesc)}</div>
            ${cachedSyn && fallbackDesc ? `<div class="ep-pop-submeta">${esc(fallbackDesc)}</div>` : ''}
          </div>
        </div>
      </button>`;
  }).join('');

  pop.innerHTML = `
    <div class="ep-pop-hd">
      <span class="ep-pop-series">${esc(anime.title)}</span>
      <div style="display:inline-flex;align-items:center;gap:6px;flex:none">
        ${seasonSelHtml}
        <button type="button" class="icon-btn" data-close-eps="1" aria-label="Close episodes" style="width:30px;height:30px;font-size:17px">×</button>
      </div>
    </div>
    <div class="ep-pop-list" id="ep-pop-list">${rowsHtml}</div>`;

  const epCloseBtn = pop.querySelector('[data-close-eps]');
  if (epCloseBtn) epCloseBtn.onclick = e => { e.stopPropagation(); closeSubEpPop(); };

  if ($('#ep-pop-season-sel')) {
    $('#ep-pop-season-sel').onchange = e => {
      e.stopPropagation();
      animeSeasonSel.set(anime.id, e.target.value);
      renderSubEpPop();
    };
  }

  // Lazily fetch cached synopsis for the currently expanded episode (0ms if cached, never auto-runs LLM)
  if (subEpPopExpandedId) {
    const slot = pop.querySelector(`[data-ep-syn-slot="${CSS.escape(subEpPopExpandedId)}"]`);
    fetchEpisodeSynopsisIntoPop(anime.id, subEpPopExpandedId, slot);
  }

  pop.querySelectorAll('[data-ep-pop-id]').forEach(row => {
    row.addEventListener('pointerenter', e => {
      if (e.pointerType === 'touch') return;
      const eid = row.dataset.epPopId;
      if (eid && eid !== subEpPopExpandedId) {
        subEpPopExpandedId = eid;
        pop.querySelectorAll('.ep-pop-row.expanded').forEach(r => r.classList.remove('expanded'));
        row.classList.add('expanded');
        const slot = row.querySelector('[data-ep-syn-slot]');
        fetchEpisodeSynopsisIntoPop(anime.id, eid, slot);
      }
    });
    row.onclick = e => {
      e.stopPropagation();
      const eid = row.dataset.epPopId;
      if (eid && anime) {
        closeSubEpPop();
        playAnime(anime.id, eid);
      }
    };
  });

  ensureAnimeEpComprehension(anime.id);
}

function toggleSubEpPop(anchorEl) {
  const pop = $('#sub-ep-pop');
  if (!pop || !currentTrack?.anime) return;
  const opening = pop.hidden;
  if (opening) {
    closeSubGearPop();
    const host = getSubGearHostStage();
    if (host) {
      if (pop.parentElement !== host) host.appendChild(pop);
      pop.classList.add('in-stage');
    } else {
      if (pop.parentElement !== document.body) document.body.appendChild(pop);
      pop.classList.remove('in-stage');
    }
    const isFromTop = !!(anchorEl && anchorEl.closest('.fs-hud'));
    pop.classList.toggle('from-top', isFromTop);
    subEpPopExpandedId = currentTrack?.ep?.id || null;
    renderSubEpPop();
    pop.hidden = false;
    $('#local-vid-wrap')?.classList.toggle('eps-open', pop.parentElement === $('#local-vid-wrap'));
    if (getActiveFsEl()) bumpFsHud(true);
    else if (pop.parentElement === $('#local-vid-wrap')) bumpLocalCinemaBar(true);
    syncMobileBackdrop();
    requestAnimationFrame(() => {
      const curRow = pop.querySelector('.ep-pop-row.cur');
      if (curRow) curRow.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  } else {
    closeSubEpPop();
  }
}

let animeRailChip = 'all';
let animeRailLastAnimeId = null;

function renderAnimeSideRail(scrollToCur = false) {
  const rail = $('#anime-side-rail');
  if (!rail) return;
  const anime = currentTrack?.anime;
  if (!anime) {
    rail.innerHTML = '';
    return;
  }
  const avail = (anime.episodes || []).filter(e => e.available);
  if (!avail.length) {
    rail.innerHTML = `<div class="yt-rail-strip"><div class="yt-rail-empty">No episodes available.</div></div>`;
    return;
  }
  const seasons = getSeasonListForAnime(avail);
  const curEp = currentTrack?.ep || null;
  const curEpId = curEp?.id || '';
  const curEpSeason = String((curEp?.season === undefined || curEp?.season === null) ? 1 : curEp.season);

  if (animeRailLastAnimeId !== anime.id) {
    animeRailLastAnimeId = anime.id;
    animeRailChip = seasons.length > 1 ? `season:${curEpSeason}` : 'all';
  }

  const chips = [{ id: 'all', label: `All (${avail.length})` }];
  if (seasons.length > 1) {
    seasons.forEach(s => {
      const lbl = String(s.label || `Season ${s.key}`).replace(/\s*[▾▼]\s*$/, '');
      chips.push({ id: `season:${s.key}`, label: lbl });
    });
  }
  chips.push({ id: 'unwatched', label: 'Unwatched' });
  chips.push({ id: 'watched', label: 'Watched' });
  if (!chips.some(c => c.id === animeRailChip)) animeRailChip = 'all';

  const getEpPct = ep => {
    const pr = getProgress(anime.id, ep.id);
    const dur = (pr && pr.duration_secs) || ep.duration_secs || 0;
    if (pr && pr.completions > 0 && (!pr.position_secs || pr.position_secs < 10)) return 100;
    if (pr && pr.position_secs > 0 && dur > 0) return Math.min(100, Math.round((pr.position_secs / dur) * 100));
    return 0;
  };

  let visible = avail;
  if (animeRailChip.startsWith('season:')) {
    const sKey = animeRailChip.slice(7);
    visible = avail.filter(ep => String((ep.season === undefined || ep.season === null) ? 1 : ep.season) === sKey);
  } else if (animeRailChip === 'unwatched') {
    visible = avail.filter(ep => getEpPct(ep) < 90);
  } else if (animeRailChip === 'watched') {
    visible = avail.filter(ep => getEpPct(ep) >= 90);
  }

  const cover = anime.has_cover ? coverUrl(anime) : '';
  const compEntry = (typeof epCompCache !== 'undefined') ? epCompCache.get(anime.id) : null;

  const chipsHtml = chips.map(c =>
    `<button type="button" class="yt-rail-chip${c.id === animeRailChip ? ' on' : ''}" data-anime-rail-chip="${esc(c.id)}">${esc(c.label)}</button>`
  ).join('');

  const cardsHtml = visible.length ? visible.map(ep => {
    const isCur = ep.id === curEpId;
    const sNum = (ep.season === undefined || ep.season === null) ? 1 : ep.season;
    const epTag = seasons.length > 1 ? `S${sNum}E${pad(ep.number)}` : `EP ${pad(ep.number)}`;
    const cleanTitle = (ep.title || '').replace(/\./g, ' ').replace(/\s*(1080p|720p|2160p|WEB-DL|BluRay|NF|DUAL|H\s*264|AAC.*|MSubs.*).*/i, '').trim() || `Episode ${pad(ep.number)}`;
    const displayTitle = cleanTitle.toLowerCase().startsWith(epTag.toLowerCase()) ? cleanTitle : `${epTag} · ${cleanTitle}`;
    const thumbSrc = `/api/thumb/${encodeURIComponent(anime.id)}/${encodeURIComponent(ep.id)}`;
    const pct = getEpPct(ep);
    const durStr = ep.duration_secs ? fmtClock(ep.duration_secs) : '';
    const statsParts = [];
    if (isCur) statsParts.push('Watching now');
    else if (pct >= 90) statsParts.push('Watched');
    else if (pct > 0) statsParts.push(`${pct}% watched`);
    if (ep.has_subtitles) statsParts.push('JP Subtitles');
    const compSt = (ep.has_subtitles && compEntry && compEntry.episodes) ? compEntry.episodes[ep.id] : null;
    const compHtml = (compSt && typeof compSt.pct === 'number' && typeof brainMeterHtml === 'function')
      ? brainMeterHtml(compSt.pct, 'sm', { extraClass: 'yt-brain-badge', title: `${compSt.pct}% known · ${compSt.unknown_unique} unknown words` })
      : '';
    return `
      <div class="yt-rail-card${isCur ? ' cur' : ''}" data-anime-rail-ep="${esc(ep.id)}" title="${esc(displayTitle)}">
        <div class="yt-rail-thumb">
          <img src="${thumbSrc}" alt="" loading="lazy" onerror="${cover ? `this.onerror=null;this.src='${esc(cover)}'` : 'this.style.display=\'none\''}">
          ${isCur ? `<span class="yt-rail-now">Now Playing</span>` : ''}
          ${durStr ? `<span class="yt-dur">${esc(durStr)}</span>` : ''}
          ${pct > 0 ? `<span class="yt-rail-prog"><span class="yt-rail-prog-fill" style="width:${pct}%"></span></span>` : ''}
        </div>
        <div class="yt-rail-meta">
          <div class="yt-rail-title">${esc(displayTitle)}</div>
          <div class="yt-rail-ch"><span>${esc(anime.title || '')}</span></div>
          ${statsParts.length ? `<div class="yt-rail-stats">${esc(statsParts.join(' · '))}</div>` : ''}
          ${ep.has_subtitles ? `<div class="yt-rail-comp" data-ep-rail-comp="${esc(anime.id)}|${esc(ep.id)}"${compHtml ? '' : ' hidden'}>${compHtml}</div>` : ''}
        </div>
      </div>`;
  }).join('') : `<div class="yt-rail-empty">No episodes match this filter.</div>`;

  rail.innerHTML = `
    <div class="yt-rail-chips-wrap shelf-carousel">
      <button type="button" class="shelf-edge left" data-shelf-dir="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
      <div class="yt-rail-chips" id="anime-rail-chips">${chipsHtml}</div>
      <button type="button" class="shelf-edge right" data-shelf-dir="1" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
    </div>
    <div class="yt-rail-strip" id="anime-rail-strip">${cardsHtml}</div>`;
  if (typeof initShelfCarousels === 'function') initShelfCarousels(rail);

  if (scrollToCur) {
    requestAnimationFrame(() => {
      const curCard = rail.querySelector('.yt-rail-card.cur');
      if (curCard) curCard.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  }
  ensureAnimeEpComprehension(anime.id);
}

if ($('#anime-side-rail')) {
  $('#anime-side-rail').addEventListener('click', e => {
    const chip = e.target.closest('[data-anime-rail-chip]');
    if (chip) {
      e.stopPropagation();
      animeRailChip = chip.dataset.animeRailChip || 'all';
      renderAnimeSideRail(false);
      return;
    }
    const scBtn = e.target.closest('[data-anime-rail-scroll]');
    if (scBtn) {
      e.stopPropagation();
      const chRow = $('#anime-rail-chips');
      if (chRow) chRow.scrollBy({ left: 180, behavior: 'smooth' });
      return;
    }
    const card = e.target.closest('[data-anime-rail-ep]');
    if (card && currentTrack?.anime) {
      e.stopPropagation();
      const eid = card.dataset.animeRailEp;
      if (eid && eid !== currentTrack?.ep?.id) {
        playAnime(currentTrack.anime.id, eid);
      }
    }
  });
}

function syncSubEpisodePicker() {
  syncNextEpBtn();
  renderAnimeSideRail(true);
  const pop = $('#sub-ep-pop');
  if (pop && !pop.hidden) renderSubEpPop();
}

/* ================= MAGNET SEEDER APP ================= */
let seedState = null;
let seedPollTimer = null;

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return v + ' B';
  if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
  if (v < 1024 * 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB';
  return (v / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function populateSeedSeriesSelect() {}

let lgActiveTab = 'logs'; // 'logs' | 'episodes' | 'edit' | 'audit' | 'health'
let lgLastData = null;
let lgAuditReport = null;
let lgAuditLoading = false;
let lgEventFilter = 'all';
let lgLastLibRev = 0;

let engineCoreFilter = 'all'; // 'all' | 'active' | 'attention'
let engineModalityFilter = 'all'; // 'all' | 'anime' | 'live_action' | 'movie'
let engineCoreSearch = '';
let engineSelectedCoreKey = ''; // '' = all cores
let engineSelectedStage = ''; // '' | 'acquire' | 'subtitles' | 'process' | 'ready'
let engineArmedKey = ''; // two-click delete confirmation
let engineIgnoredWarnings = new Set(); // persistent ignored warning/error keys (OVA missing subs, diags, cores)
const engineCliOutput = []; // local CLI command echoes (capped at 80)
let engineStatusTimer = 0;

function engineFeedback(msg, level = 'ok', stage = 'engine', item = '', logLine = true) {
  const lvl = (typeof level === 'boolean') ? (level ? 'err' : 'ok') : (level || 'ok');
  if (logLine && msg) {
    const cliLvl = lvl === 'err' ? 'error' : (lvl === 'warn' ? 'warn' : 'info');
    pushEngineCliLine(cliLvl, stage || 'engine', msg, item || '');
  }
  const bar = $('#engine-term-status');
  if (!bar) return;
  clearTimeout(engineStatusTimer);
  const tagMap = { ok: '[OK]', run: '[RUN]', warn: '[WARN]', err: '[ERR]' };
  const ts = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  bar.className = `engine-term-status st-${lvl}`;
  bar.hidden = false;
  bar.innerHTML = `${lvl === 'run' ? '<span class="cli-spin"></span>' : ''}<span class="engine-term-tag">${tagMap[lvl] || '[OK]'}</span><span class="engine-term-msg" title="${esc(msg)}">${esc(msg)}</span><span class="engine-term-ts">${ts}</span><button type="button" class="engine-term-x" aria-label="Dismiss">×</button>`;
  const closeBtn = bar.querySelector('.engine-term-x');
  if (closeBtn) closeBtn.onclick = () => { bar.hidden = true; clearTimeout(engineStatusTimer); };
  if (lvl === 'ok') {
    engineStatusTimer = setTimeout(() => { if (bar.classList.contains('st-ok')) bar.hidden = true; }, 7500);
  }
}

function engineWarnKeyEp(seriesId, epId) { return `sub:${seriesId}:${epId}`; }
function engineWarnKeyCore(coreKey) { return `core:${coreKey}`; }
function engineWarnKeyDiag(d) {
  return `diag:${d.jobId || ''}:${d.code || ''}:${String(d.summary || '').slice(0, 60)}`;
}
function isEngineDiagIgnored(d, coreKey = '') {
  if (coreKey && engineIgnoredWarnings.has(engineWarnKeyCore(coreKey))) return true;
  if (d.jobId && engineIgnoredWarnings.has(engineWarnKeyCore(`job:${d.jobId}`))) return true;
  return engineIgnoredWarnings.has(engineWarnKeyDiag(d));
}
async function setEngineIgnoreWarnings(keys, ignore = true, clearAll = false) {
  const list = Array.isArray(keys) ? keys.filter(Boolean) : (keys ? [keys] : []);
  try {
    const res = await api('/api/pipeline/ignore-warning', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keys: list, ignore, clear_all: clearAll }),
    });
    engineIgnoredWarnings = new Set(res.ignored_warnings || []);
    if (lgLastData) {
      lgLastData.ignored_warnings = res.ignored_warnings || [];
      drawPipelineState(lgLastData);
    }
    engineFeedback(clearAll ? 'Restored all ignored warnings' : (ignore ? 'Warning ignored' : 'Warning restored'), 'ok', 'engine');
  } catch (e) {
    engineFeedback(e.message || 'Could not update ignored warnings', 'err', 'engine');
  }
}

const enginePendingOps = new Map(); // opKey -> { key, title, stage, label, startedAt, jobId }
let engineBurstTimer = 0;
let engineBurstUntil = 0;

function startEngineBurstPoll(durationMs = 24000) {
  engineBurstUntil = Math.max(engineBurstUntil, Date.now() + durationMs);
  if (engineBurstTimer) return;
  engineBurstTimer = setInterval(() => {
    const hasActiveBackend = !!(lgLastData && (lgLastData.jobs || []).some(j => j.status === 'active'));
    if (curTab !== 'seed' || (Date.now() > engineBurstUntil && enginePendingOps.size === 0 && !hasActiveBackend)) {
      clearInterval(engineBurstTimer);
      engineBurstTimer = 0;
      return;
    }
    if (enginePendingOps.size > 0 && lgLastData) drawPipelineState(lgLastData);
    refreshSeedStatus();
  }, 1200);
}

function beginEnginePendingOp(opKey, info) {
  enginePendingOps.set(opKey, { ...info, startedAt: Date.now() });
  pushEngineCliLine('info', info.stage || 'engine', `▶ ${info.label}`, info.item || '');
  engineFeedback(info.label, 'run', info.stage || 'engine', info.item || '', false);
  if (info.switchToLogs !== false) lgActiveTab = 'logs';
  if (lgLastData) drawPipelineState(lgLastData);
  startEngineBurstPoll(28000);
}

function endEnginePendingOp(opKey, ok, summary, stage = 'engine', item = '') {
  enginePendingOps.delete(opKey);
  if (summary) {
    pushEngineCliLine(ok ? 'info' : 'error', stage, `${ok ? '✓' : '✕'} ${summary}`, item);
    engineFeedback(summary, ok ? 'ok' : 'err', stage, item, false);
  }
  if (lgLastData) drawPipelineState(lgLastData);
}

function pushEngineCliLine(level, stage, message, item = '') {
  engineCliOutput.push({
    ts: Math.floor(Date.now() / 1000),
    level,
    stage,
    item,
    message,
  });
  if (engineCliOutput.length > 80) engineCliOutput.splice(0, engineCliOutput.length - 80);
}

function fmtStageDur(st) {
  if (!st || !st.started_at) return '';
  const end = st.finished_at || Math.floor(Date.now() / 1000);
  const s = Math.max(0, end - st.started_at);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m${s % 60}s`;
}

function fmtEventTime(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function updateSeedNavBadge(jobs, cores = null) {
  const b = $('#seed-nav-badge');
  if (!b) return;
  const list = jobs || [];
  const activeCnt = cores
    ? cores.filter(c => c.status === 'active').length
    : list.filter(j => j.status === 'active').length;
  const warnCnt = cores
    ? cores.filter(c => c.status === 'attention' || c.status === 'failed').length
    : list.filter(j => (j.status === 'needs_attention' || j.status === 'failed') && !engineIgnoredWarnings.has(engineWarnKeyCore(j.resolved_series_id || `job:${j.id}`))).length;
  if (activeCnt > 0) {
    b.hidden = false;
    b.className = 'seed-nav-badge';
    b.textContent = String(activeCnt);
  } else if (warnCnt > 0) {
    b.hidden = false;
    b.className = 'seed-nav-badge warn';
    b.textContent = String(warnCnt);
  } else {
    b.hidden = true;
  }
}

function drawSeedState(st) {
  if (st && !st.jobs) {
    seedState = st;
    if (st.ingest_jobs) state.ingest_jobs = st.ingest_jobs;
    refreshSeedStatus();
    return;
  }
  drawPipelineState(st);
}

const LG_IC = {
  wrench: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
  magnet: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15v-5a6 6 0 0 1 12 0v5"/><path d="M6 15h4v4H6z"/><path d="M14 15h4v4h-4z"/></svg>`,
  open: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
  retry: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`,
  pause: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`,
  play: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>`,
};

function fmtAgoShort(ts) {
  if (!ts) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m${diff % 60}s ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

function coreMediaTagInfo(mt) {
  const raw = String(mt || 'anime').toLowerCase();
  if (raw === 'live_action') return { code: 'LIVE', label: 'Live Action', cls: 'mt-live', group: 'live_action' };
  if (raw === 'movie') return { code: 'MOVIE', label: 'Movie', cls: 'mt-movie', group: 'movie' };
  if (raw === 'anime_movie') return { code: 'FILM', label: 'Anime Movie', cls: 'mt-amovie', group: 'movie' };
  return { code: 'ANIME', label: 'Anime', cls: 'mt-anime', group: 'anime' };
}

function buildEngineCores(jobs, library) {
  const byKey = new Map();
  const libList = (library || []).filter(a => a && a.id && a.id !== 'example-japanese-stories');

  for (const s of libList) {
    const eps = s.episodes || [];
    const readyEps = eps.filter(e => e.available);
    const ready = readyEps.length;
    const subs = readyEps.filter(e => e.has_subtitles).length;
    const coreIgnored = engineIgnoredWarnings.has(engineWarnKeyCore(s.id));
    const missingSubEps = readyEps.filter(e => !e.has_subtitles && !coreIgnored && !engineIgnoredWarnings.has(engineWarnKeyEp(s.id, e.id)));
    const ignoredSubEps = readyEps.filter(e => !e.has_subtitles && (coreIgnored || engineIgnoredWarnings.has(engineWarnKeyEp(s.id, e.id))));
    const missingSubs = missingSubEps.length;
    byKey.set(s.id, {
      key: s.id,
      seriesId: s.id,
      series: s,
      job: null,
      jobs: [],
      title: s.title || s.id,
      jpTitle: s.jp_title || '',
      mediaType: s.media_type || 'anime',
      coverSrc: s.has_cover ? coverUrl(s) : '',
      epCount: eps.length,
      readyCount: ready,
      subCount: subs,
      missingSubs,
      missingSubEps,
      ignoredSubCount: ignoredSubEps.length,
      coreIgnored,
      status: missingSubs > 0 ? 'attention' : (ready > 0 ? 'ready' : 'pending'),
    });
  }

  const jobTitleOf = j => {
    const ps = j && j.parsed_series;
    const psTitle = typeof ps === 'string' ? ps : (ps && typeof ps === 'object' ? (ps.title || '') : '');
    return String((j && j.anilist_title) || psTitle || (j && j.raw_name) || (j && j.id) || '');
  };

  const sortedJobs = (jobs || []).slice().sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  for (const j of sortedJobs) {
    const k = (j.resolved_series_id && byKey.has(j.resolved_series_id))
      ? j.resolved_series_id
      : (j.resolved_series_id || `job:${j.id}`);
    let core = byKey.get(k);
    if (!core) {
      core = {
        key: k,
        seriesId: j.resolved_series_id || '',
        series: null,
        job: j,
        jobs: [j],
        title: jobTitleOf(j),
        jpTitle: String(j.anilist_native || ''),
        mediaType: 'anime',
        coverSrc: '',
        epCount: (j.items || []).filter(i => i.included).length,
        readyCount: 0,
        subCount: 0,
        missingSubs: 0,
        missingSubEps: [],
        ignoredSubCount: 0,
        coreIgnored: engineIgnoredWarnings.has(engineWarnKeyCore(k)),
        status: j.status || 'active',
      };
      byKey.set(k, core);
    } else {
      core.jobs.push(j);
      const prio = st => st === 'active' ? 4 : (st === 'failed' ? 3 : (st === 'needs_attention' ? 2 : 1));
      if (!core.job || prio(j.status) > prio(core.job.status)) {
        core.job = j;
      }
    }
  }

  const cores = [];
  for (const c of byKey.values()) {
    const j = c.job;
    const jStages = new Map(((j && j.stages) || []).map(st => [st.key, st]));

    const isCoreIgnored = !!c.coreIgnored || engineIgnoredWarnings.has(engineWarnKeyCore(c.key));
    const activeJobDiags = (j && Array.isArray(j.diagnostics))
      ? j.diagnostics.filter(d => d.code !== 'STUCK_LOOP' && !isEngineDiagIgnored({ ...d, jobId: j.id }, c.key))
      : [];
    const hardTechDiags = activeJobDiags.filter(d => d.code !== 'SUB_MISSING');
    const isSilentHealing = !!(j && (j.auto_heal_attempts || 0) < 3 && hardTechDiags.some(d =>
      ['R2_UPLOAD_ERR', 'PROCESS_ERR', 'INTERRUPTED', 'SUB_DUP_HASH', 'ACQUIRE_ERR'].includes(d.code)));
    const hasHardDeadEnd = !isCoreIgnored && !isSilentHealing && (
      hardTechDiags.some(d => d.severity === 'error' || d.code === 'MEDIA_CORRUPT')
      || (j && j.status === 'failed' && !j.dead_end && hardTechDiags.length > 0)
    );
    // Direction 3 "gtg" triage: shows with working JP subs are Ready (green);
    // only a complete brick wall (0 JP subs across the show, or unrecoverable technical error) raises Attention.
    const hasNoSubsBrickWall = !isCoreIgnored && c.readyCount > 0 && c.subCount === 0 && c.missingSubs > 0;

    const s1 = jStages.get('acquire') || {
      key: 'acquire',
      label: 'Acquire',
      status: c.series ? 'done' : 'pending',
      detail: c.series ? `${coreMediaTagInfo(c.mediaType).label}${c.series.imdb_id ? ` · ${c.series.imdb_id}` : ''}` : 'Waiting',
    };
    const rawS2 = jStages.get('subtitles');
    const s2 = rawS2
      ? { ...rawS2, status: (rawS2.status === 'warning' && !hasNoSubsBrickWall && (c.subCount > 0 || isCoreIgnored || c.ignoredSubCount > 0)) ? 'done' : rawS2.status }
      : {
          key: 'subtitles',
          label: 'Subtitles',
          status: c.readyCount === 0 ? 'pending' : (hasNoSubsBrickWall ? 'warning' : 'done'),
          detail: c.readyCount > 0 ? `${c.subCount}/${c.readyCount} JP subs` : 'No media',
        };
    const s3 = jStages.get('process') || {
      key: 'process',
      label: 'Process',
      status: c.readyCount > 0 ? 'done' : 'pending',
      detail: c.readyCount > 0 ? 'Tokens & R2' : 'Pending',
    };
    const rawS4 = jStages.get('ready');
    const s4 = rawS4
      ? { ...rawS4, status: (rawS4.status === 'warning' && !hasNoSubsBrickWall && !hasHardDeadEnd) ? 'done' : rawS4.status }
      : {
          key: 'ready',
          label: 'Ready',
          status: c.readyCount > 0 ? (hasNoSubsBrickWall ? 'warning' : 'done') : 'pending',
          detail: c.readyCount > 0 ? `${c.readyCount} eps` : 'Empty',
        };
    c.stages = [s1, s2, s3, s4];
    c.coreIgnored = isCoreIgnored;

    if (j && j.status === 'active') c.status = 'active';
    else if (hasHardDeadEnd) c.status = 'failed';
    else if (hasNoSubsBrickWall) c.status = 'attention';
    else if (c.readyCount > 0 || (j && j.status === 'complete')) c.status = 'ready';
    else c.status = 'pending';

    cores.push(c);
  }

  const rank = st => st === 'active' ? 0 : st === 'failed' ? 1 : st === 'attention' ? 2 : st === 'ready' ? 3 : 4;
  cores.sort((a, b) => rank(a.status) - rank(b.status) || String(a.title || '').localeCompare(String(b.title || '')));
  return cores;
}

function openEngineImportModal() {
  const m = $('#engine-import-modal');
  if (!m) return;
  m.hidden = false;
  setTimeout(() => $('#seed-magnet-inp')?.focus(), 40);
}
function closeEngineImportModal() {
  const m = $('#engine-import-modal');
  if (m) m.hidden = true;
}

function drawPipelineState(data) {
  if (!data) return;
  lgLastData = data;
  const st = data.seeder || {};
  const jobs = data.jobs || [];
  const health = data.health || null;
  seedState = st;

  if (data.library_rev && lgLastLibRev && data.library_rev !== lgLastLibRev) {
    lgLastLibRev = data.library_rev;
    loadState().then(() => {
      if (curTab === 'anime') renderAnimeView();
      if (curTab === 'seed' && lgLastData) drawPipelineState(lgLastData);
      ensureSeriesComprehension(true);
    }).catch(() => {});
  } else if (data.library_rev) {
    lgLastLibRev = data.library_rev;
  }

  if (Array.isArray(data.ignored_warnings)) {
    engineIgnoredWarnings = new Set(data.ignored_warnings);
  }
  const cores = buildEngineCores(jobs, state.library || []);
  updateSeedNavBadge(jobs, cores);

  const dot = $('#seed-dot');
  const lbl = $('#seed-engine-lbl');
  const startBtn = $('#seed-start-btn');
  if (dot && lbl) {
    const healedN = Number(data.auto_healed || 0);
    const healedBadge = healedN > 0 ? ` · <span style="color:#4ADE80">healed ${healedN}</span>` : '';
    const hardFailCnt = cores.filter(c => c.status === 'failed').length;
    if (!st.aria2_available) {
      dot.className = 'seed-dot warn';
      lbl.innerHTML = '<b>aria2c missing</b> · <code>brew install aria2</code>';
      if (startBtn) startBtn.hidden = true;
    } else if (hardFailCnt > 0) {
      dot.className = 'seed-dot err';
      lbl.innerHTML = `aria2 <b>${esc(st.version || 'ready')}</b> · <span style="color:#FB7185;font-weight:700">${hardFailCnt} dead end</span>${healedBadge}`;
      if (startBtn) startBtn.hidden = true;
    } else if (st.daemon_running) {
      dot.className = 'seed-dot on';
      lbl.innerHTML = `aria2 <b>${esc(st.version || 'ready')}</b> · autonomous${healedBadge}`;
      if (startBtn) startBtn.hidden = true;
    } else {
      dot.className = 'seed-dot';
      lbl.innerHTML = `aria2 <b>standby</b>${healedBadge}`;
      if (startBtn) startBtn.hidden = false;
    }
  }
  if ($('#seed-up-spd')) $('#seed-up-spd').textContent = fmtBytes(st.global_upload_speed) + '/s';
  if ($('#seed-dn-spd')) $('#seed-dn-spd').textContent = fmtBytes(st.global_download_speed) + '/s';
  if ($('#seed-act-cnt')) $('#seed-act-cnt').textContent = String(jobs.filter(j => j.status === 'active').length);

  const r2El = $('#seed-r2-stat');
  if (r2El && data.r2_storage) {
    const gb = Number(data.r2_storage.gb || 0);
    const cost = Number(data.r2_storage.monthly_cost_usd || 0);
    const costStr = cost <= 0.004 ? 'free' : `$${cost.toFixed(2)}/mo`;
    const offStr = data.r2_storage.offload_status ? ` · <span style="color:#38BDF8">${esc(data.r2_storage.offload_status)}</span>` : '';
    r2El.hidden = false;
    r2El.innerHTML = `R2 <b>${gb.toFixed(2)} GB</b> (${costStr})${offStr}`;
    r2El.title = `${data.r2_storage.file_count || 0} files on R2 · $0.015/GB-mo after 10 GB free tier`;
  }

  const activeCnt = cores.filter(c => c.status === 'active').length;
  const attnCnt = cores.filter(c => c.status === 'attention' || c.status === 'failed').length;
  const doneJobs = jobs.filter(j => j.status === 'complete');

  if ($('#engine-core-cnt')) $('#engine-core-cnt').textContent = String(cores.length);
  if ($('#ec-cnt-all')) $('#ec-cnt-all').textContent = String(cores.length);
  if ($('#lg-cnt-active')) $('#lg-cnt-active').textContent = String(activeCnt);
  if ($('#lg-cnt-attention')) $('#lg-cnt-attention').textContent = String(attnCnt);
  if ($('#lg-clear-done-btn')) $('#lg-clear-done-btn').hidden = doneJobs.length === 0;

  $$('#engine-core-filters .lg-tab').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.coreFilter === engineCoreFilter);
  });
  $$('#engine-cli-tabs .lg-tab').forEach(btn => {
    btn.classList.toggle('on', btn.dataset.cliTab === lgActiveTab);
  });

  renderEngineCoreGrid(cores);

  const cliEl = $('#seed-list');
  if (!cliEl) return;
  if (document.activeElement && cliEl.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    return;
  }
  renderEngineCliPane(cores, data, health);
}

function renderEngineCoreGrid(cores) {
  const grid = $('#engine-core-grid');
  if (!grid) return;

  const q = (engineCoreSearch || '').trim().toLowerCase();
  const filtered = cores.filter(c => {
    const mt = coreMediaTagInfo(c.mediaType);
    if (engineCoreFilter === 'active' && c.status !== 'active') return false;
    if (engineCoreFilter === 'attention' && c.status !== 'attention' && c.status !== 'failed') return false;
    if (engineModalityFilter === 'anime' && c.mediaType !== 'anime' && c.mediaType !== 'anime_movie') return false;
    if (engineModalityFilter === 'live_action' && c.mediaType !== 'live_action') return false;
    if (engineModalityFilter === 'movie' && c.mediaType !== 'movie' && c.mediaType !== 'anime_movie') return false;
    if (q) {
      const hay = `${c.title} ${c.jpTitle} ${c.key} ${mt.label}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const addTileHtml = `
    <button type="button" class="cpu-core cpu-core-add" id="engine-add-core-btn" title="Import Torrent / Magnet or Upload Local Media">
      <div class="cpu-core-plus">+</div>
      <div class="cpu-core-add-lbl">Import / Upload</div>
      <div class="cpu-core-add-sub">magnet · .torrent · local</div>
    </button>`;

  const coreTilesHtml = filtered.map(c => {
    const mt = coreMediaTagInfo(c.mediaType);
    const isSel = engineSelectedCoreKey === c.key;
    const subText = c.job && c.job.status === 'active'
      ? (c.job.active_step || `${c.readyCount} eps · running`)
      : `${c.readyCount} ep · ${c.subCount} sub${c.missingSubs ? ` (${c.missingSubs}!)` : ''}`;

    return `
      <div class="cpu-core st-${esc(c.status)}${isSel ? ' is-selected' : ''}" data-core-open="${esc(c.key)}" tabindex="0" title="${esc(c.title)} — click to inspect in CLI">
        ${c.coverSrc ? `<img class="cpu-core-bg" src="${esc(c.coverSrc)}" alt="" loading="lazy">` : ''}
        <div class="cpu-core-scrim"></div>
        <div class="cpu-core-top">
          <span class="cpu-core-mtag ${mt.cls}">${mt.code}</span>
          <span class="cpu-core-led ${esc(c.status)}"></span>
        </div>
        <div class="cpu-core-mid">
          <div class="cpu-core-name">${esc(c.title)}</div>
          <div class="cpu-core-sub">${esc(subText)}</div>
        </div>
        <div class="cpu-core-bot" title="Stages: 1.Acquire · 2.Subtitles · 3.Process · 4.Ready">
          ${c.stages.map(st => `<span class="cpu-mini-st ${esc(st.status || 'pending')}"></span>`).join('')}
        </div>
      </div>`;
  }).join('');

  const nextHtml = addTileHtml + coreTilesHtml;
  if (grid._lastHtml === nextHtml) return;
  grid._lastHtml = nextHtml;
  grid.innerHTML = nextHtml;

  const addBtn = $('#engine-add-core-btn');
  if (addBtn) addBtn.onclick = () => openEngineImportModal();

  grid.querySelectorAll('[data-core-open]').forEach(el => {
    const activate = () => {
      const k = el.dataset.coreOpen;
      engineSelectedCoreKey = (engineSelectedCoreKey === k) ? '' : k;
      engineSelectedStage = '';
      engineArmedKey = '';
      if (lgActiveTab === 'audit' || lgActiveTab === 'health') lgActiveTab = 'logs';
      if (lgLastData) drawPipelineState(lgLastData);
    };
    el.onclick = activate;
    el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } };
  });
}

async function runEngineStageAction(core, act, btn) {
  const sid = core.seriesId;
  const job = core.job;
  if (act === 'edit') {
    engineSelectedCoreKey = core.key;
    lgActiveTab = 'edit';
    if (lgLastData) drawPipelineState(lgLastData);
    return;
  }
  if (act === 'open' && sid) {
    selectedAnimeId = sid;
    setTab('anime');
    return;
  }
  if (act === 'upload' && sid) {
    triggerEngineSubUpload(sid, '');
    return;
  }
  if (act === 'folder' && sid) {
    try { await api(`/api/anime/${encodeURIComponent(sid)}/open-folder`, { method: 'POST' }); engineFeedback('Opened folder', 'ok', 'engine', sid); }
    catch (e) { engineFeedback(e.message || 'Could not open folder', 'err', 'engine', sid); }
    return;
  }
  if (btn) btn.disabled = true;
  const opKey = `${sid || core.key}:${act}`;
  const labelMap = {
    refetch: `Refreshing metadata · ${core.title}…`,
    match: `Matching JP subs · ${core.title}…`,
    resync: `2-pass sync · ${core.title}…`,
    process: `Processing & R2 verify · ${core.title}…`,
    seed: `Starting seeder · ${core.title}…`,
  };
  beginEnginePendingOp(opKey, {
    title: core.title,
    stage: act === 'match' || act === 'resync' ? 'subtitles' : (act === 'refetch' ? 'acquire' : 'process'),
    label: labelMap[act] || `Running ${act} · ${core.title}…`,
    item: sid || core.key,
    jobId: job?.id || '',
  });
  try {
    if (act === 'refetch') {
      if (sid) {
        const res = await api(`/api/anime/${encodeURIComponent(sid)}/meta`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_from_db: true }),
        });
        if (res.library) { state.library = res.library; renderAnimeView(); }
        endEnginePendingOp(opKey, true, `Metadata refreshed (${res.series?.title || core.title})`, 'acquire', sid);
      } else if (job) {
        await api(`/api/pipeline/jobs/${encodeURIComponent(job.id)}/retry`, { method: 'POST', body: JSON.stringify({ stage: 'acquire' }) });
        endEnginePendingOp(opKey, true, `Queued Stage 01 Acquire · ${core.title}`, 'acquire', core.key);
      }
    } else if (act === 'match') {
      if (job && !sid) {
        await api(`/api/pipeline/jobs/${encodeURIComponent(job.id)}/retry`, { method: 'POST', body: JSON.stringify({ stage: 'subtitles', force_resub: true }) });
        endEnginePendingOp(opKey, true, `Queued subtitle re-match · ${core.title}`, 'subtitles', core.key);
      } else if (sid) {
        const res = await api('/api/subs/match-kitsunekko', { method: 'POST', body: JSON.stringify({ anime_id: sid }) });
        if (res.library) { state.library = res.library; renderAnimeView(); }
        const m = res.match || {};
        const dl = Number(m.downloaded || 0), sk = Number(m.skipped_existing || 0), unm = Number(m.unmatched || 0);
        const msg = `Subs: ${dl} matched, ${sk} ready${unm ? `, ${unm} unmatched` : ''}`;
        endEnginePendingOp(opKey, true, msg, 'subtitles', sid);
      }
    } else if (act === 'resync') {
      if (job) {
        await api(`/api/pipeline/jobs/${encodeURIComponent(job.id)}/retry`, { method: 'POST', body: JSON.stringify({ stage: 'subtitles', force_resync: true }) });
      } else if (sid) {
        await api('/api/pipeline/repair', { method: 'POST', body: JSON.stringify({ series_id: sid, force_resync: true }) });
      }
      endEnginePendingOp(opKey, true, `Queued 2-pass sync · ${core.title}`, 'subtitles', sid || core.key);
    } else if (act === 'process') {
      if (job) {
        await api(`/api/pipeline/jobs/${encodeURIComponent(job.id)}/retry`, { method: 'POST', body: JSON.stringify({ stage: 'process', force_retokenize: true }) });
      } else if (sid) {
        await api('/api/pipeline/repair', { method: 'POST', body: JSON.stringify({ series_id: sid }) });
      }
      endEnginePendingOp(opKey, true, `Queued Stage 03 Process · ${core.title}`, 'process', sid || core.key);
    } else if (act === 'seed' && sid) {
      const res = await api('/api/seeder/seed-series', { method: 'POST', body: JSON.stringify({ anime_id: sid }) });
      if (res.created?.magnet) {
        navigator.clipboard?.writeText(res.created.magnet).catch(() => {});
        endEnginePendingOp(opKey, true, `Seeding ${res.created.name} · magnet copied`, 'process', sid);
      } else {
        endEnginePendingOp(opKey, true, `Seeding started · ${core.title}`, 'process', sid);
      }
    }
    startEngineBurstPoll(24000);
    refreshSeedStatus();
  } catch (err) {
    endEnginePendingOp(opKey, false, err.message || 'Action failed', act, sid || core.key);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderEngineCliPane(cores, data, health) {
  const cliEl = $('#seed-list');
  if (!cliEl) return;
  const selCore = cores.find(c => c.key === engineSelectedCoreKey) || null;

  const titleEl = $('#engine-cli-title');
  const subEl = $('#engine-cli-sub');
  if (titleEl) {
    titleEl.textContent = selCore
      ? `sango@engine:~/${selCore.seriesId || selCore.key}${engineSelectedStage ? '/' + engineSelectedStage : ''}$`
      : 'sango@engine:~/all$';
  }
  if (subEl) {
    if (selCore) {
      subEl.innerHTML = `${esc(selCore.title)} · <button type="button" class="seed-btn sec xs" id="engine-cli-all-btn" style="height:20px;padding:0 6px;font-size:10px">show all</button>`;
      const allBtn = $('#engine-cli-all-btn');
      if (allBtn) allBtn.onclick = () => {
        engineSelectedCoreKey = '';
        engineSelectedStage = '';
        if (lgLastData) drawPipelineState(lgLastData);
      };
    } else {
      subEl.textContent = `${cores.length} cores · live daemon stream`;
    }
  }

  const paneKey = `${lgActiveTab}:${engineSelectedCoreKey}:${lgEventFilter}:${engineSelectedStage}`;
  if (!cliEl._scrollBound) {
    cliEl._scrollBound = true;
    cliEl._pinnedBottom = true;
    cliEl.addEventListener('scroll', () => {
      if (lgActiveTab !== 'logs') return;
      cliEl._pinnedBottom = (cliEl.scrollHeight - cliEl.scrollTop - cliEl.clientHeight) <= 44;
    }, { passive: true });
  }
  const paneChanged = cliEl._lastPaneKey !== paneKey;
  if (paneChanged) {
    cliEl._lastPaneKey = paneKey;
    cliEl._lastHtml = '';
    cliEl._lastHeadHtml = '';
    cliEl._renderedEvKeys = [];
    if (lgActiveTab === 'logs') cliEl._pinnedBottom = true;
  }
  const savedTop = cliEl.scrollTop;

  if (lgActiveTab === 'audit') {
    renderLgAuditTab(cliEl);
    cliEl.scrollTop = savedTop;
    return;
  }
  if (lgActiveTab === 'health') {
    cliEl._lastHtml = '';
    renderLgHealthTab(cliEl, health);
    cliEl.scrollTop = savedTop;
    return;
  }
  if (lgActiveTab === 'episodes') {
    renderEngineEpisodesTab(cliEl, selCore);
    cliEl.scrollTop = savedTop;
    return;
  }
  if (lgActiveTab === 'edit') {
    renderEngineEditTab(cliEl, selCore);
    cliEl.scrollTop = savedTop;
    return;
  }

  const jobs = data.jobs || [];
  const targetJobs = selCore ? selCore.jobs : jobs;

  const diags = [];
  const seenDiag = new Set();
  let activeJob = null;
  for (const j of targetJobs) {
    if (j.status === 'active' && !activeJob) activeJob = j;
    const ps = j.parsed_series;
    const psT = typeof ps === 'string' ? ps : (ps && ps.title ? ps.title : '');
    const cKey = j.resolved_series_id || `job:${j.id}`;
    for (const d of (j.diagnostics || [])) {
      if (d.code === 'STUCK_LOOP') continue;
      // In overview mode, only surface dead ends for cores that actually need attention/failed (gtg cores stay quiet!)
      const coreObj = cores.find(cc => cc.key === cKey);
      if (!selCore && coreObj && coreObj.status === 'ready') continue;
      const enriched = { ...d, jobId: j.id, jobTitle: j.anilist_title || psT || j.raw_name, coreKey: cKey };
      const dedupKey = `${cKey}::${d.code || ''}`;
      if (!isEngineDiagIgnored(enriched, cKey) && !seenDiag.has(dedupKey)) {
        seenDiag.add(dedupKey);
        diags.push(enriched);
      }
    }
  }

  const events = [];
  for (const j of targetJobs) {
    const ps = j.parsed_series;
    const psT = typeof ps === 'string' ? ps : (ps && ps.title ? ps.title : '');
    const jTag = j.resolved_series_id || psT || j.id;
    for (const ev of (j.events || [])) {
      events.push({ ...ev, coreTag: jTag });
    }
  }
  for (const ev of engineCliOutput) {
    if (!selCore || !ev.item || ev.item === selCore.seriesId || ev.item === selCore.key) {
      events.push({ ...ev, coreTag: ev.item || 'cli' });
    }
  }
  events.sort((a, b) => (a.ts || 0) - (b.ts || 0));

  const filteredEvs = events.filter(ev => {
    if (lgEventFilter === 'issues' && ev.level !== 'warn' && ev.level !== 'error') return false;
    if (engineSelectedStage && ev.stage && ev.stage !== engineSelectedStage) return false;
    return true;
  }).slice(-200);

  let html = '';

  if (selCore) {
    const hasCoreWarn = selCore.status === 'attention' || selCore.status === 'failed' || selCore.missingSubs > 0;
    const hasCoreIgn = selCore.coreIgnored || (selCore.ignoredSubCount > 0);
    html += `<div class="engine-cli-quickstrip">
      <button type="button" class="seed-btn sec xs" data-cli-act="refetch" title="Refetch metadata &amp; art from Unified DB">refetch</button>
      <button type="button" class="seed-btn sec xs" data-cli-act="match" title="Match human JP subtitles">match subs</button>
      <button type="button" class="seed-btn sec xs" data-cli-act="resync" title="Force 2-pass audio sync">sync</button>
      <button type="button" class="seed-btn sec xs" data-cli-act="process" title="Re-tokenize &amp; verify R2">process</button>
      ${selCore.seriesId ? `<button type="button" class="seed-btn glass-accent xs" data-cli-act="open">open</button>` : ''}
      ${selCore.seriesId ? `<button type="button" class="seed-btn sec xs" data-cli-act="upload" title="Attach JP .srt/.ass/.vtt/.zip directly to this show">upload sub</button>` : ''}
      ${selCore.seriesId ? `<button type="button" class="seed-btn sec xs" data-cli-act="edit">edit</button>` : ''}
      ${hasCoreWarn ? `<button type="button" class="seed-btn sec xs" data-cli-ignore-core="${esc(selCore.key)}" title="Ignore all warnings/missing-sub notices on this core">ignore warn</button>` : ''}
      ${hasCoreIgn ? `<button type="button" class="seed-btn sec xs" data-cli-restore-core="${esc(selCore.key)}" title="Restore ignored warnings on this core">restore warn</button>` : ''}
    </div>`;
  }

  html += `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-bottom:6px;border-bottom:1px solid rgba(255,255,255,.07)">
    <button type="button" class="seed-btn sec xs${lgEventFilter === 'all' ? ' glass-accent' : ''}" data-lg-evf="all">all (${events.length})</button>
    <button type="button" class="seed-btn sec xs${lgEventFilter === 'issues' ? ' warn' : ''}" data-lg-evf="issues">warn / err</button>
    ${engineSelectedStage ? `<span class="seed-badge">stage: ${esc(engineSelectedStage)}</span><button type="button" class="seed-btn sec xs" id="engine-clr-stage">× stage</button>` : ''}
    <span class="sp"></span>
    ${engineIgnoredWarnings.size > 0 ? `<button type="button" class="seed-btn sec xs" id="engine-restore-all-ign" title="Restore all ignored warnings">ignored (${engineIgnoredWarnings.size}) · reset</button>` : ''}
    ${selCore && selCore.job ? `<button type="button" class="seed-btn sec xs" data-cli-quick="retry-all">retry all</button>` : ''}
  </div>`;

  const pendingList = [...enginePendingOps.values()];
  for (const op of pendingList) {
    const elapsed = Math.max(0, Math.round((Date.now() - op.startedAt) / 1000));
    html += `<div class="cli-live-step" style="border-radius:7px;border:1px solid rgba(56,189,248,.42);background:rgba(56,189,248,.12)">
      <span class="cli-spin"></span>
      <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>[${esc((op.stage || 'run').toUpperCase())}]</b> ${esc(op.label)}</span>
      <span style="font-variant-numeric:tabular-nums;opacity:.85">${elapsed}s</span>
    </div>`;
  }
  if (activeJob) {
    const pct = activeJob.total_bytes > 0 ? Math.min(100, (activeJob.completed_bytes / activeJob.total_bytes) * 100) : 0;
    html += `<div class="cli-live-step" style="border-radius:7px;border:1px solid rgba(56,189,248,.28)">
      <span class="cli-spin"></span>
      <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(activeJob.active_step || activeJob.raw_name)}</span>
      <span>${activeJob.download_speed ? `↓ ${fmtBytes(activeJob.download_speed)}/s` : ''} ${pct > 0 ? `${pct.toFixed(1)}%` : ''}</span>
    </div>`;
  }

  if (selCore && selCore.missingSubEps && selCore.missingSubEps.length > 0) {
    const epSample = selCore.missingSubEps.slice(0, 3).map(e => `S${e.season || 1}E${pad(e.number)}`).join(', ');
    const moreN = selCore.missingSubEps.length > 3 ? ` +${selCore.missingSubEps.length - 3}` : '';
    const firstEpId = selCore.missingSubEps.length === 1 ? selCore.missingSubEps[0].id : '';
    html += `<div class="cli-diags" style="padding:0;border:0;background:transparent">
      <div class="cli-diag sev-warn">
        <div class="cli-diag-txt">
          <b>[SUB_MISSING]</b> ${selCore.missingSubEps.length} ep missing JP subs (${esc(epSample + moreN)})
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;flex:none">
          <button type="button" class="seed-btn warn xs" data-cli-act="match">match subs</button>
          <button type="button" class="seed-btn glass-accent xs" data-upload-sub-series="${esc(selCore.seriesId)}" data-upload-sub-ep="${esc(firstEpId)}" title="Upload .srt/.ass/.vtt/.zip directly">upload sub</button>
          <button type="button" class="seed-btn sec xs" data-ignore-missing-subs="${esc(selCore.seriesId)}">ignore</button>
        </div>
      </div>
    </div>`;
  }

  if (diags.length) {
    html += `<div class="cli-diags" style="padding:0;border:0;background:transparent">${diags.slice(0, 6).map(d => {
      const diagSid = (d.coreKey && !String(d.coreKey).startsWith('job:')) ? d.coreKey : '';
      return `
      <div class="cli-diag sev-${esc(d.severity || 'warn')}">
        <div class="cli-diag-txt">
          <b>[${esc(d.code || 'DIAG')}]</b> ${!selCore && d.jobTitle ? `<span style="color:#fff">${esc(d.jobTitle)}</span> · ` : ''}${esc(d.summary || '')}
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;flex:none">
          ${(() => {
            const stg = d.code === 'SUB_MISSING' ? 'subtitles' : (d.stage || 'all');
            const isRunning = enginePendingOps.has(`diag:${d.jobId}:${stg}`) || (activeJob && activeJob.id === d.jobId);
            const lbl = d.code === 'SUB_MISSING'
              ? (isRunning ? 'matching…' : 'match subs')
              : (isRunning ? 'retrying…' : 'retry');
            return `<button type="button" class="seed-btn warn xs" data-diag-retry="${esc(d.jobId)}" data-diag-stage="${esc(stg)}" ${isRunning ? 'disabled' : ''}>${lbl}</button>`;
          })()}
          ${d.code === 'SUB_MISSING' && diagSid ? `<button type="button" class="seed-btn glass-accent xs" data-upload-sub-series="${esc(diagSid)}" data-upload-sub-ep="" title="Upload .srt/.ass/.vtt/.zip directly">upload sub</button>` : ''}
          <button type="button" class="seed-btn sec xs" data-diag-ignore="${esc(engineWarnKeyDiag(d))}" title="Ignore">ignore</button>
        </div>
      </div>`;
    }).join('')}</div>`;
  }

  const headHtml = html;
  const shouldPinBottom = cliEl._pinnedBottom !== false;
  const evRowHtml = ev => `<div class="cli-line lv-${esc(ev.level || 'info')}">
    <span class="cli-ts">${fmtEventTime(ev.ts)}</span>
    <span class="cli-lvl">${esc((ev.level || 'info').toUpperCase())}</span>
    ${ev.stage ? `<span class="cli-stg">[${esc(ev.stage)}]</span>` : ''}
    ${!selCore && ev.coreTag ? `<span class="cli-item-ref">${esc(ev.coreTag)}</span>` : ''}
    ${ev.item && selCore ? `<span class="cli-item-ref">${esc(ev.item)}</span>` : ''}
    <span>${esc(ev.message || '')}</span>
  </div>`;
  const evKey = ev => `${ev.ts || 0}|${ev.level || ''}|${ev.stage || ''}|${ev.coreTag || ''}|${ev.item || ''}|${ev.message || ''}`;
  const nextKeys = filteredEvs.map(evKey);

  // Maintain stable 2-part DOM (head + append-only stream) so new CLI lines NEVER cause layout jitter!
  let headBox = cliEl.querySelector(':scope > .cli-logs-head');
  let streamBox = cliEl.querySelector(':scope > .cli-logs-stream');
  if (!headBox || !streamBox) {
    cliEl.innerHTML = '<div class="cli-logs-head" style="display:flex;flex-direction:column;gap:8px;flex:none"></div><div class="cli-logs-stream cli-console" style="padding:0;background:transparent"></div>';
    headBox = cliEl.querySelector(':scope > .cli-logs-head');
    streamBox = cliEl.querySelector(':scope > .cli-logs-stream');
    cliEl._lastHeadHtml = '';
    cliEl._renderedEvKeys = [];
  }

  const headChanged = cliEl._lastHeadHtml !== headHtml;
  if (headChanged) {
    cliEl._lastHeadHtml = headHtml;
    headBox.innerHTML = headHtml;
  }

  const prevKeys = cliEl._renderedEvKeys || [];
  let streamChanged = false;
  if (!filteredEvs.length) {
    const emptyHtml = `<div class="seed-empty" style="margin-top:8px">$ ${selCore ? `${esc(selCore.title)} · idle` : 'daemon idle'}</div>`;
    if (streamBox._emptySig !== emptyHtml) {
      streamBox.innerHTML = emptyHtml;
      streamBox._emptySig = emptyHtml;
      cliEl._renderedEvKeys = [];
      streamChanged = true;
    }
  } else {
    streamBox._emptySig = '';
    const isAppendOnly = prevKeys.length > 0 && nextKeys.length >= prevKeys.length && prevKeys.every((k, i) => nextKeys[i] === k);
    if (isAppendOnly) {
      if (nextKeys.length > prevKeys.length) {
        const frag = document.createDocumentFragment();
        const tmp = document.createElement('div');
        tmp.innerHTML = filteredEvs.slice(prevKeys.length).map(evRowHtml).join('');
        while (tmp.firstChild) frag.appendChild(tmp.firstChild);
        streamBox.appendChild(frag);
        cliEl._renderedEvKeys = nextKeys;
        streamChanged = true;
      }
    } else if (prevKeys.length !== nextKeys.length || prevKeys.some((k, i) => nextKeys[i] !== k)) {
      streamBox.innerHTML = filteredEvs.map(evRowHtml).join('');
      cliEl._renderedEvKeys = nextKeys;
      streamChanged = true;
    }
  }

  if (shouldPinBottom && (paneChanged || streamChanged || headChanged)) {
    cliEl.scrollTop = cliEl.scrollHeight;
  } else if (!shouldPinBottom && headChanged) {
    cliEl.scrollTop = savedTop;
  }

  if (!headChanged) return;

  headBox.querySelectorAll('[data-upload-sub-series]').forEach(btn => {
    btn.onclick = () => triggerEngineSubUpload(btn.dataset.uploadSubSeries, btn.dataset.uploadSubEp || '');
  });
  headBox.querySelectorAll('[data-cli-act]').forEach(btn => {
    btn.onclick = () => { if (selCore) runEngineStageAction(selCore, btn.dataset.cliAct, btn); };
  });
  headBox.querySelectorAll('[data-cli-ignore-core]').forEach(btn => {
    btn.onclick = () => setEngineIgnoreWarnings([engineWarnKeyCore(btn.dataset.cliIgnoreCore)], true);
  });
  headBox.querySelectorAll('[data-cli-restore-core]').forEach(btn => {
    btn.onclick = () => {
      const keys = [engineWarnKeyCore(btn.dataset.cliRestoreCore)];
      if (selCore && selCore.seriesId && selCore.series && selCore.series.episodes) {
        for (const ep of selCore.series.episodes) keys.push(engineWarnKeyEp(selCore.seriesId, ep.id));
      }
      setEngineIgnoreWarnings(keys, false);
    };
  });
  headBox.querySelectorAll('[data-ignore-missing-subs]').forEach(btn => {
    btn.onclick = () => {
      if (!selCore || !selCore.missingSubEps) return;
      const keys = selCore.missingSubEps.map(ep => engineWarnKeyEp(selCore.seriesId, ep.id));
      setEngineIgnoreWarnings(keys, true);
    };
  });
  headBox.querySelectorAll('[data-diag-ignore]').forEach(btn => {
    btn.onclick = () => setEngineIgnoreWarnings([btn.dataset.diagIgnore], true);
  });
  const rstAll = $('#engine-restore-all-ign');
  if (rstAll) rstAll.onclick = () => setEngineIgnoreWarnings([], false, true);

  headBox.querySelectorAll('[data-lg-evf]').forEach(btn => {
    btn.onclick = () => {
      lgEventFilter = btn.dataset.lgEvf || 'all';
      if (lgLastData) drawPipelineState(lgLastData);
    };
  });
  const clrSt = $('#engine-clr-stage');
  if (clrSt) clrSt.onclick = () => { engineSelectedStage = ''; if (lgLastData) drawPipelineState(lgLastData); };
  headBox.querySelectorAll('[data-cli-quick]').forEach(btn => {
    btn.onclick = async () => {
      if (btn.dataset.cliQuick === 'edit') {
        lgActiveTab = 'edit';
        if (lgLastData) drawPipelineState(lgLastData);
      } else if (btn.dataset.cliQuick === 'retry-all' && selCore?.job) {
        const opKey = `diag:${selCore.job.id}:all`;
        beginEnginePendingOp(opKey, {
          title: selCore.title,
          stage: 'all',
          label: `Retrying all stages for ${selCore.title}…`,
          item: selCore.seriesId || selCore.key,
          jobId: selCore.job.id,
        });
        try {
          await api(`/api/pipeline/jobs/${encodeURIComponent(selCore.job.id)}/retry`, { method: 'POST', body: JSON.stringify({ stage: 'all' }) });
          endEnginePendingOp(opKey, true, `Queued full retry · ${selCore.title}`, 'all', selCore.seriesId || selCore.key);
          startEngineBurstPoll(28000);
          refreshSeedStatus();
        } catch (e) {
          endEnginePendingOp(opKey, false, e.message || 'Retry failed', 'all', selCore.seriesId || selCore.key);
        }
      }
    };
  });
  headBox.querySelectorAll('[data-diag-retry]').forEach(btn => {
    btn.onclick = async () => {
      const jid = btn.dataset.diagRetry;
      const stage = btn.dataset.diagStage || 'all';
      const opKey = `diag:${jid}:${stage}`;
      btn.disabled = true;
      btn.textContent = stage === 'subtitles' ? 're-matching…' : 'retrying…';
      beginEnginePendingOp(opKey, {
        title: selCore?.title || jid,
        stage,
        label: stage === 'subtitles'
          ? `Re-matching JP subs · ${selCore?.title || jid}…`
          : `Retrying ${stage} · ${selCore?.title || jid}…`,
        item: selCore?.seriesId || jid,
        jobId: jid,
      });
      try {
        await api(`/api/pipeline/jobs/${encodeURIComponent(jid)}/retry`, {
          method: 'POST',
          body: JSON.stringify({ stage, force_resub: stage === 'subtitles' }),
        });
        endEnginePendingOp(
          opKey,
          true,
          `Queued ${stage} retry · ${selCore?.title || jid}`,
          stage,
          selCore?.seriesId || jid,
        );
        startEngineBurstPoll(28000);
        refreshSeedStatus();
      } catch (e) {
        endEnginePendingOp(opKey, false, e.message || 'Retry failed', stage, selCore?.seriesId || jid);
        btn.disabled = false;
      }
    };
  });
}

function renderEngineEpisodesTab(cliEl, selCore) {
  if (!selCore) {
    const empty = '<div class="seed-empty">$ select a core</div>';
    if (cliEl._lastHtml !== empty) { cliEl._lastHtml = empty; cliEl.innerHTML = empty; }
    return;
  }
  const eps = (selCore.series && selCore.series.episodes) || [];
  const jobItems = (selCore.job && selCore.job.items) || [];

  let html = `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:6px;border-bottom:1px solid rgba(255,255,255,.08)">
    <b style="color:#fff">${esc(selCore.title)} · ${eps.length} episode${eps.length === 1 ? '' : 's'}</b>
    <div style="display:flex;gap:5px">
      ${selCore.seriesId ? `<button type="button" class="seed-btn sec xs" id="ep-tab-match">match subs</button>` : ''}
      ${selCore.seriesId ? `<button type="button" class="seed-btn glass-accent xs" id="ep-tab-upload" title="Attach JP .srt/.ass/.vtt/.zip directly">upload sub</button>` : ''}
    </div>
  </div>`;

  if (eps.length) {
    html += `<div class="lg-tbl-wrap"><table class="lg-tbl">
      <thead><tr><th>Ep</th><th>Title / File</th><th>Subs</th><th style="text-align:right">Act</th></tr></thead>
      <tbody>
        ${eps.map(ep => {
          const armed = engineArmedKey === `epdel:${selCore.seriesId}:${ep.id}`;
          const epWarnKey = engineWarnKeyEp(selCore.seriesId, ep.id);
          const isSubIgn = !ep.has_subtitles && (selCore.coreIgnored || engineIgnoredWarnings.has(epWarnKey));
          const subPill = ep.has_subtitles
            ? '<span class="lg-cell-pill done">JP OK</span>'
            : (isSubIgn
              ? '<span class="lg-cell-pill ignored" title="Missing subtitle warning ignored">IGN</span>'
              : '<span class="lg-cell-pill warning">MISS</span>');
          const ignBtn = !ep.has_subtitles
            ? (isSubIgn
              ? `<button type="button" class="seed-btn sec xs" data-ep-unign="${esc(epWarnKey)}" title="Restore missing-subtitle warning">unign</button>`
              : `<button type="button" class="seed-btn sec xs" data-ep-ign="${esc(epWarnKey)}" title="Ignore missing-subtitle warning (e.g. OVA / Special)">ign</button>`)
            : '';
          return `<tr>
            <td style="white-space:nowrap;color:rgba(255,255,255,.55)">S${ep.season || 1}E${pad(ep.number)}</td>
            <td>
              <div style="color:#F1F5F9;font-weight:600">${esc(ep.title || ep.id)}</div>
              <div style="font-size:9.8px;color:rgba(255,255,255,.38);word-break:break-all">${esc(ep.filename || ep.id)}</div>
            </td>
            <td>${subPill}</td>
            <td style="text-align:right;white-space:nowrap">
              ${!ep.has_subtitles ? `<button type="button" class="seed-btn glass-accent xs" data-ep-up-sub="${esc(ep.id)}" title="Upload a single .srt/.ass/.ssa/.vtt subtitle for this episode">+sub</button>` : ''}
              <button type="button" class="seed-btn sec xs" data-ep-retry="${esc(ep.id)}" data-ep-has-sub="${ep.has_subtitles ? '1' : '0'}" title="${ep.has_subtitles ? 'Re-process & verify episode' : 'Re-match JP subtitles'}">retry</button>
              ${ignBtn}
              ${ep.available ? `<button type="button" class="seed-btn danger xs" data-ep-del="${esc(ep.id)}">${armed ? 'confirm?' : 'del'}</button>` : ''}
            </td>
          </tr>`;
        }).join('')}
      </tbody></table></div>`;
  } else if (jobItems.length) {
    html += `<div class="lg-tbl-wrap"><table class="lg-tbl">
      <thead><tr><th>File</th><th>Acq</th><th>Sub</th><th>Proc</th><th></th></tr></thead>
      <tbody>
        ${jobItems.map(it => `<tr class="${it.included ? '' : 'is-skipped'}">
          <td style="word-break:break-all">${esc(it.final_name || it.rel_path)}</td>
          <td><span class="lg-cell-pill ${esc(it.acquire?.status || 'pending')}">${esc(it.acquire?.status || '—')}</span></td>
          <td><span class="lg-cell-pill ${esc(it.subtitles?.status || 'pending')}">${esc(it.subtitles?.status || '—')}</span></td>
          <td><span class="lg-cell-pill ${esc(it.offload?.status || it.tokenize?.status || 'pending')}">${esc(it.offload?.status || it.tokenize?.status || '—')}</span></td>
          <td>${!it.included && it.aria2_idx != null ? `<button type="button" class="seed-btn sec xs" data-inc-idx="${it.aria2_idx}">+inc</button>` : ''}</td>
        </tr>`).join('')}
      </tbody></table></div>`;
  } else {
    html += '<div class="seed-empty">$ no episodes</div>';
  }

  if (cliEl._lastHtml === html) return;
  cliEl._lastHtml = html;
  cliEl.innerHTML = html;

  if ($('#ep-tab-match')) $('#ep-tab-match').onclick = () => runEngineStageAction(selCore, 'match', $('#ep-tab-match'));
  if ($('#ep-tab-upload')) $('#ep-tab-upload').onclick = () => triggerEngineSubUpload(selCore.seriesId, '');
  cliEl.querySelectorAll('[data-ep-up-sub]').forEach(btn => {
    btn.onclick = () => triggerEngineSubUpload(selCore.seriesId, btn.dataset.epUpSub || '');
  });
  cliEl.querySelectorAll('[data-ep-retry]').forEach(btn => {
    btn.onclick = async () => {
      const eid = btn.dataset.epRetry;
      const hasSub = btn.dataset.epHasSub === '1';
      const epObj = eps.find(e => e.id === eid);
      const epTag = epObj ? `S${epObj.season || 1}E${pad(epObj.number)}` : eid;
      const opKey = `epretry:${selCore.seriesId}:${eid}`;
      btn.disabled = true;
      btn.textContent = '…';
      beginEnginePendingOp(opKey, {
        title: selCore.title,
        stage: hasSub ? 'process' : 'subtitles',
        label: hasSub ? `Re-processing ${epTag} · ${selCore.title}…` : `Retrying JP sub match ${epTag} · ${selCore.title}…`,
        item: selCore.seriesId,
        switchToLogs: false,
      });
      try {
        if (!hasSub) {
          const res = await api('/api/subs/match-kitsunekko', { method: 'POST', body: JSON.stringify({ anime_id: selCore.seriesId }) });
          if (res.library) { state.library = res.library; renderAnimeView(); }
          const m = res.match || {};
          const dl = Number(m.downloaded || 0), unm = Number(m.unmatched || 0);
          endEnginePendingOp(opKey, true, `${epTag}: ${dl > 0 ? `matched ${dl} sub(s)` : `0 new subs (${unm} unmatched)`}`, 'subtitles', selCore.seriesId);
        } else {
          await api('/api/pipeline/repair', { method: 'POST', body: JSON.stringify({ series_id: selCore.seriesId }) });
          endEnginePendingOp(opKey, true, `${epTag}: queued repair & re-tokenize`, 'process', selCore.seriesId);
        }
        startEngineBurstPoll(20000);
        refreshSeedStatus();
      } catch (e) {
        endEnginePendingOp(opKey, false, `${epTag}: ${e.message || 'retry failed'}`, hasSub ? 'process' : 'subtitles', selCore.seriesId);
      } finally {
        btn.disabled = false;
        btn.textContent = 'retry';
      }
    };
  });
  cliEl.querySelectorAll('[data-ep-ign]').forEach(btn => {
    btn.onclick = () => setEngineIgnoreWarnings([btn.dataset.epIgn], true);
  });
  cliEl.querySelectorAll('[data-ep-unign]').forEach(btn => {
    btn.onclick = () => setEngineIgnoreWarnings([btn.dataset.epUnign, engineWarnKeyCore(selCore.seriesId)], false);
  });
  cliEl.querySelectorAll('[data-ep-del]').forEach(btn => {
    btn.onclick = async () => {
      const eid = btn.dataset.epDel;
      const k = `epdel:${selCore.seriesId}:${eid}`;
      if (engineArmedKey !== k) {
        engineArmedKey = k;
        renderEngineEpisodesTab(cliEl, selCore);
        return;
      }
      engineArmedKey = '';
      btn.disabled = true;
      try {
        if (currentTrack && currentTrack.anime.id === selCore.seriesId && currentTrack.ep.id === eid) {
          audio.pause(); currentTrack = null;
        }
        const res = await api(`/api/anime/${encodeURIComponent(selCore.seriesId)}/episode/${encodeURIComponent(eid)}`, { method: 'DELETE' });
        if (res.library) state.library = res.library;
        if (res.progress) state.progress = res.progress;
        renderAll();
        engineFeedback(`Deleted episode ${eid}`, 'ok', 'engine', selCore.seriesId);
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Delete failed', 'err', 'engine', selCore.seriesId); }
    };
  });
  cliEl.querySelectorAll('[data-inc-idx]').forEach(btn => {
    btn.onclick = async () => {
      if (!selCore.job) return;
      try {
        await api(`/api/pipeline/jobs/${encodeURIComponent(selCore.job.id)}/include-item`, {
          method: 'POST',
          body: JSON.stringify({ aria2_idx: Number(btn.dataset.incIdx) }),
        });
        engineFeedback('Included file in pipeline', 'ok', 'acquire', selCore.key);
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Include failed', 'err', 'acquire', selCore.key); }
    };
  });
}

function renderEngineEditTab(cliEl, selCore) {
  if (!selCore) {
    const empty = '<div class="seed-empty">$ select a core</div>';
    if (cliEl._lastEditSig !== '__empty__') {
      cliEl._lastEditSig = '__empty__';
      cliEl.innerHTML = empty;
    }
    return;
  }
  const s = selCore.series;
  const j = selCore.job;
  const delKey = `del:${selCore.key}`;
  const delArmed = engineArmedKey === delKey;
  const mt = selCore.mediaType || 'anime';
  const jobIds = (selCore.jobs || []).map(x => x.id).join(',');
  const editSig = `${selCore.key}|${delArmed ? '1' : '0'}|${jobIds}|${s?.title || ''}|${s?.jp_title || ''}|${s?.media_type || ''}|${s?.imdb_id || ''}|${s?.year || ''}|${j?.status || ''}`;
  if (cliEl._lastEditSig === editSig && cliEl.querySelector('.engine-edit-grid')) {
    return;
  }
  cliEl._lastEditSig = editSig;

  cliEl.innerHTML = `
    <div class="engine-edit-grid">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:6px;border-bottom:1px solid rgba(255,255,255,.08)">
        <div>
          <b style="color:#fff">${esc(selCore.title)}</b>
          <div style="font-size:10.5px;color:rgba(255,255,255,.45)">${selCore.series ? `media/${esc(selCore.seriesId)}` : `job/${esc(j?.id || selCore.key)}`}${s?.source_db ? ` · db: ${esc(s.source_db)}` : ''}</div>
        </div>
        <div style="display:flex;gap:5px">
          ${selCore.series ? `<button type="button" class="seed-btn sec xs" id="ed-open-btn">${LG_IC.open} open</button>` : ''}
          ${selCore.series ? `<button type="button" class="seed-btn sec xs" id="ed-dir-btn">folder</button>` : ''}
          <button type="button" class="seed-btn danger xs" id="ed-del-btn">${delArmed ? 'confirm delete?' : 'delete'}</button>
        </div>
      </div>

      ${selCore.seriesId ? `
      <div class="engine-edit-row">
        <label>Title</label>
        <input class="seed-input" id="ed-title" type="text" value="${esc(s?.title || selCore.title)}">
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="engine-edit-row">
          <label>Japanese Title</label>
          <input class="seed-input" id="ed-jp" type="text" value="${esc(s?.jp_title || '')}" placeholder="日本語タイトル">
        </div>
        <div class="engine-edit-row">
          <label>Media Category</label>
          <select class="seed-select" id="ed-type">
            <option value="anime"${mt === 'anime' ? ' selected' : ''}>Anime Series</option>
            <option value="live_action"${mt === 'live_action' ? ' selected' : ''}>Live Action / J-Drama</option>
            <option value="movie"${mt === 'movie' ? ' selected' : ''}>Japanese Movie</option>
            <option value="anime_movie"${mt === 'anime_movie' ? ' selected' : ''}>Anime Movie</option>
          </select>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 110px;gap:8px">
        <div class="engine-edit-row">
          <label>IMDb ID (for MetaHub Logo &amp; 16:9 Banner)</label>
          <input class="seed-input" id="ed-imdb" type="text" value="${esc(s?.imdb_id || '')}" placeholder="tt10795658">
        </div>
        <div class="engine-edit-row">
          <label>Year</label>
          <input class="seed-input" id="ed-year" type="number" value="${s?.year || ''}" placeholder="2020">
        </div>
      </div>
      <div class="engine-edit-row">
        <label>Synopsis</label>
        <textarea class="engine-edit-textarea" id="ed-desc">${esc(s?.description || '')}</textarea>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button type="button" class="seed-btn glass-accent sm" id="ed-save-btn">Save Metadata</button>
        <button type="button" class="seed-btn warn sm" id="ed-save-refetch-btn">Save &amp; Refetch Unified DB</button>
      </div>` : ''}

      <div style="margin-top:6px;padding-top:8px;border-top:1px solid rgba(255,255,255,.08);display:flex;flex-direction:column;gap:8px">
        <div class="seed-card-title" style="margin:0">$ stage --controls</div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" class="seed-btn sec xs" data-ed-stage="refetch">01 Refetch Acquire</button>
          <button type="button" class="seed-btn sec xs" data-ed-stage="match">02 Match JP Subs</button>
          <button type="button" class="seed-btn sec xs" data-ed-stage="resync">02 Force 2-Pass Sync</button>
          <button type="button" class="seed-btn sec xs" data-ed-stage="process">03 Process &amp; R2</button>
          ${selCore.seriesId ? `<button type="button" class="seed-btn sec xs" data-ed-stage="upload">+ Upload Files</button>` : ''}
        </div>

        ${j ? `
        <div class="seed-row">
          <input class="seed-input" id="ed-subq" type="text" placeholder="Custom subtitle search query (JP or EN)…">
          <button type="button" class="seed-btn sec sm" id="ed-subq-btn">Search Subs</button>
        </div>
        <div class="seed-row">
          <input class="seed-input" id="ed-remap" type="text" value="${esc(j.resolved_series_id || '')}" placeholder="Remap folder slug (e.g. alice-in-borderland)">
          <button type="button" class="seed-btn sec sm" id="ed-remap-btn">Remap Folder</button>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          ${j.magnet ? `<button type="button" class="seed-btn sec xs" id="ed-copy-mag">${LG_IC.magnet} Copy Magnet</button>` : ''}
          ${j.gid && j.status === 'active' ? `<button type="button" class="seed-btn sec xs" id="ed-pause-job">${LG_IC.pause} Pause</button>` : ''}
          ${j.gid && j.status === 'paused' ? `<button type="button" class="seed-btn sec xs" id="ed-resume-job">${LG_IC.play} Resume</button>` : ''}
          <button type="button" class="seed-btn danger xs" id="ed-del-job">Remove Job Record</button>
        </div>` : ''}
      </div>
    </div>
  `;

  if ($('#ed-open-btn')) $('#ed-open-btn').onclick = () => { selectedAnimeId = selCore.seriesId; setTab('anime'); };
  if ($('#ed-dir-btn')) $('#ed-dir-btn').onclick = () => runEngineStageAction(selCore, 'folder');
  if ($('#ed-del-btn')) {
    $('#ed-del-btn').onclick = async () => {
      const k = `del:${selCore.key}`;
      if (engineArmedKey !== k) {
        engineArmedKey = k;
        cliEl._lastEditSig = '';
        renderEngineEditTab(cliEl, selCore);
        return;
      }
      engineArmedKey = '';
      const delBtn = $('#ed-del-btn');
      if (delBtn) { delBtn.disabled = true; delBtn.textContent = 'deleting…'; }
      try {
        if (selCore.seriesId && currentTrack && currentTrack.anime.id === selCore.seriesId) {
          audio.pause(); currentTrack = null;
        }
        if (selCore.seriesId) {
          const res = await api(`/api/anime/${encodeURIComponent(selCore.seriesId)}`, { method: 'DELETE' });
          if (res.library) state.library = res.library;
          if (res.playlists) state.playlists = res.playlists;
          if (res.progress) state.progress = res.progress;
          if (selectedAnimeId === selCore.seriesId) selectedAnimeId = null;
        }
        // Also purge any remaining pipeline job records attached to this core (handles job-only & multi-job cores)
        for (const jb of (selCore.jobs || [])) {
          try { await api(`/api/pipeline/jobs/${encodeURIComponent(jb.id)}`, { method: 'DELETE' }); } catch {}
        }
        engineSelectedCoreKey = '';
        cliEl._lastEditSig = '';
        renderAll();
        engineFeedback(`Deleted ${selCore.title}`, 'ok', 'engine');
        refreshSeedStatus();
      } catch (e) {
        if (delBtn) { delBtn.disabled = false; delBtn.textContent = 'delete'; }
        engineFeedback(e.message || 'Delete failed', 'err', 'engine');
      }
    };
  }

  const doSaveMeta = async (refreshFromDb) => {
    const payload = {
      title: $('#ed-title')?.value?.trim() || selCore.title,
      jp_title: $('#ed-jp')?.value?.trim() || '',
      media_type: $('#ed-type')?.value || 'anime',
      imdb_id: $('#ed-imdb')?.value?.trim() || '',
      description: $('#ed-desc')?.value?.trim() || '',
      refresh_from_db: !!refreshFromDb,
    };
    const yr = parseInt($('#ed-year')?.value || '', 10);
    if (yr > 1900) payload.year = yr;
    try {
      engineFeedback(`${refreshFromDb ? 'Refetching' : 'Saving'} metadata · ${selCore.seriesId}…`, 'run', 'acquire', selCore.seriesId);
      const res = await api(`/api/anime/${encodeURIComponent(selCore.seriesId)}/meta`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.library) { state.library = res.library; renderAnimeView(); }
      engineFeedback(`${refreshFromDb ? 'Metadata refreshed' : 'Metadata saved'} · ${res.series?.title || payload.title}`, 'ok', 'acquire', selCore.seriesId);
      refreshSeedStatus();
    } catch (e) {
      engineFeedback(e.message || 'Save failed', 'err', 'acquire', selCore.seriesId);
    }
  };
  if ($('#ed-save-btn')) $('#ed-save-btn').onclick = () => doSaveMeta(false);
  if ($('#ed-save-refetch-btn')) $('#ed-save-refetch-btn').onclick = () => doSaveMeta(true);

  cliEl.querySelectorAll('[data-ed-stage]').forEach(btn => {
    btn.onclick = () => runEngineStageAction(selCore, btn.dataset.edStage, btn);
  });
  if ($('#ed-subq-btn') && j) {
    $('#ed-subq-btn').onclick = async () => {
      const q = ($('#ed-subq')?.value || '').trim();
      if (!q) return engineFeedback('Enter a subtitle search query', 'warn', 'subtitles');
      try {
        await api(`/api/pipeline/jobs/${encodeURIComponent(j.id)}/retry`, {
          method: 'POST',
          body: JSON.stringify({ stage: 'subtitles', query_override: q, force_resub: true }),
        });
        engineFeedback(`Searching subs: "${q}"`, 'run', 'subtitles', selCore.seriesId || j.id);
        lgActiveTab = 'logs';
        startEngineBurstPoll(24000);
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Search failed', 'err', 'subtitles'); }
    };
  }
  if ($('#ed-remap-btn') && j) {
    $('#ed-remap-btn').onclick = async () => {
      const sid = ($('#ed-remap')?.value || '').trim();
      if (!sid) return engineFeedback('Enter target folder slug', 'warn', 'acquire');
      try {
        await api(`/api/pipeline/jobs/${encodeURIComponent(j.id)}/remap`, {
          method: 'POST',
          body: JSON.stringify({ series_id: sid }),
        });
        engineFeedback(`Remapped → media/${sid}`, 'ok', 'acquire', sid);
        lgActiveTab = 'logs';
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Remap failed', 'err', 'acquire'); }
    };
  }
  if ($('#ed-copy-mag') && j) {
    $('#ed-copy-mag').onclick = () => { navigator.clipboard?.writeText(j.magnet).catch(() => {}); engineFeedback('Magnet copied', 'ok', 'engine'); };
  }
  if ($('#ed-pause-job') && j) {
    $('#ed-pause-job').onclick = async () => {
      await api('/api/seeder/action', { method: 'POST', body: JSON.stringify({ action: 'pause', gid: j.gid }) });
      engineFeedback('Job paused', 'ok', 'acquire');
      refreshSeedStatus();
    };
  }
  if ($('#ed-resume-job') && j) {
    $('#ed-resume-job').onclick = async () => {
      await api('/api/seeder/action', { method: 'POST', body: JSON.stringify({ action: 'resume', gid: j.gid }) });
      engineFeedback('Job resumed', 'ok', 'acquire');
      refreshSeedStatus();
    };
  }
  if ($('#ed-del-job') && j) {
    $('#ed-del-job').onclick = async () => {
      const btn = $('#ed-del-job');
      if (btn) btn.disabled = true;
      try {
        for (const jb of (selCore.jobs || [j])) {
          await api(`/api/pipeline/jobs/${encodeURIComponent(jb.id)}`, { method: 'DELETE' });
        }
        if (!selCore.series) engineSelectedCoreKey = '';
        cliEl._lastEditSig = '';
        engineFeedback('Removed pipeline job record(s)', 'ok', 'engine');
        refreshSeedStatus();
      } catch (e) {
        if (btn) btn.disabled = false;
        engineFeedback(e.message || 'Could not remove job record', 'err', 'engine');
      }
    };
  }
}

async function runLgAudit() {
  lgAuditLoading = true;
  if (lgActiveTab === 'audit' && $('#seed-list')) renderLgAuditTab($('#seed-list'));
  try {
    lgAuditReport = await api('/api/pipeline/audit');
  } catch (e) {
    engineFeedback(e.message || 'Library audit failed', 'err', 'audit');
  } finally {
    lgAuditLoading = false;
    if (lgActiveTab === 'audit' && $('#seed-list')) renderLgAuditTab($('#seed-list'));
  }
}

function renderLgAuditTab(listEl) {
  if (!lgAuditReport && !lgAuditLoading) {
    runLgAudit();
    return;
  }
  if (lgAuditLoading && !lgAuditReport) {
    listEl.innerHTML = '<div class="seed-empty">Scanning your media/ library (non-destructive dry run)…</div>';
    return;
  }
  const rep = lgAuditReport || { series: [], series_count: 0, total_issues: 0 };
  const withIssues = (rep.series || []).filter(s => (s.issues || []).length > 0 && !engineIgnoredWarnings.has(engineWarnKeyCore(s.series_id)));
  const clean = (rep.series || []).filter(s => !(s.issues || []).length || engineIgnoredWarnings.has(engineWarnKeyCore(s.series_id)));
  const activeIssueTotal = withIssues.reduce((acc, s) => acc + (s.issues || []).length, 0);
  const traceGapTotal = (rep.series || []).reduce(
    (acc, s) => acc + (Number(s.missing_traces) || 0) + (Number(s.invalid_traces) || 0),
    0
  );

  const auditHtml = `
    <div class="seed-card" style="flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div>
        <div style="font-size:12.5px;font-weight:700;color:var(--text)">Library Audit &amp; 1-Click Repair</div>
        <div style="font-size:11px;color:var(--muted)">Audited <b>${rep.series_count}</b> media · <b style="color:${activeIssueTotal ? '#FDE68A' : '#6EE7B7'}">${activeIssueTotal} finding${activeIssueTotal === 1 ? '' : 's'}</b> across ${withIssues.length} title${withIssues.length === 1 ? '' : 's'}</div>
      </div>
      <div style="display:flex;gap:6px">
        <button type="button" class="seed-btn sec xs" id="lg-reaudit-btn">${LG_IC.retry} ${lgAuditLoading ? 'Scanning…' : 'Re-Scan'}</button>
        ${traceGapTotal ? `<button type="button" class="seed-btn pri xs" id="lg-sync-traces-btn">✦ Sync Traces (${traceGapTotal})</button>` : ''}
        ${withIssues.length ? `<button type="button" class="seed-btn warn xs" id="lg-repair-all-btn">${LG_IC.wrench} Repair All (${withIssues.length})</button>` : ''}
      </div>
    </div>
    ${withIssues.map(s => `<div class="lg-audit-card has-issues">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div>
          <span style="font-size:12.5px;font-weight:700;color:var(--text)">${esc(s.title)}</span>
          <span style="font-size:10.5px;color:rgba(255,255,255,.45);margin-left:6px"><code>${esc(s.series_id)}</code> · ${s.available_episodes} eps</span>
        </div>
        <div style="display:flex;gap:5px">
          <button type="button" class="seed-btn sec xs" data-audit-focus="${esc(s.series_id)}">core</button>
          <button type="button" class="seed-btn sec xs" data-audit-ignore="${esc(s.series_id)}" title="Ignore warnings for this title">ignore</button>
          <button type="button" class="seed-btn warn xs" data-lg-repair-one="${esc(s.series_id)}">${LG_IC.wrench} Repair</button>
        </div>
      </div>
      <ul class="lg-issue-ul">${s.issues.map(i => `<li>${esc(i)}</li>`).join('')}</ul>
    </div>`).join('')}
    ${clean.length ? `<div class="seed-card-title" style="margin-top:4px">Healthy Media (${clean.length})</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:6px">
      ${clean.map(s => `<div class="lg-audit-card clean" style="padding:8px 10px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <b style="font-size:11.5px;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.title)}</b>
          <span class="seed-badge complete">${engineIgnoredWarnings.has(engineWarnKeyCore(s.series_id)) ? 'IGN' : 'OK'}</span>
        </div>
        <div style="font-size:10px;color:var(--faint)">${s.available_episodes} eps · tokens &amp; traces ready</div>
      </div>`).join('')}
    </div>` : ''}
  `;
  if (listEl._lastHtml === auditHtml) return;
  listEl._lastHtml = auditHtml;
  listEl.innerHTML = auditHtml;

  if ($('#lg-reaudit-btn')) $('#lg-reaudit-btn').onclick = () => runLgAudit();
  if ($('#lg-sync-traces-btn')) {
    $('#lg-sync-traces-btn').onclick = async () => {
      try {
        const res = await api('/api/pipeline/backfill-traces', { method: 'POST', body: JSON.stringify({ series_id: 'all' }) });
        const msg = res.already_running
          ? 'Trace sync already running'
          : `Queued AI Trace sync · ${res.queued || 0} ep${res.queued === 1 ? '' : 's'}`;
        engineFeedback(msg, 'run', 'traces');
        lgActiveTab = 'logs';
        startEngineBurstPoll(28000);
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Trace sync failed', 'err', 'traces'); }
    };
  }
  if ($('#lg-repair-all-btn')) {
    $('#lg-repair-all-btn').onclick = async () => {
      try {
        const res = await api('/api/pipeline/repair', { method: 'POST', body: JSON.stringify({ series_id: 'all' }) });
        engineFeedback(`Queued repair · ${res.started || 0} media`, 'run', 'repair');
        lgActiveTab = 'logs';
        startEngineBurstPoll(28000);
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Repair failed', 'err', 'repair'); }
    };
  }
  listEl.querySelectorAll('[data-audit-ignore]').forEach(btn => {
    btn.onclick = () => setEngineIgnoreWarnings([engineWarnKeyCore(btn.dataset.auditIgnore)], true);
  });
  listEl.querySelectorAll('[data-lg-repair-one]').forEach(btn => {
    btn.onclick = async () => {
      const sid = btn.dataset.lgRepairOne;
      try {
        await api('/api/pipeline/repair', { method: 'POST', body: JSON.stringify({ series_id: sid }) });
        engineSelectedCoreKey = sid;
        lgActiveTab = 'logs';
        engineFeedback(`Queued repair · ${sid}`, 'run', 'repair', sid);
        startEngineBurstPoll(28000);
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Repair failed', 'err', 'repair', sid); }
    };
  });
  listEl.querySelectorAll('[data-audit-focus]').forEach(btn => {
    btn.onclick = () => {
      const sid = btn.dataset.auditFocus;
      engineSelectedCoreKey = sid;
      lgActiveTab = 'edit';
      if (lgLastData) drawPipelineState(lgLastData);
    };
  });
}

function renderLgHealthTab(listEl, h) {
  if (!h) {
    listEl.innerHTML = '<div class="seed-empty">Loading engine health diagnostics…</div>';
    return;
  }
  const tile = (label, ok, sub, warnOnly = false) => {
    const cls = ok ? 'ok' : (warnOnly ? 'warn' : 'bad');
    return `<div class="lg-health-tile ${cls}">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
        <span style="font-size:11.5px;font-weight:700;color:var(--text)">${esc(label)}</span>
        <span class="seed-badge ${ok ? 'complete' : (warnOnly ? 'needs_attention' : 'failed')}">${ok ? 'OK' : (warnOnly ? 'Opt' : 'Miss')}</span>
      </div>
      <div style="font-size:10.5px;color:var(--muted)">${esc(sub)}</div>
    </div>`;
  };

  listEl.innerHTML = `
    <div class="lg-health-grid">
      ${tile('aria2c BitTorrent', h.aria2_installed && h.aria2_running, h.aria2_running ? `v${h.aria2_version || 'running'} · RPC active` : (h.aria2_installed ? 'Installed (standby)' : 'Not installed'))}
      ${tile('ffmpeg / ffprobe', h.ffmpeg_ok && h.ffprobe_ok, h.ffmpeg_ok ? 'Available (JP remux, AAC, thumbs, probe)' : 'Missing from PATH')}
      ${tile('Sudachi Full', h.sudachi_ready, h.sudachi_ready ? 'Loaded · eager .tokens/ ready' : 'Loading dictionary')}
      ${tile('Cloudflare R2', h.r2_configured, h.r2_configured ? 'Configured · HEAD verified' : 'Local SSD mode', true)}
      ${tile('Jimaku.cc API', h.jimaku_configured, h.jimaku_configured ? 'Configured · AniList ID lookup' : 'Optional free key', true)}
      ${tile('Host SSD Free', h.free_disk_gb == null || h.free_disk_gb >= 4, h.free_disk_gb != null ? `${h.free_disk_gb.toFixed(1)} GB free` : 'Unknown')}
    </div>
    <div class="seed-card">
      <div class="seed-card-title">Jimaku.cc API Key</div>
      <div class="seed-row">
        <input class="seed-input" id="lg-jimaku-inp" type="password" placeholder="${h.jimaku_configured ? 'Saved — enter new key to replace' : 'Paste Jimaku.cc API key'}">
        <button type="button" class="seed-btn glass-accent sm" id="lg-jimaku-save">Save</button>
        ${h.jimaku_configured ? '<button type="button" class="seed-btn danger sm" id="lg-jimaku-clear">Clear</button>' : ''}
      </div>
    </div>
    <div class="seed-card">
      <div class="seed-card-title">Live aria2c.log Tail</div>
      <pre class="lg-log-pre">${esc((h.aria2_log_tail || []).join('\n') || '(No aria2c log lines yet)')}</pre>
    </div>
  `;

  if ($('#lg-jimaku-save')) {
    $('#lg-jimaku-save').onclick = async () => {
      const val = ($('#lg-jimaku-inp')?.value || '').trim();
      if (!val) return engineFeedback('Paste a Jimaku.cc API key first', 'warn', 'health');
      try {
        const res = await api('/api/config', { method: 'PUT', body: JSON.stringify({ jimaku_api_key: val }) });
        if (res.config) state.config = res.config;
        syncSettingsUI();
        engineFeedback('Jimaku.cc API key saved', 'ok', 'health');
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Save failed', 'err', 'health'); }
    };
  }
  if ($('#lg-jimaku-clear')) {
    $('#lg-jimaku-clear').onclick = async () => {
      try {
        const res = await api('/api/config', { method: 'PUT', body: JSON.stringify({ clear_jimaku_key: true }) });
        if (res.config) state.config = res.config;
        syncSettingsUI();
        engineFeedback('Jimaku.cc API key cleared', 'ok', 'health');
        refreshSeedStatus();
      } catch (e) { engineFeedback(e.message || 'Clear failed', 'err', 'health'); }
    };
  }
}

const engineCliHistory = [];
let engineCliHistIdx = -1;

async function runEngineCliCommand(rawCmd) {
  const cmdStr = (rawCmd || '').trim();
  if (!cmdStr) return;
  if (!engineCliHistory.length || engineCliHistory[engineCliHistory.length - 1] !== cmdStr) {
    engineCliHistory.push(cmdStr);
    if (engineCliHistory.length > 60) engineCliHistory.shift();
  }
  engineCliHistIdx = engineCliHistory.length;
  pushEngineCliLine('info', 'cli', `$ ${cmdStr}`, engineSelectedCoreKey);
  const parts = cmdStr.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const arg = parts.slice(1).join(' ').trim();
  const cores = buildEngineCores((lgLastData && lgLastData.jobs) || [], state.library || []);
  const findCore = q => {
    if (!q) return cores.find(c => c.key === engineSelectedCoreKey) || null;
    const ql = q.toLowerCase();
    return cores.find(c => c.key.toLowerCase() === ql || c.seriesId.toLowerCase() === ql || c.title.toLowerCase().includes(ql)) || null;
  };

  if (cmd === 'help' || cmd === '?') {
    pushEngineCliLine('info', 'cli', 'Commands: status | ls | select <slug|all> | atlas [rot|refresh|<node>] | eval [canary|oracle|golden|flags|test <jp>|rebake [slug|all]] | match | refetch | resync | retry <stage> | repair <slug|all> | audit | health | import | clear');
  } else if (cmd === 'atlas' || cmd === 'chart') {
    const sub = (parts[1] || '').toLowerCase();
    if (sub === 'close' || sub === 'exit') {
      if (typeof setEngineAtlasOpen === 'function') setEngineAtlasOpen(false);
    } else if (sub === 'rot' || sub === 'xray') {
      engineAtlasRotXray = !engineAtlasRotXray;
      if (typeof setEngineAtlasOpen === 'function') setEngineAtlasOpen(true);
    } else if (sub === 'refresh' || sub === 'scan') {
      if (typeof setEngineAtlasOpen === 'function') setEngineAtlasOpen(true);
      await loadEngineAtlas(true);
    } else {
      if (typeof setEngineAtlasOpen === 'function') setEngineAtlasOpen(true);
      if (!engineAtlasData) await loadEngineAtlas(false);
      if (arg && engineAtlasData) {
        const hit = findEngineAtlasTarget(arg);
        if (hit && typeof eaFocusTarget === 'function') {
          renderEngineAtlas();
          eaFocusTarget(hit.sysId);
        }
      }
    }
  } else if (cmd === 'clear' || cmd === 'cls') {
    engineCliOutput.length = 0;
  } else if (cmd === 'ls') {
    const list = cores.map(c => `${c.seriesId || c.key}[${c.status}]`).join('  ');
    pushEngineCliLine('info', 'cli', list || '(no cores)');
  } else if (cmd === 'eval') {
    lgActiveTab = 'logs';
    const sub = (parts[1] || 'report').toLowerCase();
    const subArg = parts.slice(2).join(' ').trim();
    try {
      if (sub === 'oracle' || sub === 'o') {
        const res = await api('/api/eval/oracle');
        pushEngineCliLine('info', 'eval', `.ORACLE SIDECARS: ${res.shows || 0} shows · ${res.episodes || 0} eps · ${res.overrides || 0} contextual overrides · ${res.timing_markers || 0} break-cut markers`);
        for (const s of (res.per_show || []).slice(0, 8)) {
          pushEngineCliLine('info', 'eval', `  ${s.anime_id}: ${s.episodes} eps · ${s.overrides} overrides · ${s.timing_markers} break markers`);
        }
      } else if (sub === 'canary' || sub === 'c') {
        const res = await api('/api/eval/canary');
        if (!res.overall) {
          pushEngineCliLine('warn', 'eval', res.error || 'No Golden Canary report yet');
        } else {
          const ov = res.overall;
          const score = value => value == null ? 'N/A' : `${value}%`;
          pushEngineCliLine('info', 'eval', `GOLDEN CANARY (${res.canary_cues} cues / ${res.total_content_tokens} toks): Random=${score(ov.unbiased_random_lemma_pct)} · Stress=${score(ov.lemma_accuracy_pct)} · Span=${score(ov.segmentation_agreement_pct)} · Reading=${score(ov.kanji_reading_accuracy_pct)}`);
          for (const cl of (res.top_clusters || []).slice(0, 6)) {
            pushEngineCliLine('warn', 'eval', `[${cl.kind}] (${cl.corpus_line_hits} corpus lines) ${cl.student_surfaces.join('+')}->${cl.student_lemmas.join('+')} vs Teacher ${cl.teacher_surface}->${cl.teacher_lemma}`);
          }
        }
      } else if (sub === 'golden' || sub === 'goldens' || sub === 'g') {
        const res = await api('/api/eval/golden', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        pushEngineCliLine(res.failed ? 'error' : 'info', 'eval', `GOLDEN ${res.passed}/${res.total} passed (${res.failed} failed)`);
        for (const f of (res.failures || []).slice(0, 8)) {
          pushEngineCliLine('warn', 'eval', `FAIL ${f.id}: ${f.note} -> ${f.detail}`);
        }
      } else if (sub === 'flags' || sub === 'flag' || sub === 'f') {
        if (subArg === 'clear') {
          await api('/api/eval/flags', { method: 'DELETE' });
          pushEngineCliLine('info', 'eval', 'Cleared all captured ⚑ parser flags.');
        } else {
          const res = await api('/api/eval/flags');
          const fl = res.flags || [];
          pushEngineCliLine('info', 'eval', `⚑ Flags inbox: ${fl.length} captured (run "eval flags clear" to reset)`);
          for (const item of fl.slice(-8).reverse()) {
            pushEngineCliLine('warn', 'eval', `[${item.category}] "${item.surface}" -> ${item.word || item.lemma} · ${item.sentence || '(no ctx)'}`);
          }
        }
      } else if (sub === 'test' || sub === 't') {
        if (!subArg) {
          pushEngineCliLine('warn', 'eval', 'Usage: eval test <japanese sentence or word>');
        } else {
          const res = await api('/api/eval/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: subArg }) });
          const tokStr = (res.tokens || []).map(t => `${t.surface}[${t.lemma}/${t.pos}]`).join('  ');
          pushEngineCliLine('info', 'eval', `TOK:  ${tokStr}`);
          if (res.dict_top?.word) {
            pushEngineCliLine('info', 'eval', `DICT: ${res.dict_top.word} (${res.dict_top.reading || ''})`);
          }
          if (Array.isArray(res.components) && res.components.length >= 2) {
            pushEngineCliLine('info', 'eval', `COMP: ${res.components.map(c => `${c.surface}->${c.lemma}`).join(' + ')}`);
          }
        }
      } else if (sub === 'rebake') {
        const target = subArg || (findCore('')?.seriesId || 'all');
        const res = await api('/api/eval/rebake', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ series_id: target }) });
        pushEngineCliLine('info', 'eval', `Rebake cleared ${res.files_removed} .tokens caches across ${res.shows_cleared} show(s) [${target}]`);
      } else {
        const res = await api('/api/eval/report');
        pushEngineCliLine('info', 'eval', `CORPUS: ${res.shows} shows · ${res.episodes} eps · ${(res.cues || 0).toLocaleString()} cues · ${(res.tokens || 0).toLocaleString()} tokens`);
        pushEngineCliLine('info', 'eval', `EVAL:   ${res.goldens_count} locked goldens · ${res.flags_count} ⚑ flags — try: eval golden | eval flags | eval test <jp> | eval rebake [slug|all]`);
      }
    } catch (e) {
      pushEngineCliLine('error', 'eval', e.message || 'eval command failed');
    }
  } else if (cmd === 'import' || cmd === 'add' || cmd === 'upload') {
    openEngineImportModal();
  } else if (cmd === 'status' || cmd === 'cores') {
    const act = cores.filter(c => c.status === 'active').length;
    const attn = cores.filter(c => c.status === 'attention' || c.status === 'failed').length;
    pushEngineCliLine('info', 'cli', `${cores.length} total cores · ${act} active · ${attn} attention · aria2=${seedState?.daemon_running ? 'running' : 'standby'}`);
  } else if (cmd === 'select' || cmd === 'split') {
    if (!arg || arg === 'all') {
      engineSelectedCoreKey = '';
      engineSelectedStage = '';
    } else {
      const c = findCore(arg);
      if (c) {
        engineSelectedCoreKey = c.key;
        lgActiveTab = 'logs';
        pushEngineCliLine('info', 'cli', `Focused core ${c.title} [${c.mediaType}]`, c.seriesId || c.key);
      } else {
        pushEngineCliLine('warn', 'cli', `Core not found: "${arg}"`);
      }
    }
  } else if (cmd === 'edit') {
    const c = findCore(arg);
    if (c) { engineSelectedCoreKey = c.key; lgActiveTab = 'edit'; }
    else pushEngineCliLine('warn', 'cli', `Core not found: "${arg}"`);
  } else if (cmd === 'audit') {
    lgActiveTab = 'audit';
    runLgAudit();
  } else if (cmd === 'health') {
    lgActiveTab = 'health';
  } else if (cmd === 'logs') {
    lgActiveTab = 'logs';
    lgEventFilter = (arg === 'warn' || arg === 'err' || arg === 'issues') ? 'issues' : 'all';
  } else if (cmd === 'match' || cmd === 'refetch' || cmd === 'resync' || cmd === 'process' || cmd === 'open') {
    const c = findCore(arg);
    if (c) await runEngineStageAction(c, cmd);
    else pushEngineCliLine('warn', 'cli', 'Select a core first or pass a slug (e.g. match alice-in-borderland)');
  } else if (cmd === 'repair') {
    const target = arg === 'all' ? 'all' : (findCore(arg)?.seriesId || '');
    if (!target) {
      pushEngineCliLine('warn', 'cli', 'Usage: repair <slug|all>');
    } else {
      try {
        await api('/api/pipeline/repair', { method: 'POST', body: JSON.stringify({ series_id: target }) });
        pushEngineCliLine('info', 'cli', `Queued repair for ${target}`);
        refreshSeedStatus();
      } catch (e) { pushEngineCliLine('error', 'cli', e.message || 'Repair failed'); }
    }
  } else if (cmd === 'retry') {
    const c = findCore('');
    const stage = ['acquire', 'subtitles', 'process', 'all'].includes(arg) ? arg : 'all';
    if (c?.job) {
      try {
        await api(`/api/pipeline/jobs/${encodeURIComponent(c.job.id)}/retry`, { method: 'POST', body: JSON.stringify({ stage }) });
        pushEngineCliLine('info', stage, `Re-running ${stage} on ${c.title}`, c.seriesId || c.key);
        refreshSeedStatus();
      } catch (e) { pushEngineCliLine('error', stage, e.message || 'Retry failed'); }
    } else {
      pushEngineCliLine('warn', 'cli', 'No active/recorded pipeline job for selected core (use match/refetch/repair)');
    }
  } else {
    pushEngineCliLine('warn', 'cli', `Unknown command "${cmd}" — type "help"`);
  }
  if (lgLastData) drawPipelineState(lgLastData);
}

async function refreshSeedStatus() {
  try {
    const data = await api('/api/pipeline/jobs');
    drawPipelineState(data);
  } catch {}
}

function renderSeedView() {
  const dl = $('#seed-anime-datalist');
  if (dl) {
    const seen = new Set();
    const opts = [];
    for (const a of (state.library || [])) {
      if (a.id === 'example-japanese-stories') continue;
      const lbl = a.title || a.id;
      if (lbl && !seen.has(lbl)) { seen.add(lbl); opts.push(`<option value="${esc(lbl)}"></option>`); }
    }
    dl.innerHTML = opts.join('');
  }
  setEngineIdeView(engineIdeView, { skipAtlasLoad: engineIdeView !== 'forge' && engineIdeView !== 'atlas' });
  refreshSeedStatus();
  if (!seedPollTimer) {
    seedPollTimer = setInterval(() => {
      if (curTab === 'seed') refreshSeedStatus();
    }, 2500);
  }
}

$$('#engine-ide-bar [data-ide-view]').forEach(btn => {
  btn.onclick = () => {
    const v = btn.dataset.ideView || 'engine';
    setEngineIdeView(v);
  };
});

const ENGINE_SUB_SINGLE_EXT_RE = /\.(srt|ass|ssa|vtt)$/i;
const ENGINE_SUB_BATCH_EXT_RE = /\.(srt|ass|ssa|vtt|zip)$/i;
let engineSubUploadTarget = { seriesId: '', episodeId: '' };

// SG-015: Restrict episode-specific subtitle upload to a single unambiguous non-archive file.
function validateEngineSubUploadSelection(files, seriesId, episodeId = '') {
  const list = Array.isArray(files) ? files.filter(Boolean) : [];
  const sid = String(seriesId || '').trim();
  const eid = String(episodeId || '').trim();
  if (!list.length || !sid) {
    return { ok: false, error: 'No subtitle file selected.' };
  }
  if (eid) {
    if (list.length > 1) {
      return {
        ok: false,
        error: 'Episode upload accepts only one subtitle file at a time. Select a single .srt/.ass/.ssa/.vtt file or use series-level upload for a batch.',
      };
    }
    const fname = String(list[0].name || '').trim();
    if (/\.zip$/i.test(fname)) {
      return {
        ok: false,
        error: 'ZIP archives cannot be attached directly to a single episode. Extract the episode subtitle file or use series-level upload.',
      };
    }
    if (!ENGINE_SUB_SINGLE_EXT_RE.test(fname)) {
      return {
        ok: false,
        error: 'Episode upload requires a single .srt, .ass, .ssa, or .vtt subtitle file.',
      };
    }
    return { ok: true, files: [list[0]] };
  }
  const seenNames = new Set();
  for (const f of list) {
    const fname = String(f.name || '').trim();
    if (!ENGINE_SUB_BATCH_EXT_RE.test(fname)) {
      return {
        ok: false,
        error: `Unsupported subtitle file "${fname}". Choose .srt, .ass, .ssa, .vtt, or .zip files.`,
      };
    }
    const norm = fname.toLowerCase();
    if (seenNames.has(norm)) {
      return {
        ok: false,
        error: `Duplicate subtitle file "${fname}" in selection. Remove duplicate files before uploading.`,
      };
    }
    seenNames.add(norm);
  }
  return { ok: true, files: list };
}

function triggerEngineSubUpload(seriesId, episodeId = '') {
  const inp = $('#engine-sub-file-inp');
  const sid = String(seriesId || '').trim();
  const eid = String(episodeId || '').trim();
  if (!inp || !sid) return;
  if (eid) {
    inp.multiple = false;
    inp.removeAttribute('multiple');
    inp.accept = '.srt,.ass,.ssa,.vtt';
  } else {
    inp.multiple = true;
    inp.setAttribute('multiple', '');
    inp.accept = '.srt,.ass,.ssa,.vtt,.zip';
  }
  engineSubUploadTarget = { seriesId: sid, episodeId: eid };
  inp.value = '';
  inp.click();
}

async function handleEngineSubUploadFiles(files, seriesId, episodeId = '') {
  const sid = String(seriesId || '').trim();
  const eid = String(episodeId || '').trim();
  const check = validateEngineSubUploadSelection(files, sid, eid);
  if (!check.ok) {
    toast(check.error, true);
    return { ok: false, error: check.error, attached: 0, cues: 0 };
  }
  if (eid) {
    const series = (state?.library || []).find(a => a && a.id === sid);
    const ep = series && Array.isArray(series.episodes) ? series.episodes.find(x => x && x.id === eid) : null;
    if (ep && ep.has_subtitles && typeof confirm === 'function') {
      const label = ep.title || `Episode ${ep.number || eid}`;
      if (!confirm(`Replace existing JP subtitles for ${label} with "${check.files[0].name}"?`)) {
        return { ok: false, cancelled: true, attached: 0, cues: 0 };
      }
    }
  }
  let totalAttached = 0;
  let totalCues = 0;
  const acctHeaders = (typeof SangoAcct !== 'undefined' && typeof SangoAcct.headers === 'function')
    ? SangoAcct.headers()
    : {};
  for (const f of check.files) {
    const opKey = `upsub:${sid}:${f.name}`;
    beginEnginePendingOp(opKey, {
      title: sid,
      stage: 'subtitles',
      label: `Attaching ${f.name} → ${sid}…`,
      item: sid,
      switchToLogs: false,
    });
    try {
      const qs = eid ? `?episode_id=${encodeURIComponent(eid)}` : '';
      const resp = await fetch(`/api/anime/${encodeURIComponent(sid)}/upload-sub${qs}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: Object.assign({ 'X-Filename': encodeURIComponent(f.name) }, acctHeaders),
        body: await f.arrayBuffer(),
      });
      const res = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(res.error || 'Subtitle attach failed');
      if (res.library) state.library = res.library;
      const att = Array.isArray(res.attached) ? res.attached : [];
      const cues = att.reduce((a, x) => a + Number(x.cue_count || 0), 0);
      totalAttached += att.length;
      totalCues += cues;
      endEnginePendingOp(opKey, true, `Attached ${att.length} JP sub(s) (${cues.toLocaleString()} cues) → ${sid}`, 'subtitles', sid);
    } catch (err) {
      endEnginePendingOp(opKey, false, err.message || 'Subtitle attach failed', 'subtitles', sid);
      toast(err.message || 'Subtitle attach failed', true);
    }
  }
  if (totalAttached > 0) {
    toast(`Attached ${totalAttached} JP subtitle${totalAttached === 1 ? '' : 's'} (${totalCues.toLocaleString()} cues) ✓`);
    if (currentTrack && currentTrack.anime.id === sid) {
      loadSubtitlesForTrack(currentTrack.anime.id, currentTrack.ep.id);
    }
    renderAnimeView();
    refreshSeedStatus();
  }
  return { ok: totalAttached > 0, attached: totalAttached, cues: totalCues };
}

if ($('#engine-sub-file-inp')) {
  $('#engine-sub-file-inp').addEventListener('change', async e => {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    const { seriesId, episodeId } = engineSubUploadTarget;
    if (!files.length || !seriesId) return;
    await handleEngineSubUploadFiles(files, seriesId, episodeId);
  });
}

$$('#engine-core-filters .lg-tab').forEach(btn => {
  btn.onclick = () => {
    engineCoreFilter = btn.dataset.coreFilter || 'all';
    if (lgLastData) drawPipelineState(lgLastData);
  };
});
if ($('#engine-modality-filter')) {
  $('#engine-modality-filter').onchange = e => {
    engineModalityFilter = e.target.value || 'all';
    if (lgLastData) drawPipelineState(lgLastData);
  };
}
if ($('#engine-core-q')) {
  $('#engine-core-q').oninput = e => {
    engineCoreSearch = e.target.value || '';
    if (lgLastData) drawPipelineState(lgLastData);
  };
}
$$('#engine-cli-tabs .lg-tab').forEach(btn => {
  btn.onclick = () => {
    lgActiveTab = btn.dataset.cliTab || 'logs';
    engineArmedKey = '';
    if (lgActiveTab === 'audit' && !lgAuditReport) runLgAudit();
    if (lgLastData) drawPipelineState(lgLastData);
  };
});
if ($('#engine-cli-form')) {
  $('#engine-cli-form').onsubmit = e => {
    e.preventDefault();
    const inp = $('#engine-cli-inp');
    if (!inp) return;
    const val = inp.value;
    inp.value = '';
    const cliEl = $('#seed-list');
    if (cliEl) cliEl._pinnedBottom = true;
    runEngineCliCommand(val);
  };
  const cliInp = $('#engine-cli-inp');
  if (cliInp) {
    cliInp.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp' && engineCliHistory.length) {
        e.preventDefault();
        engineCliHistIdx = Math.max(0, engineCliHistIdx - 1);
        cliInp.value = engineCliHistory[engineCliHistIdx] || '';
      } else if (e.key === 'ArrowDown' && engineCliHistory.length) {
        e.preventDefault();
        engineCliHistIdx = Math.min(engineCliHistory.length, engineCliHistIdx + 1);
        cliInp.value = engineCliHistory[engineCliHistIdx] || '';
      }
    });
  }
}
if ($('#engine-import-close')) $('#engine-import-close').onclick = () => closeEngineImportModal();
if ($('#engine-import-modal')) {
  $('#engine-import-modal').addEventListener('click', e => {
    if (e.target === $('#engine-import-modal')) closeEngineImportModal();
  });
}
if ($('#engine-new-media-btn')) {
  $('#engine-new-media-btn').onclick = () => {
    closeEngineImportModal();
    if ($('#add-modal')) { $('#add-modal').hidden = false; $('#am-title')?.focus(); }
  };
}
if ($('#seed-bulk-btn')) {
  $('#seed-bulk-btn').addEventListener('click', () => closeEngineImportModal());
}
if ($('#seed-lock-btn')) {
  $('#seed-lock-btn').onclick = async () => {
    try { await api('/api/engine/lock', { method: 'POST' }); } catch {}
    engineUnlocked = false;
    if (state) state.engine_unlocked = false;
    if (typeof syncEngineForgeLifecycle === 'function') syncEngineForgeLifecycle(false);
    toast('Sango IDE locked');
    setTab('anime');
  };
}
if ($('#lg-clear-done-btn')) {
  $('#lg-clear-done-btn').onclick = async () => {
    try {
      const res = await api('/api/pipeline/jobs/clear-completed', { method: 'POST' });
      engineFeedback(`Cleared ${res.removed || 0} completed job(s)`, 'ok', 'engine');
      refreshSeedStatus();
    } catch (e) { engineFeedback(e.message || 'Clear failed', 'err', 'engine'); }
  };
}
if ($('#seed-refresh-btn')) {
  $('#seed-refresh-btn').onclick = () => {
    if (lgActiveTab === 'audit') runLgAudit();
    else refreshSeedStatus();
  };
}
if ($('#seed-start-btn')) {
  $('#seed-start-btn').onclick = async () => {
    try {
      await api('/api/seeder/start', { method: 'POST' });
      engineFeedback('aria2c daemon started', 'ok', 'engine');
      refreshSeedStatus();
    } catch (e) { engineFeedback(e.message || 'Failed to start engine', 'err', 'engine'); }
  };
}

async function importTorrentFiles(fileList) {
  const files = [...(fileList || [])].filter(f => f.name.toLowerCase().endsWith('.torrent'));
  if (!files.length) return engineFeedback('Choose a .torrent file', 'warn', 'acquire');
  const targetSeries = ($('#seed-target-series')?.value || '').trim();
  let added = 0;
  for (const f of files) {
    try {
      const buf = await f.arrayBuffer();
      const hdrs = { 'X-Filename': encodeURIComponent(f.name) };
      if (targetSeries) hdrs['X-Target-Series'] = encodeURIComponent(targetSeries);
      const resp = await fetch('/api/seeder/add-torrent', {
        method: 'POST',
        headers: hdrs,
        body: buf,
      });
      const res = await resp.json();
      if (!resp.ok) throw new Error(res.error || 'Import failed');
      added++;
    } catch (e) {
      engineFeedback(`${f.name}: ${e.message || 'Import failed'}`, 'err', 'acquire');
    }
  }
  if (added > 0) {
    closeEngineImportModal();
    lgActiveTab = 'logs';
    engineFeedback(`Imported ${added} .torrent${targetSeries ? ` → ${targetSeries}` : ''}`, 'ok', 'acquire');
    refreshSeedStatus();
  }
}

const seedDrop = $('#seed-drop');
const seedFileInp = $('#seed-torrent-file');
if (seedDrop && seedFileInp) {
  seedDrop.onclick = () => seedFileInp.click();
  seedFileInp.onchange = e => { importTorrentFiles(e.target.files); seedFileInp.value = ''; };
  seedDrop.ondragover = e => { e.preventDefault(); e.stopPropagation(); seedDrop.classList.add('drag'); };
  seedDrop.ondragleave = () => seedDrop.classList.remove('drag');
  seedDrop.ondrop = e => {
    e.preventDefault(); e.stopPropagation();
    seedDrop.classList.remove('drag');
    importTorrentFiles(e.dataTransfer?.files);
  };
}

if ($('#seed-magnet-btn')) {
  $('#seed-magnet-btn').onclick = async () => {
    const m = $('#seed-magnet-inp').value.trim();
    if (!m) return engineFeedback('Paste a magnet:? URL', 'warn', 'acquire');
    const targetSeries = ($('#seed-target-series')?.value || '').trim();
    const btn = $('#seed-magnet-btn');
    btn.disabled = true; btn.textContent = 'Adding…';
    try {
      const payload = targetSeries ? { magnet: m, target_series: targetSeries } : { magnet: m };
      await api('/api/seeder/add-magnet', { method: 'POST', body: JSON.stringify(payload) });
      $('#seed-magnet-inp').value = '';
      closeEngineImportModal();
      lgActiveTab = 'logs';
      engineFeedback(targetSeries ? `Magnet added → ${targetSeries}` : 'Magnet added', 'ok', 'acquire');
      refreshSeedStatus();
    } catch (e) { engineFeedback(e.message || 'Failed adding magnet', 'err', 'acquire'); }
    finally { btn.disabled = false; btn.textContent = '+ Add Magnet'; }
  };
}

// The owner control must work before the 3D engine has loaded.
let arenaDevPanelOpen = false;

function isNathanProfile() {
  const acct = state.active_account || (state.accounts || []).find(a => a.id === state.active_account_id);
  if (!acct) return false;
  const id = String(acct.id || '').toLowerCase();
  const u = String(acct.username || '').toLowerCase();
  const dn = String(acct.display_name || '').toLowerCase();
  return id === 'default' || u === 'nathan' || dn === 'nathan';
}

function syncArenaDevNavIcon() {
  const btn = $('#b-dev-lab');
  const panel = $('#arena-dev-panel');
  const allowed = isNathanProfile();
  if (btn) {
    btn.hidden = !allowed;
    btn.setAttribute('aria-selected', allowed && arenaDevPanelOpen ? 'true' : 'false');
  }
  if (!allowed && arenaDevPanelOpen) {
    arenaDevPanelOpen = false;
    if (panel) panel.hidden = true;
  }
}
