# Sango (珊瑚) — Developer & Software Factory Onboarding

> **Welcome to Sango (`kikutoyomu`).**  
> Sango is a pure-Rust, single-binary Japanese immersion platform self-hosted on a Mac mini (`http://127.0.0.1:41937`), exposed globally via Cloudflare Workers (`https://sango.n8kako-mingo.workers.dev/`), and continuously hardened by a zero-dependency **Software Factory**.
>
> Read this document first to understand **what runs where**, **how the Software Factory operates**, **which custom slash commands govern every workflow**, and **how to ship safely without breaking invariants**.

---

## 1. The 3-Island Topology (What Actually Runs Where)

Sango is physically divided into **three distinct zones**. Never conflate them:

```text
                       ┌─────────────────────────────────────────────┐
                       │              CLOUDFLARE CLOUD               │
                       │  • Edge Worker Tunnel (sango.*.workers.dev) │
                       │  • R2 Video Vault (~426 GB MP4s, $0 egress) │
                       └──────────────────────┬──────────────────────┘
                                              │ HTTPS Tunnel + R2 Stream
  ┌───────────────────────────┐               ▼               ┌────────────────────────────────────────┐
  │     SOFTWARE FACTORY      │                               │        MAC MINI (127.0.0.1:41937)      │
  │  (Offline Transformer)    │                               │  Pure-Rust Single Binary (`./kiku`)    │
  │                           │                               │                                        │
  │  01 · Dev Loop (3ms UI) ↻ │                               │  ╭─ Japanese Biome ─╮ ╭─ Autonomous ─╮ │
  │           │               │                               │  │  eng_jp + dict   │ │  eng_auto +  │ │
  │  02 · 8-Tier Verify     ↻ │─────── DEPLOY BUS ───────────▶│  │  + card studio   │ │  player/ops  │ │
  │           │               │     (binary + .oracle/)       │  ╰──────────────────╯ ╰──────────────╯ │
  │  03 · Golden AI Eval    ↻ │                               │  ╭─ 3D & Social ────╮ ╭─ Anki Sync ──╮ │
  │           │               │                               │  │  eng_3d + DMs +  │ │  eng_anki +  │ │
  │  04 · Atlas & Release   ↻ │                               │  │  Watch Party     │ │  sango2anki  │ │
  └───────────────────────────┘                               │  ╰──────────────────╯ ╰──────────────╯ │
                                                              │                                        │
                                                              │  LOCAL MAC SSD STORES:                 │
                                                              │  [Dict 1GB] [User 73MB] [Cache ≤2.5GB] │
                                                              └───────────────────┬────────────────────┘
                                                                                  │
                                                       [ External APIs (YT/Kitsu/AniList) · Anki :8765 ]
```

1. **Cloudflare Cloud (External Edge):** Serves public HTTPS via Cloudflare Worker + `cloudflared` (`start-sango-tunnel.sh`) and hosts the heavy ~426 GB video library in **Cloudflare R2** so friends stream directly from Cloudflare without filling the Mac mini SSD.
2. **Mac mini (`127.0.0.1:41937`):** Runs the pure-Rust `./kiku` binary (zero external runtime DB servers) housing **4 circular Brain Biomes** plus lightweight local storage (subtitles, `.tokens/`, `.oracle/` sidecars, `1.0 GB` dict RAM corpus, `73 MB` user profiles/DMs, active torrent staging, and a capped `2.5 GB` LRU streaming cache).
3. **Software Factory (Offline Self-Improvement Loop):** Segmented cleanly outside the live runtime. Every edit flows through a **4-stage Transformer-style feedback loop** (`Dev → Verify → Golden Eval → Atlas/Deploy`) so Sango gets smarter, cleaner, and harder to regress with **zero runtime latency**.

---

## 2. Non-Negotiable Rules (Read Before Touching Anything)

1. **PUBLIC GitHub Repository (`n8mirai/kikutoyomu`) — Zero Secrets in Git:**
   - Machine-local keys (Gemini API key, R2 credentials, OAuth secrets) live **ONLY** in `data/secrets.json` (`.gitignore`d). Never print, log, or commit `data/secrets.json`.
   - Never stage `media/`, `profile/profile.json`, `.github/`, or `data/eval/*.jsonl` accidentally — always stage exact source/doc paths explicitly.
2. **NEVER Kill `cloudflared` (`./start-sango-tunnel.sh`):**
   - Restarting `cloudflared` drops the live public URL for all peers. When restarting Sango, touch **ONLY `./kiku`**.
3. **macOS AMFI-Safe Binary Replacement:**
   - Never overwrite a running `./kiku` in-place via `mv`/`cp` while running if AMFI signature caching bites — use `node scripts/sango-cli.mjs deploy` (backs up to `./kiku.prev` and swaps cleanly onto a fresh inode) and `rollback` if needed.
4. **Pure-Rust, Zero-C-Toolchain Compatibility:**
   - Sango compiles cleanly on both Apple Silicon macOS and userspace `x86_64-pc-windows-gnu` (no MSVC/MinGW/C build scripts). Keep `vibrato` with `default-features = false` and pure-Rust `ruzstd`; never introduce `openssl-sys`, `zstd-sys`, `reqwest`, or `chrono`.
5. **Strict Building-Stack Floor Direction (`Features → Utilities → Engines`):**
   - Core engines (`src/ui/js/engines/*`) may **never** call upward into feature modules (`src/ui/js/features/*`). Enforced mechanically by static **Rule E**.
6. **Atlas 1:1 File Tracking:**
   - Every source file under `src/` and `scripts/` must be mapped in `scripts/sango-chart.mjs`. Adding, renaming, or deleting a file without updating the Atlas fails static **Rule F** automatically.
7. **Zero-Build Frontend:**
   - The browser uses classic scripts and plain CSS in `src/ui/manifest.txt` order. With `SANGO_DEV_UI=1`, the server reads and concatenates the files on each page request. In release builds, Cargo embeds a compressed HTML shell, CSS, app JS, Arena JS and Three.js. The shell revalidates its ETag. CSS and app code use immutable SHA-256 URLs. Arena loads on first use or when the owner opens Look-Dev.

---

## 3. The Software Factory (Deep Dive)

The Software Factory is Sango's secret weapon: a zero-dependency Node + Rust engineering harness (`scripts/`, `~7.0k LOC`, `Rot 0/100`) that turns bug fixes, parser accuracy, and architectural cleanliness into **permanent automated ratchets**.

### Stage 01 · Zero-Build Fast Inner Loop (`SANGO_DEV_UI=1` + `sango-cli.mjs`)
- **Instant UI Hot-Reload (`~3ms`):** Launch Sango with `SANGO_DEV_UI=1 ./kiku --no-open`. Every edit to `src/ui/css/*`, `src/ui/js/*`, or `src/ui/body.html` serves live on browser refresh (confirmed by header `X-Sango-Ui: dev-hot`) — completely skipping the ~70s Rust release compile until visuals are signed off.
- **Unified Developer CLI (`scripts/sango-cli.mjs`):**
  - `node scripts/sango-cli.mjs lint` — `<1s` static guardrails (JS syntax, `tsc --checkJs`, CSS brace/var checks, DOM `#id` contract, architecture Rules A–G, Gardener >5k LOC radar).
  - `node scripts/sango-cli.mjs shot <view> --theme dark,washi` — captures real headless Chrome screenshots for visual inspection.
  - `node scripts/sango-cli.mjs check` — fast smoke check against live `127.0.0.1:41937`.
  - `node scripts/sango-cli.mjs map --write` — regenerates `FEATURE_MAP.md`.
  - `node scripts/sango-cli.mjs deploy` / `rollback` — AMFI-safe release compile, backup to `./kiku.prev`, clean restart, or instant restore.
- **Runtime Observability:** `GET /api/debug/telemetry` exposes live per-route `p50`/`p95` latencies and a client JS error ring buffer.

### Stage 02 · 8-Tier Verification Suite & Permanent Ratchets (`scripts/verify/`)
Run via `node scripts/verify/runner.mjs` (or `node scripts/sango-cli.mjs verify`). Never ship without passing the relevant tiers:

| Tier | Script | What It Enforces |
|---|---|---|
| **01 · Static** | `suites/01_static.mjs` + `lib/static_analysis.mjs` | `manifest.txt` 1:1 disk sync, zero duplicate top-level JS symbols (`1,226+`), TypeScript 5.9 JS static check (`0` fatal errors), CSS brace & `var(--*)` token integrity (`151` tokens), DOM `#id` uniqueness (`734` IDs, `0` orphans), secret hygiene, **Rules A–G** (Arena PBR/normals, Windows GNU pure-Rust, Known-Word SSoT, Building-Stack downward floor direction, Atlas 1:1 sync, zero legacy orbit artifacts), plus `cargo test --release` (**79 Rust unit & property tests**). |
| **02 · API Contracts** | `suites/02_api_contracts.mjs` | Live HTTP 200 + gzip on local & Cloudflare tunnel, tokenizer & monolingual 100%-truth invariants, Known-Word SSoT & Flex isolation, non-owner HTTP 403 security boundaries, Arena Mon–Sun week & comet continuity, ImmersionTube zero-duplicate shelves, `sango2anki` tunnel contracts, DM Sudachi parity (`未熟者のままだ`), 14-case anti-corruption parser ratchet, `.oracle/` & Canary API schemas, and `/api/engine/atlas/file` source sandbox (HTTP 403 on secrets/traversal). |
| **03 · Perf Budgets** | `suites/03_perf_budgets.mjs` | Wire size, gzip ratios, and API latency SLAs. |
| **04 · Live Chrome UI** | `suites/04_ui_flows.mjs` + `lib/cdp.mjs` | Real headless Chrome E2E flows: cold boot `< 3000ms`, `0px` top-right chrome drift across social states, Nathan-only Look-Dev Lab lock, Subtitle Player `< 2500ms`, Shift+Hover + Nested Monolingual Lookup, **Sub Hold** through incoming subtitles & non-colliding compound pills, ImmersionTube, Engine Mission Control, **Cartographic Atlas** (`cf=true`, `biomeGap >= 36px`, circular features, `macDots=0`, live `codeRows`, `0px` page scroll), native Watch Party pill/popover, Anki Studio, `0` JS exceptions, `0` failed local HTTP requests. |
| **05 · 3D Arena** | `suites/05_arena3d.mjs` | Three.js WebGL boot, FPS budget, Oni mask & PBR lighting invariants. |
| **06 · Responsive** | `suites/06_responsive.mjs` | Mobile (`390×844`) & desktop viewport overflow checks. |
| **07 · Visual Diffs** | `suites/07_visual.mjs` + `lib/png_diff.mjs` | Compare the live Arena and five synthetic Anime, Profile and DMs scenes. Missing baselines fail explicitly. |
| **08 · Sandbox Writes** | `suites/08_sandbox_writes.mjs` | Ephemeral data and port. Candidate mode checks release assets, concurrent mining, blocked saves and recovery from a damaged deck. |

#### Local release checks

Run `npm run verify:candidate` with the local Sango server running, Node 22+, Chrome, Cargo and the normal dictionary data installed. The command builds `target/release/kiku` with the lockfile and disables the public tunnel check. The browser takes HTML, JS and CSS from a temporary copy of the candidate process. Catalog reads, API contracts and latency measurements use the existing localhost server. The sandbox writes to temporary data only. See `data/verify/report.html` for results.

For just the compiled HTTP and persistence tests, run `cargo build --locked --release` and then `node scripts/sango-cli.mjs verify --tier=sandbox --sandbox-release --tunnel=off`. This works without a live catalog. Full parser tests use `data/sudachi/system_full.dic` and `data/jmdict-eng.json`.

The browser suite supplies synthetic messages and intercepts read receipts, playback updates and Anki calls. Review fresh images under `data/verify/latest/` before using `--init-fixture-goldens` to add missing fixture baselines. This flag leaves existing images alone. Only `--update-goldens` replaces existing visual baselines.

#### Card storage

Card creation, cloning, editing, deletion and Anki metadata sync share one serialized update per deck within a server process. Each save stages JSON in the same directory and retains the last valid primary as `cards.json.bak`. If the primary is corrupt, the server can read the backup. If both copies are invalid, reads and writes return HTTP 500 so a new card cannot silently replace the entire deck. Preserve both files before recovery. The backup covers card records only. Keep attached media in separate backups.

**The Ratchet Principle:** Every time a human catches a real bug, we fix the root cause **and** lock it into the lowest effective tier above (Static → Rust unit/proptest → API → Live Chrome E2E) so that entire failure class can never silently return.

### Stage 03 · Golden AI Subtitle Intelligence & `.oracle/` Distillation Loop
Sango uses **applied offline AI** (`scripts/sango-golden-eval.mjs`) as a "Teacher" to make its instant (`<1ms`, free, offline) Rust "Student" parser (`src/morph.rs` + `src/dict/`) progressively approach 0% real-world errors:

1. **Golden Canary (`data/eval/golden_canary.jsonl`):** 200 stratified cues across all 20 shows (8 difficulty strata × 25 cues with ±2 lines of scene context). Runs in ~15s for ~\$0.02 via Gemini Flash (`gemini-3.5-flash-lite` → `gemini-3-flash-preview`).
2. **Active-Learning Hard-1K Sweep (`data/eval/hard_1k.jsonl`):** Pre-scores thousands of library cues through the live Rust Student, selects the highest-uncertainty lines (katakana→kanji risks, shattered kanji+kana shouts, ellipsis splits, colloquial contractions), and ranks every Student vs. Teacher disagreement by its **real blast radius across all 358,258 library lines**.
3. **Two-Track Distillation:**
   - **Systemic Rule Bugs → Permanent Rust Fixes (`src/morph.rs`, `src/dict/`):** Distilled 15+ major parser fixes (eliminated `どう+し→動詞`, `こう+し→格子`, `こと+に→殊に`, katakana homophone hijacks, `何` phonological `なん`/`なに` rules, inline ruby `小浜(こはま)`, elongated shouts `行けーっ→行く`, `TOKEN_CACHE_VERSION = 8`). Lifted unbiased accuracy to **`94.12%`** and Hard-1K kanji reading accuracy to **`97.32%`** with **0** katakana/homophone corruptions.
   - **Context-Only Disambiguations → Zero-Latency `.oracle/` Sidecars (`src/oracle.rs`):** For genuinely context-dependent words no single-word rule can guess (`研究室の方` → `かた` vs `ほう`, `否` → `いや`, character names like `ジョン・タイター`, plus eyecatch ad-break timing markers), Sango saves a tiny JSON cheat-sheet at `media/<slug>/.oracle/<ep_id>.json`.
4. **Runtime & Auto-Ingest Integration:**
   - `oracle::apply_episode_oracle_overrides` merges `.oracle/` overrides **at the parser layer** in BOTH live `/api/subtitles/{anime}/{ep}` playback (furigana + popup lemma/reading already fixed at `0ms` latency, `0` live AI calls) AND `.tokens/` Word-Map baking.
   - **Automatic on all future entries:** Both Engine Stage 3 (`src/server/pipeline_runner.rs`) and manual 1-click subtitle upload (`src/server/routes_library_session.rs`) automatically call `oracle::spawn_background_oracle_bake` (non-blocking, per-show deduplicated).
   - **Resumable Catalog Baking:** `node scripts/sango-golden-eval.mjs bake-oracle --all --only-missing` saves incrementally after every episode (`episode_baked: true`) so API quota limits never lose progress (`777+` episode sidecars & `2,570+` contextual overrides already live!).
   - **Engine CLI:** Run `$ eval canary`, `$ eval oracle`, `$ eval test <jp>`, `$ eval flags`, or `$ eval rebake` directly inside `/engine`.

### Stage 04 · Self-Verifying Cartographic Atlas & Live Code Viewer
- **Code-Graph Scanner (`scripts/sango-chart.mjs`):** Scans all `98` live source files, computes per-file & per-system **Rot Score** (`13/100` platform average — down from `29` peak, `0` Rust monoliths left), verifies all `23/23` cross-system data flows directly from code imports/API routes, and serves live JSON at `GET /api/engine/atlas`.
- **Living Vector Canvas (`src/ui/js/features/engine_atlas.js`):** Accessible via the top-header **Atlas** button inside Engine. Pure SVG viewport-matched vector zoom (`45%`–`2800%`) with screen-pixel-driven semantic LOD (`MACHINE → BIOMES → FEATURES → FILES → CODE`):
  - Living architecture is **circular all the way down** (Biomes → Brain Cores → Utilities → circular Feature orbs).
  - Source files are **dot-free minimalist code squares** — clicking or zooming deep into any file square opens a **real, scrollable, syntax-highlighted Code Viewer** backed by the sandboxed Rust endpoint `GET /api/engine/atlas/file`.

---

## 4. The Command Deck — Custom Skills & Slash Commands

All project skills live in `/Users/n8kako/.gemini/config/skills/<name>/SKILL.md`. Pick the exact mode for the moment:

| Command / Skill | Edits Code? | Purpose & When to Use |
|---|---|---|
| **`sango-dev`** | Always active | Core project bootstrapper & operational guardrails for Sango (architecture, restart rules, verification discipline). |
| **`/imagine`** | **No** (read-only) | Collaborative ideation when you have a rough spark — proposes 2–3 sharply distinct directions grounded in Sango with UX sketches and taste questions before writing any code. |
| **`/sharpen`** | **No** (read-only) | First-principles technical grounding — pressure-tests an architectural hunch against Sango's real codebase and real CS/browser/GPU/linguistic laws without sycophancy. |
| **`/ui`** | UI only (`src/ui/*`) | Fast visual iteration loop using `SANGO_DEV_UI=1` (`~3ms` hot reload), `1280×760` Chrome screenshot inspection, and visual sign-off before compiling or pushing. |
| **`/fix`** | Yes + Ratchet | Reproduces and fixes a bug, then encodes a **permanent automated ratchet** (Static, Rust test, API, or Chrome UI) so the failure class can never recur. |
| **`/sweep`** | Yes + Ratchet | Platform-wide uniformity pass enforcing one invariant across every view/module (e.g. `/sweep 0px-scroll`, `/sweep terse-chrome`, `/sweep washi`), then ratchets it permanently. |
| **`/sanity`** | **No** (read-only) | Read-only live visual, DOM, overflow, chrome-drift, and JS/network error diagnostic for any view (e.g. `/sanity anki`, `/sanity arena`, `/sanity engine`). |
| **`/chart`** | Atlas + Docs | Regenerates Sango's living architecture graph, Rot scores, and verified flows (`scripts/sango-chart.mjs`). |
| **`/report`** | `EXEC_LOG.md` | Founder/CEO plain-English briefing across 3 horizons — Just Completed, Today, and The Weekly Board — tucking raw code/commit receipts cleanly into parentheticals. |
| **`/drift`** | **No** (read-only) | Cognitive & momentum reset when you feel buried in fog/polish — audits the last 5–10 prompts + git state, candidly names both human & model friction, distills 3 lines of ground truth, and offers **Morpheus' choice** (Red Pill: Clean Landing vs. Blue Pill: Narrow Re-Entry). |
| **`spotify-dj`** | MCP only | Optional work-session Spotify DJ adapting playback to your current coding/immersion flow. |

**Typical High-Velocity Rhythm:**  
`/imagine` (shape vision) → `/sharpen` (reality-check physics) → `/ui` (hot-reload visuals) → `/fix` (harden & ratchet) → `/report` (update `EXEC_LOG.md`). If fog creeps in at any point: `/drift`.

---

## 5. Codebase Architecture Map (98 Tracked Files)

### Backend (`src/` — Pure Rust, Zero Monoliths >5kL)
| Domain | Key Files | Responsibility |
|---|---|---|
| **Japanese Brain** | `src/morph.rs`, `src/deinflect.rs`, `src/yomitan_rules.rs`, `src/oracle.rs`, `src/vocab.rs`, `src/knowledge.rs`, `src/dict/{mod,lookup,search_compound,scoring,aux_stores}.rs`, `src/ext_dict.rs` | Vibrato/Sudachi tokenization, ellipsis/slang/shout repair, JMdict/JMnedict/mono lookup, compound breakdown, `.oracle/` contextual sidecars, Known-Word SSoT & Empirical Bayes purple frontier. |
| **Server Hub & Routes** | `src/server/mod.rs`, `routes_dict_vocab.rs`, `routes_library_session.rs`, `routes_media_stream.rs`, `routes_cards.rs`, `routes_social.rs`, `routes_watch_party.rs`, `routes_anki.rs`, `routes_arena.rs`, `routes_accounts.rs`, `routes_seeder_oauth.rs`, `routes_yt.rs`, `telemetry.rs`, `scoring.rs` | Modular HTTP router, gzip asset precompression, `2.5 GB` LRU playback cache cap, Watch Party clock & auto-host promotion, DM Sudachi tokenization, `sango2anki` RPC, sandboxed Atlas file reader. |
| **Autonomous Engine** | `src/seeder.rs`, `src/server/pipeline_runner.rs`, `src/pipeline.rs`, `src/kitsunekko.rs`, `src/subs.rs`, `src/media_db.rs`, `src/media_parser.rs`, `src/youtube.rs` | 4-stage rollup media pipeline (`aria2c` + Kitsunekko + Whisper/break-cut sync + `.tokens/` & `.oracle/` auto-bake), silent auto-heal, ImmersionTube HLS. |
| **Quarantined Integrations** | `src/integrations/{agent,synopsis,oauth,toggl}.rs` | Optional third-party helpers cleanly isolated from core engines. |
| **Core & Sync** | `src/main.rs`, `src/models.rs`, `src/auth.rs`, `src/anki_tunnel.rs`, `src/cloud_sync.rs`, `src/ui_loader.rs` | Boot, HMAC sessions, Anki tunnel, CRDT-like profile merge, zero-build UI loader. |

### Frontend (`src/ui/` — Strict Building-Stack Floors, Zero Build)
- **HTML & Manifest:** `src/ui/body.html`, `src/ui/manifest.txt`
- **CSS (`src/ui/css/`):** `01_tokens_glass.css`, `02_subtitles_dict.css`, `03_dock_yt_apps.css`, `04_player_responsive.css`, `05_arena.css`, `06_anki_rep.css` (supports both **Dark** and **Washi** light theme, plus sharp vs. rounded corners).
- **Floor 02 · Engines (`src/ui/js/engines/`):** `core_vocab.js`, `arena3d.js`, `oni_mask.js`
- **Floor 03 · Utilities (`src/ui/js/utilities/`):** `subtitles_dict.js`, `dict_studio.js`, `anime_media.js`, `nav_engine.js`, `youtube_ai.js`, `cards_compare.js`, `anki_sync.js`, `anki_rep.js`
- **Floor 04 · Features (`src/ui/js/features/`):** `engine_atlas.js`, `watch_party.js`, `dms_sharing.js`, `dm_games.js`, `profile_notifs.js`, `books_feedback.js`, `accounts_onboarding.js`, `fullscreen_cinema.js`, `skip_idle_boot.js`

---

## 6. Storage Hygiene & Runtime Budgets

- **Temporary Streaming Cache Cap (`2.5 GB` LRU):** `enforce_playback_cache_budget` (`src/server/routes_media_stream.rs`) runs on server boot and before new stream caches across `data/hls_cache/`, `data/remux_cache/`, and `data/m4a_cache/` (plus max-4 recent HLS dirs), while strictly protecting active playback (`skip_key` and entries modified in the last 120s) — zero bitrate or quality degradation.
- **Active Seeder Staging (`data/seeder/`):** Managed separately by Sango's disk-aware seeder budget (`storage_budget_tests`). Never manually delete active torrent staging while aria2 is seeding.
- **R2 Video Vault (`~426 GB`):** Lives in Cloudflare R2, not on local SSD.

---

## 7. Day-1 Quickstart & Everyday Commands

```bash
cd /Users/n8kako/.gemini/antigravity/scratch/kikutoyomu

# 1. Fast UI iteration (~3ms hot reload, zero Rust compile)
SANGO_DEV_UI=1 ./kiku --no-open

# 2. Fast static guardrails (<1s)
node scripts/sango-cli.mjs lint

# 3. Targeted visual screenshot (Dark + Washi)
node scripts/sango-cli.mjs shot anime --theme dark,washi

# 4. Check the local app without contacting the public tunnel
node scripts/verify/runner.mjs --tier=static,api,ui --skip-rust --tunnel=off

# 5. Build and verify a local candidate while the current server stays online
npm run verify:candidate

# 6. AMFI-safe release deploy (backs up ./kiku.prev) / instant rollback
node scripts/sango-cli.mjs deploy
node scripts/sango-cli.mjs rollback

# 7. Golden AI Eval & resumable full-catalog .oracle/ sidecar baking
node scripts/sango-golden-eval.mjs diff
node scripts/sango-golden-eval.mjs bake-oracle --all --only-missing
node scripts/sango-golden-eval.mjs bake-oracle --show <slug> --only-missing

# 8. Refresh Architecture Atlas & Feature Map
node scripts/sango-chart.mjs
node scripts/sango-cli.mjs map --write
```

---

## 8. Living Documentation Index

| Document | Audience & Role |
|---|---|
| **[ONBOARDING.md](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/ONBOARDING.md)** *(this file)* | Complete architecture, Software Factory, and command-deck handbook for humans & agents. |
| **[EXEC_LOG.md](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/EXEC_LOG.md)** | Executive founder log & weekly health board (updated via `/report`). |
| **[ROADMAP.md](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/ROADMAP.md)** | Completed milestones + parked strategic bets (RWKV/Anki Bidirectional Scheduler, Multi-Stratum 3D Profile World, etc.). |
| **[FEATURE_MAP.md](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/FEATURE_MAP.md)** | Machine-generated view/route/selector index (`sango-cli map --write`). |
| **[AGENTS.md](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/AGENTS.md)** | Compact agent operational directives & repo-level guardrails. |
