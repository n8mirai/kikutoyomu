# Sango (珊瑚 / `kikutoyomu`) — Agent Handbook & Ground Truth

Read [`FEATURE_MAP.md`](./FEATURE_MAP.md) for the live machine-generated route/module/LOC map, [`ROADMAP.md`](./ROADMAP.md) for the shelved must-do feature backlog, and [`.agent/skills/verify-sango/SKILL.md`](./.agent/skills/verify-sango/SKILL.md) for the 9-tier verification suite.

## 1. Runtime & Deployment Rules (CRITICAL)
- **Repo root:** `/Users/n8kako/.gemini/antigravity/scratch/kikutoyomu`
- **Local URL:** `http://127.0.0.1:41937`
- **Public Cloudflare Tunnel:** `https://sango.n8kako-mingo.workers.dev/` (powered by `./start-sango-tunnel.sh` → `cloudflared`)
- **NEVER kill `cloudflared` / `./start-sango-tunnel.sh`!** Only restart `./kiku` when deploying.
- **Background daemons typically running on host:**
  1. `./kiku --no-open` (local HTTP server on port `41937`, embedded-release mode by default; add `SANGO_DEV_UI=1` during active UI iteration for ~3ms hot reload from `src/ui/*`)
  2. `cloudflared tunnel --url http://127.0.0.1:41937 --no-autoupdate`
  3. `/opt/homebrew/bin/aria2c --enable-rpc=true --rpc-listen-port=41938 ...` (seeder RPC)
- **Standard CLI workflow (`scripts/sango-cli.mjs`):**
  - `node scripts/sango-cli.mjs lint` — fast (<1s) static guardrails (`</script>` safety, manifest registration, duplicate HTML IDs).
  - `node scripts/sango-cli.mjs map --write` — regenerates `FEATURE_MAP.md`.
  - `node scripts/sango-cli.mjs deploy` — runs `lint`, `cargo test --release` (`60+` unit + `proptest` property-based tests), builds release binary, backs up previous working binary to `./kiku.prev`, and performs a **macOS AMFI-safe fresh-inode install** of `./kiku` (never overwrite `./kiku` in-place while running or macOS will `SIGKILL` it).
  - `node scripts/sango-cli.mjs rollback` — instant AMFI-safe fresh-inode restore of `./kiku` from `./kiku.prev`.
  - `node scripts/sango-cli.mjs verify` — **Gold-Standard 9-Tier Verification Suite** (`scripts/verify/`): runs `static` (manifest/JS/CSS/HTML/secrets + `tsc --noEmit` over `src/ui/js/*.js` + duplicate globals + CSS `var(--*)` integrity + DOM `#id` ratchet + Sango architecture rules + `cargo clippy` + Rust tests & `proptest`), `api` (linguistic/monolingual/Flex SSoT/Arena Mon–Sun clamp/YT/media/tunnel), `perf` (latency SLAs + gzip wire budgets + 6× dict burst), `sandbox` (ephemeral `./kiku --port 0 --data-dir <tmp> --sandbox` write-path E2E: vocab CRUD, `.bak` corruption self-healing, multi-account isolation, `/api/compare`, cards, DMs `?if_ver`, telemetry), `ui` (live Chrome E2E flows & zero 4xx/5xx/exceptions), `arena3d` (WebGL2 FPS, Mt. Fuji, week scrubber, comet hover, off-tab GPU suspension), `responsive` (1440/768/390 + dark/washi), `visual` (deterministic pixel-diff goldens + HTML dashboard at `data/verify/report.html`), and `ux` (Tier 9 aesthetic, Liquid Glass zero-blue, sibling parity, mobile/desktop overlap, Japanese Brain Shift+Hover, and Golden Oracle formatting ratchets). Use `--quick` or `--tier=ux --tunnel=off` during iteration, `--update-goldens` after intentional design changes, and **always add a new regression check in the relevant `scripts/verify/suites/*.mjs` for every new feature or bug fix!**
  - **Runtime Observability:** Frontend JS error beacon (`window.onerror`/`unhandledrejection` → `POST /api/telemetry/error`) + `GET /api/debug/telemetry` (deduped client error ring buffer + per-route p50/p95 latency stats).
  - CI is deferred until the Rust tests have dictionary fixtures. Run verification locally.
  - `node scripts/sango-cli.mjs check` — fast (~12s) smoke check (lint + local/tunnel health + chrome drift + Arena ticker).
  - `node scripts/sango-cli.mjs shot <view> --theme dark,washi` — targeted headless Chrome screenshots.
- **Shipping standard:** Every new feature or bug fix must pass `node scripts/sango-cli.mjs verify` (all 9 tiers green) AND have its visual evidence inspected via `read_file` before declaring done.

## 2. Architecture & Hard Invariants
- **Pure-Rust single-binary backend + modular UI:**
  - Frontend partials live in `src/ui/` (`manifest.txt`, `css/*`, `body.html`, `js/*`) and are concatenated into the embedded release binary by `build.rs`.
  - **Never** embed a literal `</script>` string or top-level ES `import`/`export` in `src/ui/js/*.js` (enforced by `sango-cli.mjs lint` and `cargo test`).
  - Static binary assets embedded via `include_bytes!` in `src/server/mod.rs` (such as `assets/oni_mask.bin` and `assets/moon_lro.jpg`) require a Rust rebuild (`sango-cli.mjs deploy`) and `./kiku` restart to take effect — `SANGO_DEV_UI=1` only hot-reloads `src/ui/*`.
  - Note: `src/ui/js/08c_arena3d.js` dynamically loads Three.js r170 via `import('/vendor/three.module.min.js')`.
- **Public GitHub repo (`n8mirai/kikutoyomu`):** NEVER commit API keys, tokens, or `data/secrets.json` (gitignored).
- **Windows GNU compatibility:** Keep pure-Rust deps (`vibrato` without default features, `ruzstd`, no C build scripts) if modifying `Cargo.toml`.
- **Terse Chrome Law (enforced by `static_analysis.mjs` & `04_ui_flows.mjs`):**
  - Always-visible UI chrome (headers, tabs, buttons, badges, status lines, diagnostic cards, empty states) must be **telegraphic**: state + verb, zero tutorial sentences, never explain what an adjacent button already says (`"Click X to Y"`, `"Try ..."`).
  - Put nuance/explanations strictly in progressive disclosure (`title=""` tooltips, `<details>`, modals, CLI `help`) or domain content (dictionary glosses, subtitles, cards). Explicit chrome exceptions require `data-verbose-ok`.
- **Universal Liquid Glass & Sibling-Parity Law (enforced by Tier 9 `09_ux_aesthetic.mjs`):**
  - **Zero flat blue** (`#3B82F6` / `#4C8DF6`) in chrome, active pills, borders, or highlights under `sumi` + `data-glass="on"`. Maintain full parity across **Sumi + Liquid Glass**, **Washi Paper**, **`data-glass="off"`**, and **Sharp / Rounded** (`data-corners="rounded"`).
  - **Open page space & sibling reuse:** Avoid gratuitous outer container boxes. Before inventing a new card, pill, toggle, or highlight, match the vetted sibling primitive already in Sango (e.g., use the `.sango-tok.has-pill` box model — positive `padding`/`margin` with `left: 0; right: 0` on `::before` — so highlights never bleed over adjacent glyphs; keep parallel top controls on the exact same `36px` baseline for `0px` mode-pill drift).
- **60/120fps Compositor & Mobile Scroll Discipline:**
  - Never animate `filter: blur(...)` over live `<video>` or per-token subtitle spans during scroll/zoom; stick to GPU-composited `opacity` + `translate3d` + `scale` with cached DOM refs.
  - Never leave `scroll-behavior: smooth` on JS-driven scroll containers, and never trap mobile views in `overflow: hidden` without real native vertical scrolling (`overflow-y: auto; -webkit-overflow-scrolling: touch; touch-action: pan-y`).
- **Japanese Brain, Golden Oracle & Parser Layering:**
  - Every Japanese reading surface uses interactive tokenization (`Shift+Hover` `#dict-pop`). When promoting grammar/function tokens to known words, use `surface` (never Sudachi homophone lemmas like `と→外` or `いる→入る`) for particles/auxiliaries/`非自立` verbs.
  - Keep `src/morph.rs` focused on lexical word tokenization; represent multi-word grammar constructions via non-destructive Layer 2 overlays (`src/grammar.rs`), not greedy Layer 1 merges.
  - All Golden Oracle explanations follow [`docs/GOLDEN_ORACLE_FORMAT.md`](./docs/GOLDEN_ORACLE_FORMAT.md) (`SANGO_ORACLE_FORMAT_V1`: `«spoken voice»`, `[[target]]`, `「日本語」`, `**bold**`, `*italic*`, `→`, `vs`, `||`) and separate Forward Explanation from Spoken Voice sub-beats cleanly.

## 3. Arena 3D (`/profile` → `[data-prof-fold="arena"]`) — Locked Production State
Primary files: `src/ui/js/08c_arena3d.js` (~5.6k LOC), `src/ui/css/05_arena.css` (~590 LOC), `src/ui/body.html`, `assets/oni_mask.bin`, `assets/moon_lro.jpg`.

- **Locked Look-Dev Settings (`arenaDev` in `08c_arena3d.js`):**
  - `auraIntensity: 0.65` (also reflected in `05_arena.css` `--aura-int` fallbacks and `pillarFxUniforms.uAuraInt`)
  - Oni Mask material & stance: `Metalness: 0.92`, `Roughness: 0.33`, `Clearcoat Shine: 0.55` (`clearcoatRoughness = 0.28 - 0.14 * coat`), `Env Reflection: 0.20`, `Downward Tilt: 11°` (`root.rotation.x`, zero mesh sway), `Eye Glow: 1.50`, PFP fit scale `root.scale.set(1.13, 0.90, 1.0)`.
  - **Locked Mt. Fuji Horizon (`LOCKED_FUJI_COMPOSITION` in `08c_arena3d.js`):** `fujiVisible: true`, `fujiScale: 1.79`, `fujiPosX: -60.0`, `fujiPosY: -30.0`, `fujiPosZ: -143.0`, `fujiSnowLine: 0.69`, `fujiHaze: 1.00`, `fujiSkyBlend: 1.00`, `fujiRelief: 1.50` — left-aligned unified PBR opaque cone + grounded apron skirt (true uniform scale, zero off-axis FOV skew), with saveable Look-Dev persistence (`localStorage` + `userPrefs.arena_dev`), exposed via `window.SangoWorldEngine`.
  - **Look-Dev Lab panel (`#b-dev-lab` -> `#arena-dev-panel`):** visible **strictly for Nathan profile (`default`)**; `window.__setArenaDev(...)` also remains available for headless QA.
  - **Monday–Sunday Week Scrubber & Connected Comet:** `#arena-week-nav` (`< mm/dd - mm/dd >`), continuous multi-week connected comet trails with hover-anywhere line & pivot tooltips (`#arena-graph-tip`), clamped at earliest recorded week (`min_offset` / `can_prev: false`).
- **3D Oni Mask Pipeline (`S+` rank only):**
  - Binary mesh: `assets/oni_mask.bin` (mirrored to `assets/poker/oni_mask.bin`, fetched as `/assets/oni_mask.bin?v=7`), compact `ONI2` format (`34,148` verts / `68,432` tris, ~801 KB).
  - Source generator: [`tools/oni_sculpt.rs`](./tools/oni_sculpt.rs) (standalone analytical SDF + Surface Nets sculptor; compile with `rustc -O tools/oni_sculpt.rs -o target/oni_sculpt_bin && ./target/oni_sculpt_bin`, outputs to `target/oni_sculpt/`).
  - Rendering gotchas already solved:
    - Uses a procedural **HDR Studio Softbox `PMREMGenerator`** environment map (deep darkroom walls + HDR light panels > `1.0`, `toneMapped: false`) bound explicitly to `scene.environment` and `maskMat.envMap`.
    - Never set `maskMat.needsUpdate = true` on uniform updates; keep `clearcoat >= 0.001` so `USE_CLEARCOAT` stays compiled without dropping lights.
    - Perforated steel honeycomb eye mesh has `generateMipmaps = false` (`LinearFilter`) so mipmapping never averages the holes into opaque grey; crimson predator eyes use `toneMapped: false` behind the mesh so ACES tone mapping never turns red into pastel pink.
- **Celestial & Pillar System:**
  - Authentic NASA Goddard Full Moon (`assets/moon_lro.jpg`, `moonR = 0.032`, continuous atmospheric halo, zero black outline).
  - **Blood Moon** (night) & **Total Solar Eclipse** (day) activate **strictly when at least one player holds `S+`**, with seamless 24h dawn/dusk transitions (`05:30–06:00`, `19:00–19:30`) and Oni-lit Vexillum banner palettes (`oni_blood` / `oni_eclipse`).
  - **Non-uniform shaft normal gotcha (`applyCinematicMarbleLookDev`):** Classical fluted shafts are scaled `(r, 15.0, r)`, so `vPillarWNorm` MUST use the inverse-transpose (`objectNormal / mScale2`), NOT `mat3(modelMatrix) * objectNormal` — otherwise `pN.y` inflates `15×` below the `t = 0.91` flute-arch ridge and breaks both lighting and the `A`/`A+` blue dielectric wave!
  - Rank visuals: `B` climbing ivy vines; `A`/`A+` silver pillars with slower depth-5 fractal Tesla bolts (`frustumCulled = false`) + full-shaft blue dielectric pulse wave; `S` imperial gold pillar + wide unmasked `NormalBlending` halo ring right below capital; `S+` full-height crimson/hiragana Chinese pillar with 3-strand braided gold coil, golden lotus crown, and 3D Oni mask.
  - Bottom Vexillum banners: 60/120fps JS momentum drag scrubber (`arenaTicker`); `larp_count` Circus mode uses symmetrical centered hanging triangles.
  - Diminishing-return altitude sky graph with full-height `S+` top band (`bandTopY = 1.0`), superscript `1–100` rank exponents, and small pillar-contained rank particles.

## 4. Other Active Subsystems
- **Unified Japanese Media DB (`src/media_db.rs`, `src/kitsunekko.rs`, `src/library.rs`, `src/ui/js/03_anime_media.js`):** Zero-key unified resolver supporting `anime`, `live_action` (TVMaze + Wikipedia JP), `movie` / `anime_movie` (IMDb Suggestion API + MetaHub logos/banners + Wikipedia JP) with strict distinctive-token title matching (`strict_title_match`). `PUT /api/anime/{id}/meta` edits metadata/category or re-fetches from the unified DB. Homepage supports `All | Anime | Live Action | Movies` filtering and dedicated shelves.
- **CPU-Core Engine & Live CLI (`src/seeder.rs`, `src/pipeline.rs`, `src/server/pipeline_runner.rs`, `src/ui/js/04_nav_routing_seeder.js`):** Split-pane Engine workbench with square CPU cores on the left (top-left media tag `ANIME`/`LIVE`/`MOVIE` — no `C##` labels, no 4-core split on click; click `+` square for Import/Upload modal) and live CLI terminal + metadata editor + ignore-warnings controls on the right.
- **Single Source of Truth Known-Word Engine (`src/knowledge.rs` → `KnownWordEngine`, `src/vocab.rs`):** One unified engine (`LIKELY_KNOWN_THRESHOLD = 0.66`, `canonical_known_space`, `compare_known_spaces`, `is_purple_likely`, `larp_probability`) drives Purple Highlighting, Sus/Bluff/LARP Poker cards, AND Flex words. Marking tokens updates Flex in-place via `syncCompareFlexWordInPlace` without wiping `#cmp-shell` or re-fetching `/api/compare`.
- **Card Artifacts (`src/ui/js/07_cards_compare.js`, `src/ui/css/02_subtitles_dict.css`):** Pure-CSS zoom-and-fade (`.ca-art-bleed` + `.ca-art-top`) from untouched 960×540 screenshots (AI/FLUX outpaint worker completely removed).
- **Japanese Parser & Dictionary (`src/morph.rs`, `src/dict.rs`, `src/deinflect.rs`, `src/ext_dict.rs`):** Vibrato/Sudachi tokenization, Yomitan deinflection, JMdict/JMnedict/monolingual/pitch accent lookups.
- **ImmersionTube (`src/youtube.rs`, `src/server/routes_yt.rs`, `src/ui/js/05_youtube_ai.js`):** Cached curation pool (`data/yt_curation_pool.json`), zero-Chrome HLS proxy (`/api/yt/hls/:id/master.m3u8`).
- **Social / DMs / Anki / Poker (`src/server/routes_cards_social.rs`, `src/ui/js/08_anki_social_dms.js`):** Multi-account isolation, notifications, Anki card mining, live DMs, and mini-games.
- **Sango Forge Multi-Provider Swarm (`src/server/routes_forge.rs`, `scripts/forge-spawn.mjs`, `src/ui/js/features/engine_forge.js`):** When asked to spawn **Codex / ChatGPT** (or Antigravity) workers from inside any sandboxed Antigravity/Gemini or Codex session, run the zero-network local spawner: `node scripts/forge-spawn.mjs --provider gpt --model gpt-6.3-astra --effort medium --name <worker-name> --prompt "<task>"` (add `--worktree` for isolated branch edits). It writes to `data/forge_spawn_queue/` which `./kiku` executes natively without localhost HTTP or sandbox proxy blocks, and returns JSON confirmation while lighting up live OpenAI-logo cubicles in the Forge Swarm tab. Never use `curl http://127.0.0.1:41937/...` from a sandboxed shell and never reply that ChatGPT/Codex agents cannot be spawned.
