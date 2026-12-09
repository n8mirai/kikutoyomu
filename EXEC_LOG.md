# Sango — Executive Ship Log & Weekly Board

> Founder-readable history of what actually got better in Sango, how healthy the system is, and what strategic work is staged next. Updated via `/report`.

---

## The Board — Week of Dec 7–13, 2026

| Pillar | Health / Status | Trend This Week |
|---|---|---|
| **Code Health (Rot Index)** | **13 / 100** (Healthy) | Down from `29` peak (`29 → 22 → 18 → 16 → 13`); `8 → 3` oversized files (`0` Rust monoliths left, `0` broken HTML link-ups) |
| **Japanese Brain Accuracy** | **17 / 17** permanent test cases passing | Up from `3 / 17` baseline; `354,921` real subtitle lines now scannable in `~1s` |
| **Automated Safety Net** | **73** core Rust tests + **90** live browser, API & responsive checks | All passing (`90/90` across all 7 tiers) + 3 permanent architecture gates (floor direction, Atlas sync, zero legacy orbit artifacts) |
| **Architecture Alignment** | **Phases 0–3 + Engine Atlas + Watch Party Hardening (`DONE`)** | Atlas folded natively into `/engine`; Watch Party hardened & all legacy orbiting peer artifacts swept platform-wide |

---

## Dec 8, 2026 — Self-Healing Engine, Japanese Brain Lab & Phase 0 Cleanup

### Highlights
- **Dictionary holds steady while video plays:** Hovering a word on video subtitles (without pause-on-hover turned on) now freezes that subtitle line until you close the popup, then snaps straight back to live playback. Picture-in-Picture also gained working compound breakdowns and issue flags.
- **Japanese Brain accuracy jump:** Fixed four daily immersion frustrations — common hiragana words (`なる`, `いける`, `まえ`, `わけ`, `うる`) no longer surface bizarre rare matches; stylized anime spellings (`ちげぇ`, `やべぇぇ`, `すげぇぇ`) resolve to real words; mid-word ellipses (`たす…けて`, `わか…ってる`, `だいじょ…うぶ`) stay glued together; and compound verbs (`取り込む`, `思い出す`) now show clickable pieces (`取り→取る + 込む`).
- **One-click bug flagging & Engine command line:** Added a tiny flag icon inside the hover dictionary to capture glitches mid-episode without pausing, plus real `eval` commands inside the Engine terminal to test sentences, run the accuracy suite, and refresh cached subtitles.
- **Autonomous Engine & Anki polish:** Simplified the Engine into `All | Active | Attention` with silent background self-repair, per-episode retry, and a terminal status bar. Locked the Anki deck hub to one clean screen with native rounded review cards.
- **Phase 0 Architecture Cleanup (Done):** Quarantined optional third-party add-ons (Gemini context helper, episode synopses, Google/YouTube sign-in, Toggl timer) into their own isolated folder (`src/integrations/`), stripped 3 unused Toggl functions, added automated tests, and logged the full 4-phase Building-Stack roadmap.
- **Building-Stack Blueprint (`/chart` — Complete Atlas):** Upgraded Sango's interactive system map so every one of the 7 Utilities now shows its own clickable Features underneath it (`32` total features, including Picture-in-Picture, OP/ED Skip, ImmersionTube HLS, 3D Arena, Card Studio, and Engine Eval CLI) with `100%` of all `79` files mapped (`0` unmapped). Fixed the hover redraw bug that was swallowing real mouse/trackpad clicks so clicking any box or feature chip reliably zooms inside.
- **Phase 1, Slice #1 Complete (Backend Split):** Split the `7,237`-line combined backend file (`src/server/routes_cards_social.rs`) into 4 focused modules — Cards (`routes_cards.rs`), Social & Games (`routes_social.rs`), Anki Sync & Tunnel (`routes_anki.rs`), and 3D Arena & Profiles (`routes_arena.rs`) — bringing `Social & Runtime` out of red Rot into amber Pressure (`51/100`), with `66/66` core tests and `52/52` live checks passing and zero downtime.

- **Phase 1, Slice #2 Complete + Watch Party Isolated:** Slimmed the `6,903`-line main server hub (`src/server/mod.rs`) down to `2,702` lines by moving media streaming/HLS/art (`routes_media_stream.rs`), accounts/login (`routes_accounts.rs`), library/sessions/subtitles (`routes_library_session.rs`), and runtime telemetry (`telemetry.rs`) into clean single-purpose modules. Pulled **Watch Party** completely out of DMs into its own `routes_watch_party.rs` (`587` lines) and flagged `Watch Party ⚠` as a separate feature in the Atlas (`NEEDS HARDENING`), dropping `Social & Runtime` into GREEN `CLEAN` (`30/100`) and overall Rot Index to `16/100`.

- **Phase 1 Complete (`P1S3` — Dictionary Split):** Broke the final oversized Rust file (`src/dict.rs`, `6,133` lines) into 5 clean modules (`src/dict/{mod,lookup,search_compound,scoring,aux_stores}.rs`). Zero Rust files over 5,000 lines remain anywhere in Sango.
- **Phase 2 Complete (Zero-Build UI Floors + Watch Party UI Isolated):** Reorganized the entire browser UI into real Building-Stack folders (`src/ui/js/{engines,utilities,features}/`) with `100%` byte-for-byte identical output and instant `~3ms` dev hot-reload intact. Split the #1 largest file in the repo (`08_anki_social_dms.js`, `8,351` lines) into 5 focused files — including standalone `features/watch_party.js` (`1,654` lines) — and split `06_books_feedback.js` (`4,917` lines) into 4 clean files. Added an automated guardrail preventing core engines from calling feature code. Rot Index dropped to **`13 / 100`** (`8 → 3` oversized files).

- **Phase 3 Complete (Self-Verifying Atlas + Permanent Sync Gate):** The Atlas now scans all `96` live code files to verify every single cross-system connection (`23/23` links confirmed directly in code, `0` upward floor violations, floor badges shown on every file). Added a permanent automated check (`Rule F`) so any future file added or deleted without updating the Atlas is caught automatically — the map can never go stale again.
- **Native Engine Architecture Atlas (`/engine` → `Atlas`):** Folded the reskinned Building-Stack Atlas directly inside Sango's dark silicon-die Engine console (`All | Active | Attention | Atlas`), backed by a live cached `/api/engine/atlas` endpoint, interactive Level 1 → Level 2 drill-in, Rot X-Ray toggle, Full View toggle, and `$ atlas` CLI commands (`engine_atlas.js`).
- **Watch Party Hardening + Platform-Wide Orbit Sweep:** Fixed the 5-minute ghost-room bug (tightened live drop timeout to `24s`), added automatic host promotion when a host closes their tab or loses Wi-Fi, stopped guests from keeping dead room clocks alive, blocked stale pulses from resurrecting ended rooms, added an instant `pagehide` leave beacon, and locked in **6 new Rust unit tests** (`73/73` passing). Swept every leftover orbiting peer artifact (`#nav-party-node`, `#nav-peer-orbit-pop`, `#party-orbit-pop`, and the SVG tether engine — removing `~450` lines of dead UI code) and replaced them with a native Dark + Washi liquid-glass Watch Party rail pill/popover and anchored Quick Share menu, ratcheted permanently via static **Rule G** + live UI tests (`90/90` passing).
- **Golden AI Subtitle Intelligence (Parked in ROADMAP):** Logged the sharpened Teacher–Student disagreement mining & `.oracle/` sidecar design (~`\$3–\$8` one-time offline batch over the full catalog) in `ROADMAP.md` Section 6.

### Staged Next
- **Later Cleanup (Noted):** Add an automatic size limit (`~2–3 GB` least-recently-used eviction) for the `9.5 GB` YouTube streaming cache (`data/hls_cache/`).
- **Big Strategic Features (Backlog):** Golden AI Subtitle Intelligence & Parser Distillation (Section 6), Immersion-Aware Local RWKV + Anki Bidirectional Scheduler (Section 1), and Multi-Stratum 3D Profile World Engine (Section 2).
