// Run with node scripts/verify/suites/frontend_perf.mjs [path-to-baseline].
// Timings cover JS lookup and row updates on a DOM double, not browser layout.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

function loadPlayer(root) {
  const source = ['utilities/subtitles_dict', 'utilities/youtube_player', 'features/skip_boot']
    .map(part => readFileSync(path.join(root, 'src/ui/js', part + '.js'), 'utf8')).join('\n');
  // Exercise the production functions without booting the app or fetching data.
  const names = ['liveCueIndexFor', 'subtitlePosition', 'videoCueWindow', 'paintVideoWaterfall',
    'applyCylinderShizumu', 'updateSubWaterfallDepth', 'applyCueStatesInPlace',
    'updateYtWaterfallDepth', 'applyYtCueStates'];
  const functions = names.map(name =>
    source.match(new RegExp('^function ' + name + '\\([^]*?^}', 'm'))?.[0] || '').join('\n');
  const constants = source.match(/^const (SUB_LINGER_SECS|subtitleCursors|renderedCuePositions) = .*$/gm);
  return new Function('env', `
    const { $, audio, subCues, getSangosWaterfallSide, isWaterfallAtRestScroll, playPriorityChime, playT1Ping } = env;
    const curTab = 'subs', userAtBottom = false, ytUserAtTop = false, subAutoScroll = false,
      ytAutoScroll = false, subOffset = 0, modeTransitioning = false;
    let subRevealAll, ytRevealAll, subCueIdx, ytCueIdx, subMaxSeen, ytMaxSeen, ytAudioOnly;
    function ensureSubCameraRunning() {}
    function ensureYtCameraRunning() {}
    function updateSubDepthOptics() {}
    function updateYtDepthOptics() {}
    function recordLiveLearningHighlight() {}
    function getActiveSubEpKey() { return ''; }
    const ytAdapter = { isPlaying: () => false };
    ${constants.join('\n')}
    ${functions}
    return {
      lookup: liveCueIndexFor,
      position: typeof subtitlePosition === 'function' ? subtitlePosition : null,
      render(yt, current, seen = current, reveal = false, audioMode = false) {
        subRevealAll = ytRevealAll = reveal;
        subCueIdx = ytCueIdx = current;
        subMaxSeen = ytMaxSeen = seen;
        ytAudioOnly = audioMode;
        if (yt) applyYtCueStates();
        else applyCueStatesInPlace(false);
      },
    };
  `);
}

function fixture(load, count) {
  const classes = (...items) => {
    const names = new Set(items);
    return {
      contains: s => names.has(s),
      toggle: (s, on) => on ? names.add(s) : names.delete(s),
      names,
    };
  };
  const subCues = Array.from({ length: count }, (_, i) => ({ start: 3 * i, end: 3 * i + 2 }));
  const feed = {
    classList: classes(),
    children: subCues.map((_, i) => ({
      classList: classes('sub-row', 'submerged', i % 7 ? 't1' : 'has-priority'),
      dataset: { subIdx: String(i) },
      style: {
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; },
      },
    })),
    querySelectorAll() { return this.children; },
  };
  const view = { classList: classes(), scrollTop: 0 };
  const chimes = [];
  const audio = { currentTime: 0 };
  const player = load({
    $: id => id.endsWith('-feed') ? feed : view, audio, subCues,
    getSangosWaterfallSide: () => 'below', isWaterfallAtRestScroll: () => true,
    playPriorityChime: () => chimes.push('priority'), playT1Ping: () => chimes.push('t1'),
  });
  return {
    ...player,
    tick(yt, cur, seen = cur, all = false, inspect = false, audioMode = false) {
      audio.currentTime = cur * 3;
      view.classList.toggle('vid-mode', !audioMode);
      view.classList.toggle('subs-inspect', inspect);
      player.render(yt, cur, seen, all, audioMode);
    },
    snapshot() {
      return JSON.stringify([chimes, feed.children.map(r => [[...r.classList.names], r.dataset, r.style])]);
    },
  };
}

const load = loadPlayer('.');
const { lookup, position } = fixture(load, 0);
const edges = [
  { start: 1, end: 3 }, { start: 1, end: 1 }, { start: 2, end: 8 },
  { start: 4, end: 5 }, { start: 3, end: 4 }, { start: 22 }, { start: 40, end: 39 },
];
function scan(cues, t, hold, linger) {
  let active = -1, latestPassed = -1;
  for (const [i, c] of cues.entries()) {
    const end = Number(c.end) > Number(c.start) ? c.end : c.start + 2.5;
    if (t >= c.start - 0.08 && t <= end + 0.35) active = i;
    else if (t > end + 0.35) active = (t <= end + linger || hold) ? i : -1;
    else break;
    latestPassed = i;
  }
  return { active, latestPassed };
}
for (const cues of [[], edges, edges.toReversed(), [{ start: 5, end: 8 }]]) {
  for (const t of [-1, 0.92, 1, 1.92, 3.92, 4.35, 9, 9.01, 10, 23, 50, 3, 12, 5, 0, 45]) {
    for (const linger of [0, 5, 10]) {
      for (const hold of [false, true]) assert.deepEqual(position(cues, t, hold, linger), scan(cues, t, hold, linger));
      assert.equal(lookup(cues, t, linger), scan(cues, t, false, linger).active);
    }
  }
}
let reads = 0;
const longTrack = Array.from({ length: 2400 }, (_, i) => ({ get start() { reads++; return i * 3; }, end: i * 3 + 2 }));
assert.equal(lookup(longTrack, 6000), 2000);
reads = 0;
assert.equal(lookup(longTrack, 6000.15), 2000);
assert.ok(reads < 10, 'steady playback must not rescan the transcript');

const baseline = process.argv[2] && loadPlayer(process.argv[2]);
for (const yt of [false, true]) {
  const current = fixture(load, 40);
  const reference = baseline && fixture(baseline, 40);
  for (const args of [[0], [1], [8], [20], [3], [4], [4, 8], [9], [-1, 9], [11], [12, 12, true],
    [13], [14, 14, false, true], [15], [16, 16, false, false, true], [8], [39], [0], [38], [39]]) {
    current.tick(yt, ...args);
    if (reference) {
      reference.tick(yt, ...args);
      assert.equal(current.snapshot(), reference.snapshot(), 'transcript parity at ' + args);
    }
  }
  const [, rows] = JSON.parse(current.snapshot());
  assert.equal(rows.filter(([classes]) => classes.includes('cur')).length, 1);
  assert.equal(rows.filter(([, data]) => data.cylGone === '1').length, 35);
  assert.ok(rows[39][0].includes('cur'));
}
console.log('Subtitle lookup, seek, hold, reveal, inspect, mode changes and waterfall checks passed.');

if (baseline) {
  function compare(label, makeRun) {
    const runs = [baseline, load].map(makeRun);
    const times = [[], []];
    for (let round = 0; round < 9; round++) {
      const results = [];
      for (const i of [round % 2, 1 - round % 2]) {
        const start = performance.now();
        results[i] = runs[i]();
        if (round >= 2) times[i].push(performance.now() - start);
      }
      assert.deepEqual(results[0], results[1]);
    }
    const [before, after] = times.map(t => t.sort((a, b) => a - b)[3]);
    console.log(label, before.toFixed(3), '→', after.toFixed(3), 'ms median,', (before / after).toFixed(1) + 'x');
  }
  const cues = Array.from({ length: 2400 }, (_, i) => ({ start: i * 3, end: i * 3 + 2 }));
  compare('48,000 mini-player ticks on 2,400 cues', load => {
    const { lookup } = fixture(load, 0);
    return () => {
      let sum = 0;
      for (let i = 0; i < 48000; i++) sum += lookup(cues, i * 0.15);
      return sum;
    };
  });
  for (const yt of [false, true]) {
    compare((yt ? 'YouTube' : 'Local') + ' 500 consecutive video cue changes (DOM double)', load => {
      const { tick } = fixture(load, 500);
      return () => { for (let i = 0; i < 500; i++) tick(yt, i); };
    });
  }
}
