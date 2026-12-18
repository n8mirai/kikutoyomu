// Run from the repository root with two release binaries, baseline first.
// --full includes installed Sudachi, JMdict and frequency assets. All user
// data is synthetic. The servers only bind ephemeral loopback ports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { httpRaw, sleep } from '../lib/http.mjs';
import { startSandboxServer, stopSandboxServer } from './08_sandbox_writes.mjs';

const [before, after, size = '6000'] = process.argv.slice(2).filter(a => a !== '--full');
const n = Number(size);
const full = process.argv.includes('--full');
assert(before && after && Number.isInteger(n) && n > 0 && n <= 30000,
  'Supply baseline and candidate binaries and optionally 1–30000 cards');
const list = (count, fn) => Array.from({ length: count }, (_, i) => fn(i));
const stamp = i => new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString();
const words = full
  ? [...new Set(fs.readFileSync('data/freq/jpdb.tsv', 'utf8').split('\n')
    .map(row => row.split('\t')[0]).filter(w => /[一-龯]/.test(w)))].slice(0, n * 2)
  : list(n * 2, i => '単語' + i);
assert.equal(words.length, n * 2);
const known = words.slice(0, n);
const cards = list(n, i => ({
  id: 'card-' + i, created_at: stamp(i), source_kind: 'anime', source_id: 'series-' + (i % 24),
  source_title: '作品' + (i % 24), episode_id: 'ep-' + (i % 12),
  sentence: '今度は「' + known[i] + '」という言葉を調べてみよう。',
  target_word: known[i], definitions: [{ word: known[i], pos: '名詞', meaning: 'Example ' + i }],
  image_url: '/card-media/default/card-' + i + '.jpg', audio_url: '/card-media/default/card-' + i + '.mp3',
  anki_synced: i % 4 !== 0, anki_reps: i % 15,
}));
function prepare(root) {
  function write(file, json) {
    const dst = path.join(root, file);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, JSON.stringify(json));
  }
  if (full) {
    const lines = JSON.parse(fs.readFileSync('data/grammar_corpus.json')).entries
      .flatMap(e => e.sample_cues.map(c => c.jp.replace(/\s+/g, ' ').trim())).filter(Boolean);
    const timestamp = i => new Date(i * 2000).toISOString().slice(11, 19) + ',000';
    const dir = path.join(root, 'media/my-hero-academia');
    fs.mkdirSync(dir, { recursive: true });
    for (let ep = 1; ep <= 11; ++ep) {
      const srt = list(400, i => [i+1, timestamp(i) + ' --> ' + timestamp(i+1),
        lines[((ep-1)*400+i)%lines.length], ''].join('\n')).join('\n');
      fs.writeFileSync(path.join(dir, 'Show S01E' + String(ep).padStart(2, '0') + '.srt'), srt);
    }
  }
  write('profile/profile.json', {
    vocab: { known, word_edited_at: Object.fromEntries(known.map((w, i) => [w, 1700000000000 + i])) },
    history: list(Math.min(600, n), i => ({
      id: 's' + i, anime_id: 'series-' + (i % 24), anime_title: '作品' + (i % 24),
      episode_id: 'ep-' + i, episode_title: '第' + i + '話', started_at: stamp(30 * i),
      ended_at: stamp(30 * i + 20), duration_secs: 1200, toggl_synced: false,
    })),
  });
  write('profile/rwkv_stats_default.json', {
    cards: Object.fromEntries(list(n, i => {
      const word = words[i * 2];
      return [word, { word, interval_days: 1 + i % 40, reps: 3 + i % 20, base_elapsed_days: i % 17 }];
    })),
  });
  write('data/cards/default/cards.json', cards);
  write('data/dms.json', list(Math.min(3000, n), i => ({
    id: 'm' + i, created_at: stamp(i), from_account: 'peer', to_account: 'default',
    text: 'Message ' + i, read: i % 4 !== 0,
  })));
  for (const f of ['grammar_corpus.json', 'grammar_oracle.json',
    ...full ? ['jmdict-eng.json', 'freq', 'sudachi', 'jlpt.tsv'] : []]) {
    fs.cpSync(path.join('data', f), path.join(root, 'data', f), { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
  }
}

const servers = [], roots = [];
const results = [];
async function pair(route, count, validate, pathAt = () => route) {
  const samples = [[], []], first = [], wire = [];
  for (let i = 0; i < count + 2; ++i) {
    const data = [];
    for (const j of i % 2 ? [1, 0] : [0, 1]) {
      const r = await httpRaw(servers[j].url + pathAt(i), { timeoutMs: 60000 });
      assert.equal(r.status, 200, route);
      assert(r.json && !r.jsonError && validate(r.json), route);
      if (route === '/api/state') {
        assert.equal(r.json.media_root, path.join(roots[j], 'media'));
        for (const show of r.json.library) {
          assert(show.folder_path.startsWith(r.json.media_root + path.sep));
          show.folder_path = path.relative(r.json.media_root, show.folder_path);
        }
        delete r.json.media_root;
      }
      data[j] = r.json;
      if (!i) first[j] = +r.ms.toFixed(3);
      if (i >= 2) samples[j].push(r.ms);
      wire[j] = r.wireBytes;
    }
    assert.deepStrictEqual(data[1], data[0], 'Different JSON from ' + route);
  }
  const med = samples.map(s => s.sort((a, b) => a - b)[Math.floor(count / 2)]);
  const round = a => a.map(t => +t.toFixed(3));
  const result = { route, count, first_ms: first, median_ms: round(med),
    p95_ms: round(samples.map(s => s[Math.ceil(count * 0.95) - 1])), wire_bytes: wire,
    speedup: +(med[0] / med[1]).toFixed(2) };
  results.push(result);
  console.error(JSON.stringify(result));
}

try {
  for (const bin of [before, after]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-workflows-'));
    roots.push(root);
    prepare(root);
    const server = await startSandboxServer(path.resolve(bin), root, 30000);
    servers.push(server);
    if (full) {
      const deadline = performance.now() + 45000;
      for (;;) {
        const r = await httpRaw(server.url + '/api/dict?q=' + encodeURIComponent('食べる'));
        if (r.json?.entries?.length && r.json.jpdb_words > 0) break;
        assert(performance.now() < deadline, 'Dictionary startup failed');
        await sleep(100);
      }
    }
  }
  await pair('/api/cards', 21, j => j.total === n && j.cards?.length === n);
  await pair('/api/notifications', 21, j => j.unread_count > 0);
  await pair('/api/state', 21, j => j.vocab?.known?.length === n);
  if (full) {
    const subs = '/api/subtitles/my-hero-academia/ep-';
    const valid = j => j.cues?.length > 350 && j.cues.some(c => c.grammar_spans?.length);
    await pair('Uncached episodes (400 SRT cues each)', 9, valid, i => subs + String(i+1).padStart(2, '0'));
    await pair('Reopen episode', 21, valid, () => subs + '01');
  }
  await pair('/api/grammar/search?q=' + encodeURIComponent('のに'), 9, j => j.results?.length);
  await pair('/api/grammar/map', 9, j => j.nodes?.length >= 300);
  await pair('/api/grammar/stream?limit=12', 9, j => j.points?.length === 12);
  // Force a real SRS write using an explicit card-note link. A word by
  // itself cannot identify a mined card. Check the warm response after both
  // a failed atomic save and the successful retry in each temporary profile.
  for (const [j, server] of servers.entries()) {
    const deck = path.join(roots[j], 'data/cards/default/cards.json');
    const old = fs.readFileSync(deck);
    const read = () => httpRaw(server.url + '/api/cards');
    const sync = () => httpRaw(server.url + '/api/anki/sync-vocab', {
      method: 'POST', body: { sync_v: 2, cards: [{
        word: known[0], sango_card_id: cards[0].id, note_id: 101, interval: 45, reps: 9,
      }] },
    });
    const cached = await read();
    fs.mkdirSync(deck + '.tmp');
    try {
      assert.equal((await sync()).status, 500);
      assert(old.equals(fs.readFileSync(deck)));
      assert(cached.rawBuf.equals((await read()).rawBuf));
    } finally {
      fs.rmdirSync(deck + '.tmp');
    }
    assert.equal((await sync()).status, 200);
    const updated = (await read()).json;
    assert.equal(updated.total, n);
    const linked = updated.cards.filter(c => c.anki_note_id === 101);
    assert.equal(linked.length, 1);
    assert.equal(linked[0].id, cards[0].id);
    assert.equal(linked[0].anki_interval_days, 45);
    assert.equal(linked[0].anki_reps, 9);
    assert.deepStrictEqual(updated.cards, JSON.parse(fs.readFileSync(deck)));
  }
  console.error('Verified explicitly linked Anki write failure, retry and refreshed card list in both builds.');
  console.log(JSON.stringify({ n, full, order: ['baseline', 'candidate'],
    timing: 'HTTP through last byte, before decompression and JSON parsing, 2 warmups', results }, null, 2));
} finally {
  for (const s of servers) await stopSandboxServer(s.child);
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
}
