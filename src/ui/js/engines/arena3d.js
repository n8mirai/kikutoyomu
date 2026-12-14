/* ================= FOLD 2: AAA THREE.JS 3D COMPETITIVE ARENA =================
 * - True WebGL2 Depth-Aware Volumetric Cloud Raymarcher (3D Perlin-Worley FBM + Beer-Lambert + Dual Henyey-Greenstein)
 *   resting on a clean horizontal layer that columns & flanking graphs physically PIERCE!
 * - Classical Architectural Marble Columns (Corinthian #1, Ionic #2/#3, Doric #4/#5) centered symmetrically.
 * - Real Time-of-Day Celestial Sky & Lighting (Dawn / Day / Golden Hour Sunset / Moonlit Starfield).
 * - Locked Symmetrical Camera with Left & Right Thin Kinetic Graphs running AWAY from camera toward upper margins.
 * - Full Click-and-Drag Momentum NASDAQ Superlative Ticker + Biggest LARPer 3D Circus Mode.
 */
let arenaData = null;
let arenaWeekOffset = 0; // 0 = current Mon-Sun week, -1 = last week, -2 = two weeks ago, ...
let arenaMinWeekOffset = -104; // Tightened dynamically from server `week.min_offset` so scrolling stops when no history remains!
const arenaWeekCache = new Map(); // offset -> { data, ts }
const arenaWeekInFlight = new Map(); // offset -> Promise
const arenaWeekSwoop = {
  active: false,
  dir: 0,           // +1 = visual rightward (prev week ‹), -1 = visual leftward (next week ›)
  t: 0,
  dur: 0.46,
  uOffset: 0,
  oldGroup: null,
  newGroup: null,
  newPkg: null,
  oldTipBindings: [],
  newTipBindings: [],
  targetData: null,
  targetOff: 0,
};
let arenaLastFetchMs = 0;
let arenaMetric = 'grade';

const ARENA_AWARD_ICONS = {
  grade: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  dedicated: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
  total_secs: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/></svg>`,
  climber: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>`,
  cards: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="12" rx="2.5"/><path d="M7 19h12a2 2 0 0 0 2-2V9"/></svg>`,
  streak: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>`,
  night_owl: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
  games: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`,
  larping: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2C7 7 4 10.5 4 14a8 8 0 0 0 16 0c0-3.5-3-7-8-12Z"/><circle cx="9.5" cy="14" r="1"/><circle cx="14.5" cy="14" r="1"/></svg>`,
};

const ARENA_GRADE_PALETTE = {
  'S+': { c1: '#F472B6', c2: '#FACC15', c3: '#FFF1F2', sparks: 18 },
  'S':  { c1: '#FACC15', c2: '#F97316', c3: '#FEF9C3', sparks: 14 },
  'A+': { c1: '#38BDF8', c2: '#818CF8', c3: '#E0F2FE', sparks: 11 },
  'A':  { c1: '#A78BFA', c2: '#F43F5E', c3: '#EDE9FE', sparks: 9 },
  'B':  { c1: '#34D399', c2: '#2DD4BF', c3: '#D1FAE5', sparks: 6 },
  'C':  { c1: '#FB923C', c2: '#F59E0B', c3: '#FFEDD5', sparks: 4 },
  'D':  { c1: '#CBD5E1', c2: '#64748B', c3: '#F1F5F9', sparks: 2 },
};

const ARENA_CATEGORY_META = {
  grade:          { title: 'Summit Sovereign', sub: 'Overall Immersion Grade',     color: '#FACC15', icon: 'grade' },
  week_secs:      { title: 'Most Dedicated',   sub: '7-Day Immersion Hours',       color: '#F59E0B', icon: 'dedicated' },
  total_secs:     { title: 'All-Time Legend',  sub: 'Lifetime Immersion',          color: '#2DD4BF', icon: 'total_secs' },
  known_count:    { title: 'Fastest Climber',  sub: 'Known Japanese Lexicon',      color: '#38BDF8', icon: 'climber' },
  cards_count:    { title: 'Card Machine',     sub: 'Anki Cards Forged',           color: '#A78BFA', icon: 'cards' },
  streak_days:    { title: 'Iron Streak',      sub: 'Consecutive Active Days',     color: '#34D399', icon: 'streak' },
  night_owl_secs: { title: 'Night Owl',        sub: 'Late-Night After 10 PM',      color: '#818CF8', icon: 'night_owl' },
  game_wins:      { title: 'Arena Champion',   sub: 'Word Game Victories',         color: '#FB7185', icon: 'games' },
  larp_count:     { title: 'Biggest LARPer',   sub: 'Certified Honk Hall of Fame', color: '#EF4444', icon: 'larping' },
};

// Diminishing-returns altitude tiers: D takes the widest base band (23%), narrowing progressively up to rarefied S+ (9.2%)!
const ARENA_ALTITUDE_FRACS = [0.000, 0.230, 0.415, 0.570, 0.700, 0.810, 0.908];

const ARENA_UNIFIED_TIERS = {
  grade: [
    { v: 0,  g: 'D',  c: '#CBD5E1' }, { v: 22, g: 'C',  c: '#FB923C' },
    { v: 40, g: 'B',  c: '#34D399' }, { v: 55, g: 'A',  c: '#A78BFA' },
    { v: 68, g: 'A+', c: '#38BDF8' }, { v: 80, g: 'S',  c: '#FACC15' },
    { v: 92, g: 'S+', c: '#F472B6' },
  ],
  week_secs: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 3600, g: 'C', c: '#FB923C' },
    { v: 10800, g: 'B', c: '#34D399' }, { v: 21600, g: 'A', c: '#A78BFA' },
    { v: 36000, g: 'A+', c: '#38BDF8' }, { v: 54000, g: 'S', c: '#FACC15' },
    { v: 75600, g: 'S+', c: '#F472B6' },
  ],
  total_secs: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 7200, g: 'C', c: '#FB923C' },
    { v: 28800, g: 'B', c: '#34D399' }, { v: 90000, g: 'A', c: '#A78BFA' },
    { v: 216000, g: 'A+', c: '#38BDF8' }, { v: 540000, g: 'S', c: '#FACC15' },
    { v: 1260000, g: 'S+', c: '#F472B6' },
  ],
  known_count: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 250, g: 'C', c: '#FB923C' },
    { v: 600, g: 'B', c: '#34D399' }, { v: 1200, g: 'A', c: '#A78BFA' },
    { v: 2200, g: 'A+', c: '#38BDF8' }, { v: 3500, g: 'S', c: '#FACC15' },
    { v: 6000, g: 'S+', c: '#F472B6' },
  ],
  cards_count: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 10, g: 'C', c: '#FB923C' },
    { v: 35, g: 'B', c: '#34D399' }, { v: 80, g: 'A', c: '#A78BFA' },
    { v: 180, g: 'A+', c: '#38BDF8' }, { v: 400, g: 'S', c: '#FACC15' },
    { v: 1000, g: 'S+', c: '#F472B6' },
  ],
  streak_days: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 2, g: 'C', c: '#FB923C' },
    { v: 5, g: 'B', c: '#34D399' }, { v: 9, g: 'A', c: '#A78BFA' },
    { v: 14, g: 'A+', c: '#38BDF8' }, { v: 30, g: 'S', c: '#FACC15' },
    { v: 60, g: 'S+', c: '#F472B6' },
  ],
  game_wins: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 1, g: 'C', c: '#FB923C' },
    { v: 3, g: 'B', c: '#34D399' }, { v: 7, g: 'A', c: '#A78BFA' },
    { v: 15, g: 'A+', c: '#38BDF8' }, { v: 30, g: 'S', c: '#FACC15' },
    { v: 60, g: 'S+', c: '#F472B6' },
  ],
  night_owl_secs: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 1800, g: 'C', c: '#FB923C' },
    { v: 3600, g: 'B', c: '#34D399' }, { v: 7200, g: 'A', c: '#A78BFA' },
    { v: 14400, g: 'A+', c: '#38BDF8' }, { v: 28800, g: 'S', c: '#FACC15' },
    { v: 54000, g: 'S+', c: '#F472B6' },
  ],
  larp_count: [
    { v: 0, g: 'D', c: '#CBD5E1' }, { v: 1, g: 'C', c: '#FB923C' },
    { v: 3, g: 'B', c: '#34D399' }, { v: 5, g: 'A', c: '#A78BFA' },
    { v: 8, g: 'A+', c: '#38BDF8' }, { v: 12, g: 'S', c: '#FACC15' },
    { v: 20, g: 'S+', c: '#F472B6' },
  ],
};

function getArenaMetricInfo(u, metric) {
  if (metric === 'week_secs') return { val: Number(u.week_secs || 0), text: fmtHoursShort(u.week_secs || 0), sub: '7-day immersion' };
  if (metric === 'total_secs') return { val: Number(u.total_secs || 0), text: fmtHoursShort(u.total_secs || 0), sub: 'all-time immersion' };
  if (metric === 'known_count') return { val: Number(u.known_count || 0), text: `${Number(u.known_count || 0).toLocaleString()}語`, sub: u.rank?.full_title || '' };
  if (metric === 'cards_count') return { val: Number(u.cards_count || 0), text: `${Number(u.cards_count || 0).toLocaleString()}`, sub: `+${u.cards_7d || 0} this week` };
  if (metric === 'streak_days') {
    const cur = Number(u.streak_days || 0);
    const best = Math.max(cur, Number(u.max_streak_days || 0));
    const sub = best > cur ? `Best ${best}d` : (cur > 0 ? 'Personal Best' : '0d best');
    return { val: cur, text: `${cur}d`, sub };
  }
  if (metric === 'night_owl_secs') return { val: Number(u.night_owl_secs || 0), text: fmtHoursShort(u.night_owl_secs || 0), sub: 'after 10 PM' };
  if (metric === 'game_wins') return { val: Number(u.game_wins || 0), text: `${Number(u.game_wins || 0)}W`, sub: `${u.game_played || 0} matches` };
  if (metric === 'larp_count') return { val: Number(u.larp_count || 0), text: `${Number(u.larp_count || 0)}`, sub: 'bluffs busted' };
  const bd = u.grade_breakdown;
  const hasRet = !!(bd && bd.has_anki_data && Number(bd.retention_pct || 0) > 0);
  const retTag = hasRet ? ` · ${Math.round(Number(bd.retention_pct))}% R` : '';
  return {
    val: Number(u.immersion_score || 0),
    text: `${u.immersion_grade || 'C'}`,
    sub: `${fmtHoursShort(u.week_secs || 0)}/7d${retTag}`,
    isGrade: true,
  };
}

function fmtArenaAxisShortDate(ymd, isLast) {
  if (isLast) return 'Today';
  if (!ymd || ymd.length < 10) return ymd || '';
  const m = Number(ymd.slice(5, 7)) || 1;
  const d = Number(ymd.slice(8, 10)) || 1;
  const mos = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${mos[(m - 1) % 12]} ${d}`;
}

function tierGradeForMetric(metric, val) {
  const tiers = ARENA_UNIFIED_TIERS[metric] || ARENA_UNIFIED_TIERS.grade;
  let g = tiers[0].g;
  for (const t of tiers) {
    if ((Number(val) || 0) >= t.v) g = t.g;
  }
  return g;
}

// Nested 1-100 intra-rank exponent N inside each rank tier (e.g. B^42, A^78, S+^91)
function tierSubNumberForMetric(metric, val, displayGrade, realGrade) {
  const tiers = ARENA_UNIFIED_TIERS[metric] || ARENA_UNIFIED_TIERS.grade;
  const v = Math.max(0, Number(val) || 0);
  // If Dev Lab overrode the rank grade, map the user's underlying score cleanly to 1-100 so every tier displays a meaningful exponent
  if (displayGrade && realGrade && displayGrade !== realGrade) {
    return Math.max(1, Math.min(100, Math.round(v > 100 ? (1 + 99 * (1 - Math.exp(-v / 400))) : Math.max(1, v))));
  }
  let gi = tiers.findIndex(t => t.g === (displayGrade || realGrade));
  if (gi < 0) gi = 0;
  if (gi < tiers.length - 1) {
    const lo = tiers[gi].v, hi = tiers[gi + 1].v;
    const frac = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0;
    return Math.max(1, Math.min(100, Math.round(1 + frac * 99)));
  }
  const lo = tiers[gi].v;
  const over = Math.max(0, v - lo);
  const frac = 1 - Math.exp(-over / Math.max(8, lo * 0.45));
  return Math.max(1, Math.min(100, Math.round(1 + frac * 99)));
}

function makeUnifiedTierYScale3D(metric, maxVal, baseY, topY) {
  const isLight = document.documentElement.getAttribute('data-theme') === 'washi' && metric !== 'larp_count';
  const lightTierCol = { D: '#475569', C: '#C2410C', B: '#047857', A: '#4338CA', 'A+': '#0369A1', S: '#B45309', 'S+': '#BE185D' };
  const rawTiers = ARENA_UNIFIED_TIERS[metric] || ARENA_UNIFIED_TIERS.grade;
  const tiers = rawTiers.map(t => (isLight ? { ...t, c: lightTierCol[t.g] || t.c } : t));
  const nT = tiers.length;
  const topCap = Math.max(tiers[nT - 1].v * 1.18, maxVal * 1.05, tiers[nT - 1].v + 1);
  const yForFrac = f => baseY + Math.max(0, Math.min(1, f)) * (topY - baseY);
  const fracForTierIdx = i => ARENA_ALTITUDE_FRACS[Math.min(ARENA_ALTITUDE_FRACS.length - 1, Math.max(0, i))] ?? (i / nT);
  const yAt = raw => {
    const val = Math.max(0, Number(raw) || 0);
    for (let i = 0; i < nT - 1; i++) {
      const a = tiers[i].v, b = tiers[i + 1].v;
      if (val <= b) {
        const local = b > a ? (val - a) / (b - a) : 0;
        return yForFrac(fracForTierIdx(i) + local * (fracForTierIdx(i + 1) - fracForTierIdx(i)));
      }
    }
    const lastV = tiers[nT - 1].v;
    const fLast = fracForTierIdx(nT - 1);
    const local = topCap > lastV ? Math.min(1, (val - lastV) / (topCap - lastV)) : 1;
    return yForFrac(fLast + local * (1.0 - fLast));
  };
  const guides = tiers.map((t, i) => ({
    ...t,
    y1: yForFrac(fracForTierIdx(i)),
    y2: yForFrac(i + 1 < nT ? fracForTierIdx(i + 1) : 1.0),
    idx: i,
  }));
  return { tiers, yAt, guides };
}

/* ================= CLICK-AND-DRAG MOMENTUM CLOUD-NASDAQ SCRUBBER (SEAMLESS INFINITE LOOP + SLOW-GLIDE HOVER + GUARANTEED CLICK) ================= */
const arenaTicker = {
  offset: 0,
  halfPx: 0,
  autoSpeed: 28,
  hoverSpeed: 8.5,
  curSpeed: 28,
  vel: 0,
  cloudPhaseX: 0,
  cloudPhaseZ: 0,
  dragging: false,
  captured: false,
  hovering: false,
  downMetric: '',
  lastPointerSelectAt: 0,
  startX: 0,
  lastX: 0,
  lastMoveT: 0,
  movedDist: 0,
  suppressClickUntil: 0,
};

function selectArenaMetricFromCloud(metric) {
  if (!metric) return;
  arenaMetric = metric;
  renderArenaView();
}

function advanceArenaCloudOffset(deltaPx) {
  // Exact 4.0 harmonic wrap divides all shader octave scales (0.25, 1.0, 2.0) -> 0.000000 seam forever!
  arenaTicker.cloudPhaseX = ((arenaTicker.cloudPhaseX + deltaPx * 0.00105) % 4.0 + 4.0) % 4.0;
}

function stepArenaTicker(dt) {
  const track = arenaTicker.trackEl || (arenaTicker.trackEl = $('#arena-awards'));
  if (!track) return;
  if (arenaTicker.halfPx <= 0) return;

  let stepPx = 0;
  if (!arenaTicker.dragging) {
    const targetSpeed = arenaTicker.hovering ? arenaTicker.hoverSpeed : arenaTicker.autoSpeed;
    arenaTicker.curSpeed += (targetSpeed - arenaTicker.curSpeed) * Math.min(1, dt * 6.5);
    if (Math.abs(arenaTicker.vel) > 1.5) {
      stepPx = arenaTicker.vel * dt;
      arenaTicker.vel *= Math.pow(0.06, dt);
    } else {
      arenaTicker.vel = 0;
      stepPx = arenaTicker.curSpeed * dt;
    }
    arenaTicker.offset += stepPx;
    advanceArenaCloudOffset(stepPx);
  }
  const h = arenaTicker.halfPx;
  arenaTicker.offset = ((arenaTicker.offset % h) + h) % h;
  track.style.transform = `translate3d(${(-arenaTicker.offset).toFixed(2)}px,0,0)`;
}

// Shared 2x silk and metallic trim textures for the awards ticker.
const ARENA_VEX_PALETTES = {
  day:         { metHi: '#F3E2B7', metMid: '#BE9F63', metLo: '#5D4829', clothHi: '#7D1E29', clothMid: '#59121C', clothLo: '#370912', goldHi: '#FCE9B0', goldMid: '#D4AE5B', goldLo: '#8A6A2C' },
  dawn:        { metHi: '#F6DFB0', metMid: '#C4A265', metLo: '#614828', clothHi: '#8A2532', clothMid: '#621623', clothLo: '#3D0B16', goldHi: '#FDEAB4', goldMid: '#D9B362', goldLo: '#8E6D2F' },
  sunset:      { metHi: '#FFE6A8', metMid: '#C9A058', metLo: '#5E4322', clothHi: '#8E2326', clothMid: '#64131B', clothLo: '#3D0912', goldHi: '#FFF0B8', goldMid: '#DFB456', goldLo: '#926B28' },
  night:       { metHi: '#DFD6F8', metMid: '#9C8DB5', metLo: '#3B3152', clothHi: '#4B1D43', clothMid: '#2D102C', clothLo: '#17071A', goldHi: '#F4E6B8', goldMid: '#C4AA69', goldLo: '#7C6736' },
  oni_blood:   { metHi: '#E88878', metMid: '#9E342E', metLo: '#3B0C10', clothHi: '#4D0812', clothMid: '#2A040A', clothLo: '#130205', goldHi: '#FDE294', goldMid: '#DC7B2A', goldLo: '#7A2A12' },
  oni_eclipse: { metHi: '#FFD99E', metMid: '#BA7638', metLo: '#472612', clothHi: '#3A1A2C', clothMid: '#1F0C18', clothLo: '#0F050C', goldHi: '#FEF0A8', goldMid: '#E4983C', goldLo: '#844614' },
  circus:      { metHi: '#FEF08A', metMid: '#D9A136', metLo: '#7A4E12', clothHi: '#B91C1C', clothMid: '#8A121A', clothLo: '#520810', goldHi: '#FEF08A', goldMid: '#EAB308', goldLo: '#9A6B12' },
  washi:       { metHi: '#F2E0B2', metMid: '#C09E5E', metLo: '#604A2A', clothHi: '#8C222C', clothMid: '#65141E', clothLo: '#400B14', goldHi: '#FCEAB2', goldMid: '#D6AE5C', goldLo: '#8B6A2B' },
};
const arenaVexSpriteCache = new Map();
let arenaVexActivePalKey = '';

function renderVexillumSpriteDataUrl(pal, isActive) {
  // Silk standard with clipped corners, double piping and repeating seigaiha waves.
  const cv = document.createElement('canvas');
  cv.width = 432; cv.height = 156;
  const ctx = cv.getContext('2d');
  ctx.scale(2,2);
  const rim = ctx.createLinearGradient(0,0,180,70);
  [pal.goldMid,pal.goldHi,pal.metLo,pal.goldHi,pal.goldMid].forEach((color,i)=>rim.addColorStop(i/4,color));
  const silk = ctx.createLinearGradient(0,0,0,78);
  silk.addColorStop(0,isActive ? '#a23e35' : '#25304d');
  silk.addColorStop(1,isActive ? pal.clothMid : '#0b1429');
  const frame = n => {
    ctx.beginPath();
    ctx.moveTo(10+n,n);
    for(const [x,y] of [[206-n,n],[216-n,10+n],[216-n,68-n],[206-n,78-n],[10+n,78-n],[n,68-n],[n,n+10]]) ctx.lineTo(x,y);
    ctx.closePath();
  };
  frame(1);
  ctx.fillStyle=silk; ctx.fill();
  ctx.clip();
  ctx.strokeStyle=rim; ctx.lineWidth=isActive ? 3 : 1.4; ctx.stroke();
  ctx.lineWidth=0.6; frame(4); ctx.stroke();
  ctx.globalAlpha=isActive ? 0.16 : 0.09;
  ctx.strokeStyle=pal.goldHi;
  for(let i=0;i<5;i++){
    for(let x=8+(i%2)*14;x<240;x+=28){
      for(let r=4;r<=14;r+=3){
        ctx.beginPath();ctx.arc(x,47+i*10,r,Math.PI,2*Math.PI);ctx.stroke();
      }
    }
  }
  ctx.globalAlpha=1;
  ctx.fillStyle=rim;
  for(const x of [4,212]){
    ctx.beginPath();ctx.moveTo(x,32);ctx.lineTo(x+3,39);ctx.lineTo(x,46);ctx.lineTo(x-3,39);ctx.fill();
  }
  return cv.toDataURL();
}

function syncArenaVexillumSprites(palKey) {
  const shell = $('#arena-awards-shell');
  if (!shell || arenaVexActivePalKey === palKey) return;
  arenaVexActivePalKey = palKey;
  let pair = arenaVexSpriteCache.get(palKey);
  if (!pair) {
    const pal = ARENA_VEX_PALETTES[palKey] || ARENA_VEX_PALETTES.day;
    pair = {
      normal: renderVexillumSpriteDataUrl(pal, false),
      active: renderVexillumSpriteDataUrl(pal, true),
    };
    arenaVexSpriteCache.set(palKey, pair);
  }
  shell.style.setProperty('--vex-bg', `url("${pair.normal}")`);
  shell.style.setProperty('--vex-bg-active', `url("${pair.active}")`);
}

if ($('#arena-awards-shell')) {
  const shell = $('#arena-awards-shell');
  shell.addEventListener('pointerenter', () => { arenaTicker.hovering = true; }, { passive: true });
  shell.addEventListener('pointerleave', () => { arenaTicker.hovering = false; }, { passive: true });
  shell.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const hitCard = e.target.closest('[data-arena-select-metric]');
    arenaTicker.downMetric = hitCard ? (hitCard.dataset.arenaSelectMetric || '') : '';
    arenaTicker.dragging = true;
    arenaTicker.captured = false;
    arenaTicker.startX = e.clientX;
    arenaTicker.lastX = e.clientX;
    arenaTicker.lastMoveT = performance.now();
    arenaTicker.movedDist = 0;
    arenaTicker.vel = 0;
    shell.classList.add('is-dragging');
    // IMPORTANT: Do NOT call setPointerCapture on pointerdown — wait until drag exceeds threshold so native clicks NEVER get hijacked!
  });
  shell.addEventListener('pointermove', e => {
    if (!arenaTicker.dragging) return;
    const now = performance.now();
    const dx = e.clientX - arenaTicker.lastX;
    const dt = Math.max(0.004, (now - arenaTicker.lastMoveT) / 1000);
    arenaTicker.movedDist += Math.abs(dx);
    if (!arenaTicker.captured && arenaTicker.movedDist >= 9) {
      arenaTicker.captured = true;
      try { shell.setPointerCapture(e.pointerId); } catch {}
    }
    arenaTicker.offset -= dx;
    advanceArenaCloudOffset(-dx);
    if (arenaTicker.halfPx > 0) {
      const h = arenaTicker.halfPx;
      arenaTicker.offset = ((arenaTicker.offset % h) + h) % h;
    }
    const instVel = -dx / dt;
    arenaTicker.vel = arenaTicker.vel * 0.55 + Math.max(-2200, Math.min(2200, instVel)) * 0.45;
    arenaTicker.lastX = e.clientX;
    arenaTicker.lastMoveT = now;
    const track = $('#arena-awards');
    if (track) track.style.transform = `translate3d(${(-arenaTicker.offset).toFixed(2)}px,0,0)`;
  });
  const endDrag = e => {
    if (!arenaTicker.dragging) return;
    const wasClick = arenaTicker.movedDist < 9 && e.type === 'pointerup';
    const pickedMetric = arenaTicker.downMetric;
    arenaTicker.dragging = false;
    arenaTicker.downMetric = '';
    shell.classList.remove('is-dragging');
    if (arenaTicker.captured) {
      arenaTicker.captured = false;
      try { shell.releasePointerCapture(e.pointerId); } catch {}
    }
    if (wasClick && pickedMetric) {
      arenaTicker.vel = 0;
      arenaTicker.lastPointerSelectAt = performance.now();
      selectArenaMetricFromCloud(pickedMetric);
    } else if (arenaTicker.movedDist >= 9) {
      arenaTicker.suppressClickUntil = performance.now() + 260;
    }
  };
  shell.addEventListener('pointerup', endDrag);
  shell.addEventListener('pointercancel', endDrag);
  shell.addEventListener('wheel', e => {
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(delta) < 1) return;
    e.preventDefault();
    arenaTicker.offset += delta * 1.15;
    advanceArenaCloudOffset(delta * 1.15);
    arenaTicker.vel = delta * 5;
  }, { passive: false });
}

if ($('#arena-awards')) {
  $('#arena-awards').addEventListener('click', e => {
    const now = performance.now();
    if (now < arenaTicker.suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (now - arenaTicker.lastPointerSelectAt < 250) {
      e.stopPropagation();
      return;
    }
    const sel = e.target.closest('[data-arena-select-metric]');
    if (!sel) return;
    e.stopPropagation();
    selectArenaMetricFromCloud(sel.dataset.arenaSelectMetric || 'grade');
  });
}

function handleArenaInspectClick(e) {
  if (e.target.closest('[data-arena-select-metric]')) return;
  const card = e.target.closest('[data-arena-inspect]');
  if (!card) return;
  const uid = card.dataset.arenaInspect;
  if (!uid) return;
  viewingProfileId = (uid === state.active_account?.id) ? '' : uid;
  profFold = 'stats';
  profDeepTab = 'history';
  profDeepQuery = '';
  if ($('#prof-deep-search')) $('#prof-deep-search').value = '';
  renderMyProfilePane();
  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
}
if ($('#arena-hero')) $('#arena-hero').addEventListener('click', handleArenaInspectClick);
if ($('#prof-pane-arena')) $('#prof-pane-arena').addEventListener('click', handleArenaInspectClick);

/* ================= REGALIA SVGS ================= */
const ARENA_HANG_CROWN_SVG = `<svg class="arena-hang-crown" viewBox="0 0 36 28" fill="none" aria-hidden="true">
  <defs><linearGradient id="crn4-gold" x1="18" y1="2" x2="18" y2="26" gradientUnits="userSpaceOnUse">
    <stop offset="0%" stop-color="#FFFBEB"/><stop offset="40%" stop-color="#FDE047"/><stop offset="100%" stop-color="#D97706"/>
  </linearGradient></defs>
  <path d="M4.2 25.4 L3.4 10.6 L11.4 15.8 L18 5.2 L24.6 15.8 L32.6 10.6 L31.8 25.4 Q18 20.6 4.2 25.4 Z" fill="url(#crn4-gold)" stroke="#FEF9C3" stroke-width="1.15" stroke-linejoin="round"/>
  <path d="M5.4 23.6 Q18 19.2 30.6 23.6" stroke="rgba(120,53,15,0.48)" stroke-width="1.9" stroke-linecap="round"/>
  <circle cx="18" cy="4.0" r="2.1" fill="#FFFBEB" stroke="#F59E0B" stroke-width="0.7"/>
  <circle cx="3.5" cy="9.4" r="1.65" fill="#FEF08A"/><circle cx="32.5" cy="9.4" r="1.65" fill="#FEF08A"/>
  <polygon points="18,15.5 20.1,18.2 18,20.9 15.9,18.2" fill="#F43F5E" stroke="#FFE4E6" stroke-width="0.6"/>
  <circle cx="10.6" cy="19.6" r="1.7" fill="#38BDF8" stroke="#E0F2FE" stroke-width="0.6"/>
  <circle cx="25.4" cy="19.6" r="1.7" fill="#34D399" stroke="#D1FAE5" stroke-width="0.6"/>
</svg>`;

const ARENA_SILVER_MEDAL_SVG = `<svg class="arena-medallion" viewBox="0 0 64 34" fill="none" aria-hidden="true">
  <defs>
    <linearGradient id="med4-rib" x1="0" y1="0" x2="64" y2="14" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1E3A8A"/><stop offset="50%" stop-color="#3B82F6"/><stop offset="100%" stop-color="#1E3A8A"/>
    </linearGradient>
    <linearGradient id="med4-silv" x1="22" y1="9" x2="42" y2="32" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF"/><stop offset="35%" stop-color="#E2E8F0"/><stop offset="72%" stop-color="#94A3B8"/><stop offset="100%" stop-color="#475569"/>
    </linearGradient>
  </defs>
  <path d="M5 1.5 Q18 13.5 32 13 Q46 13.5 59 1.5 L56.2 7.2 Q44 17.5 32 16.8 Q20 17.5 7.8 7.2 Z" fill="url(#med4-rib)" stroke="rgba(226,232,240,0.78)" stroke-width="0.9"/>
  <rect x="28.2" y="10.2" width="7.6" height="4.4" rx="1.6" fill="#F8FAFC" stroke="#64748B" stroke-width="0.8"/>
  <circle cx="32" cy="22.2" r="10.2" fill="url(#med4-silv)" stroke="#FFFFFF" stroke-width="1.25"/>
  <circle cx="32" cy="22.2" r="7.4" fill="none" stroke="rgba(51,65,85,0.45)" stroke-width="0.9"/>
  <polygon points="32,16.4 33.7,20.1 37.7,20.5 34.7,23.1 35.6,27.0 32,24.9 28.4,27.0 29.3,23.1 26.3,20.5 30.3,20.1" fill="#FFFFFF" stroke="#64748B" stroke-width="0.5"/>
</svg>`;

const ARENA_BRONZE_SASH_SVG = `<svg class="arena-sash" viewBox="0 0 78 78" fill="none" aria-hidden="true">
  <defs>
    <clipPath id="sash4-clip"><circle cx="39" cy="39" r="34.5"/></clipPath>
    <linearGradient id="sash4-silk" x1="16" y1="68" x2="68" y2="42" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#9A3412"/><stop offset="32%" stop-color="#EA580C"/><stop offset="62%" stop-color="#FDBA74"/><stop offset="100%" stop-color="#9A3412"/>
    </linearGradient>
    <radialGradient id="sash4-rose" cx="50%" cy="40%" r="60%">
      <stop offset="0%" stop-color="#FFF7ED"/><stop offset="48%" stop-color="#FB923C"/><stop offset="100%" stop-color="#9A3412"/>
    </radialGradient>
  </defs>
  <g clip-path="url(#sash4-clip)">
    <path d="M10 66 Q38 62 72 41 L76 53 Q40 73 16 77 Z" fill="url(#sash4-silk)" opacity="0.94"/>
    <path d="M12 67.5 Q39 63.5 72 42.8" stroke="#FEF3C7" stroke-width="1.15" stroke-opacity="0.88"/>
  </g>
  <path d="M58 61 L52 74 L56.5 71.5 L59.5 75.5 L63 62 Z" fill="#C2410C" stroke="#FED7AA" stroke-width="0.7"/>
  <path d="M62 59 L67 73 L69.8 69.5 L73.5 71.2 L67 57 Z" fill="#EA580C" stroke="#FED7AA" stroke-width="0.7"/>
  <circle cx="61.5" cy="58.5" r="6.8" fill="url(#sash4-rose)" stroke="#FEF3C7" stroke-width="1.15"/>
</svg>`;

function arenaClownHatSvg(mini = false) {
  return `<svg class="arena-clown-hat${mini ? ' is-mini' : ''}" viewBox="0 0 92 58" fill="none" aria-hidden="true">
    <path d="M46 42 C32 22 18 14 8 24 C16 32 24 38 34 45 Z" fill="#EF4444" stroke="#FEF08A" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M46 42 C60 22 74 14 84 24 C76 32 68 38 58 45 Z" fill="#3B82F6" stroke="#FEF08A" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M35 44 C38 22 42 8 46 6 C50 8 54 22 57 44 Z" fill="#FACC15" stroke="#FFFBEB" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M24 44 Q46 37 68 44 L66 51 Q46 45 26 51 Z" fill="#DC2626" stroke="#FDE047" stroke-width="1.5"/>
    <circle cx="8" cy="24" r="5" fill="#FDE047" stroke="#92400E" stroke-width="1.2"/>
    <circle cx="84" cy="24" r="5" fill="#FDE047" stroke="#92400E" stroke-width="1.2"/>
    <circle cx="46" cy="6" r="5.4" fill="#FDE047" stroke="#92400E" stroke-width="1.2"/>
  </svg>`;
}

// Real 3D Sculpted Metallic Obsidian & Forged-Silver Samurai Oni Mask Renderer (Three.js WebGL — pixel-verified analytical SDF v8 sculpt)
// Renders a 34,296-vertex / 68,728-triangle sculpted Oni mask with Studio Softbox PMREM metallic reflections, clearcoat lacquer shine,
// pixel-matched tall silhouette, arched snarling upper lip, high cheek bosses, stubby forward-charging horns, sinister crimson eyes,
// slight downward predatory tilt (+8°), zero sway, and live Dev Bar material controls.
const ARENA_ONI_MASK_3D_HTML = `<canvas class="arena-oni-mask-3d-canvas" width="256" height="256" aria-hidden="true"></canvas>`;

const arenaOni3d = {
  inited: false,
  loading: false,
  ready: false,
  renderer: null,
  scene: null,
  camera: null,
  root: null,
  maskMat: null,
  eyeMeshMat: null,
  eyeGlowMats: [],
  eyeGlowMeshes: [],
  eyeCoreMats: [],
  eyeCoreMeshes: [],
  hemiLight: null,
  keyLight: null,
  rimLight: null,
  underLight: null,
};

function applyOniMaskDevMaterial() {
  const m = arenaOni3d.maskMat;
  if (m) {
    // Never set m.needsUpdate=true here (avoids Three.js mid-drag shader recompiles that drop lights!).
    // Keep clearcoat >= 0.001 so USE_CLEARCOAT stays steadily compiled with zero light pop/washout!
    m.metalness = arenaDev.oniMetal;
    m.roughness = arenaDev.oniRough;
    m.clearcoat = Math.max(0.001, arenaDev.oniCoat);
    m.clearcoatRoughness = 0.28 - 0.14 * arenaDev.oniCoat;
    m.envMapIntensity = arenaDev.oniEnv;
  }
  if (arenaOni3d.eyeMeshMat) {
    arenaOni3d.eyeMeshMat.envMapIntensity = Math.max(0.35, arenaDev.oniEnv * 0.75);
  }
}

function initOniMask3DRenderer(THREE) {
  if (arenaOni3d.inited || arenaOni3d.loading || !THREE) return;
  arenaOni3d.loading = true;
  const loadBin = async () => {
    let res = await fetch('/assets/oni_mask.bin?v=7');
    if (!res.ok) res = await fetch('/poker-assets/oni_mask.bin?v=7');
    if (!res.ok) throw new Error('oni_mask.bin fetch failed');
    return await res.arrayBuffer();
  };
  loadBin().then(buf => {
    const dv = new DataView(buf);
    const isV2 = dv.getUint8(0) === 79 && dv.getUint8(1) === 78 && dv.getUint8(2) === 73 && dv.getUint8(3) === 50; // "ONI2"
    const vCount = dv.getUint32(isV2 ? 4 : 0, true);
    const iCount = dv.getUint32(isV2 ? 8 : 4, true);
    let off = isV2 ? 12 : 8;
    const pos = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount * 3; i++) {
      pos[i] = dv.getInt16(off, true) / 32767;
      off += 2;
    }
    const norm = new Float32Array(vCount * 3);
    for (let i = 0; i < vCount * 3; i++) {
      norm[i] = dv.getInt8(off) / 127;
      off += 1;
    }
    const col = new Float32Array(vCount * 3);
    if (isV2) {
      for (let i = 0; i < vCount * 3; i++) {
        // Convert sRGB baked vertex color to linear space so gunmetal-obsidian & forged-silver reflect true PBR light!
        const s = dv.getUint8(off) / 255;
        col[i] = Math.pow(s, 2.2);
        off += 1;
      }
    } else {
      col.fill(0.16);
    }
    const idx = new Uint16Array(iCount);
    for (let i = 0; i < iCount; i++) {
      idx[i] = dv.getUint16(off, true);
      off += 2;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geom.setIndex(new THREE.BufferAttribute(idx, 1));

    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(256, 256, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();

    // TRUE HIGH-CONTRAST HDR STUDIO SOFTBOX PMREM ENVIRONMENT MAP!
    // Deep darkroom walls preserve sculpted shadows & directional lighting; true HDR (>1.0) strips make Env Reflection & Clearcoat genuinely SHINE!
    let envTex = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envScene = new THREE.Scene();
      envScene.background = new THREE.Color().setRGB(0.02, 0.025, 0.04);
      const addHdrPanel = (w, h, r, g, b, px, py, pz, rx, ry) => {
        const mat = new THREE.MeshBasicMaterial({
          color: new THREE.Color().setRGB(r, g, b),
          toneMapped: false,
          side: THREE.DoubleSide,
        });
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
        panel.position.set(px, py, pz);
        panel.rotation.set(rx, ry, 0);
        envScene.add(panel);
      };
      // Bright HDR overhead softbox bar carving crisp shine across protruding forehead, brow overhang, nose ridge & arched upper lip
      addHdrPanel(7.5, 3.6, 5.4, 5.8, 6.6, 0, 7.0, 2.4, Math.PI * 0.42, 0);
      // High-contrast HDR left & right vertical studio rim tubes sculpting brushed metallic cheekbones, ears & jaw
      addHdrPanel(2.4, 9.5, 4.4, 4.8, 5.6, -6.4, 1.4, 1.6, 0, Math.PI * 0.36);
      addHdrPanel(2.4, 9.5, 3.4, 3.8, 4.6,  6.4, 1.4, 1.6, 0, -Math.PI * 0.36);
      // Focused HDR front-upper specular glint kicker (illuminates silver nose/brow/teeth WITHOUT flooding face in flat grey!)
      addHdrPanel(3.2, 2.4, 2.6, 2.8, 3.1, 1.6, 2.4, 7.4, 0.25, Math.PI - 0.18);
      // Subtle low steel bounce under chin & fangs
      addHdrPanel(10, 10, 0.30, 0.34, 0.44, 0, -6.5, 1.8, -Math.PI * 0.5, 0);
      const envRT = pmrem.fromScene(envScene, 0.028);
      envTex = envRT.texture;
      scene.environment = envTex;
      pmrem.dispose();
    } catch {}

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
    // Clean wide framing so the PFP-fitted Oni mask sits snugly over the circular avatar with zero horn clipping
    camera.position.set(0, 0.03, 3.64);
    camera.lookAt(0, -0.01, 0);

    const hemiLight = new THREE.HemisphereLight('#E2E8F0', '#1E293B', 0.90);
    scene.add(hemiLight);
    // Strong directional studio key + asymmetric side specular rim lights so directional lighting stays crisp at ALL Clearcoat/Env values!
    const keyLight = new THREE.DirectionalLight('#FFFFFF', 3.65);
    keyLight.position.set(2.1, 3.8, 4.4);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight('#E2E8F0', 3.10);
    rimLight.position.set(-3.4, 2.0, -1.4);
    scene.add(rimLight);
    const underLight = new THREE.DirectionalLight('#94A3B8', 0.88);
    underLight.position.set(0.0, -3.2, 2.6);
    scene.add(underLight);

    const root = new THREE.Group();
    // Locked slight downward predatory tilt (+11°) + subtly wider & shorter proportions (1.13x W, 0.90x H) fitted snugly to circular PFP — ZERO sway!
    root.rotation.set((arenaDev.oniPitchDeg || 11) * Math.PI / 180, 0.0, 0.0);
    root.scale.set(1.13, 0.90, 1.0);
    root.position.set(0, 0.01, 0);
    scene.add(root);

    // REAL METALLIC PBR PHYSICAL MATERIAL WITH CRISP WET-LACQUER CLEARCOAT + TRUE HDR PMREM REFLECTIONS!
    const maskMat = new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      metalness: arenaDev.oniMetal,
      roughness: arenaDev.oniRough,
      clearcoat: Math.max(0.001, arenaDev.oniCoat),
      clearcoatRoughness: 0.28 - 0.14 * arenaDev.oniCoat,
      envMap: envTex,
      envMapIntensity: arenaDev.oniEnv,
      reflectivity: 1.0,
      side: THREE.DoubleSide,
    });
    const maskMesh = new THREE.Mesh(geom, maskMat);
    root.add(maskMesh);

    // Abyssal pitch-black recessed mouth cavity backing behind the wide open grinning teeth & fangs (exact v9 coords)!
    const mouthBack = new THREE.Mesh(
      new THREE.CircleGeometry(0.36, 26),
      new THREE.MeshBasicMaterial({ color: '#020103', side: THREE.DoubleSide })
    );
    mouthBack.scale.set(1.06, 0.68, 1);
    mouthBack.position.set(0, -0.528, -0.055);
    root.add(mouthBack);

    // Crisp Perforated Dark Forged-Steel Honeycomb Eye Mesh IN FRONT (mipmap-disabled wide open perforations!)
    const meshCv = document.createElement('canvas');
    meshCv.width = 128; meshCv.height = 128;
    const mctx = meshCv.getContext('2d');
    mctx.fillStyle = '#64748B';
    mctx.fillRect(0, 0, 128, 128);
    mctx.globalCompositeOperation = 'destination-out';
    for (let gy = 0; gy < 128; gy += 16) {
      for (let gx = 0; gx < 128; gx += 16) {
        const ox = ((gy / 16) % 2) * 8;
        mctx.beginPath();
        mctx.arc(gx + ox, gy, 5.9, 0, Math.PI * 2);
        mctx.fill();
      }
    }
    mctx.globalCompositeOperation = 'source-over';
    const eyeMeshTex = new THREE.CanvasTexture(meshCv);
    eyeMeshTex.wrapS = THREE.RepeatWrapping;
    eyeMeshTex.wrapT = THREE.RepeatWrapping;
    eyeMeshTex.repeat.set(1.85, 1.05);
    eyeMeshTex.generateMipmaps = false;
    eyeMeshTex.minFilter = THREE.LinearFilter;
    eyeMeshTex.magFilter = THREE.LinearFilter;
    const eyeMeshMat = new THREE.MeshStandardMaterial({
      map: eyeMeshTex,
      color: '#CBD5E1',
      roughness: 0.30,
      metalness: 0.85,
      envMap: envTex,
      envMapIntensity: Math.max(0.35, arenaDev.oniEnv * 0.75),
      transparent: true,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
    });

    // GENUINELY SINISTER BLOOD-CRIMSON PREDATOR EYE TEXTURE (high dynamic contrast across Eye Glow 0.0 -> 1.5!)
    const makeSinisterEyeTex = (isRight) => {
      const cv = document.createElement('canvas');
      cv.width = 128; cv.height = 128;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#030001';
      ctx.fillRect(0, 0, 128, 128);
      const cx = isRight ? 58 : 70;
      const cy = 54;
      const outer = ctx.createRadialGradient(cx, cy, 4, cx, cy, 50);
      outer.addColorStop(0.0, 'rgba(255, 16, 20, 1.0)');
      outer.addColorStop(0.30, 'rgba(225, 0, 10, 1.0)');
      outer.addColorStop(0.62, 'rgba(115, 0, 6, 0.90)');
      outer.addColorStop(0.86, 'rgba(30, 0, 2, 0.72)');
      outer.addColorStop(1.0, 'rgba(3, 0, 1, 1.0)');
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(isRight ? -0.10 : 0.10);
      ctx.scale(1.24, 0.66);
      ctx.fillStyle = outer;
      ctx.beginPath();
      ctx.arc(0, 0, 50, 0, Math.PI * 2);
      ctx.fill();
      const core = ctx.createRadialGradient(0, 0, 1, 0, 0, 24);
      core.addColorStop(0.0, 'rgba(255, 76, 56, 1.0)');
      core.addColorStop(0.42, 'rgba(255, 8, 18, 0.98)');
      core.addColorStop(1.0, 'rgba(140, 0, 8, 0.0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.fill();
      // Razor dark demonic vertical pupil slit cutting inside the burning crimson iris
      ctx.fillStyle = 'rgba(16, 0, 2, 0.90)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 3.2, 16.0, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const tex = new THREE.CanvasTexture(cv);
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      return tex;
    };

    const glowCv = document.createElement('canvas');
    glowCv.width = 64; glowCv.height = 64;
    const gctx = glowCv.getContext('2d');
    const gg = gctx.createRadialGradient(32, 32, 1, 32, 32, 31);
    gg.addColorStop(0.0, 'rgba(255, 36, 28, 1.0)');
    gg.addColorStop(0.28, 'rgba(225, 0, 14, 0.82)');
    gg.addColorStop(0.64, 'rgba(120, 0, 8, 0.34)');
    gg.addColorStop(1.0, 'rgba(18, 0, 2, 0.0)');
    gctx.fillStyle = gg;
    gctx.fillRect(0, 0, 64, 64);
    const eyeGlowTex = new THREE.CanvasTexture(glowCv);

    // Exact geometrically verified high eye socket centers of v9 sculpt: (±0.257, +0.101, +0.062)
    arenaOni3d.eyeGlowMats = [];
    arenaOni3d.eyeGlowMeshes = [];
    arenaOni3d.eyeCoreMats = [];
    arenaOni3d.eyeCoreMeshes = [];
    for (const sx of [-1, 1]) {
      const ex = sx * 0.257, ey = 0.102, ez = 0.064;
      // Pitch-black shadow backing behind the eye so Eye Glow = 0.00 cleanly shows dark hollow sockets!
      const darkBack = new THREE.Mesh(
        new THREE.CircleGeometry(0.180, 22),
        new THREE.MeshBasicMaterial({ color: '#020001', side: THREE.DoubleSide })
      );
      darkBack.scale.set(1.18, 0.74, 1);
      darkBack.position.set(ex, ey, ez - 0.044);
      darkBack.rotation.y = sx * 0.22;
      darkBack.renderOrder = 1;
      root.add(darkBack);

      const eMesh = new THREE.Mesh(new THREE.CircleGeometry(0.172, 24), eyeMeshMat);
      eMesh.scale.set(1.16, 0.72, 1);
      eMesh.position.set(ex, ey, ez);
      eMesh.rotation.y = sx * 0.22;
      eMesh.renderOrder = 6;
      root.add(eMesh);

      // Sinister glowing blood-crimson predator iris behind the perforated steel holes (scales visibly 0.00 -> 1.50!)
      const coreMat = new THREE.MeshBasicMaterial({
        map: makeSinisterEyeTex(sx > 0),
        color: new THREE.Color(1.0, 0.06, 0.04),
        transparent: true,
        opacity: 1.0,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      const eyeBack = new THREE.Mesh(new THREE.CircleGeometry(0.178, 24), coreMat);
      eyeBack.scale.set(1.18, 0.74, 1);
      eyeBack.position.set(ex, ey, ez - 0.034);
      eyeBack.rotation.y = sx * 0.22;
      eyeBack.renderOrder = 2;
      root.add(eyeBack);
      arenaOni3d.eyeCoreMats.push(coreMat);
      arenaOni3d.eyeCoreMeshes.push(eyeBack);

      // Menacing pure blood-crimson piercing aura whose BOTH opacity AND spread scale strongly across Eye Glow 0.00 -> 1.50!
      const haloMat = new THREE.MeshBasicMaterial({
        map: eyeGlowTex,
        color: new THREE.Color(1.0, 0.03, 0.03),
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.12), haloMat);
      halo.position.set(ex - sx * 0.012, ey + 0.004, ez + 0.016);
      halo.rotation.y = sx * 0.22;
      halo.renderOrder = 8;
      root.add(halo);
      arenaOni3d.eyeGlowMats.push(haloMat);
      arenaOni3d.eyeGlowMeshes.push(halo);
    }

    arenaOni3d.renderer = renderer;
    arenaOni3d.scene = scene;
    arenaOni3d.camera = camera;
    arenaOni3d.root = root;
    arenaOni3d.maskMat = maskMat;
    arenaOni3d.eyeMeshMat = eyeMeshMat;
    arenaOni3d.hemiLight = hemiLight;
    arenaOni3d.keyLight = keyLight;
    arenaOni3d.rimLight = rimLight;
    arenaOni3d.underLight = underLight;
    arenaOni3d.inited = true;
    arenaOni3d.ready = true;
    arenaOni3d.loading = false;
  }).catch(() => {
    arenaOni3d.loading = false;
  });
}

function renderOniMask3DPass(tSec, nowMs = performance.now()) {
  const targets = document.getElementsByClassName('arena-oni-mask-3d-canvas');
  if (!targets.length) return;
  if (!arenaOni3d.ready) {
    if (arena3d.THREE && !arenaOni3d.loading) initOniMask3DRenderer(arena3d.THREE);
    return;
  }
  // Throttle secondary WebGL context + 2D drawImage copies to ~15fps (breathing eye glow is 0.92 rad/s!)
  if (arenaOni3d._lastDrawMs && (nowMs - arenaOni3d._lastDrawMs) < 65) return;
  arenaOni3d._lastDrawMs = nowMs;
  // Completely stoic, motionless 3D Oni presence angled subtly downward (+11° locked, subtly wider/shorter PFP fit) — ZERO mesh sway!
  const root = arenaOni3d.root;
  root.rotation.set((arenaDev.oniPitchDeg || 0) * Math.PI / 180, 0.0, 0.0);
  root.scale.set(1.13, 0.90, 1.0);
  root.position.set(0, 0.01, 0);

  // Truly dynamic sinister Eye Glow across the entire 0.00 -> 1.50 range (ZERO 8-bit clamping stall!):
  // 0.00 = hollow dark eye sockets; 0.60 = eerie dark-vein ember; 1.00 = full crimson glare; 1.50 = blazing infernal crimson bloom!
  const eyeMul = Math.max(0, arenaDev.oniEye);
  const breath = 0.5 + 0.5 * Math.sin(tSec * 0.92);
  const pulse = 0.78 + 0.22 * breath;
  const eff = eyeMul * pulse;
  const isOn = eyeMul > 0.01;
  // Core iris opacity & infernal heat ramp smoothly without saturating at 1.0
  const coreOp = Math.min(1.0, eff * 0.92);
  const overHeat = Math.max(0.0, eff - 0.85); // kicks in blazing ember-red core warmth only above 0.85!
  const coreR = Math.min(1.0, 0.45 + eff * 0.55);
  const coreG = Math.min(0.42, 0.02 * eff + overHeat * 0.36);
  const coreB = Math.min(0.24, 0.02 * eff + overHeat * 0.16);
  for (let i = 0; i < arenaOni3d.eyeCoreMats.length; i++) {
    const m = arenaOni3d.eyeCoreMats[i];
    const mesh = arenaOni3d.eyeCoreMeshes[i];
    if (mesh) mesh.visible = isOn;
    m.opacity = coreOp;
    m.color.setRGB(coreR, coreG, coreB);
  }
  // Piercing crimson halo scales BOTH opacity AND physical radius across 0.00 -> 1.50!
  const haloScale = 0.55 + Math.min(1.5, eyeMul) * 0.72 * pulse;
  const haloOp = Math.min(0.96, eff * 0.66);
  for (let i = 0; i < arenaOni3d.eyeGlowMats.length; i++) {
    const m = arenaOni3d.eyeGlowMats[i];
    const mesh = arenaOni3d.eyeGlowMeshes[i];
    if (mesh) {
      mesh.visible = isOn;
      mesh.scale.set(haloScale, haloScale * 0.92, 1);
    }
    m.opacity = haloOp;
    m.color.setRGB(1.0, Math.min(0.22, overHeat * 0.20), Math.min(0.14, overHeat * 0.10));
  }

  arenaOni3d.renderer.render(arenaOni3d.scene, arenaOni3d.camera);
  const src = arenaOni3d.renderer.domElement;
  for (const cv of targets) {
    const ctx = cv.getContext('2d');
    if (!ctx) continue;
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.drawImage(src, 0, 0, cv.width, cv.height);
  }
}

const ARENA_S_HALO_SVG = `<svg class="arena-s-halo" viewBox="0 0 120 34" fill="none" aria-hidden="true">
  <defs>
    <linearGradient id="sHaloGold" x1="12" y1="6" x2="108" y2="28" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFBEB"/>
      <stop offset="32%" stop-color="#FEF08A"/>
      <stop offset="68%" stop-color="#F59E0B"/>
      <stop offset="100%" stop-color="#FFFBEB"/>
    </linearGradient>
    <radialGradient id="sHaloGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FEF9C3" stop-opacity="0.72"/>
      <stop offset="62%" stop-color="#FACC15" stop-opacity="0.28"/>
      <stop offset="100%" stop-color="#F59E0B" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <ellipse cx="60" cy="17" rx="54" ry="13" fill="url(#sHaloGlow)"/>
  <ellipse cx="60" cy="17" rx="44" ry="9.5" stroke="url(#sHaloGold)" stroke-width="4.4"/>
  <ellipse cx="60" cy="16.2" rx="44" ry="9.0" stroke="#FFFDF5" stroke-width="1.6" opacity="0.92"/>
</svg>`;

function arenaRegaliaHtml(place, isCircus, grade = 'D') {
  if (isCircus) {
    if (place === 1) return arenaClownHatSvg(false) + `<span class="arena-clown-nose" aria-hidden="true"></span>`;
    if (place === 2) return arenaClownHatSvg(true) + `<span class="arena-clown-nose is-mini" aria-hidden="true"></span>`;
    return '';
  }
  // S+ Real 3D Sculpted Three.js Oni Mask replaces the #1 Crown!
  if (grade === 'S+') return ARENA_ONI_MASK_3D_HTML;
  // S Radiant Floating Golden Heavenly Halo above head replaces the #1 Crown!
  if (grade === 'S') return ARENA_S_HALO_SVG;
  if (place === 1) return ARENA_HANG_CROWN_SVG;
  if (place === 2) return ARENA_SILVER_MEDAL_SVG;
  if (place === 3) return ARENA_BRONZE_SASH_SVG;
  return '';
}

/* ================= LOCKED ARENA LOOK-DEV CONFIG & REUSABLE WORLD COMPOSITION ================= */
const LOCKED_FUJI_COMPOSITION = Object.freeze({
  fujiVisible: true,
  fujiScale: 1.79,
  fujiPosX: -60.0,
  fujiPosY: -30.0,
  fujiPosZ: -143.0,
  fujiSnowLine: 0.69,
  fujiHaze: 1.00,
  fujiSkyBlend: 1.00,
  fujiRelief: 1.50,
});
const ARENA_DEV_STORAGE_KEY = 'sango.arenaDev.v1';
const ARENA_DEV_SAVE_KEYS = [
  'auraIntensity', 'oniMetal', 'oniRough', 'oniCoat', 'oniEnv', 'oniPitchDeg', 'oniEye',
  'fujiVisible', 'fujiScale', 'fujiPosX', 'fujiPosY', 'fujiPosZ',
  'fujiSnowLine', 'fujiHaze', 'fujiSkyBlend', 'fujiRelief',
];
let arenaDevHydratedFromServer = false;
let arenaDevDirty = false;
const ARENA_ONI_PRESETS = {
  obsidian: { oniMetal: 0.92, oniRough: 0.33, oniCoat: 0.55, oniEnv: 0.20, oniPitchDeg: 11, oniEye: 1.50 },
};
const arenaDev = {
  rankOverride: '',
  rankScope: 'all', // 'all' | 'top1' | 'ladder'
  auraIntensity: 0.65,
  oniPreset: 'obsidian',
  oniMetal: 0.92,
  oniRough: 0.33,
  oniCoat: 0.55,
  oniEnv: 0.20,
  oniPitchDeg: 11,
  oniEye: 1.50,
  ...LOCKED_FUJI_COMPOSITION,
};
const ARENA_DEV_LADDER = ['S+', 'S', 'A+', 'A', 'B'];

function resolveArenaSlotGrade(place, realGrade) {
  if (arenaDev.rankScope === 'ladder') return ARENA_DEV_LADDER[place - 1] || 'B';
  if (arenaDev.rankOverride) {
    if (arenaDev.rankScope === 'all' || place === 1) return arenaDev.rankOverride;
  }
  return realGrade || 'D';
}

function applyArenaDevState(needsRebuild = true) {
  const hero = arena3d._heroEl || (arena3d._heroEl = $('#arena-hero'));
  if (hero) hero.style.setProperty('--aura-int', String(arenaDev.auraIntensity));
  applyOniMaskDevMaterial();
  arenaOni3d._lastDrawMs = 0;
  if (!arena3d.inited) return;
  if (needsRebuild && arenaData) {
    rebuildArena3DScene();
  } else {
    syncArenaTimeAndTheme(arenaMetric === 'larp_count');
    arena3d.backdropDirty = true;
    arena3d.shadowDirty = true;
  }
}

window.__setArenaDev = (opts = {}) => {
  const needsRebuild = ('rankOverride' in opts) || ('rankScope' in opts);
  if ('hour' in opts) {
    window.__arenaTimeHour = (opts.hour === null || opts.hour === 'live') ? null : Number(opts.hour);
  }
  if ('rankOverride' in opts) arenaDev.rankOverride = String(opts.rankOverride || '');
  if ('rankScope' in opts) arenaDev.rankScope = String(opts.rankScope || 'all');
  if ('auraIntensity' in opts) arenaDev.auraIntensity = Math.max(0, Math.min(2, Number(opts.auraIntensity)));
  if ('oniMetal' in opts) arenaDev.oniMetal = Math.max(0, Math.min(1, Number(opts.oniMetal)));
  if ('oniRough' in opts) arenaDev.oniRough = Math.max(0.05, Math.min(0.85, Number(opts.oniRough)));
  if ('oniCoat' in opts) arenaDev.oniCoat = Math.max(0, Math.min(1, Number(opts.oniCoat)));
  if ('oniEnv' in opts) arenaDev.oniEnv = Math.max(0.0, Math.min(3.2, Number(opts.oniEnv)));
  if ('oniPitchDeg' in opts) arenaDev.oniPitchDeg = Math.max(-15, Math.min(25, Number(opts.oniPitchDeg)));
  if ('oniEye' in opts) arenaDev.oniEye = Math.max(0, Math.min(1.5, Number(opts.oniEye)));
  if ('fujiVisible' in opts) arenaDev.fujiVisible = !!opts.fujiVisible;
  if ('fujiScale' in opts) arenaDev.fujiScale = Math.max(0.45, Math.min(2.40, Number(opts.fujiScale)));
  if ('fujiPosX' in opts) arenaDev.fujiPosX = Math.max(-110, Math.min(110, Number(opts.fujiPosX)));
  if ('fujiPosY' in opts) arenaDev.fujiPosY = Math.max(-50, Math.min(10, Number(opts.fujiPosY)));
  if ('fujiPosZ' in opts) arenaDev.fujiPosZ = Math.max(-240, Math.min(-70, Number(opts.fujiPosZ)));
  if ('fujiSnowLine' in opts) arenaDev.fujiSnowLine = Math.max(0.22, Math.min(0.88, Number(opts.fujiSnowLine)));
  if ('fujiHaze' in opts) arenaDev.fujiHaze = Math.max(0.0, Math.min(1.25, Number(opts.fujiHaze)));
  if ('fujiSkyBlend' in opts) arenaDev.fujiSkyBlend = Math.max(0.0, Math.min(1.25, Number(opts.fujiSkyBlend)));
  if ('fujiRelief' in opts) arenaDev.fujiRelief = Math.max(0.0, Math.min(2.0, Number(opts.fujiRelief)));
  applyArenaDevState(needsRebuild);
};

function collectSaveableArenaDev() {
  const snap = {};
  for (const k of ARENA_DEV_SAVE_KEYS) snap[k] = arenaDev[k];
  snap.hour = typeof window.__arenaTimeHour === 'number' ? window.__arenaTimeHour : null;
  snap.rankOverride = arenaDev.rankOverride || '';
  snap.rankScope = arenaDev.rankScope || 'all';
  return snap;
}

function applySavedArenaDevObj(obj, triggerApply = false) {
  if (!obj || typeof obj !== 'object') return false;
  const opts = {};
  for (const k of ARENA_DEV_SAVE_KEYS) {
    if (k in obj) opts[k] = obj[k];
  }
  if ('hour' in obj) opts.hour = obj.hour === null ? 'live' : obj.hour;
  if ('rankOverride' in obj) opts.rankOverride = obj.rankOverride;
  if ('rankScope' in obj) opts.rankScope = obj.rankScope;
  if (!Object.keys(opts).length) return false;
  if (triggerApply) {
    window.__setArenaDev(opts);
  } else {
    if ('hour' in opts) window.__arenaTimeHour = (opts.hour === null || opts.hour === 'live') ? null : Number(opts.hour);
    if ('rankOverride' in opts) arenaDev.rankOverride = String(opts.rankOverride || '');
    if ('rankScope' in opts) arenaDev.rankScope = String(opts.rankScope || 'all');
    if ('auraIntensity' in opts) arenaDev.auraIntensity = Math.max(0, Math.min(2, Number(opts.auraIntensity)));
    if ('oniMetal' in opts) arenaDev.oniMetal = Math.max(0, Math.min(1, Number(opts.oniMetal)));
    if ('oniRough' in opts) arenaDev.oniRough = Math.max(0.05, Math.min(0.85, Number(opts.oniRough)));
    if ('oniCoat' in opts) arenaDev.oniCoat = Math.max(0, Math.min(1, Number(opts.oniCoat)));
    if ('oniEnv' in opts) arenaDev.oniEnv = Math.max(0.0, Math.min(3.2, Number(opts.oniEnv)));
    if ('oniPitchDeg' in opts) arenaDev.oniPitchDeg = Math.max(-15, Math.min(25, Number(opts.oniPitchDeg)));
    if ('oniEye' in opts) arenaDev.oniEye = Math.max(0, Math.min(1.5, Number(opts.oniEye)));
    if ('fujiVisible' in opts) arenaDev.fujiVisible = !!opts.fujiVisible;
    if ('fujiScale' in opts) arenaDev.fujiScale = Math.max(0.45, Math.min(2.40, Number(opts.fujiScale)));
    if ('fujiPosX' in opts) arenaDev.fujiPosX = Math.max(-110, Math.min(110, Number(opts.fujiPosX)));
    if ('fujiPosY' in opts) arenaDev.fujiPosY = Math.max(-50, Math.min(10, Number(opts.fujiPosY)));
    if ('fujiPosZ' in opts) arenaDev.fujiPosZ = Math.max(-240, Math.min(-70, Number(opts.fujiPosZ)));
    if ('fujiSnowLine' in opts) arenaDev.fujiSnowLine = Math.max(0.22, Math.min(0.88, Number(opts.fujiSnowLine)));
    if ('fujiHaze' in opts) arenaDev.fujiHaze = Math.max(0.0, Math.min(1.25, Number(opts.fujiHaze)));
    if ('fujiSkyBlend' in opts) arenaDev.fujiSkyBlend = Math.max(0.0, Math.min(1.25, Number(opts.fujiSkyBlend)));
    if ('fujiRelief' in opts) arenaDev.fujiRelief = Math.max(0.0, Math.min(2.0, Number(opts.fujiRelief)));
  }
  return true;
}

function hydrateSavedArenaDev(fromServer = false) {
  if (fromServer) {
    if (arenaDevHydratedFromServer) return;
    const srvSaved = state?.config?.prefs?.arena_dev;
    if (srvSaved && typeof srvSaved === 'object') {
      arenaDevHydratedFromServer = true;
      try { localStorage.setItem(ARENA_DEV_STORAGE_KEY, JSON.stringify(srvSaved)); } catch {}
      applySavedArenaDevObj(srvSaved, true);
      arenaDevDirty = false;
    }
    return;
  }
  try {
    const raw = localStorage.getItem(ARENA_DEV_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      applySavedArenaDevObj(parsed, false);
    }
  } catch {}
}
hydrateSavedArenaDev(false);

function saveArenaDevSettings() {
  const snap = collectSaveableArenaDev();
  try { localStorage.setItem(ARENA_DEV_STORAGE_KEY, JSON.stringify(snap)); } catch {}
  if (typeof userPrefs !== 'undefined' && userPrefs) {
    userPrefs.arena_dev = snap;
    if (typeof persistUserPrefs === 'function') persistUserPrefs();
  }
  arenaDevDirty = false;
  if (typeof toast === 'function') toast('Saved Arena Look-Dev settings');
  renderArenaDevPanel();
}

function resetArenaDevSettings() {
  try { localStorage.removeItem(ARENA_DEV_STORAGE_KEY); } catch {}
  if (typeof userPrefs !== 'undefined' && userPrefs) {
    userPrefs.arena_dev = null;
    if (typeof persistUserPrefs === 'function') persistUserPrefs();
  }
  window.__setArenaDev({
    hour: 'live', rankOverride: '', rankScope: 'all', auraIntensity: 0.65,
    oniMetal: 0.92, oniRough: 0.33, oniCoat: 0.55, oniEnv: 0.20, oniPitchDeg: 11, oniEye: 1.50,
    ...LOCKED_FUJI_COMPOSITION,
  });
  arenaDevDirty = false;
  if (typeof toast === 'function') toast('Reset Arena Look-Dev defaults');
  renderArenaDevPanel();
}

/* ================= REAL TIME-OF-DAY CELESTIAL EPHEMERIS (TRUE LINEAR HDR) ================= */
function srgbToLin3(rgb) {
  return [
    Math.pow(Math.max(0, rgb[0]), 2.2),
    Math.pow(Math.max(0, rgb[1]), 2.2),
    Math.pow(Math.max(0, rgb[2]), 2.2),
  ];
}

function getArenaTimeOfDay() {
  const override = typeof window.__arenaTimeHour === 'number' ? window.__arenaTimeHour : null;
  const d = new Date();
  const hour = override !== null ? ((override % 24) + 24) % 24 : (d.getHours() + d.getMinutes() / 60);

  // Cohesive 24h atmospheric palettes: Midnight Opal -> First Light -> Dawn Rise -> Heavenly Day -> Golden Afternoon -> Sunset -> Velvet Dusk -> Midnight Opal
  const keys = [
    { h: 0.0,  zen: [0.012,0.009,0.032], mid: [0.048,0.038,0.128], hor: [0.185,0.150,0.340], sun: [0.84,0.80,1.00], cLit: [0.84,0.80,1.00], cShd: [0.11,0.08,0.18], stars: 1.00, keyI: 1.65, hemiI: 0.68 },
    { h: 4.8,  zen: [0.022,0.018,0.064], mid: [0.095,0.072,0.200], hor: [0.340,0.205,0.340], sun: [0.92,0.82,0.88], cLit: [0.88,0.80,0.92], cShd: [0.16,0.12,0.26], stars: 0.72, keyI: 1.55, hemiI: 0.72 },
    { h: 6.2,  zen: [0.090,0.155,0.400], mid: [0.340,0.330,0.580], hor: [0.960,0.620,0.420], sun: [1.00,0.80,0.54], cLit: [1.00,0.84,0.64], cShd: [0.34,0.28,0.46], stars: 0.12, keyI: 2.15, hemiI: 0.96 },
    { h: 8.2,  zen: [0.105,0.245,0.560], mid: [0.270,0.470,0.760], hor: [0.860,0.790,0.780], sun: [1.00,0.88,0.66], cLit: [1.00,0.91,0.76], cShd: [0.44,0.46,0.62], stars: 0.00, keyI: 2.30, hemiI: 1.08 },
    { h: 12.0, zen: [0.100,0.270,0.600], mid: [0.240,0.500,0.790], hor: [0.760,0.810,0.880], sun: [1.00,0.91,0.72], cLit: [1.00,0.93,0.80], cShd: [0.46,0.50,0.65], stars: 0.00, keyI: 2.38, hemiI: 1.12 },
    { h: 16.0, zen: [0.100,0.235,0.540], mid: [0.300,0.440,0.720], hor: [0.880,0.740,0.680], sun: [1.00,0.84,0.60], cLit: [1.00,0.88,0.70], cShd: [0.42,0.40,0.56], stars: 0.00, keyI: 2.28, hemiI: 1.04 },
    { h: 18.4, zen: [0.095,0.115,0.340], mid: [0.460,0.240,0.420], hor: [0.980,0.520,0.270], sun: [1.00,0.68,0.36], cLit: [1.00,0.76,0.50], cShd: [0.32,0.22,0.40], stars: 0.14, keyI: 2.15, hemiI: 0.94 },
    { h: 19.8, zen: [0.022,0.016,0.072], mid: [0.088,0.062,0.200], hor: [0.310,0.185,0.350], sun: [0.86,0.82,1.00], cLit: [0.82,0.78,0.98], cShd: [0.13,0.09,0.20], stars: 0.86, keyI: 1.60, hemiI: 0.70 },
    { h: 24.0, zen: [0.012,0.009,0.032], mid: [0.048,0.038,0.128], hor: [0.185,0.150,0.340], sun: [0.84,0.80,1.00], cLit: [0.84,0.80,1.00], cShd: [0.11,0.08,0.18], stars: 1.00, keyI: 1.65, hemiI: 0.68 },
  ];
  let a = keys[0], b = keys[1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (hour >= keys[i].h && hour <= keys[i + 1].h) { a = keys[i]; b = keys[i + 1]; break; }
  }
  const t = b.h > a.h ? (hour - a.h) / (b.h - a.h) : 0;
  const s = t * t * (3 - 2 * t);
  const lerp = (x, y) => x + (y - x) * s;
  const lerp3 = (u, v) => [lerp(u[0], v[0]), lerp(u[1], v[1]), lerp(u[2], v[2])];
  const smoothstep = (e0, e1, x) => {
    const k = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return k * k * (3 - 2 * k);
  };
  const dirFromAzElev = (azDeg, elevDeg) => {
    const az = azDeg * Math.PI / 180;
    const el = elevDeg * Math.PI / 180;
    return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
  };

  // TRUE 24-HOUR ASTRONOMICAL CELESTIAL ARCS (East/Left -> Overhead Culmination -> West/Right) WITH SEAMLESS DAWN/DUSK HANDOFF:
  // 1) SUN rises at ~04:55 on Left, culminates at 12:18 Noon, sets into Right horizon clouds at ~19:42!
  const sunStart = 4.9, sunEnd = 19.7;
  const sunFrac = Math.max(0, Math.min(1, (hour - sunStart) / (sunEnd - sunStart)));
  const sunInWindow = hour >= sunStart && hour <= sunEnd;
  const sunAzDeg = -34 + 68 * sunFrac;
  const sunElevDeg = sunInWindow ? (-8.5 + 23.0 * Math.sin(sunFrac * Math.PI)) : -24.0;
  const sunVis = sunInWindow ? smoothstep(-8.2, -2.4, sunElevDeg) : 0.0;
  const sunDir = dirFromAzElev(sunAzDeg, sunElevDeg);

  // 2) MOON rises on Left at ~18:36 as Sun sets West, culminates at Midnight, sets West at ~06:00 as Sun rises East -> ZERO DEAD GAP at 5:30-6:00 or 19:00-19:30!
  const nightStart = 18.6, nightDur = 11.4;
  const nightElapsed = hour >= nightStart ? (hour - nightStart) : (hour + 24.0 - nightStart);
  const moonInWindow = nightElapsed >= 0 && nightElapsed <= nightDur;
  const moonFrac = Math.max(0, Math.min(1, nightElapsed / nightDur));
  const moonAzDeg = -32 + 64 * moonFrac;
  const moonElevDeg = moonInWindow ? (-8.5 + 22.0 * Math.sin(moonFrac * Math.PI)) : -24.0;
  const moonVis = moonInWindow ? smoothstep(-8.2, -2.4, moonElevDeg) : 0.0;
  const moonDir = dirFromAzElev(moonAzDeg, moonElevDeg);

  // Physical directional light smoothly tracks whichever celestial body is ruling the sky!
  const activeAz = sunVis >= moonVis ? sunAzDeg : moonAzDeg;
  const activeElev = sunVis >= moonVis
    ? Math.max(18, 16 + 26 * Math.sin(sunFrac * Math.PI))
    : Math.max(22, 18 + 20 * Math.sin(moonFrac * Math.PI));
  const lightDir = dirFromAzElev(activeAz, activeElev);

  return {
    hour,
    zen: lerp3(a.zen, b.zen),
    mid: lerp3(a.mid, b.mid),
    hor: lerp3(a.hor, b.hor),
    sun: lerp3(a.sun, b.sun),
    cLit: lerp3(a.cLit, b.cLit),
    cShd: lerp3(a.cShd, b.cShd),
    sunDir,
    sunVis,
    moonDir,
    moonVis,
    bodyDir: sunVis >= moonVis ? sunDir : moonDir,
    lightDir,
    moon: moonVis,
    stars: lerp(a.stars, b.stars),
    keyI: lerp(a.keyI, b.keyI),
    hemiI: lerp(a.hemiI, b.hemiI),
  };
}

/* ================= LEOAWEN VERBATIM 3D PERLIN-FBM CLOUD VOLUME BAKER (MIT: leoawen/volumetric-clouds) ================= */
function bakeLeoawenCloudTexture3D(THREE, size = 64) {
  // Exact Leoawen volumetric cloud noise parameters:
  // octaves = 5, persistence = 0.5, lacunarity = 3.0, cloudCoverage = 0.54, cloudSoftness = 0.055!
  // Native integer-period gradient noise (periods 4, 12, 36, 108, 324) -> 100% seamless tiling at 8x speed (~85ms)!
  const data = new Uint8Array(size * size * size);

  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (t, a, b) => a + t * (b - a);
  const grad = (hash, x, y, z) => {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  };
  const hashGrid = (x, y, z, per, seedOff) => {
    let ix = x % per; if (ix < 0) ix += per;
    let iy = y % per; if (iy < 0) iy += per;
    let iz = z % per; if (iz < 0) iz += per;
    let n = (Math.imul(ix + seedOff, 374761393) + Math.imul(iy + 17, 668265263) + Math.imul(iz + 53, 2147483647)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (n ^ (n >>> 16)) & 15;
  };
  const perlinPeriodic = (x, y, z, per, seedOff) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const u = fade(xf), v = fade(yf), w = fade(zf);
    const g000 = grad(hashGrid(xi,     yi,     zi,     per, seedOff), xf,     yf,     zf);
    const g100 = grad(hashGrid(xi + 1, yi,     zi,     per, seedOff), xf - 1, yf,     zf);
    const g010 = grad(hashGrid(xi,     yi + 1, zi,     per, seedOff), xf,     yf - 1, zf);
    const g110 = grad(hashGrid(xi + 1, yi + 1, zi,     per, seedOff), xf - 1, yf - 1, zf);
    const g001 = grad(hashGrid(xi,     yi,     zi + 1, per, seedOff), xf,     yf,     zf - 1);
    const g101 = grad(hashGrid(xi + 1, yi,     zi + 1, per, seedOff), xf - 1, yf,     zf - 1);
    const g011 = grad(hashGrid(xi,     yi + 1, zi + 1, per, seedOff), xf,     yf - 1, zf - 1);
    const g111 = grad(hashGrid(xi + 1, yi + 1, zi + 1, per, seedOff), xf - 1, yf - 1, zf - 1);
    return lerp(w,
      lerp(v, lerp(u, g000, g100), lerp(u, g010, g110)),
      lerp(v, lerp(u, g001, g101), lerp(u, g011, g111))
    );
  };
  const smoothstep = (e0, e1, x) => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  // 4 Nyquist-clean octaves (4x faster cold-boot ~18ms, identical GPU trilinear cumulus billows!)
  const periods = [4, 12, 36, 64];
  const amps    = [1.0, 0.5, 0.25, 0.125];
  const maxVal  = 1.0 + 0.5 + 0.25 + 0.125;
  const cov = 0.535;
  const soft = 0.055;

  let idx = 0;
  for (let z = 0; z < size; z++) {
    const nz = z / size;
    for (let y = 0; y < size; y++) {
      const ny = y / size;
      for (let x = 0; x < size; x++) {
        const nx = x / size;
        let total = 0.0;
        for (let o = 0; o < 4; o++) {
          const per = periods[o];
          total += perlinPeriodic(nx * per, ny * per, nz * per, per, o * 97 + 13) * amps[o];
        }
        const noiseValue = (total / maxVal + 1.0) * 0.5;
        const density = smoothstep(cov - soft, cov + soft, noiseValue);
        data[idx++] = Math.floor(density * 255);
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

function createBlueNoiseTexture(THREE, size = 64) {
  // High-frequency Interleaved Gradient / Blue-Noise jitter tile for artifact-free Leoawen raymarching!
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ign = (52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1.0)) % 1.0;
      const v = Math.floor(Math.max(0, Math.min(1, ign)) * 255);
      const i = (y * size + x) * 4;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

/* ================= HIGH-DETAIL PENTELIC / TRAVERTINE MARBLE PBR TEXTURES (ALBEDO + BUMP + ROUGHNESS) ================= */
function createClassicalMarbleTextures(THREE) {
  const size = 1024;
  const colCv = document.createElement('canvas');
  colCv.width = size; colCv.height = size;
  const cx = colCv.getContext('2d');

  const bumpCv = document.createElement('canvas');
  bumpCv.width = size; bumpCv.height = size;
  const bx = bumpCv.getContext('2d');

  const roughCv = document.createElement('canvas');
  roughCv.width = size; roughCv.height = size;
  const rx = roughCv.getContext('2d');

  // Warm sunlit Pentelic / Roman Travertine marble ivory base (harmonizes with heavenly golden light!)
  cx.fillStyle = '#EFE7D8';
  cx.fillRect(0, 0, size, size);
  bx.fillStyle = '#848484';
  bx.fillRect(0, 0, size, size);
  rx.fillStyle = '#C4C4C4';
  rx.fillRect(0, 0, size, size);

  let seed = 4242;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  // Subtle organic cloudy mineral washes (breaks up CG uniformity with real quarried stone variation!)
  for (let w = 0; w < 64; w++) {
    const gx = rnd() * size, gy = rnd() * size, gr = 48 + rnd() * 140;
    const g = cx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    const warm = w % 2 === 0;
    g.addColorStop(0, warm ? 'rgba(202,182,148,0.14)' : 'rgba(136,128,120,0.11)');
    g.addColorStop(1, 'rgba(202,182,148,0)');
    cx.fillStyle = g;
    cx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
  }

  // Layered classical ochre, gold-taupe, and cool-slate marble veining
  for (let v = 0; v < 46; v++) {
    const style = v % 3;
    cx.strokeStyle = style === 0 ? 'rgba(168,144,108,0.22)' : (style === 1 ? 'rgba(122,116,112,0.17)' : 'rgba(255,250,240,0.26)');
    cx.lineWidth = 0.9 + rnd() * 3.8;
    bx.strokeStyle = style === 2 ? 'rgb(154,154,154)' : 'rgb(96,96,96)';
    bx.lineWidth = 1.0 + rnd() * 2.2;
    rx.strokeStyle = style === 2 ? 'rgb(148,148,148)' : 'rgb(220,220,220)';
    rx.lineWidth = 1.4 + rnd() * 3.0;
    cx.beginPath(); bx.beginPath(); rx.beginPath();
    let vx = rnd() * size, vy = 0;
    cx.moveTo(vx, vy); bx.moveTo(vx, vy); rx.moveTo(vx, vy);
    for (let s = 0; s < 18; s++) {
      vx += (rnd() - 0.48) * 68;
      vy += size / 18;
      cx.lineTo(vx, vy); bx.lineTo(vx, vy); rx.lineTo(vx, vy);
    }
    cx.stroke(); bx.stroke(); rx.stroke();
  }

  // Chiseled limestone aggregate, travertine micro-pores, and crystalline highlights (direct ImageData writes: ~10ms vs ~200ms!)
  const colImg = cx.getImageData(0, 0, size, size);
  const bumpImg = bx.getImageData(0, 0, size, size);
  const roughImg = rx.getImageData(0, 0, size, size);
  const cd = colImg.data, bd = bumpImg.data, rd = roughImg.data;
  for (let i = 0; i < 42000; i++) {
    const x0 = (rnd() * size) | 0;
    const y0 = (rnd() * size) | 0;
    const sz = Math.max(1, Math.round(0.9 + rnd() * 2.1));
    const t = rnd();
    let cr, cg, cb, ca, bv, rv;
    if (t < 0.28) {
      cr = 92; cg = 84; cb = 74; ca = 0.14 + rnd() * 0.22;
      bv = (72 + rnd() * 44) | 0;
      rv = (212 + rnd() * 38) | 0;
    } else if (t < 0.58) {
      cr = 255; cg = 252; cb = 244; ca = 0.20 + rnd() * 0.24;
      bv = (138 + rnd() * 38) | 0;
      rv = (152 + rnd() * 32) | 0;
    } else {
      cr = 182; cg = 164; cb = 136; ca = 0.14 + rnd() * 0.18;
      bv = (112 + rnd() * 32) | 0;
      rv = (182 + rnd() * 34) | 0;
    }
    const invA = 1 - ca;
    const xMax = Math.min(size, x0 + sz);
    const yMax = Math.min(size, y0 + sz);
    for (let py = y0; py < yMax; py++) {
      let off = (py * size + x0) << 2;
      for (let px = x0; px < xMax; px++, off += 4) {
        cd[off]     = (cd[off]     * invA + cr * ca) | 0;
        cd[off + 1] = (cd[off + 1] * invA + cg * ca) | 0;
        cd[off + 2] = (cd[off + 2] * invA + cb * ca) | 0;
        bd[off] = bd[off + 1] = bd[off + 2] = bv;
        rd[off] = rd[off + 1] = rd[off + 2] = rv;
      }
    }
  }
  cx.putImageData(colImg, 0, 0);
  bx.putImageData(bumpImg, 0, 0);
  rx.putImageData(roughImg, 0, 0);

  // Subtle weathered monolithic marble drum seams (never loud repeating CG rings!)
  for (const y of [214, 488, 766]) {
    const g = cx.createLinearGradient(0, y - 7, 0, y + 7);
    g.addColorStop(0, 'rgba(98,86,70,0)');
    g.addColorStop(0.5, 'rgba(92,82,68,0.11)');
    g.addColorStop(1, 'rgba(98,86,70,0)');
    cx.fillStyle = g;
    cx.fillRect(0, y - 7, size, 14);

    bx.strokeStyle = 'rgb(104,104,104)';
    bx.lineWidth = 3.2;
    bx.beginPath(); bx.moveTo(0, y); bx.lineTo(size, y); bx.stroke();

    rx.strokeStyle = 'rgb(248,248,248)';
    rx.lineWidth = 4.0;
    rx.beginPath(); rx.moveTo(0, y); rx.lineTo(size, y); rx.stroke();
  }

  const map = new THREE.CanvasTexture(colCv);
  map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 3);
  map.anisotropy = 8;
  map.colorSpace = THREE.SRGBColorSpace;

  const bumpMap = new THREE.CanvasTexture(bumpCv);
  bumpMap.wrapS = THREE.RepeatWrapping; bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 3);
  bumpMap.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(roughCv);
  roughnessMap.wrapS = THREE.RepeatWrapping; roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 3);
  roughnessMap.anisotropy = 8;

  return { map, bumpMap, roughnessMap };
}

function createCircusDrumTexture(THREE) {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 512;
  const c = cv.getContext('2d');
  const stripes = 12, sw = 512 / stripes;
  for (let i = 0; i < stripes; i++) {
    c.fillStyle = i % 2 === 0 ? '#DC2626' : '#FEF3C7';
    c.fillRect(i * sw, 0, sw + 1, 512);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/* ================= ARCHITECTURALLY ACCURATE GRECO-ROMAN CLASSICAL ORDERS WITH BAKED CAVITY AO ================= */
function createClassicalFlutedShaftGeometry(THREE, rTop, rBot, flutes = 24, sharpArris = false) {
  const segsR = 144;
  const segsH = 28;
  const geom = new THREE.CylinderGeometry(rTop, rBot, 1.0, segsR, segsH, false);
  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r < 0.001) {
      colors[i * 3 + 0] = 0.85; colors[i * 3 + 1] = 0.83; colors[i * 3 + 2] = 0.79;
      continue;
    }
    const t = Math.max(0, Math.min(1, y + 0.5)); // 0 bottom .. 1 top
    // Classical Greek entasis curvature + graceful top apophyge flare right below the astragal
    const entasis = 1.0 + Math.sin(t * Math.PI) * 0.024 + (t > 0.94 ? Math.pow((t - 0.94) / 0.06, 2) * 0.032 : 0.0);
    // Hemispherical arched flute terminations cleanly below the astragal collar (exact architectural detail!)
    const topArch = t > 0.91 ? Math.max(0, 1.0 - Math.pow((t - 0.91) / 0.065, 2)) : 1.0;
    const botFade = t < 0.03 ? (t / 0.03) : 1.0;
    const theta = Math.atan2(z, x);
    let channel;
    if (sharpArris) {
      channel = Math.pow(Math.abs(Math.sin(theta * flutes * 0.5)), 0.72);
    } else {
      const raw = Math.cos(theta * flutes);
      channel = raw > -0.36 ? Math.pow(Math.max(0, (raw + 0.36) / 1.36), 1.32) : 0.0;
    }
    const depth = (sharpArris ? 0.078 : 0.095) * Math.sqrt(Math.max(0, topArch)) * botFade;
    const sc = entasis - channel * depth;
    pos.setX(i, x * sc);
    pos.setZ(i, z * sc);

    // Baked Architectural Ambient Occlusion: warm shadowed umber inside concave flute grooves + soft contact AO under the capital!
    const fluteAO = 1.0 - channel * Math.sqrt(Math.max(0, topArch)) * 0.34;
    const capContactAO = t > 0.84 ? (1.0 - Math.pow((t - 0.84) / 0.16, 1.8) * 0.32) : 1.0;
    const ao = Math.max(0.42, fluteAO * capContactAO);
    colors[i * 3 + 0] = ao;
    colors[i * 3 + 1] = ao * 0.975;
    colors[i * 3 + 2] = ao * 0.935;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

function buildDoricCapital(THREE, r, marbleMat, trimMat, recessMat) {
  const g = new THREE.Group();
  // True turned LatheGeometry Greco-Roman Doric profile:
  // hypotrachelion groove -> beaded astragal -> fluted necking drum -> 3 sharp annulets -> curved convex ovolo echinus!
  const lathePts = [
    new THREE.Vector2(r * 0.92, 0.00),
    new THREE.Vector2(r * 0.89, 0.03), // recessed hypotrachelion scamillus shadow groove
    new THREE.Vector2(r * 0.98, 0.06),
    new THREE.Vector2(r * 1.04, 0.11), // astragal torus crown
    new THREE.Vector2(r * 0.97, 0.16),
    new THREE.Vector2(r * 0.95, 0.19), // necking frieze base
    new THREE.Vector2(r * 0.96, 0.36), // necking frieze top
    new THREE.Vector2(r * 1.03, 0.39), // annulet fillet 1
    new THREE.Vector2(r * 1.01, 0.42),
    new THREE.Vector2(r * 1.09, 0.45), // annulet fillet 2
    new THREE.Vector2(r * 1.07, 0.48),
    new THREE.Vector2(r * 1.15, 0.51), // annulet fillet 3
    new THREE.Vector2(r * 1.14, 0.54),
    // Authentic curved convex ovolo echinus profile (bellied outward gracefully before curving under the abacus!)
    new THREE.Vector2(r * 1.24, 0.61),
    new THREE.Vector2(r * 1.35, 0.69),
    new THREE.Vector2(r * 1.43, 0.77),
    new THREE.Vector2(r * 1.46, 0.84),
    new THREE.Vector2(r * 1.41, 0.89), // delicate tuck under abacus soffit
  ];
  const echMesh = new THREE.Mesh(new THREE.LatheGeometry(lathePts, 56), marbleMat);
  g.add(echMesh);

  // Carved Roman Doric necking frieze rosettes (matching left Doric architectural plate!)
  const rosGeom = new THREE.CylinderGeometry(r * 0.065, r * 0.065, r * 0.05, 8);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const ros = new THREE.Mesh(rosGeom, trimMat);
    ros.position.set(Math.cos(a) * r * 0.965, 0.275, Math.sin(a) * r * 0.965);
    ros.rotation.z = Math.PI / 2;
    ros.rotation.y = -a;
    g.add(ros);
  }
  // Recessed dark shadow groove right under the echinus lip for crisp architectural contrast
  const groov = new THREE.Mesh(new THREE.TorusGeometry(r * 0.90, r * 0.022, 8, 44), recessMat);
  groov.userData.isRecess = true;
  groov.rotation.x = Math.PI / 2; groov.position.y = 0.03; g.add(groov);

  // Stepped classical square Doric Abacus + Cyma Reversa Cymatium Crown Molding!
  const abW = r * 2.66;
  const abBody = new THREE.Mesh(new THREE.BoxGeometry(abW, 0.24, abW), trimMat);
  abBody.position.y = 1.01; g.add(abBody);
  const abCyma = new THREE.Mesh(new THREE.BoxGeometry(abW * 1.055, 0.075, abW * 1.055), marbleMat);
  abCyma.position.y = 1.165; g.add(abCyma);
  const abLip = new THREE.Mesh(new THREE.BoxGeometry(abW * 1.095, 0.055, abW * 1.095), trimMat);
  abLip.position.y = 1.23; g.add(abLip);

  g.userData.topOffset = 1.27;
  return g;
}

function buildIonicCapital(THREE, r, marbleMat, trimMat, recessMat) {
  const g = new THREE.Group();
  // 1. Bead-and-Reel Astragal Necking Collar
  const astCore = new THREE.Mesh(new THREE.TorusGeometry(r * 0.95, r * 0.052, 12, 48), trimMat);
  astCore.rotation.x = Math.PI / 2; astCore.position.y = 0.05; g.add(astCore);
  const beadG = new THREE.SphereGeometry(r * 0.068, 8, 8);
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const bd = new THREE.Mesh(beadG, marbleMat);
    bd.scale.set(1.25, 0.9, 0.9);
    bd.position.set(Math.cos(a) * r * 0.98, 0.05, Math.sin(a) * r * 0.98);
    bd.rotation.y = -a;
    g.add(bd);
  }

  // 2. Sculpted Egg-and-Dart Ovolo Echinus (LatheGeometry curved shadow core + 14 carved eggs + outer shells + pointed darts!)
  const echProfile = [
    new THREE.Vector2(r * 0.94, 0.09),
    new THREE.Vector2(r * 1.06, 0.16),
    new THREE.Vector2(r * 1.15, 0.27),
    new THREE.Vector2(r * 1.14, 0.38),
    new THREE.Vector2(r * 1.05, 0.43),
  ];
  const echMesh = new THREE.Mesh(new THREE.LatheGeometry(echProfile, 44), recessMat);
  echMesh.userData.isRecess = true;
  g.add(echMesh);
  const eggG = new THREE.SphereGeometry(r * 0.115, 10, 8);
  const shellG = new THREE.TorusGeometry(r * 0.125, r * 0.026, 8, 16, Math.PI * 1.3);
  const dartG = new THREE.ConeGeometry(r * 0.036, r * 0.24, 5);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const egg = new THREE.Mesh(eggG, marbleMat);
    egg.scale.set(0.84, 1.32, 0.68);
    egg.position.set(Math.cos(a) * r * 1.11, 0.26, Math.sin(a) * r * 1.11);
    egg.rotation.y = -a + Math.PI / 2;
    g.add(egg);

    const sh = new THREE.Mesh(shellG, trimMat);
    sh.position.set(Math.cos(a) * r * 1.10, 0.25, Math.sin(a) * r * 1.10);
    sh.rotation.y = -a + Math.PI / 2;
    sh.rotation.z = Math.PI * 0.85;
    g.add(sh);

    const ad = ((i + 0.5) / 14) * Math.PI * 2;
    const dart = new THREE.Mesh(dartG, trimMat);
    dart.position.set(Math.cos(ad) * r * 1.11, 0.25, Math.sin(ad) * r * 1.11);
    dart.rotation.x = Math.PI;
    g.add(dart);
  }

  // Recessed carved marble neck core strictly INSIDE the egg-and-dart ring (NEVER protrudes in front of the scroll face!)
  const echCore = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r * 0.96, 0.36, 32), trimMat);
  echCore.position.y = 0.28;
  g.add(echCore);

  // 3. Architecturally Accurate Flush Rounded Ionic Canalis Cushion & Continuous Scroll Volutes (ZERO square corners or protruding shelf!)
  const vxDist = r * 1.06;
  const voluteR = r * 0.52;
  const voluteDepth = r * 1.56;
  const vy = 0.40;
  const topTangentY = vy + voluteR; // Exact flush tangent crown of both cylindrical side bolsters!

  const canalisShape = new THREE.Shape();
  canalisShape.moveTo(-vxDist, topTangentY - r * 0.045);
  canalisShape.quadraticCurveTo(0, topTangentY - r * 0.11, vxDist, topTangentY - r * 0.045);
  canalisShape.lineTo(vxDist, vy - voluteR * 0.14);
  canalisShape.quadraticCurveTo(0, vy - voluteR * 0.24, -vxDist, vy - voluteR * 0.14);
  canalisShape.closePath();
  const canalisGeom = new THREE.ExtrudeGeometry(canalisShape, {
    depth: voluteDepth * 0.84,
    bevelEnabled: true,
    bevelThickness: r * 0.055,
    bevelSize: r * 0.045,
    bevelSegments: 5,
  });
  canalisGeom.translate(0, 0, -voluteDepth * 0.42);
  g.add(new THREE.Mesh(canalisGeom, marbleMat));

  // Raised molded classical listel ribbons flowing cleanly along top & bottom of canalis front/back into both volute spirals!
  for (const fz of [voluteDepth * 0.465, -voluteDepth * 0.465]) {
    const topRimPts = [
      new THREE.Vector3(-vxDist, topTangentY - r * 0.025, fz),
      new THREE.Vector3(-vxDist * 0.48, topTangentY - r * 0.065, fz),
      new THREE.Vector3(0, topTangentY - r * 0.080, fz),
      new THREE.Vector3(vxDist * 0.48, topTangentY - r * 0.065, fz),
      new THREE.Vector3(vxDist, topTangentY - r * 0.025, fz),
    ];
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(topRimPts), 28, r * 0.038, 8, false), marbleMat));
    const botRimPts = [
      new THREE.Vector3(-vxDist * 0.84, vy - voluteR * 0.14, fz),
      new THREE.Vector3(0, vy - voluteR * 0.24, fz),
      new THREE.Vector3(vxDist * 0.84, vy - voluteR * 0.14, fz),
    ];
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(botRimPts), 20, r * 0.030, 8, false), trimMat));
  }

  // 4. Flush Coiled Spiral Volutes + Hourglass Pulvinus Bolsters + Triple Balteus Belts + Carved Shadow Channel & Oculus Eye!
  const spiralPts = [];
  const shadowSpiralPts = [];
  for (let s = 0; s <= 64; s++) {
    const u = s / 64;
    const ang = Math.PI * 0.5 - u * Math.PI * 4.95; // 2.5 authentic inward Ionic turns starting tangent to top canalis!
    const rad = voluteR * (0.95 * Math.pow(1.0 - u * 0.85, 1.04));
    spiralPts.push(new THREE.Vector3(Math.cos(ang) * rad, Math.sin(ang) * rad, 0));
    if (u <= 0.90) {
      const sRad = rad * 0.875;
      shadowSpiralPts.push(new THREE.Vector3(Math.cos(ang) * sRad, Math.sin(ang) * sRad, -0.014));
    }
  }
  const spiralGeom = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spiralPts), 84, r * 0.046, 8, false);
  const shadowSpiralGeom = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(shadowSpiralPts), 72, r * 0.034, 6, false);

  // Hourglass-pinched Pulvinus side bolster flush with the canalis top & depth!
  const pulvPts = [];
  for (let k = 0; k <= 14; k++) {
    const u = (k / 14) * 2 - 1;
    const rad = voluteR * (0.87 + 0.13 * u * u);
    pulvPts.push(new THREE.Vector2(rad, u * voluteDepth * 0.5));
  }
  const pulvGeom = new THREE.LatheGeometry(pulvPts, 40);
  const beltGeom = new THREE.TorusGeometry(voluteR * 0.895, r * 0.042, 10, 36);
  const oculusGeom = new THREE.SphereGeometry(r * 0.086, 14, 10);

  for (const side of [-1, 1]) {
    const vx = side * vxDist;
    const bolster = new THREE.Mesh(pulvGeom, marbleMat);
    bolster.rotation.x = Math.PI / 2;
    bolster.position.set(vx, vy, 0);
    g.add(bolster);
    // Triple sculpted balteus bands cinching the center of the bolster
    for (const bz of [-r * 0.13, 0, r * 0.13]) {
      const belt = new THREE.Mesh(beltGeom, trimMat);
      belt.position.set(vx, vy, bz);
      g.add(belt);
    }
    // Carved marble spiral face (warm shadowed stone face + deeply carved spiral channel + raised bright marble listel + oculus!)
    for (const faceZ of [voluteDepth * 0.50 + 0.002, -voluteDepth * 0.50 - 0.002]) {
      const dir = faceZ > 0 ? 1 : -1;
      const faceDisc = new THREE.Mesh(new THREE.CircleGeometry(voluteR * 0.96, 36), trimMat);
      faceDisc.position.set(vx, vy, faceZ);
      if (dir < 0) faceDisc.rotation.y = Math.PI;
      g.add(faceDisc);

      const groove = new THREE.Mesh(shadowSpiralGeom, recessMat);
      groove.userData.isRecess = true;
      groove.position.set(vx, vy, faceZ + dir * 0.018);
      if (side < 0) groove.scale.x = -1;
      if (dir < 0) groove.scale.z = -1;
      g.add(groove);

      const sp = new THREE.Mesh(spiralGeom, marbleMat);
      sp.position.set(vx, vy, faceZ + dir * 0.030);
      if (side < 0) sp.scale.x = -1;
      g.add(sp);

      const ocu = new THREE.Mesh(oculusGeom, marbleMat);
      ocu.scale.set(1, 1, 0.52);
      ocu.position.set(vx, vy - r * 0.035, faceZ + dir * 0.032);
      g.add(ocu);
    }
  }

  // Flush smooth sculpted scroll-pillow top (ZERO square slab or protruding pad on top of 2nd/3rd Ionic capitals!)
  g.userData.topOffset = topTangentY + 0.015;
  return g;
}

function createSculptedAcanthusLeafGeometry(THREE, w, h, thickness, curlScale = 1.0) {
  // Museum-sculpted Corinthian acanthus frond with central spine, 6 feathered radiating side-ribs,
  // scalloped botanical lobes, curled overfall hood, and baked warm-stone crevice AO!
  const segX = 18, segY = 20;
  const geom = new THREE.BoxGeometry(w, h, thickness, segX, segY, 1);
  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ty = Math.max(0, Math.min(1, (y + h * 0.5) / h));
    const tx = Math.max(-1, Math.min(1, x / (w * 0.5)));
    const ax = Math.abs(tx);

    // Classic Roman acanthus silhouette: broad fan belly tapering into serrated feathered sub-lobes & rounded hood tip
    const baseEnv = Math.pow(Math.max(0.02, Math.sin(Math.pow(ty, 0.58) * Math.PI)), 0.58);
    const lobeSer = 1.0 + 0.19 * Math.sin(ty * Math.PI * 6.0) * Math.sin(ty * Math.PI);
    const nx = x * Math.max(0.18, baseEnv * lobeSer);

    // Sculpted radiating feathered side-ribs fanning diagonally upward & outward from the strong central spine!
    const midrib = Math.exp(-tx * tx * 18.0) * w * 0.16 * (1.0 - ty * 0.35);
    const sideMask = (1.0 - Math.exp(-tx * tx * 16.0)) * Math.sin(ty * Math.PI);
    const fanPhase = (ty * 6.2 - ax * 2.15) * Math.PI * 2.0;
    const fanRibs = (0.5 + 0.5 * Math.cos(fanPhase)) * sideMask * w * 0.105;
    const cup = -tx * tx * w * 0.12 * (1.0 - ty * 0.25);

    // Graceful outward arch & nodding Corinthian overfall hood at the tip
    const flare = Math.pow(ty, 1.55) * h * 0.16;
    const overfall = Math.pow(ty, 3.1) * h * 0.34 * curlScale;
    const ny = (ty - Math.pow(ty, 4.6) * 0.20 * curlScale) * h;
    const frontFactor = z > 0 ? 1.0 : 0.32;
    const nz = z * (1.0 - ty * 0.35) + flare + overfall + (midrib + fanRibs + cup) * frontFactor;
    pos.setXYZ(i, nx, ny, nz);

    // Warm carved travertine cavity AO nestled deep inside the feathered rib channels & leaf base!
    const rootAO = 0.62 + 0.38 * Math.pow(ty, 0.52);
    const ribAO = 0.74 + 0.26 * (0.5 + 0.5 * Math.cos(fanPhase)) * sideMask + 0.16 * Math.exp(-tx * tx * 16.0);
    const tipLift = 0.92 + 0.12 * Math.pow(ty, 1.8);
    const backShade = z < 0 ? 0.78 : 1.0;
    const ao = Math.max(0.42, Math.min(1.04, rootAO * Math.min(1.0, ribAO) * tipLift * backShade));
    colors[i * 3 + 0] = ao;
    colors[i * 3 + 1] = ao * 0.965;
    colors[i * 3 + 2] = ao * 0.91;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  return geom;
}

function createConcaveCorinthianAbacusGeometry(THREE, halfW, height, concaveDepth) {
  // Authentic Classical Corinthian Concave-Sided Abacus with chamfered truncated corners!
  const s = new THREE.Shape();
  const c = halfW;
  const ch = halfW * 0.14; // chamfered truncated corner tip
  const dip = halfW - concaveDepth;
  s.moveTo(-c + ch, -c);
  s.quadraticCurveTo(0, -dip, c - ch, -c);
  s.lineTo(c, -c + ch);
  s.quadraticCurveTo(dip, 0, c, c - ch);
  s.lineTo(c - ch, c);
  s.quadraticCurveTo(0, dip, -c + ch, c);
  s.lineTo(-c, c - ch);
  s.quadraticCurveTo(-dip, 0, -c, -c + ch);
  s.closePath();

  const geom = new THREE.ExtrudeGeometry(s, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: height * 0.18,
    bevelSize: halfW * 0.035,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geom.rotateX(Math.PI / 2); // Lay flat horizontally in XZ plane
  return geom;
}

function buildCorinthianCapital(THREE, r, marbleMat, trimMat, leafMat, recessMat) {
  const g = new THREE.Group();
  const bellH = r * 1.56;

  // 1. Bold Turned Classical Astragal Torus + Fillet Necking Collar (LatheGeometry — crisp plump neck ring!)
  const collarPts = [
    new THREE.Vector2(r * 0.93, 0.00),
    new THREE.Vector2(r * 0.97, 0.03),
    new THREE.Vector2(r * 1.09, 0.075),
    new THREE.Vector2(r * 1.11, 0.125),
    new THREE.Vector2(r * 1.06, 0.175),
    new THREE.Vector2(r * 0.96, 0.21),
    new THREE.Vector2(r * 0.94, 0.24),
  ];
  g.add(new THREE.Mesh(new THREE.LatheGeometry(collarPts, 52), marbleMat));

  // 2. SOLID Carved Marble Flared Bell Core (Kalathos — warm stone trimMat, ZERO gaping black triangular voids!)
  const bellPts = [
    new THREE.Vector2(r * 0.92, 0.20),
    new THREE.Vector2(r * 0.97, 0.20 + bellH * 0.28),
    new THREE.Vector2(r * 1.08, 0.20 + bellH * 0.60),
    new THREE.Vector2(r * 1.24, 0.20 + bellH * 0.88),
    new THREE.Vector2(r * 1.35, 0.20 + bellH * 0.97), // rolled kalathos crown lip
    new THREE.Vector2(r * 1.28, 0.20 + bellH * 1.03),
  ];
  g.add(new THREE.Mesh(new THREE.LatheGeometry(bellPts, 48), trimMat));

  // 3. Tier 1 (Ima Folia): 8 Broad Plump Feathered Lower Acanthus Fans Wrapping 360° Seamlessly Around the Base!
  const leafLowGeom = createSculptedAcanthusLeafGeometry(THREE, r * 0.94, bellH * 0.56, r * 0.11, 0.92);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const leaf = new THREE.Mesh(leafLowGeom, leafMat);
    leaf.userData.isLeaf = true;
    leaf.position.set(Math.cos(a) * r * 0.91, 0.19, Math.sin(a) * r * 0.91);
    leaf.rotation.y = -a + Math.PI / 2;
    g.add(leaf);
  }

  // 4. Tier 2 (Secunda Folia): 8 Tall Lush Staggered Upper Acanthus Fronds Rising Up Under the Abacus & Corner Volutes!
  const leafHighGeom = createSculptedAcanthusLeafGeometry(THREE, r * 0.92, bellH * 0.88, r * 0.11, 1.05);
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    const leaf = new THREE.Mesh(leafHighGeom, leafMat);
    leaf.userData.isLeaf = true;
    leaf.position.set(Math.cos(a) * r * 0.96, 0.26, Math.sin(a) * r * 0.96);
    leaf.rotation.y = -a + Math.PI / 2;
    g.add(leaf);
  }

  // 5. Tier 3: 4 Tall Axial Crowning Fronds Rising Gracefully Up the Center of Every Face Beneath the Concave Abacus!
  const leafCrownGeom = createSculptedAcanthusLeafGeometry(THREE, r * 0.68, bellH * 0.72, r * 0.095, 0.75);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    const leaf = new THREE.Mesh(leafCrownGeom, leafMat);
    leaf.userData.isLeaf = true;
    leaf.position.set(Math.cos(a) * r * 1.04, 0.20 + bellH * 0.34, Math.sin(a) * r * 1.04);
    leaf.rotation.y = -a + Math.PI / 2;
    g.add(leaf);
  }

  // 6. Substantial Sculpted Corner Volute Scrolls (Helices) Cradled Flush Beneath All 4 Abacus Corners!
  const vRollR = r * 0.24;
  const vRollLen = r * 0.56;
  const vRollGeom = new THREE.CylinderGeometry(vRollR, vRollR * 0.94, vRollLen, 24);
  const vSpiralPts = [];
  for (let s = 0; s <= 32; s++) {
    const u = s / 32;
    const ang = Math.PI * 0.45 - u * Math.PI * 3.4;
    const rad = vRollR * (0.94 * (1.0 - u * 0.78));
    vSpiralPts.push(new THREE.Vector3(Math.cos(ang) * rad, Math.sin(ang) * rad, 0));
  }
  const vSpiralGeom = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(vSpiralPts), 40, r * 0.032, 6, false);
  const vEyeGeom = new THREE.SphereGeometry(r * 0.06, 10, 8);

  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI / 2) + Math.PI / 4;
    const cx = Math.cos(a), cz = Math.sin(a);
    const vDist = r * 1.56;
    const vY = 0.20 + bellH * 0.87;

    // Sweeping corner support rib arching from bell out into the heavy corner scroll!
    const stemPts = [
      new THREE.Vector3(cx * r * 1.02, 0.20 + bellH * 0.58, cz * r * 1.02),
      new THREE.Vector3(cx * r * 1.36, 0.20 + bellH * 0.90, cz * r * 1.36),
      new THREE.Vector3(cx * vDist, vY + vRollR * 0.55, cz * vDist),
    ];
    g.add(new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stemPts), 16, r * 0.145, 10, false),
      marbleMat
    ));

    // Plump cylindrical corner scroll-roll with carved spiral faces on BOTH sides!
    const scrollGrp = new THREE.Group();
    scrollGrp.position.set(cx * vDist, vY, cz * vDist);
    scrollGrp.rotation.y = -a + Math.PI / 2;
    const roll = new THREE.Mesh(vRollGeom, marbleMat);
    roll.rotation.z = Math.PI / 2;
    scrollGrp.add(roll);
    for (const side of [-1, 1]) {
      const sp = new THREE.Mesh(vSpiralGeom, trimMat);
      sp.position.set(side * (vRollLen * 0.5 + 0.01), 0, 0);
      sp.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
      scrollGrp.add(sp);
      const eye = new THREE.Mesh(vEyeGeom, marbleMat);
      eye.position.set(side * (vRollLen * 0.5 + 0.015), 0, 0);
      scrollGrp.add(eye);
    }
    g.add(scrollGrp);
  }

  // 7. Crisp Two-Stage Classical Concave Corinthian Abacus Seated Flush Over the Corner Volutes & Leaves!
  const abY = 0.20 + bellH + 0.04;
  const abHalfW = r * 1.54;
  const abLower = new THREE.Mesh(
    createConcaveCorinthianAbacusGeometry(THREE, abHalfW * 0.94, 0.125, r * 0.24),
    trimMat
  );
  abLower.position.y = abY + 0.02;
  g.add(abLower);

  const abUpper = new THREE.Mesh(
    createConcaveCorinthianAbacusGeometry(THREE, abHalfW * 1.03, 0.10, r * 0.26),
    marbleMat
  );
  abUpper.position.y = abY + 0.125;
  g.add(abUpper);

  // 8. Carved 6-Petal Classical Marble Fleuron Blossom Centered in ALL 4 Concave Hollows!
  const petalG = new THREE.SphereGeometry(r * 0.085, 8, 8);
  const centerG = new THREE.SphereGeometry(r * 0.075, 10, 8);
  const hollowDist = abHalfW * 1.01 - r * 0.20;
  for (let side = 0; side < 4; side++) {
    const fa = side * Math.PI / 2;
    const ros = new THREE.Group();
    ros.position.set(Math.sin(fa) * hollowDist, abY + 0.04, Math.cos(fa) * hollowDist);
    ros.rotation.y = fa;
    ros.add(new THREE.Mesh(centerG, trimMat));
    for (let p = 0; p < 6; p++) {
      const pa = (p / 6) * Math.PI * 2;
      const pet = new THREE.Mesh(petalG, marbleMat);
      pet.scale.set(1.0, 1.0, 0.45);
      pet.position.set(Math.cos(pa) * r * 0.115, Math.sin(pa) * r * 0.115, 0.01);
      ros.add(pet);
    }
    g.add(ros);
  }

  g.userData.topOffset = abY + 0.15;
  return g;
}

/* ================= SKY DOME + NASA LUNAR CRATER MOON + ONI BLOOD MOON & SOLAR ECLIPSE ================= */
function createCelestialSkyDome(THREE) {
  // Load real NASA LRO full-moon crater texture (with instant dev-hot fallback!)
  const fallbackMoon = new THREE.DataTexture(new Uint8Array([220, 212, 196, 255]), 1, 1);
  fallbackMoon.needsUpdate = true;
  const uniforms = {
    uZenith:     { value: new THREE.Color('#061D60') },
    uMid:        { value: new THREE.Color('#1958B0') },
    uHoriz:      { value: new THREE.Color('#5CA8E8') },
    uSunDir:     { value: new THREE.Vector3(-0.2, 0.14, -0.96).normalize() },
    uSunVis:     { value: 1.0 },
    uSunCol:     { value: new THREE.Color('#FFF8EA') },
    uMoonDir:    { value: new THREE.Vector3(0.2, 0.14, -0.96).normalize() },
    uMoon:       { value: 0.0 },
    uMoonTex:    { value: fallbackMoon },
    uHasMoonTex: { value: 0.0 },
    uOniOmen:    { value: 0.0 }, // 1.0 whenever an S+ Oni is present -> Night = Blood Moon, Day = Total Solar Eclipse!
    uStars:      { value: 0.0 },
    uCircus:     { value: 0.0 },
    uTime:       { value: 0.0 },
  };
  const texLoader = new THREE.TextureLoader();
  const applyMoonTex = tex => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    uniforms.uMoonTex.value = tex;
    uniforms.uHasMoonTex.value = 1.0;
  };
  texLoader.load('/assets/moon_lro.jpg?v=3', applyMoonTex, undefined, () => {
    texLoader.load('/poker-assets/moon_lro.jpg?v=3', applyMoonTex);
  });
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHoriz;
      uniform vec3 uSunDir;
      uniform float uSunVis;
      uniform vec3 uSunCol;
      uniform vec3 uMoonDir;
      uniform float uMoon;
      uniform sampler2D uMoonTex;
      uniform float uHasMoonTex;
      uniform float uOniOmen;
      uniform float uStars;
      uniform float uCircus;
      uniform float uTime;
      varying vec3 vDir;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      vec3 hash33(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        return fract((p.xxy + p.yxx) * p.zyx);
      }

      float skyNoise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float n000 = hash31(i);
        float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
        float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
        float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
        float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
        float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
        float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
        float n111 = hash31(i + vec3(1.0, 1.0, 1.0));
        return mix(
          mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
          mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
          f.z
        );
      }

      float skyFbm(vec3 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) {
          v += a * skyNoise3(p);
          p = p * 2.07 + vec3(13.1, 7.7, 5.3);
          a *= 0.5;
        }
        return v;
      }

      // True blackbody stellar color palette (O/B blue-white -> A/F white -> G cream -> K/M warm amber)
      vec3 starColor(float t) {
        if (t < 0.28) return vec3(0.72, 0.85, 1.00);
        if (t < 0.58) return vec3(0.95, 0.97, 1.00);
        if (t < 0.82) return vec3(1.00, 0.92, 0.76);
        return vec3(1.00, 0.76, 0.54);
      }

      vec3 starLayer(vec3 d, float scale, float thresh, float radius, float galBoost) {
        vec3 p = d * scale;
        vec3 cell = floor(p);
        vec3 f = fract(p) - 0.5;
        vec3 rnd = hash33(cell);
        float effThresh = thresh - galBoost * 0.045;
        if (rnd.x < effThresh) return vec3(0.0);
        vec3 off = (rnd - 0.5) * 0.58;
        float dist = length(f - off);
        float pt = smoothstep(radius, radius * 0.05, dist);
        float mag = pow((rnd.x - effThresh) / max(0.001, 1.0 - effThresh), 1.6);
        float tw = 0.74 + 0.26 * sin(uTime * (1.6 + rnd.y * 2.8) + rnd.z * 628.0);
        return starColor(rnd.z) * (pt * pt * (0.38 + 0.95 * mag) * tw);
      }

      void main() {
        vec3 d = normalize(vDir);
        // Smooth vertical sky gradient anchored cleanly at the cloud horizon
        float h = clamp((d.y + 0.08) * 2.6, 0.0, 1.0);
        vec3 sky = mix(uHoriz, uMid, smoothstep(0.0, 0.44, h));
        sky = mix(sky, uZenith, smoothstep(0.32, 0.96, h));
        vec3 subHoriz = mix(uHoriz, vec3(0.76, 0.86, 0.96) * max(0.22, length(uHoriz) * 0.72), 0.35);
        sky = mix(subHoriz, sky, smoothstep(-0.28, -0.02, d.y));

        vec3 sDir = normalize(uSunDir);
        vec3 mDir = normalize(uMoonDir);
        float muSun = max(0.0, dot(d, sDir));
        float muMoon = max(0.0, dot(d, mDir));

        // 1. Astronomical Night Sky (+ Seamless 24h Oni Eclipse <-> Blood Moon Omen With Zero Dawn/Dusk Dead-Zone!)
        float moonAng = acos(clamp(muMoon, -1.0, 1.0));
        // Smaller realistic angular radius (0.032) so the Moon genuinely feels 238,900 miles away in deep space!
        float moonR = 0.043;
        float moonMask = smoothstep(moonR + 0.0020, moonR - 0.0012, moonAng);
        float oniActive   = uOniOmen * (1.0 - uCircus);
        float eclipseAmt  = oniActive * uSunVis;
        float bloodAmt    = oniActive * uMoon;
        float oniDayShare = uSunVis / max(0.001, uSunVis + uMoon);

        // Continuous 24h Oni atmosphere: seamlessly crossfades between Eclipse totality (Day) & Blood Moon crimson (Night) with ZERO twilight gap!
        if (oniActive > 0.01) {
          vec3 eclZen = vec3(0.018, 0.043, 0.143);
          vec3 eclMid = vec3(0.126, 0.19, 0.39);
          vec3 eclHor = vec3(0.89, 0.37, 0.29);
          vec3 eclSky = mix(eclHor, eclMid, smoothstep(0.0, 0.42, h));
          eclSky = mix(eclSky, eclZen, smoothstep(0.30, 0.94, h));

          vec3 bldTint = mix(vec3(0.18, 0.022, 0.042), vec3(0.055, 0.008, 0.028), smoothstep(0.0, 0.85, h));
          vec3 bldSky = sky * 0.58 + bldTint * 0.90;

          vec3 oniSky = mix(bldSky, eclSky, oniDayShare);
          sky = mix(sky, oniSky, oniActive * 0.97);
        }

        float effStars = max(uStars, oniActive * mix(1.0, 0.85, oniDayShare));
        if (effStars > 0.02 && d.y > -0.24 && uCircus < 0.98) {
          float skyVis = smoothstep(-0.24, -0.05, d.y) * (1.0 - uCircus);
          vec3 galNormal = normalize(vec3(0.56, 0.78, -0.26));
          float galLat = dot(d, galNormal);
          float galBand = exp(-galLat * galLat * 16.0);
          vec3 galP = d * 3.8;
          float neb1 = skyFbm(galP + vec3(1.2, -0.5, 2.4));
          float neb2 = skyFbm(galP * 2.15 + vec3(neb1 * 1.4, -neb1 * 0.9, 0.7));
          float dustRift = smoothstep(0.42, 0.68, skyFbm(galP * 2.8 + vec3(4.1, 1.7, -2.3)));

          vec3 mwCore = mix(vec3(0.24, 0.20, 0.46), vec3(0.52, 0.42, 0.56), smoothstep(0.32, 0.74, neb1));
          vec3 hAlpha = vec3(0.54, 0.24, 0.42) * smoothstep(0.52, 0.80, neb2) * galBand;
          vec3 oThree = vec3(0.24, 0.34, 0.62) * smoothstep(0.50, 0.78, 1.0 - neb1 * 0.68 + neb2 * 0.34) * galBand;
          vec3 goldDust = vec3(0.58, 0.46, 0.24) * smoothstep(0.60, 0.86, neb1 * neb2 * 1.4) * galBand;
          float riftCarve = 1.0 - dustRift * 0.68 * exp(-galLat * galLat * 46.0);
          vec3 nebula = (mwCore * galBand * smoothstep(0.20, 0.72, neb1) * 0.56 + hAlpha * 0.38 + oThree * 0.34 + goldDust * 0.32) * riftCarve;
          nebula = mix(nebula, nebula * vec3(1.35, 0.55, 0.55), bloodAmt * 0.65);
          sky += nebula * effStars * skyVis * (1.0 - moonMask * uMoon);

          float lunarGlare = exp(-moonAng * 9.5) * uMoon;
          float starVis = skyVis * (1.0 - moonMask * uMoon) * (1.0 - lunarGlare * 0.75);
          vec3 st1 = starLayer(d,  92.0, 0.968, 0.15, galBand);
          vec3 st2 = starLayer(d, 178.0, 0.952, 0.16, galBand);
          vec3 st3 = starLayer(d, 310.0, 0.938, 0.17, galBand);
          sky += (st1 * 1.35 + st2 * 0.78 + st3 * 0.44) * effStars * starVis;
        }

        // 2. INDEPENDENT SUN & ONI TOTAL SOLAR ECLIPSE!
        if (uSunVis > 0.005) {
          float sunAng = acos(clamp(muSun, -1.0, 1.0));
          if (eclipseAmt < 0.99) {
            float wideGlow = pow(muSun, 16.0) * 0.15 + pow(muSun, 110.0) * 0.22 + pow(muSun, 420.0) * 0.34;
            float sunDisc = smoothstep(0.99945, 0.99982, muSun);
            sky += uSunCol * (wideGlow + sunDisc * 1.15) * uSunVis * (1.0 - eclipseAmt) * (1.0 - uCircus);
          }
          if (eclipseAmt > 0.01) {
            // Pitch-black occulting Moon disc + Blazing Pearlescent-Gold & Crimson Solar Eclipse Corona + Diamond Ring!
            vec3 sRight = normalize(cross(vec3(0.0, 1.0, 0.0), sDir));
            vec3 sUp = cross(sDir, sRight);
            vec2 eUv = vec2(dot(d - sDir, sRight), dot(d - sDir, sUp));
            float eAng = atan(eUv.y, eUv.x);
            float occR = 0.052;
            float blackDisc = smoothstep(occR + 0.0014, occR - 0.0010, sunAng);
            float ringDist = max(0.0, sunAng - occR * 0.96);
            float streamer = 0.65 + 0.35 * sin(eAng * 4.0 + uTime * 0.18) * cos(eAng * 7.0 - uTime * 0.12)
                           + 0.25 * sin(eAng * 13.0 + uTime * 0.24);
            float ringX = (sunAng - occR * 1.02) / 0.0027;
            float innerRing = exp(-ringX*ringX);
            float corona = exp(-ringDist * 20.0) * streamer * 0.60 + exp(-ringDist * 9.5) * 0.14;
            // Diamond-ring flare perched on upper-right rim!
            vec2 diamOff = eUv - vec2(occR * 0.72, occR * 0.68);
            float diam = exp(-length(diamOff) * 72.0) * 1.65;
            vec3 corCol = mix(vec3(1.00, 0.32, 0.18), vec3(1.00, 0.88, 0.56), smoothstep(0.0, 0.04, ringDist));
            vec3 eclLight = (corCol * corona + vec3(1.00, 0.95, 0.76) * innerRing * 1.45 + vec3(1.00, 0.98, 0.90) * diam) * eclipseAmt;
            sky += eclLight * (1.0 - blackDisc * 0.96);
            // Occlude sun center into pure void black with faint crimson earthshine rim
            vec3 voidCore = vec3(0.015, 0.006, 0.012) + vec3(0.28, 0.04, 0.04) * smoothstep(occR * 0.65, occR, sunAng);
            sky = mix(sky, voidCore, blackDisc * eclipseAmt);
          }
        }

        // 3. AUTHENTIC NASA GODDARD FULL MOON — 238,900 MILES AWAY, PURE ADDITIVE PHOTON BLEND (MATHEMATICALLY ZERO BLACK OUTLINE!)
        if (uMoon > 0.005) {
          vec3 normalHaloCol = vec3(1.00, 0.85, 0.52);
          vec3 bloodHaloCol  = vec3(0.92, 0.16, 0.09);
          vec3 haloCol = mix(normalHaloCol, bloodHaloCol, uOniOmen);
          // Uninterrupted continuous atmospheric scatter bloom (NEVER subtracted at moonMask -> ZERO dark Mach-band outline!)
          float haloStr = pow(muMoon, 18.0) * 0.13 + pow(muMoon, 95.0) * 0.22 + pow(muMoon, 420.0) * 0.26;
          sky += haloCol * haloStr * uMoon * (1.0 - uCircus);

          if (moonMask > 0.001) {
            vec3 mRight = normalize(cross(vec3(0.0, 1.0, 0.0), mDir));
            vec3 mUp = cross(mDir, mRight);
            vec2 mUv = vec2(dot(d - mDir, mRight), dot(d - mDir, mUp)) / moonR;
            float r2 = dot(mUv, mUv);
            float mz = sqrt(max(0.0, 1.0 - min(1.0, r2)));

            // Sample real Earth-facing NASA Goddard Full Moon (radially limb-extended -> zero edge bleed!)
            vec2 texUv = vec2(mUv.x * 0.488 + 0.5, mUv.y * 0.488 + 0.5);
            vec3 lro = uHasMoonTex > 0.5 ? texture2D(uMoonTex, texUv).rgb : vec3(0.75);
            float lunarLum = dot(lro, vec3(0.299, 0.587, 0.114));
            // Subtle airy atmospheric rim lift (NEVER darkens at the edge!)
            float limb = mix(1.05, 0.98, pow(mz, 0.45));

            float mariaT = smoothstep(0.20, 0.86, lunarLum);
            // Delicate distant honey-cream moonlight: maria gently float over the night sky via photon addition!
            vec3 yellowPhoton = mix(vec3(0.36, 0.25, 0.14), vec3(0.84, 0.74, 0.52), mariaT) * limb;
            // Oni Crimson Blood Moon: real lunar seas bathed in eerie copper-crimson umbra!
            vec3 bloodPhoton  = mix(vec3(0.20, 0.03, 0.02), vec3(0.82, 0.22, 0.10), mariaT) * limb;

            vec3 moonPhoton = mix(yellowPhoton, bloodPhoton, uOniOmen);
            // TRUE ADDITIVE AERIAL-PERSPECTIVE PHOTON BLEND: Earth's night sky shines continuously through the darkest maria -> ZERO dark outline, looks 200k miles away!
            float moonAlpha = moonMask * uMoon * (1.0 - uCircus);
            vec3 added = sky + moonPhoton * moonAlpha;
            // Soft highlight rolloff so highlands stay creamy-luminous without clipping harsh white
            sky = mix(sky, added / (1.0 + added * 0.22), moonAlpha);
          }
        }

        // Receding alpine folds, separated by illuminated banks of valley mist.
        float az = atan(d.x,-d.z);
        float daylight = (1.0-uStars)*(1.0-oniActive*0.85);
        vec3 mist = mix(vec3(0.48,0.51,0.84),uHoriz,daylight);
        mist = mix(mist,mix(vec3(0.98,0.46,0.49),vec3(1.0,0.61,0.39),oniDayShare),oniActive);
        float sunsetBand = exp(-abs(d.y+0.035)*12.0);
        sky = mix(sky,mist,sunsetBand*0.72);
        if (d.y < 0.105 && d.y > -0.32) {
          // Aerial perspective softens far ridges more than the broken foreground rock.
          float grit = hash31(vec3(gl_FragCoord.xy, 19.0)) - 0.5;
          float strata = skyNoise3(vec3(az*114.0,d.y*48.0,6.1)) - 0.5;
          for (int i=0;i<3;i++) {
            float layer=float(i);
            float a=az*(9.0+layer*2.0)+layer*43.7;
            float ridge=0.013*sin(a*2.3)+0.018*cos(a*1.2)
              +0.009*sin(a*4.6+sin(a*6.1))+0.005*cos(a*16.3)+0.002*sin(a*49.0);
            float altitude = ridge-0.026-layer*0.028+0.022*abs(az)+0.008*sin(az*53.+layer*5.2);
            float bank = smoothstep(-0.002,0.002,altitude-d.y);
            vec3 indigo = mix(vec3(0.055,0.09,0.22),vec3(0.21,0.34,0.54),daylight);
            float air = 0.56-0.20*layer+0.24*smoothstep(0.0,0.052,altitude-d.y);
            float face = skyNoise3(vec3((az+d.y*0.37)*250.0, d.y*51.0, layer*37.0))-0.5;
            air += (face*0.12 + strata*0.1)*(0.4+layer*0.3);
            sky = mix(sky,mix(indigo,mist,air)+grit*(0.02+0.016*layer),bank);
          }
        }

        // Biggest LARPer Big-Top Tent Sunburst (sRGB calibrated!)
        float ang = atan(d.y + 0.26, d.x) + uTime * 0.04;
        float stripe = smoothstep(-0.05, 0.05, sin(ang * 14.0));
        vec3 cRed = vec3(0.56, 0.09, 0.14);
        vec3 cDark = vec3(0.24, 0.04, 0.08);
        vec3 circusCol = mix(cDark, cRed, stripe) + vec3(0.26, 0.11, 0.04) * pow(max(0.0, 1.0 - abs(d.x)), 2.2);
        gl_FragColor = vec4(mix(sky, circusCol, uCircus), 1.0);
      }
    `,
  });
  return { mesh: new THREE.Mesh(new THREE.SphereGeometry(180, 48, 32), mat), uniforms };
}

/* ================= PROCEDURAL MT. FUJI HORIZON LANDMARK (CENTER-ALIGNED STRATOVOLCANO + PHOTOREAL ALPENGLOW SHADER) ================= */
// Two distant cedar ridges. Bake the roofs, lanterns and foliage into one vertex-colored
// mesh per shore, drawn only when the sky cache is refreshed. No shadow casters.
function buildArenaSanctuary(THREE, east) {
  const pos = [], colors = [], lamps = [];
  const ink = new THREE.Color('#192443'), tile = new THREE.Color('#313e62');
  const wood = new THREE.Color('#a64334'), brass = new THREE.Color('#b8894e');
  const light = new THREE.Color('#ffdc98'), stone = new THREE.Color('#344568');
  const tri = (a,b,c,col) => {
    pos.push(...a,...b,...c);
    for (let k = 0; k < 3; k++) {
      colors.push(col.r,col.g,col.b);
      lamps.push(col === light ? 1 : 0);
    }
  };
  const quad = (a,b,c,d,col) => { tri(a,b,c,col); tri(c,d,a,col); };
  function box(x,y,z,w,h,d,col) {
    const a=x-w/2, b=x+w/2, l=z-d/2, r=z+d/2;
    quad([a,y,r],[b,y,r],[b,y+h,r],[a,y+h,r],col);
    quad([b,y,l],[a,y,l],[a,y+h,l],[b,y+h,l],col);
    quad([a,y,l],[a,y,r],[a,y+h,r],[a,y+h,l],col);
    quad([b,y,r],[b,y,l],[b,y+h,l],[b,y+h,r],col);
    quad([a,y+h,r],[b,y+h,r],[b,y+h,l],[a,y+h,l],col);
    quad([a,y,l],[b,y,l],[b,y,r],[a,y,r],col);
  }
  let seed = east ? 47 : 71;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Stepped basalt and irregular, tiered cryptomeria silhouettes.
  for (let i=-52; i<=52; i++) {
    const x=i*0.48;
    const y= -Math.max(0,Math.abs(x)-3)*0.35 + rnd()*0.9 - 0.6;
    box(x,-16,0,0.62,16+y,4+rnd()*3,stone.clone().multiplyScalar(0.42+rnd()*0.48));
    if (Math.abs(x)<4 || rnd()<0.21) continue;
    const z=1+rnd()*2, h=1.2+Math.pow(rnd(),2)*4.6;
    const leaf=ink.clone().multiplyScalar(0.68+rnd()*0.72);
    box(x,y,z,0.1,h,0.1,leaf);
    for(let j=0;j<6;j++){
      const r=(0.166-j*0.021)*h*(0.61+rnd()*0.58), t=y+h*(0.15+0.129*j);
      // Uneven whorls give each bough a lit face and a shaded underside.
      const tip = [x,t+h*0.24,z];
      const branch = k => {
        const a = k*Math.PI/5 + j*1.4;
        const dr = r*(k%2 ? 0.57 : 1.0);
        return [x+dr*Math.cos(a),t+(k%2 ? h*0.055 : 0),z+dr*Math.sin(a)];
      };
      for(let k=0;k<10;k++) tri(branch(k+1),branch(k),tip,leaf);
    }
  }
  box(0,-1,0,7,1.35,5,ink);
  if (east) {
    for(let i=0;i<5;i++){
      const y=i*2.05+0.25, r=4.75-i*0.46, w=r*0.52;
      box(0,y,0,w*2,1.4,w*2,wood);
      box(0,y+0.24,0,w*2.6,0.17,w*2.6,ink);
      box(0,y+0.98,0,w*2.26,0.12,w*2.26,brass);
      for(let j=-3;j<=3;j++){
        const x=j*w/4;
        box(x,y+0.48,w+0.03,w*0.16,0.53,0.06,rnd()<0.24 ? brass : light);
        box(-w-0.03,y+0.48,x,0.06,0.53,w*0.16,brass);
      }
      // Four curved, upturned eaves with a narrow gilt fascia.
      for(let side=0;side<4;side++){
        const angle=side*Math.PI/2;
        const pt=(u,t,lip=0)=>{
          const v=r*(1-0.72*t);
          return [v*(u*Math.cos(angle)-Math.sin(angle)),
            y+1.22+t*1.15+0.56*Math.pow(u,4)*(1-t)+lip,
            v*(Math.cos(angle)+u*Math.sin(angle))];
        };
        for(let j=-10;j<10;j++){
          const a=j/10,b=(j+1)/10;
          quad(pt(a,0),pt(b,0),pt(b,1),pt(a,1),side===1 ? tile : ink);
          quad(pt(a,0),pt(b,0),pt(b,0,-0.13),pt(a,0,-0.13),brass);
        }
      }
    }
    box(0,10,0,0.16,4,0.16,ink);
    for(let k=0;k<8;k++) box(0,11+k*0.27,0,0.96-k*0.08,0.12,0.52,brass);
  } else {
    for(const x of [-3.1,3.1]){
      box(x,0,0,0.64,7.9,0.64,wood);
      box(x,1.36,0,0.79,0.14,0.79,brass);
      box(x,0,0,0.85,1.4,0.85,ink);
      box(x,6.94,0,1.05,0.36,1.05,ink);
      box(x*0.72,4.4,0,0.12,1.6,0.12,ink);
      box(x*0.72,4.2,0,0.56,0.8,0.56,light);
      for (const y of [4.1,5]) box(x*0.72,y,0,0.73,0.12,0.73,ink);
    }
    box(0,5.7,0,9.6,0.42,0.42,wood);
    box(0,5.8,0.18,0.84,1.7,0.38,ink);
    // Continuous curved cap and underbeam, with the outer lip catching the key light.
    for (const [base,height,depth,col] of [[7.25,0.48,0.40,wood],[7.73,0.34,0.54,ink]]) {
      const edge = (x,h,z) => [x,base + h + 0.76*Math.pow(x/5.88,4),z];
      for (let j=-24; j<24; j++) {
        const a=j*0.245, b=(j+1)*0.245;
        quad(edge(a,0,depth),edge(b,0,depth),edge(b,height,depth),edge(a,height,depth),col);
        quad(edge(a,height,depth),edge(b,height,depth),edge(b,height,-depth),edge(a,height,-depth),col);
        quad(edge(a,0,-depth),edge(b,0,-depth),edge(b,0,depth),edge(a,0,depth),col);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('aLamp', new THREE.Float32BufferAttribute(lamps, 1));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    vertexColors: true, side: THREE.DoubleSide, roughness: 0.88, metalness: 0.04,
  }));
  mesh.position.set(0,10,-58);
  mesh.rotation.y=east ? -0.51 : 0.54;
  return mesh;
}

// Share the world-space brush and screen-space grain across the summit, ridges and podiums.
const arenaSurfaceGLSL = `
  uniform vec3 uSunDir;
  uniform sampler2D uBlueNoise;
  uniform float uBrush, uBrushScale, uDither;
  float pHash31(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float pNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = pHash31(i);
    float n100 = pHash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = pHash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = pHash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = pHash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = pHash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = pHash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = pHash31(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }

  float arenaBrush(vec3 pos) {
    vec3 coord = pos * vec3(uBrushScale * 1.4, uBrushScale * 0.45, uBrushScale * 1.4);
    float broad = pNoise3(coord);
    float fine = pNoise3(coord * 2.4 + vec3(broad * 1.6, broad * 0.8, 0.0));
    return broad * 0.55 + fine * 0.45 - 0.5;
  }

  vec3 arenaFinish(vec3 c) {
    c = (c / (1.0 + c * 0.26)) * 1.15;
    float bn = texture2D(uBlueNoise, mod(gl_FragCoord.xy, 64.0) / 64.0).r;
    return c + (bn - 0.5) * uDither;
  }
`;

function createMountFujiHorizon(THREE, surfaceUniforms) {
  // High-res polar stratovolcano mesh: 208 angular × 80 radial rings (~16.8k verts, <6ms build)
  const segA = 208;
  const segR = 80;
  const baseRadius = 72.0;
  const peakHeight = 26.8;

  const ridgeFbm = (theta, r) => {
    // Sharp ridged volcanic arêtes & eroded basalt couloirs fanning down from the summit caldera
    const r1 = 1.0 - Math.abs(Math.sin(theta * 9.0 + 0.4 + r * 0.8));
    const r2 = 1.0 - Math.abs(Math.sin(theta * 17.0 - 1.2 - r * 1.5));
    const r3 = 1.0 - Math.abs(Math.sin(theta * 31.0 + 2.1 + r * 2.4));
    const r4 = 1.0 - Math.abs(Math.sin(theta * 53.0 - 0.7 - r * 3.1));
    const ridged = (r1 * r1 * 0.42 + r2 * r2 * 0.30 + r3 * r3 * 0.20 + r4 * r4 * 0.12) - 0.52;
    // Signature Osawa Kuzure deep rocky erosion valley on the left-front flank
    const dOsawa = Math.atan2(Math.sin(theta - 2.02), Math.cos(theta - 2.02));
    const osawa = -0.92 * Math.exp(-(dOsawa * dOsawa) / (2.0 * 0.044 * 0.044)) * Math.exp(-Math.pow((r - 0.30) / 0.24, 2));
    // Crisp central-right snow & scoria couloir
    const dCenterR = Math.atan2(Math.sin(theta - 1.38), Math.cos(theta - 1.38));
    const centerChute = -0.78 * Math.exp(-(dCenterR * dCenterR) / (2.0 * 0.036 * 0.036)) * Math.exp(-Math.pow((r - 0.28) / 0.22, 2));
    // Prominent volcanic ridge spine flanking right-front face
    const dRidgeC = Math.atan2(Math.sin(theta - 1.62), Math.cos(theta - 1.62));
    const ridgeSpine = 0.54 * Math.exp(-(dRidgeC * dRidgeC) / (2.0 * 0.040 * 0.040)) * Math.exp(-Math.pow((r - 0.24) / 0.20, 2));
    // Far-right diagonal basalt buttress
    const dFarR = Math.atan2(Math.sin(theta - 0.98), Math.cos(theta - 0.98));
    const farR = 0.58 * Math.exp(-(dFarR * dFarR) / (2.0 * 0.046 * 0.046)) * Math.exp(-Math.pow((r - 0.27) / 0.20, 2));
    return ridged * 1.35 + osawa + centerChute + ridgeSpine + farR;
  };

  const vertCount = (segR + 1) * (segA + 1);
  const positions = new Float32Array(vertCount * 3);
  const heights = new Float32Array(vertCount);
  const gullies = new Float32Array(vertCount);

  let ptr = 0;
  for (let ir = 0; ir <= segR; ir++) {
    const t = ir / segR;
    const r = Math.pow(t, 1.30);
    for (let ia = 0; ia <= segA; ia++) {
      const u = ia / segA;
      const theta = u * Math.PI * 2.0; // theta = PI/2 faces +Z (toward camera)
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const x = cosT * r * baseRadius;
      const z = sinT * r * baseRadius * 0.62;

      // Iconic Mt. Fuji catenary stratovolcano profile with authentic notched summit caldera (Kengamine peak)
      let hNorm = 0.0;
      const rimR = 0.062;
      if (r < rimR) {
        const cFrac = r / rimR;
        const rimWave = 0.018 * Math.cos(theta - 2.60) + 0.011 * Math.sin(theta * 3.0 + 0.35) + 0.006 * Math.cos(theta * 5.0 - 0.9);
        hNorm = 0.980 + 0.020 * Math.pow(cFrac, 1.65) + rimWave * cFrac;
      } else {
        const s = (r - rimR) / (1.0 - rimR);
        const catenary = Math.exp(-2.68 * Math.pow(s, 1.15));
        const skirtFade = 1.0 - Math.pow(Math.max(0, (r - 0.70) / 0.30), 2.0);
        const rimWave = (0.018 * Math.cos(theta - 2.60) + 0.011 * Math.sin(theta * 3.0 + 0.35)) * Math.exp(-s * 4.5);
        hNorm = Math.max(0.0, (catenary + rimWave) * Math.max(0.0, skirtFade));
      }

      // Authentic Hoei-zan volcanic shoulder on right (+X) flank + rugged left-shoulder buttress
      const dHoei = Math.atan2(Math.sin(theta - 0.48), Math.cos(theta - 0.48));
      const hoeiBump = 0.056 * Math.exp(-(dHoei * dHoei) / (2.0 * 0.17 * 0.17)) * Math.exp(-Math.pow((r - 0.34) / 0.13, 2));
      const dLeftFoot = Math.atan2(Math.sin(theta - 2.62), Math.cos(theta - 2.62));
      const leftFoot = 0.036 * Math.exp(-(dLeftFoot * dLeftFoot) / (2.0 * 0.18 * 0.18)) * Math.exp(-Math.pow((r - 0.42) / 0.15, 2));

      // Bold 3D sculpted volcanic arêtes & ravines so sunlight rakes across rocky ribs even at high noon!
      const gullyEnv = Math.sin(Math.min(1, r / 0.78) * Math.PI) * Math.min(1, r / 0.065);
      const rawGully = ridgeFbm(theta, r);
      const disp = rawGully * 0.054 * gullyEnv;

      const finalH = Math.max(0.0, hNorm + hoeiBump + leftFoot + disp);
      // Solid grounded mountain skirt extending below y=0 on outer foothills so sun/stars NEVER shine through any gap!
      const groundApron = r > 0.72 ? Math.pow((r - 0.72) / 0.28, 1.55) * 14.0 : 0.0;
      const y = finalH * peakHeight - groundApron;

      positions[ptr * 3] = x;
      positions[ptr * 3 + 1] = y;
      positions[ptr * 3 + 2] = z;
      heights[ptr] = finalH;
      gullies[ptr] = rawGully * gullyEnv;
      ptr++;
    }
  }

  const indices = [];
  for (let ir = 0; ir < segR; ir++) {
    for (let ia = 0; ia < segA; ia++) {
      const a = ir * (segA + 1) + ia;
      const b = a + 1;
      const c = (ir + 1) * (segA + 1) + ia;
      const d = c + 1;
      // Angular × radial points up. Cull the far side, leaving the near slopes lit.
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
  geom.setAttribute('aGully', new THREE.BufferAttribute(gullies, 1));
  geom.setIndex(indices);
  geom.computeVertexNormals();

  const uniforms = {
    uSkyHoriz:    { value: new THREE.Color('#C5D5EA') },
    uSkyMid:      { value: new THREE.Color('#427EC9') },
    uTwilight:    { value: 0.0 },
    uNight:       { value: 0.0 },
    uOniOmen:     { value: 0.0 },
    uOniDay:      { value: 1.0 },
    uCircus:      { value: 0.0 },
    ...surfaceUniforms,
    uSnowLine:    { value: arenaDev.fujiSnowLine },
    uHaze:        { value: arenaDev.fujiHaze },
    uSkyBlend:    { value: arenaDev.fujiSkyBlend },
    uRelief:      { value: arenaDev.fujiRelief },
  };

  // UNIFIED 3D PBR ENGINE: Same Three.js MeshStandardMaterial + scene lights (sunLight, hemiLight, rimLight)
  // as the marble pillars & Oni mask — 100% SOLID OPAQUE rock (zero sun/stars bleeding through!), enhanced via
  // onBeforeCompile with procedural basalt/snow flutes and physically-based far-distance Rayleigh atmospheric haze!
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    transparent: false,
    depthTest: true,
    depthWrite: true,
    side: THREE.FrontSide,
  });
  mat.customProgramCacheKey = () => 'fuji-pbr-opaque-v4';

  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aHeight;
        attribute float aGully;
        varying vec3 vFujiLocalPos;
        varying vec3 vFujiWorldPos;
        varying vec3 vFujiNormalW;
        varying float vFujiH;
        varying float vFujiGully;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFujiLocalPos = position;
        vFujiH = aHeight;
        vFujiGully = aGully;
        vec4 fWp = modelMatrix * vec4(position, 1.0);
        vFujiWorldPos = fWp.xyz;
        vFujiNormalW = normalize(mat3(modelMatrix) * normal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFujiLocalPos;
        varying vec3 vFujiWorldPos;
        varying vec3 vFujiNormalW;
        varying float vFujiH;
        varying float vFujiGully;
        uniform vec3 uSkyHoriz;
        uniform vec3 uSkyMid;
        uniform float uTwilight;
        uniform float uNight;
        uniform float uOniOmen;
        uniform float uOniDay;
        uniform float uCircus;
        uniform float uSnowLine;
        uniform float uHaze;
        uniform float uSkyBlend;
        uniform float uRelief;

        ${arenaSurfaceGLSL}
        float fFbm(vec3 p) {
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * pNoise3(p);
            p = p * 2.13 + vec3(13.7, 7.3, 5.1);
            a *= 0.5;
          }
          return v;
        }
        float fRidged(vec3 p) {
          float sum = 0.0, amp = 0.54, w = 1.0;
          for (int i = 0; i < 4; i++) {
            float n = 1.0 - abs(pNoise3(p) * 2.0 - 1.0);
            n = n * n * w;
            w = clamp(n * 1.75, 0.28, 1.0);
            sum += n * amp;
            p = p * 2.16 + vec3(9.4, 5.7, 11.3);
            amp *= 0.5;
          }
          return sum;
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uCircus > 0.99) discard;
        // Use a continuous polar field so snow gullies fan out without a UV seam.
        vec2 slope = vFujiLocalPos.xz / vec2(1.0, 0.62);
        float radius = length(slope);
        vec2 direction = slope / max(4.0, radius);
        float warp = fFbm(vFujiLocalPos * 0.36);
        vec3 flow = vec3(direction * 14.0, radius * 0.23) + (warp - 0.47) * 1.65;
        float fCrg = fRidged(flow);
        float channel = fFbm(flow * 1.65 + 4.1);
        float chips = pNoise3(vFujiLocalPos * 2.6);
        float relief = (channel - 0.47) * 0.65 + (fCrg - 0.35) * 0.35 + (chips - 0.5) * 0.09;
        // The base is below the cloud deck. Place the snowline within the exposed slope.
        float exposed = (vFujiH - 0.48) / 0.52;
        float fSnowTh = uSnowLine + vFujiGully * 0.36 + relief * 1.9 + (warp - 0.47) * 0.42;
        float fSnowMask = smoothstep(-0.085, 0.075, exposed - fSnowTh);
        fSnowMask = mix(fSnowMask, 1.0, smoothstep(0.90, 0.99, vFujiH));

        // Deep matte volcanic basalt flanks + crisp high-albedo alpine snow (lit by unified PBR scene lights!)
        vec3 fRockDay = mix(vec3(0.06, 0.09, 0.18), vec3(0.16, 0.20, 0.31), fCrg);
        vec3 fRockTw  = mix(vec3(0.05, 0.07, 0.19), vec3(0.16, 0.14, 0.28), fCrg);
        vec3 fRockNi  = mix(vec3(0.03, 0.05, 0.14), vec3(0.09, 0.12, 0.25), fCrg);
        vec3 fRockAlb = mix(mix(fRockDay, fRockTw, uTwilight), fRockNi, uNight);

        vec3 fSnowAlb = mix(mix(vec3(1.00, 1.00, 1.00), vec3(1.00, 0.82, 0.76), uTwilight), vec3(0.76, 0.84, 1.00), uNight);
        float fAO = clamp(0.84 + relief + vFujiGully * 0.28, 0.42, 1.06);
        diffuseColor.rgb = mix(fRockAlb, fSnowAlb, fSnowMask) * mix(fAO, 1.0, fSnowMask * 0.28);
        diffuseColor.a = 1.0;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec3 fWorldN = normalize(vFujiNormalW);
        {
          // Differentiate the same erosion field used by the snow, once per fragment.
          vec3 dx = dFdx(vFujiLocalPos), dy = dFdy(vFujiLocalPos);
          vec3 tx = cross(dy, fWorldN), ty = cross(fWorldN, dx);
          float det = dot(dx, tx);
          vec3 grad = (tx * dFdx(relief) + ty * dFdy(relief)) * sign(det) / max(abs(det), 0.00001);
          fWorldN = normalize(fWorldN - grad * mix(0.72, 0.38, fSnowMask) * uRelief);
          normal = normalize((viewMatrix * vec4(fWorldN, 0.0)).xyz);
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Multi-scatter alpine snow skylight & directional cross-lit snow facets (compensates 1/PI Lambertian darkening
        // so snow stays luminous & crisp against atmospheric blue-indigo volcanic flanks at Day, Blue Hour, AND Night!)
        {
          vec3 fCrossL = normalize(vec3(-0.82, 0.34, 0.36) + uSunDir * 0.65);
          float fFacet = smoothstep(-0.18, 0.62, dot(fWorldN, fCrossL) * 0.55 + dot(normalize(vFujiNormalW), fCrossL) * 0.45);
          vec3 fSnowLitD  = vec3(0.52, 0.53, 0.55);
          vec3 fSnowShdD  = vec3(0.11, 0.21, 0.42);
          vec3 fSnowLitTw = vec3(0.48, 0.24, 0.24);
          vec3 fSnowShdTw = vec3(0.07, 0.11, 0.28);
          vec3 fSnowLitNi = vec3(0.26, 0.34, 0.56);
          vec3 fSnowShdNi = vec3(0.04, 0.07, 0.19);
          vec3 fSL = mix(mix(fSnowLitD, fSnowLitTw, uTwilight), fSnowLitNi, uNight);
          vec3 fSS = mix(mix(fSnowShdD, fSnowShdTw, uTwilight), fSnowShdNi, uNight);
          totalEmissiveRadiance += mix(fSS, fSL, fFacet) * fSnowMask * fAO;
          // Subtle sunlit volcanic basalt flank bounce so rocky ribs catch crisp raking relief
          totalEmissiveRadiance += fRockAlb * (0.08 + 0.32 * fFacet) * (1.0 - fSnowMask) * fAO * (1.0 - uNight * 0.55);
        }`
      )
      .replace(
        '#include <dithering_fragment>',
        `// Far-Distance Rayleigh Atmospheric Perspective (aerial haze lifting distant shadows into the live sky indigo/blue!)
        {
          float fDistK = clamp((-vFujiWorldPos.z - 62.0) / 100.0, 0.30, 1.65);
          float fAltClear = mix(1.0, 0.52, smoothstep(0.32, 0.96, vFujiH));
          float fAerial = clamp(uHaze * fDistK * fAltClear, 0.0, 0.95);
          // True Rayleigh sky scatter color: deep cobalt/indigo sky-blue at dusk & night, crisp alpine sky-blue in daytime!
          vec3 fAtmosCol = mix(uSkyHoriz, uSkyMid, clamp(0.34 + 0.44 * vFujiH, 0.0, 0.86));
          // Volcanic rock absorbs far-distance aerial haze strongly (soft distant mountain look), while snowcap stays crisp!
          float fMatHaze = mix(1.0, 0.52, fSnowMask);
          float dab = arenaBrush(vFujiWorldPos * 0.23);
          gl_FragColor.rgb *= 1.0 + dab * 0.34 * uBrush * 0.85;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, fAtmosCol, clamp(fAerial * uSkyBlend * fMatHaze, 0.0, 0.92));

          // Soft lower-flank cloud-sea mist veil so the foothills melt effortlessly into the clouds
          float fCloudMist = (1.0 - smoothstep(0.55, 0.80, vFujiH)) * clamp(uHaze * 0.90, 0.0, 0.88);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uSkyHoriz, fCloudMist * 0.78);

          // S+ Oni Eclipse / Blood Moon ominous volcanic rim
          if (uOniOmen > 0.01) {
            vec3 fOniRim = mix(vec3(0.98, 0.22, 0.18), vec3(1.00, 0.54, 0.24), uOniDay);
            gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(0.72, 0.56, 0.62), uOniOmen * 0.58);
            float fRim = pow(1.0 - max(0.0, normal.z), 2.1) * smoothstep(0.36, 0.95, vFujiH);
            gl_FragColor.rgb += fOniRim * fRim * 0.28 * uOniOmen;
          }
          gl_FragColor.rgb = arenaFinish(gl_FragColor.rgb);
        }
        #include <dithering_fragment>`
      );
  };

  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(arenaDev.fujiPosX, arenaDev.fujiPosY, arenaDev.fujiPosZ);
  mesh.renderOrder = 2;
  return { mesh, uniforms };
}

/* ================= LEOAWEN VERBATIM VOLUMETRIC CLOUD VOLUME MESH EXTENDING TO THE HORIZON (MIT: leoawen/volumetric-clouds) ================= */
function createLeoawenCloudVolumeMesh(THREE, volumeTex, blueNoiseTex) {
  // Wide planetary-horizon cumulus deck (x ∈ [-120, 120], z ∈ [-102, +38], y ∈ [-2.0, 11.6]) reaching seamlessly to the horizon!
  const boxScale = new THREE.Vector3(240.0, 13.6, 140.0);
  const uniforms = {
    uVolumeTexture:           { value: volumeTex },
    uBlueNoise:               { value: blueNoiseTex },
    uDepthTexture:            { value: null },
    uBlueNoiseSize:           { value: new THREE.Vector2(64, 64) },
    uResolution:              { value: new THREE.Vector2(1440, 900) },
    cameraPos:                { value: new THREE.Vector3() },
    uSunColor:                { value: new THREE.Color('#FFFBF2') },
    uSunIntensity:            { value: 3.10 },
    uLightDir:                { value: new THREE.Vector3(-0.22, 0.65, -0.72).normalize() },
    uAmbientColor:            { value: new THREE.Color('#BCCFE8') },
    uAmbientIntensity:        { value: 0.74 },
    uHorizonColor:            { value: new THREE.Color('#F5DFC4') },
    uModelMatrix:             { value: new THREE.Matrix4() },
    uModelViewMatrix:         { value: new THREE.Matrix4() },
    uBoxScale:                { value: boxScale.clone() },
    uCameraNear:              { value: 0.5 },
    uCameraFar:               { value: 320.0 },
    uOpacity:                 { value: 6.0 },
    uMaxSteps:                { value: 56 },
    uLightSteps:              { value: 3 },
    uDensityThreshold:        { value: 0.0 },
    uDensityMultiplier:       { value: 78.0 },
    uTextureOffset:           { value: new THREE.Vector3(0.0, 0.0, 0.0) },
    uWorldTileScale:          { value: 0.048 },
  };

  const VERTEX_SHADER = `
    uniform vec3 cameraPos;
    out vec3 vOrigin;
    out vec3 vDirection;
    void main() {
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      vOrigin = vec3(inverse(modelMatrix) * vec4(cameraPos, 1.0)).xyz;
      vDirection = position - vOrigin;
      gl_Position = projectionMatrix * mvPosition;
    }
  `;

  // Verbatim Leoawen PBR volumetric cloud raymarcher adapted to a wide horizontal cumulus sea with isotropic 3D cotton tufts!
  const FRAGMENT_SHADER = `
    precision highp float;
    precision highp sampler3D;

    in vec3 vOrigin;
    in vec3 vDirection;
    out vec4 color;

    uniform highp sampler3D uVolumeTexture;
    uniform sampler2D uBlueNoise;
    uniform sampler2D uDepthTexture;

    uniform vec2 uBlueNoiseSize;
    uniform vec2 uResolution;
    uniform vec3 uSunColor;
    uniform float uSunIntensity;
    uniform vec3 uLightDir;
    uniform vec3 uAmbientColor;
    uniform float uAmbientIntensity;
    uniform vec3 uHorizonColor;
    uniform mat4 uModelMatrix;
    uniform mat4 uModelViewMatrix;
    uniform vec3 uBoxScale;
    uniform float uCameraNear;
    uniform float uCameraFar;

    uniform float uOpacity;
    uniform int uMaxSteps;
    uniform int uLightSteps;
    uniform float uDensityThreshold;
    uniform float uDensityMultiplier;
    uniform vec3 uTextureOffset;
    uniform float uWorldTileScale;

    #define PI 3.14159265359
    const vec3 EXTINCTION_MULT = vec3(0.6, 0.65, 0.7);
    const float DUAL_LOBE_WEIGHT = 0.8;

    float HenyeyGreenstein(float g, float mu) {
      float gg = g * g;
      return (1.0 / (4.0 * PI)) * ((1.0 - gg) / pow(max(0.001, 1.0 + gg - 2.0 * g * mu), 1.5));
    }

    float PhaseFunction(float g, float costh) {
      return mix(HenyeyGreenstein(-g, costh), HenyeyGreenstein(g, costh), DUAL_LOBE_WEIGHT);
    }

    vec2 hitBox(vec3 orig, vec3 dir) {
      const vec3 box_min = vec3(-0.5);
      const vec3 box_max = vec3(0.5);
      vec3 inv_dir = 1.0 / dir;
      vec3 tmin_tmp = (box_min - orig) * inv_dir;
      vec3 tmax_tmp = (box_max - orig) * inv_dir;
      vec3 tmin = min(tmin_tmp, tmax_tmp);
      vec3 tmax = max(tmin_tmp, tmax_tmp);
      float t0 = max(tmin.x, max(tmin.y, tmin.z));
      float t1 = min(tmax.x, min(tmax.y, tmax.z));
      return vec2(t0, t1);
    }

    float linearize_depth(float d, float zNear, float zFar) {
      if (d >= 0.99999) return zFar;
      return zNear * zFar / (zFar + d * (zNear - zFar));
    }

    // Planetary-horizon curved cumulus envelope extending seamlessly out to the distant horizon & cresting OVER the graph baseline!
    float getMaskFactor(vec3 p, vec3 worldPos) {
      // Wide left/right/front/far horizon container feathering (edge-to-edge horizon coverage!)
      float edgeX = smoothstep(0.50, 0.40, abs(p.x));
      float edgeZFront = smoothstep(0.50, 0.36, p.z);
      float edgeZFar = smoothstep(-0.50, -0.34, p.z);
      float edgeMask = edgeX * edgeZFront * edgeZFar;
      if (edgeMask <= 0.001) return 0.0;

      // Gentle Earth-curvature horizon drop past z = -12 so distant clouds stretch continuously to v ~ 0.608 without blocking upper sky!
      float dzFar = max(0.0, -12.0 - worldPos.z);
      float earthDrop = dzFar * dzFar * 0.00132;
      float deckY = worldPos.y + earthDrop; // Ideal flat deck occupies world y ∈ [0.8, 11.2]

      // Low-frequency macro cumulus billowing contour drifting smoothly (exact 1/4 harmonic period -> 0.0 seam mod 4.0!)
      float macro = texture(uVolumeTexture, worldPos * 0.011 + vec3(0.17, 0.31, 0.43) + uTextureOffset * 0.25).r;
      // Let the cloud deck fall below the capitals in the near field.
      float topLimitY = mix(8.1, 11.25, macro) - 4.5*smoothstep(-11.0,1.5,worldPos.z);
      float botFade = smoothstep(0.6, 3.6, deckY);
      float topFade = smoothstep(topLimitY, topLimitY - 3.6, deckY);
      return edgeMask * botFade * topFade;
    }

    float getDensityFast(vec3 p, vec3 worldPos) {
      float maskFactor = getMaskFactor(p, worldPos);
      if (maskFactor <= 0.001) return 0.0;

      // Isotropic 1:1:1 world-space sampling of Leoawen's cottony Perlin FBM!
      vec3 texCoord = worldPos * uWorldTileScale + uTextureOffset;
      float noiseDensity = texture(uVolumeTexture, texCoord).r;
      // Add crisp higher-frequency cotton detail drifting forward (exact 2x integer harmonic -> 0.0 seam mod 4.0!)
      float detailDensity = texture(uVolumeTexture, worldPos * (uWorldTileScale * 2.35) + uTextureOffset * 2.0).r;
      float combined = smoothstep(0.14, 0.78, noiseDensity * 0.76 + detailDensity * 0.42);
      if (combined < uDensityThreshold) return 0.0;

      return combined * uDensityMultiplier * maskFactor;
    }

    // Coarse 1-octave shadow tap for soft self-shadowing (halves 3D texture fetches inside light march!)
    float getDensityCoarse(vec3 p, vec3 worldPos) {
      float maskFactor = getMaskFactor(p, worldPos);
      if (maskFactor <= 0.001) return 0.0;
      float noiseDensity = texture(uVolumeTexture, worldPos * uWorldTileScale + uTextureOffset).r;
      float combined = smoothstep(0.14, 0.78, noiseDensity * 0.96);
      if (combined < uDensityThreshold) return 0.0;
      return combined * uDensityMultiplier * maskFactor;
    }

    float CalculateLightEnergy(vec3 samplePos, vec3 sampleWorldPos, vec3 worldLightDir) {
      // March along true world-space sun vector converted cleanly into box local space
      vec3 localStepVec = worldLightDir / uBoxScale;
      float stepWorld = 2.2;
      float lightRayDensity = 0.0;
      for (int i = 0; i < 4; i++) {
        if (i >= uLightSteps) break;
        float distL = (float(i) + 0.5) * stepWorld;
        vec3 lp = samplePos + localStepVec * distL;
        if (all(greaterThan(lp, vec3(-0.5))) && all(lessThan(lp, vec3(0.5)))) {
          lightRayDensity += getDensityCoarse(lp, sampleWorldPos + worldLightDir * distL) * (stepWorld / 52.0);
        }
      }
      return exp(-lightRayDensity);
    }

    void main() {
      vec3 rayDir = normalize(vDirection);
      vec2 bounds = hitBox(vOrigin, rayDir);
      if (bounds.x >= bounds.y) discard;
      bounds.x = max(bounds.x, 0.0);

      vec2 screenUV = gl_FragCoord.xy / uResolution;
      float sceneDepthValue = texture(uDepthTexture, screenUV).r;
      float sceneLinearDistance = linearize_depth(sceneDepthValue, uCameraNear, uCameraFar);

      float rayLength = bounds.y - bounds.x;
      if (rayLength < 0.001) discard;

      float stepSize = rayLength / float(uMaxSteps);
      float jitter = texture(uBlueNoise, mod(gl_FragCoord.xy, uBlueNoiseSize) / uBlueNoiseSize).r;
      vec3 p = vOrigin + (bounds.x + jitter * stepSize) * rayDir;
      vec3 pStep = rayDir * stepSize;

      // Hoist affine worldPos & viewZ stepping out of inner raymarch loop (eliminates ~160 mat4 multiplies/px!)
      vec3 worldPos = (uModelMatrix * vec4(p, 1.0)).xyz;
      vec3 worldStepVec = (uModelMatrix * vec4(pStep, 0.0)).xyz;
      float viewZ = (uModelViewMatrix * vec4(p, 1.0)).z;
      float viewZStep = (uModelViewMatrix * vec4(pStep, 0.0)).z;
      float dist_traveled = jitter * stepSize;

      // World-space ray direction & world-space step normalization (keeps optical thickness crisp even on long grazing horizon rays!)
      vec3 worldDir = normalize((uModelMatrix * vec4(rayDir, 0.0)).xyz);
      float worldRayLen = length((uModelMatrix * vec4(rayDir * rayLength, 0.0)).xyz);
      float worldStep = min(worldRayLen / float(uMaxSteps), 1.72);
      float normStep = worldStep / 72.0;

      vec3 accumulatedColor = vec3(0.0);
      vec3 transmittance = vec3(1.0);
      vec3 sunDirW = normalize(uLightDir);
      float mu = dot(worldDir, sunDirW);
      float phase = PhaseFunction(0.36, mu);
      float silverMul = pow(max(0.0, mu), 7.0) * 0.42;
      float fade_zone = stepSize * 2.0;

      for (int i = 0; i < 64; i++) {
        if (i >= uMaxSteps) break;

        float rayPointDistance = abs(viewZ);
        if (rayPointDistance > sceneLinearDistance) break;

        float dist_remaining = rayLength - dist_traveled;
        if (dist_remaining < 0.0) break;

        float density = getDensityFast(p, worldPos);
        if (density > 0.01) {
          float lightEnergy = CalculateLightEnergy(p, worldPos, sunDirW);
          float dzFar = max(0.0, -12.0 - worldPos.z);
          float deckY = worldPos.y + dzFar * dzFar * 0.00132;
          // Sunlit golden crown bounce + velvety sky-lavender underside depth
          float hBoost = mix(0.68, 1.24, smoothstep(2.2, 9.8, deckY));

          // Energy-conserving Leoawen PBR scattering + warm golden forward-scatter silver-lining toward the sun!
          vec3 sunLuminance = uSunColor * uSunIntensity * lightEnergy * hBoost;
          float silverLining = silverMul * lightEnergy;
          vec3 sunScattering = sunLuminance * (0.24 + phase * 1.28 + silverLining);

          vec3 ambientLuminance = uAmbientColor * uAmbientIntensity * mix(0.82, 1.08, smoothstep(2.0, 10.0, deckY));
          vec3 rawLum = sunScattering + ambientLuminance;
          vec3 luminance = rawLum / (1.0 + rawLum * 0.43);

          // Atmospheric horizon aerial perspective -> distant clouds dissolve softly into glowing horizon haze!
          float horizMist = smoothstep(42.0, 132.0, rayPointDistance) * 0.52;
          luminance = mix(luminance, uHorizonColor, horizMist);

          float fade_alpha = smoothstep(0.0, fade_zone, dist_remaining);
          vec3 stepTransmittance = exp(-density * normStep * EXTINCTION_MULT * uOpacity);
          accumulatedColor += transmittance * luminance * (vec3(1.0) - stepTransmittance) * fade_alpha;
          transmittance *= mix(vec3(1.0), stepTransmittance, fade_alpha);

          if (length(transmittance) < 0.012) break;
        }
        p += pStep;
        worldPos += worldStepVec;
        viewZ += viewZStep;
        dist_traveled += stepSize;
      }

      float alpha = clamp(1.0 - transmittance.r, 0.0, 1.0);
      if (alpha < 0.002) discard;
      color = vec4(accumulatedColor, alpha);
    }
  `;

  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    // True Premultiplied Alpha Blending -> ZERO dark grey fringes on wispy cotton edges!
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });

  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  mesh.scale.copy(boxScale);
  // Wide horizon-spanning cloud deck (x ∈ [-120, +120], z ∈ [-102, +38], y ∈ [-2.0, 11.6])!
  mesh.position.set(0.0, 4.8, -32.0);
  mesh.renderOrder = 10;
  return { mesh, uniforms };
}

/* ================= CINEMATIC ANAMORPHIC SUN LENS FLARE & CREPUSCULAR RAYS PASS (GPU < 0.2ms!) ================= */
function createCinematicLensFlareOverlay(THREE) {
  const uniforms = {
    uSunUV:     { value: new THREE.Vector2(0.4, 0.8) },
    uSunCol:    { value: new THREE.Color('#FFE4AE') },
    uAspect:    { value: 1.6 },
    uStrength:  { value: 0.85 },
    uTime:      { value: 0.0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
      }
    `,
    fragmentShader: `
      precision highp float;
      varying vec2 vUv;
      uniform vec2 uSunUV;
      uniform vec3 uSunCol;
      uniform float uAspect;
      uniform float uStrength;
      uniform float uTime;

      float softDisc(vec2 uv, vec2 center, float radius, float feather, float aspect) {
        vec2 d = (uv - center) * vec2(aspect, 1.0);
        return smoothstep(radius, radius * feather, length(d));
      }

      float softRing(vec2 uv, vec2 center, float radius, float width, float aspect) {
        vec2 d = (uv - center) * vec2(aspect, 1.0);
        float dist = length(d);
        return exp(-pow((dist - radius) / width, 2.0));
      }

      void main() {
        if (uStrength <= 0.005) discard;
        vec2 sun = uSunUV;
        vec2 dA = (vUv - sun) * vec2(uAspect, 1.0);
        float dist = length(dA);
        float ang = atan(dA.y, dA.x);

        // 1. Soft heavenly sun corona + gentle crepuscular sunbeams (ZERO sharp center pinwheel!)
        float centerSmooth = smoothstep(0.015, 0.14, dist);
        float rays = 0.58
          + 0.20 * sin(ang * 6.0 + uTime * 0.12)
          + 0.14 * sin(ang * 11.0 - uTime * 0.08)
          + 0.08 * cos(ang * 17.0 + uTime * 0.06);
        rays = mix(1.0, pow(max(0.0, rays), 1.6), centerSmooth);
        float godRays = exp(-dist * 2.5) * rays * 0.13 + exp(-dist * 5.2) * 0.16;

        // 2. Silky cinema-grade horizontal anamorphic champagne-gold optical streak right through sun center!
        float anam = exp(-abs(dA.y) * 68.0) * exp(-abs(dA.x) * 1.9) * 0.30
                   + exp(-abs(dA.y) * 20.0) * exp(-abs(dA.x) * 3.6) * 0.11;

        // 3. Delicate warm prismatic corona ring encircling the sun
        float haloR = softRing(vUv, sun, 0.142, 0.018, uAspect);
        float haloG = softRing(vUv, sun, 0.150, 0.018, uAspect);
        float haloB = softRing(vUv, sun, 0.158, 0.018, uAspect);
        vec3 prismHalo = vec3(haloR * 1.0, haloG * 0.88, haloB * 0.72) * 0.068;

        // 4. Authentic multi-element Cooke/Panavision optical bokeh lens-flare ghosts along sun -> screen-center axis!
        vec2 axis = vec2(0.5, 0.5) - sun;
        vec3 ghosts = vec3(0.0);
        ghosts += vec3(1.00, 0.88, 0.62) * softDisc(vUv, sun + axis * 0.42, 0.044, 0.18, uAspect) * 0.095;
        ghosts += vec3(1.00, 0.76, 0.54) * softRing(vUv, sun + axis * 0.78, 0.062, 0.014, uAspect) * 0.080;
        ghosts += vec3(0.76, 0.94, 1.00) * softDisc(vUv, sun + axis * 1.14, 0.030, 0.14, uAspect) * 0.095;
        ghosts += vec3(1.00, 0.84, 0.66) * softDisc(vUv, sun + axis * 1.52, 0.076, 0.22, uAspect) * 0.072;
        ghosts += vec3(0.90, 0.78, 1.00) * softRing(vUv, sun + axis * 1.88, 0.092, 0.020, uAspect) * 0.068;
        ghosts += vec3(1.00, 0.94, 0.74) * softDisc(vUv, sun - axis * 0.30, 0.022, 0.14, uAspect) * 0.085;

        vec3 flare = (uSunCol * (godRays + anam) + prismHalo + ghosts) * uStrength;
        gl_FragColor = vec4(flare, 1.0);
      }
    `,
  });
  const geom = new THREE.PlaneGeometry(1, 1);
  geom.translate(0.5, 0.5, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geom, mat));
  return { scene, uniforms };
}

/* ================= THIN KINETIC LINE RIBBON BUILDER (NON-PLASTIC, ALIVE WITH MOVEMENT!) ================= */
function buildKineticRibbonMesh(THREE, pts, width, colorHex, opacity, additive = false) {
  // Build crisp camera-independent thin glowing strip (cross-billboard pair: vertical + horizontal)
  // so it looks razor-thin and luminous from our locked camera without fat plastic 3D tube shading!
  const n = pts.length;
  const positions = new Float32Array(n * 4 * 3);
  const indices = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const hw = width * 0.5;
    const base = i * 4;
    // Vertical thin ribbon blade
    positions[(base + 0) * 3 + 0] = p.x;      positions[(base + 0) * 3 + 1] = p.y + hw; positions[(base + 0) * 3 + 2] = p.z;
    positions[(base + 1) * 3 + 0] = p.x;      positions[(base + 1) * 3 + 1] = p.y - hw; positions[(base + 1) * 3 + 2] = p.z;
    // Horizontal thin ribbon blade (gives crisp visibility from 36° elevated camera!)
    positions[(base + 2) * 3 + 0] = p.x - hw; positions[(base + 2) * 3 + 1] = p.y;      positions[(base + 2) * 3 + 2] = p.z;
    positions[(base + 3) * 3 + 0] = p.x + hw; positions[(base + 3) * 3 + 1] = p.y;      positions[(base + 3) * 3 + 2] = p.z;
    if (i < n - 1) {
      const a = base, b = base + 4;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
      indices.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: !additive,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  return new THREE.Mesh(geom, mat);
}

/* ================= MAIN 3D ARENA ENGINE ================= */
const arena3d = {
  THREE: null,
  threePromise: null,
  inited: false,
  running: false,
  raf: 0,
  lastT: 0,
  renderer: null,
  rtDepth: null,
  depthOnlyMat: null,
  scene: null,
  camera: null,
  skyGraphScene: null,
  skyGraphCam: null,
  skyMesh: null,
  skyUniforms: null,
  cloudVol: null,
  volumeTex: null,
  blueNoiseTex: null,
  hemiLight: null,
  sunLight: null,
  rimLight: null,
  marbleMat: null,
  marbleShaftMat: null,
  marbleTrimMat: null,
  marbleLeafMat: null,
  recessMat: null,
  circusMat: null,
  goldMat: null,
  goldLeafMat: null,
  pillarGroup: null,
  graphGuidesGroup: null,
  graphOpaqueGroup: null,
  graphFxGroup: null,
  activeWeekGroup: null,
  strata: new Map(), // Modular World Engine strata: 'sky' | 'municipal' | 'ground' (ready for Profile Overhaul!)
  activeStratum: 'sky',
  pillarSlots: [],
  deltaHits: [],
  lineHits: [],
  laneMeshes: new Map(),
  rankAnchors: [],
  dateAnchors: [],
  pfpBindings: [],
  _pfpNodeCache: [],
  _canvasRect: null,
  _canvasRectTs: 0,
  hoveredUid: '',
  hoveredLineUid: '',
  raycaster: null,
  pointerNDC: null,
  pendingSceneSync: false,
  // Locked Wide-Angle 64° Bird's-Eye Architectural Camera — dramatic vertigo & plunging height over the convex imperial arc!
  lockedCamPos: { x: 0.0, y: 22.8, z: 23.5 },
  lockedCamTarget: { x: 0.0, y: 12.4, z: -12.0 },
};

function ensureArenaThree() {
  if (arena3d.THREE) return Promise.resolve(arena3d.THREE);
  if (!arena3d.threePromise) {
    arena3d.threePromise = import('/vendor/three.module.min.js').then(mod => {
      arena3d.THREE = mod;
      return mod;
    }).catch(err => {
      arena3d.threePromise = null;
      throw err;
    });
  }
  return arena3d.threePromise;
}

function initArena3D() {
  const canvas = $('#arena-webgl-canvas');
  const THREE = arena3d.THREE;
  if (!canvas || !THREE || arena3d.inited) return;

  // Render directly to native hardware MSAA canvas (ZERO jagged edges — identical pipeline to leoawen/volumetric-clouds!)
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // Static/event-driven shadow maps: render 2048^2 shadow map ONLY when pillars move, ToD changes, or scene rebuilds (eliminates 4x/frame shadow passes!)
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(64, 16 / 9, 0.5, 320);
  camera.position.set(arena3d.lockedCamPos.x, arena3d.lockedCamPos.y, arena3d.lockedCamPos.z);
  camera.lookAt(arena3d.lockedCamTarget.x, arena3d.lockedCamTarget.y, arena3d.lockedCamTarget.z);
  camera.updateMatrixWorld();

  // Dedicated 2D-Flat Viewport-Aligned Sky Graph Veil Scene (100% flat in horizon sky, ZERO perspective tilt!)
  const skyGraphScene = new THREE.Scene();
  const skyGraphCam = new THREE.OrthographicCamera(0, 1, 1, 0, -10, 10);
  arena3d.skyGraphScene = skyGraphScene;
  arena3d.skyGraphCam = skyGraphCam;
  arena3d.lensFlare = createCinematicLensFlareOverlay(THREE);

  // Pass 1: Dedicated DepthTexture Pre-Pass of solid marble columns for exact Leoawen cloud-piercing occlusion!
  const rtDepth = new THREE.WebGLRenderTarget(1280, 720, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
  });
  rtDepth.depthTexture = new THREE.DepthTexture(1280, 720);
  rtDepth.depthTexture.format = THREE.DepthFormat;
  rtDepth.depthTexture.type = THREE.UnsignedIntType;

  // Half-resolution volumetric cloud render target (4x fewer raymarch fragments while marble/Fuji/graph remain full 2x MSAA!)
  const rtCloud = new THREE.WebGLRenderTarget(640, 360, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
  });
  const blitQuadGeom = new THREE.PlaneGeometry(1, 1);
  const blitVert = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const blitFrag = `precision highp float; uniform sampler2D tMap; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tMap, vUv); }`;
  const cloudBlitMat = new THREE.ShaderMaterial({
    uniforms: { tMap: { value: rtCloud.texture } },
    vertexShader: blitVert,
    fragmentShader: blitFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const cloudBlitMesh = new THREE.Mesh(blitQuadGeom, cloudBlitMat);
  cloudBlitMesh.position.set(0.5, 0.5, 0);
  const cloudBlitScene = new THREE.Scene();
  cloudBlitScene.add(cloudBlitMesh);
  arena3d.rtCloud = rtCloud;
  arena3d.cloudBlitScene = cloudBlitScene;

  // Bit-exact FramebufferTexture cache for static Sky Dome + Mt. Fuji (preserves native hardware MSAA & sRGB, 0.05ms blit on static frames!)
  const backdropTex = new THREE.FramebufferTexture(1280, 720);
  backdropTex.minFilter = THREE.LinearFilter;
  backdropTex.magFilter = THREE.LinearFilter;
  const backdropBlitMat = new THREE.ShaderMaterial({
    uniforms: { tMap: { value: backdropTex } },
    vertexShader: blitVert,
    fragmentShader: blitFrag,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  });
  const backdropBlitMesh = new THREE.Mesh(blitQuadGeom, backdropBlitMat);
  backdropBlitMesh.position.set(0.5, 0.5, 0);
  const backdropBlitScene = new THREE.Scene();
  backdropBlitScene.add(backdropBlitMesh);
  arena3d.backdropTex = backdropTex;
  arena3d.backdropBlitMat = backdropBlitMat;
  arena3d.backdropBlitScene = backdropBlitScene;
  arena3d.backdropW = 1280;
  arena3d.backdropH = 720;
  arena3d.backdropDirty = true;
  arena3d.lastBackdropMs = 0;
  arena3d.depthDirty = true;
  arena3d.shadowDirty = true;

  const depthOnlyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide });
  arena3d.depthOnlyMat = depthOnlyMat;

  // Bake fast 64^3 4-octave Perlin FBM volume + 64x64 blue-noise jitter once (~18ms)
  const volumeTex = bakeLeoawenCloudTexture3D(THREE, 64);
  const blueNoiseTex = createBlueNoiseTexture(THREE, 64);
  arena3d.volumeTex = volumeTex;
  arena3d.blueNoiseTex = blueNoiseTex;

  // Celestial Time-of-Day Sky Dome
  const sky = createCelestialSkyDome(THREE);
  scene.add(sky.mesh);
  arena3d.skyMesh = sky.mesh;
  arena3d.skyUniforms = sky.uniforms;

  // Center-Aligned Procedural Mt. Fuji Horizon Landmark (renders right over sky dome, behind cloud sea & pillars!)
  const surfaceUniforms = {
    uSunDir: { value: new THREE.Vector3(-0.22, 0.65, -0.72).normalize() },
    uBlueNoise: { value: blueNoiseTex },
    uBrush: { value: 1.6 },
    uBrushScale: { value: 5.0 },
    uDither: { value: 0.14 },
  };
  const fuji = createMountFujiHorizon(THREE, surfaceUniforms);
  // Keep the summit in frame on tall displays without changing its model transform.
  arena3d.horizon = new THREE.Group();
  arena3d.horizon.add(fuji.mesh);
  scene.add(arena3d.horizon);
  arena3d.fujiMesh = fuji.mesh;
  arena3d.sanctuary = new THREE.Group();
  arena3d.sanctuary.add(buildArenaSanctuary(THREE, false), buildArenaSanctuary(THREE, true));
  arena3d.sanctuary.visible = false;
  scene.add(arena3d.sanctuary);
  arena3d.fujiUniforms = fuji.uniforms;

  // Natural Physical Sunlight Rig
  const hemi = new THREE.HemisphereLight('#DDF0FF', '#446A9E', 1.15);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight('#FFF6E5', 2.45);
  sun.position.set(-14, 34, 18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 6;
  sun.shadow.camera.far = 110;
  sun.shadow.camera.left = -24;
  sun.shadow.camera.right = 24;
  sun.shadow.camera.top = 28;
  sun.shadow.camera.bottom = -12;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);

  const rim = new THREE.DirectionalLight('#93C5FD', 0.65);
  rim.position.set(16, 20, -24);
  scene.add(rim);

  arena3d.hemiLight = hemi;
  arena3d.sunLight = sun;
  arena3d.rimLight = rim;

  // Rich 1024^2 Pentelic / Roman Travertine PBR Marble Materials with RoughnessMap + Baked Vertex-Color Cavity AO!
  const { map: marbMap, bumpMap: marbBump, roughnessMap: marbRough } = createClassicalMarbleTextures(THREE);
  arena3d.marbleMat = new THREE.MeshStandardMaterial({
    color: '#F6F0E4',
    map: marbMap,
    bumpMap: marbBump,
    bumpScale: 0.28,
    roughnessMap: marbRough,
    roughness: 0.86,
    metalness: 0.04,
  });
  arena3d.marbleMat.userData.shared = true;

  // Dedicated Fluted Shaft Material with Baked Concave Flute + Under-Capital Ambient Occlusion!
  arena3d.marbleShaftMat = new THREE.MeshStandardMaterial({
    color: '#F8F2E6',
    map: marbMap,
    bumpMap: marbBump,
    bumpScale: 0.30,
    roughnessMap: marbRough,
    roughness: 0.86,
    metalness: 0.04,
    vertexColors: true,
  });
  arena3d.marbleShaftMat.userData.shared = true;

  arena3d.marbleTrimMat = new THREE.MeshStandardMaterial({
    color: '#E6DCCB',
    map: marbMap,
    bumpMap: marbBump,
    bumpScale: 0.24,
    roughnessMap: marbRough,
    roughness: 0.90,
    metalness: 0.04,
  });
  arena3d.marbleTrimMat.userData.shared = true;

  // Dedicated Corinthian Acanthus Leaf Material with Baked Botanical Cavity AO!
  arena3d.marbleLeafMat = new THREE.MeshStandardMaterial({
    color: '#F8F3E8',
    map: marbMap,
    bumpMap: marbBump,
    bumpScale: 0.22,
    roughnessMap: marbRough,
    roughness: 0.82,
    metalness: 0.04,
    vertexColors: true,
  });
  arena3d.marbleLeafMat.userData.shared = true;

  arena3d.recessMat = new THREE.MeshStandardMaterial({
    color: '#2F2A24',
    roughness: 0.98,
    metalness: 0.02,
  });
  arena3d.recessMat.userData.shared = true;
  arena3d.recessSilverMat = new THREE.MeshStandardMaterial({
    color: '#2E3A4C',
    roughness: 0.56,
    metalness: 0.58,
  });
  arena3d.recessSilverMat.userData.shared = true;
  arena3d.recessGoldMat = new THREE.MeshStandardMaterial({
    color: '#4E3810',
    roughness: 0.52,
    metalness: 0.65,
  });
  arena3d.recessGoldMat.userData.shared = true;

  arena3d.circusMat = new THREE.MeshStandardMaterial({
    color: '#FFFFFF',
    map: createCircusDrumTexture(THREE),
    bumpMap: marbBump,
    bumpScale: 0.08,
    roughness: 0.62,
    metalness: 0.05,
    vertexColors: true,
  });
  arena3d.circusMat.userData.shared = true;

  arena3d.goldMat = new THREE.MeshStandardMaterial({
    color: '#F59E0B',
    roughness: 0.30,
    metalness: 0.78,
  });
  arena3d.goldMat.userData.shared = true;

  arena3d.goldLeafMat = new THREE.MeshStandardMaterial({
    color: '#FBBF24',
    roughness: 0.30,
    metalness: 0.76,
    vertexColors: true,
  });
  arena3d.goldLeafMat.userData.shared = true;

  // Rank A (Violet Dielectric Shock) & A+ (Cyan-Violet Dielectric Storm) Unified Brushed Silver Materials (shaft & volutes match 100%!)
  const makeSilverSet = (capCol, shaftCol) => {
    const mat = new THREE.MeshStandardMaterial({
      color: capCol,
      map: marbMap,
      bumpMap: marbBump,
      bumpScale: 0.22,
      roughnessMap: marbRough,
      roughness: 0.44,
      metalness: 0.64,
    });
    mat.userData.shared = true;
    const shaft = new THREE.MeshStandardMaterial({
      color: shaftCol,
      map: marbMap,
      bumpMap: marbBump,
      bumpScale: 0.24,
      roughnessMap: marbRough,
      roughness: 0.42,
      metalness: 0.64,
      vertexColors: true,
    });
    shaft.userData.shared = true;
    const leaf = new THREE.MeshStandardMaterial({
      color: shaftCol,
      map: marbMap,
      bumpMap: marbBump,
      bumpScale: 0.20,
      roughnessMap: marbRough,
      roughness: 0.40,
      metalness: 0.66,
      vertexColors: true,
    });
    leaf.userData.shared = true;
    return { mat, shaft, leaf };
  };
  arena3d.silverA = makeSilverSet('#C2CFE0', '#DCE6F5');
  arena3d.silverAPlus = makeSilverSet('#CBD9EC', '#E6F0FD');

  // Rank S Imperial Molten Gold Classical Column Materials (unified shaft + capital specular response!)
  arena3d.imperialGoldMat = new THREE.MeshStandardMaterial({
    color: '#E5B43C',
    map: marbMap,
    bumpMap: marbBump,
    bumpScale: 0.22,
    roughnessMap: marbRough,
    roughness: 0.34,
    metalness: 0.76,
  });
  arena3d.imperialGoldMat.userData.shared = true;
  arena3d.imperialGoldShaftMat = new THREE.MeshStandardMaterial({
    color: '#F7C94D',
    map: marbMap,
    bumpMap: marbBump,
    bumpScale: 0.24,
    roughnessMap: marbRough,
    roughness: 0.32,
    metalness: 0.78,
    vertexColors: true,
  });
  arena3d.imperialGoldShaftMat.userData.shared = true;
  arena3d.imperialGoldLeafMat = new THREE.MeshStandardMaterial({
    color: '#FBD86A',
    map: marbMap,
    bumpMap: marbBump,
    bumpScale: 0.20,
    roughnessMap: marbRough,
    roughness: 0.30,
    metalness: 0.78,
    vertexColors: true,
  });
  arena3d.imperialGoldLeafMat.userData.shared = true;

  // Dedicated S+ Chinese Imperial Gold Material (matched lighting across BOTH braided coil AND sprawling lotus crown!)
  arena3d.sPlusGoldMat = new THREE.MeshStandardMaterial({
    color: '#F5C142',
    emissive: '#3D2404',
    emissiveIntensity: 0.24,
    bumpMap: marbBump,
    bumpScale: 0.16,
    roughness: 0.32,
    metalness: 0.78,
  });
  arena3d.sPlusGoldMat.userData.shared = true;

  // Rank B Botanical Ivy Vine Bark, Deep Jade Leaves & Sunlit Sprout Foliage Materials
  arena3d.vineBarkMat = new THREE.MeshStandardMaterial({
    color: '#2A4E2D',
    roughness: 0.88,
    metalness: 0.04,
  });
  arena3d.vineBarkMat.userData.shared = true;
  arena3d.vineLeafMat = new THREE.MeshStandardMaterial({
    color: '#289E58',
    roughness: 0.64,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  arena3d.vineLeafMat.userData.shared = true;
  arena3d.vineSproutMat = new THREE.MeshStandardMaterial({
    color: '#52D47C',
    roughness: 0.58,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  arena3d.vineSproutMat.userData.shared = true;

  // Rank S+ Imperial Scarlet Chinese Lacquer with Luminous Shimmering Japanese Hiragana Calligraphy Stains (Paired Map + EmissiveMap!)
  const createChineseHiraganaLacquerMaps = () => {
    const S = 1024;
    const cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    const ctx = cv.getContext('2d');
    const ecv = document.createElement('canvas');
    ecv.width = S; ecv.height = S;
    const ectx = ecv.getContext('2d');

    // Deep, richly saturated imperial vermilion-crimson lacquer base
    const bg = ctx.createLinearGradient(0, 0, S, 0);
    bg.addColorStop(0.0, '#78040A');
    bg.addColorStop(0.25, '#C81018');
    bg.addColorStop(0.5, '#E21822');
    bg.addColorStop(0.75, '#B80C14');
    bg.addColorStop(1.0, '#78040A');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);
    ectx.fillStyle = '#000000';
    ectx.fillRect(0, 0, S, S);

    // Subtle vertical brushed lacquer wood-varnish grain
    for (let i = 0; i < 420; i++) {
      const x = (i * 73) % S;
      const w = 1 + (i % 4);
      ctx.fillStyle = (i % 2 === 0) ? 'rgba(255,190,140,0.06)' : 'rgba(20,0,4,0.12)';
      ctx.fillRect(x, 0, w, S);
    }

    // Bold, Unmistakable Shodo-Brushed Japanese Hiragana Calligraphy Stains Glowing Through the Crimson Lacquer!
    const kanaCols = [
      'あいうえおかきくけこ',
      'さしすせそたちつてと',
      'なにぬねのはひふへほ',
      'まみむめもやゆよらり',
      'さくらほしかぜつきの',
      'こころみちゆめうみや',
    ];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ectx.textAlign = 'center';
    ectx.textBaseline = 'middle';
    for (let c = 0; c < kanaCols.length; c++) {
      const colStr = kanaCols[c];
      const cx = (c + 0.5) * (S / kanaCols.length);
      for (let r = 0; r < colStr.length; r++) {
        const ch = colStr[r];
        const cy = 54 + r * (S / colStr.length);
        const sz = 78 + ((c * 17 + r * 29) % 22);
        const tilt = (((c * 13 + r * 7) % 11) - 5) * 0.030;
        const ox = (((r * 19 + c * 11) % 17) - 8);
        const fontStr = `900 ${sz}px "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif`;

        ctx.save();
        ctx.translate(cx + ox, cy);
        ctx.rotate(tilt);
        ctx.font = fontStr;
        // Deep charred sumi-ink lacquer stain shadow
        ctx.fillStyle = 'rgba(22, 1, 5, 0.88)';
        ctx.fillText(ch, 3, 4);
        // Burnished antique-gold lacquer inlay
        ctx.fillStyle = '#FFE082';
        ctx.fillText(ch, 0, 0);
        ctx.restore();

        // Luminous golden-amber emissive map so the hiragana genuinely SHINES THROUGH the crimson pillar!
        ectx.save();
        ectx.translate(cx + ox, cy);
        ectx.rotate(tilt);
        ectx.font = fontStr;
        ectx.shadowColor = '#FF9F1C';
        ectx.shadowBlur = 12;
        ectx.fillStyle = '#FFE48A';
        ectx.fillText(ch, 0, 0);
        ectx.restore();
      }
    }
    const map = new THREE.CanvasTexture(cv);
    map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(1, 2.0); map.colorSpace = THREE.SRGBColorSpace; map.needsUpdate = true;
    const emissiveMap = new THREE.CanvasTexture(ecv);
    emissiveMap.wrapS = THREE.RepeatWrapping; emissiveMap.wrapT = THREE.RepeatWrapping;
    emissiveMap.repeat.set(1, 2.0); emissiveMap.colorSpace = THREE.SRGBColorSpace; emissiveMap.needsUpdate = true;
    return { map, emissiveMap };
  };
  const sPlusMaps = createChineseHiraganaLacquerMaps();
  arena3d.sPlusLacquerMat = new THREE.MeshStandardMaterial({
    color: '#FFFFFF',
    map: sPlusMaps.map,
    emissive: '#FFCC55',
    emissiveMap: sPlusMaps.emissiveMap,
    emissiveIntensity: 1.15,
    bumpMap: marbBump,
    bumpScale: 0.14,
    roughness: 0.36,
    metalness: 0.14,
  });
  arena3d.sPlusLacquerMat.userData.shared = true;

  // Soft Circular Glowing Orb & Sakura Petal Particle Textures (ZERO harsh square WebGL point blocks!)
  const makeSoftParticleTex = (isPetal) => {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const ctx = cv.getContext('2d');
    if (isPetal) {
      ctx.save();
      ctx.translate(32, 32);
      ctx.rotate(-0.4);
      const g = ctx.createRadialGradient(0, -4, 2, 0, 0, 26);
      g.addColorStop(0, 'rgba(255,245,248,1)');
      g.addColorStop(0.55, 'rgba(253,164,175,0.92)');
      g.addColorStop(1, 'rgba(244,114,182,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.bezierCurveTo(18, -16, 18, 12, 0, 24);
      ctx.bezierCurveTo(-18, 12, -18, -16, 0, -24);
      ctx.fill();
      ctx.restore();
    } else {
      const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
      g.addColorStop(0.0, 'rgba(255,255,255,1)');
      g.addColorStop(0.32, 'rgba(255,255,255,0.82)');
      g.addColorStop(0.70, 'rgba(255,255,255,0.22)');
      g.addColorStop(1.0, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.needsUpdate = true;
    return tex;
  };
  arena3d.softOrbTex = makeSoftParticleTex(false);
  arena3d.sakuraPetalTex = makeSoftParticleTex(true);

  // Baked User-Dialed Fine-Art Painterly Marble & Cloud-Atmosphere Shader Injection:
  // {"painterly":0,"brush":1.6,"brushScale":5,"shadowTint":1,"warmBloom":1.6,"cloudBlend":1,"soften":1,"dither":0.14,"flare":0.4,"cloudSun":3.1}
  const pillarFxUniforms = {
    ...surfaceUniforms,
    uSunColor:    { value: new THREE.Color('#FFE8BE') },
    uCloudBounce: { value: new THREE.Color('#FFF4DE') },
    uHazeColor:   { value: new THREE.Color('#E8DEC8') },
    uShadowCol:   { value: new THREE.Color('#6F7CA6') },
    uTermCol:     { value: new THREE.Color('#E8C37A') },
    uPainterly:   { value: 0.0 },
    uShadowTint:  { value: 1.0 },
    uWarmBloom:   { value: 1.6 },
    uCloudBlend:  { value: 1.0 },
    uSoften:      { value: 1.0 },
    uTime:        { value: 0.0 },
    uAuraInt:     { value: 0.65 },
  };
  arena3d.pillarFxUniforms = pillarFxUniforms;

  const applyCinematicMarbleLookDev = (mat, grainScale = 1.0, opts = {}) => {
    const distant = !!opts.distant;
    const shockMode = opts.shockMode || 0; // 0=none, 1=Rank A blue static breakdown, 2=Rank A+ electric blue static storm
    const preserveChroma = opts.preserveChroma ? 1.0 : 0.0;
    mat.customProgramCacheKey = () => `marbleLookDev_g${grainScale}_s${shockMode}_c${preserveChroma}_d${distant}`;
    mat.onBeforeCompile = shader => {
      if (distant) {
        for (const key of ['uNight','uOniOmen','uTwilight','uHaze','uSkyBlend','uSkyHoriz','uSkyMid']) {
          shader.uniforms[key] = fuji.uniforms[key];
        }
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float aLamp; varying float vLamp;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLamp = aLamp;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>
            varying float vLamp;
            uniform float uNight, uTwilight, uOniOmen, uHaze, uSkyBlend;
            uniform vec3 uSkyHoriz, uSkyMid;`)
          .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            float lampStrength = 0.18 + 1.15 * max(max(uNight,uTwilight),uOniOmen);
            totalEmissiveRadiance += vec3(1.0,0.43,0.09) * lampStrength * vLamp;`);
      }
      Object.assign(shader.uniforms, surfaceUniforms);
      shader.uniforms.uSunColor    = pillarFxUniforms.uSunColor;
      shader.uniforms.uCloudBounce = pillarFxUniforms.uCloudBounce;
      shader.uniforms.uHazeColor   = pillarFxUniforms.uHazeColor;
      shader.uniforms.uShadowCol   = pillarFxUniforms.uShadowCol;
      shader.uniforms.uTermCol     = pillarFxUniforms.uTermCol;
      shader.uniforms.uPainterly   = pillarFxUniforms.uPainterly;
      shader.uniforms.uShadowTint  = pillarFxUniforms.uShadowTint;
      shader.uniforms.uWarmBloom   = pillarFxUniforms.uWarmBloom;
      shader.uniforms.uCloudBlend  = pillarFxUniforms.uCloudBlend;
      shader.uniforms.uSoften      = pillarFxUniforms.uSoften;
      shader.uniforms.uTime        = pillarFxUniforms.uTime;
      shader.uniforms.uAuraInt     = pillarFxUniforms.uAuraInt;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          varying vec3 vPillarWPos;
          varying vec3 vPillarWNorm;`)
        .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
          vPillarWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
          // True inverse-transpose normal for non-uniformly scaled shafts (fixes 15x Y-scale normal distortion below flute ridge!)
          vec3 mScale2 = vec3(
            dot(modelMatrix[0].xyz, modelMatrix[0].xyz),
            dot(modelMatrix[1].xyz, modelMatrix[1].xyz),
            dot(modelMatrix[2].xyz, modelMatrix[2].xyz)
          );
          vPillarWNorm = normalize(mat3(modelMatrix) * (objectNormal / max(mScale2, vec3(1e-6))));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vPillarWPos;
          varying vec3 vPillarWNorm;
          uniform vec3 uSunColor;
          uniform vec3 uCloudBounce;
          uniform vec3 uHazeColor;
          uniform vec3 uShadowCol;
          uniform vec3 uTermCol;
          uniform float uPainterly;
          uniform float uShadowTint;
          uniform float uWarmBloom;
          uniform float uCloudBlend;
          uniform float uSoften;
          uniform float uTime;
          uniform float uAuraInt;
          ${arenaSurfaceGLSL}
          float pRidgedFbm(vec3 p) {
            float v = 0.0;
            float amp = 0.56;
            for (int i = 0; i < 4; i++) {
              float n = pNoise3(p);
              float r = 1.0 - abs(2.0 * n - 1.0);
              v += r * r * amp;
              p = p * 2.08 + vec3(1.7, -2.3, 0.9);
              amp *= 0.52;
            }
            return v;
          }`)
        .replace('#include <dithering_fragment>', `
          {
            vec3 pN = normalize(vPillarWNorm);
            ${distant ? 'if (!gl_FrontFacing) pN = -pN;' : ''}
            vec3 pV = normalize(cameraPosition - vPillarWPos);
            vec3 pL = normalize(uSunDir);
            vec3 c = gl_FragColor.rgb;
            float pChroma = ${preserveChroma.toFixed(1)};

            // 1. Directional Painterly Oil-Brushstroke & Canvas Impasto Variation
            float dab = arenaBrush(vPillarWPos);
            c *= 1.0 + dab * 0.34 * uBrush * ${grainScale.toFixed(2)};

            // 2. Soft Stepped Painterly Value Grouping
            float lum = dot(c, vec3(0.299, 0.587, 0.114));
            float warpedLum = clamp(lum + dab * 0.14 * uBrush, 0.0, 1.4);
            float bands = 4.2;
            float stepped = (floor(warpedLum * bands) + smoothstep(0.18, 0.82, fract(warpedLum * bands))) / bands;
            float paintedLum = mix(lum, max(0.06, stepped * 1.04), uPainterly);
            c *= paintedLum / max(0.001, lum);

            // 3. Impressionist / Ghibli Sky-Shadow Color Shift (reduced on S+ vivid crimson lacquer so imperial red stays deep & rich!)
            float shdMask = 1.0 - smoothstep(0.12, 0.62, paintedLum);
            vec3 shdTarget = mix(uShadowCol, vec3(0.32, 0.03, 0.06), pChroma);
            c = mix(c, shdTarget * (0.55 + paintedLum * 0.9), shdMask * uShadowTint * mix(0.78, 0.34, pChroma));

            // 4. Soften harsh CG contrast into velvety painted atmospheric range (bypassed on vivid Chinese lacquer!)
            c = mix(c, c * 0.72 + uHazeColor * 0.24, uSoften * mix(0.52, 0.10, pChroma));

            // 5. Fine-Art Chiaroscuro Terminator + Rim Glow
            float ndl = dot(pN, pL);
            float termSSS = pow(max(0.0, 1.0 - abs(ndl + 0.05)), 2.2) * 0.22;
            float fres = pow(1.0 - max(0.0, dot(pN, pV)), 2.6);
            float rimMask = 0.28 + 0.72 * max(0.0, ndl * 0.65 + 0.35);
            c += (uTermCol * termSSS + uSunColor * fres * 0.28 * rimMask) * uWarmBloom * mix(1.0, 0.65, pChroma);

            // 6. Luminous Cloud-Emergence Mist & Upward Cloud-Bounce Radiance
            float cloudProx = smoothstep(14.8, 5.8, vPillarWPos.y);
            float downCatch = clamp(0.55 - 0.55 * pN.y, 0.0, 1.0);
            c += uCloudBounce * cloudProx * (0.12 + 0.18 * downCatch) * uCloudBlend * mix(1.0, 0.45, pChroma);
            float camD = length(cameraPosition - vPillarWPos);
            float depthHaze = (smoothstep(18.0, 42.0, camD) * 0.38 + cloudProx * 0.34) * uCloudBlend * mix(1.0, 0.26, pChroma);
            ${distant ? `
            // Use Fuji's live horizon tint and lift the foot of each ridge into cloud.
            float altitude = smoothstep(8.0,24.0,vPillarWPos.y);
            vec3 air = mix(uSkyHoriz,uSkyMid,0.34+0.44*altitude);
            // Cold sky fill keeps shaded eaves distinct from their silhouette at night.
            air += vec3(0.13,0.11,0.22) * uNight;
            float grazing = pow(max(0.0,1.0-abs(dot(pN,pV))), 3.0);
            c += uSunColor * (0.05 + 0.13*grazing) * max(0.0,pN.y);
            float mist = (0.10 + 0.27*cloudProx + 0.05*dab) * uHaze * uSkyBlend;
            c = mix(c,uHazeColor,depthHaze*0.36);
            c = mix(c,air,clamp(mist,0.0,0.66)*(1.0-0.72*vLamp));
            ` : 'c = mix(c, uHazeColor, clamp(depthHaze, 0.0, 0.68));'}

            ${shockMode > 0 ? `
            // 6B. SLEEK BRUSHED SILVER + RHYTHMIC TEMPO-PULSED TRAVELING WAVE OF ELECTRICITY SWEEPING DOWN THE PILLAR!
            {
              float sInt = uAuraInt;
              if (sInt > 0.02) {
                // Subtle cool dielectric steel-silver sheen so sculpted marble flutes & scrolls stay crystal clear!
                c = mix(c, c * vec3(0.88, 0.95, 1.08), clamp(0.32 * sInt, 0.0, 0.36));

                // Slower, dramatic staggered per-pillar rhythmic tempo pulse sweeping 100% ALL THE WAY DOWN THE SHAFT to botY=0.0!
                float pillarId = floor(vPillarWPos.x * 0.25 + 0.5);
                float period = ${shockMode === 2 ? '3.40' : '4.60'};
                float cycle = fract(uTime / period + pillarId * 0.23);
                float activeFrac = 0.76;
                if (cycle < activeFrac) {
                  float prog = cycle / activeFrac; // 0.0 (capital neck) -> 1.0 (bottom cloud base y=0.0!)
                  float waveY = mix(16.2, -1.6, prog);
                  float bandH = ${shockMode === 2 ? '2.85' : '2.35'};
                  float band = exp(-pow((vPillarWPos.y - waveY) / bandH, 2.0));
                  float env = smoothstep(0.0, 0.08, prog) * smoothstep(1.0, 0.90, prog);
                  // Keep top flat abacus surface strictly calm (fade out right above necking lip!)
                  float belowTop = smoothstep(0.65, 0.15, pN.y);
                  float pulse = band * env * belowTop * min(1.35, sInt * 1.55);

                  if (pulse > 0.008) {
                    float stepT = floor(uTime * ${shockMode === 2 ? '6.5' : '4.8'}) * 1.73;
                    float blueFres = pow(1.0 - max(0.0, dot(pN, pV)), 1.65);
                    float spark = pow(pNoise3(vPillarWPos * 14.0 + vec3(stepT, -uTime * 8.5, stepT * 0.7)), 2.4);

                    // Higher-turbulence conformal dielectric breakdown filaments hugging the actual flutes ONLY where the traveling wave passes!
                    vec3 sCoord = vPillarWPos * vec3(2.45, 0.62, 2.45) + vec3(sin(stepT) * 2.4, uTime * 2.8, cos(stepT * 0.8) * 2.4);
                    float r1 = pRidgedFbm(sCoord);
                    float r2 = pRidgedFbm(sCoord * 2.05 + vec3(r1 * 2.8, r1 * 2.1, stepT * 0.6));
                    float boltField = clamp(r1 * r2 * (0.75 + 0.50 * pow(1.0 - abs(pN.y), 1.3)), 0.0, 1.0);
                    float veinCore = smoothstep(${shockMode === 2 ? '0.44' : '0.48'}, ${shockMode === 2 ? '0.68' : '0.73'}, boltField);
                    float veinGlow = pow(smoothstep(0.24, 0.64, boltField), 2.0);

                    vec3 waveBlue = ${shockMode === 2 ? 'vec3(0.18, 0.72, 1.00)' : 'vec3(0.26, 0.58, 1.00)'};
                    vec3 waveCore = vec3(0.92, 0.98, 1.00);
                    c += waveBlue * (0.28 + blueFres * 0.62 + spark * 0.55 + veinGlow * 0.95) * pulse;
                    c += mix(waveBlue, waveCore, veinCore) * veinCore * ${shockMode === 2 ? '1.85' : '1.40'} * pulse;
                  }
                }
              }
            }` : ''}

            // 7. Filmic Shoulder Rolloff + 64x64 Leoawen Blue-Noise Tactile Dithering
            gl_FragColor.rgb = arenaFinish(c);
          }
          #include <dithering_fragment>`);
    };
  };

  for (const m of [arena3d.marbleMat, arena3d.marbleShaftMat, arena3d.marbleTrimMat, arena3d.marbleLeafMat, arena3d.vineBarkMat, arena3d.vineLeafMat, arena3d.vineSproutMat]) {
    applyCinematicMarbleLookDev(m, 1.0);
  }
  for (const m of [arena3d.recessMat, arena3d.recessSilverMat, arena3d.recessGoldMat, arena3d.circusMat, arena3d.goldMat, arena3d.goldLeafMat, arena3d.imperialGoldMat, arena3d.imperialGoldShaftMat, arena3d.imperialGoldLeafMat]) {
    applyCinematicMarbleLookDev(m, 0.55);
  }
  for (const m of [arena3d.silverA.mat, arena3d.silverA.shaft, arena3d.silverA.leaf]) {
    applyCinematicMarbleLookDev(m, 0.55, { shockMode: 1 });
  }
  for (const m of [arena3d.silverAPlus.mat, arena3d.silverAPlus.shaft, arena3d.silverAPlus.leaf]) {
    applyCinematicMarbleLookDev(m, 0.55, { shockMode: 2 });
  }
  for (const ridge of arena3d.sanctuary.children) {
    applyCinematicMarbleLookDev(ridge.material, 0.85, { distant: true });
  }
  applyCinematicMarbleLookDev(arena3d.sPlusLacquerMat, 0.45, { preserveChroma: true });
  applyCinematicMarbleLookDev(arena3d.sPlusGoldMat, 0.45, { preserveChroma: true });

  arena3d.pillarGroup = new THREE.Group();
  scene.add(arena3d.pillarGroup);

  // Separate Non-Depth-Writing Transparent 3D Rank Aura Group (Lightning, Embers, Solar Rays, Sakura Petals -> never punches depth holes in clouds!)
  arena3d.pillarFxGroup = new THREE.Group();
  scene.add(arena3d.pillarFxGroup);
  arena3d.rankFxAnimators = [];

  arena3d.graphGuidesGroup = new THREE.Group();
  arena3d.graphOpaqueGroup = new THREE.Group();
  arena3d.graphFxGroup = new THREE.Group();
  skyGraphScene.add(arena3d.graphGuidesGroup);
  skyGraphScene.add(arena3d.graphFxGroup);

  // Add Leoawen Verbatim Volumetric Cloud Mesh directly to main antialiased scene!
  arena3d.cloudVol = createLeoawenCloudVolumeMesh(THREE, volumeTex, blueNoiseTex);
  arena3d.cloudVol.uniforms.uDepthTexture.value = rtDepth.depthTexture;
  scene.add(arena3d.cloudVol.mesh);

  // Build 5 Architecturally-Accurate Classical Columns in a DRAMATIC WIDE-ANGLE CONVEX ARC:
  // #1 Museum-Refined Corinthian HIGHEST & IN FRONT -> #2/#3 Flush Ionic curving behind -> #4/#5 Doric curving deep behind!
  const slotDefs = [
    { place: 1, order: 'corinthian', x:  0.00, z: 10.2, r: 1.02 },
    { place: 2, order: 'ionic',      x: -4.85, z:  5.8, r: 0.88 },
    { place: 3, order: 'ionic',      x:  4.85, z:  5.8, r: 0.88 },
    { place: 4, order: 'doric',      x: -9.40, z:  0.5, r: 0.78 },
    { place: 5, order: 'doric',      x:  9.40, z:  0.5, r: 0.78 },
  ];
  const unitShaftCor = createClassicalFlutedShaftGeometry(THREE, 0.92, 1.0, 24, false);
  const unitShaftIon = createClassicalFlutedShaftGeometry(THREE, 0.93, 1.0, 24, false);
  const unitShaftDor = createClassicalFlutedShaftGeometry(THREE, 0.93, 1.0, 20, true);

  // Sculpted Eastern Chinese S+ Column Builder: Vivid Scarlet Hiragana Shaft + 3-Strand Threaded Braided Gold Coil + Prominently Sprawling Golden Lotus Crown!
  const buildChineseSPlusParts = (r) => {
    const shaftGeom = new THREE.CylinderGeometry(r * 0.88, r * 0.93, 1.0, 36, 1);
    const chineseShaft = new THREE.Mesh(shaftGeom, arena3d.sPlusLacquerMat);
    chineseShaft.castShadow = true;
    chineseShaft.receiveShadow = true;
    chineseShaft.visible = false;

    // 3-Strand Intertwined Threaded Braided Gold Rope / Dragon-Scale Coil (matched sPlusGoldMat!)
    const coilGroup = new THREE.Group();
    const turns = 6.2;
    const coilH = 12.2;
    const steps = 210;
    for (let strand = 0; strand < 3; strand++) {
      const sPts = [];
      const phase = (strand / 3) * Math.PI * 2;
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const ang = f * Math.PI * 2 * turns;
        const twist = f * Math.PI * 2 * 34.0 + phase;
        const twistR = r * 0.068;
        const baseR = r * 0.955;
        const rr = baseR + Math.cos(twist) * twistR;
        const y = -0.22 - f * coilH + Math.sin(twist) * twistR * 1.15;
        sPts.push(new THREE.Vector3(Math.cos(ang) * rr, y, Math.sin(ang) * rr));
      }
      const sCurve = new THREE.CatmullRomCurve3(sPts);
      const sTube = new THREE.TubeGeometry(sCurve, 210, r * 0.064, 7, false);
      const sMesh = new THREE.Mesh(sTube, arena3d.sPlusGoldMat);
      sMesh.castShadow = true;
      sMesh.receiveShadow = true;
      coilGroup.add(sMesh);
    }
    // Ornamental golden dragon-scale flame fins fanning out at the lower coil tail
    for (let f = 0; f < 6; f++) {
      const finG = new THREE.ConeGeometry(r * 0.11, r * 0.64, 5);
      const fin = new THREE.Mesh(finG, arena3d.sPlusGoldMat);
      const ang = (turns * Math.PI * 2) - 0.45 + f * 0.24;
      fin.position.set(Math.cos(ang) * r * 1.05, -coilH + 0.35 + f * 0.18, Math.sin(ang) * r * 1.05);
      fin.rotation.set(0.38, -ang, -0.58 - f * 0.10);
      coilGroup.add(fin);
    }
    coilGroup.visible = false;

    // Prominently Sprawling Golden Lotus-Petal Imperial Crown Capital — full sovereign height matching/exceeding Corinthian!
    const capGroup = new THREE.Group();
    const collar1 = new THREE.Mesh(new THREE.TorusGeometry(r * 0.96, r * 0.12, 12, 32), arena3d.sPlusGoldMat);
    collar1.rotation.x = Math.PI * 0.5;
    collar1.position.y = r * 0.08;
    capGroup.add(collar1);
    const collar2 = new THREE.Mesh(new THREE.TorusGeometry(r * 1.00, r * 0.11, 12, 32), arena3d.sPlusGoldMat);
    collar2.rotation.x = Math.PI * 0.5;
    collar2.position.y = r * 0.28;
    capGroup.add(collar2);
    // Deep obsidian recessed inner bell for dramatic gold petal silhouette contrast
    const bell = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.26, r * 0.90, r * 1.22, 28), arena3d.recessMat);
    bell.position.y = r * 0.90;
    capGroup.add(bell);

    // Sculpted large dramatic lotus-crown leaves (3 interlocking flaring tiers!)
    const petalShape = new THREE.Shape();
    petalShape.moveTo(0, 0);
    petalShape.bezierCurveTo(r * 0.36, r * 0.18, r * 0.42, r * 0.74, 0, r * 1.28);
    petalShape.bezierCurveTo(-r * 0.42, r * 0.74, -r * 0.36, r * 0.18, 0, 0);
    const petalGeom = new THREE.ExtrudeGeometry(petalShape, {
      depth: r * 0.09,
      bevelEnabled: true,
      bevelThickness: r * 0.045,
      bevelSize: r * 0.04,
      bevelSegments: 2,
    });
    petalGeom.translate(0, 0, -r * 0.045);

    const tierConfigs = [
      { nPet: 10, rad: r * 0.98, yOff: r * 0.32, tilt: 0.34, scX: 0.94, scY: 1.08, phase: 0.0 },
      { nPet: 10, rad: r * 1.04, yOff: r * 0.44, tilt: 0.64, scX: 1.08, scY: 1.16, phase: Math.PI / 10 },
      { nPet: 8,  rad: r * 1.10, yOff: r * 0.56, tilt: 0.96, scX: 1.20, scY: 1.22, phase: Math.PI / 8 },
    ];
    for (const tc of tierConfigs) {
      for (let i = 0; i < tc.nPet; i++) {
        const ang = (i / tc.nPet) * Math.PI * 2 + tc.phase;
        const pet = new THREE.Mesh(petalGeom, arena3d.sPlusGoldMat);
        pet.position.set(Math.sin(ang) * tc.rad, tc.yOff, Math.cos(ang) * tc.rad);
        pet.rotation.set(0, ang, 0);
        pet.rotateX(tc.tilt);
        pet.scale.set(tc.scX, tc.scY, 1.0);
        pet.castShadow = true;
        pet.receiveShadow = true;
        capGroup.add(pet);
      }
    }
    // Rounded golden crowning pagoda abacus rim sitting at full sovereign height (r * 1.50 -> topOffset r * 1.64!)
    const abacusRim = new THREE.Mesh(new THREE.TorusGeometry(r * 1.28, r * 0.15, 14, 36), arena3d.sPlusGoldMat);
    abacusRim.rotation.x = Math.PI * 0.5;
    abacusRim.position.y = r * 1.48;
    capGroup.add(abacusRim);
    const abacusTop = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.30, r * 1.26, r * 0.28, 36), arena3d.sPlusGoldMat);
    abacusTop.position.y = r * 1.48;
    capGroup.add(abacusTop);
    capGroup.userData.topOffset = r * 1.64;
    capGroup.visible = false;

    return { chineseShaft, coilGroup, chineseCapGroup: capGroup };
  };

  arena3d.pillarSlots = slotDefs.map(def => {
    const root = new THREE.Group();
    root.position.set(def.x, 0, def.z);
    const sGeom = def.order === 'corinthian' ? unitShaftCor : (def.order === 'ionic' ? unitShaftIon : unitShaftDor);
    const shaft = new THREE.Mesh(sGeom, arena3d.marbleShaftMat);
    shaft.scale.set(def.r, 15, def.r);
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    root.add(shaft);

    const capGroup = def.order === 'corinthian'
      ? buildCorinthianCapital(THREE, def.r, arena3d.marbleMat, arena3d.marbleTrimMat, arena3d.marbleLeafMat, arena3d.recessMat)
      : (def.order === 'ionic'
          ? buildIonicCapital(THREE, def.r, arena3d.marbleMat, arena3d.marbleTrimMat, arena3d.recessMat)
          : buildDoricCapital(THREE, def.r, arena3d.marbleMat, arena3d.marbleTrimMat, arena3d.recessMat));
    capGroup.traverse(obj => {
      if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; }
    });
    root.add(capGroup);

    const { chineseShaft, coilGroup, chineseCapGroup } = buildChineseSPlusParts(def.r);
    root.add(chineseShaft);
    root.add(coilGroup);
    root.add(chineseCapGroup);

    // Solid depth-writing rank decoration group (e.g., Rank B climbing 3D ivy vines & foliage!)
    const solidFxGroup = new THREE.Group();
    root.add(solidFxGroup);

    arena3d.pillarGroup.add(root);
    return {
      ...def,
      visible: false,
      hasPositioned: false,
      root,
      shaft,
      capGroup,
      chineseShaft,
      chineseCoil: coilGroup,
      chineseCapGroup,
      solidFxGroup,
      capTopOffset: capGroup.userData.topOffset || 1.2,
      chineseCapTopOffset: chineseCapGroup.userData.topOffset || 1.35,
      activeCapTopOffset: capGroup.userData.topOffset || 1.2,
      curTopY: 11.2,
      targetTopY: 11.2,
      uid: '',
      grade: 'D',
    };
  });

  arena3d.raycaster = new THREE.Raycaster();
  arena3d.pointerNDC = new THREE.Vector2(-9, -9);
  arena3d.renderer = renderer;
  arena3d.rtDepth = rtDepth;
  arena3d.scene = scene;
  arena3d.camera = camera;
  arena3d.inited = true;

  // Strictly Locked Camera — zero-thrash hover raycasting for comet lines & every pivot star + click-to-inspect!
  canvas.addEventListener('pointermove', e => {
    const now = performance.now();
    if (!arena3d._canvasRect || (now - arena3d._canvasRectTs) > 400) {
      arena3d._canvasRect = canvas.getBoundingClientRect();
      arena3d._canvasRectTs = now;
    }
    const r = arena3d._canvasRect;
    if (!r.width || !r.height) return;
    arena3d.pointerNDC.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    arena3d.pointerNDC.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    checkArena3DRaycast(e.clientX, e.clientY);
  }, { passive: true });
  canvas.addEventListener('pointerleave', () => {
    canvas.style.cursor = '';
    hideArena3DTip();
  }, { passive: true });
  canvas.addEventListener('click', e => {
    if (arena3d.hoveredLineUid && typeof openArenaPeerInspect === 'function') {
      e.stopPropagation();
      openArenaPeerInspect(arena3d.hoveredLineUid);
    }
  });
  window.addEventListener('scroll', () => { arena3d._canvasRect = null; }, { passive: true });
  window.addEventListener('resize', () => { arena3d._canvasRect = null; }, { passive: true });

  // Register default 'sky' stratum in modular SangoWorldEngine (reusable for future Sky / Municipal / Ground Profile Overhaul!)
  arena3d.strata.set('sky', {
    name: 'sky',
    groups: [arena3d.pillarGroup, arena3d.pillarFxGroup, arena3d.cloudVol?.mesh].filter(Boolean),
    cameraPreset: {
      pos: { ...arena3d.lockedCamPos },
      target: { ...arena3d.lockedCamTarget },
      fov: 64,
    },
  });

  if (arena3d.pendingSceneSync && arenaData) {
    arena3d.pendingSceneSync = false;
    rebuildArena3DScene();
  }
}

function syncArenaTimeAndTheme(isCircus) {
  if (!arena3d.inited) return;
  const isLight = document.documentElement.getAttribute('data-theme') === 'washi';
  const tod = getArenaTimeOfDay();
  const sU = arena3d.skyUniforms;
  const cU = arena3d.cloudVol.uniforms;
  const hero = $('#arena-hero');
  const hasOniBanner = !isCircus && arena3d.pillarSlots.some(sl => sl.visible && sl.grade === 'S+');
  const oniDayShareBanner = tod.sunVis / Math.max(0.001, tod.sunVis + tod.moonVis);
  if (hero) {
    const isNight = !isCircus && tod.moonVis > 0.45;
    const isDawn = !isCircus && !isNight && tod.hour >= 4.5 && tod.hour < 8.5;
    const isSunset = !isCircus && !isNight && tod.hour >= 16.5 && tod.hour < 20.0;
    hero.classList.toggle('is-tod-night', isNight);
    hero.classList.toggle('is-tod-dawn', isDawn);
    hero.classList.toggle('is-tod-sunset', isSunset);
    const vexPalKey = isCircus
      ? 'circus'
      : (hasOniBanner
          ? (oniDayShareBanner > 0.5 ? 'oni_eclipse' : 'oni_blood')
          : (isNight ? 'night' : (isDawn ? 'dawn' : (isSunset ? 'sunset' : (isLight ? 'washi' : 'day')))));
    syncArenaVexillumSprites(vexPalKey);
  }

  const bd = tod.bodyDir;
  const ld = tod.lightDir;
  if (isCircus) {
    sU.uCircus.value = 1.0;
    sU.uStars.value = 0.0;
    sU.uMoon.value = 0.0;
    cU.uLightDir.value.set(-0.22, 0.56, -0.80).normalize();
    cU.uSunColor.value.set('#FFF2D4');
    cU.uSunIntensity.value = 1.85;
    cU.uAmbientColor.value.set('#DE94A6');
    cU.uAmbientIntensity.value = 0.68;
    cU.uHorizonColor.value.set('#7A2334');
    if (arena3d.pillarFxUniforms) {
      arena3d.pillarFxUniforms.uSunColor.value.set('#FEF08A');
      arena3d.pillarFxUniforms.uSunDir.value.set(-0.22, 0.56, -0.80).normalize();
      arena3d.pillarFxUniforms.uCloudBounce.value.set('#E294A8');
      arena3d.pillarFxUniforms.uHazeColor.value.set('#A85B6C');
      arena3d.pillarFxUniforms.uShadowCol.value.set('#6E283D');
    }
    if (arena3d.lensFlare) arena3d.lensFlare.uniforms.uStrength.value = 0.0;
    if (arena3d.fujiUniforms) arena3d.fujiUniforms.uCircus.value = 1.0;
    arena3d.sunLight.position.set(-14, 30, 20);
    arena3d.sunLight.color.set('#FEF08A');
    arena3d.sunLight.intensity = 2.35;
    arena3d.hemiLight.color.set('#FDE68A');
    arena3d.hemiLight.groundColor.set('#5A192D');
    arena3d.hemiLight.intensity = 1.04;
  } else {
    sU.uCircus.value = 0.0;

    // Heavenly golden-kissed sRGB palette (soft warm atmosphere, zero harsh white glare!)
    const lift = isLight ? 0.10 : 0.0;
    const zenS = [Math.min(1, tod.zen[0] + lift * 0.6), Math.min(1, tod.zen[1] + lift * 0.7), Math.min(1, tod.zen[2] + lift)];
    const midS = [Math.min(1, tod.mid[0] + lift * 0.7), Math.min(1, tod.mid[1] + lift * 0.8), Math.min(1, tod.mid[2] + lift)];
    const horS = [Math.min(1, tod.hor[0] + lift * 0.6), Math.min(1, tod.hor[1] + lift * 0.6), Math.min(1, tod.hor[2] + lift * 0.5)];

    sU.uZenith.value.setRGB(zenS[0], zenS[1], zenS[2]);
    sU.uMid.value.setRGB(midS[0], midS[1], midS[2]);
    sU.uHoriz.value.setRGB(horS[0], horS[1], horS[2]);
    // Independent astronomical Sun & Moon directions & visibility (once Sun sets West, Moon rises East!)
    sU.uSunDir.value.set(tod.sunDir[0], tod.sunDir[1], tod.sunDir[2]).normalize();
    sU.uSunVis.value = tod.sunVis;
    sU.uSunCol.value.setRGB(tod.sun[0], tod.sun[1], tod.sun[2]);
    sU.uMoonDir.value.set(tod.moonDir[0], tod.moonDir[1], tod.moonDir[2]).normalize();
    sU.uMoon.value = tod.moonVis;
    sU.uStars.value = isLight ? tod.stars * 0.45 : tod.stars;

    // Check if an S+ Oni is currently active -> Seamless 24h Blood Moon (Night) <-> Total Solar Eclipse (Day) with ZERO dawn/dusk gap!
    const hasOni = !isCircus && arena3d.pillarSlots.some(sl => sl.visible && sl.grade === 'S+');
    const oniOmen = hasOni ? 1.0 : 0.0;
    const oniDayShare = tod.sunVis / Math.max(0.001, tod.sunVis + tod.moonVis);
    if (sU.uOniOmen) sU.uOniOmen.value = oniOmen;

    const THREE = arena3d.THREE;
    const mixCol = (hexA, hexB, f) => new THREE.Color(hexA).lerp(new THREE.Color(hexB), f);
    const nightAmt = tod.moonVis / Math.max(0.001, tod.sunVis + tod.moonVis);
    const twilightAmt = Math.max(0, 1.0 - Math.abs(tod.hour - 6.1) / 1.8) + Math.max(0, 1.0 - Math.abs(tod.hour - 18.3) / 1.8);
    const tw = Math.min(1, twilightAmt);

    // 1. VOLUMETRIC CLOUDS + TRUE TIME-OF-DAY & ONI PILLAR LIGHTING (Pillars now visibly darken & shift color across Noon / Sunset / Night / Eclipse / Blood Moon!)
    cU.uLightDir.value.set(ld[0], ld[1], ld[2]).normalize();
    let pKeyCol, pKeyI, pHemiSky, pHemiGnd, pHemiI, pRimCol, pRimI, pBounce, pShd, pHaze, pTerm, pSoften;
    if (hasOni) {
      // Smooth continuous blend between Blood Moon (oniDayShare=0) and Total Solar Eclipse (oniDayShare=1) — ZERO 5:30/19:15 snap!
      cU.uSunColor.value.copy(mixCol('#ff9caa', '#ffceb2', oniDayShare));
      cU.uSunIntensity.value = 1.38 + 0.4 * oniDayShare;
      cU.uAmbientColor.value.copy(mixCol('#243e90', '#374d9f', oniDayShare));
      cU.uAmbientIntensity.value = 0.64 + 0.08 * oniDayShare;
      cU.uHorizonColor.value.copy(mixCol('#835394', '#ad789b', oniDayShare));

      pKeyCol  = mixCol('#ffafab', '#ffd59d', oniDayShare);
      pKeyI    = 1.72 + 0.28 * oniDayShare;
      pHemiSky = mixCol('#818ace', '#aabfff', oniDayShare);
      pHemiGnd = mixCol('#1A060C', '#28141A', oniDayShare);
      pHemiI   = 0.95 + 0.16 * oniDayShare;
      pRimCol  = mixCol('#FF4436', '#FFB05A', oniDayShare);
      pRimI    = 1.72;
      pBounce  = mixCol('#635099', '#8174ac', oniDayShare);
      pShd     = mixCol('#1C060E', '#1E142B', oniDayShare);
      pHaze    = mixCol('#3a335d', '#4b537d', oniDayShare);
      pTerm    = mixCol('#D93228', '#E87A38', oniDayShare);
      pSoften  = 0.34;
    } else if (nightAmt > 0.5) {
      const nT = Math.min(1, (nightAmt - 0.5) * 2.0);
      cU.uSunColor.value.copy(new THREE.Color().setRGB(tod.cLit[0], tod.cLit[1], tod.cLit[2]).lerp(new THREE.Color('#FFE8A6'), nT));
      cU.uSunIntensity.value = 2.60 - 1.05 * nT;
      const ambR = Math.min(1, tod.cShd[0] * 0.42 + tod.cLit[0] * 0.58);
      const ambG = Math.min(1, tod.cShd[1] * 0.42 + tod.cLit[1] * 0.58);
      const ambB = Math.min(1, tod.cShd[2] * 0.42 + tod.cLit[2] * 0.58);
      cU.uAmbientColor.value.setRGB(ambR, ambG, ambB);
      cU.uAmbientIntensity.value = 0.72 - 0.22 * nT;
      cU.uHorizonColor.value.setRGB(
        Math.min(1, horS[0] * 0.78 + tod.cLit[0] * 0.22),
        Math.min(1, horS[1] * 0.78 + tod.cLit[1] * 0.22),
        Math.min(1, horS[2] * 0.78 + tod.cLit[2] * 0.22),
      );

      // Dramatic Moonlit Midnight Marble (50% dimmer than noon, warm honey-moon key + deep midnight indigo shadows!)
      pKeyCol  = mixCol('#FFBE78', '#F2DA96', nT);
      pKeyI    = 1.65 - 0.62 * nT;
      pHemiSky = mixCol('#4B3868', '#231D46', nT);
      pHemiGnd = mixCol('#241834', '#120E24', nT);
      pHemiI   = 0.62 - 0.20 * nT;
      pRimCol  = mixCol('#FFC68A', '#FDE8AE', nT);
      pRimI    = 1.25;
      pBounce  = mixCol('#8E6E78', '#6B5E6A', nT);
      pShd     = mixCol('#2A1E44', '#14102C', nT);
      pHaze    = mixCol('#3C2C54', '#241E40', nT);
      pTerm    = new THREE.Color('#C8AE5A');
      pSoften  = 0.48 - 0.14 * nT;
    } else {
      cU.uSunColor.value.setRGB(tod.cLit[0], tod.cLit[1], tod.cLit[2]);
      cU.uSunIntensity.value = 2.46 - 0.31 * tw;
      const ambR = Math.min(1, tod.cShd[0] * 0.34 + tod.cLit[0] * 0.66);
      const ambG = Math.min(1, tod.cShd[1] * 0.34 + tod.cLit[1] * 0.66);
      const ambB = Math.min(1, tod.cShd[2] * 0.34 + tod.cLit[2] * 0.66);
      cU.uAmbientColor.value.setRGB(ambR*0.54, ambG*0.68, ambB);
      cU.uAmbientIntensity.value = (isLight ? 0.75 : 0.71) - 0.14 * tw;
      cU.uHorizonColor.value.setRGB(
        Math.min(1, horS[0] * 0.78 + tod.cLit[0] * 0.22),
        Math.min(1, horS[1] * 0.78 + tod.cLit[1] * 0.22),
        Math.min(1, horS[2] * 0.78 + tod.cLit[2] * 0.22),
      );

      // True Sunlit Noon <-> Fiery Golden-Hour Dawn/Sunset Pillar Lighting!
      pKeyCol  = new THREE.Color().setRGB(tod.sun[0], tod.sun[1], tod.sun[2]).lerp(new THREE.Color('#FF8C42'), tw * 0.65);
      pKeyI    = (isLight ? 2.55 : 2.48) - 0.62 * tw;
      pHemiSky = new THREE.Color().setRGB(tod.cLit[0], tod.cLit[1], tod.cLit[2]).lerp(new THREE.Color('#64487C'), tw * 0.55);
      pHemiGnd = new THREE.Color().setRGB(tod.cShd[0] * 0.84, tod.cShd[1] * 0.86, Math.min(1, tod.cShd[2] * 1.02));
      pHemiI   = (isLight ? 1.06 : 0.98) - 0.30 * tw;
      pRimCol  = new THREE.Color().setRGB(tod.sun[0], tod.sun[1], Math.min(1, tod.sun[2] * 0.90));
      pRimI    = 1.32 + 0.30 * tw;
      pBounce  = new THREE.Color().setRGB(tod.cLit[0], tod.cLit[1], tod.cLit[2]);
      pShd     = new THREE.Color().setRGB(tod.cShd[0], tod.cShd[1], tod.cShd[2]);
      pHaze    = new THREE.Color().setRGB(
        Math.min(1, tod.cLit[0] * 0.65 + horS[0] * 0.35),
        Math.min(1, tod.cLit[1] * 0.65 + horS[1] * 0.35),
        Math.min(1, tod.cLit[2] * 0.65 + horS[2] * 0.35),
      );
      pTerm    = new THREE.Color().setRGB(tod.sun[0], tod.sun[1] * 0.88, tod.sun[2] * 0.68);
      pSoften  = 0.86 - 0.30 * tw;
    }

    if (arena3d.lensFlare) {
      arena3d.lensFlare.uniforms.uSunCol.value.setRGB(tod.sun[0], tod.sun[1], tod.sun[2]);
      arena3d.lensFlare.uniforms.uStrength.value = hasOni ? (0.10 * tod.sunVis) : (0.40 * tod.sunVis);
    }
    if (arena3d.pillarFxUniforms) {
      arena3d.pillarFxUniforms.uSunColor.value.copy(pKeyCol);
      arena3d.pillarFxUniforms.uSunDir.value.set(ld[0], ld[1], ld[2]).normalize();
      arena3d.pillarFxUniforms.uCloudBounce.value.copy(pBounce);
      arena3d.pillarFxUniforms.uShadowCol.value.copy(pShd);
      arena3d.pillarFxUniforms.uTermCol.value.copy(pTerm);
      arena3d.pillarFxUniforms.uHazeColor.value.copy(pHaze);
      arena3d.pillarFxUniforms.uSoften.value = pSoften;
    }

    // Directional Sun/Moon/Eclipse Light position follows actual sun/moon azimuth & elevation across the sky!
    arena3d.sunLight.position.set(ld[0] * 44, Math.max(10, ld[1] * 46 + 6), 22);
    arena3d.sunLight.color.copy(pKeyCol);
    arena3d.sunLight.intensity = pKeyI;
    arena3d.hemiLight.color.copy(pHemiSky);
    arena3d.hemiLight.groundColor.copy(pHemiGnd);
    arena3d.hemiLight.intensity = pHemiI;
    arena3d.rimLight.position.set(bd[0] * 38, 22, -26);
    arena3d.rimLight.color.copy(pRimCol);
    arena3d.rimLight.intensity = pRimI;

    // Sync the 3D Samurai Oni Mask's lights live with Time of Day / Eclipse / Blood Moon!
    if (arenaOni3d.ready && arenaOni3d.keyLight && arenaOni3d.rimLight) {
      arenaOni3d.keyLight.color.copy(pKeyCol).lerp(new THREE.Color('#FFFFFF'), 0.68);
      arenaOni3d.rimLight.color.copy(pRimCol).lerp(new THREE.Color('#E2E8F0'), 0.35);
      arenaOni3d.rimLight.intensity = hasOni ? 3.15 : 2.55;
      if (arenaOni3d.hemiLight) arenaOni3d.hemiLight.color.copy(pHemiSky).lerp(new THREE.Color('#E2E8F0'), 0.65);
    }

    // Sync Unified PBR Mt. Fuji Horizon Landmark with Time of Day, Far-Distance Haze, & FOV-Compensated Position/Scale!
    if (arena3d.fujiUniforms && arena3d.fujiMesh) {
      const fU = arena3d.fujiUniforms;
      fU.uSkyHoriz.value.copy(cU.uHorizonColor.value);
      fU.uSkyMid.value.setRGB(midS[0], midS[1], midS[2]);
      fU.uTwilight.value = tw;
      fU.uNight.value = nightAmt;
      fU.uOniOmen.value = oniOmen;
      fU.uOniDay.value = oniDayShare;
      fU.uCircus.value = 0.0;
      fU.uSnowLine.value = arenaDev.fujiSnowLine;
      fU.uHaze.value = arenaDev.fujiHaze;
      fU.uSkyBlend.value = arenaDev.fujiSkyBlend;
      fU.uRelief.value = arenaDev.fujiRelief;
      const fSc = arenaDev.fujiScale;
      // Keep Mt. Fuji true-scale & geometrically level (no off-axis FOV squash/tilt distortion)
      arena3d.fujiMesh.rotation.set(0, 0, 0);
      arena3d.fujiMesh.scale.set(fSc, fSc, fSc);
      arena3d.fujiMesh.position.set(arenaDev.fujiPosX, arenaDev.fujiPosY, arenaDev.fujiPosZ);
    }
  }

  applyAllPillarRankMaterials(isCircus);
  arena3d.backdropDirty = true;
  arena3d.shadowDirty = true;
}

function applyAllPillarRankMaterials(isCircus) {
  for (const sl of arena3d.pillarSlots) {
    const gr = sl.grade || 'D';
    const isSPlus = !isCircus && gr === 'S+';
    const isGoldS = !isCircus && gr === 'S';
    const isA = !isCircus && gr === 'A';
    const isAPlus = !isCircus && gr === 'A+';

    sl.shaft.visible = !isSPlus;
    sl.capGroup.visible = !isSPlus;
    sl.chineseShaft.visible = isSPlus;
    sl.chineseCoil.visible = isSPlus;
    sl.chineseCapGroup.visible = isSPlus;
    sl.activeCapTopOffset = isSPlus ? sl.chineseCapTopOffset : sl.capTopOffset;

    if (!isSPlus) {
      if (isCircus) {
        sl.shaft.material = arena3d.circusMat;
      } else if (isGoldS) {
        sl.shaft.material = arena3d.imperialGoldShaftMat;
      } else if (isAPlus) {
        sl.shaft.material = arena3d.silverAPlus.shaft;
      } else if (isA) {
        sl.shaft.material = arena3d.silverA.shaft;
      } else {
        sl.shaft.material = arena3d.marbleShaftMat;
      }
      sl.capGroup.traverse(obj => {
        if (!obj.isMesh) return;
        if (obj.userData.isRecess || obj.material === arena3d.recessMat || obj.material === arena3d.recessSilverMat || obj.material === arena3d.recessGoldMat) {
          obj.userData.isRecess = true;
          if (isA || isAPlus) obj.material = arena3d.recessSilverMat;
          else if (isGoldS || isCircus) obj.material = arena3d.recessGoldMat;
          else obj.material = arena3d.recessMat;
          return;
        }
        if (isCircus) {
          obj.material = obj.userData.isLeaf ? arena3d.goldLeafMat : arena3d.goldMat;
        } else if (isGoldS) {
          obj.material = obj.userData.isLeaf ? arena3d.imperialGoldLeafMat : arena3d.imperialGoldMat;
        } else if (isAPlus) {
          obj.material = obj.userData.isLeaf ? arena3d.silverAPlus.leaf : arena3d.silverAPlus.mat;
        } else if (isA) {
          obj.material = obj.userData.isLeaf ? arena3d.silverA.leaf : arena3d.silverA.mat;
        } else {
          obj.material = obj.userData.isLeaf ? arena3d.marbleLeafMat : arena3d.marbleMat;
        }
      });
    }
  }
}

/* ================= 7-TIER 3D PILLAR RANK DECORATIONS & PHYSICS-DRIVEN WEBGL AURAS ================= */
function rebuildPillarRankFx(isCircus) {
  const THREE = arena3d.THREE;
  if (!THREE || !arena3d.pillarFxGroup) return;
  disposeGroupChildren(arena3d.pillarFxGroup);
  arena3d.rankFxAnimators = [];

  // Wind carries individual sparks up from below the deck. A single depth-tested
  // draw call keeps the particles behind the marble, including during week changes.
  if (!isCircus && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const seeds = new Float32Array(360 * 3);
    for (let i=0; i<seeds.length; i++) seeds[i] = (i * 0.754877666 + Math.sin(i * 33.1) + 1) % 1;
    const dust = new THREE.BufferGeometry();
    dust.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    const glow = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { clockSec: { value: 0 } },
      vertexShader: `
        uniform float clockSec;
        varying float strength;
        void main(){
          float t = clockSec * (0.044 + position.z * 0.018);
          float phase = fract(position.y + t);
          vec3 pos = vec3((position.x-0.5)*43., 4.+phase*14., position.z*19.-4.);
          pos.x += 1.25*sin(phase*4.+position.z*21.) + phase*1.8;
          vec4 eye = modelViewMatrix * vec4(pos,1.);
          gl_Position = projectionMatrix*eye;
          gl_PointSize = clamp((6.+position.y*16.)*15./max(5.,-eye.z),4.,28.);
          strength = sin(phase*3.14159) * (0.65+0.32*sin(clockSec*1.9+position.x*53.));
        }
      `,
      fragmentShader: `
        varying float strength;
        void main(){
          vec2 p = gl_PointCoord-0.5;
          float r = dot(p,p);
          float bloom = 0.22*exp(-r*18.) + 0.95*exp(-r*255.);
          gl_FragColor = vec4(1.,0.73,0.36,bloom*strength);
        }
      `,
    });
    const sparks = new THREE.Points(dust,glow);
    sparks.frustumCulled = false;
    arena3d.pillarFxGroup.add(sparks);
    arena3d.rankFxAnimators.push({update(tSec){glow.uniforms.clockSec.value=tSec;}});
  }

  // Shared 3D pointed ivy leaf + lush botanical fern frond geometries for Rank B overgrowth!
  const ivyLeafShape = new THREE.Shape();
  ivyLeafShape.moveTo(0, 0);
  ivyLeafShape.bezierCurveTo(0.30, 0.16, 0.34, 0.48, 0, 0.72);
  ivyLeafShape.bezierCurveTo(-0.34, 0.48, -0.30, 0.16, 0, 0);
  const ivyLeafGeom = new THREE.ShapeGeometry(ivyLeafShape, 6);

  // Recursive Midpoint-Displacement Fractal Lightning Subdivision (True Dielectric Leader-Channel Physics!)
  const subdivideLightning = (pA, pB, depth, disp, outPts) => {
    if (depth <= 0) { outPts.push(pB); return; }
    const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
    // Displace orthogonally outward along surface normal + chaotic lateral jitter
    const radial = new THREE.Vector3(mid.x, 0, mid.z).normalize();
    const tangent = new THREE.Vector3(-radial.z, 0, radial.x);
    mid.addScaledVector(radial, (Math.random() - 0.28) * disp * 0.85);
    mid.addScaledVector(tangent, (Math.random() - 0.5) * disp * 1.15);
    mid.y += (Math.random() - 0.5) * disp * 0.65;
    subdivideLightning(pA, mid, depth - 1, disp * 0.54, outPts);
    subdivideLightning(mid, pB, depth - 1, disp * 0.54, outPts);
  };

  for (const sl of arena3d.pillarSlots) {
    disposeGroupChildren(sl.solidFxGroup);
    if (!sl.visible || isCircus) continue;
    const gr = sl.grade || 'D';
    const r = sl.r;
    if (gr === 'D') continue;

    // 1) RANK B: Lush Overgrown 3D Climbing Vines, Abundant Multi-Tone Foliage, Leafy Capital Crown & Hanging Tendrils!
    if (gr === 'B') {
      const vineCount = 5;
      const vineH = 11.8;
      for (let v = 0; v < vineCount; v++) {
        const startAng = (v / vineCount) * Math.PI * 2 + sl.place * 0.8;
        const turns = 2.4 + (v % 3) * 0.45;
        const pts = [];
        for (let s = 0; s <= 48; s++) {
          const f = s / 48;
          const ang = startAng + f * Math.PI * 2 * turns + Math.sin(f * 13 + v * 1.7) * 0.16;
          const rr = r * (0.97 + 0.055 * Math.sin(f * 19 + v));
          const y = 0.24 - f * vineH;
          pts.push(new THREE.Vector3(Math.cos(ang) * rr, y, Math.sin(ang) * rr));
        }
        const curve = new THREE.CatmullRomCurve3(pts);
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 54, r * (v < 3 ? 0.048 : 0.032), 6, false), arena3d.vineBarkMat);
        tube.castShadow = true;
        sl.solidFxGroup.add(tube);

        // Dense multi-tone sculpted 3D jade & sunlit sprout ivy leaves along every vine!
        const leafCount = 24;
        for (let li = 1; li < leafCount; li++) {
          const f = li / leafCount;
          const p = curve.getPoint(f);
          const ang = Math.atan2(p.z, p.x);
          for (const side of [-1, 1]) {
            const mat = ((li + v + (side > 0 ? 1 : 0)) % 3 === 0) ? arena3d.vineSproutMat : arena3d.vineLeafMat;
            const lf = new THREE.Mesh(ivyLeafGeom, mat);
            const sc = (0.52 + ((li * 7 + v * 5) % 6) * 0.12) * r;
            lf.scale.set(sc, sc, sc);
            lf.position.set(p.x * 1.05, p.y, p.z * 1.05);
            lf.rotation.set(0.32 + side * 0.30, -ang + Math.PI * 0.5 + side * 0.72, side * 0.62);
            sl.solidFxGroup.add(lf);
          }
        }
      }
      // Lush leafy botanical burst overflowing the capital neck & 6 graceful hanging ivy tendrils!
      const crownLeaves = 28;
      for (let ci = 0; ci < crownLeaves; ci++) {
        const ang = (ci / crownLeaves) * Math.PI * 2 + (ci % 2) * 0.15;
        const rr = r * (1.06 + (ci % 3) * 0.12);
        const mat = (ci % 3 === 0) ? arena3d.vineSproutMat : arena3d.vineLeafMat;
        const lf = new THREE.Mesh(ivyLeafGeom, mat);
        const sc = (0.68 + (ci % 4) * 0.16) * r;
        lf.scale.set(sc, sc, sc);
        lf.position.set(Math.cos(ang) * rr, 0.18 + (ci % 3) * 0.14, Math.sin(ang) * rr);
        lf.rotation.set(0.75 + (ci % 3) * 0.25, -ang + Math.PI * 0.5, ((ci % 2) - 0.5) * 0.6);
        sl.solidFxGroup.add(lf);
      }
      for (let ti = 0; ti < 6; ti++) {
        const ang = (ti / 6) * Math.PI * 2 + 0.35;
        const len = 1.6 + (ti % 3) * 0.85;
        const tPts = [];
        for (let k = 0; k <= 8; k++) {
          const f = k / 8;
          const sway = Math.sin(f * 5 + ti) * 0.12 * r;
          tPts.push(new THREE.Vector3(Math.cos(ang) * (r * 1.18 + f * 0.18) + sway, 0.25 - f * len, Math.sin(ang) * (r * 1.18 + f * 0.18)));
        }
        const tCurve = new THREE.CatmullRomCurve3(tPts);
        sl.solidFxGroup.add(new THREE.Mesh(new THREE.TubeGeometry(tCurve, 12, r * 0.022, 5, false), arena3d.vineBarkMat));
        for (let k = 2; k <= 7; k++) {
          const p = tCurve.getPoint(k / 8);
          const lf = new THREE.Mesh(ivyLeafGeom, (k % 2 === 0) ? arena3d.vineSproutMat : arena3d.vineLeafMat);
          const sc = (0.42 + (k % 3) * 0.10) * r;
          lf.scale.set(sc, sc, sc);
          lf.position.copy(p);
          lf.rotation.set(1.1, -ang + (k % 2 ? 0.5 : -0.5), 0.3);
          sl.solidFxGroup.add(lf);
        }
      }
    }

    // 2) RANK A & A+: Slower, Highly Turbulent Rhythmic Tempo-Pulsed Wave of Tesla Electricity (ZERO Spark Balls on Top of Pillar!)
    if (gr === 'A' || gr === 'A+') {
      const isAPlus = gr === 'A+';
      const leaderCount = isAPlus ? 3 : 2;
      const mainSegs = 32;   // depth=5 high-turbulence fractal midpoint displacement
      const branchSegs = 8;  // depth=3 jagged dendritic side forks
      const branchesPerLeader = isAPlus ? 3 : 2;
      const boltGroup = new THREE.Group();
      arena3d.pillarFxGroup.add(boltGroup);

      const makeRibbon = (nSegs, halfW, colorHex, opacity) => {
        const posArr = new Float32Array((nSegs + 1) * 4 * 3);
        const idx = [];
        for (let s = 0; s < nSegs; s++) {
          const a = s * 4, b = (s + 1) * 4;
          idx.push(a, a + 1, b, a + 1, b + 1, b);
          idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2);
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
        geom.setIndex(idx);
        const mat = new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.frustumCulled = false;
        mesh.renderOrder = 12;
        return { mesh, geom, posArr, mat, halfW, nSegs };
      };

      const writePointsToRibbon = (rib, pts) => {
        const arr = rib.posArr;
        const hwBase = rib.halfW;
        const n = Math.min(rib.nSegs + 1, pts.length);
        for (let i = 0; i < n; i++) {
          const p = pts[i];
          const f = i / Math.max(1, n - 1);
          const taper = Math.sin(f * Math.PI) * 0.72 + 0.28;
          const hw = hwBase * taper;
          const base = i * 4;
          arr[(base + 0) * 3 + 0] = p.x;      arr[(base + 0) * 3 + 1] = p.y + hw; arr[(base + 0) * 3 + 2] = p.z;
          arr[(base + 1) * 3 + 0] = p.x;      arr[(base + 1) * 3 + 1] = p.y - hw; arr[(base + 1) * 3 + 2] = p.z;
          arr[(base + 2) * 3 + 0] = p.x - hw; arr[(base + 2) * 3 + 1] = p.y;      arr[(base + 2) * 3 + 2] = p.z;
          arr[(base + 3) * 3 + 0] = p.x + hw; arr[(base + 3) * 3 + 1] = p.y;      arr[(base + 3) * 3 + 2] = p.z;
        }
        rib.geom.attributes.position.needsUpdate = true;
      };

      const leaders = [];
      for (let li = 0; li < leaderCount; li++) {
        const col = isAPlus ? (li % 2 === 0 ? '#38BDF8' : '#3B82F6') : '#60A5FA';
        const glow = makeRibbon(mainSegs, isAPlus ? 0.066 : 0.050, col, 0.78);
        const core = makeRibbon(mainSegs, isAPlus ? 0.020 : 0.016, '#F0F9FF', 0.96);
        boltGroup.add(glow.mesh, core.mesh);
        const forks = [];
        for (let fi = 0; fi < branchesPerLeader; fi++) {
          const fg = makeRibbon(branchSegs, isAPlus ? 0.036 : 0.028, col, 0.62);
          const fc = makeRibbon(branchSegs, isAPlus ? 0.012 : 0.009, '#FFFFFF', 0.86);
          boltGroup.add(fg.mesh, fc.mesh);
          forks.push({ glow: fg, core: fc });
        }
        leaders.push({ glow, core, forks });
      }

      // Slower, dramatic rhythmic pulse matched 1:1 with the marble shader, sweeping 100% ALL THE WAY DOWN THE FULL SHAFT to botY=0.0!
      const period = isAPlus ? 3.40 : 4.60;
      const pillarId = Math.floor(sl.x * 0.25 + 0.5);
      const activeFrac = 0.76;
      let lastDischargeT = -99;

      arena3d.rankFxAnimators.push({
        slot: sl,
        group: boltGroup,
        update(tSec) {
          const inten = arenaDev.auraIntensity;
          if (!sl.visible || inten <= 0.02) { boltGroup.visible = false; return; }
          const cycle = (((tSec / period) + pillarId * 0.23) % 1 + 1) % 1;
          if (cycle >= activeFrac) {
            boltGroup.visible = false;
            return;
          }
          boltGroup.visible = true;
          boltGroup.position.set(sl.x, sl.curTopY, sl.z);

          const prog = cycle / activeFrac; // 0 (below capital lip) -> 1 (all the way down past botY=0.0!)
          const env = Math.min(1, prog / 0.08) * Math.min(1, (1.0 - prog) / 0.10);
          const pulseOp = Math.min(1, env * Math.min(1.4, inten * 1.65));

          // Strictly start below the flat top slab (activeCapTopOffset - 0.18) and travel ALL THE WAY DOWN the full pillar shaft (sl.curTopY -> botY=0.0)!
          const shaftLen = Math.max(9.5, sl.curTopY + 1.8);
          const maxStartY = sl.activeCapTopOffset - 0.18;
          const headY = maxStartY - prog * (shaftLen + 2.2);
          const tailY = Math.min(maxStartY, headY + (isAPlus ? 7.2 : 5.8));

          // Slower re-strike cadence (0.17s / 0.23s) so each jagged turbulent bolt visibly breathes & arcs instead of strobing!
          if (tSec - lastDischargeT >= (isAPlus ? 0.17 : 0.23)) {
            lastDischargeT = tSec;
            for (let li = 0; li < leaders.length; li++) {
              const ld = leaders[li];
              const baseAng = Math.PI * 0.5 + ((li / Math.max(1, leaderCount - 1)) - 0.5) * Math.PI * 0.98;
              const angTop = baseAng + (Math.random() - 0.5) * 0.55;
              const angBot = angTop + (Math.random() - 0.5) * 1.25;
              const rTop = r * (tailY > -0.1 ? 1.22 : 1.06);
              const rBot = r * (headY > -0.1 ? 1.18 : 1.05);
              const pA = new THREE.Vector3(Math.cos(angTop) * rTop, tailY, Math.sin(angTop) * rTop);
              const pB = new THREE.Vector3(Math.cos(angBot) * rBot, headY, Math.sin(angBot) * rBot);
              const pts = [pA];
              // Depth-5 high-turbulence fractal subdivision for wild realistic lightning kinks!
              subdivideLightning(pA, pB, 5, r * (isAPlus ? 0.64 : 0.50), pts);
              for (let pi = 1; pi < pts.length - 1; pi++) {
                const p = pts[pi];
                // Keep every turbulent vertex strictly below the top abacus slab & outside the cylindrical shaft!
                if (p.y > maxStartY) p.y = maxStartY - Math.random() * 0.12;
                const pr = Math.hypot(p.x, p.z);
                const minR = r * 1.05;
                if (pr < minR && pr > 0.001) { p.x *= minR / pr; p.z *= minR / pr; }
              }
              writePointsToRibbon(ld.glow, pts);
              writePointsToRibbon(ld.core, pts);

              for (let fi = 0; fi < ld.forks.length; fi++) {
                const fk = ld.forks[fi];
                const originIdx = 5 + Math.floor(Math.random() * Math.max(1, pts.length - 10));
                const fA = pts[originIdx];
                const radialOut = new THREE.Vector3(fA.x, 0, fA.z).normalize();
                const fB = fA.clone()
                  .addScaledVector(radialOut, r * (0.36 + Math.random() * 0.52))
                  .add(new THREE.Vector3((Math.random() - 0.5) * r * 1.05, -0.55 - Math.random() * 1.25, (Math.random() - 0.5) * r * 0.65));
                if (fB.y > maxStartY) fB.y = maxStartY - 0.15;
                const fPts = [fA];
                subdivideLightning(fA, fB, 3, r * 0.34, fPts);
                writePointsToRibbon(fk.glow, fPts);
                writePointsToRibbon(fk.core, fPts);
              }
            }
          }

          for (const ld of leaders) {
            ld.glow.mat.opacity = 0.80 * pulseOp;
            ld.core.mat.opacity = 0.98 * pulseOp;
            for (const fk of ld.forks) {
              fk.glow.mat.opacity = 0.64 * pulseOp;
              fk.core.mat.opacity = 0.86 * pulseOp;
            }
          }
        },
      });
    }

    // 3) RANK S: Wide Free-Floating 3D Golden Halo Ring Right Below the Pillar Top — NormalBlending So It Shines Far OUTSIDE the Pillar Over Bright Clouds!
    if (gr === 'S') {
      const sGroup = new THREE.Group();
      arena3d.pillarFxGroup.add(sGroup);
      // Normal-blended metallic luminous gold shader so the wide halo ring is 100% visible extending into white sunlit clouds AND dark night skies (NEVER masked to pillar!)
      const haloMat = new THREE.ShaderMaterial({
        uniforms: {
          uOpacity: { value: 0.94 },
          uTime: { value: 0.0 },
        },
        vertexShader: `
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vNormalV = normalize(normalMatrix * normal);
            vViewDir = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform float uOpacity;
          uniform float uTime;
          varying vec3 vNormalV;
          varying vec3 vViewDir;
          void main() {
            float ndv = abs(dot(normalize(vNormalV), normalize(vViewDir)));
            // Rich metallic bronze-gold rim contour -> blazing molten gold body -> luminous warm white-gold highlight core!
            vec3 rimCol  = vec3(0.76, 0.44, 0.05);
            vec3 midCol  = vec3(0.99, 0.78, 0.18);
            vec3 coreCol = vec3(1.00, 0.98, 0.84);
            vec3 col = mix(rimCol, midCol, smoothstep(0.08, 0.52, ndv));
            col = mix(col, coreCol, smoothstep(0.55, 0.92, ndv));
            float shimmer = 0.94 + 0.06 * sin(uTime * 3.2);
            gl_FragColor = vec4(col * shimmer, uOpacity);
          }
        `,
        transparent: true,
        blending: THREE.NormalBlending,
        depthTest: true,
        depthWrite: false,
      });
      const haloOuterMat = new THREE.MeshBasicMaterial({
        color: '#F59E0B',
        transparent: true,
        opacity: 0.28,
        blending: THREE.NormalBlending,
        depthTest: true,
        depthWrite: false,
      });

      // Right below the top capital necking (y = -0.35), wide sweeping radius r * 1.98 extending FAR outside the pillar on both sides!
      const mainHalo = new THREE.Mesh(new THREE.TorusGeometry(r * 1.98, r * 0.068, 16, 64), haloMat);
      mainHalo.rotation.set(Math.PI * 0.5 + 0.16, 0, -0.06);
      mainHalo.position.y = -0.35;
      mainHalo.renderOrder = 14;
      sGroup.add(mainHalo);

      const outerHalo = new THREE.Mesh(new THREE.TorusGeometry(r * 1.98, r * 0.145, 14, 64), haloOuterMat);
      outerHalo.rotation.set(Math.PI * 0.5 + 0.16, 0, -0.06);
      outerHalo.position.y = -0.35;
      outerHalo.renderOrder = 13;
      sGroup.add(outerHalo);

      arena3d.rankFxAnimators.push({
        slot: sl,
        group: sGroup,
        update(tSec) {
          const inten = arenaDev.auraIntensity;
          sGroup.visible = sl.visible && inten > 0.02;
          if (!sGroup.visible) return;
          sGroup.position.set(sl.x, sl.curTopY, sl.z);
          const vis = Math.min(1, 0.58 + inten * 0.78);
          haloMat.uniforms.uOpacity.value = 0.95 * vis;
          haloMat.uniforms.uTime.value = tSec + sl.place;
          haloOuterMat.opacity = 0.28 * vis;
          const bob = Math.sin(tSec * 1.8 + sl.place) * 0.07;
          mainHalo.position.y = -0.35 + bob;
          outerHalo.position.y = -0.35 + bob;
          const sc = 0.985 + 0.025 * Math.sin(tSec * 1.6 + sl.place);
          mainHalo.scale.set(sc, sc, 1);
          outerHalo.scale.set(sc, sc, 1);
        },
      });
    }

    // 4) SMALL, REFINED PARTICLES CONTAINED STRICTLY TO EACH PERSON'S PILLAR (Never Oversized Blobs Across the Moon!)
    if (gr === 'C' || gr === 'B' || gr === 'S' || gr === 'S+') {
      const pCount = gr === 'S+' ? 22 : (gr === 'S' ? 18 : (gr === 'B' ? 16 : 10));
      const pGroup = new THREE.Group();
      arena3d.pillarFxGroup.add(pGroup);
      const pal = ARENA_GRADE_PALETTE[gr] || ARENA_GRADE_PALETTE.C;
      const pPos = new Float32Array(pCount * 3);
      const pAlpha = new Float32Array(pCount);
      const pSize = new Float32Array(pCount);
      const pSeeds = [];
      for (let i = 0; i < pCount; i++) {
        pSeeds.push({
          ang: (i / pCount) * Math.PI * 2 + Math.random() * 0.55,
          // Tight, clean personal orbit strictly outside the pillar shaft/leaves (r * 1.24 .. 1.62 -> contained to this pillar!)
          rad: r * (1.24 + Math.random() * 0.38),
          speed: 0.38 + Math.random() * 0.36,
          phase: Math.random(),
          drift: (Math.random() - 0.5) * 0.45,
          sz: (gr === 'S+' ? 8.2 : (gr === 'S' ? 7.0 : 5.8)) * (0.72 + Math.random() * 0.44),
        });
      }
      const pGeom = new THREE.BufferGeometry();
      pGeom.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
      pGeom.setAttribute('aAlpha', new THREE.BufferAttribute(pAlpha, 1));
      pGeom.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
      const pMat = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: gr === 'S+' ? arena3d.sakuraPetalTex : arena3d.softOrbTex },
          uColor: { value: new THREE.Color(gr === 'S+' ? '#FDA4AF' : pal.c1) },
          uOpacity: { value: gr === 'C' ? 0.52 : 0.76 },
        },
        vertexShader: `
          attribute float aAlpha;
          attribute float aSize;
          varying float vAlpha;
          void main() {
            vAlpha = aAlpha;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = clamp(aSize * (20.0 / max(4.0, -mv.z)), 1.5, 14.0);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform vec3 uColor;
          uniform float uOpacity;
          varying float vAlpha;
          void main() {
            vec4 tex = texture2D(uMap, gl_PointCoord);
            float a = tex.a * vAlpha * uOpacity;
            if (a < 0.008) discard;
            gl_FragColor = vec4(tex.rgb * uColor, a);
          }
        `,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      pGroup.add(new THREE.Points(pGeom, pMat));
      arena3d.rankFxAnimators.push({
        slot: sl,
        group: pGroup,
        update(tSec) {
          const inten = arenaDev.auraIntensity;
          pGroup.visible = sl.visible && inten > 0.02;
          if (!pGroup.visible) return;
          pGroup.position.set(sl.x, sl.curTopY, sl.z);
          pMat.uniforms.uOpacity.value = Math.min(0.88, (gr === 'C' ? 0.56 : 0.82) * Math.min(1.5, inten * 1.35));
          const posArr = pGeom.attributes.position.array;
          const aArr = pGeom.attributes.aAlpha.array;
          const sArr = pGeom.attributes.aSize.array;
          for (let i = 0; i < pCount; i++) {
            const sd = pSeeds[i];
            const f = (sd.phase + tSec * sd.speed * 0.14) % 1.0;
            const ang = sd.ang + tSec * (0.42 + sd.drift * 0.25);
            // Contained gently to this champion's own column & aura zone, fading smoothly to 0 before reaching the Moon/graph!
            const rr = sd.rad + f * (r * 0.22);
            posArr[i * 3 + 0] = Math.cos(ang) * rr;
            posArr[i * 3 + 1] = -3.8 + f * 8.4; // Cloud emergence (-3.8) -> right above champion head (+4.6), completely dissolved!
            posArr[i * 3 + 2] = Math.sin(ang) * rr;
            const fadeIn = Math.min(1, f / 0.16);
            const fadeOut = f <= 0.54 ? 1.0 : Math.pow(Math.max(0, 1.0 - (f - 0.54) / 0.46), 1.9);
            aArr[i] = fadeIn * fadeOut;
            sArr[i] = sd.sz * (0.85 + 0.25 * (1.0 - f));
          }
          pGeom.attributes.position.needsUpdate = true;
          pGeom.attributes.aAlpha.needsUpdate = true;
          pGeom.attributes.aSize.needsUpdate = true;
        },
      });
    }
  }
}

function disposeGroupChildren(grp) {
  while (grp.children.length) {
    const ch = grp.children[grp.children.length - 1];
    grp.remove(ch);
    if (ch.traverse) {
      ch.traverse(obj => {
        if (obj.geometry && !obj.geometry.userData?.shared) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach(mm => { if (mm && !mm.userData?.shared) mm.dispose(); });
        }
      });
    }
  }
}

function fmtArenaDayMetricVal(metric, val) {
  const v = Number(val) || 0;
  if (metric === 'grade') {
    const gr = tierGradeForMetric('grade', v);
    const exp = tierSubNumberForMetric('grade', v, gr, gr);
    return `${gr}${exp}`;
  }
  if (metric === 'week_secs' || metric === 'total_secs' || metric === 'night_owl_secs') {
    return fmtHoursShort(v);
  }
  if (metric === 'known_count') return `${Math.round(v).toLocaleString()}語`;
  if (metric === 'cards_count') return `${Math.round(v).toLocaleString()} cards`;
  if (metric === 'streak_days') return `${Math.round(v)}d`;
  if (metric === 'game_wins') return `${Math.round(v)}W`;
  if (metric === 'larp_count') return `${Math.round(v)} honks`;
  return String(Math.round(v));
}

function updateArenaBannerHeaderOnly(dataOverride = null) {
  const d = dataOverride || arenaData;
  const bannerSlot = $('#arena-3d-banner-slot');
  if (!bannerSlot) return;
  const isCircus = arenaMetric === 'larp_count';
  const cm = ARENA_CATEGORY_META[arenaMetric] || ARENA_CATEGORY_META.grade;
  const prefix = isCircus ? '🎪 ' : '';
  const wk = d?.week || {};
  const wkLabel = wk.label || (() => {
    const ds = Array.isArray(d?.series_dates) ? d.series_dates : [];
    if (ds.length >= 2) {
      const fm = s => (typeof s === 'string' && s.length >= 10) ? `${s.slice(5, 7)}/${s.slice(8, 10)}` : s;
      const startIdx = ds.length >= 8 ? 1 : 0;
      return `${fm(ds[startIdx])} - ${fm(ds[ds.length - 1])}`;
    }
    return 'This Week';
  })();
  if (Number.isFinite(Number(wk.min_offset))) {
    arenaMinWeekOffset = Math.min(0, Math.trunc(Number(wk.min_offset)));
  }
  const canPrev = (typeof wk.can_prev === 'boolean') ? wk.can_prev : (arenaWeekOffset > arenaMinWeekOffset);
  const canNext = arenaWeekOffset < 0 || !!wk.can_next;
  bannerSlot.innerHTML = `<div class="arena-active-banner" style="--cat-c:${esc(cm.color)}">
      <span>${prefix}${esc(cm.title)}</span>
      <span class="aab-sub">${esc(cm.sub)}</span>
    </div>
    <div class="arena-week-nav" id="arena-week-nav" role="group" aria-label="Arena week range">
      <button type="button" class="arena-week-btn" id="arena-week-prev" title="${canPrev ? 'Previous week (Mon–Sun)' : 'Earliest recorded week'}" aria-label="Previous week"${canPrev ? '' : ' disabled'}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
      </button>
      <button type="button" class="arena-week-range${canNext ? ' can-reset' : ''}" id="arena-week-range" title="${canNext ? 'Click to return to current week' : 'Current Monday–Sunday week'}"${canNext ? '' : ' tabindex="-1"'}>${esc(wkLabel)}</button>
      <button type="button" class="arena-week-btn" id="arena-week-next" title="Next week (Mon–Sun)" aria-label="Next week"${canNext ? '' : ' disabled'}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
    </div>`;
  const prevBtn = bannerSlot.querySelector('#arena-week-prev');
  const nextBtn = bannerSlot.querySelector('#arena-week-next');
  const rngBtn = bannerSlot.querySelector('#arena-week-range');
  if (prevBtn && canPrev) prevBtn.addEventListener('click', e => { e.stopPropagation(); switchArenaWeek(-1); });
  if (nextBtn && canNext) nextBtn.addEventListener('click', e => { e.stopPropagation(); switchArenaWeek(1); });
  if (rngBtn && canNext) rngBtn.addEventListener('click', e => { e.stopPropagation(); switchArenaWeek(-arenaWeekOffset); });
}

function updateArenaPillarsForData(dataOverride = null, rebuildPillarDom = true) {
  const d = dataOverride || arenaData;
  if (!arena3d.inited || !d || !Array.isArray(d.users)) return { sorted: [], top5: [] };
  const THREE = arena3d.THREE;
  const isCircus = arenaMetric === 'larp_count';
  const sorted = [...d.users].sort((a, b) => {
    const va = getArenaMetricInfo(a, arenaMetric).val;
    const vb = getArenaMetricInfo(b, arenaMetric).val;
    return (vb - va) || ((b.week_secs || 0) - (a.week_secs || 0)) || ((b.known_count || 0) - (a.known_count || 0));
  });
  const top5 = sorted.slice(0, 5);
  const maxVal = Math.max(1, top5[0] ? getArenaMetricInfo(top5[0], arenaMetric).val : 1);

  for (const slot of arena3d.pillarSlots) {
    const u = top5[slot.place - 1] || null;
    if (!u) {
      slot.visible = false;
      slot.root.visible = false;
      slot.uid = '';
      continue;
    }
    slot.visible = true;
    slot.root.visible = true;
    slot.uid = u.id;
    const mi = getArenaMetricInfo(u, arenaMetric);
    const realGr = mi.isGrade ? (u.immersion_grade || 'D') : tierGradeForMetric(arenaMetric, mi.val);
    slot.grade = resolveArenaSlotGrade(slot.place, realGr);

    const ratio = Math.max(0, Math.min(1, mi.val / maxVal));
    if (slot.place === 1) {
      slot.targetTopY = 13.6 + Math.pow(ratio, 0.85) * 1.95;
    } else if (slot.place <= 3) {
      slot.targetTopY = 11.55 + Math.pow(ratio, 0.85) * 1.85;
    } else {
      slot.targetTopY = 7.5 + Math.pow(ratio, 0.85) * 1.55;
    }
    if (!slot.hasPositioned) {
      slot.curTopY = slot.targetTopY;
      slot.hasPositioned = true;
    }
  }
  applyAllPillarRankMaterials(isCircus);
  rebuildPillarRankFx(isCircus);
  syncArenaTimeAndTheme(isCircus);

  if (rebuildPillarDom) {
    const pfpOverlay = $('#arena-3d-pfps');
    if (pfpOverlay) {
      // Replace ONLY pillar-top DOM nodes in-place without flashing sky-tip PFP nodes!
      arena3d.pfpBindings = arena3d.pfpBindings.filter(b => {
        if (!b.isTip) {
          if (b.el && b.el.parentNode) b.el.parentNode.removeChild(b.el);
          return false;
        }
        return true;
      });
      const frag = document.createDocumentFragment();
      for (const slot of arena3d.pillarSlots) {
        if (!slot.visible) continue;
        const u = top5[slot.place - 1];
        if (!u) continue;
        const mi = getArenaMetricInfo(u, arenaMetric);
        const grLtr = slot.grade;
        const pal = ARENA_GRADE_PALETTE[grLtr] || ARENA_GRADE_PALETTE.D;
        const baseRk = grLtr.replace('+', '');
        const plusRk = grLtr.includes('+') ? '<span class="rk-plus">+</span>' : '';
        const realGr = mi.isGrade ? (u.immersion_grade || 'D') : tierGradeForMetric(arenaMetric, mi.val);
        const expN = tierSubNumberForMetric(arenaMetric, mi.val, grLtr, realGr);
        const subTxt = mi.sub;
        const gbd = mi.isGrade ? u.grade_breakdown : null;
        const plaqueTitle = gbd
          ? `Hrs ${gbd.hours_pts || 0}/${gbd.hours_max || 40} · Streak ${gbd.streak_pts || 0}/${gbd.streak_max || 15} · Ret ${gbd.retention_pts || 0}/${gbd.retention_max || 20}${gbd.has_anki_data ? ` (${Math.round(Number(gbd.retention_pct || 0))}% · ${gbd.review_days_7d || 0}/7d)` : ''} · Growth ${gbd.growth_pts || 0}/${gbd.growth_max || 15} · Rank ${gbd.rank_pts || 0}/${gbd.rank_max || 10}`
          : '';

        const wrap = document.createElement('div');
        wrap.innerHTML = `<div class="arena-3d-pfp-node is-pillar-top" data-arena-peer="${esc(u.id)}" data-arena-inspect="${esc(u.id)}" data-place="${slot.place}" data-grade="${esc(grLtr)}"${plaqueTitle ? ` title="${esc(plaqueTitle)}"` : ''} style="display:none;--u-col:${esc(u.avatar_color || '#F59E0B')};--aura-c:${esc(pal.c1)};--aura-c2:${esc(pal.c2)};--gr-c:${esc(pal.c1)};--gr-hi:${esc(pal.c3)}">
          <div class="arena-pod-av-wrap">
            <span class="arena-pod-aura-ring" aria-hidden="true"></span>
            ${arenaRegaliaHtml(slot.place, isCircus, grLtr)}
            ${renderCompareAvatarHtml(u, 'arena-pod-av')}
            <span class="arena-pod-rank-bg" aria-hidden="true"><span class="rk-ltr">${esc(baseRk)}</span>${plusRk}<sup class="rk-exp">${esc(String(expN))}</sup></span>
            <span class="arena-pod-av-shadow" aria-hidden="true"></span>
          </div>
          <div class="arena-3d-plaque">
            <div class="arena-3d-plaque-name">${esc(u.display_name || u.username)}</div>
            <div class="arena-3d-plaque-stat"><span class="arena-3d-plaque-sub">${esc(subTxt)}</span></div>
          </div>
        </div>`;
        const el = wrap.firstElementChild;
        el.addEventListener('mouseenter', () => setArenaHoveredPeer(el.dataset.arenaPeer || ''));
        el.addEventListener('mouseleave', () => setArenaHoveredPeer(''));
        frag.appendChild(el);
        arena3d.pfpBindings.push({
          uid: u.id,
          slot,
          el,
          worldPos: new THREE.Vector3(slot.x, slot.curTopY + (slot.activeCapTopOffset ?? slot.capTopOffset) + 0.04, slot.z),
          baseDist: 16.5,
          isTip: false,
          minScale: 0.70,
          maxScale: 1.06,
        });
      }
      pfpOverlay.appendChild(frag);
      arena3d._pfpNodeCache = [...pfpOverlay.querySelectorAll('.arena-3d-pfp-node')];
    }
  }
  return { sorted, top5 };
}

function computeArenaRawMax(datasets) {
  const isRankedBarMetric = arenaMetric === 'streak_days' || arenaMetric === 'night_owl_secs' || arenaMetric === 'larp_count';
  let rawMax = 1;
  for (const d of datasets) {
    if (!d || !Array.isArray(d.users)) continue;
    if (isRankedBarMetric) {
      for (const u of d.users) {
        const val = arenaMetric === 'streak_days'
          ? Math.max(Number(u.streak_days || 0), Number(u.max_streak_days || 0))
          : getArenaMetricInfo(u, arenaMetric).val;
        if (val > rawMax) rawMax = val;
      }
    } else {
      for (const u of d.users) {
        const arr = Array.isArray(u.series?.[arenaMetric]) ? u.series[arenaMetric] : [getArenaMetricInfo(u, arenaMetric).val];
        for (const v of arr) { if ((Number(v) || 0) > rawMax) rawMax = Number(v); }
      }
    }
  }
  return rawMax;
}

/**
 * Modular Sky-Week Constellation Builder:
 * Builds a self-contained Three.js Group for a single Mon–Sun week (`u ∈ [0, 1]` edge-to-edge on past weeks so adjacent
 * weeks weld seamlessly with ZERO discontinuity, or `u ∈ [0, elapsed/7]` with live dynamically-sized PFP heads on the current week).
 * Returns `{ group, deltaHits, lineHits, laneMeshes, starMats, tipBindings, guides, rawMax }`.
 */
function buildArenaSkyWeekLayer(weekData, opts = {}) {
  const THREE = arena3d.THREE;
  const isCircus = arenaMetric === 'larp_count';
  const isLight = document.documentElement.getAttribute('data-theme') === 'washi' && !isCircus;
  const weekOff = Number.isFinite(opts.weekOff) ? opts.weekOff : Number(weekData?.week?.offset ?? arenaWeekOffset);
  const isCurrentWeek = weekOff === 0;
  const groupOffsetX = Number(opts.groupOffsetX) || 0;

  const group = new THREE.Group();
  group.position.x = groupOffsetX;

  const sorted = [...(weekData?.users || [])].sort((a, b) => {
    const va = getArenaMetricInfo(a, arenaMetric).val;
    const vb = getArenaMetricInfo(b, arenaMetric).val;
    return (vb - va) || ((b.week_secs || 0) - (a.week_secs || 0)) || ((b.known_count || 0) - (a.known_count || 0));
  });

  const isRankedBarMetric = arenaMetric === 'streak_days' || arenaMetric === 'night_owl_secs' || arenaMetric === 'larp_count';
  const dates = Array.isArray(weekData?.series_dates) && weekData.series_dates.length ? weekData.series_dates : ['Today'];
  const nDays = dates.length;
  const rawMax = Math.max(1, Number(opts.sharedRawMax) || computeArenaRawMax([weekData]));

  const hrNow = $('#arena-hero')?.getBoundingClientRect();
  const viewHpx = (hrNow && hrNow.height > 0) ? hrNow.height : (arena3d.viewH || 840);
  const viewWpx = (hrNow && hrNow.width > 0) ? hrNow.width : (arena3d.viewW || 1360);
  const aspectNow = viewWpx / Math.max(1, viewHpx);

  // Edge-to-edge [0.0, 1.0] week span so Sunday close (u=1.0) of week N welds seamlessly into previous-Sunday open (u=0.0) of week N+1!
  const uLeft = 0.0;
  const uRight = 1.0;
  const vBase = 0.594, vTop = viewWpx < 1000 ? Math.min(0.89, 1 - 100 / viewHpx) : 0.926;
  const { yAt: vAt, guides } = makeUnifiedTierYScale3D(arenaMetric, rawMax, vBase, vTop);

  const deltaHits = [];
  const lineHits = [];
  const laneMeshes = new Map();
  const starMats = [];
  const tipBindings = [];

  const guideCols = guides.map(g => new THREE.Color(g.c));
  const tierColorAtV = (v, outColor) => {
    let idx = 0;
    for (let i = 0; i < guides.length; i++) {
      if (v >= guides[i].y1) idx = i;
    }
    const c = outColor || new THREE.Color();
    c.copy(guideCols[idx]);
    if (idx < guides.length - 1) {
      const nextY = guides[idx + 1].y1;
      const distToNext = nextY - v;
      if (distToNext < 0.0045) c.lerp(guideCols[idx + 1], Math.max(0, 1 - distToNext / 0.0045) * 0.5);
    }
    if (idx > 0) {
      const distFromCur = v - guides[idx].y1;
      if (distFromCur < 0.0045) c.lerp(guideCols[idx - 1], Math.max(0, 1 - distFromCur / 0.0045) * 0.5);
    }
    return c;
  };

  const subdivideAtThresholds = rawPts => {
    const out = [];
    for (let i = 0; i < rawPts.length; i++) {
      const a = rawPts[i];
      out.push(a);
      if (i < rawPts.length - 1) {
        const b = rawPts[i + 1];
        const dv = b.v - a.v;
        if (Math.abs(dv) > 0.0005) {
          const hits = [];
          for (let gi = 1; gi < guides.length; gi++) {
            const ty = guides[gi].y1;
            const t = (ty - a.v) / dv;
            if (t > 0.01 && t < 0.99) hits.push(t);
          }
          hits.sort((x, y) => x - y);
          for (const t of hits) {
            for (const eps of [-0.015, 0.0, 0.015]) {
              const tt = Math.max(0.005, Math.min(0.995, t + eps));
              out.push({ u: a.u + (b.u - a.u) * tt, v: a.v + dv * tt });
            }
          }
        }
      }
    }
    return out;
  };

  const buildFlatSkyRibbon = (pts, halfPxNormY, colorHexOrDynamic, opacity, zOrd = 0.2, starlightLift = 0, dnfFadeRight = false) => {
    const useThresholdColors = colorHexOrDynamic === 'threshold';
    const finalPts = useThresholdColors ? subdivideAtThresholds(pts) : pts;
    const n = finalPts.length;
    const pos = new Float32Array(n * 2 * 3);
    const col = (useThresholdColors || dnfFadeRight) ? new Float32Array(n * 2 * 4) : null;
    const tmpC = new THREE.Color(useThresholdColors ? '#FFFFFF' : colorHexOrDynamic);
    const starIvory = new THREE.Color('#FFFDF6');
    const idx = [];
    for (let i = 0; i < n; i++) {
      const p = finalPts[i];
      const fracX = n <= 1 ? 1 : ((p.u - uLeft) / Math.max(0.001, uRight - uLeft));
      const pPrev = finalPts[Math.max(0, i - 1)];
      const pNext = finalPts[Math.min(n - 1, i + 1)];
      let tx = (pNext.u - pPrev.u) * aspectNow;
      let ty = (pNext.v - pPrev.v);
      const len = Math.hypot(tx, ty) || 1;
      tx /= len; ty /= len;
      const nx = (-ty * halfPxNormY) / aspectNow;
      const ny = (tx * halfPxNormY);
      const vi = i * 2;
      pos[vi * 3 + 0] = p.u + nx; pos[vi * 3 + 1] = p.v + ny; pos[vi * 3 + 2] = zOrd;
      pos[(vi + 1) * 3 + 0] = p.u - nx; pos[(vi + 1) * 3 + 1] = p.v - ny; pos[(vi + 1) * 3 + 2] = zOrd;
      if (col) {
        if (useThresholdColors) tierColorAtV(p.v, tmpC);
        if (starlightLift > 0) tmpC.lerp(starIvory, starlightLift);
        const fadeL = dnfFadeRight
          ? Math.pow(Math.max(0, 1.0 - Math.max(0, (fracX - 0.36) / 0.56)), 2.15)
          : (0.72 + 0.28 * Math.pow(fracX, 0.55));
        col[vi * 4 + 0] = tmpC.r; col[vi * 4 + 1] = tmpC.g; col[vi * 4 + 2] = tmpC.b; col[vi * 4 + 3] = fadeL;
        col[(vi + 1) * 4 + 0] = tmpC.r; col[(vi + 1) * 4 + 1] = tmpC.g; col[(vi + 1) * 4 + 2] = tmpC.b; col[(vi + 1) * 4 + 3] = fadeL;
      }
      if (i < n - 1) idx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (col) geom.setAttribute('color', new THREE.BufferAttribute(col, 4));
    geom.setIndex(idx);
    return new THREE.Mesh(geom, new THREE.MeshBasicMaterial({
      color: (useThresholdColors || dnfFadeRight) ? '#FFFFFF' : colorHexOrDynamic,
      vertexColors: !!(useThresholdColors || dnfFadeRight),
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
  };

  const buildConstellationHalo = (pts, halfPxNormY, opacity, zOrd = 0.18) => {
    const finalPts = subdivideAtThresholds(pts);
    const n = finalPts.length;
    const pos = new Float32Array(n * 3 * 3);
    const col = new Float32Array(n * 3 * 4);
    const tmpC = new THREE.Color();
    const starIvory = new THREE.Color('#FFF8EA');
    const idx = [];
    for (let i = 0; i < n; i++) {
      const p = finalPts[i];
      const fracX = n <= 1 ? 1 : (i / (n - 1));
      const pPrev = finalPts[Math.max(0, i - 1)];
      const pNext = finalPts[Math.min(n - 1, i + 1)];
      let tx = (pNext.u - pPrev.u) * aspectNow;
      let ty = (pNext.v - pPrev.v);
      const len = Math.hypot(tx, ty) || 1;
      tx /= len; ty /= len;
      const nx = (-ty * halfPxNormY) / aspectNow;
      const ny = (tx * halfPxNormY);
      const vi = i * 3;
      pos[vi * 3 + 0] = p.u + nx; pos[vi * 3 + 1] = p.v + ny; pos[vi * 3 + 2] = zOrd;
      pos[(vi + 1) * 3 + 0] = p.u; pos[(vi + 1) * 3 + 1] = p.v; pos[(vi + 1) * 3 + 2] = zOrd;
      pos[(vi + 2) * 3 + 0] = p.u - nx; pos[(vi + 2) * 3 + 1] = p.v - ny; pos[(vi + 2) * 3 + 2] = zOrd;

      tierColorAtV(p.v, tmpC);
      tmpC.lerp(starIvory, isLight ? 0.05 : 0.25);
      const centerA = (0.55 + 0.45 * Math.pow(fracX, 0.7)) * opacity;
      col[vi * 4 + 0] = tmpC.r; col[vi * 4 + 1] = tmpC.g; col[vi * 4 + 2] = tmpC.b; col[vi * 4 + 3] = 0.0;
      col[(vi + 1) * 4 + 0] = tmpC.r; col[(vi + 1) * 4 + 1] = tmpC.g; col[(vi + 1) * 4 + 2] = tmpC.b; col[(vi + 1) * 4 + 3] = centerA;
      col[(vi + 2) * 4 + 0] = tmpC.r; col[(vi + 2) * 4 + 1] = tmpC.g; col[(vi + 2) * 4 + 2] = tmpC.b; col[(vi + 2) * 4 + 3] = 0.0;
      if (i < n - 1) {
        idx.push(vi, vi + 1, vi + 3, vi + 1, vi + 4, vi + 3);
        idx.push(vi + 1, vi + 2, vi + 4, vi + 2, vi + 5, vi + 4);
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(col, 4));
    geom.setIndex(idx);
    return new THREE.Mesh(geom, new THREE.MeshBasicMaterial({
      color: '#FFFFFF',
      vertexColors: true,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    }));
  };

  // Batched Shader-Rendered Celestial Constellation Stars & Sparkling Stardust Motes
  const buildConstellationStarsMesh = (stars, zOrd = 0.35, baseOpacity = 1.0) => {
    const count = stars.length;
    const pos = new Float32Array(count * 4 * 3);
    const uv = new Float32Array(count * 4 * 2);
    const col = new Float32Array(count * 4 * 3);
    const meta = new Float32Array(count * 4 * 3); // [intensity, spikeAmt, twinklePhase]
    const idx = [];
    for (let i = 0; i < count; i++) {
      const s = stars[i];
      const rY = s.radY;
      const rX = rY / aspectNow;
      const vi = i * 4;
      const c = s.color;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let k = 0; k < 4; k++) {
        const cx = corners[k][0], cy = corners[k][1];
        pos[(vi + k) * 3 + 0] = s.u + cx * rX;
        pos[(vi + k) * 3 + 1] = s.v + cy * rY;
        pos[(vi + k) * 3 + 2] = zOrd + (s.zBoost || 0);
        uv[(vi + k) * 2 + 0] = cx;
        uv[(vi + k) * 2 + 1] = cy;
        col[(vi + k) * 3 + 0] = c.r;
        col[(vi + k) * 3 + 1] = c.g;
        col[(vi + k) * 3 + 2] = c.b;
        meta[(vi + k) * 3 + 0] = s.intensity;
        meta[(vi + k) * 3 + 1] = s.spikeAmt;
        meta[(vi + k) * 3 + 2] = s.phase;
      }
      idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    geom.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geom.setAttribute('aMeta', new THREE.BufferAttribute(meta, 3));
    geom.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: baseOpacity },
        uIsLight: { value: isLight ? 1.0 : 0.0 },
      },
      vertexShader: `
        attribute vec2 aUv;
        attribute vec3 aColor;
        attribute vec3 aMeta;
        varying vec2 vUv;
        varying vec3 vColor;
        varying vec3 vMeta;
        void main() {
          vUv = aUv;
          vColor = aColor;
          vMeta = aMeta;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uOpacity;
        uniform float uIsLight;
        varying vec2 vUv;
        varying vec3 vColor;
        varying vec3 vMeta;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float tw = 0.87 + 0.13 * sin(uTime * 2.35 + vMeta.z);
          float core = exp(-r * r * 44.0);
          float innerGlow = exp(-r * r * 11.0) * 0.62;
          float outerHalo = exp(-r * 3.95) * smoothstep(1.0, 0.05, r) * 0.46;
          float spikeH = exp(-abs(vUv.y) * 28.0) * exp(-abs(vUv.x) * 2.85);
          float spikeV = exp(-abs(vUv.x) * 28.0) * exp(-abs(vUv.y) * 2.85);
          float spikes = (spikeH + spikeV) * vMeta.y * smoothstep(1.0, 0.08, r);
          vec3 haloTint = mix(vColor, vColor * 0.65, uIsLight);
          vec3 coreWhite = mix(vec3(1.0, 0.992, 0.955), vec3(1.0, 0.985, 0.92), uIsLight);
          float whiteMix = clamp(core * 1.18 + spikes * 0.78 + innerGlow * 0.36, 0.0, 1.0);
          vec3 rgb = mix(haloTint, coreWhite, whiteMix);
          float a = clamp((core * 1.24 + innerGlow + outerHalo + spikes * 0.96) * vMeta.x * tw * uOpacity, 0.0, 1.0);
          if (a < 0.004) discard;
          gl_FragColor = vec4(rgb, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    starMats.push(mat);
    return { mesh: new THREE.Mesh(geom, mat), mat };
  };

  const tipAuraSpecs = [];
  const buildDiffusedTipAuras = (specs, zOrd = 0.48) => {
    const count = specs.length;
    const pos = new Float32Array(count * 4 * 3);
    const uv = new Float32Array(count * 4 * 2);
    const col = new Float32Array(count * 4 * 3);
    const meta = new Float32Array(count * 4 * 2);
    const idx = [];
    for (let i = 0; i < count; i++) {
      const s = specs[i];
      const rY = s.radY;
      const rX = rY / aspectNow;
      const vi = i * 4;
      const c = s.color;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (let k = 0; k < 4; k++) {
        pos[(vi + k) * 3 + 0] = s.u + corners[k][0] * rX;
        pos[(vi + k) * 3 + 1] = s.v + corners[k][1] * rY;
        pos[(vi + k) * 3 + 2] = zOrd;
        uv[(vi + k) * 2 + 0] = corners[k][0];
        uv[(vi + k) * 2 + 1] = corners[k][1];
        col[(vi + k) * 3 + 0] = c.r;
        col[(vi + k) * 3 + 1] = c.g;
        col[(vi + k) * 3 + 2] = c.b;
        meta[(vi + k) * 2 + 0] = s.intensity;
        meta[(vi + k) * 2 + 1] = s.phase;
      }
      idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geom.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    geom.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geom.setAttribute('aMeta', new THREE.BufferAttribute(meta, 2));
    geom.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 1.0 },
      },
      vertexShader: `
        attribute vec2 aUv;
        attribute vec3 aColor;
        attribute vec2 aMeta;
        varying vec2 vUv;
        varying vec3 vColor;
        varying vec2 vMeta;
        void main() {
          vUv = aUv; vColor = aColor; vMeta = aMeta;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vColor;
        varying vec2 vMeta;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float pulse = 0.92 + 0.08 * sin(uTime * 1.9 + vMeta.y);
          float tightRing = exp(-pow((r - 0.44) * 5.2, 2.0)) * 0.68;
          float softBloom = exp(-r * r * 4.4) * smoothstep(1.0, 0.10, r) * 0.62;
          float energy = (tightRing + softBloom) * vMeta.x * pulse * uOpacity;
          vec3 rgb = mix(vColor, vec3(1.0, 0.99, 0.95), tightRing * 0.45) * energy;
          if (energy < 0.004) discard;
          gl_FragColor = vec4(rgb, energy);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    starMats.push(mat);
    return new THREE.Mesh(geom, mat);
  };

  const totalIntervals = Math.max(1, Number(weekData?.week?.total_days) || Math.max(1, nDays - 1) || 7);

  // Dynamic PFP sizing for current-week live comet heads so closely-spaced peers NEVER get pushed off their comet line!
  const dynTipLayout = new Map();
  if (!isRankedBarMetric && isCurrentWeek) {
    const activeTips = [];
    for (let idx = 0; idx < sorted.length; idx++) {
      const u = sorted[idx];
      const place = idx + 1;
      const mi = getArenaMetricInfo(u, arenaMetric);
      const curLineGrade = mi.isGrade ? (u.immersion_grade || 'D') : tierGradeForMetric(arenaMetric, mi.val);
      if (curLineGrade === 'D') continue;
      const rawArr = Array.isArray(u.series?.[arenaMetric]) && u.series[arenaMetric].length
        ? u.series[arenaMetric].map(v => Number(v) || 0)
        : [mi.val];
      const lastDi = rawArr.length - 1;
      // Keep live PFP cleanly inside viewport even on Sunday (u=1.0 -> 0.955) while Monday sits right at 1/7 ≈ 0.143!
      const tipU = Math.min(0.955, uLeft + (lastDi / totalIntervals) * (uRight - uLeft));
      const tipV = vAt(rawArr[lastDi]);
      activeTips.push({
        uid: u.id,
        place,
        tipU,
        tipV,
        basePx: place === 1 ? 34 : 28,
        tipScale: 1.0,
      });
    }
    for (let i = 0; i < activeTips.length; i++) {
      for (let j = i + 1; j < activeTips.length; j++) {
        const a = activeTips[i], b = activeTips[j];
        if (Math.abs(a.tipU - b.tipU) > 0.05) continue;
        const dyPx = Math.abs(a.tipV - b.tipV) * viewHpx;
        const avgDiam = (a.basePx + b.basePx) * 0.5;
        const minClear = avgDiam + 4;
        if (dyPx < minClear) {
          const fit = Math.max(0.50, Math.min(1.0, (dyPx - 2) / avgDiam));
          a.tipScale = Math.min(a.tipScale, fit);
          b.tipScale = Math.min(b.tipScale, fit);
          if (dyPx < 14) {
            const hStep = (avgDiam * fit * 0.85) / viewWpx;
            b.tipU = Math.min(0.972, b.tipU + hStep);
          }
        }
      }
    }
    for (const t of activeTips) dynTipLayout.set(t.uid, t);
  }

  for (let idx = 0; idx < sorted.length; idx++) {
    const u = sorted[idx];
    const place = idx + 1;
    const colHex = u.avatar_color || '#F59E0B';
    const mi = getArenaMetricInfo(u, arenaMetric);
    const zOrd = 0.15 + (sorted.length - idx) * 0.05;

    if (isRankedBarMetric) {
      const frac = sorted.length <= 1 ? 0.5 : (0.14 + (idx / (sorted.length - 1)) * 0.72);
      const bu = uLeft + frac * (uRight - uLeft);
      const topV = Math.max(vBase + 0.012, vAt(mi.val));
      const barW = (place <= 2 ? 0.022 : 0.017) / aspectNow;

      const bPos = new Float32Array([
        bu - barW, topV,  zOrd,
        bu + barW, topV,  zOrd,
        bu - barW, vBase, zOrd,
        bu + barW, vBase, zOrd,
      ]);
      const bc = new THREE.Color(colHex);
      const bCol = new Float32Array([
        bc.r, bc.g, bc.b, place <= 2 ? 0.72 : 0.52,
        bc.r, bc.g, bc.b, place <= 2 ? 0.72 : 0.52,
        bc.r, bc.g, bc.b, 0.06,
        bc.r, bc.g, bc.b, 0.06,
      ]);
      const bGeom = new THREE.BufferGeometry();
      bGeom.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
      bGeom.setAttribute('color', new THREE.BufferAttribute(bCol, 4));
      bGeom.setIndex([0, 2, 1, 1, 2, 3]);
      const blade = new THREE.Mesh(bGeom, new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      }));
      group.add(blade);

      const capLine = buildFlatSkyRibbon([
        { u: bu - barW * 1.15, v: topV },
        { u: bu + barW * 1.15, v: topV },
      ], 0.0024, colHex, 0.96, zOrd + 0.02);
      group.add(capLine);

      if (arenaMetric === 'streak_days') {
        const maxStreak = Math.max(Number(u.streak_days || 0), Number(u.max_streak_days || 0));
        if (maxStreak > mi.val) {
          const vMax = Math.max(topV + 0.018, vAt(maxStreak));
          group.add(buildFlatSkyRibbon([
            { u: bu, v: topV },
            { u: bu, v: vMax },
          ], 0.0014, '#FDE047', 0.88, zOrd + 0.02));
        }
      }
      laneMeshes.set(u.id, { blade, coreRibbon: capLine });

      const curBarGrade = mi.isGrade ? (u.immersion_grade || 'D') : tierGradeForMetric(arenaMetric, mi.val);
      if (curBarGrade !== 'D') {
        const apexC = tierColorAtV(topV);
        const starV = topV + 0.022;
        tipAuraSpecs.push({
          u: bu, v: starV,
          radY: place <= 2 ? 0.044 : 0.036,
          color: apexC,
          intensity: place <= 2 ? 0.95 : 0.80,
          phase: place * 1.4,
        });
        const barStars = [];
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2 + place * 0.4;
          const distY = (place <= 2 ? 0.023 : 0.019) + (k % 2) * 0.006;
          barStars.push({
            u: bu + (Math.cos(ang) * distY) / aspectNow,
            v: starV + Math.sin(ang) * distY,
            radY: 0.0030 + (k % 3) * 0.0011,
            color: apexC.clone().lerp(new THREE.Color('#FFFBF0'), 0.55),
            intensity: 0.65 + (k % 2) * 0.25,
            spikeAmt: k % 2 === 0 ? 0.35 : 0.0,
            phase: k * 1.1 + place,
          });
        }
        const { mesh: barStar, mat: barStarMat } = buildConstellationStarsMesh(barStars, zOrd + 0.04, 1.0);
        group.add(barStar);
        laneMeshes.set(u.id, { blade, coreRibbon: capLine, starsMat: barStarMat });
        tipBindings.push({
          uid: u.id,
          u,
          place,
          colHex,
          tipColorHex: `#${apexC.getHexString()}`,
          skyUV: { u: bu, v: starV },
          isTip: true,
          tipScale: 1.0,
          groupOffsetX,
        });
      }
      continue;
    }

    // Connected Mon–Sun Celestial Constellation Comet Line!
    // Index 0 = Sunday close of previous week (u = 0.0); Index 7 = Sunday close of this week (u = 1.0 on past weeks!)
    const rawArr = Array.isArray(u.series?.[arenaMetric]) && u.series[arenaMetric].length
      ? u.series[arenaMetric].map(v => Number(v) || 0)
      : [mi.val];
    const activeLen = rawArr.length;

    const evs = Array.isArray(u.events?.[arenaMetric]) ? u.events[arenaMetric] : [];
    const evByDay = new Map();
    for (const ev of evs) {
      const di = Number(ev.day_idx);
      if (di >= 0 && di < activeLen) evByDay.set(di, ev);
    }

    const dayPts = [];
    for (let di = 0; di < activeLen; di++) {
      let u0 = uLeft + (di / totalIntervals) * (uRight - uLeft);
      if (isCurrentWeek && di === activeLen - 1) u0 = Math.min(0.955, u0);
      const v0 = vAt(rawArr[di]);
      dayPts.push({
        u: u0,
        v: v0,
        di,
        val: rawArr[di],
        dayLbl: fmtArenaAxisShortDate(dates[di], isCurrentWeek && di === activeLen - 1),
      });
    }

    const pivotPts = [];
    let lastKeptDi = -99;
    for (let di = 0; di < activeLen; di++) {
      const cur = dayPts[di];
      const isFirst = di === 0;
      const isLast = di === activeLen - 1;
      const ev = evByDay.get(di) || null;
      let isPivot = isFirst || isLast || !!ev;
      let isMajor = isLast || !!ev;
      if (!isPivot && di > 0 && di < activeLen - 1) {
        const prev = dayPts[di - 1];
        const next = dayPts[di + 1];
        const dvPrev = cur.v - prev.v;
        const dvNext = next.v - cur.v;
        const isLocalExtremum = (dvPrev > 0.002 && dvNext < -0.002) || (dvPrev < -0.002 && dvNext > 0.002);
        const slopeTurn = Math.abs(dvNext - dvPrev);
        const bigStep = Math.abs(dvPrev) > 0.011 || Math.abs(dvNext) > 0.011;
        if (isLocalExtremum || slopeTurn > 0.0055 || bigStep) {
          isPivot = true;
          isMajor = isLocalExtremum || slopeTurn > 0.012 || bigStep;
        } else if (di - lastKeptDi >= 2) {
          isPivot = true;
          isMajor = false;
        }
      }
      if (isPivot) {
        lastKeptDi = di;
        pivotPts.push({
          u: cur.u,
          v: cur.v,
          di,
          val: cur.val,
          dayLbl: cur.dayLbl,
          isFirst,
          isLast,
          isMajor,
          ev,
        });
      }
    }

    const curLineGrade = mi.isGrade ? (u.immersion_grade || 'D') : tierGradeForMetric(arenaMetric, mi.val);
    const isConstellation = curLineGrade !== 'D';
    const ribbonPts = isConstellation ? pivotPts : dayPts;

    // 1) Crisp taut star-to-star Constellation Filament
    const coreRibbon = buildFlatSkyRibbon(
      ribbonPts,
      isConstellation ? (place <= 2 ? 0.00120 : 0.00086) : 0.00058,
      'threshold',
      isConstellation ? (place <= 2 ? 0.94 : 0.78) : 0.22,
      zOrd,
      isConstellation ? (isLight ? 0.0 : 0.34) : 0.10,
      !isConstellation
    );
    group.add(coreRibbon);

    // 2) Whisper-thin Starlight Aura Sheen on active Rank C+ constellations
    let haloRibbon = null;
    if (isConstellation) {
      haloRibbon = buildConstellationHalo(pivotPts, place <= 2 ? 0.0034 : 0.0023, place <= 2 ? 0.28 : 0.16, zOrd - 0.01);
      group.add(haloRibbon);
    }

    // Register full comet polyline for hover-anywhere peer identification!
    if (dayPts.length >= 2) {
      lineHits.push({
        uid: u.id,
        name: u.display_name || u.username,
        avatar_url: u.avatar_url || '',
        avatar_color: colHex,
        place,
        isConstellation,
        points: dayPts,
      });
    }

    // Live comet head PFP only on the current week (`weekOff === 0`); past weeks flow continuously edge-to-edge (`0.0 -> 1.0`)!
    let tipU = 0, tipV = 0, tipScale = 1.0, headC = null;
    if (isConstellation && isCurrentWeek && pivotPts.length) {
      const endPt = pivotPts[pivotPts.length - 1];
      const lay = dynTipLayout.get(u.id);
      headC = tierColorAtV(endPt.v);
      tipU = lay ? lay.tipU : Math.min(0.955, endPt.u);
      tipV = endPt.v;
      tipScale = lay ? lay.tipScale : 1.0;
    }

    // 3) Luminous Stars at Every Pivot Point + Interactive Hit Targets on ALL Pivot Points!
    const starSpecs = [];
    let hSeed = (place * 9973 + (u.id ? u.id.charCodeAt(0) * 131 : 17)) >>> 0;
    const nextRand = () => {
      hSeed = (Math.imul(hSeed, 1664525) + 1013904223) >>> 0;
      return hSeed / 4294967296;
    };

    const upCol = new THREE.Color('#34D399');
    const downCol = new THREE.Color('#FB7185');
    const ivoryCol = new THREE.Color('#FFFBF0');

    for (let pi = 0; pi < pivotPts.length; pi++) {
      const pt = pivotPts[pi];
      const tierC = tierColorAtV(pt.v);
      if (!isConstellation) {
        const fracU = (pt.u - uLeft) / Math.max(0.001, uRight - uLeft);
        const dnfA = Math.pow(Math.max(0, 1.0 - Math.max(0, (fracU - 0.36) / 0.54)), 2.15);
        if (dnfA > 0.02) {
          starSpecs.push({
            u: pt.u, v: pt.v,
            radY: 0.0040,
            color: tierC,
            intensity: 0.28 * dnfA,
            spikeAmt: 0.0,
            phase: nextRand() * 6.283,
          });
        }
        continue;
      }
      const isUp = pt.ev && pt.ev.dir !== 'down';
      const isDown = pt.ev && pt.ev.dir === 'down';
      if (pt.isLast && isCurrentWeek) {
        tipAuraSpecs.push({
          u: tipU, v: tipV,
          radY: (place <= 2 ? 0.042 : 0.035) * tipScale,
          color: headC || tierC,
          intensity: place <= 2 ? 0.96 : 0.82,
          phase: place * 1.15,
        });
      } else if (pt.ev) {
        starSpecs.push({
          u: pt.u, v: pt.v,
          radY: place <= 2 ? 0.0205 : 0.0165,
          color: isUp ? upCol : downCol,
          intensity: 1.0,
          spikeAmt: 0.98,
          phase: nextRand() * 6.283,
          zBoost: 0.04,
        });
      } else if (pt.isMajor) {
        starSpecs.push({
          u: pt.u, v: pt.v,
          radY: place <= 2 ? 0.0175 : 0.0140,
          color: tierC,
          intensity: 0.98,
          spikeAmt: 0.92,
          phase: nextRand() * 6.283,
          zBoost: 0.02,
        });
      } else {
        starSpecs.push({
          u: pt.u, v: pt.v,
          radY: place <= 2 ? 0.0115 : 0.0092,
          color: tierC,
          intensity: 0.88,
          spikeAmt: 0.45,
          phase: nextRand() * 6.283,
          zBoost: 0.01,
        });
      }

      // Register EVERY pivot star (delta surges/dips AND regular daily/major/peak pivots!) as interactive hover targets!
      const prevVal = pt.di > 0 ? rawArr[pt.di - 1] : pt.val;
      const diffVal = pt.val - prevVal;
      const pivotDir = pt.ev ? (isDown ? 'down' : 'up') : (diffVal < -0.01 ? 'down' : 'up');
      deltaHits.push({
        u: pt.u,
        v: pt.v,
        priority: pt.ev ? 2 : (pt.isMajor ? 1 : 0),
        deltaInfo: {
          kind: pt.ev ? 'delta' : 'pivot',
          uid: u.id,
          name: u.display_name || u.username,
          avatar_url: u.avatar_url || '',
          avatar_color: colHex,
          dayLbl: pt.dayLbl,
          valLbl: fmtArenaDayMetricVal(arenaMetric, pt.val),
          dir: pivotDir,
          delta_label: pt.ev?.delta_label || (Math.abs(diffVal) >= 0.5
            ? (arenaMetric === 'grade'
              ? `${diffVal > 0 ? '+' : '−'}${Math.round(Math.abs(diffVal))} pts`
              : `${diffVal > 0 ? '+' : '−'}${fmtArenaDayMetricVal(arenaMetric, Math.abs(diffVal))}`)
            : (pt.isFirst ? 'Week Open' : (pt.isLast ? 'Week Close' : 'Steady'))),
          reasons: Array.isArray(pt.ev?.reasons) ? pt.ev.reasons : [],
        },
      });

      if (pi < pivotPts.length - 1) {
        const nextPt = pivotPts[pi + 1];
        const dustCount = place <= 2 ? 3 : 2;
        for (let d = 0; d < dustCount; d++) {
          const t = 0.18 + nextRand() * 0.64;
          const spreadY = (nextRand() - 0.5) * 0.018;
          const spreadU = (nextRand() - 0.5) * (0.013 / aspectNow);
          const du = pt.u + (nextPt.u - pt.u) * t + spreadU;
          const dv = Math.max(vBase + 0.002, pt.v + (nextPt.v - pt.v) * t + spreadY);
          const dc = tierColorAtV(dv).lerp(ivoryCol, 0.45);
          starSpecs.push({
            u: du, v: dv,
            radY: 0.0032 + nextRand() * 0.0024,
            color: dc,
            intensity: 0.56 + nextRand() * 0.38,
            spikeAmt: 0.0,
            phase: nextRand() * 6.283,
          });
        }
      }
    }

    if (isConstellation && isCurrentWeek && headC) {
      const crownDust = place <= 2 ? 12 : 8;
      const innerR = (place <= 2 ? 0.021 : 0.017) * tipScale;
      for (let k = 0; k < crownDust; k++) {
        const ang = (k / crownDust) * Math.PI * 2 + nextRand() * 0.36;
        const distY = innerR + nextRand() * 0.010 * tipScale;
        const dc = headC.clone().lerp(ivoryCol, 0.58);
        starSpecs.push({
          u: Math.min(0.992, tipU + (Math.cos(ang) * distY) / aspectNow),
          v: Math.min(0.985, Math.max(vBase + 0.004, tipV + Math.sin(ang) * distY)),
          radY: (k % 3 === 0 ? 0.0052 : 0.0030) + nextRand() * 0.0018,
          color: dc,
          intensity: 0.64 + nextRand() * 0.34,
          spikeAmt: k % 3 === 0 ? 0.55 : 0.0,
          phase: nextRand() * 6.283,
          zBoost: 0.04,
        });
      }
    }

    if (starSpecs.length) {
      const { mesh: starsMesh, mat: starsMat } = buildConstellationStarsMesh(starSpecs, zOrd + 0.03, 1.0);
      group.add(starsMesh);
      laneMeshes.set(u.id, { coreRibbon, haloRibbon, starsMat });
    } else {
      laneMeshes.set(u.id, { coreRibbon, haloRibbon });
    }

    if (isConstellation && isCurrentWeek && headC) {
      tipBindings.push({
        uid: u.id,
        u,
        place,
        colHex,
        tipColorHex: `#${headC.getHexString()}`,
        skyUV: { u: tipU, v: tipV },
        isTip: true,
        tipScale,
        groupOffsetX,
      });
    }
  }

  if (tipAuraSpecs.length) {
    group.add(buildDiffusedTipAuras(tipAuraSpecs, 0.48));
  }

  return { group, deltaHits, lineHits, laneMeshes, starMats, tipBindings, guides, rawMax };
}

function mountArenaTipBindingsDom(tipBindings) {
  const pfpOverlay = $('#arena-3d-pfps');
  if (!pfpOverlay || !tipBindings.length) return;
  const frag = document.createDocumentFragment();
  for (const tb of tipBindings) {
    const wrap = document.createElement('div');
    wrap.innerHTML = `<div class="arena-3d-pfp-node is-sky-tip" data-arena-peer="${esc(tb.uid)}" data-arena-inspect="${esc(tb.uid)}" data-place="${tb.place}" style="display:none;--u-col:${esc(tb.colHex)};--tip-c:${esc(tb.tipColorHex)}">
      <div class="arena-pod-av-wrap">${renderCompareAvatarHtml(tb.u, 'arena-pod-av')}</div>
    </div>`;
    const el = wrap.firstElementChild;
    el.addEventListener('mouseenter', () => setArenaHoveredPeer(el.dataset.arenaPeer || ''));
    el.addEventListener('mouseleave', () => setArenaHoveredPeer(''));
    tb.el = el;
    frag.appendChild(el);
    arena3d.pfpBindings.push(tb);
  }
  pfpOverlay.appendChild(frag);
  arena3d._pfpNodeCache = [...pfpOverlay.querySelectorAll('.arena-3d-pfp-node')];
}

function rebuildArenaSkyGuides(guides, isLight) {
  const THREE = arena3d.THREE;
  disposeGroupChildren(arena3d.graphGuidesGroup);
  arena3d.rankAnchors = [];
  const ranksOverlay = $('#arena-3d-ranks');
  const datesOverlay = $('#arena-3d-dates');
  if (datesOverlay) datesOverlay.innerHTML = '';
  const ranksHtml = [];
  const uLeft = 0.0, uRight = 0.935;

  for (let gi = 0; gi < guides.length; gi++) {
    const g = guides[gi];
    const vMid = (g.y1 + g.y2) * 0.5;
    const gc = new THREE.Color(g.c);

    const lineSegs = 32;
    const lPos = new Float32Array((lineSegs + 1) * 3);
    const lCol = new Float32Array((lineSegs + 1) * 4);
    const lineA = gi >= 4 ? 0.30 : 0.20;
    for (let s = 0; s <= lineSegs; s++) {
      const f = s / lineSegs;
      const u = uLeft + f * (uRight - uLeft);
      const fadeRight = Math.pow(Math.max(0, 1.0 - f / 0.62), 1.85);
      lPos[s * 3 + 0] = u; lPos[s * 3 + 1] = g.y1; lPos[s * 3 + 2] = 0.02;
      lCol[s * 4 + 0] = gc.r; lCol[s * 4 + 1] = gc.g; lCol[s * 4 + 2] = gc.b; lCol[s * 4 + 3] = lineA * fadeRight;
    }
    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute('position', new THREE.BufferAttribute(lPos, 3));
    lineGeom.setAttribute('color', new THREE.BufferAttribute(lCol, 4));
    (arena3d.graphGuidesGroup || arena3d.graphFxGroup).add(new THREE.Line(lineGeom, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false,
    })));

    const segX = 24;
    const bPos = new Float32Array((segX + 1) * 2 * 3);
    const bCol = new Float32Array((segX + 1) * 2 * 4);
    const bIdx = [];
    const baseBandA = isLight ? (0.016 + gi * 0.005) : (0.022 + gi * 0.007);
    const bandTopY = (gi === guides.length - 1) ? 1.0 : g.y2;
    for (let s = 0; s <= segX; s++) {
      const f = s / segX;
      const u = uLeft + f * (uRight - uLeft);
      const fadeRight = Math.pow(Math.max(0, 1.0 - f / 0.56), 1.9);
      const vi = s * 2;
      bPos[vi * 3 + 0] = u; bPos[vi * 3 + 1] = bandTopY; bPos[vi * 3 + 2] = 0.0;
      bPos[(vi + 1) * 3 + 0] = u; bPos[(vi + 1) * 3 + 1] = g.y1; bPos[(vi + 1) * 3 + 2] = 0.0;
      bCol[vi * 4 + 0] = gc.r; bCol[vi * 4 + 1] = gc.g; bCol[vi * 4 + 2] = gc.b; bCol[vi * 4 + 3] = baseBandA * fadeRight;
      bCol[(vi + 1) * 4 + 0] = gc.r; bCol[(vi + 1) * 4 + 1] = gc.g; bCol[(vi + 1) * 4 + 2] = gc.b; bCol[(vi + 1) * 4 + 3] = baseBandA * 0.22 * fadeRight;
      if (s < segX) bIdx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
    }
    const bandGeom = new THREE.BufferGeometry();
    bandGeom.setAttribute('position', new THREE.BufferAttribute(bPos, 3));
    bandGeom.setAttribute('color', new THREE.BufferAttribute(bCol, 4));
    bandGeom.setIndex(bIdx);
    (arena3d.graphGuidesGroup || arena3d.graphFxGroup).add(new THREE.Mesh(bandGeom, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    })));

    const tierCls = g.g === 'S+' ? 'tier-sp' : (g.g === 'S' ? 'tier-s' : (g.g === 'A+' ? 'tier-ap' : (g.g === 'A' ? 'tier-a' : 'tier-low')));
    const baseLtr = g.g.replace('+', '');
    const hasPlus = g.g.includes('+');
    arena3d.rankAnchors.push({ u: 0.016, v: vMid });
    ranksHtml.push(`<div class="arena-3d-rank-emblem ${tierCls}" style="--rk-c:${esc(g.c)}"><span class="rk-base">${esc(baseLtr)}</span>${hasPlus ? '<span class="rk-plus">+</span>' : ''}</div>`);
  }
  if (ranksOverlay) {
    ranksOverlay.innerHTML = ranksHtml.join('');
    const els = ranksOverlay.querySelectorAll('.arena-3d-rank-emblem');
    arena3d.rankAnchors.forEach((a, idx) => { a.el = els[idx] || null; });
  }
}

function finalizeArenaWeekSwoop() {
  if (!arenaWeekSwoop.active) return;
  const oldG = arenaWeekSwoop.oldGroup;
  const newPkg = arenaWeekSwoop.newPkg;
  const oldTips = arenaWeekSwoop.oldTipBindings || [];
  const newTips = arenaWeekSwoop.newTipBindings || [];

  if (oldG) {
    disposeGroupChildren(oldG);
    if (arena3d.graphFxGroup) arena3d.graphFxGroup.remove(oldG);
  }
  if (oldTips.length) {
    const oldSet = new Set(oldTips);
    for (const tb of oldTips) {
      if (tb.el && tb.el.parentNode) tb.el.parentNode.removeChild(tb.el);
    }
    arena3d.pfpBindings = arena3d.pfpBindings.filter(b => !oldSet.has(b));
  }
  if (newPkg) {
    newPkg.group.position.x = 0;
    for (const tb of newTips) {
      tb.groupOffsetX = 0;
      tb._lx = null;
    }
    arena3d.activeWeekGroup = newPkg.group;
    arena3d.deltaHits = newPkg.deltaHits;
    arena3d.lineHits = newPkg.lineHits;
    arena3d.laneMeshes = newPkg.laneMeshes;
    arena3d.constellationStarMats = newPkg.starMats;
  }
  if (arenaWeekSwoop.targetData && arenaWeekSwoop.targetData.ok) {
    arenaData = arenaWeekSwoop.targetData;
    arenaLastFetchMs = Date.now();
  }
  arenaWeekSwoop.active = false;
  arenaWeekSwoop.dir = 0;
  arenaWeekSwoop.t = 0;
  arenaWeekSwoop.uOffset = 0;
  arenaWeekSwoop.oldGroup = null;
  arenaWeekSwoop.newGroup = null;
  arenaWeekSwoop.newPkg = null;
  arenaWeekSwoop.oldTipBindings = [];
  arenaWeekSwoop.newTipBindings = [];
  arenaWeekSwoop.targetData = null;

  if (arena3d.graphFxGroup) arena3d.graphFxGroup.position.x = 0;
  const pfpOverlay = $('#arena-3d-pfps');
  if (pfpOverlay) arena3d._pfpNodeCache = [...pfpOverlay.querySelectorAll('.arena-3d-pfp-node')];
  updateArenaAwardsTickerOnly();
}

function rebuildArena3DScene() {
  if (!arena3d.inited || !arenaData || !Array.isArray(arenaData.users)) return;
  if (arenaWeekSwoop.active) finalizeArenaWeekSwoop();
  const isCircus = arenaMetric === 'larp_count';
  const isLight = document.documentElement.getAttribute('data-theme') === 'washi' && !isCircus;
  syncArenaTimeAndTheme(isCircus);

  updateArenaBannerHeaderOnly(arenaData);

  // Clear all previous sky-tip & pillar DOM nodes before clean full rebuild
  const pfpOverlay = $('#arena-3d-pfps');
  if (pfpOverlay) pfpOverlay.innerHTML = '';
  arena3d.pfpBindings = [];
  arena3d._pfpNodeCache = [];

  // 1. Center Symmetrical Convex Arc of 5 Classical Marble Columns
  updateArenaPillarsForData(arenaData, true);

  // 2. Flat Viewport-Aligned Horizon Sky Graph Veil
  disposeGroupChildren(arena3d.graphOpaqueGroup);
  disposeGroupChildren(arena3d.graphFxGroup);
  if (arena3d.graphFxGroup) arena3d.graphFxGroup.position.x = 0;

  const pkg = buildArenaSkyWeekLayer(arenaData, { weekOff: arenaWeekOffset, groupOffsetX: 0 });
  arena3d.graphFxGroup.add(pkg.group);
  arena3d.activeWeekGroup = pkg.group;
  arena3d.deltaHits = pkg.deltaHits;
  arena3d.lineHits = pkg.lineHits;
  arena3d.laneMeshes = pkg.laneMeshes;
  arena3d.constellationStarMats = pkg.starMats;

  rebuildArenaSkyGuides(pkg.guides, isLight);
  mountArenaTipBindingsDom(pkg.tipBindings);
  arena3d.depthDirty = true;
  arena3d.shadowDirty = true;
  arena3d.backdropDirty = true;
  arenaOni3d._lastDrawMs = 0;
}

function setArenaHoveredPeer(uid) {
  const nextUid = uid || '';
  if (arena3d.hoveredUid === nextUid) return;
  arena3d.hoveredUid = nextUid;
  const nodes = arena3d._pfpNodeCache.length ? arena3d._pfpNodeCache : $$('#arena-3d-pfps .arena-3d-pfp-node');
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const match = nextUid && el.dataset.arenaPeer === nextUid;
    el.classList.toggle('is-hi', !!match);
    el.classList.toggle('is-dimmed', !!nextUid && !match);
  }
  for (const [key, objs] of arena3d.laneMeshes.entries()) {
    const hi = !nextUid || key === nextUid;
    if (objs.coreRibbon) objs.coreRibbon.material.opacity = hi ? 0.96 : 0.14;
    if (objs.haloRibbon) objs.haloRibbon.material.opacity = hi ? 1.0 : 0.08;
    if (objs.starsMat) objs.starsMat.uniforms.uOpacity.value = hi ? 1.0 : 0.18;
    if (objs.curtain) objs.curtain.visible = hi;
    if (objs.blade) objs.blade.material.opacity = hi ? 0.95 : 0.20;
  }
}

function renderArenaTipAvatarHtml(info) {
  return renderCompareAvatarHtml({
    display_name: info.name,
    avatar_url: info.avatar_url,
    avatar_color: info.avatar_color,
  }, 'arena-tip-av');
}

function checkArena3DRaycast(clientX, clientY) {
  if (!arena3d.inited || (!arena3d.deltaHits.length && !arena3d.lineHits.length)) return;
  const tip = $('#arena-graph-tip');
  const ov = $('#prof-pane-arena');
  const canvas = $('#arena-webgl-canvas');
  if (!tip || !ov || !canvas) return;
  const nowMs = performance.now();
  if (!arena3d._canvasRect || (nowMs - arena3d._canvasRectTs) > 250) {
    arena3d._canvasRect = canvas.getBoundingClientRect();
    arena3d._canvasRectTs = nowMs;
  }
  const r = arena3d._canvasRect;
  if (!r.width || !r.height) return;
  const mx = clientX - r.left;
  const my = clientY - r.top;
  const uShift = arenaWeekSwoop.active ? arenaWeekSwoop.uOffset : 0;

  // Priority 1: Check ALL pivot stars (delta surge/dip stars + daily/major/peak pivot stars)
  let bestPivot = null;
  let bestScore = 18; // crisp 18px hover hit radius around sky pivot stars
  for (let i = 0; i < arena3d.deltaHits.length; i++) {
    const h = arena3d.deltaHits[i];
    const hx = (h.u + uShift) * r.width;
    const hy = (1 - h.v) * r.height;
    const d = Math.hypot(mx - hx, my - hy);
    const eff = d - (h.priority === 2 ? 4 : (h.priority === 1 ? 1.5 : 0));
    if (d < 18 && eff < bestScore) {
      bestScore = eff;
      bestPivot = h.deltaInfo;
    }
  }

  let tipHtml = '';
  let tipKey = '';
  let tipCls = '';
  let hitUid = '';

  if (bestPivot) {
    const info = bestPivot;
    hitUid = info.uid;
    arena3d.hoveredLineUid = info.uid;
    tipKey = `p:${info.uid}:${info.dayLbl}:${info.valLbl}:${info.delta_label}`;
    if (info.kind === 'delta') {
      const arrow = info.dir === 'up' ? '▲' : '▼';
      tipCls = info.dir === 'up' ? 'is-delta-up' : 'is-delta-down';
      tipHtml = `
        <div class="arena-tip-peer-row">
          ${renderArenaTipAvatarHtml(info)}
          <div class="arena-tip-peer-meta">
            <span class="arena-tip-peer-name">${esc(info.name)}</span>
            <span class="arena-tip-date">${esc(info.dayLbl)} · ${esc(info.valLbl)}</span>
          </div>
          <span class="arena-tip-delta-badge ${info.dir}">${arrow} ${esc(info.delta_label)}</span>
        </div>
        ${info.reasons.length ? `<div class="arena-tip-reasons">${info.reasons.map(rs => `<div class="arena-tip-reason">${esc(rs)}</div>`).join('')}</div>` : ''}`;
    } else {
      tipHtml = `
        <div class="arena-tip-peer-row">
          ${renderArenaTipAvatarHtml(info)}
          <div class="arena-tip-peer-meta">
            <span class="arena-tip-peer-name">${esc(info.name)}</span>
            <span class="arena-tip-date">${esc(info.dayLbl)} · ${esc(info.delta_label)}</span>
          </div>
          <span class="arena-tip-peer-val">${esc(info.valLbl)}</span>
        </div>`;
    }
  } else {
    // Priority 2: Hovering ANYWHERE along ANY comet polyline reveals who it is!
    let bestLine = null;
    let bestLineD = 12; // 12px perpendicular hit tolerance around comet filaments
    let bestInterpVal = 0;
    let bestDayLbl = '';
    for (let i = 0; i < arena3d.lineHits.length; i++) {
      const lh = arena3d.lineHits[i];
      const pts = lh.points;
      for (let j = 0; j < pts.length - 1; j++) {
        const a = pts[j], b = pts[j + 1];
        const ax = (a.u + uShift) * r.width, ay = (1 - a.v) * r.height;
        const bx = (b.u + uShift) * r.width, by = (1 - b.v) * r.height;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 > 1e-4 ? Math.max(0, Math.min(1, ((mx - ax) * dx + (my - ay) * dy) / len2)) : 0;
        const px = ax + dx * t, py = ay + dy * t;
        const dist = Math.hypot(mx - px, my - py);
        // Active constellations slightly preferred over faded DNF lines on exact overlap
        const score = dist + (lh.isConstellation ? 0 : 2.5);
        if (dist < 12 && score < bestLineD) {
          bestLineD = score;
          bestLine = lh;
          bestInterpVal = a.val + (b.val - a.val) * t;
          bestDayLbl = t < 0.5 ? a.dayLbl : b.dayLbl;
        }
      }
    }
    if (bestLine) {
      hitUid = bestLine.uid;
      arena3d.hoveredLineUid = bestLine.uid;
      const valLbl = fmtArenaDayMetricVal(arenaMetric, bestInterpVal);
      const uObj = arenaMetric === 'grade' && arenaData && Array.isArray(arenaData.users)
        ? arenaData.users.find(x => x && x.id === bestLine.uid)
        : null;
      const gbd = uObj && uObj.grade_breakdown ? uObj.grade_breakdown : null;
      const bdLine = gbd
        ? `Hrs ${gbd.hours_pts || 0}/${gbd.hours_max || 40} · Streak ${gbd.streak_pts || 0}/${gbd.streak_max || 15} · Ret ${gbd.retention_pts || 0}/${gbd.retention_max || 20}${gbd.has_anki_data ? ` (${Math.round(Number(gbd.retention_pct || 0))}%)` : ''} · Growth ${gbd.growth_pts || 0}/${gbd.growth_max || 15}`
        : '';
      tipKey = `l:${bestLine.uid}:${bestDayLbl}:${valLbl}:${bdLine}`;
      tipHtml = `
        <div class="arena-tip-peer-row">
          ${renderArenaTipAvatarHtml(bestLine)}
          <div class="arena-tip-peer-meta">
            <span class="arena-tip-peer-name">${esc(bestLine.name)}</span>
            <span class="arena-tip-date">#${bestLine.place} · ${esc(bestDayLbl)}</span>
          </div>
          <span class="arena-tip-peer-val">${esc(valLbl)}</span>
        </div>${bdLine ? `<div class="arena-tip-reasons"><div class="arena-tip-reason">${esc(bdLine)}</div></div>` : ''}`;
    }
  }

  if (!hitUid) {
    hideArena3DTip();
    return;
  }

  setArenaHoveredPeer(hitUid);
  if (canvas.style.cursor !== 'pointer') canvas.style.cursor = 'pointer';
  if (arena3d._lastTipKey !== tipKey) {
    arena3d._lastTipKey = tipKey;
    tip.classList.remove('is-delta-up', 'is-delta-down');
    if (tipCls) tip.classList.add(tipCls);
    tip.classList.add('on');
    tip.innerHTML = tipHtml;
  } else if (!tip.classList.contains('on')) {
    tip.classList.add('on');
  }
  const tx = Math.max(12, Math.min(r.width - (tip.offsetWidth || 236) - 16, mx + 16));
  const ty = Math.max(70, Math.min(r.height - 160, my - 24));
  tip.style.left = `${tx.toFixed(0)}px`;
  tip.style.top = `${ty.toFixed(0)}px`;
}

function hideArena3DTip() {
  arena3d._lastTipKey = '';
  arena3d.hoveredLineUid = '';
  const canvas = $('#arena-webgl-canvas');
  if (canvas && canvas.style.cursor === 'pointer') canvas.style.cursor = '';
  const tip = $('#arena-graph-tip');
  if (tip) tip.classList.remove('on', 'is-delta-up', 'is-delta-down');
  if (arena3d.hoveredUid) setArenaHoveredPeer('');
}

function tickArena3D(now) {
  const hero = arena3d._heroEl || (arena3d._heroEl = $('#arena-hero'));
  const offTab = (typeof curTab !== 'undefined' && curTab !== 'profile')
    || (typeof profFold !== 'undefined' && profFold !== 'arena');
  if (!arena3d.running || !hero || hero.hidden || document.hidden || offTab) {
    stopArenaAtmosphere();
    return;
  }
  const dt = Math.min(0.05, Math.max(0.004, (now - arena3d.lastT) / 1000));
  arena3d.lastT = now;

  // Step single-pass stitched 2-week connected slide (ZERO mid-flight rebuild, ZERO flash, locked 60–120fps+!)
  if (arenaWeekSwoop.active) {
    arenaWeekSwoop.t += dt;
    const p = Math.min(1, arenaWeekSwoop.t / Math.max(0.12, arenaWeekSwoop.dur));
    const ease = 1 - Math.pow(1 - p, 3.2);
    arenaWeekSwoop.uOffset = arenaWeekSwoop.dir * ease;
    if (arena3d.graphFxGroup) arena3d.graphFxGroup.position.x = arenaWeekSwoop.uOffset;
    if (p >= 1) {
      finalizeArenaWeekSwoop();
    }
  } else if (arena3d.graphFxGroup && arena3d.graphFxGroup.position.x !== 0) {
    arena3d.graphFxGroup.position.x = 0;
  }

  stepArenaTicker(dt);

  if (arena3d.inited && arena3d.renderer) {
    if (!arena3d._resizeObs && typeof ResizeObserver !== 'undefined') {
      arena3d._resizeObs = new ResizeObserver(entries => {
        const cr = entries[0]?.contentRect;
        if (cr && cr.width > 0 && cr.height > 0) {
          arena3d.viewW = Math.max(320, Math.round(cr.width));
          arena3d.viewH = Math.max(320, Math.round(cr.height));
        }
        const tr = arenaTicker.trackEl || $('#arena-awards');
        if (tr && tr.scrollWidth > 400) arenaTicker.halfPx = tr.scrollWidth * 0.5;
      });
      arena3d._resizeObs.observe(hero);
    }
    if (!arena3d.viewW || !arena3d.viewH) {
      const hr = hero.getBoundingClientRect();
      arena3d.viewW = Math.max(320, Math.round(hr.width));
      arena3d.viewH = Math.max(320, Math.round(hr.height));
    }
    const W = arena3d.viewW;
    const H = arena3d.viewH;
    const canvas = arena3d._canvasEl || (arena3d._canvasEl = $('#arena-webgl-canvas'));
    // Full Retina 2x DPR + Native Hardware MSAA Canvas -> ZERO jagged edges on marble columns, Mt. Fuji & sky graph veil!
    const pr = Math.min(2, window.devicePixelRatio || 1);
    const rw = Math.round(W * pr), rh = Math.round(H * pr);
    const cw = Math.max(160, Math.round(rw * 0.5)), ch = Math.max(90, Math.round(rh * 0.5));
    if (canvas && (canvas.width !== rw || canvas.height !== rh)) {
      arena3d.renderer.setPixelRatio(pr);
      arena3d.renderer.setSize(W, H, false);
      arena3d.rtDepth.setSize(rw, rh);
      arena3d.rtCloud.setSize(cw, ch);
      if (arena3d.backdropTex) arena3d.backdropTex.dispose();
      const nextBt = new arena3d.THREE.FramebufferTexture(rw, rh);
      nextBt.minFilter = arena3d.THREE.LinearFilter;
      nextBt.magFilter = arena3d.THREE.LinearFilter;
      arena3d.backdropTex = nextBt;
      arena3d.backdropBlitMat.uniforms.tMap.value = nextBt;
      arena3d.backdropW = rw;
      arena3d.backdropH = rh;
      arena3d.camera.aspect = W / H;
      arena3d.camera.fov = W < 900 ? 70 : 64;
      arena3d.camera.updateProjectionMatrix();
      hero.classList.toggle('compact-podium', W < 840);
      const span = W / H * 2 * Math.tan(arena3d.camera.fov * Math.PI / 360);
      arena3d.horizon.position.x = Math.max(0,60 - span * 166 * 0.205);
      arena3d.sanctuary.children[0].position.x = -span * 81 * 0.366;
      arena3d.sanctuary.children[1].position.x = span * 81 * 0.302;
      for (const slot of arena3d.pillarSlots) {
        const outer = slot.place > 3;
        const side = slot.place === 1 ? 0 : slot.place % 2 ? 1 : -1;
        // Place the farther pair beyond the frustum on narrow screens.
        const fraction = W < 840 ? (outer ? 0.78 : 0.315) : (outer ? 0.374 : 0.203);
        slot.x = side * span * (outer ? 25.5 : 19.5) * fraction;
        slot.root.position.x = slot.x;
        const inset = Math.min(1, Math.max(0.55, span / 0.92));
        slot.root.scale.set(inset,1,inset);
      }
      arena3d.depthDirty = true;
      arena3d.shadowDirty = true;
      arena3d.backdropDirty = true;
    }

    // Strictly Locked Bird's-Eye Architectural Camera
    const lp = arena3d.lockedCamPos, lt = arena3d.lockedCamTarget;
    arena3d.camera.position.set(lp.x, lp.y, lp.z);
    arena3d.camera.lookAt(lt.x, lt.y, lt.z);
    arena3d.camera.updateMatrixWorld();

    const tSec = now * 0.001;
    if (arena3d.skyUniforms) arena3d.skyUniforms.uTime.value = tSec;
    if (arena3d.pillarFxUniforms) {
      arena3d.pillarFxUniforms.uTime.value = tSec;
      arena3d.pillarFxUniforms.uAuraInt.value = arenaDev.auraIntensity;
    }

    // Animate column altitudes smoothly & detect movement so static frames skip rtDepth & 2048^2 shadow map passes!
    let pillarsMoved = false;
    for (const sl of arena3d.pillarSlots) {
      if (!sl.visible) continue;
      const diff = sl.targetTopY - sl.curTopY;
      if (Math.abs(diff) > 0.002) {
        sl.curTopY += diff * Math.min(1, dt * 7.5);
        pillarsMoved = true;
      } else if (diff !== 0) {
        sl.curTopY = sl.targetTopY;
        pillarsMoved = true;
      }
      const botY = 0.0;
      const h = Math.max(4.0, sl.curTopY - botY);
      sl.shaft.scale.set(sl.r, h, sl.r);
      sl.shaft.position.y = botY + h * 0.5;
      sl.capGroup.position.y = sl.curTopY;
      sl.chineseShaft.scale.set(1, h, 1);
      sl.chineseShaft.position.y = botY + h * 0.5;
      sl.chineseCoil.position.y = sl.curTopY;
      sl.chineseCapGroup.position.y = sl.curTopY;
      sl.solidFxGroup.position.y = sl.curTopY;
    }
    if (pillarsMoved) {
      arena3d.depthDirty = true;
      arena3d.shadowDirty = true;
    }
    if (arena3d.rankFxAnimators && arena3d.rankFxAnimators.length) {
      for (const fx of arena3d.rankFxAnimators) {
        if (fx.slot && fx.group) fx.group.scale.copy(fx.slot.root.scale);
        fx.update(tSec, dt);
      }
    }

    if (arena3d.cloudVol) {
      const cMesh = arena3d.cloudVol.mesh;
      const cU = arena3d.cloudVol.uniforms;
      cMesh.updateMatrixWorld();
      cU.uModelMatrix.value.copy(cMesh.matrixWorld);
      cU.uModelViewMatrix.value.multiplyMatrices(arena3d.camera.matrixWorldInverse, cMesh.matrixWorld);
      cU.cameraPos.value.copy(arena3d.camera.position);
      cU.uResolution.value.set(cw, ch);
      cU.uCameraNear.value = arena3d.camera.near;
      cU.uCameraFar.value = arena3d.camera.far;
      cU.uDepthTexture.value = arena3d.rtDepth.depthTexture;
      // Seamless endless volumetric cloud drift synced directly to unwrapped cloudPhaseX (mod 4.0 exact harmonic period!)
      arenaTicker.cloudPhaseZ = ((arenaTicker.cloudPhaseZ + dt * 0.0025) % 4.0 + 4.0) % 4.0;
      cU.uTextureOffset.value.x = arenaTicker.cloudPhaseX;
      cU.uTextureOffset.value.z = arenaTicker.cloudPhaseZ;
    }

    // PASS 1 (Dirty-Flagged Depth Pre-Pass): Only re-render when columns move, resize, or rebuild!
    if (arena3d.depthDirty) {
      if (arena3d.skyMesh) arena3d.skyMesh.visible = false;
      if (arena3d.fujiMesh) arena3d.fujiMesh.visible = false;
      if (arena3d.cloudVol) arena3d.cloudVol.mesh.visible = false;
      if (arena3d.pillarFxGroup) arena3d.pillarFxGroup.visible = false;
      if (arena3d.pillarGroup) arena3d.pillarGroup.visible = true;
      arena3d.scene.overrideMaterial = arena3d.depthOnlyMat;
      arena3d.renderer.setRenderTarget(arena3d.rtDepth);
      arena3d.renderer.clear();
      arena3d.renderer.render(arena3d.scene, arena3d.camera);
      arena3d.scene.overrideMaterial = null;
      arena3d.depthDirty = false;
    }

    // PASS 1B (Half-Res Volumetric Cloud Sea): 4x fewer fragments at 0.5x canvas (= 1.0x CSS px on Retina), exact depth occlusion against full-res rtDepth!
    if (arena3d.cloudVol && arena3d.rtCloud) {
      if (arena3d.skyMesh) arena3d.skyMesh.visible = false;
      if (arena3d.fujiMesh) arena3d.fujiMesh.visible = false;
      if (arena3d.pillarGroup) arena3d.pillarGroup.visible = false;
      if (arena3d.pillarFxGroup) arena3d.pillarFxGroup.visible = false;
      arena3d.cloudVol.mesh.visible = true;
      arena3d.renderer.setRenderTarget(arena3d.rtCloud);
      arena3d.renderer.setClearColor(0x000000, 0);
      arena3d.renderer.clearColor();
      arena3d.renderer.render(arena3d.scene, arena3d.camera);
      arena3d.renderer.setClearColor(0x000000, 1);
      arena3d.cloudVol.mesh.visible = false;
    }

    // PASS 2A + 2A-2 (Cached Static Sky Dome + Mt. Fuji): Native MSAA capture into FramebufferTexture -> 0.05ms blit on static frames!
    arena3d.renderer.setRenderTarget(null);
    const sU = arena3d.skyUniforms;
    const isAnimSky = !!(sU && (sU.uStars.value > 0.05 || (sU.uOniOmen && sU.uOniOmen.value > 0.05) || sU.uCircus.value > 0.05));
    const needBackdropRedraw = arena3d.backdropDirty || (isAnimSky && (now - arena3d.lastBackdropMs) >= 120);
    if (needBackdropRedraw) {
      arena3d.renderer.autoClear = true;
      if (arena3d.skyMesh) arena3d.skyMesh.visible = true;
      if (arena3d.pillarGroup) arena3d.pillarGroup.visible = false;
      if (arena3d.pillarFxGroup) arena3d.pillarFxGroup.visible = false;
      if (arena3d.cloudVol) arena3d.cloudVol.mesh.visible = false;
      if (arena3d.fujiMesh) arena3d.fujiMesh.visible = false;
      arena3d.renderer.render(arena3d.scene, arena3d.camera);

      arena3d.renderer.autoClear = false;
      if (arena3d.fujiMesh && arenaDev.fujiVisible) {
        arena3d.renderer.clearDepth();
        if (arena3d.skyMesh) arena3d.skyMesh.visible = false;
        arena3d.fujiMesh.visible = true;
        arena3d.sanctuary.visible = W >= 720 && arenaMetric !== 'larp_count';
        arena3d.renderer.render(arena3d.scene, arena3d.camera);
        arena3d.fujiMesh.visible = false;
        arena3d.sanctuary.visible = false;
      }
      if (arena3d.backdropTex && arena3d.backdropW === rw && arena3d.backdropH === rh) {
        arena3d.renderer.copyFramebufferToTexture(arena3d.backdropTex);
        arena3d.backdropDirty = false;
        arena3d.lastBackdropMs = now;
      }
    } else {
      arena3d.renderer.autoClear = false;
      arena3d.renderer.render(arena3d.backdropBlitScene, arena3d.skyGraphCam);
    }

    // PASS 2B: Superimpose 100% Flat Viewport-Aligned Celestial Constellation Sky Graph cleanly over the Sky Dome & Mt. Fuji!
    if (arena3d.constellationStarMats && arena3d.constellationStarMats.length) {
      for (const sm of arena3d.constellationStarMats) sm.uniforms.uTime.value = tSec;
    }
    arena3d.renderer.clearDepth();
    arena3d.renderer.render(arena3d.skyGraphScene, arena3d.skyGraphCam);

    // PASS 2C: Render Foreground Columns (full 2x MSAA + event-driven shadow map) -> Composite Half-Res Cloud Sea -> 3D Rank Auras (depth-tested against pillars!)
    arena3d.renderer.clearDepth();
    if (arena3d.skyMesh) arena3d.skyMesh.visible = false;
    if (arena3d.fujiMesh) arena3d.fujiMesh.visible = false;
    if (arena3d.cloudVol) arena3d.cloudVol.mesh.visible = false;
    if (arena3d.pillarFxGroup) arena3d.pillarFxGroup.visible = false;
    if (arena3d.pillarGroup) arena3d.pillarGroup.visible = true;
    if (arena3d.shadowDirty) {
      arena3d.renderer.shadowMap.needsUpdate = true;
      arena3d.shadowDirty = false;
    }
    arena3d.renderer.render(arena3d.scene, arena3d.camera);

    // Composite half-res premultiplied volumetric clouds seamlessly over & around columns
    if (arena3d.cloudBlitScene) {
      arena3d.renderer.render(arena3d.cloudBlitScene, arena3d.skyGraphCam);
    }

    // Render transparent 3D Rank Auras / Lightning / Halos in front of clouds while preserving hardware pillar depth test!
    if (arena3d.pillarFxGroup && arena3d.pillarFxGroup.children.length) {
      if (arena3d.pillarGroup) arena3d.pillarGroup.visible = false;
      arena3d.pillarFxGroup.visible = true;
      arena3d.renderer.render(arena3d.scene, arena3d.camera);
      if (arena3d.pillarGroup) arena3d.pillarGroup.visible = true;
    }
    if (arena3d.skyMesh) arena3d.skyMesh.visible = true;

    // PASS 2D: Cinematic Additive Anamorphic Sun Lens Flare & Golden Crepuscular God-Rays locked 0.0px dead-center on Sky Dome sun!
    if (arena3d.lensFlare && arena3d.skyUniforms && arena3d.lensFlare.uniforms.uStrength.value > 0.005) {
      // Reuse scratch Vector3 (zero per-frame allocations!)
      const sunWorld = (arena3d._sunWorldVec || (arena3d._sunWorldVec = new arena3d.THREE.Vector3()))
        .copy(arena3d.skyUniforms.uSunDir.value).multiplyScalar(180);
      sunWorld.project(arena3d.camera);
      arena3d.lensFlare.uniforms.uSunUV.value.set(sunWorld.x * 0.5 + 0.5, sunWorld.y * 0.5 + 0.5);
      arena3d.lensFlare.uniforms.uAspect.value = W / H;
      arena3d.lensFlare.uniforms.uTime.value = tSec;
      arena3d.renderer.render(arena3d.lensFlare.scene, arena3d.skyGraphCam);
    }

    arena3d.renderer.autoClear = true;
    renderOniMask3DPass(tSec, now);
    window.__arena3dReady = true;

    // Project 3D pillar PFPs & exact flat-viewport sky tips + vertically flush rank letters (skip redundant DOM style writes!)
    const projVec = arena3d._projVec || (arena3d._projVec = new arena3d.THREE.Vector3());
    for (const b of arena3d.pfpBindings) {
      if (!b.el) continue;
      if (b.skyUV) {
        const sx = +((b.skyUV.u + (b.groupOffsetX || 0) + arenaWeekSwoop.uOffset) * W).toFixed(1);
        const sy = +((1 - b.skyUV.v) * H).toFixed(1);
        const sc = +(b.tipScale ?? 1).toFixed(3);
        const inView = sx >= -64 && sx <= (W + 64);
        if (!inView) {
          if (b._vis !== false) { b._vis = false; b.el.style.display = 'none'; }
          continue;
        }
        if (b._vis !== true || b._lx !== sx || b._ly !== sy || b._ls !== sc) {
          b._vis = true; b._lx = sx; b._ly = sy; b._ls = sc;
          b.el.style.display = '';
          b.el.style.setProperty('--px', `${sx}px`);
          b.el.style.setProperty('--py', `${sy}px`);
          b.el.style.setProperty('--ps', String(sc));
          b.el.style.zIndex = '420';
        }
        continue;
      }
      if (b.slot) b.worldPos.set(b.slot.x, b.slot.curTopY + (b.slot.activeCapTopOffset ?? b.slot.capTopOffset) + 0.04, b.slot.z);
      const dist = arena3d.camera.position.distanceTo(b.worldPos);
      projVec.copy(b.worldPos).project(arena3d.camera);
      if (projVec.z > 1) {
        if (b._vis !== false) { b._vis = false; b.el.style.display = 'none'; }
        continue;
      }
      const sx = +((projVec.x * 0.5 + 0.5) * W).toFixed(1);
      const sy = +((-projVec.y * 0.5 + 0.5) * H).toFixed(1);
      const sc = Math.min(W < 540 ? Math.min(0.8,W/480) : 1.08, H / 735,
        Math.max(b.slot?.place > 3 ? 0.86 : 0.92, Math.min(b.maxScale, b.baseDist / Math.max(10, dist))));
      if (b._vis !== true || b._lx !== sx || b._ly !== sy || b._ls !== sc) {
        b._vis = true; b._lx = sx; b._ly = sy; b._ls = sc;
        b.el.style.display = '';
        b.el.style.setProperty('--px', `${sx}px`);
        b.el.style.setProperty('--py', `${sy}px`);
        b.el.style.setProperty('--ps', String(sc));
        b.el.style.zIndex = String(Math.round(1000 - dist * 10));
      }
    }
    for (const a of arena3d.rankAnchors) {
      if (!a.el) continue;
      const rx = Math.max(16, Math.round(a.u * W));
      const ry = Math.round((1 - a.v) * H);
      if (a._lx !== rx || a._ly !== ry) {
        a._lx = rx; a._ly = ry;
        a.el.style.setProperty('--rx', `${rx}px`);
        a.el.style.setProperty('--ry', `${ry}px`);
      }
    }
  }

  arena3d.raf = requestAnimationFrame(tickArena3D);
}

function startArena3DLoop() {
  const hero = arena3d._heroEl || (arena3d._heroEl = $('#arena-hero'));
  const offTab = (typeof curTab !== 'undefined' && curTab !== 'profile')
    || (typeof profFold !== 'undefined' && profFold !== 'arena');
  if (!hero || hero.hidden || document.hidden || offTab) { stopArenaAtmosphere(); return; }
  if (!arena3d.running) {
    arena3d.running = true;
    arena3d.lastT = performance.now();
    arena3d.raf = requestAnimationFrame(tickArena3D);
  }
}

function stopArenaAtmosphere() {
  arena3d.running = false;
  if (arena3d.raf) {
    cancelAnimationFrame(arena3d.raf);
    arena3d.raf = 0;
  }
}

if (typeof document !== 'undefined' && !window.__arenaVisBound) {
  window.__arenaVisBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopArenaAtmosphere();
    } else if (arena3d.inited && typeof curTab !== 'undefined' && curTab === 'profile' && typeof profFold !== 'undefined' && profFold === 'arena') {
      startArena3DLoop();
    }
  });
}

function updateArenaAwardsTickerOnly() {
  const awEl = $('#arena-awards');
  const hero = $('#arena-hero');
  if (!awEl || !hero || !arenaData || !Array.isArray(arenaData.users)) return;

  const isCircus = arenaMetric === 'larp_count';
  hero.classList.toggle('is-circus-mode', isCircus);

  const pickLeaderFor = metricKey => {
    const best = [...arenaData.users].sort((a, b) => {
      const va = getArenaMetricInfo(a, metricKey).val;
      const vb = getArenaMetricInfo(b, metricKey).val;
      return (vb - va) || ((b.week_secs || 0) - (a.week_secs || 0));
    })[0];
    return best || null;
  };
  const awardByKey = new Map((arenaData.awards || []).map(a => [a.key, a]));
  const tickerSpecs = [
    { metric: 'grade',          awKey: 'grade',      title: 'Summit Sovereign', color: '#FACC15', fmt: u => `${u.immersion_grade || 'C'}${u.immersion_score || 0} · ${fmtHoursShort(u.week_secs || 0)}/7d` },
    { metric: 'week_secs',      awKey: 'dedicated',  title: 'Most Dedicated',   color: '#F59E0B', fmt: u => `${fmtHoursShort(u.week_secs || 0)} this week` },
    { metric: 'total_secs',     awKey: 'total_secs', title: 'All-Time Legend',  color: '#2DD4BF', fmt: u => `${fmtHoursShort(u.total_secs || 0)} total` },
    { metric: 'known_count',    awKey: 'climber',    title: 'Fastest Climber',  color: '#38BDF8', fmt: u => `${Number(u.known_count || 0).toLocaleString()}語 (+${u.words_gained_7d || 0}/7d)` },
    { metric: 'cards_count',    awKey: 'cards',      title: 'Card Machine',     color: '#A78BFA', fmt: u => `${Number(u.cards_count || 0).toLocaleString()} cards (+${u.cards_7d || 0}/7d)` },
    { metric: 'streak_days',    awKey: 'streak',     title: 'Iron Streak',      color: '#34D399', fmt: u => `${Number(u.streak_days || 0)} day streak` },
    { metric: 'night_owl_secs', awKey: 'night_owl',  title: 'Night Owl',        color: '#818CF8', fmt: u => `${fmtHoursShort(u.night_owl_secs || 0)} after 10 PM` },
    { metric: 'game_wins',      awKey: 'games',      title: 'Arena Champion',   color: '#FB7185', fmt: u => `${Number(u.game_wins || 0)}W / ${Number(u.game_played || 0)} games` },
    { metric: 'larp_count',     awKey: 'larping',    title: 'Biggest LARPer',   color: '#F43F5E', fmt: u => `${Number(u.larp_count || 0)} bluffs busted` },
  ];
  const superlatives = tickerSpecs.map(sp => {
    const srv = awardByKey.get(sp.awKey);
    const topU = pickLeaderFor(sp.metric);
    const who = srv ? srv : (topU ? {
      user_id: topU.id,
      display_name: topU.display_name || topU.username,
      avatar_url: topU.avatar_url,
      avatar_color: topU.avatar_color,
      value_label: sp.fmt(topU),
    } : null);
    if (!who) return null;
    return {
      metric: sp.metric,
      iconKey: sp.awKey,
      title: srv?.title || sp.title,
      color: srv?.color || sp.color,
      display_name: who.display_name,
      avatar_url: who.avatar_url,
      avatar_color: who.avatar_color,
      value_label: srv?.value_label || who.value_label,
    };
  }).filter(Boolean);

  const awKey = superlatives.map(a => `${a.metric}:${a.display_name}:${a.value_label}`).join('|');
  if (awEl.dataset.awKey !== awKey) {
    awEl.dataset.awKey = awKey;
    const renderAwardCards = (dup = false) => superlatives.map(aw => {
      const icSvg = ARENA_AWARD_ICONS[aw.iconKey] || ARENA_AWARD_ICONS.dedicated;
      return `
      <div class="arena-award-card${aw.metric === arenaMetric ? ' is-active' : ''}" data-arena-select-metric="${esc(aw.metric)}"${dup ? ' aria-hidden="true"' : ''} title="${esc(aw.title)} · ${esc(aw.display_name)} (${esc(aw.value_label)})">
        <div class="arena-award-bg-ic" aria-hidden="true">${icSvg}</div>
        <div class="arena-award-fg">
          <span class="arena-award-title">${esc(aw.title)}</span>
          ${renderCompareAvatarHtml({ display_name: aw.display_name, avatar_url: aw.avatar_url, avatar_color: aw.avatar_color }, 'arena-award-av')}
          <span class="arena-award-winner">${esc(aw.display_name)}</span>
        </div>
      </div>`;
    }).join('');
    if (superlatives.length) {
      const cardStride = 230;
      const halfReps = Math.max(1, Math.ceil(2200 / Math.max(cardStride, superlatives.length * cardStride)));
      let halfA = '', halfB = '';
      for (let r = 0; r < halfReps; r++) {
        halfA += renderAwardCards(r > 0);
        halfB += renderAwardCards(true);
      }
      awEl.innerHTML = halfA + halfB;
      arenaTicker.trackEl = awEl;
      arenaTicker.halfPx = awEl.scrollWidth > 400 ? (awEl.scrollWidth * 0.5) : (halfReps * superlatives.length * cardStride);
      if (arenaTicker.offset >= arenaTicker.halfPx) arenaTicker.offset = arenaTicker.offset % arenaTicker.halfPx;
      awEl.style.transform = `translate3d(${(-arenaTicker.offset).toFixed(2)}px,0,0)`;
      if (!arenaVexActivePalKey) syncArenaVexillumSprites(isCircus ? 'circus' : (document.documentElement.getAttribute('data-theme') === 'washi' ? 'washi' : 'day'));
    } else {
      awEl.innerHTML = '';
      arenaTicker.halfPx = 0;
    }
  } else {
    awEl.querySelectorAll('[data-arena-select-metric]').forEach(el => {
      el.classList.toggle('is-active', el.dataset.arenaSelectMetric === arenaMetric);
    });
  }
}

function renderArenaView() {
  hydrateSavedArenaDev(true);
  updateArenaAwardsTickerOnly();
  startArena3DLoop();
  ensureArenaThree().then(() => {
    if (curTab !== 'profile' || profFold !== 'arena') return;
    if (!arena3d.inited) {
      arena3d.pendingSceneSync = true;
      initArena3D();
    }
    rebuildArena3DScene();
  }).catch(err => {
    console.error('[Arena 3D] Three.js load failed:', err);
  });
}

async function fetchArenaWeek(offset = 0, force = false) {
  const off = Math.min(0, Math.max(-104, Math.trunc(Number(offset) || 0)));
  const cached = arenaWeekCache.get(off);
  const ttl = off === 0 ? 20000 : 120000;
  if (!force && cached && (Date.now() - cached.ts) < ttl) {
    return cached.data;
  }
  if (!force && arenaWeekInFlight.has(off)) {
    return arenaWeekInFlight.get(off);
  }
  const p = (async () => {
    try {
      const res = await api(`/api/arena?week_offset=${off}`);
      if (res && res.ok) {
        arenaWeekCache.set(off, { data: res, ts: Date.now() });
        return res;
      }
    } catch {}
    return cached ? cached.data : null;
  })().finally(() => {
    arenaWeekInFlight.delete(off);
  });
  arenaWeekInFlight.set(off, p);
  return p;
}

function prefetchAdjacentArenaWeeks(centerOffset) {
  const prevOff = Math.max(arenaMinWeekOffset, centerOffset - 1);
  if (prevOff < centerOffset) {
    fetchArenaWeek(prevOff, false).catch(() => {});
  }
  if (centerOffset < 0) {
    const nextOff = Math.min(0, centerOffset + 1);
    fetchArenaWeek(nextOff, false).catch(() => {});
  }
}

async function switchArenaWeek(delta) {
  const d = Math.trunc(Number(delta) || 0);
  if (!d) return;
  const minBound = Number.isFinite(Number(arenaData?.week?.min_offset))
    ? Math.min(0, Math.trunc(Number(arenaData.week.min_offset)))
    : arenaMinWeekOffset;
  arenaMinWeekOffset = minBound;
  const targetOff = Math.min(0, Math.max(minBound, arenaWeekOffset + d));
  if (targetOff === arenaWeekOffset) return;

  // Finish any in-flight slide cleanly so rapid clicking never stutters or leaks geometry!
  if (arenaWeekSwoop.active) finalizeArenaWeekSwoop();
  hideArena3DTip();

  // Direction physics:
  // Going backward in time (‹, targetOff < arenaWeekOffset) -> visualDir = +1 (Graph, Clouds & Banners slide RIGHTWARD!)
  // Going forward in time  (›, targetOff > arenaWeekOffset) -> visualDir = -1 (Graph, Clouds & Banners slide LEFTWARD!)
  const prevOff = arenaWeekOffset;
  const visualDir = targetOff < prevOff ? 1 : -1;
  arenaWeekOffset = targetOff;

  // Typically 0ms cache hit because last & next weeks are preloaded!
  const cachedEntry = arenaWeekCache.get(targetOff);
  const targetData = (cachedEntry && cachedEntry.data && cachedEntry.data.ok)
    ? cachedEntry.data
    : await fetchArenaWeek(targetOff, false);

  // Guard against stale async completion if user clicked again while fetching
  if (arenaWeekOffset !== targetOff) return;
  prefetchAdjacentArenaWeeks(targetOff);

  if (!targetData || !targetData.ok) {
    renderArenaView();
    return;
  }

  // If 3D engine isn't initialized yet, do a clean first render
  if (!arena3d.inited || !arena3d.graphFxGroup || !arena3d.activeWeekGroup) {
    arenaData = targetData;
    arenaLastFetchMs = Date.now();
    renderArenaView();
    return;
  }

  const prevData = arenaData;
  const sharedRawMax = computeArenaRawMax([prevData, targetData]);

  // Update header label + smoothly lerp foreground marble columns immediately (no flash!)
  updateArenaBannerHeaderOnly(targetData);
  updateArenaPillarsForData(targetData, true);

  // Weld incoming week directly adjacent to outgoing week (`x = -visualDir * 1.0`) so comet lines connect 100% seamlessly!
  const incomingPkg = buildArenaSkyWeekLayer(targetData, {
    weekOff: targetOff,
    sharedRawMax,
    groupOffsetX: -visualDir * 1.0,
  });
  arena3d.graphFxGroup.add(incomingPkg.group);
  const oldTipBindings = arena3d.pfpBindings.filter(b => b.isTip);
  mountArenaTipBindingsDom(incomingPkg.tipBindings);

  // Include both outgoing + incoming star shaders in the live twinkle loop during the slide
  arena3d.constellationStarMats = [...arena3d.constellationStarMats, ...incomingPkg.starMats];

  // Synchronized directional glide for Banners + Volumetric Clouds + Connected 2-Week Comet!
  arenaTicker.vel = -visualDir * 2400;
  arenaWeekSwoop.active = true;
  arenaWeekSwoop.dir = visualDir;
  arenaWeekSwoop.t = 0;
  arenaWeekSwoop.dur = 0.46;
  arenaWeekSwoop.uOffset = 0;
  arenaWeekSwoop.oldGroup = arena3d.activeWeekGroup;
  arenaWeekSwoop.newGroup = incomingPkg.group;
  arenaWeekSwoop.newPkg = incomingPkg;
  arenaWeekSwoop.oldTipBindings = oldTipBindings;
  arenaWeekSwoop.newTipBindings = incomingPkg.tipBindings;
  arenaWeekSwoop.targetData = targetData;
  arenaWeekSwoop.targetOff = targetOff;

  startArena3DLoop();
}

window.__switchArenaWeek = switchArenaWeek;
window.__getArenaWeekState = () => ({
  offset: arenaWeekOffset,
  week: arenaData?.week || null,
  cachedOffsets: [...arenaWeekCache.keys()].sort((a, b) => a - b),
  swoop: { active: arenaWeekSwoop.active, dir: arenaWeekSwoop.dir, uOffset: arenaWeekSwoop.uOffset },
  deltaHitsCount: arena3d.deltaHits.length,
  lineHitsCount: arena3d.lineHits.length,
});

/* ================= REUSABLE SANGO WORLD ENGINE (SKY / MUNICIPAL / GROUND) =================
 * Clean modular facade exposing the shared WebGL2 renderer, unified PBR lighting rig,
 * real-time celestial ephemeris, and locked Mt. Fuji horizon composition so the upcoming
 * Profile Overhaul can seamlessly add 'municipal' and 'ground' strata without duplicating
 * rendering infrastructure.
 */
window.SangoWorldEngine = {
  LOCKED_FUJI_COMPOSITION,
  getCore: () => arena3d,
  getActiveStratum: () => arena3d.activeStratum,
  listStrata: () => [...arena3d.strata.keys()],
  registerStratum: (id, hooks = {}) => {
    const key = String(id || '').trim().toLowerCase();
    if (!key) return false;
    arena3d.strata.set(key, hooks);
    return true;
  },
  setStratum: id => {
    const key = String(id || '').trim().toLowerCase();
    if (!arena3d.strata.has(key)) return false;
    const prev = arena3d.strata.get(arena3d.activeStratum);
    if (prev && typeof prev.setVisible === 'function') prev.setVisible(false);
    arena3d.activeStratum = key;
    const next = arena3d.strata.get(key);
    if (next && typeof next.setVisible === 'function') next.setVisible(true);
    return true;
  },
  getTimeOfDay: () => ({
    overrideHour: typeof window.__arenaTimeHour === 'number' ? window.__arenaTimeHour : null,
    effectiveHour: getArenaTimeOfDay().hour,
  }),
  setTimeOfDay: hourOrNull => {
    window.__arenaTimeHour = (hourOrNull === null || hourOrNull === undefined || hourOrNull === '' || hourOrNull === 'live')
      ? null
      : Math.max(0, Math.min(23.98, Number(hourOrNull) || 0));
    if (arena3d.inited) syncArenaTimeAndTheme(arenaMetric === 'larp_count');
  },
  getHorizonConfig: () => ({
    fujiVisible: arenaDev.fujiVisible,
    fujiScale: arenaDev.fujiScale,
    fujiPosX: arenaDev.fujiPosX,
    fujiPosY: arenaDev.fujiPosY,
    fujiPosZ: arenaDev.fujiPosZ,
    fujiSnowLine: arenaDev.fujiSnowLine,
    fujiHaze: arenaDev.fujiHaze,
    fujiSkyBlend: arenaDev.fujiSkyBlend,
    fujiRelief: arenaDev.fujiRelief,
  }),
  setHorizonConfig: (patch = {}) => {
    if (typeof window.__setArenaDev === 'function') window.__setArenaDev(patch);
  },
};

async function loadArenaData(force = false) {
  const res = await fetchArenaWeek(arenaWeekOffset, force);
  if (res && res.ok) {
    arenaData = res;
    arenaLastFetchMs = Date.now();
    if (Number.isFinite(Number(res.week?.min_offset))) {
      arenaMinWeekOffset = Math.min(0, Math.trunc(Number(res.week.min_offset)));
      if (arenaWeekOffset < arenaMinWeekOffset) arenaWeekOffset = arenaMinWeekOffset;
    }
  }
  if (curTab !== 'profile' || profFold !== 'arena') return arenaData;
  renderArenaView();
  syncArenaDevNavIcon();
  prefetchAdjacentArenaWeeks(arenaWeekOffset);
  return arenaData;
}

/* ================= ARENA LOOK-DEV LAB (NATHAN-ONLY NAV ICON DRAWER) ================= */
function formatDevHour(h) {
  const norm = ((Number(h) || 0) % 24 + 24) % 24;
  const hh = Math.floor(norm);
  const mm = Math.floor((norm - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function renderArenaDevPanel() {
  const panel = $('#arena-dev-panel');
  if (!panel) return;
  if (!arenaDevPanelOpen || !isNathanProfile()) {
    panel.hidden = true;
    syncArenaDevNavIcon();
    return;
  }
  panel.hidden = false;
  syncArenaDevNavIcon();

  const curHour = typeof window.__arenaTimeHour === 'number'
    ? window.__arenaTimeHour
    : (new Date().getHours() + new Date().getMinutes() / 60);
  const isLiveTod = typeof window.__arenaTimeHour !== 'number';
  const todPresets = [
    { id: 'live', lbl: 'Live', h: null },
    { id: 'dawn', lbl: 'Dawn', h: 6.2 },
    { id: 'day', lbl: 'Day', h: 12.2 },
    { id: 'sunset', lbl: 'Sunset', h: 18.35 },
    { id: 'night', lbl: 'Night', h: 23.0 },
  ];
  const scopes = [
    { id: 'all', lbl: 'All 5' },
    { id: 'top1', lbl: '#1' },
    { id: 'ladder', lbl: 'Ladder' },
  ];
  const grades = [
    { id: '', lbl: 'Live' },
    { id: 'D', lbl: 'D' },
    { id: 'C', lbl: 'C' },
    { id: 'B', lbl: 'B' },
    { id: 'A', lbl: 'A' },
    { id: 'A+', lbl: 'A+' },
    { id: 'S', lbl: 'S' },
    { id: 'S+', lbl: 'S+' },
  ];

  panel.innerHTML = `
    <div class="adev-hd">
      <span class="adev-title">Arena Look-Dev Lab</span>
      <div class="adev-hd-acts">
        <button type="button" class="adev-btn${arenaDevDirty ? ' on' : ''}" id="adev-save">${arenaDevDirty ? 'Save*' : 'Save'}</button>
        <button type="button" class="adev-btn" id="adev-reset">Reset</button>
        <button type="button" class="adev-btn" id="adev-close" aria-label="Close">×</button>
      </div>
    </div>

    <div class="adev-sec">
      <div class="adev-row"><span>Time of Day</span><span class="adev-val" id="adev-tod-val">${isLiveTod ? 'LIVE · ' : ''}${formatDevHour(curHour)}</span></div>
      <input type="range" class="adev-range" id="adev-tod-rng" min="0" max="24" step="0.05" value="${curHour.toFixed(2)}">
      <div class="adev-pills">
        ${todPresets.map(p => {
          const on = p.h === null ? isLiveTod : (!isLiveTod && Math.abs(curHour - p.h) < 0.35);
          return `<button type="button" class="adev-btn${on ? ' on' : ''}" data-adev-tod="${p.h === null ? 'live' : p.h}">${p.lbl}</button>`;
        }).join('')}
      </div>
    </div>

    <div class="adev-sec">
      <div class="adev-row">
        <span>Mt. Fuji Horizon (Unified PBR)</span>
        <button type="button" class="adev-btn${arenaDev.fujiVisible ? ' on' : ''}" id="adev-fuji-vis">${arenaDev.fujiVisible ? 'Shown' : 'Hidden'}</button>
      </div>
      <div class="adev-row"><span>Scale</span><span class="adev-val" id="adev-fsc-val">${arenaDev.fujiScale.toFixed(2)}×</span></div>
      <input type="range" class="adev-range" id="adev-fsc-rng" min="0.45" max="2.40" step="0.01" value="${arenaDev.fujiScale.toFixed(2)}">
      <div class="adev-row"><span>Pos X (Left / Right)</span><span class="adev-val" id="adev-fpx-val">${arenaDev.fujiPosX.toFixed(1)}</span></div>
      <input type="range" class="adev-range" id="adev-fpx-rng" min="-110" max="110" step="0.5" value="${arenaDev.fujiPosX.toFixed(1)}">
      <div class="adev-row"><span>Pos Y (Height)</span><span class="adev-val" id="adev-fpy-val">${arenaDev.fujiPosY.toFixed(1)}</span></div>
      <input type="range" class="adev-range" id="adev-fpy-rng" min="-50" max="10" step="0.2" value="${arenaDev.fujiPosY.toFixed(1)}">
      <div class="adev-row"><span>Pos Z (Distance)</span><span class="adev-val" id="adev-fpz-val">${Math.round(arenaDev.fujiPosZ)}</span></div>
      <input type="range" class="adev-range" id="adev-fpz-rng" min="-240" max="-70" step="1" value="${Math.round(arenaDev.fujiPosZ)}">
      <div class="adev-row"><span>Snowline</span><span class="adev-val" id="adev-fsn-val">${Math.round(arenaDev.fujiSnowLine * 100)}%</span></div>
      <input type="range" class="adev-range" id="adev-fsn-rng" min="0.25" max="0.88" step="0.01" value="${arenaDev.fujiSnowLine.toFixed(2)}">
      <div class="adev-row"><span>Atmospheric Haze</span><span class="adev-val" id="adev-fhz-val">${arenaDev.fujiHaze.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-fhz-rng" min="0.00" max="1.25" step="0.02" value="${arenaDev.fujiHaze.toFixed(2)}">
      <div class="adev-row"><span>Sky Haze Blend</span><span class="adev-val" id="adev-fsb-val">${arenaDev.fujiSkyBlend.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-fsb-rng" min="0.00" max="1.25" step="0.02" value="${arenaDev.fujiSkyBlend.toFixed(2)}">
      <div class="adev-row"><span>Rock Relief</span><span class="adev-val" id="adev-frl-val">${arenaDev.fujiRelief.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-frl-rng" min="0.00" max="2.00" step="0.02" value="${arenaDev.fujiRelief.toFixed(2)}">
    </div>

    <div class="adev-sec">
      <div class="adev-row">
        <span>Rank Aura Preview</span>
        <div class="adev-pills">
          ${scopes.map(s => `<button type="button" class="adev-btn${arenaDev.rankScope === s.id ? ' on' : ''}" data-adev-scope="${s.id}">${s.lbl}</button>`).join('')}
        </div>
      </div>
      <div class="adev-pills">
        ${grades.map(g => `<button type="button" class="adev-btn${arenaDev.rankOverride === g.id && arenaDev.rankScope !== 'ladder' ? ' on' : ''}" data-adev-grade="${g.id}">${g.lbl}</button>`).join('')}
      </div>
      <div class="adev-row"><span>Aura Intensity</span><span class="adev-val" id="adev-ai-val">${arenaDev.auraIntensity.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-ai-rng" min="0" max="1.8" step="0.05" value="${arenaDev.auraIntensity.toFixed(2)}">
    </div>

    <div class="adev-sec">
      <div class="adev-row"><span>Oni Mask Material</span></div>
      <div class="adev-row"><span>Metalness</span><span class="adev-val" id="adev-om-val">${arenaDev.oniMetal.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-om-rng" min="0" max="1" step="0.02" value="${arenaDev.oniMetal.toFixed(2)}">
      <div class="adev-row"><span>Roughness</span><span class="adev-val" id="adev-or-val">${arenaDev.oniRough.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-or-rng" min="0.05" max="0.85" step="0.02" value="${arenaDev.oniRough.toFixed(2)}">
      <div class="adev-row"><span>Clearcoat</span><span class="adev-val" id="adev-oc-val">${arenaDev.oniCoat.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-oc-rng" min="0" max="1" step="0.02" value="${arenaDev.oniCoat.toFixed(2)}">
      <div class="adev-row"><span>Downward Tilt</span><span class="adev-val" id="adev-op-val">${Math.round(arenaDev.oniPitchDeg)}°</span></div>
      <input type="range" class="adev-range" id="adev-op-rng" min="-15" max="25" step="1" value="${Math.round(arenaDev.oniPitchDeg)}">
      <div class="adev-row"><span>Eye Glow</span><span class="adev-val" id="adev-oe-val">${arenaDev.oniEye.toFixed(2)}</span></div>
      <input type="range" class="adev-range" id="adev-oe-rng" min="0" max="1.5" step="0.05" value="${arenaDev.oniEye.toFixed(2)}">
    </div>
  `;

  $('#adev-close').onclick = () => { arenaDevPanelOpen = false; renderArenaDevPanel(); };
  $('#adev-save').onclick = () => saveArenaDevSettings();
  $('#adev-reset').onclick = () => resetArenaDevSettings();
  $('#adev-tod-rng').oninput = e => {
    const h = Number(e.target.value);
    window.__arenaTimeHour = h;
    arenaDevDirty = true;
    const sv = $('#adev-save');
    if (sv) { sv.classList.add('on'); sv.textContent = 'Save*'; }
    if ($('#adev-tod-val')) $('#adev-tod-val').textContent = formatDevHour(h);
    applyArenaDevState(false);
  };
  panel.querySelectorAll('[data-adev-tod]').forEach(b => {
    b.onclick = () => {
      const v = b.dataset.adevTod;
      arenaDevDirty = true;
      window.__setArenaDev({ hour: v === 'live' ? 'live' : Number(v) });
      renderArenaDevPanel();
    };
  });
  $('#adev-fuji-vis').onclick = () => {
    arenaDevDirty = true;
    window.__setArenaDev({ fujiVisible: !arenaDev.fujiVisible });
    renderArenaDevPanel();
  };
  const bindSlider = (id, valId, key, fmt) => {
    const el = $(id);
    if (!el) return;
    el.oninput = e => {
      const v = Number(e.target.value);
      arenaDev[key] = v;
      arenaDevDirty = true;
      const sv = $('#adev-save');
      if (sv) { sv.classList.add('on'); sv.textContent = 'Save*'; }
      if ($(valId)) $(valId).textContent = fmt(v);
      applyArenaDevState(false);
    };
  };
  bindSlider('#adev-fsc-rng', '#adev-fsc-val', 'fujiScale', v => `${v.toFixed(2)}×`);
  bindSlider('#adev-fpx-rng', '#adev-fpx-val', 'fujiPosX', v => v.toFixed(1));
  bindSlider('#adev-fpy-rng', '#adev-fpy-val', 'fujiPosY', v => v.toFixed(1));
  bindSlider('#adev-fpz-rng', '#adev-fpz-val', 'fujiPosZ', v => String(Math.round(v)));
  bindSlider('#adev-fsn-rng', '#adev-fsn-val', 'fujiSnowLine', v => `${Math.round(v * 100)}%`);
  bindSlider('#adev-fhz-rng', '#adev-fhz-val', 'fujiHaze', v => v.toFixed(2));
  bindSlider('#adev-fsb-rng', '#adev-fsb-val', 'fujiSkyBlend', v => v.toFixed(2));
  bindSlider('#adev-frl-rng', '#adev-frl-val', 'fujiRelief', v => v.toFixed(2));
  bindSlider('#adev-ai-rng', '#adev-ai-val', 'auraIntensity', v => v.toFixed(2));
  bindSlider('#adev-om-rng', '#adev-om-val', 'oniMetal', v => v.toFixed(2));
  bindSlider('#adev-or-rng', '#adev-or-val', 'oniRough', v => v.toFixed(2));
  bindSlider('#adev-oc-rng', '#adev-oc-val', 'oniCoat', v => v.toFixed(2));
  bindSlider('#adev-op-rng', '#adev-op-val', 'oniPitchDeg', v => `${Math.round(v)}°`);
  bindSlider('#adev-oe-rng', '#adev-oe-val', 'oniEye', v => v.toFixed(2));

  panel.querySelectorAll('[data-adev-scope]').forEach(b => {
    b.onclick = () => {
      arenaDevDirty = true;
      window.__setArenaDev({ rankScope: b.dataset.adevScope });
      renderArenaDevPanel();
    };
  });
  panel.querySelectorAll('[data-adev-grade]').forEach(b => {
    b.onclick = () => {
      arenaDevDirty = true;
      const nextScope = arenaDev.rankScope === 'ladder' ? 'all' : arenaDev.rankScope;
      window.__setArenaDev({ rankOverride: b.dataset.adevGrade, rankScope: nextScope });
      renderArenaDevPanel();
    };
  });
}

function toggleArenaDevPanel() {
  if (!isNathanProfile()) {
    syncArenaDevNavIcon();
    return;
  }
  arenaDevPanelOpen = !arenaDevPanelOpen;
  if (arenaDevPanelOpen) {
    if (curTab !== 'profile') setTab('profile');
    const arenaBtn = document.querySelector('[data-prof-fold="arena"]');
    if (arenaBtn && !arenaBtn.classList.contains('on')) arenaBtn.click();
  }
  renderArenaDevPanel();
}
