/**
 * Compare two release binaries against identical disposable profiles.
 * node scripts/verify/suites/knowledge_perf.mjs /path/to/baseline /path/to/candidate [20000] [--full]
 * --full uses the checkout's JMdict, Sudachi and frequency fixtures, never a live profile.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { httpRaw, sleep } from '../lib/http.mjs';
import { startSandboxServer, stopSandboxServer } from './08_sandbox_writes.mjs';

const [before, after, size = '20000'] = process.argv.slice(2).filter(a => a !== '--full');
const n = Number(size);
const full = process.argv.includes('--full');
assert(before && after && Number.isInteger(n) && n >= 4 && n <= 100_000,
  'Supply two release binaries and optionally a vocabulary size between 4 and 100000');
for (const bin of [before, after]) fs.accessSync(bin, fs.constants.X_OK);
const terms = [['猫', 'ねこ', 'cat'], ['海', 'うみ', 'sea'], ['犬', 'いぬ', 'dog'], ['魚', 'さかな', 'fish']];
const knownSet = new Set(terms.map(t => t[0]));
if (full) {
  for (const row of fs.readFileSync('data/freq/jpdb.tsv', 'utf8').split('\n')) {
    if (knownSet.size === n) break;
    const word = row.split('\t')[0];
    if (/[一-龯々]/u.test(word) && !['散歩', '休日', '蛙'].includes(word)) knownSet.add(word);
  }
}
for (let i = 0; knownSet.size < n; ++i) knownSet.add('単語' + i);
const known = [...knownSet];
const jpdb = known.map((w, i) => w + '\t' + (i + 1)).join('\n');
const profile = JSON.stringify({ vocab: {
  known, learning: ['散歩'], priority: ['休日'], ignored: ['蛙'],
  word_edited_at: Object.fromEntries(known.map((w, i) => [w, 1700000000000 + i])),
} });

function prepare(dir) {
  fs.mkdirSync(path.join(dir, 'profile'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'data', 'freq'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'profile/profile.json'), profile);
  if (full) {
    for (const file of ['jmdict-eng.json', 'freq/jpdb.tsv', 'freq/bccwj.tsv', 'sudachi/system_full.dic',
      'sudachi/char.def', 'sudachi/rewrite.def', 'sudachi/sudachi.json', 'sudachi/unk.def']) {
      const dest = path.join(dir, 'data', file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join('data', file), dest, fs.constants.COPYFILE_FICLONE);
    }
  } else {
    fs.writeFileSync(path.join(dir, 'data/freq/jpdb.tsv'), jpdb);
    const entries = terms.map(([text, kana, gloss]) => JSON.stringify({
      kanji: [{ text, common: true }], kana: [{ text: kana, common: true }],
      sense: [{ partOfSpeech: ['n'], gloss: [{ text: gloss }] }],
    }));
    fs.writeFileSync(path.join(dir, 'data/jmdict-eng.json'), '{\n"words": [\n' + entries.join(',\n') + '\n]\n}');
  }
}

async function read(base, route, opts) {
  const res = await httpRaw(base + route, opts);
  assert.equal(res.status, 200, route);
  assert(res.json && !res.jsonError);
  return res;
}

const servers = [];
const dirs = [];
const results = [];
const search = i => '/api/dict/search?q=' + encodeURIComponent(terms[i % 4][0]);
const lookup = i => '/api/dict?q=' + encodeURIComponent(terms[i % 4][0]);

async function measure(label, count, request) {
  const times = [[], []];
  for (let i = 0; i < count + 2; ++i) {
    const responses = [];
    for (const j of i % 2 ? [0, 1] : [1, 0]) {
      const { ms, json } = await request(servers[j].url, i);
      if (i >= 2) times[j].push(ms);
      responses[j] = json;
    }
    assert.deepEqual(responses[1], responses[0], label + ' response changed');
  }
  const [a, b] = times.map(t => t.sort((x, y) => x - y)[Math.floor(count / 2)]);
  results.push({ label, count, baseline_ms: +a.toFixed(3), candidate_ms: +b.toFixed(3), speedup: +(a / b).toFixed(2) });
}

try {
  for (const bin of [before, after]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-knowledge-'));
    dirs.push(dir);
    prepare(dir);
    const server = await startSandboxServer(path.resolve(bin), dir);
    servers.push(server);
    const deadline = performance.now() + 30000;
    for (;;) {
      const { json } = await read(server.url, lookup(0));
      if (json.entries?.length && json.jpdb_words > 0) break;
      assert(performance.now() < deadline, 'Dictionary fixtures did not load');
      await sleep(50);
    }
    const { json } = await read(server.url, search(0));
    assert.equal(json.counts.known, n);
    assert.equal(json.results[0].status, 'known');
  }
  await measure('dictionary search', 81, (base, i) => read(base, search(i)));
  await measure('dictionary lookup', 81, (base, i) => read(base, lookup(i)));
  await measure('browse known', 21, (base, i) => read(base, '/api/dict/search?filter=known&limit=24&offset=' + (i * 24)));
  await measure('public profile', 15, base => read(base, '/api/profile/public?id=default'));
  await measure('save vocabulary', 9, async (base, i) => {
    const status = i % 2 ? 'known' : 'learning';
    const response = await read(base, '/api/vocab', { method: 'PUT', body: { word: '猫', status } });
    const vocab = response.json.vocab;
    assert(vocab[status].includes('猫'));
    assert.equal((await read(base, search(0))).json.results[0].status, status);
    // The two servers cannot generate identical wall-clock edit timestamps.
    assert(vocab.updated_at && vocab.word_edited_at['猫'] > 1700000000000);
    delete vocab.updated_at;
    delete vocab.word_edited_at['猫'];
    return response;
  });
  for (const dir of dirs) {
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'profile/profile.json')));
    assert(saved.vocab.learning.includes('猫') && !saved.vocab.known.includes('猫'));
    assert.equal(saved.vocab.known.length, n - 1);
  }
  console.log(JSON.stringify({ n, full, units: 'median HTTP ms incl. body transfer', results }, null, 2));
} finally {
  for (const s of servers) await stopSandboxServer(s.child);
  for (const dir of dirs) fs.rmSync(dir, { force: true, recursive: true });
}
