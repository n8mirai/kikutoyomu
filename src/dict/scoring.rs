use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum RequiredVerbClass {
    Any,
    Suru,
    Kuru,
    Ichidan,
    GodanR,
}

/// Infers required verb conjugation class from `(surface, lemma, pos)` to kill morphologically
/// impossible homophones (e.g. `して`/`した`/`しない` can NEVER be Godan `刷る`/`擦る`/`掏る`/`剃る`;
/// `きて`/`きた` can NEVER be Godan `切る`; `いて`/`いた`/`いない` can NEVER be Godan `要る`!).
pub(super) fn infer_required_verb_class(surface: &str, lemma: &str, pos: &str) -> RequiredVerbClass {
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

pub(super) fn verb_class_matches(req: RequiredVerbClass, all_pos: &[String]) -> bool {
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
pub(super) fn suru_context_godan_bonus(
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
pub(super) fn infer_contextual_reading<'a>(lemma: &str, surface: &str, before: &str, after: &str) -> Option<&'a str> {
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

pub(super) fn freq_rank_bonus(freq: &FreqStore, word: &str, reading: &str, is_kana_query: bool) -> i32 {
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

pub(super) fn has_negation_cue(s: &str) -> bool {
    const NEGS: &[&str] = &[
        "ない", "なかっ", "なく", "ねえ", "ねぇ", "ねー", "ません", "ませ", "ず", "ぬ", "ん",
        "わかん", "わから", "知ら", "見えな", "聞こえな", "できな",
    ];
    NEGS.iter().any(|n| s.contains(n))
}

#[derive(Debug, Clone, Default)]
pub(super) struct ContextProfile {
    pub(super) en_terms: HashMap<String, f32>,
    pub(super) fields: HashMap<String, f32>,
    pub(super) colloquial_register: bool,
    pub(super) before_ends_wo: bool,
    pub(super) before_ends_ga: bool,
    pub(super) before_ends_ni: bool,
    pub(super) before_ends_te: bool,
}

impl ContextProfile {
    pub(super) fn is_empty(&self) -> bool {
        self.en_terms.is_empty() && self.fields.is_empty()
    }

    pub(super) fn absorb_word(&mut self, w: &CompactWord, weight: f32) {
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

pub(super) fn is_context_candidate_slice(slice: &[char]) -> bool {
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

pub(super) fn normalize_en_stem(raw: &str) -> Option<String> {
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
pub(super) fn extract_gloss_stems(gloss: &str) -> Vec<(String, f32)> {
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
pub(super) fn expand_semantic_neighbors(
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
pub(super) fn score_sense_lesk_and_field(s: &CompactSense, ctx: &ContextProfile) -> i32 {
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
pub(super) fn score_sense_contextual(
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
pub(super) enum DeinflectKind {
    None,
    Verb,
    VerbIchidan,
    VerbGodan,
    AdjI,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum DeinflectMode {
    Exact,
    Conjugated,
    ColloqAux,
    Stem,
}

/// Fast multi-step Japanese verb/adjective de-inflector (handles polite, past, te-form, negative,
/// passive, causative, Godan potential, tai-form, i-adj inflections, and masu/a/e/onbin stems —
/// strictly distinguishing Ichidan v1 from Godan v5* so e.g. せない never falsely matches Godan 競る!).
pub(super) fn deinflect_multi(surface: &str) -> Vec<(String, DeinflectMode, DeinflectKind)> {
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

