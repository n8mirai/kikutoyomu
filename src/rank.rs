//! Sango Japanese Rank Engine v2 — Single Source of Truth
//!
//! Research-grounded, katakana-proof 3-pillar proficiency model:
//!   1. Core Lexical Coverage (JPDB + BCCWJ frequency-weighted, katakana-discounted & capped at 8% of native mass)
//!   2. Kanji Literacy (distinct kanji weighted by multi-word reinforcement)
//!   3. Grammar Mastery (Grammar Cinema settled + reading points with a graceful inferred immersion floor)
//!
//! Composite level blends `(0.58 * vocab + 0.27 * kanji + 0.15 * grammar)` with a soft core bottleneck cap
//! `min(l_vocab, l_kanji) + 0.75`, mapping smoothly across `0.0..=6.0` (N5 Ⅲ → N4 → N3 → N2 → N1 → ぺらぺら).

use std::collections::hash_map::DefaultHasher;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::sync::{OnceLock, RwLock};

use crate::dict::FreqStore;

pub const VOCAB_KNOTS: &[(f64, f64)] = &[
    (0.0, 0.0),
    (800.0, 1.0),
    (2000.0, 2.0),
    (4500.0, 3.0),
    (8000.0, 4.0),
    (14000.0, 5.0),
    (25000.0, 6.0),
];

pub const KANJI_KNOTS: &[(f64, f64)] = &[
    (0.0, 0.0),
    (100.0, 1.0),
    (350.0, 2.0),
    (850.0, 3.0),
    (1500.0, 4.0),
    (2136.0, 5.0),
    (2800.0, 6.0),
];

pub const GRAM_KNOTS: &[(f64, f64)] = &[
    (0.0, 0.0),
    (82.0, 1.0),
    (215.0, 2.0),
    (355.0, 3.0),
    (497.0, 4.0),
    (660.0, 5.0),
    (734.0, 6.0),
];

pub const DEFAULT_GRAMMAR_TOTAL: usize = 734;

/// `(tier, jp, en, color, subtitle)`
const TIERS: &[(u8, &str, &str, &str, &str)] = &[
    (
        1,
        "N5",
        "N5",
        "#94A3B8",
        "Foundations — kana rhythm, particles & core daily words",
    ),
    (
        2,
        "N4",
        "N4",
        "#34D399",
        "Everyday speech — slice-of-life & vlogs opening up",
    ),
    (
        3,
        "N3",
        "N3",
        "#38BDF8",
        "Immersion takeoff — plot-driven anime clicks",
    ),
    (
        4,
        "N2",
        "N2",
        "#A78BFA",
        "Monolingual unlock — 国語辞典 & native drama flow",
    ),
    (
        5,
        "N1",
        "N1",
        "#FB7185",
        "High fluency — novels, news & nuance effortless",
    ),
    (
        6,
        "ぺらぺら",
        "Pera Pera",
        "#FACC15",
        "Native-effortless flow — ペラペラ",
    ),
];

#[inline]
pub fn is_kanji(ch: char) -> bool {
    ('\u{4E00}'..='\u{9FFF}').contains(&ch) || ('\u{3400}'..='\u{4DBF}').contains(&ch)
}

/// Returns `true` iff `w` contains zero kanji, only katakana (`U+30A0..=U+30FF`), `'ー'`, or `'・'`,
/// has at least 2 katakana block characters, and includes at least 1 katakana letter.
pub fn is_pure_katakana(w: &str) -> bool {
    let mut kata_cnt = 0usize;
    let mut has_letter = false;
    for ch in w.chars() {
        if is_kanji(ch) {
            return false;
        }
        let in_kata_block = ('\u{30A0}'..='\u{30FF}').contains(&ch);
        if in_kata_block || ch == 'ー' || ch == '・' {
            if in_kata_block {
                kata_cnt += 1;
            }
            if ('\u{30A1}'..='\u{30FA}').contains(&ch) {
                has_letter = true;
            }
        } else {
            return false;
        }
    }
    kata_cnt >= 2 && has_letter
}

/// Piecewise linear interpolation between adjacent `(x, level)` knots, clamped to `0.0..=6.0`.
pub fn piecewise_level(val: f64, knots: &[(f64, f64)]) -> f64 {
    if knots.is_empty() || !val.is_finite() {
        return 0.0;
    }
    if val <= knots[0].0 {
        return knots[0].1.clamp(0.0, 6.0);
    }
    for pair in knots.windows(2) {
        let (x0, y0) = pair[0];
        let (x1, y1) = pair[1];
        if val <= x1 {
            let span = x1 - x0;
            if span.abs() < f64::EPSILON {
                return y1.clamp(0.0, 6.0);
            }
            let t = (val - x0) / span;
            return (y0 + t * (y1 - y0)).clamp(0.0, 6.0);
        }
    }
    knots[knots.len() - 1].1.clamp(0.0, 6.0)
}

/// Inverse of `piecewise_level`: maps a level `0.0..=6.0` back to its equivalent x-value on `knots`.
pub fn piecewise_inverse(lvl: f64, knots: &[(f64, f64)]) -> f64 {
    if knots.is_empty() || !lvl.is_finite() {
        return 0.0;
    }
    if lvl <= knots[0].1 {
        return knots[0].0;
    }
    for pair in knots.windows(2) {
        let (x0, y0) = pair[0];
        let (x1, y1) = pair[1];
        if lvl <= y1 {
            let span = y1 - y0;
            if span.abs() < f64::EPSILON {
                return x1;
            }
            let t = (lvl - y0) / span;
            return x0 + t * (x1 - x0);
        }
    }
    knots[knots.len() - 1].0
}

/// Formats a single pillar level (`0.0..=6.0`) into its tier + sub-tier label (e.g. `"N3 Ⅱ"`, `"ぺらぺら"`).
pub fn format_pillar_rank(lvl: f64) -> String {
    let clamped = if lvl.is_finite() {
        lvl.clamp(0.0, 6.0)
    } else {
        0.0
    };
    let ti = (clamped.floor() as usize).min(TIERS.len() - 1);
    let jp = TIERS[ti].1;
    if ti == TIERS.len() - 1 {
        return jp.to_string();
    }
    let frac = clamped - (ti as f64);
    let sub = if frac < 1.0 / 3.0 {
        "Ⅲ"
    } else if frac < 2.0 / 3.0 {
        "Ⅱ"
    } else {
        "Ⅰ"
    };
    format!("{} {}", jp, sub)
}

/// High-resolution file signature (`len:mtime_ns`) for an account's `grammar_<id>.json` file.
pub fn grammar_progress_sig(app_root: &Path, acct_id: &str) -> String {
    let path = crate::grammar::progress_path(app_root, acct_id);
    match std::fs::metadata(&path) {
        Ok(meta) => {
            let mtime_ns = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            format!("{}:{}", meta.len(), mtime_ns)
        }
        Err(_) => "0".to_string(),
    }
}

/// Loads `(settled, reading, total)` grammar counts for an account from the cached corpus + per-account progress,
/// hydrated with the exact same Bayesian `auto_settled` continuum model as Grammar Cinema.
pub fn load_grammar_counts_for_vocab(
    app_root: &Path,
    acct_id: &str,
    known: &BTreeSet<String>,
    freq: Option<&FreqStore>,
) -> (usize, usize, usize) {
    let corpus = crate::grammar::load_corpus(app_root);
    let gprog = crate::grammar::load_progress(app_root, acct_id);
    if !corpus.is_empty() && !known.is_empty() {
        let mut vs = crate::vocab::VocabStore::default();
        vs.known = known.clone();
        crate::grammar::hydrate_auto_settled_for_vocab(&corpus, &gprog, &vs, freq);
    }
    let mut total = 0usize;
    let mut settled = 0usize;
    let mut reading = 0usize;
    if !corpus.is_empty() {
        for entry in &corpus.entries {
            if gprog.is_ignored(&entry.id) {
                continue;
            }
            total += 1;
            match gprog.state_of(&entry.id) {
                "settled" => settled += 1,
                "reading" => reading += 1,
                _ => {}
            }
        }
    } else {
        let mut ids: HashSet<&str> = gprog.states.keys().map(|s| s.as_str()).collect();
        ids.extend(gprog.continuum_overrides.keys().map(|s| s.as_str()));
        for id in ids {
            if gprog.is_ignored(id) {
                continue;
            }
            match gprog.state_of(id) {
                "settled" => settled += 1,
                "reading" => reading += 1,
                _ => {}
            }
        }
        total = DEFAULT_GRAMMAR_TOTAL.max(settled + reading);
    }
    (settled, reading, total)
}

#[derive(Debug, Clone)]
struct VocabKanjiMetrics {
    known_count: usize,
    effective_vocab: f64,
    native_count: usize,
    kata_count: usize,
    kanji_raw: usize,
    kanji_effective: f64,
}

fn measure_vocab_kanji(known: &BTreeSet<String>, freq: Option<&FreqStore>) -> VocabKanjiMetrics {
    let mut native_count = 0usize;
    let mut native_mass = 0.0f64;
    let mut kata_count = 0usize;
    let mut kata_mass = 0.0f64;
    let mut kanji_word_counts: HashMap<char, u32> = HashMap::new();
    let mut seen_in_word: Vec<char> = Vec::with_capacity(8);

    for w in known {
        let r: f64 = match freq.and_then(|f| f.lookup(w, "")) {
            Some(wf) => match (wf.jpdb, wf.bccwj) {
                (Some(j), Some(b)) => j.min(b) as f64,
                (Some(j), None) => j as f64,
                (None, Some(b)) => b as f64,
                (None, None) => 40_000.0,
            },
            None => 40_000.0,
        };
        let base_w = 0.58 + 0.68 / (1.0 + (r / 4200.0).powf(0.65));
        if is_pure_katakana(w) {
            kata_count += 1;
            kata_mass += base_w * if r <= 2500.0 { 0.30 } else { 0.10 };
        } else {
            native_count += 1;
            native_mass += base_w;
        }

        seen_in_word.clear();
        for ch in w.chars() {
            if is_kanji(ch) && !seen_in_word.contains(&ch) {
                seen_in_word.push(ch);
                *kanji_word_counts.entry(ch).or_insert(0) += 1;
            }
        }
    }

    let capped_kata = kata_mass.min(native_mass * 0.08);
    let effective_vocab = native_mass + capped_kata;
    let kanji_raw = kanji_word_counts.len();
    let kanji_effective: f64 = kanji_word_counts
        .values()
        .map(|&c| if c >= 2 { 1.0 } else { 0.55 })
        .sum();

    VocabKanjiMetrics {
        known_count: known.len(),
        effective_vocab,
        native_count,
        kata_count,
        kanji_raw,
        kanji_effective,
    }
}

fn round1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn build_rank_json(
    m: &VocabKanjiMetrics,
    grammar_settled: usize,
    grammar_reading: usize,
    grammar_total: usize,
) -> serde_json::Value {
    let known_count = m.known_count;
    let effective_vocab = m.effective_vocab.max(0.0);
    let eff_vocab_round = effective_vocab.round() as usize;
    let kanji_eff_round = m.kanji_effective.max(0.0).round() as usize;

    let kata_pct = if known_count == 0 {
        0.0
    } else {
        round1((m.kata_count as f64) * 100.0 / (known_count as f64))
    };

    let coverage_pct = if effective_vocab <= 0.0 {
        0.0
    } else {
        let raw = (100.0 * (1.0 - (-((effective_vocab / 650.0).powf(0.42))).exp())).clamp(0.0, 99.5);
        round1(raw)
    };

    let l_vocab = piecewise_level(effective_vocab, VOCAB_KNOTS);
    let l_kanji = piecewise_level(m.kanji_effective.max(0.0), KANJI_KNOTS);

    let gram_eff = (grammar_settled as f64) + (grammar_reading as f64) * 0.45;
    let l_gram_raw = piecewise_level(gram_eff, GRAM_KNOTS);
    let l_core = l_vocab.min(l_kanji);
    let inferred_floor = (l_core * 0.78).min(3.4);
    let grammar_inferred = l_gram_raw < inferred_floor;
    let l_gram = l_gram_raw.max(inferred_floor);

    let l_arith = 0.58 * l_vocab + 0.27 * l_kanji + 0.15 * l_gram;
    let l_final = l_arith.min(l_core + 0.75).clamp(0.0, 6.0);

    let ti = (l_final.floor() as usize).min(TIERS.len() - 1);
    let (tier, jp, en, color, subtitle) = TIERS[ti];

    let (sub_lbl, next_label, pct, sub_floor_lvl, sub_next_lvl) = if ti < 5 {
        let frac = (l_final - (ti as f64)).clamp(0.0, 1.0);
        if frac < 1.0 / 3.0 {
            let p = ((frac * 3.0) * 100.0).round().clamp(0.0, 99.0) as u32;
            (
                "Ⅲ",
                format!("{} Ⅱ", jp),
                p,
                ti as f64,
                ti as f64 + 1.0 / 3.0,
            )
        } else if frac < 2.0 / 3.0 {
            let p = (((frac * 3.0) - 1.0) * 100.0).round().clamp(0.0, 99.0) as u32;
            (
                "Ⅱ",
                format!("{} Ⅰ", jp),
                p,
                ti as f64 + 1.0 / 3.0,
                ti as f64 + 2.0 / 3.0,
            )
        } else {
            let next_lbl = if ti == 4 {
                "ぺらぺら".to_string()
            } else {
                format!("{} Ⅲ", TIERS[ti + 1].1)
            };
            let p = (((frac * 3.0) - 2.0) * 100.0).round().clamp(0.0, 99.0) as u32;
            (
                "Ⅰ",
                next_lbl,
                p,
                ti as f64 + 2.0 / 3.0,
                (ti + 1) as f64,
            )
        }
    } else {
        let raw_p = ((l_final - 5.0).clamp(0.0, 1.0) * 100.0).round() as u32;
        let p = if l_final >= 6.0 { 100 } else { raw_p.min(99) };
        ("", "ぺらぺら".to_string(), p, 5.0, 6.0)
    };

    let cur_floor = piecewise_inverse(sub_floor_lvl, VOCAB_KNOTS).round() as usize;
    let next_at = piecewise_inverse(sub_next_lvl, VOCAB_KNOTS).round() as usize;
    let to_next = if l_final >= 6.0 {
        0
    } else {
        let cur_equiv = piecewise_inverse(l_final, VOCAB_KNOTS);
        let next_equiv = piecewise_inverse(sub_next_lvl, VOCAB_KNOTS);
        (next_equiv - cur_equiv).round().max(1.0) as usize
    };

    let full_title = if sub_lbl.is_empty() {
        jp.to_string()
    } else {
        format!("{} {}", jp, sub_lbl)
    };

    let (bottleneck_key, bottleneck_label) = if l_vocab <= l_kanji && l_vocab <= l_gram {
        ("vocab", "Core Vocab")
    } else if l_kanji <= l_vocab && l_kanji <= l_gram {
        ("kanji", "Kanji")
    } else {
        ("grammar", "Grammar")
    };

    let pillar_pct = |lvl: f64| -> u32 {
        ((lvl / 6.0).clamp(0.0, 1.0) * 100.0).round() as u32
    };

    serde_json::json!({
        "tier": tier,
        "jp": jp,
        "en": en,
        "sub": sub_lbl,
        "full_title": full_title,
        "subtitle": subtitle,
        "color": color,
        "known_count": known_count,
        "effective_vocab": eff_vocab_round,
        "native_count": m.native_count,
        "katakana_count": m.kata_count,
        "katakana_pct": kata_pct,
        "kanji_raw": m.kanji_raw,
        "kanji_effective": kanji_eff_round,
        "grammar_settled": grammar_settled,
        "grammar_reading": grammar_reading,
        "grammar_total": grammar_total,
        "coverage_pct": coverage_pct,
        "level_score": round2(l_final),
        "cur_floor": cur_floor,
        "next_at": next_at,
        "next_label": next_label,
        "to_next": to_next,
        "pct": pct,
        "to_next_pct": 100u32.saturating_sub(pct),
        "bottleneck": bottleneck_key,
        "bottleneck_label": bottleneck_label,
        "pillars": {
            "vocab": {
                "level": round2(l_vocab),
                "rank": format_pillar_rank(l_vocab),
                "pct": pillar_pct(l_vocab),
                "value": eff_vocab_round,
                "raw": known_count,
                "katakana": m.kata_count,
                "coverage_pct": coverage_pct,
            },
            "kanji": {
                "level": round2(l_kanji),
                "rank": format_pillar_rank(l_kanji),
                "pct": pillar_pct(l_kanji),
                "value": kanji_eff_round,
                "raw": m.kanji_raw,
            },
            "grammar": {
                "level": round2(l_gram),
                "raw_level": round2(l_gram_raw),
                "rank": format_pillar_rank(l_gram),
                "pct": pillar_pct(l_gram),
                "settled": grammar_settled,
                "reading": grammar_reading,
                "total": grammar_total,
                "inferred": grammar_inferred,
            },
        },
    })
}

/// Pure, deterministic Rank Engine v2 computation from a known-word set, optional `FreqStore`, and grammar counts.
pub fn compute_rank_json(
    known: &BTreeSet<String>,
    freq: Option<&FreqStore>,
    grammar_settled: usize,
    grammar_reading: usize,
    grammar_total: usize,
) -> serde_json::Value {
    let metrics = measure_vocab_kanji(known, freq);
    build_rank_json(&metrics, grammar_settled, grammar_reading, grammar_total)
}

type RankCacheKey = (String, u64, String, u64, usize, bool);

fn rank_cache() -> &'static RwLock<HashMap<RankCacheKey, serde_json::Value>> {
    static RANK_CACHE: OnceLock<RwLock<HashMap<RankCacheKey, serde_json::Value>>> = OnceLock::new();
    RANK_CACHE.get_or_init(|| RwLock::new(HashMap::new()))
}

fn hash_path(p: &Path) -> u64 {
    let mut h = DefaultHasher::new();
    p.to_string_lossy().hash(&mut h);
    h.finish()
}

/// Cached per-account Rank Engine v2 lookup keyed by `(acct_id, vocab_rev, grammar_sig, app_root, known_len, freq_ready)`.
/// Automatically evicts when cache exceeds 256 entries.
pub fn compute_rank_cached(
    app_root: &Path,
    acct_id: &str,
    vocab_rev: u64,
    known: &BTreeSet<String>,
    freq: Option<&FreqStore>,
) -> serde_json::Value {
    let gram_sig = grammar_progress_sig(app_root, acct_id);
    let key: RankCacheKey = (
        acct_id.to_string(),
        vocab_rev,
        gram_sig,
        hash_path(app_root),
        known.len(),
        freq.is_some(),
    );
    if let Ok(r) = rank_cache().read() {
        if let Some(hit) = r.get(&key) {
            return hit.clone();
        }
    }
    let (g_settled, g_reading, g_total) = load_grammar_counts_for_vocab(app_root, acct_id, known, freq);
    let val = compute_rank_json(known, freq, g_settled, g_reading, g_total);
    if let Ok(mut w) = rank_cache().write() {
        if w.len() > 256 {
            w.clear();
        }
        w.insert(key, val.clone());
    }
    val
}

/// Convenience alias for `compute_rank_cached` used across `/api/compare`, `/api/arena`,
/// `/api/profile/public`, `/api/state`, and `/api/accounts`.
pub fn compute_rank_for_account(
    app_root: &Path,
    acct_id: &str,
    vocab_rev: u64,
    known: &BTreeSet<String>,
    freq: Option<&FreqStore>,
) -> serde_json::Value {
    compute_rank_cached(app_root, acct_id, vocab_rev, known, freq)
}

/// Historical past-week Arena snapshot (`week_offset < 0`): proportionally scales live `effective_vocab`,
/// `kanji_effective`, and grammar progress by `historical_known_count / known_live.len()`.
pub fn compute_rank_scaled_historical(
    app_root: &Path,
    acct_id: &str,
    vocab_rev: u64,
    known_live: &BTreeSet<String>,
    historical_known_count: usize,
    freq: Option<&FreqStore>,
) -> serde_json::Value {
    let live_n = known_live.len();
    if historical_known_count == live_n {
        return compute_rank_cached(app_root, acct_id, vocab_rev, known_live, freq);
    }
    if live_n == 0 {
        return compute_rank_for_known_slice_only(historical_known_count);
    }
    let ratio = ((historical_known_count as f64) / (live_n as f64)).clamp(0.0, 1.0);
    let live_m = measure_vocab_kanji(known_live, freq);
    let (g_settled, g_reading, g_total) = load_grammar_counts_for_vocab(app_root, acct_id, known_live, freq);

    let scaled_native = ((live_m.native_count as f64) * ratio).round() as usize;
    let scaled_native = scaled_native.min(historical_known_count);
    let scaled_kata = historical_known_count.saturating_sub(scaled_native);
    let scaled_m = VocabKanjiMetrics {
        known_count: historical_known_count,
        effective_vocab: live_m.effective_vocab * ratio,
        native_count: scaled_native,
        kata_count: scaled_kata,
        kanji_raw: ((live_m.kanji_raw as f64) * ratio).round() as usize,
        kanji_effective: live_m.kanji_effective * ratio,
    };
    let scaled_settled = ((g_settled as f64) * ratio).round() as usize;
    let scaled_reading = ((g_reading as f64) * ratio).round() as usize;
    build_rank_json(&scaled_m, scaled_settled, scaled_reading, g_total)
}

/// Lightweight fallback when ONLY a raw historical `known_n` count is available (no live vocab set).
#[allow(dead_code)]
pub fn compute_rank_for_known_slice_only(known_n: usize) -> serde_json::Value {
    let native_count = ((known_n as f64) * 0.90).round() as usize;
    let kata_count = known_n.saturating_sub(native_count);
    let eff_vocab = (known_n as f64) * 0.88;
    let kanji_raw = ((known_n as f64) * 0.32).round() as usize;
    let kanji_eff = (kanji_raw as f64) * 0.78;
    let m = VocabKanjiMetrics {
        known_count: known_n,
        effective_vocab: eff_vocab,
        native_count,
        kata_count,
        kanji_raw,
        kanji_effective: kanji_eff,
    };
    build_rank_json(&m, 0, 0, DEFAULT_GRAMMAR_TOTAL)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_kanji(idx: usize) -> char {
        char::from_u32(0x4E00 + (idx as u32)).expect("valid CJK Unified Ideograph")
    }

    fn build_katakana_words(count: usize) -> Vec<String> {
        let syms = ['ア', 'イ', 'ウ', 'エ', 'オ', 'カ', 'キ', 'ク', 'ケ', 'コ', 'サ', 'シ', 'ス', 'セ', 'ソ', 'タ'];
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let a = syms[i % syms.len()];
            let b = syms[(i / syms.len()) % syms.len()];
            let c = syms[(i / (syms.len() * syms.len())) % syms.len()];
            out.push(format!("{}{}{}ー", a, b, c));
        }
        out
    }

    fn build_kana_native_words(count: usize) -> Vec<String> {
        let syms = ['あ', 'い', 'う', 'え', 'お', 'か', 'き', 'く', 'け', 'こ', 'さ', 'し', 'す', 'せ', 'そ', 'た'];
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let a = syms[i % syms.len()];
            let b = syms[(i / syms.len()) % syms.len()];
            let c = syms[(i / (syms.len() * syms.len())) % syms.len()];
            let d = syms[(i / (syms.len() * syms.len() * syms.len())) % syms.len()];
            out.push(format!("{}{}{}{}", a, b, c, d));
        }
        out
    }

    /// Build a balanced native vocab set of `word_count` words covering `kanji_count` unique kanji,
    /// ensuring each kanji appears in >= 2 distinct words when `word_count >= kanji_count`.
    fn build_balanced_vocab(word_count: usize, kanji_count: usize) -> BTreeSet<String> {
        let mut set = BTreeSet::new();
        let hira = ['あ', 'い', 'う', 'え', 'お', 'か', 'き', 'く', 'け', 'こ', 'さ', 'し', 'す', 'せ', 'そ', 'た'];
        for i in 0..word_count {
            if kanji_count > 0 {
                let k1 = synthetic_kanji(i % kanji_count);
                let k2 = synthetic_kanji((i + 1) % kanji_count);
                let tail = hira[(i / kanji_count.max(1)) % hira.len()];
                let tail2 = hira[((i / kanji_count.max(1)) / hira.len()) % hira.len()];
                set.insert(format!("{}{}{}{}", k1, k2, tail, tail2));
            } else {
                let a = hira[i % hira.len()];
                let b = hira[(i / hira.len()) % hira.len()];
                let c = hira[(i / (hira.len() * hira.len())) % hira.len()];
                let d = hira[(i / (hira.len() * hira.len() * hira.len())) % hira.len()];
                set.insert(format!("{}{}{}{}", a, b, c, d));
            }
        }
        set
    }

    fn temp_freq_store(words_ranked: &[(&str, u32)]) -> FreqStore {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "sango_rank_freq_{}_{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::create_dir_all(&dir);
        let mut tsv = String::new();
        for (w, r) in words_ranked {
            tsv.push_str(&format!("{}\t{}\n", w, r));
        }
        std::fs::write(dir.join("jpdb.tsv"), tsv).unwrap();
        let store = FreqStore::load_from_dir(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        store
    }

    #[test]
    fn test_helpers_kanji_katakana_piecewise() {
        assert!(is_kanji('漢'));
        assert!(is_kanji('字'));
        assert!(!is_kanji('あ'));
        assert!(!is_kanji('ア'));

        assert!(is_pure_katakana("テレビ"));
        assert!(is_pure_katakana("コーヒー"));
        assert!(is_pure_katakana("カー"));
        assert!(is_pure_katakana("アイ・エス"));
        assert!(!is_pure_katakana("ア"));
        assert!(!is_pure_katakana("ーー"));
        assert!(!is_pure_katakana("カタカナ語"));
        assert!(!is_pure_katakana("バズる"));
        assert!(!is_pure_katakana("abc"));

        assert!((piecewise_level(0.0, VOCAB_KNOTS) - 0.0).abs() < 1e-9);
        assert!((piecewise_level(800.0, VOCAB_KNOTS) - 1.0).abs() < 1e-9);
        assert!((piecewise_level(25_000.0, VOCAB_KNOTS) - 6.0).abs() < 1e-9);
        assert!((piecewise_level(99_999.0, VOCAB_KNOTS) - 6.0).abs() < 1e-9);
        assert!((piecewise_inverse(3.0, VOCAB_KNOTS) - 4500.0).abs() < 1e-6);
    }

    #[test]
    fn test_katakana_cheeser_blocked_in_n5() {
        let mut known = build_balanced_vocab(200, 120);
        let katas = build_katakana_words(1_500);
        // Even if every katakana word were top-2500 common in JPDB, the 8% cap must hold!
        let mut ranked_owned: Vec<(String, u32)> = Vec::new();
        for (i, w) in known.iter().enumerate() {
            ranked_owned.push((w.clone(), (i as u32) + 1));
        }
        for (i, kw) in katas.iter().enumerate() {
            known.insert(kw.clone());
            ranked_owned.push((kw.clone(), (i as u32) + 1));
        }
        let refs: Vec<(&str, u32)> = ranked_owned.iter().map(|(s, r)| (s.as_str(), *r)).collect();
        let freq = temp_freq_store(&refs);

        let r = compute_rank_json(&known, Some(&freq), 0, 0, DEFAULT_GRAMMAR_TOTAL);
        assert_eq!(r["known_count"].as_u64(), Some(1_700));
        assert_eq!(r["katakana_count"].as_u64(), Some(1_500));
        assert_eq!(r["native_count"].as_u64(), Some(200));
        // Katakana cap keeps effective_vocab well inside N5 despite 1,700 raw known words!
        assert_eq!(
            r["tier"].as_u64(),
            Some(1),
            "Katakana cheeser must remain N5 (tier 1), got: {}",
            r
        );
        assert_eq!(r["jp"].as_str(), Some("N5"));
        assert!(
            r["effective_vocab"].as_u64().unwrap() < 300,
            "effective_vocab should be tightly capped near native_mass * 1.08, got {}",
            r["effective_vocab"]
        );
    }

    #[test]
    fn test_zero_kanji_bottleneck_caps_rank() {
        // 3,500 kana-only native words + only 20 distinct kanji cannot reach N2 (or even N3)!
        let mut known: BTreeSet<String> = build_kana_native_words(3_480).into_iter().collect();
        for i in 0..20 {
            let k = synthetic_kanji(i);
            known.insert(format!("{}あ", k));
        }
        assert_eq!(known.len(), 3_500);
        let ranked_owned: Vec<(String, u32)> = known
            .iter()
            .enumerate()
            .map(|(i, w)| (w.clone(), (i as u32) + 1))
            .collect();
        let refs: Vec<(&str, u32)> = ranked_owned.iter().map(|(s, r)| (s.as_str(), *r)).collect();
        let freq = temp_freq_store(&refs);

        // Even with strong grammar (400 settled), soft bottleneck cap `l_core + 0.75` must hold!
        let r = compute_rank_json(&known, Some(&freq), 400, 0, DEFAULT_GRAMMAR_TOTAL);
        assert_eq!(r["kanji_raw"].as_u64(), Some(20));
        assert!(
            r["pillars"]["vocab"]["level"].as_f64().unwrap() >= 2.5,
            "vocab pillar should be solid N3+ (>= 2.5), got {}",
            r["pillars"]["vocab"]["level"]
        );
        assert!(
            r["tier"].as_u64().unwrap() < 3,
            "3,500 kana words with 20 kanji must NEVER reach N3 (tier 3) or N2, got: {}",
            r
        );
        assert!(
            r["level_score"].as_f64().unwrap() <= 1.05,
            "soft bottleneck cap (l_core + 0.75) should hold level_score <= 1.05, got {}",
            r["level_score"]
        );
        assert_eq!(r["bottleneck"].as_str(), Some("kanji"));
        assert_eq!(r["bottleneck_label"].as_str(), Some("Kanji"));
    }

    #[test]
    fn test_mid_n3_learner_is_not_almost_n2() {
        // ~2,600 core words + ~900 kanji + low verified grammar must land solidly mid-N3 (NOT N2 or N3 I!)
        let vocab = build_balanced_vocab(2_600, 900);
        let ranked_owned: Vec<(String, u32)> = vocab
            .iter()
            .enumerate()
            .map(|(i, w)| (w.clone(), (i as u32) + 1))
            .collect();
        let refs: Vec<(&str, u32)> = ranked_owned.iter().map(|(s, r)| (s.as_str(), *r)).collect();
        let freq = temp_freq_store(&refs);
        let r = compute_rank_json(&vocab, Some(&freq), 10, 25, DEFAULT_GRAMMAR_TOTAL);
        assert_eq!(r["tier"].as_u64(), Some(3), "Expected N3, got: {}", r);
        assert!(
            r["level_score"].as_f64().unwrap() < 2.65,
            "2,600 core words must NOT look 'almost N2' (>= 2.67), got {}",
            r["level_score"]
        );
    }

    #[test]
    fn test_monotonic_jlpt_ladder_n5_to_perapera() {
        // Build a large synthetic frequency table for up to 28,000 balanced words
        let max_vocab = build_balanced_vocab(28_000, 2_700);
        let ordered: Vec<String> = max_vocab.into_iter().collect();
        let ranked_refs: Vec<(&str, u32)> = ordered
            .iter()
            .enumerate()
            .map(|(i, w)| (w.as_str(), (i as u32) + 1))
            .collect();
        let freq = temp_freq_store(&ranked_refs);

        // Stages calibrated to honest JLPT / Joyo / Nation milestones: N5 -> N4 -> N3 -> N2 -> N1 -> ぺらぺら
        let stages: &[(usize, usize, usize, u64, &str)] = &[
            (250, 50, 20, 1, "N5"),
            (1_250, 240, 130, 2, "N4"),
            (2_900, 620, 260, 3, "N3"),
            (6_200, 1_200, 420, 4, "N2"),
            (11_500, 1_900, 590, 5, "N1"),
            (22_000, 2_600, 720, 6, "ぺらぺら"),
        ];

        let mut prev_score = -1.0f64;
        let mut prev_cov = -1.0f64;
        for &(w_n, k_n, g_settled, exp_tier, exp_jp) in stages {
            let vocab = build_balanced_vocab(w_n, k_n);
            let r = compute_rank_json(&vocab, Some(&freq), g_settled, 0, DEFAULT_GRAMMAR_TOTAL);
            let score = r["level_score"].as_f64().unwrap();
            let cov = r["coverage_pct"].as_f64().unwrap();
            assert!(
                score > prev_score,
                "level_score must strictly increase across stages: {} vs {} ({})",
                score,
                prev_score,
                r
            );
            assert!(
                cov >= prev_cov && (0.0..=99.5).contains(&cov),
                "coverage_pct must monotonically increase within 0..=99.5: {} vs {}",
                cov,
                prev_cov
            );
            assert_eq!(
                r["tier"].as_u64(),
                Some(exp_tier),
                "stage ({}w, {}k, {}g) expected tier {} ({}), got {}",
                w_n,
                k_n,
                g_settled,
                exp_tier,
                exp_jp,
                r
            );
            assert_eq!(r["jp"].as_str(), Some(exp_jp));
            prev_score = score;
            prev_cov = cov;
        }
    }

    #[test]
    fn test_grammar_mastery_lifts_rank_and_clears_bottleneck() {
        let vocab = build_balanced_vocab(4_500, 900);
        let ranked_owned: Vec<(String, u32)> = vocab
            .iter()
            .enumerate()
            .map(|(i, w)| (w.clone(), (i as u32) + 1))
            .collect();
        let refs: Vec<(&str, u32)> = ranked_owned.iter().map(|(s, r)| (s.as_str(), *r)).collect();
        let freq = temp_freq_store(&refs);

        let before = compute_rank_json(&vocab, Some(&freq), 0, 0, DEFAULT_GRAMMAR_TOTAL);
        assert_eq!(before["pillars"]["grammar"]["inferred"].as_bool(), Some(true));
        assert_eq!(before["bottleneck"].as_str(), Some("grammar"));

        let after = compute_rank_json(&vocab, Some(&freq), 600, 40, DEFAULT_GRAMMAR_TOTAL);
        assert_eq!(after["pillars"]["grammar"]["inferred"].as_bool(), Some(false));
        assert!(
            after["level_score"].as_f64().unwrap() > before["level_score"].as_f64().unwrap() + 0.25,
            "Settling grammar mastery must noticeably lift composite level_score: before={}, after={}",
            before["level_score"],
            after["level_score"]
        );
        assert_ne!(
            after["bottleneck"].as_str(),
            Some("grammar"),
            "High grammar mastery must clear the grammar bottleneck, got: {}",
            after
        );
    }

    #[test]
    fn test_json_schema_backward_compat() {
        let vocab = build_balanced_vocab(1_200, 300);
        let r = compute_rank_json(&vocab, None, 80, 20, DEFAULT_GRAMMAR_TOTAL);

        // Legacy v1 fields (must remain intact with exact types)
        for key in [
            "tier",
            "jp",
            "en",
            "sub",
            "full_title",
            "subtitle",
            "color",
            "known_count",
            "cur_floor",
            "next_at",
            "next_label",
            "to_next",
            "pct",
        ] {
            assert!(r.get(key).is_some(), "Missing legacy rank key: {}", key);
        }

        // New v2 top-level fields
        for key in [
            "effective_vocab",
            "native_count",
            "katakana_count",
            "katakana_pct",
            "kanji_raw",
            "kanji_effective",
            "grammar_settled",
            "grammar_reading",
            "grammar_total",
            "coverage_pct",
            "level_score",
            "to_next_pct",
            "bottleneck",
            "bottleneck_label",
            "pillars",
        ] {
            assert!(r.get(key).is_some(), "Missing v2 rank key: {}", key);
        }

        let pct = r["pct"].as_u64().unwrap();
        let to_next_pct = r["to_next_pct"].as_u64().unwrap();
        assert_eq!(pct + to_next_pct, 100);
        assert!(pct <= 99, "Non-summit pct must not show 100 before crossing sub-tier");

        // Pillars sub-objects
        for key in ["level", "rank", "pct", "value", "raw", "katakana", "coverage_pct"] {
            assert!(r["pillars"]["vocab"].get(key).is_some(), "Missing pillars.vocab.{}", key);
        }
        for key in ["level", "rank", "pct", "value", "raw"] {
            assert!(r["pillars"]["kanji"].get(key).is_some(), "Missing pillars.kanji.{}", key);
        }
        for key in ["level", "raw_level", "rank", "pct", "settled", "reading", "total", "inferred"] {
            assert!(r["pillars"]["grammar"].get(key).is_some(), "Missing pillars.grammar.{}", key);
        }

        // Duplicate kanji within a single word ("日々") must only count as 1 distinct known word (0.55)
        let mut dup = BTreeSet::new();
        dup.insert("日々".to_string());
        let r_dup = compute_rank_json(&dup, None, 0, 0, DEFAULT_GRAMMAR_TOTAL);
        assert_eq!(r_dup["kanji_raw"].as_u64(), Some(1));
        assert_eq!(r_dup["kanji_effective"].as_u64(), Some(1)); // 0.55 rounds to 1
        assert!(
            (r_dup["pillars"]["kanji"]["level"].as_f64().unwrap() - round2(0.55 / 100.0)).abs() < 1e-6,
            "Single repeated-kanji word '日々' must yield kanji_effective=0.55, got level={}",
            r_dup["pillars"]["kanji"]["level"]
        );
    }

    #[test]
    fn test_cached_rank_invalidates_on_grammar_and_historical_scales() {
        use std::sync::atomic::{AtomicU64, Ordering};
        static SEQ: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "sango_rank_cache_{}_{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = std::fs::create_dir_all(root.join("profile"));

        let vocab = build_balanced_vocab(2_000, 500);
        let r0 = compute_rank_cached(&root, "tester", 1, &vocab, None);
        assert_eq!(r0["grammar_settled"].as_u64(), Some(0));

        // Write grammar progress file with 300 settled entries -> cache must immediately reflect it!
        let mut prog = crate::grammar::GrammarProgress::default();
        for i in 0..300 {
            prog.states.insert(format!("g_{}", i), "settled".to_string());
        }
        crate::grammar::save_progress_atomic(&root, "tester", &prog).unwrap();
        let r1 = compute_rank_cached(&root, "tester", 1, &vocab, None);
        assert_eq!(r1["grammar_settled"].as_u64(), Some(300));
        assert!(
            r1["level_score"].as_f64().unwrap() > r0["level_score"].as_f64().unwrap(),
            "Grammar progress write must invalidate cache and lift rank: {} vs {}",
            r1["level_score"],
            r0["level_score"]
        );

        // Historical proportional scaling (half as many known words -> lower rank & known_count preserved)
        let hist = compute_rank_scaled_historical(&root, "tester", 1, &vocab, 1_000, None);
        assert_eq!(hist["known_count"].as_u64(), Some(1_000));
        assert!(
            hist["level_score"].as_f64().unwrap() < r1["level_score"].as_f64().unwrap(),
            "Historical 50% snapshot must score lower than live: {} vs {}",
            hist["level_score"],
            r1["level_score"]
        );

        let _ = std::fs::remove_dir_all(&root);
    }
}
