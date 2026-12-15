#!/usr/bin/env node
/**
 * Sango Automated Grammar Matcher Precision Audit (`scripts/audit_grammar_precision.mjs`)
 *
 * Samples the top harvested real-anime cues for every entry in `data/grammar_corpus.json`
 * and verifies with Gemini Flash whether the cue GENUINELY uses that grammar point (catching
 * false-positive collisions like `気になる` inside `〜気はない`).
 *
 * Automatically writes precision-tightening `negative_guards` into
 * `scripts/grammar_packs/99_precision_guards.json` so rebuilding `data/grammar_corpus.json`
 * purges every false-positive hit cleanly!
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CORPUS_PATH = path.join(ROOT, "data", "grammar_corpus.json");
const SECRETS_PATH = path.join(ROOT, "data", "secrets.json");
const OUT_GUARDS = path.join(__dirname, "grammar_packs", "99_precision_guards.json");

const MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"];
const BATCH_SIZE = 28;
const CONCURRENCY = 5;

function loadApiKey() {
  if (process.env.GEMINI_API_KEY?.trim()) return process.env.GEMINI_API_KEY.trim();
  const sec = JSON.parse(fs.readFileSync(SECRETS_PATH, "utf8"));
  if (!sec?.gemini_api_key?.trim()) throw new Error("Missing gemini_api_key");
  return sec.gemini_api_key.trim();
}

const AUDIT_SYSTEM = `You are a strict Japanese linguistics QA auditor checking automated grammar-pattern matches in anime subtitles.
For each item (id, grammar_id, pattern, meaning_short, matched_span, jp, en):
Decide whether the Japanese subtitle ACTUALLY instantiates the intended grammar point (true) OR is a false-positive lexical/substring collision (false — e.g. 気になる matched against 〜気はない, できた matched against 〜てくる, 外れる matched against 〜はずだ).

Return STRICT JSON:
{
  "results": [
    {
      "id": "c0",
      "ok": true | false,
      "bad_phrase": "<if ok=false: the exact 2-6 Japanese-char colliding word/phrase in jp to add to negative_guards; empty string if ok=true>",
      "bad_pattern": "<if ok=false and matched_span itself is an unrelated idiom that does not belong to this grammar point: matched_span; else empty string>"
    }
  ]
}
Be strict on genuine false positives, but do NOT reject valid casual/spoken anime uses of the grammar point.`;

async function auditBatch(items, apiKey) {
  const payload = items.map((it, i) => ({
    id: `c${i}`,
    grammar_id: it.grammar_id,
    pattern: it.pattern,
    meaning_short: it.meaning_short,
    matched_span: it.hl_text,
    jp: it.jp,
    en: it.en || "",
  }));
  let lastErr = null;
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const genCfg = { temperature: 0.1, maxOutputTokens: 16384, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "LOW" } };
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: AUDIT_SYSTEM }] },
            contents: [{ role: "user", parts: [{ text: JSON.stringify(payload) }] }],
            generationConfig: genCfg,
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const parsed = JSON.parse(raw.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim());
        return parsed.results || [];
      } catch (e) {
        lastErr = e;
        await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
}

async function main() {
  const apiKey = loadApiKey();
  const corpus = JSON.parse(fs.readFileSync(CORPUS_PATH, "utf8"));
  const entries = corpus.entries || [];

  // Sample up to 2 top sample_cues per grammar point across all entries
  const checks = [];
  for (const e of entries) {
    const cues = Array.isArray(e.sample_cues) ? e.sample_cues.slice(0, 2) : [];
    for (const c of cues) {
      if (!c?.jp) continue;
      checks.push({
        grammar_id: e.id,
        pattern: e.pattern,
        meaning_short: e.meaning_short,
        hl_text: c.hl_text || "",
        jp: c.jp,
        en: c.en || "",
      });
    }
  }
  console.log(`[precision-audit] Auditing ${checks.length} harvested cues across ${entries.length} grammar points...`);

  const batches = [];
  for (let i = 0; i < checks.length; i += BATCH_SIZE) {
    batches.push(checks.slice(i, i + BATCH_SIZE));
  }

  let cursor = 0;
  let totalOk = 0;
  let totalBad = 0;
  const guardsByGid = new Map();
  const badPatsByGid = new Map();

  async function worker() {
    while (cursor < batches.length) {
      const bi = cursor++;
      const batch = batches[bi];
      try {
        const res = await auditBatch(batch, apiKey);
        const byId = new Map(res.map((r) => [String(r.id), r]));
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i];
          const verdict = byId.get(`c${i}`);
          if (!verdict || verdict.ok !== false) {
            totalOk++;
            continue;
          }
          totalBad++;
          const bp = String(verdict.bad_phrase || "").trim();
          const bpat = String(verdict.bad_pattern || "").trim();
          if (bp.length >= 2 && bp.length <= 10) {
            if (!guardsByGid.has(item.grammar_id)) guardsByGid.set(item.grammar_id, new Set());
            guardsByGid.get(item.grammar_id).add(bp);
          }
          if (bpat.length >= 2 && bpat.length <= 12) {
            if (!badPatsByGid.has(item.grammar_id)) badPatsByGid.set(item.grammar_id, new Set());
            badPatsByGid.get(item.grammar_id).add(bpat);
          }
        }
        if ((bi + 1) % 10 === 0 || bi + 1 === batches.length) {
          console.log(`[precision-audit] Batch ${bi + 1}/${batches.length} (ok=${totalOk}, flagged=${totalBad})`);
        }
      } catch (err) {
        console.warn(`[precision-audit] Batch ${bi + 1} error: ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batches.length) }, () => worker()));

  const existingOverridesById = new Map();
  if (fs.existsSync(OUT_GUARDS)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUT_GUARDS, "utf8"));
      for (const pe of prev.entries || []) {
        if (pe && pe.id) existingOverridesById.set(pe.id, pe);
      }
    } catch {}
  }

  const overridesById = new Map(existingOverridesById);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const touchedIds = new Set([...guardsByGid.keys(), ...badPatsByGid.keys()]);
  for (const gid of touchedIds) {
    const e = byId.get(gid);
    if (!e) continue;
    const prev = overridesById.get(gid);
    const pats = e.matchers?.patterns || [];
    const rawAddGuards = [...(guardsByGid.get(gid) || [])];
    // Never accept a negative_guard that is a substring of one of this entry's own positive patterns,
    // nor a tiny 2-char pure-hiragana fragment that causes widespread collateral damage.
    const safeAddGuards = rawAddGuards.filter((g) => {
      if (pats.some((p) => p.includes(g))) return false;
      if (g.length <= 2 && /^[\u3040-\u309F]+$/.test(g)) return false;
      return true;
    });
    const prevGuards = [
      ...(prev?.add_negative_guards || []),
      ...(prev?.matchers?.negative_guards || []),
    ].filter((g) => !pats.some((p) => p.includes(g)));
    const nextGuards = [...new Set([...prevGuards, ...safeAddGuards])];
    if (!nextGuards.length) continue;
    overridesById.set(gid, {
      id: gid,
      pattern: e.pattern,
      add_negative_guards: nextGuards,
    });
  }
  const overrides = [...overridesById.values()];

  fs.mkdirSync(path.dirname(OUT_GUARDS), { recursive: true });
  fs.writeFileSync(
    OUT_GUARDS,
    JSON.stringify({ schema_version: 1, audited_cues: checks.length, ok: totalOk, flagged: totalBad, entries: overrides }, null, 2) + "\n",
    "utf8",
  );
  console.log(`[precision-audit] DONE! ok=${totalOk}/${checks.length} (${((totalOk / Math.max(1, checks.length)) * 100).toFixed(1)}%), total hardened rules=${overrides.length} (+${touchedIds.size} updated) -> ${OUT_GUARDS}`);
}

main().catch((err) => {
  console.error("[precision-audit] FATAL:", err);
  process.exit(1);
});
