use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::dict::LocalJmDict;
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

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VocabStore {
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

impl VocabStore {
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
            self.daily_known.insert(day_key, self.known.len());
        }
    }

    pub fn save(&mut self, path: &Path) {
        self.touch_metadata();
        if let Ok(json) = serde_json::to_vec(self) {
            if path.is_file() {
                if let Ok(meta) = fs::metadata(path) {
                    if meta.len() > 2 {
                        let bak = path.with_extension("json.bak");
                        let _ = fs::copy(path, &bak);
                    }
                }
            }
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, path);
            } else {
                let _ = fs::write(path, &json);
            }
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
                self.known.insert(w);
            }
            "learning" => {
                self.learning.insert(w);
            }
            "ignore" | "ignored" => {
                self.ignored.insert(w);
            }
            "priority" => {
                self.priority.insert(w);
            }
            _ => {
                // "unknown" is default; persist explicit un-ignore override so auto-ignore only fires ONCE
                if mark_unignored || was_ignored {
                    self.unignored.insert(w);
                }
            }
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

        if self.ignored.contains(&key) {
            return (WordStatus::Ignored, key);
        }
        if self.ignored.contains(raw) {
            return (WordStatus::Ignored, raw.to_string());
        }

        if self.known.contains(&key) {
            return (WordStatus::Known, key);
        }
        if self.known.contains(raw) {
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
            if raw != key {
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
        if self.learning.contains(raw) {
            return (WordStatus::Learning, raw.to_string());
        }
        if self.priority.contains(&key) {
            return (WordStatus::Priority, key);
        }
        if self.priority.contains(raw) {
            return (WordStatus::Priority, raw.to_string());
        }
        // Explicit one-time un-ignore override: NEVER let parser auto-ignore override the user again!
        if self.unignored.contains(&key) || self.unignored.contains(raw) {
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
        if raw.is_empty() {
            return false;
        }
        let canon = canonicalize_word_safe(dict, raw);
        let key = if canon.is_empty() { raw } else { canon.as_str() };
        self.unignored.contains(key)
            || self.unignored.contains(raw)
            || self.learning.contains(key)
            || self.learning.contains(raw)
            || self.priority.contains(key)
            || self.priority.contains(raw)
    }

    pub fn import_bulk(&mut self, text: &str, default_status: &str) -> usize {
        // Support full exported JSON format first
        if let Ok(parsed) = serde_json::from_str::<VocabStore>(text) {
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
    fn test_vocab_save_creates_bak_and_recovers_from_corruption() {
        let dir = std::env::temp_dir().join(format!("sango_vocab_test_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("vocab.json");

        let mut v = VocabStore::default();
        v.set_status("食べる", "known");
        v.set_status("飲む", "known");
        v.save(&path);
        assert!(!v.updated_at.is_empty());
        assert_eq!(v.daily_known.values().copied().max(), Some(2));

        // Second save creates .bak containing the previous valid snapshot
        v.set_status("走る", "known");
        v.save(&path);
        let bak = path.with_extension("json.bak");
        assert!(bak.is_file(), "backup file must exist after overwrite");

        // Corrupt primary file and verify VocabStore::load recovers from .bak (never wipes to 0!)
        fs::write(&path, "{ corrupted partial write").unwrap();
        let recovered = VocabStore::load(&path);
        assert!(recovered.known.contains("食べる"));
        assert!(recovered.known.contains("飲む"));
        assert!(recovered.known.len() >= 2);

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
                prop_assert_eq!(back.known, store.known);
                prop_assert_eq!(back.learning, store.learning);
                prop_assert_eq!(back.priority, store.priority);
                prop_assert_eq!(back.ignored, store.ignored);
                prop_assert_eq!(back.unignored, store.unignored);
            }
        }
    }
}
