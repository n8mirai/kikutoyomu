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
