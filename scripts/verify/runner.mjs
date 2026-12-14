#!/usr/bin/env node
/**
 * Sango Unified Verification Suite Runner (`scripts/verify/runner.mjs`)
 * Zero external npm dependencies.
 *
 * Tiers:
 *   static      — Manifest/JS/CSS/HTML lint, tsc --noEmit, CSS var(--*), DOM #id ratchet, Arch rules, clippy, Rust tests + proptest
 *   api         — Backend contracts, linguistic/mono truth, Flex SSoT, Arena Mon-Sun clamp, YT pool, Tunnel
 *   perf        — Warm latency SLAs, 6x concurrent dict burst, gzip wire-size budgets & trend log
 *   sandbox     — Ephemeral `--port 0 --data-dir <tmp> --sandbox` write-path E2E (vocab CRUD, .bak recovery, multi-acct, cards, DMs, telemetry)
 *   ui          — Live Chrome E2E flows (chrome drift, Anime filters, Subs+Dict+Nested lookup, YT, Engine, Nathan Dev icon)
 *   arena3d     — WebGL2 Arena, SangoWorldEngine, Mt. Fuji locked composition, GPU FPS, off-tab suspend, week scrubber, comet hover
 *   responsive  — 1440 / 768 / 390 multi-viewport & Dark/Washi dual-theme overflow & layout audit
 *   ux          — UI/UX aesthetic restraint, pill-density cap, invisible intelligence, 4-viewport overlap, Shift+Hover parity & Dark/Washi/corner contrast
 *   visual      — Deterministic golden screenshot capture + pure-JS perceptual pixel diffing
 *
 * Usage:
 *   node scripts/verify/runner.mjs [--quick] [--tier=static,api,perf] [--skip-rust]
 *                                  [--update-goldens] [--tunnel=off] [--url=http://127.0.0.1:41937] [--json]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChromeDriver } from './lib/cdp.mjs';
import { VerifyReporter } from './lib/http.mjs';
import { runStaticSuite } from './suites/01_static.mjs';
import { runApiContractsSuite } from './suites/02_api_contracts.mjs';
import { runPerfBudgetsSuite } from './suites/03_perf_budgets.mjs';
import { runUiFlowsSuite } from './suites/04_ui_flows.mjs';
import { runArena3dSuite } from './suites/05_arena3d.mjs';
import { runResponsiveSuite } from './suites/06_responsive.mjs';
import { runVisualSuite } from './suites/07_visual.mjs';
import { runSandboxWritesSuite, resolveKikuBinary, startSandboxServer, stopSandboxServer } from './suites/08_sandbox_writes.mjs';
import { runUxAestheticSuite } from './suites/09_ux_aesthetic.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..', '..');

const ALL_TIERS = ['static', 'api', 'perf', 'sandbox', 'ui', 'arena3d', 'responsive', 'ux', 'visual'];
const QUICK_TIERS = ['static', 'api', 'perf', 'sandbox', 'ui', 'arena3d', 'ux'];
const BROWSER_TIERS = new Set(['ui', 'arena3d', 'responsive', 'ux', 'visual']);

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const eq = a.indexOf('=');
    if (eq > 0) {
      flags[a.slice(2, eq)] = a.slice(eq + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      flags[a.slice(2)] = argv[++i];
    } else {
      flags[a.slice(2)] = true;
    }
  }
  return flags;
}

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderHtmlReport(report, outDir) {
  const { totals, tiers, checks, perfMetrics, visuals, meta } = report;
  const relImg = abs => abs ? path.relative(outDir, abs).replace(/\\/g, '/') : '';
  const overallOk = totals.fail === 0;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Sango Verification Report · ${overallOk ? 'PASS' : 'FAIL'}</title>
<style>
  :root { --bg: #0b0d14; --card: #131724; --line: #23293d; --text: #e6ebf5; --muted: #8b95b0; --ok: #34d399; --fail: #fb7185; --warn: #fbbf24; --accent: #60a5fa; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px 32px 60px; font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Inter", sans-serif; background: var(--bg); color: var(--text); }
  .wrap { max-width: 1320px; margin: 0 auto; }
  .hero { display: flex; justify-content: space-between; align-items: center; gap: 18px; padding: 20px 24px; border-radius: 16px; background: var(--card); border: 1px solid var(--line); margin-bottom: 22px; }
  .badge { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 999px; font-weight: 700; letter-spacing: .04em; font-size: 13px; }
  .badge.ok { background: rgba(52,211,153,.14); color: var(--ok); border: 1px solid rgba(52,211,153,.35); }
  .badge.fail { background: rgba(251,113,133,.14); color: var(--fail); border: 1px solid rgba(251,113,133,.35); }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .sub { color: var(--muted); font-size: 13px; }
  .tiers { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 12px; margin-bottom: 24px; }
  .tcard { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 14px 16px; }
  .tcard.fail { border-color: rgba(251,113,133,.5); }
  .tcard-id { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
  .tcard-num { font-size: 20px; font-weight: 700; margin: 4px 0 2px; }
  .tcard-num .ok { color: var(--ok); } .tcard-num .fail { color: var(--fail); }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 18px 22px; margin-bottom: 20px; }
  h2 { margin: 0 0 14px; font-size: 16px; letter-spacing: .02em; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid rgba(255,255,255,.06); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
  .pill.pass { background: rgba(52,211,153,.15); color: var(--ok); }
  .pill.fail { background: rgba(251,113,133,.18); color: var(--fail); }
  .pill.warn { background: rgba(251,191,36,.16); color: var(--warn); }
  .pill.skip { background: rgba(139,149,176,.16); color: var(--muted); }
  .bar-wrap { width: 120px; height: 8px; border-radius: 999px; background: rgba(255,255,255,.08); overflow: hidden; }
  .bar { height: 100%; border-radius: 999px; background: var(--ok); }
  .bar.over { background: var(--fail); }
  .vgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 16px; }
  .vcard { border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: #0f1320; }
  .vcard.fail { border-color: rgba(251,113,133,.6); }
  .vhead { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--line); font-weight: 600; font-size: 13px; }
  .vimgs { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 6px; padding: 8px; }
  .vimgs figure { margin: 0; }
  .vimgs figcaption { font-size: 11px; color: var(--muted); margin-bottom: 4px; }
  .vimgs img { width: 100%; height: auto; border-radius: 6px; border: 1px solid rgba(255,255,255,.08); display: block; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #cbd5e1; }
</style>
</head>
<body>
<div class="wrap">
  <div class="hero">
    <div>
      <h1>Sango (珊瑚) Verification Report</h1>
      <div class="sub">${escHtml(meta.timestamp)} · Target <code>${escHtml(meta.baseUrl)}</code> · Total ${(totals.durationMs / 1000).toFixed(2)}s</div>
    </div>
    <div class="badge ${overallOk ? 'ok' : 'fail'}">${overallOk ? '✓ ALL GATES GREEN' : `✕ ${totals.fail} FAILURE(S)`} · ${totals.pass}/${totals.total} PASS</div>
  </div>

  ${meta.candidate ? '<p class="sub">Local release build for browser UI and sandbox writes. API contracts and latency use the running server. Synthetic messages and visual fixtures are enabled.</p>' : ''}
  <div class="tiers">
    ${tiers.map(t => `
      <div class="tcard ${t.fail > 0 ? 'fail' : ''}">
        <div class="tcard-id">${escHtml(t.id)}</div>
        <div class="tcard-num"><span class="ok">${t.pass}</span> / ${t.pass + t.fail}${t.fail ? ` <span class="fail">(${t.fail} fail)</span>` : ''}</div>
        <div class="sub">${((t.finishedAt - t.startedAt) / 1000).toFixed(2)}s${t.warn ? ` · ${t.warn} warn` : ''}</div>
      </div>
    `).join('')}
  </div>

  ${perfMetrics.length ? `
  <section>
    <h2>Performance &amp; Gzip Wire-Size Budgets</h2>
    <table>
      <thead><tr><th>Metric</th><th>Median</th><th>p95</th><th>Budget</th><th>Usage</th><th>Wire Size</th><th>Encoding</th></tr></thead>
      <tbody>
        ${perfMetrics.map(m => {
          const pct = Math.min(100, Math.round((m.medMs / Math.max(1, m.budgetMs)) * 100));
          return `<tr>
            <td><code>${escHtml(m.name)}</code></td>
            <td><strong>${m.medMs} ms</strong></td>
            <td>${m.p95Ms} ms</td>
            <td>&le; ${m.budgetMs} ms</td>
            <td><div class="bar-wrap"><div class="bar ${m.ok ? '' : 'over'}" style="width:${pct}%"></div></div></td>
            <td>${m.wireKB ? `${m.wireKB} KB (raw ${m.rawKB} KB)` : '—'}</td>
            <td><code>${escHtml(m.enc)}</code></td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  </section>` : ''}

  ${visuals.length ? `
  <section>
    <h2>Visual Golden Screenshots &amp; Pixel Diff</h2>
    <div class="vgrid">
      ${visuals.map(v => `
        <div class="vcard ${v.status === 'fail' ? 'fail' : ''}">
          <div class="vhead">
            <span>${escHtml(v.title)}</span>
            <span class="pill ${v.status === 'fail' ? 'fail' : 'pass'}">${escHtml(v.detail)}</span>
          </div>
          <div class="vimgs">
            ${v.latestPath ? `<figure><figcaption>Current</figcaption><a href="${escHtml(relImg(v.latestPath))}"><img src="${escHtml(relImg(v.latestPath))}" loading="lazy"></a></figure>` : ''}
            ${v.diffPath ? `<figure><figcaption>Pixel Diff</figcaption><a href="${escHtml(relImg(v.diffPath))}"><img src="${escHtml(relImg(v.diffPath))}" loading="lazy"></a></figure>` : ''}
          </div>
        </div>
      `).join('')}
    </div>
  </section>` : ''}

  <section>
    <h2>All Verification Checks (${checks.length})</h2>
    <table>
      <thead><tr><th>Status</th><th>Tier</th><th>Check</th><th>Details</th></tr></thead>
      <tbody>
        ${checks.map(c => `<tr>
          <td><span class="pill ${escHtml(c.status)}">${escHtml(c.status)}</span></td>
          <td><code>${escHtml(c.tier)}</code></td>
          <td>${escHtml(c.name)}</td>
          <td class="sub"><code>${escHtml(c.detail)}</code></td>
        </tr>`).join('')}
      </tbody>
    </table>
  </section>
</div>
</body>
</html>`;
}

export async function runVerificationSuite(rawArgs = process.argv.slice(2)) {
  const flags = parseFlags(rawArgs);
  const baseUrl = String(flags.url || 'http://127.0.0.1:41937').replace(/\/$/, '');
  if (flags.candidate) {
    if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(baseUrl)) {
      throw new Error('--candidate requires a local API on a loopback port');
    }
    flags['sandbox-release'] = true;
  }
  const tunnelUrl = flags.candidate || flags.tunnel === 'off'
    ? null
    : String(flags.tunnel || 'https://sango.n8kako-mingo.workers.dev').replace(/\/$/, '');

  let selected = ALL_TIERS;
  if (flags.tier) {
    selected = String(flags.tier).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const bad = selected.filter(t => !ALL_TIERS.includes(t));
    if (bad.length) {
      console.error(`Unknown verification tier(s): ${bad.join(', ')}. Valid: ${ALL_TIERS.join(', ')}`);
      return false;
    }
  } else if (flags.quick) {
    selected = QUICK_TIERS;
    if (flags['skip-rust'] === undefined) flags['skip-rust'] = true;
  }

  const reporter = new VerifyReporter({ quiet: !!flags.json });
  const needsBrowser = selected.some(t => BROWSER_TIERS.has(t));
  let cdp = null, candidate = null, candidateDir = null;

  if (!flags.json) {
    console.log(`\x1b[1mSango Verification Suite\x1b[0m · tiers=[${selected.join(', ')}] · target=${baseUrl}`);
  }

  const ctx = { root: ROOT, baseUrl, tunnelUrl, reporter, flags, cdp: null };

  try {
    if (selected.includes('static')) await runStaticSuite(ctx);
    if (selected.includes('api')) await runApiContractsSuite(ctx);
    if (selected.includes('perf')) await runPerfBudgetsSuite(ctx);
    if (selected.includes('sandbox')) await runSandboxWritesSuite(ctx);

    if (needsBrowser) {
      // Use release HTML and scripts alongside the running local catalog.
      // No second copy of the account database, no tunnel and no binary swap.
      if (flags.candidate) {
        const bin = resolveKikuBinary(ROOT, true);
        if (!bin) throw new Error('Build the candidate with cargo build --release first');
        candidateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-candidate-'));
        candidate = await startSandboxServer(bin, candidateDir);
      }
      cdp = new ChromeDriver({ baseUrl, candidateUrl: candidate?.url });
      await cdp.launch(1440, 900, 2);
      ctx.cdp = cdp;
      // If UI flows tier wasn't selected, still boot the app once onto /profile for Arena/Responsive/Visual tiers
      if (!selected.includes('ui')) {
        await cdp.navigate('/profile', 'nathan');
      }
      if (selected.includes('ui')) await runUiFlowsSuite(ctx);
      if (selected.includes('arena3d')) await runArena3dSuite(ctx);
      if (selected.includes('responsive')) await runResponsiveSuite(ctx);
      if (selected.includes('ux')) await runUxAestheticSuite(ctx);
      if (selected.includes('visual')) await runVisualSuite(ctx);
    }
  } finally {
    try {
      if (cdp) await cdp.close();
    } finally {
      if (candidate) await stopSandboxServer(candidate.child);
      if (candidateDir) fs.rmSync(candidateDir, { recursive: true, force: true });
    }
  }

  const totals = reporter.totals();
  const reportDir = path.join(ROOT, 'data', 'verify');
  fs.mkdirSync(reportDir, { recursive: true });
  const reportObj = {
    meta: {
      timestamp: new Date().toISOString(),
      candidate: !!flags.candidate,
      baseUrl,
      tunnelUrl,
      tiers: selected,
    },
    totals,
    tiers: reporter.tiers,
    perfMetrics: reporter.perfMetrics,
    visuals: reporter.visuals,
    checks: reporter.checks,
  };
  const jsonPath = path.join(reportDir, 'report.json');
  const htmlPath = path.join(reportDir, 'report.html');
  fs.writeFileSync(jsonPath, JSON.stringify(reportObj, null, 2));
  fs.writeFileSync(htmlPath, renderHtmlReport(reportObj, reportDir));

  if (flags.json) {
    console.log(JSON.stringify(reportObj, null, 2));
  } else {
    const ok = totals.fail === 0;
    const bannerColor = ok ? '\x1b[32m' : '\x1b[31m';
    console.log(`\n${bannerColor}\x1b[1m══════════════════════════════════════════════════════════════════`);
    console.log(`  SANGO VERIFY ${ok ? 'PASSED ✓' : 'FAILED ✕'} — ${totals.pass} pass, ${totals.fail} fail${totals.warn ? `, ${totals.warn} warn` : ''}${totals.skip ? `, ${totals.skip} skip` : ''} in ${(totals.durationMs / 1000).toFixed(2)}s`);
    console.log(`  Report: ${htmlPath}`);
    console.log(`══════════════════════════════════════════════════════════════════\x1b[0m\n`);
  }

  return totals.fail === 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runVerificationSuite(process.argv.slice(2))
    .then(ok => process.exit(ok ? 0 : 1))
    .catch(err => {
      console.error(err);
      process.exit(1);
    });
}
