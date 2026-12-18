use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::{Arc, OnceLock};

use serde::Serialize;

use crate::dict::{jpdb_rank_band, FreqStore, LocalJmDict};
use crate::models::AutopilotCandidate;
use crate::vocab::{canonicalize_word_safe, has_jp_char, is_universal_ignored_word, VocabStore, WordStatus};

/// Single authoritative probability threshold shared across Purple Highlighting,
/// Sus / Bluff / LARP Cards (inverted: `1.0 - p`), and Flex "Likely Known" scoring.
pub const LIKELY_KNOWN_THRESHOLD: f64 = 0.66;

/// Bayesian 0.xx Continuum band thresholds (`< 0.30` Unknown, `0.30..0.70` Learning, `>= 0.70` Known).
pub const CONTINUUM_UNKNOWN_MAX: f64 = 0.30;
pub const CONTINUUM_KNOWN_MIN: f64 = 0.70;
pub const CONTINUUM_GRADUATE_MIN: f64 = 0.88;
pub const CONTINUUM_RWKV_GRADUATE_R: f64 = 0.90;

/// Behavioral & memory evidence fed into `KnowledgeModel::predict_continuum_prob`.
#[derive(Debug, Clone, Copy, Default)]
pub struct ContinuumEvidence {
    /// Explicit user-dragged continuum probability `0.00..=1.00` from `continuum_overrides`.
    /// When present, anchors `predict_continuum_prob` directly to this user-chosen value.
    pub override_prob: Option<f64>,
    /// RWKV / Anki retrievability `R(t) ∈ [0.0, 1.0]` when the word has Anki/RWKV state.
    pub rwkv_r: Option<f64>,
    /// Bounded positive passive attentive-exposure log-odds delta (`>= 0.0`).
    pub passive_delta: f64,
    /// Lookup/replay negative evidence magnitude (`>= 0.0`, subtracted in log-odds).
    pub lookup_delta: f64,
    /// Poker sus scrutiny in `[0.0, 1.0]`. Values `> 0.5` attenuate passive credit and amplify lookup drops.
    pub sus_scrutiny: f64,
    /// Distinct calendar days with validated attentive exposure.
    pub attentive_days: usize,
    /// Total dictionary lookups / replays recorded.
    pub lookups: u32,
}

/// Observed subtitle cue (from live attention telemetry or recent library token-cache fallback).
#[derive(Debug, Clone)]
pub struct ContinuumCue {
    pub media_id: String,
    pub ep_key: String,
    pub sentence: String,
    pub words: Vec<String>,
    pub start_sec: f64,
    pub end_sec: f64,
    pub ts_ms: u64,
}

/// Maps a `[0.00, 1.00]` continuum probability into `"unknown"`, `"learning"`, or `"known"`.
pub fn continuum_band(prob: f64) -> &'static str {
    if prob >= CONTINUUM_KNOWN_MIN {
        "known"
    } else if prob >= CONTINUUM_UNKNOWN_MAX {
        "learning"
    } else {
        "unknown"
    }
}

/// Strongest log-odds anchor from RWKV / Anki retrievability `R(t) ∈ [0.0, 1.0]`.
pub fn rwkv_anchor_logit(r: f64) -> f64 {
    let rc = r.clamp(0.02, 0.985);
    (1.40 * (rc / (1.0 - rc)).ln()).clamp(-5.0, 5.0)
}

/// Decides whether `auto_transitions` should shift a word between Unknown / Learning / Known.
/// Explicit `Ignored` and `Priority` clicks are ALWAYS respected and never overwritten.
/// Conservative high-confidence gates: prefers RWKV truth or multi-day consistent evidence over noisy single hovers!
pub fn evaluate_continuum_transition(
    current: WordStatus,
    prob: f64,
    evidence: &ContinuumEvidence,
) -> Option<WordStatus> {
    match current {
        WordStatus::Ignored | WordStatus::Priority => None,
        WordStatus::Unknown | WordStatus::Learning => {
            // High-confidence RWKV graduation (verified Anki/RWKV retention with zero recent lookups)
            let strong_rwkv = evidence
                .rwkv_r
                .is_some_and(|r| r >= CONTINUUM_RWKV_GRADUATE_R)
                && evidence.lookups == 0
                && prob >= 0.80;
            // High-confidence immersion graduation (3+ distinct attentive days, zero lookups, calm sus)
            let spaced_mastery = evidence.override_prob.is_none()
                && prob >= CONTINUUM_GRADUATE_MIN
                && evidence.attentive_days >= 3
                && evidence.lookups == 0
                && evidence.sus_scrutiny <= 0.35;
            if strong_rwkv || spaced_mastery {
                Some(WordStatus::Known)
            } else if current == WordStatus::Unknown
                && evidence.override_prob.is_none()
                && (evidence.rwkv_r.is_some()
                    || (prob >= 0.35 && evidence.attentive_days >= 2 && evidence.lookups >= 1))
            {
                Some(WordStatus::Learning)
            } else {
                None
            }
        }
        WordStatus::Known => {
            // Only demote Known when RWKV genuinely shows a lapse, Poker caught a bluff, or 3+ real lookups!
            let rwkv_lapsed = evidence.rwkv_r.is_some_and(|r| r <= 0.42) && prob < 0.50;
            let poker_busted = evidence.sus_scrutiny >= 0.90 && prob < 0.48;
            let repeatedly_looked_up = evidence.override_prob.is_none() && evidence.lookups >= 3 && prob < 0.42;
            if rwkv_lapsed || poker_busted || repeatedly_looked_up {
                Some(WordStatus::Learning)
            } else {
                None
            }
        }
    }
}

fn is_hiragana_char(c: char) -> bool {
    ('\u{3040}'..='\u{309F}').contains(&c)
}

fn is_kana_char(c: char) -> bool {
    is_hiragana_char(c)
        || ('\u{30A0}'..='\u{30FF}').contains(&c)
        || c == 'ー'
        || c == '・'
}

fn is_small_kana(c: char) -> bool {
    matches!(
        c,
        'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'っ' | 'ゃ' | 'ゅ' | 'ょ' | 'ゎ'
            | 'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ' | 'ッ' | 'ャ' | 'ュ' | 'ョ' | 'ヮ'
    )
}

fn to_hiragana_string(s: &str) -> String {
    s.chars()
        .map(|c| {
            if ('\u{30A1}'..='\u{30F6}').contains(&c) {
                char::from_u32(c as u32 - 0x60).unwrap_or(c)
            } else {
                c
            }
        })
        .collect()
}

fn to_katakana_string(s: &str) -> String {
    s.chars()
        .map(|c| {
            if ('\u{3041}'..='\u{3096}').contains(&c) {
                char::from_u32(c as u32 + 0x60).unwrap_or(c)
            } else {
                c
            }
        })
        .collect()
}

/// Cleans raw subtitle dialogue for Autopilot cards:
/// - Strips leading speaker tags like `(川村) ` or `（太郎）`
/// - Strips inline parenthetical furigana/ruby like `嫌(きら)われた` -> `嫌われた`, `私(わたし)` -> `私`
/// Returns `(cleaned_sentence, had_inline_ruby)`.
pub fn clean_autopilot_sentence(raw: &str) -> (String, bool) {
    let mut s = raw.trim().to_string();
    // 1. Strip leading speaker tag e.g. `(川村) ...` or `（川村）...`
    loop {
        let mut chars = s.chars();
        let Some(open) = chars.next() else { break };
        let close = match open {
            '(' => ')',
            '（' => '）',
            _ => break,
        };
        let mut found_end = None;
        for (idx, ch) in s.char_indices().skip(1) {
            if ch == close {
                found_end = Some(idx + ch.len_utf8());
                break;
            }
            if idx > 48 {
                break;
            }
        }
        let Some(end_byte) = found_end else { break };
        let rest = s[end_byte..].trim_start();
        if rest.is_empty() {
            break;
        }
        s = rest.to_string();
    }

    // 2. Strip inline parenthetical kana ruby immediately following kanji/Japanese text
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut had_inline_ruby = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if (c == '(' || c == '（') && i > 0 && is_kanji(chars[i - 1]) {
            let close = if c == '(' { ')' } else { '）' };
            let mut j = i + 1;
            let mut ruby_len = 0usize;
            let mut all_kana = true;
            while j < chars.len() && chars[j] != close {
                let rc = chars[j];
                if !is_kana_char(rc) && !rc.is_whitespace() {
                    all_kana = false;
                    break;
                }
                ruby_len += 1;
                if ruby_len > 14 {
                    all_kana = false;
                    break;
                }
                j += 1;
            }
            if all_kana && ruby_len > 0 && j < chars.len() && chars[j] == close {
                had_inline_ruby = true;
                i = j + 1;
                continue;
            }
        }
        out.push(c);
        i += 1;
    }

    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    (collapsed, had_inline_ruby)
}

/// Strictly verifies that `target_word` genuinely occurs in `clean_sentence`, rejecting
/// ruby-split or dialect mis-lemmatizations (e.g. `嫌われた -> 割れる`, `しゅうが -> 優雅`, `話しとうなって -> 唸る`)
/// while accepting real kanji conjugations (`食べた -> 食べる`, `取り込んだ -> 取り込む`)
/// and genuine kana/katakana spellings (`ケンカ -> 喧嘩`).
pub fn cue_verifies_target_word(clean_sentence: &str, target_word: &str, reading: &str) -> bool {
    let sent = clean_sentence.trim();
    let word = target_word.trim();
    if sent.is_empty() || word.is_empty() {
        return false;
    }

    let sent_chars: Vec<char> = sent.chars().collect();
    let word_chars: Vec<char> = word.chars().collect();
    let kanji_seq: Vec<char> = word_chars.iter().copied().filter(|&c| is_kanji(c)).collect();

    if !kanji_seq.is_empty() {
        // 1. Verify all kanji characters of `target_word` appear in order within a tight local span
        let max_span = word_chars.len() + 3;
        for start in 0..sent_chars.len() {
            if sent_chars[start] != kanji_seq[0] {
                continue;
            }
            if kanji_seq.len() == 1 {
                return true;
            }
            let mut ki = 1usize;
            let limit = (start + max_span).min(sent_chars.len());
            for &sc in &sent_chars[(start + 1)..limit] {
                if sc == kanji_seq[ki] {
                    ki += 1;
                    if ki == kanji_seq.len() {
                        return true;
                    }
                }
            }
        }

        // 2. Genuine kana/katakana spelling of a kanji word (e.g. `ケンカ` -> `喧嘩`, `セリフ` -> `台詞`):
        // - Exact katakana reading (>= 2 chars) always passes (standard anime/sub stylistic spelling).
        // - Raw hiragana reading when kanji is absent must NEVER match embedded inside a continuous
        //   hiragana run (prevents dialect false positives like `バカにしゆうがやないがか` -> `優雅`),
        //   and pure-kanji compounds (kango like `優雅`) require >= 4 kana + clean left boundary.
        let rd = reading.trim();
        let rd_hira = to_hiragana_string(rd);
        let rd_len = rd_hira.chars().count();
        let is_pure_kanji_compound = kanji_seq.len() == word_chars.len() && kanji_seq.len() >= 2;
        if rd_len >= 2 {
            let rd_kata = to_katakana_string(&rd_hira);
            if sent.contains(&rd_kata) {
                return true;
            }
            let min_hira_len = if is_pure_kanji_compound { 4 } else { 3 };
            if rd_len >= min_hira_len {
                let sent_hira = to_hiragana_string(sent);
                let needle: Vec<char> = rd_hira.chars().collect();
                let hay: Vec<char> = sent_hira.chars().collect();
                if hay.len() >= needle.len() {
                    for pos in 0..=(hay.len() - needle.len()) {
                        if hay[pos..pos + needle.len()] == needle[..] {
                            let prev_ok = pos == 0
                                || (!is_kanji(sent_chars[pos - 1])
                                    && !is_hiragana_char(sent_chars[pos - 1])
                                    && !is_small_kana(sent_chars[pos - 1]));
                            if prev_ok {
                                return true;
                            }
                        }
                    }
                }
            }
        }
        return false;
    }

    // Pure kana word: check exact word or inflected stem (len >= 2) in hiragana-normalized sentence
    let w_hira = to_hiragana_string(word);
    let s_hira = to_hiragana_string(sent);
    let w_chars: Vec<char> = w_hira.chars().collect();
    let stem: Vec<char> = if w_chars.len() >= 3 {
        w_chars[..w_chars.len() - 1].to_vec()
    } else {
        w_chars
    };
    let hay: Vec<char> = s_hira.chars().collect();
    if stem.is_empty() || hay.len() < stem.len() {
        return false;
    }
    for pos in 0..=(hay.len() - stem.len()) {
        if hay[pos..pos + stem.len()] == stem[..] {
            let prev_ok = pos == 0 || !is_small_kana(sent_chars[pos - 1]);
            if prev_ok {
                return true;
            }
        }
    }
    false
}

fn is_clean_autopilot_sentence(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() || !has_jp_char(trimmed) {
        return false;
    }
    let char_count = trimmed.chars().count();
    if !(4..=95).contains(&char_count) {
        return false;
    }
    // Reject pure lyric lines or stage-direction-only captions
    if trimmed.starts_with('♪') && trimmed.ends_with('♪') {
        return false;
    }
    if (trimmed.starts_with('（') && trimmed.ends_with('）'))
        || (trimmed.starts_with('(') && trimmed.ends_with(')'))
    {
        return false;
    }
    true
}

fn frequency_weight(rank: Option<u32>, is_common: bool) -> f64 {
    match rank {
        Some(r) if r <= 1_500 => 1.00,
        Some(r) if r <= 3_500 => 0.90,
        Some(r) if r <= 6_000 => 0.78,
        Some(r) if r <= 10_000 => 0.62,
        Some(r) if r <= 20_000 => 0.42,
        Some(_) => if is_common { 0.36 } else { 0.22 },
        None => if is_common { 0.55 } else { 0.24 },
    }
}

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
#[derive(Debug)]
pub struct KnowledgeModel {
    freq_identity: Option<Arc<()>>,
    kanji_known: HashMap<char, u32>,
    known_size: usize,
    band_priors: Option<[f64; 8]>,
}

fn is_kanji(c: char) -> bool {
    ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々'
}

impl KnowledgeModel {
    /// Reuse only within one immutable vocabulary snapshot and one frequency dataset.
    /// Any edit detaches from readers and clears both slots before touching vocabulary.
    pub fn build_with_freq(vocab: &VocabStore, freq: Option<&FreqStore>) -> Arc<Self> {
        let build = || Arc::new(Self::compute(vocab, freq));
        let cached = vocab.model_slot(freq.is_some()).get_or_init(build);
        if let (Some(fr), Some(id)) = (freq, &cached.freq_identity) {
            if !Arc::ptr_eq(id, fr.identity()) {
                // A different JPDB was supplied for this snapshot. Never reuse its predecessor.
                return build();
            }
        }
        Arc::clone(cached)
    }

    fn compute(vocab: &VocabStore, freq: Option<&FreqStore>) -> Self {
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
            freq_identity: freq.map(|fr| Arc::clone(fr.identity())),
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

    /// Base Empirical-Bayes log-odds prior (`prior_logit(freq) + kanji_evidence`) for the 0.xx Continuum.
    /// Unlike `predict_prob_full` (which gates purple highlights at `known_size < 40`), this still yields
    /// a conservative finite prior for beginners so RWKV `R(t)` and attention deltas work from day one.
    pub fn base_prior_logit(
        &self,
        word: &str,
        reading: &str,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
    ) -> f64 {
        let trimmed = word.trim();
        if trimmed.is_empty() {
            return -4.0;
        }
        let is_common = dict.map(|d| d.is_common_word(trimmed)).unwrap_or(false);
        let jpdb_rank = freq.and_then(|f| f.jpdb_rank_with_reading(trimmed, reading));

        if self.known_size < 40 {
            let scale = (self.known_size as f64) / 40.0;
            let rank_bonus = match jpdb_rank {
                Some(r) if r <= 1_000 => 0.55,
                Some(r) if r <= 3_500 => 0.25,
                _ => 0.0,
            };
            return -2.75 + scale * 0.65 + if is_common { 0.45 } else { -0.25 } + rank_bonus;
        }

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

        if let Some(priors) = self.band_priors {
            let band = jpdb_rank_band(jpdb_rank);
            let p0 = priors[band];
            let prior_logit = (p0 / (1.0 - p0)).ln();

            let kanji_evidence = if kanji_total > 0 {
                let kr = (kanji_seen as f64) / (kanji_total as f64);
                let kd = kanji_depth / (kanji_total as f64);
                (kr - 0.5) * 1.10 + kd * 0.35
            } else if jpdb_rank.is_some_and(|r| r <= 3_500) && is_common {
                0.15
            } else {
                -0.25
            };
            let rare_pen = if !is_common && band >= 4 { -0.45 } else { 0.0 };
            return prior_logit + kanji_evidence + rare_pen;
        }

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
        -2.45
            + if is_common { 1.25 } else { -0.40 }
            + kanji_ratio * 1.15
            + depth_bonus
            + corpus_prior
    }

    /// Unified Bayesian `0.xx` Acquisition Continuum probability (`0.00..=1.00`) in additive log-odds space:
    /// `prior_logit(freq) + kanji_evidence + rwkv_anchor_logit(R(t)) + passive_delta(attenuated by sus) - lookup_delta(amplified by sus)`.
    pub fn predict_continuum_prob(
        &self,
        word: &str,
        reading: &str,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
        evidence: &ContinuumEvidence,
    ) -> f64 {
        let trimmed = word.trim();
        if trimmed.is_empty() {
            return 0.0;
        }
        let sus = evidence.sus_scrutiny.clamp(0.0, 1.0);
        let passive_mult = if sus > 0.5 {
            (1.0 - (sus - 0.5) * 1.4).clamp(0.20, 1.0)
        } else {
            1.0
        };
        let lookup_mult = if sus > 0.5 {
            1.0 + (sus - 0.5) * 1.6
        } else {
            1.0
        };
        let eff_passive = evidence.passive_delta.clamp(0.0, 2.4) * passive_mult;
        let eff_lookup = evidence.lookup_delta.abs().min(4.0) * lookup_mult;
        let sus_drag = if sus > 0.5 { (sus - 0.5) * 1.4 } else { 0.0 };

        // Living manual override: anchors the exact displayed prob when no new RWKV/behavioral evidence exists,
        // while still allowing strong RWKV truth or real attention signals to pull it honestly over time!
        if let Some(ov) = evidence.override_prob {
            if ov.is_finite() {
                let ov_c = ((ov.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0);
                let has_live_signal = evidence.rwkv_r.is_some()
                    || eff_passive > 0.01
                    || eff_lookup > 0.01
                    || sus_drag > 0.01;
                if !has_live_signal {
                    return ov_c;
                }
                let ov_logit = {
                    let p_safe = ov_c.clamp(0.04, 0.96);
                    (p_safe / (1.0 - p_safe)).ln()
                };
                let rwkv_pull = evidence.rwkv_r.map(rwkv_anchor_logit).unwrap_or(0.0);
                let z = ov_logit + rwkv_pull + (eff_passive * 0.65) - (eff_lookup * 0.65) - (sus_drag * 0.85);
                let p = 1.0 / (1.0 + (-z).exp());
                return ((p.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0);
            }
        }

        let raw_prior = self.base_prior_logit(trimmed, reading, dict, freq);

        // When RWKV / Anki state exists, it is the strongest anchor so a rare word mastered in Anki
        // isn't crushed by a rare-band prior, while a lapsed common word is pulled down honestly.
        let (prior_eff, rwkv_logit) = match evidence.rwkv_r {
            Some(r) => (raw_prior.clamp(-1.5, 1.5), rwkv_anchor_logit(r)),
            None => (raw_prior, 0.0),
        };

        let z = prior_eff + rwkv_logit + eff_passive - eff_lookup - sus_drag;
        let p = 1.0 / (1.0 + (-z).exp());
        ((p.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0)
    }

    /// Continuum probability blended with explicit user `VocabStore` status for single-word display
    /// (e.g. dictionary popup `0.xx` meter) while still reacting to lookups and Poker busts.
    pub fn predict_continuum_prob_for_vocab(
        &self,
        vocab: &VocabStore,
        word: &str,
        reading: &str,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
        evidence: &ContinuumEvidence,
    ) -> f64 {
        let base_p = self.predict_continuum_prob(word, reading, dict, freq, evidence);
        if evidence.override_prob.is_some() {
            return base_p;
        }
        let (st, _) = vocab.resolve_status(dict, word, reading, false);
        match st {
            WordStatus::Known => {
                // If user explicitly marked Known, anchor strongly unless repeatedly looked up or Poker-busted
                let raw_anchor = if evidence.sus_scrutiny >= 0.85 || evidence.lookups >= 2 {
                    0.0
                } else {
                    1.85
                };
                if raw_anchor == 0.0 {
                    base_p
                } else {
                    let p_clamped = base_p.clamp(0.02, 0.985);
                    let z = (p_clamped / (1.0 - p_clamped)).ln() + raw_anchor;
                    let p = 1.0 / (1.0 + (-z).exp());
                    ((p.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0)
                }
            }
            WordStatus::Learning | WordStatus::Priority => {
                if evidence.rwkv_r.is_some() {
                    base_p
                } else {
                    // Explicit Learning/Priority words without RWKV state sit naturally in the Learning band unless evidence pushes them out
                    let p = base_p.clamp(0.30, 0.68);
                    ((p * 100.0).round() / 100.0).clamp(0.0, 1.0)
                }
            }
            WordStatus::Unknown => {
                if evidence.rwkv_r.is_some() {
                    base_p
                } else {
                    // Single Source of Truth: an untagged Unknown word with NO RWKV/Anki mastery MUST NEVER
                    // falsely cross into Known (>= 0.70) or Learning (>= 0.30) and contradict VocabStore / Poker Tokens!
                    let p = (base_p * 0.29).clamp(0.01, 0.29);
                    ((p * 100.0).round() / 100.0).clamp(0.0, 0.29)
                }
            }
            WordStatus::Ignored => 0.0,
        }
    }

    /// Ranks clean `i+1` Autopilot mining candidates from recent observed cues (or media token-cache fallback),
    /// prioritizing purple / T1 common words (`frequency_weight * (1.0 - P(w))`) with extra boost if `sus_primed`,
    /// and strictly capping to the remaining daily card budget.
    #[allow(clippy::too_many_arguments)]
    pub fn rank_autopilot_candidates(
        &self,
        vocab: &VocabStore,
        dict: Option<&LocalJmDict>,
        freq: Option<&FreqStore>,
        rwkv_map: &HashMap<String, f64>,
        attention_map: &HashMap<String, ContinuumEvidence>,
        dismissed: &HashSet<String>,
        cues: &[ContinuumCue],
        remaining_budget: usize,
    ) -> Vec<AutopilotCandidate> {
        if remaining_budget == 0 || cues.is_empty() {
            return Vec::new();
        }

        let mut best_by_word: HashMap<String, (u64, AutopilotCandidate)> = HashMap::new();

        for cue in cues {
            let (clean_sent, _) = clean_autopilot_sentence(&cue.sentence);
            if !is_clean_autopilot_sentence(&clean_sent) || cue.words.is_empty() {
                continue;
            }

            let mut seen_in_cue: HashSet<String> = HashSet::new();
            let mut unknown_targets: Vec<(String, f64, ContinuumEvidence)> = Vec::new();
            let mut other_unmastered = 0usize;
            let mut content_count = 0usize;

            for raw_w in &cue.words {
                let w = raw_w.trim();
                if w.is_empty() || !has_jp_char(w) || is_universal_ignored_word(w, dict) {
                    continue;
                }
                let (st, canon) = vocab.resolve_status(dict, w, "", false);
                if canon.is_empty()
                    || !has_jp_char(&canon)
                    || st == WordStatus::Ignored
                    || is_universal_ignored_word(&canon, dict)
                {
                    continue;
                }
                if !seen_in_cue.insert(canon.clone()) {
                    continue;
                }
                content_count += 1;

                if st == WordStatus::Known {
                    continue;
                }

                let mut ev = attention_map
                    .get(&canon)
                    .or_else(|| attention_map.get(w))
                    .copied()
                    .unwrap_or_default();
                if ev.rwkv_r.is_none() {
                    ev.rwkv_r = rwkv_map.get(&canon).or_else(|| rwkv_map.get(w)).copied();
                }

                let in_anki = ev.rwkv_r.is_some();
                let p = self.predict_continuum_prob(&canon, "", dict, freq, &ev);

                if st == WordStatus::Unknown && !in_anki && p < CONTINUUM_KNOWN_MIN {
                    unknown_targets.push((canon, p, ev));
                    if unknown_targets.len() > 1 {
                        break;
                    }
                } else if (st == WordStatus::Learning || in_anki) && p < 0.45 {
                    other_unmastered += 1;
                    break;
                }
            }

            // Strict i+1: sentence must have >= 2 content words (context + target),
            // exactly 1 low-P unknown target word, and 0 other struggling words.
            if content_count < 2 || unknown_targets.len() != 1 || other_unmastered > 0 {
                continue;
            }

            let (target, prob, ev) = unknown_targets.into_iter().next().unwrap();
            if dismissed.contains(&target) {
                continue;
            }
            if vocab.known.contains(&target)
                || vocab.learning.contains(&target)
                || vocab.ignored.contains(&target)
                || rwkv_map.contains_key(&target)
            {
                continue;
            }

            let (reading, gloss) = dict
                .and_then(|d| {
                    let hits = d.lookup(&target, &target, &target, "", None);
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

            if dict.is_some() && gloss.is_empty() {
                continue;
            }

            // Guard against ruby-split or dialect mis-lemmatizations (e.g. `嫌われた -> 割れる`, `しゅうが -> 優雅`)
            if !cue_verifies_target_word(&clean_sent, &target, &reading) {
                continue;
            }

            let is_common = dict.map(|d| d.is_common_word(&target)).unwrap_or(false);
            let freq_rank = freq.and_then(|f| f.jpdb_rank_with_reading(&target, &reading));
            let fw = frequency_weight(freq_rank, is_common);
            let base_p = self.predict_prob_full(&target, &reading, dict, freq);
            let sus_primed = ev.sus_scrutiny > 0.5;

            // Prioritize purple / T1 common words: frequency_weight * (1.0 - P(w))
            let mut score = fw * (1.0 - prob).max(0.08);
            if base_p >= 0.48 || freq_rank.is_some_and(|r| r <= 6_000) {
                score += 0.14;
            }
            if sus_primed {
                score *= 1.35;
            }
            if ev.lookups > 0 {
                score *= 1.0 + (ev.lookups.min(3) as f64) * 0.12;
            }
            // Mild preference for concise natural sentences (10..42 chars)
            let sent_len = clean_sent.chars().count();
            if (10..=42).contains(&sent_len) {
                score += 0.04;
            }
            let score_rounded = (score * 1000.0).round() / 1000.0;

            let reason = if sus_primed {
                match freq_rank {
                    Some(r) if r <= 10_000 => format!("SUS · T1 #{}", r),
                    _ => "SUS · i+1".to_string(),
                }
            } else if ev.lookups > 0 {
                match freq_rank {
                    Some(r) if r <= 10_000 => format!("Looked up · #{}", r),
                    _ => "Looked up · i+1".to_string(),
                }
            } else if base_p >= LIKELY_KNOWN_THRESHOLD {
                match freq_rank {
                    Some(r) => format!("Purple · #{}", r),
                    None => "Purple · i+1".to_string(),
                }
            } else if let Some(r) = freq_rank {
                if r <= 6_000 {
                    format!("T1 · Common #{}", r)
                } else {
                    format!("i+1 · #{}", r)
                }
            } else if is_common {
                "T1 · Common".to_string()
            } else {
                "i+1 · For You".to_string()
            };

            let cand = AutopilotCandidate {
                word: target.clone(),
                reading,
                gloss,
                prob,
                freq_rank,
                sus_primed,
                reason,
                sentence: clean_sent,
                media_id: cue.media_id.clone(),
                ep_key: cue.ep_key.clone(),
                start_sec: cue.start_sec,
                end_sec: cue.end_sec,
                score: score_rounded,
                show_title: String::new(),
                ep_label: String::new(),
                pitch: Vec::new(),
                pitch_nums: Vec::new(),
                en_translation: String::new(),
                frame_url: String::new(),
                audio_url: String::new(),
            };

            match best_by_word.get(&target) {
                Some((prev_ts, prev))
                    if prev.score > cand.score
                        || ((prev.score - cand.score).abs() < 1e-9 && *prev_ts >= cue.ts_ms) => {}
                _ => {
                    best_by_word.insert(target, (cue.ts_ms, cand));
                }
            }
        }

        let mut ranked: Vec<AutopilotCandidate> = best_by_word.into_values().map(|(_, c)| c).collect();
        ranked.sort_by(|a, b| {
            b.score
                .total_cmp(&a.score)
                .then_with(|| a.freq_rank.unwrap_or(u32::MAX).cmp(&b.freq_rank.unwrap_or(u32::MAX)))
                .then_with(|| a.word.cmp(&b.word))
        });
        ranked.truncate(remaining_budget);
        ranked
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
    model: OnceLock<Arc<KnowledgeModel>>,
}

impl<'a> KnownWordEngine<'a> {
    pub fn new(
        vocab: &'a VocabStore,
        dict: Option<&'a LocalJmDict>,
        freq: Option<&'a FreqStore>,
    ) -> Self {
        Self {
            vocab,
            dict,
            freq,
            // Status-only lookups never need to scan a new vocabulary for priors.
            model: OnceLock::new(),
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
        self.model
            .get_or_init(|| KnowledgeModel::build_with_freq(self.vocab, self.freq))
            .predict_prob_full(word, reading, self.dict, self.freq)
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
                || is_universal_ignored_word(&c, self.dict)
                || (w != &c && (self.vocab.ignored.contains(w) || is_universal_ignored_word(w, self.dict)))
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
    fn knowledge_model_is_shared_only_within_one_snapshot_and_frequency_store() {
        let mut vocab = VocabStore::default();
        for i in 0..80 {
            vocab.known.insert(format!("漢字{i}"));
        }
        let original = vocab.clone();
        let cold = KnowledgeModel::build_with_freq(&vocab, None);
        let freq = FreqStore::default();
        let warm = KnowledgeModel::build_with_freq(&vocab, Some(&freq));
        assert!(!Arc::ptr_eq(&cold, &warm));
        assert!(Arc::ptr_eq(&warm, &KnowledgeModel::build_with_freq(&original, Some(&freq))));
        let other = FreqStore::default();
        let replaced = KnowledgeModel::build_with_freq(&vocab, Some(&other));
        assert!(!Arc::ptr_eq(&warm, &replaced));
        assert!(Arc::ptr_eq(replaced.freq_identity.as_ref().unwrap(), other.identity()));

        // A direct mutation and a normal edit must each invalidate both slots.
        vocab.known.remove("漢字0");
        let detached = KnowledgeModel::build_with_freq(&vocab, Some(&freq));
        assert_eq!(detached.known_size, 79);
        assert_eq!(KnowledgeModel::build_with_freq(&vocab, None).known_size, 79);
        vocab.set_status("漢字1", "learning");
        for dataset in [None, Some(&freq)] {
            let fresh = KnowledgeModel::compute(&vocab, dataset);
            let cached = KnowledgeModel::build_with_freq(&vocab, dataset);
            assert_eq!(cached.known_size, 78);
            assert_eq!(cached.kanji_known, fresh.kanji_known);
            assert_eq!(cached.band_priors, fresh.band_priors);
        }
        assert_eq!(warm.known_size, 80);
        assert!(Arc::ptr_eq(&cold, &KnowledgeModel::build_with_freq(&original, None)));
    }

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

    #[test]
    fn test_continuum_log_odds_rwkv_anchor_and_sus_scrutiny() {
        let mut vocab = VocabStore::default();
        for i in 0..60 {
            vocab.known.insert(format!("語{}", i));
        }
        let km = KnowledgeModel::build_with_freq(&vocab, None);

        // Baseline unknown word with no evidence starts in Unknown band (< 0.30)
        let base_ev = ContinuumEvidence::default();
        let p_base = km.predict_continuum_prob("冒険", "ぼうけん", None, None, &base_ev);
        assert!(p_base < CONTINUUM_UNKNOWN_MAX, "baseline should be unknown, got {}", p_base);
        assert_eq!(continuum_band(p_base), "unknown");

        // Strong RWKV R(t) = 0.90 anchors the word solidly into Known (>= 0.70)
        let rwkv_strong = ContinuumEvidence {
            rwkv_r: Some(0.90),
            ..Default::default()
        };
        let p_rwkv = km.predict_continuum_prob("冒険", "ぼうけん", None, None, &rwkv_strong);
        assert!(p_rwkv >= CONTINUUM_KNOWN_MIN, "RWKV R=0.90 must anchor to Known, got {}", p_rwkv);
        assert_eq!(continuum_band(p_rwkv), "known");

        // Weak RWKV R(t) = 0.20 pulls probability low
        let rwkv_weak = ContinuumEvidence {
            rwkv_r: Some(0.20),
            ..Default::default()
        };
        let p_weak = km.predict_continuum_prob("冒険", "ぼうけん", None, None, &rwkv_weak);
        assert!(p_weak < p_rwkv && p_weak < 0.30, "RWKV R=0.20 must be low, got {}", p_weak);

        // Passive attentive exposure raises prob; Poker sus scrutiny (> 0.5) attenuates passive credit!
        let calm_passive = ContinuumEvidence {
            passive_delta: 2.0,
            sus_scrutiny: 0.2,
            attentive_days: 3,
            ..Default::default()
        };
        let sus_passive = ContinuumEvidence {
            passive_delta: 2.0,
            sus_scrutiny: 0.95,
            attentive_days: 3,
            ..Default::default()
        };
        let p_calm = km.predict_continuum_prob("冒険", "ぼうけん", None, None, &calm_passive);
        let p_sus = km.predict_continuum_prob("冒険", "ぼうけん", None, None, &sus_passive);
        assert!(p_calm > p_base, "passive delta must raise prob: {} vs {}", p_calm, p_base);
        assert!(p_sus < p_calm, "Poker sus scrutiny must attenuate passive gain: {} vs {}", p_sus, p_calm);

        // Lookups drop probability, and high sus_scrutiny amplifies the drop!
        let calm_lookup = ContinuumEvidence {
            rwkv_r: Some(0.75),
            lookup_delta: 1.2,
            sus_scrutiny: 0.1,
            lookups: 1,
            ..Default::default()
        };
        let sus_lookup = ContinuumEvidence {
            rwkv_r: Some(0.75),
            lookup_delta: 1.2,
            sus_scrutiny: 0.92,
            lookups: 1,
            ..Default::default()
        };
        let p_calm_lk = km.predict_continuum_prob("冒険", "ぼうけん", None, None, &calm_lookup);
        let p_sus_lk = km.predict_continuum_prob("冒険", "ぼうけん", None, None, &sus_lookup);
        assert!(p_sus_lk < p_calm_lk, "high sus must amplify lookup penalty: {} vs {}", p_sus_lk, p_calm_lk);

        // Auto-transitions respect Ignored and graduate high-confidence spaced/RWKV words
        assert_eq!(evaluate_continuum_transition(WordStatus::Ignored, 0.95, &rwkv_strong), None);
        assert_eq!(
            evaluate_continuum_transition(WordStatus::Learning, 0.88, &rwkv_strong),
            Some(WordStatus::Known)
        );
        assert_eq!(
            evaluate_continuum_transition(
                WordStatus::Unknown,
                0.90,
                &ContinuumEvidence { attentive_days: 3, ..Default::default() }
            ),
            Some(WordStatus::Known)
        );
        // Poker-busted Known word demotes cleanly to Learning
        assert_eq!(
            evaluate_continuum_transition(
                WordStatus::Known,
                0.38,
                &ContinuumEvidence { sus_scrutiny: 0.95, lookups: 1, ..Default::default() }
            ),
            Some(WordStatus::Learning)
        );
    }

    #[test]
    fn test_rank_autopilot_candidates_i_plus_1_sus_boost_and_daily_cap() {
        let mut vocab = VocabStore::default();
        for w in ["今日", "学校", "行く", "友達", "話す", "本", "読む", "天気", "食べる", "走る"] {
            vocab.known.insert(w.to_string());
        }
        vocab.ignored.insert("無視語".into());
        vocab.learning.insert("学習中".into());

        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let mut rwkv_map = HashMap::new();
        rwkv_map.insert("既習語".to_string(), 0.72);

        let mut attention_map = HashMap::new();
        attention_map.insert(
            "疑惑語".to_string(),
            ContinuumEvidence {
                sus_scrutiny: 0.90,
                lookups: 1,
                lookup_delta: 1.0,
                ..Default::default()
            },
        );

        let mut dismissed = HashSet::new();
        dismissed.insert("却下語".to_string());

        let cues = vec![
            // Valid i+1 normal unknown
            ContinuumCue {
                media_id: "show-a".into(),
                ep_key: "ep1".into(),
                sentence: "今日学校で秘密を話した。".into(),
                words: vec!["今日".into(), "学校".into(), "秘密".into(), "話す".into()],
                start_sec: 10.0,
                end_sec: 12.5,
                ts_ms: 1000,
            },
            // Valid i+1 with Poker sus priming -> must rank ABOVE unprimed candidate!
            ContinuumCue {
                media_id: "show-a".into(),
                ep_key: "ep1".into(),
                sentence: "友達と疑惑語について話した。".into(),
                words: vec!["友達".into(), "疑惑語".into(), "話す".into()],
                start_sec: 20.0,
                end_sec: 23.0,
                ts_ms: 2000,
            },
            // Valid i+1 third candidate (to verify daily cap truncation)
            ContinuumCue {
                media_id: "show-a".into(),
                ep_key: "ep1".into(),
                sentence: "今日は本と冒険を読む。".into(),
                words: vec!["今日".into(), "本".into(), "冒険".into(), "読む".into()],
                start_sec: 30.0,
                end_sec: 33.0,
                ts_ms: 3000,
            },
            // Invalid i+2 sentence (2 unknown words) -> MUST be rejected!
            ContinuumCue {
                media_id: "show-a".into(),
                ep_key: "ep1".into(),
                sentence: "未知語甲と未知語乙を食べる。".into(),
                words: vec!["未知語甲".into(), "未知語乙".into(), "食べる".into()],
                start_sec: 40.0,
                end_sec: 43.0,
                ts_ms: 4000,
            },
            // Dismissed word -> MUST be excluded!
            ContinuumCue {
                media_id: "show-a".into(),
                ep_key: "ep1".into(),
                sentence: "今日却下語を走る。".into(),
                words: vec!["今日".into(), "却下語".into(), "走る".into()],
                start_sec: 50.0,
                end_sec: 53.0,
                ts_ms: 5000,
            },
            // Already in RWKV/Anki -> MUST be excluded!
            ContinuumCue {
                media_id: "show-a".into(),
                ep_key: "ep1".into(),
                sentence: "今日既習語を読む。".into(),
                words: vec!["今日".into(), "既習語".into(), "読む".into()],
                start_sec: 60.0,
                end_sec: 63.0,
                ts_ms: 6000,
            },
        ];

        // Daily cap = 2 must strictly truncate 3 valid i+1 candidates down to 2, with sus-primed first!
        let ranked = km.rank_autopilot_candidates(
            &vocab,
            None,
            None,
            &rwkv_map,
            &attention_map,
            &dismissed,
            &cues,
            2,
        );
        assert_eq!(ranked.len(), 2, "must strictly respect remaining daily cap of 2");
        assert_eq!(ranked[0].word, "疑惑語", "Poker sus-primed word must be boosted to #1");
        assert!(ranked[0].sus_primed);
        assert!(ranked.iter().all(|c| c.word != "未知語甲" && c.word != "未知語乙" && c.word != "却下語" && c.word != "既習語"));

        // Daily cap = 0 returns empty list
        let capped_zero = km.rank_autopilot_candidates(
            &vocab,
            None,
            None,
            &rwkv_map,
            &attention_map,
            &dismissed,
            &cues,
            0,
        );
        assert!(capped_zero.is_empty());
    }

    #[test]
    fn test_autopilot_rejects_ruby_split_and_dialect_mislemmatizations() {
        // 1. Subtitle ruby & speaker tag cleaner
        let (c1, ruby1) = clean_autopilot_sentence("嫌(きら)われた… 誰(だれ)に？");
        assert_eq!(c1, "嫌われた… 誰に？");
        assert!(ruby1);

        let (c2, ruby2) = clean_autopilot_sentence("(川村) 狭山(さやま)先生が女だと思うて バカにしゅうがやないがか！");
        assert_eq!(c2, "狭山先生が女だと思うて バカにしゅうがやないがか！");
        assert!(ruby2);

        let (c3, ruby3) = clean_autopilot_sentence("えっ？ 何それ 私(わたし) ケンカなんか売ってないわよ");
        assert_eq!(c3, "えっ？ 何それ 私 ケンカなんか売ってないわよ");
        assert!(ruby3);

        // 2. False-positive rejections: 嫌われた -> 割れる, しゅうが/しゆうが -> 優雅, 話しとうなって -> 唸る
        assert!(!cue_verifies_target_word(&c1, "割れる", "われる"), "嫌われた must NEVER match 割れる");
        assert!(!cue_verifies_target_word(&c2, "優雅", "ゆうが"), "バカにしゅうが must NEVER match 優雅");
        let (c2_full_yu, _) = clean_autopilot_sentence("(川村) 狭山(さやま)先生が女だと思うて バカにしゆうがやないがか！");
        assert!(
            !cue_verifies_target_word(&c2_full_yu, "優雅", "ゆうが"),
            "バカにしゆうが (full-size ゆ) must NEVER match 優雅"
        );
        assert!(
            !cue_verifies_target_word("いや ちょっとお前に 話しとうなってな", "唸る", "うなる"),
            "話しとうなって must NEVER match 唸る"
        );

        // 3. Genuine positive matches: kanji conjugations, compounds, and katakana spellings
        assert!(cue_verifies_target_word(&c1, "嫌う", "きらう"));
        assert!(cue_verifies_target_word(&c3, "喧嘩", "けんか"));
        assert!(cue_verifies_target_word("すごいセリフだね。", "台詞", "せりふ"));
        assert!(cue_verifies_target_word("あいつが一番油断してる顔の時に", "油断", "ゆだん"));
        assert!(cue_verifies_target_word("情報を素早く取り込んだ。", "取り込む", "とりこむ"));

        // 4. End-to-end rank_autopilot_candidates rejects both offending cues and cleans valid ones
        let mut vocab = VocabStore::default();
        for w in ["誰", "狭山", "先生", "女", "思う", "バカ", "嫌う", "私", "売る", "何"] {
            vocab.known.insert(w.to_string());
        }
        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let cues = vec![
            ContinuumCue {
                media_id: "umi".into(),
                ep_key: "ep1".into(),
                sentence: "嫌(きら)われた… 誰(だれ)に？".into(),
                words: vec!["誰".into(), "割れる".into()],
                start_sec: 1.0,
                end_sec: 3.0,
                ts_ms: 100,
            },
            ContinuumCue {
                media_id: "umi".into(),
                ep_key: "ep1".into(),
                sentence: "(川村) 狭山(さやま)先生が女だと思うて バカにしゅうがやないがか！".into(),
                words: vec!["狭山".into(), "先生".into(), "女".into(), "思う".into(), "優雅".into()],
                start_sec: 4.0,
                end_sec: 7.0,
                ts_ms: 200,
            },
            ContinuumCue {
                media_id: "umi".into(),
                ep_key: "ep1".into(),
                sentence: "私(わたし)は秘密を隠している。".into(),
                words: vec!["私".into(), "秘密".into()],
                start_sec: 8.0,
                end_sec: 11.0,
                ts_ms: 300,
            },
        ];
        let ranked = km.rank_autopilot_candidates(
            &vocab,
            None,
            None,
            &HashMap::new(),
            &HashMap::new(),
            &HashSet::new(),
            &cues,
            5,
        );
        assert_eq!(ranked.len(), 1, "only clean verified candidate should survive: {:?}", ranked);
        assert_eq!(ranked[0].word, "秘密");
        assert_eq!(ranked[0].sentence, "私は秘密を隠している。", "inline ruby must be stripped from displayed sentence");
    }

    #[test]
    fn test_continuum_override_anchors_exact_prob_and_blocks_auto_shift() {
        let mut vocab = VocabStore::default();
        for i in 0..60 {
            vocab.known.insert(format!("語{}", i));
        }
        let km = KnowledgeModel::build_with_freq(&vocab, None);

        // 1. Manual override with NO conflicting live signal preserves exact user-chosen prob
        let ov_exact = ContinuumEvidence {
            override_prob: Some(0.554),
            ..Default::default()
        };
        let p_exact = km.predict_continuum_prob_for_vocab(&vocab, "冒険", "ぼうけん", None, None, &ov_exact);
        assert!((p_exact - 0.55).abs() < 1e-9);
        assert_eq!(continuum_band(p_exact), "learning");

        // 2. Living override: strong RWKV mastery (R=0.95) smoothly pulls a manual 0.55 override UP into Known!
        let ov_rwkv_up = ContinuumEvidence {
            override_prob: Some(0.55),
            rwkv_r: Some(0.95),
            ..Default::default()
        };
        let p_up = km.predict_continuum_prob_for_vocab(&vocab, "冒険", "ぼうけん", None, None, &ov_rwkv_up);
        assert!(p_up > 0.85, "strong RWKV must lift manual mid override: got {}", p_up);
        assert_eq!(evaluate_continuum_transition(WordStatus::Learning, p_up, &ov_rwkv_up), Some(WordStatus::Known));

        // 3. Living override: RWKV lapse (R=0.10) honestly pulls a manual 1.00 override DOWN into Learning!
        let ov_rwkv_down = ContinuumEvidence {
            override_prob: Some(1.0),
            rwkv_r: Some(0.10),
            ..Default::default()
        };
        let p_down = km.predict_continuum_prob_for_vocab(&vocab, "冒険", "ぼうけん", None, None, &ov_rwkv_down);
        assert!(p_down < 0.55, "RWKV lapse must pull manual known override down: got {}", p_down);

        // 4. Negative manual clamp stays at 0.00 cleanly
        let ov_low = ContinuumEvidence {
            override_prob: Some(-0.2),
            ..Default::default()
        };
        let p3 = km.predict_continuum_prob(&"冒険", "ぼうけん", None, None, &ov_low);
        assert!((p3 - 0.0).abs() < 1e-9);
        assert_eq!(continuum_band(p3), "unknown");
    }

    #[test]
    fn test_unknown_word_without_rwkv_never_claims_known_in_continuum() {
        let mut vocab = VocabStore::default();
        for w in ["関係", "関わる", "機関", "関心", "関連", "人間関係", "関係ない"] {
            vocab.known.insert(w.to_string());
        }
        // Populate a realistic N3 learner's known space so the raw Empirical-Bayes prior on `関する` is high!
        for i in 0..800 {
            vocab.known.insert(format!("語{}", i));
        }
        let km = KnowledgeModel::build_with_freq(&vocab, None);
        let high_ev = ContinuumEvidence {
            passive_delta: 2.2,
            ..Default::default()
        };
        let raw_prior_p = km.predict_continuum_prob("関する", "かんする", None, None, &high_ev);
        assert!(raw_prior_p >= 0.70, "sanity: raw prior should cross Known threshold, got {}", raw_prior_p);

        // Even with a high statistical prior, an untagged Unknown word with NO RWKV card MUST stay Unknown (< 0.30)!
        let p_unk = km.predict_continuum_prob_for_vocab(
            &vocab,
            "関する",
            "かんする",
            None,
            None,
            &high_ev,
        );
        assert!(
            p_unk < 0.30 && continuum_band(p_unk) == "unknown",
            "Unknown word without RWKV mastery must never claim Known/Learning: got {} ({})",
            p_unk,
            continuum_band(p_unk)
        );
        // Once explicitly marked Known, it immediately jumps into the green Known band (>= 0.70)!
        vocab.known.insert("関する".to_string());
        let p_kn = km.predict_continuum_prob_for_vocab(
            &vocab,
            "関する",
            "かんする",
            None,
            None,
            &high_ev,
        );
        assert!(
            p_kn >= 0.70 && continuum_band(p_kn) == "known",
            "Known word must show Known band: got {} ({})",
            p_kn,
            continuum_band(p_kn)
        );
    }
}
