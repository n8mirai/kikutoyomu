/**
 * Tier 7: Deterministic Visual Golden Regression Suite
 * Captures canonical PNGs across Arena (Day/Sunset/Night), Anime, Profile (Dark/Washi),
 * DMs, Engine, and Mobile, checks non-blank sanity, and runs pixel diffing against
 * baselines in data/verify/goldens/ (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from '../lib/http.mjs';
import { diffPngs, inspectPngSanity } from '../lib/png_diff.mjs';

// Ignore top-left live daily immersion timer pill (increments as user watches)
const MASK_TOP_LEFT_TIMER = [{ x0: 0.0, y0: 0.0, x1: 0.055, y1: 0.09 }];
// Ignore top-left timer + bottom scrolling banner edge jitter on Arena
const MASK_ARENA = [
  { x0: 0.0, y0: 0.0, x1: 0.055, y1: 0.09 },
  { x0: 0.05, y0: 0.80, x1: 1.0, y1: 1.0 },
];
// Ignore live daily timer + dynamic Continue Watching rail (reorders as user watches episodes)
const MASK_ANIME = [
  { x0: 0.0, y0: 0.0, x1: 0.055, y1: 0.09 },
  { x0: 0.055, y0: 0.56, x1: 1.0, y1: 0.77 },
];
const MASK_MOBILE_ANIME = [
  { x0: 0.0, y0: 0.55, x1: 1.0, y1: 0.71 },
  { x0: 0.40, y0: 0.92, x1: 0.60, y1: 1.0 },
];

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
    name: 'anime_dark',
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
    ignoreRects: MASK_ANIME,
  },
  {
    name: 'profile_dark',
    title: 'Profile & Stats · Dark (1440×900)',
    w: 1440, h: 900, theme: 'dark', tab: 'profile', fold: 'stats',
    waitMs: 400,
    maxDiffPct: 3.0,
    colorTol: 16,
    ignoreRects: MASK_TOP_LEFT_TIMER,
  },
  {
    name: 'profile_washi',
    title: 'Profile & Stats · Washi Light (1440×900)',
    w: 1440, h: 900, theme: 'washi', tab: 'profile', fold: 'stats',
    waitMs: 400,
    maxDiffPct: 3.0,
    colorTol: 16,
    ignoreRects: MASK_TOP_LEFT_TIMER,
  },
  {
    name: 'dms_dark',
    title: 'Direct Messages · Dark (1440×900)',
    w: 1440, h: 900, theme: 'dark', tab: 'profile', fold: 'dms',
    waitMs: 350,
    maxDiffPct: 3.0,
    colorTol: 16,
    ignoreRects: MASK_TOP_LEFT_TIMER,
  },
  {
    name: 'mobile_anime',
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
    ignoreRects: MASK_MOBILE_ANIME,
  },
];

export async function runVisualSuite(ctx) {
  const { root, cdp, reporter, flags } = ctx;
  const updateGoldens = !!flags['update-goldens'];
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

    await cdp.screenshot(latestPath);

    const sanity = inspectPngSanity(latestPath);
    if (!sanity.ok) {
      reporter.check(`Visual [${s.name}] non-blank render`, false, `blank/corrupt PNG (${sanity.width}x${sanity.height}, contrast=${sanity.contrast})`);
      reporter.recordVisual({ name: s.name, title: s.title, status: 'fail', diffPct: 100, latestPath, goldenPath: fs.existsSync(goldenPath) ? goldenPath : null, diffPath: null, detail: 'Blank/corrupt render' });
      continue;
    }

    if (updateGoldens || !fs.existsSync(goldenPath)) {
      fs.copyFileSync(latestPath, goldenPath);
      const mode = updateGoldens ? 'baseline updated' : 'baseline initialized';
      reporter.check(`Visual [${s.name}] ${mode}`, true, `${sanity.width}x${sanity.height}, contrast=${sanity.contrast}`);
      reporter.recordVisual({ name: s.name, title: s.title, status: 'baseline', diffPct: 0, latestPath, goldenPath, diffPath: null, detail: mode });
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
