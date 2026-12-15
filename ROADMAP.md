# Sango (珊瑚) — Must-Do Feature List

> Persistent backlog of high-priority architectural features shelved for upcoming sprints. Every item here must ship through `node scripts/sango-cli.mjs verify` (all 7 tiers green).

---

## 1. Immersion-Aware Local RWKV + Anki Bidirectional Scheduler

**Concept:** Pair a local `rwkv-srs` neural spaced-repetition sidecar (with a pure-Rust `fsrs` fallback for peers/mobile) with Sango’s real-time immersion exposure graph so **Anki reviews** and **Anime / ImmersionTube watching** continuously inform each other—without ever polluting Anki’s real `revlog`.

### Architecture Guardrails
- **License boundary:** Do NOT vendor/copy `zaguk/RWKV4Anki` or `zaguk/rwkv-srs` into `n8mirai/kikutoyomu` (source-available, no OSI license). Talk to a user-installed local `rwkv-srs` sidecar over localhost HTTP/JSON, with pure-Rust MIT/Apache `fsrs` compiled directly into `./kiku` as the built-in default fallback.
- **Zero revlog corruption:** Never write fake reviews to Anki’s `revlog`. Maintain pure baseline recall $R_{\text{anki}}(w, t)$ in the RWKV/FSRS layer and fuse it in log-odds space with Sango’s rate-limited immersion evidence $\Delta_{\text{imm}}(w, t)$:
  $$R_{\text{eff}}(w, t) = \sigma\!\big(\text{logit}(R_{\text{anki}}(w, t)) + \Delta_{\text{imm}}(w, t)\big)$$
- **Rate-limited immersion signals (max 1 meaningful update per lemma/episode):**
  - *Wild Lookup* (Shift-hover / click lookup during active playback) → strong forgetting drop.
  - *Clean Wild Sighting* (actively watched cue containing mined lemma, not looked up) → soft positive recall reinforcement.

### Phased Delivery Plan
1. **Phase 1 — Recall Engine & Telemetry:**
   - Sync Anki revlogs via AnkiConnect (`cardsInfo`, `getReviewsOfCards`), run local `rwkv-srs` sidecar (or pure-Rust FSRS fallback), cache per-word recall snapshot inside `./kiku`.
   - Surface live recall % & last-seen telemetry inside the Dictionary Popup and Profile stats, and wire continuous recall into Known-Word comprehension & Purple Highlighting.
2. **Phase 2 — Immersion Fusion & Bidirectional Feedback:**
   - Track active-playback immersion encounters (`wild lookup` vs `clean sighting`) in Rust.
   - **Into Sango:** Add a **"Memory Rescue / Refresh Fading Words"** shelf on ImmersionTube & Anime surfacing real videos/episodes containing words hovering at `80–89%` recall; optional subtle "fading memory" cue in subtitles.
   - **Into Anki (safe via AnkiConnect `setDueDate` / tags):** Wild-lookup early rescue (pull forgotten long-interval cards forward) + smart rep deferral for naturally reinforced due cards (ship with a **Preview / Confirm** digest before opt-in auto mode).
3. **Phase 3 — Sango Native Review Desk:**
   - Review cards directly inside Sango (mined scene frame, clip audio, pitch accent, clickable monolingual nested lookups), ranked live between reviews by fused `RWKV + Immersion` priority, posting real grades back to Anki (`answerCards`) for full AnkiDesktop/AnkiMobile sync.

---

## 2. Profile Overhaul — Multi-Stratum 3D World Engine (Sky / Municipal / Ground)

- Expand `window.SangoWorldEngine` (`src/ui/js/08c_arena3d.js`, currently locked on the `sky` stratum with Mt. Fuji + clouds + marble pillars) to support seamless vertical strata transitions across **Sky → Municipal → Ground** for the upcoming Profile overhaul.

---

## 3. Building-Stack Architecture Migration (Zero-Downtime Strangler Fig)

**Goal:** Align Sango's physical directory & module boundaries with the 5-floor Building Stack (`Software Factory` envelope → `01 Entry` → `02 Brain Engines` → `03 Utilities` → `04 Features` → `05 Databases`) with strictly downward dependency direction (`Features → Utilities → Engines`), while preserving Sango's zero-build `~3ms` `SANGO_DEV_UI=1` hot-reload and single-binary deployment.

- **Phase 0 — Quarantine Optional Integrations (`DONE`):**
  - Moved `agent.rs`, `synopsis.rs`, `oauth.rs`, `toggl.rs` into `src/integrations/`, purged 3 unused `allow(dead_code)` Toggl functions, and added integration unit tests.
- **Phase 1 — Rust Engine & Route Floors (`DONE`):**
  - **P1S1 (`DONE`):** Split `src/server/routes_cards_social.rs` (`7.2kL`) → `routes_cards.rs` (`1.5kL`), `routes_social.rs` (`3.0kL`), `routes_anki.rs` (`0.6kL`), `routes_arena.rs` (`1.7kL`).
  - **P1S2 (`DONE`):** Split `src/server/mod.rs` (`6.9kL` → `2.7kL`) into `telemetry.rs` (`0.3kL`), `routes_media_stream.rs` (`1.3kL`), `routes_accounts.rs` (`0.8kL`), `routes_library_session.rs` (`1.8kL`), and isolated Watch Party out of DMs into its own `routes_watch_party.rs` (`0.6kL`).
  - **P1S3 (`DONE`):** Split `src/dict.rs` (`6.1kL`, the final Rust monolith) into `src/dict/{mod,lookup,search_compound,scoring,aux_stores}.rs` (`0.8kL–1.9kL` each) — zero Rust monoliths remain!
- **Phase 2 — Zero-Build UI Floors + Static Floor-Direction Ratchet (`DONE`):**
  - Reorganized all 18 UI JS files via `src/ui/manifest.txt` into physical Building-Stack folders (`src/ui/js/{engines,utilities,features}/`) with 100% byte-for-byte assembled UI parity and `~3ms` `SANGO_DEV_UI=1` hot-reload preserved.
  - Split `08_anki_social_dms.js` (`8.4kL` #1 monolith) → `utilities/anki_sync.js`, `features/profile_notifs.js`, `features/dm_games.js`, `features/dms_sharing.js`, and standalone **`features/watch_party.js`** (`1.7kL`).
  - Split `06_books_feedback.js` (`4.9kL` monolith) → `utilities/dict_studio.js`, `features/books_feedback.js`, `features/accounts_onboarding.js`, and `features/fullscreen_cinema.js`.
  - Added permanent **Rule E (`building-stack-floor-direction`)** in `scripts/verify/lib/static_analysis.mjs` so `engines/*` can never backslide into calling `features/*`.
  - Overall Rot Index dropped `29 → 13/100` (`8 → 3` monoliths across the entire platform).
- **Phase 3 — Self-Verifying `/chart` Blueprint (`DONE`):**
  - Added a live static code-graph scanner inside `scripts/sango-chart.mjs` that scans real Rust module imports, JS cross-floor function calls, HTTP `/api/*` bridges, and database path references across all 95 source files (`23/23` links verified straight from code, `0` upward floor violations, per-file floor tags rendered in Level 2).
  - Locked in permanent **Rule F (`atlas-sync`)** in `scripts/verify/lib/static_analysis.mjs` so adding, moving, or deleting any file without updating the Atlas fails static verification automatically (`0` unmapped, `0` stale).
  - **Future Evolution (Backlog):** Radial / Orbital circular Atlas layout mode (concentric rings: Brain Engines core → Utilities & Feature petals → Entry & Databases outer ring inside Software Factory halo) built atop the vector pan/zoom engine.

---

## 4. Storage Hygiene — Automatic Playback Cache Cap (`DONE`)

- Implemented a global **`2.5 GB` LRU eviction budget** (`enforce_playback_cache_budget` in `src/server/routes_media_stream.rs`) across temporary streaming caches (`data/hls_cache/`, `data/remux_cache/`, `data/m4a_cache/`) plus a max-4 recent `hls_cache` directory cap — running automatically on server startup and before caching new streams, while always protecting active playback (`skip_key` and entries touched in the last 120s) so streaming quality is never impacted. Locked with a Rust unit test (`test_playback_cache_lru_evicts_oldest_and_respects_budget`).

---

## 5. Watch Party Stabilization & Hardening (`routes_watch_party.rs`)

- **Why:** Watch Party works mostly well at its core, but had drifted with old nav-bar orbit artifacts and silent-disconnect room bugs.
- **Stage 1 (`DONE`):** Decoupled Watch Party completely from DMs (`routes_social.rs`) and `mod.rs` into its own isolated `src/server/routes_watch_party.rs` and gave it its own tracked chip in the Atlas.
- **Stage 2 (`DONE`):** Hardened sync clock state machine (24s live-drop timeout instead of 5m ghost rooms, automatic host promotion on silent tab close / Wi-Fi drop, read-only guest clock reads, stale-pulse resurrection protection, `pagehide` leave beacon), swept all legacy orbiting peer artifacts (`#nav-party-node`, `#nav-peer-orbit-pop`, `#party-orbit-pop`, SVG tethers) in favor of a native Dark+Washi liquid-glass Watch Party rail pill/popover & Quick Share menu, and locked in 6 permanent Rust unit tests + static/UI verification ratchets.

---

## 6. Golden AI Subtitle Intelligence & Parser Distillation (`Teacher–Student / Disagreement Mining`)

**Concept:** Use a frontier multimodal/context-aware AI ("Teacher") offline to produce a dense, contextual, ground-truth linguistic analysis for every catalogued anime & ImmersionTube subtitle cue—then run Sango's deterministic Rust morphological parser ("Student", `src/dict/` + `src/subtitle.rs`) against it to drive catalogued-media lookup accuracy toward **0% parser errors** while staying 100% instant (`<1ms`), local, and free at playback time.

### First-Principles Design
- **Disagreement Mining (not blind replacement):** Instead of calling an LLM live during playback or blindly trusting single-pass LLM output, compare the Teacher's contextual parse (surface span, canonical lemma, reading, sense disambiguation, character-voice slang normalization, compound decomposition, ellipsis repair) against Sango's Rust parser on every cue.
- **Three-way signal from every disagreement:**
  1. **Systemic Rule Bugs (fixes the entire language, forever):** Patterns like character-voice spellings (`すげぇ` → `すごい`, `じゃねぇ` → `ではない`), ellipsis splits (`あ……りがとう`), compound verbs (`取り込む`, `追い詰める`), or kana-only homographs (`はし` → `橋` vs `箸`) are distilled directly into deterministic Rust rules & permanent unit-test regressions in `src/dict/` and `src/subtitle.rs`.
  2. **Contextual `.oracle/` Sidecar Cache (zero-latency playback override):** Genuine context-dependent disambiguations (proper names, pun readings, anime-specific terms, intra-episode timing-drift flags) are saved alongside `.tokens/*.json` in a compact `.oracle/` sidecar so Sango's instant offline player inherits near-100% accuracy with zero runtime API latency.
  3. **Compound Ecosystem Value:** The same Golden corpus immediately unlocks high-precision example sentence ranking in the Dictionary, accurate i+1 sentence mining, character-voice / dialect glosses, and automated timing-drift detection across ad-break cuts.

### Measured Corpus Scale & Cost Envelope
- **Current baked corpus:** `484` episodes (`198,754` cues, `~2.30M` JP characters ≈ `~2.53M` input tokens).
- **Full catalog projection:** `~355k` cues (`~4.5M` input tokens).
- **Estimated one-time offline Batch cost:** **~\$3–\$8** total via Gemini Flash Batch API (sending full-episode sliding windows so the Teacher sees speaker context, plus an audio-verification pass only on high-uncertainty / timing-drift cues), with a tiny `~200`-cue human-verified Golden Canary subset to calibrate Teacher precision first.

### Phased Delivery Plan
1. **Phase A — Golden Canary & Teacher–Student Diff Harness (`DONE`):** Mined a 200-cue stratified Golden Canary (`data/eval/golden_canary.jsonl`, 8 difficulty strata × 25 cues across all 20 shows with ±1 scene context), built `scripts/sango-golden-eval.mjs` (`gemini-3.5-flash-lite` / `gemini-3-flash-preview` Teacher + span-aligned Rust Student diff + 358k-line corpus blast-radius ranker, ~\$0.02/run), and wired `GET /api/eval/canary` + `$ eval canary` into the Engine CLI.
2. **Phase B — Disagreement Mining & Rust Parser Distillation (`DONE`):**
   - **Pass #1 (`200`-cue Canary):** Eliminated 8 Teacher-discovered bugs (`そうです`/`どうかな`, `何`→`なに`, inline ruby `小浜(こはま)`, `そりゃないっしょ`≠`一緒`, `あかん`, `よ～し`/`な～に`, `お願いします`→`お願い`, `どうして`/`そんなに`), lifting unbiased accuracy `92.94% → 94.12%` and `stylized_shout` `78.67% → 84.00%`.
   - **Pass #2 (`924`-cue Active-Learning Hard-1K Sweep, ~\$0.09):** Pre-scored 4,400 lines across all 20 shows through live Rust Student, mined the 1,000 highest-uncertainty cues, verified **0 katakana corruptions & 0 standalone wrong-lemma errors** across 3,585 hardest tokens, and distilled 7 more structural fixes (`何` full phonological `なん` vs `なに` rule, `ことしな〜い`≠`今年`, `何とかなった`≠`叶う`, `おお…メシ`≠`大飯` script-switch ellipsis guard, `浜田といい勝負`≠`といい`, `ようになる`≠`様に`, `じゃねえ` grammar auxiliary; `TOKEN_CACHE_VERSION = 8`), lifting Hard-1K kanji reading accuracy `95.45% → 97.32%` (`61 → 36` misses) and Canary reading accuracy to `96.92%`.
3. **Phase C — `.oracle/` Sidecar, Full-Catalog Bake & Auto-Ingest Integration (`DONE`):** Built pure-Rust zero-latency `src/oracle.rs` (`media/<slug>/.oracle/<ep_id>.json`, re-sync resilient matching on `(cue_text, surface)`, auto-invalidated `SUB_RESP_CACHE`), wired identically into BOTH live `/api/subtitles/{anime}/{ep}` playback AND `.tokens/` Word-Map baking (`tokenize_and_cache_episode`), added automatic non-blocking background `.oracle/` baking on every future Engine Stage 3 ingest (`pipeline_runner.rs`) and manual 1-click subtitle upload (`routes_library_session.rs`), plus resumable full-catalog baking (`bake-oracle --all --only-missing`), `GET /api/eval/oracle`, and `$ eval oracle` in Engine CLI.

---

## 7. Unified Grammar Continuum & Layer 2 Grammar Span Overlay

**Concept:** Put all 517 grammar constructions onto the **exact same `0.00–1.00` Bayesian / RWKV Acquisition Continuum** as words (`Unknown | Learning | Known`), while connecting Grammar Book cleanly to Sango's subtitle parser and `#dict-pop` via a **non-destructive Layer 2 Grammar Span Overlay** — never corrupting Layer 1 word-level tokenization (`src/morph.rs`).

### First-Principles Guardrails (from `/sharpen`)
- **Layer 1 vs. Layer 2 separation:** Keep `src/morph.rs` (Sudachi/UniDic + JMdict) pure for crisp lexical words so pitch accent, furigana, word lookup, and literal parses (`火曜日に決まっている`) never break. Attach lightweight `grammar_spans: [{ grammar_id, start_tok, end_tok }]` *on top* of the token stream.
- **Compositional vs. Non-Compositional calibration:** Restrict strong lexical auto-settle boosts (`direct_simple_core_known`) to truly compositional lexical grammar (`〜わけだ`, `〜はずだ`, `〜つもりだ`). Never auto-settle non-compositional `に/と + V-て` constructions (`〜に関して`, `〜に決まっている`, `〜にとって`, `〜に対して`, `〜として`) just because the base verb (`決まる`, `取る`, `する`) is known.
- **Specificity-gated bi-directional feedback:** Marking a grammar point unknown drops `P(g)` immediately and applies a soft negative `lookup_delta` nudge to a component word `w` **only when `w` is tightly bound to `g`** (e.g. `関する` for `〜に関して`, `訳` for `〜わけだ`, `筈` for `〜はずだ`) — never punishing high-frequency polysemous verbs (`する`, `取る`, `決まる`, `言う`, `ある`, `いる`).

### Phased Delivery Plan
1. **Phase A — Unified Grammar Continuum & Honest Calibration (`DONE`):**
   - Tightened `predict_grammar_prob` in `src/grammar.rs` to distinguish compositional lexical grammar (`〜わけだ`, `〜はずだ`, `〜つもりだ`) from non-compositional verbal MWEs (`〜に関して`, `〜に決まっている`, `〜にとって`, `〜として`, `〜が最後`, `〜をもって`) and compound verb suffixes (`〜抜く`, `〜込む`) — zero false N1/N2 auto-settling!
   - Persisted per-grammar `continuum_overrides` (`0.00..=1.00`), exposed `continuum_prob` across `/api/grammar/*`, and wired specificity-gated downward word punishment (`attention::record_grammar_friction`) when marking a grammar point Unknown (nudging tightly-bound anchors like `関する`/`訳`/`筈` while strictly sparing polysemous verbs like `取る`/`決まる`/`する`).
   - Surfaced the exact same haptic `0.xx` Liquid Glass continuum capsule (`.dg-cont-bar.dict-cont-bar.is-fused`) inline in Grammar Book Cinema & Textbook, synced 1:1 with the settled checkmark (`>= 0.82`) and `0.30` / `0.82` magnetic detents.
2. **Phase B — Non-Destructive Layer 2 Span Overlay, Learning-Curve Underglow & Dual-Aware `#dict-pop` (`DONE`):**
   - Built `src/grammar_spans.rs` (zero edits to Track 1 `src/morph.rs`) compiling all 517 corpus grammar matchers + negative guards + curated inflection variants with strict right token-boundary locking, Case B left verb-bleed seam extraction (`bleed_start_tok`, `bleed_char_offset`), and per-user `continuum_prob`/`on_curve` stamping across Anime Player (`/api/subtitles/{show}/{ep}`) and ImmersionTube (`/api/yt/...`), with `SUB_RESP_CACHE` invalidation on grammar progress writes.
   - Subtitle highlight language: **Settled (`>= 0.82`) or ignored = 100% invisible** at rest; **active on today's learning curve (`on_curve = true`) = whisper-quiet pearl-amethyst/wisteria bottom underglow** (`::after`) that composes cleanly with Track 1 word underlines + **smooth left-to-right verb-bleed taper-fade gradient** on conjugated verb seams (`見過ごしてれ[ば]いいのに`, `なっ[て]みせます`); **`Shift+Hover` = subtle sibling span cohesion glow**.
   - Dual-aware `#dict-pop`: Shift+Hovering any token inside a matched grammar span keeps Track 1 Word Dictionary 100% intact AND renders a compact native Liquid Glass **Grammar Match Card** (`GRAMMAR` + JLPT + wholesale pattern + meaning + inline `? | め | ✓` quick-settle strip with `0.xx` continuum + `Book ↗` jump to Grammar Book + instant live underglow sync + atomic `Ctrl+Z` undo).
   - Verification ratchet: 50-sentence `data/golden_eval/grammar_spans_golden.jsonl` Rust release test (`38/38` positive hits, `0/12` hard-negative FPs, verb-bleed verified) + live `02_api_contracts.mjs` schema/curve contract + `scripts/chart_semantics.json` Atlas mapping.
3. **Phase C — Arbitrary Character Selection + `Shift` Lookup (Direct-to-Define Override) (`DONE`):**
   - Highlight any arbitrary string of Japanese characters anywhere in Sango (subtitles including on-video `.stage-sub-dock` / `.fs-sub-dock`, dictionary, grammar book, DMs) and tap `Shift` (or drag while holding `Shift`) → strips `<rt>`/`<rp>` ruby furigana, bypasses Layer 1 token boundaries via `/api/dict?exact_sel=1`, and opens `#dict-pop` anchored directly to the selection rect (pinned open until dismissed, preserving sentence/media context for Anki mining).
   - Automatically runs `grammar_spans::match_selection_grammar` on highlighted strings so highlighting grammar constructions (including verb-bleed phrases like `見過ごしてればいいのに`, `なってみせます`) surfaces the full Dual-Aware Grammar Match Card + `Book ↗` jump.
   - Verification ratchet: `test_phase_c_selection_grammar_matcher` + `neg_13_ki_ni_naru_not_ki_wa_nai` in Rust release tests and Chrome E2E selection + `Shift` check in `04_ui_flows.mjs`.


---

## 8. Sangoland — Atomic DIY Immersion OS (Hyprland BSP Dwindle Engine + Presets)

**Approved Vision (Direction 1 — Obsidian DIY Dream + Separable Waterfall + Presets):**
- **Dissolve monolithic pages into raw composable atoms:** Tear the Media Hub (`#v-anime`) and Media Player (`#v-subs` / `#v-yt-play`) apart into independent first-class tiles:
  - `Stage` (unified 16:9 Anime + ImmersionTube video + cinema HUD + active caption overlay)
  - `Waterfall` (separable live scrolling subtitle transcript + token hover + chain mining)
  - `Catalog` (Media Hub + Continue Watching + Episode drawer — acts as live remote control for `Stage`, never hijacking the screen into fullscreen on click)
  - `Dictionary` / `Grammar`, `Card Studio`, `Anki Reps`, `DMs / Arena`, `Engine / Atlas / Forge`
- **Real Open-Source Hyprland Dwindle BSP Engine:** Replace the interim 3-slot `left / rightTop / rightBottom` layout in `src/ui/js/features/sangos_desk.js` with a true recursive Binary Space Partitioning tree (`SplitNode(dir, ratio, a, b) | Leaf(atomId)`), smart cursor-triangle split zones, clean subtree collapse on close, `Alt+H/J/K/L` focus/swap, 120fps frosted rounded icon resize veil on every seam, sharp `0px` full-margin settled tiles, and left-edge Liquid Glass spring Dock.
- **Presets & Workspaces:** Built-in one-click / hotkey layout presets (*Immerse*: `Stage + Waterfall + Dictionary`, *Browse & Watch*: `Catalog + Stage + Waterfall`, *Study*: `Anki + Grammar`, *Forge & Social*: `Engine + DMs`) + user-saved custom layouts per account.
- **Smart Click-to-Play Default:** Clicking an episode in `Catalog` streams straight into the existing `Stage` (+ `Waterfall` if open); if no `Stage` tile exists yet, Dwindle auto-splits to spawn `Stage` cleanly beside `Catalog` without destroying the user's workspace.
