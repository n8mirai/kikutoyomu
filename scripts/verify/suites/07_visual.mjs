/**
 * Tier 7: Deterministic Visual Golden Regression Suite
 * Captures canonical PNGs across Arena (Day/Sunset/Night), Anime, Profile (Dark/Washi),
 * DMs and Mobile, checks non-blank sanity and runs pixel diffing against
 * baselines in data/verify/goldens/ (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from '../lib/http.mjs';
import { diffPngs, inspectPngSanity } from '../lib/png_diff.mjs';

// Ignore top-left timer + bottom scrolling banner edge jitter on Arena
const MASK_ARENA = [
  { x0: 0.0, y0: 0.0, x1: 0.055, y1: 0.09 },
  { x0: 0.05, y0: 0.80, x1: 1.0, y1: 1.0 },
];
// A fresh page uses the production boot and render paths with a tiny, repeatable
// catalog. CDP supplies the responses, so no sample accounts or files are written.
function visualResponses() {
  const routes = new Map();
  const stats = {
    total_secs: 86400, today_secs: 2700, week_secs: 21600, streak_days: 5, session_count: 48,
    cards_count: 87, anime_secs: 57600, yt_secs: 28800, avg_session_secs: 1800, per_anime: [],
    episodes_completed: 15, kanji_known: 120, peak_hour: 20,
  };
  const account = {
    id: 'verify-me', username: 'sora', display_name: 'Sora', avatar_color: '#ea831e',
    background_url: '/banner/verify-0', known_count: 600,
  };
  const series = {};
  const progress = {};
  const library = ['雨上がり', '星の窓', '海辺の散歩', '山の声', '夜行列車', '空の色', '夏の橋', '青い森'].map((title, i) => {
    const id = 'verify-' + i;
    const art = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540">
      <rect width="960" height="540" fill="hsl(${196 + i * 38},50%,33%)"/>
      <circle cx="${540 + i * 22}" cy="200" r="110" fill="#ffb468"/>
      <path d="M0 480L300 200L520 420L700 350L960 540H0Z" fill="#16304e"/></svg>`;
    for (const prefix of ['/banner/', '/cover/']) routes.set(prefix + id, art);
    routes.set('/api/thumb/' + id + '/ep', art);
    routes.set('/logo/' + id, `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="96">
      <text x="5" y="72" fill="white" font-size="68" font-weight="bold">${title}</text></svg>`);
    series[id] = { pct: 85 - i * 7 };
    if (i < 5) progress[id + '/ep'] = {
      position_secs: 120 + i * 150, duration_secs: 1440, last_played_at: '2026-05-0' + (i + 1) + 'T15:00:00Z',
    };
    return {
      id, title, has_cover: true, media_type: ['anime', 'live_action', 'movie'][i % 3], year: 2025,
      description: 'When the rain clears, two friends take the long way home along the shore.',
      episodes: [{ id: 'ep', title: '帰り道', number: 1, filename: 'episode.mp4', available: true, has_subtitles: true }],
    };
  });
  routes.set('/api/state', {
    active_account: account, accounts: [account], config: { onboarded: true }, stats,
    library, progress, playlists: [], history: [], youtube: [], active_session: null,
    vocab: { known: Array.from({ length: 600 }, (_, i) => '単語' + i), learning: ['音', '波', '雨'] },
  });
  routes.set('/api/accounts', { accounts: [account], active_account: account });
  routes.set('/api/cards', { cards: [], total: 0 });
  routes.set('/api/palette', { pfp: account.avatar_color, bg1: '#142842', bg2: '#241840' });
  routes.set('/api/anime/comprehension', { series });
  routes.set('/api/profile/public', {
    ok: true, is_me: true, account, stats,
    grade: { grade: 'B', score: 72, color: '#38BDF8', label: 'Consistent',
      breakdown: { hours_7d: 6, hours_pts: 36, streak_days: 5, streak_pts: 15, growth_pts: 14, rank_pts: 7 } },
    hour_buckets: [2, 0, 0, 0, 0, 1, 4, 7, 8, 4, 2, 3, 6, 5, 3, 2, 2, 4, 9, 16, 24, 19, 12, 5],
    heatmap_90d: Array.from({ length: 182 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10), level: (i * 13) % 5, secs: (i * 13 % 5) * 600,
    })),
  });
  return routes;
}

async function openVisualFixtures(cdp) {
  cdp.visualFixtures = visualResponses();
  // Discard transient UI state and response caches from the previous live tiers.
  await cdp.eval('sessionStorage.clear(); localStorage.clear()');
  await cdp.send('Page.navigate', { url: cdp.baseUrl + '/anime' });
  if (!await cdp.waitFor("typeof state !== 'undefined' && state.active_account?.id === 'verify-me' && routerBootDone")) {
    throw new Error('Visual fixture did not boot. Refusing to capture a live account.');
  }
}

const fixtureReady = {
  anime: `document.querySelectorAll('#anime-grid [data-anime^="verify-"]').length === 8 &&
    document.querySelector('#anime-hero .hero-slide.active .hero-bg img')?.naturalWidth > 0 &&
    document.querySelectorAll('#v-anime .cw-card').length === 5`,
  stats: `document.querySelector('.prof-hero-name')?.textContent === 'Sora' &&
    document.querySelectorAll('.prof-hm-grid .prof-hm-cell').length === 182 && document.querySelector('#prof-hero-img').naturalWidth > 0`,
  dms: `document.querySelectorAll('#dm-msgs .dm-row').length === 6 &&
    document.querySelectorAll('#dm-msgs [data-dm-msg-id^="verify-message-"]').length === 6`,
};

const SHOTS = [
  {
    name: 'arena_day',
    title: 'Arena 3D · Day (13:45)',
    w: 1440, h: 900, theme: 'dark', tab: 'profile', fold: 'arena',
    setup: `(() => {
      window.__setArenaDev({ hour: 13.75, rankOverride: '', rankScope: 'all' });
      if (typeof arenaTicker !== 'undefined') { arenaTicker.cloudPhaseX = 0.25; arenaTicker.cloudPhaseZ = 0.25; arenaTicker.offset = 0; }
    })()`,
    waitMs: 550,
    maxDiffPct: 3.5,
    colorTol: 20,
    ignoreRects: MASK_ARENA,
  },
  {
    name: 'arena_sunset',
    title: 'Arena 3D · Sunset (18:20)',
    w: 1440, h: 900, theme: 'dark', tab: 'profile', fold: 'arena',
    setup: `(() => {
      window.__setArenaDev({ hour: 18.2, rankOverride: '', rankScope: 'all' });
      if (typeof arenaTicker !== 'undefined') { arenaTicker.cloudPhaseX = 0.25; arenaTicker.cloudPhaseZ = 0.25; arenaTicker.offset = 0; }
    })()`,
    waitMs: 450,
    maxDiffPct: 3.5,
    colorTol: 20,
    ignoreRects: MASK_ARENA,
  },
  {
    name: 'arena_night',
    title: 'Arena 3D · Night (22:30)',
    w: 1440, h: 900, theme: 'dark', tab: 'profile', fold: 'arena',
    setup: `(() => {
      window.__setArenaDev({ hour: 22.5, rankOverride: '', rankScope: 'all' });
      if (typeof arenaTicker !== 'undefined') { arenaTicker.cloudPhaseX = 0.25; arenaTicker.cloudPhaseZ = 0.25; arenaTicker.offset = 0; }
    })()`,
    waitMs: 450,
    maxDiffPct: 4.0,
    colorTol: 22,
    ignoreRects: MASK_ARENA,
  },
  {
    name: 'fixture_anime_dark',
    title: 'Anime Library · Dark (1440×900)',
    w: 1440, h: 900, theme: 'dark', tab: 'anime', fold: null,
    setup: `(() => {
      if (typeof heroAutoTimer !== 'undefined' && heroAutoTimer) { clearInterval(heroAutoTimer); heroAutoTimer = null; }
      document.querySelector('#v-anime [data-hero-dot="0"]')?.click();
      document.querySelectorAll('#v-anime .hero-slide-bg, #v-anime .hero-bg, #v-anime .hero-slide img').forEach(el => {
        el.style.animation = 'none'; el.style.transition = 'none'; el.style.transform = 'none';
      });
    })()`,
    waitMs: 550,
    maxDiffPct: 3.0,
    colorTol: 16,
  },
  {
    name: 'fixture_profile_dark',
    title: 'Profile & Stats · Dark (1440×900)',
    w: 1440, h: 900, theme: 'dark', tab: 'profile', fold: 'stats',
    waitMs: 400,
    maxDiffPct: 3.0,
    colorTol: 16,
  },
  {
    name: 'fixture_profile_washi',
    title: 'Profile & Stats · Washi Light (1440×900)',
    w: 1440, h: 900, theme: 'washi', tab: 'profile', fold: 'stats',
    waitMs: 400,
    maxDiffPct: 3.0,
    colorTol: 16,
  },
  {
    name: 'fixture_dms_dark',
    title: 'Direct Messages · Dark (1440×900)',
    w: 1440, h: 900, theme: 'dark', tab: 'profile', fold: 'dms',
    waitMs: 350,
    maxDiffPct: 3.0,
    colorTol: 16,
  },
  {
    name: 'fixture_mobile_anime',
    title: 'Anime Library · Mobile (390×844)',
    w: 390, h: 844, theme: 'dark', tab: 'anime', fold: null,
    setup: `(() => {
      if (typeof heroAutoTimer !== 'undefined' && heroAutoTimer) { clearInterval(heroAutoTimer); heroAutoTimer = null; }
      document.querySelector('#v-anime [data-hero-dot="0"]')?.click();
      document.querySelectorAll('#v-anime .hero-slide-bg, #v-anime .hero-bg, #v-anime .hero-slide img').forEach(el => {
        el.style.animation = 'none'; el.style.transition = 'none'; el.style.transform = 'none';
      });
    })()`,
    waitMs: 550,
    maxDiffPct: 3.5,
    colorTol: 18,
  },
];

export async function runVisualSuite(ctx) {
  const { root, cdp, reporter, flags } = ctx;
  const updateGoldens = flags['update-goldens'] === true;
  const initFixtures = flags['init-fixture-goldens'] === true;
  const verifyDir = path.join(root, 'data', 'verify');
  const goldenDir = path.join(verifyDir, 'goldens');
  const latestDir = path.join(verifyDir, 'latest');
  const diffDir = path.join(verifyDir, 'diffs');
  fs.mkdirSync(goldenDir, { recursive: true });
  fs.mkdirSync(latestDir, { recursive: true });
  fs.mkdirSync(diffDir, { recursive: true });

  reporter.beginTier('visual', `Visual Golden Screenshots & Pixel Diff (${updateGoldens ? 'UPDATE MODE' : 'COMPARE MODE'})`);

  let curW = 0, curH = 0, curTheme = '';
  for (const s of SHOTS) {
    const isFixture = s.name.startsWith('fixture_');
    if (isFixture && !cdp.visualFixtures) {
      await openVisualFixtures(cdp);
      curTheme = '';
    }
    if (curW !== s.w || curH !== s.h) {
      // Use DPR 1 for crisp, fast golden diffing (1440x900 = 1.3M px -> ~60ms pure-JS diff!)
      await cdp.setViewport(s.w, s.h, 1);
      curW = s.w; curH = s.h;
      await sleep(160);
    }
    if (curTheme !== s.theme) {
      await cdp.setTheme(s.theme);
      curTheme = s.theme;
    }
    await cdp.gotoView(s.tab, s.fold);
    if (s.setup) {
      await cdp.eval(s.setup);
    }
    await sleep(s.waitMs || 350);

    const latestPath = path.join(latestDir, `${s.name}.png`);
    const goldenPath = path.join(goldenDir, `${s.name}.png`);
    const diffPath = path.join(diffDir, `${s.name}.png`);

    // Anti-modal-leak guard: refuse to capture or approve a golden covered by an unexpected full-screen gate/modal!
    const modalLeak = await cdp.eval(`(() => {
      for (const id of ['acct-modal', 'acct-gate']) {
        const el = document.getElementById(id);
        if (el && !el.hidden && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden') {
          return id;
        }
      }
      return '';
    })()`);
    if (modalLeak) {
      reporter.check(`Visual [${s.name}] unobstructed view (no leaked modal)`, false, `covered by #${modalLeak}`);
      continue;
    }

    if (isFixture) {
      const ready = fixtureReady[s.fold || s.tab];
      if (!await cdp.waitFor(`state.active_account?.id === 'verify-me' && (${ready})`, 4000)) {
        reporter.check(`Visual [${s.name}] synthetic content rendered`, false, 'fixture missing or incomplete');
        continue;
      }
      await cdp.eval('document.fonts.ready.then(() => true)');
    }
    await cdp.screenshot(latestPath);

    const sanity = inspectPngSanity(latestPath);
    if (!sanity.ok) {
      reporter.check(`Visual [${s.name}] non-blank render`, false, `blank/corrupt PNG (${sanity.width}x${sanity.height}, contrast=${sanity.contrast})`);
      reporter.recordVisual({ name: s.name, title: s.title, status: 'fail', diffPct: 100, latestPath, goldenPath: fs.existsSync(goldenPath) ? goldenPath : null, diffPath: null, detail: 'Blank/corrupt render' });
      continue;
    }

    const exists = fs.existsSync(goldenPath);
    if (updateGoldens || (initFixtures && isFixture && !exists)) {
      fs.copyFileSync(latestPath, goldenPath, updateGoldens ? 0 : fs.constants.COPYFILE_EXCL);
      const mode = exists ? 'baseline updated' : 'baseline initialized';
      reporter.check(`Visual [${s.name}] ${mode}`, true, `${sanity.width}x${sanity.height}, contrast=${sanity.contrast}`);
      reporter.recordVisual({ name: s.name, title: s.title, status: 'baseline', diffPct: 0, latestPath, goldenPath, diffPath: null, detail: mode });
      continue;
    }

    if (!exists) {
      const flag = isFixture ? '--init-fixture-goldens' : '--update-goldens';
      const detail = 'Review latest capture before running ' + flag;
      reporter.check(`Visual [${s.name}] missing baseline`, false, detail);
      reporter.recordVisual({ name: s.name, title: s.title, status: 'fail', diffPct: 100, latestPath, goldenPath: null, diffPath: null, detail });
      continue;
    }

    const diff = diffPngs(goldenPath, latestPath, {
      colorTol: s.colorTol,
      ignoreRects: s.ignoreRects,
      generateDiff: true,
    });
    let savedDiff = null;
    if (diff.diffPngBuf) {
      fs.writeFileSync(diffPath, diff.diffPngBuf);
      savedDiff = diffPath;
    } else if (fs.existsSync(diffPath)) {
      try { fs.unlinkSync(diffPath); } catch {}
    }

    const pass = !diff.sizeMismatch && !diff.blankSuspect && diff.diffPct <= s.maxDiffPct;
    reporter.check(
      `Visual [${s.name}] pixel parity (<= ${s.maxDiffPct}%)`,
      pass,
      diff.sizeMismatch
        ? `size mismatch: ${diff.sizeMismatch}`
        : `diff=${diff.diffPct}% (${diff.diffPixels} px), meanDelta=${diff.meanDelta}`,
    );
    reporter.recordVisual({
      name: s.name,
      title: s.title,
      status: pass ? 'pass' : 'fail',
      diffPct: diff.diffPct,
      maxDiffPct: s.maxDiffPct,
      latestPath,
      goldenPath,
      diffPath: savedDiff,
      detail: diff.sizeMismatch || `${diff.diffPct}% changed (limit ${s.maxDiffPct}%)`,
    });
  }

  // Restore clean dark desktop state & live arena hour
  await cdp.setViewport(1440, 900, 2);
  await cdp.setTheme('dark');
  await cdp.eval(`if (typeof window.__setArenaDev === 'function') window.__setArenaDev({ hour: 'live', rankOverride: '', rankScope: 'all' })`).catch(() => {});

  reporter.endTier();
}
