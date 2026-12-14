/**
 * Tier 1: Deep Static Analysis, Architecture Rules, Security Hygiene, Clippy & Rust Test Gate
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { pct, formatPct, scoreAlignment } from '../../sango-golden-eval.mjs';
import path from 'node:path';
import {
  checkArchitectureRules,
  checkCssCustomProperties,
  checkDomIdContract,
  checkDuplicateTopLevelGlobals,
  listFilesByExt,
  runCargoClippyCheck,
  runTscJsCheck,
  stripCssCommentsAndStrings,
} from '../lib/static_analysis.mjs';

export async function runStaticSuite(ctx) {
  const { root, reporter, flags } = ctx;
  const uiDir = path.join(root, 'src', 'ui');
  reporter.beginTier('static', 'Static Analysis (tsc, CSS vars, DOM IDs, Arch Rules, Clippy & Rust Tests)');

  reporter.check(
    'Golden eval distinguishes empty, zero and perfect scores',
    pct(0, 0) === null && formatPct(pct(0, 0)) === 'N/A' &&
      formatPct(pct(0, 1)) === '0%' && pct(2, 3) === 66.67 && pct(1, 1) === 100,
  );
  const token = { start: 0, end: 2, surface: 'はし', lemma: '箸', reading: 'はし' };
  const mismatch = scoreAlignment([{ ...token, lemma: '橋' }], token);
  const inflected = scoreAlignment([{ start: 0, end: 5, lemma: '食べる' }], { start: 0, end: 3, lemma: '食べる' });
  reporter.check(
    'Golden eval separates exact spans from lemmas and accepts absorbed auxiliaries',
    mismatch.spanMatch && !mismatch.lemmaMatch && inflected.spanMatch && inflected.lemmaMatch,
  );

  // 1. Manifest <-> Disk 1:1 registration
  const manifestPath = path.join(uiDir, 'manifest.txt');
  const manifestLines = fs.readFileSync(manifestPath, 'utf8')
    .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const manifestSet = new Set(manifestLines);
  const missingInDisk = manifestLines.filter(rel => !fs.existsSync(path.join(uiDir, rel)));
  const cssFiles = listFilesByExt(path.join(uiDir, 'css'), '.css');
  const jsFiles = listFilesByExt(path.join(uiDir, 'js'), '.js');
  const unregistered = [...cssFiles, ...jsFiles]
    .map(f => path.relative(uiDir, f).replace(/\\/g, '/'))
    .filter(rel => !manifestSet.has(rel));

  reporter.check(
    'UI manifest.txt <-> disk 1:1 sync',
    manifestSet.size === manifestLines.length && missingInDisk.length === 0 && unregistered.length === 0,
    missingInDisk.length || unregistered.length
      ? `missing=${missingInDisk.join(',')} unregistered=${unregistered.join(',')}`
      : `${cssFiles.length} CSS + ${jsFiles.length} JS registered`,
  );

  // Exercise the generator itself. Recursive scans must not double-count server modules.
  const map = spawnSync(process.execPath, ['scripts/sango-cli.mjs', 'map'], { cwd: root, encoding: 'utf8' });
  const rust = [...(map.stdout || '').matchAll(/^- `(src\/[^\`]+\.rs)`/gm)].map(m => m[1]);
  const scripts = [...(map.stdout || '').matchAll(/`([^/`]+\.js)` \(\d+\)/g)].map(m => m[1]);
  const expected = manifestLines.filter(f => f.endsWith('.js')).map(f => path.basename(f));
  reporter.check('Feature map lists unique Rust modules and follows the UI manifest',
    map.status === 0 && rust.length > 0 && new Set(rust).size === rust.length && scripts.join() === expected.join(),
    rust.length + ' top modules, ' + scripts.length + ' scripts');

  // 2. JS syntax (`node --check`), zero literal `</script>`, zero top-level ES import/export
  const jsIssues = [];
  for (const jf of jsFiles) {
    const rel = path.relative(root, jf);
    const src = fs.readFileSync(jf, 'utf8');
    if (/<\/script/i.test(src)) jsIssues.push(`${rel}: forbidden literal </script>`);
    if (/^\s*(?:import\s+(?!\()|export\s+(?:default|const|let|var|function|class|\{))/m.test(src)) {
      jsIssues.push(`${rel}: forbidden top-level ES import/export in inline bundle`);
    }
    const syn = spawnSync(process.execPath, ['--check', jf], { encoding: 'utf8' });
    if (syn.status !== 0) {
      jsIssues.push(`${rel}: syntax error — ${(syn.stderr || syn.stdout || '').trim().split('\n')[0]}`);
    }
  }
  const scriptFiles = [];
  const walkMjs = dir => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walkMjs(full);
      else if (ent.name.endsWith('.mjs')) scriptFiles.push(full);
    }
  };
  walkMjs(path.join(root, 'scripts'));
  for (const sf of scriptFiles) {
    const syn = spawnSync(process.execPath, ['--check', sf], { encoding: 'utf8' });
    if (syn.status !== 0) {
      jsIssues.push(`${path.relative(root, sf)}: syntax error — ${(syn.stderr || '').trim().split('\n')[0]}`);
    }
  }
  reporter.check(
    'JS syntax & inline-bundle safety (UI + scripts)',
    jsIssues.length === 0,
    jsIssues.length ? jsIssues.slice(0, 3).join(' | ') : `${jsFiles.length} UI JS + ${scriptFiles.length} CLI scripts clean`,
  );

  // 3. Zero duplicate top-level globals across concatenated JS partials
  const dupGlobals = checkDuplicateTopLevelGlobals(root, jsFiles);
  reporter.check(
    'Zero duplicate top-level JS declarations across concatenated partials',
    dupGlobals.ok,
    dupGlobals.ok ? `${dupGlobals.count} top-level symbols unique` : dupGlobals.collisions.slice(0, 3).join(' | '),
  );

  // 4. TypeScript (`tsc --noEmit`) compiler-grade static check over all 41k LOC of UI JS
  const tscRes = runTscJsCheck(root);
  if (!tscRes.available) {
    reporter.warn('TypeScript JS static check (`tsc --noEmit`)', 'tsc not installed — run `npm install` to enable full AST/symbol checking');
  } else {
    reporter.check(
      `TypeScript JS static check (${tscRes.version}) — 0 undefined vars, typos, duplicate globals, unreachable code`,
      tscRes.ok,
      tscRes.ok
        ? `0 fatal errors (${tscRes.advisoryCount} soft DOM-narrowing advisories)`
        : tscRes.fatal.slice(0, 3).join(' | '),
    );
  }

  // 5. CSS brace balance + CSS custom property (`var(--*)`) integrity
  const cssIssues = [];
  for (const cf of cssFiles) {
    const rel = path.relative(root, cf);
    const stripped = stripCssCommentsAndStrings(fs.readFileSync(cf, 'utf8'));
    let depth = 0;
    for (let i = 0; i < stripped.length; i++) {
      if (stripped[i] === '{') depth++;
      else if (stripped[i] === '}') {
        depth--;
        if (depth < 0) { cssIssues.push(`${rel}: extra '}'`); break; }
      }
    }
    if (depth > 0) cssIssues.push(`${rel}: ${depth} unclosed '{'`);
  }
  reporter.check(
    'CSS brace balance across all stylesheets',
    cssIssues.length === 0,
    cssIssues.length ? cssIssues.join('; ') : `${cssFiles.length} stylesheets balanced`,
  );

  const bodyHtml = fs.readFileSync(path.join(uiDir, 'body.html'), 'utf8');
  const cssVars = checkCssCustomProperties(root, cssFiles, jsFiles, bodyHtml);
  reporter.check(
    'CSS custom properties (`var(--*)` without fallback all defined)',
    cssVars.ok,
    cssVars.ok
      ? `${cssVars.definedCount} tokens defined, 0 undefined refs`
      : `undefined: ${cssVars.undefinedRefs.slice(0, 6).join(', ')}`,
  );

  // 6. Strict zero-regression DOM `#id` contract
  const domIds = checkDomIdContract(root, uiDir, jsFiles, !!flags['update-legacy-ids']);
  reporter.check(
    'DOM #id contract: 0 duplicate body IDs & 0 new orphaned JS #id lookups',
    domIds.ok,
    domIds.ok
      ? `${domIds.uniqueBodyIds} unique body IDs (${domIds.legacyCount} tracked legacy optional IDs)`
      : `dups=[${domIds.dupIds.join(',')}] newOrphans=[${domIds.newBroken.slice(0, 5).join(', ')}]`,
  );

  // 7. Sango Domain Architecture Rules (promoted from AGENTS.md into deterministic checks)
  const arch = checkArchitectureRules(root);
  reporter.check(
    'Sango architecture guardrails (Arena PBR/normals, Windows GNU pure-Rust, Known-Word SSoT)',
    arch.ok,
    arch.ok ? 'all architectural invariants enforced' : arch.failures.join(' | '),
  );

  // 8. Public repo secret-hygiene guardrail
  const gitignore = fs.existsSync(path.join(root, '.gitignore'))
    ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
    : '';
  const mustIgnore = ['data/secrets.json', 'data/session_secret.key', 'data/verify/', 'data/eval/*.jsonl', 'data/vocab.json*.tmp', 'start-sango-tunnel.sh', 'node_modules/'];
  const missingIgnore = mustIgnore.filter(entry => !gitignore.includes(entry));
  const secretPatterns = [
    { name: 'Google API key', re: /AIza[0-9A-Za-z_-]{35}/ },
    { name: 'OpenAI/Anthropic key', re: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{32,}\b/ },
    { name: 'GitHub PAT', re: /\bghp_[A-Za-z0-9]{30,}\b/ },
    { name: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  ];
  const leaked = [];
  const scanDir = dir => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) scanDir(full);
      else if (/\.(rs|js|mjs|css|html|toml|json|md|yml|yaml)$/.test(ent.name)) {
        const txt = fs.readFileSync(full, 'utf8');
        for (const sp of secretPatterns) {
          if (sp.re.test(txt)) leaked.push(`${path.relative(root, full)} (${sp.name})`);
        }
      }
    }
  };
  scanDir(path.join(root, 'src'));
  scanDir(path.join(root, 'scripts'));
  scanDir(path.join(root, '.github'));
  reporter.check(
    'Public repo secret hygiene & .gitignore rules',
    missingIgnore.length === 0 && leaked.length === 0,
    missingIgnore.length || leaked.length
      ? `unignored=${missingIgnore.join(',')} leaks=${leaked.join(',')}`
      : '0 secrets detected, sensitive paths gitignored',
  );

  // 9. Embedded binary assets present
  const requiredAssets = ['assets/oni_mask.bin', 'assets/moon_lro.jpg', 'assets/vendor/three.module.min.js'];
  const missingAssets = requiredAssets.filter(a => !fs.existsSync(path.join(root, a)));
  reporter.check(
    'Required static & 3D assets present on disk',
    missingAssets.length === 0,
    missingAssets.length ? `missing: ${missingAssets.join(', ')}` : `${requiredAssets.length} assets verified`,
  );

  // 10. Rust `cargo clippy` correctness & suspicious gate + release unit tests
  if (flags['skip-rust']) {
    reporter.skip('Rust clippy & release unit tests', 'skipped via --skip-rust');
  } else {
    const clip = runCargoClippyCheck(root);
    if (!clip.available) {
      reporter.warn('Rust clippy gate', 'clippy not installed (run `rustup component add clippy`)');
    } else {
      reporter.check(
        'Rust `cargo clippy --all-targets` (correctness & suspicious = deny)',
        clip.ok,
        clip.ok ? `0 errors (${clip.dt}s)` : clip.output.split('\n').slice(0, 3).join(' | '),
      );
    }

    const t0 = Date.now();
    const res = spawnSync('cargo', ['test', '--release', '--quiet'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    });
    const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
    const m = combined.match(/test result:\s+(\w+)\.\s+(\d+)\s+passed;\s+(\d+)\s+failed/);
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    const warnings = (combined.match(/^warning:/gm) || []).length;
    reporter.check(
      'Rust release unit tests (`cargo test --release`)',
      res.status === 0 && !!m && Number(m[3]) === 0,
      m ? `${m[2]} passed, ${m[3]} failed (${dt}s)` : `exit=${res.status} (${dt}s)`,
    );
    if (warnings > 0) {
      reporter.warn('Rust compiler warnings detected', `${warnings} warning(s) during cargo test`);
    }
  }

  reporter.endTier();
}
