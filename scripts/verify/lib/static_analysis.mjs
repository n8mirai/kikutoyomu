/**
 * Sango Deep Static Analysis Engine (`scripts/verify/lib/static_analysis.mjs`)
 * Pushes agent judgment into deterministic compiler & architectural checks:
 *   1. TypeScript (`tsc --noEmit`) fatal diagnostics across all 41k LOC of `src/ui/js/*.js`
 *   2. Zero-dep duplicate top-level declaration detector across concatenated JS partials
 *   3. CSS custom property (`var(--*)`) definition & reference integrity
 *   4. Zero-regression DOM `#id` contract (ratcheted against `scripts/verify/legacy_ids.json`)
 *   5. Sango architectural invariants promoted from `AGENTS.md` into executable code
 *   6. Rust `cargo clippy --all-targets` correctness & suspicious gate
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function listFilesByExt(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const walk = d => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && ent.name.endsWith(ext)) out.push(full);
    }
  };
  walk(dir);
  return out.sort();
}

export function stripCssCommentsAndStrings(src) {
  let out = '';
  let i = 0;
  let inStr = null;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (inStr) {
      if (c === '\\') { i += 2; continue; }
      if (c === inStr) inStr = null;
      i++; continue;
    }
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (c === '"' || c === "'") { inStr = c; i++; continue; }
    out += c; i++;
  }
  return out;
}

/**
 * 1. TypeScript (`tsc --noEmit`) Compiler Check over all `src/ui/js/*.js`
 * Hard-fails on fatal bug classes (syntax, undefined vars/typos, duplicate globals,
 * unreachable code, wrong arg count, impossible comparisons, switch fallthrough).
 */
export function runTscJsCheck(root) {
  const localTsc = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  const tscBin = fs.existsSync(localTsc) ? localTsc : 'tsc';
  const probe = spawnSync(tscBin, ['--version'], { cwd: root, encoding: 'utf8' });
  if (probe.status !== 0) {
    return { available: false, ok: true, fatal: [], advisoryCount: 0, version: 'unavailable' };
  }

  const res = spawnSync(tscBin, ['--noEmit', '--pretty', 'false'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const lines = `${res.stdout || ''}\n${res.stderr || ''}`.split('\n').filter(Boolean);
  const FATAL_RE = /error TS(1\d{3}|2300|2304|2367|2393|2451|2552|2554|2555|7027|7029):/;
  const fatal = [];
  let advisoryCount = 0;
  for (const line of lines) {
    if (FATAL_RE.test(line)) fatal.push(line.trim());
    else if (/error TS\d+:/.test(line)) advisoryCount++;
  }
  return {
    available: true,
    ok: fatal.length === 0,
    fatal,
    advisoryCount,
    version: (probe.stdout || '').trim(),
  };
}

/**
 * 2. Zero-Dependency Duplicate Top-Level `let`/`const`/`class`/`function` Detector
 * Works even without `node_modules/` installed!
 */
export function checkDuplicateTopLevelGlobals(root, jsFiles) {
  const seen = new Map();
  const collisions = [];
  for (const jf of jsFiles) {
    const rel = path.relative(root, jf);
    const lines = fs.readFileSync(jf, 'utf8').split('\n');
    let braceDepth = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (braceDepth === 0) {
        const m = line.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(|^(?:let|const|class)\s+([A-Za-z_$][\w$]*)\b/);
        if (m) {
          const name = m[1] || m[2];
          if (seen.has(name)) {
            collisions.push(`${name} (${seen.get(name)} & ${rel}:${i + 1})`);
          } else {
            seen.set(name, `${rel}:${i + 1}`);
          }
        }
      }
      // Lightweight brace balance tracker ignoring single-line comments & simple strings
      let inStr = null;
      for (let k = 0; k < line.length; k++) {
        const c = line[k], n = line[k + 1];
        if (inStr) {
          if (c === '\\') { k++; continue; }
          if (c === inStr) inStr = null;
          continue;
        }
        if (c === '/' && n === '/') break;
        if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
        if (c === '{') braceDepth++;
        else if (c === '}' && braceDepth > 0) braceDepth--;
      }
    }
  }
  return { ok: collisions.length === 0, count: seen.size, collisions };
}

/**
 * 3. CSS Custom Property (`var(--*)`) Integrity Check
 * Ensures every fallback-less `var(--foo)` in CSS is defined in CSS, body.html, or JS `setProperty`.
 */
export function checkCssCustomProperties(root, cssFiles, jsFiles, bodyHtml) {
  const defined = new Set();
  for (const cf of cssFiles) {
    const src = stripCssCommentsAndStrings(fs.readFileSync(cf, 'utf8'));
    for (const m of src.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) defined.add(m[1]);
  }
  for (const jf of jsFiles) {
    const src = fs.readFileSync(jf, 'utf8');
    for (const m of src.matchAll(/setProperty\(\s*['"](--[a-zA-Z0-9_-]+)['"]/g)) defined.add(m[1]);
    for (const m of src.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) defined.add(m[1]);
  }
  for (const m of bodyHtml.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) defined.add(m[1]);

  const undefinedRefs = new Map();
  for (const cf of cssFiles) {
    const rel = path.relative(root, cf);
    const src = stripCssCommentsAndStrings(fs.readFileSync(cf, 'utf8'));
    // Match var(--name) WITHOUT a fallback comma (variables with explicit fallbacks are safe by design)
    for (const m of src.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g)) {
      const name = m[1];
      if (!defined.has(name) && !undefinedRefs.has(name)) {
        undefinedRefs.set(name, rel);
      }
    }
  }
  return {
    ok: undefinedRefs.size === 0,
    definedCount: defined.size,
    undefinedRefs: [...undefinedRefs.entries()].map(([v, f]) => `${v} (${f})`),
  };
}

/**
 * 4. Strict Zero-Regression DOM `#id` Contract
 * Fails on ANY new orphaned `#id` lookup not in body.html/head.html/JS or scripts/verify/legacy_ids.json.
 */
export function checkDomIdContract(root, uiDir, jsFiles, updateLegacy = false) {
  const bodyHtml = fs.readFileSync(path.join(uiDir, 'body.html'), 'utf8');
  const headHtml = fs.readFileSync(path.join(uiDir, 'head.html'), 'utf8');
  const bodyIds = new Map();
  const dupIds = [];
  const bodyLines = bodyHtml.split('\n');
  for (let i = 0; i < bodyLines.length; i++) {
    const re = /(?:^|[\s<])id="([^"]+)"/g;
    let m;
    while ((m = re.exec(bodyLines[i])) !== null) {
      if (bodyIds.has(m[1])) dupIds.push(`#${m[1]} (L${bodyIds.get(m[1])},L${i + 1})`);
      else bodyIds.set(m[1], i + 1);
    }
  }

  const knownIds = new Set(bodyIds.keys());
  for (const m of headHtml.matchAll(/(?:^|[\s<])id="([^"]+)"/g)) knownIds.add(m[1]);
  const jsSources = jsFiles.map(f => ({ file: path.relative(root, f), src: fs.readFileSync(f, 'utf8') }));
  for (const { src } of jsSources) {
    for (const m of src.matchAll(/\bid\s*=\s*["'`]([a-zA-Z0-9_-]+)["'`]/g)) knownIds.add(m[1]);
    for (const m of src.matchAll(/\.id\s*=\s*['"]([a-zA-Z0-9_-]+)['"]/g)) knownIds.add(m[1]);
    for (const m of src.matchAll(/setAttribute\(\s*['"]id['"]\s*,\s*['"]([a-zA-Z0-9_-]+)['"]\s*\)/g)) knownIds.add(m[1]);
  }

  const unresolved = new Map();
  for (const { file, src } of jsSources) {
    const refRe = /(?:\$\(\s*['"]#([a-zA-Z][a-zA-Z0-9_-]*)['"]\s*\)|getElementById\(\s*['"]([a-zA-Z][a-zA-Z0-9_-]*)['"]\s*\))/g;
    let m;
    while ((m = refRe.exec(src)) !== null) {
      const id = m[1] || m[2];
      if (!knownIds.has(id) && !id.endsWith('-') && !id.startsWith('ag-')) {
        if (!unresolved.has(id)) unresolved.set(id, file);
      }
    }
  }

  const legacyPath = path.join(root, 'scripts', 'verify', 'legacy_ids.json');
  if (updateLegacy || !fs.existsSync(legacyPath)) {
    fs.mkdirSync(path.dirname(legacyPath), { recursive: true });
    fs.writeFileSync(legacyPath, JSON.stringify([...unresolved.keys()].sort(), null, 2) + '\n');
  }
  const legacySet = new Set(JSON.parse(fs.readFileSync(legacyPath, 'utf8')));
  const newBroken = [...unresolved.entries()]
    .filter(([id]) => !legacySet.has(id))
    .map(([id, f]) => `#${id} (${f})`);

  return {
    ok: dupIds.length === 0 && newBroken.length === 0,
    uniqueBodyIds: bodyIds.size,
    dupIds,
    newBroken,
    legacyCount: unresolved.size,
  };
}

/**
 * 5. Sango Domain Architecture Rules (promoted from AGENTS.md prose into deterministic code!)
 */
export function checkArchitectureRules(root) {
  const failures = [];

  // Rule A: Never set `maskMat.needsUpdate = true` in arena3d.js (drops clearcoat lights!)
  const arenaPath = path.join(root, 'src', 'ui', 'js', 'engines', 'arena3d.js');
  if (fs.existsSync(arenaPath)) {
    const arenaSrc = fs.readFileSync(arenaPath, 'utf8');
    if (/\bmaskMat\.needsUpdate\s*=\s*true\b/.test(arenaSrc)) {
      failures.push('arena-no-maskmat-needs-update: maskMat.needsUpdate = true found in engines/arena3d.js');
    }
    if (!arenaSrc.includes('mScale2')) {
      failures.push('arena-shaft-inverse-transpose: inverse-transpose shaft normal (mScale2) missing in engines/arena3d.js');
    }
  }

  // Rule B: Windows GNU pure-Rust compatibility in Cargo.toml (no C-build-script crates!)
  const cargoToml = fs.readFileSync(path.join(root, 'Cargo.toml'), 'utf8');
  for (const banned of ['openssl-sys', 'rusqlite', 'libsqlite3-sys', 'curl-sys']) {
    if (new RegExp(`^\\s*${banned}\\s*=`, 'm').test(cargoToml)) {
      failures.push(`windows-gnu-compat: C-linked crate "${banned}" in Cargo.toml breaks Windows GNU builds`);
    }
  }
  if (/^\s*zip\s*=/m.test(cargoToml) && !/zip\s*=\s*\{[^}]*default-features\s*=\s*false/.test(cargoToml)) {
    failures.push('windows-gnu-compat: `zip` crate must keep default-features = false (pure Rust)');
  }

  // Rule C: Known-Word Single Source of Truth enforced in /api/compare
  const arenaRs = fs.readFileSync(path.join(root, 'src', 'server', 'routes_arena.rs'), 'utf8');
  if (!arenaRs.includes('compare_known_spaces') || !arenaRs.includes('KnownWordEngine::new')) {
    failures.push('known-word-ssot: routes_arena.rs must use KnownWordEngine + compare_known_spaces');
  }

  // Rule D: Terse Chrome Law — prevent LLM tutorial prose drift in always-visible UI chrome & diagnostics
  // (Content, dictionary glosses, modals, tooltips, <details>, and explicit [data-verbose-ok] remain unrestricted.)
  const pipelineRs = fs.readFileSync(path.join(root, 'src', 'pipeline.rs'), 'utf8');
  if (/action_hint:\s*"[^"]+/.test(pipelineRs)) {
    failures.push('terse-chrome: non-empty action_hint tutorial prose found in src/pipeline.rs (keep diagnostics telegraphic)');
  }
  const chromeFiles = [
    path.join(root, 'src', 'ui', 'body.html'),
    path.join(root, 'src', 'ui', 'js', 'utilities', 'nav_engine.js'),
    path.join(root, 'src', 'ui', 'js', 'utilities', 'anki_reviewer.js'),
  ];
  const bannedChromeProse = [
    { name: 'cli-diag-hint-prose', re: /class="cli-diag-hint"/ },
    { name: 'tutorial-click-to-prose', re: /class="(?:seed-empty|s2a-decks-sub|s2a-sub|cli-diag-txt)"[^>]*>[^<]*(?:Click\s+\w+\s+to|Blindly retrying|Try Re-Match)/i },
  ];
  for (const cf of chromeFiles) {
    if (!fs.existsSync(cf)) continue;
    const src = fs.readFileSync(cf, 'utf8');
    for (const rule of bannedChromeProse) {
      if (rule.re.test(src) && !src.includes('data-verbose-ok')) {
        failures.push(`terse-chrome(${rule.name}): over-explaining chrome prose in ${path.relative(root, cf)}`);
      }
    }
  }

  // Rule E: Building-Stack Downward-Only Floor Direction (engines/ must NEVER call feature-layer modules!)
  const enginesDir = path.join(root, 'src', 'ui', 'js', 'engines');
  const forbiddenInEngines = [
    /\bjoinWatchParty\s*\(/,
    /\bleaveWatchParty\s*\(/,
    /\bstartWatchPartyLoop\s*\(/,
    /\bstartDmWordGame\s*\(/,
    /\bstartDmDrawGame\s*\(/,
    /\bstartDmPokerGame\s*\(/,
    /\bopenGameArena\s*\(/,
    /\bopenFeedbackModal\s*\(/,
    /\bopenOnboardingWizard\s*\(/,
  ];
  for (const ef of listFilesByExt(enginesDir, '.js')) {
    const src = fs.readFileSync(ef, 'utf8');
    for (const re of forbiddenInEngines) {
      if (re.test(src)) {
        failures.push(`floor-direction: Engine file ${path.relative(root, ef)} calls Feature-layer symbol matching ${re}`);
      }
    }
  }

  // Rule F: Self-Verifying Atlas Sync — 100% of disk files in src/, tools/, scripts/ must be mapped in chart_semantics.json (0 unmapped, 0 stale)
  const chartSemPath = path.join(root, 'scripts', 'chart_semantics.json');
  if (fs.existsSync(chartSemPath)) {
    const sem = JSON.parse(fs.readFileSync(chartSemPath, 'utf8'));
    const mapped = new Set();
    for (const node of [sem.factory, ...(sem.systems || [])]) {
      for (const item of [...(node?.uiFiles || []), ...(node?.rustFiles || [])]) {
        if (item?.file) mapped.add(item.file);
      }
    }
    const ignore = new Set(['src/ui/head.html', 'src/ui/tail.html']);
    const walkCode = (relDir, depth = 0, out = []) => {
      const abs = path.join(root, relDir);
      if (depth > 4 || !fs.existsSync(abs)) return out;
      for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
        if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'target') continue;
        const rel = path.join(relDir, ent.name).replace(/\\/g, '/');
        if (ent.isDirectory()) walkCode(rel, depth + 1, out);
        else if (/\.(rs|js|mjs|css|html|py)$/.test(ent.name)) out.push(rel);
      }
      return out;
    };
    const disk = [...walkCode('src'), ...walkCode('tools'), ...walkCode('scripts')];
    const unmapped = disk.filter(f => !mapped.has(f) && !ignore.has(f));
    const stale = [...mapped].filter(f => !fs.existsSync(path.join(root, f)));
    if (unmapped.length) failures.push(`atlas-sync: ${unmapped.length} unmapped file(s) missing from scripts/chart_semantics.json (${unmapped.slice(0, 5).join(', ')})`);
    if (stale.length) failures.push(`atlas-sync: ${stale.length} stale deleted file(s) still listed in scripts/chart_semantics.json (${stale.slice(0, 5).join(', ')})`);
  }

  // Rule G: Orbiting Peer Artifact Sweep Ratchet — never re-introduce retired nav orbit rings or SVG tether popovers
  const uiDir = path.join(root, 'src', 'ui');
  const bannedOrbitTokens = [
    'nav-party-node',
    'nav-peer-orbit-pop',
    'party-orbit-pop',
    'sango-orbit-tether',
    'placeUnifiedOrbit',
    'openNavPeerOrbit',
    'dm-orbit-stage',
  ];
  for (const ext of ['.html', '.css', '.js']) {
    for (const f of listFilesByExt(uiDir, ext)) {
      const src = fs.readFileSync(f, 'utf8');
      for (const tok of bannedOrbitTokens) {
        if (src.includes(tok)) {
          failures.push(`orbit-sweep: retired orbiting peer artifact "${tok}" found in ${path.relative(root, f)}`);
        }
      }
    }
  }

  // Rule H: Anki SentenceTranslation Eye Visibility Toggle Ratchet (all users, host + peer tunnel)
  const ankiSyncSrc = fs.readFileSync(path.join(root, 'src', 'ui', 'js', 'utilities', 'anki_sync.js'), 'utf8');
  const ankiRevSrc = fs.readFileSync(path.join(root, 'src', 'ui', 'js', 'utilities', 'anki_reviewer.js'), 'utf8');
  const tplVerMatch = ankiSyncSrc.match(/const\s+SANGO_ANKI_TEMPLATE_VER\s*=\s*(\d+)/);
  if (!tplVerMatch || Number(tplVerMatch[1]) < 5) {
    failures.push('anki-translation-eye-toggle: SANGO_ANKI_TEMPLATE_VER must be >= 5');
  }
  if (
    !ankiSyncSrc.includes('<details class="sg-trans-toggle">')
    || !ankiSyncSrc.includes('class="sg-trans-eye"')
    || !ankiSyncSrc.includes('sg-eye-off')
    || !ankiSyncSrc.includes('sg-eye-on')
    || !ankiSyncSrc.includes('<div class="sg-trans-body">{{SentenceTranslation}}</div>')
  ) {
    failures.push('anki-translation-eye-toggle: SANGO_ANKI_BACK must wrap {{SentenceTranslation}} inside <details class="sg-trans-toggle"> with eye-off/eye-on toggle');
  }
  if (!ankiRevSrc.includes('ankiUpgradeSangoModelIfNeeded')) {
    failures.push('anki-translation-eye-toggle: anki_reviewer.js must auto-upgrade Sango Mining template for peer tunnel users on connect');
  }

  // Rule I: RWKV Zero-Button Automatic UX Ratchet — no manual checkpoint/resume banners or duplicate per-deck RWKV buttons
  for (const banned of ['s2a-rwkv-bar', 's2a-deck-rwkv-btn', 'Build Checkpoint', 'data-s2a-rwkv-build', 'data-s2a-rwkv-resume']) {
    if (ankiRevSrc.includes(banned)) {
      failures.push(`rwkv-zero-button-ux: manual RWKV UI chrome "${banned}" must not appear in anki_reviewer.js`);
    }
  }

  // Rule J: Canonical UI Design System Integrity — 10_canonical_ui.css must load last, define canonical --sg-* tokens,
  // and prevent drift back to dead/typo selectors, duplicate .cs-def-pos-tag.mono, or inline-white Washi-broken stars
  const canonCssPath = path.join(uiDir, 'css', '10_canonical_ui.css');
  const manifestRaw = fs.readFileSync(path.join(uiDir, 'manifest.txt'), 'utf8');
  const manifestCss = manifestRaw.split('\n').map(l => l.trim()).filter(l => l.endsWith('.css'));
  if (!fs.existsSync(canonCssPath)) {
    failures.push('canonical-ui: missing src/ui/css/10_canonical_ui.css');
  } else {
    if (manifestCss[manifestCss.length - 1] !== 'css/10_canonical_ui.css') {
      failures.push(`canonical-ui: css/10_canonical_ui.css must be the LAST CSS file in manifest.txt (got ${manifestCss[manifestCss.length - 1]})`);
    }
    const canonSrc = fs.readFileSync(canonCssPath, 'utf8');
    const requiredTokens = [
      '--sg-orb-xs', '--sg-orb-sm', '--sg-orb-md', '--sg-orb-lg', '--sg-orb-xl',
      '--sg-rail-h', '--sg-scrub-h', '--sg-ctl-sm', '--sg-ctl-md', '--sg-ctl-lg',
      '--sg-in-sm', '--sg-in-md', '--sg-r-sm', '--sg-r-md', '--sg-r-lg', '--sg-r-pill',
      '--sg-unread', '--sg-hover-orb', '--sg-hover-btn', '--sg-star-empty',
    ];
    for (const tok of requiredTokens) {
      if (!canonSrc.includes(`${tok}:`)) {
        failures.push(`canonical-ui: missing required token ${tok} in 10_canonical_ui.css`);
      }
    }
    if (/246\s*,\s*241\s*,\s*232/i.test(canonSrc)) {
      failures.push('canonical-ui: legacy warm-beige rgba(246,241,232) leaked into 10_canonical_ui.css (Washi must be cool porcelain)');
    }
  }
  const subDictCss = fs.readFileSync(path.join(uiDir, 'css', '02_subtitles_dict.css'), 'utf8');
  const monoPosMatches = subDictCss.match(/\.cs-def-pos-tag\.mono\s*\{/g) || [];
  if (monoPosMatches.length > 1) {
    failures.push(`canonical-ui: duplicate .cs-def-pos-tag.mono definitions (${monoPosMatches.length}) in 02_subtitles_dict.css`);
  }
  const playerRespCss = fs.readFileSync(path.join(uiDir, 'css', '04_player_responsive.css'), 'utf8');
  for (const deadSel of ['.ad-ep-prog-fill', '.local-skip-btn']) {
    if (playerRespCss.includes(deadSel)) {
      failures.push(`canonical-ui: broken/dead selector "${deadSel}" found in 04_player_responsive.css`);
    }
  }
  const sangosCss = fs.readFileSync(path.join(uiDir, 'css', '09_sangos.css'), 'utf8');
  for (const deadSel of ['.anki-rev-stage', '.anki-rev-dock']) {
    if (sangosCss.includes(deadSel)) {
      failures.push(`canonical-ui: dead selector "${deadSel}" found in 09_sangos.css`);
    }
  }
  const dictStudioJs = fs.readFileSync(path.join(uiDir, 'js', 'utilities', 'dict_studio.js'), 'utf8');
  if (/color:rgba\(255,255,255,\.22\)[^>]*>★/.test(dictStudioJs)) {
    failures.push('canonical-ui: hardcoded white empty star in dict_studio.js breaks Washi (use var(--sg-star-empty))');
  }

  // Rule K: Fault-Line Custom Property Single-Source Ratchet — CSS must NEVER shadow --books-rail-w / --cs-rail-w /
  // --ef-triage-w / --dm-rail-w (use var(--..., fallback) so nav_engine.js drag updates always apply in every viewport!)
  for (const cf of listFilesByExt(path.join(uiDir, 'css'), '.css')) {
    const css = stripCssCommentsAndStrings(fs.readFileSync(cf, 'utf8'));
    for (const v of ['--books-rail-w', '--cs-rail-w', '--ef-triage-w', '--dm-rail-w']) {
      if (new RegExp(`${v}\\s*:`).test(css)) {
        failures.push(`fault-line-ratchet: ${path.relative(root, cf)} declares "${v}:" which shadows nav_engine.js inline resize width (use var(${v}, fallback) instead)`);
      }
    }
  }
  if (/@media\s*\(max-width:\s*980px\)\s*\{\s*\.app-v-splitter\s*\{\s*display:\s*none/i.test(subDictCss)) {
    failures.push('fault-line-ratchet: 02_subtitles_dict.css globally hides .app-v-splitter at <=980px (breaks Sangoland viewports)');
  }

  // Rule L: Forge Anti-Frosted-Text-Pill Ratchet (/sweep + /fix) — cubicles & X-ray headers must use
  // AI brand logos and crisp minimalist icons, NEVER colored frosted text-filled pills (.ef-prov-tag / .ef-wt-tag).
  const forgeCss = stripCssCommentsAndStrings(fs.readFileSync(path.join(uiDir, 'css', '08_engine_forge.css'), 'utf8'));
  const forgeJs = fs.readFileSync(path.join(uiDir, 'js', 'features', 'engine_forge.js'), 'utf8');
  for (const banned of ['ef-prov-tag', 'ef-wt-tag']) {
    if (forgeCss.includes(`.${banned}`) || forgeJs.includes(banned)) {
      failures.push(`forge-no-frosted-pills: "${banned}" frosted text pill detected in Forge (use AI brand logos + minimalist icons instead)`);
    }
  }

  return { ok: failures.length === 0, failures };
}

/**
 * 6. Rust `cargo clippy --all-targets` Correctness & Suspicious Gate
 */
export function runCargoClippyCheck(root) {
  const ver = spawnSync('cargo', ['clippy', '--version'], { cwd: root, encoding: 'utf8' });
  if (ver.status !== 0) {
    return { available: false, ok: true, output: 'clippy not installed' };
  }
  const t0 = Date.now();
  const res = spawnSync(
    'cargo',
    ['clippy', '--all-targets', '--quiet', '--', '-A', 'clippy::all', '-D', 'clippy::correctness', '-D', 'clippy::suspicious'],
    { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
  );
  const dt = ((Date.now() - t0) / 1000).toFixed(1);
  return {
    available: true,
    ok: res.status === 0,
    dt,
    output: `${res.stdout || ''}\n${res.stderr || ''}`.trim().slice(0, 800),
  };
}
