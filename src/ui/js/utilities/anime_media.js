/* ================= RENDER: ANIME ================= */
function renderContinueWatching() {
  const host = $('#anime-continue');
  if (!host) return;
  if (selectedAnimeId) { host.hidden = true; return; }

  // Gather most recent watched episode per anime from progress + history + currentTrack
  const byAnime = new Map();
  const considerEntry = (aid, eid, pos, dur, completions, ts) => {
    const anime = getAnime(aid);
    if (!anime) return;
    const ep = getEpisode(aid, eid);
    if (!ep || !ep.available) return;
    const prev = byAnime.get(aid);
    if (!prev || ts >= prev.ts) {
      const effectiveDur = dur || ep.duration_secs || 0;
      const pct = effectiveDur > 0 ? (pos / effectiveDur) : 0;
      let targetEp = ep;
      let targetPos = pos || 0;
      let targetDur = effectiveDur;
      if (pct >= 0.93 || (completions > 0 && pos < 3)) {
        const idx = anime.episodes.findIndex(e => e.id === ep.id);
        const nextEp = anime.episodes.slice(idx + 1).find(e => e.available);
        if (nextEp) {
          const nextPr = getProgress(aid, nextEp.id);
          targetEp = nextEp;
          targetPos = nextPr ? (nextPr.position_secs || 0) : 0;
          targetDur = (nextPr && nextPr.duration_secs) || nextEp.duration_secs || 0;
        }
      }
      byAnime.set(aid, { anime, ep: targetEp, pos: targetPos, dur: targetDur, ts });
    }
  };

  const progObj = state.progress || {};
  for (const [key, pr] of Object.entries(progObj)) {
    if (key.startsWith('yt::') || key.startsWith('yt/')) continue;
    const sep = key.includes('/') ? '/' : (key.includes('::') ? '::' : '');
    if (!sep) continue;
    const [aid, eid] = key.split(sep);
    if ((pr.position_secs || 0) < 3 && !(pr.completions > 0)) continue;
    const ts = Date.parse(pr.last_played_at || pr.updated_at || '') || 0;
    considerEntry(aid, eid, pr.position_secs || 0, pr.duration_secs || 0, pr.completions || 0, ts);
  }
  for (const h of (state.history || [])) {
    if (!h.anime_id || !h.episode_id) continue;
    const pr = getProgress(h.anime_id, h.episode_id);
    const ts = Date.parse(h.ended_at || h.started_at || '') || 0;
    considerEntry(h.anime_id, h.episode_id, pr ? (pr.position_secs || 0) : 0, pr ? (pr.duration_secs || 0) : 0, pr ? (pr.completions || 0) : 0, ts);
  }
  if (currentTrack && currentTrack.anime && currentTrack.ep) {
    considerEntry(currentTrack.anime.id, currentTrack.ep.id, safeFinitePos(audio.currentTime), safeLocalDuration(), 0, Date.now());
  }

  const animeItems = Array.from(byAnime.values()).map(it => ({ kind: 'anime', ...it }));

  // Collect Continue Watching ImmersionTube videos (state.progress['yt/...'] + state.youtube + state.history + active ytCurrentVideo)
  const ytCatalogById = new Map();
  for (const v of (state.youtube || [])) {
    if (v && v.id) ytCatalogById.set(v.id, v);
  }
  const byTube = new Map();
  const considerTube = (vidId, title, channel, pos, dur, completions, ts, hasSubs) => {
    if (!vidId) return;
    const cat = ytCatalogById.get(vidId) || null;
    const effTitle = title || cat?.title || '';
    const effChannel = (channel || cat?.channel || '').replace(/^YT\s*·\s*/i, '');
    const effDur = dur || cat?.duration_secs || 0;
    const effSubs = hasSubs !== undefined ? !!hasSubs : !!(cat?.has_subs);
    const prev = byTube.get(vidId);
    if (!prev || ts >= prev.ts) {
      byTube.set(vidId, {
        kind: 'tube',
        vidId,
        title: effTitle || prev?.title || vidId,
        channel: effChannel || prev?.channel || 'ImmersionTube',
        pos: pos || prev?.pos || 0,
        dur: effDur || prev?.dur || 0,
        completions: completions || prev?.completions || 0,
        has_subs: effSubs || !!prev?.has_subs,
        ts: Math.max(ts || 0, prev?.ts || 0)
      });
    } else {
      if (!prev.title || prev.title === prev.vidId) prev.title = effTitle || prev.title;
      if (!prev.channel || prev.channel === 'ImmersionTube') prev.channel = effChannel || prev.channel;
      if (!prev.dur && effDur) prev.dur = effDur;
      if (pos > prev.pos) prev.pos = pos;
    }
  };
  for (const [key, pr] of Object.entries(progObj)) {
    if (!key.startsWith('yt/') && !key.startsWith('yt::')) continue;
    const vidId = key.startsWith('yt/') ? key.slice(3) : key.slice(4);
    if ((pr.position_secs || 0) < 2 && !(pr.completions > 0)) continue;
    const ts = Date.parse(pr.last_played_at || pr.updated_at || '') || 0;
    considerTube(vidId, '', '', pr.position_secs || 0, pr.duration_secs || 0, pr.completions || 0, ts, undefined);
  }
  for (const h of (state.history || [])) {
    if (h.anime_id !== 'yt' || !h.episode_id) continue;
    const pr = getProgress('yt', h.episode_id);
    const ts = Date.parse(h.ended_at || h.started_at || '') || 0;
    considerTube(h.episode_id, h.episode_title || '', h.anime_title || '', pr ? (pr.position_secs || 0) : 0, pr ? (pr.duration_secs || 0) : 0, pr ? (pr.completions || 0) : 0, ts, undefined);
  }
  if (ytCurrentVideo && ytCurrentVideo.id) {
    considerTube(ytCurrentVideo.id, ytCurrentVideo.title || '', ytCurrentVideo.channel || '', ytAdapter.getTime() || 0, ytAdapter.getDuration() || ytCurrentVideo.duration_secs || 0, 0, Date.now(), ytCurrentVideo.has_subs);
  }
  const tubeItems = Array.from(byTube.values()).filter(t => t.title && t.title !== t.vidId);

  const allItems = [...animeItems, ...tubeItems].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  if (allItems.length === 0) { host.hidden = true; host.innerHTML = ''; return; }
  const hasBoth = animeItems.length > 0 && tubeItems.length > 0;
  if (!hasBoth) window._cwFilter = 'all';
  const curCwF = window._cwFilter || 'all';
  const filtered = (curCwF === 'anime' ? animeItems : (curCwF === 'tube' ? tubeItems : allItems))
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, 12);

  host.hidden = false;
  host.innerHTML = `
    <div class="cw-hd-row">
      <div class="cw-hd">Continue Watching</div>
      ${hasBoth ? `
        <div class="cw-filters">
          <button type="button" class="cw-fbtn${curCwF === 'all' ? ' on' : ''}" data-cw-filter="all">All (${allItems.length})</button>
          <button type="button" class="cw-fbtn anime${curCwF === 'anime' ? ' on' : ''}" data-cw-filter="anime">Media (${animeItems.length})</button>
          <button type="button" class="cw-fbtn tube${curCwF === 'tube' ? ' on' : ''}" data-cw-filter="tube">ImmersionTube (${tubeItems.length})</button>
        </div>` : ''}
    </div>
    <div class="shelf-carousel">
      <button type="button" class="shelf-edge left" data-shelf-dir="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
      <div class="cw-row">
      ${filtered.map(it => {
        if (it.kind === 'tube') {
          const pct = it.dur > 0 ? Math.min(100, (it.pos / it.dur) * 100) : 0;
          const thumbSrc = `https://i.ytimg.com/vi/${encodeURIComponent(it.vidId)}/hqdefault.jpg`;
          const timeStr = it.pos > 2
            ? `${fmtClock(it.pos)}${it.dur ? ' / ' + fmtClock(it.dur) : ''}`
            : (it.dur ? fmtClock(it.dur) : 'Resume in ImmersionTube');
          return `
            <div class="cw-card cw-tube" data-cw-yt="${esc(it.vidId)}" title="Resume in ImmersionTube: ${esc(it.title)}">
              <div class="cw-thumb"><img src="${thumbSrc}" alt="${esc(it.title)}" loading="lazy"></div>
              <div class="cw-play-ov">${IC_PLAY}</div>
              <div class="cw-meta">
                <div class="cw-title">${esc(it.title)}</div>
                <div class="cw-ep"><span class="cw-ch-dot"></span><span>${esc(it.channel)}</span></div>
                <div class="cw-time">${timeStr}</div>
              </div>
              <div class="cw-prog-wrap"><div class="cw-prog" style="width:${pct.toFixed(1)}%"></div></div>
            </div>`;
        }
        const pct = it.dur > 0 ? Math.min(100, (it.pos / it.dur) * 100) : 0;
        const fallbackCover = it.anime.has_cover ? coverUrl(it.anime) : '';
        const thumbSrc = `/api/thumb/${encodeURIComponent(it.anime.id)}/${encodeURIComponent(it.ep.id)}`;
        const thumbHtml = `<img src="${thumbSrc}" alt="${esc(it.anime.title)}" loading="lazy" onerror="${fallbackCover ? `this.onerror=null;this.src='${esc(fallbackCover)}'` : 'this.style.display=\'none\''}">`;
        const logoSrc = `/logo/${encodeURIComponent(it.anime.id)}?title=${encodeURIComponent(it.anime.title)}`;
        const timeStr = it.pos > 3
          ? `${fmtClock(it.pos)}${it.dur ? ' / ' + fmtClock(it.dur) : ''}`
          : (it.dur ? `Up next · ${fmtClock(it.dur)}` : 'Up next');
        return `
          <div class="cw-card cw-anime" data-cw-aid="${esc(it.anime.id)}" data-cw-eid="${esc(it.ep.id)}" title="Resume ${esc(it.anime.title)} — EP ${pad(it.ep.number)}">
            <div class="cw-thumb">${thumbHtml}</div>
            <div class="cw-play-ov">${IC_PLAY}</div>
            <div class="cw-meta">
              <img class="cw-logo-img" src="${logoSrc}" alt="${esc(it.anime.title)}" loading="lazy" onerror="this.hidden=true;const n=this.nextElementSibling;if(n)n.hidden=false;">
              <div class="cw-title" hidden>${esc(it.anime.title)}</div>
              <div class="cw-ep">EP ${pad(it.ep.number)} · ${esc(it.ep.title)}</div>
              <div class="cw-time">${timeStr}</div>
            </div>
            <div class="cw-prog-wrap"><div class="cw-prog" style="width:${pct.toFixed(1)}%"></div></div>
          </div>`;
      }).join('')}
      </div>
      <button type="button" class="shelf-edge right" data-shelf-dir="1" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
    </div>`;

  initShelfCarousels(host);

  $$('[data-cw-filter]', host).forEach(btn => {
    btn.onclick = () => { window._cwFilter = btn.dataset.cwFilter || 'all'; renderContinueWatching(); };
  });
  $$('[data-cw-aid]', host).forEach(card => {
    card.onclick = () => { playAnime(card.dataset.cwAid, card.dataset.cwEid); setTab('subs'); };
  });
  $$('[data-cw-yt]', host).forEach(card => {
    card.onclick = () => {
      const id = card.dataset.cwYt;
      const hit = byTube.get(id);
      if (hit) {
        openYtVideo({ id: hit.vidId, title: hit.title, channel: hit.channel, duration_secs: hit.dur, has_subs: hit.has_subs });
      }
    };
  });
}

let smartPromptSeed = 0;

function inferAnimeGenres(a) {
  if (Array.isArray(a.genres) && a.genres.length) return a.genres;
  const hay = `${a.title || ''} ${a.jp_title || ''} ${a.description || ''}`.toLowerCase();
  const out = [];
  if (/fight|hero|quirk|martial|battle|hanma|baki|shonen|combat|strength|power|villain/.test(hay)) out.push('Action');
  if (/time|scientist|stone|science|future|gadget|lab|experiment|civilization|machine/.test(hay)) out.push('Sci-Fi');
  if (/mystery|escape|orphanage|dark|secret|thrill|suspense|demon|monster|murder|assassin/.test(hay)) out.push('Thriller');
  if (/reincarnat|fantasy|magic|world|adventure|quest|sword/.test(hay)) out.push('Fantasy');
  if (/wedding|love|romance|feelings|marry|heart|bride/.test(hay)) out.push('Romance');
  if (/drama|life|school|grow|struggle|family|friend/.test(hay)) out.push('Drama');
  return out.length ? out : ['Anime'];
}

// ================= 5-BRAIN ANIME COMPREHENSION ENGINE =================
const seriesCompCache = new Map(); // animeId -> { pct, known_uniq, total_uniq, sampled_eps }
let seriesCompVocabSig = '';
let seriesCompFetching = false;

// Smash Bros Lv. 1–9 spectrum × Earthquake Magnitude Odometer (M 1.0 -> M 9.9)
const MAG_SEG_COLORS = [
  '#818CF8', // 1: Micro (violet-indigo)
  '#60A5FA', // 2: Minor (blue)
  '#38BDF8', // 3: Minor+ (cyan)
  '#34D399', // 4: Light (emerald)
  '#A3E635', // 5: Moderate- (lime)
  '#FACC15', // 6: Moderate (yellow)
  '#FB923C', // 7: Strong (orange)
  '#F87171', // 8: Major (crimson)
  '#FF1E42', // 9: Cataclysm (hazard red)
];

// Precompute 9 clean 180-degree semicircular arc segments (center 22,22, radius 16.5)
const MAG_ARC_PATHS = (() => {
  const cx = 22, cy = 22, r = 16.5, n = 9, gapDeg = 3.2;
  const span = 180 / n;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a0 = (180 + i * span + gapDeg / 2) * (Math.PI / 180);
    const a1 = (180 + (i + 1) * span - gapDeg / 2) * (Math.PI / 180);
    const x0 = (cx + r * Math.cos(a0)).toFixed(2);
    const y0 = (cy + r * Math.sin(a0)).toFixed(2);
    const x1 = (cx + r * Math.cos(a1)).toFixed(2);
    const y1 = (cy + r * Math.sin(a1)).toFixed(2);
    out.push(`M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`);
  }
  return out;
})();

function pctToMagnitude(pct) {
  const p = Math.max(0, Math.min(100, Number(pct)));
  // Calibrated seismic curve: higher magnitude = exponentially more intense / intimidating!
  // 100%->1.0, 90%->2.0, 80%->3.0, 70%->4.0, 60%->5.2, 50%->6.5, 38%->7.7, 25%->8.8, 10%->9.5, 0%->9.9
  const pts = [
    [100, 1.0], [90, 2.0], [80, 3.0], [70, 4.0], [60, 5.2],
    [50, 6.5], [38, 7.7], [25, 8.8], [10, 9.5], [0, 9.9],
  ];
  for (let i = 0; i < pts.length - 1; i++) {
    const [pHi, mLo] = pts[i];
    const [pLo, mHi] = pts[i + 1];
    if (p >= pLo) {
      const t = (pHi - p) / Math.max(1, pHi - pLo);
      return Math.round((mLo + t * (mHi - mLo)) * 10) / 10;
    }
  }
  return 9.9;
}

function computeBrainMeta(pct) {
  if (pct === null || pct === undefined || Number.isNaN(Number(pct))) {
    return { mag: null, lv: 0, pct: null, color: '#94A3B8', label: 'Scanning…', sev: 'idle' };
  }
  const p = Math.max(0, Math.min(100, Math.round(Number(pct))));
  const mag = pctToMagnitude(p);
  const lv = Math.max(1, Math.min(9, Math.floor(mag)));
  // 9 comprehension-themed difficulty levels (1 = Effortless .. 9 = Opaque)
  if (lv === 1) return { mag, lv, pct: p, color: '#818CF8', label: 'Effortless', sev: 'calm' };
  if (lv === 2) return { mag, lv, pct: p, color: '#60A5FA', label: 'Clear', sev: 'calm' };
  if (lv === 3) return { mag, lv, pct: p, color: '#38BDF8', label: 'Smooth', sev: 'calm' };
  if (lv === 4) return { mag, lv, pct: p, color: '#34D399', label: 'Steady', sev: 'light' };
  if (lv === 5) return { mag, lv, pct: p, color: '#FACC15', label: 'Stretch', sev: 'mod' };
  if (lv === 6) return { mag, lv, pct: p, color: '#FB923C', label: 'Dense', sev: 'strong' };
  if (lv === 7) return { mag, lv, pct: p, color: '#F87171', label: 'Taxing', sev: 'major' };
  if (lv === 8) return { mag, lv, pct: p, color: '#EF4444', label: 'Brutal', sev: 'great' };
  return { mag, lv: 9, pct: p, color: '#FF1E42', label: 'Opaque', sev: 'cataclysm' };
}

function formatSeasonEpLabel(eps, longForm = false) {
  const list = Array.isArray(eps) ? eps : [];
  if (!list.length) return '';
  const seasons = getSeasonListForAnime(list);
  const mainSeasons = seasons.filter(s => s.season > 0).length;
  const sCount = mainSeasons > 0 ? mainSeasons : (seasons.length > 0 ? 1 : 0);
  const sPart = sCount > 0 ? `${sCount} ${sCount === 1 ? 'Season' : 'Seasons'}` : '';
  const ePart = longForm
    ? `${list.length} ${list.length === 1 ? 'Episode' : 'Episodes'}`
    : `${list.length} ep${list.length === 1 ? '' : 's'}`;
  return sPart ? `${sPart} · ${ePart}` : ePart;
}

function buildBrainMeterInner(pct, opts = {}) {
  const m = computeBrainMeta(pct);
  const showPct = opts.showPct !== false;
  const showLabel = opts.showLabel !== false;
  const frac = m.mag !== null ? Math.max(0, Math.min(1, (m.mag - 1.0) / 8.9)) : 0;
  const angleDeg = -90 + frac * 180;
  const litSegs = m.mag !== null ? Math.max(1, Math.min(9, Math.round(frac * 8) + 1)) : 0;
  const segsHtml = MAG_ARC_PATHS.map((d, idx) =>
    `<path class="mag-seg ${idx < litSegs ? 'lit' : 'dim'}" d="${d}" stroke="${MAG_SEG_COLORS[idx]}"/>`
  ).join('');
  const magTxt = m.mag !== null ? m.mag.toFixed(1) : '—';
  return `
    <span class="mag-gauge-wrap">
      <svg class="mag-svg" viewBox="2 2.5 40 23" aria-hidden="true">
        ${segsHtml}
        <g class="mag-needle-wrap">
          <g class="mag-needle-g" style="transform:rotate(${angleDeg.toFixed(1)}deg)">
            <polygon class="mag-needle" points="22,6.2 20.5,22 23.5,22"/>
          </g>
        </g>
        <circle class="mag-hub" cx="22" cy="22" r="2.7"/>
      </svg>
    </span>
    <span class="mag-readout">
      <span class="mag-val">${esc(magTxt)}</span>
      ${showLabel && m.mag !== null ? `<span class="mag-tier">${esc(m.label)}</span>` : ''}
      ${showPct && m.mag !== null ? `<span class="mag-pct-sub">${m.pct}%</span>` : ''}
    </span>`;
}

function renderBrainMeterForPct(pct, opts = {}) {
  if (pct === null || pct === undefined || Number.isNaN(Number(pct))) return '';
  const m = computeBrainMeta(pct);
  const cls = `brain-meter sev-${m.sev}${opts.size ? ' ' + opts.size : ''}${opts.extraCls ? ' ' + opts.extraCls : ''}`;
  const tip = `${m.mag.toFixed(1)} ${m.label} (Level ${m.lv}/9) · ${m.pct}% known words`;
  return `<span class="${cls}" style="--br-c:${m.color}" title="${esc(tip)}">${buildBrainMeterInner(m.pct, opts)}</span>`;
}

function ytBrainBadgeHtml(v, size = 'sm') {
  let pct = (v && typeof v.known_pct === 'number' && v.known_pct > 0) ? v.known_pct : null;
  if (pct === null && v && v.tier) {
    const t = String(v.tier).toUpperCase();
    pct = t === 'T1' ? 72 : (t === 'T2' ? 48 : (t === 'T3' ? 24 : null));
  }
  if (pct === null) return '';
  return renderBrainMeterForPct(pct, { size, showPct: false, showLabel: size !== 'xs', extraCls: 'yt-brain-badge' });
}

function renderBrainMeterHtml(animeId, opts = {}) {
  const st = seriesCompCache.get(animeId) || animeWordStatsCache.get(animeId) || null;
  const pct = st ? (st.pct ?? st.compPct ?? null) : null;
  const m = computeBrainMeta(pct);
  const cls = `brain-meter sev-${m.sev}${opts.size ? ' ' + opts.size : ''}`;
  const tip = m.mag !== null
    ? `${m.mag.toFixed(1)} ${m.label} (Level ${m.lv}/9) · ${m.pct}% known words`
    : 'Calculating difficulty level…';
  return `<span class="${cls}" data-brain-aid="${esc(animeId)}" data-brain-pct="${opts.showPct !== false ? '1' : '0'}" data-brain-lbl="${opts.showLabel !== false ? '1' : '0'}" style="--br-c:${m.color}" title="${esc(tip)}">${buildBrainMeterInner(pct, opts)}</span>`;
}

function syncBrainMetersInDom() {
  document.querySelectorAll('[data-brain-aid]').forEach(el => {
    const aid = el.dataset.brainAid;
    const st = seriesCompCache.get(aid) || animeWordStatsCache.get(aid) || null;
    if (!st) return;
    const pct = st.pct ?? st.compPct ?? null;
    const m = computeBrainMeta(pct);
    const showPct = el.dataset.brainPct !== '0';
    const showLabel = el.dataset.brainLbl !== '0';
    el.style.setProperty('--br-c', m.color);
    el.className = el.className.replace(/\bsev-[a-z]+\b/g, '').trim() + ` sev-${m.sev}`;
    el.title = m.mag !== null ? `${m.mag.toFixed(1)} ${m.label} (Level ${m.lv}/9) · ${m.pct}% known words` : 'Calculating difficulty level…';
    el.innerHTML = buildBrainMeterInner(pct, { showPct, showLabel });
  });
}

async function ensureSeriesComprehension(force = false) {
  const sig = `${vocabStateSig()}:${(state.library || []).length}:${state.library_rev || 0}`;
  if (!force && seriesCompVocabSig === sig && seriesCompCache.size > 0) {
    syncBrainMetersInDom();
    return;
  }
  if (seriesCompFetching) return;
  seriesCompFetching = true;
  try {
    const res = await api('/api/anime/comprehension');
    if (res && res.series) {
      seriesCompCache.clear();
      for (const [aid, info] of Object.entries(res.series)) {
        seriesCompCache.set(aid, info);
      }
      seriesCompVocabSig = sig;
      syncBrainMetersInDom();
    }
  } catch {} finally {
    seriesCompFetching = false;
  }
}

let animeMediaFilter = 'all'; // 'all' | 'anime' | 'live_action' | 'movie'

function getMediaType(a) {
  const raw = String((a && a.media_type) || 'anime').toLowerCase();
  if (raw === 'live_action' || raw === 'live-action' || raw === 'drama' || raw === 'jdrama') return 'live_action';
  if (raw === 'movie' || raw === 'film') return 'movie';
  if (raw === 'anime_movie' || raw === 'anime-movie') return 'anime_movie';
  return 'anime';
}

function matchesMediaFilter(a, filter = animeMediaFilter) {
  if (!filter || filter === 'all') return true;
  const mt = getMediaType(a);
  if (filter === 'anime') return mt === 'anime' || mt === 'anime_movie';
  if (filter === 'live_action') return mt === 'live_action';
  if (filter === 'movie') return mt === 'movie' || mt === 'anime_movie';
  return true;
}

function mediaTypeBadgeHtml(a, alwaysShow = false) {
  const mt = getMediaType(a);
  if (mt === 'live_action') return `<span class="media-type-pill mt-live">Live Action</span>`;
  if (mt === 'movie') return `<span class="media-type-pill mt-movie">Movie</span>`;
  if (mt === 'anime_movie') return `<span class="media-type-pill mt-amovie">Anime Movie</span>`;
  if (alwaysShow) return `<span class="media-type-pill mt-anime">Anime</span>`;
  return '';
}

function formatMediaSubLabel(a, readyEps, verbose = false) {
  const mt = getMediaType(a);
  if ((mt === 'movie' || mt === 'anime_movie') && readyEps.length === 1) {
    const dur = readyEps[0].duration_secs || 0;
    const durStr = dur >= 60 ? fmtHuman(dur) : '';
    return durStr ? `${durStr} · ${mt === 'anime_movie' ? 'Anime Film' : 'Film'}` : (mt === 'anime_movie' ? 'Anime Film' : 'Feature Film');
  }
  return formatSeasonEpLabel(readyEps, verbose) || 'Empty';
}

function renderSmartHomeShelves() {
  const host = $('#anime-smart-shelves');
  if (!host) return;
  const lib = (state.library || []).filter(a => a && a.id !== 'example-japanese-stories' && matchesMediaFilter(a));
  const ytList = (state.youtube || []).filter(v => v && v.id && v.title);
  if (!lib.length && !ytList.length) { host.innerHTML = ''; return; }

  const makeAnimeCard = a => {
    const readyEps = (a.episodes || []).filter(e => e.available);
    const firstVidEp = readyEps.find(e => isVideoFilename(e.filename));
    const epFallback = firstVidEp ? `/api/thumb/${encodeURIComponent(a.id)}/${encodeURIComponent(firstVidEp.id)}` : '';
    const coverSrc = a.has_cover ? coverUrl(a) : '';
    const bannerSrc = `/banner/${encodeURIComponent(a.id)}?title=${encodeURIComponent(a.title)}`;
    const landFb = epFallback || coverSrc;
    const portHtml = coverSrc
      ? `<img class="card-img card-img-port" src="${coverSrc}" alt="${esc(a.title)}" loading="lazy" onerror="${epFallback ? `this.onerror=null;this.src='${esc(epFallback)}'` : 'this.style.display=\'none\''}">`
      : (epFallback ? `<img class="card-img card-img-port" src="${epFallback}" alt="${esc(a.title)}" loading="lazy">` : `<div class="card-fallback card-img-port">${esc(a.title.slice(0,2))}</div>`);
    const landHtml = `<img class="card-img card-img-land" src="${bannerSrc}" alt="${esc(a.title)}" loading="lazy" onerror="${landFb ? `this.onerror=null;this.src='${esc(landFb)}'` : 'this.style.display=\'none\''}">`;
    const subCount = readyEps.filter(e => e.has_subtitles).length;
    const logoSrc = `/logo/${encodeURIComponent(a.id)}?title=${encodeURIComponent(a.title)}`;
    const job = (state.ingest_jobs && state.ingest_jobs[a.id]) || null;
    const ingestOv = job ? `<div class="ingest-ov"><div class="ingest-pill"><span class="ingest-spin"></span><span class="ingest-lbl">${esc(job.label || 'Preparing…')}</span></div><div class="ingest-bar"><div class="ingest-bar-fill" style="width:${Math.max(8, Math.min(100, job.progress_pct || 15))}%"></div></div></div>` : '';
    const typeBadge = mediaTypeBadgeHtml(a, false);
    return `
      <div class="card poster-card${job ? ' is-ingesting' : ''}" data-anime="${esc(a.id)}">
        <div class="poster-frame">
          ${portHtml}
          ${landHtml}
          ${typeBadge}
          ${ingestOv}
          <div class="poster-title-ov">
            <div class="poster-logo-box">
              <img class="poster-logo-img" src="${logoSrc}" alt="${esc(a.title)}" loading="lazy" onerror="this.hidden=true;const n=this.nextElementSibling;if(n)n.hidden=false;">
              <div class="card-title" hidden>${esc(a.title)}</div>
            </div>
          </div>
          <button type="button" class="card-info-fab" data-info-anime="${esc(a.id)}" title="Episodes &amp; Details" aria-label="Episodes">i</button>
          <button class="card-play-fab" data-play-anime="${esc(a.id)}" title="Play">${IC_PLAY}</button>
        </div>
        <div class="poster-meta">
          ${subCount ? `<div class="poster-brain-row">${renderBrainMeterHtml(a.id, { size: 'sm', showPct: false, showLabel: true })}</div>` : ''}
          <div class="poster-sub-row">${esc(formatMediaSubLabel(a, readyEps))}</div>
        </div>
      </div>`;
  };

  const makeTubeCard = v => {
    const pr = getProgress('yt', v.id);
    const pos = pr ? (pr.position_secs || 0) : 0;
    const dur = (pr && pr.duration_secs) || v.duration_secs || 0;
    const pct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
    const thumbSrc = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`;
    return `
      <div class="cw-card cw-tube" data-smart-yt="${esc(v.id)}" title="Open in ImmersionTube: ${esc(v.title)}">
        <div class="cw-thumb"><img src="${thumbSrc}" alt="${esc(v.title)}" loading="lazy"></div>
        <div class="cw-play-ov">${IC_PLAY}</div>
        <div class="cw-meta">
          <div class="cw-title">${esc(v.title)}</div>
          <div class="cw-ep"><span class="cw-ch-dot"></span><span>${esc(v.channel || 'ImmersionTube')}</span></div>
          <div class="cw-time">${dur ? fmtClock(dur) : 'Japanese Video'}</div>
        </div>
        ${pct > 0 ? `<div class="cw-prog-wrap"><div class="cw-prog" style="width:${pct.toFixed(1)}%"></div></div>` : ''}
      </div>`;
  };

  // Build Smart Immersion Prompts (rotatable via Shuffle!)
  const rk = getAccountRank(state.active_account, vocab.known.size);
  const subbedLib = [...lib].sort((a, b) => {
    const sa = (a.episodes || []).filter(e => e.has_subtitles).length;
    const sb = (b.episodes || []).filter(e => e.has_subtitles).length;
    return sb - sa;
  });
  const shortYts = ytList.filter(v => (v.duration_secs || 0) > 60 && (v.duration_secs || 0) <= 1300).slice(0, 8);
  const longYts = ytList.filter(v => (v.duration_secs || 0) > 1300).slice(0, 8);
  const mindBenders = lib.filter(a => inferAnimeGenres(a).some(g => /sci-fi|thriller|mystery|psychological/i.test(g)));
  const highOctane = lib.filter(a => inferAnimeGenres(a).some(g => /action|adventure|fantasy/i.test(g)));
  const dramaRom = lib.filter(a => inferAnimeGenres(a).some(g => /drama|romance|fantasy/i.test(g)));

  const promptDeck = [
    {
      title: 'Mining Sweet Spot · Full JP Subtitles',
      sub: `Dialed for ${rk.full_title || rk.jp} — dense, crisp Japanese dialogue ready to mine`,
      cards: subbedLib.slice(0, 8).map(makeAnimeCard),
    },
    {
      title: '20-Min Immersion Sprint',
      sub: 'Bite-sized Japanese YouTube & single-episode jumps for an effortless win',
      cards: [...shortYts.slice(0, 4).map(makeTubeCard), ...subbedLib.slice(0, 4).map(makeAnimeCard)],
    },
    {
      title: 'Mind-Benders & High Stakes',
      sub: 'Plot twists, science, secrets & high-tension dialogue',
      cards: (mindBenders.length ? mindBenders : lib).slice(0, 8).map(makeAnimeCard),
    },
    {
      title: 'High-Octane Shonen & Grit',
      sub: 'Fast-paced action, punchy slang & unforgettable lines',
      cards: (highOctane.length ? highOctane : lib).slice(0, 8).map(makeAnimeCard),
    },
    {
      title: 'Deep Listening · Long-Form ImmersionTube',
      sub: 'Natural native podcasts, chats & storytelling to lock in rhythm',
      cards: (longYts.length ? longYts : ytList).slice(0, 10).map(makeTubeCard),
    },
  ].filter(p => p.cards.length > 0);

  const shelves = [];
  if (promptDeck.length) {
    const p1 = promptDeck[smartPromptSeed % promptDeck.length];
    shelves.push({ ...p1, showShuffle: true });
  }

  // Genre shelves auto-generated from growing library
  const byGenre = new Map();
  for (const a of lib) {
    for (const g of inferAnimeGenres(a)) {
      if (!byGenre.has(g)) byGenre.set(g, []);
      byGenre.get(g).push(a);
    }
  }
  const genreClusters = [...byGenre.entries()]
    .filter(([, arr]) => arr.length >= 2)
    .sort((a, b) => b[1].length - a[1].length);
  if (genreClusters.length) {
    const [gName, gItems] = genreClusters[smartPromptSeed % genreClusters.length];
    shelves.push({
      title: `Genre Spotlight · ${gName}`,
      sub: `${gItems.length} series in your library`,
      cards: gItems.map(makeAnimeCard),
    });
  }

  // Dedicated Live Action & Movies shelves on All Media view when items exist
  if (animeMediaFilter === 'all') {
    const liveItems = lib.filter(a => getMediaType(a) === 'live_action');
    if (liveItems.length) {
      shelves.unshift({
        title: 'Live Action & J-Drama',
        sub: `${liveItems.length} ${liveItems.length === 1 ? 'series' : 'series'} · Natural spoken Japanese`,
        cards: liveItems.map(makeAnimeCard),
      });
    }
    const movieItems = lib.filter(a => {
      const mt = getMediaType(a);
      return mt === 'movie' || mt === 'anime_movie';
    });
    if (movieItems.length) {
      shelves.unshift({
        title: 'Japanese Cinema & Movies',
        sub: `${movieItems.length} ${movieItems.length === 1 ? 'film' : 'films'}`,
        cards: movieItems.map(makeAnimeCard),
      });
    }
  }

  // Dedicated ImmersionTube Ecosystem Row on Homebase (always clearly red-badged!)
  if (ytList.length) {
    const offset = (smartPromptSeed * 4) % ytList.length;
    const rotated = [...ytList.slice(offset), ...ytList.slice(0, offset)].slice(0, 10);
    shelves.push({
      title: 'ImmersionTube · Natural Native Japanese',
      sub: 'Click any video to jump straight into the ImmersionTube player',
      cards: rotated.map(makeTubeCard),
    });
  }

  // Extra prompt/mood shelf so Homebase always fills at least 1 full viewport cleanly
  if (promptDeck.length > 1) {
    const p2 = promptDeck[(smartPromptSeed + 2) % promptDeck.length];
    if (!shelves.some(s => s.title === p2.title)) {
      shelves.push(p2);
    }
  } else if (dramaRom.length) {
    shelves.push({
      title: 'Story-Driven & Emotional',
      sub: 'Rich everyday phrasing & character dialogue',
      cards: dramaRom.map(makeAnimeCard),
    });
  }

  const ytById = new Map(ytList.map(v => [v.id, v]));
  host.innerHTML = shelves.map(sh => `
    <section class="smart-shelf-sec">
      <div class="smart-shelf-hd-row">
        <div class="smart-shelf-hd-l">
          <div class="smart-shelf-hd">${esc(sh.title)}</div>
          ${sh.sub ? `<span class="smart-shelf-sub">${esc(sh.sub)}</span>` : ''}
        </div>
        ${sh.showShuffle ? `<button type="button" class="smart-shuffle-btn" id="smart-shuffle-btn" title="Shuffle immersion prompts">↻ Shuffle Prompts</button>` : ''}
      </div>
      <div class="shelf-carousel">
        <button type="button" class="shelf-edge left" data-shelf-dir="-1" aria-label="Scroll left"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
        <div class="anime-shelf-row">${sh.cards.join('')}</div>
        <button type="button" class="shelf-edge right" data-shelf-dir="1" aria-label="Scroll right"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>
      </div>
    </section>
  `).join('');

  initShelfCarousels(host);
  const shuf = $('#smart-shuffle-btn');
  if (shuf) shuf.onclick = () => { smartPromptSeed++; renderSmartHomeShelves(); };
  $$('[data-smart-yt]', host).forEach(card => {
    card.onclick = () => {
      const v = ytById.get(card.dataset.smartYt);
      if (v) openYtVideo({ id: v.id, title: v.title, channel: v.channel || '', duration_secs: v.duration_secs || 0, has_subs: !!v.has_subs });
    };
  });
}

function initShelfCarousels(root = document) {
  const wraps = root.classList?.contains('shelf-carousel')
    ? [root]
    : [...root.querySelectorAll('.shelf-carousel')];
  wraps.forEach(wrap => {
    const track = wrap.querySelector('.anime-shelf-row, .cw-row, .yt-shelf-rail, .yt-creators-rail, .yt-rail-chips');
    if (!track) return;
    const isChipRow = track.classList.contains('yt-rail-chips');
    const syncEdges = () => {
      const maxScroll = track.scrollWidth - track.clientWidth;
      if (isChipRow) {
        const canLeft = track.scrollLeft > 4;
        const canRight = maxScroll > 4 && track.scrollLeft < maxScroll - 4;
        wrap.dataset.canLeft = canLeft ? '1' : '0';
        wrap.dataset.canRight = canRight ? '1' : '0';
        return;
      }
      const firstEl = track.firstElementChild;
      const lastEl = track.lastElementChild;
      const tr = track.getBoundingClientRect();
      const canLeft = track.scrollLeft > 18 && (!firstEl || firstEl.getBoundingClientRect().left < tr.left - 6);
      const canRight = maxScroll > 18 && track.scrollLeft < maxScroll - 18 && (!lastEl || lastEl.getBoundingClientRect().right > tr.right + 6);
      wrap.dataset.canLeft = canLeft ? '1' : '0';
      wrap.dataset.canRight = canRight ? '1' : '0';
    };
    if (!track._shelfBound) {
      track._shelfBound = true;
      track.addEventListener('scroll', syncEdges, { passive: true });
      wrap.addEventListener('pointerenter', syncEdges, { passive: true });
      wrap.querySelectorAll('.shelf-edge').forEach(btn => {
        btn.addEventListener('click', e => {
          e.stopPropagation();
          const dir = Number(btn.dataset.shelfDir || 1);
          const step = isChipRow
            ? Math.max(160, Math.round(track.clientWidth * 0.72))
            : Math.max(260, Math.round(track.clientWidth * 0.82));
          track.scrollBy({ left: dir * step, behavior: 'smooth' });
        });
      });
    }
    requestAnimationFrame(syncEdges);
    setTimeout(syncEdges, 220);
  });
}
window.addEventListener('resize', () => {
  if (curTab === 'anime') initShelfCarousels($('#v-anime'));
  else if (curTab === 'yt') initShelfCarousels($('#v-yt'));
});

let heroSlideIdx = 0;
let heroAutoTimer = 0;
let heroHovering = false;
let heroSig = '';

function renderAnimeHero() {
  const host = $('#anime-hero');
  if (!host) return;
  if (selectedAnimeId) { host.hidden = true; return; }
  const lib = (state.library || []).filter(a => a && a.id !== 'example-japanese-stories' && matchesMediaFilter(a) && (a.episodes || []).some(e => e.available));
  if (!lib.length) { host.hidden = true; return; }

  // Prioritize recently watched / subbed anime for the Hero Carousel (up to 6 featured series)
  const featured = [...lib].sort((a, b) => {
    const aActive = currentTrack && currentTrack.anime.id === a.id ? 1 : 0;
    const bActive = currentTrack && currentTrack.anime.id === b.id ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    const aSubs = (a.episodes || []).filter(e => e.has_subtitles).length;
    const bSubs = (b.episodes || []).filter(e => e.has_subtitles).length;
    return bSubs - aSubs;
  }).slice(0, 6);

  const sig = featured.map(a => a.id).join('|');
  host.hidden = false;
  if (sig === heroSig && host.children.length > 0) return;
  heroSig = sig;
  heroSlideIdx = heroSlideIdx % featured.length;

  const slidesHtml = featured.map((a, idx) => {
    const readyEps = (a.episodes || []).filter(e => e.available);
    const subCount = readyEps.filter(e => e.has_subtitles).length;
    const genres = inferAnimeGenres(a).slice(0, 3).join(' · ');
    // Find resume episode for CTA label
    let resumeEp = null, bestTs = '';
    for (const e of readyEps) {
      const p = getProgress(a.id, e.id);
      if (p && p.position_secs > 3 && p.last_played_at > bestTs) {
        resumeEp = e; bestTs = p.last_played_at;
      }
    }
    const ctaEp = resumeEp || readyEps[0];
    const ctaText = resumeEp
      ? `Continue Watching E${ctaEp.number}`
      : `Start Watching E${ctaEp ? ctaEp.number : 1}`;
    const bannerSrc = `/banner/${encodeURIComponent(a.id)}?title=${encodeURIComponent(a.title)}`;
    const coverFallback = a.has_cover ? coverUrl(a) : (readyEps[0] ? `/api/thumb/${encodeURIComponent(a.id)}/${encodeURIComponent(readyEps[0].id)}` : '');
    const logoSrc = `/logo/${encodeURIComponent(a.id)}?title=${encodeURIComponent(a.title)}`;
    const desc = (a.description || '').replace(/<[^>]+>/g, '').trim()
      || `${readyEps.length} episodes available with interactive Japanese subtitles & instant 1-click Anki card mining.`;

    return `
      <div class="hero-slide${idx === heroSlideIdx ? ' active' : ''}" data-hero-idx="${idx}">
        <div class="hero-bg">
          <img src="${bannerSrc}" alt="${esc(a.title)}" onerror="${coverFallback ? `this.onerror=null;this.src='${esc(coverFallback)}'` : 'this.style.display=\'none\''}">
        </div>
        <div class="hero-content">
          <div class="hero-logo-box">
            <img class="hero-logo-img" src="${logoSrc}" alt="${esc(a.title)}" onerror="this.hidden=true;const n=this.nextElementSibling;if(n)n.hidden=false;">
            <h1 class="hero-title-fb" hidden>${esc(a.title)}</h1>
          </div>
          <div class="hero-meta">
            ${mediaTypeBadgeHtml(a, true)}
            ${subCount ? renderBrainMeterHtml(a.id, { size: 'lg', pill: true, showPct: true, showLabel: true }) : ''}
            <span>${esc(formatMediaSubLabel(a, readyEps, true))}</span>
            ${a.year ? `<span>•</span><span>${esc(String(a.year))}</span>` : ''}
            ${genres ? `<span>•</span><span>${esc(genres)}</span>` : ''}
          </div>
          <p class="hero-desc">${esc(desc)}</p>
          <div class="hero-acts">
            <button type="button" class="hero-play-btn" data-hero-play="${esc(a.id)}" data-hero-ep="${esc(ctaEp?.id || '')}">
              ${IC_PLAY}<span>${esc(ctaText)}</span>
            </button>
            <button type="button" class="hero-info-btn" data-hero-info="${esc(a.id)}" title="Series details &amp; episodes" aria-label="Series details">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
            </button>
          </div>
        </div>
      </div>`;
  }).join('');

  const dotsHtml = featured.length > 1
    ? `<div class="hero-dots">${featured.map((_, i) => `<button type="button" class="hero-dot${i === heroSlideIdx ? ' on' : ''}" data-hero-dot="${i}" aria-label="Slide ${i + 1}"></button>`).join('')}</div>
       <button type="button" class="hero-nav left" data-hero-step="-1" aria-label="Previous featured"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>
       <button type="button" class="hero-nav right" data-hero-step="1" aria-label="Next featured"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></button>`
    : '';

  host.innerHTML = slidesHtml + dotsHtml;

  const setSlide = nextIdx => {
    heroSlideIdx = ((nextIdx % featured.length) + featured.length) % featured.length;
    host.querySelectorAll('.hero-slide').forEach(s => s.classList.toggle('active', Number(s.dataset.heroIdx) === heroSlideIdx));
    host.querySelectorAll('.hero-dot').forEach(d => d.classList.toggle('on', Number(d.dataset.heroDot) === heroSlideIdx));
  };
  host.onmouseenter = () => { heroHovering = true; };
  host.onmouseleave = () => { heroHovering = false; };
  host.onclick = e => {
    const playBtn = e.target.closest('[data-hero-play]');
    if (playBtn) {
      playAnime(playBtn.dataset.heroPlay, playBtn.dataset.heroEp || null);
      setTab('subs');
      return;
    }
    const infoBtn = e.target.closest('[data-hero-info]');
    if (infoBtn) {
      selectedAnimeId = infoBtn.dataset.heroInfo;
      renderAnimeView();
      return;
    }
    const dot = e.target.closest('[data-hero-dot]');
    if (dot) { setSlide(Number(dot.dataset.heroDot)); return; }
    const step = e.target.closest('[data-hero-step]');
    if (step) { setSlide(heroSlideIdx + Number(step.dataset.heroStep)); return; }
  };

  clearInterval(heroAutoTimer);
  if (featured.length > 1) {
    heroAutoTimer = setInterval(() => {
      if (curTab === 'anime' && !selectedAnimeId && !heroHovering) setSlide(heroSlideIdx + 1);
    }, 9000);
  }
}

let animeSearchQuery = '';

function renderAnimePosterCardHtml(a, isTogglLive) {
  const job = (state.ingest_jobs && state.ingest_jobs[a.id]) || null;
  const isThis = currentTrack && currentTrack.anime.id === a.id;
  const showOv = !job && isThis && (sessionActive || !audio.paused);
  const isSel = selectedAnimeId === a.id;
  const dotCls = audio.paused ? 'paused' : (isTogglLive ? 'g' : '');
  const _ad = safeLocalDuration();
  const pct = _ad > 0 ? Math.min(100, (safeFinitePos(audio.currentTime) / _ad) * 100) : 0;
  const readyEps = (a.episodes || []).filter(e => e.available);
  const firstVidEp = readyEps.find(e => isVideoFilename(e.filename));
  const epFallback = firstVidEp ? `/api/thumb/${encodeURIComponent(a.id)}/${encodeURIComponent(firstVidEp.id)}` : '';
  const coverSrc = a.has_cover ? coverUrl(a) : '';
  const bannerSrc = `/banner/${encodeURIComponent(a.id)}?title=${encodeURIComponent(a.title)}`;
  const landFb = epFallback || coverSrc;
  const portHtml = coverSrc
    ? `<img class="card-img card-img-port" src="${coverSrc}" alt="${esc(a.title)}" loading="lazy" onerror="${epFallback ? `this.onerror=null;this.src='${esc(epFallback)}'` : 'this.style.display=\'none\''}">`
    : (epFallback ? `<img class="card-img card-img-port" src="${epFallback}" alt="${esc(a.title)}" loading="lazy">` : `<div class="card-fallback card-img-port">${esc(a.title.slice(0,2))}</div>`);
  const landHtml = `<img class="card-img card-img-land" src="${bannerSrc}" alt="${esc(a.title)}" loading="lazy" onerror="${landFb ? `this.onerror=null;this.src='${esc(landFb)}'` : 'this.style.display=\'none\''}">`;
  const subCount = readyEps.filter(e => e.has_subtitles).length;
  const logoSrc = `/logo/${encodeURIComponent(a.id)}?title=${encodeURIComponent(a.title)}`;

  return `
    <div class="card poster-card${job ? ' ingesting' : ''}${isSel ? ' selected' : ''}${showOv ? ' active-card' : ''}${showOv && isTogglLive ? ' toggl-live' : ''}" data-anime="${esc(a.id)}">
      <div class="poster-frame">
        ${portHtml}
        ${landHtml}
        ${mediaTypeBadgeHtml(a, false)}
        <div class="poster-title-ov">
          <div class="poster-logo-box">
            <img class="poster-logo-img" src="${logoSrc}" alt="${esc(a.title)}" loading="lazy" onerror="this.hidden=true;const n=this.nextElementSibling;if(n)n.hidden=false;">
            <div class="card-title" hidden>${esc(a.title)}</div>
          </div>
        </div>
        <button type="button" class="card-info-fab" data-info-anime="${esc(a.id)}" title="Episodes &amp; Details" aria-label="Episodes">i</button>
        <button class="card-play-fab" data-play-anime="${esc(a.id)}" title="Play">${IC_PLAY}</button>
        ${job ? `
          <div class="ingest-overlay">
            <div class="ingest-title">${esc(a.title)}</div>
            <div class="ingest-lbl"><span class="ingest-dot"></span><span>${esc(job.label || 'Preparing anime…')}</span></div>
            <div class="ingest-bar-wrap"><div class="ingest-bar" style="width:${Math.max(8, Math.min(100, job.progress_pct || 15))}%"></div></div>
          </div>` : ''}
        ${showOv ? `
          <div class="timer-overlay">
            <div class="to-top"><span class="pulse ${dotCls}"></span></div>
            <div class="to-center">
              <div class="to-clock" id="active-ov-clock">${fmtClock(currentSessionSecs())}</div>
              <div class="to-ctrls">
                <button class="to-btn pri" data-ov="toggle">${audio.paused ? IC_PLAY : IC_PAUSE}</button>
                <button class="to-btn" data-ov="next">${IC_NEXT}</button>
                <button class="to-btn" data-ov="stop">${IC_STOP}</button>
              </div>
            </div>
            <div class="to-prog-wrap"><div class="to-prog" id="active-ov-prog" style="width:${pct}%"></div></div>
          </div>` : ''}
      </div>
      <div class="poster-meta">
        ${subCount ? `<div class="poster-brain-row">${renderBrainMeterHtml(a.id, { size: 'sm', showPct: false, showLabel: true })}</div>` : ''}
        <div class="poster-sub-row">${esc(formatMediaSubLabel(a, readyEps))}</div>
      </div>
    </div>`;
}

function matchAnimeSearch(a, qLower) {
  if (!qLower) return true;
  if ((a.title || '').toLowerCase().includes(qLower)) return true;
  if ((a.jp_title || '').toLowerCase().includes(qLower)) return true;
  if ((a.id || '').toLowerCase().includes(qLower)) return true;
  if ((a.description || '').toLowerCase().includes(qLower)) return true;
  if (Array.isArray(a.genres) && a.genres.some(g => String(g).toLowerCase().includes(qLower))) return true;
  if (Array.isArray(a.episodes) && a.episodes.some(ep => (ep.title || '').toLowerCase().includes(qLower))) return true;
  return false;
}

function renderAnimeView() {
  const grid = $('#anime-grid');
  const allSec = $('#anime-all-sec');
  const smartSec = $('#anime-smart-shelves');
  const searchSec = $('#anime-search-sec');
  const heroEl = $('#anime-hero');
  const isTogglLive = !!(state.active_session && state.active_session.toggl_live);

  // If an anime is selected, show the dedicated Anime Detail Page instead of Homebase shelves
  const animeTopRow = $('#anime-top-row');
  const vAnime = $('#v-anime');
  if (selectedAnimeId && getAnime(selectedAnimeId)) {
    if (animeTopRow) animeTopRow.hidden = true;
    if (vAnime) vAnime.classList.remove('has-hero');
    if (searchSec) searchSec.hidden = true;
    if (heroEl) heroEl.hidden = true;
    if (allSec) allSec.hidden = true;
    if ($('#anime-continue')) $('#anime-continue').hidden = true;
    if (smartSec) smartSec.hidden = true;
    renderDrawer();
    if (curTab === 'anime' && typeof syncRouteUrl === 'function') syncRouteUrl('push');
    return;
  }
  selectedAnimeId = null;
  if (animeTopRow) animeTopRow.hidden = false;
  if (curTab === 'anime' && typeof syncRouteUrl === 'function') syncRouteUrl('push');

  const qRaw = (animeSearchQuery || '').trim();
  const qClr = $('#anime-q-clr');
  if (qClr) qClr.hidden = !qRaw;

  if (qRaw) {
    const qLower = qRaw.toLowerCase();
    const matches = (state.library || []).filter(a => matchesMediaFilter(a) && matchAnimeSearch(a, qLower));
    if (vAnime) vAnime.classList.remove('has-hero');
    if (heroEl) heroEl.hidden = true;
    if ($('#anime-continue')) $('#anime-continue').hidden = true;
    if (allSec) allSec.hidden = true;
    if (smartSec) smartSec.hidden = true;
    if (searchSec) {
      searchSec.hidden = false;
      searchSec.innerHTML = `
        <div class="anime-search-hd">
          <div class="anime-shelf-hd" style="margin:0">Media matching “${esc(qRaw)}” <span style="opacity:.55;font-weight:600;margin-left:6px">(${matches.length})</span></div>
        </div>
        ${matches.length
          ? `<div class="anime-search-grid">${matches.map(a => renderAnimePosterCardHtml(a, isTogglLive)).join('')}</div>`
          : `<div class="sub-empty-box" style="margin-top:20px">No Japanese media in your library matched “${esc(qRaw)}”.</div>`}`;
    }
    ensureSeriesComprehension(false);
    renderDrawer();
    return;
  }

  if (searchSec) searchSec.hidden = true;
  if (allSec) allSec.hidden = false;
  if (smartSec) smartSec.hidden = false;

  // Render Unified Japanese Media Category Pills (All | Anime | Live Action | Movies)
  const fullLib = state.library || [];
  const cntAll = fullLib.length;
  const cntAnime = fullLib.filter(a => matchesMediaFilter(a, 'anime')).length;
  const cntLive = fullLib.filter(a => matchesMediaFilter(a, 'live_action')).length;
  const cntMovie = fullLib.filter(a => matchesMediaFilter(a, 'movie')).length;
  const hdEl = $('#anime-all-hd');
  if (hdEl) {
    hdEl.textContent = animeMediaFilter === 'anime' ? 'Anime'
      : animeMediaFilter === 'live_action' ? 'Live Action & J-Drama'
      : animeMediaFilter === 'movie' ? 'Japanese Movies'
      : 'Japanese Media';
  }
  const pillsEl = $('#media-type-pills');
  if (pillsEl) {
    const defs = [
      ['all', 'All', cntAll],
      ['anime', 'Anime', cntAnime],
      ['live_action', 'Live Action', cntLive],
      ['movie', 'Movies', cntMovie],
    ];
    pillsEl.innerHTML = defs.map(([k, lbl, cnt]) =>
      `<button type="button" class="cw-fbtn media-cat-btn${animeMediaFilter === k ? ' on' : ''}" data-media-cat="${k}">${lbl} <span style="opacity:.62">(${cnt})</span></button>`
    ).join('');
    pillsEl.querySelectorAll('[data-media-cat]').forEach(btn => {
      btn.onclick = () => {
        animeMediaFilter = btn.dataset.mediaCat || 'all';
        heroSig = '';
        renderAnimeView();
      };
    });
  }

  renderAnimeHero();
  if (vAnime) vAnime.classList.toggle('has-hero', !!(heroEl && !heroEl.hidden));
  renderContinueWatching();
  renderSmartHomeShelves();

  const visibleLib = fullLib.filter(a => matchesMediaFilter(a));
  if (visibleLib.length) {
    grid.innerHTML = visibleLib.map(a => renderAnimePosterCardHtml(a, isTogglLive)).join('');
  } else {
    const catName = animeMediaFilter === 'live_action' ? 'Live Action / J-Drama' : animeMediaFilter === 'movie' ? 'Movies' : 'Media';
    grid.innerHTML = `<div class="sub-empty-box" style="margin:8px 0;width:100%">No ${catName} in your library yet — open the Engine (<b>+</b>) to import torrents or upload local files.</div>`;
  }

  initShelfCarousels($('#anime-all-carousel'));
  ensureSeriesComprehension(false);
  renderDrawer();
}

if ($('#anime-q')) {
  $('#anime-q').addEventListener('input', e => {
    animeSearchQuery = e.target.value || '';
    selectedAnimeId = null;
    renderAnimeView();
  });
  $('#anime-q').addEventListener('keydown', e => {
    if (e.key === 'Escape' && animeSearchQuery) {
      e.preventDefault();
      animeSearchQuery = '';
      $('#anime-q').value = '';
      renderAnimeView();
    }
  });
}
if ($('#anime-q-clr')) {
  $('#anime-q-clr').addEventListener('click', () => {
    animeSearchQuery = '';
    if ($('#anime-q')) { $('#anime-q').value = ''; $('#anime-q').focus(); }
    renderAnimeView();
  });
}

const animeWordStatsCache = new Map(); // animeId -> { vocabSig, knownUniq, compPct, totalUniq }
const animeSeasonSel = new Map();      // animeId -> selected season key ('all' | '1' | '2' | '0')

function getSeasonListForAnime(eps) {
  const counts = new Map();
  for (const ep of eps) {
    const s = (ep.season === undefined || ep.season === null) ? 1 : Number(ep.season);
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  const keys = Array.from(counts.keys()).sort((a, b) => {
    if (a === 0 && b !== 0) return 1;
    if (b === 0 && a !== 0) return -1;
    return a - b;
  });
  return keys.map(s => ({
    key: String(s),
    label: s === 0 ? `Specials (${counts.get(s)})` : `Season ${s} (${counts.get(s)})`,
    season: s
  }));
}

function renderDrawer() {
  const el = $('#drawer');
  const anime = selectedAnimeId ? getAnime(selectedAnimeId) : null;
  if (!anime) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;

  const availEps = anime.episodes.filter(e => e.available);
  const ready = availEps.length;
  const subCount = anime.episodes.filter(e => e.has_subtitles).length;
  const dur = anime.episodes.reduce((s, e) => s + (e.duration_secs || 0), 0);
  const cardsMade = (state.anki_card_counts && state.anki_card_counts[anime.id]) || 0;
  const vocabSig = `${vocabStateSig()}:${subCount}`;
  const cachedWs = animeWordStatsCache.get(anime.id);
  const hasFreshWs = cachedWs && cachedWs.vocabSig === vocabSig;

  // Compute watch stats + find exact smart Resume episode (most recently watched unfinished ep, or next unwatched!)
  let totalCompletions = 0;
  let watchedEps = 0;
  let resumeEp = null;
  let resumeTs = -1;
  for (const ep of anime.episodes) {
    const pr = getProgress(anime.id, ep.id);
    if (pr && pr.completions > 0) {
      totalCompletions += pr.completions;
      watchedEps++;
    }
    if (ep.available && pr && pr.position_secs > 15 && !pr.completed) {
      const ts = Number(pr.updated_at || pr.last_watched || 0);
      if (ts >= resumeTs) { resumeTs = ts; resumeEp = ep; }
    }
  }
  if (!resumeEp && watchedEps > 0) {
    resumeEp = availEps.find(ep => {
      const pr = getProgress(anime.id, ep.id);
      return !pr || !pr.completions;
    }) || null;
  }
  const histSecs = (state.history || [])
    .filter(h => h.anime_id === anime.id)
    .reduce((s, h) => s + (h.duration_secs || 0), 0);

  const coverSrc = anime.has_cover ? coverUrl(anime) : '';
  const bannerSrc = `/banner/${encodeURIComponent(anime.id)}`;
  const seasons = getSeasonListForAnime(anime.episodes);
  const curSel = seasons.length > 1 ? (animeSeasonSel.get(anime.id) ?? seasons[0].key) : 'all';
  const visibleEps = curSel === 'all'
    ? anime.episodes
    : anime.episodes.filter(ep => String((ep.season === undefined || ep.season === null) ? 1 : ep.season) === curSel);
  const resumeLabel = resumeEp
    ? (resumeEp.season && seasons.length > 1
        ? `Resume S${resumeEp.season}E${pad(resumeEp.number)}`
        : `Resume EP ${pad(resumeEp.number)}`)
    : 'Play';
  const compPctInit = hasFreshWs ? cachedWs.compPct : null;

  el.innerHTML = `
    <div class="ad-cinema">
      <div class="ad-stage-bg" aria-hidden="true">
        <img class="ad-stage-banner" src="${esc(bannerSrc)}" alt="" onerror="${coverSrc ? `this.onerror=null;this.src='${esc(coverSrc)}';this.classList.add('is-cover-fb')` : `this.remove()`}">
        <div class="ad-stage-scrim"></div>
      </div>

      <div class="ad-top-nav">
        <button class="ad-back-btn" id="dr-close">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
          All Media
        </button>
      </div>

      <header class="ad-hero-open">
        <div class="ad-poster-open">
          ${coverSrc ? `<img src="${esc(coverSrc)}" alt="${esc(anime.title)}">` : `<div class="ad-poster-fb">${esc(anime.title.slice(0, 2))}</div>`}
        </div>
        <div class="ad-info-open">
          <img class="ad-logo-img" src="/logo/${encodeURIComponent(anime.id)}?title=${encodeURIComponent(anime.title)}" alt="${esc(anime.title)}" onerror="this.hidden=true;const n=this.nextElementSibling;if(n)n.hidden=false;">
          <h2 class="ad-title" hidden>${esc(anime.title)}</h2>
          <div class="ad-meta-line">
            ${subCount ? renderBrainMeterHtml(anime.id, { size: 'lg', pill: false, showPct: true, showLabel: true }) : ''}
            ${ready ? `<span class="ad-meta-item">${esc(formatMediaSubLabel(anime, availEps, true))}</span>` : ''}
            ${anime.year ? `<span class="ad-meta-item">${esc(String(anime.year))}</span>` : ''}
            ${anime.jp_title ? `<span class="ad-jp">${esc(anime.jp_title)}</span>` : ''}
          </div>
          ${anime.description ? `<p class="ad-desc" id="ad-series-desc" title="Click to expand synopsis">${esc(anime.description)}</p>` : ''}
          <div class="ad-acts">
            ${ready ? `<button class="btn-pill ad-play-btn" id="dr-play">${IC_PLAY}<span>${esc(resumeLabel)}</span></button>` : ''}
            ${subCount ? `<button class="btn-sub ad-map-btn" id="dr-map"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg><span>Word Map</span></button>` : ''}
          </div>
        </div>
      </header>

      <div class="ad-telemetry-strip">
        <div class="ad-tel-metrics">
          <div class="ad-tel-item">
            <span class="ad-tel-val" id="ad-comp-val">${compPctInit !== null ? `${compPctInit}%` : (subCount ? '…' : '—')}</span>
            <span class="ad-tel-lbl" id="ad-words-sub">${hasFreshWs ? `${cachedWs.knownUniq.toLocaleString()} / ${cachedWs.totalUniq.toLocaleString()} words` : (subCount ? 'Comprehension' : 'No subtitles')}</span>
          </div>
          <span class="ad-tel-sep" aria-hidden="true"></span>
          <div class="ad-tel-item">
            <span class="ad-tel-val">${cardsMade.toLocaleString()}</span>
            <span class="ad-tel-lbl">Cards</span>
          </div>
          <span class="ad-tel-sep" aria-hidden="true"></span>
          <div class="ad-tel-item">
            <span class="ad-tel-val">${histSecs > 0 ? esc(fmtHuman(histSecs)) : `${watchedEps}/${ready || anime.episodes.length}`}</span>
            <span class="ad-tel-lbl">${totalCompletions > 0 ? `${totalCompletions}× Watched` : 'Logged'}</span>
          </div>
          <span class="ad-tel-sep" aria-hidden="true"></span>
          <div class="ad-tel-item">
            <span class="ad-tel-val">${ready}${anime.episodes.length !== ready ? ` / ${anime.episodes.length}` : ''}</span>
            <span class="ad-tel-lbl">${dur ? `${esc(fmtHuman(dur))} · ` : ''}${subCount} Subbed</span>
          </div>
        </div>
        ${subCount ? `<div class="ad-comp-rail" aria-hidden="true"><div class="ad-comp-fill" id="ad-comp-fill" style="width:${compPctInit !== null ? compPctInit : 0}%"></div></div>` : ''}
      </div>

      <section class="ad-ep-ledger">
        <div class="ad-ep-hd">
          <h2>Episodes</h2>
          ${seasons.length > 1 ? `
          <div class="ad-season-pills" role="tablist" aria-label="Seasons">
            ${seasons.map(s => `<button type="button" class="ad-season-pill${curSel === s.key ? ' on' : ''}" data-ad-season="${esc(s.key)}" role="tab" aria-selected="${curSel === s.key}">${esc(s.label)}</button>`).join('')}
            <button type="button" class="ad-season-pill${curSel === 'all' ? ' on' : ''}" data-ad-season="all" role="tab" aria-selected="${curSel === 'all'}">All (${anime.episodes.length})</button>
          </div>` : `<span class="sec-meta">${ready} ready</span>`}
        </div>
        <ul class="rows ad-rows">
          ${visibleEps.length ? visibleEps.map(ep => {
            const isP = currentTrack && currentTrack.anime.id === anime.id && currentTrack.ep.id === ep.id;
            const isT = isP && state.active_session && state.active_session.toggl_live;
            const isResume = !isP && resumeEp && resumeEp.id === ep.id;
            const pr = getProgress(anime.id, ep.id);
            const pct = (pr && pr.position_secs > 3 && (pr.duration_secs || ep.duration_secs)) ? Math.min(100, (pr.position_secs / (pr.duration_secs || ep.duration_secs)) * 100) : 0;
            const cnt = pr && pr.completions > 0 ? `<span class="r-cnt" title="Watched in full ${pr.completions}x">${pr.completions}×</span>` : '';
            return `
              <li class="r ad-ep-row${isP ? ' playing' : ''}${isResume ? ' is-resume' : ''}${isT ? ' toggl' : ''}${ep.available ? '' : ' unavail'}" data-ep-row="${esc(ep.id)}">
                ${pct > 0 ? `<span class="r-prog" style="width:${pct.toFixed(1)}%"></span>` : ''}
                <span class="r-num">${pad(ep.number)}</span>
                <span class="r-title">${esc(ep.title)}</span>
                ${ep.has_subtitles ? renderEpCompInlineHtml(anime.id, ep.id, false) : ''}
                ${ep.has_subtitles ? `<span class="r-subdot" title="Subtitles ready"></span>` : ''}
                ${cnt}
                <span class="r-dur">${ep.duration_secs ? fmtClock(ep.duration_secs) : ''}</span>
                <span class="r-hover-acts">
                  <button class="r-act-ic" data-ep-syn="${esc(ep.id)}" title="Episode synopsis" style="font-weight:700;font-size:12px">?</button>
                  ${state.playlists.length ? `<button class="r-act-ic" data-ep-addpl="${esc(ep.id)}" title="Add to playlist">${IC_PLUS}</button>` : ''}
                </span>
              </li>`;
          }).join('') : `<li style="padding:18px 8px;color:var(--faint);font-size:13px">No episodes available yet.</li>`}
        </ul>
      </section>
    </div>`;

  if ($('#ad-series-desc')) {
    $('#ad-series-desc').onclick = () => $('#ad-series-desc').classList.toggle('expanded');
  }
  $$('[data-ad-season]', el).forEach(btn => {
    btn.onclick = () => {
      animeSeasonSel.set(anime.id, btn.dataset.adSeason);
      renderDrawer();
    };
  });
  $$('[data-ep-syn]', el).forEach(btn => {
    btn.onclick = e => {
      e.stopPropagation();
      const eid = btn.dataset.epSyn;
      const epObj = anime.episodes.find(x => x.id === eid);
      openEpisodeSynopsisPop(anime.id, eid, epObj ? `EP ${pad(epObj.number)} · ${epObj.title}` : eid, btn);
    };
  });

  // Populate live Comprehension % & Words Learned ONLY when not already cached for current vocab state!
  if (subCount > 0) ensureAnimeEpComprehension(anime.id);
  if (subCount > 0 && !hasFreshWs) {
    const aid = anime.id;
    ensureSeriesFreq(aid, true).then(model => {
      if (!model) return;
      const words = (model.words || []).filter(w => w.content);
      let knownUniq = 0, totalToks = 0, knownToks = 0, activeUniq = 0;
      for (const w of words) {
        const st = getWordStatus(w.word, false);
        if (st === 'ignore') continue;
        const c = w.count || 1;
        activeUniq++;
        totalToks += c;
        if (st === 'known') {
          knownUniq++;
          knownToks += c;
        }
      }
      const compPct = totalToks > 0 ? Math.round((knownToks / totalToks) * 100) : 0;
      animeWordStatsCache.set(aid, { vocabSig, knownUniq, compPct, totalUniq: activeUniq });
      if (typeof syncBrainMetersInDom === 'function') syncBrainMetersInDom();
      if (selectedAnimeId !== aid) return;
      const compEl = $('#ad-comp-val');
      const subEl = $('#ad-words-sub');
      const fillEl = $('#ad-comp-fill');
      if (compEl) compEl.textContent = `${compPct}%`;
      if (subEl) subEl.textContent = activeUniq ? `${knownUniq.toLocaleString()} / ${activeUniq.toLocaleString()} words` : 'No parsed words yet';
      if (fillEl) fillEl.style.width = `${compPct}%`;
    }).catch(() => {});
  }

  if ($('#dr-play')) $('#dr-play').onclick = () => { playAnime(anime.id, resumeEp?.id || null); setTab('subs'); };
  if ($('#dr-map')) $('#dr-map').onclick = () => openWordMap(anime.id, null);
  $('#dr-close').onclick = () => { selectedAnimeId = null; renderAnimeView(); };

  $$('[data-ep-row]', el).forEach(row => row.onclick = e => {
    if (e.target.closest('[data-ep-addpl]') || e.target.closest('[data-ep-syn]')) return;
    const epId = row.dataset.epRow;
    const ep = getEpisode(anime.id, epId);
    if (!ep?.available) return;
    if (currentTrack && currentTrack.anime.id === anime.id && currentTrack.ep.id === epId) {
      if (audio.paused) togglePlayPause();
      setTab('subs');
    } else {
      playAnime(anime.id, epId);
      setTab('subs');
    }
  });
  $$('[data-ep-addpl]', el).forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const pl = state.playlists.find(p => p.id === selectedPlaylistId) || state.playlists[0];
    if (!pl) return;
    await addEpisodeToPlaylist(pl.id, anime.id, b.dataset.epAddpl);
  });
}

/* ================= RENDER: PLAYLISTS (ULTRA CLEAN) ================= */
function renderPlaylistsView() {
  if (!selectedPlaylistId && state.playlists.length) selectedPlaylistId = state.playlists[0].id;
  if (selectedPlaylistId && !state.playlists.some(p => p.id === selectedPlaylistId)) selectedPlaylistId = state.playlists[0]?.id || null;

  $('#pl-top').innerHTML = state.playlists.map(p =>
    `<button class="pl-pill${p.id === selectedPlaylistId ? ' on' : ''}" data-pl-sel="${esc(p.id)}">${esc(p.name)}</button>`
  ).join('') + `<button class="icon-btn" id="pl-new-btn" title="New playlist">${IC_PLUS}</button>`;

  const detail = $('#pl-detail');
  const pl = state.playlists.find(p => p.id === selectedPlaylistId);
  if (!pl) { detail.innerHTML = ''; return; }

  const ready = pl.items.filter(it => getEpisode(it.anime_id, it.episode_id)?.available).length;
  const dur = pl.items.reduce((s, it) => s + (getEpisode(it.anime_id, it.episode_id)?.duration_secs || 0), 0);
  const uniqueAnimes = new Set(pl.items.map(it => it.anime_id)).size;
  const animeOpts = state.library.map(a => `<option value="${esc(a.id)}">${esc(a.title)}</option>`).join('');

  detail.innerHTML = `
    <div class="sec-bar">
      <span class="sec-meta">${ready}${dur ? ` · ${fmtHuman(dur)}` : ''}</span>
      <span class="sp"></span>
      <button class="icon-btn pri" id="pl-play-all" title="Play">${IC_PLAY}</button>
      <button class="icon-btn${showPlAddBar ? ' on' : ''}" id="pl-toggle-add" title="Add episodes">${IC_PLUS}</button>
      <button class="icon-btn" id="pl-del" title="Delete playlist">${IC_TRASH}</button>
    </div>
    <div class="inline-add" id="pl-add-bar" ${showPlAddBar ? '' : 'hidden'}>
      <select id="pl-add-anime">${animeOpts}</select>
      <select id="pl-add-ep"></select>
      <button class="btn-pill" id="pl-add-one">Add</button>
      <button class="btn-sub" id="pl-add-all">All</button>
    </div>
    <ul class="rows">
      ${pl.items.map((it, idx) => {
        const a = getAnime(it.anime_id), ep = getEpisode(it.anime_id, it.episode_id), avail = !!(ep && ep.available);
        const isP = currentTrack && currentTrack.playlistId === pl.id && currentTrack.anime.id === it.anime_id && currentTrack.ep.id === it.episode_id;
        const isT = isP && state.active_session && state.active_session.toggl_live;
        const pr = getProgress(it.anime_id, it.episode_id);
        const pct = (pr && pr.position_secs > 3 && (pr.duration_secs || ep?.duration_secs)) ? Math.min(100, (pr.position_secs / (pr.duration_secs || ep.duration_secs)) * 100) : 0;
        const cnt = pr && pr.completions > 0 ? `<span class="r-cnt" title="Listened in full ${pr.completions}x">${pr.completions}×</span>` : '';
        return `
          <li class="r${isP ? ' playing' : ''}${isT ? ' toggl' : ''}${avail ? '' : ' unavail'}" data-pl-row="${idx}">
            ${pct > 0 ? `<span class="r-prog" style="width:${pct.toFixed(1)}%"></span>` : ''}
            ${uniqueAnimes > 1 && a?.has_cover ? `<img class="r-thumb" src="${coverUrl(a)}" alt="">` : `<span class="r-num">${idx + 1}</span>`}
            <span class="r-title">${esc(ep ? ep.title : it.episode_id)}</span>
            ${ep?.has_subtitles ? `<span class="r-subdot" title="Subtitles ready"></span>` : ''}
            ${cnt}
            <span class="r-dur">${ep?.duration_secs ? fmtClock(ep.duration_secs) : ''}</span>
            <span class="r-hover-acts">
              <button class="r-act-ic" data-pl-mv="${idx}:-1" title="Up">${IC_UP}</button>
              <button class="r-act-ic" data-pl-mv="${idx}:1" title="Down">${IC_DOWN}</button>
              <button class="r-act-ic del" data-pl-rm="${idx}" title="Remove">${IC_X}</button>
            </span>
          </li>`;
      }).join('')}
    </ul>`;

  const popEp = () => {
    const a = getAnime($('#pl-add-anime').value);
    $('#pl-add-ep').innerHTML = a ? a.episodes.map(e => `<option value="${esc(e.id)}">${pad(e.number)} · ${esc(e.title)}</option>`).join('') : '';
  };
  popEp();
  $('#pl-add-anime').onchange = popEp;
  $('#pl-play-all').onclick = () => playPlaylist(pl.id, 0);
  $('#pl-toggle-add').onclick = () => { showPlAddBar = !showPlAddBar; $('#pl-add-bar').hidden = !showPlAddBar; $('#pl-toggle-add').classList.toggle('on', showPlAddBar); };
  $('#pl-del').onclick = async () => {
    const res = await api(`/api/playlists/${encodeURIComponent(pl.id)}`, { method: 'DELETE' });
    state.playlists = res.playlists; selectedPlaylistId = state.playlists[0]?.id || null;
    renderPlaylistsView();
  };
  $('#pl-add-one').onclick = () => addEpisodeToPlaylist(pl.id, $('#pl-add-anime').value, $('#pl-add-ep').value);
  $('#pl-add-all').onclick = async () => {
    const a = getAnime($('#pl-add-anime').value); if (!a) return;
    await savePlaylist(pl.id, pl.name, pl.description, [...pl.items, ...a.episodes.map(e => ({ anime_id: a.id, episode_id: e.id }))]);
    toast(`+${a.episodes.length}`);
  };

  $$('[data-pl-row]', detail).forEach(row => row.onclick = e => {
    if (e.target.closest('.r-hover-acts')) return;
    const target = pl.items[+row.dataset.plRow];
    if (!getEpisode(target.anime_id, target.episode_id)?.available) return;
    const items = pl.items.map(it => ({ animeId: it.anime_id, episodeId: it.episode_id, playlistId: pl.id })).filter(it => getEpisode(it.animeId, it.episodeId)?.available);
    queue = items;
    playQueueIndex(Math.max(0, items.findIndex(x => x.animeId === target.anime_id && x.episodeId === target.episode_id)));
  });
  $$('[data-pl-mv]', detail).forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const [i, d] = b.dataset.plMv.split(':').map(Number), j = i + d;
    if (j < 0 || j >= pl.items.length) return;
    const next = [...pl.items]; [next[i], next[j]] = [next[j], next[i]];
    await savePlaylist(pl.id, pl.name, pl.description, next);
  });
  $$('[data-pl-rm]', detail).forEach(b => b.onclick = async e => {
    e.stopPropagation();
    await savePlaylist(pl.id, pl.name, pl.description, pl.items.filter((_, idx) => idx !== +b.dataset.plRm));
  });
}

async function savePlaylist(id, name, description, items) {
  const res = await api(`/api/playlists/${encodeURIComponent(id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, description, items }) });
  state.playlists = res.playlists; renderPlaylistsView();
}
async function addEpisodeToPlaylist(plId, animeId, episodeId) {
  const pl = state.playlists.find(p => p.id === plId); if (!pl) return;
  await savePlaylist(pl.id, pl.name, pl.description, [...pl.items, { anime_id: animeId, episode_id: episodeId }]);
  toast(`Added to ${pl.name}`);
}

/* ================= RENDER: HISTORY (RICH THUMBNAILS + INTRA-ENTRY STATS + COLLAPSIBLE DAYS) ================= */
const collapsedHistoryDays = new Set();
const expandedHistoryStat = new Map(); // historyId -> 'lu' | 'lr' | 'kn'

function renderHistoryView(filterQuery = '') {
  const st = state.stats || { today_secs: 0, total_secs: 0, streak_days: 0 };
  const goalSecs = (state.config.daily_goal_minutes || 60) * 60;
  if ($('#h-stats')) {
    $('#h-stats').innerHTML = `
      <div class="stat-it"><div class="v${st.today_secs >= goalSecs ? ' ok' : ''}">${fmtHuman(st.today_secs)}</div><div class="l">Today</div></div>
      <div class="stat-it"><div class="v">${fmtHuman(st.total_secs)}</div><div class="l">Total</div></div>
      <div class="stat-it"><div class="v">${st.streak_days}d</div><div class="l">Streak</div></div>`;
  }
  const hList = $('#h-list');
  if (!hList) return;
  const q = String(filterQuery || '').trim().toLowerCase();
  const rowsSrc = q
    ? (state.history || []).filter(h =>
        (h.anime_title || '').toLowerCase().includes(q)
        || (h.episode_title || '').toLowerCase().includes(q)
        || (h.known_words || []).some(w => w.toLowerCase().includes(q))
        || (h.learning_words || []).some(w => w.toLowerCase().includes(q))
        || (h.looked_up_words || []).some(w => w.toLowerCase().includes(q))
      )
    : (state.history || []);

  if (!rowsSrc.length) {
    hList.innerHTML = q
      ? `<div class="sub-empty-box">No watch history matched “${esc(filterQuery)}”.</div>`
      : `<div class="sub-empty-box">No watch history logged yet — start an Anime episode or ImmersionTube video to build your Watch Artifacts!</div>`;
    return;
  }

  const groups = new Map(), todayKey = new Date().toDateString(), yestKey = new Date(Date.now() - 864e5).toDateString();
  for (const h of rowsSrc) {
    const d = new Date(h.started_at), key = d.toDateString();
    const label = key === todayKey ? 'Today' : (key === yestKey ? 'Yesterday' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
    if (!groups.has(key)) groups.set(key, { key, label, secs: 0, rows: [] });
    const g = groups.get(key); g.secs += h.duration_secs; g.rows.push(h);
  }

  hList.innerHTML = [...groups.values()].map(g => {
    const isCol = collapsedHistoryDays.has(g.key);
    return `
      <div class="day-lbl${isCol ? ' collapsed' : ''}" data-hday="${esc(g.key)}">
        <span><span class="day-chev">▾</span>${esc(g.label)} <span style="opacity:.6;font-weight:500">· ${g.rows.length}</span></span>
        <span>${fmtHuman(g.secs)}</span>
      </div>
      <div class="wa-grid"${isCol ? ' hidden' : ''}>
        ${g.rows.map(h => {
          const isYt = h.anime_id === 'yt';
          const a = isYt ? null : getAnime(h.anime_id);
          const ep = (!isYt && a) ? getEpisode(h.anime_id, h.episode_id) : null;
          const fallbackCover = a?.has_cover ? coverUrl(a) : '';
          const bgSrc = isYt
            ? `https://i.ytimg.com/vi/${encodeURIComponent(h.episode_id)}/hqdefault.jpg`
            : (h.episode_id ? `/api/thumb/${encodeURIComponent(h.anime_id)}/${encodeURIComponent(h.episode_id)}` : fallbackCover);
          const logoHtml = isYt
            ? ''
            : buildAnimeLogoSlotHtml({ source_kind: 'anime', source_id: h.anime_id, source_title: h.anime_title || a?.title || '' }, 'artifact');
          const luList = h.looked_up_words || [];
          const lrList = h.learning_words || [];
          const knList = h.known_words || [];
          const luCnt = Math.max(h.words_looked_up || 0, luList.length);
          const lrCnt = lrList.length;
          const knCnt = Math.max(h.words_marked_known || 0, knList.length);
          const hasStats = luCnt > 0 || lrCnt > 0 || knCnt > 0;
          const openCat = expandedHistoryStat.get(h.id) || '';
          const openWords = openCat === 'lu' ? luList : (openCat === 'lr' ? lrList : (openCat === 'kn' ? knList : []));
          const tStr = h.started_at ? new Date(h.started_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
          const pwList = Array.isArray(h.party_with) ? h.party_with.filter(Boolean) : [];
          return `
            <article class="wa-card" data-wa-open="${isYt ? 'yt' : 'anime'}" data-wa-aid="${esc(h.anime_id)}" data-wa-eid="${esc(h.episode_id)}" data-wa-title="${esc(h.episode_title)}" data-wa-ch="${esc((h.anime_title || '').replace(/^YT\s*·\s*/i, ''))}">
              <div class="wa-art">
                ${bgSrc ? `<img src="${bgSrc}" alt="" loading="lazy" onerror="${fallbackCover ? `this.onerror=null;this.src='${esc(fallbackCover)}'` : 'this.style.display=\'none\''}">` : ''}
              </div>
              <div class="wa-vignette"></div>
              <div class="wa-top">
                <div class="wa-top-l">${logoHtml}</div>
                <div class="wa-top-r">
                  <span class="wa-dur">${fmtClock(h.duration_secs)}</span>
                  ${h.toggl_synced ? `<span class="wa-ic ok" title="Synced to Toggl">✓</span>` : `<button type="button" class="wa-ic" data-sync="${esc(h.id)}" title="Sync to Toggl">↻</button>`}
                  <button type="button" class="wa-ic del" data-hdel="${esc(h.id)}" title="Remove">${IC_X}</button>
                </div>
              </div>
              <div class="wa-tray">
                <div class="wa-title">${esc(h.episode_title)}</div>
                <div class="wa-sub">${esc(h.anime_title)}${ep ? ` · EP ${pad(ep.number)}` : ''}${tStr ? ` · ${tStr}` : ''}${pwList.length ? ` · <span class="wa-party-tag">w/ ${esc(pwList.join(', '))}</span>` : ''}</div>
                ${hasStats ? `
                  <div class="wa-stats">
                    ${luCnt ? `<button type="button" class="wa-stat lu${openCat === 'lu' ? ' on' : ''}" data-hstat="${esc(h.id)}:lu">${luCnt} looked up</button>` : ''}
                    ${lrCnt ? `<button type="button" class="wa-stat lr${openCat === 'lr' ? ' on' : ''}" data-hstat="${esc(h.id)}:lr">${lrCnt} learning</button>` : ''}
                    ${knCnt ? `<button type="button" class="wa-stat kn${openCat === 'kn' ? ' on' : ''}" data-hstat="${esc(h.id)}:kn">+${knCnt} known</button>` : ''}
                  </div>` : ''}
                ${openCat && openWords.length ? `
                  <div class="wa-words">
                    ${openWords.map(w => `<span class="h-word-chip tok" data-word="${esc(w)}" data-surf="${esc(w)}" data-pos="" data-ctx="${esc(w)}" data-autoign="0">${esc(w)}</span>`).join('')}
                  </div>` : ''}
              </div>
            </article>`;
        }).join('')}
      </div>`;
  }).join('');

  $$('[data-hday]', $('#h-list')).forEach(el => el.onclick = () => {
    const k = el.dataset.hday;
    if (collapsedHistoryDays.has(k)) collapsedHistoryDays.delete(k);
    else collapsedHistoryDays.add(k);
    renderHistoryView();
  });
  $$('[data-hstat]', $('#h-list')).forEach(btn => btn.onclick = e => {
    e.stopPropagation();
    const [hid, cat] = btn.dataset.hstat.split(':');
    if (expandedHistoryStat.get(hid) === cat) expandedHistoryStat.delete(hid);
    else expandedHistoryStat.set(hid, cat);
    renderHistoryView();
  });
  $$('[data-sync]', $('#h-list')).forEach(b => b.onclick = async e => {
    e.stopPropagation();
    try { const res = await api(`/api/history/${encodeURIComponent(b.dataset.sync)}/sync-toggl`, { method: 'POST' }); state.history = res.history; toast('Synced'); renderHistoryView(); }
    catch (err) { toast(err.message, true); }
  });
  $$('[data-hdel]', $('#h-list')).forEach(b => b.onclick = async e => {
    e.stopPropagation();
    const res = await api(`/api/history/${encodeURIComponent(b.dataset.hdel)}`, { method: 'DELETE' });
    state.history = res.history; state.stats = res.stats; renderHistoryView(); updateGoalBar();
  });
  $$('.wa-card', $('#h-list')).forEach(card => card.onclick = e => {
    if (e.target.closest('button, .tok')) return;
    if (card.dataset.waOpen === 'yt') {
      openYtVideo({ id: card.dataset.waEid, title: card.dataset.waTitle || '', channel: card.dataset.waCh || '' });
    } else if (card.dataset.waAid) {
      playAnime(card.dataset.waAid, card.dataset.waEid || null);
      setTab('subs');
    }
  });
}

/* ================= SINGLE-ACTIVE MEDIA PLAYER, DOCK & MINI-PIP ================= */
let activeMediaSource = 'none'; // strictly 'none' | 'local' | 'yt' — one thing at a time!
function isDockShowingYt() {
  return activeMediaSource === 'yt' && !!ytCurrentVideo;
}
function pauseLocalMediaForSwitch() {
  if (currentTrack) {
    saveTrackProgress(false, false).catch(() => {});
    if (sessionActive && !ytSessionRunning) stopBackendSession(false).catch(() => {});
  }
  try { if (audio && !audio.paused) audio.pause(); } catch {}
  const wrap = $('#local-vid-wrap');
  if (wrap && audio && audio.parentElement !== wrap) {
    wrap.insertBefore(audio, wrap.firstChild);
    audio.classList.remove('hidden-media');
  }
}
function pauseYtMediaForSwitch() {
  if (ytCurrentVideo) {
    saveYtProgress(false, false).catch(() => {});
  }
  if (ytSessionRunning) {
    ytSessionRunning = false;
    stopBackendSession(false).catch(() => {});
  }
  try { if (ytPlayer && typeof ytPlayer.pauseVideo === 'function') ytPlayer.pauseVideo(); } catch {}
}
function clearLocalMedia() {
  if (currentTrack) {
    saveTrackProgress(false, false).catch(() => {});
    if (sessionActive && !ytSessionRunning) stopBackendSession(true).catch(() => {});
  }
  try { audio.pause(); } catch {}
  try { audio.removeAttribute('src'); audio.load(); } catch {}
  const wrap = $('#local-vid-wrap');
  if (wrap && audio.parentElement !== wrap) {
    wrap.insertBefore(audio, wrap.firstChild);
    audio.classList.add('hidden-media');
  }
  currentTrack = null;
  queue = [];
  queueIdx = -1;
  subCues = [];
  subCueIdx = -1;
  subMaxSeen = -1;
  pendingResumeSecs = 0;
  if ($('#sub-jump-bottom')) $('#sub-jump-bottom').hidden = true;
  if ($('#pip-sub-tab')) $('#pip-sub-tab').hidden = true;
  if ($('#pip-dict-body')) { $('#pip-dict-body').hidden = true; $('#pip-dict-body').innerHTML = ''; }
  pipSubRenderKey = '';
  if (activeMediaSource === 'local') activeMediaSource = 'none';
}
function clearYtMedia() {
  if (ytCurrentVideo) {
    saveYtProgress(false, false).catch(() => {});
  }
  if (ytSessionRunning) {
    ytSessionRunning = false;
    stopBackendSession(true).catch(() => {});
  }
  if (ytPollTimer) { clearInterval(ytPollTimer); ytPollTimer = 0; }
  try { if (ytPlayer && typeof ytPlayer.destroy === 'function') ytPlayer.destroy(); } catch {}
  ytPlayer = null;
  const slot = $('#yt-iframe-slot');
  if (slot) slot.innerHTML = '';
  ytCurrentVideo = null;
  ytPendingId = null;
  ytCues = [];
  ytCueIdx = -1;
  ytMaxSeen = -1;
  const vyt = $('#v-yt-play');
  if (vyt) {
    vyt.classList.remove('bg-playing', 'pip-active');
    if (curTab !== 'yt-play') vyt.hidden = true;
  }
  if ($('#yt-jump-bottom')) $('#yt-jump-bottom').hidden = true;
  if ($('#pip-sub-tab')) $('#pip-sub-tab').hidden = true;
  if ($('#pip-dict-body')) { $('#pip-dict-body').hidden = true; $('#pip-dict-body').innerHTML = ''; }
  pipSubRenderKey = '';
  if (activeMediaSource === 'yt') activeMediaSource = 'none';
}
let pipDismissedKey = '';
let pipPos = null; // { right, top } top-right anchor so shrinking pulls BL -> TR and user's mouse stays pinned on the top-right buttons!
let pipSubRenderKey = '';
let pipWidth = (() => {
  try {
    const saved = Number(localStorage.getItem('sango_pip_w'));
    if (Number.isFinite(saved) && saved >= 150 && saved <= 480) return saved;
  } catch {}
  return window.innerWidth <= 680 ? 216 : 336;
})();

function getPipBounds() {
  const isMob = window.innerWidth <= 680;
  const minW = isMob ? 156 : 240;
  const maxW = isMob ? Math.max(220, window.innerWidth - 16) : Math.min(480, window.innerWidth - 32);
  const w = Math.round(Math.max(minW, Math.min(maxW, pipWidth || (isMob ? 216 : 336))));
  const vh = Math.round(w * 9 / 16);
  return { minW, maxW, w, vh, isMob };
}

const PIP_IC_PLAY = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" style="margin-left:2px"><polygon points="6,4 20,12 6,20"/></svg>';
const PIP_IC_PAUSE = '<svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4.5" height="16" rx="1.2"/><rect x="13.5" y="4" width="4.5" height="16" rx="1.2"/></svg>';

function applyPipPos() {
  const pip = $('#mini-pip');
  const vyt = $('#v-yt-play');
  if (!pip) return;
  const { w, vh, isMob } = getPipBounds();
  const hasBotNav = window.innerWidth <= 1120;
  pipWidth = w;
  pip.dataset.pipTiny = w < 195 ? '1' : '0';
  pip.style.setProperty('--pip-w', w + 'px');
  pip.style.setProperty('--pip-h', vh + 'px');
  const tabEl = $('#pip-sub-tab');
  const subH = (tabEl && !tabEl.hidden) ? Math.round(tabEl.getBoundingClientRect().height || tabEl.offsetHeight || 42) : 0;
  const totalH = vh + subH;
  const bottomGuard = hasBotNav ? 76 : 14;
  const topGuard = isMob ? 12 : 16;
  const rightMin = isMob ? 8 : 10;
  const defaultRight = isMob ? 10 : 20;
  if (!pipPos || typeof pipPos.right !== 'number' || typeof pipPos.top !== 'number') {
    // Always open fresh mini-player in the top-right corner!
    pipPos = {
      right: defaultRight,
      top: topGuard,
    };
  }
  const maxRight = Math.max(rightMin, window.innerWidth - w - 8);
  const maxTop = Math.max(topGuard, window.innerHeight - bottomGuard - totalH);
  pipPos.right = Math.max(rightMin, Math.min(maxRight, pipPos.right));
  pipPos.top = Math.max(topGuard, Math.min(maxTop, pipPos.top));
  pip.style.right = pipPos.right + 'px';
  pip.style.top = pipPos.top + 'px';
  pip.style.left = 'auto';
  pip.style.bottom = 'auto';
  if (vyt) {
    vyt.style.setProperty('--pip-r', pipPos.right + 'px');
    vyt.style.setProperty('--pip-y', pipPos.top + 'px');
    vyt.style.setProperty('--pip-w', w + 'px');
    vyt.style.setProperty('--pip-h', vh + 'px');
  }
}

function resizePipAnchorTopRight(targetW) {
  const pip = $('#mini-pip');
  if (!pip) return;
  const { minW, maxW } = getPipBounds();
  pipWidth = Math.round(Math.max(minW, Math.min(maxW, targetW)));
  applyPipPos();
}

function syncPipSubClass() {
  const pip = $('#mini-pip');
  const vyt = $('#v-yt-play');
  const tab = $('#pip-sub-tab');
  const hasSub = !!(tab && !tab.hidden);
  if (pip) pip.classList.toggle('has-sub', hasSub);
  if (vyt) vyt.classList.toggle('has-sub', hasSub && vyt.classList.contains('pip-active'));
}

function syncMiniPipSub(isYt) {
  const tab = $('#pip-sub-tab');
  const line = $('#pip-sub-line');
  const pipDict = $('#pip-dict-body');
  if (!tab || !line) return;
  const dictActive = !!(pipDict && !pipDict.hidden);
  const cues = isYt ? ytCues : subCues;
  if (!cues || !cues.length) {
    if (!dictActive) { tab.hidden = true; pipSubRenderKey = ''; syncPipSubClass(); applyPipPos(); }
    return;
  }
  const liveT = isYt ? (ytAdapter.getTime() + ytOffset) : ((audio.currentTime || 0) + subOffset);
  const idx = liveCueIndexFor(cues, liveT);
  const cue = idx >= 0 ? cues[idx] : null;
  if (!cue) {
    if (!dictActive) { tab.hidden = true; pipSubRenderKey = ''; syncPipSubClass(); applyPipPos(); }
    return;
  }
  const key = (isYt ? 'yt:' : 'loc:') + idx + ':' + (cue.text || '');
  tab.hidden = false;
  syncPipSubClass();
  if (key === pipSubRenderKey) return;
  if (dictActive) return; // Don't clobber the active looked-up word while dictionary is open
  pipSubRenderKey = key;
  const { html, annotOnly } = renderCueTokensHtml(cue, false);
  if (annotOnly && userPrefs.hide_annotations) {
    if (!dictActive) { tab.hidden = true; pipSubRenderKey = ''; syncPipSubClass(); applyPipPos(); }
    return;
  }
  line.innerHTML = html;
  computeRowTier(line);
  applyPipPos();
}

function syncMiniPip() {
  const pip = $('#mini-pip');
  const mediaSlot = $('#mini-pip-media');
  const vyt = $('#v-yt-play');
  if (!pip || !mediaSlot) return;

  const localIsVid = !!(activeMediaSource === 'local' && currentTrack && isVideoFilename(currentTrack.ep?.filename) && !localAudioOnly);
  const ytIsVid = !!(activeMediaSource === 'yt' && ytCurrentVideo && !ytAudioOnly);
  const inFsNow = typeof getActiveFsEl === 'function' && !!getActiveFsEl();
  // Show floating mini-player cleanly across non-player views, NEVER obstructing Card Creator or an open SangOS player sheet!
  const sangosSubsOpen = !!(window.SangOS && window.SangOS.isOn() && window.SangOS.isTabVisible && window.SangOS.isTabVisible('subs'));
  const sangosYtOpen = !!(window.SangOS && window.SangOS.isOn() && window.SangOS.isTabVisible && window.SangOS.isTabVisible('yt-play'));
  const wantYtPip = !inFsNow && ytIsVid && curTab !== 'yt-play' && curTab !== 'subs' && curTab !== 'cards' && !sangosYtOpen && !sangosSubsOpen;
  const wantLocalPip = !inFsNow && localIsVid && curTab !== 'subs' && curTab !== 'yt-play' && curTab !== 'cards' && !sangosSubsOpen && !sangosYtOpen;

  const curKey = wantYtPip ? ('yt:' + ytCurrentVideo.id) : (wantLocalPip ? ('loc:' + currentTrack.anime.id + ':' + currentTrack.ep.id) : '');
  if (!curKey || curKey === pipDismissedKey) {
    pip.hidden = true;
    pip.classList.remove('yt-pip-overlay', 'pip-ukabu', 'has-sub');
    if (vyt) vyt.classList.remove('pip-active', 'pip-ukabu', 'has-sub');
    if (activeMediaSource === 'none') pipPos = null;
    const subTab = $('#pip-sub-tab');
    if (subTab) subTab.hidden = true;
    pipSubRenderKey = '';
    // Return local <video> back to #local-vid-wrap when back on #v-subs (or when #v-subs stays open in SangOS)
    if ((curTab === 'subs' || sangosSubsOpen) && localIsVid) {
      const wrap = $('#local-vid-wrap');
      if (wrap && audio.parentElement !== wrap) {
        wrap.insertBefore(audio, wrap.firstChild);
        audio.classList.remove('hidden-media');
      }
    }
    return;
  }

  const wasHidden = pip.hidden;
  if (wasHidden) {
    applyPipPos();
    pip.hidden = false;
    pip.classList.remove('pip-ukabu');
    void pip.offsetWidth;
    pip.classList.add('pip-ukabu');
    if (wantYtPip && vyt) {
      vyt.classList.remove('pip-ukabu');
      void vyt.offsetWidth;
      vyt.classList.add('pip-ukabu');
    }
  }
  if (wantYtPip) {
    pip.classList.add('yt-pip-overlay');
    if (vyt) vyt.classList.add('pip-active');
    $('#pip-title').textContent = ytCurrentVideo.title || 'ImmersionTube';
    const playing = ytAdapter.isPlaying();
    pip.classList.toggle('pip-paused', !playing);
    const pipPlayBtn = $('#pip-play');
    if (pipPlayBtn && pipPlayBtn.dataset.playing !== (playing ? '1' : '0')) {
      pipPlayBtn.dataset.playing = playing ? '1' : '0';
      pipPlayBtn.innerHTML = playing ? PIP_IC_PAUSE : PIP_IC_PLAY;
    }
    syncMiniPipSub(true);
    syncPipSubClass();
  } else {
    pip.classList.remove('yt-pip-overlay');
    if (vyt) vyt.classList.remove('pip-active', 'has-sub');
    if (audio.parentElement !== mediaSlot) {
      mediaSlot.appendChild(audio);
      audio.classList.remove('hidden-media');
      audio.controls = false;
    }
    $('#pip-title').textContent = `${currentTrack.anime.title} · ${currentTrack.ep.title}`;
    const playing = !audio.paused;
    pip.classList.toggle('pip-paused', !playing);
    const pipPlayBtn = $('#pip-play');
    if (pipPlayBtn && pipPlayBtn.dataset.playing !== (playing ? '1' : '0')) {
      pipPlayBtn.dataset.playing = playing ? '1' : '0';
      pipPlayBtn.innerHTML = playing ? PIP_IC_PAUSE : PIP_IC_PLAY;
    }
    syncMiniPipSub(false);
    syncPipSubClass();
  }
}

// Wire Draggable + 2-Finger Pinch-to-Zoom PiP interactions (free finger drag, pinch tiny<->large, 1-tap back into player on mobile!)
(function initMiniPipDrag() {
  const pip = $('#mini-pip');
  if (!pip) return;
  const activePtrs = new Map(); // pointerId -> { x, y }
  let mode = 'idle'; // 'idle' | 'drag' | 'pinch'
  let moved = false;
  let sx = 0, sy = 0, oRight = 0, oTop = 0;
  let pinchStartDist = 0, pinchStartW = 220;

  const openFullFromPip = () => {
    if ($('#v-yt-play')?.classList.contains('pip-active')) setTab('yt-play');
    else if (currentTrack) setTab('subs');
  };

  pip.addEventListener('pointerdown', e => {
    if (e.target.closest('.pip-btn, .pip-center-play, .pip-sub-step-btn, .pip-mine-btn, #pip-dict-body, #pip-sub-tab .tok')) return;
    activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { pip.setPointerCapture(e.pointerId); } catch {}
    applyPipPos();
    if (activePtrs.size === 1) {
      mode = 'drag';
      moved = false;
      sx = e.clientX; sy = e.clientY;
      oRight = pipPos.right; oTop = pipPos.top;
      pip.classList.add('dragging');
    } else if (activePtrs.size === 2) {
      const pts = [...activePtrs.values()];
      pinchStartDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchStartW = pipWidth;
      mode = 'pinch';
      moved = true;
      pip.classList.add('dragging');
    }
  });

  pip.addEventListener('pointermove', e => {
    if (!activePtrs.has(e.pointerId)) return;
    activePtrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && activePtrs.size >= 2) {
      const pts = [...activePtrs.values()];
      const d = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      resizePipAnchorTopRight(Math.round(pinchStartW * (d / pinchStartDist)));
      return;
    }
    if (mode === 'drag' && activePtrs.size === 1) {
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.hypot(dx, dy) > 6) moved = true;
      pipPos = { right: oRight - dx, top: oTop + dy };
      applyPipPos();
    }
  });

  const endPtr = e => {
    if (!activePtrs.has(e.pointerId)) return;
    activePtrs.delete(e.pointerId);
    if (activePtrs.size === 1 && mode === 'pinch') {
      // Transition cleanly back to 1-finger drag with remaining finger
      const rem = [...activePtrs.values()][0];
      mode = 'drag';
      sx = rem.x; sy = rem.y;
      oRight = pipPos.right; oTop = pipPos.top;
      return;
    }
    if (activePtrs.size > 0) return;
    const wasMode = mode;
    const wasMoved = moved;
    mode = 'idle';
    pip.classList.remove('dragging');
    if (wasMode === 'pinch') {
      try { localStorage.setItem('sango_pip_w', String(pipWidth)); } catch {}
      return;
    }
    if (wasMode === 'drag' && !wasMoved) {
      // Clicking anywhere except the play/subtitle/action controls returns straight to the full video player!
      openFullFromPip();
    }
  };
  pip.addEventListener('pointerup', endPtr);
  pip.addEventListener('pointercancel', endPtr);
  // Top-right resize button: ALWAYS anchors top-right (right + top fixed!) so shrinking pulls BL -> TR and user's mouse stays pinned right on the buttons!
  const sizeBtn = $('#pip-size-btn');
  if (sizeBtn) {
    let rsActive = false, rsDragged = false, rsStartX = 0, rsStartY = 0, rsStartW = 336;
    sizeBtn.addEventListener('pointerdown', e => {
      e.stopPropagation();
      rsActive = true;
      rsDragged = false;
      rsStartX = e.clientX;
      rsStartY = e.clientY;
      rsStartW = pipWidth;
      applyPipPos();
      try { sizeBtn.setPointerCapture(e.pointerId); } catch {}
      pip.classList.add('dragging');
    });
    sizeBtn.addEventListener('pointermove', e => {
      if (!rsActive) return;
      e.stopPropagation();
      const dx = e.clientX - rsStartX;
      const dy = e.clientY - rsStartY;
      if (Math.hypot(dx, dy) > 4) rsDragged = true;
      if (rsDragged) {
        const deltaW = Math.abs(dx) >= Math.abs(dy) ? -dx : dy * (16 / 9);
        resizePipAnchorTopRight(Math.round(rsStartW + deltaW));
      }
    });
    const finishResize = e => {
      if (!rsActive) return;
      e.stopPropagation();
      rsActive = false;
      pip.classList.remove('dragging');
      if (!rsDragged) {
        const { maxW, isMob } = getPipBounds();
        const smallW = isMob ? 176 : 272;
        const largeW = isMob ? Math.min(340, maxW) : Math.min(440, maxW);
        const targetW = (pipWidth > (smallW + largeW) / 2) ? smallW : largeW;
        resizePipAnchorTopRight(targetW);
      }
      try { localStorage.setItem('sango_pip_w', String(pipWidth)); } catch {}
    };
    sizeBtn.addEventListener('pointerup', finishResize);
    sizeBtn.addEventListener('pointercancel', finishResize);
  }
  $('#pip-expand').onclick = e => {
    e.stopPropagation();
    openFullFromPip();
  };
  if ($('#pip-prev-sub')) {
    $('#pip-prev-sub').onclick = e => {
      e.stopPropagation();
      if (typeof stepSubtitleCue === 'function') stepSubtitleCue(-1);
      setTimeout(syncMiniPip, 90);
    };
  }
  if ($('#pip-next-sub')) {
    $('#pip-next-sub').onclick = e => {
      e.stopPropagation();
      if (typeof stepSubtitleCue === 'function') stepSubtitleCue(1);
      setTimeout(syncMiniPip, 90);
    };
  }
  $('#pip-play').onclick = e => {
    e.stopPropagation();
    if ($('#v-yt-play')?.classList.contains('pip-active')) {
      ytAdapter.toggle();
      setTimeout(syncMiniPip, 120);
    } else {
      togglePlayPause();
      setTimeout(syncMiniPip, 80);
    }
  };
  if ($('#pip-mine')) {
    $('#pip-mine').onclick = e => {
      e.stopPropagation();
      const src = activeMediaSource === 'yt' ? 'youtube' : 'anime';
      mineActiveSubtitle(src, $('#pip-mine'));
    };
  }
  $('#pip-close').onclick = e => {
    e.stopPropagation();
    if (activeMediaSource === 'yt') {
      clearYtMedia();
    } else if (activeMediaSource === 'local') {
      clearLocalMedia();
    }
    pipDismissedKey = '';
    renderDock();
  };
  window.addEventListener('resize', () => { if (!pip.hidden) applyPipPos(); });
})();

function renderDock() {
  if (modeTransitioning) return;
  syncMiniPip();
  const dock = $('#dock');
  // Currently Playing pill (#dock) is strictly AUDIO MODE ONLY — Video Mode uses the draggable #mini-pip window!
  const ytAudioActive = !!(activeMediaSource === 'yt' && ytCurrentVideo && ytAudioOnly);
  const localAudioActive = !!(activeMediaSource === 'local' && currentTrack && (localAudioOnly || !isVideoFilename(currentTrack.ep?.filename)));

  if (ytAudioActive) {
    dock.hidden = false;
    requestAnimationFrame(() => dock.classList.remove('dock-out'));
    document.body.classList.add('has-dock');
    dock.classList.remove('toggl');
    const img = $('#d-thumb');
    img.src = `https://i.ytimg.com/vi/${encodeURIComponent(ytCurrentVideo.id)}/hqdefault.jpg`;
    img.hidden = false;
    img.style.cursor = 'pointer';
    $('#d-title').textContent = ytCurrentVideo.title || 'YouTube';
    $('#d-title').style.cursor = 'pointer';
    $('#d-play').innerHTML = ytAdapter.isPlaying() ? IC_PAUSE : IC_PLAY;
    $('#d-prev').hidden = true;
    $('#d-next').hidden = true;
    $('#d-speed').hidden = true;
    $('#d-sub-btn').classList.remove('on');
    return;
  }
  if (!localAudioActive) {
    dock.classList.add('dock-out');
    document.body.classList.remove('has-dock');
    return;
  }
  dock.hidden = false;
  requestAnimationFrame(() => dock.classList.remove('dock-out'));
  document.body.classList.add('has-dock');
  $('#d-prev').hidden = false;
  $('#d-next').hidden = false;
  $('#d-speed').hidden = false;
  $('#d-thumb').style.cursor = '';
  $('#d-title').style.cursor = '';
  const isToggl = !!(state.active_session && state.active_session.toggl_live);
  dock.classList.toggle('toggl', isToggl);
  const img = $('#d-thumb');
  if (currentTrack.anime.has_cover) { img.src = coverUrl(currentTrack.anime); img.hidden = false; } else img.hidden = true;
  $('#d-title').textContent = currentTrack.ep.title;
  $('#d-play').innerHTML = audio.paused ? IC_PLAY : IC_PAUSE;
  $('#d-speed').textContent = SPEEDS[speedIdx] === 1 ? '1×' : SPEEDS[speedIdx] + '×';
  $('#d-sub-btn').classList.toggle('on', curTab === 'subs');
}

function syncSettingsUI() {
  const c = state.config || {};
  const tmode = c.tracking_mode === 'toggl' ? 'toggl' : 'builtin';
  $$('#s-track-seg .seg-btn').forEach(b => b.classList.toggle('on', b.dataset.trackMode === tmode));
  if ($('#s-builtin-note')) $('#s-builtin-note').hidden = tmode === 'toggl';
  if ($('#s-toggl-fields')) $('#s-toggl-fields').hidden = tmode !== 'toggl';

  const hasToggl = !!c.has_toggl_token;
  if ($('#vdot')) $('#vdot').classList.toggle('ok', tmode === 'builtin' || hasToggl);
  if ($('#s-tok-hint')) $('#s-tok-hint').textContent = hasToggl ? c.toggl_token_hint : '';
  if ($('#s-gem-hint')) $('#s-gem-hint').textContent = c.has_gemini_key ? 'active (universal)' : 'add key';
  if ($('#s-jimaku-hint')) $('#s-jimaku-hint').textContent = c.has_jimaku_key ? 'configured ✓' : 'optional (free key)';
  if (c.cloud_sync_url && $('#s-cloud-url') && !$('#s-cloud-url').value) $('#s-cloud-url').value = c.cloud_sync_url;
  if ($('#s-cloud-status')) $('#s-cloud-status').textContent = c.cloud_sync_url ? (c.has_cloud_sync_secret ? 'configured' : 'no secret') : '';
  if (typeof syncAnkiSettingsUI === 'function') syncAnkiSettingsUI();
  if ($('#s-tags')) $('#s-tags').value = (c.toggl_tags || []).join(', ');
  if ($('#s-tag-anime')) $('#s-tag-anime').checked = c.toggl_tag_anime !== false;
  if ($('#s-auto')) $('#s-auto').checked = c.toggl_auto_sync !== false;
  if ($('#s-min')) $('#s-min').value = c.toggl_min_seconds ?? 5;
  if ($('#s-goal')) $('#s-goal').value = c.daily_goal_minutes ?? 60;
  if (!togglWorkspaces.length && c.toggl_workspace_id && $('#s-ws')) $('#s-ws').innerHTML = `<option value="${c.toggl_workspace_id}">${esc(c.toggl_workspace_name || ('Workspace ' + c.toggl_workspace_id))}</option>`;
  if (!togglProjects.length && c.toggl_project_id && $('#s-proj')) $('#s-proj').innerHTML = `<option value="">None</option><option value="${c.toggl_project_id}" selected>${esc(c.toggl_project_name || ('Project ' + c.toggl_project_id))}</option>`;

  const acc = state.active_account;
  if (acc) {
    const init = (acc.display_name || acc.username || 'M').trim()[0].toUpperCase();
    const pill = $('#b-acct');
    const face = $('#b-acct-face');
    if (pill) {
      pill.style.background = acc.avatar_url ? '#14121E' : (acc.avatar_color || '#F59E0B');
      if (face) {
        face.innerHTML = acc.avatar_url
          ? `<img src="${esc(acc.avatar_url)}" alt="" onerror="this.remove();this.parentNode.textContent='${esc(init)}'">`
          : esc(init);
      }
      if (!pill.classList.contains('live-on')) {
        pill.title = `${acc.display_name} (@${acc.username}) · Switch profile`;
      }
    }
    const card = $('#s-acct-card');
    if (card) {
      const avInner = acc.avatar_url
        ? `<img src="${esc(acc.avatar_url)}" alt="" onerror="this.remove();this.parentNode.textContent='${esc(init)}'">`
        : esc(init);
      card.innerHTML = `
        <span class="acct-av" style="background:${esc(acc.avatar_color || '#F59E0B')}">${avInner}</span>
        <div style="min-width:0;flex:1">
          <div style="font-size:13.5px;font-weight:600;color:var(--text)">${esc(acc.display_name)}</div>
          <div style="font-size:11.5px;color:var(--faint)">@${esc(acc.username)} · ${vocab.known.size} known words</div>
        </div>`;
    }
  }
  applyUserPrefs(false);
}

function populateWsProj(workspaces, projects, wid, pid) {
  togglWorkspaces = workspaces || []; togglProjects = projects || [];
  $('#s-ws').innerHTML = togglWorkspaces.map(w => `<option value="${w.id}"${w.id === wid ? ' selected' : ''}>${esc(w.name)}</option>`).join('') || '<option value="">—</option>';
  $('#s-proj').innerHTML = '<option value="">None</option>' + togglProjects.map(p => `<option value="${p.id}"${p.id === pid ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
}

/* ================= BULK UPLOAD ================= */
function openBulkModal(defaultTarget = 'auto', initialFiles = null) {
  const sel = $('#bu-target');
  sel.innerHTML = `<option value="auto">Auto-sort by filename</option>` + state.library.map(a => `<option value="${esc(a.id)}">${esc(a.title)}</option>`).join('');
  sel.value = defaultTarget || 'auto';
  pendingBulkFiles = initialFiles ? sortFilesNaturally(initialFiles) : [];
  $('#bu-prog-wrap').hidden = true; $('#bu-status').hidden = true;
  renderBulkPreview();
  $('#bulk-modal').hidden = false;
}
function renderBulkPreview() {
  const box = $('#bu-preview'), btn = $('#bu-start');
  if (!pendingBulkFiles.length) { box.hidden = true; btn.hidden = true; return; }
  pendingBulkFiles = sortFilesNaturally(pendingBulkFiles);
  const target = $('#bu-target').value;
  box.hidden = false; btn.hidden = false; btn.disabled = false;
  btn.textContent = `Upload (${pendingBulkFiles.length})`;
  box.innerHTML = pendingBulkFiles.map(f => `<div class="bp-row"><span class="bp-name">${esc(f.name)}</span><span class="bp-dest">${esc(guessDestinationLabel(f, target))}</span></div>`).join('');
}
async function runBulkUpload() {
  if (!pendingBulkFiles.length) return;
  const files = sortFilesNaturally(pendingBulkFiles), target = $('#bu-target').value || 'auto';
  $('#bu-start').disabled = true; $('#bu-prog-wrap').hidden = false; $('#bu-status').hidden = false;
  let ok = 0;
  const failed = [];
  const touchedSeries = new Set();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    $('#bu-status').textContent = `${i + 1} / ${files.length} · ${f.name}`;
    $('#bu-prog-bar').style.width = Math.round(((i + 0.5) / files.length) * 100) + '%';
    try {
      const up = await api('/api/upload/bulk-item', {
        method: 'POST',
        headers: { 'X-Filename': encodeURIComponent(f.name), 'X-RelPath': encodeURIComponent(f.webkitRelativePath || ''), 'X-Target-Anime': target, 'X-Skip-Rescan': '1' },
        body: f
      });
      if (up && up.anime_id) touchedSeries.add(up.anime_id);
      ok++;
    } catch (e) {
      failed.push(`${f.name}: ${e.message || 'upload failed'}`);
    }
    $('#bu-prog-bar').style.width = Math.round(((i + 1) / files.length) * 100) + '%';
  }
  try {
    const fin = await api('/api/upload/bulk-finalize', {
      method: 'POST',
      body: JSON.stringify({ series_ids: [...touchedSeries] })
    });
    if (fin && fin.library) state.library = fin.library;
  } catch {
    const scanned = await api('/api/rescan', { method: 'POST' });
    state.library = scanned.library;
  }
  pendingBulkFiles = []; $('#bulk-modal').hidden = true;
  if (currentTrack) loadSubtitlesForTrack(currentTrack.anime.id, currentTrack.ep.id);
  renderAll();
  if (failed.length) {
    toast(`Uploaded ${ok} (${failed.length} failed: ${failed[0]})`, true);
  } else {
    toast(`Uploaded ${ok} file${ok === 1 ? '' : 's'} → 9-stage pipeline started`);
  }
  if (curTab === 'seed' && typeof refreshSeedStatus === 'function') refreshSeedStatus();
}

/* ================= SERIES FREQUENCY STATISTICS (MECAB LEMMAS + ZIPF LOG-Z + ECDF) ================= */
function buildSeriesFreqModel(lines, fileCount, backendWords) {
  const counts = new Map();
  const contexts = new Map();
  const posMap = new Map();
  let totalTokens = 0;

  if (Array.isArray(backendWords) && backendWords.length) {
    for (const bw of backendWords) {
      counts.set(bw.word, bw.count);
      contexts.set(bw.word, bw.ctx || bw.word);
      posMap.set(bw.word, bw.pos || '');
      totalTokens += bw.count;
    }
  } else {
    for (const line of (lines || [])) {
      const segs = segmentJapanese(line);
      let pos = 0;
      for (const s of segs) {
        const w = s.segment;
        const p = pos; pos += w.length;
        if (isAutoIgnoredToken(w, s.isWordLike)) continue;
        counts.set(w, (counts.get(w) || 0) + 1);
        totalTokens++;
        if (!contexts.has(w)) contexts.set(w, line.slice(p, p + 14).replace(/\s+/g, ''));
      }
    }
  }

  const arr = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const N = arr.length;
  if (!N) {
    return { byWord: new Map(), totalTypes: 0, totalTokens: 0, files: fileCount || 0, meanLog: 0, stdLog: 0, lines: lines || [], words: backendWords || [] };
  }

  // Log-transform counts: under Zipf/Pareto tail, ln(C) ~ Exponential(lambda), so z = (ln(C) - mu)/sigma is scale-invariant!
  let sumLog = 0;
  for (let i = 0; i < N; i++) sumLog += Math.log(arr[i][1]);
  const meanLog = sumLog / N;
  let sumSq = 0;
  for (let i = 0; i < N; i++) {
    const d = Math.log(arr[i][1]) - meanLog;
    sumSq += d * d;
  }
  const stdLog = Math.sqrt(sumSq / N);

  // Tie-aware competition rank & mid-rank ECDF percentile
  const byWord = new Map();
  let i = 0;
  while (i < N) {
    const c = arr[i][1];
    let j = i + 1;
    while (j < N && arr[j][1] === c) j++;
    const tieCount = j - i;
    const rank = i + 1; // 1-based competition rank
    const below = N - j;
    const pct = ((below + 0.5 * tieCount) / N) * 100; // Mid-rank Empirical CDF (0..100)
    const topPct = Math.max(0.1, 100 - pct);
    const z = stdLog > 1e-6 ? (Math.log(c) - meanLog) / stdLog : 0;

    let stars = 1;
    if (c >= 3 && (z >= 2.2 || pct >= 96.5)) stars = 5;
    else if (c >= 2 && (z >= 1.3 || pct >= 90.0)) stars = 4;
    else if (c >= 2 && (z >= 0.5 || pct >= 76.0)) stars = 3;
    else if (c >= 2) stars = 2;

    for (let k = i; k < j; k++) {
      const w = arr[k][0];
      byWord.set(w, {
        word: w,
        count: c,
        rank,
        totalTypes: N,
        totalTokens,
        pct,
        topPct,
        z,
        stars,
        files: fileCount || 0,
        pos: posMap.get(w) || '',
        ctx: contexts.get(w) || w
      });
    }
    i = j;
  }

  return { byWord, totalTypes: N, totalTokens, files: fileCount || 0, meanLog, stdLog, lines: lines || [], words: backendWords || [] };
}

const ytChannelFreqCache = new Map();
const ytChannelFreqInflight = new Map();

function rankToDictStars(rank) {
  if (!rank || rank <= 0) return null;
  const v = 5.0 - 0.72 * Math.log(Math.max(1, rank / 250));
  return Math.max(0.4, Math.min(5.0, v));
}

function dictScoreFromFreqObj(freqObj, isCommon, fallbackStars) {
  const j = freqObj?.jpdb ? rankToDictStars(freqObj.jpdb) : null;
  const b = freqObj?.bccwj ? rankToDictStars(freqObj.bccwj) : null;
  if (j !== null && b !== null) return j * 0.65 + b * 0.35;
  if (j !== null) return j;
  if (b !== null) return b;
  if (typeof fallbackStars === 'number' && !isNaN(fallbackStars) && fallbackStars > 0) return fallbackStars;
  return isCommon ? 3.5 : 0.7;
}

/// Blends dictionary commonality (0..5 gold stars) + generous series/channel Extra purple stars
/// (which can overcharge past 5★ up to 6★ when a common word is ALSO a signature favorite of the show/creator!).
function computeAggregateFreq(dictScore, ctxInfo) {
  const base = Math.max(0.4, Math.min(5.0, typeof dictScore === 'number' && !isNaN(dictScore) ? dictScore : 1.0));
  const baseStars = Math.max(0, Math.min(5, Math.round(base)));
  const ctxStars = ctxInfo ? (ctxInfo.stars || 0) : 0;
  let extraStars = 0;
  if (ctxInfo) {
    if (ctxStars >= 5) {
      extraStars = baseStars <= 2 ? 3 : (baseStars <= 4 ? 2 : 1);
    } else if (ctxStars === 4) {
      extraStars = baseStars <= 3 ? 2 : 1;
    } else if (ctxStars === 3) {
      extraStars = baseStars <= 3 ? 1 : 0;
    }
  }
  const totalStars = Math.min(6, baseStars + extraStars);
  const extraFloat = extraStars * 0.85;
  const totalFloat = Math.min(6.0, base + extraFloat);
  const vibrancy = Math.max(0.22, Math.min(1.0, (totalFloat - 0.5) / 4.2));
  return { base, extraFloat, totalFloat, baseStars, extraStars, totalStars, vibrancy };
}

async function ensureSeriesFreq(animeId, forceRefresh = false) {
  if (!animeId) return null;
  if (!forceRefresh && seriesFreqCache.has(animeId)) return seriesFreqCache.get(animeId);
  if (seriesFreqInflight.has(animeId)) return seriesFreqInflight.get(animeId);

  const p = (async () => {
    try {
      const res = await api(`/api/corpus/${encodeURIComponent(animeId)}`);
      const model = buildSeriesFreqModel(res.lines || [], res.files || 0, res.words || []);
      seriesFreqCache.set(animeId, model);
      refreshVocabHighlights();
      if (popOpen && activeSeriesIdForDict() === animeId) renderDictPop();
      return model;
    } catch (e) {
      return null;
    } finally {
      seriesFreqInflight.delete(animeId);
    }
  })();
  seriesFreqInflight.set(animeId, p);
  return p;
}

async function ensureYtChannelFreq(chId, chName, vidId) {
  const key = chId || chName || vidId;
  if (!key) return null;
  if (ytChannelFreqCache.has(key)) return ytChannelFreqCache.get(key);
  if (ytChannelFreqInflight.has(key)) return ytChannelFreqInflight.get(key);

  const p = (async () => {
    try {
      const qs = new URLSearchParams();
      if (chId) qs.set('channel_id', chId);
      if (chName) qs.set('channel', chName);
      if (vidId) qs.set('video_id', vidId);
      const res = await api(`/api/yt/channel-freq?${qs.toString()}`);
      const model = buildSeriesFreqModel([], res.files || 1, res.words || []);
      ytChannelFreqCache.set(key, model);
      refreshVocabHighlights();
      if (popOpen) renderDictPop();
      return model;
    } catch (e) {
      return null;
    } finally {
      ytChannelFreqInflight.delete(key);
    }
  })();
  ytChannelFreqInflight.set(key, p);
  return p;
}

function getSeriesFreqInfo(animeId, surfaceWord, headWord) {
  if (!animeId) return null;
  const model = seriesFreqCache.get(animeId);
  if (!model || !model.totalTypes) {
    ensureSeriesFreq(animeId);
    return null;
  }
  const a = surfaceWord ? model.byWord.get(surfaceWord) : null;
  // Only check headWord if it's a genuine lemma/compound (>= surface length), NEVER a shorter 1-kanji fallback like 中 for 中山!
  const validLemma = headWord && headWord !== surfaceWord && [...headWord].length >= [...(surfaceWord || '')].length;
  const b = validLemma ? model.byWord.get(headWord) : null;
  if (a && b) return a.count >= b.count ? a : b;
  return a || b || null;
}

function getActiveContextFreqInfo(surfaceWord, headWord) {
  const isYtCtx = (curTab === 'yt-play' || $('#v-yt-play')?.classList.contains('pip-active')) && !!ytCurrentVideo;
  if (isYtCtx) {
    const key = ytCurrentVideo.channel_id || ytCurrentVideo.channel || ytCurrentVideo.id;
    const label = ytCurrentVideo.channel || 'Channel';
    const model = ytChannelFreqCache.get(key);
    if (!model) {
      ensureYtChannelFreq(ytCurrentVideo.channel_id || '', ytCurrentVideo.channel || '', ytCurrentVideo.id || '');
      return { info: null, label };
    }
    const a = surfaceWord ? model.byWord.get(surfaceWord) : null;
    const validLemma = headWord && headWord !== surfaceWord && [...headWord].length >= [...(surfaceWord || '')].length;
    const b = validLemma ? model.byWord.get(headWord) : null;
    const info = (a && b) ? (a.count >= b.count ? a : b) : (a || b || null);
    return { info, label };
  }
  const aid = activeSeriesIdForDict();
  if (!aid) return null;
  const anime = getAnime(aid);
  const label = anime ? anime.title : 'Series';
  return { info: getSeriesFreqInfo(aid, surfaceWord, headWord), label };
}

function renderAggregateFreqStars(topEntry, ctxWrap, fallbackDictStars) {
  const ctxInfo = ctxWrap?.info || null;
  const ctxLabel = ctxWrap?.label || 'Series';
  const freqObj = topEntry?.freq || null;
  if (!freqObj && !ctxInfo && !(fallbackDictStars > 0)) return '';

  const dictScore = dictScoreFromFreqObj(freqObj, !!topEntry?.is_common, fallbackDictStars);
  const agg = computeAggregateFreq(dictScore, ctxInfo);

  const normalHtml = '★'.repeat(agg.baseStars);
  const extraHtml = agg.extraStars > 0 ? `<span class="extra" title="+${agg.extraStars}★ ${esc(ctxLabel)} boost">${'★'.repeat(agg.extraStars)}</span>` : '';
  const emptyHtml = '★'.repeat(Math.max(0, 5 - agg.totalStars));

  const tipParts = [`${agg.totalStars}★ (${agg.base.toFixed(1)}★ dictionary`];
  if (agg.extraStars > 0) tipParts[0] += ` + ${agg.extraStars}★ ${ctxLabel} boost)`;
  else tipParts[0] += `)`;
  if (freqObj?.jpdb) tipParts.push(`JPDB #${freqObj.jpdb.toLocaleString()}`);
  if (freqObj?.bccwj) tipParts.push(`BCCWJ #${freqObj.bccwj.toLocaleString()}`);
  if (ctxInfo) tipParts.push(`${ctxLabel}: ${ctxInfo.count}× (${ctxInfo.files} ep/vid${ctxInfo.files === 1 ? '' : 's'})`);
  const cntHtml = ctxInfo ? `<span class="dict-fcnt">${ctxInfo.count}×</span>` : '';
  return `<span class="dict-freq" title="${esc(tipParts.join(' · '))}"><span class="dict-stars">${normalHtml}${extraHtml}<span class="off">${emptyHtml}</span></span>${cntHtml}</span>`;
}

function renderFreqStarsHtml(info) {
  if (!info) return '';
  return renderAggregateFreqStars(null, { info, label: 'Series' }, null);
}

/* ================= MEDIA WORD FREQUENCY MAP (PROPER WORDS: NOUNS & VERBS) ================= */
// Extra ultra-common syntax/pronoun/connector exclusions for the Word Map so only genuine nouns, verbs & adjectives appear
const WM_SKIP_COMMON = new Set([
  '何','誰','私','僕','俺','君','彼','彼女','自分','皆','みんな','人','事','物','時','所','方',
  '今','前','後','中','上','下','内','外','間','気','手','目','口','日','年','月','一','二','三',
  '四','五','六','七','八','九','十','百','千','万','言う','言っ','思い','思う','思っ','見る','見',
  '見た','見て','来る','行く','出る','入る','持つ','取る','知る','分かる','分る','聞く','話す','書く',
  'リブリボックス','パブリック','ドメイン','ボランティア','サイト','録音'
]);

function isProperContentWord(word, isWordLike) {
  if (isAutoIgnoredToken(word, isWordLike)) return false;
  if (WM_SKIP_COMMON.has(word)) return false;
  // Keep Kanji-containing words (nouns, verbs, adjectives) OR 3+ char Katakana loanwords!
  const hasKanji = /[\u4E00-\u9FFF々]/.test(word);
  if (hasKanji) {
    // Skip single-kanji grammatical suffixes/counters that aren't standalone proper words
    if (word.length === 1 && /[的性化者員家所場度回番第個本枚台匹頭杯冊分秒]/.test(word)) return false;
    return true;
  }
  // 3+ character Katakana loanwords (real nouns like ホテル, エネルギー, システム)
  if (/^[\u30A0-\u30FFー]{3,}$/.test(word)) return true;
  return false;
}

async function openWordMap(animeId, episodeId) {
  wmReturnTab = curTab !== 'wordmap' ? curTab : lastNonSubTab;
  wmAnimeId = animeId;
  wmEpisodeId = episodeId || null;
  wmScope = episodeId ? 'ep' : 'all';
  wmFilter = 'all';
  setTab('wordmap');
  await loadWordMapData();
}

async function loadWordMapData() {
  const anime = getAnime(wmAnimeId);
  const ep = wmEpisodeId ? getEpisode(wmAnimeId, wmEpisodeId) : null;
  $('#wm-title').textContent = (wmScope === 'ep' && ep) ? ep.title : (anime ? anime.title : '');
  $('#wm-scope-ep').hidden = !wmEpisodeId;
  $('#wm-scope-ep').classList.toggle('on', wmScope === 'ep');
  $('#wm-scope-all').classList.toggle('on', wmScope === 'all');
  $('#wm-grid').innerHTML = `<div class="sub-empty-box" style="width:100%">Mapping vocabulary…</div>`;
  $('#wm-cov').textContent = '';

  try {
    let lines = [];
    let backendWords = [];
    if (wmScope === 'all') {
      const model = await ensureSeriesFreq(wmAnimeId, true);
      lines = model ? model.lines : [];
      backendWords = model ? (model.words || []) : [];
    } else {
      ensureSeriesFreq(wmAnimeId); // Ensure series stats ready for 1-5★ dict hovers!
      const qs = wmEpisodeId ? `?episode_id=${encodeURIComponent(wmEpisodeId)}` : '';
      const res = await api(`/api/corpus/${encodeURIComponent(wmAnimeId)}${qs}`);
      lines = res.lines || [];
      backendWords = res.words || [];
    }

    if (backendWords.length) {
      wmEntries = backendWords
        .filter(w => w.content)
        .slice(0, 260)
        .map(w => ({ word: w.word, count: w.count, pos: w.pos || '', ctx: w.ctx || w.word }));
    } else {
      const counts = new Map();
      const contexts = new Map();
      for (const line of lines) {
        const segs = segmentJapanese(line);
        let pos = 0;
        for (const s of segs) {
          const w = s.segment;
          const p = pos; pos += w.length;
          if (!isProperContentWord(w, s.isWordLike)) continue;
          counts.set(w, (counts.get(w) || 0) + 1);
          if (!contexts.has(w)) contexts.set(w, line.slice(p, p + 14).replace(/\s+/g, ''));
        }
      }
      wmEntries = [...counts.entries()]
        .map(([word, count]) => ({ word, count, pos: '', ctx: contexts.get(word) || word }))
        .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
        .slice(0, 260);
    }
    renderWordMapGrid();
  } catch (e) {
    $('#wm-grid').innerHTML = `<div class="sub-empty-box" style="width:100%">${esc(e.message)}</div>`;
  }
}

function updateWordMapCoverage() {
  let totalOcc = 0, knownOcc = 0;
  for (const e of wmEntries) {
    const st = getWordStatus(e.word, false);
    if (st === 'ignore') continue;
    totalOcc += e.count;
    if (st === 'known') knownOcc += e.count;
  }
  const pct = totalOcc > 0 ? Math.round((knownOcc / totalOcc) * 100) : 0;
  $('#wm-cov').textContent = `${pct}% known`;
}

function updateWordMapStatusInPlace(word) {
  updateWordMapCoverage();
  const st = getWordStatus(word, false);
  const grid = $('#wm-grid');
  if (!grid) return;
  let escW = word;
  try { escW = CSS.escape(word); } catch {}
  const matches = grid.querySelectorAll(`.tok[data-word="${escW}"]`);
  if (st === 'ignore' || (wmFilter !== 'all' && st !== wmFilter)) {
    matches.forEach(el => el.remove());
    if (!grid.querySelector('.wm-chip')) {
      grid.innerHTML = `<div class="sub-empty-box" style="width:100%">No words in this filter</div>`;
    }
    return;
  }
  if (matches.length) {
    matches.forEach(el => {
      el.classList.remove('st-known', 'st-learning', 'st-unknown', 'st-ignore');
      el.classList.add('st-' + st);
    });
  } else if (wmFilter !== 'all' && st === wmFilter) {
    renderWordMapGrid();
  }
}

function renderWordMapGrid() {
  const grid = $('#wm-grid');
  $$('[data-wm-f]').forEach(b => b.classList.toggle('on', b.dataset.wmF === wmFilter));

  if (!wmEntries.length) {
    grid.innerHTML = `<div class="sub-empty-box" style="width:100%">No synced subtitles yet for this media</div>`;
    $('#wm-cov').textContent = '';
    return;
  }

  updateWordMapCoverage();

  const filtered = wmEntries.filter(e => {
    const st = getWordStatus(e.word, false);
    if (st === 'ignore') return false;
    return wmFilter === 'all' || st === wmFilter;
  });

  if (!filtered.length) {
    grid.innerHTML = `<div class="sub-empty-box" style="width:100%">No words in this filter</div>`;
    return;
  }

  const maxC = filtered[0].count || 1;
  grid.innerHTML = filtered.map(e => {
    const st = getWordStatus(e.word, false);
    // Proportional font size scaling by frequency (13.5px -> 23px)
    const ratio = Math.log1p(e.count) / Math.log1p(maxC);
    const sz = (13.5 + ratio * 9.5).toFixed(1);
    return `
      <span class="wm-chip tok st-${st}" data-word="${esc(e.word)}" data-surf="${esc(e.word)}" data-pos="${esc(e.pos || '')}" data-ctx="${esc(e.ctx)}" data-autoign="0">
        <span class="wm-word" style="font-size:${sz}px">${esc(e.word)}</span>
        <span class="wm-cnt">${e.count}</span>
      </span>`;
  }).join('');
}

/* ================= LOCAL ANIME / AUDIO ATTENTION TELEMETRY ================= */
(function initLocalAnimeAttentionTelemetry() {
  if (typeof audio === 'undefined' || !audio) return;
  let lastEpKey = '';
  let lastCueIdx = -1;
  let lastMediaTime = -1;
  const emittedCues = new Set();
  let lastReplayKey = '';
  let lastReplayMs = 0;

  function findCueIdxAt(cues, t) {
    if (typeof liveCueIndexFor === 'function') return liveCueIndexFor(cues, t);
    let idx = -1;
    for (let i = 0; i < cues.length; i++) {
      const st = Number(cues[i].start) || 0;
      const en = (Number(cues[i].end) > st) ? Number(cues[i].end) : (st + 2.5);
      if (t >= st - 0.08 && t <= en + 0.35) idx = i;
      else if (st > t + 0.08) break;
    }
    return idx;
  }

  function emitCueEvent(kind, cue, epKey, mediaId, activePlaying) {
    const pushFn = window['__sangoPushAttention'];
    if (typeof pushFn !== 'function' || !cue) return;
    const wordsFn = window['__sangoAttentionCueWords'];
    const enHiddenFn = window['__sangoEnHidden'];
    const words = typeof wordsFn === 'function' ? wordsFn(cue) : [];
    const sentence = String(cue.text || '').replace(/\s+/g, ' ').trim();
    if (!words.length && !sentence) return;
    const stSec = Number(cue.start) || 0;
    const enSec = (Number(cue.end) > stSec) ? Number(cue.end) : (stSec + 2.5);
    pushFn({
      kind,
      words,
      media_id: mediaId,
      ep_key: epKey,
      active_playing: !!activePlaying,
      tab_visible: document.visibilityState === 'visible',
      en_hidden: typeof enHiddenFn === 'function' ? enHiddenFn(audio) : true,
      hover_ms: 0,
      sentence: sentence.slice(0, 240),
      start_sec: stSec,
      end_sec: enSec,
      ts_ms: Date.now(),
    });
  }

  audio.addEventListener('timeupdate', () => {
    if (!currentTrack || !currentTrack.anime || !currentTrack.ep) return;
    if (!Array.isArray(subCues) || !subCues.length) return;
    const mediaId = String(currentTrack.anime.id || '');
    const epKey = `${mediaId}/${currentTrack.ep.id || ''}`;
    const t = (Number(audio.currentTime) || 0) + (typeof subOffset === 'number' ? subOffset : 0);
    if (epKey !== lastEpKey) {
      lastEpKey = epKey;
      lastCueIdx = -1;
      lastMediaTime = t;
      emittedCues.clear();
      return;
    }
    const idx = findCueIdxAt(subCues, t);
    if (lastCueIdx >= 0 && lastCueIdx < subCues.length && !emittedCues.has(lastCueIdx)) {
      const prevCue = subCues[lastCueIdx];
      const prevStart = Number(prevCue.start) || 0;
      const prevEnd = (Number(prevCue.end) > prevStart) ? Number(prevCue.end) : (prevStart + 2.5);
      const advancedForward = (idx > lastCueIdx) || (t > prevEnd + 0.15 && lastMediaTime >= 0 && (t - lastMediaTime) < 5.0);
      if (advancedForward && !audio.paused && document.visibilityState === 'visible') {
        emittedCues.add(lastCueIdx);
        emitCueEvent('exposure', prevCue, epKey, mediaId, true);
      }
    }
    if (idx >= 0) lastCueIdx = idx;
    lastMediaTime = t;
  }, { passive: true });

  audio.addEventListener('seeked', () => {
    if (!currentTrack || !currentTrack.anime || !currentTrack.ep) return;
    if (!Array.isArray(subCues) || !subCues.length) return;
    const mediaId = String(currentTrack.anime.id || '');
    const epKey = `${mediaId}/${currentTrack.ep.id || ''}`;
    const t = (Number(audio.currentTime) || 0) + (typeof subOffset === 'number' ? subOffset : 0);
    if (epKey === lastEpKey && lastMediaTime > 0 && t < lastMediaTime - 1.2 && (lastMediaTime - t) <= 45) {
      let targetIdx = findCueIdxAt(subCues, t);
      if (targetIdx < 0) {
        for (let i = 0; i < subCues.length; i++) {
          const st = Number(subCues[i].start) || 0;
          if (st >= t - 0.5 && st <= t + 2.0) { targetIdx = i; break; }
        }
      }
      if (targetIdx >= 0 && subCues[targetIdx]) {
        const now = Date.now();
        const rKey = `${epKey}#${targetIdx}`;
        if (rKey !== lastReplayKey || now - lastReplayMs >= 1500) {
          lastReplayKey = rKey;
          lastReplayMs = now;
          emitCueEvent('replay', subCues[targetIdx], epKey, mediaId, !audio.paused);
        }
      }
    }
    lastMediaTime = t;
  }, { passive: true });
})();

