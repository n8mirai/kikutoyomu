/**
 * Tier 6: Multi-Viewport Responsive & Dual-Theme (Dark + Washi Light) Layout Audit
 * Checks Desktop (1440x900), Tablet (768x1024), and Mobile (390x844) across core views.
 */
import { sleep } from '../lib/http.mjs';

const VIEWPORTS = [
  { name: 'desktop-1440', w: 1440, h: 900 },
  { name: 'tablet-768', w: 768, h: 1024 },
  { name: 'mobile-390', w: 390, h: 844 },
];

const MATRIX_VIEWS = [
  { id: 'anime', tab: 'anime', fold: null },
  { id: 'youtube', tab: 'yt', fold: null },
  { id: 'profile', tab: 'profile', fold: 'stats' },
  { id: 'dms', tab: 'profile', fold: 'dms' },
  { id: 'arena', tab: 'profile', fold: 'arena' },
];

export async function runResponsiveSuite(ctx) {
  const { cdp, reporter } = ctx;
  reporter.beginTier('responsive', 'Multi-Viewport (1440/768/390) & Dual-Theme Layout Audit');
  cdp.resetErrorLogs();

  for (const vp of VIEWPORTS) {
    await cdp.setViewport(vp.w, vp.h, 2);
    await sleep(180);
    const issues = [];
    for (const view of MATRIX_VIEWS) {
      await cdp.gotoView(view.tab, view.fold);
      const res = await cdp.eval(`(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const pane = document.querySelector('.view-pane:not([hidden])');
        const pr = pane ? pane.getBoundingClientRect() : { width: 0, height: 0 };
        return { overflow, paneW: Math.round(pr.width), paneH: Math.round(pr.height) };
      })()`);
      if (view.id === 'arena') {
        const layout = await cdp.eval(`(() => {
          const hero = document.getElementById('arena-hero').getBoundingClientRect();
          const cards = [...document.querySelectorAll('.arena-award-card')];
          const podium = [...document.querySelectorAll('.is-pillar-top .arena-3d-plaque')]
            .map(el => el.getBoundingClientRect()).filter(r => r.width).sort((a,b) => a.left - b.left);
          const nav = document.querySelector('nav').getBoundingClientRect();
          const bottom = nav.width > innerWidth * 0.8 ? nav.top : innerHeight;
          const count = Math.min(arena3d.pillarSlots.filter(s => s.visible).length, hero.width < 840 ? 3 : 5);
          return {
            plaques: count > 0 && podium.length === count && podium.every((r,i) =>
              r.left >= hero.left && r.right <= hero.right && (!i || r.left > podium[i-1].right)),
            awards: cards.length > 0 && cards.every(c => c.querySelector('.arena-award-winner')?.textContent.trim()
              && c.getBoundingClientRect().bottom <= bottom + 1),
            skyline: arena3d.sanctuary?.children.length === 2,
          };
        })()`);
        for (const [key, ok] of Object.entries(layout)) if (!ok) issues.push('arena: ' + key);
      }
      if (res.overflow > 2) issues.push(`${view.id}: +${res.overflow}px overflow`);
      if (res.paneW < 200 || res.paneH < 200) issues.push(`${view.id}: collapsed pane (${res.paneW}x${res.paneH})`);
    }
    reporter.check(
      `Viewport ${vp.name} (${vp.w}x${vp.h}): 0 overflow across ${MATRIX_VIEWS.length} views`,
      issues.length === 0,
      issues.length ? issues.join(' | ') : `all ${MATRIX_VIEWS.length} views crisp`,
    );

    // Mobile-specific bottom nav & Peer Orbit check
    if (vp.w <= 420) {
      await cdp.gotoView('anime');
      const mob = await cdp.eval(`(() => {
        const nav = document.querySelector('.rail, #nav-rail, nav');
        const acct = document.getElementById('b-acct');
        if (!nav || !acct) return { ok: false, err: 'missing nav or #b-acct' };
        const nr = nav.getBoundingClientRect();
        const ar = acct.getBoundingClientRect();
        const centerErr = Math.abs((ar.left + ar.width / 2) - (nr.left + nr.width / 2));
        return { ok: ar.width > 20 && nr.bottom >= window.innerHeight - 24, centerErr: Math.round(centerErr), navBottom: Math.round(nr.bottom) };
      })()`);
      reporter.check(
        `Mobile (${vp.w}px) bottom nav & account button visible`,
        mob.ok,
        `centerErr=${mob.centerErr ?? '?'}px, navBottom=${mob.navBottom ?? '?'}px`,
      );
    }
  }

  // Dual-theme (Washi Light Mode) check on desktop
  await cdp.setViewport(1440, 900, 2);
  await cdp.setTheme('washi');
  const washiIssues = [];
  for (const view of [
    { id: 'profile', tab: 'profile', fold: 'stats' },
    { id: 'arena', tab: 'profile', fold: 'arena' },
    { id: 'anime', tab: 'anime', fold: null },
  ]) {
    await cdp.gotoView(view.tab, view.fold);
    const chk = await cdp.eval(`(() => ({
      theme: document.documentElement.getAttribute('data-theme'),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    }))()`);
    if (chk.theme !== 'washi') washiIssues.push(`${view.id}: theme=${chk.theme}`);
    if (chk.overflow > 2) washiIssues.push(`${view.id}: +${chk.overflow}px overflow`);
  }
  await cdp.setTheme('dark');
  reporter.check(
    'Washi Light Theme renders cleanly across Profile, Arena & Anime (0 overflow)',
    washiIssues.length === 0,
    washiIssues.length ? washiIssues.join(' | ') : 'dark <-> washi switch clean',
  );

  reporter.check(
    'Zero JS exceptions across all viewports & themes',
    cdp.jsExceptions.length === 0,
    cdp.jsExceptions.length ? cdp.jsExceptions[0] : '0 exceptions',
  );

  reporter.endTier();
}
