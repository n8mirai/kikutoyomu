//! Sango Layer 2: Non-Destructive Wholesale Grammar Span Detector
//!
//! Runs strictly on top of Track 1 (`Vec<MorphToken>` from `src/morph.rs` + `.oracle/`),
//! NEVER mutating word boundaries, lemmas, or Track 1 tokenization parity.
//!
//! Design invariants:
//! - High precision > high recall: strictly excludes atomic single-particle N5 chapters,
//!   synthetic corpus-harvesting seeds, annotations, and cross-punctuation fragments.
//! - Token-boundary aligned on the right; supports clean **Verb-Bleed Seam** extraction
//!   on the left when Sudachi merges a conjugated verb stem + inflectional seam
//!   (e.g., `見過ごしてれば` + `いい` + `のに` -> `bleed_start_tok: Some(0)`, `start_tok: 1`, `end_tok: 3`).
//! - Live per-user stamping (`continuum_prob`, `state`, `on_curve`): settled (`>= 0.82`)
//!   and ignored grammar stays invisible at rest while active learning-curve structures
//!   earn a whisper-quiet underglow.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::grammar::{
    self, entry_chapter_id, GrammarCorpus, GrammarProgress,
    GRAMMAR_INFERRED_SETTLED_MIN,
};
use crate::morph::MorphToken;

/// Non-destructive Layer 2 grammar span attached alongside a cue's Track 1 `tokens`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct GrammarSpan {
    pub grammar_id: String,
    pub pattern: String,
    #[serde(default)]
    pub reading: String,
    pub meaning_short: String,
    #[serde(default)]
    pub jlpt: String,
    /// Inclusive start token index of the pure grammar tokens in `tokens`.
    pub start_tok: usize,
    /// Exclusive end token index in `tokens`.
    pub end_tok: usize,
    /// Optional 1-token left inflection-seam bleed (e.g. `見過ごしてれば` before `いいのに`),
    /// rendered with a smooth left-to-right taper-fade gradient.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bleed_start_tok: Option<usize>,
    /// Character offset inside `tokens[bleed_start_tok]` where the grammar seam begins (for visual taper).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bleed_char_offset: Option<usize>,
    /// Live user continuum probability (`0.00..=1.00`), stamped per-user at serve time.
    #[serde(default)]
    pub continuum_prob: f64,
    /// `"unseen"` | `"reading"` | `"settled"`
    #[serde(default)]
    pub state: String,
    /// True when this grammar structure sits on the user's active learning curve today
    /// (`!ignored && state != "settled" && continuum_prob < 0.82`).
    #[serde(default)]
    pub on_curve: bool,
}

/// Atomic single-particle / broad conjugation-chapter entries that belong strictly to Track 1 words,
/// NEVER wholesale Layer 2 multi-morpheme spans (prevents turning subtitles into particle confetti).
const ATOMIC_SKIP_IDS: &[&str] = &[
    // N5 single particles & basic inflection chapters
    "g_da_desu",
    "g_ja_nai",
    "g_datta_deshita",
    "g_ja_nakatta",
    "g_wa_topic",
    "g_mo_also",
    "g_ga_subject",
    "g_no_possessive",
    "g_wo_object",
    "g_ni_target",
    "g_de_location",
    "g_he_direction",
    "g_to_together",
    "g_ya_nado",
    "g_kara_made",
    "g_ka_question",
    "g_yo_ne",
    "g_i_adj",
    "g_na_adj",
    "g_ru_u_verbs",
    "g_verb_nai",
    "g_verb_ta",
    "g_verb_nakatta",
    "g_masu_form",
    "g_aru_iru",
    "g_koto_no_nominal",
    "g_relative_clause",
    "g_ga_suki_kirai",
    "g_ga_hoshii",
    "g_tai",
    "g_te_form",
    "g_te_iru",
    "g_mae_ni",
    "g_ato_de",
    "g_toki",
    "g_dake",
    "g_ichiban",
    "g_ni_naru",
    "g_ni_suru",
    "g_to_iu",
    "g_to_omou",
    "g_kara_reason",
    "g_ga_kedo",
    "g_ageru_kureru_morau",
    "g_kata",
    "g_masen_ka",
    "g_moshi_tara",
    // N4 broad conjugation chapters & single-word adverbs/conjunctions
    "g_potential",
    "g_volitional",
    "g_passive",
    "g_causative",
    "g_causative_passive",
    "g_imperative",
    "g_to_cond",
    "g_ba_cond",
    "g_tara_cond",
    "g_nara_cond",
    "g_no_da_nda",
    "g_node",
    "g_shi",
    "g_te_mo",
    "g_noni",
    "g_question_word_ka",
    "g_darou_deshou",
    "g_kana",
    "g_to_ka",
    "g_aida",
    "g_mama",
    "g_kurai_gurai",
    "g_yahari_yappari",
    "g_sore_demo",
    "g_sore_nano_ni",
    "g_tatoeba",
    "g_zehi",
    "g_soretomo",
    "g_to_shitara_moshikashite",
    "g_wasureru",
    "g_au",
    "g_dasu",
    "g_hajimeru_owaru",
    "g_tsuzukeru",
    "g_tagaru",
    "g_kakeru",
    "g_kiru",
    "g_naosu",
    "g_komu",
    "g_nuku",
    "g_ageru_finish",
    "g_tsukusu",
    "g_sokonau",
    // Ultra-broad colloquial single particles / short words that collide constantly
    "g_nanka",
    "g_da_tte",
    "g_kashira",
    "g_n_da_kedo",
    "g_te_yaru",
    "g_te_ageru",
    "g_te_kureru",
    "g_te_morau",
    "g_te_iku",
    "g_te_kuru",
    "g_te_aru",
    "g_te_kudasai",
    "g_naide_kudasai",
    "g_te_kara",
    "g_te_hoshii",
    "g_te_itadaku",
    "g_naide_zuni",
    "g_nasai",
    "g_you_to_suru",
    "g_you_ni_purpose",
    "g_tame_ni",
    "g_made_ni",
    "g_dake_wa",
    "g_hodo_nai",
    "g_yori_no_hou_ga",
    "g_tari_tari",
    "g_sou_da_looks",
    "g_sou_da_hearsay",
    "g_you_da",
    "g_mitai_da",
    "g_rashii",
    "g_sugiru",
    "g_yasui_nikui",
    "g_kiri",
    "g_gimi",
    "g_ppoi",
    "g_bakari",
    "g_bakari_ta",
    "g_tokoro_da",
    "g_tsumori",
    "g_shika_nai",
    "g_te_yokatta",
    "g_n_da_kara",
    "g_n_ja_nai",
    "g_koto_ga_dekiru_n3_tame",
];

/// Synthetic harvesting-seed nouns/pronouns that were added to corpus matchers for offline mining
/// and must NEVER be compiled as standalone grammar triggers unless actually part of `entry.pattern`.
const HARVEST_SEED_ANCHORS: &[&str] = &[
    "私", "僕", "俺", "彼", "彼女", "君", "誰", "何", "雨", "風", "声", "気",
    "家", "駅", "学校", "友達", "先生", "日本", "時間", "仕事", "今日", "明日",
    "昨日", "部屋", "ドア", "窓", "電気", "水", "ご飯", "本", "映画", "音楽",
    "を飲", "を食", "を見", "を聞", "を開", "を持", "を忘", "を覚", "を探",
    "と話", "と会", "に行", "に来",
];

/// Ambiguous short 2-char kana strings that frequently collide with everyday words or verb stems.
const AMBIGUOUS_SHORT_PATTERNS: &[&str] = &[
    "から", "まで", "より", "ほど", "だけ", "しか", "なら", "けど", "って", "ため",
    "こと", "もの", "わけ", "はず", "そう", "よう", "たい", "ない", "てる", "てく",
    "てい", "かも", "のに", "ので", "でも", "ても", "とか", "など", "まま", "あと",
    "まえ", "とき", "うち", "たび", "きり", "っぱ", "がち", "ぎみ", "っぽい",
    "もん", "じゃ", "って", "だろ", "かな", "なの", "んだ", "のだ", "べき",
    "ってば", "っけ", "さえ", "こそ", "すら", "なり", "つつ", "つつも", "ながら",
];

/// Curated extra inflectional/orthographic variants for high-value anime grammar points
/// whose corpus `matchers.patterns` may omit common past/polite/casual/kanji forms.
fn extra_curated_variants(grammar_id: &str) -> &'static [&'static str] {
    match grammar_id {
        "g_te_shimau" => &[
            "てしまう", "てしまった", "てしまいます", "てしまいました", "てしまい",
            "でしまう", "でしまった", "でしまいます", "でしまいました",
        ],
        "g_chau_jimau" => &[
            "ちゃう", "ちゃった", "ちゃって", "ちゃいます", "ちゃいました",
            "じゃう", "じゃった", "じゃって", "じゃいます", "じゃいました",
            "ちまう", "ちまった", "じまった",
        ],
        "g_te_oku" => &[
            "ておく", "ておいた", "ておいて", "ておきます", "ておこう",
            "でおく", "でおいた", "でおいて",
            "とく", "といた", "といて", "ときます",
            "どく", "どいた", "どいて",
        ],
        "g_te_miru" => &[
            "てみる", "てみた", "てみて", "てみます", "てみよう", "てみれば",
            "でみる", "でみた", "でみて", "でみます",
        ],
        "g_wake_ja_nai" => &[
            "わけじゃない", "わけではない", "わけじゃありません", "わけではありません",
            "わけじゃなかった", "わけではなかった", "わけじゃねえ", "わけじゃねー",
            "訳じゃない", "訳ではない", "訳じゃありません", "訳ではありません",
        ],
        "g_wake_nai" => &[
            "わけがない", "わけない", "わけがありません", "わけありません",
            "わけがないだろ", "わけねえ", "訳がない", "訳ない",
        ],
        "g_wake_niwa_ikanai" => &[
            "わけにはいかない", "わけにはいきません", "わけにもいかない",
            "訳にはいかない", "訳にはいきません",
        ],
        "g_nai_wake_niwa_ikanai" => &[
            "ないわけにはいかない", "ないわけにはいきません", "ない訳にはいかない",
        ],
        "g_ni_kanshite" => &[
            "に関して", "に関する", "に関しても", "に関しては", "に関しまして",
            "にかんして", "にかんする",
        ],
        "g_ni_kimatte_iru" => &[
            "に決まっている", "に決まってる", "に決まってます", "に決まっていた",
            "にきまっている", "にきまってる",
        ],
        "g_kamoshirenai" => &[
            "かもしれない", "かもしれません", "かもしれなかった", "かもしれないし",
            "かも知れない", "かも知れません",
        ],
        "g_nakereba_naranai" => &[
            "なければならない", "なければなりません", "なければならなかった",
            "なければいけない", "なければいけません", "なきゃならない", "なきゃいけない",
            "ねばならない", "なくちゃいけない", "なくちゃならない",
        ],
        "g_koto_ga_dekiru" => &[
            "ことができる", "ことができます", "ことができた", "ことができない", "ことができません",
            "事が出来る", "ことができるんだ",
        ],
        "g_koto_ni_naru" => &[
            "ことになる", "ことになります", "ことになった", "ことになりました",
            "ことになっている", "ことになってる",
        ],
        "g_koto_ni_suru" => &[
            "ことにする", "ことにします", "ことにした", "ことにしました",
            "ことにしている", "ことにしてる",
        ],
        "g_you_ni_suru" => &[
            "ようにする", "ようにします", "ようにした", "ようにして",
            "ようにしている", "ようにしてる",
        ],
        "g_you_ni_naru" => &[
            "ようになる", "ようになります", "ようになった", "ようになりました",
            "ようになって", "ようになっている",
        ],
        "g_hou_ga_ii" => &[
            "ほうがいい", "方がいい", "ほうがい", "ほうがよい", "方がよい", "ほうがいいよ",
        ],
        "g_ba_ii_noni" => &[
            "ばいいのに", "ればいいのに", "たらいいのに", "だらいいのに",
            "ばよかったのに", "ればよかったのに", "たらよかったのに", "なきゃいいのに",
        ],
        "g_de_sae" => &["でさえ", "でさえも"],
        "g_ja_nee" => &["じゃねえ", "んじゃねえ", "じゃねー", "んじゃねー"],
        "g_ni_chigainai" => &["に違いない", "にちがいない", "に違いありません", "に違いないわ"],
        "g_hazu_ga_nai" => &["はずがない", "はずない", "はずがありません", "筈がない", "筈ない"],
        "g_hazu_da" => &["はずだ", "はずです", "はずだった", "はずでした", "筈だ", "筈です"],
        "g_ni_suginai" => &["にすぎない", "に過ぎない", "にすぎません", "に過ぎません"],
        "g_ni_oite" => &["において", "においても", "においては", "における"],
        "g_zaru_wo_enai" => &["ざるを得ない", "ざるをえない", "ざるを得ません", "ざるを得なかった"],
        "g_kanenai" => &["かねない", "かねません", "かねなかった"],
        "g_to_wa_kagiranai" => &["とは限らない", "とはかぎらない", "とは限りません"],
        "g_okagede" => &["おかげで", "おかげだ", "おかげです", "お陰で", "お陰だ"],
        "g_seide" => &["せいで", "せいだ", "せいです", "せいか"],
        "g_kuse_ni" => &["くせに", "癖に"],
        "g_dokoro_ka" => &["どころか"],
        "g_ppanashi" => &["っぱなし", "っぱなしだ"],
        "g_gachi" => &["がちだ", "がちです", "がちな", "がちに", "がち"],
        "g_ni_totte" => &["にとって", "にとっても", "にとっては", "にとっての"],
        "g_ni_taishite" => &["に対して", "に対し", "に対する", "に対しても", "に対しては", "にたいして"],
        "g_ni_yotte" => &["によって", "により", "による", "によっては", "によっても"],
        "g_to_shite" => &["として", "としての"],
        "g_to_shite_mo" => &["としても"],
        "g_to_shitara" => &["としたら", "とすれば", "とすると"],
        "g_mon_ka" => &["ものか", "もんか", "ものですか"],
        _ => &[],
    }
}

/// Patterns that naturally attach to a verb/adjective inflectional seam (`Verb-ば`, `Verb-て`, `Verb-た`, `Verb-stem`),
/// allowing Case B left verb-bleed when Sudachi merges the verb + seam into a single token!
fn allows_verb_bleed(pat: &str) -> bool {
    const SEAM_PREFIXES: &[&str] = &[
        "ば", "れば", "たら", "だら", "て", "で", "た", "だ",
        "ちゃう", "ちゃっ", "ちゃい", "じゃう", "じゃっ", "じゃい",
        "とく", "とい", "どく", "どい",
        "なきゃ", "なくちゃ", "なければ", "ねば", "なくて",
        "っぱなし", "がち", "かねない", "かねません", "かねなかっ",
        "ざるを得", "ざるをえ", "ながら", "つつ",
    ];
    SEAM_PREFIXES.iter().any(|p| pat.starts_with(p))
}

#[derive(Debug, Clone)]
struct CompiledPattern {
    text: String,
    char_len: usize,
    bleed_ok: bool,
    require_clause_end: bool,
}

#[derive(Debug, Clone)]
struct CompiledGrammarRule {
    grammar_id: String,
    pattern: String,
    reading: String,
    meaning_short: String,
    jlpt: String,
    specificity: u8,
    non_compositional: bool,
    variants: Vec<CompiledPattern>,
    negative_guards: Vec<String>,
}

fn jlpt_specificity_score(jlpt: &str) -> u8 {
    match jlpt.trim().to_ascii_uppercase().as_str() {
        "N1" => 5,
        "N2" => 4,
        "N3" => 3,
        "SPOKEN" => 3,
        "N4" => 2,
        _ => 1,
    }
}

fn clean_variant_str(raw: &str) -> String {
    raw.trim()
        .trim_start_matches(['〜', '～', '…', '・'])
        .trim_end_matches(['。', '！', '？', '!', '?', '、', '…', '〜', '～'])
        .trim()
        .to_string()
}

fn is_harvest_seed(variant: &str, entry_pattern: &str) -> bool {
    for seed in HARVEST_SEED_ANCHORS {
        if variant.contains(seed) && !entry_pattern.contains(seed) {
            return true;
        }
    }
    false
}

fn is_shadowed_parent_pattern(gid: &str, variant: &str) -> bool {
    matches!(
        (gid, variant),
        ("g_to_shite", "としても")
            | ("g_dake", "だけは")
            | ("g_no_da_nda", "んだって")
            | ("g_koto_wa_nai", "こともない")
            | ("g_to_omottara", "かと思ったら" | "かと思うと")
            | ("g_de_sae", "さえも")
            | ("g_tsumori", "つもりで")
            | ("g_tsutsu", "つつも")
            | ("g_kara_ni_kakete", "にかけては")
            | ("g_te_kuru", "できた")
            | ("g_katagata", "傍ら")
            | ("g_kamoshirenai", "かもね" | "かもよ" | "かもな")
    )
}

fn compile_rules(corpus: &GrammarCorpus) -> Vec<CompiledGrammarRule> {
    let skip_set: HashSet<&str> = ATOMIC_SKIP_IDS.iter().copied().collect();
    let ambig_set: HashSet<&str> = AMBIGUOUS_SHORT_PATTERNS.iter().copied().collect();
    let mut rules = Vec::with_capacity(corpus.entries.len());

    for entry in &corpus.entries {
        if skip_set.contains(entry.id.as_str()) {
            continue;
        }
        let mut raw_variants: Vec<(String, bool)> = Vec::new();
        for &v in extra_curated_variants(&entry.id) {
            raw_variants.push((v.to_string(), false));
        }
        for p in &entry.matchers.patterns {
            let trimmed_raw = p.trim();
            let req_clause_end = trimmed_raw.ends_with(['。', '！', '？', '!', '?']);
            let cleaned = clean_variant_str(p);
            if cleaned.is_empty() {
                continue;
            }
            if is_harvest_seed(&cleaned, &entry.pattern) {
                continue;
            }
            if is_shadowed_parent_pattern(&entry.id, &cleaned) {
                continue;
            }
            raw_variants.push((cleaned, req_clause_end));
        }

        // Deduplicate & enforce length / ambiguity floor
        let mut seen_idx: HashMap<String, usize> = HashMap::new();
        let mut variants: Vec<CompiledPattern> = Vec::new();
        for (v, req_clause_end) in raw_variants {
            let clen = v.chars().count();
            if clen < 2 {
                continue;
            }
            if ambig_set.contains(v.as_str()) {
                continue;
            }
            // Reject single-kanji + single-kana noun-like collisions unless explicitly curated
            if clen == 2 && extra_curated_variants(&entry.id).is_empty() {
                // Only allow 2-char patterns if they are pure kana MWEs like `って`? Already filtered above;
                // allow specific 2-char suffixes like `がち`, `癖に`, `抜き` only when explicitly curated.
                let is_high_conf_2 = matches!(
                    v.as_str(),
                    "がち" | "癖に" | "せいで" | "どころ" | "くせに" | "わりに" | "ものの" | "なりに" | "だけに"
                );
                if !is_high_conf_2 {
                    continue;
                }
            }
            if let Some(&existing_i) = seen_idx.get(&v) {
                // If an explicit non-sentence-final variant also exists, relax require_clause_end
                variants[existing_i].require_clause_end &= req_clause_end;
            } else {
                let bleed_ok = allows_verb_bleed(&v);
                seen_idx.insert(v.clone(), variants.len());
                variants.push(CompiledPattern {
                    text: v,
                    char_len: clen,
                    bleed_ok,
                    require_clause_end: req_clause_end,
                });
            }
        }
        if variants.is_empty() {
            continue;
        }
        // Sort longest variant first within each rule
        variants.sort_by(|a, b| b.char_len.cmp(&a.char_len).then_with(|| a.text.cmp(&b.text)));

        let ch = entry_chapter_id(entry);
        let non_comp = entry.pattern.contains("に決まっ")
            || entry.pattern.contains("に関し")
            || entry.pattern.contains("にとっ")
            || entry.pattern.contains("に対し")
            || entry.pattern.contains("によっ")
            || entry.pattern.contains("わけじゃ")
            || entry.pattern.contains("わけには")
            || entry.pattern.contains("ざるを得")
            || entry.pattern.contains("ばいいのに")
            || entry.pattern.contains("にすぎない")
            || entry.pattern.contains("に違いない")
            || entry.pattern.contains("において")
            || entry.pattern.contains("として");

        rules.push(CompiledGrammarRule {
            grammar_id: entry.id.clone(),
            pattern: entry.pattern.clone(),
            reading: entry.reading.clone(),
            meaning_short: entry.meaning_short.clone(),
            jlpt: ch.to_string(),
            specificity: jlpt_specificity_score(ch),
            non_compositional: non_comp,
            variants,
            negative_guards: entry.matchers.negative_guards.clone(),
        });
    }

    rules
}

// All compiled variants have at least two characters. Exact selections also
// accept cleaned pattern clauses, which are *not* valid in the subtitle scan.
#[derive(Debug, Clone)]
pub(crate) struct SpanIndex {
    rules: Vec<CompiledGrammarRule>,
    by_ending: HashMap<(char, char), Vec<(usize, usize)>>,
    exact: HashMap<String, Vec<usize>>,
}

fn ending(text: &str) -> Option<(char, char)> {
    let mut chars = text.chars().rev();
    Some((chars.next()?, chars.next()?))
}

impl SpanIndex {
    fn for_corpus(corpus: &GrammarCorpus) -> &Self {
        corpus.span_index.get_or_init(|| {
            let rules = compile_rules(corpus);
            let mut by_ending = HashMap::<_, Vec<_>>::new();
            let mut exact = HashMap::<_, Vec<_>>::new();
            for (ri, rule) in rules.iter().enumerate() {
                for (vi, var) in rule.variants.iter().enumerate() {
                    let key = ending(&var.text).expect("compiled variants have at least two characters");
                    by_ending.entry(key).or_default().push((ri, vi));
                    exact.entry(var.text.clone()).or_default().push(ri);
                }
                for clause in rule.pattern.split(['/', '・', '／']) {
                    let ids = exact.entry(clean_variant_str(clause)).or_default();
                    if ids.last() != Some(&ri) {
                        ids.push(ri);
                    }
                }
            }
            Self { rules, by_ending, exact }
        })
    }

    fn suffix_candidates(&self, text: &str) -> &[(usize, usize)] {
        ending(text)
            .and_then(|key| self.by_ending.get(&key))
            .map_or(&[], Vec::as_slice)
    }
}

fn is_sentence_break_tok(tk: &MorphToken) -> bool {
    if tk.annotation {
        return true;
    }
    let s = tk.surface.trim();
    if s.is_empty() {
        return false;
    }
    if tk.pos == "記号" || tk.pos == "補助記号" {
        return s.chars().any(|c| {
            matches!(
                c,
                '。' | '！' | '？' | '!' | '?' | '、' | '「' | '」' | '『' | '』'
                    | '（' | '）' | '(' | ')' | '…' | '―' | '—' | '\n'
            )
        });
    }
    false
}

fn is_verb_or_adj_tok(tk: &MorphToken) -> bool {
    matches!(tk.pos.as_str(), "動詞" | "形容詞" | "助動詞")
}

fn is_clause_end_after(tokens: &[MorphToken], end_tok: usize) -> bool {
    let mut i = end_tok;
    while i < tokens.len() && tokens[i].surface.trim().is_empty() {
        i += 1;
    }
    let Some(next) = tokens.get(i) else {
        return true; // End of subtitle cue
    };
    if is_sentence_break_tok(next) {
        return true;
    }
    // Allow sentence-final particles immediately following copula (e.g., ことだよ / ことだね / ことだぞ)
    if next.sub_pos == "終助詞"
        || matches!(
            next.surface.as_str(),
            "よ" | "ね" | "な" | "わ" | "ぞ" | "ぜ" | "さ" | "か" | "っけ" | "かな" | "よね" | "なぁ"
        )
    {
        return true;
    }
    false
}

/// Hard linguistic precision guards preventing known false positives on literal nouns/verbs.
fn passes_precision_guard(
    rule: &CompiledGrammarRule,
    var: &CompiledPattern,
    tokens: &[MorphToken],
    first_tok: usize,
    end_tok: usize,
    bleed_tok: Option<usize>,
    line_text: &str,
    match_byte_start: usize,
    match_byte_end: usize,
) -> bool {
    // 0a. Preserve sentence/clause-final anchor when the corpus matcher explicitly ended in `。/！/？`
    if var.require_clause_end && !is_clause_end_after(tokens, end_tok) {
        return false;
    }

    // 0b. Never slice across the particle `だって` ("even / also") as `[...だ] + [って]`!
    let matched = &line_text[match_byte_start..match_byte_end];
    if matched.ends_with('だ') {
        if let Some(next_tok) = tokens.get(end_tok) {
            if next_tok.surface.starts_with("って") {
                return false;
            }
        }
    }

    // 1. Curated corpus negative guards overlapping the local window
    if !rule.negative_guards.is_empty() {
        // Check a small window around the match (12 bytes on each side, UTF-8 char-aligned)
        let mut win_start = match_byte_start.saturating_sub(18);
        while win_start > 0 && !line_text.is_char_boundary(win_start) {
            win_start -= 1;
        }
        let mut win_end = (match_byte_end + 18).min(line_text.len());
        while win_end < line_text.len() && !line_text.is_char_boundary(win_end) {
            win_end += 1;
        }
        let window = &line_text[win_start..win_end];
        for neg in &rule.negative_guards {
            let nt = neg.trim();
            if !nt.is_empty() && window.contains(nt) {
                return false;
            }
        }
    }

    // 2. Never cross an annotation or sentence-breaking punctuation token
    let check_start = bleed_tok.unwrap_or(first_tok);
    for tk in &tokens[check_start..end_tok] {
        if is_sentence_break_tok(tk) {
            return false;
        }
    }

    // 3. Per-grammar morphological disambiguation
    let gid = rule.grammar_id.as_str();

    // `〜ことだ (Core Advice)` attaches ONLY to Verb/Adj/Aux (`する/しない + ことだ`),
    // NEVER to possessive `の + こと` (`この男のことだって`) or demonstrative `この/その/あの + こと`!
    if gid == "g_koto_da_advice" {
        if first_tok == 0 {
            return false;
        }
        if let Some(prev) = tokens.get(first_tok - 1) {
            if !is_verb_or_adj_tok(prev)
                || matches!(prev.surface.as_str(), "の" | "この" | "その" | "あの" | "どの" | "そんな" | "こんな" | "あんな" | "どんな")
            {
                return false;
            }
        }
    }

    // `〜わけだ` must NEVER fire on literal object noun `訳を聞く` / `訳がわからない`
    if gid == "g_wake_da" {
        if first_tok == 0 {
            return false;
        }
        if let Some(prev) = tokens.get(first_tok - 1) {
            if matches!(prev.surface.as_str(), "を" | "が" | "の" | "は" | "も") {
                return false;
            }
        }
    }

    // `〜がち` must follow a Verb stem or Noun (never sentence-initial standalone word!)
    if gid == "g_gachi" {
        if check_start == 0 && bleed_tok.is_none() {
            return false;
        }
    }

    // `〜っぱなし` must follow a verb stem or be attached to a verb token
    if gid == "g_ppanashi" && check_start == 0 && bleed_tok.is_none() {
        return false;
    }

    // `〜かねない` must follow a verb stem (never standalone!)
    if gid == "g_kanenai" && check_start == 0 && bleed_tok.is_none() {
        return false;
    }

    // `〜くせに` must have a preceding modifier (never sentence-initial bare `癖に`)
    if gid == "g_kuse_ni" && check_start == 0 {
        return false;
    }

    // `〜ものか` / `〜もんか` must NOT fire inside literal noun phrases like `食べるものか` -> wait, `食べるものか` IS rhetorical,
    // while `物か` (kanji `物`) is physical thing!
    if gid == "g_mon_ka" && matched.contains('物') {
        return false;
    }

    // `〜ものだ` must NEVER fire on literal kanji `物` or bare `食べるもの`
    if gid == "g_mon_da" {
        if matched.contains('物') || check_start == 0 {
            return false;
        }
    }

    // `〜てしまう` / `〜ちゃう` / `〜ておく` / `〜とく` / `〜てみる`:
    // If matched purely as `ちゃう` / `とく` at sentence start (no preceding verb/bleed), reject!
    if matches!(gid, "g_te_shimau" | "g_te_oku" | "g_te_miru") {
        if check_start == 0 && bleed_tok.is_none() {
            return false;
        }
        // Reject `違う` colloquial `ちゃう` ("different/wrong!" — e.g. `それちゃうよ`) when preceded by noun/pronoun, NOT verb!
        if gid == "g_te_shimau" && matched.starts_with("ちゃ") && bleed_tok.is_none() {
            if let Some(prev) = tokens.get(first_tok.saturating_sub(1)) {
                if !is_verb_or_adj_tok(prev) && !prev.surface.ends_with('っ') && !prev.surface.ends_with('ん') {
                    return false;
                }
            }
        }
        // Reject `とく` when it's actually standalone `説く` / `解く` (preceded by `を`/`が`!)
        if gid == "g_te_oku" && (matched.starts_with("と") || matched.starts_with("ど")) && bleed_tok.is_none() {
            if let Some(prev) = tokens.get(first_tok.saturating_sub(1)) {
                if !is_verb_or_adj_tok(prev) {
                    return false;
                }
            }
        }
    }

    // `〜はずだ` / `〜はずがない` must follow a modifier/verb/adj (never sentence-initial)
    if matches!(gid, "g_hazu_da" | "g_hazu_ga_nai") && check_start == 0 {
        return false;
    }

    // `〜ばいいのに` / `〜たらいいのに`: require either verb bleed OR preceding verb/adj/aux token
    if gid == "g_ba_ii_noni" && bleed_tok.is_none() && first_tok == 0 {
        return false;
    }

    // `〜に決まっている` / `〜にとって` / `〜に対して` / `〜に関して` / `〜によって` / `〜において` / `〜にすぎない`:
    // Must start with `に` and have a preceding subject/noun/clause (never sentence-initial)
    if matches!(
        gid,
        "g_ni_kimatte_iru"
            | "g_ni_totte"
            | "g_ni_taishite"
            | "g_ni_kanshite"
            | "g_ni_yotte"
            | "g_ni_oite"
            | "g_ni_suginai"
            | "g_ni_chigainai"
    ) && check_start == 0
    {
        return false;
    }

    // `〜として` / `〜としても` / `〜としたら`: never sentence-initial
    if matches!(gid, "g_to_shite" | "g_to_shite_mo" | "g_to_shitara") && check_start == 0 {
        return false;
    }

    true
}

#[derive(Debug, Clone)]
struct SpanCandidate<'a> {
    rule: &'a CompiledGrammarRule,
    start_tok: usize,
    end_tok: usize,
    bleed_start_tok: Option<usize>,
    bleed_char_offset: Option<usize>,
    matched_chars: usize,
    source_order: (usize, usize),
}

/// Detect non-overlapping wholesale grammar spans directly over Track 1 `MorphToken`s.
/// Does NOT stamp user continuum state yet (call `stamp_spans_for_user` or `detect_and_stamp_spans`).
pub fn detect_grammar_spans(tokens: &[MorphToken], corpus: &GrammarCorpus) -> Vec<GrammarSpan> {
    if tokens.is_empty() || corpus.is_empty() {
        return Vec::new();
    }
    let index = SpanIndex::for_corpus(corpus);
    if index.rules.is_empty() {
        return Vec::new();
    }

    let mut line_text = String::with_capacity(tokens.len() * 6);
    let mut ends = Vec::with_capacity(tokens.len());
    for tk in tokens {
        line_text.push_str(&tk.surface);
        ends.push(line_text.len());
    }

    // A match can end only at a nonempty token boundary. Inspect just the
    // variants sharing that boundary's last two characters, including overlaps.
    let mut candidates = Vec::new();
    for (i, &m_end) in ends.iter().enumerate() {
        if tokens[i].surface.is_empty() {
            continue;
        }
        let end_tok = i + 1;
        let prefix = &line_text[..m_end];
        for &(ri, vi) in index.suffix_candidates(prefix) {
            let rule = &index.rules[ri];
            let var = &rule.variants[vi];
            let Some(before) = prefix.strip_suffix(&var.text) else { continue };
            let m_start = before.len();

            // First token ending *after* the match start skips empty tokens
            // exactly like the former map of nonempty token starts.
            let first = ends[..end_tok].partition_point(|&end| end <= m_start);
            let byte_start = if first == 0 { 0 } else { ends[first - 1] };
            let (start_tok, bleed_start_tok, bleed_char_offset) = if m_start == byte_start {
                (first, None, None)
            } else {
                let tk = &tokens[first];
                if !var.bleed_ok || !is_verb_or_adj_tok(tk) || tk.annotation {
                    continue;
                }
                // Keep the entire verb if it alone contains the conjugated
                // suffix. Otherwise the following tokens are the span's core.
                let offset = tk.surface[..m_start - byte_start].chars().count();
                ((first + 1).min(i), Some(first), Some(offset))
            };

            if passes_precision_guard(
                rule, var, tokens, start_tok, end_tok, bleed_start_tok, &line_text, m_start, m_end,
            ) {
                candidates.push(SpanCandidate {
                    rule,
                    start_tok,
                    end_tok,
                    bleed_start_tok,
                    bleed_char_offset,
                    matched_chars: var.char_len,
                    source_order: (ri, vi),
                });
            }
        }
    }

    if candidates.is_empty() {
        return Vec::new();
    }

    // Longest-match + non-compositional + JLPT-specificity priority selection (disjoint spans!)
    candidates.sort_by(|a, b| {
        b.matched_chars
            .cmp(&a.matched_chars)
            .then_with(|| b.rule.non_compositional.cmp(&a.rule.non_compositional))
            .then_with(|| b.rule.specificity.cmp(&a.rule.specificity))
            .then_with(|| a.start_tok.cmp(&b.start_tok))
            .then_with(|| a.rule.grammar_id.cmp(&b.rule.grammar_id))
            // Preserve the stable rule/variant tie-break of the old rule-first scan.
            .then_with(|| a.source_order.cmp(&b.source_order))
    });

    let mut occupied = vec![false; tokens.len()];
    let mut picked: Vec<GrammarSpan> = Vec::new();

    for c in candidates {
        let span_lo = c.bleed_start_tok.unwrap_or(c.start_tok);
        let span_hi = c.end_tok;
        if span_lo >= span_hi || span_hi > tokens.len() {
            continue;
        }
        // Core tokens `[c.start_tok..c.end_tok)` must not overlap any higher-priority span
        if occupied[c.start_tok..c.end_tok].iter().any(|&used| used) {
            continue;
        }
        for slot in &mut occupied[c.start_tok..c.end_tok] {
            *slot = true;
        }
        picked.push(GrammarSpan {
            grammar_id: c.rule.grammar_id.clone(),
            pattern: c.rule.pattern.clone(),
            reading: c.rule.reading.clone(),
            meaning_short: c.rule.meaning_short.clone(),
            jlpt: c.rule.jlpt.clone(),
            start_tok: c.start_tok,
            end_tok: c.end_tok,
            bleed_start_tok: c.bleed_start_tok,
            bleed_char_offset: c.bleed_char_offset,
            continuum_prob: 0.0,
            state: "unseen".to_string(),
            on_curve: false,
        });
    }

    picked.sort_by_key(|s| (s.bleed_start_tok.unwrap_or(s.start_tok), s.start_tok));
    picked
}

/// Stamp live per-user `continuum_prob`, `state`, and `on_curve` onto detected spans.
/// Settled (`>= 0.82`) and ignored grammar points get `on_curve = false` (100% invisible at rest!).
pub fn stamp_spans_for_user(
    spans: &mut [GrammarSpan],
    progress: &GrammarProgress,
    cached_probs: Option<&HashMap<String, f64>>,
) {
    for sp in spans.iter_mut() {
        let is_ign = progress.is_ignored(&sp.grammar_id);
        let prob = if let Some(&ov) = progress.continuum_overrides.get(&sp.grammar_id) {
            ((ov.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0)
        } else if let Some(cp) = cached_probs.and_then(|m| m.get(&sp.grammar_id).copied()) {
            ((cp.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0)
        } else {
            progress.prob_of(&sp.grammar_id)
        };
        let eff_state = if let Some(explicit) = progress.states.get(&sp.grammar_id) {
            explicit.as_str()
        } else if prob >= GRAMMAR_INFERRED_SETTLED_MIN {
            "settled"
        } else {
            grammar::grammar_state_for_prob(prob)
        };
        sp.continuum_prob = prob;
        sp.state = eff_state.to_string();
        sp.on_curve = !is_ign && eff_state != "settled" && prob < GRAMMAR_INFERRED_SETTLED_MIN;
    }
}

/// Convenience wrapper: detect spans on Track 1 `MorphToken`s and immediately stamp user state.
pub fn detect_and_stamp_spans(
    tokens: &[MorphToken],
    corpus: &GrammarCorpus,
    progress: &GrammarProgress,
    cached_probs: Option<&HashMap<String, f64>>,
) -> Vec<GrammarSpan> {
    let mut spans = detect_grammar_spans(tokens, corpus);
    stamp_spans_for_user(&mut spans, progress, cached_probs);
    spans
}

/// Phase C: Direct-to-Define Grammar Matcher for arbitrary user-highlighted substrings.
/// Matches exact grammar variants, normalized pattern heads, or morphological spans inside
/// the highlighted text (e.g., `でさえ`, `わけじゃない`, `見過ごしてればいいのに`, `なってみせます`)
/// while strictly enforcing every rule's `negative_guards`!
pub fn match_selection_grammar(
    selected_raw: &str,
    sentence_ctx: &str,
    corpus: &GrammarCorpus,
    progress: &GrammarProgress,
    cached_probs: Option<&HashMap<String, f64>>,
    morph: Option<&crate::morph::MorphAnalyzer>,
    jmdict: Option<&crate::dict::LocalJmDict>,
    jmnedict: Option<&crate::dict::LocalNameDict>,
) -> Option<GrammarSpan> {
    let cleaned = clean_variant_str(selected_raw);
    let clen = cleaned.chars().count();
    if clen < 2 || clen > 32 || corpus.is_empty() {
        return None;
    }
    let index = SpanIndex::for_corpus(corpus);
    let ctx_haystack = if sentence_ctx.trim().is_empty() {
        cleaned.as_str()
    } else {
        sentence_ctx
    };

    let guard_blocked = |rule: &CompiledGrammarRule| -> bool {
        rule.negative_guards.iter().any(|ng| {
            !ng.is_empty() && (cleaned.contains(ng.as_str()) || ctx_haystack.contains(ng.as_str()))
        })
    };

    // Pass 1: Direct exact match against compiled variants or stripped pattern clauses (`〜わけじゃない / 〜わけではない`)
    let mut best_exact: Option<&CompiledGrammarRule> = None;
    for &ri in index.exact.get(&cleaned).into_iter().flatten() {
        let rule = &index.rules[ri];
        if !guard_blocked(rule) && best_exact.is_none_or(|prev| {
            (rule.non_compositional, rule.specificity) > (prev.non_compositional, prev.specificity)
        }) {
            best_exact = Some(rule);
        }
    }
    if let Some(rule) = best_exact {
        let mut out = vec![GrammarSpan {
            grammar_id: rule.grammar_id.clone(),
            pattern: rule.pattern.clone(),
            reading: rule.reading.clone(),
            meaning_short: rule.meaning_short.clone(),
            jlpt: rule.jlpt.clone(),
            start_tok: 0,
            end_tok: 1,
            bleed_start_tok: None,
            bleed_char_offset: None,
            continuum_prob: 0.0,
            state: "unseen".to_string(),
            on_curve: false,
        }];
        stamp_spans_for_user(&mut out, progress, cached_probs);
        return out.into_iter().next();
    }

    // Pass 2: Morphological Layer 2 scan over the highlighted slice (catches verb-bleed highlights like `見過ごしてればいいのに`, `なってみせます`)
    if let Some(mp) = morph {
        let toks = mp.tokenize_line_full(&cleaned, jmdict, jmnedict, None);
        if !toks.is_empty() {
            let mut spans = detect_grammar_spans(&toks, corpus);
            if !spans.is_empty() {
                // Pick the longest span that covers the tail or bulk of the user's selection
                spans.sort_by(|a, b| {
                    let a_cov = a.end_tok.saturating_sub(a.bleed_start_tok.unwrap_or(a.start_tok));
                    let b_cov = b.end_tok.saturating_sub(b.bleed_start_tok.unwrap_or(b.start_tok));
                    b_cov.cmp(&a_cov)
                });
                stamp_spans_for_user(&mut spans, progress, cached_probs);
                return spans.into_iter().next();
            }
        }
    }

    // Pass 3: Clean suffix fallback for conjugated verb + grammar tail (>= 3 chars) when morph isn't provided
    let mut best_suffix: Option<(&CompiledGrammarRule, usize)> = None;
    for &(ri, vi) in index.suffix_candidates(&cleaned) {
        let rule = &index.rules[ri];
        let var = &rule.variants[vi];
        if var.char_len >= 3 && cleaned.ends_with(&var.text) && !guard_blocked(rule) {
            let better = best_suffix.is_none_or(|(prev, len)| {
                (var.char_len, rule.non_compositional, rule.specificity)
                    > (len, prev.non_compositional, prev.specificity)
            });
            if better {
                best_suffix = Some((rule, var.char_len));
            }
        }
    }
    best_suffix.map(|(rule, _)| {
        let mut out = vec![GrammarSpan {
            grammar_id: rule.grammar_id.clone(),
            pattern: rule.pattern.clone(),
            reading: rule.reading.clone(),
            meaning_short: rule.meaning_short.clone(),
            jlpt: rule.jlpt.clone(),
            start_tok: 0,
            end_tok: 1,
            bleed_start_tok: None,
            bleed_char_offset: None,
            continuum_prob: 0.0,
            state: "unseen".to_string(),
            on_curve: false,
        }];
        stamp_spans_for_user(&mut out, progress, cached_probs);
        out.into_iter().next().unwrap()
    })
}

/// Quick helper to fetch a user's cached predicted grammar probabilities map (if hydrated),
/// or compute them lightweightly so `/api/subtitles/...` always knows the user's true learning curve!
pub fn load_or_prime_grammar_progress(
    app_root: &std::path::Path,
    acct_id: &str,
    corpus: &GrammarCorpus,
    vocab: &crate::vocab::VocabStore,
    freq: Option<&crate::dict::FreqStore>,
) -> (GrammarProgress, HashMap<String, f64>) {
    let progress = grammar::load_progress(app_root, acct_id);
    if let Some(cached) = grammar::lookup_all_cached_probs(acct_id) {
        return (progress, cached);
    }
    let map = predict_for_entries(&corpus.entries, &progress, vocab, freq);
    (progress, map)
}

/// The dictionary needs just one probability before the Grammar Book has
/// populated its account cache. Use the same inputs and rounding as subtitles.
pub fn stamp_uncached_selection(
    span: &mut GrammarSpan,
    corpus: &GrammarCorpus,
    progress: &GrammarProgress,
    vocab: &crate::vocab::VocabStore,
    freq: Option<&crate::dict::FreqStore>,
) {
    let entries = corpus.get(&span.grammar_id)
        .map_or(corpus.entries.as_slice(), std::slice::from_ref);
    let probs = predict_for_entries(entries, progress, vocab, freq);
    stamp_spans_for_user(std::slice::from_mut(span), progress, Some(&probs));
}

fn predict_for_entries(
    entries: &[grammar::GrammarEntry],
    progress: &GrammarProgress,
    vocab: &crate::vocab::VocabStore,
    freq: Option<&crate::dict::FreqStore>,
) -> HashMap<String, f64> {
    let km = crate::knowledge::KnowledgeModel::build_with_freq(vocab, freq);
    let empty_ev = HashMap::new();
    let ctx = grammar::UserGrammarContext {
        vocab,
        knowledge: &km,
        evidence: &empty_ev,
        jmdict: None,
        jmnedict: None,
        freq,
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
    let mut map = HashMap::with_capacity(entries.len());
    for e in entries {
        let p = grammar::predict_grammar_prob(e, progress, &ctx);
        map.insert(e.id.clone(), p);
    }
    map
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[derive(Deserialize)]
    struct GoldenSpanCase {
        id: String,
        text: String,
        #[serde(default)]
        expect_ids: Vec<String>,
        #[serde(default)]
        forbid_ids: Vec<String>,
        #[serde(default)]
        expect_bleed: bool,
    }

    #[test]
    fn indexed_variants_respect_boundaries_guards_and_corpus_reloads() {
        let custom = |id: &str| GrammarCorpus::from_file_struct(grammar::GrammarCorpusFile {
            entries: vec![grammar::GrammarEntry {
                id: id.into(),
                pattern: "〜てみせる / 〜てみせます".into(),
                matchers: grammar::GrammarMatchers {
                    patterns: vec!["てみせる".into(), "てみせたい。".into()],
                    negative_guards: vec!["除外".into()],
                },
                ..Default::default()
            }],
            ..Default::default()
        });
        let word = |text: &str| MorphToken {
            surface: text.into(),
            pos: "動詞".into(),
            ..Default::default()
        };
        let corpus = custom("first");
        let progress = GrammarProgress::default();
        let select = |s, context| match_selection_grammar(
            s, context, &corpus, &progress, None, None, None, None,
        );
        assert_eq!(select("てみせます", "").unwrap().grammar_id, "first"); // clause only
        assert_eq!(select("やってみせる", "").unwrap().grammar_id, "first"); // suffix
        assert!(select("てみせる", "除外").is_none());
        assert!(select("やってみせる", "除外").is_none());
        for rejected in [
            vec![word("てみせます")], // clause-only matches belong to selections
            vec![word("てみせるよ")], // not at a right boundary
            vec![word("てみせたい"), word("彼")], // clause end required
            vec![word("て"), MorphToken { annotation: true, ..word("みせる") }],
        ] {
            assert!(detect_grammar_spans(&rejected, &corpus).is_empty());
        }
        let tokens = [word(""), word("𠮷って"), word("みせる"), word(""), word("てみせたい")];
        for id in ["first", "replacement"] {
            let spans = detect_grammar_spans(&tokens, &custom(id));
            assert_eq!(spans.len(), 2);
            assert_eq!(spans[0].grammar_id, id);
            assert_eq!((spans[0].start_tok, spans[0].end_tok), (2, 3));
            assert_eq!((spans[0].bleed_start_tok, spans[0].bleed_char_offset), (Some(1), Some(2)));
            assert_eq!((spans[1].start_tok, spans[1].end_tok), (4, 5));
        }
    }

    #[test]
    fn single_selection_prediction_matches_full_subtitle_pass() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let corpus = grammar::load_corpus(&root);
        let mut vocab = crate::vocab::VocabStore::default();
        vocab.set_status("決まる", "known");
        let mut progress = GrammarProgress::default();
        progress.continuum_overrides.insert("g_de_sae".into(), 0.678);
        progress.ignored_ids.insert("g_de_sae".into());
        progress.states.insert("g_te_miseru".into(), "settled".into());
        let all = predict_for_entries(&corpus.entries, &progress, &vocab, None);
        for text in ["でさえ", "わけじゃない", "に決まっている", "なってみせます"] {
            let select = |probs| match_selection_grammar(
                text, "", &corpus, &progress, probs, None, None, None,
            ).unwrap();
            let mut picked = select(None);
            stamp_uncached_selection(&mut picked, &corpus, &progress, &vocab, None);
            assert_eq!(picked, select(Some(&all)));
        }
    }

    #[test]
    fn test_golden_grammar_spans_precision_recall_and_verb_bleed() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let corpus = grammar::load_corpus(&root);
        assert!(corpus.len() >= 300, "grammar corpus must be loaded");

        let analyzer = crate::morph::MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic"))
            .expect("Sudachi MorphAnalyzer must load for golden grammar span eval");
        let jmdict = crate::dict::LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).ok();
        let jmnedict = crate::dict::LocalNameDict::load_from_file(&root.join("data/jmnedict.json")).ok();

        let golden_path = root.join("data/golden_eval/grammar_spans_golden.jsonl");
        let raw = std::fs::read_to_string(&golden_path)
            .expect("data/golden_eval/grammar_spans_golden.jsonl must exist");

        let mut total_pos_expected = 0usize;
        let mut total_pos_hit = 0usize;
        let mut total_neg_cases = 0usize;
        let mut total_neg_fp = 0usize;
        let mut failures: Vec<String> = Vec::new();

        for (line_no, line) in raw.lines().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let case: GoldenSpanCase = serde_json::from_str(trimmed)
                .unwrap_or_else(|e| panic!("Invalid JSON on line {}: {}", line_no + 1, e));
            let toks = analyzer.tokenize_line_full(&case.text, jmdict.as_ref(), jmnedict.as_ref(), None);
            let spans = detect_grammar_spans(&toks, &corpus);
            let got_ids: Vec<&str> = spans.iter().map(|s| s.grammar_id.as_str()).collect();

            if case.expect_ids.is_empty() {
                total_neg_cases += 1;
                let fp: Vec<&str> = if case.forbid_ids.is_empty() {
                    got_ids.clone()
                } else {
                    got_ids
                        .iter()
                        .copied()
                        .filter(|id| case.forbid_ids.iter().any(|f| f == id))
                        .collect()
                };
                if !fp.is_empty() {
                    total_neg_fp += 1;
                    failures.push(format!(
                        "[NEG FP] {} ({}): got {:?} on `{}`",
                        case.id, case.text, fp, case.text
                    ));
                }
            } else {
                for exp in &case.expect_ids {
                    total_pos_expected += 1;
                    if got_ids.iter().any(|g| g == exp) {
                        total_pos_hit += 1;
                    } else {
                        failures.push(format!(
                            "[MISS] {} (`{}`): expected `{}` but got {:?}",
                            case.id, case.text, exp, got_ids
                        ));
                    }
                }
                for forb in &case.forbid_ids {
                    if got_ids.iter().any(|g| g == forb) {
                        failures.push(format!(
                            "[FORBID] {} (`{}`): unexpectedly matched `{}` (all={:?})",
                            case.id, case.text, forb, got_ids
                        ));
                    }
                }
                if case.expect_bleed {
                    let has_bleed = spans.iter().any(|s| {
                        case.expect_ids.iter().any(|e| e == &s.grammar_id)
                            && s.bleed_start_tok.is_some()
                    });
                    if !has_bleed {
                        failures.push(format!(
                            "[BLEED] {} (`{}`): expected verb-bleed seam on {:?} (toks={:?})",
                            case.id,
                            case.text,
                            spans,
                            toks.iter().map(|t| format!("{}/{}", t.surface, t.pos)).collect::<Vec<_>>()
                        ));
                    }
                }
            }
        }

        let recall = if total_pos_expected > 0 {
            (total_pos_hit as f64) / (total_pos_expected as f64)
        } else {
            0.0
        };
        assert_eq!(
            total_neg_fp, 0,
            "Hard negative controls MUST have 0 false positives (got {}/{}): {:?}",
            total_neg_fp, total_neg_cases, failures
        );
        assert!(
            recall >= 0.94,
            "Golden grammar span recall {:.1}% ({}/{}) < 94%: {:?}",
            recall * 100.0,
            total_pos_hit,
            total_pos_expected,
            failures
        );
        assert!(
            failures.is_empty(),
            "Golden grammar span eval had failures ({}/{} hit): {:?}",
            total_pos_hit,
            total_pos_expected,
            failures
        );
    }

    #[test]
    fn test_stamp_spans_hides_settled_and_ignored_and_lights_up_curve() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let corpus = grammar::load_corpus(&root);
        let analyzer = crate::morph::MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).unwrap();
        let jmdict = crate::dict::LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).ok();

        let toks = analyzer.tokenize_line_full(
            "別にそんな親しいわけじゃないし",
            jmdict.as_ref(),
            None,
            None,
        );
        let mut prog = GrammarProgress::default();

        // 1. Learning curve (0.45) -> on_curve = true!
        prog.continuum_overrides.insert("g_wake_ja_nai".to_string(), 0.45);
        let s1 = detect_and_stamp_spans(&toks, &corpus, &prog, None);
        let w1 = s1.iter().find(|s| s.grammar_id == "g_wake_ja_nai").expect("must detect わけじゃない");
        assert!(w1.on_curve, "learning-curve grammar (0.45) must have on_curve=true");
        assert_eq!(w1.state, "reading");

        // 2. Settled (1.00) -> on_curve = false (invisible at rest!)
        prog.continuum_overrides.insert("g_wake_ja_nai".to_string(), 1.00);
        prog.states.insert("g_wake_ja_nai".to_string(), "settled".to_string());
        let s2 = detect_and_stamp_spans(&toks, &corpus, &prog, None);
        let w2 = s2.iter().find(|s| s.grammar_id == "g_wake_ja_nai").expect("must still detect for Shift+Hover");
        assert!(!w2.on_curve, "settled grammar (1.00) must have on_curve=false");

        // 3. Ignored -> on_curve = false even if prob is low!
        prog.continuum_overrides.insert("g_wake_ja_nai".to_string(), 0.12);
        prog.states.insert("g_wake_ja_nai".to_string(), "unseen".to_string());
        prog.ignored_ids.insert("g_wake_ja_nai".to_string());
        let s3 = detect_and_stamp_spans(&toks, &corpus, &prog, None);
        let w3 = s3.iter().find(|s| s.grammar_id == "g_wake_ja_nai").unwrap();
        assert!(!w3.on_curve, "ignored grammar must have on_curve=false");
    }

    #[test]
    fn test_phase_c_selection_grammar_matcher() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let corpus = grammar::load_corpus(&root);
        let analyzer = crate::morph::MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).unwrap();
        let jmdict = crate::dict::LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).ok();
        let prog = GrammarProgress::default();

        // Direct grammar highlights
        let m1 = match_selection_grammar("でさえ", "", &corpus, &prog, None, Some(&analyzer), jmdict.as_ref(), None)
            .expect("exact selection `でさえ` must match g_de_sae");
        assert_eq!(m1.grammar_id, "g_de_sae");

        let m2 = match_selection_grammar("わけじゃない", "", &corpus, &prog, None, Some(&analyzer), jmdict.as_ref(), None)
            .expect("exact selection `わけじゃない` must match g_wake_ja_nai");
        assert_eq!(m2.grammar_id, "g_wake_ja_nai");

        // Verb-bleed phrase highlights
        let m3 = match_selection_grammar("見過ごしてればいいのに", "", &corpus, &prog, None, Some(&analyzer), jmdict.as_ref(), None)
            .expect("verb-bleed selection `見過ごしてればいいのに` must match g_ba_ii_noni");
        assert_eq!(m3.grammar_id, "g_ba_ii_noni");

        let m4 = match_selection_grammar("なってみせます", "", &corpus, &prog, None, Some(&analyzer), jmdict.as_ref(), None)
            .expect("verb-bleed selection `なってみせます` must match g_te_miseru");
        assert_eq!(m4.grammar_id, "g_te_miseru");

        // Hard negative guards: `気になる` must NEVER match `g_tsumori_nai`, ordinary noun `魔法帝` must return None
        let neg1 = match_selection_grammar("気になる", "ったく気になるって言うから教えてやったのに", &corpus, &prog, None, Some(&analyzer), jmdict.as_ref(), None);
        assert!(neg1.as_ref().map(|g| g.grammar_id.as_str()) != Some("g_tsumori_nai"), "気になる must NEVER match 〜気はない");

        let neg2 = match_selection_grammar("魔法帝", "", &corpus, &prog, None, Some(&analyzer), jmdict.as_ref(), None);
        assert!(neg2.is_none(), "ordinary noun 魔法帝 must not trigger a grammar card");
    }

    #[test]
    fn test_koto_da_clause_end_and_noun_no_guard() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let corpus = grammar::load_corpus(&root);
        let analyzer = crate::morph::MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).unwrap();
        let jmdict = crate::dict::LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).ok();

        // Negative 1: `でもこの男のことだって信用できないし` -> `男のこと` + `だって` (NEVER Core Advice!)
        let toks_neg1 = analyzer.tokenize_line_full(
            "でもこの男のことだって信用できないし",
            jmdict.as_ref(),
            None,
            None,
        );
        let spans_neg1 = detect_grammar_spans(&toks_neg1, &corpus);
        assert!(
            !spans_neg1.iter().any(|s| s.grammar_id == "g_koto_da_advice"),
            "この男のことだって must NEVER match g_koto_da_advice: {:?}",
            spans_neg1
        );

        // Negative 2: `それは君のことだから任せるよ` -> `君のこと` + `だから` (NEVER Core Advice!)
        let toks_neg2 = analyzer.tokenize_line_full(
            "それは君のことだから任せるよ",
            jmdict.as_ref(),
            None,
            None,
        );
        let spans_neg2 = detect_grammar_spans(&toks_neg2, &corpus);
        assert!(
            !spans_neg2.iter().any(|s| s.grammar_id == "g_koto_da_advice"),
            "君のことだから must NEVER match g_koto_da_advice: {:?}",
            spans_neg2
        );

        // Positive: `毎日聴き続けることだ。` and `焦らずに一歩ずつ進むことだ` -> genuine Verb + ことだ Core Advice!
        let toks_pos1 = analyzer.tokenize_line_full("毎日聴き続けることだ。", jmdict.as_ref(), None, None);
        let spans_pos1 = detect_grammar_spans(&toks_pos1, &corpus);
        assert!(
            spans_pos1.iter().any(|s| s.grammar_id == "g_koto_da_advice"),
            "毎日聴き続けることだ。 must match g_koto_da_advice: {:?}",
            spans_pos1
        );

        let toks_pos2 = analyzer.tokenize_line_full("焦らずに一歩ずつ進むことだ", jmdict.as_ref(), None, None);
        let spans_pos2 = detect_grammar_spans(&toks_pos2, &corpus);
        assert!(
            spans_pos2.iter().any(|s| s.grammar_id == "g_koto_da_advice"),
            "clause-end 焦らずに一歩ずつ進むことだ must match g_koto_da_advice: {:?}",
            spans_pos2
        );
    }
}
