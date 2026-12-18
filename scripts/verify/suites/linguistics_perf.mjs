// node scripts/verify/suites/linguistics_perf.mjs /path/to/baseline/kiku /path/to/candidate/kiku
// Requires the same local dictionary fixtures used by the linguistic Rust tests.
// Both instances run in disposable sandboxes. Compare complete JSON, including rank order.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { httpRaw, sleep } from '../lib/http.mjs';
import { startSandboxServer, stopSandboxServer } from './08_sandbox_writes.mjs';

const bins = process.argv.slice(2);
assert.equal(bins.length, 2, 'Provide baseline and candidate release binaries');
const fixtures = ['grammar_corpus.json', 'jmdict-eng.json', 'jlpt.tsv', 'freq/jpdb.tsv', 'freq/bccwj.tsv',
  'sudachi/system_full.dic', 'sudachi/char.def', 'sudachi/rewrite.def', 'sudachi/sudachi.json', 'sudachi/unk.def'];
const search = q => '/api/dict/search?q=' + encodeURIComponent(q);
const select = q => '/api/dict?exact_sel=1&q=' + encodeURIComponent(q);
const highlights = ['でさえ', 'わけじゃない', '見過ごしてればいいのに', 'なってみせます', '魔法帝'].map(select);
const groups = [
  ['Common prefixes', ['食', 'あ', 'き', '手', '人', '日', '小', '大', '生', '山'].map(search)],
  ['Japanese search', ['食', '食べる', '東京', '読む', '図書館', '書館', '映画', '取り憑いた', 'おはよう', 'カタカナ'].map(search)],
  ['English search', ['mountain', 'sun', 'beautiful girl', 'rock', 'parag', 'weather', 'red fox', 'dictio', 'exercis', 'happy'].map(search)],
  ['Romaji search', ['taberu', 'nihongo', 'nihon', 'toshokan', 'kyoukasho', 'konnichiwa', 'ohayou', 'ohayougozaimasu', 'arigatou', 'sakura'].map(search)],
  ['Highlight before Grammar Book', highlights],
  ['Highlight after Grammar Book', highlights, true],
];

const dirs = [], servers = [];
async function get(server, route) {
  const r = await httpRaw(server.url + route);
  assert.equal(r.status, 200, route);
  assert.ok(r.json && r.json.dict_words > 0, route);
  return r;
}

try {
  for (const bin of bins) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-linguistics-'));
    dirs.push(dir);
    for (const file of fixtures) {
      const dst = path.join(dir, 'data', file);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join('data', file), dst, fs.constants.COPYFILE_FICLONE);
    }
    const server = await startSandboxServer(path.resolve(bin), dir);
    servers.push(server);
    server.child.stderr.on('data', chunk => process.stderr.write(chunk));
    server.child.on('exit', (code, signal) => {
      if (signal !== 'SIGTERM') console.error('Sandbox exited', bin, code, signal);
    });
    const deadline = performance.now() + 30000;
    for (;;) {
      const r = await httpRaw(server.url + '/api/dict?q=' + encodeURIComponent('猫'));
      if (r.json?.dict_words > 0 && r.json.jpdb_words > 0) break;
      assert(performance.now() < deadline, 'JMdict or frequency data did not load');
      await sleep(50);
    }
    assert.equal((await get(server, select('わけじゃない'))).json.grammar_match?.grammar_id, 'g_wake_ja_nai');
    assert.ok((await get(server, search('書館'))).json.results.some(x => x.word === '図書館'));
  }
  for (const [name, routes, warmGrammar] of groups) {
    if (warmGrammar) {
      for (const server of servers) {
        const map = await httpRaw(server.url + '/api/grammar/map');
        assert.ok(map.json?.nodes?.length > 300, 'Grammar Book failed to populate account predictions');
      }
    }
    const totals = [[], []];
    for (let round = 0; round < 8; round++) {
      const batch = [0, 0];
      for (const route of routes) {
        const rows = [];
        for (const i of round % 2 ? [0, 1] : [1, 0]) {
          const { json, ms } = await get(servers[i], route);
          rows[i] = json;
          batch[i] += ms;
        }
        assert.deepEqual(rows[1], rows[0], decodeURIComponent(route));
      }
      if (round) batch.forEach((ms, i) => totals[i].push(ms));
    }
    const [a, b] = totals.map(xs => xs.sort((x, y) => x - y)[3]);
    console.log(name, routes.length, 'requests per batch, median of 7 paired batches, identical JSON',
      a.toFixed(2), 'ms ->', b.toFixed(2), 'ms', (a / b).toFixed(2) + 'x');
  }
} finally {
  for (const server of servers) await stopSandboxServer(server.child);
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
}
