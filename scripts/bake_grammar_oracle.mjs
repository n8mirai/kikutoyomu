#!/usr/bin/env node
/**
 * Sango Golden Oracle Grammar Scene Cataloguer (`scripts/bake_grammar_oracle.mjs`)
 * Zero external npm dependencies.
 *
 * Offline Gemini Flash cataloguer that enriches real watched anime scenes in
 * `data/grammar_oracle.json` with vivid, scene-grounded contextual grammar lessons
 * (`scene_setup`, `why_here`, `spotlight_note`) keyed by:
 *   `<grammar_id>::<anime_id>::<ep_id>::<start_sec_1dp>`
 *
 * Modes:
 *   node scripts/bake_grammar_oracle.mjs --targeted [--limit-points N] [--max-scenes N] [--force] [--dry-run]
 *   node scripts/bake_grammar_oracle.mjs --anime <anime_id> [--ep <ep_id>] [--max-per-ep N] [--force] [--dry-run]
 *   node scripts/bake_grammar_oracle.mjs --all [--limit-points N] [--force] [--dry-run]
 *
 * Optional flags:
 *   --model <model_id>     Override primary Gemini model (default: gemini-2.5-flash)
 *   --batch-size <N>       Scenes per Gemini Flash request (default: 6)
 *   --force                Re-bake keys even if already present in data/grammar_oracle.json
 *   --dry-run              Select and print candidate scenes without calling Gemini or writing
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const MEDIA_DIR = path.join(ROOT, 'media');
const DATA_DIR = path.join(ROOT, 'data');
const PROFILE_DIR = path.join(ROOT, 'profile');
const SECRETS_PATH = path.join(DATA_DIR, 'secrets.json');
const CORPUS_PATH = path.join(DATA_DIR, 'grammar_corpus.json');
const SYNOPSES_PATH = path.join(DATA_DIR, 'synopses.json');
const ORACLE_OUT_PATH = path.join(DATA_DIR, 'grammar_oracle.json');

const DEFAULT_MODELS = ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'];
const MAX_SCENE_GAP_SECS = 8.0;

// ---------------- Secret Loader (NEVER prints or logs keys) ----------------

function loadGeminiKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  if (fs.existsSync(SECRETS_PATH)) {
    const sec = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8'));
    if (sec && typeof sec.gemini_api_key === 'string' && sec.gemini_api_key.trim()) {
      return sec.gemini_api_key.trim();
    }
  }
  throw new Error('Missing Gemini API key in GEMINI_API_KEY or data/secrets.json');
}

// ---------------- Sentence Cleaning (100% parity with src/grammar.rs + src/knowledge.rs) ----------------

function isKanji(ch) {
  if (!ch) return false;
  const u = ch.codePointAt(0);
  return (u >= 0x4e00 && u <= 0x9fff) || (u >= 0x3400 && u <= 0x4dbf) || ch === '々';
}

function isKanaChar(ch) {
  if (!ch) return false;
  const u = ch.codePointAt(0);
  return (u >= 0x3040 && u <= 0x309f) || (u >= 0x30a0 && u <= 0x30ff) || ch === 'ー';
}

function hasJpChar(s) {
  for (const ch of s) {
    const u = ch.codePointAt(0);
    if (
      (u >= 0x3040 && u <= 0x309f) ||
      (u >= 0x30a0 && u <= 0x30ff) ||
      (u >= 0x4e00 && u <= 0x9fff) ||
      (u >= 0x3400 && u <= 0x4dbf) ||
      ch === '々'
    ) {
      return true;
    }
  }
  return false;
}

function extractLeadingSpeaker(raw) {
  const s = String(raw || '').replace(/[\r\n\t]+/g, ' ').trim();
  const m = s.match(/^[（(【]([^）)】]{1,18})[）)】]/);
  return m ? m[1].trim() : '';
}

function cleanAutopilotSentence(raw) {
  let s = String(raw || '').trim();
  // 1. Strip leading speaker tag e.g. `(川村) ...` or `（川村）...`
  while (s.length > 0) {
    const open = s[0];
    const close = open === '(' ? ')' : open === '（' ? '）' : null;
    if (!close) break;
    const endIdx = s.indexOf(close, 1);
    if (endIdx < 0 || endIdx > 24) break;
    const rest = s.slice(endIdx + 1).trimStart();
    if (!rest) break;
    s = rest;
  }

  // 2. Strip inline parenthetical kana ruby immediately following kanji
  const chars = Array.from(s);
  let out = '';
  let i = 0;
  while (i < chars.length) {
    const c = chars[i];
    if ((c === '(' || c === '（') && i > 0 && isKanji(chars[i - 1])) {
      const close = c === '(' ? ')' : '）';
      let j = i + 1;
      let rubyLen = 0;
      let allKana = true;
      while (j < chars.length && chars[j] !== close) {
        const rc = chars[j];
        if (!isKanaChar(rc) && !/\s/.test(rc)) {
          allKana = false;
          break;
        }
        rubyLen += 1;
        if (rubyLen > 14) {
          allKana = false;
          break;
        }
        j += 1;
      }
      if (allKana && rubyLen > 0 && j < chars.length && chars[j] === close) {
        i = j + 1;
        continue;
      }
    }
    out += c;
    i += 1;
  }
  return out.trim();
}

function cleanGrammarSentence(raw) {
  const singleLine = String(raw || '').replace(/[\r\n\t]/g, ' ');
  let s = cleanAutopilotSentence(singleLine);
  while (s.startsWith('【')) {
    const end = s.indexOf('】');
    if (end < 0) break;
    const rest = s.slice(end + 1).trimStart();
    if (!rest) break;
    s = rest;
  }
  return s.trim().replace(/[ \u3000]+/g, ' ');
}

// ---------------- Grammar Pattern Matcher (parity with src/grammar.rs) ----------------

function deriveHarvestNeedles(entry) {
  const raw = (entry.matchers && Array.isArray(entry.matchers.patterns)) ? entry.matchers.patterns : [];
  let needles = raw
    .map(p => String(p || '').trim().replace(/^[〜～….\s]+/, '').replace(/[〜～….\s]+$/, ''))
    .filter(t => t && !t.includes('*') && !t.includes('[') && !t.includes('('));

  if (needles.length === 0) {
    const stripped = String(entry.pattern || '').replace(/[〜～…]/g, '');
    for (const part of stripped.split(/[/・／| ]/)) {
      const clean = part.split(/[(（]/)[0].trim();
      if (clean && hasJpChar(clean)) needles.push(clean);
    }
    if (entry.reading) {
      for (const part of String(entry.reading).split(/[/・／| ]/)) {
        const clean = part.trim().replace(/^[〜～]+|[〜～]+$/g, '');
        if (clean && hasJpChar(clean)) needles.push(clean);
      }
    }
  }
  needles = [...new Set(needles)];
  needles.sort((a, b) => Array.from(b).length - Array.from(a).length || a.localeCompare(b));
  return needles;
}

function matchEntryInSentence(entry, needles, cleanJp) {
  const guards = (entry.matchers && Array.isArray(entry.matchers.negative_guards))
    ? entry.matchers.negative_guards.map(g => String(g || '').trim()).filter(Boolean)
    : [];
  for (const needle of needles) {
    if (!needle) continue;
    let searchFrom = 0;
    while (searchFrom < cleanJp.length) {
      const idx = cleanJp.indexOf(needle, searchFrom);
      if (idx < 0) break;
      const after = cleanJp.slice(idx + needle.length);
      const fromHere = cleanJp.slice(idx);
      const guarded = guards.some(g => after.startsWith(g) || fromHere.startsWith(g));
      if (!guarded) {
        return { start: idx, end: idx + needle.length, hl_text: needle };
      }
      searchFrom = idx + needle.length;
    }
  }
  return null;
}

// ---------------- Subtitle & EN Helper ----------------

function parseSrtOrAssTime(ts) {
  const s = String(ts || '').trim().replace(',', '.');
  const m = s.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (!m) return 0;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function cleanEnText(raw) {
  return String(raw || '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\\N|\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const enCueCache = new Map();

function loadEnCuesForEpisode(animeId, epId, subtitleFile) {
  const cacheKey = `${animeId}::${epId}`;
  if (enCueCache.has(cacheKey)) return enCueCache.get(cacheKey);
  const subsEnDir = path.join(MEDIA_DIR, animeId, '.subs_en');
  if (!fs.existsSync(subsEnDir)) {
    enCueCache.set(cacheKey, []);
    return [];
  }
  const stems = [];
  if (subtitleFile) {
    stems.push(subtitleFile.replace(/\.(srt|ass|ssa|vtt)$/i, ''));
  }
  stems.push(epId);

  let foundPath = null;
  for (const st of stems) {
    for (const ext of ['.srt', '.ass', '.vtt']) {
      const p = path.join(subsEnDir, st + ext);
      if (fs.existsSync(p)) {
        foundPath = p;
        break;
      }
    }
    if (foundPath) break;
  }
  if (!foundPath) {
    enCueCache.set(cacheKey, []);
    return [];
  }

  const cues = [];
  try {
    const raw = fs.readFileSync(foundPath, 'utf8');
    if (foundPath.endsWith('.srt') || foundPath.endsWith('.vtt')) {
      for (const blk of raw.replace(/^\uFEFF/, '').split(/\r?\n\r?\n+/)) {
        const lines = blk.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const ti = lines.findIndex(l => l.includes('-->'));
        if (ti < 0) continue;
        const [a, b] = lines[ti].split('-->').map(x => x.trim().split(' ')[0]);
        const text = cleanEnText(lines.slice(ti + 1).join(' '));
        if (text) cues.push({ start: parseSrtOrAssTime(a), end: parseSrtOrAssTime(b), text });
      }
    } else if (foundPath.endsWith('.ass')) {
      for (const line of raw.split(/\r?\n/)) {
        if (!line.startsWith('Dialogue:')) continue;
        const parts = line.slice(9).split(',');
        if (parts.length < 10) continue;
        const text = cleanEnText(parts.slice(9).join(','));
        if (text) cues.push({ start: parseSrtOrAssTime(parts[1]), end: parseSrtOrAssTime(parts[2]), text });
      }
    }
  } catch {
    // ignore malformed EN cache
  }
  enCueCache.set(cacheKey, cues);
  return cues;
}

function matchEnAt(cues, start, end) {
  if (!cues || cues.length === 0) return '';
  let best = '';
  let bestOverlap = 0;
  for (const c of cues) {
    const ov = Math.min(end + 0.4, c.end) - Math.max(start - 0.4, c.start);
    if (ov > bestOverlap) {
      bestOverlap = ov;
      best = c.text;
    }
  }
  return best;
}

const epTokensCache = new Map();

function loadEpisodeSentences(animeId, epId) {
  const key = `${animeId}::${epId}`;
  if (epTokensCache.has(key)) return epTokensCache.get(key);
  const p = path.join(MEDIA_DIR, animeId, '.tokens', `${epId}.json`);
  if (!fs.existsSync(p)) {
    epTokensCache.set(key, null);
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    const sentences = (parsed.sentences || []).map(s => ({
      start: Math.max(0, Number(s.start) || 0),
      end: Math.max(Math.max(0, Number(s.start) || 0), Number(s.end) || 0),
      raw: String(s.text || ''),
      clean_jp: cleanGrammarSentence(s.text || ''),
      speaker: extractLeadingSpeaker(s.text || ''),
      lemmas: Array.isArray(s.lemmas) ? s.lemmas : [],
    }));
    const out = {
      anime_id: animeId,
      ep_id: epId,
      subtitle_file: String(parsed.subtitle_file || ''),
      sentences,
    };
    epTokensCache.set(key, out);
    return out;
  } catch {
    epTokensCache.set(key, null);
    return null;
  }
}

function extractSceneNeighbors(sentences, idx, maxWatchedPos) {
  const target = sentences[idx];
  let prev_jp = '';
  let next_jp = '';
  const windowLines = [];

  for (let j = Math.max(0, idx - 2); j < idx; j++) {
    const p = sentences[j];
    if (p.clean_jp && !p.clean_jp.includes('♪') && hasJpChar(p.clean_jp)) {
      const gap = target.start - p.end;
      if (gap <= MAX_SCENE_GAP_SECS && p.start <= target.start + 0.25) {
        prev_jp = p.clean_jp;
      }
    }
  }

  for (let j = idx + 1; j < Math.min(sentences.length, idx + 3); j++) {
    const n = sentences[j];
    if (!n.clean_jp || n.clean_jp.includes('♪') || !hasJpChar(n.clean_jp)) continue;
    if (Number.isFinite(maxWatchedPos) && n.start > maxWatchedPos + 1.0) break;
    const gap = n.start - target.end;
    if (gap <= MAX_SCENE_GAP_SECS && n.start >= target.start - 0.25) {
      next_jp = n.clean_jp;
      break;
    }
  }

  // Broader ±3 dialogue window (with raw speaker tags) strictly for Gemini context understanding
  const wStart = Math.max(0, idx - 3);
  const wEnd = Math.min(sentences.length - 1, idx + 3);
  for (let j = wStart; j <= wEnd; j++) {
    const s = sentences[j];
    if (!s.clean_jp || s.clean_jp.includes('♪')) continue;
    if (Number.isFinite(maxWatchedPos) && j > idx && s.start > maxWatchedPos + 1.0) break;
    if (Math.abs(s.start - target.start) > 25.0) continue;
    const sp = s.speaker ? `(${s.speaker}) ` : '';
    windowLines.push(`${j === idx ? '>>> ' : ''}${sp}${s.clean_jp}`);
  }

  return { prev_jp, next_jp, window_lines: windowLines };
}

// ---------------- Profile / Watched Episode Discovery ----------------

function readWatchedEpisodesForProfile(profilePath, ownerTag) {
  const map = new Map(); // `anime_id/ep_id` -> { anime_id, ep_id, max_pos, last_played_at, owners: Set }
  if (!fs.existsSync(profilePath)) return map;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  } catch {
    return map;
  }

  for (const [k, v] of Object.entries(data.progress || {})) {
    const [aid, eid] = k.split('/');
    if (!aid || !eid || aid.startsWith('_')) continue;
    const completions = Number(v.completions || 0);
    const pos = Number(v.position_secs || 0);
    const dur = Number(v.duration_secs || 0);
    const completed = completions > 0 || (dur > 0 && pos >= dur * 0.85);
    const maxPos = completed ? Infinity : pos;
    if (!completed && maxPos < 45) continue;
    map.set(k, {
      anime_id: aid,
      ep_id: eid,
      max_pos: maxPos,
      last_played_at: String(v.last_played_at || ''),
      owners: new Set([ownerTag]),
    });
  }

  for (const h of (data.history || [])) {
    if (!h || !h.anime_id || !h.episode_id || String(h.anime_id).startsWith('_')) continue;
    const k = `${h.anime_id}/${h.episode_id}`;
    const played = String(h.ended_at || h.started_at || '');
    const existing = map.get(k);
    if (!existing) {
      map.set(k, {
        anime_id: h.anime_id,
        ep_id: h.episode_id,
        max_pos: Infinity,
        last_played_at: played,
        owners: new Set([ownerTag]),
      });
    } else if (played > existing.last_played_at) {
      existing.last_played_at = played;
    }
  }
  return map;
}

function collectDemoProfilesWatched() {
  const nathanMap = readWatchedEpisodesForProfile(path.join(PROFILE_DIR, 'profile.json'), 'nathan');
  const schoeninMap = new Map();

  // Check both profile/users/*/profile.json and profile/accounts/*/profile.json
  for (const subDir of ['users', 'accounts']) {
    const dir = path.join(PROFILE_DIR, subDir);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name, 'profile.json');
      if (!fs.existsSync(p)) continue;
      if (name.toLowerCase().includes('schoenin')) {
        const m = readWatchedEpisodesForProfile(p, 'schoenin');
        for (const [k, v] of m) schoeninMap.set(k, v);
      }
    }
  }

  // Merge into unified list with per-user max_pos tracking
  const combined = new Map();
  for (const [k, v] of nathanMap) {
    if (!fs.existsSync(path.join(MEDIA_DIR, v.anime_id, '.tokens', `${v.ep_id}.json`))) continue;
    combined.set(k, {
      anime_id: v.anime_id,
      ep_id: v.ep_id,
      nathan_max_pos: v.max_pos,
      schoenin_max_pos: null,
      nathan_played: v.last_played_at,
      schoenin_played: '',
      shared: false,
    });
  }
  for (const [k, v] of schoeninMap) {
    if (!fs.existsSync(path.join(MEDIA_DIR, v.anime_id, '.tokens', `${v.ep_id}.json`))) continue;
    const ex = combined.get(k);
    if (ex) {
      ex.schoenin_max_pos = v.max_pos;
      ex.schoenin_played = v.last_played_at;
      ex.shared = true;
    } else {
      combined.set(k, {
        anime_id: v.anime_id,
        ep_id: v.ep_id,
        nathan_max_pos: null,
        schoenin_max_pos: v.max_pos,
        nathan_played: '',
        schoenin_played: v.last_played_at,
        shared: false,
      });
    }
  }

  const list = [...combined.values()];
  list.sort((a, b) => {
    if (a.shared !== b.shared) return a.shared ? -1 : 1;
    const ta = a.nathan_played > a.schoenin_played ? a.nathan_played : a.schoenin_played;
    const tb = b.nathan_played > b.schoenin_played ? b.nathan_played : b.schoenin_played;
    return tb.localeCompare(ta);
  });
  return { list, nathanMap, schoeninMap };
}

function readOpenedGrammarIds() {
  const ids = new Set();
  if (!fs.existsSync(PROFILE_DIR)) return ids;
  for (const f of fs.readdirSync(PROFILE_DIR)) {
    if (!/^grammar_.*\.json$/.test(f) || f.endsWith('.bak')) continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(PROFILE_DIR, f), 'utf8'));
      if (d.last_opened_id) ids.add(d.last_opened_id);
      for (const k of Object.keys(d.states || {})) ids.add(k);
    } catch {
      // ignore
    }
  }
  return ids;
}

// ---------------- Show Metadata Helper ----------------

function loadSynopses() {
  if (!fs.existsSync(SYNOPSES_PATH)) return { episodes: {} };
  try {
    return JSON.parse(fs.readFileSync(SYNOPSES_PATH, 'utf8'));
  } catch {
    return { episodes: {} };
  }
}

function prettyShowTitle(animeId, corpusShowMap) {
  if (corpusShowMap.has(animeId)) return corpusShowMap.get(animeId);
  return animeId
    .split('-')
    .map(w => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

// ---------------- Key Formatting & Storage ----------------

export function makeLessonKey(grammarId, animeId, epId, startSec) {
  return `${grammarId}::${animeId}::${epId}::${Number(startSec).toFixed(1)}`;
}

function loadExistingOracle() {
  if (!fs.existsSync(ORACLE_OUT_PATH)) {
    return {
      schema_version: 1,
      generated_at: new Date().toISOString(),
      model: DEFAULT_MODELS[0],
      lessons: {},
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(ORACLE_OUT_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.lessons && typeof parsed.lessons === 'object') {
      return parsed;
    }
  } catch {
    // start clean if corrupted
  }
  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    model: DEFAULT_MODELS[0],
    lessons: {},
  };
}

function saveOracleAtomic(doc) {
  fs.mkdirSync(path.dirname(ORACLE_OUT_PATH), { recursive: true });
  doc.schema_version = 1;
  doc.generated_at = new Date().toISOString();
  const tmp = `${ORACLE_OUT_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, ORACLE_OUT_PATH);
}

// ---------------- Candidate Selection ----------------

function scoreCandidateSentence(sent, entry, epMeta, matchRes, prevJp, nextJp, enText) {
  const clean = sent.clean_jp;
  const len = Array.from(clean).length;
  if (len < 7 || len > 52) return -1e9;
  if (clean.includes('♪') || !hasJpChar(clean)) return -1e9;

  let score = 0;
  // Strong preference for scenes watched by BOTH Nathan & Schoenin (within both users' watched positions!)
  const seenByNathan = epMeta.nathan_max_pos !== null && sent.start <= epMeta.nathan_max_pos + 1.0;
  const seenBySchoenin = epMeta.schoenin_max_pos !== null && sent.start <= epMeta.schoenin_max_pos + 1.0;
  if (seenByNathan && seenBySchoenin) score += 80;
  else if (seenByNathan || seenBySchoenin) score += 45;

  // Sweet-spot sentence length for cinematic reading
  if (len >= 12 && len <= 34) score += 22;
  else if (len >= 9 && len <= 42) score += 12;

  // Dialogue context makes the scene dramatically richer
  if (prevJp) score += 12;
  if (nextJp) score += 10;
  if (sent.speaker) score += 10;
  if (enText) score += 8;

  // Avoid opening credits / first 35s or very end credits unless needed
  if (sent.start >= 90 && sent.start <= 1260) score += 8;

  // Prefer expressive punctuation / natural speech
  if (/[！？!?…]/.test(clean)) score += 6;
  // Slightly prefer longer/more explicit match surface
  score += Math.min(8, Array.from(matchRes.hl_text).length * 2);

  // Penalize mid-line speaker tags like `（生徒）` or `（女性）` so cinema lines stay ultra-clean
  if (/[（(][一-龯ぁ-んァ-ン]{1,6}[）)]/.test(clean)) score -= 28;

  // Avoid very long filename ep_ids like movie mkv slugs unless necessary
  if (epMeta.ep_id.length > 24) score -= 18;

  return score;
}

function selectTargetedGrammarEntries(corpus, openedIds, limitPoints = 45) {
  const byId = new Map(corpus.entries.map(e => [e.id, e]));
  const picked = [];
  const pickedSet = new Set();

  const add = (id) => {
    if (pickedSet.has(id)) return false;
    const e = byId.get(id);
    if (!e || e.corpus_hits === 0) return false;
    pickedSet.add(id);
    picked.push(e);
    return true;
  };

  // 1. Always include Nathan & Schoenin's opened grammar points + high-value frontier classics
  const priorityIds = [
    ...openedIds,
    // Nathan's immediate stream frontier + iconic grammar points across all 6 chapters
    'g_no_ka_yo', 'g_noni', 'g_n_ja_nai', 'g_sekkaku', 'g_no_da_nda',
    'g_koto_no_nominal', 'g_question_word_ka', 'g_yori_no_hou_ga', 'g_mon_ka',
    'g_kamo_shiren', 'g_ba_ii_noni', 'g_you_dewa_nai_ka', 'g_masen_ka',
    'g_to_iu_no_wa', 'g_de_sae', 'g_wake_da', 'g_tsumori', 'g_dokoro_ka', 'g_tte_iu_ka',
    // Spoken gems
    'g_jan', 'g_chau_jimau', 'g_yagaru', 'g_kke', 'g_mon', 'g_ttara', 'g_toku_doku', 'g_tte_koto',
    // N5 anchors
    'g_da_desu', 'g_wa_topic', 'g_ga_subject', 'g_ja_nai', 'g_kara_because', 'g_tai', 'g_te_iru',
    // N4 anchors
    'g_tagaru', 'g_shika_nai', 'g_bakari', 'g_potential', 'g_volitional', 'g_te_shimau', 'g_kamo_shirenai',
    // N3 anchors
    'g_nanka', 'g_kuse_ni', 'g_da_tte', 'g_wake_nai', 'g_wake_ja_nai', 'g_te_yaru', 'g_n_da_kara', 'g_ppoi',
    // N2 anchors
    'g_nuku', 'g_sokonau', 'g_tsukusu', 'g_koto_da_exclamation', 'g_gurai_nara',
    // N1 anchors
    'g_mai', 'g_ni_itaru', 'g_nai_mono_demo_nai', 'g_buru', 'g_to_iu_mono', 'g_yueni', 'g_wo_motte', 'g_mamire', 'g_taru_mono',
  ];

  // Build balanced chapter quotas so every chapter (N5, N4, N3, N2, N1, Spoken) shines!
  const chapterOrder = ['Spoken', 'N5', 'N4', 'N3', 'N2', 'N1'];
  const chapterQuota = { Spoken: 8, N5: 7, N4: 8, N3: 10, N2: 6, N1: 6 };
  const chapterCount = { Spoken: 0, N5: 0, N4: 0, N3: 0, N2: 0, N1: 0 };

  // First add every user-opened point unconditionally
  for (const id of openedIds) {
    if (add(id)) {
      const lv = byId.get(id).jlpt;
      if (chapterCount[lv] !== undefined) chapterCount[lv]++;
    }
  }

  // Next fill from curated priority list respecting chapter quotas
  for (const id of priorityIds) {
    if (picked.length >= limitPoints) break;
    const e = byId.get(id);
    if (!e || pickedSet.has(id) || e.corpus_hits === 0) continue;
    const lv = e.jlpt;
    if (chapterQuota[lv] !== undefined && chapterCount[lv] >= chapterQuota[lv]) continue;
    if (add(id)) {
      if (chapterCount[lv] !== undefined) chapterCount[lv]++;
    }
  }

  // Finally top up any under-filled chapter by highest corpus hits
  for (const lv of chapterOrder) {
    const cands = corpus.entries
      .filter(e => e.jlpt === lv && e.corpus_hits > 0 && !pickedSet.has(e.id))
      .sort((a, b) => b.corpus_hits - a.corpus_hits);
    for (const e of cands) {
      if (picked.length >= limitPoints) break;
      if (chapterCount[lv] >= chapterQuota[lv]) break;
      if (add(e.id)) chapterCount[lv]++;
    }
  }

  // Round-robin interleave by chapter (after user-opened points) so all 6 chapters get balanced coverage
  const openedSet = new Set(openedIds);
  const openedList = picked.filter(e => openedSet.has(e.id));
  const restByLv = new Map(chapterOrder.map(lv => [lv, []]));
  for (const e of picked) {
    if (openedSet.has(e.id)) continue;
    if (restByLv.has(e.jlpt)) restByLv.get(e.jlpt).push(e);
  }
  const interleaved = [...openedList];
  let progress = true;
  while (progress) {
    progress = false;
    for (const lv of chapterOrder) {
      const q = restByLv.get(lv);
      if (q && q.length > 0) {
        interleaved.push(q.shift());
        progress = true;
      }
    }
  }
  return interleaved;
}

function harvestTargetedScenes(corpus, watchedList, synopses, corpusShowMap, existingLessons, opts) {
  const openedIds = readOpenedGrammarIds();
  const targetEntries = selectTargetedGrammarEntries(corpus, openedIds, opts.limitPoints);

  // Preload up to 48 watched episodes (all shared + Nathan top + Schoenin top)
  const epPool = [];
  const seenEpKey = new Set();
  const pushEp = (meta) => {
    const k = `${meta.anime_id}/${meta.ep_id}`;
    if (seenEpKey.has(k)) return;
    const loaded = loadEpisodeSentences(meta.anime_id, meta.ep_id);
    if (!loaded || loaded.sentences.length === 0) return;
    seenEpKey.add(k);
    epPool.push({ meta, loaded });
  };

  // Shared episodes first (highest value: visible to BOTH Nathan and Schoenin!)
  for (const m of watchedList.filter(x => x.shared)) pushEp(m);
  // Nathan's top recent non-shared episodes (e.g. steins-gate, black-clover)
  for (const m of watchedList.filter(x => !x.shared && x.nathan_max_pos !== null).slice(0, 14)) pushEp(m);
  // Schoenin's top recent non-shared episodes (e.g. MHA s02e13-18, erased ep-02-07, alice-in-borderland)
  for (const m of watchedList.filter(x => !x.shared && x.schoenin_max_pos !== null).slice(0, 16)) pushEp(m);

  const selectedScenes = [];
  const usedCueKeys = new Set(); // avoid picking exact same cue for two grammar points if possible

  for (const entry of targetEntries) {
    const needles = deriveHarvestNeedles(entry);
    if (needles.length === 0) continue;

    const candidates = [];
    for (const { meta, loaded } of epPool) {
      const enCues = loadEnCuesForEpisode(meta.anime_id, meta.ep_id, loaded.subtitle_file);
      let bestInEp = null;
      for (let idx = 0; idx < loaded.sentences.length; idx++) {
        const sent = loaded.sentences[idx];
        const okNathan = meta.nathan_max_pos !== null && sent.start <= meta.nathan_max_pos + 1.0;
        const okSchoenin = meta.schoenin_max_pos !== null && sent.start <= meta.schoenin_max_pos + 1.0;
        if (!okNathan && !okSchoenin) continue;
        if (!sent.clean_jp || sent.clean_jp.includes('♪')) continue;

        const matchRes = matchEntryInSentence(entry, needles, sent.clean_jp);
        if (!matchRes) continue;

        const maxPosForNeighbors = (okNathan && okSchoenin)
          ? Math.min(meta.nathan_max_pos, meta.schoenin_max_pos)
          : (okNathan ? meta.nathan_max_pos : meta.schoenin_max_pos);
        const { prev_jp, next_jp, window_lines } = extractSceneNeighbors(loaded.sentences, idx, maxPosForNeighbors);
        const enText = matchEnAt(enCues, sent.start, sent.end);
        const score = scoreCandidateSentence(sent, entry, meta, matchRes, prev_jp, next_jp, enText);
        if (score < 0) continue;

        if (!bestInEp || score > bestInEp.score) {
          bestInEp = {
            score,
            entry,
            anime_id: meta.anime_id,
            show_title: prettyShowTitle(meta.anime_id, corpusShowMap),
            ep_id: meta.ep_id,
            start_sec: Number(sent.start.toFixed(1)),
            raw_start: sent.start,
            jp: sent.clean_jp,
            prev_jp,
            next_jp,
            en: enText,
            hl_text: matchRes.hl_text,
            speaker: sent.speaker,
            window_lines,
            seen_by_nathan: okNathan,
            seen_by_schoenin: okSchoenin,
            synopsis: synopses.episodes?.[`${meta.anime_id}/${meta.ep_id}`]?.episode_summary || '',
          };
        }
      }
      if (bestInEp) candidates.push(bestInEp);
    }

    if (candidates.length === 0) continue;
    candidates.sort((a, b) => b.score - a.score);

    // Pick up to 2 distinct scenes per grammar point:
    // Goal: ensure BOTH Nathan and Schoenin have at least 1 watched scene when available!
    const pickedForEntry = [];
    const pickCand = (c) => {
      const key = makeLessonKey(entry.id, c.anime_id, c.ep_id, c.start_sec);
      const cueSig = `${c.anime_id}::${c.ep_id}::${c.start_sec.toFixed(1)}`;
      if (pickedForEntry.some(x => x.anime_id === c.anime_id && x.ep_id === c.ep_id)) return false;
      if (usedCueKeys.has(cueSig) && candidates.length > 3) return false;
      if (!opts.force && existingLessons[key]) {
        pickedForEntry.push({ ...c, key, alreadyBaked: true });
        return true;
      }
      usedCueKeys.add(cueSig);
      pickedForEntry.push({ ...c, key, alreadyBaked: false });
      return true;
    };

    // 1st pick: overall highest-scoring watched scene (usually shared!)
    pickCand(candidates[0]);

    // 2nd pick: prefer a different show/episode, especially covering the other user if 1st pick was single-user
    if (pickedForEntry.length > 0 && pickedForEntry.length < opts.perPoint) {
      const first = pickedForEntry[0];
      const needNathan = !first.seen_by_nathan;
      const needSchoenin = !first.seen_by_schoenin;
      const secondPool = candidates.slice(1).sort((a, b) => {
        let sa = a.score;
        let sb = b.score;
        if (a.anime_id !== first.anime_id) sa += 25;
        if (b.anime_id !== first.anime_id) sb += 25;
        if (needNathan && a.seen_by_nathan) sa += 50;
        if (needNathan && b.seen_by_nathan) sb += 50;
        if (needSchoenin && a.seen_by_schoenin) sa += 50;
        if (needSchoenin && b.seen_by_schoenin) sb += 50;
        return sb - sa;
      });
      for (const c of secondPool) {
        if (pickCand(c)) break;
      }
    }

    for (const c of pickedForEntry) {
      if (!c.alreadyBaked) selectedScenes.push(c);
    }
    if (selectedScenes.length >= opts.maxScenes) break;
  }

  return selectedScenes.slice(0, opts.maxScenes);
}

function harvestSingleEpisodeScenes(corpus, animeId, epIdFilter, synopses, corpusShowMap, existingLessons, opts) {
  const tokDir = path.join(MEDIA_DIR, animeId, '.tokens');
  if (!fs.existsSync(tokDir)) return [];

  let epIds = [];
  if (epIdFilter) {
    if (fs.existsSync(path.join(tokDir, `${epIdFilter}.json`))) epIds = [epIdFilter];
  } else {
    epIds = fs.readdirSync(tokDir)
      .filter(f => f.endsWith('.json'))
      .map(f => f.replace(/\.json$/, ''))
      .sort();
    // When invoked per-show without --ep, focus on episodes with fewest baked grammar scenes (up to 4 eps)
    const epCounts = new Map();
    for (const l of Object.values(existingLessons)) {
      if (l && l.anime_id === animeId) {
        epCounts.set(l.ep_id, (epCounts.get(l.ep_id) || 0) + 1);
      }
    }
    epIds = epIds.filter(e => (epCounts.get(e) || 0) < opts.maxPerEp).slice(0, 4);
  }

  // Count how many baked lessons each grammar_id already has globally
  const grammarCoverage = new Map();
  for (const l of Object.values(existingLessons)) {
    if (l && l.grammar_id) {
      grammarCoverage.set(l.grammar_id, (grammarCoverage.get(l.grammar_id) || 0) + 1);
    }
  }

  // Prioritize grammar points with low coverage and reasonable corpus hits
  const entries = corpus.entries
    .filter(e => e.corpus_hits > 0)
    .map(e => ({ entry: e, needles: deriveHarvestNeedles(e) }))
    .filter(x => x.needles.length > 0)
    .sort((a, b) => {
      const ca = grammarCoverage.get(a.entry.id) || 0;
      const cb = grammarCoverage.get(b.entry.id) || 0;
      if (ca !== cb) return ca - cb;
      return a.entry.pedagogical_order - b.entry.pedagogical_order;
    });

  const out = [];
  for (const epId of epIds) {
    const loaded = loadEpisodeSentences(animeId, epId);
    if (!loaded || loaded.sentences.length === 0) continue;
    const enCues = loadEnCuesForEpisode(animeId, epId, loaded.subtitle_file);
    const meta = {
      anime_id: animeId,
      ep_id: epId,
      nathan_max_pos: Infinity,
      schoenin_max_pos: Infinity,
    };

    const epPicks = [];
    const usedSentIdx = new Set();
    for (const { entry, needles } of entries) {
      if (epPicks.length >= opts.maxPerEp) break;
      let best = null;
      for (let idx = 0; idx < loaded.sentences.length; idx++) {
        if (usedSentIdx.has(idx)) continue;
        const sent = loaded.sentences[idx];
        const m = matchEntryInSentence(entry, needles, sent.clean_jp);
        if (!m) continue;
        const { prev_jp, next_jp, window_lines } = extractSceneNeighbors(loaded.sentences, idx, Infinity);
        const enText = matchEnAt(enCues, sent.start, sent.end);
        const sc = scoreCandidateSentence(sent, entry, meta, m, prev_jp, next_jp, enText);
        if (sc < 0) continue;
        const key = makeLessonKey(entry.id, animeId, epId, sent.start);
        if (!opts.force && existingLessons[key]) continue;
        if (!best || sc > best.score) {
          best = {
            score: sc,
            idx,
            key,
            entry,
            anime_id: animeId,
            show_title: prettyShowTitle(animeId, corpusShowMap),
            ep_id: epId,
            start_sec: Number(sent.start.toFixed(1)),
            jp: sent.clean_jp,
            prev_jp,
            next_jp,
            en: enText,
            hl_text: m.hl_text,
            speaker: sent.speaker,
            window_lines,
            synopsis: synopses.episodes?.[`${animeId}/${epId}`]?.episode_summary || '',
          };
        }
      }
      if (best) {
        usedSentIdx.add(best.idx);
        grammarCoverage.set(entry.id, (grammarCoverage.get(entry.id) || 0) + 1);
        epPicks.push(best);
      }
    }
    out.push(...epPicks);
  }
  return out;
}

function harvestAllCatalogScenes(corpus, synopses, corpusShowMap, existingLessons, opts) {
  const entries = corpus.entries
    .filter(e => e.corpus_hits > 0 && Array.isArray(e.sample_cues) && e.sample_cues.length > 0)
    .slice(0, opts.limitPoints || corpus.entries.length);

  const out = [];
  for (const entry of entries) {
    let added = 0;
    for (const sc of entry.sample_cues) {
      if (added >= opts.perPoint) break;
      const loaded = loadEpisodeSentences(sc.anime_id, sc.ep_id);
      if (!loaded) continue;
      // Locate matching sentence by timestamp or cleaned text
      let idx = loaded.sentences.findIndex(s => Math.abs(s.start - sc.start_sec) <= 0.6);
      if (idx < 0) {
        const cleanSc = cleanGrammarSentence(sc.jp || '');
        idx = loaded.sentences.findIndex(s => s.clean_jp === cleanSc);
      }
      if (idx < 0) continue;
      const sent = loaded.sentences[idx];
      const key = makeLessonKey(entry.id, sc.anime_id, sc.ep_id, sent.start);
      if (!opts.force && existingLessons[key]) {
        added++;
        continue;
      }
      const { prev_jp, next_jp, window_lines } = extractSceneNeighbors(loaded.sentences, idx, Infinity);
      out.push({
        key,
        entry,
        anime_id: sc.anime_id,
        show_title: sc.show_title || prettyShowTitle(sc.anime_id, corpusShowMap),
        ep_id: sc.ep_id,
        start_sec: Number(sent.start.toFixed(1)),
        jp: sent.clean_jp,
        prev_jp,
        next_jp,
        en: sc.en || '',
        hl_text: sc.hl_text || '',
        speaker: sent.speaker,
        window_lines,
        synopsis: synopses.episodes?.[`${sc.anime_id}/${sc.ep_id}`]?.episode_summary || '',
      });
      added++;
    }
  }
  return out;
}

// ---------------- Gemini Flash Prompt & Strict Validator ----------------

const GRAMMAR_ORACLE_SYSTEM_PROMPT = `You are Sango's master Japanese immersion mentor writing concise, emotionally alive, scene-grounded grammar lessons for anime learners.

For each numbered scene item (given: id, show title, episode, optional episode synopsis, surrounding dialogue window with >>> marking the target line, target Japanese line, optional English line, and the exact target grammar pattern + matched highlight span):

Write THREE short, crystal-clear, warm, natural-English fields tailored specifically to THIS exact anime moment:

1. "scene_setup" (EXACTLY 1 vivid sentence, 12–28 words):
   Ground the exact emotional or narrative moment right here in this episode (who is reacting to what, or the tension/mood of the beat). Stay faithful to the dialogue window and episode synopsis — never invent character names or plot events not supported by the context.

2. "why_here" (EXACTLY 2 warm, natural-language sentences, 25–64 words total):
   Explain WHY the speaker chose THIS exact grammar point right here — its emotional charge, speaker stance, or subtle contrast against a plainer textbook alternative (e.g., how [[〜のに]] adds **sting and disbelief** vs neutral 「けど」, or how [[〜のかよ]] snaps with *incredulity* → "wait, seriously?!"). Write like a thoughtful friend who knows Japanese deeply, NOT a dry textbook.

3. "spotlight_note" (EXACTLY 1 crisp whisper, 10–30 words):
   Unpack the exact inflection, contraction, or word pairing directly around the matched grammar span in THIS line (e.g. quoting the exact Japanese chunk like 「勝てるのに」 or 「俺でさえ」 and showing how it fuses together with [[target]]).

CANONICAL SANGO ORACLE FORMAT (SANGO_ORACLE_FORMAT_V1 — Sango automatically separates sub-beats and formats these):
- «...»   : Spoken Voice sub-beat! Wrap any vivid spoken feeling or natural English voice translation in «...» (optionally followed by "(日本語)") so Sango gives it its own dedicated italic Spoken Feel sub-beat separated cleanly from Forward Explanation (e.g. «Oh, he grew up in Sapporo — *no wonder* he's unfazed!»).
- [[...]] : spotlight the target grammar piece (e.g. [[でさえ]], [[〜ばいいのに]])
- 「...」 : quote exact Japanese words/chunks from the scene (e.g. 「俺でさえ」, 「けど」)
- **...** : highlight the core emotional or conceptual punch (use sparingly — 1–2 per lesson)
- *...*   : subtle spoken tone or stress
- -> or → : nuance shift or literal-to-felt jump (e.g. 「俺でさえ」 → "even her own son")
- vs      : contrast with a plainer alternative (e.g. 「俺も」 vs [[俺でさえ]])
- ||      : optional deliberate sub-beat break between Forward Explanation and Spoken Voice in "why_here"

STRICT RULES:
- Return ONLY valid JSON matching: { "items": [ { "id": "...", "scene_setup": "...", "why_here": "...", "spotlight_note": "..." } ] }
- Include EVERY input "id" exactly once.
- NEVER use markdown block syntax (no # headers, no bullet lists, no numbered lists, no code fences).
- NEVER repeat the generic meaning_short definition verbatim; every sentence must anchor directly to what the speaker is doing/feeling in THIS exact scene.
- Never use raw telemetry, JLPT jargon ("N3 grammar"), or robotic filler.`;

function validateLessonItem(item) {
  if (!item || typeof item !== 'object') return null;
  const cleanStr = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const scene_setup = cleanStr(item.scene_setup);
  const why_here = cleanStr(item.why_here);
  const spotlight_note = cleanStr(item.spotlight_note);
  if (scene_setup.length < 24 || scene_setup.length > 340) return null;
  if (why_here.length < 45 || why_here.length > 620) return null;
  if (spotlight_note.length < 18 || spotlight_note.length > 300) return null;
  // Reject markdown block syntax (code fences, headings, leading list bullets) while allowing canonical **bold** / *italic* / [[target]] / ||
  if (/```|^\s*(?:#+ |-\s|\*\s)/.test(scene_setup) || /```|^\s*(?:#+ |-\s|\*\s)/.test(why_here)) return null;
  return { scene_setup, why_here, spotlight_note };
}

async function callGeminiGrammarBatch(batch, apiKey, models) {
  const payload = batch.map((s, i) => ({
    id: `s${i}`,
    show: s.show_title,
    episode: s.ep_id,
    episode_synopsis: s.synopsis ? s.synopsis.slice(0, 260) : '',
    grammar_id: s.entry.id,
    pattern: s.entry.pattern,
    meaning_short: s.entry.meaning_short,
    matched_span: s.hl_text,
    dialogue_window: s.window_lines,
    target_jp: s.jp,
    target_en: s.en || '',
  }));

  let lastErr = '';
  for (const model of models) {
    const genCfg = {
      responseMimeType: 'application/json',
      temperature: 0.35,
      maxOutputTokens: 16384,
      thinkingConfig: { thinkingLevel: 'LOW' },
    };
    const reqBody = JSON.stringify({
      systemInstruction: { parts: [{ text: GRAMMAR_ORACLE_SYSTEM_PROMPT }] },
      contents: [{ parts: [{ text: JSON.stringify(payload) }] }],
      generationConfig: genCfg,
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 65000);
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
          lastErr = `${model} HTTP ${res.status}: ${errTxt.slice(0, 140)}`;
          if (res.status === 429 || res.status === 503 || res.status >= 500) {
            await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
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
        await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
      }
    }
  }
  throw new Error(`All Gemini models failed: ${lastErr}`);
}

// ---------------- CLI ----------------

function parseArgs(argv) {
  const opts = {
    mode: null, // 'targeted' | 'anime' | 'all'
    anime: null,
    ep: null,
    force: false,
    dryRun: false,
    model: null,
    batchSize: 6,
    limitPoints: 45,
    limitPointsExplicit: false,
    maxScenes: 86,
    perPoint: 2,
    maxPerEp: 6,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--targeted') opts.mode = 'targeted';
    else if (a === '--all') { opts.mode = 'all'; if (!opts.limitPointsExplicit) opts.limitPoints = 0; }
    else if (a === '--anime') { opts.mode = 'anime'; opts.anime = argv[++i]; }
    else if (a === '--ep') opts.ep = argv[++i];
    else if (a === '--force') opts.force = true;
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--model') opts.model = argv[++i];
    else if (a === '--batch-size') opts.batchSize = Math.max(1, Math.min(12, parseInt(argv[++i], 10) || 6));
    else if (a === '--limit-points') { opts.limitPoints = Math.max(1, parseInt(argv[++i], 10) || 45); opts.limitPointsExplicit = true; }
    else if (a === '--max-scenes') opts.maxScenes = Math.max(1, parseInt(argv[++i], 10) || 72);
    else if (a === '--per-point') opts.perPoint = Math.max(1, Math.min(3, parseInt(argv[++i], 10) || 2));
    else if (a === '--max-per-ep') opts.maxPerEp = Math.max(1, Math.min(16, parseInt(argv[++i], 10) || 6));
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.mode) {
    console.error('Usage: node scripts/bake_grammar_oracle.mjs [--targeted | --anime <id> [--ep <ep>] | --all] [--force] [--dry-run]');
    process.exit(1);
  }
  if (!fs.existsSync(CORPUS_PATH)) {
    console.error('Missing data/grammar_corpus.json');
    process.exit(1);
  }

  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, 'utf8'));
  const synopses = loadSynopses();

  // Build anime_id -> pretty show_title map from corpus sample_cues
  const corpusShowMap = new Map();
  for (const e of corpus.entries || []) {
    for (const sc of e.sample_cues || []) {
      if (sc.anime_id && sc.show_title && !corpusShowMap.has(sc.anime_id)) {
        corpusShowMap.set(sc.anime_id, sc.show_title);
      }
    }
  }

  const oracleDoc = loadExistingOracle();
  let scenes = [];

  if (opts.mode === 'targeted') {
    const { list } = collectDemoProfilesWatched();
    console.log(`[grammar-oracle] Targeted mode: found ${list.length} watched episodes w/ tokens (${list.filter(x => x.shared).length} shared between Nathan & Schoenin)`);
    scenes = harvestTargetedScenes(corpus, list, synopses, corpusShowMap, oracleDoc.lessons, opts);
  } else if (opts.mode === 'anime') {
    if (!opts.anime) {
      console.error('Missing --anime <anime_id>');
      process.exit(1);
    }
    scenes = harvestSingleEpisodeScenes(corpus, opts.anime, opts.ep, synopses, corpusShowMap, oracleDoc.lessons, opts);
  } else if (opts.mode === 'all') {
    scenes = harvestAllCatalogScenes(corpus, synopses, corpusShowMap, oracleDoc.lessons, opts);
  }

  const distinctGrammar = new Set(scenes.map(s => s.entry.id));
  const distinctShows = new Set(scenes.map(s => s.anime_id));
  console.log(`[grammar-oracle] Queued ${scenes.length} scenes across ${distinctGrammar.size} grammar points & ${distinctShows.size} shows (existing baked: ${Object.keys(oracleDoc.lessons).length})`);

  if (opts.dryRun) {
    const byLv = {};
    for (const s of scenes) byLv[s.entry.jlpt] = (byLv[s.entry.jlpt] || 0) + 1;
    console.log('[grammar-oracle] Dry-run chapter distribution:', byLv);
    for (const s of scenes.slice(0, 15)) {
      console.log(`  ${s.key} | ${s.entry.jlpt} | ${s.entry.pattern} | jp=${s.jp.slice(0, 32)}`);
    }
    return;
  }

  if (scenes.length === 0) {
    console.log('[grammar-oracle] Nothing new to bake.');
    return;
  }

  const apiKey = loadGeminiKey();
  const models = opts.model
    ? [opts.model, ...DEFAULT_MODELS.filter(m => m !== opts.model)]
    : DEFAULT_MODELS;

  let baked = 0;
  let skippedInvalid = 0;
  let usedModel = models[0];
  let totalPromptTok = 0;
  let totalOutTok = 0;

  const batches = [];
  for (let i = 0; i < scenes.length; i += opts.batchSize) {
    batches.push({ num: Math.floor(i / opts.batchSize) + 1, items: scenes.slice(i, i + opts.batchSize) });
  }
  const totalBatches = batches.length;
  const CONCURRENCY = Math.min(6, totalBatches);
  let cursor = 0;

  async function worker() {
    while (cursor < totalBatches) {
      const myIdx = cursor++;
      const b = batches[myIdx];
      try {
        const res = await callGeminiGrammarBatch(b.items, apiKey, models);
        usedModel = res.model;
        if (res.usage) {
          totalPromptTok += Number(res.usage.promptTokenCount || 0);
          totalOutTok += Number(res.usage.candidatesTokenCount || 0);
        }
        const byId = new Map();
        for (const it of res.items) {
          if (it && it.id) byId.set(String(it.id), it);
        }
        let batchOk = 0;
        for (let j = 0; j < b.items.length; j++) {
          const s = b.items[j];
          const rawItem = byId.get(`s${j}`);
          const valid = validateLessonItem(rawItem);
          if (!valid) {
            skippedInvalid++;
            continue;
          }
          oracleDoc.lessons[s.key] = {
            grammar_id: s.entry.id,
            pattern: s.entry.pattern,
            anime_id: s.anime_id,
            ep_id: s.ep_id,
            start_sec: s.start_sec,
            jp: s.jp,
            prev_jp: s.prev_jp || '',
            next_jp: s.next_jp || '',
            scene_setup: valid.scene_setup,
            why_here: valid.why_here,
            spotlight_note: valid.spotlight_note,
          };
          baked++;
          batchOk++;
        }
        oracleDoc.model = usedModel;
        saveOracleAtomic(oracleDoc);
        console.log(`[grammar-oracle] Batch ${b.num}/${totalBatches} ok (${batchOk}/${b.items.length}, model=${usedModel})`);
      } catch (err) {
        console.error(`[grammar-oracle] Batch ${b.num}/${totalBatches} failed: ${err && err.message ? err.message : String(err)}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  console.log(
    `[grammar-oracle] Done! Baked ${baked} new lessons (${skippedInvalid} invalid skipped). ` +
    `Total in data/grammar_oracle.json: ${Object.keys(oracleDoc.lessons).length} | ` +
    `tokens: in=${totalPromptTok} out=${totalOutTok}`
  );
}

main().catch((err) => {
  console.error('[grammar-oracle] ERROR:', err && err.message ? err.message : String(err));
  process.exit(1);
});
