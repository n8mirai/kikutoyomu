/* ================= MINGO ANKI CARD CREATION ENGINE + SUBTITLE STEPPER + EPISODE COMPREHENSION ================= */
let mingoCards = [];
let mingoCardsLoaded = false;
let mingoCardAudio = null;
let mingoCardPlayingId = null;
const epCompCache = new Map();       // animeId -> { vocabSig, episodes: { epId: { pct, known_tokens, total_tokens, unknown_unique } } }
const epCompInflight = new Set();

function epCompClass(pct) {
  if (pct >= 90) return 'hi';
  if (pct >= 75) return 'mid';
  return 'lo';
}

function renderEpCompInlineHtml(animeId, epId, isThumb) {
  const vocabSig = vocabStateSig();
  const entry = epCompCache.get(animeId);
  const st = (entry && entry.vocabSig === vocabSig && entry.episodes) ? entry.episodes[epId] : null;
  const cls = isThumb ? 'sub-ep-comp' : 'r-comp';
  if (!st || typeof st.pct !== 'number') {
    return `<span class="${cls}" data-ep-comp-badge="${esc(animeId)}|${esc(epId)}" hidden></span>`;
  }
  const m = computeBrainMeta(st.pct);
  const tier = epCompClass(st.pct);
  const title = `${m.mag.toFixed(1)} ${m.label} (Level ${m.lv}/9) · ${st.pct}% known · ${st.unknown_unique} unknown words`;
  return `<span class="${cls} ${tier}" data-ep-comp-badge="${esc(animeId)}|${esc(epId)}" style="color:${m.color}" title="${esc(title)}">${m.mag.toFixed(1)}</span>`;
}

function paintEpCompBadges(animeId, episodesMap) {
  if (!episodesMap) return;
  document.querySelectorAll(`[data-ep-comp-badge^="${CSS.escape(animeId + '|')}"]`).forEach(el => {
    const key = el.dataset.epCompBadge || '';
    const epId = key.slice(animeId.length + 1);
    const st = episodesMap[epId];
    if (!st || typeof st.pct !== 'number') {
      el.hidden = true;
      return;
    }
    const m = computeBrainMeta(st.pct);
    el.hidden = false;
    el.textContent = m.mag.toFixed(1);
    el.style.color = m.color;
    el.classList.remove('hi', 'mid', 'lo');
    el.classList.add(epCompClass(st.pct));
    el.title = `${m.mag.toFixed(1)} ${m.label} (Level ${m.lv}/9) · ${st.pct}% known · ${st.unknown_unique} unknown words`;
  });
  if (typeof brainMeterHtml === 'function') {
    document.querySelectorAll(`[data-ep-rail-comp^="${CSS.escape(animeId + '|')}"]`).forEach(slot => {
      const key = slot.dataset.epRailComp || '';
      const epId = key.slice(animeId.length + 1);
      const st = episodesMap[epId];
      if (!st || typeof st.pct !== 'number') {
        slot.hidden = true;
        return;
      }
      slot.hidden = false;
      slot.innerHTML = brainMeterHtml(st.pct, 'sm', {
        extraClass: 'yt-brain-badge',
        title: `${st.pct}% known · ${st.unknown_unique} unknown words`,
      });
    });
  }
}

async function ensureAnimeEpComprehension(animeId) {
  if (!animeId) return;
  const vocabSig = vocabStateSig();
  const cached = epCompCache.get(animeId);
  if (cached && cached.vocabSig === vocabSig) {
    paintEpCompBadges(animeId, cached.episodes);
    return;
  }
  const reqKey = `${animeId}|${vocabSig}`;
  if (epCompInflight.has(reqKey)) return;
  epCompInflight.add(reqKey);
  try {
    const res = await api(`/api/anime/${encodeURIComponent(animeId)}/episode-comprehension`);
    const eps = res.episodes || {};
    epCompCache.set(animeId, { vocabSig, episodes: eps });
    paintEpCompBadges(animeId, eps);
  } catch {}
  finally {
    epCompInflight.delete(reqKey);
  }
}

let lastSteppedCue = { isYt: false, idx: -1, atMs: 0 };

function isCueHiddenByAnnotPref(cues, idx, isYt) {
  if (!userPrefs || !userPrefs.hide_annotations) return false;
  const feedId = isYt ? 'yt-feed' : 'sub-feed';
  const row = document.getElementById(feedId)?.querySelector(`.sub-row[data-sub-idx="${idx}"]`);
  if (row) return row.classList.contains('is-annot-only');
  const c = cues[idx];
  if (!c) return false;
  if (Array.isArray(c.tokens) && c.tokens.length) {
    return c.tokens.every(t => !!t.annotation || /^\s*$/.test(t.surface || ''));
  }
  return false;
}

function stepSubtitleCue(delta, exactStep = false) {
  const isYt = curTab === 'yt-play' || (curTab !== 'subs' && activeMediaSource === 'yt' && ytCues.length > 0);
  const cues = isYt ? ytCues : subCues;
  if (!cues || !cues.length) {
    if (isYt) {
      ytAdapter.seek(Math.max(0, ytAdapter.getTime() + (delta < 0 ? -5 : 5)));
      syncYtCinemaBar();
    } else {
      safeSeekLocal(Math.max(0, audio.currentTime + (delta < 0 ? -5 : 5)));
      syncLocalCinemaBar();
    }
    return;
  }
  const offset = isYt ? ytOffset : subOffset;
  const nowT = (isYt ? ytAdapter.getTime() : audio.currentTime) + offset;
  const nowMs = Date.now();
  const isRapidStep = lastSteppedCue.isYt === isYt && lastSteppedCue.idx >= 0 && lastSteppedCue.idx < cues.length && (nowMs - lastSteppedCue.atMs) < 900;

  let curIdx = isRapidStep ? lastSteppedCue.idx : (isYt ? ytCueIdx : subCueIdx);
  if (curIdx < 0 || curIdx >= cues.length) {
    curIdx = -1;
    for (let i = 0; i < cues.length; i++) {
      if (nowT >= cues[i].start - 0.1) curIdx = i;
      else break;
    }
  }

  const findNextDistinct = (fromIdx, dir) => {
    const baseStart = (fromIdx >= 0 && fromIdx < cues.length) ? Number(cues[fromIdx].start) : null;
    let idx = fromIdx + dir;
    while (idx >= 0 && idx < cues.length) {
      const sameStart = baseStart !== null && Math.abs(Number(cues[idx].start) - baseStart) < 0.08;
      if (!sameStart && !isCueHiddenByAnnotPref(cues, idx, isYt)) return idx;
      idx += dir;
    }
    return dir < 0 ? 0 : (cues.length - 1);
  };

  let targetIdx;
  if (delta < 0) {
    if (curIdx <= 0) {
      targetIdx = 0;
    } else if (isRapidStep) {
      targetIdx = findNextDistinct(curIdx, -1);
    } else if (exactStep) {
      const curEnd = Number(cues[curIdx].end) || (cues[curIdx].start + 2.5);
      targetIdx = (nowT > curEnd + 0.45) ? curIdx : findNextDistinct(curIdx, -1);
    } else if (nowT - cues[curIdx].start > 1.25) {
      targetIdx = curIdx; // replay start of current cue cleanly
    } else {
      targetIdx = findNextDistinct(curIdx, -1);
    }
  } else {
    targetIdx = curIdx < 0 ? 0 : findNextDistinct(curIdx, 1);
  }

  const cue = cues[targetIdx];
  if (!cue) return;
  const dur = Math.max(0, (Number(cue.end) || (cue.start + 1)) - cue.start);
  const nudge = Math.min(0.02, Math.max(0.005, dur * 0.25));
  const seekSec = Math.max(0, cue.start - offset + nudge);
  lastSteppedCue = { isYt, idx: targetIdx, atMs: nowMs };
  closeDictPop(false);

  if (isYt) {
    ytAdapter.seek(seekSec);
    ytCueIdx = targetIdx;
    ytMaxSeen = targetIdx;
    syncYtSubtitles(true);
    ytCueIdx = targetIdx;
    syncYtCinemaBar();
    syncMiniPipSub(true);
  } else {
    safeSeekLocal(seekSec);
    subCueIdx = targetIdx;
    subMaxSeen = targetIdx;
    syncSubtitleToAudio(true);
    subCueIdx = targetIdx;
    syncLocalCinemaBar();
    syncMiniPipSub(false);
  }
  syncFullscreenOverlay();
}

function collectCueUnknownWords(cue) {
  if (!cue) return [];
  const puncRe = /^[\s\p{P}\p{S}「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`]+$/u;
  // Strictly unknown words ALWAYS come before already-learning words so mining a T2 sentence
  // with 1 learning + 1 unknown word targets the unknown word and marks it learning!
  const priUnknown = [];
  const restUnknown = [];
  const priLearning = [];
  const restLearning = [];
  const seen = new Set();
  const pushWord = (w, st) => {
    seen.add(w);
    const isPri = vocab.priority.has(w);
    if (st === 'unknown') {
      if (isPri) priUnknown.push(w);
      else restUnknown.push(w);
    } else if (st === 'learning') {
      if (isPri) priLearning.push(w);
      else restLearning.push(w);
    }
  };
  if (Array.isArray(cue.tokens) && cue.tokens.length) {
    for (const tk of cue.tokens) {
      const surf = (tk.surface || '').trim();
      const lemma = (tk.lemma || surf).trim();
      if (!lemma || surf === '\n' || tk.pos === '記号' || puncRe.test(surf) || tk.ignore || tk.annotation) continue;
      if (seen.has(lemma)) continue;
      const st = getWordStatus(lemma, !!tk.ignore);
      if (st === 'unknown' || st === 'learning') pushWord(lemma, st);
    }
  } else if (cue.text) {
    let annotDepth = 0;
    for (const seg of segmentJapanese(cue.text)) {
      const t = (seg.segment || '').trim();
      let isAnnot = annotDepth > 0;
      for (const ch of (seg.segment || '')) {
        if ('（([［《〔'.includes(ch)) { annotDepth++; isAnnot = true; }
        else if ('）)]］》〕'.includes(ch)) { isAnnot = true; if (annotDepth > 0) annotDepth--; }
        else if (annotDepth > 0) { isAnnot = true; }
      }
      if (isAnnot || !seg.isWordLike || !t || puncRe.test(t)) continue;
      if (seen.has(t)) continue;
      const autoIgn = /^[ぁ-んー]{1,2}$/.test(t);
      const st = getWordStatus(t, autoIgn);
      if (st === 'unknown' || st === 'learning') pushWord(t, st);
    }
  }
  return [...priUnknown, ...restUnknown, ...priLearning, ...restLearning].slice(0, 8);
}

function grabLiveVideoFrameDataUrl(cue, allowAnyTime = false) {
  try {
    if (activeMediaSource !== 'local' || localAudioOnly) return '';
    if (!audio || audio.readyState < 2 || !audio.videoWidth || !audio.videoHeight) return '';
    if (cue && !allowAnyTime) {
      const t = audio.currentTime + subOffset;
      if (t < cue.start - 1.5 || t > cue.end + 1.8) return '';
    }
    const maxW = 960;
    const scale = audio.videoWidth > maxW ? (maxW / audio.videoWidth) : 1;
    const w = Math.max(2, Math.round(audio.videoWidth * scale));
    const h = Math.max(2, Math.round(audio.videoHeight * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(audio, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.86);
  } catch {
    return '';
  }
}

function setMineBtnVisual(btn, phase) {
  if (!btn) return;
  if (phase === 'mining') {
    if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
    btn.classList.remove('mined');
    btn.classList.add('mining');
    return;
  }
  if (phase === 'mined') {
    btn.classList.remove('mining');
    btn.classList.add('mined');
    if (btn.classList.contains('vtag')) {
      btn.textContent = '✓ Saved';
    } else {
      btn.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
    }
    clearTimeout(btn._mineResetT);
    btn._mineResetT = setTimeout(() => {
      btn.classList.remove('mined');
      if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
    }, 2000);
    return;
  }
  btn.classList.remove('mining', 'mined');
  if (btn.dataset.origHtml) btn.innerHTML = btn.dataset.origHtml;
}

let selectedCardId = null;
let cardReturnTab = null;
let cardMiningCount = 0;
let cardSaveTimer = 0;
let cardPopulating = false;

function syncCardBackBtn() {
  const btn = $('#cs-back-btn');
  if (!btn) return;
  const hasYt = !!ytCurrentVideo;
  const hasLocal = !!currentTrack;
  const target = (cardReturnTab === 'yt-play' && hasYt) ? 'yt-play'
    : (cardReturnTab === 'subs' && hasLocal) ? 'subs'
    : (activeMediaSource === 'yt' && hasYt ? 'yt-play' : (hasLocal ? 'subs' : (hasYt ? 'yt-play' : null)));
  btn.hidden = !target;
  if (target) {
    btn.dataset.returnTo = target;
    btn.title = target === 'yt-play' ? 'Return to Video' : 'Return to Episode';
  }
}

async function returnFromCardStudio() {
  if (cardSaveTimer) await saveActiveCard(false);
  const target = $('#cs-back-btn')?.dataset.returnTo || cardReturnTab;
  if (target === 'yt-play' && ytCurrentVideo) {
    setTab('yt-play');
  } else if (target === 'subs' && currentTrack) {
    setTab('subs');
  } else if (target) {
    setTab(target);
  }
}

function setCardSaveStatus(text, cls = '') {
  const el = $('#cs-save-st');
  if (!el) return;
  el.textContent = text;
  el.className = 'cs-save-pill' + (cls ? ' ' + cls : '');
}

function syncCardMonoToggle() {
  const btn = $('#cs-mono-toggle');
  if (!btn) return;
  const md = typeof monoReadinessData !== 'undefined' ? monoReadinessData : null;
  const mode = (typeof getAnkiConfig === 'function' ? getAnkiConfig().mono_mode : null) || md?.mono_mode || 'auto';
  const isAuto = mode !== 'manual';
  btn.dataset.setMonoMode = isAuto ? 'manual' : 'auto';
  const aSpan = btn.querySelector('[data-mono-lbl="auto"]');
  const mSpan = btn.querySelector('[data-mono-lbl="manual"]');
  if (aSpan) aSpan.classList.toggle('on', isAuto);
  if (mSpan) mSpan.classList.toggle('on', !isAuto);
}

function parseCardSourceParts(card) {
  const raw = String(card?.source_title || '').trim();
  const parts = raw.split(/\s*·\s*/);
  const seriesName = (parts[0] || '').trim();
  const epPart = parts.slice(1).join(' · ').trim();
  let animeId = '';
  if (card?.source_kind === 'anime' && card?.source_id) {
    animeId = card.source_id;
  } else if (seriesName && Array.isArray(state?.library)) {
    const hit = state.library.find(a =>
      a.id === card?.source_id
      || (a.title || '').toLowerCase() === seriesName.toLowerCase()
    );
    if (hit) animeId = hit.id;
  }
  const isAnime = card?.source_kind === 'anime' || !!animeId;
  const logoId = animeId || (seriesName ? seriesName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : '');
  return { raw, seriesName, epPart, isAnime, logoId };
}

function buildAnimeLogoSlotHtml(card, mode = 'creator') {
  const { raw, seriesName, epPart, isAnime, logoId } = parseCardSourceParts(card);
  if (!raw && !logoId) return '';
  const isArt = mode === 'artifact';
  if (isAnime && logoId && seriesName) {
    const logoUrl = `/logo/${encodeURIComponent(logoId)}?title=${encodeURIComponent(seriesName)}`;
    const imgCls = isArt ? 'ca-logo-img' : 'cs-anime-logo';
    const epCls = isArt ? 'ca-logo-ep' : 'cs-anime-ep-tag';
    const fbCls = isArt ? 'ca-src' : 'cs-anime-logo-fallback';
    const wrapCls = isArt ? 'ca-logo-wrap' : '';
    const inner = `<img class="${imgCls}" src="${logoUrl}" alt="${esc(seriesName)}" onerror="this.hidden=true;const n=this.nextElementSibling;if(n)n.hidden=false;">`
      + `<span class="${fbCls}" hidden>${esc(raw || seriesName)}</span>`
      + (epPart ? `<span class="${epCls}">${esc(epPart)}</span>` : '');
    return isArt ? `<span class="${wrapCls}">${inner}</span>` : inner;
  }
  return isArt
    ? `<span class="ca-src">${esc(raw)}</span>`
    : `<span class="cs-anime-logo-fallback">${esc(raw)}</span>`;
}

function renderPitchSvgGraph(reading, pitchArr) {
  const kana = String(reading || '').trim();
  if (!kana) return `<span style="font-size:12px;color:var(--faint)">No pitch</span>`;
  const chars = [...kana];
  const morae = [];
  const smallSet = new Set(['ゃ','ゅ','ょ','ぁ','ぃ','ぅ','ぇ','ぉ','ゎ','ャ','ュ','ョ','ァ','ィ','ゥ','ェ','ォ','ヮ']);
  for (const ch of chars) {
    if (smallSet.has(ch) && morae.length) morae[morae.length - 1] += ch;
    else morae.push(ch);
  }
  const downstep = (pitchArr && pitchArr.length) ? parseInt(pitchArr[0], 10) : NaN;
  if (isNaN(downstep) || downstep < 0 || !morae.length) {
    return `<span class="jp" style="font-size:15px;color:var(--cool2);font-weight:600">${esc(kana)}</span>`;
  }
  // Compute high (1) / low (0) for each mora + following particle (ga)
  const n = morae.length;
  const levels = [];
  for (let i = 0; i < n; i++) {
    if (downstep === 0) levels.push(i === 0 ? 0 : 1);
    else if (downstep === 1) levels.push(i === 0 ? 1 : 0);
    else levels.push(i >= 1 && i < downstep ? 1 : 0);
  }
  // Particle dot level (shows Odaka drop vs Heiban flat!)
  const partHi = downstep === 0 ? 1 : 0;
  const stepX = 24;
  const padX = 14;
  const yHi = 10;
  const yLo = 26;
  const w = padX * 2 + n * stepX;
  const h = 44;
  const pts = levels.map((lv, i) => [padX + i * stepX, lv ? yHi : yLo]);
  const pPt = [padX + n * stepX, partHi ? yHi : yLo];
  const linePts = [...pts, pPt].map(([x, y]) => `${x},${y}`).join(' ');
  const dropIdx = downstep >= 1 && downstep <= n ? downstep - 1 : -1;
  const patternName = downstep === 0 ? '平板' : (downstep === 1 ? '頭高' : (downstep === n ? '尾高' : '中高'));
  const col = downstep === 0 ? '#60A5FA' : (downstep === 1 ? '#F472B6' : (downstep === n ? '#34D399' : '#FBBF24'));

  const dotsSvg = pts.map(([x, y], i) => {
    const isDrop = i === dropIdx;
    return `
      <circle cx="${x}" cy="${y}" r="${isDrop ? 4.4 : 3.6}" fill="${col}" stroke="var(--bg2)" stroke-width="1.5"/>
      ${isDrop ? `<circle cx="${x}" cy="${y}" r="6.8" fill="none" stroke="${col}" stroke-width="1.2" opacity=".55"/>` : ''}
      <text x="${x}" y="${h - 2}" text-anchor="middle" fill="var(--text)" font-size="11.5" font-family="var(--font-jp)" font-weight="600">${esc(morae[i])}</text>
    `;
  }).join('');
  const partSvg = `
    <circle cx="${pPt[0]}" cy="${pPt[1]}" r="3.1" fill="var(--bg2)" stroke="${col}" stroke-width="1.6"/>
    <text x="${pPt[0]}" y="${h - 2}" text-anchor="middle" fill="var(--faint)" font-size="9.5" font-family="var(--font-jp)">が</text>
  `;
  const svg = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-label="Tokyo pitch accent ${patternName} ${downstep}">
    <polyline points="${linePts}" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>
    ${dotsSvg}${partSvg}
  </svg>`;
  return `${svg}<span class="cs-pitch-badge" style="color:${col};border-color:${col}44;background:${col}18">[${downstep}] ${patternName}</span>`;
}

function updateCardPitchPreview() {
  const disp = $('#cs-word-display');
  if (!disp) return;
  const word = ($('#cs-word')?.value || '').trim();
  const reading = ($('#cs-reading')?.value || '').trim();
  const pitchArr = ($('#cs-pitch')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!word && !reading) {
    disp.innerHTML = `<span style="color:var(--faint);font-weight:600">Target word…</span>`;
    return;
  }
  const downstep = pitchArr.length ? parseInt(pitchArr[0], 10) : NaN;
  const kana = reading || word;
  const moraeCount = [...kana].filter(ch => !'ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ'.includes(ch)).length;
  let col = 'var(--cool2)';
  if (!isNaN(downstep)) {
    if (downstep === 0) col = '#60A5FA';
    else if (downstep === 1) col = '#FB7185';
    else if (downstep >= moraeCount) col = '#34D399';
    else col = '#FBBF24';
  }
  const numBadge = !isNaN(downstep)
    ? `<span class="cs-pitch-num" style="color:${col};background:${col}18;border:1px solid ${col}40">[${downstep}]</span>`
    : '';
  const hasKanji = hasKanjiChar(word);
  if (hasKanji && reading && reading !== word) {
    const rtPitch = !isNaN(downstep)
      ? `<span style="color:${col}">${renderPitchKanaHtml(reading, pitchArr)}</span>`
      : `<span style="color:var(--muted)">${esc(reading)}</span>`;
    disp.innerHTML = `<ruby>${esc(word)}<rt>${rtPitch}</rt></ruby>${numBadge}`;
  } else {
    const mainHtml = !isNaN(downstep)
      ? `<span style="color:${col}">${renderPitchKanaHtml(word || reading, pitchArr)}</span>`
      : esc(word || reading);
    disp.innerHTML = `${mainHtml}${numBadge}`;
  }
}

let csSentTokensCache = new Map();
let csSentFuriAll = localStorage.getItem('sango_card_furi_all') === '1';
let csSentTokenizeReq = 0;

async function renderCardSentenceFurigana(forceFetch = false) {
  const box = $('#cs-sent-ruby');
  if (!box) return;
  const sent = ($('#cs-sentence')?.value || '').trim();
  const targetWord = ($('#cs-word')?.value || '').trim();
  box.classList.toggle('show-all-furi', csSentFuriAll);
  if (!sent) {
    box.innerHTML = `<span style="color:var(--faint);font-size:14px">Click to write or edit sentence…</span>`;
    return;
  }
  let toks = csSentTokensCache.get(sent);
  if (!toks && (forceFetch || !csSentTokensCache.has(sent))) {
    const reqId = ++csSentTokenizeReq;
    // Immediate plain fallback while MeCab tokenizes (<2ms)
    box.innerHTML = esc(sent);
    try {
      const res = await api('/api/tokenize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: sent }),
      });
      toks = Array.isArray(res.tokens) ? res.tokens : [];
      csSentTokensCache.set(sent, toks);
      if (reqId !== csSentTokenizeReq) return;
    } catch {
      toks = [];
    }
  }
  if (!toks || !toks.length) {
    box.innerHTML = esc(sent);
    return;
  }
  const puncRe = /^[\s\p{P}\p{S}「」『』（）()【】\[\]〈〉《》〔〕｛｝{}。、・！？…―ー〜～.,!?:;"'`]+$/u;
  box.innerHTML = toks.map(tk => {
    const surf = tk.surface || '';
    const lemma = tk.lemma || surf;
    const reading = tk.reading || '';
    if (surf === '\n') return '<br>';
    const isAnnot = !!tk.annotation;
    if (tk.pos === '記号' || puncRe.test(surf)) {
      return `<span class="tok-punc${isAnnot ? ' tok-annot' : ''}">${esc(surf)}</span>`;
    }
    const autoIgn = !!tk.ignore || isAnnot;
    const st = isAnnot ? 'ignore' : getWordStatus(lemma, autoIgn);
    const isTarget = !isAnnot && targetWord && (surf === targetWord || lemma === targetWord || (targetWord.length >= 2 && surf.includes(targetWord)));
    const innerHtml = (!isAnnot && reading && hasKanjiChar(surf)) ? renderKanjiRubyHtml(surf, reading) : esc(surf);
    return `<span class="tok st-${st}${isAnnot ? ' tok-annot' : ''}${isTarget ? ' cs-hl-word' : ''}" data-word="${esc(lemma)}" data-surf="${esc(surf)}" data-pos="${esc(tk.pos || '')}" data-read="${esc(reading)}" data-autoign="${autoIgn ? '1' : '0'}" data-annot="${isAnnot ? '1' : '0'}">${innerHtml}</span>`;
  }).join('');
}

function createCardDefRowEl(def = {}) {
  const row = document.createElement('div');
  row.className = 'cs-def-row';
  const pitchStr = Array.isArray(def.pitch) ? def.pitch.join(', ') : String(def.pitch || '');
  const meaning = def.meaning || (Array.isArray(def.glosses) ? def.glosses.join('; ') : '');
  const isMono = !!def.is_monolingual;
  const monoPct = Number(def.mono_comp_pct || 0);
  const enFallback = (def.english_fallback || '').trim();
  const badgeText = isMono
    ? (monoPct > 0 ? `国語 ${monoPct}%` : '国語')
    : (def.pos || '');
  const langBtnLabel = isMono
    ? 'EN'
    : (monoPct > 0 ? `日本語 ${monoPct}%` : '日本語');
  row.dataset.jpCache = isMono ? meaning : '';
  row.innerHTML = `
    <input type="hidden" data-df="word" value="${esc(def.word || '')}">
    <input type="hidden" data-df="reading" value="${esc(def.reading || '')}">
    <input type="hidden" data-df="pitch" value="${esc(pitchStr)}">
    <input type="hidden" data-df="pos" value="${esc(def.pos || '')}">
    <input type="hidden" data-df="is_monolingual" value="${isMono ? '1' : '0'}">
    <input type="hidden" data-df="mono_comp_pct" value="${monoPct}">
    <input type="hidden" data-df="english_fallback" value="${esc(enFallback)}">
    <span class="cs-def-pos-tag${isMono ? ' mono' : ''}" title="${isMono ? 'Japanese monolingual definition (EN hidden in Anki)' : 'Part of speech'}">${esc(badgeText)}</span>
    <input data-df="meaning" class="${isMono ? 'jp' : ''}" type="text" placeholder="Definition / meaning…" value="${esc(meaning)}">
    <div class="cs-def-acts">
      <button type="button" class="cs-def-lang-btn${isMono ? ' en' : ''}" data-df-lang="1" title="${isMono ? 'Switch to English definition' : `Switch to Japanese definition (国語辞典${monoPct > 0 ? ` · ${monoPct}% understood` : ''})`}">${esc(langBtnLabel)}</button>
      <button type="button" class="cs-ic-btn" data-df-add="1" title="Add another meaning line" style="font-size:15px;font-weight:700">+</button>
      <button type="button" class="cs-ic-btn del" data-df-del="1" title="Remove definition">×</button>
    </div>`;
  return row;
}

// Silently hydrate monolingual comprehension % on the green tablet for any card whose def row lacks a cached %
async function hydrateCardMonoPcts() {
  const rows = $$('#cs-defs-list .cs-def-row');
  for (const row of rows) {
    const pctInp = row.querySelector('[data-df="mono_comp_pct"]');
    const curPct = parseInt(pctInp?.value || '0', 10) || 0;
    if (curPct > 0) continue;
    const w = (row.querySelector('[data-df="word"]')?.value || $('#cs-word')?.value || '').trim();
    if (!w) continue;
    try {
      const res = await api(`/api/dict?q=${encodeURIComponent(w)}&lemma=${encodeURIComponent(w)}`);
      if (!row.isConnected) return;
      const hit = (res.entries || []).find(e => typeof e.mono_comp_pct === 'number' && e.mono_defs && e.mono_defs.length);
      if (hit && hit.mono_comp_pct > 0) {
        const pct = hit.mono_comp_pct;
        if (pctInp) pctInp.value = String(pct);
        const isMono = row.querySelector('[data-df="is_monolingual"]')?.value === '1';
        if (isMono) {
          const posTag = row.querySelector('.cs-def-pos-tag');
          if (posTag) posTag.textContent = `国語 ${pct}%`;
        } else {
          const lb = row.querySelector('[data-df-lang]');
          if (lb) {
            lb.textContent = `日本語 ${pct}%`;
            lb.title = `Switch to Japanese definition (国語辞典 · ${pct}% understood)`;
          }
        }
      }
    } catch {}
  }
}

function collectEditorDefinitions() {
  const list = $('#cs-defs-list');
  if (!list) return [];
  const defs = [];
  list.querySelectorAll('.cs-def-row').forEach(row => {
    const word = (row.querySelector('[data-df="word"]')?.value || '').trim();
    const reading = (row.querySelector('[data-df="reading"]')?.value || '').trim();
    const pitch = (row.querySelector('[data-df="pitch"]')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
    const pos = (row.querySelector('[data-df="pos"]')?.value || '').trim();
    const meaning = (row.querySelector('[data-df="meaning"]')?.value || '').trim();
    const is_monolingual = row.querySelector('[data-df="is_monolingual"]')?.value === '1';
    const mono_comp_pct = parseInt(row.querySelector('[data-df="mono_comp_pct"]')?.value || '0', 10) || 0;
    const english_fallback = (row.querySelector('[data-df="english_fallback"]')?.value || '').trim();
    if (word || meaning) defs.push({ word, reading, pitch, pos, meaning, is_monolingual, mono_comp_pct, english_fallback });
  });
  return defs;
}

let csRailTab = 'queued';
function getQueuedCards() {
  return mingoCards.filter(c => !c.anki_synced);
}
function getCreatedCards() {
  return mingoCards.filter(c => !!c.anki_synced);
}

function getSelectedCard() {
  const queued = getQueuedCards();
  const created = getCreatedCards();
  if (selectedCardId) {
    const found = mingoCards.find(c => c.id === selectedCardId);
    if (found) return found;
  }
  const activePool = csRailTab === 'created' ? created : queued;
  if (activePool.length) {
    selectedCardId = activePool[0].id;
    return activePool[0];
  }
  if (queued.length) {
    selectedCardId = queued[0].id;
    return queued[0];
  }
  selectedCardId = null;
  return null;
}

function syncCardTypeToggles(card) {
  const cfg = getAnkiConfig();
  const mode = (card && (card.card_mode === 'audio' || card.card_mode === 'reading')) ? card.card_mode : (cfg.card_mode || 'reading');
  const scope = (card && (card.card_scope === 'vocab' || card.card_scope === 'sentence')) ? card.card_scope : (cfg.card_scope || 'sentence');
  $$('#cs-mode-toggle [data-cs-mode]').forEach(b => b.classList.toggle('on', b.dataset.csMode === mode));
  $$('#cs-scope-toggle [data-cs-scope]').forEach(b => b.classList.toggle('on', b.dataset.csScope === scope));
}

function populateCardEditor(card) {
  const form = $('#cs-form');
  const empty = $('#cs-empty-state');
  const delBtn = $('#cs-del-btn');
  const saveBtn = $('#cs-save-btn');
  if (!form || !empty) return;
  if (curTab === 'cards' && card && typeof syncRouteUrl === 'function') syncRouteUrl('replace');
  syncCardTypeToggles(card);
  if (!card) {
    form.hidden = true;
    empty.hidden = false;
    if (delBtn) delBtn.disabled = true;
    if (saveBtn) saveBtn.disabled = true;
    setCardSaveStatus('');
    return;
  }
  cardPopulating = true;
  form.hidden = false;
  empty.hidden = true;
  if (delBtn) delBtn.disabled = false;
  if (saveBtn) saveBtn.disabled = false;

  if (typeof syncCardAnkiButtons === 'function') syncCardAnkiButtons(card);
  $('#cs-word').value = card.target_word || '';
  $('#cs-reading').value = card.target_reading || '';
  const pitchArr = Array.isArray(card.target_pitch) ? card.target_pitch : String(card.target_pitch || '').split(',').map(s => s.trim()).filter(Boolean);
  $('#cs-pitch').value = pitchArr.join(', ');
  $('#cs-sentence').value = card.sentence || '';
  if ($('#cs-translation')) $('#cs-translation').value = card.sentence_translation || '';
  const transWrap = $('#cs-trans-wrap');
  if (transWrap) {
    const wantT = typeof getAnkiConfig === 'function' && !!getAnkiConfig().include_translation;
    transWrap.classList.toggle('has-val', !!(card.sentence_translation && card.sentence_translation.trim()));
    transWrap.hidden = !wantT && !(card.sentence_translation && card.sentence_translation.trim());
  }
  $('#cs-source').value = card.source_title || '';
  $('#cs-notes').value = card.notes || '';

  // Pure CSS zoom-and-fade Card Artifact backdrop inside Card Creator (uses crisp original 16:9 screenshot — zero AI streaks!)
  const artBg = $('#cs-art-bg');
  const artBgImg = $('#cs-art-bg-img');
  const artTopImg = $('#cs-art-top-img');
  const hasAnyImg = !!(card.image_url && card.image_url.trim());
  if (artBg && artBgImg) {
    if (hasAnyImg) {
      artBgImg.className = 'cs-art-bleed';
      artBgImg.style.display = '';
      artBgImg.src = card.image_url;
      if (artTopImg) {
        artTopImg.style.display = '';
        artTopImg.src = card.image_url;
        artTopImg.hidden = false;
      }
      artBg.hidden = false;
      form.classList.add('has-art');
    } else {
      artBgImg.removeAttribute('src');
      if (artTopImg) { artTopImg.hidden = true; artTopImg.removeAttribute('src'); }
      artBg.hidden = true;
      form.classList.remove('has-art');
    }
  }

  // Keep #cs-shot-img hidden when full-bleed #cs-art-bg is rendering so there is NEVER a doubled image or horizontal seam!
  const shotBox = $('#cs-shot-box');
  const img = $('#cs-shot-img');
  const imgEmpty = $('#cs-shot-empty');
  const clrImg = $('#cs-clr-img');
  if (hasAnyImg) {
    img.removeAttribute('src');
    img.hidden = true;
    imgEmpty.hidden = true;
    if (clrImg) clrImg.hidden = false;
    if (shotBox) shotBox.classList.remove('empty');
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    imgEmpty.hidden = false;
    if (clrImg) clrImg.hidden = true;
    if (shotBox) shotBox.classList.add('empty');
  }

  // Sentence audio play-only Liquid Glass circle contained inside Target Sentence box
  const playBtn = $('#cs-aud-play');
  const isPlaying = mingoCardPlayingId === card.id && mingoCardAudio && !mingoCardAudio.paused;
  if (playBtn) {
    const ic = playBtn.querySelector('.cs-play-ic');
    const prog = playBtn.querySelector('.cs-ring-prog');
    if (card.audio_url) {
      playBtn.disabled = false;
      playBtn.classList.toggle('playing', isPlaying);
      if (ic) ic.innerHTML = isPlaying ? IC_PAUSE : IC_PLAY;
      else playBtn.innerHTML = isPlaying ? IC_PAUSE : IC_PLAY;
      if (prog && !isPlaying) prog.style.strokeDashoffset = '122.52';
      const span = (card.end_secs > card.start_secs) ? ` (${(card.end_secs - card.start_secs).toFixed(1)}s)` : '';
      playBtn.title = `Play sentence audio${span}`;
    } else {
      playBtn.disabled = true;
      playBtn.classList.remove('playing');
      if (ic) ic.innerHTML = IC_PLAY;
      else playBtn.innerHTML = IC_PLAY;
      if (prog) prog.style.strokeDashoffset = '122.52';
      playBtn.title = 'No sentence audio';
    }
  }
  const logoWrap = $('#cs-anime-logo-wrap');
  if (logoWrap) logoWrap.innerHTML = buildAnimeLogoSlotHtml(card, 'creator');
  syncCardMonoToggle();

  // Definitions list
  const defsList = $('#cs-defs-list');
  defsList.innerHTML = '';
  const defs = Array.isArray(card.definitions) ? card.definitions : [];
  if (defs.length) {
    defs.forEach(d => defsList.appendChild(createCardDefRowEl(d)));
  } else {
    defsList.appendChild(createCardDefRowEl({ word: card.target_word || '', reading: card.target_reading || '', pitch: pitchArr, pos: '', meaning: '' }));
  }

  if ($('#cs-sentence')) $('#cs-sentence').hidden = true;
  if ($('#cs-sent-ruby')) $('#cs-sent-ruby').hidden = false;
  if ($('#cs-word-meta-row')) $('#cs-word-meta-row').hidden = true;
  updateCardPitchPreview();
  renderCardSentenceFurigana(true);
  hydrateCardMonoPcts();
  setCardSaveStatus('Saved', 'ok');
  cardPopulating = false;
}

let lastCardsBadgeCount = -1;
let cardsBadgePopTimer = 0;
function syncCardsNavBadge(pop = false) {
  const b = $('#cs-nav-badge');
  if (!b) return;
  const n = getQueuedCards().length;
  // Never show or bounce the unread queue badge while the user is actively inside Card Creator!
  if (curTab === 'cards' || n <= 0) {
    b.hidden = true;
    b.classList.remove('pop');
    lastCardsBadgeCount = n;
    return;
  }
  const txt = n > 99 ? '99+' : String(n);
  if (b.textContent !== txt) b.textContent = txt;
  b.hidden = false;
  if (pop && n > lastCardsBadgeCount) {
    clearTimeout(cardsBadgePopTimer);
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
    cardsBadgePopTimer = setTimeout(() => b.classList.remove('pop'), 460);
  }
  lastCardsBadgeCount = n;
}

function renderCardDeckRail() {
  const list = $('#cs-rail-list');
  const cnt = $('#cs-count');
  syncCardsNavBadge(false);
  if (!list) return;
  const queued = getQueuedCards();
  const created = getCreatedCards();
  if ($('#cs-q-cnt')) $('#cs-q-cnt').textContent = String(queued.length);
  if ($('#cs-c-cnt')) $('#cs-c-cnt').textContent = String(created.length);
  $$('#cs-rail-tabs [data-cs-rtab]').forEach(b => b.classList.toggle('on', b.dataset.csRtab === csRailTab));
  const pool = csRailTab === 'created' ? created : queued;
  const q = ($('#cs-search')?.value || '').trim().toLowerCase();
  const filtered = q
    ? pool.filter(c =>
        (c.target_word || '').toLowerCase().includes(q)
        || (c.target_reading || '').toLowerCase().includes(q)
        || (c.sentence || '').toLowerCase().includes(q)
        || (c.source_title || '').toLowerCase().includes(q)
        || (c.definitions || []).some(d => (d.word || '').toLowerCase().includes(q) || (d.meaning || '').toLowerCase().includes(q))
      )
    : pool;
  if (cnt) cnt.textContent = q ? `${filtered.length} / ${pool.length}` : String(pool.length);
  if (!filtered.length) {
    list.innerHTML = `<div style="padding:20px 8px;text-align:center;font-size:12px;color:rgba(255,255,255,.64)">${q ? 'No matching cards' : (csRailTab === 'created' ? 'No created cards yet' : 'Queue is empty')}</div>`;
    return;
  }
  list.innerHTML = filtered.map(c => {
    const active = c.id === selectedCardId;
    const parsedDt = c.created_at ? new Date(typeof c.created_at === 'number' ? c.created_at * 1000 : c.created_at) : null;
    const dt = (parsedDt && !isNaN(parsedDt.getTime())) ? parsedDt.toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
    const title = c.target_word || (c.sentence || 'Blank card').slice(0, 14);
    return `
      <div class="cs-deck-item${active ? ' on' : ''}" data-sel-card="${esc(c.id)}" role="button" tabindex="0">
        <button type="button" class="cs-ic-btn cs-rail-dm" data-rail-dm="${esc(c.id)}" title="Send card in DMs" style="width:24px;height:24px;border-radius:8px;flex:none">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
        </button>
        <div class="cs-deck-thumb">${c.image_url ? `<img src="${esc(c.image_url)}" alt="" loading="lazy" onerror="this.style.display='none'">` : esc(title.slice(0, 3))}</div>
        <div class="cs-deck-info">
          <div class="cs-deck-word">${esc(title)}</div>
          <div class="cs-deck-sent">${esc(c.sentence || (c.definitions?.[0]?.meaning || 'Click to edit…'))}</div>
          <div class="cs-deck-meta">
            ${c.audio_url ? '<span>♪</span>' : ''}
            <span>${esc(c.source_title || dt || (c.anki_synced ? 'Created' : 'Queued'))}</span>
          </div>
        </div>
        <div class="cs-deck-acts">
          <button type="button" class="cs-ic-btn add-anki" data-rail-create="${esc(c.id)}" title="${c.anki_synced ? 'Update card in Anki' : 'Create card in Anki'}" style="font-size:14px;font-weight:700">${c.anki_synced ? '↻' : '+'}</button>
          <button type="button" class="cs-ic-btn del" data-rail-del="${esc(c.id)}" title="Delete card">×</button>
        </div>
      </div>`;
  }).join('');
}

if ($('#cs-rail-tabs')) {
  $('#cs-rail-tabs').addEventListener('click', e => {
    const btn = e.target.closest('[data-cs-rtab]');
    if (!btn) return;
    csRailTab = btn.dataset.csRtab;
    const pool = csRailTab === 'created' ? getCreatedCards() : getQueuedCards();
    if (!pool.some(c => c.id === selectedCardId)) {
      selectedCardId = pool[0]?.id || null;
    }
    renderCardsStudio(true);
  });
}

function syncCardStudioBg() {
  const pane = $('#v-cards');
  if (!pane) return;
  const active = state.active_account || (state.accounts || [])[0];
  const bg = (active && active.background_url) ? active.background_url : (typeof CR_DEFAULT_BG !== 'undefined' ? CR_DEFAULT_BG : '');
  pane.style.setProperty('--cs-bg-img', bg ? `url("${bg}")` : 'none');
}

function renderCardsStudio(forceRepopulate = false) {
  syncCardStudioBg();
  syncCardBackBtn();
  if (typeof syncCardAnkiButtons === 'function') syncCardAnkiButtons(getSelectedCard());
  if (!mingoCardsLoaded) {
    loadMingoCards();
    return;
  }
  const banner = $('#cs-mining-banner');
  if (banner) banner.hidden = cardMiningCount <= 0;
  const cur = getSelectedCard();
  renderCardDeckRail();
  const curFormId = $('#cs-editor')?.dataset.cardId || '';
  if (forceRepopulate || curFormId !== (cur?.id || '')) {
    if ($('#cs-editor')) $('#cs-editor').dataset.cardId = cur?.id || '';
    populateCardEditor(cur);
  }
}

function scheduleCardAutoSave() {
  if (cardPopulating || !selectedCardId) return;
  updateCardPitchPreview();
  setCardSaveStatus('Editing…', 'busy');
  clearTimeout(cardSaveTimer);
  cardSaveTimer = setTimeout(() => saveActiveCard(false), 650);
}

async function saveActiveCard(showToast = false, extraFields = {}) {
  clearTimeout(cardSaveTimer);
  const cid = selectedCardId;
  if (!cid) return;
  setCardSaveStatus('Saving…', 'busy');
  const payload = {
    target_word: ($('#cs-word')?.value || '').trim(),
    target_reading: ($('#cs-reading')?.value || '').trim(),
    target_pitch: ($('#cs-pitch')?.value || '').split(',').map(s => s.trim()).filter(Boolean),
    sentence: ($('#cs-sentence')?.value || '').trim(),
    sentence_translation: ($('#cs-translation')?.value || '').trim(),
    source_title: ($('#cs-source')?.value || '').trim(),
    notes: $('#cs-notes')?.value || '',
    definitions: collectEditorDefinitions(),
    ...extraFields,
  };
  try {
    const res = await api(`/api/cards/${encodeURIComponent(cid)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.vocab) {
      loadVocabFromState(res.vocab, res.vocab_rev);
      const canonTarget = (res.canonical_target || '').trim();
      const origTarget = (res.card?.target_word || '').trim();
      if (origTarget && canonTarget && origTarget !== canonTarget) {
        migrateWordEverywhere(origTarget, canonTarget);
      }
      refreshVocabHighlights();
      if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
      if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
    }
    if (res.card) {
      const idx = mingoCards.findIndex(c => c.id === cid);
      if (idx >= 0) mingoCards[idx] = res.card;
      else mingoCards.unshift(res.card);
      renderCardDeckRail();
      if (extraFields.screenshot_data_url || extraFields.clear_image || extraFields.clear_audio) {
        populateCardEditor(res.card);
      }
    }
    setCardSaveStatus('Saved', 'ok');
    if (showToast) toast('Card saved');
  } catch (e) {
    setCardSaveStatus('Save failed', '');
    toast(e.message || 'Could not save card', true);
  }
}

async function createBlankCard() {
  try {
    const res = await api('/api/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source_kind: 'manual',
        source_id: '',
        source_title: 'Manual Card',
        episode_id: '',
        start_secs: 0,
        end_secs: 0,
        sentence: '',
        target_word: '',
        unknown_words: [],
        screenshot_data_url: '',
      }),
    });
    if (res.card) {
      mingoCards = [res.card, ...mingoCards];
      mingoCardsLoaded = true;
      selectedCardId = res.card.id;
      renderCardsStudio(true);
      $('#cs-word')?.focus();
    }
  } catch (e) { toast(e.message || 'Could not create card', true); }
}

async function deleteCardById(cid) {
  if (!cid) return;
  try {
    const res = await api(`/api/cards/${encodeURIComponent(cid)}`, { method: 'DELETE' });
    if (res.anki_card_counts) state.anki_card_counts = res.anki_card_counts;
    mingoCards = mingoCards.filter(c => c.id !== cid);
    if (selectedCardId === cid) {
      selectedCardId = getQueuedCards()[0]?.id || null;
    }
    if (mingoCardAudio && mingoCardPlayingId === cid) { try { mingoCardAudio.pause(); } catch {} mingoCardPlayingId = null; }
    rebuildMinedSentenceMap();
    refreshVisibleSubAnkiStars();
    syncCardsNavBadge(false);
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      const dock = fsEl.querySelector('.fs-sub-dock');
      if (dock) { dock.dataset.curKey = ''; if (typeof syncFullscreenOverlay === 'function') syncFullscreenOverlay(); }
    }
    renderCardsStudio(true);
    toast('Removed from queue');
  } catch (e) { toast(e.message || 'Delete failed', true); }
}

async function deleteActiveCard() {
  return deleteCardById(selectedCardId);
}

function setCardMiningProgress(step, label, wordTitle = null) {
  const wEl = $('#cs-creating-word');
  if (wEl && wordTitle) wEl.textContent = wordTitle;
  const bTxt = $('#cs-mining-txt');
  if (bTxt && label) bTxt.textContent = label;
  const stepsEl = $('#cs-mining-steps');
  if (!stepsEl) return;
  stepsEl.querySelectorAll('.cs-mstep').forEach(el => {
    const n = +el.dataset.mstep;
    const isDone = n < step;
    const isAct = n === step;
    el.classList.toggle('done', isDone);
    el.classList.toggle('active', isAct);
    const ic = el.querySelector('.ms-ic');
    if (ic) ic.textContent = isDone ? '✓' : String(n);
  });
}

const IC_ANKI_STAR = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.1l2.85 6.26 6.84.72-5.12 4.62 1.44 6.72L12 16.95l-6.01 3.47 1.44-6.72-5.12-4.62 6.84-.72L12 2.1z"/></svg>`;
const IC_CAP_PLUS = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
const IC_CAP_CAM = `<span class="sub-step-ic"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></span>`;
const IC_CAP_AUDIO = `<span class="sub-step-ic"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg></span>`;
const IC_CAP_WRITE = `<span class="sub-step-ic"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></span>`;
const minedSentenceCardMap = new Map(); // normalized sentence -> card.id

function rebuildMinedSentenceMap() {
  minedSentenceCardMap.clear();
  for (const c of mingoCards) {
    const s = (c.sentence || '').replace(/\s+/g, ' ').trim();
    if (s && !minedSentenceCardMap.has(s)) minedSentenceCardMap.set(s, c.id);
  }
}

function findMinedCardForCue(sentence) {
  if (!sentence) return '';
  if (!minedSentenceCardMap.size && mingoCards.length) rebuildMinedSentenceMap();
  return minedSentenceCardMap.get(sentence) || '';
}

function openMinedCardById(cid) {
  if (!cid) return;
  const curFs = document.fullscreenElement || document.webkitFullscreenElement;
  if (curFs) {
    try {
      if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch {}
  }
  csRailTab = getQueuedCards().some(c => c.id === cid) ? 'queued' : 'created';
  selectedCardId = cid;
  cardReturnTab = curTab !== 'cards' ? curTab : cardReturnTab;
  setTab('cards');
  renderCardsStudio(true);
}

// Click any Anki Star circle (normal transcript OR fullscreen) -> jump right into that card!
document.addEventListener('click', e => {
  const star = e.target.closest('[data-open-anki-star]');
  if (!star) return;
  e.stopPropagation();
  openMinedCardById(star.dataset.openAnkiStar);
});

// Transform the subtitle's ONE + circle itself directly into the glowing Anki Star circle!
function placeAnkiStarOnRow(row, cardId, animate = true) {
  if (!row || !cardId) return;
  row.classList.add('has-anki-star');
  row.classList.remove('mining-line');
  const btn = row.querySelector('.sub-card-btn');
  if (!btn) return;
  btn.classList.remove('mining', 'mined');
  btn.classList.add('is-anki-star');
  if (animate) {
    btn.classList.remove('pop');
    void btn.offsetWidth;
    btn.classList.add('pop');
  }
  btn.removeAttribute('data-mine-cue');
  btn.dataset.openAnkiStar = cardId;
  btn.title = 'Anki Card — click to open in Card Creator';
  btn.innerHTML = IC_ANKI_STAR;
}

function revertRowFromAnkiStar(row, idx) {
  if (!row) return;
  row.classList.remove('has-anki-star', 'mining-line');
  const btn = row.querySelector('.sub-card-btn');
  if (!btn) return;
  btn.classList.remove('is-anki-star', 'pop', 'mining', 'mined');
  btn.removeAttribute('data-open-anki-star');
  btn.dataset.mineCue = String(idx);
  btn.title = 'Create Anki Card (C)';
  btn.innerHTML = IC_CAP_PLUS;
}

function refreshVisibleSubAnkiStars() {
  rebuildMinedSentenceMap();
  [
    { feed: $('#sub-feed'), cues: subCues },
    { feed: $('#yt-feed'), cues: ytCues },
  ].forEach(({ feed, cues }) => {
    if (!feed || !cues || !cues.length) return;
    feed.querySelectorAll('.sub-row[data-sub-idx]').forEach(row => {
      const idx = +row.dataset.subIdx;
      const cue = cues[idx];
      if (!cue) return;
      const cid = findMinedCardForCue((cue.text || '').replace(/\s+/g, ' ').trim());
      if (cid) {
        placeAnkiStarOnRow(row, cid, false);
      } else if (row.classList.contains('has-anki-star') || row.querySelector('.sub-card-btn.is-anki-star')) {
        revertRowFromAnkiStar(row, idx);
      }
    });
  });
  if (typeof syncStageSubDock === 'function') {
    syncStageSubDock(false, true);
    syncStageSubDock(true, true);
  }
}

function getAnimContainer() {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  if (fsEl) return fsEl;
  return document.body;
}

function getVideoStageEl(sourceKind) {
  return sourceKind === 'youtube' ? $('#yt-stage-fs') : $('#local-vid-wrap');
}

const CARD_GRAB_LANDSCAPE_RATIO = 16 / 9;

function computeLandscapeGrabRect(sRect) {
  const sw = Math.max(20, sRect.width || 0);
  const sh = Math.max(12, sRect.height || 0);
  let w, h;
  if ((sw / sh) > CARD_GRAB_LANDSCAPE_RATIO) {
    h = sh;
    w = Math.round(h * CARD_GRAB_LANDSCAPE_RATIO);
  } else {
    w = sw;
    h = Math.round(w / CARD_GRAB_LANDSCAPE_RATIO);
  }
  const left = sRect.left + (sw - w) / 2;
  const top = sRect.top + (sh - h) / 2;
  return { left, top, width: w, height: h, ratio: CARD_GRAB_LANDSCAPE_RATIO };
}

function flySnapshotIntoCircle(sourceKind, screenshotDataUrl, circleEl, matchesLiveFrame = false) {
  const stage = getVideoStageEl(sourceKind);
  if (!stage) return null;
  const sRect = stage.getBoundingClientRect();
  if (sRect.width < 20 || sRect.height < 12) return null;
  const grab = computeLandscapeGrabRect(sRect);

  // Crisp white iOS camera flash locked to the exact 16:9 landscape frame inside stage
  const flash = document.createElement('div');
  flash.className = 'ios-snap-flash';
  flash.style.inset = 'auto';
  flash.style.left = `${Math.round(grab.left - sRect.left)}px`;
  flash.style.top = `${Math.round(grab.top - sRect.top)}px`;
  flash.style.width = `${grab.width}px`;
  flash.style.height = `${grab.height}px`;
  stage.appendChild(flash);
  setTimeout(() => flash.remove(), 360);

  if (!circleEl || !circleEl.isConnected) return null;
  const cRect = circleEl.getBoundingClientRect();
  if (cRect.width < 4) return null;

  // Start strictly locked to the centered 16:9 landscape video bounds (never stretched ultra-wide or narrow!)
  const fly = document.createElement('div');
  fly.className = 'fly-snap-card';
  let drewLiveCanvas = false;
  let carryCanvas = null;
  const isDataUrl = typeof screenshotDataUrl === 'string' && screenshotDataUrl.startsWith('data:image/');

  if (isDataUrl) {
    // Exact frame already grabbed for this card -> display 1:1 immediately!
    const img = document.createElement('img');
    img.src = screenshotDataUrl;
    img.alt = '';
    fly.appendChild(img);
    drewLiveCanvas = true;
  } else if (sourceKind === 'anime' && matchesLiveFrame && audio && audio.readyState >= 2 && audio.videoWidth > 0 && audio.videoHeight > 0) {
    try {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(grab.width * dpr));
      c.height = Math.max(2, Math.round(grab.height * dpr));
      const ctx = c.getContext('2d');
      if (ctx) {
        // Object-fit: cover crop locked to 16:9 landscape (works even on cross-origin R2 streams!)
        const vw = audio.videoWidth, vh = audio.videoHeight;
        const vr = vw / vh, cr = c.width / c.height;
        let sx0 = 0, sy0 = 0, sw = vw, sh = vh;
        if (vr > cr) { sw = vh * cr; sx0 = (vw - sw) / 2; }
        else { sh = vw / cr; sy0 = (vh - sh) / 2; }
        ctx.drawImage(audio, sx0, sy0, sw, sh, 0, 0, c.width, c.height);
        fly.appendChild(c);
        drewLiveCanvas = true;
        // Keep a crisp 16:9 miniature canvas clone ONLY when live frame actually matches this subtitle cue!
        try {
          const thumbC = document.createElement('canvas');
          thumbC.width = 240;
          thumbC.height = 135;
          const tctx = thumbC.getContext('2d');
          if (tctx) {
            tctx.drawImage(c, 0, 0, thumbC.width, thumbC.height);
            carryCanvas = thumbC;
          }
        } catch {}
      }
    } catch {}
  }
  if (!drewLiveCanvas && screenshotDataUrl) {
    const img = document.createElement('img');
    img.src = screenshotDataUrl;
    img.alt = '';
    fly.appendChild(img);
  } else if (!drewLiveCanvas) {
    fly.style.background = '#111118';
  }

  const initW = grab.width;
  const initH = grab.height;
  const startL = grab.left;
  const startT = grab.top;
  fly.style.left = `${startL}px`;
  fly.style.top = `${startT}px`;
  fly.style.width = `${initW}px`;
  fly.style.height = `${initH}px`;
  fly.style.borderRadius = '0px';
  fly.style.transformOrigin = 'center center';
  fly.style.transform = 'scale(1)';
  fly.style.opacity = '1';
  getAnimContainer().appendChild(fly);

  const dx = (cRect.left + cRect.width / 2) - (startL + initW / 2);
  const dy = (cRect.top + cRect.height / 2) - (startT + initH / 2);
  const sx = Math.max(0.04, cRect.width / initW);
  const sy = Math.max(0.04, cRect.height / initH);

  requestAnimationFrame(() => {
    // Beat 1: Lift cleanly off the 16:9 landscape frame with a crisp snapshot border
    fly.style.transition = 'transform 140ms cubic-bezier(.22,1,.36,1), border-radius 140ms ease, box-shadow 140ms ease';
    fly.style.transform = 'scale(0.94)';
    fly.style.borderRadius = '14px';
    fly.style.boxShadow = '0 0 0 3px #FFFFFF, 0 22px 54px rgba(0,0,0,.68)';
    // Beat 2: Swoop & shrink the 16:9 screenshot straight into the + button!
    setTimeout(() => {
      fly.style.transition = 'transform 500ms cubic-bezier(.22,1,.36,1), opacity 120ms ease 390ms, border-radius 420ms ease';
      fly.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;
      fly.style.borderRadius = '999px';
      fly.style.opacity = '0';
    }, 200);
  });
  setTimeout(() => fly.remove(), 760);
  return { canvas: carryCanvas, ratio: CARD_GRAB_LANDSCAPE_RATIO, matchesCard: isDataUrl || !!carryCanvas };
}

function flyCardFromCircleToNav(circleEl, thumbSrc, snapCarry = null, preloadedImg = null) {
  const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
  const targetIcon = fsEl
    ? (fsEl.querySelector('[data-fs-mine]') || fsEl.querySelector('.fs-sub-mine'))
    : $('#t-cards');
  if (!circleEl || !circleEl.isConnected || !targetIcon) {
    if (targetIcon) {
      targetIcon.classList.remove('card-absorb');
      void targetIcon.offsetWidth;
      targetIcon.classList.add('card-absorb');
    }
    return;
  }
  const cRect = circleEl.getBoundingClientRect();
  const tRect = targetIcon.getBoundingClientRect();
  if (tRect.width < 4) return;

  // Strictly lock miniature flying card to 16:9 landscape ratio!
  const cardW = 76;
  const cardH = Math.round(cardW / CARD_GRAB_LANDSCAPE_RATIO); // 43px

  const card = document.createElement('div');
  card.className = 'fly-final-card';
  card.style.width = `${cardW}px`;
  card.style.height = `${cardH}px`;
  // Prefer the real preloaded grabbed screenshot (card.image_url) so Beat 4 ALWAYS reflects the actual screenshot grabbed!
  if (preloadedImg && preloadedImg.complete && preloadedImg.naturalWidth > 0) {
    preloadedImg.alt = '';
    card.appendChild(preloadedImg);
  } else if (thumbSrc) {
    const img = document.createElement('img');
    img.src = thumbSrc;
    img.alt = '';
    card.appendChild(img);
  } else if (snapCarry && snapCarry.canvas && snapCarry.matchesCard) {
    card.appendChild(snapCarry.canvas);
  }
  const startL = cRect.left + (cRect.width - cardW) / 2;
  const startT = cRect.top + (cRect.height - cardH) / 2;
  card.style.left = `${startL}px`;
  card.style.top = `${startT}px`;
  card.style.transform = 'scale(.72)';
  card.style.opacity = '1';
  getAnimContainer().appendChild(card);

  const dx = (tRect.left + tRect.width / 2) - (startL + cardW / 2);
  const dy = (tRect.top + tRect.height / 2) - (startT + cardH / 2);

  requestAnimationFrame(() => {
    card.style.transition = 'transform 150ms var(--spring)';
    card.style.transform = 'translate3d(0, -8px, 0) scale(1.12)';
    setTimeout(() => {
      card.style.transition = 'transform 500ms cubic-bezier(.22,1,.36,1), opacity 140ms ease 380ms';
      card.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(.34) rotate(-8deg)`;
      card.style.opacity = '0';
    }, 140);
  });
  setTimeout(() => {
    card.remove();
    targetIcon.classList.remove('card-absorb');
    void targetIcon.offsetWidth;
    targetIcon.classList.add('card-absorb');
    setTimeout(() => targetIcon.classList.remove('card-absorb'), 520);
  }, 670);
}

async function submitMingoCard(payload, triggerBtn, uiCtx = null) {
  closeDictPop(false);
  const ankiCfg = getAnkiConfig();
  const jobId = 'cj-' + Date.now() + '-' + Math.floor(Math.random() * 9999);
  const reqPayload = { ...payload, job_id: jobId };
  const hasInstantFrame = !!(payload.screenshot_data_url && payload.screenshot_data_url.length > 64);
  const srcKind = payload.source_kind;
  const visualThumb = (uiCtx && uiCtx.visualThumb)
    || (hasInstantFrame ? payload.screenshot_data_url : '')
    || (srcKind === 'youtube' && payload.source_id ? `https://i.ytimg.com/vi/${encodeURIComponent(payload.source_id)}/hqdefault.jpg` : '');

  // Resolve the ONE Liquid Glass + circle inside the target subtitle row, in-player .stage-sub-mine, and fullscreen .fs-sub-mine!
  let subRow = null;
  let rowCircle = null;
  let stageCircle = null;
  let fsCircle = null;
  if (uiCtx && typeof uiCtx.cueIdx === 'number' && uiCtx.cueIdx >= 0) {
    const feed = srcKind === 'youtube' ? $('#yt-feed') : $('#sub-feed');
    subRow = feed ? feed.querySelector(`.sub-row[data-sub-idx="${uiCtx.cueIdx}"]`) : null;
    if (subRow) {
      subRow.classList.add('mining-line');
      rowCircle = subRow.querySelector('.sub-card-btn');
    }
    const stageDock = $(srcKind === 'youtube' ? '#yt-stage-sub' : '#local-stage-sub');
    if (stageDock && stageDock.dataset.cueIdx === String(uiCtx.cueIdx)) {
      const sc = stageDock.querySelector('.stage-sub-mine');
      if (sc && sc.getBoundingClientRect().width > 0) stageCircle = sc;
    }
  }
  const fsEl0 = document.fullscreenElement || document.webkitFullscreenElement || document.querySelector('.ipad-pseudo-fs');
  if (fsEl0) {
    fsCircle = fsEl0.querySelector('.fs-sub-mine');
    bumpFsHud();
  }
  const circles = [rowCircle, stageCircle, fsCircle].filter(Boolean);
  const primaryCircle = (fsEl0 && fsCircle) ? fsCircle : (stageCircle || rowCircle || triggerBtn);

  const setCircleStep = (iconHtml) => {
    circles.forEach(b => {
      b.classList.add('mining');
      b.innerHTML = iconHtml;
    });
  };

  // Stage 1: Liquid Glass circle shows Camera icon + 16:9 white iOS snapshot flies into circle!
  setCircleStep(IC_CAP_CAM);
  const tStart = Date.now();
  let snapCarry = null;
  const matchesLiveFrame = !!(hasInstantFrame || (uiCtx && uiCtx.matchesLiveFrame));
  if (srcKind === 'anime' || srcKind === 'youtube') {
    snapCarry = flySnapshotIntoCircle(srcKind, visualThumb, primaryCircle, matchesLiveFrame) || null;
  }
  // Stage 2: Circle morphs cleanly to Audio icon right as snapshot lands
  const tAudio = setTimeout(() => {
    setCircleStep(IC_CAP_AUDIO);
  }, 760);
  // Stage 3: Circle morphs cleanly to Writing icon while dictionary & card lock in!
  const tWrite = setTimeout(() => {
    setCircleStep(IC_CAP_WRITE);
  }, 1180);

  cardMiningCount++;

  try {
    const res = await api('/api/cards', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reqPayload),
    });
    let card = res.card;
    // Start preloading the ACTUAL grabbed card screenshot immediately so Beat 4 displays it with zero flash!
    let preloadedCardImg = null;
    let preloadPromise = Promise.resolve();
    const realCardThumb = (card && card.image_url) || (hasInstantFrame ? payload.screenshot_data_url : '') || '';
    if (realCardThumb) {
      preloadedCardImg = new Image();
      preloadedCardImg.decoding = 'async';
      preloadPromise = new Promise(resolve => {
        const done = () => resolve();
        preloadedCardImg.onload = done;
        preloadedCardImg.onerror = done;
        preloadedCardImg.src = realCardThumb;
        if (preloadedCardImg.complete) done();
        setTimeout(done, 480);
      });
    }

    if (res.anki_card_counts) state.anki_card_counts = res.anki_card_counts;
    if (res.vocab) {
      loadVocabFromState(res.vocab, res.vocab_rev);
      const canonTarget = (res.canonical_target || '').trim();
      const origTarget = (res.card?.target_word || '').trim();
      if (origTarget && canonTarget && origTarget !== canonTarget) {
        migrateWordEverywhere(origTarget, canonTarget);
      }
      refreshVocabHighlights();
      if (typeof syncDictStudioStatusInPlace === 'function') {
        const newly = Array.isArray(res.newly_learning) ? res.newly_learning : [];
        if (canonTarget && vocab.learning.has(canonTarget)) syncDictStudioStatusInPlace(canonTarget, 'learning');
        newly.forEach(w => syncDictStudioStatusInPlace(w, 'learning'));
      }
      if (typeof renderVocabPlayground === 'function' && isVocabPlaygroundVisible()) renderVocabPlayground();
      if (typeof refreshMonoReadiness === 'function') refreshMonoReadiness();
    }
    if (card) {
      mingoCards = [card, ...mingoCards.filter(c => c.id !== card.id)];
      mingoCardsLoaded = true;
      rebuildMinedSentenceMap();
      csRailTab = 'queued';
      selectedCardId = card.id;
      if (curTab === 'cards') renderCardsStudio(true);
      if (typeof partyNotifyAction === 'function' && card.target_word) {
        partyNotifyAction(`Mined 「${card.target_word}」`);
      }
    }
    if (selectedAnimeId && payload.source_id === selectedAnimeId) {
      const cntVal = state.anki_card_counts?.[selectedAnimeId];
      const firstStat = $('#anime-drawer .ad-stat-val');
      if (firstStat && typeof cntVal === 'number') firstStat.textContent = String(cntVal);
    }

    let autoSentOk = false;
    if (card && ankiCfg.auto_send === true) {
      const pushRes = await pushCardToAnki(card, true);
      if (pushRes?.ok) {
        card = pushRes.card || card;
        autoSentOk = true;
        csRailTab = 'created';
        if (curTab === 'cards') renderCardsStudio(true);
      }
    }

    const waitLeft = Math.max(0, 1560 - (Date.now() - tStart));
    await Promise.all([
      preloadPromise,
      waitLeft > 0 ? new Promise(r => setTimeout(r, waitLeft)) : Promise.resolve(),
    ]);
    clearTimeout(tAudio);
    clearTimeout(tWrite);

    // ALWAYS prefer the real grabbed screenshot (card.image_url / captured dataURL) over generic cover/stale frame!
    const finalThumb = realCardThumb || visualThumb || '';
    // Stage 4: Miniature 16:9 Liquid Glass card showing the ACTUAL grabbed screenshot flies into Card Creator (#t-cards)!
    flyCardFromCircleToNav(primaryCircle, finalThumb, snapCarry, preloadedCardImg);

    // Stage 5: The + circle ITSELF morphs permanently into the Liquid Glass Anki Star circle!
    if (card && subRow) placeAnkiStarOnRow(subRow, card.id, true);
    if (stageCircle && stageCircle.isConnected && card) {
      stageCircle.classList.remove('mining', 'mined');
      stageCircle.classList.add('is-anki-star', 'pop');
      stageCircle.removeAttribute('data-stage-sub-mine');
      stageCircle.dataset.openAnkiStar = card.id;
      stageCircle.title = 'Anki Card — click to open in Card Creator';
      stageCircle.innerHTML = IC_ANKI_STAR;
    }
    if (fsCircle && fsCircle.isConnected && card) {
      fsCircle.classList.remove('mining', 'mined');
      fsCircle.classList.add('is-anki-star', 'pop');
      fsCircle.removeAttribute('data-fs-sub-mine');
      fsCircle.dataset.openAnkiStar = card.id;
      fsCircle.title = 'Anki Card — click to open in Card Creator';
      fsCircle.innerHTML = IC_ANKI_STAR;
    }
    setTimeout(() => syncCardsNavBadge(true), 560);

    if (!uiCtx || typeof uiCtx.cueIdx !== 'number') {
      toast(`${autoSentOk ? 'Sent to Anki' : 'Added to Card Queue'} · ${card?.target_word || 'Card'}`);
    }
    return card;
  } catch (e) {
    clearTimeout(tAudio);
    clearTimeout(tWrite);
    circles.forEach(b => {
      b.classList.remove('mining', 'mined');
      b.innerHTML = IC_CAP_PLUS;
    });
    if (subRow) subRow.classList.remove('mining-line');
    toast(e.message || 'Could not create card', true);
    return null;
  } finally {
    cardMiningCount = Math.max(0, cardMiningCount - 1);
    if (curTab === 'cards') renderCardsStudio(true);
  }
}

const subChainSel = { anime: new Set(), youtube: new Set() };
const subChainLast = { anime: -1, youtube: -1 };

function cleanCueSentenceForCard(cue) {
  if (!cue) return '';
  if (userPrefs.hide_annotations && Array.isArray(cue.tokens) && cue.tokens.length) {
    const raw = cue.tokens
      .filter(tk => !tk.annotation)
      .map(tk => tk.surface === '\n' ? ' ' : (tk.surface || ''))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (raw) return raw;
  }
  return (cue.text || '').replace(/\s+/g, ' ').trim();
}

function updateSubChainUI(sourceKind) {
  const isYt = sourceKind === 'youtube';
  const sel = subChainSel[sourceKind];
  const cues = isYt ? ytCues : subCues;
  const feed = $(isYt ? '#yt-feed' : '#sub-feed');
  const bar = $(isYt ? '#yt-chain-bar' : '#local-chain-bar');
  const meta = $(isYt ? '#yt-chain-meta' : '#local-chain-meta');
  if (feed) {
    feed.classList.toggle('has-chain', sel.size > 0);
    feed.querySelectorAll('.sub-row[data-sub-idx]').forEach(row => {
      const idx = +row.dataset.subIdx;
      row.classList.toggle('chain-sel', sel.has(idx));
    });
  }
  const stDock = $(isYt ? '#yt-stage-sub' : '#local-stage-sub');
  if (stDock) {
    stDock.classList.toggle('has-chain', sel.size > 0);
    const stChk = stDock.querySelector('[data-stage-sub-chk]');
    if (stChk) stChk.classList.toggle('on', sel.has(+stChk.dataset.stageSubChk));
    const stMine = stDock.querySelector('.stage-sub-mine[data-stage-sub-mine]');
    if (stMine && stChk) {
      const idx = +stChk.dataset.stageSubChk;
      stMine.title = (sel.size > 1 && sel.has(idx)) ? `Mine ${sel.size} chained subtitles (C)` : 'Create Anki Card (C)';
    }
  }
  const fsDock = $(isYt ? '#fs-sub-yt' : '#fs-sub-local');
  if (fsDock) {
    fsDock.classList.toggle('has-chain', sel.size > 0);
    const fChk = fsDock.querySelector('[data-fs-sub-chk]');
    if (fChk) fChk.classList.toggle('on', sel.has(+fChk.dataset.fsSubChk));
    const fMine = fsDock.querySelector('.fs-sub-mine[data-fs-sub-mine]');
    if (fMine && fChk) {
      const idx = +fChk.dataset.fsSubChk;
      fMine.title = (sel.size > 1 && sel.has(idx)) ? `Mine ${sel.size} chained subtitles (C)` : 'Create Anki Card (C)';
    }
  }
  if (!bar) return;
  if (!sel.size) {
    bar.hidden = true;
    return;
  }
  const sorted = [...sel].filter(i => cues[i]).sort((a, b) => a - b);
  if (!sorted.length) {
    bar.hidden = true;
    return;
  }
  const offset = isYt ? ytOffset : subOffset;
  let totalDur = 0;
  const merged = [];
  const wordSet = new Set();
  for (const i of sorted) {
    const c = cues[i];
    const s = Math.max(0, (c.start || 0) - offset);
    const e = Math.max(s + 0.5, (c.end || (c.start + 2.5)) - offset);
    if (merged.length && s <= merged[merged.length - 1][1] + 2.2) {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
    } else {
      merged.push([s, e]);
    }
    for (const w of collectCueUnknownWords(c)) wordSet.add(w);
  }
  for (const [s, e] of merged) totalDur += (e - s);
  const wLabel = wordSet.size ? ` · ${wordSet.size} word${wordSet.size === 1 ? '' : 's'}` : '';
  if (meta) meta.textContent = `${sorted.length} line${sorted.length === 1 ? '' : 's'} · ${totalDur.toFixed(1)}s${wLabel}`;
  bar.hidden = false;
}

function toggleSubChainCue(sourceKind, idx, shiftKey = false) {
  const sel = subChainSel[sourceKind];
  const last = subChainLast[sourceKind];
  if (shiftKey && last >= 0 && last !== idx) {
    const lo = Math.min(last, idx);
    const hi = Math.max(last, idx);
    const cues = sourceKind === 'youtube' ? ytCues : subCues;
    for (let i = lo; i <= hi; i++) {
      if (cues[i]) sel.add(i);
    }
  } else {
    if (sel.has(idx)) sel.delete(idx);
    else sel.add(idx);
  }
  subChainLast[sourceKind] = idx;
  updateSubChainUI(sourceKind);
}

function clearSubChain(sourceKind) {
  subChainSel[sourceKind].clear();
  subChainLast[sourceKind] = -1;
  updateSubChainUI(sourceKind);
}

function expandDuplicateCueSpan(cues, cueIdx) {
  const cue = cues?.[cueIdx];
  if (!cue) return { start: 0, end: 0 };
  const norm = s => String(s || '').replace(/[\s\u3000]+/g, '').trim();
  const baseText = norm(cleanCueSentenceForCard(cue));
  let spanStart = Number(cue.start || 0);
  let spanEnd = Number(cue.end || (spanStart + 2.5));
  if (!baseText) return { start: spanStart, end: spanEnd };
  // Expand backwards/forwards across identical split cues (e.g., Netflix dual-speaker interruption splits)
  for (let i = cueIdx - 1; i >= Math.max(0, cueIdx - 6); i--) {
    const c = cues[i];
    if (!c) break;
    if ((spanStart - Number(c.end || 0)) > 0.35) break;
    if (norm(cleanCueSentenceForCard(c)) === baseText) {
      spanStart = Math.min(spanStart, Number(c.start || 0));
      spanEnd = Math.max(spanEnd, Number(c.end || spanEnd));
    }
  }
  for (let i = cueIdx + 1; i <= Math.min(cues.length - 1, cueIdx + 6); i++) {
    const c = cues[i];
    if (!c) break;
    if ((Number(c.start || 0) - spanEnd) > 0.35) break;
    if (norm(cleanCueSentenceForCard(c)) === baseText) {
      spanStart = Math.min(spanStart, Number(c.start || spanStart));
      spanEnd = Math.max(spanEnd, Number(c.end || spanEnd));
    }
  }
  return { start: spanStart, end: Math.max(spanStart + 0.5, spanEnd) };
}

async function mineSubtitleChain(sourceKind, cueIndices, triggerBtn, preferredWord = '', contextualOverride = null) {
  const isYt = sourceKind === 'youtube';
  const cues = isYt ? ytCues : subCues;
  const sorted = [...new Set(cueIndices)].filter(i => Number.isInteger(i) && cues[i]).sort((a, b) => a - b);
  if (!sorted.length) { toast('No subtitle lines selected', true); return null; }
  if (sorted.length === 1) {
    const card = await mineSubtitleCue(sourceKind, sorted[0], triggerBtn, preferredWord, contextualOverride, true);
    if (card) clearSubChain(sourceKind);
    return card;
  }

  const firstCue = cues[sorted[0]];
  const lastCue = cues[sorted[sorted.length - 1]];
  const offset = isYt ? ytOffset : subOffset;

  // Concatenate all unique target/unknown words across every chained subtitle in chronological order
  const allUnknownWords = [];
  const seenWords = new Set();
  if (preferredWord) {
    allUnknownWords.push(preferredWord);
    seenWords.add(preferredWord);
  }
  const sentenceParts = [];
  const audioSegments = [];
  for (const idx of sorted) {
    const c = cues[idx];
    const part = cleanCueSentenceForCard(c);
    if (part) sentenceParts.push(part);
    const segStart = Math.max(0, (c.start || 0) - offset);
    const segEnd = Math.max(segStart + 0.5, (c.end || (c.start + 2.5)) - offset);
    audioSegments.push({ start: segStart, end: segEnd });
    for (const w of collectCueUnknownWords(c)) {
      if (w && !seenWords.has(w)) {
        seenWords.add(w);
        allUnknownWords.push(w);
      }
    }
  }

  const targetWord = preferredWord || allUnknownWords[0] || '';
  const sourceId = isYt ? (ytCurrentVideo?.id || '') : (currentTrack?.anime?.id || '');
  const epId = isYt ? '' : (currentTrack?.ep?.id || '');
  let epNum = '';
  if (!isYt && currentTrack?.ep) {
    const ep = currentTrack.ep;
    const sn = Number(ep.season ?? 1);
    const hasMultiSeason = (currentTrack.anime?.episodes || []).some(e => Number(e.season ?? 1) > 1);
    if (sn === 0) epNum = ` · SP ${pad(ep.number)}`;
    else if (sn > 1 || hasMultiSeason) epNum = ` · S${sn} EP ${pad(ep.number)}`;
    else epNum = ` · EP ${pad(ep.number)}`;
  }
  const sourceTitle = isYt
    ? (ytCurrentVideo?.title || 'ImmersionTube')
    : ((currentTrack?.anime?.title || 'Anime') + epNum);

  const startSecs = audioSegments[0].start;
  const endSecs = Math.max(startSecs + 0.5, audioSegments[audioSegments.length - 1].end);
  // Always capture the thumbnail from the EARLIEST selected subtitle!
  const firstStart = audioSegments[0].start;
  const firstEnd = audioSegments[0].end;
  const thumbSecs = Math.max(0, (firstStart + firstEnd) * 0.5);
  const screenshotDataUrl = !isYt ? grabLiveVideoFrameDataUrl(firstCue, false) : '';
  const visualThumb = !isYt
    ? (screenshotDataUrl || grabLiveVideoFrameDataUrl(null, true) || currentTrack?.ep?.thumb_url || currentTrack?.anime?.cover_url || '')
    : (sourceId ? `https://i.ytimg.com/vi/${encodeURIComponent(sourceId)}/hqdefault.jpg` : '');

  const payload = {
    source_kind: isYt ? 'youtube' : 'anime',
    source_id: sourceId,
    source_title: sourceTitle,
    episode_id: epId,
    start_secs: startSecs,
    end_secs: endSecs,
    thumb_secs: thumbSecs,
    audio_segments: audioSegments,
    sentence: sentenceParts.join(' '),
    target_word: targetWord,
    explicit_target: !!preferredWord,
    unknown_words: allUnknownWords,
    screenshot_data_url: screenshotDataUrl,
  };
  if (contextualOverride && contextualOverride.contextual_meaning) {
    payload.contextual_meaning = contextualOverride.contextual_meaning;
    if (contextualOverride.reading) payload.contextual_reading = contextualOverride.reading;
    if (contextualOverride.pos) payload.contextual_pos = contextualOverride.pos;
    if (contextualOverride.mono_gloss) payload.contextual_mono = contextualOverride.mono_gloss;
  }

  const matchesLiveFrame = !isYt && !!firstCue && audio && !localAudioOnly
    && (audio.currentTime + subOffset >= firstCue.start - 1.5 && audio.currentTime + subOffset <= firstCue.end + 1.8);
  const card = await submitMingoCard(payload, triggerBtn, { sourceKind, cueIdx: sorted[0], visualThumb, matchesLiveFrame });
  if (card) {
    const feed = $(isYt ? '#yt-feed' : '#sub-feed');
    if (feed) {
      for (const idx of sorted) {
        const r = feed.querySelector(`.sub-row[data-sub-idx="${idx}"]`);
        if (r) placeAnkiStarOnRow(r, card.id, idx === sorted[0]);
      }
    }
    clearSubChain(sourceKind);
  }
  return card;
}

if ($('#local-chain-mine')) {
  $('#local-chain-mine').onclick = e => {
    e.stopPropagation();
    mineSubtitleChain('anime', [...subChainSel.anime], e.currentTarget);
  };
}
if ($('#local-chain-clear')) {
  $('#local-chain-clear').onclick = e => { e.stopPropagation(); clearSubChain('anime'); };
}
if ($('#yt-chain-mine')) {
  $('#yt-chain-mine').onclick = e => {
    e.stopPropagation();
    mineSubtitleChain('youtube', [...subChainSel.youtube], e.currentTarget);
  };
}
if ($('#yt-chain-clear')) {
  $('#yt-chain-clear').onclick = e => { e.stopPropagation(); clearSubChain('youtube'); };
}

async function mineSubtitleCue(sourceKind, cueIdx, triggerBtn, preferredWord = '', contextualOverride = null, skipChainRedirect = false) {
  if (!skipChainRedirect && subChainSel[sourceKind]?.size > 1 && subChainSel[sourceKind].has(cueIdx)) {
    return mineSubtitleChain(sourceKind, [...subChainSel[sourceKind]], triggerBtn, preferredWord, contextualOverride);
  }
  const isYt = sourceKind === 'youtube';
  const cues = isYt ? ytCues : subCues;
  const cue = cues[cueIdx];
  if (!cue) { toast('No subtitle line to capture', true); return null; }

  const unknownWords = collectCueUnknownWords(cue);
  const targetWord = preferredWord || unknownWords[0] || '';
  const sourceId = isYt ? (ytCurrentVideo?.id || '') : (currentTrack?.anime?.id || '');
  const epId = isYt ? '' : (currentTrack?.ep?.id || '');
  let epNum = '';
  if (!isYt && currentTrack?.ep) {
    const ep = currentTrack.ep;
    const sn = Number(ep.season ?? 1);
    const hasMultiSeason = (currentTrack.anime?.episodes || []).some(e => Number(e.season ?? 1) > 1);
    if (sn === 0) epNum = ` · SP ${pad(ep.number)}`;
    else if (sn > 1 || hasMultiSeason) epNum = ` · S${sn} EP ${pad(ep.number)}`;
    else epNum = ` · EP ${pad(ep.number)}`;
  }
  const sourceTitle = isYt
    ? (ytCurrentVideo?.title || 'ImmersionTube')
    : ((currentTrack?.anime?.title || 'Anime') + epNum);

  const rawSpan = expandDuplicateCueSpan(cues, cueIdx);
  const startSecs = Math.max(0, rawSpan.start - (isYt ? ytOffset : subOffset));
  const endSecs = Math.max(startSecs + 0.5, rawSpan.end - (isYt ? ytOffset : subOffset));
  const screenshotDataUrl = !isYt ? grabLiveVideoFrameDataUrl(cue, false) : '';
  const visualThumb = !isYt
    ? (screenshotDataUrl || grabLiveVideoFrameDataUrl(null, true) || currentTrack?.ep?.thumb_url || currentTrack?.anime?.cover_url || '')
    : (sourceId ? `https://i.ytimg.com/vi/${encodeURIComponent(sourceId)}/hqdefault.jpg` : '');

  const payload = {
    source_kind: isYt ? 'youtube' : 'anime',
    source_id: sourceId,
    source_title: sourceTitle,
    episode_id: epId,
    start_secs: startSecs,
    end_secs: endSecs,
    sentence: cleanCueSentenceForCard(cue),
    target_word: targetWord,
    explicit_target: !!preferredWord,
    unknown_words: unknownWords,
    screenshot_data_url: screenshotDataUrl,
  };
  if (contextualOverride && contextualOverride.contextual_meaning) {
    payload.contextual_meaning = contextualOverride.contextual_meaning;
    if (contextualOverride.reading) payload.contextual_reading = contextualOverride.reading;
    if (contextualOverride.pos) payload.contextual_pos = contextualOverride.pos;
    if (contextualOverride.mono_gloss) payload.contextual_mono = contextualOverride.mono_gloss;
  }
  const matchesLiveFrame = !isYt && !!cue && audio && !localAudioOnly
    && (audio.currentTime + subOffset >= cue.start - 1.5 && audio.currentTime + subOffset <= cue.end + 1.8);
  return submitMingoCard(payload, triggerBtn, { sourceKind, cueIdx, visualThumb, matchesLiveFrame });
}

function mineActiveSubtitle(forcedSource = null, triggerBtn = null) {
  const src = forcedSource
    || (curTab === 'yt-play' ? 'youtube' : (curTab === 'subs' ? 'anime' : (activeMediaSource === 'yt' ? 'youtube' : 'anime')));
  const isYt = src === 'youtube';
  const cues = isYt ? ytCues : subCues;
  if (!cues || !cues.length) { toast('No active subtitles for this video', true); return; }
  let idx = isYt ? ytCueIdx : subCueIdx;
  if (idx < 0 || idx >= cues.length) idx = Math.max(0, isYt ? ytMaxSeen : subMaxSeen);
  if (idx < 0 || idx >= cues.length) idx = 0;
  mineSubtitleCue(src, idx, triggerBtn);
}

async function mineDictLookup(triggerBtn = null) {
  const word = popWord;
  if (!word) return;
  const ctxOv = (popMeta?.ctxOpen && popMeta?.contextual) ? popMeta.contextual : null;
  const anchor = popAnchorEl;
  if (isMobileMode()) closeDictPop(false);
  const subRow = anchor ? anchor.closest('.sub-row') : null;
  if (subRow && subRow.dataset.subIdx !== undefined) {
    const idx = +subRow.dataset.subIdx;
    const isYt = !!(subRow.closest('#yt-feed') || subRow.closest('#fs-overlay-yt') || subRow.closest('#yt-stage-sub'));
    return mineSubtitleCue(isYt ? 'youtube' : 'anime', idx, triggerBtn, word, ctxOv);
  }
  if (anchor && anchor.closest('#pip-sub-tab, #local-stage-sub, #fs-sub-local, #yt-stage-sub, #fs-sub-yt')) {
    const isYt = !!(anchor.closest('#yt-stage-sub, #fs-sub-yt') || (!anchor.closest('#local-stage-sub, #fs-sub-local') && activeMediaSource === 'yt'));
    const src = isYt ? 'youtube' : 'anime';
    const cues = isYt ? ytCues : subCues;
    const dsIdx = anchor.closest('[data-sub-idx]')?.dataset?.subIdx;
    let idx = (dsIdx !== undefined && cues[+dsIdx]) ? +dsIdx : (isYt ? ytCueIdx : subCueIdx);
    if (idx < 0 || !cues[idx]) idx = Math.max(0, isYt ? ytMaxSeen : subMaxSeen);
    if (cues[idx]) return mineSubtitleCue(src, idx, triggerBtn, word, ctxOv);
  }
  // Standalone dictionary lookup (Word Map, Vocab Playground, AI Tutor)
  const seriesId = activeSeriesIdForDict() || '';
  const animeObj = seriesId ? getAnime(seriesId) : null;
  const payload = {
    source_kind: 'dict',
    source_id: seriesId,
    source_title: animeObj ? animeObj.title : 'Dictionary Lookup',
    episode_id: '',
    start_secs: 0,
    end_secs: 0,
    sentence: popMeta?.ctxInfo?.sentence || '',
    target_word: word,
    unknown_words: [word],
    screenshot_data_url: '',
  };
  if (ctxOv && ctxOv.contextual_meaning) {
    payload.contextual_meaning = ctxOv.contextual_meaning;
    if (ctxOv.reading) payload.contextual_reading = ctxOv.reading;
    if (ctxOv.pos) payload.contextual_pos = ctxOv.pos;
    if (ctxOv.mono_gloss) payload.contextual_mono = ctxOv.mono_gloss;
  }
  return submitMingoCard(payload, triggerBtn);
}

async function loadMingoCards() {
  try {
    const res = await api('/api/cards');
    mingoCards = res.cards || [];
    mingoCardsLoaded = true;
    rebuildMinedSentenceMap();
    syncCardsNavBadge(false);
    refreshVisibleSubAnkiStars();
    if (curTab === 'cards') renderCardsStudio(true);
  } catch (e) {
    if ($('#cs-rail-list')) $('#cs-rail-list').innerHTML = `<div style="padding:14px;font-size:12px;color:var(--faint)">Could not load cards</div>`;
  }
}
setTimeout(() => { if (!mingoCardsLoaded) loadMingoCards(); }, 900);

let mingoCardAudioRaf = 0;
function setCardPlayBtnVisual(btn, playing) {
  if (!btn) return;
  btn.classList.toggle('playing', playing);
  const ic = btn.querySelector('.cs-play-ic');
  if (ic) ic.innerHTML = playing ? IC_PAUSE : IC_PLAY;
  else btn.innerHTML = playing ? IC_PAUSE : IC_PLAY;
  if (!playing) {
    const prog = btn.querySelector('.cs-ring-prog');
    if (prog) prog.style.strokeDashoffset = '122.52';
  }
}

function toggleCardAudio(cardId, url, btn) {
  if (!url) return;
  cancelAnimationFrame(mingoCardAudioRaf);
  if (mingoCardAudio && mingoCardPlayingId === cardId && !mingoCardAudio.paused) {
    mingoCardAudio.pause();
    mingoCardPlayingId = null;
    setCardPlayBtnVisual(btn, false);
    return;
  }
  if (mingoCardAudio) { try { mingoCardAudio.pause(); } catch {} }
  $$('.cs-audio-play.playing, .cs-sent-play-btn.playing, .cmp-mcard-play.playing, .ca-play.playing').forEach(b => setCardPlayBtnVisual(b, false));
  const aud = new Audio(url);
  mingoCardAudio = aud;
  mingoCardPlayingId = cardId;
  setCardPlayBtnVisual(btn, true);

  const ringCirc = 122.52;
  const tickRing = () => {
    if (mingoCardAudio !== aud || aud.paused || aud.ended) return;
    const prog = btn?.querySelector('.cs-ring-prog');
    if (prog && aud.duration > 0 && isFinite(aud.duration)) {
      const frac = Math.max(0, Math.min(1, aud.currentTime / aud.duration));
      prog.style.strokeDashoffset = (ringCirc * (1 - frac)).toFixed(2);
    }
    mingoCardAudioRaf = requestAnimationFrame(tickRing);
  };
  aud.onended = () => {
    cancelAnimationFrame(mingoCardAudioRaf);
    mingoCardPlayingId = null;
    setCardPlayBtnVisual(btn, false);
  };
  aud.play().then(() => {
    mingoCardAudioRaf = requestAnimationFrame(tickRing);
  }).catch(() => {
    cancelAnimationFrame(mingoCardAudioRaf);
    mingoCardPlayingId = null;
    setCardPlayBtnVisual(btn, false);
  });
}

// Wire Card Studio interactions
(function initCardStudioEvents() {
  const form = $('#cs-form');
  if (!form) return;
  ['#cs-word', '#cs-reading', '#cs-pitch', '#cs-sentence', '#cs-translation', '#cs-source', '#cs-notes'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('input', () => {
      scheduleCardAutoSave();
      if (sel === '#cs-translation') {
        $('#cs-trans-wrap')?.classList.toggle('has-val', !!el.value.trim());
      }
      if (sel === '#cs-word' || sel === '#cs-sentence') renderCardSentenceFurigana(false);
      if (sel === '#cs-source') {
        const c = getSelectedCard();
        const lw = $('#cs-anime-logo-wrap');
        if (lw) lw.innerHTML = buildAnimeLogoSlotHtml({ ...(c || {}), source_title: el.value }, 'creator');
      }
    });
  });
  if ($('#cs-trans-fetch')) {
    $('#cs-trans-fetch').onclick = async () => {
      const card = getSelectedCard();
      const sent = ($('#cs-sentence')?.value || card?.sentence || '').trim();
      if (!sent && !card?.episode_id) { toast('Add a Japanese sentence first', true); return; }
      const btn = $('#cs-trans-fetch');
      const prev = btn.textContent;
      btn.disabled = true;
      btn.textContent = '…';
      try {
        const res = await api('/api/cards/translate-sentence', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sentence: sent,
            target_word: ($('#cs-word')?.value || card?.target_word || '').trim(),
            source_kind: card?.source_kind || '',
            source_id: card?.source_id || '',
            episode_id: card?.episode_id || '',
            start_secs: Number(card?.start_secs || 0),
            end_secs: Number(card?.end_secs || 0),
          }),
        });
        if (res.translation) {
          if ($('#cs-translation')) $('#cs-translation').value = res.translation;
          $('#cs-trans-wrap')?.classList.add('has-val');
          if ($('#cs-trans-wrap')) $('#cs-trans-wrap').hidden = false;
          scheduleCardAutoSave();
          toast(res.source === 'en_sub' ? 'Filled from English anime subtitles ✓' : 'Translated sentence ✓');
        } else {
          toast('No English translation found for this line', true);
        }
      } catch (err) {
        toast(err.message || 'Translation failed', true);
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    };
  }
  if ($('#cs-mono-toggle')) {
    $('#cs-mono-toggle').onclick = async () => {
      const next = $('#cs-mono-toggle').dataset.setMonoMode || 'manual';
      await setAnkiMonoMode(next);
      syncCardMonoToggle();
    };
  }
  if ($('#cs-anime-logo-wrap')) {
    $('#cs-anime-logo-wrap').onclick = () => {
      const mr = $('#cs-word-meta-row');
      if (!mr) return;
      mr.hidden = !mr.hidden;
      if (!mr.hidden) $('#cs-source')?.focus();
    };
  }
  const syncCardFuriSegUi = () => {
    $$('#s-card-furi-seg [data-card-furi]').forEach(b => {
      b.classList.toggle('on', (b.dataset.cardFuri === 'manual') === csSentFuriAll);
    });
  };
  syncCardFuriSegUi();
  if ($('#s-card-furi-seg')) {
    $('#s-card-furi-seg').addEventListener('click', e => {
      const b = e.target.closest('[data-card-furi]');
      if (!b) return;
      csSentFuriAll = b.dataset.cardFuri === 'manual';
      try { localStorage.setItem('sango_card_furi_all', csSentFuriAll ? '1' : '0'); } catch {}
      syncCardFuriSegUi();
      renderCardSentenceFurigana(false);
      toast(csSentFuriAll ? 'Card furigana: Manual (all words)' : 'Card furigana: Smart');
    });
  }
  if ($('#cs-word-lookup')) {
    $('#cs-word-lookup').onclick = async () => {
      const w = ($('#cs-word')?.value || '').trim();
      if (!w) { toast('Type a Japanese word first', true); return; }
      try {
        const res = await api(`/api/dict?q=${encodeURIComponent(w)}&lemma=${encodeURIComponent(w)}`);
        const top = (res.entries || [])[0];
        if (!top) { toast(`No JMdict entry for ${w}`, true); return; }
        if ($('#cs-reading')) $('#cs-reading').value = top.reading || '';
        if ($('#cs-pitch')) $('#cs-pitch').value = (top.pitch || []).join(', ');
        const firstRow = $('#cs-defs-list .cs-def-row');
        if (firstRow) {
          firstRow.querySelector('[data-df="word"]').value = top.word || w;
          firstRow.querySelector('[data-df="reading"]').value = top.reading || '';
          firstRow.querySelector('[data-df="pitch"]').value = (top.pitch || []).join(', ');
          const s0 = (top.senses || [])[0];
          firstRow.querySelector('[data-df="pos"]').value = s0 ? (s0.pos || []).slice(0, 2).join(', ') : '';
          firstRow.querySelector('[data-df="meaning"]').value = (top.senses || []).slice(0, 2).map(s => (s.defs || []).join('; ')).filter(Boolean).join(' / ');
        }
        updateCardPitchPreview();
        scheduleCardAutoSave();
        toast(`Filled from JMdict (${top.word || w})`);
      } catch (err) { toast(err.message || 'Lookup failed', true); }
    };
  }
  const toggleSentEdit = (editing) => {
    const ta = $('#cs-sentence');
    const rb = $('#cs-sent-ruby');
    const btn = $('#cs-sent-edit-btn');
    if (!ta || !rb) return;
    ta.hidden = !editing;
    rb.hidden = editing;
    if (btn) btn.textContent = editing ? 'Done' : 'Edit';
    if (editing) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    } else {
      renderCardSentenceFurigana(true);
    }
  };
  if ($('#cs-sent-edit-btn')) {
    $('#cs-sent-edit-btn').onclick = () => toggleSentEdit($('#cs-sentence')?.hidden);
  }
  if ($('#cs-sent-ruby')) {
    $('#cs-sent-ruby').addEventListener('click', e => {
      const tok = e.target.closest('.tok');
      if (tok) {
        const w = tok.dataset.word;
        const curSt = w ? getWordStatus(w, tok.dataset.autoign === '1') : '';
        if (isTapLookupDevice() || curSt === 'known') openDictPop(tok, e);
        else if (w && tok.dataset.annot !== '1') {
          setWordStatus(w, 'known');
        }
        return;
      }
      toggleSentEdit(true);
    });
    $('#cs-sent-ruby').addEventListener('pointerover', e => {
      if (e.pointerType === 'touch') return;
      const tok = e.target.closest('.tok');
      if (tok) {
        hoveredTokEl = tok;
        if (e.shiftKey || shiftHeld) openDictPop(tok, e);
      }
    });
    $('#cs-sent-ruby').addEventListener('dblclick', () => toggleSentEdit(true));
  }
  if ($('#cs-sentence')) {
    $('#cs-sentence').addEventListener('blur', () => toggleSentEdit(false));
  }
  if ($('#cs-word-display')) {
    $('#cs-word-display').onclick = () => {
      const mr = $('#cs-word-meta-row');
      if (!mr) return;
      mr.hidden = !mr.hidden;
      if (!mr.hidden) $('#cs-word')?.focus();
    };
  }
  if ($('#cs-word-done')) {
    $('#cs-word-done').onclick = () => {
      const mr = $('#cs-word-meta-row');
      if (mr) mr.hidden = true;
      updateCardPitchPreview();
    };
  }
  ['#cs-word', '#cs-reading', '#cs-pitch'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const mr = $('#cs-word-meta-row');
        if (mr) mr.hidden = true;
        updateCardPitchPreview();
      }
    });
  });
  if ($('#cs-deck-sel')) {
    $('#cs-deck-sel').onchange = async e => {
      const val = (e.target.value || '').trim();
      if (!val) return;
      const nextCfg = { ...getAnkiConfig(), deck: val };
      try {
        const res = await api('/api/config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ anki: nextCfg }),
        });
        if (res.config) state.config = res.config;
        syncAnkiSettingsUI();
        toast(`Deck set to "${val}"`);
      } catch (err) { toast(err.message || 'Could not switch deck', true); }
    };
  }
  if ($('#cs-furi-mode')) {
    $('#cs-furi-mode').onclick = () => {
      csSentFuriAll = !csSentFuriAll;
      $('#cs-furi-mode').textContent = csSentFuriAll ? 'All' : 'Smart';
      renderCardSentenceFurigana(false);
    };
  }
  $('#cs-defs-list').addEventListener('input', scheduleCardAutoSave);
  $('#cs-defs-list').addEventListener('click', async e => {
    const addBtn = e.target.closest('[data-df-add]');
    if (addBtn) {
      const row = createCardDefRowEl({ word: $('#cs-word')?.value || '', reading: $('#cs-reading')?.value || '' });
      const after = addBtn.closest('.cs-def-row');
      if (after && after.parentNode) after.after(row);
      else $('#cs-defs-list').appendChild(row);
      row.querySelector('[data-df="meaning"]')?.focus();
      scheduleCardAutoSave();
      return;
    }
    const langBtn = e.target.closest('[data-df-lang]');
    if (langBtn) {
      const row = langBtn.closest('.cs-def-row');
      if (!row) return;
      const isMonoInp = row.querySelector('[data-df="is_monolingual"]');
      const meanInp = row.querySelector('[data-df="meaning"]');
      const enInp = row.querySelector('[data-df="english_fallback"]');
      const posInp = row.querySelector('[data-df="pos"]');
      const pctInp = row.querySelector('[data-df="mono_comp_pct"]');
      const posTag = row.querySelector('.cs-def-pos-tag');
      const curMono = isMonoInp?.value === '1';
      const w = (row.querySelector('[data-df="word"]')?.value || $('#cs-word')?.value || '').trim();
      if (!w) { toast('Enter a target word first', true); return; }

      if (curMono) {
        // Switch JP -> EN! Cache JP def on the row so flipping back is instant
        row.dataset.jpCache = (meanInp?.value || '').trim();
        let enTxt = (enInp?.value || '').trim();
        if (!enTxt) {
          langBtn.disabled = true;
          langBtn.textContent = '…';
          try {
            const res = await api(`/api/dict?q=${encodeURIComponent(w)}&lemma=${encodeURIComponent(w)}`);
            const top = (res.entries || [])[0];
            if (top) {
              enTxt = (top.senses || []).slice(0, 3).map(s => (s.defs || []).slice(0, 3).join('; ')).filter(Boolean).join(' / ');
              const s0 = (top.senses || [])[0];
              if (s0 && posInp) posInp.value = (s0.pos || []).slice(0, 2).join(', ');
            }
          } catch {}
          langBtn.disabled = false;
        }
        if (isMonoInp) isMonoInp.value = '0';
        if (meanInp) {
          meanInp.value = enTxt || '';
          meanInp.classList.remove('jp');
        }
        if (posTag) {
          const p = (posInp?.value || '').trim();
          posTag.textContent = p === '国語' ? '' : p;
          posTag.classList.remove('mono');
        }
        const savedPct = parseInt(pctInp?.value || '0', 10) || 0;
        langBtn.textContent = savedPct > 0 ? `日本語 ${savedPct}%` : '日本語';
        langBtn.classList.remove('en');
        langBtn.title = `Switch to Japanese definition (国語辞典${savedPct > 0 ? ` · ${savedPct}% understood` : ''})`;
        scheduleCardAutoSave();
      } else {
        // Switch EN -> JP (国語辞典)! Preserve current English in english_fallback for Anki
        const curEn = (meanInp?.value || '').trim();
        if (curEn && enInp) enInp.value = curEn;
        let jpDef = (row.dataset.jpCache || '').trim();
        let pct = parseInt(pctInp?.value || '0', 10) || 0;
        if (!jpDef) {
          langBtn.disabled = true;
          langBtn.textContent = '…';
          try {
            const res = await api(`/api/dict?q=${encodeURIComponent(w)}&lemma=${encodeURIComponent(w)}`);
            const hit = (res.entries || []).find(e => e.mono_defs && e.mono_defs.length) || (res.entries || [])[0];
            if (!hit || !hit.mono_defs || !hit.mono_defs.length) {
              toast(`No 国語辞典 entry found for 「${w}」`, true);
              langBtn.disabled = false;
              langBtn.textContent = '日本語';
              return;
            }
            jpDef = hit.mono_defs.slice(0, 2).join(' ／ ');
            pct = typeof hit.mono_comp_pct === 'number' ? hit.mono_comp_pct : 0;
            const enGloss = (hit.senses || []).slice(0, 3).map(s => (s.defs || []).slice(0, 3).join('; ')).filter(Boolean).join(' / ');
            if (enInp && !enInp.value.trim() && enGloss) enInp.value = enGloss;
          } catch (err) {
            toast(err.message || 'Monolingual lookup failed', true);
            langBtn.disabled = false;
            langBtn.textContent = '日本語';
            return;
          }
          langBtn.disabled = false;
        }
        row.dataset.jpCache = jpDef;
        if (isMonoInp) isMonoInp.value = '1';
        if (pctInp) pctInp.value = String(pct);
        if (meanInp) {
          meanInp.value = jpDef;
          meanInp.classList.add('jp');
        }
        if (posTag) {
          posTag.textContent = pct > 0 ? `国語 ${pct}%` : '国語';
          posTag.classList.add('mono');
        }
        langBtn.textContent = 'EN';
        langBtn.classList.add('en');
        langBtn.title = 'Switch to English definition';
        scheduleCardAutoSave();
      }
      return;
    }
    const del = e.target.closest('[data-df-del]');
    if (del) {
      const list = $('#cs-defs-list');
      del.closest('.cs-def-row')?.remove();
      if (list && !list.querySelector('.cs-def-row')) {
        list.appendChild(createCardDefRowEl({ word: $('#cs-word')?.value || '', reading: $('#cs-reading')?.value || '' }));
      }
      scheduleCardAutoSave();
      return;
    }
  });
  if ($('#cs-add-def')) {
    $('#cs-add-def').onclick = () => {
      const row = createCardDefRowEl({ word: $('#cs-word')?.value || '', reading: $('#cs-reading')?.value || '' });
      $('#cs-defs-list').appendChild(row);
      row.querySelector('[data-df="meaning"]')?.focus();
    };
  }
  if ($('#cs-save-btn')) $('#cs-save-btn').onclick = () => saveActiveCard(true);
  if ($('#cs-back-btn')) $('#cs-back-btn').onclick = returnFromCardStudio;
  if ($('#cs-new-btn')) $('#cs-new-btn').onclick = createBlankCard;
  if ($('#cs-del-btn')) $('#cs-del-btn').onclick = deleteActiveCard;
  if ($('#cs-mode-toggle')) {
    $('#cs-mode-toggle').addEventListener('click', async e => {
      const btn = e.target.closest('[data-cs-mode]');
      if (!btn) return;
      const mode = btn.dataset.csMode;
      $$('#cs-mode-toggle [data-cs-mode]').forEach(b => b.classList.toggle('on', b.dataset.csMode === mode));
      const nextCfg = { ...getAnkiConfig(), card_mode: mode };
      api('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anki: nextCfg }) })
        .then(r => { if (r.config) state.config = r.config; }).catch(() => {});
      if (selectedCardId) await saveActiveCard(false, { card_mode: mode });
      toast(mode === 'audio' ? 'Audio card (listening front)' : 'Reading card (text front)');
    });
  }
  if ($('#cs-scope-toggle')) {
    $('#cs-scope-toggle').addEventListener('click', async e => {
      const btn = e.target.closest('[data-cs-scope]');
      if (!btn) return;
      const scope = btn.dataset.csScope;
      $$('#cs-scope-toggle [data-cs-scope]').forEach(b => b.classList.toggle('on', b.dataset.csScope === scope));
      const nextCfg = { ...getAnkiConfig(), card_scope: scope };
      api('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anki: nextCfg }) })
        .then(r => { if (r.config) state.config = r.config; }).catch(() => {});
      if (selectedCardId) await saveActiveCard(false, { card_scope: scope });
      toast(scope === 'vocab' ? 'Vocab card (word front)' : 'Sentence card (sentence front)');
    });
  }
  if ($('#cs-aud-play')) {
    $('#cs-aud-play').onclick = () => {
      const card = getSelectedCard();
      if (card?.audio_url) toggleCardAudio(card.id, card.audio_url, $('#cs-aud-play'));
    };
  }
  if ($('#cs-clr-aud')) $('#cs-clr-aud').onclick = () => saveActiveCard(true, { clear_audio: true });
  if ($('#cs-clr-img')) $('#cs-clr-img').onclick = () => saveActiveCard(true, { clear_image: true });
  if ($('#cs-up-img')) $('#cs-up-img').onclick = () => $('#cs-img-inp')?.click();
  $('#cs-img-inp').onchange = e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') saveActiveCard(true, { screenshot_data_url: reader.result });
    };
    reader.readAsDataURL(file);
  };
  // Clipboard screenshot paste (Cmd+V / Ctrl+V) directly into active card!
  document.addEventListener('paste', e => {
    if (curTab !== 'cards' || !selectedCardId) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const it of items) {
      if (it.type && it.type.startsWith('image/')) {
        const blob = it.getAsFile();
        if (!blob) continue;
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') saveActiveCard(true, { screenshot_data_url: reader.result });
        };
        reader.readAsDataURL(blob);
        break;
      }
    }
  });
  $('#cs-search').addEventListener('input', renderCardDeckRail);
  $('#cs-rail-list').addEventListener('click', async e => {
    const dmBtn = e.target.closest('[data-rail-dm]');
    if (dmBtn) {
      e.stopPropagation();
      const cid = dmBtn.dataset.railDm;
      if (cid === selectedCardId && cardSaveTimer) await saveActiveCard(false);
      const card = mingoCards.find(c => c.id === cid);
      if (card) openDmSharePop(dmBtn, { card_id: card.id }, `card 「${card.target_word || 'Card'}」`);
      return;
    }
    const delBtn = e.target.closest('[data-rail-del]');
    if (delBtn) {
      e.stopPropagation();
      await deleteCardById(delBtn.dataset.railDel);
      return;
    }
    const createBtn = e.target.closest('[data-rail-create]');
    if (createBtn) {
      e.stopPropagation();
      const cid = createBtn.dataset.railCreate;
      const card = mingoCards.find(c => c.id === cid);
      if (card) {
        if (cid === selectedCardId && cardSaveTimer) await saveActiveCard(false);
        createBtn.disabled = true;
        await pushCardToAnki(mingoCards.find(c => c.id === cid) || card, false);
        createBtn.disabled = false;
      }
      return;
    }
    const btn = e.target.closest('[data-sel-card]');
    if (!btn) return;
    const nextId = btn.dataset.selCard;
    if (nextId === selectedCardId) return;
    if (cardSaveTimer) await saveActiveCard(false);
    selectedCardId = nextId;
    renderCardsStudio(true);
  });
})();

/* ================= PROFILE COMPARE / VERSUS ARENA (#v-compare) ================= */
let compareData = null;
let compareTargetId = '';
let compareWordTab = 'only_them'; // 'only_them' | 'only_me' | 'shared_known' | 'shared_learning'
let compareCardSide = 'them';     // 'them' | 'me'
let compareRaceFlipped = false;   // false = 7-Day Immersion Race (front) | true = Head-to-Head (back)
let cmpFlexCursor = 0;            // Next index into wordList for ukabu replacement
let cmpFlexShown = new Set();     // Currently surfaced words in counterpart Flex stage
let cmpFlexDismissed = new Set(); // Dismissed (×) or already-sorted words in this session (never re-surface!)
let cmpThemFlexLimit = 18;
let cmpMeFlexLimit = 18;
let cmpThemFlexQuery = '';
let cmpMeFlexQuery = '';
let cmpMeFlexSort = (() => { try { return localStorage.getItem('sango.cmpMeFlexSort') || 'common'; } catch { return 'common'; } })(); // 'common' | 'rare'
let cmpThemFlexSort = (() => { try { return localStorage.getItem('sango.cmpThemFlexSort') || 'likely'; } catch { return 'likely'; } })(); // 'likely' | 'common' | 'rare'
const CMP_FLEX_STAGE_SIZE = 18;
const CMP_ME_FLEX_SIZE = 18;

function sortCmpFlexItems(list, sortMode) {
  if (!Array.isArray(list) || list.length <= 1 || !sortMode || sortMode === 'likely') return list;
  const rkOf = it => (it && typeof it === 'object' && it.freq_rank != null) ? Number(it.freq_rank) : null;
  const wOf = it => (typeof it === 'string' ? it : (it?.word || ''));
  if (sortMode === 'common') {
    return [...list].sort((a, b) => (rkOf(a) ?? 1e9) - (rkOf(b) ?? 1e9) || wOf(a).localeCompare(wOf(b), 'ja'));
  }
  if (sortMode === 'rare') {
    return [...list].sort((a, b) => (rkOf(b) ?? -1) - (rkOf(a) ?? -1) || wOf(a).localeCompare(wOf(b), 'ja'));
  }
  return list;
}

function filterCmpFlexItems(list, q) {
  const s = (q || '').trim().toLowerCase();
  if (!s) return list;
  return list.filter(it => {
    const w = (typeof it === 'string' ? it : (it.word || '')).toLowerCase();
    const rd = (typeof it === 'string' ? '' : (it.reading || '')).toLowerCase();
    const mn = (typeof it === 'string' ? '' : (it.meaning || '')).toLowerCase();
    return w.includes(s) || rd.includes(s) || mn.includes(s);
  });
}

function getCmpFlexEligibleList(tab = 'only_them') {
  const raw = compareData?.overlap?.[tab] || [];
  const filtered = raw.filter(it => {
    const w = typeof it === 'string' ? it : (it.word || '');
    if (!w || cmpFlexDismissed.has(w)) return false;
    if (tab === 'only_them' && vocab.known.has(w)) return false;
    return true;
  });
  return tab === 'only_them' ? sortCmpFlexItems(filtered, cmpThemFlexSort) : filtered;
}

function updateCmpOverlapCountsInPlace(w, newStatus) {
  const ov = compareData?.overlap;
  if (!ov || !compareData?.me || !compareData?.them) return;
  const wordOf = it => (typeof it === 'string' ? it : (it && it.word) || '');
  const rmWord = arr => {
    if (!Array.isArray(arr)) return null;
    const idx = arr.findIndex(it => wordOf(it) === w);
    if (idx >= 0) return arr.splice(idx, 1)[0];
    return null;
  };
  const hasWord = arr => Array.isArray(arr) && arr.some(it => wordOf(it) === w);

  if (newStatus === 'known') {
    const fromThem = rmWord(ov.only_them);
    if (fromThem) {
      ov.only_them_count = Math.max(0, (ov.only_them_count || 0) - 1);
      if (!hasWord(ov.shared_known)) {
        ov.shared_known_count = (ov.shared_known_count || 0) + 1;
        if (Array.isArray(ov.shared_known)) ov.shared_known.unshift(fromThem);
      }
      compareData.me.known_count = (compareData.me.known_count || 0) + 1;
    } else if (!hasWord(ov.shared_known) && !hasWord(ov.only_me)) {
      ov.only_me_count = (ov.only_me_count || 0) + 1;
      if (Array.isArray(ov.only_me)) ov.only_me.unshift({ word: w, likely: false });
      compareData.me.known_count = (compareData.me.known_count || 0) + 1;
    }
  } else {
    // Word unmarked from Known (learning / unknown / ignore)
    const fromShared = rmWord(ov.shared_known);
    if (fromShared) {
      ov.shared_known_count = Math.max(0, (ov.shared_known_count || 0) - 1);
      if (!hasWord(ov.only_them)) {
        ov.only_them_count = (ov.only_them_count || 0) + 1;
        if (Array.isArray(ov.only_them)) ov.only_them.unshift(fromShared);
      }
      compareData.me.known_count = Math.max(0, (compareData.me.known_count || 0) - 1);
    } else {
      const fromMe = rmWord(ov.only_me);
      if (fromMe) {
        ov.only_me_count = Math.max(0, (ov.only_me_count || 0) - 1);
        compareData.me.known_count = Math.max(0, (compareData.me.known_count || 0) - 1);
      }
    }
  }

  const union = (ov.only_me_count || 0) + (ov.shared_known_count || 0) + (ov.only_them_count || 0) || 1;
  const pct = Math.round(((ov.shared_known_count || 0) / union) * 100);
  ov.pct = pct;
  const shell = $('#cmp-shell');
  if (!shell) return;
  const thCntEl = shell.querySelector('[data-cmp-them-flex-cnt]');
  if (thCntEl) thCntEl.textContent = (ov.only_them_count || 0).toLocaleString();
  const meCntEl = shell.querySelector('[data-cmp-me-flex-cnt]');
  if (meCntEl) meCntEl.textContent = (ov.only_me_count || 0).toLocaleString();
  const pctEl = shell.querySelector('.cmp-ambient-pct');
  if (pctEl) pctEl.textContent = `${pct}%`;
  const subEl = shell.querySelector('.cmp-compat-sub');
  if (subEl) subEl.textContent = `${(ov.shared_known_count || 0).toLocaleString()} shared words · ${(ov.kanji_overlap || 0).toLocaleString()} shared kanji`;
}

// Smoothly patches a single Flex word in-place when marked via Dictionary popup or hotkeys (1-4)
// WITHOUT wiping #cmp-shell, re-fetching /api/compare, or reshuffling any other Flex words!
function syncCompareFlexWordInPlace(w, newStatus, altWord = '') {
  const keys = [...new Set([w, altWord].map(s => String(s || '').trim()).filter(Boolean))];
  if (!keys.length || !compareData?.overlap) return;
  const shell = $('#cmp-shell');
  // Prefer the exact key currently rendered in compareData / DOM
  const matchedKey = keys.find(k =>
    (shell && shell.querySelector(`.cmp-word-box [data-cal-chip="${CSS.escape(k)}"]`))
    || (compareData.overlap.only_them || []).some(it => (typeof it === 'string' ? it : it.word) === k)
    || (compareData.overlap.only_me || []).some(it => (typeof it === 'string' ? it : it.word) === k)
    || (compareData.overlap.shared_known || []).some(it => (typeof it === 'string' ? it : it.word) === k)
  ) || keys[0];

  updateCmpOverlapCountsInPlace(matchedKey, newStatus);
  if (!shell) return;
  if (newStatus === 'known') {
    const chip = keys.map(k => shell.querySelector(`.cmp-word-box [data-cal-chip="${CSS.escape(k)}"]`)).find(Boolean);
    if (chip && !chip.classList.contains('sinking')) {
      keys.forEach(k => cmpFlexDismissed.add(k));
      chip.classList.add('sinking');
      setTimeout(() => {
        const eligible = filterCmpFlexItems(getCmpFlexEligibleList('only_them'), cmpThemFlexQuery);
        const replacement = eligible.find(cand => {
          const cw = typeof cand === 'string' ? cand : (cand.word || '');
          return cw && !keys.includes(cw) && !cmpFlexShown.has(cw);
        }) || null;
        keys.forEach(k => cmpFlexShown.delete(k));
        if (replacement && chip.parentNode) {
          const rw = typeof replacement === 'string' ? replacement : (replacement.word || '');
          cmpFlexShown.add(rw);
          const tmp = document.createElement('div');
          tmp.innerHTML = buildCmpFlexChipHtml(replacement, 0);
          const fresh = tmp.firstElementChild;
          if (fresh) chip.replaceWith(fresh);
          else chip.classList.add('gone');
        } else {
          chip.classList.add('gone');
        }
      }, 360);
    }
  } else {
    // If unmarked from Your Flex, softly remove that single pill without rebuilding the grid
    for (const k of keys) {
      const meTok = shell.querySelector(`.cmp-flex-me-grid .tok[data-word="${CSS.escape(k)}"]`);
      if (meTok) meTok.remove();
    }
  }
}

function buildCmpFlexChipHtml(item, idx = 0) {
  const w = typeof item === 'string' ? item : (item.word || '');
  const mn = typeof item === 'string' ? '' : (item.meaning || '');
  const rk = typeof item === 'string' ? null : item.freq_rank;
  const tip = rk ? `#${rk}${mn ? ' · ' + mn : ''}` : mn;
  let html = renderCalChipHtml({ word: w }, `--stagger:${Math.min(idx, 20) * 24}ms`)
    .replace(/title="[^"]*"(\s+data-cal-no=)/, 'title="Don\'t know yet (skip)"$1');
  if (tip) {
    html = html.replace('class="ai-cal-mid tok"', `class="ai-cal-mid tok" title="${esc(tip)}"`);
  }
  return html;
}

function renderOrbitAvatarHtml(p, recentAnime = [], excludeIds = null, orbitKey = 'me') {
  const col = p.avatar_color || '#F59E0B';
  const items = (recentAnime || [])
    .filter(a => a && a.anime_id && a.thumb_url && (!excludeIds || !excludeIds.has(a.anime_id)))
    .slice(0, 6);
  const sats = items.length
    ? `<div class="cmp-orbit-ring" data-orbit-group="${esc(orbitKey)}" data-orbit-rx="52" data-orbit-ry="52" data-orbit-speed="0.22">${items.map((a, i) => {
        const baseRad = ((Math.PI * 2) / items.length) * i - Math.PI / 6;
        return `<div class="cmp-orbit-sat" data-orbit-item="${baseRad.toFixed(4)}" style="--f-col:${esc(col)}">
          <button type="button" class="cmp-orbit-sat-inner" data-cmp-media-kind="anime" data-cmp-media-id="${esc(a.anime_id)}" data-cmp-media-title="${esc(a.title || '')}" title="${esc(a.title || '')} · Recent 7d">
            <img src="${esc(a.thumb_url)}" alt="" loading="lazy">
          </button>
        </div>`;
      }).join('')}</div>`
    : '';
  return `<div class="cmp-av-orbit">${sats}${renderCompareAvatarHtml(p)}</div>`;
}

let cmpOrbitRaf = 0;
let cmpOrbitLastTs = 0;
const cmpOrbitState = {}; // group -> { angle, speedMul }

function startCompareOrbits() {
  if (cmpOrbitRaf) cancelAnimationFrame(cmpOrbitRaf);
  cmpOrbitLastTs = performance.now();
  const step = now => {
    const dt = Math.min(0.05, Math.max(0, (now - cmpOrbitLastTs) / 1000));
    cmpOrbitLastTs = now;
    const cmpPane = $('#cmp-shell');
    if (!cmpPane || (typeof isFrCmpVisible === 'function' && !isFrCmpVisible())) {
      cmpOrbitRaf = 0;
      return;
    }
    const groups = cmpPane.querySelectorAll('[data-orbit-group]');
    if (!groups.length) {
      cmpOrbitRaf = 0;
      return;
    }
    groups.forEach(grp => {
      const key = grp.dataset.orbitGroup;
      const rx = Number(grp.dataset.orbitRx) || 52;
      const ry = Number(grp.dataset.orbitRy) || 52;
      const baseSpeed = Number(grp.dataset.orbitSpeed) || 0.2;
      const isHero = key === 'shared';
      if (!cmpOrbitState[key]) cmpOrbitState[key] = { angle: 0, speedMul: 1 };
      const st = cmpOrbitState[key];
      const hovered = !!grp.querySelector(':hover');
      const targetMul = hovered ? 0.16 : 1.0;
      // Smooth exponential ease into slow-motion (ZERO pause, ZERO angle jump!)
      st.speedMul += (targetMul - st.speedMul) * Math.min(1, dt * 8);
      st.angle = (st.angle + baseSpeed * st.speedMul * dt) % (Math.PI * 2);

      grp.querySelectorAll('[data-orbit-item]').forEach(slot => {
        const base = Number(slot.dataset.orbitItem) || 0;
        const a = base + st.angle;
        const x = Math.cos(a) * rx;
        const y = Math.sin(a) * ry;
        if (isHero) {
          // Subtle 3D depth parallax as shared anime orbit around the 65% Synced Immersion Hero
          const depth = (Math.sin(a) + 1) / 2; // 0 = top/back, 1 = bottom/front
          const sc = 0.88 + depth * 0.20;
          slot.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${sc.toFixed(3)})`;
          slot.style.zIndex = depth > 0.45 ? '6' : '1';
        } else {
          slot.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
        }
      });
    });
    cmpOrbitRaf = requestAnimationFrame(step);
  };
  cmpOrbitRaf = requestAnimationFrame(step);
}

async function loadCompareView(forceTarget = null, silent = false) {
  if (forceTarget !== null) compareTargetId = forceTarget;
  const shell = $('#cmp-shell');
  if (!shell) return;
  if (!silent && (!compareData || (forceTarget !== null && compareData?.them?.id !== forceTarget))) {
    shell.innerHTML = `<div class="sub-empty-box">Loading comparison…</div>`;
  }
  try {
    const qs = compareTargetId ? `?target=${encodeURIComponent(compareTargetId)}` : '';
    compareData = await api('/api/compare' + qs);
    if (compareData?.them?.id) compareTargetId = compareData.them.id;
    renderCompareView(silent);
  } catch (e) {
    if (!silent) shell.innerHTML = `<div class="sub-empty-box">${esc(e.message || 'Could not load comparison')}</div>`;
  }
}

function renderCompareAvatarHtml(p, cls = 'cmp-av') {
  const col = p.avatar_color || '#F59E0B';
  const init = ((p.display_name || p.username || '?').trim()[0] || '?').toUpperCase();
  const inner = p.avatar_url
    ? `<img src="${esc(p.avatar_url)}" alt="">`
    : esc(init);
  return `<div class="${cls}" style="--f-col:${esc(col)};background:${esc(col)}">${inner}</div>`;
}

/* ================= UNIVERSAL ZOOM-AND-FADE LIQUID GLASS "CARD ARTIFACT" (EMPLOYED APP-WIDE!) ================= */
const IC_STOP_SQ = `<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5"/></svg>`;
let caActiveState = null; // { cardEl, btn, vid, aud, seq, abortCtrl }
let caPlaySeq = 0;

function stopActiveCardArtifact() {
  caPlaySeq++;
  const st = caActiveState;
  caActiveState = null;
  if (!st) return;
  if (st.abortCtrl) { try { st.abortCtrl.abort(); } catch {} }
  if (st.vid) {
    st.vid.oncanplaythrough = null;
    st.vid.onended = null;
    st.vid.onerror = null;
    try { st.vid.pause(); st.vid.removeAttribute('src'); st.vid.load(); } catch {}
  }
  if (st.aud) {
    st.aud.onended = null;
    st.aud.onerror = null;
    try { st.aud.pause(); } catch {}
  }
  if (st.btn) {
    st.btn.classList.remove('playing', 'is-clip-loading');
    st.btn.innerHTML = IC_PLAY;
    st.btn.title = 'Play scene';
  }
  if (st.cardEl) {
    st.cardEl.classList.remove('is-playing', 'is-vid-playing');
  }
}

function jumpFromCardArtifact(jumpBtn) {
  if (!jumpBtn) return;
  stopActiveCardArtifact();
  const kind = jumpBtn.dataset.caJumpKind || 'anime';
  const aid = jumpBtn.dataset.caJumpAid || '';
  const ep = jumpBtn.dataset.caJumpEp || '';
  const title = jumpBtn.dataset.caJumpTitle || '';
  const sec = Number(jumpBtn.dataset.caJumpSec || 0);
  if (kind === 'anime' && aid) {
    playAnime(aid, ep || null);
    setTab('subs');
    const targetSec = Math.max(0, sec - 0.15);
    const seekOnce = () => { try { audio.currentTime = targetSec; } catch {} };
    if (audio.readyState >= 1 && currentTrack?.ep?.id === ep) seekOnce();
    else audio.addEventListener('loadedmetadata', seekOnce, { once: true });
  } else if (kind === 'youtube' && aid) {
    openYtVideo({ id: aid, title: title || 'YouTube', has_subs: false });
  }
}

async function toggleCardArtifactPlay(btn) {
  if (!btn) return;
  const cardEl = btn.closest('.ca-card');
  if (!cardEl) return;

  // Toggle Stop cleanly if this exact card artifact is already playing or loading!
  if (caActiveState && caActiveState.cardEl === cardEl) {
    stopActiveCardArtifact();
    return;
  }

  // Stop any other Card Artifact, old card audio, floating hologram, or main player audio
  stopActiveCardArtifact();
  if (typeof closeClipPop === 'function' && clipPopOpen) closeClipPop(true);
  if (mingoCardAudio) { try { mingoCardAudio.pause(); } catch {} mingoCardPlayingId = null; }
  if (typeof audio !== 'undefined' && audio && !audio.paused) {
    try { audio.pause(); if (typeof renderDock === 'function') renderDock(); } catch {}
  }
  if (typeof ytAdapter !== 'undefined' && ytAdapter && ytAdapter.isPlaying && ytAdapter.isPlaying()) {
    try { ytAdapter.pause(); } catch {}
  }

  // Wake CoreAudio immediately on click
  if (typeof warmClipAudioEngine === 'function') warmClipAudioEngine();

  const kind = btn.dataset.caKind || '';
  const aid = btn.dataset.caAid || '';
  const ep = btn.dataset.caEp || '';
  const startS = Number(btn.dataset.caStart || 0);
  const endS = Number(btn.dataset.caEnd || 0);
  const audioUrl = btn.dataset.caAudio || '';
  const vid = cardEl.querySelector('.ca-vid');
  const seq = ++caPlaySeq;

  const fallbackAudioOnly = () => {
    if (seq !== caPlaySeq) return;
    btn.classList.remove('is-clip-loading');
    if (!audioUrl) { stopActiveCardArtifact(); return; }
    const aud = new Audio(audioUrl);
    caActiveState = { cardEl, btn, vid: null, aud, seq, abortCtrl: null };
    cardEl.classList.add('is-playing');
    cardEl.classList.remove('is-vid-playing');
    btn.classList.add('playing');
    btn.innerHTML = IC_STOP_SQ;
    btn.title = 'Stop';
    aud.onended = () => { if (seq === caPlaySeq) stopActiveCardArtifact(); };
    aud.onerror = () => { if (seq === caPlaySeq) stopActiveCardArtifact(); };
    aud.play().catch(() => { if (seq === caPlaySeq) stopActiveCardArtifact(); });
  };

  // Anime Card Artifacts use the exact same /api/clip/ backend (Japanese audio track only, 0.000s sync!)
  // and render live video inline inside the Card Artifact itself!
  if (kind === 'anime' && aid && ep && vid) {
    const qs = `start=${encodeURIComponent(String(startS))}&end=${encodeURIComponent(String(endS))}`;
    const url = `/api/clip/${encodeURIComponent(aid)}/${encodeURIComponent(ep)}?${qs}`;
    btn.classList.add('is-clip-loading');
    const ac = new AbortController();
    caActiveState = { cardEl, btn, vid, aud: null, seq, abortCtrl: ac };

    let blobUrl = (typeof clipBlobCache !== 'undefined') ? clipBlobCache.get(url) : null;
    if (!blobUrl) {
      try {
        const resp = await fetch(url, { signal: ac.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        if (seq !== caPlaySeq) return;
        blobUrl = URL.createObjectURL(blob);
        if (typeof cacheClipBlobUrl === 'function') cacheClipBlobUrl(url, blobUrl);
      } catch (err) {
        if (err?.name === 'AbortError' || seq !== caPlaySeq) return;
        fallbackAudioOnly();
        return;
      }
    }
    if (seq !== caPlaySeq) return;
    if (caActiveState) caActiveState.abortCtrl = null;

    let started = false;
    const launchInline = async () => {
      if (started || seq !== caPlaySeq) return;
      started = true;
      vid.oncanplaythrough = null;
      try { vid.currentTime = 0; } catch {}
      vid.muted = false;
      vid.volume = 1;
      try {
        await vid.play();
        // Wait briefly for the live audio clock tick before cross-fading in the scene
        await new Promise(resolve => {
          const t0 = performance.now();
          const tick = () => {
            if (seq !== caPlaySeq || !vid || vid.paused || (vid.readyState >= 3 && vid.currentTime >= 0.02) || performance.now() - t0 >= 900) return resolve();
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
      } catch {
        if (seq !== caPlaySeq) return;
        fallbackAudioOnly();
        return;
      }
      if (seq !== caPlaySeq) return;
      btn.classList.remove('is-clip-loading');
      btn.classList.add('playing');
      btn.innerHTML = IC_STOP_SQ;
      btn.title = 'Stop';
      cardEl.classList.add('is-playing', 'is-vid-playing');
    };

    vid.onended = () => { if (seq === caPlaySeq) stopActiveCardArtifact(); };
    vid.onerror = () => { if (seq === caPlaySeq) fallbackAudioOnly(); };
    vid.oncanplaythrough = launchInline;
    vid.preload = 'auto';
    vid.src = blobUrl;
    vid.load();
    if (vid.readyState >= 4) launchInline();
    return;
  }

  // YouTube / custom cards without local anime episode: play card audio with Liquid Glass Stop + Jump
  fallbackAudioOnly();
}

function renderCardArtifactHtml(c, opts = {}) {
  const inDm = !!opts.inDm;
  const isMe = !!opts.isMe;
  const fromAccount = opts.fromAccount || '';
  const owner = opts.owner || '';
  const pitchArr = Array.isArray(c.target_pitch) ? c.target_pitch : [];
  const hasSepRead = !!(c.target_reading && c.target_reading !== c.target_word);
  const wordHtml = c.target_word
    ? (!hasSepRead && pitchArr.length ? renderPitchKanaHtml(c.target_word, pitchArr) : esc(c.target_word))
    : '';
  const readHtml = hasSepRead
    ? `<span style="font-family:var(--font-jp);font-size:12.5px;color:var(--cool2);margin-left:5px">${pitchArr.length ? renderPitchKanaHtml(c.target_reading, pitchArr) : esc(c.target_reading)}</span>`
    : '';
  const defsHtml = (c.definitions || []).slice(0, 3).map(d =>
    `<div class="ca-def"><b>${esc(d.word || '')}</b>${esc(d.meaning || '')}</div>`
  ).join('');
  // Always render pure CSS zoom-and-fade from untouched original 16:9 screenshot (zero AI outpaint streaks!)
  const artHtml = c.image_url
    ? `<img class="ca-art-bleed" src="${esc(c.image_url)}" alt="" aria-hidden="true" loading="lazy" onerror="this.style.display='none'"><img class="ca-art-top" src="${esc(c.image_url)}" alt="" loading="lazy" onerror="this.style.display='none'">`
    : '';
  const hasAnimeClip = !!(c.source_kind === 'anime' && c.source_id && c.episode_id);
  const canPlay = !!(hasAnimeClip || c.audio_url);
  const canJump = !!(hasAnimeClip || (c.source_kind === 'youtube' && c.source_id));
  const playAttrs = [
    inDm ? `data-dm-play="${esc(c.id)}"` : `data-cmp-play="${esc(c.id)}"`,
    `data-ca-kind="${esc(c.source_kind || '')}"`,
    `data-ca-aid="${esc(c.source_id || '')}"`,
    `data-ca-ep="${esc(c.episode_id || '')}"`,
    `data-ca-start="${esc(String(c.start_secs || 0))}"`,
    `data-ca-end="${esc(String(c.end_secs || 0))}"`,
    `data-ca-audio="${esc(c.audio_url || '')}"`,
    `data-ca-title="${esc(c.source_title || '')}"`,
  ].join(' ');
  const openAttrs = inDm
    ? ''
    : `style="cursor:pointer" data-cmp-open-card="${esc(c.id)}" data-cmp-owner="${esc(owner)}" title="Click to open in Card Creator"`;
  const sentInner = inDm ? renderDmClickableJpText(c.sentence) : esc(c.sentence);
  const wordSpan = inDm
    ? `<span class="tok ca-word" data-word="${esc(c.target_word || '')}" data-surf="${esc(c.target_word || '')}" data-pos="" data-ctx="${esc(c.sentence || c.target_word || '')}" data-autoign="0">${wordHtml}</span>`
    : `<span class="ca-word">${wordHtml}</span>`;
  return `
    <article class="ca-card${inDm ? ' in-dm' : ''}" ${openAttrs}>
      ${artHtml}
      ${hasAnimeClip ? `<div class="ca-vid-layer" aria-hidden="true"><video class="ca-vid" playsinline preload="auto" disablepictureinpicture disableremoteplayback controlslist="nodownload nofullscreen noremoteplayback"></video></div>` : ''}
      <div class="ca-vignette"></div>
      <div class="ca-top-bar">
        ${c.source_title || c.source_id ? buildAnimeLogoSlotHtml(c, 'artifact') : '<span></span>'}
        <div class="ca-top-acts">
          ${inDm && !isMe ? `<button type="button" class="ca-clone-orb" data-dm-clone="${esc(c.id)}" data-dm-from="${esc(fromAccount)}" title="Save to My Deck" aria-label="Save to My Deck"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>` : ''}
          ${canPlay ? `<div class="ca-play-col">
            <button type="button" class="ca-play" ${playAttrs} title="Play scene">${IC_PLAY}</button>
            ${canJump ? `<button type="button" class="ca-jump-ep" data-ca-jump="1" data-ca-jump-kind="${esc(c.source_kind || 'anime')}" data-ca-jump-aid="${esc(c.source_id || '')}" data-ca-jump-ep="${esc(c.episode_id || '')}" data-ca-jump-sec="${esc(String(c.start_secs || 0))}" data-ca-jump-title="${esc(c.source_title || '')}" aria-label="Jump to episode">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
              <span class="ca-jump-lbl">Jump to Episode</span>
            </button>` : ''}
          </div>` : ''}
        </div>
      </div>
      <div class="ca-glass-tray">
        ${wordHtml ? `<div class="ca-word-row">${wordSpan}${readHtml}</div>` : ''}
        ${c.sentence ? `<div class="ca-sent">${sentInner}</div>` : ''}
        ${defsHtml ? `<div class="ca-defs">${defsHtml}</div>` : ''}
      </div>
    </article>`;
}

function renderCompareView(preserveScroll = false) {
  const shell = $('#cmp-shell');
  if (!shell || !compareData) return;
  const cmpPane = $('#fr-cmp-pane');
  const prevPaneY = cmpPane ? cmpPane.scrollTop : 0;
  const prevWinY = window.scrollY;
  const prevWordScrollY = shell.querySelector('.cmp-word-box')?.scrollTop || 0;
  const me = compareData.me;
  const them = compareData.them;

  if (!them) {
    shell.innerHTML = `<div class="sub-empty-box">Select a friend above to compare stats, word overlap, and Anki cards!</div>`;
    return;
  }

  const ov = compareData.overlap || {};
  const meCol = me.avatar_color || '#F59E0B';
  const thCol = them.avatar_color || '#6366F1';
  const fmtHrs = s => {
    const m = Math.round((Number(s) || 0) / 60);
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60), rem = m % 60;
    return rem ? `${h}h ${rem}m` : `${h}h`;
  };

  // Tug-of-war head-to-head rows
  const tugMetrics = [
    { lbl: 'Total Immersion', a: me.total_secs, b: them.total_secs, fa: fmtHrs(me.total_secs), fb: fmtHrs(them.total_secs) },
    { lbl: 'Last 7 Days', a: me.week_secs, b: them.week_secs, fa: fmtHrs(me.week_secs), fb: fmtHrs(them.week_secs) },
    { lbl: 'Current Streak', a: me.streak_days, b: them.streak_days, fa: `${me.streak_days}d`, fb: `${them.streak_days}d` },
    { lbl: 'Known Words', a: me.known_count, b: them.known_count, fa: me.known_count.toLocaleString(), fb: them.known_count.toLocaleString() },
    { lbl: 'Unique Kanji Known', a: me.kanji_known, b: them.kanji_known, fa: me.kanji_known.toLocaleString(), fb: them.kanji_known.toLocaleString() },
    { lbl: 'Anki Cards Mined', a: me.cards_count, b: them.cards_count, fa: String(me.cards_count), fb: String(them.cards_count) },
    { lbl: 'Episodes Completed', a: me.episodes_completed, b: them.episodes_completed, fa: String(me.episodes_completed), fb: String(them.episodes_completed) },
  ];
  const tugHtml = tugMetrics.map(m => {
    const sum = (m.a || 0) + (m.b || 0);
    const lp = sum > 0 ? Math.max(4, Math.min(96, Math.round((m.a / sum) * 100))) : 50;
    const rp = 100 - lp;
    return `
      <div class="cmp-tug-row">
        <div class="cmp-tug-top">
          <span class="cmp-tug-v${m.a > m.b ? ' win' : ''}">${esc(m.fa)}</span>
          <span class="cmp-tug-lbl">${esc(m.lbl)}</span>
          <span class="cmp-tug-v${m.b > m.a ? ' win' : ''}">${esc(m.fb)}</span>
        </div>
        <div class="cmp-tug-bar">
          <div class="cmp-tug-l" style="width:${lp}%;background:${esc(meCol)}"></div>
          <div class="cmp-tug-r" style="width:${rp}%;background:${esc(thCol)}"></div>
        </div>
      </div>`;
  }).join('');

  // 7-day Immersion Race — Cumulative Total Week Duration at 4-hour Sub-Day Resolution + Faint Background Ghost Racers!
  const bMe = Array.isArray(me.race_7d_bins) && me.race_7d_bins.length ? me.race_7d_bins : null;
  const bTh = Array.isArray(them.race_7d_bins) && them.race_7d_bins.length ? them.race_7d_bins : null;
  const useSubDay = !!(bMe && bMe.length >= 12);
  const srcMe = useSubDay ? bMe : (me.daily_7d || []);
  const srcTh = useSubDay
    ? (bTh && bTh.length === bMe.length ? bTh : bMe.map(() => ({ secs: 0 })))
    : ((them.daily_7d || []).length === (me.daily_7d || []).length ? (them.daily_7d || []) : (me.daily_7d || []).map(() => ({ secs: 0 })));
  const calcCumulative = arr => {
    let acc = 0;
    return arr.map(d => {
      acc += (d?.secs || 0) / 60;
      return acc;
    });
  };
  const cumMe = calcCumulative(srcMe);
  const cumTh = calcCumulative(srcTh);
  const rawGhosts = Array.isArray(compareData.ghost_race_profiles) ? compareData.ghost_race_profiles : [];
  const ghostSeries = rawGhosts.map(g => {
    const bG = Array.isArray(g.race_7d_bins) && g.race_7d_bins.length ? g.race_7d_bins : null;
    const srcG = useSubDay
      ? (bG && bG.length === srcMe.length ? bG : srcMe.map(() => ({ secs: 0 })))
      : ((g.daily_7d || []).length === srcMe.length ? g.daily_7d : srcMe.map(() => ({ secs: 0 })));
    const cumG = calcCumulative(srcG);
    const endMins = cumG.length ? cumG[cumG.length - 1] : 0;
    return { p: g, col: g.avatar_color || '#94A3B8', cum: cumG, endMins };
  });
  const maxMa = Math.max(15, ...cumMe, ...cumTh, ...ghostSeries.map(g => g.endMins));
  const W = 800, H = 186, padL = 14, padR = 30, padT = 18, padB = 28;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const ptX = i => padL + (srcMe.length > 1 ? (i / (srcMe.length - 1)) * plotW : plotW / 2);
  const ptY = v => padT + plotH - (Math.max(0, v) / maxMa) * plotH;
  // Monotone-clamped smooth curve (never dips backward on a cumulative race!)
  const smoothPath = vals => {
    if (!vals.length) return '';
    const pts = vals.map((v, i) => [ptX(i), ptY(v)]);
    let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = pts[i], p2 = pts[i + 1];
      const mx = (p1[0] + p2[0]) / 2;
      d += ` C ${mx.toFixed(1)} ${p1[1].toFixed(1)}, ${mx.toFixed(1)} ${p2[1].toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  };
  const pathMe = smoothPath(cumMe);
  const pathTh = smoothPath(cumTh);
  const baseY = (padT + plotH).toFixed(1);
  const areaMe = pathMe ? `${pathMe} L ${ptX(cumMe.length - 1).toFixed(1)} ${baseY} L ${ptX(0).toFixed(1)} ${baseY} Z` : '';
  const areaTh = pathTh ? `${pathTh} L ${ptX(cumTh.length - 1).toFixed(1)} ${baseY} L ${ptX(0).toFixed(1)} ${baseY} Z` : '';
  const gridLines = [0.25, 0.5, 0.75, 1].map(f => {
    const y = (padT + plotH * (1 - f)).toFixed(1);
    const mins = Math.round(maxMa * f);
    const lbl = mins >= 60 ? `${(mins / 60).toFixed(1)}h` : `${mins}m`;
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--svg-grid)" stroke-dasharray="3 4"/>
            <text x="${W - padR}" y="${(Number(y) - 3).toFixed(1)}" text-anchor="end" fill="var(--svg-muted)" font-size="9.5" font-weight="700">${lbl}</text>`;
  }).join('');
  // Day boundary ticks + interactive hover hit targets across all 42 sub-day points
  const seenDays = new Set();
  const firstZeroIdx = useSubDay ? srcMe.findIndex((d, idx) => idx > 0 && d.hour === 0) : -1;
  const maTicksAndHits = srcMe.map((d, i) => {
    const x = ptX(i).toFixed(1);
    const dayLbl = useSubDay ? (d.day_label || '') : (d.label || '');
    const allowFirstLbl = i === 0 && (!useSubDay || firstZeroIdx < 0 || firstZeroIdx >= 4);
    const showDayLabel = !useSubDay || (d.hour === 0 && !seenDays.has(dayLbl)) || (allowFirstLbl && !seenDays.has(dayLbl));
    if (showDayLabel && dayLbl) seenDays.add(dayLbl);
    const hrStr = useSubDay ? ` ${String(d.hour ?? 0).padStart(2, '0')}:00` : '';
    const tip = `${d.date}${hrStr} · ${me.display_name}: ${fmtHrs(Math.round(cumMe[i] * 60))} total${d.secs ? ` (+${fmtHrs(d.secs)})` : ''} · ${them.display_name}: ${fmtHrs(Math.round(cumTh[i] * 60))} total${srcTh[i]?.secs ? ` (+${fmtHrs(srcTh[i].secs)})` : ''}`;
    const dayGuide = (useSubDay && d.hour === 0 && i > 0)
      ? `<line x1="${x}" y1="${padT}" x2="${x}" y2="${baseY}" stroke="var(--svg-grid)"/>`
      : '';
    const xLbl = showDayLabel
      ? `<text x="${x}" y="${H - 6}" text-anchor="middle" fill="var(--svg-muted)" font-size="10.5" font-weight="700">${esc(dayLbl)}</text>`
      : '';
    return `<g>${dayGuide}<title>${esc(tip)}</title><rect x="${(Number(x) - 9).toFixed(1)}" y="${padT}" width="18" height="${plotH}" fill="transparent"/>${xLbl}</g>`;
  }).join('');
  // Profile icons leading the helm of BOTH primary lines + faint background ghost racers (much like Rank Graph!)
  const lastIdx = Math.max(0, srcMe.length - 1);
  const lastX = ptX(lastIdx);
  let yHelmMe = cumMe.length ? ptY(cumMe[lastIdx]) : (padT + plotH);
  let yHelmTh = cumTh.length ? ptY(cumTh[lastIdx]) : (padT + plotH);
  if (Math.abs(yHelmMe - yHelmTh) < 20) {
    if (yHelmMe <= yHelmTh) { yHelmMe = Math.max(padT + 8, yHelmMe - 10); yHelmTh = Math.min(padT + plotH - 4, yHelmTh + 10); }
    else { yHelmTh = Math.max(padT + 8, yHelmTh - 10); yHelmMe = Math.min(padT + plotH - 4, yHelmMe + 10); }
  }
  // Build faint background ghost curves & icons for all other users
  const ghostCurvesSvg = [];
  const ghostPlaced = ghostSeries.map((g, idx) => {
    const gPath = smoothPath(g.cum);
    const z = ghostSeries.length > 1 ? idx / Math.max(1, ghostSeries.length - 1) : 0.35;
    const op = Math.max(0.24, 0.42 - z * 0.14).toFixed(2);
    const avOp = Math.max(0.38, 0.56 - z * 0.14).toFixed(2);
    const scale = (0.88 - z * 0.10).toFixed(2);
    const blur = (0.25 + z * 0.35).toFixed(2) + 'px';
    if (gPath) {
      ghostCurvesSvg.push(
        `<path class="cmp-race-ghost-curve" data-cmp-gcurve="${esc(g.p.id)}" d="${gPath}" fill="none" stroke="${esc(g.col)}" stroke-width="${(1.8 - z * 0.35).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}" filter="url(#cmpRaceDepthBlur)"/>`
      );
    }
    const rawY = g.cum.length ? ptY(g.cum[lastIdx]) : (padT + plotH);
    // Subtle horizontal stagger behind primary helm so icons at 0m or identical totals never stack invisibly!
    const xOff = Math.max(padL + 24, lastX - 18 - (idx % 3) * 14);
    return { g, rawY, y: rawY, x: xOff, avOp, scale, blur, idx };
  });
  // Soft vertical de-collision among ghost avatars
  ghostPlaced.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ghostPlaced.length; i++) {
    if (Math.abs(ghostPlaced[i].y - ghostPlaced[i - 1].y) < 16 && Math.abs(ghostPlaced[i].x - ghostPlaced[i - 1].x) < 16) {
      ghostPlaced[i].y = Math.min(padT + plotH - 2, ghostPlaced[i - 1].y + 16);
    }
  }
  const ghostHelmsHtml = srcMe.length
    ? ghostPlaced.map(({ g, y, x, avOp, scale, blur, idx }) => {
        const p = g.p;
        const init = ((p.display_name || p.username || '?')[0] || '?').toUpperCase();
        const inner = p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(init);
        const xPct = (x / W) * 100;
        const yPct = (y / H) * 100;
        const hrsLbl = fmtHrs(Math.round((g.endMins || 0) * 60));
        return `<button type="button" class="cmp-race-ghost" data-cmp-ghost="${esc(p.id)}" style="left:${xPct.toFixed(2)}%;top:${yPct.toFixed(2)}%;--z-scale:${scale};--z-op:${avOp};--z-blur:${blur};--z-idx:${5 - Math.min(idx, 4)}" aria-label="${esc(p.display_name || p.username)} · ${hrsLbl} (7d)">
          <span class="rk-slide-pill">
            <span class="rk-sp-name">${esc(p.display_name || p.username)}</span>
            <span class="rk-sp-known">${esc(hrsLbl)}</span>
            <span class="rk-sp-go">Compare →</span>
          </span>
          <span class="rk-3d-av" style="background:${esc(g.col)};--rk-c:${esc(g.col)}">${inner}</span>
        </button>`;
      }).join('')
    : '';
  const makeHelmAv = (p, col, yPos, minsTotal) => {
    const init = ((p.display_name || p.username || '?')[0] || '?').toUpperCase();
    const inner = p.avatar_url ? `<img src="${esc(p.avatar_url)}" alt="">` : esc(init);
    return `<div class="cmp-helm-av" style="left:${((lastX / W) * 100).toFixed(2)}%;top:${((yPos / H) * 100).toFixed(2)}%;--helm-c:${esc(col)};background:${esc(col)}" title="${esc(p.display_name || p.username)} · ${fmtHrs(Math.round((minsTotal || 0) * 60))} (7d)">${inner}</div>`;
  };
  const cmpHelmsHtml = srcMe.length
    ? ghostHelmsHtml + makeHelmAv(them, thCol, yHelmTh, cumTh[lastIdx]) + makeHelmAv(me, meCol, yHelmMe, cumMe[lastIdx])
    : '';
  const chart7dSvg = `
    <div class="cmp-ma-wrap">
      ${cmpHelmsHtml}
      <svg class="cmp-ma-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <filter id="cmpRaceDepthBlur" x="-10%" y="-10%" width="120%" height="120%">
            <feGaussianBlur stdDeviation="0.55"/>
          </filter>
          <linearGradient id="maGradMe" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${esc(meCol)}" stop-opacity="0.30"/>
            <stop offset="100%" stop-color="${esc(meCol)}" stop-opacity="0.0"/>
          </linearGradient>
          <linearGradient id="maGradTh" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${esc(thCol)}" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="${esc(thCol)}" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        ${gridLines}
        ${ghostCurvesSvg.join('')}
        ${areaTh ? `<path d="${areaTh}" fill="url(#maGradTh)"/>` : ''}
        ${areaMe ? `<path d="${areaMe}" fill="url(#maGradMe)"/>` : ''}
        ${pathTh ? `<path d="${pathTh}" fill="none" stroke="${esc(thCol)}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        ${pathMe ? `<path d="${pathMe}" fill="none" stroke="${esc(meCol)}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        ${maTicksAndHits}
      </svg>
    </div>`;

  // Shared anime list for hero orbit (Shared Media section removed — orbiting covers carry shared anime cleanly!)
  const shows = (compareData.shared_shows || []).filter(s => s.anime_id !== 'example-japanese-stories' && (s.title || '').toLowerCase() !== 'japanese stories');
  const animeShows = shows.filter(s => !(s.kind === 'youtube' || (s.title || '').startsWith('YT · ')));

  // Left Wing (Your Flex — pure Liquid Glass pills, NO × or ✓ because you already know them! Searchable, sortable + expandable to ALL words!)
  const myFlexAll = sortCmpFlexItems(filterCmpFlexItems(ov.only_me || [], cmpMeFlexQuery), cmpMeFlexSort);
  const myFlexList = myFlexAll.slice(0, cmpMeFlexLimit);
  const myFlexRem = Math.max(0, myFlexAll.length - myFlexList.length);
  const myFlexHtml = myFlexList.length
    ? myFlexList.map((item, idx) => {
        const w = typeof item === 'string' ? item : (item.word || '');
        const mn = typeof item === 'string' ? '' : (item.meaning || '');
        const rk = typeof item === 'string' ? null : item.freq_rank;
        const tip = rk ? `#${rk}${mn ? ' · ' + mn : ''}` : mn;
        return `<span class="cmp-lg-pill tok" data-word="${esc(w)}" data-surf="${esc(w)}" data-pos="" data-ctx="${esc(w)}" data-autoign="0" style="--stagger:${Math.min(idx, 18) * 18}ms" title="${esc(tip)}">${esc(w)}</span>`;
      }).join('')
    : `<div style="grid-column:1/-1;font-size:12px;color:var(--faint);padding:8px 2px">${cmpMeFlexQuery ? 'No matching words.' : 'No unique known words yet.'}</div>`;

  // Right Wing (Counterpart's Flex — Liquid Glass × / word / ✓ pills ranked most ought-to-know -> least! Searchable + expandable to ALL words!)
  const themFlexAll = filterCmpFlexItems(getCmpFlexEligibleList('only_them'), cmpThemFlexQuery);
  cmpFlexShown = new Set();
  const stageSlice = themFlexAll.slice(0, cmpThemFlexLimit);
  const themFlexRem = Math.max(0, themFlexAll.length - stageSlice.length);
  cmpFlexCursor = stageSlice.length;
  stageSlice.forEach(it => cmpFlexShown.add(typeof it === 'string' ? it : (it.word || '')));
  const themFlexHtml = stageSlice.length
    ? stageSlice.map((item, idx) => buildCmpFlexChipHtml(item, Math.min(idx, 18))).join('')
    : `<div style="grid-column:1/-1;font-size:12px;color:var(--faint);padding:8px 2px">${cmpThemFlexQuery ? 'No matching words.' : `You know everything ${esc(them.display_name)} knows!`}</div>`;

  // Card Exchange (Universal Zoom-and-Fade Liquid Glass Card Artifacts!)
  const showingThem = compareCardSide === 'them';
  const cardsList = showingThem ? (compareData.their_cards || []) : (compareData.my_cards || []);
  const cardsHtml = cardsList.length
    ? cardsList.map(c => renderCardArtifactHtml(c, { inDm: false, owner: showingThem ? them.id : 'me' })).join('')
    : `<div style="grid-column:1/-1;padding:24px 8px;text-align:center;font-size:12.5px;color:var(--faint)">${showingThem ? `${esc(them.display_name)} hasn't mined any cards yet.` : `You haven't mined any cards yet.`}</div>`;

  const meRk = me.rank || computeImmersionRank(me.known_count || 0);
  const thRk = them.rank || computeImmersionRank(them.known_count || 0);
  const fmtRankJp = rk => `${rk.jp || ''}${rk.sub ? ' ' + rk.sub : ''}`.trim();
  const syncPct = Math.max(0, Math.min(100, Number(ov.pct ?? 0)));
  // Dynamic ambient sync bridge color driven by synced immersion percentage — furnishes the ENTIRE page!
  const syncCol = syncPct >= 80 ? '#34D399'
    : (syncPct >= 60 ? '#818CF8'
      : (syncPct >= 40 ? '#38BDF8'
        : (syncPct >= 20 ? '#A78BFA' : '#64748B')));
  const syncMix = `${Math.round(18 + (syncPct / 100) * 32)}%`;

  const frShell = $('#fr-shell');
  [frShell, cmpPane].forEach(el => {
    if (!el) return;
    el.classList.add('has-sync-bg');
    el.style.setProperty('--l-col', meCol);
    el.style.setProperty('--r-col', thCol);
    el.style.setProperty('--sync-col', syncCol);
    el.style.setProperty('--sync-mix', syncMix);
  });

  // Shared anime orbit strictly around the center Synced Immersion hero — excluded from personal PFP orbits (zero duplicates!)
  const sharedAnimeOrbs = animeShows.filter(s => s.thumb_url).slice(0, 8);
  const sharedAnimeIds = new Set(sharedAnimeOrbs.map(s => s.anime_id));
  const heroFloatsHtml = sharedAnimeOrbs.length
    ? `<div class="cmp-hero-floats" data-orbit-group="shared" data-orbit-rx="168" data-orbit-ry="56" data-orbit-speed="0.18">${sharedAnimeOrbs.map((s, i) => {
        const baseRad = ((Math.PI * 2) / sharedAnimeOrbs.length) * i - Math.PI / 4;
        return `<div class="cmp-hero-orb-slot" data-orbit-item="${baseRad.toFixed(4)}">
          <button type="button" class="cmp-hero-orb" data-cmp-media-kind="anime" data-cmp-media-id="${esc(s.anime_id)}" data-cmp-media-title="${esc(s.title || '')}" title="Shared: ${esc(s.title || '')}">
            <img src="${esc(s.thumb_url)}" alt="" loading="lazy">
          </button>
        </div>`;
      }).join('')}</div>`
    : '';

  shell.innerHTML = `
    <div class="cmp-hero" style="--l-col:${esc(meCol)};--r-col:${esc(thCol)};--sync-col:${syncCol};--sync-mix:${syncMix}">
      <div class="cmp-fighter">
        ${renderOrbitAvatarHtml(me, me.recent_7d_anime || [], sharedAnimeIds, 'me')}
        <div style="min-width:0;flex:1">
          <div class="cmp-name-row">
            <span class="cmp-fname">${esc(me.display_name)}</span>
            <span class="rank-pill" style="--rk-c:${esc(meRk.color || '#38BDF8')}">${esc(fmtRankJp(meRk))}</span>
          </div>
          <div class="cmp-arch-sub" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <button type="button" class="cmp-known-explore-btn" data-open-known-explorer="${esc(me.id)}" title="Explore all ${meRk.known_count.toLocaleString()} of your known words">${meRk.known_count.toLocaleString()}語 ↗</button>
            ${meRk.to_next > 0 ? `<span>あと${meRk.to_next.toLocaleString()}語</span>` : ''}
          </div>
          <div class="rank-bar-track"><div class="rank-bar-fill" style="width:${meRk.pct || 0}%;background:${esc(meRk.color || '#38BDF8')}"></div></div>
        </div>
      </div>

      <div class="cmp-vs-mid">
        ${heroFloatsHtml}
        <div class="cmp-ambient-pct">${syncPct}%</div>
        <div class="cmp-compat-lbl">${esc(ov.title || 'Vocab Overlap')}</div>
        <div class="cmp-compat-sub">${(ov.shared_known_count || 0).toLocaleString()} shared words · ${(ov.kanji_overlap || 0).toLocaleString()} shared kanji</div>
        <button type="button" class="cmp-known-explore-btn" data-open-known-explorer="${esc(them.id)}" style="margin-top:6px" title="Browse everyone's complete known word lists">Explore Known Lists ↗</button>
      </div>

      <div class="cmp-fighter right">
        ${renderOrbitAvatarHtml(them, them.recent_7d_anime || [], sharedAnimeIds, 'them')}
        <div style="min-width:0;flex:1">
          <div class="cmp-name-row">
            <span class="cmp-fname">${esc(them.display_name)}</span>
            <span class="rank-pill" style="--rk-c:${esc(thRk.color || '#38BDF8')}">${esc(fmtRankJp(thRk))}</span>
          </div>
          <div class="cmp-arch-sub" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end">
            ${thRk.to_next > 0 ? `<span>あと${thRk.to_next.toLocaleString()}語</span>` : ''}
            <button type="button" class="cmp-known-explore-btn" data-open-known-explorer="${esc(them.id)}" title="Explore all ${thRk.known_count.toLocaleString()} of ${esc(them.display_name)}'s known words">${thRk.known_count.toLocaleString()}語 ↗</button>
          </div>
          <div class="rank-bar-track"><div class="rank-bar-fill" style="width:${thRk.pct || 0}%;background:${esc(thRk.color || '#38BDF8')}"></div></div>
        </div>
      </div>
    </div>

    <div class="cmp-flip-stage">
      <div class="cmp-flip-inner${compareRaceFlipped ? ' flipped' : ''}" id="cmp-flip-inner">
        <section class="cmp-flip-face front" data-cmp-flip="1" title="Click to flip to Head-to-Head">
          <div class="cmp-card-head">
            <span class="cmp-card-title">7-Day Immersion Race</span>
            <div class="cmp-flip-head-r">
              <span style="font-size:11.5px;color:var(--faint)">
                <b style="color:${esc(meCol)}">${fmtHrs(me.week_secs)}</b> vs <b style="color:${esc(thCol)}">${fmtHrs(them.week_secs)}</b>
              </span>
              <button type="button" class="cmp-flip-btn" data-cmp-flip="1" aria-label="Flip to Head-to-Head">
                <span>Head-to-Head</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
              </button>
            </div>
          </div>
          ${chart7dSvg}
        </section>

        <section class="cmp-flip-face back" data-cmp-flip="1" title="Click to flip back to 7-Day Immersion Race">
          <div class="cmp-card-head">
            <span class="cmp-card-title">Head-to-Head</span>
            <div class="cmp-flip-head-r">
              <button type="button" class="cmp-flip-btn" data-cmp-flip="1" aria-label="Flip to 7-Day Immersion Race">
                <span>7-Day Race</span>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
              </button>
            </div>
          </div>
          <div class="cmp-tug">${tugHtml}</div>
        </section>
      </div>
    </div>

    <div class="cmp-flex-wings">
      <div class="cmp-flex-wing" style="--wing-col:${esc(meCol)}">
        <div class="cmp-flex-wing-hd">
          <div class="cmp-flex-wing-meta">
            <span class="cmp-flex-wing-title">Your Flex</span>
            <span class="cmp-flex-wing-cnt">${(ov.only_me_count || 0).toLocaleString()}</span>
          </div>
          <div class="cmp-flex-wing-ctrls">
            <select id="cmp-me-flex-sort" class="ke-sort cmp-flex-sort" aria-label="Sort your flex words" title="Sort your flex words">
              <option value="common"${cmpMeFlexSort === 'common' ? ' selected' : ''}>Most Common</option>
              <option value="rare"${cmpMeFlexSort === 'rare' ? ' selected' : ''}>Rarest First</option>
            </select>
            <input type="search" id="cmp-me-flex-q" class="cmp-flex-q" value="${esc(cmpMeFlexQuery)}" placeholder="Search…">
          </div>
        </div>
        <div class="cmp-flex-me-grid">${myFlexHtml}</div>
        ${(myFlexRem > 0 || cmpMeFlexLimit > CMP_ME_FLEX_SIZE) ? `
          <div class="cmp-flex-foot">
            ${myFlexRem > 0 ? `<button type="button" class="yt-pill" data-cmp-me-more="60">Show +${Math.min(60, myFlexRem)} more</button>` : ''}
            ${myFlexRem > 0 ? `<button type="button" class="yt-pill" data-cmp-me-more="all">Show All (${myFlexAll.length.toLocaleString()})</button>` : ''}
            ${cmpMeFlexLimit > CMP_ME_FLEX_SIZE ? `<button type="button" class="yt-pill" data-cmp-me-more="reset">Collapse</button>` : ''}
          </div>` : ''}
      </div>

      <div class="cmp-flex-wing right" style="--wing-col:${esc(thCol)}">
        <div class="cmp-flex-wing-hd">
          <div class="cmp-flex-wing-meta">
            <span class="cmp-flex-wing-title">${esc(them.display_name)}'s Flex</span>
            <span class="cmp-flex-wing-cnt" data-cmp-them-flex-cnt="1">${(ov.only_them_count || 0).toLocaleString()}</span>
          </div>
          <div class="cmp-flex-wing-ctrls">
            <select id="cmp-them-flex-sort" class="ke-sort cmp-flex-sort" aria-label="Sort ${esc(them.display_name)}'s flex words" title="Sort flex words">
              <option value="likely"${cmpThemFlexSort === 'likely' ? ' selected' : ''}>Likely Known</option>
              <option value="common"${cmpThemFlexSort === 'common' ? ' selected' : ''}>Most Common</option>
              <option value="rare"${cmpThemFlexSort === 'rare' ? ' selected' : ''}>Rarest First</option>
            </select>
            <input type="search" id="cmp-them-flex-q" class="cmp-flex-q" value="${esc(cmpThemFlexQuery)}" placeholder="Search…">
          </div>
        </div>
        <div class="cmp-word-box">${themFlexHtml}</div>
        ${(themFlexRem > 0 || cmpThemFlexLimit > CMP_FLEX_STAGE_SIZE) ? `
          <div class="cmp-flex-foot">
            ${themFlexRem > 0 ? `<button type="button" class="yt-pill" data-cmp-them-more="60">Show +${Math.min(60, themFlexRem)} more</button>` : ''}
            ${themFlexRem > 0 ? `<button type="button" class="yt-pill" data-cmp-them-more="all">Show All (${themFlexAll.length.toLocaleString()})</button>` : ''}
            ${cmpThemFlexLimit > CMP_FLEX_STAGE_SIZE ? `<button type="button" class="yt-pill" data-cmp-them-more="reset">Collapse</button>` : ''}
          </div>` : ''}
      </div>
    </div>

    <div class="cmp-holistic">
      <section class="cmp-sec" style="padding-top:20px;border-top:1px solid color-mix(in srgb,var(--line) 50%,transparent)">
        <div class="cmp-card-head">
          <span class="cmp-card-title">Card Exchange</span>
          <div class="yt-pills">
            <button type="button" class="yt-pill${compareCardSide === 'them' ? ' on' : ''}" data-cmp-cside="them">${esc(them.display_name)}'s Cards (${(compareData.their_cards || []).length})</button>
            <button type="button" class="yt-pill${compareCardSide === 'me' ? ' on' : ''}" data-cmp-cside="me">Your Cards (${(compareData.my_cards || []).length})</button>
          </div>
        </div>
        <div class="cmp-cards-grid">${cardsHtml}</div>
      </section>
    </div>`;
  if (preserveScroll) {
    if (cmpPane && Math.abs(cmpPane.scrollTop - prevPaneY) > 1) cmpPane.scrollTop = prevPaneY;
    if (Math.abs(window.scrollY - prevWinY) > 2) window.scrollTo(0, prevWinY);
  }
  // Wire hover glow between 7-Day Immersion Race ghost icons and their faint background curves (matching Rank Graph!)
  shell.querySelectorAll('[data-cmp-ghost]').forEach(gb => {
    const gid = gb.dataset.cmpGhost;
    gb.addEventListener('pointerenter', () => {
      const p = shell.querySelector(`[data-cmp-gcurve="${CSS.escape(gid)}"]`);
      if (p) p.classList.add('hi');
    });
    gb.addEventListener('pointerleave', () => {
      const p = shell.querySelector(`[data-cmp-gcurve="${CSS.escape(gid)}"]`);
      if (p) p.classList.remove('hi');
    });
  });
  startCompareOrbits();
}

if ($('#cmp-shell')) {
  $('#cmp-shell').addEventListener('input', e => {
    if (e.target.id === 'cmp-me-flex-q') {
      cmpMeFlexQuery = e.target.value || '';
      const pos = e.target.selectionStart || cmpMeFlexQuery.length;
      renderCompareView(true);
      const inp = $('#cmp-me-flex-q');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
      return;
    }
    if (e.target.id === 'cmp-them-flex-q') {
      cmpThemFlexQuery = e.target.value || '';
      const pos = e.target.selectionStart || cmpThemFlexQuery.length;
      renderCompareView(true);
      const inp = $('#cmp-them-flex-q');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
      return;
    }
  });
  $('#cmp-shell').addEventListener('change', e => {
    if (e.target.id === 'cmp-me-flex-sort') {
      cmpMeFlexSort = e.target.value || 'common';
      try { localStorage.setItem('sango.cmpMeFlexSort', cmpMeFlexSort); } catch {}
      renderCompareView(true);
      return;
    }
    if (e.target.id === 'cmp-them-flex-sort') {
      cmpThemFlexSort = e.target.value || 'likely';
      try { localStorage.setItem('sango.cmpThemFlexSort', cmpThemFlexSort); } catch {}
      renderCompareView(true);
      return;
    }
  });
  $('#cmp-shell').addEventListener('click', async e => {
    const meMore = e.target.closest('[data-cmp-me-more]');
    if (meMore) {
      const v = meMore.dataset.cmpMeMore;
      cmpMeFlexLimit = v === 'all' ? 500000 : (v === 'reset' ? CMP_ME_FLEX_SIZE : cmpMeFlexLimit + Number(v || 60));
      renderCompareView(true);
      return;
    }
    const themMore = e.target.closest('[data-cmp-them-more]');
    if (themMore) {
      const v = themMore.dataset.cmpThemMore;
      cmpThemFlexLimit = v === 'all' ? 500000 : (v === 'reset' ? CMP_FLEX_STAGE_SIZE : cmpThemFlexLimit + Number(v || 60));
      renderCompareView(true);
      return;
    }
    // Counterpart's Flex ✓ / × chips:
    // ✓ = "I know this" (marks Known, claims out of friend's Flex, updates overlap live)
    // × = pure "Don't know yet" skip (NEVER spams Priority Watch & NEVER empties friend's Flex count; click the word itself to inspect or add Priority!)
    const calYes = e.target.closest('.cmp-word-box [data-cal-yes]');
    const calNo = e.target.closest('.cmp-word-box [data-cal-no]');
    if (calYes || calNo) {
      e.stopPropagation();
      const chip = (calYes || calNo).closest('[data-cal-chip]');
      if (!chip || chip.classList.contains('sinking')) return;
      const w = calYes ? calYes.dataset.calYes : calNo.dataset.calNo;
      if (w) {
        if (popOpen && popAnchorEl && chip.contains(popAnchorEl)) closeDictPop(false);
        cmpFlexDismissed.add(w);
        if (calYes) {
          updateCmpOverlapCountsInPlace(w, 'known');
          setWordStatus(w, 'known', '', true); // skipCompareRerender=true -> NEVER wipes/refreshes the Flex container!
          toast(`${w} → Known`);
        } else {
          toast(`${w} · Skipped (click any word to inspect or add Priority)`);
        }
        chip.classList.add('sinking');
        setTimeout(() => {
          const eligible = filterCmpFlexItems(getCmpFlexEligibleList('only_them'), cmpThemFlexQuery);
          const replacement = eligible.find(cand => {
            const cw = typeof cand === 'string' ? cand : (cand.word || '');
            return cw && cw !== w && !cmpFlexShown.has(cw);
          }) || null;
          cmpFlexShown.delete(w);
          if (replacement && chip.parentNode) {
            const rw = typeof replacement === 'string' ? replacement : (replacement.word || '');
            cmpFlexShown.add(rw);
            const tmp = document.createElement('div');
            tmp.innerHTML = buildCmpFlexChipHtml(replacement, 0);
            const fresh = tmp.firstElementChild;
            if (fresh) chip.replaceWith(fresh);
            else chip.classList.add('gone');
          } else {
            chip.classList.add('gone');
          }
        }, 780);
      }
      return;
    }
    const wTok = e.target.closest('.cmp-word-box .tok, .cmp-flex-me-grid .tok');
    if (wTok) {
      e.stopPropagation();
      openDictPop(wTok);
      return;
    }
    const keBtn = e.target.closest('[data-open-known-explorer]');
    if (keBtn) {
      e.stopPropagation();
      openKnownWordsExplorer(keBtn.dataset.openKnownExplorer || '');
      return;
    }
    const ghostBtn = e.target.closest('[data-cmp-ghost]');
    if (ghostBtn) {
      e.stopPropagation();
      const gid = ghostBtn.dataset.cmpGhost;
      if (gid) {
        if (typeof openFriendCompare === 'function') openFriendCompare(gid);
        else loadCompareView(gid);
      }
      return;
    }
    if (e.target.closest('#cmp-refresh')) { loadCompareView(compareTargetId); return; }
    const flipEl = e.target.closest('[data-cmp-flip]');
    if (flipEl) {
      compareRaceFlipped = !compareRaceFlipped;
      const inner = $('#cmp-flip-inner');
      if (inner) inner.classList.toggle('flipped', compareRaceFlipped);
      return;
    }
    const rival = e.target.closest('[data-cmp-target]');
    if (rival) { loadCompareView(rival.dataset.cmpTarget); return; }
    const wtab = e.target.closest('[data-cmp-wtab]');
    if (wtab) { compareWordTab = wtab.dataset.cmpWtab; renderCompareView(true); return; }
    const cside = e.target.closest('[data-cmp-cside]');
    if (cside) { compareCardSide = cside.dataset.cmpCside; renderCompareView(true); return; }
    const mediaBtn = e.target.closest('[data-cmp-media-kind]');
    if (mediaBtn) {
      const k = mediaBtn.dataset.cmpMediaKind;
      const id = mediaBtn.dataset.cmpMediaId;
      const title = mediaBtn.dataset.cmpMediaTitle || '';
      if (k === 'anime' && id) {
        selectedAnimeId = id;
        setTab('anime');
        renderAnimeView();
      } else if (k === 'youtube' && id) {
        openYtVideo({ id, title: title || 'YouTube', has_subs: false });
      } else if (k === 'youtube') {
        setTab('youtube');
      }
      return;
    }
    const jumpBtn = e.target.closest('[data-ca-jump]');
    if (jumpBtn) {
      e.stopPropagation();
      jumpFromCardArtifact(jumpBtn);
      return;
    }
    const playBtn = e.target.closest('[data-cmp-play]');
    if (playBtn) {
      e.stopPropagation();
      toggleCardArtifactPlay(playBtn);
      return;
    }
    // Left-clicking ANY card in Card Exchange pastes/opens it directly in Card Creator ready to go!
    const openCard = e.target.closest('[data-cmp-open-card]');
    if (openCard) {
      const cardId = openCard.dataset.cmpOpenCard;
      const owner = openCard.dataset.cmpOwner;
      if (owner === 'me') {
        selectedCardId = cardId;
        setTab('cards');
        renderCardsStudio(true);
        return;
      }
      if (openCard.dataset.busy === '1') return;
      openCard.dataset.busy = '1';
      openCard.style.opacity = '0.65';
      try {
        const res = await api('/api/cards/clone', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ from_account: owner, card_id: cardId }),
        });
        if (res.vocab) {
          loadVocabFromState(res.vocab, res.vocab_rev);
          refreshVocabHighlights();
        }
        if (res.card) {
          if (res.anki_card_counts) state.anki_card_counts = res.anki_card_counts;
          mingoCards = [res.card, ...mingoCards];
          mingoCardsLoaded = true;
          selectedCardId = res.card.id;
          toast(`Loaded 「${res.card.target_word || 'card'}」 into Card Creator ✓`);
          setTab('cards');
          renderCardsStudio(true);
        }
      } catch (err) {
        toast(err.message || 'Could not load card', true);
      } finally {
        openCard.dataset.busy = '';
        openCard.style.opacity = '';
      }
    }
  });
}

/* ================= FULL KNOWN WORD LIST EXPLORER (EXPLORE ANY USER'S ENTIRE LIVE KNOWN LIST!) ================= */
let knownExplorerState = {
  open: false,
  targetId: '',
  data: null,
  filter: 'all', // 'all' | 'only_them' | 'shared' | 'learning'
  sort: 'common', // 'common' | 'rare' | 'alpha'
  query: '',
  limit: 180,
};

function closeKnownWordsExplorer() {
  const modal = $('#known-explorer-modal');
  if (modal) modal.hidden = true;
  knownExplorerState.open = false;
}

async function openKnownWordsExplorer(targetAcctId = '') {
  const modal = $('#known-explorer-modal');
  if (!modal) return;
  const fallbackId = targetAcctId || compareTargetId || state.active_account?.id || activeClientAccountId || 'default';
  knownExplorerState.open = true;
  knownExplorerState.targetId = fallbackId;
  knownExplorerState.filter = 'all';
  knownExplorerState.query = '';
  knownExplorerState.limit = 180;
  const searchInp = $('#ke-search');
  if (searchInp) searchInp.value = '';
  const sortSel = $('#ke-sort');
  if (sortSel) sortSel.value = knownExplorerState.sort;
  modal.hidden = false;
  $('#ke-title').textContent = 'Known Word List Explorer';
  $('#ke-sub').textContent = 'Loading complete live word list…';
  $('#ke-grid').innerHTML = `<div style="grid-column:1/-1;padding:28px;text-align:center;color:var(--faint);font-size:13px">Loading vocabulary…</div>`;
  $('#ke-pager').innerHTML = '';
  await loadKnownWordsExplorerAccount(fallbackId);
}

async function loadKnownWordsExplorerAccount(acctId) {
  knownExplorerState.targetId = acctId;
  knownExplorerState.limit = 180;
  try {
    const res = await api(`/api/accounts/${encodeURIComponent(acctId)}/known-words`);
    if (!knownExplorerState.open || knownExplorerState.targetId !== acctId) return;
    knownExplorerState.data = res;
    if (res.accounts) state.accounts = res.accounts;
    if (res.is_self && knownExplorerState.filter === 'only_them') {
      knownExplorerState.filter = 'all';
    }
    renderKnownExplorerModal();
  } catch (e) {
    $('#ke-sub').textContent = e.message || 'Could not load known words';
    $('#ke-grid').innerHTML = `<div style="grid-column:1/-1;padding:28px;text-align:center;color:var(--red);font-size:13px">${esc(e.message || 'Failed to load')}</div>`;
  }
}

function getKnownExplorerFiltered() {
  const d = knownExplorerState.data;
  if (!d || !Array.isArray(d.words)) return [];
  const q = (knownExplorerState.query || '').trim().toLowerCase();
  const isSelf = !!d.is_self;
  const list = d.words.filter(it => {
    const liveSt = getWordStatus(it.word, false);
    const livePri = vocab.priority.has(it.word);
    const effSt = liveSt === 'known' ? 'known' : (liveSt === 'learning' ? 'learning' : (livePri ? 'priority' : it.my_status));
    if (knownExplorerState.filter === 'shared' && effSt !== 'known') return false;
    if (knownExplorerState.filter === 'only_them' && (isSelf || effSt === 'known')) return false;
    if (knownExplorerState.filter === 'learning' && effSt !== 'learning') return false;
    if (q) {
      const w = (it.word || '').toLowerCase();
      const r = (it.reading || '').toLowerCase();
      const m = (it.meaning || '').toLowerCase();
      if (!w.includes(q) && !r.includes(q) && !m.includes(q)) return false;
    }
    return true;
  });
  const s = knownExplorerState.sort;
  if (s === 'rare') {
    return [...list].sort((a, b) => (b.freq_rank ?? -1) - (a.freq_rank ?? -1) || a.word.localeCompare(b.word, 'ja'));
  }
  if (s === 'alpha') {
    return [...list].sort((a, b) => (a.reading || a.word).localeCompare(b.reading || b.word, 'ja'));
  }
  return list; // Server already returns 'common' (JPDB rank ascending, then lexicographical)
}

function renderKnownExplorerModal() {
  const d = knownExplorerState.data;
  if (!d) return;
  const acct = d.account || {};
  const isSelf = !!d.is_self;
  const allWords = Array.isArray(d.words) ? d.words : [];

  // Recompute live counts against YOUR live vocab so toggling any word updates immediately!
  let sharedCnt = 0, onlyThemCnt = 0, learningCnt = 0;
  for (const it of allWords) {
    const liveSt = getWordStatus(it.word, false);
    const isKnownForMe = isSelf ? liveSt === 'known' : (liveSt === 'known' || it.my_status === 'known');
    if (isKnownForMe) sharedCnt++;
    else onlyThemCnt++;
    if (liveSt === 'learning') learningCnt++;
  }
  const totalDisp = isSelf ? vocab.known.size : allWords.length;
  $('#ke-title').textContent = `${acct.display_name || acct.username || 'User'}'s Known Words`;
  $('#ke-sub').textContent = isSelf
    ? `${totalDisp.toLocaleString()} total known words · Shift+Hover any word for dictionary · click status to toggle`
    : `${allWords.length.toLocaleString()} total known · ${sharedCnt.toLocaleString()} shared with you · ${onlyThemCnt.toLocaleString()} new to you`;

  // Profile switcher pills for ALL users
  const accts = Array.isArray(d.accounts) && d.accounts.length ? d.accounts : (state.accounts || []);
  $('#ke-accts-row').innerHTML = accts.map(a => {
    const on = a.id === acct.id;
    const col = a.avatar_color || '#6366F1';
    const init = ((a.display_name || a.username || '?')[0] || '?').toUpperCase();
    const kc = a.id === (state.active_account?.id || activeClientAccountId) ? vocab.known.size : (Number(a.known_count) || 0);
    return `<button type="button" class="ke-acct-pill${on ? ' on' : ''}" data-ke-acct="${esc(a.id)}" style="--ke-c:${esc(col)}">
      <span class="ke-acct-av" style="background:${esc(col)}">${a.avatar_url ? `<img src="${esc(a.avatar_url)}" alt="">` : esc(init)}</span>
      <span>${esc(a.display_name || a.username)}</span>
      <span class="ke-acct-cnt">${kc.toLocaleString()}語</span>
    </button>`;
  }).join('');

  // Filter pills
  const filters = isSelf
    ? [{ id: 'all', label: `All Known (${allWords.length.toLocaleString()})` }]
    : [
        { id: 'all', label: `All (${allWords.length.toLocaleString()})` },
        { id: 'only_them', label: `Only ${acct.display_name || 'They'} Know (${onlyThemCnt.toLocaleString()})` },
        { id: 'shared', label: `Shared (${sharedCnt.toLocaleString()})` },
        { id: 'learning', label: `I'm Learning (${learningCnt.toLocaleString()})` },
      ];
  $('#ke-filters').innerHTML = filters.map(f =>
    `<button type="button" class="yt-pill${knownExplorerState.filter === f.id ? ' on' : ''}" data-ke-filter="${esc(f.id)}">${esc(f.label)}</button>`
  ).join('');

  const filtered = getKnownExplorerFiltered();
  const slice = filtered.slice(0, knownExplorerState.limit);
  const rem = Math.max(0, filtered.length - slice.length);

  if (!slice.length) {
    $('#ke-grid').innerHTML = `<div style="grid-column:1/-1;padding:28px;text-align:center;color:var(--faint);font-size:13px">${knownExplorerState.query ? 'No matching known words.' : 'No words in this view yet.'}</div>`;
  } else {
    $('#ke-grid').innerHTML = slice.map(it => {
      const w = it.word || '';
      const liveSt = getWordStatus(w, false);
      const isPri = vocab.priority.has(w);
      const isKnownMe = liveSt === 'known';
      const isLearnMe = liveSt === 'learning';
      const btnCls = isKnownMe ? 'is-known' : (isLearnMe ? 'is-learning' : (isPri ? 'is-priority' : ''));
      const btnLbl = isKnownMe ? (isSelf ? 'Known ✓' : 'Shared ✓') : (isLearnMe ? 'Learning' : (isPri ? 'Priority ★' : '+ Mark Known'));
      const rkHtml = it.freq_rank ? `<span class="ke-rank">JPDB #${Number(it.freq_rank).toLocaleString()}</span>` : `<span class="ke-rank"></span>`;
      const showRead = it.reading && it.reading !== w;
      return `<div class="ke-card" data-ke-word="${esc(w)}">
        <div class="ke-card-top">
          <div style="min-width:0">
            <span class="ke-word tok st-${isKnownMe ? 'known' : (isLearnMe ? 'learning' : 'unknown')}" data-word="${esc(w)}" data-surf="${esc(w)}" data-read="${esc(it.reading || '')}" data-pos="" data-ctx="${esc(w)}" data-autoign="0">${esc(w)}</span>
            ${showRead ? `<span class="ke-read">${esc(it.reading)}</span>` : ''}
          </div>
        </div>
        ${it.meaning ? `<div class="ke-mean" title="${esc(it.meaning)}">${esc(it.meaning)}</div>` : ''}
        <div class="ke-foot">
          ${rkHtml}
          <button type="button" class="ke-act-btn ${btnCls}" data-ke-toggle="${esc(w)}" title="${isKnownMe ? 'Click to unmark as Known' : 'Click to mark as Known'}">${btnLbl}</button>
        </div>
      </div>`;
    }).join('');
  }

  $('#ke-pager').innerHTML = rem > 0
    ? `<button type="button" class="yt-pill" data-ke-more="180">Show +${Math.min(180, rem)} more</button>
       <button type="button" class="yt-pill" data-ke-more="all">Show All (${filtered.length.toLocaleString()})</button>`
    : (filtered.length > 0 ? `<span style="font-size:11.5px;color:var(--faint)">Showing all ${filtered.length.toLocaleString()} matching words</span>` : '');
}

function syncKnownExplorerWordInPlace(word, newStatus) {
  if (!knownExplorerState.open || !knownExplorerState.data) return;
  const d = knownExplorerState.data;
  if (Array.isArray(d.words)) {
    for (const it of d.words) {
      if (it.word === word) {
        it.my_status = newStatus;
        it.shared = newStatus === 'known';
      }
    }
  }
  renderKnownExplorerModal();
}

(function wireKnownWordsExplorer() {
  const modal = $('#known-explorer-modal');
  if (!modal) return;
  const closeBtn = $('#ke-close');
  if (closeBtn) closeBtn.onclick = closeKnownWordsExplorer;
  modal.addEventListener('click', e => {
    if (e.target === modal) { closeKnownWordsExplorer(); return; }
    const acctBtn = e.target.closest('[data-ke-acct]');
    if (acctBtn) { loadKnownWordsExplorerAccount(acctBtn.dataset.keAcct); return; }
    const fBtn = e.target.closest('[data-ke-filter]');
    if (fBtn) {
      knownExplorerState.filter = fBtn.dataset.keFilter || 'all';
      knownExplorerState.limit = 180;
      renderKnownExplorerModal();
      return;
    }
    const moreBtn = e.target.closest('[data-ke-more]');
    if (moreBtn) {
      const v = moreBtn.dataset.keMore;
      knownExplorerState.limit = v === 'all' ? 500000 : knownExplorerState.limit + Number(v || 180);
      renderKnownExplorerModal();
      return;
    }
    const togBtn = e.target.closest('[data-ke-toggle]');
    if (togBtn) {
      const w = togBtn.dataset.keToggle;
      if (!w) return;
      const next = getWordStatus(w, false) === 'known' ? 'unknown' : 'known';
      setWordStatus(w, next, '', true);
      toast(`${w} → ${next === 'known' ? 'Known' : 'Unknown'}`);
      return;
    }
    const wTok = e.target.closest('.ke-word.tok') || e.target.closest('.ke-card-top')?.querySelector('.ke-word.tok');
    if (wTok) {
      e.stopPropagation();
      openDictPop(wTok);
      return;
    }
  });
  const searchInp = $('#ke-search');
  if (searchInp) {
    searchInp.addEventListener('input', () => {
      knownExplorerState.query = searchInp.value || '';
      knownExplorerState.limit = 180;
      renderKnownExplorerModal();
    });
  }
  const sortSel = $('#ke-sort');
  if (sortSel) {
    sortSel.addEventListener('change', () => {
      knownExplorerState.sort = sortSel.value || 'common';
      knownExplorerState.limit = 180;
      renderKnownExplorerModal();
    });
  }
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && knownExplorerState.open) {
      closeKnownWordsExplorer();
    }
  });
})();

