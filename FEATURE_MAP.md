# Sango Feature Map (Machine-Generated)

> Auto-generated via `node scripts/sango-cli.mjs map --write`. Do not add prose speculation — keep facts verified from code.
> Codebase snapshot: **72,374 LOC Rust** + **62,347 LOC UI** (`src/ui/manifest.txt`).

## 1. Fast Inner Loop (Zero-Rebuild UI Iteration)
- **Instant UI Hot-Reload (~3ms, no Cargo build):** Run server with `SANGO_DEV_UI=1 ./kiku --no-open`. Verify header `X-Sango-Ui: dev-hot`.
- **Static Guardrails (<1s):** `node scripts/sango-cli.mjs lint`
- **Targeted Screenshots:** `node scripts/sango-cli.mjs shot <view> --theme dark,washi [--metric grade,larp_count] [--user schoenin] [--viewport 1440x900]`
- **Fast Smoke Check:** `node scripts/sango-cli.mjs check`
- **Test a local release with tunnel disabled:** `npm run verify:candidate`
- **Full 8-Tier Verification Suite (required before shipping):** `node scripts/sango-cli.mjs verify` (`--quick`, `--tier=...`, `--update-goldens`)
- **Release Deploy (macOS AMFI-safe + `kiku.prev` backup):** `node scripts/sango-cli.mjs deploy` (never kills `cloudflared`)
- **Instant Binary Rollback:** `node scripts/sango-cli.mjs rollback` (AMFI-safe fresh-inode restore from `./kiku.prev`)
- **Runtime Observability:** `GET /api/debug/telemetry` (live per-route p50/p95 latencies + client JS error ring buffer)

## 2. Views, Routes, Selectors & Owners

| View | URL Route | Nav / Fold Selector | Primary JS Owner | Primary CSS Owners | Quick Shot Command |
|---|---|---|---|---|---|
| **Profile** | `/profile` | `#b-acct` → `[data-prof-fold="stats"]` | `src/ui/js/features/profile_notifs.js` | `01_tokens_glass.css`, `04_player_responsive.css` | `sango-cli.mjs shot profile --theme dark,washi` |
| **DMs & Games** | `/profile` | `#b-acct` → `[data-prof-fold="dms"]` | `src/ui/js/features/dms_sharing.js`, `dm_games.js` | `01_tokens_glass.css`, `04_player_responsive.css` | `sango-cli.mjs shot dms --theme dark,washi` |
| **Watch Party** | `/watch/...` | Party Orbit / DM Join | `src/ui/js/features/watch_party.js` | `01_tokens_glass.css`, `04_player_responsive.css` | `src/server/routes_watch_party.rs` |
| **Arena** | `/profile` | `#b-acct` → `[data-prof-fold="arena"]` | `src/ui/js/engines/arena3d.js` | `05_arena.css` | `sango-cli.mjs shot arena --theme dark,washi --metric grade,larp_count` |
| **Notifications** | `/profile` | `#fr-prof-notif-btn` (`[data-prof-fold="notifs"]`) | `src/ui/js/features/profile_notifs.js` | `01_tokens_glass.css` | `sango-cli.mjs shot notifs` |
| **Anime Library** | `/anime` | Default landing view | `src/ui/js/utilities/anime_media.js` | `02_subtitles_dict.css`, `04_player_responsive.css` | `sango-cli.mjs shot anime` |
| **Player / Subs** | `/watch/...` | Click episode card | `src/ui/js/utilities/subtitles_dict.js`, `features/fullscreen_cinema.js` | `02_subtitles_dict.css`, `04_player_responsive.css` | `sango-cli.mjs shot anime` |
| **YouTube** | `/youtube` | Nav / `/youtube` | `src/ui/js/utilities/youtube_player.js` | `03_dock_yt_apps.css` | `sango-cli.mjs shot youtube` |
| **Dictionary** | `/dict` | `#t-books` | `src/ui/js/utilities/subtitles_dict.js`, `dict_studio.js`, `features/books_feedback.js` | `02_subtitles_dict.css` | `sango-cli.mjs shot dict` |
| **Anki Cards** | `/cards` | `#t-cards` | `src/ui/js/utilities/cards_compare.js`, `anki_sync.js` | `03_dock_yt_apps.css` | `sango-cli.mjs shot cards` |
| **Seeder / Pipeline** | `/seeder` | `#t-seed` | `src/ui/js/utilities/nav_engine.js` | `03_dock_yt_apps.css` | `sango-cli.mjs shot seeder` |

## 3. Critical DOM & Theme Tokens
- **Theme attribute:** `document.documentElement.dataset.theme` = `"dark"` (default) or `"washi"` (Light Mode).
- **Account picker gate:** `#acct-gate:not([hidden]) .acct-card`
- **Persistent social chrome (0px drift invariant):** `#prof-fold-bar` (`position: fixed`), `#fr-prof-notif-btn`, `#fr-prof-switch-btn`
- **Arena NASDAQ ticker:** `#arena-awards-shell` (JS drag scrubber `arenaTicker`), cards use `[data-arena-select-metric="<metric>"]`.
  - Metrics: `grade`, `week_secs`, `total_secs`, `known_count`, `cards_count`, `streak_days`, `night_owl_secs`, `game_wins`, `larp_count`.
  - `larp_count` toggles `#arena-hero.is-circus-mode`.

## 4. Backend Domain Map (Top Rust Modules)
- `src/morph.rs` (5,037 LOC)
- `src/seeder.rs` (4,049 LOC)
- `src/youtube.rs` (3,617 LOC)
- `src/server/routes_social.rs` (3,084 LOC)
- `src/server/mod.rs` (3,027 LOC)
- `src/kitsunekko.rs` (2,990 LOC)
- `src/server/routes_dict_vocab.rs` (2,839 LOC)
- `src/media_parser.rs` (2,786 LOC)
- `src/subs.rs` (2,692 LOC)
- `src/server/pipeline_runner.rs` (2,681 LOC)
- `src/server/routes_library_session.rs` (2,167 LOC)
- `src/dict/mod.rs` (1,953 LOC)

## 5. UI Bundle Manifest Order (`src/ui/manifest.txt`)
- **CSS:** `01_tokens_glass.css` (2070), `02_subtitles_dict.css` (5290), `03_dock_yt_apps.css` (3655), `04_player_responsive.css` (4561), `05_arena.css` (629), `06_anki_rep.css` (826)
- **JS:** `core_vocab.js` (1850), `subtitles_dict.js` (3334), `anime_media.js` (2521), `nav_engine.js` (4270), `engine_atlas.js` (1496), `youtube_player.js` (3686), `dict_studio.js` (1269), `books_feedback.js` (1104), `accounts_onboarding.js` (1644), `fullscreen_cinema.js` (894), `cards_compare.js` (3756), `anki_sync.js` (1757), `profile_notifs.js` (1018), `dm_games.js` (2207), `dms_sharing.js` (1481), `watch_party.js` (1610), `arena3d.js` (7177), `anki_reviewer.js` (1127), `skip_boot.js` (874)
