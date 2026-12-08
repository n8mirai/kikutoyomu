#!/usr/bin/env node
/**
 * sango2anki — Zero-dependency local AnkiConnect <-> Sango reverse tunnel bridge.
 *
 * Lets any Sango user rep their real Anki cards (with exact Anki styling, media,
 * FSRS/SM-2 intervals & AnkiWeb sync) from any browser or phone over HTTPS —
 * no port forwarding, no CORS headaches, strictly scoped to your personal token.
 *
 * Usage:
 *   node sango2anki.mjs --server https://sango.n8kako-mingo.workers.dev --token s2a_... [--anki http://127.0.0.1:8765]
 *
 * Or one-liner straight from your Sango server:
 *   curl -sS https://sango.n8kako-mingo.workers.dev/api/anki/tunnel/client.mjs | node - --server https://sango.n8kako-mingo.workers.dev --token s2a_...
 */
import os from 'node:os';

function parseArgs(argv) {
  const out = {
    server: process.env.SANGO_SERVER || 'http://127.0.0.1:41937',
    token: process.env.SANGO_ANKI_TOKEN || '',
    anki: process.env.ANKI_CONNECT_URL || 'http://127.0.0.1:8765',
    name: os.hostname() || 'desktop',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === '--server' || a === '-s') && argv[i + 1]) out.server = argv[++i];
    else if ((a === '--token' || a === '-t') && argv[i + 1]) out.token = argv[++i];
    else if ((a === '--anki' || a === '-a') && argv[i + 1]) out.anki = argv[++i];
    else if ((a === '--name' || a === '-n') && argv[i + 1]) out.name = argv[++i];
  }
  out.server = out.server.replace(/\/+$/, '');
  out.anki = out.anki.replace(/\/+$/, '');
  return out;
}

const cfg = parseArgs(process.argv.slice(2));
if (!cfg.token) {
  console.error('[sango2anki] Missing --token <s2a_...>. Generate your personal token in Sango -> Anki -> sango2anki Tunnel.');
  process.exit(1);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function callLocalAnki(action, params) {
  const res = await fetch(cfg.anki, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, version: 6, params: params ?? {} }),
    signal: AbortSignal.timeout(15000),
  });
  return await res.json();
}

async function probeAnki() {
  try {
    const r = await callLocalAnki('version', {});
    return r && r.result ? `v${r.result}` : null;
  } catch {
    return null;
  }
}

async function main() {
  console.log(`\x1b[36m[sango2anki]\x1b[0m Bridge starting (${cfg.name})`);
  console.log(`  Sango:       ${cfg.server}`);
  console.log(`  AnkiConnect: ${cfg.anki}`);
  const ver = await probeAnki();
  console.log(ver
    ? `  Local Anki:  \x1b[32mOnline (AnkiConnect ${ver})\x1b[0m`
    : `  Local Anki:  \x1b[33mNot detected yet — open Anki Desktop with AnkiConnect (code 2055492159)\x1b[0m`);

  let backoffMs = 1000;
  let announced = false;

  while (true) {
    try {
      const ankiVer = await probeAnki();
      const pollUrl = `${cfg.server}/api/anki/tunnel/poll?agent=${encodeURIComponent(cfg.name)}&ver=${encodeURIComponent(ankiVer || '')}`;
      const res = await fetch(pollUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(35000),
      });

      if (res.status === 401 || res.status === 403) {
        console.error('[sango2anki] Unauthorized — check or regenerate your token in Sango -> Anki -> sango2anki Tunnel.');
        await sleep(5000);
        continue;
      }
      if (!res.ok) {
        throw new Error(`Poll HTTP ${res.status}`);
      }
      if (!announced) {
        console.log(`\x1b[32m[sango2anki]\x1b[0m Tunnel connected! Open Sango -> Anki pill on any device to rep & sync.`);
        announced = true;
      }
      backoffMs = 1000;

      const job = await res.json();
      if (!job || !job.req_id || !job.action) {
        continue; // Keepalive timeout — immediately re-poll
      }

      const t0 = Date.now();
      let payload;
      try {
        payload = await callLocalAnki(job.action, job.params);
      } catch (err) {
        payload = { result: null, error: `Local AnkiConnect unreachable (${err?.message || err})` };
      }
      const ms = Date.now() - t0;
      if (job.action !== 'retrieveMediaFile' && job.action !== 'version') {
        console.log(`  -> ${job.action} (${ms}ms)${payload?.error ? ` [err: ${payload.error}]` : ''}`);
      }

      await fetch(`${cfg.server}/api/anki/tunnel/reply`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ req_id: job.req_id, response: payload }),
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      announced = false;
      console.error(`[sango2anki] Reconnecting in ${(backoffMs / 1000).toFixed(1)}s (${err?.message || err})`);
      await sleep(backoffMs);
      backoffMs = Math.min(12000, Math.round(backoffMs * 1.6));
    }
  }
}

main();
