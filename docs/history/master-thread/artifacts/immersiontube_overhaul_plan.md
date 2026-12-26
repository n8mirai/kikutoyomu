# ImmersionTube Overhaul Blueprint

Synthesized from our design interview — built around **Discovery & Curation Richness first**, delivered through an **Apple TV / YouTube-grade Liquid Glass Browse UX**.

---

## 1. Native-First Richness & Curation Engine (`src/youtube.rs`, `src/server.rs`)

### Expanded Curated Native Roster + Separate Learner Shelf
- **Native Japanese Richness Roster (~45–55 verified channels)** spanning all 6 pillars:
  1. **Essays, Science, History & Linguistics** (e.g., ゆる言語学ラジオ, コテンラジオ, QuizKnock, 中田敦彦, サイエンス系, 地理・歴史解説)
  2. **Daily Vlogs, Street & Japan Travel** (cinematic Tokyo/Kyoto vlogs, solo living, local food & street walks)
  3. **Podcasts, Casual Talk & Comedy/Variety** (雑談ラジオ, 対談, コント/漫才, native variety)
  4. **Gaming Commentary & Story Let's Plays** (narration-rich RPG/indie/Nintendo 実況)
  5. **Tech, Film/Anime Analysis & Craft** (cinema/anime essays, design/gadgets, cooking)
  6. **News, Documentaries & Current Affairs** (ANN/NHK/investigative features, society & economics)
- **Dedicated Separate Learner Shelf (`learner`):** Beginner/comprehensible-input channels (YUYU, あかね的日本語教室, Bite Size Japanese, Speak Japanese Naturally, けんさんおかえり, etc.) are cleanly isolated into their own shelf & category — never diluting the native-first Home spotlight or genre rails.

### Strict Immersion Quality Gates
- **Hard Exclusions (main feed):**
  - Shorts & ultra-short clips (`< 120s`)
  - Music videos, MV/PV, BGM, lo-fi, ambient/ASMR-no-speech, livestream waiting rooms
  - Low-effort clickbait / spam patterns & blocked channels
- **Richness Scoring Signals:**
  - **Caption Quality Boost:** Strong boost for human-written manual Japanese subtitles (`手動 CC`); quality auto-captioned native videos remain eligible with an explicit `Auto CC` vs `手動 CC` indicator.
  - **Spoken Dialogue Density:** Prioritize narration/dialogue-rich videos (from cached transcript/fingerprint word-per-minute & cue coverage).
  - **Optimal Immersion Length:** Favor substantive videos (`6–40m`) over noisy 2-minute clips or 6-hour unedited VODs (while still permitting long podcasts/documentaries).

---

## 2. Active Multi-Signal Taste Engine (`src/models.rs`, `src/youtube.rs`, `src/server.rs`)

### Implicit Taste Profile (Per Account)
Automatically tracks and weights:
- **Watch Completion Depth:** Videos watched `>= 40%` (or `>= 4m`) boost that creator, genre, and title keywords; early bounces (`< 30s`) gently cool them down.
- **Mined Card & Priority Word Affinity:** Channels/topics where you actively mine cards or encounter priority words get boosted.
- **YouTube OAuth Subscriptions & Liked Taste Graph:** Pulls fresh uploads + InnerTube `/next` adjacent Japanese creators from subscribed/liked creators (with native-JP verification).
- **Lightweight Steering Feedback:**
  - Quick hover actions on every card: **More like this** (boosts channel/topic tags), **Not interested** (dismisses video & cools topic), **Block channel**, and **Save to Watch Later**.
  - Editable custom topic pills & favorite genre pins right in the browse bar.

---

## 3. Channel Comprehension Fingerprints (`src/youtube.rs`, `src/server.rs`)

- Background/on-demand profiler builds a **Comprehension Fingerprint** per curated & subscribed channel by sampling its recent Japanese captions through Sudachi against your personal vocabulary store (reusing Sango's 9-level comprehension scale: `Effortless` → `Opaque` + known `%` + Manual CC rate + average WPM).
- Browse cards immediately display the channel's real comprehension level for your account, and automatically upgrade to **exact per-video `%`** once a video's transcript is opened or cached.
- Powers the **`Sweet Spot (i+1)`** editorial shelf (highlighting native videos right in your ~78–93% comprehension zone).

---

## 4. Hybrid Apple TV Home + YouTube Grid Liquid Glass UX (`src/ui.html`)

### Home (`For You`) — Cinematic Editorial View
1. **Sticky Liquid Glass Command Bar:** Unified Search / Paste URL bar + Google Account / Sync status + lightweight Taste Refresh & Filter controls.
2. **Compact Liquid Glass Hero Spotlight:** Full-bleed 16:9 high-res artwork with translucent frosted Liquid Glass overlay card — shows your #1 personalized native pick with comprehension badge, CC badge, creator avatar, and instant `▶ Watch`, `+ Watch Later`, and `Next Pick →` controls.
3. **Featured & Subscribed Creators Rail:** Horizontal circular avatar rail (Subscribed + top native creators matching your Taste) with subtle comprehension ring/pill — click any creator to open their **Creator Spotlight**.
4. **Curated Horizontal Shelves:**
   - **Continue Watching** (with Liquid Glass resume progress bars)
   - **Picked For Your Taste** (multi-signal personalized native mix)
   - **Sweet Spot (`i+1`)** (native videos tuned to your comprehension zone)
   - **Fresh from Subscriptions** (when OAuth / Sango subs exist)
   - **Genre Spotlight Rails** (Essays & Linguistics, Daily Vlogs & Street, Podcasts & Comedy, Gaming, Tech/Film/Craft, Documentaries)
   - **Comprehensible Input (Learner Shelf)** — neatly separated at the bottom.

### Filtered Grid Views & Rich Creator Spotlight Pages
- Clicking any **Category Pill**, **Custom Topic**, **Watch Later**, or **Search** transitions smoothly into a crisp **YouTube-grade infinite 16:9 Liquid Glass grid**.
- Clicking any **Creator** opens a **Liquid Glass Creator Spotlight Page**: blurred banner + circular avatar, channel comprehension odometer, Manual CC rate, Subscribe / Block controls, and `Latest` / `Popular` / `Best For Your Level` video tabs.

### Clean Apple TV-Style Cards + Hover Reveal
- **At rest:** Clean 16:9 thumbnail (`maxresdefault` / `hqdefault` fallback), duration pill, subtle comprehension badge, creator avatar, title, and metadata.
- **On hover:** Smooth Liquid Glass lift & specular rim, floating circular quick-action orbs (**Watch Later**, **Share to DM**, **More Like This**, **Hide / Block**), caption-quality pill (`手動 CC` / `Auto CC`), and storyboard/preview polish.

---

## 5. Player Handoff Polish (`#v-yt-play`)
- Keep the existing ImmersionTube player intact.
- Report real watch-progress & completion milestones back to the Taste Engine (powers `Continue Watching` + implicit Taste learning).
- Upgrade the player's **Up Next / Related rail** (`#yt-side-rail`) to apply the same strict quality gates, CC badges, and comprehension scoring.

---

## Implementation Phases
1. **Backend Engine & Data (`src/models.rs`, `src/youtube.rs`, `src/server.rs`):** Expanded curated native roster + separate learner roster, strict quality gates, Taste Profile persistence & feedback endpoints, channel comprehension fingerprint cache, structured `/api/yt/home` shelves + enriched `/api/yt/channel/:id` + `/api/yt/related` endpoints.
2. **Visual Browse & Creator Spotlight UI (`src/ui.html`):** Liquid Glass Hero Spotlight, Creators avatar rail, horizontal Apple TV shelves, clean hover-reveal cards with quick-action orbs, Creator Spotlight view, and seamless transition to filtered YouTube grid.
3. **Player Handoff & Verification (`src/ui.html`):** Wire watch-completion Taste pings & upgraded Up-Next rail, run `node --check` + `cargo test --release` + `cargo build --release`, restart `./kiku`, and verify live.
