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

function setCardSaveStatus(_text, _cls = '') {}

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
    else if (downstep === 1) col = '#F472B6';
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

function syncAudioRatioSliderUi(ratioVal) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(ratioVal) || 0)));
  const slider = $('#cs-audio-ratio-slider');
  if (slider) {
    if (String(slider.value) !== String(pct)) slider.value = String(pct);
    slider.style.setProperty('--ratio', `${pct}%`);
  }
  const aLbl = $('#cs-ratio-audio-lbl');
  if (aLbl) aLbl.textContent = `Audio ${pct}%`;
  const sLbl = $('#cs-ratio-sent-lbl');
  if (sLbl) sLbl.textContent = `Sentence ${100 - pct}%`;
}

function syncCardTypeToggles(card) {
  const cfg = getAnkiConfig();
  const isRand = cfg.card_mode === 'random';
  const mode = isRand
    ? 'random'
    : ((card && (card.card_mode === 'audio' || card.card_mode === 'reading')) ? card.card_mode : (cfg.card_mode || 'reading'));
  const scope = (card && (card.card_scope === 'vocab' || card.card_scope === 'sentence')) ? card.card_scope : (cfg.card_scope || 'sentence');
  $$('#cs-mode-toggle [data-cs-mode]').forEach(b => b.classList.toggle('on', b.dataset.csMode === mode));
  $$('#cs-scope-toggle [data-cs-scope]').forEach(b => b.classList.toggle('on', b.dataset.csScope === scope));
  const ratioRow = $('#cs-ratio-row');
  if (ratioRow) ratioRow.hidden = !isRand;
  syncAudioRatioSliderUi(cfg.audio_card_ratio ?? 50);
}

function populateCardEditor(card) {
  const form = $('#cs-form');
  const empty = $('#cs-empty-state');
  if (!form || !empty) return;
  if (curTab === 'cards' && card && typeof syncRouteUrl === 'function') syncRouteUrl('replace');
  syncCardTypeToggles(card);
  if (!card) {
    form.hidden = true;
    empty.hidden = false;
    setCardSaveStatus('');
    return;
  }
  cardPopulating = true;
  form.hidden = false;
  empty.hidden = true;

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
  const cardSnap = (typeof mingoCards !== 'undefined' && Array.isArray(mingoCards))
    ? (() => {
        const hit = mingoCards.find(c => c && c.id === cid);
        return hit ? JSON.parse(JSON.stringify(hit)) : null;
      })()
    : null;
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
    if (cardSnap && typeof sangoPushUndo === 'function') {
      const lbl = `Delete card 「${cardSnap.word || cardSnap.id}」`;
      sangoPushUndo(lbl, async () => {
        const r = await api('/api/cards/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ card: cardSnap }),
        });
        if (r && r.anki_card_counts) state.anki_card_counts = r.anki_card_counts;
        if (r && Array.isArray(r.cards)) {
          mingoCards = r.cards;
        } else if (!mingoCards.some(c => c && c.id === cardSnap.id)) {
          mingoCards.unshift(cardSnap);
        }
        selectedCardId = cardSnap.id;
        rebuildMinedSentenceMap();
        refreshVisibleSubAnkiStars();
        syncCardsNavBadge(false);
        renderCardsStudio(true);
      });
    }
    toast('Removed from queue · Ctrl+Z to undo');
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
      if (typeof window.hotLoadCardInCreator === 'function') {
        window.hotLoadCardInCreator(card);
      } else {
        mingoCards = [card, ...mingoCards.filter(c => c.id !== card.id)];
        mingoCardsLoaded = true;
        rebuildMinedSentenceMap();
        csRailTab = 'queued';
        selectedCardId = card.id;
        if (isCardsStudioVisible()) renderCardsStudio(true);
      }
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

function isCardsStudioVisible() {
  if (curTab === 'cards') return true;
  const v = $('#v-cards');
  if (!v || v.hidden) return false;
  const host = v.closest('#sangos-atom-cards');
  return !!(host && !host.hidden && host.classList.contains('sangos-tile'));
}

window.hotLoadCardInCreator = function hotLoadCardInCreator(card) {
  if (!card || !card.id) return;
  mingoCards = [card, ...mingoCards.filter(c => c.id !== card.id)];
  mingoCardsLoaded = true;
  rebuildMinedSentenceMap();
  csRailTab = card.anki_synced ? 'sent' : 'queued';
  selectedCardId = card.id;
  syncCardsNavBadge(false);
  refreshVisibleSubAnkiStars();
  if (isCardsStudioVisible()) {
    renderCardsStudio(true);
  }
};

async function loadMingoCards() {
  try {
    const res = await api('/api/cards');
    mingoCards = res.cards || [];
    mingoCardsLoaded = true;
    rebuildMinedSentenceMap();
    syncCardsNavBadge(false);
    refreshVisibleSubAnkiStars();
    if (isCardsStudioVisible()) renderCardsStudio(true);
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
    if (!ta || !rb) return;
    ta.hidden = !editing;
    rb.hidden = editing;
    if (editing) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    } else {
      renderCardSentenceFurigana(true);
    }
  };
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
  if ($('#cs-back-btn')) $('#cs-back-btn').onclick = returnFromCardStudio;
  if ($('#cs-new-btn')) $('#cs-new-btn').onclick = createBlankCard;
  if ($('#cs-mode-toggle')) {
    $('#cs-mode-toggle').addEventListener('click', async e => {
      const btn = e.target.closest('[data-cs-mode]');
      if (!btn) return;
      const mode = btn.dataset.csMode;
      const curCfg = getAnkiConfig();
      const nextCfg = { ...curCfg, card_mode: mode };
      if (state.config) state.config.anki = nextCfg;
      syncCardTypeToggles(mingoCards.find(c => c.id === selectedCardId) || null);
      api('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anki: nextCfg }) })
        .then(r => { if (r.config) state.config = r.config; }).catch(() => {});
      if (mode !== 'random' && selectedCardId) await saveActiveCard(false, { card_mode: mode });
      if (mode === 'random') {
        const pct = nextCfg.audio_card_ratio ?? 50;
        toast(`Random front · ${pct}% Audio / ${100 - pct}% Sentence`);
      } else {
        toast(mode === 'audio' ? 'Audio card (listening front)' : 'Sentence card (reading front)');
      }
    });
  }
  if ($('#cs-audio-ratio-slider')) {
    const sl = $('#cs-audio-ratio-slider');
    sl.addEventListener('input', () => {
      syncAudioRatioSliderUi(sl.value);
    });
    sl.addEventListener('change', () => {
      const pct = Math.max(0, Math.min(100, Math.round(Number(sl.value) || 0)));
      syncAudioRatioSliderUi(pct);
      const nextCfg = { ...getAnkiConfig(), card_mode: 'random', audio_card_ratio: pct };
      if (state.config) state.config.anki = nextCfg;
      api('/api/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ anki: nextCfg }) })
        .then(r => { if (r.config) state.config = r.config; }).catch(() => {});
      toast(`${pct}% Audio / ${100 - pct}% Sentence`);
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
      const card = (typeof apPreviewCard !== 'undefined' && apPreviewCard && !selectedCardId) ? apPreviewCard : getSelectedCard();
      const cid = card?.id || (card?._apWord ? `ap:${card._apWord}` : '');
      if (card?.audio_url) toggleCardAudio(cid, card.audio_url, $('#cs-aud-play'));
    };
  }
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
let compareLoadedVocabRev = -1;
let compareWordTab = 'only_them'; // 'only_them' | 'only_me' | 'shared_known' | 'shared_learning'
let compareCardSide = 'them';     // legacy compat
let cmpTradeFilter = 'all';       // 'all' | 'cards' | 'tokens'
let cmpSpoilerShield = true;      // protects unseen-show peer cards until clicked
const cmpRevealedSpoilers = new Set();
let cmpMeCardsLimit = 4;
let cmpThemCardsLimit = 4;
let cmpMeDeckIdx = 0;
let cmpThemDeckIdx = 0;
const CMP_COIN_LANE_SIZE = 1;
const CMP_FLEX_COOLDOWN_DAYS = 7;
const CMP_FLEX_COOLDOWN_MS = CMP_FLEX_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
const CMP_FLEX_COOLDOWN_PREFIX = 'sango_flex_cooldown_v1:';
let _tdComboTimer = 0;

function flexCooldownAcctKey() {
  const aid = (typeof SangoAcct !== 'undefined' && typeof SangoAcct.id === 'function')
    ? SangoAcct.id()
    : (typeof activeClientAccountId !== 'undefined' && activeClientAccountId ? activeClientAccountId : (state?.active_account?.id || 'default'));
  return CMP_FLEX_COOLDOWN_PREFIX + String(aid || 'default');
}

function readFlexCooldownMap() {
  try {
    const raw = localStorage.getItem(flexCooldownAcctKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    let pruned = false;
    const out = {};
    for (const [k, exp] of Object.entries(parsed)) {
      const n = Number(exp) || 0;
      if (n > now) out[k] = n;
      else pruned = true;
    }
    if (pruned) {
      if (Object.keys(out).length) localStorage.setItem(flexCooldownAcctKey(), JSON.stringify(out));
      else localStorage.removeItem(flexCooldownAcctKey());
    }
    return out;
  } catch {
    return {};
  }
}

function setFlexTokenCooldown(word, days = CMP_FLEX_COOLDOWN_DAYS) {
  const w = String(word || '').trim();
  if (!w) return 0;
  const expMs = Date.now() + Math.max(1, Number(days) || CMP_FLEX_COOLDOWN_DAYS) * 24 * 60 * 60 * 1000;
  try {
    const map = readFlexCooldownMap();
    map[w] = expMs;
    localStorage.setItem(flexCooldownAcctKey(), JSON.stringify(map));
  } catch {}
  return Math.floor(expMs / 1000);
}

function clearFlexTokenCooldown(word) {
  const w = String(word || '').trim();
  if (!w) return;
  try {
    const map = readFlexCooldownMap();
    if (w in map) {
      delete map[w];
      if (Object.keys(map).length) localStorage.setItem(flexCooldownAcctKey(), JSON.stringify(map));
      else localStorage.removeItem(flexCooldownAcctKey());
    }
  } catch {}
}

function isFlexTokenOnCooldown(itemOrWord, localMap = null) {
  const nowMs = Date.now();
  if (itemOrWord && typeof itemOrWord === 'object') {
    const srvExp = Number(itemOrWord.cooldown_until) || 0;
    if (srvExp * 1000 > nowMs) return true;
  }
  const w = typeof itemOrWord === 'string' ? itemOrWord : (itemOrWord?.word || '');
  if (!w) return false;
  const map = localMap || readFlexCooldownMap();
  return (Number(map[w]) || 0) > nowMs;
}
let cmpFlexCursor = 0;            // Next index into wordList for ukabu replacement
let cmpFlexShown = new Set();     // Currently surfaced words in counterpart Flex stage
let cmpFlexDismissed = new Set(); // Dismissed (×) or already-sorted words in this session (never re-surface!)
let cmpThemFlexLimit = 24;
let cmpMeFlexLimit = 24;
let cmpThemFlexQuery = '';
let cmpMeFlexQuery = '';
let cmpMeFlexSort = (() => { try { return localStorage.getItem('sango.cmpMeFlexSort') || 'common'; } catch { return 'common'; } })(); // 'common' | 'katakana' | 'rare'
let cmpThemFlexSort = (() => { try { return localStorage.getItem('sango.cmpThemFlexSort') || 'likely'; } catch { return 'likely'; } })(); // 'likely' | 'katakana' | 'common' | 'rare'
const CMP_FLEX_STAGE_SIZE = 24;
const CMP_ME_FLEX_SIZE = 24;

function isKatakanaFlexItem(it) {
  if (it && typeof it === 'object' && typeof it.is_katakana === 'boolean') return it.is_katakana;
  const w = typeof it === 'string' ? it : (it?.word || '');
  return /^[\u30A0-\u30FFー・]+$/.test(w) && w.length >= 2;
}

function sortCmpFlexItems(list, sortMode) {
  if (!Array.isArray(list) || list.length <= 1 || !sortMode || sortMode === 'likely') return list;
  const rkOf = it => (it && typeof it === 'object' && it.freq_rank != null) ? Number(it.freq_rank) : null;
  const wOf = it => (typeof it === 'string' ? it : (it?.word || ''));
  if (sortMode === 'katakana') {
    const kata = list.filter(isKatakanaFlexItem);
    return kata.sort((a, b) => (rkOf(a) ?? 1e9) - (rkOf(b) ?? 1e9) || wOf(a).localeCompare(wOf(b), 'ja'));
  }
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
  const cdMap = tab === 'only_them' ? readFlexCooldownMap() : null;
  const filtered = raw.filter(it => {
    const w = typeof it === 'string' ? it : (it.word || '');
    if (!w || cmpFlexDismissed.has(w)) return false;
    if (tab === 'only_them') {
      if (isFlexTokenOnCooldown(it, cdMap)) return false;
      if (vocab.known?.has(w) || vocab.ignored?.has(w)) return false;
      if (typeof getWordStatus === 'function') {
        const st = getWordStatus(w, false);
        if (st === 'known' || st === 'ignore') return false;
      }
    }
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
  const myStackEl = shell.querySelector('[data-td-my-stack]');
  if (myStackEl) {
    myStackEl.textContent = (ov.only_me_count || 0).toLocaleString();
    myStackEl.classList.remove('is-bump');
    void myStackEl.offsetWidth;
    myStackEl.classList.add('is-bump');
  }
  const peerPoolEl = shell.querySelector('[data-td-peer-pool]');
  if (peerPoolEl) peerPoolEl.textContent = (ov.only_them_count || 0).toLocaleString();
  updateLiveKataPillCount();
  const pctEl = shell.querySelector('.cmp-ambient-pct');
  if (pctEl) {
    const prevPct = pctEl.textContent;
    pctEl.textContent = `${pct}%`;
    if (prevPct !== `${pct}%`) {
      pctEl.classList.remove('is-tick');
      void pctEl.offsetWidth;
      pctEl.classList.add('is-tick');
    }
  }
  const subEl = shell.querySelector('.cmp-compat-sub');
  if (subEl) subEl.textContent = `${(ov.shared_known_count || 0).toLocaleString()} shared · ${(ov.kanji_overlap || 0).toLocaleString()} kanji`;
  const meKnownBtn = shell.querySelector('[data-cmp-me-known-btn]');
  if (meKnownBtn && compareData?.me) {
    meKnownBtn.textContent = `${(compareData.me.known_count || 0).toLocaleString()}語 ↗`;
  }
}

// Smoothly patches a single Flex word in-place when marked via Dictionary popup or hotkeys (1-4)
// WITHOUT wiping #cmp-shell, re-fetching /api/compare, or reshuffling any other Flex words!
function syncCompareFlexWordInPlace(w, newStatus, altWord = '') {
  const keys = [...new Set([w, altWord].map(s => String(s || '').trim()).filter(Boolean))];
  if (!keys.length || !compareData?.overlap) return;
  const shell = $('#cmp-shell');
  // Prefer the exact key currently rendered in compareData / DOM
  const matchedKey = keys.find(k =>
    (shell && shell.querySelector(`[data-cal-chip="${CSS.escape(k)}"]`))
    || (compareData.overlap.only_them || []).some(it => (typeof it === 'string' ? it : it.word) === k)
    || (compareData.overlap.only_me || []).some(it => (typeof it === 'string' ? it : it.word) === k)
    || (compareData.overlap.shared_known || []).some(it => (typeof it === 'string' ? it : it.word) === k)
  ) || keys[0];

  updateCmpOverlapCountsInPlace(matchedKey, newStatus);
  if (!shell) return;
  if (newStatus === 'known') {
    const chip = keys.map(k => shell.querySelector(`[data-cal-chip="${CSS.escape(k)}"]`)).find(Boolean);
    if (chip && !chip.classList.contains('sinking') && !chip.classList.contains('is-shot-claim')) {
      keys.forEach(k => cmpFlexDismissed.add(k));
      if (chip.classList.contains('td-coin')) {
        shootTradeCoinEl(chip, true, true);
      } else {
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
        }, 320);
      }
    }
  } else {
    for (const k of keys) {
      const meTok = shell.querySelector(`.cmp-flex-me-grid .tok[data-word="${CSS.escape(k)}"]`);
      if (meTok) meTok.remove();
    }
    if (keys.some(k => cmpFlexDismissed.has(k))) {
      // Reversed from Known back to Unknown/Learning (e.g. via Ctrl+Z after marking in Dictionary popup) -> fly token back onto table!
      keys.forEach(k => { cmpFlexDismissed.delete(k); clearFlexTokenCooldown(k); });
      const liveLane = document.getElementById('td-coin-lane');
      const liveItem = (compareData?.overlap?.only_them || []).find(it => keys.includes(typeof it === 'string' ? it : it.word));
      if (liveLane && liveItem && !liveLane.querySelector(`.td-coin[data-cal-chip="${CSS.escape(matchedKey)}"]`)) {
        const emptyEl = liveLane.querySelector('.td-empty');
        if (emptyEl) emptyEl.remove();
        const existingCoins = liveLane.querySelectorAll('.td-coin');
        let evictedW = '';
        if (existingCoins.length >= CMP_COIN_LANE_SIZE) {
          const lastCoin = existingCoins[existingCoins.length - 1];
          evictedW = lastCoin?.dataset?.calChip || '';
          if (evictedW) cmpFlexShown.delete(evictedW);
          lastCoin.remove();
        }
        cmpFlexShown.add(matchedKey);
        const tmp = document.createElement('div');
        tmp.innerHTML = renderCoinTokenHtml(liveItem, 0);
        const restoredEl = tmp.firstElementChild;
        if (restoredEl) liveLane.insertBefore(restoredEl, liveLane.firstElementChild);
        updateLiveKataPillCount();
        if (window.SangoPoker3D && typeof window.SangoPoker3D.restoreChip === 'function') {
          window.SangoPoker3D.restoreChip(buildPokerChipDescriptor(liveItem), 'claim', evictedW, 0);
        }
      }
    }
  }
}

function buildCmpFlexChipHtml(item, idx = 0) {
  const w = typeof item === 'string' ? item : (item.word || '');
  const mn = typeof item === 'string' ? '' : (item.meaning || '');
  const rk = typeof item === 'string' ? null : item.freq_rank;
  const isKata = isKatakanaFlexItem(item);
  const tip = rk ? `#${rk}${mn ? ' · ' + mn : ''}` : mn;
  let html = renderCalChipHtml({ word: w }, `--stagger:${Math.min(idx, 20) * 20}ms`)
    .replace(/title="[^"]*"(\s+data-cal-no=)/, 'title="Skip"$1');
  if (isKata) {
    html = html.replace('class="ai-cal-chip', 'class="ai-cal-chip is-kata');
  }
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
    const profView = $('#v-profile');
    if (!profView || profView.hidden || profView.classList.contains('arena-mode') || profView.classList.contains('dms-mode')) {
      cmpOrbitRaf = 0;
      return;
    }
    const groups = Array.from(profView.querySelectorAll('[data-orbit-group]')).filter(g => g.offsetParent !== null);
    if (!groups.length) {
      cmpOrbitRaf = 0;
      return;
    }
    groups.forEach(grp => {
      const key = grp.dataset.orbitGroup;
      let rx = Number(grp.dataset.orbitRx) || 52;
      let ry = Number(grp.dataset.orbitRy) || 52;
      const baseSpeed = Number(grp.dataset.orbitSpeed) || 0.2;
      const isHero = key === 'shared' || key === 'personal';
      // Measure core text box dynamically so orbiting anime NEVER overlap Sunset text or buttons!
      if (isHero) {
        const stage = grp.parentElement;
        const core = stage?.querySelector('.prof-orbit-core, .cmp-vs-core');
        const orbR = Number(grp.dataset.orbitOrbR) || 21;
        if (stage && core) {
          const stW = stage.clientWidth || 420;
          const stH = stage.clientHeight || 220;
          const coreHalfW = (core.offsetWidth || 220) / 2;
          const coreHalfH = (core.offsetHeight || 92) / 2;
          const maxRx = Math.max(coreHalfW + orbR + 12, stW / 2 - orbR - 8);
          const maxRy = Math.max(coreHalfH + orbR + 10, stH / 2 - orbR - 6);
          rx = Math.min(maxRx, Math.max(rx, coreHalfW + orbR + 24));
          ry = Math.min(maxRy, Math.max(ry, coreHalfH + orbR + 14));
        }
      }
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
        let x, y;
        if (isHero) {
          // Superellipse (p = 2.5) hugs the rectangular text core cleanly with zero corner clipping!
          const ca = Math.cos(a), sa = Math.sin(a);
          x = Math.sign(ca) * Math.pow(Math.abs(ca), 0.80) * rx;
          y = Math.sign(sa) * Math.pow(Math.abs(sa), 0.80) * ry;
          const depth = (sa + 1) / 2;
          const sc = 0.90 + depth * 0.16;
          slot.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${sc.toFixed(3)})`;
          slot.style.zIndex = depth > 0.45 ? '6' : '1';
        } else {
          x = Math.cos(a) * rx;
          y = Math.sin(a) * ry;
          slot.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
        }
      });
    });
    cmpOrbitRaf = requestAnimationFrame(step);
  };
  cmpOrbitRaf = requestAnimationFrame(step);
}

async function loadCompareView(forceTarget = null, silent = false) {
  if (forceTarget !== null && forceTarget !== compareTargetId) {
    cmpMeDeckIdx = 0;
    cmpThemDeckIdx = 0;
    cmpFlexDismissed = new Set();
  }
  if (forceTarget !== null) compareTargetId = forceTarget;
  const shell = $('#cmp-shell');
  if (!shell) return;
  if (!silent && (!compareData || (forceTarget !== null && compareData?.them?.id !== forceTarget))) {
    shell.innerHTML = `<div class="sub-empty-box">Loading comparison…</div>`;
  }
  try {
    const qs = compareTargetId ? `?target=${encodeURIComponent(compareTargetId)}` : '';
    compareData = await api('/api/compare' + qs, { noCache: true });
    compareLoadedVocabRev = typeof vocabRev === 'number' ? vocabRev : -1;
    if (compareData?.them?.id) compareTargetId = compareData.them.id;
    // Fresh server response already carries authoritative cooldown_until + known state,
    // so clear in-memory session dismissal set and keep localStorage synced!
    cmpFlexDismissed = new Set();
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

/* ================= HAPTIC AUDIO & SPARK FEEDBACK FOR CARD & TOKEN EXCHANGE ================= */
let _tdAudioCtx = null;
let _tdTokenStreak = 0;
let _tdLastCaptureMs = 0;
const _TD_PENTATONIC = [1318.51, 1479.98, 1760.0, 1975.53, 2349.32, 2637.02];

function getTradeAudioCtx() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!_tdAudioCtx) _tdAudioCtx = new Ctx();
    if (_tdAudioCtx.state === 'suspended') _tdAudioCtx.resume().catch(() => {});
    return _tdAudioCtx;
  } catch {
    return null;
  }
}

function playTradeHaptic(kind) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(kind === 'token-skip' ? 8 : (kind === 'card-claim' ? [14, 24, 18] : 12)); } catch {}
  }
  const ctx = getTradeAudioCtx();
  if (!ctx) return 0;
  const now = ctx.currentTime;
  const playTone = (freq, startOff, dur, gainPeak, type = 'triangle', freqEnd = null) => {
    try {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOff);
      if (freqEnd != null) osc.frequency.exponentialRampToValueAtTime(freqEnd, now + startOff + dur);
      g.gain.setValueAtTime(0.0001, now + startOff);
      g.gain.linearRampToValueAtTime(gainPeak, now + startOff + 0.009);
      g.gain.exponentialRampToValueAtTime(0.0001, now + startOff + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + startOff);
      osc.stop(now + startOff + dur + 0.01);
    } catch {}
  };

  if (kind === 'token-claim') {
    const t = Date.now();
    _tdTokenStreak = (t - _tdLastCaptureMs < 1900) ? Math.min(_tdTokenStreak + 1, 12) : 1;
    _tdLastCaptureMs = t;
    const base = _TD_PENTATONIC[Math.min(_tdTokenStreak - 1, _TD_PENTATONIC.length - 1)];
    // Authentic dual clay/ceramic poker-chip clack + subtle ascending combo ping
    try {
      const len = Math.floor(ctx.sampleRate * 0.016);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.22));
      }
      const fireClick = (delay, freq, gain) => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.setValueAtTime(freq, now + delay);
        filt.Q.setValueAtTime(3.2, now + delay);
        const g = ctx.createGain();
        g.gain.setValueAtTime(gain, now + delay);
        g.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.018);
        src.connect(filt);
        filt.connect(g);
        g.connect(ctx.destination);
        src.start(now + delay);
      };
      fireClick(0, 3150, 0.16);
      fireClick(0.022, 4680, 0.12);
    } catch {}
    playTone(2960, 0, 0.032, 0.036, 'triangle', 2480);
    playTone(base, 0.016, 0.11, 0.045, 'sine');
    playTone(base * 1.498, 0.048, 0.14, 0.034, 'triangle');
    return _tdTokenStreak;
  }
  if (kind === 'token-skip') {
    playTone(260, 0, 0.055, 0.032, 'sine', 130);
    return 0;
  }
  if (kind === 'card-claim') {
    // Tactile card-snap + warm emerald chord chime
    playTone(180, 0, 0.045, 0.05, 'triangle', 95);
    playTone(523.25, 0.02, 0.18, 0.045, 'triangle');
    playTone(783.99, 0.055, 0.22, 0.04, 'sine');
    playTone(1318.51, 0.095, 0.26, 0.032, 'sine');
    return 0;
  }
  if (kind === 'card-offer') {
    // Crisp tabletop card slide flick
    playTone(320, 0, 0.08, 0.04, 'triangle', 680);
    playTone(880, 0.045, 0.16, 0.035, 'sine', 1174.66);
    return 0;
  }
  if (kind === 'reveal') {
    playTone(587.33, 0, 0.12, 0.035, 'sine', 880);
    return 0;
  }
  if (kind === 'riffle') {
    // Crisp physical cardstock flick
    playTone(740, 0, 0.028, 0.028, 'triangle', 340);
    return 0;
  }
  return 0;
}

function spawnTradeSpark(anchorEl, text, color = '#34D399') {
  if (!anchorEl || !document.body) return;
  try {
    const r = anchorEl.getBoundingClientRect();
    const sp = document.createElement('span');
    sp.className = 'td-spark';
    sp.textContent = text;
    sp.style.left = `${Math.round(r.left + r.width / 2)}px`;
    sp.style.top = `${Math.round(r.top + r.height / 2)}px`;
    sp.style.setProperty('--sp-c', color);
    document.body.appendChild(sp);
    setTimeout(() => sp.remove(), 620);
  } catch {}
}

function renderCardArtifactHtml(c, opts = {}) {
  const inDm = !!opts.inDm;
  const isMe = !!opts.isMe;
  const fromAccount = opts.fromAccount || '';
  const owner = opts.owner || '';
  const tradeSide = opts.tradeSide || ''; // '' | 'me' | 'them'
  const tradePeerId = opts.tradePeerId || '';
  const tradePeerName = opts.tradePeerName || '';
  const isI1 = !!opts.isI1;
  const inDeck = !!opts.inDeck;
  const isKnown = !!opts.isKnown;
  const isSpoiler = !!opts.isSpoiler;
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
    : `style="cursor:pointer" data-cmp-open-card="${esc(c.id)}" data-cmp-owner="${esc(owner)}" title="${tradeSide === 'them' ? 'Claim card' : 'Open in Card Creator'}"`;
  const sentInner = inDm ? renderDmClickableJpText(c.sentence, c.sentence_tokens) : esc(c.sentence);
  const wordSpan = inDm
    ? `<span class="tok ca-word" data-word="${esc(c.target_word || '')}" data-surf="${esc(c.target_word || '')}" data-pos="" data-ctx="${esc(c.sentence || c.target_word || '')}" data-autoign="0">${wordHtml}</span>`
    : `<span class="ca-word">${wordHtml}</span>`;

  let tradeActHtml = '';
  if (tradeSide === 'them') {
    const ic = inDeck
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`
      : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
    tradeActHtml = `<button type="button" class="ca-clone-orb ca-trade-claim${isI1 ? ' is-i1' : ''}${inDeck ? ' saved' : ''}" data-cmp-open-card="${esc(c.id)}" data-cmp-owner="${esc(owner)}" title="${inDeck ? 'In deck' : (isI1 ? 'i+1 · Claim card' : 'Claim card')}" aria-label="Claim card">${ic}</button>`;
  } else if (tradeSide === 'me' && tradePeerId) {
    tradeActHtml = `<button type="button" class="ca-clone-orb ca-trade-offer${isI1 ? ' is-i1' : ''}" data-td-offer-card="${esc(c.id)}" data-td-peer="${esc(tradePeerId)}" title="${isI1 ? `i+1 for ${esc(tradePeerName)} · Offer in DM` : `Offer to ${esc(tradePeerName)} in DM`}" aria-label="Offer card"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></button>`;
  }

  const spoilerVeilHtml = isSpoiler
    ? `<button type="button" class="td-spoiler-veil" data-td-reveal="${esc(c.id)}" title="Reveal unseen anime card" aria-label="Reveal unseen anime card">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
        <span class="td-sp-title">${esc(c.source_title || '')}</span>
      </button>`
    : '';

  const cardClasses = [
    'ca-card',
    inDm ? 'in-dm' : '',
    tradeSide ? 'td-card' : '',
    tradeSide && isI1 ? 'is-i1' : '',
    tradeSide && isKnown ? 'is-dim' : '',
    isSpoiler ? 'is-shielded' : '',
  ].filter(Boolean).join(' ');

  return `
    <article class="${cardClasses}"${tradeSide ? ' data-td-card="1"' : ''} ${openAttrs}>
      ${artHtml}
      ${hasAnimeClip ? `<div class="ca-vid-layer" aria-hidden="true"><video class="ca-vid" playsinline preload="auto" disablepictureinpicture disableremoteplayback controlslist="nodownload nofullscreen noremoteplayback"></video></div>` : ''}
      <div class="ca-vignette"></div>
      ${tradeSide ? '<div class="td-foil-glint" aria-hidden="true"></div>' : ''}
      <div class="ca-top-bar">
        ${c.source_title || c.source_id ? buildAnimeLogoSlotHtml(c, 'artifact') : '<span></span>'}
        <div class="ca-top-acts">
          ${inDm && !isMe ? `<button type="button" class="ca-clone-orb" data-dm-clone="${esc(c.id)}" data-dm-from="${esc(fromAccount)}" title="Save to My Deck" aria-label="Save to My Deck"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg></button>` : ''}
          ${tradeActHtml}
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
      ${spoilerVeilHtml}
    </article>`;
}

function renderTradeCardTile(c, side, themObj) {
  const ex = c.exchange || {};
  const isThem = side === 'them';
  const isSpoiler = isThem && cmpSpoilerShield && ex.spoiler && !cmpRevealedSpoilers.has(c.id);
  return renderCardArtifactHtml(c, {
    inDm: false,
    owner: isThem ? themObj.id : 'me',
    tradeSide: isThem ? 'them' : 'me',
    tradePeerId: themObj.id,
    tradePeerName: themObj.display_name || themObj.username || '',
    isI1: !!ex.is_i1,
    inDeck: !!ex.in_deck,
    isKnown: !ex.novel,
    isSpoiler,
    rank: ex.freq_rank ?? null,
  });
}

function buildPokerChipDescriptor(item) {
  const w = typeof item === 'string' ? item : (item.word || '');
  const rk = typeof item === 'string' ? null : item.freq_rank;
  const isKata = isKatakanaFlexItem(item);
  const sub = isKata ? 'カタカナ' : (rk ? `#${Number(rk).toLocaleString()}` : '');
  return { word: w, sub, isKata, isLead: false };
}

function renderCoinTokenHtml(item, idx = 0) {
  const w = typeof item === 'string' ? item : (item.word || '');
  const rk = typeof item === 'string' ? null : item.freq_rank;
  const isKata = isKatakanaFlexItem(item);
  const subTag = isKata ? 'カタカナ' : (rk ? `#${Number(rk).toLocaleString()}` : '');
  const lenCls = w.length >= 6 ? ' is-long' : (w.length >= 4 ? ' is-med' : '');
  return `
    <div class="td-coin tok${isKata ? ' is-kata' : ''}${lenCls}" data-cal-chip="${esc(w)}" data-td-coin-claim="${esc(w)}" data-word="${esc(w)}" data-surf="${esc(w)}" data-pos="" data-ctx="${esc(w)}" data-autoign="0" style="--stagger:${Math.min(idx, 8) * 28}ms" role="button" tabindex="0" aria-label="${esc(w)}">
      <button type="button" class="td-coin-skip" data-td-coin-skip="${esc(w)}" aria-label="Skip ${esc(w)}">×</button>
      <span class="td-coin-word jp">${esc(w)}</span>
      ${subTag ? `<span class="td-coin-sub">${esc(subTag)}</span>` : ''}
    </div>`;
}

function renderStackedDeckHtml(cards, idx, side, themObj, ownerName, ownerCol, i1Count) {
  const isThem = side === 'them';
  const total = cards.length;
  if (!total) {
    return `
      <div class="td-deck-col${isThem ? ' is-peer' : ''}" data-td-deck-col="${side}" style="--wing-col:${esc(ownerCol)}">
        <div class="td-deck-hd">
          <span class="td-col-title-grp">
            <span class="td-col-dot" style="background:${esc(ownerCol)}"></span>
            <span class="td-col-title">${esc(ownerName)}</span>
          </span>
          <span class="td-col-stat">0</span>
        </div>
        <div class="td-deck-empty">${isThem ? 'No synced cards yet.' : 'No cards yet.'}</div>
      </div>`;
  }
  const curIdx = ((idx % total) + total) % total;
  const topCard = cards[curIdx];
  const nextCard = total > 1 ? cards[(curIdx + 1) % total] : null;
  const depth = Math.min(4, Math.max(0, total - 1));
  let edgesHtml = '';
  for (let i = depth; i >= 1; i--) {
    edgesHtml += `<div class="td-deck-edge" style="--d:${i}" aria-hidden="true"></div>`;
  }
  const peekHtml = nextCard
    ? `<button type="button" class="td-deck-peek${isThem ? ' is-right' : ' is-left'}" data-td-riffle="${side}" data-td-dir="1" title="Next card: ${esc(nextCard.target_word || '')}" aria-label="Next card">
        ${nextCard.image_url ? `<img class="td-peek-img" src="${esc(nextCard.image_url)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}
        <span class="td-peek-word jp">${esc(nextCard.target_word || '')}</span>
      </button>`
    : '';

  return `
    <div class="td-deck-col${isThem ? ' is-peer' : ''}" data-td-deck-col="${side}" style="--wing-col:${esc(ownerCol)}">
      <div class="td-deck-hd">
        <span class="td-col-title-grp">
          <span class="td-col-dot" style="background:${esc(ownerCol)}"></span>
          <span class="td-col-title">${esc(ownerName)}</span>
        </span>
        <span class="td-col-stat" title="${i1Count} i+1">${curIdx + 1} / ${total}</span>
      </div>
      <div class="td-deck-stage" data-td-deck-stage="${side}">
        ${edgesHtml}
        ${peekHtml}
        <div class="td-deck-top" data-td-deck-top="${side}">
          ${renderTradeCardTile(topCard, side, themObj)}
        </div>
      </div>
      ${total > 1 ? `
      <div class="td-deck-nav">
        <button type="button" class="td-riffle-btn" data-td-riffle="${side}" data-td-dir="-1" title="Previous card" aria-label="Previous card">‹</button>
        <span class="td-deck-pos">${curIdx + 1} / ${total}</span>
        <button type="button" class="td-riffle-btn" data-td-riffle="${side}" data-td-dir="1" title="Next card" aria-label="Next card">›</button>
      </div>` : ''}
    </div>`;
}

const _tdDeckAnimTimers = { me: 0, them: 0 };
const _tdDeckPendingTop = { me: null, them: null };
const _tdDeckLastRiffleMs = { me: 0, them: 0 };

function riffleTradeDeck(side, delta) {
  if (!compareData) return;
  const isThem = side === 'them';
  const cards = isThem ? (compareData.their_cards || []) : (compareData.my_cards || []);
  const total = cards.length;
  if (total <= 1) return;

  const now = performance.now();
  const isRapid = (now - (_tdDeckLastRiffleMs[side] || 0)) < 380;
  _tdDeckLastRiffleMs[side] = now;

  const prevIdx = isThem ? cmpThemDeckIdx : cmpMeDeckIdx;
  const nextIdx = ((prevIdx + delta) % total + total) % total;
  if (isThem) cmpThemDeckIdx = nextIdx;
  else cmpMeDeckIdx = nextIdx;

  playTradeHaptic('riffle');
  const col = document.querySelector(`#cmp-trade-body [data-td-deck-col="${side}"]`);
  const stage = col?.querySelector('.td-deck-stage');
  const topSlot = col?.querySelector('.td-deck-top');
  if (!col || !stage || !topSlot) { renderCompareView(true); return; }

  const them = compareData.them;
  const newTopCard = cards[nextIdx];
  const newPeekCard = cards[(nextIdx + 1) % total];

  // If an earlier pull-from-back animation was still pending commit, flush it first so front card NEVER freezes!
  clearTimeout(_tdDeckAnimTimers[side]);
  if (_tdDeckPendingTop[side]) {
    topSlot.innerHTML = renderTradeCardTile(_tdDeckPendingTop[side], side, them);
    _tdDeckPendingTop[side] = null;
  }
  stage.querySelectorAll('.td-deck-flyer').forEach(el => el.remove());
  stage.classList.remove('is-cycling');
  topSlot.classList.remove('is-promote-from-left', 'is-promote-from-right', 'is-settle-back');

  // Update deck counters immediately
  const statEl = col.querySelector('.td-col-stat');
  if (statEl) statEl.textContent = `${nextIdx + 1} / ${total}`;
  const posEl = col.querySelector('.td-deck-pos');
  if (posEl) posEl.textContent = `${nextIdx + 1} / ${total}`;

  const updatePeek = () => {
    const peekEl = stage.querySelector('.td-deck-peek');
    if (peekEl && newPeekCard) {
      peekEl.title = `Next card: ${newPeekCard.target_word || ''}`;
      peekEl.innerHTML = `${newPeekCard.image_url ? `<img class="td-peek-img" src="${esc(newPeekCard.image_url)}" alt="" loading="lazy" onerror="this.style.display='none'">` : ''}<span class="td-peek-word jp">${esc(newPeekCard.target_word || '')}</span>`;
    }
  };

  if (delta >= 0) {
    // Physically accurate SEND-TO-BACK: outgoing top card stays 100% opaque, arcs out past deck edge,
    // flips z-index BEHIND every slab (z-index: 1), and tucks flush at the very back of the stack!
    const flyer = document.createElement('div');
    flyer.className = `td-deck-flyer ${isThem ? 'is-send-back-right' : 'is-send-back-left'}`;
    const outgoingEl = topSlot.firstElementChild;
    if (outgoingEl) {
      outgoingEl.classList.remove('is-tilting', 'is-dragging-deck');
      outgoingEl.style.transform = '';
      flyer.appendChild(outgoingEl);
    } else {
      flyer.innerHTML = renderTradeCardTile(cards[prevIdx], side, them);
    }

    topSlot.innerHTML = renderTradeCardTile(newTopCard, side, them);
    updatePeek();
    stage.appendChild(flyer);
    stage.classList.add('is-cycling');
    void topSlot.offsetWidth;
    topSlot.classList.add(isThem ? 'is-promote-from-right' : 'is-promote-from-left');

    _tdDeckAnimTimers[side] = setTimeout(() => {
      flyer.remove();
      stage.classList.remove('is-cycling');
      topSlot.classList.remove('is-promote-from-left', 'is-promote-from-right');
    }, 530);
  } else if (isRapid) {
    // Rapid continuous scroll-up: update top card IMMEDIATELY on every tick with snappy crisp promote (zero freeze!)
    topSlot.innerHTML = renderTradeCardTile(newTopCard, side, them);
    updatePeek();
    void topSlot.offsetWidth;
    topSlot.classList.add(isThem ? 'is-promote-from-right' : 'is-promote-from-left');
    _tdDeckAnimTimers[side] = setTimeout(() => {
      topSlot.classList.remove('is-promote-from-left', 'is-promote-from-right');
    }, 240);
  } else {
    // Deliberate single step back: physically accurate PULL-FROM-BACK arc out from behind back slab onto top!
    // Keep the existing peek card until newTopCard actually lands on top so prevCard is NEVER shown twice!
    _tdDeckPendingTop[side] = newTopCard;
    const flyer = document.createElement('div');
    flyer.className = `td-deck-flyer ${isThem ? 'is-pull-back-right' : 'is-pull-back-left'}`;
    flyer.innerHTML = renderTradeCardTile(newTopCard, side, them);
    stage.appendChild(flyer);
    stage.classList.add('is-cycling');
    void topSlot.offsetWidth;
    topSlot.classList.add('is-settle-back');

    _tdDeckAnimTimers[side] = setTimeout(() => {
      _tdDeckPendingTop[side] = null;
      topSlot.innerHTML = '';
      const landed = flyer.firstElementChild;
      if (landed) topSlot.appendChild(landed);
      else topSlot.innerHTML = renderTradeCardTile(newTopCard, side, them);
      updatePeek();
      flyer.remove();
      stage.classList.remove('is-cycling');
      topSlot.classList.remove('is-settle-back');
    }, 520);
  }
}

function computeFlexTokenStats() {
  const raw = compareData?.overlap?.only_them || [];
  const cdMap = readFlexCooldownMap();
  let totalEligible = 0;
  let onCooldown = 0;
  let kataLeft = 0;
  const eligibleUnfiltered = [];
  for (const it of raw) {
    const w = typeof it === 'string' ? it : (it?.word || '');
    if (!w) continue;
    if (vocab.known?.has(w) || vocab.ignored?.has(w)) continue;
    if (typeof getWordStatus === 'function') {
      const st = getWordStatus(w, false);
      if (st === 'known' || st === 'ignore') continue;
    }
    if (isFlexTokenOnCooldown(it, cdMap)) {
      onCooldown++;
      continue;
    }
    if (cmpFlexDismissed.has(w)) continue;
    totalEligible++;
    if (isKatakanaFlexItem(it)) kataLeft++;
    eligibleUnfiltered.push(it);
  }
  const sorted = sortCmpFlexItems(eligibleUnfiltered, cmpThemFlexSort);
  const viewMatching = filterCmpFlexItems(sorted, cmpThemFlexQuery).length;
  return { totalEligible, viewMatching, onCooldown, kataLeft };
}

function formatFlexRemainingHtml(stats) {
  const s = stats || computeFlexTokenStats();
  const isSubset = !!(cmpThemFlexQuery.trim() || cmpThemFlexSort === 'katakana');
  const mainTxt = isSubset
    ? `<b>${s.viewMatching.toLocaleString()}</b> / ${s.totalEligible.toLocaleString()} left`
    : `<b>${s.totalEligible.toLocaleString()}</b> left`;
  const cdTxt = s.onCooldown > 0
    ? ` <span class="td-rem-sep">·</span> <span class="td-rem-cd" title="${s.onCooldown} token(s) resting on 7-day cooldown">${s.onCooldown.toLocaleString()} on 7d</span>`
    : '';
  return mainTxt + cdTxt;
}

function updateLiveKataPillCount() {
  if (!compareData?.overlap) return;
  const stats = computeFlexTokenStats();
  if (compareData.trade_summary) compareData.trade_summary.katakana_for_me = stats.kataLeft;
  const kataBtn = document.querySelector('#cmp-shell [data-td-coin-sort="katakana"]');
  if (kataBtn) {
    kataBtn.textContent = stats.kataLeft > 0 ? `カタカナ · ${stats.kataLeft}` : 'カタカナ';
  }
  const remEl = document.getElementById('td-coin-rem');
  if (remEl) {
    const nextHtml = formatFlexRemainingHtml(stats);
    if (remEl.innerHTML !== nextHtml) {
      remEl.innerHTML = nextHtml;
      remEl.classList.remove('is-tick');
      void remEl.offsetWidth;
      remEl.classList.add('is-tick');
    }
  }
}

function shootTradeCoinEl(coinEl, modeOrClaim, fromDictSync = false) {
  if (!coinEl || coinEl.classList.contains('is-shot-claim') || coinEl.classList.contains('is-shot-skip')) return;
  const w = coinEl.dataset.calChip || coinEl.dataset.tdCoinClaim || '';
  if (!w) return;
  const mode = typeof modeOrClaim === 'string'
    ? modeOrClaim
    : (modeOrClaim ? 'claim' : 'trash');
  const isClaim = mode === 'claim';

  if (popOpen && popAnchorEl && coinEl.contains(popAnchorEl)) closeDictPop(false);
  const lane = coinEl.parentElement;
  const origLaneIdx = lane ? Array.from(lane.querySelectorAll('.td-coin')).indexOf(coinEl) : 0;

  // Snapshot full pre-action item & vocab/continuum state so Ctrl+Z sends the token right back onto the table!
  const ovListBefore = compareData?.overlap?.only_them;
  const origItemRef = Array.isArray(ovListBefore)
    ? ovListBefore.find(it => (typeof it === 'string' ? it : it.word) === w)
    : null;
  const origItemSnap = origItemRef
    ? (typeof origItemRef === 'string' ? { word: origItemRef } : { ...origItemRef })
    : { word: w };
  const prevStatusForUndo = typeof getWordStatus === 'function' ? getWordStatus(w, false) : 'unknown';
  const prevProbForUndo = (typeof dictContCache !== 'undefined' && dictContCache instanceof Map && typeof dictContCache.get(w)?.data?.prob === 'number')
    ? dictContCache.get(w).data.prob
    : (typeof apUiState !== 'undefined' && apUiState?.probs && typeof apUiState.probs[w] === 'number'
      ? apUiState.probs[w]
      : (typeof origItemSnap.likely_prob === 'number' ? Math.max(0.05, Math.min(0.95, origItemSnap.likely_prob / 100)) : null));
  const hadExplicitOverride = (typeof dictContCache !== 'undefined' && dictContCache instanceof Map && typeof dictContCache.get(w)?.data?.prob === 'number')
    || (typeof apUiState !== 'undefined' && apUiState?.probs && typeof apUiState.probs[w] === 'number');

  cmpFlexDismissed.add(w);

  const eligible = filterCmpFlexItems(getCmpFlexEligibleList('only_them'), cmpThemFlexQuery);
  const replacement = eligible.find(cand => {
    const cw = typeof cand === 'string' ? cand : (cand.word || '');
    return cw && cw !== w && !cmpFlexShown.has(cw);
  }) || null;
  const replacementWord = replacement ? (typeof replacement === 'string' ? replacement : (replacement.word || '')) : '';

  const runNoUndo = fn => (typeof sangoWithoutUndo === 'function' ? sangoWithoutUndo(fn) : fn());

  if (isClaim) {
    const streak = playTradeHaptic('token-claim');
    spawnTradeSpark(coinEl, streak > 1 ? `+1 ×${streak}` : '+1', '#34D399');
    clearFlexTokenCooldown(w);
    if (!fromDictSync) {
      updateCmpOverlapCountsInPlace(w, 'known');
      runNoUndo(() => setWordStatus(w, 'known', '', true));
    }
    const comboEl = $('#td-combo-badge');
    if (comboEl) {
      if (streak >= 2) {
        comboEl.textContent = `×${streak}`;
        comboEl.hidden = false;
        comboEl.classList.remove('is-pop');
        void comboEl.offsetWidth;
        comboEl.classList.add('is-pop');
        clearTimeout(_tdComboTimer);
        _tdComboTimer = setTimeout(() => { if ($('#td-combo-badge')) $('#td-combo-badge').hidden = true; }, 2400);
      }
    }
    coinEl.classList.add('is-shot-claim');
  } else {
    playTradeHaptic('token-skip');
    spawnTradeSpark(coinEl, '7d', '#FB7185');
    coinEl.classList.add('is-shot-skip');
    // Put rejected / returned token on a 7-day cooldown & lower its likelihood persistently
    // so it stays off the table for 7d across refreshes and remains marked Unknown!
    const cdUnix = setFlexTokenCooldown(w, CMP_FLEX_COOLDOWN_DAYS);
    if (!fromDictSync && typeof setWordContinuumProb === 'function') {
      runNoUndo(() => setWordContinuumProb(w, 0.08, { flexCooldownDays: CMP_FLEX_COOLDOWN_DAYS })).catch(err => {
        console.warn('Flex 7d cooldown save failed:', err);
        if (typeof toast === 'function') toast(`Could not save 7d cooldown for ${w}`, true);
      });
    }
    const ovList = compareData?.overlap?.only_them;
    if (Array.isArray(ovList)) {
      const hit = ovList.find(it => (typeof it === 'string' ? it : it.word) === w);
      if (hit && typeof hit === 'object') {
        hit.likely = false;
        hit.likely_prob = 8;
        hit.cooldown_until = cdUnix;
      }
    }
    updateLiveKataPillCount();
  }

  // Register unified reversible Ctrl+Z / Cmd+Z undo that restores BOTH backend state AND flies the 3D token back onto the table!
  if (!fromDictSync && typeof sangoPushUndo === 'function') {
    const actionLabel = isClaim ? `Claim 「${w}」` : (mode === 'return' ? `Return 「${w}」` : `Skip 「${w}」`);
    sangoPushUndo(actionLabel, async () => {
      cmpFlexDismissed.delete(w);
      clearFlexTokenCooldown(w);

      if (isClaim) {
        updateCmpOverlapCountsInPlace(w, prevStatusForUndo || 'unknown');
        await runNoUndo(() => setWordStatus(w, prevStatusForUndo || 'unknown', '', true));
      } else {
        const safePrevStatus = prevStatusForUndo || 'unknown';
        // Never promote an unknown/learning Likely token (>=70%) to Known when undoing a Return/Trash!
        const restoreP = (hadExplicitOverride && prevProbForUndo !== null && Number.isFinite(prevProbForUndo))
          ? (safePrevStatus === 'known' ? prevProbForUndo : Math.min(0.69, prevProbForUndo))
          : (safePrevStatus === 'learning' ? 0.50 : 0.25);
        if (typeof setWordContinuumProb === 'function') {
          await runNoUndo(() => setWordContinuumProb(w, restoreP, {
            clearFlexCooldown: true,
            clearOverride: !hadExplicitOverride,
          }));
        }
        const ovList = compareData?.overlap?.only_them;
        if (Array.isArray(ovList)) {
          const hit = ovList.find(it => (typeof it === 'string' ? it : it.word) === w);
          if (hit && typeof hit === 'object') {
            hit.likely = !!origItemSnap.likely;
            if (origItemSnap.likely_prob !== undefined) hit.likely_prob = origItemSnap.likely_prob;
            delete hit.cooldown_until;
          }
        }
        updateLiveKataPillCount();
      }
      updateLiveKataPillCount();

      // Restore the chip back into the live DOM lane & 3D poker table!
      const liveLane = document.getElementById('td-coin-lane');
      const liveItem = (compareData?.overlap?.only_them || []).find(it => (typeof it === 'string' ? it : it.word) === w) || origItemSnap;
      if (liveLane) {
        const emptyEl = liveLane.querySelector('.td-empty');
        if (emptyEl) emptyEl.remove();
        if (replacementWord) {
          const repEl = liveLane.querySelector(`.td-coin[data-cal-chip="${CSS.escape(replacementWord)}"]`);
          if (repEl) repEl.remove();
          cmpFlexShown.delete(replacementWord);
        }
        if (!liveLane.querySelector(`.td-coin[data-cal-chip="${CSS.escape(w)}"]`)) {
          cmpFlexShown.add(w);
          const tmp = document.createElement('div');
          tmp.innerHTML = renderCoinTokenHtml(liveItem, Math.max(0, origLaneIdx));
          const restoredEl = tmp.firstElementChild;
          if (restoredEl) {
            const kids = liveLane.querySelectorAll('.td-coin');
            const refNode = kids[Math.max(0, Math.min(kids.length, origLaneIdx))] || null;
            liveLane.insertBefore(restoredEl, refNode);
          }
        }
      }
      updateLiveKataPillCount();
      if (window.SangoPoker3D && typeof window.SangoPoker3D.restoreChip === 'function') {
        window.SangoPoker3D.restoreChip(
          buildPokerChipDescriptor(liveItem),
          mode,
          replacementWord,
          Math.max(0, origLaneIdx)
        );
      }
      playTradeHaptic('token-claim');
    });
  }

  const used3d = !!(window.SangoPoker3D && window.SangoPoker3D.shootChip(
    w,
    mode,
    replacement ? buildPokerChipDescriptor(replacement) : null
  ));

  const finishDomSwap = () => {
    cmpFlexShown.delete(w);
    if (coinEl.parentNode) coinEl.remove();
    if (lane) {
      if (replacement) {
        const rw = typeof replacement === 'string' ? replacement : (replacement.word || '');
        cmpFlexShown.add(rw);
        const tmp = document.createElement('div');
        tmp.innerHTML = renderCoinTokenHtml(replacement, 1);
        const fresh = tmp.firstElementChild;
        if (fresh) {
          if (!used3d) fresh.classList.add('is-entering');
          lane.appendChild(fresh);
        }
      }
      const remaining = lane.querySelectorAll('.td-coin');
      if (!remaining.length) {
        lane.innerHTML = `<div class="td-empty">All synced.</div>`;
      }
    }
  };

  if (used3d) {
    finishDomSwap();
  } else {
    setTimeout(finishDomSwap, isClaim ? 230 : 180);
  }
}

function renderCompareView(preserveScroll = false) {
  const shell = $('#cmp-shell');
  if (!shell || !compareData) return;
  const prevWinY = window.scrollY;
  const me = compareData.me;
  const them = compareData.them;

  if (!them) {
    shell.innerHTML = `<div class="sub-empty-box">Select a friend to compare.</div>`;
    return;
  }

  const ov = compareData.overlap || {};
  const ts = compareData.trade_summary || {};
  const meCol = me.avatar_color || '#F59E0B';
  const thCol = them.avatar_color || '#6366F1';

  // ONLY shared shows you both watched orbit around the 69% Sync Sunset!
  const shows = (compareData.shared_shows || []).filter(s => s.anime_id !== 'example-japanese-stories' && (s.title || '').toLowerCase() !== 'japanese stories');
  const animeShows = shows.filter(s => !(s.kind === 'youtube' || (s.title || '').startsWith('YT · ')));

  // Collectible Coin-Flip Token Shooter (6 active coins at a time!)
  const themFlexAll = filterCmpFlexItems(getCmpFlexEligibleList('only_them'), cmpThemFlexQuery);
  cmpFlexShown = new Set();
  const coinSlice = themFlexAll.slice(0, CMP_COIN_LANE_SIZE);
  cmpFlexCursor = coinSlice.length;
  coinSlice.forEach(it => cmpFlexShown.add(typeof it === 'string' ? it : (it.word || '')));
  const coinLaneHtml = coinSlice.length
    ? coinSlice.map((item, idx) => renderCoinTokenHtml(item, idx)).join('')
    : `<div class="td-empty">${cmpThemFlexQuery || cmpThemFlexSort === 'katakana' ? 'No matches.' : 'All synced.'}</div>`;

  // Two Physical 3D Stacked Card Decks
  const myCardsAll = compareData.my_cards || [];
  const theirCardsAll = compareData.their_cards || [];
  const forMeI1 = Number(ts.for_me_i1 || 0);
  const forThemI1 = Number(ts.for_them_i1 || 0);
  const flexStats = computeFlexTokenStats();
  const kataForMe = flexStats.kataLeft;
  const flexRemHtml = formatFlexRemainingHtml(flexStats);

  const meRk = getAccountRank(me, me.known_count);
  const thRk = getAccountRank(them, them.known_count);
  const fmtRankJp = rk => `${rk.jp || ''}${rk.sub ? ' ' + rk.sub : ''}`.trim().replace(/Ⅲ/g, 'III').replace(/Ⅱ/g, 'II').replace(/Ⅰ/g, 'I');
  const fmtCmpRankSub = rk => {
    if (rk.pillars) {
      const cov = Math.round(Number(rk.coverage_pct ?? rk.pillars.vocab?.coverage_pct ?? 0));
      const nextLbl = rk.next_label ? fmtRankJp({ jp: rk.next_label }) : '';
      const showNext = nextLbl && nextLbl !== fmtRankJp(rk);
      const txt = showNext ? `~${cov}% cov · ${Math.round(Number(rk.pct) || 0)}% → ${nextLbl}` : `~${cov}% cov`;
      return `<span>${esc(txt)}</span>`;
    }
    return rk.to_next > 0 ? `<span>あと${rk.to_next.toLocaleString()}語</span>` : '';
  };
  const meRkTip = formatRankPillarsTooltip(meRk);
  const thRkTip = formatRankPillarsTooltip(thRk);
  const syncPct = Math.max(0, Math.min(100, Number(ov.pct ?? 0)));
  const syncCol = syncPct >= 80 ? '#34D399'
    : (syncPct >= 60 ? '#818CF8'
      : (syncPct >= 40 ? '#38BDF8'
        : (syncPct >= 20 ? '#A78BFA' : '#64748B')));
  const syncMix = `${Math.round(18 + (syncPct / 100) * 32)}%`;

  // Shared-only anime orbit around 69% Sunset (zero per-avatar side dots!)
  const sharedAnimeOrbs = animeShows.filter(s => s.thumb_url).slice(0, 8);
  const heroFloatsHtml = sharedAnimeOrbs.length
    ? `<div class="cmp-hero-floats" data-orbit-group="shared" data-orbit-rx="182" data-orbit-ry="82" data-orbit-speed="0.16" data-orbit-orb-r="21">${sharedAnimeOrbs.map((s, i) => {
        const baseRad = ((Math.PI * 2) / sharedAnimeOrbs.length) * i - Math.PI / 4;
        return `<div class="cmp-hero-orb-slot" data-orbit-item="${baseRad.toFixed(4)}">
          <button type="button" class="cmp-hero-orb" data-cmp-media-kind="anime" data-cmp-media-id="${esc(s.anime_id)}" data-cmp-media-title="${esc(s.title || '')}" title="${esc(s.title || '')}">
            <img src="${esc(s.thumb_url)}" alt="" loading="lazy">
          </button>
        </div>`;
      }).join('')}</div>`
    : '';

  const curLens = (typeof profPeerLens !== 'undefined' && profPeerLens === 'activity') ? 'activity' : 'trade';

  shell.innerHTML = `
    <div class="cmp-hero cmp-hero-unified" style="--l-col:${esc(meCol)};--r-col:${esc(thCol)};--sync-col:${syncCol};--sync-mix:${syncMix}">
      <div class="cmp-hero-top-utils">
        <button type="button" class="prof-seed-act cmp-back-pill" data-cmp-back="1" title="My Profile">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          <span>Profile</span>
        </button>
        <button type="button" class="prof-seed-act cmp-dm-pill" data-cmp-dm="${esc(them.id)}" title="DM ${esc(them.display_name)}">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
          <span>DM</span>
        </button>
      </div>

      <div class="cmp-fighter">
        ${renderCompareAvatarHtml(me)}
        <div style="min-width:0;flex:1">
          <div class="cmp-name-row">
            <span class="cmp-fname">${esc(me.display_name)}</span>
            <span class="rank-pill" style="--rk-c:${esc(meRk.color || '#38BDF8')}"${meRkTip ? ` title="${esc(meRkTip)}"` : ''}>${esc(fmtRankJp(meRk))}</span>
          </div>
          <div class="cmp-arch-sub" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <button type="button" class="cmp-known-explore-btn" data-cmp-me-known-btn="1" data-open-known-explorer="${esc(me.id)}" title="Browse known words">${Number(meRk.known_count ?? me.known_count ?? 0).toLocaleString()}語 ↗</button>
            ${fmtCmpRankSub(meRk)}
          </div>
          <div class="rank-bar-track"><div class="rank-bar-fill" style="width:${meRk.pct || 0}%;background:${esc(meRk.color || '#38BDF8')}"></div></div>
        </div>
      </div>

      <div class="cmp-vs-mid">
        ${heroFloatsHtml}
        <div class="cmp-vs-core">
          <div class="cmp-ambient-pct">${syncPct}%</div>
          <div class="cmp-compat-lbl">${esc(ov.title || 'Vocab Overlap')}</div>
          <div class="cmp-compat-sub">${(ov.shared_known_count || 0).toLocaleString()} shared · ${(ov.kanji_overlap || 0).toLocaleString()} kanji</div>
        </div>
      </div>

      <div class="cmp-fighter right">
        ${renderCompareAvatarHtml(them)}
        <div style="min-width:0;flex:1">
          <div class="cmp-name-row">
            <span class="cmp-fname">${esc(them.display_name)}</span>
            <span class="rank-pill" style="--rk-c:${esc(thRk.color || '#38BDF8')}"${thRkTip ? ` title="${esc(thRkTip)}"` : ''}>${esc(fmtRankJp(thRk))}</span>
          </div>
          <div class="cmp-arch-sub" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end">
            ${fmtCmpRankSub(thRk)}
            <button type="button" class="cmp-known-explore-btn" data-open-known-explorer="${esc(them.id)}" title="Browse known words">${Number(thRk.known_count ?? them.known_count ?? 0).toLocaleString()}語 ↗</button>
          </div>
          <div class="rank-bar-track"><div class="rank-bar-fill" style="width:${thRk.pct || 0}%;background:${esc(thRk.color || '#38BDF8')}"></div></div>
        </div>
      </div>
    </div>

    <div class="cmp-lens-bar">
      <div class="prof-lg-seg" role="tablist" aria-label="Peer profile view">
        <button type="button" class="prof-lg-seg-btn${curLens === 'trade' ? ' on' : ''}" data-peer-lens="trade" role="tab" aria-selected="${curLens === 'trade'}">Trade</button>
        <button type="button" class="prof-lg-seg-btn${curLens === 'activity' ? ' on' : ''}" data-peer-lens="activity" role="tab" aria-selected="${curLens === 'activity'}">Activity</button>
      </div>
      ${curLens === 'trade' ? `
      <div class="cmp-trade-ctrls">
        <button type="button" class="prof-seed-act td-shield-btn${cmpSpoilerShield ? ' on' : ''}" data-td-shield="1" title="Spoiler Shield: ${cmpSpoilerShield ? 'On' : 'Off'}" aria-label="Spoiler Shield">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
        </button>
      </div>` : ''}
    </div>

    <div id="cmp-trade-body" class="cmp-trade-body"${curLens !== 'trade' ? ' hidden' : ''}>
      <section class="td-section td-coin-shooter" style="--l-col:${esc(meCol)};--r-col:${esc(thCol)}">
        <div class="td-coin-hd">
          <div class="td-coin-sort-pills" role="tablist" aria-label="Token filter">
            <button type="button" class="prof-lg-fbtn${cmpThemFlexSort === 'likely' ? ' on' : ''}" data-td-coin-sort="likely">Likely</button>
            <button type="button" class="prof-lg-fbtn${cmpThemFlexSort === 'katakana' ? ' on' : ''}" data-td-coin-sort="katakana">カタカナ${kataForMe ? ` · ${kataForMe}` : ''}</button>
            <button type="button" class="prof-lg-fbtn${cmpThemFlexSort === 'common' ? ' on' : ''}" data-td-coin-sort="common">Common</button>
            <button type="button" class="prof-lg-fbtn${cmpThemFlexSort === 'rare' ? ' on' : ''}" data-td-coin-sort="rare">Rare</button>
          </div>
          <div class="td-coin-hd-right">
            <span class="td-coin-rem" id="td-coin-rem" aria-live="polite">${flexRemHtml}</span>
            <input type="search" id="cmp-them-flex-q" class="cmp-flex-q" value="${esc(cmpThemFlexQuery)}" placeholder="Filter…">
          </div>
        </div>
        <div class="td-poker-stage" id="td-poker-stage" data-grab-zone="">
          <canvas class="td-poker-canvas" id="td-poker-canvas" aria-label="3D Wooden Poker Chip Table"></canvas>
          <div class="td-coin-lane" id="td-coin-lane">${coinLaneHtml}</div>
          <div class="td-poker-trash-cue" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
          </div>
          <div class="td-poker-piles-bar">
            <button type="button" class="td-coin-pile" data-td-tower="me" data-open-known-explorer="${esc(me.id)}" title="Your unique tokens">
              <span class="td-pile-lbl">${esc(me.display_name)}</span>
              <span class="td-pile-num" data-td-my-stack="1" data-cmp-me-flex-cnt="1">${(ov.only_me_count || 0).toLocaleString()}</span>
              <span class="td-combo-badge" id="td-combo-badge" hidden>×2</span>
            </button>
            <div class="td-coin-pool" data-td-tower="peer" title="${esc(them.display_name)}'s unique tokens">
              <span class="td-pile-lbl">${esc(them.display_name)}</span>
              <span class="td-pile-num" data-td-peer-pool="1" data-cmp-them-flex-cnt="1">${(ov.only_them_count || 0).toLocaleString()}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="td-section td-decks-section td-decks-under-table">
        <div class="td-decks-row">
          ${renderStackedDeckHtml(myCardsAll, cmpMeDeckIdx, 'me', them, me.display_name, meCol, forThemI1)}
          <div class="td-decks-mid" aria-hidden="true">
            <span class="td-decks-swap">⇄</span>
          </div>
          ${renderStackedDeckHtml(theirCardsAll, cmpThemDeckIdx, 'them', them, them.display_name, thCol, forMeI1)}
        </div>
      </section>
    </div>`;

  if (preserveScroll) {
    if (Math.abs(window.scrollY - prevWinY) > 2) window.scrollTo(0, prevWinY);
  }
  if (typeof syncPeerLensVisibility === 'function') syncPeerLensVisibility();
  startCompareOrbits();

  // Mount Three.js WebGL2 3D Poker Chip Table & Stack Towers!
  if (window.SangoPoker3D) {
    if (curLens === 'trade') {
      window.SangoPoker3D.mount({
        meCol,
        peerCol: thCol,
        meCount: Number(ov.only_me_count || 0),
        peerCount: Number(ov.only_them_count || 0),
        meName: me.display_name || '',
        peerName: them.display_name || '',
        items: coinSlice.map(it => buildPokerChipDescriptor(it)),
      });
    } else {
      window.SangoPoker3D.dispose();
    }
  }
}

if ($('#cmp-shell')) {
  // Interactive 3D foil tilt + multi-layer parallax + horizontal pull/toss drag on 3D Stacked Decks
  // PLUS physical 3D Poker Chip Grab & Fling (left = claim into your pile, down = trash, right = return to peer!)
  let _tdTiltedCard = null;
  let _tdDrag = null;
  let _tdChipGrab = null;
  let _tdLastWheelMs = 0;

  $('#cmp-shell').addEventListener('wheel', e => {
    const stage = e.target.closest('[data-td-deck-stage]');
    if (!stage) return;
    const mag = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(mag) < 12) return;
    e.preventDefault();
    const now = Date.now();
    if (now - _tdLastWheelMs < 130) return;
    _tdLastWheelMs = now;
    riffleTradeDeck(stage.dataset.tdDeckStage, mag > 0 ? 1 : -1);
  }, { passive: false });

  $('#cmp-shell').addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (e.target.closest('button')) return;
    // 1. Grab a 3D Poker Chip directly off the wooden table!
    const coin = e.target.closest('.td-coin[data-td-coin-claim]');
    if (coin && window.SangoPoker3D && document.getElementById('td-poker-stage')?.classList.contains('is-3d-ready')) {
      const w = coin.dataset.calChip || coin.dataset.tdCoinClaim || '';
      if (w && window.SangoPoker3D.beginGrab(w, e.clientX, e.clientY)) {
        _tdChipGrab = { coin, word: w, shift: e.shiftKey };
        document.body.classList.add('td-chip-grabbing');
        e.preventDefault();
        return;
      }
    }
    // 2. Grab top card of a 3D Stacked Deck
    const card = e.target.closest('.td-deck-top .ca-card.td-card:not(.is-shielded)');
    if (!card) return;
    const stage = card.closest('[data-td-deck-stage]');
    if (!stage) return;
    _tdDrag = {
      card,
      side: stage.dataset.tdDeckStage,
      startX: e.clientX,
      startY: e.clientY,
      dx: 0,
      moved: false,
    };
  });

  window.addEventListener('pointermove', e => {
    if (_tdChipGrab && window.SangoPoker3D) {
      window.SangoPoker3D.moveGrab(e.clientX, e.clientY);
      return;
    }
    if (!_tdDrag) return;
    const dx = e.clientX - _tdDrag.startX;
    const dy = e.clientY - _tdDrag.startY;
    if (!_tdDrag.moved && Math.hypot(dx, dy) > 10 && Math.abs(dx) > Math.abs(dy)) {
      _tdDrag.moved = true;
      _tdDrag.card.classList.add('is-dragging-deck');
    }
    if (_tdDrag.moved) {
      _tdDrag.dx = dx;
      const clamped = Math.max(-140, Math.min(140, dx));
      const rot = (clamped * 0.08).toFixed(2);
      _tdDrag.card.style.transform = `translate3d(${clamped}px, ${Math.min(12, Math.abs(clamped) * 0.08)}px, 0) rotate(${rot}deg)`;
    }
  });

  window.addEventListener('pointerup', () => {
    if (_tdChipGrab && window.SangoPoker3D) {
      const g = _tdChipGrab;
      _tdChipGrab = null;
      document.body.classList.remove('td-chip-grabbing');
      const res = window.SangoPoker3D.endGrab();
      if (g.coin) {
        g.coin.dataset.justGrabbed = '1';
        setTimeout(() => { if (g.coin) delete g.coin.dataset.justGrabbed; }, 120);
      }
      if (res.action === 'click') {
        if (g.shift) openDictPop(g.coin);
        else shootTradeCoinEl(g.coin, 'claim');
      } else if (res.action === 'claim') {
        shootTradeCoinEl(g.coin, 'claim');
      } else if (res.action === 'trash') {
        shootTradeCoinEl(g.coin, 'trash');
      } else if (res.action === 'return') {
        shootTradeCoinEl(g.coin, 'return');
      }
      return;
    }
    if (!_tdDrag) return;
    const d = _tdDrag;
    _tdDrag = null;
    if (!d.moved) return;
    d.card.classList.remove('is-dragging-deck');
    d.card.style.transform = '';
    d.card.dataset.justDragged = '1';
    setTimeout(() => { delete d.card.dataset.justDragged; }, 80);

    if (d.side === 'them' && d.dx < -78) {
      d.card.querySelector('.ca-trade-claim')?.click();
    } else if (d.side === 'me' && d.dx > 78) {
      d.card.querySelector('.ca-trade-offer')?.click();
    } else if (Math.abs(d.dx) > 54) {
      riffleTradeDeck(d.side, d.dx < 0 ? 1 : -1);
    }
  });

  // Feed live hover coordinates into the Three.js 3D Poker Chip engine (hysteresis-locked resting anchors — zero edge spazz!)
  $('#cmp-shell').addEventListener('pointermove', e => {
    if (window.SangoPoker3D) {
      if (typeof window.SangoPoker3D.setHoverFromPointer === 'function') {
        window.SangoPoker3D.setHoverFromPointer(e.clientX, e.clientY);
      } else {
        const coin = e.target.closest('.td-coin');
        if (coin && coin.dataset.calChip) {
          const r = coin.getBoundingClientRect();
          const nx = r.width > 4 ? ((e.clientX - r.left) / r.width) * 2 - 1 : 0;
          const ny = r.height > 4 ? ((e.clientY - r.top) / r.height) * 2 - 1 : 0;
          window.SangoPoker3D.setHover(coin.dataset.calChip, nx, ny);
        } else {
          window.SangoPoker3D.setHover('');
        }
      }
      const tower = e.target.closest('[data-td-tower]');
      window.SangoPoker3D.setTowerHover('me', tower?.dataset.tdTower === 'me');
      window.SangoPoker3D.setTowerHover('peer', tower?.dataset.tdTower === 'peer');
    }
    if (_tdDrag && _tdDrag.moved) return;
    const card = e.target.closest('.ca-card.td-card:not(.is-shielded)');
    if (_tdTiltedCard && _tdTiltedCard !== card) {
      _tdTiltedCard.style.removeProperty('--td-rx');
      _tdTiltedCard.style.removeProperty('--td-ry');
      _tdTiltedCard.style.removeProperty('--td-px');
      _tdTiltedCard.style.removeProperty('--td-py');
      _tdTiltedCard.classList.remove('is-tilting');
      _tdTiltedCard = null;
    }
    if (!card) return;
    const r = card.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    const px = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    const py = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    const ry = ((px - 0.5) * 9).toFixed(2);
    const rx = ((0.5 - py) * 8).toFixed(2);
    card.style.setProperty('--td-rx', `${rx}deg`);
    card.style.setProperty('--td-ry', `${ry}deg`);
    card.style.setProperty('--td-mx', `${Math.round(px * 100)}%`);
    card.style.setProperty('--td-my', `${Math.round(py * 100)}%`);
    card.style.setProperty('--td-px', `${((px - 0.5) * -8).toFixed(1)}px`);
    card.style.setProperty('--td-py', `${((py - 0.5) * -6).toFixed(1)}px`);
    card.classList.add('is-tilting');
    _tdTiltedCard = card;
  });
  $('#cmp-shell').addEventListener('pointerleave', () => {
    if (window.SangoPoker3D) {
      window.SangoPoker3D.setHover('');
      window.SangoPoker3D.setTowerHover('me', false);
      window.SangoPoker3D.setTowerHover('peer', false);
    }
    if (_tdTiltedCard) {
      _tdTiltedCard.style.removeProperty('--td-rx');
      _tdTiltedCard.style.removeProperty('--td-ry');
      _tdTiltedCard.style.removeProperty('--td-px');
      _tdTiltedCard.style.removeProperty('--td-py');
      _tdTiltedCard.classList.remove('is-tilting');
      _tdTiltedCard = null;
    }
  });

  // Right-click the hero token to fling it right back onto peer's pile (7d cooldown)!
  $('#cmp-shell').addEventListener('contextmenu', e => {
    const coin = e.target.closest('.td-coin');
    if (!coin) return;
    e.preventDefault();
    shootTradeCoinEl(coin, 'return');
  });

  // Rapid-fire Flex keyboard shortcuts when Peer Trade Desk is visible (← claim to Your pile, → return to Peer's pile for 7d)
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const stage = document.getElementById('td-poker-stage');
    if (!stage || stage.offsetParent === null) return;
    const profView = document.getElementById('v-profile');
    if (!profView || profView.hidden || profView.classList.contains('arena-mode') || profView.classList.contains('dms-mode')) return;
    if (typeof popOpen !== 'undefined' && popOpen) return;
    const coin = stage.querySelector('#td-coin-lane .td-coin');
    if (!coin) return;
    e.preventDefault();
    shootTradeCoinEl(coin, e.key === 'ArrowLeft' ? 'claim' : 'return');
  });

  $('#cmp-shell').addEventListener('input', e => {
    if (e.target.id === 'cmp-them-flex-q') {
      cmpThemFlexQuery = e.target.value || '';
      const pos = e.target.selectionStart || cmpThemFlexQuery.length;
      renderCompareView(true);
      const inp = $('#cmp-them-flex-q');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
      return;
    }
  });
  $('#cmp-shell').addEventListener('click', async e => {
    const backBtn = e.target.closest('[data-cmp-back]');
    if (backBtn) {
      if (typeof viewingProfileId !== 'undefined') viewingProfileId = '';
      if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
      return;
    }
    const dmBtn = e.target.closest('[data-cmp-dm]');
    if (dmBtn) {
      const pid = dmBtn.dataset.cmpDm;
      if (pid && typeof dmActivePeerId !== 'undefined') dmActivePeerId = pid;
      if (typeof profFold !== 'undefined') profFold = 'dms';
      if (typeof renderMyProfilePane === 'function') renderMyProfilePane();
      return;
    }
    const lensBtn = e.target.closest('[data-peer-lens]');
    if (lensBtn) {
      if (typeof window.setProfilePeerLens === 'function') {
        window.setProfilePeerLens(lensBtn.dataset.peerLens);
      }
      renderCompareView(true);
      return;
    }
    const tdFilt = e.target.closest('[data-td-filter]');
    if (tdFilt) {
      cmpTradeFilter = tdFilt.dataset.tdFilter || 'all';
      renderCompareView(true);
      return;
    }
    const coinSort = e.target.closest('[data-td-coin-sort]');
    if (coinSort) {
      cmpThemFlexSort = coinSort.dataset.tdCoinSort || 'likely';
      try { localStorage.setItem('sango.cmpThemFlexSort', cmpThemFlexSort); } catch {}
      renderCompareView(true);
      return;
    }
    const shieldBtn = e.target.closest('[data-td-shield]');
    if (shieldBtn) {
      cmpSpoilerShield = !cmpSpoilerShield;
      renderCompareView(true);
      return;
    }
    const riffleBtn = e.target.closest('[data-td-riffle]');
    if (riffleBtn) {
      e.stopPropagation();
      riffleTradeDeck(riffleBtn.dataset.tdRiffle, Number(riffleBtn.dataset.tdDir || 1));
      return;
    }
    const revBtn = e.target.closest('[data-td-reveal]');
    if (revBtn) {
      e.stopPropagation();
      playTradeHaptic('reveal');
      cmpRevealedSpoilers.add(revBtn.dataset.tdReveal);
      const card = revBtn.closest('.ca-card');
      if (card) {
        card.classList.remove('is-shielded');
        revBtn.remove();
      } else {
        renderCompareView(true);
      }
      return;
    }
    const coinSkip = e.target.closest('[data-td-coin-skip]');
    if (coinSkip) {
      e.stopPropagation();
      shootTradeCoinEl(coinSkip.closest('.td-coin'), 'trash');
      return;
    }
    const coinClaim = e.target.closest('.td-coin[data-td-coin-claim]');
    if (coinClaim) {
      e.stopPropagation();
      if (coinClaim.dataset.justGrabbed === '1') return;
      if (e.shiftKey) { openDictPop(coinClaim); return; }
      shootTradeCoinEl(coinClaim, 'claim');
      return;
    }
    const offerBtn = e.target.closest('[data-td-offer-card]');
    if (offerBtn) {
      e.stopPropagation();
      if (offerBtn.dataset.busy === '1') return;
      offerBtn.dataset.busy = '1';
      const cid = offerBtn.dataset.tdOfferCard;
      const pid = offerBtn.dataset.tdPeer;
      const cardEl = offerBtn.closest('.ca-card');
      try {
        if (typeof sendDmPayload === 'function' && cid && pid) {
          const ok = await sendDmPayload({ card_id: cid, text: '' }, [pid]);
          if (ok) {
            playTradeHaptic('card-offer');
            spawnTradeSpark(offerBtn, 'SENT', '#FB7185');
            if (cardEl) {
              cardEl.classList.remove('is-offered-slide');
              void cardEl.offsetWidth;
              cardEl.classList.add('is-offered-slide');
            }
            offerBtn.classList.add('saved');
            offerBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
            setTimeout(() => riffleTradeDeck('me', 1), 360);
          }
        }
      } finally {
        offerBtn.dataset.busy = '';
      }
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
    const rival = e.target.closest('[data-cmp-target]');
    if (rival) { loadCompareView(rival.dataset.cmpTarget); return; }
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
    // Claiming or opening ANY card on the 3D Deck hot-loads straight into Card Creator if open!
    const openCard = e.target.closest('[data-cmp-open-card]');
    if (openCard) {
      const cardEl = openCard.closest('.ca-card');
      if (cardEl && cardEl.dataset.justDragged === '1') return;
      e.stopPropagation();
      const cardId = openCard.dataset.cmpOpenCard;
      const owner = openCard.dataset.cmpOwner;
      if (owner === 'me') {
        selectedCardId = cardId;
        if (isCardsStudioVisible()) {
          renderCardsStudio(true);
        } else {
          setTab('cards');
          renderCardsStudio(true);
        }
        return;
      }
      if (openCard.dataset.busy === '1') return;
      openCard.dataset.busy = '1';
      const claimOrb = cardEl?.querySelector('.ca-trade-claim') || openCard;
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
          playTradeHaptic('card-claim');
          spawnTradeSpark(claimOrb, '+CARD', '#34D399');
          if (res.anki_card_counts) state.anki_card_counts = res.anki_card_counts;
          if (typeof window.hotLoadCardInCreator === 'function') {
            window.hotLoadCardInCreator(res.card);
          }
          if (cardEl) {
            cardEl.classList.remove('is-claimed-flash');
            void cardEl.offsetWidth;
            cardEl.classList.add('is-claimed-flash');
          }
          if (claimOrb && claimOrb.classList.contains('ca-trade-claim')) {
            claimOrb.classList.add('saved');
            claimOrb.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
          }
          if (res.card.id && typeof sangoRegisterCardUndo === 'function') {
            sangoRegisterCardUndo(res.card.id, `Claim card 「${res.card.word || ''}」`, () => {
              if (claimOrb && claimOrb.isConnected && claimOrb.classList.contains('ca-trade-claim')) {
                claimOrb.classList.remove('saved');
                claimOrb.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
              }
            });
          }
          const alreadyOpenInSangos = isCardsStudioVisible();
          if (alreadyOpenInSangos) {
            setTimeout(() => riffleTradeDeck('them', 1), 380);
          } else {
            setTab('cards');
            renderCardsStudio(true);
          }
        }
      } catch (err) {
        toast(err.message || 'Could not claim card', true);
      } finally {
        openCard.dataset.busy = '';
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
      const isKnownMe = liveSt === 'known';
      const isLearnMe = liveSt === 'learning';
      const btnCls = isKnownMe ? 'is-known' : (isLearnMe ? 'is-learning' : '');
      const btnLbl = isKnownMe ? (isSelf ? 'Known ✓' : 'Shared ✓') : (isLearnMe ? 'Learning' : '+ Mark Known');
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

