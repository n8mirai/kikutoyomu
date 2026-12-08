use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::Path;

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
    /// Inverted index of lowercase ASCII gloss words -> deduplicated word IDs for O(1) English search.
    en_word_index: HashMap<String, Vec<u32>>,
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
        let reader = BufReader::with_capacity(1 << 20, file);

        let mut dict = LocalJmDict {
            words: Vec::with_capacity(215_000),
            kanji_index: HashMap::with_capacity(220_000),
            kana_index: HashMap::with_capacity(240_000),
            jp_prefix_index: Vec::with_capacity(420_000),
            en_word_index: HashMap::with_capacity(110_000),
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
                for (k, _, _) in &kanji {
                    dict.jp_prefix_index.push((k.clone(), id));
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
        Ok(dict)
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
            // If direct katakana hits have NO common entry (e.g. チチ = obscure "pole loop on a flag"),
            // also include the hiragana reading's entries so common emphasis words (父/乳/etc.) aren't eclipsed!
            if has_katakana(w) && hira != w {
                let any_common_direct = ids.iter().any(|&id| {
                    self.words.get(id as usize).map_or(false, |ent| {
                        !ent.senses.iter().all(|s| s.arch_or_obs)
                            && (ent.kana.iter().any(|(t, c, _)| t == w && *c)
                                || ent.kanji.iter().any(|(t, c, _)| t == w && *c))
                    })
                });
                if !any_common_direct {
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
                let mut common_non_exact_kanji: usize = 0;
                for &id in &ids {
                    let Some(ent) = self.words.get(id as usize) else { continue };
                    if ent.senses.iter().all(|s| s.arch_or_obs) {
                        continue;
                    }
                    let exact_direct = ent.kanji.iter().any(|(t, _, _)| t == w)
                        || ent.kana.iter().any(|(t, _, _)| t == w);
                    let is_common = ent.kana.iter().any(|(t, c, _)| (t == w || t == &hira) && *c)
                        || ent.kanji.iter().any(|(_, c, _)| *c);
                    if exact_direct && is_common {
                        has_common_exact = true;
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
                // If pure-katakana emphasis has NO common katakana entry and 2+ competing common kanji homophones
                // (e.g. チチ -> 父 vs 乳 vs 遅々), normalize to hiragana (ちち) so known-alias lookup matches cleanly!
                if is_pure_katakana(w) && !has_common_exact && common_non_exact_kanji >= 2 && hira != w {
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

    /// Yomitan-grade longest-prefix + MeCab lemma/POS/reading hints + compositional de-inflection + grammatical context ranking,
    /// seamlessly backed by JMnedict for Japanese proper names!
    pub fn lookup(
        &self,
        surface: &str,
        ctx: &str,
        lemma_hint: &str,
        pos_hint: &str,
        names: Option<&LocalNameDict>,
    ) -> Vec<DictEntry> {
        self.lookup_with_reading(surface, ctx, lemma_hint, pos_hint, "", names)
    }

    pub fn lookup_with_reading(
        &self,
        surface: &str,
        ctx: &str,
        lemma_hint: &str,
        pos_hint: &str,
        reading_hint: &str,
        names: Option<&LocalNameDict>,
    ) -> Vec<DictEntry> {
        let lctx = LookupContext {
            surface,
            lemma: lemma_hint,
            pos: pos_hint,
            sub_pos: "",
            reading: reading_hint,
            before: "",
            after: "",
            sentence: "",
            ctx,
            title: "",
        };
        self.lookup_contextual(&lctx, None, names).entries
    }

    /// Context-aware local dictionary lookup (<1ms):
    /// - Enforces verb conjugation-class compatibility (e.g. `して`/`した`/`しない` ONLY matches `為る`, NEVER `刷る`/`擦る`/`掏る`/`剃る`!)
    /// - Eliminates conjugated surface homophone pollution (`下`/`舌`/`市内`/`仕様`/`仕手`/`城`/`白`)
    /// - Uses left+right sentence syntax (`before` + `after`) to filter impossible homophones (even on bare `する`!)
    /// - Integrates JPDB/BCCWJ frequency ranks + pure-kana `uk` calibration + score-gap pruning
    /// - Detects multi-word idioms & `サ変名詞 + する` compounds across left+right token boundaries
    /// - Re-ranks JMdict senses contextually using JMdict `info` triggers + syntactic patterns!
    pub fn lookup_contextual(
        &self,
        lctx: &LookupContext<'_>,
        freq: Option<&FreqStore>,
        names: Option<&LocalNameDict>,
    ) -> LocalLookupOutcome {
        let strip_chars = |c: char| {
            matches!(
                c,
                '。' | '、'
                    | '「'
                    | '」'
                    | '『'
                    | '』'
                    | '！'
                    | '？'
                    | '…'
                    | '・'
                    | '（'
                    | '）'
                    | '.'
                    | ','
                    | '!'
                    | '?'
            )
        };
        let q = lctx.surface.trim().trim_matches(strip_chars);
        let lh = lctx.lemma.trim().trim_matches(strip_chars);
        let pos_hint = lctx.pos.trim();
        let sub_pos_hint = lctx.sub_pos.trim();
        let mut rh_hira = katakana_to_hiragana_str(lctx.reading.trim().trim_matches(strip_chars));
        if q.is_empty() && lh.is_empty() {
            return LocalLookupOutcome::default();
        }
        let q_eff = if q.is_empty() { lh } else { q };
        let before_clean = lctx.before.trim_end();
        let after_raw = if !lctx.after.is_empty() {
            lctx.after.trim_start()
        } else if let Some(rest) = lctx.ctx.trim().strip_prefix(q_eff) {
            rest.trim_start()
        } else {
            ""
        };
        let ctx_clean = if !lctx.ctx.trim().is_empty() {
            lctx.ctx.trim().trim_start_matches(strip_chars)
        } else {
            q_eff
        };
        let search_str = if ctx_clean.starts_with(q_eff) {
            ctx_clean
        } else {
            q_eff
        };
        let search_chars: Vec<char> = search_str.chars().collect();
        let q_len = q_eff.chars().count();
        let max_len = search_chars.len().min(12);

        // Contextual reading disambiguation for high-impact homographs when left/right context is decisive!
        if let Some(ctx_read) = infer_contextual_reading(lh, q_eff, before_clean, after_raw) {
            if rh_hira.is_empty() || matches!(lh, "分" | "方" | "中" | "辛い") {
                rh_hira = ctx_read.to_string();
            }
        }

        // Build lightweight statistical context profile from left+right sentence & media title (<0.2ms):
        // extracts neighbor English gloss stems (Cross-Lingual Lesk), JMdict domain fields, and register cues.
        let ctx_profile = self.build_context_profile(
            before_clean,
            after_raw,
            lctx.sentence,
            lctx.title,
            q_eff,
            lh,
        );

        // Required verb conjugation class from (surface, lemma, pos) — eliminates morphologically impossible homophones!
        let req_vclass = infer_required_verb_class(q_eff, lh, pos_hint);

        // Detect `サ変名詞 + する` (e.g. `爆発` + `する` -> `爆発する`) when hovering `する`!
        let mut matched_phrase: Option<String> = None;
        let mut local_context_hint: Option<String> = None;
        let mut extra_phrase_entry: Option<DictEntry> = None;

        if lh == "する" && !before_clean.is_empty() {
            if let Some((stem, stem_id)) = self.detect_preceding_suru_noun(before_clean) {
                let sw = &self.words[stem_id as usize];
                let short_gloss = sw
                    .senses
                    .iter()
                    .find(|s| !s.arch_or_obs)
                    .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
                    .unwrap_or_default();
                let phrase = format!("{}{}", stem, q_eff);
                matched_phrase = Some(phrase.clone());
                if !short_gloss.is_empty() {
                    local_context_hint = Some(format!("In {} ({}: {})", phrase, stem, short_gloss));
                } else {
                    local_context_hint = Some(format!("Suru-verb with {}", stem));
                }
                let mut pe = self.to_dict_entry_contextual(sw, &stem, "", "名詞", "", before_clean, after_raw, q_eff, &ctx_profile);
                pe.matched_phrase = Some(phrase.clone());
                pe.context_note = Some(format!("Used as suru-verb ({})", phrase));
                extra_phrase_entry = Some(pe);
            }
        }

        // Scan bidirectional multi-word JMdict expressions (e.g. 気がする, 気にする, に関して, 役に立つ, 声をかける, 嘘をつく)
        if matched_phrase.is_none() && (!before_clean.is_empty() || !after_raw.is_empty()) {
            if let Some((phrase_str, expr_id)) = self.scan_contextual_expression(before_clean, q_eff, after_raw) {
                let ew = &self.words[expr_id as usize];
                let e_head = self.canonical_display_word(ew, &phrase_str);
                if e_head != lh && e_head != q_eff {
                    matched_phrase = Some(phrase_str.clone());
                    let short_g = ew
                        .senses
                        .iter()
                        .find(|s| !s.arch_or_obs)
                        .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
                        .unwrap_or_default();
                    if !short_g.is_empty() {
                        local_context_hint = Some(format!("Expression {}: {}", e_head, short_g));
                    }
                    let mut pe = self.to_dict_entry_contextual(ew, &e_head, "", "表現", "", before_clean, after_raw, q_eff, &ctx_profile);
                    pe.matched_phrase = Some(phrase_str);
                    extra_phrase_entry = Some(pe);
                }
            }
        }

        // Pass 0 (Parser-Anchored Contextual Mode): Honor the parser's resolved (lemma, pos, reading) FIRST
        // with morphological compatibility, syntactic disambiguation, and frequency calibration!
        let mut best_scores: HashMap<u32, i32> = HashMap::new();
        let mut used_suru_filter = false;
        if !lh.is_empty() {
            // Normalize casual spoken particle spellings (ていう -> っていう, ねー/ねぇ[助詞] -> ね, なー/なぁ[助詞] -> な)
            let prt_alias: Option<&str> = if pos_hint == "助詞" {
                match lh {
                    "ていう" => Some("っていう"),
                    "ねー" | "ねぇ" | "ねえ" => Some("ね"),
                    "なー" | "なぁ" | "なあ" => Some("な"),
                    "よー" | "よぉ" => Some("よ"),
                    "さー" | "さぁ" => Some("さ"),
                    _ => None,
                }
            } else {
                None
            };
            let lh_eff = prt_alias.unwrap_or(lh);
            let is_conjugated_pred = !q.is_empty()
                && q != lh_eff
                && matches!(pos_hint, "動詞" | "形容詞");

            // Score `lh_eff` first; ONLY also search raw surface `q` when it's NOT a conjugated verb/i-adj
            // (prevents `した`->下/舌, `しない`->市内/竹刀, `しよう`->仕様/使用, `して`->仕手, `しろ`->城/白, `し`->死/市!)
            let mut exact_terms: Vec<(&str, i32)> = vec![(lh_eff, 145)];
            if !q.is_empty() && q != lh_eff && prt_alias.is_none() && !is_conjugated_pred {
                exact_terms.push((q, 45));
            }

            for (term, base_bonus) in exact_terms {
                let t_kana = is_pure_kana(term);
                let t_kanji = has_kanji(term);
                let t_hira = katakana_to_hiragana_str(term);
                let ids = self.get_ids_flex(term);
                // Check if any entry in `ids` satisfies `req_vclass` (so we never drop all candidates on an irregular edge case!)
                let any_vclass_ok = req_vclass == RequiredVerbClass::Any
                    || ids.iter().any(|&id| {
                        let w = &self.words[id as usize];
                        let ap: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
                        verb_class_matches(req_vclass, &ap)
                    });

                for id in ids {
                    let w = &self.words[id as usize];
                    let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();

                    // Hard morphological conjugation-class guard!
                    if term == lh_eff && any_vclass_ok && !verb_class_matches(req_vclass, &all_pos) {
                        continue;
                    }

                    // Syntactic `する` disambiguation even on bare dictionary form `する`!
                    let mut suru_domain_bonus: i32 = 0;
                    if term == "する" && (pos_hint.is_empty() || pos_hint == "動詞") {
                        let is_vs_i = all_pos.iter().any(|p| p == "vs-i");
                        let is_v5r = all_pos.iter().any(|p| p.starts_with("v5r"));
                        if is_v5r && !is_vs_i {
                            used_suru_filter = true;
                            if let Some(bonus) = suru_context_godan_bonus(w, q_eff, before_clean, after_raw, matched_phrase.is_some()) {
                                suru_domain_bonus = bonus;
                            } else {
                                continue;
                            }
                        }
                    }

                    let mut sc: i32 = base_bonus + suru_domain_bonus;
                    let exact_kanji = w.kanji.iter().find(|(t, _, _)| t == term);
                    let exact_kana = w.kana.iter().find(|(t, _, _)| t == term || t == &t_hira);
                    if let Some((_, common, rare)) = exact_kanji {
                        sc += 80 + if *common { 34 } else { 0 } - if *rare { 35 } else { 0 };
                    } else if let Some((_, common, rare)) = exact_kana {
                        sc += (if t_kana { 76 } else { 30 }) + if *common { 34 } else { 0 } - if *rare { 35 } else { 0 };
                    }
                    // Primary kana headword match (so `て` beats `って` [alt kana て], `じゃ` beats `じゃあ`!)
                    if t_kana && w.kana.first().map(|(r, _, _)| r == term || r == &t_hira).unwrap_or(false) {
                        sc += 34;
                    }
                    // Direct match with canonical display word guarantees 100% Parser <-> Dict parity!
                    let canon_w = self.canonical_display_word(w, term);
                    if term == lh && canon_w == lh {
                        sc += 36;
                    }
                    // Contextual reading match (disambiguates homographs like 誘う[いざなう vs さそう], 開く[あく vs ひらく], 辛い[つらい vs からい], 分[ぶん vs ふん]!)
                    if term == lh_eff && !rh_hira.is_empty() && w.kana.iter().any(|(r, _, _)| r == &rh_hira) {
                        sc += 58;
                    } else if t_kana && w.kana.iter().any(|(r, _, _)| r == &t_hira) {
                        sc += 22;
                    }
                    let any_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                    if any_common {
                        sc += 24;
                    }
                    let has_uk = w.senses.iter().any(|s| s.uk);
                    if t_kana && has_uk {
                        sc += 42;
                    } else if t_kana && !w.kanji.is_empty() {
                        // Pure-kana surface matching a word normally written in kanji (not `uk`) gets penalized!
                        let kana_is_common = exact_kana.map(|(_, c, _)| *c).unwrap_or(false);
                        sc -= if kana_is_common { 22 } else { 52 };
                    }
                    if t_kana && w.kanji.is_empty() && all_pos.iter().any(|p| p == "prt" || p == "exp" || p == "conj") {
                        sc += 28;
                    }
                    if t_kanji && exact_kanji.is_some() {
                        sc += 20;
                    }
                    if w.senses.iter().all(|s| s.arch_or_obs) {
                        sc -= 60;
                    }
                    // Multi-corpus frequency calibration (JPDB + BCCWJ)!
                    if let Some(fs) = freq {
                        let prim_r = w.kana.first().map(|x| x.0.as_str()).unwrap_or("");
                        sc += freq_rank_bonus(fs, &canon_w, prim_r, t_kana);
                    }
                    // Transitivity (`vt` vs `vi`) syntactic likelihood on verbs
                    if pos_hint == "動詞" || is_verb_pos(&all_pos) {
                        let has_vt = all_pos.iter().any(|p| p == "vt");
                        let has_vi = all_pos.iter().any(|p| p == "vi");
                        if ctx_profile.before_ends_wo {
                            if has_vt {
                                sc += 16;
                            } else if has_vi {
                                sc -= 14;
                            }
                        } else if ctx_profile.before_ends_ga && term != "する" {
                            if has_vi && !has_vt {
                                sc += 10;
                            }
                        }
                    }
                    // Statistical Cross-Lingual Lesk & JMdict Domain Field semantic feedback
                    // (promotes the candidate entry whose senses best match surrounding sentence words!)
                    if !ctx_profile.is_empty() && !w.senses.iter().all(|s| s.arch_or_obs) {
                        let best_sem = w
                            .senses
                            .iter()
                            .filter(|s| !s.arch_or_obs)
                            .map(|s| score_sense_lesk_and_field(s, &ctx_profile))
                            .max()
                            .unwrap_or(0)
                            .clamp(0, 48);
                        sc += best_sem;
                    }
                    sc += pos_hint_bonus(pos_hint, &all_pos);
                    let prev = best_scores.entry(id).or_insert(i32::MIN);
                    if sc > *prev {
                        *prev = sc;
                    }
                }
            }
            // Honorific お/ご prefix fallback when polite compound isn't listed separately in JMdict
            if best_scores.is_empty() {
                let stem_opt = lh.strip_prefix('お').or_else(|| lh.strip_prefix('ご'));
                if let Some(stem) = stem_opt {
                    if !stem.is_empty() && (stem.chars().count() >= 2 || has_kanji(stem)) {
                        for id in self.get_ids_flex(stem) {
                            let w = &self.words[id as usize];
                            if w.senses.iter().all(|s| s.arch_or_obs) {
                                continue;
                            }
                            let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
                            let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
                            let sc = 180 + if is_common { 30 } else { 0 } + pos_hint_bonus(pos_hint, &all_pos);
                            let prev = best_scores.entry(id).or_insert(i32::MIN);
                            if sc > *prev {
                                *prev = sc;
                            }
                        }
                    }
                }
            }
            // De-inflected lookup of exact surface (without crossing into the next word)
            if best_scores.is_empty() && !q.is_empty() {
                let q_chars: Vec<char> = q.chars().collect();
                best_scores = self.score_range(&q_chars, q_chars.len(), q_chars.len(), q_chars.len(), pos_hint, &rh_hira, true, &strip_chars);
            }
            // Spoken ai/oi -> ee i-adj contraction fallback (e.g. うるせぇ, ヤベえ, すげえ)
            if best_scores.is_empty() && !q.is_empty() {
                let q_trim = q.trim_end_matches(|c| matches!(c, 'え' | 'ぇ' | 'ー' | '〜' | '～'));
                if let Some(adj_base) = self.match_adj_ee_contraction(q_trim) {
                    for id in self.get_ids_flex(&adj_base) {
                        best_scores.insert(id, 220);
                    }
                }
            }
            // If MeCab gave us a proper noun (e.g. 中山, 岡部) not in JMdict, resolve via JMnedict immediately!
            if best_scores.is_empty() {
                if let Some(nd) = names {
                    let hits = nd.lookup_exact(lh);
                    if !hits.is_empty() {
                        return LocalLookupOutcome {
                            entries: hits,
                            matched_phrase,
                            local_context_hint,
                            low_confidence: false,
                            needs_context_ai: lctx.sentence.chars().count() >= 4,
                        };
                    }
                    if !q.is_empty() && q != lh {
                        let hits2 = nd.lookup_exact(q);
                        if !hits2.is_empty() {
                            return LocalLookupOutcome {
                                entries: hits2,
                                matched_phrase,
                                local_context_hint,
                                low_confidence: false,
                                needs_context_ai: lctx.sentence.chars().count() >= 4,
                            };
                        }
                    }
                }
            }
        }

        // Pass 1 (Compound / De-inflection Scan across `ctx` at >= q_len):
        if best_scores.is_empty() {
            best_scores = self.score_range(&search_chars, q_len, max_len, q_len, pos_hint, &rh_hira, true, &strip_chars);
        }

        // Pass 2: JMnedict spans, then meaningful sub-prefix (>= 2 chars ONLY)
        if best_scores.is_empty() {
            if let Some(nd) = names {
                let name_hits = nd.lookup_span(&search_chars, q_len, max_len, &strip_chars);
                if !name_hits.is_empty() {
                    return LocalLookupOutcome {
                        entries: name_hits,
                        matched_phrase,
                        local_context_hint,
                        low_confidence: false,
                        needs_context_ai: lctx.sentence.chars().count() >= 4,
                    };
                }
            }
            let allow_sub = if is_pure_katakana(q_eff) { q_len >= 8 } else { q_len > 2 };
            if allow_sub {
                let min_sub = if is_pure_katakana(q_eff) { 4 } else { 2 };
                best_scores = self.score_range(&search_chars, min_sub, q_len - 1, q_len, pos_hint, &rh_hira, false, &strip_chars);
            }
        }

        let mut ranked: Vec<(i32, u32, u32)> = best_scores
            .into_iter()
            .map(|(id, mut sc)| {
                let mut rank = u32::MAX;
                if let Some(fs) = freq {
                    let w = &self.words[id as usize];
                    let head = w
                        .kanji
                        .first()
                        .map(|(t, _, _)| t.as_str())
                        .or_else(|| w.kana.first().map(|(t, _, _)| t.as_str()))
                        .unwrap_or("");
                    let read = w.kana.first().map(|(t, _, _)| t.as_str()).unwrap_or("");
                    let is_uk = w.senses.iter().any(|s| s.uk) || w.kanji.is_empty();
                    rank = fs.headword_rank(head, read, is_uk);
                    if rank <= 500 {
                        sc += 28;
                    } else if rank <= 2_000 {
                        sc += 20;
                    } else if rank <= 6_000 {
                        sc += 12;
                    } else if rank <= 15_000 {
                        sc += 6;
                    } else if rank <= 40_000 {
                        sc += 2;
                    }
                }
                (sc, rank, id)
            })
            .collect();
        ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)).then_with(|| a.2.cmp(&b.2)));

        // Smart score-gap pruning: drop irrelevant low-scoring homophones instead of polluting the popup!
        let top_score = ranked.first().map(|x| x.0).unwrap_or(0);
        let top_is_strong_common = ranked.first().map_or(false, |&(_, _, id)| {
            let w = &self.words[id as usize];
            w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1) || w.senses.iter().any(|s| s.uk)
        });
        let pruned_ranked: Vec<(i32, u32)> = ranked
            .into_iter()
            .enumerate()
            .filter(|&(idx, (sc, _rank, id))| {
                if idx == 0 {
                    return true;
                }
                // Never show far-below homophones (e.g. 野老 under ところ, 刷る/擦る under する, archaic kanji under kana words)
                if sc < top_score - 82 {
                    return false;
                }
                if top_is_strong_common && is_pure_kana(q_eff) {
                    let w = &self.words[id as usize];
                    let is_comm = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                    let is_uk = w.senses.iter().any(|s| s.uk);
                    if !is_comm && !is_uk {
                        return false;
                    }
                    if w.senses.iter().all(|s| s.arch_or_obs) {
                        return false;
                    }
                }
                true
            })
            .take(4)
            .map(|(_, (sc, _rank, id))| (sc, id))
            .collect();

        // Low-confidence detection: pure-kana token whose ONLY JMdict match is a rare/unranked non-uk kanji homophone
        // (e.g. a shattered fragment like `わかん` -> `和姦`/`和漢`, or `ござい` -> `五罪`)!
        let low_confidence = if let Some(&(_, top_id)) = pruned_ranked.first() {
            let w = &self.words[top_id as usize];
            let pure_kana_q = is_pure_kana(q_eff) && !has_kanji(lh);
            let any_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
            let any_uk = w.senses.iter().any(|s| s.uk);
            let has_common_freq = freq
                .and_then(|fs| {
                    let cw = self.canonical_display_word(w, q_eff);
                    let pr = w.kana.first().map(|x| x.0.as_str()).unwrap_or("");
                    fs.lookup(&cw, pr).and_then(|wf| match (wf.jpdb, wf.bccwj) {
                        (Some(j), Some(b)) => Some(j.min(b)),
                        (Some(j), None) => Some(j),
                        (None, Some(b)) => Some(b),
                        (None, None) => None,
                    })
                })
                .map(|r| r <= 18_000)
                .unwrap_or(false);
            pure_kana_q && !any_common && !any_uk && !w.kanji.is_empty() && !has_common_freq
        } else {
            true
        };

        let pref_read = if !rh_hira.is_empty() {
            rh_hira.as_str()
        } else {
            ""
        };
        let q_hira_opt = if is_pure_kana(q_eff) { katakana_to_hiragana_str(q_eff) } else { String::new() };
        let eff_read = if !pref_read.is_empty() { pref_read } else { q_hira_opt.as_str() };

        let mut out: Vec<DictEntry> = pruned_ranked
            .into_iter()
            .map(|(_sc, id)| {
                self.to_dict_entry_contextual(
                    &self.words[id as usize],
                    q_eff,
                    eff_read,
                    pos_hint,
                    sub_pos_hint,
                    before_clean,
                    after_raw,
                    q_eff,
                    &ctx_profile,
                )
            })
            .collect();

        // Derive local syntactic hint for top entry if not already set by a matched phrase
        if local_context_hint.is_none() {
            if let Some(top) = out.first() {
                if let Some(ref cn) = top.context_note {
                    local_context_hint = Some(cn.clone());
                }
            }
        }

        // Attach detected multi-word idiom / suru-verb compound cleanly WITHOUT overriding the parsed token!
        // Always keep the parser-resolved word strictly at index 0 unless it had no JMdict entry (fallback only).
        if let Some(pe) = extra_phrase_entry {
            if !out.iter().any(|e| e.word == pe.word && e.reading == pe.reading) {
                if let Some(first) = out.first_mut() {
                    if matched_phrase.is_some() {
                        first.matched_phrase = matched_phrase.clone();
                        if first.context_note.is_none() {
                            first.context_note = local_context_hint.clone();
                        }
                    }
                    out.insert(1, pe);
                } else {
                    out.insert(0, pe);
                }
            }
        } else if let Some(ref mp) = matched_phrase {
            if let Some(first) = out.first_mut() {
                first.matched_phrase = Some(mp.clone());
            }
        }

        // If JMnedict also has an exact proper-name match for a 2+ char kanji surface, append as an extra sense
        if q_len >= 2 && has_kanji(q_eff) && out.len() < 4 && !used_suru_filter {
            if let Some(nd) = names {
                if let Some(n_entry) = nd.lookup_exact(q_eff).into_iter().next() {
                    if !out.iter().any(|e| e.word == n_entry.word && e.reading == n_entry.reading) {
                        out.push(n_entry);
                    }
                }
            }
        }

        let has_sentence = lctx.sentence.chars().count() >= 4
            || (before_clean.chars().count() + after_raw.chars().count()) >= 3;
        let top_sense_count = out.first().map(|e| e.senses.len()).unwrap_or(0);
        let needs_context_ai = has_sentence
            && (low_confidence
                || out.is_empty()
                || top_sense_count >= 2
                || out.len() >= 2
                || is_pure_kana(q_eff)
                || matched_phrase.is_some()
                || has_kanji(q_eff));

        LocalLookupOutcome {
            entries: out,
            matched_phrase,
            local_context_hint,
            low_confidence,
            needs_context_ai,
        }
    }

    /// Detects a `サ変接続` noun immediately preceding `する` in `before` (e.g. `爆発` in `爆発するよね`).
    fn detect_preceding_suru_noun(&self, before: &str) -> Option<(String, u32)> {
        let trimmed = before.trim_end();
        if trimmed.is_empty() {
            return None;
        }
        let chars: Vec<char> = trimmed.chars().collect();
        let n = chars.len();
        let max_w = n.min(6);
        for wlen in (1..=max_w).rev() {
            let sub: String = chars[n - wlen..].iter().collect();
            if sub.chars().any(|c| {
                c.is_whitespace()
                    || matches!(c, '。' | '、' | '！' | '？' | '「' | '」' | '（' | '）' | 'を' | 'が' | 'に' | 'は' | 'で' | 'と' | 'の' | 'も' | 'へ')
            }) {
                continue;
            }
            // Require at least one kanji or katakana (prevents stealing bare hiragana adverbs/particles)
            if !has_kanji(&sub) && !has_katakana(&sub) {
                continue;
            }
            for id in self.get_ids(&sub) {
                let w = &self.words[id as usize];
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                let has_vs = w.senses.iter().any(|s| s.pos.iter().any(|p| p == "vs"));
                if has_vs {
                    return Some((sub, id));
                }
            }
        }
        None
    }

    /// Scans across `before + surface + after` for genuine JMdict multi-word idioms & grammatical expressions
    /// (e.g. `気がする`, `気にする`, `に関して`, `役に立つ`, `声をかける`, `嘘をつく`, `に違いない`).
    fn scan_contextual_expression(&self, before: &str, surface: &str, after: &str) -> Option<(String, u32)> {
        let b_chars: Vec<char> = before.chars().collect();
        let s_chars: Vec<char> = surface.chars().collect();
        let a_chars: Vec<char> = after.chars().collect();
        let s_len = s_chars.len();
        if s_len == 0 || s_len > 8 {
            return None;
        }
        let max_l = b_chars.len().min(6);
        let max_r = a_chars.len().min(6);
        let mut best: Option<(i32, String, u32)> = None;

        for l in 0..=max_l {
            let left_slice = &b_chars[b_chars.len() - l..];
            // Don't start an expression inside punctuation or whitespace
            if left_slice.iter().any(|&c| {
                c.is_whitespace() || matches!(c, '。' | '、' | '「' | '」' | '！' | '？' | '…' | '（' | '）')
            }) {
                continue;
            }
            for r in 0..=max_r {
                if l == 0 && r == 0 {
                    continue;
                }
                let total_len = l + s_len + r;
                if !(3..=10).contains(&total_len) {
                    continue;
                }
                let right_slice = &a_chars[..r];
                if right_slice.iter().any(|&c| {
                    c.is_whitespace() || matches!(c, '。' | '、' | '「' | '」' | '！' | '？' | '…' | '（' | '）')
                }) {
                    continue;
                }
                // Never synthesize a false "expression" from bare verb + trailing progressive/polite auxiliary
                // (e.g. `して` + `いる` must NEVER de-inflect into `知る`!). Multi-word idioms must add real lexical content!
                if l == 0 {
                    let r_str: String = right_slice.iter().collect();
                    if matches!(
                        r_str.as_str(),
                        "いる" | "いた" | "いて" | "いない" | "います" | "いました"
                            | "る" | "た" | "て" | "ない" | "ます" | "ました" | "ません"
                            | "よ" | "ね" | "な" | "か" | "わ" | "ぞ" | "ぜ" | "さ"
                    ) {
                        continue;
                    }
                }
                let mut span = String::with_capacity(total_len * 3);
                for &c in left_slice { span.push(c); }
                for &c in &s_chars { span.push(c); }
                for &c in right_slice { span.push(c); }

                // Must cross an internal grammatical glue char (に/が/を/と/の/て/で/は/も) OR be an explicit `exp`
                let has_internal_glue = span.chars().skip(1).take(total_len.saturating_sub(2)).any(|c| {
                    matches!(c, 'に' | 'が' | 'を' | 'と' | 'の' | 'て' | 'で' | 'は' | 'も' | 'く')
                });

                // Check exact form and conjugated verb/adj forms of `span`
                for (cand, mode, kind) in deinflect_multi(&span) {
                    if !matches!(mode, DeinflectMode::Exact | DeinflectMode::Conjugated) {
                        continue;
                    }
                    // Multi-word idiom candidates must be >= 3 chars (never collapse `している` into 2-char `しる`!)
                    if cand.chars().count() < 3 {
                        continue;
                    }
                    for id in self.get_ids(&cand) {
                        let w = &self.words[id as usize];
                        if w.senses.iter().all(|s| s.arch_or_obs) {
                            continue;
                        }
                        let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
                        if mode == DeinflectMode::Conjugated {
                            let ok = match kind {
                                DeinflectKind::Verb => is_main_verb_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::VerbIchidan => is_ichidan_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::VerbGodan => is_godan_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::AdjI => is_adj_i_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::None => true,
                            };
                            if !ok {
                                continue;
                            }
                        }
                        let is_exp = all_pos.iter().any(|p| p == "exp");
                        let is_real_verb = is_main_verb_pos(&all_pos);
                        let is_pure_suru_noun = is_noun_pos(&all_pos) && !is_real_verb && !is_exp;
                        if is_pure_suru_noun {
                            continue;
                        }
                        if !is_exp && !has_internal_glue {
                            continue;
                        }
                        // Never match a plain non-expression noun that accidentally starts/ends with a loose particle
                        if !is_exp && is_noun_pos(&all_pos) && !is_real_verb && !is_adj_i_pos(&all_pos) {
                            continue;
                        }
                        // A pure-kana multi-word span MUST match a genuine kana/uk expression — NEVER a kanji compound homophone like `して+い` -> `指定`!
                        let span_is_pure_kana = is_pure_kana(&span);
                        let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
                        let is_uk = w.senses.iter().any(|s| s.uk);
                        if span_is_pure_kana && !w.kanji.is_empty() && !is_uk && !is_exp {
                            continue;
                        }
                        if span_is_pure_kana && !w.kanji.is_empty() && !is_uk && !w.kana.iter().any(|(t, c, _)| t == &cand && *c) {
                            continue;
                        }
                        // JMdict leaves many iconic kanji+particle `exp` idioms (`気にする`, `気がする`, `気になる`, `声をかける`, `嘘をつく`)
                        // without a `common` flag — allow non-archaic kanji `exp` spans with internal glue!
                        let allow_unflagged_exp = is_exp && !span_is_pure_kana && has_internal_glue;
                        if !is_common && !is_uk && !allow_unflagged_exp {
                            continue;
                        }
                        // Require the expression to genuinely span across a token boundary (not start with bare case particle unless `に〜` like に関して/について/によって!)
                        if l > 0 {
                            let first_c = left_slice[0];
                            if matches!(first_c, 'が' | 'を' | 'は' | 'も' | 'の' | 'へ') {
                                continue;
                            }
                            if first_c == 'に' && !matches!(
                                cand.as_str(),
                                "に関して" | "に関する" | "について" | "によって" | "による" | "にとって" | "に対して" | "に対する"
                                    | "において" | "における" | "にかけて" | "に限らず" | "に違いない" | "に決まっている" | "に過ぎない"
                                    | "にすぎない" | "にわたって" | "につれて" | "にしたがって" | "に応じて" | "に比べて" | "に反して"
                            ) {
                                continue;
                            }
                        }
                        let sc = (total_len as i32 * 25)
                            + if is_exp { 60 } else { 30 }
                            + if is_common { 40 } else { 0 }
                            + if is_uk { 20 } else { 0 }
                            + if mode == DeinflectMode::Exact { 18 } else { 0 };
                        if best.as_ref().map_or(true, |b| sc > b.0) {
                            best = Some((sc, span.clone(), id));
                        }
                    }
                }
            }
        }
        best.map(|(_, s, id)| (s, id))
    }

    fn score_range(
        &self,
        search_chars: &[char],
        min_len: usize,
        max_len: usize,
        q_len: usize,
        pos_hint: &str,
        reading_hint_hira: &str,
        allow_kata_to_hira: bool,
        strip_chars: &dyn Fn(char) -> bool,
    ) -> HashMap<u32, i32> {
        let mut best_scores: HashMap<u32, i32> = HashMap::new();

        for len in (min_len..=max_len).rev() {
            let sub: String = search_chars[..len].iter().collect();
            if sub.chars().any(strip_chars) {
                continue;
            }
            let after: String = search_chars[len..].iter().collect();
            let sub_is_kana = is_pure_kana(&sub);
            let sub_has_kanji = has_kanji(&sub);
            let verb_after = is_verb_continuation(&after);

            // Check exact form + all compositional de-inflected forms of `sub`
            let cands = deinflect_multi(&sub);
            for (cand, deinf_mode, expect_kind) in cands {
                let ids = self.get_ids_flex_opts(&cand, allow_kata_to_hira);
                if ids.is_empty() {
                    continue;
                }
                let cand_hira = katakana_to_hiragana_str(&cand);
                for id in ids {
                    let w = &self.words[id as usize];
                    let all_pos: Vec<String> = w
                        .senses
                        .iter()
                        .flat_map(|s| s.pos.iter().cloned())
                        .collect();
                    let is_v = is_verb_pos(&all_pos);
                    let is_v1 = is_ichidan_pos(&all_pos);
                    let is_v5 = is_godan_pos(&all_pos);
                    let is_n = is_noun_pos(&all_pos);
                    let is_vs = is_suru_pos(&all_pos);
                    let is_ai = is_adj_i_pos(&all_pos);
                    let is_ana = is_adj_na_pos(&all_pos);

                    if deinf_mode != DeinflectMode::Exact {
                        match expect_kind {
                            DeinflectKind::Verb if !is_v => continue,
                            DeinflectKind::VerbIchidan if !is_v1 => continue,
                            DeinflectKind::VerbGodan if !is_v5 => continue,
                            DeinflectKind::AdjI if !is_ai => continue,
                            DeinflectKind::None => {}
                            _ => {}
                        }
                    }

                    // Score this match!
                    let mut sc: i32 = 0;

                    // 1. Span length in actual sentence (longer real compound/verb wins!)
                    sc += (len as i32) * 32;
                    if len == q_len {
                        sc += 18;
                    }

                    // 2. Exact kanji/kana form quality
                    let exact_kanji = w.kanji.iter().find(|(t, _, _)| t == &cand);
                    let exact_kana = w.kana.iter().find(|(t, _, _)| t == &cand || t == &cand_hira);
                    if let Some((_, common, rare)) = exact_kanji {
                        sc += 80;
                        if *common {
                            sc += 34;
                        }
                        if *rare {
                            sc -= 35;
                        }
                    } else if let Some((_, common, rare)) = exact_kana {
                        sc += if sub_is_kana { 76 } else { 30 };
                        if sub_is_kana {
                            let is_primary_read = w
                                .kana
                                .first()
                                .map(|(r, _, _)| r == &cand || r == &cand_hira)
                                .unwrap_or(false);
                            if is_primary_read {
                                sc += 14;
                            } else {
                                sc -= 14;
                            }
                        }
                        if *common {
                            sc += 34;
                        }
                        if *rare {
                            sc -= 35;
                        }
                    }

                    // Contextual reading boost
                    if !reading_hint_hira.is_empty() && w.kana.iter().any(|(r, _, _)| r == reading_hint_hira) {
                        sc += 42;
                    }

                    let any_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                    if any_common {
                        sc += 24;
                    }

                    let uk = w.senses.iter().any(|s| s.uk);
                    if sub_is_kana && uk {
                        sc += 30;
                    }
                    if sub_has_kanji && exact_kanji.is_some() {
                        sc += 20;
                    }

                    if w.senses.iter().all(|s| s.arch_or_obs) {
                        sc -= 45;
                    }
                    // Penalize classical Nidan/Yodan/archaic POS verbs (e.g. `v2a-s` 得る[うる]) vs modern spoken verbs (`v5r` 売る)
                    if all_pos.iter().any(|p| p.starts_with("v2") || p.starts_with("v4") || p == "adj-ku" || p == "adj-shiku")
                        && !all_pos.iter().any(|p| p.starts_with("v1") || p.starts_with("v5") || p == "adj-i")
                    {
                        sc -= 28;
                    }
                    sc += pos_hint_bonus(pos_hint, &all_pos);

                    // 3. Grammatical context sensitivity!
                    let noun_after = after.starts_with('の')
                        || after.starts_with('を')
                        || after.starts_with('が')
                        || after.starts_with('は')
                        || after.starts_with('へ')
                        || after.starts_with('で')
                        || after.starts_with('に')
                        || after.starts_with('も')
                        || after.starts_with("です")
                        || after.starts_with("だ");

                    match deinf_mode {
                        DeinflectMode::Conjugated => {
                            // Guard short 2-char pure-kana queries (e.g. まえ -> 前, わけ -> 訳) from being hijacked
                            // by speculative godan imperative deinflections (舞う -> まえ, 湧く -> わけ)!
                            if sub_is_kana && len <= 2 && !verb_after {
                                sc += 26;
                            } else {
                                sc += 44;
                            }
                        }
                        DeinflectMode::ColloqAux => {
                            sc += 20;
                        }
                        DeinflectMode::Stem => {
                            if verb_after {
                                sc += 30;
                            } else if noun_after {
                                sc -= 46;
                            } else {
                                sc -= 34;
                            }
                        }
                        DeinflectMode::Exact => {
                            if !verb_after {
                                sc += 58;
                            }
                            if verb_after {
                                if is_v {
                                    sc += 35;
                                } else if is_n && !is_vs {
                                    sc -= 30;
                                }
                            } else if after.starts_with("する")
                                || after.starts_with("し")
                                || after.starts_with("さ")
                                || after.starts_with("でき")
                            {
                                if is_vs {
                                    sc += 42;
                                }
                            } else if noun_after {
                                if is_n {
                                    sc += 36;
                                }
                            } else if after.starts_with('な') {
                                if is_ana {
                                    sc += 32;
                                }
                            } else if after.starts_with('く') || after.starts_with("かった") {
                                if is_ai {
                                    sc += 30;
                                }
                            }
                        }
                    }

                    let prev = best_scores.entry(id).or_insert(i32::MIN);
                    if sc > *prev {
                        *prev = sc;
                    }
                }
            }
        }
        best_scores
    }

    /// Builds a fast (<0.2ms) statistical context profile from left+right sentence & media title:
    /// scans surrounding Japanese content words via longest-match in JMdict to build an IDF-damped
    /// English semantic bag (Cross-Lingual Lesk), a JMdict `field` domain vector, and register cues.
    fn build_context_profile(
        &self,
        before: &str,
        after: &str,
        sentence: &str,
        title: &str,
        target_surface: &str,
        target_lemma: &str,
    ) -> ContextProfile {
        let mut prof = ContextProfile::default();
        let b_trim = before.trim_end();
        prof.before_ends_wo = b_trim.ends_with('を');
        prof.before_ends_ga = b_trim.ends_with('が');
        prof.before_ends_ni = b_trim.ends_with('に');
        prof.before_ends_te = b_trim.ends_with('て') || b_trim.ends_with('で');

        let full_sent = if !sentence.is_empty() {
            sentence.to_string()
        } else {
            format!("{}{}{}", before, target_surface, after)
        };
        prof.colloquial_register = [
            "ねえ", "ねぇ", "ねー", "じゃん", "っす", "だろ", "だよ", "よね", "かな",
            "マジ", "ヤバ", "わけ", "って", "ちゃう", "てる", "でる", "わかん",
        ]
        .iter()
        .any(|m| full_sent.contains(m));

        // Direct Latin / katakana high-signal domain tokens (e.g. Elden Ring, RPG, DPS, HP, MP, FPS)
        let title_and_sent = format!("{} {}", full_sent, title);
        let ts_lower = title_and_sent.to_ascii_lowercase();
        let gaming_hits = [
            "エルデンリング", "elden ring", "ダークソウル", "モンハン", "ポケモン", "ゼノブレイド",
            "ゼルダ", "ファイナルファンタジー", "rpg", "fps", "dps", "hp", "mp", "ステータス",
            "スキル", "ボス", "ダメージ", "装備", "レベル", "ゲーム", "武器", "攻略", "検証",
        ]
        .iter()
        .filter(|k| ts_lower.contains(**k))
        .count();
        if gaming_hits > 0 {
            let gw = (gaming_hits as f32 * 0.75).min(2.2);
            *prof.fields.entry("vidg".to_string()).or_insert(0.0) += gw;
            *prof.fields.entry("mil".to_string()).or_insert(0.0) += gw * 0.65;
            *prof.en_terms.entry("firepower".to_string()).or_insert(0.0) += gw * 0.55;
        }

        let mut seen_words: HashSet<String> = HashSet::new();
        if !target_surface.is_empty() {
            seen_words.insert(target_surface.to_string());
        }
        if !target_lemma.is_empty() {
            seen_words.insert(target_lemma.to_string());
        }

        // Helper: scan a text span via longest-match JMdict lookup and harvest gloss stems & fields
        let mut harvest_span = |text: &str, base_weight: f32, reverse_near: bool, budget: usize| {
            let chars: Vec<char> = text.chars().collect();
            let n = chars.len();
            if n == 0 {
                return;
            }
            let mut harvested = 0usize;
            if reverse_near {
                let mut end = n;
                while end > 0 && harvested < budget {
                    let mut matched_len = 0usize;
                    let max_l = end.min(6);
                    for l in (1..=max_l).rev() {
                        let slice = &chars[end - l..end];
                        if !is_context_candidate_slice(slice) {
                            continue;
                        }
                        let sub: String = slice.iter().collect();
                        if let Some(w) = self.pick_context_word_entry(&sub) {
                            matched_len = l;
                            if seen_words.insert(sub) {
                                let dist = n - end;
                                let prox = if dist <= 8 { 1.45 } else { 1.0 };
                                prof.absorb_word(w, base_weight * prox);
                                harvested += 1;
                            }
                            break;
                        }
                    }
                    end = end.saturating_sub(matched_len.max(1));
                }
            } else {
                let mut start = 0usize;
                while start < n && harvested < budget {
                    let mut matched_len = 0usize;
                    let max_l = (n - start).min(6);
                    for l in (1..=max_l).rev() {
                        let slice = &chars[start..start + l];
                        if !is_context_candidate_slice(slice) {
                            continue;
                        }
                        let sub: String = slice.iter().collect();
                        if let Some(w) = self.pick_context_word_entry(&sub) {
                            matched_len = l;
                            if seen_words.insert(sub) {
                                let prox = if start <= 8 { 1.45 } else { 1.0 };
                                prof.absorb_word(w, base_weight * prox);
                                harvested += 1;
                            }
                            break;
                        }
                    }
                    start += matched_len.max(1);
                }
            }
        };

        harvest_span(before, 1.0, true, 6);
        harvest_span(after, 1.0, false, 6);
        if !title.is_empty() {
            harvest_span(title, 0.65, false, 5);
        }

        prof
    }

    /// Picks the best primary non-archaic JMdict entry for a surrounding context content word.
    fn pick_context_word_entry(&self, sub: &str) -> Option<&CompactWord> {
        let sub_has_kanji = has_kanji(sub);
        let sub_is_kana = is_pure_kana(sub);
        // Ignore single-char hiragana/katakana (particles/noise) and common grammatical function words
        if sub_is_kana && sub.chars().count() < 2 {
            return None;
        }
        if matches!(
            sub,
            "する" | "した" | "して" | "いる" | "いた" | "ある" | "あった" | "なる" | "なった"
                | "こと" | "もの" | "それ" | "これ" | "あれ" | "どれ" | "ここ" | "そこ" | "あそこ"
                | "ない" | "ねえ" | "ねぇ" | "です" | "ます" | "から" | "まで" | "より" | "だけ"
                | "など" | "みたい" | "ような" | "よう" | "ので" | "のに" | "けど" | "けれど"
                | "って" | "という" | "ところ" | "ため" | "はず" | "わけ"
        ) {
            return None;
        }
        let ids = if sub_has_kanji {
            self.kanji_index.get(sub)
        } else {
            self.kana_index.get(sub)
        }?;
        let mut best: Option<(i32, &CompactWord)> = None;
        for &id in ids {
            let w = &self.words[id as usize];
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
            let is_uk = w.senses.iter().any(|s| s.uk);
            // For pure-kana context words, require common or uk (avoids obscure kanji homophone pollution!)
            if sub_is_kana && !is_common && !is_uk {
                continue;
            }
            let all_pos: Vec<&str> = w
                .senses
                .iter()
                .flat_map(|s| s.pos.iter().map(|p| p.as_str()))
                .collect();
            // Skip pure particles/conjunctions/auxiliaries/interjections as semantic neighbors
            let has_content_pos = all_pos.iter().any(|p| {
                matches!(
                    *p,
                    "n" | "n-t" | "n-adv" | "vs" | "adj-i" | "adj-na" | "adj-no" | "adv"
                ) || p.starts_with("v1")
                    || p.starts_with("v5")
            });
            if !has_content_pos {
                continue;
            }
            let sc = (if is_common { 40 } else { 0 })
                + (if sub_is_kana && is_uk { 35 } else { 0 })
                + (if sub_has_kanji { 20 } else { 0 });
            if best.map_or(true, |b| sc > b.0) {
                best = Some((sc, w));
            }
        }
        best.map(|(_, w)| w)
    }

    fn to_dict_entry_contextual(
        &self,
        w: &CompactWord,
        fallback: &str,
        preferred_reading: &str,
        pos_hint: &str,
        sub_pos_hint: &str,
        before: &str,
        after: &str,
        surface: &str,
        ctx_profile: &ContextProfile,
    ) -> DictEntry {
        let best_kana = (!preferred_reading.is_empty())
            .then(|| w.kana.iter().find(|x| x.0 == preferred_reading))
            .flatten()
            .or_else(|| w.kana.iter().find(|x| x.1 && !x.2))
            .or_else(|| w.kana.iter().find(|x| !x.2))
            .or_else(|| w.kana.first());

        let reading = best_kana.map(|k| k.0.clone()).unwrap_or_default();
        let word = self.canonical_display_word(w, fallback);

        let is_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
        let mut other_forms = Vec::new();
        for (k, _, rare) in &w.kanji {
            if !*rare && k != &word {
                other_forms.push(DictForm {
                    word: k.clone(),
                    reading: reading.clone(),
                });
                if other_forms.len() >= 4 {
                    break;
                }
            }
        }
        // Also include alternate readings (e.g. いざなう / さそう) if not already primary
        for (r, _, rare) in &w.kana {
            if !*rare && r != &reading && other_forms.len() < 5 {
                other_forms.push(DictForm {
                    word: word.clone(),
                    reading: r.clone(),
                });
            }
        }

        // Statistical contextual sense ranking:
        // Bayesian JMdict rank prior + POS/transitivity + JMdict `info` triggers + domain `field` + Cross-Lingual Lesk!
        let mut context_note: Option<String> = None;
        let mut sense_refs: Vec<(i32, usize, &CompactSense, Option<String>)> = w
            .senses
            .iter()
            .enumerate()
            .map(|(idx, s)| {
                let (sc, note) = score_sense_contextual(
                    &word,
                    &reading,
                    s,
                    idx,
                    pos_hint,
                    sub_pos_hint,
                    before,
                    after,
                    surface,
                    ctx_profile,
                );
                (sc, idx, s, note)
            })
            .collect();
        sense_refs.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        if let Some((top_sc, _, _, top_note)) = sense_refs.first() {
            if *top_sc > 0 && top_note.is_some() {
                context_note = top_note.clone();
            }
        }

        let senses = sense_refs
            .into_iter()
            .take(8)
            .map(|(_, _, s, _)| {
                let mut pos_labels = Vec::new();
                for p in &s.pos {
                    let lbl = friendly_pos(p);
                    if !lbl.is_empty() && !pos_labels.contains(&lbl.to_string()) {
                        pos_labels.push(lbl.to_string());
                    }
                }
                DictSense {
                    pos: pos_labels,
                    defs: s.defs.clone(),
                    info: s.info.clone(),
                }
            })
            .collect();

        DictEntry {
            word,
            reading,
            is_common,
            jlpt: Vec::new(),
            senses,
            other_forms,
            pitch: Vec::new(),
            freq: None,
            mono_defs: Vec::new(),
            mono_source: None,
            mono_groups: Vec::new(),
            mono_comp_pct: None,
            mono_unknowns: Vec::new(),
            mono_ready: false,
            matched_phrase: None,
            context_note,
            inflection: Vec::new(),
            is_expression: false,
        }
    }

    /// Converts ASCII romaji (Hepburn + Kunrei + `n'` + geminate `っ`) into hiragana.
    /// Returns `None` if the input contains unconvertible non-romaji English consonant clusters.
    pub fn romaji_to_hiragana(input: &str) -> Option<String> {
        let s: String = input
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| !c.is_ascii_whitespace())
            .collect();
        if s.is_empty() || !s.bytes().all(|b| b.is_ascii_alphabetic() || b == b'\'' || b == b'-') {
            return None;
        }
        const TABLE: &[(&str, &str)] = &[
            ("ltsu", "っ"), ("xtsu", "っ"),
            ("sha", "しゃ"), ("shu", "しゅ"), ("sho", "しょ"), ("shi", "し"),
            ("cha", "ちゃ"), ("chu", "ちゅ"), ("cho", "ちょ"), ("chi", "ち"),
            ("tsu", "つ"), ("dzu", "づ"),
            ("kya", "きゃ"), ("kyu", "きゅ"), ("kyo", "きょ"),
            ("gya", "ぎゃ"), ("gyu", "ぎゅ"), ("gyo", "ぎょ"),
            ("sya", "しゃ"), ("syu", "しゅ"), ("syo", "しょ"),
            ("zya", "じゃ"), ("zyu", "じゅ"), ("zyo", "じょ"),
            ("jya", "じゃ"), ("jyu", "じゅ"), ("jyo", "じょ"),
            ("tya", "ちゃ"), ("tyu", "ちゅ"), ("tyo", "ちょ"),
            ("cya", "ちゃ"), ("cyu", "ちゅ"), ("cyo", "ちょ"),
            ("dya", "ぢゃ"), ("dyu", "ぢゅ"), ("dyo", "ぢょ"),
            ("nya", "にゃ"), ("nyu", "にゅ"), ("nyo", "にょ"),
            ("hya", "ひゃ"), ("hyu", "ひゅ"), ("hyo", "ひょ"),
            ("bya", "びゃ"), ("byu", "びゅ"), ("byo", "びょ"),
            ("pya", "ぴゃ"), ("pyu", "ぴゅ"), ("pyo", "ぴょ"),
            ("mya", "みゃ"), ("myu", "みゅ"), ("myo", "みょ"),
            ("rya", "りゃ"), ("ryu", "りゅ"), ("ryo", "りょ"),
            ("fya", "ふゃ"), ("fyu", "ふゅ"), ("fyo", "ふょ"),
            ("vya", "ゔゃ"), ("vyu", "ゔゅ"), ("vyo", "ゔょ"),
            ("xtu", "っ"), ("ltu", "っ"),
            ("xya", "ゃ"), ("xyu", "ゅ"), ("xyo", "ょ"),
            ("lya", "ゃ"), ("lyu", "ゅ"), ("lyo", "ょ"),
            ("xa", "ぁ"), ("xi", "ぃ"), ("xu", "ぅ"), ("xe", "ぇ"), ("xo", "ぉ"),
            ("la", "ぁ"), ("li", "ぃ"), ("lu", "ぅ"), ("le", "ぇ"), ("lo", "ぉ"),
            ("ka", "か"), ("ki", "き"), ("ku", "く"), ("ke", "け"), ("ko", "こ"),
            ("ga", "が"), ("gi", "ぎ"), ("gu", "ぐ"), ("ge", "げ"), ("go", "ご"),
            ("sa", "さ"), ("si", "し"), ("su", "す"), ("se", "せ"), ("so", "そ"),
            ("za", "ざ"), ("zi", "じ"), ("zu", "ず"), ("ze", "ぜ"), ("zo", "ぞ"),
            ("ja", "じゃ"), ("ji", "じ"), ("ju", "じゅ"), ("je", "じぇ"), ("jo", "じょ"),
            ("ta", "た"), ("ti", "ち"), ("tu", "つ"), ("te", "て"), ("to", "と"),
            ("da", "だ"), ("di", "ぢ"), ("du", "づ"), ("de", "で"), ("do", "ど"),
            ("na", "な"), ("ni", "に"), ("nu", "ぬ"), ("ne", "ね"), ("no", "の"),
            ("ha", "は"), ("hi", "ひ"), ("hu", "ふ"), ("he", "へ"), ("ho", "ほ"),
            ("fa", "ふぁ"), ("fi", "ふぃ"), ("fu", "ふ"), ("fe", "ふぇ"), ("fo", "ふぉ"),
            ("ba", "ば"), ("bi", "び"), ("bu", "ぶ"), ("be", "べ"), ("bo", "ぼ"),
            ("pa", "ぱ"), ("pi", "ぴ"), ("pu", "ぷ"), ("pe", "ぺ"), ("po", "ぽ"),
            ("ma", "ま"), ("mi", "み"), ("mu", "む"), ("me", "め"), ("mo", "も"),
            ("ya", "や"), ("yu", "ゆ"), ("yo", "よ"),
            ("ra", "ら"), ("ri", "り"), ("ru", "る"), ("re", "れ"), ("ro", "ろ"),
            ("wa", "わ"), ("wi", "うぃ"), ("we", "うぇ"), ("wo", "を"),
            ("va", "ゔぁ"), ("vi", "ゔぃ"), ("vu", "ゔ"), ("ve", "ゔぇ"), ("vo", "ゔぉ"),
            ("nn", "ん"), ("n'", "ん"),
            ("a", "あ"), ("i", "い"), ("u", "う"), ("e", "え"), ("o", "お"),
            ("-", "ー"),
        ];
        let b = s.as_bytes();
        let mut out = String::with_capacity(s.len() * 2);
        let mut i = 0;
        while i < b.len() {
            // Geminate consonant -> っ (e.g. kk, tt, ss, pp, cc, tch -> っ + ch)
            if i + 2 < b.len() && &s[i..i + 3] == "tch" {
                out.push('っ');
                i += 1;
                continue;
            }
            if i + 1 < b.len()
                && b[i] == b[i + 1]
                && b[i].is_ascii_alphabetic()
                && !matches!(b[i], b'a' | b'i' | b'u' | b'e' | b'o' | b'n')
            {
                out.push('っ');
                i += 1;
                continue;
            }
            // Syllabic `n` before consonant (not vowel/y) or end of string
            if b[i] == b'n' {
                if i + 1 == b.len() {
                    out.push('ん');
                    i += 1;
                    continue;
                }
                let nx = b[i + 1];
                if nx == b'\'' {
                    out.push('ん');
                    i += 2;
                    continue;
                }
                if !matches!(nx, b'a' | b'i' | b'u' | b'e' | b'o' | b'y' | b'n') {
                    out.push('ん');
                    i += 1;
                    continue;
                }
            }
            let rest = &s[i..];
            let mut matched = false;
            for &(rom, kana) in TABLE {
                if rest.starts_with(rom) {
                    out.push_str(kana);
                    i += rom.len();
                    matched = true;
                    break;
                }
            }
            if !matched {
                return None;
            }
        }
        if out.is_empty() { None } else { Some(out) }
    }

    /// Instant (<5ms) Dictionary Studio search across all 219k JMdict entries.
    /// Supports kanji, hiragana, katakana, romaji, Sudachi-deinflected lemmas, AND English glosses!
    pub fn search_dictionary(
        &self,
        raw_query: &str,
        extra_lemmas: &[String],
        freq: Option<&FreqStore>,
        limit: usize,
    ) -> Vec<DictEntry> {
        let q = raw_query.trim();
        if q.is_empty() {
            return Vec::new();
        }
        let max_out = limit.clamp(1, 80);
        let q_lower = q.to_ascii_lowercase();
        let q_hira = katakana_to_hiragana_str(q);
        let romaji_hira = if q.is_ascii() {
            Self::romaji_to_hiragana(q)
        } else {
            None
        };
        let is_ascii_query = q.is_ascii();

        // Accumulate best score per word ID
        let mut best_scores: HashMap<u32, i32> = HashMap::with_capacity(256);
        let mut bump = |id: u32, sc: i32| {
            best_scores
                .entry(id)
                .and_modify(|e| {
                    if sc > *e {
                        *e = sc;
                    }
                })
                .or_insert(sc);
        };

        // 1. Exact kanji/kana matches for raw query, hiragana form, Sudachi deinflected lemmas, and romaji->hiragana
        for id in self.get_ids_flex(q) {
            bump(id, 420);
        }
        if q_hira != q {
            for id in self.get_ids(&q_hira) {
                bump(id, 405);
            }
        }
        for lem in extra_lemmas {
            let l = lem.trim();
            if !l.is_empty() && l != q {
                for id in self.get_ids_flex(l) {
                    bump(id, 390);
                }
            }
        }
        if let Some(ref rh) = romaji_hira {
            for id in self.get_ids(rh) {
                bump(id, 380);
            }
        }

        // 2. O(log N) Prefix search across Japanese headwords & hiragana-normalized readings (fallback substring only if sparse!)
        let jp_needle = if !is_ascii_query {
            Some((q, q_hira.as_str()))
        } else {
            romaji_hira.as_deref().map(|r| (r, r))
        };
        if let Some((needle_raw, needle_hira)) = jp_needle {
            let n_chars = needle_hira.chars().count();
            if n_chars >= 1 {
                let score_jp_candidate = |id: u32, bump_fn: &mut dyn FnMut(u32, i32)| {
                    let Some(w) = self.words.get(id as usize) else { return };
                    let mut hit_sc: i32 = 0;
                    for (k, common, rare) in &w.kanji {
                        if k == needle_raw {
                            hit_sc = hit_sc.max(if *common { 430 } else if *rare { 360 } else { 400 });
                        } else if k.starts_with(needle_raw) {
                            let len_diff = (k.chars().count().saturating_sub(n_chars)) as i32;
                            hit_sc = hit_sc.max(260 - len_diff.min(10) * 8 + if *common { 28 } else { 0 });
                        } else if n_chars >= 2 && k.contains(needle_raw) {
                            hit_sc = hit_sc.max(150 + if *common { 20 } else { 0 });
                        }
                    }
                    for (r, common, rare) in &w.kana {
                        let r_hira = if has_katakana(r) { katakana_to_hiragana_str(r) } else { String::new() };
                        let r_cmp = if r_hira.is_empty() { r.as_str() } else { r_hira.as_str() };
                        if r == needle_raw || r_cmp == needle_hira {
                            hit_sc = hit_sc.max(if *common { 415 } else if *rare { 340 } else { 385 });
                        } else if r_cmp.starts_with(needle_hira) && n_chars >= 2 {
                            let len_diff = (r_cmp.chars().count().saturating_sub(n_chars)) as i32;
                            hit_sc = hit_sc.max(230 - len_diff.min(10) * 8 + if *common { 24 } else { 0 });
                        }
                    }
                    if hit_sc > 0 {
                        bump_fn(id, hit_sc);
                    }
                };

                if !self.jp_prefix_index.is_empty() {
                    let mut pfx_hits = 0usize;
                    let mut scan_prefix = |pfx: &str, cap: usize| {
                        if pfx.is_empty() { return; }
                        let start = self.jp_prefix_index.partition_point(|(k, _)| k.as_str() < pfx);
                        let mut scanned = 0usize;
                        for (k, id) in &self.jp_prefix_index[start..] {
                            if !k.starts_with(pfx) {
                                break;
                            }
                            score_jp_candidate(*id, &mut bump);
                            pfx_hits += 1;
                            scanned += 1;
                            if scanned >= cap {
                                break;
                            }
                        }
                    };
                    scan_prefix(needle_raw, 1200);
                    if needle_hira != needle_raw {
                        scan_prefix(needle_hira, 1200);
                    }
                    // Only fall back to substring scan on kanji if prefix results are sparse (< max_out) and query is >= 2 chars
                    if pfx_hits < max_out && n_chars >= 2 {
                        for (idx, w) in self.words.iter().enumerate() {
                            if w.kanji.iter().any(|(k, _, _)| k.contains(needle_raw)) {
                                score_jp_candidate(idx as u32, &mut bump);
                            }
                        }
                    }
                } else {
                    for idx in 0..self.words.len() {
                        score_jp_candidate(idx as u32, &mut bump);
                    }
                }
            }
        }

        // 3. Indexed English gloss search when query is ASCII (e.g. "delete", "mountain", "beautiful girl")
        if is_ascii_query && q_lower.len() >= 2 {
            let terms: Vec<&str> = q_lower
                .split(|c: char| !c.is_ascii_alphanumeric())
                .filter(|t| t.len() >= 2)
                .collect();
            let to_prefixed = format!("to {}", q_lower);
            let score_en_candidate = |id: u32, bump_fn: &mut dyn FnMut(u32, i32)| {
                let Some(w) = self.words.get(id as usize) else { return };
                let mut eng_sc: i32 = 0;
                for (s_idx, s) in w.senses.iter().enumerate() {
                    let sense_pen = (s_idx as i32).min(4) * 10;
                    for d in &s.defs {
                        let dl = d.to_ascii_lowercase();
                        if dl == q_lower || dl == to_prefixed {
                            eng_sc = eng_sc.max(365 - sense_pen);
                        } else if dl.starts_with(&q_lower)
                            && dl.as_bytes().get(q_lower.len()).map_or(true, |&b| !b.is_ascii_alphanumeric())
                        {
                            eng_sc = eng_sc.max(305 - sense_pen);
                        } else if dl.starts_with(&to_prefixed)
                            && dl.as_bytes().get(to_prefixed.len()).map_or(true, |&b| !b.is_ascii_alphanumeric())
                        {
                            eng_sc = eng_sc.max(300 - sense_pen);
                        } else if let Some(pos) = dl.find(&q_lower) {
                            let left_ok = pos == 0 || !dl.as_bytes()[pos - 1].is_ascii_alphanumeric();
                            let right_ok = pos + q_lower.len() >= dl.len()
                                || !dl.as_bytes()[pos + q_lower.len()].is_ascii_alphanumeric();
                            if left_ok && right_ok {
                                eng_sc = eng_sc.max(245 - sense_pen);
                            } else if q_lower.len() >= 4 {
                                eng_sc = eng_sc.max(155 - sense_pen);
                            }
                        } else if terms.len() >= 2 && terms.iter().all(|t| dl.contains(t)) {
                            eng_sc = eng_sc.max(210 - sense_pen);
                        }
                    }
                    if eng_sc >= 355 {
                        break;
                    }
                }
                if eng_sc > 0 {
                    bump_fn(id, eng_sc);
                }
            };

            let mut used_en_index = false;
            if !self.en_word_index.is_empty() && !terms.is_empty() {
                // Gather posting lists for all query terms and intersect (smallest list first!)
                let mut lists: Vec<&[u32]> = Vec::with_capacity(terms.len());
                let mut all_found = true;
                for &t in &terms {
                    if let Some(ids) = self.en_word_index.get(t) {
                        lists.push(ids.as_slice());
                    } else {
                        all_found = false;
                        break;
                    }
                }
                if all_found && !lists.is_empty() {
                    lists.sort_by_key(|l| l.len());
                    if lists.len() == 1 {
                        for &id in lists[0] {
                            score_en_candidate(id, &mut bump);
                        }
                    } else {
                        let rest: Vec<HashSet<u32>> = lists[1..]
                            .iter()
                            .map(|l| l.iter().copied().collect())
                            .collect();
                        for &id in lists[0] {
                            if rest.iter().all(|s| s.contains(&id)) {
                                score_en_candidate(id, &mut bump);
                            }
                        }
                    }
                    used_en_index = true;
                } else if terms.len() == 1 && q_lower.len() >= 3 {
                    // Partial English prefix query (e.g. "mount" matching "mountain"): scan matching index keys only!
                    let mut cand_ids: Vec<u32> = Vec::with_capacity(256);
                    for (k, ids) in &self.en_word_index {
                        if k.starts_with(terms[0]) {
                            cand_ids.extend_from_slice(ids);
                            if cand_ids.len() >= 3000 {
                                break;
                            }
                        }
                    }
                    if !cand_ids.is_empty() {
                        cand_ids.sort_unstable();
                        cand_ids.dedup();
                        for id in cand_ids {
                            score_en_candidate(id, &mut bump);
                        }
                        used_en_index = true;
                    }
                }
            }
            if !used_en_index {
                for idx in 0..self.words.len() {
                    score_en_candidate(idx as u32, &mut bump);
                }
            }
        }

        // 4. Score final ranking using JMdict commonness + JPDB/BCCWJ frequency + non-archaic priority!
        let mut ranked: Vec<(i32, u32)> = best_scores
            .into_iter()
            .filter_map(|(id, base_sc)| {
                let w = self.words.get(id as usize)?;
                let mut sc = base_sc;
                let is_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                let all_arch = w.senses.iter().all(|s| s.arch_or_obs);
                if is_common {
                    sc += 34;
                }
                if all_arch {
                    sc -= 75;
                }
                let head = self.canonical_display_word(w, q);
                let read = w.kana.first().map(|k| k.0.as_str()).unwrap_or("");
                if let Some(f) = freq {
                    if let Some(wf) = f.lookup(&head, read) {
                        let best_rank = match (wf.jpdb, wf.bccwj) {
                            (Some(j), Some(b)) => j.min(b),
                            (Some(j), None) => j,
                            (None, Some(b)) => b,
                            (None, None) => 999_999,
                        };
                        if best_rank <= 1_500 {
                            sc += 48;
                        } else if best_rank <= 5_000 {
                            sc += 36;
                        } else if best_rank <= 15_000 {
                            sc += 24;
                        } else if best_rank <= 40_000 {
                            sc += 12;
                        }
                    }
                }
                Some((sc, id))
            })
            .collect();

        ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

        let empty_ctx = ContextProfile::default();
        let mut seen: HashSet<(String, String)> = HashSet::new();
        let mut out: Vec<DictEntry> = Vec::with_capacity(max_out);
        for (_sc, id) in ranked {
            if out.len() >= max_out {
                break;
            }
            let Some(w) = self.words.get(id as usize) else { continue };
            let entry = self.to_dict_entry_contextual(w, q, "", "", "", "", "", q, &empty_ctx);
            if seen.insert((entry.word.clone(), entry.reading.clone())) {
                out.push(entry);
            }
        }
        out
    }

    /// Builds a clean standalone `DictEntry` for a known/canonical headword (for Dictionary Studio browse & detail).
    /// Decompose compound verbs (e.g. 取り込む -> 取る + 込む, 思い出す -> 思う + 出す, 巻き込む -> 巻く + 込む)
    /// and multi-kanji compounds (e.g. 図書館 -> 図書 + 館) into inspectable sub-elements for the hover popup!
    pub fn decompose_compound(
        &self,
        word: &str,
        freq: Option<&FreqStore>,
    ) -> Vec<serde_json::Value> {
        let chars: Vec<char> = word.chars().collect();
        if chars.len() < 3 || !has_kanji(word) {
            return Vec::new();
        }
        let mk_item = |surf: &str, e: &DictEntry| -> serde_json::Value {
            let gloss = e
                .senses
                .first()
                .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
                .unwrap_or_default();
            serde_json::json!({
                "surface": surf,
                "lemma": e.word,
                "reading": e.reading,
                "gloss": gloss,
            })
        };

        let is_verb_entry = |e: &DictEntry| -> bool {
            e.senses.iter().any(|s| {
                s.pos.iter().any(|p| {
                    let pl = p.to_ascii_lowercase();
                    pl.contains("verb") || pl.starts_with('v')
                })
            })
        };
        let is_ichidan_entry = |e: &DictEntry| -> bool {
            e.senses.iter().any(|s| {
                s.pos.iter().any(|p| {
                    let pl = p.to_ascii_lowercase();
                    pl.contains("ichidan") || pl.starts_with("v1")
                })
            })
        };

        // 1. V1 + V2 compound verb decomposition (checks every split point where right is a real verb/suffix
        //    and left is a valid verb ren'youkei stem or noun/adj stem in JMdict!)
        for split in 1..chars.len() {
            let left: String = chars[..split].iter().collect();
            let right: String = chars[split..].iter().collect();
            if right.chars().count() < 2 {
                continue;
            }
            // Never mistake verb okurigana (e.g. `生 + ける` in `生ける` or `食 + べる`) for a compound verb (`生 + 蹴る`)!
            if left.chars().count() == 1 && !has_kanji(&right) {
                continue;
            }
            // Right side must be an exact JMdict verb (or common >=2-char kanji noun/word)
            let right_entry = self.lookup_exact_best(&right, "", freq).filter(|e| {
                is_verb_entry(e) || (has_kanji(&right) && right.chars().count() >= 2 && has_kanji(&left))
            });
            let Some(re) = right_entry else { continue };
            let right_is_verb = is_verb_entry(&re);

            // Resolve left side: exact word OR verb ren'youkei stem (取り -> 取る, 巻き -> 巻く, 思い -> 思う, 見 -> 見る, 落ち -> 落ちる, 受け -> 受ける)
            let mut left_entry: Option<DictEntry> = None;
            if right_is_verb {
                // First try verb stems via deinflect_multi (handles godan -i stems like 取り/巻き/思い AND ichidan stems like 受け/落ち/見!)
                for (cand, mode, kind) in deinflect_multi(&left) {
                    if mode == DeinflectMode::Exact && left.chars().count() == 1 {
                        // Single-kanji ichidan stem like 見 (見る) or 出 (出る)
                        let ichi = format!("{}る", left);
                        if let Some(e) = self.lookup_exact_best(&ichi, "", freq) {
                            if is_ichidan_entry(&e) {
                                left_entry = Some(e);
                                break;
                            }
                        }
                    }
                    if matches!(mode, DeinflectMode::Stem | DeinflectMode::Conjugated)
                        || matches!(kind, DeinflectKind::Verb | DeinflectKind::VerbGodan | DeinflectKind::VerbIchidan)
                    {
                        if let Some(e) = self.lookup_exact_best(&cand, "", freq) {
                            if is_verb_entry(&e) {
                                left_entry = Some(e);
                                break;
                            }
                        }
                    }
                }
                // Explicit ren'youkei -> godan u-row fallback (e.g. 取り -> 取る, 引き -> 引く, 飛び -> 飛ぶ, 押し -> 押す, 立ち -> 立つ, 思い -> 思う, 巻き -> 巻く)
                if left_entry.is_none() {
                    if let Some(last_c) = left.chars().last() {
                        let base_u = match last_c {
                            'り' => Some('る'),
                            'き' => Some('く'),
                            'ぎ' => Some('ぐ'),
                            'し' => Some('す'),
                            'ち' => Some('つ'),
                            'に' => Some('ぬ'),
                            'び' => Some('ぶ'),
                            'み' => Some('む'),
                            'い' => Some('う'),
                            _ => None,
                        };
                        if let Some(u_ch) = base_u {
                            let prefix: String = left.chars().take(left.chars().count() - 1).collect();
                            let godan_cand = format!("{}{}", prefix, u_ch);
                            if let Some(e) = self.lookup_exact_best(&godan_cand, "", freq) {
                                if is_verb_entry(&e) {
                                    left_entry = Some(e);
                                }
                            }
                        }
                        if left_entry.is_none() {
                            let ichi_cand = format!("{}る", left);
                            if let Some(e) = self.lookup_exact_best(&ichi_cand, "", freq) {
                                if is_ichidan_entry(&e) {
                                    left_entry = Some(e);
                                }
                            }
                        }
                    }
                }
            }
            if left_entry.is_none() && (left.chars().count() >= 2 || has_kanji(&left)) {
                left_entry = self.lookup_exact_best(&left, "", freq);
            }
            if let Some(le) = left_entry {
                if le.word != word && re.word != word {
                    return vec![mk_item(&left, &le), mk_item(&right, &re)];
                }
            }
        }
        Vec::new()
    }

    pub fn lookup_exact_best(&self, word: &str, preferred_reading: &str, freq: Option<&FreqStore>) -> Option<DictEntry> {
        let w_trim = word.trim();
        if w_trim.is_empty() {
            return None;
        }
        let ids = self.get_ids_flex(w_trim);
        if ids.is_empty() {
            return None;
        }
        let empty_ctx = ContextProfile::default();
        let mut best: Option<(i32, DictEntry)> = None;
        for id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            let mut sc: i32 = 0;
            if w.kanji.iter().any(|(k, c, _)| k == w_trim && *c) {
                sc += 120;
            } else if w.kanji.iter().any(|(k, _, _)| k == w_trim) {
                sc += 95;
            }
            if !preferred_reading.is_empty() && w.kana.iter().any(|(r, _, _)| r == preferred_reading) {
                sc += 80;
            }
            if w.kana.iter().any(|(r, c, _)| r == w_trim && *c) {
                sc += 100;
            }
            if w.senses.iter().all(|s| s.arch_or_obs) {
                sc -= 60;
            }
            let entry = self.to_dict_entry_contextual(w, w_trim, preferred_reading, "", "", "", "", w_trim, &empty_ctx);
            if entry.word == w_trim {
                sc += 45;
            }
            if let Some(f) = freq {
                if let Some(r) = f.jpdb_rank_with_reading(&entry.word, &entry.reading) {
                    if r <= 5_000 { sc += 25; } else if r <= 20_000 { sc += 12; }
                }
            }
            if best.as_ref().map_or(true, |(bs, _)| sc > *bs) {
                best = Some((sc, entry));
            }
        }
        best.map(|(_, e)| e)
    }

    /// Yomitan-faithful JMdict POS condition flags (`v1`, `v5`, `vk`, `vs`, `vz`, `adj-i`)
    /// matching `crate::yomitan_rules::COND_*`.
    fn yomitan_entry_conditions(senses: &[CompactSense]) -> u32 {
        use crate::yomitan_rules::*;
        let mut flags: u32 = 0;
        for s in senses {
            if s.arch_or_obs {
                continue;
            }
            for p in &s.pos {
                match p.as_str() {
                    "v1" | "v1-s" => flags |= COND_V1,
                    "vk" => flags |= COND_VK,
                    "vs" | "vs-i" | "vs-s" | "vs-c" => flags |= COND_VS,
                    "vz" => flags |= COND_VZ,
                    "adj-i" | "adj-ix" => flags |= COND_ADJ_I,
                    _ if p.starts_with("v5") => flags |= COND_V5,
                    _ => {}
                }
            }
        }
        flags
    }

    /// Yomitan-faithful exact dictionary lookup with full 22-condition POS validation,
    /// rare/secondary-kanji detection, reading compatibility, and JPDB/BCCWJ frequency rank.
    pub fn lookup_yomitan_term(
        &self,
        term: &str,
        cond_mask: u32,
        reading_hint: &str,
        pos_hint: &str,
        freq: Option<&FreqStore>,
    ) -> Vec<crate::deinflect::YomitanTermHit> {
        let w_trim = term.trim();
        if w_trim.is_empty() {
            return Vec::new();
        }
        let ids = self.get_ids(w_trim);
        if ids.is_empty() {
            return Vec::new();
        }
        let empty_ctx = ContextProfile::default();
        let term_has_kanji = has_kanji(w_trim);
        let read_hint_hira = katakana_to_hiragana_str(reading_hint.trim());
        let mut out: Vec<crate::deinflect::YomitanTermHit> = Vec::new();

        for id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            let entry_conds = Self::yomitan_entry_conditions(&w.senses);
            if cond_mask != 0 && (cond_mask & entry_conds) == 0 {
                continue;
            }

            let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
            let is_classical_only = all_pos.iter().any(|p| p.starts_with("v2") || p.starts_with("v4") || p == "adj-ku" || p == "adj-shiku")
                && !all_pos.iter().any(|p| p.starts_with("v1") || p.starts_with("v5") || p == "adj-i");
            let is_archaic_only = w.senses.iter().all(|s| s.arch_or_obs) || is_classical_only;
            let entry_is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
            let has_lexical_adv_pos = w.senses.iter().any(|s| {
                !s.arch_or_obs && s.pos.iter().any(|p| matches!(p.as_str(), "adv" | "adv-to" | "pn" | "conj"))
            });
            let is_expression = !has_lexical_adv_pos
                && w.senses.iter().any(|s| !s.arch_or_obs && s.pos.iter().any(|p| p == "exp"));

            // Determine exact-form quality (primary vs rare/obscure secondary kanji/kana)
            let mut is_rare_form = false;
            let mut exact_primary = false;
            if term_has_kanji {
                if let Some((kidx, (_, kc, kr))) = w.kanji.iter().enumerate().find(|(_, (k, _, _))| k == w_trim) {
                    if *kr {
                        is_rare_form = true;
                    } else if *kc || kidx == 0 {
                        exact_primary = true;
                    } else if !entry_is_common {
                        // Secondary uncommon kanji on an uncommon entry (e.g. `説明し` on `説き明かし`)
                        is_rare_form = true;
                    }
                }
            } else if let Some((ridx, (_, rc, rr))) = w.kana.iter().enumerate().find(|(_, (r, _, _))| r == w_trim) {
                if *rr {
                    is_rare_form = true;
                } else if *rc || ridx == 0 {
                    exact_primary = true;
                }
            }

            let entry = self.to_dict_entry_contextual(w, w_trim, "", "", pos_hint, &read_hint_hira, "", w_trim, &empty_ctx);

            // Check reading compatibility against Sudachi's contextual reading hint (if supplied):
            // - For uninflected lookups (`cond_mask == 0`), compare exact/phonological reading (`今[いま]` vs `今[こん]`, `訳[わけ]` vs `訳[やく]`).
            // - For inflected verb/adjective lookups (`cond_mask != 0`), compare the uninflected dictionary stem
            //   (dropping the final inflecting mora of `rh`, e.g. `わかる`/`わかつ` -> `わか`, `たすける` -> `たすけ`,
            //   `いく` -> `い` vs `おこなう` -> `おこな`, `にくい` -> `にく` vs `かたい` -> `かた`) so all Godan/Ichidan
            //   conjugation rows (`促音便` `る/つ/う -> っ`, `て/た`, `ない`, etc.) match symmetrically and JPDB frequency breaks ties!
            let reading_match = if read_hint_hira.is_empty() {
                false
            } else if cond_mask == 0 {
                w.kana.iter().any(|(r, _, _)| {
                    let rh = katakana_to_hiragana_str(r);
                    rh == read_hint_hira || readings_phonologically_compatible(&read_hint_hira, &rh)
                })
            } else {
                w.kana.iter().any(|(r, _, _)| {
                    let rh = katakana_to_hiragana_str(r);
                    if rh == read_hint_hira || readings_phonologically_compatible(&read_hint_hira, &rh) {
                        return true;
                    }
                    let r_chars: Vec<char> = rh.chars().collect();
                    if r_chars.len() >= 2 {
                        let stem: String = r_chars[..r_chars.len() - 1].iter().collect();
                        if read_hint_hira.starts_with(&stem) {
                            return true;
                        }
                        // Handle `来る` (`くる` -> `き`/`こ`) and `する` (`する` -> `し`/`せ`/`さ`)
                        if rh == "くる" && (read_hint_hira.starts_with('き') || read_hint_hira.starts_with('こ')) {
                            return true;
                        }
                        if rh == "する" && (read_hint_hira.starts_with('し') || read_hint_hira.starts_with('せ') || read_hint_hira.starts_with('さ')) {
                            return true;
                        }
                    }
                    false
                })
            };

            let pos_bonus = if pos_hint.is_empty() { 0 } else { pos_hint_bonus(pos_hint, &all_pos) };
            let is_uk_entry = w.senses.iter().any(|s| s.uk) || w.kanji.is_empty();

            let freq_rank = freq
                .map(|f| f.headword_rank(&entry.word, &entry.reading, is_uk_entry))
                .filter(|&r| r < u32::MAX)
                .unwrap_or_else(|| {
                    // Deterministic polysemy/commonality tie-breaker when FreqStore is absent (e.g. morph pass):
                    // core everyday verbs like 見る (10+ senses) cleanly outrank narrow homophones like 看る (1 sense)
                    // instead of letting raw JMdict sequence order pick 看る (1214780 < 1259290)!
                    let active_senses = w.senses.iter().filter(|s| !s.arch_or_obs).count().min(30) as u32;
                    let common_kanji = if w.kanji.iter().any(|(_, c, r)| *c && !*r) { 500 } else { 0 };
                    999_999u32.saturating_sub(active_senses * 1000 + common_kanji)
                });

            // Treat top-10k JPDB/BCCWJ kanji-bearing words (e.g. modern spoken `行ける`) as common even when legacy JMdict omits `common: true`,
            // while never letting archaic kana-only entries (`なる` "who is called") steal frequency from `common: true` `uk` verbs (`成る`)!
            let effective_common = entry_is_common || (!w.kanji.is_empty() && freq_rank <= 10_000);
            out.push(crate::deinflect::YomitanTermHit {
                entry,
                is_common: effective_common,
                is_rare_form,
                exact_primary,
                is_archaic_only,
                is_expression,
                reading_match,
                pos_bonus,
                freq_rank,
            });
        }

        out
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RequiredVerbClass {
    Any,
    Suru,
    Kuru,
    Ichidan,
    GodanR,
}

/// Infers required verb conjugation class from `(surface, lemma, pos)` to kill morphologically
/// impossible homophones (e.g. `して`/`した`/`しない` can NEVER be Godan `刷る`/`擦る`/`掏る`/`剃る`;
/// `きて`/`きた` can NEVER be Godan `切る`; `いて`/`いた`/`いない` can NEVER be Godan `要る`!).
fn infer_required_verb_class(surface: &str, lemma: &str, pos: &str) -> RequiredVerbClass {
    if pos != "動詞" || surface.is_empty() || lemma.is_empty() || surface == lemma {
        return RequiredVerbClass::Any;
    }
    if lemma == "する" {
        if surface.starts_with('し')
            || surface.starts_with('さ')
            || surface.starts_with('せ')
            || surface.starts_with("すん")
        {
            return RequiredVerbClass::Suru;
        }
        if surface.starts_with("すっ")
            || surface.starts_with("すら")
            || surface.starts_with("すり")
            || surface.starts_with("すろ")
        {
            return RequiredVerbClass::GodanR;
        }
        return RequiredVerbClass::Any;
    }
    if lemma == "くる" || lemma == "来る" {
        return RequiredVerbClass::Kuru;
    }
    if let Some(stem) = lemma.strip_suffix('る') {
        if !stem.is_empty() {
            if let Some(rest) = surface.strip_prefix(stem) {
                if rest.starts_with('っ')
                    || rest.starts_with('ら')
                    || rest.starts_with('り')
                    || rest.starts_with("ろう")
                {
                    return RequiredVerbClass::GodanR;
                }
                if rest.starts_with('て')
                    || rest.starts_with('た')
                    || rest.starts_with("ない")
                    || rest.starts_with("なか")
                    || rest.starts_with("なく")
                    || rest.starts_with("ねえ")
                    || rest.starts_with("ねぇ")
                    || rest.starts_with("ねー")
                    || rest.starts_with("ます")
                    || rest.starts_with("まし")
                    || rest.starts_with("ませ")
                    || rest.starts_with("たい")
                    || rest.starts_with("たく")
                    || rest.starts_with("よう")
                    || rest.starts_with("られ")
                    || rest.starts_with("させ")
                    || rest == "ろ"
                {
                    return RequiredVerbClass::Ichidan;
                }
            }
        }
    }
    RequiredVerbClass::Any
}

fn verb_class_matches(req: RequiredVerbClass, all_pos: &[String]) -> bool {
    match req {
        RequiredVerbClass::Any => true,
        RequiredVerbClass::Suru => all_pos.iter().any(|p| p == "vs-i" || p == "vs-s" || p == "vs"),
        RequiredVerbClass::Kuru => all_pos.iter().any(|p| p == "vk"),
        RequiredVerbClass::Ichidan => all_pos.iter().any(|p| p == "v1" || p == "v1-s" || p == "vk"),
        RequiredVerbClass::GodanR => all_pos.iter().any(|p| p.starts_with("v5r") || p == "v5aru"),
    }
}

/// Checks whether a Godan-r homophone of `する` (`刷る`, `擦る`, `剃る`, `掏る`) actually makes sense
/// in the given sentence context, returning `Some(semantic_bonus)` when a clear domain/conjugation cue is present
/// and `None` otherwise (preventing `する` "to do" from randomly showing "to print / rub / shave / pickpocket"!).
fn suru_context_godan_bonus(
    w: &CompactWord,
    surface: &str,
    before: &str,
    _after: &str,
    has_suru_compound: bool,
) -> Option<i32> {
    // Explicit Godan conjugation surface (`すった`/`すらない`/`すり`) -> always allow Godan!
    if surface.starts_with("すっ")
        || surface.starts_with("すら")
        || surface.starts_with("すり")
        || surface.starts_with("すろ")
    {
        return Some(80);
    }
    // If `する` is verbalizing a preceding `サ変接続` noun (`爆発する`, `召喚する`) -> NEVER Godan!
    if has_suru_compound {
        return None;
    }
    let b = before.trim_end();
    // Non-direct-object syntactic contexts (`〜がする`, `〜にする`, `〜とする`, `どうする`, `1000円する`, mimetics) -> NEVER Godan!
    if b.ends_with('が')
        || b.ends_with('に')
        || b.ends_with('と')
        || b.ends_with('く')
        || b.ends_with('で')
        || b.ends_with("から")
        || b.ends_with("まで")
        || b.ends_with("どう")
        || b.ends_with("そう")
        || b.ends_with("こう")
        || b.ends_with("ああ")
        || b.ends_with('円')
        || b.ends_with("ドル")
        || b.ends_with('年')
        || b.ends_with('日')
        || b.ends_with('分')
        || b.ends_with("時間")
    {
        return None;
    }
    // Even after `を` (or standalone): only surface `刷る`/`擦る`/`剃る`/`掏る` when the sentence has a matching domain cue!
    let kanji_texts: Vec<&str> = w.kanji.iter().map(|(k, _, _)| k.as_str()).collect();
    if kanji_texts.iter().any(|k| *k == "刷る" || *k == "摺る") {
        if ["紙", "本", "印刷", "名刺", "ポスター", "チラシ", "ビラ", "年賀状", "札", "版", "部"]
            .iter()
            .any(|cue| b.contains(cue))
        {
            return Some(130);
        }
        return None;
    }
    if kanji_texts.iter().any(|k| *k == "擦る" || *k == "擂る" || *k == "磨る") {
        if ["マッチ", "ごま", "胡麻", "目", "手", "足", "靴", "車", "貯金", "金", "ギャンブル", "競馬", "パチンコ", "ヤスリ"]
            .iter()
            .any(|cue| b.contains(cue))
        {
            return Some(130);
        }
        return None;
    }
    if kanji_texts.iter().any(|k| *k == "剃る") {
        if ["髭", "ひげ", "ヒゲ", "毛", "眉", "頭", "顔", "すね", "脇", "剃刀", "カミソリ"]
            .iter()
            .any(|cue| b.contains(cue))
        {
            return Some(130);
        }
        return None;
    }
    if kanji_texts.iter().any(|k| *k == "掏る") {
        if ["財布", "カバン", "かばん", "鞄", "ポケット", "時計", "金", "満員", "電車"]
            .iter()
            .any(|cue| b.contains(cue))
        {
            return Some(130);
        }
        return None;
    }
    None
}

/// Infers contextual reading for major Japanese homographs (`分`, `方`, `中`, `辛い`) from left+right sentence context.
fn infer_contextual_reading<'a>(lemma: &str, surface: &str, before: &str, after: &str) -> Option<&'a str> {
    let b = before.trim_end();
    let a = after.trim_start();
    match lemma {
        "分" => {
            if let Some(last) = b.chars().last() {
                if last.is_ascii_digit()
                    || ('０'..='９').contains(&last)
                    || matches!(last, '一' | '二' | '三' | '四' | '五' | '六' | '七' | '八' | '九' | '十' | '何' | '数' | '半')
                {
                    return Some("ふん");
                }
            }
            if a.starts_with("には") || a.starts_with("だけ") || a.starts_with("に") || a.starts_with("の") || !b.is_empty() {
                return Some("ぶん");
            }
            None
        }
        "方" => {
            if b.ends_with('の') || b.ends_with("た") || b.ends_with("い") || b.ends_with("る") || b.ends_with("ない") || a.starts_with("がいい") || a.starts_with("がよい") || a.starts_with("がマシ") {
                return Some("ほう");
            }
            if b.ends_with("この") || b.ends_with("その") || b.ends_with("あの") || b.ends_with("どの") || b.ends_with("お") {
                return Some("かた");
            }
            None
        }
        "中" => {
            if b.ends_with('の') {
                return Some("なか");
            }
            if ["一日", "世界", "全国", "部屋", "体", "家", "街", "町", "国", "一年", "一晩"].iter().any(|p| b.ends_with(p)) {
                return Some("じゅう");
            }
            if ["仕事", "準備", "放送", "移動", "営業", "通話", "検索", "充電", "再生", "試合", "授業", "会議", "工事", "製作", "開発", "攻撃", "戦闘"].iter().any(|p| b.ends_with(p)) {
                return Some("ちゅう");
            }
            None
        }
        "辛い" => {
            let full_ctx = format!("{}{}{}", b, surface, a);
            if ["味", "料理", "カレー", "ラーメン", "唐辛子", "キムチ", "食べ", "食う", "辛口", "スパイス", "旨辛", "激辛"]
                .iter()
                .any(|cue| full_ctx.contains(cue))
            {
                return Some("からい");
            }
            None
        }
        _ => None,
    }
}

fn freq_rank_bonus(freq: &FreqStore, word: &str, reading: &str, is_kana_query: bool) -> i32 {
    let best_rank = freq
        .lookup(word, reading)
        .and_then(|wf| match (wf.jpdb, wf.bccwj) {
            (Some(j), Some(b)) => Some(j.min(b)),
            (Some(j), None) => Some(j),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        });
    match best_rank {
        Some(r) if r <= 500 => 56,
        Some(r) if r <= 2_000 => 42,
        Some(r) if r <= 6_000 => 28,
        Some(r) if r <= 15_000 => 14,
        Some(r) if r <= 35_000 => 4,
        Some(_) => -4,
        None => if is_kana_query { -26 } else { -10 },
    }
}

fn has_negation_cue(s: &str) -> bool {
    const NEGS: &[&str] = &[
        "ない", "なかっ", "なく", "ねえ", "ねぇ", "ねー", "ません", "ませ", "ず", "ぬ", "ん",
        "わかん", "わから", "知ら", "見えな", "聞こえな", "できな",
    ];
    NEGS.iter().any(|n| s.contains(n))
}

#[derive(Debug, Clone, Default)]
struct ContextProfile {
    en_terms: HashMap<String, f32>,
    fields: HashMap<String, f32>,
    colloquial_register: bool,
    before_ends_wo: bool,
    before_ends_ga: bool,
    before_ends_ni: bool,
    before_ends_te: bool,
}

impl ContextProfile {
    fn is_empty(&self) -> bool {
        self.en_terms.is_empty() && self.fields.is_empty()
    }

    fn absorb_word(&mut self, w: &CompactWord, weight: f32) {
        let mut added_terms: HashSet<String> = HashSet::new();
        let mut raw_stems: Vec<String> = Vec::new();
        for s in w.senses.iter().filter(|s| !s.arch_or_obs).take(2) {
            for f in &s.field {
                *self.fields.entry(f.clone()).or_insert(0.0) += weight;
                // Natural cross-domain field affinities (e.g. RPG combat `vidg` <-> `mil` firepower!)
                match f.as_str() {
                    "vidg" => {
                        *self.fields.entry("mil".to_string()).or_insert(0.0) += weight * 0.6;
                        *self.fields.entry("comp".to_string()).or_insert(0.0) += weight * 0.35;
                    }
                    "mil" => {
                        *self.fields.entry("vidg".to_string()).or_insert(0.0) += weight * 0.55;
                    }
                    "comp" => {
                        *self.fields.entry("internet".to_string()).or_insert(0.0) += weight * 0.5;
                    }
                    "internet" => {
                        *self.fields.entry("comp".to_string()).or_insert(0.0) += weight * 0.5;
                    }
                    "med" | "anat" => {
                        *self.fields.entry("biol".to_string()).or_insert(0.0) += weight * 0.45;
                        let peer = if f == "med" { "anat" } else { "med" };
                        *self.fields.entry(peer.to_string()).or_insert(0.0) += weight * 0.55;
                    }
                    "baseb" | "sumo" | "mahj" | "go" | "shogi" => {
                        *self.fields.entry("sports".to_string()).or_insert(0.0) += weight * 0.55;
                    }
                    "finc" | "econ" | "bus" => {
                        *self.fields.entry("bus".to_string()).or_insert(0.0) += weight * 0.45;
                        *self.fields.entry("finc".to_string()).or_insert(0.0) += weight * 0.45;
                    }
                    _ => {}
                }
            }
            for def in s.defs.iter().take(4) {
                for (stem, _wt) in extract_gloss_stems(def) {
                    if added_terms.insert(stem.clone()) {
                        raw_stems.push(stem);
                    }
                }
            }
        }
        // TF-IDF style gloss-length damping: specific words (`電話`, `切符`, `武器`) carry crisp weight!
        let n = raw_stems.len().max(1) as f32;
        let per_stem_w = weight / (1.0 + 0.10 * (n - 1.0));
        for stem in raw_stems {
            *self.en_terms.entry(stem.clone()).or_insert(0.0) += per_stem_w;
            expand_semantic_neighbors(&stem, per_stem_w, &mut self.en_terms, &mut self.fields);
        }
    }
}

fn is_context_candidate_slice(slice: &[char]) -> bool {
    if slice.is_empty() {
        return false;
    }
    if slice.iter().any(|&c| {
        c.is_whitespace()
            || matches!(
                c,
                '。' | '、' | '！' | '？' | '「' | '」' | '『' | '』' | '（' | '）' | '…' | '・'
                    | ',' | '.' | '!' | '?' | '(' | ')' | '[' | ']' | ':' | ';' | '/' | '-'
            )
    }) {
        return false;
    }
    // Skip single-character bare hiragana particles
    if slice.len() == 1 && ('\u{3040}'..='\u{309F}').contains(&slice[0]) {
        return false;
    }
    // Must contain at least one Japanese character (kanji/kana)
    slice.iter().any(|&c| {
        ('\u{4E00}'..='\u{9FFF}').contains(&c)
            || ('\u{3040}'..='\u{30FF}').contains(&c)
            || c == '々'
    })
}

fn normalize_en_stem(raw: &str) -> Option<String> {
    if raw.len() < 3 || !raw.bytes().all(|b| b.is_ascii_alphabetic()) {
        return None;
    }
    let mut s = raw.to_ascii_lowercase();
    // Light stemmer for English inflectional parity (weapons->weapon, lights->light, attitudes->attitude)
    if s.len() >= 5 && s.ends_with("ies") {
        s.truncate(s.len() - 3);
        s.push('y');
    } else if s.len() >= 6 && s.ends_with("ing") {
        s.truncate(s.len() - 3);
    } else if s.len() >= 5 && s.ends_with("ed") && !s.ends_with("eed") {
        s.truncate(s.len() - 2);
    } else if s.len() >= 4
        && s.ends_with('s')
        && !s.ends_with("ss")
        && !s.ends_with("us")
        && !s.ends_with("is")
    {
        s.pop();
    }
    if s.len() < 3 {
        return None;
    }
    const STOP: &[&str] = &[
        "the", "and", "for", "with", "from", "that", "this", "into", "onto", "about",
        "one", "etc", "something", "someone", "somebody", "anything", "anyone", "person",
        "people", "thing", "make", "made", "have", "had", "give", "take", "get", "put",
        "set", "use", "being", "been", "very", "much", "more", "most", "some", "such",
        "over", "under", "out", "off", "way", "act", "state", "form", "type", "kind",
        "part", "good", "bad", "big", "small", "new", "old", "own", "same", "other",
        "like", "after", "before", "without", "between", "through", "against", "during",
        "also", "only", "just", "even", "still", "well", "back", "down", "around", "away",
        "come", "turn", "keep", "hold", "become", "cause", "action", "proces", "manner",
        "condition", "quality", "degree", "amount", "esp", "often", "usually", "another",
        "within", "upon", "not", "all", "any", "but", "can", "may", "are", "was", "were",
        "will", "would", "could", "should", "has", "does", "did", "doing", "done", "each",
    ];
    if STOP.binary_search(&s.as_str()).is_ok() || STOP.contains(&s.as_str()) {
        return None;
    }
    Some(s)
}

/// Extracts normalized English content stems from a JMdict gloss, weighting parenthetical
/// selectional hints like `(the phone)`, `(e.g. the light)`, `(a ticket)`, `(of a smell, noise, etc.)` at 1.6x!
fn extract_gloss_stems(gloss: &str) -> Vec<(String, f32)> {
    let mut out: Vec<(String, f32)> = Vec::new();
    let mut depth: i32 = 0;
    let mut buf = String::new();
    let flush = |buf: &mut String, in_paren: bool, out: &mut Vec<(String, f32)>| {
        if !buf.is_empty() {
            if let Some(stem) = normalize_en_stem(buf) {
                out.push((stem, if in_paren { 1.6 } else { 1.0 }));
            }
            buf.clear();
        }
    };
    for c in gloss.chars() {
        if c == '(' || c == '[' {
            flush(&mut buf, depth > 0, &mut out);
            depth += 1;
        } else if c == ')' || c == ']' {
            flush(&mut buf, depth > 0, &mut out);
            depth = (depth - 1).max(0);
        } else if c.is_ascii_alphabetic() {
            buf.push(c);
        } else {
            flush(&mut buf, depth > 0, &mut out);
        }
    }
    flush(&mut buf, depth > 0, &mut out);
    out
}

/// Compact semantic-cluster expansion bridging common synonym pairs between neighbor glosses and target glosses.
fn expand_semantic_neighbors(
    stem: &str,
    w: f32,
    en_terms: &mut HashMap<String, f32>,
    fields: &mut HashMap<String, f32>,
) {
    match stem {
        "weapon" | "sword" | "blade" | "armor" | "armour" | "shield" | "boss" | "damage"
        | "attack" | "combat" | "battle" | "gun" | "rifle" | "cannon" | "artillery"
        | "skill" | "status" | "equip" | "equipment" | "game" | "enemy" | "monster" => {
            *fields.entry("mil".to_string()).or_insert(0.0) += w * 0.75;
            *fields.entry("vidg".to_string()).or_insert(0.0) += w * 0.85;
            *en_terms.entry("firepower".to_string()).or_insert(0.0) += w * 0.6;
        }
        "electricity" | "electric" | "electrical" | "lamp" | "bulb" | "switch" | "circuit" | "power" => {
            *en_terms.entry("light".to_string()).or_insert(0.0) += w * 0.7;
            *en_terms.entry("switch".to_string()).or_insert(0.0) += w * 0.45;
        }
        "telephone" | "phone" | "cellphone" | "smartphone" | "call" | "dial" => {
            *en_terms.entry("phone".to_string()).or_insert(0.0) += w * 0.75;
            *en_terms.entry("call".to_string()).or_insert(0.0) += w * 0.55;
            *en_terms.entry("telephone".to_string()).or_insert(0.0) += w * 0.55;
        }
        "attitude" | "mind" | "mental" | "spirit" | "heart" | "feel" | "praise" | "respect"
        | "admire" | "frustration" | "matter" | "affair" | "approach" | "stance" | "opinion"
        | "effort" | "challenge" | "wonderful" | "splendid" | "magnificent" | "positive" => {
            *en_terms.entry("attitude".to_string()).or_insert(0.0) += w * 0.65;
            *en_terms.entry("stance".to_string()).or_insert(0.0) += w * 0.5;
            *en_terms.entry("approach".to_string()).or_insert(0.0) += w * 0.5;
        }
        "body" | "spine" | "waist" | "shoulder" | "sit" | "stand" | "straight" | "stretch"
        | "bend" | "slouch" | "yoga" | "pose" | "posture" | "chair" | "correct" | "straighten" => {
            *en_terms.entry("posture".to_string()).or_insert(0.0) += w * 0.7;
            *en_terms.entry("pose".to_string()).or_insert(0.0) += w * 0.55;
        }
        "odour" | "odor" | "scent" | "smell" | "aroma" | "stink" | "fragrance" | "sound"
        | "noise" | "voice" | "taste" | "flavor" | "flavour" | "chill" | "headache" => {
            *en_terms.entry("smell".to_string()).or_insert(0.0) += w * 0.65;
            *en_terms.entry("noise".to_string()).or_insert(0.0) += w * 0.5;
            *en_terms.entry("sens".to_string()).or_insert(0.0) += w * 0.55;
        }
        "ticket" | "pass" | "stub" | "coupon" | "voucher" => {
            *en_terms.entry("ticket".to_string()).or_insert(0.0) += w * 0.75;
        }
        "eat" | "meal" | "dish" | "food" | "cook" | "cuisine" | "ramen" | "sushi" | "rice"
        | "noodle" | "tasty" | "deliciou" | "restaurant" | "kitchen" => {
            *fields.entry("food".to_string()).or_insert(0.0) += w * 0.75;
            *en_terms.entry("chopstick".to_string()).or_insert(0.0) += w * 0.5;
        }
        "river" | "stream" | "creek" | "cros" | "canal" => {
            *en_terms.entry("bridge".to_string()).or_insert(0.0) += w * 0.6;
        }
        "method" | "measure" | "policy" | "plan" | "strategy" | "proposal" | "countermeasure" => {
            *en_terms.entry("method".to_string()).or_insert(0.0) += w * 0.6;
            *en_terms.entry("measure".to_string()).or_insert(0.0) += w * 0.6;
            *en_terms.entry("adopt".to_string()).or_insert(0.0) += w * 0.45;
        }
        "life" | "fortune" | "fate" | "pride" | "honor" | "honour" | "victory" => {
            *en_terms.entry("risk".to_string()).or_insert(0.0) += w * 0.55;
            *en_terms.entry("wager".to_string()).or_insert(0.0) += w * 0.55;
            *en_terms.entry("stake".to_string()).or_insert(0.0) += w * 0.55;
        }
        _ => {}
    }
}

/// Computes pure statistical Cross-Lingual English Lesk + JMdict domain `field` score for a single sense.
fn score_sense_lesk_and_field(s: &CompactSense, ctx: &ContextProfile) -> i32 {
    if ctx.is_empty() {
        return 0;
    }
    let mut field_sc: f32 = 0.0;
    for f in &s.field {
        if let Some(&fw) = ctx.fields.get(f) {
            field_sc += fw * 30.0;
        }
    }
    field_sc = field_sc.min(58.0);

    let mut sense_stems: HashMap<String, f32> = HashMap::new();
    for def in &s.defs {
        for (stem, wt) in extract_gloss_stems(def) {
            let e = sense_stems.entry(stem).or_insert(0.0);
            if wt > *e {
                *e = wt;
            }
        }
    }
    let mut lesk_sc: f32 = 0.0;
    for (stem, stem_wt) in sense_stems {
        if let Some(&cw) = ctx.en_terms.get(&stem) {
            lesk_sc += cw * stem_wt * 14.0;
        }
    }
    lesk_sc = lesk_sc.min(62.0);
    (field_sc + lesk_sc).round() as i32
}

/// Scores an individual JMdict sense using a Bayesian log-rank prior + POS/transitivity +
/// JMdict `info` triggers + domain `field` co-occurrence + Cross-Lingual Lesk overlap!
fn score_sense_contextual(
    word: &str,
    _reading: &str,
    s: &CompactSense,
    orig_idx: usize,
    pos_hint: &str,
    sub_pos_hint: &str,
    before: &str,
    after: &str,
    surface: &str,
    ctx_profile: &ContextProfile,
) -> (i32, Option<String>) {
    // 0. Smooth Bayesian JMdict sense-rank prior (preserves default sense #0 unless real statistical evidence outweighs it!)
    let mut sc: i32 = -(13.5 * ((orig_idx + 1) as f32).ln()).round() as i32;
    let mut note: Option<String> = None;

    if s.arch_or_obs {
        sc -= 90;
    }
    if s.dated_or_form {
        sc -= 24;
    }
    if s.col_or_sl && ctx_profile.colloquial_register {
        sc += 12;
    }

    // 1. Statistical Cross-Lingual English Lesk + JMdict domain `field` score!
    let lesk_field_sc = score_sense_lesk_and_field(s, ctx_profile);
    sc += lesk_field_sc;

    // 2. Parser POS + Transitivity (`vt`/`vi`) match
    let matches_pos = match pos_hint {
        "助詞" => s.pos.iter().any(|p| p == "prt" || p == "conj" || p == "exp"),
        "助動詞" => s.pos.iter().any(|p| p == "aux" || p == "aux-v" || p == "aux-adj" || p == "cop"),
        "動詞" => is_verb_pos(&s.pos) || s.pos.iter().any(|p| p == "aux-v"),
        "形容詞" => is_adj_i_pos(&s.pos) || s.pos.iter().any(|p| p == "aux-adj"),
        "副詞" => s.pos.iter().any(|p| p == "adv" || p == "adv-to"),
        "名詞" => is_noun_pos(&s.pos) || is_adj_na_pos(&s.pos),
        "接続詞" => s.pos.iter().any(|p| p == "conj"),
        "感動詞" => s.pos.iter().any(|p| p == "int"),
        "表現" => s.pos.iter().any(|p| p == "exp" || p == "prt"),
        _ => false,
    };
    if matches_pos {
        sc += 48;
    }
    if pos_hint == "動詞" || is_verb_pos(&s.pos) {
        let has_vt = s.pos.iter().any(|p| p == "vt");
        let has_vi = s.pos.iter().any(|p| p == "vi");
        if ctx_profile.before_ends_wo {
            if has_vt {
                sc += 16;
            } else if has_vi {
                sc -= 14;
            }
        } else if ctx_profile.before_ends_ga && word != "する" {
            if has_vi && !has_vt {
                sc += 10;
            }
        }
    }

    let b = before.trim_end();
    let a = after.trim_start();
    let info_joined = s.info.join(" | ").to_ascii_lowercase();
    let defs_joined = s.defs.join("; ").to_ascii_lowercase();
    let after_te = b.ends_with('て') || b.ends_with('で');
    let is_aux_pos = s.pos.iter().any(|p| p == "aux-v" || p == "aux-adj" || p == "aux" || p == "suf");

    // 3. Auxiliary position (`〜てみる`, `〜ておく`, `〜てしまう`, `〜ていく`, `〜てくる`, `〜かける`, `〜きる`, `〜だす`, `〜すぎる`)
    if after_te && (is_aux_pos || info_joined.contains("-te form") || info_joined.contains("te-form")) {
        sc += 115;
        note = Some("Auxiliary after 〜て/で".into());
    } else if matches!(sub_pos_hint, "非自立" | "接尾") && (is_aux_pos || info_joined.contains("-masu stem") || info_joined.contains("after")) {
        sc += 95;
        if note.is_none() {
            note = Some("Auxiliary / suffix usage".into());
        }
    }

    // 4. Direct JMdict `info` usage trigger matching!
    if !info_joined.is_empty() {
        if (info_joined.contains("がする") || info_joined.contains("ga suru")) && b.ends_with('が') {
            sc += 120;
            note = Some("With が: to be sensed (smell, sound, feeling)".into());
        }
        if (info_joined.contains("にする") || info_joined.contains("ni suru")) && b.ends_with('に') {
            sc += 100;
            note = Some("With に: to decide on / turn into".into());
        }
        if (info_joined.contains("とする") || info_joined.contains("to suru")) && b.ends_with('と') {
            sc += 95;
            note = Some("With と: to treat as / suppose".into());
        }
        if (info_joined.contains("with neg") || info_joined.contains("negative sentence"))
            && (has_negation_cue(a) || has_negation_cue(surface))
        {
            sc += 85;
            note = Some("Used with negation".into());
        }
        if (info_joined.contains("-masu stem") || info_joined.contains("masu stem"))
            && !b.is_empty()
            && !b.ends_with('を')
            && !b.ends_with('が')
            && !b.ends_with('に')
            && !b.ends_with('は')
            && !b.ends_with('の')
        {
            if b.chars().last().map_or(false, |c| "いきしちにひみりぎじびえけせてねへめれげぜでべ".contains(c)) {
                sc += 95;
                note = Some("Compound verb suffix (after verb stem)".into());
            }
        }
    }

    // 4. High-frequency core Japanese word contextual sense disambiguation
    match word {
        "する" => {
            if b.ends_with('円') || b.ends_with("ドル") || b.ends_with("万円") || b.ends_with("千円") {
                if defs_joined.contains("cost") || defs_joined.contains("worth") || defs_joined.contains("price") {
                    sc += 135;
                    note = Some("After price: to cost".into());
                }
            } else if b.ends_with('年') || b.ends_with('日') || b.ends_with("時間") || b.ends_with("分") || b.ends_with("週間") || b.ends_with("か月") || b.ends_with("ヶ月") {
                if defs_joined.contains("elapse") || defs_joined.contains("pass") {
                    sc += 135;
                    note = Some("After duration: to elapse / pass".into());
                }
            } else if b.ends_with("顔をし") || b.ends_with("目をし") || b.ends_with("顔を") || b.ends_with("目を") || b.ends_with("格好を") || b.ends_with("服を") || b.ends_with("声を") {
                if defs_joined.contains("wear") || defs_joined.contains("facial expression") {
                    sc += 120;
                    note = Some("With feature/clothing: to have / wear".into());
                }
            } else if b.ends_with('が') {
                if defs_joined.contains("to be sensed") || defs_joined.contains("smell") || defs_joined.contains("noise") {
                    sc += 125;
                    note = Some("With が: to be sensed (smell, sound, feeling)".into());
                }
            } else if b.ends_with('に') {
                if defs_joined.contains("decide on") || defs_joined.contains("choose") || defs_joined.contains("cause to become") || defs_joined.contains("make (into)") {
                    sc += 95;
                    if note.is_none() {
                        note = Some("With に: to decide on / turn into".into());
                    }
                }
            } else if b.ends_with("っと") || b.ends_with("りと") || b.ends_with("りと") {
                if defs_joined.contains("to be (in a state") || defs_joined.contains("condition") {
                    sc += 105;
                    note = Some("After mimetic adverb: to be in a state / feel".into());
                }
            }
        }
        "所" | "ところ" => {
            // After a verb/adjective/negative clause (e.g. `わかんねえところ`, `いいところ`, `食べるところ`, `終わったところ`):
            // NOT a physical "place/spot"!
            let prev_is_clause = b.ends_with("ない")
                || b.ends_with("ねえ")
                || b.ends_with("ねぇ")
                || b.ends_with("ねー")
                || b.ends_with('た')
                || b.ends_with('だ')
                || b.ends_with('る')
                || b.ends_with('い');
            if prev_is_clause {
                if defs_joined.contains("place") && defs_joined.contains("spot") {
                    sc -= 55;
                }
                if (b.ends_with("てる") || b.ends_with("ている") || b.ends_with("でる") || b.ends_with("でいる"))
                    && (defs_joined.contains("middle of") || defs_joined.contains("in the midst"))
                {
                    sc += 115;
                    note = Some("After 〜ている: in the middle of doing".into());
                } else if (b.ends_with('た') || b.ends_with('だ'))
                    && (defs_joined.contains("just finished") || defs_joined.contains("just did") || defs_joined.contains("after past"))
                {
                    sc += 110;
                    note = Some("After 〜た: just finished doing".into());
                } else if defs_joined.contains("aspect") || defs_joined.contains("feature") || defs_joined.contains("point") || defs_joined.contains("part") {
                    sc += 105;
                    note = Some("After clause: point / aspect / part".into());
                }
            }
        }
        "良く" | "よく" => {
            if has_negation_cue(a) {
                if defs_joined.contains("nicely") || defs_joined.contains("properly") || defs_joined.contains("well") || defs_joined.contains("thoroughly") {
                    sc += 85;
                    note = Some("With negative: not really / not well".into());
                }
            }
        }
        "分" => {
            if a.starts_with("には") {
                if defs_joined.contains("extent") || defs_joined.contains("degree") || defs_joined.contains("portion") || defs_joined.contains("part") {
                    sc += 95;
                    note = Some("〜分には: as far as ... goes / for the purpose of".into());
                }
            }
        }
        _ => {}
    }

    (sc, note)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum DeinflectKind {
    None,
    Verb,
    VerbIchidan,
    VerbGodan,
    AdjI,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DeinflectMode {
    Exact,
    Conjugated,
    ColloqAux,
    Stem,
}

/// Fast multi-step Japanese verb/adjective de-inflector (handles polite, past, te-form, negative,
/// passive, causative, Godan potential, tai-form, i-adj inflections, and masu/a/e/onbin stems —
/// strictly distinguishing Ichidan v1 from Godan v5* so e.g. せない never falsely matches Godan 競る!).
fn deinflect_multi(surface: &str) -> Vec<(String, DeinflectMode, DeinflectKind)> {
    let mut results: Vec<(String, DeinflectMode, DeinflectKind)> =
        vec![(surface.to_string(), DeinflectMode::Exact, DeinflectKind::None)];
    let mut seen: HashSet<(String, DeinflectKind)> = HashSet::new();
    seen.insert((surface.to_string(), DeinflectKind::None));

    // Rules: (inflected_suffix, replacement_endings, mode, kind)
    const RULES: &[(&str, &[&str], DeinflectMode, DeinflectKind)] = &[
        // Polite & compound verb endings
        ("ませんでした", &["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("ました", &["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("ません", &["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("ます", &["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("ましょう", &["る", "う", "く", "ぐ", "す", "つ", "ぬ", "ぶ", "む"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("っている", &["う", "つ", "る", "く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("っていた", &["う", "つ", "る", "く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いている", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いていた", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いでいる", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いでいた", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("している", &["す", "する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("していた", &["す", "する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("んでいる", &["む", "ぶ", "ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("んでいた", &["む", "ぶ", "ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ている", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("ていた", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("ていました", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("てきた", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("てきます", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("てきました", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        // Godan past-negative & negative-te (わなかった / かなかった / ななかった / etc.)
        ("わなかった", &["う"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("かなかった", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("がなかった", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("さなかった", &["す"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("たなかった", &["つ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ななかった", &["ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ばなかった", &["ぶ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("まなかった", &["む"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("らなかった", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("わなくて", &["う"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("かなくて", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("がなくて", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("さなくて", &["す"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("たなくて", &["つ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ななくて", &["ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ばなくて", &["ぶ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("まなくて", &["む"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("らなくて", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        // Ichidan past-negative, negative-te, passive/potential, causative
        ("なかった", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("なくて", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("られない", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("られた", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("られる", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("させない", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("させた", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("させる", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        // Suru irregulars
        ("された", &["する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("される", &["する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("しない", &["する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("しなかった", &["する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("しました", &["する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("します", &["する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        // Godan te / ta / tara onbin forms
        ("って", &["う", "つ", "る", "く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("った", &["う", "つ", "る", "く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ったら", &["う", "つ", "る", "く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いて", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いた", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いで", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("いだ", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("して", &["す", "する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("した", &["す", "する"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        ("んで", &["む", "ぶ", "ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("んだ", &["む", "ぶ", "ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        // Godan negative, passive, causative
        ("わない", &["う"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("かない", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("がない", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("さない", &["す"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("たない", &["つ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("なない", &["ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ばない", &["ぶ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("まない", &["む"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("らない", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("われる", &["う"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("かれる", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("がれる", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("される", &["す"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("たれる", &["つ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("なれる", &["ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ばれる", &["ぶ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("まれる", &["む"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("られる", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("わせる", &["う"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("かせる", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("がせる", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("させる", &["す"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("たせる", &["つ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("なせる", &["ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ばせる", &["ぶ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ませる", &["む"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("らせる", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        // Godan potential (可能形: ほっとける -> ほっとく, 行ける -> 行く, 読める -> 読む, 話せる -> 話す, etc.)
        ("える", &["う"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ける", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("げる", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("せる", &["す"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("てる", &["つ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ねる", &["ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("べる", &["ぶ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("める", &["む"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("れる", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        // Godan conditional (-eba)
        ("えば", &["う"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("けば", &["く"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("げば", &["ぐ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("せば", &["す"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("てば", &["つ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("ねば", &["ぬ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("べば", &["ぶ"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("めば", &["む"], DeinflectMode::Conjugated, DeinflectKind::VerbGodan),
        ("れば", &["る"], DeinflectMode::Conjugated, DeinflectKind::Verb),
        // Strictly Ichidan (v1) general endings — NEVER match Godan v5r like 競る/切る!
        ("て", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("た", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("ない", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("たい", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        ("よう", &["る"], DeinflectMode::Conjugated, DeinflectKind::VerbIchidan),
        // Bare stems (Godan i-stem, a-stem, e-potential-stem, onbin っ/ん/い-stem & Ichidan stem — used when followed by verb aux!)
        ("い", &["う", "く", "ぐ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("き", &["く"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("ぎ", &["ぐ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("し", &["す"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("ち", &["つ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("に", &["ぬ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("び", &["ぶ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("み", &["む"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("り", &["る"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("わ", &["う"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("か", &["く"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("が", &["ぐ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("さ", &["す"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("た", &["つ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("な", &["ぬ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("ば", &["ぶ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("ま", &["む"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("ら", &["る"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("え", &["う"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("け", &["く"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("げ", &["ぐ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("せ", &["す"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("て", &["つ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("ね", &["ぬ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("べ", &["ぶ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("め", &["む"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("れ", &["る"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("っ", &["う", "つ", "る", "く"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("ん", &["む", "ぶ", "ぬ"], DeinflectMode::Stem, DeinflectKind::VerbGodan),
        ("", &["る"], DeinflectMode::Stem, DeinflectKind::VerbIchidan),
        // i-adjective inflections (including colloquial emphatic clipped `stem + っ/ッ` like まずっ -> まずい, すごっ -> すごい, 寒っ -> 寒い!)
        ("くなかった", &["い"], DeinflectMode::Conjugated, DeinflectKind::AdjI),
        ("くない", &["い"], DeinflectMode::Conjugated, DeinflectKind::AdjI),
        ("かった", &["い"], DeinflectMode::Conjugated, DeinflectKind::AdjI),
        ("くて", &["い"], DeinflectMode::Conjugated, DeinflectKind::AdjI),
        ("ければ", &["い"], DeinflectMode::Conjugated, DeinflectKind::AdjI),
        ("っ", &["い"], DeinflectMode::Conjugated, DeinflectKind::AdjI),
        ("ッ", &["い"], DeinflectMode::Conjugated, DeinflectKind::AdjI),
        ("く", &["い"], DeinflectMode::Stem, DeinflectKind::AdjI),
        ("さ", &["い"], DeinflectMode::Stem, DeinflectKind::AdjI),
    ];

    // Preprocess colloquial surface variants cleanly before running rules:
    //   - Phonetic spelling variants (なきゃ/ねえ/んかった/たかった -> ない/なかった/たい): keep normal Conjugated priority.
    //   - Auxiliary verb contractions (ちゃう/てる/とく/とける/とけない -> て/で): tagged `is_aux = true` (`ColloqAux`)
    //     so direct lexical verbs like `ほっとける -> ほっとく` ALWAYS outrank auxiliary rewrites like `ほっとける -> ほって -> 掘る`!
    let mut work_surfaces: Vec<(String, bool)> = vec![(surface.to_string(), false)];
    let mut push_work = |s: String, is_aux: bool| {
        if !s.is_empty() && !work_surfaces.iter().any(|(w, a)| w == &s && *a == is_aux) {
            work_surfaces.push((s, is_aux));
        }
    };
    const PHONETIC_REWRITES: &[(&str, &str)] = &[
        ("なきゃ", "ない"),
        ("なくちゃ", "ない"),
        ("なけりゃ", "ない"),
        ("ねえ", "ない"),
        ("ねぇ", "ない"),
        ("ねー", "ない"),
        ("んかった", "なかった"),
        ("たかった", "たい"),
        ("たくない", "たい"),
        ("たくなかった", "たい"),
    ];
    const AUX_REWRITES: &[(&str, &str)] = &[
        ("ちゃった", "て"),
        ("ちゃって", "て"),
        ("ちゃう", "て"),
        ("ちゃえ", "て"),
        ("ちまった", "て"),
        ("ちまって", "て"),
        ("ちまう", "て"),
        ("じゃった", "で"),
        ("じゃって", "で"),
        ("じゃう", "で"),
        ("じまった", "で"),
        ("じまって", "で"),
        ("じまう", "で"),
        ("てない", "て"),
        ("てなかった", "て"),
        ("てます", "て"),
        ("てました", "て"),
        ("てる", "て"),
        ("てた", "て"),
        ("てて", "て"),
        ("でない", "で"),
        ("でなかった", "で"),
        ("でます", "で"),
        ("でました", "で"),
        ("でる", "で"),
        ("でた", "で"),
        ("でて", "で"),
        ("といた", "て"),
        ("といて", "て"),
        ("とけない", "て"),
        ("とける", "て"),
        ("とく", "て"),
        ("とけ", "て"),
        ("どいた", "で"),
        ("どいて", "で"),
        ("どける", "で"),
        ("どく", "で"),
        ("どけ", "で"),
    ];
    for &(colloq, norm) in PHONETIC_REWRITES {
        if let Some(st) = surface.strip_suffix(colloq) {
            if st.chars().count() >= 1 {
                push_work(format!("{}{}", st, norm), false);
            }
        }
    }
    for &(colloq, norm) in AUX_REWRITES {
        if let Some(st) = surface.strip_suffix(colloq) {
            if st.chars().count() >= 1 {
                push_work(format!("{}{}", st, norm), true);
            }
        }
    }

    for (cur_surf, is_aux) in &work_surfaces {
        for &(suffix, repls, mode, kind) in RULES {
            let eff_mode = if *is_aux && mode == DeinflectMode::Conjugated {
                DeinflectMode::ColloqAux
            } else {
                mode
            };
            if suffix.is_empty() {
                // Only append る to stems that end in an e-row or i-row kana (e.g. 始め -> 始める)
                if let Some(last) = cur_surf.chars().last() {
                    let is_ichidan_stem_kana = "えけせてねへめれげぜでべぺいきしちにひみりぎじぢびぴ".contains(last);
                    if is_ichidan_stem_kana && cur_surf.chars().count() >= 2 {
                        let cand = format!("{}る", cur_surf);
                        if seen.insert((cand.clone(), kind)) {
                            results.push((cand, eff_mode, kind));
                        }
                    }
                }
                continue;
            }
            if let Some(stem) = cur_surf.strip_suffix(suffix) {
                if stem.chars().count() >= 1 {
                    for &r in repls {
                        let cand = format!("{}{}", stem, r);
                        if seen.insert((cand.clone(), kind)) {
                            results.push((cand, eff_mode, kind));
                        }
                    }
                }
            }
        }
    }

    // Multi-step BFS chaining (2 passes of STEP2 -> handles 3-4 layer stacks like 食べさせられなかった, 死なせたくなかった, 殺されちまった, ほっとけねえ!)
    const STEP2: &[(&str, &[&str], DeinflectKind)] = &[
        // Causative-passive combined stems (食べさせられる, 殺させられる)
        ("させられ", &["る"], DeinflectKind::VerbIchidan),
        ("わせられ", &["う"], DeinflectKind::VerbGodan),
        ("かせられ", &["く"], DeinflectKind::VerbGodan),
        ("がせられ", &["ぐ"], DeinflectKind::VerbGodan),
        ("させられ", &["す"], DeinflectKind::VerbGodan),
        ("たせられ", &["つ"], DeinflectKind::VerbGodan),
        ("なせられ", &["ぬ"], DeinflectKind::VerbGodan),
        ("ばせられ", &["ぶ"], DeinflectKind::VerbGodan),
        ("ませられ", &["む"], DeinflectKind::VerbGodan),
        ("らせられ", &["る"], DeinflectKind::VerbGodan),
        // Causative & passive stems
        ("わせ", &["う"], DeinflectKind::VerbGodan),
        ("かせ", &["く"], DeinflectKind::VerbGodan),
        ("がせ", &["ぐ"], DeinflectKind::VerbGodan),
        ("させ", &["す"], DeinflectKind::VerbGodan),
        ("させ", &["る"], DeinflectKind::VerbIchidan),
        ("たせ", &["つ"], DeinflectKind::VerbGodan),
        ("なせ", &["ぬ"], DeinflectKind::VerbGodan),
        ("ばせ", &["ぶ"], DeinflectKind::VerbGodan),
        ("ませ", &["む"], DeinflectKind::VerbGodan),
        ("らせ", &["る"], DeinflectKind::VerbGodan),
        ("われ", &["う"], DeinflectKind::VerbGodan),
        ("かれ", &["く"], DeinflectKind::VerbGodan),
        ("がれ", &["ぐ"], DeinflectKind::VerbGodan),
        ("され", &["す"], DeinflectKind::VerbGodan),
        ("たれ", &["つ"], DeinflectKind::VerbGodan),
        ("なれ", &["ぬ"], DeinflectKind::VerbGodan),
        ("ばれ", &["ぶ"], DeinflectKind::VerbGodan),
        ("まれ", &["む"], DeinflectKind::VerbGodan),
        ("られ", &["る"], DeinflectKind::Verb),
        // Godan i-stems & onbin stems
        ("い", &["う", "く", "ぐ"], DeinflectKind::VerbGodan),
        ("き", &["く"], DeinflectKind::VerbGodan),
        ("ぎ", &["ぐ"], DeinflectKind::VerbGodan),
        ("し", &["す"], DeinflectKind::VerbGodan),
        ("ち", &["つ"], DeinflectKind::VerbGodan),
        ("に", &["ぬ"], DeinflectKind::VerbGodan),
        ("び", &["ぶ"], DeinflectKind::VerbGodan),
        ("み", &["む"], DeinflectKind::VerbGodan),
        ("り", &["る"], DeinflectKind::VerbGodan),
        ("っ", &["う", "つ", "る", "く"], DeinflectKind::VerbGodan),
        ("ん", &["む", "ぶ", "ぬ"], DeinflectKind::VerbGodan),
        // Godan potential e-stems (ほっとけ -> ほっとく, 行け -> 行く, 読め -> 読む)
        ("え", &["う"], DeinflectKind::VerbGodan),
        ("け", &["く"], DeinflectKind::VerbGodan),
        ("げ", &["ぐ"], DeinflectKind::VerbGodan),
        ("せ", &["す"], DeinflectKind::VerbGodan),
        ("て", &["つ"], DeinflectKind::VerbGodan),
        ("ね", &["ぬ"], DeinflectKind::VerbGodan),
        ("べ", &["ぶ"], DeinflectKind::VerbGodan),
        ("め", &["む"], DeinflectKind::VerbGodan),
        ("れ", &["る"], DeinflectKind::VerbGodan),
    ];
    for _depth in 0..2 {
        let frontier: Vec<(String, DeinflectMode)> = results
            .iter()
            .skip(1)
            .filter(|(s, m, _)| matches!(*m, DeinflectMode::Conjugated | DeinflectMode::ColloqAux) && s.chars().count() >= 2 && s.ends_with('る'))
            .map(|(s, m, _)| (s.clone(), *m))
            .collect();
        let mut added = false;
        for (mid, mid_mode) in frontier {
            if let Some(base) = mid.strip_suffix('る') {
                for &(suf, repls, kind) in STEP2 {
                    if let Some(st) = base.strip_suffix(suf) {
                        if st.chars().count() >= 1 {
                            for &r in repls {
                                let cand = format!("{}{}", st, r);
                                if seen.insert((cand.clone(), kind)) {
                                    results.push((cand, mid_mode, kind));
                                    added = true;
                                }
                            }
                        }
                    }
                }
            }
        }
        if !added {
            break;
        }
    }

    results
}

/* ================= COMPACT LOCAL JMNEDICT (740K JAPANESE PROPER NAMES) ================= */
#[derive(Debug, Clone)]
struct CompactName {
    reading: String,
    kind: String,
    gloss: String,
    priority: u8,
}

#[derive(Default)]
pub struct LocalNameDict {
    by_surface: HashMap<String, Vec<CompactName>>,
    count: usize,
}

#[derive(Deserialize)]
struct RawNmWord {
    #[serde(default)]
    kanji: Vec<RawNmText>,
    #[serde(default)]
    kana: Vec<RawNmText>,
    #[serde(default)]
    translation: Vec<RawNmTrans>,
}

#[derive(Deserialize)]
struct RawNmText {
    text: String,
}

#[derive(Deserialize)]
struct RawNmTrans {
    #[serde(default, rename = "type")]
    kind: Vec<String>,
    #[serde(default)]
    translation: Vec<RawNmText>,
}

fn friendly_name_type(code: &str) -> (&'static str, u8) {
    match code {
        "place" => ("Place", 40),
        "surname" => ("Surname", 36),
        "person" => ("Person", 30),
        "work" => ("Work", 26),
        "station" => ("Station", 24),
        "fict" | "char" => ("Character", 25),
        "company" => ("Company", 22),
        "organization" | "group" => ("Org", 20),
        "product" => ("Product", 18),
        "myth" | "leg" | "dei" => ("Myth/Deity", 22),
        "given" | "masc" | "fem" => ("Given name", 14),
        _ => ("Proper noun", 8),
    }
}

impl LocalNameDict {
    pub fn load_from_file(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Cannot open JMnedict: {}", e))?;
        let reader = BufReader::with_capacity(1 << 20, file);

        let mut dict = LocalNameDict {
            by_surface: HashMap::with_capacity(320_000),
            count: 0,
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
            let Ok(raw) = serde_json::from_str::<RawNmWord>(json_str) else {
                continue;
            };
            let Some(reading) = raw.kana.first().map(|k| k.text.clone()) else {
                continue;
            };
            let mut prio_sum: u16 = 0;
            let mut kinds: Vec<&'static str> = Vec::new();
            let mut glosses: Vec<String> = Vec::new();
            for tr in raw.translation {
                for tc in &tr.kind {
                    let (lbl, pr) = friendly_name_type(tc);
                    if !kinds.contains(&lbl) {
                        kinds.push(lbl);
                        prio_sum = prio_sum.saturating_add(pr as u16);
                    }
                }
                for g in tr.translation {
                    if !g.text.is_empty() && !glosses.contains(&g.text) && glosses.len() < 3 {
                        glosses.push(g.text);
                    }
                }
            }
            if glosses.is_empty() {
                continue;
            }
            // Prefer native Japanese readings when a name has both Place & Surname (e.g. 中山 なかやま vs ちゅうざん)
            if kinds.contains(&"Place") && kinds.contains(&"Surname") {
                prio_sum = prio_sum.saturating_add(25);
            }
            let best_prio: u8 = prio_sum.min(255) as u8;
            let kind = if kinds.is_empty() {
                "Proper noun".to_string()
            } else {
                kinds.join(", ")
            };
            let gloss = glosses.join("; ");

            // Index kanji forms (or kana form if pure katakana/kana proper name like ゴン)
            let surfaces: Vec<String> = if !raw.kanji.is_empty() {
                raw.kanji.into_iter().map(|k| k.text).collect()
            } else if reading.chars().count() >= 2 {
                vec![reading.clone()]
            } else {
                continue;
            };

            for surf in surfaces {
                if surf.chars().count() < 2 {
                    continue;
                }
                let slot = dict.by_surface.entry(surf).or_default();
                // Keep at most 4 highest-priority readings per surface; merge same reading cumulatively!
                if let Some(existing) = slot.iter_mut().find(|x| x.reading == reading) {
                    existing.priority = existing.priority.saturating_add(best_prio);
                    for k in kind.split(", ") {
                        if !existing.kind.split(", ").any(|ek| ek == k) {
                            existing.kind.push_str(", ");
                            existing.kind.push_str(k);
                        }
                    }
                    if !existing.gloss.contains(&gloss) && existing.gloss.len() < 60 {
                        existing.gloss.push_str("; ");
                        existing.gloss.push_str(&gloss);
                    }
                } else if slot.len() < 4 {
                    slot.push(CompactName {
                        reading: reading.clone(),
                        kind: kind.clone(),
                        gloss: gloss.clone(),
                        priority: best_prio,
                    });
                    dict.count += 1;
                } else if let Some((min_idx, min_item)) =
                    slot.iter().enumerate().min_by_key(|(_, x)| x.priority)
                {
                    if best_prio > min_item.priority {
                        slot[min_idx] = CompactName {
                            reading: reading.clone(),
                            kind: kind.clone(),
                            gloss: gloss.clone(),
                            priority: best_prio,
                        };
                    }
                }
            }
        }
        Ok(dict)
    }

    pub fn name_count(&self) -> usize {
        self.count
    }

    pub fn has_proper_name(&self, term: &str) -> bool {
        self.by_surface.contains_key(term)
    }

    pub fn lookup_exact(&self, term: &str) -> Vec<DictEntry> {
        let Some(items) = self.by_surface.get(term) else {
            return Vec::new();
        };
        let mut sorted = items.clone();
        sorted.sort_by(|a, b| b.priority.cmp(&a.priority).then_with(|| a.reading.cmp(&b.reading)));
        sorted
            .into_iter()
            .take(4)
            .map(|it| DictEntry {
                word: term.to_string(),
                reading: it.reading,
                is_common: false,
                jlpt: Vec::new(),
                senses: vec![DictSense {
                    pos: vec![it.kind],
                    defs: vec![it.gloss],
                    info: Vec::new(),
                }],
                other_forms: Vec::new(),
                pitch: Vec::new(),
                freq: None,
                mono_defs: Vec::new(),
            mono_source: None,
            mono_groups: Vec::new(),
                mono_comp_pct: None,
                mono_unknowns: Vec::new(),
                mono_ready: false,
                matched_phrase: None,
                context_note: None,
                inflection: Vec::new(),
                is_expression: false,
            })
            .collect()
    }

    pub fn lookup_span(
        &self,
        search_chars: &[char],
        min_len: usize,
        max_len: usize,
        strip_chars: &dyn Fn(char) -> bool,
    ) -> Vec<DictEntry> {
        for len in (min_len..=max_len).rev() {
            let sub: String = search_chars[..len].iter().collect();
            if sub.chars().any(strip_chars) {
                continue;
            }
            let hits = self.lookup_exact(&sub);
            if !hits.is_empty() {
                return hits;
            }
        }
        Vec::new()
    }
}

// ================= MULTI-CORPUS FREQUENCY ENGINE (JPDB v2.2 + BCCWJ) =================

/// Maps a JPDB v2.2 rank into one of 8 empirical frequency bands:
/// 0: 1..=500, 1: 501..=1000, 2: 1001..=2000, 3: 2001..=3500,
/// 4: 3501..=6000, 5: 6001..=10000, 6: 10001..=20000, 7: >20000 or unranked.
pub fn jpdb_rank_band(rank: Option<u32>) -> usize {
    match rank {
        Some(r) if r <= 500 => 0,
        Some(r) if r <= 1_000 => 1,
        Some(r) if r <= 2_000 => 2,
        Some(r) if r <= 3_500 => 3,
        Some(r) if r <= 6_000 => 4,
        Some(r) if r <= 10_000 => 5,
        Some(r) if r <= 20_000 => 6,
        _ => 7,
    }
}

#[derive(Default)]
pub struct FreqStore {
    jpdb: HashMap<String, u32>,
    bccwj: HashMap<String, u32>,
    jpdb_band_totals: [u32; 8],
}

fn load_freq_tsv(path: &Path) -> HashMap<String, u32> {
    let mut map = HashMap::new();
    let Ok(file) = File::open(path) else { return map };
    let reader = BufReader::with_capacity(1 << 20, file);
    for line_res in reader.lines() {
        let Ok(line) = line_res else { continue };
        let Some((term, rank_s)) = line.split_once('\t') else { continue };
        let Ok(rank) = rank_s.trim().parse::<u32>() else { continue };
        if rank == 0 || term.is_empty() {
            continue;
        }
        map.entry(term.to_string())
            .and_modify(|e| {
                if rank < *e {
                    *e = rank;
                }
            })
            .or_insert(rank);
    }
    map
}

impl FreqStore {
    pub fn load_from_dir(freq_dir: &Path) -> Self {
        let jpdb = load_freq_tsv(&freq_dir.join("jpdb.tsv"));
        let bccwj = load_freq_tsv(&freq_dir.join("bccwj.tsv"));
        let mut jpdb_band_totals = [0u32; 8];
        for &r in jpdb.values() {
            jpdb_band_totals[jpdb_rank_band(Some(r))] += 1;
        }
        Self { jpdb, bccwj, jpdb_band_totals }
    }

    pub fn jpdb_count(&self) -> usize {
        self.jpdb.len()
    }

    pub fn bccwj_count(&self) -> usize {
        self.bccwj.len()
    }

    pub fn jpdb_band_totals(&self) -> &[u32; 8] {
        &self.jpdb_band_totals
    }

    pub fn jpdb_rank(&self, word: &str) -> Option<u32> {
        self.jpdb.get(word).copied()
    }

    pub fn jpdb_rank_with_reading(&self, word: &str, reading: &str) -> Option<u32> {
        self.jpdb
            .get(word)
            .copied()
            .or_else(|| if !reading.is_empty() { self.jpdb.get(reading).copied() } else { None })
    }

    /// Smooth [0.4 .. 5.0] dictionary commonality score blending JPDB v2.2 (65%) + BCCWJ (35%).
    pub fn dict_star_score(&self, word: &str, reading: &str) -> f64 {
        fn rank_to_stars(rank: u32) -> f64 {
            let r = (rank as f64).max(1.0);
            (5.0 - 0.72 * (r / 250.0).max(1.0).ln()).clamp(0.4, 5.0)
        }
        let Some(wf) = self.lookup(word, reading) else {
            return 0.5;
        };
        match (wf.jpdb, wf.bccwj) {
            (Some(j), Some(b)) => rank_to_stars(j) * 0.65 + rank_to_stars(b) * 0.35,
            (Some(j), None) => rank_to_stars(j),
            (None, Some(b)) => rank_to_stars(b),
            (None, None) => 0.5,
        }
    }

    /// Headword-specific frequency rank for homophone disambiguation:
    /// checks exact kanji headword first, only falling back to kana reading when `prefer_kana` (`uk` or kana-only) is true!
    pub fn headword_rank(&self, word: &str, reading: &str, prefer_kana: bool) -> u32 {
        let j_word = self.jpdb.get(word).copied();
        let b_word = self.bccwj.get(word).copied();
        let j = if prefer_kana {
            let jr = if !reading.is_empty() { self.jpdb.get(reading).copied() } else { None };
            match (j_word, jr) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            }
        } else {
            j_word
        };
        let b = if prefer_kana {
            let br = if !reading.is_empty() { self.bccwj.get(reading).copied() } else { None };
            match (b_word, br) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            }
        } else {
            b_word
        };
        match (j, b) {
            (Some(jv), Some(bv)) => jv.min(bv),
            (Some(jv), None) => jv,
            (None, Some(bv)) => bv,
            (None, None) => u32::MAX,
        }
    }

    pub fn lookup(&self, word: &str, reading: &str) -> Option<WordFreq> {
        let jpdb = self
            .jpdb
            .get(word)
            .copied()
            .or_else(|| if !reading.is_empty() { self.jpdb.get(reading).copied() } else { None });
        let bccwj = self
            .bccwj
            .get(word)
            .copied()
            .or_else(|| if !reading.is_empty() { self.bccwj.get(reading).copied() } else { None });
        if jpdb.is_none() && bccwj.is_none() {
            None
        } else {
            Some(WordFreq { jpdb, bccwj })
        }
    }
}

// ================= KANJIUM TOKYO PITCH ACCENT DB =================

#[derive(Default)]
pub struct PitchStore {
    /// surface -> Vec<(reading, downsteps)>
    by_word: HashMap<String, Vec<(String, String)>>,
    count: usize,
}

impl PitchStore {
    pub fn load_from_file(path: &Path) -> Self {
        let mut store = Self::default();
        let Ok(file) = File::open(path) else { return store };
        let reader = BufReader::with_capacity(1 << 20, file);
        for line_res in reader.lines() {
            let Ok(line) = line_res else { continue };
            let mut parts = line.split('\t');
            let Some(word) = parts.next() else { continue };
            let Some(reading) = parts.next() else { continue };
            let Some(accent) = parts.next() else { continue };
            let w = word.trim();
            let r = reading.trim();
            let a = accent.trim();
            if w.is_empty() || a.is_empty() {
                continue;
            }
            store
                .by_word
                .entry(w.to_string())
                .or_default()
                .push((r.to_string(), a.to_string()));
            store.count += 1;
        }
        store
    }

    pub fn entry_count(&self) -> usize {
        self.count
    }

    pub fn lookup(&self, word: &str, reading: &str) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let read_hira: String = reading
            .chars()
            .map(|c| {
                let u = c as u32;
                if (0x30A1..=0x30F6).contains(&u) {
                    char::from_u32(u - 0x60).unwrap_or(c)
                } else {
                    c
                }
            })
            .collect();
        if let Some(list) = self.by_word.get(word) {
            for (r, a) in list {
                if read_hira.is_empty() || r.is_empty() || *r == read_hira {
                    for piece in a.split(',') {
                        let p = piece.trim();
                        if !p.is_empty() && !out.iter().any(|x| x == p) {
                            out.push(p.to_string());
                        }
                    }
                }
            }
            if out.is_empty() {
                if let Some((_, a)) = list.first() {
                    for piece in a.split(',') {
                        let p = piece.trim();
                        if !p.is_empty() && !out.iter().any(|x| x == p) {
                            out.push(p.to_string());
                        }
                    }
                }
            }
        }
        if out.is_empty() && !read_hira.is_empty() && read_hira != word {
            if let Some(list) = self.by_word.get(&read_hira) {
                for (_, a) in list.iter().take(2) {
                    for piece in a.split(',') {
                        let p = piece.trim();
                        if !p.is_empty() && !out.iter().any(|x| x == p) {
                            out.push(p.to_string());
                        }
                    }
                }
            }
        }
        out.truncate(3);
        out
    }
}

// ================= ANIME / COLLOQUIAL / INTERNET SLANG & CHARACTER LOOKUP =================

pub fn slang_lookup(term: &str) -> Vec<DictEntry> {
    let clean = term.trim();
    let hit: Option<(&str, &str, &str, &str)> = match clean {
        "むっさい" | "むっさ" => Some(("むっさい", "むっさい", "Colloquial / Slang", "shabby; scruffy; unkempt; grungy (colloquial contraction of むさくるしい)")),
        "草" => Some(("草", "くさ", "Internet Slang", "lol; lmao (from www looking like grass)")),
        "ガチ" | "がち" => Some(("ガチ", "がち", "Colloquial / Slang", "for real; seriously; dead serious; genuine")),
        "マジ" | "まじ" => Some(("マジ", "まじ", "Colloquial / Slang", "really; seriously; no kidding")),
        "厨二病" | "中二病" => Some(("厨二病", "ちゅうにびょう", "Anime / Net Slang", "eighth-grader syndrome; adolescent delusions of grandeur")),
        "ツンデレ" | "つんでれ" => Some(("ツンデレ", "つんでれ", "Anime Slang", "tsundere; initially cold or hostile before gradually showing a warm side")),
        "ヤンデレ" | "やんでれ" => Some(("ヤンデレ", "やんでれ", "Anime Slang", "yandere; obsessively and dangerously devoted lover")),
        "推し" => Some(("推し", "おし", "Slang", "favorite character/idol; bias; one's top pick")),
        "神回" => Some(("神回", "かみかい", "Anime Slang", "god-tier episode; legendary episode")),
        "黒歴史" => Some(("黒歴史", "くろれきし", "Slang", "dark past; embarrassing history one wants to forget")),
        "リア充" => Some(("リア充", "りあじゅう", "Internet Slang", "normie; someone with a fulfilling real-world social/love life")),
        "ワンチャン" => Some(("ワンチャン", "わんちゃん", "Colloquial / Slang", "maybe; there's a chance; one shot (from 'one chance')")),
        "ぶっちゃけ" => Some(("ぶっちゃけ", "ぶっちゃけ", "Colloquial", "frankly; honestly; to be blunt")),
        "エモい" => Some(("エモい", "えもい", "Slang", "emotional; nostalgic; deeply moving; aesthetic")),
        "バズる" => Some(("バズる", "ばずる", "Internet Slang", "to go viral on social media")),
        "チート" => Some(("チート", "ちーと", "Anime / Gaming Slang", "overpowered; broken; cheat-level ability")),
        "うざい" | "ウザい" | "うぜえ" | "うぜぇ" => Some(("うざい", "うざい", "Colloquial / Slang", "annoying; irritating; obnoxious")),
        "キモい" | "きもい" => Some(("キモい", "きもい", "Colloquial / Slang", "gross; creepy; disgusting (from 気持ち悪い)")),
        "だるい" | "ダルい" => Some(("だるい", "だるい", "Colloquial / Slang", "sluggish; tedious; a pain; can't be bothered")),
        "すげえ" | "すげぇ" | "スゲー" => Some(("すげえ", "すげえ", "Colloquial", "awesome; amazing; crazy (colloquial for すごい)")),
        "やべえ" | "やべぇ" | "ヤベー" => Some(("やべえ", "やべえ", "Colloquial / Slang", "oh crap; crazy; insane; awesome (colloquial for やばい)")),
        "ラボメン" => Some(("ラボメン", "らぼめん", "Anime Term", "Lab Member (short for ラボラトリー・メンバー)")),
        "世界線" => Some(("世界線", "せかいせん", "Sci-Fi / Physics", "world line; timeline / parallel branch of spacetime")),
        "タイムリープ" => Some(("タイムリープ", "たいむりーぷ", "Sci-Fi / Anime", "time leap; sending one's consciousness/memories back in time")),
        "トゥットゥルー" => Some(("トゥットゥルー", "とぅっとぅるー", "Catchphrase", "Tuturu! (Mayuri's cheerful signature greeting)")),
        _ => None,
    };
    let Some((w, r, pos, def)) = hit else { return Vec::new() };
    vec![DictEntry {
        word: w.to_string(),
        reading: r.to_string(),
        is_common: true,
        jlpt: Vec::new(),
        senses: vec![DictSense {
            pos: vec![pos.to_string()],
            defs: vec![def.to_string()],
            info: Vec::new(),
        }],
        other_forms: Vec::new(),
        pitch: Vec::new(),
        freq: None,
        mono_defs: Vec::new(),
        mono_source: None,
        mono_groups: Vec::new(),
        mono_comp_pct: None,
        mono_unknowns: Vec::new(),
        mono_ready: false,
        matched_phrase: None,
        context_note: None,
        inflection: Vec::new(),
        is_expression: false,
    }]
}

pub fn lookup_series_characters(
    term: &str,
    chars: &[crate::kitsunekko::SeriesCharacter],
    series_title: &str,
) -> Vec<DictEntry> {
    let clean = term.trim();
    if clean.is_empty() || chars.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for ch in chars {
        let matched = ch.native.replace(' ', "") == clean
            || ch.aliases.iter().any(|a| a == clean);
        if matched {
            let role_lbl = match ch.role.as_str() {
                "MAIN" => "Main Character",
                "SUPPORTING" => "Supporting Character",
                _ => "Character",
            };
            let def = if !series_title.is_empty() {
                format!("{} — {} in {}", ch.full_name, role_lbl, series_title)
            } else {
                format!("{} ({})", ch.full_name, role_lbl)
            };
            out.push(DictEntry {
                word: clean.to_string(),
                reading: if ch.native != clean { ch.native.clone() } else { String::new() },
                is_common: false,
                jlpt: Vec::new(),
                senses: vec![DictSense {
                    pos: vec![role_lbl.to_string()],
                    defs: vec![def],
                    info: Vec::new(),
                }],
                other_forms: Vec::new(),
                pitch: Vec::new(),
                freq: None,
                mono_defs: Vec::new(),
            mono_source: None,
            mono_groups: Vec::new(),
                mono_comp_pct: None,
                mono_unknowns: Vec::new(),
                mono_ready: false,
                matched_phrase: None,
                context_note: None,
                inflection: Vec::new(),
                is_expression: false,
            });
            if out.len() >= 2 {
                break;
            }
        }
    }
    out
}

struct JlptStore {
    by_pair: HashMap<(String, String), &'static str>,
    by_word: HashMap<String, &'static str>,
    by_kana: HashMap<String, &'static str>,
}

fn jlpt_store() -> &'static JlptStore {
    static STORE: std::sync::OnceLock<JlptStore> = std::sync::OnceLock::new();
    STORE.get_or_init(|| {
        let mut by_pair = HashMap::new();
        let mut by_word = HashMap::new();
        let mut by_kana = HashMap::new();
        let mut candidates = vec![std::path::PathBuf::from("data/jlpt.tsv")];
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("data/jlpt.tsv"));
            }
        }
        if let Some(text) = candidates.into_iter().find_map(|p| std::fs::read_to_string(p).ok()) {
            for line in text.lines() {
                let mut parts = line.split('\t');
                let expr = parts.next().unwrap_or("").trim();
                let read = parts.next().unwrap_or("").trim();
                let raw_tag = parts.next().unwrap_or("").trim();
                let tag: &'static str = match raw_tag {
                    "N5" => "N5",
                    "N4" => "N4",
                    "N3" => "N3",
                    "N2" => "N2",
                    "N1" => "N1",
                    _ => continue,
                };
                if !expr.is_empty() {
                    if !read.is_empty() {
                        by_pair.entry((expr.to_string(), read.to_string())).or_insert(tag);
                    }
                    by_word.entry(expr.to_string()).or_insert(tag);
                    // Only register in kana fallback if the expression itself is pure kana (avoids kanji homophone leaks!)
                    let is_kana_only = expr.chars().all(|c| {
                        ('\u{3040}'..='\u{30FF}').contains(&c) || c == 'ー' || c == '〜'
                    });
                    if is_kana_only {
                        by_kana.entry(expr.to_string()).or_insert(tag);
                    }
                }
            }
        }
        JlptStore { by_pair, by_word, by_kana }
    })
}

fn lookup_jlpt(word: &str, reading: &str, other_forms: &[DictForm]) -> Option<&'static str> {
    let store = jlpt_store();
    if !word.is_empty() && !reading.is_empty() {
        if let Some(&t) = store.by_pair.get(&(word.to_string(), reading.to_string())) {
            return Some(t);
        }
    }
    if !word.is_empty() {
        if let Some(&t) = store.by_word.get(word) {
            return Some(t);
        }
    }
    for f in other_forms {
        if !f.word.is_empty() && !f.reading.is_empty() {
            if let Some(&t) = store.by_pair.get(&(f.word.clone(), f.reading.clone())) {
                return Some(t);
            }
        }
        if !f.word.is_empty() {
            if let Some(&t) = store.by_word.get(&f.word) {
                return Some(t);
            }
        }
    }
    if !reading.is_empty() {
        if let Some(&t) = store.by_kana.get(reading) {
            return Some(t);
        }
    }
    None
}

pub fn enrich_entries(entries: &mut [DictEntry], freq: Option<&FreqStore>, pitch: Option<&PitchStore>) {
    for e in entries.iter_mut() {
        if e.freq.is_none() {
            if let Some(fs) = freq {
                e.freq = fs.lookup(&e.word, &e.reading);
            }
        }
        if e.pitch.is_empty() {
            if let Some(ps) = pitch {
                e.pitch = ps.lookup(&e.word, &e.reading);
            }
        }
        if e.jlpt.is_empty() {
            if let Some(tag) = lookup_jlpt(&e.word, &e.reading, &e.other_forms) {
                e.jlpt.push(tag.to_string());
            }
        }
    }
}

/// Fast local Japanese→Japanese monolingual dictionary (国語辞典, compiled from Kaikki Wiktionary).
pub struct LocalMonoDict {
    by_word: HashMap<String, (String, Vec<String>)>, // word -> (optional TSV reading tag, defs)
    by_word_reading: HashMap<(String, String), Vec<String>>,
}

fn is_kaikki_english_stub(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    if low.contains("transliteration") || low.contains("-row ") {
        return true;
    }
    const STUB_SUFFIXES: &[&str] = &[
        "alternative",
        "continuative",
        "imperfective",
        "imperative",
        "attributive",
        "hypothetical",
        "terminal",
        "volitional",
        "jitai",
        "appearance stem",
        "stem",
        "inflection",
        "conjugation",
        "romanization",
        "spelling",
        "variant",
        "godan",
        "ichidan",
        "realis",
        "irrealis",
    ];
    STUB_SUFFIXES.iter().any(|sf| low.ends_with(sf))
}

fn clean_mono_gloss(raw: &str) -> Option<String> {
    let mut s = raw.trim().to_string();
    if is_kaikki_english_stub(&s) {
        return None;
    }
    // Strip trailing " はしる 参照" / "参照" stub pointers
    if let Some(idx) = s.rfind(" 参照") {
        // Trim back to sentence end if present
        let before = s[..idx].trim_end();
        if let Some(dot) = before.rfind('。') {
            s = before[..dot + '。'.len_utf8()].to_string();
        } else {
            s = before.to_string();
        }
    }
    let s = s.trim().to_string();
    if s.chars().count() < 4 || is_kaikki_english_stub(&s) {
        return None;
    }
    Some(s)
}

impl LocalMonoDict {
    pub fn load_from_tsv(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Cannot open monolingual dict: {}", e))?;
        let reader = BufReader::with_capacity(1 << 20, file);
        let mut by_word: HashMap<String, (String, Vec<String>)> = HashMap::with_capacity(260_000);
        let mut by_word_reading: HashMap<(String, String), Vec<String>> = HashMap::with_capacity(60_000);
        for line in reader.lines().map_while(Result::ok) {
            let mut parts = line.splitn(4, '\t');
            let Some(word) = parts.next() else { continue };
            let reading_raw = parts.next().unwrap_or("").trim();
            let _pos = parts.next();
            let Some(defs_raw) = parts.next() else { continue };
            let w = word.trim();
            if w.is_empty() {
                continue;
            }
            let defs: Vec<String> = defs_raw
                .split(" ｜ ")
                .filter_map(clean_mono_gloss)
                .take(8)
                .collect();
            if !defs.is_empty() {
                let r_hira = katakana_to_hiragana_str(reading_raw);
                if !r_hira.is_empty() {
                    by_word_reading.insert((w.to_string(), r_hira.clone()), defs.clone());
                }
                by_word.entry(w.to_string()).or_insert((r_hira, defs));
            }
        }
        Ok(Self { by_word, by_word_reading })
    }

    pub fn entry_count(&self) -> usize {
        self.by_word.len()
    }

    pub fn lookup(&self, word: &str, reading: &str) -> Option<Vec<String>> {
        let resolve_xref = |v: &Vec<String>| -> Option<Vec<String>> {
            if v.len() == 1 {
                let s = v[0].trim();
                // Resolve single-line cross-reference stubs like `「いたる」を参照。` -> real definition!
                if let Some(rest) = s.strip_prefix('「') {
                    if let Some((target, tail)) = rest.split_once('」') {
                        if tail.contains("参照") && !target.is_empty() && target != word {
                            if let Some((_, tv)) = self.by_word.get(target) {
                                if !tv.is_empty() {
                                    return Some(tv.clone());
                                }
                            }
                        }
                    }
                }
            }
            None
        };
        let is_dead_xref = |v: &[String]| -> bool {
            v.len() == 1 && v[0].contains("を参照")
        };
        let read_hira = katakana_to_hiragana_str(reading.trim());
        let mut found: Option<Vec<String>> = None;

        // 1. Exact `(word, reading)` match first so homograph readings (`難い[にくい]` vs `難い[かたい]`) NEVER collide!
        if !word.is_empty() && !read_hira.is_empty() {
            if let Some(v) = self.by_word_reading.get(&(word.to_string(), read_hira.clone())) {
                if let Some(resolved) = resolve_xref(v) {
                    found = Some(resolved);
                } else if !is_dead_xref(v) {
                    found = Some(v.clone());
                }
            }
        }
        // 2. Word-keyed lookup — skip if the TSV entry is explicitly tagged for a DIFFERENT reading (`難い[かたい]` != `にくい`)!
        if found.is_none() && !word.is_empty() {
            if let Some((entry_r, v)) = self.by_word.get(word) {
                let reading_conflicts = !entry_r.is_empty() && !read_hira.is_empty() && entry_r != &read_hira;
                if !reading_conflicts {
                    if let Some(resolved) = resolve_xref(v) {
                        found = Some(resolved);
                    } else if is_dead_xref(v) && !read_hira.is_empty() && read_hira != word {
                        if let Some((_, rv)) = self.by_word.get(&read_hira) {
                            if !rv.is_empty() && !is_dead_xref(rv) {
                                found = Some(rv.clone());
                            }
                        }
                    } else if !is_dead_xref(v) {
                        found = Some(v.clone());
                    }
                }
            }
        }
        // 3. Fallback to hiragana reading entry (`にくい`) when word lookup didn't find a matching-reading entry
        if found.is_none() && !read_hira.is_empty() && read_hira != word {
            if let Some((_, v)) = self.by_word.get(&read_hira) {
                if let Some(resolved) = resolve_xref(v) {
                    found = Some(resolved);
                } else if !is_dead_xref(v) {
                    found = Some(v.clone());
                }
            }
        }
        if let Some(mut defs) = found {
            Self::filter_orthographic_homophones(word, &mut defs);
            return Some(defs);
        }
        None
    }

    /// Computes a homophone/orthography compatibility score for a single Kaikki monolingual gloss.
    /// Prevents pure-kana words like `その` ("that; the") from displaying kanji-homophone senses like
    /// `《転義》（園、苑）ある物事が行われる場所。` instead of `聞き手の近くに意識されるものを指す。`!
    fn mono_orthography_score(word: &str, gloss: &str) -> f32 {
        let mut sc: f32 = 0.0;
        let word_has_kanji = has_kanji(word);
        let word_kanji: HashSet<char> = word
            .chars()
            .filter(|c| ('\u{4E00}'..='\u{9FFF}').contains(c))
            .collect();

        // Inspect leading prefix (first ~32 chars) for parenthesized kanji annotations like `（園、苑）` or `（園/薗）`
        let prefix: String = gloss.chars().take(36).collect();
        let mut cursor = prefix.as_str();
        let mut saw_kanji_tag = false;
        let mut matched_target_kanji = false;
        while let Some(open_i) = cursor.find('（') {
            let after_open = &cursor[open_i + '（'.len_utf8()..];
            let Some(close_i) = after_open.find('）') else { break };
            let inner = &after_open[..close_i];
            // Ignore furigana/reading tags like `（おんな）` (pure kana); check kanji-bearing tags like `（園、苑）`
            if has_kanji(inner) {
                saw_kanji_tag = true;
                if word_has_kanji && inner.chars().any(|c| word_kanji.contains(&c)) {
                    matched_target_kanji = true;
                }
            }
            cursor = &after_open[close_i + '）'.len_utf8()..];
        }

        if saw_kanji_tag {
            if !word_has_kanji {
                // Pure-kana target (e.g. `その`): a sense tagged `（園、苑）` belongs to a kanji homophone!
                sc -= 68.0;
            } else if matched_target_kanji {
                sc += 26.0;
            } else {
                // Kanji target (e.g. `園`) vs sense tagged with DIFFERENT kanji!
                sc -= 56.0;
            }
        }
        // Penalize archaic / historical / narrow encyclopedic glosses when a modern core sense exists
        if gloss.contains("［古義］") || gloss.contains("《日本史》") || gloss.contains("《古語》") || gloss.contains("《廃語》") {
            sc -= 30.0;
        }
        sc
    }

    fn filter_orthographic_homophones(word: &str, defs: &mut Vec<String>) {
        if defs.len() <= 1 || word.is_empty() {
            return;
        }
        let mut scored: Vec<(f32, usize, String)> = defs
            .drain(..)
            .enumerate()
            .map(|(idx, d)| {
                let ortho = Self::mono_orthography_score(word, &d);
                let prior = -2.5 * (idx as f32);
                (ortho + prior, idx, d)
            })
            .collect();
        scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        // If we have clean non-homophone senses (score > -20), drop blatant wrong-homophone senses (score < -45)
        let has_clean = scored.iter().any(|(s, _, _)| *s > -20.0);
        *defs = scored
            .into_iter()
            .filter(|(s, _, _)| !has_clean || *s > -45.0)
            .take(4)
            .map(|(_, _, d)| d)
            .collect();
    }

    /// Statistically ranks multiple `｜`-separated Japanese monolingual definitions (`国語辞典`)
    /// against the surrounding sentence & title using Bayesian log-rank prior + Japanese Lesk overlap
    /// (kanji/subword matching excluding target word's own kanji) + syntactic markers!
    pub fn rank_senses_contextual(
        word: &str,
        defs: &mut Vec<String>,
        before: &str,
        after: &str,
        title: &str,
    ) {
        if defs.len() <= 1 || (before.is_empty() && after.is_empty() && title.is_empty()) {
            return;
        }
        let target_kanji: HashSet<char> = word
            .chars()
            .filter(|c| ('\u{4E00}'..='\u{9FFF}').contains(c))
            .collect();
        let ctx_sent = format!("{} {}", before, after);
        let ctx_all = format!("{} {}", ctx_sent, title);
        let b_trim = before.trim_end();

        // Collect content kanji from sentence (1.5x) and title (0.8x), excluding target's own kanji!
        let mut ctx_kanji: HashMap<char, f32> = HashMap::new();
        for c in ctx_sent.chars() {
            if ('\u{4E00}'..='\u{9FFF}').contains(&c) && !target_kanji.contains(&c) {
                *ctx_kanji.entry(c).or_insert(0.0) += 1.5;
            }
        }
        for c in title.chars() {
            if ('\u{4E00}'..='\u{9FFF}').contains(&c) && !target_kanji.contains(&c) {
                *ctx_kanji.entry(c).or_insert(0.0) += 0.8;
            }
        }
        // Collect 2-char Japanese content bigrams from sentence for strong exact-word Lesk matches (e.g. `物事`, `態度`, `武器`, `金額`)
        let sent_chars: Vec<char> = ctx_all.chars().collect();
        let mut ctx_bigrams: HashSet<String> = HashSet::new();
        for win in sent_chars.windows(2) {
            if win.iter().all(|c| ('\u{4E00}'..='\u{9FFF}').contains(c) || ('\u{30A0}'..='\u{30FF}').contains(c)) {
                let bg: String = win.iter().collect();
                if bg != word {
                    ctx_bigrams.insert(bg);
                }
            }
        }

        let is_gaming_or_combat = ["武器", "攻撃", "装備", "ダメージ", "ボス", "スキル", "ステータス", "エルデンリング", "ゲーム", "銃", "砲"]
            .iter()
            .any(|k| ctx_all.contains(k));
        let is_mental_attitude = ["物事", "態度", "褒め", "素晴ら", "感心", "対する", "向き合", "前向き", "真剣", "努力", "気持ち", "心", "精神"]
            .iter()
            .any(|k| ctx_all.contains(k));
        let is_physical_posture = ["体", "背筋", "腰", "肩", "座", "立", "正す", "猫背", "構え"]
            .iter()
            .any(|k| ctx_all.contains(k));
        let is_price = b_trim.ends_with('円') || b_trim.ends_with("ドル") || b_trim.ends_with("万円");
        let is_sensory_ga = b_trim.ends_with('が')
            && ["におい", "匂い", "臭い", "音", "声", "味", "気", "感じ", "寒気", "吐き気", "頭痛"]
                .iter()
                .any(|k| before.contains(k));

        let mut scored: Vec<(f32, usize, String)> = defs
            .drain(..)
            .enumerate()
            .map(|(idx, d)| {
                let mut sc: f32 = -11.0 * ((idx + 1) as f32).ln() + Self::mono_orthography_score(word, &d);
                // 1. Kanji overlap (excluding target word's own kanji so e.g. `火` in `火力` doesn't falsely boost `火の勢い`!)
                let mut seen_k: HashSet<char> = HashSet::new();
                for c in d.chars() {
                    if ('\u{4E00}'..='\u{9FFF}').contains(&c) && seen_k.insert(c) {
                        if let Some(&kw) = ctx_kanji.get(&c) {
                            sc += kw * 9.0;
                        }
                    }
                }
                // 2. Exact 2-char kanji/katakana content bigram overlap
                for bg in &ctx_bigrams {
                    if d.contains(bg.as_str()) {
                        sc += 18.0;
                    }
                }
                // 3. Direct syntactic / semantic clues inside Japanese glosses
                if is_price && (d.contains("金額") || d.contains("価格") || d.contains("値段")) {
                    sc += 42.0;
                }
                if is_sensory_ga && (d.contains("におい") || d.contains("音") || d.contains("味") || d.contains("感じられる")) {
                    sc += 40.0;
                }
                if is_gaming_or_combat && (d.contains("火器") || d.contains("武器") || d.contains("威力") || d.contains("ダメージ")) {
                    sc += 26.0;
                }
                if is_mental_attitude && (d.contains("態度") || d.contains("心") || d.contains("気持ち") || d.contains("物事")) {
                    sc += 24.0;
                }
                if is_physical_posture && (d.contains("体") || d.contains("構え") || d.contains("かまえ")) {
                    sc += 24.0;
                }
                (sc, idx, d)
            })
            .collect();
        scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        *defs = scored.into_iter().map(|(_, _, d)| d).collect();
    }

    /// Picks a deterministic, balanced benchmark set of ~400 common Japanese words' real monolingual definitions
    /// (covering N5-N2 everyday vocabulary) to compute accurate Monolingual Dictionary Comprehension %.
    pub fn benchmark_definitions(&self, freq: Option<&FreqStore>, limit: usize) -> Vec<(String, String)> {
        let mut scored: Vec<(u32, String, String)> = Vec::new();
        for (w, (_, defs)) in &self.by_word {
            let wlen = w.chars().count();
            if wlen < 2 || wlen > 6 {
                continue;
            }
            let Some(first) = defs.first() else { continue };
            let dlen = first.chars().count();
            if dlen < 8 || dlen > 95 {
                continue;
            }
            let rank = freq
                .and_then(|f| f.lookup(w, ""))
                .and_then(|wf| wf.jpdb.or(wf.bccwj))
                .unwrap_or(999_999);
            if (300..=8500).contains(&rank) {
                scored.push((rank, w.clone(), first.clone()));
            }
        }
        scored.sort_by_key(|(r, _, _)| *r);
        if scored.is_empty() {
            // Fallback if freq store hasn't loaded yet
            let mut out = Vec::new();
            for (w, (_, defs)) in &self.by_word {
                if let Some(first) = defs.first() {
                    if w.chars().count() >= 2 && first.chars().count() >= 10 && first.chars().count() <= 80 {
                        out.push((w.clone(), first.clone()));
                        if out.len() >= limit {
                            break;
                        }
                    }
                }
            }
            return out;
        }
        // Sample evenly across the frequency ladder (ranks 300..8500) so the score reflects real dictionary reading!
        let step = (scored.len() / limit.max(1)).max(1);
        scored
            .into_iter()
            .step_by(step)
            .take(limit)
            .map(|(_, w, d)| (w, d))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::path::Path;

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
