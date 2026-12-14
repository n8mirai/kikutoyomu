# Sango Golden Oracle — Canonical Format Specification (`SANGO_ORACLE_FORMAT_V1`)

This document is the single source of truth for **all Sango Golden Oracle explanations** (Grammar Cinema, Textbook Notes, and future Vocabulary/Scene Oracles).

The Oracle always outputs the exact same structured JSON contract and expressive inline markup; Sango automatically parses, paces, and formats it into Liquid Glass / Washi typography across Cinema (`ukabu / shizumu`) and Textbook views.

---

## 1. JSON Contract (Grammar Scene Lessons)

```json
{
  "items": [
    {
      "id": "s0",
      "scene_setup": "...",
      "why_here": "...",
      "spotlight_note": "..."
    }
  ]
}
```

| Field | Length | Role in Cinema & Textbook |
|---|---|---|
| `scene_setup` | 1 vivid sentence (12–28 words) | Grounds who is reacting to what in this exact scene (never invents facts outside the dialogue window/synopsis). |
| `why_here` | 2 warm, natural sentences (25–64 words) | Explains **why** the speaker chose this exact grammar here — emotional charge, speaker stance, or contrast against a plainer alternative. |
| `spotlight_note` | 1 crisp whisper (10–30 words) | Unpacks the exact inflection, contraction, or word pairing directly inside the highlighted Japanese chunk. |

---

## 2. Canonical Expressive Inline Markup (`SANGO_ORACLE_FORMAT_V1`)

The Oracle has expressive freedom using ONLY these 7 canonical inline primitives (never Markdown headings `#`, bullet lists `- `, or code fences ```` ``` ````):

| Token | Meaning | Automatic Sango Formatting |
|---|---|---|
| `«...»` | **Spoken Voice** (felt dialogue / vivid spoken example) | Promoted to its OWN dedicated **Spoken Voice sub-beat** with `SPOKEN FEEL` eyebrow, italic editorial curly quotes `“...”`, and optional trailing `(日本語)` line stacked cleanly underneath! |
| `[[...]]` | Target grammar / spotlight focus | Luminous inline callout (`.dg-fmt-target`, `var(--font-jp)` when Japanese) echoing the highlighted subtitle chunk. |
| `「...」` | Quoted Japanese phrase from the scene | Styled Japanese voice quote (`.dg-fmt-jp-q`) with subtle editorial corner brackets. |
| `**...**` | Core emotional or conceptual punch | Bright high-contrast emphasis (`.dg-fmt-em`). |
| `*...*` | Spoken tone, cadence, or subtle stress | Warm editorial italic (`.dg-fmt-ital`). |
| `->` or `→` | Nuance shift / literal-to-felt jump | Crisp typographic arrow (`<span class="dg-fmt-arrow">→</span>`). |
| `vs` / `vs.` | Contrast against a plainer textbook form | Quiet small-caps contrast tag (`<span class="dg-fmt-vs">vs</span>`). |
| `\|\|` | Optional deliberate sub-beat break | Splits into the next *ukabu / shizumu* sub-beat in Cinema (with interactive sub-beat pips); renders cleanly in Textbook. |

### Automatic Legacy & Japanese Enrichment
Even when an older cached Oracle entry contains plain prose without `[[...]]` or `**...**`, Sango's formatter (`dgFormatProseHtml` in `src/ui/js/features/grammar_book.js`) automatically:
1. Styles `「日本語」` quotes in crisp `var(--font-jp)`.
2. Detects bare inline Japanese runs (`〜のに`, `けど`, `んだ`, `でさえ`) inside English sentences and renders them in `var(--font-jp)` (`.dg-fmt-jp`).
3. Converts `->` / `→` and `vs` into clean typographic connectors.
4. Escapes all raw HTML first so no input can ever inject markup.

---

## 3. Canonical Example

```json
{
  "scene_setup": "Satoru stares at his mother, stunned that even after decades she looks completely unchanged.",
  "why_here": "Using [[でさえ]] pushes the surprise to its **extreme edge** — *even her own son* can't believe she's 52. || Compare neutral 「俺も」 vs [[俺でさえ]] → \"even someone as close as me.\"",
  "spotlight_note": "「俺でさえ」 fuses 「俺」 + [[でさえ]] to spotlight the **most unlikely person** in the room."
}
```
