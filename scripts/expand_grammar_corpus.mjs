#!/usr/bin/env node
/**
 * Sango 2-Stage Grammar Corpus Expander & Sanitizer
 *
 * Stage A (Fast Gap Diff): Queries Gemini in parallel per level (N5/N4/N3/N2/N1/Spoken)
 *   for ONLY pattern strings from JLPTSensei + Bunpro + DOJG + Spoken Anime that are NOT
 *   in our existing 517-entry corpus, then deduplicates deterministically in JS BEFORE authoring!
 * Stage B (Parallel Authoring): Fans out 20-pattern batches across 5 concurrent workers
 *   on `gemini-3.5-flash-lite` / `gemini-3-flash-preview` to write full Sango-voice entries
 *   with precision-first matchers & negative_guards -> `scripts/grammar_packs/*.json`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CORPUS_PATH = path.join(ROOT, "data", "grammar_corpus.json");
const SECRETS_PATH = path.join(ROOT, "data", "secrets.json");
const PACKS_DIR = path.join(__dirname, "grammar_packs");

const GAP_MODELS = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite"];
const AUTHOR_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"];
const VALID_CONSTELLATIONS = new Set([
  "foundations",
  "conditionals",
  "contrast",
  "causation",
  "aspect_regret",
  "nuance_formal",
  "spoken",
]);
const VALID_REGISTERS = new Set(["spoken", "neutral", "formal", "literary"]);
const HARVEST_SEEDS = [
  "私は", "僕は", "俺は", "を飲", "を食", "を見", "を聞", "を開", "を持",
  "を忘", "を覚", "を探", "と話", "と会", "に行", "に来",
];

function loadApiKey() {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  const sec = JSON.parse(fs.readFileSync(SECRETS_PATH, "utf8"));
  if (!sec?.gemini_api_key?.trim()) throw new Error("Missing gemini_api_key in data/secrets.json");
  return sec.gemini_api_key.trim();
}

function normPat(s) {
  return String(s || "")
    .replace(/\([^)]*\)/g, "")
    .replace(/（[^）]*）/g, "")
    .replace(/[〜～~・\s、。！？!?.,'"`]/g, "")
    .trim();
}

function hasJp(s) {
  return /[\u3040-\u30FF\u4E00-\u9FFF々]/.test(String(s || ""));
}

async function callGeminiJson(apiKey, models, systemPrompt, userPrompt, maxTokens = 16384) {
  let lastErr = null;
  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 55000);
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: userPrompt }] }],
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: maxTokens,
              responseMimeType: "application/json",
              thinkingConfig: { thinkingLevel: "LOW" },
            },
          }),
        });
        clearTimeout(timer);
        if (!res.ok) {
          const txt = await res.text().catch(() => "");
          throw new Error(`HTTP ${res.status} (${model}): ${txt.slice(0, 140)}`);
        }
        const data = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const cleaned = raw.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
        return JSON.parse(cleaned);
      } catch (err) {
        clearTimeout(timer);
        lastErr = err;
        await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
      }
    }
  }
  throw lastErr || new Error("Gemini call failed");
}

function sanitizeBaseOverrides() {
  const overrides = [
    {
      id: "g_tsumori_nai",
      structure: "Verb (Dictionary Form) + 気がある / 気はない / 気がない",
      matchers: {
        patterns: [
          "気はない", "気がない", "気がある",
          "気はなかった", "気がなかった", "気があった",
          "気もなかった", "気なんてない",
        ],
        negative_guards: [
          "気になる", "気になった", "気になって", "やる気",
          "元気", "天気", "病気", "電気", "空気", "人気", "雰囲気", "勇気", "本気",
        ],
      },
    },
    {
      id: "g_te_kuru",
      matchers: {
        patterns: ["てくる", "でくる", "てきた", "てきます", "てきました", "てきて", "でくる"],
        negative_guards: ["できた", "できて", "できる", "出来"],
      },
    },
    {
      id: "g_to_shite",
      matchers: {
        patterns: ["として", "としての"],
        negative_guards: ["としては", "としても", "としたら", "とすれば"],
      },
    },
    {
      id: "g_dake",
      matchers: {
        patterns: ["だけ", "だけの", "だけで", "だけでも"],
        negative_guards: ["だけは", "だけに", "だけあって", "だけでなく", "ばかりでなく"],
      },
    },
  ];
  fs.writeFileSync(
    path.join(PACKS_DIR, "00_base_sanitized.json"),
    JSON.stringify({ schema_version: 1, entries: overrides }, null, 2) + "\n",
    "utf8",
  );
}

const GAP_TARGETS = [
  { jlpt: "N5", need: 28, diff: 1, pedBase: 600, desc: "JLPTSensei + Bunpro N5 grammar points (basic particles, tense/aspect, polite requests, comparisons, counters, basic connectors)" },
  { jlpt: "N4", need: 50, diff: 2, pedBase: 640, desc: "JLPTSensei + Bunpro N4 grammar points (giving/receiving, keigo/honorific/humble, conditionals, hearsay/appearance, auxiliary verbs, transitivity, everyday compound expressions)" },
  { jlpt: "N3", need: 55, diff: 3, pedBase: 710, desc: "JLPTSensei + Bunpro N3 grammar points (nuanced connectors, stance/judgment, emphasis, cause/effect, concession, time boundaries, mid-level compound expressions)" },
  { jlpt: "N2", need: 65, diff: 4, pedBase: 780, desc: "JLPTSensei + Bunpro N2 grammar points (formal written/spoken connectors, rhetorical negatives, limit/extent, regret, compound verb suffixes, journalistic & anime-drama structures)" },
  { jlpt: "N1", need: 140, diff: 5, pedBase: 860, desc: "JLPTSensei + Bunpro + DOJG N1 grammar points (advanced literary/formal/emphatic structures, classical remnants, rhetorical structures, formal compounds — span full あ〜わ syllabus!)" },
  { jlpt: "Spoken", need: 36, diff: 3, pedBase: 1020, desc: "Living Anime / Colloquial / Kansai / Casual contraction grammar patterns (slang contractions, rough/emphatic enders, anime dialogue patterns, Kansai-ben grammar, archaic/samurai/noble anime grammar)" },
];

const GAP_SYSTEM = `You are a Japanese curriculum auditor comparing our grammar list against the COMPLETE JLPTSensei + Bunpro + Dictionary of Japanese Grammar (DOJG) syllabus.
Given a target JLPT level and a list of ALREADY_COVERED patterns, return a JSON object:
{ "missing": [ { "pattern": "〜...", "hint": "<3-6 word English gloss>" }, ... ] }
Rules:
- EVERY single returned item MUST be a genuine, distinct Japanese grammar point at that level that is NOT already in ALREADY_COVERED (and not a minor spelling variant of one in ALREADY_COVERED).
- Never return bare vocabulary nouns unless they are true grammatical structures/expressions.
- Return at least the requested count if enough genuine points exist!`;

const AUTHOR_SYSTEM = `You are Sango's lead Japanese linguist authoring clean, natural-language grammar entries.
For EVERY input item in TARGET_PATTERNS, return one object inside { "entries": [ ... ] } with this exact schema:
{
  "id": "g_<unique_lowercase_romaji_slug>",
  "pattern": "<exact input pattern>",
  "reading": "<hiragana reading>",
  "meaning_short": "<crisp 3-10 word English gloss>",
  "intuition": "<2-3 warm, vivid, natural-language sentences explaining the feeling & nuance like a sharp friend speaking to you — at least 95 characters>",
  "structure": "<concise formation formula>",
  "constellation": "<one of: foundations | conditionals | contrast | causation | aspect_regret | nuance_formal | spoken>",
  "jlpt": "<exact target level>",
  "difficulty": <1..5>,
  "register": "<one of: spoken | neutral | formal | literary>",
  "near": ["<1-3 related grammar_id strings if known>"],
  "matchers": {
    "patterns": ["<3-7 high-precision literal Japanese surface forms/inflections; NEVER 1-char kana, NEVER unrelated idioms, NEVER synthetic noun anchors like 私は or を飲>"],
    "negative_guards": ["<common false-positive compounds/idioms containing the pattern to reject>"]
  },
  "fallback_examples": [
    { "jp": "<natural anime-style sentence using this exact grammar>", "en": "<natural English>", "hl_text": "<exact substring in jp>" },
    { "jp": "<second distinct natural sentence>", "en": "<natural English>", "hl_text": "<exact substring in jp>" }
  ]
}
CRITICAL: Precision-first matchers! Never mix unrelated idioms into matchers.patterns. Keep hl_text an exact substring of jp.`;

function validateEntry(raw, existingIds, existingNorms, jlpt, diff, pedOrder) {
  if (!raw || typeof raw !== "object") return null;
  let id = String(raw.id || "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_");
  if (!id.startsWith("g_")) id = "g_" + id;
  if (id.length < 4) return null;
  let finalId = id;
  let suffix = 2;
  while (existingIds.has(finalId)) {
    finalId = `${id}_${suffix++}`;
  }

  const pattern = String(raw.pattern || "").trim();
  const reading = String(raw.reading || "").trim();
  const meaning_short = String(raw.meaning_short || "").trim();
  const intuition = String(raw.intuition || "").trim();
  const structure = String(raw.structure || "").trim();
  if (!pattern || !hasJp(pattern) || !meaning_short || intuition.length < 65) return null;

  const clauses = pattern.split(/[\/／・]/).map(normPat).filter((c) => c.length >= 2);
  if (!clauses.length || clauses.every((c) => existingNorms.has(c))) return null;

  const constellation = VALID_CONSTELLATIONS.has(raw.constellation) ? raw.constellation : "nuance_formal";
  const register = VALID_REGISTERS.has(raw.register) ? raw.register : (jlpt === "Spoken" ? "spoken" : "neutral");
  const difficulty = Math.max(1, Math.min(5, Math.round(Number(raw.difficulty) || diff)));

  const rawPats = Array.isArray(raw.matchers?.patterns) ? raw.matchers.patterns : [];
  const patterns = [...new Set(
    rawPats
      .map((p) => String(p || "").trim().replace(/^[〜～~・]+|[〜～~。！？!?]+$/g, "").trim())
      .filter((p) => {
        const chars = [...p];
        if (chars.length < 2 || !hasJp(p)) return false;
        if (HARVEST_SEEDS.some((s) => p.includes(s) && !pattern.includes(s))) return false;
        return true;
      }),
  )].slice(0, 10);
  if (!patterns.length) return null;

  const negative_guards = [...new Set(
    (Array.isArray(raw.matchers?.negative_guards) ? raw.matchers.negative_guards : [])
      .map((g) => String(g || "").trim())
      .filter((g) => g.length >= 2 && hasJp(g)),
  )].slice(0, 12);

  const fallback_examples = (Array.isArray(raw.fallback_examples) ? raw.fallback_examples : [])
    .filter((ex) => ex && ex.jp && ex.en && hasJp(ex.jp))
    .slice(0, 2)
    .map((ex) => {
      const jp = String(ex.jp).trim();
      const en = String(ex.en).trim();
      let hl = String(ex.hl_text || "").trim();
      if (!hl || !jp.includes(hl)) hl = patterns.find((p) => jp.includes(p)) || "";
      return { jp, en, hl_text: hl };
    });
  if (fallback_examples.length < 2) return null;

  const near = Array.isArray(raw.near) ? raw.near.map((x) => String(x || "").trim()).filter(Boolean) : [];

  existingIds.add(finalId);
  for (const c of clauses) existingNorms.add(c);

  return {
    id: finalId,
    pattern,
    reading: reading || normPat(pattern),
    meaning_short,
    intuition,
    structure: structure || pattern,
    constellation,
    jlpt,
    difficulty,
    register,
    pedagogical_order: pedOrder,
    near,
    matchers: { patterns, negative_guards },
    fallback_examples,
  };
}

async function main() {
  fs.mkdirSync(PACKS_DIR, { recursive: true });
  // Remove partial scratch packs from interrupted run except 00_base_sanitized and 01_expansion_n5
  for (const f of fs.readdirSync(PACKS_DIR)) {
    if (f.startsWith("02_") || f.startsWith("03_") || f.startsWith("04_") || f.startsWith("05_") || f.startsWith("06_") || f.startsWith("07_")) {
      fs.unlinkSync(path.join(PACKS_DIR, f));
    }
  }
  sanitizeBaseOverrides();

  const apiKey = loadApiKey();
  const baseCorpus = JSON.parse(fs.readFileSync(CORPUS_PATH, "utf8"));
  const baseEntries = baseCorpus.entries || baseCorpus;

  const existingIds = new Set(baseEntries.map((e) => e.id));
  const existingNorms = new Set();
  const coveredList = [];
  for (const e of baseEntries) {
    coveredList.push(e.pattern);
    for (const c of String(e.pattern || "").split(/[\/／・]/)) {
      const n = normPat(c);
      if (n.length >= 2) existingNorms.add(n);
    }
  }

  // Keep already-finished 01_expansion_n5.json if present
  const n5CachePath = path.join(PACKS_DIR, "01_expansion_n5.json");
  let keptN5Count = 0;
  if (fs.existsSync(n5CachePath)) {
    const n5Doc = JSON.parse(fs.readFileSync(n5CachePath, "utf8"));
    for (const e of n5Doc.entries || []) {
      existingIds.add(e.id);
      coveredList.push(e.pattern);
      for (const c of String(e.pattern || "").split(/[\/／・]/)) {
        const n = normPat(c);
        if (n.length >= 2) existingNorms.add(n);
      }
      keptN5Count++;
    }
    console.log(`[expand] Kept cached 01_expansion_n5.json (${keptN5Count} N5 entries)`);
  }

  const coveredText = coveredList.join(", ");

  // STAGE A: Parallel fast gap discovery across remaining levels
  const levelsToDiscover = GAP_TARGETS.filter((t) => !(t.jlpt === "N5" && keptN5Count >= 20));
  console.log(`[expand] Stage A: Discovering exact missing patterns across ${levelsToDiscover.length} levels in parallel...`);
  const gapResults = await Promise.all(
    levelsToDiscover.map(async (t) => {
      const prompt = [
        `Level: ${t.jlpt} (${t.desc})`,
        `Request: List ${Math.round(t.need * 1.25)} genuinely MISSING ${t.jlpt} grammar patterns NOT present in ALREADY_COVERED.`,
        ``,
        `ALREADY_COVERED (${coveredList.length} patterns — skip ALL of these):`,
        coveredText,
      ].join("\n");
      const res = await callGeminiJson(apiKey, GAP_MODELS, GAP_SYSTEM, prompt, 16384);
      const list = Array.isArray(res?.missing) ? res.missing : [];
      return { target: t, rawMissing: list };
    }),
  );

  // Deduplicate discovered patterns strictly BEFORE authoring!
  const pendingNorms = new Set(existingNorms);
  const authorJobs = []; // { jlpt, diff, pedBase, items: [{pattern, hint}] }
  for (const { target, rawMissing } of gapResults) {
    const filtered = [];
    for (const m of rawMissing) {
      const p = String(m?.pattern || "").trim();
      const h = String(m?.hint || "").trim();
      if (!p || !hasJp(p)) continue;
      const clauses = p.split(/[\/／・]/).map(normPat).filter((c) => c.length >= 2);
      if (!clauses.length || clauses.every((c) => pendingNorms.has(c))) continue;
      for (const c of clauses) pendingNorms.add(c);
      filtered.push({ pattern: p, hint: h });
      if (filtered.length >= target.need) break;
    }
    console.log(`[expand] Gap diff ${target.jlpt}: ${filtered.length} confirmed-new patterns (from ${rawMissing.length} proposed)`);
    for (let i = 0; i < filtered.length; i += 20) {
      authorJobs.push({
        jlpt: target.jlpt,
        diff: target.diff,
        pedBase: target.pedBase + i,
        chunkIdx: Math.floor(i / 20) + 1,
        items: filtered.slice(i, i + 20),
      });
    }
  }

  // STAGE B: Parallel 5-worker authoring of ONLY confirmed-new patterns!
  console.log(`[expand] Stage B: Authoring ${authorJobs.reduce((a, j) => a + j.items.length, 0)} confirmed-new entries across ${authorJobs.length} batches (concurrency=5)...`);
  const entriesByLevel = new Map();
  let cursor = 0;

  async function worker() {
    while (cursor < authorJobs.length) {
      const job = authorJobs[cursor++];
      const t0 = Date.now();
      const prompt = [
        `Target JLPT/Category: ${job.jlpt} (default difficulty: ${job.diff})`,
        `Author full Sango entries for EVERY SINGLE ONE of these ${job.items.length} confirmed-new TARGET_PATTERNS:`,
        JSON.stringify(job.items),
      ].join("\n");
      try {
        const res = await callGeminiJson(apiKey, AUTHOR_MODELS, AUTHOR_SYSTEM, prompt, 24576);
        const rawList = Array.isArray(res?.entries) ? res.entries : [];
        if (!entriesByLevel.has(job.jlpt)) entriesByLevel.set(job.jlpt, []);
        const bucket = entriesByLevel.get(job.jlpt);
        let ok = 0;
        for (const r of rawList) {
          const clean = validateEntry(r, existingIds, existingNorms, job.jlpt, job.diff, job.pedBase + ok);
          if (clean) {
            bucket.push(clean);
            ok++;
          }
        }
        console.log(`[expand] ${job.jlpt}#${job.chunkIdx}: authored ${ok}/${job.items.length} clean (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      } catch (err) {
        console.warn(`[expand] ${job.jlpt}#${job.chunkIdx} error: ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(5, authorJobs.length) }, () => worker()));

  const fileOrder = { N5: "01_expansion_n5.json", N4: "02_expansion_n4.json", N3: "03_expansion_n3.json", N2: "04_expansion_n2.json", N1: "05_expansion_n1.json", Spoken: "06_expansion_spoken.json" };
  let totalAdded = keptN5Count;
  for (const [jlpt, list] of entriesByLevel.entries()) {
    const fname = fileOrder[jlpt] || `09_expansion_${jlpt.toLowerCase()}.json`;
    fs.writeFileSync(
      path.join(PACKS_DIR, fname),
      JSON.stringify({ schema_version: 1, jlpt, entries: list }, null, 2) + "\n",
      "utf8",
    );
    totalAdded += list.length;
    console.log(`[expand] Saved ${list.length} entries -> ${fname}`);
  }
  console.log(`\n[expand] COMPLETE! Base=${baseEntries.length} + Added=${totalAdded} = ${baseEntries.length + totalAdded} total grammar points.`);
}

main().catch((err) => {
  console.error("[expand] FATAL:", err);
  process.exit(1);
});
