// Usage: node scripts/verify/suites/browser_perf.mjs path/to/original path/to/candidate
// No external dependencies. Launch headless Chrome on a network-isolated data fixture.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const roots = process.argv.slice(2);
if (roots.length !== 2) throw Error('Expected baseline and candidate paths');
const read = (root, file) => fs.readFileSync(path.join(root, 'src/ui', file), 'utf8');
const source = roots.map(root => {
  const ui = ['utilities/subtitles_dict','utilities/youtube_player','features/fullscreen_cinema','engines/core_vocab']
    .map(name => read(root, 'js/' + name + '.js')).join('\n');
  const names = ['videoCueWindow', 'paintVideoWaterfall', 'updateSubWaterfallDepth', 'updateYtWaterfallDepth',
    'applyCylinderShizumu', 'getSangosWaterfallSide', 'isWaterfallAtRestScroll', 'applyCueStatesInPlace',
    'applyYtCueStates','currentTranscriptRow','applyVideoSubFilterToNodes','syncStageSubDock','alignDockButtonsToBaseText','lowerOutSubDock',
    'subtitlePosition','syncSubtitleToAudio','syncYtSubtitles'];
  const fns = names.map(name => ui.match(new RegExp('^function ' + name + '\\([^]*?^}', 'm'))?.[0] || '').join('\n');
  const decls = ui.match(/^const (SUB_LINGER_SECS|subtitleCursors|renderedCuePositions) = .*$/gm);
  return decls.join('\n') + '\n' + fns;
});
const css = read(roots[0],'manifest.txt').split(/\s+/).filter(f=>f.endsWith('.css')).map(f=>read(roots[0],f)).join('\n');

function run(sources) {
  const output = [];
  const variants = sources.map(s => new Function('host','yt','mounted','n', `
    const scope = mounted ? document : host;
    const $ = (s,r=scope) => r===host && s==='#'+host.id ? host : r.querySelector(s), $$ = (s,r=scope) => [...r.querySelectorAll(s)];
    const userPrefs = {}, vocab = {known: new Set(), learning: new Set(), ignored: new Set(), priority: new Set()};
    const IC_CAP_PLUS = '+', modeTransitioning = false, curTab = yt?'yt-play':'subs';
    const subCues = Array.from({length:n},(_,i)=>({start:i*3, end:i*3+2, text:'明日は東京に行きたいです'}));
    const ytCues = subCues, subRenderedCount=n, subOffset=0,ytOffset=0,subGenerating=false;
    const subRevealAll=false,ytRevealAll=false,ytAudioOnly=false,subAutoScroll=true,ytAutoScroll=true;
    const userAtBottom=mounted,ytUserAtTop=mounted, idleP=0, pingedCues=new Set();
    let subFlipTimer=0,ytFlipTimer=0, subCueIdx=-1,ytCueIdx=-1,subMaxSeen=-1,ytMaxSeen=-1;
    const audio={currentTime:0,paused:false},ytAdapter={getTime:()=>audio.currentTime};
    const ytCurrentVideo=null;
    let popOpen=false, popAnchorEl=null;
    function trackYtWatchTick() {}
    function trackYtAttentionProgress() {}
    function updateEphemeralSynopsis() {}
    function isAutoScrollPausedByDict() { return popOpen; }
    ${s}
    return (i, hold=false) => {
      popOpen = hold;
      popAnchorEl = hold ? $('.stage-sub-dock .tok') : null;
      audio.currentTime = i * 3 + .01;
      if (yt) syncYtSubtitles();
      else syncSubtitleToAudio();
      return yt?ytCueIdx:subCueIdx;
    };
  `));
  const n = 500;
  for (const mounted of [false,true]) for (const yt of [false,true]) {
    const host = document.createElement('section');
    host.id = yt ? 'v-yt-play' : 'v-subs';
    host.className = 'vid-mode';
    host.innerHTML = '<div class="stage-sub-dock" id="' + (yt?'yt':'local') + '-stage-sub"></div>' +
      '<div class="' + (yt?'yt-waterfall-scroll':'sub-scroll') + '" id="' + (yt?'yt':'sub') + '-scroll">' +
      '<div class="' + (yt?'yt-waterfall-feed':'sub-feed') + '" id="' + (yt?'yt':'sub') + '-feed"></div></div>';
    const parent = host.querySelector('[id$=-feed]');
    const template = Array.from({length:n},(_,i) => '<div class="sub-row submerged" data-sub-idx="'+i+'"><div class="sub-row-inner">' +
      '<button class="sub-chain-chk"></button><div class="sub-meta-float"><button class="sub-card-btn"></button></div>' +
      '<div class="sub-text">' + ['<ruby>明日<rt>あした</rt></ruby>', 'は','<ruby>東京<rt>とうきょう</rt></ruby>','に','行き','たい','です']
      .map(w => '<span class="tok st-unknown" data-word="'+w.replace(/<.*?>/g,'')+'">'+w+'</span>').join('')+'</div></div></div>').join('');
    if (mounted) document.body.appendChild(host);
    const times = [[],[]];
    for (let round = 0; round < 8; round++) {
      const states = [];
      for (const code of [round%2, 1-round%2]) {
        parent.innerHTML = template;
        const stage = host.querySelector('.stage-sub-dock');
        stage.innerHTML = '';
        stage.dataset.curKey = '';
        stage.dataset.cueIdx = '';
        const tick = variants[code](host,yt,mounted,n);
        const begin = 245;
        tick(begin - 1);
        void host.offsetHeight;
        const start = performance.now();
        for (let i=begin; i<begin+100; i++) {
          if (tick(i) !== i) throw Error('Wrong cue ' + i);
        }
        const ms = performance.now() - start;
        if (round) times[code].push(ms);
        const anchor = stage.querySelector('.tok');
        if (tick(355,true) !== begin+99 || stage.querySelector('.tok') !== anchor) throw Error('Hover lost');
        if (tick(355) !== 355 || tick(56) !== 56 || tick(57) !== 57) throw Error('Seek failed');
        if (!stage.querySelector('.tok') || Number(stage.dataset.cueIdx)!==57) throw Error('Stage diverged');
        states[code] = stage.innerHTML + parent.innerHTML;
      }
      if (states[0] !== states[1]) throw Error('Markup diverged');
    }
    host.remove();
    const [before,after] = times.map(t=>t.sort((a,b)=>a-b)[3]);
    output.push({mounted,yt,rows:n,changes:100,before,after,ratio:before/after,times});
  }
  return output;
}
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sango-cue-bench-'));
try {
  const file = path.join(folder,'bench.html');
  const html = `<!DOCTYPE html><html lang="ja" data-theme="dark"><head>
    <meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:">
    <style>${css}</style></head><body><script>
    try { document.body.textContent = "BENCHMARK" + JSON.stringify((${run})(${JSON.stringify(source)})); }
    catch (e) { document.body.textContent = "FAIL" + String(e.stack || e); }
    </script></body></html>`;
  fs.writeFileSync(file, html);
  const exe = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const child = spawnSync(exe, ['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND',
    '--user-data-dir='+path.join(folder,'chrome'),'--window-size=1440,900','--dump-dom',pathToFileURL(file).href],
    {encoding:'utf8', maxBuffer:32*1024*1024,timeout:1000*180});
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error('Chrome ' + child.status + ' ' + child.stderr.slice(-1500));
  const raw = child.stdout.match(/<body>BENCHMARK(.*)<\/body>/)?.[1];
  if (!raw) throw Error(child.stdout.slice(-1000));
  console.log(JSON.stringify(JSON.parse(raw),null,2));
} finally {
  fs.rmSync(folder, {recursive:true,force:true,maxRetries:5});
}
