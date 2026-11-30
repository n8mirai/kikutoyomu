use std::collections::HashSet;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use ruzstd::StreamingDecoder;
use serde::{Deserialize, Serialize};
use vibrato::{Dictionary, Tokenizer};

use crate::dict::{LocalJmDict, LocalNameDict};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MorphToken {
    /// Exact text as it appears in the subtitle
    pub surface: String,
    /// Canonical dictionary base form (基本形), e.g. 離れ -> 離れる, しまっ -> しまう
    pub lemma: String,
    /// Major IPADIC POS (名詞, 動詞, 形容詞, 副詞, 助詞, 助動詞, 記号, ...)
    pub pos: String,
    /// IPADIC sub-POS (一般, 固有名詞, 自立, 非自立, 接尾, 代名詞, 数, サ変接続, ...)
    pub sub_pos: String,
    /// Contextual reading in hiragana from MeCab/IPADIC Viterbi decoding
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
    tokenizer: Tokenizer,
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
            | "僕" | "私" | "俺" | "彼" | "彼女" | "みんな" | "吹っ" | "父様"
    ) {
        return true;
    }
    if pos == "動詞" {
        return matches!(
            lemma,
            "する" | "なる" | "いる" | "ある" | "おる" | "しまう" | "くる" | "いく" | "できる"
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
            "こと" | "もの" | "ところ" | "ため" | "よう" | "の" | "ん" | "わけ" | "はず" | "うち"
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

impl MorphAnalyzer {
    pub fn load_from_zst(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Cannot open IPADIC: {}", e))?;
        let buf = BufReader::with_capacity(1 << 20, file);
        let decoder = StreamingDecoder::new(buf).map_err(|e| format!("zstd init error: {}", e))?;
        let dict = Dictionary::read(decoder).map_err(|e| format!("Vibrato dict read error: {}", e))?;
        let tokenizer = Tokenizer::new(dict);
        Ok(Self { tokenizer })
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
        let mut worker = self.tokenizer.new_worker();
        worker.reset_sentence(text);
        worker.tokenize();

        let n = worker.num_tokens();
        let mut raw_tokens: Vec<MorphToken> = Vec::with_capacity(n);

        for i in 0..n {
            let tok = worker.token(i);
            let surface = tok.surface().to_string();
            let feat = tok.feature();
            // IPADIC 9-field CSV:
            // 0:POS, 1:sub1, 2:sub2, 3:sub3, 4:conj_type, 5:conj_form, 6:lemma(原形), 7:reading(読み), 8:pron
            let parts: Vec<&str> = feat.split(',').collect();
            let pos = parts.first().copied().unwrap_or("").to_string();
            let sub_pos = parts.get(1).copied().unwrap_or("").to_string();
            let raw_lemma = parts.get(6).copied().unwrap_or("*");
            let lemma = if raw_lemma.is_empty() || raw_lemma == "*" {
                surface.clone()
            } else {
                raw_lemma.to_string()
            };
            let raw_read = parts.get(7).copied().unwrap_or("*");
            let reading = if raw_read.is_empty() || raw_read == "*" {
                katakana_to_hiragana(&surface)
            } else {
                katakana_to_hiragana(raw_read)
            };

            let (ignore, content) = classify_token(&surface, &lemma, &pos, &sub_pos);

            raw_tokens.push(MorphToken {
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

        // Recover OOV small-vowel swallow blobs emitted by 1998 IPADIC (e.g. `わかんねぇところではござい`
        // -> IPADIC outputs `ね` + `ぇところではござい` as ONE giant OOV noun!). Peel the leading small vowel
        // (`ぁぃぅぇぉ`) and re-tokenize the clean tail with Vibrato so downstream passes see real tokens!
        let mut recovered_raw: Vec<MorphToken> = Vec::with_capacity(raw_tokens.len() + 4);
        for tok in raw_tokens {
            let mut chs = tok.surface.chars();
            let first_small = chs.next().filter(|c| matches!(c, 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ'));
            let tail: String = chs.collect();
            if let Some(sm) = first_small {
                if tail.chars().count() >= 2 && tok.pos == "名詞" && tok.surface == tok.lemma {
                    let sm_s = sm.to_string();
                    recovered_raw.push(MorphToken {
                        surface: sm_s.clone(),
                        lemma: sm_s.clone(),
                        pos: "記号".into(),
                        sub_pos: "*".into(),
                        reading: sm_s,
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    worker.reset_sentence(&tail);
                    worker.tokenize();
                    for j in 0..worker.num_tokens() {
                        let sub_tok = worker.token(j);
                        let s = sub_tok.surface().to_string();
                        let feat = sub_tok.feature();
                        let parts: Vec<&str> = feat.split(',').collect();
                        let pos = parts.first().copied().unwrap_or("").to_string();
                        let sub_pos = parts.get(1).copied().unwrap_or("").to_string();
                        let raw_lemma = parts.get(6).copied().unwrap_or("*");
                        let lemma = if raw_lemma.is_empty() || raw_lemma == "*" { s.clone() } else { raw_lemma.to_string() };
                        let raw_read = parts.get(7).copied().unwrap_or("*");
                        let reading = if raw_read.is_empty() || raw_read == "*" { katakana_to_hiragana(&s) } else { katakana_to_hiragana(raw_read) };
                        let (ignore, content) = classify_token(&s, &lemma, &pos, &sub_pos);
                        recovered_raw.push(MorphToken {
                            surface: s,
                            lemma,
                            pos,
                            sub_pos,
                            reading,
                            ignore,
                            content,
                            annotation: false,
                        });
                    }
                    continue;
                }
            }
            recovered_raw.push(tok);
        }

        // Post-passes for natural spoken Japanese morphology & canonical dictionary lemmas:
        // 0. Split giant OOV pure-hiragana blobs (e.g. むっさいおっさんが -> むっさい + おっさん + が)
        // 1. Repair 1998-newspaper IPADIC mis-parses on spoken colloquial Japanese & demonstratives
        // 2. Merge AniList character cast & JMnedict proper names (岡+倫 -> 岡倫, ま+ゆり -> まゆり, 紅+莉栖 -> 紅莉栖)
        // 3. Merge split hiragana compound verbs & JMdict-validated compound nouns/verbs
        // 4. Attach bound verb/adjective conjugations & spoken contractions (帰っ+ちゃう -> 帰っちゃう, 待ってた)
        // 5. Canonicalize lemmas against JMdict & final safety pass (ignore leftover single-kana/English/fillers)
        let t_split = split_oov_hiragana_blobs(recovered_raw, dict);
        let t0 = repair_colloquial_japanese(t_split, dict);
        let t_names = merge_proper_names(t0, dict, names, series_names);
        let t_expr = merge_lexical_expressions(t_names, dict);
        let t_kana = repair_shattered_kana_words(t_expr, dict);
        let t1 = merge_broken_hiragana_verbs(t_kana);
        let t2 = merge_compound_nouns(t1, dict);
        let t3 = merge_compound_verbs(t2, dict);
        let t4_raw = merge_verb_adj_conjugations(t3);
        let t4_ee = repair_post_conjugation_adj_ee(t4_raw, dict);
        let mut t4 = merge_kamo_expressions(t4_ee);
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
        if let Some(d) = dict {
            // Preserve lexicalized nominalized masu-stem nouns when IPADIC tags them as 動詞,連用形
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
            for tok in &mut t4 {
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
        // Final post-conjugation safety guard:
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
        t4
    }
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

fn is_clause_or_copula_follow(tok: Option<&MorphToken>) -> bool {
    let Some(t) = tok else { return true };
    matches!(t.pos.as_str(), "助動詞" | "記号" | "接続詞")
        || (t.pos == "助詞"
            && matches!(
                t.surface.as_str(),
                "よ" | "ね" | "な" | "か" | "わ" | "ぞ" | "ぜ" | "さ" | "の" | "って" | "けど"
                    | "けれど" | "けれども" | "けども" | "から" | "ので" | "のに" | "し" | "もん" | "じゃん"
            ))
        || matches!(t.surface.as_str(), "だ" | "です" | "だろ" | "だろう" | "でしょ" | "でしょう" | "な" | "じゃ")
}

/// Splits giant OOV pure-hiragana blobs emitted by IPADIC when an unknown colloquial/slang word
/// runs into following hiragana words & particles (e.g. `むっさいおっさんが` -> `むっさい` + `おっさん` + `が`).
fn split_oov_hiragana_blobs(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len() + 4);
    for tok in tokens {
        let chars: Vec<char> = tok.surface.chars().collect();
        // 0. Casual spoken i-adjective with elongated/dropped final `い` before `～`/`ー`
        //    (e.g. もったいな～ -> もったいない, つまらな～ -> つまらない, あぶな～ -> あぶない)
        if chars.len() >= 3
            && is_pure_hiragana(&tok.surface)
            && !d.has_exact_word(&tok.surface)
            && !is_laugh_or_filler(&tok.surface)
        {
            let with_i = format!("{}い", tok.surface);
            if d.has_adj_i(&with_i) {
                let canon = d.canonicalize_lemma(&with_i, "形容詞");
                out.push(MorphToken {
                    surface: tok.surface.clone(),
                    lemma: if canon.is_empty() { with_i } else { canon },
                    pos: "形容詞".into(),
                    sub_pos: "自立".into(),
                    reading: tok.reading.clone(),
                    ignore: false,
                    content: true,
                    annotation: false,
                });
                continue;
            }
        }
        if chars.len() >= 5
            && is_pure_hiragana(&tok.surface)
            && !d.has_exact_word(&tok.surface)
            && !is_laugh_or_filler(&tok.surface)
        {
            let mut end = chars.len();
            let mut trailing_particles: Vec<MorphToken> = Vec::new();
            // 1. Peel off trailing Japanese particles (が, を, は, に, で, と, も, の, へ, か, ね, よ, って, から)
            loop {
                let rem: String = chars[..end].iter().collect();
                if end >= 4 && (rem.ends_with("って") || rem.ends_with("から") || rem.ends_with("まで")) {
                    let p: String = chars[end - 2..end].iter().collect();
                    trailing_particles.push(MorphToken {
                        surface: p.clone(),
                        lemma: p.clone(),
                        pos: "助詞".into(),
                        sub_pos: "格助詞".into(),
                        reading: p,
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    end -= 2;
                    continue;
                }
                if end >= 3 {
                    let last = chars[end - 1];
                    if matches!(last, 'が' | 'を' | 'は' | 'に' | 'で' | 'と' | 'も' | 'の' | 'へ' | 'か' | 'ね' | 'よ') {
                        let p = last.to_string();
                        trailing_particles.push(MorphToken {
                            surface: p.clone(),
                            lemma: p.clone(),
                            pos: "助詞".into(),
                            sub_pos: "格助詞".into(),
                            reading: p,
                            ignore: true,
                            content: false,
                            annotation: false,
                        });
                        end -= 1;
                        continue;
                    }
                }
                break;
            }
            trailing_particles.reverse();

            // 2. Look for a strong JMdict suffix word inside chars[..end] (e.g. むっさい + おっさん)
            let mut split_at: Option<usize> = None;
            let body: String = chars[..end].iter().collect();
            if !d.has_exact_word(&body) && end >= 4 {
                // Find longest JMdict suffix of length >= 2 leaving a prefix of length >= 2
                for s in 2..=(end - 2) {
                    let suf: String = chars[s..end].iter().collect();
                    if suf.chars().count() >= 2 && d.has_exact_word(&suf) {
                        split_at = Some(s);
                        break;
                    }
                }
            }

            if let Some(s) = split_at {
                let left: String = chars[..s].iter().collect();
                let right: String = chars[s..end].iter().collect();
                out.push(MorphToken {
                    surface: left.clone(),
                    lemma: left.clone(),
                    pos: "形容詞".into(),
                    sub_pos: "自立".into(),
                    reading: left,
                    ignore: false,
                    content: true,
                    annotation: false,
                });
                out.push(MorphToken {
                    surface: right.clone(),
                    lemma: right.clone(),
                    pos: "名詞".into(),
                    sub_pos: "一般".into(),
                    reading: right,
                    ignore: false,
                    content: true,
                    annotation: false,
                });
                out.extend(trailing_particles);
                continue;
            } else if !trailing_particles.is_empty() {
                let mut left_tok = tok.clone();
                left_tok.surface = body.clone();
                left_tok.lemma = body.clone();
                left_tok.reading = body;
                out.push(left_tok);
                out.extend(trailing_particles);
                continue;
            }
        }
        // 3. Split OOV compound katakana blobs ONLY when ALL 2-3 parts exist in JMdict
        //    (e.g. アプリコットピューレ -> アプリコット + ピューレ, ビックリドッキリアイテム -> ビックリ + ドッキリ + アイテム)
        if chars.len() >= 6
            && tok.pos == "名詞"
            && tok.surface.chars().all(|c| ('\u{30A0}'..='\u{30FF}').contains(&c) || c == 'ー')
            && !d.has_exact_word_flex(&tok.surface)
        {
            let mut parts: Option<Vec<String>> = None;
            // Try clean 2-way split first
            for s in 3..=(chars.len() - 2) {
                let left: String = chars[..s].iter().collect();
                let right: String = chars[s..].iter().collect();
                if d.has_exact_word_flex(&left) && d.has_exact_word_flex(&right) {
                    parts = Some(vec![left, right]);
                    break;
                }
            }
            // Try clean 3-way split for 9+ char compounds (e.g. ビックリ + ドッキリ + アイテム)
            if parts.is_none() && chars.len() >= 9 {
                'outer3: for s1 in 3..=(chars.len() - 6) {
                    let p1: String = chars[..s1].iter().collect();
                    if !d.has_exact_word_flex(&p1) {
                        continue;
                    }
                    for s2 in (s1 + 3)..=(chars.len() - 3) {
                        let p2: String = chars[s1..s2].iter().collect();
                        let p3: String = chars[s2..].iter().collect();
                        if d.has_exact_word_flex(&p2) && d.has_exact_word_flex(&p3) {
                            parts = Some(vec![p1, p2, p3]);
                            break 'outer3;
                        }
                    }
                }
            }
            if let Some(segs) = parts {
                for seg in segs {
                    out.push(MorphToken {
                        surface: seg.clone(),
                        lemma: seg.clone(),
                        pos: "名詞".into(),
                        sub_pos: "一般".into(),
                        reading: katakana_to_hiragana(&seg),
                        ignore: false,
                        content: true,
                        annotation: false,
                    });
                }
                continue;
            }
        }
        out.push(tok);
    }
    out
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

/// Repairs systemic spoken-Japanese mis-parses caused by IPADIC's formal-newspaper training data
/// (い-dropped progressives + explanatory ん, swallowed particles like はね, general ai/oi -> ee i-adj contractions,
/// spoken obligation 〜なきゃ / 〜なんねえ, casual copula でしょ / んだ, katakana+い adjectives).
fn repair_colloquial_japanese(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    // Pre-pass: repair IPADIC filler theft `ね` + `えと[フィラー]` (+ `ころ`/`き`/`か`)
    // e.g. `わかんねえところ` -> IPADIC shatters into `わか + ん + ね + えと[フィラー] + ころ`!
    // Reconstructs `ねえ[助動詞:ない]` + `ところ`/`とき`/`とか`/`と` so downstream negation rules fire cleanly!
    let tokens: Vec<MorphToken> = {
        let mut pre: Vec<MorphToken> = Vec::with_capacity(tokens.len());
        let mut k = 0;
        while k < tokens.len() {
            if k + 1 < tokens.len()
                && tokens[k].surface == "ね"
                && tokens[k + 1].surface == "えと"
                && (tokens[k + 1].pos == "フィラー"
                    || pre.last().map_or(false, |p| matches!(p.pos.as_str(), "動詞" | "助動詞" | "形容詞") || p.surface.ends_with('ん')))
            {
                pre.push(MorphToken {
                    surface: "ねえ".into(),
                    lemma: "ない".into(),
                    pos: "助動詞".into(),
                    sub_pos: "*".into(),
                    reading: "ねえ".into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
                if let Some(n2) = tokens.get(k + 2) {
                    if n2.surface == "ころ" {
                        pre.push(MorphToken {
                            surface: "ところ".into(),
                            lemma: "ところ".into(),
                            pos: "名詞".into(),
                            sub_pos: "非自立".into(),
                            reading: "ところ".into(),
                            ignore: true,
                            content: false,
                            annotation: false,
                        });
                        k += 3;
                        continue;
                    } else if n2.surface == "き" && n2.pos == "名詞" {
                        pre.push(MorphToken {
                            surface: "とき".into(),
                            lemma: "とき".into(),
                            pos: "名詞".into(),
                            sub_pos: "非自立".into(),
                            reading: "とき".into(),
                            ignore: true,
                            content: false,
                            annotation: false,
                        });
                        k += 3;
                        continue;
                    } else if n2.surface == "か" && n2.pos == "助詞" {
                        pre.push(MorphToken {
                            surface: "とか".into(),
                            lemma: "とか".into(),
                            pos: "助詞".into(),
                            sub_pos: "並立助詞".into(),
                            reading: "とか".into(),
                            ignore: true,
                            content: false,
                            annotation: false,
                        });
                        k += 3;
                        continue;
                    }
                }
                pre.push(MorphToken {
                    surface: "と".into(),
                    lemma: "と".into(),
                    pos: "助詞".into(),
                    sub_pos: "接続助詞".into(),
                    reading: "と".into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
                k += 2;
                continue;
            }
            pre.push(tokens[k].clone());
            k += 1;
        }
        pre
    };

    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len() + 4);
    let mut i = 0;
    while i < tokens.len() {
        let cur = &tokens[i];
        let prev = out.last();
        let next = tokens.get(i + 1);

        // 0a. Demonstrative phrases: こう/そう/ああ/どう + いう(言う) -> こういう/そういう/ああいう/どういう (auto-ignored)
        if let Some(n) = next {
            if matches!(cur.surface.as_str(), "こう" | "そう" | "ああ" | "どう")
                && matches!(n.surface.as_str(), "いう" | "ゆう")
            {
                let merged = format!("{}{}", cur.surface, n.surface);
                out.push(MorphToken {
                    surface: merged.clone(),
                    lemma: merged.clone(),
                    pos: "連体詞".into(),
                    sub_pos: "*".into(),
                    reading: merged,
                    ignore: true,
                    content: false,
                    annotation: false,
                });
                i += 2;
                continue;
            }
            // 0b. たま + に -> たまに (occasionally / once in a while)
            if cur.surface == "たま" && n.surface == "に" && n.pos == "助詞" {
                out.push(MorphToken {
                    surface: "たまに".into(),
                    lemma: "たまに".into(),
                    pos: "副詞".into(),
                    sub_pos: "一般".into(),
                    reading: "たまに".into(),
                    ignore: false,
                    content: false,
                    annotation: false,
                });
                i += 2;
                continue;
            }
        }

        // 0c. Split IPADIC-bundled 意外と / 本当は into clean root noun + particle so parser & dict always track 意外 / 本当!
        if cur.pos == "副詞" && cur.surface == "意外と" {
            out.push(MorphToken {
                surface: "意外".into(),
                lemma: "意外".into(),
                pos: "名詞".into(),
                sub_pos: "形容動詞語幹".into(),
                reading: "いがい".into(),
                ignore: false,
                content: true,
                annotation: false,
            });
            out.push(MorphToken {
                surface: "と".into(),
                lemma: "と".into(),
                pos: "助詞".into(),
                sub_pos: "格助詞".into(),
                reading: "と".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }
        if cur.pos == "副詞" && cur.surface == "本当は" {
            out.push(MorphToken {
                surface: "本当".into(),
                lemma: "本当".into(),
                pos: "名詞".into(),
                sub_pos: "形容動詞語幹".into(),
                reading: "ほんとう".into(),
                ignore: false,
                content: true,
                annotation: false,
            });
            out.push(MorphToken {
                surface: "は".into(),
                lemma: "は".into(),
                pos: "助詞".into(),
                sub_pos: "係助詞".into(),
                reading: "は".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 0d. Spoken `あん + だ/です/けど/だよ/だね/だろ` after particle (リビングにあんだけど = あるんだ, NOT 餡!)
        if cur.surface == "あん"
            && cur.pos == "名詞"
            && prev.map_or(false, |p| p.pos == "助詞")
            && next.map_or(false, |n| matches!(n.surface.as_str(), "だ" | "です" | "だろ" | "だろう" | "でしょ" | "でしょう" | "じゃ"))
        {
            out.push(MorphToken {
                surface: "あん".into(),
                lemma: "ある".into(),
                pos: "動詞".into(),
                sub_pos: "自立".into(),
                reading: "あん".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 1. Spoken い-dropped progressive/past + explanatory ん (handles BOTH mid-line predicates AND YouTube cue-boundary splits!):
        //    待っ + て + たん + だ -> 待っ + て + た(助動詞) + ん(名詞,非自立) + だ
        //    し + てん + だろうね -> し + て(接続助詞) + ん(名詞,非自立) + だろうね
        //    [BOS] てん + のかこれ -> て(接続助詞) + ん(名詞,非自立) + のかこれ
        //    [BOS] たん + だ -> た(助動詞) + ん(名詞,非自立) + だ
        let after_te_de = prev.map_or(false, |p| {
            (p.pos == "助詞" && p.sub_pos == "接続助詞" && matches!(p.surface.as_str(), "て" | "で"))
                || (p.pos == "動詞" && (p.surface.ends_with('て') || p.surface.ends_with('で')))
        });
        let after_any_pred = prev.map_or(false, |p| {
            matches!(p.pos.as_str(), "動詞" | "形容詞" | "助動詞")
        });
        let at_cue_boundary = prev.map_or(true, |p| is_punct_or_symbol_str(&p.surface) || p.pos == "記号");
        let followed_by_expl_or_copula = is_clause_or_copula_follow(next)
            || next.map_or(false, |n| {
                matches!(
                    n.surface.as_str(),
                    "の" | "のか" | "すね" | "すよ" | "すか" | "すわ" | "すけど" | "っす" | "っすね" | "っすよ" | "っすけど" | "わけ"
                )
            });
        let is_colloq_n_tail = cur.pos == "名詞"
            && matches!(cur.surface.as_str(), "たん" | "るん" | "てん" | "でん")
            && followed_by_expl_or_copula
            && (after_te_de
                || (after_any_pred && matches!(cur.surface.as_str(), "たん" | "てん" | "でん"))
                || (at_cue_boundary && next.is_some()));
        if is_colloq_n_tail {
            if cur.surface == "たん" {
                out.push(MorphToken {
                    surface: "た".into(),
                    lemma: "た".into(),
                    pos: "助動詞".into(),
                    sub_pos: "*".into(),
                    reading: "た".into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
            } else if matches!(cur.surface.as_str(), "てん" | "でん") {
                let td = if cur.surface == "てん" { "て" } else { "で" };
                out.push(MorphToken {
                    surface: td.into(),
                    lemma: td.into(),
                    pos: "助詞".into(),
                    sub_pos: "接続助詞".into(),
                    reading: td.into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
            } else {
                out.push(MorphToken {
                    surface: "る".into(),
                    lemma: "てる".into(),
                    pos: "動詞".into(),
                    sub_pos: "非自立".into(),
                    reading: "る".into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
            }
            out.push(MorphToken {
                surface: "ん".into(),
                lemma: "ん".into(),
                pos: "名詞".into(),
                sub_pos: "非自立".into(),
                reading: "ん".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 1b. Archaic IPADIC false verb `論っ[論る=あげつらう] + て` after a noun (e.g. 逆論っていっぱいあるんだ -> 逆論 + って!)
        if cur.surface == "論っ"
            && cur.lemma == "論る"
            && next.map_or(false, |n| n.surface == "て")
            && prev.map_or(false, |p| p.pos == "名詞" && has_kanji_only(&p.surface))
        {
            if let Some(p) = out.last_mut() {
                p.surface.push('論');
                p.lemma.push('論');
                p.reading.push_str("ろん");
            }
            out.push(MorphToken {
                surface: "って".into(),
                lemma: "って".into(),
                pos: "助詞".into(),
                sub_pos: "格助詞".into(),
                reading: "って".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 2;
            continue;
        }

        // 2. Topic + final particle swallowed into verb はねる (e.g. 今日の服 + はね + 、 / これ + はね + 次回)
        let after_nominal = prev.map_or(false, |p| matches!(p.pos.as_str(), "名詞" | "助詞"));
        let next_is_verb_infl = next.map_or(false, |n| {
            (n.pos == "助動詞" && !matches!(n.lemma.as_str(), "だ" | "です"))
                || (n.pos == "助詞" && n.sub_pos == "接続助詞" && matches!(n.surface.as_str(), "て" | "ば" | "たら"))
                || (n.pos == "動詞" && matches!(n.sub_pos.as_str(), "接尾" | "非自立"))
        });
        if after_nominal
            && cur.surface == "はね"
            && cur.pos == "動詞"
            && cur.lemma == "はねる"
            && !next_is_verb_infl
        {
            out.push(MorphToken {
                surface: "は".into(),
                lemma: "は".into(),
                pos: "助詞".into(),
                sub_pos: "係助詞".into(),
                reading: "は".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            out.push(MorphToken {
                surface: "ね".into(),
                lemma: "ね".into(),
                pos: "助詞".into(),
                sub_pos: "終助詞".into(),
                reading: "ね".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 3. Colloquial かもしんない (かも + しん[名詞] + ない)
        if cur.surface == "しん"
            && cur.pos == "名詞"
            && prev.map_or(false, |p| p.surface == "かも")
            && next.map_or(false, |n| n.lemma == "ない")
        {
            out.push(MorphToken {
                surface: "しん".into(),
                lemma: "しれる".into(),
                pos: "動詞".into(),
                sub_pos: "非自立".into(),
                reading: "しん".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 4. Casual contracted copula です -> すね / すよ / すか / すけど (after ん/っ/noun/adj -> mis-parsed as 脛!)
        if cur.pos == "名詞"
            && matches!(cur.surface.as_str(), "すね" | "すよ" | "すか" | "すわ" | "すけど")
            && prev.map_or(false, |p| matches!(p.surface.as_str(), "ん" | "っ" | "の") || p.pos == "形容詞")
            && (is_clause_or_copula_follow(next) || cur.surface == "すけど")
        {
            let mut tk = cur.clone();
            tk.pos = "助動詞".into();
            tk.lemma = "です".into();
            tk.ignore = true;
            tk.content = false;
            out.push(tk);
            i += 1;
            continue;
        }

        // 5. Western/colloquial negative past 〜んかった (読まん + かった[動詞/かる] -> 助動詞)
        if cur.surface == "かった"
            && cur.pos == "動詞"
            && cur.lemma == "かる"
            && prev.map_or(false, |p| p.surface == "ん" || p.surface.ends_with('ん'))
        {
            out.push(MorphToken {
                surface: "かった".into(),
                lemma: "ない".into(),
                pos: "助動詞".into(),
                sub_pos: "*".into(),
                reading: "かった".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 6. General spoken ai/oi -> ee i-adjective contractions (verified against JMdict adj-i!):
        //    Handles BOTH hiragana & katakana: うるせ+ぇ -> うるせぇ [うるさい], うるせ+ぇな -> うるせぇ + な,
        //    ヤベ+え -> ヤベえ [やばい], すげ+え -> すげえ [すごい], いて+ぇ -> いてぇ [いたい], つれ+え -> つれえ [つらい], etc.!
        if let Some(n) = next {
            let n_s = n.surface.as_str();
            let (ee_part, trail_particle): (&str, Option<&str>) = match n_s {
                "え" | "ぇ" | "ー" => (n_s, None),
                "えな" => ("え", Some("な")),
                "ぇな" => ("ぇ", Some("な")),
                "えよ" => ("え", Some("よ")),
                "ぇよ" => ("ぇ", Some("よ")),
                "えぞ" => ("え", Some("ぞ")),
                "ぇぞ" => ("ぇ", Some("ぞ")),
                _ => ("", None),
            };
            if !ee_part.is_empty() && cur.surface.chars().count() >= 2 {
                let adj_canon: Option<String> = match cur.surface.as_str() {
                    "すげ" | "スゲ" => Some("すごい".into()),
                    "やべ" | "ヤベ" => Some("やばい".into()),
                    "うめ" | "ウメ" if cur.pos != "名詞" => Some("うまい".into()),
                    "でけ" | "デケ" => Some("でかい".into()),
                    "つえ" | "ツエ" => Some("つよい".into()),
                    "うぜ" | "ウゼ" => Some("うざい".into()),
                    _ => dict.and_then(|d| {
                        // Guard against matching a real independent noun + particle unless e-row stem matches adj-i
                        if cur.pos == "助詞" || cur.pos == "記号" || cur.pos == "助動詞" {
                            return None;
                        }
                        d.match_adj_ee_contraction(&cur.surface)
                    }),
                };
                if let Some(canon) = adj_canon {
                    out.push(MorphToken {
                        surface: format!("{}{}", cur.surface, ee_part),
                        lemma: canon,
                        pos: "形容詞".into(),
                        sub_pos: "自立".into(),
                        reading: format!("{}{}", cur.reading, ee_part),
                        ignore: false,
                        content: true,
                        annotation: false,
                    });
                    if let Some(tp) = trail_particle {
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
            }
            // 6b. Katakana + い / いい colloquial adjectives (エロ+い -> エロい, カッコ+いい -> カッコいい [格好いい])
            if cur.surface == "エロ" && n.surface == "い" {
                out.push(MorphToken {
                    surface: "エロい".into(),
                    lemma: "エロい".into(),
                    pos: "形容詞".into(),
                    sub_pos: "自立".into(),
                    reading: "えろい".into(),
                    ignore: false,
                    content: true,
                    annotation: false,
                });
                i += 2;
                continue;
            }
            if cur.surface == "カッコ" && matches!(n.surface.as_str(), "いい" | "よい" | "よく" | "よかっ" | "悪く" | "悪い") {
                let is_good = n.surface.starts_with('い') || n.surface.starts_with('よ');
                out.push(MorphToken {
                    surface: format!("{}{}", cur.surface, n.surface),
                    lemma: if is_good { "格好いい".into() } else { "格好悪い".into() },
                    pos: "形容詞".into(),
                    sub_pos: "自立".into(),
                    reading: format!("かっこ{}", n.reading),
                    ignore: false,
                    content: true,
                    annotation: false,
                });
                i += 2;
                continue;
            }
            // 6c. Spoken obligation shatter: `き` + `ゃなんねえ` / `ゃだめ` / `ゃいけ` after verb negative stem `〜な`
            //     (e.g. 出な + き + ゃなんねえ -> 出な + きゃ[助動詞] + なんねえ[なる,ign])
            if cur.surface == "き"
                && n.surface.starts_with('ゃ')
                && prev.map_or(false, |p| p.surface.ends_with('な') && matches!(p.pos.as_str(), "動詞" | "助動詞" | "形容詞"))
            {
                out.push(MorphToken {
                    surface: "きゃ".into(),
                    lemma: "なきゃ".into(),
                    pos: "助動詞".into(),
                    sub_pos: "*".into(),
                    reading: "きゃ".into(),
                    ignore: true,
                    content: false,
                    annotation: false,
                });
                let rest = n.surface.trim_start_matches('ゃ');
                if !rest.is_empty() {
                    let is_naru_neg = matches!(rest, "なんねえ" | "なんねぇ" | "なんねー" | "なんない" | "ならねえ" | "ならねぇ" | "ならない");
                    out.push(MorphToken {
                        surface: rest.into(),
                        lemma: if is_naru_neg { "なる".into() } else { rest.into() },
                        pos: if is_naru_neg { "動詞".into() } else { n.pos.clone() },
                        sub_pos: if is_naru_neg { "非自立".into() } else { n.sub_pos.clone() },
                        reading: rest.into(),
                        ignore: is_naru_neg,
                        content: !is_naru_neg,
                        annotation: false,
                    });
                }
                i += 2;
                continue;
            }
        }

        // 6d. Mis-tagged casual copula `でしょ` / `んだ` as 名詞 -> auto-ignore as 助動詞!
        if cur.pos == "名詞" && matches!(cur.surface.as_str(), "でしょ" | "んだ" | "んです" | "んだよ" | "んだね" | "んだろ") {
            let mut tk = cur.clone();
            tk.pos = "助動詞".into();
            tk.lemma = if cur.surface == "でしょ" { "でしょう".into() } else { "のだ".into() };
            tk.ignore = true;
            tk.content = false;
            out.push(tk);
            i += 1;
            continue;
        }

        // 7. Spoken contractions of basic grammar words: とこ (ところ after predicate) & あんま (あんまり, not 按摩)
        if cur.surface == "とこ"
            && cur.pos == "名詞"
            && prev.map_or(false, |p| matches!(p.pos.as_str(), "動詞" | "助動詞" | "形容詞" | "連体詞"))
        {
            let mut tk = cur.clone();
            tk.lemma = "ところ".into();
            tk.sub_pos = "非自立".into();
            tk.ignore = true;
            tk.content = false;
            out.push(tk);
            i += 1;
            continue;
        }
        if cur.surface == "あんま" && cur.pos == "名詞" {
            let mut tk = cur.clone();
            tk.lemma = "あんまり".into();
            tk.pos = "副詞".into();
            tk.sub_pos = "一般".into();
            tk.content = false;
            out.push(tk);
            i += 1;
            continue;
        }

        // 8. Mis-parsed polite verb tail `まして` (IPADIC sometimes tags `まして` as 接続詞/副詞 "still more"
        //    right after a verb stem like あり+まして, 思い+まして, 行き+まして! Only clause-initial `まして` is a conjunction.)
        if cur.surface == "まして"
            && matches!(cur.pos.as_str(), "接続詞" | "副詞")
            && prev.map_or(false, |p| p.pos == "動詞")
        {
            out.push(MorphToken {
                surface: "まし".into(),
                lemma: "ます".into(),
                pos: "助動詞".into(),
                sub_pos: "*".into(),
                reading: "まし".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            out.push(MorphToken {
                surface: "て".into(),
                lemma: "て".into(),
                pos: "助詞".into(),
                sub_pos: "接続助詞".into(),
                reading: "て".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 9. Formal noun `わけ` after a predicate mis-tagged by IPADIC as verb `わける` before colloquial `ねえ/ない`
        //    (e.g. ほっとける+わけ+ねえ+だろ -> IPADIC reads `わけ+ねえ` as negative of 分ける instead of 訳+ない!)
        if cur.surface == "わけ"
            && cur.pos == "動詞"
            && cur.lemma == "わける"
            && prev.map_or(false, |p| matches!(p.pos.as_str(), "動詞" | "形容詞" | "助動詞"))
            && next.map_or(false, |n| {
                matches!(
                    n.surface.as_str(),
                    "ない" | "ねえ" | "ねー" | "ねぇ" | "なかっ" | "なく" | "じゃ" | "で" | "が" | "は" | "も" | "だ" | "です" | "だろ" | "でしょ"
                ) || n.lemma == "ない"
            })
        {
            out.push(MorphToken {
                surface: "わけ".into(),
                lemma: "わけ".into(),
                pos: "名詞".into(),
                sub_pos: "非自立".into(),
                reading: "わけ".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        // 10. Colloquial `-ら` -> `-ん` Godan-ru verb negation contractions before ない/ねえ/ねぇ/ねー
        //     Handles BOTH single-token `わかん` + `ねえ` AND IPADIC-split `わか[わく] + ん[助動詞]` + `ねえ`!
        //     (e.g. わかん+ねえ -> わかんねえ[分かる], やん+ねえ -> やんねえ[やる], なん+ねえ -> なんねえ[なる],
        //      つまん+ねえ -> つまんねえ[つまんない], 足ん+ない -> 足んない[足りる], 知ん+ねえ -> 知んねえ[知る]!)
        let split_stem_n = next.map_or(false, |n| n.surface == "ん")
            && !cur.surface.ends_with('ん')
            && matches!(cur.pos.as_str(), "動詞" | "名詞" | "形容詞")
            && !is_punct_or_symbol_str(&cur.surface);
        if cur.surface.ends_with('ん') && cur.surface.chars().count() >= 2 || split_stem_n {
            let (base_n_surf, base_n_read, neg_idx) = if split_stem_n {
                (format!("{}ん", cur.surface), format!("{}ん", cur.reading), i + 2)
            } else {
                (cur.surface.clone(), cur.reading.clone(), i + 1)
            };
            let neg_tok = tokens.get(neg_idx);
            let neg_consume: Option<(usize, String, String)> = match neg_tok {
                Some(n)
                    if matches!(
                        n.surface.as_str(),
                        "ねえ" | "ねぇ" | "ねー" | "ない" | "なかっ" | "なく" | "なかった" | "なくて"
                    ) || (n.lemma == "ない" && matches!(n.pos.as_str(), "助動詞" | "形容詞")) =>
                {
                    Some((neg_idx - i + 1, n.surface.clone(), n.reading.clone()))
                }
                Some(n) if n.surface == "ね" => match tokens.get(neg_idx + 1) {
                    Some(n2) if matches!(n2.surface.as_str(), "え" | "ぇ" | "ー") => {
                        let s = format!("{}{}", n.surface, n2.surface);
                        Some((neg_idx - i + 2, s.clone(), s))
                    }
                    _ => None,
                },
                _ => None,
            };
            if let Some((step, neg_surf, neg_read)) = neg_consume {
                let mapped: Option<(&str, &str, bool)> = match base_n_surf.as_str() {
                    "わかん" | "分かん" | "判ん" => Some(("分かる", "動詞", false)),
                    "やん" => Some(("やる", "動詞", true)),
                    "なん" if prev.map_or(false, |p| matches!(p.surface.as_str(), "に" | "く" | "きゃ" | "なくちゃ" | "なきゃ") || p.pos == "副詞" || p.pos == "形容詞") => {
                        Some(("なる", "動詞", true))
                    }
                    "くん" if prev.map_or(false, |p| p.surface.ends_with('て') || p.surface.ends_with('で')) => {
                        Some(("くれる", "動詞", true))
                    }
                    "つまん" => Some(("つまんない", "形容詞", false)),
                    "足ん" => Some(("足りる", "動詞", false)),
                    "知ん" => Some(("知る", "動詞", false)),
                    "おわん" | "終わん" => Some(("終わる", "動詞", false)),
                    "入ん" => Some(("入る", "動詞", false)),
                    "乗ん" => Some(("乗る", "動詞", false)),
                    "取ん" => Some(("取る", "動詞", false)),
                    "切ん" => Some(("切る", "動詞", false)),
                    "帰ん" => Some(("帰る", "動詞", false)),
                    "売ん" => Some(("売る", "動詞", false)),
                    "作ん" => Some(("作る", "動詞", false)),
                    "振ん" => Some(("振る", "動詞", false)),
                    _ => None,
                };
                let resolved: Option<(String, String, bool)> = if let Some((lem, pos, ign)) = mapped {
                    Some((lem.to_string(), pos.to_string(), ign))
                } else if let Some(d) = dict {
                    // General JMdict-validated Godan-ru `-ん` contraction (only if stem itself isn't a standalone common noun!)
                    let stem = base_n_surf.trim_end_matches('ん');
                    let cand_ru = format!("{}る", stem);
                    let cur_is_common_noun = d.is_common_word(&base_n_surf) && d.has_standalone_noun(&base_n_surf);
                    if !cur_is_common_noun && stem.chars().count() >= 1 && d.has_verb(&cand_ru) {
                        let ok = if has_kanji_or_kata(&cand_ru) {
                            true
                        } else {
                            d.is_strong_kana_word(&cand_ru, "動詞", false)
                        };
                        if ok {
                            let canon = d.canonicalize_lemma(&cand_ru, "動詞");
                            let lem = if canon.is_empty() { cand_ru } else { canon };
                            let ign = is_basic_grammar_lemma(&lem, "動詞");
                            Some((lem, "動詞".to_string(), ign))
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                } else {
                    None
                };
                if let Some((lem, pos, ign)) = resolved {
                    let is_content = !ign && !is_wordmap_stopword(&lem);
                    out.push(MorphToken {
                        surface: format!("{}{}", base_n_surf, neg_surf),
                        lemma: lem,
                        pos,
                        sub_pos: if ign { "非自立".into() } else { "自立".into() },
                        reading: format!("{}{}", base_n_read, neg_read),
                        ignore: ign,
                        content: is_content,
                        annotation: false,
                    });
                    i += step;
                    continue;
                }
            }
        }

        // 11. Cue-boundary split polite auxiliary `ござい` (e.g. `ところではござい` | `ますよね。`)
        //     Never leave `ござい` as 名詞 so it doesn't look up `五罪` ("five deadly punishments")!
        if matches!(cur.surface.as_str(), "ござい" | "御座い")
            && (prev.map_or(false, |p| {
                matches!(p.surface.as_str(), "で" | "は" | "じゃ" | "て" | "お" | "ご" | "も")
                    || p.pos == "助詞"
                    || p.pos == "形容詞"
            }) || next.map_or(true, |n| {
                n.surface.starts_with("ます") || n.surface.starts_with("まし") || n.surface.starts_with("ませ")
            }))
        {
            out.push(MorphToken {
                surface: cur.surface.clone(),
                lemma: "ござる".into(),
                pos: "動詞".into(),
                sub_pos: "非自立".into(),
                reading: "ござい".into(),
                ignore: true,
                content: false,
                annotation: false,
            });
            i += 1;
            continue;
        }

        out.push(cur.clone());
        i += 1;
    }
    out
}

/// Merges IPADIC-split fixed lexical expressions & lexicalized i-adjectives (kanji+kana or kana)
/// verified directly against JMdict (`exp`/`int`/`adj-i`), e.g.:
///   `初め + まして` -> `初めまして`, `申し訳 + ない` -> `申し訳ない`, `仕方 + ない` -> `仕方ない`,
///   `おやすみ + なさい` -> `おやすみなさい`, `ごめん + なさい` -> `ごめんなさい`.
fn merge_lexical_expressions(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        // Protect bound predicate inflections attached to a preceding verb/adjective (e.g. 死な+せ+ない)
        if out.last().map_or(false, |p| {
            matches!(p.pos.as_str(), "動詞" | "形容詞" | "助動詞")
        }) && (tokens[i].pos == "助動詞"
            || (tokens[i].pos == "動詞" && matches!(tokens[i].sub_pos.as_str(), "接尾" | "非自立")))
        {
            out.push(tokens[i].clone());
            i += 1;
            continue;
        }
        let mut hit: Option<(usize, MorphToken)> = None;
        let max_k = 4.min(tokens.len() - i);
        for k in (2..=max_k).rev() {
            let slice = &tokens[i..i + k];
            if slice.iter().any(|t| is_punct_or_symbol_str(&t.surface) || !has_japanese_char(&t.surface)) {
                continue;
            }
            // Don't start a lexical expression with a standalone case particle (except honorific お/ご)
            if slice[0].pos == "助詞" {
                continue;
            }
            let span: String = slice.iter().map(|t| t.surface.as_str()).collect();
            let clen = span.chars().count();
            if !(3..=10).contains(&clen) {
                continue;
            }
            // Require a structural cue that IPADIC split a fixed expression:
            //   - ends with `まして` / `なさい` / `ない` / `ございます` / `さま` / `様` / `ください`, OR
            //   - contains a greeting/expression marker
            let last_s = slice[k - 1].surface.as_str();
            let looks_fixed_tail = matches!(
                last_s,
                "まして" | "なさい" | "ない" | "なかっ" | "なく" | "ございます" | "ございました" | "さま" | "様" | "ください" | "下さい" | "らっしゃい"
            );
            if !looks_fixed_tail {
                continue;
            }
            // Don't merge normal verb + ない (e.g. 食べない, 行かない) — only non-verb + ない (仕方ない, 申し訳ない, もったいない, だらしない)
            if last_s == "ない" && slice[0].pos == "動詞" && slice[0].sub_pos == "自立" {
                continue;
            }
            if let Some((lemma, pos)) = d.match_lexical_expression(&span) {
                let read: String = slice.iter().map(|t| t.reading.as_str()).collect();
                let is_adj = pos == "形容詞";
                hit = Some((
                    k,
                    MorphToken {
                        surface: span,
                        lemma,
                        pos,
                        sub_pos: if is_adj { "自立".into() } else { "*".into() },
                        reading: read,
                        ignore: false,
                        content: is_adj,
                        annotation: false,
                    },
                ));
                break;
            }
        }
        if let Some((k, tok)) = hit {
            out.push(tok);
            i += k;
        } else {
            out.push(tokens[i].clone());
            i += 1;
        }
    }
    out
}

/// Systemic JMdict-guided repair for pure-hiragana words shattered by IPADIC's kanji-biased lexicon:
///   1) Multi-fragment kana stems/words (e.g. `かしこ + まり + ました` -> `かしこまり[動詞:かしこまる] + ました`,
///      `うら + やま + しい` -> `うらやましい`, `もったい + ない` -> `もったいない`, `おどろ + い + た` -> `おどろいた`)
///   2) Leading 1-kana particle theft (e.g. `何か + に + おう` -> `何か + におう[動詞:匂う]`,
///      `いい + に + おい` -> `いい + におい[名詞:匂い]`, `に + ぎやか` -> `にぎやか`, `は + ずかしい` -> `はずかしい`)
/// Strictly guards against false merges on valid `noun + particle + common kana word` pairs like `彼にあう` or `学校にいく`.
fn repair_shattered_kana_words(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };

    let is_bound_pred_tail = |t: &MorphToken| -> bool {
        (t.pos == "助動詞" && !matches!(t.lemma.as_str(), "だ" | "です" | "らしい" | "みたい"))
            || (t.pos == "動詞" && t.sub_pos == "接尾")
            || (t.pos == "動詞"
                && t.sub_pos == "非自立"
                && matches!(t.lemma.as_str(), "てる" | "でる" | "ちゃう" | "じゃう" | "ちまう" | "じまう" | "とく" | "どく"))
            || (t.pos == "助詞"
                && t.sub_pos == "接続助詞"
                && matches!(t.surface.as_str(), "て" | "で" | "ば" | "たら" | "だら" | "たり" | "だり" | "ちゃ" | "じゃ"))
    };
    let is_verb_aux_tok = |t: Option<&MorphToken>| -> bool {
        let Some(n) = t else { return false };
        (n.pos == "助動詞" && !matches!(n.lemma.as_str(), "だ" | "です" | "らしい" | "みたい"))
            || (n.pos == "動詞" && matches!(n.sub_pos.as_str(), "接尾" | "非自立"))
            || (n.pos == "助詞"
                && n.sub_pos == "接続助詞"
                && matches!(n.surface.as_str(), "て" | "で" | "ば" | "たら" | "だら" | "たり" | "だり" | "ながら" | "ちゃ" | "じゃ"))
            || matches!(n.surface.as_str(), "ねえ" | "ねー" | "ねぇ" | "ん")
    };
    let is_pred_left = |p: &MorphToken| -> bool {
        matches!(p.pos.as_str(), "動詞" | "形容詞") || is_bound_pred_tail(p)
    };

    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        // Bound Inflection Shield: NEVER steal a causative/passive/negative/te-form suffix (e.g. `せ`+`ない` in 死なせない,
        // `れ`+`ない` in 殺されない, `たく`+`ない` in 行きたくない) away from its preceding predicate!
        if out.last().map_or(false, is_pred_left) && is_bound_pred_tail(&tokens[i]) {
            out.push(tokens[i].clone());
            i += 1;
            continue;
        }

        let mut merged_hit: Option<(usize, MorphToken)> = None;
        let max_k = 4.min(tokens.len() - i);

        'window: for k in (2..=max_k).rev() {
            let slice = &tokens[i..i + k];
            // Every piece in the window must be pure hiragana (no kanji, katakana, punct, spaces)
            if !slice.iter().all(|t| !t.surface.is_empty() && is_pure_hiragana(&t.surface)) {
                continue;
            }
            // Never swallow a trailing particle or polite auxiliary (let merge_verb_adj_conjugations attach ます/た/て cleanly!)
            let last = &slice[k - 1];
            if last.pos == "助詞" || matches!(last.lemma.as_str(), "ます" | "です" | "だ" | "た") {
                continue;
            }
            // Never swallow an internal polite/tense aux unless it's strictly a single shattered stem
            if slice.iter().any(|t| t.pos == "助動詞" && matches!(t.lemma.as_str(), "ます" | "です" | "だ")) {
                continue;
            }

            let span: String = slice.iter().map(|t| t.surface.as_str()).collect();
            let char_len = span.chars().count();
            if !(3..=10).contains(&char_len) {
                continue;
            }
            let next_is_aux = is_verb_aux_tok(tokens.get(i + k));
            let first = &slice[0];

            // --- Case A: Leading 1-kana particle theft (e.g. に+おう -> におう, に+おい -> におい, に+ぎやか -> にぎやか) ---
            if first.pos == "助詞" {
                if first.surface.chars().count() != 1
                    || !matches!(first.surface.as_str(), "に" | "の" | "と" | "で" | "は" | "が" | "も" | "か" | "へ")
                {
                    continue;
                }
                let Some((lemma, pos, is_strong, _base_len)) = d.match_kana_span(&span, next_is_aux) else {
                    continue;
                };
                if !is_strong {
                    continue;
                }
                let prev = out.last();
                // Left context blocks a standalone case particle (BOS, punct, predicate, adverb, copula, or non-か particle)
                let prev_blocks_particle = match prev {
                    None => true,
                    Some(p) => {
                        is_punct_or_symbol_str(&p.surface)
                            || matches!(p.pos.as_str(), "記号" | "動詞" | "形容詞" | "副詞" | "連体詞" | "助動詞" | "接続詞" | "感動詞")
                            || (p.pos == "助詞" && p.surface != "か")
                    }
                };
                // Tail weakness check: evaluate tail[0].lemma (NOT conjugated surface like `なっ` -> `なる`!),
                // and NEVER steal `に` off a basic/common verb/adj like なる/いる/ある/する/いく/くる (e.g. 石になっちゃった != 担う!).
                let tail = &slice[1..];
                let tail0_is_strong_pred = tail.len() == 1
                    && (is_basic_grammar_lemma(&tail[0].lemma, &tail[0].pos)
                        || d.is_strong_kana_word(&tail[0].lemma, &tail[0].pos, first.surface == "に")
                        || d.is_strong_kana_word(&tail[0].surface, &tail[0].pos, first.surface == "に"));
                let tail_is_weak = tail.len() >= 2 || !tail0_is_strong_pred;

                // Even if prev blocks particle, never steal `に` onto a conjugated basic verb like `なる` (`なっ`/`なり`)!
                if tail.len() == 1 && is_basic_grammar_lemma(&tail[0].lemma, &tail[0].pos) && matches!(tail[0].pos.as_str(), "動詞" | "形容詞") {
                    continue;
                }

                if prev_blocks_particle || tail_is_weak {
                    let is_content = matches!(pos.as_str(), "名詞" | "動詞" | "形容詞") && !is_wordmap_stopword(&lemma);
                    let ignore = is_basic_grammar_lemma(&lemma, &pos);
                    merged_hit = Some((
                        k,
                        MorphToken {
                            surface: span.clone(),
                            lemma,
                            pos,
                            sub_pos: if ignore { "非自立".into() } else { "自立".into() },
                            reading: span,
                            ignore,
                            content: !ignore && is_content,
                            annotation: false,
                        },
                    ));
                    break 'window;
                }
                continue;
            }

            // All-Grammar Window Shield: never merge a window composed purely of auxiliaries / bound suffixes / particles!
            let all_grammar_pieces = slice.iter().all(|t| {
                matches!(t.pos.as_str(), "助詞" | "助動詞")
                    || (t.pos == "動詞" && matches!(t.sub_pos.as_str(), "接尾" | "非自立"))
            });
            if all_grammar_pieces {
                continue;
            }

            // Valid Conjugated Predicate Shield (First-Principles):
            // NEVER hijack a real independent verb + bound verbal inflections/auxiliaries/explanatory ん
            // into a homophone noun or unrelated word!
            // Prevents: い+ない -> 以内, し+て+ん -> 支店, し+ない -> 市内, き+ない -> 機内, き+て+ん -> 起点!
            let is_valid_conjugated_verb = slice[0].pos == "動詞"
                && slice[0].sub_pos == "自立"
                && slice[1..].iter().all(|t| {
                    is_bound_pred_tail(t)
                        || t.lemma == "ない"
                        || (t.pos == "名詞" && t.sub_pos == "非自立" && matches!(t.surface.as_str(), "ん" | "の"))
                });
            if is_valid_conjugated_verb {
                continue;
            }
            // Also NEVER merge any window ending in explanatory `ん` (`名詞,非自立`) after `て`/`で`/`た`/`る` into a kanji noun!
            if last.pos == "名詞"
                && last.sub_pos == "非自立"
                && last.surface == "ん"
                && slice.iter().any(|t| matches!(t.surface.as_str(), "て" | "で" | "た" | "る"))
            {
                continue;
            }

            // --- Case B: Shattered multi-fragment kana content stem/word (e.g. かしこ+まり, ほっと+ける, うら+やま+しい, もったい+ない) ---
            let Some((lemma, pos, is_strong, base_kana_len)) = d.match_kana_span(&span, next_is_aux) else {
                continue;
            };
            // Signal B1 (grammatically impossible): noun/non-predicate immediately before a verbal auxiliary (e.g. かしこ+まり+ました!)
            let broken_before_aux = next_is_aux && pos == "動詞" && !matches!(last.pos.as_str(), "動詞" | "形容詞");
            // Signal B2: window contains a suspicious 1-char non-particle kana fragment or non-strong kana piece forming a common/uk word
            let has_weak_piece = slice.iter().any(|t| {
                (t.surface.chars().count() == 1 && t.pos != "助詞")
                    || (t.pos == "名詞" && !d.is_strong_kana_word(&t.surface, "名詞", false))
                    || (t.pos == "形容詞" && !d.is_strong_kana_word(&t.surface, "形容詞", false))
                    || (t.pos == "動詞" && t.sub_pos == "自立" && !d.is_strong_kana_word(&t.surface, "動詞", false))
            });
            // Signal B3: 4+ char single JMdict verb or i-adjective shattered across a short kana stem/adverb/geminate
            //   (e.g. ほっと+ける -> ほっとける [放っとく], ほっと+け+ない -> ほっとけない, ぶっ+とばす -> ぶっとばす, すっ+ぽかす)
            let shattered_long_pred = matches!(pos.as_str(), "動詞" | "形容詞")
                && base_kana_len >= 4
                && (has_weak_piece || first.pos == "副詞" || first.surface.contains('っ'));
            // Signal B4: 5+ char common/uk JMdict adverb/noun expression split cleanly (e.g. いつも+どおり, いまだ+かつて, もしか+したら, きょう+だい)
            let shattered_long_expr = is_strong
                && ((base_kana_len >= 5 && matches!(pos.as_str(), "副詞" | "名詞"))
                    || (span == "きょうだい" && pos == "名詞"));
            // Guard: NEVER hijack a real independent verb + negative auxiliary `ない`
            // (e.g. `い+ない` [居ない] must NEVER become `以内`, `し+ない` must NEVER become `市内`, `き+ない` must NEVER become `機内`!)
            let is_valid_verb_plus_nai = k == 2
                && slice[0].pos == "動詞"
                && slice[0].sub_pos == "自立"
                && slice[1].lemma == "ない"
                && (slice[1].pos == "助動詞"
                    || d.is_strong_kana_word(&slice[0].lemma, "動詞", false)
                    || d.is_strong_kana_word(&slice[0].surface, "動詞", false));
            if is_valid_verb_plus_nai {
                continue;
            }

            if broken_before_aux || (is_strong && has_weak_piece) || shattered_long_pred || shattered_long_expr {
                let is_content = matches!(pos.as_str(), "名詞" | "動詞" | "形容詞") && !is_wordmap_stopword(&lemma);
                let ignore = is_basic_grammar_lemma(&lemma, &pos);
                let sub_pos = if pos == "名詞" { "一般" } else if ignore { "非自立" } else { "自立" };
                merged_hit = Some((
                    k,
                    MorphToken {
                        surface: span.clone(),
                        lemma,
                        pos,
                        sub_pos: sub_pos.into(),
                        reading: span,
                        ignore,
                        content: !ignore && is_content,
                        annotation: false,
                    },
                ));
                break 'window;
            }
        }

        if let Some((k, tok)) = merged_hit {
            out.push(tok);
            i += k;
        } else {
            out.push(tokens[i].clone());
            i += 1;
        }
    }
    out
}

/// Handles edge cases where colloquial/Whisper hiragana verbs get split across a 2-kana stem + verb (e.g. こび + つか(せる) -> こびつか / こびつく).
fn merge_broken_hiragana_verbs(tokens: Vec<MorphToken>) -> Vec<MorphToken> {
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        // Case: pure-hiragana verb stem (e.g. こび / こびり) immediately followed by 動詞(自立) like つく/つくす/かける/出す in hiragana
        // ONLY merge if both are pure hiragana and the first is a short 2-3 char non-ignored hiragana verb/adv stem followed by つく/だす/こむ/きる/あう/かける
        if i + 1 < tokens.len() {
            let a = &tokens[i];
            let b = &tokens[i + 1];
            let a_hira = !a.surface.is_empty() && a.surface.chars().all(|c| ('\u{3040}'..='\u{309F}').contains(&c));
            let b_hira = !b.surface.is_empty() && b.surface.chars().all(|c| ('\u{3040}'..='\u{309F}').contains(&c));
            if a_hira
                && b_hira
                && !a.ignore
                && b.pos == "動詞"
                && b.sub_pos == "自立"
                && matches!(b.lemma.as_str(), "つく" | "付く" | "だす" | "出す" | "こむ" | "込む" | "きる" | "切る")
                && a.surface.chars().count() <= 3
                && matches!(a.pos.as_str(), "動詞" | "副詞" | "名詞")
            {
                let merged_surface = format!("{}{}", a.surface, b.surface);
                let merged_lemma = format!("{}{}", a.surface, b.lemma);
                let merged_read = format!("{}{}", a.reading, b.reading);
                out.push(MorphToken {
                    surface: merged_surface,
                    lemma: merged_lemma,
                    pos: "動詞".to_string(),
                    sub_pos: "自立".to_string(),
                    reading: merged_read,
                    ignore: false,
                    content: true,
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


fn has_kanji_or_kata(s: &str) -> bool {
    s.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || ('\u{30A0}'..='\u{30FF}').contains(&c) || c == '々')
}

fn has_kanji_only(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々')
}

/// Merges ONLY JMdict-validated compounds (NEVER invents non-JMdict words like バキ君, 波多野様, 復活液, 大時計!):
///   - Prefix + Noun when in JMdict (不自然, 無意識, お話, お金, ご飯, お父様)
///   - Numeric + Noun when in JMdict (万人, 一瞬, 一生, 半分)
///   - Compound Nouns & Kanji Suffixes when in JMdict (看護婦, 診察室, 暴力的, 世界線, 制限時間)
///   - Nominalized i-Adj + さ (大きさ, 強さ, 高さ) & Verb masu-stem + 方 (呼び方, 作り方) when in JMdict
///   - Lexicalized Noun + Adj/Adv pairs when in JMdict (気持ち悪い, 人聞き悪い, 普段どおり, 日ざし, 小間使い)
fn merge_compound_nouns(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        let mut cur = tokens[i].clone();

        // Case A: Prefix (接頭詞,名詞接続) + Noun — STRICTLY JMdict-validated so we never invent 大時計 / 小サイズ / 若子供!
        if cur.pos == "接頭詞" && i + 1 < tokens.len() {
            let next = &tokens[i + 1];
            if next.pos == "名詞"
                && !matches!(next.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
                && has_kanji_or_kata(&next.surface)
            {
                let merged = format!("{}{}", cur.surface, next.surface);
                let in_dict = dict.map(|d| d.has_exact_word(&merged)).unwrap_or(false);
                if in_dict {
                    cur.surface = merged.clone();
                    cur.lemma = merged;
                    cur.reading = format!("{}{}", cur.reading, next.reading);
                    cur.pos = "名詞".to_string();
                    cur.sub_pos = "一般".to_string();
                    cur.ignore = false;
                    cur.content = !is_wordmap_stopword(&cur.lemma);
                    i += 1;
                }
            }
        }

        // Case B: Single-kanji numeric noun (名詞,数 like 万, 一, 二, 半, 百, 千) + Noun when JMdict validates the compound (万人, 一瞬, 一生, 半分)
        if cur.pos == "名詞"
            && cur.sub_pos == "数"
            && has_kanji_only(&cur.surface)
            && cur.surface.chars().count() == 1
            && i + 1 < tokens.len()
        {
            let next = &tokens[i + 1];
            if next.pos == "名詞" && has_kanji_or_kata(&next.surface) {
                let merged = format!("{}{}", cur.surface, next.surface);
                if dict.map(|d| d.has_exact_word(&merged)).unwrap_or(false) {
                    cur.surface = merged.clone();
                    cur.lemma = merged;
                    cur.reading = format!("{}{}", cur.reading, next.reading);
                    cur.sub_pos = "一般".to_string();
                    cur.ignore = false;
                    cur.content = !is_wordmap_stopword(&cur.lemma);
                    i += 1;
                }
            }
        }

        // Case C: Chain STRICTLY JMdict-validated compound nouns (at least one side has kanji/katakana,
        //         e.g. 看護婦, そば飯, 油そば, 塩こしょう, 蓋つき, ハウスみかん — never invents バキ君 / 復活液!)
        if cur.pos == "名詞"
            && !matches!(cur.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
        {
            while i + 1 < tokens.len() {
                let next = &tokens[i + 1];
                if next.pos != "名詞" || matches!(next.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞") {
                    break;
                }
                if !has_kanji_or_kata(&cur.surface) && !has_kanji_or_kata(&next.surface) {
                    break;
                }
                // Never glue standalone honorific suffixes (様/君/殿/さん/くん/ちゃん) unless the combined word is a true JMdict entry (e.g. お父様)!
                let merged = format!("{}{}", cur.surface, next.surface);
                let in_dict = dict.map(|d| d.has_exact_word(&merged)).unwrap_or(false);
                if in_dict {
                    cur.surface = merged.clone();
                    cur.lemma = merged;
                    cur.reading = format!("{}{}", cur.reading, next.reading);
                    cur.sub_pos = "一般".to_string();
                    cur.ignore = false;
                    cur.content = !is_wordmap_stopword(&cur.lemma);
                    i += 1;
                } else {
                    break;
                }
            }
        }

        // Case D: i-Adjective stem + `さ` nominalization (大き+さ -> 大きさ, 強+さ -> 強さ, 高+さ -> 高さ)
        if cur.pos == "形容詞" && cur.sub_pos == "自立" && i + 1 < tokens.len() {
            let next = &tokens[i + 1];
            if next.surface == "さ" && next.pos == "名詞" && next.sub_pos == "接尾" {
                let merged = format!("{}さ", cur.surface);
                if dict.map(|d| d.has_exact_word(&merged)).unwrap_or(false) {
                    cur.surface = merged.clone();
                    cur.lemma = merged;
                    cur.reading = format!("{}さ", cur.reading);
                    cur.pos = "名詞".to_string();
                    cur.sub_pos = "一般".to_string();
                    cur.ignore = false;
                    cur.content = true;
                    i += 1;
                }
            }
        }

        // Case E: Verb masu-stem + Noun compound in JMdict (呼び+方 -> 呼び方, 飲み+会 -> 飲み会, 混ぜ+そば -> 混ぜそば)
        if cur.pos == "動詞" && cur.sub_pos == "自立" && cur.surface != cur.lemma && i + 1 < tokens.len() {
            let next = &tokens[i + 1];
            if next.pos == "名詞"
                && !matches!(next.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
                && (has_kanji_or_kata(&cur.surface) || has_kanji_or_kata(&next.surface))
            {
                let merged = format!("{}{}", cur.surface, next.surface);
                if dict.map(|d| d.has_exact_word(&merged)).unwrap_or(false) {
                    let next_r = if next.surface == "方" { "かた" } else { next.reading.as_str() };
                    cur.surface = merged.clone();
                    cur.lemma = merged;
                    cur.reading = format!("{}{}", cur.reading, next_r);
                    cur.pos = "名詞".to_string();
                    cur.sub_pos = "一般".to_string();
                    cur.ignore = false;
                    cur.content = true;
                    i += 1;
                }
            }
        }

        // Case F: Lexicalized Noun/Verb-stem + i-Adj compounds in JMdict
        //         (気持ち+悪い -> 気持ち悪い, 分かり+やすい -> 分かりやすい, 分かり+づらい -> 分かりづらい, 取り+にくい -> 取りにくい)
        if ((cur.pos == "名詞" && !cur.ignore) || (cur.pos == "動詞" && cur.sub_pos == "自立" && cur.surface != cur.lemma))
            && i + 1 < tokens.len()
        {
            let next = &tokens[i + 1];
            if next.pos == "形容詞"
                && (next.sub_pos == "自立"
                    || (cur.pos == "動詞"
                        && matches!(next.lemma.as_str(), "やすい" | "易い" | "にくい" | "難い" | "づらい" | "つらい" | "がたい")))
            {
                let merged_lemma = format!("{}{}", cur.surface, next.lemma);
                if dict.map(|d| d.has_adj_i(&merged_lemma)).unwrap_or(false) {
                    cur.surface = format!("{}{}", cur.surface, next.surface);
                    cur.lemma = merged_lemma;
                    cur.reading = format!("{}{}", cur.reading, next.reading);
                    cur.pos = "形容詞".to_string();
                    cur.sub_pos = "自立".to_string();
                    cur.ignore = false;
                    cur.content = true;
                    i += 1;
                }
            }
        }

        // Case G: Onomatopoeia/Adverb ending in っ/ッ + particle と (or `として`!) when JMdict has exact adv entry
        //         (チラッ+と -> チラッと, パリッ+として -> パリッと + し + て)
        if cur.pos == "副詞"
            && (cur.surface.ends_with('っ') || cur.surface.ends_with('ッ'))
            && i + 1 < tokens.len()
        {
            let next = &tokens[i + 1];
            if next.surface == "と" && next.pos == "助詞" {
                let merged = format!("{}と", cur.surface);
                if dict.map(|d| d.has_exact_word_flex(&merged)).unwrap_or(false) {
                    cur.surface = merged.clone();
                    cur.lemma = merged;
                    cur.reading = format!("{}と", cur.reading);
                    cur.ignore = false;
                    cur.content = false;
                    i += 1;
                }
            } else if next.surface == "として" && next.pos == "助詞" {
                let merged = format!("{}と", cur.surface);
                if dict.map(|d| d.has_exact_word_flex(&merged)).unwrap_or(false) {
                    cur.surface = merged.clone();
                    cur.lemma = merged;
                    cur.reading = format!("{}と", cur.reading);
                    cur.ignore = false;
                    cur.content = false;
                    out.push(cur);
                    out.push(MorphToken {
                        surface: "して".into(),
                        lemma: "する".into(),
                        pos: "動詞".into(),
                        sub_pos: "自立".into(),
                        reading: "して".into(),
                        ignore: true,
                        content: false,
                        annotation: false,
                    });
                    i += 2;
                    continue;
                }
            }
        }

        out.push(cur);
        i += 1;
    }
    out
}

/// Merges JMdict-validated compound verbs & nouns split by IPADIC:
///   1) Verb masu-stem + Verb (立ち+上げる -> 立ち上げる, 振り+下ろす -> 振り下ろす, 取り+出す -> 取り出す)
///   2) Kanji/Kana Noun + Verb (紐+づける -> 紐づける, 察+する -> 察する, たび+重なる -> たび重なる, 小間+使い -> 小間使い, 日+ざし -> 日ざし)
fn merge_compound_verbs(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        if i + 1 < tokens.len() {
            let a = &tokens[i];
            let b = &tokens[i + 1];

            // 1) Verb (連用形/masu-stem, NOT te-form) + Kanji Verb (including IPADIC 接尾/非自立 like 立ち+上げる, 取り+出す, 振り+下ろす!)
            //    Strictly JMdict-validated via `d.has_verb(&merged_lemma)`.
            if a.pos == "動詞"
                && a.sub_pos == "自立"
                && !a.surface.ends_with('て')
                && !a.surface.ends_with('で')
                && !a.surface.ends_with('っ')
                && !a.surface.ends_with('ん')
                && b.pos == "動詞"
                && matches!(b.sub_pos.as_str(), "自立" | "非自立" | "接尾")
                && has_kanji_or_kata(&a.surface)
                && has_kanji_or_kata(&b.surface)
            {
                let merged_lemma = format!("{}{}", a.surface, b.lemma);
                if d.has_verb(&merged_lemma) {
                    out.push(MorphToken {
                        surface: format!("{}{}", a.surface, b.surface),
                        lemma: merged_lemma,
                        pos: "動詞".to_string(),
                        sub_pos: "自立".to_string(),
                        reading: format!("{}{}", a.reading, b.reading),
                        ignore: false,
                        content: true,
                        annotation: false,
                    });
                    i += 2;
                    continue;
                }
            }

            // 2) Single-kanji suru-stem + する (察+する -> 察する, 達+する -> 達する, 接+する -> 接する, 発+する -> 発する)
            if a.pos == "名詞"
                && has_kanji_only(&a.surface)
                && a.surface.chars().count() == 1
                && b.pos == "動詞"
                && b.lemma == "する"
            {
                let merged_lemma = format!("{}する", a.surface);
                if d.has_verb(&merged_lemma) {
                    out.push(MorphToken {
                        surface: format!("{}{}", a.surface, b.surface),
                        lemma: merged_lemma,
                        pos: "動詞".to_string(),
                        sub_pos: "自立".to_string(),
                        reading: format!("{}{}", a.reading, b.reading),
                        ignore: false,
                        content: true,
                        annotation: false,
                    });
                    i += 2;
                    continue;
                }
            }

            // 3) Noun + Verb compound in JMdict (紐+づける, 傷+つける, たび+重なる, 小間+使い, 日+ざし, 願+わくば)
            if a.pos == "名詞"
                && !matches!(a.sub_pos.as_str(), "数" | "非自立" | "代名詞" | "特殊" | "固有名詞")
                && b.pos == "動詞"
                && b.sub_pos == "自立"
            {
                let merged_lemma = format!("{}{}", a.surface, b.lemma);
                let merged_surf = format!("{}{}", a.surface, b.surface);
                if d.has_verb(&merged_lemma) {
                    out.push(MorphToken {
                        surface: merged_surf,
                        lemma: merged_lemma,
                        pos: "動詞".to_string(),
                        sub_pos: "自立".to_string(),
                        reading: format!("{}{}", a.reading, b.reading),
                        ignore: false,
                        content: true,
                        annotation: false,
                    });
                    i += 2;
                    continue;
                } else if has_kanji_or_kata(&a.surface)
                    && d.has_exact_word(&merged_surf)
                    && (b.surface != b.lemma || (a.surface.chars().count() == 1 && has_kanji_only(&a.surface)))
                {
                    // Nominalized/adverbial split like 小間+使い -> 小間使い, 日+ざし -> 日ざし, 願+わくば -> 願わくば
                    out.push(MorphToken {
                        surface: merged_surf.clone(),
                        lemma: merged_surf,
                        pos: "名詞".to_string(),
                        sub_pos: "一般".to_string(),
                        reading: format!("{}{}", a.reading, b.reading),
                        ignore: false,
                        content: true,
                        annotation: false,
                    });
                    i += 2;
                    continue;
                }
            }
        }
        out.push(tokens[i].clone());
        i += 1;
    }
    out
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
fn merge_verb_adj_conjugations(tokens: Vec<MorphToken>) -> Vec<MorphToken> {
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        let mut cur = tokens[i].clone();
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
                        && matches!(next.sub_pos.as_str(), "接続助詞" | "並立助詞")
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

/// Catches spoken `ai/oi -> ee` i-adjective contractions whose stem IPADIC originally split as a causative verb
/// (e.g. `うる + せ + ぇ` -> merged by conjugation pass into `うるせ[売る] + ぇ` -> repaired here to `うるせぇ[うるさい]`).
fn repair_post_conjugation_adj_ee(tokens: Vec<MorphToken>, dict: Option<&LocalJmDict>) -> Vec<MorphToken> {
    let Some(d) = dict else { return tokens };
    let mut out: Vec<MorphToken> = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        if i + 1 < tokens.len() {
            let cur = &tokens[i];
            let next = &tokens[i + 1];
            let (ee_part, trail): (&str, Option<&str>) = match next.surface.as_str() {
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
                if let Some(canon) = d.match_adj_ee_contraction(&cur.surface) {
                    out.push(MorphToken {
                        surface: format!("{}{}", cur.surface, ee_part),
                        lemma: canon,
                        pos: "形容詞".into(),
                        sub_pos: "自立".into(),
                        reading: format!("{}{}", cur.reading, ee_part),
                        ignore: false,
                        content: true,
                        annotation: false,
                    });
                    if let Some(tp) = trail {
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
        let ipadic = root.join("data/ipadic.dic.zst");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !ipadic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_zst(&ipadic).expect("load ipadic");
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
        let morph = MorphAnalyzer::load_from_zst(&root.join("data/ipadic.dic.zst")).expect("ipadic");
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
        let morph = MorphAnalyzer::load_from_zst(&root.join("data/ipadic.dic.zst")).expect("ipadic");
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
        let ipadic = root.join("data/ipadic.dic.zst");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !ipadic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_zst(&ipadic).expect("load ipadic");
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
        let ipadic = root.join("data/ipadic.dic.zst");
        let jmdict_path = root.join("data/jmdict-eng.json");
        if !ipadic.exists() || !jmdict_path.exists() {
            return;
        }
        let morph = MorphAnalyzer::load_from_zst(&ipadic).expect("load ipadic");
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
}
