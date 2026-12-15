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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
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

export function parseBatchVerdicts(rawResults, expectedIds) {
  const expectedSet = new Set(expectedIds);
  const validVerdicts = new Map();
  const missingIds = [];
  const duplicateIds = [];
  const malformedIds = [];
  const unexpectedIds = [];
  const unresolvedReasons = new Map();
  let malformedEntries = 0;

  if (!Array.isArray(rawResults)) {
    malformedEntries = 1;
    for (const id of expectedIds) {
      malformedIds.push(id);
      unresolvedReasons.set(id, "malformed results (expected array)");
    }
    return {
      validVerdicts,
      missingIds,
      duplicateIds,
      malformedIds,
      unexpectedIds,
      malformedEntries,
      unresolvedIds: [...expectedIds],
      unresolvedReasons,
      complete: false,
    };
  }

  const entriesById = new Map();
  for (const entry of rawResults) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof entry.id !== "string" || !entry.id.trim()) {
      malformedEntries++;
      continue;
    }
    const id = entry.id.trim();
    if (!expectedSet.has(id)) {
      unexpectedIds.push(id);
      continue;
    }
    if (!entriesById.has(id)) entriesById.set(id, []);
    entriesById.get(id).push(entry);
  }

  for (const id of expectedIds) {
    const list = entriesById.get(id) || [];
    if (list.length === 0) {
      missingIds.push(id);
      unresolvedReasons.set(id, "missing verdict");
      continue;
    }
    if (list.length > 1) {
      duplicateIds.push(id);
      unresolvedReasons.set(id, `duplicate verdict (${list.length}x)`);
      continue;
    }
    const v = list[0];
    if (typeof v.ok !== "boolean") {
      malformedIds.push(id);
      unresolvedReasons.set(id, `malformed ok (${v.ok === null ? "null" : typeof v.ok})`);
      continue;
    }
    validVerdicts.set(id, {
      id,
      ok: v.ok,
      bad_phrase: typeof v.bad_phrase === "string" ? v.bad_phrase : "",
      bad_pattern: typeof v.bad_pattern === "string" ? v.bad_pattern : "",
    });
  }

  const unresolvedIds = [...missingIds, ...duplicateIds, ...malformedIds];
  return {
    validVerdicts,
    missingIds,
    duplicateIds,
    malformedIds,
    unexpectedIds,
    malformedEntries,
    unresolvedIds,
    unresolvedReasons,
    complete: unresolvedIds.length === 0 && validVerdicts.size === expectedIds.length,
  };
}

export async function auditBatchWithRetries(items, invokeModel, opts = {}) {
  const maxOmissionRetries = opts.maxOmissionRetries ?? 2;
  let pending = items.map((item, origIndex) => ({ origIndex, item }));
  const verdictsByIndex = new Map();
  const unresolvedReasonsByIndex = new Map();
  const batchErrors = [];
  const stats = {
    attempts: 0,
    missingCount: 0,
    duplicateCount: 0,
    malformedCount: 0,
    unexpectedCount: 0,
  };

  for (let round = 0; round <= maxOmissionRetries && pending.length > 0; round++) {
    stats.attempts++;
    const roundItems = pending.map((p) => p.item);
    const expectedIds = pending.map((_, idx) => `c${idx}`);
    try {
      const rawResults = await invokeModel(roundItems);
      const parsed = parseBatchVerdicts(rawResults, expectedIds);
      stats.missingCount += parsed.missingIds.length;
      stats.duplicateCount += parsed.duplicateIds.length;
      stats.malformedCount += parsed.malformedIds.length + parsed.malformedEntries;
      stats.unexpectedCount += parsed.unexpectedIds.length;

      const nextPending = [];
      for (let idx = 0; idx < pending.length; idx++) {
        const id = `c${idx}`;
        const v = parsed.validVerdicts.get(id);
        if (v) {
          verdictsByIndex.set(pending[idx].origIndex, v);
          unresolvedReasonsByIndex.delete(pending[idx].origIndex);
        } else {
          unresolvedReasonsByIndex.set(pending[idx].origIndex, parsed.unresolvedReasons.get(id) || "unresolved");
          nextPending.push(pending[idx]);
        }
      }
      pending = nextPending;
    } catch (err) {
      const msg = err?.message || String(err);
      batchErrors.push(msg);
      for (const p of pending) {
        unresolvedReasonsByIndex.set(p.origIndex, `batch error: ${msg}`);
      }
    }
  }

  const unresolved = pending.map((p) => ({
    index: p.origIndex,
    item: p.item,
    reason: unresolvedReasonsByIndex.get(p.origIndex) || "unresolved",
  }));

  return {
    verdictsByIndex,
    unresolved,
    complete: unresolved.length === 0 && verdictsByIndex.size === items.length,
    stats,
    batchErrors,
  };
}

export async function auditBatch(items, apiKey, opts = {}) {
  const payload = items.map((it, i) => ({
    id: `c${i}`,
    grammar_id: it.grammar_id,
    pattern: it.pattern,
    meaning_short: it.meaning_short,
    matched_span: it.hl_text,
    jp: it.jp,
    en: it.en || "",
  }));
  const fetchFn = opts.fetchImpl || fetch;
  const retryDelayMs = opts.retryDelayMs ?? 1200;
  let lastErr = null;
  for (const model of MODELS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const genCfg = { temperature: 0.1, maxOutputTokens: 16384, responseMimeType: "application/json", thinkingConfig: { thinkingLevel: "LOW" } };
        const res = await fetchFn(url, {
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
        if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.results)) {
          throw new Error("Model response missing results array");
        }
        return parsed.results;
      } catch (e) {
        lastErr = e;
        if (retryDelayMs > 0) {
          await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
        }
      }
    }
  }
  throw lastErr;
}

export async function runPrecisionAudit(opts = {}) {
  const corpusPath = opts.corpusPath || CORPUS_PATH;
  const outGuardsPath = opts.outGuardsPath || OUT_GUARDS;
  const batchSize = opts.batchSize || BATCH_SIZE;
  const concurrency = opts.concurrency || CONCURRENCY;
  const maxOmissionRetries = opts.maxOmissionRetries ?? 2;
  const quiet = !!opts.quiet;

  const invokeModel = opts.invokeModel || ((items) => auditBatch(items, opts.apiKey || loadApiKey()));
  const corpus = opts.corpus || JSON.parse(fs.readFileSync(corpusPath, "utf8"));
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
  if (!quiet) {
    console.log(`[precision-audit] Auditing ${checks.length} harvested cues across ${entries.length} grammar points...`);
  }

  const batches = [];
  for (let i = 0; i < checks.length; i += batchSize) {
    batches.push(checks.slice(i, i + batchSize));
  }

  let cursor = 0;
  let totalOk = 0;
  let totalBad = 0;
  const unresolvedChecks = [];
  const batchErrors = [];
  const guardsByGid = new Map();
  const badPatsByGid = new Map();

  async function worker() {
    while (cursor < batches.length) {
      const bi = cursor++;
      const batch = batches[bi];
      const batchRes = await auditBatchWithRetries(batch, invokeModel, { maxOmissionRetries });
      if (batchRes.batchErrors.length) {
        for (const msg of batchRes.batchErrors) {
          batchErrors.push(`batch ${bi + 1}: ${msg}`);
          if (!quiet) console.warn(`[precision-audit] Batch ${bi + 1} error: ${msg}`);
        }
      }
      for (let i = 0; i < batch.length; i++) {
        const item = batch[i];
        const verdict = batchRes.verdictsByIndex.get(i);
        if (!verdict) continue;
        if (verdict.ok === true) {
          totalOk++;
          continue;
        }
        if (verdict.ok === false) {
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
      }
      for (const u of batchRes.unresolved) {
        unresolvedChecks.push({
          batch: bi + 1,
          grammar_id: u.item.grammar_id,
          pattern: u.item.pattern,
          jp: u.item.jp,
          reason: u.reason,
        });
      }
      if (!quiet && ((bi + 1) % 10 === 0 || bi + 1 === batches.length)) {
        console.log(
          `[precision-audit] Batch ${bi + 1}/${batches.length} (ok=${totalOk}, flagged=${totalBad}, unresolved=${unresolvedChecks.length})`,
        );
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, () => worker()));

  const totalUnresolved = unresolvedChecks.length;
  const complete = totalUnresolved === 0 && (totalOk + totalBad) === checks.length;

  const existingOverridesById = new Map();
  if (fs.existsSync(outGuardsPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(outGuardsPath, "utf8"));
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

  let published = false;
  if (complete && opts.writeOutput !== false) {
    fs.mkdirSync(path.dirname(outGuardsPath), { recursive: true });
    fs.writeFileSync(
      outGuardsPath,
      JSON.stringify(
        {
          schema_version: 1,
          complete: true,
          audited_cues: checks.length,
          ok: totalOk,
          flagged: totalBad,
          unresolved: 0,
          entries: overrides,
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    published = true;
    if (!quiet) {
      console.log(
        `[precision-audit] DONE! ok=${totalOk}/${checks.length} (${((totalOk / Math.max(1, checks.length)) * 100).toFixed(1)}%), flagged=${totalBad}, unresolved=0, total hardened rules=${overrides.length} (+${touchedIds.size} updated) -> ${outGuardsPath}`,
      );
    }
  } else if (!complete && !quiet) {
    console.error(
      `[precision-audit] INCOMPLETE! ok=${totalOk}, flagged=${totalBad}, unresolved=${totalUnresolved}/${checks.length} — refusing to publish ${outGuardsPath}`,
    );
  }

  return {
    totalChecks: checks.length,
    ok: totalOk,
    flagged: totalBad,
    unresolved: totalUnresolved,
    unresolvedChecks,
    complete,
    published,
    outGuardsPath,
    overridesCount: overrides.length,
    updatedCount: touchedIds.size,
    batchErrors,
  };
}

async function main() {
  const result = await runPrecisionAudit();
  if (!result.complete) {
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error("[precision-audit] FATAL:", err);
    process.exit(1);
  });
}
