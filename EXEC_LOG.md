# Sango — Executive Ship Log & Weekly Board

> Founder-readable history of what actually got better in Sango, how healthy the system is, and what strategic work is staged next. Updated via `/report`.

---

## The Board — Week of Dec 7–13, 2026

| Pillar | Health / Status | Trend This Week |
|---|---|---|
| **Code Health (Rot Index)** | **18 / 100** (Healthy) | Down from `29` peak; `routes_cards_social.rs` (7,237 lines) split into 4 focused modules (`8 → 7` oversized files, `0` broken HTML link-ups) |
| **Japanese Brain Accuracy** | **17 / 17** permanent test cases passing | Up from `3 / 17` baseline; `354,921` real subtitle lines now scannable in `~1s` |
| **Automated Safety Net** | **66** core tests + **93** live browser & API checks | All passing on new split backend (`52/52` live suite); public link online (`~220ms`) |
| **Architecture Alignment** | **Phase 0 + P1S1 Done** → P1S2 Next | Optional add-ons quarantined; 1st mega-file split cleanly; Complete 32-feature interactive Atlas live |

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

### Staged Next (Phase 1 Continues)
- **P1S2:** Trim the main server hub (`src/server/mod.rs`, `6,903` lines) by pulling out static assets and startup helpers.
- **P1S3:** Split the Japanese dictionary index (`src/dict.rs`, `6,133` lines) into lookup, compounds, and frequency modules.
- **Later Cleanup (Noted):** Add an automatic size limit (`~2–3 GB` least-recently-used eviction) for the `9.5 GB` YouTube streaming cache (`data/hls_cache/`).
