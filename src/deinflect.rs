//! Complete Yomitan-faithful Japanese deinflection & lookup engine.
//!
//! Directly ports upstream `yomidevs/yomitan`:
//!   - `ext/js/language/language-transformer.js` (exact condition-bitmask BFS transformer + cycle detection)
//!   - `ext/js/language/ja/japanese-transforms.js` (all 22 conditions, 57 transforms, 928 rules in `yomitan_rules.rs`)
//!   - `ext/js/language/translator.js` (longest-match prefix scan + Yomitan comparator + JPDB/BCCWJ frequency ranking)
//!
//! Used as the SINGLE source of truth by BOTH `/api/dict` (interactive popup) AND `morph.rs`
//! (subtitle tokenization lemma unification) so Parser and Dictionary NEVER disagree!

use std::collections::{HashMap, HashSet};

use crate::dict::{DictEntry, FreqStore, LocalJmDict};
use crate::yomitan_rules::*;

#[derive(Debug, Clone)]
pub struct DeinflectCandidate {
    pub term: String,
    pub conditions: u32,
    pub reasons: Vec<&'static str>,
    /// True when the deinflection applied `continuative` to produce a bare Ichidan stem (`読め -> 読める`).
    /// Used to reject morphosyntactically illegal bound Ichidan stems at clause/quotative boundaries (`読めって`, `読めよ`).
    pub used_bound_v1_continuative: bool,
    /// Number of text-preprocessing steps (0 = exact script, 1 = katakana->hiragana or elongation strip).
    pub proc_steps: u8,
}

/// Raw dictionary hit returned by `LocalJmDict::lookup_yomitan_term` for Yomitan's exact comparator.
#[derive(Debug, Clone)]
pub struct YomitanTermHit {
    pub entry: DictEntry,
    pub is_common: bool,
    pub is_rare_form: bool,
    pub exact_primary: bool,
    pub is_archaic_only: bool,
    pub is_expression: bool,
    pub reading_match: bool,
    pub pos_bonus: i32,
    pub freq_rank: u32,
}

#[inline]
fn conditions_match(current: u32, next_in: u32) -> bool {
    current == 0 || (current & next_in) != 0
}

fn katakana_to_hiragana_local(s: &str) -> String {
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

fn strip_prolonged_marks(s: &str) -> Option<String> {
    if !s.contains('ー') && !s.contains('〜') && !s.contains('～') {
        return None;
    }
    let out: String = s.chars().filter(|&c| !matches!(c, 'ー' | '〜' | '～')).collect();
    if out.chars().count() >= 2 && out != s {
        Some(out)
    } else {
        None
    }
}

/// Exact Rust port of Yomitan's `LanguageTransformer.transform(sourceText)` over all 57 transforms
/// and 928 rules from `japanese-transforms.js`, plus Yomitan-style text preprocessors (katakana->hiragana
/// and elongation stripping) and JMdict `vs` (`する` -> noun) / modern `-じる` bridges.
pub fn deinflect(source: &str) -> Vec<DeinflectCandidate> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    // Build Yomitan text-preprocessor variants: (text, proc_steps)
    let mut variants: Vec<(String, u8)> = Vec::with_capacity(5);
    variants.push((trimmed.to_string(), 0));
    let hira = katakana_to_hiragana_local(trimmed);
    if hira != trimmed {
        variants.push((hira.clone(), 1));
    }
    // Colloquial small-vowel trailing normalization (`うるせぇ -> うるせえ`, `すげぇ -> すげえ`, `わかんねぇ -> わかんねえ`)
    if hira.ends_with('ぇ') {
        let mut big_e = hira.strip_suffix('ぇ').unwrap_or(&hira).to_string();
        big_e.push('え');
        if !variants.iter().any(|(v, _)| v == &big_e) {
            variants.push((big_e, 1));
        }
    }
    // Colloquial `-んない`/`-んなかった`/`-んねえ`/`-んねぇ` -> `-らない`/`-らなかった` (`たまんない -> たまらない`, `つまんない -> つまらない`)
    for (col_sfx, std_sfx) in [
        ("んない", "らない"),
        ("んなかった", "らなかった"),
        ("んなきゃ", "らなきゃ"),
        ("んなく", "らなく"),
        ("んねえ", "らない"),
        ("んねぇ", "らない"),
        ("んね", "らない"),
    ] {
        if let Some(stem) = hira.strip_suffix(col_sfx) {
            if stem.chars().count() >= 2 {
                let expanded = format!("{}{}", stem, std_sfx);
                if !variants.iter().any(|(v, _)| v == &expanded) {
                    variants.push((expanded, 1));
                }
            }
        }
    }
    if let Some(stripped) = strip_prolonged_marks(trimmed) {
        if !variants.iter().any(|(v, _)| v == &stripped) {
            variants.push((stripped.clone(), 1));
        }
        let sh = katakana_to_hiragana_local(&stripped);
        if !variants.iter().any(|(v, _)| v == &sh) {
            variants.push((sh, 2));
        }
    }

    let mut all_results: Vec<DeinflectCandidate> = Vec::with_capacity(32);
    let mut best_seen: HashMap<(String, u32), usize> = HashMap::new();

    for (var_text, proc_steps) in variants {
        let mut queue: Vec<DeinflectCandidate> = Vec::with_capacity(24);
        let mut visited: HashSet<(String, u32)> = HashSet::new();

        visited.insert((var_text.clone(), 0));
        queue.push(DeinflectCandidate {
            term: var_text.clone(),
            conditions: 0,
            reasons: Vec::new(),
            used_bound_v1_continuative: false,
            proc_steps,
        });

        struct RuleBuckets {
            by_last_char: std::collections::HashMap<char, Vec<(&'static str, &'static str, &'static YomitanRule)>>,
            empty_suffix: Vec<(&'static str, &'static str, &'static YomitanRule)>,
        }
        static RULE_BUCKETS: std::sync::OnceLock<RuleBuckets> = std::sync::OnceLock::new();
        let buckets = RULE_BUCKETS.get_or_init(|| {
            let mut by_last_char: std::collections::HashMap<char, Vec<(&'static str, &'static str, &'static YomitanRule)>> =
                std::collections::HashMap::new();
            let mut empty_suffix = Vec::new();
            for xform in YOMITAN_TRANSFORMS {
                for rule in xform.rules {
                    if let Some(lc) = rule.inflected.chars().next_back() {
                        by_last_char.entry(lc).or_default().push((xform.id, xform.name, rule));
                    } else {
                        empty_suffix.push((xform.id, xform.name, rule));
                    }
                }
            }
            RuleBuckets {
                by_last_char,
                empty_suffix,
            }
        });

        let mut qi = 0;
        while qi < queue.len() && queue.len() < 160 {
            let cur_term = queue[qi].term.clone();
            let cur_cond = queue[qi].conditions;
            let cur_reasons = queue[qi].reasons.clone();
            let cur_bound = queue[qi].used_bound_v1_continuative;
            qi += 1;

            if cur_reasons.len() >= 6 {
                continue;
            }

            let last_ch = cur_term.chars().next_back();
            let bucket_slice: &[(&'static str, &'static str, &'static YomitanRule)] = last_ch
                .and_then(|c| buckets.by_last_char.get(&c))
                .map(|v| v.as_slice())
                .unwrap_or(&[]);

            for &(xform_id, xform_name, rule) in bucket_slice.iter().chain(buckets.empty_suffix.iter()) {
                if !conditions_match(cur_cond, rule.cond_in) {
                    continue;
                }
                let next_term = match rule.kind {
                    RuleKind::Suffix => {
                        if !cur_term.ends_with(rule.inflected) {
                            continue;
                        }
                        let prefix_len = cur_term.len() - rule.inflected.len();
                        if prefix_len == 0 && rule.deinflected.is_empty() {
                            continue;
                        }
                        let mut nt = String::with_capacity(prefix_len + rule.deinflected.len());
                        nt.push_str(&cur_term[..prefix_len]);
                        nt.push_str(rule.deinflected);
                        nt
                    }
                    RuleKind::WholeWord => {
                        if cur_term != rule.inflected {
                            continue;
                        }
                        rule.deinflected.to_string()
                    }
                };

                if next_term.is_empty() {
                    continue;
                }
                if !visited.insert((next_term.clone(), rule.cond_out)) {
                    continue;
                }

                let mut next_reasons = cur_reasons.clone();
                if next_reasons.last().copied() != Some(xform_name) {
                    next_reasons.push(xform_name);
                }
                let next_bound = cur_bound
                    || (cur_cond == 0
                        && xform_id == "continuative"
                        && (rule.cond_out & COND_V1) != 0);

                queue.push(DeinflectCandidate {
                    term: next_term,
                    conditions: rule.cond_out,
                    reasons: next_reasons,
                    used_bound_v1_continuative: next_bound,
                    proc_steps,
                });
            }

            // JMdict `vs` bridge: `説明する` (COND_VS) -> `説明` (COND_VS),
            // matching how JMdict indexes suru-nouns without trailing `する`!
            if (cur_cond & COND_VS) != 0 {
                if let Some(stem) = cur_term.strip_suffix("する").or_else(|| cur_term.strip_suffix("為る")) {
                    if !stem.is_empty() && visited.insert((stem.to_string(), COND_VS)) {
                        queue.push(DeinflectCandidate {
                            term: stem.to_string(),
                            conditions: COND_VS,
                            reasons: cur_reasons.clone(),
                            used_bound_v1_continuative: cur_bound,
                            proc_steps,
                        });
                    }
                }
            }

            // Modern `-じる` bridge for classical `-ずる` (`COND_VZ`):
            // e.g. `感じた` -> `感ずる` (`COND_VZ`) -> `感じる` (`COND_V1`) when source has no `ず`/`ぜ`
            if (cur_cond & COND_VZ) != 0 && !var_text.contains('ず') && !var_text.contains('ぜ') {
                if let Some(stem) = cur_term.strip_suffix("ずる") {
                    if !stem.is_empty() {
                        let jiru = format!("{}じる", stem);
                        if visited.insert((jiru.clone(), COND_V1)) {
                            queue.push(DeinflectCandidate {
                                term: jiru,
                                conditions: COND_V1,
                                reasons: cur_reasons.clone(),
                                used_bound_v1_continuative: cur_bound,
                                proc_steps,
                            });
                        }
                    }
                }
            }
        }

        for cand in queue {
            // Keep only dictionary-compatible states (0 = uninflected exact term, or intersects COND_DICT_ANY)
            if cand.conditions != 0 && (cand.conditions & COND_DICT_ANY) == 0 {
                continue;
            }
            let key = (cand.term.clone(), cand.conditions);
            if let Some(&idx) = best_seen.get(&key) {
                let prev = &all_results[idx];
                let better = (cand.proc_steps, cand.reasons.len(), cand.used_bound_v1_continuative)
                    < (prev.proc_steps, prev.reasons.len(), prev.used_bound_v1_continuative);
                if better {
                    all_results[idx] = cand;
                }
            } else {
                best_seen.insert(key, all_results.len());
                all_results.push(cand);
            }
        }
    }

    all_results
}

fn starts_with_clause_or_quotative_boundary(after: &str) -> bool {
    let t = after.trim_start();
    if t.is_empty() {
        return true;
    }
    // Never confuse a following verb auxiliary (`なさい`, `ながら`, `ない`, `た`, `て`...) with a clause-final particle (`な` / `と`)!
    if starts_with_verb_auxiliary(t) {
        return false;
    }
    const PREFIXES: &[&str] = &[
        "って", "と", "なんて", "とか", "よ", "ぞ", "ぜ", "な", "ね", "わ", "さ", "か",
        "！", "!", "？", "?", "。", "、", "…", "」", "』", "）", ")", "　",
    ];
    PREFIXES.iter().any(|p| t.starts_with(p))
}

fn starts_with_verb_auxiliary(after: &str) -> bool {
    let t = after.trim_start();
    if t.is_empty() {
        return false;
    }
    const AUX: &[&str] = &[
        "ない", "なかっ", "なく", "ず", "ぬ", "ん", "ねえ", "ねぇ",
        "なさい", "なされ", "なさら", "たまえ", "やがる", "やがっ", "やがれ",
        "て", "で", "た", "だ", "ます", "まし", "ませ", "ば",
        "そう", "すぎ", "過ぎ", "たい", "たく", "ちゃう", "じゃう", "ちまう",
        "とく", "どく", "よう", "られ", "させ", "れる", "せる", "やす", "にく", "ながら",
        "かね", "かけ", "だす", "出す", "はじめる", "始める", "おわる", "終わる",
        "つづける", "続ける", "あう", "合う", "なおす", "直す", "こむ", "込む",
        "きる", "切る", "ぬく", "抜く", "かた", "方",
    ];
    AUX.iter().any(|p| t.starts_with(p))
}

/// Ranked candidate record mirroring Yomitan's `Translator._sortTermDictionaryEntries`.
#[derive(Debug, Clone)]
struct RankedCandidate {
    entry: DictEntry,
    /// True if NOT a rare/obscure secondary kanji/kana form and NOT archaic-only
    clean_form: bool,
    /// Whether this hit matched the primary clicked token (`span_len == surf_char_len`) or a suru-verb wrapping it
    exact_token_match: bool,
    /// Length of matched source text in chars (Yomitan's `maxOriginalTextLength`)
    orig_len: usize,
    /// True if reading matches Sudachi's contextual reading
    reading_match: bool,
    /// True if NOT an expression-only left-anchored discovery (expressions appear right beside primary word)
    is_primary_slot: bool,
    /// True if imperative at clause boundary (boosted over bound Ichidan stem)
    imperative_at_boundary: bool,
    /// Text processing steps (0 = exact script, 1 = katakana->hiragana)
    proc_steps: u8,
    /// Inflection chain length (0 = exact dict form)
    infl_steps: usize,
    /// Exact primary kanji/kana match
    exact_primary: bool,
    /// Common JMdict word
    is_common: bool,
    /// JPDB/BCCWJ frequency rank (lower = more common)
    freq_rank: u32,
    /// Contextual POS hint bonus
    pos_bonus: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct SortKey {
    clean_form: u8,
    is_primary_slot: u8,
    imperative_at_boundary: u8,
    exact_token_match: u8,
    orig_len: usize,
    pos_ok: u8,
    reading_match: u8,
    inv_proc: u8,
    inv_infl: u8,
    exact_primary: u8,
    is_common: u8,
    inv_freq: i32,
    pos_bonus: i32,
}

impl RankedCandidate {
    /// Yomitan-faithful total ordering (higher = better; sort descending via `b.sort_key().cmp(&a.sort_key())`).
    fn sort_key(&self) -> SortKey {
        SortKey {
            clean_form: self.clean_form as u8,             // 1. Never let obscure rare/archaic ateji beat real words
            is_primary_slot: self.is_primary_slot as u8,   // 2. Primary clicked word first, left-anchored idioms right next to it
            imperative_at_boundary: self.imperative_at_boundary as u8, // 3. Finite Godan imperative (`読め->読む`) beats bound Ichidan stem at boundary (verb-only!)
            exact_token_match: self.exact_token_match as u8, // 4. Clicked token / exact suru-verb match over partial fragment
            orig_len: self.orig_len,                       // 5. Yomitan longest-match (`maxOriginalTextLength`)
            pos_ok: if self.pos_bonus > 0 { 1 } else { 0 },// 6. Contextual POS match (`よく[副詞]->良く`, `ねえ[形容詞]->無い`, `助けて[動詞]->助ける`)
            reading_match: self.reading_match as u8,       // 7. Yomitan `matchPrimaryReading` (stem-aware for inflections!)
            inv_proc: 4u8.saturating_sub(self.proc_steps), // 8. Yomitan shortest text-processing chain
            inv_infl: 10u8.saturating_sub(self.infl_steps.min(10) as u8), // 9. Yomitan shortest inflection chain
            exact_primary: self.exact_primary as u8,       // 10. Yomitan `sourceTermExactMatchCount`
            is_common: self.is_common as u8,               // 11. JMdict commonality
            inv_freq: -(self.freq_rank.min(1_000_000) as i32), // 12. Yomitan `frequencyOrder` (JPDB / BCCWJ!)
            pos_bonus: self.pos_bonus,                     // 13. POS tie-breaker
        }
    }
}

fn is_katakana_word_char(c: char) -> bool {
    ('\u{30A0}'..='\u{30FF}').contains(&c) || c == 'ー'
}

/// Primary Yomitan-faithful lookup engine used by `/api/dict`!
/// Scans raw text from the clicked token forward (`surface + after`, longest match first) through
/// all 57 upstream Yomitan Japanese transforms + 928 rules, plus left-anchored expression discovery
/// (`空気を読む`, `ことになる`), ranked by Yomitan's exact comparator.
pub fn yomitan_lookup(
    before: &str,
    surface: &str,
    after: &str,
    reading_hint: &str,
    pos_hint: &str,
    dict: &LocalJmDict,
    freq: Option<&FreqStore>,
) -> Vec<DictEntry> {
    yomitan_lookup_with_len(before, surface, after, reading_hint, pos_hint, dict, freq).0
}

/// Same as `yomitan_lookup`, also returning the exact matched surface character length (`orig_len`)
/// of the #1 ranked candidate so `/api/dict` can tell whether a `char_off` cursor position falls
/// inside or past the char-0 match.
pub fn yomitan_lookup_with_len(
    before: &str,
    surface: &str,
    after: &str,
    reading_hint: &str,
    pos_hint: &str,
    dict: &LocalJmDict,
    freq: Option<&FreqStore>,
) -> (Vec<DictEntry>, usize) {
    let surf = surface.trim();
    if surf.is_empty() {
        return (Vec::new(), 0);
    }

    // Build contiguous forward scan window starting at clicked surface (up to 16 chars, stop at hard sentence punctuation)
    let mut right_chars: Vec<char> = Vec::with_capacity(18);
    for ch in surf.chars() {
        right_chars.push(ch);
    }
    for ch in after.chars() {
        if matches!(ch, '。' | '！' | '？' | '!' | '?' | '」' | '』' | '\n' | '\r') {
            break;
        }
        if right_chars.len() >= 16 {
            break;
        }
        right_chars.push(ch);
    }
    let surf_char_len = surf.chars().count();

    let mut best_map: HashMap<(String, String), RankedCandidate> = HashMap::new();
    let mut consider = |rc: RankedCandidate| {
        let key = (rc.entry.word.clone(), rc.entry.reading.clone());
        match best_map.get(&key) {
            Some(old) if old.sort_key() >= rc.sort_key() => {}
            _ => {
                best_map.insert(key, rc);
            }
        }
    };

    // 1. Forward prefix scan starting at `surface` (longest down to 1 char — identical to Yomitan hover!)
    let max_len = right_chars.len().min(16);
    let mut exact_surface_hit = false;

    for len in (1..=max_len).rev() {
        // Only try shorter sub-prefixes (`len < surf_char_len`) as fallback if exact `len == surf_char_len` found 0 clean hits
        if len < surf_char_len && (exact_surface_hit || len < 2) {
            continue;
        }
        // Pure-katakana OOV truncation shield: NEVER chop mid-word through a single katakana loanword/name
        // (e.g. `アメディサイエンティスト` -> `アメ`, `スペルド` -> `スペル`, `フレクト` -> `触れ`, `ルーディ` -> `ルー`)
        // unless the remaining katakana tail itself is a valid JMdict word (`トリガー` + `ボム`)!
        if len < surf_char_len
            && is_katakana_word_char(right_chars[len - 1])
            && is_katakana_word_char(right_chars[len])
        {
            let tail: String = right_chars[len..surf_char_len].iter().collect();
            if tail.chars().count() < 2 || !dict.is_common_word(&tail) {
                continue;
            }
        }
        let span: String = right_chars[..len].iter().collect();
        let span_trim = span.trim();
        if span_trim.is_empty() {
            continue;
        }
        let after_span: String = right_chars[len..].iter().collect();
        let after_full = if after_span.is_empty() { after } else { after_span.as_str() };
        let at_clause_boundary = starts_with_clause_or_quotative_boundary(after_full);
        let before_verb_aux = starts_with_verb_auxiliary(after_full);
        let is_longer_span = len > surf_char_len;
        let is_exact_span = len == surf_char_len;

        let cands = deinflect(span_trim);
        for cand in cands {
            // Reject morphosyntactically illegal bare Ichidan bound stem (`読め -> 読める`) at clause/quotative boundary!
            if cand.used_bound_v1_continuative && at_clause_boundary && !before_verb_aux {
                continue;
            }
            let r_hint = if is_exact_span { reading_hint } else { "" };
            let p_hint = if is_exact_span { pos_hint } else { "" };
            let hits = dict.lookup_yomitan_term(&cand.term, cand.conditions, r_hint, p_hint, freq);

            for hit in hits {
                // On longer forward spans (`len > surf_char_len`), NEVER surface obscure `common=false`
                // non-expression coincidences (e.g. `説明し` -> `説き明かし` when hovering `説明` in `説明した`!)
                if is_longer_span && !hit.is_expression && (!hit.is_common || hit.is_rare_form || hit.is_archaic_only) {
                    continue;
                }
                // For pure-kana non-expression longer spans without kanji, skip noise unless common & close
                let entry_has_kanji = hit.entry.word.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c));
                if is_longer_span && !hit.is_expression && !entry_has_kanji && len > surf_char_len + 3 {
                    continue;
                }

                let mut entry = hit.entry;
                let is_suru_self_wrap = is_longer_span
                    && (cand.conditions & COND_VS) != 0
                    && (entry.word == surf || entry.reading == surf);

                if hit.is_expression && is_longer_span {
                    entry.is_expression = true;
                    if entry.matched_phrase.is_none() {
                        entry.matched_phrase = Some(span_trim.to_string());
                    }
                }
                if !cand.reasons.is_empty() && entry.inflection.is_empty() {
                    entry.inflection = cand.reasons.iter().map(|r| r.to_string()).collect();
                }

                let clean_form = !hit.is_rare_form && !hit.is_archaic_only;
                if is_exact_span && clean_form {
                    exact_surface_hit = true;
                }

                // Treat suru-verb wrap (`説明した` -> `説明`) and exact surface (`説明` -> `説明`) as primary slot;
                // put genuine multi-word expressions (`空気を読む` when hovering `空気`) cleanly right beside it!
                let func_token_phrase_promo = is_longer_span
                    && cand.reasons.is_empty()
                    && !hit.is_expression
                    && hit.is_common
                    && clean_form
                    && matches!(pos_hint, "代名詞" | "助詞" | "助動詞" | "副詞" | "接続詞" | "接頭詞");
                let is_primary_slot = is_exact_span
                    || is_suru_self_wrap
                    || func_token_phrase_promo
                    || !exact_surface_hit;
                let exact_token_match = is_exact_span || is_suru_self_wrap || func_token_phrase_promo;
                // Only boost imperative at boundary when token is explicitly tagged 動詞 OR has no exact uninflected
                // dictionary entry (`読め` -> `読む`), NEVER letting a speculative imperative (`湧く`/`舞う`) hijack
                // an exact noun (`わけ` -> `訳`, `まえ` -> `前`)!
                let imperative_at_boundary = is_exact_span
                    && at_clause_boundary
                    && (pos_hint == "動詞" || (pos_hint.is_empty() && !exact_surface_hit))
                    && cand.reasons.iter().any(|r| *r == "imperative");

                consider(RankedCandidate {
                    entry,
                    clean_form,
                    exact_token_match,
                    orig_len: if is_suru_self_wrap { surf_char_len } else { len },
                    reading_match: hit.reading_match,
                    is_primary_slot,
                    imperative_at_boundary,
                    proc_steps: cand.proc_steps,
                    infl_steps: cand.reasons.len(),
                    exact_primary: hit.exact_primary,
                    is_common: hit.is_common,
                    freq_rank: hit.freq_rank,
                    pos_bonus: hit.pos_bonus,
                });
            }
        }
    }

    // 2. Left-anchored Idiom / Expression Discovery (`before_suffix + surface`)
    //    So clicking `読め` inside `空気を読めって言った` ALSO discovers `空気を読む`,
    //    and clicking `なっている` inside `事になっている` discovers `ことになる`!
    let before_clean: String = before
        .chars()
        .rev()
        .take_while(|c| !matches!(c, '。' | '！' | '？' | '!' | '?' | '「' | '『' | '、' | '\n' | '\r'))
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    let b_chars: Vec<char> = before_clean.trim_end().chars().collect();
    let max_left = b_chars.len().min(6);
    for l_take in 1..=max_left {
        let left_slice: String = b_chars[b_chars.len() - l_take..].iter().collect();
        let left_trim = left_slice.trim_start();
        if left_trim.is_empty() {
            continue;
        }
        let combined = format!("{}{}", left_trim, surf);
        let comb_len = combined.chars().count();
        if comb_len < 3 || comb_len > 14 {
            continue;
        }
        for cand in deinflect(&combined) {
            if cand.used_bound_v1_continuative {
                continue;
            }
            // Allow `exp` entries regardless of verb-class condition bitmask on idioms like `空気を読む`
            let hits = dict.lookup_yomitan_term(&cand.term, 0, "", "", freq);
            for mut hit in hits {
                if !hit.is_expression || hit.is_archaic_only || hit.is_rare_form {
                    continue;
                }
                hit.entry.is_expression = true;
                hit.entry.matched_phrase = Some(combined.clone());
                if !cand.reasons.is_empty() && hit.entry.inflection.is_empty() {
                    hit.entry.inflection = cand.reasons.iter().map(|r| r.to_string()).collect();
                }
                consider(RankedCandidate {
                    entry: hit.entry,
                    clean_form: true,
                    exact_token_match: false,
                    orig_len: comb_len,
                    reading_match: false,
                    is_primary_slot: false, // Appears right next to the primary clicked word as an expression pill!
                    imperative_at_boundary: false,
                    proc_steps: cand.proc_steps,
                    infl_steps: cand.reasons.len(),
                    exact_primary: hit.exact_primary,
                    is_common: hit.is_common,
                    freq_rank: hit.freq_rank,
                    pos_bonus: 0,
                });
            }
        }
    }

    let mut ranked: Vec<RankedCandidate> = best_map.into_values().collect();
    ranked.sort_by(|a, b| b.sort_key().cmp(&a.sort_key()).then_with(|| a.entry.word.cmp(&b.entry.word)));
    let top_len = ranked.first().map(|r| r.orig_len).unwrap_or(0);
    (ranked.into_iter().take(6).map(|r| r.entry).collect(), top_len)
}

/// Unified Parser Lemma Resolver — called by `morph.rs` so EVERY content token's `lemma`
/// is resolved through the EXACT SAME Yomitan deinflector & JMdict lookup as `/api/dict`!
/// Returns `Some((canonical_lemma, override_pos))` when Yomitan cleanly identifies a canonical entry
/// for a conjugated verb/adjective or inflected surface (guaranteeing 1-to-1 parser/dictionary agreement).
pub fn resolve_token_with_yomitan(
    surface: &str,
    reading: &str,
    pos: &str,
    after: &str,
    dict: &LocalJmDict,
) -> Option<(String, Option<&'static str>)> {
    let surf = surface.trim();
    if surf.is_empty() || !matches!(pos, "動詞" | "形容詞") {
        return None;
    }
    let at_boundary = starts_with_clause_or_quotative_boundary(after);
    let before_aux = starts_with_verb_auxiliary(after);
    let cands = deinflect(surf);
    let mut best: Option<(RankedCandidate, Option<&'static str>)> = None;

    for cand in cands {
        if cand.used_bound_v1_continuative && at_boundary && !before_aux {
            continue;
        }
        // Allow a direct 0-or-1-step common `adj-i` (e.g. `つまんない`, `つまんなかった`, `たまんない -> たまらない`)
        // to override a multi-step Sudachi verb mis-parse (`詰まる` / `溜まる`), matching Yomitan's shortest-chain comparator!
        let is_uninflected_adj_i = cand.conditions == 0 && cand.reasons.is_empty() && dict.has_adj_i(&cand.term);
        let is_direct_adj_i = is_uninflected_adj_i || ((cand.conditions & COND_ADJ_I) != 0 && cand.reasons.len() <= 1);
        if pos == "動詞" && cand.conditions != 0 && (cand.conditions & COND_V) == 0 && !is_direct_adj_i {
            continue;
        }
        if pos == "形容詞" && cand.conditions != 0 && (cand.conditions & COND_ADJ_I) == 0 {
            continue;
        }
        let eff_pos = if pos == "動詞" && is_direct_adj_i && (is_uninflected_adj_i || (cand.conditions & COND_V) == 0) {
            "形容詞"
        } else {
            pos
        };
        let hits = dict.lookup_yomitan_term(&cand.term, cand.conditions, reading, eff_pos, None);
        for hit in hits {
            if hit.is_archaic_only || hit.is_rare_form {
                continue;
            }
            if hit.pos_bonus < 0 {
                continue;
            }
            // Cross-POS override (`動詞` -> `形容詞`, e.g. `つまんなかった -> つまんない`) requires a common `adj-i`!
            let pos_override = if eff_pos != pos {
                if !hit.is_common {
                    continue;
                }
                Some("形容詞")
            } else {
                None
            };
            let rc = RankedCandidate {
                entry: hit.entry,
                clean_form: true,
                exact_token_match: true,
                orig_len: surf.chars().count(),
                reading_match: hit.reading_match || (is_uninflected_adj_i && hit.is_common),
                is_primary_slot: true,
                imperative_at_boundary: at_boundary && cand.reasons.iter().any(|r| *r == "imperative"),
                // Treat an uninflected common colloquial `adj-i` expansion (`たまんない -> たまらない`)
                // as 0-step so it cleanly beats a 2-step verb deinflection (`溜まる`)!
                proc_steps: if is_uninflected_adj_i && hit.is_common { 0 } else { cand.proc_steps },
                infl_steps: cand.reasons.len(),
                exact_primary: hit.exact_primary,
                is_common: hit.is_common,
                freq_rank: hit.freq_rank,
                pos_bonus: hit.pos_bonus,
            };
            if best.as_ref().map_or(true, |(b, _)| rc.sort_key() > b.sort_key()) {
                best = Some((rc, pos_override));
            }
        }
    }

    best.map(|(b, ov)| (b.entry.word, ov))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn test_yomitan_full_deinflect_chains() {
        let c1 = deinflect("読め");
        assert!(c1.iter().any(|c| c.term == "読む" && c.reasons.contains(&"imperative")));

        let c2 = deinflect("食べさせられなかった");
        assert!(c2.iter().any(|c| c.term == "食べる"), "got {:?}", c2);

        let c3 = deinflect("空気を読め");
        assert!(c3.iter().any(|c| c.term == "空気を読む"), "got {:?}", c3);

        let c4 = deinflect("なっている");
        assert!(c4.iter().any(|c| c.term == "なる"), "got {:?}", c4);

        let c5 = deinflect("話せ");
        assert!(c5.iter().any(|c| c.term == "話す" && c.reasons.contains(&"imperative")));

        // Upstream Yomitan slang/colloquial transforms (`-え`, `n-slang`, `kansai-ben`, `-ちゃう`, `vs`)
        let c6 = deinflect("うるせえ");
        assert!(c6.iter().any(|c| c.term == "うるさい"), "うるせえ -> うるさい: {:?}", c6);

        let c7 = deinflect("わかんない");
        assert!(c7.iter().any(|c| c.term == "わかる"), "わかんない -> わかる: {:?}", c7);

        let c8 = deinflect("説明した");
        assert!(c8.iter().any(|c| c.term == "説明" && (c.conditions & COND_VS) != 0), "説明した -> 説明: {:?}", c8);

        let c9 = deinflect("食べたへん");
        assert!(!c9.is_empty());

        let c10 = deinflect("感じなかった");
        assert!(c10.iter().any(|c| c.term == "感じる"), "感じなかった -> 感じる: {:?}", c10);
    }

    #[test]
    fn test_yomitan_lookup_matches_industry_standard() {
        let p = Path::new("data/jmdict-eng.json");
        if !p.exists() {
            return;
        }
        let dict = LocalJmDict::load_from_file(p).expect("load jmdict");

        // 1. Clicking `読め` in `はっ 空気を読めって言った あんたが？`
        //    -> #1 MUST be `読む` (imperative), NOT `読める`!
        //    -> AND discovers `空気を読む` as an expression candidate!
        let hits = yomitan_lookup("はっ 空気を", "読め", "って言った あんたが？", "よめ", "動詞", &dict, None);
        assert!(!hits.is_empty());
        assert_eq!(
            hits[0].word, "読む",
            "Expected 読む #1, got {:?}",
            hits.iter().map(|e| (&e.word, &e.inflection, e.is_expression)).collect::<Vec<_>>()
        );
        assert!(
            hits.iter().any(|e| e.word == "空気を読む" && e.is_expression),
            "Expected 空気を読む expression candidate, got {:?}",
            hits.iter().map(|e| (&e.word, e.is_expression)).collect::<Vec<_>>()
        );

        // 2. Clicking `空気` in `はっ 空気を読めって言った` discovers BOTH `空気` and `空気を読む`!
        let hits_k = yomitan_lookup("はっ ", "空気", "を読めって言った", "くうき", "名詞", &dict, None);
        assert!(
            hits_k.iter().any(|e| e.word == "空気") && hits_k.iter().any(|e| e.word == "空気を読む"),
            "Expected both 空気 and 空気を読む, got {:?}",
            hits_k.iter().map(|e| &e.word).collect::<Vec<_>>()
        );

        // 3. Clicking `なっている` in `何であんたとこんな事になっているのよ` -> `なる` (NOT `担う`!)
        let hits_n = yomitan_lookup("何であんたとこんな事に", "なっている", "のよ", "なっている", "動詞", &dict, None);
        assert!(
            hits_n.iter().any(|e| e.word == "なる" || e.reading == "なる")
                && !hits_n.iter().any(|e| e.word == "担う"),
            "Expected なる and NOT 担う, got {:?}",
            hits_n.iter().map(|e| &e.word).collect::<Vec<_>>()
        );

        // 4. Clicking `説明` in `今本人が全部説明した訳だが` -> #1 MUST be `説明` (`せつめい`), NEVER `説き明かし`!
        let hits_s = yomitan_lookup("今本人が全部", "説明", "した訳だが", "せつめい", "名詞", &dict, None);
        assert!(!hits_s.is_empty());
        assert_eq!(
            hits_s[0].word, "説明",
            "Expected 説明 #1, got {:?}",
            hits_s.iter().map(|e| (&e.word, &e.reading)).collect::<Vec<_>>()
        );
        assert!(
            !hits_s.iter().any(|e| e.word == "説き明かし"),
            "Must NOT surface obscure 説き明かし for 説明した: {:?}",
            hits_s.iter().map(|e| (&e.word, &e.reading)).collect::<Vec<_>>()
        );

        // 5. Clicking `感じた` -> #1 MUST be `感じる` (modern Ichidan, NOT archaic `感ずる` and NO `感じ` fragment!)
        let hits_f = yomitan_lookup("", "感じた", "とか その後ほっとして涙が", "かんじた", "動詞", &dict, None);
        assert!(!hits_f.is_empty());
        assert_eq!(
            hits_f[0].word, "感じる",
            "Expected 感じる #1, got {:?}",
            hits_f.iter().map(|e| (&e.word, &e.reading, &e.inflection)).collect::<Vec<_>>()
        );
    }
}
