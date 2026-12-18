#!/usr/bin/env node
/**
 * Zero-network Sango Forge Worker Spawner (`scripts/forge-spawn.mjs`)
 * Drops a request into `data/forge_spawn_queue/<id>.req.json` which `./kiku` processes
 * natively every 350ms, bypassing sandbox loopback proxy restrictions cleanly.
 *
 * Usage:
 *   node scripts/forge-spawn.mjs --provider gpt --model gpt-6.3-astra --effort medium --name media-opt --prompt "Audit media streaming..."
 *   node scripts/forge-spawn.mjs --action kill --name media-opt
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const queueDir = path.join(repoRoot, 'data', 'forge_spawn_queue');

const args = process.argv.slice(2);
const opts = {
  action: 'spawn',
  provider: 'gpt',
  model: 'gpt-6.3-astra',
  effort: 'medium',
  name: '',
  prompt: '',
  worktree: false,
  fast_mode: true,
};

for (let i = 0; i < args.length; i++) {
  const k = args[i];
  const next = () => (i + 1 < args.length ? args[++i] : '');
  if (k === '--action') opts.action = next();
  else if (k === '--provider') opts.provider = next();
  else if (k === '--model') opts.model = next();
  else if (k === '--effort') opts.effort = next();
  else if (k === '--name') opts.name = next();
  else if (k === '--prompt') opts.prompt = next();
  else if (k === '--worktree') opts.worktree = true;
  else if (k === '--no-fast') opts.fast_mode = false;
}

if (opts.action === 'spawn' && !opts.prompt.trim()) {
  console.error(JSON.stringify({ ok: false, error: 'Missing --prompt for spawn' }));
  process.exit(1);
}

fs.mkdirSync(queueDir, { recursive: true });
const reqId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
const reqPath = path.join(queueDir, `${reqId}.req.json`);
const tmpPath = path.join(queueDir, `${reqId}.req.tmp`);
const resPath = path.join(queueDir, `${reqId}.res.json`);

fs.writeFileSync(tmpPath, JSON.stringify(opts, null, 2));
fs.renameSync(tmpPath, reqPath);

const deadline = Date.now() + 6000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

while (Date.now() < deadline) {
  if (fs.existsSync(resPath)) {
    const raw = fs.readFileSync(resPath, 'utf8');
    try { fs.unlinkSync(resPath); } catch (_) {}
    console.log(raw.trim());
    try {
      const parsed = JSON.parse(raw);
      process.exit(parsed.ok ? 0 : 1);
    } catch (_) {
      process.exit(0);
    }
  }
  await sleep(120);
}

try { fs.unlinkSync(reqPath); } catch (_) {}
console.error(JSON.stringify({ ok: false, error: 'Timed out waiting for Sango ./kiku Forge queue watcher (is ./kiku running?)' }));
process.exit(1);
