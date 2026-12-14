#!/usr/bin/env node
/**
 * Sango Golden AI Subtitle Intelligence & Teacher–Student Eval Engine (`scripts/sango-golden-eval.mjs`)
 * Zero external npm dependencies.
 *
 * Implements ROADMAP Section 6 (Phases A–C):
 *   1. `mine-canary`: Mines a stratified 200-cue Golden Canary (`data/eval/golden_canary.jsonl`)
 *      from real subtitles across all 20 shows (8 strata × 25 cues, with ±2 dialogue context lines).
 *   2. `run-teacher`: Runs Gemini Teacher (`gemini-3.5-flash-lite` / `gemini-3-flash-preview`) over
 *      context-window batches with strict JSON schema + caching/resume (`data/eval/canary_teacher.jsonl`).
 *   3. `diff`: Runs Sango's live Rust Student (`/api/tokenize`) against every Canary cue, aligns
 *      Student vs. Teacher by character span, scores per-stratum Lemma/Segmentation/Reading accuracy,
 *      clusters every disagreement, and computes each bug's real blast radius across all 912 subtitles!
 *   4. `all`: Runs mine-canary (if missing) -> run-teacher -> diff end-to-end and writes
 *      `data/eval/canary_report.json` + `data/eval/canary_report.md`.
 *
 * Usage:
 *   node scripts/sango-golden-eval.mjs [mine-canary|run-teacher|diff|all] [--force] [--limit N] [--model M] [--live URL]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MEDIA_DIR = path.join(ROOT, 'media');
const EVAL_DIR = path.join(ROOT, 'data', 'eval');
const SECRETS_PATH = path.join(ROOT, 'data', 'secrets.json');
const CANARY_PATH = path.join(EVAL_DIR, 'golden_canary.jsonl');
const TEACHER_PATH = path.join(EVAL_DIR, 'canary_teacher.jsonl');
const REPORT_JSON_PATH = path.join(EVAL_DIR, 'canary_report.json');
const REPORT_MD_PATH = path.join(EVAL_DIR, 'canary_report.md');

function setPaths(setName = 'canary') {
  if (setName === 'hard') {
    return {
      name: 'hard',
      cuesPath: path.join(EVAL_DIR, 'hard_1k.jsonl'),
      teacherPath: path.join(EVAL_DIR, 'hard_teacher.jsonl'),
      reportJsonPath: path.join(EVAL_DIR, 'hard_report.json'),
      reportMdPath: path.join(EVAL_DIR, 'hard_report.md'),
    };
  }
  return {
    name: 'canary',
    cuesPath: CANARY_PATH,
    teacherPath: TEACHER_PATH,
    reportJsonPath: REPORT_JSON_PATH,
    reportMdPath: REPORT_MD_PATH,
  };
}

const DEFAULT_LIVE = 'http://127.0.0.1:41937';
const DEFAULT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'];

// ---------------- Subtitle Parser (SRT + ASS, zero deps) ----------------

function cleanSubText(raw) {
  let s = String(raw || '');
  // Strip ASS override tags {\...}
  s = s.replace(/\{[^}]*\}/g, '');
  // Strip HTML tags <i>, <ruby>, <rt>...</rt>
  s = s.replace(/<rt>[^<]*<\/rt>/gi, '').replace(/<[^>]+>/g, '');
  // ASS linebreaks \N \n \h
  s = s.replace(/\\N|\\n/g, ' ').replace(/\\h/g, ' ');
  s = s.replace(/\r/g, '').replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

function parseSubtitleCues(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }
  const cues = [];
  if (filePath.endsWith('.srt')) {
    const blocks = raw.replace(/^\uFEFF/, '').split(/\r?\n\r?\n+/);
    for (const blk of blocks) {
      const lines = blk.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const tIdx = lines.findIndex(l => l.includes('-->'));
      if (tIdx < 0) continue;
      const text = cleanSubText(lines.slice(tIdx + 1).join(' '));
      if (text && /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(text)) {
        cues.push({ text, time: lines[tIdx].split('-->')[0].trim() });
      }
    }
  } else if (filePath.endsWith('.ass') || filePath.endsWith('.ssa')) {
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith('Dialogue:')) continue;
      // Format: Dialogue: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
      const parts = line.slice(9).split(',');
      if (parts.length < 10) continue;
      const style = (parts[3] || '').toLowerCase();
      if (/sign|op|ed|karaoke|lyric|title|note/.test(style)) continue;
      const rawText = parts.slice(9).join(',');
      if (/\\p[1-9]/.test(rawText)) continue; // ASS vector drawing
      const text = cleanSubText(rawText);
      if (text && /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(text)) {
        cues.push({ text, time: parts[1].trim() });
      }
    }
  }
  return cues;
}

function listAllSubtitleFiles() {
  const out = [];
  if (!fs.existsSync(MEDIA_DIR)) return out;
  for (const slug of fs.readdirSync(MEDIA_DIR).sort()) {
    const showDir = path.join(MEDIA_DIR, slug);
    if (!fs.statSync(showDir).isDirectory()) continue;
    for (const f of fs.readdirSync(showDir).sort()) {
      if (f.startsWith('.')) continue;
      if (f.endsWith('.srt') || f.endsWith('.ass')) {
        out.push({ slug, file: f, fullPath: path.join(showDir, f) });
      }
    }
  }
  return out;
}

// ---------------- Deterministic Seeded PRNG ----------------

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleSeeded(arr, seed) {
  const rng = mulberry32(seed);
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------- 1. Stratified 200-Cue Golden Canary Miner ----------------

const STRATA = [
  'hiragana_dense',
  'stylized_shout',
  'ellipsis_split',
  'katakana_loan_or_name',
  'colloquial_contraction',
  'compound_or_idiom',
  'honorific_and_names',
  'random_control',
];

function classifyStrata(text) {
  const jpChars = text.replace(/[^\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/g, '');
  if (jpChars.length < 6 || jpChars.length > 48) return [];
  // Skip pure Chinese/English/credit lines
  if (/[\u4E00-\u9FFF]{5,}/.test(text) && !/[\u3040-\u309F]/.test(text)) return [];
  const tags = [];

  const hiraCount = (text.match(/[\u3040-\u309F]/g) || []).length;
  const kanjiCount = (text.match(/[\u4E00-\u9FFF]/g) || []).length;
  if (hiraCount >= 10 && kanjiCount <= 1) tags.push('hiragana_dense');

  if (/[一-龯ぁ-ん][ぁ-ん]?[ー〜～]+[っッ]?|[ぁ-ん]{2,}[ぁぃぅぇぉ]{2,}|ちげ[えぇ]|すげ[えぇ]|やべ[えぇ]|てめ[えぇ]|うるせ[えぇ]/.test(text)) {
    tags.push('stylized_shout');
  }
  if (/[ぁ-んァ-ン一-龯]{1,3}(?:…+|\.{2,3})[ぁ-んァ-ン一-龯]{1,3}/.test(text)) {
    tags.push('ellipsis_split');
  }
  if (/[\u30A1-\u30F6ー]{3,}/.test(text)) {
    tags.push('katakana_loan_or_name');
  }
  if (/(?:ちゃっ|じゃっ|ちまっ|とく|どく|んじゃね|つまんな|たまんな|すいません|なさい|やがる|ってば|わけね|なれね|いける|どうし|こうし)/.test(text)) {
    tags.push('colloquial_contraction');
  }
  if (/(?:取り|思い|追い|引き|飛び|巻き|吹き|押し|打ち|切り)[ぁ-ん一-龯]{0,2}(?:込|出|合|切|返|直|戻|抜|続|始|終|付|去|残)|ことにな|ことにし|かもしれ|気がつ|仕方な/.test(text)) {
    tags.push('compound_or_idiom');
  }
  if (/[一-龯ァ-ンぁ-ん]{2,5}(?:さん|くん|ちゃん|様|さま|殿|先輩|先生|団長)/.test(text)) {
    tags.push('honorific_and_names');
  }
  return tags;
}

function mineCanary(perStratum = 25) {
  const files = listAllSubtitleFiles();
  // Sample up to 3 episodes evenly per show for broad 20-show coverage
  const byShow = new Map();
  for (const f of files) {
    if (!byShow.has(f.slug)) byShow.set(f.slug, []);
    byShow.get(f.slug).push(f);
  }
  const sampledFiles = [];
  for (const [, list] of byShow) {
    const step = Math.max(1, Math.floor(list.length / 4));
    for (let i = 0; i < list.length && sampledFiles.filter(x => x.slug === list[0].slug).length < 4; i += step) {
      sampledFiles.push(list[i]);
    }
  }

  const buckets = new Map(STRATA.map(s => [s, []]));
  const allClean = [];

  for (const sf of sampledFiles) {
    const cues = parseSubtitleCues(sf.fullPath);
    for (let idx = 0; idx < cues.length; idx++) {
      const c = cues[idx];
      const text = c.text;
      if (text.length < 6 || text.length > 52) continue;
      if (!/[\u3040-\u309F]/.test(text)) continue; // must contain hiragana (filters Chinese/credits)
      const prev1 = idx > 0 ? cues[idx - 1].text : '';
      const next1 = idx + 1 < cues.length ? cues[idx + 1].text : '';
      const rec = {
        anime_id: sf.slug,
        file: sf.file,
        cue_idx: idx,
        time: c.time,
        prev_text: prev1,
        text,
        next_text: next1,
      };
      allClean.push(rec);
      for (const st of classifyStrata(text)) {
        buckets.get(st).push(rec);
      }
    }
  }

  // Pick balanced across shows inside each stratum, deduplicated by exact text
  const seenText = new Set();
  const canary = [];
  let seq = 1;

  for (const st of STRATA) {
    const pool = st === 'random_control'
      ? shuffleSeeded(allClean, 20261209)
      : shuffleSeeded(buckets.get(st) || [], 20261209 + st.length * 131);

    // Round-robin across shows for max diversity
    const perShow = new Map();
    for (const item of pool) {
      if (!perShow.has(item.anime_id)) perShow.set(item.anime_id, []);
      perShow.get(item.anime_id).push(item);
    }
    const showKeys = shuffleSeeded([...perShow.keys()], 99 + st.length);
    let picked = 0;
    let round = 0;
    while (picked < perStratum && round < 40) {
      let progress = false;
      for (const sk of showKeys) {
        if (picked >= perStratum) break;
        const arr = perShow.get(sk);
        while (arr && arr.length) {
          const cand = arr.shift();
          if (seenText.has(cand.text)) continue;
          seenText.add(cand.text);
          canary.push({
            id: `c${String(seq++).padStart(3, '0')}`,
            stratum: st,
            ...cand,
          });
          picked++;
          progress = true;
          break;
        }
      }
      if (!progress) break;
      round++;
    }
  }

  fs.mkdirSync(EVAL_DIR, { recursive: true });
  fs.writeFileSync(CANARY_PATH, canary.map(c => JSON.stringify(c)).join('\n') + '\n', 'utf8');
  console.log(`Mined ${canary.length} stratified Canary cues across ${byShow.size} shows -> ${path.relative(ROOT, CANARY_PATH)}`);
  const counts = {};
  for (const c of canary) counts[c.stratum] = (counts[c.stratum] || 0) + 1;
  console.log('Strata:', counts);
  return canary;
}

// ---------------- 2. Gemini Teacher Runner (Sliding Context Batches) ----------------

function loadGeminiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  if (fs.existsSync(SECRETS_PATH)) {
    const sec = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8'));
    if (sec.gemini_api_key) return String(sec.gemini_api_key).trim();
  }
  throw new Error('No Gemini API key found in GEMINI_API_KEY or data/secrets.json');
}

function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

const TEACHER_SYSTEM_PROMPT = `You are a master Japanese linguist & lexicographer building a ground-truth evaluation dataset for a Japanese immersion dictionary & morphological parser (JMdict + Sudachi/Yomitan style).

For each numbered anime/drama subtitle item (given with show slug, previous line, target line, and next line for scene context):
Analyze ONLY the target line ("text") and output EVERY meaningful Japanese content word (nouns, verbs, i-adjectives, na-adjectives, adverbs, expressions, proper names) in left-to-right order.

STRICT RULES:
1. Omit pure grammar particles (は, が, を, に, で, と, も, の, へ, から, まで, より, か, よ, ね, な, わ, ぞ, ぜ, さ, って, けど, なら, ば, て, で), standalone copulas/auxiliaries (だ, です, ます, た, ない, れる, られる, せる, させる), and punctuation/brackets/speaker tags like （エミ）.
2. "surface": MUST be the EXACT contiguous substring from "text" (including conjugations, elongated anime shouts like "行けーっ", colloquial contractions like "なれねえ" / "すいません" / "たまんない", or mid-word ellipses like "たす…けて").
3. "lemma": The canonical JMdict dictionary headword in its standard written form (e.g. "行く" for "行けーっ", "なる" for "強くなれねえ", "止める" or "やめる" for "やめなさい", "すみません" for "すいません", "たまらない" for "たまんない", "助ける" for "たす…けて", "どう" for "どうして/どうした" or "どうして" as adverb — NEVER a bogus homophone like "動詞" for "どうした" or "車道" for "シャドウ" or "人出" for "ヒトデ"!).
   - For usually-kana words ('uk') or katakana loanwords/animals/names, keep their authentic kana/katakana headword (e.g. "シャドウ" or "シャドー", "ヒトデ", "セッケ", "すごい" or "凄い", "やばい", "つまらない").
   - For character/person/place proper names, set "pos": "固有名詞" and keep the exact name as "lemma".
4. "reading": The authentic hiragana reading of "surface" IN THIS EXACT CONTEXT (e.g. "いけーっ" for "行けーっ", NOT "ぎょう").
5. "pos": One of: "名詞", "動詞", "形容詞", "形容動詞", "副詞", "感動詞", "表現", "固有名詞".

Return ONLY a JSON object: { "items": [ { "id": "c001", "tokens": [ { "surface": "...", "lemma": "...", "reading": "...", "pos": "..." } ] } ] }`;

async function callGeminiBatch(batch, apiKey, models) {
  const userPayload = batch.map(c => ({
    id: c.id,
    show: c.anime_id,
    prev: c.prev_text || '',
    text: c.text,
    next: c.next_text || '',
  }));
  const reqBody = JSON.stringify({
    systemInstruction: { parts: [{ text: TEACHER_SYSTEM_PROMPT }] },
    contents: [{ parts: [{ text: JSON.stringify(userPayload) }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.0,
      maxOutputTokens: 8192,
    },
  });

  let lastErr = '';
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 35000);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: reqBody,
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          const errTxt = await res.text().catch(() => '');
          lastErr = `${model} HTTP ${res.status}: ${errTxt.slice(0, 120)}`;
          if (res.status === 429 || res.status === 503) {
            await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
            continue;
          }
          break;
        }
        const data = await res.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
        const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
        const parsed = JSON.parse(cleanJson);
        const items = Array.isArray(parsed) ? parsed : (parsed.items || []);
        if (!Array.isArray(items) || items.length === 0) {
          lastErr = `${model} returned empty items`;
          continue;
        }
        return { model, items, usage: data.usageMetadata || null };
      } catch (e) {
        clearTimeout(timer);
        lastErr = `${model} ${e.name}: ${e.message}`;
      }
    }
  }
  throw new Error(`All Teacher models failed: ${lastErr}`);
}

async function mineHardSet({ targetCount = 1000, liveUrl = DEFAULT_LIVE } = {}) {
  const paths = setPaths('hard');
  const existingCanaryTexts = new Set(readJsonl(CANARY_PATH).map(c => c.text));
  const files = listAllSubtitleFiles();
  const byShow = new Map();
  for (const f of files) {
    if (!byShow.has(f.slug)) byShow.set(f.slug, []);
    byShow.get(f.slug).push(f);
  }

  // Gather diverse candidate pool (~4,500 interesting lines evenly across all 20 shows, zero overlap with Canary)
  const pool = [];
  const seenText = new Set(existingCanaryTexts);
  for (const [slug, list] of byShow) {
    const step = Math.max(1, Math.floor(list.length / 8));
    const showCands = [];
    for (let fi = 0; fi < list.length && showCands.length < 300; fi += step) {
      const sf = list[fi];
      const cues = parseSubtitleCues(sf.fullPath);
      for (let idx = 0; idx < cues.length; idx++) {
        const text = cues[idx].text;
        if (text.length < 7 || text.length > 52) continue;
        if (!/[\u3040-\u309F]/.test(text)) continue;
        if (seenText.has(text)) continue;
        const tags = classifyStrata(text);
        const hasReadingTrap = /[何時方間大人上下手目気心声話日本]|一日|二人|一人|今日|明日|昨日|人気/.test(text);
        const hasDialectOrColloq = /っしょ|やがる|ちまう|へん|ねん|やん|んね|てめ|すげ|やべ|あかん|じゃね|ってば|っつう|んだろ|だろ/.test(text);
        if (!tags.length && !hasReadingTrap && !hasDialectOrColloq) continue;
        seenText.add(text);
        showCands.push({
          anime_id: slug,
          file: sf.file,
          cue_idx: idx,
          time: cues[idx].time,
          prev_text: idx > 0 ? cues[idx - 1].text : '',
          text,
          next_text: idx + 1 < cues.length ? cues[idx + 1].text : '',
          stratum: tags[0] || (hasDialectOrColloq ? 'colloquial_contraction' : 'reading_trap'),
          preScore: tags.length + (hasReadingTrap ? 1 : 0) + (hasDialectOrColloq ? 2 : 0),
        });
      }
    }
    const picked = shuffleSeeded(showCands, 20261209 + slug.length * 37)
      .sort((a, b) => b.preScore - a.preScore)
      .slice(0, 220);
    pool.push(...picked);
  }

  console.log(`Active-learning pre-scan: scoring ${pool.length} candidate cues through live Rust Student (${liveUrl})...`);
  // Batch-tokenize 40 lines per request separated by newline for ultra-fast Student uncertainty scoring!
  const CHUNK = 40;
  for (let i = 0; i < pool.length; i += CHUNK) {
    const chunk = pool.slice(i, i + CHUNK);
    const joined = chunk.map(c => c.text.replace(/\n/g, ' ')).join('\n');
    const allToks = await tokenizeWithStudent(liveUrl, joined);
    // Split tokens back by newline token
    const linesToks = [[]];
    for (const t of allToks) {
      if (t.surface === '\n') linesToks.push([]);
      else linesToks[linesToks.length - 1].push(t);
    }
    for (let j = 0; j < chunk.length; j++) {
      const c = chunk[j];
      const toks = linesToks[j] || [];
      let u = c.preScore;
      const reasons = [];
      for (let k = 0; k < toks.length; k++) {
        const t = toks[k];
        if (t.annotation) continue;
        const surf = t.surface || '';
        const lem = t.lemma || '';
        // 1. Pure katakana mapped to kanji lemma (homophone hijack risk!)
        if (/^[\u30A1-\u30F6ー]{2,}$/.test(surf) && hasKanji(lem)) {
          u += 4; reasons.push('kata->kanji');
        }
        // 2. Pure hiragana (>=2ch) mapped to kanji lemma not in text (homophone risk!)
        if (/^[\u3040-\u309F]{2,}$/.test(surf) && hasKanji(lem) && !c.text.includes(lem[0]) && !t.ignore) {
          u += 3; reasons.push('hira->kanji');
        }
        // 3. 1-char kanji noun followed by 1-2ch hiragana interjection/particle/noun (shattered verb/shout!)
        if (k + 1 < toks.length && surf.length === 1 && hasKanji(surf) && t.pos === '名詞') {
          const n = toks[k + 1];
          if (/^[\u3040-\u309Fー〜～]{1,3}$/.test(n.surface || '') && ['感動詞', 'フィラー', '名詞'].includes(n.pos)) {
            u += 5; reasons.push('kanji+kana_frag');
          }
        }
        // 4. Two adjacent 1-char hiragana non-particle tokens (fractured word!)
        if (k + 1 < toks.length && surf.length === 1 && /^[\u3040-\u309F]$/.test(surf) && !['助詞', '助動詞'].includes(t.pos)) {
          const n = toks[k + 1];
          if ((n.surface || '').length === 1 && /^[\u3040-\u309F]$/.test(n.surface || '') && !['助詞', '助動詞'].includes(n.pos)) {
            u += 3; reasons.push('1ch+1ch_frag');
          }
        }
        // 5. Unbridged ellipsis between Japanese chars
        if ((surf === '…' || surf === '..' || surf === '...') && k > 0 && k + 1 < toks.length) {
          if (/[\u3040-\u309F\u4E00-\u9FFF]/.test(toks[k - 1].surface || '') && /[\u3040-\u309F\u4E00-\u9FFF]/.test(toks[k + 1].surface || '')) {
            u += 3; reasons.push('ellipsis');
          }
        }
        // 6. Elongation or small-kana tail
        if (/[ー〜～ぁぃぅぇぉ]$/.test(surf) && /[\u3040-\u309F\u4E00-\u9FFF]/.test(surf)) {
          u += 2; reasons.push('elong');
        }
      }
      c.uncertainty = u;
      c.signals = [...new Set(reasons)].slice(0, 4);
    }
  }

  // Pick top targetCount balanced across shows (max 65 per show)
  pool.sort((a, b) => b.uncertainty - a.uncertainty);
  const perShowCount = new Map();
  const selected = [];
  let seq = 1;
  for (const c of pool) {
    if (selected.length >= targetCount) break;
    const sc = perShowCount.get(c.anime_id) || 0;
    if (sc >= Math.ceil((targetCount / Math.max(1, byShow.size)) * 1.35)) continue;
    perShowCount.set(c.anime_id, sc + 1);
    const { preScore, ...clean } = c;
    selected.push({ id: `h${String(seq++).padStart(4, '0')}`, ...clean });
  }

  fs.mkdirSync(EVAL_DIR, { recursive: true });
  fs.writeFileSync(paths.cuesPath, selected.map(c => JSON.stringify(c)).join('\n') + '\n', 'utf8');
  const bySt = {};
  for (const c of selected) bySt[c.stratum] = (bySt[c.stratum] || 0) + 1;
  console.log(`Mined ${selected.length} high-uncertainty active-learning cues across ${perShowCount.size} shows -> ${path.relative(ROOT, paths.cuesPath)}`);
  console.log('Strata:', bySt);
  return selected;
}

async function runTeacher({ setName = 'canary', force = false, limit = 0, modelOverride = '' } = {}) {
  const paths = setPaths(setName);
  if (!fs.existsSync(paths.cuesPath)) {
    if (setName === 'hard') await mineHardSet();
    else mineCanary();
  }
  let canary = readJsonl(paths.cuesPath);
  if (limit > 0) canary = canary.slice(0, limit);

  const existing = force ? new Map() : new Map(readJsonl(paths.teacherPath).map(r => [r.id, r]));
  const todo = canary.filter(c => !existing.has(c.id));
  if (todo.length === 0) {
    console.log(`Teacher cache already complete for [${setName}] (${existing.size}/${canary.length} cues). Use --force to re-run.`);
    return [...existing.values()];
  }

  const apiKey = loadGeminiKey();
  const models = modelOverride ? [modelOverride, ...DEFAULT_MODELS.filter(m => m !== modelOverride)] : DEFAULT_MODELS;
  const BATCH_SIZE = setName === 'hard' ? 12 : 10;
  const CONCURRENCY = setName === 'hard' ? 5 : 3;
  const batches = [];
  for (let i = 0; i < todo.length; i += BATCH_SIZE) {
    batches.push(todo.slice(i, i + BATCH_SIZE));
  }

  console.log(`Running Gemini Teacher [${setName}] on ${todo.length} cues (${batches.length} batches, concurrency=${CONCURRENCY}, models=${models.join(' -> ')})...`);
  let doneCount = 0;
  let totalInTok = 0;
  let totalOutTok = 0;
  let cursor = 0;

  async function worker() {
    while (true) {
      const myIdx = cursor++;
      if (myIdx >= batches.length) break;
      const batch = batches[myIdx];
      const byId = new Map(batch.map(c => [c.id, c]));
      try {
        const res = await callGeminiBatch(batch, apiKey, models);
        if (res.usage) {
          totalInTok += res.usage.promptTokenCount || 0;
          totalOutTok += res.usage.candidatesTokenCount || 0;
        }
        for (const it of res.items) {
          if (!it || !it.id || !byId.has(it.id)) continue;
          const rec = {
            id: it.id,
            model: res.model,
            tokens: Array.isArray(it.tokens) ? it.tokens : [],
          };
          existing.set(it.id, rec);
        }
        doneCount += batch.length;
        // Persist incrementally so crashes never lose work
        const ordered = canary.map(c => existing.get(c.id)).filter(Boolean);
        fs.writeFileSync(paths.teacherPath, ordered.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');
        if (doneCount % 60 < BATCH_SIZE || myIdx === batches.length - 1 || setName === 'canary') {
          process.stdout.write(`  [${Math.min(doneCount, todo.length)}/${todo.length}] batch ${myIdx + 1}/${batches.length} ok (${res.model})\n`);
        }
      } catch (e) {
        console.error(`  [ERR] batch ${myIdx + 1}: ${e.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, () => worker()));
  const finalOrdered = canary.map(c => existing.get(c.id)).filter(Boolean);
  fs.writeFileSync(paths.teacherPath, finalOrdered.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  console.log(`Teacher [${setName}] complete: ${finalOrdered.length}/${canary.length} cues cached | tokens in=${totalInTok} out=${totalOutTok}`);
  return finalOrdered;
}

// ---------------- 3. Span-Aligned Student vs. Teacher Diff + Corpus Blast Radius ----------------

function kataToHira(s) {
  return String(s || '').replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

function isPureKana(s) {
  return /^[\u3040-\u309F\u30A0-\u30FFー〜～]+$/.test(String(s || ''));
}

function hasKanji(s) {
  return /[\u4E00-\u9FFF]/.test(String(s || ''));
}

function attachSpans(text, tokens) {
  const out = [];
  let pos = 0;
  for (const t of tokens) {
    const surf = String(t.surface || '');
    if (!surf) continue;
    let idx = text.indexOf(surf, pos);
    if (idx < 0) idx = text.indexOf(surf, Math.max(0, pos - 4));
    if (idx < 0) continue;
    out.push({ ...t, start: idx, end: idx + surf.length });
    pos = idx + surf.length;
  }
  return out;
}

// Benign orthographic/convention equivalences that are NOT parser errors:
// e.g. `すごい` vs `凄い`, `やめる` vs `止める`, `だめ` vs `駄目`, `わかる` vs `分かる`, `シャドウ` vs `シャドー`,
// `ある` vs `有る`, `いる` vs `居る`, `する` vs `為る`, `なる` vs `成る`, `みる` vs `見る`, `いい` vs `良い`/`よい`.
const BENIGN_LEMMA_EQUIV = new Map([
  ['いい', '良い'], ['よい', '良い'], ['良い', '良い'],
  ['すごい', '凄い'], ['凄い', '凄い'],
  ['やめる', '止める'], ['止める', '止める'], ['辞める', '止める'],
  ['だめ', '駄目'], ['駄目', '駄目'],
  ['わかる', '分かる'], ['分かる', '分かる'], ['解る', '分かる'], ['判る', '分かる'],
  ['なる', '成る'], ['成る', '成る'],
  ['ある', '有る'], ['有る', '有る'],
  ['いる', '居る'], ['居る', '居る'],
  ['いく', '行く'], ['行く', '行く'], ['いける', '行ける'], ['行ける', '行ける'],
  ['くる', '来る'], ['来る', '来る'],
  ['みる', '見る'], ['見る', '見る'],
  ['やる', '遣る'], ['遣る', '遣る'],
  ['こと', '事'], ['事', '事'],
  ['もの', '物'], ['物', '物'],
  ['とき', '時'], ['時', '時'],
  ['ひと', '人'], ['人', '人'],
  ['ない', '無い'], ['無い', '無い'],
  ['ほんと', '本当'], ['ほんとう', '本当'], ['ホント', '本当'], ['本当', '本当'],
  ['つまんない', 'つまらない'], ['つまらない', 'つまらない'], ['詰まらない', 'つまらない'], ['詰らない', 'つまらない'],
  ['たまんない', 'たまらない'], ['たまらない', 'たまらない'], ['堪らない', 'たまらない'],
  ['シャドウ', 'シャドー'], ['シャドー', 'シャドー'],
  ['ヒトデ', '海星'], ['海星', '海星'],
  ['うそ', '嘘'], ['ウソ', '嘘'], ['嘘', '嘘'],
  ['ばか', '馬鹿'], ['バカ', '馬鹿'], ['馬鹿', '馬鹿'],
  ['やつ', '奴'], ['ヤツ', '奴'], ['奴', '奴'],
  ['てめえ', '手前'], ['てめぇ', '手前'], ['手前', '手前'],
  ['うるさい', '煩い'], ['煩い', '煩い'],
  ['きれい', '綺麗'], ['キレイ', '綺麗'], ['綺麗', '綺麗'],
  ['うれしい', '嬉しい'], ['嬉しい', '嬉しい'],
  ['かわいい', '可愛い'], ['可愛い', '可愛い'],
  ['かなえる', '叶える'], ['叶える', '叶える'],
  ['あいつ', '彼奴'], ['こいつ', '此奴'], ['そいつ', '其奴'],
  ['ちょっと', '一寸'], ['もう', '最う'], ['まだ', '未だ'], ['とても', '迚も'],
  ['ありがとう', '有難う'], ['すみません', '済みません'], ['ごめん', '御免'],
  ['お前', 'おまえ'], ['おまえ', 'おまえ'], ['俺', 'おれ'], ['僕', 'ぼく'], ['私', 'わたし'],
  ['何', 'なに'], ['なに', 'なに'], ['なん', 'なに'], ['誰', 'だれ'], ['どこ', '何処'], ['いつ', '何時'],
  ['どう', '如何'], ['そう', '然う'], ['こう', '斯う'], ['ああ', '嗚呼'],
  ['みんな', '皆'], ['皆', '皆'], ['すべて', '全て'], ['全て', '全て'],
  ['なぜ', '何故'], ['何故', '何故'], ['どうして', '如何して'],
  ['やっぱり', '矢張り'], ['やはり', '矢張り'], ['たぶん', '多分'], ['多分', '多分'],
  ['きっと', '屹度'], ['ずっと', '直と'], ['もっと', '尤も'], ['ちゃんと', '確と'],
  ['すごい', '凄い'], ['すげえ', '凄い'], ['やばい', 'ヤバい'], ['マジ', 'まじ'],
  ['むり', '無理'], ['ムリ', '無理'], ['無理', '無理'],
  ['むだ', '無駄'], ['ムダ', '無駄'], ['無駄', '無駄'],
  ['かっこいい', '格好いい'], ['カッコいい', '格好いい'], ['格好いい', '格好いい'], ['格好良い', '格好いい'],
  ['かっこわるい', '格好悪い'], ['カッコ悪い', '格好悪い'], ['格好悪い', '格好悪い'],
]);

function normLemma(l) {
  const t = String(l || '').trim();
  return BENIGN_LEMMA_EQUIV.get(t) || t;
}

function lemmasEquivalent(stuTok, teaTok) {
  const s = normLemma(stuTok.lemma);
  const t = normLemma(teaTok.lemma);
  if (s === t) return true;
  if (kataToHira(s) === kataToHira(t)) return true;
  // Same reading AND one is kana version of the other (usually-kana convention difference)
  const sr = kataToHira(stuTok.reading || stuTok.surface);
  const tr = kataToHira(teaTok.reading || teaTok.surface);
  if (isPureKana(stuTok.lemma) && hasKanji(teaTok.lemma) && kataToHira(stuTok.lemma) === tr) return true;
  if (isPureKana(teaTok.lemma) && hasKanji(stuTok.lemma) && kataToHira(teaTok.lemma) === sr) return true;
  return false;
}

export function pct(matches, total) {
  return total > 0 ? Number(((matches / total) * 100).toFixed(2)) : null;
}

export function formatPct(value) {
  return value == null ? 'N/A' : `${value}%`;
}

export function scoreAlignment(overlapping, teacher) {
  const exact = overlapping.find(s => s.start === teacher.start && s.end === teacher.end);
  // A matching start and lemma also accommodates an absorbed auxiliary (食べていた vs 食べて).
  const stem = overlapping.some(s => s.start === teacher.start && lemmasEquivalent(s, teacher));
  const properName = teacher.pos === '固有名詞' && overlapping.length > 0 &&
    overlapping.every(s => s.surface === teacher.surface || s.ignore || s.sub_pos === '固有名詞' || teacher.surface.includes(s.surface));
  return { exact, spanMatch: Boolean(exact) || stem, lemmaMatch: stem || properName };
}

async function tokenizeWithStudent(liveUrl, text) {
  const res = await fetch(`${liveUrl}/api/tokenize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`/api/tokenize HTTP ${res.status}`);
  const data = await res.json();
  return data.tokens || [];
}

function scanCorpusFrequencyMap() {
  // Fast scan across ALL baked .tokens/*.json OR raw subtitles to estimate real library blast radius!
  const lemmaCounts = new Map();
  const surfaceCounts = new Map();
  const files = listAllSubtitleFiles();
  let totalLines = 0;
  const allTexts = [];
  for (const f of files) {
    const cues = parseSubtitleCues(f.fullPath);
    totalLines += cues.length;
    for (const c of cues) allTexts.push(c.text);
  }
  return { totalFiles: files.length, totalLines, allTexts, lemmaCounts, surfaceCounts };
}

async function runDiff({ setName = 'canary', liveUrl = DEFAULT_LIVE, limit = 0 } = {}) {
  const paths = setPaths(setName);
  const canaryAll = readJsonl(paths.cuesPath);
  const teacherMap = new Map(readJsonl(paths.teacherPath).map(r => [r.id, r]));
  const canary = (limit > 0 ? canaryAll.slice(0, limit) : canaryAll).filter(c => teacherMap.has(c.id));
  if (canary.length === 0) {
    throw new Error(`No Teacher-annotated [${setName}] cues found. Run \`run-teacher --set ${setName}\` first.`);
  }

  console.log(`Diffing live Rust Student (${liveUrl}) vs. Gemini Teacher [${setName}] on ${canary.length} cues...`);
  const stratumStats = {};
  for (const st of STRATA) {
    stratumStats[st] = { cues: 0, tokens: 0, exactSpan: 0, lemmaOk: 0, readingOk: 0, readingTotal: 0, misses: 0 };
  }

  const disagreements = [];
  let totalTokens = 0, exactSpanOk = 0, lemmaOk = 0, readingOk = 0, readingTotal = 0;

  for (const c of canary) {
    const stuRaw = await tokenizeWithStudent(liveUrl, c.text);
    const stu = attachSpans(c.text, stuRaw);
    const tea = attachSpans(c.text, teacherMap.get(c.id).tokens || []);
    const st = stratumStats[c.stratum] || (stratumStats[c.stratum] = { cues: 0, tokens: 0, exactSpan: 0, lemmaOk: 0, readingOk: 0, readingTotal: 0, misses: 0 });
    st.cues++;

    for (const tt of tea) {
      // Skip pure punctuation or single-char non-kanji noise if Teacher accidentally emitted one
      if (!/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(tt.surface)) continue;
      if (tt.surface.length === 1 && !hasKanji(tt.surface)) continue;

      totalTokens++;
      st.tokens++;

      // Find all Student tokens overlapping Teacher's character span [tt.start, tt.end)
      const overlapping = stu.filter(s => s.start < tt.end && s.end > tt.start);
      const { exact, spanMatch, lemmaMatch } = scoreAlignment(overlapping, tt);
      if (spanMatch) {
        exactSpanOk++;
        st.exactSpan++;
      }

      // Score readings independently, even when the lemma at the same span is wrong.
      if (exact && hasKanji(tt.surface) && tt.reading) {
        readingTotal++;
        st.readingTotal++;
        const sr = kataToHira(exact.reading || '').replace(/[ー〜～っッ]+$/g, '');
        const tr = kataToHira(tt.reading || '').replace(/[ー〜～っッ]+$/g, '');
        if (sr === tr || sr.startsWith(tr.slice(0, 2))) {
          readingOk++;
          st.readingOk++;
        } else {
          disagreements.push({
            id: c.id,
            stratum: c.stratum,
            anime_id: c.anime_id,
            text: c.text,
            kind: 'WRONG_READING',
            teacher_surface: tt.surface,
            teacher_lemma: tt.lemma,
            teacher_reading: tt.reading,
            teacher_pos: tt.pos,
            student_surfaces: [exact.surface],
            student_lemmas: [exact.lemma],
            student_readings: [exact.reading],
          });
        }
      }

      if (lemmaMatch) {
        lemmaOk++;
        st.lemmaOk++;
      } else {
        st.misses++;
        let kind = 'WRONG_LEMMA';
        if (overlapping.length > 1) kind = 'OVER_SPLIT';
        else if (overlapping.length === 1 && (overlapping[0].start < tt.start || overlapping[0].end > tt.end)) kind = 'OVER_MERGE';
        else if (tt.pos === '固有名詞') kind = 'PROPER_NAME_LEAK';
        else if (/^[\u30A1-\u30F6ー]+$/.test(tt.surface) && overlapping[0] && hasKanji(overlapping[0].lemma)) kind = 'KATAKANA_CORRUPTION';
        else if (tt.surface.includes('…') || tt.surface.includes('..')) kind = 'ELLIPSIS_BREAK';
        else if (overlapping.some(s => lemmasEquivalent(s, tt))) kind = 'SPAN_DRIFT';

        disagreements.push({
          id: c.id,
          stratum: c.stratum,
          anime_id: c.anime_id,
          text: c.text,
          kind,
          teacher_surface: tt.surface,
          teacher_lemma: tt.lemma,
          teacher_reading: tt.reading || '',
          teacher_pos: tt.pos || '',
          student_surfaces: overlapping.map(s => s.surface),
          student_lemmas: overlapping.map(s => s.lemma),
          student_readings: overlapping.map(s => s.reading),
        });
      }
    }
  }

  // Cluster disagreements by (kind, student_lemmas -> teacher_lemma) and estimate real corpus blast radius!
  const corpus = scanCorpusFrequencyMap();
  const clustersMap = new Map();
  for (const d of disagreements) {
    const sig = `${d.kind}::${d.student_surfaces.join('+')}->${d.student_lemmas.join('+')}::${d.teacher_lemma}`;
    let cl = clustersMap.get(sig);
    if (!cl) {
      // Count how many real subtitle lines across all 912 episodes contain this exact surface substring!
      const probe = d.teacher_surface;
      let corpusHits = 0;
      if (probe.length >= 2) {
        for (const ln of corpus.allTexts) {
          if (ln.includes(probe)) corpusHits++;
        }
      }
      cl = {
        kind: d.kind,
        teacher_surface: d.teacher_surface,
        teacher_lemma: d.teacher_lemma,
        teacher_reading: d.teacher_reading,
        teacher_pos: d.teacher_pos,
        student_surfaces: d.student_surfaces,
        student_lemmas: d.student_lemmas,
        student_readings: d.student_readings,
        canary_count: 0,
        corpus_line_hits: corpusHits,
        examples: [],
      };
      clustersMap.set(sig, cl);
    }
    cl.canary_count++;
    if (cl.examples.length < 3) {
      cl.examples.push({ id: d.id, show: d.anime_id, stratum: d.stratum, text: d.text });
    }
  }

  const clusters = [...clustersMap.values()].sort(
    (a, b) => (b.canary_count * 50 + b.corpus_line_hits) - (a.canary_count * 50 + a.corpus_line_hits),
  );

  const rc = stratumStats.random_control || { tokens: 0, lemmaOk: 0, exactSpan: 0 };

  const report = {
    generated_at: new Date().toISOString(),
    corpus_files: corpus.totalFiles,
    corpus_lines: corpus.totalLines,
    canary_cues: canary.length,
    total_content_tokens: totalTokens,
    overall: {
      lemma_accuracy_pct: pct(lemmaOk, totalTokens),
      segmentation_agreement_pct: pct(exactSpanOk, totalTokens),
      kanji_reading_accuracy_pct: pct(readingOk, readingTotal),
      unbiased_random_lemma_pct: pct(rc.lemmaOk, rc.tokens),
      unbiased_random_span_pct: pct(rc.exactSpan, rc.tokens),
      disagreement_count: disagreements.length,
    },
    by_stratum: Object.fromEntries(
      Object.entries(stratumStats).map(([k, v]) => [
        k,
        {
          cues: v.cues,
          tokens: v.tokens,
          lemma_pct: pct(v.lemmaOk, v.tokens),
          span_pct: pct(v.exactSpan, v.tokens),
          reading_pct: pct(v.readingOk, v.readingTotal),
          misses: v.misses,
        },
      ]),
    ),
    by_kind: disagreements.reduce((acc, d) => { acc[d.kind] = (acc[d.kind] || 0) + 1; return acc; }, {}),
    top_clusters: clusters.slice(0, 60),
  };

  fs.writeFileSync(paths.reportJsonPath, JSON.stringify(report, null, 2), 'utf8');

  // Render crisp Markdown report
  const md = [
    `# Sango Golden Eval — [${setName.toUpperCase()}] Teacher–Student Report`,
    ``,
    `- **Generated:** ${report.generated_at}`,
    `- **Library Scope:** ${report.corpus_files} subtitle files · ${report.corpus_lines.toLocaleString()} dialogue lines`,
    `- **Eval Set [${setName}]:** ${report.canary_cues} cues (${report.total_content_tokens} content tokens)`,
    ``,
    `## Overall Scorecard`,
    `| Metric | Score |`,
    `|---|---|`,
    `| **Unbiased Random Dialogue Lemma Accuracy** | **${formatPct(report.overall.unbiased_random_lemma_pct)}** |`,
    `| **Overall Stress Lemma Accuracy** | **${formatPct(report.overall.lemma_accuracy_pct)}** |`,
    `| **Word-Boundary Segmentation Agreement** | **${formatPct(report.overall.segmentation_agreement_pct)}** |`,
    `| **Kanji Reading Accuracy** | **${formatPct(report.overall.kanji_reading_accuracy_pct)}** |`,
    `| **Total Disagreements Surfaced** | ${report.overall.disagreement_count} |`,
    ``,
    `## Accuracy by Stratum`,
    `| Stratum | Cues | Tokens | Lemma % | Span % | Reading % | Misses |`,
    `|---|---:|---:|---:|---:|---:|---:|`,
    ...Object.entries(report.by_stratum).map(([k, v]) =>
      `| \`${k}\` | ${v.cues} | ${v.tokens} | **${formatPct(v.lemma_pct)}** | ${formatPct(v.span_pct)} | ${formatPct(v.reading_pct)} | ${v.misses} |`),
    ``,
    `## Disagreement Breakdown by Class`,
    ...Object.entries(report.by_kind).sort((a, b) => b[1] - a[1]).map(([k, n]) => `- **${k}:** ${n}`),
    ``,
    `## Top 40 Disagreement Clusters (Ranked by Corpus Blast Radius)`,
    '| # | Class | Student (`surface → lemma`) | Teacher (`surface → lemma [read]`) | Count | Corpus Lines | Sample |',
    `|---:|---|---|---|---:|---:|---|`,
    ...clusters.slice(0, 40).map((cl, i) =>
      `| ${i + 1} | \`${cl.kind}\` | \`${cl.student_surfaces.join('+')}\` → \`${cl.student_lemmas.join('+')}\` | \`${cl.teacher_surface}\` → \`${cl.teacher_lemma}\` [${cl.teacher_reading}] | ${cl.canary_count} | **${cl.corpus_line_hits}** | [${cl.examples[0]?.show}] ${String(cl.examples[0]?.text || '').replace(/\|/g, ' ').slice(0, 44)} |`),
    ``,
  ].join('\n');
  fs.writeFileSync(paths.reportMdPath, md, 'utf8');

  console.log('\n════════════════════════════════════════════════════════════');
  console.log(`  SANGO GOLDEN EVAL [${setName.toUpperCase()}] SCORECARD (${report.canary_cues} cues / ${report.total_content_tokens} tokens)`);
  console.log(`  • Unbiased Random Accuracy : ${formatPct(report.overall.unbiased_random_lemma_pct)}`);
  console.log(`  • Stress Lemma Accuracy    : ${formatPct(report.overall.lemma_accuracy_pct)}`);
  console.log(`  • Segmentation Agreement   : ${formatPct(report.overall.segmentation_agreement_pct)}`);
  console.log(`  • Kanji Reading Accuracy   : ${formatPct(report.overall.kanji_reading_accuracy_pct)}`);
  console.log(`  • Disagreements by Kind    : ${JSON.stringify(report.by_kind)}`);
  console.log(`  • Reports written          : ${path.relative(ROOT, paths.reportJsonPath)} & .md`);
  console.log('════════════════════════════════════════════════════════════');
  return report;
}

// ---------------- 4. Phase C: `.oracle/` Zero-Latency Contextual Sidecar Baker ----------------

function parseSubTimesSec(filePath) {
  let raw;
  try { raw = fs.readFileSync(filePath, 'utf8'); } catch { return []; }
  const out = [];
  if (filePath.endsWith('.srt')) {
    for (const m of raw.matchAll(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/g)) {
      const s = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
      const e = +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 1000;
      out.push([s, e]);
    }
  } else if (filePath.endsWith('.ass') || filePath.endsWith('.ssa')) {
    for (const m of raw.matchAll(/^Dialogue:\s*\d+,(\d+):(\d{2}):(\d{2})\.(\d{2}),(\d+):(\d{2}):(\d{2})\.(\d{2}),/gm)) {
      const s = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 100;
      const e = +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 100;
      out.push([s, e]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

function detectEyecatchMarkers(filePath) {
  const times = parseSubTimesSec(filePath);
  if (times.length < 30) return [];
  const dur = times[times.length - 1][1];
  const markers = [];
  for (let i = 1; i < times.length; i++) {
    const gap = times[i][0] - times[i - 1][1];
    if (gap >= 18 && times[i][0] > dur * 0.2 && times[i][0] < dur * 0.82) {
      markers.push({
        cue_idx: i,
        start_secs: Number(times[i][0].toFixed(2)),
        gap_secs: Number(gap.toFixed(2)),
        kind: 'eyecatch_break_candidate',
      });
    }
  }
  return markers;
}

function writeEpisodeOracleFile(animeId, epId, overrides, timingMarkers, model, episodeBaked = false) {
  const dir = path.join(MEDIA_DIR, animeId, '.oracle');
  fs.mkdirSync(dir, { recursive: true });
  const fp = path.join(dir, `${epId}.json`);
  let prevOv = [];
  let prevBaked = false;
  if (fs.existsSync(fp)) {
    try {
      const existing = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (Array.isArray(existing.overrides)) prevOv = existing.overrides;
      prevBaked = !!existing.episode_baked;
    } catch {}
  }
  // Merge overrides deduplicated by (cue_text, surface)
  const ovMap = new Map();
  for (const ov of [...prevOv, ...overrides]) {
    const k = `${String(ov.cue_text || '').replace(/\s+/g, ' ').trim()}::${ov.surface}`;
    ovMap.set(k, ov);
  }
  const finalOv = [...ovMap.values()];
  const isBaked = prevBaked || !!episodeBaked;
  if (!finalOv.length && !timingMarkers.length && !isBaked) return { written: false, overrides: 0, markers: 0 };
  const doc = {
    version: 1,
    anime_id: animeId,
    episode_id: epId,
    episode_baked: isBaked,
    model: model || 'gemini-3.5-flash-lite',
    generated_at: new Date().toISOString(),
    overrides: finalOv,
    timing_markers: timingMarkers,
  };
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
  fs.renameSync(tmp, fp);
  return { written: true, overrides: finalOv.length, markers: timingMarkers.length };
}

async function extractContextualOverridesFromPairs(liveUrl, pairs) {
  const byEp = new Map(); // `${anime_id}::${ep_id}` -> OracleOverride[]
  for (const { anime_id, ep_id, text, teacherTokens } of pairs) {
    const stuRaw = await tokenizeWithStudent(liveUrl, text);
    const stu = attachSpans(text, stuRaw);
    const tea = attachSpans(text, teacherTokens || []);
    for (const tt of tea) {
      if (!tt.surface || !/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(tt.surface)) continue;
      const exact = stu.find(s => s.start === tt.start && s.end === tt.end && !s.annotation);
      if (!exact) continue;

      let ov = null;
      // 1. Contextual Kanji reading override (e.g. `何か` -> `なんか`, `好き` -> `ずき`, character name reading)
      if (hasKanji(tt.surface) && tt.reading && /^[\u3040-\u309Fー]+$/.test(tt.reading)) {
        const sr = kataToHira(exact.reading || '').replace(/[ー〜～っッ]+$/g, '');
        const tr = kataToHira(tt.reading).replace(/[ー〜～っッ]+$/g, '');
        if (sr && tr && sr !== tr && !sr.startsWith(tr.slice(0, 2))) {
          ov = {
            cue_text: text,
            surface: tt.surface,
            lemma: '',
            reading: tt.reading,
            pos: '',
            ignore: null,
            reason: 'contextual_reading',
            note: `Context reading ${tt.reading} (was ${exact.reading})`,
          };
        }
      }
      // 2. Context-only proper name leak (Student marked a character/place name as a regular content word!)
      if (!ov && tt.pos === '固有名詞' && !exact.ignore && exact.sub_pos !== '固有名詞') {
        ov = {
          cue_text: text,
          surface: tt.surface,
          lemma: tt.surface,
          reading: tt.reading && /^[\u3040-\u309Fー]+$/.test(tt.reading) ? tt.reading : '',
          pos: '固有名詞',
          ignore: true,
          reason: 'proper_name',
          note: 'Show-specific proper name',
        };
      }
      // 3. Context-only homograph sense (exact span, same reading, distinct real kanji lemma e.g. `あった` -> `遭う` vs `ある`)
      if (!ov && !lemmasEquivalent(exact, tt) && tt.lemma && tt.lemma !== exact.lemma && hasKanji(tt.lemma)) {
        const sr = kataToHira(exact.reading || exact.surface);
        const tr = kataToHira(tt.reading || tt.surface);
        if (sr === tr) {
          ov = {
            cue_text: text,
            surface: tt.surface,
            lemma: tt.lemma,
            reading: tt.reading && /^[\u3040-\u309Fー]+$/.test(tt.reading) ? tt.reading : '',
            pos: tt.pos || '',
            ignore: false,
            reason: 'homograph_sense',
            note: `Context sense ${tt.lemma} (was ${exact.lemma})`,
          };
        }
      }

      if (ov) {
        const k = `${anime_id}::${ep_id}`;
        if (!byEp.has(k)) byEp.set(k, []);
        byEp.get(k).push(ov);
      }
    }
  }
  return byEp;
}

async function bakeOracle({ liveUrl = DEFAULT_LIVE, showFilter = '', allShows = false, onlyMissing = false, limitEps = 0, fromCacheOnly = false, modelOverride = '' } = {}) {
  const stRes = await fetch(`${liveUrl}/api/state`);
  if (!stRes.ok) throw new Error(`/api/state HTTP ${stRes.status}`);
  const st = await stRes.json();
  const library = st.library || [];

  // Map (anime_id, subtitle_file) -> episode_id
  const subToEp = new Map();
  for (const a of library) {
    for (const ep of (a.episodes || [])) {
      if (ep.subtitle_file) {
        subToEp.set(`${a.id}::${ep.subtitle_file}`, ep.id);
      }
    }
  }

  let filesWritten = 0;
  let totalOverrides = 0;
  let totalMarkers = 0;

  // Step 1: Distill all genuine context-only overrides from our cached Teacher sets (Canary + Hard-1K) at $0.00!
  const cachedPairs = [];
  for (const sn of ['canary', 'hard']) {
    const p = setPaths(sn);
    const cues = readJsonl(p.cuesPath);
    const tmap = new Map(readJsonl(p.teacherPath).map(r => [r.id, r]));
    for (const c of cues) {
      if (showFilter && c.anime_id !== showFilter) continue;
      const t = tmap.get(c.id);
      const epId = subToEp.get(`${c.anime_id}::${c.file}`);
      if (!t || !epId) continue;
      cachedPairs.push({ anime_id: c.anime_id, ep_id: epId, text: c.text, teacherTokens: t.tokens || [] });
    }
  }
  const ovByEp = cachedPairs.length ? await extractContextualOverridesFromPairs(liveUrl, cachedPairs) : new Map();

  // Step 2: Targeted episode-level AI Oracle pass (resumable with --only-missing, concurrency 5 across episodes!)
  if ((showFilter || allShows) && !fromCacheOnly) {
    const targetSeries = allShows
      ? library
      : library.filter(a => a.id === showFilter);
    if (!targetSeries.length) throw new Error(`Series not found in library: ${showFilter || 'all'}`);

    const apiKey = loadGeminiKey();
    const models = modelOverride ? [modelOverride, ...DEFAULT_MODELS.filter(m => m !== modelOverride)] : DEFAULT_MODELS;

    const epQueue = [];
    for (const series of targetSeries) {
      let eps = (series.episodes || []).filter(e => e.subtitle_file);
      if (limitEps > 0) eps = eps.slice(0, limitEps);
      for (const ep of eps) {
        if (onlyMissing) {
          const existingFp = path.join(MEDIA_DIR, series.id, '.oracle', `${ep.id}.json`);
          if (fs.existsSync(existingFp)) {
            try {
              const ex = JSON.parse(fs.readFileSync(existingFp, 'utf8'));
              if (ex && ex.episode_baked === true) continue;
            } catch {}
          }
        }
        epQueue.push({ series, ep });
      }
    }

    console.log(`Baking episode-level .oracle/ sidecars for ${epQueue.length} episode(s) across ${targetSeries.length} show(s) (concurrency=5)...`);
    let cursor = 0;
    let doneEps = 0;
    let totalInTok = 0;
    let totalOutTok = 0;

    async function worker() {
      while (true) {
        const idx = cursor++;
        if (idx >= epQueue.length) break;
        const { series, ep } = epQueue[idx];
        const sp = path.join(MEDIA_DIR, series.id, ep.subtitle_file);
        const cues = parseSubtitleCues(sp);
        const markers = detectEyecatchMarkers(sp);

        // Select ONLY the top ~20 genuinely context-ambiguous lines in this episode (~$0.0018/ep!)
        const cands = [];
        for (let ci = 0; ci < cues.length; ci++) {
          const text = cues[ci].text;
          if (text.length < 6 || text.length > 52 || !/[\u3040-\u309F]/.test(text)) continue;
          if (/何か|好き|ひどい目|橋|箸|飴|雨|神|紙|髪|今日|明日|昨日|大人|上手|下手|人気|一人|二人|日本|否|方|時|間|名乗|[\u30A1-\u30F6]{3,}/.test(text)) {
            cands.push({
              id: `${ep.id}_${ci}`,
              anime_id: series.id,
              prev_text: ci > 0 ? cues[ci - 1].text : '',
              text,
              next_text: ci + 1 < cues.length ? cues[ci + 1].text : '',
            });
          }
        }
        // Sample evenly across the episode so beginning/middle/end are all covered
        const picked = cands.length <= 20
          ? cands
          : Array.from({ length: 20 }, (_, k) => cands[Math.floor((k * cands.length) / 20)]);

        const epPairs = [];
        let batchOk = picked.length === 0;
        for (let i = 0; i < picked.length; i += 10) {
          const batch = picked.slice(i, i + 10);
          const byId = new Map(batch.map(x => [x.id, x]));
          try {
            const res = await callGeminiBatch(batch, apiKey, models);
            batchOk = true;
            if (res.usage) {
              totalInTok += res.usage.promptTokenCount || 0;
              totalOutTok += res.usage.candidatesTokenCount || 0;
            }
            for (const it of res.items) {
              const src = byId.get(it.id);
              if (!src) continue;
              epPairs.push({ anime_id: series.id, ep_id: ep.id, text: src.text, teacherTokens: it.tokens || [] });
            }
          } catch (e) {
            console.error(`  [ERR] ${series.id}/${ep.id}: ${e.message}`);
          }
        }
        const newOvMap = epPairs.length ? await extractContextualOverridesFromPairs(liveUrl, epPairs) : new Map();
        const combinedOv = [
          ...(ovByEp.get(`${series.id}::${ep.id}`) || []),
          ...(newOvMap.get(`${series.id}::${ep.id}`) || []),
        ];
        // Save incrementally after EVERY episode so interruptions never lose progress!
        const r = writeEpisodeOracleFile(series.id, ep.id, combinedOv, markers, modelOverride || 'gemini-3.5-flash-lite', batchOk);
        if (r.written) {
          filesWritten++;
          totalOverrides += r.overrides;
          totalMarkers += r.markers;
        }
        doneEps++;
        if (doneEps % 20 === 0 || doneEps === epQueue.length) {
          process.stdout.write(`  [${doneEps}/${epQueue.length}] baked · overrides=${totalOverrides} · tokens in=${totalInTok} out=${totalOutTok}\n`);
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(5, Math.max(1, epQueue.length)) }, () => worker()));
  } else {
    // Cache-only mode: write from cached overrides + break-cut markers
    for (const a of library) {
      if (showFilter && a.id !== showFilter) continue;
      for (const ep of (a.episodes || [])) {
        if (!ep.subtitle_file) continue;
        const sp = path.join(MEDIA_DIR, a.id, ep.subtitle_file);
        const markers = detectEyecatchMarkers(sp);
        const ovs = ovByEp.get(`${a.id}::${ep.id}`) || [];
        if (!ovs.length && !markers.length) continue;
        const r = writeEpisodeOracleFile(a.id, ep.id, ovs, markers, modelOverride || 'gemini-3.5-flash-lite', false);
        if (r.written) {
          filesWritten++;
          totalOverrides += r.overrides;
          totalMarkers += r.markers;
        }
      }
    }
  }

  console.log('\n════════════════════════════════════════════════════════════');
  console.log(`  SANGO .oracle/ SIDECAR BAKE COMPLETE`);
  console.log(`  • Sidecar files written   : ${filesWritten}`);
  console.log(`  • Contextual overrides    : ${totalOverrides}`);
  console.log(`  • Break-cut timing markers: ${totalMarkers}`);
  console.log('════════════════════════════════════════════════════════════');
  return { filesWritten, totalOverrides, totalMarkers };
}

// ---------------- CLI Entrypoint ----------------

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const args = process.argv.slice(2);
  const cmd = args.find(a => !a.startsWith('-')) || 'all';
  const force = args.includes('--force');
  const fromCacheOnly = args.includes('--from-cache');
  const allShows = args.includes('--all');
  const onlyMissing = args.includes('--only-missing');
  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number(args[limitIdx + 1] || 0) : 0;
  const modelIdx = args.indexOf('--model');
  const modelOverride = modelIdx >= 0 ? String(args[modelIdx + 1] || '') : '';
  const liveIdx = args.indexOf('--live');
  const liveUrl = liveIdx >= 0 ? String(args[liveIdx + 1] || DEFAULT_LIVE) : DEFAULT_LIVE;
  const setIdx = args.indexOf('--set');
  const setName = setIdx >= 0 ? String(args[setIdx + 1] || 'canary') : 'canary';
  const showIdx = args.indexOf('--show');
  const showFilter = showIdx >= 0 ? String(args[showIdx + 1] || '') : '';

  if (cmd === 'mine-canary') {
    mineCanary(25);
  } else if (cmd === 'mine-hard') {
    await mineHardSet({ targetCount: limit || 1000, liveUrl });
  } else if (cmd === 'run-teacher') {
    await runTeacher({ setName, force, limit, modelOverride });
  } else if (cmd === 'diff') {
    await runDiff({ setName, liveUrl, limit });
  } else if (cmd === 'bake-oracle') {
    await bakeOracle({ liveUrl, showFilter, allShows, onlyMissing, limitEps: limit, fromCacheOnly, modelOverride });
  } else if (cmd === 'all') {
    const paths = setPaths(setName);
    if (force || !fs.existsSync(paths.cuesPath)) {
      if (setName === 'hard') await mineHardSet({ targetCount: limit || 1000, liveUrl });
      else mineCanary(25);
    }
    await runTeacher({ setName, force, limit, modelOverride });
    await runDiff({ setName, liveUrl, limit });
  } else {
    console.error(`Unknown command: ${cmd}. Use mine-canary | mine-hard | run-teacher | diff | bake-oracle | all`);
    process.exit(1);
  }
}
