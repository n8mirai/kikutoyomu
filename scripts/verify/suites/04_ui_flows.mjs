/**
 * Tier 4: Live Chrome End-to-End Functional User Flows
 * Covers: Boot SLA, persistent chrome 0px drift, Anime filters, Subtitle player,
 * Dictionary + Monolingual + Nested Lookup alignment/buttons, ImmersionTube layout,
 * Paginated Vocab Playground, Engine CPU-core layout (no C## / no 4-core split),
 * and Nathan-only Look-Dev Lab icon access control.
 */
import { sleep } from '../lib/http.mjs';

export async function runUiFlowsSuite(ctx) {
  const { cdp, reporter } = ctx;
  reporter.beginTier('ui', 'Live Chrome End-to-End User Flows & Feature Invariants');
  cdp.resetErrorLogs();

  await cdp.setViewport(1440, 900, 2);
  const bootMs = await cdp.navigate('/profile', 'nathan');
  reporter.check('Cold page boot & interactive SLA (< 3000ms)', bootMs < 3000, `${bootMs}ms`);

  if (ctx.flags.candidate) {
    reporter.check('Profile boots without downloading the 3D renderer', await cdp.eval(String.raw`
      !!document.querySelector('script[data-arena-src]') && typeof loadArenaData === 'undefined' &&
      !performance.getEntriesByType('resource').some(e => /\/ui\/arena-|three\.module/.test(e.name))
    `));
  }

  // Synthetic cues keep this regression check independent of the local media library.
  const cueCheck = await cdp.eval(`(() => {
    let reads = 0;
    const cues = Array.from({ length: 1200 }, (_, i) => ({
      get start() { reads++; return i * 10; }, end: i * 10 + 2,
    }));
    const first = liveCueIndexFor(cues, 10000);
    reads = 0;
    const same = liveCueIndexFor(cues, 10000.15);
    const bounded = reads < 10;
    const gap = liveCueIndexFor(cues, 10008);
    const held = subtitlePosition(cues, 10008, true).active;
    const rewind = liveCueIndexFor(cues, 10);
    const feed = document.createElement('div');
    feed.innerHTML = '<div class="sub-row"></div>'.repeat(30);
    const rows = feed.children;
    rows[12].classList.add('cur');
    for (let i = 13; i < rows.length; i++) rows[i].classList.add('submerged');
    videoCueWindow(rows, 12, 12, true);
    paintVideoWaterfall(feed, false, null);
    rows[12].classList.remove('cur');
    rows[13].className = 'sub-row cur';
    const span = videoCueWindow(rows, 13, 13, true);
    paintVideoWaterfall(feed, false, span.depthFrom);
    const buried = rows[8].style.opacity === '0' && rows[12].style.opacity !== '0';
    const rebuilt = videoCueWindow(feed.cloneNode(true).children, 14, 14, true);
    return { first, same, bounded, gap, held, rewind, buried, changed: span.until - span.from, rebuilt: rebuilt.until - rebuilt.from };
  })()`);
  reporter.check(
    'Subtitle cursor, linger, lookup hold, rewind and incremental waterfall updates',
    cueCheck.first === 1000 && cueCheck.same === 1000 && cueCheck.bounded && cueCheck.gap === -1 &&
      cueCheck.held === 1000 && cueCheck.rewind === 1 && cueCheck.buried && cueCheck.changed === 2 && cueCheck.rebuilt === 30,
    JSON.stringify(cueCheck),
  );

  // 1. Persistent social chrome 0px drift across 5 states
  const rectOf = () => cdp.eval(`(() => {
    const n = document.getElementById('fr-prof-notif-btn')?.getBoundingClientRect();
    const s = document.getElementById('fr-prof-switch-btn')?.getBoundingClientRect();
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    return {
      notif: n ? { x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.width) } : null,
      sw: s ? { x: Math.round(s.x), y: Math.round(s.y), w: Math.round(s.width) } : null,
      overflow,
    };
  })()`);

  const states = [];
  await cdp.gotoView('profile', 'stats');
  states.push({ name: 'profile', ...(await rectOf()) });
  await cdp.eval(`(() => { const p = document.getElementById('v-profile'); if (p) p.scrollTop = 450; })()`);
  await sleep(180);
  states.push({ name: 'profile-scrolled', ...(await rectOf()) });
  for (const fold of ['dms', 'arena', 'notifs']) {
    await cdp.gotoView('profile', fold);
    states.push({ name: fold, ...(await rectOf()) });
  }
  if (ctx.flags.candidate) {
    reporter.check('Arena is loaded once on first use', await cdp.eval(`
      typeof loadArenaData === 'function' && document.querySelectorAll('script[src^="/ui/arena-"]').length === 1
    `));
  }
  const base = states[0];
  let maxDrift = 0;
  let maxOverflow = 0;
  let chromeMissing = null;
  for (const st of states) {
    if (!st.notif || !st.sw || st.notif.w === 0 || st.sw.w === 0) {
      chromeMissing = st.name;
    } else {
      const d = Math.abs(st.notif.x - base.notif.x) + Math.abs(st.notif.y - base.notif.y)
        + Math.abs(st.sw.x - base.sw.x) + Math.abs(st.sw.y - base.sw.y);
      if (d > maxDrift) maxDrift = d;
    }
    if (st.overflow > maxOverflow) maxOverflow = st.overflow;
  }
  reporter.check(
    'Persistent top-right chrome 0px drift & 0 overflow across 5 social states',
    !chromeMissing && maxDrift <= 1 && maxOverflow <= 2,
    chromeMissing
      ? `missing on ${chromeMissing}`
      : `drift=${maxDrift}px, overflow=${maxOverflow}px, anchor=(${base.notif?.x},${base.notif?.y})`,
  );

  // 2. Nathan-only Look-Dev nav icon access control (non-destructive check of syncArenaDevNavIcon + panel close)
  const devIconCheck = await cdp.eval(`(() => {
    const b = document.getElementById('b-dev-lab');
    const p = document.getElementById('arena-dev-panel');
    const origAcct = state.active_account;
    const nathanVisible = !!b && !b.hidden;
    // Open panel as Nathan, then simulate switching to a non-Nathan profile -> icon AND panel MUST auto-hide!
    if (typeof toggleArenaDevPanel === 'function') toggleArenaDevPanel();
    const panelOpenedForNathan = !!p && !p.hidden;
    const peer = (state.accounts || []).find(a => a.id !== 'default') || { id: 'u-peer', username: 'peer', display_name: 'Peer' };
    state.active_account = peer;
    if (typeof syncArenaDevNavIcon === 'function') syncArenaDevNavIcon();
    const peerHidden = !b || b.hidden;
    const peerPanelHidden = !p || p.hidden;
    // Restore Nathan cleanly
    state.active_account = origAcct;
    if (typeof syncArenaDevNavIcon === 'function') syncArenaDevNavIcon();
    return { nathanVisible, panelOpenedForNathan, peerHidden, peerPanelHidden };
  })()`);
  reporter.check(
    'Look-Dev Lab nav icon (#b-dev-lab) & panel restricted strictly to Nathan profile',
    devIconCheck.nathanVisible && devIconCheck.panelOpenedForNathan && devIconCheck.peerHidden && devIconCheck.peerPanelHidden,
    JSON.stringify(devIconCheck),
  );

  // 2c. Profile-Switch Isolation Ratchet (/sweep profile-isolation): switching accounts must flush
  // Dictionary Studio Learn/Known lists, Grammar Book, dictClientCache, dictContCache, and Undo stack!
  const isoCheck = await cdp.eval(`(async () => {
    const origId = activeClientAccountId || 'default';
    if (typeof setTab === 'function') setTab('books');
    if (typeof setDictStudioMode === 'function') setDictStudioMode('words');
    await new Promise(r => setTimeout(r, 450));
    const nathanLen = Array.isArray(dsResults) ? dsResults.length : 0;
    if (typeof dictContCache !== 'undefined') dictContCache.set('__iso_probe__', { data: { prob: 0.99 }, ts: Date.now() });
    if (typeof dictClientCache !== 'undefined') dictClientCache.set('__iso_probe__', { entries: [] });
    if (typeof sangoPushUndo === 'function') sangoPushUndo('__iso_probe__', () => {});
    setClientAccountId('__iso_peer_probe__');
    const dsCleared = Array.isArray(dsResults) && dsResults.length === 0 && !dsSelectedWord;
    const dgCleared = Array.isArray(dgPoints) && dgPoints.length === 0 && !dgLoadedAcctId;
    const contCleared = typeof dictContCache === 'undefined' || !dictContCache.has('__iso_probe__');
    const dictCleared = typeof dictClientCache === 'undefined' || !dictClientCache.has('__iso_probe__');
    const undoCleared = typeof sangoUndoStack === 'undefined' || sangoUndoStack.length === 0;
    setClientAccountId(origId);
    return { nathanLen, dsCleared, dgCleared, contCleared, dictCleared, undoCleared };
  })()`);
  reporter.check(
    'Profile-switch isolation: Dictionary Learn, Grammar Book, continuum/dict caches & undo reset cleanly',
    isoCheck.dsCleared && isoCheck.dgCleared && isoCheck.contCleared && isoCheck.dictCleared && isoCheck.undoCleared,
    JSON.stringify(isoCheck),
  );

  // 3. Profile -> Words deep tab pagination (never dumps 10k DOM nodes at once!)
  await cdp.gotoView('profile', 'stats');
  const vocabCheck = await cdp.eval(`(async () => {
    const wTab = document.querySelector('#prof-deep-tabs [data-prof-deep="words"]');
    if (!wTab) return { ok: false, err: 'missing words tab' };
    wTab.click();
    await new Promise(r => setTimeout(r, 250));
    const knBtn = document.getElementById('vp-tab-kn');
    if (knBtn) { knBtn.click(); await new Promise(r => setTimeout(r, 280)); }
    const chips = document.querySelectorAll('#vp-word-list .vp-chip, #vp-word-list .h-wchip, #vp-word-list button[data-w]').length;
    const totalKids = document.getElementById('vp-word-list')?.children.length || 0;
    return { ok: totalKids > 0 && totalKids <= 260, chips, totalKids };
  })()`);
  reporter.check(
    'Profile Words tab renders cleanly & paginates Known list (<= 260 DOM nodes)',
    vocabCheck.ok,
    `children=${vocabCheck.totalKids}`,
  );

  // 4. Anime Library + Unified Media Category Filters (All / Anime / Live Action / Movies)
  await cdp.gotoView('anime');
  await cdp.waitFor(`document.querySelectorAll('#v-anime [data-media-cat]').length >= 2`, 6000);
  const animeRes = await cdp.eval(`(async () => {
    const cats = [...document.querySelectorAll('#v-anime [data-media-cat]')].map(b => b.dataset.mediaCat);
    const hasHero = !!document.querySelector('#v-anime .hero-play-btn, #v-anime [data-hero-play]');
    const cwCount = document.querySelectorAll('#v-anime .cw-card').length;
    const gridCount = document.querySelectorAll('#v-anime .anime-poster-card, #v-anime .poster-card, #v-anime .media-card, #v-anime [data-open-anime]').length;
    // Test clicking Live Action filter pill (re-query after renderAnimeView replaces pills!) and switch back to All
    const laBtn = document.querySelector('#v-anime [data-media-cat="live_action"]');
    let filterSwitched = true;
    if (laBtn) {
      laBtn.click();
      await new Promise(r => setTimeout(r, 150));
      filterSwitched = !!document.querySelector('#v-anime [data-media-cat="live_action"].on');
      document.querySelector('#v-anime [data-media-cat="all"]')?.click();
      await new Promise(r => setTimeout(r, 150));
    }
    return { cats, hasHero, cwCount, gridCount, filterSwitched };
  })()`);
  reporter.check(
    'Anime Library: Hero, Continue Watching & Unified Media category filters',
    animeRes.hasHero && animeRes.cats.includes('all') && animeRes.cats.includes('anime') && animeRes.filterSwitched,
    `cats=[${animeRes.cats.join(',')}], cw=${animeRes.cwCount}, cards=${animeRes.gridCount}`,
  );

  // 5. Subtitle Player + Dictionary Lookup (Shift+Hover, non-destructive!) + Nested Monolingual Lookup alignment & full controls
  const tSub0 = performance.now();
  await cdp.eval(`document.querySelector('#v-anime .hero-play-btn, #v-anime [data-hero-play]')?.click()`);
  const rowsLoaded = await cdp.waitFor(`document.querySelectorAll('.sub-row .tok[data-word]').length > 10`, 10000);
  const subOpenMs = +(performance.now() - tSub0).toFixed(1);
  reporter.check(
    'Subtitle Player opens episode & renders tokenized rows (< 2500ms)',
    !!rowsLoaded && subOpenMs < 2500,
    `${subOpenMs}ms, tokens=${await cdp.eval(`document.querySelectorAll('.sub-row .tok[data-word]').length`)}`,
  );

  // Shift+Hover a Japanese content token -> verify #dict-pop opens with monolingual box & 0.xx continuum bar -> click mono token -> verify #dict-sub-pop opens aligned with full controls!
  const dictFlow = await cdp.eval(`(async () => {
    const toks = [...document.querySelectorAll('.sub-row .tok[data-word]')].filter(t => t.dataset.autoign !== '1' && t.dataset.annot !== '1' && (t.dataset.word || '').length >= 2);
    let popOpened = false, hasMono = false, nestedOpened = false, nestedAligned = false, nestedBtnCount = 0, mainBtnCount = 0;
    let contBarPresent = false, contText = '';
    let triedWord = '';
    for (const tk of toks.slice(0, 12)) {
      triedWord = tk.dataset.word || '';
      const r = tk.getBoundingClientRect();
      tk.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, shiftKey: true, pointerType: 'mouse', clientX: r.left + 6, clientY: r.top + 6 }));
      await new Promise(res => setTimeout(res, 520));
      const pop = document.getElementById('dict-pop');
      if (pop && pop.classList.contains('open')) {
        popOpened = true;
        mainBtnCount = pop.querySelectorAll('button').length;
        const cb = pop.querySelector('.dict-cont-bar');
        if (cb) {
          contBarPresent = true;
          contText = (cb.textContent || '').trim();
        }
        const monoTok = pop.querySelector('.dict-mono-tok[data-mono-tok="1"][data-autoign="0"]');
        if (monoTok) {
          hasMono = true;
          monoTok.click();
          await new Promise(res => setTimeout(res, 450));
          const sp = document.getElementById('dict-sub-pop');
          if (sp && sp.classList.contains('open')) {
            nestedOpened = true;
            const pr = pop.getBoundingClientRect();
            const sr = sp.getBoundingClientRect();
            nestedAligned = Math.abs(pr.top - sr.top) <= 32;
            nestedBtnCount = sp.querySelectorAll('button').length;
          }
          break;
        }
      }
    }
    if (typeof closeDictPop === 'function') closeDictPop(true);

    // Ratchet A: Stage lookup hold-through when pause-on-hover is OFF — advancing playback past incoming cues
    // must NOT overwrite #local-stage-sub or detach popAnchorEl until closeDictPop() runs (which then snaps live)!
    let holdHeld = false, holdAnchorAttached = false, holdSnappedOnClose = false;
    if (Array.isArray(subCues) && subCues.length >= 4 && typeof syncSubtitleToAudio === 'function') {
      const c0 = subCues[0], cNext = subCues[3];
      audio.currentTime = Math.max(0, (c0.start || 0) + 0.05);
      syncSubtitleToAudio(true);
      await new Promise(res => setTimeout(res, 120));
      const stageTok = document.querySelector('#local-stage-sub .tok[data-word]');
      if (stageTok) {
        const heldIdx = subCueIdx;
        popAnchorEl = stageTok;
        popOpen = true;
        popWord = stageTok.dataset.word || '';
        audio.currentTime = (cNext.start || 0) + 0.1;
        syncSubtitleToAudio(false);
        holdHeld = (subCueIdx === heldIdx);
        holdAnchorAttached = !!document.getElementById('local-stage-sub')?.contains(stageTok);
        closeDictPop(false);
        holdSnappedOnClose = (subCueIdx !== heldIdx);
      } else {
        holdHeld = true; holdAnchorAttached = true; holdSnappedOnClose = true;
      }
    } else {
      holdHeld = true; holdAnchorAttached = true; holdSnappedOnClose = true;
    }

    // Ratchet B: Compound breakdown pills drill in cleanly without colliding with click-to-set-known!
    let compCount = 0, compDrilledWord = '', compNoVocabCollision = false;
    if (typeof drillIntoDictPop === 'function') {
      const hadCompBefore = vocab.known.has('取り込む');
      const hadPartBefore = vocab.known.has('取る');
      popOpen = true;
      await drillIntoDictPop('取り込む', 'とりこむ', '相手を取り込む');
      await new Promise(res => setTimeout(res, 320));
      const chips = [...document.querySelectorAll('#dict-pop [data-pop-comp-word]')];
      compCount = chips.length;
      if (chips[0]) {
        chips[0].click();
        await new Promise(res => setTimeout(res, 320));
        compDrilledWord = popWord || '';
      }
      compNoVocabCollision = (vocab.known.has('取り込む') === hadCompBefore) && (vocab.known.has('取る') === hadPartBefore);
      closeDictPop(false);
    }

    // Ratchet C (Phase C): Arbitrary character selection + Shift opens Direct-to-Define #dict-pop cleanly
    // (stripping ruby <rt> furigana & surfacing Grammar Match Card when highlighted text is a grammar pattern!)
    let selPopOpened = false, selHasChip = false, selHasDefOrGrammar = false, selTextPicked = '';
    const visToks = [...document.querySelectorAll('#local-stage-sub .tok[data-word], .sub-row .tok[data-word]')].filter(t => {
      if (t.dataset.annot === '1' || (t.dataset.surf || '').length < 2) return false;
      const r = t.getBoundingClientRect();
      return r.width > 4 && r.height > 4 && r.top >= 0 && r.bottom <= window.innerHeight;
    });
    if (visToks.length) {
      const t0 = visToks[0];
      const range = document.createRange();
      range.selectNodeContents(t0);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(range);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true, bubbles: true, cancelable: true }));
      for (let w = 0; w < 20; w++) {
        await new Promise(res => setTimeout(res, 120));
        const dp = document.getElementById('dict-pop');
        if (dp && dp.classList.contains('open') && !(dp.querySelector('.dict-def-main')?.textContent || '').includes('Looking up')) {
          selPopOpened = true;
          selHasChip = !!dp.querySelector('.dict-sel-chip');
          selHasDefOrGrammar = !!(dp.querySelector('.dict-def-main, .dict-mono-def, .dict-grammar-card'));
          selTextPicked = popMeta?.selectedText || '';
          break;
        }
      }
      s.removeAllRanges();
      closeDictPop(false);
    }

    // Cleanly stop video/audio playback so background media decoder doesn't steal GPU/CPU from later Arena 3D FPS check!
    if (typeof clearLocalMedia === 'function') clearLocalMedia();
    await new Promise(res => setTimeout(res, 120));
    return { triedWord, popOpened, contBarPresent, contText, hasMono, nestedOpened, nestedAligned, mainBtnCount, nestedBtnCount, holdHeld, holdAnchorAttached, holdSnappedOnClose, compCount, compDrilledWord, compNoVocabCollision, selPopOpened, selHasChip, selHasDefOrGrammar, selTextPicked };
  })()`);
  const contBarOk = dictFlow.contBarPresent && /\b[01]\.\d{2}\b/.test(dictFlow.contText) && /(Unknown|Learning|Known)/i.test(dictFlow.contText);
  reporter.check(
    'Dictionary Lookup (Shift+Hover), 0.xx Continuum Meter & Nested Monolingual Lookup (aligned, full controls)',
    dictFlow.popOpened && contBarOk && (!dictFlow.hasMono || (dictFlow.nestedOpened && dictFlow.nestedAligned && dictFlow.nestedBtnCount >= 4)),
    `word="${dictFlow.triedWord}", pop=${dictFlow.popOpened}, cont="${dictFlow.contText}", mono=${dictFlow.hasMono}, nested=${dictFlow.nestedOpened}, aligned=${dictFlow.nestedAligned}, btns(main=${dictFlow.mainBtnCount}, nested=${dictFlow.nestedBtnCount})`,
  );
  reporter.check(
    'Dictionary Stage Lookup holds frozen through incoming subtitles & compound pills never collide with Known',
    dictFlow.holdHeld && dictFlow.holdAnchorAttached && dictFlow.holdSnappedOnClose && dictFlow.compCount >= 2 && dictFlow.compDrilledWord === '取る' && dictFlow.compNoVocabCollision,
    `held=${dictFlow.holdHeld}, attached=${dictFlow.holdAnchorAttached}, snapped=${dictFlow.holdSnappedOnClose}, comps=${dictFlow.compCount}, drilled="${dictFlow.compDrilledWord}", noCollision=${dictFlow.compNoVocabCollision}`,
  );
  reporter.check(
    'Phase C Direct-to-Define: arbitrary character selection + Shift opens #dict-pop cleanly',
    dictFlow.selPopOpened && dictFlow.selHasChip && dictFlow.selHasDefOrGrammar,
    `sel="${dictFlow.selTextPicked}", pop=${dictFlow.selPopOpened}, chip=${dictFlow.selHasChip}, resolved=${dictFlow.selHasDefOrGrammar}`,
  );

  // 6. ImmersionTube (/youtube) shelves, chevron & search/PFP non-overlap
  const tYt0 = performance.now();
  await cdp.gotoView('yt');
  await cdp.waitFor(`document.querySelectorAll('#v-yt .yt-card, #yt-home-shelves > div').length > 0`, 8000);
  const ytMs = +(performance.now() - tYt0).toFixed(1);
  const ytLayout = await cdp.eval(`(() => {
    const cards = document.querySelectorAll('#v-yt .yt-card, #v-yt .yt-home-card').length;
    const hero = !!document.querySelector('#v-yt .hero-play-btn, #v-yt [data-yt-home-open]');
    const search = document.querySelector('#v-yt input[type="search"], #yt-search-in, #yt-q')?.getBoundingClientRect();
    const pfp = document.querySelector('#yt-oauth-pfp-btn, #yt-acct-btn')?.getBoundingClientRect();
    let noOverlap = true;
    if (search && pfp && search.width > 0 && pfp.width > 0) {
      noOverlap = search.right <= pfp.left + 2 || pfp.right <= search.left + 2;
    }
    const leftHidden = [...document.querySelectorAll('#v-yt .yt-shelf-prev, #v-yt [data-can-left]')].every(el => {
      if (el.hasAttribute('data-can-left')) return el.getAttribute('data-can-left') === '0' || el.scrollLeft > 0;
      return true;
    });
    return { cards, hero, noOverlap, leftHidden };
  })()`);
  reporter.check(
    'ImmersionTube renders Hero + shelves fast (< 2500ms) with clean header spacing',
    ytMs < 2500 && ytLayout.hero && ytLayout.noOverlap && ytLayout.leftHidden,
    `${ytMs}ms, hero=${ytLayout.hero}, cards=${ytLayout.cards}, noOverlap=${ytLayout.noOverlap}`,
  );

  // 7. Engine / Seeder Mission Control: media-type tags (no C##), no 4-core split on click
  await cdp.eval(`(async () => {
    window._sangoEnginePin = ${JSON.stringify(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(cdp.baseUrl).hostname) ? process.env.SANGO_TEST_ENGINE_PIN || '' : '')};
    if (typeof engineUnlocked !== 'undefined') engineUnlocked = true;
    setTab('seed');
    document.getElementById('engine-ide-engine')?.click();
    if (typeof renderSeedView === 'function') renderSeedView();
  })()`);
  await cdp.waitFor(`document.querySelectorAll('#v-seed .cpu-core:not(.cpu-core-add)').length > 0`, 6000);
  const engCheck = await cdp.eval(`(async () => {
    const cores = [...document.querySelectorAll('#v-seed .cpu-core:not(.cpu-core-add)')];
    const hasCNum = cores.some(c => /\bC\d{2}\b/.test(c.textContent || ''));
    const hasMtag = cores.length > 0 && cores.every(c => !!c.querySelector('.cpu-core-mtag'));
    let splitIntoFour = false;
    if (cores[0]) {
      cores[0].click();
      await new Promise(r => setTimeout(r, 200));
      splitIntoFour = document.querySelectorAll('#v-seed .cpu-core-quad, #v-seed .cpu-quad-grid').length > 0;
    }
    const pinModalLeaked = (() => {
      const m = document.getElementById('acct-modal');
      return !!m && !m.hidden && getComputedStyle(m).display !== 'none';
    })();
    const filterTabs = [...document.querySelectorAll('#engine-core-filters .lg-tab')].map(b => b.dataset.coreFilter);
    const hasModSel = !!document.getElementById('engine-modality-filter');
    const hasTermStatus = !!document.getElementById('engine-term-status');
    const diagHints = document.querySelectorAll('#v-seed .cli-diag-hint').length;
    return { coreCount: cores.length, hasCNum, hasMtag, splitIntoFour, pinModalLeaked, filterTabs, hasModSel, hasTermStatus, diagHints };
  })()`);
  const tabsOk = JSON.stringify(engCheck.filterTabs) === JSON.stringify(['all', 'active', 'attention']);
  reporter.check(
    'Engine Mission Control: simplified tabs, terminal feedback, gtg cores & terse chrome',
    engCheck.coreCount > 0 && !engCheck.hasCNum && engCheck.hasMtag && !engCheck.splitIntoFour && !engCheck.pinModalLeaked && tabsOk && engCheck.hasModSel && engCheck.hasTermStatus && engCheck.diagHints === 0,
    `cores=${engCheck.coreCount}, tabs=[${(engCheck.filterTabs || []).join(',')}], modSel=${engCheck.hasModSel}, termBar=${engCheck.hasTermStatus}, hints=${engCheck.diagHints}`,
  );

  // 7b. Forge 1:1 Frontier IDE (3-column Sessions | 1:1 Stream + Model Picker | Workbench Review/Swarm/Tasks/Graph)
  const cliBottomOk = await cdp.eval(`(() => {
    const el = document.getElementById('seed-list');
    if (!el) return false;
    return el.scrollHeight <= el.clientHeight + 4 || (el.scrollHeight - el.scrollTop - el.clientHeight) <= 48;
  })()`);
  const wbPageOverY = await cdp.eval(`document.documentElement.scrollHeight - window.innerHeight`);
  await cdp.eval(`document.getElementById('engine-ide-forge')?.click()`);
  await cdp.waitFor(`!document.getElementById('engine-forge-view')?.hidden && !!document.getElementById('forge-model-sel') && !!document.getElementById('forge-thread-stream')`, 6000);
  await cdp.eval(`document.getElementById('forge-wbt-graph')?.click()`);
  await cdp.waitFor(`!document.getElementById('forge-atlas-pane')?.hidden && document.querySelectorAll('#forge-ast-svg .ef-ast-node').length >= 15`, 6000);
  const astNodesCount = await cdp.eval(`document.querySelectorAll('#forge-ast-svg .ef-ast-node').length`);
  await cdp.eval(`document.getElementById('forge-gmode-atlas')?.click()`);
  await cdp.waitFor(`!document.getElementById('engine-atlas-view')?.hidden && document.querySelectorAll('#engine-atlas-svg .bp-node').length >= 12`, 6000);
  const atlasUi = await cdp.eval(`(async () => {
    const ideTabs = document.querySelectorAll('#engine-ide-bar [data-ide-view]').length;
    const wbHidden = !!document.getElementById('engine-workbench')?.hidden;
    const wbTabCount = document.querySelectorAll('#forge-wb-tabs [data-wb-tab]').length;
    const hasSessions = !!document.getElementById('forge-sessions-list');
    const hasThread = !!document.getElementById('forge-thread-stream');
    const hasModelPicker = !!document.getElementById('forge-model-sel');
    const hasLiveLayer = !!document.getElementById('ea-live-layer');
    // Ratchet: focusing the Forge composer textarea MUST NEVER show a green outline!
    const inp = document.getElementById('forge-cmd-inp');
    if (inp) inp.focus();
    const inpOutline = inp ? getComputedStyle(inp).outlineStyle : 'none';
    const noGreenOutline = inpOutline === 'none';
    const svg = document.getElementById('engine-atlas-svg');
    const l1Nodes = svg ? svg.querySelectorAll('.bp-node').length : 0;
    const l1Edges = svg ? svg.querySelectorAll('.bp-edge').length : 0;
    const l1FeatCircles = svg ? svg.querySelectorAll('.bp-feat circle').length : 0;
    const macDotsInFiles = svg ? svg.querySelectorAll('.ea-wafer circle').length : 99;
    const hasCloudflare = !!svg?.querySelector('#ea-cloudflare-island');
    const overflowL1 = document.documentElement.scrollWidth - window.innerWidth;
    const pageOverYL1 = document.documentElement.scrollHeight - window.innerHeight;
    // Ratchet: verify bottom Biome title never overlaps top Biome circle!
    const topRing = svg?.querySelector('.ea-biome-ring[data-l1="biome_jp"]');
    const botLabel = svg?.querySelector('.ea-biome-title[data-biome-label="biome_3d"]');
    const topBottomY = topRing ? (Number(topRing.getAttribute('cy')) + Number(topRing.getAttribute('r'))) : 0;
    const botLabelY = botLabel ? Number(botLabel.getAttribute('y')) : 9999;
    const biomeGapPx = Math.round(botLabelY - topBottomY);
    // Zoom into Dictionary -> click real source code square -> verify live source lines load!
    if (typeof eaFocusTarget === 'function') eaFocusTarget('util_dict');
    await new Promise(r => setTimeout(r, 420));
    const crumbBtns = document.querySelectorAll('#engine-atlas-crumb .ea-crumb-btn').length;
    const backVisible = !document.getElementById('engine-atlas-back')?.hidden;
    const firstFileId = svg?.querySelector('[data-zoom-target^="file::util_dict::"]')?.dataset.zoomTarget || '';
    if (firstFileId && typeof eaFocusTarget === 'function') eaFocusTarget(firstFileId);
    await new Promise(r => setTimeout(r, 520));
    const lensOpen = !document.getElementById('engine-atlas-code-lens')?.hidden;
    const codeRows = document.querySelectorAll('#engine-atlas-code-body .ea-code-row').length;
    const pageOverYCode = document.documentElement.scrollHeight - window.innerHeight;
    document.getElementById('engine-atlas-code-close')?.click();
    await new Promise(r => setTimeout(r, 140));
    document.getElementById('forge-wbt-review')?.click();
    document.getElementById('engine-ide-engine')?.click();
    await new Promise(r => setTimeout(r, 120));
    const closedCleanly = !!document.getElementById('engine-forge-view')?.hidden && !document.getElementById('engine-workbench')?.hidden;
    if (typeof engineUnlocked !== 'undefined') engineUnlocked = false;
    window._sangoEnginePin = '';
    return { ideTabs, wbHidden, wbTabCount, hasSessions, hasThread, hasModelPicker, hasLiveLayer, noGreenOutline, l1Nodes, l1Edges, l1FeatCircles, macDotsInFiles, hasCloudflare, biomeGapPx, overflowL1, pageOverYL1, pageOverYCode, crumbBtns, backVisible, lensOpen, codeRows, closedCleanly };
  })()`);
  reporter.check(
    'Forge 1:1 Frontier IDE + Workbench (Sessions, Model Picker, 0 green focus ring, Graph Atlas & source viewer)',
    cliBottomOk && wbPageOverY <= 2 && atlasUi.ideTabs === 2 && atlasUi.wbTabCount === 4 && atlasUi.hasSessions && atlasUi.hasThread && atlasUi.hasModelPicker && atlasUi.noGreenOutline && atlasUi.hasLiveLayer && atlasUi.pageOverYL1 <= 2 && atlasUi.pageOverYCode <= 2 && atlasUi.wbHidden && atlasUi.hasCloudflare && atlasUi.l1Nodes >= 12 && atlasUi.l1Edges >= 20 && atlasUi.l1FeatCircles >= 25 && atlasUi.macDotsInFiles === 0 && atlasUi.biomeGapPx >= 36 && atlasUi.crumbBtns >= 1 && atlasUi.backVisible && atlasUi.lensOpen && atlasUi.codeRows >= 50 && atlasUi.closedCleanly && atlasUi.overflowL1 <= 2,
    `ideTabs=${atlasUi.ideTabs}, wbTabs=${atlasUi.wbTabCount}, modelPicker=${atlasUi.hasModelPicker}, noGreenOutline=${atlasUi.noGreenOutline}, liveLayer=${atlasUi.hasLiveLayer}, cf=${atlasUi.hasCloudflare}, biomeGap=${atlasUi.biomeGapPx}px, codeRows=${atlasUi.codeRows}, overY=(${wbPageOverY},${atlasUi.pageOverYL1},${atlasUi.pageOverYCode})`,
  );

  // 7c. Native Liquid Glass Watch Party Pill & Popover (Zero legacy orbit rings or SVG tethers!)
  await cdp.gotoView('anime', null);
  const partyUi = await cdp.eval(`(async () => {
    const hadOldOrbit = !!document.getElementById('nav-party-node') || !!document.getElementById('nav-peer-orbit-pop') || !!document.getElementById('sango-orbit-tether');
    const prevActive = watchParty.active;
    const prevPeers = watchParty.peers;
    watchParty.active = true;
    watchParty.isHost = true;
    watchParty.syncLocked = true;
    watchParty.peers = [{ account_id: 'demo-peer', display_name: 'Sora', avatar_color: '#6366F1', active_tab: 'subs', time_secs: 42 }];
    renderNavPartyNode();
    const pill = document.getElementById('nav-party-pill');
    const pillVisible = !!pill && !pill.hidden;
    if (pill) pill.click();
    await new Promise(r => setTimeout(r, 120));
    const pop = document.getElementById('party-pop');
    const popVisible = !!pop && !pop.hidden && pop.querySelectorAll('.party-roster-row').length >= 2;
    const popRect = pop ? pop.getBoundingClientRect() : null;
    const inViewport = !!popRect && popRect.left >= 0 && popRect.right <= window.innerWidth && popRect.top >= 0 && popRect.bottom <= window.innerHeight;
    const hasTether = !!document.getElementById('sango-orbit-tether');
    watchParty.active = prevActive;
    watchParty.peers = prevPeers;
    renderNavPartyNode();
    return { hadOldOrbit, pillVisible, popVisible, inViewport, hasTether };
  })()`);
  reporter.check(
    'Watch Party native liquid-glass rail pill & popover (0 legacy orbit rings / SVG tethers)',
    !partyUi.hadOldOrbit && partyUi.pillVisible && partyUi.popVisible && partyUi.inViewport && !partyUi.hasTether,
    `pill=${partyUi.pillVisible}, pop=${partyUi.popVisible}, inViewport=${partyUi.inViewport}, tether=${partyUi.hasTether}`,
  );

  // 8. DMs & Cards Studio (native highlighted .is-autopilot queue rows + #nav-autopilot-btn + daily cap in Card Settings)
  await cdp.gotoView('cards');
  await cdp.waitFor(`typeof autopilotState !== 'undefined' && autopilotState.loaded`, 6000);
  await sleep(250);
  const cardsAutopilot = await cdp.eval(`(() => {
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const oldStrip = document.getElementById('cs-ap-strip');
    const oldMonsters = document.querySelectorAll('#cs-rail-list .cs-ap-card').length;
    const navBtn = document.getElementById('nav-autopilot-btn');
    const navBtnRect = navBtn ? navBtn.getBoundingClientRect() : null;
    const navBtnOk = !!navBtn && !navBtn.hidden && !!navBtnRect && navBtnRect.width >= 28 && navBtnRect.height >= 28;
    const budgetText = (document.getElementById('cs-ap-budget')?.textContent || '').trim();
    const capInp = document.getElementById('cs-ap-cap-inp');
    const capDec = !!document.getElementById('cs-ap-cap-dec');
    const capInc = !!document.getElementById('cs-ap-cap-inc');
    const capVal = capInp ? Number(capInp.value) : -1;
    const apRows = [...document.querySelectorAll('#cs-rail-list .cs-deck-item.is-autopilot')];
    const apActionsOk = apRows.every(c => !!c.querySelector('[data-ap-mine]') && !!c.querySelector('[data-ap-dismiss]'));
    const candCount = (typeof autopilotState !== 'undefined' && Array.isArray(autopilotState.candidates)) ? autopilotState.candidates.length : 0;
    const hasTelemetryPush = typeof window.__sangoPushAttention === 'function';
    const hasAutopilotLoader = typeof loadAutopilotQueue === 'function';
    const hasSetProb = typeof setWordContinuumProb === 'function';
    return {
      overflow, hasOldStrip: !!oldStrip, oldMonsters, navBtnOk, budgetText, capVal, capDec, capInc,
      candCount, renderedRows: apRows.length, apActionsOk,
      hasTelemetryPush, hasAutopilotLoader, hasSetProb,
    };
  })()`);
  await cdp.gotoView('profile', 'dms');
  const dmsOk = await cdp.eval(`!!document.getElementById('dm-msgs') && !!document.getElementById('dm-stage-hd') && (document.documentElement.scrollWidth - window.innerWidth) <= 2`);
  reporter.check(
    'Anki Cards Studio (native .is-autopilot rows + #nav-autopilot-btn + Card Settings cap) & DMs (0 overflow)',
    cardsAutopilot.overflow <= 2 && dmsOk &&
    !cardsAutopilot.hasOldStrip && cardsAutopilot.oldMonsters === 0 &&
    cardsAutopilot.navBtnOk && cardsAutopilot.capDec && cardsAutopilot.capInc &&
    cardsAutopilot.capVal >= 0 && cardsAutopilot.capVal <= 50 &&
    cardsAutopilot.hasTelemetryPush && cardsAutopilot.hasAutopilotLoader && cardsAutopilot.hasSetProb &&
    (cardsAutopilot.candCount === 0 || (cardsAutopilot.renderedRows === cardsAutopilot.candCount && cardsAutopilot.apActionsOk)),
    `cardsOverflow=${cardsAutopilot.overflow}px, navBtn=${cardsAutopilot.navBtnOk}, cap=${cardsAutopilot.capVal} (${cardsAutopilot.budgetText}), apRows=${cardsAutopilot.renderedRows}/${cardsAutopilot.candCount}, setProb=${cardsAutopilot.hasSetProb}, dmsOk=${dmsOk}`,
  );

  // 8b. 3-Way Liquid Glass Toggle Pill (Anime | YT | Anki) & sango2anki Native Reviewer
  await cdp.gotoView('anime', null);
  await sleep(250);
  const pillBefore = await cdp.eval(`(() => {
    const p = document.querySelector('#v-anime .watch-hub-pills');
    const r = p ? p.getBoundingClientRect() : null;
    const btns = [...document.querySelectorAll('#v-anime .watch-hub-pills [data-watch-hub]')].map(b => b.dataset.watchHub);
    return { btns, x: r ? Math.round(r.x) : -1, y: r ? Math.round(r.y) : -1 };
  })()`);
  await cdp.eval(`document.getElementById('anime-to-anki-btn')?.click()`);
  await cdp.waitFor(`!document.getElementById('v-anki').hidden && document.querySelector('#s2a-decks-stage').children.length > 0`, 6000);
  await sleep(300);
  const ankiHub = await cdp.eval(`(() => {
    const p = document.querySelector('#v-anki .watch-hub-pills');
    const r = p ? p.getBoundingClientRect() : null;
    const deckRows = document.querySelectorAll('#s2a-deck-rows .s2a-deck-row').length;
    const hasConnectCard = !!document.querySelector('.s2a-connect-card');
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    return {
      visible: !document.getElementById('v-anki').hidden,
      x: r ? Math.round(r.x) : -1,
      y: r ? Math.round(r.y) : -1,
      connected: typeof s2aState !== 'undefined' && !!s2aState.connected,
      deckRows,
      hasConnectCard,
      overflow,
    };
  })()`);
  const pillDrift = Math.max(Math.abs(ankiHub.x - pillBefore.x), Math.abs(ankiHub.y - pillBefore.y));
  reporter.check(
    'Liquid glass 3-way pill (Anime | YT | Anki) switches to sango2anki hub with <= 2px drift & 0 overflow',
    pillBefore.btns.join(',') === 'anime,yt,anki' && ankiHub.visible && pillDrift <= 2 &&
    ankiHub.overflow <= 2 && (ankiHub.connected ? ankiHub.deckRows >= 1 : ankiHub.hasConnectCard),
    `pills=[${pillBefore.btns.join(',')}], drift=${pillDrift}px, connected=${ankiHub.connected}, decks=${ankiHub.deckRows}, overflow=${ankiHub.overflow}px`,
  );

  // 8b. Platform-wide adjustable fault-line splitters (/sweep pane-splitters + /fix compact-viewport ratchet)
  const faultSweep = await cdp.eval(`(async () => {
    const ids = ['local-v-splitter', 'local-h-splitter', 'yt-v-splitter', 'yt-h-splitter', 'books-v-splitter', 'cards-v-splitter', 'forge-v-splitter'];
    const present = ids.filter(id => !!document.getElementById(id));
    const appBound = ['books-v-splitter', 'cards-v-splitter', 'forge-v-splitter']
      .filter(id => !!document.getElementById(id)?.dataset?.flBound);
    // Exercise live rendered width on Grammar Dict rail inside a compact 720px tile (561..960px container query!)
    let resizedOk = false;
    let renderedW = 0;
    const vBooks = document.getElementById('v-books');
    const rail = document.querySelector('#v-books .books-left-rail');
    if (typeof setTab === 'function') setTab('books');
    if (typeof setDictStudioMode === 'function') setDictStudioMode('grammar');
    await new Promise(r => setTimeout(r, 250));
    const prevWStyle = vBooks ? vBooks.style.width : '';
    if (vBooks && vBooks.classList.contains('sangos-tile')) vBooks.style.width = '720px';
    if (typeof syncAppFaultLineState === 'function' && rail) {
      syncAppFaultLineState('books-rail', { size: 312, locked: null }, false);
      await new Promise(r => requestAnimationFrame(r));
      const w1 = document.getElementById('books-unified-shell')?.style.getPropertyValue('--books-rail-w');
      renderedW = Math.round(rail.getBoundingClientRect().width);
      syncAppFaultLineState('books-rail', { size: null, locked: null }, false);
      const w2 = document.getElementById('books-unified-shell')?.style.getPropertyValue('--books-rail-w');
      resizedOk = (w1 === '312px' && !w2 && Math.abs(renderedW - 312) <= 4);
    }
    if (vBooks && vBooks.classList.contains('sangos-tile')) vBooks.style.width = prevWStyle;
    return { presentCount: present.length, expected: ids.length, appBoundCount: appBound.length, resizedOk, renderedW };
  })()`);
  reporter.check(
    'Platform-wide adjustable fault-line splitters bound & actually resize rendered Grammar Dict rail in compact tiles',
    faultSweep.presentCount === faultSweep.expected && faultSweep.appBoundCount === 3 && faultSweep.resizedOk,
    `splitters=${faultSweep.presentCount}/${faultSweep.expected}, appBound=${faultSweep.appBoundCount}/3, renderedW=${faultSweep.renderedW}px, liveResize=${faultSweep.resizedOk}`,
  );

  // 8c. Grammar Dict zero-jitter instant click & Known spine relocation ratchet (/fix)
  const grammarRatchet = await cdp.eval(`(async () => {
    if (typeof setTab === 'function') setTab('books');
    if (typeof setDictStudioMode === 'function') setDictStudioMode('grammar');
    if (typeof dgSetViewMode === 'function') dgSetViewMode('notes');
    for (let i = 0; i < 20; i++) {
      if (document.querySelectorAll('#dg-spine-list .dg-spine-row').length >= 6) break;
      await new Promise(r => setTimeout(r, 150));
    }
    const listEl = document.getElementById('dg-spine-list');
    const rows = [...document.querySelectorAll('#dg-spine-list .dg-spine-row')];
    if (!listEl || rows.length < 4) return { ready: false, count: rows.length };

    // 1. Click a visible row inside #dg-spine-list -> instant focus lock (zero smooth-scroll hijack, zero spine scroll jitter!)
    const listRect = listEl.getBoundingClientRect();
    const visibleRows = rows.filter(r => {
      const rr = r.getBoundingClientRect();
      return rr.top >= listRect.top + 8 && rr.bottom <= listRect.bottom - 8 && !r.classList.contains('is-focus');
    });
    const targetRow = visibleRows[1] || visibleRows[0] || rows[1];
    const clickId = targetRow.dataset.dgSpineRow;
    const scrollBefore = listEl.scrollTop;
    targetRow.querySelector('.dg-spine-item')?.click();
    await new Promise(r => setTimeout(r, 380));
    const focusLocked = (typeof dgFocusedId !== 'undefined' && dgFocusedId === clickId);
    const scrollJitter = Math.abs(listEl.scrollTop - scrollBefore);

    // 2. Verify "Up next" rows are sorted descending by closeness to Known (continuum_prob)!
    const divBefore = listEl.querySelector('.dg-spine-divider:not(.is-ign)');
    const upRows = rows.filter(r => !r.classList.contains('is-settled') && !r.classList.contains('is-ignored'));
    let upNextSortedByCloseness = true;
    for (let i = 1; i < upRows.length; i++) {
      const prevP = Number(upRows[i - 1].dataset.contProb || '0');
      const curP = Number(upRows[i].dataset.contProb || '0');
      const prevPri = (typeof dgSpine !== 'undefined' && dgSpine.find(s => s.id === upRows[i - 1].dataset.dgSpineRow)?.priority) ? 1 : 0;
      const curPri = (typeof dgSpine !== 'undefined' && dgSpine.find(s => s.id === upRows[i].dataset.dgSpineRow)?.priority) ? 1 : 0;
      if (prevPri === curPri && curP > prevP + 0.005) { upNextSortedByCloseness = false; break; }
    }

    // 3. Mark an unsettled token Known -> immediately moves ABOVE .dg-spine-divider ('Up next'), then restore!
    const upRow = upRows[0];
    let movedAbove = false;
    let movedBackBelow = false;
    if (upRow && typeof dgPersistGrammarState === 'function') {
      const gid = upRow.dataset.dgSpineRow;
      const origState = (typeof dgSpine !== 'undefined' && dgSpine.find(s => s.id === gid)?.state) || 'unseen';
      const origProb = Number(upRow.dataset.contProb || '0.08');
      await dgPersistGrammarState(gid, 'settled', false, 1.0);
      await new Promise(r => setTimeout(r, 120));
      const rowKnown = listEl.querySelector('.dg-spine-row[data-dg-spine-row="' + CSS.escape(gid) + '"]');
      const divNow = listEl.querySelector('.dg-spine-divider:not(.is-ign)');
      movedAbove = !!(rowKnown && rowKnown.classList.contains('is-settled') && (!divNow || !!(rowKnown.compareDocumentPosition(divNow) & Node.DOCUMENT_POSITION_FOLLOWING)));
      // Restore cleanly so live user state is untouched!
      await dgPersistGrammarState(gid, origState, false, origProb);
      await new Promise(r => setTimeout(r, 120));
      const rowRestored = listEl.querySelector('.dg-spine-row[data-dg-spine-row="' + CSS.escape(gid) + '"]');
      const divAfter = listEl.querySelector('.dg-spine-divider:not(.is-ign)');
      movedBackBelow = !!(rowRestored && !rowRestored.classList.contains('is-settled') && (!divAfter || !!(divAfter.compareDocumentPosition(rowRestored) & Node.DOCUMENT_POSITION_FOLLOWING)));
    }
    return { ready: true, clickId, focusLocked, scrollJitter, hadDivider: !!divBefore, upNextSortedByCloseness, movedAbove, movedBackBelow };
  })()`);
  reporter.check(
    'Grammar Dict: instant zero-jitter click, Up next sorted by closeness & Known relocates above Up next',
    grammarRatchet.ready && grammarRatchet.focusLocked && grammarRatchet.scrollJitter <= 2 && grammarRatchet.upNextSortedByCloseness && grammarRatchet.movedAbove && grammarRatchet.movedBackBelow,
    `focusLocked=${grammarRatchet.focusLocked}, jitter=${grammarRatchet.scrollJitter}px, closenessSorted=${grammarRatchet.upNextSortedByCloseness}, movedAbove=${grammarRatchet.movedAbove}, restoredBelow=${grammarRatchet.movedBackBelow}`,
  );

  // 9. Zero runtime JS exceptions, console errors, or unexpected 4xx/5xx API failures across all flows!
  reporter.check(
    'Zero uncaught JS exceptions across all E2E flows',
    cdp.jsExceptions.length === 0,
    cdp.jsExceptions.length ? cdp.jsExceptions.slice(0, 2).join(' | ') : '0 exceptions',
  );
  reporter.check(
    'Zero local HTTP 4xx/5xx API or asset failures across all E2E flows',
    cdp.networkFailures.length === 0,
    cdp.networkFailures.length
      ? cdp.networkFailures.slice(0, 3).map(f => `${f.status} ${f.url}`).join(' | ')
      : '0 failed local requests',
  );
  if (cdp.consoleErrors.length > 0) {
    reporter.warn('Browser console.error messages observed', cdp.consoleErrors.slice(0, 2).join(' | '));
  }

  reporter.endTier();
}
