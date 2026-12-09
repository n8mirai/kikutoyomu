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
- **Phase 1 — Rust Engine & Route Floors (In Progress):**
  - **P1S1 (`DONE`):** Split `src/server/routes_cards_social.rs` (`7.2kL`) → `routes_cards.rs` (`1.5kL`), `routes_social.rs` (`3.4kL`), `routes_anki.rs` (`0.6kL`), `routes_arena.rs` (`1.7kL`).
  - **P1S2 (`DONE`):** Split `src/server/mod.rs` (`6.9kL` → `2.7kL`) into `telemetry.rs` (`0.3kL`), `routes_media_stream.rs` (`1.3kL`), `routes_accounts.rs` (`0.8kL`), `routes_library_session.rs` (`1.8kL`), and isolated Watch Party out of DMs into its own `routes_watch_party.rs` (`0.6kL`).
  - **P1S3 (Next):** Group `morph.rs`, `deinflect.rs`, `yomitan_rules.rs`, `dict.rs` (`6.1kL`, split into `dict_index.rs`, `freq_pitch.rs`, `compound.rs`), `knowledge.rs` under `src/engines/jp/`.
- **Phase 2 — Zero-Build UI Floors + Static Floor-Direction Ratchet:**
  - Reorganize `src/ui/js/` via `src/ui/manifest.txt` into `engines/`, `utilities/`, and `features/` with clean namespaces (`Sango.Engine`, `Sango.Util`, `Sango.Feature`).
  - Co-locate each utility's renderer and click handlers together (pull `#dict-pop` click listeners out of `06_books_feedback.js` into `utilities/dictionary.js`; slice `08_anki_social_dms.js` `8.4kL` into `utilities/social.js`, `features/profile.js`, `features/dms_games.js`).
  - Add a downward-only dependency lint rule in `scripts/verify/lib/static_analysis.mjs` so `engines/*` and `utilities/*` can never backslide into calling `features/*`.
- **Phase 3 — Self-Verifying `/chart` Blueprint:**
  - Derive `/chart` nodes and cross-floor edges directly from the real `src/{engines,utilities,features}/` directory tree and call graph instead of manual `chart_semantics.json` mapping, flagging layer violations automatically.

---

## 4. Storage Hygiene — Automatic YouTube HLS Cache Cap

- `data/hls_cache/` currently sits at **~9.5 GB** on disk. Add an automatic LRU eviction cap (e.g., `2 GB` max or `7-day` TTL) on server startup and before caching new YouTube HLS segments so local disk usage stays bounded without manual cleanup.

---

## 5. Watch Party Stabilization & Hardening (`routes_watch_party.rs`)

- **Why:** Watch Party works mostly well at its core, but is currently one of the buggiest/most rotted features on the platform (clock drift, join/leave race conditions, stale room state).
- **Stage 1 (`DONE`):** Decoupled Watch Party completely from DMs (`routes_social.rs`) and `mod.rs` into its own isolated `src/server/routes_watch_party.rs` (`587L`) and gave it its own flagged `Watch Party ⚠` chip in the Atlas.
- **Stage 2 (Next):** Audit sync clock state machine, join/pulse/leave edge cases, and client playback drift; add deterministic Watch Party E2E + unit tests so fixes stay permanently ratcheted.
