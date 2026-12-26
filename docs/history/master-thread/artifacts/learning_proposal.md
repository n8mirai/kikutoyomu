# `/learn` Proposal — Persisting Session Guardrails into Sango's Rules & Skills

Based on your recurring corrections and our biggest debugging wins across this session, I've distilled **5 durable, reusable guardrails** and mapped them cleanly onto **existing files** (zero new file sprawl, all well within Antigravity's size & token budgets).

> [!IMPORTANT]
> No rule or skill files have been modified yet. Review the proposed diffs below and approve (or ask to trim/adjust anything) before I apply them.

---

## Summary of Proposed Updates

| # | Target File | Kind | Why Update Existing | Budget Impact |
|---|---|---|---|---|
| 1 | [`AGENTS.md`](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/AGENTS.md) | Workspace Rule (Always-On for Sango) | Central Sango invariants file; currently outdated (`8-tier`) and missing Liquid Glass, highlight box-model, 60fps/mobile scroll, and Golden Oracle/MWE invariants. | ~11 KB → ~13 KB (cap: `24 KB`) |
| 2 | [`~/.gemini/config/skills/ui/SKILL.md`](file:///Users/n8kako/.gemini/config/skills/ui/SKILL.md) | Skill (On-Demand `/ui`) | Static screenshots alone missed mobile scroll lock (`overflow: hidden`) and Beat 1 click-through; needs real scroll/interaction QA + Tier 9 `--tier=ux` gate. | 37 → 49 lines |
| 3 | [`~/.gemini/config/skills/sango-dev/SKILL.md`](file:///Users/n8kako/.gemini/config/skills/sango-dev/SKILL.md) | Skill (On-Demand Bootstrap) | Outdated `7-tier` reference + missing swarm worker verification guardrail (workers repeatedly running full 9-tier verify). | 15 → 18 lines |

---

## 1. Update Workspace Rule: `AGENTS.md`

**Root causes encoded:**
- Flat blue (`#4C8DF6`) leaking into Liquid Glass UI, unnecessary box containers, and reinvented adjacent widgets (`#cs-ap-strip`, `.dg-hl-group` negative-offset bleed colliding with `52`).
- Scroll jank caused by `filter: blur(...)` over live `<video>` / subtitle `.tok` spans, `scroll-behavior: smooth` fighting programmatic scroll sync, and mobile `overflow: hidden` blocking vertical thumb scroll.
- Golden Oracle prose format drift and Sudachi homophone kanji traps (`と` → `外`, `いる` → `入る`) / over-merging grammatical MWEs in `src/morph.rs`.

### Proposed Addition to `AGENTS.md` (Section 2 — Architecture & Hard Invariants)

Also refresh `8-tier` → `9-tier` (adding `ux` Tier 9) in Section 1.

```markdown
- **Universal Liquid Glass & Sibling-Parity Law (enforced by Tier 9 `09_ux_aesthetic.mjs`):**
  - **Zero flat blue** (`#3B82F6` / `#4C8DF6`) in chrome, active pills, borders, or highlights under `sumi` + `data-glass="on"`. Every UI surface must maintain parity across **Sumi + Liquid Glass**, **Washi Paper**, **`data-glass="off"`**, and **Sharp / Rounded** (`data-corners="rounded"`).
  - **Open page space & sibling reuse:** Avoid gratuitous outer container boxes. Before inventing a new card, pill, toggle, or highlight, match the vetted sibling primitive already in Sango (e.g., use the `.sango-tok.has-pill` box model — positive `padding`/`margin` with `left: 0; right: 0` on `::before` — so highlights never bleed over adjacent glyphs; keep parallel top controls on the exact same `36px` baseline for `0px` mode-pill drift).
- **60/120fps Compositor & Mobile Scroll Discipline:**
  - Never animate `filter: blur(...)` over live `<video>` or per-token subtitle spans during scroll/zoom; stick to GPU-composited `opacity` + `translate3d` + `scale` with cached DOM refs.
  - Never leave `scroll-behavior: smooth` on JS-driven scroll containers, and never trap mobile views in `overflow: hidden` without real native vertical scrolling (`overflow-y: auto; -webkit-overflow-scrolling: touch; touch-action: pan-y`).
- **Japanese Brain, Golden Oracle & Parser Layering:**
  - Every Japanese reading surface uses interactive tokenization (`Shift+Hover` `#dict-pop`). When promoting grammar/function tokens to known words, use `surface` (never Sudachi homophone lemmas like `と→外` or `いる→入る`) for particles/auxiliaries/`非自立` verbs.
  - Keep `src/morph.rs` focused on lexical word tokenization; represent multi-word grammar constructions via non-destructive Layer 2 overlays (`src/grammar.rs`), not greedy Layer 1 merges.
  - All Golden Oracle explanations follow [`docs/GOLDEN_ORACLE_FORMAT.md`](./docs/GOLDEN_ORACLE_FORMAT.md) (`SANGO_ORACLE_FORMAT_V1`: `«spoken voice»`, `[[target]]`, `「日本語」`, `**bold**`, `*italic*`, `→`, `vs`, `||`) and separate Forward Explanation from Spoken Voice sub-beats cleanly.
```

---

## 2. Update Skill: `~/.gemini/config/skills/ui/SKILL.md`

**Root causes encoded:**
- Static-only screenshots passed while mobile vertical scrolling was dead (`overflow: hidden`) and clicking Beat 1's title failed to advance.
- Missing explicit check for `data-glass="off"` / `sumi` zero-blue regime and Tier 9 UX suite before handing back to the user.

### Proposed Edits to `ui/SKILL.md`

```diff
 2. **Apply Targeted UI Edits:**
    - Edit only the relevant files in `src/ui/css/*`, `src/ui/js/*`, or `src/ui/body.html`.
-   - Respect both user settings where applicable: **Dark / Washi** theme and **Rounded Edges OFF / ON** (`html[data-corners="rounded"]`).
+   - Respect all 4 visual regimes: **Dark Sumi (`data-glass="on"`)**, **Washi Paper**, **Glass OFF (`data-glass="off"`)**, and **Sharp / Rounded** (`data-corners="rounded"`). Never introduce flat blue chrome or gratuitous container boxes; reuse vetted sibling primitives (e.g. `.sango-tok.has-pill`, `.dg-mode-seg`).
+   - Keep scroll/zoom animations strictly GPU-composited (`opacity` + `translate3d`/`scale`, zero `filter: blur(...)` on `<video>` or per-token spans) and keep mobile vertical scrolling natively functional (`overflow-y: auto; -webkit-overflow-scrolling: touch; touch-action: pan-y`).
    - Run `node scripts/sango-cli.mjs lint` (<1s) to catch syntax, CSS brace/token, or DOM `#id` issues immediately.
 
 3. **Visual QA Before Showing the User:**
    - Capture screenshots of the changed view at the user's laptop viewport (`1280x760`, plus `390x844` if mobile layout is affected) into `<artifactDir>/scratch/ui_<view>.png` using `scripts/verify/lib/cdp.mjs` (`ChromeDriver`).
-   - **Always inspect every captured PNG with `read_file`**—verify alignment, zero unintended scrollbars, zero edge clipping, and readable contrast. Fix obvious visual flaws before replying.
+   - **Interactive + Scroll QA (not just static screenshots):** Whenever touching scrollable, clickable, or mobile views, programmatically verify **real vertical scrolling** (`scrollTop` advances cleanly on `390x844` and desktop), **real click-through** (`cdp.mouseClick`), and `0px` horizontal overflow.
+   - **Always inspect every captured PNG with `read_file`**—verify alignment, zero neighbor overlap on highlights, zero unintended scrollbars, zero edge clipping, and readable contrast. Fix obvious visual flaws before replying.
+   - Run `node scripts/sango-cli.mjs verify --tier=ux --tunnel=off` (~48s) before sign-off whenever touching shared chrome, typography, highlights, or responsive layouts.
```

---

## 3. Update Skill: `~/.gemini/config/skills/sango-dev/SKILL.md`

**Root causes encoded:**
- Outdated `7-tier` reference (now 9 tiers including `ux`).
- Swarm workers redundantly running the full 9-tier verification suite multiple times and burning wall-clock time.

### Proposed Edits to `sango-dev/SKILL.md`

```diff
-   - **Deploy safely on macOS:** Run `node scripts/sango-cli.mjs lint && node scripts/sango-cli.mjs map --write && node scripts/sango-cli.mjs deploy` (runs 55+ release tests + AMFI-safe fresh-inode install of `./kiku`), restart `./kiku`, then run the **7-tier verification suite**: `node scripts/sango-cli.mjs verify` (inspect `data/verify/latest/*.png` or diffs via `read_file` after visual changes).
+   - **Deploy safely on macOS:** Run `node scripts/sango-cli.mjs lint && node scripts/sango-cli.mjs map --write && node scripts/sango-cli.mjs deploy` (runs 125+ release tests + AMFI-safe fresh-inode install of `./kiku`), restart `./kiku`, then run the **9-tier verification suite**: `node scripts/sango-cli.mjs verify` (inspect `data/verify/latest/*.png` or diffs via `read_file` after visual changes).
    - **Fast UI hot-reload:** Launch with `SANGO_DEV_UI=1 exec ./kiku --no-open` during active `src/ui/*` work, use `node scripts/sango-cli.mjs verify --quick` for ~25s checks, then finish with a release `deploy`, `./kiku` restart, and full `node scripts/sango-cli.mjs verify`.
+   - **Swarm verification discipline:** When coordinating `/swarm` workers, individual workers must run ONLY fast scoped checks (`lint`, targeted `cargo test <mod>`, or `--tier=ux`). Never let multiple workers redundantly execute the full 9-tier suite — the coordinator runs full `verify` once after landing all worker branches.
    - **Shipping standard:** Add permanent regression checks in `scripts/verify/suites/*.mjs` for every new feature or bug fix, and always inspect captured screenshots with `read_file` before reporting visual fixes done.
```

---

## Decision Needed

Approve to apply all 3 updates (`AGENTS.md`, `ui/SKILL.md`, `sango-dev/SKILL.md`), or tell me which items to tweak or drop.
