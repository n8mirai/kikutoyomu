---
name: verify-sango
description: 7-Tier Automated Verification Suite for Sango ("Verification Over Generation"). Run before shipping every new feature or bug fix to prove zero regressions across static hygiene, Rust tests, API/linguistic truth, latency/gzip budgets, E2E UI flows, 3D WebGL Arena FPS, multi-viewport layout, and pixel-diff visual goldens.
---

# Verify Sango (7-Tier Shipping Gate)

Never rely solely on `cargo build` or `HTTP 200` checks. Every new feature or fix in Sango ships through the modular 7-tier verification suite under `scripts/verify/`.

## Commands

```bash
# Full 7-tier shipping gauntlet (static + Rust tests + API + perf + UI + Arena3D + responsive + visual + HTML report)
node scripts/sango-cli.mjs verify

# Fast inner-loop check (~25s, skips Cargo & visual diff)
node scripts/sango-cli.mjs verify --quick

# Targeted tiers (comma-separated: static,api,perf,ui,arena3d,responsive,visual)
node scripts/sango-cli.mjs verify --tier=api,perf
node scripts/sango-cli.mjs verify --tier=arena3d,visual

# Refresh visual golden baselines after an intentional design change
node scripts/sango-cli.mjs verify --tier=visual --update-goldens
```

## The 7 Tiers (`scripts/verify/suites/`)

1. **`01_static.mjs` (`static`):** `manifest.txt` <-> disk sync, JS syntax (`node --check`) across `src/ui/js/*` and `scripts/**`, zero `</script>` / top-level ES imports, balanced CSS braces, unique `body.html` IDs, secret-leak & `.gitignore` audit, required 3D binary assets, and `cargo test --release` (55+ unit tests).
2. **`02_api_contracts.mjs` (`api`):** Local + Cloudflare tunnel HTTP 200, gzip encoding on static/heavy payloads, Japanese tokenizer & deinflection truth, monolingual **never-claims-100%-when-token-unknown** mathematical invariant, Known-Word SSoT & Flex zero-ignored-particles guarantee, non-owner Anki proxy `403` security boundary, Arena Monday–Sunday week continuity & earliest-history clamp, media/subtitles/corpus contracts, ImmersionTube zero-duplicate & orthogonal creators, Engine/DMs (`?if_ver`)/Cards contracts.
3. **`03_perf_budgets.mjs` (`perf`):** Hard p50 latency & compressed wire-size SLAs across 16 endpoints + `6×` concurrent dictionary burst (`RwLock` check), plus rolling regression tracking in `data/verify/perf_history.json`.
4. **`04_ui_flows.mjs` (`ui`):** Live Metal-accelerated Chrome E2E flows: boot SLA, 0px persistent chrome drift, Nathan-only Look-Dev icon access control, paginated Profile Words tab, Anime unified media filters, Subtitle Player + Dictionary Lookup + aligned Nested Monolingual Lookup with full buttons, ImmersionTube header spacing, Engine CPU-core invariants (media tags, no `C##`, no 4-core split), Cards/DMs overflow, and **zero JS exceptions or local HTTP 4xx/5xx failures**.
5. **`05_arena3d.mjs` (`arena3d`):** WebGL2 init, `window.SangoWorldEngine`, locked opaque Mt. Fuji composition, GPU optimization flags (event-driven shadows, half-res clouds, cached `FramebufferTexture` backdrop), live Metal FPS budget (`<= 25ms` median frame), ToD & S+ Oni Eclipse/Blood Moon transitions, off-tab GPU suspension & resume, Mon–Sun week scrubber & earliest-history clamp, comet line & pivot hover tooltip, and NASDAQ ticker drag/tap/hover/Circus mode.
6. **`06_responsive.mjs` (`responsive`):** Multi-viewport (`1440×900`, `768×1024`, `390×844`) & dual-theme (`dark`, `washi`) overflow, pane visibility, and mobile bottom-nav invariants.
7. **`07_visual.mjs` (`visual`):** Deterministic golden screenshots across Arena (Day/Sunset/Night), Anime, Profile (Dark/Washi), DMs, and Mobile with pure-JS perceptual pixel diffing, diff heatmaps (`data/verify/diffs/`), and self-contained HTML dashboard (`data/verify/report.html`).

## Extending the Suite (Mandatory for Every New Feature)

Whenever you add a new feature or fix a bug:
1. Add a Rust unit test if it touches backend logic (`src/**/*.rs`).
2. Add a live contract or E2E assertion in the matching `scripts/verify/suites/0*.mjs` file so that feature can never silently regress.
3. If the feature changes layout/visuals intentionally, run `node scripts/sango-cli.mjs verify --tier=visual --update-goldens` and inspect the new screenshots via `read_file`.
