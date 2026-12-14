# Sango (珊瑚) · Kiku to Yomu (聴く・読む)

Sango is a Japanese immersion desk with interactive subtitles, vocabulary tracking, card mining and a 3D social arena. A single Rust executable serves the UI and local APIs.

## Local development

Set `SANGO_ENGINE_PIN` privately in the server environment before starting Kiku to enable new Engine unlocks. Missing or blank values disable PIN unlocks. Use a fresh PIN. For isolated loopback verification, set `SANGO_TEST_ENGINE_PIN` to the disposable test server's PIN. Keep both outside Git.

Use a recent stable Rust toolchain, Node 22+ and `npm ci` for the development checks. The release build uses Cargo alone.

| Task | Command |
| --- | --- |
| Check UI sources and manifest | `npm run lint` |
| Build the executable | `cargo build --release --locked` |
| Test the built server with disposable data | `node scripts/sango-cli.mjs verify --tier=sandbox --sandbox-release --tunnel=off` |
| Build and check a candidate against the running local catalog | `npm run verify:candidate` |
| Refresh the source inventory | `node scripts/sango-cli.mjs map --write` |

The full checks require Chrome, a populated local server and the Sudachi and JMdict data. The candidate command keeps the installed executable running and disables the public tunnel check. [Onboarding](ONBOARDING.md) covers test data, visual baselines and card recovery. [Feature map](FEATURE_MAP.md) lists the views, source files and manifest order.

## Features

- **Sudachi morphological parser**: Accurate word segmentation, dictionary base forms (lemmas), contextual readings, and part-of-speech tagging (handles hiragana verbs, conjugated forms, particles, and auxiliaries cleanly).
- **Offline 219k JMdict + 715k JMnedict Dictionary**: Instant (<1 ms) `Shift + Hover` floating popout dictionary supporting general vocabulary, de-inflected verbs/adjectives, and Japanese proper names (places, surnames, characters), complete with **1–5★ Zipf-standardized series frequency ranks**.
- **Krashen i+1 Heatmap (`T1` / `T2` / `T3`)**: Code-diff style high-contrast highlighting on target unknown words inside `T1` (emerald + surfacing water-droplet chime), `T2` (warm gold), and `T3` (softer gold) sentences, with single-click & `1`/`2`/`3`/`4` vocab tagging.
- **Top-Down `浮かぶ` Reader & Ambient Idle Veil**: Continuous smooth scrolling with top/bottom surface fade optics, `Auto` scroll toggle (pauses while interacting), and a focus-aware ambient subtitle overlay when sitting idle on menus or the Word Map.
- **Series & Episode Word Frequency Map**: Lemmatized frequency map of proper content words (nouns, verbs, adjectives) with live `% known` coverage.
- **Audio Desk & Toggl Track Sync**: HTTP 206 streaming, multi-anime playlists, per-episode resume caching & full-listen play counters, bulk MP3/SRT upload with natural episode sorting, 6 curated themes, and automatic Toggl Track v9 logging.
- **Portable User Profile (`profile/profile.json`)**: All known/learning/ignored vocabulary, listening history, episode progress, completion counts, playlists, and non-secret preferences live cleanly in a single portable JSON file. Machine-local API tokens stay isolated in gitignored `data/secrets.json`.

## Setup on a Fresh Machine

```powershell
# 1. Clone repo
git clone https://github.com/n8mirai/kikutoyomu.git
cd kikutoyomu

# 2. Download offline dictionaries (JMdict + JMnedict + Whisper model) & build kiku.exe
.\setup.ps1

# 3. Launch
.\kiku.exe
```

Drop your own `.mp3` audio files (or `.srt`/`.ass` subtitles) into `media/<series-id>/` or drag-and-drop them directly onto the Kiku window.
