function renderBooksView() {
  initDictStudioBindings();
  syncDictStudioBg();
  $$('#ds-rail-tabs .cs-seg-btn').forEach(b => b.classList.toggle('on', b.dataset.dsRtab === dsFilter));
  if (!dsResults.length && dsFilter === 'learning' && !dsQuery.trim()) {
    runDictStudioSearch(!dsSelectedWord);
  } else {
    renderDictStudioRail();
  }
  renderDictStudioDetail();
}
if ($('#seed-bulk-btn')) $('#seed-bulk-btn').onclick = () => openBulkModal(selectedAnimeId || 'auto');

// Global safeguard: never let dragging/clicking any thumbnail or avatar start a native browser image ghost-drag!
document.addEventListener('dragstart', e => {
  if (e.target && (e.target.tagName === 'IMG' || e.target.closest('.card, .cw-card, .yt-card, .ca-card, .book-card, nav'))) {
    e.preventDefault();
  }
});

// Delegated anime card click handler across All Anime (#anime-grid), Smart Shelves (#anime-smart-shelves), and Anime Search (#anime-search-sec)!
function handleAnimeCardClick(e) {
  const ov = e.target.closest('[data-ov]');
  if (ov) { e.stopPropagation(); const a = ov.dataset.ov; if (a === 'toggle') togglePlayPause(); else if (a === 'next') playQueueIndex(queueIdx + 1); else if (a === 'stop') stopAndClear(); return; }
  const infoBtn = e.target.closest('[data-info-anime]');
  if (infoBtn) {
    e.stopPropagation();
    const id = infoBtn.dataset.infoAnime;
    const job = state.ingest_jobs && state.ingest_jobs[id];
    if (job) { toast(job.label || 'Still preparing anime…'); return; }
    selectedAnimeId = id;
    renderAnimeView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  const fab = e.target.closest('[data-play-anime]');
  if (fab) {
    e.stopPropagation();
    const id = fab.dataset.playAnime;
    const job = state.ingest_jobs && state.ingest_jobs[id];
    if (job) { toast(job.label || 'Still preparing anime…'); return; }
    playAnime(id);
    setTab('subs');
    return;
  }
  const card = e.target.closest('[data-anime]');
  if (card) {
    const id = card.dataset.anime;
    const job = state.ingest_jobs && state.ingest_jobs[id];
    if (job) { toast(job.label || 'Still preparing anime…'); return; }
    if (window.innerWidth <= 680) {
      // Mobile: 1 tap on an anime card -> BOOM, immediately watching with subtitles! (Tap `i` for episodes drawer)
      playAnime(id);
      setTab('subs');
      return;
    }
    selectedAnimeId = id;
    renderAnimeView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
$('#anime-grid').addEventListener('click', handleAnimeCardClick);
if ($('#anime-smart-shelves')) $('#anime-smart-shelves').addEventListener('click', handleAnimeCardClick);
if ($('#anime-search-sec')) $('#anime-search-sec').addEventListener('click', handleAnimeCardClick);

// Playlists top bar
$('#pl-top').addEventListener('click', e => {
  if (e.target.closest('#pl-new-btn')) { $('#pl-create-bar').hidden = false; $('#pl-new-name').focus(); return; }
  const p = e.target.closest('[data-pl-sel]');
  if (p) { selectedPlaylistId = p.dataset.plSel; renderPlaylistsView(); }
});
async function doCreatePl() {
  const name = $('#pl-new-name').value.trim(); if (!name) return;
  const res = await api('/api/playlists', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, description: '', items: [] }) });
  state.playlists = res.playlists; selectedPlaylistId = res.playlist.id;
  $('#pl-new-name').value = ''; $('#pl-create-bar').hidden = true; renderPlaylistsView();
}
$('#pl-create-ok').onclick = doCreatePl;
$('#pl-create-cancel').onclick = () => { $('#pl-create-bar').hidden = true; };
$('#pl-new-name').addEventListener('keydown', e => { if (e.key === 'Enter') doCreatePl(); });

// Subtitles, Smart Auto-Scroll, Shift+Hover Popout Dictionary & Instant Word Tagging
$('#d-sub-btn').onclick = toggleSubsTab;
$('#sub-back').onclick = () => {
  closeDictPop(false);
  closeSubGearPop();
  clearLocalMedia();
  pipDismissedKey = '';
  renderDock();
  selectedAnimeId = null;
  setTab('anime');
};
$('#sub-jump-bottom').onclick = () => scrollSubsToBottom(true);

// Harness scroll model:
// - Scrolling UP releases the harness immediately (zero fighting)
// - Scrolling DOWN into (or past) the live subtitle placement clicks straight back into the harness!
const subScrollEl = $('#sub-scroll');
bindWaterfallInspect(subScrollEl, () => !!$('#v-subs')?.classList.contains('vid-mode'), updateSubWaterfallDepth);
bindWaterfallInspect($('#yt-scroll'), () => !ytAudioOnly, updateYtWaterfallDepth);
subScrollEl.addEventListener('wheel', e => {
  if (!subAutoScroll) return;
  if ($('#v-subs')?.classList.contains('vid-mode')) {
    if (e.deltaY > 0) {
      userAtBottom = false;
      $('#sub-jump-bottom').hidden = !(curTab === 'subs' && subScrollEl.scrollTop > 40);
    } else if (e.deltaY < 0 && subScrollEl.scrollTop + e.deltaY <= 4) {
      userAtBottom = true;
      $('#sub-jump-bottom').hidden = true;
    }
    return;
  }
  if (e.deltaY < 0) {
    // User scrolled upward -> release harness
    userAtBottom = false;
    $('#sub-jump-bottom').hidden = !(curTab === 'subs');
  } else if (e.deltaY > 0 && !userAtBottom) {
    // User scrolled downward -> check if falling back into the live subtitle harness
    const target = computeContinuousSubTargetY();
    if (target !== null && subScrollEl.scrollTop + e.deltaY >= target - 120) {
      userAtBottom = true;
      subCamY = subScrollEl.scrollTop;
      subCamInited = true;
      $('#sub-jump-bottom').hidden = true;
      ensureSubCameraRunning();
    }
  }
}, { passive: true });
subScrollEl.addEventListener('scroll', () => {
  if ($('#v-subs')?.classList.contains('vid-mode')) {
    userAtBottom = subScrollEl.scrollTop <= 4;
    $('#sub-jump-bottom').hidden = !(curTab === 'subs' && subScrollEl.scrollTop > 36);
    updateSubWaterfallDepth();
    return;
  }
  updateSubDepthOptics();
  if (isCamScrolling || Date.now() < progScrollUntil) return;
  subCamY = subScrollEl.scrollTop;
  subCamInited = true;
  if (!subAutoScroll) return;
  const target = computeContinuousSubTargetY();
  if (target !== null) {
    if (subScrollEl.scrollTop < target - 110) {
      userAtBottom = false;
    } else if (subScrollEl.scrollTop >= target - 100) {
      // Fell back into (or past) the live subtitle placement -> click right back into harness!
      userAtBottom = true;
      ensureSubCameraRunning();
    }
    $('#sub-jump-bottom').hidden = !(curTab === 'subs' && !userAtBottom);
  }
}, { passive: true });
audio.addEventListener('play', () => {
  if (curTab === 'subs' && (!userAtBottom || ($('#v-subs')?.classList.contains('vid-mode') && subScrollEl && subScrollEl.scrollTop > 4))) {
    scrollSubsToBottom(true);
  } else {
    ensureSubCameraRunning();
  }
});

// Ephemeral Unrolling Synopsis Scroll:
// Click 1 -> Unroll Episode synopsis | Click 2 -> Unroll Series synopsis | Click 3 or roll-down arrow -> Roll back down
$('#syn-lip').onclick = () => {
  setSynopsisStage(synStage === 0 ? 1 : (synStage === 1 ? 2 : 0));
};
$('#syn-ep-sec').onclick = e => {
  if (e.target.closest('[data-syn-collapse]')) return;
  if (synStage === 1) setSynopsisStage(2);
};
$$('[data-syn-collapse]').forEach(btn => btn.onclick = e => {
  e.stopPropagation();
  setSynopsisStage(0);
});
$('#syn-gen-ai').onclick = e => {
  e.stopPropagation();
  generateAiSynopsisForCurrent();
};
document.addEventListener('click', e => {
  if (synStage > 0 && !$('#syn-scroll').contains(e.target)) {
    setSynopsisStage(0);
  }
});

// Word Map controls & Shift+Hover / Click interactions
$('#wm-back').onclick = () => { closeDictPop(false); setTab(wmReturnTab); };
$('#wm-scope-ep').onclick = () => { wmScope = 'ep'; loadWordMapData(); };
$('#wm-scope-all').onclick = () => { wmScope = 'all'; loadWordMapData(); };
$$('[data-wm-f]').forEach(b => b.onclick = () => { wmFilter = b.dataset.wmF; renderWordMapGrid(); });

const wmGridEl = $('#wm-grid');
wmGridEl.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  shiftHeld = !!e.shiftKey;
  const tok = e.target.closest('.tok');
  if (tok) { hoveredTokEl = tok; if (e.shiftKey || shiftHeld) openDictPop(tok, e); }
});
wmGridEl.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const tok = e.target.closest('.tok');
  if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
  if (tok && hoveredTokEl === tok) { hoveredTokEl = null; if (popOpen) scheduleCloseDictPop(); }
});
wmGridEl.addEventListener('click', e => {
  if (typeof hasActiveTextSelection === 'function' && hasActiveTextSelection()) return;
  const tok = e.target.closest('.tok'); if (!tok) return;
  e.stopPropagation();
  const w = tok.dataset.word;
  const curSt = getWordStatus(w, false);
  if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
  setWordStatus(w, 'known');
});

// Theme swatches in Settings
$('#theme-row').addEventListener('click', e => {
  const b = e.target.closest('[data-theme]');
  if (b) applyTheme(b.dataset.theme);
});

// Hover tracking + Shift+Hover Yomitan popout
const subFeedEl = $('#sub-feed');
subFeedEl.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  shiftHeld = !!e.shiftKey;
  const tok = e.target.closest('.tok');
  if (tok) {
    hoveredTokEl = tok;
    if (e.shiftKey || shiftHeld) openDictPop(tok, e);
  }
});
subFeedEl.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const tok = e.target.closest('.tok');
  if (tok && e.relatedTarget && tok.contains(e.relatedTarget)) return;
  if (tok && hoveredTokEl === tok) {
    hoveredTokEl = null;
    if (popOpen) scheduleCloseDictPop();
  }
});

// Single click on a word toggles known/unknown; clicking anywhere else on the subtitle card seeks playback to it!
subFeedEl.addEventListener('click', e => {
  if (typeof hasActiveTextSelection === 'function' && hasActiveTextSelection()) return;
  const chainChk = e.target.closest('[data-chain-cue]');
  if (chainChk) {
    e.stopPropagation();
    toggleSubChainCue('anime', +chainChk.dataset.chainCue, !!e.shiftKey);
    return;
  }
  const starBtn = e.target.closest('[data-open-anki-star]');
  if (starBtn) {
    e.stopPropagation();
    openMinedCardById(starBtn.dataset.openAnkiStar);
    return;
  }
  const mineBtn = e.target.closest('[data-mine-cue]');
  if (mineBtn) {
    e.stopPropagation();
    mineSubtitleCue('anime', +mineBtn.dataset.mineCue, mineBtn);
    return;
  }
  const tok = e.target.closest('.tok');
  if (tok) {
    if (tok.dataset.annot === '1') return;
    e.stopPropagation();
    const w = tok.dataset.word;
    const curSt = getWordStatus(w, tok.dataset.autoign === '1');
    if (isTapLookupDevice() || curSt === 'known') { openDictPop(tok, e); return; }
    setWordStatus(w, 'known');
    return;
  }
  // Clicking anywhere on the subtitle row (including left/right margins outside the text box) moves playback straight to it!
  const row = e.target.closest('.sub-row[data-sub-idx]');
  if (row) {
    const idx = +row.dataset.subIdx;
    const cue = subCues[idx];
    if (cue) {
      const cueDur = Math.max(0.05, (cue.end || cue.start + 1) - cue.start);
      const nudge = Math.min(0.02, Math.max(0.005, cueDur * 0.25));
      safeSeekLocal(Math.max(0, cue.start - subOffset + nudge));
      closeDictPop(false);
      subCueIdx = idx;
      syncSubtitleToAudio(true);
      subCueIdx = idx;
    }
  }
});

const dictPopEl = $('#dict-pop');
dictPopEl.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') clearTimeout(popCloseTimer); });
dictPopEl.addEventListener('pointerleave', e => {
  if (e.pointerType !== 'touch') {
    scheduleCloseSubDictPop();
    if (!subPopPinned) scheduleCloseDictPop();
  }
});
// Click or Shift+Hover Nested Lookup inside Monolingual Definitions (no accidental passive popups!)
dictPopEl.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return;
  const mTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
  if (!mTok) return;
  hoveredMonoTokEl = mTok;
  if (e.shiftKey) {
    clearTimeout(subPopCloseTimer);
    clearTimeout(subPopHoverTimer);
    openSubDictPop(mTok, false);
  }
});
dictPopEl.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  const mTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
  if (mTok) {
    hoveredMonoTokEl = mTok;
    if (e.shiftKey && (!subPopOpen || subPopAnchorEl !== mTok)) {
      openSubDictPop(mTok, false);
    }
  } else if (hoveredMonoTokEl) {
    hoveredMonoTokEl = null;
  }
}, { passive: true });
dictPopEl.addEventListener('pointerout', e => {
  if (e.pointerType === 'touch') return;
  const mTok = e.target.closest('.dict-mono-tok[data-word]');
  if (!mTok) return;
  if (e.relatedTarget && mTok.contains(e.relatedTarget)) return;
  if (hoveredMonoTokEl === mTok) hoveredMonoTokEl = null;
  clearTimeout(subPopHoverTimer);
  scheduleCloseSubDictPop();
});
dictPopEl.addEventListener('click', e => {
  e.stopPropagation(); // Prevent detached re-rendered More/Tag buttons from bubbling to document and closing the popup!
  if (e.target.closest('[data-pop-close]')) { closeDictPop(true); return; }
  if (e.target.closest('[data-pop-back]')) { popBackDictPop(); return; }
  const compChip = e.target.closest('[data-pop-comp-word]');
  if (compChip) {
    const cw = compChip.dataset.popCompWord || '';
    const cr = compChip.dataset.popCompRead || '';
    if (cw) drillIntoDictPop(cw, cr, popMeta?.ctxInfo?.sentence || '');
    return;
  }
  if (e.target.closest('[data-pop-flag]')) {
    if (popMeta) {
      popMeta.flagOpen = !popMeta.flagOpen;
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
  const flagCat = e.target.closest('[data-pop-flag-cat]');
  if (flagCat && popMeta) {
    const category = flagCat.dataset.popFlagCat || 'wrong_word';
    const topE = (popData && popData[0]) || {};
    const ctx = popMeta.ctxInfo || {};
    popMeta.flagOpen = false;
    popMeta.flagSent = true;
    renderDictPop();
    api('/api/dict/flag', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        category,
        surface: ctx.surf || ctx.word || popWord || '',
        word: topE.word || popWord || '',
        lemma: ctx.lemma || topE.word || '',
        reading: topE.reading || ctx.read || '',
        sentence: ctx.sentence || '',
        anime_id: currentTrack?.anime?.id || '',
        ep_id: currentTrack?.ep?.id || '',
      }),
    }).catch(() => {});
    return;
  }
  const monoTokClick = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
  if (monoTokClick) {
    openSubDictPop(monoTokClick, true);
    return;
  }
  if (e.target.closest('[data-pop-mono-more]')) {
    popMonoDictsOpen = !popMonoDictsOpen;
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  const gramOpenBtn = e.target.closest('[data-pop-grammar-open]');
  if (gramOpenBtn) {
    const gid = gramOpenBtn.dataset.popGrammarOpen || '';
    if (gid && typeof openGrammarPointInStudio === 'function') {
      closeDictPop(false);
      if (typeof closeClipPop === 'function' && clipPopOpen) closeClipPop();
      if (typeof stopActiveCardArtifact === 'function') stopActiveCardArtifact();
      openGrammarPointInStudio(gid);
    }
    return;
  }
  const gramStBtn = e.target.closest('[data-pop-grammar-st]');
  if (gramStBtn) {
    const gid = gramStBtn.dataset.popGrammarId || '';
    const st = gramStBtn.dataset.popGrammarSt || '';
    const pat = gramStBtn.dataset.popGrammarPat || '';
    if (gid && st && typeof dgPersistGrammarState === 'function') {
      if (typeof ensureGrammarSpanCacheAcct === 'function') {
        const gc = ensureGrammarSpanCacheAcct();
        if (!gc[gid] && popMeta?.grammarSpan?.id === gid) {
          gc[gid] = {
            pattern: pat || popMeta.grammarSpan.pattern || '',
            prob: popMeta.grammarSpan.prob,
            state: popMeta.grammarSpan.state,
            ignored: !!popMeta.grammarSpan.ignored,
            on_curve: !!popMeta.grammarSpan.on_curve,
          };
        }
      }
      dgPersistGrammarState(gid, st, false);
    }
    return;
  }
  if ((e.target.closest('[data-pop-dict]') || e.target.closest('.dict-word')) && popWord && typeof openInDictStudio === 'function') {
    const rd = (popData && popData[0] && popData[0].reading) || '';
    const w = (popData && popData[0] && popData[0].word) || popWord;
    closeDictPop(false);
    if (typeof closeClipPop === 'function' && clipPopOpen) closeClipPop();
  if (typeof stopActiveCardArtifact === 'function') stopActiveCardArtifact();
    openInDictStudio(w, rd);
    return;
  }
  const mineBtn = e.target.closest('[data-pop-mine]');
  if (mineBtn && popWord) { mineDictLookup(mineBtn); return; }
  const dmBtn = e.target.closest('[data-pop-dm]');
  if (dmBtn && popWord) { openDmSharePop(dmBtn, { word: popWord }, `Word 「${popWord}」`); return; }
  const pickCand = e.target.closest('[data-pop-pick-idx]');
  if (pickCand && Array.isArray(popData) && popData.length > 1) {
    const idx = Number(pickCand.dataset.popPickIdx);
    if (idx > 0 && idx < popData.length) {
      const next = popData.slice();
      const [picked] = next.splice(idx, 1);
      next.unshift(picked);
      popData = next;
      if (picked && picked.word) popWord = picked.word;
      popExpanded = false;
      popMonoIdx = -1;
      popEnRevealed = false;
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
  const pickMono = e.target.closest('[data-pop-mono-idx]');
  if (pickMono) {
    popMonoIdx = Number(pickMono.dataset.popMonoIdx) || 0;
    closeSubDictPop();
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  const more = e.target.closest('[data-pop-more]');
  if (more) {
    popExpanded = !popExpanded;
    renderDictPop();
    if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    return;
  }
  const revEn = e.target.closest('[data-pop-reveal-en]');
  if (revEn) {
    const wasExpanded = popExpanded;
    popEnRevealed = !popEnRevealed;
    if (!popEnRevealed) popExpanded = false;
    const inner = $('#dict-pop [data-dict-flip-inner]');
    if (inner) {
      inner.classList.toggle('flipped', popEnRevealed);
      syncFlipCardHeight(inner);
      if (!popEnRevealed && wasExpanded) {
        setTimeout(() => {
          if (!popEnRevealed && !popExpanded) {
            inner.querySelector('.back .dict-more')?.remove();
            const mb = inner.querySelector('.back [data-pop-more]');
            if (mb) mb.textContent = 'More ▾';
          }
        }, 260);
      }
    } else {
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
  const ctxBtn = e.target.closest('[data-pop-ctx]');
  if (ctxBtn) { toggleContextualDict(); return; }
  const stBtn = e.target.closest('[data-set-st]');
  if (stBtn && popWord) {
    const st = stBtn.dataset.setSt;
    const targetW = getActivePopWord();
    setWordStatus(targetW, st);
    if (isTouchMobile()) {
      const lbl = st === 'known' ? 'Known' : (st === 'learning' ? 'Learning' : (st === 'ignore' ? 'Ignored' : 'Unknown'));
      toast(`${targetW} → ${lbl}`);
    }
    return;
  }
});
const pipSubTabEl = $('#pip-sub-tab');
if (pipSubTabEl) {
  pipSubTabEl.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') clearTimeout(popCloseTimer); });
  pipSubTabEl.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch' && !$('#pip-dict-body')?.hidden) scheduleCloseDictPop(); });
  pipSubTabEl.addEventListener('click', e => {
    if (e.target.closest('[data-pop-close]')) { e.stopPropagation(); closeDictPop(true); return; }
    const pipCompChip = e.target.closest('[data-pop-comp-word]');
    if (pipCompChip) {
      e.stopPropagation();
      const cw = pipCompChip.dataset.popCompWord || '';
      const cr = pipCompChip.dataset.popCompRead || '';
      if (cw) drillIntoDictPop(cw, cr, popMeta?.ctxInfo?.sentence || '');
      return;
    }
    if (e.target.closest('[data-pop-flag]')) {
      e.stopPropagation();
      if (popMeta) { popMeta.flagOpen = !popMeta.flagOpen; renderDictPop(); }
      return;
    }
    const pipFlagCat = e.target.closest('[data-pop-flag-cat]');
    if (pipFlagCat && popMeta) {
      e.stopPropagation();
      const category = pipFlagCat.dataset.popFlagCat || 'wrong_word';
      const topE = (popData && popData[0]) || {};
      const ctx = popMeta.ctxInfo || {};
      popMeta.flagOpen = false;
      popMeta.flagSent = true;
      renderDictPop();
      api('/api/dict/flag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          surface: ctx.surf || ctx.word || popWord || '',
          word: topE.word || popWord || '',
          lemma: ctx.lemma || topE.word || '',
          reading: topE.reading || ctx.read || '',
          sentence: ctx.sentence || '',
          anime_id: currentTrack?.anime?.id || '',
          ep_id: currentTrack?.ep?.id || '',
        }),
      }).catch(() => {});
      return;
    }
    const gramOpenBtn = e.target.closest('[data-pop-grammar-open]');
    if (gramOpenBtn) {
      e.stopPropagation();
      const gid = gramOpenBtn.dataset.popGrammarOpen || '';
      if (gid && typeof openGrammarPointInStudio === 'function') {
        closeDictPop(false);
        openGrammarPointInStudio(gid);
      }
      return;
    }
    const gramStBtn = e.target.closest('[data-pop-grammar-st]');
    if (gramStBtn) {
      e.stopPropagation();
      const gid = gramStBtn.dataset.popGrammarId || '';
      const st = gramStBtn.dataset.popGrammarSt || '';
      const pat = gramStBtn.dataset.popGrammarPat || '';
      if (gid && st && typeof dgPersistGrammarState === 'function') {
        if (typeof ensureGrammarSpanCacheAcct === 'function') {
          const gc = ensureGrammarSpanCacheAcct();
          if (!gc[gid] && popMeta?.grammarSpan?.id === gid) {
            gc[gid] = {
              pattern: pat || popMeta.grammarSpan.pattern || '',
              prob: popMeta.grammarSpan.prob,
              state: popMeta.grammarSpan.state,
              ignored: !!popMeta.grammarSpan.ignored,
              on_curve: !!popMeta.grammarSpan.on_curve,
            };
          }
        }
        dgPersistGrammarState(gid, st, false);
      }
      return;
    }
    if (e.target.closest('[data-pop-dict]') && popWord && typeof openInDictStudio === 'function') {
      e.stopPropagation();
      const rd = (popData && popData[0] && popData[0].reading) || '';
      const w = (popData && popData[0] && popData[0].word) || popWord;
      closeDictPop(false);
      openInDictStudio(w, rd);
      return;
    }
    const mineBtn = e.target.closest('[data-pop-mine]');
    if (mineBtn && popWord) { e.stopPropagation(); mineDictLookup(mineBtn); return; }
    const dmBtn = e.target.closest('[data-pop-dm]');
    if (dmBtn && popWord) { e.stopPropagation(); openDmSharePop(dmBtn, { word: popWord }, `Word 「${popWord}」`); return; }
    const pickCand = e.target.closest('[data-pop-pick-idx]');
    if (pickCand && Array.isArray(popData) && popData.length > 1) {
      e.stopPropagation();
      const idx = Number(pickCand.dataset.popPickIdx);
    if (idx > 0 && idx < popData.length) {
      const next = popData.slice();
      const [picked] = next.splice(idx, 1);
      next.unshift(picked);
      popData = next;
      if (picked && picked.word) popWord = picked.word;
      popExpanded = false;
      popMonoIdx = -1;
      popMonoDictsOpen = false;
      popEnRevealed = false;
      closeSubDictPop();
      renderDictPop();
      if (popAnchorEl && !popAnchorEl.closest('#pip-sub-tab')) positionDictPop(popAnchorEl);
    }
    return;
  }
    if (e.target.closest('[data-pop-back]')) { e.stopPropagation(); popBackDictPop(); return; }
    const monoTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
    if (monoTok) { e.stopPropagation(); openSubDictPop(monoTok, true); return; }
    const monoMore = e.target.closest('[data-pop-mono-more]');
    if (monoMore) { e.stopPropagation(); popMonoDictsOpen = !popMonoDictsOpen; renderDictPop(); return; }
    const pickMono = e.target.closest('[data-pop-mono-idx]');
    if (pickMono) {
      e.stopPropagation();
      popMonoIdx = Number(pickMono.dataset.popMonoIdx) || 0;
      renderDictPop();
      return;
    }
    const more = e.target.closest('[data-pop-more]');
    if (more) { e.stopPropagation(); popExpanded = !popExpanded; renderDictPop(); return; }
    const revEn = e.target.closest('[data-pop-reveal-en]');
    if (revEn) {
      e.stopPropagation();
      const wasExpanded = popExpanded;
      popEnRevealed = !popEnRevealed;
      if (!popEnRevealed) popExpanded = false;
      const inner = $('#pip-dict-body [data-dict-flip-inner]');
      if (inner) {
        inner.classList.toggle('flipped', popEnRevealed);
        syncFlipCardHeight(inner);
        if (!popEnRevealed && wasExpanded) {
          setTimeout(() => {
            if (!popEnRevealed && !popExpanded) {
              inner.querySelector('.back .dict-more')?.remove();
              const mb = inner.querySelector('.back [data-pop-more]');
              if (mb) mb.textContent = 'More ▾';
            }
          }, 260);
        }
      } else {
        renderDictPop();
      }
      return;
    }
    const ctxBtn = e.target.closest('[data-pop-ctx]');
    if (ctxBtn) { e.stopPropagation(); toggleContextualDict(); return; }
    const stBtn = e.target.closest('[data-set-st]');
    if (stBtn && popWord) { e.stopPropagation(); setWordStatus(getActivePopWord(), stBtn.dataset.setSt); return; }
  });
}
const dictSubPopEl = $('#dict-sub-pop');
if (dictSubPopEl) {
  dictSubPopEl.addEventListener('pointerenter', () => {
    clearTimeout(subPopCloseTimer);
    clearTimeout(popCloseTimer);
  });
  dictSubPopEl.addEventListener('pointerleave', () => {
    scheduleCloseSubDictPop();
    if (!subPopPinned) scheduleCloseDictPop();
  });
  dictSubPopEl.addEventListener('click', e => {
    e.stopPropagation();
    const top = (Array.isArray(subPopData) && subPopData[0]) || null;
    const targetW = (top && top.word) ? top.word : subPopWord;
    const targetRd = (top && top.reading) || '';
    if (e.target.closest('[data-pop-close],[data-sub-close]')) { closeSubDictPop(); return; }
    if (e.target.closest('[data-pop-dict],[data-sub-dict]') && targetW && typeof openInDictStudio === 'function') {
      closeDictPop(false);
      if (typeof closeClipPop === 'function' && clipPopOpen) closeClipPop();
      if (typeof stopActiveCardArtifact === 'function') stopActiveCardArtifact();
      openInDictStudio(targetW, targetRd);
      return;
    }
    const dmBtn = e.target.closest('[data-pop-dm],[data-sub-dm]');
    if (dmBtn && targetW) { openDmSharePop(dmBtn, { word: targetW }, `Word 「${targetW}」`); return; }
    const mineBtn = e.target.closest('[data-pop-mine],[data-sub-mine]');
    if (mineBtn && targetW && typeof createCardFromDict === 'function') {
      createCardFromDict(targetW, targetRd, null, false, mineBtn);
      return;
    }
    const pickCand = e.target.closest('[data-pop-pick-idx]');
    if (pickCand && Array.isArray(subPopData)) {
      const idx = Number(pickCand.dataset.popPickIdx);
      if (idx > 0 && idx < subPopData.length) {
        const picked = subPopData[idx];
        subPopData = [picked, ...subPopData.filter((_, i) => i !== idx)];
        subPopWord = picked.word || subPopWord;
        subPopMonoIdx = -1;
        subPopMonoDictsOpen = false;
        subPopEnRevealed = false;
        subPopExpanded = false;
        renderSubDictPop();
      }
      return;
    }
    const subMonoTok = e.target.closest('.dict-mono-tok[data-word]:not(.ign)');
    if (subMonoTok) {
      openSubDictPop(subMonoTok, true);
      return;
    }
    if (e.target.closest('[data-pop-mono-more],[data-sub-mono-more]')) {
      subPopMonoDictsOpen = !subPopMonoDictsOpen;
      renderSubDictPop();
      return;
    }
    const pickMono = e.target.closest('[data-pop-mono-idx],[data-sub-mono-idx]');
    if (pickMono) {
      subPopMonoIdx = Number(pickMono.dataset.popMonoIdx ?? pickMono.dataset.subMonoIdx) || 0;
      renderSubDictPop();
      return;
    }
    if (e.target.closest('[data-pop-more],[data-sub-more]')) {
      subPopExpanded = !subPopExpanded;
      renderSubDictPop();
      return;
    }
    if (e.target.closest('[data-pop-reveal-en],[data-sub-reveal-en]')) {
      subPopEnRevealed = !subPopEnRevealed;
      if (!subPopEnRevealed) subPopExpanded = false;
      const inner = $('#dict-sub-pop [data-dict-flip-inner]') || $('#dict-sub-pop [data-sub-flip-inner]');
      if (inner) {
        inner.classList.toggle('flipped', subPopEnRevealed);
        syncFlipCardHeight(inner);
      } else {
        renderSubDictPop();
      }
      return;
    }
    const stBtn = e.target.closest('[data-set-st],[data-sub-st]');
    if (stBtn && targetW) {
      const nextSt = stBtn.dataset.setSt || stBtn.dataset.subSt;
      setWordStatus(targetW, nextSt);
      renderSubDictPop();
      if (popOpen) renderDictPop();
      return;
    }
  });
}

document.addEventListener('click', e => {
  if (popOpen && !e.target.closest('#dict-pop') && !e.target.closest('#dict-sub-pop') && !e.target.closest('#pip-dict-body') && !e.target.closest('.tok') && !e.target.closest('#dm-share-pop')) {
    if (!(typeof hasActiveTextSelection === 'function' && hasActiveTextSelection() && typeof popSelectionLocked !== 'undefined' && popSelectionLocked)) {
      closeDictPop(true);
    }
  }
  const epPop = $('#ep-syn-pop');
  if (epPop && !epPop.hidden && !e.target.closest('#ep-syn-pop') && !e.target.closest('[data-ep-syn]') && !e.target.closest('[data-rail-syn]')) {
    closeEpisodeSynopsisPop();
  }
});

/* ================= FEEDBACK BIN ================= */
let fbCategory = 'bug';
let fbIsAdmin = false;
function renderFeedbackList(items) {
  const list = $('#fb-list');
  if (!items || !items.length) {
    list.innerHTML = `<div style="text-align:center;padding:18px 8px;font-size:12.5px;color:var(--faint)">No notes in the bin yet.</div>`;
    return;
  }
  list.innerHTML = items.map(it => {
    const dt = it.created_at ? new Date(it.created_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const cat = it.category || 'note';
    return `
      <div class="fb-item${it.resolved ? ' resolved' : ''}">
        <div class="fb-item-hd">
          <span class="fb-tag ${esc(cat)}">${esc(cat)}</span>
          <strong style="color:var(--text)">${esc(it.author_name || it.username || 'User')}</strong>
          <span>${esc(dt)}</span>
          ${it.page ? `<span style="opacity:.75">· ${esc(it.page)}</span>` : ''}
          <span class="sp"></span>
          ${fbIsAdmin ? `<button class="icon-btn" data-fb-res="${esc(it.id)}" title="${it.resolved ? 'Reopen' : 'Mark resolved'}" style="width:24px;height:24px;font-size:12px">${it.resolved ? '↺' : '✓'}</button>` : ''}
          <button class="icon-btn" data-fb-del="${esc(it.id)}" title="Delete" style="width:24px;height:24px;font-size:13px">×</button>
        </div>
        <div class="fb-item-txt">${esc(it.text || '')}</div>
      </div>`;
  }).join('');
}
async function openFeedbackModal() {
  const dev = `${curTab} · ${window.innerWidth}×${window.innerHeight}`;
  $('#fb-ctx-hint').textContent = dev;
  $('#fb-modal').hidden = false;
  setTimeout(() => $('#fb-text')?.focus(), 40);
  try {
    const res = await api('/api/feedback');
    fbIsAdmin = !!res.is_admin;
    $('#fb-title').textContent = fbIsAdmin ? 'Feedback Bin (All Users)' : 'Feedback Bin';
    renderFeedbackList(res.items || []);
  } catch (e) { toast(e.message, true); }
}
$('#b-feedback').onclick = openFeedbackModal;
$('#fb-close').onclick = () => { $('#fb-modal').hidden = true; };
$('#fb-modal').addEventListener('click', e => { if (e.target === $('#fb-modal')) $('#fb-modal').hidden = true; });
$('#fb-text').addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); $('#fb-send').click(); }
});
$('#fb-cats').addEventListener('click', e => {
  const b = e.target.closest('[data-fb-cat]');
  if (!b) return;
  fbCategory = b.dataset.fbCat;
  $$('#fb-cats .fb-cat').forEach(x => x.classList.toggle('on', x === b));
});
$('#fb-send').onclick = async () => {
  const text = $('#fb-text').value.trim();
  if (!text) { toast('Write a quick note first', true); return; }
  const btn = $('#fb-send'); btn.disabled = true;
  try {
    const page = `${curTab} (${window.innerWidth}x${window.innerHeight})`;
    const res = await api('/api/feedback', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: fbCategory, text, page })
    });
    $('#fb-text').value = '';
    renderFeedbackList(res.items || []);
    toast('Dropped in Feedback Bin!');
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
};
$('#fb-list').addEventListener('click', async e => {
  const resBtn = e.target.closest('[data-fb-res]');
  if (resBtn) {
    try {
      const r = await api(`/api/feedback/${encodeURIComponent(resBtn.dataset.fbRes)}`, { method: 'PUT' });
      renderFeedbackList(r.items || []);
    } catch (err) { toast(err.message, true); }
    return;
  }
  const delBtn = e.target.closest('[data-fb-del]');
  if (delBtn) {
    try {
      const r = await api(`/api/feedback/${encodeURIComponent(delBtn.dataset.fbDel)}`, { method: 'DELETE' });
      renderFeedbackList(r.items || []);
    } catch (err) { toast(err.message, true); }
  }
});

// Vocab export & import in Settings
$('#s-vocab-exp').onclick = () => { window.location.href = '/api/vocab/export?format=json'; };
$('#s-vocab-imp').onclick = () => $('#vocab-file-input').click();
$('#vocab-file-input').onchange = async e => {
  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
  try {
    const text = await f.text();
    const res = await api('/api/vocab/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, status: 'known' }) });
    loadVocabFromState(res.vocab, res.vocab_rev);
    refreshVocabHighlights();
    toast(`Imported ${res.imported} words`);
  } catch (err) { toast(err.message, true); }
};

// Dock scrub & controls (works in BOTH Audio-Only mode AND background playback!)
const scrub = $('#d-scrub');
function seekAt(e) {
  const r = scrub.getBoundingClientRect();
  const frac = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  if (isDockShowingYt()) {
    const dur = safeYtDuration();
    if (dur > 0) {
      ytAdapter.seek(frac * dur);
      syncYtSubtitles(true);
    }
    updateLiveTimers();
    return;
  }
  const dur = safeLocalDuration();
  if (!(dur > 0)) return;
  if (safeSeekLocal(frac * dur)) {
    syncSubtitleToAudio(true);
    updateLiveTimers();
  }
}
let scrubbing = false;
scrub.addEventListener('pointerdown', e => { scrubbing = true; scrub.setPointerCapture(e.pointerId); seekAt(e); });
scrub.addEventListener('pointermove', e => { if (scrubbing) seekAt(e); });
scrub.addEventListener('pointerup', () => {
  scrubbing = false;
  if (isDockShowingYt()) saveYtProgress(false, false);
  else saveTrackProgress(false, false);
});

$('#d-play').onclick = () => {
  if (isDockShowingYt()) {
    ytAdapter.toggle();
    setTimeout(renderDock, 120);
    return;
  }
  togglePlayPause();
};
const openActiveDockPlayer = () => {
  if (isDockShowingYt()) {
    if (curTab !== 'yt-play') setTab('yt-play');
  } else if (currentTrack && curTab !== 'subs') {
    setTab('subs');
  }
};
$('#d-thumb').onclick = openActiveDockPlayer;
$('#d-title').onclick = openActiveDockPlayer;
if ($('#d-time')) $('#d-time').onclick = openActiveDockPlayer;
$('#d-prev').onclick = () => playQueueIndex(queueIdx - 1);
$('#d-next').onclick = () => playQueueIndex(queueIdx + 1);
$('#d-speed').onclick = () => { speedIdx = (speedIdx + 1) % SPEEDS.length; audio.playbackRate = SPEEDS[speedIdx]; renderDock(); };

// Bulk upload modal & global drop
$('#bu-target').onchange = renderBulkPreview;
$('#bu-cancel').onclick = () => { $('#bulk-modal').hidden = true; };
$('#bulk-modal').addEventListener('click', e => { if (e.target === $('#bulk-modal')) $('#bulk-modal').hidden = true; });
$('#bu-pick-files').onclick = () => $('#bu-files-input').click();
$('#bu-pick-folder').onclick = () => $('#bu-folder-input').click();
$('#bu-files-input').onchange = e => { pendingBulkFiles = [...pendingBulkFiles, ...e.target.files]; e.target.value = ''; renderBulkPreview(); };
$('#bu-folder-input').onchange = e => { pendingBulkFiles = [...pendingBulkFiles, ...e.target.files]; e.target.value = ''; renderBulkPreview(); };
$('#bu-start').onclick = runBulkUpload;
const buDrop = $('#bu-drop');
buDrop.addEventListener('dragover', e => { e.preventDefault(); buDrop.classList.add('over'); });
buDrop.addEventListener('dragleave', () => buDrop.classList.remove('over'));
buDrop.addEventListener('drop', e => { e.preventDefault(); buDrop.classList.remove('over'); if (e.dataTransfer.files.length) { pendingBulkFiles = [...pendingBulkFiles, ...e.dataTransfer.files]; renderBulkPreview(); } });

let dragDepth = 0;
function clearDropVeil() { dragDepth = 0; $('#drop-veil').hidden = true; }
window.addEventListener('dragenter', e => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  if (curTab !== 'seed' || !engineUnlocked) return;
  dragDepth++;
  if ($('#bulk-modal').hidden) $('#drop-veil').hidden = false;
});
window.addEventListener('dragover', e => { if (curTab === 'seed' && engineUnlocked && e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) $('#drop-veil').hidden = true; });
window.addEventListener('dragend', clearDropVeil);
$('#drop-veil').addEventListener('click', clearDropVeil);
window.addEventListener('drop', e => {
  clearDropVeil();
  if (curTab !== 'seed' || !engineUnlocked) return;
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  const torrents = files.filter(f => f.name.toLowerCase().endsWith('.torrent'));
  if (torrents.length) {
    importTorrentFiles(torrents);
    return;
  }
  if (!$('#bulk-modal').hidden) return;
  openBulkModal('auto', files);
});

// Add anime modal (Engine-only)
$('#am-cancel').onclick = () => { $('#add-modal').hidden = true; };
$('#add-modal').addEventListener('click', e => { if (e.target === $('#add-modal')) $('#add-modal').hidden = true; });
$('#am-ok').onclick = async () => {
  const title = $('#am-title').value.trim(); if (!title) return;
  try {
    const media_type = $('#am-type') ? $('#am-type').value : 'anime';
    const res = await api('/api/anime', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, jp_title: $('#am-jp').value.trim(), media_type }) });
    state.library = res.library;
    $('#am-title').value = ''; $('#am-jp').value = ''; $('#add-modal').hidden = true;
    renderAll();
    if (curTab === 'seed' && typeof refreshSeedStatus === 'function') {
      refreshSeedStatus();
    }
    toast(`Created media "${title}"`);
  } catch (err) { toast(err.message || 'Could not create media', true); }
};

if ($('#s-open-profile-hub')) {
  $('#s-open-profile-hub').onclick = () => {
    if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
    if (typeof profFold !== 'undefined') profFold = 'stats';
    if (typeof profDeepTab !== 'undefined') profDeepTab = 'history';
    setTab('profile');
  };
}
// Production Settings Page (4 Tabs + Built-in vs Toggl Tracking + Accounts + Onboarding)
$('#brand-home').onclick = () => {
  if (curTab === 'yt') {
    if (ytCat !== 'foryou' || ytChannelView || ytSearchResults !== null) {
      ytCat = 'foryou';
      ytChannelView = null;
      ytSearchResults = null;
      const inp = $('#yt-url'); if (inp) inp.value = '';
      renderYtGrid();
    }
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
    return;
  }
  if (curTab === 'yt-play') {
    setTab('yt');
    return;
  }
  if (curTab === 'anime') {
    let changed = false;
    if (selectedAnimeId) { selectedAnimeId = null; changed = true; }
    if (typeof animeSearchQuery !== 'undefined' && animeSearchQuery) {
      animeSearchQuery = '';
      if ($('#anime-q')) $('#anime-q').value = '';
      changed = true;
    }
    if (changed) renderAnimeView();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
    return;
  }
  if (curTab === 'subs') {
    selectedAnimeId = null;
    setTab('anime');
    return;
  }
  const target = window.lastWatchHub === 'yt' ? 'yt' : 'anime';
  if (target === 'anime') selectedAnimeId = null;
  setTab(target);
};
$('#b-set').onclick = () => setTab(curTab === 'settings' ? (lastNonSubTab === 'settings' ? 'yt' : lastNonSubTab) : 'settings');
$('#set-tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-set-tab]');
  if (!b) return;
  const t = b.dataset.setTab;
  $$('#set-tabs .set-tab').forEach(x => x.classList.toggle('on', x === b));
  $$('#pop [data-set-pane]').forEach(x => { x.hidden = x.dataset.setPane !== t; });
  if (t === 'account') renderHistoryView();
  if (curTab === 'settings' && typeof syncRouteUrl === 'function') syncRouteUrl('replace');
});
let selectedTrackMode = 'builtin';
$('#s-track-seg').addEventListener('click', e => {
  const b = e.target.closest('[data-track-mode]');
  if (!b) return;
  selectedTrackMode = b.dataset.trackMode;
  state.config.tracking_mode = selectedTrackMode;
  $$('#s-track-seg .seg-btn').forEach(x => x.classList.toggle('on', x === b));
  $('#s-builtin-note').hidden = selectedTrackMode === 'toggl';
  $('#s-toggl-fields').hidden = selectedTrackMode !== 'toggl';
});
$('#s-connect').onclick = async () => {
  const btn = $('#s-connect'); btn.disabled = true;
  try {
    const res = await api('/api/toggl/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: $('#s-token').value.trim() || null }) });
    state.config = res.config; $('#s-token').value = '';
    const t = res.toggl;
    $('#s-toggl-status').innerHTML = `<span style="color:var(--g2)">${esc(t.fullname || t.email)}</span>`;
    populateWsProj(t.workspaces, t.projects, state.config.toggl_workspace_id || t.default_workspace_id, state.config.toggl_project_id);
    syncSettingsUI(); updateGoalBar(); toast('Toggl connected');
  } catch (e) { $('#s-toggl-status').innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
  finally { btn.disabled = false; }
};
$('#s-ws').onchange = async () => {
  const wid = Number($('#s-ws').value); if (!wid) return;
  const res = await api(`/api/toggl/projects?workspace_id=${wid}`);
  populateWsProj(togglWorkspaces, res.projects, wid, null);
};
$('#s-save').onclick = async () => {
  const ws = $('#s-ws'), pr = $('#s-proj'), wid = ws.value ? Number(ws.value) : null, pid = pr.value ? Number(pr.value) : null;
  const activeTm = ($('#s-track-seg .seg-btn.on')?.dataset.trackMode) || 'builtin';
  const res = await api('/api/config', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tracking_mode: activeTm,
      prefs: userPrefs,
      toggl_api_token: $('#s-token').value.trim() || null,
      gemini_api_key: $('#s-gemini').value.trim() || null,
      jimaku_api_key: ($('#s-jimaku')?.value || '').trim() || null,
      cloud_sync_url: $('#s-cloud-url').value.trim(),
      cloud_sync_secret: $('#s-cloud-sec').value.trim() || null,
      toggl_workspace_id: wid, toggl_workspace_name: wid ? ws.options[ws.selectedIndex]?.text || '' : '',
      toggl_project_id: pid, clear_toggl_project: !pid, toggl_project_name: pid ? pr.options[pr.selectedIndex]?.text || '' : '',
      toggl_tags: $('#s-tags').value.split(',').map(s => s.trim()).filter(Boolean),
      toggl_tag_anime: $('#s-tag-anime').checked, toggl_auto_sync: $('#s-auto').checked,
      toggl_min_seconds: Number($('#s-min').value) || 5, daily_goal_minutes: Number($('#s-goal').value) || 60,
      anki: typeof collectAnkiConfigFromUI === 'function' ? collectAnkiConfigFromUI() : undefined
    })
  });
  state.config = res.config; $('#s-token').value = ''; $('#s-gemini').value = ''; if ($('#s-jimaku')) $('#s-jimaku').value = ''; $('#s-cloud-sec').value = ''; syncSettingsUI(); updateGoalBar(); toast('Settings saved');
};
$('#s-open-root').onclick = () => api('/api/open-media-root', { method: 'POST' });
$('#s-rescan').onclick = async () => { state.library = (await api('/api/rescan', { method: 'POST' })).library; renderAll(); toast('Rescanned'); };

// Curated & User-Imported Monolingual Dictionaries Manager (MDX / Yomitan .zip)
let sDictLoadedAt = 0;
function renderSettingsDictionaries(data) {
  const listEl = $('#s-dict-list');
  const sumEl = $('#s-dict-summary');
  if (!listEl || !sumEl) return;
  const dicts = Array.isArray(data?.dictionaries) ? data.dictionaries : [];
  const fb = Number(data?.fallback_wiktionary_entries || 0);
  const enabledCount = dicts.filter(d => d.enabled).length;
  const totalEntries = dicts.filter(d => d.enabled).reduce((a, d) => a + (Number(d.entry_count) || 0), 0);
  if (!dicts.length) {
    sumEl.textContent = fb > 0
      ? `Using fallback Wiktionary (${fb.toLocaleString()} entries). Import a Yomitan .zip or MDict .mdx dictionary.`
      : 'No monolingual dictionaries installed yet. Import a Yomitan .zip or MDict .mdx dictionary.';
    listEl.innerHTML = '';
    return;
  }
  sumEl.textContent = `${enabledCount}/${dicts.length} active · ${totalEntries.toLocaleString()} curated entries${fb > 0 ? ` (+ ${fb.toLocaleString()} Wiktionary fallback)` : ''}`;
  const builtinIds = new Set(['sankoku8', 'meikyo3', 'smk8', 'daijisen', 'daijirin4', 'reikai9']);
  listEl.innerHTML = dicts.map(d => {
    const isBuiltin = builtinIds.has(d.id);
    const fmt = (d.format || 'dict').replace('yomitan_zip', 'Yomitan').toUpperCase();
    return `
    <div class="sdict-row" data-sdict-id="${esc(d.id)}">
      <div class="sdict-meta">
        <div class="sdict-title">
          <span>${esc(d.full_name || d.short_name || d.id)}</span>
          <span class="sdict-badge">${esc(d.short_name || d.id)}</span>
          <span class="sdict-badge">${esc(fmt)}</span>
        </div>
        <div class="sdict-sub">${(Number(d.entry_count) || 0).toLocaleString()} entries</div>
      </div>
      <div class="sdict-acts">
        ${isBuiltin ? '' : `<button type="button" class="sdict-del" data-sdict-del="${esc(d.id)}" title="Remove dictionary">×</button>`}
        <button type="button" class="sw${d.enabled ? ' on' : ''}" data-sdict-toggle="${esc(d.id)}" data-enabled="${d.enabled ? '1' : '0'}" title="Enable or disable"></button>
      </div>
    </div>
  `;
  }).join('');
}
async function loadSettingsDictionaries(force = false) {
  if (!force && Date.now() - sDictLoadedAt < 2500 && $('#s-dict-list')?.children.length) return;
  try {
    const data = await api('/api/dictionaries');
    sDictLoadedAt = Date.now();
    renderSettingsDictionaries(data);
  } catch (e) {
    if ($('#s-dict-summary')) $('#s-dict-summary').textContent = 'Dictionary engine still loading…';
  }
}
if ($('#s-dict-list')) {
  $('#s-dict-list').addEventListener('click', async e => {
    const tog = e.target.closest('[data-sdict-toggle]');
    if (tog) {
      const id = tog.dataset.sdictToggle;
      const next = tog.dataset.enabled !== '1';
      tog.disabled = true;
      try {
        const res = await api('/api/dictionaries/toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, enabled: next }),
        });
        dictClientCache.clear();
        renderSettingsDictionaries(res);
      } catch (err) { toast(err.message || 'Toggle failed'); }
      finally { tog.disabled = false; }
      return;
    }
    const del = e.target.closest('[data-sdict-del]');
    if (del) {
      const id = del.dataset.sdictDel;
      del.disabled = true;
      try {
        const res = await api(`/api/dictionaries/${encodeURIComponent(id)}`, { method: 'DELETE' });
        dictClientCache.clear();
        renderSettingsDictionaries(res);
        toast('Dictionary removed');
      } catch (err) { toast(err.message || 'Delete failed'); }
      finally { del.disabled = false; }
    }
  });
}
if ($('#s-dict-import-btn') && $('#s-dict-file')) {
  $('#s-dict-import-btn').onclick = () => $('#s-dict-file').click();
  $('#s-dict-file').onchange = async () => {
    const file = $('#s-dict-file').files?.[0];
    $('#s-dict-file').value = '';
    if (!file) return;
    const btn = $('#s-dict-import-btn');
    btn.disabled = true;
    const oldTxt = btn.textContent;
    btn.textContent = 'Importing…';
    try {
      const buf = await file.arrayBuffer();
      const headers = {};
      const acct = activeClientAccountId || '';
      if (acct) headers['X-Sango-Account'] = acct;
      const r = await fetch(`/api/dictionaries/import?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers,
        body: buf,
      });
      const res = await r.json();
      if (!r.ok) throw new Error(res.error || 'Import failed');
      dictClientCache.clear();
      renderSettingsDictionaries(res);
      toast(`Imported ${res.imported?.full_name || res.imported?.short_name || file.name} (${(res.imported?.entry_count || 0).toLocaleString()} entries)`);
    } catch (err) {
      toast(err.message || 'Dictionary import failed');
    } finally {
      btn.disabled = false;
      btn.textContent = oldTxt;
    }
  };
}
$('#s-switch-acct').onclick = () => { openAccountsModal(); };
$('#s-rerun-ob').onclick = () => { openOnboardingWizard(); };

