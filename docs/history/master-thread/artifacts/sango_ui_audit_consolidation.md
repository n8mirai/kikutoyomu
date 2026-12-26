# Sango — Complete Platform UI Audit & Consolidation Blueprint

**Live Figma Board:** [Sango — Complete Platform UI Audit & Consolidation Board](https://www.figma.com/design/hqMx6p2ZcWOeaHseIvxBQW)  
**Scope:** 100% of `src/ui/css/01_tokens_glass.css`–`09_sangos.css`, `src/ui/body.html`, and all 23 JS renderers.

> [!NOTE]
> **Figma Starter MCP Limit Reached Right After Frame 09:** All **10 core frames** (`00 · Scorecard` + `01 · Foundations` through `09 · Chrome, Dock, Popovers & 3D HUD` = **150 visual 1:1 UI specimens** + **36 Figma Variables**) were successfully built on the Figma board before hitting the Figma Starter plan's MCP tool call cap on `10 · Scrutiny Hitlist` and screenshot capture. Everything in **CAT 10** (Washi Split-Brain, Cascade Wars, 14 Dead CSS/DOM Blocks, and the 5-Wave `/sweep` Roadmap) is captured in full below.

---

## Executive Consolidation Scorecard

| Category | Audit IDs | Current State in Code | Target Unified System |
|---|---|---|---|
| **01 · Foundations** | `FND-01..10` | 6 themes, 14 radii (`0–999px`), 11 hover scales (`1.03–1.18`), 4 corner-mode attrs | 4 radii (`0/8/14/22` + `999`), 2 hover scales (`1.04` / `1.08`), 1 `:root[data-corners]` |
| **02 · Circles & Orbs** | `CIR-01..28` | **28 variants**, 12 diameters (`12–62px`), `.sango-orb` unused in 80% of app | **4 canonical `.sg-orb` sizes** (`24 / 30 / 34 / 44px` + `62px` stage play) |
| **03 · Bars & Sliders** | `BAR-01..16` | **16 variants**, 6 progress heights (`2–8px`), 3 slider accents, 2 continuum bars | **3 canonical primitives** (`.sg-rail 3px`, `.sg-scrub 4px`, `.sg-continuum 36px`) |
| **04 · Segmented Pills** | `SEG-01..16` | **16 switchers**, 7 track heights (`26–46px`), 5 conflicting active styles | **1 unified `.sg-seg`** (`SM 30px`, `MD 34px`, `LG 42px`, always `r:999px`) |
| **05 · Buttons & Toggles** | `BTN-01..16` | `.btn-pill` has `r:10px`!, 5 Back buttons, 12 Close-X buttons, raw checkboxes | **4 canonical primitives** (`.sg-btn`, `.sg-pill`, `.sg-switch`, `.sg-check`) |
| **06 · Inputs & Selects** | `INP-01..12` | 8 heights (`24–44px`), broken Washi `#pop input` & white select chevron | **2 canonical heights** (`SM 32px` rail/filter, `MD 38px` search/composer) |
| **07 · Badges & Tokens** | `BDG-01..16` | **4 unread reds**, 2 freq-star renderers, green `.sango-tok` T1 drift | 1 unread red (`#F43F5E`), 1 star renderer, unified Ocean Blue T1 |
| **08 · Cards & Surfaces** | `CRD-01..16` | Open-canvas `.ad-cinema`/`.prof-orbital-hero` vs boxed `.set-glass-card`/`.cs-editor` | Open-Canvas Hairlines for workspaces · Glass ONLY for floating chrome & media |
| **09 · Chrome & HUD** | `CHR-01..16` | Clean Sangoland dock/chrome vs off-center IDE fixed bars & beige popovers | 1 `.sg-modal` (`r:22`), 1 `.sg-pop` (`r:18`), 1 toast, Sangoland-aware IDE bars |

---

## CAT 10 · Scrutiny Hitlist (`ISS-01..12`)

### A. Washi Split-Brain & Light Mode Bugs

- **`ISS-01` — Warm Beige vs Cool Porcelain Clash** (`01_tokens_glass.css:105`, `04_player_responsive.css:2820` vs `3882`):
  - `04:2820` paints `.set-glass-card`, `.set-acct-banner`, `#dict-pop`, `#dock`, `#party-pop`, `#dm-share-pop`, `.btn-pill`, `.btn-sub`, `.set-tabs`, `.sw`, and `.sub-ep-card` with **warm beige paper (`rgba(246,241,232,.78)` + `#1C1917` stone ink)** using `!important`, directly clashing with **cool porcelain (`#F4F6FA` / `#FFFFFF` / `#0F172A`)**.
- **`ISS-02` — Broken Light-Mode Contrast & Missing Overrides**:
  - `::-webkit-scrollbar-thumb` (`01:399`): white `.16`, invisible on Washi.
  - `::selection` (`01:414`): `#0F172A` text on `#4E2F72` dark purple (unreadable).
  - `#sub-gear-pop` (`04:2584`) & `#pop input` / `.modal input` (`04:2792`): dark glass forced with zero Washi override.
  - `.yt-sort-sel` (`04:2736`): hardcoded white SVG chevron invisible on Washi light pill.
  - `dsRenderStarsHtml()` (`dict_studio.js:118`) & `#cs-count` (`body.html:1623`): hardcoded inline `rgba(255,255,255,.22/.72)` invisible in Washi.
  - `.shelf-edge` (`01:859`): dark `rgba(5,6,12,.94)` vignette over light Washi shelves.
- **`ISS-03` — Engine, Atlas & Arena Look-Dev Pitch Black in Washi** (`03_dock_yt_apps.css:2706-3708`):
  - Forge (`08_engine_forge.css`) has full Washi parity, while Engine Seeder, CPU Die Grid, Atlas, and `#arena-dev-panel` have zero Washi rules.
- **`ISS-04` — Washi Waterfall Double-Highlight Collision** (`04_player_responsive.css:4118-4131` vs `3616-3699`):
  - Late Washi rules paint `background` directly onto `.tok.st-unknown` / `.tok.st-learning` after the base-only `::before` highlight system, wrapping furigana in double boxes and turning `.tok.priority` blue instead of purple.

### B. Cascade Wars, Duplicates & Broken Selectors

- **`ISS-05` — 4 Competing Corner-Mode Attributes + Incomplete `data-glass="off"`**:
  - `04` checks `[data-corners="rounded"]`, `07` checks `[data-corners="sharp"]`, `06` checks `[data-edges="rounded"]`, and `02` checks `body.ui-sharp`.
  - Meanwhile Sangoland floating Settings, tile chrome pill, drag chip, snap bar, menus, tooltips, toast, and resize veil ignore `data-glass="off"`.
- **`ISS-06` — Silent `!important` Wars & Duplicate Rules**:
  - `.cs-def-pos-tag.mono` defined twice in `02_subtitles_dict.css` (L995 amber silently overwritten by L3352 violet).
  - `.yt-card` & `.yt-card-title` (`03:718,760`) silently overwritten by `03:1719-1721` (`r:20->16`, `14px/700->13px/500`).
  - `.cw-fbtn.on.tube` / `.anime` (`01:1006`) clobbered to white glass by `04:2757 !important`.
  - `#arena-week-nav` (`05:562`) ID selector defeats hover and Washi rules.
  - `.sango-tok.hl-t1::before` (`02:1177`) paints **green** `#22C55E` instead of Ocean Blue `#0EA5E9`.
  - `#books-rail-toggle-btn` (`09:3920`) forced to `30×30px r:9px` square right next to `32×32px r:999px` circular siblings; Grammar rail hover actions (`.dg-spine-acts .cs-ic-btn`) stay `r:9px` square while Words rail is `r:999px` circle.
- **`ISS-07` — Broken Selectors & Layout Leaks**:
  - `.card-play-fab` (`01:975`) sets `bottom:10px; right:10px` without clearing base `left:50%; top:48%; transform:translate(-50%,-50%)`.
  - `.local-skip-btn` (`04:2175`) typo never matches `#local-skip-btn.skip-pill`.
  - `#engine-ide-strip` (`left:84px`) and `#forge-cmd-dock` (`left:calc(50% + 34px)`) hardcode Classic Rail `68px` offsets and float off-center inside Sangoland tiles.
  - `#dict-pop` ignore button beside fused continuum (`02:5408`) is a `38×36px` oval instead of `36×36px` circle.
- **`ISS-08` — Misplaced CSS Module Ownership**:
  - Engine/Seeder, Atlas, and Arena Look-Dev Lab live inside `03_dock_yt_apps.css:2706-3708` instead of `08_engine_forge.css` and `05_arena.css`.
  - `09_sangos.css` (5,401 lines) bundles OS Chrome + Profile Seed 3 + Dict rail toggle + Series Detail Cinema.

### C. Dead / Orphaned CSS & DOM Ready to Delete (14 Blocks)

1. `#prof-hero` (`body.html:1985`, `01:1272-1445`) — unconditionally hidden by `profile_notifs.js:1482`, replaced by `.prof-orbital-hero`.
2. `.ad-hero`, `.ad-stats`, `.ad-stat`, `.ad-ep-box`, `.ad-right-acts` (`01:1919-2014`, `04:2575-2577`) — replaced by open-canvas `.ad-cinema` (`09:5057`).
3. `.fs-hud-acts` + 10 `.fs-btn` buttons (`body.html:957-968,1752-1769`, `04:1312`) — permanently `display:none!important`.
4. `#fs-style-pop` (`body.html:2224-2240`, `04:1340-1356`) — legacy purple duplicate of `#sub-gear-pop`.
5. `.sub-ep-rail` / `.sub-ep-card` (`04:949-1046`) & `.yt-next-drawer` (`04:246-247`) — superseded by `#anime-side-rail` & `#sub-ep-pop`.
6. `#sangos-empty-desktop` (`sangos_desk.js:3414`, `09:1863-1904`) — forced `display:none!important` by Law A.
7. `#idle-veil` (`01:320`) & `#syn-anchor` (`04:1592`) — permanently `display:none!important`.
8. `.anki-rev-stage` / `.anki-rev-dock` (`09:198-199`) — non-existent selectors (actual classes: `.s2a-review-stage`, `.s2a-dock`).
9. `.ad-ep-prog-fill` (`04:2808`) — non-existent selector.
10. `#v-compare` & `#v-history` empty sections (`body.html:1658,1678`).
11. `#engine-atlas-l2` / `.ea-l2-*` (`03:3625-3672`) — permanently hidden (`l2Wrap.hidden = true`).
12. `.cpu-core.is-split` (`03:3192-3247`) — no longer emitted by `renderEngineCoreGrid()`.
13. ~80 lines of overwritten Arena banner/plaque rules (`05:52-79,406-429`).
14. Unused `buildDictContinuumBarHtml()` (`dict_studio.js:2294`) & `.dg-textbook-chapters` (`07:797-884`).

---

## Recommended 5-Wave `/sweep` Consolidation Plan

1. **Wave 1 · Circles, Orbs & Unread Red** — Introduce canonical `.sg-orb` (`xs:24`, `sm:30`, `md:34`, `lg:44`, `xl:62`, `hover:scale(1.08)`), fix `#books-rail-toggle-btn` & `.dg-spine-acts` square impostors, fix `.card-play-fab` positioning, unify all 4 unread reds to `#F43F5E`.
2. **Wave 2 · Bars, Sliders & Continuum** — Unify all progress bars into `.sg-rail` (`3px` pill) & `.sg-scrub` (`4px -> 6px`), unify native range sliders to 1 accent & thumb, unify Word + Grammar `.sg-continuum` (`36px` glass blur + `36×36` circular ignore orb).
3. **Wave 3 · Segmented Switchers, Buttons & Inputs** — Collapse all 15 segmented switchers into `.sg-seg` (`sm:30`, `md:34`, `lg:42`, `r:999`), fix `.btn-pill` radius (`r:999` vs `.sg-btn` `r:10`), unify 5 Back buttons & 12 Close-X buttons, lock inputs to `32px` / `38px`.
4. **Wave 4 · Washi Porcelain Unification & Open-Canvas Stragglers** — Purge warm beige `#F6F1E8/#1C1917`, fix scrollbars/selection/select-chevron/stars/T1-green/Washi-waterfall-double-bg, unbox `.set-glass-card` & `.cs-editor`.
5. **Wave 5 · Dead CSS/DOM Purge & Permanent Lint Ratchet** — Delete all 14 dead blocks, unify `:root[data-corners]`, fix Sangoland IDE offsets, and ratchet canonical token rules into `scripts/sango-cli.mjs lint` so drift can never silently recur.
