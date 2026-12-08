/* ================= ACOUSTIC SKIP INTRO & SKIP OUTRO ================= */
async function ensureSeriesSkipSegments(animeId) {
  if (!animeId) return;
  if (skipSegmentsCache.has(animeId)) return;
  try {
    const res = await api(`/api/anime/${encodeURIComponent(animeId)}/skip`);
    if (res && res.episodes && Object.keys(res.episodes).length > 0) {
      skipSegmentsCache.set(animeId, res.episodes);
      syncSkipIntroButton();
    } else if (res && res.scanning) {
      // Retry once after background acoustic scan finishes
      setTimeout(async () => {
        try {
          const r2 = await api(`/api/anime/${encodeURIComponent(animeId)}/skip`);
          if (r2 && r2.episodes && Object.keys(r2.episodes).length > 0) {
            skipSegmentsCache.set(animeId, r2.episodes);
            syncSkipIntroButton();
          }
        } catch {}
      }, 25000);
    }
  } catch {}
}

function syncSkipIntroButton() {
  const btn = $('#local-skip-btn');
  if (!btn) return;
  if (activeMediaSource !== 'local' || !currentTrack || curTab !== 'subs' || localAudioOnly) {
    btn.hidden = true;
    activeSkipAction = null;
    return;
  }
  const epsMap = skipSegmentsCache.get(currentTrack.anime.id);
  const seg = epsMap ? epsMap[currentTrack.ep.id] : null;
  if (!seg) {
    btn.hidden = true;
    activeSkipAction = null;
    return;
  }
  const t = audio.currentTime || 0;
  if (seg.intro && t >= Math.max(0, seg.intro.start - 0.5) && t < seg.intro.end - 1.5) {
    activeSkipAction = { kind: 'intro', end: seg.intro.end };
    btn.textContent = 'Skip Intro →';
    btn.hidden = false;
    return;
  }
  if (seg.outro && t >= Math.max(0, seg.outro.start - 0.5) && t < seg.outro.end - 1.5) {
    activeSkipAction = { kind: 'outro', end: seg.outro.end };
    btn.textContent = 'Skip Outro →';
    btn.hidden = false;
    return;
  }
  btn.hidden = true;
  activeSkipAction = null;
}

if ($('#local-skip-btn')) {
  $('#local-skip-btn').onclick = e => {
    e.stopPropagation();
    if (!activeSkipAction || !currentTrack) return;
    const dur = audio.duration || currentTrack.ep.duration_secs || 0;
    if (activeSkipAction.kind === 'outro' && dur > 0 && activeSkipAction.end >= dur - 6) {
      playQueueIndex(queueIdx + 1);
      toast('Skipped Outro → Next Episode');
    } else {
      audio.currentTime = activeSkipAction.end;
      syncSubtitleToAudio(true);
      syncSkipIntroButton();
      toast(activeSkipAction.kind === 'intro' ? 'Skipped Intro' : 'Skipped Outro');
    }
  };
}
audio.addEventListener('timeupdate', syncSkipIntroButton);
audio.addEventListener('loadedmetadata', () => {
  if (currentTrack?.anime?.id) ensureSeriesSkipSegments(currentTrack.anime.id);
  pingMyPresence();
});

// Unified Local Anime Cinema Control Bar + Right-Hand Episodes Rail + Theatre Toggle
let localSubsOn = true;
let localRailOn = true;
let localCinemaIdleTimer = 0;

function updateLocalFoldUI() {
  const vsubs = $('#v-subs');
  if (!vsubs) return;
  vsubs.classList.toggle('subs-off', !localSubsOn && !localAudioOnly);
  vsubs.classList.toggle('rail-hidden', !localRailOn && !localAudioOnly);
  if ($('#sub-subs-toggle')) $('#sub-subs-toggle').classList.toggle('on', localSubsOn || localAudioOnly);
  if ($('#lc-cc')) $('#lc-cc').classList.toggle('on', localSubsOn || localAudioOnly);
  if ($('#sub-rail-toggle')) $('#sub-rail-toggle').classList.toggle('on', localRailOn);
  const thBtn = $('#lc-theatre');
  if (thBtn) {
    const inTheatre = !localRailOn;
    thBtn.classList.toggle('on', inTheatre);
    thBtn.setAttribute('aria-pressed', inTheatre ? 'true' : 'false');
    thBtn.title = inTheatre ? 'Default view · Show episodes (T)' : 'Theatre mode (T)';
  }
}
async function toggleLocalSubs() {
  if (modeTransitioning || localAudioOnly) return;
  const vsubs = $('#v-subs');
  const stage = $('#local-vid-wrap');
  const trace = $('#local-trace-wrap');
  const sc = $('#sub-scroll');
  const nextSubsOn = !localSubsOn;
  if (!vsubs || !stage || curTab !== 'subs') {
    localSubsOn = nextSubsOn;
    updateLocalFoldUI();
    if (localSubsOn) syncSubtitleToAudio(true);
    return;
  }
  modeTransitioning = true;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  try {
    const rStage0 = stage.getBoundingClientRect();
    const rTrace0 = (trace && !trace.hidden && !vsubs.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    if (localRailOn) vsubs.classList.add('rail-out');
    if (!nextSubsOn && sc) {
      await animEl(sc, [
        { opacity: 1, transform: 'translateY(0px)' },
        { opacity: 0, transform: 'translateY(-12px)' }
      ], 220, EASE);
    } else if (localRailOn) {
      await waitMs(220);
    }

    localSubsOn = nextSubsOn;
    updateLocalFoldUI();
    if (localSubsOn) syncSubtitleToAudio(true);

    const rStage1 = stage.getBoundingClientRect();
    const rTrace1 = (trace && !trace.hidden && !vsubs.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    const dxS = rStage0.left - rStage1.left;
    const dyS = rStage0.top - rStage1.top;
    const sxS = rStage1.width > 1 ? rStage0.width / rStage1.width : 1;
    const syS = rStage1.height > 1 ? rStage0.height / rStage1.height : 1;

    const anims = [
      animEl(stage, [
        { transformOrigin: 'top left', transform: `translate(${dxS}px,${dyS}px) scale(${sxS},${syS})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scale(1,1)' }
      ], 440, EASE)
    ];
    if (trace && rTrace0 && rTrace1) {
      const dxT = rTrace0.left - rTrace1.left;
      const dyT = rTrace0.top - rTrace1.top;
      const sxT = rTrace1.width > 1 ? rTrace0.width / rTrace1.width : 1;
      anims.push(animEl(trace, [
        { transformOrigin: 'top left', transform: `translate(${dxT}px,${dyT}px) scaleX(${sxT})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scaleX(1)' }
      ], 440, EASE));
    }
    if (nextSubsOn && sc) {
      sc.getAnimations().forEach(a => a.cancel());
      anims.push(animEl(sc, [
        { opacity: 0, transform: 'translateY(-12px)' },
        { opacity: 1, transform: 'translateY(0px)' }
      ], 420, EASE));
    }
    requestAnimationFrame(() => vsubs.classList.remove('rail-out'));
    await Promise.race([Promise.all(anims), waitMs(520)]);
  } finally {
    stage.getAnimations().forEach(a => a.cancel());
    if (trace) trace.getAnimations().forEach(a => a.cancel());
    if (sc) { sc.getAnimations().forEach(a => a.cancel()); sc.style.opacity = ''; sc.style.transform = ''; }
    vsubs.classList.remove('rail-out');
    modeTransitioning = false;
  }
}

async function toggleLocalRail() {
  if (modeTransitioning || localAudioOnly) return;
  const vsubs = $('#v-subs');
  const stage = $('#local-vid-wrap');
  const trace = $('#local-trace-wrap');
  const sc = $('#sub-scroll');
  const nextRailOn = !localRailOn;
  if (!vsubs || !stage || curTab !== 'subs') {
    localRailOn = nextRailOn;
    updateLocalFoldUI();
    if (typeof syncPlayerPaneRailHidden === 'function') syncPlayerPaneRailHidden('anime', !localRailOn);
    return;
  }
  modeTransitioning = true;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  try {
    const rStage0 = stage.getBoundingClientRect();
    const rTrace0 = (trace && !trace.hidden && !vsubs.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    const rSc0 = (sc && localSubsOn) ? sc.getBoundingClientRect() : null;
    if (!nextRailOn) {
      vsubs.classList.add('rail-out');
      await waitMs(180);
    } else {
      vsubs.classList.add('rail-out');
    }

    localRailOn = nextRailOn;
    updateLocalFoldUI();
    if (typeof syncPlayerPaneRailHidden === 'function') syncPlayerPaneRailHidden('anime', !localRailOn);

    const rStage1 = stage.getBoundingClientRect();
    const rTrace1 = (trace && !trace.hidden && !vsubs.classList.contains('trace-off')) ? trace.getBoundingClientRect() : null;
    const rSc1 = (sc && localSubsOn) ? sc.getBoundingClientRect() : null;
    const dxS = rStage0.left - rStage1.left;
    const dyS = rStage0.top - rStage1.top;
    const sxS = rStage1.width > 1 ? rStage0.width / rStage1.width : 1;
    const syS = rStage1.height > 1 ? rStage0.height / rStage1.height : 1;

    const anims = [
      animEl(stage, [
        { transformOrigin: 'top left', transform: `translate(${dxS}px,${dyS}px) scale(${sxS},${syS})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scale(1,1)' }
      ], 380, EASE)
    ];
    if (trace && rTrace0 && rTrace1) {
      const dxT = rTrace0.left - rTrace1.left;
      const dyT = rTrace0.top - rTrace1.top;
      const sxT = rTrace1.width > 1 ? rTrace0.width / rTrace1.width : 1;
      anims.push(animEl(trace, [
        { transformOrigin: 'top left', transform: `translate(${dxT}px,${dyT}px) scaleX(${sxT})` },
        { transformOrigin: 'top left', transform: 'translate(0px,0px) scaleX(1)' }
      ], 380, EASE));
    }
    if (sc && rSc0 && rSc1) {
      const dxC = rSc0.left - rSc1.left;
      const dyC = rSc0.top - rSc1.top;
      anims.push(animEl(sc, [
        { transform: `translate(${dxC}px,${dyC}px)` },
        { transform: 'translate(0px,0px)' }
      ], 380, EASE));
    }
    requestAnimationFrame(() => vsubs.classList.remove('rail-out'));
    await Promise.race([Promise.all(anims), waitMs(480)]);
  } finally {
    stage.getAnimations().forEach(a => a.cancel());
    if (trace) trace.getAnimations().forEach(a => a.cancel());
    if (sc) sc.getAnimations().forEach(a => a.cancel());
    vsubs.classList.remove('rail-out');
    modeTransitioning = false;
  }
}
if ($('#sub-subs-toggle')) $('#sub-subs-toggle').onclick = toggleLocalSubs;
if ($('#lc-cc')) $('#lc-cc').onclick = e => { e.stopPropagation(); toggleLocalSubs(); };
if ($('#sub-rail-toggle')) $('#sub-rail-toggle').onclick = toggleLocalRail;
if ($('#lc-theatre')) $('#lc-theatre').onclick = e => { e.stopPropagation(); toggleLocalRail(); };

function syncLocalCinemaBar() {
  const wrap = $('#local-vid-wrap');
  if (!wrap || wrap.hidden || curTab !== 'subs' || localAudioOnly) return;
  const playing = !audio.paused;
  wrap.classList.toggle('cinema-paused', !playing);
  const pb = $('#lc-play');
  if (pb && pb.dataset.playing !== (playing ? '1' : '0')) {
    pb.dataset.playing = playing ? '1' : '0';
    pb.innerHTML = playing ? IC_PAUSE : IC_PLAY;
  }
  const cpb = $('#local-center-play');
  if (cpb && cpb.dataset.playing !== (playing ? '1' : '0')) {
    cpb.dataset.playing = playing ? '1' : '0';
    cpb.innerHTML = playing ? IC_PAUSE_LG : IC_PLAY_LG;
    cpb.setAttribute('aria-label', playing ? 'Pause video' : 'Play video');
  }
  const cur = safeFinitePos(audio.currentTime);
  const dur = safeLocalDuration();
  const fill = $('#lc-fill');
  if (fill) fill.style.width = dur > 0 ? Math.min(100, (cur / dur) * 100).toFixed(2) + '%' : '0%';
  const tm = $('#lc-time');
  if (tm) tm.textContent = dur > 0 ? `${fmtClock(cur)} / ${fmtClock(dur)}` : fmtClock(cur);
  if ($('#lc-spd')) $('#lc-spd').textContent = (audio.playbackRate || 1) + '×';
  if ($('#lc-vol') && !$('#lc-vol').matches(':active')) $('#lc-vol').value = String(Math.round((audio.muted ? 0 : audio.volume) * 100));
}
let localCinemaWakeTimer = 0;
function hideLocalCinemaChrome() {
  const wrap = $('#local-vid-wrap');
  if (!wrap) return;
  clearTimeout(localCinemaWakeTimer);
  localCinemaWakeTimer = 0;
  clearTimeout(localCinemaIdleTimer);
  wrap.classList.remove('cinema-show');
  wrap.classList.add('cinema-chrome-hidden');
  const ov = wrap.querySelector('.fs-overlay');
  if (ov) ov.classList.add('fs-idle');
  if (typeof closeSubGearPop === 'function' && !$('#sub-gear-pop')?.hidden) closeSubGearPop();
  if (typeof closeSubEpPop === 'function' && !$('#sub-ep-pop')?.hidden) closeSubEpPop();
  if ($('#fs-style-pop') && !$('#fs-style-pop').hidden) $('#fs-style-pop').hidden = true;
  if (popOpen) closeDictPop(true);
}
function bumpLocalCinemaBar(immediate = false) {
  const wrap = $('#local-vid-wrap');
  if (!wrap) return;
  wrap.classList.remove('cinema-chrome-hidden');
  const isShown = wrap.classList.contains('cinema-show') || wrap.classList.contains('cinema-paused');
  const showNow = () => {
    clearTimeout(localCinemaWakeTimer);
    localCinemaWakeTimer = 0;
    wrap.classList.remove('cinema-chrome-hidden');
    wrap.classList.add('cinema-show');
    clearTimeout(localCinemaIdleTimer);
    localCinemaIdleTimer = setTimeout(() => {
      if (wrap.classList.contains('gear-open') || wrap.classList.contains('eps-open')) return;
      wrap.classList.remove('cinema-show');
    }, isTouchMobile() ? 3600 : 2200);
  };
  if (immediate || isShown) {
    showNow();
  } else if (!localCinemaWakeTimer) {
    localCinemaWakeTimer = setTimeout(showNow, 175);
  }
}
const localShield = $('#local-touch-shield');
if (localShield) {
  let lcClickTimer = 0;
  let dtPendingTimer = 0, dtPendingZone = 0, dtPendingAt = 0;
  let dtLastZone = 0, dtLastAt = 0, dtStreak = 0;
  localShield.addEventListener('click', e => {
    e.stopPropagation();
    if (window._mobDragJustEndedAt && (Date.now() - window._mobDragJustEndedAt) < 280) return;
    if (popOpen) { closeDictPop(true); return; }
    if (!$('#sub-gear-pop')?.hidden || !$('#sub-ep-pop')?.hidden || !$('#fs-style-pop')?.hidden) { hideLocalCinemaChrome(); return; }
    const wrap = $('#local-vid-wrap');
    const inFs = !!getActiveFsEl();
    if (isTouchMobile() || inFs) {
      const toggleTwoTapChrome = () => {
        const ov = wrap?.querySelector('.fs-overlay');
        const chromeHidden = wrap?.classList.contains('cinema-chrome-hidden');
        const shown = !chromeHidden && (
          wrap?.classList.contains('cinema-show')
          || wrap?.classList.contains('cinema-paused')
          || (inFs && ov && !ov.classList.contains('fs-idle'))
        );
        if (shown) {
          hideLocalCinemaChrome();
        } else {
          bumpLocalCinemaBar(true);
          if (inFs) bumpFsHud(true);
          syncLocalCinemaBar();
        }
      };
      const relX = getStageRelX(wrap, localShield, e.clientX, e.clientY);
      const zone = relX < 0.36 ? -1 : (relX > 0.64 ? 1 : 0);
      if (isTouchMobile() && zone !== 0) {
        const now = Date.now();
        const flashEl = $('#local-dt-flash');
        if (zone === dtLastZone && (now - dtLastAt) < 650) {
          dtStreak++;
          dtLastAt = now;
          stepSubtitleCue(zone, true);
          showDoubleTapFlash(flashEl, zone, dtStreak);
          return;
        }
        if (dtPendingTimer && zone === dtPendingZone && (now - dtPendingAt) < 360) {
          clearTimeout(dtPendingTimer);
          dtPendingTimer = 0;
          dtLastZone = zone;
          dtLastAt = now;
          dtStreak = 1;
          stepSubtitleCue(zone, true);
          showDoubleTapFlash(flashEl, zone, 1);
          return;
        }
        clearTimeout(dtPendingTimer);
        dtPendingZone = zone;
        dtPendingAt = now;
        dtPendingTimer = setTimeout(() => {
          dtPendingTimer = 0;
          toggleTwoTapChrome();
        }, 250);
        return;
      }
      clearTimeout(dtPendingTimer);
      dtPendingTimer = 0;
      toggleTwoTapChrome();
      return;
    }
    bumpLocalCinemaBar(true);
    if (lcClickTimer) {
      clearTimeout(lcClickTimer);
      lcClickTimer = 0;
      togglePlayerFullscreen('local');
    } else {
      lcClickTimer = setTimeout(() => {
        lcClickTimer = 0;
        togglePlayPause();
        setTimeout(syncLocalCinemaBar, 80);
      }, 210);
    }
  });
}
if ($('#local-center-play')) {
  $('#local-center-play').onclick = e => {
    e.stopPropagation();
    bumpLocalCinemaBar(true);
    if (getActiveFsEl()) bumpFsHud(true);
    togglePlayPause();
    setTimeout(syncLocalCinemaBar, 80);
  };
}

// YouTube-style Portrait Minimize (top-left bare down-chevron + interactive Drag-Down-to-Miniplayer!)
function minimizePlayerToMiniPip(kind) {
  const isYt = kind === 'yt';
  const sec = $(isYt ? '#v-yt-play' : '#v-subs');
  const stage = $(isYt ? '#yt-stage-fs' : '#local-vid-wrap');
  const bgTab = $(isYt ? '#v-yt' : '#v-anime');
  const fadeEls = isYt
    ? [$('#yt-scroll'), $('#v-yt-play .sub-bottom-bar')]
    : [$('#sub-scroll'), $('#local-bottom-bar')];
  if (typeof closeDictPop === 'function' && popOpen) closeDictPop(false);
  if (typeof closeSubGearPop === 'function') closeSubGearPop();
  if (typeof closeSubEpPop === 'function') closeSubEpPop();
  pipDismissedKey = '';

  if (window.innerWidth <= 680 && stage && sec && !getActiveFsEl()) {
    if (bgTab) bgTab.hidden = false;
    sec.classList.add('mob-dragging-down');
    const dstY = Math.max(180, window.innerHeight * 0.56);
    const dstX = window.innerWidth * 0.18;
    stage.style.transition = 'transform .20s cubic-bezier(.22,1,.36,1), border-radius .20s ease, box-shadow .20s ease';
    stage.style.transformOrigin = 'center top';
    stage.style.transform = `translate3d(${dstX.toFixed(1)}px, ${dstY.toFixed(1)}px, 0) scale(0.54)`;
    stage.style.borderRadius = '14px';
    stage.style.boxShadow = '0 18px 48px rgba(0,0,0,.62)';
    fadeEls.forEach(el => {
      if (!el) return;
      el.style.transition = 'opacity .16s ease, transform .18s ease';
      el.style.opacity = '0';
      el.style.transform = 'translateY(48px)';
    });
    setTimeout(() => {
      sec.classList.remove('mob-dragging-down');
      stage.style.transition = '';
      stage.style.transformOrigin = '';
      stage.style.transform = '';
      stage.style.borderRadius = '';
      stage.style.boxShadow = '';
      fadeEls.forEach(el => {
        if (!el) return;
        el.style.transition = '';
        el.style.opacity = '';
        el.style.transform = '';
      });
      setTab(isYt ? 'yt' : 'anime');
      if (typeof syncMiniPip === 'function') syncMiniPip();
    }, 190);
    return;
  }
  setTab(isYt ? 'yt' : 'anime');
  if (typeof syncMiniPip === 'function') syncMiniPip();
}

if ($('#local-min-btn')) {
  $('#local-min-btn').onclick = e => {
    e.stopPropagation();
    minimizePlayerToMiniPip('local');
  };
}
if ($('#yt-min-btn')) {
  $('#yt-min-btn').onclick = e => {
    e.stopPropagation();
    minimizePlayerToMiniPip('yt');
  };
}

(function initMobileDragDownToMiniPip() {
  function bindStageDrag(kind) {
    const isYt = kind === 'yt';
    const stage = $(isYt ? '#yt-stage-fs' : '#local-vid-wrap');
    const sec = $(isYt ? '#v-yt-play' : '#v-subs');
    if (!stage || !sec) return;
    let ptrId = null, startX = 0, startY = 0, lastY = 0, lastT = 0, vy = 0;
    let dragging = false, peekedBg = false;

    const getFadeEls = () => isYt
      ? [$('#yt-scroll'), $('#v-yt-play .sub-bottom-bar')]
      : [$('#sub-scroll'), $('#local-bottom-bar')];

    const cleanupVisuals = (keepBgVisible) => {
      const bgTab = $(isYt ? '#v-yt' : '#v-anime');
      sec.classList.remove('mob-dragging-down');
      stage.style.transition = '';
      stage.style.transformOrigin = '';
      stage.style.transform = '';
      stage.style.borderRadius = '';
      stage.style.boxShadow = '';
      getFadeEls().forEach(el => {
        if (!el) return;
        el.style.transition = '';
        el.style.opacity = '';
        el.style.transform = '';
      });
      if (peekedBg && !keepBgVisible && bgTab && curTab === (isYt ? 'yt-play' : 'subs')) {
        bgTab.hidden = true;
      }
      peekedBg = false;
    };

    stage.addEventListener('pointerdown', e => {
      if (window.innerWidth > 680) return;
      if (typeof getActiveFsEl === 'function' && getActiveFsEl()) return;
      if (sec.classList.contains('audio-only')) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('.yt-cinema-bar, button, input, .skip-pill, #sub-gear-pop, #sub-ep-pop, #dict-pop')) return;
      ptrId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      lastY = startY;
      lastT = performance.now();
      vy = 0;
      dragging = false;
    });

    stage.addEventListener('pointermove', e => {
      if (ptrId === null || e.pointerId !== ptrId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragging) {
        if (dy > 14 && dy > Math.abs(dx) * 1.15) {
          dragging = true;
          try { stage.setPointerCapture(ptrId); } catch {}
          const bgTab = $(isYt ? '#v-yt' : '#v-anime');
          if (bgTab && bgTab.hidden) {
            bgTab.hidden = false;
            peekedBg = true;
          }
          sec.classList.add('mob-dragging-down');
          stage.style.transition = 'none';
          stage.style.transformOrigin = 'center top';
          getFadeEls().forEach(el => { if (el) el.style.transition = 'none'; });
        } else if (Math.abs(dx) > 18 || dy < -18) {
          ptrId = null;
          return;
        } else {
          return;
        }
      }
      e.preventDefault();
      const now = performance.now();
      const dt = Math.max(8, now - lastT);
      vy = (e.clientY - lastY) / dt;
      lastY = e.clientY;
      lastT = now;

      const clampedDy = Math.max(0, dy);
      const p = Math.min(1, clampedDy / (window.innerHeight * 0.50));
      const scale = 1 - p * 0.44;
      const tx = p * (window.innerWidth * 0.16);
      const ty = clampedDy * 0.86;
      stage.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      stage.style.borderRadius = `${Math.round(p * 14)}px`;
      stage.style.boxShadow = `0 18px 48px rgba(0,0,0,${(p * 0.62).toFixed(2)})`;
      const fadeOp = Math.max(0, 1 - p * 1.85);
      getFadeEls().forEach(el => {
        if (!el) return;
        el.style.opacity = fadeOp.toFixed(2);
        el.style.transform = `translateY(${(clampedDy * 0.32).toFixed(1)}px)`;
      });
    }, { passive: false });

    const finishDrag = e => {
      if (ptrId === null || (e && e.pointerId !== ptrId)) return;
      const wasDragging = dragging;
      const dy = e ? (e.clientY - startY) : 0;
      try { if (wasDragging) stage.releasePointerCapture(ptrId); } catch {}
      ptrId = null;
      dragging = false;
      if (!wasDragging) return;
      window._mobDragJustEndedAt = Date.now();

      const commit = dy >= 95 || (vy > 0.52 && dy > 42);
      if (commit) {
        pipDismissedKey = '';
        const dstY = Math.max(180, window.innerHeight * 0.56);
        const dstX = window.innerWidth * 0.18;
        stage.style.transition = 'transform .17s cubic-bezier(.22,1,.36,1), border-radius .17s ease';
        stage.style.transform = `translate3d(${dstX.toFixed(1)}px, ${dstY.toFixed(1)}px, 0) scale(0.54)`;
        stage.style.borderRadius = '14px';
        getFadeEls().forEach(el => {
          if (!el) return;
          el.style.transition = 'opacity .14s ease';
          el.style.opacity = '0';
        });
        setTimeout(() => {
          cleanupVisuals(true);
          setTab(isYt ? 'yt' : 'anime');
          if (typeof syncMiniPip === 'function') syncMiniPip();
        }, 165);
      } else {
        stage.style.transition = 'transform .22s cubic-bezier(.22,1,.36,1), border-radius .20s ease, box-shadow .20s ease';
        stage.style.transform = 'translate3d(0, 0, 0) scale(1)';
        stage.style.borderRadius = '0px';
        stage.style.boxShadow = 'none';
        getFadeEls().forEach(el => {
          if (!el) return;
          el.style.transition = 'opacity .20s ease, transform .22s cubic-bezier(.22,1,.36,1)';
          el.style.opacity = '1';
          el.style.transform = 'translateY(0)';
        });
        setTimeout(() => cleanupVisuals(false), 225);
      }
    };

    stage.addEventListener('pointerup', finishDrag);
    stage.addEventListener('pointercancel', finishDrag);
  }
  bindStageDrag('local');
  bindStageDrag('yt');
})();
if ($('#local-vid-wrap')) {
  $('#local-vid-wrap').addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' && !isPhoneDevice() && !isTouchMobile()) bumpLocalCinemaBar(false);
  }, { passive: true });
  $('#local-vid-wrap').addEventListener('pointerleave', e => {
    if (e.pointerType === 'touch') return;
    clearTimeout(localCinemaWakeTimer);
    localCinemaWakeTimer = 0;
    clearTimeout(localCinemaIdleTimer);
    if (!$('#local-vid-wrap').classList.contains('gear-open') && !$('#local-vid-wrap').classList.contains('eps-open')) {
      $('#local-vid-wrap').classList.remove('cinema-show');
    }
  });
}
if ($('#local-cinema-bar')) $('#local-cinema-bar').addEventListener('click', e => e.stopPropagation());
if ($('#lc-play')) $('#lc-play').onclick = e => { e.stopPropagation(); togglePlayPause(); setTimeout(syncLocalCinemaBar, 80); };
if ($('#lc-fs')) $('#lc-fs').onclick = e => { e.stopPropagation(); togglePlayerFullscreen('local'); };
if ($('#lc-spd')) $('#lc-spd').onclick = e => {
  e.stopPropagation();
  const curIdx = YT_SPEEDS.indexOf(audio.playbackRate);
  const next = YT_SPEEDS[(curIdx + 1) % YT_SPEEDS.length];
  audio.playbackRate = next;
  $('#lc-spd').textContent = next + '×';
  if ($('#d-spd')) $('#d-spd').textContent = next + '×';
};
if ($('#lc-mute')) $('#lc-mute').onclick = e => {
  e.stopPropagation();
  const nextMuted = !audio.muted;
  audio.muted = nextMuted;
  saveVolumePrefs(audio.volume || getSavedVolume(), nextMuted);
};
if ($('#lc-vol')) $('#lc-vol').oninput = e => {
  const v01 = Math.max(0, Math.min(1, Number(e.target.value) / 100));
  audio.muted = v01 <= 0;
  audio.volume = v01;
  saveVolumePrefs(v01, v01 <= 0);
};
const lcScrub = $('#lc-scrub');
if (lcScrub) {
  let lcScrubbing = false;
  const seekLc = e => {
    const r = lcScrub.getBoundingClientRect();
    const rot = $('#local-vid-wrap')?.classList.contains('mobile-fs-rotated');
    const span = rot ? r.height : r.width;
    if (!(span > 0)) return;
    const frac = Math.max(0, Math.min(1, rot ? ((e.clientY - r.top) / r.height) : ((e.clientX - r.left) / r.width)));
    const dur = safeLocalDuration();
    if (dur > 0 && safeSeekLocal(frac * dur)) { syncSubtitleToAudio(true); syncLocalCinemaBar(); }
  };
  lcScrub.addEventListener('pointerdown', e => { e.stopPropagation(); lcScrubbing = true; lcScrub.setPointerCapture(e.pointerId); seekLc(e); });
  lcScrub.addEventListener('pointermove', e => { if (lcScrubbing) seekLc(e); });
  lcScrub.addEventListener('pointerup', () => { lcScrubbing = false; });
}

// Live ticker for Mingo Cinema Bar (both YT & Local Anime), crisp 150ms local subtitle sync, + Fullscreen Overlay
setInterval(() => {
  if (document.visibilityState === 'hidden') return;
  if (curTab === 'yt-play' && ytCurrentVideo && !ytAudioOnly) syncYtCinemaBar();
  if (curTab === 'subs' && currentTrack) {
    if (!localAudioOnly) syncLocalCinemaBar();
    if (!audio.paused) syncSubtitleToAudio(false);
  }
  if (!$('#mini-pip')?.hidden) syncMiniPip();
  if (getActiveFsEl()) syncFullscreenOverlay();
}, 150);

// Live poller for Anime Ingest Pipeline + Global Liquid Glass Nav Badge (visibility- & lock-gated!)
let lgGlobalPollTick = 0;
setInterval(async () => {
  if (document.visibilityState === 'hidden') return;
  lgGlobalPollTick++;
  const jobs = state.ingest_jobs || {};
  const hasIngest = Object.keys(jobs).length > 0;
  if (hasIngest) {
    try {
      const fresh = await api('/api/state');
      state.library = fresh.library || state.library;
      state.ingest_jobs = fresh.ingest_jobs || {};
      if (fresh.library_rev) state.library_rev = fresh.library_rev;
      if (curTab === 'anime') { renderAnimeView(); ensureSeriesComprehension(false); }
    } catch {}
  }
  // Only poll /api/pipeline/jobs when Engine is unlocked or an ingest job is active (never poll 3MB idle when locked!)
  if (curTab !== 'seed' && (hasIngest || (state.engine_unlocked && lgGlobalPollTick % 6 === 1))) {
    try {
      const p = await api('/api/pipeline/jobs');
      if (p && p.jobs) {
        updateSeedNavBadge(p.jobs);
        if (p.library_rev && lgLastLibRev && p.library_rev !== lgLastLibRev) {
          lgLastLibRev = p.library_rev;
          const fresh = await api('/api/state');
          state.library = fresh.library || state.library;
          state.library_rev = fresh.library_rev || p.library_rev;
          if (curTab === 'anime') { renderAnimeView(); ensureSeriesComprehension(true); }
        } else if (p.library_rev) {
          lgLastLibRev = p.library_rev;
        }
      }
    } catch {}
  }
}, 2500);

/* ================= AMBIENT IDLE SUBTITLE VEIL ================= */
const IDLE_START_MS = 7000;   // Begin gradual blur after 7s of inactivity
const IDLE_RAMP_MS  = 15000;  // Smoothly reach full ambient subtitles by 22s
let lastActivityMs = Date.now();
let lastPtrX = -1, lastPtrY = -1;
let idleP = 0;                // Current visual blend [0..1]
let idleRenderedIdx = -2;
let idleRafId = 0;
let idleLastFrameMs = 0;

function isIdleEligible() {
  if (window.innerWidth <= 680 || isTouchMobile()) return false;
  const hasLocal = !!(currentTrack && !audio.paused && subCues.length && !subGenerating);
  const hasYt = !!(ytCurrentVideo && ytAdapter.isPlaying() && ytCues.length);
  if (!hasLocal && !hasYt) return false;
  if (curTab === 'subs' || curTab === 'yt-play') return false;
  if (!$('#mini-pip')?.hidden) return false;
  if (popOpen || shiftHeld) return false;
  if (!$('#bulk-modal').hidden || !$('#add-modal').hidden || !$('#acct-modal').hidden || !$('#fb-modal').hidden) return false;
  return true;
}

function liveCueIndexFor(cues, t, maxLingerSecs = SUB_LINGER_SECS) {
  let active = -1;
  for (let i = 0; i < cues.length; i++) {
    const endT = (Number(cues[i].end) > Number(cues[i].start)) ? cues[i].end : (cues[i].start + 2.5);
    if (t >= cues[i].start - 0.08 && t <= endT + 0.35) active = i;
    else if (t > endT + 0.35) active = (t <= endT + maxLingerSecs) ? i : -1;
    else break;
  }
  return active;
}

function renderIdleSubtitles(force = false) {
  const useYt = !!(activeMediaSource === 'yt' && ytCurrentVideo && ytAdapter.isPlaying() && ytCues.length);
  const cues = useYt ? ytCues : subCues;
  const liveT = useYt ? (ytAdapter.getTime() + ytOffset) : ((audio.currentTime || 0) + subOffset);
  const showIdx = liveCueIndexFor(cues, liveT, Infinity);
  if (useYt && showIdx >= 0) {
    ytCueIdx = showIdx;
    ytMaxSeen = showIdx;
  } else if (!useYt && showIdx >= 0) {
    subCueIdx = showIdx;
    subMaxSeen = showIdx;
  }
  const key = (useYt ? 'yt:' : 'loc:') + showIdx;
  if (!force && key === String(idleRenderedIdx)) return;
  idleRenderedIdx = key;
  const stage = $('#idle-stage');
  if (showIdx < 0 || !cues[showIdx]) { stage.innerHTML = ''; return; }

  // Show ONLY the current subtitle rising gently to the surface (浮かぶ)
  const cue = cues[showIdx];
  stage.innerHTML = '';
  const row = document.createElement('div');
  row.className = 'idle-row cur';
  const { html, unknownCount: n, annotOnly } = renderCueTokensHtml(cue, true);
  if (annotOnly) row.classList.add('is-annot-only');
  if (n === 1) row.classList.add('t1');
  else if (n === 2) row.classList.add('t2');
  else if (n === 3) row.classList.add('t3');
  row.innerHTML = `<div class="idle-line">${html}</div>`;
  stage.appendChild(row);
}

function applyIdleVisual() {
  const veil = $('#idle-veil');
  if (idleP <= 0.002) {
    idleP = 0;
    veil.classList.remove('active');
    veil.style.setProperty('--idle-p', '0');
    veil.style.setProperty('--idle-sub-op', '0');
    return;
  }
  veil.classList.add('active');
  // Smoothstep for backdrop blur; reveal current subtitle ahead of blur so there is ZERO readability downtime!
  const smooth = idleP * idleP * (3 - 2 * idleP);
  const subOp = Math.min(1, Math.pow(smooth, 0.55) * 1.45);
  veil.style.setProperty('--idle-p', smooth.toFixed(4));
  veil.style.setProperty('--idle-sub-op', subOp.toFixed(4));
  if (subOp > 0.01) renderIdleSubtitles(false);
}

function tickIdleVeil(now) {
  idleRafId = 0;
  const dt = idleLastFrameMs ? Math.min(120, now - idleLastFrameMs) : 16;
  idleLastFrameMs = now;

  let target = 0;
  if (isIdleEligible()) {
    const idleMs = Date.now() - lastActivityMs;
    if (idleMs > IDLE_START_MS) {
      target = Math.min(1, (idleMs - IDLE_START_MS) / IDLE_RAMP_MS);
    }
  }

  if (target > idleP) {
    // Gradual organic drift in
    idleP = Math.min(target, idleP + dt / IDLE_RAMP_MS);
  } else if (target < idleP) {
    // Crisp ~240ms snap-back wake when user moves/clicks/scrolls!
    idleP = Math.max(target, idleP - dt / 240);
  }

  applyIdleVisual();

  if (idleP > 0 || target > 0) {
    idleRafId = requestAnimationFrame(tickIdleVeil);
  } else {
    idleLastFrameMs = 0;
  }
}

function noteUserActivity() {
  const wasAmbient = idleP > 0.08;
  lastActivityMs = Date.now();
  // When snapping out of ambience on the Reader, land directly on the live current subtitle!
  if (wasAmbient && curTab === 'subs' && subCues.length) {
    scrollSubsToBottom(false);
  }
  if (idleP > 0 && !idleRafId) {
    idleLastFrameMs = performance.now();
    idleRafId = requestAnimationFrame(tickIdleVeil);
  }
}

// Only break ambience when actively interacting INSIDE Kiku!
// Passing the cursor over an unfocused Kiku window while working in other apps will NOT break ambience.
window.addEventListener('pointermove', e => {
  if (!document.hasFocus()) return;
  if (lastPtrX >= 0 && Math.hypot(e.clientX - lastPtrX, e.clientY - lastPtrY) < 6) return;
  lastPtrX = e.clientX; lastPtrY = e.clientY;
  noteUserActivity();
}, { passive: true });
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => {
  window.addEventListener(ev, noteUserActivity, { passive: true, capture: true });
});
// Keep advancing smoothly even while Kiku is unfocused on a side monitor
setInterval(() => {
  if (document.visibilityState === 'hidden') return;
  if (!idleRafId) {
    const eligible = isIdleEligible();
    const idleMs = Date.now() - lastActivityMs;
    if (eligible && idleMs >= IDLE_START_MS) {
      const target = Math.min(1, (idleMs - IDLE_START_MS) / IDLE_RAMP_MS);
      if (idleP < target) {
        idleP = Math.min(target, idleP + 250 / IDLE_RAMP_MS);
        applyIdleVisual();
      }
      idleLastFrameMs = performance.now();
      idleRafId = requestAnimationFrame(tickIdleVeil);
    } else if (idleP > 0 && !eligible) {
      idleLastFrameMs = performance.now();
      idleRafId = requestAnimationFrame(tickIdleVeil);
    }
  }
}, 250);

// Restore saved theme, Liquid Glass mode & subtitle font size before first paint (then server per-account prefs override on loadState)
try { applyTheme(localStorage.getItem('kiku.theme') || 'washi'); } catch (e) { applyTheme('washi'); }
try { applyLiquidGlass(localStorage.getItem('sango.liquidGlass') !== '0'); } catch (e) { applyLiquidGlass(true); }
try { applyRoundedEdges(localStorage.getItem('sango.roundedEdges') === '1'); } catch (e) { applyRoundedEdges(false); }
try { const savedSz = localStorage.getItem('mingo.subSize') || localStorage.getItem('kiku.subSize'); if (savedSz) applySubFontSize(savedSz); } catch (e) {}

setInterval(() => {
  if (document.visibilityState === 'hidden' && !sessionActive && audio.paused) return;
  updateLiveTimers();
}, 250);
loadState().catch(e => toast(e.message, true));
