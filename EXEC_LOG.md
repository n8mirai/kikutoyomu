# Sango — Executive Ship Log & Weekly Board

> Founder-readable history of what actually got better in Sango, how healthy the system is, and what strategic work is staged next. Updated via `/report`.

---

## The Board — Week of Dec 7–13, 2026

| Pillar | Health / Status | Trend This Week |
|---|---|---|
| **Code Health (Rot Index)** | **17 / 100** (Healthy) | Improved `29 → 22 → 17` (`0` broken HTML link-ups, `3` unused functions removed) |
| **Japanese Brain Accuracy** | **17 / 17** permanent test cases passing | Up from `3 / 17` baseline; `354,921` real subtitle lines now scannable in `~1s` |
| **Automated Safety Net** | **66** core tests + **93** live browser & API checks | All passing; zero live crashes; public link online (`~223ms`) |
| **Architecture Alignment** | **Phase 0 Complete** → Phase 1 Staged | Optional add-ons quarantined; 3 oversized backend files queued for clean splitting |

---

## Dec 8, 2026 — Self-Healing Engine, Japanese Brain Lab & Phase 0 Cleanup

### Highlights
- **Dictionary holds steady while video plays:** Hovering a word on video subtitles (without pause-on-hover turned on) now freezes that subtitle line until you close the popup, then snaps straight back to live playback. Picture-in-Picture also gained working compound breakdowns and issue flags.
- **Japanese Brain accuracy jump:** Fixed four daily immersion frustrations — common hiragana words (`なる`, `いける`, `まえ`, `わけ`, `うる`) no longer surface bizarre rare matches; stylized anime spellings (`ちげぇ`, `やべぇぇ`, `すげぇぇ`) resolve to real words; mid-word ellipses (`たす…けて`, `わか…ってる`, `だいじょ…うぶ`) stay glued together; and compound verbs (`取り込む`, `思い出す`) now show clickable pieces (`取り→取る + 込む`).
- **One-click bug flagging & Engine command line:** Added a tiny flag icon inside the hover dictionary to capture glitches mid-episode without pausing, plus real `eval` commands inside the Engine terminal to test sentences, run the accuracy suite, and refresh cached subtitles.
- **Autonomous Engine & Anki polish:** Simplified the Engine into `All | Active | Attention` with silent background self-repair, per-episode retry, and a terminal status bar. Locked the Anki deck hub to one clean screen with native rounded review cards.
- **Phase 0 Architecture Cleanup (Done):** Quarantined optional third-party add-ons (Gemini context helper, episode synopses, Google/YouTube sign-in, Toggl timer) into their own isolated folder (`src/integrations/`), stripped 3 unused Toggl functions, added automated tests, and logged the full 4-phase Building-Stack roadmap.
- **Building-Stack Blueprint (`/chart`):** Rebuilt Sango's interactive system map around the 5-floor stack (Software Factory wrapping Entry → Brain Engines → Utilities → Features → Databases) with live disk sizes and health scores.

### Staged Next (Phase 1)
- Split the 3 oversized backend files (`routes_cards_social.rs`, `server/mod.rs`, `dict.rs`) into single-purpose modules so every backend floor matches the Building-Stack chart, with zero user-facing downtime.
