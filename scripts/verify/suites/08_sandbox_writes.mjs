/**
 * Tier 8 — Sandboxed Ephemeral Server Write-Path & Recovery E2E Suite
 *
 * Spawns an isolated `./kiku --no-open --port 0 --data-dir <tmp> --sandbox` instance
 * with ZERO risk to live user profiles or media, and verifies:
 *   1. Ephemeral port-0 boot & sandbox isolation
 *   2. Vocab CRUD (`PUT /api/vocab`) pairwise disjointness, `vocab_rev` bump & `.bak` creation
 *   3. Profile JSON corruption self-healing (corrupt `profile.json` -> restart -> 100% `.bak` recovery)
 *   4. Multi-account registration, `X-Sango-Account` isolation & `/api/compare` exact disjoint sets
 *   5. Anki Card CRUD (`POST /api/cards` -> `GET /api/cards` -> `DELETE /api/cards/{id}`)
 *   6. DM send, O(1) `?if_ver=` short-circuit & delete (`POST /api/dms/send`, `GET /api/dms`, `DELETE /api/dms/{id}`)
 *   7. Runtime observability (`POST /api/telemetry/error` dedupe + `GET /api/debug/telemetry` latency stats)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { httpRaw, sleep } from '../lib/http.mjs';

// --sandbox-release tests a fresh cargo build before replacing the live binary.
export function resolveKikuBinary(root, releaseOnly) {
  if (releaseOnly) {
    const bin = path.join(root, 'target', 'release', process.platform === 'win32' ? 'kiku.exe' : 'kiku');
    return fs.existsSync(bin) ? bin : null;
  }
  const candidates = [
    path.join(root, 'kiku'),
    path.join(root, 'target', 'release', 'kiku'),
    path.join(root, 'kiku.exe'),
    path.join(root, 'target', 'release', 'kiku.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export async function startSandboxServer(binPath, dataDir, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, ['--no-open', '--port', '0', '--data-dir', dataDir, '--sandbox'], {
      cwd: dataDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, KIKU_ROOT: dataDir, SANGO_DEV_UI: '0' },
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill('SIGKILL'); } catch {}
        reject(new Error(`Sandbox server boot timeout (${timeoutMs}ms). stdout=${stdoutBuf} stderr=${stderrBuf}`));
      }
    }, timeoutMs);

    child.stdout.on('data', chunk => {
      stdoutBuf += chunk.toString('utf8');
      const m = stdoutBuf.match(/URL:\s+(http:\/\/127\.0\.0\.1:\d+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, url: m[1] });
      }
    });
    child.stderr.on('data', chunk => {
      stderrBuf += chunk.toString('utf8');
    });
    child.on('exit', code => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Sandbox server exited early (code=${code}). stdout=${stdoutBuf} stderr=${stderrBuf}`));
      }
    });
  });
}

export async function stopSandboxServer(child) {
  if (!child || child.exitCode !== null) return;
  await new Promise(resolve => {
    const t = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(t);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch {
      clearTimeout(t);
      resolve();
    }
  });
}

// Test the actual compiled HTML and every referenced resource. Counting just
// the shell would hide regressions moved into an external JS or CSS file.
async function checkReleaseAssets(base, reporter) {
  const shell = await httpRaw(base + '/profile');
  const paths = [...new Set(Array.from(shell.text.matchAll(/"(\/ui\/[a-z]+-[a-f0-9]{64}\.(?:js|css))"/g), m => m[1]))];
  reporter.check('Release page references app, style and deferred Arena bundles',
    paths.length === 3 && paths.some(p => p.startsWith('/ui/arena-')) && shell.text.includes('data-arena-src=') &&
    !shell.text.includes('function loadArenaData(') && shell.headers['cache-control'] === 'no-cache');
  let boot = 0, deferred = 0;
  for (const url of ['/profile', ...paths, '/vendor/three.module.min.js']) {
    const r = await httpRaw(base + url);
    const [head, identity, hit] = await Promise.all([
      httpRaw(base + url, { method: 'HEAD' }),
      httpRaw(base + url, { headers: { 'Accept-Encoding': 'gzip;q=0, identity' } }),
      httpRaw(base + url, { headers: { 'If-None-Match': r.headers.etag || 'missing' } }),
    ]);
    const immutable = url.startsWith('/ui/');
    const type = url.endsWith('.js') ? 'application/javascript' : url.endsWith('.css') ? 'text/css' : 'text/html';
    reporter.check('HTTP parity ' + url.split('-')[0],
      r.status === 200 && r.enc === 'gzip' && r.headers['content-type']?.startsWith(type) &&
      head.status === 200 && head.wireBytes === 0 && Number(head.headers['content-length']) === r.wireBytes &&
      identity.enc === 'none' && identity.rawBuf.equals(r.rawBuf) &&
      hit.status === 304 && hit.wireBytes === 0 && hit.headers.etag === r.headers.etag &&
      hit.headers.vary === 'Accept-Encoding' && (!immutable || hit.headers['cache-control']?.includes('immutable')),
      'gzip=' + r.wireBytes + 'B, identity=' + identity.wireBytes + 'B, revalidate=' + hit.status);
    if (url.startsWith('/ui/arena-')) deferred = r.wireBytes;
    else if (url !== '/vendor/three.module.min.js') boot += r.wireBytes;
  }
  const stale = await httpRaw(base + '/ui/arena-' + '0'.repeat(64) + '.js');
  reporter.check('Unknown release hash cannot receive a newer script',
    stale.status === 404 && stale.headers['cache-control'] === 'no-store');
  reporter.check('First load and full UI gzip budgets', boot < 650 * 1024 && deferred > 0 && boot + deferred < 750 * 1024,
    'first=' + boot + 'B, deferred=' + deferred + 'B');
}

async function checkCardDurability(base, tmpRoot, reporter) {
  // Simultaneous mines, blocked saves, recovery and an unreadable deck.
  const deckFile = path.join(tmpRoot, 'data', 'cards', 'default', 'cards.json');
  const mine = i => httpRaw(base + '/api/cards', {
    method: 'POST', headers: { 'X-Mingo-Account': 'default' },
    body: { source_kind: 'manual', sentence: '猫を見る。' + i, target_word: '猫', explicit_target: true, include_translation: false },
  });
  const mines = await Promise.all(Array.from({ length: 8 }, (_, i) => mine(i)));
  const ids = new Set(mines.map(r => r.json?.card?.id || r.json?.id));
  const persisted = JSON.parse(fs.readFileSync(deckFile));
  reporter.check('Concurrent card creation keeps every acknowledged ID',
    mines.every(r => r.status === 200) && ids.size === 8 && !ids.has(undefined) &&
    persisted.length === 8 && [...ids].every(id => persisted.some(card => card.id === id)),
    'unique=' + ids.size + ', on disk=' + persisted.length);
  const fetchDeck = encoding => httpRaw(base + '/api/cards', {
    headers: { 'X-Mingo-Account': 'default', 'Accept-Encoding': encoding },
  });
  const compressed = await fetchDeck('gzip');
  const [repeat, identity] = await Promise.all([fetchDeck('gzip'), fetchDeck('identity')]);
  reporter.check('Cached card responses agree across gzip and identity',
    [compressed, repeat, identity].every(r => r.status === 200 && r.rawBuf.equals(compressed.rawBuf)) &&
      compressed.enc === 'gzip' && repeat.enc === 'gzip' && identity.enc === 'none' &&
      compressed.json?.total === 8 && compressed.json.cards.every(c => ids.has(c.id)));
  const saved = fs.readFileSync(deckFile);
  const temp = deckFile + '.tmp';
  fs.mkdirSync(temp);
  try {
    const failed = await mine(9);
    const cardUrl = base + '/api/cards/' + persisted[0].id;
    const headers = { 'X-Mingo-Account': 'default' };
    const edit = await httpRaw(cardUrl, { method: 'PUT', headers, body: { sentence: '変更' } });
    const sync = await httpRaw(base + '/api/anki/sync-vocab', {
      method: 'POST', headers, body: { sync_v: 2, cards: [{ word: '猫', interval: 45, reps: 9 }] },
    });
    const remove = await httpRaw(cardUrl, { method: 'DELETE', headers });
    const list = await httpRaw(base + '/api/cards', { headers: { 'X-Mingo-Account': 'default' } });
    reporter.check('Blocked card writes fail without changing disk or cache',
      [failed, edit, sync, remove].every(r => r.status === 500) && fs.readFileSync(deckFile).equals(saved) &&
      list.json?.cards?.length === 8 && list.json.cards.every(c => ids.has(c.id)),
      `POST=${failed.status}, PUT=${edit.status}, Anki=${sync.status}, DELETE=${remove.status}`);
  } finally {
    fs.rmdirSync(temp);
  }
  fs.writeFileSync(deckFile, '{damaged');
  const backup = JSON.parse(fs.readFileSync(deckFile + '.bak'));
  const recovered = await mine(10);
  const restored = JSON.parse(fs.readFileSync(deckFile));
  const fresh = await fetchDeck('gzip');
  reporter.check('A recovered deck replaces previously cached cards',
    fresh.status === 200 && fresh.json?.cards?.length === restored.length &&
      fresh.json.cards.every((card, i) => card.id === restored[i].id) &&
      !fresh.rawBuf.equals(compressed.rawBuf));
  reporter.check('Recovery preserves every card in the last valid backup',
    recovered.status === 200 && backup.length === 7 && restored.length === 8 &&
    backup.every(card => restored.some(c => c.id === card.id)));
  fs.writeFileSync(deckFile, '{damaged');
  fs.writeFileSync(deckFile + '.bak', '{damaged');
  const unreadable = await httpRaw(base + '/api/cards', { headers: { 'X-Mingo-Account': 'default' } });
  const corrupt = await mine(11);
  reporter.check('Two damaged deck copies cannot be overwritten as an empty deck',
    unreadable.status === 500 && corrupt.status === 500 && fs.readFileSync(deckFile, 'utf8') === '{damaged');
}

export async function runSandboxWritesSuite(ctx) {
  const { root, reporter } = ctx;
  reporter.beginTier('sandbox', 'Sandboxed Ephemeral Write-Path, Corruption Recovery & Telemetry');

  const binPath = resolveKikuBinary(root, ctx.flags?.['sandbox-release']);
  if (!binPath) {
    reporter.check('Sandbox binary available', false, 'Missing sandbox binary. Run cargo build --release.');
    reporter.endTier();
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-sandbox-'));
  let proc = null;

  try {
    // 1. Cold boot ephemeral sandbox server on OS-assigned port 0
    const tBoot = performance.now();
    proc = await startSandboxServer(binPath, tmpRoot);
    const bootMs = Math.round(performance.now() - tBoot);
    let base = proc.url;

    const initState = await httpRaw(`${base}/api/state`);
    reporter.check(
      'Ephemeral sandbox boots on --port 0',
      initState.status === 200 && initState.json?.vocab != null,
      `${base} in ${bootMs}ms (tmp=${path.basename(tmpRoot)})`,
    );

    if (ctx.flags?.['sandbox-release']) await checkReleaseAssets(base, reporter);

    // 2. Vocab CRUD & strict pairwise disjointness + vocab_rev monotonicity
    const rev0 = Number(initState.json?.vocab_rev || 0);
    const v1 = await httpRaw(`${base}/api/vocab`, { method: 'PUT', body: { word: '猫', status: 'known' } });
    const v2 = await httpRaw(`${base}/api/vocab`, { method: 'PUT', body: { word: '犬', status: 'learning' } });
    const v3 = await httpRaw(`${base}/api/vocab`, { method: 'PUT', body: { word: '犬', status: 'known' } }); // move learning -> known
    const v4 = await httpRaw(`${base}/api/vocab`, { method: 'PUT', body: { word: '鳥', status: 'priority' } });
    const v5 = await httpRaw(`${base}/api/vocab`, { method: 'PUT', body: { word: '蛙', status: 'ignore' } });
    const afterVocab = await httpRaw(`${base}/api/state`);
    const vb = afterVocab.json?.vocab || {};
    const known = new Set(vb.known || []);
    const learning = new Set(vb.learning || []);
    const priority = new Set(vb.priority || []);
    const ignored = new Set(vb.ignored || []);
    const rev1 = Number(afterVocab.json?.vocab_rev || 0);
    const allSetsOk =
      v1.status === 200 && v2.status === 200 && v3.status === 200 && v4.status === 200 && v5.status === 200 &&
      known.has('猫') && known.has('犬') && known.size === 2 &&
      !learning.has('犬') && learning.size === 0 &&
      priority.has('鳥') && priority.size === 1 &&
      ignored.has('蛙') && ignored.size === 1 &&
      rev1 > rev0;
    reporter.check(
      'Vocab CRUD enforces disjoint sets & monotonic vocab_rev',
      allSetsOk,
      `known=${known.size}, learning=${learning.size}, priority=${priority.size}, ignored=${ignored.size}, rev ${rev0}->${rev1}`,
    );

    // Do one more write so profile.json.bak definitely contains all 4 words ('猫','犬','鳥','蛙')
    await httpRaw(`${base}/api/vocab`, { method: 'PUT', body: { word: '魚', status: 'known' } });
    const profPath = path.join(tmpRoot, 'profile', 'profile.json');
    const bakPath = path.join(tmpRoot, 'profile', 'profile.json.bak');
    reporter.check(
      'Atomic profile.json & rolling .bak written on disk',
      fs.existsSync(profPath) && fs.existsSync(bakPath),
      `profile.json=${fs.existsSync(profPath) ? fs.statSync(profPath).size : 0}B, .bak=${fs.existsSync(bakPath) ? fs.statSync(bakPath).size : 0}B`,
    );

    // A blocked temporary file must never cause a direct overwrite or a false success.
    const beforeFailure = await httpRaw(`${base}/api/state`);
    const original = fs.readFileSync(profPath);
    const mirrorPath = path.join(tmpRoot, 'data', 'vocab.json');
    const mirror = fs.readFileSync(mirrorPath);
    const validBackup = fs.readFileSync(bakPath);
    const blocked = profPath + '.tmp';
    fs.mkdirSync(blocked);
    try {
      for (const [route, method, body] of [
        ['vocab', 'PUT', { word: '鯨', status: 'known' }],
        ['vocab/import', 'POST', { text: '鯨', status: 'known' }],
      ]) {
        const failed = await httpRaw(`${base}/api/${route}`, { method, body });
        const state = await httpRaw(`${base}/api/state`);
        reporter.check(
          `${method} /api/${route} rejects failed persistence without changing state`,
          failed.status === 500 && state.status === 200 &&
          state.json.vocab_rev === beforeFailure.json.vocab_rev &&
          JSON.stringify(state.json.vocab) === JSON.stringify(beforeFailure.json.vocab) &&
          original.equals(fs.readFileSync(profPath)) && validBackup.equals(fs.readFileSync(bakPath)) &&
          mirror.equals(fs.readFileSync(mirrorPath)),
          `HTTP ${failed.status}, rev ${beforeFailure.json.vocab_rev}->${state.json?.vocab_rev}`,
        );
      }
    } finally {
      fs.rmdirSync(blocked);
    }

    // 3. Corruption self-healing: corrupt profile.json, restart sandbox, verify .bak recovery!
    await stopSandboxServer(proc.child);
    proc = null;
    fs.writeFileSync(profPath, '{"corrupt_truncated": [1, 2, ', 'utf8');
    proc = await startSandboxServer(binPath, tmpRoot);
    base = proc.url;
    const recovered = await httpRaw(`${base}/api/state`);
    const recKnown = new Set(recovered.json?.vocab?.known || []);
    const recPriority = new Set(recovered.json?.vocab?.priority || []);
    const recIgnored = new Set(recovered.json?.vocab?.ignored || []);
    reporter.check(
      'Corrupted profile.json self-heals from profile.json.bak',
      recovered.status === 200 && recKnown.has('猫') && recKnown.has('犬') && recPriority.has('鳥') && recIgnored.has('蛙'),
      `recovered known=[${[...recKnown].join(',')}], priority=[${[...recPriority].join(',')}], ignored=[${[...recIgnored].join(',')}]`,
    );

    reporter.check('Recovery preserves the last valid backup', validBackup.equals(fs.readFileSync(bakPath)));
    const retry = await httpRaw(`${base}/api/vocab`, { method: 'PUT', body: { word: '鯨', status: 'learning' } });
    reporter.check('Retry persists after recovery', retry.status === 200 &&
      JSON.parse(fs.readFileSync(profPath, 'utf8')).vocab.learning.includes('鯨'));

    const imported = await httpRaw(`${base}/api/vocab/import`, {
      method: 'POST', body: { text: '森', status: 'learning' },
    });
    reporter.check('Import persists after recovery', imported.status === 200 &&
      imported.json?.vocab_rev > retry.json?.vocab_rev &&
      JSON.parse(fs.readFileSync(profPath, 'utf8')).vocab.learning.includes('森'));

    // 4. Multi-account registration, HMAC cookie + X-Mingo-Account isolation & /api/compare exact disjointness
    const regRes = await httpRaw(`${base}/api/accounts/register`, {
      method: 'POST',
      body: { display_name: 'Sango Bot', username: 'sangobot', pin: '1234' },
    });
    const botId = regRes.json?.active_account?.id || regRes.json?.account?.id || regRes.json?.id || '';
    const setCookies = regRes.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookies) ? setCookies[0] : String(setCookies || '');
    const botCookie = rawCookie.split(';')[0] || '';
    reporter.check(
      'POST /api/accounts/register creates isolated peer account + HMAC session cookie',
      regRes.status === 200 && botId.startsWith('u-sangobot-') && botCookie.includes('='),
      `account_id=${botId || 'missing'}, cookie=${botCookie ? 'issued' : 'missing'}`,
    );

    if (botId) {
      // Write vocab strictly as sangobot via HMAC Cookie; read default via X-Mingo-Account: default
      const botHeaders = { Cookie: botCookie };
      const defHeaders = { 'X-Mingo-Account': 'default' };
      await httpRaw(`${base}/api/vocab`, { method: 'PUT', headers: botHeaders, body: { word: '猫', status: 'known' } });
      await httpRaw(`${base}/api/vocab`, { method: 'PUT', headers: botHeaders, body: { word: '海', status: 'known' } });

      const defState = await httpRaw(`${base}/api/state`, { headers: defHeaders });
      const botState = await httpRaw(`${base}/api/state`, { headers: botHeaders });
      const defKnown = new Set(defState.json?.vocab?.known || []);
      const botKnown = new Set(botState.json?.vocab?.known || []);
      reporter.check(
        'HMAC session cookie & X-Mingo-Account isolate vocab writes across accounts',
        !defKnown.has('海') && defKnown.has('犬') && botKnown.has('海') && botKnown.has('猫') && !botKnown.has('犬'),
        `default_known=${defKnown.size}, bot_known=${botKnown.size}`,
      );

      const [pubBot, pubDefault, pubMissing] = await Promise.all(
        [botId, 'default', 'no-such-user'].map(id => httpRaw(
          `${base}/api/profile/public?id=${encodeURIComponent(id)}`, { headers: defHeaders })),
      );
      reporter.check(
        'Public profile snapshots retain per-account vocabulary and sorted word order',
        pubBot.status === 200 && pubBot.json?.account?.id === botId &&
        pubDefault.status === 200 && pubDefault.json?.account?.id === 'default' &&
        JSON.stringify(pubBot.json.known_words) === JSON.stringify([...botKnown].sort()) &&
        JSON.stringify(pubDefault.json.known_words) === JSON.stringify([...defKnown].sort()) &&
        pubMissing.status === 404,
      );
      const cmpRes = await httpRaw(`${base}/api/compare?target=${encodeURIComponent(botId)}`, {
        headers: defHeaders,
      });
      const ov = cmpRes.json?.overlap || {};
      const sharedN = Number(ov.shared_known_count ?? -1);
      const onlyMeN = Number(ov.only_me_count ?? -1);
      const onlyThemN = Number(ov.only_them_count ?? -1);
      reporter.check(
        'GET /api/compare computes exact disjoint shared/only_me/only_them',
        cmpRes.status === 200 && sharedN === 1 && onlyMeN === 1 && onlyThemN === 1,
        `shared=${sharedN}, only_me=${onlyMeN}, only_them=${onlyThemN}`,
      );
    }

    // 5. Anki Card CRUD (POST -> GET -> DELETE -> GET)
    const createCard = await httpRaw(`${base}/api/cards`, {
      method: 'POST',
      headers: { 'X-Mingo-Account': 'default' },
      body: {
        source_kind: 'manual',
        source_title: 'Sandbox Smoke',
        sentence: '猫が海を見る。',
        target_word: '猫',
        explicit_target: true,
        contextual_meaning: 'cat',
      },
    });
    const cardId = createCard.json?.card?.id || createCard.json?.id || '';
    const listCards1 = await httpRaw(`${base}/api/cards`, { headers: { 'X-Mingo-Account': 'default' } });
    const cards1 = Array.isArray(listCards1.json?.cards) ? listCards1.json.cards : [];
    const hasCreated = !!cardId && cards1.some(c => c.id === cardId);
    let delCardOk = false;
    if (cardId) {
      const delRes = await httpRaw(`${base}/api/cards/${encodeURIComponent(cardId)}`, {
        method: 'DELETE',
        headers: { 'X-Mingo-Account': 'default' },
      });
      const listCards2 = await httpRaw(`${base}/api/cards`, { headers: { 'X-Mingo-Account': 'default' } });
      const cards2 = Array.isArray(listCards2.json?.cards) ? listCards2.json.cards : [];
      delCardOk = delRes.status === 200 && !cards2.some(c => c.id === cardId);
    }
    reporter.check(
      'Anki Card CRUD (POST /api/cards -> GET -> DELETE)',
      createCard.status === 200 && hasCreated && delCardOk,
      `card_id=${cardId || 'none'}, listed=${hasCreated}, deleted=${delCardOk}`,
    );

    if (ctx.flags?.['sandbox-release']) await checkCardDurability(base, tmpRoot, reporter);

    // 6. DM send, O(1) ?if_ver= short-circuit, and delete
    if (botId) {
      const sendRes = await httpRaw(`${base}/api/dms/send`, {
        method: 'POST',
        headers: { 'X-Mingo-Account': 'default' },
        body: { to_account: botId, text: 'サンドボックステストDM' },
      });
      const sentMsgId = sendRes.json?.messages?.[0]?.id || sendRes.json?.message?.id || '';
      const dmFull = await httpRaw(`${base}/api/dms`, { headers: { 'X-Mingo-Account': 'default' } });
      const dmVer = Number(dmFull.json?.ver || 0);
      const dmHit = await httpRaw(`${base}/api/dms?if_ver=${dmVer}`, { headers: { 'X-Mingo-Account': 'default' } });
      const dmMiss = await httpRaw(`${base}/api/dms?if_ver=0`, { headers: { 'X-Mingo-Account': 'default' } });
      let dmDelOk = false;
      if (sentMsgId) {
        const dmDel = await httpRaw(`${base}/api/dms/${encodeURIComponent(sentMsgId)}`, {
          method: 'DELETE',
          headers: { 'X-Mingo-Account': 'default' },
        });
        dmDelOk = dmDel.status === 200;
      }
      reporter.check(
        'DM send, O(1) ?if_ver= short-circuit & delete',
        sendRes.status === 200 && !!sentMsgId && dmVer > 0 && dmHit.json?.unchanged === true && dmMiss.json?.unchanged !== true && dmDelOk,
        `msg=${sentMsgId || 'none'}, ver=${dmVer}, if_ver_hit=${dmHit.json?.unchanged}, deleted=${dmDelOk}`,
      );
    }

    // 7. Runtime Observability: client error beacon dedupe + per-route latency stats
    const beaconPayload = {
      kind: 'error',
      message: 'sandbox_probe_exception',
      source: '08_sandbox_writes.mjs',
      line: 42,
      col: 7,
      stack: 'Error: sandbox_probe_exception\n  at test:42:7',
      tab: 'arena',
      url: '/profile',
    };
    const b1 = await httpRaw(`${base}/api/telemetry/error`, { method: 'POST', body: beaconPayload });
    const b2 = await httpRaw(`${base}/api/telemetry/error`, { method: 'POST', body: beaconPayload });
    await sleep(10);
    const tel = await httpRaw(`${base}/api/debug/telemetry`);
    const tj = tel.json || {};
    const probeErr = (tj.client_errors || []).find(e => e.message === 'sandbox_probe_exception');
    const hasRoutes = tj.routes && tj.routes['GET /api/state'] && tj.routes['PUT /api/vocab'];
    reporter.check(
      'Runtime telemetry captures deduped JS errors & route p50/p95 latencies',
      b1.status === 200 && b2.status === 200 && tel.status === 200 &&
        tj.sandbox_mode === true && probeErr?.count === 2 && Number(tj.total_requests) >= 10 &&
        Boolean(hasRoutes && Number.isFinite(tj.routes['GET /api/state'].p50_ms)),
      `total_req=${tj.total_requests}, err_count=${probeErr?.count ?? 0}, state_p50=${tj.routes?.['GET /api/state']?.p50_ms ?? 'n/a'}ms`,
    );
  } catch (err) {
    reporter.check('Sandbox write-path runner completed without crash', false, err?.message || String(err));
  } finally {
    if (proc?.child) await stopSandboxServer(proc.child);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }

  reporter.endTier();
}
