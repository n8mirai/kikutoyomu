use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};

use crate::dict::{FreqStore, LocalJmDict};
use crate::timeutil;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WordStatus {
    Known,
    Learning,
    Priority,
    Ignored,
    Unknown,
}

impl WordStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            WordStatus::Known => "known",
            WordStatus::Learning => "learning",
            WordStatus::Priority => "priority",
            WordStatus::Ignored => "ignore",
            WordStatus::Unknown => "unknown",
        }
    }
}

/// Immutable snapshots are shared by requests, profile saves and rollback guards.
/// Every mutation (including direct field edits) detaches from active readers.
/// The wire and on-disk format is still the same flat vocabulary object.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(transparent)]
pub struct VocabStore(Arc<VocabSnapshot>);

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(transparent)]
struct VocabSnapshot {
    data: VocabData,
    // Cold-start and JPDB models must not shadow one another when the dictionary loads.
    #[serde(skip)]
    models: [OnceLock<Arc<crate::knowledge::KnowledgeModel>>; 2],
    // Keep only the permutation of the sorted known set, never a copy of its strings.
    #[serde(skip)]
    known_order: OnceLock<(Arc<()>, Arc<[usize]>)>,
}

impl std::ops::Deref for VocabStore {
    type Target = VocabData;

    fn deref(&self) -> &Self::Target {
        &self.0.data
    }
}

impl std::ops::DerefMut for VocabStore {
    fn deref_mut(&mut self) -> &mut Self::Target {
        let snapshot = Arc::make_mut(&mut self.0);
        for model in &mut snapshot.models {
            model.take();
        }
        snapshot.known_order.take();
        &mut snapshot.data
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VocabData {
    #[serde(default)]
    pub known: BTreeSet<String>,
    #[serde(default)]
    pub learning: BTreeSet<String>,
    #[serde(default)]
    pub ignored: BTreeSet<String>,
    #[serde(default)]
    pub priority: BTreeSet<String>,
    /// Words the user explicitly overrode away from auto-ignore (set to New/Unknown).
    /// Ensures auto-ignore happens ONE TIME ONLY and never overrides future user intent!
    #[serde(default)]
    pub unignored: BTreeSet<String>,
    #[serde(default)]
    pub updated_at: String,
    #[serde(default)]
    pub daily_known: BTreeMap<String, usize>,
    /// Monotonic per-word last-edit timestamp in Unix ms for LWW cloud merge (SG-013).
    #[serde(default)]
    pub word_edited_at: BTreeMap<String, u64>,
}

pub fn has_jp_char(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{3040}'..='\u{309F}').contains(&c)
            || ('\u{30A0}'..='\u{30FF}').contains(&c)
            || ('\u{4E00}'..='\u{9FFF}').contains(&c)
            || ('\u{3400}'..='\u{4DBF}').contains(&c)
            || c == '々'
    })
}

/// Universal Japanese grammar particles, copula, and bound auxiliaries that should NEVER
/// appear as vocabulary Flex words (even if imported into a user's `known` list from Anki/JPDB).
/// Distinct kanji homophones like `歯` (tooth), `葉` (leaf), `派` (group), `刃` (blade) are NOT matched.
pub fn is_universal_ignored_word(word: &str, dict: Option<&LocalJmDict>) -> bool {
    let w = word.trim();
    if w.is_empty() {
        return true;
    }
    if matches!(
        w,
        "は" | "が" | "を" | "に" | "の" | "で" | "と" | "も" | "へ" | "か" | "や" | "ね" | "よ"
            | "わ" | "さ" | "ぞ" | "ぜ" | "な" | "だ" | "た" | "て" | "ぬ" | "ん" | "っ" | "ー"
            | "ば" | "し" | "です" | "ます" | "でした" | "ました" | "ません" | "って" | "から"
            | "まで" | "より" | "ほど" | "だけ" | "ばかり" | "ながら" | "のに" | "ので" | "けど"
            | "けれど" | "けれども" | "しか" | "こそ" | "さえ" | "すら" | "など" | "なんか"
            | "なんて" | "じゃ" | "ちゃ" | "てる" | "てた" | "ちゃう" | "じゃう" | "なきゃ"
            | "なくちゃ" | "られる" | "させる" | "せる" | "れる" | "たい" | "まい" | "ってば"
            | "だっけ" | "っけ" | "だろ" | "だろう" | "でしょ" | "でしょう" | "じゃない"
            | "ではない" | "よりも" | "でもない"
    ) {
        return true;
    }
    dict.map_or(false, |jm| jm.is_primary_grammar_particle(w))
}

/// Unified safe word canonicalizer shared across ALL vocab mutations, imports, Anki sync,
/// DM games, Card Studio, and startup canonicalization.
/// Prevents JMdict from turning a Japanese word (e.g. `オッケー`) into pure full-width Latin (`ＯＫ`).
pub fn canonicalize_word_safe(dict: Option<&LocalJmDict>, raw: &str) -> String {
    let t = raw.trim();
    if t.is_empty() {
        return String::new();
    }
    let Some(jm) = dict else {
        return t.to_string();
    };
    let c = jm.canonicalize_lemma(t, "");
    if c.is_empty() || (!has_jp_char(&c) && has_jp_char(t)) {
        t.to_string()
    } else {
        c
    }
}

static ATOMIC_TMP_SEQ: AtomicU64 = AtomicU64::new(1);

pub fn backup_path_for(path: &Path) -> PathBuf {
    if path.extension().and_then(|e| e.to_str()) == Some("json") {
        path.with_extension("json.bak")
    } else {
        let mut os = path.as_os_str().to_os_string();
        os.push(".bak");
        PathBuf::from(os)
    }
}

fn unique_temp_path(path: &Path, tag: &str) -> PathBuf {
    let seq = ATOMIC_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let fname = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("state.json");
    let tmp_name = format!("{}.{}.{}.{}", fname, tag, pid, seq);
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(tmp_name),
        _ => PathBuf::from(tmp_name),
    }
}

fn sync_parent_dir(path: &Path) {
    #[cfg(unix)]
    {
        if let Some(parent) = path.parent() {
            let dir = if parent.as_os_str().is_empty() {
                Path::new(".")
            } else {
                parent
            };
            if let Ok(f) = fs::File::open(dir) {
                let _ = f.sync_all();
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

/// Fail-closed JSON loader with automatic `.bak` recovery:
/// - Returns `Ok(None)` ONLY when both `path` and its `.bak` are `ErrorKind::NotFound`.
/// - Falls back to `.bak` when primary is corrupt or missing while `.bak` is valid.
/// - Returns `Err(InvalidData)` (or the underlying `io::Error`) if an existing file is corrupt/unreadable,
///   so callers REFUSE to silently replace real user data with `Default::default()`!
pub fn load_json_checked<T: serde::de::DeserializeOwned>(path: &Path) -> std::io::Result<Option<T>> {
    use std::io::{Error, ErrorKind};

    let bak = backup_path_for(path);
    let try_bak = |reason: &str| -> std::io::Result<Option<T>> {
        match fs::read(&bak) {
            Ok(bytes) => match serde_json::from_slice::<T>(&bytes) {
                Ok(val) => {
                    eprintln!(
                        "[sango] Recovered {} from backup {} ({})",
                        path.display(),
                        bak.display(),
                        reason
                    );
                    Ok(Some(val))
                }
                Err(be) => Err(Error::new(
                    ErrorKind::InvalidData,
                    format!(
                        "Both {} ({}) and backup {} failed JSON parse: {}",
                        path.display(),
                        reason,
                        bak.display(),
                        be
                    ),
                )),
            },
            Err(e) if e.kind() == ErrorKind::NotFound => {
                if reason == "primary not found" {
                    Ok(None)
                } else {
                    Err(Error::new(
                        ErrorKind::InvalidData,
                        format!("{} is corrupt ({}) and no backup exists", path.display(), reason),
                    ))
                }
            }
            Err(e) => Err(e),
        }
    };

    match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<T>(&bytes) {
            Ok(val) => Ok(Some(val)),
            Err(pe) => try_bak(&format!("primary parse error: {}", pe)),
        },
        Err(e) if e.kind() == ErrorKind::NotFound => try_bak("primary not found"),
        Err(e) => Err(e),
    }
}

/// Copies a corrupt file to `<name>.corrupt.<ts>` once for forensic preservation without modifying the original.
pub fn quarantine_corrupt_file(path: &Path) -> Option<PathBuf> {
    if !path.is_file() {
        return None;
    }
    let ts = timeutil::now_unix_secs();
    let fname = path.file_name()?.to_str()?;
    let qname = format!("{}.corrupt.{}", fname, ts);
    let dest = match path.parent() {
        Some(p) if !p.as_os_str().is_empty() => p.join(qname),
        _ => PathBuf::from(qname),
    };
    if fs::copy(path, &dest).is_ok() {
        sync_parent_dir(&dest);
        Some(dest)
    } else {
        None
    }
}

/// Replace only complete files using unique `pid + atomic_seq` temp files, `sync_all()`,
/// parent-dir `sync_all()` on Unix, and parse-validated `.bak` rotation.
/// Zero raw `fs::write` fallbacks; never truncates primary or rotates a corrupt primary over `.bak`.
pub fn save_json_with_backup<T: Serialize + serde::de::DeserializeOwned>(
    path: &Path,
    value: &T,
) -> std::io::Result<()> {
    use std::io::{ErrorKind, Write};

    fn stage(tmp: &Path, bytes: &[u8]) -> std::io::Result<()> {
        let mut file = fs::File::create(tmp)?;
        file.write_all(bytes)?;
        file.sync_all()
    }

    let bytes = serde_json::to_vec(value)?;
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let bak = backup_path_for(path);
    let legacy_tmp = if path.extension().and_then(|e| e.to_str()) == Some("json") {
        path.with_extension("json.tmp")
    } else {
        PathBuf::from(format!("{}.tmp", path.display()))
    };
    let tmp = unique_temp_path(path, "tmp");
    let backup_tmp = unique_temp_path(path, "bak.tmp");
    let commit = || -> std::io::Result<()> {
        if legacy_tmp.is_dir() {
            return Err(std::io::Error::new(
                ErrorKind::AlreadyExists,
                format!("temporary staging path blocked by directory: {}", legacy_tmp.display()),
            ));
        }
        stage(&tmp, &bytes)?;
        match fs::read(path) {
            Ok(old) if serde_json::from_slice::<T>(&old).is_ok() => {
                stage(&backup_tmp, &old)?;
                fs::rename(&backup_tmp, &bak)?;
            }
            Ok(_) => {} // Invalid primary. Keep the last good backup.
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
        fs::rename(&tmp, path)?;
        sync_parent_dir(path);
        Ok(())
    };
    commit().inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
        let _ = fs::remove_file(&backup_tmp);
    })
}

/// Writes lightweight rotating daily backups (`profile/backups/<acct>-YYYY-MM-DD.json`, keeping last 7 days)
/// and an automatic pre-save shrink-guard backup whenever `known.len()` or `history.len()` drops >30%
/// in a single save.
pub fn write_rotating_profile_backups(
    profile_path: &Path,
    acct_id: &str,
    new_prof: &crate::models::UserProfile,
) {
    use std::io::Write;

    let Some(prof_dir) = profile_path.parent() else {
        return;
    };
    let backup_dir = prof_dir.join("backups");
    let safe_acct: String = acct_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let safe_acct = if safe_acct.is_empty() {
        "default".to_string()
    } else {
        safe_acct
    };

    let write_atomic_raw = |dest: &Path, bytes: &[u8]| {
        if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let tmp = unique_temp_path(dest, "tmp");
        let ok = fs::File::create(&tmp)
            .and_then(|mut f| {
                f.write_all(bytes)?;
                f.sync_all()
            })
            .and_then(|_| fs::rename(&tmp, dest))
            .is_ok();
        if ok {
            sync_parent_dir(dest);
        } else {
            let _ = fs::remove_file(&tmp);
        }
    };

    // 1. Shrink-guard backup: snapshot previous valid profile BEFORE overwrite if known or history drops >30%
    if let Ok(old_bytes) = fs::read(profile_path) {
        if let Ok(old_prof) = serde_json::from_slice::<crate::models::UserProfile>(&old_bytes) {
            let old_kn = old_prof.vocab.known.len();
            let new_kn = new_prof.vocab.known.len();
            let old_hi = old_prof.history.len();
            let new_hi = new_prof.history.len();
            let known_drop = old_kn >= 10 && new_kn.saturating_mul(10) < old_kn.saturating_mul(7);
            let hist_drop = old_hi >= 10 && new_hi.saturating_mul(10) < old_hi.saturating_mul(7);
            if known_drop || hist_drop {
                let ts_ms = timeutil::now_unix_millis();
                let guard_dest = backup_dir.join(format!("{}-shrink-{}.json", safe_acct, ts_ms));
                eprintln!(
                    "[sango] Shrink-guard triggered for {} (known {}->{}, history {}->{}): snapshotting to {}",
                    safe_acct,
                    old_kn,
                    new_kn,
                    old_hi,
                    new_hi,
                    guard_dest.display()
                );
                write_atomic_raw(&guard_dest, &old_bytes);
            }
        }
    }

    // 2. Rotating daily backup (once per local day, keep last 7 days per account)
    if !new_prof.vocab.known.is_empty() || !new_prof.history.is_empty() {
        let (y, m, d) = timeutil::civil_from_days(timeutil::today_local_day_index());
        let daily_name = format!("{}-{:04}-{:02}-{:02}.json", safe_acct, y, m, d);
        let daily_path = backup_dir.join(&daily_name);
        if !daily_path.is_file() {
            if let Ok(bytes) = serde_json::to_vec(new_prof) {
                write_atomic_raw(&daily_path, &bytes);
                // Prune older daily backups beyond 7 days for this account
                let prefix = format!("{}-", safe_acct);
                if let Ok(entries) = fs::read_dir(&backup_dir) {
                    let mut dailies: Vec<String> = entries
                        .flatten()
                        .filter_map(|e| e.file_name().into_string().ok())
                        .filter(|name| {
                            name.starts_with(&prefix)
                                && name.ends_with(".json")
                                && !name.contains("-shrink-")
                                && name.len() == prefix.len() + 15 // YYYY-MM-DD.json
                        })
                        .collect();
                    dailies.sort();
                    if dailies.len() > 7 {
                        for stale in &dailies[..dailies.len() - 7] {
                            let _ = fs::remove_file(backup_dir.join(stale));
                        }
                    }
                }
            }
        }
    }
}

impl VocabStore {
    pub(crate) fn model_slot(&self, has_freq: bool) -> &OnceLock<Arc<crate::knowledge::KnowledgeModel>> {
        &self.0.models[usize::from(has_freq)]
    }

    /// Dictionary Studio pages use JPDB rank, then the BTreeSet's lexical order.
    pub(crate) fn browse_page(
        &self,
        filter: &str,
        freq: Option<&FreqStore>,
        offset: usize,
        limit: usize,
    ) -> (usize, Vec<&str>) {
        let pool = match filter {
            "learning" => &self.learning,
            "priority" => &self.priority,
            _ => &self.known,
        };
        let total = pool.len();
        if offset >= total || limit == 0 {
            return (total, Vec::new());
        }
        let Some(fr) = freq else {
            return (total, pool.iter().skip(offset).take(limit).map(String::as_str).collect());
        };
        let words: Vec<_> = pool.iter().map(String::as_str).collect();
        let rank = || {
            let mut order: Vec<_> = words.iter().enumerate()
                .map(|(i, word)| (fr.jpdb_rank(word).unwrap_or(999_999), i))
                .collect();
            order.sort_unstable();
            order.into_iter().map(|(_, i)| i).collect::<Arc<[usize]>>()
        };
        let page = |order: &[usize]| {
            order.iter().skip(offset).take(limit).map(|&i| words[i]).collect()
        };
        if filter == "known" {
            let (id, order) = self.0.known_order.get_or_init(|| (Arc::clone(fr.identity()), rank()));
            if Arc::ptr_eq(id, fr.identity()) {
                return (total, page(order));
            }
        }
        (total, page(&rank()))
    }

    pub fn load(path: &Path) -> Self {
        if path.exists() {
            if let Ok(raw) = fs::read_to_string(path) {
                if let Ok(v) = serde_json::from_str::<VocabStore>(&raw) {
                    return v;
                }
            }
        }
        let bak = path.with_extension("json.bak");
        if bak.exists() {
            if let Ok(raw) = fs::read_to_string(&bak) {
                if let Ok(v) = serde_json::from_str::<VocabStore>(&raw) {
                    return v;
                }
            }
        }
        Self::default()
    }

    pub fn touch_metadata(&mut self) {
        self.updated_at = timeutil::now_utc_rfc3339();
        if self.updated_at.len() >= 10 {
            let day_key = self.updated_at[..10].to_string();
            let count = self.known.len();
            self.daily_known.insert(day_key, count);
        }
    }

    pub fn save(&mut self, path: &Path) -> std::io::Result<()> {
        self.touch_metadata();
        save_json_with_backup(path, self)
    }

    pub fn status_of(&self, word: &str) -> WordStatus {
        if self.known.contains(word) {
            WordStatus::Known
        } else if self.ignored.contains(word) {
            WordStatus::Ignored
        } else if self.priority.contains(word) {
            WordStatus::Priority
        } else if self.learning.contains(word) {
            WordStatus::Learning
        } else {
            WordStatus::Unknown
        }
    }

    fn bump_word_edited_at(&mut self, word: &str) {
        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        let prev = self.word_edited_at.get(word).copied().unwrap_or(0);
        self.word_edited_at
            .insert(word.to_string(), now_ms.max(prev.saturating_add(1)));
    }

    /// Directly applies a merged word state and timestamp without minting a fresh wall-clock edit time.
    pub fn apply_merged_word_state(
        &mut self,
        word: &str,
        status: WordStatus,
        unignored: bool,
        edited_at_ms: u64,
    ) {
        let w = word.trim().to_string();
        if w.is_empty() {
            return;
        }
        self.known.remove(&w);
        self.learning.remove(&w);
        self.ignored.remove(&w);
        self.priority.remove(&w);
        self.unignored.remove(&w);
        match status {
            WordStatus::Known => {
                self.known.insert(w.clone());
            }
            WordStatus::Learning => {
                self.learning.insert(w.clone());
            }
            WordStatus::Priority => {
                self.priority.insert(w.clone());
            }
            WordStatus::Ignored => {
                self.ignored.insert(w.clone());
            }
            WordStatus::Unknown => {
                if unignored {
                    self.unignored.insert(w.clone());
                }
            }
        }
        if edited_at_ms > 0 {
            self.word_edited_at.insert(w, edited_at_ms);
        } else {
            self.word_edited_at.remove(&w);
        }
    }

    pub fn set_status(&mut self, word: &str, status: &str) {
        self.set_status_with_override(word, status, false);
    }

    /// Sets word status while honoring the one-time auto-ignore rule:
    /// - Explicitly setting a word to `known`, `learning`, `priority`, or `ignore` clears `unignored`.
    /// - Explicitly setting an ignored or auto-ignored word to `unknown` records it in `unignored`
    ///   so auto-ignore NEVER overrides the user's decision again!
    pub fn set_status_with_override(&mut self, word: &str, status: &str, mark_unignored: bool) {
        let w = word.trim().to_string();
        if w.is_empty() {
            return;
        }
        let was_ignored = self.ignored.contains(&w) || self.unignored.contains(&w);
        self.known.remove(&w);
        self.learning.remove(&w);
        self.ignored.remove(&w);
        self.priority.remove(&w);
        self.unignored.remove(&w);
        match status {
            "known" => {
                self.known.insert(w.clone());
            }
            "learning" => {
                self.learning.insert(w.clone());
            }
            "ignore" | "ignored" => {
                self.ignored.insert(w.clone());
            }
            "priority" => {
                self.priority.insert(w.clone());
            }
            _ => {
                // "unknown" is default; persist explicit un-ignore override so auto-ignore only fires ONCE
                if mark_unignored || was_ignored {
                    self.unignored.insert(w.clone());
                }
            }
        }
        self.bump_word_edited_at(&w);
    }

    /// Applies an automatic continuum transition (`Unknown`/`Learning` -> `Known`,
    /// or `Known` -> `Learning` on repeated lookups / Poker bust) while strictly
    /// preserving explicit `ignored` and `priority` user decisions and maintaining
    /// pairwise disjointness across all 5 sets. Returns `true` if vocab changed.
    pub fn apply_continuum_transition(&mut self, word: &str, target: WordStatus) -> bool {
        let w = word.trim();
        if w.is_empty() || self.ignored.contains(w) || self.priority.contains(w) {
            return false;
        }
        match target {
            WordStatus::Known => {
                if self.known.contains(w) {
                    return false;
                }
                self.learning.remove(w);
                self.unignored.remove(w);
                self.known.insert(w.to_string());
                self.bump_word_edited_at(w);
                true
            }
            WordStatus::Learning => {
                if self.learning.contains(w) {
                    return false;
                }
                self.known.remove(w);
                self.unignored.remove(w);
                self.learning.insert(w.to_string());
                self.bump_word_edited_at(w);
                true
            }
            _ => false,
        }
    }

    /// Single source of truth for word status across ALL Sango subsystems:
    /// Subtitles, Brain Comprehension, Monolingual Readiness, Word Map, YouTube,
    /// Friend Compare, Known Explorer, Calibrator, and the Dictionary Page.
    ///
    /// Precedence (explicit user truth ALWAYS wins over parser `auto_ignored`):
    ///   1. Explicit `ignored`
    ///   2. Explicit `known` (exact, canonical, kana<->kanji alias, or いい<->良い)
    ///   3. Explicit `learning`
    ///   4. Explicit `priority`
    ///   5. Explicit `unignored` (user overrode auto-ignore to Unknown/New — NEVER re-ignore!)
    ///   6. One-time parser `auto_ignored` fallback -> `Ignored`
    ///   7. Otherwise -> `Unknown`
    ///
    /// Returns `(WordStatus, matched_canonical_key)`.
    pub fn resolve_status(
        &self,
        dict: Option<&LocalJmDict>,
        lemma: &str,
        reading: &str,
        auto_ignored: bool,
    ) -> (WordStatus, String) {
        let raw = lemma.trim();
        if raw.is_empty() {
            return (
                if auto_ignored { WordStatus::Ignored } else { WordStatus::Unknown },
                String::new(),
            );
        }
        let canon = canonicalize_word_safe(dict, raw);
        let key = if canon.is_empty() { raw.to_string() } else { canon };
        let distinct = raw != key;

        if self.ignored.contains(&key) {
            return (WordStatus::Ignored, key);
        }
        if distinct && self.ignored.contains(raw) {
            return (WordStatus::Ignored, raw.to_string());
        }

        if self.known.contains(&key) {
            return (WordStatus::Known, key);
        }
        if distinct && self.known.contains(raw) {
            return (WordStatus::Known, raw.to_string());
        }
        // Cross-entry JMdict equivalence for いい <-> 良い
        if (key == "いい" || raw == "いい") && self.known.contains("良い") {
            return (WordStatus::Known, "良い".to_string());
        }
        if (key == "良い" || raw == "良い") && self.known.contains("いい") {
            return (WordStatus::Known, "いい".to_string());
        }
        if let Some(jm) = dict {
            if let Some(k_alias) = jm.find_known_kanji_alias(&key, &self.known) {
                return (WordStatus::Known, k_alias);
            }
            if distinct {
                if let Some(k_alias) = jm.find_known_kanji_alias(raw, &self.known) {
                    return (WordStatus::Known, k_alias);
                }
            }
            if let Some(r_alias) = jm.find_known_kana_alias(&key, reading, &self.known) {
                if !is_universal_ignored_word(&r_alias, Some(jm)) && r_alias.chars().count() >= 2 {
                    return (WordStatus::Known, r_alias);
                }
            }
        }

        if self.learning.contains(&key) {
            return (WordStatus::Learning, key);
        }
        if distinct && self.learning.contains(raw) {
            return (WordStatus::Learning, raw.to_string());
        }
        if self.priority.contains(&key) {
            return (WordStatus::Priority, key);
        }
        if distinct && self.priority.contains(raw) {
            return (WordStatus::Priority, raw.to_string());
        }
        // Explicit one-time un-ignore override: NEVER let parser auto-ignore override the user again!
        if auto_ignored && (self.unignored.contains(&key) || (distinct && self.unignored.contains(raw))) {
            return (WordStatus::Unknown, key);
        }

        if auto_ignored {
            return (WordStatus::Ignored, key);
        }
        (WordStatus::Unknown, key)
    }

    /// True when the word is Known under the unified truth store (including kana<->kanji & いい<->良い aliases).
    #[allow(dead_code)]
    pub fn is_known(&self, dict: Option<&LocalJmDict>, lemma: &str, reading: &str) -> bool {
        self.resolve_status(dict, lemma, reading, false).0 == WordStatus::Known
    }

    /// True when the user has explicitly asked to TRACK an auto-ignored word (`learning`, `priority`,
    /// or `unignored`), so parser `auto_ignore` must yield and count it as an active word.
    /// Note: merely having a grammatical particle (`の`, `で`, `ます`) in `known` does NOT turn it
    /// into a content word or inflate Brain Comprehension %!
    pub fn overrides_auto_ignore(&self, dict: Option<&LocalJmDict>, lemma: &str, _reading: &str) -> bool {
        let raw = lemma.trim();
        if raw.is_empty() || (self.unignored.is_empty() && self.learning.is_empty() && self.priority.is_empty()) {
            return false;
        }
        let tracked = |key: &str| {
            self.unignored.contains(key) || self.learning.contains(key) || self.priority.contains(key)
        };
        if tracked(raw) {
            return true;
        }
        let canon = canonicalize_word_safe(dict, raw);
        canon != raw && !canon.is_empty() && tracked(&canon)
    }

    pub fn import_bulk(&mut self, text: &str, default_status: &str) -> usize {
        // Support full exported JSON format first
        if let Ok(parsed) = serde_json::from_str::<VocabData>(text) {
            let mut count = 0;
            for w in parsed.known {
                self.set_status(&w, "known");
                count += 1;
            }
            for w in parsed.learning {
                self.set_status(&w, "learning");
                count += 1;
            }
            for w in parsed.ignored {
                self.set_status(&w, "ignore");
                count += 1;
            }
            for w in parsed.unignored {
                self.set_status_with_override(&w, "unknown", true);
            }
            return count;
        }

        // Otherwise newline / comma / tab separated words
        let mut count = 0;
        for line in text.lines() {
            for part in line.split([',', '\t']) {
                let w = part.trim().trim_matches('"');
                if !w.is_empty() && !w.starts_with('#') {
                    self.set_status(w, default_status);
                    count += 1;
                }
            }
        }
        count
    }

    pub fn export_txt(&self) -> String {
        self.known.iter().cloned().collect::<Vec<_>>().join("\n")
    }

    /// Deduplicates and canonicalizes all stored vocab sets against JMdict (e.g., folding
    /// verb masu-stems like 認め -> 認める, -く adverbials like 多く -> 多い, godan potentials
    /// like 打てる -> 打つ, and okurigana/kana duplicates like 分る/わかる -> 分かる) while
    /// preserving precedence: known > learning > priority > ignored.
    pub fn canonicalize_with_dict(&mut self, dict: &LocalJmDict) -> usize {
        let mut new_known = BTreeSet::new();
        let mut new_learning = BTreeSet::new();
        let mut new_priority = BTreeSet::new();
        let mut new_ignored = BTreeSet::new();
        let mut new_unignored = BTreeSet::new();

        for w in &self.known {
            let c = canonicalize_word_safe(Some(dict), w);
            if !c.is_empty() {
                new_known.insert(c);
            }
        }
        // Remove ONLY unambiguous 1-to-1 pure-kana duplicates from known when their kanji headword is already known.
        // NEVER use multi-homophone `find_known_kanji_alias` here (prevents 五 wiping いつ or 殺気 wiping さっき!).
        let kana_dups: Vec<String> = new_known
            .iter()
            .filter(|w| dict.find_unambiguous_kanji_alias(w, &new_known).is_some())
            .cloned()
            .collect();
        for d in kana_dups {
            new_known.remove(&d);
        }

        for w in &self.learning {
            let c = canonicalize_word_safe(Some(dict), w);
            if !c.is_empty()
                && !new_known.contains(&c)
                && dict.find_unambiguous_kanji_alias(&c, &new_known).is_none()
            {
                new_learning.insert(c);
            }
        }
        for w in &self.priority {
            let c = canonicalize_word_safe(Some(dict), w);
            if !c.is_empty()
                && !new_known.contains(&c)
                && !new_learning.contains(&c)
                && dict.find_unambiguous_kanji_alias(&c, &new_known).is_none()
            {
                new_priority.insert(c);
            }
        }
        for w in &self.ignored {
            let c = canonicalize_word_safe(Some(dict), w);
            if !c.is_empty()
                && !new_known.contains(&c)
                && !new_learning.contains(&c)
                && !new_priority.contains(&c)
            {
                new_ignored.insert(c);
            }
        }
        for w in &self.unignored {
            let c = canonicalize_word_safe(Some(dict), w);
            if !c.is_empty()
                && !new_known.contains(&c)
                && !new_learning.contains(&c)
                && !new_priority.contains(&c)
                && !new_ignored.contains(&c)
            {
                new_unignored.insert(c);
            }
        }

        let changed = (new_known != self.known)
            || (new_learning != self.learning)
            || (new_priority != self.priority)
            || (new_ignored != self.ignored)
            || (new_unignored != self.unignored);
        if !changed {
            return 0;
        }
        let before = self.known.len()
            + self.learning.len()
            + self.priority.len()
            + self.ignored.len()
            + self.unignored.len();
        self.known = new_known;
        self.learning = new_learning;
        self.priority = new_priority;
        self.ignored = new_ignored;
        self.unignored = new_unignored;
        if !self.word_edited_at.is_empty() {
            let mut new_edited: BTreeMap<String, u64> = BTreeMap::new();
            for (w, ts) in &self.word_edited_at {
                let c = canonicalize_word_safe(Some(dict), w);
                let key = if c.is_empty() { w.clone() } else { c };
                let entry = new_edited.entry(key).or_insert(0);
                if *ts > *entry {
                    *entry = *ts;
                }
            }
            self.word_edited_at = new_edited;
        }
        let after = self.known.len()
            + self.learning.len()
            + self.priority.len()
            + self.ignored.len()
            + self.unignored.len();
        before.abs_diff(after).max(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_snapshot_preserves_flat_json_and_isolates_edits() {
        let legacy = serde_json::json!({
            "known": ["猫"], "learning": ["犬"], "ignored": ["蛙"], "priority": ["鳥"],
            "unignored": ["は"], "daily_known": {"2026-01-01": 1},
            "updated_at": "2026-01-01T00:00:00Z", "word_edited_at": {"猫": 12}
        });
        let mut live: VocabStore = serde_json::from_value(legacy.clone()).unwrap();
        let prior = live.clone();
        assert!(Arc::ptr_eq(&prior.0, &live.0));
        crate::knowledge::KnowledgeModel::build_with_freq(&live, None);
        assert_eq!(serde_json::to_value(&live).unwrap(), legacy);
        live.set_status("猫", "learning");
        live.daily_known.clear();
        assert!(!Arc::ptr_eq(&prior.0, &live.0));
        assert_eq!(live.status_of("猫"), WordStatus::Learning);
        assert_eq!(serde_json::to_value(&prior).unwrap(), legacy);
        let reloaded: VocabStore = serde_json::from_slice(&serde_json::to_vec(&live).unwrap()).unwrap();
        assert_eq!(reloaded.status_of("猫"), WordStatus::Learning);
        assert!(reloaded.model_slot(false).get().is_none());
    }

    #[test]
    fn browse_page_preserves_ties_and_refreshes_after_edits_or_frequency_changes() {
        let dir = std::env::temp_dir().join(format!("sango-rank-{}-{}", std::process::id(), timeutil::now_unix_millis()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("jpdb.tsv"), "鳥\t1\n猫\t2\n犬\t2\n").unwrap();
        let freq = FreqStore::load_from_dir(&dir);
        fs::remove_dir_all(dir).unwrap();
        let mut words = VocabStore::default();
        words.import_bulk("犬,猫,鳥,海", "known");
        let previous = words.clone();
        assert_eq!(words.browse_page("known", Some(&freq), 0, 3), (4, vec!["鳥", "犬", "猫"]));
        assert_eq!(words.browse_page("known", Some(&freq), 3, 3), (4, vec!["海"]));
        words.set_status("鳥", "learning");
        assert_eq!(words.browse_page("known", Some(&freq), 0, 1), (3, vec!["犬"]));
        assert_eq!(words.browse_page("learning", Some(&freq), 0, 1), (1, vec!["鳥"]));
        assert_eq!(words.browse_page("known", Some(&freq), 3, 1), (3, vec![]));
        assert_eq!(previous.browse_page("known", Some(&freq), 0, 1), (4, vec!["鳥"]));
        for alt in [None, Some(&FreqStore::default())] {
            assert_eq!(previous.browse_page("known", alt, 0, 4), (4, vec!["海", "犬", "猫", "鳥"]));
        }
    }

    #[test]
    fn test_vocab_save_creates_bak_and_recovers_from_corruption() {
        let dir = std::env::temp_dir().join(format!("sango_vocab_test_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("vocab.json");

        let mut v = VocabStore::default();
        v.set_status("食べる", "known");
        v.set_status("飲む", "known");
        v.save(&path).unwrap();
        assert!(!v.updated_at.is_empty());
        assert_eq!(v.daily_known.values().copied().max(), Some(2));

        // Second save creates .bak containing the previous valid snapshot
        v.set_status("走る", "known");
        v.save(&path).unwrap();
        let bak = path.with_extension("json.bak");
        assert!(bak.is_file(), "backup file must exist after overwrite");

        // A failed backup rename must leave the primary intact and allow a retry.
        let old = fs::read(&path).unwrap();
        fs::rename(&bak, dir.join("saved")).unwrap();
        fs::create_dir(&bak).unwrap();
        v.set_status("歩く", "known");
        assert!(v.save(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), old);
        assert!(!path.with_extension("json.tmp").exists());
        assert!(!path.with_extension("json.bak.tmp").exists());
        fs::remove_dir(&bak).unwrap();
        fs::rename(dir.join("saved"), &bak).unwrap();

        // Corrupt primary file and verify VocabStore::load recovers from .bak (never wipes to 0!)
        fs::write(&path, "{ corrupted partial write").unwrap();
        let recovered = VocabStore::load(&path);
        assert!(recovered.known.contains("食べる"));
        assert!(recovered.known.contains("飲む"));
        assert!(recovered.known.len() >= 2);
        let backup = fs::read(&bak).unwrap();
        v.save(&path).unwrap();
        assert_eq!(fs::read(&bak).unwrap(), backup);
        assert!(VocabStore::load(&path).known.contains("歩く"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_has_jp_and_canonicalize_safe() {
        assert!(has_jp_char("オッケー"));
        assert!(has_jp_char("食べる"));
        assert!(!has_jp_char("OK"));
        assert!(!has_jp_char("hello123"));
        assert_eq!(canonicalize_word_safe(None, "  食べる  "), "食べる");
    }

    #[test]
    fn test_unified_vocab_resolver_and_one_time_auto_ignore() {
        let mut v = VocabStore::default();
        // 1. Default auto-ignore fires ONCE when user has never touched the word
        assert_eq!(v.resolve_status(None, "来る", "くる", true).0, WordStatus::Ignored);
        assert!(!v.overrides_auto_ignore(None, "来る", "くる"));

        // 2. If user explicitly sets it to Unknown/New (`mark_unignored=true`), auto-ignore NEVER fires again!
        v.set_status_with_override("来る", "unknown", true);
        assert!(v.unignored.contains("来る"));
        assert_eq!(v.resolve_status(None, "来る", "くる", true).0, WordStatus::Unknown);
        assert!(v.overrides_auto_ignore(None, "来る", "くる"));

        // 3. Explicit Known / Learning / Priority also always override auto-ignore
        v.set_status("良い", "known");
        assert_eq!(v.resolve_status(None, "良い", "よい", true).0, WordStatus::Known);
        assert_eq!(v.resolve_status(None, "いい", "いい", true).0, WordStatus::Known);

        v.set_status("父様", "learning");
        assert_eq!(v.resolve_status(None, "父様", "とうさま", true).0, WordStatus::Learning);

        // 4. Explicit Ignore re-ignores; unmarking from Ignore persists in `unignored`
        v.set_status("来る", "ignore");
        assert!(!v.unignored.contains("来る"));
        assert_eq!(v.resolve_status(None, "来る", "くる", true).0, WordStatus::Ignored);
        v.set_status("来る", "unknown");
        assert!(v.unignored.contains("来る"));
        assert_eq!(v.resolve_status(None, "来る", "くる", true).0, WordStatus::Unknown);

        // 5. Boot canonicalization NEVER wipes homophone kana words (いつ + 五, さっき + 殺気)
        let p = Path::new("data/jmdict-eng.json");
        if p.is_file() {
            let jm = LocalJmDict::load_from_file(p).expect("load jmdict");
            v.set_status("いつ", "known");
            v.set_status("五", "known");
            v.set_status("さっき", "known");
            v.set_status("殺気", "known");
            v.set_status("うわさ", "known");
            let _ = v.canonicalize_with_dict(&jm);
            assert!(v.known.contains("いつ"), "五 must NEVER delete いつ on boot canonicalization!");
            assert!(v.known.contains("さっき"), "殺気 must NEVER delete さっき on boot canonicalization!");
            assert!(v.known.contains("噂"), "unambiguous うわさ should unify to 噂");
            assert!(!v.known.contains("うわさ"));
        }
    }

    mod prop_tests {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn prop_set_status_preserves_disjoint_sets_and_json_roundtrip(
                ops in prop::collection::vec((0u8..12, 0u8..5, any::<bool>()), 1..60)
            ) {
                const WORDS: [&str; 12] = [
                    "食べる", "飲む", "見る", "猫", "犬", "雨", "風", "光", "音", "本", "車", "駅",
                ];
                const STATUSES: [&str; 5] = ["known", "learning", "priority", "ignore", "unknown"];
                let mut store = VocabStore::default();
                for (wi, si, mark_unignored) in ops {
                    let w = WORDS[wi as usize % WORDS.len()];
                    let st = STATUSES[si as usize % STATUSES.len()];
                    store.set_status_with_override(w, st, mark_unignored);
                }

                // All 5 sets must be strictly pairwise disjoint
                let sets = [
                    &store.known,
                    &store.learning,
                    &store.priority,
                    &store.ignored,
                    &store.unignored,
                ];
                for i in 0..sets.len() {
                    for j in (i + 1)..sets.len() {
                        prop_assert!(sets[i].is_disjoint(sets[j]));
                    }
                }

                // Lossless serde JSON round-trip
                let raw = serde_json::to_string(&store).expect("serialize VocabStore");
                let back: VocabStore = serde_json::from_str(&raw).expect("deserialize VocabStore");
                prop_assert_eq!(&back.known, &store.known);
                prop_assert_eq!(&back.learning, &store.learning);
                prop_assert_eq!(&back.priority, &store.priority);
                prop_assert_eq!(&back.ignored, &store.ignored);
                prop_assert_eq!(&back.unignored, &store.unignored);
            }
        }
    }
}
