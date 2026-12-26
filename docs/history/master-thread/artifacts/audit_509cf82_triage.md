# Sango `509cf82` Audit Triage & Repair Plan (114 Findings)

> [!IMPORTANT]
> **Audit Signal Quality:** Exceptionally high — **95 / 114** reproduced with deterministic harnesses and exact line pointers; **19 / 114** verified source traces. Nearly all **22 P1** bugs collapse into **4 structural root-cause clusters** that can be fixed cleanly in parallel without scattered band-aids.

---

## Wave 1 — All 22 P1s (Protect Files, Account Boundaries & Saved Work)

### Cluster 1A: File, Library & Ingest Safety (10 P1s)
| ID | Area | Defect | Primary Files |
|---|---|---|---|
| **SG-001** | Library | Equal-size `01.srt` collision erased on auto series merge | [library.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L816-L1087) |
| **SG-002** | Library | Series merges delete `.oracle/` overrides, unhandled files & failed writes | [library.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/library.rs#L743-L961) |
| **SG-003** | Ingest | Bulk folder upload drops season (`S02/01.mkv` overwrites `S01/01.mkv`) | [routes_library_session.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_library_session.rs#L1260-L1333) |
| **SG-004** | Ingest | Partial download window marks failed copy as offloaded & deletes source | [seeder.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L1300-L1490), [pipeline_runner.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/pipeline_runner.rs#L2577-L2593) |
| **SG-005** | Ingest | Seeder unlinks existing local episode before replacement succeeds | [seeder.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L1286-L1293) |
| **SG-015** | Ingest | Episode-specific upload sends whole multi-file batch to one episode | [body.html](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/body.html#L1211), [nav_engine.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/utilities/nav_engine.js#L4186-L4200), [routes_library_session.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_library_session.rs#L1581-L1625) |
| **SG-016** | Ingest | Invalid/empty subtitle overwrites working track before parsing | [routes_library_session.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_library_session.rs#L1606-L1638), [subs.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/subs.rs#L652) |
| **SG-017** | Ingest | Subtitle matcher falls back across seasons (`S02E01` → `S01E01`) | [routes_library_session.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_library_session.rs#L1533-L1591) |
| **SG-018** | Ingest | Whole-queue save in seeder overwrites user pause / new import | [seeder.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/seeder.rs#L408-L2947) |
| **SG-019** | Ingest | 81st pipeline job evicts active non-terminal work | [pipeline.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/pipeline.rs#L953-L992) |

### Cluster 1B: Account-Scoped Generation Tokens (5 P1s)
> One unified `acctGen` + captured `acctId` primitive across all async writes/caches eliminates all 5 at once.

| ID | Area | Defect | Primary Files |
|---|---|---|---|
| **SG-006** | Identity | Queued `setWordStatus` PUTs sent under next profile after switch | [core_vocab.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/engines/core_vocab.js#L386-L1412) |
| **SG-007** | Cards/Anki | In-flight Anki sync writes previous profile's cards to next profile | [anki_sync.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/utilities/anki_sync.js#L608-L633) |
| **SG-008** | Identity | Late subtitle GET responses poison next profile's 5-min cache | [core_vocab.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/engines/core_vocab.js#L401-L515) |
| **SG-009** | Knowledge | Unowned attention queue attributes prior learner's exposures to next learner | [subtitles_dict.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/utilities/subtitles_dict.js#L3926-L3948), [accounts_onboarding.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/features/accounts_onboarding.js#L1183) |
| **SG-010** | Grammar | Delayed grammar detail fetch promotes words onto next profile | [grammar_book.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/features/grammar_book.js#L2990-L3095) |

### Cluster 1C: Durable Persistence, Cloud Conflict & Anki Identity (4 P1s)
| ID | Area | Defect | Primary Files |
|---|---|---|---|
| **SG-011** | Persistence | Multi-machine cloud PUTs blindly overwrite newer snapshots (no revision/ETag) | [mod.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/mod.rs#L1986-L3926), [index.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/cloud/kiku-worker/src/index.js#L41) |
| **SG-012** | Persistence | Failed `write_profile` still mutates memory & returns HTTP 200 | [mod.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/mod.rs#L1173-L1298), [routes_library_session.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_library_session.rs#L1791), [routes_anki.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_anki.rs#L227-L269) |
| **SG-013** | Persistence | Cloud merge revives deleted playlists & demoted words (no tombstones/timestamps) | [cloud_sync.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/cloud_sync.rs#L266-L374) |
| **SG-014** | Cards/Anki | Anki import links queued card by word alone, risking overwriting unrelated note | [routes_anki.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_anki.rs#L118-L155), [anki_sync.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/utilities/anki_sync.js#L1369) |

### Cluster 1D: Watch-Time Session Accounting (3 P1s)
| ID | Area | Defect | Primary Files |
|---|---|---|---|
| **SG-020** | Player | `toggl_min_seconds >= 60` drops every 45s checkpoint → 0 min logged for whole episode | [subtitles_dict.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/utilities/subtitles_dict.js#L3300-L3369), [mod.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/mod.rs#L1465-L1559) |
| **SG-021** | Player | Sync/midnight splits reuse `session_id` across history rows; deleting one deletes both | [mod.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/mod.rs#L1464-L1615), [routes_library_session.rs](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_library_session.rs#L2048) |
| **SG-022** | Player | Failed checkpoint clears local accrued seconds immediately, losing watched time | [subtitles_dict.js](file:///Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/utilities/subtitles_dict.js#L3363-L3400) |

---

## Wave 2 — High-Impact P2s (Grouped by Domain)

1. **Verification & Harness Honesty (5 P2s: `SG-028`..`SG-032`)**
   - `http.mjs` hangs on truncated sockets, hides 4/5 `503`s in perf batches, and passes corrupt gzip; `sango-eval.mjs` passes empty 500 token arrays & exits 0 in JSON mode; `audit_grammar_precision.mjs` counts missing LLM verdicts as passes.
2. **Japanese Brain, Parser & Grammar Accuracy (14 P2s: `SG-033`..`SG-045`, `SG-044`..`SG-045`)**
   - Laughter filter hides `キー`/`バー`/`もも` (`morph.rs`); Romaji `nn` turns `minna` → `みんあ` (`search_compound.rs`); grammar negative guards miss prefix matches like `出来損ない` (`bake_grammar_oracle.mjs`, `grammar.rs`, `build_grammar_corpus.mjs`); stale `OnceLock` compiled rules (`grammar_spans.rs`); `extractCueWords` checks `auto_ignore` instead of `ignore`/`annotation`; `vocabPurple` undefined ReferenceError (`subtitles_dict.js`); dictionary failed lookup/pagination freeze/deep-link race (`dict_studio.js`); grammar jump offset bug & out-of-order rating race (`grammar_book.js`).
3. **Player, Subtitles & ImmersionTube Correctness (17 P2s: `SG-080`..`SG-096`)**
   - Plain `/watch/` resets resume position (`Number(null) === 0`); suffix HTTP range `bytes=-100` returns start of file (`media.rs`); short overlapping cues blank longer active lines (`subtitles_dict.js`, `youtube_player.js`, `skip_boot.js`); manual subtitle upload writes incompatible v6 cache (`routes_library_session.rs`); WebVTT dedupe drops repeated lines in 150–350ms gaps (`subs.rs`); rapid A→B episode/subtitle race; ImmersionTube emits 46+ completion flags per 1-hour video & ignores `?t=` timestamp.
4. **Cards, Anki, DMs, Watch Party & Arena (29 P2s: `SG-046`..`SG-075`, `SG-027`)**
   - Anki audio cards dropped from maturity sync (`SG-050`), failed media converts audio card to text (`SG-051`), duplicate notes on retry (`SG-048`/`SG-049`), late autosave overwrites newer draft (`SG-046`); DM grammar share silently dropped (`SG-058`), IME Enter submits unfinished JP (`SG-056`), failed DM send erases draft (`SG-055`), sent DMs invisible (`SG-060`), Draw & Guess `ビル`==`ビール` (`SG-063`) & hint timer skip (`SG-064`); Watch Party late pulse drags user back (`SG-061`); Arena live Day-1 growth dropped (`SG-069`), UTC Night Owl (`SG-070`), Sunday Y-jump (`SG-073`), tied mobile avatars (`SG-074`); Toggl duplicate entries (`SG-027`); TQL double-counted review retries (`SG-075`).
5. **Shell, Performance & Library Scaling (9 P2s: `SG-023`..`SG-026`, `SG-076`..`SG-079`)**
   - Blocked `localStorage` crashes boot (`SG-023`); keep-alive 43ms latency (Nagle/TCP_NODELAY — `SG-024`); mobile toolbar swipe reorders instead of scrolling (`SG-025`); release bundle over 650/750 KiB (`SG-026`); `Monster Musume` → `Monster` auto-match (`SG-076`); 1,000-title search rebuilds 14k DOM nodes per keystroke (`SG-077`); bulk finalize & Engine Attention filter (`SG-078`, `SG-079`).

---

## Wave 3 — All 18 P3s (`SG-097`..`SG-114`)
- Quick, surgical polish wins: Settings close always opening YouTube (`SG-098`), bare `/settings` subtab (`SG-097`), Autopilot toolbar order (`SG-099`), `Alt+4` landing in DMs (`SG-100`), R2 >20k object pagination (`SG-101`), Grammar Cinema undefined `--p`/`--surface` vars (`SG-103`), `運転手` matching `運ぶ` (`SG-104`), `/atlas` & `/forge` reload routes (`SG-106`), `257 as u8` grade wrap (`SG-107`), `explorer.exe` on macOS (`SG-109`), `1080p` sorting as ep 1080 (`SG-110`), unfamiliar upload preview saying `My Hero Academia` (`SG-111`), Skip Intro `TypeError` & final outro toast (`SG-112`, `SG-113`), subtitle transition touching all rows (`SG-114`).
