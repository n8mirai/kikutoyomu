use std::collections::{BTreeSet, HashMap};

use serde::Serialize;

use crate::dict::{jpdb_rank_band, FreqStore, LocalJmDict};
use crate::vocab::{canonicalize_word_safe, has_jp_char, is_universal_ignored_word, VocabStore, WordStatus};

/// Single authoritative probability threshold shared across Purple Highlighting,
/// Sus / Bluff / LARP Cards (inverted: `1.0 - p`), and Flex "Likely Known" scoring.
pub const LIKELY_KNOWN_THRESHOLD: f64 = 0.66;

#[derive(Debug, Clone, Serialize)]
pub struct CalibrationCandidate {
    pub word: String,
    pub reading: String,
    pub gloss: String,
    pub prob: f64,
    pub common: bool,
}

/// Empirical-Bayes probabilistic vocabulary frontier model:
/// Given the user's known word corpus K and JPDB v2.2 frequency ranks, builds the user's
/// ACTUAL empirical known-rate across 8 frequency bands (`1..500`, `501..1000`, `1001..2000`,
/// `2001..3500`, `3501..6000`, `6001..10000`, `10001..20000`, `20001+`) and combines that
/// band log-odds prior with bounded kanji-familiarity evidence.
///
/// Automatically scales from 200-word beginners to 20,000-word advanced learners without
/// falsely blasting rare rank-15,000+ compounds purple just because their kanji are known.
pub struct KnowledgeModel {
    kanji_known: HashMap<char, u32>,
    known_size: usize,
    band_priors: Option<[f64; 8]>,
}

fn is_kanji(c: char) -> bool {
    ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々'
}

impl KnowledgeModel {
    pub fn build_with_freq(vocab: &VocabStore, freq: Option<&FreqStore>) -> Self {
        let mut kanji_known: HashMap<char, u32> = HashMap::new();
        let mut band_known = [0u32; 8];
        for w in &vocab.known {
            for ch in w.chars() {
                if is_kanji(ch) {
                    *kanji_known.entry(ch).or_insert(0) += 1;
                }
            }
            if let Some(fr) = freq {
                if let Some(rank) = fr.jpdb_rank(w) {
                    band_known[jpdb_rank_band(Some(rank))] += 1;
                }
            }
        }

        let band_priors = freq.and_then(|fr| {
            let totals = fr.jpdb_band_totals();
            if totals[0] == 0 {
                return None;
            }
            let mut p = [0.005f64; 8];
            for b in 0..8 {
                // Band 0 (top 500) contains ~30% auto-ignored grammar particles/auxiliaries;
                // scaling denominator by 0.70 reflects true content-word coverage in Band 0.
                let eff_tot = if b == 0 {
                    ((totals[b] as f64) * 0.70).max(1.0)
                } else {
                    (totals[b] as f64).max(1.0)
                };
                p[b] = ((band_known[b] as f64) / eff_tot).clamp(0.004, 0.92);
            }
            // Enforce smooth monotonic decay across rarer bands so tiny sample noise never spikes
            for b in 1..8 {
                if p[b] > p[b - 1] {
                    p[b] = p[b - 1];
                }
            }
            Some(p)
        });

        Self {
            kanji_known,
            known_size: vocab.known.len(),
            band_priors,
        }
    }

    pub fn predict_prob_with_freq(
        &self,
        word: &str,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
    ) -> f64 {
        self.predict_prob_full(word, "", dict, freq)
    }

    pub fn predict_prob_full(
        &self,
        word: &str,
        reading: &str,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
    ) -> f64 {
        let trimmed = word.trim();
        if trimmed.is_empty() || self.known_size < 40 {
            return 0.0;
        }
        let is_common = dict.map(|d| d.is_common_word(trimmed)).unwrap_or(false);
        let jpdb_rank = freq.and_then(|f| f.jpdb_rank_with_reading(trimmed, reading));

        // Kanji familiarity ratio & depth in the user's known corpus
        let mut kanji_total = 0u32;
        let mut kanji_seen = 0u32;
        let mut kanji_depth = 0.0f64;
        for ch in trimmed.chars() {
            if is_kanji(ch) {
                kanji_total += 1;
                if let Some(&cnt) = self.kanji_known.get(&ch) {
                    kanji_seen += 1;
                    kanji_depth += (cnt as f64).min(5.0) / 5.0;
                }
            }
        }

        // Primary path: Empirical Bayes anchored to the user's actual JPDB known-rate curve!
        if let Some(priors) = self.band_priors {
            let band = jpdb_rank_band(jpdb_rank);
            let p0 = priors[band];
            let prior_logit = (p0 / (1.0 - p0)).ln();

            let kanji_evidence = if kanji_total > 0 {
                let kr = (kanji_seen as f64) / (kanji_total as f64);
                let kd = kanji_depth / (kanji_total as f64);
                // Bounded evidence [-0.55 .. +0.90]: lifts familiar-kanji words near the frontier,
                // but NEVER overrides a 0.5% rare-word prior into a false purple highlight!
                (kr - 0.5) * 1.10 + kd * 0.35
            } else if jpdb_rank.map_or(false, |r| r <= 3_500) && is_common {
                0.15
            } else {
                -0.25
            };

            // Slight penalty if JMdict explicitly marks the word uncommon while unranked/rare
            let rare_pen = if !is_common && band >= 4 { -0.45 } else { 0.0 };
            let z = prior_logit + kanji_evidence + rare_pen;
            return 1.0 / (1.0 + (-z).exp());
        }

        // Fallback when FreqStore isn't loaded yet (conservative bounded logistic prior)
        let kanji_ratio = if kanji_total > 0 {
            (kanji_seen as f64) / (kanji_total as f64)
        } else if is_common {
            0.45
        } else {
            0.05
        };
        let depth_bonus = if kanji_total > 0 {
            (kanji_depth / (kanji_total as f64)) * 0.30
        } else {
            0.0
        };
        let corpus_prior = ((self.known_size as f64 + 1.0).ln() / 9.5).min(1.0) * 0.55;
        let z = -2.45
            + if is_common { 1.25 } else { -0.40 }
            + kanji_ratio * 1.15
            + depth_bonus
            + corpus_prior;
        1.0 / (1.0 + (-z).exp())
    }

    /// Returns true when an untagged word has genuinely high Empirical-Bayes probability (>= LIKELY_KNOWN_THRESHOLD)
    /// of already being known at the user's current frequency frontier.
    #[allow(dead_code)]
    pub fn is_likely_known(&self, word: &str, dict: Option<&LocalJmDict>) -> bool {
        self.predict_prob_with_freq(word, dict, None) >= LIKELY_KNOWN_THRESHOLD
    }

    #[allow(dead_code)]
    pub fn is_likely_known_with_freq(
        &self,
        word: &str,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
    ) -> bool {
        self.predict_prob_with_freq(word, dict, freq) >= LIKELY_KNOWN_THRESHOLD
    }

    #[allow(dead_code)]
    pub fn is_likely_known_full(
        &self,
        word: &str,
        reading: &str,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
    ) -> bool {
        self.predict_prob_full(word, reading, dict, freq) >= LIKELY_KNOWN_THRESHOLD
    }

    /// Surfaces top untagged candidate words from a list of observed corpus words for 1-click calibration.
    pub fn suggest_calibration(
        &self,
        vocab: &VocabStore,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
        candidates: &[String],
        limit: usize,
    ) -> Vec<CalibrationCandidate> {
        let mut seen = std::collections::HashSet::new();
        let mut scored: Vec<CalibrationCandidate> = Vec::new();
        for w in candidates {
            let clean = w.trim();
            if clean.is_empty() {
                continue;
            }
            let (st, canon) = vocab.resolve_status(dict, clean, "", false);
            if st != WordStatus::Unknown || canon.is_empty() || !seen.insert(canon.clone()) {
                continue;
            }
            let prob = self.predict_prob_with_freq(&canon, dict, freq);
            if prob < 0.52 {
                continue;
            }
            let common = dict.map(|d| d.is_common_word(&canon)).unwrap_or(false);
            let (reading, gloss) = dict
                .and_then(|d| {
                    let hits = d.lookup(&canon, &canon, &canon, "", None);
                    hits.first().map(|e| {
                        let g = e
                            .senses
                            .first()
                            .and_then(|s| s.defs.first())
                            .cloned()
                            .unwrap_or_default();
                        (e.reading.clone(), g)
                    })
                })
                .unwrap_or_else(|| (String::new(), String::new()));

            if gloss.is_empty() {
                continue;
            }
            scored.push(CalibrationCandidate {
                word: canon,
                reading,
                gloss,
                prob: (prob * 100.0).round() / 100.0,
                common,
            });
        }
        scored.sort_by(|a, b| b.prob.total_cmp(&a.prob));
        scored.truncate(limit);
        scored
    }
}

/// Canonical comparison of two users' known word spaces computed by `KnownWordEngine`.
#[derive(Debug, Clone, Default)]
pub struct KnownSpaceComparison {
    pub shared_known: Vec<String>,
    pub only_a: Vec<String>,
    pub only_b: Vec<String>,
    pub shared_learning: Vec<String>,
}

/// Single Source of Truth for Known Words across ALL Sango subsystems:
/// 1. Purple Highlighting (subtitles, YouTube, dictionary sentences)
/// 2. Sus / Bluff / LARP Cards (Sango Poker deck & Arena LARP metrics)
/// 3. Flex Words & Lexical Overlap Comparison (`GET /api/compare`)
///
/// Guarantees that every subsystem agrees on canonical word identity, kana<->kanji aliasing,
/// `ignored` exclusions, known-frontier probability `P(knows)`, Purple threshold (`0.66`),
/// and inverted LARP suspicion `1.0 - P(knows)`.
pub struct KnownWordEngine<'a> {
    vocab: &'a VocabStore,
    dict: Option<&'a LocalJmDict>,
    freq: Option<&'a FreqStore>,
    model: KnowledgeModel,
}

impl<'a> KnownWordEngine<'a> {
    pub fn new(
        vocab: &'a VocabStore,
        dict: Option<&'a LocalJmDict>,
        freq: Option<&'a FreqStore>,
    ) -> Self {
        let model = KnowledgeModel::build_with_freq(vocab, freq);
        Self {
            vocab,
            dict,
            freq,
            model,
        }
    }

    /// Canonical status resolution (exact same precedence as subtitle & reading highlighters).
    pub fn resolve_status(
        &self,
        lemma: &str,
        reading: &str,
        auto_ignored: bool,
    ) -> (WordStatus, String) {
        self.vocab.resolve_status(self.dict, lemma, reading, auto_ignored)
    }

    #[allow(dead_code)]
    pub fn is_known(&self, lemma: &str, reading: &str) -> bool {
        self.resolve_status(lemma, reading, false).0 == WordStatus::Known
    }

    /// Empirical-Bayes probability `P(knows | user's known word space, JPDB frontier, kanji)`.
    pub fn predict_known_prob(&self, word: &str, reading: &str) -> f64 {
        self.model.predict_prob_full(word, reading, self.dict, self.freq)
    }

    /// True when an untagged word crosses Sango's canonical Purple Highlighting frontier (`>= 0.66`).
    pub fn is_purple_likely(&self, word: &str, reading: &str) -> bool {
        self.predict_known_prob(word, reading) >= LIKELY_KNOWN_THRESHOLD
    }

    /// Exact inversion of Purple Highlighting probability used by Sus / Bluff / LARP cards & Flex.
    #[allow(dead_code)]
    pub fn larp_probability(&self, word: &str, reading: &str) -> f64 {
        (1.0 - self.predict_known_prob(word, reading)).clamp(0.02, 0.99)
    }

    /// Projects `vocab.known` into a clean, deduplicated canonical Japanese known-word space:
    /// - Canonicalizes each lemma via `canonicalize_word_safe` (including unambiguous kana->kanji resolution)
    /// - Filters out universal grammar particles/auxiliaries (`は`, `の`, `で`, `です`, etc.),
    ///   explicitly `ignored` words, and non-Japanese artifacts
    /// - Collapses kana/kanji aliases (`いい` -> `良い`, `みなさん` -> `皆さん`) when both exist
    pub fn canonical_known_space(&self) -> BTreeSet<String> {
        let mut raw_canon: BTreeSet<String> = BTreeSet::new();
        for w in &self.vocab.known {
            let c = canonicalize_word_safe(self.dict, w);
            if c.is_empty() || !has_jp_char(&c) {
                continue;
            }
            if self.vocab.ignored.contains(&c)
                || self.vocab.ignored.contains(w)
                || is_universal_ignored_word(&c, self.dict)
                || is_universal_ignored_word(w, self.dict)
            {
                continue;
            }
            raw_canon.insert(c);
        }
        // Collapse redundant kana duplicates when the user ALSO holds their canonical kanji form
        let mut out: BTreeSet<String> = BTreeSet::new();
        for w in &raw_canon {
            if w == "いい" && raw_canon.contains("良い") {
                continue;
            }
            if let Some(jm) = self.dict {
                if let Some(kanji_alias) = jm.find_known_kanji_alias(w, &raw_canon) {
                    if kanji_alias != *w {
                        out.insert(kanji_alias);
                        continue;
                    }
                }
            }
            out.insert(w.clone());
        }
        out
    }

    pub fn canonical_learning_space(&self) -> BTreeSet<String> {
        let mut out = BTreeSet::new();
        for w in &self.vocab.learning {
            let c = canonicalize_word_safe(self.dict, w);
            if !c.is_empty() && has_jp_char(&c) && !self.vocab.ignored.contains(&c) {
                out.insert(c);
            }
        }
        out
    }

    /// Computes exact, alias-aware `shared_known`, `only_a` (A's Flex), `only_b` (B's Flex),
    /// and `shared_learning` using BOTH engines' `resolve_status` truth rules.
    /// Guarantees:
    /// - Every word in `only_b` is known by B and NOT known by A (under full alias resolution).
    /// - Every word in `only_a` is known by A and NOT known by B (under full alias resolution).
    /// - `shared_known`, `only_a`, and `only_b` are strictly disjoint.
    pub fn compare_known_spaces(
        a: &KnownWordEngine<'_>,
        b: &KnownWordEngine<'_>,
    ) -> KnownSpaceComparison {
        let a_kn = a.canonical_known_space();
        let b_kn = b.canonical_known_space();
        let a_lr = a.canonical_learning_space();
        let b_lr = b.canonical_learning_space();

        let reading_of = |w: &str| -> String {
            a.dict
                .or(b.dict)
                .and_then(|jm| jm.quick_gloss(w))
                .map(|(r, _)| r)
                .unwrap_or_default()
        };

        let mut shared_set: BTreeSet<String> = BTreeSet::new();
        let mut only_a: Vec<String> = Vec::new();
        let mut only_b_set: BTreeSet<String> = BTreeSet::new();

        for w in &b_kn {
            if a_kn.contains(w) {
                shared_set.insert(w.clone());
            } else {
                let rd = reading_of(w);
                let (st_a, matched_a) = a.resolve_status(w, &rd, false);
                if st_a == WordStatus::Ignored {
                    // Ignored words are universally excluded from Flex!
                    continue;
                } else if st_a == WordStatus::Known {
                    let chosen = if !matched_a.is_empty()
                        && !is_universal_ignored_word(&matched_a, a.dict)
                        && (matched_a.chars().any(is_kanji) || !w.chars().any(is_kanji))
                    {
                        matched_a
                    } else {
                        w.clone()
                    };
                    shared_set.insert(chosen);
                } else {
                    only_b_set.insert(w.clone());
                }
            }
        }

        for w in &a_kn {
            if shared_set.contains(w) || b_kn.contains(w) {
                shared_set.insert(w.clone());
            } else {
                let rd = reading_of(w);
                let (st_b, matched_b) = b.resolve_status(w, &rd, false);
                if st_b == WordStatus::Ignored {
                    // Ignored words are universally excluded from Flex!
                    continue;
                } else if st_b == WordStatus::Known {
                    let key = if !matched_b.is_empty()
                        && !is_universal_ignored_word(&matched_b, b.dict)
                        && (matched_b.chars().any(is_kanji) || !w.chars().any(is_kanji))
                    {
                        matched_b
                    } else {
                        w.clone()
                    };
                    only_b_set.remove(&key);
                    only_b_set.remove(w);
                    shared_set.insert(key);
                } else {
                    only_a.push(w.clone());
                }
            }
        }

        let shared_learning: Vec<String> = a_lr.intersection(&b_lr).cloned().collect();
        KnownSpaceComparison {
            shared_known: shared_set.into_iter().collect(),
            only_a,
            only_b: only_b_set.into_iter().collect(),
            shared_learning,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn test_known_word_engine_single_source_of_truth_disjoint_and_aliases() {
        let mut va = VocabStore::default();
        va.known.insert("良い".into());
        va.known.insert("食べる".into());
        va.known.insert("猫".into());
        va.ignored.insert("猫".into()); // ignored must take precedence

        let mut vb = VocabStore::default();
        vb.known.insert("いい".into()); // alias of 良い -> MUST land in shared_known, NOT flex!
        vb.known.insert("飲む".into());

        let ea = KnownWordEngine::new(&va, None, None);
        let eb = KnownWordEngine::new(&vb, None, None);
        let cmp = KnownWordEngine::compare_known_spaces(&ea, &eb);

        assert!(cmp.shared_known.contains(&"良い".to_string()), "良い/いい alias must be shared");
        assert!(cmp.only_a.contains(&"食べる".to_string()));
        assert!(!cmp.only_a.contains(&"猫".to_string()), "ignored word must not appear in flex");
        assert!(cmp.only_b.contains(&"飲む".to_string()));
        assert!(!cmp.only_b.contains(&"いい".to_string()), "alias of known word must not appear in peer flex");

        // Universal grammar particles (は/の/で) & explicitly ignored words MUST NEVER appear in Flex,
        // while real kanji words (歯/葉/派) MUST remain intact as kanji!
        let mut vg_a = VocabStore::default();
        vg_a.ignored.insert("猫".into());
        let mut vg_b = VocabStore::default();
        vg_b.known.insert("は".into());
        vg_b.known.insert("猫".into());
        vg_b.known.insert("歯".into());
        vg_b.known.insert("葉".into());
        vg_b.known.insert("派".into());
        let eg_a = KnownWordEngine::new(&vg_a, None, None);
        let eg_b = KnownWordEngine::new(&vg_b, None, None);
        let cg = KnownWordEngine::compare_known_spaces(&eg_a, &eg_b);
        assert!(!cg.only_b.contains(&"は".to_string()), "universal particle は must never appear in Flex");
        assert!(!cg.only_b.contains(&"猫".to_string()), "viewer-ignored word 猫 must never appear in peer Flex");
        assert!(cg.only_b.contains(&"歯".to_string()), "real kanji 歯 must remain in Flex");
        assert!(cg.only_b.contains(&"葉".to_string()), "real kanji 葉 must remain in Flex");
        assert!(cg.only_b.contains(&"派".to_string()), "real kanji 派 must remain in Flex");

        // Verify Purple Highlighting & LARP probability share the exact same underlying engine
        let p = ea.predict_known_prob("飲む", "のむ");
        let larp = ea.larp_probability("飲む", "のむ");
        assert!(((1.0 - p).clamp(0.02, 0.99) - larp).abs() < 1e-9);
        assert_eq!(ea.is_purple_likely("飲む", "のむ"), p >= LIKELY_KNOWN_THRESHOLD);

        // With real JMdict present, verify できる <-> 出来る unifies into shared_known instead of false Flex!
        if let Ok(jm) = LocalJmDict::load_from_file(Path::new("data/jmdict-eng.json")) {
            let mut v1 = VocabStore::default();
            v1.known.insert("できる".into());
            let mut v2 = VocabStore::default();
            v2.known.insert("出来る".into());
            let e1 = KnownWordEngine::new(&v1, Some(&jm), None);
            let e2 = KnownWordEngine::new(&v2, Some(&jm), None);
            let c12 = KnownWordEngine::compare_known_spaces(&e1, &e2);
            assert!(
                !c12.shared_known.is_empty() && c12.only_a.is_empty() && c12.only_b.is_empty(),
                "できる <-> 出来る must unify into shared_known, got shared={:?} only_a={:?} only_b={:?}",
                c12.shared_known, c12.only_a, c12.only_b
            );
        }
    }

    #[test]
    fn test_empirical_bayes_purple_frontier_rejects_rare_words() {
        let freq_dir = Path::new("data/freq");
        if !freq_dir.join("jpdb.tsv").is_file() {
            return;
        }
        let freq = FreqStore::load_from_dir(freq_dir);
        let jm = LocalJmDict::load_from_file(Path::new("data/jmdict-eng.json")).ok();
        let vocab = VocabStore::load(Path::new("data/vocab.json"));
        if vocab.known.len() < 500 {
            return;
        }
        let km = KnowledgeModel::build_with_freq(&vocab, Some(&freq));

        // Core top-1000 word with familiar kanji should score high (>= 0.66)
        let p_core = km.predict_prob_full("切る", "きる", jm.as_ref(), Some(&freq));
        assert!(p_core >= 0.66, "expected core top-500 word 切る >= 0.66, got {}", p_core);

        // Rare >10,000 compound MUST NOT be blasted purple even if its kanji are known!
        let p_rare = km.predict_prob_full("早計", "そうけい", jm.as_ref(), Some(&freq));
        assert!(p_rare < 0.30, "expected rare word 早計 < 0.30, got {}", p_rare);
    }
}
