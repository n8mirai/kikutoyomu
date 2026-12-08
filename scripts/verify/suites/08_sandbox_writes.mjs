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

function resolveKikuBinary(root) {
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

async function startSandboxServer(binPath, dataDir, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, ['--no-open', '--port', '0', '--data-dir', dataDir, '--sandbox'], {
      cwd: dataDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, KIKU_ROOT: dataDir },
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

async function stopSandboxServer(child) {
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

export async function runSandboxWritesSuite(ctx) {
  const { root, reporter } = ctx;
  reporter.beginTier('sandbox', 'Sandboxed Ephemeral Write-Path, Corruption Recovery & Telemetry');

  const binPath = resolveKikuBinary(root);
  if (!binPath) {
    reporter.check('Sandbox binary available', false, 'No ./kiku or target/release/kiku binary found');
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
