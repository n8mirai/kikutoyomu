# Sango Seeding Engine Overhaul — Stage 1 Research Report & Stage 2 Plan

> [!IMPORTANT]
> **Workflow Gate:** This document completes **Stage 1 (RESEARCH)**. No production code has been modified. Review the forensic findings, proposed architecture, and open design decisions at the end before approving **Stage 2 (DEVELOPMENT)**.

---

## Executive Summary: Why End-to-End Cataloging Fails Today

A full forensic audit of [seeder.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs), [library.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs), [subs.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs), [kitsunekko.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs), [cloud_sync.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/cloud_sync.rs), [server.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs), [ui.html](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui.html), and the live disk state (`data/seeder/` + `media/`) reveals that **almost every single show in your current library hit at least one silent failure in the pipeline**:

| Real Show on Disk (`media/`) | Observed Empirical Defect | Verified Root Cause in Code |
|---|---|---|
| `boku-no-hero-academia` | **11 `.mkv` files** (`17–44 MB`, all `[SP01]`/`[SP02]`) stranded on SSD forever; 170 subs vs 190 thumbs vs 205 torrent MKVs | [cloud_sync.rs:481-506](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/cloud_sync.rs#L481-L506) runs `curl -T <path>` **without `-g` (`--globoff`)**, crashing with `curl: (3) bad range in URL` on every file `≤ 48 MB` containing `[` or `]` (including `.srt`/`.ass`!). Error swallowed by `.is_ok()` at [server.rs:2770](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2770). |
| `dr-stone-s01-02` | **9 duplicate-hash `.srt` groups** (S02 Ep 01 == Ep 03; S03E01 == S03E03 == S03E16; S03E02 == S03E04 == S03E17…); polluted folder slug; corrupted R2 `ep-12` (`0x00` EBML header) | [kitsunekko.rs:818-854](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs#L818-L854) computes `season_min_ep` only over *unmatched* episodes, shifting cumulative lookups by `-2` after Window 1! No container integrity check before R2 upload + local deletion. |
| `assassination-classroom` | **0 / 22 Season 1 `.srt`**, 0 movie `.srt` (only S02's 25 eps matched); 47 thumbs vs 48 torrent MKVs | Windowed streaming only triggers subs on Window 1 & final window ([seeder.rs:795](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L795)); Kitsunekko uses romaji `Ansatsu Kyoushitsu` (not `Assassination Classroom`), unauthenticated GitHub API (60 req/hr) silently dropped via `else { continue; }` ([kitsunekko.rs:784](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs#L784)). |
| `mushoku-tensei-s01-sp` | **Only 6 / 24 `.srt`** (eps 7–24 missing); polluted slug `mushoku-tensei-s01-sp` | `clean_series_slug` failed to strip `S01+SP`; Kitsunekko splits S1 across two folders (`Mushoku Tensei...` + `...Part 2`), and GitHub rate-limit/download errors are silently dropped ([kitsunekko.rs:883-898](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs#L883-L898)). |
| `jibaku-shounen-hanako-kun` | Split into two folders (`jibaku-shounen-hanako-kun` + `jibaku-shounen-hanako-kun-s02p02`); **only 18 / 36 thumbs** | `S02P02` not stripped by tokenizer; folder merge skipped colliding `.thumbs/ep-01.jpg`..`ep-12.jpg` ([library.rs:1004](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L1004)). |
| `Monster TV 2004` (`7cdbb5a5...torrent`) | **87 `.avi` + 1 `.rar` torrent never catalogued**, orphaned on disk | `.avi` rejected by `is_playable_video_or_audio` ([seeder.rs:401-409](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L401-L409)) & `is_audio_file` ([library.rs:256-269](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L256-L269)) → bypasses streaming, dumps 87 files to SSD, `catalogue_gid` returns `Err` swallowed in a 2.5s infinite retry loop! |
| **ALL multi-episode batches (>2 eps)** | **0% embedded JP extraction, 0% auto-timing sync, 0% Whisper fallback, 0% eager tokenization** | **Pipeline order inversion** ([server.rs:2848-2862](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2848-L2862)): R2 offload runs **first** and **deletes local videos** before `spawn_auto_match_subtitles` ever starts! |

---

## Part 1: Forensic Root-Cause Diagnosis

### 1.1 Pipeline Order Inversion, Data Loss & Concurrency Bugs (P0)

1. **R2 Offload Deletes Local Videos *Before* Subtitle Extraction, Auto-Sync & Whisper ([server.rs:2848-2862](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2848-L2862)):**
   - For every `StreamBatchJob` (`> 2` media files), `spawn_background_r2_offloader` executes:
     `tick_streaming_batches` → `offload_series_to_r2_sync` (remuxes MKV **stripping all embedded subtitle tracks** at [server.rs:1849-1852](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L1849-L1852), uploads to R2, and **deletes the local video** at [server.rs:2783](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2783)) → `finish_stream_window_offload` (deletes `data/seeder/downloads/` copy at [seeder.rs:844-856](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L844-L856)) → **only then** calls `spawn_auto_match_subtitles`.
   - When `spawn_auto_match_subtitles` finally runs, every local file check (`p.exists()` at [server.rs:2524](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2524), [server.rs:2591](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2591), and `!media_path.is_file()` at [subs.rs:904](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L904)) returns `false`:
     - **Tier 1 embedded JP subtitle extraction**: 100% skipped.
     - **Tier 2 `auto_sync_subtitles_to_media` timing**: 100% skipped (every Kitsunekko sub is written completely untimed).
     - **Tier 3 Whisper fallback**: 100% skipped (`remote_url` is hardcoded `None` at [server.rs:2607](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2607)).
     - **Subtitles never reach R2**: `spawn_auto_match_subtitles` ends by calling `spawn_offload_series_to_r2` ([server.rs:2617](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2617)), which exits early because `media_total == 0` ([server.rs:2729-2734](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2729-L2734))!
2. **Even on Local Torrents, `ensure_japanese_default_audio` Sabotages Auto-Sync ([subs.rs:696-713](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L696-L713)):**
   - Runs `-map 0:v:0 -map 0:a:<jp_pos> -c copy` **without `-map 0:s?`**, permanently wiping embedded English/reference subtitle tracks **before** Tier 2 Kitsunekko + Sub-Tier A reference-subtitle alignment runs ([server.rs:2552-2569](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2552-L2569)).
   - Also risks selecting a `jpn`-tagged commentary track over an untagged (`und`) main Japanese track ([subs.rs:679-692](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L679-L692)), and leaves `<stem>.jp_tmp.<ext>` scanned as a phantom episode if interrupted ([library.rs:258-260](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L258-L260)).
3. **`curl -T` Globbing Crashes All R2 Uploads ≤ 48 MB with `[` or `]` ([cloud_sync.rs:481-506](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/cloud_sync.rs#L481-L506)):**
   - Missing `-g` / `--globoff` causes immediate `curl: (3) bad range in URL` before connecting. On Windows ([cloud_sync.rs:622-717](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/cloud_sync.rs#L622-L717)), `upload_media_file` reads the entire multi-GB MKV into RAM and sends a single `PUT` with no multipart support, failing at Cloudflare's 100 MB Worker limit.
4. **Silent Data Loss & Permanent Deadlocks:**
   - **Unconditional deletion on upload failure ([server.rs:2854-2856](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2854-L2856)):** `offload_series_to_r2_sync` returns `()`, so `finish_stream_window_offload` deletes `downloads/` and marks episodes `"offloaded"` even if hardlink ([seeder.rs:776](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L776)) or R2 upload failed!
   - **No container integrity check before upload:** If aria2c/disk produces a sparse-zero or truncated file (as seen on `dr-stone-s01-02/ep-12`), it is uploaded to R2, size-matched on retries (`remote_sizes[key] == sz`, [server.rs:2765](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2765)), and the local copy is deleted.
   - **Local-only (non-R2) streaming deadlock ([server.rs:2852-2857](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2852-L2857)):** When `has_r2 == false`, `finish_stream_window_offload` is never called; jobs hang forever in `stream_queue.json` with `0/N eps`.
   - **Crash-during-offload deadlock ([seeder.rs:738-830](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L738-L830)):** `active_gid` is cleared before R2 upload finishes; a crash leaves entries permanently in `"downloading"` with `active_gid == ""`, never reset to `"pending"`.
   - **Folder merge data loss ([library.rs:1042-1050](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L1042-L1050)):** `merge_duplicate_series_folders` skips colliding top-level filenames (`01.mkv` in S1 & S2) and nested subdirs, then calls `fs::remove_dir_all(&sec_dir)` — permanently deleting S2 episodes and nested folders.
5. **Multi-Poller Races & Non-Atomic JSON State:**
   - **3 independent uncoordinated loops** call `auto_catalogue_completed` ([server.rs:2865](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2865), [server.rs:15302](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L15302), [server.rs:14744](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L14744)) with no mutex, racing with each other and with `tick_streaming_batches` on the final window.
   - Manual `POST /api/seeder/catalogue` ([server.rs:14808-14809](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L14808-L14809)) spawns `spawn_auto_match_subtitles` AND `spawn_offload_series_to_r2` simultaneously on the same MKVs.
   - `stream_queue.json` and `index.json` use non-atomic `fs::write` + `.unwrap_or_default()` on parse ([seeder.rs:370, 989](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L370)): any concurrent write or partial read silently wipes the entire queue/index to `[]`.
   - `aria2c` is launched without `--rpc-save-upload-metadata=false`, leaking orphan `<file_sha1>.torrent` files into `data/seeder/downloads/`; Base32/v2 magnets and custom `save_dir` magnets deadlock ([seeder.rs:1912-1917, 684-691](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L684-L691)); `tellStopped(0, 64)` hides tasks past index 64.

---

### 1.2 Media Format, Container & Audio-Track Gaps

1. **Rejected Video & Audio Extensions ([library.rs:256-269](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L256-L269), [seeder.rs:401-409](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L401-L409)):**
   - Currently accepted: `mp3, m4a, ogg, opus, wav, flac, webm, aac, mp4, mkv, mov, m4v`.
   - **Rejected**: `.avi` (breaks real `Monster TV 2004` torrent on disk!), `.ts`, `.m2ts`, `.mts`, `.flv`, `.wmv`, `.mpg`, `.mpeg`, `.ogm`, `.ogv`, `.3gp`, `.mka`, `.wma`, `.aiff`, `.aif`, `.alac`, `.caf`, `.ac3`, `.eac3`, `.dts`.
   - Bulk upload picker `#bu-files-input` ([ui.html:11773](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui.html#L11773)) omits `video/*`, `.mkv`, `.mp4` entirely!
2. **Audio-Only & Non-MP3 Handling:**
   - `estimate_mp3_duration` ([library.rs:762-824](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L762-L824)) returns `None` for every non-`.mp3` file (`.m4a`, `.opus`, `.flac`, `.wav`, `.mp4`, `.mkv`) and miscalculates VBR MP3s.
   - `run_lossless_aac_remux` ([server.rs:1849-1852](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L1849-L1852)) hardcodes `-map 0:v:0` (fails on audio-only files!) and `offload_series_to_r2_sync` only invokes it for `.mkv` ([server.rs:2753](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L2753)), skipping dual-audio `.mp4`/`.m4v`/`.mov`/`.webm`.
3. **English Dub Track Still Hosted on R2:**
   - When an MKV has Japanese on Track 0 (`chosen_pos == 0`) with a browser-safe codec (AAC/Opus) AND English Dub on Track 1, `needs_aac_remux` ([server.rs:1808](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L1808)) is `false`, so Sango uploads the full dual-audio file (including the unwanted English dub!) to R2.

---

### 1.3 Why Name Matching & Episode Parsing Fail (No Structured Tokenizer)

Currently, **four separate, divergent ad-hoc parsers** exist across [seeder.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs), [library.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs), and [kitsunekko.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs) — none of them tokenize filenames structurally:

| Pattern / Real Example | Broken Behavior Today | Exact Code Location |
|---|---|---|
| `Spy x Family - S01E01 - Operation Strix.mkv` | `" - OP"` matches before `S01E01` → **Season 0 (Special)!** | [library.rs:550, 657](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L550) |
| `[SpeedSubs] Show - S01E04.mkv` / `JJK - S01E01 - Special Grade.mkv` | `"[SP"` / `"SPECIAL"` → **Season 0!** | [library.rs:541-547](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L541-L547) |
| `Monster - 11 - 511 Kinderheim.mkv` / `Show - 02 - 24 Hours.mkv` | Rule 3 takes `last_num` → **Ep 511 / Ep 24!** | [library.rs:622-645](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L622-L645) |
| `86 - 01.mkv` / `91 Days - 01.mkv` / `3-gatsu no Lion - 04.mkv` | Rule 2 takes leading number → **Ep 86 / Ep 91 / Ep 3** for every episode! | [library.rs:607-619](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L607-L619) |
| `Show.01.1080p.H.264.mkv` / `x265` / `10-bit` / `DDP5.1` / `AAC 2.0` | Unbracketed tech specs leak into `last_num` → **Ep 264 / 265 / 10 / 1 / 2!** | [library.rs:622-645](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L622-L645), [kitsunekko.rs:615-637](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs#L615-L637) |
| `Jibaku Shounen Hanako-kun S02P02...` / `Mushoku Tensei S01+SP...` / `Dr Stone S01+02` | Season/part/batch tokens not recognized → **polluted/split series slugs!** | [seeder.rs:2121-2258](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L2121-L2258) |
| `Show - 12.5.mkv` / `S01E00.mkv` / `2x12.mkv` / `Show [01].mkv` | `12.5` → **Ep 5** (collides w/ Ep 5!); `2x12` → **S1E02**; `[01]` wiped → `None`! | [library.rs:558-573, 622-698](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L558-L573) |
| `Overlord III - 01`, `2nd Season`, `進撃の巨人 第2期 第05話`, `第０１話`, `OVA01` | Zero Roman/ordinal/Japanese/fullwidth/kanji support → forced to S1 or `None` | [library.rs:648-733](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L648-L733) |
| `Mob Psycho 100`, `Steins;Gate 0`, `Cyberpunk 2077`, `葬送のフリーレン` | `clean_series_slug` truncates `100`/`0`/`2077`; `slugify` turns pure JP into `anime-<unix_secs>` | [seeder.rs:2203-2208](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L2203-L2208), [library.rs:286-304](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L286-L304) |
| `Dr Stone Season 2/Dr Stone - 01.mkv` & flat `Show (Season 02)/Show - 01.mkv` | `parent_season_prefix` omits torrent root folder `meta.name`; `"part"`/`"cour"` falsely mapped to `S02`; flattened collisions overwrite R2 Ep 1! | [seeder.rs:411-460, 560](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L411-L460) |
| `Naoto` / `Monster Musume` / `Ghost Stories` uploads | Unbounded `.contains()` in `detect_anime_for_file` hijacks to `attack-on-titan` / `monster` / `example-japanese-stories`; unmatched files dump into `my-hero-academia`! | [library.rs:358-400](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L358-L400), [server.rs:12195](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L12195) |
| `resolve_series_id` matching `series_meta.json` | Looks for `"title_en"` instead of `"romaji_title"` (never matches romaji!); dangerous 4-char prefix match merges distinct shows (`fate` ↔ `fatezero`) | [seeder.rs:2311-2321](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L2311-L2321) |
| S2+ & partial-season `Episode.id` | Sequential `next_num` shifts every S2+ `ep-XX` ID whenever an S1 episode is added; `season_min_ep > 1` stamps Ep 1's title onto Ep 5! | [library.rs:1342-1399](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L1342-L1399) |
| Nested folders in `media/<series>/` (`Season 1/`, `Subs/`, `OVA/`) | `scan_library_with_remote` is strictly flat (`!p.is_file()` skipped) | [library.rs:1158-1183](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L1158-L1183) |

---

### 1.4 Subtitle Acquisition, Parsing & Auto-Timing Failures

1. **Multi-Cour & Named-Sequel Blindspot + Single Source ([kitsunekko.rs:440-523, 767-900](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs#L440-L523)):**
   - Only checks one source (`Ajatt-Tools/kitsunekko-mirror`) via unauthenticated GitHub REST API (60 req/hr limit, silently swallowed!). No **Jimaku.cc** integration, no `.zip`/`.7z` extraction, and skips all `season == 0` movies/OVAs.
   - Only matches one folder per numeric season (`Season 2`, `2`, `2nd`), completely blind to official anime sequel/cour names that exist right inside `data/kitsunekko-index.json` today:
     - `Dr. STONE. STONE WARS` (S2), `Dr. STONE. NEW WORLD` + `Part 2` (S3), `Dr. STONE. SCIENCE FUTURE` (S4)
     - `Mushoku Tensei. Isekai Ittara Honki Dasu` (S1P1, eps 1–11) + `Part 2` (S1P2, eps 12–23)
     - `Jibaku Shounen Hanako-kun 2` + `2 Part 2`
     - `Baki. Dai Raitaisai-hen` (S2)
     - `Hotaru no Yomeiri` (*Firefly Wedding*) & `Ansatsu Kyoushitsu` (*Assassination Classroom*)
2. **English Sidecar Blocking ([library.rs:1216-1226](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L1216-L1226)):**
   - If a torrent or folder contains `.en.srt` / English sidecar subtitles, `find_sub` pairs them without checking Japanese content and sets `has_subtitles = true`, **permanently blocking all Japanese subtitle tiers**.
3. **Destructive Subtitle Parsing Bugs ([subs.rs:13-455, 540-610](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L13-L455)):**
   - **Strict UTF-8 only** ([subs.rs:211](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L211)): silently drops Shift-JIS/CP932, UTF-16 LE/BE, and EUC-JP files.
   - **`dedupe_rolling_captions` corruption** ([subs.rs:135-159](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L135-L159)): runs on *all* `.srt` files and merges any two consecutive identical lines (`"はい"`, `"えっ？"`, `"待て！"`) **even minutes apart** into one cue spanning the entire silence gap!
   - **ASS `style.contains("title")` bug** ([subs.rs:551](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L551)): matches `"Subtitle"` / `"JP_Subtitle"`, silently dropping 100% of dialogue! Meanwhile `parse_ass` ([subs.rs:177-208](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L177-L208)) has *zero* drawing/sign filter, emitting raw vector coordinates (`m 0 0 l 100 0`) as dialogue!
   - **Bilingual kana-only filter** ([subs.rs:578-588](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L578-L588)) drops valid pure-kanji lines (`大丈夫`, `了解`, `先生`, `本当`), and `strip_html_tags` turns `<ruby>漢字<rt>かんじ</rt></ruby>` into `漢字かんじ` while truncating on literal `<`.
4. **Auto-Timing Sync Failures ([subs.rs:834-1145](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L834-L1145)):**
   - **Shifted `.srt` shadowed by unshifted `.ass`:** writes `<stem>.srt` alongside `<stem>.ass`, and `library.rs:1192` sorts `.ass` before `.srt` so playback keeps serving the unshifted `.ass`!
   - **R2 skip:** returns `None` immediately if `!media_path.is_file()`.
   - **Algorithmic blind spots:** Sub-Tier A & B only search `±25s–30s` on a single uniform shift, have an out-of-bounds edge-clipping bias (`0.0` vs `-0.25/-0.45`) that rewards pushing cues off the edges, apply bogus shifts with no SNR/uniqueness gate, cannot handle TV-vs-BD `>30s` offsets, mid-episode eyecatch/CM split offsets (Act 1 ≠ Act 2), or `23.976` vs `24`/`25` FPS drift, and overwrite the original subtitle with normalized/mangled cues without keeping a backup.

---

### 1.5 Disconnected Tokenization, Comprehension, Metadata & Transparent UI Gaps

1. **Zero Eager Sudachi Tokenization / Indexing on Ingest:**
   - Neither `spawn_auto_match_subtitles`, `rescan()`, nor `seeder` ever pre-tokenizes subtitles.
   - `ep_lemma_cache` ([server.rs:298](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L298)) is RAM-only, never invalidated on subtitle updates, and **permanently caches empty `Vec::new()`** if queried before Sudachi finishes booting ([server.rs:3064, 11631](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L3064)).
   - `GET /api/dict/examples` ([server.rs:6001-6246](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L6001-L6246)) has no index — it scans local disk live, caps at 18 eps/series, and breaks early alphabetically, starving newer shows.
   - `ensureSeriesComprehension` in [ui.html:15982-15987](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui.html#L15982-L15987) caches by `state.library.length`, so when ingest finishes adding subtitles to an existing series, the 5-Brain meter stays stuck on `"Calculating comprehension…"`.
2. **Logo & Banner 24-Hour Negative-Cache Trap ([server.rs:3706-3713, 3880-3887](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs#L3706-L3713)):**
   - Logos & banners aren't fetched during ingest. If the UI requests `/logo/<raw-slug>` before AniList resolves the title, TVMaze misses and writes a **24-hour `"miss"` tombstone** that is never invalidated once `series_meta.json` arrives.
3. **"Black Box" Opacity Across Backend & `#v-seed` UI:**
   - **50 `let _ =` sites** in [seeder.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs) plus dozens of silent `if let Ok(...)` swallows across [server.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server.rs), [kitsunekko.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/kitsunekko.rs), and [subs.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs) (0 log lines in `subs.rs`!).
   - `aria2c` is spawned with `--quiet=true` and `Stdio::null()` ([seeder.rs:1368-1384](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L1368-L1384)).
   - Between streaming windows during R2 upload, [ui.html:19122-19140](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui.html#L19122-L19140) falsely renders **`"Searching DHT & trackers for peers…"`**!
   - Finished jobs **vanish** from `#seed-list` with no completion receipt, no per-episode breakdown, no error inspection, and no 1-click stage retry or series/episode remap.

---

## Part 2: Stage 2 Overhaul Architecture — Transparent Liquid Glass Seeding Engine

```mermaid
flowchart TD
    IN["Input: Magnet / .torrent / Bulk Upload / Local Folder"] --> S1

    subgraph PIPELINE["Deterministic Crash-Safe Pipeline Coordinator (Single Mutex + Atomic jobs.json)"]
        S1["1. ACQUIRE<br/>aria2c / Upload · Base32+v2 · Stall Detection · aria2c.log"] --> S2
        S2["2. VERIFY MEDIA<br/>ffprobe Container + Magic Bytes + Streams + Duration > 0"] --> S3
        S3["3. TOKENIZE & IDENTIFY<br/>Anitomy Lexer (Video + Audio) → AniList Franchise Graph<br/>Canonical Slug · Series Meta · Cover · Logo · Banner"] --> S4
        S4["4. ACQUIRE JAPANESE SUBS<br/>Tier 0: JP Sidecar → Tier 1: Embedded MKV/MP4 Extract<br/>Tier 2: Jimaku.cc + Sequel-Aware Kitsunekko (.zip/.7z)<br/>Tier 3: Whisper (Local or R2)"] --> S5
        S5["5. AUTO-TIME & CLEAN SUBS<br/>Encoding Detect (UTF-8/16/SJIS/EUC-JP) · Clean ASS/SRT<br/>Pass A: Ref-Sub Sync · Pass B: 2-Window VAD Sync (±120s + Eyecatch)<br/>SNR Confidence Gate · Canonical .srt (No .ass Shadow)"] --> S6
        S6["6. SUDACHI TOKENIZE & INDEX<br/>Full Morphological Tokenization + AniList Cast Names<br/>Disk Token/Lemma Cache · Comprehension % · Dict Examples Index"] --> S7
        S7["7. MEDIA PREP (JP-ONLY)<br/>Strip Dub Audio Tracks · Browser-Safe AAC/MP4/MKV Remux<br/>Legacy Container Transmux (.avi/.ts/.wma) · Thumbs · OP/ED Skip"] --> S8
        S8["8. CLOUD OFFLOAD & VERIFY (If R2 Enabled)<br/>curl --globoff (-g) · Cross-Platform MPU · Upload Media + .srt<br/>HEAD Size Verify → Safe Local Cleanup"] --> S9
        S9["9. CATALOGUED & READY<br/>Atomic Rescan · Persistent Receipt · Live UI Event Stream"]
    end

    PIPELINE --> GLASS["Liquid Glass X-Ray UI (#v-seed + Global Pill)<br/>Per-Job 9-Stage Rail · Parsed Token Inspector · Per-Episode Matrix<br/>Raw Diagnostic Logs · 1-Click Retry / Remap / Re-Sync / Re-Tokenize"]
```

---

### Pillar 1: Unified Anitomy-Grade Media & Filename Tokenizer (`src/media_parser.rs`)

Replace all 4 conflicting ad-hoc parsers (`clean_series_slug`, `parent_season_prefix`, `extract_season_episode`, `kitsunekko::extract_episode_number`) with **one deterministic, unit-tested lexical tokenizer** shared across seeding, bulk upload, library scanning, and subtitle matching.

#### 1.1 Lexical Tokenization Pipeline (Anitomy Architecture)
Every path is tokenized hierarchically as `(torrent_root_name, parent_dirs[], file_stem, extension)`:
1. **Bracket & Enclosure Splitting:** Recognizes `[...]`, `(...)`, `{...}`, `【...】`, `「...」`, `『...』` as typed bracket zones (instead of blindly deleting them, so `[01]`, `[S2]`, `(Season 2)`, `[OVA]`, `[SP01]`, `(Ansatsu Kyoushitsu)` are **parsed**, not destroyed!).
2. **Known Metadata Token Classification (Stripped *Before* Title/Episode Extraction):**
   - **Video codecs:** `x264`, `x265`, `h264`, `h.264`, `h265`, `h.265`, `hevc`, `avc`, `av1`, `vp9`, `xvid`, `divx`, `mpeg2`, `10bit`, `10-bit`, `10 bits`, `8bit`, `hi10p`, `hi10`, `hdr`, `hdr10`, `dv`, `sdr`
   - **Audio codecs & channel layouts:** `aac`, `aac2.0`, `qaac`, `flac`, `opus`, `ac3`, `eac3`, `dd`, `dd+`, `ddp`, `ddp2.0`, `ddp5.1`, `dts`, `dts-hd`, `truehd`, `mp3`, `vorbis`, `pcm`, `lpcm`, `2.0`, `5.1`, `7.1`, `dual audio`, `dual-audio`, `multi-audio`, `jpn`, `jap`, `eng`, `dub`, `sub`, `msubs`, `multisubs`, `multi-subs`, `eng sub`, `raw`, `320k`, `192k`, `48khz`, `44.1khz`
   - **Resolutions, FPS & sources:** `2160p`, `4k`, `1080p`, `720p`, `576p`, `480p`, `360p`, `1920x1080`, `1280x720`, `848x480`, `720x480`, `24fps`, `60fps`, `bd`, `bdrip`, `bluray`, `blu-ray`, `web`, `web-dl`, `webdl`, `webrip`, `nf`, `cr`, `amzn`, `hidive`, `at-x`, `dvd`, `dvdrip`, `hdtv`, `tvrip`, `remux`, `batch`, `complete`, `uncensored`, `v2`, `v3`, `repack`, `proper`
   - **Checksums & release groups:** 8-char hex CRC32 (`[911C3607]`), leading `[Group]` or trailing `-Group` (`-EMBER`, `-ToonsHub`, `-nezumi`).
3. **Structured Season, Part/Cour, Special & Episode Extraction:**
   - **Explicit compound tags (highest priority, never overridden by title words like `"Operation"` or `"Special Grade"`):**
     - `S01E01`, `S01E01v2`, `S01EP05`, `S01E01-E02`, `S01E12.5`, `S01E00`, `2x12`
     - Compact pack markers: `S01P02`, `S02P02`, `S01+02`, `S01-S07+Movies+OVAs`, `S01+SP`, `Seasons 1-2`
   - **Japanese native patterns:**
     - Fullwidth digit normalization (`０-９` → `0-9`) + Kanji numerals (`第一話`..`第九十九話`, `第2期`, `2期`, `シーズン2`, `特別編`, `劇場版`, `総集編`).
   - **Ordinals & Roman numerals (strictly at title boundary):**
     - `2nd Season`..`9th Season`, `Season 2`..`Season 12`, trailing `II`/`III`/`IV` (preserving `Part 2` / `Cour 2` as `part: Some(2)` rather than falsely bumping `season`!).
   - **Positional Episode Extraction (Fixing `86 - 01` & `Monster - 11 - 511 Kinderheim`):**
     - Prefers dash/delimiter-separated episode slot (`Title - 11 - 511 Kinderheim` → `11`, **not** `last_num = 511`!), `#01`, `Ep 01`, `Episode 01`, `[01]`, `01v2`, while keeping leading numbers that belong to the title (`86`, `91 Days`, `3-gatsu no Lion`, `100-man no Inochi`) AND trailing franchise numbers (`Mob Psycho 100`, `Steins;Gate 0`, `Cyberpunk 2077`) intact!
   - **Strict Special/Extra Classification (Word-Boundary Only, After `SxxExx`):**
     - Classifies `NCOP`, `NCED`, `OP` / `ED` (only as standalone extra tag, NEVER matching `Operation` or `Edward`!), `OVA`, `OAD`, `ONA`, `SP01`, `Special`, `Movie`, `PV`, `CM`, `Trailer`, `Recap`, `Omake`, `Menu` into a typed `MediaKind`: `Episode`, `Special`, `Ova`, `Movie`, `CreditlessOpEd`, `Extra`.
     - **Default policy for `NCOP` / `NCED` / `Trailer` / `CM` / `Menu`:** classified as `Extra` (clearly visible in the Liquid Glass inspector, skipped from main episode/subtitle matching & R2 by default, with a 1-click toggle if the user wants them!).
4. **Expanded Video & Audio Format Matrix:**
   - **Video:** `.mkv`, `.mp4`, `.m4v`, `.webm`, `.mov`, `.avi`, `.ts`, `.m2ts`, `.mts`, `.flv`, `.wmv`, `.mpg`, `.mpeg`, `.ogm`, `.ogv`, `.3gp`
   - **Audio:** `.mp3`, `.m4a`, `.aac`, `.opus`, `.ogg`, `.flac`, `.wav`, `.wma`, `.aiff`, `.aif`, `.alac`, `.mka`, `.caf`
   - **Subtitles & Archives:** `.srt`, `.ass`, `.ssa`, `.vtt`, `.ttml`, `.lrc`, plus `.zip` / `.7z` / `.rar` sidecar subtitle archive inspection!
   - **Real Duration & Stream Probing:** Cache `ffprobe` metadata (`duration_secs`, video codec, audio tracks with language/title/default/commentary flags, embedded subtitle tracks) in `media/<series_id>/.media_probe.json` so `.m4a`/`.opus`/`.flac`/`.wav`/`.mkv`/`.mp4` all have exact durations and never re-probe unnecessarily.
5. **AniList Franchise-Graph Canonical Series Matching & Stable IDs:**
   - Given the tokenizer's `clean_title` + `alt_titles` (e.g. `(Ansatsu Kyoushitsu)` or `(My Hero Academia)`), query **AniList GraphQL** including `relations { edges { relationType node { id format episodes title { romaji english native } } } }`.
   - Walk `PREQUEL` edges to find the **canonical root Season 1 AniList entry** (`anilist_root_id`) AND cache the **complete franchise map** (every `SEQUEL` / `SIDE_STORY` / `MOVIE` / split cour with its official English, Romaji, Native title, and episode count!) in `media/<series_id>/series_meta.json`.
   - **Canonical Slug & Duplicate-Free Matching:**
     - Always match incoming torrents/uploads against existing series via: (1) `anilist_root_id`, (2) exact normalized `title` / `romaji_title` / `jp_title` / `aliases`, (3) strict word-boundary token similarity (`≥ 0.85`, NEVER bare `.contains()` or 4-char prefix!).
     - Pure Japanese titles (e.g. `葬送のフリーレン`) resolve to AniList romaji/english slug (`sousou-no-frieren` / `frieren-beyond-journeys-end`) or deterministic hash slug (`jp-<hash8>`), **never** `anime-<unix_secs>`.
   - **Stable Episode IDs:**
     - Use deterministic `s{season:02}e{ep:02}` (or `s{season:02}e{ep:02}p5` for `.5` recaps, `sp-{n:02}` / `mv-{n:02}` for specials/movies) instead of shifting sequential `next_num`, while reading legacy `ep-XX` progress/thumbs seamlessly via an alias map so zero user watch history is ever lost!
   - **Recursive Scanning + Safe Non-Destructive Merging:**
     - `scan_library_with_remote` recursively walks nested season/sub folders (and R2 subpaths) with `rel_path` preservation, never flattening colliding filenames and never calling `remove_dir_all` on non-empty target dirs.

---

### Pillar 2: Deterministic, Crash-Safe 9-Stage Pipeline (`src/pipeline.rs` + `src/seeder.rs`)

#### 2.1 Single Coordinator & Atomic Persistence
- **One unified background coordinator** replaces the 3 racing `auto_catalogue_completed` loops and eliminates all races between streaming windows, manual cataloguing, subtitle ingest, and R2 offload.
- **Persistent state at `data/seeder/jobs.json`** written atomically (`jobs.json.tmp` → `fs::rename`, keeping `jobs.json.bak` on every write — never silently wiping to `[]` on parse error!).
- **Data Model (`PipelineJob` & `PipelineItem`):**
  ```rust
  pub struct PipelineJob {
      pub id: String,                     // info_hash or upload batch UUID
      pub source_kind: String,            // "magnet" | "torrent" | "upload" | "local"
      pub raw_name: String,
      pub status: JobStatus,              // Queued | Running | Partial | Complete | Failed | Paused
      pub parsed_series: ParsedMediaName, // Exact tokens exposed to UI!
      pub resolved_series_id: String,
      pub anilist_id: Option<u64>,
      pub stages: [StageState; 9],        // Acquire..Ready with status, started_at, finished_at, summary, error
      pub items: Vec<PipelineItem>,       // Every file/episode in the job with per-stage telemetry!
      pub events: Vec<PipelineEvent>,     // Ring buffer (last 200 structured timestamped events)
      pub created_at: i64,
      pub updated_at: i64,
  }

  pub struct PipelineItem {
      pub item_id: String,                // stable key within job
      pub rel_path: String,
      pub final_rel_path: String,
      pub file_size: u64,
      pub media_kind: MediaKind,          // Episode | Special | Ova | Movie | CreditlessOpEd | Subtitle | Other
      pub parsed: ParsedMediaName,        // season, part, episode, half, version, codecs, group, title
      pub episode_id: String,             // e.g. "s01e01"
      pub stages: ItemStageReport,        // per-stage status, timings, source, sync_delta_ms, sync_snr, token_count, r2_verified, error, stderr_snippet
  }
  ```
- **Zero Dropped Errors:** Every `aria2c`, `ffprobe`, `ffmpeg`, HTTP, GitHub, Jimaku, Kitsunekko, AniList, sync, Sudachi, and R2 error is captured with exact message + stderr snippet into both the item's `StageReport` and the job's `events` ring buffer!
- **`aria2c` Hardening:**
  - Add `--rpc-save-upload-metadata=false` (eliminating orphan `<sha1>.torrent` files in `downloads/`).
  - Add `--log=<app_root>/data/seeder/aria2c.log --log-level=notice` (truncated on startup) so daemon errors are inspectable in the UI.
  - Support Base32 32-char `btih:` and BitTorrent v2 `btmh:` magnets; respect custom `save_dir`; paginate `tellStopped`/`tellWaiting` beyond 64; add stall detection (0 peers / 0 B/s for configurable threshold → surfaces amber warning `"No seeders / stalled — DHT searching"` instead of hanging silently).
  - Fix local-only (`has_r2 == false`) window completion AND crash recovery (on startup, any item left `"downloading"` with no active GID resets cleanly to `"pending"`).

#### 2.2 Stage-by-Stage Execution Order (Fixed Permanently!)
For every completed torrent window (2 episodes at a time for packs, or immediately for 1–2 ep torrents and local bulk uploads), **ALL local stages run BEFORE R2 upload & local cleanup**:

1. **Stage 1 — `Acquire`:** Download via aria2c (or accept uploaded file) into staging dir. Persist disk-space warnings properly.
2. **Stage 2 — `Verify`:** Run `ffprobe` + container header check (EBML `1A 45 DF A3` for MKV/WebM, `ftyp` for MP4/M4A/MOV, `RIFF` for AVI/WAV, `ID3`/sync frame for MP3, etc.) + verify `duration > 1.0s` + at least 1 valid audio stream. Reject sparse-zero or truncated files immediately with a clear red diagnostic (`"Corrupt container: 0x00 at offset 0 — re-download required"`).
3. **Stage 3 — `Identify`:** Run `media_parser` tokenizer → resolve canonical series via AniList franchise graph + TVMaze episode titles → create/update `media/<series_id>/series_meta.json` → download `cover.jpg` **AND eagerly prefetch `logo.png` + `banner.jpg`** (invalidating any stale negative cache entries!).
4. **Stage 4 — `Subtitles` (Japanese-Only Verified Waterfall, while original MKV is still intact locally!):**
   - **Tier 0 (Torrent / Upload Sidecars):** Inspect bundled `.srt`/`.ass`/`.vtt` (and unpack `.zip`/`.7z` subtitle archives!), detect encoding, and **verify Japanese character ratio (`≥ 25%` kana/kanji)** so English sidecars NEVER block Japanese subs!
   - **Tier 1 (Embedded MKV/MP4 Japanese Track):** Extract text JP subtitle tracks (`subrip`/`ass`/`webvtt`/`mov_text`), fixing: (a) untagged (`und`) tracks via sample inspection, (b) `style.contains("title")` bug (exact word check so `"Subtitle"` is never dropped!), (c) pure-kanji lines preserved, (d) lowered short-episode kana threshold (`≥ 8` cues). If only PGS bitmap (`hdmv_pgs_subtitle`) exists, explicitly log `"Bitmap PGS subtitle detected (not text-extractable) → falling through to Tier 2"`!
   - **Tier 2 (Multi-Source External Fetch — Jimaku.cc + Sequel-Aware Kitsunekko):**
     - **Source 2A — Jimaku.cc API** (supports optional user API key in Settings; searches directly by **AniList ID** — zero fuzzy title guesswork, covers 2024–2026 shows like *Firefly Wedding* and split cours cleanly, handles `.zip`/`.7z` packs!).
     - **Source 2B — Franchise-Aware Kitsunekko Mirror:** Uses the **AniList sequel/cour title list** from Stage 3 (so `Dr. STONE S2` queries `"Dr. STONE: STONE WARS"`, `Mushoku Tensei S1 eps 12-23` queries `"Mushoku Tensei... Part 2"`, `Assassination Classroom` queries `"Ansatsu Kyoushitsu"`, `Firefly Wedding` queries `"Hotaru no Yomeiri"`!), fixes `season_min_ep` by computing season ranges across **ALL** episodes (not just unmatched!), supports optional GitHub token + caches folder trees locally for 7 days to eliminate 60 req/hr rate limits, supports `season == 0` movies/OVAs, and logs exact matched folder + similarity score + any HTTP/rate-limit errors!
   - **Tier 3 (Whisper Speech-Synced Fallback):** If Whisper binary + model are installed, run on remaining missing episodes (supports both local path and R2 URL; unique UUID temp `.wav` so parallel runs never collide); if Whisper is not installed, explicitly report `"Whisper not installed — 0 subs found for S01E05"` as an amber warning rather than silently marking green!
5. **Stage 5 — `Auto-Time & Clean Subtitles`:**
   - **Encoding Auto-Detection:** Detect UTF-8 BOM, UTF-16 LE/BE BOM, valid UTF-8, Shift-JIS/CP932, and EUC-JP (pure Rust decoder or `iconv` fallback — zero dropped Japanese encodings!).
   - **Clean Parsers:** Fix `dedupe_rolling_captions` (only apply to rolling VTT captions with overlapping/micro-gap timestamps, NEVER merge identical anime lines separated by silence!), strip ASS `\p1`..`\p4` drawings & signs/karaoke cleanly, handle `<ruby><rt>` properly (strip `<rt>...</rt>` instead of fusing `漢字かんじ`), decode HTML entities, preserve original raw subtitle in `.subs_orig/<stem>.<ext>` before shifting!
   - **Upgraded 2-Pass Auto-Sync Engine (Works on Local *AND* R2 HTTPS URLs):**
     - **Sub-Tier A (Embedded Reference Sub Alignment — runs BEFORE Stage 7 strips subs!):** Extracts clean dialogue-only timings from embedded English/other text track (filtering out ASS signs/karaoke/drawings), searches `[-120s, +120s]` at 50ms resolution, and tests **2-segment split alignment (Act 1 first half vs Act 2 second half)** to catch commercial/eyecatch cuts automatically!
     - **Sub-Tier B (Japanese Voice-Band Acoustic VAD Alignment):** Always targets the probed **Japanese audio stream** (`-map 0:<jpn_idx>`), analyzes two windows (`0..480s` for Act 1 AND `600..1140s` for Act 2 — works on both local files and HTTP-range R2 streams!), uses spectral-energy + zero-crossing / speech-band contrast (reducing OP/ED music false locks), fixes the out-of-bounds edge-clipping bias (normalizing strictly over *overlapping* bins!), and enforces a **Peak-to-Second-Peak SNR & Overlap Confidence Gate**!
     - **Outputs rich telemetry:** `{ method: "ref_sub" | "vad_audio" | "already_aligned" | "inconclusive", act1_delta_ms, act2_delta_ms, confidence_snr, overlap_pct }` — never silently applies a bogus shift, and when syncing `.ass`/`.vtt`, writes canonical synced `<stem>.srt` and archives the original `.ass` into `.subs_orig/` so **`library.rs` NEVER serves an unshifted `.ass` shadow!**
6. **Stage 6 — `Sudachi Tokenize & Index` (Eager & Disk-Persisted!):**
   - Runs `MorphAnalyzer::tokenize_line_full` with `JMdict` + `JMnedict` + the series' AniList `characters` cast names across every cue of the synced subtitle.
   - Persists compact disk cache `media/<series_id>/.tokens/<episode_id>.json` containing:
     - `sub_mtime_size` (automatic cache invalidation whenever a subtitle changes!)
     - `lemma_counts: Vec<EpLemmaCount>` (instant 0ms load into `ep_lemma_cache` on boot & after ingest — fixing boot-poisoning forever!)
     - `cue_count`, `token_count`, `unique_lemmas`, `tokenized_cues` (making episode playback `GET /api/subtitles/...` instantaneous!)
   - Updates an **in-memory + disk-persisted Inverted Lemma → Immersion Sentence Index** (`data/immersion_index.bin` / `.json`) so Dictionary Studio's `Immersion Sentences · Your Library` (`GET /api/dict/examples`) returns balanced, instant results across **every** series in the library (never capped at 18 eps or biased alphabetically!), and automatically invalidates frontend comprehension cache!
7. **Stage 7 — `Media Prep (Japanese-Only & Browser-Safe)`:**
   - Now that embedded subs have been extracted & used for sync, inspect `ffprobe` streams:
     - **Always strip non-Japanese / English dub audio tracks** when `audio_streams > 1` (selecting main Japanese dialogue track while explicitly penalizing `"commentary"` / `"audio description"` / `"visual impaired"` / `"ad"`!).
     - **Audio-only safe:** uses `-map 0:v:0? -map 0:<jpn_idx>` (note `?` optional video stream, skipping attached MJPEG cover streams via `-map 0:V:0?` uppercase `V`!).
     - **Browser-safe codecs:** `-c:v copy` for H.264/HEVC/VP9/AV1 in MKV/MP4; transmux/transcode legacy containers (`.avi`, `.ts`, `.flv`, `.wmv`) into `.mkv`/`.mp4` (copying H.264/HEVC video if already modern, else fast H.264 encode) and transcode Dolby AC-3/E-AC-3/DTS/TrueHD/WMA → stereo AAC (`aac_at` on macOS, `aac` elsewhere).
   - Pre-generate episode thumbnail `.thumbs/<episode_id>.jpg` (if video) and update OP/ED `.skip_segments.json`.
8. **Stage 8 — `Cloud Offload & Verify` (When R2 Configured):**
   - Fix `curl -g` (`--globoff`) on Unix AND implement chunked 24 MB multipart upload on Windows.
   - Upload **both** the prepared Japanese-only media file **AND** the synced `.srt` subtitle (and `series_meta.json`/`cover.jpg` backup if desired).
   - Verify remote object via `HEAD` (`Content-Length == local_size && size > 0`) **BEFORE** deleting local video/downloads copy.
   - If upload fails, keep local file intact, mark Stage 8 `Failed` with exact HTTP/curl error, and surface 1-click **"Retry R2 Offload"** in the UI!
9. **Stage 9 — `Catalogued & Ready`:**
   - Atomic `rescan()`, refresh library + comprehension version counter (`library_rev += 1` so UI auto-refreshes 5-Brain meters immediately!), preserve full job receipt in `jobs.json`.

---

### Pillar 3: "See Through the Liquid Glass" Transparent UI (`#v-seed` & Global Pill)

Every layer of the seeding & cataloging engine becomes visually inspectable in Sango's native **Liquid Glass** aesthetic — zero hidden failures, zero vanishing jobs, zero guesswork:

1. **Per-Job Liquid Glass Pipeline Card (`#seed-list`):**
   - **Header:** Poster thumbnail (as soon as AniList resolves!), canonical anime title + raw torrent/upload name subtitle, overall status pill (`Active`, `Needs Attention`, `Ready`, `Paused`, `Failed`), and quick actions (`Open in Anime`, `Inspect Glass`, `Retry Failed`, `Pause/Resume`, `Remove`).
   - **9-Stage Luminous Glass Pipeline Rail:**
     `[1 Acquire] → [2 Verify] → [3 Identify] → [4 Subs] → [5 Sync] → [6 Tokenize] → [7 Prep] → [8 R2] → [9 Ready]`
     - Each pill reflects live stage state (pulsing glass shimmer = running with `%`, emerald = done + duration, amber = partial/warning with count e.g. `22/24`, rose = failed) — clicking any stage jumps straight to its diagnostic details.
   - **Separate Byte-Transfer Meter vs Pipeline Stage Progress:** Download speed, peers, seeds, and window progress (`Window 3/12 · 2.4 / 9.4 GB`) stay cleanly visible and are **never** overwritten by `ingest_jobs` or falsely labeled `"Searching DHT..."` during R2 upload!
2. **Expandable "Look Through the Glass" X-Ray Inspector (Per Job):**
   - **Tab A — Token & Identity Breakdown:** Displays color-coded glass chips for every token parsed from the release name (`Group: EMBER`, `Title: Mushoku Tensei`, `Season: 1`, `Part: 2`, `Extras: +SP`, `Codec: x265 10bit`, `Audio: Dual DDP`), the matched **AniList Franchise Graph** (`Mushoku Tensei: Jobless Reincarnation` · `無職転生` · 2 cours mapped), and an inline **"Fix Series / Season Override"** picker that re-runs identification cleanly.
   - **Tab B — Per-Episode Matrix:** Scrollable translucent table of every file in the torrent/upload:
     - `File` (original path → canonical `S01E01` / `Special` / `Skipped NCOP`)
     - `Media` (`JP AAC · 1080p · 23:42 ✓` or `Corrupt EBML ✗`)
     - `Subtitles` (`Jimaku · 312 cues ✓` / `Embedded JP ✓` / `Kitsunekko (Part 2) ✓` / `Missing ⚠`)
     - `Auto-Time` (`Ref-Sub +0.85s · SNR 6.2x ✓` / `VAD Act1 +1.2s, Act2 +3.4s ✓` / `Inconclusive ⚠`)
     - `Tokens` (`1,184 words · 412 unique · Ready ✓`)
     - `Storage` (`R2 Verified · 248 MB ✓` / `Local ✓` / `R2 HTTP 413 ✗`)
     - **Inline per-episode action buttons:** `↻ Retry`, `Remap Ep`, `Pick Sub`, `Re-Sync`, `Re-Tokenize`, `View Error`.
   - **Tab C — Live Event & Engine Log:** Timestamped ring-buffer of every decision, external URL queried, subtitle folder scored, ffmpeg/aria2c stderr snippet, and timing correlation result — filterable by `All / Warnings / Errors`.
3. **Persistent History & Health Tabs in `#v-seed`:**
   - Filter bar: `Active (N)` · `Needs Attention (N)` · `Completed (N)` · `Library Audit & Repair` · `Engine Health (aria2c / ffmpeg / ffprobe / Sudachi / Jimaku / R2)`.
   - Finished jobs remain inspectable in `Completed` (with a `Clear Completed` button) and any partial failure (e.g. 2 episodes missing subs or 1 failed R2 upload) lands in `Needs Attention` with a 1-click **"Fix All Warnings"** button.
4. **Global Activity Pill & Bulk Upload Fixes:**
   - Compact translucent Liquid Glass activity badge in the top nav bar whenever a background torrent, ingest, or R2 upload is running — visible from **any** tab (Anime, YT, Dictionary, Cards), clicking opens `#v-seed` directly to the active job!
   - Fix `#bulk-modal` (`#bu-files-input` accepts all video + audio + subtitle formats), surface per-file upload errors cleanly instead of `catch (e) {}`, and feed bulk uploads into the **exact same `PipelineJob` tracker** so uploaded files get full transparent glass visibility too!

---

## Part 3: Existing Library Audit & Repair Utility

In addition to making all *future* seeding/uploads work end-to-end out of the box, we will include a safe, non-destructive **"Audit & Repair Library"** panel right inside `#v-seed` (also runnable per-series) that inspects existing shows and lets you fix them transparently:
1. **R2 Integrity & Stranded File Check:**
   - Detects stranded local files (like the 11 MHA `[SP01]` MKVs once `curl -g` is fixed) and optionally probes R2 files for valid headers/durations (flagging corrupt objects like `dr-stone-s01-02/ep-12`).
2. **Duplicate / Missing / Unsynced Subtitle Repair:**
   - Flags episodes with missing subtitles (`assassination-classroom` S1 22 eps, `mushoku-tensei-s01-sp` eps 7–24) AND duplicate-hash subtitles (`dr-stone-s01-02`'s 9 duplicate groups!), letting you re-fetch via Jimaku + Sequel-Aware Kitsunekko and run 2-pass R2-capable Auto-Sync with visible delta & SNR!
3. **Library-Wide Sudachi Pre-Tokenization:**
   - Backfills `.tokens/` and the Dictionary Immersion Sentence Index across all existing episodes in one tracked job.
4. **Optional Slug & Metadata Cleanup:**
   - Backfills missing logos/banners (clearing stale 24h negative caches) and repairs missing `.thumbs/`.

---

## Part 4: Phased Stage 2 Development & Verification Plan

| Phase | Scope & Files | Verification Criteria |
|---|---|---|
| **Phase 1: Media Tokenizer & Format Matrix** | New `src/media_parser.rs`; integrate into `src/library.rs` & `src/seeder.rs`; expand video/audio extensions; stable `sXXeYY` IDs w/ legacy `ep-XX` compat; safe recursive scan & non-destructive merge. | `cargo test` suite with **50+ real-world filename test cases** (including all 27 `.torrent` trees from `data/seeder/`, `Spy x Family - S01E01 - Operation Strix`, `Monster - 11 - 511 Kinderheim`, `86 - 01`, `Mob Psycho 100`, `S02P02`, `2x12`, `12.5`, `第05話`, `.avi`/`.mp3`/`.flac`/`.opus`). |
| **Phase 2: Subtitle Engine, Jimaku + Franchise Kitsunekko & 2-Pass Auto-Sync** | Upgrade `src/subs.rs` (encoding detect, clean ASS/SRT parsers, fix `dedupe_rolling_captions` & `"Subtitle"` style bug, 2-pass Act 1+2 R2-capable auto-sync with SNR gate & `.subs_orig/` backup, no `.ass` shadow); upgrade `src/kitsunekko.rs` (AniList franchise relation graph, Jimaku.cc API client, `.zip`/`.7z` support, fixed `season_min_ep`, tree cache). | Unit tests for Shift-JIS/UTF-16/UTF-8, ASS drawings + `"Subtitle"` style, `dedupe_rolling_captions` silence gap, multi-cour mapping (`Dr. STONE`, `Mushoku Tensei`, `Assassination Classroom`, `Firefly Wedding`), and synthetic offset + split-eyecatch auto-sync recovery. |
| **Phase 3: Unified Pipeline State Machine & Crash-Safe Seeder** | New `src/pipeline.rs`; refactor `src/seeder.rs` & `src/cloud_sync.rs` (single coordinator mutex, atomic `jobs.json` + `.bak`, `curl -g` `--globoff`, Windows MPU, `ffprobe` container verification, JP-only dub stripping, eager logo/banner prefetch, `--rpc-save-upload-metadata=false`, `aria2c.log`, non-R2 & crash recovery). | Pipeline state-machine unit tests (crash mid-offload recovery, non-R2 batch completion, corrupt container rejection, `curl -g` bracket filename test, zero `let _ =` error swallowing on critical paths). |
| **Phase 4: Eager Sudachi Tokenization & Immersion Index** | Hook Stage 6 into `src/pipeline.rs` + `src/server.rs` (disk-backed `.tokens/<ep_id>.json`, fix `ep_lemma_cache` cold-boot poisoning & invalidation, build balanced Dictionary Immersion Sentence index, bump `library_rev`). | Verify new episode appears in `/api/anime/comprehension`, `/api/subtitles/...`, and `/api/dict/examples` immediately on ingest completion without page reload. |
| **Phase 5: Liquid Glass Transparent UI & API Endpoints** | Add `/api/pipeline/jobs`, `/api/pipeline/jobs/{id}/retry`, `/api/pipeline/jobs/{id}/remap`, `/api/pipeline/audit` in `src/server.rs`; overhaul `#v-seed`, add Global Glass Activity Pill, X-Ray Inspector drawer, and fix `#bulk-modal` in `src/ui.html`. | Live visual & interactive verification in Chrome across desktop + mobile: watch a real job traverse all 9 stages, inspect tokens/sync telemetry/errors, test 1-click stage retry & remap. |
| **Phase 6: Live Library Repair & End-to-End Smoke Test** | Build release `./kiku`, restart live server (preserving `cloudflared` tunnel), run `cargo test --release`, verify live endpoints and test repair scan on existing `media/`. | All unit tests green, `local_root=200`, `worker_health=200`, zero silent failures in `aria2c` / pipeline logs. |

---

## Key Design Decisions for Your Input Before Stage 2

Please confirm or adjust these 4 preferences before we begin **Stage 2 (DEVELOPMENT)**:

1. **Jimaku.cc API Key (Optional):** Adding native **Jimaku.cc** alongside Kitsunekko dramatically improves Japanese subtitle hit rates for modern (2024–2026) and multi-cour anime (searching directly by AniList ID). Should we add an optional **"Jimaku API Key"** field in Settings (stored in gitignored `data/secrets.json`) and fall back seamlessly to Franchise-Aware Kitsunekko when unset? *(Recommended: Yes)*
2. **Creditless OP/ED & Extra Files (`NCOP`, `NCED`, `Trailer`, `CM`):** Should the tokenizer classify `NCOP`/`NCED`/`Trailer`/`CM` as `Extra` and **skip uploading/cataloguing them by default** (while keeping them visible in the Glass Inspector with a 1-click "Include" toggle), while still cataloguing real `OVA` / `Movie` / `Special` episodes? *(Recommended: Yes — prevents clutter like the 11 MHA NCOP/NCED files)*
3. **Strip English Dub Audio Automatically Before R2 Offload:** For dual-audio files where Japanese is already Track 0 (`AAC`/`Opus`) + English Dub is Track 1, should Stage 7 **always losslessly strip the non-Japanese audio track(s)** (`-c:v copy -c:a copy`, ~0.8s per episode) so we **never** host English dubs on R2 and save ~25–35% R2 storage? *(Recommended: Yes — aligns with your earlier preference)*
4. **Existing Library Cleanup (`dr-stone-s01-02`, `mushoku-tensei-s01-sp`, duplicate Dr. STONE subs, missing S1 Assassination Classroom subs):** Once Stage 2 is built, would you like the new **"Audit & Repair Library"** tool to run as an opt-in button in the UI (dry-run preview first, then 1-click repair), rather than silently mutating existing folders on boot? *(Recommended: Yes — 100% transparent)*
