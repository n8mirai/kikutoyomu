use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use sudachi::prelude::MorphemeList;
use sudachi::analysis::stateless_tokenizer::StatelessTokenizer;
use sudachi::analysis::{Mode, Tokenize};
use sudachi::config::ConfigBuilder;
use sudachi::dic::dictionary::JapaneseDictionary;

use crate::dict::{LocalJmDict, LocalNameDict};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MorphToken {
    /// Exact text as it appears in the subtitle
    pub surface: String,
    /// Canonical dictionary base form (基本形), e.g. 離れ -> 離れる, しまっ -> しまう
    pub lemma: String,
    /// Normalized Japanese POS (名詞, 動詞, 形容詞, 副詞, 助詞, 助動詞, 記号, ...)
    pub pos: String,
    /// Normalized sub-POS (一般, 固有名詞, 自立, 非自立, 接尾, 代名詞, 数, サ変接続, ...)
    pub sub_pos: String,
    /// Contextual reading in hiragana from Sudachi Full (UniDic + NEologd)
    pub reading: String,
    /// True for punctuation, particles, auxiliaries, dependent verbs (しまう/いる/ある), counters, etc.
    pub ignore: bool,
    /// True for proper content words (nouns, independent verbs, adjectives) suitable for the Word Map
    pub content: bool,
    /// True for non-dialogue parenthesized/bracketed subtitle annotations (sound effects, speaker tags, inline furigana)
    #[serde(default)]
    pub annotation: bool,
}

pub struct MorphAnalyzer {
    dict: Arc<JapaneseDictionary>,
    tokenizer: StatelessTokenizer<Arc<JapaneseDictionary>>,
}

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

fn is_punct_or_symbol_str(s: &str) -> bool {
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
                    | '〈'
                    | '〉'
                    | '《'
                    | '》'
                    | '〔'
                    | '〕'
                    | '｛'
                    | '｝'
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
                    | '☆'
                    | '★'
            )
    })
}

fn has_japanese_char(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{3040}'..='\u{309F}').contains(&c) // Hiragana
            || ('\u{30A0}'..='\u{30FF}').contains(&c) // Katakana
            || ('\u{4E00}'..='\u{9FFF}').contains(&c) // CJK Kanji
            || ('\u{3400}'..='\u{4DBF}').contains(&c) // CJK Ext A
            || c == '々'
    })
}

fn is_pure_hiragana(s: &str) -> bool {
    !s.is_empty()
        && s.chars().all(|c| ('\u{3040}'..='\u{309F}').contains(&c) || c == 'ー')
}

fn is_pure_kana(s: &str) -> bool {
    !s.is_empty()
        && s.chars().all(|c| {
            ('\u{3040}'..='\u{309F}').contains(&c)
                || ('\u{30A0}'..='\u{30FF}').contains(&c)
                || matches!(c, 'ー' | '〜' | '～')
        })
}

fn is_laugh_or_filler(s: &str) -> bool {
    let t = s.trim();
    if t.is_empty() {
        return true;
    }
    if matches!(
        t,
        "ああ" | "あー" | "あぁ" | "あっ" | "あはは" | "あははは"
            | "ええ" | "えー" | "えぇ" | "えっ" | "えっと" | "えーと" | "えへへ"
            | "おお" | "おー" | "おぉ" | "おっ" | "おい" | "おいおい"
            | "うう" | "うー" | "うぅ" | "うっ" | "ううっ" | "うわ" | "うわっ" | "うわあ" | "うわああ" | "うふふ"
            | "うおっ" | "うおお" | "うおおお" | "うげっ" | "うぐっ"
            | "へえ" | "へー" | "へぇ" | "へへ" | "へへへ" | "へへへへ" | "へっ"
            | "ふふ" | "ふふふ" | "ふふふふ" | "ふー" | "ふーん" | "ふっ" | "ふん" | "ふんっ"
            | "はは" | "ははは" | "はははは" | "はー" | "はぁ" | "はっ" | "はあっ" | "はぁっ" | "はぁはぁ" | "ぜぇぜぇ"
            | "ほお" | "ほー" | "ほぉ" | "ひひ" | "いひひ" | "にひひ" | "くくく" | "けけけ"
            | "んー" | "んっ" | "うん" | "ううん" | "あのー" | "そのー" | "まあ" | "まぁ"
            | "きゃ" | "きゃあ" | "きゃー" | "ぎゃあ" | "ぎゃー" | "ぎゃっ" | "ぎゃああ" | "わあ" | "わー" | "わぁ"
            | "ぐあっ" | "ぐあ" | "ぐわっ" | "ぐわあ" | "ぐっ" | "ぐおお" | "くっ" | "ぬっ" | "ぬおお" | "むっ"
            | "げっ" | "けっ" | "ちぇっ" | "だああ" | "しゃー" | "しゃーっ" | "しゃ〜っ" | "げほっ" | "ごほっ"
            | "よし" | "おっと" | "ちっ" | "くそっ" | "クソッ" | "いやあ" | "いやいや" | "じゃあ" | "バイバイ" | "つう" | "ろう"
            | "イデッ" | "オラア" | "オラァ" | "イエーイ" | "オウ" | "オース" | "ウオー" | "ウォォ" | "ぐさ" | "へへっ" | "ヘヘッ"
            | "ニャン" | "にゃん" | "ニャー" | "にゃー" | "ニャンニャン" | "にゃんにゃん"
            | "ワン" | "わん" | "ワンワン" | "ぴょん" | "トゥットゥルー"
            | "ハハ" | "ハハハ" | "フフ" | "フフフ" | "アハハ" | "エヘヘ" | "ウフフ" | "オホー" | "オホホ"
            | "ギャー" | "ワアー" | "ウワー" | "グアッ" | "ウッ" | "クッ" | "フン" | "フンッ" | "フッ" | "フフッ" | "ハッ" | "チッ" | "ケッ" | "ヘッ" | "ちょっ"
    ) {
        return true;
    }
    let chars: Vec<char> = t.chars().collect();
    // Any token beginning with a small kana (ぁぃぅぇぉっゃゅょゎ / ァィゥェォッャュョヮ) is a shattered fragment or SFX!
    if let Some(&first_ch) = chars.first() {
        if matches!(
            first_ch,
            'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'っ' | 'ゃ' | 'ゅ' | 'ょ' | 'ゎ'
                | 'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ' | 'ッ' | 'ャ' | 'ュ' | 'ョ' | 'ヮ'
        ) {
            return true;
        }
    }
    if chars.len() >= 2 && is_pure_kana(t) {
        let is_elong_or_glottal = |c: char| {
            matches!(
                c,
                'ー' | '〜' | '～'
                    | 'っ' | 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ'
                    | 'ッ' | 'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ'
            )
        };
        // 1) Any 2-char pure-kana gasp/stutter ending in small tsu (まっ, なっ, さっ, フッ, ハッ, etc.)
        if chars.len() == 2 && matches!(chars[1], 'っ' | 'ッ') {
            return true;
        }
        // 2) Repeated single-kana laugh/stutter/grunt run (ふふふ, へへへ, ははは, あああ, ハハハ, フフッ)
        let first = chars[0];
        if chars.iter().all(|&c| c == first || is_elong_or_glottal(c)) {
            return true;
        }
        // 3) Structural Japanese laugh/chuckle/snicker with optional lead vowel/syllable:
        //    e.g. アハハハハッ, エッヘヘ, オホー, ムハッ, ムハハハ, イヒヒ, ウフフ, ギャハハ, ワハハ, ガハハ, グヘヘ
        let core: Vec<char> = chars.iter().copied().filter(|&c| !is_elong_or_glottal(c)).collect();
        let is_laugh_syl = |c: char| {
            matches!(
                c,
                'は' | 'ひ' | 'ふ' | 'へ' | 'ほ' | 'く' | 'け' | 'げ' | 'が'
                    | 'ハ' | 'ヒ' | 'フ' | 'ヘ' | 'ホ' | 'ク' | 'ケ' | 'ゲ' | 'ガ'
            )
        };
        let is_laugh_lead = |c: char| {
            matches!(
                c,
                'あ' | 'い' | 'う' | 'え' | 'お' | 'わ' | 'が' | 'ぎ' | 'ぐ' | 'に' | 'ぶ' | 'む'
                    | 'ア' | 'イ' | 'ウ' | 'エ' | 'オ' | 'ワ' | 'ガ' | 'ギ' | 'グ' | 'ニ' | 'ブ' | 'ム'
            )
        };
        if core.len() >= 2 && is_laugh_lead(core[0]) {
            let tail = &core[1..];
            // e.g. ア + ハハハハ, エ + ヘヘ, イ + ヒヒ, ウ + フフ, ム + ハハハ, ギャ + ハハ
            let tail_base = tail[0];
            if tail.len() >= 2 && is_laugh_syl(tail_base) && tail.iter().all(|&c| c == tail_base || matches!(c, 'ゃ' | 'ャ')) {
                return true;
            }
            // e.g. オホー, ムハッ (lead + h-row laugh char + elongation/glottal)
            if tail.len() == 1
                && matches!(core[0], 'あ' | 'お' | 'え' | 'む' | 'ア' | 'オ' | 'エ' | 'ム')
                && matches!(tail[0], 'は' | 'ほ' | 'へ' | 'ハ' | 'ホ' | 'ヘ')
                && chars.iter().any(|&c| matches!(c, 'ー' | 'っ' | 'ッ'))
            {
                return true;
            }
        }
    }
    false
}

fn is_numeric_str(s: &str) -> bool {
    if s.is_empty() {
        return false;
    }
    if s.chars()
        .all(|c| c.is_ascii_digit() || ('０'..='９').contains(&c) || matches!(c, '.' | ',' | '%' | '％'))
    {
        return true;
    }
    // Digit + Japanese counter/unit compound (e.g. １つ, ６月, 3人, 10分, 2回目, 3カ月後)
    let mut saw_digit = false;
    let mut suffix = String::new();
    for c in s.chars() {
        if c.is_ascii_digit() || ('０'..='９').contains(&c) || matches!(c, '.' | ',') {
            if !suffix.is_empty() {
                return false;
            }
            saw_digit = true;
        } else {
            suffix.push(c);
        }
    }
    if saw_digit && !suffix.is_empty() {
        return matches!(
            suffix.as_str(),
            "つ" | "月" | "日" | "年" | "年間" | "人" | "名" | "回" | "回目" | "分" | "分間"
                | "秒" | "時" | "時間" | "個" | "本" | "枚" | "匹" | "台" | "歳" | "才"
                | "番" | "番目" | "話" | "章" | "巻" | "円" | "ドル" | "%" | "％" | "度"
                | "位" | "階" | "割" | "倍" | "件" | "点" | "冊" | "杯" | "羽" | "頭"
                | "カ月" | "ヶ月" | "ヵ月" | "か月" | "カ月後" | "ヶ月後" | "ヵ月後" | "か月後"
                | "日語" | "日後" | "年後" | "時間後" | "分後" | "秒後"
        );
    }
    false
}

fn is_single_kana(s: &str) -> bool {
    let mut it = s.chars();
    let Some(c) = it.next() else { return false };
    if it.next().is_some() {
        return false;
    }
    ('\u{3040}'..='\u{309F}').contains(&c) || ('\u{30A0}'..='\u{30FF}').contains(&c)
}

fn is_small_kana_only(s: &str) -> bool {
    !s.is_empty()
        && s.chars().all(|c| {
            matches!(
                c,
                'ぁ' | 'ぃ'
                    | 'ぅ'
                    | 'ぇ'
                    | 'ぉ'
                    | 'っ'
                    | 'ゃ'
                    | 'ゅ'
                    | 'ょ'
                    | 'ゎ'
                    | 'ァ'
                    | 'ィ'
                    | 'ゥ'
                    | 'ェ'
                    | 'ォ'
                    | 'ッ'
                    | 'ャ'
                    | 'ュ'
                    | 'ョ'
                    | 'ヮ'
                    | 'ー'
            )
        })
}

fn is_basic_grammar_lemma(lemma: &str, pos: &str) -> bool {
    // Pure grammar particles, auxiliaries, conjunctions, demonstratives, pronouns & counter tails
    // that IPADIC occasionally mis-tags as 名詞 / 副詞 / 動詞!
    if matches!(
        lemma,
        "など" | "ので" | "んで" | "ですから" | "では" | "だから" | "という" | "となる"
            | "じゃない" | "そうだ" | "ばかり" | "許り" | "より" | "ごと" | "みたい"
            | "なければならない" | "ます" | "た" | "で" | "っ" | "知らず" | "いられる"
            | "ござる" | "ごらん" | "さま" | "様" | "とこ" | "回目" | "カ月後" | "ヶ月後" | "ヵ月後" | "歳"
            | "あの" | "その" | "この" | "どの" | "こんな" | "そんな" | "あんな" | "どんな"
            | "こういう" | "そういう" | "ああいう" | "どういう"
            | "こう" | "そう" | "ああ" | "どう"
            | "こうして" | "そうして" | "そうしたら" | "それに" | "それも" | "それから" | "これから"
            | "あなた" | "こいつ" | "そいつ" | "あいつ" | "どいつ" | "どちら" | "どっち"
            | "こっち" | "そっち" | "あっち" | "誰か" | "テメー" | "てめえ" | "てめぇ"
            | "僕" | "私" | "俺" | "彼" | "彼女" | "みんな" | "吹っ"
    ) {
        return true;
    }
    if pos == "動詞" {
        return matches!(
            lemma,
            "する" | "なる" | "いる" | "居る" | "ある" | "おる" | "しまう" | "くる" | "いく" | "できる"
                | "くれる" | "もらう" | "もらえる" | "やる" | "いう" | "いらっしゃる"
                | "てる" | "でる" | "ちゃう" | "じゃう" | "ちまう" | "じまう" | "とく" | "どく"
        );
    }
    if pos == "形容詞" {
        return matches!(lemma, "ない" | "よい" | "いい");
    }
    if pos == "名詞" {
        return matches!(
            lemma,
            "こと" | "もの" | "ところ" | "ため" | "よう" | "の" | "ん" | "うち"
                | "さん" | "くん" | "ちゃん" | "あり"
        );
    }
    false
}

/// Ultra-common basic words excluded from the Word Frequency Map (so only meaningful domain nouns, verbs & adjectives show up).
fn is_wordmap_stopword(lemma: &str) -> bool {
    matches!(
        lemma,
        "何" | "誰"
            | "私"
            | "僕"
            | "俺"
            | "君"
            | "彼"
            | "彼女"
            | "自分"
            | "皆"
            | "みんな"
            | "人"
            | "事"
            | "物"
            | "時"
            | "所"
            | "方"
            | "今"
            | "前"
            | "後"
            | "中"
            | "上"
            | "下"
            | "内"
            | "外"
            | "間"
            | "気"
            | "手"
            | "目"
            | "口"
            | "日"
            | "年"
            | "月"
            | "一"
            | "二"
            | "三"
            | "四"
            | "五"
            | "六"
            | "七"
            | "八"
            | "九"
            | "十"
            | "百"
            | "千"
            | "万"
            | "言う"
            | "思う"
            | "見る"
            | "来る"
            | "行く"
            | "出る"
            | "入る"
            | "持つ"
            | "取る"
            | "知る"
            | "分かる"
            | "分る"
            | "聞く"
            | "話す"
            | "書く"
            | "する"
            | "なる"
            | "いる"
            | "ある"
            | "おる"
            | "ない"
            | "よい"
            | "いい"
            | "できる"
            | "しまう"
            | "くれる"
            | "もらう"
            | "あげる"
            | "やる"
            | "いう"
            | "つく"
            | "みる"
            | "おく"
            | "リブリボックス"
            | "パブリック"
            | "ドメイン"
            | "ボランティア"
            | "サイト"
            | "録音"
    )
}

/// Minimal Sudachi configuration tailored for Japanese subtitle & immersion analysis.
/// Omits `IgnoreYomiganaPlugin` so inline parenthetical furigana/stage cues stay verbatim for
/// `mark_parenthetical_annotations`, while enabling `JoinKatakanaOovPlugin` for modern anime terms!
const SUDACHI_CFG_JSON: &str = r#"{
    "characterDefinitionFile": "char.def",
    "inputTextPlugin": [
        { "class": "com.worksap.nlp.sudachi.DefaultInputTextPlugin" },
        {
            "class": "com.worksap.nlp.sudachi.ProlongedSoundMarkPlugin",
            "prolongedSoundMarks": ["ー", "-", "⁓", "〜", "〰"],
            "replacementSymbol": "ー"
        }
    ],
    "oovProviderPlugin": [
        {
            "class": "com.worksap.nlp.sudachi.MeCabOovPlugin",
            "charDef": "char.def",
            "unkDef": "unk.def"
        },
        {
            "class": "com.worksap.nlp.sudachi.SimpleOovPlugin",
            "oovPOS": ["補助記号", "一般", "*", "*", "*", "*"],
            "leftId": 5968,
            "rightId": 5968,
            "cost": 3857
        }
    ],
    "pathRewritePlugin": [
        {
            "class": "com.worksap.nlp.sudachi.JoinNumericPlugin",
            "enableNormalize": true
        },
        {
            "class": "com.worksap.nlp.sudachi.JoinKatakanaOovPlugin",
            "oovPOS": ["名詞", "普通名詞", "一般", "*", "*", "*"],
            "minLength": 3
        }
    ]
}"#;

/// Maps Sudachi / UniDic 6-level POS tags into Sango's normalized `(pos, sub_pos)` contract,
/// handling UniDic's `非自立可能` context-sensitively and protecting normal JMdict words from
/// NEologd Wikipedia-title `固有名詞,一般` false positives.
fn map_sudachi_pos(
    pos_parts: &[String],
    surface: &str,
    lemma: &str,
    prev: Option<&MorphToken>,
    dict: Option<&LocalJmDict>,
    series_names: Option<&HashSet<String>>,
) -> (String, String) {
    let p0 = pos_parts.first().map(|s| s.as_str()).unwrap_or("");
    let p1 = pos_parts.get(1).map(|s| s.as_str()).unwrap_or("*");
    let p2 = pos_parts.get(2).map(|s| s.as_str()).unwrap_or("*");

    let prev_is_te_or_verb_stem = prev.map_or(false, |pr| {
        (pr.pos == "助詞" && matches!(pr.surface.as_str(), "て" | "で" | "ちゃ" | "じゃ"))
            || (pr.pos == "動詞" && !pr.ignore)
            || (pr.pos == "助動詞" && matches!(pr.surface.as_str(), "て" | "で"))
    });

    match p0 {
        "補助記号" | "空白" | "記号" => ("記号".to_string(), p1.to_string()),
        "助詞" => ("助詞".to_string(), p1.to_string()),
        "助動詞" => ("助動詞".to_string(), p1.to_string()),
        "動詞" => {
            if p1 == "非自立可能" {
                // In UniDic, verbs like 見る/置く/始める/続ける/いる/ある are ALL tagged `非自立可能`
                // even when used as standalone main verbs! Only treat as `非自立` when following
                // て/で or a verb stem (or if caught by `is_basic_grammar_lemma`).
                let aux_only_in_context = prev_is_te_or_verb_stem
                    && matches!(
                        lemma,
                        "みる" | "見る" | "おく" | "置く" | "いく" | "行く" | "くる" | "来る"
                            | "いる" | "居る" | "ある" | "有る" | "しまう" | "仕舞う"
                            | "くれる" | "呉れる" | "あげる" | "上げる" | "もらう" | "貰う"
                            | "やる" | "遣る" | "おる" | "すぎる" | "過ぎる"
                            | "なる" | "成る" | "できる" | "出来る" | "みせる" | "見せる"
                            | "だす" | "出す" | "かける" | "掛ける" | "きる" | "切る"
                    );
                if aux_only_in_context {
                    ("動詞".to_string(), "非自立".to_string())
                } else {
                    ("動詞".to_string(), "自立".to_string())
                }
            } else {
                ("動詞".to_string(), "自立".to_string())
            }
        }
        "形容詞" => {
            if p1 == "非自立可能" {
                let is_aux_adj = matches!(lemma, "ない" | "無い" | "よい" | "良い" | "いい")
                    || (prev_is_te_or_verb_stem
                        && matches!(lemma, "ほしい" | "欲しい" | "にくい" | "難い" | "やすい" | "易い"));
                if is_aux_adj {
                    ("形容詞".to_string(), "非自立".to_string())
                } else {
                    ("形容詞".to_string(), "自立".to_string())
                }
            } else {
                ("形容詞".to_string(), "自立".to_string())
            }
        }
        "形状詞" => {
            if p1 == "助動詞語幹" {
                ("名詞".to_string(), "非自立".to_string())
            } else {
                ("名詞".to_string(), "形容動詞語幹".to_string())
            }
        }
        "代名詞" => ("名詞".to_string(), "代名詞".to_string()),
        "名詞" => match p1 {
            "数詞" => ("名詞".to_string(), "数".to_string()),
            "固有名詞" => {
                // SudachiDict-full includes NEologd Wikipedia/media titles as `名詞,固有名詞,一般`.
                // Protect normal JMdict words unless they are explicitly 人名/地名 or in series_names!
                let is_series_name = series_names.map_or(false, |sn| sn.contains(surface));
                if p2 == "一般"
                    && !is_series_name
                    && dict.map_or(false, |d| d.has_exact_word(surface))
                {
                    ("名詞".to_string(), "一般".to_string())
                } else {
                    ("名詞".to_string(), "固有名詞".to_string())
                }
            }
            "助動詞語幹" => ("名詞".to_string(), "非自立".to_string()),
            "普通名詞" => match p2 {
                "サ変可能" | "サ変形状詞可能" => ("名詞".to_string(), "サ変接続".to_string()),
                "形状詞可能" => ("名詞".to_string(), "形容動詞語幹".to_string()),
                "副詞可能" => ("名詞".to_string(), "副詞可能".to_string()),
                "助数詞可能" => {
                    let after_num = prev.map_or(false, |pr| {
                        (pr.pos == "名詞" && pr.sub_pos == "数") || is_numeric_str(&pr.surface)
                    });
                    if after_num {
                        ("名詞".to_string(), "接尾".to_string())
                    } else {
                        ("名詞".to_string(), "一般".to_string())
                    }
                }
                _ => ("名詞".to_string(), "一般".to_string()),
            },
            _ => ("名詞".to_string(), "一般".to_string()),
        },
        "接頭辞" => ("接頭詞".to_string(), p1.to_string()),
        "接尾辞" => match p1 {
            "動詞的" => ("動詞".to_string(), "接尾".to_string()),
            "形容詞的" => ("形容詞".to_string(), "接尾".to_string()),
            _ => ("名詞".to_string(), "接尾".to_string()),
        },
        "感動詞" => {
            if p1 == "フィラー" {
                ("フィラー".to_string(), "一般".to_string())
            } else {
                ("感動詞".to_string(), p1.to_string())
            }
        }
        "副詞" => ("副詞".to_string(), p1.to_string()),
        "連体詞" => ("連体詞".to_string(), p1.to_string()),
        "接続詞" => ("接続詞".to_string(), p1.to_string()),
        _ => (p0.to_string(), p1.to_string()),
    }
}

/// Decides whether a Sudachi Mode C (or Mode B) compound should be broken down into finer
/// Mode B / Mode A (UniDic SUW) morphemes when it isn't a genuine dictionary entry or proper name.
fn should_split_sudachi_compound(
    surface: &str,
    dic_form: &str,
    norm_form: &str,
    pos_parts: &[String],
    dict: Option<&LocalJmDict>,
    names: Option<&LocalNameDict>,
    series_names: Option<&HashSet<String>>,
) -> bool {
    let char_len = surface.chars().count();
    if char_len < 4 {
        return false;
    }
    let p0 = pos_parts.first().map(|s| s.as_str()).unwrap_or("");
    let p1 = pos_parts.get(1).map(|s| s.as_str()).unwrap_or("");
    let p2 = pos_parts.get(2).map(|s| s.as_str()).unwrap_or("");

    // Only split compound nouns/verbs/adjectives/na-adjectives — leave grammar/symbols/pure-katakana alone
    if !matches!(p0, "名詞" | "動詞" | "形容詞" | "形状詞") {
        return false;
    }
    if is_numeric_str(surface) || !has_japanese_char(surface) {
        return false;
    }
    // Keep pure katakana loanwords intact unless explicitly split later
    if surface
        .chars()
        .all(|c| ('\u{30A0}'..='\u{30FF}').contains(&c) || matches!(c, 'ー' | '・'))
    {
        return false;
    }
    // Keep genuine person/place proper names and anime character cast intact (e.g. 牧瀬紅莉栖, 秋葉原)
    if (p1 == "固有名詞" && matches!(p2, "人名" | "地名"))
        || series_names.map_or(false, |sn| sn.contains(surface))
        || names.map_or(false, |nm| nm.has_proper_name(surface))
    {
        return false;
    }
    // Keep Mode C intact if JMdict knows this exact compound word (e.g. 美少女, 取り憑く, 電子レンジ, お祓い)
    if let Some(d) = dict {
        if d.has_exact_word_flex(surface)
            || (!dic_form.is_empty() && d.has_exact_word_flex(dic_form))
            || (!norm_form.is_empty() && d.has_exact_word_flex(norm_form))
        {
            return false;
        }
    }
    // Must contain kanji (or be a NEologd proper-noun compound) to split down to UniDic SUW
    let has_kanji = surface
        .chars()
        .any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々');
    has_kanji || p1 == "固有名詞"
}

fn push_sudachi_morpheme(
    out: &mut Vec<MorphToken>,
    surface: String,
    dic_form: &str,
    norm_form: &str,
    read_form: &str,
    pos_parts: &[String],
    dict: Option<&LocalJmDict>,
    series_names: Option<&HashSet<String>>,
) {
    if surface.is_empty() {
        return;
    }
    let mut lemma = if dic_form.is_empty() || dic_form == "*" {
        surface.clone()
    } else {
        dic_form.to_string()
    };
    // If dictionary_form is a colloquial spelling not in JMdict (e.g. すげー, でかい variants)
    // and Sudachi's UniDic normalized_form IS a real JMdict entry, adopt normalized_form —
    // while keeping kana-usual words (`ありがとう`, `はず`, `わけ`, `すごい`) in their natural form!
    if let Some(d) = dict {
        if !norm_form.is_empty()
            && norm_form != lemma
            && !d.has_exact_word(&lemma)
            && d.has_exact_word(norm_form)
        {
            lemma = norm_form.to_string();
        }
    }
    let reading = if read_form.is_empty() || read_form == "*" {
        katakana_to_hiragana(&surface)
    } else {
        katakana_to_hiragana(read_form)
    };
    let (pos, sub_pos) = map_sudachi_pos(pos_parts, &surface, &lemma, out.last(), dict, series_names);
    let (ignore, content) = classify_token(&surface, &lemma, &pos, &sub_pos);
    out.push(MorphToken {
        surface,
        lemma,
        pos,
        sub_pos,
        reading,
        ignore,
        content,
        annotation: false,
    });
}

/// Pure-hiragana disambiguation layer:
/// When a short standalone pure-hiragana token (e.g. `ほれ` in `バイトの時間だろう ほれ`) is at a
/// clause boundary and got parsed as an inflected bare verb stem (`惚れる`), prefer the common
/// JMdict interjection/expression (`ほれ` = "look!; here!") instead of a bogus verb stem!
fn apply_pure_hiragana_sanity_guard(tokens: &mut [MorphToken], dict: Option<&LocalJmDict>) {
    let Some(d) = dict else { return };
    for i in 0..tokens.len() {
        if tokens[i].ignore || tokens[i].pos != "動詞" {
            continue;
        }
        let surf = tokens[i].surface.as_str();
        let ch_len = surf.chars().count();
        if !(2..=3).contains(&ch_len) || !is_pure_hiragana(surf) || surf == tokens[i].lemma {
            continue;
        }
        let prev_boundary = i == 0
            || is_punct_or_symbol_str(&tokens[i - 1].surface)
            || matches!(tokens[i - 1].pos.as_str(), "記号" | "助動詞" | "感動詞" | "フィラー")
            || (tokens[i - 1].pos == "助詞"
                && matches!(
                    tokens[i - 1].surface.as_str(),
                    "よ" | "ね" | "な" | "か" | "ぞ" | "ぜ" | "わ" | "さ"
                ));
        let next_boundary = i + 1 >= tokens.len()
            || is_punct_or_symbol_str(&tokens[i + 1].surface)
            || matches!(tokens[i + 1].pos.as_str(), "記号" | "感動詞");
        if (prev_boundary || next_boundary) && d.has_kana_interjection_or_expr(surf) {
            tokens[i].lemma = tokens[i].surface.clone();
            tokens[i].pos = "感動詞".into();
            tokens[i].sub_pos = "一般".into();
            tokens[i].ignore = true;
            tokens[i].content = false;
        }
    }
}

fn godan_imperative_to_dict(stem: &str) -> Option<String> {
    let mut chars: Vec<char> = stem.chars().collect();
    if chars.len() < 2 {
        return None;
    }
    let u = match *chars.last()? {
        'え' => 'う',
        'け' => 'く',
        'げ' => 'ぐ',
        'せ' => 'す',
        'て' => 'つ',
        'ね' => 'ぬ',
        'べ' => 'ぶ',
        'め' => 'む',
        'れ' => 'る',
        _ => return None,
    };
    *chars.last_mut()? = u;
    Some(chars.into_iter().collect())
}

/// General Japanese morphosyntactic disambiguation between surface-identical
/// Godan Imperative (`命令形`: `読め`, `話せ`, `書け`) and Ichidan Potential bound stem (`読め-`, `話せ-`):
/// 1. A bare Ichidan stem (`lemma == surface + "る"`) is a bound stem and CANNOT precede spoken
///    quotative / clause-final particles (`って`, `と`, `なんて`, `とか`, `よ`, `ぞ`, `ぜ`, `な`, `ね`, `！`, `？`, `。`).
///    When `godan_imperative_to_dict(surface)` is a real JMdict Godan verb, resolve to that Godan verb!
/// 2. When Sudachi merges `V-e + よ` as an intransitive potential Ichidan imperative (`読めよ[読める]`,
///    `話せよ[話せる]`), split cleanly into `[Godan Imperative] + [よ(終助詞)]` while leaving genuine
///    transitive Ichidan imperatives (`開けよ[開ける]`, `止めよ[止める]`) untouched!
fn repair_godan_imperative_vs_ichidan_stem(
    tokens: Vec<MorphToken>,
    dict: Option<&LocalJmDict>,
) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len() + 2);
    let n = tokens.len();

    for i in 0..n {
        let mut tok = tokens[i].clone();
        if tok.pos == "動詞" && tok.sub_pos == "自立" && !tok.ignore {
            // Normalize UniDic's classical `-ずる` (`サ変`) lemmatization of modern `-じる` Ichidan verbs
            // (`感じた` -> `感じる`, `信じた` -> `信じる`, `演じた` -> `演じる`, `応じた` -> `応じる`, etc.)
            // whenever the surface is a modern `-じ*` form (does NOT literally contain `ず`/`ぜ`) and
            // `stem + "じる"` is a valid verb in JMdict!
            if let Some(stem) = tok.lemma.strip_suffix("ずる") {
                if !tok.surface.contains('ず') && !tok.surface.contains('ぜ') {
                    let jiru = format!("{}じる", stem);
                    if d.has_verb(&jiru) {
                        tok.lemma = jiru;
                    }
                }
            }

            // Case 2: Non-volitional intransitive Ichidan potential imperative `V-e + よ` (e.g. `読めよ[読める]`)
            if let Some(stem) = tok.surface.strip_suffix('よ') {
                if tok.lemma == format!("{}る", stem) {
                    if let Some(godan) = godan_imperative_to_dict(stem) {
                        if d.has_godan_verb(&godan) && d.is_ichidan_intransitive_only(&tok.lemma) {
                            let stem_read = tok
                                .reading
                                .strip_suffix('よ')
                                .unwrap_or(&tok.reading)
                                .to_string();
                            out.push(MorphToken {
                                surface: stem.to_string(),
                                lemma: godan,
                                pos: "動詞".into(),
                                sub_pos: "自立".into(),
                                reading: stem_read,
                                ignore: false,
                                content: true,
                                annotation: false,
                            });
                            out.push(MorphToken {
                                surface: "よ".into(),
                                lemma: "よ".into(),
                                pos: "助詞".into(),
                                sub_pos: "終助詞".into(),
                                reading: "よ".into(),
                                ignore: true,
                                content: false,
                                annotation: false,
                            });
                            continue;
                        }
                    }
                }
            }

            // Case 1: Bare Ichidan stem (`lemma == surface + "る"`) directly before quotative/clause-final boundary
            if tok.lemma == format!("{}る", tok.surface) {
                let next_is_clause_or_quotative = if i + 1 >= n {
                    true
                } else {
                    let nxt = &tokens[i + 1];
                    is_punct_or_symbol_str(&nxt.surface)
                        || nxt.pos == "記号"
                        || (nxt.pos == "助詞"
                            && matches!(
                                nxt.surface.as_str(),
                                "って" | "と" | "なんて" | "とか" | "よ" | "ぞ" | "ぜ" | "な" | "ね" | "わ" | "さ" | "か"
                            ))
                };
                if next_is_clause_or_quotative {
                    if let Some(godan) = godan_imperative_to_dict(&tok.surface) {
                        if d.has_godan_verb(&godan) {
                            tok.lemma = godan;
                        }
                    }
                }
            }
        }
        out.push(tok);
    }
    out
}

/// Returns the vowel class (`0=a, 1=i, 2=u, 3=e, 4=o`) of a kana character (hiragana or katakana).
fn kana_vowel_class(c: char) -> Option<u8> {
    match c {
        'あ' | 'ぁ' | 'か' | 'が' | 'さ' | 'ざ' | 'た' | 'だ' | 'な' | 'は' | 'ば' | 'ぱ' | 'ま' | 'や' | 'ゃ' | 'ら' | 'わ' | 'ゎ'
        | 'ア' | 'ァ' | 'カ' | 'ガ' | 'サ' | 'ザ' | 'タ' | 'ダ' | 'ナ' | 'ハ' | 'バ' | 'パ' | 'マ' | 'ヤ' | 'ャ' | 'ラ' | 'ワ' | 'ヮ' => Some(0),
        'い' | 'ぃ' | 'き' | 'ぎ' | 'し' | 'じ' | 'ち' | 'ぢ' | 'に' | 'ひ' | 'び' | 'ぴ' | 'み' | 'り'
        | 'イ' | 'ィ' | 'キ' | 'ギ' | 'シ' | 'ジ' | 'チ' | 'ヂ' | 'ニ' | 'ヒ' | 'ビ' | 'ピ' | 'ミ' | 'リ' => Some(1),
        'う' | 'ぅ' | 'ゔ' | 'く' | 'ぐ' | 'す' | 'ず' | 'つ' | 'づ' | 'ぬ' | 'ふ' | 'ぶ' | 'ぷ' | 'む' | 'ゆ' | 'ゅ' | 'る'
        | 'ウ' | 'ゥ' | 'ヴ' | 'ク' | 'グ' | 'ス' | 'ズ' | 'ツ' | 'ヅ' | 'ヌ' | 'フ' | 'ブ' | 'プ' | 'ム' | 'ユ' | 'ュ' | 'ル' => Some(2),
        'え' | 'ぇ' | 'け' | 'げ' | 'せ' | 'ぜ' | 'て' | 'で' | 'ね' | 'へ' | 'べ' | 'ぺ' | 'め' | 'れ'
        | 'エ' | 'ェ' | 'ケ' | 'ゲ' | 'セ' | 'ゼ' | 'テ' | 'デ' | 'ネ' | 'ヘ' | 'ベ' | 'ペ' | 'メ' | 'レ' => Some(3),
        'お' | 'ぉ' | 'こ' | 'ご' | 'そ' | 'ぞ' | 'と' | 'ど' | 'の' | 'ほ' | 'ぼ' | 'ぽ' | 'も' | 'よ' | 'ょ' | 'ろ' | 'を'
        | 'オ' | 'ォ' | 'コ' | 'ゴ' | 'ソ' | 'ゾ' | 'ト' | 'ド' | 'ノ' | 'ホ' | 'ボ' | 'ポ' | 'モ' | 'ヨ' | 'ョ' | 'ロ' | 'ヲ' => Some(4),
        _ => None,
    }
}

/// 1-to-1 character-preserving normalizer for expressive same-vowel small kana elongations
/// in anime subtitles (e.g. `おかぁさん` -> `おかあさん`, `おにぃさん` -> `おにいさん`,
/// `おねぇさん` -> `おねえさん`). Loanword digraphs (`ふぁ`, `てぃ`, `うぃ`, `うぇ`, `しぇ`,
/// `ちぇ`, `とぅ`) ALWAYS have a mismatched preceding vowel and are 100% untouched.
fn normalize_expressive_same_vowel_small_kana(text: &str) -> (String, bool) {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut changed = false;
    let mut prev_vowel: Option<u8> = None;
    for (idx, &c) in chars.iter().enumerate() {
        // Leave repeated stylized elongations (`すげぇぇ`, `やべぇぇ`) for `normalize_stylized_spellings`;
        // normalize single same-vowel small kana inside words (`おかぁさん`, `おにぃさん`, `おねぇさん`).
        let is_repeated_small = (idx > 0 && chars[idx - 1] == c)
            || (idx + 1 < chars.len() && chars[idx + 1] == c);
        let mapped = if is_repeated_small {
            c
        } else {
            match (prev_vowel, c) {
                (Some(0), 'ぁ') => { changed = true; 'あ' }
                (Some(1), 'ぃ') => { changed = true; 'い' }
                (Some(2), 'ぅ') => { changed = true; 'う' }
                (Some(3), 'ぇ') => { changed = true; 'え' }
                (Some(4), 'ぉ') => { changed = true; 'お' }
                (Some(0), 'ァ') => { changed = true; 'ア' }
                (Some(1), 'ィ') => { changed = true; 'イ' }
                (Some(2), 'ゥ') => { changed = true; 'ウ' }
                (Some(3), 'ェ') => { changed = true; 'エ' }
                (Some(4), 'ォ') => { changed = true; 'オ' }
                _ => c,
            }
        };
        out.push(mapped);
        prev_vowel = kana_vowel_class(mapped);
    }
    (out, changed)
}

impl MorphAnalyzer {
    /// Loads SudachiDict (`system_full.dic`, zero-copy mmap) with embedded UniDic character/OOV
    /// resources. Combines Sudachi Mode C compounds with UniDic Mode B/A SUW precision.
    pub fn load_from_sudachi(path: &Path) -> Result<Self, String> {
        let mut builder = ConfigBuilder::from_bytes(SUDACHI_CFG_JSON.as_bytes())
            .map_err(|e| format!("Sudachi config parse error: {}", e))?
            .system_dict(path);
        if let Some(parent) = path.parent() {
            builder = builder.push_resolver_root(parent);
        }
        let cfg = builder.push_embedded().build();
        let dict = Arc::new(
            JapaneseDictionary::from_cfg(&cfg)
                .map_err(|e| format!("Sudachi dictionary load error ({}): {}", path.display(), e))?,
        );
        let tokenizer = StatelessTokenizer::new(Arc::clone(&dict));
        Ok(Self { dict, tokenizer })
    }

    pub fn tokenize_line(&self, text: &str, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
        self.tokenize_line_full(text, dict, None, None)
    }

    pub fn tokenize_line_full(
        &self,
        text: &str,
        dict: Option<&LocalJmDict>,
        names: Option<&LocalNameDict>,
        series_names: Option<&HashSet<String>>,
    ) -> Vec<MorphToken> {
        if text.is_empty() {
            return Vec::new();
        }
        let (norm_input, had_small_vowel_norm) = normalize_expressive_same_vowel_small_kana(text);
        let tok_input = if had_small_vowel_norm { norm_input.as_str() } else { text };
        let mlist = match self.tokenizer.tokenize(tok_input, Mode::C, false) {
            Ok(m) => m,
            Err(_) => return Vec::new(),
        };

        // Hybrid Mode C -> Mode B -> Mode A (UniDic SUW) extraction:
        // Keeps genuine JMdict compounds & proper names whole (美少女, 取り憑く, お祓い, 牧瀬紅莉栖)
        // while breaking unrecognized NEologd/compound blobs into clean UniDic sub-words!
        let mut raw_tokens: Vec<MorphToken> = Vec::with_capacity(mlist.len() + 4);
        for i in 0..mlist.len() {
            let m = mlist.get(i);
            let surf = m.surface().to_string();
            let dic_form = m.dictionary_form().to_string();
            let norm_form = m.normalized_form().to_string();
            let read_form = m.reading_form().to_string();
            let pos_vec: Vec<String> = m.part_of_speech().to_vec();

            if should_split_sudachi_compound(
                &surf,
                &dic_form,
                &norm_form,
                &pos_vec,
                dict,
                names,
                series_names,
            ) {
                let mut b_list = MorphemeList::empty(Arc::clone(&self.dict));
                if m.split_into(Mode::B, &mut b_list).is_ok() {
                    if b_list.len() > 1 {
                        for bi in 0..b_list.len() {
                            let bm = b_list.get(bi);
                            let bs = bm.surface().to_string();
                            let bd = bm.dictionary_form().to_string();
                            let bn = bm.normalized_form().to_string();
                            let br = bm.reading_form().to_string();
                            let bp: Vec<String> = bm.part_of_speech().to_vec();
                            if should_split_sudachi_compound(
                                &bs,
                                &bd,
                                &bn,
                                &bp,
                                dict,
                                names,
                                series_names,
                            ) {
                                let mut a_list = MorphemeList::empty(Arc::clone(&self.dict));
                                if bm.split_into(Mode::A, &mut a_list).is_ok() {
                                    if a_list.len() > 1 {
                                        for ai in 0..a_list.len() {
                                            let am = a_list.get(ai);
                                            push_sudachi_morpheme(
                                                &mut raw_tokens,
                                                am.surface().to_string(),
                                                am.dictionary_form(),
                                                am.normalized_form(),
                                                am.reading_form(),
                                                am.part_of_speech(),
                                                dict,
                                                series_names,
                                            );
                                        }
                                        continue;
                                    }
                                }
                            }
                            push_sudachi_morpheme(
                                &mut raw_tokens,
                                bs,
                                &bd,
                                &bn,
                                &br,
                                &bp,
                                dict,
                                series_names,
                            );
                        }
                        continue;
                    }
                }
                let mut a_list = MorphemeList::empty(Arc::clone(&self.dict));
                if m.split_into(Mode::A, &mut a_list).is_ok() {
                    if a_list.len() > 1 {
                        for ai in 0..a_list.len() {
                            let am = a_list.get(ai);
                            push_sudachi_morpheme(
                                &mut raw_tokens,
                                am.surface().to_string(),
                                am.dictionary_form(),
                                am.normalized_form(),
                                am.reading_form(),
                                am.part_of_speech(),
                                dict,
                                series_names,
                            );
                        }
                        continue;
                    }
                }
            }

            push_sudachi_morpheme(
                &mut raw_tokens,
                surf,
                &dic_form,
                &norm_form,
                &read_form,
                &pos_vec,
                dict,
                series_names,
            );
        }

        // Guard katakana loanword boundaries before quotative `って` (e.g. `バーって？` -> `バー + って`,
        // preventing Sudachi from absorbing `っ` into spurious onomatopoeia `バーっ[ばあ] + て`).
        let raw_tokens = repair_katakana_quotative_boundary(raw_tokens, dict);

        // Clean SudachiDict Full + Yomitan Unified Pipeline (ZERO legacy IPADIC post-passes!):
        // 1. Strictly reading-verified Prefix + Noun join (`お+祓い -> お祓い`, `不+自然 -> 不自然`)
        //    and standalone unmerged `今` (`接頭詞`, `こん`) -> temporal noun `今` (`いま`)
        let t_pref: Vec<MorphToken> = {
            let mut out = Vec::with_capacity(raw_tokens.len());
            let mut i = 0;
            while i < raw_tokens.len() {
                let mut cur = raw_tokens[i].clone();
                // 1a. Strictly JMdict-verified lexicalized honorific & kinship nouns:
                //     - 3-token: `お+じい+さん -> おじいさん`, `お+ばあ+さん -> おばあさん`, `お+兄+さん -> お兄さん`, `お+姫+様 -> お姫様`
                //     - 2-token: `おじ+さん -> おじさん`, `おば+さん -> おばさん`, `奥+さん -> 奥さん`, `神+様 -> 神様`, `赤+ちゃん -> 赤ちゃん`
                //     NEVER merges person names (`田中さん` / `デクくん`) since `固有名詞` is excluded and not a common JMdict entry!
                let is_honorific_sfx = |t: &MorphToken| -> bool {
                    (t.pos == "名詞" && t.sub_pos == "接尾" || t.pos == "接尾詞")
                        && matches!(t.surface.as_str(), "さん" | "ちゃん" | "さま" | "様" | "くん" | "君")
                };
                if cur.pos == "接頭詞"
                    && matches!(cur.surface.as_str(), "お" | "ご" | "御")
                    && i + 2 < raw_tokens.len()
                    && raw_tokens[i + 1].pos == "名詞"
                    && !matches!(raw_tokens[i + 1].sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
                    && is_honorific_sfx(&raw_tokens[i + 2])
                {
                    let mid = &raw_tokens[i + 1];
                    let sfx = &raw_tokens[i + 2];
                    let merged = format!("{}{}{}", cur.surface, mid.surface, sfx.surface);
                    let cand_read = format!("{}{}{}", cur.reading, mid.reading, sfx.reading);
                    let dict_ok = dict.and_then(|d| {
                        d.match_compound_with_reading(&merged, &cand_read, true)
                            .or_else(|| if d.is_common_word(&merged) { Some(cand_read.clone()) } else { None })
                    });
                    if let Some(canon_read) = dict_ok {
                        cur.surface = merged.clone();
                        cur.lemma = merged;
                        cur.reading = canon_read;
                        cur.pos = "名詞".to_string();
                        cur.sub_pos = "一般".to_string();
                        cur.ignore = false;
                        cur.content = !is_wordmap_stopword(&cur.lemma);
                        out.push(cur);
                        i += 3;
                        continue;
                    }
                }
                if cur.pos == "名詞"
                    && !matches!(cur.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞" | "接尾")
                    && i + 1 < raw_tokens.len()
                    && is_honorific_sfx(&raw_tokens[i + 1])
                {
                    let sfx = &raw_tokens[i + 1];
                    let merged = format!("{}{}", cur.surface, sfx.surface);
                    let cand_read = format!("{}{}", cur.reading, sfx.reading);
                    let dict_ok = dict.and_then(|d| {
                        d.match_compound_with_reading(&merged, &cand_read, true)
                            .or_else(|| if d.is_common_word(&merged) { Some(cand_read.clone()) } else { None })
                    });
                    if let Some(canon_read) = dict_ok {
                        cur.surface = merged.clone();
                        cur.lemma = merged;
                        cur.reading = canon_read;
                        cur.pos = "名詞".to_string();
                        cur.sub_pos = "一般".to_string();
                        cur.ignore = false;
                        cur.content = !is_wordmap_stopword(&cur.lemma);
                        out.push(cur);
                        i += 2;
                        continue;
                    }
                }
                if cur.pos == "接頭詞" && i + 1 < raw_tokens.len() {
                    let next = &raw_tokens[i + 1];
                    let strip_elong = |s: &str| -> String {
                        s.chars()
                            .filter(|&c| !matches!(c, 'ー' | '〜' | '～' | 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ'))
                            .collect()
                    };
                    // General dictionary-driven 3-token honorific + suffix merge (covers prolonged/casual
                    // `おかあさーん` -> `お母さん`, `おにいちゃーん` -> `お兄ちゃん`, `おつかれさーま` -> `お疲れ様`, etc.
                    // purely via JMdict with ZERO hardcoded word lists!)
                    if matches!(cur.surface.as_str(), "お" | "ご") && i + 2 < raw_tokens.len() {
                        let next2 = &raw_tokens[i + 2];
                        let n2_is_suffix = next2.sub_pos == "接尾"
                            || matches!(strip_elong(&next2.surface).as_str(), "さん" | "ちゃん" | "さま" | "様" | "くん" | "君");
                        if n2_is_suffix {
                            let raw_merged = format!("{}{}{}", cur.surface, next.surface, next2.surface);
                            let norm_merged = strip_elong(&raw_merged);
                            if let Some(e) = dict.and_then(|d| {
                                d.lookup_exact_best(&norm_merged, &norm_merged, None)
                                    .filter(|e| e.is_common || e.reading == norm_merged)
                            }) {
                                out.push(MorphToken {
                                    surface: raw_merged,
                                    lemma: e.word.clone(),
                                    pos: "名詞".into(),
                                    sub_pos: "一般".into(),
                                    reading: if e.reading.is_empty() { norm_merged } else { e.reading },
                                    ignore: false,
                                    content: !is_wordmap_stopword(&e.word),
                                    annotation: false,
                                });
                                i += 3;
                                continue;
                            }
                        }
                    }
                    // General dictionary-driven 2-token `お/ご + X` merge for BOTH kanji and pure-hiragana
                    // common JMdict words (e.g., `お願い`, `おいで`, `おかえり`, `おやすみ`, `おはよう`, `ごめん`, etc.!)
                    if matches!(cur.surface.as_str(), "お" | "ご")
                        && !matches!(next.pos.as_str(), "記号" | "助詞" | "助動詞")
                        && !matches!(next.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
                    {
                        let raw_merged = format!("{}{}", cur.surface, next.surface);
                        let norm_merged = strip_elong(&raw_merged);
                        let cand_read = strip_elong(&format!("{}{}", cur.reading, next.reading));
                        if let Some(canon_read) = dict.and_then(|d| d.match_compound_with_reading(&norm_merged, &cand_read, true)) {
                            let canon_lem = dict
                                .and_then(|d| d.lookup_exact_best(&norm_merged, &canon_read, None))
                                .filter(|e| e.is_common)
                                .map(|e| e.word)
                                .unwrap_or_else(|| norm_merged.clone());
                            out.push(MorphToken {
                                surface: raw_merged,
                                lemma: canon_lem.clone(),
                                pos: "名詞".into(),
                                sub_pos: "一般".into(),
                                reading: canon_read,
                                ignore: false,
                                content: !is_wordmap_stopword(&canon_lem),
                                annotation: false,
                            });
                            i += 2;
                            continue;
                        }
                    }
                    if next.pos == "名詞"
                        && !matches!(next.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
                        && has_kanji_or_kata(&next.surface)
                    {
                        let merged = format!("{}{}", cur.surface, next.surface);
                        let cand_read = format!("{}{}", cur.reading, next.reading);
                        if let Some(canon_read) = dict.and_then(|d| d.match_compound_with_reading(&merged, &cand_read, true)) {
                            cur.surface = merged.clone();
                            cur.lemma = merged;
                            cur.reading = canon_read;
                            cur.pos = "名詞".to_string();
                            cur.sub_pos = "一般".to_string();
                            cur.ignore = false;
                            cur.content = !is_wordmap_stopword(&cur.lemma);
                            out.push(cur);
                            i += 2;
                            continue;
                        }
                    }
                }
                if cur.pos == "接頭詞" && cur.surface == "今" {
                    cur.lemma = "今".to_string();
                    cur.pos = "名詞".to_string();
                    cur.sub_pos = "副詞可能".to_string();
                    cur.reading = "いま".to_string();
                    cur.ignore = false;
                    cur.content = !is_wordmap_stopword("今");
                }
                // Repair Sudachi mis-splitting `何 + と + かなった[叶う]` inside `何とかなった`/`何とかなる`
                // (Sudachi steals `か` from `何とか` onto `なる`, turning it into `叶う`!)
                if cur.surface == "何"
                    && i + 2 < raw_tokens.len()
                    && raw_tokens[i + 1].surface == "と"
                    && matches!(raw_tokens[i + 2].lemma.as_str(), "叶う" | "かなう" | "適う")
                    && raw_tokens[i + 2].surface.starts_with("かな")
                {
                    let tail_surf = raw_tokens[i + 2].surface.strip_prefix('か').unwrap_or(&raw_tokens[i + 2].surface).to_string();
                    out.push(MorphToken {
                        surface: "何とか".into(),
                        lemma: "何とか".into(),
                        pos: "副詞".into(),
                        sub_pos: "一般".into(),
                        reading: "なんとか".into(),
                        ignore: false,
                        content: false,
                        annotation: false,
                    });
                    out.push(MorphToken {
                        surface: tail_surf.clone(),
                        lemma: "なる".into(),
                        pos: "動詞".into(),
                        sub_pos: "自立".into(),
                        reading: tail_surf,
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    i += 3;
                    continue;
                }
                // Repair Sudachi mis-merging `こと + し` (`事 + する`) into `ことし` (`今年` = "this year"!)
                // right before verb auxiliaries (`ことしない`, `ことして`, `ことした`, `ことします`, `ことしよう`)!
                if cur.surface == "ことし"
                    && i + 1 < raw_tokens.len()
                    && {
                        let ns = raw_tokens[i + 1].surface.as_str();
                        ns.starts_with("な")
                            || ns.starts_with("て")
                            || ns.starts_with("た")
                            || ns.starts_with("ま")
                            || ns.starts_with("よ")
                            || ns == "ろ"
                            || ns == "ず"
                            || ns == "ぬ"
                            || ns == "ん"
                    }
                {
                    out.push(MorphToken {
                        surface: "こと".into(),
                        lemma: "こと".into(),
                        pos: "名詞".into(),
                        sub_pos: "非自立".into(),
                        reading: "こと".into(),
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    out.push(MorphToken {
                        surface: "し".into(),
                        lemma: "する".into(),
                        pos: "動詞".into(),
                        sub_pos: "自立".into(),
                        reading: "し".into(),
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    i += 1;
                    continue;
                }
                // Fixed adverb `どう + し + て` -> `どうして` ("why", 796+ corpus lines; NEVER merges `どうした`!)
                if cur.surface == "どう"
                    && i + 2 < raw_tokens.len()
                    && raw_tokens[i + 1].surface == "し"
                    && raw_tokens[i + 1].pos == "動詞"
                    && raw_tokens[i + 2].surface == "て"
                    && raw_tokens[i + 2].pos == "助詞"
                {
                    out.push(MorphToken {
                        surface: "どうして".into(),
                        lemma: "どうして".into(),
                        pos: "副詞".into(),
                        sub_pos: "一般".into(),
                        reading: "どうして".into(),
                        ignore: false,
                        content: false,
                        annotation: false,
                    });
                    i += 3;
                    continue;
                }
                // Fixed demonstrative degree adverbs `そんな/こんな/あんな/どんな + に` -> `そんなに` etc.
                if matches!(cur.surface.as_str(), "そんな" | "こんな" | "あんな" | "どんな")
                    && i + 1 < raw_tokens.len()
                    && raw_tokens[i + 1].surface == "に"
                {
                    let span = format!("{}に", cur.surface);
                    out.push(MorphToken {
                        surface: span.clone(),
                        lemma: span.clone(),
                        pos: "副詞".into(),
                        sub_pos: "一般".into(),
                        reading: span,
                        ignore: false,
                        content: false,
                        annotation: false,
                    });
                    i += 2;
                    continue;
                }
                // Pure-grammar repair: a 1-kana case particle (`に`) cannot precede an interjection (`おう`)
                // when the combined span is a common JMdict verb (`におう` -> `匂う`).
                if cur.pos == "助詞"
                    && cur.surface.chars().count() == 1
                    && is_pure_hiragana(&cur.surface)
                    && i + 1 < raw_tokens.len()
                    && matches!(raw_tokens[i + 1].pos.as_str(), "感動詞" | "フィラー")
                    && is_pure_hiragana(&raw_tokens[i + 1].surface)
                {
                    let span = format!("{}{}", cur.surface, raw_tokens[i + 1].surface);
                    if let Some(d) = dict {
                        if let Some((y_lemma, _)) = crate::deinflect::resolve_token_with_yomitan(&span, &span, "動詞", "", d) {
                            if d.is_common_word(&y_lemma) {
                                out.push(MorphToken {
                                    surface: span.clone(),
                                    lemma: y_lemma,
                                    pos: "動詞".into(),
                                    sub_pos: "自立".into(),
                                    reading: span,
                                    ignore: false,
                                    content: true,
                                    annotation: false,
                                });
                                i += 2;
                                continue;
                            }
                        }
                    }
                }
                // JMdict-verified lexical function phrases that Sudachi splits into particles:
                // e.g. `何+と+か -> 何とか`, `何+だ+か -> 何だか`, `どこ+か -> どこか`, `誰+か -> 誰か`,
                // `それ+とも -> それとも`, `か+も+しれ+ない -> かもしれない`.
                // Strictly requires grammar/function tokens only (NEVER merges across content nouns/verbs like `何と言う` or `本とか`)!
                if let Some(d) = dict {
                    let head_is_func = matches!(cur.pos.as_str(), "代名詞" | "副詞" | "接続詞" | "助詞" | "接頭詞" | "連体詞")
                        || (cur.pos == "名詞" && matches!(cur.sub_pos.as_str(), "代名詞" | "非自立" | "副詞可能"));
                    if head_is_func && !cur.annotation && !is_punct_or_symbol_str(&cur.surface) {
                        let max_k = 4.min(raw_tokens.len() - i);
                        let mut merged_phrase: Option<(usize, MorphToken)> = None;
                        for k in (2..=max_k).rev() {
                            let slice = &raw_tokens[i..i + k];
                            let all_func = slice[1..].iter().all(|t| {
                                !t.annotation
                                    && !is_punct_or_symbol_str(&t.surface)
                                    && (matches!(t.pos.as_str(), "助詞" | "助動詞" | "副詞" | "接続詞" | "代名詞")
                                        || (matches!(t.pos.as_str(), "動詞" | "形容詞") && t.sub_pos == "非自立")
                                        || (t.pos == "名詞" && matches!(t.sub_pos.as_str(), "非自立" | "接尾")))
                            });
                            if !all_func {
                                continue;
                            }
                            let span: String = slice.iter().map(|t| t.surface.as_str()).collect();
                            // NEVER steal a trailing `か` belonging to `かも` / `かもしれない`!
                            // Fixes `確かにそうかもしれない` (`そうか` + `も` + `しれない` -> `そう` + `かもしれない`)
                            // and `そうかも` / `誰かもしれない` without breaking standalone `そうか` or `誰かも来た`!
                            let ends_in_ka = slice.last().map_or(false, |t| t.surface == "か");
                            let next_is_mo = raw_tokens.get(i + k).map_or(false, |t| t.surface == "も");
                            let next_after_mo_is_shire = next_is_mo
                                && raw_tokens.get(i + k + 1).map_or(false, |t| {
                                    let s = t.surface.as_str();
                                    s.starts_with("しれ")
                                        || s.starts_with("知れ")
                                        || s.starts_with("しん")
                                        || s.starts_with("しら")
                                        || s.starts_with("知ら")
                                });
                            if ends_in_ka
                                && (next_after_mo_is_shire
                                    || (next_is_mo
                                        && matches!(span.as_str(), "そうか" | "どうか" | "こうか" | "ああか"))
                                    || (span == "どうか"
                                        && raw_tokens.get(i + k).map_or(false, |t| matches!(t.surface.as_str(), "な" | "なあ" | "なぁ" | "ね"))))
                            {
                                continue;
                            }
                            // NEVER over-merge `そう + です/だ` (steals `そう` from `いるそうです`, `おいしそうです`!),
                            // NEVER over-merge `よう + に` into kanji `様に` (it is grammatical `ようになる`/`ようにする`!),
                            // NEVER over-merge `と + いい` before a noun (`浜田といい勝負` steals `いい` from `いい勝負`!),
                            // and NEVER over-merge `それ + に` before a verb/noun (`それに比例する` = "to that", not "moreover"!).
                            if matches!(span.as_str(), "そうです" | "そうだ" | "そうでした" | "ように") {
                                continue;
                            }
                            if span == "といい"
                                && raw_tokens.get(i + k).map_or(false, |t| t.pos == "名詞")
                            {
                                continue;
                            }
                            if span == "それに"
                                && i > 0
                                && !matches!(raw_tokens[i - 1].pos.as_str(), "記号" | "補助記号")
                            {
                                continue;
                            }
                            if let Some((lemma, reading, pos)) = d.match_lexical_function_phrase(&span) {
                                let ign = matches!(pos, "接続詞" | "代名詞");
                                merged_phrase = Some((
                                    k,
                                    MorphToken {
                                        surface: span,
                                        lemma,
                                        pos: pos.to_string(),
                                        sub_pos: "一般".into(),
                                        reading,
                                        ignore: ign,
                                        content: false,
                                        annotation: false,
                                    },
                                ));
                                break;
                            }
                        }
                        if let Some((k, mtok)) = merged_phrase {
                            out.push(mtok);
                            i += k;
                            continue;
                        }
                    }
                }
                // Fixed lexical `〜に` conjunctions/adverbs (`ちなみ+に -> ちなみに`, `とっく+に -> とっくに`,
                // `めった+に -> めったに`) — strictly rejects standalone & non-independent nouns like `学校+に` or `こと+に` (`ことになる`)!
                if i + 1 < raw_tokens.len()
                    && raw_tokens[i + 1].surface == "に"
                    && raw_tokens[i + 1].pos == "助詞"
                    && !matches!(cur.sub_pos.as_str(), "数" | "非自立" | "代名詞")
                    && !matches!(cur.pos.as_str(), "助詞" | "動詞" | "形容詞" | "助動詞" | "代名詞")
                {
                    if let Some(d) = dict {
                        let head_safe = !d.is_common_word(&cur.surface)
                            && !is_wordmap_stopword(&cur.surface)
                            && !is_basic_grammar_lemma(&cur.lemma, &cur.pos);
                        if head_safe {
                            let span = format!("{}に", cur.surface);
                            if let Some((lemma, pos)) = d.match_fixed_ni_adverb(&span) {
                                let read = format!("{}に", cur.reading);
                                out.push(MorphToken {
                                    surface: span,
                                    lemma,
                                    pos,
                                    sub_pos: "一般".into(),
                                    reading: read,
                                    ignore: false,
                                    content: true,
                                    annotation: false,
                                });
                                i += 2;
                                continue;
                            }
                        }
                    }
                }
                // 2-kanji compound repair when Sudachi splits a single-kanji noun + single-kanji suffix
                // (e.g. `常 + 考 -> 常考 (じょうこう)`, `魔 + 族 -> 魔族`, `剣 + 士 -> 剣士`)
                // and the exact 2-kanji pair exists as a real entry in JMdict!
                if i + 1 < raw_tokens.len()
                    && cur.pos == "名詞"
                    && !matches!(cur.sub_pos.as_str(), "数" | "固有名詞")
                    && !cur.annotation
                    && cur.surface.chars().count() == 1
                    && has_kanji_only(&cur.surface)
                {
                    let next = &raw_tokens[i + 1];
                    if !next.annotation
                        && matches!(next.sub_pos.as_str(), "接尾" | "非自立")
                        && next.surface.chars().count() == 1
                        && has_kanji_only(&next.surface)
                    {
                        if let Some(d) = dict {
                            let span = format!("{}{}", cur.surface, next.surface);
                            if d.has_exact_word(&span) {
                                let read = d
                                    .quick_gloss(&span)
                                    .map(|(r, _)| r)
                                    .filter(|r| !r.is_empty())
                                    .unwrap_or_else(|| format!("{}{}", cur.reading, next.reading));
                                out.push(MorphToken {
                                    surface: span.clone(),
                                    lemma: span,
                                    pos: "名詞".into(),
                                    sub_pos: "一般".into(),
                                    reading: read,
                                    ignore: false,
                                    content: true,
                                    annotation: false,
                                });
                                i += 2;
                                continue;
                            }
                        }
                    }
                }
                // Pure-hiragana JMdict compound repair when Sudachi over-splits a rare/broken hiragana-written noun
                // (e.g. `いぶく [動詞, rare] + ろ [名詞, 1-char]` -> `いぶくろ [胃袋]`).
                // STRICT INVARIANT: NEVER merge adverbs/pronouns/adnominals (`どう`, `こう`, `そう`) or steal a
                // following verb/adjective (`し` from `する`, `き` from `くる`), and NEVER merge when either side
                // is already a common word — prevents catastrophic `どう+し -> 動詞` and `こう+し -> 格子` corruptions!
                if i + 1 < raw_tokens.len()
                    && !cur.annotation
                    && !raw_tokens[i + 1].annotation
                    && is_pure_hiragana(&cur.surface)
                    && is_pure_hiragana(&raw_tokens[i + 1].surface)
                    && !matches!(
                        cur.pos.as_str(),
                        "助詞" | "助動詞" | "接続詞" | "感動詞" | "記号" | "補助記号" | "副詞" | "代名詞" | "連体詞"
                    )
                    && !matches!(
                        raw_tokens[i + 1].pos.as_str(),
                        "助詞" | "助動詞" | "接続詞" | "感動詞" | "記号" | "補助記号" | "動詞" | "形容詞" | "副詞" | "代名詞" | "連体詞"
                    )
                {
                    let next = &raw_tokens[i + 1];
                    let span = format!("{}{}", cur.surface, next.surface);
                    let span_len = span.chars().count();
                    if (3..=6).contains(&span_len) {
                        if let Some(d) = dict {
                            let both_uncommon = !d.is_common_word(&cur.lemma)
                                && !d.is_common_word(&next.lemma)
                                && !is_basic_grammar_lemma(&cur.lemma, &cur.pos)
                                && !is_basic_grammar_lemma(&next.lemma, &next.pos);
                            let frag_split = both_uncommon
                                && (cur.surface.chars().count() == 1 || next.surface.chars().count() == 1);
                            if frag_split && d.has_standalone_noun(&span) {
                                let canon_lemma = d
                                    .lookup(&span, &span, &span, "名詞", None)
                                    .into_iter()
                                    .find(|e| e.reading == span)
                                    .map(|e| e.word)
                                    .unwrap_or_else(|| span.clone());
                                out.push(MorphToken {
                                    surface: span.clone(),
                                    lemma: canon_lemma,
                                    pos: "名詞".into(),
                                    sub_pos: "一般".into(),
                                    reading: span,
                                    ignore: false,
                                    content: true,
                                    annotation: false,
                                });
                                i += 2;
                                continue;
                            }
                        }
                    }
                }
                // Lexicalized `Noun + i-Adj` compounds (`もったい+ない -> もったいない`, `申し訳+ない -> 申し訳ない`,
                // `気持ち+悪い -> 気持ち悪い`) strictly verified as common JMdict `adj-i` with reading compatibility!
                if i + 1 < raw_tokens.len()
                    && cur.pos == "名詞"
                    && !cur.ignore
                    && raw_tokens[i + 1].pos == "形容詞"
                {
                    if let Some(d) = dict {
                        let next = &raw_tokens[i + 1];
                        let merged_lemma = format!("{}{}", cur.surface, next.lemma);
                        let merged_surf = format!("{}{}", cur.surface, next.surface);
                        let cand_read = format!("{}{}", cur.reading, next.reading);
                        if d.has_adj_i(&merged_lemma) && d.is_common_word(&merged_lemma) {
                            let lemma_read = if next.surface == next.lemma {
                                cand_read.clone()
                            } else {
                                format!("{}{}", cur.reading, d.quick_gloss(&next.lemma).map(|(r, _)| r).unwrap_or_else(|| next.reading.clone()))
                            };
                            if d.match_compound_with_reading(&merged_lemma, &lemma_read, true).is_some() {
                                out.push(MorphToken {
                                    surface: merged_surf,
                                    lemma: merged_lemma,
                                    pos: "形容詞".into(),
                                    sub_pos: "自立".into(),
                                    reading: cand_read,
                                    ignore: false,
                                    content: true,
                                    annotation: false,
                                });
                                i += 2;
                                continue;
                            }
                        }
                    }
                }
                out.push(cur);
                i += 1;
            }
            out
        };
        // 2. Merge AniList series cast & JMnedict proper names so character names stay clickable & ignored
        let t_names = merge_proper_names(t_pref, dict, names, series_names);
        // 3. Attach bound verb/adjective conjugations & spoken contractions (帰っ+ちゃう -> 帰っちゃう, 待ってた, 食べさせられなかった)
        let t_conj = merge_verb_adj_conjugations(t_names, dict);
        // 3b. Rejoin lexicalized JMdict nominal compounds split by Sudachi Mode C (e.g. 出来+損ない -> 出来損ない)
        let t_rejoin = rejoin_lexical_compounds(t_conj, dict);
        // 4. Anime clipped emphatic i-adjectives ending in `っ`/`ッ` (すごっ！, まずっ！, 寒っ！)
        let t_tsu = repair_clipped_emphatic_adj_tsu(t_rejoin, dict);
        // 5. Unify `かもしれない` / standalone grammar `かも` so it never mis-tags as 鴨 ("duck")
        let mut t4 = merge_kamo_expressions(t_tsu);
        // Mark suffixal `-すぎる` (e.g. バイヤー+すぎる, すご+すぎる) immediately following a Noun/Adj/Verb as auxiliary suffix!
        for idx in 1..t4.len() {
            let is_sugiru = t4[idx].pos == "動詞"
                && matches!(t4[idx].lemma.as_str(), "すぎる" | "過ぎる")
                && t4[idx].surface.starts_with("すぎ");
            if is_sugiru {
                let prev_pos = t4[idx - 1].pos.as_str();
                if matches!(prev_pos, "名詞" | "形容詞" | "動詞") && !is_punct_or_symbol_str(&t4[idx - 1].surface) {
                    t4[idx].sub_pos = "接尾".into();
                    t4[idx].ignore = true;
                    t4[idx].content = false;
                }
            }
        }
        // Pure-hiragana sanity layer (e.g. standalone `ほれ` -> interjection, NOT `惚れる`!)
        apply_pure_hiragana_sanity_guard(&mut t4, dict);
        // General Japanese morphosyntax: bare Ichidan bound stem (`読め-` of `読める`) cannot precede
        // quotative/clause-final particles (`って`, `と`, `よ`, `ぞ`, `ぜ`, `！`) — it is the
        // surface-identical Godan imperative (`読む` 命令形)! Also normalizes classical `-ずる` -> `-じる`.
        let mut t4 = repair_godan_imperative_vs_ichidan_stem(t4, dict);
        // Preserve fixed greetings `はじめまして` (`初めまして`) and colloquial `すいません`/`すんません` (`すみません`),
        // preventing Yomitan from mis-parsing `すいません` as `吸う` ("inhale") or `はじめまして` as `始める`!
        for tok in &mut t4 {
            if tok.surface == "はじめまして" {
                tok.lemma = "初めまして".into();
                tok.pos = "感動詞".into();
                tok.sub_pos = "一般".into();
                tok.ignore = true;
                tok.content = false;
            } else if matches!(
                tok.surface.as_str(),
                "すいません" | "すんません" | "すみません" | "スイマセン" | "スミマセン"
            ) {
                tok.lemma = "すみません".into();
                tok.pos = "感動詞".into();
                tok.sub_pos = "一般".into();
                tok.ignore = false;
                tok.content = false;
            }
        }
        if let Some(d) = dict {
            // Preserve lexicalized nominalized masu-stem nouns when tagged as 動詞,連用形
            // in unambiguously nominal syntax (e.g. 光栄の至りです -> 至り[名詞], 怒りを感じる -> 怒り[名詞],
            // 物語の始まり -> 始まり[名詞], 答えだ -> 答え[名詞]), while keeping continuative verbs
            // (結論に至り、...) and purpose constructions (買いに行く) untouched!
            for idx in 0..t4.len() {
                if t4[idx].pos == "動詞"
                    && t4[idx].sub_pos == "自立"
                    && !t4[idx].ignore
                    && t4[idx].surface != t4[idx].lemma
                    && t4[idx].surface.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々')
                    && d.has_standalone_noun(&t4[idx].surface)
                {
                    let prev_is_genitive = idx > 0
                        && t4[idx - 1].pos == "助詞"
                        && t4[idx - 1].surface == "の";
                    let next_is_nominal_marker = t4.get(idx + 1).map_or(false, |n| {
                        (n.pos == "助動詞" && matches!(n.lemma.as_str(), "です" | "だ"))
                            || (n.pos == "助詞"
                                && matches!(n.surface.as_str(), "が" | "を" | "は" | "の" | "も"))
                    });
                    if prev_is_genitive || next_is_nominal_marker {
                        t4[idx].lemma = t4[idx].surface.clone();
                        t4[idx].pos = "名詞".into();
                        t4[idx].sub_pos = "一般".into();
                    }
                }
            }
            // UNIFIED YOMITAN LEMMA RESOLVER:
            // Every inflected verb/adjective token is resolved through the EXACT SAME upstream Yomitan
            // deinflector (`yomitan_rules.rs` + `deinflect.rs`) that powers `/api/dict` so Parser & Dictionary
            // ALWAYS agree (e.g. `うるせぇ -> うるさい`, `読め(って) -> 読む`, `感じた -> 感じる`, `わかんねえ -> 分かる`)!
            let surfaces_after: Vec<String> = (0..t4.len())
                .map(|idx| t4.get(idx + 1).map(|n| n.surface.clone()).unwrap_or_default())
                .collect();
            let prev_is_adj_ku: Vec<bool> = (0..t4.len())
                .map(|idx| {
                    idx > 0
                        && t4[idx - 1].pos == "形容詞"
                        && t4[idx - 1].surface.ends_with('く')
                })
                .collect();
            for (idx, tok) in t4.iter_mut().enumerate() {
                // Morphosyntactic invariant: `Adj-く + なれ…` (`強くなれねえ`, `早くなれる`, `大きくなれない`)
                // is ALWAYS potential `なる` ("become"), NEVER `慣れる` ("get used to" — `*強く慣れる` is ungrammatical!).
                if prev_is_adj_ku[idx]
                    && tok.pos == "動詞"
                    && tok.surface.starts_with("なれ")
                    && matches!(tok.lemma.as_str(), "なる" | "成る" | "なれる" | "慣れる")
                {
                    tok.lemma = "なる".into();
                    tok.ignore = true;
                    tok.content = false;
                    continue;
                }
                let missing_pos_lemma = (tok.pos == "動詞" && !d.has_verb(&tok.lemma))
                    || (tok.pos == "形容詞" && !d.has_adj_i(&tok.lemma));
                if (!tok.ignore || tok.surface.contains("ほっと"))
                    && matches!(tok.pos.as_str(), "動詞" | "形容詞")
                    && (tok.surface != tok.lemma || missing_pos_lemma)
                {
                    if let Some((y_lemma, pos_ov)) = crate::deinflect::resolve_token_with_yomitan(
                        &tok.surface,
                        &tok.reading,
                        &tok.pos,
                        &surfaces_after[idx],
                        d,
                    ) {
                        // Adopt Yomitan's canonical lemma when Sudachi's lemma is missing from JMdict for its POS,
                        // is a hiragana form of Yomitan's kanji lemma (e.g. `わかる` -> `分かる`),
                        // is a pure-kana surface where Sudachi guessed a rare homophone kanji (`みましょう` -> `看る` instead of `見る`),
                        // is a direct common `adj-i` override (`つまんなかった` -> `つまんない` over `詰まる`),
                        // or is a mis-lemmatized colloquial/imperative/zuru form (`ほる` -> `放っとく`, `感ずる` -> `感じる`)!
                        let surface_has_kanji = tok
                            .surface
                            .chars()
                            .any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々');
                        // NEVER let context-blind 1-step Yomitan overwrite a valid common Sudachi basic verb
                        // on a pure-kana surface (e.g. `強くなれねえ`: Sudachi knows `なる`, Yomitan guesses `慣れる`;
                        // `いける`: Sudachi knows `行く`/`いける`, Yomitan guesses `生ける`)!
                        let sudachi_is_rare_homophone = !surface_has_kanji
                            && tok.lemma != y_lemma
                            && !is_basic_grammar_lemma(&tok.lemma, &tok.pos)
                            && (!d.is_common_word(&tok.lemma)
                                || matches!(tok.lemma.as_str(), "看る" | "生ける"));
                        let protect_basic_verb = !surface_has_kanji
                            && pos_ov.is_none()
                            && (is_basic_grammar_lemma(&tok.lemma, &tok.pos) || tok.lemma == "成る")
                            && !d.are_same_entry_variants(&tok.lemma, &y_lemma);
                        let adopt = !protect_basic_verb
                            && (missing_pos_lemma
                                || pos_ov.is_some()
                                || d.are_same_entry_variants(&tok.lemma, &y_lemma)
                                || sudachi_is_rare_homophone
                                || tok.surface.contains("ほっと")
                                || tok.surface.ends_with('ぇ')
                                || tok.surface.ends_with('え'));
                        if adopt {
                            tok.lemma = y_lemma;
                            if let Some(new_pos) = pos_ov {
                                tok.pos = new_pos.into();
                            }
                            if is_basic_grammar_lemma(&tok.lemma, &tok.pos) {
                                tok.ignore = true;
                                tok.content = false;
                            } else {
                                tok.ignore = false;
                                tok.content = !is_wordmap_stopword(&tok.lemma);
                            }
                        }
                    }
                }
                if !tok.ignore {
                    let canon = d.canonicalize_lemma(&tok.lemma, &tok.pos);
                    if !canon.is_empty() && canon != tok.lemma {
                        tok.lemma = canon;
                        if is_basic_grammar_lemma(&tok.lemma, &tok.pos) {
                            tok.ignore = true;
                            tok.content = false;
                        } else if tok.content && is_wordmap_stopword(&tok.lemma) {
                            tok.content = false;
                        }
                    }
                }
            }
        }
        // 5. Normalize stylized subtitle spellings (elongated vowels `すげぇぇ`, `だめぇ`, colloquial `ちげぇ` -> `違う`, `やべぇぇ` -> `やばい`)
        //    and bridge mid-word ellipses (`たす…けて` -> `助ける`, `わか…ってる` -> `分かる`, `だいじょ…うぶ` -> `大丈夫`, `ありがと…う` -> `ありがとう`).
        t4 = normalize_stylized_spellings(t4, dict);
        t4 = self.bridge_midword_ellipses(t4, dict);

        // Final post-conjugation safety guard:
        // Colloquial negative copula `じゃ + ねえ/ねぇ` (`ガキじゃねえな`, `抜いてんじゃねえ`) is grammatical `じゃない` (ignore: true),
        // NEVER a standalone content adjective `無い`!
        for idx in 1..t4.len() {
            if matches!(t4[idx].surface.as_str(), "ねえ" | "ねぇ" | "ね" | "ねー")
                && t4[idx].lemma == "無い"
                && matches!(t4[idx - 1].surface.as_str(), "じゃ" | "ちゃ" | "んじゃ" | "んちゃ")
            {
                t4[idx].ignore = true;
                t4[idx].content = false;
            }
        }
        // Complete Japanese phonological rule for `何`:
        // `何` reads `なん` ONLY before dental/nasal grammar words (`だ/で/です/の/て/って/と/なら/だろ/じゃ/ら`)
        // or counters (`人/個/回/日/月/年/時/分/秒/歳/円/番/枚/本/冊/匹/台/階/度/倍/種類/つ...`).
        // Everywhere else (`何それ`, `何これ`, `何言って`, `何が`, `何を`, `何に`, `何も`, standalone `何？`), it MUST read `なに`!
        for idx in 0..t4.len() {
            if t4[idx].surface == "何" && t4[idx].reading == "なん" {
                let next_takes_nan = t4.get(idx + 1).map_or(false, |n| {
                    let s = n.surface.as_str();
                    let is_nan_gram = s.starts_with("だ")
                        || s.starts_with("で")
                        || s.starts_with("の")
                        || s.starts_with("て")
                        || s.starts_with("って")
                        || s.starts_with("と")
                        || s.starts_with("なら")
                        || s.starts_with("じゃ")
                        || s == "ら"
                        || (s == "か" && t4.get(idx + 2).map_or(false, |n2| {
                            matches!(n2.surface.as_str(), "月" | "日" | "回" | "人" | "年" | "個" | "度")
                        }));
                    let is_counter = (n.pos == "名詞" && matches!(n.sub_pos.as_str(), "接尾" | "数"))
                        || matches!(
                            s,
                            "人" | "個" | "回" | "日" | "月" | "年" | "時" | "分" | "秒" | "歳" | "才"
                                | "円" | "番" | "枚" | "本" | "冊" | "匹" | "頭" | "羽" | "台" | "着"
                                | "杯" | "足" | "階" | "度" | "倍" | "割" | "種類" | "名" | "軒" | "件"
                                | "話" | "章" | "巻" | "週" | "つ" | "百" | "千" | "万" | "億"
                        );
                    is_nan_gram || is_counter
                });
                if !next_takes_nan {
                    t4[idx].reading = "なに".into();
                }
            }
        }
        // Any token whose FINAL surface is non-Japanese, a laugh/filler, or a lone 1-kana char (like [ふ] in ふふふ へへへ ふ ははは)
        // MUST be auto-ignored so it never triggers false T1-T3 / purple highlights!
        for tok in &mut t4 {
            let tr = tok.surface.trim();
            if !has_japanese_char(tr) || is_single_kana(tr) || is_laugh_or_filler(tr) {
                tok.ignore = true;
                tok.content = false;
            }
        }
        // Hard-ignore parenthesized & bracketed non-dialogue annotations:
        // speaker names （バキ）（梢江(こずえ)）, sound effects （近づいてくる足音）(音楽)[拍手],
        // stage directions 《ナレーション》〔回想〕, and inline ruby furigana 漢(おとこ).
        mark_parenthetical_annotations(&mut t4);
        // Restore exact original surface characters (e.g. `おかぁさん`) when 1-to-1 same-vowel
        // small-kana normalization ran prior to Sudachi, keeping lemmas/readings/highlights intact.
        if had_small_vowel_norm {
            let orig_chars: Vec<char> = text.chars().collect();
            let total_tok_chars: usize = t4.iter().map(|t| t.surface.chars().count()).sum();
            if total_tok_chars == orig_chars.len() {
                let mut pos = 0usize;
                for tok in &mut t4 {
                    let n = tok.surface.chars().count();
                    let orig_slice: String = orig_chars[pos..pos + n].iter().collect();
                    if orig_slice != tok.surface {
                        tok.surface = orig_slice;
                    }
                    pos += n;
                }
            }
        }
        t4
    }

    /// Bridges mid-word ellipses/pauses that fracture a single Japanese word across `…` / `...`
    /// (e.g. `たす…けて` -> `助ける`, `わか…ってる` -> `分かる`, `だいじょ…うぶ` -> `大丈夫`, `ありがと…う` -> `ありがとう`),
    /// preserving the authentic original subtitle surface while mapping to the true dictionary lemma.
    fn bridge_midword_ellipses(&self, tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
        let Some(d) = dict else { return tokens };
        if tokens.len() < 3 {
            return tokens;
        }
        let is_ellipsis = |t: &MorphToken| -> bool {
            let s = t.surface.trim();
            !s.is_empty() && s.chars().all(|c| matches!(c, '…' | '‥' | '.' | '・' | 'ー')) && matches!(s.chars().next(), Some('…' | '‥' | '.'))
        };
        let is_jp_frag = |t: &MorphToken| -> bool {
            !t.annotation && has_japanese_char(&t.surface) && t.pos != "記号"
        };

        let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
        let mut i = 0;
        while i < tokens.len() {
            // Check if a pause/ellipsis appears 1 or 2 tokens ahead (supporting 1-2 token fractured left stems like `だいじ + ょ + … + うぶ`)
            let mut bridged = false;
            for l_cnt in (1..=2usize).rev() {
                let dot_idx = i + l_cnt;
                if dot_idx + 1 >= tokens.len() || !is_ellipsis(&tokens[dot_idx]) {
                    continue;
                }
                let left_slice = &tokens[i..dot_idx];
                if !left_slice.iter().all(is_jp_frag) {
                    continue;
                }
                let left_surf: String = left_slice.iter().map(|t| t.surface.as_str()).collect();
                let left_chars: Vec<char> = left_surf.chars().collect();
                if left_chars.is_empty() || left_chars.len() > 5 {
                    continue;
                }
                // Don't cross explicit clause-ending particles or interjections (`おお…メシ` must NEVER merge into `大飯`!)
                if l_cnt == 1
                    && (matches!(left_slice[0].pos.as_str(), "感動詞" | "フィラー")
                        || (left_slice[0].pos == "助詞" && matches!(left_surf.as_str(), "は" | "が" | "を" | "に" | "で" | "と" | "も" | "の" | "か" | "よ" | "ね" | "な" | "ぞ" | "ぜ")))
                {
                    continue;
                }
                // Try absorbing 2 then 1 tokens on the right (e.g. `け + て` or `って + る` or `うぶ`)
                for r_cnt in (1..=2usize).rev() {
                    let end_idx = dot_idx + 1 + r_cnt;
                    if end_idx > tokens.len() {
                        continue;
                    }
                    let right_slice = &tokens[dot_idx + 1..end_idx];
                    if !right_slice.iter().all(is_jp_frag) {
                        continue;
                    }
                    let right_surf: String = right_slice.iter().map(|t| t.surface.as_str()).collect();
                    let right_chars: Vec<char> = right_surf.chars().collect();
                    if right_chars.is_empty() || right_chars.len() > 5 {
                        continue;
                    }
                    // NEVER bridge across a pure-hiragana <-> pure-katakana script switch (`おお…メシ` -> NEVER `大飯`!)
                    let left_pure_hira = is_pure_hiragana(&left_surf);
                    let right_pure_kata = right_surf.chars().all(|c| ('\u{30A0}'..='\u{30FF}').contains(&c) || c == 'ー');
                    let left_pure_kata = left_surf.chars().all(|c| ('\u{30A0}'..='\u{30FF}').contains(&c) || c == 'ー');
                    let right_pure_hira = is_pure_hiragana(&right_surf);
                    if (left_pure_hira && right_pure_kata) || (left_pure_kata && right_pure_hira) {
                        continue;
                    }
                    // Skip stutter repeats (`ま…待って`, `ちょ…ちょっと`, `さ…さようなら`)
                    if right_surf.starts_with(&left_surf) {
                        continue;
                    }
                    let glued = format!("{}{}", left_surf, right_surf);
                    if glued.chars().count() < 3 || glued.chars().count() > 8 {
                        continue;
                    }
                    // Resolve `glued` as a single verified word or conjugated predicate!
                    // 1. Prefer Sudachi Mode C + conjugation merge first for conjugated forms so statistical verb
                    //    disambiguation picks `分かる` over archaic `分かつ` and `助ける` over interjection `助けて`!
                    let mut resolved: Option<(String, String, String)> = None; // (lemma, reading, pos)
                    let looks_conjugated = glued.ends_with('て') || glued.ends_with('で') || glued.ends_with('た') || glued.ends_with('だ') || glued.ends_with("てる") || glued.ends_with("でる") || glued.ends_with("ない");
                    if looks_conjugated {
                        if let Ok(ml) = self.tokenizer.tokenize(&glued, Mode::C, false) {
                            if ml.len() >= 1 && ml.len() <= 3 {
                                let mut sub_toks: Vec<MorphToken> = Vec::new();
                                for k in 0..ml.len() {
                                    let m = ml.get(k);
                                    push_sudachi_morpheme(
                                        &mut sub_toks,
                                        m.surface().to_string(),
                                        m.dictionary_form(),
                                        m.normalized_form(),
                                        m.reading_form(),
                                        m.part_of_speech(),
                                        Some(d),
                                        None,
                                    );
                                }
                                let merged_sub = merge_verb_adj_conjugations(sub_toks, Some(d));
                                if merged_sub.len() == 1 && !merged_sub[0].ignore {
                                    let m0 = &merged_sub[0];
                                    let canon = d
                                        .lookup_exact_best(&m0.lemma, &m0.reading, None)
                                        .map(|e| e.word)
                                        .unwrap_or_else(|| m0.lemma.clone());
                                    resolved = Some((canon, m0.reading.clone(), m0.pos.clone()));
                                }
                            }
                        }
                        if resolved.is_none() {
                            if let Some((yl, pos_ov)) = crate::deinflect::resolve_token_with_yomitan(&glued, &glued, "動詞", "", d) {
                                let rd = d.lookup_exact_best(&yl, "", None).map(|e| e.reading).unwrap_or_else(|| glued.clone());
                                resolved = Some((yl, rd, pos_ov.unwrap_or("動詞").to_string()));
                            } else if let Some((yl, pos_ov)) = crate::deinflect::resolve_token_with_yomitan(&glued, &glued, "形容詞", "", d) {
                                let rd = d.lookup_exact_best(&yl, "", None).map(|e| e.reading).unwrap_or_else(|| glued.clone());
                                resolved = Some((yl, rd, pos_ov.unwrap_or("形容詞").to_string()));
                            }
                        }
                    }
                    if resolved.is_none() {
                        if let Some(e) = d.lookup_exact_best(&glued, "", None) {
                            let pos = if e.senses.iter().any(|s| s.pos.iter().any(|p| p.starts_with('v'))) {
                                "動詞"
                            } else if e.senses.iter().any(|s| s.pos.iter().any(|p| p == "adj-i")) {
                                "形容詞"
                            } else if e.senses.iter().any(|s| s.pos.iter().any(|p| p == "int")) {
                                "感動詞"
                            } else {
                                "名詞"
                            };
                            let pref_lemma = if e.word.is_empty() {
                                e.reading.clone()
                            } else {
                                e.word.clone()
                            };
                            resolved = Some((pref_lemma, e.reading, pos.to_string()));
                        }
                    }
                    if resolved.is_none() && !looks_conjugated {
                        if let Some((yl, pos_ov)) = crate::deinflect::resolve_token_with_yomitan(&glued, &glued, "動詞", "", d) {
                            let rd = d.lookup_exact_best(&yl, "", None).map(|e| e.reading).unwrap_or_else(|| glued.clone());
                            resolved = Some((yl, rd, pos_ov.unwrap_or("動詞").to_string()));
                        } else if let Some((yl, pos_ov)) = crate::deinflect::resolve_token_with_yomitan(&glued, &glued, "形容詞", "", d) {
                            let rd = d.lookup_exact_best(&yl, "", None).map(|e| e.reading).unwrap_or_else(|| glued.clone());
                            resolved = Some((yl, rd, pos_ov.unwrap_or("形容詞").to_string()));
                        }
                    }

                    if let Some((lemma, reading, pos)) = resolved {
                        // Preserve the authentic original subtitle surface (including the ellipsis!)
                        let orig_surf: String = tokens[i..end_idx].iter().map(|t| t.surface.as_str()).collect();
                        out.push(MorphToken {
                            surface: orig_surf,
                            lemma: lemma.clone(),
                            reading,
                            pos,
                            sub_pos: "一般".into(),
                            ignore: false,
                            content: !is_wordmap_stopword(&lemma),
                            annotation: false,
                        });
                        i = end_idx;
                        bridged = true;
                        break;
                    }
                }
                if bridged {
                    break;
                }
            }
            if !bridged {
                out.push(tokens[i].clone());
                i += 1;
            }
        }
        out
    }
}

/// Absorbs trailing stylized/elongated kana tails (`ぁ/ぃ/ぅ/ぇ/ぉ/ー/〜`) onto the preceding word
/// and resolves characteristic anime/subtitle colloquial slurs (`ちげぇ` -> `違う`, `やべぇぇ` -> `やばい`,
/// `すげぇぇ` -> `凄い`, `てめぇ` -> `手前`, `だめぇ` -> `だめ`, `おらぁ` -> `おら`) without leaving orphan symbols.
fn normalize_stylized_spellings(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let is_elong_tail = |s: &str| -> bool {
        !s.is_empty() && s.chars().all(|c| matches!(c, 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ' | 'ー' | '〜' | '～'))
    };
    let canon_colloq = |surf: &str| -> Option<(&'static str, &'static str, &'static str)> {
        let base = surf.trim_end_matches(|c| matches!(c, 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ' | 'ー' | '〜' | '～'));
        let has_ee = surf.ends_with(|c| matches!(c, 'ぇ' | 'え' | 'ェ' | 'エ' | 'ー' | '〜' | '～'));
        if has_ee {
            match base {
                "ちげ" | "ちげえ" | "チゲ" => return Some(("違う", "ちがう", "動詞")),
                "やべ" | "やべえ" | "ヤベ" => return Some(("やばい", "やばい", "形容詞")),
                "すげ" | "すげえ" | "スゲ" => return Some(("凄い", "すごい", "形容詞")),
                "うっせ" | "うるせ" | "ウッセ" | "ウルセ" => return Some(("煩い", "うるさい", "形容詞")),
                "うぜ" | "ウゼ" => return Some(("うざい", "うざい", "形容詞")),
                "てめ" | "てめえ" | "テメ" => return Some(("手前", "てめえ", "代名詞")),
                "だせ" | "ダセ" => return Some(("ださい", "ださい", "形容詞")),
                "くせ" | "クセ" => return Some(("臭い", "くさい", "形容詞")),
                "いて" | "イテ" => return Some(("痛い", "いたい", "形容詞")),
                "たけ" => return Some(("高い", "たかい", "形容詞")),
                "つれ" => return Some(("辛い", "つらい", "形容詞")),
                "こえ" => return Some(("怖い", "こわい", "形容詞")),
                "あぶね" | "アブネ" => return Some(("危ない", "あぶない", "形容詞")),
                "もったいね" => return Some(("勿体無い", "もったいない", "形容詞")),
                "めんどくせ" => return Some(("面倒臭い", "めんどくさい", "形容詞")),
                _ => {}
            }
        }
        None
    };

    // Pass A: Rejoin fractured colloquial stems (`や + べ + ぇ+` -> `やべぇ+`) AND elongated kanji+okurigana shouts
    // (`行 + けー + っ` -> `行けーっ[行く]`, `待 + てー + っ` -> `待てーっ[待つ]`) that Sudachi fractures when `ー` attaches to okurigana!
    let mut pass_a: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        if i + 2 < tokens.len() && is_elong_tail(&tokens[i + 2].surface) {
            let mut end = i + 3;
            while end < tokens.len() && is_elong_tail(&tokens[end].surface) {
                end += 1;
            }
            let combined: String = tokens[i..end].iter().map(|t| t.surface.as_str()).collect();
            if let Some((lemma, reading, pos)) = canon_colloq(&combined) {
                pass_a.push(MorphToken {
                    surface: combined,
                    lemma: lemma.into(),
                    reading: reading.into(),
                    pos: pos.into(),
                    sub_pos: "自立".into(),
                    ignore: false,
                    content: true,
                    annotation: false,
                });
                i = end;
                continue;
            }
        }
        // Pass A2: Elongated kanji + okurigana shout repair (`行[ぎょう] + けー + っ` -> `行けーっ[行く]`,
        // `待 + てー + っ` -> `待てーっ[待つ]`, `死 + ねー + っ` -> `死ねーっ[死ぬ]`).
        if let Some(d) = dict {
            let cur = &tokens[i];
            if i + 1 < tokens.len()
                && !cur.annotation
                && cur.surface.chars().count() <= 3
                && has_kanji_only(&cur.surface)
            {
                let nxt = &tokens[i + 1];
                let nxt_has_elong = nxt.surface.chars().any(|c| matches!(c, 'ー' | '〜' | '～' | 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ'));
                let nxt_base = nxt.surface.trim_end_matches(|c| matches!(c, 'ー' | '〜' | '～' | 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'っ' | 'ッ'));
                let nxt_base_len = nxt_base.chars().count();
                if !nxt.annotation
                    && nxt_has_elong
                    && (1..=3).contains(&nxt_base_len)
                    && is_pure_hiragana(nxt_base)
                {
                    let mut end = i + 2;
                    while end < tokens.len()
                        && (is_elong_tail(&tokens[end].surface)
                            || matches!(tokens[end].surface.as_str(), "っ" | "ッ"))
                    {
                        end += 1;
                    }
                    let clean = format!("{}{}", cur.surface, nxt_base);
                    let resolved = crate::deinflect::resolve_token_with_yomitan(&clean, "", "動詞", "", d)
                        .map(|(l, ov)| (l, ov.unwrap_or("動詞")))
                        .or_else(|| {
                            crate::deinflect::resolve_token_with_yomitan(&clean, "", "形容詞", "", d)
                                .map(|(l, _)| (l, "形容詞"))
                        });
                    if let Some((lemma, pos)) = resolved {
                        if d.is_common_word(&lemma) {
                            let combined: String = tokens[i..end].iter().map(|t| t.surface.as_str()).collect();
                            let tail_raw: String = tokens[i + 1..end].iter().map(|t| t.surface.as_str()).collect();
                            // Build authentic kun-reading stem from dictionary lemma reading (`行く` -> `い` + `けーっ` = `いけーっ`)!
                            let lemma_oku_len = lemma
                                .chars()
                                .rev()
                                .take_while(|c| ('\u{3040}'..='\u{309F}').contains(c))
                                .count();
                            let read = d
                                .quick_gloss(&lemma)
                                .map(|(r, _)| {
                                    let rc: Vec<char> = r.chars().collect();
                                    if rc.len() > lemma_oku_len {
                                        let stem: String = rc[..rc.len() - lemma_oku_len].iter().collect();
                                        format!("{}{}", stem, tail_raw)
                                    } else {
                                        r
                                    }
                                })
                                .filter(|r| !r.is_empty())
                                .unwrap_or_else(|| format!("{}{}", cur.reading, tail_raw));
                            let ign = is_basic_grammar_lemma(&lemma, pos);
                            pass_a.push(MorphToken {
                                surface: combined,
                                lemma: lemma.clone(),
                                reading: read,
                                pos: pos.into(),
                                sub_pos: "自立".into(),
                                ignore: ign,
                                content: !ign && !is_wordmap_stopword(&lemma),
                                annotation: false,
                            });
                            i = end;
                            continue;
                        }
                    }
                }
            }
        }
        // Pass A3: Colloquial `な + いっしょ[一緒]` (`そりゃないっしょ！` -> `ないっしょ[無い]`), Kansai `あ + かん` -> `あかん`,
        // and mid-word elongated vowel splits (`よ～ + し` -> `よし`, `な～ + に` -> `何[なに]`).
        if i + 1 < tokens.len() && !tokens[i].annotation && !tokens[i + 1].annotation {
            let cur = &tokens[i];
            let nxt = &tokens[i + 1];
            if cur.surface == "な" && nxt.surface == "いっしょ" {
                pass_a.push(MorphToken {
                    surface: "ないっしょ".into(),
                    lemma: "無い".into(),
                    reading: "ないっしょ".into(),
                    pos: "形容詞".into(),
                    sub_pos: "自立".into(),
                    ignore: false,
                    content: false,
                    annotation: false,
                });
                i += 2;
                continue;
            }
            if cur.surface == "あ" && nxt.surface == "かん" {
                pass_a.push(MorphToken {
                    surface: "あかん".into(),
                    lemma: "あかん".into(),
                    reading: "あかん".into(),
                    pos: "形容詞".into(),
                    sub_pos: "自立".into(),
                    ignore: false,
                    content: true,
                    annotation: false,
                });
                i += 2;
                continue;
            }
        }
        pass_a.push(tokens[i].clone());
        i += 1;
    }

    // Pass B: Absorb any trailing elongated vowel tokens (`ぇ`, `ぁ`, `ー`, `〜`) onto the preceding Japanese token
    let mut out: Vec<MorphToken> = Vec::with_capacity(pass_a.len());
    for tok in pass_a {
        if is_elong_tail(&tok.surface) {
            if let Some(prev) = out.last_mut() {
                if !prev.annotation && has_japanese_char(&prev.surface) && prev.pos != "記号" {
                    prev.surface.push_str(&tok.surface);
                    if let Some((lemma, reading, pos)) = canon_colloq(&prev.surface) {
                        prev.lemma = lemma.into();
                        prev.reading = reading.into();
                        prev.pos = pos.into();
                        prev.ignore = false;
                        prev.content = true;
                    } else if let Some(d) = dict {
                        let trimmed = prev.surface.trim_end_matches(|c| matches!(c, 'え' | 'ぇ' | 'ー' | '〜' | '～'));
                        if let Some(adj_base) = d.match_adj_ee_contraction(trimmed) {
                            prev.lemma = adj_base;
                            prev.pos = "形容詞".into();
                            prev.ignore = false;
                            prev.content = true;
                        }
                    }
                    continue;
                }
            }
        }
        let mut t = tok;
        if let Some((lemma, reading, pos)) = canon_colloq(&t.surface) {
            t.lemma = lemma.into();
            t.reading = reading.into();
            t.pos = pos.into();
            t.ignore = false;
            t.content = true;
        }
        out.push(t);
    }
    // Pass C: Merge mid-word elongated vowel splits created after Pass B absorbed `～`/`ー` (`よ～ + し` -> `よし`, `な～ + に` -> `何`)
    let mut final_out: Vec<MorphToken> = Vec::with_capacity(out.len());
    let mut k = 0;
    while k < out.len() {
        if k + 1 < out.len() && !out[k].annotation && !out[k + 1].annotation {
            let cur = &out[k];
            let nxt = &out[k + 1];
            let cur_ends_elong = cur.surface.ends_with(|c| matches!(c, 'ー' | '〜' | '～'));
            if cur_ends_elong && nxt.surface.chars().count() == 1 && is_pure_hiragana(&nxt.surface) {
                let c_base = cur.surface.trim_end_matches(|c| matches!(c, 'ー' | '〜' | '～'));
                if c_base.chars().count() == 1 && is_pure_hiragana(c_base) {
                    let clean = format!("{}{}", c_base, nxt.surface);
                    let surf = format!("{}{}", cur.surface, nxt.surface);
                    if clean == "なに" {
                        final_out.push(MorphToken {
                            surface: surf,
                            lemma: "何".into(),
                            reading: "なに".into(),
                            pos: "代名詞".into(),
                            sub_pos: "一般".into(),
                            ignore: true,
                            content: false,
                            annotation: false,
                        });
                        k += 2;
                        continue;
                    }
                    if matches!(clean.as_str(), "よし" | "まじ" | "やば" | "だめ" | "むり" | "うそ") {
                        let lem = dict.map(|d| d.canonicalize_lemma(&clean, "")).unwrap_or_else(|| clean.clone());
                        final_out.push(MorphToken {
                            surface: surf,
                            lemma: lem,
                            reading: clean,
                            pos: "感動詞".into(),
                            sub_pos: "一般".into(),
                            ignore: false,
                            content: false,
                            annotation: false,
                        });
                        k += 2;
                        continue;
                    }
                }
            }
        }
        final_out.push(out[k].clone());
        k += 1;
    }
    final_out
}

fn is_annot_open(c: char) -> bool {
    matches!(c, '（' | '(' | '[' | '［' | '《' | '〔')
}

fn is_annot_close(c: char) -> bool {
    matches!(c, '）' | ')' | ']' | '］' | '》' | '〕')
}

fn is_lenticular_stage_text(inner: &str) -> bool {
    let t = inner.trim();
    if t.is_empty() {
        return true;
    }
    const STAGE_HINTS: &[&str] = &[
        "音楽", "効果音", "拍手", "歓声", "笑い", "ため息", "ナレーション", "ナレ",
        "回想", "モノローグ", "足音", "叫び", "電話", "テレビ", "ラジオ", "アナウンス",
        "字幕", "テロップ", "SE", "BGM", "OP", "ED", "音", "声",
    ];
    STAGE_HINTS.iter().any(|h| t.contains(h))
}

fn mark_parenthetical_annotations(tokens: &mut [MorphToken]) {
    // First: propagate explicit inline ruby furigana `漢字(かんじ)` / `小浜(こはま)` onto the immediately preceding
    // kanji token BEFORE marking the parenthetical ruby as an ignored annotation!
    {
        let mut i = 1usize;
        while i < tokens.len() {
            if matches!(tokens[i].surface.as_str(), "(" | "（") {
                if let Some(rel_close) = tokens[i + 1..].iter().position(|t| matches!(t.surface.as_str(), ")" | "）")) {
                    let close_idx = i + 1 + rel_close;
                    if close_idx > i + 1 && close_idx - i <= 5 {
                        let ruby: String = tokens[i + 1..close_idx].iter().map(|t| t.surface.as_str()).collect();
                        let ruby_trim = ruby.trim();
                        if !ruby_trim.is_empty()
                            && ruby_trim.chars().count() <= 12
                            && is_pure_kana(ruby_trim)
                            && tokens[i - 1].surface.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c))
                        {
                            tokens[i - 1].reading = katakana_to_hiragana(ruby_trim);
                        }
                    }
                    i = close_idx + 1;
                    continue;
                }
            }
            i += 1;
        }
    }
    let mut depth: i32 = 0;
    for tok in tokens.iter_mut() {
        let mut inside = depth > 0;
        for ch in tok.surface.chars() {
            if is_annot_open(ch) {
                depth += 1;
                inside = true;
            } else if is_annot_close(ch) {
                inside = true;
                if depth > 0 {
                    depth -= 1;
                }
            } else if depth > 0 {
                inside = true;
            }
        }
        if inside {
            tok.ignore = true;
            tok.content = false;
            tok.annotation = true;
        }
    }

    // Also ignore 【...】 spans when they are stage/SFX/narrator labels (preserving YouTube titles like 【日本語】東京旅行)
    let mut i = 0;
    while i < tokens.len() {
        if tokens[i].surface.contains('【') {
            if let Some(rel_end) = tokens[i..].iter().position(|t| t.surface.contains('】')) {
                let end = i + rel_end;
                let mut inner = String::new();
                for t in &tokens[i..=end] {
                    inner.push_str(t.surface.trim_matches(|c| c == '【' || c == '】'));
                }
                if is_lenticular_stage_text(&inner) {
                    for t in &mut tokens[i..=end] {
                        t.ignore = true;
                        t.content = false;
                        t.annotation = true;
                    }
                }
                i = end + 1;
                continue;
            }
        }
        i += 1;
    }
}

fn classify_token(surface: &str, lemma: &str, pos: &str, sub_pos: &str) -> (bool, bool) {
    let trimmed = surface.trim();
    if trimmed.is_empty()
        || !has_japanese_char(trimmed)
        || is_punct_or_symbol_str(trimmed)
        || is_numeric_str(trimmed)
        || is_small_kana_only(trimmed)
        || is_laugh_or_filler(trimmed)
    {
        return (true, false);
    }
    // Grammar & non-content parts of speech -> auto-ignore!
    if matches!(pos, "記号" | "助詞" | "助動詞" | "フィラー" | "その他") {
        return (true, false);
    }
    if pos == "名詞" && matches!(sub_pos, "数" | "非自立" | "接尾" | "代名詞" | "特殊" | "固有名詞") {
        return (true, false);
    }
    // Bare single-kanji stutter/verb-stem cutoffs (e.g. 思…, 泣…, 立…, 見…) have no okurigana!
    if pos == "動詞" && trimmed.chars().count() == 1 && has_kanji_only(trimmed) {
        return (true, false);
    }
    if pos == "動詞" && matches!(sub_pos, "非自立" | "接尾") {
        return (true, false);
    }
    if pos == "形容詞" && matches!(sub_pos, "非自立" | "接尾") {
        return (true, false);
    }
    if pos == "接頭詞" || pos == "連体詞" || pos == "接続詞" || pos == "感動詞" {
        return (true, false);
    }
    if is_basic_grammar_lemma(lemma, pos) {
        return (true, false);
    }
    // Single pure kana characters are ignored UNLESS IPADIC recognized a multi-char dictionary lemma (e.g. こ -> 来る or い -> 言う/居る)
    if is_single_kana(trimmed) && lemma.chars().count() <= 1 {
        return (true, false);
    }

    // Proper content words for Word Map: Nouns, Independent Verbs, Independent Adjectives
    let is_content_pos = (pos == "名詞" && matches!(sub_pos, "一般" | "サ変接続" | "固有名詞" | "形容動詞語幹" | "副詞可能" | "ナイ形容詞語幹"))
        || (pos == "動詞" && sub_pos == "自立")
        || (pos == "形容詞" && sub_pos == "自立");

    let content = is_content_pos && !is_wordmap_stopword(lemma) && lemma.chars().count() >= 1 && !is_single_kana(lemma);
    (false, content)
}

/// Merges fragmented AniList character names & JMnedict proper names (e.g. 岡+倫 -> 岡倫,
/// ま+ゆり -> まゆり, 紅+莉栖 -> 紅莉栖, 鳳凰院+凶+真 -> 鳳凰院凶真, ジョン+タイター -> ジョンタイター).
/// Merged names stay 100% clickable for instant character/name lookup, while marked ignore=true so
/// character names don't pollute T1-T3 highlighting or Word Map!
fn merge_proper_names(
    tokens: Vec<MorphToken>,
    dict: Option<&LocalJmDict>,
    names: Option<&LocalNameDict>,
    series_names: Option<&HashSet<String>>,
) -> Vec<MorphToken> {
    if names.is_none() && series_names.map_or(true, |s| s.is_empty()) {
        return tokens;
    }
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        let cur = &tokens[i];
        // Also tag single-token exact hits against the active anime's character cast!
        if let Some(sn) = series_names {
            // Try longest multi-token match first (4 down to 2 tokens)
            let mut matched_span: Option<(usize, String, String)> = None;
            let max_k = 4.min(tokens.len() - i);
            for k in (2..=max_k).rev() {
                if tokens[i..i + k].iter().any(|t| is_punct_or_symbol_str(&t.surface)) {
                    continue;
                }
                let span: String = tokens[i..i + k].iter().map(|t| t.surface.as_str()).collect();
                if sn.contains(&span) {
                    let read: String = tokens[i..i + k].iter().map(|t| t.reading.as_str()).collect();
                    matched_span = Some((k, span, read));
                    break;
                }
            }
            if let Some((k, span, read)) = matched_span {
                out.push(MorphToken {
                    surface: span.clone(),
                    lemma: span,
                    pos: "名詞".into(),
                    sub_pos: "固有名詞".into(),
                    reading: read,
                    ignore: true,
                    content: false,
                    annotation: false,
                });
                i += k;
                continue;
            }
            if sn.contains(cur.surface.as_str()) {
                let mut tk = cur.clone();
                tk.pos = "名詞".into();
                tk.sub_pos = "固有名詞".into();
                tk.lemma = tk.surface.clone();
                tk.ignore = true;
                tk.content = false;
                out.push(tk);
                i += 1;
                continue;
            }
            // Repair cast names ending in か whose か got swallowed by IPADIC into かも (e.g. る + かも -> るか + も)
            if i + 1 < tokens.len() && tokens[i + 1].surface == "かも" {
                let cand = format!("{}か", cur.surface);
                if sn.contains(&cand) {
                    out.push(MorphToken {
                        surface: cand.clone(),
                        lemma: cand,
                        pos: "名詞".into(),
                        sub_pos: "固有名詞".into(),
                        reading: format!("{}か", cur.reading),
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    out.push(MorphToken {
                        surface: "も".into(),
                        lemma: "も".into(),
                        pos: "助詞".into(),
                        sub_pos: "係助詞".into(),
                        reading: "も".into(),
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    i += 2;
                    continue;
                }
            }
        }

        // Second priority: JMnedict (715k names) multi-token proper name merge for broken fragments
        // (e.g., ま+ゆり -> まゆり, 紅+莉栖 -> 紅莉栖, 凶+真 -> 凶真, ジョン+タイター -> ジョンタイター).
        // Carefully avoids merging real JMdict words or particles/verbs/auxiliaries!
        if let Some(nm) = names {
            let can_start_name = !is_punct_or_symbol_str(&cur.surface)
                && has_japanese_char(&cur.surface)
                && !matches!(cur.pos.as_str(), "助詞" | "助動詞" | "記号" | "接続詞" | "動詞" | "形容詞");
            if can_start_name {
                let mut matched_nm: Option<(usize, String, String)> = None;
                let max_k = 3.min(tokens.len() - i);
                for k in (2..=max_k).rev() {
                    let slice = &tokens[i..i + k];
                    if slice.iter().any(|t| {
                        is_punct_or_symbol_str(&t.surface)
                            || !has_japanese_char(&t.surface)
                            || matches!(t.pos.as_str(), "助詞" | "助動詞" | "記号" | "接続詞" | "動詞" | "形容詞")
                    }) {
                        continue;
                    }
                    // Require at least one fragment to be short/name-like (kanji/katakana or 1-2 char kana prefix like ま+ゆり)
                    let span: String = slice.iter().map(|t| t.surface.as_str()).collect();
                    let span_len = span.chars().count();
                    if span_len < 2 || span_len > 8 {
                        continue;
                    }
                    // Never override an ordinary JMdict word!
                    if dict.map(|d| d.has_exact_word(&span)).unwrap_or(false) {
                        continue;
                    }
                    if nm.has_proper_name(&span) {
                        let read: String = slice.iter().map(|t| t.reading.as_str()).collect();
                        matched_nm = Some((k, span, read));
                        break;
                    }
                }
                if let Some((k, span, read)) = matched_nm {
                    out.push(MorphToken {
                        surface: span.clone(),
                        lemma: span,
                        pos: "名詞".into(),
                        sub_pos: "固有名詞".into(),
                        reading: read,
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    i += k;
                    continue;
                }
                // Single-token JMnedict proper names that aren't regular JMdict words
                // (catches character names like キャロル, ジョン, タイター, ナイラ, クリスティーナ, 岡部, 鳳凰院!)
                if cur.pos == "名詞"
                    && !cur.ignore
                    && cur.surface.chars().count() >= 2
                    && !dict.map(|d| d.has_exact_word(&cur.surface)).unwrap_or(false)
                    && nm.has_proper_name(&cur.surface)
                {
                    let mut tk = cur.clone();
                    tk.sub_pos = "固有名詞".into();
                    tk.ignore = true;
                    tk.content = false;
                    out.push(tk);
                    i += 1;
                    continue;
                }
            }
        }

        out.push(cur.clone());
        i += 1;
    }
    out
}

fn has_kanji_or_kata(s: &str) -> bool {
    s.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || ('\u{30A0}'..='\u{30FF}').contains(&c) || c == '々')
}

fn has_kanji_only(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々')
}

/// General Japanese predicate conjugation merger (活用語 + 活用語尾):
/// Attaches every bound inflectional morpheme of a verb or i-adjective (including basic verbs like
/// なる/ある/する and spoken contracted progressives like てる/てた/てて/ちゃう/とく so 待ってた,
/// 書かれてた, 食べてた, 怒られなかった never get sliced mid-conjugation!) into ONE cohesive
/// surface unit while preserving the canonical dictionary base form (`lemma`):
///   - `動詞,接尾` (causative せる/させる, passive/potential れる/られる)
///   - `動詞,非自立` spoken contractions (`てる`/`でる`/`ちゃう`/`じゃう`/`とく`/`どく`)
///   - `助動詞` (tense/negation/politeness/volitional: た/だ[lemma=た]/ない/ます/たい/ぬ/ず/う/よう/まい)
///   - Conjugational `助詞,接続助詞` (te-form て/で, conditionals ば/たら, たり, ちゃ/じゃ)
/// True independent clause conjunctions (ながら, から, ので, けど, のに) stay cleanly separate.
fn merge_verb_adj_conjugations(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        let mut cur = tokens[i].clone();

        // Yomitan-validated colloquial contractions split by Sudachi:
        //   1) Colloquial `-え`/`-ぇ` i-adjective (`うるせ + ぇ -> うるせぇ`, `ヤベ + え -> ヤベえ`)
        //   2) Geminate adverb + verb (`ほっと + ける -> ほっとける [放っとく]`)
        if let Some(d) = dict {
            if i + 1 < tokens.len() {
                let next = &tokens[i + 1];
                let (ee_part, ee_trail): (&str, Option<&str>) = match next.surface.as_str() {
                    "ぇ" | "え" | "ー" => (next.surface.as_str(), None),
                    "ぇな" => ("ぇ", Some("な")),
                    "えな" => ("え", Some("な")),
                    "ぇよ" => ("ぇ", Some("よ")),
                    "えよ" => ("え", Some("よ")),
                    "ぇぞ" => ("ぇ", Some("ぞ")),
                    "えぞ" => ("え", Some("ぞ")),
                    _ => ("", None),
                };
                if !ee_part.is_empty()
                    && cur.surface.chars().count() >= 2
                    && !matches!(cur.pos.as_str(), "助詞" | "記号" | "助動詞")
                {
                    let combined = format!("{}{}", cur.surface, ee_part);
                    let comb_read = format!("{}{}", cur.reading, ee_part);
                    if let Some((y_adj, _)) = crate::deinflect::resolve_token_with_yomitan(&combined, &comb_read, "形容詞", "", d) {
                        out.push(MorphToken {
                            surface: combined,
                            lemma: y_adj,
                            reading: comb_read,
                            pos: "形容詞".into(),
                            sub_pos: "自立".into(),
                            ignore: false,
                            content: true,
                            annotation: false,
                        });
                        if let Some(tp) = ee_trail {
                            out.push(MorphToken {
                                surface: tp.into(),
                                lemma: tp.into(),
                                pos: "助詞".into(),
                                sub_pos: "終助詞".into(),
                                reading: tp.into(),
                                ignore: true,
                                content: false,
                                annotation: false,
                            });
                        }
                        i += 2;
                        continue;
                    }
                } else if cur.pos == "副詞"
                    && (cur.surface.ends_with("っと") || cur.surface.ends_with('っ'))
                    && next.pos == "動詞"
                    && next.sub_pos == "自立"
                {
                    let combined = format!("{}{}", cur.surface, next.surface);
                    let comb_read = format!("{}{}", cur.reading, next.reading);
                    if let Some((y_verb, _)) = crate::deinflect::resolve_token_with_yomitan(&combined, &comb_read, "動詞", "", d) {
                        cur.surface = combined;
                        cur.lemma = y_verb;
                        cur.reading = comb_read;
                        cur.pos = "動詞".into();
                        cur.sub_pos = "自立".into();
                        cur.ignore = false;
                        cur.content = true;
                        i += 1;
                    }
                }
            }
        }

        let is_predicate = matches!(cur.pos.as_str(), "動詞" | "形容詞")
            && matches!(cur.sub_pos.as_str(), "自立" | "非自立");
        if is_predicate {
            while i + 1 < tokens.len() {
                let next = &tokens[i + 1];
                let is_onbin_colloq_tail = (cur.surface.ends_with('っ') || cur.surface.ends_with('ん'))
                    && matches!(
                        next.surface.as_str(),
                        "てる" | "てた" | "てて" | "てない" | "てます" | "てまし" | "てませ"
                            | "でる" | "でた" | "でて" | "でない" | "でます" | "でまし" | "でませ"
                            | "ちゃう" | "ちゃっ" | "ちゃえ" | "じゃう" | "じゃっ" | "じゃえ"
                            | "ちまう" | "ちまっ" | "じまう" | "じまっ"
                            | "とく" | "とい" | "とけ" | "どく" | "どい" | "どけ"
                    );
                let is_after_te_ru = (cur.surface.ends_with('て') || cur.surface.ends_with('で'))
                    && (next.surface == "る"
                        || (next.pos == "動詞"
                            && next.sub_pos == "非自立"
                            && matches!(next.surface.as_str(), "た" | "て" | "ない" | "なかっ" | "ます" | "まし" | "ませ")));
                let is_colloq_aux_verb = is_onbin_colloq_tail
                    || is_after_te_ru
                    || (next.pos == "動詞"
                        && matches!(
                            next.lemma.as_str(),
                            "てる" | "でる" | "ちゃう" | "じゃう" | "ちまう" | "じまう" | "とく" | "どく"
                        )
                        && (next.sub_pos == "非自立"
                            || cur.surface.ends_with('っ')
                            || cur.surface.ends_with('ん')
                            || cur.surface.ends_with('て')
                            || cur.surface.ends_with('で')
                            || cur.pos == "動詞"));
                let is_colloq_neg_nee = cur.pos == "動詞"
                    && cur.surface != cur.lemma
                    && matches!(next.surface.as_str(), "ねえ" | "ねぇ" | "ねー")
                    && cur.surface.chars().last().map_or(false, |c| {
                        // Mizenkei (a-row, ichidan i/e-row, suru し, kuru こ, or contracted ん) — NEVER after plain u-row or て/た!
                        "あかさたなはまやらわがざだばぱいきしちにひみりぎじぢびぴえけせてねへめれげぜでべぺこん"
                            .contains(c)
                            && !matches!(c, 'て' | 'で')
                    });
                let is_bound_inflection = (next.pos == "動詞" && next.sub_pos == "接尾")
                    || is_colloq_aux_verb
                    || is_colloq_neg_nee
                    || (next.pos == "助動詞"
                        && !matches!(next.lemma.as_str(), "だ" | "です" | "らしい" | "みたい" | "でしょう" | "のだ"))
                    || (cur.pos == "動詞"
                        && cur.surface != cur.lemma
                        && next.pos == "形容詞"
                        && next.lemma == "ない")
                    || (next.pos == "助詞"
                        && matches!(next.sub_pos.as_str(), "接続助詞" | "並立助詞" | "副助詞")
                        && matches!(
                            next.surface.as_str(),
                            "て" | "で" | "ば" | "たら" | "だら" | "たり" | "だり" | "ちゃ" | "じゃ"
                        ));
                if is_bound_inflection {
                    cur.surface.push_str(&next.surface);
                    cur.reading.push_str(&next.reading);
                    i += 1;
                } else {
                    break;
                }
            }
        }
        out.push(cur);
        i += 1;
    }
    out
}

/// Guards katakana loanword boundaries immediately before the quotative/topic particle `って`
/// when Sudachi absorbs `っ` into a spurious katakana onomatopoeia/interjection
/// (e.g. `バーって？` -> `バーっ[ばあ] + て` instead of `バー[バー] + って[って]`).
/// Preserves genuine katakana verbs (`ググって[ググる]`) and onomatopoeia before `と`/`！` (`バーっと走る`, `バーっ！`).
fn repair_katakana_quotative_boundary(
    tokens: Vec<MorphToken>,
    dict: Option<&LocalJmDict>,
) -> Vec<MorphToken> {
    let is_katakana_loanword = |s: &str| -> bool {
        s.chars().count() >= 2
            && s.chars().all(|c| ('\u{30A0}'..='\u{30FF}').contains(&c) || c == 'ー')
            && s.chars().any(|c| ('\u{30A1}'..='\u{30F6}').contains(&c))
    };
    let is_quotative_te_tail = |t: &MorphToken| -> bool {
        !t.annotation
            && t.pos == "助詞"
            && matches!(t.surface.as_str(), "て" | "てば" | "ていう" | "てゆー" | "てゆう")
    };

    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        // Case 1: `バーっ[ばあ] + て[助詞]` -> `バー[バー, 名詞] + って[って, 助詞]`
        if i + 1 < tokens.len()
            && !tokens[i].annotation
            && tokens[i].pos != "動詞"
            && is_quotative_te_tail(&tokens[i + 1])
        {
            if let Some(base) = tokens[i]
                .surface
                .strip_suffix('っ')
                .or_else(|| tokens[i].surface.strip_suffix('ッ'))
            {
                if is_katakana_loanword(base) {
                    let valid_loanword = dict.map_or(base.ends_with('ー'), |d| {
                        d.has_standalone_noun(base)
                            || (base.ends_with('ー') && !d.has_verb(&tokens[i].lemma))
                    });
                    if valid_loanword {
                        let base_str = base.to_string();
                        let base_read = katakana_to_hiragana(&base_str);
                        let (ignore, content) = classify_token(&base_str, &base_str, "名詞", "一般");
                        out.push(MorphToken {
                            surface: base_str.clone(),
                            lemma: base_str,
                            pos: "名詞".into(),
                            sub_pos: "一般".into(),
                            reading: base_read,
                            ignore,
                            content,
                            annotation: false,
                        });
                        let nxt = &tokens[i + 1];
                        let quote_surf = format!("っ{}", nxt.surface);
                        let quote_lemma = if nxt.surface == "て" {
                            "って".to_string()
                        } else {
                            format!("っ{}", nxt.lemma)
                        };
                        let quote_read = format!("っ{}", nxt.reading);
                        out.push(MorphToken {
                            surface: quote_surf,
                            lemma: quote_lemma,
                            pos: "助詞".into(),
                            sub_pos: "係助詞".into(),
                            reading: quote_read,
                            ignore: true,
                            content: false,
                            annotation: false,
                        });
                        i += 2;
                        continue;
                    }
                }
            }
        }

        // Case 2: Split 3-token `<katakana noun> + っ + て[助詞]` -> `<katakana noun> + って[助詞]`
        if i + 2 < tokens.len()
            && !tokens[i].annotation
            && tokens[i].pos != "動詞"
            && is_katakana_loanword(&tokens[i].surface)
            && matches!(tokens[i + 1].surface.as_str(), "っ" | "ッ")
            && !tokens[i + 1].annotation
            && is_quotative_te_tail(&tokens[i + 2])
        {
            out.push(tokens[i].clone());
            let nxt = &tokens[i + 2];
            let quote_surf = format!("{}{}", tokens[i + 1].surface, nxt.surface);
            let quote_lemma = if nxt.surface == "て" {
                "って".to_string()
            } else {
                format!("っ{}", nxt.lemma)
            };
            let quote_read = format!("っ{}", nxt.reading);
            out.push(MorphToken {
                surface: quote_surf,
                lemma: quote_lemma,
                pos: "助詞".into(),
                sub_pos: "係助詞".into(),
                reading: quote_read,
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 3;
            continue;
        }

        out.push(tokens[i].clone());
        i += 1;
    }
    out
}

/// Conservative post-conjugation lexical compound rejoin for exact JMdict nominal compounds
/// that Sudachi Mode C splits into separate tokens (e.g. `出来 + 損ない -> 出来損ない`,
/// `出来 + 損 + ない -> 出来損ない`, `死に + 損ない -> 死に損ない`, `食べ + 放題 -> 食べ放題`).
/// Strictly requires reading-verified JMdict standalone noun entries and NEVER merges
/// productive clauses (`本を読む`, `ご飯食べる`, `気にする`, `早く食べる`) or inflected verbs (`食べ過ぎた`).
fn rejoin_lexical_compounds(
    tokens: Vec<MorphToken>,
    dict: Option<&LocalJmDict>,
) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };

    let has_kanji_char = |s: &str| -> bool {
        s.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々')
    };
    let is_non_content_sub = |sub: &str| -> bool {
        matches!(sub, "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
    };
    let is_bare_verb_stem = |t: &MorphToken| -> bool {
        if !matches!(t.pos.as_str(), "動詞" | "名詞") || t.annotation || is_punct_or_symbol_str(&t.surface) {
            return false;
        }
        if t.surface == t.lemma {
            return false;
        }
        let s = t.surface.as_str();
        // Reject finite/conjugated predicate surfaces; only bare renyoukei/masu-stems qualify.
        if s.ends_with('る')
            || s.ends_with('た')
            || s.ends_with('て')
            || s.ends_with('だ')
            || s.ends_with('で')
            || s.ends_with('ば')
            || s.ends_with('う')
            || s.ends_with("ます")
            || s.ends_with("まし")
            || s.ends_with("ませ")
            || s.ends_with("たら")
            || s.ends_with("だら")
            || s.ends_with("たり")
            || s.ends_with("だり")
            || s.ends_with("よう")
            || s.ends_with("ちゃう")
            || s.ends_with("じゃう")
            || s.ends_with("てる")
            || s.ends_with("でる")
            || s.ends_with("とく")
            || s.ends_with("どく")
        {
            return false;
        }
        // Reject negative `〜ない` unless `t.lemma` is a `〜う` verb whose renyoukei naturally ends in `ない`
        // (e.g. `損なう` / Sudachi `損う` -> `損ない`, `行う` -> `行ない`).
        if s.ends_with("ない") && !t.lemma.ends_with('う') {
            return false;
        }
        true
    };
    let is_content_noun = |t: &MorphToken| -> bool {
        t.pos == "名詞"
            && !t.annotation
            && !is_punct_or_symbol_str(&t.surface)
            && !is_non_content_sub(&t.sub_pos)
    };

    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        let t0 = &tokens[i];
        let t0_ok = is_bare_verb_stem(t0) || is_content_noun(t0);

        // Case 1: 3-token lexicalized `〜ない` noun split by Sudachi as `t0 + Noun + ない`
        // (e.g. `出来損ないね` -> `出来 + 損 + ない + ね`).
        if t0_ok && i + 2 < tokens.len() {
            let t1 = &tokens[i + 1];
            let t2 = &tokens[i + 2];
            if is_content_noun(t1)
                && !t2.annotation
                && t2.surface == "ない"
                && matches!(t2.pos.as_str(), "形容詞" | "助動詞" | "名詞")
            {
                let combined = format!("{}{}{}", t0.surface, t1.surface, t2.surface);
                if has_kanji_char(&combined)
                    && d.has_standalone_noun(&combined)
                    && !d.has_adj_i(&combined)
                {
                    if let Some((dict_read, _)) = d.quick_gloss(&combined) {
                        if !dict_read.is_empty()
                            && crate::dict::reading_prefix_compatible(&t0.reading, &dict_read)
                        {
                            let canon = d.canonicalize_lemma(&combined, "名詞");
                            let lemma = if canon.is_empty() { combined.clone() } else { canon };
                            out.push(MorphToken {
                                surface: combined,
                                lemma: lemma.clone(),
                                pos: "名詞".into(),
                                sub_pos: "一般".into(),
                                reading: dict_read,
                                ignore: false,
                                content: !is_wordmap_stopword(&lemma),
                                annotation: false,
                            });
                            i += 3;
                            continue;
                        }
                    }
                }
            }
        }

        // Case 2: 2-token lexicalized compound noun (`(Verb-stem | Noun) + Verb-derived stem`,
        // or `Verb-stem + Noun`), e.g. `出来 + 損ない -> 出来損ない`, `食べ + 放題 -> 食べ放題`.
        if t0_ok && i + 1 < tokens.len() {
            let t1 = &tokens[i + 1];
            let t1_deverbal_noun = is_content_noun(t1) && (t1.surface != t1.lemma || t1.surface.ends_with("損ない") || t1.surface.ends_with("損い"));
            let valid_pair = ((is_bare_verb_stem(t1) || t1_deverbal_noun) && t1.lemma != "する")
                || (is_bare_verb_stem(t0) && is_content_noun(t1));
            if valid_pair {
                let combined = format!("{}{}", t0.surface, t1.surface);
                if combined.chars().count() >= 3
                    && has_kanji_char(&combined)
                    && d.has_standalone_noun(&combined)
                {
                    let cand_read = format!("{}{}", t0.reading, t1.reading);
                    if let Some(canon_read) = d.match_compound_with_reading(&combined, &cand_read, true) {
                        let canon = d.canonicalize_lemma(&combined, "名詞");
                        let lemma = if canon.is_empty() { combined.clone() } else { canon };
                        out.push(MorphToken {
                            surface: combined,
                            lemma: lemma.clone(),
                            pos: "名詞".into(),
                            sub_pos: "一般".into(),
                            reading: canon_read,
                            ignore: false,
                            content: !is_wordmap_stopword(&lemma),
                            annotation: false,
                        });
                        i += 2;
                        continue;
                    }
                }
            }
        }

        out.push(t0.clone());
        i += 1;
    }
    out
}

/// Repairs colloquial clipped emphatic i-adjectives ending in small tsu `っ` / `ッ`
/// (e.g. `まずっ！` -> `まずい`/`不味い` instead of obscure Godan verb `不味る`;
/// `すごっ！` -> `凄い`, `やばっ！` -> `やばい`, `うまっ！` -> `旨い`, `寒っ！` -> `寒い`, `痛っ！` -> `痛い`).
/// Runs AFTER `merge_verb_adj_conjugations` so real Godan 促音便 verbs (`走った`, `作って`) are already merged!
fn repair_clipped_emphatic_adj_tsu(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;

    let is_stutter_cutoff_next = |toks: &[MorphToken], next_idx: usize| -> bool {
        toks.get(next_idx).map_or(false, |n| {
            let s = n.surface.trim();
            s.starts_with('…') || s.starts_with("..") || s == "ー" || s == "—" || s == "―"
        })
    };
    let is_core_cutoff_verb = |lemma: &str| -> bool {
        matches!(
            lemma,
            "分かる" | "わかる" | "思う" | "おもう" | "言う" | "いう" | "行く" | "いく"
                | "来る" | "くる" | "ある" | "いる" | "なる" | "やる" | "待つ" | "まつ"
                | "持つ" | "もつ" | "立つ" | "たつ" | "知る" | "しる" | "取る" | "とる"
                | "入る" | "はいる" | "帰る" | "かえる" | "走る" | "はしる" | "終わる" | "おわる"
                | "買う" | "かう" | "使う" | "つかう" | "聞く" | "きく" | "書く" | "かく"
                | "作る" | "つくる" | "勝つ" | "かつ" | "打つ" | "うつ" | "切る" | "きる"
                | "乗る" | "のる" | "寄る" | "よる" | "売る" | "うる" | "降る" | "ふる"
        )
    };
    let stem_is_valid_adj = |stem: &str| -> Option<(String, String)> {
        let ch_cnt = stem.chars().count();
        let has_kanji = stem.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々');
        if ch_cnt == 0 || (!has_kanji && ch_cnt < 2) {
            return None;
        }
        if is_punct_or_symbol_str(stem) || is_numeric_str(stem) {
            return None;
        }
        let cand_i = format!("{}い", katakana_to_hiragana(stem));
        let cand_raw = format!("{}い", stem);
        let chosen = if d.has_adj_i(&cand_raw) && d.is_common_word(&cand_raw) {
            let canon = d.canonicalize_lemma(&cand_raw, "形容詞");
            Some(if canon.is_empty() { cand_raw } else { canon })
        } else if cand_i != cand_raw && d.has_adj_i(&cand_i) && d.is_common_word(&cand_i) {
            let canon = d.canonicalize_lemma(&cand_i, "形容詞");
            Some(if canon.is_empty() { cand_i } else { canon })
        } else {
            None
        }?;
        // Compute natural kun'yomi clipped reading (e.g. 寒っ -> さむっ, 痛っ -> いたっ, NOT かんっ/つうっ!)
        let read_base = d
            .quick_gloss(&chosen)
            .map(|(r, _)| r)
            .filter(|r| !r.is_empty())
            .and_then(|r| r.strip_suffix('い').map(|s| s.to_string()))
            .unwrap_or_else(|| katakana_to_hiragana(stem));
        Some((chosen, read_base))
    };

    while i < tokens.len() {
        // Case A: Single token already ending in `っ` or `ッ` (e.g. Sudachi parsed `まずっ` as `不味る` [動詞])
        if let Some(stem) = tokens[i]
            .surface
            .strip_suffix('っ')
            .or_else(|| tokens[i].surface.strip_suffix('ッ'))
        {
            if !is_laugh_or_filler(&tokens[i].surface) {
                if let Some((adj_lemma, read_base)) = stem_is_valid_adj(stem) {
                    let is_verb = tokens[i].pos == "動詞";
                    let existing_common_verb = is_verb && d.is_common_word(&tokens[i].lemma);
                    let keep_as_verb = existing_common_verb
                        && (is_core_cutoff_verb(&tokens[i].lemma) || is_stutter_cutoff_next(&tokens, i + 1));
                    if !keep_as_verb {
                        let tsu = if tokens[i].surface.ends_with('ッ') { 'ッ' } else { 'っ' };
                        let mut fixed = tokens[i].clone();
                        fixed.lemma = adj_lemma;
                        fixed.pos = "形容詞".into();
                        fixed.sub_pos = "自立".into();
                        fixed.reading = format!("{}{}", read_base, tsu);
                        fixed.ignore = false;
                        fixed.content = true;
                        out.push(fixed);
                        i += 1;
                        continue;
                    }
                }
            }
        }
        // Case B: Split two-token `stem` + `っ`/`ッ` (e.g. `まず` + `っ`, `すご` + `っ`, `寒` + `っ`, `痛` + `っ`)
        if i + 1 < tokens.len() && matches!(tokens[i + 1].surface.as_str(), "っ" | "ッ") {
            let cur = &tokens[i];
            if !matches!(cur.pos.as_str(), "助詞" | "記号" | "助動詞" | "接続詞" | "感動詞") {
                if let Some((adj_lemma, read_base)) = stem_is_valid_adj(&cur.surface) {
                    let is_common_verb = cur.pos == "動詞" && d.is_common_word(&cur.lemma);
                    let keep_as_verb = is_common_verb
                        && (is_core_cutoff_verb(&cur.lemma) || is_stutter_cutoff_next(&tokens, i + 2));
                    if !keep_as_verb {
                        let surf = format!("{}{}", cur.surface, tokens[i + 1].surface);
                        let read = format!("{}{}", read_base, tokens[i + 1].surface);
                        out.push(MorphToken {
                            surface: surf,
                            lemma: adj_lemma,
                            pos: "形容詞".into(),
                            sub_pos: "自立".into(),
                            reading: read,
                            ignore: false,
                            content: true,
                            annotation: false,
                        });
                        i += 2;
                        continue;
                    }
                }
            }
        }
        // Case C: Shattered pure-kana clipped adj at clause boundary (e.g. `や` + `ばっ` -> `やばっ` [ヤバい/やばい])
        if i + 1 < tokens.len()
            && is_pure_kana(&tokens[i].surface)
            && is_pure_kana(&tokens[i + 1].surface)
            && tokens[i].surface.chars().count() == 1
            && tokens[i + 1].surface.chars().count() == 2
            && (tokens[i + 1].surface.ends_with('っ') || tokens[i + 1].surface.ends_with('ッ'))
        {
            let prev_is_boundary = out.is_empty()
                || out.last().map_or(true, |p| {
                    p.pos == "記号" || is_punct_or_symbol_str(&p.surface) || p.surface.trim().is_empty()
                });
            if prev_is_boundary {
                let combined = format!("{}{}", tokens[i].surface, tokens[i + 1].surface);
                if let Some(stem) = combined.strip_suffix('っ').or_else(|| combined.strip_suffix('ッ')) {
                    if let Some((adj_lemma, read_base)) = stem_is_valid_adj(stem) {
                        let tsu = if combined.ends_with('ッ') { 'ッ' } else { 'っ' };
                        out.push(MorphToken {
                            surface: combined,
                            lemma: adj_lemma,
                            pos: "形容詞".into(),
                            sub_pos: "自立".into(),
                            reading: format!("{}{}", read_base, tsu),
                            ignore: false,
                            content: true,
                            annotation: false,
                        });
                        i += 2;
                        continue;
                    }
                }
            }
        }
        out.push(tokens[i].clone());
        i += 1;
    }
    out
}

/// Unifies all Japanese かも ("may; might; perhaps") grammar configurations so IPADIC never:
///   1) splits かもしれない / かもしれません / かもしれん / かもしんない / かも知れない / かもしれなかった /
///      かもしれねえ / かもしらん into [かも(助詞) + しれない(動詞:しれる "to become known/foolish")], OR
///   2) mis-tags standalone grammar かも (そうかも, いいかもね, 行くかもよ, 雨かもだ) as 名詞 鴨 ("duck")!
fn merge_kamo_expressions(tokens: Vec<MorphToken>) -> Vec<MorphToken> {
    let is_shire_tail = |t: &MorphToken| -> bool {
        let s = t.surface.as_str();
        s.starts_with("しれ")
            || s.starts_with("知れ")
            || s.starts_with("しん")
            || s.starts_with("しら")
            || s.starts_with("知ら")
            || matches!(t.lemma.as_str(), "しれる" | "知れる" | "知る" | "しる")
                && (s.contains("な") || s.contains("ま") || s.contains('ん') || s.contains("ね") || s.contains('ず') || s.contains('ぬ'))
    };
    let is_neg_addon = |t: &MorphToken| -> bool {
        matches!(
            t.surface.as_str(),
            "ない" | "なかった" | "なくて" | "なく" | "ません" | "ませんでした" | "ん" | "ねえ" | "ねー" | "ねぇ" | "ず" | "ぬ" | "まい"
        )
    };
    let is_kamo_follow = |t: Option<&MorphToken>| -> bool {
        match t {
            None => true,
            Some(n) => {
                is_punct_or_symbol_str(&n.surface)
                    || matches!(
                        n.surface.as_str(),
                        "ね" | "ねぇ" | "ねー" | "よ" | "な" | "なぁ" | "なー" | "だ" | "です" | "だし" | "だけど"
                            | "じゃん" | "って" | "し" | "けど" | "けれど" | "けれども" | "なんて" | "とか"
                            | "さ" | "ぞ" | "ぜ" | "わ" | "か" | "も" | "なっ"
                    )
            }
        }
    };

    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        // Case 1: Split か + も followed by しれ*/知れ*/しん*/しら* (e.g. か + も + しれない)
        if i + 2 < tokens.len()
            && tokens[i].surface == "か"
            && tokens[i + 1].surface == "も"
            && is_shire_tail(&tokens[i + 2])
        {
            let mut surf = format!("かも{}", tokens[i + 2].surface);
            let mut read = format!("かも{}", tokens[i + 2].reading);
            let mut j = i + 3;
            while j < tokens.len() && is_neg_addon(&tokens[j]) {
                surf.push_str(&tokens[j].surface);
                read.push_str(&tokens[j].reading);
                j += 1;
            }
            out.push(MorphToken {
                surface: surf,
                lemma: "かもしれない".into(),
                pos: "表現".into(),
                sub_pos: "*".into(),
                reading: read,
                ignore: true,
                content: false,
                annotation: false,
            });
            i = j;
            continue;
        }

        // Case 2: かも + しれ*/知れ*/しん*/しら* (+ optional unmerged negative tail like ねえ/ねー/ない)
        if tokens[i].surface == "かも" && i + 1 < tokens.len() && is_shire_tail(&tokens[i + 1]) {
            let mut surf = format!("かも{}", tokens[i + 1].surface);
            let mut read = format!("かも{}", tokens[i + 1].reading);
            let mut j = i + 2;
            while j < tokens.len() && is_neg_addon(&tokens[j]) {
                surf.push_str(&tokens[j].surface);
                read.push_str(&tokens[j].reading);
                j += 1;
            }
            out.push(MorphToken {
                surface: surf,
                lemma: "かもしれない".into(),
                pos: "表現".into(),
                sub_pos: "*".into(),
                reading: read,
                ignore: true,
                content: false,
                annotation: false,
            });
            i = j;
            continue;
        }

        // Case 3: Standalone grammar かも mis-tagged as 名詞 ("鴨 = duck")
        if tokens[i].surface == "かも" && tokens[i].pos == "名詞" {
            let prev = out.last();
            let next = tokens.get(i + 1);
            let after_pred_or_clause = prev.map_or(false, |p| {
                matches!(p.pos.as_str(), "動詞" | "形容詞" | "助動詞" | "副詞")
                    || matches!(p.surface.as_str(), "の" | "ん" | "そう" | "こう" | "ああ" | "どう" | "な" | "だ" | "った")
            });
            if after_pred_or_clause || is_kamo_follow(next) {
                out.push(MorphToken {
                    surface: "かも".into(),
                    lemma: "かも".into(),
                    pos: "助詞".into(),
                    sub_pos: "副助詞".into(),
                    reading: "かも".into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
                i += 1;
                continue;
            }
        }

        // Case 4: Split standalone grammar `か` + `も` after predicate/demonstrative (e.g. `そうかも`, `そうかもね`, `いいかも`)
        if i + 1 < tokens.len() && tokens[i].surface == "か" && tokens[i + 1].surface == "も" {
            let prev = out.last();
            let next = tokens.get(i + 2);
            let after_pred_or_clause = prev.map_or(false, |p| {
                matches!(p.pos.as_str(), "動詞" | "形容詞" | "助動詞" | "副詞")
                    || matches!(p.surface.as_str(), "の" | "ん" | "そう" | "こう" | "ああ" | "どう" | "な" | "だ" | "った")
            });
            if after_pred_or_clause && is_kamo_follow(next) {
                out.push(MorphToken {
                    surface: "かも".into(),
                    lemma: "かも".into(),
                    pos: "助詞".into(),
                    sub_pos: "副助詞".into(),
                    reading: "かも".into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
                i += 2;
                continue;
            }
        }

        out.push(tokens[i].clone());
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn test_systemic_kana_and_lexical_parser_fixes() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let sudachi_dic = root.join("data/sudachi/system_full.dic");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !sudachi_dic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_sudachi(&sudachi_dic).expect("load sudachi");
        let dict = LocalJmDict::load_from_file(&jmdict_path).expect("load jmdict");

        let cases = [
            "（鬼）待て　何かにおう。",
            "かしこまりました。",
            "初めまして",
            "はじめまして。",
            "いいにおいがする。",
            "変なにおいだ。",
            "彼にあう。",
            "学校にいく。",
            "すごくにぎやかだね。",
            "もったいないな。",
            "申し訳ない。",
            "仕方ないよ。",
            "うらやましい。",
            "はずかしいよ。",
            "死なせない。",
            "クソッ…。ほっとけるわけねえだろ。",
            "ほっとけないよ。",
            "ほっといてくれ。",
            "殺されない。",
            "食べさせられなかった。",
            "行きたくない。",
            "待ってなかった。",
            "アハハハハッ！エッヘヘ、オホー！",
            "１つと６月にまっ…",
        ];
        for s in cases {
            let toks = morph.tokenize_line(s, Some(&dict));
            let summary: Vec<String> = toks
                .iter()
                .map(|t| format!("{}[{}|{}|ign={}]", t.surface, t.lemma, t.pos, if t.ignore { 1 } else { 0 }))
                .collect();
            println!("{} => {}", s, summary.join(" "));
        }

        let t1 = morph.tokenize_line("（鬼）待て　何かにおう。", Some(&dict));
        assert!(t1.iter().any(|t| t.surface == "におう" && t.lemma == "匂う"), "Expected におう[匂う], got {:?}", t1);

        let t2 = morph.tokenize_line("かしこまりました。", Some(&dict));
        assert!(t2.iter().any(|t| t.surface == "かしこまりました" && (t.lemma == "かしこまる" || t.lemma == "畏まる")), "Expected かしこまりました, got {:?}", t2);

        let t3 = morph.tokenize_line("初めまして", Some(&dict));
        assert!(t3.iter().any(|t| t.surface == "初めまして" && t.lemma == "初めまして"), "Expected 初めまして, got {:?}", t3);

        let t4 = morph.tokenize_line("彼にあう。", Some(&dict));
        assert!(t4.iter().any(|t| t.surface == "に") && t4.iter().any(|t| t.surface == "あう"), "Must NOT false-merge 彼にあう: {:?}", t4);

        // Causative + passive + potential + negative verb integrity (never split せない off 死な!)
        let t5 = morph.tokenize_line("死なせない。", Some(&dict));
        assert!(t5.iter().any(|t| t.surface == "死なせない" && t.lemma == "死ぬ"), "Expected 死なせない[死ぬ], got {:?}", t5);
        assert!(!t5.iter().any(|t| t.surface == "せない"), "Must NOT emit standalone せない: {:?}", t5);

        let t6 = morph.tokenize_line("クソッ…。ほっとけるわけねえだろ。", Some(&dict));
        assert!(t6.iter().any(|t| t.surface == "ほっとける" && (t.lemma == "ほっとく" || t.lemma == "放っとく")), "Expected ほっとける[ほっとく], got {:?}", t6);
        assert!(!t6.iter().any(|t| t.lemma == "わける"), "Must NOT mis-parse わけねえ as 分ける: {:?}", t6);

        let t7 = morph.tokenize_line("ほっとけないよ。", Some(&dict));
        assert!(t7.iter().any(|t| t.surface == "ほっとけない" && (t.lemma == "ほっとく" || t.lemma == "放っとく")), "Expected ほっとけない[ほっとく], got {:?}", t7);

        let t8 = morph.tokenize_line("ほっといてくれ。", Some(&dict));
        assert!(t8.iter().any(|t| t.surface == "ほっといて" && (t.lemma == "ほっとく" || t.lemma == "放っとく")), "Expected ほっといて[ほっとく], got {:?}", t8);

        let t9 = morph.tokenize_line("食べさせられなかった。", Some(&dict));
        assert!(t9.iter().any(|t| t.surface == "食べさせられなかった" && t.lemma == "食べる"), "Expected 食べさせられなかった[食べる], got {:?}", t9);

        let t10 = morph.tokenize_line("殺されない。", Some(&dict));
        assert!(t10.iter().any(|t| t.surface == "殺されない" && t.lemma == "殺す"), "Expected 殺されない[殺す], got {:?}", t10);

        // Ignorer checks: laughs, digit+counters, 2-char stutters
        let t11 = morph.tokenize_line("アハハハハッ！エッヘヘ、オホー！", Some(&dict));
        assert!(t11.iter().all(|t| t.ignore), "All laughs should be ignored: {:?}", t11);

        let t12 = morph.tokenize_line("１つと６月にまっ…", Some(&dict));
        assert!(t12.iter().all(|t| t.ignore), "Digit+counters & stutters should be ignored: {:?}", t12);

        // Real anime corpus regression guards + Parser <-> Dictionary parity checks!
        let t_ishi = morph.tokenize_line("石になっちゃったってわけ", Some(&dict));
        assert!(!t_ishi.iter().any(|t| t.lemma == "担う"), "Must NOT steal に into 担う: {:?}", t_ishi);
        assert!(t_ishi.iter().any(|t| t.surface == "石" && t.lemma == "石"), "Expected 石: {:?}", t_ishi);

        let t_uwasa = morph.tokenize_line("（寧々(ねね)）こんなウワサ知ってる？", Some(&dict));
        assert!(t_uwasa.iter().any(|t| t.surface == "ウワサ" && t.lemma == "噂"), "Expected ウワサ[噂], got {:?}", t_uwasa);
        assert!(t_uwasa.iter().any(|t| t.surface == "知ってる" && t.lemma == "知る"), "Expected 知ってる[知る], got {:?}", t_uwasa);
        let d_uwasa = dict.lookup_with_reading("ウワサ", "ウワサ知ってる", "噂", "名詞", "うわさ", None);
        assert_eq!(d_uwasa.first().map(|e| e.word.as_str()), Some("噂"), "Dict must match parser for ウワサ: {:?}", d_uwasa);

        let t_meshi = morph.tokenize_line("メシ食おうぜ", Some(&dict));
        assert!(t_meshi.iter().any(|t| t.surface == "メシ" && t.lemma == "飯"), "Expected メシ[飯], got {:?}", t_meshi);
        let d_meshi = dict.lookup_with_reading("メシ", "メシ食おうぜ", "飯", "名詞", "めし", None);
        assert_eq!(d_meshi.first().map(|e| e.word.as_str()), Some("飯"));

        let t_uru = morph.tokenize_line("うるせぇ", Some(&dict));
        assert!(t_uru.iter().any(|t| t.surface == "うるせぇ" && (t.lemma == "煩い" || t.lemma == "うるさい")), "Expected うるせぇ[煩い/うるさい], got {:?}", t_uru);

        let t_yabe = morph.tokenize_line("ヤベえな", Some(&dict));
        assert!(t_yabe.iter().any(|t| t.surface == "ヤベえ" && t.lemma == "やばい"), "Expected ヤベえ[やばい], got {:?}", t_yabe);

        let t_tachi = morph.tokenize_line("必ず立ち上げる 科学の王国を！", Some(&dict));
        assert!(t_tachi.iter().any(|t| t.surface == "立ち上げる" && t.lemma == "立ち上げる"), "Expected 立ち上げる, got {:?}", t_tachi);

        let t_ookisa = morph.tokenize_line("大きさと呼び方と気持ち悪い", Some(&dict));
        assert!(t_ookisa.iter().any(|t| t.lemma == "大きさ"), "Expected 大きさ: {:?}", t_ookisa);
        assert!(t_ookisa.iter().any(|t| t.lemma == "呼び方"), "Expected 呼び方: {:?}", t_ookisa);
        assert!(t_ookisa.iter().any(|t| t.lemma == "気持ち悪い"), "Expected 気持ち悪い: {:?}", t_ookisa);

        let t_yare = morph.tokenize_line("てめえが何をやれるんだ？", Some(&dict));
        assert!(!t_yare.iter().any(|t| t.lemma == "やれる"), "Expected やれる canonicalized to やる: {:?}", t_yare);
        let d_yare = dict.lookup_with_reading("やれる", "やれるんだ", "やる", "動詞", "やれる", None);
        assert_eq!(d_yare.first().map(|e| e.word.as_str()), Some("やる"), "Dict must return やる not archaic 遣る: {:?}", d_yare);

        let d_izanau = dict.lookup_with_reading("誘う", "誘う", "誘う", "動詞", "いざなう", None);
        assert_eq!(d_izanau.first().map(|e| e.reading.as_str()), Some("いざなう"), "Contextual reading いざなう must win: {:?}", d_izanau);

        // Zero 1-char garbage fallback on unknown katakana (must NOT return 亜 or スペル!)
        let d_ame = dict.lookup_with_reading("アメディサイエンティスト", "アメディサイエンティスト", "アメディサイエンティスト", "名詞", "あめでぃさいえんてぃすと", None);
        assert!(d_ame.is_empty(), "Must NOT hallucinate 亜 for アメディサイエンティスト: {:?}", d_ame);
        let d_sup = dict.lookup_with_reading("スペルド", "スペルド族", "スペルド", "名詞", "すぺるど", None);
        assert!(d_sup.is_empty(), "Must NOT truncate スペル for スペルド: {:?}", d_sup);

        // ImmersionTube + Schoenin's `てん` + Particle sense ranking regression guards!
        let t_ten1 = morph.tokenize_line("てんのかこれ。水溜まりがありますよね。", Some(&dict));
        assert!(!t_ten1.iter().any(|t| t.surface == "てん" && !t.ignore), "Cue-start てんのか must be split/ignored: {:?}", t_ten1);
        let t_ten2 = morph.tokenize_line("られるしてんだろうね。", Some(&dict));
        assert!(!t_ten2.iter().any(|t| t.surface == "てん" && !t.ignore), "してんだろうね must NOT emit noun てん: {:?}", t_ten2);
        let t_tari = morph.tokenize_line("続かないのかなーと思ったりします", Some(&dict));
        assert!(t_tari.iter().any(|t| t.surface == "思ったり" && t.lemma == "思う"), "Expected 思ったり[思う]: {:?}", t_tari);
        let t_igai = morph.tokenize_line("意外と分かってない", Some(&dict));
        assert!(t_igai.iter().any(|t| t.surface == "意外" && t.lemma == "意外"), "Expected 意外 + と: {:?}", t_igai);
        let t_tsum = morph.tokenize_line("つまんなかったの", Some(&dict));
        assert!(t_tsum.iter().any(|t| t.lemma == "つまんない"), "Expected つまんない: {:?}", t_tsum);
        let d_sa = dict.lookup_with_reading("さ", "さ、", "さ", "助詞", "さ", None);
        assert!(d_sa[0].senses[0].pos.iter().any(|p| p.to_ascii_lowercase().contains("particle")), "さ[助詞] sense #1 must be particle, got {:?}", d_sa[0].senses[0]);
        let d_no = dict.lookup_with_reading("の", "の本", "の", "助詞", "の", None);
        assert_eq!(d_no[0].word, "の", "の[助詞] must display の not 乃: {:?}", d_no[0]);
        let d_dake = dict.lookup_with_reading("だけ", "だけの話", "だけ", "助詞", "だけ", None);
        assert_eq!(d_dake[0].word, "だけ", "だけ[助詞] must display だけ not 丈: {:?}", d_dake[0]);
        let d_tshirt = dict.lookup_with_reading("Tシャツ", "Tシャツは買います", "Tシャツ", "名詞", "tしゃつ", None);
        assert!(!d_tshirt.is_empty(), "Tシャツ must match Ｔシャツ in JMdict");
        let d_otayori = dict.lookup_with_reading("お便り", "お便りコーナー", "お便り", "名詞", "おたより", None);
        assert!(!d_otayori.is_empty(), "お便り must resolve via honorific strip to 便り");

        // Negative basic verbs must NEVER be hijacked into homophone nouns (いない!=以内, しない!=市内, きない!=機内!)
        let t_inai = morph.tokenize_line("ここはいる。あ、いない。木の上。", Some(&dict));
        assert!(!t_inai.iter().any(|t| t.lemma == "以内"), "Must NOT turn いない into 以内: {:?}", t_inai);
        assert!(t_inai.iter().any(|t| t.surface == "いない" && t.lemma == "いる" && t.pos == "動詞"), "Expected いない[いる|動詞]: {:?}", t_inai);
        let d_inai = dict.lookup_with_reading("いない", "いない。", "いる", "動詞", "いない", None);
        assert_ne!(d_inai[0].word, "以内", "Dict for いない[いる|動詞] must NOT return 以内: {:?}", d_inai[0]);
        let t_shinai = morph.tokenize_line("何もしない。", Some(&dict));
        assert!(!t_shinai.iter().any(|t| t.lemma == "市内"), "Must NOT turn しない into 市内: {:?}", t_shinai);
        let t_shiten = morph.tokenize_line("ああ、何してんの？", Some(&dict));
        assert!(!t_shiten.iter().any(|t| t.lemma == "支店"), "Must NOT turn 何してんの into 支店: {:?}", t_shiten);
    }

    #[test]
    #[ignore]
    fn audit_real_anime_subtitles() {
        use std::collections::HashMap;
        use std::fs;
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");
        let names = LocalNameDict::load_from_file(&root.join("data/jmnedict-all.json")).ok();
        let media = root.join("media");

        let mut total_lines = 0usize;
        let mut total_content_toks = 0usize;
        let mut no_dict: HashMap<String, (usize, String)> = HashMap::new();
        let mut lemma_mismatch: HashMap<String, (usize, String)> = HashMap::new();
        let mut stranded_non_ign: HashMap<String, (usize, String)> = HashMap::new();
        let mut kana_pair_miss: HashMap<String, (usize, String)> = HashMap::new();
        let mut kanji_pair_miss: HashMap<String, (usize, String)> = HashMap::new();
        let mut suspicious_non_ign: HashMap<String, (usize, String)> = HashMap::new();

        let mut series_dirs: Vec<PathBuf> = fs::read_dir(&media)
            .unwrap()
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.is_dir())
            .collect();
        series_dirs.sort();

        for sdir in series_dirs {
            let sid = sdir.file_name().unwrap().to_string_lossy().to_string();
            let cast_list = crate::kitsunekko::load_series_characters(&media, &sid);
            let cast_set: HashSet<String> = cast_list
                .iter()
                .flat_map(|c| {
                    let mut v = Vec::new();
                    if !c.native.is_empty() {
                        v.push(c.native.clone());
                        for p in c.native.split(|ch: char| ch.is_whitespace() || ch == '・') {
                            if p.chars().count() >= 2 { v.push(p.to_string()); }
                        }
                    }
                    for a in &c.aliases { if !a.is_empty() { v.push(a.clone()); } }
                    v
                })
                .collect();

            let mut srts: Vec<PathBuf> = fs::read_dir(&sdir)
                .unwrap()
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| {
                    p.extension()
                        .and_then(|x| x.to_str())
                        .map(|x| matches!(x.to_ascii_lowercase().as_str(), "srt" | "ass" | "vtt"))
                        .unwrap_or(false)
                })
                .collect();
            srts.sort();
            // Sample up to 2 episodes per series, 140 cues each (~2,500 real anime cues total!)
            for srt in srts.into_iter().take(2) {
                let Ok(raw) = fs::read_to_string(&srt) else { continue };
                let lines: Vec<String> = raw
                    .lines()
                    .map(|l| l.trim())
                    .filter(|l| {
                        !l.is_empty()
                            && !l.chars().all(|c| c.is_ascii_digit())
                            && !l.contains("-->")
                            && !l.starts_with("WEBVTT")
                            && has_japanese_char(l)
                    })
                    .take(160)
                    .map(|s| s.to_string())
                    .collect();

                for line in lines {
                    total_lines += 1;
                    let toks = morph.tokenize_line_full(&line, Some(&dict), names.as_ref(), Some(&cast_set));
                    for (idx, t) in toks.iter().enumerate() {
                        if t.ignore || t.annotation {
                            continue;
                        }
                        total_content_toks += 1;

                        // Context from current token forward
                        let ctx: String = toks[idx..].iter().map(|x| x.surface.as_str()).collect::<String>().chars().take(18).collect();
                        let hits = dict.lookup_with_reading(&t.surface, &ctx, &t.lemma, &t.pos, &t.reading, names.as_ref());
                        if hits.is_empty() {
                            let e = no_dict.entry(format!("{}[{}|{}]", t.surface, t.lemma, t.pos)).or_insert((0, line.clone()));
                            e.0 += 1;
                        } else {
                            let top = &hits[0];
                            let matches_lemma = top.word == t.lemma
                                || top.reading == t.lemma
                                || top.other_forms.iter().any(|f| f.word == t.lemma || f.reading == t.lemma)
                                || top.word == t.surface
                                || top.reading == t.surface;
                            if !matches_lemma {
                                let k = format!("{}[L={}|P={}] != D[{}({})]", t.surface, t.lemma, t.pos, top.word, top.reading);
                                let e = lemma_mismatch.entry(k).or_insert((0, line.clone()));
                                e.0 += 1;
                            }
                        }

                        // Check suspicious stranded/fragment non-ignored tokens
                        if t.surface.ends_with('っ') || t.surface.ends_with('ッ')
                            || matches!(t.surface.as_str(), "ねえ"|"ねぇ"|"ねー"|"なきゃ"|"なくちゃ"|"ちゃった"|"じゃった"|"ちまった"|"てる"|"てた"|"とく"|"とけ"|"ちゃう"|"じゃう"|"すぎる"|"すぎ"|"にくい"|"やすい"|"せない"|"れない"|"られない"|"させない"|"たくない"|"てない"|"くない")
                            || (t.pos == "名詞" && !dict.has_exact_word(&t.lemma) && !dict.has_exact_word(&t.surface))
                        {
                            let k = format!("{}[L={}|P={}|sub={}]", t.surface, t.lemma, t.pos, t.sub_pos);
                            let e = suspicious_non_ign.entry(k).or_insert((0, line.clone()));
                            e.0 += 1;
                        }

                        // Check adjacent pairs that form an exact JMdict entry (possible missed merge!)
                        if idx + 1 < toks.len() {
                            let n = &toks[idx + 1];
                            if !n.annotation && has_japanese_char(&n.surface) && !is_punct_or_symbol_str(&n.surface) {
                                let pair = format!("{}{}", t.surface, n.surface);
                                let plen = pair.chars().count();
                                if (3..=8).contains(&plen) {
                                    if is_pure_hiragana(&pair) && dict.has_exact_word(&pair) && t.pos != "助詞" && n.pos != "助詞" {
                                        let k = format!("{} + {} => {}", t.surface, n.surface, pair);
                                        let e = kana_pair_miss.entry(k).or_insert((0, line.clone()));
                                        e.0 += 1;
                                    } else if has_kanji_or_kata(&pair) && dict.has_exact_word(&pair)
                                        && !matches!(t.pos.as_str(), "助詞" | "助動詞" | "接続詞" | "感動詞")
                                        && !matches!(n.pos.as_str(), "助詞" | "助動詞" | "接続詞" | "感動詞")
                                    {
                                        let k = format!("{}[{}] + {}[{}] => {}", t.surface, t.pos, n.surface, n.pos, pair);
                                        let e = kanji_pair_miss.entry(k).or_insert((0, line.clone()));
                                        e.0 += 1;
                                    }
                                }
                            }
                        }

                        // Check stranded verbal auxiliaries immediately after a verb/adj
                        if idx > 0 {
                            let p = &toks[idx - 1];
                            if matches!(p.pos.as_str(), "動詞" | "形容詞") && !p.annotation
                                && (matches!(t.lemma.as_str(), "すぎる" | "過ぎる" | "やすい" | "易い" | "にくい" | "難い" | "つらい" | "づらい" | "だす" | "出す" | "はじめる" | "始める" | "おわる" | "終わる" | "つづける" | "続ける" | "きる" | "切る" | "こむ" | "込む" | "あう" | "合う" | "なおす" | "直す" | "かける" | "掛ける" | "とる" | "取る" | "みる" | "見る" | "おく" | "置く" | "いく" | "行く" | "くる" | "来る")
                                    || matches!(t.surface.as_str(), "ねえ" | "ねぇ" | "ねー" | "きゃ" | "なきゃ" | "なくちゃ" | "ちゃ" | "じゃ" | "ん"))
                            {
                                let k = format!("{}[{}] + {}[L={}|P={}]", p.surface, p.pos, t.surface, t.lemma, t.pos);
                                let e = stranded_non_ign.entry(k).or_insert((0, line.clone()));
                                e.0 += 1;
                            }
                        }
                    }
                }
            }
        }

        let dump = |title: &str, m: HashMap<String, (usize, String)>, lim: usize| {
            let mut v: Vec<(String, usize, String)> = m.into_iter().map(|(k, (c, ex))| (k, c, ex)).collect();
            v.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            println!("\n=== {} (unique={}, total_occ={}) ===", title, v.len(), v.iter().map(|x| x.1).sum::<usize>());
            for (k, c, ex) in v.into_iter().take(lim) {
                println!("  {:3}x  {}   |  {}", c, k, ex);
            }
        };
        println!("AUDITED {} subtitle lines, {} non-ignored tokens across media/", total_lines, total_content_toks);
        dump("1. NO_DICT_HIT", no_dict, 40);
        dump("2. PARSER_VS_DICT_MISMATCH", lemma_mismatch, 50);
        dump("3. SUSPICIOUS_NON_IGNORED", suspicious_non_ign, 50);
        dump("4. KANA_PAIR_IN_JMDICT", kana_pair_miss, 40);
        dump("5. KANJI_PAIR_IN_JMDICT", kanji_pair_miss, 40);
        dump("6. PREDICATE_FOLLOW_NON_IGN", stranded_non_ign, 35);
    }

    #[test]
    #[ignore]
    fn audit_immersiontube_subtitles() {
        use std::collections::HashMap;
        use std::fs;
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");
        let names = LocalNameDict::load_from_file(&root.join("data/jmnedict-all.json")).ok();
        let yt_dir = root.join("data/yt_subs");

        let mut vtts: Vec<PathBuf> = fs::read_dir(&yt_dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.extension().and_then(|x| x.to_str()) == Some("vtt"))
            .collect();
        vtts.sort();
        // Deterministic pseudo-random shuffle across all 115 ImmersionTube VTTs (xorshift64)
        let mut seed: u64 = 0x5A96_070B_E123_4567;
        let mut next_rand = || -> usize {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            seed as usize
        };
        for i in (1..vtts.len()).rev() {
            let j = next_rand() % (i + 1);
            vtts.swap(i, j);
        }

        let mut total_videos = 0usize;
        let mut total_lines = 0usize;
        let mut total_content_toks = 0usize;
        let mut no_dict: HashMap<String, (usize, String)> = HashMap::new();
        let mut lemma_mismatch: HashMap<String, (usize, String)> = HashMap::new();
        let mut stranded_non_ign: HashMap<String, (usize, String)> = HashMap::new();
        let mut kana_pair_miss: HashMap<String, (usize, String)> = HashMap::new();
        let mut kanji_pair_miss: HashMap<String, (usize, String)> = HashMap::new();
        let mut suspicious_non_ign: HashMap<String, (usize, String)> = HashMap::new();
        let mut grammar_pos_mismatch: HashMap<String, (usize, String)> = HashMap::new();

        // Sample 32 random ImmersionTube videos, up to 110 evenly-spread cues each (~3,200 real YouTube cues!)
        for vtt in vtts.into_iter().take(32) {
            let Ok(cues) = crate::subs::load_subtitles(&vtt) else { continue };
            let jp_cues: Vec<String> = cues
                .into_iter()
                .map(|c| c.text.trim().to_string())
                .filter(|t| has_japanese_char(t))
                .collect();
            if jp_cues.is_empty() {
                continue;
            }
            total_videos += 1;
            let step = (jp_cues.len() / 110).max(1);
            for line in jp_cues.into_iter().step_by(step).take(110) {
                total_lines += 1;
                let toks = morph.tokenize_line_full(&line, Some(&dict), names.as_ref(), None);
                for (idx, t) in toks.iter().enumerate() {
                    if t.annotation {
                        continue;
                    }
                    let ctx: String = toks[idx..].iter().map(|x| x.surface.as_str()).collect::<String>().chars().take(18).collect();
                    // Also audit ignored particles (助詞) to make sure grammar lookups return the particle sense, not -ness!
                    if t.ignore {
                        if t.pos == "助詞" && !t.surface.trim().is_empty() && has_japanese_char(&t.surface) {
                            let hits = dict.lookup_with_reading(&t.surface, &ctx, &t.lemma, &t.pos, &t.reading, names.as_ref());
                            if let Some(top) = hits.first() {
                                let sense0_is_prt = top.senses.first().map_or(false, |s| {
                                    s.pos.iter().any(|p| {
                                        let pl = p.to_ascii_lowercase();
                                        pl.contains("particle") || pl.contains("conjunction") || pl.contains("expression") || pl.contains("auxiliary") || pl.contains("interjection")
                                    })
                                });
                                let bad_kanji_head = is_pure_hiragana(&t.surface) && has_kanji_or_kata(&top.word);
                                if !sense0_is_prt || bad_kanji_head {
                                    let def0 = top.senses.first().and_then(|s| s.defs.first()).cloned().unwrap_or_default();
                                    let k = format!("{}[助詞] -> {}({}) [{}]", t.surface, top.word, top.reading, def0);
                                    let e = grammar_pos_mismatch.entry(k).or_insert((0, line.clone()));
                                    e.0 += 1;
                                }
                            }
                        }
                        continue;
                    }
                    total_content_toks += 1;

                    let hits = dict.lookup_with_reading(&t.surface, &ctx, &t.lemma, &t.pos, &t.reading, names.as_ref());
                    if hits.is_empty() {
                        let e = no_dict.entry(format!("{}[{}|{}]", t.surface, t.lemma, t.pos)).or_insert((0, line.clone()));
                        e.0 += 1;
                    } else {
                        let top = &hits[0];
                        let matches_lemma = top.word == t.lemma
                            || top.reading == t.lemma
                            || top.other_forms.iter().any(|f| f.word == t.lemma || f.reading == t.lemma)
                            || top.word == t.surface
                            || top.reading == t.surface;
                        if !matches_lemma {
                            let k = format!("{}[L={}|P={}] != D[{}({})]", t.surface, t.lemma, t.pos, top.word, top.reading);
                            let e = lemma_mismatch.entry(k).or_insert((0, line.clone()));
                            e.0 += 1;
                        }
                    }

                    if t.surface.ends_with('っ') || t.surface.ends_with('ッ')
                        || matches!(t.surface.as_str(), "ねえ"|"ねぇ"|"ねー"|"なきゃ"|"なくちゃ"|"ちゃった"|"じゃった"|"ちまった"|"てる"|"てた"|"とく"|"とけ"|"ちゃう"|"じゃう"|"すぎる"|"すぎ"|"にくい"|"やすい"|"せない"|"れない"|"られない"|"させない"|"たくない"|"てない"|"くない")
                        || (t.pos == "名詞" && !dict.has_exact_word_flex(&t.lemma) && !dict.has_exact_word_flex(&t.surface))
                    {
                        let k = format!("{}[L={}|P={}|sub={}]", t.surface, t.lemma, t.pos, t.sub_pos);
                        let e = suspicious_non_ign.entry(k).or_insert((0, line.clone()));
                        e.0 += 1;
                    }

                    if idx + 1 < toks.len() {
                        let n = &toks[idx + 1];
                        if !n.annotation && has_japanese_char(&n.surface) && !is_punct_or_symbol_str(&n.surface) {
                            let pair = format!("{}{}", t.surface, n.surface);
                            let plen = pair.chars().count();
                            if (3..=8).contains(&plen) {
                                if is_pure_hiragana(&pair) && dict.has_exact_word(&pair) && t.pos != "助詞" && n.pos != "助詞" {
                                    let k = format!("{} + {} => {}", t.surface, n.surface, pair);
                                    let e = kana_pair_miss.entry(k).or_insert((0, line.clone()));
                                    e.0 += 1;
                                } else if has_kanji_or_kata(&pair) && dict.has_exact_word(&pair)
                                    && !matches!(t.pos.as_str(), "助詞" | "助動詞" | "接続詞" | "感動詞")
                                    && !matches!(n.pos.as_str(), "助詞" | "助動詞" | "接続詞" | "感動詞")
                                {
                                    let k = format!("{}[{}] + {}[{}] => {}", t.surface, t.pos, n.surface, n.pos, pair);
                                    let e = kanji_pair_miss.entry(k).or_insert((0, line.clone()));
                                    e.0 += 1;
                                }
                            }
                        }
                    }

                    if idx > 0 {
                        let p = &toks[idx - 1];
                        if matches!(p.pos.as_str(), "動詞" | "形容詞") && !p.annotation
                            && (matches!(t.lemma.as_str(), "すぎる" | "過ぎる" | "やすい" | "易い" | "にくい" | "難い" | "つらい" | "づらい" | "だす" | "出す" | "はじめる" | "始める" | "おわる" | "終わる" | "つづける" | "続ける" | "きる" | "切る" | "こむ" | "込む" | "あう" | "合う" | "なおす" | "直す" | "かける" | "掛ける" | "とる" | "取る" | "みる" | "見る" | "おく" | "置く" | "いく" | "行く" | "くる" | "来る")
                                || matches!(t.surface.as_str(), "ねえ" | "ねぇ" | "ねー" | "きゃ" | "なきゃ" | "なくちゃ" | "ちゃ" | "じゃ" | "ん"))
                        {
                            let k = format!("{}[{}] + {}[L={}|P={}]", p.surface, p.pos, t.surface, t.lemma, t.pos);
                            let e = stranded_non_ign.entry(k).or_insert((0, line.clone()));
                            e.0 += 1;
                        }
                    }
                }
            }
        }

        let dump = |title: &str, m: HashMap<String, (usize, String)>, lim: usize| {
            let mut v: Vec<(String, usize, String)> = m.into_iter().map(|(k, (c, ex))| (k, c, ex)).collect();
            v.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
            println!("\n=== {} (unique={}, total_occ={}) ===", title, v.len(), v.iter().map(|x| x.1).sum::<usize>());
            for (k, c, ex) in v.into_iter().take(lim) {
                println!("  {:3}x  {}   |  {}", c, k, ex);
            }
        };
        println!("AUDITED {} ImmersionTube videos, {} lines, {} non-ignored tokens across data/yt_subs/", total_videos, total_lines, total_content_toks);
        dump("1. NO_DICT_HIT", no_dict, 35);
        dump("2. PARSER_VS_DICT_MISMATCH", lemma_mismatch, 50);
        dump("3. SUSPICIOUS_NON_IGNORED", suspicious_non_ign, 50);
        dump("4. KANA_PAIR_IN_JMDICT", kana_pair_miss, 35);
        dump("5. KANJI_PAIR_IN_JMDICT", kanji_pair_miss, 35);
        dump("6. PREDICATE_FOLLOW_NON_IGN", stranded_non_ign, 35);
        dump("7. PARTICLE_DICT_POS_MISMATCH", grammar_pos_mismatch, 25);
    }

    #[test]
    fn test_nominalized_masu_stem_nouns_not_collapsed_to_verbs() {
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let sudachi_dic = root.join("data/sudachi/system_full.dic");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !sudachi_dic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_sudachi(&sudachi_dic).expect("load sudachi");
        let dict = LocalJmDict::load_from_file(&jmdict_path).expect("load jmdict");

        // 1. 光栄の至りです -> 至り (Noun: utmost/height of), NOT 至る (to arrive at)!
        let t1 = morph.tokenize_line("光栄の至りです。", Some(&dict));
        assert!(
            t1.iter().any(|t| t.surface == "至り" && t.lemma == "至り" && t.pos == "名詞"),
            "Expected 至り[名詞], got: {:?}",
            t1
        );
        let d1 = dict.lookup_with_reading("至り", "光栄の至りです。", "至り", "名詞", "いたり", None);
        assert_eq!(d1.first().map(|e| e.word.as_str()), Some("至り"), "Dict #1 should be 至り: {:?}", d1.first());
        let d1_direct = dict.lookup("至り", "至り", "", "", None);
        assert_eq!(d1_direct.first().map(|e| e.word.as_str()), Some("至り"), "Direct lookup 至り should be #1: {:?}", d1_direct.first());

        // 2. Continuative verb 結論に至り、解散した -> STILL verb 至る!
        let t2 = morph.tokenize_line("結論に至り、解散した。", Some(&dict));
        assert!(
            t2.iter().any(|t| t.surface == "至り" && t.lemma == "至る" && t.pos == "動詞"),
            "Expected continuative verb 至る, got: {:?}",
            t2
        );

        // 3. Other lexicalized nominalized nouns stay nouns (祭り, 怒り, 答え, 代わり)
        for (line, surf) in [
            ("今日は祭りだ。", "祭り"),
            ("怒りを感じる。", "怒り"),
            ("これが答えです。", "答え"),
            ("代わりに僕がやる。", "代わり"),
        ] {
            let toks = morph.tokenize_line(line, Some(&dict));
            assert!(
                toks.iter().any(|t| t.surface == surf && t.lemma == surf && t.pos == "名詞"),
                "Expected {}[名詞] in {:?}, got: {:?}",
                surf,
                line,
                toks
            );
        }
    }

    #[test]
    fn test_contextual_dictionary_and_colloquial_contractions() {
        use crate::dict::{FreqStore, LookupContext};
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let sudachi_dic = root.join("data/sudachi/system_full.dic");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !sudachi_dic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_sudachi(&sudachi_dic).expect("load sudachi");
        let dict = LocalJmDict::load_from_file(&jmdict_path).expect("load jmdict");
        let freq = FreqStore::load_from_dir(&root.join("data/freq"));

        // 1. User's exact Elden Ring screenshot sentence:
        //    `違いがよくわかんねえところではござい`
        let toks = morph.tokenize_line("違いがよくわかんねえところではござい", Some(&dict));
        println!("Screenshot tokens: {:?}", toks.iter().map(|t| format!("{}[{}|{}|ign={}]", t.surface, t.lemma, t.pos, t.ignore as u8)).collect::<Vec<_>>());
        assert!(
            toks.iter().any(|t| t.surface == "わかんねえ" && t.lemma == "分かる" && t.pos == "動詞"),
            "Expected わかんねえ[分かる|動詞], got: {:?}",
            toks
        );
        assert!(
            !toks.iter().any(|t| t.surface == "わかん"),
            "Must NOT leave stranded わかん: {:?}",
            toks
        );
        assert!(
            toks.iter().any(|t| t.surface == "ござい" && t.lemma == "ござる" && t.ignore),
            "Expected cue-end ござい to be ignored ござる, got: {:?}",
            toks
        );

        // Also test small-e spelling `わかんねぇ` and `知らねえ` / `やんねえ`
        let toks2 = morph.tokenize_line("違いがよくわかんねぇところではござい", Some(&dict));
        assert!(
            toks2.iter().any(|t| t.surface == "わかんねぇ" && t.lemma == "分かる"),
            "Expected わかんねぇ[分かる], got: {:?}",
            toks2
        );
        let toks3 = morph.tokenize_line("そんなの知らねえよ。やんねえ。", Some(&dict));
        assert!(
            toks3.iter().any(|t| t.surface == "知らねえ" && t.lemma == "知る"),
            "Expected 知らねえ[知る], got: {:?}",
            toks3
        );
        assert!(
            toks3.iter().any(|t| t.surface == "やんねえ" && t.lemma == "やる"),
            "Expected やんねえ[やる], got: {:?}",
            toks3
        );

        // 2. `する` MUST NEVER bring up random unrelated words (刷る/擦る/掏る/剃る/下/舌/市内/仕様/仕手/城/白)!
        let bad_suru_words = ["刷る", "摺る", "擦る", "擂る", "掏る", "剃る", "下", "舌", "市内", "竹刀", "仕様", "使用", "私用", "仕手", "為手", "城", "白", "死", "市"];

        // 2a. Conjugated forms of `する` (`した`, `して`, `しない`, `しよう`, `しろ`, `してる`, `し`)
        for (surf, before, after) in [
            ("した", "昨日それを", "んだよ"),
            ("して", "ちゃんとそれを", "いる"),
            ("しない", "何も", "よ"),
            ("しよう", "どう", "かな"),
            ("しろ", "早くそれを", "！"),
            ("してる", "ゲームを", "ところ"),
            ("し", "準備を", "ます"),
        ] {
            let sent = format!("{}{}{}", before, surf, after);
            let res = dict.lookup_contextual(
                &LookupContext {
                    surface: surf,
                    lemma: "する",
                    pos: "動詞",
                    sub_pos: "自立",
                    reading: surf,
                    before,
                    after,
                    sentence: &sent,
                    ctx: &format!("{}{}", surf, after),
                    title: "",
                },
                Some(&freq),
                None,
            );
            assert!(!res.entries.is_empty(), "No entries for {}", surf);
            assert_eq!(res.entries[0].word, "する", "Top entry for {} must be する, got {:?}", surf, res.entries[0].word);
            for e in &res.entries {
                assert!(
                    !bad_suru_words.contains(&e.word.as_str()),
                    "Unrelated homophone `{}` leaked into lookup for `{}` in `{}`: {:?}",
                    e.word,
                    surf,
                    sent,
                    res.entries.iter().map(|x| &x.word).collect::<Vec<_>>()
                );
            }
        }

        // 2b. Bare `する` in `いいにおいがする` -> Sense #1 MUST be "to be sensed (smell/noise)" and ZERO 刷る/擦る/掏る/剃る!
        let res_smell = dict.lookup_contextual(
            &LookupContext {
                surface: "する",
                lemma: "する",
                pos: "動詞",
                sub_pos: "自立",
                reading: "する",
                before: "いいにおいが",
                after: "。",
                sentence: "いいにおいがする。",
                ctx: "する。",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert_eq!(res_smell.entries[0].word, "する");
        assert!(
            res_smell.entries.iter().all(|e| !bad_suru_words.contains(&e.word.as_str())),
            "いいにおいがする leaked random suru homophones: {:?}",
            res_smell.entries.iter().map(|x| &x.word).collect::<Vec<_>>()
        );
        let smell_s0 = res_smell.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            smell_s0.contains("sensed") || smell_s0.contains("smell") || smell_s0.contains("noise"),
            "いいにおいがする sense #0 should be 'to be sensed', got: {}",
            smell_s0
        );

        // 2c. Bare `する` in `爆発するよね` -> detects compound `爆発する`, ZERO 刷る/擦る/掏る/剃る!
        let res_baku = dict.lookup_contextual(
            &LookupContext {
                surface: "する",
                lemma: "する",
                pos: "動詞",
                sub_pos: "自立",
                reading: "する",
                before: "これ大丈夫？爆発",
                after: "よね。",
                sentence: "これ大丈夫？爆発するよね。",
                ctx: "するよね。",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert_eq!(res_baku.matched_phrase.as_deref(), Some("爆発する"), "Expected matched_phrase 爆発する");
        assert!(
            res_baku.entries.iter().all(|e| !bad_suru_words.contains(&e.word.as_str())),
            "爆発する leaked random suru homophones: {:?}",
            res_baku.entries.iter().map(|x| &x.word).collect::<Vec<_>>()
        );

        // 2d. Bare `する` in `青にする` -> Sense #1 is decide/choose/make into, ZERO 刷る/擦る/掏る/剃る!
        let res_choose = dict.lookup_contextual(
            &LookupContext {
                surface: "する",
                lemma: "する",
                pos: "動詞",
                sub_pos: "自立",
                reading: "する",
                before: "青に",
                after: "よ。",
                sentence: "青にするよ。",
                ctx: "するよ。",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert_eq!(res_choose.entries[0].word, "する");
        assert!(res_choose.entries.len() == 1, "青にする should prune all non-為る homophones, got {:?}", res_choose.entries.iter().map(|x| &x.word).collect::<Vec<_>>());
        let choose_s0 = res_choose.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            choose_s0.contains("decide") || choose_s0.contains("choose") || choose_s0.contains("make") || choose_s0.contains("judge"),
            "青にする sense #0 should be decide/make/judge, got: {}",
            choose_s0
        );

        // 2e. Bare `する` in `1000円する` -> Sense #1 is "to cost"
        let res_cost = dict.lookup_contextual(
            &LookupContext {
                surface: "する",
                lemma: "する",
                pos: "動詞",
                sub_pos: "自立",
                reading: "する",
                before: "これ1000円",
                after: "のか。",
                sentence: "これ1000円するのか。",
                ctx: "するのか。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let cost_s0 = res_cost.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(cost_s0.contains("cost") || cost_s0.contains("worth"), "1000円する sense #0 should be cost, got: {}", cost_s0);

        // 2f. Explicit printing cue `名刺を刷る` / `紙をする` STILL allows 刷る!
        let res_print = dict.lookup_contextual(
            &LookupContext {
                surface: "する",
                lemma: "する",
                pos: "動詞",
                sub_pos: "自立",
                reading: "する",
                before: "名刺を",
                after: "",
                sentence: "名刺をする",
                ctx: "する",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(
            res_print.entries.iter().any(|e| e.word == "刷る"),
            "With explicit cue 名刺を, 刷る should be allowed: {:?}",
            res_print.entries.iter().map(|x| &x.word).collect::<Vec<_>>()
        );

        // 3. Verb conjugation-class disambiguation (`きる`: きて -> 着る not 切る, きって -> 切る not 着る; `いる`: いらない -> 要る not 居る)
        let res_kite = dict.lookup_contextual(
            &LookupContext {
                surface: "きて",
                lemma: "きる",
                pos: "動詞",
                sub_pos: "自立",
                reading: "きて",
                before: "服を",
                after: "いる",
                sentence: "服をきている",
                ctx: "きている",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(res_kite.entries.iter().all(|e| e.word != "切る"), "きて must NEVER return 切る (v5r): {:?}", res_kite.entries.iter().map(|x| &x.word).collect::<Vec<_>>());

        let res_kitte = dict.lookup_contextual(
            &LookupContext {
                surface: "きって",
                lemma: "きる",
                pos: "動詞",
                sub_pos: "自立",
                reading: "きって",
                before: "紙を",
                after: "ください",
                sentence: "紙をきってください",
                ctx: "きってください",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(res_kitte.entries.iter().all(|e| e.word != "着る"), "きって must NEVER return 着る (v1): {:?}", res_kitte.entries.iter().map(|x| &x.word).collect::<Vec<_>>());

        // 4. Contextual sense promotion on `ところ` (`わかんねえところでは`) -> NOT physical "place; spot" and ZERO `野老`!
        let res_tokoro = dict.lookup_contextual(
            &LookupContext {
                surface: "ところ",
                lemma: "ところ",
                pos: "名詞",
                sub_pos: "非自立",
                reading: "ところ",
                before: "違いがよくわかんねえ",
                after: "ではござい",
                sentence: "違いがよくわかんねえところではござい",
                ctx: "ところではござい",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(res_tokoro.entries.iter().all(|e| e.word != "野老"), "ところ must NOT return 野老: {:?}", res_tokoro.entries.iter().map(|x| &x.word).collect::<Vec<_>>());
        let tokoro_s0 = res_tokoro.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            !tokoro_s0.starts_with("place; spot"),
            "わかんねえところ should promote abstract aspect/point sense over 'place; spot', got: {}",
            tokoro_s0
        );

        // 5. Parser & Dictionary Agreement: hovering `回した` (parsed lemma `回す`) in `陰で手を回したんだよ。`
        //    MUST keep `回す` at index 0 (never hijacked by multi-word idiom `手を回す`), while still keeping
        //    `手を回す` available as a secondary entry!
        let res_mawasu = dict.lookup_contextual(
            &LookupContext {
                surface: "回した",
                lemma: "回す",
                pos: "動詞",
                sub_pos: "自立",
                reading: "まわした",
                before: "陰で手を",
                after: "んだよ。",
                sentence: "陰で手を回したんだよ。",
                ctx: "回したんだよ。",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(!res_mawasu.entries.is_empty(), "Expected entries for 回す");
        assert_eq!(
            res_mawasu.entries[0].word, "回す",
            "Dictionary primary entry must agree with parsed lemma 回す, got {:?}",
            res_mawasu.entries.iter().map(|e| &e.word).collect::<Vec<_>>()
        );

        // 5. Contextual reading on `分` (`戦う分には` -> ぶん, `5分` -> ふん)
        let res_bun = dict.lookup_contextual(
            &LookupContext {
                surface: "分",
                lemma: "分",
                pos: "名詞",
                sub_pos: "一般",
                reading: "",
                before: "戦う",
                after: "には困っていない",
                sentence: "戦う分には困っていない",
                ctx: "分には困っていない",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert_eq!(res_bun.entries[0].reading, "ぶん", "戦う分には must read ぶん not ふん: {:?}", res_bun.entries[0]);

        let res_fun = dict.lookup_contextual(
            &LookupContext {
                surface: "分",
                lemma: "分",
                pos: "名詞",
                sub_pos: "接尾",
                reading: "",
                before: "あと5",
                after: "待って",
                sentence: "あと5分待って",
                ctx: "分待って",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert_eq!(res_fun.entries[0].reading, "ふん", "5分 must read ふん: {:?}", res_fun.entries[0]);

        // 6. Auxiliary verb sense promotion after `-te` (`食べてみる` -> "to try", NOT "to look at")
        let res_miru = dict.lookup_contextual(
            &LookupContext {
                surface: "みる",
                lemma: "みる",
                pos: "動詞",
                sub_pos: "非自立",
                reading: "みる",
                before: "食べて",
                after: "よ",
                sentence: "食べてみるよ",
                ctx: "みるよ",
                title: "",
            },
            Some(&freq),
            None,
        );
        let miru_s0 = res_miru.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(miru_s0.contains("try"), "食べてみる sense #0 should be 'to try', got: {}", miru_s0);

        // 7. Bidirectional multi-word expressions (`気にするな` / `気にする`, `声をかける`, `嘘をつく`)
        let res_kini = dict.lookup_contextual(
            &LookupContext {
                surface: "する",
                lemma: "する",
                pos: "動詞",
                sub_pos: "自立",
                reading: "する",
                before: "そんなに気に",
                after: "なよ",
                sentence: "そんなに気にするなよ",
                ctx: "するなよ",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(
            matches!(res_kini.matched_phrase.as_deref(), Some("気にする" | "気にするな"))
                || res_kini.entries.iter().any(|e| matches!(e.word.as_str(), "気にする" | "気にするな")),
            "Expected 気にする/気にするな expression detection, got phrase={:?}, entries={:?}",
            res_kini.matched_phrase,
            res_kini.entries.iter().map(|x| &x.word).collect::<Vec<_>>()
        );
        let res_koe = dict.lookup_contextual(
            &LookupContext {
                surface: "かけた",
                lemma: "かける",
                pos: "動詞",
                sub_pos: "自立",
                reading: "かけた",
                before: "友達に声を",
                after: "。",
                sentence: "友達に声をかけた。",
                ctx: "かけた。",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(
            res_koe.entries.iter().any(|e| e.word == "声をかける"),
            "Expected 声をかける on 声をかけた, got phrase={:?}, entries={:?}",
            res_koe.matched_phrase,
            res_koe.entries.iter().map(|x| &x.word).collect::<Vec<_>>()
        );
        let res_uso = dict.lookup_contextual(
            &LookupContext {
                surface: "ついた",
                lemma: "つく",
                pos: "動詞",
                sub_pos: "自立",
                reading: "ついた",
                before: "彼は嘘を",
                after: "。",
                sentence: "彼は嘘をついた。",
                ctx: "ついた。",
                title: "",
            },
            Some(&freq),
            None,
        );
        assert!(
            res_uso.entries.iter().any(|e| e.word == "嘘をつく"),
            "Expected 嘘をつく on 嘘をついた, got phrase={:?}, entries={:?}",
            res_uso.matched_phrase,
            res_uso.entries.iter().map(|x| &x.word).collect::<Vec<_>>()
        );

        // 8. Pure Statistical Bayesian + Cross-Lingual English Lesk + JMdict Field + Monolingual Lesk WSD (0ms, ZERO LLM!)
        // 8a. `電話を切る` -> "to hang up (the phone)" / "to terminate" beats "to cut"
        let res_phone = dict.lookup_contextual(
            &LookupContext {
                surface: "切る",
                lemma: "切る",
                pos: "動詞",
                sub_pos: "自立",
                reading: "きる",
                before: "電話を",
                after: "。",
                sentence: "電話を切る。",
                ctx: "切る。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let phone_s0 = res_phone.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            phone_s0.contains("phone") || phone_s0.contains("hang up") || phone_s0.contains("terminate"),
            "電話を切る should statistically rank hang-up sense #1, got: {}",
            phone_s0
        );

        // 8b. `電気を切る` -> "to turn off (e.g. the light)" beats "to cut"
        let res_light = dict.lookup_contextual(
            &LookupContext {
                surface: "切る",
                lemma: "切る",
                pos: "動詞",
                sub_pos: "自立",
                reading: "きる",
                before: "部屋の電気を",
                after: "。",
                sentence: "部屋の電気を切る。",
                ctx: "切る。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let light_s0 = res_light.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            light_s0.contains("turn off") || light_s0.contains("light"),
            "電気を切る should statistically rank turn-off sense #1, got: {}",
            light_s0
        );

        // 8c. `切符を切る` -> "to punch (a ticket)" beats "to cut"
        let res_ticket = dict.lookup_contextual(
            &LookupContext {
                surface: "切る",
                lemma: "切る",
                pos: "動詞",
                sub_pos: "自立",
                reading: "きる",
                before: "改札で切符を",
                after: "。",
                sentence: "改札で切符を切る。",
                ctx: "切る。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let ticket_s0 = res_ticket.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            ticket_s0.contains("ticket") || ticket_s0.contains("punch"),
            "切符を切る should statistically rank punch-ticket sense #1, got: {}",
            ticket_s0
        );

        // 8d. `火力` in Elden Ring weapon video -> "firepower" (`mil`) beats "heating power"!
        let res_karyoku = dict.lookup_contextual(
            &LookupContext {
                surface: "火力",
                lemma: "火力",
                pos: "名詞",
                sub_pos: "一般",
                reading: "かりょく",
                before: "全然",
                after: "出ませんみたいな武器ありますので",
                sentence: "全然火力出ませんみたいな武器ありますので",
                ctx: "火力出ませんみたいな武器",
                title: "エルデンリング 武器検証",
            },
            Some(&freq),
            None,
        );
        let karyoku_s0 = res_karyoku.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            karyoku_s0.contains("firepower"),
            "Weapon/gaming 火力 should statistically rank 'firepower' #1, got: {}",
            karyoku_s0
        );

        // 8e. `姿勢`: mental attitude (`素晴らしい姿勢` / `物事に対する姿勢`) vs physical posture (`背筋を伸ばして姿勢を正す`)
        let res_att = dict.lookup_contextual(
            &LookupContext {
                surface: "姿勢",
                lemma: "姿勢",
                pos: "名詞",
                sub_pos: "一般",
                reading: "しせい",
                before: "物事に対する素晴らしい",
                after: "ですね。",
                sentence: "物事に対する素晴らしい姿勢ですね。",
                ctx: "姿勢ですね。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let att_s0 = res_att.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            att_s0.contains("attitude") || att_s0.contains("approach"),
            "物事に対する素晴らしい姿勢 should statistically rank 'attitude; approach; stance' #1, got: {}",
            att_s0
        );

        // `背筋を伸ばして姿勢を正す` detects the JMdict idiom `姿勢を正す` ("to straighten oneself") AND keeps `姿勢` as "posture; pose"!
        let res_posture = dict.lookup_contextual(
            &LookupContext {
                surface: "姿勢",
                lemma: "姿勢",
                pos: "名詞",
                sub_pos: "一般",
                reading: "しせい",
                before: "背筋を伸ばして",
                after: "を正す。",
                sentence: "背筋を伸ばして姿勢を正す。",
                ctx: "姿勢を正す。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let shisei_ent = res_posture.entries.iter().find(|e| e.word == "姿勢").expect("姿勢 entry must be present");
        let posture_s0 = shisei_ent.senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            posture_s0.contains("posture") || posture_s0.contains("pose"),
            "背筋を伸ばして姿勢を正す should statistically keep 'posture; pose' #1 on 姿勢, got: {}",
            posture_s0
        );

        let res_posture2 = dict.lookup_contextual(
            &LookupContext {
                surface: "姿勢",
                lemma: "姿勢",
                pos: "名詞",
                sub_pos: "一般",
                reading: "しせい",
                before: "椅子に座って背筋の",
                after: "が良くなった。",
                sentence: "椅子に座って背筋の姿勢が良くなった。",
                ctx: "姿勢が良くなった。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let posture2_s0 = res_posture2.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            posture2_s0.contains("posture") || posture2_s0.contains("pose"),
            "椅子に座って背筋の姿勢が良くなった should statistically keep 'posture; pose' #1, got: {}",
            posture2_s0
        );

        // 8e2. `対策を取る` -> "to adopt (a method...); to take (a measure, attitude, etc.)" beats "to pick up"!
        let res_toru = dict.lookup_contextual(
            &LookupContext {
                surface: "取る",
                lemma: "取る",
                pos: "動詞",
                sub_pos: "自立",
                reading: "とる",
                before: "しっかり対策を",
                after: "。",
                sentence: "しっかり対策を取る。",
                ctx: "取る。",
                title: "",
            },
            Some(&freq),
            None,
        );
        let toru_s0 = res_toru.entries[0].senses[0].defs.join("; ").to_ascii_lowercase();
        assert!(
            toru_s0.contains("adopt") || toru_s0.contains("measure") || toru_s0.contains("method"),
            "対策を取る should statistically rank 'adopt/measure' #1, got: {}",
            toru_s0
        );

        // 8f. Monolingual Japanese (`国語辞典`) contextual sense ranking!
        let mut mono_shisei = vec!["体の構え。".to_string(), "物事に対する態度。".to_string()];
        crate::dict::LocalMonoDict::rank_senses_contextual(
            "姿勢",
            &mut mono_shisei,
            "物事に対する素晴らしい",
            "ですね。",
            "",
        );
        assert_eq!(mono_shisei[0], "物事に対する態度。", "Mono ranking for 姿勢 failed: {:?}", mono_shisei);

        let mut mono_karyoku = vec!["火の勢い。".to_string(), "火器の威力。".to_string()];
        crate::dict::LocalMonoDict::rank_senses_contextual(
            "火力",
            &mut mono_karyoku,
            "全然",
            "出ませんみたいな武器ありますので",
            "エルデンリング 武器検証",
        );
        assert_eq!(mono_karyoku[0], "火器の威力。", "Mono ranking for 火力 failed: {:?}", mono_karyoku);
    }

    #[test]
    fn test_sudachi_full_and_hiragana_monolingual_fixes() {
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let sudachi_dic = root.join("data/sudachi/system_full.dic");
        let jmdict_path = root.join("data/jmdict-eng.json");
        let mono_path = root.join("data/monolingual-ja.tsv");
        if !sudachi_dic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_sudachi(&sudachi_dic).expect("load sudachi");
        let dict = LocalJmDict::load_from_file(&jmdict_path).expect("load jmdict");

        // 1. `ほれ` in `バイトの時間だろう ほれ` must NOT become `惚れる` ("to fall in love")!
        let t_hore = morph.tokenize_line("バイトの時間だろう ほれ", Some(&dict));
        assert!(
            !t_hore.iter().any(|t| t.lemma == "惚れる"),
            "ほれ must NOT be parsed as 惚れる: {:?}",
            t_hore
        );

        // 2. `はず` and `わけ` must NOT be auto-ignored!
        let t_hazu = morph.tokenize_line("そんなはずはない。わけが分からない。", Some(&dict));
        assert!(
            t_hazu.iter().any(|t| (t.lemma == "はず" || t.lemma == "筈") && !t.ignore),
            "はず must NOT be auto-ignored: {:?}",
            t_hazu
        );
        assert!(
            t_hazu.iter().any(|t| (t.lemma == "わけ" || t.lemma == "訳") && !t.ignore),
            "わけ must NOT be auto-ignored: {:?}",
            t_hazu
        );

        // 3. Sudachi Mode C compounds: 取り憑いた, お祓い, 美少女, 牧瀬紅莉栖!
        let t_okabe = morph.tokenize_line("わぁ 我が右腕に取り憑いた悪霊が！速くお祓いを！", Some(&dict));
        assert!(
            t_okabe.iter().any(|t| t.lemma == "取り憑く" && !t.ignore),
            "Expected 取り憑く: {:?}",
            t_okabe
        );
        assert!(
            t_okabe.iter().any(|t| t.lemma == "お祓い" && !t.ignore),
            "Expected お祓い: {:?}",
            t_okabe
        );
        let t_bishoujo = morph.tokenize_line("否 女より女らしい美少女", Some(&dict));
        assert!(
            t_bishoujo.iter().any(|t| t.lemma == "美少女" && !t.ignore),
            "Expected 美少女: {:?}",
            t_bishoujo
        );
        let series_cast: HashSet<String> = ["牧瀬紅莉栖", "牧瀬", "紅莉栖", "ダル", "まゆり"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let t_kurisu = morph.tokenize_line_full(
            "まゆりもダルも牧瀬紅莉栖も",
            Some(&dict),
            None,
            Some(&series_cast),
        );
        assert!(
            t_kurisu.iter().any(|t| t.surface == "牧瀬紅莉栖" && t.ignore),
            "Expected 牧瀬紅莉栖 as proper noun (ignored): {:?}",
            t_kurisu
        );

        // 4. Hybrid Mode C -> Mode A split: `妖刀五月雨` (not in JMdict) splits into `妖刀` + `五月雨`
        //    while `使い手` (in JMdict) stays whole!
        let t_samidare = morph.tokenize_line("妖刀五月雨は相応しい使い手と感知した時に", Some(&dict));
        assert!(
            t_samidare.iter().any(|t| t.lemma == "使い手"),
            "Expected 使い手 intact: {:?}",
            t_samidare
        );

        // 4b. Compound particle `訳にはいかん` must NEVER merge `は + いかん` into `はいかん` (`配管`)!
        let t_wake = morph.tokenize_line("ただし仲間を売る訳にはいかん", Some(&dict));
        assert!(
            !t_wake.iter().any(|t| t.surface == "はいかん" || t.lemma == "配管"),
            "訳にはいかん must NOT become はいかん/配管: {:?}",
            t_wake
        );

        // 4c. Colloquial clipped emphatic i-adjectives ending in `っ` (`まずっ！`, `すごっ！`, `寒っ！`, `痛っ！`)
        //     must map to the i-adjective (`不味い`/`まずい`, `凄い`, `寒い`, `痛い`), NEVER obscure verbs like `不味る`!
        let t_mazu = morph.tokenize_line("ない まずっ！", Some(&dict));
        assert!(
            t_mazu.iter().any(|t| t.surface == "まずっ" && matches!(t.lemma.as_str(), "まずい" | "不味い") && t.pos == "形容詞"),
            "まずっ！ must parse as i-adjective まずい/不味い, NOT 不味る: {:?}",
            t_mazu
        );
        let t_sugo = morph.tokenize_line("すごっ！ 寒っ！ 痛っ！ やばっ！", Some(&dict));
        assert!(
            t_sugo.iter().any(|t| t.surface == "すごっ" && t.pos == "形容詞")
                && t_sugo.iter().any(|t| t.surface == "寒っ" && t.lemma == "寒い" && t.pos == "形容詞")
                && t_sugo.iter().any(|t| t.surface == "痛っ" && t.lemma == "痛い" && t.pos == "形容詞")
                && t_sugo.iter().any(|t| t.surface == "やばっ" && t.pos == "形容詞"),
            "Expected clipped emphatic i-adjectives to parse cleanly: {:?}",
            t_sugo
        );

        // 4d. Fixed lexical `〜に` conjunctions/adverbs (`ちなみに`, `とっくに`, `めったに`) stay whole,
        //     while ordinary `noun + に` (`学校に行く`) stays split!
        let t_chinami = morph.tokenize_line("ちなみに僕は学校に行く", Some(&dict));
        assert!(
            t_chinami.iter().any(|t| t.surface == "ちなみに" && matches!(t.lemma.as_str(), "ちなみに" | "因みに")),
            "ちなみに must merge into a single token: {:?}",
            t_chinami
        );
        assert!(
            t_chinami.iter().any(|t| t.surface == "学校" && t.lemma == "学校"),
            "学校に行く must keep 学校 separate from に: {:?}",
            t_chinami
        );

        // 5. Monolingual homophone safety: `その` ("that; the") must NOT show `(園、苑)` garden definition!
        if mono_path.exists() {
            let mono = crate::dict::LocalMonoDict::load_from_tsv(&mono_path).expect("load mono");
            let defs = mono.lookup("その", "その").expect("lookup その");
            assert!(
                !defs[0].contains("園") && !defs[0].contains("苑"),
                "その mono def #1 must NOT be (園、苑), got: {:?}",
                defs
            );
            assert!(
                defs[0].contains("指す"),
                "その mono def #1 should define demonstrative 'that', got: {:?}",
                defs
            );
        }

        // 6. General Japanese morphosyntax: Godan imperative (`命令形`) vs bound Ichidan potential stem!
        let t_kuuki = morph.tokenize_line("はっ 空気を読めって言った あんたが？", Some(&dict));
        assert!(
            t_kuuki.iter().any(|t| t.surface == "読め" && t.lemma == "読む"),
            "空気を読めって言った must parse 読め as 読む (imperative), not 読める: {:?}",
            t_kuuki
        );
        let t_hanase = morph.tokenize_line("ちゃんと話せって言った", Some(&dict));
        assert!(
            t_hanase.iter().any(|t| t.surface == "話せ" && t.lemma == "話す"),
            "話せって言った must parse 話せ as 話す (imperative), not 話せる: {:?}",
            t_hanase
        );
        let t_yomeyo = morph.tokenize_line("空気を読めよ", Some(&dict));
        assert!(
            t_yomeyo.iter().any(|t| t.surface == "読め" && t.lemma == "読む")
                && t_yomeyo.iter().any(|t| t.surface == "よ" && t.ignore),
            "空気を読めよ must split into 読め[読む] + よ[終助詞]: {:?}",
            t_yomeyo
        );
        // Real potential Ichidan stems before auxiliaries & genuine transitive Ichidan imperatives MUST stay untouched!
        let t_pot = morph.tokenize_line("漢字が読めないし本が読めて嬉しい", Some(&dict));
        assert!(
            t_pot.iter().any(|t| t.surface == "読めない" && t.lemma == "読める")
                && t_pot.iter().any(|t| t.surface == "読めて" && t.lemma == "読める"),
            "Real potential verbs 読めない/読めて must remain 読める: {:?}",
            t_pot
        );

        // 7. Particle-theft shield across multi-token conjugated predicates (`に + なっている` != `担う`, `も + してない` != `燃やす`!)
        let t_ninatte = morph.tokenize_line("何であんたとこんな事になっているのよ", Some(&dict));
        assert!(
            !t_ninatte.iter().any(|t| t.lemma == "担う")
                && t_ninatte.iter().any(|t| t.surface == "に" && t.pos == "助詞")
                && t_ninatte.iter().any(|t| matches!(t.lemma.as_str(), "なる" | "成る")),
            "事になっている must NOT steal に into 担う: {:?}",
            t_ninatte
        );
        let t_ninatteru = morph.tokenize_line("こんな事になってる", Some(&dict));
        assert!(
            !t_ninatteru.iter().any(|t| t.lemma == "担う")
                && t_ninatteru.iter().any(|t| t.surface == "に" && t.pos == "助詞"),
            "事になってる must NOT steal に into 担う: {:?}",
            t_ninatteru
        );
        let t_moshitenai = morph.tokenize_line("違うよ 彼女は何もしてない", Some(&dict));
        assert!(
            !t_moshitenai.iter().any(|t| matches!(t.lemma.as_str(), "燃やす" | "燃す"))
                && t_moshitenai.iter().any(|t| t.surface == "も" && t.pos == "助詞")
                && t_moshitenai.iter().any(|t| matches!(t.lemma.as_str(), "する" | "為る")),
            "何もしてない must NOT steal も into 燃やす/燃す: {:?}",
            t_moshitenai
        );

        // 8. UniDic classical `-ずる` -> modern `-じる` normalization (`感じた` -> `感じる`, `信じた` -> `信じる`, while literal `感ずる` stays `感ずる`!)
        let t_kanji = morph.tokenize_line("感じたとか その後ほっとして涙が", Some(&dict));
        assert!(
            t_kanji.iter().any(|t| t.surface == "感じた" && t.lemma == "感じる"),
            "感じた must normalize from UniDic 感ずる to modern 感じる: {:?}",
            t_kanji
        );
        let t_shinji = morph.tokenize_line("信じたし演じたし応じた", Some(&dict));
        assert!(
            t_shinji.iter().any(|t| t.surface == "信じた" && t.lemma == "信じる")
                && t_shinji.iter().any(|t| t.surface == "演じた" && t.lemma == "演じる")
                && t_shinji.iter().any(|t| t.surface == "応じた" && t.lemma == "応じる"),
            "Modern -じた verbs must normalize to -じる: {:?}",
            t_shinji
        );
        let t_lit_zuru = morph.tokenize_line("感ずる", Some(&dict));
        assert!(
            t_lit_zuru.iter().any(|t| t.surface == "感ずる" && t.lemma == "感ずる"),
            "Literal classical 感ずる in text must remain 感ずる: {:?}",
            t_lit_zuru
        );

        // 9. Universal reading-compatibility & suru-conjugation protection:
        //    - `説明した` / `説明して` must NEVER steal `し` into obscure `説き明かし[ときあかし]` leaving naked `た`/`て`!
        //    - Standalone unmerged `今` before a non-compound noun (`今本人が...`) must be `今[いま, 名詞]`, NOT `接頭詞[こん]`!
        let t_setsu = morph.tokenize_line("今本人が全部説明した訳だが", Some(&dict));
        assert!(
            t_setsu.iter().any(|t| t.surface == "今" && t.pos == "名詞" && t.reading == "いま" && !t.ignore)
                && t_setsu.iter().any(|t| t.surface == "説明" && t.lemma == "説明" && t.reading == "せつめい")
                && t_setsu.iter().any(|t| t.surface == "した" && t.lemma == "する")
                && !t_setsu.iter().any(|t| t.lemma == "説き明かし" || t.surface == "説明し"),
            "今本人が全部説明した訳だが must parse 今[いま] + 説明 + した cleanly: {:?}",
            t_setsu
        );
        let t_setsu_te = morph.tokenize_line("ちゃんと説明して", Some(&dict));
        assert!(
            t_setsu_te.iter().any(|t| t.surface == "説明" && t.lemma == "説明")
                && t_setsu_te.iter().any(|t| t.surface == "して" && t.lemma == "する")
                && !t_setsu_te.iter().any(|t| t.lemma == "説き明かし"),
            "ちゃんと説明して must NOT hijack into 説き明かし: {:?}",
            t_setsu_te
        );
        // Real 今-compounds (`今年`, `今回`, `今頃`) must remain intact!
        let t_ima_cmp = morph.tokenize_line("今年と今回と今頃", Some(&dict));
        assert!(
            t_ima_cmp.iter().any(|t| t.surface == "今年")
                && t_ima_cmp.iter().any(|t| t.surface == "今回")
                && t_ima_cmp.iter().any(|t| t.surface == "今頃"),
            "Genuine 今-compounds must stay whole: {:?}",
            t_ima_cmp
        );
        // Reading-mismatched noun compounds (`1年半` != `年半[としなか]`, `5年ごと` != `年ごと[としごと]`) must NOT merge!
        let t_nenhan = morph.tokenize_line("ロクシーが来て1年半が経った", Some(&dict));
        assert!(
            !t_nenhan.iter().any(|t| t.surface == "年半"),
            "1年半 must NOT merge into reading-mismatched 年半[としなか]: {:?}",
            t_nenhan
        );
        let t_nengoto = morph.tokenize_line("しかし生まれてから5年ごとに", Some(&dict));
        assert!(
            !t_nengoto.iter().any(|t| t.surface == "年ごと"),
            "5年ごと must NOT merge into reading-mismatched 年ごと[としごと]: {:?}",
            t_nengoto
        );

        // 10. Monolingual dictionary (`国語辞典`) must NEVER leak English Kaikki inflection stubs!
        if let Some(mono) = crate::dict::LocalMonoDict::load_from_tsv(&root.join("data/monolingual-ja.tsv")).ok() {
            if let Some(defs) = mono.lookup("説き明かし", "ときあかし") {
                assert!(
                    !defs.iter().any(|d| d.contains("godan") || d.contains("continuative")),
                    "説き明かし mono defs must not contain English Kaikki stub: {:?}",
                    defs
                );
            }
            if let Some(defs) = mono.lookup("こおり", "こおり") {
                assert!(
                    !defs.iter().any(|d| d.contains("godan") || d.contains("continuative")),
                    "こおり mono defs must filter out English Kaikki stubs: {:?}",
                    defs
                );
            }
            let setsu_defs = mono.lookup("説明", "せつめい").expect("説明 mono defs");
            assert!(
                !setsu_defs.is_empty() && !setsu_defs[0].contains("transliteration") && !setsu_defs[0].contains("godan"),
                "説明 mono defs should be clean Japanese: {:?}",
                setsu_defs
            );
        }
    }

    #[test]
    #[ignore]
    fn audit_postpass_regressions() {
        use std::collections::HashMap;
        use std::fs;
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");
        let names = LocalNameDict::load_from_file(&root.join("data/jmnedict-all.json")).ok();

        for probe in &[
            "今本人が全部説明した訳だが",
            "ちゃんと説明して",
            "今行くよ",
            "今すぐ来て",
            "今頃何してるんだろう",
        ] {
            let toks = morph.tokenize_line_full(probe, Some(&dict), names.as_ref(), None);
            println!("PROBE: {}", probe);
            for t in &toks {
                println!("  {:?} -> lemma={:?} pos={}/{} read={:?} ign={}", t.surface, t.lemma, t.pos, t.sub_pos, t.reading, t.ignore);
            }
        }

        let media = root.join("media");
        let mut reading_mismatch: HashMap<String, (usize, String)> = HashMap::new();
        let mut dangling_aux: HashMap<String, (usize, String)> = HashMap::new();
        let mut unmerged_prefix: HashMap<String, (usize, String)> = HashMap::new();
        let mut total_lines = 0usize;

        let mut series_dirs: Vec<PathBuf> = fs::read_dir(&media)
            .unwrap()
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.is_dir())
            .collect();
        series_dirs.sort();

        for sdir in series_dirs {
            let mut srts: Vec<PathBuf> = fs::read_dir(&sdir)
                .unwrap()
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| {
                    p.extension()
                        .and_then(|x| x.to_str())
                        .map(|x| matches!(x.to_ascii_lowercase().as_str(), "srt" | "ass" | "vtt"))
                        .unwrap_or(false)
                })
                .collect();
            srts.sort();
            for srt in srts.into_iter().take(2) {
                let Ok(raw) = fs::read_to_string(&srt) else { continue };
                for line in raw
                    .lines()
                    .map(|l| l.trim())
                    .filter(|l| {
                        !l.is_empty()
                            && !l.chars().all(|c| c.is_ascii_digit())
                            && !l.contains("-->")
                            && !l.starts_with("WEBVTT")
                            && !l.starts_with("Dialogue:")
                            && has_japanese_char(l)
                    })
                    .take(200)
                {
                    total_lines += 1;
                    let toks = morph.tokenize_line_full(line, Some(&dict), names.as_ref(), None);
                    for (idx, t) in toks.iter().enumerate() {
                        // 1. Check dangling past/te/neg auxiliary right after a Noun (smoking gun of verb theft!)
                        if t.pos == "助動詞"
                            && matches!(t.surface.as_str(), "た" | "て" | "ない" | "ます" | "まし" | "なかった")
                            && idx > 0
                            && toks[idx - 1].pos == "名詞"
                            && !toks[idx - 1].ignore
                        {
                            let key = format!("{}[{}|read={}] + {}", toks[idx - 1].surface, toks[idx - 1].lemma, toks[idx - 1].reading, t.surface);
                            let e = dangling_aux.entry(key).or_insert((0, line.to_string()));
                            e.0 += 1;
                        }
                        // 2. Check unmerged 接頭詞
                        if t.pos == "接頭詞" {
                            let nxt = toks.get(idx + 1).map(|x| x.surface.as_str()).unwrap_or("");
                            let key = format!("{}[read={}] + {}", t.surface, t.reading, nxt);
                            let e = unmerged_prefix.entry(key).or_insert((0, line.to_string()));
                            e.0 += 1;
                        }
                        // 3. Check uninflected kanji token whose reading disagrees completely with JMdict entry for its lemma
                        if !t.ignore
                            && !t.annotation
                            && t.pos == "名詞"
                            && t.sub_pos != "固有名詞"
                            && t.surface == t.lemma
                            && has_kanji_or_kata(&t.surface)
                            && !t.reading.is_empty()
                        {
                            if let Some((dict_r, _)) = dict.quick_gloss(&t.lemma) {
                                let tr = katakana_to_hiragana(&t.reading);
                                let dr = katakana_to_hiragana(&dict_r);
                                // Quick prefix check for obvious total mismatch (like せつめいし vs ときあかし)
                                let first_match = tr.chars().next() == dr.chars().next();
                                if !first_match && tr != dr {
                                    let hits = dict.lookup_with_reading(&t.surface, line, &t.lemma, &t.pos, &t.reading, None);
                                    let any_match = hits.iter().any(|h| katakana_to_hiragana(&h.reading) == tr);
                                    if !any_match {
                                        let key = format!("{}[lemma={} read={} vs dict={}]", t.surface, t.lemma, tr, dr);
                                        let e = reading_mismatch.entry(key).or_insert((0, line.to_string()));
                                        e.0 += 1;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        println!("\n=== AUDITED {} REAL ANIME LINES ===", total_lines);
        let mut d_vec: Vec<_> = dangling_aux.into_iter().collect();
        d_vec.sort_by(|a, b| b.1.0.cmp(&a.1.0));
        println!("\n--- DANGLING AUX AFTER NOUN (top 30) ---");
        for (k, (cnt, ex)) in d_vec.into_iter().take(30) {
            println!("  {:4}x  {}   | {}", cnt, k, ex);
        }

        let mut p_vec: Vec<_> = unmerged_prefix.into_iter().collect();
        p_vec.sort_by(|a, b| b.1.0.cmp(&a.1.0));
        println!("\n--- UNMERGED PREFIXES (top 25) ---");
        for (k, (cnt, ex)) in p_vec.into_iter().take(25) {
            println!("  {:4}x  {}   | {}", cnt, k, ex);
        }

        let mut r_vec: Vec<_> = reading_mismatch.into_iter().collect();
        r_vec.sort_by(|a, b| b.1.0.cmp(&a.1.0));
        println!("\n--- READING MISMATCHES (top 35) ---");
        for (k, (cnt, ex)) in r_vec.into_iter().take(35) {
            println!("  {:4}x  {}   | {}", cnt, k, ex);
        }
    }

    /// Quantitative engineering benchmark gate across real anime subtitles in `media/`.
    /// Measures exact Parser <-> Yomitan #1 agreement, hit rate, reading agreement,
    /// dangling-auxiliary count, and monolingual dictionary coverage.
    #[test]
    #[ignore]
    fn bench_accuracy() {
        use std::collections::HashMap;
        use std::fs;
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");
        let names = LocalNameDict::load_from_file(&root.join("data/jmnedict-all.json")).ok();
        let freq = crate::dict::FreqStore::load_from_dir(&root.join("data/freq"));
        let fallback_mono = crate::dict::LocalMonoDict::load_from_tsv(&root.join("data/monolingual-ja.tsv")).ok();
        let multi_mono = crate::ext_dict::MultiMonoDict::load_or_bootstrap(&root.join("data"), fallback_mono);

        let media = root.join("media");
        let mut total_lines = 0usize;
        let mut total_content = 0usize;
        let mut yomitan_hits = 0usize;
        let mut agree_same_entry = 0usize;
        let mut agree_strict_exact = 0usize;
        let mut reading_ok = 0usize;
        let mut mono_hits = 0usize;
        let mut curated_mono_hits = 0usize;
        let mut dangling_aux = 0usize;

        let mut disagreements: HashMap<String, (usize, String)> = HashMap::new();
        let mut misses: HashMap<String, (usize, String)> = HashMap::new();

        let mut series_dirs: Vec<PathBuf> = fs::read_dir(&media)
            .unwrap()
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.is_dir())
            .collect();
        series_dirs.sort();

        for sdir in series_dirs {
            let sid = sdir.file_name().unwrap().to_string_lossy().to_string();
            let cast_list = crate::kitsunekko::load_series_characters(&media, &sid);
            let cast_set: HashSet<String> = cast_list
                .iter()
                .flat_map(|c| {
                    let mut v = Vec::new();
                    if !c.native.is_empty() {
                        v.push(c.native.clone());
                        for p in c.native.split(|ch: char| ch.is_whitespace() || ch == '・') {
                            if p.chars().count() >= 2 { v.push(p.to_string()); }
                        }
                    }
                    for a in &c.aliases { if !a.is_empty() { v.push(a.clone()); } }
                    v
                })
                .collect();

            let mut srts: Vec<PathBuf> = fs::read_dir(&sdir)
                .unwrap()
                .filter_map(|e| e.ok().map(|x| x.path()))
                .filter(|p| {
                    p.extension()
                        .and_then(|x| x.to_str())
                        .map(|x| matches!(x.to_ascii_lowercase().as_str(), "srt" | "ass" | "vtt"))
                        .unwrap_or(false)
                })
                .collect();
            srts.sort();

            for srt in srts.into_iter().take(2) {
                let Ok(raw) = fs::read_to_string(&srt) else { continue };
                for line in raw
                    .lines()
                    .map(|l| l.trim())
                    .filter(|l| {
                        !l.is_empty()
                            && !l.chars().all(|c| c.is_ascii_digit())
                            && !l.contains("-->")
                            && !l.starts_with("WEBVTT")
                            && !l.starts_with("Dialogue:")
                            && has_japanese_char(l)
                    })
                    .take(200)
                {
                    total_lines += 1;
                    let toks = morph.tokenize_line_full(line, Some(&dict), names.as_ref(), Some(&cast_set));
                    for (idx, t) in toks.iter().enumerate() {
                        if t.pos == "助動詞"
                            && matches!(t.surface.as_str(), "た" | "て" | "ない" | "ます" | "まし" | "なかった")
                            && idx > 0
                            && toks[idx - 1].pos == "名詞"
                            && !toks[idx - 1].ignore
                        {
                            dangling_aux += 1;
                        }
                        if t.ignore || t.annotation || !t.content {
                            continue;
                        }
                        total_content += 1;
                        let before: String = toks[..idx].iter().map(|x| x.surface.as_str()).collect();
                        let after: String = toks[idx + 1..].iter().map(|x| x.surface.as_str()).collect();
                        let hits = crate::deinflect::yomitan_lookup(
                            &before,
                            &t.surface,
                            &after,
                            &t.reading,
                            &t.pos,
                            &dict,
                            Some(&freq),
                        );
                        if hits.is_empty() {
                            let e = misses.entry(format!("{}[{}|{}]", t.surface, t.lemma, t.pos)).or_insert((0, line.to_string()));
                            e.0 += 1;
                            continue;
                        }
                        yomitan_hits += 1;
                        let top = &hits[0];
                        let strict_eq = top.word == t.lemma || top.reading == t.lemma;
                        let same_ent = strict_eq || dict.are_same_entry_variants(&t.lemma, &top.word);
                        if strict_eq {
                            agree_strict_exact += 1;
                        }
                        if same_ent {
                            agree_same_entry += 1;
                        } else {
                            let key = format!("surf={} pos={} | parser={} vs yomitan={}({})", t.surface, t.pos, t.lemma, top.word, top.reading);
                            let e = disagreements.entry(key).or_insert((0, line.to_string()));
                            e.0 += 1;
                        }
                        let tr = katakana_to_hiragana(&t.reading);
                        let dr = katakana_to_hiragana(&top.reading);
                        if tr.is_empty()
                            || dr.is_empty()
                            || crate::dict::readings_phonologically_compatible(&tr, &dr)
                            || crate::dict::reading_prefix_compatible(&dr, &tr)
                            || crate::dict::reading_prefix_compatible(&tr, &dr)
                            || tr.chars().next() == dr.chars().next()
                        {
                            reading_ok += 1;
                        }
                        let mut alt_forms: Vec<String> = Vec::new();
                        if t.lemma != top.word && dict.are_same_entry_variants(&t.lemma, &top.word) {
                            alt_forms.push(t.lemma.clone());
                        }
                        for of in &top.other_forms {
                            if !of.word.is_empty() && of.word != top.word && !alt_forms.contains(&of.word) {
                                alt_forms.push(of.word.clone());
                            }
                        }
                        let m_groups = multi_mono.lookup_groups_for_entry(&top.word, &top.reading, &alt_forms);
                        if !m_groups.is_empty() {
                            mono_hits += 1;
                            if m_groups.iter().any(|g| g.id != "wiktionary") {
                                curated_mono_hits += 1;
                            }
                        }
                    }
                }
            }
        }

        let pct = |num: usize, den: usize| -> f64 {
            if den == 0 { 0.0 } else { (num as f64) * 100.0 / (den as f64) }
        };
        println!("\n================ SANGO ACCURACY BENCHMARK ================");
        println!("Lines audited:              {}", total_lines);
        println!("Content tokens evaluated:   {}", total_content);
        println!("Yomitan direct hit rate:    {:.2}% ({}/{})", pct(yomitan_hits, total_content), yomitan_hits, total_content);
        println!("Parser<->Yomitan same-entry:{:.2}% ({}/{})", pct(agree_same_entry, yomitan_hits), agree_same_entry, yomitan_hits);
        println!("Parser<->Yomitan strict #1: {:.2}% ({}/{})", pct(agree_strict_exact, yomitan_hits), agree_strict_exact, yomitan_hits);
        println!("Reading compatibility:      {:.2}% ({}/{})", pct(reading_ok, yomitan_hits), reading_ok, yomitan_hits);
        println!("Curated kokugo coverage:    {:.2}% ({}/{})", pct(curated_mono_hits, yomitan_hits), curated_mono_hits, yomitan_hits);
        println!("Total monolingual coverage: {:.2}% ({}/{})", pct(mono_hits, yomitan_hits), mono_hits, yomitan_hits);
        println!("Dangling aux after noun:    {}", dangling_aux);
        println!("==========================================================");

        let mut d_vec: Vec<_> = disagreements.into_iter().collect();
        d_vec.sort_by(|a, b| b.1.0.cmp(&a.1.0));
        println!("\n--- TOP 25 PARSER <-> YOMITAN DISAGREEMENTS ---");
        for (k, (cnt, ex)) in d_vec.into_iter().take(25) {
            println!("  {:4}x  {}   | {}", cnt, k, ex);
        }

        let mut m_vec: Vec<_> = misses.into_iter().collect();
        m_vec.sort_by(|a, b| b.1.0.cmp(&a.1.0));
        println!("\n--- TOP 20 YOMITAN MISSES (CONTENT TOKENS) ---");
        for (k, (cnt, ex)) in m_vec.into_iter().take(20) {
            println!("  {:4}x  {}   | {}", cnt, k, ex);
        }
    }

    #[test]
    fn test_lexical_function_phrase_merging() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");

        // Positive cases: lexicalized function phrases should stay whole
        let t1 = morph.tokenize_line_full("岡倫のノスタルジア何とかだって", Some(&dict), None, None);
        let surfs1: Vec<&str> = t1.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs1.contains(&"何とか"), "Expected 何とか as 1 token, got {:?}", surfs1);
        let nantoka = t1.iter().find(|t| t.surface == "何とか").unwrap();
        assert_eq!(nantoka.reading, "なんとか");

        let t2 = morph.tokenize_line_full("どこか行きたい", Some(&dict), None, None);
        let surfs2: Vec<&str> = t2.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs2.contains(&"どこか"), "Expected どこか as 1 token, got {:?}", surfs2);

        let t3 = morph.tokenize_line_full("誰かが呼んでいる", Some(&dict), None, None);
        let surfs3: Vec<&str> = t3.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs3.contains(&"誰か"), "Expected 誰か as 1 token, got {:?}", surfs3);

        // Negative guards: NEVER merge across content nouns or verbs!
        let t4 = morph.tokenize_line_full("本とか漫画とか", Some(&dict), None, None);
        let surfs4: Vec<&str> = t4.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs4.contains(&"本"), "本 must stay separate from とか: {:?}", surfs4);

        let t5 = morph.tokenize_line_full("何と言うことだ", Some(&dict), None, None);
        let surfs5: Vec<&str> = t5.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs5.contains(&"言う"), "言う must stay separate: {:?}", surfs5);

        // Popup lookup on unmerged `何` followed by `とかだって` must STILL put 何とか #1!
        let hits = crate::deinflect::yomitan_lookup("ノスタルジア", "何", "とかだって", "なに", "代名詞", &dict, None);
        assert!(!hits.is_empty());
        assert_eq!(hits[0].reading, "なんとか", "Expected 何とか #1, got {:?}", hits.iter().map(|h| (&h.word, &h.reading)).collect::<Vec<_>>());

        // 2-kanji noun + suffix merge backed by JMdict (`常 + 考 -> 常考`)
        let t6 = morph.tokenize_line_full("いくら何でも単純すぎだろう常考", Some(&dict), None, None);
        let surfs6: Vec<&str> = t6.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs6.contains(&"常考"), "Expected 常考 as 1 token, got {:?}", surfs6);
        let joukou = t6.iter().find(|t| t.surface == "常考").unwrap();
        assert_eq!(joukou.reading, "じょうこう");
    }

    #[test]
    fn test_pure_kana_verb_adopts_primary_headword_not_rare_homophone() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");

        // Pure-kana `みましょう` at clause start must resolve to #1 common headword `見る` (never rare `看る`)!
        let toks = morph.tokenize_line_full("みましょうさっき書いたピースサインとは", Some(&dict), None, None);
        let mi = toks.iter().find(|t| t.surface == "みましょう").expect("みましょう token");
        assert_eq!(
            mi.lemma, "見る",
            "Pure-kana みましょう must align with #1 dictionary headword 見る, got {}",
            mi.lemma
        );

        // Explicit kanji `看ましょう` must preserve the written kanji `看る`!
        let toks_kanji = morph.tokenize_line_full("患者を看ましょう", Some(&dict), None, None);
        let miru_kanji = toks_kanji.iter().find(|t| t.surface.contains("看")).expect("看 token");
        assert_eq!(
            miru_kanji.lemma, "看る",
            "Explicit kanji 看ましょう must keep lemma 看る, got {}",
            miru_kanji.lemma
        );
    }

    #[test]
    fn test_kamoshirenai_not_hijacked_by_souka() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");

        // 1. `確かにそうかもしれない` must NOT merge `そう+か -> そうか` and strand `も + しれない`!
        let t1 = morph.tokenize_line_full("確かにそうかもしれない", Some(&dict), None, None);
        let surfs1: Vec<&str> = t1.iter().map(|t| t.surface.as_str()).collect();
        assert!(!surfs1.contains(&"そうか"), "Must NOT steal か into そうか: {:?}", surfs1);
        assert!(surfs1.contains(&"そう"), "Expected そう token: {:?}", surfs1);
        let kamo1 = t1.iter().find(|t| t.surface == "かもしれない").expect("かもしれない token");
        assert_eq!(kamo1.lemma, "かもしれない");
        assert!(kamo1.ignore, "かもしれない must be auto-ignored grammar");

        // 2. Polite `そうかもしれません`
        let t2 = morph.tokenize_line_full("そうかもしれません", Some(&dict), None, None);
        let kamo2 = t2.iter().find(|t| t.surface == "かもしれません").expect("かもしれません token");
        assert_eq!(kamo2.lemma, "かもしれない");
        assert!(kamo2.ignore);

        // 3. Elliptical `そうかも` / `そうかもね`
        let t3 = morph.tokenize_line_full("そうかもね", Some(&dict), None, None);
        let surfs3: Vec<&str> = t3.iter().map(|t| t.surface.as_str()).collect();
        assert!(!surfs3.contains(&"そうか"), "そうかもね must not steal か: {:?}", surfs3);
        assert!(surfs3.contains(&"かも"), "Expected かも token: {:?}", surfs3);

        // 4. Standalone `そうか` and `誰かも来た` must keep working!
        let t4 = morph.tokenize_line_full("そうか、わかった", Some(&dict), None, None);
        let surfs4: Vec<&str> = t4.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs4.contains(&"そうか"), "Standalone そうか preserved: {:?}", surfs4);

        let t5 = morph.tokenize_line_full("誰かも来た", Some(&dict), None, None);
        let surfs5: Vec<&str> = t5.iter().map(|t| t.surface.as_str()).collect();
        assert!(surfs5.contains(&"誰か"), "誰かも来た keeps 誰か: {:?}", surfs5);
    }

    #[test]
    fn test_stylized_spellings_and_midword_ellipsis_bridging() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");
        let freq = crate::dict::FreqStore::load_from_dir(&root.join("data/freq"));

        // 1. Stylized colloquial slurs & elongated vowels
        let t_chigee = morph.tokenize_line_full("おらぁ、ちげぇよ！", Some(&dict), None, None);
        assert!(t_chigee.iter().any(|t| t.lemma == "違う"), "ちげぇ -> 違う: {:?}", t_chigee);
        assert!(!t_chigee.iter().any(|t| t.lemma == "ちげ"), "Never Korean stew ちげ: {:?}", t_chigee);

        let t_yabee = morph.tokenize_line_full("まじでやべぇぇよな", Some(&dict), None, None);
        assert!(t_yabee.iter().any(|t| t.lemma == "やばい"), "やべぇぇ -> やばい: {:?}", t_yabee);

        let t_sugee = morph.tokenize_line_full("てめぇマジですげぇぇな！", Some(&dict), None, None);
        assert!(t_sugee.iter().any(|t| t.lemma == "凄い"), "すげぇぇ -> 凄い: {:?}", t_sugee);
        assert!(!t_sugee.iter().any(|t| t.surface == "ぇ"), "No orphan ぇ: {:?}", t_sugee);

        // 2. Mid-word ellipsis bridging
        let t_tasukete = morph.tokenize_line_full("たす…けて！", Some(&dict), None, None);
        assert!(t_tasukete.iter().any(|t| t.lemma == "助ける" && t.surface == "たす…けて"), "たす…けて -> 助ける: {:?}", t_tasukete);

        let t_waka = morph.tokenize_line_full("わか…ってるよ", Some(&dict), None, None);
        assert!(t_waka.iter().any(|t| t.lemma == "分かる"), "わか…ってる -> 分かる: {:?}", t_waka);

        let t_dai = morph.tokenize_line_full("だいじょ…うぶ", Some(&dict), None, None);
        assert!(t_dai.iter().any(|t| t.lemma == "大丈夫"), "だいじょ…うぶ -> 大丈夫: {:?}", t_dai);

        // 3. Hiragana homophones & exact-vs-deinflected ranking
        let check_top = |q: &str, expected: &str| {
            let lctx = crate::dict::LookupContext { surface: q, ..Default::default() };
            let out = dict.lookup_contextual(&lctx, Some(&freq), None);
            let top = out.entries.first().map(|e| e.word.as_str()).unwrap_or("");
            assert_eq!(top, expected, "Expected {} -> {}, got {}", q, expected, top);
        };
        check_top("まえ", "前");
        check_top("わけ", "訳");
        check_top("なる", "成る");
        check_top("うる", "売る");
        let lctx_ik = crate::dict::LookupContext { surface: "いける", ..Default::default() };
        let top_ik = dict.lookup_contextual(&lctx_ik, Some(&freq), None).entries.first().map(|e| e.word.clone()).unwrap_or_default();
        assert!(top_ik == "行ける" || top_ik == "行く", "Expected いける -> 行ける/行く (never 生ける), got {}", top_ik);

        // 4. Compound verb decomposition
        let comps = dict.decompose_compound("取り込む", Some(&freq));
        assert!(comps.len() >= 2, "Expected 取り込む components, got {:?}", comps);
        assert_eq!(comps[0]["lemma"], "取る");
        assert_eq!(comps[1]["lemma"], "込む");
    }

    #[test]
    fn test_no_false_hiragana_or_katakana_homophone_corruptions() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let morph = MorphAnalyzer::load_from_sudachi(&root.join("data/sudachi/system_full.dic")).expect("sudachi");
        let dict = LocalJmDict::load_from_file(&root.join("data/jmdict-eng.json")).expect("jmdict");

        // 1. NEVER smash どう+し / こう+し into 動詞 / 格子!
        for sent in ["人がどうして消えた", "カズもどうしたの？", "どうしたらいい"] {
            let toks = morph.tokenize_line_full(sent, Some(&dict), None, None);
            assert!(
                !toks.iter().any(|t| t.lemma == "動詞"),
                "Sentence '{}' must NEVER produce 動詞: {:?}",
                sent,
                toks
            );
        }
        let t_koushite = morph.tokenize_line_full("だからこうしてわざわざ会いに来た", Some(&dict), None, None);
        assert!(!t_koushite.iter().any(|t| t.lemma == "格子"), "こうして must NEVER produce 格子: {:?}", t_koushite);

        // 2. NEVER fuse こと+に into 殊に inside ことになる / ことにする!
        let t_kotoni = morph.tokenize_line_full("アウトだったことになる", Some(&dict), None, None);
        assert!(!t_kotoni.iter().any(|t| t.lemma == "殊に"), "ことになる must NEVER produce 殊に: {:?}", t_kotoni);

        // 3. NEVER hijack katakana loanwords, biological names, or character names with unrelated kanji homophones!
        let t_shadow = morph.tokenize_line_full("ダークシャドウを", Some(&dict), None, None);
        assert!(!t_shadow.iter().any(|t| t.lemma == "車道"), "シャドウ must NEVER become 車道: {:?}", t_shadow);

        let t_hitode = morph.tokenize_line_full("いいえヒトデです", Some(&dict), None, None);
        assert!(!t_hitode.iter().any(|t| t.lemma == "人出"), "ヒトデ must NEVER become 人出: {:?}", t_hitode);

        let t_sekke = morph.tokenize_line_full("俺はセッケ", Some(&dict), None, None);
        assert!(!t_sekke.iter().any(|t| t.lemma == "摂家"), "セッケ must NEVER become 摂家: {:?}", t_sekke);

        let t_kakko = morph.tokenize_line_full("カッコ悪いとこ見せたくない", Some(&dict), None, None);
        assert!(!t_kakko.iter().any(|t| t.lemma == "括弧"), "カッコ悪い must NEVER produce 括弧: {:?}", t_kakko);

        // 4. NEVER mis-lemmatize everyday colloquial verbs/adjectives!
        let t_ikeru = morph.tokenize_line_full("このとおり進めばいけるじゃねえか", Some(&dict), None, None);
        assert!(!t_ikeru.iter().any(|t| t.lemma == "生ける"), "いける must NEVER become 生ける: {:?}", t_ikeru);

        let t_nare = morph.tokenize_line_full("俺はあんたみたいに強くなれねえ", Some(&dict), None, None);
        assert!(!t_nare.iter().any(|t| t.lemma == "慣れる"), "強くなれねえ must NEVER become 慣れる: {:?}", t_nare);

        let t_yame = morph.tokenize_line_full("やめなさいようるさい", Some(&dict), None, None);
        assert!(
            t_yame.iter().any(|t| t.lemma == "やめる" || t.lemma == "止める"),
            "やめなさい must resolve to やめる/止める: {:?}",
            t_yame
        );
        assert!(!t_yame.iter().any(|t| t.lemma == "病む"), "やめなさい must NEVER become 病む: {:?}", t_yame);

        let t_sui = morph.tokenize_line_full("あっすいません", Some(&dict), None, None);
        assert!(t_sui.iter().any(|t| t.lemma == "すみません"), "すいません must resolve to すみません: {:?}", t_sui);
        assert!(!t_sui.iter().any(|t| t.lemma == "吸う"), "すいません must NEVER become 吸う: {:?}", t_sui);

        let t_tsuman = morph.tokenize_line_full("ああんつまんない", Some(&dict), None, None);
        assert!(!t_tsuman.iter().any(|t| t.lemma == "詰まる"), "つまんない must NEVER become 詰まる: {:?}", t_tsuman);

        let t_taman = morph.tokenize_line_full("たまんないよね", Some(&dict), None, None);
        assert!(!t_taman.iter().any(|t| t.lemma == "溜まる"), "たまんない must NEVER become 溜まる: {:?}", t_taman);

        // 5. Elongated anime verb shouts (`行けーっ`, `待てーっ`) must NEVER split kanji from elongated okurigana (`行[ぎょう] + けー`)!
        let t_ike = morph.tokenize_line_full("ううっ\n行けーっ", Some(&dict), None, None);
        assert!(
            t_ike.iter().any(|t| t.surface == "行けーっ" && t.lemma == "行く" && t.reading == "いけーっ"),
            "行けーっ must stay 1 token 行く(いけーっ), never 行(ぎょう)+けー: {:?}",
            t_ike
        );
        let t_mate = morph.tokenize_line_full("待てーっ", Some(&dict), None, None);
        assert!(
            t_mate.iter().any(|t| t.surface == "待てーっ" && t.lemma == "待つ" && t.reading == "まてーっ"),
            "待てーっ must stay 1 token 待つ(まてーっ): {:?}",
            t_mate
        );

        // 6. Golden Eval Phase B distillations: 何(なに), inline ruby, ないっしょ!=一緒, あかん, よ～し, な～に, お願い, そうです/どうかな!
        let t_nani = morph.tokenize_line_full("おまえたちは何がいいかな？", Some(&dict), None, None);
        assert!(t_nani.iter().any(|t| t.surface == "何" && t.reading == "なに"), "何が must read なに: {:?}", t_nani);

        let t_ruby = morph.tokenize_line_full("（小浜(こはま)）今日", Some(&dict), None, None);
        assert!(t_ruby.iter().any(|t| t.surface == "小浜" && t.reading == "こはま"), "Inline ruby 小浜(こはま) must read こはま: {:?}", t_ruby);

        let t_naisho = morph.tokenize_line_full("そりゃないっしょ！", Some(&dict), None, None);
        assert!(!t_naisho.iter().any(|t| t.lemma == "一緒"), "そりゃないっしょ must NEVER become 一緒: {:?}", t_naisho);

        let t_akan = morph.tokenize_line_full("あかん！まったく分からーん", Some(&dict), None, None);
        assert!(t_akan.iter().any(|t| t.surface == "あかん"), "あかん must stay 1 token: {:?}", t_akan);

        let t_yoshi = morph.tokenize_line_full("よ～し、な～にが大ケガだ", Some(&dict), None, None);
        assert!(t_yoshi.iter().any(|t| t.surface == "よ～し" && t.lemma == "よし"), "よ～し -> よし: {:?}", t_yoshi);
        assert!(t_yoshi.iter().any(|t| t.surface == "な～に" && t.lemma == "何"), "な～に -> 何: {:?}", t_yoshi);

        let t_onegai = morph.tokenize_line_full("よろしくお願いします", Some(&dict), None, None);
        assert!(t_onegai.iter().any(|t| t.surface == "お願い" && t.lemma == "お願い"), "お願いします must keep お願い: {:?}", t_onegai);

        let t_soudesu = morph.tokenize_line_full("おいしそうです", Some(&dict), None, None);
        assert!(!t_soudesu.iter().any(|t| t.surface == "そうです"), "おいしそうです must not over-merge そうです: {:?}", t_soudesu);

        let t_doukana = morph.tokenize_line_full("まねしてみたらどうかな", Some(&dict), None, None);
        assert!(!t_doukana.iter().any(|t| t.surface == "どうか"), "どうかな must not over-merge どうか: {:?}", t_doukana);

        // 7. Golden Eval Phase B Pass #2 (924-cue active-learning sweep) distillations:
        let t_nanisore = morph.tokenize_line_full("えっ？ 何それ 何言ってんだ", Some(&dict), None, None);
        assert!(
            t_nanisore.iter().filter(|t| t.surface == "何").all(|t| t.reading == "なに"),
            "何それ / 何言って must all read なに: {:?}",
            t_nanisore
        );
        let t_nanda = morph.tokenize_line_full("何だこれは 何人いる", Some(&dict), None, None);
        assert!(
            t_nanda.iter().filter(|t| t.surface == "何").all(|t| t.reading == "なん"),
            "何だ / 何人 must still read なん: {:?}",
            t_nanda
        );

        let t_kotoshi = morph.tokenize_line_full("ねえねえ 私と 楽しいことしな〜い？", Some(&dict), None, None);
        assert!(!t_kotoshi.iter().any(|t| t.surface == "ことし" || t.lemma == "今年"), "ことしな〜い must NEVER become 今年: {:?}", t_kotoshi);

        let t_nantoka = morph.tokenize_line_full("俺１人なら 何とかなったと思うんだよね～", Some(&dict), None, None);
        assert!(t_nantoka.iter().any(|t| t.surface == "何とか"), "何とかなった must keep 何とか: {:?}", t_nantoka);
        assert!(!t_nantoka.iter().any(|t| t.lemma == "叶う"), "何とかなった must NEVER become 叶う: {:?}", t_nantoka);

        let t_oomeshi = morph.tokenize_line_full("おお…メシだー、休憩ー！", Some(&dict), None, None);
        assert!(!t_oomeshi.iter().any(|t| t.lemma == "大飯"), "おお…メシ must NEVER bridge into 大飯: {:?}", t_oomeshi);

        let t_toii = morph.tokenize_line_full("浜田といい勝負するなんて", Some(&dict), None, None);
        assert!(!t_toii.iter().any(|t| t.surface == "といい"), "浜田といい勝負 must not steal いい into といい: {:?}", t_toii);

        let t_youni = morph.tokenize_line_full("使いこなせるようにならないと！", Some(&dict), None, None);
        assert!(!t_youni.iter().any(|t| t.lemma == "様に"), "ようになる must NEVER canonicalize to 様に: {:?}", t_youni);

        let t_janee = morph.tokenize_line_full("お前ら ただのガキじゃねえな", Some(&dict), None, None);
        assert!(
            t_janee.iter().filter(|t| t.surface == "ねえ").all(|t| t.ignore),
            "じゃねえ auxiliary ねえ must be ignored grammar, not content 無い: {:?}",
            t_janee
        );
    }

    #[test]
    fn test_lexical_compound_rejoin_and_katakana_quotative_boundary() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let sudachi_dic = root.join("data/sudachi/system_full.dic");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !sudachi_dic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_sudachi(&sudachi_dic).expect("load sudachi");
        let dict = LocalJmDict::load_from_file(&jmdict_path).expect("load jmdict");

        // JB-002: Lexicalized compound `出来損ない` stays intact across sentence, quote, question, and particle wrappers
        for sent in [
            "出来損ない。",
            "「出来損ない」",
            "まさか、出来損ない？",
            "出来損ないね。",
            "出来損ないって？",
        ] {
            let toks = morph.tokenize_line_full(sent, Some(&dict), None, None);
            assert!(
                toks.iter().any(|t| t.surface == "出来損ない" && t.lemma == "出来損ない" && t.pos == "名詞"),
                "Expected whole 出来損ない[名詞] in '{}', got {:?}",
                sent,
                toks
            );
        }

        // Productive phrases MUST stay cleanly split
        let t_hon = morph.tokenize_line_full("本を読む。", Some(&dict), None, None);
        assert!(
            t_hon.iter().any(|t| t.surface == "本" && t.lemma == "本")
                && t_hon.iter().any(|t| t.surface == "を" && t.pos == "助詞")
                && t_hon.iter().any(|t| t.surface == "読む" && t.lemma == "読む"),
            "本を読む must stay split: {:?}",
            t_hon
        );
        let t_hayaku = morph.tokenize_line_full("早く食べる。", Some(&dict), None, None);
        assert!(
            t_hayaku.iter().any(|t| t.surface == "早く")
                && t_hayaku.iter().any(|t| t.surface == "食べる" && t.lemma == "食べる"),
            "早く食べる must stay split: {:?}",
            t_hayaku
        );
        let t_gohan = morph.tokenize_line_full("ご飯食べる。", Some(&dict), None, None);
        assert!(
            t_gohan.iter().any(|t| t.surface == "ご飯")
                && t_gohan.iter().any(|t| t.surface == "食べる" && t.lemma == "食べる"),
            "ご飯食べる must stay split: {:?}",
            t_gohan
        );

        // JB-004: Katakana loanwords followed by quotative `って` preserve exact loanword lemma & `って` boundary
        for (sent, word) in [
            ("バーって？", "バー"),
            ("キーって？", "キー"),
            ("ラーメンって？", "ラーメン"),
        ] {
            let toks = morph.tokenize_line_full(sent, Some(&dict), None, None);
            assert!(
                toks.iter().any(|t| t.surface == word && t.lemma == word),
                "Expected exact loanword '{}' in '{}', got {:?}",
                word,
                sent,
                toks
            );
            assert!(
                toks.iter().any(|t| t.surface == "って" && t.lemma == "って" && t.pos == "助詞"),
                "Expected separate quotative って in '{}', got {:?}",
                sent,
                toks
            );
        }
    }

    #[test]
    fn test_expressive_small_vowel_elongation_preserves_surface_and_lemma() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let sudachi_dic = root.join("data/sudachi/system_full.dic");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !sudachi_dic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_sudachi(&sudachi_dic).expect("load sudachi");
        let dict = LocalJmDict::load_from_file(&jmdict_path).expect("load jmdict");

        // Expressive anime calling `おかぁさん` MUST resolve to `お母さん`, NEVER `丘` ("hill")!
        let toks = morph.tokenize_line_full("おかぁさん、おとうさん！", Some(&dict), None, None);
        assert!(
            toks.iter().any(|t| t.surface == "おかぁさん" && matches!(t.lemma.as_str(), "お母さん" | "おかあさん")),
            "おかぁさん must keep surface おかぁさん and resolve to お母さん (not 丘): {:?}",
            toks
        );
        assert!(
            !toks.iter().any(|t| t.lemma == "丘"),
            "おかぁさん must NEVER resolve to 丘: {:?}",
            toks
        );

        let t_nii = morph.tokenize_line_full("おにぃさん！", Some(&dict), None, None);
        assert!(
            t_nii.iter().any(|t| t.surface == "おにぃさん" && matches!(t.lemma.as_str(), "お兄さん" | "おにいさん")),
            "おにぃさん must resolve to お兄さん: {:?}",
            t_nii
        );

        // Loanword digraphs MUST remain untouched
        let (f_norm, f_changed) = normalize_expressive_same_vowel_small_kana("ファイルとパーティー");
        assert!(!f_changed && f_norm == "ファイルとパーティー");
    }
}
