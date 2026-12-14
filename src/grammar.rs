//! Sango Grammar Brain Engine:
//! - Lazy `OnceLock` loading of `data/grammar_corpus.json` (with graceful empty fallback)
//! - Atomic per-account progression persistence (`profile/grammar_<acct_id>.json`)
//! - Invisible highest-gain pedagogical stream ranking fused with `KnowledgeModel` & corpus rarity
//! - `g+1` watched-clip selection + inline-ruby/speaker cleaning + real Sudachi `MorphAnalyzer` tokenization
//!   with exact UTF-16 character highlight spans (`hl_start`, `hl_end`, `hl_text`)

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use serde::{Deserialize, Serialize};

use crate::dict::{FreqStore, LocalJmDict, LocalNameDict};
use crate::knowledge::{clean_autopilot_sentence, ContinuumEvidence, KnowledgeModel};
use crate::morph::{MorphAnalyzer, MorphToken};
use crate::subs::{self, SubtitleCue};
use crate::vocab::VocabStore;

// ================= CORPUS SCHEMA (matches data/grammar_corpus.json) =================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[allow(dead_code)]
pub struct GrammarCorpusFile {
    #[serde(default)]
    pub schema_version: u32,
    #[serde(default)]
    pub generated_at: String,
    #[serde(default)]
    pub corpus_stats: GrammarCorpusStats,
    #[serde(default)]
    pub constellations: Vec<GrammarConstellation>,
    #[serde(default)]
    pub entries: Vec<GrammarEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[allow(dead_code)]
pub struct GrammarCorpusStats {
    #[serde(default)]
    pub total_entries: usize,
    #[serde(default)]
    pub shows_scanned: usize,
    #[serde(default)]
    pub episodes_scanned: usize,
    #[serde(default)]
    pub total_cues_scanned: usize,
    #[serde(default)]
    pub entries_with_hits: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarConstellation {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub jp: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarMatchers {
    #[serde(default)]
    pub patterns: Vec<String>,
    #[serde(default)]
    pub negative_guards: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarSampleCue {
    #[serde(default)]
    pub anime_id: String,
    #[serde(default)]
    pub show_title: String,
    #[serde(default)]
    pub ep_id: String,
    #[serde(default)]
    pub ep_label: String,
    #[serde(default)]
    pub start_sec: f64,
    #[serde(default)]
    pub end_sec: f64,
    #[serde(default)]
    pub jp: String,
    #[serde(default)]
    pub en: String,
    #[serde(default)]
    pub span_start: Option<usize>,
    #[serde(default)]
    pub span_end: Option<usize>,
    #[serde(default)]
    pub hl_text: String,
    #[serde(default)]
    pub lemmas: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarFallbackExample {
    #[serde(default)]
    pub jp: String,
    #[serde(default)]
    pub en: String,
    #[serde(default)]
    pub hl_text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarEntry {
    pub id: String,
    pub pattern: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub meaning_short: String,
    #[serde(default)]
    pub intuition: String,
    #[serde(default)]
    pub structure: String,
    #[serde(default)]
    pub constellation: String,
    #[serde(default)]
    pub jlpt: String,
    #[serde(default)]
    pub difficulty: u8,
    #[serde(default)]
    pub register: String,
    #[serde(default)]
    pub pedagogical_order: u32,
    #[serde(default)]
    pub near: Vec<String>,
    #[serde(default)]
    pub matchers: GrammarMatchers,
    #[serde(default)]
    pub corpus_hits: u32,
    #[serde(default)]
    pub corpus_shows: u32,
    #[serde(default)]
    pub hits_per_100k: f64,
    #[serde(default)]
    pub rarity_tier: String,
    #[serde(default)]
    pub sample_cues: Vec<GrammarSampleCue>,
    #[serde(default)]
    pub fallback_examples: Vec<GrammarFallbackExample>,
}

// ================= IN-MEMORY INDEXED CORPUS =================

#[derive(Debug, Clone)]
pub struct GrammarCorpus {
    pub entries: Vec<GrammarEntry>,
    pub constellations: Vec<GrammarConstellation>,
    pub index_by_id: HashMap<String, usize>,
    pub max_pedagogical_order: u32,
}

impl GrammarCorpus {
    pub fn from_file_struct(file: GrammarCorpusFile) -> Self {
        let constellations = if file.constellations.is_empty() {
            default_constellations()
        } else {
            file.constellations
        };
        let mut index_by_id = HashMap::with_capacity(file.entries.len());
        let mut max_pedagogical_order = 0u32;
        for (i, e) in file.entries.iter().enumerate() {
            if !e.id.is_empty() {
                index_by_id.insert(e.id.clone(), i);
            }
            if e.pedagogical_order > max_pedagogical_order {
                max_pedagogical_order = e.pedagogical_order;
            }
        }
        if max_pedagogical_order == 0 {
            max_pedagogical_order = file.entries.len().max(1) as u32;
        }
        Self {
            entries: file.entries,
            constellations,
            index_by_id,
            max_pedagogical_order,
        }
    }

    pub fn from_json_str(raw: &str) -> Result<Self, String> {
        let parsed: GrammarCorpusFile = serde_json::from_str(raw)
            .map_err(|e| format!("Invalid grammar corpus JSON: {}", e))?;
        Ok(Self::from_file_struct(parsed))
    }

    pub fn empty_fallback() -> Self {
        Self::from_file_struct(GrammarCorpusFile::default())
    }

    pub fn get(&self, id: &str) -> Option<&GrammarEntry> {
        self.index_by_id.get(id).and_then(|&idx| self.entries.get(idx))
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

pub fn default_constellations() -> Vec<GrammarConstellation> {
    vec![
        GrammarConstellation {
            id: "foundations".into(),
            name: "Foundations & Core Flow".into(),
            jp: "基礎".into(),
            description: "Essential particles, states of being, verb stems, and everyday clause building blocks.".into(),
        },
        GrammarConstellation {
            id: "conditionals".into(),
            name: "Conditionals & Hypotheticals".into(),
            jp: "条件".into(),
            description: "If, when, and hypothetical turning points across natural speech and logic.".into(),
        },
        GrammarConstellation {
            id: "contrast".into(),
            name: "Contrast & Concession".into(),
            jp: "逆接".into(),
            description: "Unexpected outcomes, emotional friction, and nuanced ways of pushing back.".into(),
        },
        GrammarConstellation {
            id: "causation".into(),
            name: "Causation & Reason".into(),
            jp: "理由".into(),
            description: "Why things happened, credit and blame, and inevitable consequences.".into(),
        },
        GrammarConstellation {
            id: "aspect_regret".into(),
            name: "Aspect, Time & Regret".into(),
            jp: "完了・後悔".into(),
            description: "Actions unfolding in time, irreversible completions, preparation, and hindsight.".into(),
        },
        GrammarConstellation {
            id: "spoken".into(),
            name: "Spoken Cadence & Tails".into(),
            jp: "口語".into(),
            description: "Natural dialogue contractions, sentence-ending softeners, and living anime cadence.".into(),
        },
        GrammarConstellation {
            id: "nuance_formal".into(),
            name: "Nuance, Modality & Framing".into(),
            jp: "推量・硬い".into(),
            description: "Inference, obligation, emphasis, and formal or dramatic framing expressions.".into(),
        },
    ]
}

struct CachedCorpusEntry {
    path: PathBuf,
    mtime_secs: u64,
    len_bytes: u64,
    corpus: Arc<GrammarCorpus>,
}

fn corpus_cache() -> &'static RwLock<Option<CachedCorpusEntry>> {
    static CACHE: OnceLock<RwLock<Option<CachedCorpusEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(None))
}

fn file_sig(path: &Path) -> Option<(u64, u64)> {
    let meta = fs::metadata(path).ok()?;
    let mtime_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Some((mtime_secs, meta.len()))
}

/// Loads `data/grammar_corpus.json` lazily once (`OnceLock`) with graceful fallback if missing,
/// and automatically refreshes if the file appears or changes on disk.
pub fn load_corpus(app_root: &Path) -> Arc<GrammarCorpus> {
    let path = app_root.join("data").join("grammar_corpus.json");
    let sig = file_sig(&path);

    if let Ok(r) = corpus_cache().read() {
        if let Some(ref cached) = *r {
            if cached.path == path {
                match sig {
                    Some((mt, len)) if cached.mtime_secs == mt && cached.len_bytes == len && !cached.corpus.is_empty() => {
                        return Arc::clone(&cached.corpus);
                    }
                    None if cached.corpus.is_empty() => {
                        return Arc::clone(&cached.corpus);
                    }
                    _ => {}
                }
            }
        }
    }

    let (corpus, mt, len) = match sig {
        Some((mt, len)) => match fs::read_to_string(&path) {
            Ok(raw) => match GrammarCorpus::from_json_str(&raw) {
                Ok(c) => (Arc::new(c), mt, len),
                Err(_) => (Arc::new(GrammarCorpus::empty_fallback()), mt, len),
            },
            Err(_) => (Arc::new(GrammarCorpus::empty_fallback()), 0, 0),
        },
        None => (Arc::new(GrammarCorpus::empty_fallback()), 0, 0),
    };

    if let Ok(mut w) = corpus_cache().write() {
        *w = Some(CachedCorpusEntry {
            path,
            mtime_secs: mt,
            len_bytes: len,
            corpus: Arc::clone(&corpus),
        });
    }
    corpus
}

// ================= PER-ACCOUNT PROGRESS PERSISTENCE =================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarProgress {
    #[serde(default)]
    pub states: HashMap<String, String>,
    #[serde(default)]
    pub seen_counts: HashMap<String, u32>,
    #[serde(default)]
    pub last_opened_id: String,
    #[serde(default)]
    pub updated_at_ms: u64,
    /// Adaptive Bayesian self-calibration bias in log-odds space (clamped `-2.0..=2.0`).
    /// Nudged smoothly whenever the user marks a point `settled` earlier than predicted or resets one to `unseen`.
    #[serde(default)]
    pub calibration_bias: f64,
    /// Ephemeral sanitized account key used to sync per-account predicted probabilities for calibration.
    #[serde(skip)]
    acct_key: String,
    /// Ephemeral frontier-derived auto-settled entry IDs computed from the user's known-word frontier.
    /// Never serialized to disk; automatically respects explicit `"reading"` / `"unseen"` overrides in `states`.
    #[serde(skip)]
    auto_settled: Arc<RwLock<HashSet<String>>>,
}

impl GrammarProgress {
    pub fn set_auto_settled(&self, ids: HashSet<String>) {
        if let Ok(mut g) = self.auto_settled.write() {
            *g = ids;
        }
    }

    pub fn is_auto_settled(&self, id: &str) -> bool {
        if self.states.contains_key(id) {
            return false;
        }
        self.auto_settled
            .read()
            .map(|g| g.contains(id))
            .unwrap_or(false)
    }

    pub fn state_of(&self, id: &str) -> &'static str {
        match self.states.get(id).map(|s| s.as_str()) {
            Some("settled") => "settled",
            Some("reading") => "reading",
            Some("unseen") => "unseen",
            _ => {
                if self.is_auto_settled(id) {
                    "settled"
                } else {
                    "unseen"
                }
            }
        }
    }

    pub fn settled_count_in(&self, corpus: &GrammarCorpus) -> usize {
        if corpus.is_empty() {
            return self.states.values().filter(|s| s.as_str() == "settled").count();
        }
        corpus
            .entries
            .iter()
            .filter(|e| self.state_of(&e.id) == "settled")
            .count()
    }
}

pub fn normalize_state(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "unseen" => Some("unseen"),
        "reading" => Some("reading"),
        "settled" => Some("settled"),
        _ => None,
    }
}

fn sanitize_account_id(acct_id: &str) -> String {
    let trimmed = acct_id.trim();
    if trimmed.is_empty() {
        return "default".to_string();
    }
    let clean: String = trimmed
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect();
    if clean.is_empty() {
        "default".to_string()
    } else {
        clean
    }
}

pub fn progress_path(app_root: &Path, acct_id: &str) -> PathBuf {
    app_root
        .join("profile")
        .join(format!("grammar_{}.json", sanitize_account_id(acct_id)))
}

fn grammar_io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn last_predicted_probs_cache() -> &'static RwLock<HashMap<String, HashMap<String, f64>>> {
    static CACHE: OnceLock<RwLock<HashMap<String, HashMap<String, f64>>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn store_cached_probs(acct_key: &str, probs: HashMap<String, f64>) {
    if acct_key.is_empty() {
        return;
    }
    if let Ok(mut w) = last_predicted_probs_cache().write() {
        if w.len() >= 128 && !w.contains_key(acct_key) {
            w.clear();
        }
        w.insert(acct_key.to_string(), probs);
    }
}

fn lookup_cached_prob(acct_key: &str, grammar_id: &str) -> Option<f64> {
    if acct_key.is_empty() {
        return None;
    }
    last_predicted_probs_cache()
        .read()
        .ok()
        .and_then(|r| r.get(acct_key).and_then(|m| m.get(grammar_id).copied()))
}

/// Applies adaptive Bayesian self-calibration bias in log-odds space when the user explicitly
/// marks a grammar point `settled` (below inferred threshold) or resets a high-`P` point to `unseen`.
pub fn apply_calibration_feedback(prog: &mut GrammarProgress, new_state: &str, p_before: f64) {
    let p = p_before.clamp(0.0, 1.0);
    if new_state == "settled" && p < GRAMMAR_INFERRED_SETTLED_MIN {
        prog.calibration_bias = (prog.calibration_bias + 0.14 * (0.85 - p)).clamp(-2.0, 2.0);
    } else if new_state == "unseen" && p >= 0.75 {
        prog.calibration_bias = (prog.calibration_bias - 0.14 * (p - 0.30)).clamp(-2.0, 2.0);
    }
}

pub fn load_progress_checked(app_root: &Path, acct_id: &str) -> Result<GrammarProgress, String> {
    let path = progress_path(app_root, acct_id);
    let acct_key = sanitize_account_id(acct_id);
    crate::vocab::load_json_checked::<GrammarProgress>(&path)
        .map(|opt| {
            let mut prog = opt.unwrap_or_default();
            prog.calibration_bias = prog.calibration_bias.clamp(-2.0, 2.0);
            prog.acct_key = acct_key;
            prog
        })
        .map_err(|e| format!("Corrupt grammar progress {}: {}", path.display(), e))
}

pub fn load_progress(app_root: &Path, acct_id: &str) -> GrammarProgress {
    match load_progress_checked(app_root, acct_id) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("[grammar] {}", e);
            let mut p = GrammarProgress::default();
            p.acct_key = sanitize_account_id(acct_id);
            p
        }
    }
}

pub fn save_progress_atomic(
    app_root: &Path,
    acct_id: &str,
    progress: &GrammarProgress,
) -> Result<(), String> {
    let path = progress_path(app_root, acct_id);
    crate::vocab::save_json_with_backup(&path, progress)
        .map_err(|e| format!("Failed saving grammar progress {}: {}", path.display(), e))
}

pub fn update_progress(
    app_root: &Path,
    acct_id: &str,
    grammar_id: &str,
    raw_state: &str,
    now_ms: u64,
) -> Result<GrammarProgress, String> {
    let state = normalize_state(raw_state)
        .ok_or_else(|| "Invalid state (expected 'unseen', 'reading', or 'settled')".to_string())?;
    let gid = grammar_id.trim();
    if gid.is_empty() {
        return Err("Missing grammar id".to_string());
    }
    let _guard = grammar_io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut prog = load_progress_checked(app_root, acct_id)?;
    let acct_key = sanitize_account_id(acct_id);
    prog.acct_key = acct_key.clone();

    let prev_explicit = prog.states.get(gid).map(|s| s.as_str());
    if prev_explicit != Some(state) {
        if let Some(p_before) = lookup_cached_prob(&acct_key, gid) {
            apply_calibration_feedback(&mut prog, state, p_before);
        } else if state == "settled" {
            apply_calibration_feedback(&mut prog, state, 0.40);
        } else if state == "unseen" && prev_explicit == Some("settled") {
            apply_calibration_feedback(&mut prog, state, 0.85);
        }
    }

    match state {
        "unseen" => {
            prog.states.insert(gid.to_string(), "unseen".to_string());
            if prog.last_opened_id == gid {
                prog.last_opened_id.clear();
            }
        }
        "reading" => {
            prog.states.insert(gid.to_string(), "reading".to_string());
            prog.last_opened_id = gid.to_string();
            let c = prog.seen_counts.entry(gid.to_string()).or_insert(0);
            *c = c.saturating_add(1);
        }
        "settled" => {
            prog.states.insert(gid.to_string(), "settled".to_string());
            let c = prog.seen_counts.entry(gid.to_string()).or_insert(0);
            *c = c.saturating_add(1);
        }
        _ => {}
    }
    prog.updated_at_ms = now_ms;
    save_progress_atomic(app_root, acct_id, &prog)?;
    Ok(prog)
}

// ================= API RESPONSE PAYLOADS =================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarToken {
    pub surface: String,
    pub lemma: String,
    pub reading: String,
    pub pos: String,
    pub sub_pos: String,
    pub ignore: bool,
    pub content: bool,
    pub annotation: bool,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarNearRef {
    pub id: String,
    pub pattern: String,
    pub meaning_short: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarOracleLessonPayload {
    pub scene_setup: String,
    pub why_here: String,
    pub spotlight_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GrammarOracleRecord {
    #[serde(default)]
    pub grammar_id: String,
    #[serde(default)]
    pub pattern: String,
    #[serde(default)]
    pub anime_id: String,
    #[serde(default)]
    pub ep_id: String,
    #[serde(default)]
    pub start_sec: f64,
    #[serde(default)]
    pub jp: String,
    #[serde(default)]
    pub prev_jp: String,
    #[serde(default)]
    pub next_jp: String,
    #[serde(default)]
    pub scene_setup: String,
    #[serde(default)]
    pub why_here: String,
    #[serde(default)]
    pub spotlight_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct GrammarOracleFile {
    #[serde(default)]
    lessons: HashMap<String, GrammarOracleRecord>,
}

#[derive(Debug, Clone, Default)]
pub struct GrammarOracleStore {
    by_key: HashMap<String, GrammarOracleRecord>,
    by_ep: HashMap<(String, String, String), Vec<GrammarOracleRecord>>,
    by_grammar: HashMap<String, Vec<(String, String)>>,
}

impl GrammarOracleStore {
    pub fn from_json_str(raw: &str) -> Result<Self, String> {
        let parsed: GrammarOracleFile = serde_json::from_str(raw)
            .map_err(|e| format!("Invalid grammar oracle JSON: {}", e))?;
        let mut by_key = HashMap::with_capacity(parsed.lessons.len());
        let mut by_ep: HashMap<(String, String, String), Vec<GrammarOracleRecord>> = HashMap::new();
        let mut by_grammar: HashMap<String, Vec<(String, String)>> = HashMap::new();
        let mut seen_ep: HashSet<(String, String, String)> = HashSet::new();

        for (k, mut rec) in parsed.lessons {
            // Backfill grammar_id/anime_id/ep_id from composite key if missing inside record
            if rec.grammar_id.is_empty() || rec.anime_id.is_empty() || rec.ep_id.is_empty() {
                let parts: Vec<&str> = k.split("::").collect();
                if parts.len() >= 3 {
                    if rec.grammar_id.is_empty() {
                        rec.grammar_id = parts[0].to_string();
                    }
                    if rec.anime_id.is_empty() {
                        rec.anime_id = parts[1].to_string();
                    }
                    if rec.ep_id.is_empty() {
                        rec.ep_id = parts[2].to_string();
                    }
                    if rec.start_sec <= 0.0 && parts.len() >= 4 {
                        if let Ok(t) = parts[3].parse::<f64>() {
                            rec.start_sec = t;
                        }
                    }
                }
            }
            if rec.scene_setup.trim().is_empty()
                && rec.why_here.trim().is_empty()
                && rec.spotlight_note.trim().is_empty()
            {
                continue;
            }
            let canon_key = format!(
                "{}::{}::{}::{:.1}",
                rec.grammar_id,
                rec.anime_id,
                rec.ep_id,
                rec.start_sec.max(0.0)
            );
            by_key.insert(k, rec.clone());
            by_key.entry(canon_key).or_insert_with(|| rec.clone());
            if !rec.grammar_id.is_empty() && !rec.anime_id.is_empty() && !rec.ep_id.is_empty() {
                let ep_key = (rec.grammar_id.clone(), rec.anime_id.clone(), rec.ep_id.clone());
                if seen_ep.insert(ep_key.clone()) {
                    by_grammar
                        .entry(rec.grammar_id.clone())
                        .or_default()
                        .push((rec.anime_id.clone(), rec.ep_id.clone()));
                }
                by_ep.entry(ep_key).or_default().push(rec);
            }
        }
        Ok(Self {
            by_key,
            by_ep,
            by_grammar,
        })
    }

    pub fn is_empty(&self) -> bool {
        self.by_key.is_empty()
    }

    pub fn episodes_for_grammar(&self, grammar_id: &str) -> &[(String, String)] {
        self.by_grammar
            .get(grammar_id)
            .map(|v| v.as_slice())
            .unwrap_or(&[])
    }

    /// Looks up a baked Golden Oracle scene lesson by exact composite key `<gid>::<aid>::<eid>::<start_1dp>`,
    /// falling back gracefully to matching `(grammar_id, anime_id, ep_id)` within `<= 1.0s` or matching cleaned `jp`.
    pub fn lookup(
        &self,
        grammar_id: &str,
        anime_id: &str,
        ep_id: &str,
        start_sec: f64,
        clean_jp: &str,
    ) -> Option<GrammarOracleLessonPayload> {
        if self.by_key.is_empty() || grammar_id.is_empty() || anime_id.is_empty() || ep_id.is_empty() {
            return None;
        }
        let exact_key = format!(
            "{}::{}::{}::{:.1}",
            grammar_id,
            anime_id,
            ep_id,
            start_sec.max(0.0)
        );
        if let Some(rec) = self.by_key.get(&exact_key) {
            return Some(GrammarOracleLessonPayload {
                scene_setup: rec.scene_setup.trim().to_string(),
                why_here: rec.why_here.trim().to_string(),
                spotlight_note: rec.spotlight_note.trim().to_string(),
            });
        }
        let ep_key = (grammar_id.to_string(), anime_id.to_string(), ep_id.to_string());
        let bucket = self.by_ep.get(&ep_key)?;
        // First try exact cleaned JP match, then closest timestamp within <= 1.0s
        let clean_target = clean_jp.trim();
        let mut best_time: Option<(f64, &GrammarOracleRecord)> = None;
        for rec in bucket {
            if !clean_target.is_empty() && !rec.jp.trim().is_empty() {
                if clean_grammar_sentence(&rec.jp) == clean_target {
                    return Some(GrammarOracleLessonPayload {
                        scene_setup: rec.scene_setup.trim().to_string(),
                        why_here: rec.why_here.trim().to_string(),
                        spotlight_note: rec.spotlight_note.trim().to_string(),
                    });
                }
            }
            let dt = (rec.start_sec - start_sec).abs();
            if dt <= 1.0 {
                if best_time.map(|(bd, _)| dt < bd).unwrap_or(true) {
                    best_time = Some((dt, rec));
                }
            }
        }
        best_time.map(|(_, rec)| GrammarOracleLessonPayload {
            scene_setup: rec.scene_setup.trim().to_string(),
            why_here: rec.why_here.trim().to_string(),
            spotlight_note: rec.spotlight_note.trim().to_string(),
        })
    }
}

struct CachedOracleEntry {
    path: PathBuf,
    mtime_secs: u64,
    len_bytes: u64,
    store: Arc<GrammarOracleStore>,
}

fn oracle_cache() -> &'static RwLock<Option<CachedOracleEntry>> {
    static CACHE: OnceLock<RwLock<Option<CachedOracleEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(None))
}

/// Lazily loads `data/grammar_oracle.json` with automatic disk mtime reload (graceful empty fallback if absent).
pub fn load_grammar_oracle(app_root: &Path) -> Arc<GrammarOracleStore> {
    let path = app_root.join("data").join("grammar_oracle.json");
    let sig = file_sig(&path);

    if let Ok(r) = oracle_cache().read() {
        if let Some(ref cached) = *r {
            if cached.path == path {
                match sig {
                    Some((mt, len)) if cached.mtime_secs == mt && cached.len_bytes == len => {
                        return Arc::clone(&cached.store);
                    }
                    None if cached.store.is_empty() => {
                        return Arc::clone(&cached.store);
                    }
                    _ => {}
                }
            }
        }
    }

    let (store, mt, len) = match sig {
        Some((mt, len)) => match fs::read_to_string(&path) {
            Ok(raw) => match GrammarOracleStore::from_json_str(&raw) {
                Ok(s) => (Arc::new(s), mt, len),
                Err(_) => (Arc::new(GrammarOracleStore::default()), mt, len),
            },
            Err(_) => (Arc::new(GrammarOracleStore::default()), 0, 0),
        },
        None => (Arc::new(GrammarOracleStore::default()), 0, 0),
    };

    if let Ok(mut w) = oracle_cache().write() {
        *w = Some(CachedOracleEntry {
            path,
            mtime_secs: mt,
            len_bytes: len,
            store: Arc::clone(&store),
        });
    }
    store
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarExamplePayload {
    pub jp: String,
    pub en: String,
    pub anime_id: String,
    pub ep_id: String,
    pub show_title: String,
    pub ep_label: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub hl_start: Option<usize>,
    pub hl_end: Option<usize>,
    pub hl_text: String,
    pub tokens: Vec<GrammarToken>,
    #[serde(default)]
    pub seen_by_user: bool,
    #[serde(default)]
    pub prev_jp: String,
    #[serde(default)]
    pub prev_en: String,
    #[serde(default)]
    pub next_jp: String,
    #[serde(default)]
    pub next_en: String,
    #[serde(default)]
    pub frame_url: String,
    #[serde(default)]
    pub audio_url: String,
    #[serde(default)]
    pub oracle_lesson: Option<GrammarOracleLessonPayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarLessonPayload {
    pub id: String,
    pub pattern: String,
    pub reading: String,
    pub pattern_tokens: Vec<GrammarToken>,
    pub meaning_short: String,
    pub intuition: String,
    pub structure: String,
    pub constellation: String,
    pub jlpt: String,
    pub register: String,
    pub near: Vec<GrammarNearRef>,
    pub state: String,
    pub examples: Vec<GrammarExamplePayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarSpineItem {
    pub id: String,
    pub pattern: String,
    pub state: String,
    pub constellation: String,
    #[serde(default)]
    pub jlpt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarChapterSummary {
    pub id: String,
    pub label: String,
    pub total: usize,
    pub settled: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarMapNode {
    pub id: String,
    pub pattern: String,
    pub reading: String,
    pub meaning_short: String,
    pub intuition: String,
    pub structure: String,
    pub constellation: String,
    pub jlpt: String,
    pub state: String,
    pub near: Vec<GrammarNearRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarConstellationSummary {
    pub id: String,
    pub name: String,
    pub jp: String,
    pub description: String,
    pub total: usize,
    pub settled: usize,
}

// ================= USER CONTEXT FOR RANKING & TOKENIZATION =================

pub struct UserGrammarContext<'a> {
    pub vocab: &'a VocabStore,
    pub knowledge: &'a KnowledgeModel,
    pub evidence: &'a HashMap<String, ContinuumEvidence>,
    pub jmdict: Option<&'a LocalJmDict>,
    pub jmnedict: Option<&'a LocalNameDict>,
    pub freq: Option<&'a FreqStore>,
    pub morph: Option<&'a MorphAnalyzer>,
    pub watched_shows: HashSet<String>,
    pub watched_episodes: HashSet<(String, String)>,
    /// Exact max watched timestamp (secs) per `(anime_id, ep_id)`. `f64::INFINITY` means completed / unrestricted.
    pub watched_positions: HashMap<(String, String), f64>,
    /// Watched `(anime_id, ep_id)` pairs ordered most-recently-watched first for fast local scene harvesting.
    pub watched_ep_order: Vec<(String, String)>,
    /// Optional local media library root (`<media_root>/<anime_id>/.tokens/<ep_id>.json`).
    pub media_root: Option<PathBuf>,
    /// Optional fallback media filename/stem per `(anime_id, ep_id)` for disk-only `.subs_en/` resolution.
    pub ep_media_stems: HashMap<(String, String), String>,
    /// Optional Golden Oracle grammar scene lesson store (`data/grammar_oracle.json`).
    pub oracle: Option<&'a GrammarOracleStore>,
    pub show_titles: HashMap<String, String>,
    pub ep_labels: HashMap<(String, String), String>,
}

// ================= CLEAN SENTENCE, HIGHLIGHT SPAN & TOKENIZATION =================

fn katakana_to_hiragana(s: &str) -> String {
    s.chars()
        .map(|c| {
            let u = c as u32;
            if (0x30A1..=0x30F6).contains(&u) {
                char::from_u32(u - 0x60).unwrap_or(c)
            } else {
                c
            }
        })
        .collect()
}

fn has_jp_char(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{3040}'..='\u{309F}').contains(&c)
            || ('\u{30A0}'..='\u{30FF}').contains(&c)
            || ('\u{4E00}'..='\u{9FFF}').contains(&c)
            || ('\u{3400}'..='\u{4DBF}').contains(&c)
            || c == '々'
    })
}

fn is_symbol_only(s: &str) -> bool {
    s.chars().all(|c| {
        c.is_whitespace()
            || c.is_ascii_punctuation()
            || matches!(
                c,
                '。' | '、'
                    | '「'
                    | '」'
                    | '『'
                    | '』'
                    | '（'
                    | '）'
                    | '【'
                    | '】'
                    | '・'
                    | '！'
                    | '？'
                    | '…'
                    | '―'
                    | 'ー'
                    | '〜'
                    | '～'
                    | '　'
                    | '♪'
            )
    })
}

/// Cleans subtitle dialogue for Grammar Book examples:
/// - Reuses `clean_autopilot_sentence` (strips `(川村) ` speaker tags & `私(わたし)` inline ruby parens)
/// - Also strips leading `【...】` speaker tags and collapses multi-line subtitle breaks cleanly
pub fn clean_grammar_sentence(raw: &str) -> String {
    let single_line = raw
        .replace('\r', " ")
        .replace('\n', " ")
        .replace('\t', " ");
    let mut s = clean_autopilot_sentence(&single_line).0;
    // Strip leading 【Speaker】 tag if present
    while s.starts_with('【') {
        if let Some(end) = s.find('】') {
            let rest = s[end + '】'.len_utf8()..].trim_start();
            if rest.is_empty() {
                break;
            }
            s = rest.to_string();
        } else {
            break;
        }
    }
    // Collapse consecutive spaces
    let mut out = String::with_capacity(s.len());
    let mut prev_space = false;
    for c in s.trim().chars() {
        if c == ' ' || c == '　' {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(c);
            prev_space = false;
        }
    }
    out
}

fn byte_to_utf16_offset(s: &str, byte_idx: usize) -> usize {
    s[..byte_idx].encode_utf16().count()
}

fn slice_by_utf16_range(s: &str, start_u16: usize, end_u16: usize) -> Option<&str> {
    if start_u16 >= end_u16 {
        return None;
    }
    let mut cur_u16 = 0usize;
    let mut start_b = None;
    let mut end_b = None;
    for (b_idx, ch) in s.char_indices() {
        if cur_u16 == start_u16 {
            start_b = Some(b_idx);
        }
        cur_u16 += ch.len_utf16();
        if cur_u16 == end_u16 {
            end_b = Some(b_idx + ch.len_utf8());
            break;
        }
    }
    match (start_b, end_b) {
        (Some(a), Some(b)) if a < b => Some(&s[a..b]),
        _ => None,
    }
}

fn derive_pattern_needles(entry: &GrammarEntry) -> Vec<String> {
    let mut needles: Vec<String> = Vec::new();
    for p in &entry.matchers.patterns {
        let t = p
            .trim()
            .trim_start_matches(['〜', '～', '…', '.', ' '])
            .trim_end_matches(['〜', '～', '…', '.', ' ']);
        if !t.is_empty() && !t.contains('*') && !t.contains('[') && !t.contains('(') {
            needles.push(t.to_string());
        }
    }
    // Also split canonical pattern on common separators (/ ・ （）)
    let stripped = entry
        .pattern
        .replace('〜', "")
        .replace('～', "")
        .replace('…', "");
    for part in stripped.split(['/', '・', '／', '|', ' ']) {
        let clean = part
            .split(['(', '（'])
            .next()
            .unwrap_or("")
            .trim();
        if !clean.is_empty() && has_jp_char(clean) {
            needles.push(clean.to_string());
        }
    }
    if !entry.reading.trim().is_empty() {
        for part in entry.reading.split(['/', '・', '／', '|', ' ']) {
            let clean = part.trim().trim_matches(['〜', '～']);
            if !clean.is_empty() && has_jp_char(clean) {
                needles.push(clean.to_string());
            }
        }
    }
    // Deduplicate and prefer longer, more specific patterns first
    needles.sort_by(|a, b| b.chars().count().cmp(&a.chars().count()).then_with(|| a.cmp(b)));
    needles.dedup();
    needles
}

/// Computes exact UTF-16 character highlight offsets `(hl_start, hl_end, hl_text)` on the cleaned sentence.
pub fn find_highlight_span(
    clean_jp: &str,
    entry: &GrammarEntry,
    preferred_hl: &str,
    hint_start: Option<usize>,
    hint_end: Option<usize>,
) -> (Option<usize>, Option<usize>, String) {
    if clean_jp.is_empty() {
        return (None, None, String::new());
    }
    let pref = preferred_hl.trim();

    // 1. Validate pre-indexed span if it still aligns cleanly after sentence cleaning
    if let (Some(hs), Some(he)) = (hint_start, hint_end) {
        if let Some(sliced) = slice_by_utf16_range(clean_jp, hs, he) {
            if !sliced.trim().is_empty() && (pref.is_empty() || sliced == pref) {
                return (Some(hs), Some(he), sliced.to_string());
            }
        }
    }

    // 2. Exact substring match for preferred `hl_text`
    if !pref.is_empty() {
        if let Some(b_idx) = clean_jp.find(pref) {
            let s_u16 = byte_to_utf16_offset(clean_jp, b_idx);
            let e_u16 = byte_to_utf16_offset(clean_jp, b_idx + pref.len());
            return (Some(s_u16), Some(e_u16), pref.to_string());
        }
    }

    // 3. Fallback search across entry matchers & pattern stems (longest first), respecting negative_guards
    for needle in derive_pattern_needles(entry) {
        if needle.is_empty() {
            continue;
        }
        let mut search_from = 0usize;
        while let Some(rel_idx) = clean_jp[search_from..].find(&needle) {
            let b_idx = search_from + rel_idx;
            let after = &clean_jp[b_idx + needle.len()..];
            let guarded = entry.matchers.negative_guards.iter().any(|g| {
                let gt = g.trim();
                !gt.is_empty() && (after.starts_with(gt) || clean_jp[b_idx..].starts_with(gt))
            });
            if !guarded {
                let s_u16 = byte_to_utf16_offset(clean_jp, b_idx);
                let e_u16 = byte_to_utf16_offset(clean_jp, b_idx + needle.len());
                return (Some(s_u16), Some(e_u16), needle);
            }
            search_from = b_idx + needle.len();
            if search_from >= clean_jp.len() {
                break;
            }
        }
    }

    (None, None, String::new())
}

fn tokenize_line_cached(
    text: &str,
    mp: &MorphAnalyzer,
    jmdict: Option<&LocalJmDict>,
    jmnedict: Option<&LocalNameDict>,
) -> Arc<Vec<MorphToken>> {
    static GRAMMAR_TOK_CACHE: OnceLock<RwLock<HashMap<u64, Arc<Vec<MorphToken>>>>> = OnceLock::new();
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in text.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    if jmdict.is_some() {
        h ^= 0x517cc1b727220a95;
    }
    if jmnedict.is_some() {
        h ^= 0x9e3779b97f4a7c15;
    }
    let cache = GRAMMAR_TOK_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(r) = cache.read() {
        if let Some(hit) = r.get(&h) {
            return Arc::clone(hit);
        }
    }
    let toks = Arc::new(mp.tokenize_line_full(text, jmdict, jmnedict, None));
    if jmdict.is_some() {
        if let Ok(mut w) = cache.write() {
            if w.len() >= 8192 {
                w.clear();
            }
            w.insert(h, Arc::clone(&toks));
        }
    }
    toks
}

/// Fallback deterministic tokenization when `MorphAnalyzer` is unavailable (e.g. lightweight unit tests).
/// Guarantees `tokens.iter().map(|t| t.surface.as_str()).collect::<String>() == text`.
fn fallback_tokenize_line(
    text: &str,
    vocab: &VocabStore,
    jmdict: Option<&LocalJmDict>,
) -> Vec<GrammarToken> {
    if text.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut buf = String::new();
    let mut cur_kind: u8 = 0; // 1 = kanji/kana, 2 = ascii/alnum, 3 = punct/other

    let flush = |buf: &mut String, kind: u8, out: &mut Vec<GrammarToken>| {
        if buf.is_empty() {
            return;
        }
        let surf = std::mem::take(buf);
        let ign = kind == 3 || is_symbol_only(&surf);
        let (st, canon) = vocab.resolve_status(jmdict, &surf, "", ign);
        let lemma = if !canon.is_empty() { canon } else { surf.clone() };
        out.push(GrammarToken {
            surface: surf,
            lemma,
            reading: String::new(),
            pos: if ign { "記号".to_string() } else { "名詞".to_string() },
            sub_pos: String::new(),
            ignore: ign,
            content: !ign,
            annotation: false,
            status: st.as_str().to_string(),
        });
    };

    for ch in text.chars() {
        let kind = if ('\u{4E00}'..='\u{9FFF}').contains(&ch)
            || ('\u{3400}'..='\u{4DBF}').contains(&ch)
            || ch == '々'
            || ('\u{3040}'..='\u{309F}').contains(&ch)
            || ('\u{30A0}'..='\u{30FF}').contains(&ch)
        {
            1
        } else if ch.is_ascii_alphanumeric() {
            2
        } else {
            3
        };
        if cur_kind != 0 && (cur_kind != kind || kind == 3) {
            flush(&mut buf, cur_kind, &mut out);
        }
        cur_kind = kind;
        buf.push(ch);
    }
    flush(&mut buf, cur_kind, &mut out);
    out
}

/// Tokenizes any Japanese sentence or grammar pattern into frontend-ready `GrammarToken`s
/// matching Sango's exact `/api/tokenize` + `renderSangoTokensHtml` schema.
pub fn tokenize_with_status(text: &str, ctx: &UserGrammarContext<'_>) -> Vec<GrammarToken> {
    if text.is_empty() {
        return Vec::new();
    }
    if let Some(mp) = ctx.morph {
        let raw_toks = tokenize_line_cached(text, mp, ctx.jmdict, ctx.jmnedict);
        raw_toks
            .iter()
            .map(|tk| {
                let mut ign = tk.ignore;
                if !tk.annotation
                    && tk.pos != "記号"
                    && ign
                    && ctx.vocab.overrides_auto_ignore(ctx.jmdict, &tk.lemma, &tk.reading)
                {
                    ign = false;
                }
                let (st, canon) = ctx.vocab.resolve_status(ctx.jmdict, &tk.lemma, &tk.reading, ign);
                let lemma = if !canon.is_empty() {
                    canon
                } else if !tk.lemma.is_empty() {
                    tk.lemma.clone()
                } else {
                    tk.surface.clone()
                };
                GrammarToken {
                    surface: tk.surface.clone(),
                    lemma,
                    reading: tk.reading.clone(),
                    pos: tk.pos.clone(),
                    sub_pos: tk.sub_pos.clone(),
                    ignore: ign,
                    content: tk.content,
                    annotation: tk.annotation,
                    status: st.as_str().to_string(),
                }
            })
            .collect()
    } else {
        fallback_tokenize_line(text, ctx.vocab, ctx.jmdict)
    }
}

// ================= g+1 VOCAB CLARITY & CLIP SELECTION =================

fn eval_vocab_clarity_from_lemmas(
    lemmas: &[String],
    ctx: &UserGrammarContext<'_>,
) -> (f64, usize, usize) {
    if lemmas.is_empty() {
        return (0.55, 0, 0);
    }
    let mut sum_p = 0.0f64;
    let mut count = 0usize;
    let mut unknown_cnt = 0usize;
    let mut seen: HashSet<&str> = HashSet::new();
    let default_ev = ContinuumEvidence::default();

    for lem in lemmas {
        let w = lem.trim();
        if w.is_empty() || !has_jp_char(w) || !seen.insert(w) {
            continue;
        }
        let ev = ctx.evidence.get(w).unwrap_or(&default_ev);
        let p = ctx.knowledge.predict_continuum_prob_for_vocab(
            ctx.vocab,
            w,
            "",
            ctx.jmdict,
            ctx.freq,
            ev,
        );
        sum_p += p;
        count += 1;
        if p < 0.70 {
            unknown_cnt += 1;
        }
    }
    if count == 0 {
        (0.55, 0, 0)
    } else {
        (sum_p / (count as f64), unknown_cnt, count)
    }
}

fn eval_vocab_clarity_from_tokens(
    tokens: &[GrammarToken],
    hl_start: Option<usize>,
    hl_end: Option<usize>,
    ctx: &UserGrammarContext<'_>,
) -> (f64, usize, usize) {
    let mut sum_p = 0.0f64;
    let mut count = 0usize;
    let mut unknown_cnt = 0usize;
    let mut seen: HashSet<&str> = HashSet::new();
    let default_ev = ContinuumEvidence::default();
    let mut cur_u16 = 0usize;

    for tk in tokens {
        let tok_len = tk.surface.encode_utf16().count();
        let tok_start = cur_u16;
        let tok_end = cur_u16 + tok_len;
        cur_u16 = tok_end;

        if tk.ignore || tk.annotation || tk.pos == "記号" || !has_jp_char(&tk.lemma) {
            continue;
        }
        // Skip words overlapping the target grammar span itself so we measure surrounding `g+1` clarity
        if let (Some(hs), Some(he)) = (hl_start, hl_end) {
            if tok_start < he && tok_end > hs {
                continue;
            }
        }
        if !seen.insert(tk.lemma.as_str()) {
            continue;
        }
        let ev = ctx.evidence.get(&tk.lemma).unwrap_or(&default_ev);
        let p = ctx.knowledge.predict_continuum_prob_for_vocab(
            ctx.vocab,
            &tk.lemma,
            &tk.reading,
            ctx.jmdict,
            ctx.freq,
            ev,
        );
        sum_p += p;
        count += 1;
        if p < 0.70 {
            unknown_cnt += 1;
        }
    }
    if count == 0 {
        (0.60, 0, 0)
    } else {
        (sum_p / (count as f64), unknown_cnt, count)
    }
}

#[derive(Debug, Deserialize)]
struct RawEpisodeTokensFile {
    #[serde(default)]
    subtitle_file: String,
    #[serde(default)]
    sentences: Vec<RawEpisodeSentence>,
}

#[derive(Debug, Deserialize)]
struct RawEpisodeSentence {
    #[serde(default)]
    start: f64,
    #[serde(default)]
    end: f64,
    #[serde(default)]
    text: String,
    #[serde(default)]
    lemmas: Vec<String>,
}

#[derive(Debug, Clone)]
struct EpisodeSentenceItem {
    start: f64,
    end: f64,
    clean_jp: String,
    lemmas: Vec<String>,
}

#[derive(Debug, Clone)]
struct CachedEpisodeSentences {
    mtime_secs: u64,
    subtitle_file: String,
    sentences: Arc<Vec<EpisodeSentenceItem>>,
}

#[derive(Debug, Clone)]
struct CachedEnSubtitles {
    mtime_secs: u64,
    cues: Arc<Vec<SubtitleCue>>,
}

fn episode_sentences_cache() -> &'static RwLock<HashMap<(PathBuf, String, String), CachedEpisodeSentences>> {
    static CACHE: OnceLock<RwLock<HashMap<(PathBuf, String, String), CachedEpisodeSentences>>> =
        OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn episode_en_subs_cache() -> &'static RwLock<HashMap<PathBuf, Option<CachedEnSubtitles>>> {
    static CACHE: OnceLock<RwLock<HashMap<PathBuf, Option<CachedEnSubtitles>>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn load_episode_sentences_cached(
    media_root: &Path,
    anime_id: &str,
    ep_id: &str,
) -> Option<(String, Arc<Vec<EpisodeSentenceItem>>)> {
    if anime_id.is_empty()
        || ep_id.is_empty()
        || anime_id.contains("..")
        || ep_id.contains("..")
        || anime_id.contains('/')
        || ep_id.contains('/')
    {
        return None;
    }
    let tok_path = media_root
        .join(anime_id)
        .join(".tokens")
        .join(format!("{}.json", ep_id));
    let (mtime_secs, _) = file_sig(&tok_path)?;
    let key = (
        media_root.to_path_buf(),
        anime_id.to_string(),
        ep_id.to_string(),
    );

    if let Ok(r) = episode_sentences_cache().read() {
        if let Some(hit) = r.get(&key) {
            if hit.mtime_secs == mtime_secs {
                return Some((hit.subtitle_file.clone(), Arc::clone(&hit.sentences)));
            }
        }
    }

    let raw = fs::read_to_string(&tok_path).ok()?;
    let parsed: RawEpisodeTokensFile = serde_json::from_str(&raw).ok()?;
    let mut items = Vec::with_capacity(parsed.sentences.len());
    for s in parsed.sentences {
        let clean = clean_grammar_sentence(&s.text);
        items.push(EpisodeSentenceItem {
            start: s.start.max(0.0),
            end: s.end.max(s.start.max(0.0)),
            clean_jp: clean,
            lemmas: s.lemmas,
        });
    }
    let arc_items = Arc::new(items);
    let sub_file = parsed.subtitle_file;

    if let Ok(mut w) = episode_sentences_cache().write() {
        if w.len() >= 256 {
            w.clear();
        }
        w.insert(
            key,
            CachedEpisodeSentences {
                mtime_secs,
                subtitle_file: sub_file.clone(),
                sentences: Arc::clone(&arc_items),
            },
        );
    }
    Some((sub_file, arc_items))
}

fn load_episode_en_cues_cached(
    media_root: &Path,
    anime_id: &str,
    ep_id: &str,
    subtitle_file: &str,
    fallback_stem: Option<&str>,
) -> Option<Arc<Vec<SubtitleCue>>> {
    let series_dir = media_root.join(anime_id);
    let mut stem_candidates: Vec<&str> = Vec::with_capacity(3);
    if !subtitle_file.trim().is_empty() {
        stem_candidates.push(subtitle_file.trim());
    }
    if let Some(st) = fallback_stem {
        if !st.trim().is_empty() && !stem_candidates.contains(&st.trim()) {
            stem_candidates.push(st.trim());
        }
    }
    if !stem_candidates.contains(&ep_id) {
        stem_candidates.push(ep_id);
    }

    let en_path = stem_candidates
        .iter()
        .find_map(|st| subs::find_or_extract_en_subtitles(&series_dir, st, ""))?;
    let (mtime_secs, _) = file_sig(&en_path)?;

    if let Ok(r) = episode_en_subs_cache().read() {
        if let Some(hit_opt) = r.get(&en_path) {
            match hit_opt {
                Some(hit) if hit.mtime_secs == mtime_secs => return Some(Arc::clone(&hit.cues)),
                None => return None,
                _ => {}
            }
        }
    }

    let loaded = subs::load_raw_subtitles(&en_path).ok().map(Arc::new);
    if let Ok(mut w) = episode_en_subs_cache().write() {
        if w.len() >= 256 {
            w.clear();
        }
        w.insert(
            en_path,
            loaded.as_ref().map(|cues| CachedEnSubtitles {
                mtime_secs,
                cues: Arc::clone(cues),
            }),
        );
    }
    loaded
}

fn build_grammar_frame_url(anime_id: &str, ep_id: &str, start_sec: f64, end_sec: f64) -> String {
    if anime_id.is_empty() || ep_id.is_empty() {
        return String::new();
    }
    let mid_t = if end_sec > start_sec + 0.05 {
        (start_sec + end_sec) * 0.5
    } else {
        start_sec.max(0.0)
    };
    let enc_aid =
        percent_encoding::utf8_percent_encode(anime_id, percent_encoding::NON_ALPHANUMERIC)
            .to_string();
    let enc_eid =
        percent_encoding::utf8_percent_encode(ep_id, percent_encoding::NON_ALPHANUMERIC)
            .to_string();
    format!("/api/autopilot/frame?anime={}&ep={}&t={:.2}", enc_aid, enc_eid, mid_t)
}

fn build_grammar_audio_url(anime_id: &str, ep_id: &str, start_sec: f64, end_sec: f64) -> String {
    if anime_id.is_empty() || ep_id.is_empty() {
        return String::new();
    }
    let a_start = start_sec.max(0.0);
    let a_end = if end_sec > a_start + 0.1 {
        end_sec
    } else {
        a_start + 3.2
    };
    let enc_aid =
        percent_encoding::utf8_percent_encode(anime_id, percent_encoding::NON_ALPHANUMERIC)
            .to_string();
    let enc_eid =
        percent_encoding::utf8_percent_encode(ep_id, percent_encoding::NON_ALPHANUMERIC)
            .to_string();
    format!(
        "/api/autopilot/audio?anime={}&ep={}&start={:.2}&end={:.2}",
        enc_aid, enc_eid, a_start, a_end
    )
}

fn extract_scene_neighbors(
    sentences: &[EpisodeSentenceItem],
    idx: usize,
    max_watched_pos: Option<f64>,
    en_cues: Option<&[SubtitleCue]>,
) -> (String, String, String, String) {
    const MAX_SCENE_GAP_SECS: f64 = 8.0;
    let target = &sentences[idx];
    let mut prev_jp = String::new();
    let mut prev_en = String::new();
    let mut next_jp = String::new();
    let mut next_en = String::new();

    // Look back up to 2 cues for the immediately preceding spoken line within <= 8s
    let back_start = idx.saturating_sub(2);
    for j in (back_start..idx).rev() {
        let p = &sentences[j];
        if p.clean_jp.is_empty() || p.clean_jp.contains('♪') || !has_jp_char(&p.clean_jp) {
            continue;
        }
        let gap = target.start - p.end;
        if gap <= MAX_SCENE_GAP_SECS && p.start <= target.start + 0.25 {
            prev_jp = p.clean_jp.clone();
            if let Some(cues) = en_cues {
                prev_en = subs::match_en_translation_at(cues, p.start, p.end);
            }
            break;
        }
    }

    // Look forward up to 2 cues for the immediate reaction line within <= 8s (never spoiling past watched_position!)
    let fwd_end = (idx + 3).min(sentences.len());
    for j in (idx + 1)..fwd_end {
        let n = &sentences[j];
        if n.clean_jp.is_empty() || n.clean_jp.contains('♪') || !has_jp_char(&n.clean_jp) {
            continue;
        }
        if let Some(max_p) = max_watched_pos {
            if n.start > max_p + 1.0 {
                break;
            }
        }
        let gap = n.start - target.end;
        if gap <= MAX_SCENE_GAP_SECS && n.start >= target.start - 0.25 {
            next_jp = n.clean_jp.clone();
            if let Some(cues) = en_cues {
                next_en = subs::match_en_translation_at(cues, n.start, n.end);
            }
            break;
        }
    }

    (prev_jp, prev_en, next_jp, next_en)
}

fn match_entry_in_sentence(entry: &GrammarEntry, needles: &[String], clean_jp: &str) -> Option<(usize, usize, String)> {
    for needle in needles {
        if needle.is_empty() {
            continue;
        }
        let mut search_from = 0usize;
        while let Some(rel_idx) = clean_jp[search_from..].find(needle.as_str()) {
            let b_idx = search_from + rel_idx;
            let after = &clean_jp[b_idx + needle.len()..];
            let guarded = entry.matchers.negative_guards.iter().any(|g| {
                let gt = g.trim();
                !gt.is_empty() && (after.starts_with(gt) || clean_jp[b_idx..].starts_with(gt))
            });
            if !guarded {
                let s_u16 = byte_to_utf16_offset(clean_jp, b_idx);
                let e_u16 = byte_to_utf16_offset(clean_jp, b_idx + needle.len());
                return Some((s_u16, e_u16, needle.clone()));
            }
            search_from = b_idx + needle.len();
            if search_from >= clean_jp.len() {
                break;
            }
        }
    }
    None
}

fn is_cue_seen_by_user(ctx: &UserGrammarContext<'_>, anime_id: &str, ep_id: &str, start_sec: f64) -> bool {
    if anime_id.is_empty() || ep_id.is_empty() {
        return false;
    }
    let key = (anime_id.to_string(), ep_id.to_string());
    if let Some(&max_pos) = ctx.watched_positions.get(&key) {
        return start_sec <= max_pos + 1.0;
    }
    ctx.watched_episodes.contains(&key)
}

struct RankedClipCandidate {
    score: f64,
    is_real_clip: bool,
    seen_by_user: bool,
    payload: GrammarExamplePayload,
}

/// Selects the top `limit` (3) cleanest `g+1` clips for a grammar point:
/// 1. Strictly prioritizes episodes the user has LITERALLY SEEN (`profile.progress` + `profile.history`,
///    respecting `start_sec <= watched_position` and harvesting live lines + Before/After scene context
///    from local `.tokens/<ep>.json` + `.subs_en/`).
/// 2. Falls back to `sample_cues` / `fallback_examples` ONLY when fewer than `limit` seen-episode hits exist.
/// 3. Strips raw ruby/speaker tags, computes exact UTF-16 highlight spans, attaches `frame_url` and
///    `prev_jp`/`prev_en` + `next_jp`/`next_en` scene beats, and tokenizes via Sango's MorphAnalyzer.
pub fn select_top_examples(
    entry: &GrammarEntry,
    ctx: &UserGrammarContext<'_>,
    limit: usize,
) -> Vec<GrammarExamplePayload> {
    if limit == 0 {
        return Vec::new();
    }
    let mut candidates: Vec<RankedClipCandidate> = Vec::new();
    let mut seen_jp: HashSet<String> = HashSet::new();
    let mut seen_episode_hits = 0usize;

    // 0. Harvest real lines directly from episodes the user has LITERALLY SEEN (.tokens/<ep>.json)
    if let Some(ref media_root) = ctx.media_root {
        let mut harvest_needles: Vec<String> = entry
            .matchers
            .patterns
            .iter()
            .map(|p| {
                p.trim()
                    .trim_start_matches(['〜', '～', '…', '.', ' '])
                    .trim_end_matches(['〜', '～', '…', '.', ' '])
                    .to_string()
            })
            .filter(|t| !t.is_empty() && !t.contains('*') && !t.contains('[') && !t.contains('('))
            .collect();
        if harvest_needles.is_empty() {
            harvest_needles = derive_pattern_needles(entry);
        } else {
            harvest_needles.sort_by(|a, b| b.chars().count().cmp(&a.chars().count()).then_with(|| a.cmp(b)));
            harvest_needles.dedup();
        }

        if !harvest_needles.is_empty() {
            // Ordered: watched episodes that have baked Golden Oracle scenes for this entry FIRST,
            // followed by most-recently-watched episodes (or sorted watched_episodes fallback).
            let mut ep_scan_list: Vec<(String, String)> = Vec::new();
            let mut listed: HashSet<(String, String)> = HashSet::new();
            if let Some(oracle) = ctx.oracle {
                for pair in oracle.episodes_for_grammar(&entry.id) {
                    if (ctx.watched_episodes.contains(pair)
                        || ctx.watched_positions.contains_key(pair))
                        && listed.insert(pair.clone())
                    {
                        ep_scan_list.push(pair.clone());
                    }
                }
            }
            for pair in &ctx.watched_ep_order {
                if listed.insert(pair.clone()) {
                    ep_scan_list.push(pair.clone());
                }
            }
            if ep_scan_list.is_empty() {
                let mut sorted: Vec<(String, String)> = ctx.watched_episodes.iter().cloned().collect();
                sorted.sort();
                ep_scan_list = sorted;
            }

            let mut matched_eps_distinct: HashSet<(String, String)> = HashSet::new();
            const MAX_EPS_TO_SCAN: usize = 40;
            const MAX_SEEN_HITS_POOL: usize = 12;

            for (ep_rank, (aid, eid)) in ep_scan_list.into_iter().take(MAX_EPS_TO_SCAN).enumerate() {
                let Some((sub_file, sentences)) = load_episode_sentences_cached(media_root, &aid, &eid) else {
                    continue;
                };
                let max_pos = ctx
                    .watched_positions
                    .get(&(aid.clone(), eid.clone()))
                    .copied();

                // Fast pre-scan inside this watched episode (pick up to 2 cleanest matches per episode)
                let mut ep_matches: Vec<(f64, usize, usize, usize, String, Option<GrammarOracleLessonPayload>)> = Vec::new();
                for (idx, sent) in sentences.iter().enumerate() {
                    if let Some(mp) = max_pos {
                        if sent.start > mp + 1.0 {
                            break;
                        }
                    }
                    let clean_jp = &sent.clean_jp;
                    if clean_jp.is_empty() || clean_jp.contains('♪') || !has_jp_char(clean_jp) {
                        continue;
                    }
                    let char_len = clean_jp.chars().count();
                    if !(6..=62).contains(&char_len) {
                        continue;
                    }
                    let Some((hs, he, hl_text)) = match_entry_in_sentence(entry, &harvest_needles, clean_jp) else {
                        continue;
                    };
                    let oracle_lesson = ctx
                        .oracle
                        .and_then(|o| o.lookup(&entry.id, &aid, &eid, sent.start, clean_jp));
                    let (mean_p, unknown_cnt, word_cnt) = if !sent.lemmas.is_empty() {
                        eval_vocab_clarity_from_lemmas(&sent.lemmas, ctx)
                    } else {
                        (0.65, 0, 1)
                    };
                    let mut pre_score = 120.0;
                    if oracle_lesson.is_some() {
                        pre_score += 85.0;
                    }
                    pre_score += match unknown_cnt {
                        0 => 32.0,
                        1 => 16.0,
                        n => -7.0 * (n.saturating_sub(1) as f64),
                    };
                    pre_score += mean_p * 20.0;
                    if word_cnt == 0 {
                        pre_score -= 6.0;
                    }
                    if (10..=40).contains(&char_len) {
                        pre_score += 8.0;
                    }
                    // Gentle recency preference for the user's most recently watched episodes
                    pre_score += (10.0 - (ep_rank as f64) * 0.25).max(0.0);
                    ep_matches.push((pre_score, idx, hs, he, hl_text, oracle_lesson));
                }

                if ep_matches.is_empty() {
                    continue;
                }
                ep_matches.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

                let fallback_stem = ctx
                    .ep_media_stems
                    .get(&(aid.clone(), eid.clone()))
                    .map(|s| s.as_str());
                let en_cues =
                    load_episode_en_cues_cached(media_root, &aid, &eid, &sub_file, fallback_stem);
                let en_slice = en_cues.as_deref().map(|v| v.as_slice());

                let show_title = ctx
                    .show_titles
                    .get(&aid)
                    .cloned()
                    .unwrap_or_else(|| aid.clone());
                let ep_label = ctx
                    .ep_labels
                    .get(&(aid.clone(), eid.clone()))
                    .cloned()
                    .unwrap_or_else(|| eid.clone());

                let mut taken_from_ep = 0usize;
                for (base_score, idx, hs, he, hl_text, oracle_lesson) in ep_matches {
                    if taken_from_ep >= 2 {
                        break;
                    }
                    let sent = &sentences[idx];
                    if !seen_jp.insert(sent.clean_jp.clone()) {
                        continue;
                    }
                    let tokens = tokenize_with_status(&sent.clean_jp, ctx);
                    let (mean_p, unknown_cnt, word_cnt) = if !tokens.is_empty() && ctx.morph.is_some() {
                        eval_vocab_clarity_from_tokens(&tokens, Some(hs), Some(he), ctx)
                    } else if !sent.lemmas.is_empty() {
                        eval_vocab_clarity_from_lemmas(&sent.lemmas, ctx)
                    } else {
                        eval_vocab_clarity_from_tokens(&tokens, Some(hs), Some(he), ctx)
                    };

                    let en = en_slice
                        .map(|cues| subs::match_en_translation_at(cues, sent.start, sent.end))
                        .unwrap_or_default();
                    let (prev_jp, prev_en, next_jp, next_en) =
                        extract_scene_neighbors(&sentences, idx, max_pos, en_slice);

                    let mut score = base_score + 10.0; // guaranteed clean highlight span
                    // Refine score with exact tokenized clarity
                    score += mean_p * 12.0;
                    if unknown_cnt == 0 {
                        score += 8.0;
                    } else if unknown_cnt > 1 {
                        score -= 4.0 * ((unknown_cnt - 1) as f64);
                    }
                    if word_cnt == 0 {
                        score -= 4.0;
                    }
                    if !en.trim().is_empty() {
                        score += 4.0;
                    }
                    if !prev_jp.is_empty() || !next_jp.is_empty() {
                        score += 5.0;
                    }

                    let frame_url = build_grammar_frame_url(&aid, &eid, sent.start, sent.end);
                    let audio_url = build_grammar_audio_url(&aid, &eid, sent.start, sent.end);
                    candidates.push(RankedClipCandidate {
                        score,
                        is_real_clip: true,
                        seen_by_user: true,
                        payload: GrammarExamplePayload {
                            jp: sent.clean_jp.clone(),
                            en: en.trim().to_string(),
                            anime_id: aid.clone(),
                            ep_id: eid.clone(),
                            show_title: show_title.clone(),
                            ep_label: ep_label.clone(),
                            start_sec: sent.start,
                            end_sec: sent.end,
                            hl_start: Some(hs),
                            hl_end: Some(he),
                            hl_text,
                            tokens,
                            seen_by_user: true,
                            prev_jp,
                            prev_en,
                            next_jp,
                            next_en,
                            frame_url,
                            audio_url,
                            oracle_lesson,
                        },
                    });
                    taken_from_ep += 1;
                    seen_episode_hits += 1;
                    matched_eps_distinct.insert((aid.clone(), eid.clone()));
                }

                if seen_episode_hits >= MAX_SEEN_HITS_POOL && matched_eps_distinct.len() >= limit {
                    break;
                }
            }
        }
    }

    // 1. Real anime sample_cues (ONLY consulted if fewer than `limit` seen-episode hits were harvested!)
    if seen_episode_hits < limit {
        for cue in &entry.sample_cues {
            let clean_jp = clean_grammar_sentence(&cue.jp);
            if clean_jp.is_empty() || clean_jp.contains('♪') || !has_jp_char(&clean_jp) {
                continue;
            }
            if !seen_jp.insert(clean_jp.clone()) {
                continue;
            }
            let (hl_start, hl_end, hl_text) = find_highlight_span(
                &clean_jp,
                entry,
                &cue.hl_text,
                cue.span_start,
                cue.span_end,
            );
            let tokens = tokenize_with_status(&clean_jp, ctx);
            let (mean_p, unknown_cnt, word_cnt) = if !tokens.is_empty() && ctx.morph.is_some() {
                eval_vocab_clarity_from_tokens(&tokens, hl_start, hl_end, ctx)
            } else if !cue.lemmas.is_empty() {
                eval_vocab_clarity_from_lemmas(&cue.lemmas, ctx)
            } else {
                eval_vocab_clarity_from_tokens(&tokens, hl_start, hl_end, ctx)
            };

            let seen_by_user = is_cue_seen_by_user(ctx, &cue.anime_id, &cue.ep_id, cue.start_sec);
            let is_watched_show =
                !cue.anime_id.is_empty() && ctx.watched_shows.contains(&cue.anime_id);

            let mut score = 40.0f64; // Base preference for real immersion clips over synthetic fallback
            if seen_by_user {
                score += 90.0;
            } else if is_watched_show {
                score += 24.0;
            }
            // g+1 surrounding vocabulary clarity
            score += match unknown_cnt {
                0 => 30.0,
                1 => 14.0,
                n => -7.0 * (n.saturating_sub(1) as f64),
            };
            score += mean_p * 20.0;
            if word_cnt == 0 {
                score -= 6.0;
            }
            // Clean highlight alignment & natural dialogue length sweet spot
            if hl_start.is_some() {
                score += 10.0;
            }
            let char_len = clean_jp.chars().count();
            if (10..=42).contains(&char_len) {
                score += 8.0;
            } else if char_len < 6 || char_len > 68 {
                score -= 10.0;
            }
            if !cue.en.trim().is_empty() {
                score += 4.0;
            }

            let show_title = if !cue.show_title.trim().is_empty() {
                cue.show_title.trim().to_string()
            } else {
                ctx.show_titles
                    .get(&cue.anime_id)
                    .cloned()
                    .unwrap_or_else(|| cue.anime_id.clone())
            };
            let ep_label = if !cue.ep_label.trim().is_empty() {
                cue.ep_label.trim().to_string()
            } else {
                ctx.ep_labels
                    .get(&(cue.anime_id.clone(), cue.ep_id.clone()))
                    .cloned()
                    .unwrap_or_else(|| cue.ep_id.clone())
            };

            // Opportunistically attach Before -> Target -> After scene beats if local `.tokens/` exists
            let (mut prev_jp, mut prev_en, mut next_jp, mut next_en) =
                (String::new(), String::new(), String::new(), String::new());
            if let Some(ref media_root) = ctx.media_root {
                if let Some((sub_file, sentences)) =
                    load_episode_sentences_cached(media_root, &cue.anime_id, &cue.ep_id)
                {
                    if let Some(idx) = sentences.iter().position(|s| {
                        (s.start - cue.start_sec).abs() <= 1.2 || s.clean_jp == clean_jp
                    }) {
                        let fallback_stem = ctx
                            .ep_media_stems
                            .get(&(cue.anime_id.clone(), cue.ep_id.clone()))
                            .map(|s| s.as_str());
                        let en_cues = load_episode_en_cues_cached(
                            media_root,
                            &cue.anime_id,
                            &cue.ep_id,
                            &sub_file,
                            fallback_stem,
                        );
                        let max_pos = ctx
                            .watched_positions
                            .get(&(cue.anime_id.clone(), cue.ep_id.clone()))
                            .copied();
                        let (pj, pe, nj, ne) = extract_scene_neighbors(
                            &sentences,
                            idx,
                            max_pos,
                            en_cues.as_deref().map(|v| v.as_slice()),
                        );
                        prev_jp = pj;
                        prev_en = pe;
                        next_jp = nj;
                        next_en = ne;
                    }
                }
            }

            let start_sec = cue.start_sec.max(0.0);
            let end_sec = cue.end_sec.max(start_sec);
            let frame_url = build_grammar_frame_url(&cue.anime_id, &cue.ep_id, start_sec, end_sec);
            let audio_url = build_grammar_audio_url(&cue.anime_id, &cue.ep_id, start_sec, end_sec);
            let oracle_lesson = ctx
                .oracle
                .and_then(|o| o.lookup(&entry.id, &cue.anime_id, &cue.ep_id, start_sec, &clean_jp));
            if oracle_lesson.is_some() {
                score += if seen_by_user { 85.0 } else { 45.0 };
            }

            candidates.push(RankedClipCandidate {
                score,
                is_real_clip: true,
                seen_by_user,
                payload: GrammarExamplePayload {
                    jp: clean_jp,
                    en: cue.en.trim().to_string(),
                    anime_id: cue.anime_id.clone(),
                    ep_id: cue.ep_id.clone(),
                    show_title,
                    ep_label,
                    start_sec,
                    end_sec,
                    hl_start,
                    hl_end,
                    hl_text,
                    tokens,
                    seen_by_user,
                    prev_jp,
                    prev_en,
                    next_jp,
                    next_en,
                    frame_url,
                    audio_url,
                    oracle_lesson,
                },
            });
        }
    }

    // 2. Fallback natural examples (used when local media + sample_cues have < limit hits)
    if candidates.len() < limit {
        for fb in &entry.fallback_examples {
            let clean_jp = clean_grammar_sentence(&fb.jp);
            if clean_jp.is_empty() || !has_jp_char(&clean_jp) || !seen_jp.insert(clean_jp.clone()) {
                continue;
            }
            let (hl_start, hl_end, hl_text) =
                find_highlight_span(&clean_jp, entry, &fb.hl_text, None, None);
            let tokens = tokenize_with_status(&clean_jp, ctx);
            let (mean_p, unknown_cnt, _) =
                eval_vocab_clarity_from_tokens(&tokens, hl_start, hl_end, ctx);

            let mut score = 5.0 + mean_p * 16.0;
            score += match unknown_cnt {
                0 => 18.0,
                1 => 8.0,
                n => -4.0 * (n.saturating_sub(1) as f64),
            };
            if hl_start.is_some() {
                score += 8.0;
            }

            candidates.push(RankedClipCandidate {
                score,
                is_real_clip: false,
                seen_by_user: false,
                payload: GrammarExamplePayload {
                    jp: clean_jp,
                    en: fb.en.trim().to_string(),
                    anime_id: String::new(),
                    ep_id: String::new(),
                    show_title: String::new(),
                    ep_label: String::new(),
                    start_sec: 0.0,
                    end_sec: 0.0,
                    hl_start,
                    hl_end,
                    hl_text,
                    tokens,
                    seen_by_user: false,
                    prev_jp: String::new(),
                    prev_en: String::new(),
                    next_jp: String::new(),
                    next_en: String::new(),
                    frame_url: String::new(),
                    audio_url: String::new(),
                    oracle_lesson: None,
                },
            });
        }
    }

    // Greedy diversity-aware selection:
    // Strictly prefer seen-by-user clips first, then distinct shows/episodes when picking top `limit`
    let mut selected: Vec<GrammarExamplePayload> = Vec::with_capacity(limit);
    let mut used_shows: HashMap<String, usize> = HashMap::new();
    let mut used_eps: HashSet<(String, String)> = HashSet::new();

    while selected.len() < limit && !candidates.is_empty() {
        let any_seen_left = candidates.iter().any(|c| c.seen_by_user);
        let mut best_idx = 0usize;
        let mut best_eff = f64::NEG_INFINITY;
        for (i, c) in candidates.iter().enumerate() {
            if any_seen_left && !c.seen_by_user {
                continue;
            }
            let mut eff = c.score;
            if c.is_real_clip && !c.payload.anime_id.is_empty() {
                let show_cnt = *used_shows.get(&c.payload.anime_id).unwrap_or(&0);
                if show_cnt > 0 {
                    eff -= 14.0 * (show_cnt as f64);
                }
                if !c.payload.ep_id.is_empty()
                    && used_eps.contains(&(c.payload.anime_id.clone(), c.payload.ep_id.clone()))
                {
                    eff -= 26.0;
                }
            }
            if eff > best_eff {
                best_eff = eff;
                best_idx = i;
            }
        }
        let chosen = candidates.remove(best_idx);
        if chosen.is_real_clip && !chosen.payload.anime_id.is_empty() {
            *used_shows.entry(chosen.payload.anime_id.clone()).or_insert(0) += 1;
            if !chosen.payload.ep_id.is_empty() {
                used_eps.insert((chosen.payload.anime_id.clone(), chosen.payload.ep_id.clone()));
            }
        }
        selected.push(chosen.payload);
    }

    selected
}

// ================= BAYESIAN 0.xx GRAMMAR CONTINUUM & MARGINAL IMMERSION GAIN =================

/// Grammar points with inferred acquisition probability `P(g) >= 0.82` from real lexical
/// extrapolation + empirical exposure saturation naturally settle behind the live frontier.
pub const GRAMMAR_INFERRED_SETTLED_MIN: f64 = 0.82;

/// Estimates the user's cumulative lifetime Japanese subtitle cue volume smoothly from
/// logged watch history + vocab-implied lifetime exposure (`K^1.45 * 4.5`, Zipf/Heaps' law).
/// Completely continuous — zero step-function cliffs.
pub fn estimate_user_watched_cues(ctx: &UserGrammarContext<'_>) -> f64 {
    let extra_continuum = ctx
        .evidence
        .iter()
        .filter(|(w, ev)| {
            !ctx.vocab.known.contains(w.as_str())
                && (ev.override_prob.is_some_and(|p| p >= 0.70)
                    || ev.rwkv_r.is_some_and(|r| r >= 0.80))
        })
        .count();
    let known_n = (ctx.vocab.known.len() + extra_continuum) as f64;
    let ep_cues = (ctx.watched_episodes.len() as f64) * 270.0;
    let show_floor_cues = (ctx.watched_shows.len() as f64) * 180.0;
    let logged_cues = ep_cues.max(show_floor_cues) + known_n * 14.0;
    let lifetime_cues = if known_n > 0.0 {
        known_n.powf(1.45) * 4.5
    } else {
        0.0
    };
    logged_cues.max(lifetime_cues)
}

struct ExtractedGrammarMorphemes {
    /// Core lexical anchors parsed from `entry.pattern` (pairs of `(lemma, surface)`).
    /// Evaluated per-anchor as `max(p(lemma), p(surface))` so knowing `訳` (`0.97`) for `〜わけだ`
    /// is NEVER diluted by unfound inflected matcher strings (`わけだね`, `わけだな`, etc.).
    core_anchors: Vec<(String, String)>,
    /// Full pattern / matcher expression strings (`わけだ`, `わけです`, `でさえ`, etc.)
    /// evaluated via `MAX` for direct whole-expression mastery AND checked for lookup/sus friction.
    expr_forms: Vec<String>,
    /// All distinct lexical tokens checked for lookup & Poker-sus attention friction.
    friction_keys: Vec<String>,
}

/// Extracts structured Japanese anchors & expression forms from a grammar entry's pattern,
/// matchers, and reading for direct lexical extrapolation (`VocabStore` + `KnowledgeModel` + `rwkv_pool`)
/// and attention lookup-friction lookup.
fn extract_grammar_morphemes(
    entry: &GrammarEntry,
    ctx: &UserGrammarContext<'_>,
) -> ExtractedGrammarMorphemes {
    let mut expr_forms: Vec<String> = Vec::new();
    let mut expr_seen: HashSet<String> = HashSet::new();
    let mut core_anchors: Vec<(String, String)> = Vec::new();
    let mut core_seen: HashSet<String> = HashSet::new();
    let mut friction_keys: Vec<String> = Vec::new();
    let mut fric_seen: HashSet<String> = HashSet::new();

    let clean_jp = |raw: &str| -> String {
        raw.trim()
            .chars()
            .filter(|&c| {
                !matches!(
                    c,
                    '〜' | '～' | ' ' | '　' | '/' | '・' | '(' | ')' | '（' | '）' | '「' | '」' | '+'
                )
            })
            .collect()
    };
    let mut push_fric = |w: &str| {
        if !w.is_empty() && has_jp_char(w) && !is_symbol_only(w) && fric_seen.insert(w.to_string()) {
            friction_keys.push(w.to_string());
        }
    };
    let mut push_expr = |raw: &str| {
        let cleaned = clean_jp(raw);
        if cleaned.is_empty() || !has_jp_char(&cleaned) || is_symbol_only(&cleaned) {
            return;
        }
        push_fric(&cleaned);
        if expr_seen.insert(cleaned.clone()) {
            expr_forms.push(cleaned);
        }
    };

    // Strip English parenthetical notes from pattern (e.g. "〜から (Reason)")
    let pat_jp = entry
        .pattern
        .split('(')
        .next()
        .unwrap_or(&entry.pattern)
        .split('（')
        .next()
        .unwrap_or(&entry.pattern);
    for part in pat_jp.split(['/', '・', ' ']) {
        push_expr(part);
    }
    for m in &entry.matchers.patterns {
        push_expr(m);
    }
    for part in entry.reading.split(['/', '・', ' ', ',']) {
        push_expr(part);
    }

    // Extract canonical core lexical anchors from the first primary clause of `pat_jp`
    // (e.g., "〜わけだ" -> [("訳", "わけ")], "〜はずだ" -> [("筈", "はず")], "〜でさえ" -> [("さえ", "さえ")])
    let primary_clause = pat_jp.split('/').next().unwrap_or(pat_jp).trim();
    if let Some(morph) = ctx.morph {
        for tk in morph.tokenize_line_full(primary_clause, ctx.jmdict, ctx.jmnedict, None) {
            if tk.annotation || tk.pos == "記号" || tk.pos == "補助記号" {
                continue;
            }
            let lem = clean_jp(&tk.lemma);
            let surf = clean_jp(&tk.surface);
            if lem.is_empty() && surf.is_empty() {
                continue;
            }
            push_fric(&lem);
            push_fric(&surf);
            // Skip pure trailing copula / plain tense auxiliaries when a substantive stem exists
            let is_plain_copula = matches!(surf.as_str(), "だ" | "です" | "な" | "の" | "に" | "で")
                && (tk.pos == "助動詞" || tk.pos == "助詞");
            let key = if !lem.is_empty() { lem.clone() } else { surf.clone() };
            if !is_plain_copula && core_seen.insert(key.clone()) {
                // For particles / auxiliaries, avoid bogus Sudachi homophone kanji (e.g. と->外, いる->入る)
                let is_func = tk.pos == "助詞" || tk.pos == "助動詞" || tk.sub_pos == "非自立";
                let anchor_lem = if is_func { surf.clone() } else { key };
                core_anchors.push((anchor_lem, surf));
            }
        }
    } else {
        // Offline / unit-test fallback without Sudachi: strip trailing plain copula (だ/です)
        // from primary pattern & kanji matchers so e.g. `訳だ` -> `訳` and `わけだ` -> `わけ` still resolve cleanly!
        let mut stem_candidates: Vec<String> = Vec::new();
        for raw in std::iter::once(primary_clause).chain(entry.matchers.patterns.iter().map(|s| s.as_str())) {
            let cleaned = clean_jp(raw);
            for suf in ["です", "だ", "だね", "だな"] {
                if let Some(stem) = cleaned.strip_suffix(suf) {
                    if !stem.is_empty() && has_jp_char(stem) && !stem_candidates.contains(&stem.to_string()) {
                        stem_candidates.push(stem.to_string());
                    }
                }
            }
        }
        if !stem_candidates.is_empty() {
            // Pair kanji stem + kana stem (e.g. ("訳", "わけ")) as one unified core anchor
            let primary_stem = stem_candidates
                .iter()
                .find(|s| s.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c)))
                .cloned()
                .unwrap_or_else(|| stem_candidates[0].clone());
            let alt_stem = stem_candidates
                .iter()
                .find(|s| *s != &primary_stem)
                .cloned()
                .unwrap_or_else(|| primary_stem.clone());
            push_fric(&primary_stem);
            push_fric(&alt_stem);
            core_anchors.push((primary_stem, alt_stem));
        }
    }

    ExtractedGrammarMorphemes {
        core_anchors,
        expr_forms,
        friction_keys,
    }
}

/// Computes a continuous Bayesian acquisition probability `P(g) ∈ [0.00, 1.00]` for grammar point `g`
/// in additive log-odds space from 4 real empirical signals (ZERO hardcoded JLPT/known_n cutoffs!):
/// - Signal A: Direct lexical extrapolation from `VocabStore` + `KnowledgeModel` + `rwkv_pool` `R(t)`
/// - Signal B: Empirical exposure saturation `user_watched_cues * (hits_per_100k / 100_000)`
/// - Signal C: Behavioral attention & lookup/Poker-sus friction (`ctx.evidence`)
/// - Signal D: Explicit user state (`settled` -> `0.98`, explicit `unseen` capped below settled)
pub fn predict_grammar_prob(
    entry: &GrammarEntry,
    progress: &GrammarProgress,
    ctx: &UserGrammarContext<'_>,
) -> f64 {
    // Signal D: explicit user state
    let explicit_state = progress.states.get(&entry.id).map(|s| s.as_str());
    if explicit_state == Some("settled") {
        return 0.98;
    }

    // Smooth structural complexity prior (continuous in difficulty 1..5, zero JLPT cliffs)
    let diff = (entry.difficulty.clamp(1, 5) as f64) - 1.0;
    let base_logit = -2.25 - 0.78 * diff;

    // Signal A & Signal C: Structured lexical extrapolation + behavioral lookup/sus friction
    let extracted = extract_grammar_morphemes(entry, ctx);
    let mut max_lookup_delta = 0.0f64;
    let mut max_sus = 0.0f64;
    let mut total_lookups = 0u32;
    let mut has_rwkv_strong = false;

    for key in &extracted.friction_keys {
        let ev = ctx.evidence.get(key).copied().unwrap_or_default();
        if ev.lookup_delta.abs() > max_lookup_delta {
            max_lookup_delta = ev.lookup_delta.abs();
        }
        if ev.sus_scrutiny > max_sus {
            max_sus = ev.sus_scrutiny;
        }
        total_lookups = total_lookups.saturating_add(ev.lookups);
        if ev.rwkv_r.is_some_and(|r| r >= 0.80) {
            has_rwkv_strong = true;
        }
    }

    // Direct whole-expression mastery (MAX over matcher/pattern variants — NEVER diluted by unfound inflected forms!)
    let mut max_expr_p = 0.0f64;
    let mut has_direct_expr_known = false;
    for form in &extracted.expr_forms {
        let ev = ctx.evidence.get(form).copied().unwrap_or_default();
        if ctx.vocab.known.contains(form.as_str()) {
            has_direct_expr_known = true;
        }
        let p_f = ctx.knowledge.predict_continuum_prob_for_vocab(
            ctx.vocab,
            form,
            "",
            ctx.jmdict,
            ctx.freq,
            &ev,
        );
        if p_f > max_expr_p {
            max_expr_p = p_f;
        }
    }

    // Core anchor mastery across the pattern's actual parsed lexical headwords (e.g. `訳`/`わけ` for `〜わけだ`)
    let mut core_sum = 0.0f64;
    let mut core_known_cnt = 0usize;
    for (lem, surf) in &extracted.core_anchors {
        let ev_l = ctx.evidence.get(lem).copied().unwrap_or_default();
        let ev_s = ctx.evidence.get(surf).copied().unwrap_or_default();
        let p_l = ctx.knowledge.predict_continuum_prob_for_vocab(
            ctx.vocab,
            lem,
            "",
            ctx.jmdict,
            ctx.freq,
            &ev_l,
        );
        let p_s = if surf != lem && !surf.is_empty() {
            ctx.knowledge.predict_continuum_prob_for_vocab(
                ctx.vocab,
                surf,
                "",
                ctx.jmdict,
                ctx.freq,
                &ev_s,
            )
        } else {
            0.0
        };
        let best_p = p_l.max(p_s);
        core_sum += best_p;
        if ctx.vocab.known.contains(lem.as_str())
            || (!surf.is_empty() && ctx.vocab.known.contains(surf.as_str()))
            || best_p >= 0.88
        {
            core_known_cnt += 1;
        }
    }
    let core_cnt = extracted.core_anchors.len();
    let mean_core_p = if core_cnt > 0 {
        core_sum / (core_cnt as f64)
    } else {
        0.0
    };
    let effective_lex_p = mean_core_p.max(max_expr_p);
    // Simple lexical grammar (1–2 core anchors like 〜わけだ, 〜はずだ, 〜つもりだ, 〜でさえ) where the user
    // ALREADY explicitly knows every core word (e.g. `訳` at 0.97!) gets strong positive Bayesian mastery!
    let direct_simple_core_known = (core_cnt > 0 && core_cnt <= 2 && core_known_cnt == core_cnt)
        || has_direct_expr_known;

    // Signal B: Empirical exposure saturation from actual watched cue volume × hits_per_100k
    let watched_cues = estimate_user_watched_cues(ctx);
    let rate_per_100k = if entry.hits_per_100k > 0.0 {
        entry.hits_per_100k
    } else if entry.corpus_hits > 0 {
        (entry.corpus_hits as f64) * 0.6
    } else {
        0.0
    };
    let expected_seen = watched_cues * (rate_per_100k / 100_000.0);
    let exp_logit = 0.86 * (1.0 + expected_seen).ln();

    // Signal C: Behavioral lookup & Poker sus friction (pulls even ubiquitous patterns back into learning!)
    let sus_mult = if max_sus > 0.5 {
        1.0 + (max_sus - 0.5) * 1.6
    } else {
        1.0
    };
    let friction_logit =
        max_lookup_delta.min(5.0) * sus_mult + (total_lookups.min(4) as f64) * 0.55;

    let lex_logit = if core_cnt > 0 || !extracted.expr_forms.is_empty() {
        let mut base_lex = (effective_lex_p * 2.4 - 0.55).clamp(-0.55, 1.85);
        if has_rwkv_strong {
            base_lex = (base_lex + 0.45).min(2.25);
        }
        if direct_simple_core_known && friction_logit < 0.25 {
            // User already knows the core lexical anchor(s) cleanly (e.g. `訳` at 0.97 for `〜わけだ`)
            // — boost strongly so Sango doesn't re-teach grammar whose underlying word is already mastered!
            base_lex += if has_direct_expr_known { 2.6 } else { 2.2 };
        }
        base_lex
    } else {
        0.0
    };

    let cal_bias = progress.calibration_bias.clamp(-2.0, 2.0);
    let z = base_logit + lex_logit + exp_logit + cal_bias - friction_logit;
    let raw_p = 1.0 / (1.0 + (-z).exp());
    let mut prob = ((raw_p.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0);

    // Honor explicit user "unseen" reset so a deliberately reset lesson stays active
    if explicit_state == Some("unseen") && prob >= 0.45 {
        prob = 0.45;
    }
    prob
}

/// Computes continuous Marginal Immersion Gain for grammar point `g`:
/// `gain(g) = (1.0 - P(g)) * ln(1.0 + watched_hits_or_freq(g)) * clarity_factor(g)`
pub fn compute_marginal_immersion_gain(
    corpus: &GrammarCorpus,
    entry: &GrammarEntry,
    prob: f64,
    progress: &GrammarProgress,
    ctx: &UserGrammarContext<'_>,
) -> f64 {
    let mut has_watched_show = false;
    let mut has_watched_ep = false;
    let mut clarity_sum = 0.0f64;
    let mut clarity_cnt = 0usize;

    for cue in entry.sample_cues.iter().take(4) {
        if !cue.anime_id.is_empty() && ctx.watched_shows.contains(&cue.anime_id) {
            has_watched_show = true;
            if !cue.ep_id.is_empty()
                && ctx
                    .watched_episodes
                    .contains(&(cue.anime_id.clone(), cue.ep_id.clone()))
            {
                has_watched_ep = true;
            }
        }
        if !cue.lemmas.is_empty() {
            let (mean_p, _, cnt) = eval_vocab_clarity_from_lemmas(&cue.lemmas, ctx);
            if cnt > 0 {
                clarity_sum += mean_p;
                clarity_cnt += 1;
            }
        }
    }

    let base_freq = if entry.hits_per_100k > 0.0 {
        entry.hits_per_100k
    } else if entry.corpus_hits > 0 {
        entry.corpus_hits as f64
    } else {
        0.0
    };
    let dispersion = if entry.corpus_hits > 0 {
        ((entry.corpus_shows.max(1) as f64) / 10.0).clamp(0.45, 1.35)
    } else {
        0.55
    };
    let watched_mult = if has_watched_ep {
        1.65
    } else if has_watched_show {
        1.30
    } else {
        1.0
    };
    let twin_mult = if entry.near.iter().any(|nid| progress.state_of(nid) == "settled") {
        1.12
    } else {
        1.0
    };
    // Laplace-smoothed frequency so near-zero rare points tie-break smoothly by natural pedagogical readiness
    let watched_hits_or_freq = (base_freq + 1.0) * dispersion * watched_mult * twin_mult;

    let mean_clip_clarity = if clarity_cnt > 0 {
        clarity_sum / (clarity_cnt as f64)
    } else {
        0.52
    };
    let clarity_factor = 0.35 + 0.65 * mean_clip_clarity.clamp(0.0, 1.0);
    let order_frac = ((entry.pedagogical_order as f64) / (corpus.max_pedagogical_order.max(1) as f64)).clamp(0.0, 1.0);
    let cadence_smooth = 1.0 - 0.30 * order_frac;
    let complexity_damp = 1.0 / (1.0 + 0.12 * ((entry.difficulty.clamp(1, 5) as f64) - 1.0));

    (1.0 - prob).max(0.01)
        * (1.0 + watched_hits_or_freq).ln()
        * clarity_factor
        * cadence_smooth
        * complexity_damp
}

/// Returns entry indices sorted by continuous Bayesian Marginal Immersion Gain (`gain(g)`).
/// Points with inferred `P(g) >= 0.82` (and no explicit `"reading"`/`"unseen"` override) settle
/// naturally behind the live frontier while remaining browsable in the Overview Map & Search.
pub fn rank_entry_indices(
    corpus: &GrammarCorpus,
    progress: &GrammarProgress,
    ctx: &UserGrammarContext<'_>,
) -> Vec<usize> {
    // 1. Compute continuous Bayesian P(g) for every entry and populate ephemeral `auto_settled`
    let mut probs: Vec<f64> = Vec::with_capacity(corpus.entries.len());
    let mut inferred_settled: HashSet<String> = HashSet::new();
    let mut cached_map: HashMap<String, f64> = if !progress.acct_key.is_empty() {
        HashMap::with_capacity(corpus.entries.len())
    } else {
        HashMap::new()
    };
    for e in &corpus.entries {
        let p = predict_grammar_prob(e, progress, ctx);
        if !progress.states.contains_key(&e.id) && p >= GRAMMAR_INFERRED_SETTLED_MIN {
            inferred_settled.insert(e.id.clone());
        }
        if !progress.acct_key.is_empty() {
            cached_map.insert(e.id.clone(), p);
        }
        probs.push(p);
    }
    progress.set_auto_settled(inferred_settled);
    if !progress.acct_key.is_empty() {
        store_cached_probs(&progress.acct_key, cached_map);
    }

    // 2. Rank live frontier points descending by Marginal Immersion Gain; sink settled behind them
    let mut scored: Vec<(usize, u8, f64, u32)> = corpus
        .entries
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let eff_state = progress.state_of(&e.id);
            let settled_bucket: u8 = if eff_state == "settled" { 1 } else { 0 };
            let sort_val = if settled_bucket == 0 {
                // Negate gain so ascending sort places highest Marginal Immersion Gain first
                -compute_marginal_immersion_gain(corpus, e, probs[i], progress, ctx)
            } else {
                e.pedagogical_order as f64
            };
            (i, settled_bucket, sort_val, e.pedagogical_order)
        })
        .collect();

    scored.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then_with(|| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal))
            .then_with(|| a.3.cmp(&b.3))
            .then_with(|| a.0.cmp(&b.0))
    });
    scored.into_iter().map(|(i, _, _, _)| i).collect()
}

/// Picks the natural active lesson ID (`reading_id`):
/// 1. `progress.last_opened_id` if present in the stream and not yet settled
/// 2. First `"reading"` lesson in ranked order
/// 3. First `"unseen"` (highest-gain next) lesson in ranked order
/// 4. First lesson in ranked order if all are settled
pub fn resolve_reading_id(
    corpus: &GrammarCorpus,
    ranked_indices: &[usize],
    progress: &GrammarProgress,
) -> String {
    if ranked_indices.is_empty() {
        return String::new();
    }
    if !progress.last_opened_id.is_empty()
        && progress.state_of(&progress.last_opened_id) != "settled"
        && ranked_indices
            .iter()
            .any(|&i| corpus.entries[i].id == progress.last_opened_id)
    {
        return progress.last_opened_id.clone();
    }
    if let Some(&idx) = ranked_indices
        .iter()
        .find(|&&i| progress.state_of(&corpus.entries[i].id) == "reading")
    {
        return corpus.entries[idx].id.clone();
    }
    if let Some(&idx) = ranked_indices
        .iter()
        .find(|&&i| progress.state_of(&corpus.entries[i].id) == "unseen")
    {
        return corpus.entries[idx].id.clone();
    }
    corpus.entries[ranked_indices[0]].id.clone()
}

// ================= FAST JP / READING / EN / NUANCE SEARCH =================

fn normalize_query(q: &str) -> String {
    katakana_to_hiragana(&q.trim().to_ascii_lowercase())
        .replace('〜', "")
        .replace('～', "")
}

pub fn search_score(entry: &GrammarEntry, raw_query: &str) -> Option<i32> {
    let q_norm = normalize_query(raw_query);
    if q_norm.is_empty() {
        return Some(0);
    }
    let pat_norm = normalize_query(&entry.pattern);
    let read_norm = normalize_query(&entry.reading);
    let meaning_low = entry.meaning_short.to_ascii_lowercase();
    let struct_norm = normalize_query(&entry.structure);
    let intuition_low = entry.intuition.to_ascii_lowercase();
    let jlpt_low = entry.jlpt.to_ascii_lowercase();
    let const_low = entry.constellation.to_ascii_lowercase();

    if pat_norm == q_norm || read_norm == q_norm || entry.id.eq_ignore_ascii_case(raw_query.trim()) {
        return Some(1000);
    }
    if pat_norm.starts_with(&q_norm) || read_norm.starts_with(&q_norm) {
        return Some(750);
    }
    if pat_norm.contains(&q_norm) || read_norm.contains(&q_norm) {
        return Some(520);
    }
    if meaning_low.contains(&q_norm) {
        return Some(360);
    }
    if struct_norm.contains(&q_norm) {
        return Some(240);
    }
    if jlpt_low == q_norm || const_low == q_norm {
        return Some(200);
    }
    if intuition_low.contains(&q_norm) {
        return Some(130);
    }
    None
}

// ================= PAYLOAD BUILDERS =================

pub fn build_near_refs(corpus: &GrammarCorpus, entry: &GrammarEntry) -> Vec<GrammarNearRef> {
    let mut out = Vec::new();
    let mut seen: HashSet<&str> = HashSet::new();
    for nid in &entry.near {
        if nid == &entry.id || !seen.insert(nid.as_str()) {
            continue;
        }
        if let Some(target) = corpus.get(nid) {
            out.push(GrammarNearRef {
                id: target.id.clone(),
                pattern: target.pattern.clone(),
                meaning_short: target.meaning_short.clone(),
            });
        }
    }
    out
}

pub fn build_lesson_payload(
    corpus: &GrammarCorpus,
    entry: &GrammarEntry,
    progress: &GrammarProgress,
    ctx: &UserGrammarContext<'_>,
) -> GrammarLessonPayload {
    let pattern_tokens = tokenize_with_status(&entry.pattern, ctx);
    let examples = select_top_examples(entry, ctx, 3);
    GrammarLessonPayload {
        id: entry.id.clone(),
        pattern: entry.pattern.clone(),
        reading: entry.reading.clone(),
        pattern_tokens,
        meaning_short: entry.meaning_short.clone(),
        intuition: entry.intuition.clone(),
        structure: entry.structure.clone(),
        constellation: entry.constellation.clone(),
        jlpt: entry.jlpt.clone(),
        register: entry.register.clone(),
        near: build_near_refs(corpus, entry),
        state: progress.state_of(&entry.id).to_string(),
        examples,
    }
}

pub fn build_map_node(
    corpus: &GrammarCorpus,
    entry: &GrammarEntry,
    progress: &GrammarProgress,
) -> GrammarMapNode {
    GrammarMapNode {
        id: entry.id.clone(),
        pattern: entry.pattern.clone(),
        reading: entry.reading.clone(),
        meaning_short: entry.meaning_short.clone(),
        intuition: entry.intuition.clone(),
        structure: entry.structure.clone(),
        constellation: entry.constellation.clone(),
        jlpt: entry.jlpt.clone(),
        state: progress.state_of(&entry.id).to_string(),
        near: build_near_refs(corpus, entry),
    }
}

pub const GRAMMAR_CHAPTER_ORDER: [&str; 6] = ["N5", "N4", "N3", "N2", "N1", "Spoken"];

pub fn normalize_chapter_id(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "n5" => Some("N5"),
        "n4" => Some("N4"),
        "n3" => Some("N3"),
        "n2" => Some("N2"),
        "n1" => Some("N1"),
        "spoken" | "casual" | "colloquial" => Some("Spoken"),
        _ => None,
    }
}

pub fn entry_chapter_id(entry: &GrammarEntry) -> &'static str {
    if let Some(ch) = normalize_chapter_id(&entry.jlpt) {
        return ch;
    }
    if entry.constellation.eq_ignore_ascii_case("spoken") {
        return "Spoken";
    }
    match entry.difficulty {
        1 => "N5",
        2 => "N4",
        3 => "N3",
        4 => "N2",
        _ => "N1",
    }
}

pub fn build_chapter_summaries(
    corpus: &GrammarCorpus,
    progress: &GrammarProgress,
) -> Vec<GrammarChapterSummary> {
    let mut totals: HashMap<&'static str, usize> = HashMap::new();
    let mut settleds: HashMap<&'static str, usize> = HashMap::new();
    for e in &corpus.entries {
        let ch = entry_chapter_id(e);
        *totals.entry(ch).or_insert(0) += 1;
        if progress.state_of(&e.id) == "settled" {
            *settleds.entry(ch).or_insert(0) += 1;
        }
    }
    GRAMMAR_CHAPTER_ORDER
        .iter()
        .map(|&cid| GrammarChapterSummary {
            id: cid.to_string(),
            label: cid.to_string(),
            total: *totals.get(cid).unwrap_or(&0),
            settled: *settleds.get(cid).unwrap_or(&0),
        })
        .collect()
}

pub fn build_constellation_summaries(
    corpus: &GrammarCorpus,
    progress: &GrammarProgress,
) -> Vec<GrammarConstellationSummary> {
    let mut totals: HashMap<&str, usize> = HashMap::new();
    let mut settleds: HashMap<&str, usize> = HashMap::new();
    for e in &corpus.entries {
        *totals.entry(e.constellation.as_str()).or_insert(0) += 1;
        if progress.state_of(&e.id) == "settled" {
            *settleds.entry(e.constellation.as_str()).or_insert(0) += 1;
        }
    }
    corpus
        .constellations
        .iter()
        .map(|c| GrammarConstellationSummary {
            id: c.id.clone(),
            name: c.name.clone(),
            jp: c.jp.clone(),
            description: c.description.clone(),
            total: *totals.get(c.id.as_str()).unwrap_or(&0),
            settled: *settleds.get(c.id.as_str()).unwrap_or(&0),
        })
        .collect()
}

// ================= UNIT TESTS =================

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_root(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("sango_grammar_test_{}_{}", tag, nanos));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    fn sample_corpus_json() -> &'static str {
        r#"{
          "schema_version": 1,
          "generated_at": "2026-12-14T16:00:00Z",
          "corpus_stats": { "total_entries": 4, "shows_scanned": 20, "episodes_scanned": 593, "total_cues_scanned": 239305, "entries_with_hits": 3 },
          "constellations": [
            { "id": "foundations", "name": "Foundations", "jp": "基礎", "description": "Core grammar." },
            { "id": "contrast", "name": "Contrast", "jp": "逆接", "description": "Friction and concession." },
            { "id": "nuance_formal", "name": "Formal", "jp": "硬い", "description": "Literary forms." }
          ],
          "entries": [
            {
              "id": "g_wa",
              "pattern": "〜は",
              "reading": "は",
              "meaning_short": "topic marker",
              "intuition": "Frames what the sentence is about.",
              "structure": "Noun + は",
              "constellation": "foundations",
              "jlpt": "N5",
              "difficulty": 1,
              "register": "neutral",
              "pedagogical_order": 1,
              "near": [],
              "matchers": { "patterns": ["は"], "negative_guards": [] },
              "corpus_hits": 12000,
              "corpus_shows": 20,
              "hits_per_100k": 5000.0,
              "rarity_tier": "ubiquitous",
              "sample_cues": [],
              "fallback_examples": [
                { "jp": "私は学生です。", "en": "I am a student.", "hl_text": "は" }
              ]
            },
            {
              "id": "g_rare_mid",
              "pattern": "〜といえども",
              "reading": "といえども",
              "meaning_short": "even though (formal)",
              "intuition": "Elevated literary concession.",
              "structure": "Noun + といえども",
              "constellation": "contrast",
              "jlpt": "N1",
              "difficulty": 5,
              "register": "literary",
              "pedagogical_order": 42,
              "near": ["g_noni"],
              "matchers": { "patterns": ["といえども"], "negative_guards": [] },
              "corpus_hits": 0,
              "corpus_shows": 0,
              "hits_per_100k": 0.0,
              "rarity_tier": "rare",
              "sample_cues": [],
              "fallback_examples": [
                { "jp": "達人といえども間違うことがある。", "en": "Even a master makes mistakes.", "hl_text": "といえども" }
              ]
            },
            {
              "id": "g_noni",
              "pattern": "〜のに",
              "reading": "のに",
              "meaning_short": "even though; despite",
              "intuition": "Carries quiet surprise or frustration when reality clashes with expectation.",
              "structure": "Plain form / な-adjな + のに",
              "constellation": "contrast",
              "jlpt": "N4",
              "difficulty": 2,
              "register": "neutral",
              "pedagogical_order": 46,
              "near": ["g_rare_mid"],
              "matchers": { "patterns": ["のに"], "negative_guards": [] },
              "corpus_hits": 840,
              "corpus_shows": 19,
              "hits_per_100k": 351.0,
              "rarity_tier": "ubiquitous",
              "sample_cues": [
                {
                  "anime_id": "unwatched-show",
                  "show_title": "Unwatched Show",
                  "ep_id": "ep-01",
                  "ep_label": "Ep 1",
                  "start_sec": 12.0,
                  "end_sec": 15.0,
                  "jp": "難解な理論を説明したのに通じなかった。",
                  "en": "I explained the abstruse theory, yet it didn't get through.",
                  "span_start": 10,
                  "span_end": 12,
                  "hl_text": "のに",
                  "lemmas": ["難解", "理論", "説明", "通じる"]
                },
                {
                  "anime_id": "steins-gate",
                  "show_title": "Steins;Gate",
                  "ep_id": "ep-06",
                  "ep_label": "Ep 6",
                  "start_sec": 120.5,
                  "end_sec": 123.8,
                  "jp": "(岡部) 私(わたし)は待っていたのに来なかった。",
                  "en": "Even though I was waiting, you didn't come.",
                  "span_start": 17,
                  "span_end": 19,
                  "hl_text": "のに",
                  "lemmas": ["私", "待つ", "来る"]
                }
              ],
              "fallback_examples": [
                { "jp": "雨が降っているのに出かけた。", "en": "Went out even though it was raining.", "hl_text": "のに" }
              ]
            },
            {
              "id": "g_yue_ni",
              "pattern": "〜ゆえに",
              "reading": "ゆえに",
              "meaning_short": "therefore; because of",
              "intuition": "Formal logical consequence.",
              "structure": "Plain form + ゆえに",
              "constellation": "nuance_formal",
              "jlpt": "N1",
              "difficulty": 5,
              "register": "formal",
              "pedagogical_order": 380,
              "near": [],
              "matchers": { "patterns": ["ゆえに"], "negative_guards": [] },
              "corpus_hits": 2,
              "corpus_shows": 1,
              "hits_per_100k": 0.8,
              "rarity_tier": "rare",
              "sample_cues": [],
              "fallback_examples": [
                { "jp": "我思う、ゆえに我あり。", "en": "I think, therefore I am.", "hl_text": "ゆえに" }
              ]
            }
          ]
        }"#
    }

    #[test]
    fn test_corpus_loading_and_missing_fallback() {
        let missing_root = make_temp_root("missing");
        let fallback = load_corpus(&missing_root);
        assert!(fallback.is_empty());
        assert_eq!(fallback.constellations.len(), 7);

        let present_root = make_temp_root("present");
        fs::create_dir_all(present_root.join("data")).unwrap();
        fs::write(present_root.join("data/grammar_corpus.json"), sample_corpus_json()).unwrap();
        let loaded = load_corpus(&present_root);
        assert_eq!(loaded.len(), 4);
        assert_eq!(loaded.get("g_noni").unwrap().pattern, "〜のに");

        let _ = fs::remove_dir_all(&missing_root);
        let _ = fs::remove_dir_all(&present_root);
    }

    #[test]
    fn test_natural_cadence_ordering_and_invisible_g1_lift() {
        let corpus = GrammarCorpus::from_json_str(sample_corpus_json()).unwrap();
        let mut vocab = VocabStore::default();
        vocab.set_status("私", "known");
        vocab.set_status("待つ", "known");
        vocab.set_status("来る", "known");

        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let ev = HashMap::new();
        let mut watched_shows = HashSet::new();
        watched_shows.insert("steins-gate".to_string());
        let mut watched_eps = HashSet::new();
        watched_eps.insert(("steins-gate".to_string(), "ep-06".to_string()));

        let ctx = UserGrammarContext {
            vocab: &vocab,
            knowledge: &km,
            evidence: &ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows,
            watched_episodes: watched_eps,
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };

        let mut progress = GrammarProgress::default();
        let ranked = rank_entry_indices(&corpus, &progress, &ctx);
        let ids: Vec<&str> = ranked.iter().map(|&i| corpus.entries[i].id.as_str()).collect();

        // Tae Kim foundation `g_wa` (order 1) stays first; formal N1 `g_yue_ni` (order 380) stays last;
        // between mid-stage peers (order 42 vs 46), watched + ubiquitous + g+1 `g_noni` naturally lifts ahead of rare 0-hit `g_rare_mid`!
        assert_eq!(ids[0], "g_wa");
        assert_eq!(ids[1], "g_noni");
        assert_eq!(ids[2], "g_rare_mid");
        assert_eq!(ids[3], "g_yue_ni");

        // Unsettled reading_id starts at `g_wa`; once `g_wa` is settled, advances cleanly to `g_noni`
        assert_eq!(resolve_reading_id(&corpus, &ranked, &progress), "g_wa");
        progress.states.insert("g_wa".to_string(), "settled".to_string());
        assert_eq!(resolve_reading_id(&corpus, &ranked, &progress), "g_noni");
    }

    #[test]
    fn test_per_user_progress_persistence_and_isolation() {
        let root = make_temp_root("progress");
        let corpus = GrammarCorpus::from_json_str(sample_corpus_json()).unwrap();

        let p1 = update_progress(&root, "default", "g_wa", "reading", 1_700_000_001).unwrap();
        assert_eq!(p1.state_of("g_wa"), "reading");
        assert_eq!(p1.last_opened_id, "g_wa");
        assert_eq!(*p1.seen_counts.get("g_wa").unwrap(), 1);

        let p2 = update_progress(&root, "default", "g_wa", "settled", 1_700_000_002).unwrap();
        assert_eq!(p2.state_of("g_wa"), "settled");
        assert_eq!(p2.settled_count_in(&corpus), 1);
        assert_eq!(*p2.seen_counts.get("g_wa").unwrap(), 2);

        // Separate account stays completely isolated
        let peer = load_progress(&root, "peer_schoenin");
        assert_eq!(peer.state_of("g_wa"), "unseen");
        assert_eq!(peer.settled_count_in(&corpus), 0);

        // Persisted atomically on disk and reloadable
        let reloaded = load_progress(&root, "default");
        assert_eq!(reloaded.state_of("g_wa"), "settled");
        assert_eq!(reloaded.updated_at_ms, 1_700_000_002);

        // Resetting back to unseen decrements settled_count
        let p3 = update_progress(&root, "default", "g_wa", "unseen", 1_700_000_003).unwrap();
        assert_eq!(p3.state_of("g_wa"), "unseen");
        assert_eq!(p3.settled_count_in(&corpus), 0);

        // Invalid state rejected cleanly
        assert!(update_progress(&root, "default", "g_wa", "bogus", 1_700_000_004).is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_clip_cleaning_highlight_span_and_g1_selection() {
        let corpus = GrammarCorpus::from_json_str(sample_corpus_json()).unwrap();
        let entry = corpus.get("g_noni").unwrap();

        let mut vocab = VocabStore::default();
        vocab.set_status("私", "known");
        vocab.set_status("待つ", "known");
        vocab.set_status("来る", "known");

        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let ev = HashMap::new();
        let mut watched_shows = HashSet::new();
        watched_shows.insert("steins-gate".to_string());
        let mut watched_eps = HashSet::new();
        watched_eps.insert(("steins-gate".to_string(), "ep-06".to_string()));

        let ctx = UserGrammarContext {
            vocab: &vocab,
            knowledge: &km,
            evidence: &ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows,
            watched_episodes: watched_eps,
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };

        let examples = select_top_examples(entry, &ctx, 3);
        assert_eq!(examples.len(), 3);

        // #1 must be the watched Steins;Gate g+1 clip, stripped of `(岡部) ` speaker tag & `(わたし)` inline ruby!
        let top = &examples[0];
        assert_eq!(top.anime_id, "steins-gate");
        assert_eq!(top.jp, "私は待っていたのに来なかった。");
        assert!(!top.jp.contains("岡部"));
        assert!(!top.jp.contains("わたし"));

        // Exact UTF-16 highlight span must slice cleanly to `のに` on the cleaned sentence!
        let hs = top.hl_start.expect("hl_start must be present");
        let he = top.hl_end.expect("hl_end must be present");
        assert_eq!(slice_by_utf16_range(&top.jp, hs, he), Some("のに"));
        assert_eq!(top.hl_text, "のに");

        // Token surfaces must concatenate losslessly back to cleaned `jp`
        let rebuilt: String = top.tokens.iter().map(|t| t.surface.as_str()).collect();
        assert_eq!(rebuilt, top.jp);
        assert!(!top.tokens.is_empty());
    }

    #[test]
    fn test_grammar_search_jp_reading_and_english() {
        let corpus = GrammarCorpus::from_json_str(sample_corpus_json()).unwrap();
        let noni = corpus.get("g_noni").unwrap();
        let wa = corpus.get("g_wa").unwrap();

        assert!(search_score(noni, "のに").unwrap() >= 1000);
        assert!(search_score(noni, "〜のに").unwrap() >= 1000);
        assert!(search_score(noni, "ノニ").unwrap() >= 1000);
        assert!(search_score(noni, "despite").unwrap() >= 300);
        assert!(search_score(noni, "frustration").unwrap() >= 100);
        assert!(search_score(wa, "despite").is_none());
    }

    #[test]
    fn test_grammar_progress_fails_closed_on_corrupt_json_and_recovers_from_bak() {
        let root = make_temp_root("corrupt_fail_closed");
        let p = progress_path(&root, "u_corrupt");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, "{{corrupt_grammar_json").unwrap();

        assert!(
            update_progress(&root, "u_corrupt", "g_wa", "settled", 1_700_000_010).is_err(),
            "update_progress must fail closed on corrupt progress file"
        );
        assert_eq!(
            fs::read_to_string(&p).unwrap(),
            "{{corrupt_grammar_json",
            "corrupt progress file must NOT be overwritten"
        );

        // Two valid writes create .bak; corrupting primary must recover from .bak
        update_progress(&root, "u_bak", "g_wa", "reading", 1_700_000_001).unwrap();
        update_progress(&root, "u_bak", "g_noni", "settled", 1_700_000_002).unwrap();
        let p_bak_acct = progress_path(&root, "u_bak");
        assert!(crate::vocab::backup_path_for(&p_bak_acct).exists());

        fs::write(&p_bak_acct, "{{truncated").unwrap();
        let recovered = load_progress_checked(&root, "u_bak").unwrap();
        assert_eq!(recovered.state_of("g_wa"), "reading");

        let updated = update_progress(&root, "u_bak", "g_kara", "settled", 1_700_000_003).unwrap();
        assert_eq!(updated.state_of("g_wa"), "reading");
        assert_eq!(updated.state_of("g_kara"), "settled");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_bayesian_continuous_grammar_prob_marginal_gain_and_lookup_friction() {
        let corpus_path = Path::new("data/grammar_corpus.json");
        let corpus = if corpus_path.is_file() {
            let raw = fs::read_to_string(corpus_path).expect("read grammar_corpus.json");
            GrammarCorpus::from_json_str(&raw).expect("parse grammar_corpus.json")
        } else {
            GrammarCorpus::from_json_str(sample_corpus_json()).unwrap()
        };
        let da_entry = corpus.get("g_da_desu").or_else(|| corpus.get("g_wa")).unwrap();

        // 1. Beginner (0 watched, 0 known): P(〜だ/〜です) stays genuinely low and ubiquitous foundations float first
        let empty_vocab = VocabStore::default();
        let km0 = KnowledgeModel::build_with_freq(&empty_vocab, None);
        let empty_ev = HashMap::new();
        let ctx_beg = UserGrammarContext {
            vocab: &empty_vocab,
            knowledge: &km0,
            evidence: &empty_ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows: HashSet::new(),
            watched_episodes: HashSet::new(),
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };
        let prog_beg = GrammarProgress::default();
        let p_beg = predict_grammar_prob(da_entry, &prog_beg, &ctx_beg);
        assert!(p_beg < 0.20, "beginner P(foundation) must stay low, got {}", p_beg);
        let ranked_beg = rank_entry_indices(&corpus, &prog_beg, &ctx_beg);
        let beg_settled = prog_beg.settled_count_in(&corpus);
        assert!(
            beg_settled <= 5,
            "0-word beginner must infer <= 5 settled points, got {}",
            beg_settled
        );
        let top_beg = &corpus.entries[ranked_beg[0]];
        assert!(
            top_beg.hits_per_100k >= 1000.0,
            "beginner must open on ubiquitous foundational grammar, got {} (h100k={})",
            top_beg.id,
            top_beg.hits_per_100k
        );

        // 2. Smooth continuity (ZERO JLPT step-cliff at 299 -> 300 or 2199 -> 2200!)
        let mut vocab_smooth = VocabStore::default();
        for i in 0..299 {
            vocab_smooth.known.insert(format!("語{}", i));
        }
        let km_299 = KnowledgeModel::build_with_freq(&vocab_smooth, None);
        let ctx_299 = UserGrammarContext {
            vocab: &vocab_smooth,
            knowledge: &km_299,
            evidence: &empty_ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows: HashSet::new(),
            watched_episodes: HashSet::new(),
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };
        let p_299 = predict_grammar_prob(da_entry, &prog_beg, &ctx_299);
        vocab_smooth.known.insert("語299".into());
        let km_300 = KnowledgeModel::build_with_freq(&vocab_smooth, None);
        let ctx_300 = UserGrammarContext {
            vocab: &vocab_smooth,
            knowledge: &km_300,
            evidence: &empty_ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows: HashSet::new(),
            watched_episodes: HashSet::new(),
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };
        let p_300 = predict_grammar_prob(da_entry, &prog_beg, &ctx_300);
        assert!(
            (p_300 - p_299).abs() <= 0.02 && p_300 >= p_299,
            "P(g) must vary smoothly with zero step-cliffs: p_299={} vs p_300={}",
            p_299,
            p_300
        );

        // 3. Experienced immerser (2,438 known, 30 watched episodes):
        //    Vocab-implied lifetime exposure naturally settles >= 150 N5/N4/early-N3 patterns
        //    (including 〜こと/〜の, 〜か, 〜たら, 〜じゃん, 〜のに, 〜のだ) and opens on rich intermediate grammar!
        let mut vocab_exp = VocabStore::default();
        for i in 0..2_428 {
            vocab_exp.known.insert(format!("既知語{}", i));
        }
        for w in ["だ", "です", "は", "が", "の", "訳", "方", "ため", "こと", "しまう"] {
            vocab_exp.known.insert(w.to_string());
        }
        let km_exp = KnowledgeModel::build_with_freq(&vocab_exp, None);
        let mut watched_shows = HashSet::new();
        watched_shows.insert("steins-gate".to_string());
        let mut watched_eps = HashSet::new();
        for ep in 1..=30 {
            watched_eps.insert(("steins-gate".to_string(), format!("ep-{:02}", ep)));
        }
        let ctx_exp = UserGrammarContext {
            vocab: &vocab_exp,
            knowledge: &km_exp,
            evidence: &empty_ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows: watched_shows.clone(),
            watched_episodes: watched_eps.clone(),
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };
        let prog_exp = GrammarProgress::default();
        let p_da_exp = predict_grammar_prob(da_entry, &prog_exp, &ctx_exp);
        assert!(
            p_da_exp >= GRAMMAR_INFERRED_SETTLED_MIN,
            "experienced immerser must naturally infer high P(da/desu) >= 0.82, got {}",
            p_da_exp
        );
        let ranked_exp = rank_entry_indices(&corpus, &prog_exp, &ctx_exp);
        let top_exp_id = resolve_reading_id(&corpus, &ranked_exp, &prog_exp);
        assert_eq!(prog_exp.state_of(&da_entry.id), "settled");
        if corpus.len() >= 400 {
            let exp_settled = prog_exp.settled_count_in(&corpus);
            assert!(
                exp_settled >= 150,
                "2,438-word immerser must naturally infer >= 150 settled points, got {}",
                exp_settled
            );
            for must_settle in [
                "g_koto_no_nominal",
                "g_ka_question",
                "g_tara_cond",
                "g_wake_da",
                "g_jan",
                "g_noni",
                "g_no_da_nda",
            ] {
                if let Some(e) = corpus.get(must_settle) {
                    assert_eq!(
                        prog_exp.state_of(must_settle),
                        "settled",
                        "expected {} ({}) to be naturally settled for 2,438-word immerser (p={})",
                        must_settle,
                        e.pattern,
                        predict_grammar_prob(e, &prog_exp, &ctx_exp)
                    );
                }
            }
        }
        assert_ne!(
            top_exp_id, da_entry.id,
            "experienced immerser must NOT open on already-absorbed {}",
            da_entry.pattern
        );
        let top_exp = corpus.get(&top_exp_id).unwrap();
        let top_exp_p = predict_grammar_prob(top_exp, &prog_exp, &ctx_exp);
        assert!(
            top_exp_p < GRAMMAR_INFERRED_SETTLED_MIN,
            "top live frontier entry {} must have P < 0.82, got {}",
            top_exp.pattern,
            top_exp_p
        );

        // 4. Signal C: Looking up a grammar morpheme pulls P(g) sharply down & lifts it back into active stream!
        let mut friction_ev = HashMap::new();
        for key in ["だ", "です", "は"] {
            friction_ev.insert(
                key.to_string(),
                ContinuumEvidence {
                    lookup_delta: 4.0,
                    sus_scrutiny: 0.90,
                    lookups: 3,
                    ..Default::default()
                },
            );
        }
        let ctx_fric = UserGrammarContext {
            vocab: &vocab_exp,
            knowledge: &km_exp,
            evidence: &friction_ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows,
            watched_episodes: watched_eps,
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };
        let prog_fric = GrammarProgress::default();
        let p_da_fric = predict_grammar_prob(da_entry, &prog_fric, &ctx_fric);
        assert!(
            p_da_fric < p_da_exp && p_da_fric < GRAMMAR_INFERRED_SETTLED_MIN,
            "lookup friction must drop P(g) below settled threshold: {} -> {}",
            p_da_exp,
            p_da_fric
        );
        let ranked_fric = rank_entry_indices(&corpus, &prog_fric, &ctx_fric);
        assert_eq!(
            prog_fric.state_of(&da_entry.id),
            "unseen",
            "lookup friction must un-settle struggled grammar back into active stream"
        );
        let fric_pos = ranked_fric
            .iter()
            .position(|&i| corpus.entries[i].id == da_entry.id)
            .unwrap();
        assert!(
            fric_pos < 5,
            "high-frequency struggled grammar must lift right back near top of stream, got pos {}",
            fric_pos
        );
    }

    #[test]
    fn test_adaptive_bayesian_calibration_bias_nudges_and_persists() {
        let root = make_temp_root("cal_bias");
        let corpus = GrammarCorpus::from_json_str(sample_corpus_json()).unwrap();
        let noni = corpus.get("g_noni").unwrap();

        let vocab = VocabStore::default();
        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let ev = HashMap::new();
        let ctx = UserGrammarContext {
            vocab: &vocab,
            knowledge: &km,
            evidence: &ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows: HashSet::new(),
            watched_episodes: HashSet::new(),
            watched_positions: HashMap::new(),
            watched_ep_order: Vec::new(),
            media_root: None,
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };

        let prog0 = load_progress(&root, "acct_cal");
        let _ = rank_entry_indices(&corpus, &prog0, &ctx);
        let p_before = predict_grammar_prob(noni, &prog0, &ctx);
        assert!(p_before < 0.30);

        // Marking `g_wa` settled when predicted low nudges `calibration_bias` upward and lifts `P(g_noni)`
        let prog1 = update_progress(&root, "acct_cal", "g_wa", "settled", 1_700_000_100).unwrap();
        assert!(prog1.calibration_bias > 0.05, "settled click must raise calibration_bias");

        // Reloading from disk preserves calibration_bias cleanly
        let reloaded = load_progress(&root, "acct_cal");
        assert!((reloaded.calibration_bias - prog1.calibration_bias).abs() < 1e-6);

        // Repeated settled feedback shifts `P(g_noni)` smoothly upward, while unseen resets nudge downward, clamped to [-2, 2]
        let mut p_sim = reloaded.clone();
        for _ in 0..8 {
            apply_calibration_feedback(&mut p_sim, "settled", 0.30);
        }
        let p_after_up = predict_grammar_prob(noni, &p_sim, &ctx);
        assert!(
            p_after_up > p_before,
            "positive calibration_bias must smoothly increase P(g): {} -> {}",
            p_before,
            p_after_up
        );
        for _ in 0..40 {
            apply_calibration_feedback(&mut p_sim, "settled", 0.10);
        }
        assert!((p_sim.calibration_bias - 2.0).abs() < 1e-6);
        for _ in 0..80 {
            apply_calibration_feedback(&mut p_sim, "unseen", 0.90);
        }
        assert!((p_sim.calibration_bias + 2.0).abs() < 1e-6);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_watched_episode_harvesting_spoiler_guard_and_scene_context() {
        let root = make_temp_root("watched_scene");
        let media_root = root.join("media");
        let show_dir = media_root.join("my-hero");
        fs::create_dir_all(show_dir.join(".tokens")).unwrap();
        fs::create_dir_all(show_dir.join(".subs_en")).unwrap();

        let tok_json = r#"{
          "version": 8,
          "anime_id": "my-hero",
          "episode_id": "ep-04",
          "subtitle_file": "MHA_04.srt",
          "sentences": [
            { "start": 100.0, "end": 102.0, "text": "今日は晴れると思った。", "lemmas": ["今日", "晴れる", "思う"] },
            { "start": 104.5, "end": 107.0, "text": "（出久(いずく)）雨なのに走り出したんだ！", "lemmas": ["雨", "走り出す"] },
            { "start": 108.5, "end": 111.0, "text": "大丈夫か、デク！", "lemmas": ["大丈夫"] },
            { "start": 500.0, "end": 503.0, "text": "約束したのに間に合わなかった。", "lemmas": ["約束", "間に合う"] }
          ]
        }"#;
        fs::write(show_dir.join(".tokens/ep-04.json"), tok_json).unwrap();

        let en_srt = "\
1\n00:01:40,000 --> 00:01:42,000\nI thought it would be sunny today.\n\n\
2\n00:01:44,500 --> 00:01:47,000\nEven though it's raining, he started running!\n\n\
3\n00:01:48,500 --> 00:01:51,000\nAre you okay, Deku?!\n\n\
4\n00:08:20,000 --> 00:08:23,000\nEven though I promised, I didn't make it.\n";
        fs::write(show_dir.join(".subs_en/MHA_04.en.srt"), en_srt).unwrap();

        let corpus = GrammarCorpus::from_json_str(sample_corpus_json()).unwrap();
        let entry = corpus.get("g_noni").unwrap();

        let mut vocab = VocabStore::default();
        for w in ["雨", "走り出す", "今日", "晴れる", "思う", "大丈夫"] {
            vocab.set_status(w, "known");
        }
        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let ev = HashMap::new();
        let mut watched_shows = HashSet::new();
        watched_shows.insert("my-hero".to_string());
        let mut watched_eps = HashSet::new();
        watched_eps.insert(("my-hero".to_string(), "ep-04".to_string()));
        let mut watched_positions = HashMap::new();
        // User has watched up to 200s (so 104.5s is seen, 500s is a future spoiler!)
        watched_positions.insert(("my-hero".to_string(), "ep-04".to_string()), 200.0);
        let mut show_titles = HashMap::new();
        show_titles.insert("my-hero".to_string(), "My Hero Academia".to_string());
        let mut ep_labels = HashMap::new();
        ep_labels.insert(("my-hero".to_string(), "ep-04".to_string()), "Ep 4".to_string());

        let ctx = UserGrammarContext {
            vocab: &vocab,
            knowledge: &km,
            evidence: &ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows,
            watched_episodes: watched_eps,
            watched_positions,
            watched_ep_order: vec![("my-hero".to_string(), "ep-04".to_string())],
            media_root: Some(media_root),
            ep_media_stems: HashMap::new(),
            oracle: None,
            show_titles,
            ep_labels,
        };

        let examples = select_top_examples(entry, &ctx, 3);
        assert!(!examples.is_empty());

        // #1 MUST be harvested from literally seen `my-hero/ep-04` (with clean ruby/speaker removal + scene beats + frame_url + audio_url)!
        let top = &examples[0];
        assert_eq!(top.anime_id, "my-hero");
        assert_eq!(top.ep_id, "ep-04");
        assert_eq!(top.show_title, "My Hero Academia");
        assert_eq!(top.ep_label, "Ep 4");
        assert!(top.seen_by_user, "harvested watched-episode line must set seen_by_user=true");
        assert_eq!(top.jp, "雨なのに走り出したんだ！");
        assert_eq!(top.en, "Even though it's raining, he started running!");
        assert_eq!(top.prev_jp, "今日は晴れると思った。");
        assert_eq!(top.prev_en, "I thought it would be sunny today.");
        assert_eq!(top.next_jp, "大丈夫か、デク！");
        assert_eq!(top.next_en, "Are you okay, Deku?!");
        assert!(
            top.frame_url.starts_with("/api/autopilot/frame?anime=my%2Dhero&ep=ep%2D04&t="),
            "expected valid frame_url, got {}",
            top.frame_url
        );
        assert!(
            top.audio_url.starts_with("/api/autopilot/audio?anime=my%2Dhero&ep=ep%2D04&start="),
            "expected valid audio_url, got {}",
            top.audio_url
        );

        // Future spoiler line at 500s MUST NOT be surfaced when watched_position = 200s!
        assert!(
            examples.iter().all(|ex| !ex.jp.contains("間に合わなかった")),
            "spoiler line past watched_position must never be harvested"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn test_non_linear_chapter_summaries_and_golden_oracle_hydration() {
        let root = make_temp_root("chapters_oracle");
        let media_root = root.join("media");
        let show_dir = media_root.join("my-hero");
        fs::create_dir_all(show_dir.join(".tokens")).unwrap();
        fs::create_dir_all(root.join("data")).unwrap();

        // Two lines in the same watched episode: second line has a baked Golden Oracle lesson (even with 0.3s float rounding!)
        let tok_json = r#"{
          "version": 8,
          "anime_id": "my-hero",
          "episode_id": "ep-01",
          "subtitle_file": "MHA_01.srt",
          "sentences": [
            { "start": 20.0, "end": 22.0, "text": "今日は早いのに来た。", "lemmas": ["今日", "早い", "来る"] },
            { "start": 100.0, "end": 102.0, "text": "みんな無理だと言った。", "lemmas": ["無理", "言う"] },
            { "start": 104.5, "end": 107.0, "text": "雨なのに走り出したんだ！", "lemmas": ["雨", "走り出す"] },
            { "start": 108.0, "end": 110.0, "text": "止まれ！", "lemmas": ["止まる"] }
          ]
        }"#;
        fs::write(show_dir.join(".tokens/ep-01.json"), tok_json).unwrap();

        let oracle_json = r#"{
          "schema_version": 1,
          "generated_at": "2026-12-14T18:30:00Z",
          "model": "gemini-2.5-flash",
          "lessons": {
            "g_noni::my-hero::ep-01::104.8": {
              "grammar_id": "g_noni",
              "pattern": "〜のに",
              "anime_id": "my-hero",
              "ep_id": "ep-01",
              "start_sec": 104.8,
              "jp": "雨なのに走り出したんだ！",
              "prev_jp": "みんな無理だと言った。",
              "next_jp": "止まれ！",
              "scene_setup": "Midoriya dashes into the downpour against everyone's warning.",
              "why_here": "The speaker chooses 〜のに to underline disbelief that he sprinted out despite the rain.",
              "spotlight_note": "雨 (noun) takes な before のに."
            }
          }
        }"#;
        fs::write(root.join("data/grammar_oracle.json"), oracle_json).unwrap();

        let corpus = GrammarCorpus::from_json_str(sample_corpus_json()).unwrap();
        let oracle = load_grammar_oracle(&root);
        assert!(!oracle.is_empty());

        // 1. Non-linear chapters cover all 6 canonical levels and reflect settled counts
        let mut progress = GrammarProgress::default();
        progress.states.insert("g_wa".to_string(), "settled".to_string());
        let chapters = build_chapter_summaries(&corpus, &progress);
        assert_eq!(chapters.len(), 6);
        assert_eq!(chapters[0].id, "N5");
        assert_eq!(chapters[0].total, 1);
        assert_eq!(chapters[0].settled, 1);
        assert_eq!(chapters[1].id, "N4");
        assert_eq!(chapters[1].total, 1);
        assert_eq!(chapters[1].settled, 0);
        assert_eq!(chapters[4].id, "N1");
        assert_eq!(chapters[4].total, 2);
        assert_eq!(chapters[5].id, "Spoken");
        assert_eq!(normalize_chapter_id("spoken"), Some("Spoken"));
        assert_eq!(normalize_chapter_id("n3"), Some("N3"));

        // 2. Golden Oracle hydration boosts the seen + oracle scene to #1 even when start_sec rounds by 0.3s!
        let mut vocab = VocabStore::default();
        for w in ["今日", "早い", "来る", "雨", "走り出す"] {
            vocab.set_status(w, "known");
        }
        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let ev = HashMap::new();
        let mut watched_shows = HashSet::new();
        watched_shows.insert("my-hero".to_string());
        let mut watched_eps = HashSet::new();
        watched_eps.insert(("my-hero".to_string(), "ep-01".to_string()));
        let mut watched_positions = HashMap::new();
        watched_positions.insert(("my-hero".to_string(), "ep-01".to_string()), f64::INFINITY);

        let ctx = UserGrammarContext {
            vocab: &vocab,
            knowledge: &km,
            evidence: &ev,
            jmdict: None,
            jmnedict: None,
            freq: None,
            morph: None,
            watched_shows,
            watched_episodes: watched_eps,
            watched_positions,
            watched_ep_order: vec![("my-hero".to_string(), "ep-01".to_string())],
            media_root: Some(media_root),
            ep_media_stems: HashMap::new(),
            oracle: Some(oracle.as_ref()),
            show_titles: HashMap::new(),
            ep_labels: HashMap::new(),
        };

        let entry = corpus.get("g_noni").unwrap();
        let examples = select_top_examples(entry, &ctx, 3);
        assert!(!examples.is_empty());
        let top = &examples[0];
        assert_eq!(top.jp, "雨なのに走り出したんだ！");
        assert!(top.seen_by_user);
        assert!(top.audio_url.contains("/api/autopilot/audio?anime=my%2Dhero&ep=ep%2D01&start="));
        assert!(top.frame_url.contains("/api/autopilot/frame?anime=my%2Dhero&ep=ep%2D01&t="));
        let ol = top.oracle_lesson.as_ref().expect("oracle_lesson must be hydrated");
        assert!(ol.scene_setup.contains("Midoriya"));
        assert!(ol.why_here.contains("〜のに"));
        assert!(ol.spotlight_note.contains("な"));

        let _ = fs::remove_dir_all(&root);
    }
}
