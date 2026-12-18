use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

mod aux_stores;
mod lookup;
mod scoring;
mod search_compound;

pub use aux_stores::{FreqStore, LocalMonoDict, LocalNameDict, PitchStore, enrich_entries, jpdb_rank_band, lookup_series_characters, slang_lookup};
use scoring::*;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DictSense {
    pub pos: Vec<String>,
    pub defs: Vec<String>,
    pub info: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DictForm {
    pub word: String,
    pub reading: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WordFreq {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jpdb: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bccwj: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonoDefToken {
    pub surface: String,
    pub lemma: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub pos: String,
    #[serde(default)]
    pub ignore: bool,
    #[serde(default)]
    pub annotation: bool,
    #[serde(default)]
    pub likely: bool,
    #[serde(default)]
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonoDictGroup {
    pub id: String,
    pub name: String,
    pub full_name: String,
    pub defs: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub def_tokens: Vec<Vec<MonoDefToken>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comp_pct: Option<u8>,
    #[serde(default)]
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DictEntry {
    pub word: String,
    pub reading: String,
    pub is_common: bool,
    pub jlpt: Vec<String>,
    pub senses: Vec<DictSense>,
    pub other_forms: Vec<DictForm>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pitch: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub freq: Option<WordFreq>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mono_defs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mono_source: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mono_groups: Vec<MonoDictGroup>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mono_comp_pct: Option<u8>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mono_unknowns: Vec<String>,
    #[serde(default)]
    pub mono_ready: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matched_phrase: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_note: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inflection: Vec<String>,
    #[serde(default)]
    pub is_expression: bool,
}

/// Full surrounding sentence context passed to contextual dictionary lookups.
#[derive(Debug, Clone, Default)]
pub struct LookupContext<'a> {
    pub surface: &'a str,
    pub lemma: &'a str,
    pub pos: &'a str,
    pub sub_pos: &'a str,
    pub reading: &'a str,
    pub before: &'a str,
    pub after: &'a str,
    pub sentence: &'a str,
    pub ctx: &'a str,
    pub title: &'a str,
}

/// Rich result from the <1ms local contextual dictionary engine.
#[allow(dead_code)]
#[derive(Debug, Clone, Default)]
pub struct LocalLookupOutcome {
    pub entries: Vec<DictEntry>,
    pub matched_phrase: Option<String>,
    pub local_context_hint: Option<String>,
    pub low_confidence: bool,
    pub needs_context_ai: bool,
}

// Compact in-memory JMdict representation (~210k words, < 0.1ms lookups!)
#[derive(Debug, Clone)]
struct CompactSense {
    pos: Vec<String>,
    defs: Vec<String>,
    info: Vec<String>,
    field: Vec<String>,
    uk: bool,
    arch_or_obs: bool,
    col_or_sl: bool,
    dated_or_form: bool,
}

#[derive(Debug, Clone)]
struct CompactWord {
    kanji: Vec<(String, bool, bool)>, // (text, common, rare)
    kana: Vec<(String, bool, bool)>,  // (text, common, rare)
    senses: Vec<CompactSense>,
}

#[derive(Default)]
pub struct LocalJmDict {
    words: Vec<CompactWord>,
    kanji_index: HashMap<String, Vec<u32>>,
    kana_index: HashMap<String, Vec<u32>>,
    /// Sorted `(kanji_or_hira_form, word_id)` for O(log N) prefix search.
    jp_prefix_index: Vec<(String, u32)>,
    /// Inverted index of every CJK kanji character -> deduplicated word IDs containing that kanji anywhere.
    kanji_char_index: HashMap<char, Vec<u32>>,
    /// Interior characters of kanji forms, for sparse non-prefix substring matches.
    jp_interior: HashMap<char, Vec<u32>>,
    /// Inverted index of lowercase ASCII gloss words -> deduplicated word IDs for O(1) English search.
    en_word_index: HashMap<String, Vec<u32>>,
    /// Secondary index into unique gloss terms, preserving en_word_index iteration
    /// order for capped prefixes. Never index the full text of individual senses.
    en_terms: Vec<String>,
    en_pairs: HashMap<[u8; 2], Vec<u32>>,
}

#[derive(Deserialize)]
struct RawJmWord {
    #[serde(default)]
    kanji: Vec<RawJmForm>,
    #[serde(default)]
    kana: Vec<RawJmForm>,
    #[serde(default)]
    sense: Vec<RawJmSense>,
}

#[derive(Deserialize)]
struct RawJmForm {
    text: String,
    #[serde(default)]
    common: bool,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Deserialize)]
struct RawJmSense {
    #[serde(default, rename = "partOfSpeech")]
    part_of_speech: Vec<String>,
    #[serde(default)]
    misc: Vec<String>,
    #[serde(default)]
    info: Vec<String>,
    #[serde(default)]
    field: Vec<String>,
    #[serde(default)]
    gloss: Vec<RawJmGloss>,
}

#[derive(Deserialize)]
struct RawJmGloss {
    text: String,
}

fn friendly_pos(code: &str) -> &'static str {
    match code {
        "n" | "n-t" | "n-adv" | "n-pref" | "n-suf" => "Noun",
        "vs" | "vs-i" | "vs-s" => "Suru verb",
        "v1" | "v1-s" | "vz" => "Ichidan verb",
        "v5u" | "v5u-s" | "v5k" | "v5k-s" | "v5g" | "v5s" | "v5t" | "v5n" | "v5b" | "v5m"
        | "v5r" | "v5r-i" | "v5aru" | "v5uru" => "Godan verb",
        "vk" => "Kuru verb",
        "vi" => "Intransitive",
        "vt" => "Transitive",
        "adj-i" | "adj-ix" => "i-adjective",
        "adj-na" => "na-adjective",
        "adj-no" => "no-adjective",
        "adj-pn" => "Pre-noun adj",
        "adv" | "adv-to" => "Adverb",
        "exp" => "Expression",
        "pn" => "Pronoun",
        "prt" => "Particle",
        "conj" => "Conjunction",
        "int" => "Interjection",
        "aux" | "aux-v" | "aux-adj" => "Auxiliary",
        "pref" => "Prefix",
        "suf" => "Suffix",
        "ctr" => "Counter",
        _ => "",
    }
}

fn katakana_to_hiragana_str(s: &str) -> String {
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

fn devoice_hira_char(c: char) -> char {
    match c {
        'が' => 'か', 'ぎ' => 'き', 'ぐ' => 'く', 'げ' => 'け', 'ご' => 'こ',
        'ざ' => 'さ', 'じ' => 'し', 'ず' => 'す', 'ぜ' => 'せ', 'ぞ' => 'そ',
        'だ' => 'た', 'ぢ' => 'ち', 'づ' => 'つ', 'で' => 'て', 'ど' => 'と',
        'ば' | 'ぱ' => 'は', 'び' | 'ぴ' => 'ひ', 'ぶ' | 'ぷ' => 'ふ',
        'べ' | 'ぺ' => 'へ', 'ぼ' | 'ぽ' => 'ほ',
        _ => c,
    }
}

/// Checks whether a morpheme-concatenated reading `cand_raw` is phonologically compatible
/// with a JMdict kana reading `dict_raw` (allowing exact match, rendaku consonant voicing,
/// and compound sokuon `っ` assimilation like `いちしゅん` <-> `いっしゅん`), while rejecting
/// unrelated ateji/homograph collisions (`せつめいし` vs `ときあかし`, `ねんはん` vs `としなか`).
pub fn readings_phonologically_compatible(cand_raw: &str, dict_raw: &str) -> bool {
    let cand = katakana_to_hiragana_str(cand_raw.trim());
    let dict = katakana_to_hiragana_str(dict_raw.trim());
    if cand.is_empty() || dict.is_empty() {
        return true;
    }
    if cand == dict {
        return true;
    }
    let cc: Vec<char> = cand.chars().map(devoice_hira_char).collect();
    let dc: Vec<char> = dict.chars().map(devoice_hira_char).collect();
    if cc == dc {
        return true;
    }
    if cc.len() == dc.len() {
        let mut sokuon_ok = true;
        for (&a, &b) in cc.iter().zip(dc.iter()) {
            if a == b {
                continue;
            }
            let is_sokuon_pair = (a == 'っ' && matches!(b, 'ち' | 'つ' | 'く' | 'き'))
                || (b == 'っ' && matches!(a, 'ち' | 'つ' | 'く' | 'き'));
            if !is_sokuon_pair {
                sokuon_ok = false;
                break;
            }
        }
        if sokuon_ok {
            return true;
        }
    }
    false
}

/// Prefix variant of `readings_phonologically_compatible` for conjugated compound verbs
/// (e.g. checking that `a.reading` (`たち`) matches the prefix of `立ち上げる`'s reading `たちあげる`).
#[allow(dead_code)]
pub fn reading_prefix_compatible(prefix_raw: &str, dict_raw: &str) -> bool {
    let pref = katakana_to_hiragana_str(prefix_raw.trim());
    let dict = katakana_to_hiragana_str(dict_raw.trim());
    if pref.is_empty() || dict.is_empty() {
        return true;
    }
    let pc: Vec<char> = pref.chars().map(devoice_hira_char).collect();
    let dc: Vec<char> = dict.chars().map(devoice_hira_char).collect();
    if dc.len() < pc.len() {
        return false;
    }
    for (&a, &b) in pc.iter().zip(dc.iter()) {
        if a == b {
            continue;
        }
        let is_sokuon_pair = (a == 'っ' && matches!(b, 'ち' | 'つ' | 'く' | 'き'))
            || (b == 'っ' && matches!(a, 'ち' | 'つ' | 'く' | 'き'));
        if !is_sokuon_pair {
            return false;
        }
    }
    true
}

fn has_katakana(s: &str) -> bool {
    s.chars().any(|c| ('\u{30A1}'..='\u{30F6}').contains(&c))
}

fn is_pure_katakana(s: &str) -> bool {
    !s.is_empty()
        && s.chars().all(|c| ('\u{30A0}'..='\u{30FF}').contains(&c) || matches!(c, 'ー' | '〜' | '～'))
}

fn strip_colloq_elongation(s: &str) -> Option<String> {
    if !s.contains('ー') && !s.contains('〜') && !s.contains('～') {
        return None;
    }
    let cleaned: String = s.chars().filter(|&c| !matches!(c, 'ー' | '〜' | '～')).collect();
    if cleaned.chars().count() >= 2 && cleaned != s {
        Some(cleaned)
    } else {
        None
    }
}

fn is_verb_pos(pos: &[String]) -> bool {
    pos.iter()
        .any(|p| p.starts_with('v') && p != "vidg" && p != "vulg")
}

fn is_ichidan_pos(pos: &[String]) -> bool {
    pos.iter().any(|p| p == "v1" || p == "v1-s")
}

fn is_godan_pos(pos: &[String]) -> bool {
    pos.iter().any(|p| p.starts_with("v5"))
}

fn is_main_verb_pos(pos: &[String]) -> bool {
    pos.iter()
        .any(|p| p.starts_with("v1") || p.starts_with("v5") || p == "vk" || p == "vs-i" || p == "vs-s")
}

fn is_noun_pos(pos: &[String]) -> bool {
    pos.iter().any(|p| p == "n" || p.starts_with("n-"))
}

fn is_suru_pos(pos: &[String]) -> bool {
    pos.iter().any(|p| p == "vs" || p == "vs-i" || p == "vs-s")
}

fn is_adj_i_pos(pos: &[String]) -> bool {
    pos.iter().any(|p| p == "adj-i" || p == "adj-ix")
}

fn is_adj_na_pos(pos: &[String]) -> bool {
    pos.iter().any(|p| p == "adj-na")
}

fn pos_hint_bonus(pos_hint: &str, all_pos: &[String]) -> i32 {
    match pos_hint {
        "動詞" => {
            if is_verb_pos(all_pos) { 42 } else { -20 }
        }
        "名詞" => {
            if is_noun_pos(all_pos) || is_adj_na_pos(all_pos) { 36 } else { -12 }
        }
        "形容詞" => {
            if is_adj_i_pos(all_pos) { 42 } else { -18 }
        }
        "副詞" => {
            if all_pos.iter().any(|p| p == "adv" || p == "adv-to") { 38 } else { -10 }
        }
        "助詞" => {
            if all_pos.iter().any(|p| p == "prt" || p == "exp" || p == "conj") { 84 } else { -36 }
        }
        "助動詞" => {
            if all_pos.iter().any(|p| p == "aux" || p == "aux-v" || p == "aux-adj" || p == "cop" || p == "exp") { 72 } else { -28 }
        }
        "接続詞" => {
            if all_pos.iter().any(|p| p == "conj" || p == "exp") { 72 } else { -28 }
        }
        "感動詞" => {
            if all_pos.iter().any(|p| p == "int" || p == "exp") { 58 } else { -20 }
        }
        "表現" => {
            if all_pos.iter().any(|p| p == "exp" || p == "prt") { 84 } else { -30 }
        }
        _ => 0,
    }
}

fn has_kanji(s: &str) -> bool {
    s.chars()
        .any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々')
}

fn is_pure_kana(s: &str) -> bool {
    !s.is_empty()
        && s.chars().all(|c| {
            ('\u{3040}'..='\u{309F}').contains(&c)
                || ('\u{30A0}'..='\u{30FF}').contains(&c)
                || c == 'ー'
        })
}

fn is_verb_continuation(after: &str) -> bool {
    const AUX: &[&str] = &[
        "ます", "まし", "ませ", "ない", "なく", "なか", "て", "で", "た", "だ", "れる", "られ",
        "せる", "させ", "たい", "たく", "よう", "ながら", "つつ", "ぬ", "ず",
    ];
    AUX.iter().any(|a| after.starts_with(a))
}

impl LocalJmDict {
    /// Streams jmdict-eng.json line-by-line (each word entry is one line inside `"words": [...]`).
    pub fn load_from_file(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Cannot open JMdict: {}", e))?;
        Ok(Self::from_reader(BufReader::with_capacity(1 << 20, file)))
    }

    fn from_reader(reader: impl BufRead) -> Self {
        let mut dict = LocalJmDict {
            words: Vec::with_capacity(215_000),
            kanji_index: HashMap::with_capacity(220_000),
            kana_index: HashMap::with_capacity(240_000),
            jp_prefix_index: Vec::with_capacity(420_000),
            kanji_char_index: HashMap::with_capacity(7_000),
            en_word_index: HashMap::with_capacity(110_000),
            ..Default::default()
        };

        let mut in_words = false;
        for line_res in reader.lines() {
            let Ok(line) = line_res else { continue };
            let t = line.trim();
            if !in_words {
                if t.starts_with("\"words\"") {
                    in_words = true;
                }
                continue;
            }
            if t.starts_with(']') {
                break;
            }
            if !t.starts_with('{') {
                continue;
            }
            let json_str = t.trim_end_matches(',');
            let Ok(raw) = serde_json::from_str::<RawJmWord>(json_str) else {
                continue;
            };

            let id = dict.words.len() as u32;
            let mut kanji = Vec::with_capacity(raw.kanji.len());
            for k in raw.kanji {
                let rare = k.tags.iter().any(|tg| tg == "rK" || tg == "sK" || tg == "iK" || tg == "oK");
                dict.kanji_index.entry(k.text.clone()).or_default().push(id);
                kanji.push((k.text, k.common, rare));
            }
            let mut kana = Vec::with_capacity(raw.kana.len());
            for r in raw.kana {
                let rare = r.tags.iter().any(|tg| tg == "rk" || tg == "sk" || tg == "ik" || tg == "ok");
                dict.kana_index.entry(r.text.clone()).or_default().push(id);
                kana.push((r.text, r.common, rare));
            }
            let mut senses = Vec::with_capacity(raw.sense.len());
            for s in raw.sense {
                let defs: Vec<String> = s.gloss.into_iter().map(|g| g.text).collect();
                if defs.is_empty() {
                    continue;
                }
                let uk = s.misc.iter().any(|m| m == "uk");
                let arch_or_obs = s.misc.iter().any(|m| m == "arch" || m == "obs" || m == "rare");
                let col_or_sl = s
                    .misc
                    .iter()
                    .any(|m| m == "col" || m == "sl" || m == "net-sl" || m == "vulg" || m == "fam");
                let dated_or_form = s
                    .misc
                    .iter()
                    .any(|m| m == "dated" || m == "hist" || m == "form");
                senses.push(CompactSense {
                    pos: s.part_of_speech,
                    defs,
                    info: s.info,
                    field: s.field,
                    uk,
                    arch_or_obs,
                    col_or_sl,
                    dated_or_form,
                });
            }
            if !senses.is_empty() {
                let mut seen_kanji_chars: Vec<char> = Vec::new();
                for (k, _, _) in &kanji {
                    dict.jp_prefix_index.push((k.clone(), id));
                    for ch in k.chars() {
                        if ('\u{4E00}'..='\u{9FFF}').contains(&ch) && !seen_kanji_chars.contains(&ch) {
                            seen_kanji_chars.push(ch);
                        }
                    }
                    let mut inside = k.chars();
                    inside.next();
                    inside.next_back();
                    for ch in inside {
                        let ids = dict.jp_interior.entry(ch).or_default();
                        if ids.last() != Some(&id) {
                            ids.push(id);
                        }
                    }
                }
                for ch in seen_kanji_chars {
                    dict.kanji_char_index.entry(ch).or_default().push(id);
                }
                for (r, _, _) in &kana {
                    let rh = if has_katakana(r) {
                        katakana_to_hiragana_str(r)
                    } else {
                        r.clone()
                    };
                    dict.jp_prefix_index.push((rh, id));
                }
                // Index unique lowercase ASCII gloss words for sub-millisecond English search
                let mut seen_en: Vec<String> = Vec::new();
                for s in &senses {
                    for d in &s.defs {
                        for tok in d.split(|c: char| !c.is_ascii_alphanumeric()) {
                            if tok.len() >= 2 {
                                let tl = tok.to_ascii_lowercase();
                                if !seen_en.contains(&tl) {
                                    seen_en.push(tl);
                                }
                            }
                        }
                    }
                }
                for tl in seen_en {
                    dict.en_word_index.entry(tl).or_default().push(id);
                }
                dict.words.push(CompactWord {
                    kanji,
                    kana,
                    senses,
                });
            }
        }
        dict.jp_prefix_index.sort_unstable_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        dict.jp_prefix_index.dedup();
        dict.en_terms = dict.en_word_index.keys().cloned().collect();
        for (i, term) in dict.en_terms.iter().enumerate() {
            for pair in term.as_bytes().windows(2) {
                let ids = dict.en_pairs.entry([pair[0], pair[1]]).or_default();
                if ids.last() != Some(&(i as u32)) {
                    ids.push(i as u32);
                }
            }
        }
        dict
    }

    pub fn word_count(&self) -> usize {
        self.words.len()
    }

    /// O(1) check whether `word` is marked as a common vocabulary entry in JMdict.
    pub fn is_common_word(&self, word: &str) -> bool {
        if let Some(ids) = self.kanji_index.get(word) {
            for &id in ids {
                if let Some(w) = self.words.get(id as usize) {
                    if w.kanji.iter().any(|(t, c, _)| t == word && *c)
                        || w.kana.iter().any(|(_, c, _)| *c)
                    {
                        return true;
                    }
                }
            }
        }
        if let Some(ids) = self.kana_index.get(word) {
            for &id in ids {
                if let Some(w) = self.words.get(id as usize) {
                    if w.kana.iter().any(|(t, c, _)| t == word && *c) {
                        return true;
                    }
                }
            }
        }
        false
    }

    pub fn has_exact_word(&self, term: &str) -> bool {
        self.kanji_index.contains_key(term) || self.kana_index.contains_key(term)
    }

    /// Validates that `term` is a genuine, non-archaic JMdict entry whose kana reading is
    /// phonologically compatible with `cand_reading` (exact, rendaku, or sokuon assimilation),
    /// rejecting obscure rare/secondary-kanji ateji homograph collisions (such as merging
    /// `説明[せつめい] + し` into `説き明かし[ときあかし]` or `年[ねん] + 半[はん]` into `年半[としなか]`).
    /// Returns the matching canonical JMdict kana reading on success.
    pub fn match_compound_with_reading(
        &self,
        term: &str,
        cand_reading: &str,
        reject_rare_alt: bool,
    ) -> Option<String> {
        let ids = self.get_ids(term);
        if ids.is_empty() {
            return None;
        }
        let term_has_kanji = has_kanji(term);
        let mut best: Option<(i32, String)> = None;
        for id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let entry_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
            if reject_rare_alt && term_has_kanji {
                if let Some((kidx, (_, k_common, k_rare))) =
                    w.kanji.iter().enumerate().find(|(_, (k, _, _))| k == term)
                {
                    if *k_rare {
                        continue;
                    }
                    // Reject non-primary uncommon kanji variants of obscure non-common entries
                    // (e.g. `説明し` as alt kanji of uncommon `説き明かし`)
                    if kidx > 0 && !*k_common && !entry_common {
                        continue;
                    }
                }
            }
            for (r, r_common, r_rare) in &w.kana {
                if *r_rare && reject_rare_alt {
                    continue;
                }
                if readings_phonologically_compatible(cand_reading, r) {
                    let sc = (if entry_common { 40 } else { 0 })
                        + (if *r_common { 20 } else { 0 })
                        + (if katakana_to_hiragana_str(cand_reading) == katakana_to_hiragana_str(r) {
                            15
                        } else {
                            0
                        });
                    if best.as_ref().map_or(true, |(bs, _)| sc > *bs) {
                        best = Some((sc, r.clone()));
                    }
                }
            }
        }
        best.map(|(_, r)| r)
    }

    /// Validates that `term` is a genuine non-archaic JMdict verb whose kana reading starts
    /// compatibly with `prefix_reading` (e.g. `立ち[たち] + 上げる` -> `立ち上げる[たちあげる]`),
    /// preventing reading-mismatched verb compound merges.
    #[allow(dead_code)]
    pub fn has_verb_with_reading_prefix(&self, term: &str, prefix_reading: &str) -> bool {
        let term_has_kanji = has_kanji(term);
        for id in self.get_ids(term) {
            let Some(w) = self.words.get(id as usize) else { continue };
            if !w.senses.iter().any(|s| !s.arch_or_obs && is_verb_pos(&s.pos)) {
                continue;
            }
            if term_has_kanji {
                if let Some((_, (_, _, k_rare))) =
                    w.kanji.iter().enumerate().find(|(_, (k, _, _))| k == term)
                {
                    if *k_rare {
                        continue;
                    }
                }
            }
            if w.kana
                .iter()
                .any(|(r, _, r_rare)| !*r_rare && reading_prefix_compatible(prefix_reading, r))
            {
                return true;
            }
        }
        false
    }

    /// Instant O(1) HashMap lookup returning `(reading, concise_english_gloss)` for batch enrichment.
    pub fn quick_gloss(&self, term: &str) -> Option<(String, String)> {
        let ids = self.kanji_index.get(term).or_else(|| self.kana_index.get(term))?;
        let best_w = ids
            .iter()
            .filter_map(|&id| self.words.get(id as usize))
            .max_by_key(|w| {
                let common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
                let non_arch = w.senses.iter().any(|s| !s.arch_or_obs);
                (common as u8, non_arch as u8)
            })?;
        let reading = best_w
            .kana
            .iter()
            .find(|(_, c, r)| *c && !*r)
            .or_else(|| best_w.kana.first())
            .map(|(t, _, _)| t.clone())
            .unwrap_or_default();
        let meaning = best_w
            .senses
            .iter()
            .filter(|s| !s.arch_or_obs)
            .take(2)
            .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" / ");
        Some((reading, meaning))
    }

    pub fn has_verb(&self, term: &str) -> bool {
        for id in self.get_ids(term) {
            if let Some(w) = self.words.get(id as usize) {
                if w.senses.iter().any(|s| !s.arch_or_obs && is_verb_pos(&s.pos)) {
                    return true;
                }
            }
        }
        false
    }

    pub fn has_godan_verb(&self, term: &str) -> bool {
        for id in self.get_ids(term) {
            if let Some(w) = self.words.get(id as usize) {
                if w.senses.iter().any(|s| !s.arch_or_obs && is_godan_pos(&s.pos)) {
                    return true;
                }
            }
        }
        false
    }

    /// True if `term` is an Ichidan (`v1`) verb in JMdict that has an intransitive (`vi`) sense
    /// and NO transitive (`vt`) sense — the exact POS signature of lexicalized potential verbs
    /// (`読める`, `話せる`, `書ける`, `飲める`, `買える`, etc.), distinguishing them from
    /// transitive Ichidan verbs (`開ける`, `止める`, `付ける`).
    pub fn is_ichidan_intransitive_only(&self, term: &str) -> bool {
        let mut saw_v1_vi = false;
        for id in self.get_ids(term) {
            if let Some(w) = self.words.get(id as usize) {
                for s in &w.senses {
                    if s.arch_or_obs || !is_ichidan_pos(&s.pos) {
                        continue;
                    }
                    if s.pos.iter().any(|p| p == "vt") {
                        return false;
                    }
                    if s.pos.iter().any(|p| p == "vi") {
                        saw_v1_vi = true;
                    }
                }
            }
        }
        saw_v1_vi
    }

    pub fn has_adj_i(&self, term: &str) -> bool {
        for id in self.get_ids(term) {
            if let Some(w) = self.words.get(id as usize) {
                if w.senses.iter().any(|s| !s.arch_or_obs && is_adj_i_pos(&s.pos)) {
                    return true;
                }
            }
        }
        false
    }

    pub fn has_adj_na(&self, term: &str) -> bool {
        for id in self.get_ids(term) {
            if let Some(w) = self.words.get(id as usize) {
                if w.senses.iter().any(|s| !s.arch_or_obs && is_adj_na_pos(&s.pos)) {
                    return true;
                }
            }
        }
        false
    }

    /// True if a pure-hiragana term has a non-archaic JMdict interjection/expression entry
    /// (e.g. `ほれ`, `ほら`, `おい`, `いや`, `ねえ`, `まあ`) — used by the pure-hiragana sanity layer
    /// so standalone interjections are never hijacked by bare verb stems like `惚れる`.
    pub fn has_kana_interjection_or_expr(&self, term: &str) -> bool {
        let Some(ids) = self.kana_index.get(term) else {
            return false;
        };
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            let is_primary_or_common = w.kana.iter().any(|(t, c, _)| t == term && *c)
                || w.kana.first().map_or(false, |(t, _, _)| t == term);
            if !is_primary_or_common {
                continue;
            }
            if w.senses.iter().any(|s| {
                !s.arch_or_obs
                    && s.pos.iter().any(|p| p == "int" || p == "exp")
                    && (s.uk || w.kanji.is_empty())
            }) {
                return true;
            }
        }
        false
    }

    /// Evaluates whether a pure-hiragana `term` is a genuinely strong, standalone kana word
    /// for the given IPADIC POS (distinguishes valid `particle + word` splits like `彼にあう`
    /// from IPADIC particle-theft shatters like `何かにおう` -> `に + おう` or `かしこ + まり`).
    #[allow(dead_code)]
    pub fn is_strong_kana_word(&self, term: &str, pos_hint: &str, preceded_by_ni: bool) -> bool {
        let Some(ids) = self.kana_index.get(term) else {
            return false;
        };
        let mut has_common_match = false;
        let mut has_vi_or_uk_verb = false;
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            // For a pure-kana token, require THIS EXACT kana spelling to be common (not an archaic/dialect secondary reading like `おう` under `合う`!),
            // OR the primary kana reading of an `uk` entry.
            let is_common_kana = w.kana.iter().any(|(t, c, _)| t == term && *c);
            let is_uk_primary = w.senses.iter().any(|s| s.uk)
                && w.kana.first().map_or(false, |(t, _, _)| t == term);
            if !is_common_kana && !is_uk_primary {
                continue;
            }
            let is_uk = is_uk_primary;
            let pos_ok = match pos_hint {
                "動詞" => w.senses.iter().any(|s| is_verb_pos(&s.pos)),
                "形容詞" => w.senses.iter().any(|s| is_adj_i_pos(&s.pos)),
                "副詞" => w.senses.iter().any(|s| s.pos.iter().any(|p| p == "adv" || p == "adv-to")),
                "名詞" => w.senses.iter().any(|s| is_noun_pos(&s.pos) || is_adj_na_pos(&s.pos)),
                _ => true,
            };
            if !pos_ok {
                continue;
            }
            has_common_match = true;
            if pos_hint == "動詞" {
                let is_vi = w.senses.iter().any(|s| s.pos.iter().any(|p| p == "vi"));
                let is_only_vt = !is_vi && w.senses.iter().any(|s| s.pos.iter().any(|p| p == "vt"));
                if is_uk || !is_only_vt {
                    has_vi_or_uk_verb = true;
                }
            }
        }
        if !has_common_match {
            return false;
        }
        // After particle `に`, a pure-kana verb whose ONLY common entries are non-uk transitives
        // (like `おう` = 追う/負う [vt]) is almost certainly a particle-theft shatter (e.g. `におう` = 匂う [vi])!
        if preceded_by_ni && pos_hint == "動詞" && !has_vi_or_uk_verb {
            return false;
        }
        // After `に`, pure-kana 2-char nouns that are NOT uk (e.g. `おい` = 甥/老い in `変なにおい`) are weak!
        if preceded_by_ni && pos_hint == "名詞" && term.chars().count() <= 2 {
            let has_uk_noun = ids.iter().any(|&id| {
                self.words.get(id as usize).map_or(false, |w| {
                    w.senses.iter().any(|s| s.uk && !s.arch_or_obs && is_noun_pos(&s.pos))
                })
            });
            if !has_uk_noun {
                return false;
            }
        }
        true
    }

    /// Checks whether a multi-token span (kanji+kana or pure kana, e.g. `初めまして`, `申し訳ない`,
    /// `仕方ない`, `おやすみなさい`) is a common/uk JMdict fixed expression or lexicalized i-adjective.
    /// Returns `(canonical_lemma, ipadic_pos)`.
    #[allow(dead_code)]
    pub fn match_lexical_expression(&self, span: &str) -> Option<(String, String)> {
        let mut best: Option<(i32, String, String)> = None;
        for id in self.get_ids(span) {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let is_common = w.kanji.iter().any(|(t, c, _)| t == span && *c)
                || w.kana.iter().any(|(t, c, _)| t == span && *c);
            let is_uk = w.senses.iter().any(|s| s.uk);
            if !is_common && !is_uk {
                continue;
            }
            let all_pos: Vec<&str> = w
                .senses
                .iter()
                .flat_map(|s| s.pos.iter().map(|p| p.as_str()))
                .collect();
            let (ipadic_pos, prio) = if all_pos.iter().any(|p| *p == "adj-i" || *p == "adj-ix") {
                ("形容詞", 44)
            } else if all_pos.iter().any(|p| *p == "exp" || *p == "int") {
                ("表現", 42)
            } else {
                continue;
            };
            let score = prio + if is_common { 40 } else { 0 } + if is_uk { 20 } else { 0 };
            let lemma = w
                .kanji
                .iter()
                .find(|(_, c, rare)| *c && !*rare)
                .map(|(k, _, _)| k.clone())
                .or_else(|| w.kana.iter().find(|(_, c, _)| *c).map(|(r, _, _)| r.clone()))
                .unwrap_or_else(|| span.to_string());
            if best.as_ref().map_or(true, |b| score > b.0) {
                best = Some((score, lemma, ipadic_pos.to_string()));
            }
        }
        best.map(|(_, l, p)| (l, p))
    }

    /// Matches common multi-token lexicalized function/adverb/pronoun/conjunction phrases that
    /// Sudachi splits into particles (e.g. `何+と+か -> 何とか`, `何+だ+か -> 何だか`,
    /// `どこ+か -> どこか`, `誰+か -> 誰か`, `それ+とも -> それとも`, `か+も+しれ+ない -> かもしれない`).
    /// Strictly requires an exact, common, non-rare JMdict entry with lexical POS (`adv`/`pn`/`conj`/`exp`).
    pub fn match_lexical_function_phrase(&self, span: &str) -> Option<(String, String, &'static str)> {
        let char_len = span.chars().count();
        if char_len < 2 || char_len > 8 {
            return None;
        }
        let mut best: Option<(i32, String, String, &'static str)> = None;
        for id in self.get_ids(span) {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let exact_common = w.kanji.iter().any(|(t, c, rare)| t == span && *c && !*rare)
                || w.kana.iter().any(|(t, c, rare)| t == span && *c && !*rare);
            if !exact_common {
                continue;
            }
            let all_pos: Vec<&str> = w
                .senses
                .iter()
                .filter(|s| !s.arch_or_obs)
                .flat_map(|s| s.pos.iter().map(|p| p.as_str()))
                .collect();
            let (ipadic_pos, prio) = if all_pos.iter().any(|p| *p == "adv" || *p == "adv-to") {
                ("副詞", 50)
            } else if all_pos.iter().any(|p| *p == "conj") {
                ("接続詞", 45)
            } else if all_pos.iter().any(|p| *p == "pn") {
                ("代名詞", 42)
            } else if char_len >= 3 && all_pos.iter().any(|p| *p == "exp") {
                ("副詞", 38)
            } else {
                continue;
            };
            let reading = w
                .kana
                .iter()
                .find(|(_, c, rare)| *c && !*rare)
                .or_else(|| w.kana.first())
                .map(|(r, _, _)| r.clone())
                .unwrap_or_else(|| span.to_string());
            let lemma = self.canonical_display_word(w, span);
            if best.as_ref().map_or(true, |b| prio > b.0) {
                best = Some((prio, lemma, reading, ipadic_pos));
            }
        }
        best.map(|(_, l, r, p)| (l, r, p))
    }

    /// Matches fixed lexical `〜に` conjunctions and adverbs (e.g. `ちなみに`, `とっくに`, `めったに`,
    /// `滅多に`, `むやみに`, `ろくに`, `要するに`, `特に`, `実に`, `単に`, `常に`, `既に`, `ついに`, `さすがに`)
    /// so Sudachi splitting `ちなみ + に` merges back into the single dictionary word `ちなみに`!
    pub fn match_fixed_ni_adverb(&self, span: &str) -> Option<(String, String)> {
        if !span.ends_with('に') {
            return None;
        }
        let mut best: Option<(i32, String, String)> = None;
        for id in self.get_ids(span) {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let is_common = w.kanji.iter().any(|(t, c, _)| t == span && *c)
                || w.kana.iter().any(|(t, c, _)| t == span && *c);
            let is_uk = w.senses.iter().any(|s| s.uk);
            if !is_common && !is_uk {
                continue;
            }
            let all_pos: Vec<&str> = w
                .senses
                .iter()
                .filter(|s| !s.arch_or_obs)
                .flat_map(|s| s.pos.iter().map(|p| p.as_str()))
                .collect();
            let (ipadic_pos, prio) = if all_pos.iter().any(|p| *p == "conj") {
                ("接続詞", 46)
            } else if all_pos.iter().any(|p| *p == "adv") {
                ("副詞", 44)
            } else {
                continue;
            };
            let score = prio + if is_common { 40 } else { 0 } + if is_uk { 20 } else { 0 };
            let lemma = if is_uk {
                w.kana
                    .iter()
                    .find(|(_, c, _)| *c)
                    .or_else(|| w.kana.first())
                    .map(|(r, _, _)| r.clone())
                    .unwrap_or_else(|| span.to_string())
            } else {
                w.kanji
                    .iter()
                    .find(|(_, c, rare)| *c && !*rare)
                    .map(|(k, _, _)| k.clone())
                    .or_else(|| w.kana.iter().find(|(_, c, _)| *c).map(|(r, _, _)| r.clone()))
                    .unwrap_or_else(|| span.to_string())
            };
            if best.as_ref().map_or(true, |b| score > b.0) {
                best = Some((score, lemma, ipadic_pos.to_string()));
            }
        }
        best.map(|(_, l, p)| (l, p))
    }

    /// Checks whether a pure-hiragana `span` (3..=10 chars) is a legitimate single JMdict word or
    /// inflected verb/i-adjective form, returning `(canonical_lemma, ipadic_pos, is_common_or_uk, base_kana_len)`.
    #[allow(dead_code)]
    pub fn match_kana_span(&self, span: &str, followed_by_verb_aux: bool) -> Option<(String, String, bool, usize)> {
        // 1. Exact kana headword match (preferring Verb/Adj over Noun when both exist, e.g. におう = 匂う [v5u] over 仁王 [n]!)
        if let Some(ids) = self.kana_index.get(span) {
            let mut best: Option<(i32, String, String, bool, usize)> = None;
            let span_len = span.chars().count();
            for &id in ids {
                let Some(w) = self.words.get(id as usize) else { continue };
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                let is_common = w.kana.iter().any(|(t, c, _)| t == span && *c)
                    || w.kanji.iter().any(|(_, c, _)| *c);
                let is_uk = w.senses.iter().any(|s| s.uk);
                let all_pos: Vec<&str> = w
                    .senses
                    .iter()
                    .flat_map(|s| s.pos.iter().map(|p| p.as_str()))
                    .collect();
                // Never synthesize standalone auxiliary verbs (e.g. せる/させる/れる/られる aux-v) as independent words!
                let is_only_aux_v = all_pos.iter().any(|p| *p == "aux-v")
                    && !all_pos.iter().any(|p| p.starts_with("v5") || *p == "vk" || *p == "vs-i" || *p == "vs-s" || *p == "vt" || *p == "vi");
                if is_only_aux_v {
                    continue;
                }
                let (ipadic_pos, pos_prio) = if all_pos.iter().any(|p| p.starts_with("v1") || p.starts_with("v5") || *p == "vk" || *p == "vs-i" || *p == "vs-s") {
                    ("動詞", 40)
                } else if all_pos.iter().any(|p| *p == "adj-i" || *p == "adj-ix") {
                    ("形容詞", 38)
                } else if all_pos.iter().any(|p| *p == "adv" || *p == "adv-to") {
                    ("副詞", 30)
                } else if all_pos.iter().any(|p| *p == "adj-na") {
                    ("名詞", 28)
                } else if all_pos.iter().any(|p| *p == "n" || *p == "n-adv" || *p == "n-t") {
                    ("名詞", 22)
                } else {
                    continue;
                };
                if followed_by_verb_aux && ipadic_pos == "名詞" {
                    continue;
                }
                let strong = is_common || is_uk;
                if !strong && (span_len < 4 || !matches!(ipadic_pos, "動詞" | "形容詞")) {
                    continue;
                }
                let score = pos_prio + if is_common { 50 } else { 0 } + if is_uk { 35 } else { 0 };
                let cand_lemma = self.canonical_display_word(w, span);
                if best.as_ref().map_or(true, |b| score > b.0) {
                    best = Some((score, cand_lemma, ipadic_pos.to_string(), strong, span_len));
                }
            }
            if let Some((_, lemma, pos, strong, blen)) = best {
                return Some((lemma, pos, strong, blen));
            }
        }

        // 2. De-inflected verb or i-adjective match (strictly enforcing Ichidan v1 vs Godan v5* classes + potential forms!)
        let mut best_infl: Option<(i32, String, String, bool, usize)> = None;
        for (cand, mode, kind) in deinflect_multi(span) {
            if mode == DeinflectMode::Exact {
                continue;
            }
            if mode == DeinflectMode::Stem && !followed_by_verb_aux {
                let is_adj_ku = kind == DeinflectKind::AdjI && span.ends_with('く');
                if !is_adj_ku {
                    continue;
                }
            }
            let Some(ids) = self.kana_index.get(&cand) else { continue };
            let cand_len = cand.chars().count();
            for &id in ids {
                let Some(w) = self.words.get(id as usize) else { continue };
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                let all_pos: Vec<String> = w
                    .senses
                    .iter()
                    .flat_map(|s| s.pos.iter().cloned())
                    .collect();
                // Reject pure auxiliary verbs (e.g. `せる` aux-v) so verb tails never impersonate standalone verbs!
                let is_only_aux_v = all_pos.iter().any(|p| p == "aux-v")
                    && !all_pos.iter().any(|p| p == "vt" || p == "vi" || p.starts_with("v5"));
                if is_only_aux_v {
                    continue;
                }
                let pos_match = match kind {
                    DeinflectKind::Verb => is_main_verb_pos(&all_pos),
                    DeinflectKind::VerbIchidan => is_ichidan_pos(&all_pos),
                    DeinflectKind::VerbGodan => is_godan_pos(&all_pos),
                    DeinflectKind::AdjI => is_adj_i_pos(&all_pos),
                    DeinflectKind::None => false,
                };
                if !pos_match {
                    continue;
                }
                let is_common = w.kana.iter().any(|(t, c, _)| t == &cand && *c)
                    || w.kanji.iter().any(|(_, c, _)| *c);
                let is_uk = w.senses.iter().any(|s| s.uk);
                if !is_common && !is_uk && cand_len < 4 {
                    continue;
                }
                let ipadic_pos = if kind == DeinflectKind::AdjI { "形容詞" } else { "動詞" };
                let mode_score = match mode {
                    DeinflectMode::Conjugated => 35,
                    DeinflectMode::Stem => 15,
                    DeinflectMode::ColloqAux => -25,
                    DeinflectMode::Exact => 0,
                };
                let score = mode_score
                    + if is_common { 50 } else { 0 }
                    + if is_uk { 40 } else { 0 }
                    + (cand_len as i32 * 8);
                let cand_lemma = self.canonical_display_word(w, &cand);
                if best_infl.as_ref().map_or(true, |b| score > b.0) {
                    best_infl = Some((score, cand_lemma, ipadic_pos.to_string(), is_common || is_uk, cand_len));
                }
            }
        }
        best_infl.map(|(_, lemma, pos, strong, blen)| (lemma, pos, strong, blen))
    }

    /// Maps kanji/okurigana/mixed-script spelling variants within the SAME JMdict entry
    /// (e.g. 分る -> 分かる, お話し -> お話, たび重なる -> 度重なる, バカ野郎 -> 馬鹿野郎, 行なう -> 行う)
    /// to the single unified canonical headword.
    ///
    /// Self-Identity Lock: if `term` ALREADY IS the canonical display headword of ANY non-archaic
    /// JMdict entry (e.g. 父, 後, 外, 家, 歳, 本, 甘い, 悪い, 街, 数, 妻, 子, 左右), NEVER rewrite it
    /// into a different kanji word just because another entry or POS hint matched!
    fn canonical_kanji_headword_with_pos(&self, term: &str, pos_hint: &str) -> Option<String> {
        if !has_kanji(term) {
            return None;
        }
        let ids = self.kanji_index.get(term)?;
        // First pass: Self-Identity Lock — preserve canonical dictionary forms deterministically
        // across ALL definitions and parts of speech so the same word ALWAYS maps to the same key!
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            if self.canonical_display_word(w, term) == term {
                return Some(term.to_string());
            }
        }
        let mut best: Option<(i32, String)> = None;
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let head = self.canonical_display_word(w, term);
            let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
            let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
            let sc = (if head == term { 24 } else { 0 })
                + (if is_common { 30 } else { 0 })
                + pos_hint_bonus(pos_hint, &all_pos);
            if best.as_ref().map_or(true, |b| sc > b.0) {
                best = Some((sc, head));
            }
        }
        best.map(|(_, h)| h)
    }

    /// Checks whether `a` and `b` are alternate spellings of the EXACT SAME non-archaic JMdict entry
    /// (e.g. `分る`/`分かる` or `すごい`/`凄い`), never two distinct dictionary words.
    pub fn are_same_entry_variants(&self, a: &str, b: &str) -> bool {
        let a = a.trim();
        let b = b.trim();
        if a.is_empty() || b.is_empty() {
            return false;
        }
        if a == b {
            return true;
        }
        let ids_a = self.get_ids_flex(a);
        if ids_a.is_empty() {
            return false;
        }
        let ids_b = self.get_ids_flex(b);
        if ids_b.is_empty() {
            return false;
        }
        for id in ids_a {
            if ids_b.contains(&id) {
                if let Some(w) = self.words.get(id as usize) {
                    if !w.senses.iter().all(|s| s.arch_or_obs) {
                        return true;
                    }
                }
            }
        }
        false
    }

    /// Checks whether a pure-kana word has a JMdict entry whose kanji headword is already in `known`.
    /// Prefers common entries first.
    pub fn find_known_kanji_alias(&self, kana_term: &str, known: &std::collections::BTreeSet<String>) -> Option<String> {
        if !is_pure_kana(kana_term) {
            return None;
        }
        let ids = self.kana_index.get(kana_term)?;
        let mut fallback: Option<String> = None;
        for &id in ids {
            if let Some(w) = self.words.get(id as usize) {
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                for (k, common, rare) in &w.kanji {
                    if !*rare && known.contains(k) {
                        if *common {
                            return Some(k.clone());
                        }
                        if fallback.is_none() {
                            fallback = Some(k.clone());
                        }
                    }
                }
            }
        }
        fallback
    }

    /// Checks whether a kanji word has a kana reading belonging to the SAME non-archaic JMdict entry
    /// that is already present in `known` (e.g. user knows `すごい` and subtitle writes `凄い`).
    pub fn find_known_kana_alias(
        &self,
        kanji_term: &str,
        reading_hint: &str,
        known: &std::collections::BTreeSet<String>,
    ) -> Option<String> {
        if !has_kanji(kanji_term) {
            return None;
        }
        let ids = self.kanji_index.get(kanji_term)?;
        let hint_hira = if !reading_hint.is_empty() {
            katakana_to_hiragana_str(reading_hint.trim())
        } else {
            String::new()
        };
        if !hint_hira.is_empty() && known.contains(&hint_hira) {
            for &id in ids {
                let Some(w) = self.words.get(id as usize) else { continue };
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                if w.kana.iter().any(|(r, _, rare)| !*rare && r == &hint_hira) {
                    return Some(hint_hira);
                }
            }
        }
        let mut fallback: Option<String> = None;
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            for (r, common, rare) in &w.kana {
                if !*rare && known.contains(r) {
                    if *common {
                        return Some(r.clone());
                    }
                    if fallback.is_none() {
                        fallback = Some(r.clone());
                    }
                }
            }
        }
        fallback
    }

    /// Strict alias lookup used when UNMARKING a word (`status == "unknown"`):
    /// returns `Some(kanji)` ONLY if `kana_term` unambiguously refers to a single common kanji word
    /// (so unmarking a multi-homophone kana reading like `ちち` [父 / 乳 / 遅々] NEVER silently wipes `父`!).
    pub fn find_unambiguous_kanji_alias(&self, kana_term: &str, known: &std::collections::BTreeSet<String>) -> Option<String> {
        if !is_pure_kana(kana_term) {
            return None;
        }
        let ids = self.kana_index.get(kana_term)?;
        let mut common_entries = 0usize;
        let mut matched_kanji: Option<String> = None;
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
            if is_common {
                common_entries += 1;
                if common_entries > 1 {
                    return None;
                }
            }
            for (k, _, rare) in &w.kanji {
                if !*rare && known.contains(k) {
                    matched_kanji = Some(k.clone());
                }
            }
        }
        matched_kanji
    }

    /// Resolves a pure-hiragana word to its canonical kanji dictionary headword ONLY when JMdict has
    /// exactly ONE unambiguous common non-`uk` kanji entry for that reading and ZERO `uk` (usually-kana)
    /// or competing common entries (e.g. `うわさ` -> `噂`, `かなえる` -> `叶える`, `やみ` -> `闇`,
    /// while leaving ambiguous/kana words like `ちち`, `いつ`, `さっき`, `の`, `で`, `する` untouched!).
    fn unambiguous_hiragana_kanji_headword(&self, hira_term: &str) -> Option<String> {
        if hira_term.chars().count() < 2 || !hira_term.chars().all(|c| ('\u{3040}'..='\u{309F}').contains(&c)) {
            return None;
        }
        let ids = self.kana_index.get(hira_term)?;
        // Never coerce an ambiguous pure-hiragana godan potential form (`いける` -> `行く` vs `生ける`/`行ける`,
        // `なれる` -> `なる` vs `慣れる`/`熟れる`) into an unrelated ichidan kanji homophone —
        // while still allowing unambiguous single-entry transitive verbs like `かなえる` -> `叶える`!
        let hchars: Vec<char> = hira_term.chars().collect();
        let non_archaic_verb_entries = ids
            .iter()
            .filter(|&&id| {
                self.words.get(id as usize).map_or(false, |w| {
                    !w.senses.iter().all(|s| s.arch_or_obs)
                        && w.senses.iter().any(|s| s.pos.iter().any(|p| p.starts_with('v')))
                })
            })
            .count();
        if non_archaic_verb_entries >= 2 && hchars.len() == 3 && *hchars.last().unwrap() == 'る' {
            let godan_u = match hchars[hchars.len() - 2] {
                'え' => Some('う'),
                'け' => Some('く'),
                'げ' => Some('ぐ'),
                'せ' => Some('す'),
                'て' => Some('つ'),
                'ね' => Some('ぬ'),
                'べ' => Some('ぶ'),
                'め' => Some('む'),
                'れ' => Some('る'),
                _ => None,
            };
            if let Some(u_ch) = godan_u {
                let mut base: String = hchars[..hchars.len() - 2].iter().collect();
                base.push(u_ch);
                if self.has_common_or_uk_verb(&base) {
                    return None;
                }
            }
        }
        let mut candidate: Option<String> = None;
        let mut common_count = 0usize;
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            // If ANY non-archaic entry for this reading is usually-kana (`uk`) or a grammatical particle/aux,
            // never coerce the hiragana into a kanji homophone (e.g. いつ vs 五, さっき vs 殺気, くれる vs 暮れる)!
            let is_uk_or_gram = w.senses.first().map_or(false, |s| {
                s.uk || s.pos.iter().any(|p| matches!(p.as_str(), "prt" | "aux" | "aux-v" | "aux-adj" | "conj" | "int" | "pn" | "adv" | "exp"))
            });
            if is_uk_or_gram {
                return None;
            }
            let has_common_kanji = w.kanji.iter().any(|(_, c, r)| *c && !*r);
            let is_common = has_common_kanji || w.kana.iter().any(|(t, c, _)| t == hira_term && *c);
            if is_common {
                common_count += 1;
                if common_count > 1 {
                    return None;
                }
                if has_common_kanji {
                    let head = self.canonical_display_word(w, hira_term);
                    if has_kanji(&head) {
                        candidate = Some(head);
                    }
                }
            }
        }
        if common_count == 1 { candidate } else { None }
    }

    /// True when a pure-kana term is primarily a grammatical particle, copula, or bound auxiliary
    /// (`prt`, `cop`, `aux`, `aux-v`, `aux-adj`) in JMdict, e.g. `は`, `が`, `を`, `に`, `の`, `で`, `です`, `ます`.
    /// Never matches kanji words like `歯`, `葉`, `派`, or `刃`!
    pub fn is_primary_grammar_particle(&self, term: &str) -> bool {
        let t = term.trim();
        if t.is_empty() || !is_pure_kana(t) || t.chars().count() > 4 {
            return false;
        }
        let Some(ids) = self.kana_index.get(t) else {
            return false;
        };
        let mut has_common_grammar = false;
        let mut has_common_content_kana_only = false;
        for &id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let is_common = w.kana.iter().any(|(k, c, _)| k == t && *c)
                || w.kanji.iter().any(|(_, c, _)| *c);
            if !is_common {
                continue;
            }
            let first_pos = w.senses.first().map(|s| s.pos.as_slice()).unwrap_or(&[]);
            let is_gram = !first_pos.is_empty()
                && first_pos
                    .iter()
                    .all(|p| matches!(p.as_str(), "prt" | "cop" | "aux" | "aux-v" | "aux-adj"));
            if is_gram {
                has_common_grammar = true;
            } else if w.kanji.is_empty() || w.senses.first().map_or(false, |s| s.uk) {
                // Only treat as competing content word if it's genuinely a kana-only or usually-kana content word
                // (kanji-written homophones like 歯/葉/派 are stored under their kanji, not bare kana `は`!)
                has_common_content_kana_only = true;
            }
        }
        has_common_grammar && !has_common_content_kana_only
    }

    /// Resolves spoken `ai/oi -> ee` i-adjective contractions against JMdict `adj-i`
    /// (e.g. うるせ -> うるさい, ヤベ -> やばい, すげ -> すごい, いて -> いたい, つれ -> つらい, こえ -> こわい).
    pub fn match_adj_ee_contraction(&self, stem_e: &str) -> Option<String> {
        let hira = katakana_to_hiragana_str(stem_e.trim());
        let chars: Vec<char> = hira.chars().collect();
        if chars.len() < 2 {
            return None;
        }
        let last = *chars.last()?;
        let prefix: String = chars[..chars.len() - 1].iter().collect();
        let repls: &[char] = match last {
            'え' => &['わ', 'あ', 'よ', 'お', 'い'],
            'け' => &['か', 'こ'],
            'げ' => &['ご', 'が'],
            'せ' => &['さ', 'そ'],
            'ぜ' => &['ざ', 'ぞ'],
            'て' => &['た', 'と'],
            'で' => &['た', 'だ', 'ど'],
            'ね' => &['な', 'の'],
            'べ' => &['ば', 'ぼ'],
            'め' => &['ま', 'も'],
            'れ' => &['ら', 'ろ'],
            _ => return None,
        };
        let mut best: Option<(i32, String)> = None;
        for &r in repls {
            let cand = format!("{}{}い", prefix, r);
            let Some(ids) = self.kana_index.get(&cand) else { continue };
            for &id in ids {
                let Some(w) = self.words.get(id as usize) else { continue };
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                if !w.senses.iter().any(|s| is_adj_i_pos(&s.pos)) {
                    continue;
                }
                let is_common = w.kana.iter().any(|(t, c, _)| t == &cand && *c)
                    || w.kanji.iter().any(|(_, c, _)| *c);
                let is_uk = w.senses.iter().any(|s| s.uk);
                if !is_common && !is_uk {
                    continue;
                }
                let score = if is_common { 50 } else { 0 } + if is_uk { 30 } else { 0 };
                let head = self.canonical_display_word(w, &cand);
                if best.as_ref().map_or(true, |b| score > b.0) {
                    best = Some((score, head));
                }
            }
        }
        best.map(|(_, h)| h)
    }

    /// Single source of truth for the canonical headword of a JMdict entry (shared by parser AND dictionary!).
    fn canonical_display_word(&self, w: &CompactWord, fallback: &str) -> String {
        let best_common_kanji = w.kanji.iter().find(|x| x.1 && !x.2);
        let best_kanji = best_common_kanji
            .or_else(|| w.kanji.iter().find(|x| !x.2))
            .or_else(|| w.kanji.first());
        let best_common_kana = w.kana.iter().find(|x| x.1 && !x.2);
        let best_kana = best_common_kana
            .or_else(|| w.kana.iter().find(|x| !x.2))
            .or_else(|| w.kana.first());
        let uk_first = w.senses.first().map(|s| s.uk).unwrap_or(false);
        let is_prt_first = w
            .senses
            .first()
            .map(|s| s.pos.iter().any(|p| p == "prt"))
            .unwrap_or(false);
        let reading = best_kana.map(|k| k.0.clone()).unwrap_or_default();
        // Grammatical particles (の, だけ, って, さ, て, etc.) ALWAYS display in kana — never archaic kanji like 乃 or 丈!
        if is_prt_first && !reading.is_empty() {
            return reading;
        }
        // If `best_kanji` has NO actual kanji/kana (e.g. pure full-width Latin `ＯＫ`, `ＮＧ`, `ＣＭ`),
        // prefer the Japanese kana reading (`オッケー`) when the query itself has kana/kanji!
        let best_kanji_is_pure_latin = best_kanji
            .map(|k| !has_kanji(&k.0) && !k.0.chars().any(|c| ('\u{3040}'..='\u{30FF}').contains(&c)))
            .unwrap_or(false);
        let fallback_has_jp = has_kanji(fallback) || fallback.chars().any(|c| ('\u{3040}'..='\u{30FF}').contains(&c));
        if best_kanji_is_pure_latin && fallback_has_jp && !reading.is_empty() {
            return reading;
        }
        let multi_kanji = best_kanji
            .map(|k| k.0.chars().filter(|c| ('\u{4E00}'..='\u{9FFF}').contains(c)).count() >= 2)
            .unwrap_or(false);
        // Prefer kana when sense 1 is usually-kana (`uk`) and there is NO common kanji
        // (e.g. やる[遣る], ほっとく[放っとく], こける[転ける]), while keeping multi-kanji slang like 馬鹿野郎 in kanji!
        if uk_first && best_common_kanji.is_none() && (best_common_kana.is_some() || !multi_kanji) {
            if reading.is_empty() { fallback.to_string() } else { reading }
        } else {
            best_kanji
                .map(|k| k.0.clone())
                .unwrap_or_else(|| if reading.is_empty() { fallback.to_string() } else { reading })
        }
    }

    /// Checks whether `term` exists directly in JMdict (including katakana-emphasis -> hiragana normalization).
    pub fn has_exact_word_flex(&self, term: &str) -> bool {
        !self.get_ids_flex(term).is_empty()
    }

    /// Checks whether `term` is a lexicalized standalone noun/adverbial-noun entry in JMdict
    /// (e.g. 至り = utmost/extremity, 祭り = festival, 怒り = anger, 答え = answer, 代わり = substitute),
    /// ignoring archaic/obsolete entries so nominalized nouns are NOT collapsed into their underlying verbs!
    pub fn has_standalone_noun(&self, term: &str) -> bool {
        for id in self.get_ids(term) {
            if let Some(w) = self.words.get(id as usize) {
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                let matches_form = w.kanji.iter().any(|(t, _, rare)| t == term && !*rare)
                    || w.kana.iter().any(|(t, _, rare)| t == term && !*rare);
                if !matches_form {
                    continue;
                }
                let has_n = w.senses.iter().any(|s| {
                    !s.arch_or_obs
                        && s.pos.iter().any(|p| {
                            matches!(p.as_str(), "n" | "n-adv" | "n-t" | "n-suf" | "adj-no" | "exp")
                        })
                });
                if has_n {
                    return true;
                }
            }
        }
        false
    }

    /// Checks whether `term` is a common or usually-kana JMdict verb (ignoring obscure archaic homophones).
    fn has_common_or_uk_verb(&self, term: &str) -> bool {
        for id in self.get_ids(term) {
            if let Some(w) = self.words.get(id as usize) {
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
                let is_uk = w.senses.iter().any(|s| s.uk);
                if (is_common || is_uk) && w.senses.iter().any(|s| is_verb_pos(&s.pos)) {
                    return true;
                }
            }
        }
        false
    }

    /// Canonicalizes any word / conjugation / masu-stem / potential form / -く adverbial / katakana-emphasis / okurigana variant
    /// into ONE consistent dictionary lemma matching `to_dict_entry` so Parser and Dictionary ALWAYS agree!
    pub fn canonicalize_lemma(&self, raw: &str, pos_hint: &str) -> String {
        let w = raw.trim();
        if w.is_empty() {
            return String::new();
        }
        if w == "大きな" {
            return "大きい".to_string();
        }
        if w == "小さな" {
            return "小さい".to_string();
        }

        // 0. Unified Katakana-for-emphasis / Mixed-script / Elongation resolution
        //    Handles ウワサ->噂, メシ->飯, カタクリコ->片栗粉, ストーップ->ストップ, エラい->偉い, コケる->こける, ブッ殺す->ぶっ殺す, バカ野郎->馬鹿野郎!
        //    Uses the EXACT SAME `get_ids_flex` + `canonical_display_word` as `lookup_with_reading`!
        if (has_katakana(w) || strip_colloq_elongation(w).is_some()) && w.chars().count() >= 2 {
            let mut ids = self.get_ids_flex(w);
            let hira = katakana_to_hiragana_str(w);
            // If direct katakana hits have NO valid common or `uk` katakana entry (e.g. チチ = obscure non-uk "pole loop on a flag"),
            // also include the hiragana reading's entries so common emphasis words (父/乳/ウワサ->噂) work cleanly —
            // while NEVER overriding genuine katakana loanwords/animals (`シャドウ`[common via シャドー], `ヒトデ`[uk 海星])!
            if has_katakana(w) && hira != w {
                let any_valid_direct = ids.iter().any(|&id| {
                    self.words.get(id as usize).map_or(false, |ent| {
                        !ent.senses.iter().all(|s| s.arch_or_obs)
                            && (ent.kana.iter().any(|(t, _, _)| t == w) || ent.kanji.iter().any(|(t, _, _)| t == w))
                            && (ent.kana.iter().any(|(_, c, _)| *c)
                                || ent.kanji.iter().any(|(_, c, _)| *c)
                                || ent.senses.iter().any(|s| s.uk))
                    })
                });
                if !any_valid_direct {
                    for hid in self.get_ids(&hira) {
                        if !ids.contains(&hid) {
                            ids.push(hid);
                        }
                    }
                }
            }
            if !ids.is_empty() {
                let mut best: Option<(i32, String)> = None;
                let mut has_common_exact = false;
                let mut common_exact_kanji: usize = 0;
                let mut common_non_exact_kanji: usize = 0;
                for &id in &ids {
                    let Some(ent) = self.words.get(id as usize) else { continue };
                    if ent.senses.iter().all(|s| s.arch_or_obs) {
                        continue;
                    }
                    let exact_direct = ent.kanji.iter().any(|(t, _, _)| t == w)
                        || ent.kana.iter().any(|(t, _, _)| t == w);
                    let is_common = ent.kana.iter().any(|(_, c, _)| *c)
                        || ent.kanji.iter().any(|(_, c, _)| *c);
                    // NEVER hijack an unknown katakana word/name (`セッケ`) with a non-common hiragana kanji homophone (`摂家`)!
                    if is_pure_katakana(w) && !exact_direct && !is_common {
                        continue;
                    }
                    if exact_direct && is_common {
                        has_common_exact = true;
                        if !ent.kanji.is_empty() {
                            common_exact_kanji += 1;
                        }
                    } else if !exact_direct && is_common && !ent.kanji.is_empty() {
                        common_non_exact_kanji += 1;
                    }
                    let all_pos: Vec<String> = ent.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
                    let is_uk = ent.senses.iter().any(|s| s.uk);
                    // Common words MUST outrank obscure non-common exact katakana entries
                    // (e.g. チチ must not be hijacked by obscure "pole loop on a flag"!).
                    let sc = (if is_common { 65 } else { 0 })
                        + (if exact_direct { 35 } else { 0 })
                        + (if is_uk { 22 } else { 0 })
                        + pos_hint_bonus(pos_hint, &all_pos);
                    let head = self.canonical_display_word(ent, w);
                    if best.as_ref().map_or(true, |b| sc > b.0) {
                        best = Some((sc, head));
                    }
                }
                // If pure-katakana has 2+ competing common kanji homophones (`チチ` -> 父 vs 乳, `カッコ` -> 括弧 vs 格好),
                // keep kana (`ちち` / `かっこ`) instead of arbitrarily locking onto the wrong kanji!
                if is_pure_katakana(w) && (common_exact_kanji >= 2 || (!has_common_exact && common_non_exact_kanji >= 2)) && hira != w {
                    return hira;
                }
                if let Some((_, head)) = best {
                    return head;
                }
            }
            if is_pure_katakana(w) {
                return w.to_string();
            }
        }

        // 1. Kanji/okurigana variant normalization (e.g. 分る -> 分かる, お話し -> お話, たび重なる -> 度重なる)
        let cur = self
            .canonical_kanji_headword_with_pos(w, pos_hint)
            .unwrap_or_else(|| w.to_string());

        let chars: Vec<char> = cur.chars().collect();
        let len = chars.len();
        if len < 2 {
            return cur;
        }
        let last = chars[len - 1];
        let last_is_hira = ('\u{3040}'..='\u{309F}').contains(&last);
        if !last_is_hira {
            return cur;
        }

        // 2. Unambiguous godan potential verbs NOT listed as distinct common JMdict verbs
        //    (打てる -> 打つ, 倒せる -> 倒す, 読める -> 読む, やれる -> やる)
        let is_distinct_verb = if has_kanji(&cur) {
            self.has_verb(&cur)
        } else {
            self.has_common_or_uk_verb(&cur)
        };
        if len >= 3 && last == 'る' && (pos_hint.is_empty() || pos_hint == "動詞") && !is_distinct_verb {
            let penult = chars[len - 2];
            let mapped = match penult {
                'え' => Some('う'),
                'け' => Some('く'),
                'げ' => Some('ぐ'),
                'せ' => Some('す'),
                'て' => Some('つ'),
                'ね' => Some('ぬ'),
                'べ' => Some('ぶ'),
                'め' => Some('む'),
                'れ' => Some('る'),
                _ => None,
            };
            if let Some(u_ch) = mapped {
                let mut base: String = chars[..len - 2].iter().collect();
                base.push(u_ch);
                let base_valid = if has_kanji(&base) {
                    self.has_verb(&base)
                } else {
                    self.has_common_or_uk_verb(&base)
                };
                if base_valid {
                    if let Some(ch) = self.canonical_kanji_headword_with_pos(&base, "動詞") {
                        return ch;
                    }
                    // For pure-kana godan base (e.g. やる), check its canonical display word
                    for id in self.get_ids(&base) {
                        if let Some(ent) = self.words.get(id as usize) {
                            if !ent.senses.iter().all(|s| s.arch_or_obs) && ent.senses.iter().any(|s| is_godan_pos(&s.pos)) {
                                return self.canonical_display_word(ent, &base);
                            }
                        }
                    }
                    return base;
                }
            }
        }

        // 2b. Casual kana i-adjective stems & -く forms (つまんな -> つまんない, むずく -> むずい, むずくなって -> むずい)
        if pos_hint == "形容詞" {
            if !cur.ends_with('い') {
                let with_i = format!("{}い", cur);
                if self.has_adj_i(&with_i) {
                    return self.canonical_kanji_headword_with_pos(&with_i, "形容詞").unwrap_or(with_i);
                }
            }
            if last == 'く' && !self.has_verb(&cur) {
                let mut adj: String = chars[..len - 1].iter().collect();
                adj.push('い');
                if self.has_adj_i(&adj) {
                    return self.canonical_kanji_headword_with_pos(&adj, "形容詞").unwrap_or(adj);
                }
            }
            // De-inflect conjugated OOV adjective lemma (e.g. むずくなって -> むずい)
            if cur.ends_with("くなって") || cur.ends_with("くなった") || cur.ends_with("くなる") {
                let stem = cur
                    .trim_end_matches("くなって")
                    .trim_end_matches("くなった")
                    .trim_end_matches("くなる");
                if !stem.is_empty() {
                    let with_i = format!("{}い", stem);
                    if self.has_adj_i(&with_i) {
                        return self.canonical_kanji_headword_with_pos(&with_i, "形容詞").unwrap_or(with_i);
                    }
                }
            }
        }

        if !has_kanji(&cur) {
            if let Some(kanji_head) = self.unambiguous_hiragana_kanji_headword(&cur) {
                return kanji_head;
            }
            return cur;
        }

        // 2c. Classical/IPADIC Sahen `〜す` lemmas whose JMdict headword is `〜する` (題す -> 題する, 察す -> 察する)
        if last == 'す' && (pos_hint.is_empty() || pos_hint == "動詞") && !self.has_verb(&cur) {
            let suru = format!("{}る", cur);
            if self.has_verb(&suru) {
                return self.canonical_kanji_headword_with_pos(&suru, "動詞").unwrap_or(suru);
            }
        }

        // 3. i-Adjective -く adverbial forms (多く -> 多い, 早く -> 早い, 近く -> 近い, 遠く -> 遠い, 良く -> 良い)
        if last == 'く' && pos_hint != "動詞" && !self.has_verb(&cur) {
            let mut adj: String = chars[..len - 1].iter().collect();
            adj.push('い');
            if self.has_adj_i(&adj) {
                return self.canonical_kanji_headword_with_pos(&adj, "形容詞").unwrap_or(adj);
            }
        }

        // 4. Bare non-lexicalized Verb 連用形 masu-stem unification (e.g. 見つめ -> 見つめる, 調べ -> 調べる).
        //    NEVER collapse lexicalized standalone JMdict nouns (至り = utmost/height of, 祭り = festival,
        //    怒り = anger, 答え = answer, 休み = holiday, 代わり = substitute, 通り = street/way, etc.)
        //    into their underlying verbs — they have distinct meanings, readings, and pitch accents!
        if !cur.starts_with('お')
            && !cur.starts_with('ご')
            && !self.has_verb(&cur)
            && !self.has_adj_i(&cur)
            && !self.has_adj_na(&cur)
            && !self.has_standalone_noun(&cur)
            && matches!(pos_hint, "" | "名詞" | "動詞")
        {
            if matches!(
                last,
                'え' | 'け' | 'げ' | 'せ' | 'ぜ' | 'て' | 'で' | 'ね' | 'べ' | 'め' | 'れ'
                    | 'い' | 'き' | 'ぎ' | 'じ' | 'ち' | 'び' | 'み' | 'り'
            ) {
                let ichidan = format!("{}る", cur);
                if self.has_verb(&ichidan) {
                    return self.canonical_kanji_headword_with_pos(&ichidan, "動詞").unwrap_or(ichidan);
                }
            }
            let godan_u = match last {
                'い' => Some('う'),
                'き' => Some('く'),
                'ぎ' => Some('ぐ'),
                'し' => Some('す'),
                'ち' => Some('つ'),
                'に' => Some('ぬ'),
                'び' => Some('ぶ'),
                'み' => Some('む'),
                'り' => Some('る'),
                _ => None,
            };
            if let Some(u_ch) = godan_u {
                let mut base: String = chars[..len - 1].iter().collect();
                base.push(u_ch);
                if self.has_verb(&base) {
                    return self.canonical_kanji_headword_with_pos(&base, "動詞").unwrap_or(base);
                }
            }
        }

        cur
    }

    fn get_ids(&self, term: &str) -> Vec<u32> {
        let mut out = Vec::new();
        if let Some(ids) = self.kanji_index.get(term) {
            out.extend_from_slice(ids);
        }
        if let Some(ids) = self.kana_index.get(term) {
            for &id in ids {
                if !out.contains(&id) {
                    out.push(id);
                }
            }
        }
        out
    }

    /// Flexible lookup: exact kanji/kana first, same-script elongation collapse, then safe katakana -> hiragana fallback
    /// for katakana-for-emphasis anime dialogue (メシ -> 飯, ウワサ -> 噂, カタクリコ -> 片栗粉, エラい -> 偉い, ブッ殺す -> ぶっ殺す)!
    fn get_ids_flex(&self, term: &str) -> Vec<u32> {
        self.get_ids_flex_opts(term, true)
    }

    fn get_ids_flex_opts(&self, term: &str, allow_kata_to_hira: bool) -> Vec<u32> {
        let mut out = self.get_ids(term);
        if !out.is_empty() {
            return out;
        }
        // 0. Half-width <-> Full-width ASCII normalization (Tシャツ -> Ｔシャツ, A型 -> Ａ型, NG -> ＮＧ)
        if term.chars().any(|c| c.is_ascii_alphanumeric()) {
            let fw: String = term
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() {
                        char::from_u32(c as u32 + 0xFEE0).unwrap_or(c)
                    } else {
                        c
                    }
                })
                .collect();
            if fw != term {
                out = self.get_ids(&fw);
                if !out.is_empty() {
                    return out;
                }
            }
        }
        // 1. Same-script colloquial elongation collapse (ストーップ -> ストップ, ずーっと -> ずっと)
        //    NEVER chain elongation collapse into katakana->hiragana (prevents アービー -> 阿比, カラーゲ -> 絡げ!)
        if let Some(de_elong) = strip_colloq_elongation(term) {
            out = self.get_ids(&de_elong);
            if !out.is_empty() {
                return out;
            }
        }
        // 2. Katakana-for-emphasis -> hiragana normalization
        if allow_kata_to_hira && has_katakana(term) {
            let hira = katakana_to_hiragana_str(term);
            if hira != term {
                let pure_kata = is_pure_katakana(term);
                let char_len = term.chars().count();
                for id in self.get_ids(&hira) {
                    let Some(w) = self.words.get(id as usize) else { continue };
                    if w.senses.iter().all(|s| s.arch_or_obs) {
                        continue;
                    }
                    if pure_kata {
                        // Pure katakana emphasis only resolves to everyday words (common / uk / 5+ char like カタクリコ),
                        // preventing short character names (モイカ, ハオ, ハニ) from colliding with archaic kanji (梅花)!
                        let is_common = w.kana.iter().any(|(t, c, _)| t == &hira && *c)
                            || w.kanji.iter().any(|(_, c, _)| *c);
                        let is_uk = w.senses.iter().any(|s| s.uk);
                        if !is_common && !is_uk && char_len < 5 {
                            continue;
                        }
                    }
                    out.push(id);
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::path::Path;

    #[test]
    fn indexed_search_preserves_japanese_infixes_and_english_fallbacks() {
        let fixture = r#"{
"words": [
{"kanji":[{"text":"国立図書館"}],"kana":[{"text":"こくりつとしょかん"}],"sense":[{"gloss":[{"text":"National Library"}]}]},
{"kanji":[{"text":"図書館"}],"kana":[{"text":"としょかん"}],"sense":[{"gloss":[{"text":"library"}]}]},
{"kanji":[{"text":"図鑑"}],"kana":[{"text":"ずかん"}],"sense":[{"gloss":[{"text":"illustrated dictionary"}]}]}
]
}"#;
        let dict = LocalJmDict::from_reader(fixture.as_bytes());
        let words = |q| dict.search_dictionary(q, &[], None, 36).into_iter()
            .map(|entry| entry.word).collect::<Vec<_>>();
        assert_eq!(words("図書館"), ["図書館", "国立図書館"]);
        assert_eq!(words("書館"), ["図書館", "国立図書館"]);
        assert_eq!(words("LIBR"), ["国立図書館", "図書館"]);
        assert_eq!(words("tional"), ["国立図書館"]);
        assert_eq!(words("natio brary"), ["国立図書館"]);
        assert_eq!(words("dictionary"), ["図鑑"]);
        assert_eq!(words("toshokan"), ["図書館"]);
        assert!(words("図書店").is_empty());
        assert!(words("natio stranger").is_empty());
    }

    #[test]
    fn test_canonical_lemma_identity_lock_and_homophone_safety() {
        let p = Path::new("data/jmdict-eng.json");
        if !p.is_file() {
            return;
        }
        let jm = LocalJmDict::load_from_file(p).expect("load jmdict-eng.json");

        // 1. Self-Identity Lock: canonical kanji words NEVER drift into other headwords across POS hints!
        for w in ["父", "乳", "後", "外", "家", "歳", "本", "降る", "甘い", "悪い", "街", "数", "妻", "子", "左右"] {
            for pos in ["", "名詞", "動詞", "形容詞", "副詞", "助詞"] {
                assert_eq!(
                    jm.canonicalize_lemma(w, pos),
                    w,
                    "word '{}' drifted under pos_hint '{}'",
                    w,
                    pos
                );
            }
        }

        // 2. Same-entry spelling variants STILL unify cleanly
        assert_eq!(jm.canonicalize_lemma("分る", ""), "分かる");
        assert_eq!(jm.canonicalize_lemma("ウワサ", ""), "噂");
        assert_eq!(jm.canonicalize_lemma("うわさ", ""), "噂");
        assert_eq!(jm.canonicalize_lemma("かなえる", ""), "叶える");

        // 3. Ambiguous/usually-kana words are NEVER falsely coerced into kanji homophones
        for kana in ["ちち", "いつ", "さっき", "くれる"] {
            assert_eq!(jm.canonicalize_lemma(kana, ""), kana, "kana '{}' must stay kana", kana);
        }

        // 4. Katakana emphasis チチ must NOT be hijacked by obscure "pole loop on a flag"
        assert_eq!(jm.canonicalize_lemma("チチ", ""), "ちち");

        // 5. Unmarking homophone ちち MUST NOT silently delete 父 from Known, and 父/乳 are distinct entries
        let known: BTreeSet<String> = ["父".to_string()].into_iter().collect();
        assert_eq!(jm.find_known_kanji_alias("ちち", &known), Some("父".to_string()));
        assert_eq!(jm.find_unambiguous_kanji_alias("ちち", &known), None);
        assert!(!jm.are_same_entry_variants("父", "乳"));
        assert!(jm.are_same_entry_variants("分る", "分かる"));
    }
}

