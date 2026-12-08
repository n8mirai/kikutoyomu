# Sango Feature Map (Machine-Generated)

> Auto-generated via `node scripts/sango-cli.mjs map --write`. Do not add prose speculation — keep facts verified from code.
> Codebase snapshot: **67,000 LOC Rust** + **59,993 LOC UI** (`src/ui/manifest.txt`).

## 1. Fast Inner Loop (Zero-Rebuild UI Iteration)
- **Instant UI Hot-Reload (~3ms, no Cargo build):** Run server with `SANGO_DEV_UI=1 ./kiku --no-open`. Verify header `X-Sango-Ui: dev-hot`.
- **Static Guardrails (<1s):** `node scripts/sango-cli.mjs lint`
- **Targeted Screenshots:** `node scripts/sango-cli.mjs shot <view> --theme dark,washi [--metric grade,larp_count] [--user schoenin] [--viewport 1440x900]`
- **Fast Smoke Check:** `node scripts/sango-cli.mjs check`
- **Full 8-Tier Verification Suite (required before shipping):** `node scripts/sango-cli.mjs verify` (`--quick`, `--tier=...`, `--update-goldens`)
- **Release Deploy (macOS AMFI-safe + `kiku.prev` backup):** `node scripts/sango-cli.mjs deploy` (never kills `cloudflared`)
- **Instant Binary Rollback:** `node scripts/sango-cli.mjs rollback` (AMFI-safe fresh-inode restore from `./kiku.prev`)
- **Runtime Observability:** `GET /api/debug/telemetry` (live per-route p50/p95 latencies + client JS error ring buffer)

## 2. Views, Routes, Selectors & Owners

| View | URL Route | Nav / Fold Selector | Primary JS Owner | Primary CSS Owners | Quick Shot Command |
|---|---|---|---|---|---|
| **Profile** | `/profile` | `#b-acct` → `[data-prof-fold="stats"]` | `src/ui/js/08_anki_social_dms.js` | `01_tokens_glass.css`, `04_player_responsive.css` | `sango-cli.mjs shot profile --theme dark,washi` |
| **DMs & Games** | `/profile` | `#b-acct` → `[data-prof-fold="dms"]` | `src/ui/js/08_anki_social_dms.js` | `01_tokens_glass.css`, `04_player_responsive.css` | `sango-cli.mjs shot dms --theme dark,washi` |
| **Arena** | `/profile` | `#b-acct` → `[data-prof-fold="arena"]` | `src/ui/js/08c_arena3d.js` | `05_arena.css` | `sango-cli.mjs shot arena --theme dark,washi --metric grade,larp_count` |
| **Notifications** | `/profile` | `#fr-prof-notif-btn` (`[data-prof-fold="notifs"]`) | `src/ui/js/08_anki_social_dms.js` | `01_tokens_glass.css` | `sango-cli.mjs shot notifs` |
| **Anime Library** | `/anime` | Default landing view | `src/ui/js/03_anime_media.js` | `02_subtitles_dict.css`, `04_player_responsive.css` | `sango-cli.mjs shot anime` |
| **Player / Subs** | `/watch/...` | Click episode card | `src/ui/js/02_subtitles_dict.js` | `02_subtitles_dict.css`, `04_player_responsive.css` | `sango-cli.mjs shot anime` |
| **YouTube** | `/youtube` | Nav / `/youtube` | `src/ui/js/05_youtube_ai.js` | `03_dock_yt_apps.css` | `sango-cli.mjs shot youtube` |
| **Dictionary** | `/dict` | `#t-books` | `src/ui/js/02_subtitles_dict.js`, `06_books_feedback.js` | `02_subtitles_dict.css` | `sango-cli.mjs shot dict` |
| **Anki Cards** | `/cards` | `#t-cards` | `src/ui/js/07_cards_compare.js`, `08_anki_social_dms.js` | `03_dock_yt_apps.css` | `sango-cli.mjs shot cards` |
| **Seeder / Pipeline** | `/seeder` | `#t-seed` | `src/ui/js/04_nav_routing_seeder.js` | `03_dock_yt_apps.css` | `sango-cli.mjs shot seeder` |

## 3. Critical DOM & Theme Tokens
- **Theme attribute:** `document.documentElement.dataset.theme` = `"dark"` (default) or `"washi"` (Light Mode).
- **Account picker gate:** `#acct-gate:not([hidden]) .acct-card`
- **Persistent social chrome (0px drift invariant):** `#prof-fold-bar` (`position: fixed`), `#fr-prof-notif-btn`, `#fr-prof-switch-btn`
- **Arena NASDAQ ticker:** `#arena-awards-shell` (JS drag scrubber `arenaTicker`), cards use `[data-arena-select-metric="<metric>"]`.
  - Metrics: `grade`, `week_secs`, `total_secs`, `known_count`, `cards_count`, `streak_days`, `night_owl_secs`, `game_wins`, `larp_count`.
  - `larp_count` toggles `#arena-hero.is-circus-mode`.

## 4. Backend Domain Map (Top Rust Modules)
- `src/server/routes_cards_social.rs` (7,238 LOC)
- `src/server/mod.rs` (6,886 LOC)
- `src/dict.rs` (5,911 LOC)
- `src/morph.rs` (4,148 LOC)
- `src/seeder.rs` (4,050 LOC)
- `src/youtube.rs` (3,618 LOC)
- `src/kitsunekko.rs` (2,956 LOC)
- `src/media_parser.rs` (2,787 LOC)
- `src/subs.rs` (2,671 LOC)
- `src/server/pipeline_runner.rs` (2,564 LOC)
- `src/server/routes_dict_vocab.rs` (2,457 LOC)
- `src/server/routes_seeder_oauth.rs` (1,943 LOC)

## 5. UI Bundle Manifest Order (`src/ui/manifest.txt`)
- **CSS:** `01_tokens_glass.css` (2057), `02_subtitles_dict.css` (5256), `03_dock_yt_apps.css` (3337), `04_player_responsive.css` (4599), `05_arena.css` (656), `06_anki_rep.css` (587)
- **JS:** `01_core_vocab.js` (1908), `02_subtitles_dict.js` (3335), `03_anime_media.js` (2522), `04_nav_routing_seeder.js` (3837), `05_youtube_ai.js` (3825), `06_books_feedback.js` (4848), `07_cards_compare.js` (3812), `08_anki_social_dms.js` (8544), `08c_arena3d.js` (7063), `08d_anki_rep.js` (785), `09_skip_idle_boot.js` (880)
