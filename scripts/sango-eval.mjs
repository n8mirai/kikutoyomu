#!/usr/bin/env node
/**
 * Sango 354k-Cue Japanese Subtitle & Brain Corpus Evaluator (`scripts/sango-eval.mjs`)
 * Zero external dependencies.
 * Scans media/<slug>/.tokens/*.json + raw .srt/.ass files + data/eval/{jp_flags,jp_golden}.jsonl
 * to quantify and rank the 6 core Japanese Brain & Subtitle failure classes across the entire catalogue:
 *   1. Mid-word ellipses / pause splits (e.g. た…助けて, わ…わかる)
 *   2. Stylized / characteristic spellings (elongated vowels, small-kana tails, colloquial katakana)
 *   3. Hiragana homophone / low-confidence lemma mismatches
 *   4. Proper-name collisions & unresolved katakana/kanji chunks
 *   5. Opaque compound verbs/words (取り〜, 〜込む, 〜出す, 〜切る, 〜合う, etc.)
 *   6. Intra-episode break-cut timing candidates (large mid-episode gaps where commercial cuts shift sync)
 *
 * Usage:
 *   node scripts/sango-eval.mjs [--json] [--golden] [--live http://127.0.0.1:41937]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MEDIA_DIR = path.join(ROOT, 'media');
const EVAL_DIR = path.join(ROOT, 'data', 'eval');
const FLAGS_PATH = path.join(EVAL_DIR, 'jp_flags.jsonl');
const GOLDEN_PATH = path.join(EVAL_DIR, 'jp_golden.jsonl');

function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

// Parse SRT/ASS timestamps to detect mid-episode commercial break gaps
function scanSubBreakCuts(subPath) {
  const txt = fs.readFileSync(subPath, 'utf8');
  const times = [];
  if (subPath.endsWith('.srt')) {
    for (const m of txt.matchAll(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/g)) {
      const s = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
      const e = +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 1000;
      times.push([s, e]);
    }
  } else {
    for (const m of txt.matchAll(/^Dialogue:\s*\d+,(\d+):(\d{2}):(\d{2})\.(\d{2}),(\d+):(\d{2}):(\d{2})\.(\d{2}),/gm)) {
      const s = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 100;
      const e = +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 100;
      times.push([s, e]);
    }
  }
  if (times.length < 20) return { cueCount: times.length, midBreaks: 0, maxGapSec: 0 };
  times.sort((a, b) => a[0] - b[0]);
  const dur = times[times.length - 1][1];
  let midBreaks = 0, maxGapSec = 0;
  for (let i = 1; i < times.length; i++) {
    const gap = times[i][0] - times[i - 1][1];
    if (gap > maxGapSec) maxGapSec = gap;
    // Mid-episode break (between 20% and 82% of runtime, >= 18s silence gap — typical eyecatch/ad cut)
    if (gap >= 18 && times[i][0] > dur * 0.2 && times[i][0] < dur * 0.82) {
      midBreaks++;
    }
  }
  return { cueCount: times.length, midBreaks, maxGapSec: Math.round(maxGapSec) };
}

function inc(map, key, sample) {
  let e = map.get(key);
  if (!e) { e = { key, count: 0, sample }; map.set(key, e); }
  e.count++;
}

function topN(map, n = 15) {
  return [...map.values()].sort((a, b) => b.count - a.count).slice(0, n);
}

// Regex detectors for real Japanese subtitle failure classes
const RE_ELLIPSIS_SPLIT = /[ぁ-んァ-ン一-龯々]{1,3}(?:…+|\.{2,3}|――)[ぁ-んァ-ン一-龯々]{1,3}/g;
const RE_STYLIZED = /(?:[ぁ-ん一-龯][ぁぃぅぇぉー〜]{2,}|[ぁ-ん]{2,}[ぁぃぅぇぉ](?![ぁ-ん])|[ぁ-ん]+っ[ぁぃぅぇぉー])/g;
const RE_KATA_SLANG = /(?:ホント|ヤバ[いイっ]|スゴ[いイ]|オレ|オマエ|アタシ|バカ|ダメ|ムリ|マジ|チョット|スゲ[エェ]|ダッセ|ワケ|コト|トコ|モノ|ヤツ|アイツ|コイツ|ソイツ|キミ|ボク)/g;
const RE_COMPOUND_VERB = /(?:取り|引き|飛び|押し|切り|打ち|立ち|見|聞き|食べ|書き|読み|思い|走り|歩き|使い|持ち|出し|入れ|付け|掛け|落ち|上がり|下がり|受け|振り|追い|呼び|話し|考え|乗り|降り|通り|回り|差し|差し|突き|投げ|抱き|掴み|巻き|吹き|流れ|崩れ|壊れ|生き|死に|待ち|探り|調べ)[ぁ-ん一-龯]{0,2}(?:込む|出す|合う|切る|返す|直す|かける|抜く|続ける|始める|終わる|忘れる|過ぎる|損ねる|替える|換える|戻す|上げる|下げる|付く|付ける|去る|残す|歩く|回る|渡す|逃す|着く|倒す|取る|受ける|向く|明ける|破る|詰める|広げる|寄せる)/;

export function runCorpusEval() {
  const t0 = Date.now();
  let shows = 0, episodes = 0, totalCues = 0, totalTokens = 0;
  const uniqueLemmas = new Set();

  const ellipsisClusters = new Map();
  const stylizedClusters = new Map();
  const kataSlangClusters = new Map();
  const compoundClusters = new Map();
  const hiraganaSuspicious = new Map();
  const zeroReadingOrWeird = new Map();
  const breakCutShows = new Map();
  let totalEllipsisHits = 0, totalStylizedHits = 0, totalKataSlangHits = 0, totalCompoundHits = 0, totalBreakCutEps = 0;

  if (fs.existsSync(MEDIA_DIR)) {
    for (const slug of fs.readdirSync(MEDIA_DIR).sort()) {
      const showDir = path.join(MEDIA_DIR, slug);
      if (!fs.statSync(showDir).isDirectory()) continue;
      const tokDir = path.join(showDir, '.tokens');
      if (!fs.existsSync(tokDir)) continue;
      shows++;

      // Scan .tokens/*.json
      for (const f of fs.readdirSync(tokDir)) {
        if (!f.endsWith('.json')) continue;
        episodes++;
        let data;
        try { data = JSON.parse(fs.readFileSync(path.join(tokDir, f), 'utf8')); } catch { continue; }
        totalCues += data.cue_count || 0;
        totalTokens += data.token_count || 0;

        const lemmas = Array.isArray(data.lemmas) ? data.lemmas : [];
        for (const item of lemmas) {
          const lm = item.lemma || '';
          const rd = item.reading || '';
          const cnt = item.count || 1;
          if (!lm) continue;
          uniqueLemmas.add(lm);

          // Compound verb detection (V1 + V2 parsed wholesale)
          if (RE_COMPOUND_VERB.test(lm)) {
            totalCompoundHits += cnt;
            const prev = compoundClusters.get(lm) || { key: lm, count: 0, sample: `${rd || lm} (${slug})` };
            prev.count += cnt;
            compoundClusters.set(lm, prev);
          }

          // Suspicious pure-hiragana or 1-char kanji/kana anomalies (e.g. stylized tails that leaked into lemmas)
          if (/[ぁぃぅぇぉー〜]{2}|[ぁ-ん][ぁぃぅぇぉ]$/.test(lm) && lm.length >= 2) {
            const prev = hiraganaSuspicious.get(lm) || { key: lm, count: 0, sample: `${slug}/${f}` };
            prev.count += cnt;
            hiraganaSuspicious.set(lm, prev);
          }
          if (!rd && /[一-龯]/.test(lm)) {
            const prev = zeroReadingOrWeird.get(lm) || { key: lm, count: 0, sample: `${slug}` };
            prev.count += cnt;
            zeroReadingOrWeird.set(lm, prev);
          }
        }

        const sentences = Array.isArray(data.sentences) ? data.sentences : [];
        for (const s of sentences) {
          const line = typeof s === 'string' ? s : (s?.text || s?.s || '');
          if (!line) continue;
          for (const m of line.matchAll(RE_ELLIPSIS_SPLIT)) {
            totalEllipsisHits++;
            inc(ellipsisClusters, m[0], line.slice(0, 60));
          }
          for (const m of line.matchAll(RE_STYLIZED)) {
            totalStylizedHits++;
            inc(stylizedClusters, m[0], line.slice(0, 60));
          }
          for (const m of line.matchAll(RE_KATA_SLANG)) {
            totalKataSlangHits++;
            inc(kataSlangClusters, m[0], line.slice(0, 60));
          }
        }
      }

      // Scan raw .srt/.ass for mid-episode commercial break cuts AND full raw dialogue lines
      for (const f of fs.readdirSync(showDir)) {
        if (!f.endsWith('.srt') && !f.endsWith('.ass')) continue;
        const subAbs = path.join(showDir, f);
        try {
          const b = scanSubBreakCuts(subAbs);
          if (b.midBreaks > 0) {
            totalBreakCutEps++;
            const prev = breakCutShows.get(slug) || { key: slug, count: 0, sample: `max gap ${b.maxGapSec}s` };
            prev.count++;
            breakCutShows.set(slug, prev);
          }
          const rawTxt = fs.readFileSync(subAbs, 'utf8');
          const lines = f.endsWith('.ass')
            ? rawTxt.split('\n').filter(l => l.startsWith('Dialogue:')).map(l => l.split(',').slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/g, ' '))
            : rawTxt.split('\n').filter(l => l && !/^\d+$/.test(l.trim()) && !l.includes('-->'));
          for (const line of lines) {
            for (const m of line.matchAll(RE_ELLIPSIS_SPLIT)) {
              totalEllipsisHits++;
              inc(ellipsisClusters, m[0], line.trim().slice(0, 60));
            }
            for (const m of line.matchAll(RE_STYLIZED)) {
              totalStylizedHits++;
              inc(stylizedClusters, m[0], line.trim().slice(0, 60));
            }
            for (const m of line.matchAll(RE_KATA_SLANG)) {
              totalKataSlangHits++;
              inc(kataSlangClusters, m[0], line.trim().slice(0, 60));
            }
          }
        } catch {}
      }
    }
  }

  const flags = readJsonl(FLAGS_PATH);
  const goldens = readJsonl(GOLDEN_PATH);

  return {
    scannedMs: Date.now() - t0,
    corpus: {
      shows,
      episodes,
      cues: totalCues,
      tokens: totalTokens,
      uniqueLemmas: uniqueLemmas.size,
    },
    evalData: {
      flagsCount: flags.length,
      goldensCount: goldens.length,
      recentFlags: flags.slice(-10).reverse(),
    },
    clusters: {
      ellipsisSplits: { total: totalEllipsisHits, top: topN(ellipsisClusters, 12) },
      stylizedSpellings: { total: totalStylizedHits, top: topN(stylizedClusters, 12) },
      katakanaEmphasis: { total: totalKataSlangHits, top: topN(kataSlangClusters, 12) },
      compoundVerbs: { total: totalCompoundHits, unique: compoundClusters.size, top: topN(compoundClusters, 15) },
      suspiciousLemmas: { total: hiraganaSuspicious.size, top: topN(hiraganaSuspicious, 12) },
      missingReadings: { total: zeroReadingOrWeird.size, top: topN(zeroReadingOrWeird, 10) },
      breakCutEpisodes: { total: totalBreakCutEps, top: topN(breakCutShows, 12) },
    },
  };
}

export async function runLiveGoldenChecks(baseUrl, opts = {}) {
  const goldenPath = opts.goldenPath || GOLDEN_PATH;
  const goldens = readJsonl(goldenPath);
  if (!goldens.length) return { total: 0, passed: 0, failed: 0, failures: [] };
  let passed = 0;
  const failures = [];
  for (const g of goldens) {
    try {
      let ok = false;
      let detail = '';
      if (g.kind === 'tokenize') {
        const res = await fetch(`${baseUrl}/api/tokenize`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: g.sentence }),
        });
        if (!res.ok) {
          failures.push({ id: g.id, note: g.note, detail: `HTTP ${res.status}` });
          continue;
        }
        const j = await res.json();
        if (!j || typeof j !== 'object' || !Array.isArray(j.tokens)) {
          failures.push({ id: g.id, note: g.note, detail: 'invalid tokenize response shape (missing tokens array)' });
          continue;
        }
        const toks = j.tokens;
        const hasValidTokens = toks.length > 0 && toks.every(
          t => t && typeof t === 'object' && (typeof t.surface === 'string' || typeof t.lemma === 'string'),
        );
        const hasExpectLemma = typeof g.expect_lemma === 'string' && g.expect_lemma.length > 0;
        const hasExpectSurface = typeof g.expect_surface === 'string' && g.expect_surface.length > 0;
        const hasForbidLemma = typeof g.forbid_lemma === 'string' && g.forbid_lemma.length > 0;
        const hasExpectation = hasExpectLemma || hasExpectSurface;
        const hasExpected = hasExpectation
          ? toks.some(t => t && typeof t === 'object' && (
              (hasExpectLemma && typeof t.lemma === 'string' && t.lemma === g.expect_lemma) ||
              (hasExpectSurface && typeof t.surface === 'string' && t.surface === g.expect_surface)
            ))
          : hasValidTokens;
        const forbidsOk = hasForbidLemma
          ? !toks.some(t => t && typeof t === 'object' && typeof t.lemma === 'string' && t.lemma === g.forbid_lemma)
          : true;
        ok = hasValidTokens && hasExpected && forbidsOk;
        detail = toks.length
          ? toks.map(t => `${t?.surface ?? ''}->${t?.lemma ?? ''}`).join(' | ')
          : '(empty tokens)';
      } else if (g.kind === 'dict') {
        const q = encodeURIComponent(g.query || g.surface || '');
        const ctx = g.sentence ? `&context=${encodeURIComponent(g.sentence)}` : '';
        const res = await fetch(`${baseUrl}/api/dict?q=${q}${ctx}`);
        if (!res.ok) {
          failures.push({ id: g.id, note: g.note, detail: `HTTP ${res.status}` });
          continue;
        }
        const j = await res.json();
        if (!j || typeof j !== 'object' || !Array.isArray(j.entries)) {
          failures.push({ id: g.id, note: g.note, detail: 'invalid dict response shape (missing entries array)' });
          continue;
        }
        const entries = j.entries;
        const top = entries[0] && typeof entries[0] === 'object' ? entries[0] : null;
        const topWord = top ? (top.word || top.kanji || top.reading || '') : '';
        const hasExpectWord = typeof g.expect_word === 'string' && g.expect_word.length > 0;
        const hasForbidWord = typeof g.forbid_word === 'string' && g.forbid_word.length > 0;
        const hasEntries = entries.length > 0 && Boolean(topWord);
        const hasWord = hasExpectWord ? (topWord === g.expect_word) : true;
        const forbidWordOk = hasForbidWord ? (topWord !== g.forbid_word) : true;
        const hasComp = g.expect_components ? (Array.isArray(j.components) && j.components.length >= 2) : true;
        ok = hasEntries && hasWord && forbidWordOk && hasComp;
        detail = `top=${topWord || '(none)'} comps=${(Array.isArray(j.components) ? j.components : []).map(c => c?.lemma || c?.word || '').join('+')}`;
      } else {
        ok = false;
        detail = `unknown golden kind: ${g.kind}`;
      }
      if (ok) passed++;
      else failures.push({ id: g.id, note: g.note, detail });
    } catch (e) {
      failures.push({ id: g.id, note: g.note, detail: e.message });
    }
  }
  return { total: goldens.length, passed, failed: failures.length, failures };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const asJson = process.argv.includes('--json');
  const runGolden = process.argv.includes('--golden');
  const liveIdx = process.argv.indexOf('--live');
  const liveUrl = (liveIdx > 0 && process.argv[liveIdx + 1]) ? process.argv[liveIdx + 1] : 'http://127.0.0.1:41937';

  const report = runCorpusEval();
  if (runGolden) {
    report.golden = await runLiveGoldenChecks(liveUrl);
  }

  const exitCode = (report.golden && (report.golden.failed > 0 || (report.golden.total > 0 && report.golden.passed < report.golden.total))) ? 1 : 0;

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const c = report.corpus;
    console.log(`\n━━━ Sango Japanese Brain Corpus Eval (${report.scannedMs}ms) ━━━`);
    console.log(`  Corpus:  ${c.shows} shows · ${c.episodes} episodes · ${c.cues.toLocaleString()} cues · ${c.tokens.toLocaleString()} tokens · ${c.uniqueLemmas.toLocaleString()} lemmas`);
    console.log(`  Inbox:   ${report.evalData.flagsCount} user ⚑ flags · ${report.evalData.goldensCount} locked golden cases\n`);
    const cl = report.clusters;
    console.log(`  [1] Mid-word ellipsis splits:     ${cl.ellipsisSplits.total.toLocaleString()} hits`);
    console.log(`      Top: ${cl.ellipsisSplits.top.slice(0, 8).map(x => `${x.key}(${x.count})`).join(', ')}`);
    console.log(`  [2] Stylized spellings/elongated: ${cl.stylizedSpellings.total.toLocaleString()} hits`);
    console.log(`      Top: ${cl.stylizedSpellings.top.slice(0, 8).map(x => `${x.key}(${x.count})`).join(', ')}`);
    console.log(`  [3] Katakana emphasis slang:      ${cl.katakanaEmphasis.total.toLocaleString()} hits`);
    console.log(`      Top: ${cl.katakanaEmphasis.top.slice(0, 8).map(x => `${x.key}(${x.count})`).join(', ')}`);
    console.log(`  [4] Compound verbs (wholesale):   ${cl.compoundVerbs.total.toLocaleString()} hits (${cl.compoundVerbs.unique} unique)`);
    console.log(`      Top: ${cl.compoundVerbs.top.slice(0, 8).map(x => `${x.key}(${x.count})`).join(', ')}`);
    console.log(`  [5] Suspicious kana-tail lemmas:  ${cl.suspiciousLemmas.total} unique`);
    console.log(`      Top: ${cl.suspiciousLemmas.top.slice(0, 8).map(x => `${x.key}(${x.count})`).join(', ')}`);
    console.log(`  [6] Break-cut timing candidates:  ${cl.breakCutEpisodes.total} episodes across ${cl.breakCutEpisodes.top.length} shows`);
    console.log(`      Top: ${cl.breakCutEpisodes.top.slice(0, 6).map(x => `${x.key}(${x.count}ep, ${x.sample})`).join(', ')}`);
    if (report.golden) {
      const g = report.golden;
      console.log(`\n  [GOLDEN] ${g.passed}/${g.total} passed (${g.failed} failed)`);
      for (const f of g.failures) console.log(`    [FAIL] ${f.id}: ${f.note} -> ${f.detail}`);
    }
    console.log('');
  }

  if (exitCode !== 0) process.exit(exitCode);
}
