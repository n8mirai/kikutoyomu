/* ================= FULL-SCREEN SUBTITLE OVERLAY + MINGO CINEMA BAR + LIVE STYLE EDITOR ================= */
let fsTraceOn = true;
let fsSubsOn = true;
let fsIdleTimer = 0;
let cinemaIdleTimer = 0;
let ytSpeedIdx = 1;
const YT_SPEEDS = [0.75, 1, 1.25, 1.5, 2];

let fsStyle = { size: 28, bgOp: 72, stroke: 1.2, bottom: 74, color: '#FFFFFF' };
try {
  const savedFs = JSON.parse(localStorage.getItem('mingo_fs_style') || 'null');
  if (savedFs) fsStyle = { ...fsStyle, ...savedFs };
} catch {}

function applyFsStyle() {
  const r = document.documentElement.style;
  r.setProperty('--fs-size', fsStyle.size + 'px');
  r.setProperty('--fs-bg-op', (fsStyle.bgOp / 100).toFixed(2));
  r.setProperty('--fs-stroke', fsStyle.stroke + 'px');
  r.setProperty('--fs-bottom', fsStyle.bottom + 'px');
  r.setProperty('--fs-color', fsStyle.color);
  if ($('#fs-sz')) { $('#fs-sz').value = fsStyle.size; $('#fs-sz-val').textContent = fsStyle.size + 'px'; }
  if ($('#fs-bg')) { $('#fs-bg').value = fsStyle.bgOp; $('#fs-bg-val').textContent = fsStyle.bgOp + '%'; }
  if ($('#fs-st')) { $('#fs-st').value = fsStyle.stroke; $('#fs-st-val').textContent = fsStyle.stroke + 'px'; }
  if ($('#fs-bt')) { $('#fs-bt').value = fsStyle.bottom; $('#fs-bt-val').textContent = fsStyle.bottom + 'px'; }
  $$('#fs-colors .fs-sw').forEach(b => b.classList.toggle('on', b.dataset.fsCol === fsStyle.color));
  try { localStorage.setItem('mingo_fs_style', JSON.stringify(fsStyle)); } catch {}
}
applyFsStyle();

if ($('#fs-sz')) $('#fs-sz').oninput = e => { fsStyle.size = Number(e.target.value) || 28; applyFsStyle(); };
if ($('#fs-bg')) $('#fs-bg').oninput = e => { fsStyle.bgOp = Number(e.target.value); applyFsStyle(); };
if ($('#fs-st')) $('#fs-st').oninput = e => { fsStyle.stroke = Number(e.target.value); applyFsStyle(); };
if ($('#fs-bt')) $('#fs-bt').oninput = e => { fsStyle.bottom = Number(e.target.value) || 74; applyFsStyle(); };
if ($('#fs-colors')) {
  $('#fs-colors').addEventListener('click', e => {
    const sw = e.target.closest('[data-fs-col]');
    if (!sw) return;
    fsStyle.color = sw.dataset.fsCol;
    applyFsStyle();
  });
}

function toggleFsStylePop() {
  const sp = $('#fs-style-pop');
  if (!sp) return;
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (fsEl && sp.parentElement !== fsEl) fsEl.appendChild(sp);
  sp.hidden = !sp.hidden;
  if (!sp.hidden) applyFsStyle();
}

// Mingo Cinema Control Bar for YouTube (replaces competing YT controls completely!)
function syncYtStageChannelPill() {
  const btn = $('#yt-stage-ch-btn');
  if (!btn || !ytCurrentVideo) return;
  const name = ytCurrentVideo.channel || 'Channel';
  $('#yt-stage-ch-name').textContent = name;
  const pfpSlot = $('#yt-stage-ch-pfp');
  if (pfpSlot) {
    if (ytCurrentVideo.channel_pfp) {
      pfpSlot.innerHTML = `<img src="${esc(ytCurrentVideo.channel_pfp)}" alt="" style="width:100%;height:100%;border-radius:50%;object-fit:cover;display:block">`;
    } else {
      pfpSlot.textContent = (name.trim()[0] || 'Y').toUpperCase();
    }
  }
  syncYtPlayerActionBtns();
}
if ($('#yt-play-wl')) {
  $('#yt-play-wl').onclick = e => {
    e.stopPropagation();
    if (!ytCurrentVideo) return;
    toggleYtWatchLater({
      id: ytCurrentVideo.id,
      title: ytCurrentVideo.title || '',
      channel: ytCurrentVideo.channel || '',
      channel_id: ytCurrentVideo.channel_id || '',
      channel_pfp: ytCurrentVideo.channel_pfp || '',
      duration_secs: ytAdapter.getDuration() || ytCurrentVideo.duration_secs || 0,
    });
  };
}
if ($('#yt-stage-sub-btn')) {
  $('#yt-stage-sub-btn').onclick = e => {
    e.stopPropagation();
    if (!ytCurrentVideo || !ytCurrentVideo.channel_id) return;
    toggleYtSubscription({
      channel_id: ytCurrentVideo.channel_id,
      name: ytCurrentVideo.channel || 'Channel',
      pfp: ytCurrentVideo.channel_pfp || '',
    });
  };
}
if ($('#yt-stage-ch-btn')) {
  $('#yt-stage-ch-btn').onclick = e => {
    e.stopPropagation();
    if (!ytCurrentVideo) return;
    const curFs = document.fullscreenElement || document.webkitFullscreenElement;
    if (curFs) {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    }
    if (ytCurrentVideo.channel_id) {
      setTab('yt');
      openYtChannel(ytCurrentVideo.channel_id, ytCurrentVideo.channel || '', ytCurrentVideo.channel_pfp || '');
    } else if (ytCurrentVideo.channel) {
      setTab('yt');
      $('#yt-url').value = ytCurrentVideo.channel;
      addYtUrl();
    }
  };
}
function syncYtCinemaBar() {
  const stage = $('#yt-stage-fs');
  if (!stage || curTab !== 'yt-play') return;
  syncYtStageChannelPill();
  const playing = ytAdapter.isPlaying();
  stage.classList.toggle('cinema-paused', !playing);
  const pb = $('#yc-play');
  if (pb && pb.dataset.playing !== (playing ? '1' : '0')) {
    pb.dataset.playing = playing ? '1' : '0';
    pb.innerHTML = playing ? IC_PAUSE : IC_PLAY;
  }
  const cpb = $('#yt-center-play');
  if (cpb && cpb.dataset.playing !== (playing ? '1' : '0')) {
    cpb.dataset.playing = playing ? '1' : '0';
    cpb.innerHTML = playing ? IC_PAUSE_LG : IC_PLAY_LG;
    cpb.setAttribute('aria-label', playing ? 'Pause video' : 'Play video');
  }
  const cur = safeFinitePos(ytAdapter.getTime());
  const dur = safeYtDuration();
  const fill = $('#yc-fill');
  if (fill) fill.style.width = dur > 0 ? Math.min(100, (cur / dur) * 100).toFixed(2) + '%' : '0%';
  const tm = $('#yc-time');
  if (tm) tm.textContent = dur > 0 ? `${fmtClock(cur)} / ${fmtClock(dur)}` : fmtClock(cur);
}
let ytCinemaWakeTimer = 0;
function hideYtCinemaChrome() {
  const stage = $('#yt-stage-fs');
  if (!stage) return;
  clearTimeout(ytCinemaWakeTimer);
  ytCinemaWakeTimer = 0;
  clearTimeout(cinemaIdleTimer);
  stage.classList.remove('cinema-show');
  stage.classList.add('cinema-chrome-hidden');
  const ov = stage.querySelector('.fs-overlay');
  if (ov) ov.classList.add('fs-idle');
  if (typeof closeSubGearPop === 'function' && !$('#sub-gear-pop')?.hidden) closeSubGearPop();
  if ($('#fs-style-pop') && !$('#fs-style-pop').hidden) $('#fs-style-pop').hidden = true;
  if (popOpen) closeDictPop(true);
}
function bumpYtCinemaBar(immediate = false) {
  const stage = $('#yt-stage-fs');
  if (!stage) return;
  stage.classList.remove('cinema-chrome-hidden');
  const isShown = stage.classList.contains('cinema-show') || stage.classList.contains('cinema-paused');
  const showNow = () => {
    clearTimeout(ytCinemaWakeTimer);
    ytCinemaWakeTimer = 0;
    stage.classList.remove('cinema-chrome-hidden');
    stage.classList.add('cinema-show');
    clearTimeout(cinemaIdleTimer);
    cinemaIdleTimer = setTimeout(() => {
      if (stage.classList.contains('gear-open')) return;
      stage.classList.remove('cinema-show');
    }, isTouchMobile() ? 3600 : 2200);
  };
  if (immediate || isShown) {
    showNow();
  } else if (!ytCinemaWakeTimer) {
    ytCinemaWakeTimer = setTimeout(showNow, 175);
  }
}

/* YouTube-Style Double-Tap Left / Right -> Previous / Next Subtitle (rotation-aware for portrait & rotated landscape!) */
const dtFlashTimers = new WeakMap();
function getStageRelX(stageEl, shieldEl, clientX, clientY) {
  const r = shieldEl.getBoundingClientRect();
  if (!r.width || !r.height) return 0.5;
  if (stageEl && stageEl.classList.contains('mobile-fs-rotated')) {
    return Math.max(0, Math.min(1, (clientY - r.top) / r.height));
  }
  return Math.max(0, Math.min(1, (clientX - r.left) / r.width));
}
function showDoubleTapFlash(flashEl, zone, streak = 1) {
  if (!flashEl) return;
  flashEl.classList.remove('left', 'right', 'show');
  flashEl.classList.add(zone < 0 ? 'left' : 'right');
  const lbl = zone < 0
    ? (streak > 1 ? `Prev ×${streak}` : 'Prev sub')
    : (streak > 1 ? `Next ×${streak}` : 'Next sub');
  flashEl.innerHTML = `<span class="dt-chev">${zone < 0 ? '«' : '»'}</span><span>${lbl}</span>`;
  void flashEl.offsetWidth;
  flashEl.classList.add('show');
  clearTimeout(dtFlashTimers.get(flashEl));
  dtFlashTimers.set(flashEl, setTimeout(() => {
    flashEl.classList.remove('show');
  }, 520));
}

const ytShield = $('#yt-touch-shield');
if (ytShield) {
  let shieldClickTimer = 0;
  let dtPendingTimer = 0, dtPendingZone = 0, dtPendingAt = 0;
  let dtLastZone = 0, dtLastAt = 0, dtStreak = 0;
  ytShield.addEventListener('click', e => {
    e.stopPropagation();
    if (window._mobDragJustEndedAt && (Date.now() - window._mobDragJustEndedAt) < 280) return;
    if (popOpen) { closeDictPop(true); return; }
    if (!$('#couch-party-pop')?.hidden) { if (typeof closeCouchPartyPop === 'function') closeCouchPartyPop(); return; }
    if (!$('#sub-gear-pop')?.hidden || !$('#fs-style-pop')?.hidden) { hideYtCinemaChrome(); return; }
    const stage = $('#yt-stage-fs');
    const inFs = !!getActiveFsEl();
    if (isTouchMobile() || inFs) {
      const toggleTwoTapChrome = () => {
        const ov = stage?.querySelector('.fs-overlay');
        const chromeHidden = stage?.classList.contains('cinema-chrome-hidden');
        const shown = !chromeHidden && (
          stage?.classList.contains('cinema-show')
          || stage?.classList.contains('cinema-paused')
          || (inFs && ov && !ov.classList.contains('fs-idle'))
        );
        if (shown) {
          hideYtCinemaChrome();
        } else {
          bumpYtCinemaBar(true);
          if (inFs) bumpFsHud(true);
          syncYtCinemaBar();
        }
      };
      const relX = getStageRelX(stage, ytShield, e.clientX, e.clientY);
      const zone = relX < 0.36 ? -1 : (relX > 0.64 ? 1 : 0);
      if (isTouchMobile() && zone !== 0) {
        const now = Date.now();
        const flashEl = $('#yt-dt-flash');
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
    bumpYtCinemaBar(true);
    if (shieldClickTimer) {
      clearTimeout(shieldClickTimer);
      shieldClickTimer = 0;
      togglePlayerFullscreen('yt');
    } else {
      shieldClickTimer = setTimeout(() => {
        shieldClickTimer = 0;
        ytAdapter.toggle();
        setTimeout(syncYtCinemaBar, 120);
      }, 210);
    }
  });
}
if ($('#yt-center-play')) {
  $('#yt-center-play').onclick = e => {
    e.stopPropagation();
    bumpYtCinemaBar(true);
    if (getActiveFsEl()) bumpFsHud(true);
    ytAdapter.toggle();
    setTimeout(syncYtCinemaBar, 120);
  };
}
if ($('#yt-stage-fs')) {
  $('#yt-stage-fs').addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' && !isPhoneDevice() && !isTouchMobile()) bumpYtCinemaBar(false);
  }, { passive: true });
  $('#yt-stage-fs').addEventListener('pointerleave', e => {
    if (e.pointerType === 'touch') return;
    clearTimeout(ytCinemaWakeTimer);
    ytCinemaWakeTimer = 0;
    clearTimeout(cinemaIdleTimer);
    if (!$('#yt-stage-fs').classList.contains('gear-open') && !$('#yt-stage-fs').classList.contains('party-open')) {
      $('#yt-stage-fs').classList.remove('cinema-show');
    }
  });
}
if ($('#yt-cinema-bar')) $('#yt-cinema-bar').addEventListener('click', e => e.stopPropagation());
if ($('#yc-play')) $('#yc-play').onclick = e => { e.stopPropagation(); ytAdapter.toggle(); setTimeout(syncYtCinemaBar, 120); };
if ($('#yc-fs')) $('#yc-fs').onclick = e => { e.stopPropagation(); togglePlayerFullscreen('yt'); };
if ($('#yc-spd')) $('#yc-spd').onclick = e => {
  e.stopPropagation();
  ytSpeedIdx = (ytSpeedIdx + 1) % YT_SPEEDS.length;
  const r = YT_SPEEDS[ytSpeedIdx];
  try { if (ytPlayer?.setPlaybackRate) ytPlayer.setPlaybackRate(r); } catch {}
  $('#yc-spd').textContent = r + '×';
};
if ($('#yc-mute')) $('#yc-mute').onclick = e => {
  e.stopPropagation();
  try {
    const nextMuted = !(ytPlayer?.isMuted ? ytPlayer.isMuted() : getSavedMuted());
    if (nextMuted) ytPlayer?.mute?.();
    else ytPlayer?.unMute?.();
    saveVolumePrefs(getSavedVolume(), nextMuted);
  } catch {}
};
if ($('#yc-vol')) {
  $('#yc-vol').oninput = e => {
    const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    const v01 = pct / 100;
    try {
      if (ytPlayer?.setVolume) {
        if (v01 > 0) ytPlayer.unMute?.();
        ytPlayer.setVolume(pct);
      }
    } catch {}
    saveVolumePrefs(v01, v01 <= 0);
  };
  $('#yc-vol').addEventListener('change', e => e.currentTarget?.blur?.());
}
const ycScrub = $('#yc-scrub');
if (ycScrub) {
  let ycScrubbing = false;
  const seekYc = e => {
    const r = ycScrub.getBoundingClientRect();
    const rot = $('#yt-stage-fs')?.classList.contains('mobile-fs-rotated');
    const span = rot ? r.height : r.width;
    if (!(span > 0)) return;
    const frac = Math.max(0, Math.min(1, rot ? ((e.clientY - r.top) / r.height) : ((e.clientX - r.left) / r.width)));
    const dur = safeYtDuration();
    if (dur > 0) { ytAdapter.seek(frac * dur); syncYtSubtitles(true); syncYtCinemaBar(); }
  };
  ycScrub.addEventListener('pointerdown', e => { e.stopPropagation(); ycScrubbing = true; ycScrub.setPointerCapture(e.pointerId); seekYc(e); });
  ycScrub.addEventListener('pointermove', e => { if (ycScrubbing) seekYc(e); });
  ycScrub.addEventListener('pointerup', () => { ycScrubbing = false; saveYtProgress(false, false); });
}

function lowerOutSubDock(dock) {
  if (!dock) return;
  clearTimeout(dock._lowerTimer);
  dock._lowerTimer = 0;
  dock.dataset.curKey = '';
  dock.dataset.cueIdx = '';
  const row = dock.querySelector('.sub-row');
  if (!row) {
    dock.classList.remove('is-lowering');
    if (dock.innerHTML !== '') dock.innerHTML = '';
    return;
  }
  if (dock.classList.contains('is-lowering')) return;
  dock.classList.add('is-lowering');
  row.classList.remove('stage-fresh');
  row.classList.add('stage-lowering');
  dock._lowerTimer = setTimeout(() => {
    dock._lowerTimer = 0;
    dock.classList.remove('is-lowering');
    if (dock.dataset.curKey === '') dock.innerHTML = '';
  }, 290);
}

function alignDockButtonsToBaseText(dock) {
  if (!dock) return;
  const subText = dock.querySelector('.sub-text');
  if (!subText) { dock.style.removeProperty('--sub-btn-top'); return; }
  const dr = dock.getBoundingClientRect();
  if (dr.height < 4) return;
  let minTop = Infinity, maxBot = -Infinity;
  const walker = document.createTreeWalker(subText, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (!n.nodeValue || !n.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      if (n.parentElement && n.parentElement.closest('rt, rp')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    }
  });
  const range = document.createRange();
  let node;
  while ((node = walker.nextNode())) {
    range.selectNodeContents(node);
    const rect = range.getBoundingClientRect();
    if (rect.height > 0 && rect.width > 0) {
      if (rect.top < minTop) minTop = rect.top;
      if (rect.bottom > maxBot) maxBot = rect.bottom;
    }
  }
  if (minTop < maxBot && isFinite(minTop)) {
    const midY = ((minTop + maxBot) / 2) - dr.top;
    dock.style.setProperty('--sub-btn-top', `${midY.toFixed(1)}px`);
  } else {
    dock.style.removeProperty('--sub-btn-top');
  }
}

function currentTranscriptRow(isYt) {
  const feed = $(isYt ? '#yt-feed' : '#sub-feed');
  const row = feed?.children[isYt ? ytCueIdx : subCueIdx];
  // A pending seek or background player may have advanced before the feed.
  return row?.classList.contains('cur') ? row : feed?.querySelector('.sub-row.cur');
}

function syncStageSubDock(isYt = false, force = false) {
  const dock = $(isYt ? '#yt-stage-sub' : '#local-stage-sub');
  if (!dock) return;
  if (!force && popOpen && popAnchorEl && dock.contains(popAnchorEl)) return;
  const curRow = currentTranscriptRow(isYt);
  const cues = isYt ? ytCues : subCues;
  if (!curRow) {
    if (dock.dataset.curKey !== '' || dock.innerHTML !== '') {
      lowerOutSubDock(dock);
    }
    return;
  }
  clearTimeout(dock._lowerTimer);
  dock._lowerTimer = 0;
  dock.classList.remove('is-lowering');
  const idxNum = Number(curRow.dataset.subIdx);
  const cueObj = cues[idxNum];
  const normTxt = cueObj ? (cueObj.text || '').replace(/\s+/g, ' ').trim() : '';
  const starId = (typeof findMinedCardForCue === 'function' && normTxt) ? findMinedCardForCue(normTxt) : '';
  const srcKey = isYt ? 'youtube' : 'anime';
  const chainSet = (typeof subChainSel !== 'undefined' && subChainSel[srcKey]) ? subChainSel[srcKey] : null;
  const isChained = !!(chainSet && chainSet.has(idxNum));
  const hasChain = !!(chainSet && chainSet.size > 0);
  const starSig = `${userPrefs.hl_star_1!==false?1:0}${userPrefs.hl_star_2!==false?1:0}${userPrefs.hl_star_3!==false?1:0}${userPrefs.hl_star_4!==false?1:0}${userPrefs.hl_star_5!==false?1:0}${userPrefs.show_learning_hl!==false?1:0}`;
  const vSig = `${vocab.known.size}|${vocab.learning.size}|${vocab.ignored.size}|${vocab.priority.size}|${starSig}|${isChained?1:0}|${hasChain?1:0}`;
  const t1v = curRow.style.getPropertyValue('--t1-v') || '';
  const key = `${idxNum}|${curRow.className}|${t1v}|${starId}|${vSig}`;
  if (!force && dock.dataset.curKey === key) return;

  // Preserve active mining orb animation if mining this exact same subtitle cue
  const prevCueIdx = dock.dataset.cueIdx || '';
  const cueSwitched = prevCueIdx !== String(idxNum);
  const prevMine = dock.querySelector('.stage-sub-mine.mining');
  const sameCueMining = prevMine && !cueSwitched;

  dock.dataset.curKey = key;
  dock.dataset.cueIdx = String(idxNum);
  dock.classList.toggle('has-chain', hasChain);
  const clone = curRow.cloneNode(true);
  clone.removeAttribute('id');
  clone.classList.toggle('stage-fresh', cueSwitched);
  clone.style.opacity = '1';
  clone.style.filter = 'none';
  clone.style.transform = 'none';
  dock.innerHTML = '';
  const chkBtn = document.createElement('button');
  chkBtn.type = 'button';
  chkBtn.className = 'stage-sub-chk' + (isChained ? ' on' : '');
  chkBtn.dataset.stageSubChk = String(idxNum);
  chkBtn.setAttribute('aria-label', 'Select subtitle to chain');
  chkBtn.title = 'Select to chain multiple subtitles (Shift+Click for range)';
  chkBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  dock.appendChild(chkBtn);
  dock.appendChild(clone);
  if (typeof applyVideoSubFilterToNodes === 'function') applyVideoSubFilterToNodes(undefined, clone);

  let mineBtn;
  if (sameCueMining) {
    mineBtn = prevMine;
  } else {
    mineBtn = document.createElement('button');
    mineBtn.type = 'button';
    mineBtn.className = 'stage-sub-mine';
    if (starId) {
      mineBtn.classList.add('is-anki-star');
      mineBtn.dataset.openAnkiStar = starId;
      mineBtn.title = 'Anki Card — click to open in Card Creator';
      mineBtn.innerHTML = IC_ANKI_STAR;
    } else {
      mineBtn.dataset.stageSubMine = '1';
      mineBtn.title = (isChained && chainSet && chainSet.size > 1)
        ? `Mine ${chainSet.size} chained subtitles (C)`
        : 'Create Anki Card (C)';
      mineBtn.innerHTML = IC_CAP_PLUS;
    }
  }
  dock.appendChild(mineBtn);
  alignDockButtonsToBaseText(dock);
}

function syncFullscreenOverlay() {
  ['#fs-overlay-yt', '#fs-overlay-local'].forEach(sel => {
    const ov = $(sel);
    if (!ov) return;
    ov.classList.toggle('fs-trace-off', !fsTraceOn);
    ov.classList.toggle('fs-subs-off', !fsSubsOn);
    const trBtn = ov.querySelector('[data-fs-trace]');
    const sbBtn = ov.querySelector('[data-fs-subs]');
    if (trBtn) trBtn.classList.toggle('on', fsTraceOn);
    if (sbBtn) sbBtn.classList.toggle('on', fsSubsOn);
  });

  const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.querySelector('.ipad-pseudo-fs');
  if (!fsEl) return;
  const isYt = fsEl.id === 'yt-stage-fs';
  const trEl = $(isYt ? '#fs-trace-yt' : '#fs-trace-local');
  const subEl = $(isYt ? '#fs-sub-yt' : '#fs-sub-local');
  const titleEl = $(isYt ? '#fs-title-yt' : '#fs-title-local');
  if (titleEl) {
    const srcTitle = $(isYt ? '#yt-play-title' : '#sub-head-title');
    const ttl = (srcTitle?.textContent || '').trim();
    if (titleEl.textContent !== ttl) titleEl.textContent = ttl;
  }

  if (trEl) {
    const srcTrace = $(isYt ? '#yt-trace-line' : '#local-trace-line');
    const txt = (srcTrace?.textContent || '').trim();
    if (trEl.textContent !== txt) trEl.textContent = txt;
  }
  if (subEl && !(popOpen && popAnchorEl && subEl.contains(popAnchorEl))) {
    const curRow = currentTranscriptRow(isYt);
    const cues = isYt ? ytCues : subCues;
    const fsIdxNum = curRow ? Number(curRow.dataset.subIdx) : -1;
    const cueObj = curRow ? cues[fsIdxNum] : null;
    const fsStarId = (cueObj && typeof findMinedCardForCue === 'function')
      ? findMinedCardForCue((cueObj.text || '').replace(/\s+/g, ' ').trim())
      : '';
    const fsSrcKey = isYt ? 'youtube' : 'anime';
    const fsChainSet = (typeof subChainSel !== 'undefined' && subChainSel[fsSrcKey]) ? subChainSel[fsSrcKey] : null;
    const fsIsChained = !!(fsChainSet && fsIdxNum >= 0 && fsChainSet.has(fsIdxNum));
    const fsHasChain = !!(fsChainSet && fsChainSet.size > 0);
    const starSig = `${userPrefs.hl_star_1!==false?1:0}${userPrefs.hl_star_2!==false?1:0}${userPrefs.hl_star_3!==false?1:0}${userPrefs.hl_star_4!==false?1:0}${userPrefs.hl_star_5!==false?1:0}${userPrefs.show_learning_hl!==false?1:0}`;
    const vSig = `${vocab.known.size}|${vocab.learning.size}|${vocab.ignored.size}|${vocab.priority.size}|${starSig}|${fsIsChained?1:0}|${fsHasChain?1:0}`;
    const key = curRow ? (curRow.dataset.subIdx + '|' + curRow.className + '|' + fsStarId + '|' + vSig) : '';
    if (subEl.dataset.curKey !== key) {
      if (curRow) {
        clearTimeout(subEl._lowerTimer);
        subEl._lowerTimer = 0;
        subEl.classList.remove('is-lowering');
        subEl.classList.toggle('has-chain', fsHasChain);
        subEl.dataset.curKey = key;
        const clone = curRow.cloneNode(true);
        clone.removeAttribute('id');
        clone.style.opacity = '1';
        clone.style.filter = 'none';
        clone.style.transform = 'none';
        subEl.innerHTML = '';
        const fsChk = document.createElement('button');
        fsChk.type = 'button';
        fsChk.className = 'fs-sub-chk' + (fsIsChained ? ' on' : '');
        fsChk.dataset.fsSubChk = String(fsIdxNum);
        fsChk.setAttribute('aria-label', 'Select subtitle to chain');
        fsChk.title = 'Select to chain multiple subtitles (Shift+Click for range)';
        fsChk.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
        subEl.appendChild(fsChk);
        subEl.appendChild(clone);
        if (typeof applyVideoSubFilterToNodes === 'function') applyVideoSubFilterToNodes(undefined, clone);
        const mineDot = document.createElement('button');
        mineDot.type = 'button';
        mineDot.className = 'fs-sub-mine';
        mineDot.dataset.fsSubMine = '1';
        if (fsStarId) {
          mineDot.classList.add('is-anki-star');
          mineDot.removeAttribute('data-fs-sub-mine');
          mineDot.dataset.openAnkiStar = fsStarId;
          mineDot.title = 'Anki Card — click to open in Card Creator';
          mineDot.innerHTML = IC_ANKI_STAR;
        } else {
          mineDot.title = (fsIsChained && fsChainSet && fsChainSet.size > 1)
            ? `Mine ${fsChainSet.size} chained subtitles (C)`
            : 'Create Anki Card (C)';
          mineDot.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>';
        }
        subEl.appendChild(mineDot);
        alignDockButtonsToBaseText(subEl);
      } else {
        lowerOutSubDock(subEl);
      }
    }
  }
}

function toggleFsTrace() {
  fsTraceOn = !fsTraceOn;
  userPrefs.show_trace = fsTraceOn;
  $('#v-yt-play')?.classList.toggle('trace-off', !fsTraceOn);
  $('#v-subs')?.classList.toggle('trace-off', !fsTraceOn);
  $('#sangos-atom-stage')?.classList.toggle('trace-off', !fsTraceOn);
  $('#sangos-atom-waterfall')?.classList.toggle('trace-off', !fsTraceOn);
  $('#sg-trace-sw')?.classList.toggle('on', fsTraceOn);
  if (typeof updateEphemeralSynopsis === 'function') updateEphemeralSynopsis();
  syncFullscreenOverlay();
  bumpFsHud();
  persistUserPrefs();
}
function toggleFsSubs() { fsSubsOn = !fsSubsOn; syncFullscreenOverlay(); bumpFsHud(); }

function getActiveFsEl() {
  return document.fullscreenElement || document.webkitFullscreenElement || document.querySelector('.ipad-pseudo-fs');
}

let mobileAutoFsActive = false;
let mobileFsManualExitLandscape = false;
function getActiveMobileVideoStage() {
  if (curTab === 'subs' && !localAudioOnly && isVideoFilename(currentTrack?.ep?.filename)) return $('#local-vid-wrap');
  if (curTab === 'yt-play' && !ytAudioOnly) return $('#yt-stage-fs');
  return null;
}

function syncMobileFsRotation() {
  const isPhone = isPhoneDevice();
  const isLandscape = window.innerWidth > window.innerHeight;
  const activeStage = getActiveMobileVideoStage();
  let fsEl = getActiveFsEl();

  if (isPhone && activeStage) {
    if (isLandscape) {
      // Strictly 2 modes on mobile (Portrait OR Fullscreen Landscape — NEVER desktop half-mode with previous subtitles!)
      if (!fsEl && !mobileFsManualExitLandscape) {
        mobileAutoFsActive = true;
        enterPseudoFullscreen(activeStage);
        return;
      }
      if (fsEl) mobileAutoFsActive = true;
    } else {
      mobileFsManualExitLandscape = false;
      if (fsEl && mobileAutoFsActive) {
        mobileAutoFsActive = false;
        exitAnyFullscreen();
        return;
      }
    }
  } else if (!isLandscape) {
    mobileFsManualExitLandscape = false;
  }

  fsEl = getActiveFsEl();
  const isNarrowDevice = Math.min(window.innerWidth, window.innerHeight) <= 680 || isTouchMobile();
  const wantRotate = !!(fsEl && isNarrowDevice && window.innerHeight > window.innerWidth);
  ['#local-vid-wrap', '#yt-stage-fs'].forEach(sel => {
    const el = $(sel);
    if (el) el.classList.toggle('mobile-fs-rotated', wantRotate && el === fsEl);
  });
  document.body.classList.toggle('mobile-fs-rotated', wantRotate);
}

function exitPseudoFullscreen() {
  const pf = document.querySelector('.ipad-pseudo-fs');
  if (pf) {
    pf.classList.remove('ipad-pseudo-fs', 'mobile-fs-rotated');
    document.body.classList.remove('pseudo-fs-active', 'mobile-fs-rotated');
    try { screen.orientation?.unlock?.(); } catch {}
    onFullscreenChange();
    return true;
  }
  return false;
}

function exitAnyFullscreen() {
  let did = exitPseudoFullscreen();
  const curFs = document.fullscreenElement || document.webkitFullscreenElement;
  if (curFs) {
    did = true;
    try { screen.orientation?.unlock?.(); } catch {}
    if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
  }
  return did;
}

function enterPseudoFullscreen(target) {
  if (!target) return;
  if (typeof dismissAllMobileSheets === 'function') dismissAllMobileSheets(false);
  target.classList.add('ipad-pseudo-fs');
  document.body.classList.add('pseudo-fs-active');
  try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch {}
  syncMobileFsRotation();
  onFullscreenChange();
}

function togglePlayerFullscreen(kind) {
  if (getActiveFsEl()) {
    mobileAutoFsActive = false;
    if (isPhoneDevice() && window.innerWidth > window.innerHeight) {
      mobileFsManualExitLandscape = true;
      try { screen.orientation?.lock?.('portrait').catch(() => {}); } catch {}
    }
    exitAnyFullscreen();
    return;
  }
  mobileFsManualExitLandscape = false;
  mobileAutoFsActive = false;
  const target = kind === 'yt' ? $('#yt-stage-fs') : $('#local-vid-wrap');
  if (!target) return;
  if (typeof dismissAllMobileSheets === 'function') dismissAllMobileSheets(false);
  const isPhone = isPhoneDevice();
  const isPortrait = window.innerHeight > window.innerWidth;
  if (isPhone && isPortrait) {
    // Portrait phone: try native Fullscreen + hardware landscape lock on Android; if unavailable (iOS Safari) or lock denied (portrait-lock on), immediately enter smooth CSS-rotated landscape pseudo-fullscreen!
    const canTryNativeLock = !!(target.requestFullscreen && screen.orientation && typeof screen.orientation.lock === 'function' && /Android/i.test(navigator.userAgent));
    if (canTryNativeLock) {
      target.requestFullscreen().then(() => {
        screen.orientation.lock('landscape').catch(() => {
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          enterPseudoFullscreen(target);
        });
      }).catch(() => enterPseudoFullscreen(target));
    } else {
      enterPseudoFullscreen(target);
    }
    return;
  }
  if (isPhone) {
    enterPseudoFullscreen(target);
    return;
  }
  if (target.requestFullscreen) {
    target.requestFullscreen().catch(() => enterPseudoFullscreen(target));
  } else if (target.webkitRequestFullscreen) {
    try { target.webkitRequestFullscreen(); }
    catch { enterPseudoFullscreen(target); }
  } else {
    enterPseudoFullscreen(target);
  }
}

window.addEventListener('orientationchange', () => setTimeout(syncMobileFsRotation, 80), { passive: true });

let fsHudWakeTimer = 0;
function bumpFsHud(immediate = false) {
  const fsEl = getActiveFsEl();
  if (!fsEl) return;
  const ov = fsEl.querySelector('.fs-overlay');
  if (!ov) return;
  const isShown = !ov.classList.contains('fs-idle');
  const showNow = () => {
    clearTimeout(fsHudWakeTimer);
    fsHudWakeTimer = 0;
    ov.classList.remove('fs-idle');
    clearTimeout(fsIdleTimer);
    fsIdleTimer = setTimeout(() => {
      const sp = $('#fs-style-pop');
      const gp = $('#sub-gear-pop');
      const ep = $('#sub-ep-pop');
      const cp = $('#couch-party-pop');
      if ((sp && !sp.hidden) || (gp && !gp.hidden) || (ep && !ep.hidden) || (cp && !cp.hidden) || popOpen) return;
      if (getActiveFsEl()) ov.classList.add('fs-idle');
    }, isTouchMobile() ? 3600 : 2400);
  };
  if (immediate || isShown) {
    showNow();
  } else if (!fsHudWakeTimer) {
    fsHudWakeTimer = setTimeout(showNow, 175);
  }
}

function onFullscreenChange() {
  const fsEl = getActiveFsEl();
  const dp = $('#dict-pop');
  const dsp = $('#dict-sub-pop');
  const sp = $('#fs-style-pop');
  const gp = $('#sub-gear-pop');
  const tp = $('#toast');
  if (fsEl) {
    syncMobileFsRotation();
    // Reparent #dict-pop, #dict-sub-pop, #sub-gear-pop, #fs-style-pop & #toast inside fullscreen element so they render ABOVE fullscreen video!
    if (dp && dp.parentElement !== fsEl) fsEl.appendChild(dp);
    if (dsp && dsp.parentElement !== fsEl) fsEl.appendChild(dsp);
    if (sp && sp.parentElement !== fsEl) fsEl.appendChild(sp);
    if (tp && tp.parentElement !== fsEl) fsEl.appendChild(tp);
    if (typeof syncSubGearMount === 'function') syncSubGearMount();
    if (typeof syncCouchPartyMount === 'function') syncCouchPartyMount();
    syncFullscreenOverlay();
    bumpFsHud(true);
    if (fsEl.id === 'local-vid-wrap') bumpLocalCinemaBar(true);
    else if (fsEl.id === 'yt-stage-fs') bumpYtCinemaBar(true);
    syncMobileBackdrop();
  } else {
    clearTimeout(fsIdleTimer);
    clearTimeout(fsHudWakeTimer);
    fsHudWakeTimer = 0;
    try { screen.orientation?.unlock?.(); } catch {}
    ['#local-vid-wrap', '#yt-stage-fs'].forEach(sel => $(sel)?.classList.remove('mobile-fs-rotated', 'cinema-chrome-hidden'));
    document.body.classList.remove('mobile-fs-rotated', 'pseudo-fs-active');
    if (dp && dp.parentElement !== document.body) document.body.appendChild(dp);
    if (dsp && dsp.parentElement !== document.body) document.body.appendChild(dsp);
    if (sp) { sp.hidden = true; if (sp.parentElement !== document.body) document.body.appendChild(sp); }
    if (tp && tp.parentElement !== document.body) document.body.appendChild(tp);
    if (gp && !gp.hidden) closeSubGearPop();
    if (typeof closeCouchPartyPop === 'function') closeCouchPartyPop();
    if (typeof closeSubEpPop === 'function') closeSubEpPop();
    if (typeof syncSubGearMount === 'function') syncSubGearMount();
    if (typeof syncCouchPartyMount === 'function') syncCouchPartyMount();
    closeDictPop(false);
    syncMobileBackdrop();
  }
}
document.addEventListener('fullscreenchange', onFullscreenChange);
document.addEventListener('webkitfullscreenchange', onFullscreenChange);

['#yt-stage-fs', '#local-vid-wrap'].forEach(sel => {
  const stage = $(sel);
  if (!stage) return;
  stage.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' && !isPhoneDevice() && !isTouchMobile()) bumpFsHud(false);
  }, { passive: true });
  stage.addEventListener('pointerleave', () => { clearTimeout(fsHudWakeTimer); fsHudWakeTimer = 0; });
  $$('[data-fs-mine]', stage).forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    mineActiveSubtitle(sel === '#yt-stage-fs' ? 'youtube' : 'anime', b);
  }));
  $$('[data-fs-trace]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFsTrace(); }));
  $$('[data-fs-subs]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFsSubs(); }));
  $$('[data-fs-style]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleFsStylePop(); }));
  $$('[data-fs-next]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); playNextLocalEpisode(); }));
  $$('[data-fs-eps]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleSubEpPop(b); }));
  $$('[data-fs-gear]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); toggleSubGearPop(b); }));
  $$('[data-fs-exit]', stage).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); togglePlayerFullscreen(); }));
  stage.addEventListener('click', e => {
    const sp = $('#fs-style-pop');
    if (sp && !sp.hidden && !e.target.closest('#fs-style-pop') && !e.target.closest('[data-fs-style]')) sp.hidden = true;
    const gp = $('#sub-gear-pop');
    if (gp && !gp.hidden && !gp.contains(e.target) && !e.target.closest('#yt-sub-gear,#sub-gear,#lc-gear,#yc-gear,[data-fs-gear]')) closeSubGearPop();
    const ep = $('#sub-ep-pop');
    if (ep && !ep.hidden && !ep.contains(e.target) && !e.target.closest('#lc-eps,#sub-eps-btn,[data-fs-eps]')) closeSubEpPop();
    if (popOpen && !e.target.closest('#dict-pop') && !e.target.closest('#dict-sub-pop') && !e.target.closest('.tok')) {
      if (!(typeof hasActiveTextSelection === 'function' && hasActiveTextSelection() && typeof popSelectionLocked !== 'undefined' && popSelectionLocked)) {
        closeDictPop(true);
      }
    }
  });
  const stageDock = stage.querySelector('.stage-sub-dock');
  if (stageDock) {
    const isYtStage = sel === '#yt-stage-fs';
    stageDock.addEventListener('pointerover', e => {
      if (e.pointerType === 'touch') return;
      shiftHeld = !!e.shiftKey;
      const tok = e.target.closest('.tok');
      if (tok) { hoveredTokEl = tok; if (e.shiftKey || shiftHeld) openDictPop(tok, e); }
    });
    stageDock.addEventListener('pointerout', e => {
      if (e.pointerType === 'touch') return;
      const tok = e.target.closest('.tok');
      if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
      if (tok && hoveredTokEl === tok) { hoveredTokEl = null; if (popOpen) scheduleCloseDictPop(); }
    });
    stageDock.addEventListener('click', e => {
      e.stopPropagation();
      if (typeof hasActiveTextSelection === 'function' && hasActiveTextSelection()) return;
      const stageChk = e.target.closest('[data-stage-sub-chk]');
      if (stageChk) {
        toggleSubChainCue(isYtStage ? 'youtube' : 'anime', +stageChk.dataset.stageSubChk, !!e.shiftKey);
        return;
      }
      const openStar = e.target.closest('[data-open-anki-star]');
      if (openStar) {
        openMinedCardById(openStar.dataset.openAnkiStar);
        return;
      }
      const subMine = e.target.closest('[data-stage-sub-mine]');
      if (subMine) {
        mineActiveSubtitle(isYtStage ? 'youtube' : 'anime', subMine);
        return;
      }
      const tok = e.target.closest('.tok');
      if (!tok || tok.dataset.annot === '1') return;
      const w = tok.dataset.word;
      const curSt = getWordStatus(w, tok.dataset.autoign === '1');
      if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
      setWordStatus(w, 'known');
      syncStageSubDock(isYtStage, true);
    });
  }
  const dock = stage.querySelector('.fs-sub-dock');
  if (!dock) return;
  dock.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    shiftHeld = !!e.shiftKey;
    const tok = e.target.closest('.tok');
    if (tok) { hoveredTokEl = tok; if (e.shiftKey || shiftHeld) openDictPop(tok, e); }
  });
  dock.addEventListener('pointerout', e => {
    if (e.pointerType === 'touch') return;
    const tok = e.target.closest('.tok');
    if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
    if (tok && hoveredTokEl === tok) { hoveredTokEl = null; if (popOpen) scheduleCloseDictPop(); }
  });
  dock.addEventListener('click', e => {
    if (typeof hasActiveTextSelection === 'function' && hasActiveTextSelection()) return;
    const fsChk = e.target.closest('[data-fs-sub-chk]');
    if (fsChk) {
      e.stopPropagation();
      toggleSubChainCue(sel === '#yt-stage-fs' ? 'youtube' : 'anime', +fsChk.dataset.fsSubChk, !!e.shiftKey);
      return;
    }
    const subMine = e.target.closest('[data-fs-sub-mine]');
    if (subMine) {
      e.stopPropagation();
      mineActiveSubtitle(sel === '#yt-stage-fs' ? 'youtube' : 'anime', subMine);
      return;
    }
    const tok = e.target.closest('.tok');
    if (!tok || tok.dataset.annot === '1') return;
    e.stopPropagation();
    const w = tok.dataset.word;
    const curSt = getWordStatus(w, tok.dataset.autoign === '1');
    if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
    setWordStatus(w, 'known');
    dock.dataset.curKey = '';
    setTimeout(syncFullscreenOverlay, 30);
  });
});

