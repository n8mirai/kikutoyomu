/**
 * Tier 1: Static Hygiene, Security Scan & Rust Release Test Gate
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function listExt(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith(ext)).sort().map(f => path.join(dir, f));
}

function stripCssCommentsAndStrings(src) {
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

export async function runStaticSuite(ctx) {
  const { root, reporter, flags } = ctx;
  const uiDir = path.join(root, 'src', 'ui');
  reporter.beginTier('static', 'Static Guardrails, Security Hygiene & Rust Unit Tests');

  // 1. Manifest <-> Disk 1:1 registration
  const manifestPath = path.join(uiDir, 'manifest.txt');
  const manifestLines = fs.readFileSync(manifestPath, 'utf8')
    .split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const manifestSet = new Set(manifestLines);
  const missingInDisk = manifestLines.filter(rel => !fs.existsSync(path.join(uiDir, rel)));
  const cssFiles = listExt(path.join(uiDir, 'css'), '.css');
  const jsFiles = listExt(path.join(uiDir, 'js'), '.js');
  const unregistered = [...cssFiles, ...jsFiles]
    .map(f => path.relative(uiDir, f).replace(/\\/g, '/'))
    .filter(rel => !manifestSet.has(rel));

  reporter.check(
    'UI manifest.txt <-> disk 1:1 sync',
    missingInDisk.length === 0 && unregistered.length === 0,
    missingInDisk.length || unregistered.length
      ? `missing=${missingInDisk.join(',')} unregistered=${unregistered.join(',')}`
      : `${cssFiles.length} CSS + ${jsFiles.length} JS registered`,
  );

  // 2. JS syntax validation (`node --check`), zero literal `</script>`, zero top-level ES import/export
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
  // Also syntax-check all tooling .mjs files under scripts/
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

  // 3. CSS brace balance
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

  // 4. Zero duplicate HTML IDs in body.html
  const bodyLines = fs.readFileSync(path.join(uiDir, 'body.html'), 'utf8').split('\n');
  const seenIds = new Map();
  const dupIds = [];
  for (let i = 0; i < bodyLines.length; i++) {
    const re = /(?:^|[\s<])id="([^"]+)"/g;
    let m;
    while ((m = re.exec(bodyLines[i])) !== null) {
      if (seenIds.has(m[1])) dupIds.push(`#${m[1]} (L${seenIds.get(m[1])},L${i + 1})`);
      else seenIds.set(m[1], i + 1);
    }
  }
  reporter.check(
    'Zero duplicate id="..." in src/ui/body.html',
    dupIds.length === 0,
    dupIds.length ? dupIds.slice(0, 5).join(', ') : `${seenIds.size} unique IDs`,
  );

  // 5. Public repo secret-hygiene guardrail
  const gitignore = fs.existsSync(path.join(root, '.gitignore'))
    ? fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
    : '';
  const mustIgnore = ['data/secrets.json', 'data/session_secret.key', 'data/verify/'];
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
      else if (/\.(rs|js|mjs|css|html|toml|json|md)$/.test(ent.name)) {
        const txt = fs.readFileSync(full, 'utf8');
        for (const sp of secretPatterns) {
          if (sp.re.test(txt)) leaked.push(`${path.relative(root, full)} (${sp.name})`);
        }
      }
    }
  };
  scanDir(path.join(root, 'src'));
  scanDir(path.join(root, 'scripts'));
  reporter.check(
    'Public repo secret hygiene & .gitignore rules',
    missingIgnore.length === 0 && leaked.length === 0,
    missingIgnore.length || leaked.length
      ? `unignored=${missingIgnore.join(',')} leaks=${leaked.join(',')}`
      : '0 secrets detected, sensitive paths gitignored',
  );

  // 6. Embedded binary assets present
  const requiredAssets = ['assets/oni_mask.bin', 'assets/moon_lro.jpg', 'assets/vendor/three.module.min.js'];
  const missingAssets = requiredAssets.filter(a => !fs.existsSync(path.join(root, a)));
  reporter.check(
    'Required static & 3D assets present on disk',
    missingAssets.length === 0,
    missingAssets.length ? `missing: ${missingAssets.join(', ')}` : `${requiredAssets.length} assets verified`,
  );

  // 7. Rust unit test suite (`cargo test --release`)
  if (flags['skip-rust']) {
    reporter.skip('Rust release unit tests (`cargo test --release`)', 'skipped via --skip-rust');
  } else {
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
