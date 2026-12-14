//! Zero-Latency `.oracle/` Contextual Sidecar Engine (ROADMAP Section 6 · Phase C)
//!
//! Stores offline AI Teacher contextual disambiguations and intra-episode break-cut timing
//! markers at `media/<anime_id>/.oracle/<ep_id>.json`.
//!
//! Design invariants:
//!   - ZERO runtime API latency: plain local JSON loaded once per episode (`~5µs` stat miss when absent).
//!   - Re-sync resilient: overrides match on normalized `(cue_text, surface)` so 2-pass audio
//!     retiming shifts never invalidate contextual linguistic disambiguations.
//!   - Single source of truth: applied identically to BOTH live subtitle playback (`/api/subtitles/...`)
//!     AND `.tokens/<ep_id>.json` Word-Map/Example baking (`tokenize_and_cache_episode`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::morph::MorphToken;

pub const ORACLE_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OracleOverride {
    /// Original dialogue cue text (matched after whitespace normalization so re-sync never breaks it).
    pub cue_text: String,
    /// Exact token surface to override within the cue (e.g. `"何か"`, `"好き"`, `"あった"`, `"小浜"`).
    pub surface: String,
    /// Optional replacement canonical lemma (if non-empty).
    #[serde(default)]
    pub lemma: String,
    /// Optional replacement contextual hiragana reading (if non-empty, e.g. `"なんか"`, `"ずき"`).
    #[serde(default)]
    pub reading: String,
    /// Optional replacement POS (if non-empty, e.g. `"固有名詞"`, `"動詞"`, `"副詞"`).
    #[serde(default)]
    pub pos: String,
    /// Optional explicit ignore override (e.g. `Some(true)` for show-specific proper names).
    #[serde(default)]
    pub ignore: Option<bool>,
    /// Short machine tag explaining why `.oracle/` intervened (e.g. `"contextual_reading"`, `"homograph_sense"`, `"proper_name"`, `"user_flag"`).
    #[serde(default)]
    pub reason: String,
    /// Optional short English/JP gloss hint surfaced in the hover popup.
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct OracleTimingMarker {
    pub cue_idx: usize,
    pub start_secs: f64,
    pub gap_secs: f64,
    /// e.g. `"eyecatch_break_candidate"`
    #[serde(default)]
    pub kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EpisodeOracle {
    #[serde(default = "default_oracle_version")]
    pub version: u32,
    #[serde(default)]
    pub anime_id: String,
    #[serde(default)]
    pub episode_id: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub generated_at: String,
    #[serde(default)]
    pub overrides: Vec<OracleOverride>,
    #[serde(default)]
    pub timing_markers: Vec<OracleTimingMarker>,
    /// Fast in-memory index: normalized cue_text -> slice indices into `overrides`.
    #[serde(skip)]
    by_cue: HashMap<String, Vec<usize>>,
}

fn default_oracle_version() -> u32 {
    ORACLE_SCHEMA_VERSION
}

/// Normalize cue text for resilient matching across minor subtitle spacing/line-break edits.
pub fn normalize_cue_key(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn episode_oracle_path(media_root: &Path, anime_id: &str, episode_id: &str) -> PathBuf {
    media_root
        .join(anime_id)
        .join(".oracle")
        .join(format!("{}.json", episode_id))
}

impl EpisodeOracle {
    pub fn build_index(&mut self) {
        self.by_cue.clear();
        for (idx, ov) in self.overrides.iter().enumerate() {
            let key = normalize_cue_key(&ov.cue_text);
            if !key.is_empty() && !ov.surface.is_empty() {
                self.by_cue.entry(key).or_default().push(idx);
            }
        }
    }

    /// Applies any matching `.oracle/` contextual overrides onto `tokens` for `cue_text`.
    /// Returns the number of tokens modified and per-token optional `(reason, note)` metadata.
    pub fn apply_to_tokens(
        &self,
        cue_text: &str,
        tokens: &mut [MorphToken],
    ) -> (usize, Vec<Option<(&str, &str)>>) {
        let mut notes: Vec<Option<(&str, &str)>> = vec![None; tokens.len()];
        if self.by_cue.is_empty() {
            return (0, notes);
        }
        let key = normalize_cue_key(cue_text);
        let Some(indices) = self.by_cue.get(&key) else {
            return (0, notes);
        };
        let mut applied = 0usize;
        for &ov_idx in indices {
            let ov = &self.overrides[ov_idx];
            for (ti, tok) in tokens.iter_mut().enumerate() {
                if tok.annotation || tok.surface != ov.surface {
                    continue;
                }
                let mut touched = false;
                if !ov.lemma.is_empty() && tok.lemma != ov.lemma {
                    tok.lemma = ov.lemma.clone();
                    touched = true;
                }
                if !ov.reading.is_empty() && tok.reading != ov.reading {
                    tok.reading = ov.reading.clone();
                    touched = true;
                }
                if !ov.pos.is_empty() {
                    if ov.pos == "固有名詞" {
                        tok.pos = "名詞".into();
                        tok.sub_pos = "固有名詞".into();
                        tok.ignore = true;
                        tok.content = false;
                        touched = true;
                    } else if tok.pos != ov.pos {
                        tok.pos = ov.pos.clone();
                        touched = true;
                    }
                }
                if let Some(ign) = ov.ignore {
                    if tok.ignore != ign {
                        tok.ignore = ign;
                        tok.content = !ign;
                        touched = true;
                    }
                }
                if touched {
                    applied += 1;
                    notes[ti] = Some((ov.reason.as_str(), ov.note.as_str()));
                }
            }
        }
        (applied, notes)
    }
}

/// Fast zero-allocation miss path: returns `None` immediately when no `.oracle/<ep_id>.json` exists.
pub fn load_episode_oracle(media_root: &Path, anime_id: &str, episode_id: &str) -> Option<EpisodeOracle> {
    let p = episode_oracle_path(media_root, anime_id, episode_id);
    if !p.is_file() {
        return None;
    }
    let raw = fs::read_to_string(&p).ok()?;
    let mut oracle: EpisodeOracle = serde_json::from_str(&raw).ok()?;
    if oracle.version == 0 || oracle.version > ORACLE_SCHEMA_VERSION {
        return None;
    }
    oracle.build_index();
    Some(oracle)
}

/// Atomically writes `media/<anime_id>/.oracle/<ep_id>.json`.
#[allow(dead_code)]
pub fn save_episode_oracle(media_root: &Path, oracle: &EpisodeOracle) -> Result<PathBuf, String> {
    let p = episode_oracle_path(media_root, &oracle.anime_id, &oracle.episode_id);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create .oracle dir failed: {}", e))?;
    }
    let tmp = p.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(oracle).map_err(|e| format!("serialize oracle failed: {}", e))?;
    fs::write(&tmp, body).map_err(|e| format!("write oracle tmp failed: {}", e))?;
    fs::rename(&tmp, &p).map_err(|e| format!("rename oracle failed: {}", e))?;
    Ok(p)
}

#[derive(Debug, Clone, Serialize)]
pub struct OracleShowSummary {
    pub anime_id: String,
    pub episodes: usize,
    pub overrides: usize,
    pub timing_markers: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct OracleLibrarySummary {
    pub ok: bool,
    pub shows: usize,
    pub episodes: usize,
    pub overrides: usize,
    pub timing_markers: usize,
    pub per_show: Vec<OracleShowSummary>,
}

/// Scans `media/*/.oracle/*.json` for live `/api/eval/oracle` & Engine CLI telemetry.
pub fn scan_library_oracle_stats(media_root: &Path) -> OracleLibrarySummary {
    let mut per_show: Vec<OracleShowSummary> = Vec::new();
    let mut total_eps = 0usize;
    let mut total_ov = 0usize;
    let mut total_tm = 0usize;

    if let Ok(rd) = fs::read_dir(media_root) {
        let mut slugs: Vec<String> = rd
            .flatten()
            .filter(|e| e.path().is_dir())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        slugs.sort();
        for slug in slugs {
            let odir = media_root.join(&slug).join(".oracle");
            if !odir.is_dir() {
                continue;
            }
            let mut s_eps = 0usize;
            let mut s_ov = 0usize;
            let mut s_tm = 0usize;
            if let Ok(ord) = fs::read_dir(&odir) {
                for f in ord.flatten() {
                    if f.path().extension().and_then(|x| x.to_str()) != Some("json") {
                        continue;
                    }
                    if let Ok(raw) = fs::read_to_string(f.path()) {
                        if let Ok(o) = serde_json::from_str::<EpisodeOracle>(&raw) {
                            s_eps += 1;
                            s_ov += o.overrides.len();
                            s_tm += o.timing_markers.len();
                        }
                    }
                }
            }
            if s_eps > 0 {
                total_eps += s_eps;
                total_ov += s_ov;
                total_tm += s_tm;
                per_show.push(OracleShowSummary {
                    anime_id: slug,
                    episodes: s_eps,
                    overrides: s_ov,
                    timing_markers: s_tm,
                });
            }
        }
    }

    OracleLibrarySummary {
        ok: true,
        shows: per_show.len(),
        episodes: total_eps,
        overrides: total_ov,
        timing_markers: total_tm,
        per_show,
    }
}

/// Non-blocking background hook triggered automatically by the Engine pipeline whenever
/// new episodes finish Stage 3 tokenization (or manual subtitle upload).
/// Deduplicated per series so concurrent uploads never spawn duplicate Gemini batches.
pub fn spawn_background_oracle_bake(app_root: &Path, anime_id: &str) {
    let script = app_root.join("scripts").join("sango-golden-eval.mjs");
    let secrets = app_root.join("data").join("secrets.json");
    if !script.is_file() || !secrets.is_file() || anime_id.is_empty() {
        return;
    }
    static IN_FLIGHT: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    let set = IN_FLIGHT.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()));
    {
        let mut g = set.lock().unwrap();
        if !g.insert(anime_id.to_string()) {
            return;
        }
    }
    let root = app_root.to_path_buf();
    let aid = anime_id.to_string();
    std::thread::spawn(move || {
        // Give the server 2s to settle state before querying localhost /api/state
        std::thread::sleep(std::time::Duration::from_secs(2));
        let _ = std::process::Command::new("node")
            .arg(root.join("scripts").join("sango-golden-eval.mjs"))
            .arg("bake-oracle")
            .arg("--show")
            .arg(&aid)
            .arg("--only-missing")
            .current_dir(&root)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        // Also catalogue Golden Oracle grammar scenes incrementally for this series when available
        run_grammar_oracle_cataloguer(&root, &aid, None);
        if let Some(s) = IN_FLIGHT.get() {
            s.lock().unwrap().remove(&aid);
        }
    });
}

fn run_grammar_oracle_cataloguer(app_root: &Path, anime_id: &str, ep_id: Option<&str>) {
    let script = app_root.join("scripts").join("bake_grammar_oracle.mjs");
    let secrets = app_root.join("data").join("secrets.json");
    let corpus = app_root.join("data").join("grammar_corpus.json");
    if !script.is_file() || !secrets.is_file() || !corpus.is_file() || anime_id.is_empty() {
        return;
    }
    let mut cmd = std::process::Command::new("node");
    cmd.arg(&script)
        .arg("--anime")
        .arg(anime_id);
    if let Some(ep) = ep_id.filter(|e| !e.trim().is_empty()) {
        cmd.arg("--ep").arg(ep.trim());
    }
    let _ = cmd
        .current_dir(app_root)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
}

/// Non-blocking background hook to incrementally catalogue Golden Oracle grammar scenes into
/// `data/grammar_oracle.json` (`scripts/bake_grammar_oracle.mjs --anime <id> [--ep <ep>]`).
/// Silently no-ops when the script, corpus, or `data/secrets.json` is unavailable, and deduplicates
/// concurrent requests per `(anime_id, ep_id)`.
#[allow(dead_code)]
pub fn spawn_background_grammar_oracle_bake(app_root: &Path, anime_id: &str, ep_id: Option<&str>) {
    let script = app_root.join("scripts").join("bake_grammar_oracle.mjs");
    let secrets = app_root.join("data").join("secrets.json");
    let corpus = app_root.join("data").join("grammar_corpus.json");
    if !script.is_file() || !secrets.is_file() || !corpus.is_file() || anime_id.is_empty() {
        return;
    }
    let key = match ep_id.filter(|e| !e.trim().is_empty()) {
        Some(ep) => format!("{}::{}", anime_id, ep.trim()),
        None => anime_id.to_string(),
    };
    static GRAMMAR_IN_FLIGHT: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    let set = GRAMMAR_IN_FLIGHT.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()));
    {
        let mut g = set.lock().unwrap();
        if !g.insert(key.clone()) {
            return;
        }
    }
    let root = app_root.to_path_buf();
    let aid = anime_id.to_string();
    let eid = ep_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    std::thread::spawn(move || {
        run_grammar_oracle_cataloguer(&root, &aid, eid.as_deref());
        if let Some(s) = GRAMMAR_IN_FLIGHT.get() {
            s.lock().unwrap().remove(&key);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_tok(surface: &str, lemma: &str, reading: &str, pos: &str) -> MorphToken {
        MorphToken {
            surface: surface.into(),
            lemma: lemma.into(),
            reading: reading.into(),
            pos: pos.into(),
            sub_pos: "一般".into(),
            ignore: false,
            content: true,
            annotation: false,
        }
    }

    #[test]
    fn test_oracle_applies_contextual_reading_homograph_and_proper_name_overrides() {
        let mut oracle = EpisodeOracle {
            version: ORACLE_SCHEMA_VERSION,
            anime_id: "test-show".into(),
            episode_id: "ep-01".into(),
            model: "gemini-3.5-flash-lite".into(),
            generated_at: "2026-12-09T00:00:00Z".into(),
            overrides: vec![
                OracleOverride {
                    cue_text: "（上鳴）何かラッキーじゃね？".into(),
                    surface: "何か".into(),
                    lemma: String::new(),
                    reading: "なんか".into(),
                    pos: String::new(),
                    ignore: None,
                    reason: "contextual_reading".into(),
                    note: "casual なんか".into(),
                },
                OracleOverride {
                    cue_text: "ひどい目にあったねぇ！".into(),
                    surface: "あった".into(),
                    lemma: "遭う".into(),
                    reading: "あった".into(),
                    pos: "動詞".into(),
                    ignore: Some(false),
                    reason: "homograph_sense".into(),
                    note: "to meet with (bad luck)".into(),
                },
                OracleOverride {
                    cue_text: "俺はセッケだ".into(),
                    surface: "セッケ".into(),
                    lemma: "セッケ".into(),
                    reading: "せっけ".into(),
                    pos: "固有名詞".into(),
                    ignore: Some(true),
                    reason: "proper_name".into(),
                    note: "character name".into(),
                },
            ],
            timing_markers: vec![OracleTimingMarker {
                cue_idx: 120,
                start_secs: 690.5,
                gap_secs: 23.0,
                kind: "eyecatch_break_candidate".into(),
            }],
            by_cue: HashMap::new(),
        };
        oracle.build_index();

        // 1. Contextual reading override (resilient to whitespace changes!)
        let mut toks1 = vec![mk_tok("何か", "何か", "なにか", "名詞"), mk_tok("ラッキー", "ラッキー", "らっきー", "名詞")];
        let (n1, notes1) = oracle.apply_to_tokens("（上鳴）何かラッキーじゃね？  ", &mut toks1);
        assert_eq!(n1, 1);
        assert_eq!(toks1[0].reading, "なんか");
        assert_eq!(notes1[0], Some(("contextual_reading", "casual なんか")));

        // 2. Contextual homograph override (`ある` -> `遭う`)
        let mut toks2 = vec![mk_tok("あった", "ある", "あった", "動詞")];
        toks2[0].ignore = true;
        let (n2, _) = oracle.apply_to_tokens("ひどい目にあったねぇ！", &mut toks2);
        assert_eq!(n2, 1);
        assert_eq!(toks2[0].lemma, "遭う");
        assert!(!toks2[0].ignore);

        // 3. Proper name override marks `固有名詞` + `ignore: true`
        let mut toks3 = vec![mk_tok("セッケ", "セッケ", "せっけ", "名詞")];
        let (n3, _) = oracle.apply_to_tokens("俺はセッケだ", &mut toks3);
        assert_eq!(n3, 1);
        assert_eq!(toks3[0].sub_pos, "固有名詞");
        assert!(toks3[0].ignore);

        // 4. Unrelated cue stays untouched
        let mut toks4 = vec![mk_tok("何か", "何か", "なにか", "名詞")];
        let (n4, _) = oracle.apply_to_tokens("何か食べる？", &mut toks4);
        assert_eq!(n4, 0);
        assert_eq!(toks4[0].reading, "なにか");
    }

    #[test]
    fn test_oracle_atomic_save_load_and_library_stats() {
        let tmp = std::env::temp_dir().join(format!("sango_oracle_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        // Fast miss path when absent
        assert!(load_episode_oracle(&tmp, "demo", "ep-01").is_none());

        let oracle = EpisodeOracle {
            version: ORACLE_SCHEMA_VERSION,
            anime_id: "demo".into(),
            episode_id: "ep-01".into(),
            model: "gemini-3.5-flash-lite".into(),
            generated_at: "2026-12-09T00:00:00Z".into(),
            overrides: vec![OracleOverride {
                cue_text: "イタズラ好きな子".into(),
                surface: "好き".into(),
                lemma: String::new(),
                reading: "ずき".into(),
                pos: String::new(),
                ignore: None,
                reason: "rendaku_reading".into(),
                note: "rendaku ずき".into(),
            }],
            timing_markers: vec![],
            by_cue: HashMap::new(),
        };
        save_episode_oracle(&tmp, &oracle).expect("save oracle");
        let loaded = load_episode_oracle(&tmp, "demo", "ep-01").expect("load oracle");
        assert_eq!(loaded.overrides.len(), 1);
        let mut toks = vec![mk_tok("好き", "好き", "すき", "形容動詞")];
        let (cnt, _) = loaded.apply_to_tokens("イタズラ好きな子", &mut toks);
        assert_eq!(cnt, 1);
        assert_eq!(toks[0].reading, "ずき");

        let stats = scan_library_oracle_stats(&tmp);
        assert_eq!(stats.shows, 1);
        assert_eq!(stats.episodes, 1);
        assert_eq!(stats.overrides, 1);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_grammar_oracle_bake_hook_noop_when_prereqs_missing() {
        let tmp = std::env::temp_dir().join(format!("sango_grammar_hook_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).expect("create tmp");
        // Must silently no-op (no panic, no spawn) when script/secrets/corpus are absent
        spawn_background_grammar_oracle_bake(&tmp, "steins-gate", Some("ep-01"));
        spawn_background_grammar_oracle_bake(&tmp, "", None);
        let _ = fs::remove_dir_all(&tmp);
    }
}
