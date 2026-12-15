#!/usr/bin/env node
/**
 * Sango Exhaustive Japanese Grammar Corpus Builder & Real Library Rarity Indexer
 *
 * Curates 440+ high-craft Japanese grammar entries flowing naturally along
 * Tae Kim's pedagogical arc -> JLPT N5/N4/N3/N2/N1 + Living Spoken Anime Cadence,
 * then scans every tokenized episode across Sango's real media library
 * (`media/<show>/.tokens/<ep>.json` + aligned `.subs_en/<ep>.srt`) to compute empirical
 * corpus frequency, show dispersion, rarity tiers, and top clean `sample_cues`.
 *
 * Output: `data/grammar_corpus.json`
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const MEDIA_DIR = path.join(ROOT, "media");
const OUT_PATH = path.join(ROOT, "data", "grammar_corpus.json");

const CONSTELLATIONS = [
  {
    id: "foundations",
    name: "Foundations",
    jp: "基礎",
    description:
      "Core sentence structure, particles, state of being, conjugation pillars, and everyday connectors.",
  },
  {
    id: "conditionals",
    name: "Conditionals",
    jp: "条件",
    description:
      "If, when, hypotheticals, necessary conditions, boundaries, and limits.",
  },
  {
    id: "contrast",
    name: "Contrast & Tension",
    jp: "逆接",
    description:
      "Even though, despite, partial concessions, expectations, and emotional friction.",
  },
  {
    id: "causation",
    name: "Reason & Consequence",
    jp: "因果",
    description:
      "Because, blame, gratitude, purpose, turning points, and inevitable outcomes.",
  },
  {
    id: "aspect_regret",
    name: "Time, Aspect & Regret",
    jp: "相・後悔",
    description:
      "Completion, preparation, trial, flow of time, compound verb feel, and hindsight.",
  },
  {
    id: "spoken",
    name: "Spoken & Anime Cadence",
    jp: "口語",
    description:
      "Colloquial contractions, sentence-ending tails, softeners, teasing, and raw emotion.",
  },
  {
    id: "nuance_formal",
    name: "Nuance, Modality & Formal",
    jp: "推量・文語",
    description:
      "Inference, obligation, precision framing, and dramatic or literary expression.",
  },
];

const RAW_ENTRIES = [];
let _order = 0;

/**
 * Compact curated entry builder.
 * @param {object} e
 */
function g(e) {
  _order += 1;
  RAW_ENTRIES.push({
    id: e.id,
    pattern: e.pattern,
    reading: e.reading,
    meaning_short: e.meaning,
    intuition: e.intuition,
    structure: e.structure,
    constellation: e.c,
    jlpt: e.jlpt,
    difficulty: e.diff,
    register: e.reg || "neutral",
    pedagogical_order: _order,
    near: e.near || [],
    matchers: {
      patterns: e.patterns || [],
      negative_guards: e.guards || [],
    },
    _regex: e.regex || null,
    fallback_examples: (e.ex || []).map(([jp, en, hl_text]) => ({
      jp,
      en,
      hl_text,
    })),
  });
}

// ============================================================================
// CHAPTER 1: FOUNDATIONS — STATE OF BEING, PARTICLES & CORE PREDICATES (Tae Kim 1-3, N5)
// ============================================================================

g({
  id: "g_da_desu",
  pattern: "〜だ / 〜です",
  reading: "だ / です",
  meaning: "is; am; are (state of being)",
  intuition:
    "Japanese doesn't need a verb like 'to be' to say what something is—you simply name the thing and declare its state with だ (casual, direct) or です (polite, composed). Think of だ as planting a crisp period of certainty at the end of a noun or な-adjective, while です wraps that same statement in everyday social warmth. You'll also notice speakers often drop だ altogether in casual conversation when the tone is already soft.",
  structure: "Noun / な-adj + だ (plain) / です (polite)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ja_nai", "g_datta_deshita", "g_wa_topic"],
  patterns: ["です", "だ。", "だよ", "だね", "だが"],
  regex: "[\\p{Script=Han}\\p{Script=Katakana}\\p{Script=Hiragana}]{2,}(です|だよ|だね|だぞ|だぜ|だわ)(?![ぁ-ん])",
  guards: ["だから", "だけど", "だって", "だけ", "だれ", "だいじょうぶ"],
  ex: [
    ["明日は大事な試験だ。", "Tomorrow is an important exam.", "だ"],
    ["この店は静かでいいですね。私の秘密の場所です。", "This shop is nice and quiet. It's my secret spot.", "です"],
  ],
});

g({
  id: "g_ja_nai",
  pattern: "〜じゃない / 〜ではない",
  reading: "じゃない / ではない",
  meaning: "is not (negative state of being)",
  intuition:
    "When something isn't what it seems, じゃない steps in to gently or firmly push the label away. It comes from では + ない fused in everyday speech, so ではない sounds crisp and written while じゃない flows off the tongue naturally. In anime dialogue, you'll also hear じゃない with a rising tone meaning 'isn't it?!'—that's the playful twin of this same negation.",
  structure: "Noun / な-adj + じゃない / ではない / じゃありません",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_da_desu", "g_ja_nakatta", "g_jan"],
  patterns: ["じゃない", "ではない", "じゃありません", "ではありません"],
  guards: ["じゃないか", "じゃないの", "じゃないかな", "わけじゃない"],
  ex: [
    ["これは偶然じゃない。", "This isn't a coincidence.", "じゃない"],
    ["彼はまだ子どもではない。", "He is not a child anymore.", "ではない"],
  ],
});

g({
  id: "g_datta_deshita",
  pattern: "〜だった / 〜でした",
  reading: "だった / でした",
  meaning: "was; were (past state of being)",
  intuition:
    "To look back on what something used to be, だ turns into だった and です becomes でした. Beyond simple past facts, speakers love using だった for sudden realizations—like spotting a friend's umbrella and murmuring 'Oh, it was yours!'—because the discovery completes a thought that was already true a moment ago.",
  structure: "Noun / な-adj + だった (plain) / でした (polite)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_da_desu", "g_ja_nakatta", "g_verb_ta"],
  patterns: ["だった", "でした"],
  guards: ["だったら", "だったのに", "だったんだ"],
  ex: [
    ["あの夏は本当に楽しかった。忘れられない思い出だった。", "That summer was truly fun. It was an unforgettable memory.", "だった"],
    ["昨日の会議は思ったより静かでした。", "Yesterday's meeting was quieter than I expected.", "でした"],
  ],
});

g({
  id: "g_ja_nakatta",
  pattern: "〜じゃなかった",
  reading: "じゃなかった",
  meaning: "was not (past negative state of being)",
  intuition:
    "Combining negation and past tense gives you じゃなかった—the casual way to clear up a past misunderstanding or remember what something wasn't. Because じゃない behaves grammatically just like an い-adjective, its past tense follows the exact same かった rhythm you'll reuse everywhere in Japanese.",
  structure: "Noun / な-adj + じゃなかった / ではなかった",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ja_nai", "g_datta_deshita", "g_verb_nakatta"],
  patterns: ["じゃなかった", "ではなかった", "じゃありませんでした"],
  guards: [],
  ex: [
    ["本当は敵じゃなかったんだ。", "He wasn't actually an enemy.", "じゃなかった"],
    ["最初はそんなに簡単ではなかった。", "At first, it wasn't that simple.", "ではなかった"],
  ],
});

g({
  id: "g_wa_topic",
  pattern: "〜は",
  reading: "は",
  meaning: "as for ~ (topic & contrast marker)",
  intuition:
    "Think of は as setting a spotlight on the stage before the real drama begins: 'As for this thing, here is what I want to say about it.' Once a topic is on stage with は, you don't have to keep repeating it in the next few sentences. When placed on something unexpected, は also carries a quiet contrastive eyebrow raise—implying 'this one is true, though maybe not the others.'",
  structure: "Noun / Phrase + は",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ga_subject", "g_mo_also", "g_da_desu"],
  patterns: ["私は", "僕は", "俺は", "今日は", "それは", "これは", "彼は", "彼女は", "ここは"],
  guards: ["ではない", "ては", "には", "とは"],
  ex: [
    ["今日は風が冷たいね。", "As for today, the wind is chilly, isn't it?", "は"],
    ["コーヒーは飲むけど、紅茶はあまり飲まない。", "Coffee I do drink, though I don't drink much tea.", "は"],
  ],
});

g({
  id: "g_mo_also",
  pattern: "〜も",
  reading: "も",
  meaning: "also; too; even (inclusive marker)",
  intuition:
    "If は singles out a topic, も opens the circle wider and says 'this one belongs in the exact same bucket too.' It naturally replaces は, が, or を, and when paired with a number or question word (誰も, 何も, 一度も), it stretches the feeling all the way to 'even' or 'not a single one.'",
  structure: "Noun / Particle + も",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_wa_topic", "g_ga_subject", "g_te_mo"],
  patterns: ["私も", "僕も", "俺も", "それも", "これも", "今日も", "誰も", "何も"],
  guards: ["もの", "もう", "もし", "もっと", "でも", "かも", "ても"],
  ex: [
    ["君が行くなら、俺も行くよ。", "If you're going, I'm going too.", "も"],
    ["こんな夜遅くに、誰もいないはずだ。", "This late at night, nobody should be here.", "も"],
  ],
});

g({
  id: "g_ga_subject",
  pattern: "〜が",
  reading: "が",
  meaning: "identifies the specific actor or focus",
  intuition:
    "Where は gently frames the conversation topic, が points a laser beam right at the specific answer or culprit. When you're introducing brand-new information, answering 'who/what did it?', or describing what's happening right in front of your eyes ('Rain is falling!'), が is the natural instinct.",
  structure: "Noun + が",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_wa_topic", "g_aru_iru", "g_ga_suki_kirai"],
  patterns: ["誰が", "何が", "雨が", "風が", "声が", "時間が", "気が"],
  guards: ["ですが", "ますが", "だが", "ながら", "がる", "がち"],
  ex: [
    ["あ、雨が降ってきた。", "Oh, it started raining!", "が"],
    ["誰が最初に気づいたの？", "Who noticed first?", "が"],
  ],
});

g({
  id: "g_no_possessive",
  pattern: "〜の",
  reading: "の",
  meaning: "of; 's; linking nouns together",
  intuition:
    "の is the quiet glue that links two nouns by narrowing down the second one through the first. Sometimes that means literal ownership ('my bag'), and just as often it means origin, category, or belonging ('a café in Tokyo', 'a friend from school'). You can even leave off the final noun when both speakers already know what you're talking about—just saying 赤いの for 'the red one.'",
  structure: "Noun A + の + Noun B",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_koto_no_nominal", "g_relative_clause", "g_no_da_nda"],
  patterns: ["私の", "俺の", "君の", "彼の", "その", "この", "あの", "みんなの"],
  guards: ["のに", "ので", "のだ", "のか", "のは", "のが", "のを"],
  ex: [
    ["これは姉の古いカメラだ。", "This is my older sister's old camera.", "の"],
    ["青い傘と赤いの、どっちがいい？", "The blue umbrella or the red one—which do you prefer?", "の"],
  ],
});

g({
  id: "g_wo_object",
  pattern: "〜を",
  reading: "を",
  meaning: "marks the direct target of an action",
  intuition:
    "Whenever an action reaches out and touches something—eating ramen, opening a window, remembering a promise—を marks the exact thing receiving that verb's energy. With movement verbs like 歩く or 飛ぶ, を also paints the path you move through, like strolling along a park trail or soaring through the sky.",
  structure: "Noun + を + Transitive / Motion Verb",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ga_subject", "g_ni_target", "g_de_location"],
  patterns: ["を飲", "を食", "を見", "を聞", "を開", "を持", "を忘", "を覚", "を探"],
  guards: ["をめぐ", "を通じ", "を問わ", "をもと", "をきっか", "を込め", "を抜き", "をもっ", "を余儀", "を禁じ", "をよそ", "を経"],
  ex: [
    ["窓を開けて、朝の空気を吸った。", "I opened the window and breathed in the morning air.", "を"],
    ["静かな川沿いの道をゆっくり歩いた。", "I walked slowly along the quiet riverside path.", "を"],
  ],
});

g({
  id: "g_ni_target",
  pattern: "〜に",
  reading: "に",
  meaning: "to; at; in; on (pinpoint target or time)",
  intuition:
    "Picture に as a dart landing cleanly on a single bullseye. That bullseye might be a destination you arrive at, a person you hand something to, a shelf where a book sits, or a crisp point on the clock like 'at seven.' Unlike で, which frames the broad stage where activity unfolds, に always points to where something lands or settles.",
  structure: "Place / Time / Recipient + に",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_de_location", "g_he_direction", "g_aru_iru"],
  patterns: ["に行く", "に来る", "に帰る", "に会う", "にある", "にいる", "に入る", "に座る"],
  guards: ["のに", "くせに", "ために", "ように", "について", "に対して", "によって", "にとって", "において"],
  ex: [
    ["七時に駅の前で待ち合わせよう。", "Let's meet in front of the station at seven.", "に"],
    ["机の上に手紙が置いてあった。", "There was a letter sitting on the desk.", "に"],
  ],
});

g({
  id: "g_de_location",
  pattern: "〜で",
  reading: "で",
  meaning: "at; in; by means of; with",
  intuition:
    "で sets the stage and hands you the tools. Use it to name the place where an action actively plays out ('studying in the library'), the tool or language you use ('writing with a pen', 'speaking in Japanese'), or even the quick cause behind an event ('cancelled due to rain'). It answers 'where is this happening?' and 'how is it being done?'",
  structure: "Place / Tool / Method + で",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ni_target", "g_he_direction", "g_kara_made"],
  patterns: ["ここで", "そこで", "あそこで", "家で", "学校で", "駅で", "電車で", "日本語で", "一人で"],
  guards: ["でも", "でさえ", "ではない", "でしょう", "でした", "です"],
  ex: [
    ["駅前の喫茶店で少し話そう。", "Let's talk for a bit at the café in front of the station.", "で"],
    ["今日は電車で行くより自転車のほうが早いよ。", "Today going by bicycle is faster than taking the train.", "で"],
  ],
});

g({
  id: "g_he_direction",
  pattern: "〜へ",
  reading: "へ",
  meaning: "toward; heading in the direction of",
  intuition:
    "Pronounced 'e' even though it's written へ, this particle feels like a compass arrow pointing toward a horizon rather than a pin stuck on a map. Saying 海へ行く highlights the journey and direction toward the sea, which is why へ often sounds slightly softer, warmer, or more poetic than に—and why letters start with '〇〇へ' ('To ...').",
  structure: "Destination / Recipient + へ",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ni_target", "g_de_location", "g_kara_made"],
  patterns: ["へ行く", "へ帰る", "へ来る", "へ向かう", "の世界へ", "のほうへ"],
  guards: ["へえ", "へん"],
  ex: [
    ["夏休みは南の島へ旅に出たい。", "Over summer break, I want to head off on a trip toward a southern island.", "へ"],
    ["未来の自分へ手紙を書いた。", "I wrote a letter to my future self.", "へ"],
  ],
});

g({
  id: "g_to_together",
  pattern: "〜と",
  reading: "と",
  meaning: "and (complete list); with someone",
  intuition:
    "と ties nouns together cleanly with zero leftovers: 'AとB' means A and B, full stop. Placed after a person, it marks your partner in an action—walking with a friend, arguing with a rival, or making a promise with someone. Think of it as two things standing side by side in direct connection.",
  structure: "Noun A + と + Noun B / Person + と + Verb",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ya_nado", "g_to_iu", "g_to_cond"],
  patterns: ["と一緒に", "と話", "と約束", "と会", "と戦", "と行", "と遊"],
  guards: ["と思う", "と言う", "として", "という", "としたら", "としても", "とはいえ", "ときたら"],
  ex: [
    ["放課後、友達とラーメンを食べに行った。", "After school, I went to eat ramen with a friend.", "と"],
    ["パンと牛乳を買ってきてくれる？", "Could you buy bread and milk for me?", "と"],
  ],
});

g({
  id: "g_ya_nado",
  pattern: "〜や〜など",
  reading: "や〜など",
  meaning: "things like A, B, and so on",
  intuition:
    "Unlike と, which closes the list, や leaves the door open—sampling a couple of representative items while hinting there are plenty more. Pairing it with など at the end softens the list even further, just like saying 'books, notebooks, and stuff like that' in relaxed English.",
  structure: "Noun A + や + Noun B (+ など)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_to_together", "g_tari_tari", "g_to_ka"],
  patterns: ["や本", "や友達", "など", "や映画", "や音楽"],
  regex: "[\\p{Script=Han}\\p{Script=Katakana}]{1,6}や[\\p{Script=Han}\\p{Script=Katakana}]{1,6}(?:など)?",
  guards: ["や否や", "やがる", "やっぱり", "やはり", "やばい", "やる"],
  ex: [
    ["机の上にはノートや辞書などが積み上がっていた。", "Notebooks, dictionaries, and the like were stacked up on the desk.", "や"],
    ["休日は映画や音楽を楽しみながらゆっくり過ごす。", "On days off, I relax while enjoying movies, music, and things like that.", "や"],
  ],
});

g({
  id: "g_kara_made",
  pattern: "〜から〜まで",
  reading: "から〜まで",
  meaning: "from A to/until B",
  intuition:
    "から marks the starting line and まで marks the finish line—whether you're measuring hours on a clock, stops on a train line, or pages in a novel. You can use either one solo ('starting from tomorrow' or 'wait until five'), and together they neatly bracket any span of time or space.",
  structure: "Start + から + End + まで",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_made_ni", "g_kara_reason", "g_ni_watatte"],
  patterns: ["からまで", "朝から夜まで", "最初から最後まで", "今から", "これから", "ここまで", "そこまで"],
  regex: "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}0-9]+から[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}0-9]+まで",
  guards: ["からには", "からして", "からすると", "からこそ", "までもない"],
  ex: [
    ["朝から晩までずっと練習していた。", "I was practicing straight through from morning until night.", "から"],
    ["駅から家まで歩いて十分くらいだよ。", "It's about a ten-minute walk from the station to my house.", "まで"],
  ],
});

g({
  id: "g_ka_question",
  pattern: "〜か",
  reading: "か",
  meaning: "question marker; or (choosing between options)",
  intuition:
    "Slip か onto the end of a polite sentence and you turn any statement into a clean question without changing word order at all. Between two nouns ('AかB'), that same questioning spark simply means 'A or B?' In casual speech, ending a plain sentence with a blunt か can sound tough or masculine—friends usually just raise their voice or use の instead.",
  structure: "Sentence + か / Noun A + か + Noun B",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ka_dou_ka", "g_kana", "g_no_ka_yo"],
  patterns: ["ですか", "ますか", "ましたか", "でしょうか", "ませんか"],
  guards: ["かもしれない", "かどうか", "かしら", "かな", "ばかりか", "どころか"],
  ex: [
    ["すみません、この席は空いていますか。", "Excuse me, is this seat open?", "か"],
    ["お茶かコーヒー、どちらがいいですか。", "Tea or coffee—which would you like?", "か"],
  ],
});

g({
  id: "g_yo_ne",
  pattern: "〜よ / 〜ね",
  reading: "よ / ね",
  meaning: "sharing new info (よ) vs. seeking warm agreement (ね)",
  intuition:
    "These two tiny sentence-enders carry half the emotional warmth of spoken Japanese. よ gently nudges new information or reassurance across to the listener ('Hey, just so you know!'), while ね invites them to nod along in shared feeling ('Right? Isn't it lovely?'). Put them together as よね and you're confirming something you're fairly sure you both agree on.",
  structure: "Sentence + よ / ね / よね",
  c: "spoken",
  jlpt: "N5",
  diff: 1,
  reg: "spoken",
  near: ["g_yo_na", "g_ze_zo", "g_sa_particle"],
  patterns: ["だよ", "ですよ", "ますよ", "だね", "ですね", "ますね", "よね"],
  guards: ["より", "よう", "よかった"],
  ex: [
    ["大丈夫、きっとうまくいくよ。", "Don't worry, it's definitely going to work out.", "よ"],
    ["今日の夕焼け、すごくきれいだね。", "Today's sunset is really gorgeous, isn't it?", "ね"],
  ],
});

g({
  id: "g_i_adj",
  pattern: "い-Adjectives (〜い / 〜くない / 〜かった)",
  reading: "い / くない / かった",
  meaning: "self-contained descriptive words that conjugate like verbs",
  intuition:
    "Unlike English adjectives, Japanese い-adjectives carry their own built-in tense and negation right on their tail—so you never stick だ directly after them! Swap the final い for くない to negate, かった for the past, and くなかった for past negative. Once you feel that rhythm (楽しい → 楽しくない → 楽しかった), you've also unlocked how 〜たい and 〜ない conjugate too.",
  structure: "Stem + い / くない / かった / くなかった",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_na_adj", "g_ni_naru", "g_tai"],
  patterns: ["くない", "かった", "くなかった", "よかった", "楽しく", "美味しく", "難しく"],
  guards: ["なかった", "じゃなかった", "たくなかった"],
  ex: [
    ["昨日の試験は思ったほど難しくなかった。", "Yesterday's exam wasn't as difficult as I thought.", "くなかった"],
    ["冷たい水を飲んだら、すごく気持ちよかった。", "When I drank cold water, it felt amazing.", "よかった"],
  ],
});

g({
  id: "g_na_adj",
  pattern: "な-Adjectives (〜な + Noun)",
  reading: "な",
  meaning: "noun-like adjectives that bridge to nouns with な",
  intuition:
    "な-adjectives behave almost identically to nouns when they finish a sentence (静かだ, 静かじゃない, 静かだった), only showing their special な bridge right before a noun (静かな部屋). Watch out for famous lookalikes like きれい (pretty) and 嫌い (disliked)—they end in い by spelling, yet live proudly in the な-adjective camp.",
  structure: "な-adj + な + Noun / な-adj + だ・です",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_i_adj", "g_da_desu", "g_ni_naru"],
  patterns: ["静かな", "きれいな", "大事な", "大切な", "好きな", "嫌いな", "変な", "有名な", "簡単な"],
  guards: ["なのに", "なので", "なんだ"],
  ex: [
    ["ここはとても静かな図書館だ。", "This is a very quiet library.", "静かな"],
    ["大切な約束を忘れるわけがない。", "There's no way I'd forget an important promise.", "大切な"],
  ],
});

g({
  id: "g_ru_u_verbs",
  pattern: "Plain Non-Past Verbs (Dictionary Form)",
  reading: "じしょけい",
  meaning: "present habit or future action in plain form",
  intuition:
    "Every Japanese verb lives in two main families—る-verbs (ichidan, like 食べる/見る) whose tail peels off cleanly, and う-verbs (godan, like 行く/話す/飲む) whose final vowel shifts across the a-i-u-e-o chart. In its dictionary form, a verb naturally covers both timeless habits ('I drink coffee') and upcoming intentions ('I'll go tomorrow'), and it's the launchpad for almost every compound grammar pattern in the language.",
  structure: "Plain Verb (Dictionary Form)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_verb_nai", "g_verb_ta", "g_masu_form"],
  patterns: ["食べる", "見る", "行く", "来る", "する", "話す", "飲む", "書く", "読む"],
  guards: [],
  ex: [
    ["毎朝六時に起きて、公園を走る。", "Every morning I wake up at six and run through the park.", "走る"],
    ["明日またここに来るよ。", "I'll come here again tomorrow.", "来る"],
  ],
});

g({
  id: "g_verb_nai",
  pattern: "〜ない (Plain Negative Verb)",
  reading: "ない",
  meaning: "do not / will not (casual & clause-building negative)",
  intuition:
    "To say you don't or won't do something in plain speech, verbs shift to their 'a'-sound stem and attach ない (飲む → 飲まない, 食べる → 食べない), with する→しない and 来る→こない. Once ない is attached, the whole verb glides like an い-adjective—opening the door to なかった, なくて, なければ, and dozens of expressive nuances.",
  structure: "Verb (未然形 / a-stem) + ない",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ru_u_verbs", "g_verb_nakatta", "g_naide_zuni"],
  patterns: ["わからない", "知らない", "できない", "行かない", "見ない", "言わない", "食べない", "しない", "こない"],
  guards: ["じゃない", "ではない", "かもしれない", "なければならない", "わけではない", "わけがない", "に違いない", "たまらない", "しょうがない"],
  ex: [
    ["そんなこと、俺は絶対に許さない。", "I'll never forgive something like that.", "許さない"],
    ["今日はもう遅いから、どこにも行かないよ。", "It's already late today, so I'm not going anywhere.", "行かない"],
  ],
});

g({
  id: "g_verb_ta",
  pattern: "〜た / 〜だ (Plain Past Verb)",
  reading: "た / だ",
  meaning: "did; has completed (plain past tense)",
  intuition:
    "The plain past mirrors the exact sound-smoothing rules of the て-form—just trading て/で for た/だ (書いた, 飲んだ, 言った, 食べた). Beyond reporting history, Japanese also uses た the instant something snaps into completion right now: spotting your lost keys and exclaiming あった! ('Found it!') or realizing わかった! ('Got it!').",
  structure: "Verb (た-form)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_te_form", "g_verb_nakatta", "g_datta_deshita"],
  patterns: ["わかった", "あった", "行った", "見た", "言った", "聞いた", "思った", "できた", "来た"],
  guards: ["たら", "たり", "たい", "ため", "たばかり", "た途端", "たところで"],
  ex: [
    ["やっと本当の意味がわかった。", "I finally understood the real meaning.", "わかった"],
    ["昨日、駅の近くで昔の同級生に会った。", "Yesterday I ran into an old classmate near the station.", "会った"],
  ],
});

g({
  id: "g_verb_nakatta",
  pattern: "〜なかった (Plain Past Negative)",
  reading: "なかった",
  meaning: "did not do",
  intuition:
    "Just like any い-adjective, plain negative 〜ない turns past simply by swapping い for かった. You'll hear it constantly in honest reflections and excuses—'I didn't know' (知らなかった), 'I couldn't make it' (間に合わなかった)—and it plugs seamlessly into conditionals like 〜なかったら.",
  structure: "Verb-ない stem + なかった",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_verb_nai", "g_verb_ta", "g_ja_nakatta"],
  patterns: ["なかった", "知らなかった", "わからなかった", "できなかった", "言わなかった", "来なかった"],
  guards: ["じゃなかった", "ではなかった", "くなかった"],
  ex: [
    ["ごめん、全然気づかなかった。", "Sorry, I didn't notice at all.", "気づかなかった"],
    ["あの日は一度も雨が降らなかった。", "It didn't rain even once that day.", "降らなかった"],
  ],
});

g({
  id: "g_masu_form",
  pattern: "〜ます / 〜ません / 〜ました",
  reading: "ます / ません / ました",
  meaning: "polite verb endings for everyday respect",
  intuition:
    "Attach ます to a verb's 'i'-stem and you instantly step into polite, socially smooth Japanese—the register you use with teachers, coworkers, strangers, and anyone outside your inner circle. Crucially, politeness only needs to appear at the very end of the sentence; inner clauses stay light and nimble in plain form.",
  structure: "Verb (連用形 / ます-stem) + ます / ません / ました / ませんでした",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "formal",
  near: ["g_da_desu", "g_ru_u_verbs", "g_masen_ka"],
  patterns: ["ます。", "ますか", "ますよ", "ますね", "ません", "ました", "ませんでした"],
  guards: ["ませんか", "ましょう"],
  ex: [
    ["明日の朝、もう一度ご連絡します。", "I will contact you once more tomorrow morning.", "します"],
    ["昨日は忙しくて、まだメールを読んでいません。", "Yesterday was busy, so I haven't read the email yet.", "いません"],
  ],
});

g({
  id: "g_aru_iru",
  pattern: "〜がある / 〜がいる",
  reading: "がある / がいる",
  meaning: "there is / exists (things vs. living beings)",
  intuition:
    "Japanese divides existence cleanly along a warm line of animacy: いる is for living things that move of their own will (people, cats, spirits), while ある is for objects, plants, ideas, and events. Pair them with に for the location ('in the room there is...') and you can paint any scene effortlessly.",
  structure: "Place + に + Thing + がある / Living Being + がいる",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ni_target", "g_ga_subject", "g_te_iru"],
  patterns: ["がある", "がいる", "があります", "がいます", "がない", "がいない", "があった", "がいた"],
  guards: ["ことがある", "わけがある", "わけがない", "はずがない", "恐れがある", "ものがある"],
  ex: [
    ["駅の裏に小さな古本屋があるよ。", "There's a little secondhand bookstore behind the station.", "がある"],
    ["ほら、屋根の上に白い猫がいる！", "Look, there's a white cat on top of the roof!", "がいる"],
  ],
});

g({
  id: "g_koto_no_nominal",
  pattern: "〜こと / 〜の (Nominalizers)",
  reading: "こと / の",
  meaning: "turning a verb phrase into a noun ('doing ~')",
  intuition:
    "Whenever you want to talk *about* an action—'reading is fun' or 'I forgot to lock the door'—you wrap a plain verb in の or こと so it can wear particles like は, が, and を. Feel the subtle warmth difference: の feels immediate, personal, and sensory (what you see, hear, or feel right there), while こと feels slightly cooler, more abstract, and conceptual.",
  structure: "Plain Verb / Adj + の / こと + Particle",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_no_possessive", "g_koto_ga_dekiru", "g_koto_ga_aru"],
  patterns: ["のは", "のが", "のを", "ことは", "ことが", "ことを"],
  guards: ["ことができる", "ことがある", "ことにする", "ことになる", "ことはない", "ことから", "ことだから", "ことには"],
  ex: [
    ["夜に音楽を聴きながら歩くのが好きだ。", "I love walking at night while listening to music.", "のが"],
    ["毎日少しずつ続けることが一番大切だ。", "Continuing little by little every day is what matters most.", "ことが"],
  ],
});

g({
  id: "g_relative_clause",
  pattern: "Modifier Clause + Noun",
  reading: "れんたいしゅうしょく",
  meaning: "describing a noun with a whole mini-sentence in front",
  intuition:
    "In English we tack descriptions *after* a noun ('the book that I bought yesterday'), whereas Japanese places the entire plain-form scene *right in front* of the noun with no 'that/which/who' word at all: 昨日買った本. Once your brain stops hunting for a 'which' and reads left-to-right like a camera zooming onto the final noun, long Japanese sentences suddenly unfold with crystal clarity.",
  structure: "Plain Verb / Adj Clause + Noun",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_no_possessive", "g_koto_no_nominal", "g_toki"],
  patterns: ["買った本", "見た夢", "住んでいる家", "言った言葉", "知っている人", "作った料理", "探している"],
  guards: [],
  ex: [
    ["昨日君が貸してくれた本、すごく面白かったよ。", "The book you lent me yesterday was super interesting.", "貸してくれた本"],
    ["あの角で笑っている人が私の兄です。", "The person smiling over at that corner is my older brother.", "笑っている人"],
  ],
});

g({
  id: "g_ga_suki_kirai",
  pattern: "〜が好きだ / 〜が嫌いだ",
  reading: "がすきだ / がきらいだ",
  meaning: "to like / to dislike",
  intuition:
    "Surprisingly for English speakers, 好き and 嫌い aren't verbs—they're な-adjectives meaning 'likable' and 'disagreeable.' That's why the thing you love takes が rather than を: literally 'as for me, music is likable.' Add 大 to get 大好き (adore) or 大嫌い (can't stand).",
  structure: "Noun + が + 好き(だ) / 嫌い(だ)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ga_subject", "g_na_adj", "g_ga_hoshii"],
  patterns: ["が好き", "が大好き", "が嫌い", "が大嫌い", "好きだ", "好きです", "嫌いだ"],
  guards: [],
  ex: [
    ["雨の日の匂いがなんだか好きなんだ。", "For some reason, I really like the smell of rainy days.", "が好き"],
    ["昔はピーマンが大嫌いだったけど、今は平気だ。", "I used to hate green peppers, but now I'm totally fine with them.", "が大嫌い"],
  ],
});

g({
  id: "g_ga_hoshii",
  pattern: "〜がほしい",
  reading: "がほしい",
  meaning: "to want (a thing)",
  intuition:
    "Just like 好き, ほしい is an adjective describing something as 'wanted/desirable' to you, so the desired object naturally pairs with が. Because you can only truly feel your own inner desires in Japanese, ほしい is used for yourself or when asking someone directly—for a third person, you'll step back with ほしがっている or ほしいらしい.",
  structure: "Noun + が + ほしい",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_tai", "g_te_hoshii", "g_ga_suki_kirai"],
  patterns: ["がほしい", "が欲しい", "ほしいんだ", "欲しいんだ", "ほしくない", "欲しくない"],
  guards: ["てほしい", "て欲しい", "でほしい", "で欲しい"],
  ex: [
    ["静かに本を読める時間がもう少しほしいな。", "I wish I had a little more time to read quietly.", "がほしい"],
    ["誕生日、何か欲しいものある？", "Is there anything you want for your birthday?", "欲しい"],
  ],
});

g({
  id: "g_tai",
  pattern: "〜たい",
  reading: "たい",
  meaning: "want to do ~",
  intuition:
    "Snap たい onto any verb's ます-stem and the whole action transforms into an い-adjective expressing your own inner urge: 食べる → 食べたい (want to eat). Because it becomes an adjective of feeling, you can mark the target with either を or が (with が leaning a touch more emotional, like 'what I really want is...').",
  structure: "Verb (ます-stem) + たい / たくない / たかった",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ga_hoshii", "g_tagaru", "g_mono_da_wish"],
  patterns: ["たい。", "たいな", "たいよ", "たいんだ", "たいです", "たくない", "たかった", "たくなかった"],
  guards: ["みたい", "たいへん", "たいした", "たいせつ", "たいものだ"],
  ex: [
    ["いつか自分の目でオーロラを見てみたい。", "Someday I want to see the aurora with my own eyes.", "見たい"],
    ["今日は疲れたから、誰とも話したくない。", "I'm exhausted today, so I don't want to talk to anyone.", "話したくない"],
  ],
});

g({
  id: "g_tagaru",
  pattern: "〜たがる",
  reading: "たがる",
  meaning: "someone else visibly wants to do ~",
  intuition:
    "Japanese respects the boundary of another person's mind—you don't baldly state 'He wants to go' with たい alone unless you soften it. Instead, 〜たがる (usually in 〜たがっている) captures the *visible signs* of someone else's desire: the way a kid tugs at your sleeve or a friend keeps glancing at the door.",
  structure: "Verb (ます-stem) + たがる / たがっている",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_tai", "g_ga_hoshii", "g_sou_da_looks"],
  patterns: ["たがる", "たがって", "たがった", "たがらない", "ほしがって", "欲しがって"],
  guards: [],
  ex: [
    ["妹もずっと一緒に行きたがっていたよ。", "My little sister was really eager to come along too.", "行きたがっていた"],
    ["彼は自分の過去についてはあまり話したがらない。", "He doesn't seem willing to talk much about his own past.", "話したがらない"],
  ],
});

g({
  id: "g_te_form",
  pattern: "〜て / 〜で (The Te-Form)",
  reading: "て / で",
  meaning: "chaining actions, soft cause, and the Swiss-army connector",
  intuition:
    "If Japanese grammar has a heartbeat, it's the て-form. On its own, it strings actions smoothly in time ('woke up, brushed my teeth, and left'), shows the manner you did something, or hints at a light, natural cause ('glad to hear that!'). Even better, it acts as the universal plug for dozens of vital expressions like ている, てみる, てしまう, and てくれる.",
  structure: "Verb-て / い-adj (〜くて) / な-adj・Noun (〜で)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_te_iru", "g_te_kara", "g_verb_ta"],
  patterns: ["起きて", "食べて", "見て", "行って", "来て", "聞いて", "話して", "うれしくて", "静かで"],
  guards: ["ている", "てる", "てしまう", "ておく", "てみる", "てある", "ていく", "てくる", "てくれる", "てあげる", "てもらう", "ても", "てから", "てください", "てはいけない"],
  ex: [
    ["家に帰って、シャワーを浴びて、すぐ寝た。", "I got home, took a shower, and went straight to sleep.", "帰って"],
    ["君が無事で本当によかった。安心したよ。", "I'm so glad you're safe. That's a relief.", "無事で"],
  ],
});

g({
  id: "g_te_iru",
  pattern: "〜ている",
  reading: "ている",
  meaning: "ongoing action or enduring state",
  intuition:
    "Many learners think ている only means '-ing', and then get surprised by 知っている ('I know') or 死んでいる ('is dead'). The unifying intuition is *continuation*: for activity verbs like 食べる, the action itself is still running; for instant-change verbs like 結婚する or 落ちる, the *resulting state* is what continues right in front of you.",
  structure: "Verb-て + いる / います",
  c: "aspect_regret",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_teru_deru", "g_te_aru", "g_te_form"],
  patterns: ["ている", "でいる", "ています", "でいます", "ていた", "でいた", "ていない", "でいない"],
  guards: ["ている場合"],
  ex: [
    ["窓の外でずっと雪が降っている。", "Snow has been falling steadily outside the window.", "降っている"],
    ["あ、財布が道に落ちているよ。", "Hey, a wallet is lying on the road.", "落ちている"],
  ],
});

g({
  id: "g_te_kudasai",
  pattern: "〜てください",
  reading: "てください",
  meaning: "please do ~ (polite request)",
  intuition:
    "Literally 'bestow this action down upon me,' てください is the everyday polite way to ask someone to do something—whether giving gentle directions or pleading for help. With close friends it can feel slightly stiff or instructional, so in casual speech you'll drop ください and simply end on a warm, rising 〜て or 〜てくれる？",
  structure: "Verb-て + ください",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "formal",
  near: ["g_naide_kudasai", "g_te_kureru", "g_nasai"],
  patterns: ["てください", "でください", "て下さい", "で下さい"],
  guards: ["ないでください"],
  ex: [
    ["もう少しゆっくり話してください。", "Please speak a little more slowly.", "話してください"],
    ["無理をせず、ここで少し休んでください。", "Don't push yourself—please rest here for a bit.", "休んでください"],
  ],
});

g({
  id: "g_naide_kudasai",
  pattern: "〜ないでください",
  reading: "ないでください",
  meaning: "please don't do ~",
  intuition:
    "Just wrap the negative ない with で and hand it to ください to ask someone kindly not to do something. It's polite without feeling cold—great for saying 'Please don't worry' (心配しないでください) or 'Please don't tell anyone.' Among friends, just end warmly with 〜ないで!",
  structure: "Verb-ない + でください",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "formal",
  near: ["g_te_kudasai", "g_naide_zuni", "g_te_wa_ikenai"],
  patterns: ["ないでください", "ないで下さい"],
  guards: [],
  ex: [
    ["どうか自分を責めないでください。", "Please don't blame yourself.", "責めないでください"],
    ["ここでは写真を撮らないでください。", "Please do not take photos here.", "撮らないでください"],
  ],
});

g({
  id: "g_te_mo_ii",
  pattern: "〜てもいい",
  reading: "てもいい",
  meaning: "it's okay to; may I ~?",
  intuition:
    "Literally 'even if (you) do this, it is good,' てもいい is the natural, relaxed way to ask for or grant permission. You can soften it politely with てもいいですか, or casually drop the も in fast speech (行ってもいい？ → 行っていい？). It always feels roomy and welcoming rather than bureaucratic.",
  structure: "Verb-て + もいい (ですか)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_te_wa_ikenai", "g_nakute_mo_ii", "g_te_mo"],
  patterns: ["てもいい", "でもいい", "てもいいですか", "でもいいですか", "ていい？", "ていいよ"],
  guards: [],
  ex: [
    ["少しだけ窓を開けてもいいですか。", "Would it be okay if I opened the window just a little?", "開けてもいい"],
    ["今日はもう帰ってもいいよ。お疲れさま。", "You can head home now. Great work today.", "帰ってもいい"],
  ],
});

g({
  id: "g_te_wa_ikenai",
  pattern: "〜てはいけない",
  reading: "てはいけない",
  meaning: "must not; you aren't allowed to ~",
  intuition:
    "Literally 'if you do this, it won't go/work,' てはいけない draws a clear red line against an action—from public rules to solemn personal promises. In natural everyday speech and anime, ては almost always fuses into ちゃ (and では into じゃ), giving you the lively spoken rhythm 〜ちゃいけない and 〜ちゃダメ.",
  structure: "Verb-て + はいけない / はだめ",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_cha_dame", "g_te_mo_ii", "g_nakereba_naranai"],
  patterns: ["てはいけない", "ではいけない", "てはいけません", "ではいけません", "てはだめ", "てはダメ"],
  guards: [],
  ex: [
    ["どんなに苦しくても、諦めてはいけない。", "No matter how painful it gets, you must not give up.", "諦めてはいけない"],
    ["この箱だけは絶対に開けてはいけません。", "You must never open this box, no matter what.", "開けてはいけません"],
  ],
});

g({
  id: "g_te_kara",
  pattern: "〜てから",
  reading: "てから",
  meaning: "after doing A, then B; ever since A",
  intuition:
    "While plain て simply lists actions in order, てから emphasizes that Step A *must finish first* before Step B can happen ('wash your hands, and *then* eat'). It also beautifully marks the starting point of an ongoing stretch of time: 'Ever since I met you, my days have changed.'",
  structure: "Verb-て + から",
  c: "aspect_regret",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ato_de", "g_te_kara_de_nai_to", "g_te_kara_to_iu_mono"],
  patterns: ["てから", "でから"],
  guards: ["てからでないと", "てからというもの"],
  ex: [
    ["よく考えてから返事をしてね。", "Think it over carefully before giving your answer.", "考えてから"],
    ["この街に来てから、もう三年になる。", "It's already been three years since I came to this town.", "来てから"],
  ],
});

g({
  id: "g_mae_ni",
  pattern: "〜前に",
  reading: "まえに",
  meaning: "before doing ~; prior to ~",
  intuition:
    "Always attach 前に to a verb's plain *non-past* dictionary form—even if the whole story happened years ago! Why? Because from the vantage point of the first event, the second action hadn't happened yet. Use it smoothly for routines ('before sleeping') or urgent windows ('before it gets dark').",
  structure: "Verb (Dictionary Form) / Nounの + 前に",
  c: "aspect_regret",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ato_de", "g_uchi_ni", "g_ni_sakidatte"],
  patterns: ["前に", "まえに"],
  guards: ["目の前に", "駅前に", "年前に", "日前に", "分前に", "時間前に", "お前に"],
  ex: [
    ["雨が強くなる前に、急いで帰ろう。", "Let's hurry home before the rain gets heavier.", "なる前に"],
    ["寝る前に少しだけ本を読むのが習慣だ。", "Reading just a little before going to sleep is my habit.", "寝る前に"],
  ],
});

g({
  id: "g_ato_de",
  pattern: "〜後で",
  reading: "あとで",
  meaning: "after doing ~; later",
  intuition:
    "The mirror twin of 前に: 後で always takes the plain *past* た-form (食べた後で), because Action A is already finished and behind you when Action B takes place. Compared with てから, 後で feels a bit looser in sequence—Action B doesn't have to follow right on Action A's heels, just sometime afterward.",
  structure: "Verb-た / Nounの + 後で",
  c: "aspect_regret",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_mae_ni", "g_te_kara", "g_ue_de"],
  patterns: ["後で", "あとで"],
  guards: [],
  ex: [
    ["授業が終わった後で、図書室で待ってるよ。", "After class finishes, I'll be waiting in the library.", "終わった後で"],
    ["仕事の後でみんなと一杯飲むのが楽しみだ。", "I look forward to grabbing a drink with everyone after work.", "の後で"],
  ],
});

g({
  id: "g_toki",
  pattern: "〜とき",
  reading: "とき",
  meaning: "when; at the time that ~",
  intuition:
    "とき simply means 'time,' and any plain-form clause can slide right in front of it to frame *when* something happens. Pay attention to the delicious tense shift: 日本に行くとき means 'on your way *before* arriving in Japan,' while 日本に行ったとき means '*once* you've arrived in Japan.'",
  structure: "Plain Clause / Nounの + とき (に)",
  c: "aspect_regret",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_aida", "g_uchi_ni", "g_tara_cond"],
  patterns: ["とき", "時、", "時に", "時は", "ときの"],
  guards: ["ときどき", "時々", "時間", "時代", "時計", "同時", "一時"],
  ex: [
    ["困ったときは、いつでも遠慮なく呼んでくれ。", "Whenever you're in trouble, call on me without hesitation.", "困ったとき"],
    ["子どものとき、よくこの川で遊んでいた。", "When I was a kid, I used to play by this river all the time.", "子どものとき"],
  ],
});

g({
  id: "g_aida",
  pattern: "〜間 / 〜間に",
  reading: "あいだ / あいだに",
  meaning: "all during (間) vs. at some point while (間に)",
  intuition:
    "That single に makes all the difference in how you picture time! 〜間 (without に) stretches across the entire span—Action B runs continuously for the whole time A lasts ('while you were out, I kept cleaning'). Add に (〜間に) and Action B drops into one brief moment inside that window ('while you were out, a package arrived').",
  structure: "Verb-ている / Adj / Nounの + 間 (に)",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_toki", "g_uchi_ni", "g_saichuu_ni"],
  patterns: ["間に", "間、", "間は", "あいだに", "あいだ"],
  guards: ["人間", "時間", "空間", "瞬間", "週間", "年間", "仲間", "間違い"],
  ex: [
    ["私が寝ている間に、外は真っ白になっていた。", "While I was asleep, everything outside turned pure white.", "寝ている間に"],
    ["夏休みの間、ずっと祖母の家で過ごした。", "For the whole summer break, I stayed at my grandmother's house.", "の間"],
  ],
});

g({
  id: "g_nagara",
  pattern: "〜ながら",
  reading: "ながら",
  meaning: "while doing A, simultaneously doing B",
  intuition:
    "When one person juggles two actions at the exact same moment—humming while cooking, smiling while crying—ながら locks them together. The *main* action always goes second, while the background companion action attaches to ながら. Later on you'll also meet its contrastive cousin ながらも ('even while...').",
  structure: "Verb (ます-stem) + ながら + Main Verb",
  c: "aspect_regret",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_nagara_mo", "g_tsutsu", "g_aida"],
  patterns: ["ながら"],
  guards: ["ながらも", "残念ながら", "昔ながら", "生まれながら"],
  ex: [
    ["コーヒーを飲みながら、ゆっくり計画を立てよう。", "Let's slowly make our plan while drinking coffee.", "飲みながら"],
    ["彼女は涙を拭いながら、小さく笑った。", "Wiping away her tears, she gave a small smile.", "拭いながら"],
  ],
});

g({
  id: "g_tari_tari",
  pattern: "〜たり〜たりする",
  reading: "たり〜たりする",
  meaning: "doing things like A and B (non-exhaustive actions)",
  intuition:
    "Just as や samples nouns without listing everything, たり samples actions or shifting states with a breezy, unhurried vibe. You can list two matching activities ('watching movies, reading, and so on'), or pair opposites ('going back and forth', 'laughing and crying')—and don't forget to close the rhythm with する.",
  structure: "Verb-た + り + Verb-た + りする",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ya_nado", "g_te_form", "g_nari_to"],
  patterns: ["たり、", "たりする", "たりして", "たりした", "だりする", "だりして"],
  guards: ["あたり", "ふたり", "ひとり", "ぴったり", "ゆったり", "ばったり", "だったり"],
  ex: [
    ["休みの日は掃除をしたり、好きな音楽を聴いたりしている。", "On days off, I do things like clean up and listen to my favorite music.", "したり"],
    ["今日は雨が降ったりやんだり、変な天気だね。", "It's been raining on and off today—weird weather, huh?", "降ったり"],
  ],
});

g({
  id: "g_koto_ga_dekiru",
  pattern: "〜ことができる",
  reading: "ことができる",
  meaning: "to be able to; can do ~",
  intuition:
    "By turning a verb into a noun with こと and pairing it with できる ('to come into being / be doable'), you get the clearest, most universal way to express ability or possibility. It sounds slightly more measured and explicit than the snappy potential verb form—and it works effortlessly even for tricky verbs.",
  structure: "Verb (Dictionary Form) + ことができる",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_potential", "g_koto_no_nominal", "g_eru_uru"],
  patterns: ["ことができる", "ことができます", "ことができた", "ことができない", "ことができなかった"],
  guards: [],
  ex: [
    ["ここからは晴れた日に富士山を見ることができる。", "From here, you can see Mt. Fuji on clear days.", "見ることができる"],
    ["君のおかげで、無事に間に合うことができたよ。", "Thanks to you, I was able to make it in time safely.", "間に合うことができた"],
  ],
});

g({
  id: "g_potential",
  pattern: "Potential Form (〜られる / 〜える)",
  reading: "かのうけい",
  meaning: "can do ~ (direct verb potential)",
  intuition:
    "In natural speech, Japanese loves folding 'can' straight into the verb itself: う-verbs shift to their 'e'-row + る (行く→行ける, 飲む→飲める), while る-verbs take られる—though in everyday conversation almost everyone shortens 食べられる to 食べれる (the famous ら-dropping). Notice how the object often shifts from を to が because you're now describing a state of capability.",
  structure: "う-verb (e-stem + る) / る-verb (stem + られる・れる)",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_koto_ga_dekiru", "g_passive", "g_you_ni_naru"],
  patterns: ["できる", "行ける", "食べられる", "見られる", "話せる", "読める", "飲める", "使える", "信じられない", "眠れない"],
  guards: [],
  ex: [
    ["この店なら、夜遅くでも温かい蕎麦が食べられるよ。", "At this shop, you can eat warm soba even late at night.", "食べられる"],
    ["緊張して、昨夜は全然眠れなかった。", "I was so nervous I couldn't sleep at all last night.", "眠れなかった"],
  ],
});

g({
  id: "g_volitional",
  pattern: "〜よう / 〜おう (Volitional Form)",
  reading: "いしけい",
  meaning: "let's ~; I think I'll ~",
  intuition:
    "The volitional form is the warm sound of leaning forward into a decision. Spoken to a friend, 行こう! means 'Let's go!' Spoken quietly to yourself, そろそろ帰ろう means 'Alright, I think I'll head home.' It's also the building block for 〜ようと思う ('thinking of doing') and 〜ようとする ('trying to').",
  structure: "う-verb (o-stem + う) / る-verb (stem + よう) / しよう / こよう",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_masen_ka", "g_you_to_suru", "g_tsumori"],
  patterns: ["行こう", "しよう", "見よう", "食べよう", "帰ろう", "話そう", "頑張ろう", "待とう", "始めよう"],
  guards: ["ように", "ようだ", "ようと", "ようが"],
  ex: [
    ["よし、今日から新しい一歩を踏み出そう。", "Alright, starting today let's take a new step forward.", "踏み出そう"],
    ["雨がやんだら、二人で海を見に行こうよ。", "Once the rain stops, let's go see the ocean together.", "行こう"],
  ],
});

g({
  id: "g_masen_ka",
  pattern: "〜ませんか / 〜ましょう",
  reading: "ませんか / ましょう",
  meaning: "won't you ~? / let's ~ (polite invitations)",
  intuition:
    "Asking 〜ませんか ('won't you...?') is the gentle, considerate way to invite someone—it leaves them full breathing room to accept or decline gracefully. 〜ましょう ('let's!') is warmer and more decisive, great once you're both on board, or as 〜ましょうか when offering a helping hand ('Shall I carry that for you?').",
  structure: "Verb (ます-stem) + ませんか / ましょう (か)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "formal",
  near: ["g_volitional", "g_masu_form", "g_te_kudasai"],
  patterns: ["ませんか", "ましょう", "ましょうか"],
  guards: [],
  ex: [
    ["今度の週末、一緒にお昼でも食べませんか。", "Won't you grab lunch together sometime this weekend?", "食べませんか"],
    ["重いですね。途中まで持ちましょうか。", "That looks heavy. Shall I carry it partway for you?", "持ちましょうか"],
  ],
});

g({
  id: "g_tsumori",
  pattern: "〜つもりだ",
  reading: "つもりだ",
  meaning: "intend to; plan to; act as if",
  intuition:
    "つもり voices a settled intention you've already made up your mind about—stronger than a passing whim, yet still personal rather than an official contract. You can also place a past verb in front (謝ったつもりだ) to say 'I meant to / in my mind I already did,' often with a touch of irony when reality didn't match.",
  structure: "Verb (Plain Non-Past / ない) + つもりだ",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_volitional", "g_koto_ni_suru", "g_you_to_suru"],
  patterns: ["つもりだ", "つもりです", "つもりは", "つもりない", "つもりだった", "つもりで"],
  guards: [],
  ex: [
    ["来年こそ、自分の店を開くつもりだ。", "Next year for sure, I intend to open my own shop.", "つもりだ"],
    ["君を傷つけるつもりなんて、これっぽっちもなかったんだ。", "I didn't have the slightest intention of hurting you.", "つもり"],
  ],
});

g({
  id: "g_koto_ga_aru",
  pattern: "〜ことがある",
  reading: "ことがある",
  meaning: "have experienced doing ~ (past) / sometimes happens (present)",
  intuition:
    "Watch the verb right in front of ことがある! With a *past* た-verb (行ったことがある), it asks or shares life experience: 'Have you ever been to Kyoto?' With a *non-past* dictionary verb (行くことがある), it shifts gracefully to 'There are times when I go'—capturing occasional habits without claiming they happen all the time.",
  structure: "Verb-た + ことがある (experience) / Verb-dict + ことがある (sometimes)",
  c: "aspect_regret",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_koto_no_nominal", "g_koto_ga_dekiru", "g_koto_wa_nai"],
  patterns: ["ことがある", "ことがあります", "ことがない", "ことがありません", "ことがあった"],
  guards: [],
  ex: [
    ["流れ星をこの目で見たことがある？", "Have you ever seen a shooting star with your own eyes?", "見たことがある"],
    ["たまに無性に昔のゲームをやりたくなることがある。", "Every now and then, there are times I get a sudden urge to play old games.", "なることがある"],
  ],
});

g({
  id: "g_hou_ga_ii",
  pattern: "〜ほうがいい",
  reading: "ほうがいい",
  meaning: "it's better to ~; you'd better ~",
  intuition:
    "When giving friendly advice, Japanese surprisingly favors the *past* た-form before ほうがいい (休んだほうがいい)—as if picturing the relief of already having done it! For advising *not* to do something, use plain ない (行かないほうがいい). Be gentle with seniors, though: because it leans decisive, softening it with かもしれません keeps it warm.",
  structure: "Verb-た / Verb-ない + ほうがいい",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_yori_no_hou_ga", "g_beki_da", "g_ba_yokatta"],
  patterns: ["ほうがいい", "方がいい", "ほうが良い", "ほうがまし", "方がいいよ", "ほうがいいよ"],
  guards: [],
  ex: [
    ["顔色が悪いよ。今日は早く帰って休んだほうがいい。", "You look pale. You'd better head home early and rest today.", "休んだほうがいい"],
    ["あまり無理はしないほうがいいと思うよ。", "I think it's better not to push yourself too hard.", "しないほうがいい"],
  ],
});

g({
  id: "g_yori_no_hou_ga",
  pattern: "〜より〜のほうが",
  reading: "より〜のほうが",
  meaning: "B is more ~ than A",
  intuition:
    "より sets the benchmark ('compared to A'), and のほうが tilts the scale toward the winner ('the B side is more...'). In everyday speech you'll often drop one half when context is obvious—just saying こっちのほうが好き! ('I like this one better!') or 思ったより近い ('closer than I thought!').",
  structure: "A + より + B (+ のほう) + が + Adj/Verb",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ichiban", "g_hodo_nai", "g_hou_ga_ii"],
  patterns: ["より", "のほうが", "の方が"],
  guards: ["よりによって", "もとより", "というより", "なにより", "何より"],
  ex: [
    ["思ったよりずっと簡単に解けたね。", "That solved way more easily than I expected.", "思ったより"],
    ["夏より冬のほうが星がきれいに見える。", "The stars look clearer in winter than in summer.", "より"],
  ],
});

g({
  id: "g_ichiban",
  pattern: "〜が一番",
  reading: "がいちばん",
  meaning: "the most ~; number one",
  intuition:
    "Japanese doesn't bother with '-est' endings like 'tallest' or 'happiest'—you just crown something with 一番 ('number one') right before the adjective or verb. Pair it with の中で ('among...') to name the category, and it works naturally for everything from favorite foods to deepest regrets.",
  structure: "(Group + の中で) + Subject + が一番 + Adj/Verb",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_yori_no_hou_ga", "g_hodo_no_mono", "g_hodo_nai"],
  patterns: ["が一番", "がいちばん", "一番好き", "一番大事", "一番大切", "一番強"],
  guards: [],
  ex: [
    ["四季の中で、秋が一番過ごしやすい。", "Out of the four seasons, autumn is the most pleasant.", "が一番"],
    ["結局、素直に謝るのが一番だよ。", "In the end, apologizing honestly is the best thing.", "一番"],
  ],
});

g({
  id: "g_hodo_nai",
  pattern: "〜ほど〜ない",
  reading: "ほど〜ない",
  meaning: "not as ~ as A",
  intuition:
    "When you want to downplay something gently against a benchmark, ほど〜ない says 'it doesn't reach the level of A.' It's softer and more natural than flipping a comparison with より—saying 'Today isn't as cold as yesterday' feels like breathing a small sigh of relief.",
  structure: "A + ほど + Negative Adj/Verb",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_yori_no_hou_ga", "g_hodo", "g_hodo_no_koto_dewa_nai"],
  patterns: ["ほどじゃない", "ほどではない", "ほど難しくない", "ほど怖くない", "ほど寒くない", "ほど高くない"],
  regex: "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}]{2,}(ほど)[^。！？]{1,12}(?:ない|ません)",
  guards: ["ほどのことではない"],
  ex: [
    ["見た目ほど怖くはないよ、あの先生。", "That teacher isn't as scary as they look.", "ほど"],
    ["今年は去年ほど暑くならないといいね。", "I hope it doesn't get as hot this year as it did last year.", "ほど"],
  ],
});

g({
  id: "g_ni_naru",
  pattern: "〜になる / 〜くなる",
  reading: "になる / くなる",
  meaning: "to become ~ (natural transition of state)",
  intuition:
    "なる captures change that unfolds organically—seasons cooling down, a child growing up, or a quiet room turning lively. Nouns and な-adjectives bridge into it with に (静かになる, 大人になる), while い-adjectives shed their い for く (寒くなる, 強くなる).",
  structure: "Noun・な-adj + になる / い-adj (〜く) + なる",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ni_suru", "g_you_ni_naru", "g_koto_ni_naru"],
  patterns: ["になる", "になった", "になります", "くなる", "くなった", "くなります"],
  guards: ["ようになる", "ことになる", "癖になる", "気になる"],
  ex: [
    ["夕方になると、急に風が涼しくなる。", "Once evening rolls around, the wind suddenly turns cool.", "涼しくなる"],
    ["いつかみんなに頼られる先輩になりたい。", "Someday I want to become a senior everyone can rely on.", "になりたい"],
  ],
});

g({
  id: "g_ni_suru",
  pattern: "〜にする / 〜くする",
  reading: "にする / くする",
  meaning: "to decide on ~; to deliberately make something ~",
  intuition:
    "If なる is change that happens on its own, する is change *you* put your hands on. Pointing at a menu and saying ラーメンにする! means 'I'll go with ramen!' Pairing it with an adjective (音を小さくする, 部屋をきれいにする) means actively making something quieter or cleaner.",
  structure: "Noun・な-adj + にする / い-adj (〜く) + する",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_ni_naru", "g_you_ni_suru", "g_koto_ni_suru"],
  patterns: ["にする", "にした", "にします", "にしよう", "くする", "くした", "くして"],
  guards: ["ようにする", "ことにする", "気にする", "別にする", "にしては", "にしても", "にしろ"],
  ex: [
    ["うーん、今日は冷たい抹茶ラテにしようかな。", "Hmm, maybe I'll go with an iced matcha latte today.", "にしよう"],
    ["テレビの音をもう少し小さくしてくれる？", "Could you turn the TV volume down a little?", "小さくして"],
  ],
});

g({
  id: "g_dake",
  pattern: "〜だけ",
  reading: "だけ",
  meaning: "only; just; as much as",
  intuition:
    "だけ draws a clean, neutral circle around 'just this much and no more'—without the heavy emotional frustration of しかない. It can cozy up to nouns ('just water'), numbers ('just five minutes'), or verbs ('just watching'), and even say 'as much as you like' in 好きなだけ.",
  structure: "Noun / Plain Verb / Adj + だけ",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_shika_nai", "g_bakari", "g_dake_de_naku"],
  patterns: ["だけ", "だけど", "だけで", "だけは", "だけが"],
  guards: ["だけでなく", "だけあって", "だけに", "だけまし", "だけのことはある", "だけど"],
  ex: [
    ["あと五分だけ待っててくれない？", "Could you wait for me just five more minutes?", "だけ"],
    ["遠慮しないで、好きなだけ食べていいよ。", "Don't hold back—eat as much as you want.", "好きなだけ"],
  ],
});

g({
  id: "g_shika_nai",
  pattern: "〜しかない",
  reading: "しかない",
  meaning: "nothing but ~; no choice left but to ~",
  intuition:
    "Unlike breezy だけ, しか always demands a negative ending and carries a palpable sigh of scarcity or cornered resolve. Saying 千円しかない feels like 'I *only* have a lousy thousand yen left,' and attaching it to a verb (やるしかない!) becomes the iconic anime battle cry: 'There's nothing left to do but go for it!'",
  structure: "Noun / Verb (Dictionary Form) + しか + Negative",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_dake", "g_zaru_wo_enai", "g_bakari"],
  patterns: ["しかない", "しかありません", "しかなかった", "しかいない", "しかできない", "しか知らない"],
  guards: [],
  ex: [
    ["ここまで来たら、最後まで信じて進むしかない。", "Now that we've come this far, all we can do is trust and push forward to the end.", "進むしかない"],
    ["冷蔵庫には卵が二つしか残っていなかった。", "There were only two eggs left in the fridge.", "しか"],
  ],
});

g({
  id: "g_bakari",
  pattern: "〜ばかり",
  reading: "ばかり",
  meaning: "nothing but ~; always doing ~",
  intuition:
    "Where だけ cleanly limits quantity, ばかり notices an overwhelming pattern—often with an affectionate eye-roll or exasperated sigh. Someone eating 甘いものばかり eats practically nothing but sweets; someone 遊んでばかりいる is goofing off nonstop. In fast speech it often relaxes into ばっかり or ばっか.",
  structure: "Noun / Verb-て + ばかり (いる)",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_dake", "g_bakari_ta", "g_te_bakari"],
  patterns: ["ばかり", "ばっかり", "ばっか"],
  guards: ["たばかり", "ばかりか", "ばかりに", "ばかりでなく", "んばかり"],
  ex: [
    ["あの人はいつも人の心配ばかりしている。", "That person is always worrying about everyone else.", "ばかり"],
    ["スマホばっかり見てないで、少し外に出ようよ。", "Stop staring at your phone nonstop and let's step outside.", "ばっかり"],
  ],
});

g({
  id: "g_made_ni",
  pattern: "〜までに",
  reading: "までに",
  meaning: "by [a deadline]; no later than ~",
  intuition:
    "Compare まで and までに the same way you compared 間 and 間に! まで means doing something continuously *until* five o'clock, while adding に snaps a crisp deadline pin on the calendar: 'Finish it *by* five o'clock—any moment before then is fair game.'",
  structure: "Time / Verb (Dictionary Form) + までに",
  c: "conditionals",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_kara_made", "g_mae_ni", "g_uchi_ni"],
  patterns: ["までに"],
  guards: [],
  ex: [
    ["金曜日の夕方までにレポートを出さなきゃいけない。", "I have to turn in the report by Friday evening.", "までに"],
    ["暗くなるまでに山の麓へ戻ろう。", "Let's get back to the foot of the mountain before it gets dark.", "までに"],
  ],
});

// ============================================================================
// CHAPTER 2: CORE CONNECTORS, QUOTING, CONDITIONALS, VOICE & MODALITY (Tae Kim 4-5, N4)
// ============================================================================

g({
  id: "g_to_iu",
  pattern: "〜と言う / 〜って言う",
  reading: "という / っていう",
  meaning: "to say ~; called ~; named ~",
  intuition:
    "The quoting particle と acts like invisible quotation marks right after whatever was spoken—whether word-for-word or paraphrased. In casual conversation と shrinks smoothly into って, and placed before a noun (〇〇という人), it introduces unfamiliar names cleanly: 'a person named...' or 'a town called...'",
  structure: "Clause / Name + と (って) + 言う",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_to_omou", "g_to_iu_koto", "g_tte_iu_ka"],
  patterns: ["と言う", "という", "と言った", "と言っていた", "って言う", "って言った", "っていう"],
  guards: ["というか", "っていうか", "ということ", "というより", "というもの", "というわけ", "と言っても過言"],
  ex: [
    ["彼は『また必ず戻ってくる』と言った。", "He said, 'I will definitely come back again.'", "と言った"],
    ["駅前に『陽だまり』という小さなパン屋があるよ。", "There's a little bakery called 'Hidamari' in front of the station.", "という"],
  ],
});

g({
  id: "g_to_omou",
  pattern: "〜と思う",
  reading: "とおもう",
  meaning: "I think that ~; I feel that ~",
  intuition:
    "Because Japanese values soft, non-imposing expression, wrapping your opinion in と思う ('I think...') or と思っている ('I've been thinking...') feels completely natural and warm. The clause before と stays crisp in plain form even in polite sentences—ending only with 思います at the very tail.",
  structure: "Plain Clause + と思う / と思っている",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_to_iu", "g_darou_deshou", "g_kamoshirenai"],
  patterns: ["と思う", "と思います", "と思った", "と思って", "と思ってる", "と思っている"],
  guards: ["と思ったら", "と思うと", "かと思うと", "かと思ったら"],
  ex: [
    ["やっぱり、正直に話したほうがいいと思うよ。", "Honestly, I think it's better to talk about it openly.", "と思う"],
    ["最初はずっと無理だと思っていたんだ。", "At first, I honestly thought it would be impossible.", "と思っていた"],
  ],
});

g({
  id: "g_ka_dou_ka",
  pattern: "〜かどうか",
  reading: "かどうか",
  meaning: "whether or not ~",
  intuition:
    "When you want to tuck a yes-or-no question inside a bigger sentence—'I don't know *whether* it's true' or 'Let's check *if* the shop is open'—かどうか bridges them seamlessly. Notice you drop だ after nouns and な-adjectives right before かどうか (本当かどうか, not 本当だかどうか).",
  structure: "Plain Clause (no だ) + かどうか",
  c: "conditionals",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_question_word_ka", "g_ka_question", "g_kamoshirenai"],
  patterns: ["かどうか"],
  guards: [],
  ex: [
    ["その噂が本当かどうか、まだ誰にもわからない。", "Nobody knows yet whether that rumor is true or not.", "かどうか"],
    ["間に合うかどうか不安だったけど、走ってよかった。", "I was anxious about whether I'd make it in time, so I'm glad I ran.", "かどうか"],
  ],
});

g({
  id: "g_question_word_ka",
  pattern: "Question Word + 〜か (Embedded Question)",
  reading: "ぎもんし + か",
  meaning: "who / what / where / why ~ (inside a sentence)",
  intuition:
    "Whenever a question word like 誰, 何, いつ, or どうして sits inside a larger thought ('I wonder *where* he went' or 'Tell me *why* you're smiling'), simply close that inner question with か. Just like かどうか, drop だ after nouns and な-adjectives so it glides straight into 知っている, わからない, or 覚えていない.",
  structure: "Question Word ... Plain Clause (no だ) + か + Verb",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_ka_dou_ka", "g_ka_question", "g_kana"],
  patterns: ["何が起こったか", "誰が", "どこにあるか", "どうすればいいか", "なぜ", "いつ来るか", "わからない"],
  regex: "(?:誰|何|どこ|いつ|なぜ|どうして|どう)[^。！？]{1,14}か(?:わか|知ら|覚え|教え|聞い|考え)",
  guards: ["かどうか"],
  ex: [
    ["彼がどこへ行ったか、心当たりはない？", "Do you have any idea where he went?", "どこへ行ったか"],
    ["これからどうすればいいか、一緒に考えよう。", "Let's think together about what we should do from here.", "どうすればいいか"],
  ],
});

g({
  id: "g_no_da_nda",
  pattern: "〜のだ / 〜んだ",
  reading: "のだ / んだ",
  meaning: "it's that ~ (explanatory & connective tone)",
  intuition:
    "One of the single most important textures in real Japanese! Ending a sentence with んだ (spoken) or のだ (written) signals that you're explaining the *why* behind what's visible, sharing a sudden realization, or leaning in with genuine curiosity ('Oh, so *that's* why you're drenched!'). Without it, replies can sound strangely flat or disconnected.",
  structure: "Plain Verb・い-adj + んだ / Noun・な-adj + なんだ",
  c: "spoken",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_n_da_kedo", "g_n_da_kara", "g_n_da_mon"],
  patterns: ["んだ。", "んだよ", "んだね", "んだって", "んです", "のだ。", "のです", "なんだ", "なんです"],
  guards: ["んだけど", "んですが", "んだから", "んだもん", "んじゃない", "んじゃねえ"],
  ex: [
    ["どうしたの？すごく嬉しそうだけど。— 実は、合格したんだ！", "What's up? You look super happy. — Actually, I passed!", "合格したんだ"],
    ["急に雨が降ってきたんです。傘、貸してもらえますか。", "It suddenly started raining. Could I borrow an umbrella?", "きたんです"],
  ],
});

g({
  id: "g_kara_reason",
  pattern: "〜から (Reason)",
  reading: "から",
  meaning: "because ~; so ~ (direct & personal reason)",
  intuition:
    "から puts a clear, subjective reason right on the table: 'I'm tired, *so* I'm going to bed' or 'Don't worry, *because* I'm right here!' Because it feels direct and personal, it pairs naturally with requests, commands, and strong feelings—whereas ので steps in when you want a softer, more matter-of-fact tone.",
  structure: "Clause (Plain / Polite) + から",
  c: "causation",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_node", "g_kara_koso", "g_n_da_kara"],
  patterns: ["だから", "ですから", "ますから", "ないから", "たから", "いから"],
  guards: ["からには", "からして", "からすると", "から言って", "からこそ", "てから", "んだから", "ものだから", "ことだから"],
  ex: [
    ["危ないから、あまり端に寄らないで。", "It's dangerous, so don't lean too close to the edge.", "危ないから"],
    ["大丈夫、俺がついているから安心して。", "It's okay—I'm right here with you, so rest easy.", "ついているから"],
  ],
});

g({
  id: "g_node",
  pattern: "〜ので",
  reading: "ので",
  meaning: "since ~; because ~ (soft, objective consequence)",
  intuition:
    "Where から feels like 'here's *my* reason,' ので frames Cause A flowing gently and objectively into Result B—as if the situation itself makes B inevitable. That softer distance makes ので the gold standard for polite excuses, workplace explanations, and considerate requests. Remember to bridge nouns and な-adjectives with な (静かなので).",
  structure: "Plain Verb・い-adj + ので / Noun・な-adj + なので",
  c: "causation",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_kara_reason", "g_mono_dakara", "g_noni"],
  patterns: ["ので", "なので"],
  guards: [],
  ex: [
    ["電車が遅れたので、少し到着が遅くなります。", "Since the train was delayed, my arrival will be a little late.", "遅れたので"],
    ["明日は朝早いので、そろそろ失礼しますね。", "Since I have an early morning tomorrow, I'll take my leave soon.", "早いので"],
  ],
});

g({
  id: "g_ga_kedo",
  pattern: "〜が / 〜けど / 〜けれど",
  reading: "が / けど / けれど",
  meaning: "but; although; soft conversational bridge",
  intuition:
    "Yes, けど and が mean 'but'—yet half the time in real Japanese they're simply soft bridges laying out background context without any clash at all! Starting a sentence with 'すみませんが…' or trailing off with '〜なんだけど…' leaves room for the listener to chime in gracefully rather than slamming a period down.",
  structure: "Clause + が / けど / けれど / けれども",
  c: "contrast",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_noni", "g_n_da_kedo", "g_monono"],
  patterns: ["けど", "けれど", "けれども", "ですが", "ますが", "だが、"],
  guards: ["んだけど", "んですが"],
  ex: [
    ["この道は少し遠いけど、景色がすごくきれいだよ。", "This road is a bit longer, but the scenery is really pretty.", "遠いけど"],
    ["すみませんが、駅の場所を教えていただけますか。", "Excuse me, could you tell me where the station is?", "すみませんが"],
  ],
});

g({
  id: "g_shi",
  pattern: "〜し",
  reading: "し",
  meaning: "and what's more ~; not only A, also B",
  intuition:
    "し stacks reasons or qualities one after another with an easy, persuasive cadence: 'It's cheap, *and* it's tasty, *and* it's close to the station!' Even used just once at the end of a sentence, し hints subtly that there are other unspoken reasons behind your decision too.",
  structure: "Plain Clause + し (+ Plain Clause + し)",
  c: "causation",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_kara_reason", "g_ue_ni", "g_dake_de_naku"],
  patterns: ["だし、", "いし、", "ないし、", "たし、", "るし、", "ますし"],
  guards: ["しかし", "しかも", "しかも", "もしかして", "だし汁"],
  ex: [
    ["今日は天気もいいし、久しぶりに公園を散歩しよう。", "The weather's nice today and all, so let's stroll through the park for the first time in a while.", "いいし"],
    ["彼なら頭もいいし、優しいし、きっと大丈夫だよ。", "He's smart, kind, and everything—he'll definitely be fine.", "いいし"],
  ],
});

g({
  id: "g_te_mo",
  pattern: "〜ても / 〜でも",
  reading: "ても / でも",
  meaning: "even if ~; even though ~",
  intuition:
    "Take any て-form and add も ('even') and you get the resilient 'even if / no matter what' hinge: 'Even if it rains, I'll go' or 'Even after checking twice, I couldn't find it.' Pair it with どんなに or いくら at the start ('no matter how much...') and it carries unstoppable emotional grit.",
  structure: "Verb-て / い-adj(〜くて) / な-adj・Noun(〜で) + も",
  c: "contrast",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_noni", "g_to_shite_mo", "g_te_mo_ii"],
  patterns: ["ても", "でも", "くても", "なくても"],
  guards: ["てもいい", "でもいい", "ても差し支えない", "としても", "にしても", "なくてもいい", "でも、", "それでも", "いつでも", "誰でも", "何でも"],
  ex: [
    ["何度失敗しても、ここで止まるわけにはいかない。", "No matter how many times I fail, I can't stop here.", "失敗しても"],
    ["どれだけ離れていても、君のことは忘れないよ。", "No matter how far apart we are, I won't forget you.", "離れていても"],
  ],
});

g({
  id: "g_noni",
  pattern: "〜のに",
  reading: "のに",
  meaning: "even though ~; despite ~ (with surprise or frustration)",
  intuition:
    "Unlike neutral けど or hypothetical ても, のに carries real emotional friction—disappointment, disbelief, wistful regret, or quiet annoyance that reality betrayed what should have happened. When you hear a character trail off on 「せっかく作ったのに…」 ('Even though I went to all the trouble of making it...'), the unspoken heartbreak hangs right in the air.",
  structure: "Plain Verb・い-adj + のに / Noun・な-adj + なのに",
  c: "contrast",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_kuse_ni", "g_ba_ii_noni", "g_te_shimaeba_yokatta_noni"],
  patterns: ["のに", "なのに"],
  guards: ["のに時間", "のに必要", "のに便利", "のに役立", "のに使", "のにちょうど", "のに適", "ばいいのに", "よかったのに"],
  ex: [
    ["約束したのに、どうして来てくれなかったの？", "Even though you promised, why didn't you come?", "約束したのに"],
    ["もう春なのに、今日はまだ雪がちらついている。", "Even though it's already spring, snow is still flurrying today.", "春なのに"],
  ],
});

g({
  id: "g_to_cond",
  pattern: "〜と (Natural Conditional)",
  reading: "と",
  meaning: "whenever A happens, B inevitably follows",
  intuition:
    "Picture と as a row of dominoes or a vending machine button: push A, and B happens automatically, naturally, or by habit. It shines for directions ('turn right and you'll see the bridge'), nature ('when winter comes, it snows'), and sudden narrative discoveries ('when I opened the door, there stood a cat!'). Because it's automatic, you don't end a と sentence with requests or commands.",
  structure: "Plain Non-Past Verb / Adj + と",
  c: "conditionals",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_ba_cond", "g_tara_cond", "g_nara_cond"],
  patterns: ["すると、", "なると、", "見ると、", "行くと、", "開けると、", "食べると、", "考えると、"],
  regex: "[\\p{Script=Hiragana}\\p{Script=Han}](?:る|く|ぐ|す|つ|ぬ|ぶ|む|う|い)と、",
  guards: ["と言う", "と思う", "として", "という", "としたら", "としても", "とはいえ", "ときたら", "とともに"],
  ex: [
    ["この角を右に曲がると、すぐ駅が見えてくるよ。", "If you turn right at this corner, the station comes right into view.", "曲がると"],
    ["ドアを開けると、懐かしいコーヒーの香りが広がった。", "When I opened the door, the nostalgic aroma of coffee wafted out.", "開けると"],
  ],
});

g({
  id: "g_ba_cond",
  pattern: "〜ば (Hypothetical Conditional)",
  reading: "ば",
  meaning: "if A holds, then B (general condition)",
  intuition:
    "ば focuses cleanly on the *condition itself*: 'As long as A is met, B naturally follows.' It feels crisp, logical, and universal—perfect for advice, proverbs, hypotheticals ('If it's sunny tomorrow...'), and regrets (〜ばよかった). Shift the verb's last vowel to the 'e'-row + ば (行く→行けば, 食べる→食べれば), or swap an い-adjective's い for ければ.",
  structure: "Verb (e-stem + ば) / い-adj (〜ければ) / Noun・な-adj (〜ならば)",
  c: "conditionals",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_tara_cond", "g_nara_cond", "g_ba_yokatta"],
  patterns: ["すれば", "なれば", "あれば", "いけば", "行けば", "見れば", "食べれば", "なければ", "ければ", "できれば"],
  guards: ["なければならない", "ばよかった", "ばいいのに", "たとえば", "例えば", "いわば", "いわゆる", "と言えば", "といえば", "かと言えば"],
  ex: [
    ["よく見れば、ちゃんとヒントが書いてあるよ。", "If you look closely, a hint is clearly written there.", "見れば"],
    ["時間があれば、海辺のカフェにも寄りたいね。", "If we have time, I'd love to drop by the seaside café too.", "あれば"],
  ],
});

g({
  id: "g_tara_cond",
  pattern: "〜たら (Realized Conditional)",
  reading: "たら",
  meaning: "if / when A happens (the versatile everyday 'if')",
  intuition:
    "If you ever wonder which Japanese 'if' works almost everywhere in daily conversation, reach for たら! Formed straight from the past た-form + ら, it imagines A *having happened first*—so it covers both future 'when' ('When you get home, text me') and one-time hypotheticals ('If I won the lottery...'), and even unexpected discoveries ('When I tried calling, nobody answered').",
  structure: "Verb-た / い-adj-かった / Noun・な-adj-だった + ら",
  c: "conditionals",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_ba_cond", "g_nara_cond", "g_to_cond"],
  patterns: ["したら", "なったら", "あったら", "行ったら", "見たら", "来たら", "なかったら", "だったら", "かったら"],
  guards: ["としたら", "と思ったら", "かと思ったら", "たら最後", "ったら", "ときたら"],
  ex: [
    ["家に着いたら、一本だけ連絡してね。", "Once you get home, just drop me a quick message.", "着いたら"],
    ["もし生まれ変わったら、また同じ仲間に出会いたい。", "If I were ever reborn, I'd want to meet the exact same friends again.", "生まれ変わったら"],
  ],
});

g({
  id: "g_nara_cond",
  pattern: "〜なら (Contextual 'If')",
  reading: "なら",
  meaning: "if it's true that ~; speaking of ~",
  intuition:
    "なら picks up a topic or assumption already floating in the conversation and responds to it: 'Oh, *if* you're heading to Kyoto, you've gotta visit this shrine!' Notice how the time order can even flip compared to たら—before leaving for Kyoto, you buy a guidebook (京都に行くならガイドブックを買いなよ). It's the ultimate 'given that...' connector.",
  structure: "Plain Clause (no だ) / Noun + なら (ば)",
  c: "conditionals",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_tara_cond", "g_ba_cond", "g_gurai_nara"],
  patterns: ["なら", "ならば"],
  guards: ["くらいなら", "ぐらいなら", "ものなら", "ならまだしも", "ならいざ知らず", "ならでは", "ようなら", "なければならない", "にほかならない", "ならない", "のみならず"],
  ex: [
    ["美味しいラーメンを食べるなら、あそこの角の店がいいよ。", "If you're going to eat great ramen, the shop on that corner is the one.", "食べるなら"],
    ["君がそこまで言うなら、俺も信じてみるよ。", "If you're going that far to say it, I'll try believing you too.", "言うなら"],
  ],
});

g({
  id: "g_te_miru",
  pattern: "〜てみる",
  reading: "てみる",
  meaning: "try doing ~ and see what happens",
  intuition:
    "Attach みる ('to see') to any て-form and the vibe instantly lightens into curiosity and experimentation: 'Let me give it a shot and see how it turns out!' It's much lower-stakes than English 'try hard'—whether tasting a strange snack (食べてみる) or knocking gently on a door (聞いてみる).",
  structure: "Verb-て + みる",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_you_to_suru", "g_te_miro", "g_te_mite_hajimete"],
  patterns: ["てみる", "でみる", "てみた", "でみた", "てみて", "でみて", "てみます", "てみよう"],
  guards: ["てみろ", "てみせる", "てみて初めて"],
  ex: [
    ["難しそうに見えるけど、まずは自分でやってみよう。", "It looks tough, but let's try doing it myself first.", "やってみよう"],
    ["勇気を出して話しかけてみたら、すごく優しい人だった。", "When I worked up the nerve and tried talking to them, they turned out to be super kind.", "話しかけてみたら"],
  ],
});

g({
  id: "g_te_oku",
  pattern: "〜ておく",
  reading: "ておく",
  meaning: "do ~ in advance; leave something as-is for later",
  intuition:
    "おく literally means 'to set down in place.' Paired with a て-form, it means doing something *ahead of time* so future-you will thank you ('buy tickets beforehand', 'chill the drinks'), or deliberately leaving something untouched ('leave the window cracked open'). In casual speech, ておく almost always melts into とく (買っとく, 見とく).",
  structure: "Verb-て + おく",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_toku_doku", "g_te_aru", "g_mama"],
  patterns: ["ておく", "でおく", "ておいた", "でおいた", "ておいて", "でおいて", "ておきます", "ておこう"],
  guards: [],
  ex: [
    ["お客さんが来る前に、部屋を片付けておこう。", "Let's tidy up the room ahead of time before the guests arrive.", "片付けておこう"],
    ["今日は風が入るから、窓は開けておいてね。", "There's a nice breeze today, so leave the window open.", "開けておいて"],
  ],
});

g({
  id: "g_te_shimau",
  pattern: "〜てしまう",
  reading: "てしまう",
  meaning: "finish completely; accidentally/regrettably end up doing",
  intuition:
    "てしまう paints an action with a bold sense of finality—no take-backs! Sometimes that finality feels brisk and satisfying ('I finished reading the whole novel in one night!'), and just as often it carries a soft wince of regret or inevitability ('Oops, I forgot my umbrella!' or 'I went and said something I shouldn't have'). In speech it loves shrinking into 〜ちゃう / 〜じゃう.",
  structure: "Verb-て + しまう",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_chau_jimau", "g_te_shimaeba_yokatta_noni", "g_ba_yokatta"],
  patterns: ["てしまう", "でしまう", "てしまった", "でしまった", "てしまって", "でしまって", "てしまいます"],
  guards: ["てしまえばよかったのに"],
  ex: [
    ["面白すぎて、一晩で全巻読んでしまった。", "It was so good I ended up reading every volume in one night.", "読んでしまった"],
    ["大事な約束だったのに、うっかり忘れてしまった。", "Even though it was an important promise, I accidentally forgot.", "忘れてしまった"],
  ],
});

g({
  id: "g_te_aru",
  pattern: "〜てある",
  reading: "てある",
  meaning: "has been deliberately placed/prepared in a state",
  intuition:
    "Spot the subtle charm between 窓が開いている and 窓が開けてある: the first just notes the window happens to be open, while てある implies *someone purposefully opened it* for a reason (to air out the room, or for you!). It always pairs with a transitive action verb and focuses on the prepared scene waiting right in front of you.",
  structure: "Transitive Verb-て + ある",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_te_iru", "g_te_oku", "g_mama"],
  patterns: ["てある", "である", "てあった", "であった", "てあります"],
  guards: ["ではない", "ではあるまいし"],
  ex: [
    ["テーブルの上に温かいお茶が用意してあった。", "Warm tea had already been prepared and set out on the table.", "用意してあった"],
    ["壁のメモに、合言葉が小さく書いてあるよ。", "The password is written in small letters on the wall note.", "書いてある"],
  ],
});

g({
  id: "g_te_iku",
  pattern: "〜ていく",
  reading: "ていく",
  meaning: "go on doing ~; move away; continue into the future",
  intuition:
    "いく moves outward away from where you stand—both in physical space ('a bird flies off into the distance') and along the river of time ('from today onward, things will keep changing'). Whenever a character vows 生きていく ('I will go on living'), you can literally feel them stepping forward into the future.",
  structure: "Verb-て + いく (行く)",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_te_kuru", "g_tsuzukeru", "g_tsutsu_aru"],
  patterns: ["ていく", "でいく", "て行く", "ていった", "でいった", "ていきます", "ていこう"],
  guards: [],
  ex: [
    ["どんなに時代が変わっても、この記憶は大切にしていくよ。", "No matter how much the times change, I will carry this memory forward.", "していく"],
    ["夏が終わると、少しずつ日が短くなっていく。", "Once summer ends, the days gradually grow shorter.", "なっていく"],
  ],
});

g({
  id: "g_te_kuru",
  pattern: "〜てくる",
  reading: "てくる",
  meaning: "come doing ~; emerge up until now; go do and come right back",
  intuition:
    "くる moves *toward* you from the distance or from the past up to this exact moment: rain starting to fall (降ってきた), memories gradually coming back (思い出してきた), or all the years you've worked hard up to today (頑張ってきた). It also handles quick errands cleanly: ちょっと買ってくる means 'I'll pop out, buy it, and come right back!'",
  structure: "Verb-て + くる (来る)",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_te_iku", "g_dasu", "g_te_iru"],
  patterns: ["てくる", "でくる", "て来る", "てきた", "できた", "てきます", "てきて"],
  guards: ["できる", "できた。", "できたよ", "できたの"],
  ex: [
    ["遠くから懐かしい電車の音が聞こえてきた。", "The nostalgic sound of a train began drifting in from afar.", "聞こえてきた"],
    ["ちょっとコンビニで飲み物を買ってくるね。", "I'm going to run to the convenience store real quick and grab drinks.", "買ってくる"],
  ],
});

g({
  id: "g_ageru_kureru_morau",
  pattern: "あげる / くれる / もらう",
  reading: "あげる / くれる / もらう",
  meaning: "giving outward (あげる), giving to me (くれる), receiving (もらう)",
  intuition:
    "Japanese giving verbs work like a built-in camera angle centered on *you* and your inner circle. When a gift moves *away* from you (or between two outsiders), use あげる. When someone kindly gives something *toward* you or your family, Japanese switches warmly to くれる. Flip the subject to the receiver and use もらう ('I received X from Y').",
  structure: "Giverは Recipientに Thingを あげる・くれる / Recipientは Giverに Thingを もらう",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_te_ageru", "g_te_kureru", "g_te_morau"],
  patterns: ["あげる", "あげた", "くれる", "くれた", "もらう", "もらった"],
  guards: ["てあげる", "であげる", "てくれる", "でくれる", "てもらう", "でもらう", "仕上げる", "見上げる", "立ち上げる"],
  ex: [
    ["誕生日に友達が手作りのマフラーをくれた。", "My friend gave me a handmade scarf for my birthday.", "くれた"],
    ["兄から古いギターをもらって、毎日練習している。", "I got an old guitar from my older brother and practice every day.", "もらって"],
  ],
});

g({
  id: "g_te_ageru",
  pattern: "〜てあげる",
  reading: "てあげる",
  meaning: "do a favor for someone",
  intuition:
    "Attach あげる to a て-form and the gift becomes an *action* you do for someone else's sake ('I'll carry that for you', 'I helped my little brother study'). Just be careful using it directly to superiors or strangers—pointing out 'I'm doing you a favor' can sound slightly patronizing, so with seniors you'll use ましょうか instead.",
  structure: "Verb-て + あげる",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_te_kureru", "g_te_morau", "g_te_yaru"],
  patterns: ["てあげる", "であげる", "てあげた", "であげた", "てあげて", "てあげよう", "てあげます"],
  guards: [],
  ex: [
    ["道に迷っているみたいだから、駅まで案内してあげよう。", "They look lost, so let's show them the way to the station.", "案内してあげよう"],
    ["妹の宿題を手伝ってあげたら、すごく喜んでいた。", "When I helped my little sister with her homework, she was thrilled.", "手伝ってあげたら"],
  ],
});

g({
  id: "g_te_kureru",
  pattern: "〜てくれる",
  reading: "てくれる",
  meaning: "someone kindly does ~ for me/us",
  intuition:
    "There is a special warmth in てくれる that English can't translate in one word. Saying 友達が駅まで送ってくれた doesn't just report 'My friend walked me to the station'—it quietly glows with gratitude: 'They went out of their way to do that *for me*.' And turning it into a rising question (〜てくれる？) is the gentlest, warmest way to ask a friend for a favor.",
  structure: "Verb-て + くれる",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_te_ageru", "g_te_morau", "g_te_itadaku"],
  patterns: ["てくれる", "でくれる", "てくれた", "でくれた", "てくれて", "でくれて", "てくれます"],
  guards: ["てくれるな"],
  ex: [
    ["いつも一番そばで支えてくれて、本当にありがとう。", "Thank you so much for always supporting me right by my side.", "支えてくれて"],
    ["ごめん、ちょっとこの荷物を持ってくれる？", "Sorry, could you hold this bag for me for a second?", "持ってくれる"],
  ],
});

g({
  id: "g_te_morau",
  pattern: "〜てもらう",
  reading: "てもらう",
  meaning: "have someone do ~ for me; receive the favor of ~",
  intuition:
    "Flip the spotlight onto yourself as the grateful recipient: instead of 'My teacher corrected my essay' (先生が直してくれた), 先生に作文を直してもらった says 'I had my teacher correct my essay.' It often hints that *you* asked for the help or sought it out, and 〜てもらえる？ is a super natural, polite-casual way to ask 'Could I get you to...?'",
  structure: "Person + に + Verb-て + もらう",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_te_kureru", "g_te_itadaku", "g_te_ageru"],
  patterns: ["てもらう", "でもらう", "てもらった", "でもらった", "てもらって", "てもらえる", "てもらえます"],
  guards: [],
  ex: [
    ["地元の友達に美味しい店をいくつか教えてもらった。", "I had a local friend recommend a few delicious places to eat.", "教えてもらった"],
    ["もう少しだけ時間を考えてもらえるかな。", "Could I ask you to give me just a little more time to think?", "もらえる"],
  ],
});

g({
  id: "g_te_itadaku",
  pattern: "〜ていただく / 〜てくださる",
  reading: "ていただく / てくださる",
  meaning: "humble/respectful giving & receiving of favors",
  intuition:
    "When speaking to elders, teachers, clients, or mentors, もらう elevates gracefully into いただく and くれる elevates into くださる. You'll hear 〜ていただけますか ('Could I humbly ask you to...?') and 〜てくださってありがとうございます ('Thank you so kindly for...') constantly in refined dialogue, service Japanese, and anime senpai-kouhai conversations.",
  structure: "Verb-て + いただく / くださる",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "formal",
  near: ["g_te_morau", "g_te_kureru", "g_te_kudasai"],
  patterns: ["ていただく", "でいただく", "ていただい", "ていただけ", "てくださる", "でくださる", "てくださっ"],
  guards: [],
  ex: [
    ["お忙しいところお越しいただき、ありがとうございます。", "Thank you so much for coming despite your busy schedule.", "いただき"],
    ["先輩が丁寧にコツを教えてくださいました。", "My senior kindly taught me the knack in detail.", "教えてくださいました"],
  ],
});

g({
  id: "g_passive",
  pattern: "Passive Form (〜られる / 〜れる)",
  reading: "うけみけい",
  meaning: "to be done to ~ (including the 'suffering passive')",
  intuition:
    "Japanese passive works just like English when someone praises you (褒められた) or invites you (呼ばれた)—marking the doer with に. But Japanese adds a wonderfully expressive twist called the *suffering passive*: even intransitive verbs like 'rain' or 'die' can go passive (雨に降られた, literally 'I got rained on by the rain') to show you were helplessly, frustratingly affected by what happened.",
  structure: "う-verb (a-stem + れる) / る-verb (stem + られる) / される / こられる",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_causative", "g_causative_passive", "g_potential"],
  patterns: ["言われた", "見られた", "怒られた", "褒められた", "笑われた", "裏切られた", "呼ばれた", "殺される", "狙われている"],
  guards: [],
  ex: [
    ["帰り道で急に雨に降られて、びしょ濡れになった。", "On the way home I suddenly got caught in the rain and ended up soaked.", "降られて"],
    ["みんなの前で名前を呼ばれて、少し照れてしまった。", "Being called by name in front of everyone made me a little bashful.", "呼ばれて"],
  ],
});

g({
  id: "g_causative",
  pattern: "Causative Form (〜させる / 〜せる)",
  reading: "しえきけい",
  meaning: "to make someone do ~; to let someone do ~",
  intuition:
    "One single form covers both 'make' and 'let'—context and human warmth tell you which! A coach making players run (走らせる) feels firm; a parent letting a kid follow their dream (好きなことをさせてあげる) feels generous. And paired with てください (やらせてください!), it becomes the passionate plea 'Please let me do it!'",
  structure: "う-verb (a-stem + せる) / る-verb (stem + させる) / させる / こさせる",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_passive", "g_causative_passive", "g_te_kureru"],
  patterns: ["させる", "させた", "させて", "せない", "せてくれ", "せてください", "行かせる", "待たせて"],
  guards: ["させられる", "させられた"],
  ex: [
    ["心配させてごめんね。もう大丈夫だよ。", "I'm sorry for making you worry. I'm okay now.", "心配させて"],
    ["お願い、今度こそ俺にやらせてくれ！", "Please—this time for sure, let me do it!", "やらせてくれ"],
  ],
});

g({
  id: "g_causative_passive",
  pattern: "Causative-Passive (〜させられる / 〜される)",
  reading: "しえきうけみ",
  meaning: "to be made/forced to do ~ against one's will",
  intuition:
    "Fuse causative ('make do') and passive ('be done to') and you get the unmistakable sigh of being stuck doing something you didn't choose—waiting an hour in the cold (待たされた), eating vegetables as a kid (食べさせられた), or cleaning up someone else's mess. For most う-verbs, natural speech shortens せられる into the punchier される (飲まされる, 待たされる).",
  structure: "う-verb (a-stem + される・せられる) / る-verb (stem + させられる)",
  c: "foundations",
  jlpt: "N4",
  diff: 3,
  reg: "neutral",
  near: ["g_causative", "g_passive", "g_zaru_wo_enai"],
  patterns: ["させられる", "させられた", "させられて", "待たされた", "飲まされた", "歩かされた", "やらされた", "行かされた"],
  guards: [],
  ex: [
    ["雨の中で一時間も待たされて、すっかり凍えてしまった。", "I was made to wait an entire hour in the rain and froze solid.", "待たされて"],
    ["小さい頃はよく苦手なニンジンを食べさせられたものだ。", "When I was little, I was constantly forced to eat carrots I hated.", "食べさせられた"],
  ],
});

g({
  id: "g_nakereba_naranai",
  pattern: "〜なければならない",
  reading: "なければならない",
  meaning: "must do ~; have to ~",
  intuition:
    "Japanese expresses 'must' through a clever double-negative logic: 'If I do *not* do this, it will *not* come to be.' It sounds formal and complete in writing or speeches, while everyday speech clips it smoothly into 〜なきゃ or 〜ないと. Use it when duty, rules, or reality leaves you no opt-out.",
  structure: "Verb-ない stem + なければならない / なりません",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_nakya_nakucha", "g_nakute_wa_ikenai", "g_nakute_mo_ii"],
  patterns: ["なければならない", "なければなりません", "なければならなかった", "ねばならない"],
  guards: [],
  ex: [
    ["どんなに怖くても、真実を確かめなければならない。", "No matter how frightening it is, I must verify the truth.", "確かめなければならない"],
    ["明日の朝までに、この書類をすべて仕上げなければなりません。", "I have to finish all of these documents by tomorrow morning.", "仕上げなければなりません"],
  ],
});

g({
  id: "g_nakute_mo_ii",
  pattern: "〜なくてもいい",
  reading: "なくてもいい",
  meaning: "don't have to ~; it's okay even if you don't",
  intuition:
    "The gentle release valve of Japanese obligation: literally 'even if you don't do A, it's totally fine.' It lifts pressure off someone's shoulders—'You don't have to force yourself' (無理しなくてもいいよ) or 'You don't need to answer right away.'",
  structure: "Verb-ない stem + なくてもいい",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_te_mo_ii", "g_nakereba_naranai", "g_koto_wa_nai"],
  patterns: ["なくてもいい", "なくても大丈夫", "なくても構わない", "なくていい"],
  guards: [],
  ex: [
    ["今はまだ無理して笑わなくてもいいんだよ。", "You don't have to force yourself to smile right now.", "笑わなくてもいい"],
    ["明日は休みだから、早起きしなくてもいい。", "Tomorrow's a day off, so I don't have to wake up early.", "しなくてもいい"],
  ],
});

g({
  id: "g_nakute_wa_ikenai",
  pattern: "〜なくてはいけない",
  reading: "なくてはいけない",
  meaning: "have to ~; must not fail to ~",
  intuition:
    "A close sibling of なければならない, なくてはいけない leans a touch more personal and immediate—like reminding yourself 'I really gotta study tonight' rather than citing a grand cosmic law. In spoken Japanese it naturally compresses into 〜なくちゃ.",
  structure: "Verb-ない stem + なくてはいけない / いけません",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_nakereba_naranai", "g_nakya_nakucha", "g_te_wa_ikenai"],
  patterns: ["なくてはいけない", "なくてはいけません", "なくてはならない", "なくちゃいけない"],
  guards: [],
  ex: [
    ["そろそろ本気で進路を決めなくてはいけない。", "It's about time I seriously decided on my future path.", "決めなくてはいけない"],
    ["約束の時間に遅れないよう、もう出なくてはいけません。", "So I'm not late for our meeting time, I have to head out now.", "出なくてはいけません"],
  ],
});

g({
  id: "g_kamoshirenai",
  pattern: "〜かもしれない",
  reading: "かもしれない",
  meaning: "might ~; maybe ~; there's a chance that ~",
  intuition:
    "Literally 'one cannot know whether...' かもしれない leaves the door politely open to possibility—often around 30–60% certainty, or even higher when softening an opinion so you don't sound pushy. Among friends, almost everyone clips it to a breezy 〜かも ('Might rain today, huh?').",
  structure: "Plain Clause (no だ) + かもしれない / かもしれません / かも",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_darou_deshou", "g_kamo_shiren", "g_ni_chigainai"],
  patterns: ["かもしれない", "かもしれません", "かもしれなかった", "かもね", "かもよ", "かもな"],
  guards: ["かもしれん"],
  ex: [
    ["夕方から雨が降るかもしれないから、傘を持っていこう。", "It might rain starting this evening, so let's bring an umbrella.", "かもしれない"],
    ["もしかすると、最初から仕組まれていたのかもしれない。", "Just maybe, it was set up from the very beginning.", "かもしれない"],
  ],
});

g({
  id: "g_darou_deshou",
  pattern: "〜だろう / 〜でしょう",
  reading: "だろう / でしょう",
  meaning: "probably ~; right? (confident guess or seeking confirmation)",
  intuition:
    "だろう (plain) and でしょう (polite) carry a much warmer, surer hunch than かもしれない—like nodding at dark clouds and saying 'Yeah, it'll probably rain.' Raise your intonation at the end and it flips into a playful nudge: 'See? Tasty, right?!' (美味しいだろう？).",
  structure: "Plain Clause (no だ) + だろう / でしょう",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_kamoshirenai", "g_hazu_da", "g_jan"],
  patterns: ["だろう", "でしょう", "だろうな", "だろうね", "だろう？", "でしょう？"],
  guards: ["ないものだろうか", "だろうか"],
  ex: [
    ["あの二人なら、きっとうまくやっていけるだろう。", "Those two will surely manage just fine together.", "だろう"],
    ["ほら、言った通りだったでしょう？", "See, it turned out just like I said, didn't it?", "でしょう"],
  ],
});

g({
  id: "g_hazu_da",
  pattern: "〜はずだ",
  reading: "はずだ",
  meaning: "should be ~; bound to be ~ (logical expectation)",
  intuition:
    "はず isn't a wish or a guess—it's a *receipt of logic*. You say もう着いているはずだ ('They ought to have arrived by now') because you know their train left an hour ago. Add past tense (はずだった) and it becomes the poignant 'it was *supposed* to...' right before something went sideways.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + はずだ",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_hazu_ga_nai", "g_wake_da", "g_ni_chigainai"],
  patterns: ["はずだ", "はずです", "はずだった", "はずなのに", "はずだよ", "はずだろ", "筈だ"],
  guards: ["はずがない", "はずはない", "はずない"],
  ex: [
    ["鍵はちゃんとポケットに入れたはずなんだけどな。", "I'm sure I put the keys right in my pocket, though...", "はず"],
    ["こんなはずじゃなかったのに、どこで歯車が狂ったんだろう。", "It wasn't supposed to turn out like this—where did the gears slip?", "はずじゃなかった"],
  ],
});

g({
  id: "g_hazu_ga_nai",
  pattern: "〜はずがない",
  reading: "はずがない",
  meaning: "there is no way that ~; cannot possibly be ~",
  intuition:
    "Flip はず into the negative and you slam the door on an impossibility based on everything you know: 'There's *no way* she would betray us!' In casual speech people often drop が to say はずない or add emphatic は (そんなはずはない!).",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + はずがない / はずがない",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_hazu_da", "g_wake_nai", "g_enai"],
  patterns: ["はずがない", "はずはない", "はずない", "はずがありません", "筈がない"],
  guards: [],
  ex: [
    ["あんなに努力した君が負けるはずがない。", "There's no way you—after working that hard—could lose.", "はずがない"],
    ["そんな都合のいい話があるはずないよ。", "There's no way a story that convenient actually exists.", "はずない"],
  ],
});

g({
  id: "g_sou_da_looks",
  pattern: "〜そうだ (Appearance / About To)",
  reading: "そうだ",
  meaning: "looks like ~; seems about to ~ (visual hunch)",
  intuition:
    "Snap そうだ straight onto a verb's ます-stem or an adjective's bare stem (美味しい → 美味しそう, 降る → 降りそう) and you're reporting what your *eyes* tell you right this second: 'That cake looks delicious!' or 'The branch looks like it's about to snap!' Watch two famous exceptions: いい becomes よさそう, and ない becomes なさそう.",
  structure: "Verb (ます-stem) / い-adj (drop い) / な-adj + そうだ・そうな・そうに",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_sou_da_hearsay", "g_mitai_da", "g_sou_mo_nai"],
  patterns: ["美味しそう", "楽しそう", "嬉しそう", "悲しそう", "難しそう", "降りそう", "泣きそう", "よさそう", "なさそう", "そうに見える"],
  regex: "[\\p{Script=Han}\\p{Script=Hiragana}](?:し|り|き|ぎ|ち|び|み|え|れ|さ|か)そう(?:だ|です|な|に|ね|よ)",
  guards: ["そうもない", "そうにない", "そうだ。", "そうです。", "そうだよ"],
  ex: [
    ["今にも雨が降りそうな重たい雲が広がっている。", "Heavy clouds that look ready to rain at any second are spreading overhead.", "降りそうな"],
    ["なんだかすごく楽しそうだね。何かいいことあった？", "You look super happy! Did something good happen?", "楽しそうだ"],
  ],
});

g({
  id: "g_sou_da_hearsay",
  pattern: "〜そうだ (Hearsay)",
  reading: "そうだ",
  meaning: "I heard that ~; they say that ~",
  intuition:
    "Same spelling, completely different attachment! When そうだ follows a *complete plain sentence* (雨が降るそうだ, 美味しいそうだ), it stops being a visual hunch and becomes secondhand news you heard from a friend, the TV, or a rumor. Notice how the full い or だ stays intact right before そうだ.",
  structure: "Complete Plain Clause + そうだ / そうです",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_sou_da_looks", "g_rashii", "g_ni_yoru_to"],
  patterns: ["るそうだ", "たそうだ", "いそうだ", "だそうだ", "るそうです", "たそうです", "だそうです"],
  guards: [],
  ex: [
    ["天気予報によると、明日は久しぶりの晴れだそうだ。", "According to the weather forecast, tomorrow's supposed to be sunny for the first time in a while.", "だそうだ"],
    ["先輩、来月から海外の支店に移るそうですよ。", "I heard our senior is transferring to an overseas branch next month.", "移るそうです"],
  ],
});

g({
  id: "g_you_da",
  pattern: "〜ようだ",
  reading: "ようだ",
  meaning: "seems like ~; feels as though ~ (sensory judgment)",
  intuition:
    "ようだ is your mind softly piecing together clues from what you see, hear, or sense: 'It seems nobody's home,' or 'It feels just like a dream.' It sounds composed and slightly bookish compared to its casual twin みたいだ, and it also shines in vivid similes paired with まるで ('just like...').",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + ようだ・ような・ように",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_mitai_da", "g_rashii", "g_marude_you_da"],
  patterns: ["ようだ", "ようです", "ような", "ようだね", "ようだった"],
  guards: ["ようにする", "ようになる", "ように見える", "ような気がする", "ようがない", "ようとする", "ようとしない", "ようでは", "ようなら", "ようもない"],
  ex: [
    ["電気が消えているから、もう寝てしまったようだ。", "The lights are out, so it looks like they've already gone to sleep.", "ようだ"],
    ["あの人の声は、どこか昔聞いたことがあるような気がする。", "That person's voice feels somehow like one I've heard long ago.", "ような"],
  ],
});

g({
  id: "g_mitai_da",
  pattern: "〜みたいだ",
  reading: "みたいだ",
  meaning: "looks like ~; seems like ~; just like ~ (conversational)",
  intuition:
    "If ようだ wears a neat jacket, みたいだ wears a comfortable hoodie—same meaning, zero stuffiness, and even easier to attach because nouns and な-adjectives plug straight into it with no の or な needed (夢みたい! 'Just like a dream!'). You'll hear it in practically every episode of anime.",
  structure: "Plain Verb・い-adj / Noun・な-adj + みたい(だ・な・に)",
  c: "spoken",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_you_da", "g_rashii", "g_ppoi"],
  patterns: ["みたいだ", "みたいです", "みたいな", "みたいに", "みたいね", "みたいよ", "みたい。"],
  guards: ["てみたい", "見たい"],
  ex: [
    ["外が静かだね。どうやら雪が降り始めたみたいだよ。", "It's quiet outside. Looks like it's started snowing.", "みたいだ"],
    ["まるで映画のワンシーンみたいな夕暮れだった。", "It was a dusk straight out of a movie scene.", "みたいな"],
  ],
});

g({
  id: "g_rashii",
  pattern: "〜らしい",
  reading: "らしい",
  meaning: "apparently ~ (hearsay/evidence); quintessentially '-ish'",
  intuition:
    "らしい leads two charming lives. After a clause, it reports something you pieced together from solid outside evidence or word-of-mouth ('Apparently he moved to Osaka'—more detached than ようだ). Right after a noun, it praises quintessential authenticity: 男らしい ('truly manly'), 君らしい ('so very *you*!').",
  structure: "Plain Clause (no だ) / Noun + らしい",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_you_da", "g_mitai_da", "g_ppoi"],
  patterns: ["らしい", "らしく", "らしかった", "らしくない"],
  guards: ["素晴らしい", "すばらしい", "珍しい", "めずらしい", "誇らしい", "愛らしい"],
  ex: [
    ["噂によると、あの古い時計台には秘密があるらしい。", "According to rumor, there's apparently a secret in that old clock tower.", "らしい"],
    ["焦らず一歩ずつ進むのが、いかにも君らしいね。", "Moving forward step by step without panicking—that's so quintessentially you.", "君らしい"],
  ],
});

g({
  id: "g_you_ni_suru",
  pattern: "〜ようにする",
  reading: "ようにする",
  meaning: "make a conscious effort to ~; make sure to ~",
  intuition:
    "Combining ように ('so that it's like...') with する ('do/make') expresses a steady personal habit or conscious effort you practice on purpose—like making sure to drink water, or trying not to stay up too late. Put it in ようにしている to show an ongoing daily lifestyle rule.",
  structure: "Verb (Dictionary Form / ない) + ようにする",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_you_ni_naru", "g_koto_ni_suru", "g_ni_suru"],
  patterns: ["ようにする", "ようにして", "ようにした", "ようにします", "ようにしよう"],
  guards: [],
  ex: [
    ["どんなに忙しくても、朝ごはんだけは食べるようにしている。", "No matter how busy I am, I make sure to at least eat breakfast.", "食べるようにしている"],
    ["次は忘れ物をしないようにしようね。", "Let's make sure not to forget anything next time.", "しないようにしよう"],
  ],
});

g({
  id: "g_you_ni_naru",
  pattern: "〜ようになる",
  reading: "ようになる",
  meaning: "gradually come to ~; become able to ~",
  intuition:
    "Whereas ようにする is your deliberate effort, ようになる celebrates the quiet magic of gradual change taking root—suddenly realizing you can read a novel without a dictionary, or noticing two former rivals have begun smiling at each other. It traces the bridge from 'couldn't / didn't before' to 'can / do now.'",
  structure: "Verb (Dictionary Form / Potential / ない) + ようになる",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_you_ni_suru", "g_koto_ni_naru", "g_ni_naru"],
  patterns: ["ようになる", "ようになった", "ようになって", "ようになります", "ようになっ"],
  guards: [],
  ex: [
    ["毎日少しずつ聴いていたら、自然と聞き取れるようになった。", "After listening a little every day, I naturally became able to catch it by ear.", "聞き取れるようになった"],
    ["最近、昔より早起きできるようになったんだ。", "Lately I've gotten able to wake up earlier than I used to.", "できるようになった"],
  ],
});

g({
  id: "g_you_ni_purpose",
  pattern: "〜ように (Purpose)",
  reading: "ように",
  meaning: "so that ~; in order that ~ (for non-volitional outcomes)",
  intuition:
    "When your goal is something you can't force by pure willpower alone—like 'so that everyone can hear,' 'so I don't catch a cold,' or 'so the flowers bloom'—Japanese connects your action to that hoped-for outcome with ように rather than ために. You'll also see it standing alone at the end of wishes: 明日晴れますように ('I pray tomorrow is sunny!').",
  structure: "Potential / Intransitive / Negative Verb + ように",
  c: "causation",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_tame_ni", "g_you_ni_suru", "g_beku"],
  patterns: ["できるように", "忘れないように", "聞こえるように", "間に合うように", "風邪を引かないように", "ように、", "ますように"],
  guards: ["ようにする", "ようになる", "ように見える"],
  ex: [
    ["後ろの席の人にも聞こえるように、少し大きな声で話した。", "I spoke a bit louder so that even the people in the back seats could hear.", "聞こえるように"],
    ["大切な約束を忘れないように、手帳に書き留めておいた。", "I jotted it down in my notebook so I wouldn't forget the important promise.", "忘れないように"],
  ],
});

g({
  id: "g_tame_ni",
  pattern: "〜ために",
  reading: "ために",
  meaning: "in order to ~; for the sake of ~; due to ~",
  intuition:
    "ために carries deliberate, clear-eyed purpose: 'I'm saving up *in order to* travel,' or 'I'll fight *for the sake of* my friends.' Notice that with a verb of intent (買うために), the same person usually controls both halves—unlike ように. When preceded by a past event or noun of cause (大雪のために), ために smoothly pivots to formal 'because of.'",
  structure: "Volitional Verb (Dictionary Form) / Nounの + ために",
  c: "causation",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_you_ni_purpose", "g_n_ga_tame", "g_beku"],
  patterns: ["ために", "ための", "ためだ", "ためです", "為にな", "為に"],
  guards: ["んがため"],
  ex: [
    ["夢を叶えるために、毎日遅くまで練習を重ねている。", "In order to make her dream come true, she keeps practicing late every day.", "叶えるために"],
    ["君のためを思って、あえて厳しいことを言ったんだ。", "I deliberately said something harsh because I was thinking of your own good.", "君のため"],
  ],
});

g({
  id: "g_koto_ni_suru",
  pattern: "〜ことにする",
  reading: "ことにする",
  meaning: "decide to do ~",
  intuition:
    "When you weigh your options and firmly choose a course of action, ことにする puts your stamp on the decision ('I've decided to take the morning train!'). In ことにしている, it turns into an active personal rule you've set for yourself ('I make it my rule to write in a journal every night').",
  structure: "Verb (Dictionary Form / ない) + ことにする",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_koto_ni_naru", "g_ni_suru", "g_tsumori"],
  patterns: ["ことにする", "ことにした", "ことにします", "ことにしよう", "ことにして"],
  guards: ["ことにしている"],
  ex: [
    ["迷ったけれど、やっぱり自分の直感を信じることにした。", "I hesitated, yet in the end I decided to trust my own gut.", "信じることにした"],
    ["今日はもう遅いし、続きは明日にすることにしよう。", "It's already late today, so let's decide to leave the rest for tomorrow.", "することにしよう"],
  ],
});

g({
  id: "g_koto_ni_naru",
  pattern: "〜ことになる",
  reading: "ことになる",
  meaning: "it has been decided that ~; it turns out that ~",
  intuition:
    "The classic humble-and-objective twin of ことにする! Even when *you* helped make the choice, saying 来月から東京で働くことになりました ('It has come to be decided that I'll work in Tokyo') gracefully credits circumstance or the group rather than sounding bossy. It also frames logical conclusions: 'That means we have to start over.'",
  structure: "Verb (Dictionary Form / ない) + ことになる",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_koto_ni_suru", "g_you_ni_naru", "g_ni_naru"],
  patterns: ["ことになる", "ことになった", "ことになります", "ことになって"],
  guards: [],
  ex: [
    ["急な転勤で、来月から大阪に住むことになったんだ。", "Due to a sudden transfer, it's been decided that I'll be living in Osaka next month.", "住むことになった"],
    ["このまま何もしなければ、すべて無駄になることになる。", "If we do nothing like this, it'll mean everything goes to waste.", "ことになる"],
  ],
});

g({
  id: "g_sugiru",
  pattern: "〜すぎる",
  reading: "すぎる",
  meaning: "too much ~; excessively ~",
  intuition:
    "Snap すぎる onto a verb's ます-stem or an adjective's bare stem to say something blew right past the sweet spot: 食べすぎる ('eat too much'), 優しすぎる ('too kind for your own good'), 静かすぎる ('eerily quiet'). Notice how the whole result becomes a smooth る-verb you can conjugate freely (飲みすぎた!).",
  structure: "Verb (ます-stem) / い-adj (drop い) / な-adj + すぎる",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_amari", "g_ni_suginai", "g_te_tamaranai"],
  patterns: ["すぎる", "すぎた", "すぎて", "すぎない", "過ぎる", "過ぎた", "過ぎて"],
  guards: ["にすぎない", "に過ぎない"],
  ex: [
    ["昨夜は夜更かししすぎて、今朝は頭がぼんやりする。", "I stayed up way too late last night, so my head feels foggy this morning.", "しすぎて"],
    ["この部屋、なんだか静かすぎて落ち着かないね。", "This room is almost too quiet—it makes me restless.", "静かすぎて"],
  ],
});

g({
  id: "g_yasui_nikui",
  pattern: "〜やすい / 〜にくい",
  reading: "やすい / にくい",
  meaning: "easy to ~ / hard to ~; prone to ~",
  intuition:
    "Attach やすい ('easy') or にくい ('hard') to a verb's ます-stem and you instantly create a handy い-adjective describing how effortlessly—or awkwardly—an action happens. Beyond convenience ('easy-to-read handwriting', 'hard-to-walk shoes'), やすい also notes natural tendencies like 'a glass that breaks easily' (割れやすい).",
  structure: "Verb (ます-stem) + やすい / にくい",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_gatai", "g_gachi", "g_kaneru"],
  patterns: ["やすい", "やすく", "やすかった", "にくい", "にくく", "にくかった"],
  guards: ["やすいね", "安すぎ"],
  ex: [
    ["先生の説明は例えが上手で、とてもわかりやすい。", "The teacher's explanations use great analogies, so they're super easy to understand.", "わかりやすい"],
    ["少し言いにくいことなんだけど、正直に話してもいい？", "This is a little hard to bring up, but is it okay if I speak honestly?", "言いにくい"],
  ],
});

g({
  id: "g_hajimeru_owaru",
  pattern: "〜始める / 〜終わる",
  reading: "はじめる / おわる",
  meaning: "begin doing ~ / finish doing ~",
  intuition:
    "Snap 始める ('begin') or 終わる ('finish') onto a verb's ます-stem to frame the exact opening or closing chapter of an activity—like snow starting to fall (降り始める) or finally closing the last page of a long book (読み終わる). Unlike 〜出す, which feels sudden and bursty, 始める feels steady and natural.",
  structure: "Verb (ます-stem) + 始める / 終わる",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_dasu", "g_tsuzukeru", "g_kiru"],
  patterns: ["始める", "始めた", "始めて", "はじめる", "始めた", "終わる", "終わった", "終わって"],
  guards: [],
  ex: [
    ["東の空が少しずつ明るくなり始めた。", "The eastern sky gradually began to brighten.", "なり始めた"],
    ["長い手紙をようやく書き終わって、大きく息を吐いた。", "Finally finishing the long letter, I let out a deep breath.", "書き終わって"],
  ],
});

g({
  id: "g_tsuzukeru",
  pattern: "〜続ける",
  reading: "つづける",
  meaning: "keep on doing ~; continue relentlessly",
  intuition:
    "Attaching 続ける to a verb's ます-stem captures sustained grit and momentum—running without stopping (走り続ける), believing through every storm (信じ続ける), or rain pouring nonstop for three straight days (降り続ける). You can feel the uninterrupted pulse of time inside it.",
  structure: "Verb (ます-stem) + 続ける",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_hajimeru_owaru", "g_te_iku", "g_nuku"],
  patterns: ["続ける", "続けた", "続けて", "つづける", "つづけた", "つづけて"],
  guards: [],
  ex: [
    ["どんなに笑われても、彼だけは夢を追い続けた。", "No matter how much people laughed, he alone kept chasing his dream.", "追い続けた"],
    ["朝からずっと雨が降り続けている。", "Rain has been falling nonstop since morning.", "降り続けている"],
  ],
});

g({
  id: "g_dasu",
  pattern: "〜出す",
  reading: "だす",
  meaning: "suddenly burst out doing ~; take out",
  intuition:
    "Where 始める smoothly starts something up, 出す snaps like a spark—capturing a sudden, unannounced burst of action: bursting into laughter (笑い出す), bolting off in a sprint (走り出す), or the sky suddenly opening up with rain (降り出す). You can practically hear the surprise in it.",
  structure: "Verb (ます-stem) + 出す",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_hajimeru_owaru", "g_kakeru", "g_te_kuru"],
  patterns: ["笑い出し", "泣き出し", "走り出し", "降り出し", "動き出し", "話し出し", "飛び出し", "歌い出し"],
  guards: ["思い出す", "思い出し", "見つけ出す"],
  ex: [
    ["黙っていた彼女が、急にぽろぽろと泣き出した。", "She had been silent, and then suddenly burst into tears.", "泣き出した"],
    ["信号が青になった瞬間、子どもたちが一斉に走り出した。", "The instant the light turned green, the kids all took off running.", "走り出した"],
  ],
});

g({
  id: "g_ba_yokatta",
  pattern: "〜ばよかった / 〜たらよかった",
  reading: "ばよかった / たらよかった",
  meaning: "I wish I had ~; I should have ~",
  intuition:
    "Literally 'if I had done A, it would have been good,' this is the unmistakable ache of hindsight. You forgot your umbrella (持ってくればよかった!), or you stayed silent when you wanted to say thank you (あの時ちゃんと言っておけばよかった). Add のに at the end and the longing deepens even further.",
  structure: "Verb-ば / Verb-たら + よかった (のに)",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_ba_ii_noni", "g_te_shimaeba_yokatta_noni", "g_ba_cond"],
  patterns: ["ばよかった", "ればよかった", "たらよかった", "なければよかった", "なきゃよかった"],
  guards: ["てしまえばよかったのに"],
  ex: [
    ["あーあ、もっと早く出てくればよかったな。", "Aw man, I wish I'd left the house earlier.", "出てくればよかった"],
    ["あんなきつい言い方、しなければよかったよ。", "I shouldn't have said it so harshly like that.", "しなければよかった"],
  ],
});

g({
  id: "g_te_hoshii",
  pattern: "〜てほしい",
  reading: "てほしい",
  meaning: "I want you/someone to do ~",
  intuition:
    "When ほしい attaches to a て-form, you're expressing a heartfelt wish for *someone else* to do (or not do, with 〜ないでほしい) something. Because it directly voices your own desire ('I want you to stay by my side'), it feels intimate, earnest, and emotional—wonderful with close friends and loved ones, though too blunt for superiors.",
  structure: "(Person + に) + Verb-て / Verb-ないで + ほしい",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_ga_hoshii", "g_te_kureru", "g_te_morau"],
  patterns: ["てほしい", "でほしい", "て欲しい", "で欲しい", "ないでほしい", "ないで欲しい", "てほしかった"],
  guards: [],
  ex: [
    ["これだけは、君に一番最初に知ってほしかったんだ。", "This one thing—I wanted you to be the very first to know.", "知ってほしかった"],
    ["もう二度と、あんな無茶はしないでほしいよ。", "I don't ever want you to do anything that reckless again.", "しないでほしい"],
  ],
});

g({
  id: "g_naide_zuni",
  pattern: "〜ないで / 〜ずに",
  reading: "ないで / ずに",
  meaning: "without doing A, doing B instead",
  intuition:
    "ないで links a skipped action directly to what you did instead: 'I left *without* eating breakfast' or 'Instead of riding the bus, I walked.' Swap ないで for ずに (with する→せずに) and you get its crisp, slightly more written or dramatic cousin—ubiquitous in novels, narration, and reflective anime lines.",
  structure: "Verb-ない + で / Verb (a-stem) + ずに (する → せずに)",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_koto_naku", "g_naide_kudasai", "g_zuni_wa_irarenai"],
  patterns: ["ないで", "ずに", "せずに"],
  guards: ["ないでください", "ないでほしい", "ずにはいられない", "ずにはおかない", "ないではいられない", "ないではおかない", "にもかかわらず", "に限らず", "のみならず", "を問わず"],
  ex: [
    ["今朝は寝坊して、朝ごはんも食べずに飛び出した。", "I overslept this morning and dashed out without even eating breakfast.", "食べずに"],
    ["一人で抱え込まないで、いつでも話してね。", "Instead of bottling it up alone, talk to me anytime.", "抱え込まないで"],
  ],
});

g({
  id: "g_mama",
  pattern: "〜まま",
  reading: "まま",
  meaning: "leaving a state unchanged; just as it is",
  intuition:
    "まま freezes a state right where it stands while something else happens around it—falling asleep *with the lights still on* (電気をつけたまま寝た), or leaving a childhood promise *untouched* for ten years. Unlike っぱなし, which sounds sloppy or careless, まま can be completely neutral or deeply nostalgic.",
  structure: "Verb-た / Verb-ない / い-adj / な-adjな / Nounの + まま",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_ppanashi", "g_te_oku", "g_kiri"],
  patterns: ["まま", "そのまま", "このまま", "あのまま"],
  guards: ["わがまま", "我が儘", "気まま"],
  ex: [
    ["靴を履いたまま部屋に入っちゃダメだよ。", "You can't walk into the room with your shoes still on!", "履いたまま"],
    ["あの頃の気持ちを忘れないまま、大人になれたらいいな。", "I hope I can grow up while keeping the feelings I had back then.", "忘れないまま"],
  ],
});

g({
  id: "g_tokoro_da",
  pattern: "〜ところだ",
  reading: "ところだ",
  meaning: "just about to / right in the middle of / just finished",
  intuition:
    "ところ literally means 'spot,' and here it pinpoints your exact spot on an action's timeline! Watch the verb right before it: dictionary form (出かけるところ) = 'just about to head out'; ている (食べているところ) = 'right in the middle of eating'; た-form (今着いたところ) = 'literally just arrived this second!'",
  structure: "Verb (dict / ている / た) + ところだ",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_bakari_ta", "g_saichuu_ni", "g_kakeru"],
  patterns: ["ところだ", "ところです", "ところだった", "ところに", "ところを", "ところへ"],
  guards: ["たところで"],
  ex: [
    ["ちょうど今から君に電話しようとしていたところだよ。", "I was literally just about to call you right now!", "していたところ"],
    ["駅に着いたところで、大雨に降られてしまった。", "Just as I arrived at the station, I got hit by a downpour.", "着いたところで"],
  ],
});

g({
  id: "g_bakari_ta",
  pattern: "〜たばかり",
  reading: "たばかり",
  meaning: "just recently happened (subjective freshness)",
  intuition:
    "While たところ measures the literal clock ('just 30 seconds ago'), たばかり measures how *fresh it feels to your heart*. You can say 日本に来たばかり ('I just got to Japan') even three months later if everything still feels brand-new and raw!",
  structure: "Verb-た + ばかり (だ・の・で)",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_tokoro_da", "g_bakari", "g_tate"],
  patterns: ["たばかり", "だばかり", "たばっかり", "だばっかり"],
  guards: ["ばかりか", "ばかりに"],
  ex: [
    ["さっき昼ごはんを食べたばかりなのに、もうお腹が空いた。", "Even though I literally just ate lunch, I'm hungry again already.", "食べたばかり"],
    ["この町に引っ越してきたばかりで、まだ道がよくわからない。", "I just moved to this town, so I still don't know the streets well.", "引っ越してきたばかり"],
  ],
});

g({
  id: "g_imperative",
  pattern: "Imperative & Prohibitive (〜ろ / 〜え / 〜な)",
  reading: "めいれいけい / きんし",
  meaning: "direct command ('Do it!') & blunt 'Don't!'",
  intuition:
    "The raw, unadorned command form—行け! ('Go!'), 逃げろ! ('Run!'), 諦めるな! ('Don't give up!'). In everyday polite life it's way too sharp, which is exactly why it ignites in emergencies, sports cheering, dramatic anime battles, and road signs (止まれ). Remember: plain verb + な means 'Don't!', never attach な to the ない-form.",
  structure: "Command: う-verb(e-stem) / る-verb(〜ろ) | Don't: Verb (dict) + な",
  c: "spoken",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_nasai", "g_te_kureru_na", "g_te_miro"],
  patterns: ["逃げろ", "走れ", "待て", "黙れ", "やめろ", "止まれ", "するな", "行くな", "触るな", "諦めるな", "見ろ"],
  guards: ["てみろ", "てくれるな"],
  ex: [
    ["危ない、早く逃げろ！", "Watch out—run, fast!", "逃げろ"],
    ["何があっても、絶対に後ろを振り返るなよ。", "No matter what happens, don't you dare look back.", "振り返るな"],
  ],
});

g({
  id: "g_nasai",
  pattern: "〜なさい",
  reading: "なさい",
  meaning: "firm, parental or teacherly command",
  intuition:
    "Softer than a barked ろ/え yet unmistakably authoritative, なさい is the classic voice of a parent ('Go wash your hands!'), a teacher ('Write your name at the top'), or an older sibling putting their foot down. Because it speaks *down* from authority, you never use it to bosses, seniors, or strangers.",
  structure: "Verb (ます-stem) + なさい",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_imperative", "g_te_kudasai", "g_te_wa_ikenai"],
  patterns: ["なさい", "なさいよ", "なさいね"],
  guards: ["ごめんなさい", "おやすみなさい"],
  ex: [
    ["もう遅いんだから、早く布団に入って寝なさい。", "It's already late, so get into bed and go to sleep.", "寝なさい"],
    ["次の問題を読んで、自分の言葉で答えなさい。", "Read the next question and answer in your own words.", "答えなさい"],
  ],
});

// ============================================================================
// CHAPTER 3: LIVING SPOKEN & ANIME CADENCE + COMPOUND VERB ASPECT (~70 entries)
// ============================================================================

g({
  id: "g_jan",
  pattern: "〜じゃん / 〜じゃないか",
  reading: "じゃん / じゃないか",
  meaning: "right?; isn't it obvious!; hey, look!",
  intuition:
    "Born as a breezy contraction of じゃないか, じゃん is the heartbeat of natural Tokyo and anime conversation. Use it when something just clicked into plain sight ('Whoa, it's snowing!'), when teasing a friend ('You're totally smiling!'), or when enthusiastically cheering someone on ('That's awesome, right?!'). Its full sibling じゃないか carries a slightly bolder, more dramatic punch.",
  structure: "Plain Verb・Adj / Noun (no だ) + じゃん / じゃないか",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_yo_ne", "g_n_ja_nai", "g_you_dewa_nai_ka"],
  patterns: ["じゃん", "じゃないか", "じゃないの", "じゃねえか"],
  guards: [],
  ex: [
    ["ほら、ちゃんとやればできるじゃん！", "See? When you actually try, you can totally do it!", "できるじゃん"],
    ["ずいぶん早起きじゃないか、何かいいことでもあったのか？", "You're up awfully early, aren't you—did something good happen?", "じゃないか"],
  ],
});

g({
  id: "g_kke",
  pattern: "〜っけ",
  reading: "っけ",
  meaning: "wait, was it ~?; remind me...",
  intuition:
    "っけ is the sound of your brain rummaging through a slightly dusty memory drawer while talking aloud. Ask 明日って何時からだっけ？ ('Wait, what time does tomorrow start again?') or murmur あの人、名前なんだっけ… ('Shoot, what was their name again?'). It feels wonderfully warm, candid, and unpretentious.",
  structure: "Plain Past / Noun・な-adj + だっけ / だったっけ / たっけ",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_kana", "g_kashira", "g_no_da_nda"],
  patterns: ["だっけ", "たっけ", "だったっけ", "でしたっけ", "ましたっけ", "っけ"],
  guards: ["きっかけ", "ひっかけ", "おっかけ", "みっかけ", "っけど", "っけれ"],
  ex: [
    ["あれ、鍵ってどこに置いたっけ？", "Huh—where did I put the keys again?", "置いたっけ"],
    ["昔、この公園でよく缶蹴りして遊んだっけな。", "Man, we used to play kick-the-can in this park all the time back then, didn't we?", "遊んだっけ"],
  ],
});

g({
  id: "g_tteba",
  pattern: "〜ってば",
  reading: "ってば",
  meaning: "I told you already!; come on!",
  intuition:
    "When you've already said something once—or someone isn't taking you seriously—ってば stamps a playful, exasperated foot on the floor. Calling out もう、聞いてるってば! ('I *am* listening, come on!') or shouting a friend's name with ってば ('Hey, wake up already!') instantly injects living anime energy.",
  structure: "Plain Clause / Name + ってば",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_ttara", "g_mon", "g_n_da_kara"],
  patterns: ["ってば", "だってば"],
  guards: ["ってばかり", "ってばっか", "ってばか", "持ってば"],
  ex: [
    ["もう、大丈夫だってば！そんなに心配しないでよ。", "Come on, I told you I'm fine! Stop worrying so much.", "だってば"],
    ["ちょっと、起きろってば！遅刻するよ！", "Hey, wake up already! You're gonna be late!", "起きろってば"],
  ],
});

g({
  id: "g_mon",
  pattern: "〜もん / 〜もの",
  reading: "もん / もの",
  meaning: "because ~! (emotional, slightly vulnerable excuse)",
  intuition:
    "Softening もの into もん at the very end of a sentence gives your reason a tender, pouting, or defensive warmth—like a kid explaining 'Well, because it looked so good!' or a friend quietly admitting 'Because I didn't want to see you sad.' It's pure spoken intimacy; keep it for friends, family, and close bonds.",
  structure: "Plain Clause + もん / もの (often んだもん)",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_n_da_mon", "g_mono_dakara", "g_kara_reason"],
  patterns: ["だもん", "たもん", "いもん", "ないもん", "るもん", "だもの", "たもの"],
  guards: ["もんだ", "もんか", "ものだ", "ものか", "ものだから", "ものの", "ものなら", "ものを"],
  ex: [
    ["だって、本当に美味しそうだったんだもん。", "Well, because it looked *really* delicious!", "だったんだもん"],
    ["仕方ないよ、初めてなんだもの。", "It can't be helped—it's my first time, after all.", "なんだもの"],
  ],
});

g({
  id: "g_ttara",
  pattern: "〜ったら",
  reading: "ったら",
  meaning: "honestly, [person]!; talk about ~!",
  intuition:
    "Attach ったら to someone's name or a topic and you get an affectionate or exasperated sigh before complaining about them—'Honestly, Kenji, you forgot your lunch *again*!' You'll also hear it used on yourself (もう、私ったら… 'Ugh, what's wrong with me today...') when you do something silly.",
  structure: "Noun / Person + ったら",
  c: "spoken",
  jlpt: "Spoken",
  diff: 3,
  reg: "spoken",
  near: ["g_tteba", "g_to_kite_wa", "g_nanka"],
  patterns: ["ったら", "ったらもう", "私ったら", "あんたったら", "あなたったら"],
  guards: ["言ったら", "行ったら", "買ったら", "会ったら", "なったら", "あったら", "知ったら", "持ったら", "取ったら", "待ったら", "やったら", "入ったら", "帰ったら", "終わったら", "始まったら", "と思ったら", "かと思ったら"],
  ex: [
    ["もう、お兄ちゃんったら、また靴下を脱ぎっぱなしにして！", "Honestly, big brother, leaving your socks tossed on the floor again!", "お兄ちゃんったら"],
    ["私ったら、大事な書類を家に忘れてきちゃった。", "Ugh, silly me—I left the important paperwork at home.", "私ったら"],
  ],
});

g({
  id: "g_tte_iu_ka",
  pattern: "〜っていうか / 〜てか",
  reading: "っていうか / てか",
  meaning: "or rather ~; I mean ~; actually ~",
  intuition:
    "In real conversation we constantly refine our thoughts mid-flight—and っていうか (often clipped even faster to てか) is the exact Japanese reflex for 'I mean...' or 'well, more accurately...' Start a sentence with てか to smoothly pivot the topic with friends, just like English 'Wait, actually...'",
  structure: "Clause A + っていうか (というか / てか) + Clause B",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_to_iu_yori", "g_tte_koto", "g_to_iu"],
  patterns: ["っていうか", "というか", "ていうか", "てか"],
  guards: ["てから", "てかい"],
  ex: [
    ["緊張してる？ — っていうか、まだ実感が湧かないんだよね。", "Are you nervous? — Or rather, it just hasn't sunk in yet.", "っていうか"],
    ["てか、もうこんな時間じゃん！急がなきゃ。", "Wait—it's already this late?! We gotta hurry.", "てか"],
  ],
});

g({
  id: "g_tte_koto",
  pattern: "〜ってこと",
  reading: "ってこと",
  meaning: "meaning that ~; so basically ~",
  intuition:
    "The breezy spoken cousin of ということだ, ってこと wraps up a clue or realization into a clean takeaway: 'So that means he's already left?' (もう帰ったってこと？) or 'Alright, then it's settled!' You'll hear characters use it constantly when connecting dots out loud.",
  structure: "Plain Clause + ってこと (だ・ね・？)",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_to_iu_koto", "g_tte_wake", "g_tte_iu_ka"],
  patterns: ["ってこと", "って事", "ってことは", "ってことだ", "ってことか"],
  guards: [],
  ex: [
    ["つまり、最初から全部知っていたってこと？", "Wait—so you mean you knew everything from the very start?", "知っていたってこと"],
    ["連絡がないってことは、たぶんまだ仕事中なんだよ。", "No reply probably means they're still in the middle of work.", "ってことは"],
  ],
});

g({
  id: "g_ppoi",
  pattern: "〜っぽい",
  reading: "っぽい",
  meaning: "-ish; kinda like ~; giving off the vibe of ~",
  intuition:
    "Unlike らしい, which praises the *true essence* of something (大人らしい = genuinely mature), っぽい captures a surface resemblance or casual vibe—often playful or slightly teasing: 子供っぽい ('childish'), 風邪っぽい ('feeling a bit cold-ish'), 白っぽい ('whitish'). Attached to a verb stem (怒りっぽい, 忘れっぽい), it means 'quick to / prone to.'",
  structure: "Noun / Verb (ます-stem) / い-adj stem + っぽい",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_rashii", "g_mitai_da", "g_gachi"],
  patterns: ["っぽい", "っぽく", "っぽかった", "子どもっぽい", "子供っぽい", "大人っぽい", "怒りっぽい", "忘れっぽい"],
  guards: [],
  ex: [
    ["なんだか少し熱っぽいから、今夜は早めに寝るね。", "I'm feeling a bit feverish, so I'm going to turn in early tonight.", "熱っぽい"],
    ["そのコート、すごく大人っぽくて似合ってるよ。", "That coat looks super grown-up and really suits you.", "大人っぽくて"],
  ],
});

g({
  id: "g_nanka",
  pattern: "〜なんか / 〜なんて",
  reading: "なんか / なんて",
  meaning: "things like ~; downplaying, disdain, or stunned disbelief",
  intuition:
    "Slip なんか or なんて after a noun or whole clause and you instantly color it with attitude! It can brush something off modestly ('someone like me...'), scoff in defiance ('I don't care about rules like that!'), or gasp in disbelief ('To think we'd actually meet here!' — ここで会えるなんて!).",
  structure: "Noun / Plain Clause + なんか / なんて",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_to_ka", "g_noni", "g_ttara"],
  patterns: ["なんか", "なんて"],
  guards: ["なにか"],
  ex: [
    ["こんな所で君に再会できるなんて、夢にも思わなかったよ。", "I never in my wildest dreams imagined I'd run into you again in a place like this.", "再会できるなんて"],
    ["無理だなんて、やってみなくちゃわからないだろう。", "Saying 'it's impossible'—you can't know until you try, right?", "無理だなんて"],
  ],
});

g({
  id: "g_kuse_ni",
  pattern: "〜くせに",
  reading: "くせに",
  meaning: "even though ~ (biting, reproachful 'and yet...')",
  intuition:
    "Think of くせに as 〜のに with claws out! Both mean 'even though,' but くせに always drips with blame, teasing, or disdain aimed at someone's hypocrisy or nerve: 'Even though you don't know a thing, you sure talk big!' Because it's pointed, never use it for neutral weather or polite situations—only when calling someone (or playfully yourself) out.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + くせに",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_noni", "g_kuse_shite", "g_wari_ni"],
  patterns: ["くせに", "癖に"],
  guards: ["癖になる", "くせになる"],
  ex: [
    ["自分だって怖かったくせに、強がっちゃってさ。", "Even though you were scared yourself, acting all tough like that.", "怖かったくせに"],
    ["何も知らないくせに、勝手なことを言わないでくれ。", "Don't spout off whatever you want when you don't know a thing.", "知らないくせに"],
  ],
});

g({
  id: "g_yagaru",
  pattern: "〜やがる",
  reading: "やがる",
  meaning: "raw contempt / fury verb suffix ('the nerve to ~!')",
  intuition:
    "You won't find this in polite textbooks, yet you'll hear it in practically every shonen battle or heated rivalry! Snapped onto a verb's ます-stem (言いやがって, 逃げやがった), やがる boils with anger, contempt, or grudging disbelief at someone's sheer audacity—like spitting out 'That bastard actually ran away!'",
  structure: "Verb (ます-stem) + やがる / やがった / やがって",
  c: "spoken",
  jlpt: "Spoken",
  diff: 3,
  reg: "spoken",
  near: ["g_ja_nee", "g_te_kureru_na", "g_te_yaru"],
  patterns: ["やがる", "やがった", "やがって", "やがれ"],
  guards: ["立ち上がる", "起き上がる", "舞い上がる", "燃え上がる", "盛り上がる", "飛び上がる", "出来上がる", "仕上が"],
  ex: [
    ["くそっ、あいつ本当にやりやがったな！", "Damn it, that bastard actually went and did it!", "やりやがった"],
    ["人の大事なケーキを勝手に食べやがって！", "The nerve to eat my precious cake without asking!", "食べやがって"],
  ],
});

g({
  id: "g_chau_jimau",
  pattern: "〜ちゃう / 〜じゃう / 〜ちまう",
  reading: "ちゃう / じゃう / ちまう",
  meaning: "spoken contraction of 〜てしまう (oops / completely)",
  intuition:
    "In real spoken Japanese, almost nobody pronounces every syllable of 食べてしまった—it tumbles right out as 食べちゃった! てしまう melts into ちゃう, でしまう into じゃう, and rougher/masculine speech loves ちまう / じまう (忘れちまった!). Same heart of completion or regret, twice the natural flow.",
  structure: "Verb-て(→ちゃう・ちまう) / Verb-で(→じゃう・じまう)",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_te_shimau", "g_toku_doku", "g_teru_deru"],
  patterns: ["ちゃう", "ちゃった", "ちゃって", "じゃう", "じゃった", "じゃって", "ちまう", "ちまった", "じまった"],
  guards: ["ちゃダメ", "ちゃだめ", "ちゃいけない", "じゃねえ", "おっちゃ", "ばあちゃん", "じいちゃん", "お兄ちゃん", "お姉ちゃん"],
  ex: [
    ["あー、電車に乗り遅れちゃった！", "Ugh, I ended up missing the train!", "乗り遅れちゃった"],
    ["そんな顔されたら、断れなくなっちまうだろ。", "If you make a face like that, I won't be able to say no, y'know.", "なくなっちまう"],
  ],
});

g({
  id: "g_toku_doku",
  pattern: "〜とく / 〜どく",
  reading: "とく / どく",
  meaning: "spoken contraction of 〜ておく (do ahead / leave be)",
  intuition:
    "Every time ておく appears in natural conversation, speakers effortlessly fuse てお into と (and でお into ど): 見ておく → 見とく, 読んでおく → 読んどく, やめておく → やめとく ('I think I'll pass'). Catching this contraction unlocks half the casual planning lines in everyday Japanese.",
  structure: "Verb-て(→とく) / Verb-で(→どく)",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_te_oku", "g_chau_jimau", "g_teru_deru"],
  patterns: ["とくね", "とくよ", "といた", "といて", "とこう", "どくね", "どいた", "どいて", "やめとく", "見とく", "買っとく", "言っとく"],
  guards: ["特別", "得意", "特徴", "独特", "納得", "説得", "所得"],
  ex: [
    ["夕飯のぶん、ちゃんと冷蔵庫に取っといたからね。", "I saved your portion of dinner in the fridge ahead of time, okay?", "取っといた"],
    ["悪いけど、あとで連絡するからそのままにしといて。", "Sorry, I'll reach out later, so just leave it as it is for now.", "しといて"],
  ],
});

g({
  id: "g_teru_deru",
  pattern: "〜てる / 〜でる",
  reading: "てる / でる",
  meaning: "spoken contraction of 〜ている (ongoing / state)",
  intuition:
    "Drop the tiny い from ている and you get the rhythm native speakers actually live in: 知ってる ('I know'), 待ってる ('I'm waiting'), 疲れてる ('I'm tired'), 飲んでる ('drinking'). It's not slang at all—it's standard warm everyday speech among friends, family, and colleagues.",
  structure: "Verb-て + る / Verb-で + る",
  c: "spoken",
  jlpt: "Spoken",
  diff: 1,
  reg: "spoken",
  near: ["g_te_iru", "g_chau_jimau", "g_toku_doku"],
  patterns: ["知ってる", "待ってる", "思ってる", "見てる", "食べてる", "行ってる", "寝てる", "笑ってる", "泣いてる", "生きてる"],
  guards: ["捨てる", "建てる", "当てる", "育てる", "立てる", "茹でる", "撫でる", "出る"],
  ex: [
    ["ずっとここで君の帰りを待ってたんだよ。", "I've been waiting right here for you to come back.", "待ってた"],
    ["その話、実はもうみんな知ってるみたいだよ。", "Actually, it looks like everyone already knows about that.", "知ってる"],
  ],
});

g({
  id: "g_nakya_nakucha",
  pattern: "〜なきゃ / 〜なくちゃ",
  reading: "なきゃ / なくちゃ",
  meaning: "gotta ~; have to ~ (spoken obligation)",
  intuition:
    "Nobody says もう帰らなければならない when dashing for the last train—they blurt out もう帰らなきゃ! or 急がなくちゃ! Both slice the full double-negative obligation down to its brisk, urgent half, letting the unspoken 'or else it's no good' hang naturally in the air.",
  structure: "Verb-ない stem + なきゃ / なくちゃ",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_nakereba_naranai", "g_nakute_wa_ikenai", "g_cha_dame"],
  patterns: ["なきゃ", "なくちゃ"],
  guards: ["なきゃよかった"],
  ex: [
    ["やばい、もうこんな時間！急いで支度しなきゃ。", "Whoa, it's this late already! I've gotta hurry and get ready.", "しなきゃ"],
    ["次こそ絶対に勝たなくちゃ意味がないんだ。", "Next time for sure I have to win, or none of this means anything.", "勝たなくちゃ"],
  ],
});

g({
  id: "g_cha_dame",
  pattern: "〜ちゃダメ / 〜ちゃいけない",
  reading: "ちゃだめ / ちゃいけない",
  meaning: "you mustn't ~; no doing that! (spoken prohibition)",
  intuition:
    "Just as てしまう fuses into ちゃう, てはいけない fuses into ちゃいけない and ちゃダメ (or じゃダメ after voiced verbs like 飲んじゃダメ). It's the natural way friends, siblings, and anime protagonists warn each other: 'Don't give up!' (諦めちゃダメだ!) or 'Don't peek!' (見ちゃダメ!).",
  structure: "Verb-て(→ちゃ) / Verb-で(→じゃ) + ダメ・いけない",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_te_wa_ikenai", "g_nakya_nakucha", "g_imperative"],
  patterns: ["ちゃダメ", "ちゃだめ", "じゃダメ", "じゃだめ", "ちゃいけない", "じゃいけない", "ちゃいかん"],
  guards: [],
  ex: [
    ["ここで逃げちゃダメだ。最後まで向き合わなきゃ。", "I can't run away here. I have to face it to the very end.", "逃げちゃダメ"],
    ["そんなところで寝ちゃいけないよ、風邪引くから。", "You can't fall asleep in a place like that—you'll catch a cold.", "寝ちゃいけない"],
  ],
});

g({
  id: "g_ja_nee",
  pattern: "〜じゃねえ / 〜んじゃねえ",
  reading: "じゃねえ / んじゃねえ",
  meaning: "ain't ~; don't you dare ~! (rough masculine speech)",
  intuition:
    "In rough, heated, or brazenly casual speech, the vowels あい blur into a growling ええ: じゃない becomes じゃねえ ('ain't!'), and んじゃない becomes んじゃねえ ('don't you dare!'). You'll rarely want to speak this way to strangers, yet recognizing it instantly tunes your ear to delinquent banter, gruff mentors, and high-stakes confrontations.",
  structure: "Noun・な-adj + じゃねえ / Verb (dict) + んじゃねえ",
  c: "spoken",
  jlpt: "Spoken",
  diff: 3,
  reg: "spoken",
  near: ["g_ja_nai", "g_yagaru", "g_imperative"],
  patterns: ["じゃねえ", "じゃねぇ", "んじゃねえ", "んじゃねぇ", "ねえよ", "ねぇよ", "わかんねえ", "知らねえ"],
  guards: [],
  ex: [
    ["勝手に人の話を決めつけるんじゃねえよ！", "Don't go jumping to conclusions about my business!", "決めつけるんじゃねえ"],
    ["俺は別に、あんたのためにやったわけじゃねえ。", "It ain't like I did it for your sake or anything.", "わけじゃねえ"],
  ],
});

g({
  id: "g_no_ka_yo",
  pattern: "〜のかよ / 〜のか",
  reading: "のかよ / のか",
  meaning: "seriously?!; are you telling me ~?!",
  intuition:
    "Stacking explanatory の + questioning か + emphatic よ gives you the unmistakable anime double-take: 'Wait, you're seriously going alone?!' (一人で行くのかよ！). Even plain 〜のか carries a sharp, probing, slightly masculine edge compared to softer 〜の？—perfect for moments of shock or realization.",
  structure: "Plain Clause (Noun・な-adj + な) + のかよ / のか",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_no_da_nda", "g_ka_question", "g_jan"],
  patterns: ["のかよ", "なのかよ", "のか、", "のか？", "なのか？", "のか！"],
  guards: ["ものか"],
  ex: [
    ["嘘だろ、あいつ本当に一人で乗り込んだのかよ！", "No way—did he seriously charge in there all by himself?!", "乗り込んだのかよ"],
    ["そうか、最初からそういうことだったのか。", "I see... so that's what it was all along.", "だったのか"],
  ],
});

g({
  id: "g_da_tte",
  pattern: "〜だって",
  reading: "だって",
  meaning: "even ~; they say ~; well because ~!",
  intuition:
    "だって is a charming triple-threat in spoken Japanese! After a noun (私だって, 子供だって), it means an emphatic 'even' ('Even *I* can do that!'). At the end of a sentence (明日は雨だって), it reports hearsay ('I heard tomorrow's rainy'). And right at the start of a reply ('だって…'), it's the defensive 'Well, because...!'",
  structure: "Noun + だって (even) / Clause + だって (hearsay) / だって + Clause (because)",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_de_sae", "g_mon", "g_sou_da_hearsay"],
  patterns: ["だって", "私だって", "俺だって", "僕だって", "誰だって", "何だって", "いつだって"],
  guards: ["だってば"],
  ex: [
    ["俺だって、守りたいものくらいあるんだよ。", "Even I have things I want to protect, you know.", "俺だって"],
    ["誰だって最初は失敗しながら覚えていくものさ。", "Anyone and everyone learns through mistakes at first.", "誰だって"],
  ],
});

g({
  id: "g_kashira",
  pattern: "〜かしら",
  reading: "かしら",
  meaning: "I wonder if ~ (soft, poised wondering)",
  intuition:
    "Derived from か + 知らぬ ('whether [it is], I know not'), かしら is a gentle, thoughtful way of wondering aloud—classically associated with feminine, mature, or refined speakers in anime and drama. It softens a question so it drifts into the room like a quiet musing rather than an interrogation.",
  structure: "Plain Clause (no だ) + かしら",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_kana", "g_kke", "g_wa_ender"],
  patterns: ["かしら"],
  guards: [],
  ex: [
    ["そろそろ雨が上がるかしら。傘なしで歩けるといいのに。", "I wonder if the rain will let up soon. It'd be nice to walk without an umbrella.", "上がるかしら"],
    ["あの人、今ごろ元気にしているかしら。", "I wonder if they're doing well right about now.", "しているかしら"],
  ],
});

g({
  id: "g_kana",
  pattern: "〜かな / 〜かなあ",
  reading: "かな / かなあ",
  meaning: "I wonder ~; maybe ~?; could I ask ~?",
  intuition:
    "かな is everyone's go-to soft musing tail—warm, gender-neutral, and conversational. Talking to yourself, 間に合うかな means 'Hmm, I wonder if I'll make it.' Directed gently at a friend, 手伝ってくれるかな？ turns a request into a sweet, low-pressure 'Any chance you might help me out?'",
  structure: "Plain Clause (no だ) + かな / かなあ",
  c: "spoken",
  jlpt: "N4",
  diff: 1,
  reg: "spoken",
  near: ["g_kashira", "g_kke", "g_kamoshirenai"],
  patterns: ["かな。", "かな？", "かなあ", "かなぁ", "かなって", "いいかな", "大丈夫かな"],
  guards: ["かならず", "必ず", "かなう", "叶う", "かなり", "かなしい", "悲しい", "なかなか"],
  ex: [
    ["明日、ちゃんと晴れてくれるかなあ。", "I really wonder if the sky will clear up for us tomorrow...", "くれるかなあ"],
    ["これ、もう少し塩を足したほうがいいかな？", "Do you think maybe I should add a tiny bit more salt to this?", "いいかな"],
  ],
});

g({
  id: "g_ze_zo",
  pattern: "〜ぜ / 〜ぞ",
  reading: "ぜ / ぞ",
  meaning: "bold, energetic assertion / rallying cry",
  intuition:
    "Where よ gently nudges, ぜ and ぞ punch the air! ぞ feels hearty, bold, and emphatic—talking to yourself to fire up your resolve (よし、やるぞ! 'Alright, let's do this!') or warning someone (危ないぞ!). ぜ carries a cool, friendly swagger between buddies: 'Watch this—we're gonna win!' (勝つぜ!).",
  structure: "Plain Sentence + ぜ / ぞ",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_yo_ne", "g_sa_particle", "g_ja_nee"],
  patterns: ["だぜ", "るぜ", "たぜ", "いぜ", "うぜ", "だぞ", "るぞ", "たぞ", "いぞ", "うぞ"],
  guards: ["どうぞ", "なぞ", "かぞ", "まぜ"],
  ex: [
    ["よし、準備は万端だ。いよいよ出発するぞ！", "Alright, we're all set. Time to head out at last!", "出発するぞ"],
    ["任せとけって。俺にいい考えがあるぜ。", "Leave it to me. I've got a great idea.", "あるぜ"],
  ],
});

g({
  id: "g_sa_particle",
  pattern: "〜さ",
  reading: "さ",
  meaning: "breezy, matter-of-fact sentence ender ('you know / of course')",
  intuition:
    "さ at the end of a sentence feels like a relaxed shrug and a faint grin—treating what you just said as simple, natural common sense ('Well, that's just how it goes, y'know'). You'll also hear it tossed casually mid-sentence (あのさ、昨日さ…) as a friendly filler like English 'Hey, so like...'",
  structure: "Plain Clause (no だ) / Phrase + さ",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_yo_ne", "g_ze_zo", "g_mon_da"],
  patterns: ["のさ", "んださ", "ものさ", "もんさ", "いいさ", "大丈夫さ", "あのさ", "でもさ", "だってさ"],
  guards: ["さあ", "さすが", "さらに", "さまざま"],
  ex: [
    ["失敗したっていいさ。またやり直せばいいだけだろ？", "So what if we mess up? We just start over, right?", "いいさ"],
    ["あのさ、ちょっとだけ相談したいことがあるんだけど。", "Hey, um—there's something I wanted to ask your advice on.", "あのさ"],
  ],
});

g({
  id: "g_wa_ender",
  pattern: "〜わ (Sentence Ender)",
  reading: "わ",
  meaning: "soft emotive assertion (feminine / Kansai warmth)",
  intuition:
    "With a gentle falling-then-rising cadence, わ adds poise and heartfelt warmth to a statement (本当にきれいだわ 'It really is lovely!'). And with a flat or falling pitch in Kansai and casual speech across genders, わ simply expresses a candid realization: 'Whoa, this is good!' (これ、うまいわ!).",
  structure: "Plain Sentence + わ (よ / ね)",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_kashira", "g_yo_ne", "g_na_ender"],
  patterns: ["だわ", "るわ", "たわ", "いわ", "ないわ", "わよ", "わね"],
  guards: ["わけ", "わかる", "わるい", "わたし", "わすれ", "わらう", "かわり", "まわり", "おわり", "さわぎ"],
  ex: [
    ["やっぱりこの店のケーキが一番美味しいわね。", "Sure enough, the cakes at this shop really are the best.", "美味しいわね"],
    ["うわ、今日はめちゃくちゃ寒いわ。", "Whoa, it is freezing cold today.", "寒いわ"],
  ],
});

g({
  id: "g_na_ender",
  pattern: "〜な / 〜なあ (Emotive Reflection)",
  reading: "な / なあ",
  meaning: "deep feeling; talking warmly to oneself ('man, ...')",
  intuition:
    "When な stretches out gently after an adjective, noun + だ, or past verb (きれいな空だなあ 'What a gorgeous sky...'), it isn't a prohibition at all—it's the relaxed, reflective twin of ね! You're savoring a feeling out loud, inviting anyone nearby to share the moment with you.",
  structure: "Plain Clause (except non-past verb prohibition!) + な / なあ",
  c: "spoken",
  jlpt: "Spoken",
  diff: 1,
  reg: "spoken",
  near: ["g_yo_ne", "g_yo_na", "g_imperative"],
  patterns: ["だなあ", "だな。", "たなあ", "いなあ", "たいな", "いいな", "すごいな", "懐かしいな"],
  guards: ["ないで", "ながら", "なら", "など", "なぜ", "なに", "なにか", "なんて", "なんか"],
  ex: [
    ["久しぶりに見る海の匂い、やっぱりいいなあ。", "The smell of the ocean after so long—man, it really is wonderful.", "いいなあ"],
    ["あの頃の俺たちは、本当に無鉄砲だったな。", "Back then, we really were reckless, huh.", "だったな"],
  ],
});

g({
  id: "g_yo_na",
  pattern: "〜よな / 〜よね",
  reading: "よな / よね",
  meaning: "seeking warm confirmation ('right? / don't you think?')",
  intuition:
    "Blend the gentle push of よ with the shared-nod warmth of ね (or its rougher/earthier brother な) and you get よね / よな—the effortless way to say 'We're on the same page here, right?' Use よね with everyone in casual-polite life, and よな with close buddies or when nudging yourself.",
  structure: "Plain Clause + よね / よな",
  c: "spoken",
  jlpt: "Spoken",
  diff: 1,
  reg: "spoken",
  near: ["g_yo_ne", "g_na_ender", "g_jan"],
  patterns: ["よね", "よな", "だよね", "だよな", "ますよね", "ですよね"],
  guards: [],
  ex: [
    ["どんなに離れても、俺たちはずっと仲間だよな。", "No matter how far apart we are, we'll always be comrades, right?", "だよな"],
    ["雨の日の図書館って、なんだか落ち着きますよね。", "Libraries on rainy days just feel so calming, don't they?", "落ち着きますよね"],
  ],
});

g({
  id: "g_kamo_shiren",
  pattern: "〜かもしれん / 〜かもね",
  reading: "かもしれん / かもね",
  meaning: "casual or gruff 'might just be ~'",
  intuition:
    "Two ultra-natural spoken flavors of かもしれない: clipping it to a light, breezy 〜かもね ('Yeah, maybe so!') among friends, or dropping ない into ん (〜かもしれん) for the seasoned, gruff, or slightly old-fashioned cadence loved by anime mentors and philosophers.",
  structure: "Plain Clause (no だ) + かもしれん / かもね / かもな",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_kamoshirenai", "g_darou_deshou", "g_kana"],
  patterns: ["かもしれん", "かもね", "かもな", "かもよ", "かも。", "かもな。"],
  guards: [],
  ex: [
    ["お前の言う通り、少し急ぎすぎたかもしれんな。", "Just as you say, I might have rushed things a bit.", "かもしれん"],
    ["あ、言われてみれば確かにそうかもね。", "Oh, now that you mention it, that might actually be true.", "かもね"],
  ],
});

g({
  id: "g_wake_nai",
  pattern: "〜わけない / 〜わけがない",
  reading: "わけない / わけがない",
  meaning: "there's no way in the world ~; impossible!",
  intuition:
    "わけ means 'reason / logic,' so わけがない literally declares 'there isn't a shred of reason for that to be true!' In spoken Japanese it trims right down to わけない or わけねえ—punchier and more emotional than はずがない, bursting out whenever someone suggests something absurd.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + わけ(が)ない",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_hazu_ga_nai", "g_wake_ja_nai", "g_wake_da"],
  patterns: ["わけがない", "わけない", "わけはない", "訳がない", "訳ない", "わけねえ", "わけねぇ"],
  guards: [],
  ex: [
    ["あんな約束、俺が忘れるわけないだろ！", "There's no way in hell I'd forget a promise like that!", "忘れるわけない"],
    ["そんなに簡単にうまくいくわけがないと思っていた。", "I thought there was no way it could go that smoothly.", "わけがない"],
  ],
});

g({
  id: "g_wake_ja_nai",
  pattern: "〜わけじゃない / 〜わけではない",
  reading: "わけじゃない / わけではない",
  meaning: "it's not that ~; not necessarily ~",
  intuition:
    "One of the most nuanced, emotionally honest patterns in all of Japanese! Rather than slamming a flat 'no,' わけじゃない carefully clears up a misunderstanding: 'It's *not* like I hate it—I'm just full!' (嫌いなわけじゃないんだ). It softens honesty while letting you show the gray shades between yes and no.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + わけじゃない / わけではない",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_wake_nai", "g_nai_wake_dewa_nai", "g_to_iu_wake_dewa_nai"],
  patterns: ["わけじゃない", "わけではない", "わけではありません", "わけじゃありません", "訳じゃない", "訳ではない"],
  guards: ["ないわけではない", "ないわけじゃない", "というわけではない"],
  ex: [
    ["君を疑っているわけじゃない。ただ念のため確かめたいだけだ。", "It's not that I doubt you. I just want to make sure, to be safe.", "わけじゃない"],
    ["高いからといって、必ず美味しいわけではない。", "Just because something is expensive doesn't necessarily mean it's delicious.", "わけではない"],
  ],
});

g({
  id: "g_te_kureru_na",
  pattern: "〜てくれるな",
  reading: "てくれるな",
  meaning: "don't you dare do ~ (for my sake / don't pull that on me!)",
  intuition:
    "Take 〜てくれる ('do for me') and slap prohibitive な on the tail: literally 'Don't do me the displeasure of...!' It's sharp, dramatic, and loaded with personal stakes—when a hero snarls 邪魔をしてくれるな! ('Don't you dare get in my way!') or pleads 死んでくれるな ('Please don't die on me!').",
  structure: "Verb-て + くれるな / くれんな",
  c: "spoken",
  jlpt: "Spoken",
  diff: 3,
  reg: "spoken",
  near: ["g_imperative", "g_te_kureru", "g_yagaru"],
  patterns: ["てくれるな", "でくれるな", "てくれんな", "でくれんな"],
  guards: [],
  ex: [
    ["余計な真似をしてくれるなよ。", "Don't you dare pull any unnecessary stunts.", "してくれるな"],
    ["頼むから、俺を置いて先に行ってくれるな。", "I'm begging you—don't go on ahead and leave me behind.", "行ってくれるな"],
  ],
});

g({
  id: "g_te_yaru",
  pattern: "〜てやる",
  reading: "てやる",
  meaning: "do ~ for someone below you; or fierce 'I'll show/do it to you!'",
  intuition:
    "やる is the raw, downward twin of あげる. Used gently, it's watering a plant (水をやって) or playing with your dog. Used in dramatic speech, 〜てやる ignites with fierce determination or rivalry: 絶対に助けてやる! ('I swear I'll save you!') or 必ず見返してやる! ('I'll prove them all wrong!').",
  structure: "Verb-て + やる",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_te_ageru", "g_te_miseru", "g_yagaru"],
  patterns: ["てやる", "でやる", "てやった", "でやった", "てやろう", "てやれ"],
  guards: [],
  ex: [
    ["心配するな、俺が必ず助け出してやる！", "Don't worry—I swear I'll get you out of there!", "助け出してやる"],
    ["毎朝ベランダの朝顔に水をやってから出かける。", "Every morning I water the morning glories on the balcony before heading out.", "やって"],
  ],
});

g({
  id: "g_te_miro",
  pattern: "〜てみろ",
  reading: "てみろ",
  meaning: "just try and see!; go ahead, I dare you!",
  intuition:
    "Turn friendly てみる ('try and see') into a blunt imperative and the tone snaps electric! Sometimes it's an exhilarating dare or challenge ('Just try stopping me!'), and sometimes a blunt 'Just think about it for a second!' (考えてみろよ!).",
  structure: "Verb-て + みろ / みな / みなさい",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_te_miru", "g_imperative", "g_te_yaru"],
  patterns: ["てみろ", "でみろ", "てみな", "でみな", "てごらん"],
  guards: [],
  ex: [
    ["できるもんなら、今ここでやってみろよ！", "If you think you can pull it off, just try doing it right here!", "やってみろ"],
    ["目を閉じて、よく耳を澄ませてごらん。", "Close your eyes and try listening really closely.", "澄ませてごらん"],
  ],
});

g({
  id: "g_ba_ii_noni",
  pattern: "〜ばいいのに / 〜たらいいのに",
  reading: "ばいいのに / たらいいのに",
  meaning: "if only ~ would...; it'd be so nice if ~",
  intuition:
    "A wistful sigh wrapped in conditional + のに: you're picturing a sweeter reality that isn't happening right now. It can be dreamy ('If only this summer could last forever...'), or mildly exasperated ('She could just ask for help instead of doing it all alone!').",
  structure: "Verb-ば / Verb-たら + いいのに",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_ba_yokatta", "g_te_shimaeba_yokatta_noni", "g_noni"],
  patterns: ["ばいいのに", "ればいいのに", "たらいいのに", "だらいいのに", "なきゃいいのに"],
  guards: [],
  ex: [
    ["もっと素直に甘えてくれればいいのに。", "I wish you'd just lean on me a little more honestly.", "くれればいいのに"],
    ["このまま時間が止まってしまえばいいのにね。", "If only time could just stop right like this...", "しまえばいいのに"],
  ],
});

g({
  id: "g_te_shimaeba_yokatta_noni",
  pattern: "〜てしまえばよかったのに",
  reading: "てしまえばよかったのに",
  meaning: "should've just gone ahead and ~ (bittersweet hindsight)",
  intuition:
    "Watch three core pieces fuse into pure emotional poetry: 〜てしまう (clean, irreversible completion) + 〜ばよかった (wish I had) + 〜のに (lingering ache that reality went the other way). Spoken often as 〜ちゃえばよかったのに, it captures that haunting feeling of wishing you had just burned the bridge, confessed, or let go completely.",
  structure: "Verb-て + しまえばよかったのに (Spoken: ちゃえばよかったのに)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_ba_yokatta", "g_te_shimau", "g_noni"],
  patterns: ["てしまえばよかったのに", "でしまえばよかったのに", "ちゃえばよかったのに", "じゃえばよかったのに", "てしまえばよかった", "ちゃえばよかった"],
  guards: [],
  ex: [
    ["あの時、全部正直に言ってしまえばよかったのに。", "Back then, I should've just come clean and told you everything.", "言ってしまえばよかったのに"],
    ["いっそ全部忘れてちゃえばよかったのに、まだ覚えてるんだ。", "I should've just forgotten all of it, yet I still remember.", "ちゃえばよかったのに"],
  ],
});

g({
  id: "g_n_da_kedo",
  pattern: "〜んだけど / 〜んですが",
  reading: "んだけど / んですが",
  meaning: "so the thing is... (gentle conversational opener)",
  intuition:
    "This is the velvet carpet of Japanese conversation! Instead of ambushing someone with a sudden request or news, you open with 〜んだけど (casual) or 〜んですが (polite) to share your context and leave the sentence softly hovering—inviting the listener to lean in before you ask for help.",
  structure: "Plain Verb・い-adj + んだけど / Noun・な-adj + なんだけど",
  c: "spoken",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_no_da_nda", "g_ga_kedo", "g_n_da_kara"],
  patterns: ["んだけど", "んですが", "なんだけど", "なんですが", "んだけれど"],
  guards: [],
  ex: [
    ["ちょっと相談したいことがあるんだけど、今いい？", "So there's something I wanted to talk over with you—is now okay?", "あるんだけど"],
    ["すみません、駅への行き方を伺いたいんですが。", "Excuse me, I was hoping to ask the way to the station...", "伺いたいんですが"],
  ],
});

g({
  id: "g_n_da_mon",
  pattern: "〜んだもん",
  reading: "んだもん",
  meaning: "well, it's because ~! (candid, playful defense)",
  intuition:
    "Stack explanatory んだ with intimate もん and you get the classic endearing protest when someone teases or scolds you: 'Well, it's *because* I couldn't sleep!' or 'Because I wanted to see you!' It drops every formal wall and speaks straight from the heart.",
  structure: "Plain Verb・い-adj + んだもん / Noun・な-adj + なんだもん",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_mon", "g_no_da_nda", "g_n_da_kara"],
  patterns: ["んだもん", "なんだもん", "んだもの", "なんだもの"],
  guards: [],
  ex: [
    ["笑わないでよ、本当に怖かったんだもん！", "Don't laugh—it really was scary!", "怖かったんだもん"],
    ["だって、せっかく一緒に来たんだもん、最後まで楽しもうよ。", "Well, we came all the way here together, so let's enjoy it to the end!", "来たんだもん"],
  ],
});

g({
  id: "g_n_da_kara",
  pattern: "〜んだから",
  reading: "んだから",
  meaning: "since it's obviously ~! (insistent / scolding reminder)",
  intuition:
    "When から alone isn't strong enough because the listener *already knows* this fact and is ignoring it, んだから steps in with firm warmth or exasperation: 'You're already an adult, so...' or 'I worked hard on this, so please eat it!' Ending a sentence right on んだから leaves the reproach hanging playfully in midair.",
  structure: "Plain Verb・い-adj + んだから / Noun・な-adj + なんだから",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_kara_reason", "g_no_da_nda", "g_tteba"],
  patterns: ["んだから", "なんだから", "のだから", "なのだから"],
  guards: ["もんだから", "ものだから"],
  ex: [
    ["もう子どもじゃないんだから、自分のことは自分でやりなさい。", "You're not a kid anymore, so handle your own things.", "じゃないんだから"],
    ["せっかく晴れたんだから、部屋にこもってないで出かけようよ。", "Since it actually cleared up for once, don't stay cooped up—let's head out!", "晴れたんだから"],
  ],
});

g({
  id: "g_n_ja_nai",
  pattern: "〜んじゃない？ / 〜んじゃないか",
  reading: "んじゃない / んじゃないか",
  meaning: "isn't it maybe ~?; wouldn't it be ~?",
  intuition:
    "A wonderfully gentle, natural way to float a hunch or suggestion without sounding bossy: もう着いたんじゃない？ ('Hasn't it probably arrived by now?') or 少し休んだほうがいいんじゃない？ ('Don't you think it might be good to rest a little?'). Watch the tone, though—falling intonation on a plain verb (諦めるんじゃない!) flips into a sharp parental 'Don't you dare give up!'",
  structure: "Plain Clause + んじゃない (か・かな・？)",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_jan", "g_darou_deshou", "g_no_da_nda"],
  patterns: ["んじゃない", "なんじゃない", "んじゃないか", "んじゃないかな", "んじゃないの"],
  guards: [],
  ex: [
    ["その考え方、意外と核心を突いてるんじゃないかな。", "That idea of yours might actually be hitting right at the heart of it.", "突いてるんじゃないかな"],
    ["そろそろ雨が降り出すんじゃない？洗濯物を取り込もう。", "Isn't it about to start raining? Let's bring the laundry in.", "降り出すんじゃない"],
  ],
});

g({
  id: "g_tte_wake",
  pattern: "〜ってわけ / 〜というわけ",
  reading: "ってわけ / というわけ",
  meaning: "so that's the deal; which means ~",
  intuition:
    "When all the puzzle pieces click together, ってわけ (casual) or というわけだ (composed) neatly sums up the logical punchline: 'Aha, so *that's* why you were grinning!' It's a staple of detective reveals, storytelling wraps, and everyday 'oh, so that's the story' moments.",
  structure: "Plain Clause + ってわけ (だ) / というわけ (だ)",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_wake_da", "g_tte_koto", "g_to_iu_wake_da"],
  patterns: ["ってわけ", "って訳", "ってわけだ", "ってわけか", "ってわけね"],
  guards: ["ってわけじゃない", "ってわけではない"],
  ex: [
    ["なるほど、それで急に予定が変わったってわけか。", "Aha, so that's why the schedule suddenly changed.", "変わったってわけか"],
    ["つまり、俺たちが一番乗りってわけだね！", "In other words, that means we're the very first ones here!", "一番乗りってわけ"],
  ],
});

g({
  id: "g_koto_wa_nai",
  pattern: "〜ことはない",
  reading: "ことはない",
  meaning: "there's no need to ~; it never happens that ~",
  intuition:
    "Warm and reassuring! Telling someone 心配することはないよ ('There's zero need to worry') or 謝ることはない ('No need to apologize') lifts the burden straight off them. In a factual context, it can also simply state 'it never happens that...'—the heart of it is always 'none of that exists here.'",
  structure: "Verb (Dictionary Form) + ことはない",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_koto_mo_nai", "g_nakute_mo_ii", "g_koto_ga_aru"],
  patterns: ["ことはない", "ことはありません", "こともない", "ことはないよ", "ことはないさ"],
  guards: ["ないことはない"],
  ex: [
    ["君が一人で全部背負い込むことはないんだよ。", "There's no need for you to shoulder everything all by yourself.", "背負い込むことはない"],
    ["焦ることはない。まだ時間はたっぷり残っている。", "No need to rush. We still have plenty of time left.", "焦ることはない"],
  ],
});

g({
  id: "g_koto_mo_nai",
  pattern: "〜こともない",
  reading: "こともない",
  meaning: "no particular need to ~; not really ~",
  intuition:
    "Swapping は for も softens ことはない into an even lighter, more laid-back reassurance: 'Well, it's not really necessary to go that far' (わざわざ行くこともないよ). With adjectives or experiences, it also works as a modest shrug ('Not really...').",
  structure: "Verb (Dictionary Form) + こともない",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_koto_wa_nai", "g_made_mo", "g_hodo_no_koto_dewa_nai"],
  patterns: ["こともない", "こともありません", "こともなかった"],
  guards: [],
  ex: [
    ["わざわざタクシーを呼ぶこともないよ、歩いても十分だし。", "No real need to go out of our way to call a cab—it's only a ten-minute walk.", "呼ぶこともない"],
    ["そんなに落ち込むこともないと思うんだけどな。", "I don't really think there's any need to feel that down about it.", "落ち込むこともない"],
  ],
});

g({
  id: "g_mon_ka",
  pattern: "〜もんか / 〜ものか",
  reading: "もんか / ものか",
  meaning: "as if I ever would!; no way in hell!",
  intuition:
    "When someone challenges your pride or pushes you into a corner, もんか (spoken) or ものか (literary/dramatic) snaps back with fiery, absolute refusal: 負けるもんか! ('Like hell I'll lose!'). It's pure rhetorical defiance—not asking a question at all, but swearing 'over my dead body!'",
  structure: "Plain Verb・い-adj / な-adjな / Nounな + もんか / ものか",
  c: "spoken",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_wake_nai", "g_mai", "g_mon_da"],
  patterns: ["もんか", "ものか", "もんですか", "ものですか"],
  guards: [],
  ex: [
    ["ここで諦めてたまるもんか！絶対に見返してやる！", "Like hell I'm giving up here! I'll prove every one of them wrong!", "たまるもんか"],
    ["あんな店の料理、二度と食べるものか。", "As if I'll ever eat that place's food a second time!", "食べるものか"],
  ],
});

g({
  id: "g_mon_da",
  pattern: "〜もんだ / 〜ものだ",
  reading: "もんだ / ものだ",
  meaning: "that's just how life is; used to ~ (nostalgia); heartfelt sigh",
  intuition:
    "ものだ is the warm, reflective storyteller of Japanese grammar. With a non-past verb it states timeless life wisdom ('Time really flies, doesn't it?' / 'You ought to cherish your friends'). With a past verb (よく遊んだものだ) it glows with soft nostalgia ('We sure used to play by that creek').",
  structure: "Plain Verb・Adj + ものだ / もんだ",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_mono_dewa_nai", "g_mono_da_wish", "g_to_iu_mono_da"],
  patterns: ["ものだ", "もんだ", "ものです", "もんだよ", "もんだね", "ものだね", "ものだな"],
  guards: ["たいものだ", "というものだ", "くらいのものだ"],
  ex: [
    ["月日が経つのは本当に早いものだね。", "How fast the months and years really do fly by.", "早いものだ"],
    ["子どもの頃はよく夏休みに蝉を追いかけたもんだ。", "When I was a kid, I used to chase cicadas all summer break.", "追いかけたもんだ"],
  ],
});

g({
  id: "g_kurai_gurai",
  pattern: "〜くらい / 〜ぐらい",
  reading: "くらい / ぐらい",
  meaning: "about ~; at least ~; to the extent that ~",
  intuition:
    "Beyond simple estimates ('about ten minutes'), くらい shines emotionally! After a small favor or basic baseline, it adds a modest or pointed 'at least' (ありがとうくらい言えよ! 'At least say thank you!'). After a vivid clause, it measures sheer intensity: 泣きたいくらい嬉しい ('so happy I could cry!').",
  structure: "Quantity / Noun / Plain Clause + くらい / ぐらい",
  c: "foundations",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_gurai_nara", "g_hodo", "g_kurai_no_mono_da"],
  patterns: ["くらい", "ぐらい", "位"],
  guards: ["くらいなら", "ぐらいなら", "くらいのものです", "くらいのものだ", "暗い", "位牌", "順位", "単位", "位置"],
  ex: [
    ["胸が張り裂けそうなくらい、切ないメロディだった。", "It was a melody so bittersweet my chest felt like bursting.", "くらい"],
    ["出かける前に一言くらい声をかけてくれてもいいのに。", "You could at least say a quick word before heading out.", "一言くらい"],
  ],
});

g({
  id: "g_gurai_nara",
  pattern: "〜ぐらいなら / 〜くらいなら",
  reading: "ぐらいなら / くらいなら",
  meaning: "rather than stooping to A, I'd much rather B",
  intuition:
    "This is dramatic pride in action! Putting ぐらいなら after Option A treats A as utterly unthinkable or humiliating—so bad that even extreme Option B looks better: 'Rather than betraying my friends, I'd sooner lose!' (仲間を裏切るくらいなら、負けたほうがましだ).",
  structure: "Verb (Dictionary Form) + くらいなら / ぐらいなら",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_kurai_gurai", "g_nara_cond", "g_dake_mashi"],
  patterns: ["くらいなら", "ぐらいなら"],
  guards: [],
  ex: [
    ["嘘をついてまで勝つくらいなら、堂々と負けたほうがましだ。", "Rather than winning by lying, I'd rather lose fair and square.", "勝つくらいなら"],
    ["満員電車で一時間揺られるぐらいなら、少し早く起きて歩くよ。", "Rather than getting packed in a rush-hour train for an hour, I'll wake up early and walk.", "揺られるぐらいなら"],
  ],
});

g({
  id: "g_nara_mada_shimo",
  pattern: "〜ならまだしも",
  reading: "ならまだしも",
  meaning: "A would be one thing, but B is totally unacceptable!",
  intuition:
    "When someone crosses a line, ならまだしも draws a sharp moral contrast: 'If it had been a *first* mistake, I could let it slide—*but* three times in a row?!' The first half grants a reasonable exception just to make the second half sting twice as hard.",
  structure: "Noun / Plain Clause (no だ) + ならまだしも / ならともかく",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_nara_izashirazu", "g_wa_tomokaku", "g_nara_cond"],
  patterns: ["ならまだしも", "ならまだしも、"],
  guards: [],
  ex: [
    ["子どもならまだしも、いい大人がそんなことで拗ねるなよ。", "If you were a kid it'd be one thing, but a grown adult shouldn't sulk over that.", "ならまだしも"],
    ["五分の遅刻ならまだしも、連絡なしで一時間はひどいよ。", "Being five minutes late is one thing, but an hour with no message is too much.", "ならまだしも"],
  ],
});

g({
  id: "g_to_kite_wa",
  pattern: "〜ときたら",
  reading: "ときたら",
  meaning: "when it comes to [exasperating person/thing]...",
  intuition:
    "Roll your eyes affectionately (or genuinely!) and introduce your favorite source of headaches with ときたら: 'Speaking of my little brother, all he ever does is play games!' It singles out a familiar person or recurring annoyance and launches straight into a lament about them.",
  structure: "Noun + ときたら",
  c: "spoken",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_ttara", "g_to_ieba", "g_to_kuru_to"],
  patterns: ["ときたら", "と来たら"],
  guards: [],
  ex: [
    ["うちの猫ときたら、お腹が空いた時だけ甘えてくるんだから。", "Honestly, when it comes to my cat, she only acts affectionate when she's hungry.", "ときたら"],
    ["最近の天気ときたら、晴れたと思ったらすぐ土砂降りだ。", "Talk about the weather lately—the second it clears up, it pours.", "ときたら"],
  ],
});

g({
  id: "g_to_ieba",
  pattern: "〜といえば",
  reading: "といえば",
  meaning: "speaking of ~; now that you mention ~",
  intuition:
    "The smoothest conversational pivot in Japanese! Someone mentions summer, and a memory sparks—夏といえば花火だね ('Speaking of summer, nothing says summer like fireworks!'). Or start a sentence with そういえば ('Oh, by the way / speaking of that...') to bring up something you just remembered.",
  structure: "Noun / Clause + といえば / そういえば",
  c: "foundations",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_to_kite_wa", "g_ka_to_ieba", "g_to_iu"],
  patterns: ["といえば", "と言えば", "そういえば", "そう言えば"],
  guards: ["かと言えば", "かといえば"],
  ex: [
    ["京都といえば、やっぱり秋の紅葉が一番に思い浮かぶね。", "Speaking of Kyoto, autumn foliage is the very first thing that comes to mind.", "といえば"],
    ["そういえば、昨日の試合って結局どっちが勝ったの？", "Oh, speaking of which, who ended up winning yesterday's match?", "そういえば"],
  ],
});

g({
  id: "g_dake_atte",
  pattern: "〜だけあって",
  reading: "だけあって",
  meaning: "true to its reputation; as you'd expect of ~",
  intuition:
    "Warm admiration grounded in a good reason! Taste ramen from a 50-year-old shop and nod: 老舗だけあって、スープの深みが違う ('True to being a long-standing shop, the depth of the broth is on another level'). It always connects an impressive background A to a well-deserved result B.",
  structure: "Plain Verb・Adj / Noun + だけあって / だけのことはあって",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_dake_ni", "g_dake_no_koto_wa_aru", "g_sasuga"],
  patterns: ["だけあって", "だけあり", "だけのことはあって"],
  guards: [],
  ex: [
    ["さすが十年修行しただけあって、包丁さばきが見事だ。", "True to ten years of training, their knife work is breathtaking.", "だけあって"],
    ["人気店だけあって、開店前から長い行列ができている。", "As you'd expect of a popular spot, there's a long line even before opening.", "だけあって"],
  ],
});

g({
  id: "g_dake_mashi",
  pattern: "〜だけましだ",
  reading: "だけましだ",
  meaning: "at least it's better than ~; silver lining",
  intuition:
    "When things aren't ideal, だけましだ finds the one honest silver lining: 'It rained on our picnic, *at least* nobody caught a cold' (風邪を引かなかっただけましだよ). It acknowledges the mess without pretending everything is rosy.",
  structure: "Plain Clause / Noun + だけましだ",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_gurai_nara", "g_dake", "g_hou_ga_ii"],
  patterns: ["だけまし", "だけマシ"],
  guards: [],
  ex: [
    ["財布を落としたけど、カードが戻ってきただけましだよ。", "I dropped my wallet, though at least getting my cards back is better than nothing.", "だけまし"],
    ["負けて悔しいけれど、全力を出し切れただけましだと思おう。", "Losing stings, yet let's count ourselves lucky we at least gave it everything we had.", "だけまし"],
  ],
});

g({
  id: "g_kiri",
  pattern: "〜きり / 〜っきり",
  reading: "きり / っきり",
  meaning: "ever since [the last time]; only that and nothing more",
  intuition:
    "きり feels like a clean snap closing a chapter. Attached to a past verb (会ったきり), it carries a quiet, lonely stretch of silence: 'Ever since we said goodbye that spring, I haven't heard from him.' Attached to a number or person (二人っきり 'just the two of us'), it shuts the rest of the world completely outside.",
  structure: "Verb-た / Noun・Number + きり / っきり",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_mama", "g_dake", "g_kiri_ga_nai"],
  patterns: ["たきり", "だきり", "たっきり", "だっきり", "二人きり", "二人っきり", "一度きり", "これきり", "それっきり"],
  guards: ["きりがない", "はっきり", "すっきり", "しっかり", "うっかり", "びっくり"],
  ex: [
    ["あの夏に駅で見送ったきり、彼とは一度も会っていない。", "Ever since seeing him off at the station that summer, I haven't seen him once.", "見送ったきり"],
    ["たまには二人っきりでゆっくり話したいな。", "Once in a while, I'd love to talk calmly with just the two of us.", "二人っきり"],
  ],
});

g({
  id: "g_ppanashi",
  pattern: "〜っぱなし",
  reading: "っぱなし",
  meaning: "left carelessly on / open / unfinished",
  intuition:
    "Unlike neutral まま, っぱなし always comes with a raised eyebrow or mild complaint! Leaving the TV blaring (つけっぱなし), standing on a packed train for two hours straight (立ちっぱなし), or leaving borrowed books unreturned (借りっぱなし)—it captures something left running or hanging way longer than it should be.",
  structure: "Verb (ます-stem) + っぱなし (だ・で・にする)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_mama", "g_te_oku", "g_kake"],
  patterns: ["っぱなし", "放し"],
  guards: [],
  ex: [
    ["あっ、部屋のエアコンをつけっぱなしで出かけちゃった！", "Oh no, I left the room's air conditioner running when I went out!", "つけっぱなし"],
    ["今日はずっと立ちっぱなしで、足が棒みたいだよ。", "I've been standing nonstop all day, and my legs feel like sticks.", "立ちっぱなし"],
  ],
});

g({
  id: "g_gachi",
  pattern: "〜がち",
  reading: "がち",
  meaning: "prone to ~; tending toward (usually undesirable)",
  intuition:
    "Attach がち to a verb stem or noun to spot a recurring habit or pattern that leans slightly unfortunate: 忘れがち ('prone to forgetting'), 休みがち ('tending to miss days'), 曇りがち ('mostly overcast'). It observes gently without harsh judgment—like noticing winter evenings tend to make you stay indoors.",
  structure: "Verb (ます-stem) / Noun + がち (だ・な・になる)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_gimi", "g_ppoi", "g_yasui_nikui"],
  patterns: ["がちだ", "がちな", "がちに", "がちで", "がちになる", "忘れがち", "遅れがち", "病気がち"],
  guards: ["ありがち"],
  ex: [
    ["忙しい時ほど、大事な人への連絡を後回しにしがちだ。", "The busier we get, the more prone we are to putting off messaging the people who matter.", "しがちだ"],
    ["冬は運動不足になりがちだから、意識して歩くようにしている。", "In winter I tend to get too little exercise, so I make a point of walking.", "なりがち"],
  ],
});

g({
  id: "g_gimi",
  pattern: "〜ぎみ",
  reading: "ぎみ",
  meaning: "a slight touch of ~; leaning a little toward ~",
  intuition:
    "Where がち describes a frequent *habit*, ぎみ senses a *subtle trace right now*: 風邪ぎみ ('coming down with a touch of a cold'), 疲れぎみ ('a bit worn out'), 遅れぎみ ('running slightly behind'). It's perceptive and gentle—picking up the faint early hint before something goes full-blown.",
  structure: "Verb (ます-stem) / Noun + ぎみ / 気味",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_gachi", "g_ppoi", "g_sou_da_looks"],
  patterns: ["ぎみ", "気味だ", "気味な", "気味で", "風邪気味", "疲れ気味", "緊張気味"],
  guards: ["不気味", "気味悪"],
  ex: [
    ["最近ちょっと寝不足気味だから、今夜は早めに休もう。", "I've been running a touch short on sleep lately, so let's rest early tonight.", "寝不足気味"],
    ["彼は少し緊張気味にマイクを握りしめた。", "He gripped the microphone with a slight hint of nervousness.", "緊張気味"],
  ],
});

g({
  id: "g_kakeru",
  pattern: "〜かける (Compound Verb)",
  reading: "かける",
  meaning: "halfway through ~; on the verge of ~",
  intuition:
    "Attach かける to a verb's ます-stem and freeze the moment right before completion—like a sentence you almost blurted out and swallowed back (言いかけてやめた), a sunset half-sunk behind the hills, or someone nearly collapsing (倒れかける). It makes narrative prose feel cinematic and alive.",
  structure: "Verb (ます-stem) + かける / かけた / かけて",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_kake", "g_kiru", "g_tokoro_da"],
  patterns: ["言いかけて", "言いかけた", "死にかけ", "倒れかけ", "忘れかけ", "消えかけ", "沈みかけ", "崩れかけ", "諦めかけ"],
  guards: ["話しかける", "呼びかける", "出かける", "追いかける", "見かける"],
  ex: [
    ["何か言いかけて、彼女はそっと唇を閉じた。", "Starting to say something, she quietly closed her lips.", "言いかけて"],
    ["諦めかけていたその瞬間、遠くから仲間の声が聞こえた。", "The very moment I was on the verge of giving up, I heard my friends' voices from afar.", "諦めかけて"],
  ],
});

g({
  id: "g_kiru",
  pattern: "〜きる (Compound Verb)",
  reading: "きる",
  meaning: "do ~ completely to the very end; completely exhausted",
  intuition:
    "きる slices clean through to 100% completion—running a full marathon to the finish tape (走りきる), trusting someone without a shadow of doubt (信じきる), or collapsing bone-tired (疲れきった). Flip it to the potential negative 〜きれない and you get 'too much to finish / count / bear!'",
  structure: "Verb (ます-stem) + きる / 切る",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_kiranai", "g_nuku", "g_tsukusu"],
  patterns: ["やりき", "走りき", "読みき", "食べき", "信じき", "疲れき", "言い切", "出し切", "使い切", "乗り切"],
  guards: ["はっきり", "思い切り", "裏切", "締切"],
  ex: [
    ["どんなに苦しくても、最後まで走りきってみせる。", "No matter how tough it gets, I'll run all the way through to the finish.", "走りきって"],
    ["長い試合を終えて、選手たちはすっかり疲れきっていた。", "Finishing the long match, the players were completely worn out.", "疲れきっていた"],
  ],
});

g({
  id: "g_nuku",
  pattern: "〜抜く",
  reading: "ぬく",
  meaning: "push through to the bitter end despite hardship",
  intuition:
    "Where きる means thorough completion, 抜く ('pull straight through') pulses with grit, sweat, and stubborn endurance! Thinking until your head aches (考え抜く), surviving against impossible odds (生き抜く), or guarding a secret to the end (守り抜く)—every time you hear 抜く, someone refused to fold.",
  structure: "Verb (ます-stem) + 抜く / ぬく",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kiru", "g_tsuzukeru", "g_tsukusu"],
  patterns: ["生き抜", "守り抜", "考え抜", "戦い抜", "やり抜", "耐え抜", "勝ち抜", "走り抜", "貫き"],
  guards: ["抜きにして", "抜きで", "息抜き", "手抜き"],
  ex: [
    ["一晩中考え抜いた末に、ようやく答えにたどり着いた。", "After thinking it through all night long, I finally reached an answer.", "考え抜いた"],
    ["この街と仲間だけは、何があっても守り抜く。", "No matter what happens, I will protect this town and my friends to the very end.", "守り抜く"],
  ],
});

g({
  id: "g_sokonau",
  pattern: "〜損ねる / 〜損なう",
  reading: "そこねる / そこなう",
  meaning: "miss the chance to ~; nearly suffer [a bad fate]",
  intuition:
    "損ねる captures that split-second slip where you almost did something—and missed the window: failing to say goodbye before the train pulled out (言い損ねた), or missing a chance to watch a film in theaters (見損ねた). With bad outcomes (死に損なう), it means *barely escaping* by a hair's breadth!",
  structure: "Verb (ます-stem) + 損ねる / 損なう / そこねる",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kakeru", "g_wasureru", "g_te_shimau"],
  patterns: ["損ね", "損な", "そこね", "そこな"],
  guards: ["見損な"],
  ex: [
    ["せっかく隣に座れたのに、結局話しかけ損ねてしまった。", "Even though I managed to sit right next to them, I missed my chance to strike up a conversation.", "話しかけ損ねて"],
    ["慌てて階段を踏み外し、もう少しで怪我をし損ねるところだった。", "I missed a step on the stairs in a rush and nearly got hurt.", "し損ねる"],
  ],
});

g({
  id: "g_au",
  pattern: "〜合う",
  reading: "あう",
  meaning: "do ~ mutually with one another",
  intuition:
    "Snap 合う ('meet / fit together') onto a verb's ます-stem and a solo action blossoms into genuine human reciprocity: helping one another (助け合う), locking eyes (見つめ合う), laughing together (笑い合う), or talking something out honestly (話し合う). One tiny syllable turns 'I' into 'us.'",
  structure: "Verb (ます-stem) + 合う / あう",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_to_together", "g_naosu", "g_komu"],
  patterns: ["話し合", "助け合", "見つめ合", "笑い合", "支え合", "分かち合", "信じ合", "奪い合", "殺し合", "認め合"],
  guards: ["間に合", "付き合", "知り合", "向き合"],
  ex: [
    ["困った時はお互いさまだよ。みんなで助け合おう。", "When trouble hits, we're all in the same boat. Let's help each other out.", "助け合おう"],
    ["二人はしばらく黙って見つめ合ったあと、同時に吹き出した。", "After gazing silently at each other for a moment, they both burst out laughing at once.", "見つめ合った"],
  ],
});

g({
  id: "g_naosu",
  pattern: "〜直す",
  reading: "なおす",
  meaning: "redo ~ from scratch; reconsider / fix",
  intuition:
    "Attach 直す ('mend / straighten') to a verb's ます-stem to say 'let's give that another clean shot!' Rewrite a draft (書き直す), rethink a plan (考え直す), start over (やり直す), or see someone in a whole new, better light (見直す). It always carries the quiet hope of making something right.",
  structure: "Verb (ます-stem) + 直す / なおす",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_au", "g_komu", "g_wasureru"],
  patterns: ["やり直", "考え直", "書き直", "見直", "作り直", "聞き直", "言い直", "持ち直"],
  guards: [],
  ex: [
    ["何度間違えたっていい。ここからもう一度やり直そう。", "It doesn't matter how many times we messed up. Let's start over from right here.", "やり直そう"],
    ["今日の彼の活躍を見て、すっかり見直したよ。", "Seeing how brilliantly he came through today, I've got a whole new respect for him.", "見直した"],
  ],
});

g({
  id: "g_komu",
  pattern: "〜込む",
  reading: "こむ",
  meaning: "deeply into ~; thoroughly; staying put inside",
  intuition:
    "込む pulls an action *inward and deep*—physically jumping into a pool (飛び込む) or slipping into a room (忍び込む), and emotionally sinking deep into thought (考え込む), bottling feelings inside (抱え込む), or falling dead silent (黙り込む). Once you spot 込む, dozens of expressive compound verbs become instantly transparent!",
  structure: "Verb (ます-stem) + 込む / こむ",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_dasu", "g_au", "g_naosu"],
  patterns: ["飛び込", "考え込", "黙り込", "思い込", "抱え込", "落ち込", "乗り込", "忍び込", "座り込", "話し込"],
  guards: ["申し込"],
  ex: [
    ["そんなに一人で考え込まないで、少し外の空気を吸おうよ。", "Don't sink so deep into brooding alone—let's step out for some fresh air.", "考え込まないで"],
    ["昔話に花が咲いて、気づけば二時間も話し込んでいた。", "We got so caught up reminiscing that before we knew it we'd been chatting for two hours.", "話し込んでいた"],
  ],
});

g({
  id: "g_wasureru",
  pattern: "〜忘れる",
  reading: "わすれる",
  meaning: "forget to do ~",
  intuition:
    "Instead of building a long clause with 〜のを忘れる, Japanese lets you fuse 忘れる right onto a verb's ます-stem for snappy everyday slips: 鍵を閉め忘れる ('forget to lock up'), 傘を持って行き忘れる, or 言い忘れる ('forget to mention'). Clean, idiomatic, and heard every single day.",
  structure: "Verb (ます-stem) + 忘れる",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_sokonau", "g_naosu", "g_te_shimau"],
  patterns: ["言い忘れ", "買い忘れ", "閉め忘れ", "消し忘れ", "渡し忘れ", "聞き忘れ", "書き忘れ", "持ち忘れ"],
  guards: [],
  ex: [
    ["あ、さっき一番大事なことを言い忘れた！", "Oh, I just forgot to mention the most important thing!", "言い忘れた"],
    ["玄関の電気を消し忘れていないか、ちょっと気になって。", "I'm a little worried whether I forgot to turn off the entryway light.", "消し忘れて"],
  ],
});

g({
  id: "g_tsukusu",
  pattern: "〜尽くす",
  reading: "つくす",
  meaning: "exhaust completely; leave nothing untouched",
  intuition:
    "Where きる finishes a task cleanly, 尽くす sweeps the entire board bare—burning an entire city to ash (焼き尽くす), trying every single avenue until nothing remains (やり尽くす), or knowing every corner of a subject (知り尽くす). Dramatic, sweeping, and unforgettable in anime narration.",
  structure: "Verb (ます-stem) + 尽くす / つくす",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kiru", "g_nuku", "g_ageru_finish"],
  patterns: ["やり尽く", "知り尽く", "食べ尽く", "焼き尽く", "語り尽く", "使い尽く", "飲み尽く", "尽くし"],
  guards: ["力を尽く", "最善を尽く"],
  ex: [
    ["できることはすべてやり尽くした。あとは結果を待つだけだ。", "We've exhausted everything we possibly could do. All that's left is waiting for the result.", "やり尽くした"],
    ["この辺りの裏道なら、子どもの頃から遊び回って知り尽くしているよ。", "I know every back alley around here inside out from playing here since childhood.", "知り尽くしている"],
  ],
});

g({
  id: "g_ageru_finish",
  pattern: "〜上げる",
  reading: "あげる",
  meaning: "finish building up; bring cleanly to completion",
  intuition:
    "Separate from giving (てあげる), snapping 上げる directly onto a verb stem means raising something up—either literally (見上げる 'look up') or metaphorically bringing a crafted piece of work to a gleaming finish: 書き上げる ('complete writing a novel'), 作り上げる ('build from scratch'), 育て上げる ('raise to adulthood').",
  structure: "Verb (ます-stem) + 上げる",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_hajimeru_owaru", "g_kiru", "g_tsukusu"],
  patterns: ["作り上げ", "書き上げ", "仕上げ", "育て上げ", "築き上げ", "磨き上げ", "鍛え上げ", "編み上げ"],
  guards: ["見上げ", "立ち上げ", "引き上げ", "持ち上げ"],
  ex: [
    ["半年かけて、ついに初めての短編小説を書き上げた。", "Spending half a year on it, I finally finished writing my first short story.", "書き上げた"],
    ["みんなで力を合わせて作り上げた舞台は、一生の宝物だ。", "The stage we built together by joining forces is a treasure for life.", "作り上げた"],
  ],
});

g({
  id: "g_te_bakari",
  pattern: "〜てばかりいる",
  reading: "てばかりいる",
  meaning: "doing nothing but ~ all the time",
  intuition:
    "When someone is stuck on repeat doing one thing—usually something you're gently teasing or scolding them for—てばかりいる paints that nonstop loop vividly: 'You're always staring at your phone!' or 'All I ever do is cause you trouble.' In fast speech it often shrinks to てばっかいる.",
  structure: "Verb-て + ばかりいる / ばっかりいる",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_bakari", "g_ppanashi", "g_gachi"],
  patterns: ["てばかり", "でばかり", "てばっかり", "でばっかり", "てばっか"],
  guards: [],
  ex: [
    ["過去のことばかり悔やんでばかりいても、前には進めないよ。", "If you do nothing but regret the past, you can't move forward.", "悔やんでばかりいても"],
    ["いつも迷惑をかけてばかりでごめんね。", "Sorry for always doing nothing but causing you trouble.", "かけてばかり"],
  ],
});

g({
  id: "g_te_tamaranai",
  pattern: "〜てたまらない",
  reading: "てたまらない",
  meaning: "unbearably ~; can't stand how much ~",
  intuition:
    "When a physical sensation or emotion swells so huge you literally can't hold still—dying of thirst, aching to see someone (会いたくてたまらない), or grinning so hard your cheeks hurt—てたまらない lets that intensity spill right out. It's raw, visceral, and deeply personal.",
  structure: "Verb-て / い-adj(〜くて) / な-adj(〜で) + たまらない",
  c: "spoken",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_te_shouganai", "g_te_naranai", "g_sugiru"],
  patterns: ["てたまらない", "でたまらない", "くてたまらない", "てたまらなかった", "くてたまらなかった"],
  guards: [],
  ex: [
    ["あと一週間で夏休みだと思うと、今から楽しみでたまらない。", "Thinking that summer break is just a week away, I'm unbearably excited already.", "楽しみでたまらない"],
    ["久しぶりに故郷の海を思い出したら、無性に帰りたくてたまらなくなった。", "Remembering my hometown's ocean after so long, I felt an overwhelming urge to go back.", "帰りたくてたまらなく"],
  ],
});

g({
  id: "g_te_shouganai",
  pattern: "〜てしょうがない / 〜てしかたがない",
  reading: "てしょうがない / てしかたがない",
  meaning: "can't help feeling ~; ridiculously ~",
  intuition:
    "Closely related to てたまらない, てしかたがない (and its breezy everyday form てしょうがない) says 'there's just no helping how much I feel this!' Use it for restless boredom (暇でしょうがない), unstoppable curiosity (気になってしょうがない), or nervous jitters you just can't shake.",
  structure: "Verb-て / い-adj(〜くて) / な-adj(〜で) + しょうがない / しかたがない",
  c: "spoken",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_te_tamaranai", "g_te_naranai", "g_zuni_wa_irarenai"],
  patterns: ["てしょうがない", "でしょうがない", "くてしょうがない", "てしかたがない", "て仕方がない", "くて仕方がない", "て仕方ない"],
  guards: [],
  ex: [
    ["あの手紙の中身が気になってしょうがないんだ。", "I can't help being insanely curious about what's inside that letter.", "気になってしょうがない"],
    ["今日は朝から眠くて仕方がないよ。", "Since this morning I've been hopelessly sleepy.", "眠くて仕方がない"],
  ],
});

g({
  id: "g_te_naranai",
  pattern: "〜てならない",
  reading: "てならない",
  meaning: "a deep, involuntary feeling that won't let go",
  intuition:
    "More poetic, composed, and inward than てたまらない, てならない expresses a quiet, unshakable feeling rising up from deep inside—lingering anxiety (心配でならない), quiet gratitude (ありがたくてならない), or a haunting sense that you've met someone before (思えてならない). It never describes deliberate choices—only feelings that move your heart on their own.",
  structure: "Verb-て / い-adj(〜くて) / な-adj(〜で) + ならない",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_te_tamaranai", "g_te_shouganai", "g_kagiri_da"],
  patterns: ["てならない", "でならない", "くてならない", "てなりません", "でなりません", "くてなりません"],
  guards: ["なくてはならない", "なければならない"],
  ex: [
    ["あの日交わした言葉が、今でも心に残ってならない。", "The words we exchanged that day still linger deeply in my heart.", "残ってならない"],
    ["夜道が暗いので、妹が無事に着いたか心配でなりません。", "The streets are dark at night, so I can't help feeling deeply worried whether my sister arrived safely.", "心配でなりません"],
  ],
});

g({
  id: "g_to_shite_mo_casual",
  pattern: "〜たって / 〜だって (Spoken 'Even If')",
  reading: "たって / だって",
  meaning: "even if ~ (casual punchy variant of 〜ても)",
  intuition:
    "In lively everyday speech, 〜ても frequently snaps into 〜たって (and 〜でも into 〜だって): いくら頑張ったって ('No matter how hard you try!'), 泣いたってしょうがない ('Crying won't help!'). It carries a warm, urgent, straight-from-the-gut spoken beat that textbook 〜ても can't quite replicate.",
  structure: "Verb-た + って / い-adj(〜くたって) / な-adj・Noun(〜だって)",
  c: "spoken",
  jlpt: "Spoken",
  diff: 3,
  reg: "spoken",
  near: ["g_te_mo", "g_da_tte", "g_toshitemo_dokoro"],
  patterns: ["たって", "だって、", "くたって", "なくたって", "言ったって", "やったって", "考えたって", "待ったって"],
  guards: ["だってば", "なんだって", "誰だって", "俺だって", "私だって", "何だって"],
  ex: [
    ["今さら悔やんだって、時間は戻ってこないよ。", "Even if you regret it now, time won't turn back.", "悔やんだって"],
    ["失敗したっていいじゃん、次があるんだから。", "Even if you mess up, it's totally fine—there's always next time!", "失敗したって"],
  ],
});

g({
  id: "g_tte_ba_topic",
  pattern: "〜って (Spoken Topic / Quote)",
  reading: "って",
  meaning: "casual 'as for ~' or 'said that ~'",
  intuition:
    "って is the ultimate spoken shortcut! Right after a noun, it replaces は with friendly curiosity: 日本語って面白いね ('Japanese is really interesting, huh!'). At the end of a sentence, it replaces と言っていた: 明日休みだって ('He said tomorrow's off!'). Once you notice って, conversational Japanese suddenly feels twice as breezy.",
  structure: "Noun + って (topic) / Plain Clause + って (quote/hearsay)",
  c: "spoken",
  jlpt: "Spoken",
  diff: 1,
  reg: "spoken",
  near: ["g_wa_topic", "g_to_iu", "g_tte_koto"],
  patterns: ["って本当", "って知ってる", "ってすごい", "っていい", "って何", "って誰", "ってさ"],
  guards: ["ってば", "っていうか", "ってこと", "ってわけ", "だって", "たって"],
  ex: [
    ["ねえ、自由って本当はすごく難しいことだよね。", "Hey, freedom is actually a really hard thing, isn't it?", "自由って"],
    ["さっき母さんから電話があって、今夜カレーだって！", "Mom just called—she said we're having curry tonight!", "カレーだって"],
  ],
});

g({
  id: "g_n_da_yo_na",
  pattern: "〜んだよね / 〜んだよな",
  reading: "んだよね / んだよな",
  meaning: "you know, the thing is... (sharing a warm realization)",
  intuition:
    "Combine explanatory んだ with reflective よね / よな and you get the coziest storytelling cadence in spoken Japanese—the exact rhythm friends use over late-night ramen when opening up: 'Actually, I've been thinking about switching jobs, y'know...' It invites gentle empathy without demanding an immediate fix.",
  structure: "Plain Verb・い-adj + んだよね / Noun・な-adj + なんだよね",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_no_da_nda", "g_yo_na", "g_n_da_kedo"],
  patterns: ["んだよね", "んだよな", "なんだよね", "なんだよな"],
  guards: [],
  ex: [
    ["実は昔から、海辺の町に住んでみたかったんだよね。", "Honestly, I've always wanted to try living in a seaside town, you know.", "たかったんだよね"],
    ["わかっちゃいるんだけど、なかなか素直になれないんだよな。", "I know it in my head, yet I just can't seem to be honest about it.", "なれないんだよな"],
  ],
});

g({
  id: "g_n_da_tte",
  pattern: "〜んだって (Hearsay / 'Did you say ~?!')",
  reading: "んだって",
  meaning: "I heard that ~; wait, what did you just say?!",
  intuition:
    "Spoken softly with falling tone, んだって shares lively secondhand news like a friend leaning across the desk: 'Apparently they're moving to Hokkaido!' Spoken sharply with rising tone (何だって?! / 本当なんだって?!), it turns into a jaw-dropped double-take: 'Wait, say that again?!'",
  structure: "Plain Clause + んだって / なんだって",
  c: "spoken",
  jlpt: "Spoken",
  diff: 2,
  reg: "spoken",
  near: ["g_da_tte", "g_sou_da_hearsay", "g_no_da_nda"],
  patterns: ["んだって", "なんだって"],
  guards: ["だってば"],
  ex: [
    ["先輩、来月ついに留学するんだってよ。", "I heard our senior is finally studying abroad next month!", "するんだって"],
    ["えっ、この店今月で閉まっちゃうんだって？寂しいな。", "Wait—I heard this shop is closing at the end of the month? That's so sad.", "閉まっちゃうんだって"],
  ],
});

g({
  id: "g_te_mo_shouganai",
  pattern: "〜てもしょうがない / 〜てもしかたがない",
  reading: "てもしょうがない / てもしかたがない",
  meaning: "there's no point in ~; doing A won't help",
  intuition:
    "When someone is spinning their wheels worrying over spilled milk, てもしょうがない gently cuts through the loop: 'There's no use crying over it now—let's look ahead!' Combine any て-form + も with しょうがない ('no way around it') to shrug off futile effort cleanly.",
  structure: "Verb-て + もしょうがない / もしかたがない / も仕方ない",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_toshitemo_dokoro", "g_te_mo", "g_te_shouganai"],
  patterns: ["てもしょうがない", "でもしょうがない", "てもしかたがない", "ても仕方ない", "ても仕方がない"],
  guards: [],
  ex: [
    ["終わったことをいつまでも悩んでいてもしょうがないよ。", "There's no point fretting forever over what's already over.", "悩んでいてもしょうがない"],
    ["ここで立ち止まっていても仕方ない。次の一手を考えよう。", "Standing still here won't get us anywhere. Let's think of our next move.", "立ち止まっていても仕方ない"],
  ],
});

g({
  id: "g_sasuga",
  pattern: "さすが〜 (だけあって / に)",
  reading: "さすがに / さすが",
  meaning: "just as you'd expect of ~; even [so], admittedly...",
  intuition:
    "さすが wears two expressive hats! Praising someone (さすが先輩! 'That's our senior for you!'), it celebrates them living up to their stellar reputation. Paired with に before a limit (さすがに疲れた 'Even I'm worn out after all that!'), it warmly admits that a real boundary has been reached.",
  structure: "さすが(は) + Noun / さすがに + Clause",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_dake_atte", "g_dake_ni", "g_de_sae"],
  patterns: ["さすがに", "流石に", "さすがだ", "さすがは", "さすが"],
  guards: [],
  ex: [
    ["三日連続の徹夜は、さすがに体にこたえるな。", "Three all-nighters in a row—even I'm really feeling that in my bones.", "さすがに"],
    ["さすがプロだね、ほんの数分で直してしまったよ。", "Just as you'd expect of a pro—fixed it in just a few minutes!", "さすが"],
  ],
});

g({
  id: "g_sekkaku",
  pattern: "せっかく〜のに / せっかく〜だから",
  reading: "せっかく",
  meaning: "went to all the trouble / rare precious chance...",
  intuition:
    "English has no single word with the tender emotional weight of せっかく! It highlights rare effort, kindness, or luck—either so you don't waste it ('Since we came all this way, let's enjoy it!' — せっかく来たんだから), or mourning when it goes to waste ('Even though I went to all the trouble of baking it...' — せっかく作ったのに).",
  structure: "せっかく + Clause + のに / だから / なので",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_noni", "g_n_da_kara", "g_wazawaza"],
  patterns: ["せっかく", "折角"],
  guards: [],
  ex: [
    ["せっかく遠くまで来たんだから、名物を食べていこうよ。", "Since we came all this way, let's try the local specialty before we go!", "せっかく"],
    ["せっかく早く起きたのに、電車が止まってしまった。", "Even though I went to all the trouble of waking up early, the train stopped running.", "せっかく"],
  ],
});

g({
  id: "g_wazawaza",
  pattern: "わざわざ〜",
  reading: "わざわざ",
  meaning: "going out of one's way specifically to ~",
  intuition:
    "わざわざ notices extra effort someone didn't *have* to make. Toward someone's kindness, it glows with gratitude ('Thank you for coming all the way out here just for me!'). Toward a pointless hassle, it adds a lighthearted 'Why go out of your way to do that?'",
  structure: "わざわざ + Verb Clause",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_sekkaku", "g_koto_mo_nai", "g_made_mo"],
  patterns: ["わざわざ", "態々"],
  guards: [],
  ex: [
    ["わざわざ雨の中を届けに来てくれて、本当にありがとう。", "Thank you so much for going out of your way to bring this in the rain.", "わざわざ"],
    ["そんなことのためにわざわざ戻らなくてもよかったのに。", "You didn't have to go out of your way to come all the way back for that.", "わざわざ"],
  ],
});

g({
  id: "g_yahari_yappari",
  pattern: "やはり / やっぱり",
  reading: "やはり / やっぱり",
  meaning: "just as I thought; after all; sure enough",
  intuition:
    "When intuition and reality nod at each other, out comes やっぱり (warm, spoken—often clipped to やっぱ) or やはり (composed, written). Use it when a hunch proves right ('Sure enough, it's him!'), when returning to your true preference ('Actually, coffee really is best'), or when admitting an expected outcome ('Still, it's tough after all').",
  structure: "やはり / やっぱり / やっぱ + Clause",
  c: "spoken",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_sasuga", "g_kekkyoku", "g_to_omou"],
  patterns: ["やっぱり", "やはり", "やっぱ"],
  guards: [],
  ex: [
    ["いろいろ迷ったけど、やっぱり最初の案が一番しっくりくる。", "I went back and forth, yet after all, the very first idea feels the most right.", "やっぱり"],
    ["やはり、この鍵であの扉が開くようになっていたのか。", "Just as I thought—this key really was meant to unlock that door.", "やはり"],
  ],
});

g({
  id: "g_kekkyoku",
  pattern: "結局〜",
  reading: "けっきょく",
  meaning: "in the end; after all that; ultimately",
  intuition:
    "After a long winding detour of debating, trying, or waiting, 結局 pulls the curtain on the bottom line: 'We argued for two hours, and *in the end* we ordered pizza anyway.' It gently summarizes where everything finally landed.",
  structure: "結局 + Result Clause",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_sue_ni", "g_ageku", "g_yahari_yappari"],
  patterns: ["結局"],
  guards: [],
  ex: [
    ["一時間迷ったのに、結局いつものメニューを頼んでしまった。", "Even though I deliberated for an hour, in the end I ordered my usual anyway.", "結局"],
    ["どれだけ逃げ回っても、結局は自分自身と向き合うしかない。", "No matter how much you run, ultimately you just have to face yourself.", "結局"],
  ],
});

// ============================================================================
// CHAPTER 4A: JLPT N3 CORE — BLAME, CREDIT, FRAMING, TIMING & CONTRAST (~50 entries)
// ============================================================================

g({
  id: "g_seide",
  pattern: "〜せいで / 〜せいだ",
  reading: "せいで / せいだ",
  meaning: "because of ~ (blaming a bad result)",
  intuition:
    "せいで always points a finger at the culprit behind something unpleasant: 'Because of the heavy rain, the game was canceled,' or 'It's my fault for oversleeping!' Notice it NEVER takes positive outcomes—using it for something good would sound hilariously sarcastic unless you mean it ironically.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + せいで・せいだ・せいか",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_okagede", "g_kara_reason", "g_bakari_ni"],
  patterns: ["せいで", "せいだ", "せいか", "せいに", "所為で"],
  guards: [],
  ex: [
    ["夜更かししたせいで、午前中の授業はずっと眠かった。", "Because I stayed up late, I was sleepy through all my morning classes.", "せいで"],
    ["季節の変わり目のせいか、最近なんだか少しだるい。", "Maybe because the seasons are changing, I've felt a little sluggish lately.", "せいか"],
  ],
});

g({
  id: "g_okagede",
  pattern: "〜おかげで / 〜おかげだ",
  reading: "おかげで / おかげだ",
  meaning: "thanks to ~ (crediting a welcome result)",
  intuition:
    "The sunny, grateful twin of せいで! おかげで warmly credits a person, habit, or stroke of luck for something good that happened: 'Thanks to your advice, I passed!' Literally rooted in the sheltering 'shade' (陰) of someone's kindness, it's one of the warmest ways to express genuine gratitude in Japanese.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + おかげで・おかげだ",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_seide", "g_te_kureru", "g_tame_ni"],
  patterns: ["おかげで", "おかげだ", "おかげです", "おかげさま", "お陰で", "お陰様"],
  guards: [],
  ex: [
    ["毎日少しずつ続けてきたおかげで、自然と読めるようになった。", "Thanks to keeping at it little by little every day, I naturally became able to read.", "おかげで"],
    ["君が背中を押してくれたおかげだよ。本当にありがとう。", "It's all thanks to you giving me that push. Thank you so much.", "おかげだよ"],
  ],
});

g({
  id: "g_beki_da",
  pattern: "〜べきだ / 〜べきではない",
  reading: "べきだ / べきではない",
  meaning: "should ~; ought to ~ (moral or principled duty)",
  intuition:
    "Where ほうがいい gives friendly practical advice, べきだ steps up onto solid principle: 'A promise is something you *ought* to keep,' or 'We *shouldn't* judge someone by first impressions.' It sounds earnest, resolute, and slightly formal—and watch out for する, which can smoothly become either するべき or すべき.",
  structure: "Verb (Dictionary Form) + べきだ / べきではない (する → すべき)",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_hou_ga_ii", "g_nakereba_naranai", "g_te_shikaru_beki"],
  patterns: ["べきだ", "べきです", "べきではない", "べきじゃない", "べきだった", "すべき", "べきか"],
  guards: [],
  ex: [
    ["自分の言葉には、最後まで責任を持つべきだ。", "You ought to take responsibility for your own words to the very end.", "持つべきだ"],
    ["どんなに焦っていても、嘘だけはつくべきではない。", "No matter how desperate you get, you should never resort to lying.", "つくべきではない"],
  ],
});

g({
  id: "g_wake_da",
  pattern: "〜わけだ",
  reading: "わけだ",
  meaning: "so that explains why ~; no wonder ~; naturally",
  intuition:
    "When a hidden cause suddenly clicks into place and everything makes sense, わけだ is that quiet 'aha!' nodding moment: 'Oh, he grew up in Sapporo—*no wonder* he's unfazed by this snow!' It bridges evidence to an obvious conclusion smoothly.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + わけだ",
  c: "causation",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_tte_wake", "g_hazu_da", "g_wake_ja_nai"],
  patterns: ["わけだ", "わけです", "わけだね", "わけだな", "訳だ"],
  guards: ["というわけだ", "ってわけだ"],
  ex: [
    ["十年も現地に住んでいたのか。それで発音が自然なわけだ。", "You lived there for ten years? No wonder your pronunciation is so natural.", "自然なわけだ"],
    ["つまり、電車が止まっている間は歩いて行くしかないわけだね。", "So that means while the trains are stopped, we've got no choice but to walk.", "しかないわけだ"],
  ],
});

g({
  id: "g_wake_niwa_ikanai",
  pattern: "〜わけにはいかない",
  reading: "わけにはいかない",
  meaning: "cannot very well ~ (social, moral, or emotional constraint)",
  intuition:
    "You *physically* could do it, yet your heart, pride, or responsibility simply won't let you: 'Everyone's counting on me, so I can't just give up now!' (ここで諦めるわけにはいかない). It's one of the most stirring expressions of personal resolve in Japanese storytelling.",
  structure: "Verb (Dictionary Form) + わけにはいかない",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_nai_wake_niwa_ikanai", "g_zaru_wo_enai", "g_te_wa_irarenai"],
  patterns: ["わけにはいかない", "わけにはいきません", "わけにもいかない", "訳にはいかない"],
  guards: ["ないわけにはいかない"],
  ex: [
    ["ここまで支えてくれたみんなを裏切るわけにはいかない。", "I can't very well betray everyone who has supported me this far.", "裏切るわけにはいかない"],
    ["明日は大事な発表があるから、今夜は夜更かしするわけにはいかない。", "I have a big presentation tomorrow, so I really can't stay up late tonight.", "するわけにはいかない"],
  ],
});

g({
  id: "g_ni_chigainai",
  pattern: "〜に違いない",
  reading: "にちがいない",
  meaning: "must surely be ~; no doubt about it",
  intuition:
    "Literally 'there is no mistake/difference in it,' に違いない voices rock-solid personal conviction built on intuition or strong clues: 'That silhouette over there *must* be him!' It feels sharper and more dramatic than はずだ, like a detective snapping their fingers.",
  structure: "Plain Clause (no だ) / Noun + に違いない / にちがいない",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_kimatte_iru", "g_hazu_da", "g_ni_soui_nai"],
  patterns: ["に違いない", "にちがいない", "に違いありません", "に違いないよ"],
  guards: [],
  ex: [
    ["あの時の足音は、絶対に彼のものに違いない。", "Those footsteps back then must without a doubt have been his.", "に違いない"],
    ["これだけ練習したんだ、明日はきっといい結果が出るに違いない。", "Having practiced this much, tomorrow is bound to bring great results.", "に違いない"],
  ],
});

g({
  id: "g_ni_kimatte_iru",
  pattern: "〜に決まっている",
  reading: "にきまっている",
  meaning: "is bound to be ~; obviously ~ (strong personal certainty)",
  intuition:
    "More fiery, casual, and gut-driven than に違いない, に決まっている literally says 'it's already decided in the universe!' Use it when something feels blindingly obvious—'Of course I'm worried about you!' (心配に決まってるだろ!) or 'Obviously ramen tastes better on a cold night!'",
  structure: "Plain Clause (no だ) / Noun + に決まっている / に決まってる",
  c: "spoken",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_ni_chigainai", "g_hazu_da", "g_wake_nai"],
  patterns: ["に決まっている", "に決まってる", "にきまっている", "にきまってる"],
  guards: [],
  ex: [
    ["そんなの、君の味方に決まってるじゃないか。", "Isn't it obvious I'm on your side?", "に決まってる"],
    ["準備もせずに挑んだら、失敗するに決まっているよ。", "If you dive in without preparing, you're bound to fail.", "に決まっている"],
  ],
});

g({
  id: "g_ni_tsuite",
  pattern: "〜について",
  reading: "について",
  meaning: "about ~; regarding ~",
  intuition:
    "The everyday, crystal-clear way to put a subject right in the center of the table so you can talk, think, read, or ask *about* it. Use についての right before a noun ('a book about stars' — 星についての本). When you need a crisper academic or official tone, it elevates cleanly into に関して.",
  structure: "Noun + について (は / も / の)",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_ni_kanshite", "g_wo_megutte", "g_ni_totte"],
  patterns: ["について", "については", "についても", "についての"],
  guards: [],
  ex: [
    ["将来のことについて、一度ゆっくり二人で話したい。", "I want the two of us to talk calmly about the future sometime.", "について"],
    ["日本の伝統建築についての本を図書館で借りてきた。", "I borrowed a book about traditional Japanese architecture from the library.", "についての"],
  ],
});

g({
  id: "g_ni_taishite",
  pattern: "〜に対して",
  reading: "にたいして",
  meaning: "toward ~ (attitude/action); in contrast to ~",
  intuition:
    "Picture two things standing face-to-face: that's 対! Aimed at a person or issue, に対して marks the target of your feelings or response ('kind *toward* everyone', 'angry *at* that remark'). Between two clauses (〜のに対して), it flips neatly into crisp comparison: '*Whereas* brother is quiet, sister is lively.'",
  structure: "Noun + に対して (の) / Clause + のに対して",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_taishite_ippou", "g_ni_totte", "g_ippou_de"],
  patterns: ["に対して", "に対する", "に対しての", "に対しては", "にたいして"],
  guards: ["のに対して"],
  ex: [
    ["彼は誰に対しても分け隔てなく接する人だ。", "He treats everyone equally without making distinctions.", "に対して"],
    ["お客様からのご意見に対して、誠実にお答えいたします。", "We will respond sincerely to feedback from our customers.", "に対して"],
  ],
});

g({
  id: "g_ni_yotte",
  pattern: "〜によって / 〜により",
  reading: "によって / により",
  meaning: "by means of ~; due to ~; depending on ~; created by ~",
  intuition:
    "One of Japanese's hardest-working bridges, always tracing an outcome back to its source or variable! It names the cause ('delayed *due to* snow'), the method ('learned *through* practice'), the creator ('a symphony composed *by*...'), or variation ('tastes differ *depending on* the person' — 人によって違う).",
  structure: "Noun + によって / による / により / によっては",
  c: "causation",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_yoru_to", "g_wo_tsujite", "g_ni_oujite"],
  patterns: ["によって", "による", "により", "によっては"],
  guards: ["よりによって"],
  ex: [
    ["同じ言葉でも、受け取り方は人によってまったく違う。", "Even with the exact same words, how people take them varies completely by person.", "によって"],
    ["長年の努力によって、ついにその技術が完成した。", "Through years of effort, that technology was finally perfected.", "によって"],
  ],
});

g({
  id: "g_ni_yoru_to",
  pattern: "〜によると / 〜によれば",
  reading: "によると / によれば",
  meaning: "according to [source]...",
  intuition:
    "Whenever you cite a weather report, a friend, a newspaper, or an old legend, によると (or the slightly crisper によれば) opens the quote smoothly and almost always teams up with a hearsay ending like そうだ, らしい, or とのことだ at the end of the sentence.",
  structure: "Source Noun + によると / によれば ... そうだ・らしい",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_sou_da_hearsay", "g_rashii", "g_ni_yotte"],
  patterns: ["によると", "によれば", "に依ると"],
  guards: [],
  ex: [
    ["今朝のニュースによると、桜の開花は例年より早いらしい。", "According to this morning's news, the cherry blossoms will bloom earlier than usual.", "によると"],
    ["地元の古老の話によれば、この森には不思議な言い伝えがあるという。", "According to the local elders, there is a mysterious legend about this forest.", "によれば"],
  ],
});

g({
  id: "g_ni_totte",
  pattern: "〜にとって",
  reading: "にとって",
  meaning: "for ~; from the standpoint of [person/group]",
  intuition:
    "にとって steps directly into someone's shoes to evaluate how much something matters to *them*—'For me, music is a lifeline' (私にとって音楽は生きがいだ) or 'For a beginner, that mountain is tough.' Because it frames personal value or judgment, it pairs naturally with adjectives like 大切, 難しい, or 懐かしい.",
  structure: "Person / Group Noun + にとって (は / も / の)",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_to_shite_wa", "g_ni_taishite", "g_ni_tsuite"],
  patterns: ["にとって", "にとっては", "にとっても", "にとっての"],
  guards: [],
  ex: [
    ["あの小さな公園は、私にとってかけがえのない思い出の場所だ。", "That little park is an irreplaceable place of memories for me.", "にとって"],
    ["子どもにとって、安心して失敗できる環境が一番大切だ。", "For children, an environment where they can safely make mistakes matters most.", "にとって"],
  ],
});

g({
  id: "g_ni_kanshite",
  pattern: "〜に関して",
  reading: "にかんして",
  meaning: "concerning ~; with respect to ~ (formal)",
  intuition:
    "The composed, crisp older sibling of について. Where について comfortably covers casual chats, に関して widens the net slightly to everything *connected to* a formal topic—ideal for announcements, essays, business emails, and serious discussions.",
  structure: "Noun + に関して / に関する / に関しまして",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_ni_tsuite", "g_wo_megutte", "g_ni_oite"],
  patterns: ["に関して", "に関する", "に関しては", "に関しまして", "に関し"],
  guards: [],
  ex: [
    ["この件に関しては、改めて会議で詳しく検討いたします。", "Regarding this matter, we will examine it carefully again in the meeting.", "に関しては"],
    ["伝統工芸に関する展示会が来週から始まるそうだ。", "I heard an exhibition concerning traditional crafts starts next week.", "に関する"],
  ],
});

g({
  id: "g_ni_kurabete",
  pattern: "〜に比べて",
  reading: "にくらべて",
  meaning: "compared to ~; in comparison with ~",
  intuition:
    "A clear, natural way to hold two things side-by-side when より alone feels too brief: 'Compared to last year, this winter is much milder' (去年に比べて、今年の冬はずっと暖かい). You can drop て in written style to say に比べ for a crisp journalistic cadence.",
  structure: "Noun + に比べて / に比べ (てみると)",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_yori_no_hou_ga", "g_ni_hikikae", "g_wari_ni"],
  patterns: ["に比べて", "に比べ", "にくらべて"],
  guards: [],
  ex: [
    ["昔に比べて、この駅前もずいぶん賑やかになったね。", "Compared to the old days, the area in front of this station has gotten really lively.", "に比べて"],
    ["姉に比べると、私は昔から少しのんびりした性格だ。", "Compared with my older sister, I've always had a slightly laid-back personality.", "に比べると"],
  ],
});

g({
  id: "g_ni_kawatte",
  pattern: "〜に代わって / 〜に代わり",
  reading: "にかわって / にかわり",
  meaning: "on behalf of ~; taking the place of ~",
  intuition:
    "Step into someone else's role or watch a new era replace the old one! Use に代わって when standing in as a representative ('Speaking *on behalf of* the president...') or when a new technology sweeps out the old ('Smartphones have replaced cameras'). For everyday swaps ('tea instead of coffee'), its cousin 代わりに feels lighter.",
  structure: "Noun + に代わって / に代わり",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_kawarini", "g_to_shite", "g_ni_oujite"],
  patterns: ["に代わって", "に代わり", "に替わって", "にかわって"],
  guards: [],
  ex: [
    ["体調を崩した部長に代わって、私が本日の司会を務めます。", "Standing in for our manager who fell ill, I will serve as today's host.", "に代わって"],
    ["手紙に代わって、今はメッセージアプリでやり取りするのが主流だ。", "Taking the place of letters, messaging apps are now the main way people stay in touch.", "に代わって"],
  ],
});

g({
  id: "g_to_shite",
  pattern: "〜として",
  reading: "として",
  meaning: "as ~; in the role or capacity of ~",
  intuition:
    "として puts a specific hat on a person or thing so we see them through that exact lens: 'As a friend, I want to be honest with you' (友達として), or 'Kyoto is famous *as* an ancient capital.' It cleanly separates *which role* someone is speaking or acting from.",
  structure: "Noun + として (は / も / の)",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_to_shite_wa", "g_ni_totte", "g_toshite_nai"],
  patterns: ["として", "としての", "としても"],
  guards: ["としては", "として〜ない"],
  ex: [
    ["先生としてではなく、一人の人間として君の話を聞きたい。", "Not as a teacher, but as one human being, I want to hear your story.", "として"],
    ["この町は美味しい湧き水の里として広く知られている。", "This town is widely known as a home of delicious spring water.", "として"],
  ],
});

g({
  id: "g_to_iu_koto",
  pattern: "〜ということだ",
  reading: "ということだ",
  meaning: "it means that ~; I heard that ~",
  intuition:
    "Wrapping a whole clause in ということだ turns it into a clean summary or reported message: 'In other words, it means we start at nine!' or 'Word is that the festival will go on rain or shine.' You'll also meet 〜ということは ('which means that...') constantly when deducing things aloud.",
  structure: "Plain Clause + ということだ / ということは",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_tte_koto", "g_to_iu", "g_to_iu_wake_da"],
  patterns: ["ということだ", "ということです", "ということは", "ということか", "ということになる"],
  guards: [],
  ex: [
    ["明かりがついているということは、もう帰ってきているんだね。", "The lights being on means they're already back home, huh.", "ということは"],
    ["発表によると、来週の試合は予定通り行われるということだ。", "According to the announcement, next week's match will be held as scheduled.", "ということだ"],
  ],
});

g({
  id: "g_to_iu_yori",
  pattern: "〜というより",
  reading: "というより",
  meaning: "rather than calling it A, it's more like B",
  intuition:
    "When Word A isn't quite wrong, yet Word B hits closer to the real truth, というより gently nudges the label: 'Rather than *scary*, I'd say it's *mysterious*!' or 'Rather than a friend, she's practically family.' It's the crispest way to sharpen a description mid-sentence.",
  structure: "A + というより (は) + B",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_tte_iu_ka", "g_mushiro", "g_yori_no_hou_ga"],
  patterns: ["というより", "と言うより", "っていうより"],
  guards: [],
  ex: [
    ["彼は厳しいというより、ただ不器用なだけなんだよ。", "Rather than being strict, he's just clumsy at expressing himself.", "というより"],
    ["今日の気温は涼しいというより、もう肌寒いくらいだ。", "Today's temperature is less 'cool' and more downright chilly.", "というより"],
  ],
});

g({
  id: "g_to_shite_mo",
  pattern: "〜としても",
  reading: "としても",
  meaning: "even assuming ~; even if A were true",
  intuition:
    "Build a hypothetical sandbox with としても: 'Even *supposing* he forgot, he still would have called by now!' Compared to everyday ても, としても feels more deliberate and analytical—granting a hypothetical premise just to show your conclusion still stands unshaken.",
  structure: "Plain Clause / Noun + としても",
  c: "conditionals",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_to_shitara", "g_te_mo", "g_ni_shite_mo"],
  patterns: ["としても", "としたって"],
  guards: [],
  ex: [
    ["たとえそれが本当だったとしても、俺の気持ちは変わらない。", "Even supposing that were true, my feelings wouldn't change.", "としても"],
    ["今から急いで出たとしても、終電には間に合わないだろう。", "Even if we rushed out right now, we probably wouldn't make the last train.", "としても"],
  ],
});

g({
  id: "g_to_shitara",
  pattern: "〜としたら / 〜とすれば",
  reading: "としたら / とすれば",
  meaning: "supposing that ~; if we assume ~",
  intuition:
    "Invites the listener into a vivid 'what if' thought experiment! Use としたら for playful or big-picture hypotheticals ('Supposing you could travel anywhere in time...'), and とすれば when deducing logically from a premise ('If that witness is telling the truth, then...').",
  structure: "Plain Clause + としたら / とすれば / とすると",
  c: "conditionals",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_to_shite_mo", "g_tara_cond", "g_mono_nara"],
  patterns: ["としたら", "とすれば", "とすると"],
  guards: [],
  ex: [
    ["もし一つだけ願いが叶うとしたら、君は何を願う？", "Supposing just one wish could come true, what would you wish for?", "としたら"],
    ["彼の証言が正しいとすれば、犯人はまだ建物の中にいることになる。", "Assuming his testimony is right, that means the culprit is still inside the building.", "とすれば"],
  ],
});

g({
  id: "g_to_omottara",
  pattern: "〜と思ったら / 〜と思うと",
  reading: "とおもったら / とおもうと",
  meaning: "no sooner had A happened than suddenly B!",
  intuition:
    "Captures life's hilarious or startling whiplash! 'Just when I thought the rain had stopped, it started hailing!' Notice you can't use it for your *own* deliberate actions—it's always watching the world or someone else pull a sudden plot twist right before your eyes.",
  structure: "Verb-た + と思ったら / と思うと",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_ta_totan", "g_ka_to_omou_to", "g_ga_hayai_ka"],
  patterns: ["と思ったら", "と思うと", "かと思ったら", "かと思うと"],
  guards: [],
  ex: [
    ["さっきまで泣いていたと思ったら、もうけろっとして笑っている。", "Just when I thought she was crying a second ago, she's already bright and laughing.", "と思ったら"],
    ["空が急に暗くなったと思うと、大粒の雨が降り出した。", "No sooner had the sky suddenly darkened than huge raindrops began falling.", "と思うと"],
  ],
});

g({
  id: "g_ta_totan",
  pattern: "〜た途端",
  reading: "たとたん",
  meaning: "the very instant A happened, surprise B!",
  intuition:
    "Snap your fingers—that's 途端! The exact split-second one sudden action happens, an unexpected, uncontrollable event erupts right on its heels: 'The *instant* I stepped out the door, a gust flipped my umbrella inside out!' Never pair it with your own planned choice—only surprises that catch you off guard.",
  structure: "Verb-た + 途端 (に)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_to_omottara", "g_ya_ina_ya", "g_ga_hayai_ka"],
  patterns: ["た途端", "だ途端", "たとたん", "だとたん"],
  guards: [],
  ex: [
    ["緊張が解けた途端、どっと疲れが押し寄せてきた。", "The very instant the tension melted away, exhaustion came crashing in.", "解けた途端"],
    ["席を立った途端に、ポケットから切符がひらりと落ちた。", "The moment I stood up from my seat, my ticket fluttered out of my pocket.", "立った途端に"],
  ],
});

g({
  id: "g_uchi_ni",
  pattern: "〜うちに",
  reading: "うちに",
  meaning: "while A still holds (before it's too late); in the course of ~",
  intuition:
    "うちに has two gorgeous shades of time. First, seizing a fleeting window before conditions change: 'Eat it *while* it's hot!' (温かいうちに) or 'Get home *before* it gets dark!' (暗くならないうちに). Second, quiet unnoticed transformation while immersed in something: 'Before I knew it, I'd fallen asleep while reading!'",
  structure: "Verb-ている・ない / い-adj / な-adjな / Nounの + うちに",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_aida", "g_mae_ni", "g_ka_nai_ka_no_uchi_ni"],
  patterns: ["うちに", "内に", "ないうちに", "ているうちに"],
  guards: ["そのうち", "家の", "か〜ないかのうちに"],
  ex: [
    ["スープが冷めないうちに、早く召し上がってください。", "Please enjoy the soup quickly before it gets cold.", "冷めないうちに"],
    ["何度も練習しているうちに、不思議と体が勝手に動くようになった。", "While practicing over and over, strangely my body began moving on its own.", "しているうちに"],
  ],
});

g({
  id: "g_saichuu_ni",
  pattern: "〜最中に",
  reading: "さいちゅうに",
  meaning: "right smack in the middle of ~ (often interrupted!)",
  intuition:
    "Zoom into the absolute peak of an unfolding scene—right in the middle of taking a bath, giving an exam, or watching the climax of a movie—and *bam*, an interruption hits! Compared to everyday 間に, 最中に puts dramatic emphasis on the awkward or intense timing.",
  structure: "Verb-ている / Nounの + 最中に / 最中だ",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_aida", "g_tokoro_da", "g_uchi_ni"],
  patterns: ["最中に", "最中だ", "最中で", "さいちゅう"],
  guards: [],
  ex: [
    ["大事な話をしている最中に、突然停電になってしまった。", "Right in the middle of an important conversation, the power suddenly went out.", "最中に"],
    ["ちょうど夕飯の支度をしている最中だから、少し待っててね。", "I'm right smack in the middle of making dinner, so wait just a bit.", "最中だ"],
  ],
});

g({
  id: "g_tabi_ni",
  pattern: "〜たびに",
  reading: "たびに",
  meaning: "every single time A happens, B follows",
  intuition:
    "たびに captures life's reliable emotional echoes and recurring rhythms: 'Every time I hear this song, I remember that summer,' or 'Every time we meet, he's grown a little taller.' Never use it for rigid mechanical daily routines like brushing your teeth—save it for moments that stir a pattern or feeling.",
  structure: "Verb (Dictionary Form) / Nounの + たびに",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_to_cond", "g_ni_tsuke", "g_toki"],
  patterns: ["たびに", "度に"],
  guards: ["このたび", "この度", "たびたび"],
  ex: [
    ["この曲を聴くたびに、あの夏の放課後を思い出す。", "Every time I hear this song, I remember those summer afternoons after school.", "聴くたびに"],
    ["会うたびに日本語が上手になっているね。", "Every single time we meet, your Japanese has gotten better!", "会うたびに"],
  ],
});

g({
  id: "g_shidai",
  pattern: "〜次第 (As Soon As)",
  reading: "しだい",
  meaning: "as soon as ~ (formal prompt action)",
  intuition:
    "Snapped straight onto a verb's ます-stem (分かり次第, 到着し次第), 次第 promises crisp, immediate follow-through—the staple of polite business replies, train announcements, and dependable allies ('As soon as I know anything, I'll contact you right away!'). It always looks forward to a planned next step.",
  structure: "Verb (ます-stem) + 次第",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_shidai_de", "g_shidai_ni", "g_te_kara"],
  patterns: ["分かり次第", "わかり次第", "着き次第", "到着し次第", "終わり次第", "準備ができ次第", "決まり次第", "確認し次第"],
  guards: ["次第に", "次第で", "次第だ"],
  ex: [
    ["詳しい状況が分かり次第、すぐにご連絡いたします。", "As soon as the detailed situation becomes clear, I will contact you immediately.", "分かり次第"],
    ["準備が整い次第、順番にご案内しますね。", "As soon as preparations are ready, we will guide you in order.", "整い次第"],
  ],
});

g({
  id: "g_sae_ba",
  pattern: "〜さえ〜ば",
  reading: "さえ〜ば",
  meaning: "if only A holds, that alone is enough!",
  intuition:
    "Boiling an entire situation down to *one* decisive key! 'As long as *you're* safe, nothing else matters' (君が無事でありさえすれば) or 'If only we had a little more time...' さえ spotlights that single indispensable condition, and ば (or たら) releases the relief once it's met.",
  structure: "Noun・Verb stem + さえ + Conditional (〜ば / 〜たら)",
  c: "conditionals",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_de_sae", "g_ba_cond", "g_kagiri"],
  patterns: ["さえあれば", "さえすれば", "さえいれば", "さえできれば", "さえ見れば", "さえなければ", "さえよければ"],
  regex: "さえ[^。！？]{1,8}(?:ば|たら)",
  guards: [],
  ex: [
    ["君が笑っていてくれさえすれば、他に何もいらないよ。", "As long as you keep smiling, I don't need anything else.", "くれさえすれば"],
    ["この地図さえあれば、迷わずに頂上までたどり着ける。", "If only we have this map, we can reach the summit without getting lost.", "さえあれば"],
  ],
});

g({
  id: "g_de_sae",
  pattern: "〜でさえ / 〜さえ",
  reading: "でさえ / さえ",
  meaning: "even [an extreme example]!",
  intuition:
    "When plain も ('even') isn't dramatic enough, さえ (and でさえ) raises the stakes by pointing at the most unexpected extreme—'Even *a child* knows that!' or 'Even *the captain* couldn't hold back tears.' If even *this* extreme case is true, the rest goes without saying!",
  structure: "Noun (+ Particle) + (で)さえ",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_sura", "g_sae_mo", "g_sae_ba"],
  patterns: ["でさえ", "さえ知ら", "さえでき", "さえ言え", "さえも"],
  guards: ["さえあれば", "さえすれば", "さえいれば"],
  ex: [
    ["あんなに冷静な先輩でさえ、今日は少し緊張しているみたいだ。", "Even our usually calm senior seems a little nervous today.", "でさえ"],
    ["忙しすぎて、ゆっくり昼ごはんを食べる時間さえない。", "I'm so busy I don't even have time to eat lunch calmly.", "時間さえ"],
  ],
});

g({
  id: "g_koso",
  pattern: "〜こそ",
  reading: "こそ",
  meaning: "precisely this!; *this* above all else!",
  intuition:
    "こそ shines a warm, emphatic spotlight right onto one word: 'No, *I'm* the one who should be thanking you!' (こちらこそありがとう!), or '*This* year for sure!' (今年こそ!). It pushes all competing candidates aside and points proudly at the true centerpiece.",
  structure: "Noun / Particle / Phrase + こそ",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_te_koso", "g_kara_koso", "g_dake_wa"],
  patterns: ["こそ", "こちらこそ", "今年こそ", "今度こそ", "今こそ", "それこそ"],
  guards: ["てこそ", "からこそ"],
  ex: [
    ["いいえ、こちらこそいつも助けてもらって感謝しています。", "No, I'm the one who's grateful for always being helped by you!", "こちらこそ"],
    ["今度こそ、悔いの残らない試合をしよう。", "This time for sure, let's play a match with zero regrets.", "今度こそ"],
  ],
});

g({
  id: "g_te_koso",
  pattern: "〜てこそ",
  reading: "てこそ",
  meaning: "only after doing A does B truly come alive",
  intuition:
    "Fuse the て-form with emphatic こそ to express a deeply earned truth: 'Only after actually living in a place do you truly understand its charm,' or 'Only by working up a sweat does cold water taste this sweet!' It celebrates the essential ingredient that makes B meaningful.",
  structure: "Verb-て + こそ",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_koso", "g_te_hajimete", "g_kara_koso"],
  patterns: ["てこそ", "でこそ"],
  guards: [],
  ex: [
    ["自分で苦労して作り上げてこそ、本当の達成感が味わえる。", "Only after struggling to build it yourself can you taste true fulfillment.", "作り上げてこそ"],
    ["健康であってこそ、毎日を思いきり楽しめるものだ。", "Only when you have your health can you enjoy each day to the fullest.", "あってこそ"],
  ],
});

g({
  id: "g_hodo",
  pattern: "〜ほど",
  reading: "ほど",
  meaning: "to the remarkable degree that ~; about ~",
  intuition:
    "ほど paints vivid hyperbole and emotional scale! Saying 泣きたいほど嬉しい ('so happy I want to cry') or 息が止まるほど美しい ('breathtakingly beautiful') measures a feeling by the extreme reaction it triggers. Compared to くらい, ほど feels slightly more dramatic and expressive.",
  structure: "Plain Clause / Noun + ほど",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_ba_hodo", "g_kurai_gurai", "g_hodo_nai"],
  patterns: ["ほど", "程"],
  guards: ["ば〜ほど", "ほどじゃない", "ほどではない", "ほどのことではない", "なるほど", "先ほど", "さきほど", "それほど"],
  ex: [
    ["言葉が出ないほど、目の前の星空は美しかった。", "The starry sky before my eyes was so beautiful that words failed me.", "出ないほど"],
    ["倒れそうになるほど走って、なんとか終電に飛び乗った。", "Running to the point of nearly collapsing, I somehow hopped onto the last train.", "なるほど"],
  ],
});

g({
  id: "g_ba_hodo",
  pattern: "〜ば〜ほど",
  reading: "ば〜ほど",
  meaning: "the more A, the more B",
  intuition:
    "Pair a conditional ば with the *same* verb or adjective repeated right before ほど, and watch the intensity climb in lockstep: 'The more you read it, the deeper it gets' (読めば読むほど面白い) or 'The harder it is, the more fired up I feel!' Clean, rhythmic, and unforgettable.",
  structure: "Verb-ば + Verb(dict) + ほど / い-adj-ければ + い-adj + ほど",
  c: "conditionals",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_hodo", "g_ni_tsurete", "g_ba_cond"],
  patterns: ["ば〜ほど", "れば見るほど", "けば聞くほど", "めば読むほど", "えれば考えるほど", "ければ多いほど", "ければ早いほど"],
  regex: "[\\p{Script=Han}\\p{Script=Hiragana}]+(?:えば|けば|げば|せば|てば|ねば|べば|めば|れば|ければ)[^。！？]{1,8}ほど",
  guards: [],
  ex: [
    ["この小説は読めば読むほど、新しい発見がある。", "The more you read this novel, the more new discoveries you find.", "読めば読むほど"],
    ["準備は早ければ早いほど、当日に余裕が持てるよ。", "The earlier you prepare, the more breathing room you'll have on the day.", "早ければ早いほど"],
  ],
});

g({
  id: "g_wari_ni",
  pattern: "〜わりに",
  reading: "わりに",
  meaning: "considering A, surprisingly B",
  intuition:
    "わり means 'ratio / proportion,' so わりに weighs B against what A would normally lead you to expect: 'Considering how cheap it is, this sushi tastes amazing!' (安いわりに美味しい) or 'For someone who never studies, he sure scores high!' Always carries a pleasant or amused little surprise.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + わりに (は)",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_shite_wa", "g_noni", "g_kuse_ni"],
  patterns: ["わりに", "わりには", "割に", "割には"],
  guards: ["代わりに", "かわりに", "終わりに", "代わりに"],
  ex: [
    ["駅前で便利なわりに、この店の家賃は意外と手頃らしい。", "Considering how convenient it is by the station, the rent here is surprisingly reasonable.", "わりに"],
    ["見た目がいかついわりに、実は甘いものが大好きなんだって。", "For how tough he looks, I heard he actually loves sweets.", "わりに"],
  ],
});

g({
  id: "g_ni_shite_wa",
  pattern: "〜にしては",
  reading: "にしては",
  meaning: "for a [category/level], unexpectedly ~",
  intuition:
    "Very close to わりに, yet にしては judges specifically against a *standard, role, or benchmark*—like age, experience, or season: 'For a beginner, you play remarkably well!' (初心者にしては上手い) or 'For mid-August, it's unusually cool today.' Always grounded in a real fact.",
  structure: "Noun / Plain Verb + にしては",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_wari_ni", "g_ni_shite_mo", "g_ni_shite"],
  patterns: ["にしては"],
  guards: [],
  ex: [
    ["初めて作ったにしては、驚くほどきれいに焼けたね。", "For your very first time making it, it baked astonishingly well!", "にしては"],
    ["十一月にしては、今日は上着がいらないくらい暖かい。", "For November, it's warm enough today that you don't even need a jacket.", "にしては"],
  ],
});

g({
  id: "g_kuse_shite",
  pattern: "〜くせして",
  reading: "くせして",
  meaning: "even though ~ (sharper, colloquial twin of 〜くせに)",
  intuition:
    "If くせに is pointed teasing or reproach, くせして turns the spoken cadence up one more notch—faster, punchier, and delightfully candid among rivals, siblings, or banter-heavy anime characters: 'You're blushing like crazy and still acting cool?!'",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + くせして",
  c: "spoken",
  jlpt: "Spoken",
  diff: 3,
  reg: "spoken",
  near: ["g_kuse_ni", "g_noni", "g_ttara"],
  patterns: ["くせして", "癖して"],
  guards: [],
  ex: [
    ["自分だって甘いものが好きなくせして、強がるんだから。", "Even though you love sweets yourself, you still act all tough about it.", "好きなくせして"],
    ["まだ何も終わっていないくせして、もう勝った気でいるのか？", "Nothing's even over yet, and you're already acting like you won?", "いないくせして"],
  ],
});

g({
  id: "g_monono",
  pattern: "〜ものの",
  reading: "ものの",
  meaning: "although ~; admittedly A, yet in reality B",
  intuition:
    "ものの has a thoughtful, slightly literary sigh to it: you first acknowledge a genuine step or fact ('I *did* buy the textbook...'), and then gently pivot to the snag that followed ('...yet I still haven't opened a single page'). Calmer and less resentful than のに, richer than plain けど.",
  structure: "Plain Verb・い-adj / な-adjな / Nounである + ものの",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_noni", "g_to_wa_ie", "g_nagara_mo"],
  patterns: ["ものの", "とはいうものの"],
  guards: ["ものの中", "ものの見方", "もののけ", "子どもの", "本物の", "偽物の", "食べ物の", "飲み物の", "買い物の", "着物の", "荷物の", "建物の", "動物の", "植物の"],
  ex: [
    ["勇気を出して応募してみたものの、やはり結果が出るまでは落ち着かない。", "Although I worked up the courage to apply, I still can't settle down until the results come out.", "みたものの"],
    ["春になったものの、朝晩はまだコートが手放せない。", "Even though spring has arrived, I still can't part with my coat in the mornings and evenings.", "なったものの"],
  ],
});

g({
  id: "g_nagara_mo",
  pattern: "〜ながらも",
  reading: "ながらも",
  meaning: "even while being/doing A, still B",
  intuition:
    "Add も ('even') to ながら and simultaneous action turns into graceful contrast! 'Even though this café is tiny, its coffee is unforgettable' (狭いながらも), or 'Even while knowing it's impossible, I still want to believe.' It sounds poised, heartfelt, and slightly reflective.",
  structure: "Verb (ます-stem) / い-adj / な-adj・Noun + ながらも",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_nagara", "g_tsutsu_mo", "g_monono"],
  patterns: ["ながらも"],
  guards: [],
  ex: [
    ["小さな町ながらも、人々の温かさだけはどこにも負けない。", "Even though it's a small town, the warmth of its people is second to none.", "ながらも"],
    ["無理だとわかっていながらも、どうしても諦めきれなかった。", "Even while knowing it was impossible, I just couldn't bring myself to give up.", "いながらも"],
  ],
});

g({
  id: "g_tsutsu_mo",
  pattern: "〜つつも",
  reading: "つつも",
  meaning: "even while knowingly doing/feeling A, still B",
  intuition:
    "Closely akin to ながらも, つつも attaches strictly to verbs and excels at inner human conflict—when your head knows one thing and your heart pulls the other way: 'Even while thinking I ought to go to bed, I kept reading the next chapter' (寝なければと思いつつも).",
  structure: "Verb (ます-stem) + つつも",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_nagara_mo", "g_tsutsu", "g_tsutsu_aru"],
  patterns: ["つつも"],
  guards: [],
  ex: [
    ["体に悪いと知りつつも、つい深夜のラーメンに手が伸びてしまう。", "Even while knowing it's bad for me, I can't help reaching for midnight ramen.", "知りつつも"],
    ["不安を感じつつも、彼は凛とした表情で舞台へ上がった。", "Even while feeling anxious inside, he stepped onto the stage with a composed expression.", "感じつつも"],
  ],
});

g({
  id: "g_tsutsu_aru",
  pattern: "〜つつある",
  reading: "つつある",
  meaning: "steadily in the process of changing",
  intuition:
    "Paint slow, unmistakable transformation unfolding before your eyes! Where ている can describe any static state, つつある specifically traces *momentum in progress*: a town quietly recovering (回復しつつある), an era drawing to a close (終わりつつある), or old memories beginning to fade.",
  structure: "Verb (ます-stem) + つつある",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_te_iku", "g_tsutsu", "g_shidai_ni"],
  patterns: ["つつある", "つつあります", "つつあった", "つつあり"],
  guards: [],
  ex: [
    ["長い冬がようやく終わり、少しずつ春の気配が近づきつつある。", "The long winter is finally ending, and signs of spring are steadily drawing near.", "近づきつつある"],
    ["かつて賑わった商店街も、今では静かに姿を変えつつある。", "The once-bustling shopping street is now quietly transforming.", "変えつつある"],
  ],
});

g({
  id: "g_to_wa_ie",
  pattern: "〜とはいえ",
  reading: "とはいえ",
  meaning: "even though one says A, still B",
  intuition:
    "Literally 'even though one may say A,' とはいえ grants an undeniable fact on the surface, then steps right beneath it to reveal the real catch: 'Even though it's already May, mountain nights still freeze you to the bone!' Crisp, natural in essays, commentary, and articulate conversation.",
  structure: "Plain Clause (no だ needed for Noun) + とはいえ",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_monono", "g_ni_mo_kakawarazu", "g_to_ie_domo"],
  patterns: ["とはいえ", "とは言え", "とはいうものの"],
  guards: [],
  ex: [
    ["連休とはいえ、どこへ行っても人混みでかえって疲れてしまう。", "Even though it's a holiday week, everywhere you go is so crowded you end up more tired.", "とはいえ"],
    ["経験が浅いとはいえ、彼の発想力には目を見張るものがある。", "Even granting his limited experience, his creative instincts are truly eye-opening.", "とはいえ"],
  ],
});

g({
  id: "g_ippou_de",
  pattern: "〜一方で",
  reading: "いっぽうで",
  meaning: "on the one hand A, while on the other hand B",
  intuition:
    "Hold two sides of a single coin up to the light! 一方で cleanly balances two coexisting traits or contrasting realities: 'City life is wonderfully convenient; *on the other hand*, it can feel lonely at times.' Also works smoothly for someone juggling two roles at once.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + 一方(で)",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_ippou_da", "g_hanmen", "g_taishite_ippou"],
  patterns: ["一方で", "一方では", "一方、"],
  guards: ["一方だ", "一方です"],
  ex: [
    ["便利な技術が広がる一方で、人との直接の繋がりが薄れている気もする。", "While convenient technology spreads, on the other hand direct human connection feels thinner.", "一方で"],
    ["彼女は会社員として働く一方で、週末は児童書を描いている。", "While working as an office employee, on the other side she illustrates children's books on weekends.", "一方で"],
  ],
});

g({
  id: "g_ippou_da",
  pattern: "〜一方だ",
  reading: "いっぽうだ",
  meaning: "keep heading further and further in one direction",
  intuition:
    "Picture a one-way street with no U-turn! Attached to a change verb (増える, 減る, 悪化する, 広がる), 一方だ notes that a trend keeps accelerating steadily in a single direction—'Prices just keep climbing,' or 'My excitement only keeps growing!'",
  structure: "Change Verb (Dictionary Form) + 一方だ",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ippou_de", "g_tsutsu_aru", "g_shidai_ni"],
  patterns: ["一方だ", "一方です", "一方だった"],
  guards: [],
  ex: [
    ["謎を解くほどに、疑問はかえって増える一方だ。", "The more mysteries we solve, the more our questions just keep multiplying.", "増える一方だ"],
    ["少子化の影響で、この村の人口は減る一方らしい。", "Due to the declining birthrate, this village's population apparently only keeps shrinking.", "減る一方"],
  ],
});

g({
  id: "g_bakari_ka",
  pattern: "〜ばかりか",
  reading: "ばかりか",
  meaning: "not only A, but even astonishingly B!",
  intuition:
    "Turn up the surprise dial past everyday だけでなく! ばかりか says 'not merely A—it goes all the way to B!' Pair it with さえ or まで in the second half for maximum punch: 'He didn't just forget my birthday—he forgot his *own*!'",
  structure: "Plain Verb・い-adj / な-adjな / Noun + ばかりか",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_dokoro_ka", "g_dake_de_naku", "g_nomi_narazu"],
  patterns: ["ばかりか"],
  guards: [],
  ex: [
    ["彼は英語ばかりか、フランス語や中国語まで流暢に操る。", "Not only English—he speaks French and Chinese fluently too!", "ばかりか"],
    ["謝るばかりか、逆にこちらのせいにしてきたのには呆れた。", "Far from apologizing—not only did he not apologize, he blamed us instead!", "ばかりか"],
  ],
});

g({
  id: "g_dokoro_ka",
  pattern: "〜どころか",
  reading: "どころか",
  meaning: "far from A — in fact the exact opposite / way beyond!",
  intuition:
    "どころか laughs at how wildly off the mark A is! Either reality fell *way short* ('Far from saving money, I'm completely broke!' — 貯金どころか借金だらけ), or blasted *way past* ('Far from a drizzle, it's a full typhoon!'). Pure emphatic contrast.",
  structure: "Noun / Plain Verb・Adj + どころか",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_dokoro_dewa_nai", "g_bakari_ka", "g_wa_oroka"],
  patterns: ["どころか"],
  guards: [],
  ex: [
    ["熱が下がるどころか、夕方になってますます上がってしまった。", "Far from going down, my fever climbed even higher by evening.", "どころか"],
    ["休むどころか、今週は毎日終電まで仕事が詰まっている。", "Forget resting—this week I'm packed with work until the last train every night.", "どころか"],
  ],
});

g({
  id: "g_dokoro_dewa_nai",
  pattern: "〜どころではない",
  reading: "どころではない",
  meaning: "now is no time for ~!; completely out of the question",
  intuition:
    "When a crisis or overload wipes a cozy plan off the map, どころではない (spoken: どころじゃない) throws its hands up: 'With exams tomorrow, this is *no time* to be playing games!' or 'My tooth aches so badly I can't even think about dinner!'",
  structure: "Noun / Verb (Dictionary Form) + どころではない / どころじゃない",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_dokoro_ka", "g_te_iru_baai_ja_nai", "g_dokoro_no_sawagi"],
  patterns: ["どころではない", "どころじゃない", "どころではありません", "どころじゃなかった"],
  guards: [],
  ex: [
    ["今はのんびりお茶を飲んでいるどころじゃない、急いで出発しよう！", "Now is no time to leisurely sip tea—let's head out fast!", "どころじゃない"],
    ["あまりの寒さに、景色を楽しむどころではなかった。", "It was so bitterly cold that enjoying the scenery was completely out of the question.", "どころではなかった"],
  ],
});

g({
  id: "g_dake_de_naku",
  pattern: "〜だけでなく",
  reading: "だけでなく",
  meaning: "not only A, but also B",
  intuition:
    "Clean, versatile, and completely natural in both speech and writing! だけでなく puts A on the table and then warmly adds B (usually marked with も) right beside it: 'She's not only brilliant, she's also wonderfully kind.'",
  structure: "Plain Verb・い-adj / な-adjな / Noun + だけでなく (〜も)",
  c: "foundations",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_dake", "g_bakari_ka", "g_nomi_narazu"],
  patterns: ["だけでなく", "だけではなく", "だけじゃなく", "だけじゃなくて"],
  guards: [],
  ex: [
    ["この店は料理が美味しいだけでなく、店員さんの笑顔も素敵だ。", "At this shop, not only is the food delicious, the staff's smiles are lovely too.", "だけでなく"],
    ["言葉だけじゃなく、行動で気持ちを示したかったんだ。", "Not just with words—I wanted to show how I felt through my actions too.", "だけじゃなく"],
  ],
});

g({
  id: "g_ue_ni",
  pattern: "〜上に",
  reading: "うえに",
  meaning: "on top of A, furthermore B",
  intuition:
    "Stack two matching things right on top of each other—either double delight ('Spacious, *and on top of that*, right by the station!') or double misery ('I forgot my umbrella, *and on top of that*, missed the bus!'). Always keeps both halves pointing in the same emotional direction.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + 上に",
  c: "causation",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_ue_de", "g_shi", "g_ni_kuwaete"],
  patterns: ["上に、", "うえに", "上にも"],
  guards: ["机の上に", "頭の上に", "屋根の上に", "テーブルの上に", "その上に", "手の上に"],
  ex: [
    ["あのホテルは景色が最高な上に、温泉までついているんだって。", "On top of having an incredible view, that hotel even has a hot spring!", "最高な上に"],
    ["道に迷った上に、スマホの充電まで切れてしまった。", "On top of getting lost, my phone battery even died.", "迷った上に"],
  ],
});

g({
  id: "g_ue_de",
  pattern: "〜上で",
  reading: "うえで",
  meaning: "after carefully doing A, then B; when it comes to ~",
  intuition:
    "Watch the verb tense right before 上で! With a *past* verb (よく考えた上で), it means taking a thorough prerequisite step before acting ('Only after careful thought, I decided to...'). With a *non-past* verb or noun (生活する上で), it means 'in the course of / when it comes to [living/studying].'",
  structure: "Verb-た + 上で (after) / Verb-dict・Nounの + 上で (in terms of)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_ue_ni", "g_ue_wa", "g_ato_de"],
  patterns: ["上で", "うえで", "上での", "上でも"],
  guards: [],
  ex: [
    ["家族とじっくり話し合った上で、留学を決意しました。", "After talking it over thoroughly with my family, I made up my mind to study abroad.", "話し合った上で"],
    ["外国語を学ぶ上で、毎日少しでも声に出すことが大切だ。", "When it comes to learning a foreign language, speaking aloud even a little every day matters.", "学ぶ上で"],
  ],
});

g({
  id: "g_koto_kara",
  pattern: "〜ことから",
  reading: "ことから",
  meaning: "from the fact/clue that ~; that's how it got named ~",
  intuition:
    "Trace a name, judgment, or discovery smoothly back to the visible clue that sparked it! 'From the fact that cherry trees line both banks, it's called Sakura Street,' or 'Judging from how worn the notebook is, he must have read it a hundred times.'",
  structure: "Plain Verb・い-adj / な-adjな / Nounである + ことから",
  c: "causation",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_kara_suru_to", "g_kara_shite", "g_wo_kikkake_ni"],
  patterns: ["ことから"],
  guards: [],
  ex: [
    ["形が星に似ていることから、この花はスターフラワーと呼ばれている。", "Because its shape resembles a star, this flower is called a starflower.", "似ていることから"],
    ["玄関に小さな靴が並んでいることから、子どもがいる家庭だとわかった。", "From the tiny shoes lined up in the entryway, I could tell it was a home with kids.", "並んでいることから"],
  ],
});

g({
  id: "g_koto_ni",
  pattern: "〜ことに (Emotional Framing)",
  reading: "ことに",
  meaning: "happily / sadly / surprisingly enough, ...",
  intuition:
    "Set the emotional tone right at the very opening of a sentence! Stick an emotion word before ことに—嬉しいことに ('happily'), 残念なことに ('regrettably'), 驚いたことに ('astonishingly')—and your listener immediately knows how your heart feels about the news coming next.",
  structure: "Emotion Adj / Verb-た + ことに",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_koto_kara", "g_koto_da_exclamation", "g_te_naranai"],
  patterns: ["嬉しいことに", "うれしいことに", "残念なことに", "驚いたことに", "不思議なことに", "幸いなことに", "悲しいことに", "困ったことに"],
  guards: [],
  ex: [
    ["嬉しいことに、ずっと探していた絶版の本が古本屋で見つかった。", "Happily enough, I found the out-of-print book I'd been hunting for at a secondhand shop.", "嬉しいことに"],
    ["不思議なことに、あの場所に立つといつも心がすっと軽くなる。", "Strangely enough, whenever I stand in that spot my heart always feels light.", "不思議なことに"],
  ],
});

// ============================================================================
// CHAPTER 4B: JLPT N3/N2 WORKHORSES — TRYING, COVERAGE, COMPULSION & LIMITS (~50 entries)
// ============================================================================

g({
  id: "g_koto_wa_koto_da",
  pattern: "〜ことは〜が",
  reading: "ことは〜が",
  meaning: "it is true that A, yet (with a big caveat) B",
  intuition:
    "Repeat the same verb or adjective twice across ことは〜が ('I *did* read it, sure, *but* I barely understood half of it' — 読んだことは読んだが). It's the classic Japanese way to concede a technical yes before softly landing the honest 'however...'",
  structure: "Verb/Adj + ことは + Same Verb/Adj + が / けど",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_monono", "g_ga_kedo", "g_wake_ja_nai"],
  patterns: ["ことはあるが", "ことはあるけど", "ことはできるが", "ことは知っているが", "ことは好きだが", "ことは読んだが"],
  regex: "([\\p{Script=Han}\\p{Script=Hiragana}]{2,5})ことは\\1(?:が|けど|けれど)",
  guards: [],
  ex: [
    ["美味しいことは美味しいけど、毎日食べるにはちょっと重たいね。", "Sure, it's tasty, yet it's a little heavy to eat every day.", "美味しいことは美味しいけど"],
    ["約束は覚えていることは覚えているが、場所がはっきりしない。", "I do remember the plan, technically, though I'm hazy on the spot.", "覚えていることは覚えているが"],
  ],
});

g({
  id: "g_koto_naku",
  pattern: "〜ことなく",
  reading: "ことなく",
  meaning: "without ever doing A (composed / written)",
  intuition:
    "The poised, literary sibling of 〜ないで and 〜ずに! Saying 休むことなく走り続けた ('kept running without pausing once') or 迷うことなく選んだ ('chose without a shred of hesitation') paints smooth, unbroken resolve across stories, narration, and formal writing.",
  structure: "Verb (Dictionary Form) + ことなく",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_naide_zuni", "g_koto_nashi_ni", "g_tsuzukeru"],
  patterns: ["ことなく", "事なく"],
  guards: [],
  ex: [
    ["彼は一度も振り返ることなく、霧の中へ消えていった。", "Without looking back even once, he vanished into the mist.", "振り返ることなく"],
    ["十年もの間、彼女は一日も欠かすことなく日記をつけ続けた。", "For ten whole years, she kept writing her diary without missing a single day.", "欠かすことなく"],
  ],
});

g({
  id: "g_koto_da_advice",
  pattern: "〜ことだ (Core Advice)",
  reading: "ことだ",
  meaning: "the key thing is to ~; you really ought to ~",
  intuition:
    "When distilling hard-earned wisdom down to one clear takeaway, ending with ことだ ('What matters most is to...') lands like a mentor resting a steady hand on your shoulder: 'If you want to get better, the secret is simply to keep listening every day' (毎日聴き続けることだ).",
  structure: "Verb (Dictionary Form / ない) + ことだ",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_beki_da", "g_hou_ga_ii", "g_mon_da"],
  patterns: ["ことだ。", "ことです。", "ことだよ", "ことだね"],
  guards: ["ということだ", "ものことだ"],
  ex: [
    ["早く治したいなら、何よりゆっくり体を休めることだよ。", "If you want to recover quickly, the best thing above all is to rest your body.", "休めることだ"],
    ["失敗を恐れずに、まずは一歩踏み出してみることだ。", "The key is not to fear failure and to take that first step.", "みることだ"],
  ],
});

g({
  id: "g_you_ga_nai",
  pattern: "〜ようがない",
  reading: "ようがない",
  meaning: "there is simply no way to ~",
  intuition:
    "よう here means 'way / method,' so attaching ようがない to a verb's ます-stem declares you're totally out of tools: 連絡のしようがない ('no way to reach them'), 言いようがない ('beyond words!'), 直しようがない ('beyond repair'). Calm, matter-of-fact helplessness.",
  structure: "Verb (ます-stem) + ようがない / ようもない",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_you_mo_nai", "g_beku_mo_nai", "g_gatai"],
  patterns: ["ようがない", "ようがありません", "ようがなかった", "しようがない"],
  guards: [],
  ex: [
    ["連絡先を知らないのだから、確かめようがないよ。", "Since I don't know their contact info, there's simply no way to check.", "確かめようがない"],
    ["その美しさは、なんと表現していいか言いようがなかった。", "Its beauty left me with no way to put it into words.", "言いようがなかった"],
  ],
});

g({
  id: "g_you_to_suru",
  pattern: "〜ようとする",
  reading: "ようとする",
  meaning: "try to ~; be right on the verge of ~",
  intuition:
    "Combine the volitional form (行こう, 食べよう) with とする and you capture the active spark of *attempting* or *being about to*—often right before something interrupts you ('Just as I was about to open the door, the phone rang!'). For nature or inanimate things (日が沈もうとしている), it poetically means 'just about to.'",
  structure: "Verb (Volitional) + とする / としている / とした",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_you_to_shinai", "g_volitional", "g_te_miru"],
  patterns: ["ようとする", "ようとした", "ようとして", "おうとする", "おうとした", "おうとして", "しようとする", "しようとした", "しようとして"],
  guards: ["ようとしない", "おうとしない", "しようとしない"],
  ex: [
    ["ドアを開けようとした瞬間、中から懐かしい声が聞こえた。", "The moment I went to open the door, I heard a familiar voice from inside.", "開けようとした"],
    ["西の空に、真っ赤な太陽がちょうど沈もうとしている。", "In the western sky, the crimson sun is right on the verge of setting.", "沈もうとしている"],
  ],
});

g({
  id: "g_you_to_shinai",
  pattern: "〜ようとしない",
  reading: "ようとしない",
  meaning: "won't even try to ~; stubbornly refuses to ~",
  intuition:
    "Flip ようとする into the negative and you feel real frustration or stubborn stillness: 'He won't even *try* to listen!' (聞こうとしない) or 'The stubborn stain refuses to come out!' It notes an active lack of willingness or refusal to budge.",
  structure: "Verb (Volitional) + としない / としなかった",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_you_to_suru", "g_volitional", "g_te_mo"],
  patterns: ["ようとしない", "ようとしなかった", "おうとしない", "おうとしなかった", "しようとしない", "しようとしなかった"],
  guards: [],
  ex: [
    ["何度声をかけても、彼は自分の殻から出てこようとしなかった。", "No matter how many times I called out, he wouldn't even try to step out of his shell.", "出てこようとしなかった"],
    ["頼むから、少しは人の話を聞こうとしてくれよ。", "Please—at least try to listen to what others are saying!", "聞こうとして"],
  ],
});

g({
  id: "g_you_ni_mieru",
  pattern: "〜ように見える",
  reading: "ようにみえる",
  meaning: "appears to the eye as if ~; looks like ~",
  intuition:
    "Reporting strictly what meets the eye—sometimes genuinely, sometimes hinting reality underneath might differ: 'At first glance he *looks* cold, yet he's actually deeply thoughtful' (冷たいように見えるけど). Softer and more descriptive than plain 〜そうだ.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + ように見える",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_you_da", "g_sou_da_looks", "g_you_na_ki_ga_suru"],
  patterns: ["ように見える", "ように見えた", "ように見えて", "ように見えます"],
  guards: [],
  ex: [
    ["遠くから見ると、雪をかぶった山が白いドレスを着ているように見える。", "Seen from afar, the snow-capped mountain looks as if it's wearing a white dress.", "ように見える"],
    ["笑っているように見えて、実は少し無理をしているのかもしれない。", "She looks like she's smiling, yet maybe she's actually pushing herself a bit.", "ように見えて"],
  ],
});

g({
  id: "g_you_na_ki_ga_suru",
  pattern: "〜ような気がする",
  reading: "ようなきがする",
  meaning: "have a gut hunch / vague feeling that ~",
  intuition:
    "One of the warmest, most human phrases in Japanese! Literally 'I get a feeling as though...', ような気がする voices a gentle intuition you can't quite prove yet: 'I have a hunch we've met somewhere before,' or 'Somehow today feels like a good day.'",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + ような気がする",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_you_da", "g_you_ni_mieru", "g_to_omou"],
  patterns: ["ような気がする", "ような気がした", "ような気がして", "ような気がします"],
  guards: [],
  ex: [
    ["なんだか今夜は、すごくいいことが起こりそうな気がするんだ。", "Somehow I have a feeling something really wonderful is about to happen tonight.", "気がする"],
    ["君の声を聞くと、昔からずっと知っているような気がするよ。", "Whenever I hear your voice, I get the feeling I've known you forever.", "ような気がする"],
  ],
});

g({
  id: "g_marude_you_da",
  pattern: "まるで〜ようだ / まるで〜みたいだ",
  reading: "まるで〜ようだ / みたいだ",
  meaning: "just like ~; as though literally ~",
  intuition:
    "まるで primes the listener's imagination for a vivid metaphor or simile—pairing with ようだ (poetic/written) or みたいだ (warm/spoken) at the end: 'It's *just like* stepping into a Ghibli film!' or 'He sleeps *as if* he's dead to the world.'",
  structure: "まるで + Nounの・Clause + ようだ / みたいだ",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_you_da", "g_mitai_da", "g_n_bakari_ni"],
  patterns: ["まるで"],
  guards: [],
  ex: [
    ["朝霧に包まれた湖は、まるで別世界のようだった。", "The lake wrapped in morning mist looked just like another world.", "まるで"],
    ["あの二人が並んでいると、まるで本当の姉妹みたいだね。", "When those two stand side by side, they're just like real sisters.", "まるで"],
  ],
});

g({
  id: "g_to_iu_mono_da",
  pattern: "〜というものだ",
  reading: "というものだ",
  meaning: "that's truly what you call ~; that's the essence of ~",
  intuition:
    "Wrapping a summary in というものだ adds a reflective, deeply felt nod of affirmation: 'Helping each other when it's tough—*that's* what friendship is really all about!' (それが友情というものだ). Warm, philosophical, and resonant.",
  structure: "Plain Clause / Noun + というものだ / というもの",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_mon_da", "g_to_iu_koto", "g_to_iu_mono"],
  patterns: ["というものだ", "というものです", "というもんだ"],
  guards: [],
  ex: [
    ["困った時にそっと手を差し伸べるのが、本当の優しさというものだ。", "Quietly reaching out a hand in times of trouble—that's what real kindness is.", "というものだ"],
    ["これだけ準備して失敗したなら、もう運が悪かったというものだよ。", "If it failed after this much preparation, you can only call it bad luck.", "というものだ"],
  ],
});

g({
  id: "g_to_iu_wake_da",
  pattern: "〜というわけだ",
  reading: "というわけだ",
  meaning: "so that's why ~; in other words ~",
  intuition:
    "The composed, full-dress version of 〜ってわけ! After laying out the clues or backstory, というわけだ ties a neat bow on the conclusion so everyone nods in understanding: 'And so, that's how we ended up living under the same roof.'",
  structure: "Plain Clause + というわけだ / というわけです",
  c: "causation",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_tte_wake", "g_wake_da", "g_to_iu_wake_dewa_nai"],
  patterns: ["というわけだ", "というわけです", "というわけか", "という訳だ"],
  guards: ["というわけではない", "というわけじゃない"],
  ex: [
    ["なるほど、それで君はわざわざここまで来てくれたというわけか。", "I see—so that's why you went out of your way to come all the way here.", "というわけか"],
    ["つまり、この鍵がなければ先へ進めないというわけだね。", "In other words, without this key we can't move forward.", "というわけだ"],
  ],
});

g({
  id: "g_to_iu_wake_dewa_nai",
  pattern: "〜というわけではない",
  reading: "というわけではない",
  meaning: "that doesn't necessarily mean ~",
  intuition:
    "A gracious, thoughtful way to push back against an over-simplification: 'Sure, studying hard helps, though that *doesn't necessarily mean* you'll master it overnight.' Even more measured and articulate than everyday 〜わけじゃない.",
  structure: "Plain Clause + というわけではない / というわけじゃない",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_wake_ja_nai", "g_to_iu_wake_da", "g_nai_wake_dewa_nai"],
  patterns: ["というわけではない", "というわけじゃない", "というわけではありません", "という訳ではない"],
  guards: [],
  ex: [
    ["一人でいるのが嫌いというわけではないけれど、たまには誰かと話したくなる。", "It's not that I dislike being alone, yet once in a while I feel like talking to someone.", "というわけではない"],
    ["年齢を重ねれば誰でも賢くなるというわけではない。", "Growing older doesn't automatically mean everyone becomes wise.", "というわけではない"],
  ],
});

g({
  id: "g_to_ka",
  pattern: "〜とか",
  reading: "とか",
  meaning: "things like A or B; I vaguely heard that ~",
  intuition:
    "とか is the laid-back spoken cousin of や〜など—breezily tossing out examples ('Let's grab ramen *or* curry *or something*!') without sounding stiff. Tacked onto the end of a sentence (明日休みだとか), it also softens rumors into a casual 'I heard something like...'",
  structure: "Noun A + とか + Noun B (とか) / Plain Clause + とか",
  c: "spoken",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_ya_nado", "g_nanka", "g_sou_da_hearsay"],
  patterns: ["とか、", "とかさ", "とかね", "とかで", "とかいう", "だとか"],
  guards: ["なんとか", "何とか", "とにかく", "あとかた"],
  ex: [
    ["休みの日はカフェで読書するとか、散歩するとか、ゆるく過ごしたい。", "On days off I want to spend time loosely—like reading at a café or going for a walk.", "とか"],
    ["あの古い映画館、来月リニューアルオープンするんだとか。", "I heard something about that old movie theater reopening next month.", "だとか"],
  ],
});

g({
  id: "g_to_mo_iwarete",
  pattern: "〜とされている / 〜と言われている",
  reading: "とされている / といわれている",
  meaning: "is widely regarded as ~; is said to be ~",
  intuition:
    "Steps back from personal opinion into shared cultural knowledge, folklore, or scholarly consensus: 'This shrine is said to bring good fortune in travel,' or 'Sleep is regarded as the foundation of memory.' Smooth, objective, and authoritative.",
  structure: "Plain Clause / Noun + とされている / と言われている",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_ni_yoru_to", "g_to_iu", "g_sou_da_hearsay"],
  patterns: ["とされている", "とされて", "と言われている", "と言われて", "といわれている"],
  guards: [],
  ex: [
    ["この古い桜の木は、樹齢三百年を超えていると言われている。", "This ancient cherry tree is said to be over three hundred years old.", "と言われている"],
    ["当時はまだ、その現象の仕組みは解明されていないとされていた。", "Back then, the mechanism of that phenomenon was considered still unsolved.", "とされていた"],
  ],
});

g({
  id: "g_muke",
  pattern: "〜向け",
  reading: "むけ",
  meaning: "designed/tailored specifically for [audience]",
  intuition:
    "向け highlights intentional design: someone built this *specifically* with a target audience in mind—初心者向けの本 ('a book crafted for beginners'), 子ども向けの映画 ('a film made for kids'). Compare it right next to its twin 向き ('naturally suited for')!",
  structure: "Noun + 向け (の / に / だ)",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_muki", "g_tame_ni", "g_ni_totte"],
  patterns: ["向けの", "向けに", "向けだ", "初心者向け", "子ども向け", "大人向け", "海外向け"],
  guards: [],
  ex: [
    ["これは初心者向けに書かれた入門書だから、とても読みやすいよ。", "This is an introductory book written specifically for beginners, so it's super easy to read.", "向けに"],
    ["家族向けの広々とした公園が駅前に新しくできた。", "A spacious park designed for families just opened in front of the station.", "向けの"],
  ],
});

g({
  id: "g_muki",
  pattern: "〜向き",
  reading: "むき",
  meaning: "naturally well-suited for ~",
  intuition:
    "Whereas 向け is about who a creator *intended* it for, 向き is about natural fit regardless of who made it! A breezy linen shirt is 夏向き ('well-suited for summer'); a calm quiet café is 読書向き ('great for reading').",
  structure: "Noun + 向き (の / に / だ)",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_muke", "g_ni_totte", "g_rashii"],
  patterns: ["向きの", "向きに", "向きだ", "夏向き", "冬向き", "一人暮らし向き", "初心者向き"],
  guards: ["前向き", "後ろ向き", "上向き", "下向き", "横向き"],
  ex: [
    ["この静かな路地裏の喫茶店は、一人で考え事をするのにうってつけで読書向きだ。", "This quiet back-alley café is naturally ideal for reading.", "向きだ"],
    ["辛いものが苦手な人向きの、まろやかなカレーもありますよ。", "We also have a mild curry well-suited for people who aren't fond of spice.", "向きの"],
  ],
});

g({
  id: "g_darake",
  pattern: "〜だらけ",
  reading: "だらけ",
  meaning: "riddled with / covered head-to-toe in [undesirable things]",
  intuition:
    "だらけ paints an overwhelming mess of things you'd rather not see everywhere—a test paper 間違いだらけ ('full of mistakes'), jeans 泥だらけ ('caked in mud'), or a plan 穴だらけ ('full of holes'). It's vivid, visceral, and always carries a mild wince or laugh at the chaos.",
  structure: "Noun + だらけ (の / だ / に)",
  c: "spoken",
  jlpt: "N3",
  diff: 3,
  reg: "spoken",
  near: ["g_mamire", "g_zukume", "g_bakari"],
  patterns: ["だらけ"],
  guards: [],
  ex: [
    ["雨の中でボールを追いかけたら、靴も服も泥だらけになった。", "Chasing the ball in the rain left both my shoes and clothes covered in mud.", "泥だらけ"],
    ["初めての作文は赤ペンだらけだったけど、すごく勉強になったよ。", "My first essay was covered in red ink, yet I learned a ton from it.", "だらけ"],
  ],
});

g({
  id: "g_mamire",
  pattern: "〜まみれ",
  reading: "まみれ",
  meaning: "smeared / drenched in [liquid, dust, blood, sweat]",
  intuition:
    "Even more physically tactile than だらけ! まみれ clings right to the surface of skin or clothes—血まみれ ('drenched in blood'), 汗まみれ ('soaked in sweat'), ほこりまみれ ('coated in dust'). You won't use it for abstract mistakes; save it for gritty substances you can literally feel.",
  structure: "Substance Noun + まみれ (の / に / だ)",
  c: "spoken",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_darake", "g_zukume", "g_n_bakari_ni"],
  patterns: ["まみれ", "血まみれ", "泥まみれ", "汗まみれ", "埃まみれ", "ほこりまみれ"],
  guards: [],
  ex: [
    ["汗まみれになりながら、彼らは最後の最後までボールを追い続けた。", "Drenched in sweat, they kept chasing the ball until the very last second.", "汗まみれ"],
    ["屋根裏の奥から、ほこりまみれの古いアルバムが見つかった。", "Deep in the attic, a dust-coated old photo album turned up.", "ほこりまみれ"],
  ],
});

g({
  id: "g_zukume",
  pattern: "〜ずくめ",
  reading: "ずくめ",
  meaning: "completely decked out in / an unbroken run of ~",
  intuition:
    "Unlike gritty だらけ and まみれ, ずくめ describes a striking, uniform sweep—someone dressed head-to-toe in black (黒ずくめ), a celebratory week packed with good news (いいことずくめ), or a banquet of nothing but crab dishes (カニずくめ).",
  structure: "Noun + ずくめ (の / だ)",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_darake", "g_mamire", "g_bakari"],
  patterns: ["ずくめ", "黒ずくめ", "白ずくめ", "いいことずくめ"],
  guards: [],
  ex: [
    ["黒ずくめの男が、傘も差さずに雨の中に立っていた。", "A man dressed head-to-toe in black stood in the rain without an umbrella.", "黒ずくめ"],
    ["昇進に結婚にと、今年は彼にとって嬉しいことずくめの一年だった。", "A promotion and a wedding—this year was an unbroken string of joy for him.", "ずくめ"],
  ],
});

g({
  id: "g_kake",
  pattern: "〜かけ (Noun Modifier)",
  reading: "かけ",
  meaning: "half-done; half-eaten; left mid-way",
  intuition:
    "Turn the compound verb 〜かける into a crisp noun modifier! 読みかけの本 ('a book I'm halfway through reading'), 食べかけのパン ('half-eaten bread'), やりかけの仕事 ('unfinished work left mid-task'). One tiny suffix paints a whole lived-in desk scene.",
  structure: "Verb (ます-stem) + かけ (の + Noun / だ)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_kakeru", "g_tate", "g_ppanashi"],
  patterns: ["読みかけ", "食べかけ", "飲みかけ", "書きかけ", "やりかけ", "作りかけ", "かけの"],
  guards: ["きっかけ", "仕掛け", "見かけ", "お出かけ", "声かけ"],
  ex: [
    ["机の上には、栞を挟んだ読みかけの小説が置いてある。", "A half-read novel with a bookmark tucked inside sits on the desk.", "読みかけ"],
    ["飲みかけのコーヒーがすっかり冷めてしまった。", "My half-drunk coffee has gone completely cold.", "飲みかけ"],
  ],
});

g({
  id: "g_tate",
  pattern: "〜たて",
  reading: "たて",
  meaning: "freshly made / piping hot off the press",
  intuition:
    "Attach たて to a verb's ます-stem and you can practically smell the steam! 焼きたてのパン ('bread fresh out of the oven'), 淹れたてのコーヒー ('freshly brewed coffee'), ペンキ塗りたて ('wet paint!'). Where たばかり is a general 'just happened,' たて celebrates that peak, fleeting freshness.",
  structure: "Verb (ます-stem) + たて (の + Noun / だ)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_bakari_ta", "g_kake", "g_tokoro_da"],
  patterns: ["焼きたて", "炊きたて", "できたて", "出来立て", "淹れたて", "入れたて", "採れたて", "塗りたて", "たての"],
  guards: ["仕立て", "立て", "建て", "育て"],
  ex: [
    ["朝一番の焼きたてのクロワッサンは、外がサクサクで最高だよ。", "First-batch croissants fresh out of the oven are crisp on the outside and heavenly.", "焼きたて"],
    ["畑から採れたてのトマトは、驚くほど甘かった。", "The tomatoes freshly picked from the field were astonishingly sweet.", "採れたて"],
  ],
});

g({
  id: "g_kata",
  pattern: "〜方 (Way of Doing)",
  reading: "かた",
  meaning: "how to ~; the way/manner of doing ~",
  intuition:
    "Snap 方 onto almost any verb's ます-stem and you instantly create a clean noun meaning 'how to do X': 読み方 ('how to read'), 使い方 ('how to use'), 考え方 ('way of thinking'), 笑い方 ('the way someone laughs'). One of the highest-leverage suffixes in all of Japanese.",
  structure: "Verb (ます-stem) + 方 (かた)",
  c: "foundations",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_koto_no_nominal", "g_you_ga_nai", "g_yasui_nikui"],
  patterns: ["読み方", "書き方", "使い方", "やり方", "考え方", "生き方", "話し方", "作り方", "笑い方", "戦い方"],
  guards: ["夕方", "両方", "味方", "相手方", "仕方"],
  ex: [
    ["この漢字の読み方、ちょっと教えてくれる？", "Could you tell me how to read this kanji?", "読み方"],
    ["人の数だけ、それぞれの生き方があるものだよ。", "There are as many ways of living as there are people.", "生き方"],
  ],
});

g({
  id: "g_sou_mo_nai",
  pattern: "〜そうもない / 〜そうにない",
  reading: "そうもない / そうにない",
  meaning: "shows zero sign of happening; highly unlikely to ~",
  intuition:
    "Flip visual 〜そうだ into the negative to say your eyes see *zero* chance of something happening soon: 'The rain shows no sign of stopping' (雨はやみそうにない) or 'I don't look like I'll make it in time!' Add も (そうもない) for an even heavier sigh of unlikelihood.",
  structure: "Verb (ます-stem) + そうもない / そうにない",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_sou_da_looks", "g_tsukko", "g_hazu_ga_nai"],
  patterns: ["そうもない", "そうにない", "そうにもない", "そうもなかった", "そうになかった"],
  guards: [],
  ex: [
    ["この雲の厚さじゃ、今日は一日中雨がやみそうにないね。", "With clouds this thick, the rain doesn't look like it'll let up all day.", "やみそうにない"],
    ["仕事が山積みで、今夜も定時には帰れそうもない。", "With work piled to the ceiling, there's no sign I'll get home on time tonight either.", "帰れそうもない"],
  ],
});

g({
  id: "g_osore_ga_aru",
  pattern: "〜恐れがある",
  reading: "おそれがある",
  meaning: "there is a risk/danger that ~",
  intuition:
    "The calm, authoritative voice of weather alerts, news anchors, and careful analysts warning about an unwanted possibility: 'There is a danger of flooding tonight,' or 'If left untreated, it risks worsening.' Always reserved for genuinely negative risks, never pleasant surprises.",
  structure: "Verb (Dictionary Form) / Nounの + 恐れがある",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_kanenai", "g_kamoshirenai", "g_eru_uru"],
  patterns: ["恐れがある", "おそれがある", "恐れがあります", "恐れがあった"],
  guards: [],
  ex: [
    ["今夜から明朝にかけて、山沿いでは大雪になる恐れがあります。", "From tonight through tomorrow morning, there is a risk of heavy snow along the mountains.", "恐れがあります"],
    ["このまま無理を続けると、体調を崩す恐れがあるよ。", "If you keep pushing like this, there's a real risk of wrecking your health.", "恐れがある"],
  ],
});

g({
  id: "g_kanenai",
  pattern: "〜かねない",
  reading: "かねない",
  meaning: "could very well end up [doing something bad]!",
  intuition:
    "Watch out—if you don't step in, something bad *could genuinely happen*! Attach かねない to a verb's ます-stem to voice sharp, worried foresight: 'At this pace he could seriously collapse!' (倒れかねない) or 'Knowing him, he might actually try going alone!' (一人で行きかねない).",
  structure: "Verb (ます-stem) + かねない",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kaneru", "g_osore_ga_aru", "g_kamoshirenai"],
  patterns: ["かねない", "かねません", "かねなかった"],
  guards: [],
  ex: [
    ["あいつなら、本当に一人で敵地に乗り込みかねないぞ。", "Knowing him, he's totally capable of charging into enemy territory solo!", "乗り込みかねない"],
    ["小さな油断が、取り返しのつかない事故につながりかねない。", "One small lapse in care could easily lead to an irreversible accident.", "つながりかねない"],
  ],
});

g({
  id: "g_kaneru",
  pattern: "〜かねる",
  reading: "かねる",
  meaning: "unable to ~; politely cannot bring oneself to ~",
  intuition:
    "The polite, velvet-gloved 'I'm afraid I can't...'! Attaching かねる to a verb stem (分かりかねます, 賛成しかねる) gently conveys that you *wish* you could help or agree, yet circumstances or conscience prevent it. Far warmer and more graceful than a blunt できません.",
  structure: "Verb (ます-stem) + かねる / かねます",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_kanenai", "g_gatai", "g_wake_niwa_ikanai"],
  patterns: ["かねる", "かねます", "かねた", "かねて", "分かりかね", "わかりかね", "言いかね", "賛成しかね", "待ちかね"],
  guards: ["かねない"],
  ex: [
    ["申し訳ありませんが、私の一存ではお答えしかねます。", "I'm terribly sorry, but I cannot answer on my own authority alone.", "お答えしかねます"],
    ["いくら親友の頼みでも、この件だけは引き受けかねる。", "Even for a best friend's request, this one thing I simply cannot take on.", "引き受けかねる"],
  ],
});

g({
  id: "g_gatai",
  pattern: "〜がたい",
  reading: "がたい",
  meaning: "emotionally or mentally hard to bring oneself to ~",
  intuition:
    "While にくい covers everyday physical awkwardness ('hard-to-cut steak'), がたい lives in the heart and mind: 信じがたい ('hard to believe'), 許しがたい ('unforgivable'), 忘れがたい ('unforgettable'). It carries a solemn, resonant gravity whenever an experience cuts deep.",
  structure: "Verb (ます-stem) + がたい / 難い",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_yasui_nikui", "g_kaneru", "g_ni_katakunai"],
  patterns: ["がたい", "がたく", "がたかった", "信じがたい", "許しがたい", "忘れがたい", "理解しがたい", "耐えがたい", "難い"],
  guards: ["ありがたい", "有り難い", "に難くない"],
  ex: [
    ["目の前で起きたことがあまりに突然で、すぐには信じがたかった。", "What happened right before my eyes was so sudden it was hard to believe at once.", "信じがたかった"],
    ["あの旅で見た朝焼けは、一生忘れがたい記憶になった。", "The sunrise I saw on that trip became an unforgettable memory for life.", "忘れがたい"],
  ],
});

g({
  id: "g_zaru_wo_enai",
  pattern: "〜ざるを得ない",
  reading: "ざるをえない",
  meaning: "have no choice left but to ~ (reluctantly forced)",
  intuition:
    "Built from classical negative ざる + 得る ('cannot obtain *not* doing it'), ざるを得ない captures the heavy sigh of being boxed in by reality: 'I really didn't want to cancel, yet given the storm, I have no choice but to.' Note する turns into せざるを得ない!",
  structure: "Verb (a-stem) + ざるを得ない (する → せざるを得ない)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_shika_nai", "g_wo_yogi_naku_sareru", "g_nai_wake_niwa_ikanai"],
  patterns: ["ざるを得ない", "ざるをえない", "ざるを得なかった", "ざるをえなかった", "せざるを得ない"],
  guards: [],
  ex: [
    ["ここまで証拠が揃っていては、事実を認めざるを得ない。", "With this much evidence lined up, I have no choice but to admit the truth.", "認めざるを得ない"],
    ["急な台風のため、明日のイベントは中止せざるを得なくなった。", "Due to the sudden typhoon, we've been left with no choice but to cancel tomorrow's event.", "せざるを得なくなった"],
  ],
});

g({
  id: "g_nai_wake_niwa_ikanai",
  pattern: "〜ないわけにはいかない",
  reading: "ないわけにはいかない",
  meaning: "can't very well NOT do ~ (duty/social pressure)",
  intuition:
    "Flip わけにはいかない with a negative verb and watch duty snap into focus: 'Since my best friend invited me personally, I can't very well *not* go!' (行かないわけにはいかない). It feels deeply human—you might even be tired, yet loyalty or conscience makes skipping it unthinkable.",
  structure: "Verb-ない + わけにはいかない",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_wake_niwa_ikanai", "g_zaru_wo_enai", "g_nakereba_naranai"],
  patterns: ["ないわけにはいかない", "ないわけにはいきません", "ない訳にはいかない", "ないわけにもいかない"],
  guards: [],
  ex: [
    ["わざわざ招待状までくれたんだから、顔を出さないわけにはいかないよ。", "They even went out of their way to send an invitation, so I can't very well not show up.", "出さないわけにはいかない"],
    ["みんなが必死に頑張っているのに、私だけ手を抜くわけにはいかない。", "Everyone else is giving it their all—I can't hold back alone.", "わけにはいかない"],
  ],
});

g({
  id: "g_nai_wake_dewa_nai",
  pattern: "〜ないわけではない",
  reading: "ないわけではない",
  meaning: "it's not that I don't ~ (subtle, hedged 'well, a little...')",
  intuition:
    "Pure Japanese indirectness at its finest! Saying わからないわけではない ('It's not that I *don't* understand...') quietly admits 'Yeah, I kinda do get it, *but*...'—leaving soft breathing room for nuance, reluctance, or a polite follow-up caveat.",
  structure: "Verb-ない / Adj-くない + わけではない / わけじゃない",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_wake_ja_nai", "g_nai_koto_wa_nai", "g_to_iu_wake_dewa_nai"],
  patterns: ["ないわけではない", "ないわけじゃない", "くないわけではない", "くないわけじゃない"],
  guards: [],
  ex: [
    ["君の言いたいことがわからないわけではないんだけど、もう少し時間がほしい。", "It's not that I don't understand what you're trying to say—I just need a bit more time.", "わからないわけではない"],
    ["辛い料理が食べられないわけじゃないけど、得意ではないんだ。", "It's not that I can't eat spicy food at all, it's just not my strong suit.", "食べられないわけじゃない"],
  ],
});

g({
  id: "g_nai_koto_wa_nai",
  pattern: "〜ないことはない",
  reading: "ないことはない",
  meaning: "it's not impossible; I wouldn't say I don't ~",
  intuition:
    "Another classic soft double-negative! Rather than boasting 'Yes, I can!' you modestly lean in with できないことはない ('It's not that it's *impossible*...') or 飲めないこともない ('Well, I *can* drink it if needed...'). Perfect when a yes comes with a small shrug or condition.",
  structure: "Verb-ない / Adj-くない + ことはない / こともない",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_nai_wake_dewa_nai", "g_koto_wa_nai", "g_koto_wa_koto_da"],
  patterns: ["ないことはない", "ないこともない", "くないことはない", "くないこともない"],
  guards: [],
  ex: [
    ["今から走れば、終電に間に合わないこともないよ。", "If we run right now, it's not totally impossible to catch the last train.", "間に合わないこともない"],
    ["昔少し習っていたから、簡単な曲なら弾けないことはない。", "I took lessons a bit when I was younger, so I'm not completely unable to play simple pieces.", "弾けないことはない"],
  ],
});

g({
  id: "g_nai_koto_niwa",
  pattern: "〜ないことには",
  reading: "ないことには",
  meaning: "unless A happens first, B simply cannot happen",
  intuition:
    "Draws a hard prerequisite line: 'Unless you actually try it yourself, you'll never know how it feels!' (実際にやってみないことには、わからない). Always pairs a negative condition in front with a negative or difficult outcome behind it.",
  structure: "Verb-ない / Adj-くない + ことには ... Negative",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_te_kara_de_nai_to", "g_sae_ba", "g_ba_cond"],
  patterns: ["ないことには", "ない事には", "くないことには"],
  guards: [],
  ex: [
    ["本人の口から直接聞かないことには、何とも言えないよ。", "Unless I hear it straight from their own mouth, I can't say one way or the other.", "聞かないことには"],
    ["もう少し資金が集まらないことには、計画を動かせない。", "Unless a bit more funding comes together, we can't set the plan in motion.", "集まらないことには"],
  ],
});

g({
  id: "g_zuni_wa_irarenai",
  pattern: "〜ずにはいられない",
  reading: "ずにはいられない",
  meaning: "just can't hold back from doing ~ (irresistible urge)",
  intuition:
    "When laughter bubbles up in a quiet room (笑わずにはいられない), or hearing an old melody brings tears straight to your eyes (泣かずにはいられない), ずにはいられない captures that natural, irresistible emotional overflow you simply couldn't suppress even if you tried!",
  structure: "Verb (a-stem) + ずにはいられない (する → せずにはいられない)",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_naide_wa_irarenai", "g_zuni_wa_okanai", "g_te_tamaranai"],
  patterns: ["ずにはいられない", "ずにはいられなかった", "せずにはいられない"],
  guards: [],
  ex: [
    ["あの子の真剣な顔を見たら、思わず応援せずにはいられなかった。", "Seeing that kid's earnest face, I couldn't help cheering them on.", "応援せずにはいられなかった"],
    ["何度読んでも、最後の場面だけは泣かずにはいられない。", "No matter how many times I read it, I simply can't hold back tears at the final scene.", "泣かずにはいられない"],
  ],
});

g({
  id: "g_te_wa_irarenai",
  pattern: "〜てはいられない",
  reading: "てはいられない",
  meaning: "can't afford to just sit around doing ~!",
  intuition:
    "Urgency kicks in and breaks inertia! 'With the deadline tomorrow, I can't just keep lounging around!' (のんびりしてはいられない). In spoken Japanese ては often contracts to ちゃ (落ち込んでちゃいられない 'I can't stay moping around!').",
  structure: "Verb-て + はいられない / ちゃいられない",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_te_iru_baai_ja_nai", "g_dokoro_dewa_nai", "g_wake_niwa_ikanai"],
  patterns: ["てはいられない", "ではいられない", "てはいられません", "ちゃいられない", "ていられない"],
  guards: [],
  ex: [
    ["仲間がピンチなんだ、ここでじっとしてなんかいられない！", "My friends are in trouble—I can't just sit still here!", "いられない"],
    ["もう春がすぐそこまで来ている。いつまでも落ち込んでいてはいられないな。", "Spring is already right around the corner. I can't keep feeling down forever.", "いてはいられない"],
  ],
});

g({
  id: "g_kagiri",
  pattern: "〜限り",
  reading: "かぎり",
  meaning: "as long as ~; to the very fullest extent of ~",
  intuition:
    "限り marks the outer horizon or boundary! With a condition (生きている限り 'as long as I live'), it promises something holds right up to that boundary. With a noun of effort (力の限り 'with all one's strength', 声の限り 'at the top of one's lungs'), it pours out every last drop right to the edge.",
  structure: "Plain Clause / Nounの + 限り (は)",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kagiri_dewa", "g_kagiri_da", "g_ni_kagiru"],
  patterns: ["限り", "限りは", "かぎり", "力の限り", "声の限り"],
  guards: ["に限る", "に限らず", "に限って", "に限り", "を限りに", "限りでは", "限りだ", "に限ったことではない"],
  ex: [
    ["この命が続く限り、あの日交わした約束は守り抜く。", "As long as this life endures, I will keep the promise we made that day.", "続く限り"],
    ["彼女は力の限り声を張り上げて、遠くの船に向かって手を振った。", "Calling out with all the voice she had, she waved toward the distant ship.", "力の限り"],
  ],
});

g({
  id: "g_ni_kagiru",
  pattern: "〜に限る",
  reading: "にかぎる",
  meaning: "nothing beats ~!; [A] is hands-down the best choice!",
  intuition:
    "Pure, wholehearted personal endorsement! Step out of a hot spring and sigh: 風呂上がりは冷たい牛乳に限るね! ('After a bath, nothing in the world beats cold milk!'). Warm, decisive, and full of everyday human delight.",
  structure: "Noun / Verb (dict / ない) + に限る",
  c: "spoken",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kagiri", "g_ichiban", "g_ni_kagitte"],
  patterns: ["に限る", "にかぎる", "に限ります"],
  guards: [],
  ex: [
    ["寒い冬の夜は、やっぱり温かい鍋料理に限るね。", "On a freezing winter night, honestly nothing beats a steaming hot pot.", "に限る"],
    ["疲れた時は無理に考え込まず、さっさと寝るに限るよ。", "When you're worn out, nothing beats forgetting your worries and going straight to sleep.", "寝るに限る"],
  ],
});

g({
  id: "g_ni_kagirazu",
  pattern: "〜に限らず",
  reading: "にかぎらず",
  meaning: "not limited to just A (applies far wider!)",
  intuition:
    "Opens the frame wide! Instead of boxing something into one category, に限らず says 'Not just A—B and everyone else too!' (アニメに限らず 'Not limited to anime...', 週末に限らず 'Not only on weekends...'). Clean, crisp, and versatile.",
  structure: "Noun + に限らず",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_kagitta_koto", "g_nomi_narazu", "g_wo_towazu"],
  patterns: ["に限らず", "にかぎらず"],
  guards: [],
  ex: [
    ["この物語は子どもに限らず、大人の心にも深く響く。", "Not limited to children, this story resonates deeply in adults' hearts too.", "に限らず"],
    ["語学に限らず、どんなスキルも毎日の積み重ねがものを言う。", "Not just in languages—with any skill, daily accumulation makes all the difference.", "に限らず"],
  ],
});

g({
  id: "g_ni_kagitte",
  pattern: "〜に限って",
  reading: "にかぎって",
  meaning: "of all days/times, specifically today!; [that person] would never ~",
  intuition:
    "Murphy's Law has a Japanese name, and it's に限って! 'Of *all* days to forget my umbrella, it pours!' (傘を忘れた日に限って). Put it after a trusted person's name (あの子に限って…) and it flips lovingly to protective loyalty: '*She* of all people would never do such a thing!'",
  structure: "Noun / Clause + に限って",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_kagiru", "g_ni_kagiri", "g_kagiri"],
  patterns: ["に限って", "にかぎって"],
  guards: [],
  ex: [
    ["急いでいる朝に限って、電車が信号待ちで止まるんだよな。", "Of all mornings when I'm in a rush, that's when the train stops for a signal.", "に限って"],
    ["誠実な彼に限って、そんな嘘をつくはずがない。", "He of all people—as sincere as he is—would never tell a lie like that.", "に限って"],
  ],
});

g({
  id: "g_ijou_wa",
  pattern: "〜以上は / 〜以上",
  reading: "いじょうは / いじょう",
  meaning: "now that A is the case, duty/resolve B naturally follows",
  intuition:
    "Draws a firm line in the sand: 'Now that I've accepted the captaincy, I will see this team to nationals!' (引き受けた以上は). It carries quiet maturity and resolve—once Premise A is settled, there's no backing out of what follows.",
  structure: "Plain Verb・Adj / Nounである + 以上(は)",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_kara_niwa", "g_ue_wa", "g_beki_da"],
  patterns: ["以上は", "た以上", "る以上", "である以上"],
  guards: ["それ以上", "これ以上", "半分以上", "時間以上", "年以上", "回以上"],
  ex: [
    ["約束した以上は、どんな障害があっても守り抜いてみせる。", "Now that I've made a promise, I'll keep it no matter what obstacles arise.", "約束した以上は"],
    ["プロとして舞台に立つ以上、妥協は許されない。", "As long as you step onto the stage as a pro, compromise isn't an option.", "立つ以上"],
  ],
});

g({
  id: "g_kara_niwa",
  pattern: "〜からには",
  reading: "からには",
  meaning: "since I've committed to A, I'm going all-in on B!",
  intuition:
    "Even punchier and more fired-up than 以上は! からには rings like an athlete tying their laces before a championship: 'Since we're going to compete, we're aiming for first place!' (出るからには優勝を狙う!). Always fuels determination, resolve, or strong advice.",
  structure: "Plain Verb・Adj / Nounである + からには",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ijou_wa", "g_ue_wa", "g_kara_koso"],
  patterns: ["からには"],
  guards: [],
  ex: [
    ["やるからには、中途半端じゃなくて本気で挑もうぜ！", "Since we're doing this, let's not go halfway—let's take it on for real!", "やるからには"],
    ["日本へ留学するからには、現地の人とたくさん語り合いたい。", "Since I'm studying abroad in Japan, I want to talk deeply with lots of local people.", "するからには"],
  ],
});

g({
  id: "g_ue_wa",
  pattern: "〜上は",
  reading: "うえは",
  meaning: "now that things have come to A, B is unavoidable",
  intuition:
    "The dramatic, resolute cousin of 以上は and からには! Often heard at moments of no return in anime and novels: 'Now that our cover is blown, there's nothing left to do but fight our way out!' (こうなった上は). Serious, crisp, and decisive.",
  structure: "Verb (Dictionary Form / た) + 上は",
  c: "causation",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_ijou_wa", "g_kara_niwa", "g_ue_de"],
  patterns: ["上は、", "た上は", "る上は"],
  guards: [],
  ex: [
    ["こうなった上は、腹を括って正面からぶつかるしかない。", "Now that it's come to this, we just have to steel ourselves and meet it head-on.", "なった上は"],
    ["秘密を知ってしまった上は、もう知らんぷりはできない。", "Now that I've learned the secret, I can no longer pretend not to know.", "しまった上は"],
  ],
});

g({
  id: "g_mono_dakara",
  pattern: "〜ものだから / 〜もんだから",
  reading: "ものだから / もんだから",
  meaning: "it's just that ~ (apologetic / justifying reason)",
  intuition:
    "When explaining why you're late or why you couldn't resist buying something, ものだから (spoken: もんだから) wraps your reason in a soft, sheepish smile: 'Sorry I'm late—it's just that the train got stuck!' Never use it for commands or plans; it's strictly for gentle explanations and excuses.",
  structure: "Plain Verb・い-adj / な-adjな / Nounな + ものだから / もんだから",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_node", "g_mon", "g_koto_dakara"],
  patterns: ["ものだから", "もんだから", "ものですから", "もので、"],
  guards: [],
  ex: [
    ["あまりに懐かしかったもんだから、つい長話をしてしまったよ。", "It was just so nostalgic that I ended up chatting way longer than I meant to.", "もんだから"],
    ["急に道が混み始めたものですから、少し遅れてしまいました。", "The roads suddenly started backing up, so I ended up arriving a bit late.", "ものですから"],
  ],
});

g({
  id: "g_bakari_ni",
  pattern: "〜ばかりに",
  reading: "ばかりに",
  meaning: "simply because of that one thing A, [painful regret] B!",
  intuition:
    "A heartbreaking microscope zooming in on one tiny mistake or detail that triggered a massive downfall: 'Just because I hesitated for one second, I missed my chance!' (ほんの一瞬ためらったばかりに). Always carries a sharp sting of regret—never used for happy accidents.",
  structure: "Plain Verb・い-adj / な-adjな / Nounな + ばかりに",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_seide", "g_amari", "g_dake_ni"],
  patterns: ["ばかりに"],
  guards: [],
  ex: [
    ["余計な一言を口にしたばかりに、大切な友達を傷つけてしまった。", "Just because I let one thoughtless remark slip, I ended up hurting a dear friend.", "ばかりに"],
    ["地図を確認しなかったばかりに、山道で一時間も迷ってしまった。", "Simply because I didn't check the map, I wandered lost on the mountain trail for an hour.", "ばかりに"],
  ],
});

g({
  id: "g_amari",
  pattern: "〜あまり",
  reading: "あまり",
  meaning: "so overwhelmed by A that [unintended extreme] B happens!",
  intuition:
    "あまり means 'excess / overflow.' When an emotion or effort swells past the brim—so thrilled you leap up and bump your head, so worried you can't sleep a wink (心配のあまり), so eager to win that you tense up—あまり traces that vivid overflow right into its surprising consequence.",
  structure: "Verb (dict / た) / な-adjな / Nounの + あまり (に)",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_sugiru", "g_bakari_ni", "g_te_tamaranai"],
  patterns: ["のあまり", "るあまり", "たあまり", "なあまり", "あまりの"],
  guards: ["あまりない", "あまり好き", "あまりにも"],
  ex: [
    ["嬉しさのあまり、彼女は思わずその場で飛び跳ねた。", "Overcome with joy, she jumped right up on the spot without thinking.", "のあまり"],
    ["緊張するあまり、用意してきた挨拶をすっかり忘れてしまった。", "So overwhelmed by nerves, I completely forgot the greeting I'd prepared.", "するあまり"],
  ],
});

g({
  id: "g_dake_ni",
  pattern: "〜だけに",
  reading: "だけに",
  meaning: "precisely because A is so strong/true, B hits all the harder",
  intuition:
    "Magnifies cause and effect! 'Precisely because I had high hopes for it, the disappointment hit twice as hard' (期待していただけに), or 'Because it's right by the harbor, the fish here is unbelievably fresh!' Unlike だけあって (always praise), だけに works for both glowing praise and deep disappointment.",
  structure: "Plain Verb・い-adj / な-adjな / Noun + だけに",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_dake_atte", "g_bakari_ni", "g_kara_koso"],
  patterns: ["だけに"],
  guards: ["だけでなく"],
  ex: [
    ["ずっと楽しみにしていた旅行だけに、延期になったのは本当に悔しい。", "Precisely because it was a trip I'd looked forward to so long, having it postponed really stings.", "だけに"],
    ["海に近い町だけに、夕暮れの風が心地よく吹き抜ける。", "Being a town right beside the sea, the evening breeze blows through delightfully.", "だけに"],
  ],
});

g({
  id: "g_dake_no_koto_wa_aru",
  pattern: "〜だけのことはある",
  reading: "だけのことはある",
  meaning: "truly lives up to the effort/reputation!; worth every bit of ~",
  intuition:
    "That satisfied nod when the payoff matches the hype! 'Having queued for an hour in the cold, this ramen really *was* worth the wait!' (一時間並んだだけのことはある). Always warm, appreciative, and grounded in admiring real results.",
  structure: "Plain Verb・Adj / Noun + だけのことはある",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_dake_atte", "g_dake_ni", "g_sasuga"],
  patterns: ["だけのことはある", "だけのことはあった", "だけのことはあります"],
  guards: [],
  ex: [
    ["評判を聞いて遠くまで足を運んだだけのことはある、絶品の味だ。", "It truly lives up to traveling all this way on reputation—an extraordinary taste.", "だけのことはある"],
    ["毎日欠かさず素振りを続けただけのことはあって、フォームが見違えるほど綺麗だ。", "Worth every day of never skipping practice swings—their form is night-and-day cleaner.", "だけのことはあって"],
  ],
});

g({
  id: "g_dake_wa",
  pattern: "〜だけは",
  reading: "だけは",
  meaning: "at the very least ~; this one thing above all else",
  intuition:
    "Put は right after だけ and you draw a fierce, heartfelt circle around one non-negotiable thing: 'Everything else can go wrong, just *this one promise* I won't break!' (この約束だけは守る) or 'At least let me see you off at the station.'",
  structure: "Noun / Clause + だけは",
  c: "nuance_formal",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_dake", "g_koso", "g_shika_nai"],
  patterns: ["だけは", "これだけは", "それだけは", "君だけは", "これだけには"],
  guards: ["だけではなく"],
  ex: [
    ["何があっても、これだけは絶対に譲れないんだ。", "No matter what happens, this one thing I will never back down on.", "これだけは"],
    ["他のことは忘れても、今日の夕焼けだけは覚えていてほしい。", "Even if you forget everything else, I want you to remember today's sunset.", "夕焼けだけは"],
  ],
});

g({
  id: "g_sue_ni",
  pattern: "〜末に",
  reading: "すえに",
  meaning: "after a long struggle/process of A, finally B",
  intuition:
    "末 means the far tip of a long road. After months of research, heated debate, or wandering (長い議論の末に / 悩み抜いた末に), 末に lands with solemn weight on the final outcome—whether triumphant breakthrough or bittersweet ending.",
  structure: "Verb-た / Nounの + 末(に)",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ageku", "g_kekkyoku", "g_wo_he_te"],
  patterns: ["末に", "の末、", "た末、", "すえに"],
  guards: ["週末", "月末", "年末", "期末"],
  ex: [
    ["何ヶ月も試行錯誤を繰り返した末に、ようやく理想の音が響いた。", "After repeating months of trial and error, the ideal sound finally rang out.", "末に"],
    ["一晩中悩み抜いた末、彼は自分の夢を追う道を選んだ。", "After agonizing all night long, he chose the path of chasing his own dream.", "末"],
  ],
});

g({
  id: "g_ageku",
  pattern: "〜あげく",
  reading: "あげく",
  meaning: "after all that exhausting A, [disappointing/bad] B!",
  intuition:
    "Where 末に can end happily or sadly, あげく *always* tumbles into an ironic, frustrating, or regrettable ending! 'After arguing for two straight hours, they ended up canceling the trip altogether!' (散々言い争ったあげく). You can almost hear the exasperated sigh.",
  structure: "Verb-た / Nounの + あげく (に) / 挙げ句",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_sue_ni", "g_kekkyoku", "g_shimatsu_da"],
  patterns: ["あげく", "挙げ句", "あげくの果て"],
  guards: [],
  ex: [
    ["散々迷ったあげく、結局何も買わずに店を出てしまった。", "After agonizing forever, I ended up walking out of the store without buying a thing.", "あげく"],
    ["無理を重ねたあげく、大切な本番の前日に熱を出してしまった。", "After pushing too hard nonstop, I came down with a fever the day before the big show.", "あげく"],
  ],
});

// ============================================================================
// CHAPTER 5A: JLPT N2 PRECISION FRAMING & FORMAL TRANSITIONS (~44 entries)
// ============================================================================

g({
  id: "g_ni_oite",
  pattern: "〜において / 〜における",
  reading: "において / における",
  meaning: "in ~; at ~; within the realm of ~ (formal)",
  intuition:
    "The dignified, formal big brother of で! Instead of casually saying 現代で ('in modern times'), 現代において frames a whole arena—an era, a discipline, a venue, or a critical turning point. Before a noun, it transforms smoothly into における ('life *in* the city' — 都市における生活).",
  structure: "Noun + において (は / も) / における + Noun",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_de_location", "g_ni_saishite", "g_ni_watatte"],
  patterns: ["において", "における", "においては", "においても"],
  guards: [],
  ex: [
    ["人生において、本当に信頼できる仲間と出会えることは何よりの宝だ。", "In life, meeting companions you can truly trust is the greatest treasure of all.", "において"],
    ["明日の式典は、新しく建てられた市民ホールにおいて執り行われます。", "Tomorrow's ceremony will be held at the newly built civic hall.", "において"],
  ],
});

g({
  id: "g_ni_watatte",
  pattern: "〜にわたって",
  reading: "にわたって",
  meaning: "spanning across [time, area, or wide range]",
  intuition:
    "Stretch your arms wide to show scale! Across three whole days (三日間にわたって), across the entire northern region (広い地域にわたって), or spanning dozens of chapters—にわたって highlights how impressive, sweeping, or sustained an expanse really is.",
  structure: "Span Noun + にわたって / にわたり / にわたる + Noun",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_kara_made", "g_wo_tsujite", "g_ni_oite"],
  patterns: ["にわたって", "にわたり", "にわたる", "に渡って", "に渡る"],
  guards: [],
  ex: [
    ["この伝統祭りは、三百年以上にわたって地元の人々に受け継がれてきた。", "This traditional festival has been passed down by locals across more than three centuries.", "にわたって"],
    ["調査は市内全域にわたる大規模なものとなった。", "The survey grew into a massive undertaking spanning the entire city.", "にわたる"],
  ],
});

g({
  id: "g_ni_tsurete",
  pattern: "〜につれて",
  reading: "につれて",
  meaning: "gradually changing in tandem with A",
  intuition:
    "Watch two dials turn smoothly together! As the sun sets, the breeze cools (日が沈むにつれて風が涼しくなる); as you grow older, the old neighborhood looks smaller. につれて always links two natural, gradual one-way shifts moving side by side.",
  structure: "Change Verb (dict) / Change Noun + につれて / につれ",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_shitagatte", "g_ni_tomonatte", "g_ba_hodo"],
  patterns: ["につれて", "につれ", "に連れて"],
  guards: [],
  ex: [
    ["山頂に近づくにつれて、空気がすっと澄んでくるのを感じた。", "As we drew closer to the summit, I felt the air grow crisp and clear.", "につれて"],
    ["時間が経つにつれ、当時の悔しさもいつしか懐かしい思い出に変わった。", "As time passed, the sting of back then quietly turned into a fond memory.", "につれ"],
  ],
});

g({
  id: "g_ni_shitagatte",
  pattern: "〜に従って",
  reading: "にしたがって",
  meaning: "in accordance with [rules]; progressively along with A",
  intuition:
    "従う means 'to follow / obey.' After a rule or instruction (指示に従って 'following instructions'), it means acting in faithful alignment. After a gradual change (年を取るに従って 'as the years go by'), it works just like a crisp, slightly more formal twin of につれて.",
  structure: "Noun / Change Verb (dict) + に従って / に従い",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_tsurete", "g_ni_sotte", "g_ni_tomonatte"],
  patterns: ["に従って", "に従い", "にしたがって", "にしたがい"],
  guards: [],
  ex: [
    ["係員の案内に従って、落ち着いて出口へ向かってください。", "Please follow the attendant's guidance and head calmly toward the exit.", "に従って"],
    ["秋が深まるに従い、山全体が鮮やかな紅に染まっていく。", "As autumn deepens, the whole mountain gradually turns vivid crimson.", "に従い"],
  ],
});

g({
  id: "g_ni_tomonatte",
  pattern: "〜に伴って",
  reading: "にともなって",
  meaning: "accompanying a major shift A, consequence B arises",
  intuition:
    "Bigger and more macro than につれて! When a large societal, seasonal, or structural shift triggers ripple effects—urban growth bringing traffic, a new bridge transforming a quiet village, or a storm approaching—に伴って links the big wave and what rides right behind it.",
  structure: "Noun / Verb (dict) + に伴って / に伴い / に伴う + Noun",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_tsurete", "g_to_tomo_ni", "g_ni_shitagatte"],
  patterns: ["に伴って", "に伴い", "に伴う", "にともなって"],
  guards: [],
  ex: [
    ["新駅の開業に伴って、この辺りの風景もすっかり様変わりした。", "Accompanying the opening of the new station, the scenery around here transformed completely.", "に伴って"],
    ["台風の接近に伴い、午後の船はすべて欠航となりました。", "With the approach of the typhoon, all afternoon ferries have been canceled.", "に伴い"],
  ],
});

g({
  id: "g_to_tomo_ni",
  pattern: "〜とともに",
  reading: "とともに",
  meaning: "together with ~; at the very same time as ~",
  intuition:
    "Warm, resonant, and slightly lyrical! With people (仲間とともに 'shoulder to shoulder with companions'), it feels grander and more heartfelt than と一緒に. With moments or transitions (春の訪れとともに 'together with the arrival of spring'), it captures two things unfolding in harmony.",
  structure: "Noun / Verb (dict) / Adj + とともに / と共に",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_tomonatte", "g_to_together", "g_ni_tsurete"],
  patterns: ["とともに", "と共に"],
  guards: [],
  ex: [
    ["信頼できる仲間とともに歩んだ日々は、一生の財産だ。", "The days I walked together with companions I trust are a lifelong treasure.", "とともに"],
    ["新しい季節の訪れと共に、少しだけ胸が高鳴った。", "Together with the arrival of the new season, my heart beat a little faster.", "と共に"],
  ],
});

g({
  id: "g_ni_saishite",
  pattern: "〜に際して",
  reading: "にさいして",
  meaning: "on the special occasion of ~; when embarking upon ~",
  intuition:
    "Save に際して for meaningful, once-in-a-chapter milestones—a graduation, a grand opening, departing on a long journey, or signing an important agreement (出発に際して 'upon departing'). You'd never use it for taking out the trash; it carries ceremony and poise.",
  structure: "Noun / Verb (dict) + に際して / に際し / に際しての",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_atari", "g_ni_oite", "g_ni_sakidatte"],
  patterns: ["に際して", "に際し", "にさいして"],
  guards: [],
  ex: [
    ["新しい門出に際して、皆様の温かいご支援に心より御礼申し上げます。", "On the occasion of this new beginning, I offer my heartfelt thanks for your warm support.", "に際して"],
    ["契約を結ぶに際し、細かい条件まで丁寧に確認しておいた。", "Upon signing the contract, I carefully checked even the finest terms.", "に際し"],
  ],
});

g({
  id: "g_ni_atari",
  pattern: "〜にあたり / 〜にあたって",
  reading: "にあたり / にあたって",
  meaning: "standing at the threshold of a big undertaking",
  intuition:
    "Close kin to に際して, yet にあたり leans forward into *positive, purposeful preparation* right as a grand project or ceremony opens: 'As we launch this festival...' (開催にあたり) or 'Before starting my new life abroad, I made a single promise to myself.'",
  structure: "Noun / Verb (dict) + にあたり / にあたって",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_saishite", "g_ni_sakidatte", "g_ni_oite"],
  patterns: ["にあたり", "にあたって", "に当たり", "に当たって"],
  guards: [],
  ex: [
    ["新しいプロジェクトを始めるにあたり、まずは全員の意見を出し合った。", "In launching the new project, we first pooled everyone's ideas together.", "にあたり"],
    ["開会に当たって、実行委員長から挨拶がありました。", "At the opening of the event, there was a greeting from the committee chair.", "に当たって"],
  ],
});

g({
  id: "g_ni_oujite",
  pattern: "〜に応じて",
  reading: "におうじて",
  meaning: "flexibly adapting according to ~",
  intuition:
    "応じる means 'to respond / answer harmoniously.' When you tune your choice smoothly to match changing conditions—dressing *according to* the weather (気温に応じて), adjusting difficulty *to match* each learner's level (レベルに応じて)—に応じて captures smart, responsive adaptation.",
  structure: "Noun + に応じて / に応じ / に応じた + Noun",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_yotte", "g_ni_kotaete", "g_ni_sotte"],
  patterns: ["に応じて", "に応じ", "に応じた", "におうじて"],
  guards: [],
  ex: [
    ["その日の体力や気分に応じて、走る距離を無理なく調整している。", "I adjust my running distance comfortably according to my energy and mood that day.", "に応じて"],
    ["季節に応じた旬の食材を味わうのが、この旅館の醍醐味だ。", "Savoring seasonal ingredients matched to each time of year is the true charm of this inn.", "に応じた"],
  ],
});

g({
  id: "g_ni_motozuite",
  pattern: "〜に基づいて",
  reading: "にもとづいて",
  meaning: "grounded in ~; based firmly upon ~",
  intuition:
    "基 means 'foundation / bedrock.' Whether a film is *based on* a true story (実話に基づいて), a plan is *grounded in* careful data, or a verdict follows the law, に基づいて shows that the structure stands squarely on solid footing.",
  structure: "Noun + に基づいて / に基づき / に基づく + Noun",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_wo_moto_ni", "g_ni_sotte", "g_wo_fumaete"],
  patterns: ["に基づいて", "に基づき", "に基づく", "にもとづいて"],
  guards: [],
  ex: [
    ["この映画は、ある登山家の実体験に基づいて描かれている。", "This film is depicted based upon the true experience of a mountaineer.", "に基づいて"],
    ["正確なデータに基づく判断が、チーム全体を救った。", "A judgment grounded in accurate data saved the entire team.", "に基づく"],
  ],
});

g({
  id: "g_ni_sotte",
  pattern: "〜に沿って",
  reading: "にそって",
  meaning: "following along [a road, river, policy, or vision]",
  intuition:
    "Picture walking right along a winding riverbank (川に沿って歩く)—staying faithful to its curve without drifting off! Metaphorically, に沿って applies that same gentle fidelity to plans, themes, and hopes ('working *in line with* your wishes' — ご希望に沿って).",
  structure: "Noun + に沿って / に沿い / に沿った + Noun",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_shitagatte", "g_ni_motozuite", "g_ni_sokushite"],
  patterns: ["に沿って", "に沿い", "に沿った", "にそって"],
  guards: [],
  ex: [
    ["線路に沿って十分ほど歩くと、小さな踏切が見えてくる。", "Walk along the train tracks for about ten minutes and a small crossing comes into view.", "に沿って"],
    ["事前に決めた方針に沿って、一つずつ丁寧に進めていこう。", "Let's move forward carefully one by one in line with the plan we agreed on.", "に沿って"],
  ],
});

g({
  id: "g_wo_megutte",
  pattern: "〜をめぐって",
  reading: "をめぐって",
  meaning: "swirling around [a contested issue or prize]",
  intuition:
    "巡る means 'to circle around.' Whenever multiple people argue, compete, or debate *over* a single central prize or thorny question—a treasure, a championship trophy, or a town redevelopment plan—をめぐって puts that disputed jewel right in the middle of the storm.",
  structure: "Noun + をめぐって / をめぐる + Noun",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_tsuite", "g_ni_kanshite", "g_wo_chushin_ni"],
  patterns: ["をめぐって", "をめぐる", "を巡って", "を巡る"],
  guards: [],
  ex: [
    ["たった一つの優勝カップをめぐって、激しい戦いが繰り広げられた。", "A fierce battle unfolded over the single championship cup.", "をめぐって"],
    ["古い校舎の保存をめぐる議論は、夜遅くまで続いた。", "The debate surrounding the preservation of the old schoolhouse went on late into the night.", "をめぐる"],
  ],
});

g({
  id: "g_wo_tsujite",
  pattern: "〜を通じて / 〜を通して",
  reading: "をつうじて / をとおして",
  meaning: "through the medium of ~; all throughout [a season/year]",
  intuition:
    "Two vivid uses share one simple image—passing cleanly *through*! First, as a bridge or channel: 'I made lifelong friends *through* music' (音楽を通して). Second, spanning uninterrupted from start to finish: 'This island stays warm *all year round*' (一年を通じて).",
  structure: "Noun + を通じて / を通して",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_yotte", "g_ni_watatte", "g_wo_he_te"],
  patterns: ["を通じて", "を通して", "をつうじて", "をとおして"],
  guards: [],
  ex: [
    ["共通の趣味を通じて、世代を超えた友達ができた。", "Through a shared hobby, I made friends across generations.", "を通じて"],
    ["この町は四季を通してそれぞれの美しい表情を見せてくれる。", "All throughout the four seasons, this town reveals its own beautiful face.", "を通して"],
  ],
});

g({
  id: "g_wo_towazu",
  pattern: "〜を問わず",
  reading: "をとわず",
  meaning: "regardless of ~; without asking/caring about ~",
  intuition:
    "問う means 'to ask / question,' so を問わず literally sweeps aside boundaries by saying 'we don't even ask about X!' Open to everyone 年齢を問わず ('regardless of age'), running 昼夜を問わず ('day and night alike'), or welcoming beginners 経験を問わず ('regardless of experience').",
  structure: "Noun + を問わず / は問わず",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_kakawarazu", "g_ni_kagirazu", "g_wo_nuki_ni_shite"],
  patterns: ["を問わず", "は問わず", "をとわず"],
  guards: [],
  ex: [
    ["このイベントは年齢や経験を問わず、誰でも自由に参加できます。", "Anyone can join this event freely, regardless of age or experience.", "を問わず"],
    ["彼は昼夜を問わず、行方不明の仲間を探し続けた。", "Day and night alike, he kept searching for his missing friend.", "を問わず"],
  ],
});

g({
  id: "g_wo_moto_ni",
  pattern: "〜をもとに",
  reading: "をもとに",
  meaning: "using A as raw material / creative inspiration",
  intuition:
    "Softer and more creative than official に基づいて! をもとに takes a rough sketch, a memory, a novel, or an interview and shapes something fresh out of it: 'I wrote a song *inspired by* our summer trip' (旅の思い出をもとに曲を作った).",
  structure: "Noun + をもとに (して)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_motozuite", "g_wo_fumaete", "g_wo_chushin_ni"],
  patterns: ["をもとに", "を基に", "を元に"],
  guards: [],
  ex: [
    ["祖母から聞いた昔の思い出をもとに、短い物語を書いてみた。", "Using old memories I heard from my grandmother, I tried writing a short story.", "をもとに"],
    ["アンケート結果をもとに、来月の企画を練り直そう。", "Let's refine next month's plan using the survey results as a base.", "をもとに"],
  ],
});

g({
  id: "g_wo_chushin_ni",
  pattern: "〜を中心に",
  reading: "をちゅうしんに",
  meaning: "centered around ~; with A at the heart",
  intuition:
    "Place a compass needle right on the main hub of activity! Whether a town grew up *around* its old castle (城を中心に), a team rallies *around* its captain, or a storm hits mainly the coastal belt, を中心に instantly shows where the gravity sits.",
  structure: "Noun + を中心に (して / とした)",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_wo_megutte", "g_wo_hajime", "g_wo_moto_ni"],
  patterns: ["を中心に", "を中心として", "を中心とした"],
  guards: [],
  ex: [
    ["この街は古い駅舎を中心に、放射状に広がっている。", "This town radiates outward with the old station building right at its center.", "を中心に"],
    ["若者を中心に、懐かしいフィルムカメラの人気が再燃しているらしい。", "Centered around young people, nostalgic film cameras are apparently booming again.", "を中心に"],
  ],
});

g({
  id: "g_wo_kikkake_ni",
  pattern: "〜をきっかけに",
  reading: "をきっかけに",
  meaning: "with A as the spark / turning point",
  intuition:
    "Life loves tiny sparks that tilt everything in a new direction! Meeting one inspiring mentor, stumbling on a stray book, or moving to a new town—をきっかけに warmly traces how a single moment kicked off a lasting new chapter.",
  structure: "Noun + をきっかけに (して / として)",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_wo_keiki_ni", "g_wo_kawakiri_ni", "g_koto_kara"],
  patterns: ["をきっかけに", "をきっかけとして", "を切っ掛けに"],
  guards: [],
  ex: [
    ["高校の文化祭でギターを弾いたのをきっかけに、音楽の道へ進んだ。", "Playing guitar at my high school festival was the spark that led me down the path of music.", "をきっかけに"],
    ["あの小さな誤解をきっかけに、二人はかえって本音で話せるようになった。", "With that small misunderstanding as a turning point, the two actually became able to speak honestly.", "をきっかけに"],
  ],
});

g({
  id: "g_wo_keiki_ni",
  pattern: "〜を契機に",
  reading: "をけいきに",
  meaning: "with A as a major historical/life catalyst (formal)",
  intuition:
    "The elevated, heavier sibling of をきっかけに! Save を契機に for sweeping, unmistakable turning points—a major law passing, an international treaty, or a life-altering milestone that visibly divides 'before' and 'after.'",
  structure: "Noun + を契機に (して / として)",
  c: "causation",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_wo_kikkake_ni", "g_wo_kawakiri_ni", "g_ni_tomonatte"],
  patterns: ["を契機に", "を契機として", "をけいきに"],
  guards: [],
  ex: [
    ["その出会いを契機に、彼の作風は大きく変化していった。", "With that encounter as a turning point, his artistic style shifted dramatically.", "を契機に"],
    ["結婚を契機に、都会を離れて自然豊かな町へ移住した。", "Using marriage as the catalyst, they left the city and moved to a nature-rich town.", "を契機に"],
  ],
});

g({
  id: "g_wo_komete",
  pattern: "〜を込めて",
  reading: "をこめて",
  meaning: "pouring [gratitude, prayers, heart] into ~",
  intuition:
    "One of the tenderest expressions in Japanese! 込める means packing something full of invisible human feeling—pouring gratitude into a handwritten card (感謝を込めて), folding a wish into a paper crane (願いを込めて), or putting all your heart into a single melody (心を込めて).",
  structure: "Emotion / Heart Noun + を込めて / を込めた + Noun",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_tame_ni", "g_okagede", "g_te_yamanai"],
  patterns: ["を込めて", "を込めた", "をこめて", "をこめた"],
  guards: [],
  ex: [
    ["これまでの感謝の気持ちを込めて、手紙を書きました。", "I wrote this letter pouring all my gratitude up until now into it.", "を込めて"],
    ["一音一音に祈りを込めた演奏に、会場全体が静まり返った。", "At the performance with a prayer poured into every single note, the whole hall fell silent.", "を込めた"],
  ],
});

g({
  id: "g_wo_nuki_ni_shite",
  pattern: "〜を抜きにして",
  reading: "をぬきにして",
  meaning: "setting A aside; without A, B is impossible",
  intuition:
    "抜き means pulling something clean out! Used briskly ('Let's skip the stiff greetings and get straight to business!' — 堅苦しい挨拶は抜きにして), it clears away fluff. Paired with a negative ('*Without* her help, we couldn't talk about this victory'), it honors something utterly indispensable.",
  structure: "Noun + を抜きにして (は) / は抜きにして",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_nuki_de", "g_wa_sateoki", "g_naide_zuni"],
  patterns: ["を抜きにして", "は抜きにして", "をぬきにして", "はぬきにして"],
  guards: [],
  ex: [
    ["今日はお世辞を抜きにして、率直な感想を聞かせてほしい。", "Today, setting flattery aside, I want to hear your candid impressions.", "を抜きにして"],
    ["彼の支えを抜きにしては、この計画の成功は語れない。", "Without his support, you can't even talk about this project's success.", "を抜きにしては"],
  ],
});

g({
  id: "g_ni_kakawarazu",
  pattern: "〜にかかわらず",
  reading: "にかかわらず",
  meaning: "irrespective of ~; whether A or not",
  intuition:
    "Stands completely steady no matter which way the variable swings! Pair it with an opposing pair ('whether sunny or rainy' — 晴れか雨かにかかわらず, 'whether you like it or not' — 好き嫌いにかかわらず) to say the rule or outcome never budges.",
  structure: "Noun / Opposing Pair + にかかわらず / に拘わらず",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_mo_kakawarazu", "g_wo_towazu", "g_ni_shiro"],
  patterns: ["にかかわらず", "に関わらず", "に拘わらず", "に拘らず"],
  guards: ["にもかかわらず", "にも関わらず"],
  ex: [
    ["天候にかかわらず、明日のマラソン大会は予定通り開催されます。", "Regardless of the weather, tomorrow's marathon will be held as scheduled.", "にかかわらず"],
    ["勝敗にかかわらず、全力を出し切った選手たちに拍手を送りたい。", "Irrespective of win or loss, I want to applaud the players who gave it their all.", "にかかわらず"],
  ],
});

g({
  id: "g_ni_mo_kakawarazu",
  pattern: "〜にもかかわらず",
  reading: "にもかかわらず",
  meaning: "despite ~; in spite of ~ (crisp, dramatic contrast)",
  intuition:
    "Just add も to にかかわらず and it transforms from 'regardless of' into a bold, formal 'EVEN THOUGH!' Much stronger and more poised than everyday のに, it shines in stories, essays, and dramatic admiration: 'Despite running a fever, she finished the entire concert!'",
  structure: "Plain Clause (no だ) / Noun + にもかかわらず",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_noni", "g_ni_kakawarazu", "g_to_wa_ie"],
  patterns: ["にもかかわらず", "にも関わらず", "にも拘わらず"],
  guards: [],
  ex: [
    ["激しい雨にもかかわらず、会場には大勢のファンが駆けつけた。", "Despite the driving rain, huge crowds of fans rushed to the venue.", "にもかかわらず"],
    ["何度も注意したにもかかわらず、彼はまた同じ失敗を繰り返した。", "Even though I warned him repeatedly, he repeated the exact same mistake again.", "にもかかわらず"],
  ],
});

g({
  id: "g_ni_hanshite",
  pattern: "〜に反して",
  reading: "にはんして",
  meaning: "contrary to [expectations, rules, or hopes]",
  intuition:
    "反する means 'to go straight against the grain.' When reality flips everyone's predictions upside down ('*Contrary to* expectations, the underdog won!' — 予想に反して), or an act violates a principle ('*against* my own wishes' — 意に反して), に反して draws that clean 180-degree reversal.",
  structure: "Noun + に反して / に反し / に反する + Noun",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_mo_kakawarazu", "g_ni_taishite", "g_ni_kotaete"],
  patterns: ["に反して", "に反し", "に反する", "にはんして"],
  guards: [],
  ex: [
    ["事前の予想に反して、試合は序盤から白熱した接戦になった。", "Contrary to pre-game predictions, the match became a fiery neck-and-neck battle from the start.", "に反して"],
    ["自分の意思に反する決断を下すのは、誰にとっても苦しいものだ。", "Making a decision contrary to one's own will is painful for anyone.", "に反する"],
  ],
});

g({
  id: "g_ni_shite_mo",
  pattern: "〜にしても",
  reading: "にしても",
  meaning: "even granting A; whether A or B",
  intuition:
    "A flexible conversational cousin of としても! Use it solo to concede a point before raising an eyebrow ('Even granting he was busy, one quick text wouldn't have hurt!'), or pair two alternatives ('Whether we go by train or car, let's leave early' — 電車にしても車にしても).",
  structure: "Noun / Plain Clause + にしても",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_shiro", "g_to_shite_mo", "g_ni_shitatte"],
  patterns: ["にしても"],
  guards: [],
  ex: [
    ["いくら冗談だったにしても、あれは少し言いすぎだよ。", "Even granting it was meant as a joke, that was going a bit too far.", "にしても"],
    ["賛成するにしても反対するにしても、まず全員の話を聞こう。", "Whether we agree or disagree, let's hear everyone out first.", "にしても"],
  ],
});

g({
  id: "g_ni_shiro",
  pattern: "〜にしろ / 〜にせよ",
  reading: "にしろ / にせよ",
  meaning: "even if ~; whether A or B (crisper, punchier)",
  intuition:
    "Literally built from the imperative of する ('make it A!'), にしろ (spoken-neutral) and にせよ (crisp/written) snap even tighter than にしても! 'Whether you go or stay, decide cleanly' (行くにしろ残るにしろ) or 'Even if it's true, keep a cool head.'",
  structure: "Noun / Plain Clause + にしろ / にせよ",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_shite_mo", "g_ni_kakawarazu", "g_to_shite_mo"],
  patterns: ["にしろ", "にせよ"],
  guards: [],
  ex: [
    ["何をするにしろ、まずは基本をしっかり固めることが大切だ。", "No matter what you do, building a solid foundation in the basics comes first.", "にしろ"],
    ["たとえ小さな一歩にせよ、確実に前進していることに変わりはない。", "Even if it's only a tiny step, it's unmistakably still moving forward.", "にせよ"],
  ],
});

g({
  id: "g_to_shite_wa",
  pattern: "〜としては",
  reading: "としては",
  meaning: "speaking from the position/perspective of ~",
  intuition:
    "Add contrastive は to として and you step thoughtfully into a specific pair of shoes: 'Speaking *for myself*, I'd love to try it' (私としては), or 'From the *school's* standpoint, safety comes first.' Warm, diplomatic, and respectful of other viewpoints.",
  structure: "Person / Role Noun + としては",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_to_shite", "g_ni_totte", "g_kara_itte"],
  patterns: ["としては"],
  guards: [],
  ex: [
    ["私としては、今のやり方をもう少し続けてみたいと考えています。", "Speaking from my perspective, I'd like to keep trying the current approach a bit longer.", "としては"],
    ["親としては、子どもが元気に笑っていてくれるだけで十分なんだよ。", "As a parent, just seeing your child laugh in good health is more than enough.", "としては"],
  ],
});

g({
  id: "g_ni_kuwaete",
  pattern: "〜に加えて",
  reading: "にくわえて",
  meaning: "in addition to A, also B",
  intuition:
    "加える means 'to add on top.' Clean, crisp, and factual—great for stacking ingredients, features, or compounding weather conditions ('In addition to fierce wind, heavy rain began pounding down' — 強い風に加えて大雨まで降り出した).",
  structure: "Noun + に加えて / に加え",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ue_ni", "g_dake_de_naku", "g_nomi_narazu"],
  patterns: ["に加えて", "に加え", "にくわえて"],
  guards: [],
  ex: [
    ["豊かな自然に加えて、この町には温かい人情が息づいている。", "In addition to its rich nature, warm human kindness thrives in this town.", "に加えて"],
    ["円安に加え、原材料費の高騰が店を直撃した。", "On top of the weak yen, soaring raw material costs hit the shop directly.", "に加え"],
  ],
});

g({
  id: "g_nomi_narazu",
  pattern: "〜のみならず",
  reading: "のみならず",
  meaning: "not merely A, but also B (elevated / written)",
  intuition:
    "のみ is the classical twin of だけ ('only'), so のみならず literally means 'not stopping at A alone!' It carries the poise of speeches, documentaries, and grand narrative voiceovers: 'Not only in Japan, her films are beloved across the globe.'",
  structure: "Noun / Plain Clause (no だ) + のみならず",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_dake_de_naku", "g_bakari_ka", "g_ni_kagirazu"],
  patterns: ["のみならず"],
  guards: [],
  ex: [
    ["その発見は科学界のみならず、私たちの日常をも大きく変えた。", "That discovery reshaped not only the scientific world, but our everyday lives as well.", "のみならず"],
    ["彼は優れた選手であるのみならず、後輩思いの素晴らしい指導者でもある。", "Not merely a gifted athlete, he is also a wonderful mentor who cares deeply for juniors.", "のみならず"],
  ],
});

g({
  id: "g_mushiro",
  pattern: "むしろ〜",
  reading: "むしろ",
  meaning: "rather ~; if anything, B rather than A",
  intuition:
    "When comparing two feelings or possibilities, むしろ gently tips the balance toward the truer or more surprising one: 'I'm not sad—*if anything*, I feel relieved!' (悲しいというより、むしろほっとしている). Often teams up beautifully with というより or ほうが.",
  structure: "(Aより / というより) + むしろ + B",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_to_iu_yori", "g_yori_no_hou_ga", "g_gurai_nara"],
  patterns: ["むしろ", "寧ろ"],
  guards: [],
  ex: [
    ["失敗を怖がるより、むしろ挑戦しないことの方がもったいないよ。", "Rather than fearing failure, not trying at all is what's truly a waste.", "むしろ"],
    ["一人で旅するのは寂しくない？ — いや、むしろ自由で楽しいよ。", "Isn't traveling solo lonely? — No, if anything it's freeing and fun!", "むしろ"],
  ],
});

g({
  id: "g_ka_to_omou_to",
  pattern: "〜かと思うと / 〜かと思ったら",
  reading: "かとおもうと / かとおもったら",
  meaning: "scarcely had A happened when suddenly B!",
  intuition:
    "Even snappier and more astonished than plain と思ったら! Adding か catches that split-second flicker of 'Wait, did A just happen—WHOA, now B?!'—like lightning flashing and thunder shaking the glass a blink later, or a moody toddler flipping from tears to giggles.",
  structure: "Verb-た + かと思うと / かと思ったら",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_to_omottara", "g_ta_totan", "g_ka_nai_ka_no_uchi_ni"],
  patterns: ["かと思うと", "かと思ったら"],
  guards: [],
  ex: [
    ["稲妻が光ったかと思うと、すぐ頭上で激しい雷鳴が轟いた。", "Scarcely had the lightning flashed when fierce thunder roared right overhead.", "かと思うと"],
    ["ようやく宿題が終わったかと思ったら、今度は別の課題が見つかった。", "Just when I thought I'd finally finished my homework, another assignment turned up.", "かと思ったら"],
  ],
});

g({
  id: "g_ka_to_ieba",
  pattern: "〜かと言えば",
  reading: "かといえば",
  meaning: "if you ask whether A — well, actually not quite!",
  intuition:
    "A sly, articulate rhetorical turn: first you float the obvious assumption ('If you ask whether cheap means low quality...'), and then you smoothly knock it down ('...that's actually not true at all!'). You can also use it to add a sharp contrast: 'On one hand A, and yet on the other B.'",
  structure: "Plain Clause + かと言えば / かというと",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_to_ieba", "g_to_iu_wake_dewa_nai", "g_wake_ja_nai"],
  patterns: ["かと言えば", "かといえば", "かと言うと", "かというと"],
  guards: [],
  ex: [
    ["都会の生活は便利だが、じゃあ毎日が充実しているかと言えば、そうとも限らない。", "City life is convenient, yet if you ask whether every day feels fulfilling, not necessarily.", "かと言えば"],
    ["英語が苦手かというと、読むこと自体はそんなに嫌いじゃないんだ。", "If you ask whether I'm bad at English, actually I don't mind reading itself.", "かというと"],
  ],
});

g({
  id: "g_ka_nai_ka_no_uchi_ni",
  pattern: "〜か〜ないかのうちに",
  reading: "か〜ないかのうちに",
  meaning: "before A had even finished happening, B broke in!",
  intuition:
    "Zoom into a razor-thin sliver of time! Repeat the same verb as positive + negative ('whether it finished or hadn't quite finished yet...') right before うちに: 'Before the bell had even finished ringing, the students burst out of the classroom!' Pure cinematic immediacy.",
  structure: "Verb (dict / た) + か + Verb-ない + かのうちに",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_uchi_ni", "g_ta_totan", "g_ya_ina_ya"],
  patterns: ["ないかのうちに", "ないかの内に"],
  guards: [],
  ex: [
    ["終業のチャイムが鳴り終わるか終わらないかのうちに、みんな教室を飛び出した。", "Before the final bell had even finished ringing, everyone bolted out of the classroom.", "終わるか終わらないかのうちに"],
    ["布団に入って目を閉じたか閉じないかのうちに、深い眠りに落ちていた。", "Scarcely had I slipped under the covers and closed my eyes when I fell fast asleep.", "閉じたか閉じないかのうちに"],
  ],
});

g({
  id: "g_nuki_de",
  pattern: "〜抜きで",
  reading: "ぬきで",
  meaning: "without ~; skipping [the usual ingredient or step]",
  intuition:
    "At a sushi bar, わさび抜きでお願いします! ('No wasabi, please!') is one of the most useful phrases in Japan! Beyond food, it casually skips anything usually bundled in—'Let's skip the formalities' (堅苦しい話は抜きで) or 'working straight through without lunch' (昼飯抜きで).",
  structure: "Noun + 抜きで / 抜きの / 抜きにして",
  c: "spoken",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_wo_nuki_ni_shite", "g_naide_zuni", "g_koto_nashi_ni"],
  patterns: ["抜きで", "抜きの", "ぬきで", "わさび抜き", "冗談抜き"],
  guards: ["を抜きにして", "は抜きにして"],
  ex: [
    ["すみません、ネギ抜きでお願いできますか。", "Excuse me, could I get that without green onions, please?", "抜きで"],
    ["冗談抜きで、君のアドバイスがなかったら危なかったよ。", "All jokes aside, without your advice I would've been in trouble.", "冗談抜きで"],
  ],
});

g({
  id: "g_shidai_de",
  pattern: "〜次第で / 〜次第だ",
  reading: "しだいで / しだいだ",
  meaning: "hinges completely on ~; it's all up to ~",
  intuition:
    "Where Verb + 次第 means 'as soon as,' Noun + 次第だ hands over the steering wheel: 'Whether we succeed is *all up to* our effort!' (自分たちの努力次第だ) or 'The mood shifts *depending on* the lighting.' Empowering, crisp, and motivational.",
  structure: "Noun + 次第だ / 次第で / 次第では",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_shidai", "g_shidai_ni", "g_ni_yotte"],
  patterns: ["次第だ", "次第です", "次第で", "次第では", "しだいだ", "しだいで"],
  guards: ["次第に"],
  ex: [
    ["未来がどう変わるかは、これからの私たちの選択次第だ。", "How the future changes depends entirely on the choices we make from here.", "次第だ"],
    ["工夫次第で、狭い部屋でも驚くほど心地よい空間になるよ。", "Depending on your ingenuity, even a tiny room can become a wonderfully cozy space.", "次第で"],
  ],
});

g({
  id: "g_shidai_ni",
  pattern: "〜次第に",
  reading: "しだいに",
  meaning: "gradually; little by little over time",
  intuition:
    "A smooth, literary twin of だんだん! Watch mist lift off a valley (霧が次第に晴れていく) or two shy strangers steadily warm up to one another. Slightly more poised and story-like than everyday だんだん, yet completely warm and readable.",
  structure: "次第に + Gradual Change Clause",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "formal",
  near: ["g_ni_tsurete", "g_tsutsu_aru", "g_shidai_de"],
  patterns: ["次第に", "しだいに"],
  guards: [],
  ex: [
    ["日が昇るにつれ、辺りを包んでいた朝霧は次第に晴れていった。", "As the sun rose, the morning mist wrapping the landscape gradually cleared away.", "次第に"],
    ["最初は戸惑っていた彼女も、次第にこの町の暮らしに馴染んでいった。", "Though bewildered at first, she gradually grew comfortable with life in this town.", "次第に"],
  ],
});

g({
  id: "g_koto_dakara",
  pattern: "〜ことだから",
  reading: "ことだから",
  meaning: "knowing how [person] always is, surely...",
  intuition:
    "Affectionate, knowing prediction based on someone's unmistakable personality! 'Knowing how meticulous she is, she probably checked the route three times already' (几帳面な彼女のことだから). Always shows you really *know* the person you're talking about.",
  structure: "Person Noun + のことだから",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_mono_dakara", "g_ni_chigainai", "g_ni_kagitte"],
  patterns: ["ことだから", "事だから"],
  guards: [],
  ex: [
    ["負けず嫌いな彼のことだから、きっと今ごろ必死に練習しているはずだ。", "Knowing how competitive he is, he's surely practicing like crazy right about now.", "ことだから"],
    ["優しい母のことだから、きっと玄関で温かく迎えてくれるよ。", "Knowing my gentle mother, she'll surely welcome us warmly right at the door.", "ことだから"],
  ],
});

g({
  id: "g_mono_nara",
  pattern: "〜ものなら",
  reading: "ものなら",
  meaning: "if by some miracle you could ~; if you dare to ~!",
  intuition:
    "Two wonderfully vivid flavors! With a *potential* verb (戻れるものなら 'If only I could turn back time...'), it sighs with wistful yearning for the nearly impossible. With a regular action verb (嘘をつこうものなら 'If you dare tell a lie...'), it flashes a stern warning of dire fallout!",
  structure: "Potential Verb + ものなら (if only) / Volitional・Dict Verb + ものなら (if you dare)",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_to_shitara", "g_nara_cond", "g_ba_ii_noni"],
  patterns: ["ものなら", "もんなら", "うものなら"],
  guards: [],
  ex: [
    ["やり直せるものなら、あの日の朝にもう一度戻ってみたい。", "If it were somehow possible to redo it, I'd want to go back to that morning once more.", "やり直せるものなら"],
    ["できるもんなら、君も一緒にやってみなよ。", "If you think you can pull it off, try doing it right alongside me!", "できるもんなら"],
  ],
});

g({
  id: "g_mono_ga_aru",
  pattern: "〜ものがある",
  reading: "ものがある",
  meaning: "has an undeniable, deeply felt quality of ~",
  intuition:
    "Adds quiet literary weight to a deeply felt impression: 'There is something truly breathtaking about his craft' (目を見張るものがある), or 'There's a subtle unease I can't quite shake' (どこか不安なものがある). Instead of shouting an adjective, you let the feeling resonate.",
  structure: "Plain Verb・い-adj / な-adjな + ものがある",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_mon_da", "g_to_iu_mono_da", "g_te_naranai"],
  patterns: ["ものがある", "ものがあります", "ものがあった"],
  guards: ["たいものがある", "食べるものがある", "買うものがある", "見るものがある", "飲むものがある"],
  ex: [
    ["彼女の真っ直ぐな歌声には、聴く人の心を震わせるものがある。", "Her sincere singing voice has something unmistakable that stirs every listener's heart.", "ものがある"],
    ["古い町並みを歩くと、どこか胸に迫るものがあるね。", "Walking through the old townscape, there's something quietly moving about it.", "ものがある"],
  ],
});

g({
  id: "g_mono_da_wish",
  pattern: "〜たいものだ",
  reading: "たいものだ",
  meaning: "deeply yearning / hoping someday to ~",
  intuition:
    "Wrap everyday 〜たい in reflective ものだ and a passing wish deepens into a genuine life dream! Compare 日本へ行きたい ('I want to go to Japan') with 一度でいいから宇宙から地球を見てみたいものだ ('How I truly long to see Earth from space, even just once!').",
  structure: "Verb-たい + ものだ / もんだ",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_tai", "g_mon_da", "g_nai_mono_ka"],
  patterns: ["たいものだ", "たいものです", "たいもんだ", "たいものだね"],
  guards: [],
  ex: [
    ["いつまでも彼のように、少年のような好奇心を持ち続けたいものだ。", "I truly hope to keep a childlike curiosity forever, just like him.", "持ち続けたいものだ"],
    ["いつか自分の手で小さな庭を育ててみたいものですね。", "Someday I'd truly love to tend a little garden with my own hands.", "みたいものですね"],
  ],
});

g({
  id: "g_mono_dewa_nai",
  pattern: "〜ものではない",
  reading: "ものではない",
  meaning: "one really shouldn't ~ (timeless life wisdom)",
  intuition:
    "Flip reflective ものだ into the negative to share gentle, universal moral common sense: 'You really shouldn't laugh at someone else's dream' (人の夢を笑うものではない). Softer and wiser than a sharp rule—like a grandfather sharing a quiet truth over tea.",
  structure: "Verb (Dictionary Form) + ものではない / もんじゃない",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_mon_da", "g_beki_da", "g_te_wa_ikenai"],
  patterns: ["ものではない", "もんじゃない", "ものではありません"],
  guards: [],
  ex: [
    ["どんなに腹が立っても、陰で人の悪口を言うものではないよ。", "No matter how upset you are, you really shouldn't talk badly about people behind their backs.", "言うものではない"],
    ["一度口にした約束は、そう簡単に破るもんじゃない。", "Once you've spoken a promise aloud, it's not something you break so lightly.", "破るもんじゃない"],
  ],
});

g({
  id: "g_ni_hoka_naranai",
  pattern: "〜にほかならない",
  reading: "にほかならない",
  meaning: "is nothing other than ~!; purely and simply ~",
  intuition:
    "Literally 'it does not become anything outside of A!' Strip away all excuses and point straight at the core truth: 'This victory is *nothing other than* the fruit of everyone's daily sweat!' Emphatic, eloquent, and deeply persuasive.",
  structure: "Noun / Clause + にほかならない / に他ならない",
  c: "causation",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_ni_suginai", "g_koso", "g_kara_koso"],
  patterns: ["にほかならない", "に他ならない", "にほかなりません"],
  guards: [],
  ex: [
    ["彼が厳しく指導するのは、君の才能を誰よりも信じているからにほかならない。", "The reason he coaches you so strictly is none other than believing in your talent most of all.", "にほかならない"],
    ["この成功は、チーム全員の粘り強い努力の賜物に他ならない。", "This success is nothing other than the fruit of the entire team's stubborn perseverance.", "に他ならない"],
  ],
});

g({
  id: "g_ni_suginai",
  pattern: "〜にすぎない",
  reading: "にすぎない",
  meaning: "is nothing more than ~; merely ~",
  intuition:
    "Cut grand hype cleanly down to size! Literally 'does not go past A,' にすぎない frames something as *merely* a small piece of a bigger picture: 'That's *only* a rumor' (噂にすぎない) or 'What we've seen so far is *merely* the beginning!'",
  structure: "Noun / Plain Verb・Adj + にすぎない / に過ぎない",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_hoka_naranai", "g_dake", "g_kurai_no_mono_da"],
  patterns: ["にすぎない", "に過ぎない", "にすぎません", "に過ぎません", "にすぎなかった"],
  guards: [],
  ex: [
    ["今はまだほんの序章にすぎない。本当の勝負はこれからだ。", "Right now is merely the prologue. The real battle begins from here.", "にすぎない"],
    ["私にできたのは、ほんの少し背中を押したに過ぎません。", "All I did was nothing more than give a gentle little push from behind.", "に過ぎません"],
  ],
});

g({
  id: "g_ni_soui_nai",
  pattern: "〜に相違ない",
  reading: "にそういない",
  meaning: "undoubtedly ~; beyond a shadow of a doubt (formal)",
  intuition:
    "The razor-sharp formal twin of に違いない! 相違 means 'discrepancy,' so に相違ない declares with calm courtroom or detective authority that there is zero discrepancy between the clues and your conclusion.",
  structure: "Plain Clause (no だ) / Noun + に相違ない",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_ni_chigainai", "g_ni_kimatte_iru", "g_hazu_da"],
  patterns: ["に相違ない", "にそういない", "に相違ありません"],
  guards: [],
  ex: [
    ["現場に残された筆跡から見て、本人の手紙に相違ない。", "Judging from the handwriting left at the scene, it is undoubtedly their own letter.", "に相違ない"],
    ["この決定が今後の流れを大きく左右するに相違ありません。", "This decision will beyond a doubt heavily sway the course ahead.", "に相違ありません"],
  ],
});

g({
  id: "g_ni_tarinai",
  pattern: "〜に足りない / 〜に足る",
  reading: "にたりない / にたる",
  meaning: "not worth ~ / truly worthy of ~",
  intuition:
    "Measure whether something clears the bar of respect! 信頼に足る人物 ('a person genuinely worthy of trust') honors deep reliability, while 恐れるに足りない ('not even worth fearing') or 取るに足りない ('trivial / beneath notice') calmly brushes away minor worries.",
  structure: "Noun / Verb (dict) + に足りない / に足らない / に足る",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_taeru", "g_ni_suginai", "g_hodo_no_koto_dewa_nai"],
  patterns: ["に足りない", "に足らない", "に足る", "取るに足ら", "恐れるに足り", "信頼に足る"],
  guards: [],
  ex: [
    ["そんな小さな噂など、まったく気にするに足りないよ。", "A petty rumor like that isn't even worth worrying about.", "に足りない"],
    ["彼はどんな危機でも揺るがない、心から信頼に足る仲間だ。", "He is a companion truly worthy of wholehearted trust, unshaken in any crisis.", "信頼に足る"],
  ],
});

// ============================================================================
// CHAPTER 5B: JLPT N2 NUANCED MODALITY, EXTENT & PERSPECTIVE (~40 entries)
// ============================================================================

g({
  id: "g_ni_kotaete",
  pattern: "〜に応えて",
  reading: "にこたえて",
  meaning: "rising to / living up to [expectations, hopes, applause]",
  intuition:
    "When fans cheer for an encore, or a mentor believes in you, に応えて means answering their hopes with wholehearted action! 'Living up to everyone's expectations, she hit the game-winning shot' (みんなの期待に応えて). Always warm, appreciative, and purposeful.",
  structure: "Noun (期待 / 要望 / 声) + に応えて / に応え / に応えた",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_oujite", "g_ni_hanshite", "g_wo_komete"],
  patterns: ["に応えて", "に応え", "に応えた", "にこたえて"],
  guards: [],
  ex: [
    ["ファンの熱い声援に応えて、バンドはアンコールを二曲披露した。", "Answering the fans' passionate cheers, the band performed two encore songs.", "に応えて"],
    ["周囲の期待に応えようと、彼は誰よりも早く練習場に現れた。", "Determined to live up to everyone's hopes, he showed up to practice earlier than anyone.", "に応えよう"],
  ],
});

g({
  id: "g_ni_tsuke",
  pattern: "〜につけ",
  reading: "につけ",
  meaning: "whenever A happens, feeling B wells up; whether A or B",
  intuition:
    "Two gentle, reflective uses! Solo after a sight or thought (写真を見るにつけ 'every time I glance at that photo...'), it gently stirs an involuntary memory or feeling. Paired with opposites (嬉しいにつけ悲しいにつけ 'in joy and in sorrow alike'), it promises constancy across every mood.",
  structure: "Verb (dict) / Adj / Noun + につけ (て)",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_tabi_ni", "g_ni_shite_mo", "g_te_naranai"],
  patterns: ["につけ", "につけて", "につけても", "見るにつけ", "聞くにつけ", "思うにつけ"],
  guards: ["身につけ", "気をつけ", "名づけ", "火をつけ"],
  ex: [
    ["春の風が吹くにつけ、卒業式の日のことを思い出す。", "Whenever the spring breeze blows, I find myself remembering graduation day.", "吹くにつけ"],
    ["いいにつけ悪いにつけ、あの出来事が私たちの絆を深めた。", "For better or for worse, that event deepened our bond.", "につけ"],
  ],
});

g({
  id: "g_ni_tsuki",
  pattern: "〜につき",
  reading: "につき",
  meaning: "due to ~ (posted notice); per [unit]",
  intuition:
    "Spot this everywhere on signs across Japan! 工事中につき通行止め ('Road closed due to construction') or 会員様お一人につき一枚 ('One ticket per member'). Crisp, official, and ultra-practical for real-world reading.",
  structure: "Noun + につき",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_tame_ni", "g_ni_yotte", "g_ni_kagiri"],
  patterns: ["につき"],
  guards: ["について", "につきて"],
  ex: [
    ["ただいま改装工事中につき、来週月曜まで休業いたします。", "Due to renovation work currently underway, we will be closed until next Monday.", "につき"],
    ["こちらの限定スイーツはお一人様につき二つまでとさせていただきます。", "These limited sweets are limited to two per person.", "につき"],
  ],
});

g({
  id: "g_ni_sakidatte",
  pattern: "〜に先立って",
  reading: "にさきだって",
  meaning: "prior to ~; ahead of [an official event or launch]",
  intuition:
    "More ceremonial and structured than everyday 前に! When a press briefing precedes a grand opening, or rehearsals come ahead of a concert tour (全国ツアーに先立って), に先立って frames the purposeful prelude.",
  structure: "Noun + に先立って / に先立ち / に先立つ + Noun",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_mae_ni", "g_ni_atari", "g_ni_saishite"],
  patterns: ["に先立って", "に先立ち", "に先立つ", "にさきだって"],
  guards: [],
  ex: [
    ["映画の公開に先立って、都内で先行試写会が開かれた。", "Ahead of the film's release, an advance screening was held in Tokyo.", "に先立って"],
    ["新学期の開始に先立ち、教室の机をすべて入れ替えた。", "Prior to the start of the new term, we replaced every desk in the classroom.", "に先立ち"],
  ],
});

g({
  id: "g_ni_kagiri",
  pattern: "〜に限り",
  reading: "にかぎり",
  meaning: "exclusively limited to ~ (special offer or strict rule)",
  intuition:
    "Draw a bright velvet rope around a special exception! 本日に限り全品半額 ('For today only, everything is half off!'), or 先着五十名様に限り ('Limited strictly to the first 50 guests!'). Crisp, courteous, and unmistakable on posters and announcements.",
  structure: "Noun + に限り / に限って",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_kagiri", "g_ni_kagitte", "g_wo_kagiri_ni"],
  patterns: ["に限り", "にかぎり"],
  guards: ["に限らず", "に限る", "に限って"],
  ex: [
    ["本日雨の日に限り、コーヒーのおかわりが一杯無料です。", "Exclusively for today's rainy weather, one coffee refill is free.", "に限り"],
    ["会員の方に限り、閉館後も一時間ご利用いただけます。", "Limited strictly to members, you may use the space for an extra hour after closing.", "に限り"],
  ],
});

g({
  id: "g_wo_kagiri_ni",
  pattern: "〜を限りに",
  reading: "をかぎりに",
  meaning: "with A as the very last time/final boundary",
  intuition:
    "Draw a solemn curtain on an era! 'With today as my final day, I retire from the team' (今日を限りに引退する), or 'With that sunset as the cutoff, the old bridge closed forever.' Carries quiet finality and dignity.",
  structure: "Time / Milestone Noun + を限りに",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_kagiri", "g_ni_kagiri", "g_wo_motte"],
  patterns: ["を限りに", "をかぎりに"],
  guards: [],
  ex: [
    ["今月末を限りに、五十年続いたこの老舗書店は幕を下ろす。", "With the end of this month as its final day, this fifty-year-old bookstore closes its doors.", "を限りに"],
    ["今日を限りに、過去の迷いはすべて断ち切ることにした。", "With today as the final line, I decided to cut off all past hesitation.", "を限りに"],
  ],
});

g({
  id: "g_kagiri_dewa",
  pattern: "〜限りでは",
  reading: "かぎりでは",
  meaning: "as far as [my knowledge / what I saw] goes",
  intuition:
    "Humble, careful precision! Before stating a fact, 私の知る限りでは ('As far as I know...') or 調べた限りでは ('As far as I checked...') honestly marks the boundary of your own evidence so you never overclaim.",
  structure: "Verb (dict / た / ている) + 限り(では)",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kagiri", "g_kara_suru_to", "g_ni_yoru_to"],
  patterns: ["限りでは", "かぎりでは", "知る限り", "見る限り", "聞く限り"],
  guards: [],
  ex: [
    ["私が知る限りでは、彼が約束を破ったことは一度もない。", "As far as I know, he has never broken a promise even once.", "知る限りでは"],
    ["外から見る限り、建物に大きな傷みはなさそうだ。", "As far as I can tell from the outside, the building doesn't look badly damaged.", "見る限り"],
  ],
});

g({
  id: "g_te_kara_de_nai_to",
  pattern: "〜てからでないと",
  reading: "てからでないと",
  meaning: "not until after A is done can B happen",
  intuition:
    "Locks two steps into strict non-negotiable order! 'You can't go play *until after* you've finished your homework' (宿題を終わらせてからでないと遊びに行けない) or 'We can't judge *until after* we hear both sides.'",
  structure: "Verb-て + からでないと / からでなければ ... Negative",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_te_kara", "g_nai_koto_niwa", "g_te_hajimete"],
  patterns: ["てからでないと", "でからでないと", "てからでなければ", "でからでなければ", "てからじゃないと"],
  guards: [],
  ex: [
    ["自分の目で確かめてからでないと、軽々しく結論は出せない。", "Not until after checking with my own eyes can I jump to any conclusion.", "確かめてからでないと"],
    ["手を洗ってからじゃないと、おやつは食べちゃダメだよ。", "You can't eat snacks until after you've washed your hands.", "洗ってからじゃないと"],
  ],
});

g({
  id: "g_te_iru_baai_ja_nai",
  pattern: "〜ている場合じゃない",
  reading: "ているばあいじゃない",
  meaning: "this is no time to be doing ~!",
  intuition:
    "Urgent, human, and straight out of a race against the clock! 'The fire alarm is ringing—this is *no time to be* packing souvenirs!' (のんびりしている場合じゃない!). More urgent and action-oriented than reflective 〜どころではない.",
  structure: "Verb-ている + 場合じゃない / 場合ではない",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_dokoro_dewa_nai", "g_te_wa_irarenai", "g_dokoro_no_sawagi"],
  patterns: ["ている場合じゃない", "でいる場合じゃない", "ている場合ではない", "てる場合じゃない", "場合じゃない"],
  guards: [],
  ex: [
    ["おい、ケンカしている場合じゃないぞ！門が閉まっちまう！", "Hey, this is no time to be bickering! The gate's about to close!", "している場合じゃない"],
    ["落ち込んでる場合じゃない。今からでもできることを探そう。", "Now's no time to mope. Let's look for what we can still do right now.", "落ち込んでる場合じゃない"],
  ],
});

g({
  id: "g_te_miseru",
  pattern: "〜てみせる",
  reading: "てみせる",
  meaning: "fierce vow: 'I'll prove/show you I can do ~!'",
  intuition:
    "Literally 'do A and *show* it right before their eyes!' Whether a chef gracefully demonstrating a knife trick (ちょっとやってみせるね) or an anime underdog vowing with burning eyes 必ず勝ってみせる! ('Watch me—I *will* win!'), てみせる radiates bold confidence.",
  structure: "Verb-て + みせる / 見せる",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_te_miru", "g_te_yaru", "g_nuku"],
  patterns: ["てみせる", "でみせる", "て見せる", "てみせた", "てみせます", "てみせよう"],
  guards: [],
  ex: [
    ["見ていろよ、一年後には必ず自分の店を持ってみせる！", "Just you watch—in one year, I swear I'll have my own shop!", "持ってみせる"],
    ["彼女は鮮やかな手つきで折り鶴を折ってみせた。", "With crisp, graceful hands, she folded a paper crane right before our eyes.", "折ってみせた"],
  ],
});

g({
  id: "g_te_yamanai",
  pattern: "〜てやまない",
  reading: "てやまない",
  meaning: "never-ending heartfelt wish/prayer/hope",
  intuition:
    "やむ means 'to cease' (like rain stopping). So 願ってやまない ('hoping without end') or 愛してやまない ('loving endlessly') pours deep, formal, timeless devotion into a wish—beloved in heartfelt farewell speeches, wedding toasts, and tribute dedications.",
  structure: "Emotion/Wish Verb-て + やまない / 止まない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_wo_komete", "g_te_naranai", "g_kagiri_da"],
  patterns: ["てやまない", "でやまない", "て止まない", "てやみません"],
  guards: [],
  ex: [
    ["皆様のご健康とご多幸を、心よりお祈りしてやみません。", "From the bottom of my heart, I ceaselessly pray for your health and happiness.", "お祈りしてやみません"],
    ["ここは彼が一生愛してやまなかった、思い出の海辺だ。", "This is the seaside of memories that he loved endlessly his whole life.", "愛してやまなかった"],
  ],
});

g({
  id: "g_te_shikaru_beki",
  pattern: "〜てしかるべきだ",
  reading: "てしかるべきだ",
  meaning: "rightly deserves to ~; naturally ought to ~",
  intuition:
    "Carries strong, dignified moral weight: 'Someone who worked that selflessly *rightly deserves* recognition!' (高く評価されてしかるべきだ) or 'An apology ought naturally to come first.' Stronger and more principled than everyday べきだ.",
  structure: "Verb-て + しかるべきだ / 然るべきだ",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_beki_da", "g_ni_tarinai", "g_taru_mono"],
  patterns: ["てしかるべき", "でしかるべき", "て然るべき"],
  guards: [],
  ex: [
    ["これほど地道に貢献したのだから、もっと評価されてしかるべきだ。", "Having contributed this steadily, they rightly deserve far more recognition.", "されてしかるべきだ"],
    ["間違いに気づいたなら、速やかに訂正して然るべきだろう。", "Once you notice an error, you naturally ought to correct it promptly.", "訂正して然るべき"],
  ],
});

g({
  id: "g_mai",
  pattern: "〜まい",
  reading: "まい",
  meaning: "solemn vow 'never again!' / literary 'probably won't ~'",
  intuition:
    "The classical negative twin of the volitional 〜よう! Used for yourself, 二度と同じ過ちは繰り返すまい ('I swear I shall never repeat that mistake') rings with quiet, steel-willed resolve. Used for someone else or the future (もう来るまい 'They probably won't come anymore'), it carries a hushed, novelistic tone.",
  structure: "う-verb(dict) / る-verb(dict or stem) + まい (する → すまい・しまい)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 4,
  reg: "literary",
  near: ["g_volitional", "g_mon_ka", "g_de_wa_arumai_shi"],
  patterns: ["るまい", "すまい", "しまい。", "くまい", "つまい", "ぬまい", "むまい", "あるまい"],
  guards: ["ではあるまいし", "てしまい", "おしまい", "うまい", "あまい", "せまい", "めまい", "しまいには"],
  ex: [
    ["もう二度と、あんな後悔はすまいと心に誓った。", "I swore in my heart that I would never taste such regret a second time.", "すまい"],
    ["あれほど怒っていたのだから、当分は連絡してくるまい。", "Being as angry as he was, he probably won't reach out for a while.", "くるまい"],
  ],
});

g({
  id: "g_kiranai",
  pattern: "〜きれない",
  reading: "きれない",
  meaning: "too much to finish completely; unable to fully ~",
  intuition:
    "The negative potential of 〜きる! Picture a plate piled so high you can't possibly finish it (食べきれない), a sky packed with stars beyond counting (数えきれない), or feelings you just can't shake off (諦めきれない). Vivid, natural, and heard constantly.",
  structure: "Verb (ます-stem) + きれない / 切れない",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kiru", "g_gatai", "g_kiri_ga_nai"],
  patterns: ["きれない", "切れな", "きれず", "きれなかった", "数えきれ", "食べきれ", "信じきれ", "諦めきれ", "言い表しきれ"],
  guards: ["裏切れな"],
  ex: [
    ["見上げた夜空には、数えきれないほどの星が瞬いていた。", "In the night sky above, more stars than you could ever count were twinkling.", "数えきれない"],
    ["ボリューム満点で、とても一人では食べきれないよ。", "The portion is massive—there's no way I can finish it all by myself!", "食べきれない"],
  ],
});

g({
  id: "g_eru_uru",
  pattern: "〜得る (える / うる)",
  reading: "える / うる",
  meaning: "possible to ~; can conceivably happen",
  intuition:
    "Attach 得る (read either える or the crisper literary うる) to a verb's ます-stem to say 'Yes, that genuinely *can* happen!' あり得る ('plausible / possible!'), 起こり得る ('could conceivably occur'). Note its negative twin is always read えない (あり得ない 'No way / impossible!').",
  structure: "Verb (ます-stem) + 得る (える・うる) / 得た (えた)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_enai", "g_koto_ga_dekiru", "g_kamoshirenai"],
  patterns: ["あり得る", "ありうる", "ありえる", "起こり得る", "起こりうる", "考え得る", "知り得る", "し得る", "しうる"],
  guards: ["得ない", "えない"],
  ex: [
    ["どんなに気をつけていても、ミスは誰にでも起こり得るものだ。", "No matter how careful you are, mistakes can conceivably happen to anyone.", "起こり得る"],
    ["状況次第では、計画の変更も十分にありうるよ。", "Depending on the situation, a change of plans is entirely possible.", "ありうる"],
  ],
});

g({
  id: "g_enai",
  pattern: "〜得ない (えない)",
  reading: "えない",
  meaning: "completely impossible; inconceivable!",
  intuition:
    "Snap 得ない onto a verb stem and slam the door on impossibility! あり得ない ('Unbelievable! / Impossible!') is practically an everyday exclamation in modern Japanese, while 考え得ない ('unthinkable') shines in analytical essays and dramatic reveals.",
  structure: "Verb (ます-stem) + 得ない (えない)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_eru_uru", "g_wake_nai", "g_hazu_ga_nai"],
  patterns: ["あり得ない", "ありえない", "有り得ない", "考え得ない", "知り得ない", "し得ない"],
  guards: ["ざるを得ない", "禁じ得ない"],
  ex: [
    ["そんな偶然が三回も続くなんて、普通じゃあり得ないよ！", "A coincidence like that happening three times in a row is just impossible!", "あり得ない"],
    ["当時の私には、今の自分の姿など想像し得なかった。", "Back then, I could never have imagined the person I am today.", "想像し得なかった"],
  ],
});

g({
  id: "g_tsukko",
  pattern: "〜っこない",
  reading: "っこない",
  meaning: "no chance in the world of ~! (blunt colloquial)",
  intuition:
    "Playful, frank, and 100% spoken! Snap っこない onto a verb's ます-stem when laughing off something totally hopeless: こんな難しいパズル、解けっこないよ! ('There's zero chance I can solve a puzzle this hard!') or 見つかりっこない ('They'll never find us!').",
  structure: "Verb (ます-stem) + っこない",
  c: "spoken",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_wake_nai", "g_sou_mo_nai", "g_hazu_ga_nai"],
  patterns: ["っこない"],
  guards: [],
  ex: [
    ["あと五分で駅に着くなんて、どう走っても間に合いっこないよ。", "Getting to the station in five minutes—no matter how fast we run, no chance we make it!", "間に合いっこない"],
    ["あんな隠し場所、誰にも分かりっこないさ。", "Nobody in the world is gonna figure out a hiding spot like that.", "分かりっこない"],
  ],
});

g({
  id: "g_tsutsu",
  pattern: "〜つつ (Formal 'While')",
  reading: "つつ",
  meaning: "while doing A, simultaneously doing B (poetic / written)",
  intuition:
    "The sleek, dignified literary twin of ながら! Watch characters gaze out over a quiet sea while thinking of home (海を眺めつつ), or an essay gracefully linking two concurrent policies (環境を守りつつ経済を育てる). Calm, flowing, and effortlessly refined.",
  structure: "Verb (ます-stem) + つつ",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_nagara", "g_tsutsu_mo", "g_tsutsu_aru"],
  patterns: ["つつ、", "つつも"],
  guards: ["つつある", "つつも", "ふつつか"],
  ex: [
    ["温かい緑茶を味わいつつ、庭の紅葉を静かに眺めた。", "While savoring warm green tea, I quietly gazed at the autumn leaves in the garden.", "味わいつつ"],
    ["相手の立場に配慮しつつ、自分の考えもしっかり伝えることが大切だ。", "While staying mindful of the other person's perspective, it's vital to voice your own thoughts clearly.", "配慮しつつ"],
  ],
});

g({
  id: "g_hanmen",
  pattern: "〜反面",
  reading: "はんめん",
  meaning: "on the flip side, contrasting trait B",
  intuition:
    "Hold up one single person, job, or place and flip it over like a coin! 'Remote work saves commuting time; *on the flip side*, it's easy to lose track of work-life balance.' Always spotlights two opposite sides living inside the exact same subject.",
  structure: "Plain Verb・い-adj / な-adjな・である / Nounである + 反面",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ippou_de", "g_taishite_ippou", "g_monono"],
  patterns: ["反面"],
  guards: [],
  ex: [
    ["この仕事はやりがいが大きい反面、責任もかなり重い。", "While this job is deeply rewarding, on the flip side the responsibility is heavy too.", "反面"],
    ["彼は普段は寡黙な反面、仲間が困ると誰より熱く動く。", "On one hand he's usually quiet, yet on the flip side he moves more passionately than anyone when a friend needs help.", "反面"],
  ],
});

g({
  id: "g_taishite_ippou",
  pattern: "〜のに対して",
  reading: "のにたいして",
  meaning: "whereas A is X, B is sharply Y",
  intuition:
    "Place two completely different people, regions, or eras side by side and spotlight how cleanly they contrast: 'Whereas my older brother loves noisy crowds, I prefer quiet corners' (兄が賑やかな場所を好むのに対して、私は静かな場所が好きだ).",
  structure: "Plain Clause (な-adjな / Nounなの) + のに対して",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_ni_taishite", "g_ippou_de", "g_ni_hikikae"],
  patterns: ["のに対して", "なのに対して"],
  guards: [],
  ex: [
    ["兄がアウトドア派なのに対して、弟は家で読書をするのが好きだ。", "Whereas the older brother is outdoorsy, the younger brother loves reading at home.", "なのに対して"],
    ["去年は記録的な猛暑だったのに対して、今年は過ごしやすい夏になった。", "Whereas last year was a record heatwave, this year turned into a pleasant summer.", "のに対して"],
  ],
});

g({
  id: "g_kawarini",
  pattern: "〜代わりに",
  reading: "かわりに",
  meaning: "instead of ~; in exchange for ~; to make up for ~",
  intuition:
    "One of everyday Japanese's cleanest trade-off hinges! Swap one choice for another ('walk *instead of* taking the bus'), return a favor ('I'll cook dinner *in exchange for* you doing the dishes'), or balance a drawback ('This room is small, *though in return* the rent is super cheap').",
  structure: "Plain Clause / Nounの + 代わりに",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_ni_kawatte", "g_hanmen", "g_wari_ni"],
  patterns: ["代わりに", "かわりに"],
  guards: [],
  ex: [
    ["今日は電車に乗る代わりに、川沿いを歩いて帰ろうか。", "Instead of taking the train today, shall we walk home along the river?", "代わりに"],
    ["皿洗いを引き受ける代わりに、明日の朝ごはんはよろしくね。", "In exchange for taking care of the dishes, I'm counting on you for breakfast tomorrow.", "代わりに"],
  ],
});

g({
  id: "g_toshitemo_dokoro",
  pattern: "〜たところで",
  reading: "たところで",
  meaning: "even if you went ahead and did A, it'd still be pointless!",
  intuition:
    "A resigned, sharp 'even if you did, so what?!' Unlike neutral ても, たところで always predicts a disappointing or fruitless payoff—'Even if we rush now, the shop is already closed!' (今から急いだところで、もう閉まっている). Often paired with どうせ ('anyway') or いくら.",
  structure: "Verb-た + ところで ... Negative / Futile Result",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_te_mo_shouganai", "g_to_shite_mo", "g_to_shite_mo_casual"],
  patterns: ["たところで", "だところで"],
  guards: ["着いたところで", "終わったところで", "始めたところで"],
  ex: [
    ["今から必死に走ったところで、最終バスにはもう間に合わないよ。", "Even if we sprint with all we've got right now, we still won't make the last bus.", "走ったところで"],
    ["いくら悔やんだところで、過ぎた時間は戻らない。", "No matter how much you regret it, time already passed won't come back.", "悔やんだところで"],
  ],
});

g({
  id: "g_te_mite_hajimete",
  pattern: "〜てみて初めて",
  reading: "てみてはじめて",
  meaning: "only after actually trying it myself did I realize...",
  intuition:
    "Combines curiosity (てみる) with eye-opening discovery (初めて)! 'Only after actually trying to live alone did I truly feel how much my parents did for me' (一人暮らしをしてみて初めてわかった). Warm, reflective, and deeply relatable.",
  structure: "Verb-て + みて初めて",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_te_hajimete", "g_te_miru", "g_te_koso"],
  patterns: ["てみて初めて", "でみて初めて", "てみてはじめて"],
  guards: [],
  ex: [
    ["自分で料理をしてみて初めて、毎日作ってくれた母の大変さがわかった。", "Only after trying to cook for myself did I realize how hard my mother worked cooking every day.", "してみて初めて"],
    ["実際に現地へ行ってみて初めて、写真では伝わらない空気を感じた。", "Only after actually visiting in person did I feel the atmosphere photos can't capture.", "行ってみて初めて"],
  ],
});

g({
  id: "g_te_hajimete",
  pattern: "〜て初めて",
  reading: "てはじめて",
  meaning: "not until A happened did I truly realize/experience B",
  intuition:
    "Marks the exact watershed moment when the lightbulb finally flicked on! 'Not until I lost it did I realize how precious it was' (失って初めて大切さに気づいた). Quietly poignant and universal across life reflections.",
  structure: "Verb-て + 初めて",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_te_mite_hajimete", "g_te_koso", "g_te_kara_de_nai_to"],
  patterns: ["て初めて", "で初めて", "てはじめて", "ではじめて"],
  guards: ["てみて初めて"],
  ex: [
    ["当たり前だった日常を失って初めて、そのありがたみに気づいた。", "Not until losing the everyday life I took for granted did I realize how precious it was.", "失って初めて"],
    ["故郷を離れて初めて、地元の訛りの温かさが恋しくなった。", "Not until leaving my hometown did I begin missing the warmth of the local accent.", "離れて初めて"],
  ],
});

g({
  id: "g_koto_ni_shite_iru",
  pattern: "〜ことにしている / 〜ことになっている",
  reading: "ことにしている / ことになっている",
  meaning: "personal habit/rule vs. external rule/schedule",
  intuition:
    "Compare these two side-by-side and watch Japanese clarity click! 毎日三十分歩くことにしている is *my own chosen habit* ('I make it my rule to walk 30 minutes daily'). ここでは靴を脱ぐことになっている is an *established social rule or schedule* ('Here, the rule is to take off your shoes').",
  structure: "Verb (dict / ない) + ことにしている / ことになっている",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_koto_ni_suru", "g_koto_ni_naru", "g_you_ni_suru"],
  patterns: ["ことにしている", "ことにしていた", "ことになっている", "ことになっていた", "ことになってる"],
  guards: [],
  ex: [
    ["寝る前の一時間は、スマホを見ずに本を読むことにしている。", "For the hour before bed, I make it my personal rule to read a book instead of checking my phone.", "ことにしている"],
    ["来週の月曜日から、新しいシフトが始まることになっている。", "According to schedule, the new shift starts next Monday.", "ことになっている"],
  ],
});

g({
  id: "g_you_dewa_nai_ka",
  pattern: "〜ではないか / 〜じゃないか (Rhetorical Appeal)",
  reading: "ではないか / じゃないか",
  meaning: "isn't it ~?!; come on, let's ~! (warm rally or discovery)",
  intuition:
    "Beyond simple negation, closing a sentence with ではないか (or volitional 〜ようではないか) rallies listeners with shared emotion: 'Look how far we've come—isn't that incredible?!' or 'Come on, let's give it everything we've got together!' (一緒に挑戦しようじゃないか!).",
  structure: "Plain Clause / Volitional Verb + ではないか / じゃないか",
  c: "spoken",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_jan", "g_n_ja_nai", "g_volitional"],
  patterns: ["ではないか", "ではありませんか", "ようじゃないか", "ようではないか"],
  guards: [],
  ex: [
    ["悩んでばかりいないで、まずは二人で試してみようじゃないか。", "Instead of just worrying, come on—let's try it together first!", "みようじゃないか"],
    ["こんなに澄んだ星空、滅多に見られるものではないではないか。", "A starry sky this crystal clear—isn't it something you hardly ever get to see?", "ではないか"],
  ],
});

g({
  id: "g_koto_da_exclamation",
  pattern: "〜ことだ / 〜こと (Heartfelt Exclamation)",
  reading: "ことだ / こと",
  meaning: "how wonderfully ~!; what a ~!",
  intuition:
    "When a scene takes your breath away—paired often with なんと or なんて ('how very...!')—ending on ことだ or a soft feminine こと turns your observation into pure poetry: なんて美しい朝焼けだろう / なんと静かな夜のことだろう!",
  structure: "(なんと / なんて) + Adj / Verb + こと (だ・だろう)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "literary",
  near: ["g_koto_ni", "g_na_ender", "g_mon_da"],
  patterns: ["ことか", "ことだろう", "ことでしょう", "なんて美しい", "なんと美しい"],
  guards: [],
  ex: [
    ["再びこの懐かしい故郷の土を踏めたことが、どれほど嬉しいことか。", "How deeply joyful it is to set foot once again on this nostalgic hometown soil!", "嬉しいことか"],
    ["まあ、なんて可愛らしい子猫なんでしょう、よく懐いていること！", "Oh my, what an adorable little kitten—how wonderfully friendly it is!", "いること"],
  ],
});

g({
  id: "g_mono_wo",
  pattern: "〜ものを",
  reading: "ものを",
  meaning: "when it could have been ~... (lingering regret / reproach)",
  intuition:
    "Think of ものを as a softer, more literary, heart-aching cousin of 〜のに! 'If only you'd told me one word earlier, I would have helped you...' (一言言ってくれればよかったものを…). Often left trailing gently off into silence, carrying quiet sadness rather than loud anger.",
  structure: "Plain Clause (often 〜ばよかった) + ものを",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 4,
  reg: "literary",
  near: ["g_noni", "g_ba_yokatta", "g_ba_ii_noni"],
  patterns: ["ものを", "ものを。"],
  guards: ["食べ物を", "飲み物を", "買い物を", "荷物を", "建物を", "着物を", "贈り物を", "忘れ物を", "生き物を", "本物を", "偽物を"],
  ex: [
    ["無理せず素直に頼ってくれればよかったものを、一人で抱え込んでしまって。", "You could have just leaned on me without forcing yourself, yet you carried it all alone.", "よかったものを"],
    ["もう少し待っていれば晴れたものを、慌てて出てしまったせいで濡れてしまった。", "If I'd waited just a little longer it would've cleared up, yet rushing out got me soaked.", "晴れたものを"],
  ],
});

g({
  id: "g_sae_mo",
  pattern: "〜さえも",
  reading: "さえも",
  meaning: "even A itself (intense emphasis)",
  intuition:
    "Stack も right onto さえ for double emotional resonance: 'Even *time itself* seemed to stop' (時間さえも止まったようだった), or 'He didn't even notice the rain.' Softer and more lyrical than harsher すら, it turns any detail into a vivid spotlight.",
  structure: "Noun (+ Particle) + さえも",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_de_sae", "g_sura", "g_made_mo"],
  patterns: ["さえも"],
  guards: [],
  ex: [
    ["あまりの静けさに、自分の呼吸の音さえも大きく響く気がした。", "In the utter stillness, it felt as though even the sound of my own breathing echoed loudly.", "さえも"],
    ["長い歳月は、かつての深い傷跡さえも少しずつ癒やしてくれた。", "The long years gradually healed even the deep scars of the past.", "さえも"],
  ],
});

g({
  id: "g_sura",
  pattern: "〜すら",
  reading: "すら",
  meaning: "even [the bare minimum / unthinkable extreme]!",
  intuition:
    "The razor-sharp, dramatic twin of さえ! When someone is pushed so far to the edge that they can't even manage the most basic thing—'He couldn't even stand up' (立ち上がることすらできない) or 'She doesn't even know his name' (名前すら知らない)—すら lands with stark gravity.",
  structure: "Noun (+ Particle) + すら",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_de_sae", "g_sae_mo", "g_wa_oroka"],
  patterns: ["すら"],
  guards: ["すらすら", "ひたすら", "うっすら", "かすら", "ますら"],
  ex: [
    ["あまりの衝撃に、彼は声を発することすらできなかった。", "From the sheer shock, he couldn't even let out a single sound.", "すら"],
    ["忙しさのあまり、自分の誕生日だったことすら忘れていた。", "So buried in work, I'd forgotten even the fact that it was my own birthday.", "すら"],
  ],
});

g({
  id: "g_made_mo",
  pattern: "〜までもない",
  reading: "までもない",
  meaning: "not even worth going so far as to ~; no need at all",
  intuition:
    "When something is so easy, obvious, or minor that taking extra steps would be overkill, までもない waves it off smoothly: 'You don't even need to go so far as to apologize' (謝るまでもない) or 'It's so clear it doesn't even bear checking' (確かめるまでもない).",
  structure: "Verb (Dictionary Form) + までもない / までもなく",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_koto_wa_iu_made_mo_nai", "g_koto_mo_nai", "g_hodo_no_koto_dewa_nai"],
  patterns: ["までもない", "までもなく", "までもありません"],
  guards: ["言うまでもない", "言うまでもなく"],
  ex: [
    ["そんな些細なこと、わざわざ気にするまでもないよ。", "A tiny thing like that isn't even worth worrying over.", "までもない"],
    ["わざわざ説明するまでもなく、みんな最初から意図を理解していた。", "Without even needing to explain, everyone understood the intent from the start.", "までもなく"],
  ],
});

g({
  id: "g_bakari_de_naku",
  pattern: "〜ばかりでなく",
  reading: "ばかりでなく",
  meaning: "not only A, but also B (slightly richer than だけでなく)",
  intuition:
    "A polished, slightly warmer cousin of だけでなく! It pairs naturally with 〜も in the second half to celebrate breadth or emphasize compounding traits: 'Not only does she paint beautifully, she composes her own melodies too.'",
  structure: "Plain Clause / Noun + ばかりでなく (〜も)",
  c: "foundations",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_dake_de_naku", "g_bakari_ka", "g_nomi_narazu"],
  patterns: ["ばかりでなく", "ばかりではなく", "ばかりじゃなく"],
  guards: [],
  ex: [
    ["この小説は物語が面白いばかりでなく、言葉の響きも美しい。", "This novel not only has an engaging story, the cadence of its words is lovely too.", "ばかりでなく"],
    ["彼は自分の仕事ばかりでなく、後輩の面倒まで丁寧に見ている。", "Not only does he handle his own work, he carefully looks after his juniors too.", "ばかりでなく"],
  ],
});

g({
  id: "g_koto_wa_iu_made_mo_nai",
  pattern: "〜ことは言うまでもない",
  reading: "ことはいうまでもない",
  meaning: "it goes without saying that ~",
  intuition:
    "State a bedrock truth so obvious nobody could possibly dispute it—either closing a sentence with 言うまでもない ('it goes without saying') or opening a broader point with 言うまでもなく ('Needless to say about A, B is true too!'). Crisp, confident, and eloquent.",
  structure: "Noun / Plain Clause + (ことは)言うまでもない / 言うまでもなく",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_made_mo", "g_wa_moto_yori", "g_ni_chigainai"],
  patterns: ["言うまでもない", "言うまでもなく", "いうまでもない", "いうまでもなく"],
  guards: [],
  ex: [
    ["健康が何よりの資本であることは、言うまでもない。", "It goes without saying that health is our greatest asset.", "言うまでもない"],
    ["基本練習の大切さは言うまでもなく、本番の集中力も勝敗を分ける。", "Needless to say basic practice matters, and focus on game day decides the match too.", "言うまでもなく"],
  ],
});

g({
  id: "g_wo_hajime",
  pattern: "〜をはじめ",
  reading: "をはじめ",
  meaning: "starting with [flagship example] A and others too",
  intuition:
    "Hold up the most famous or representative flagship example first, then sweep your hand over the rest of the group! 'Starting with Tokyo, cherry blossoms are blooming across the country' (東京をはじめ全国各地で), or 'Beginning with the captain, every player stayed late.'",
  structure: "Noun + をはじめ (として / とする)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_wo_chushin_ni", "g_ya_nado", "g_wo_kawakiri_ni"],
  patterns: ["をはじめ", "を始め", "をはじめとして", "をはじめとする"],
  guards: [],
  ex: [
    ["監督をはじめ、チーム全員が一丸となってこの大会に挑んだ。", "Starting with the coach, the entire team united as one to take on this tournament.", "をはじめ"],
    ["京都をはじめとする古都には、今も静かな庭園が多く残っている。", "In ancient capitals starting with Kyoto, many serene gardens still remain today.", "をはじめとする"],
  ],
});

g({
  id: "g_kara_shite",
  pattern: "〜からして",
  reading: "からして",
  meaning: "judging from just A alone (even the very first clue shows...)",
  intuition:
    "Spot one unmistakable clue right at the doorway and instantly read the whole picture! 'Even from the *aroma* alone, you can tell this curry is special' (匂いからして違う), or 'Just from his *attitude* alone, he clearly isn't taking this seriously.' Sharp, observant, and vivid.",
  structure: "Noun + からして",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kara_suru_to", "g_kara_itte", "g_koto_kara"],
  patterns: ["からして"],
  guards: [],
  ex: [
    ["あの店は暖簾の佇まいからして、ただ者ではない雰囲気がある。", "Just from the look of its doorway curtain alone, that shop has an extraordinary air.", "からして"],
    ["彼は挨拶の仕方からして丁寧で、すぐに周囲の信頼を集めた。", "Even from the very way he greets people, he's so courteous he quickly won everyone's trust.", "からして"],
  ],
});

g({
  id: "g_kara_suru_to",
  pattern: "〜からすると / 〜からすれば",
  reading: "からすると / からすれば",
  meaning: "judging from [clue] A; from [person]'s viewpoint",
  intuition:
    "Step onto a specific vantage point or clue to draw a thoughtful inference! 'Judging from the look on his face, the interview must've gone great' (表情からすると), or 'From a local's point of view, that steep hill is nothing' (地元の人からすれば).",
  structure: "Noun + からすると / からすれば / からして",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kara_itte", "g_kara_shite", "g_ni_totte"],
  patterns: ["からすると", "からすれば", "から見れば", "から見ると"],
  guards: [],
  ex: [
    ["今の空の色からすると、夕方にはひと雨来そうだね。", "Judging from the color of the sky right now, it looks like a shower's coming by evening.", "からすると"],
    ["都会育ちの私からすれば、満天の星空は何よりの贅沢だ。", "From the perspective of a city kid like me, a sky full of stars is the greatest luxury.", "からすれば"],
  ],
});

g({
  id: "g_kara_itte",
  pattern: "〜から言って",
  reading: "からいって",
  meaning: "judging from the standpoint of [ability, cost, timing]",
  intuition:
    "Narrow your lens cleanly to one specific criterion before giving an honest evaluation: 'Judging from his track record, he's easily ready for the lead role' (実力から言って), or 'From a budget standpoint, this hotel is the smartest pick.'",
  structure: "Noun + から言って / から言えば / から言うと",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_kara_suru_to", "g_kara_shite", "g_to_shite_wa"],
  patterns: ["から言って", "から言えば", "から言うと", "からいって", "からいえば"],
  guards: [],
  ex: [
    ["これまでの成績から言って、彼女が代表に選ばれるのは当然だ。", "Judging from her record so far, it's only natural she was picked as representative.", "から言って"],
    ["立地と静かさから言えば、この部屋が一番暮らしやすそうだ。", "Speaking from location and quietness, this room looks the easiest to live in.", "から言えば"],
  ],
});

g({
  id: "g_kara_koso",
  pattern: "〜からこそ",
  reading: "からこそ",
  meaning: "precisely *because* of A! (deep emotional reason)",
  intuition:
    "Fuse から ('because') with spotlight こそ and watch a reason glow with sincerity! 'It's *precisely because* we struggled together that this victory tastes so sweet' (一緒に苦労したからこそ) or 'Precisely because I care about you, I'm being honest.' One of the most moving connectors in Japanese.",
  structure: "Plain Clause / Nounだ + からこそ",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_koso", "g_dake_ni", "g_te_koso"],
  patterns: ["からこそ"],
  guards: [],
  ex: [
    ["失敗を何度も経験したからこそ、今の揺るがない強さがあるんだ。", "It's precisely because you went through failure after failure that you have this unshakable strength.", "からこそ"],
    ["君を本気で信じているからこそ、厳しいことも言ったんだよ。", "It's precisely because I genuinely believe in you that I said something tough too.", "からこそ"],
  ],
});

g({
  id: "g_to_iu_mono",
  pattern: "〜というもの (Duration)",
  reading: "というもの",
  meaning: "for the whole continuous stretch of [time]",
  intuition:
    "Place というもの right after a stretch of time (この三年間というもの 'for these entire three years', ここ数日というもの 'for the past several days nonstop') to emphasize how vividly *long* or *unbroken* a feeling or state has lasted—'Ever since moving here, for two whole months it's been one surprise after another!'",
  structure: "Duration Noun (この〜 / ここ〜) + というもの",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 4,
  reg: "neutral",
  near: ["g_te_kara_to_iu_mono", "g_ni_watatte", "g_to_iu_mono_da"],
  patterns: ["というもの", "と言うもの"],
  guards: ["というものだ", "というものです", "というもんだ", "てからというもの"],
  ex: [
    ["ここ一週間というもの、ずっと青空を見ていない気がする。", "For this entire past week straight, it feels like I haven't seen a patch of blue sky.", "というもの"],
    ["引っ越してからの半年間というもの、毎日が新しい発見の連続だった。", "For the whole six months since moving, every single day was a string of new discoveries.", "というもの"],
  ],
});

g({
  id: "g_ni_kakete_wa",
  pattern: "〜にかけては",
  reading: "にかけては",
  meaning: "when it comes to [a specific talent/field], unrivaled!",
  intuition:
    "Crown someone's unmistakable superpower! 'Maybe he's clumsy at cooking, *yet when it comes to* fixing old watches, nobody in town can touch him!' (古い時計を直す腕にかけては). Always highlights genuine pride or admiration in one standout domain.",
  structure: "Skill / Field Noun + にかけては",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_ni_oite", "g_ni_kagiru", "g_naradewa"],
  patterns: ["にかけては"],
  guards: ["から〜にかけて"],
  ex: [
    ["記憶力にかけては、クラスで彼の右に出る者はいない。", "When it comes to memory, nobody in the class can rival him.", "にかけては"],
    ["美味しいコーヒーを淹れることにかけては、あのマスターが一番だ。", "When it comes to brewing a great cup of coffee, that café owner is number one.", "にかけては"],
  ],
});

g({
  id: "g_kara_ni_kakete",
  pattern: "〜から〜にかけて",
  reading: "から〜にかけて",
  meaning: "stretching loosely from A into B (time or geography)",
  intuition:
    "Unlike crisp 〜から〜まで, which draws sharp start and end walls, 〜から〜にかけて sweeps a soft brush across a wide zone or hazy window—'from late autumn into early winter' (晩秋から初冬にかけて) or 'from Kanto across to Tohoku.' The favorite rhythm of Japanese weather forecasts!",
  structure: "Place/Time A + から + Place/Time B + にかけて",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_kara_made", "g_ni_watatte", "g_ni_kakete_wa"],
  patterns: ["にかけて", "にかけては"],
  regex: "から[^。！？]{1,10}にかけて(?!は)",
  guards: ["にかけては", "気にかけて", "言葉にかけて", "命にかけて"],
  ex: [
    ["今夜遅くから明日の朝にかけて、広い範囲で雪が降る見込みです。", "From late tonight stretching into tomorrow morning, snow is expected across a wide area.", "にかけて"],
    ["三月の中旬から四月にかけて、川沿いの桜並木が見頃を迎える。", "From mid-March into April, the cherry trees lining the river reach full bloom.", "にかけて"],
  ],
});

g({
  id: "g_to_wa_kagiranai",
  pattern: "〜とは限らない",
  reading: "とはかぎらない",
  meaning: "not necessarily ~; it isn't always the case that ~",
  intuition:
    "A calm, wise reality check against sweeping generalizations: 'Just because something is famous doesn't *necessarily* mean it'll suit your taste' (有名な店が美味しいとは限らない). Pairs beautifully with 必ずしも ('not always...').",
  structure: "Plain Clause (no だ) + とは限らない",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_wake_ja_nai", "g_to_iu_wake_dewa_nai", "g_ni_kagitta_koto"],
  patterns: ["とは限らない", "とはかぎらない", "とは限りません"],
  guards: [],
  ex: [
    ["高いものが必ずしも自分に合うとは限らないよ。", "Something expensive doesn't necessarily suit you best.", "とは限らない"],
    ["努力すればすぐ結果が出るとは限らないけれど、無駄になることはない。", "Effort doesn't always pay off immediately, yet it never goes to waste.", "とは限らない"],
  ],
});

g({
  id: "g_kara_to_itte",
  pattern: "〜からといって",
  reading: "からといって",
  meaning: "just because A, (doesn't mean B!)",
  intuition:
    "Sets up a tempting excuse or stereotype only to push gently back against it: 'Just because you're busy doesn't mean you can skip sleep!' (忙しいからといって寝不足になっていいわけではない). Almost always ends in a negative nuance like わけではない, とは限らない, or 〜てはいけない.",
  structure: "Plain Clause + からといって ... Negative",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_to_wa_kagiranai", "g_wake_ja_nai", "g_to_shite_mo"],
  patterns: ["からといって", "からと言って", "からって"],
  guards: [],
  ex: [
    ["一度失敗したからといって、すべてが終わるわけじゃない。", "Just because you failed once doesn't mean everything is over.", "からといって"],
    ["近いからって油断してると、案外遅刻するんだよね。", "Just because it's close, if you let your guard down you surprisingly end up late.", "からって"],
  ],
});

g({
  id: "g_to_iu_no_wa",
  pattern: "〜というのは",
  reading: "というのは",
  meaning: "what [X] means is ~; the reason is that ~",
  intuition:
    "Hold up a word, feeling, or puzzle and unpack what lies inside it! 'What *courage* really means isn't having zero fear...' (勇気というのは、怖くないことではない) or 'Why I called you out here is...' (君を呼んだというのは…). Clear, warm, and foundational for deep conversations.",
  structure: "Noun / Clause + というのは (+ 〜のことだ / 〜からだ)",
  c: "foundations",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_to_iu_koto", "g_to_iu", "g_to_iu_mono_da"],
  patterns: ["というのは", "と言うのは", "っていうのは"],
  guards: [],
  ex: [
    ["本当の強さというのは、弱さを受け入れられる心のことだと思う。", "What real strength means, I think, is a heart able to accept weakness.", "というのは"],
    ["今日集まってもらったのは、みんなに大事な報告があるからなんだ。", "The reason I asked everyone to gather today is that I have important news.", "のは"],
  ],
});

g({
  id: "g_te_mo_kamawanai",
  pattern: "〜てもかまわない",
  reading: "てもかまわない",
  meaning: "I don't mind if ~; it doesn't matter if ~",
  intuition:
    "A slightly bolder, more generous cousin of 〜てもいい! Where てもいい grants polite permission, てもかまわない says 'Seriously, I don't mind at all—go right ahead!' (遅くなっても構わないよ 'Even if it gets late, I don't mind one bit').",
  structure: "Verb-て / い-adj(〜くて) / な-adj・Noun(〜で) + もかまわない / 構わない",
  c: "foundations",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_te_mo_ii", "g_temo_sashitsukaenai", "g_te_mo"],
  patterns: ["てもかまわない", "でもかまわない", "ても構わない", "でも構わない", "てもかまいません", "ても構いません"],
  guards: [],
  ex: [
    ["気が向いた時で構わないから、また遊びにおいでよ。", "Anytime you feel like it is totally fine—come visit again!", "構わない"],
    ["どんなに遠回りになってもかまわない、自分の足で歩いてみたいんだ。", "I don't mind how big a detour it becomes; I want to walk it on my own two feet.", "なってもかまわない"],
  ],
});

g({
  id: "g_tsumori_de",
  pattern: "〜つもりで",
  reading: "つもりで",
  meaning: "with the mindset of ~; pretending/acting as if ~",
  intuition:
    "Take your intention つもり and turn it into an attitude you step into: 'Let's try speaking *with the mindset of* a child exploring for the first time' (初心者になったつもりで), or 'I bought this thinking it was sugar, and it turned out to be salt!'",
  structure: "Verb-た / Verb-dict / Nounの + つもりで",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_tsumori", "g_you_da", "g_kawarini"],
  patterns: ["つもりで", "つもりだった"],
  guards: [],
  ex: [
    ["騙されたつもりで、一度だけこの裏道を歩いてみてよ。", "Just humor me as if you were being tricked, and try walking down this backstreet once.", "つもりで"],
    ["冗談のつもりで言った一言が、思った以上に相手を励ましたらしい。", "A line I said meaning it as a joke apparently encouraged them far more than I expected.", "つもりで"],
  ],
});

// ============================================================================
// CHAPTER 6A: JLPT N1, LITERARY & DRAMATIC ANIME CADENCE (~45 entries)
// ============================================================================

g({
  id: "g_yueni",
  pattern: "〜ゆえに / 〜ゆえ",
  reading: "ゆえに / ゆえ",
  meaning: "because of ~; therefore (elevated / dramatic)",
  intuition:
    "The noble, resonant literary cousin of から and ために! Beloved in anime monologues, historical drama, and philosophy ('*Because* he was young, he feared nothing' — 若さゆえの過ち / 愛するがゆえに 'precisely because I love them'). Whenever you hear ゆえに, the stakes feel timeless.",
  structure: "Plain Clause / Noun(の) + ゆえに / ゆえ(の) / 故に",
  c: "causation",
  jlpt: "N1",
  diff: 4,
  reg: "literary",
  near: ["g_tame_ni", "g_kara_koso", "g_ni_yotte"],
  patterns: ["ゆえに", "故に", "ゆえの", "故の", "ゆえ、"],
  guards: ["事故に", "事故の", "故障", "故人", "故郷"],
  ex: [
    ["相手を大切に思うゆえに、あえて突き放す優しさもある。", "Because one cherishes someone deeply, there is a kindness that deliberately pushes them away.", "ゆえに"],
    ["若さゆえの無鉄砲さが、時には奇跡を呼び込むこともある。", "Recklessness born of youth can sometimes invite miracles.", "ゆえの"],
  ],
});

g({
  id: "g_wo_motte",
  pattern: "〜をもって",
  reading: "をもって",
  meaning: "by means of ~; marking the official boundary/close",
  intuition:
    "Carries the dignified tap of a gavel! Use をもって to mark an official closing point ('With today, the exhibition concludes' — 本日をもって終了します) or a dramatic instrument ('With sheer sincerity, he moved every heart' — 誠意をもって).",
  structure: "Noun + をもって / を以て",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_wo_kagiri_ni", "g_ni_yotte", "g_ni_oite"],
  patterns: ["をもって", "を以て", "をもちまして"],
  guards: [],
  ex: [
    ["以上をもちまして、本日の閉会式を終了いたします。", "With that, we bring today's closing ceremony to a close.", "をもちまして"],
    ["言葉ではなく、これからの行動をもって信頼を取り戻してみせる。", "Not with words, but through my actions ahead, I will win back your trust.", "をもって"],
  ],
});

g({
  id: "g_taru_mono",
  pattern: "〜たるもの",
  reading: "たるもの",
  meaning: "anyone worthy of the title of [A] must...",
  intuition:
    "Spoken with chin held high and a code of honor! 'Anyone calling themselves a leader must stay calm in a storm' (指導者たるもの) or 'A true swordsman never raises a blade in petty anger.' Classical, noble, and instantly recognizable in epic anime.",
  structure: "Role / Title Noun + たるもの / たる者",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_beki_da", "g_to_shite", "g_te_shikaru_beki"],
  patterns: ["たるもの", "たる者", "たるや"],
  guards: [],
  ex: [
    ["人の上に立つ者たるもの、まず自ら範を示さねばならない。", "Anyone worthy of standing above others must first lead by example.", "たるもの"],
    ["武士たる者、弱きを助ける心を忘れてはならぬ。", "Anyone worthy of being a warrior must never forget a heart that aids the weak.", "たる者"],
  ],
});

g({
  id: "g_bekarazu",
  pattern: "〜べからず",
  reading: "べからず",
  meaning: "thou shalt not ~; strictly forbidden (classical rule)",
  intuition:
    "You'll spot this carved on temple gates, dojo walls, and park signs across Japan: 芝生に入るべからず ('Keep off the grass!') or 油断すべからず ('Never let your guard down!'). Classical negative of べき, giving any rule an unforgettable engraved authority.",
  structure: "Verb (Dictionary Form) + べからず / べからざる (する → すべからず)",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_beki_da", "g_te_wa_ikenai", "g_imperative"],
  patterns: ["べからず", "べからざる"],
  guards: [],
  ex: [
    ["古い石碑には『この森の泉を汚すべからず』と刻まれていた。", "On the old stone monument was carved: 'Thou shalt not defile the spring of this forest.'", "べからず"],
    ["どれほど順調に見えても、最後まで気を抜くべからず。", "No matter how smoothly things seem to go, never let your guard down to the end.", "べからず"],
  ],
});

g({
  id: "g_beku",
  pattern: "〜べく",
  reading: "べく",
  meaning: "in order to ~; with the resolute aim of ~ (written / heroic)",
  intuition:
    "The sleek, single-minded written twin of ために! 'To reclaim what was lost, he set out at dawn' (失われたものを取り戻すべく) or 'To meet the deadline, the whole studio worked through the night.' Note する often appears cleanly as すべく.",
  structure: "Verb (Dictionary Form) + べく (する → すべく・するべく)",
  c: "causation",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_tame_ni", "g_n_ga_tame", "g_beku_mo_nai"],
  patterns: ["べく", "すべく", "するべく"],
  guards: ["べくもない", "なるべく"],
  ex: [
    ["長年の謎を解き明かすべく、調査隊は再び北の山へ向かった。", "In order to unravel the longstanding mystery, the expedition headed north again.", "解き明かすべく"],
    ["万全の状態で本番を迎えるべく、今夜は早めに休もう。", "So as to face the main performance in peak form, let's turn in early tonight.", "迎えるべく"],
  ],
});

g({
  id: "g_n_bakari_ni",
  pattern: "〜んばかりに",
  reading: "んばかりに",
  meaning: "as if about to burst/explode with ~!",
  intuition:
    "Pure visual intensity frozen one millimeter before snapping! A voice loud enough to split the sky (空を引き裂かんばかりに), eyes practically bursting with tears (溢れんばかりの涙), or a friend practically leaping out of their seat with joy (飛び上がらんばかりに). Note する becomes せんばかりに.",
  structure: "Verb (a-stem) + んばかり(に・の・だ) (する → せんばかりに)",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_marude_you_da", "g_hodo", "g_to_bakari_ni"],
  patterns: ["んばかり", "せんばかり"],
  guards: [],
  ex: [
    ["彼は今にも泣き出さんばかりの表情で、必死に言葉を紡いだ。", "With a face on the very brink of bursting into tears, he desperately pieced words together.", "泣き出さんばかり"],
    ["満開の桜が、枝からこぼれ落ちんばかりに咲き誇っていた。", "Cherry blossoms in full bloom were overflowing as if about to spill right off the branches.", "落ちんばかりに"],
  ],
});

g({
  id: "g_n_ga_tame",
  pattern: "〜んがため",
  reading: "んがため",
  meaning: "solely in order to ~ (dramatic, single-minded purpose)",
  intuition:
    "Built from classical volitional ん + がため, this burns with dramatic, all-or-nothing obsession or devotion: 'Solely to protect that one smile, he walked into the storm' (ただその笑顔を守らんがために). Sweeping, theatrical, and beloved in anime climaxes.",
  structure: "Verb (a-stem) + んがため(に・の) (する → せんがため)",
  c: "causation",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_beku", "g_tame_ni", "g_yueni"],
  patterns: ["んがため", "んが為", "せんがため"],
  guards: [],
  ex: [
    ["失われた記憶を取り戻さんがため、彼女は長い旅に出た。", "Solely to reclaim her lost memories, she embarked on a long journey.", "取り戻さんがため"],
    ["頂点に立たんがための鍛錬は、一日たりとも休むことがなかった。", "Their training aimed solely at standing at the summit never paused for a single day.", "立たんがため"],
  ],
});

g({
  id: "g_kiwamarinai",
  pattern: "〜極まりない / 〜極まる",
  reading: "きわまりない / きわまる",
  meaning: "utterly ~; to the absolute extreme!",
  intuition:
    "極まる means reaching the furthest possible summit or edge. Stick it onto a な-adjective stem (危険極まりない 'utterly perilous!', 失礼極まりない 'beyond rude!', 愉快極まりない 'supremely delightful!') when 'very' feels laughably weak.",
  structure: "な-adj stem / い-adj(〜さ) + 極まりない / 極まる",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_kagiri_da", "g_sugiru", "g_ni_taenai"],
  patterns: ["極まりない", "極まる", "きわまりない", "きわまる"],
  guards: [],
  ex: [
    ["装備も整えずに吹雪の山へ入るのは、無謀極まりない行為だ。", "Heading into a blizzard-swept mountain without gear is utterly reckless.", "極まりない"],
    ["長年のライバルと決勝で戦えるとは、光栄極まりないことだ。", "To face my longtime rival in the finals is an honor beyond measure.", "極まりない"],
  ],
});

g({
  id: "g_kagiri_da",
  pattern: "〜限りだ",
  reading: "かぎりだ",
  meaning: "overwhelmingly filled with [a pure emotion]",
  intuition:
    "Where 極まりない evaluates traits, 限りだ pours out the very fullest cup of *human emotion*: 嬉しい限りだ ('overjoyed beyond words!'), 残念な限りだ ('deeply regrettable'), 羨ましい限りだ ('envious to no end'). Poised, heartfelt, and warmly dignified.",
  structure: "Emotion い-adj / な-adjな + 限りだ / 限りです",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_kiwamarinai", "g_te_naranai", "g_kagiri"],
  patterns: ["限りだ", "限りです", "かぎりだ", "かぎりです"],
  guards: [],
  ex: [
    ["遠くからわざわざ駆けつけていただき、心強い限りです。", "Having you rush over from so far away fills me with endless reassurance.", "限りです"],
    ["あの美しい古木が伐採されてしまうのは、寂しい限りだ。", "It is deeply saddening that that beautiful ancient tree will be cut down.", "限りだ"],
  ],
});

g({
  id: "g_ni_taenai",
  pattern: "〜に堪えない",
  reading: "にたえない",
  meaning: "unbearable to [watch/hear] / deeply overcome with [gratitude/regret]",
  intuition:
    "堪える means 'to endure / withstand.' After an action (見るに堪えない 'too painful to watch', 聞くに堪えない 'unbearable to listen to'), it means you literally can't bear it. After an emotion noun (感謝に堪えない 'overwhelmed with gratitude'), it means the feeling swells too big to contain!",
  structure: "Verb (dict) / Emotion Noun + に堪えない / にたえない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_ni_taeru", "g_wo_kinji_enai", "g_kagiri_da"],
  patterns: ["に堪えない", "に耐えない", "にたえない", "見るに堪え", "感謝に堪え", "遺憾に堪え"],
  guards: [],
  ex: [
    ["長年にわたる皆様のご厚意に、感謝に堪えません。", "I am deeply overwhelmed with gratitude for your kindness over so many years.", "感謝に堪えません"],
    ["あまりの惨状に、思わず目を背けたくなるほど見るに堪えなかった。", "The devastation was so unbearable to watch that I instinctively wanted to look away.", "見るに堪えなかった"],
  ],
});

g({
  id: "g_ni_taeru",
  pattern: "〜に堪える",
  reading: "にたえる",
  meaning: "worthy of withstanding [scrutiny,鑑賞, heavy use]",
  intuition:
    "The proud positive twin of に堪えない! Saying 鑑賞に堪える作品 ('a work worthy of true artistic appreciation') or 批判に堪える議論 ('an argument strong enough to withstand criticism') praises genuine, enduring quality.",
  structure: "Verb (dict) / Noun + に堪える / に耐える / にたえる",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_ni_taenai", "g_ni_tarinai", "g_dake_no_koto_wa_aru"],
  patterns: ["に堪える", "に耐える", "に堪えうる", "に耐えうる", "鑑賞に堪え"],
  guards: ["に堪えない", "に耐えない"],
  ex: [
    ["簡素な作りに見えて、何十年もの歳月に耐える頑丈な家だ。", "Simple though it looks, it's a sturdy house built to withstand decades of time.", "に耐える"],
    ["細部まで磨き抜かれた、大人の鑑賞に堪える見事な映画だった。", "Polished down to every detail, it was a splendid film worthy of adult appreciation.", "に堪える"],
  ],
});

g({
  id: "g_ni_itaru",
  pattern: "〜に至る / 〜に至って",
  reading: "にいたる / にいたって",
  meaning: "reaching the culmination of ~; arriving at this late stage",
  intuition:
    "至る traces a long, momentous journey all the way to its final arrival point! 'How it *came to* be solved' (解決に至る経緯), or with に至っては / に至って, arriving at an extreme stage ('Now that things have *reached this point*...' — ここに至っては).",
  structure: "Noun / Verb (dict) + に至る / に至って(は) / に至った",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_itaru_made", "g_ni_oyonde", "g_sue_ni"],
  patterns: ["に至る", "に至った", "に至って", "に至っては", "にいたる", "にいたって"],
  guards: ["に至るまで"],
  ex: [
    ["数々の誤解が重なり、ついに計画は白紙に戻るに至った。", "Piling misunderstanding upon misunderstanding, the plan finally ended up back at square one.", "に至った"],
    ["ここに至っては、もう引き返す選択肢は残されていない。", "Having reached this stage, the option of turning back no longer exists.", "ここに至っては"],
  ],
});

g({
  id: "g_ni_itaru_made",
  pattern: "〜に至るまで",
  reading: "にいたるまで",
  meaning: "all the way down to even [the tiniest detail]!",
  intuition:
    "Sweep from the grandest overview all the way down to the finest, most surprising detail! 'From the lighting all the way down to the texture of the doorknobs, everything was handcrafted' (ドアノブの手触りに至るまで). Highlights obsessive care or total scope.",
  structure: "Noun + に至るまで / にいたるまで",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_itaru", "g_wo_hajime", "g_ni_watatte"],
  patterns: ["に至るまで", "にいたるまで"],
  guards: [],
  ex: [
    ["舞台の衣装から小道具の模様に至るまで、すべて職人たちの手作りだ。", "From the stage costumes all the way down to the patterns on the props, everything is handmade.", "に至るまで"],
    ["その博物館は、当時の庶民の暮らしぶりに至るまで丁寧に再現している。", "That museum carefully recreates everything all the way down to ordinary daily life back then.", "に至るまで"],
  ],
});

g({
  id: "g_wo_yogi_naku_sareru",
  pattern: "〜を余儀なくされる",
  reading: "をよぎなくされる",
  meaning: "forced by circumstance with zero alternative",
  intuition:
    "余儀なく means 'leaving no other choice.' When an external storm, budget cut, or crisis corners someone into a painful pivot—'Forced to postpone the tour' (延期を余儀なくされた) or 'Forced to retreat' (撤退を余儀なくされる)—this conveys dignified, unavoidable necessity.",
  structure: "Noun + を余儀なくされる / を余儀なくさせる",
  c: "causation",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_zaru_wo_enai", "g_shika_nai", "g_causative_passive"],
  patterns: ["を余儀なくされ", "を余儀なくさせ", "余儀なく"],
  guards: [],
  ex: [
    ["予期せぬ大雪により、登山隊はルート変更を余儀なくされた。", "Due to unexpected heavy snow, the climbing team was forced to alter its route.", "を余儀なくされた"],
    ["怪我の影響で、エースは決勝戦の欠場を余儀なくされた。", "Because of the injury, the ace had no choice but to sit out the finals.", "を余儀なくされた"],
  ],
});

g({
  id: "g_wo_kinji_enai",
  pattern: "〜を禁じ得ない",
  reading: "をきんじえない",
  meaning: "cannot suppress / hold back [tears, sympathy, shock]",
  intuition:
    "禁じる means 'to forbid / hold back.' So 涙を禁じ得ない ('cannot hold back tears') or 同情を禁じ得ない ('cannot help feeling deep sympathy') expresses a powerful, noble wave of human feeling rising cleanly above your self-control.",
  structure: "Emotion Noun (涙 / 驚き / 怒り / 同情) + を禁じ得ない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_zuni_wa_irarenai", "g_ni_taenai", "g_te_naranai"],
  patterns: ["を禁じ得ない", "を禁じえない", "禁じ得な"],
  guards: [],
  ex: [
    ["彼の懸命な姿を目にして、会場の誰もが涙を禁じ得なかった。", "Seeing his wholehearted effort, no one in the hall could hold back tears.", "を禁じ得なかった"],
    ["そのあまりに理不尽な仕打ちには、強い憤りを禁じ得ない。", "At such an utterly unreasonable treatment, I cannot suppress deep indignation.", "を禁じ得ない"],
  ],
});

g({
  id: "g_wo_monotomosezu",
  pattern: "〜をものともせず",
  reading: "をものともせず",
  meaning: "brushing aside [danger, pain, obstacles] fearlessly",
  intuition:
    "Heroic, cinematic grit! Literally 'treating [a roaring storm or towering rival] as nothing at all,' をものともせず celebrates someone marching straight through terrifying adversity without flinching: 嵐をものともせず船を出した.",
  structure: "Obstacle / Hardship Noun + をものともせず (に)",
  c: "contrast",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_wo_yoso_ni", "g_ni_mo_kakawarazu", "g_nuku"],
  patterns: ["をものともせず", "をもものともせず", "ものともせず"],
  guards: [],
  ex: [
    ["吹き荒れる猛吹雪をものともせず、救助隊は前へ進み続けた。", "Brushing aside the howling blizzard as if it were nothing, the rescue team pressed on.", "をものともせず"],
    ["彼女は足の痛みをものともせずに、最後の直線で一気に抜き去った。", "Paying no heed to the pain in her leg, she surged ahead on the final straightaway.", "をものともせずに"],
  ],
});

g({
  id: "g_wo_yoso_ni",
  pattern: "〜をよそに",
  reading: "をよそに",
  meaning: "paying zero mind to [others' worries, noise, rules]",
  intuition:
    "よそ means 'somewhere else / none of my concern.' Watch a carefree protagonist breeze right past a worried crowd (周囲の心配をよそに 'paying no mind to everyone's anxiety'), or cherry trees quietly blooming amid city bustle (都会の喧騒をよそに). Vivid, contrasting, and cinematic!",
  structure: "Noun + をよそに / を余所に",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_wo_monotomosezu", "g_ni_mo_kakawarazu", "g_ni_hanshite"],
  patterns: ["をよそに", "を余所に"],
  guards: [],
  ex: [
    ["周囲の不安をよそに、彼は鼻歌まじりで大舞台へ向かった。", "Paying no heed to everyone's worries, he strolled toward the big stage humming a tune.", "をよそに"],
    ["駅前の賑わいをよそに、神社の境内だけは静かな時間が流れていた。", "Indifferent to the bustle by the station, quiet time flowed solely inside the shrine grounds.", "をよそに"],
  ],
});

g({
  id: "g_wo_kawakiri_ni",
  pattern: "〜を皮切りに",
  reading: "をかわきりに",
  meaning: "starting with A as the opening salvo, a whole wave follows!",
  intuition:
    "Originally from traditional moxibustion—lighting the very first spark! When one concert kicks off a 20-city tour (東京公演を皮切りに), or one hit cafe sparks a neighborhood renaissance, を皮切りに captures exciting chain-reaction momentum.",
  structure: "Noun + を皮切りに (して / として)",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_wo_hajime", "g_wo_kikkake_ni", "g_wo_keiki_ni"],
  patterns: ["を皮切りに", "をかわきりに"],
  guards: [],
  ex: [
    ["横浜での開幕戦を皮切りに、全国十都市を巡るツアーが始まった。", "Kicking off with the opening show in Yokohama, a tour across ten cities began.", "を皮切りに"],
    ["あの小さなパン屋を皮切りに、寂れていた通りにおしゃれな店が次々と増えた。", "Starting with that little bakery, charming shops began popping up one after another on the quiet street.", "を皮切りに"],
  ],
});

g({
  id: "g_wo_he_te",
  pattern: "〜を経て",
  reading: "をへて",
  meaning: "having passed through [time, trials, stages, places]",
  intuition:
    "経る means 'to pass through and be shaped by.' Whether a traveler passes *through* Kyoto on the way west, a seed matures *through* three winters (長い歳月を経て), or a rough draft shines *through* countless revisions, を経て honors the journey that forged the present.",
  structure: "Time / Process / Place Noun + を経て / を経た",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_sue_ni", "g_wo_tsujite", "g_wo_fumaete"],
  patterns: ["を経て", "を経た", "をへて"],
  guards: [],
  ex: [
    ["十年の歳月を経て、かつての幼なじみたちは再び同じ駅で出会った。", "Having passed through ten years of time, the childhood friends met again at the same station.", "を経て"],
    ["厳しい審査を経て、ついに彼の作品が展示されることに決まった。", "Having passed through strict screening, his artwork was finally chosen for exhibition.", "を経て"],
  ],
});

g({
  id: "g_wo_fumaete",
  pattern: "〜を踏まえて",
  reading: "をふまえて",
  meaning: "standing firmly on / taking [lessons, feedback, facts] into account",
  intuition:
    "踏まえる literally means planting both feet squarely on solid ground before taking your next stride! 'Taking last year's mistakes to heart, we redesigned the event' (去年の反省を踏まえて). Thoughtful, grounded, and mature.",
  structure: "Noun + を踏まえて / を踏まえ / を踏まえた + Noun",
  c: "causation",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_motozuite", "g_wo_moto_ni", "g_wo_he_te"],
  patterns: ["を踏まえて", "を踏まえ", "を踏まえた", "をふまえて"],
  guards: [],
  ex: [
    ["前回の失敗を踏まえて、今回は事前のリハーサルを念入りに行った。", "Building on the lessons of last time's slip, we rehearsed thoroughly in advance this time.", "を踏まえて"],
    ["現場の声を踏まえた改善案は、すぐに全員の賛同を得た。", "The improvement plan grounded in voices from the field immediately won everyone's support.", "を踏まえた"],
  ],
});

g({
  id: "g_ni_hikikae",
  pattern: "〜にひきかえ",
  reading: "にひきかえ",
  meaning: "in stark, dramatic contrast to A, B is...",
  intuition:
    "Sharper and more emotional than neutral 〜に比べて! Place two starkly opposite scenes side by side: 'In stark contrast to yesterday's bright sunshine, today is bitter sleet' (昨日の穏やかな晴天にひきかえ), or contrasting a tidy older sibling with a chaotic younger one.",
  structure: "Noun / Plain Clause(の) + にひきかえ / に引き換え",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_kurabete", "g_taishite_ippou", "g_hanmen"],
  patterns: ["にひきかえ", "に引き換え", "に引きかえ"],
  guards: [],
  ex: [
    ["いつも落ち着いている姉にひきかえ、弟の私はすぐ慌ててしまう。", "In stark contrast to my always-composed older sister, I panic right away.", "にひきかえ"],
    ["昼間の賑やかさに引き換え、夜の港は驚くほど静まり返っていた。", "In sharp contrast to its daytime bustle, the harbor at night fell astonishingly still.", "に引き換え"],
  ],
});

g({
  id: "g_ni_sokushite",
  pattern: "〜に即して",
  reading: "にそくして",
  meaning: "staying strictly faithful to [facts, reality, context]",
  intuition:
    "Keep both feet grounded in real-world truth rather than abstract theory! 事実に即して ('sticking faithfully to the facts'), 時代の変化に即したルール ('rules tailored closely to the shifting era'). Crisp, analytical, and lucid.",
  structure: "Noun + に即して / に即し / に即した + Noun",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_sotte", "g_ni_terashite", "g_ni_motozuite"],
  patterns: ["に即して", "に即し", "に即した", "にそくして"],
  guards: [],
  ex: [
    ["机上の空論ではなく、現場の実情に即して対策を考えよう。", "Rather than armchair theory, let's craft solutions grounded directly in reality on the ground.", "に即して"],
    ["あくまで客観的な事実に即した報道を心がけている。", "They strive to report strictly faithful to objective facts.", "に即した"],
  ],
});

g({
  id: "g_ni_terashite",
  pattern: "〜に照らして",
  reading: "にてらして",
  meaning: "held up against the light of [law, conscience, experience]",
  intuition:
    "照らす means 'to shine a lamp upon.' Holding a choice up to your own conscience (自分の良心に照らして) or measuring a claim against historical records (過去の記録に照らし合わせて)—a luminous metaphor for careful, honest judgment.",
  structure: "Standard / Principle Noun + に照らして / に照らし合わせて",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_sokushite", "g_ni_motozuite", "g_kara_suru_to"],
  patterns: ["に照らして", "に照らし", "にてらして"],
  guards: [],
  ex: [
    ["自分の良心に照らして恥ずかしくない道を選びたい。", "I want to choose a path I can feel unashamed of when held up to my own conscience.", "に照らして"],
    ["これまでの経験に照らしてみると、この静けさは嵐の前触れかもしれない。", "Measured against my experience so far, this calm might be the prelude to a storm.", "に照らして"],
  ],
});

g({
  id: "g_ni_katakunai",
  pattern: "〜に難くない",
  reading: "にかたくない",
  meaning: "not at all hard to [imagine / understand / sympathize with]",
  intuition:
    "難い means 'difficult,' so に難くない gently says 'it takes zero effort to picture how they felt!' Almost always paired with mental empathy verbs like 想像に難くない ('easy to imagine') or 察するに難くない ('not hard to fathom'). Warm, eloquent empathy.",
  structure: "Verb (dict) / Noun (想像・理解・推察) + に難くない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_gatai", "g_ni_tarinai", "g_te_naranai"],
  patterns: ["に難くない", "にかたくない", "想像に難く"],
  guards: [],
  ex: [
    ["長年連れ添った愛犬を失った悲しみは、想像に難くない。", "It is not at all hard to imagine the sorrow of losing a beloved dog of many years.", "想像に難くない"],
    ["当時の彼らがどれほど心細かったか、察するに難くない。", "It isn't hard to fathom just how lonely and anxious they must have felt back then.", "察するに難くない"],
  ],
});

g({
  id: "g_gatera",
  pattern: "〜がてら",
  reading: "がてら",
  meaning: "while I'm already out doing A, might as well do B too!",
  intuition:
    "Breezy, charming multitasking! 'While taking a stroll, I dropped by the bakery' (散歩がてらパン屋に寄った), or 'While grabbing lunch, let's chat about the trip!' A is your main outing, and B piggybacks effortlessly along for the ride.",
  structure: "Noun / Verb (ます-stem) + がてら",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_katawara", "g_katagata", "g_nagara"],
  patterns: ["がてら", "散歩がてら", "買い物がてら", "遊びがてら"],
  guards: [],
  ex: [
    ["夕方の散歩がてら、駅前の本屋で新刊を覗いてきた。", "While out on my evening stroll, I popped into the station bookstore to browse new releases.", "散歩がてら"],
    ["気分転換がてら、少し離れた公園までコーヒーを買いに行こうか。", "For a little change of pace too, shall we walk over to the park café for coffee?", "がてら"],
  ],
});

g({
  id: "g_katawara",
  pattern: "〜かたわら",
  reading: "かたわら",
  meaning: "alongside a main career/life, pursuing a side passion",
  intuition:
    "Picture someone holding down their daytime work *while right alongside it* quietly painting watercolors or writing novels at night (会社で働くかたわら、小説を書いている). Much larger-scale and longer-running than quick errand がてら!",
  structure: "Verb (dict) / Nounの + かたわら / 傍ら",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_gatera", "g_ippou_de", "g_tsutsu"],
  patterns: ["かたわら", "傍ら"],
  guards: [],
  ex: [
    ["彼は医師として働くかたわら、地域の子どもたちに野球を教えている。", "Alongside working as a doctor, he coaches baseball for the neighborhood kids.", "かたわら"],
    ["大学で研究を続ける傍ら、古い民話の収集にも力を注いだ。", "While pursuing research at university, he also poured energy into collecting old folktales.", "傍ら"],
  ],
});

g({
  id: "g_katagata",
  pattern: "〜かたがた",
  reading: "かたがた",
  meaning: "polite double-purpose: 'both to thank you and to...'",
  intuition:
    "The gracious, formal kimono-clad sibling of がてら! Used in polite visits and letters when combining two courteous purposes: お礼かたがたご挨拶に伺いました ('I came both to offer my thanks and to pay my respects').",
  structure: "Noun (挨拶 / お礼 / お見舞い) + かたがた",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_gatera", "g_katawara", "g_ni_saishite"],
  patterns: ["かたがた", "傍ら"],
  guards: ["傍ら"],
  ex: [
    ["先日の御礼かたがた、近況のご報告に参りました。", "I came by both to express thanks for the other day and to share how things have been going.", "かたがた"],
    ["退院のお祝いかたがた、みんなで好物の果物を持ち寄った。", "Combining our visit with celebrating their discharge, we all brought their favorite fruit.", "かたがた"],
  ],
});

g({
  id: "g_soba_kara",
  pattern: "〜そばから",
  reading: "そばから",
  meaning: "no sooner do I do A than it gets undone right away!",
  intuition:
    "Pure comedic (or weary!) Sisyphus energy! 'No sooner do I memorize a kanji than I forget it!' (覚えるそばから忘れてしまう) or 'As fast as I tidy up the toys, the kids scatter them right back across the floor!' Always captures a frustratingly quick loop of undoing.",
  structure: "Verb (dict / た) + そばから",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_ta_totan", "g_tabi_ni", "g_kiri_ga_nai"],
  patterns: ["そばから", "端から"],
  guards: [],
  ex: [
    ["せっかく部屋を片付けたそばから、弟がまた漫画を広げ始めた。", "No sooner had I tidied the room than my little brother started spreading manga everywhere again.", "そばから"],
    ["新しい単語を覚えるそばから抜けていく気がするけど、繰り返すしかないね。", "It feels like new words slip out as fast as I learn them, yet repetition is the only way.", "そばから"],
  ],
});

g({
  id: "g_ga_hayai_ka",
  pattern: "〜が早いか",
  reading: "がはやいか",
  meaning: "the split-second A happened, B instantly fired!",
  intuition:
    "Literally asking 'Which was faster—A or B?!' Because B fires so instantaneously on top of A that your eyes can barely separate them: 'The instant the starting pistol cracked, she shot forward like an arrow!' (合図が鳴るが早いか).",
  structure: "Verb (dict / た) + が早いか",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "literary",
  near: ["g_ya_ina_ya", "g_ta_totan", "g_ka_nai_ka_no_uchi_ni"],
  patterns: ["が早いか", "がはやいか"],
  guards: [],
  ex: [
    ["玄関の扉が開くが早いか、飼い犬が勢いよく飛び出してきた。", "No sooner had the front door opened than our dog bounded straight out.", "が早いか"],
    ["彼はメールを読むが早いか、上着を掴んで部屋を飛び出した。", "The split-second he read the email, he grabbed his coat and dashed out of the room.", "が早いか"],
  ],
});

g({
  id: "g_ya_ina_ya",
  pattern: "〜や否や",
  reading: "やいなや",
  meaning: "the very instant A happened, immediately B (dramatic written)",
  intuition:
    "Classical 'whether A happened or not yet—BAM, B!' Slightly more stately and literary than が早いか, it's a favorite of light novels, news features, and epic narration: 'The moment the curtain rose, thunderous applause rolled across the hall!'",
  structure: "Verb (Dictionary Form) + や否や / やいなや",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "literary",
  near: ["g_ga_hayai_ka", "g_ta_totan", "g_nari"],
  patterns: ["や否や", "やいなや"],
  guards: [],
  ex: [
    ["ステージの照明が点くや否や、客席から大歓声が沸き起こった。", "The very instant the stage lights flicked on, a huge cheer erupted from the crowd.", "や否や"],
    ["電車がホームに滑り込むや否や、待ち構えていた乗客が一斉に動いた。", "The moment the train glided into the platform, waiting passengers surged forward at once.", "や否や"],
  ],
});

g({
  id: "g_nari",
  pattern: "〜なり (Immediate Action)",
  reading: "なり",
  meaning: "immediately upon doing A, abruptly did B!",
  intuition:
    "Watch one single person pull an immediate, slightly startling move right after Action A—walking in the door and immediately flopping face-down on the sofa (帰るなりソファに倒れ込んだ), or hearing the news and bursting straight out the door. Always same subject, past narrative!",
  structure: "Verb (Dictionary Form) + なり",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_ya_ina_ya", "g_nari_ni", "g_nari_to"],
  patterns: ["帰るなり", "見るなり", "聞くなり", "座るなり", "起きるなり", "開けるなり", "入るなり"],
  guards: ["なりに", "なりとも", "かなり", "いきなり", "隣"],
  ex: [
    ["彼女は私の顔を見るなり、ほっとしたように微笑んだ。", "The moment she saw my face, she smiled as if deeply relieved.", "見るなり"],
    ["彼は部屋に入るなり、カバンを放り出して窓を開け放った。", "Immediately upon stepping into the room, he tossed his bag aside and flung open the window.", "入るなり"],
  ],
});

g({
  id: "g_nari_ni",
  pattern: "〜なりに",
  reading: "なりに",
  meaning: "in one's own modest, fitting way",
  intuition:
    "One of the humblest, most compassionate expressions in Japanese! 'Even if I'm not a pro, I tried my best *in my own way*' (私なりに精一杯頑張った), or 'Every season has its own distinct charm' (それぞれの季節なりの良さがある). Zero arrogance, pure sincerity.",
  structure: "Noun / Plain Clause + なりに / なりの",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 3,
  reg: "neutral",
  near: ["g_nari", "g_nari_to", "g_rashii"],
  patterns: ["なりに", "なりの", "自分なりに", "私なりに", "彼なりに", "それなりに"],
  guards: ["いきなり"],
  ex: [
    ["不器用だけれど、彼も彼なりに一生懸命みんなを気遣っているんだよ。", "He may be clumsy, yet in his own way he's trying his very best to look out for everyone.", "彼なりに"],
    ["完璧じゃなくてもいい、まずは自分なりのペースで続けてみよう。", "It doesn't have to be perfect—first just try keeping at it at your own pace.", "自分なりの"],
  ],
});

g({
  id: "g_nari_to",
  pattern: "〜なり〜なり",
  reading: "なり〜なり",
  meaning: "whether A or B (just pick one suitable option!)",
  intuition:
    "Hand someone a couple of easy suggestions with a warm 'up to you, just do *something* like this!': 'Call me or text me—either way, let me know when you arrive!' (電話するなりメッセージを送るなりして). Slightly livelier and more urging than plain たり〜たり.",
  structure: "Noun / Verb (dict) + なり + Noun / Verb (dict) + なり",
  c: "spoken",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_tari_tari", "g_ni_shiro", "g_nari_ni"],
  patterns: ["なり〜なり", "電話するなり", "休むなり", "食べるなり", "焼くなり煮るなり"],
  regex: "[\\p{Script=Han}\\p{Script=Hiragana}]+なり[\\p{Script=Han}\\p{Script=Hiragana}]+なり",
  guards: [],
  ex: [
    ["疲れているなら、少し横になるなり温かいお茶を飲むなりして休んでね。", "If you're tired, lie down for a bit or have some warm tea—do whatever helps you rest.", "なるなり"],
    ["迷っているなら、先輩に相談するなり本で調べるなりしてみたら？", "If you're stuck, why not ask a senior or look it up in a book or something?", "相談するなり"],
  ],
});

g({
  id: "g_toshite_nai",
  pattern: "〜として〜ない",
  reading: "として〜ない",
  meaning: "not even a single [one]!",
  intuition:
    "Put 'one' + counter (一人, 一日, 一度) before として and close with a negative to make an absolute, sweeping emotional statement: 'Not a single day went by without thinking of home' (一日として忘れたことはない). Far more stirring than plain 一日も.",
  structure: "一 + Counter + として + Negative",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_to_shite", "g_mo_also", "g_sura"],
  patterns: ["一人として", "一日として", "一度として", "一つとして"],
  guards: [],
  ex: [
    ["この十年、君のことを思い出さなかった日は一日としてない。", "In these ten years, not a single day has passed without thinking of you.", "一日として"],
    ["あれほど厳しい練習だったのに、弱音を吐く部員は一人としていなかった。", "Tough as the practice was, not a single club member uttered a complaint.", "一人として"],
  ],
});

g({
  id: "g_to_itte_mo_kagon",
  pattern: "〜と言っても過言ではない",
  reading: "といってもかごんではない",
  meaning: "it is no exaggeration to say that ~",
  intuition:
    "過言 means 'overstatement / exaggeration.' When you want to give high praise or state a bold truth with eloquent poise, wrap it in と言っても過言ではない: 'It's no exaggeration to say that single encounter changed my entire life.'",
  structure: "Plain Clause + と言っても過言ではない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_to_iu_mono_da", "g_ni_hoka_naranai", "g_koto_wa_iu_made_mo_nai"],
  patterns: ["と言っても過言ではない", "といっても過言ではない", "過言ではない", "過言ではありません"],
  guards: [],
  ex: [
    ["この一冊との出会いが私の人生を変えたと言っても過言ではない。", "It is no exaggeration to say that encountering this single book changed my life.", "と言っても過言ではない"],
    ["今日の勝利は彼の粘り強い守備のおかげと言っても過言ではないだろう。", "It's surely no exaggeration to credit today's win to his tenacious defense.", "と言っても過言ではない"],
  ],
});

g({
  id: "g_to_ie_domo",
  pattern: "〜といえども",
  reading: "といえども",
  meaning: "even though ~; even if one is [a king / a pro]",
  intuition:
    "The commanding, classical ancestor of とはいえ! 'Even a seasoned veteran makes mistakes' (ベテランといえども) or 'Even though spring has arrived, winter still lingers on the peaks.' Carries the crisp ring of proverbs, speeches, and epic drama.",
  structure: "Noun / Plain Clause (no だ) + といえども / と言えども",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "literary",
  near: ["g_to_wa_ie", "g_ni_mo_kakawarazu", "g_taru_mono"],
  patterns: ["といえども", "と言えども", "と雖も"],
  guards: [],
  ex: [
    ["どれほど優れた名医といえども、すべての病を治せるわけではない。", "Even the most brilliant master physician cannot cure every illness.", "といえども"],
    ["たとえ親友と言えども、踏み込んではならない領域はある。", "Even between best friends, there are boundaries one must not cross.", "と言えども"],
  ],
});

g({
  id: "g_to_areba",
  pattern: "〜とあれば",
  reading: "とあれば",
  meaning: "if it's for the sake of ~, I'll gladly do anything!",
  intuition:
    "Spoken with wholehearted devotion and zero hesitation! 'If it's for my daughter's smile, I'd travel to the ends of the earth' (娘の笑顔のためとあれば) or 'If there's a rare vinyl record on sale, he'll line up at dawn!' Radiates passion and special commitment.",
  structure: "Noun / Plain Clause + とあれば",
  c: "conditionals",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_to_atte", "g_nara_cond", "g_te_demo"],
  patterns: ["とあれば"],
  guards: [],
  ex: [
    ["大切な仲間のためとあれば、どんな危険な場所へでも駆けつけるさ。", "If it's for a dear friend, I'll rush into any danger without a second thought.", "とあれば"],
    ["滅多に聴けない名演とあれば、遠方からでも足を運ぶ価値がある。", "If it's a rare once-in-a-lifetime performance, it's worth traveling from afar.", "とあれば"],
  ],
});

g({
  id: "g_to_atte",
  pattern: "〜とあって",
  reading: "とあって",
  meaning: "precisely because of the special occasion/factor A, B happened",
  intuition:
    "Sets the stage for an extraordinary buzz or reaction! 'Because it was the grand finale after ten years, tickets sold out in seconds' (十年ぶりの最終公演とあって). Always highlights a genuinely special, noteworthy reason—never mundane chores.",
  structure: "Noun / Plain Clause (no だ) + とあって",
  c: "causation",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_to_areba", "g_dake_ni", "g_dake_atte"],
  patterns: ["とあって", "とあっては"],
  guards: [],
  ex: [
    ["百年に一度の皆既日食とあって、展望台は早朝から満員だった。", "Because it was a once-in-a-century total solar eclipse, the observatory was packed from dawn.", "とあって"],
    ["人気作家のサイン会とあって、書店の前には長い列ができた。", "Given it was a signing by a beloved author, a long queue formed outside the bookstore.", "とあって"],
  ],
});

g({
  id: "g_to_kuru_to",
  pattern: "〜とくると",
  reading: "とくると",
  meaning: "when the topic turns to [A], suddenly everything shifts!",
  intuition:
    "Zoom in on someone's quirky soft spot or a specific scenario where behavior dramatically flips: 'He's usually shy, yet *when it comes to* trains, he'll talk nonstop for three hours!' (鉄道の話とくると). Playful, observant, and full of personality.",
  structure: "Noun / Clause + とくると / となると",
  c: "conditionals",
  jlpt: "N1",
  diff: 4,
  reg: "spoken",
  near: ["g_to_kite_wa", "g_to_ieba", "g_ni_kakete_wa"],
  patterns: ["とくると", "となると"],
  guards: [],
  ex: [
    ["普段は物静かな彼女も、大好きな映画の話とくると目が輝く。", "Usually soft-spoken, when the topic turns to her favorite films her eyes light right up.", "とくると"],
    ["いざ本番となると、やっぱり少し手が震えてくるね。", "Once it actually comes down to the real performance, my hands do tremble a bit after all.", "となると"],
  ],
});

g({
  id: "g_temo_sashitsukaenai",
  pattern: "〜ても差し支えない",
  reading: "てもさしつかえない",
  meaning: "there is no problem / harm in doing ~ (courteous formal permission)",
  intuition:
    "The crisp, gentlemanly formal cousin of 〜てもいい and 〜てもかまわない! Literally 'even if you do A, it causes no hindrance whatsoever.' Ideal in polite professional settings, official guides, and dignified dialogue.",
  structure: "Verb-て / Adj(〜くて・で) + も差し支えない / もさしつかえない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_te_mo_ii", "g_te_mo_kamawanai", "g_te_mo"],
  patterns: ["ても差し支えない", "でも差し支えない", "ても差し支えありません", "差し支えな"],
  guards: [],
  ex: [
    ["お急ぎでなければ、こちらの資料は明日お持ちいただいても差し支えありません。", "If you're not in a rush, there is no problem at all bringing these materials tomorrow.", "ても差し支えありません"],
    ["ご都合が合わなければ、オンラインでご参加いただいても差し支えないですよ。", "If the schedule doesn't line up, joining online poses no hindrance at all.", "ても差し支えない"],
  ],
});

g({
  id: "g_te_kara_to_iu_mono",
  pattern: "〜てからというもの",
  reading: "てからというもの",
  meaning: "ever since that unforgettable turning point A, everything changed!",
  intuition:
    "Amplifies everyday 〜てから with dramatic storytelling sweep! 'Ever since she adopted that stray kitten, laughter hasn't stopped echoing in the house' (子猫を拾ってからというもの). Always marks a vivid 'before and after' divide in life.",
  structure: "Verb-て + からというもの",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_te_kara", "g_to_iu_mono", "g_wo_kikkake_ni"],
  patterns: ["てからというもの", "でからというもの"],
  guards: [],
  ex: [
    ["あの映画を観てからというもの、ずっと聖地の海へ行ってみたいと思っている。", "Ever since watching that movie, I've nonstop dreamed of visiting the seaside where it's set.", "観てからというもの"],
    ["毎朝ジョギングを始めてからというもの、不思議と一日中気分が晴れやかだ。", "Ever since starting morning jogs, strangely my mood stays bright all day long.", "始めてからというもの"],
  ],
});

g({
  id: "g_te_made",
  pattern: "〜てまで",
  reading: "てまで",
  meaning: "going to the extreme length of A just to achieve B!",
  intuition:
    "Raises an astonished or questioning eyebrow at an extreme sacrifice! 'Do you really want to win *even at the cost of* wrecking your health?' (体を壊してまで勝ちたいのか) or 'I wouldn't go so far as to lie just to fit in.' Always questions or marvels at the steep price of A.",
  structure: "Verb-て / Noun + (て)まで",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_te_demo", "g_gurai_nara", "g_de_sae"],
  patterns: ["てまで", "でまで"],
  guards: [],
  ex: [
    ["自分の心を偽ってまで、誰かに合わせる必要なんてないんだよ。", "There's no need to go so far as betraying your own heart just to fit in with others.", "偽ってまで"],
    ["そこまで無理をしてまで続けることに、本当に意味があるのかな。", "Is there really meaning in keeping going even at the cost of pushing yourself that hard?", "してまで"],
  ],
});

g({
  id: "g_te_demo",
  pattern: "〜てでも",
  reading: "てでも",
  meaning: "even if it means resorting to A, I WILL do B!",
  intuition:
    "Where てまで looks critically at someone else's extreme, てでも burns with *your own* unstoppable resolve! 'Even if I have to borrow money, I'm going to see them!' or 'Even if I have to crawl, I'm crossing that finish line!' (這ってでもゴールする!).",
  structure: "Verb-て + でも",
  c: "conditionals",
  jlpt: "N1",
  diff: 4,
  reg: "spoken",
  near: ["g_te_made", "g_to_areba", "g_te_mo"],
  patterns: ["てでも", "ででも"],
  guards: [],
  ex: [
    ["徹夜してでも、明日の朝までにこの原稿を必ず書き上げるぞ。", "Even if it means pulling an all-nighter, I'm finishing this manuscript by morning!", "徹夜してでも"],
    ["どんなに遠回りをしてでも、自分の納得できる答えを見つけたい。", "Even if I have to take the longest detour, I want to find an answer I truly believe in.", "してでも"],
  ],
});

g({
  id: "g_de_wa_arumai_shi",
  pattern: "〜ではあるまいし",
  reading: "ではあるまいし",
  meaning: "it's not like you're a [child/stranger], so come on!",
  intuition:
    "A witty, gently scolding nudge! 'It's not like you're a little kid anymore—don't pout over losing one round!' (子どもではあるまいし) or 'We're not strangers, so don't hold back!' Spoken casually as じゃあるまいし.",
  structure: "Noun / Verb・Adj + のでは + あるまいし / じゃあるまいし",
  c: "spoken",
  jlpt: "N1",
  diff: 4,
  reg: "spoken",
  near: ["g_mai", "g_n_da_kara", "g_kuse_ni"],
  patterns: ["ではあるまいし", "じゃあるまいし", "あるまいし"],
  guards: [],
  ex: [
    ["子どもじゃあるまいし、お化け屋敷くらいでそんなに怖がるなよ。", "It's not like you're a little kid—don't get that spooked over a haunted house!", "じゃあるまいし"],
    ["今生の別れではあるまいし、そんなに悲しそうな顔をしないでくれ。", "It's not like we're saying goodbye forever, so please don't make such a sad face.", "ではあるまいし"],
  ],
});

g({
  id: "g_naradewa",
  pattern: "〜ならでは",
  reading: "ならでは",
  meaning: "uniquely possible ONLY with A!; signature charm of A",
  intuition:
    "Pure warm admiration for something irreplaceable! 'A rich flavor *only* a family-run shop of 80 years could create' (老舗ならではの味), or 'The quiet magic *unique to* snowy mornings' (雪の朝ならではの静けさ). Always celebratory and affectionate.",
  structure: "Noun + ならでは (の + Noun / だ)",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_ni_kakete_wa", "g_rashii", "g_dake_atte"],
  patterns: ["ならでは"],
  guards: [],
  ex: [
    ["海辺の町ならではの新鮮な魚介料理に、旅の疲れも吹き飛んだ。", "Fresh seafood dishes unique to a seaside town blew away all our travel fatigue.", "ならではの"],
    ["細かい気配りまで行き届くのは、長年の経験を積んだ彼ならではだ。", "Attending to even the finest details is something uniquely his after years of experience.", "ならではだ"],
  ],
});

// ============================================================================
// CHAPTER 6B: JLPT N1 FINISHING ARC & DEEP NUANCE MASTERY (~50 entries)
// ============================================================================

g({
  id: "g_nara_izashirazu",
  pattern: "〜ならいざ知らず",
  reading: "ならいざしらず",
  meaning: "maybe if it were A, sure — yet in this case...",
  intuition:
    "Set aside an understandable extreme case just to spotlight how baffling or unacceptable the current case is! 'If it were fifty years ago, maybe—yet in this day and age?!' (昔ならいざ知らず). Slightly more elevated and poetic than 〜ならまだしも.",
  structure: "Noun / Plain Clause + ならいざ知らず / はいざ知らず",
  c: "contrast",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_nara_mada_shimo", "g_wa_tomokaku", "g_wa_sateoki"],
  patterns: ["ならいざ知らず", "はいざ知らず", "いざ知らず"],
  guards: [],
  ex: [
    ["初心者ならいざ知らず、プロとして舞台に立つなら言い訳はできない。", "Maybe if you were a beginner, sure—yet stepping onstage as a pro leaves no room for excuses.", "ならいざ知らず"],
    ["昔ならいざ知らず、今や世界中のニュースが手のひらに届く時代だ。", "In the old days perhaps, yet today news from across the globe reaches the palm of our hand.", "ならいざ知らず"],
  ],
});

g({
  id: "g_wa_oroka",
  pattern: "〜はおろか",
  reading: "はおろか",
  meaning: "let alone A — not even basic B!",
  intuition:
    "おろか comes from 'far from it!' Put the harder/higher bar first, then show reality falls short of even the bare minimum: 'Let alone running a marathon, I can barely jog around the block!' (マラソンはおろか、近所を走るのさえきつい). Punchier and more formal than どころか.",
  structure: "Noun + はおろか ... も / さえ・すら + Negative",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_dokoro_ka", "g_wa_moto_yori", "g_sura"],
  patterns: ["はおろか", "は愚か"],
  guards: [],
  ex: [
    ["あまりの忙しさに、旅行はおろか週末の休みすら取れない。", "So swamped with work, forget traveling—I can't even take a weekend off.", "はおろか"],
    ["緊張しすぎて、台詞はおろか自分の名前さえ噛んでしまった。", "I was so nervous that—let alone my lines—I even stumbled over my own name.", "はおろか"],
  ],
});

g({
  id: "g_wa_moto_yori",
  pattern: "〜はもとより",
  reading: "はもとより",
  meaning: "A goes without saying — and B too!",
  intuition:
    "The sunny, expansive mirror twin of 〜はおろか! Instead of falling short, it celebrates something going above and beyond: 'Not only does this inn have wonderful hot springs (that goes without saying!), the hospitality is unforgettable too!'",
  structure: "Noun + はもとより / は固より ... も",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_wa_oroka", "g_nomi_narazu", "g_koto_wa_iu_made_mo_nai"],
  patterns: ["はもとより", "は固より", "は素より"],
  guards: [],
  ex: [
    ["この小説は国内はもとより、海外の読者からも熱い支持を得ている。", "Needless to say at home, this novel enjoys passionate support from readers overseas too.", "はもとより"],
    ["技術力はもとより、どんな場面でも揺るがない精神力が彼の強みだ。", "Technical skill goes without saying—unshakable composure in any moment is his real strength.", "はもとより"],
  ],
});

g({
  id: "g_wa_sateoki",
  pattern: "〜はさておき",
  reading: "はさておき",
  meaning: "setting A aside for a moment, let's focus on B!",
  intuition:
    "Gently lift a side issue off the desk so you can focus cleanly on what's urgent right now: 'Setting aside who made the mistake for a second, first let's fix the leak!' (原因はさておき). Practical, calm, and great for steering conversations.",
  structure: "Noun / Question Clause + はさておき",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_wa_tomokaku", "g_wo_nuki_ni_shite", "g_nara_izashirazu"],
  patterns: ["はさておき", "は偖置き"],
  guards: [],
  ex: [
    ["細かい手順はさておき、まずは全体のイメージを共有しよう。", "Setting the fine details aside for a moment, let's share the big picture first.", "はさておき"],
    ["勝敗はさておき、こうしてまた同じコートに立てたことが嬉しい。", "Putting winning or losing aside, I'm just glad we could stand on the same court again.", "はさておき"],
  ],
});

g({
  id: "g_wa_tomokaku",
  pattern: "〜はともかく",
  reading: "はともかく",
  meaning: "putting A aside for now, what really matters is B",
  intuition:
    "Very close to はさておき, yet はともかく often carries a softer personal evaluation: 'Setting aside how it looks, the flavor is out of this world!' (見た目はともかく、味は最高だ). Natural in both friendly chat and thoughtful writing.",
  structure: "Noun / Clause + はともかく (として)",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_wa_sateoki", "g_ni_shite_mo", "g_nara_mada_shimo"],
  patterns: ["はともかく", "ともかくとして", "は兎も角"],
  guards: [],
  ex: [
    ["値段はともかく、長く愛用できる本当に良い道具を選びたい。", "Putting price aside, I want to pick a genuinely fine tool I can cherish for years.", "はともかく"],
    ["冗談はともかく、そろそろ本題に入りましょうか。", "Jokes aside, shall we get into the main topic now?", "はともかく"],
  ],
});

g({
  id: "g_ni_shite",
  pattern: "〜にして",
  reading: "にして",
  meaning: "only at [the milestone/level of A]!; both A and B at once",
  intuition:
    "Compact and striking! Marking an extraordinary milestone: 'Even at *just eighteen*, she directed an award-winning film!' (弱冠十八歳にして) or 'Only *now*, after thirty years, did the truth surface!' Also gracefully fuses two traits: 'a scholar *and at the same time* a poet' (学者にして詩人).",
  structure: "Milestone / Role / Time Noun + にして",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ni_shite_wa", "g_ni_shite_mo", "g_to_shite"],
  patterns: ["にして、", "歳にして", "回目にして", "今にして"],
  guards: ["にしては", "にしても", "にする", "を抜きにして", "を中心にして", "をもとに"],
  ex: [
    ["彼はまだ二十歳にして、すでに独自の表現世界を確立している。", "At only twenty years old, he has already forged a creative world all his own.", "歳にして"],
    ["今にして思えば、あの回り道こそが一番の近道だったのかもしれない。", "Looking back now, that detour may actually have been the truest shortcut.", "今にして"],
  ],
});

g({
  id: "g_ni_shitatte",
  pattern: "〜にしたって",
  reading: "にしたって",
  meaning: "even if ~; even for [person/thing] (conversational)",
  intuition:
    "The warm, lively spoken sibling of 〜にしても! 'Even for me, that test was brutal!' (私にしたってきつかったよ) or 'Even if you apologize now, it takes time to heal.' Easygoing, natural, and rich with human voice.",
  structure: "Noun / Plain Clause + にしたって",
  c: "spoken",
  jlpt: "N1",
  diff: 4,
  reg: "spoken",
  near: ["g_ni_shite_mo", "g_to_shite_mo_casual", "g_da_tte"],
  patterns: ["にしたって"],
  guards: [],
  ex: [
    ["あいつにしたって、本当は誰より悔しかったに違いないよ。", "Even for him, deep down he must've been more frustrated than anyone.", "にしたって"],
    ["今さら急いだにしたって、あと五分縮めるのが精一杯だよ。", "Even if we hurry now, shaving off five minutes is the absolute most we can do.", "にしたって"],
  ],
});

g({
  id: "g_ni_oyobazu",
  pattern: "〜に及ばず / 〜に及ばない",
  reading: "におよばず / におよばない",
  meaning: "no need to go so far as ~; not even reaching / matching ~",
  intuition:
    "及ぶ means 'to reach up to.' Say ご心配には及びません ('There's no need to worry at all—it doesn't reach the point of needing worry!') for gracious reassurance, or 彼の足元にも及ばない ('not even close to matching his skill!') for humble admiration.",
  structure: "Noun / Verb (dict) + に及ばない / に及ばず",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_made_mo", "g_ni_oyonde", "g_ni_tarinai"],
  patterns: ["に及ばない", "に及ばず", "に及びません", "には及ばない", "におよばない"],
  guards: [],
  ex: [
    ["すぐ良くなりますから、どうかご心配には及びませんよ。", "I'll recover right away, so please—there's no need to worry at all.", "には及びません"],
    ["私など、師匠の足元にも及ばない未熟者です。", "Someone like me doesn't even come close to matching my master.", "にも及ばない"],
  ],
});

g({
  id: "g_ni_oyonde",
  pattern: "〜に及んで",
  reading: "におよんで",
  meaning: "only after reaching this late/critical stage of ~",
  intuition:
    "Often tinged with a shake of the head at bad timing! 'Only *now*, at the very eleventh hour, are you starting to panic?!' (今に及んで) or 'Only once the storm hit did everyone realize how fragile the bridge was.'",
  structure: "Late Stage Noun / Verb (dict) + に及んで / に及んでは",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_ni_itaru", "g_ni_oyobazu", "g_ue_wa"],
  patterns: ["に及んで", "に及んでは", "におよんで"],
  guards: [],
  ex: [
    ["今に及んで迷っている暇はない、決めた道を突き進もう。", "Having come this late, there's no time to hesitate—let's push straight ahead.", "今に及んで"],
    ["事ここに及んでは、包み隠さずすべてを打ち明けるしかない。", "With matters having reached this point, there's no choice but to lay everything bare.", "ここに及んでは"],
  ],
});

g({
  id: "g_ni_kagitta_koto",
  pattern: "〜に限ったことではない",
  reading: "にかぎったことではない",
  meaning: "it's not unique to just A (applies far more broadly)",
  intuition:
    "Gently widens someone's tunnel vision! 'Feeling nervous before a big day isn't unique to just *you*—everyone feels it!' (君に限ったことではないよ). Warm, perspective-giving, and crystal clear.",
  structure: "Noun + に限ったことではない",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_ni_kagirazu", "g_to_wa_kagiranai", "g_kagiri"],
  patterns: ["に限ったことではない", "に限ったことじゃない", "に限った話ではない"],
  guards: [],
  ex: [
    ["新しい環境で戸惑うのは、何も君に限ったことじゃないよ。", "Feeling out of place in a new environment isn't unique to you at all.", "に限ったことじゃない"],
    ["人手不足の悩みは、この業界に限ったことではないらしい。", "The struggle with staff shortages is apparently not confined to this industry alone.", "に限ったことではない"],
  ],
});

g({
  id: "g_ni_makasete",
  pattern: "〜に任せて",
  reading: "にまかせて",
  meaning: "surrendering freely to [impulse, momentum, feet, strength]",
  intuition:
    "任せる means 'to entrust / let go and let X take the wheel.' Walking wherever your feet carry you (足の向くままに / 気の向くままに), or speaking in a sudden burst of anger (勢いに任せて怒鳴ってしまった). Vivid, physical, and deeply expressive!",
  structure: "Noun (勢い / 感情 / 力 / 運) + に任せて / に任せ",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_mama", "g_amari", "g_wo_yoso_ni"],
  patterns: ["に任せて", "に任せ", "にまかせて"],
  guards: ["私に任せて", "俺に任せて", "僕に任せて"],
  ex: [
    ["一時の感情に任せて強い言葉を吐いたことを、あとで深く後悔した。", "Later I deeply regretted letting momentary emotion carry me into harsh words.", "に任せて"],
    ["休日は時計も見ず、気の向くまま、足に任せて知らない街を歩くのが好きだ。", "On days off I love leaving my watch behind and letting my feet wander unknown streets.", "に任せて"],
  ],
});

g({
  id: "g_ga_saigo",
  pattern: "〜が最後",
  reading: "がさいご",
  meaning: "once A happens, it's all over — zero turning back!",
  intuition:
    "Click—the trapdoor locks behind you! 'Once you lend him a book, that's the last you'll ever see of it!' (彼に本を貸したが最後) or 'Once you step into that dungeon, there's no coming back out.' Punchy, dramatic, and slightly ominous.",
  structure: "Verb-た + が最後",
  c: "conditionals",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_tara_saigo", "g_tara_cond", "g_mono_nara"],
  patterns: ["が最後", "たが最後", "だが最後"],
  guards: ["これが最後", "それが最後", "今日が最後", "今回が最後"],
  ex: [
    ["あの子は一度漫画を読み始めたが最後、朝まで絶対に止めない。", "Once that kid starts reading manga, that's it—they won't stop until morning.", "始めたが最後"],
    ["この秘密を誰かに漏らしたが最後、計画はすべて水の泡になる。", "Once this secret leaks to anyone, it's all over—the entire plan goes up in smoke.", "漏らしたが最後"],
  ],
});

g({
  id: "g_tara_saigo",
  pattern: "〜たら最後",
  reading: "たらさいご",
  meaning: "if A ever happens, that's the end of it! (spoken twin of が最後)",
  intuition:
    "Same point-of-no-return drama as が最後, only flowing even more naturally in live speech: 'If I lie down on the kotatsu even for a second, that's it—I'm asleep till midnight!' (こたつに入ったら最後!).",
  structure: "Verb-たら + 最後",
  c: "conditionals",
  jlpt: "N1",
  diff: 4,
  reg: "spoken",
  near: ["g_ga_saigo", "g_tara_cond", "g_mono_nara"],
  patterns: ["たら最後", "だら最後"],
  guards: [],
  ex: [
    ["一度こたつに入ったら最後、もう一歩も動けなくなるんだよな。", "Once you slip under the kotatsu, it's game over—you can't move an inch!", "入ったら最後"],
    ["彼を本気で怒らせたら最後、誰にも止められないよ。", "If you ever genuinely make him angry, that's the end of it—nobody can stop him.", "怒らせたら最後"],
  ],
});

g({
  id: "g_koto_to_te",
  pattern: "〜こととて",
  reading: "こととて",
  meaning: "because of the circumstance that ~ (humble / literary excuse)",
  intuition:
    "Graceful, classical humility—especially when apologizing gently for an honest flaw: 'Being inexperienced as I am, please forgive any clumsiness' (不慣れなこととて、どうかお許しください). Soft, warm, and timelessly polite.",
  structure: "Nounの / い-adj / な-adjな / Verb-た + こととて",
  c: "causation",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_mono_dakara", "g_yueni", "g_node"],
  patterns: ["こととて", "事とて"],
  guards: [],
  ex: [
    ["急なこととて、十分な準備もできず申し訳ございません。", "Because it happened so suddenly, I deeply apologize for not being able to prepare fully.", "こととて"],
    ["まだ世間を知らぬ子どものこととて、どうか大目に見てやってください。", "As they are still a child who knows little of the world, please look kindly upon it.", "こととて"],
  ],
});

g({
  id: "g_koto_nashi_ni",
  pattern: "〜ことなしに",
  reading: "ことなしに",
  meaning: "without doing A at all (crisp written emphasis)",
  intuition:
    "An even firmer, cleaner written cousin of 〜ことなく and 〜ないで! 'Without consulting anyone, he signed the transfer' (誰にも相談することなしに). Spotlights the total absence of an expected step.",
  structure: "Verb (Dictionary Form) + ことなしに",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_koto_naku", "g_naide_zuni", "g_wo_nuki_ni_shite"],
  patterns: ["ことなしに", "事なしに"],
  guards: [],
  ex: [
    ["地道な努力を積み重ねることなしに、確かな実力は身につかない。", "Without stacking steady effort day by day, genuine mastery never takes root.", "ことなしに"],
    ["彼は一言も言い訳をすることなしに、静かに自分の非を認めた。", "Without offering a single excuse, he quietly acknowledged his own mistake.", "ことなしに"],
  ],
});

g({
  id: "g_kurai_no_mono_da",
  pattern: "〜くらいのものです",
  reading: "くらいのものだ",
  meaning: "at most ~; nothing more than ~ (modest / understated)",
  intuition:
    "Gently downplays scale with a modest smile: 'All I can cook is maybe curry and miso soup, at most!' (作れるのはカレーくらいのものだ). Warmer and more conversational than clinical にすぎない.",
  structure: "Noun / Plain Clause + くらいのものだ / ぐらいのもんだ",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_ni_suginai", "g_kurai_gurai", "g_hodo_no_koto_dewa_nai"],
  patterns: ["くらいのものだ", "くらいのものです", "くらいのもんだ", "ぐらいのものだ", "ぐらいのもんだ"],
  guards: [],
  ex: [
    ["この町で夜遅くまで開いているのは、駅前のコンビニくらいのものだよ。", "The only place open late at night in this town is just the convenience store by the station.", "くらいのものだ"],
    ["私が手伝えたことなんて、ほんの少し荷物を運んだくらいのもんです。", "All I really helped with was nothing more than carrying a couple of bags.", "くらいのもんです"],
  ],
});

g({
  id: "g_hodo_no_koto_dewa_nai",
  pattern: "〜ほどのことではない",
  reading: "ほどのことではない",
  meaning: "it's not such a big deal as to ~; nothing to worry over",
  intuition:
    "Wave away someone's worry or excessive thanks with easy grace! 'Oh, it's nothing worth thanking me over!' (お礼を言われるほどのことじゃないよ) or 'It's a tiny scratch—nothing serious enough to go to the hospital for.'",
  structure: "Verb (dict) + ほどのことではない / ほどのことじゃない",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_made_mo", "g_koto_mo_nai", "g_hodo_nai"],
  patterns: ["ほどのことではない", "ほどのことじゃない", "ほどのことはない", "ほどでもない"],
  guards: [],
  ex: [
    ["大げさに心配するほどのことじゃないよ、一晩寝れば治るから。", "It's nothing big enough to worry so much about—one good night's sleep will fix it.", "ほどのことじゃない"],
    ["わざわざお礼をいただくほどのことではありません、困った時はお互いさまですから。", "It really isn't anything worth formal thanks—we all help each other out in a pinch.", "ほどのことではありません"],
  ],
});

g({
  id: "g_hodo_no_mono",
  pattern: "〜ほどの〜はない",
  reading: "ほどの〜はない",
  meaning: "nothing in the world is as [adj] as ~!",
  intuition:
    "The poetic superlative! Instead of plain 一番, you say 'Nothing else even *reaches the level of* A': 友達と笑い合う時間ほど幸せなものはない ('There is nothing in this world as happy as laughing with friends'). Resonant, warm, and deeply heartfelt.",
  structure: "Noun / Clause + ほど + Adj + Noun + はない",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_ichiban", "g_hodo", "g_ni_kagiru"],
  patterns: ["ほど〜はない", "ほど嬉しいものはない", "ほど楽しいことはない", "ほど美しいものはない", "ほど大切なものはない"],
  regex: "[\\p{Script=Han}\\p{Script=Hiragana}]+(ほど)[^。！？]{1,12}(?:もの|こと|人)はない",
  guards: [],
  ex: [
    ["長い山登りのあとに飲む湧き水ほど、美味しいものはない。", "Nothing in the world tastes as good as spring water drunk after a long mountain climb.", "ほど"],
    ["本音で語り合える仲間ほど、心強い存在はないよ。", "There is no presence more reassuring than friends you can speak honestly with.", "ほど"],
  ],
});

g({
  id: "g_zuni_wa_okanai",
  pattern: "〜ずにはおかない",
  reading: "ずにはおかない",
  meaning: "inevitably compels/moves [everyone]; refuses to leave without ~",
  intuition:
    "おかない means 'won't leave it alone.' When a melody is so breathtaking it *inevitably moves* everyone to tears (聴く人を感動させずにはおかない), or a hero swears 'I won't rest until I uncover the truth!'—pure unstoppable force.",
  structure: "Verb (a-stem) + ずにはおかない (する → せずにはおかない)",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_naide_wa_okanai", "g_zuni_wa_irarenai", "g_wo_kinji_enai"],
  patterns: ["ずにはおかない", "ずにはおかなかった", "せずにはおかない"],
  guards: [],
  ex: [
    ["あの雄大な夕焼けは、見る者すべてを感動させずにはおかない。", "That magnificent sunset inevitably stirs deep emotion in everyone who sees it.", "させずにはおかない"],
    ["この謎の真相を突き止めずにはおかないと、彼は静かに決意した。", "He quietly resolved that he would not rest until he uncovered the truth of this mystery.", "突き止めずにはおかない"],
  ],
});

g({
  id: "g_naide_wa_okanai",
  pattern: "〜ないではおかない",
  reading: "ないではおかない",
  meaning: "will inevitably trigger ~; won't stop until ~",
  intuition:
    "The close twin of 〜ずにはおかない, trading classical ず for crisp ないで with the exact same compelling weight: 'A scandal this huge won't leave the public silent' or 'That smile couldn't help winning over everyone in the room.'",
  structure: "Verb-ない + ではおかない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_zuni_wa_okanai", "g_naide_wa_irarenai", "g_zaru_wo_enai"],
  patterns: ["ないではおかない", "ないではおかなかった"],
  guards: [],
  ex: [
    ["彼女のひたむきな言葉は、周囲の心を動かさないではおかなかった。", "Her earnest words inevitably moved the hearts of everyone around her.", "動かさないではおかなかった"],
    ["今度こそ自分の手で決着をつけないではおかない。", "This time for sure, I won't rest until I settle it with my own hands.", "つけないではおかない"],
  ],
});

g({
  id: "g_naide_wa_irarenai",
  pattern: "〜ないではいられない",
  reading: "ないではいられない",
  meaning: "simply cannot help doing ~ (natural urge)",
  intuition:
    "The slightly softer, everyday twin of 〜ずにはいられない! When a puppy tilts its head and you just *have* to smile (笑わないではいられない), or hearing someone cry makes you reach out (声をかけないではいられない)—pure spontaneous human impulse.",
  structure: "Verb-ない + ではいられない",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_zuni_wa_irarenai", "g_naide_wa_okanai", "g_te_shouganai"],
  patterns: ["ないではいられない", "ないではいられなかった"],
  guards: [],
  ex: [
    ["あまりに懐かしくて、思わず声をかけないではいられなかった。", "It felt so nostalgic that I simply couldn't help calling out to them.", "かけないではいられなかった"],
    ["そんな嬉しそうな顔を見せられたら、こっちまで笑顔にならないではいられないよ。", "When you show me a face that happy, I can't help smiling right along with you.", "ならないではいられない"],
  ],
});

g({
  id: "g_nai_mono_ka",
  pattern: "〜ないものか / 〜ないものだろうか",
  reading: "ないものか / ないものだろうか",
  meaning: "couldn't there somehow be a way to ~? (wistful longing)",
  intuition:
    "Look up at the sky and sigh out a gentle hope that feels just slightly out of reach: 'Couldn't we somehow find a way for everyone to stay together?' (なんとかならないものだろうか) or 'Isn't there a way to make this gentler?' Tender, pensive, and deeply human.",
  structure: "Verb-ない (often potential) + ものか / ものだろうか",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_mono_da_wish", "g_ba_ii_noni", "g_kashira"],
  patterns: ["ないものか", "ないものだろうか", "ないもんか", "ないものかしら"],
  guards: [],
  ex: [
    ["もう少しみんなでゆっくり話せる時間を作れないものだろうか。", "Couldn't we somehow carve out a little more time for all of us to talk calmly?", "作れないものだろうか"],
    ["あの失われた古い楽譜を、もう一度聴くことはできないものか。", "Oh, couldn't there somehow be a way to hear that lost old score once more?", "できないものか"],
  ],
});

g({
  id: "g_beku_mo_nai",
  pattern: "〜べくもない",
  reading: "べくもない",
  meaning: "not even a shred of hope/possibility to ~",
  intuition:
    "Classic literary resignation: 知るべくもない ('there is no way one could ever know'), 及ぶべくもない ('beyond any hope of matching'). Quiet, stark, and elegant—like realizing a secret lies completely beyond human reach.",
  structure: "Verb (Dictionary Form) + べくもない (する → すべくもない)",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_you_ga_nai", "g_you_mo_nai", "g_beku"],
  patterns: ["べくもない", "べくもなかった", "知るべくも", "及ぶべくも"],
  guards: [],
  ex: [
    ["あの時彼が何を考えていたのか、今となっては知るべくもない。", "What he was thinking back then—there is no longer any way to know.", "知るべくもない"],
    ["独学の私では、長年の熟練職人にはとても及ぶべくもない。", "Self-taught as I am, there's not a hope of matching a lifelong master artisan.", "及ぶべくもない"],
  ],
});

g({
  id: "g_you_mo_nai",
  pattern: "〜ようもない",
  reading: "ようもない",
  meaning: "no way whatsoever to ~ (emphatic helplessness)",
  intuition:
    "Swap が for も in 〜ようがない and deepen the helplessness by a whole octave: 'There isn't even a *shred* of a way to explain it!' (説明のしようもない) or 'Nothing on earth can save it now' (助けようもない).",
  structure: "Verb (ます-stem) + ようもない / ようもなかった",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 4,
  reg: "neutral",
  near: ["g_you_ga_nai", "g_beku_mo_nai", "g_gatai"],
  patterns: ["ようもない", "ようもなかった", "しようもない", "仕様もない"],
  guards: [],
  ex: [
    ["手がかりが何一つ残っていないのだから、探しようもない。", "With not a single clue left behind, there is no way whatsoever to search.", "探しようもない"],
    ["胸がいっぱいで、この気持ちをどう伝えればいいか言いようもなかった。", "My heart was so full I had no way at all to express how I felt.", "言いようもなかった"],
  ],
});

g({
  id: "g_you_dewa",
  pattern: "〜ようでは",
  reading: "ようでは",
  meaning: "if things keep going like A, [bad outcome] B will follow!",
  intuition:
    "A candid coach's reality check! 'If you're already out of breath *like this*, you'll never survive the finals!' (こんなことで音を上げているようでは). Always looks critically at a weak current state A and warns where it leads.",
  structure: "Plain Clause / な-adjな / Nounの + ようでは / ようじゃ",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_you_nara", "g_ba_cond", "g_nara_cond"],
  patterns: ["ようでは", "ようじゃ"],
  guards: [],
  ex: [
    ["これくらいの失敗で諦めているようでは、大きな夢は掴めないぞ。", "If you're giving up over a tiny setback like this, you'll never catch a big dream!", "いるようでは"],
    ["今からそんなに緊張しているようじゃ、本番が思いやられるよ。", "If you're already this nervous now, I worry about how the real show will go.", "いるようじゃ"],
  ],
});

g({
  id: "g_you_nara",
  pattern: "〜ようなら",
  reading: "ようなら",
  meaning: "if it looks like A / if A seems to be the case",
  intuition:
    "Gentle, considerate conditional! Instead of blunt 'If you're sick,' 具合が悪いようなら ('If it *seems like* you're feeling unwell, rest right away') softens the assumption with kind observation—perfect for caring suggestions.",
  structure: "Plain Clause / な-adjな / Nounの + ようなら (ば)",
  c: "conditionals",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_you_dewa", "g_nara_cond", "g_you_da"],
  patterns: ["ようなら", "ようならば"],
  guards: [],
  ex: [
    ["もし雨が降り出すようなら、無理せず駅で待っていてね。", "If it looks like rain is starting to fall, don't push it—wait at the station.", "降り出すようなら"],
    ["一人では運びきれないようなら、いつでも手伝いに行くよ。", "If it seems too much to carry alone, I'll come help anytime.", "きれないようなら"],
  ],
});

g({
  id: "g_dokoro_no_sawagi",
  pattern: "〜どころの騒ぎではない",
  reading: "どころのさわぎではない",
  meaning: "way past A — it's an utter crisis / chaos!",
  intuition:
    "Crank 〜どころではない all the way to eleven! 騒ぎ means 'commotion / uproar'—so saying 'Wind? Forget a breeze—*it's way past that*, trees are uprooting!' turns a mild word into vivid, dramatic scale.",
  structure: "Noun / Verb (dict) + どころの騒ぎではない / どころの騒ぎじゃない",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "spoken",
  near: ["g_dokoro_dewa_nai", "g_dokoro_ka", "g_te_iru_baai_ja_nai"],
  patterns: ["どころの騒ぎではない", "どころの騒ぎじゃない", "どころのさわぎではない"],
  guards: [],
  ex: [
    ["財布をなくしたことに気づいた瞬間、ピクニックどころの騒ぎじゃなくなった。", "The instant I realized my wallet was gone, a picnic was the last thing on anyone's mind!", "どころの騒ぎじゃなくなった"],
    ["雪で電車が全線止まり、遅刻どころの騒ぎではなかった。", "With snow halting every train line, being merely late was the least of the chaos.", "どころの騒ぎではなかった"],
  ],
});

g({
  id: "g_kiri_ga_nai",
  pattern: "〜きりがない",
  reading: "きりがない",
  meaning: "there's no end to it!; endless once you start",
  intuition:
    "きり means 'a clean stopping point,' so きりがない sighs warmly at anything bottomless: 'If you start worrying about every 'what if,' there's no end to it!' (心配し始めたらきりがないよ) or 'If I start listing what I love about Kyoto, we'll be here all night!'",
  structure: "Verb (dict / たら / ば) + きりがない / 際限がない",
  c: "aspect_regret",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_kiri", "g_kiranai", "g_soba_kara"],
  patterns: ["きりがない", "きりがありません", "切りがない", "きりがなく"],
  guards: [],
  ex: [
    ["上を見始めたらきりがないよ。今の自分の成長をちゃんと喜ぼう。", "If you start comparing upward, there's no end to it. Let's celebrate our own growth right now.", "きりがない"],
    ["思い出話をしだしたらきりがないから、続きはまた今度にしよう。", "If we start reminiscing we'll never stop, so let's save the rest for next time.", "きりがない"],
  ],
});

g({
  id: "g_shimatsu_da",
  pattern: "〜始末だ",
  reading: "しまつだ",
  meaning: "ended up in the deplorable mess of ~",
  intuition:
    "A rueful shake of the head at how badly things spiraled downhill! 'He kept putting off his bills until he ended up unable to pay rent' (家賃すら払えない始末だ). Always closes a sorry downward chain—the punchy finale sibling of あげく.",
  structure: "Verb (dict / た) + 始末だ / この始末だ",
  c: "aspect_regret",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ageku", "g_sue_ni", "g_bakari_ni"],
  patterns: ["始末だ", "始末です", "始末だった", "この始末"],
  guards: ["後始末"],
  ex: [
    ["準備を後回しにしたあげく、当日になって資料を忘れる始末だ。", "After putting off prep nonstop, it ended up with forgetting the handouts on the very day.", "始末だ"],
    ["スマホに夢中になるあまり、降りる駅を三つも乗り過ごす始末だった。", "So glued to my phone, I ended up riding three stops past my station.", "始末だった"],
  ],
});

g({
  id: "g_to_bakari_ni",
  pattern: "〜とばかりに",
  reading: "とばかりに",
  meaning: "as if practically shouting/saying '[...]' (through action/expression)",
  intuition:
    "Pure visual storytelling! No words were spoken aloud, yet someone's eyes, posture, or gesture *screamed* the message: 'He slammed the table as if to say, \"I've had enough!\"' (もう我慢できないとばかりに) or 'The dog wagged its tail as if saying, \"Take me too!\"'",
  structure: "Quote / Clause + とばかりに",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "literary",
  near: ["g_n_bakari_ni", "g_marude_you_da", "g_to_iu"],
  patterns: ["とばかりに", "と言わんばかりに"],
  guards: [],
  ex: [
    ["待っていましたとばかりに、子どもたちが一斉に玄関へ駆け寄った。", "As if shouting 'We've been waiting!', the kids all dashed to the doorway at once.", "とばかりに"],
    ["彼は『もう大丈夫だ』と言わんばかりに、力強く親指を立てた。", "As if saying 'Everything's fine now,' he raised a sturdy thumbs-up.", "と言わんばかりに"],
  ],
});

g({
  id: "g_dani",
  pattern: "〜だに",
  reading: "だに",
  meaning: "even just [imagining / thinking of] it sends shivers!",
  intuition:
    "Classical ancestor of さえ, surviving in unforgettable vivid pairings: 想像だにしない ('didn't even dream of imagining it!'), 思い出すだに恐ろしい ('terrifying even just to recall!'), 夢にだに見なかった ('never even saw it in a dream!'). Compact, intense, and cinematic.",
  structure: "Verb (dict) / Noun + だに",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 5,
  reg: "literary",
  near: ["g_sura", "g_de_sae", "g_sae_mo"],
  patterns: ["想像だに", "思い出すだに", "考えるだに", "夢にだに", "微動だに"],
  guards: [],
  ex: [
    ["あんな奇跡が本当に起きるなど、当時は想像だにしなかった。", "Back then, I never even imagined a miracle like that could truly happen.", "想像だにしなかった"],
    ["強風が吹きつけても、古い大木は微動だにしなかった。", "Even as fierce gales struck, the ancient great tree didn't budge a millimeter.", "微動だにしなかった"],
  ],
});

g({
  id: "g_tomo_arou",
  pattern: "〜ともあろう",
  reading: "ともあろう",
  meaning: "someone of the stature of [A] shouldn't ~!",
  intuition:
    "Shocked disappointment (or playful teasing!) aimed at someone prestigious acting far below their reputation: 'A seasoned chef like *you* burned the toast?!' (プロの料理人ともあろう人が). Carries dramatic flair and expectation.",
  structure: "Prestigious Person/Role Noun + ともあろう + 人・者・方 + が",
  c: "contrast",
  jlpt: "N1",
  diff: 5,
  reg: "formal",
  near: ["g_taru_mono", "g_kuse_ni", "g_nara_mada_shimo"],
  patterns: ["ともあろう", "ともあろう人", "ともあろう者"],
  guards: [],
  ex: [
    ["冷静沈着な先輩ともあろう人が、まさか道を間違えるなんて。", "For someone as coolheaded as our senior to take a wrong turn—unbelievable!", "ともあろう"],
    ["国の代表ともあろう者が、軽率な発言をしてはならない。", "Someone representing the country must not make careless remarks.", "ともあろう"],
  ],
});

g({
  id: "g_koto_wa_koto_da_n1",
  pattern: "〜ことだし",
  reading: "ことだし",
  meaning: "seeing as A is the case anyway, why not B!",
  intuition:
    "Warm, unhurried, friendly reasoning! 'Seeing as the rain has stopped anyway, let's walk home slowly' (雨も上がったことだし) or 'Since everyone's here, let's take a group photo!' Lighter and cozier than blunt から.",
  structure: "Plain Verb・い-adj / な-adjな / Nounの + ことだし",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_shi", "g_n_da_kara", "g_sekkaku"],
  patterns: ["ことだし", "事だし"],
  guards: [],
  ex: [
    ["せっかく雨も上がったことだし、少し遠回りして帰ろうか。", "Seeing as the rain's cleared up and all, shall we take a little detour home?", "ことだし"],
    ["明日は休みだし、仕事も一段落したことだし、今夜はゆっくり映画を観よう。", "Tomorrow's off and work hit a stopping point, so let's unwind with a movie tonight.", "ことだし"],
  ],
});

g({
  id: "g_te_wa_kuru",
  pattern: "〜ては (Repetitive Habit)",
  reading: "ては",
  meaning: "repeatedly doing A and then B over and over",
  intuition:
    "Watch a gentle (or weary) recurring cycle play out! 'Every time she wrote a line, she'd erase it and start again' (書いては消し、書いては消し), or 'Every time the bell rang, he'd glance toward the door.' Clean, rhythmic storytelling.",
  structure: "Verb-て + は + Verb B",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_tabi_ni", "g_tari_tari", "g_te_form"],
  patterns: ["書いては", "見ては", "食べては", "考えては", "思い出しでは", "振り返っては", "立ち止まっては"],
  guards: ["てはいけない", "てはいられない", "てはだめ", "てはダメ"],
  ex: [
    ["彼は何度も手紙を書いては破り、ようやく本音を綴ることができた。", "Over and over he wrote the letter and tore it up before finally putting his true heart into words.", "書いては"],
    ["祖母は古いアルバムを開いては、昔の話を嬉しそうに聞かせてくれた。", "Again and again Grandma would open the old album and happily tell stories of long ago.", "開いては"],
  ],
});

g({
  id: "g_dake_no",
  pattern: "〜だけの (Enough / Worthy Of)",
  reading: "だけの",
  meaning: "sufficient to ~; worthy of ~",
  intuition:
    "When だけ connects to a noun with の, it measures exact capacity or worthiness: 'enough savings to travel for a year' (一年旅ができるだけの貯金) or 'talent worthy of winning the grand prize' (賞を取るだけの実力). Crisp, natural, and endlessly useful.",
  structure: "Plain Verb / Noun + だけの + Noun",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_dake", "g_dake_no_koto_wa_aru", "g_hodo"],
  patterns: ["だけの実力", "だけの価値", "だけの力", "だけの余裕", "だけの時間", "だけの理由"],
  guards: [],
  ex: [
    ["遠くまで足を運ぶだけの価値が、あの美術館には確かにあった。", "That museum truly held value worthy of traveling all that way.", "だけの価値"],
    ["今の俺には、まだ君を守り抜くだけの力が足りないのかもしれない。", "Right now, maybe I still lack enough strength to protect you to the end.", "だけの力"],
  ],
});

g({
  id: "g_koto_ni_wa_naranai",
  pattern: "〜といっても",
  reading: "といっても",
  meaning: "though I say A, (let me keep it modest/realistic!)",
  intuition:
    "Prevents the listener from picturing something way grander than reality! 'I said I cooked dinner—*though* it was just simple miso soup and rice!' (料理したといっても、簡単なものだけど). Warm, candid Japanese modesty at its most natural.",
  structure: "Plain Clause / Noun + といっても / と言っても",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_to_wa_ie", "g_monono", "g_wake_ja_nai"],
  patterns: ["といっても", "と言っても", "っていっても"],
  guards: ["と言っても過言"],
  ex: [
    ["ピアノが弾けるといっても、簡単な曲を少し弾ける程度だよ。", "Even though I say I can play piano, it's really just simple tunes a little bit.", "といっても"],
    ["旅行といっても、隣の県の温泉に一泊しただけなんだ。", "I call it a trip, though it was really just one night at a hot spring next prefecture over.", "といっても"],
  ],
});

g({
  id: "g_ni_chigai_wa_nai_sore",
  pattern: "〜ばかりで",
  reading: "ばかりで",
  meaning: "doing nothing but A (without any B happening)",
  intuition:
    "Spotlight a lopsided stall or one-sided habit! 'He only talks big and never lifts a finger' (口ばかりで動かない), or 'The snow only kept piling up with no sign of clearing.' Softly critical or ruefully observant.",
  structure: "Verb (dict / ている) / Noun + ばかりで",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_bakari", "g_te_bakari", "g_ippou_da"],
  patterns: ["ばかりで", "ばっかりで"],
  guards: ["ばかりでなく", "ばかりではなく"],
  ex: [
    ["口で文句を言うばかりで、自分で変えようとしないのはもったいない。", "Doing nothing but complaining without trying to change things yourself is a waste.", "ばかりで"],
    ["外は風が唸るばかりで、まだ雨は一滴も落ちてこない。", "Outside the wind does nothing but howl, and not a single raindrop has fallen yet.", "ばかりで"],
  ],
});

g({
  id: "g_toshitara_mosukoshi",
  pattern: "〜としたって / 〜にしたところで",
  reading: "にしたところで",
  meaning: "even taking [person/situation] into account...",
  intuition:
    "Step kindly (or sharply) into another perspective! 'Even from the teacher's side of things, managing forty students isn't easy' (先生にしたところで大変だよ). A poised, empathetic cousin of 〜にしても and 〜にしたって.",
  structure: "Noun / Plain Clause + にしたところで / としたところで",
  c: "contrast",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_ni_shite_mo", "g_ni_shitatte", "g_toshitemo_dokoro"],
  patterns: ["にしたところで", "としたところで"],
  guards: [],
  ex: [
    ["彼にしたところで、好き好んであんな厳しい役を引き受けたわけではない。", "Even on his end, it's not as if he eagerly jumped at taking on such a harsh role.", "にしたところで"],
    ["今から新しい案を出したところで、間に合うかどうか微妙だ。", "Even putting forward a new idea now, whether it'll make it in time is touch-and-go.", "出したところで"],
  ],
});

g({
  id: "g_tsumori_nai",
  pattern: "〜気はない / 〜気がある",
  reading: "きはない / きがある",
  meaning: "have no intention of ~ / actually feel inclined to ~",
  intuition:
    "気 is your inner spark of mood and willingness! Saying やる気がある ('totally fired up to do it') vs. 逃げる気はない ('I have zero intention of running away') feels far warmer and more gut-level than textbook つもり.",
  structure: "Verb (Dictionary Form) + 気がある / 気はない / 気になる",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_tsumori", "g_you_na_ki_ga_suru", "g_you_to_shinai"],
  patterns: ["気はない", "気がない", "気がある", "気になる", "気になった", "やる気"],
  guards: ["元気", "天気", "病気", "電気", "空気", "人気", "雰囲気", "勇気", "本気"],
  ex: [
    ["君と争う気なんて最初からまったくないんだよ。", "I had zero intention of fighting with you from the very start.", "争う気"],
    ["話を聞いていたら、俺も少し挑戦してみる気になってきた。", "Listening to your story, I'm starting to feel inclined to try taking it on too.", "気になってきた"],
  ],
});

g({
  id: "g_koto_ga_dekiru_n3_tame",
  pattern: "〜おかげさまで",
  reading: "おかげさまで",
  meaning: "thanks to everyone's kindness / fortunately doing well",
  intuition:
    "One of Japan's loveliest cultural reflexes! When someone asks 'How have you been?' or 'How's your family?', answering おかげさまで元気です ('Thanks to everyone's goodwill, I'm doing well!') gently shares credit for your good fortune with the people around you.",
  structure: "おかげさまで + Positive Outcome",
  c: "spoken",
  jlpt: "N4",
  diff: 1,
  reg: "formal",
  near: ["g_okagede", "g_te_itadaku", "g_wo_komete"],
  patterns: ["おかげさまで", "お陰様で", "おかげ様で"],
  guards: [],
  ex: [
    ["おかげさまで、先日の発表は無事に大成功で終わりました。", "Thanks to everyone's support, the other day's presentation ended in a huge success.", "おかげさまで"],
    ["お加減はいかがですか。— ええ、お陰様でもうすっかり元気になりました。", "How are you feeling? — Yes, thankfully I'm completely back to full health now.", "お陰様で"],
  ],
});

g({
  id: "g_to_shitara_moshikashite",
  pattern: "もしかして / もしかすると",
  reading: "もしかして / もしかすると",
  meaning: "could it possibly be that ~?; just maybe...",
  intuition:
    "The classic anime detective gasp or shy realization! Opening a sentence with もしかして ('Wait... could it be?!') primes the listener for a surprising guess—almost always pairing warmly with かもしれない, んじゃない？, or の？ at the end.",
  structure: "もしかして / もしかすると / もしかしたら + Clause (+ かもしれない)",
  c: "spoken",
  jlpt: "N4",
  diff: 2,
  reg: "spoken",
  near: ["g_kamoshirenai", "g_n_ja_nai", "g_you_na_ki_ga_suru"],
  patterns: ["もしかして", "もしかすると", "もしかしたら"],
  guards: [],
  ex: [
    ["ねえ、もしかして昨日駅ですれ違ったのって君だった？", "Hey, could it possibly be that you were the one I passed at the station yesterday?", "もしかして"],
    ["もしかすると、この地図は逆さまに持っているのかもしれないね。", "Just maybe, we might be holding this map upside down.", "もしかすると"],
  ],
});

g({
  id: "g_douyara",
  pattern: "どうやら〜らしい / 〜ようだ",
  reading: "どうやら",
  meaning: "it appears / seemingly (piecing clues together)",
  intuition:
    "Step back, survey the evidence with a thoughtful hum, and open with どうやら: 'Judging from all the signs, it *looks like* we took a wrong turn!' Pairs hand-in-glove with らしい, ようだ, or みたいだ at the tail of the sentence.",
  structure: "どうやら + Clause + ようだ / みたいだ / らしい",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_you_da", "g_mitai_da", "g_rashii"],
  patterns: ["どうやら"],
  guards: [],
  ex: [
    ["外がやけに静かだね。どうやら雪が降り始めたみたいだよ。", "It's awfully quiet outside. Seemingly it's started snowing.", "どうやら"],
    ["どうやら私たちの推理は、核心に近づいているようだな。", "It appears our deduction is closing right in on the truth.", "どうやら"],
  ],
});

g({
  id: "g_tatoe_temo",
  pattern: "たとえ〜ても",
  reading: "たとえ〜ても",
  meaning: "even if [the wildest hypothetical] happens...",
  intuition:
    "Open with たとえ and you instantly raise the stakes of 〜ても into an unshakable vow! 'Even if the whole world turns against you, I'll stay by your side' (たとえ世界中が敵になっても). Pure heartfelt drama and loyalty.",
  structure: "たとえ + Clause + ても / でも / としても",
  c: "conditionals",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_te_mo", "g_to_shite_mo", "g_te_demo"],
  patterns: ["たとえ", "例え"],
  guards: ["例えば", "たとえば", "例え話"],
  ex: [
    ["たとえ何年離れていても、君との約束は絶対に忘れない。", "Even if we are apart for years, I will never forget my promise to you.", "たとえ"],
    ["たとえ小さな一歩であっても、立ち止まるよりずっと前へ進んでいる。", "Even if it's only a tiny step, it's moving far further ahead than standing still.", "たとえ"],
  ],
});

g({
  id: "g_moshi_tara",
  pattern: "もし〜たら / もしも〜なら",
  reading: "もし〜たら / もしも",
  meaning: "if by chance ~; imagine if ~",
  intuition:
    "Slip もし (or the softer, dreamier もしも) at the start of a conditional to signal right away that you're entering 'what-if' territory—so the listener doesn't mistake your sentence for a factual report before reaching たら, ば, or なら at the end!",
  structure: "もし(も) + Clause + たら / ば / なら",
  c: "conditionals",
  jlpt: "N5",
  diff: 1,
  reg: "neutral",
  near: ["g_tara_cond", "g_ba_cond", "g_to_shitara"],
  patterns: ["もしも", "もし、", "もし明日", "もし時間", "もし俺", "もし私", "もし君"],
  guards: ["もしもし", "もしかして", "もしかすると", "もしかしたら"],
  ex: [
    ["もしも時間に余裕ができたら、ぜひうちの町にも遊びに来てね。", "If by chance you find some spare time, definitely come visit my town too.", "もしも"],
    ["もし困ったことがあったら、遠慮なくいつでも声をかけてよ。", "If anything troubles you, speak up anytime without holding back.", "もし"],
  ],
});

g({
  id: "g_douse",
  pattern: "どうせ〜",
  reading: "どうせ",
  meaning: "anyway; might as well ~; it's bound to be ~ anyway",
  intuition:
    "Two wonderfully human attitudes live inside どうせ! With a sigh, it's resigned shrugging ('Even if I try, I'll fail anyway' — どうせ無理だよ). With a grin, it flips into breezy boldness ('If we're going anyway, let's enjoy it to the fullest!' — どうせ行くなら楽しもう!).",
  structure: "どうせ + Clause (often 〜なら / 〜たところで / 〜だろう)",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_toshitemo_dokoro", "g_nara_cond", "g_yahari_yappari"],
  patterns: ["どうせ"],
  guards: [],
  ex: [
    ["どうせやるなら、中途半端じゃなくて思いきり楽しもうよ！", "If we're going to do it anyway, let's not go halfway—let's enjoy it to the fullest!", "どうせ"],
    ["どうせ雨が降るだろうと思って、折りたたみ傘を入れておいたんだ。", "Figuring it'd probably rain anyway, I tucked a folding umbrella in my bag.", "どうせ"],
  ],
});

g({
  id: "g_masaka",
  pattern: "まさか〜（ない / とは）",
  reading: "まさか",
  meaning: "no way!; surely not ~!; never dreamed that ~!",
  intuition:
    "The pure shock-and-disbelief spark of Japanese! Pair まさか with a negative ('Surely he didn't forget!' — まさか忘れたわけじゃないよね) or with とは / なんて ('To think *that* would actually happen!' — まさかここで会えるなんて!).",
  structure: "まさか + Clause + ない / だろう / なんて / とは",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_nanka", "g_hazu_ga_nai", "g_wake_nai"],
  patterns: ["まさか"],
  guards: [],
  ex: [
    ["まさか十年ぶりにこんな小さな駅で再会するなんて、夢みたいだ。", "Never in a million years did I expect to reunite at a tiny station like this after ten years!", "まさか"],
    ["まさか一人で全部片付けたわけじゃないよね？", "No way—you didn't clean all of this up by yourself, did you?", "まさか"],
  ],
});

g({
  id: "g_sore_demo",
  pattern: "それでも〜",
  reading: "それでも",
  meaning: "even so; and yet, still ~",
  intuition:
    "One of the most quietly heroic hinges in Japanese! After laying out every obstacle, heartbreak, or reason to quit, starting the next breath with それでも ('Even so...') lifts your chin and chooses to keep walking forward anyway.",
  structure: "Sentence A。それでも + Sentence B",
  c: "contrast",
  jlpt: "N4",
  diff: 1,
  reg: "neutral",
  near: ["g_te_mo", "g_noni", "g_sore_nano_ni"],
  patterns: ["それでも"],
  guards: [],
  ex: [
    ["道は険しく、先は見えない。それでも、私は前に進むことを選んだ。", "The road is steep and the way ahead unseen. Even so, I chose to press forward.", "それでも"],
    ["何度もすれ違ったけれど、それでも二人の絆は切れなかった。", "They missed each other again and again, and yet their bond never snapped.", "それでも"],
  ],
});

g({
  id: "g_sore_nano_ni",
  pattern: "それなのに",
  reading: "それなのに",
  meaning: "and yet despite all that... (emotional frustration)",
  intuition:
    "Turns sentence-mid 〜のに into a bold sentence-opening exclamation! After explaining all the kindness, effort, or trust you poured in, それなのに ('And yet despite all that...!') lets the hurt or disbelief ring loud and clear.",
  structure: "Sentence A。それなのに + Sentence B",
  c: "contrast",
  jlpt: "N4",
  diff: 2,
  reg: "neutral",
  near: ["g_noni", "g_sore_demo", "g_kuse_ni"],
  patterns: ["それなのに", "それなのにも"],
  guards: [],
  ex: [
    ["あれほど丁寧に準備した。それなのに、肝心な場面で機械が止まってしまった。", "We prepared so meticulously. And yet, right at the crucial moment, the machine froze.", "それなのに"],
    ["ずっと信じて待っていた。それなのに、連絡一つくれないなんて。", "I waited faithfully believing in you. And yet not even a single message...", "それなのに"],
  ],
});

g({
  id: "g_tokoro_ga",
  pattern: "ところが",
  reading: "ところが",
  meaning: "however; unexpectedly (plot-twist pivot!)",
  intuition:
    "Unlike everyday しかし or でも, ところが specifically announces a *surprising factual plot twist*—something you genuinely didn't see coming! 'We thought the trail would be empty; *however*, when we reached the ridge, dozens of hikers were cheering at the sunrise!'",
  structure: "Sentence A。ところが + Unexpected Twist B",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_sore_demo", "g_ga_kedo", "g_ni_hanshite"],
  patterns: ["ところが"],
  guards: [],
  ex: [
    ["絶対に勝てない相手だと思っていた。ところが、蓋を開けてみれば大接戦だった。", "We thought they were unbeatable. Yet surprisingly, once it began, it was neck-and-neck!", "ところが"],
    ["今日は一日雨の予報だった。ところが昼過ぎにはすっかり青空が広がった。", "Rain was forecast all day today. Unexpectedly, bright blue skies opened up by early afternoon.", "ところが"],
  ],
});

g({
  id: "g_shitagatte",
  pattern: "したがって / それゆえ",
  reading: "したがって / それゆえ",
  meaning: "therefore; consequently (crisp logical conclusion)",
  intuition:
    "The composed, essay-ready twins of だから! Lay out a clear premise or chain of facts, pause cleanly, and open your logical conclusion with したがって ('consequently') or the slightly more literary それゆえ ('therefore'). Zero slang, 100% lucid reasoning.",
  structure: "Premise A。したがって / それゆえ + Conclusion B",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_yueni", "g_kara_reason", "g_ni_shitagatte"],
  patterns: ["したがって", "従って", "それゆえ", "それ故"],
  guards: ["に従って"],
  ex: [
    ["午後は強風が予想されている。したがって、屋外の展示は屋内へ移すことになった。", "Strong winds are expected this afternoon. Consequently, the outdoor display will move indoors.", "したがって"],
    ["すべての証拠が一点を示している。それゆえ、彼の無実は明らかだ。", "Every piece of evidence points to one spot. Therefore, his innocence is undeniable.", "それゆえ"],
  ],
});

g({
  id: "g_tsumari",
  pattern: "つまり / 要するに",
  reading: "つまり / ようするに",
  meaning: "in other words; to put it simply; basically",
  intuition:
    "Cut through a winding explanation and hand the listener the crystal-clear bottom line! つまり ('in other words / so that means...') gently translates what was just said into plain English; 要するに ('to sum it up simply...') boils a whole messy debate down to one sharp sentence.",
  structure: "Explanation。つまり / 要するに + Core Summary",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_to_iu_koto", "g_tte_koto", "g_to_iu_wake_da"],
  patterns: ["つまり", "要するに"],
  guards: [],
  ex: [
    ["鍵が内側から掛かっていた。つまり、犯人はまだ中にいるということだ。", "The door was locked from inside. In other words, the culprit is still in there.", "つまり"],
    ["いろいろ理由を並べたけど、要するに君も一緒に行きたいんだろ？", "You listed all sorts of reasons, yet basically you want to come along too, right?", "要するに"],
  ],
});

g({
  id: "g_tatoeba",
  pattern: "たとえば〜",
  reading: "たとえば",
  meaning: "for example ~; say, ~",
  intuition:
    "The friendliest bridge from abstract idea to concrete picture! Open with たとえば and drop in a relatable example so your listener instantly nods 'Oh, *that* kind of thing!' Works effortlessly in casual chat, storytelling, and essays alike.",
  structure: "たとえば / 例えば + Example Clause",
  c: "foundations",
  jlpt: "N4",
  diff: 1,
  reg: "neutral",
  near: ["g_ya_nado", "g_to_ka", "g_tsumari"],
  patterns: ["たとえば", "例えば"],
  guards: [],
  ex: [
    ["小さな習慣でも毎日続ければ大きく変わる。例えば、寝る前の十分間の読書とかね。", "Even small habits change a lot if kept daily—for example, ten minutes of reading before bed.", "例えば"],
    ["もし自由な一日があったら、たとえば海辺のカフェでぼんやり過ごしたい。", "If I had a free day, for instance I'd love to laze away the afternoon at a seaside café.", "たとえば"],
  ],
});

g({
  id: "g_kaette",
  pattern: "かえって〜",
  reading: "かえって",
  meaning: "on the contrary; actually ended up [the opposite!]",
  intuition:
    "Irony in one crisp adverb! When your good intention backfires—trying to take a shortcut and *actually* arriving later (近道したつもりが、かえって遠回りになった), or worrying so hard about sleeping that it keeps you wide awake—かえって captures that wry reverse twist.",
  structure: "Clause A + かえって + Opposite Result B",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_mushiro", "g_ni_hanshite", "g_tokoro_ga"],
  patterns: ["かえって", "却って"],
  guards: [],
  ex: [
    ["急いで近道を選んだら、道に迷ってかえって時間がかかってしまった。", "Picking a shortcut in a rush, I got lost and actually ended up taking longer.", "かえって"],
    ["無理に励ますより、黙ってそばにいてくれた方がかえって救われることもある。", "Sometimes quietly sitting beside someone actually heals more than forcing cheer.", "かえって"],
  ],
});

g({
  id: "g_semete",
  pattern: "せめて〜（だけでも / たい）",
  reading: "せめて",
  meaning: "at the very least ~ (heartfelt minimum wish)",
  intuition:
    "Tender, vulnerable hope when you can't ask for everything—just one small precious minimum: 'Even if we can't stay together, *at least* let me see you off at the station' (せめて駅まで見送らせて) or 'At the very least, I want to say thank you properly.'",
  structure: "せめて + Minimum Wish (+ だけでも / くらい / たい)",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_dake_wa", "g_kurai_gurai", "g_ba_ii_noni"],
  patterns: ["せめて"],
  guards: [],
  ex: [
    ["忙しくて会えなくても、せめて声だけでも聞かせてほしいな。", "Even if we're too busy to meet, at the very least let me hear your voice.", "せめて"],
    ["全部は無理でも、せめて今日中に最初の章だけは読み終えたい。", "Even if the whole book is too much, I want to at least finish the first chapter tonight.", "せめて"],
  ],
});

g({
  id: "g_sukunakutomo",
  pattern: "少なくとも",
  reading: "すくなくとも",
  meaning: "at least [quantitatively / objectively]",
  intuition:
    "Where せめて carries emotional longing, 少なくとも sets a calm, factual floor: 'At least thirty people showed up' (少なくとも三十人は来た) or 'At least *I* believe you!' Crisp, grounded, and reliable.",
  structure: "少なくとも + Factual Minimum",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_semete", "g_dake_wa", "g_kagiri_dewa"],
  patterns: ["少なくとも"],
  guards: [],
  ex: [
    ["どんな結果になっても、少なくとも私は君の努力をずっと見ていたよ。", "Whatever the outcome, at least I was watching your hard work the whole time.", "少なくとも"],
    ["駅まで歩くなら、少なくとも二十分は余裕を見ておいたほうがいい。", "If we're walking to the station, we should leave at least twenty minutes to spare.", "少なくとも"],
  ],
});

g({
  id: "g_zehi",
  pattern: "ぜひ〜（たい / てください）",
  reading: "ぜひ",
  meaning: "by all means!; definitely!; I'd truly love to ~",
  intuition:
    "Warm enthusiasm you can practically hear smiling! Pair ぜひ with 〜たい ('I would *so* love to visit Hokkaido someday!'), 〜てください ('Please, *by all means*, try a bite!'), or 〜ましょう! Never pair it with negative commands—save it strictly for eager wishes and invitations.",
  structure: "ぜひ / 是非 + Wish / Invitation (〜たい・〜てください)",
  c: "spoken",
  jlpt: "N4",
  diff: 1,
  reg: "neutral",
  near: ["g_tai", "g_te_kudasai", "g_masen_ka"],
  patterns: ["ぜひ", "是非"],
  guards: [],
  ex: [
    ["今度こちらに来ることがあったら、ぜひうちの店にも寄ってくださいね。", "If you ever come out this way, please by all means drop by our shop too!", "ぜひ"],
    ["いつか桜が満開の季節に、ぜひもう一度京都を歩いてみたい。", "Someday when the cherry blossoms are in full bloom, I'd truly love to walk Kyoto once more.", "ぜひ"],
  ],
});

g({
  id: "g_kesshite_nai",
  pattern: "決して〜ない",
  reading: "けっして〜ない",
  meaning: "never ~; by no means ~ (solemn promise or conviction)",
  intuition:
    "Always locks arms with a negative ending to plant a rock-solid vow or truth: 'I will *never* forget what you did for me' (決して忘れない) or 'That mountain is by no means an easy climb.' Far deeper and more resolute than casual 全然〜ない.",
  structure: "決して + Negative Clause",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_toshite_nai", "g_mai", "g_dake_wa"],
  patterns: ["決して", "けっして"],
  guards: [],
  ex: [
    ["今日ここで交わした約束は、一生決して忘れないよ。", "The promise we made here today—I will never forget it for the rest of my life.", "決して"],
    ["道のりは決して平坦ではなかったが、仲間のおかげで乗り越えられた。", "The path was by no means smooth, yet thanks to my friends we made it through.", "決して"],
  ],
});

g({
  id: "g_metta_ni_nai",
  pattern: "めったに〜ない",
  reading: "めったに〜ない",
  meaning: "rarely ~; hardly ever ~",
  intuition:
    "Always pairs with a negative verb to describe something wonderfully scarce or unusual: 'It *hardly ever* snows in this southern town' (めったに雪が降らない) or 'He rarely gets angry.' Gently sets up a rare treat or surprise!",
  structure: "めったに / 滅多に + Negative Clause",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_kesshite_nai", "g_koto_ga_aru", "g_shika_nai"],
  patterns: ["めったに", "滅多に"],
  guards: [],
  ex: [
    ["この辺りではめったに雪が積もらないから、子どもたちは大はしゃぎだ。", "Snow hardly ever piles up around here, so the kids are over the moon.", "めったに"],
    ["普段は滅多に褒めない師匠が、今日だけは小さく頷いてくれた。", "Our master, who rarely ever gives praise, gave me a small nod just today.", "滅多に"],
  ],
});

g({
  id: "g_kanarazu_shimo_nai",
  pattern: "必ずしも〜ない",
  reading: "かならずしも〜ない",
  meaning: "not necessarily ~; not always ~",
  intuition:
    "The thoughtful, balanced partner of 〜とは限らない and 〜わけではない! Adding しも softens absolute 必ず ('always') into nuanced wisdom: 'Big doesn't *necessarily* mean better' (大きいからといって、必ずしも良いとは限らない).",
  structure: "必ずしも + Negative (〜とは限らない / 〜わけではない)",
  c: "contrast",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_to_wa_kagiranai", "g_wake_ja_nai", "g_to_iu_wake_dewa_nai"],
  patterns: ["必ずしも", "かならずしも"],
  guards: [],
  ex: [
    ["一番早い道が、必ずしも一番楽しい道とは限らないよ。", "The fastest road isn't necessarily the most enjoyable one.", "必ずしも"],
    ["言葉数が多いからといって、必ずしも本音を語っているわけではない。", "Just because someone speaks many words doesn't always mean they're speaking their true heart.", "必ずしも"],
  ],
});

g({
  id: "g_marude_nai",
  pattern: "まるで〜ない / さっぱり〜ない",
  reading: "まるで〜ない / さっぱり〜ない",
  meaning: "not at all ~; utterly clueless/absent",
  intuition:
    "Besides vivid similes (まるで〜ようだ), まるで before a negative means 'not in the slightest!'—just like its breezy, expressive twin さっぱり ('I haven't the foggiest clue!' — さっぱりわからない). Pure spoken punch!",
  structure: "まるで / さっぱり + Negative Clause",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_marude_you_da", "g_kesshite_nai", "g_metta_ni_nai"],
  patterns: ["さっぱり", "まるでわか", "まるで知ら", "まるで覚え", "まるででき", "まるでダメ"],
  guards: ["さっぱりした", "さっぱりして"],
  ex: [
    ["暗号の意味がさっぱりわからなくて、みんなで頭を抱えている。", "None of us have the foggiest clue what the code means, so we're all scratching our heads.", "さっぱり"],
    ["昨日あんなに練習したのに、本番ではまるで別人のように緊張した。", "Even though I practiced so much yesterday, onstage I got completely different-person nervous.", "まるで"],
  ],
});

g({
  id: "g_naosara",
  pattern: "なおさら〜",
  reading: "なおさら",
  meaning: "all the more so!; even more ~!",
  intuition:
    "When something is already true—and one extra twist turns the dial up even higher—なおさら captures that crisp surge: 'I already loved autumn, and after seeing Kyoto's maples, I love it *all the more*!' Pairs naturally with なら or ば.",
  structure: "Condition + なおさら / 尚更 + Clause",
  c: "causation",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_dake_ni", "g_kara_koso", "g_mushiro"],
  patterns: ["なおさら", "尚更"],
  guards: [],
  ex: [
    ["一人で歩いても美しい道だが、君と一緒ならなおさら素敵だね。", "It's a lovely road even walking solo, and with you it's all the more wonderful.", "なおさら"],
    ["風邪気味の時はなおさら、体を冷やさないように気をつけてね。", "Especially when you're coming down with a cold, be all the more careful not to catch a chill.", "なおさら"],
  ],
});

g({
  id: "g_isso",
  pattern: "いっそ〜",
  reading: "いっそ",
  meaning: "rather / might as well just [go all the way and] ~!",
  intuition:
    "When half-measures aren't working and a bold, slightly reckless thought flashes across your mind, いっそ leans right into it: 'Rather than fretting like this, I might as well just tell her everything!' (いっそ全部話してしまおうか). Pure heartfelt impulse.",
  structure: "いっそ + Bold Choice / Wish (〜たほうがいい / 〜ようか)",
  c: "spoken",
  jlpt: "N2",
  diff: 3,
  reg: "spoken",
  near: ["g_mushiro", "g_gurai_nara", "g_te_shimaeba_yokatta_noni"],
  patterns: ["いっそ", "一層"],
  guards: ["一層"],
  ex: [
    ["こんなに迷うくらいなら、いっそ正直に全部打ち明けてしまおう。", "If I'm going to agonize this much, I might as well just come completely clean.", "いっそ"],
    ["今日はもう仕事が進まないし、いっそ早めに切り上げて映画でも観ようか。", "Work isn't moving today anyway—might as well wrap up early and catch a movie!", "いっそ"],
  ],
});

g({
  id: "g_tonikaku",
  pattern: "とにかく / とりあえず",
  reading: "とにかく / とりあえず",
  meaning: "anyway / in any case (とにかく) vs. for now / first off (とりあえず)",
  intuition:
    "Two everyday conversational lifelines that sound similar yet play distinct roles! とにかく cuts through side chatter straight to the core point ('Anyway, I'm just glad you're safe!'). とりあえず picks a smart *first* temporary step ('For now, let's order two coffees and decide later!').",
  structure: "とにかく / とりあえず + Action / Core Point",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_wa_tomokaku", "g_wa_sateoki", "g_tsumari"],
  patterns: ["とにかく", "兎に角", "とりあえず", "取り敢えず"],
  guards: [],
  ex: [
    ["細かい話はあとでいいよ。とにかく無事で戻ってきてくれてよかった。", "Details can wait for later. Anyway, I'm just glad you made it back safely.", "とにかく"],
    ["外は寒いし、とりあえず温かいスープでも飲みながら考えよう。", "It's freezing outside—for now, let's think it over while having some warm soup.", "とりあえず"],
  ],
});

g({
  id: "g_mottomo",
  pattern: "もっとも〜",
  reading: "もっとも",
  meaning: "mind you ~; granted, ~ (gentle afterthought caveat)",
  intuition:
    "After making a bold statement, pause and toss in a fair, honest caveat with もっとも: 'That café's cake is heavenly—*mind you*, it sells out by noon every day!' Warmer and more thoughtful than blunt ただし.",
  structure: "Statement A。もっとも + Honest Caveat B",
  c: "contrast",
  jlpt: "N2",
  diff: 3,
  reg: "neutral",
  near: ["g_tadashi", "g_ga_kedo", "g_monono"],
  patterns: ["もっとも、", "尤も、"],
  guards: ["最も", "もっともな"],
  ex: [
    ["この道を行けば十分早く着くよ。もっとも、坂道はかなり急だけどね。", "Taking this route gets you there ten minutes faster. Mind you, the hill is pretty steep.", "もっとも"],
    ["彼なら必ずやり遂げるさ。もっとも、少し時間はかかるかもしれないが。", "He'll definitely pull it off. Granted, it might take him a little time.", "もっとも"],
  ],
});

g({
  id: "g_tadashi",
  pattern: "ただし〜",
  reading: "ただし",
  meaning: "however; provided that ~ (clear exception or condition)",
  intuition:
    "The crisp fine-print hinge! State a general rule or green light, then attach one clear condition or exception with ただし: 'You may take photos freely—*however*, please keep the flash off.' Crystal clear in instructions, rules, and agreements.",
  structure: "Rule A。ただし + Condition / Exception B",
  c: "conditionals",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_mottomo", "g_ni_kagiri", "g_ga_kedo"],
  patterns: ["ただし", "但し"],
  guards: ["正しい", "正し"],
  ex: [
    ["館内の写真撮影は自由です。ただし、フラッシュの使用はご遠慮ください。", "Photography inside the museum is free. However, please refrain from using flash.", "ただし"],
    ["明日の遠足は決行します。但し、警報が出た場合は中止となります。", "Tomorrow's field trip will go ahead. Provided that if a weather warning is issued, it will be canceled.", "但し"],
  ],
});

g({
  id: "g_sunawachi",
  pattern: "すなわち〜",
  reading: "すなわち",
  meaning: "namely ~; that is to say ~ (crisp formal equivalence)",
  intuition:
    "The stately, essay-grade older sibling of つまり! Place すなわち between two statements that mean the exact same truth in sharper words: 'Continuing without giving up—*that is to say*, talent itself!' Crisp, authoritative, and dramatic.",
  structure: "A、すなわち + Exact Restated Equivalent B",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 4,
  reg: "formal",
  near: ["g_tsumari", "g_to_iu_koto", "g_ni_hoka_naranai"],
  patterns: ["すなわち", "即ち"],
  guards: [],
  ex: [
    ["相手を思いやる心、すなわちそれがすべての礼儀の出発点である。", "A heart that cares for others—namely, that is the starting point of all courtesy.", "すなわち"],
    ["ここで退くことは、すなわちこれまでの努力をすべて手放すことを意味する。", "Retreating here means, in other words, letting go of all our effort up to now.", "すなわち"],
  ],
});

g({
  id: "g_nazenara",
  pattern: "なぜなら〜からだ",
  reading: "なぜなら〜からだ",
  meaning: "the reason is that ~; because ~ (clear structured explanation)",
  intuition:
    "State your bold conclusion first, then invite the listener right into your reasoning with なぜなら ('Why? Because...!') and seal the thought cleanly with からだ / からです at the end. Gives spoken arguments and essays instant clarity.",
  structure: "Conclusion。なぜなら + Reason + からだ / からです",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_kara_reason", "g_tsumari", "g_shitagatte"],
  patterns: ["なぜなら", "何故なら", "なぜならば"],
  guards: [],
  ex: [
    ["私は朝の散歩が好きだ。なぜなら、静かな街の空気が頭をすっきりさせてくれるからだ。", "I love morning walks. The reason is that the quiet city air clears my head.", "なぜなら"],
    ["この計画は必ず成功する。なぜなら、全員が本気で信じているからだ。", "This plan will surely succeed—because every single one of us truly believes in it.", "なぜなら"],
  ],
});

g({
  id: "g_soretomo",
  pattern: "それとも〜",
  reading: "それとも",
  meaning: "or ~? (choosing between two questions)",
  intuition:
    "When offering a listener a crisp 'Option A, *or* Option B?' between two clauses or choices, それとも bridges the alternatives cleanly: 'Shall we take the train, *or* would you rather walk?' Never use it in plain statements—save it strictly for questions!",
  structure: "Question A？ それとも + Question B？",
  c: "foundations",
  jlpt: "N4",
  diff: 1,
  reg: "neutral",
  near: ["g_aruiwa", "g_ka_question", "g_ka_dou_ka"],
  patterns: ["それとも"],
  guards: [],
  ex: [
    ["今夜は外で食べようか、それとも家でゆっくり作ろうか。", "Shall we eat out tonight, or cook something relaxed at home?", "それとも"],
    ["本気で言っているのか、それとも俺を試しているのか？", "Are you saying that for real, or are you testing me?", "それとも"],
  ],
});

g({
  id: "g_aruiwa",
  pattern: "あるいは〜",
  reading: "あるいは",
  meaning: "or ~ (composed alternative); or perhaps ~",
  intuition:
    "Unlike question-only それとも, あるいは smoothly links options inside *statements* ('Bring a passport *or* driver's license'), and can even open a thoughtful hypothesis ('Or perhaps he already knew all along...').",
  structure: "A + あるいは + B / あるいは + Hypothesis",
  c: "nuance_formal",
  jlpt: "N3",
  diff: 3,
  reg: "formal",
  near: ["g_soretomo", "g_kamoshirenai", "g_moshikashite"],
  patterns: ["あるいは", "或いは"],
  guards: [],
  ex: [
    ["メール、あるいは電話にてお早めにご連絡ください。", "Please contact us promptly by email or by telephone.", "あるいは"],
    ["あるいは、あの手紙を書いたのは別の誰かだったのかもしれない。", "Or perhaps the one who wrote that letter was someone else altogether.", "あるいは"],
  ],
});

g({
  id: "g_shikamo",
  pattern: "しかも〜",
  reading: "しかも",
  meaning: "moreover ~; and on top of that ~!",
  intuition:
    "Adds an eye-widening extra bonus (or extra blow!) right on top of what you just said: 'This bakery's bread is freshly baked—*and on top of that*, it's half the usual price!' Punchy, conversational, and energetic.",
  structure: "Clause A。しかも + Even More Surprising B",
  c: "causation",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_omake_ni", "g_ue_ni", "g_shi"],
  patterns: ["しかも", "然も"],
  guards: [],
  ex: [
    ["駅近で日当たりも最高、しかも敷金礼金ゼロなんだって！", "Right by the station with amazing sunlight—and on top of that, zero deposit!", "しかも"],
    ["今日は財布を忘れた。しかも外は大雨ときた。", "I forgot my wallet today. And on top of that, it's pouring outside.", "しかも"],
  ],
});

g({
  id: "g_omake_ni",
  pattern: "おまけに〜",
  reading: "おまけに",
  meaning: "and to top it all off ~! (lively spoken bonus or extra hassle)",
  intuition:
    "おまけ literally means a free little extra tossed into your shopping bag! In speech, おまけに tosses one more juicy detail onto the pile—either a cheerful perk ('And to top it off, they gave us free dessert!') or comedic bad luck ('And to top it all off, my shoe strap snapped!').",
  structure: "Clause A。おまけに + Extra Detail B",
  c: "spoken",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_shikamo", "g_ue_ni", "g_shi"],
  patterns: ["おまけに", "お負けに"],
  guards: [],
  ex: [
    ["料理が絶品だったし、おまけに店主が特製プリンまでサービスしてくれた！", "The food was amazing, and to top it all off the owner even treated us to house pudding!", "おまけに"],
    ["終電を逃して、おまけにタクシー乗り場まで長蛇の列だった。", "I missed the last train, and to top it all off the taxi stand had a huge line.", "おまけに"],
  ],
});

g({
  id: "g_sore_ni_shitemo",
  pattern: "それにしても〜",
  reading: "それにしても",
  meaning: "even so / all the same, you have to admit...",
  intuition:
    "Acknowledge what was just said—then step back and voice a lingering amazement or side observation: 'Sure, it's winter, *even so*, today is ridiculously cold!' (それにしても今日は寒いね!). Effortless conversational magic.",
  structure: "Statement。それにしても + Lingering Remark",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_ni_shite_mo", "g_sore_demo", "g_mottomo"],
  patterns: ["それにしても"],
  guards: [],
  ex: [
    ["連休だから混むとは思っていたけど、それにしてもすごい人だね。", "I figured it'd be crowded for the holidays, yet all the same, what a huge crowd!", "それにしても"],
    ["それにしても、あんなに小さかった君がもうこんなに背が伸びたなんてね。", "Still though, to think you—who used to be so tiny—have already grown this tall!", "それにしても"],
  ],
});

g({
  id: "g_sore_dokoro_ka",
  pattern: "それどころか〜",
  reading: "それどころか",
  meaning: "far from it — on the contrary, even more extreme!",
  intuition:
    "Opens a fresh sentence with the exact dramatic flip of 〜どころか! 'Did he apologize? *Far from it*—he walked out grinning!' Punchy, vivid, and full of narrative momentum.",
  structure: "Sentence A。それどころか + Far Stronger Reality B",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_dokoro_ka", "g_tokoro_ga", "g_kaette"],
  patterns: ["それどころか"],
  guards: [],
  ex: [
    ["雨が弱まる気配はない。それどころか、風まで一段と強まってきた。", "There's no sign of the rain easing. Far from it—even the wind has picked up stronger.", "それどころか"],
    ["彼は落ち込んでいるどころか、それどころかもう次の試合を見据えていた。", "Far from feeling down, he was already setting his sights on the next match.", "それどころか"],
  ],
});

g({
  id: "g_meku",
  pattern: "〜めく",
  reading: "めく",
  meaning: "taking on the gentle air/feel of [a season or quality]",
  intuition:
    "A quietly lyrical suffix! 春めく ('beginning to feel unmistakably like spring'), 謎めいた笑顔 ('a mysterious, riddle-like smile'), 皮肉めいた言い方 ('an ironic-sounding remark'). Paints atmosphere with just two soft syllables.",
  structure: "Noun + めく / めいた + Noun",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "literary",
  near: ["g_ge", "g_jimiru", "g_ppoi"],
  patterns: ["春め", "秋め", "謎めい", "皮肉めい", "冗談めい", "めいた", "めいて"],
  guards: ["ひしめく", "きらめく", "ときめく", "ざわめく", "うごめく", "はためく"],
  ex: [
    ["三月の半ばになり、風もずいぶん春めいてきたね。", "Mid-March has arrived, and the breeze has begun to feel wonderfully springlike.", "春めいてきた"],
    ["彼女は謎めいた微笑みを残して、廊下の角へ消えていった。", "Leaving a mysterious smile behind, she vanished around the hallway corner.", "謎めいた"],
  ],
});

g({
  id: "g_buru",
  pattern: "〜ぶる",
  reading: "ぶる",
  meaning: "acting all ~; putting on airs of being ~",
  intuition:
    "Teasingly spots someone pretending to be cooler, wiser, or more grown-up than they really are: 大人ぶる ('acting all grown-up'), いい子ぶる ('acting like a total goody-two-shoes'), 偉ぶる ('putting on bossy airs'). Vivid, playful, and sharply observant.",
  structure: "Noun / Adj stem + ぶる / ぶって",
  c: "spoken",
  jlpt: "N1",
  diff: 4,
  reg: "spoken",
  near: ["g_ppoi", "g_kuse_ni", "g_jimiru"],
  patterns: ["大人ぶ", "いい子ぶ", "偉ぶ", "上品ぶ", "通ぶ", "もったいぶ", "ぶって", "ぶるな"],
  guards: ["かぶる", "やぶる", "なぶる", "ゆさぶる"],
  ex: [
    ["そんなに大人ぶらなくてもいいんだよ、まだ高校生なんだから。", "You don't have to act all grown-up—you're still in high school.", "大人ぶらなくても"],
    ["もったいぶらないで、早く中身を見せてよ！", "Stop acting all mysterious and show us what's inside already!", "もったいぶらないで"],
  ],
});

g({
  id: "g_jimiru",
  pattern: "〜じみる",
  reading: "じみる",
  meaning: "looking/feeling eerily or uncannily like ~",
  intuition:
    "Where っぽい is breezy '-ish,' じみる sinks deeper—like a stain soaking right into cloth! 子供じみた言い訳 ('a childish, immature excuse'), 狂気じみた執念 ('an almost mad obsession'), 年寄りじみた口調 ('sounding way older than your years').",
  structure: "Noun + じみる / じみた + Noun",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_ppoi", "g_meku", "g_buru"],
  patterns: ["じみた", "じみて", "じみる", "子どもじみ", "子供じみ", "狂気じみ"],
  guards: ["しみじみ", "にじみ"],
  ex: [
    ["そんな子どもじみた意地の張り合いは、もう終わりにしようよ。", "Let's put an end to such childish stubbornness already.", "子どもじみた"],
    ["彼の完璧へのこだわりには、どこか鬼気迫る狂気じみたものがあった。", "His obsession with perfection carried something eerily close to madness.", "狂気じみた"],
  ],
});

g({
  id: "g_ge",
  pattern: "〜げ (Seeming Feeling)",
  reading: "げ",
  meaning: "wearing an unmistakable air of [sadness, pride, longing]",
  intuition:
    "A delicate, literary sister to visual 〜そう! Attach げ to an emotion adjective stem—寂しげに ('looking quietly lonely'), 得意げに ('wearing a proud grin'), 意味ありげな目 ('a meaningful, knowing gaze')—and you paint a character's inner heart straight onto their expression.",
  structure: "い-adj (drop い) / な-adj stem + げ (な・に・だ)",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "literary",
  near: ["g_sou_da_looks", "g_meku", "g_rashii"],
  patterns: ["寂しげ", "悲しげ", "嬉しげ", "楽しげ", "得意げ", "不安げ", "不思議げ", "意味ありげ", "惜しげ"],
  guards: [],
  ex: [
    ["窓の外を見つめる彼女の横顔が、どこか寂しげに見えた。", "Her profile gazing out the window looked quietly lonely somehow.", "寂しげに"],
    ["彼は見つけた四つ葉のクローバーを得意げに差し出した。", "He held out the four-leaf clover he'd found with a proud little grin.", "得意げに"],
  ],
});

g({
  id: "g_kirai_ga_aru",
  pattern: "〜きらいがある",
  reading: "きらいがある",
  meaning: "has an unfortunate tendency to ~ (polite critique)",
  intuition:
    "きらい here isn't 'dislike'—it's a subtle, refined way to point out a flawed tendency without sounding harsh: 'He has a slight tendency to jump to conclusions' (早合点するきらいがある). Poised, fair-minded, and diplomatic.",
  structure: "Verb (dict) / Nounの + きらいがある / 嫌いがある",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "formal",
  near: ["g_gachi", "g_gimi", "g_yasui_nikui"],
  patterns: ["きらいがある", "嫌いがある", "きらいがあります"],
  guards: [],
  ex: [
    ["あの人は優しすぎるあまり、何でも一人で抱え込むきらいがある。", "Because they're almost too kind, they have a tendency to shoulder everything alone.", "きらいがある"],
    ["最近の議論は、短期的な数字ばかりを重視する嫌いがある。", "Recent discussions tend unfortunately to over-focus on short-term numbers alone.", "嫌いがある"],
  ],
});

g({
  id: "g_te_yokatta",
  pattern: "〜てよかった",
  reading: "てよかった",
  meaning: "I'm so glad I did ~!",
  intuition:
    "The sunny, grateful mirror twin of 〜ばよかった ('I wish I had...')! Looking back on a real choice you actually made and smiling with relief: 'I'm so glad I came today!' (今日来てよかった!) or 'I'm so glad I met you' (君に出会えて本当によかった).",
  structure: "Verb-て / Verb-なくて + よかった",
  c: "aspect_regret",
  jlpt: "N4",
  diff: 1,
  reg: "spoken",
  near: ["g_ba_yokatta", "g_te_kureru", "g_okagede"],
  patterns: ["てよかった", "でよかった", "て良かった", "で良かった", "なくてよかった"],
  guards: [],
  ex: [
    ["あの時諦めないで、最後まで走り続けて本当によかった。", "I'm truly so glad I didn't give up back then and kept running to the end.", "続けて本当によかった"],
    ["雨が降る前に家に着けてよかったね。", "Good thing we made it home before the rain started!", "着けてよかった"],
  ],
});

g({
  id: "g_naide_sumu",
  pattern: "〜ないで済む / 〜ずに済む",
  reading: "ないですむ / ずにすむ",
  meaning: "get by without having to ~; narrowly avoid ~",
  intuition:
    "済む means 'to get wrapped up / settled cleanly.' So 雨に濡れずに済んだ ('I managed to avoid getting soaked!') or 手術しないで済んだ ('got through without needing surgery!') sighs with genuine relief at dodging an unwanted bullet.",
  structure: "Verb-ないで / Verb-ずに / Nounで + 済む",
  c: "aspect_regret",
  jlpt: "N3",
  diff: 3,
  reg: "neutral",
  near: ["g_naide_zuni", "g_nakute_mo_ii", "g_te_yokatta"],
  patterns: ["ないで済む", "ないで済んだ", "ずに済む", "ずに済んだ", "ずにすんだ", "で済んだ", "で済む"],
  guards: [],
  ex: [
    ["駅で傘を借りられたおかげで、びしょ濡れにならずに済んだ。", "Thanks to borrowing an umbrella at the station, I managed to avoid getting drenched.", "ならずに済んだ"],
    ["大事に至らず、ほんのかすり傷で済んで本当によかった。", "I'm so relieved it didn't get serious and stayed just a tiny scratch.", "で済んで"],
  ],
});

g({
  id: "g_ba_koso",
  pattern: "〜ばこそ",
  reading: "ばこそ",
  meaning: "precisely *because* ~ (elevated, heartfelt reason)",
  intuition:
    "Fuse conditional ば with spotlight こそ for an eloquent, deeply felt sibling of 〜からこそ! 'It is *precisely because* I believe in your future that I won't let you settle' (君の未来を信じればこそ). Carries poetic sincerity and weight.",
  structure: "Verb-ば / い-adj-ければ / Nounであれば + こそ",
  c: "causation",
  jlpt: "N1",
  diff: 4,
  reg: "literary",
  near: ["g_kara_koso", "g_te_koso", "g_koso"],
  patterns: ["ばこそ", "ればこそ", "ければこそ", "あればこそ"],
  guards: [],
  ex: [
    ["これまで支えてくれた仲間がいればこそ、今の私がある。", "It is precisely because of the friends who supported me that I stand where I am today.", "いればこそ"],
    ["相手のことを本気で思えばこそ、時には厳しい言葉も必要になる。", "Precisely because you truly care for someone, stern words are sometimes needed too.", "思えばこそ"],
  ],
});

g({
  id: "g_nai_mono_demo_nai",
  pattern: "〜ないものでもない",
  reading: "ないものでもない",
  meaning: "it's not totally out of the question that ~ (cautious 'maybe')",
  intuition:
    "A thoughtfully hedged double negative expressing a slim, cautious ray of possibility: 'Well, if everyone pitches in, it's *not completely impossible* to finish by Friday...' (終わらないものでもない). Gentle, realistic, and never over-promising.",
  structure: "Verb-ない + ものでもない / もんでもない",
  c: "nuance_formal",
  jlpt: "N1",
  diff: 4,
  reg: "neutral",
  near: ["g_nai_koto_wa_nai", "g_nai_wake_dewa_nai", "g_kamoshirenai"],
  patterns: ["ないものでもない", "ないもんでもない"],
  guards: [],
  ex: [
    ["条件さえ折り合えば、引き受けられないものでもないですよ。", "As long as the terms line up, it's not entirely out of the question for me to take it on.", "引き受けられないものでもない"],
    ["今から必死に練習すれば、本番までに間に合わないものでもないはずだ。", "If we practice like crazy starting now, it's not completely impossible to make it by showtime.", "間に合わないものでもない"],
  ],
});

g({
  id: "g_koto_wa_nai_n1_wake",
  pattern: "〜てみれば",
  reading: "てみれば",
  meaning: "once you actually try / look at it from that angle...",
  intuition:
    "Combine てみる ('try and see') with conditional ば to express a fresh shift in perspective: 'Now that I actually tried living here, it's way cozier than I thought!' (住んでみれば) or 'Looking at it from his shoes...' (彼の立場になってみれば).",
  structure: "Verb-て + みれば / みると / みたら",
  c: "conditionals",
  jlpt: "N3",
  diff: 2,
  reg: "neutral",
  near: ["g_te_miru", "g_te_mite_hajimete", "g_kara_suru_to"],
  patterns: ["てみれば", "でみれば", "てみると", "でみると", "言われてみれば", "考えてみれば", "思ってみれば"],
  guards: [],
  ex: [
    ["言われてみれば、確かにあの時の彼の様子は少しおかしかったね。", "Now that you mention it, his behavior back then really was a little strange.", "言われてみれば"],
    ["こうして改めて考えてみれば、どれもかけがえのない思い出ばかりだ。", "Thinking back on it afresh like this, every single one is an irreplaceable memory.", "考えてみれば"],
  ],
});

g({
  id: "g_te_mo_hajimaranai",
  pattern: "〜ても始まらない",
  reading: "てもはじまらない",
  meaning: "doing A won't get anything started / won't solve a thing!",
  intuition:
    "A crisp, forward-looking twin of 〜てもしょうがない! 'Complaining about the weather won't get us anywhere—let's grab our raincoats!' (愚痴を言っていても始まらない). Gently snaps everyone out of stalling and back into motion.",
  structure: "Verb-て + も始まらない / もはじまらない",
  c: "contrast",
  jlpt: "N3",
  diff: 2,
  reg: "spoken",
  near: ["g_te_mo_shouganai", "g_toshitemo_dokoro", "g_te_wa_irarenai"],
  patterns: ["ても始まらない", "でも始まらない", "てもはじまらない"],
  guards: [],
  ex: [
    ["過ぎた失敗を悔やんでいても始まらない、次どうするか考えよう。", "Fretting over past mistakes won't get anything moving—let's think about what to do next.", "悔やんでいても始まらない"],
    ["ここで黙って待っていても始まらないから、自分から聞きに行ってくる。", "Just waiting silently here won't solve anything, so I'll go ask myself.", "待っていても始まらない"],
  ],
});

g({
  id: "g_to_wa_ie_n1_moshikuwa",
  pattern: "もしくは〜",
  reading: "もしくは",
  meaning: "or ~; alternatively ~ (formal choice between two clear options)",
  intuition:
    "The crisp, contract-and-instruction cousin of あるいは and または! 'Please submit a passport *or* a residence card' (パスポート、もしくは在留カード). Whenever official guidance lays out two clear-cut alternatives, もしくは separates them cleanly.",
  structure: "Option A + もしくは / 若しくは + Option B",
  c: "nuance_formal",
  jlpt: "N2",
  diff: 3,
  reg: "formal",
  near: ["g_aruiwa", "g_soretomo", "g_ka_question"],
  patterns: ["もしくは", "若しくは"],
  guards: [],
  ex: [
    ["受付にて学生証、もしくは身分証明書をご提示ください。", "Please present your student ID or photo identification at the front desk.", "もしくは"],
    ["当日雨が降った場合は延期、もしくは屋内会場での開催となります。", "If it rains on the day, it will be postponed or held at an indoor venue.", "もしくは"],
  ],
});

// ============================================================================
// REAL LIBRARY FREQUENCY, DISPERSION & RARITY INDEXER
// ============================================================================

function prettySlug(slug) {
  return slug
    .split("-")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

function formatEpLabel(epId) {
  if (!epId) return "";
  const mSeason = epId.match(/^s(\d+)[-_]?e(\d+)/i);
  if (mSeason) return `S${Number(mSeason[1])} Ep ${mSeason[2].padStart(2, "0")}`;
  const mEp = epId.match(/^ep[-_]?(\d+)/i);
  if (mEp) return `Ep ${mEp[1].padStart(2, "0")}`;
  const mOva = epId.match(/^ova[-_]?(\d+)/i);
  if (mOva) return `OVA ${mOva[1].padStart(2, "0")}`;
  const mMvNum = epId.match(/^mv[-_]?(\d{1,2})$/i);
  if (mMvNum) return `Movie ${mMvNum[1].padStart(2, "0")}`;
  if (/^mv[-_]/i.test(epId) || epId.startsWith("file-")) return "Movie";
  return epId.toUpperCase();
}

function isKanaOnly(s) {
  if (!s) return false;
  for (const ch of s) {
    const code = ch.codePointAt(0);
    const isHira = code >= 0x3040 && code <= 0x309f;
    const isKata = code >= 0x30a0 && code <= 0x30ff;
    if (!isHira && !isKata && ch !== "ー" && ch !== "・") return false;
  }
  return true;
}

/**
 * Mirrors Sango's `clean_autopilot_sentence` in src/knowledge.rs:
 * strips leading speaker tags like `(川村) ` / `（太郎）` and inline ruby parens like `私(わたし)`.
 */
function cleanSubtitleText(raw) {
  if (!raw) return "";
  let s = String(raw).replace(/\r?\n/g, " ").replace(/\u3000+/g, " ").trim();
  // Strip leading speaker tags (川村) or （太郎）
  for (let guard = 0; guard < 3; guard++) {
    const m = s.match(/^[（(]([^）)]{1,14})[）)]\s*/);
    if (!m) break;
    s = s.slice(m[0].length).trim();
  }
  // Strip inline furigana parens: 漢字(かな) -> 漢字
  s = s.replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}々ヶ]+)[（(]([ぁ-んァ-ヶー・]{1,12})[）)]/gu, "$1");
  // Collapse excessive spaces
  s = s.replace(/\s{2,}/g, " ").trim();
  return s;
}

function isCleanSampleSentence(jp) {
  if (!jp) return false;
  if (jp.length < 7 || jp.length > 52) return false;
  if (/[♪♫♬♩★☆◆◇■□※【】『』<>＜＞]/.test(jp)) return false;
  if (/^[（(「『]/.test(jp) && /[）)」』]$/.test(jp)) return false;
  if (/[（(][^）)]{1,}[）)]/.test(jp)) return false;
  // Require at least some Japanese kana/kanji
  if (!/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(jp)) return false;
  return true;
}

function parseSrtTime(ts) {
  const m = ts.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000;
}

function parseSrtFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const blocks = raw.replace(/\r\n/g, "\n").split(/\n\n+/);
    const cues = [];
    for (const b of blocks) {
      const lines = b.trim().split("\n");
      if (lines.length < 2) continue;
      const timeIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeIdx < 0) continue;
      const [sStr, eStr] = lines[timeIdx].split("-->");
      if (!sStr || !eStr) continue;
      const start = parseSrtTime(sStr);
      const end = parseSrtTime(eStr);
      const text = lines
        .slice(timeIdx + 1)
        .join(" ")
        .replace(/\{\\[^}]*\}/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (text && !/[♪♫]/.test(text) && text.length <= 160) {
        cues.push({ start, end, text });
      }
    }
    return cues;
  } catch {
    return [];
  }
}

function findAlignedEn(enCues, startSec, endSec) {
  if (!enCues || enCues.length === 0) return "";
  const mid = (startSec + endSec) * 0.5;
  // Binary search near startSec
  let lo = 0;
  let hi = enCues.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (enCues[m].end < startSec - 1.5) lo = m + 1;
    else hi = m;
  }
  let best = "";
  let bestScore = -1;
  for (let i = Math.max(0, lo - 2); i < Math.min(enCues.length, lo + 8); i++) {
    const c = enCues[i];
    if (c.start > endSec + 1.5) break;
    const overlap = Math.min(endSec, c.end) - Math.max(startSec, c.start);
    const cMid = (c.start + c.end) * 0.5;
    const dist = Math.abs(mid - cMid);
    const score = overlap > 0 ? overlap + 1.0 - dist * 0.15 : 0.4 - dist * 0.4;
    if (score > bestScore && (overlap >= 0.25 || dist <= 1.0)) {
      bestScore = score;
      best = c.text;
    }
  }
  return best;
}

function buildEnSubMapForShow(showDir) {
  const enDir = path.join(showDir, ".subs_en");
  const map = new Map(); // stem -> filePath
  if (!fs.existsSync(enDir)) return map;
  for (const f of fs.readdirSync(enDir)) {
    if (!f.endsWith(".srt")) continue;
    const stem = f.replace(/\.en\.srt$/i, "").replace(/\.srt$/i, "");
    map.set(stem, path.join(enDir, f));
  }
  return map;
}

function scoreCandidate(jp, en, startSec, endSec, lemmas) {
  let score = 0;
  if (en && en.length >= 6 && en.length <= 120) score += 32;
  const len = jp.length;
  if (len >= 13 && len <= 34) score += 22;
  else if (len >= 9 && len <= 44) score += 12;
  else score += 4;
  const dur = Math.max(0, endSec - startSec);
  if (dur >= 1.5 && dur <= 6.2) score += 12;
  else if (dur >= 0.9 && dur <= 9.0) score += 5;
  const lc = Array.isArray(lemmas) ? lemmas.length : 0;
  if (lc >= 2 && lc <= 6) score += 12;
  else if (lc >= 1 && lc <= 8) score += 6;
  // Prefer complete sentences over fragments
  if (/[。！？!?]$/.test(jp) || jp.length >= 16) score += 6;
  // Slight penalty for excessive punctuation or ellipses
  if (/…{2,}|\.{3,}|ー{3,}/.test(jp)) score -= 8;
  return score;
}

function computeRarityTier(hits, shows, totalCues, totalShows, jlpt) {
  if (hits > 0 && totalCues > 0 && totalShows > 0) {
    const hitsPer100k = (hits / totalCues) * 100000;
    const dispersion = Math.max(0.05, shows / totalShows);
    const effective = hitsPer100k * Math.sqrt(dispersion);
    if (effective >= 250 && shows >= 14) return "ubiquitous";
    if (effective >= 60 && shows >= 10) return "common";
    if (effective >= 12 && shows >= 5) return "core";
    if (effective >= 2 || shows >= 3) return "nuance";
    return "rare";
  }
  // Clean JLPT fallback when corpus_hits === 0
  if (jlpt === "N5") return "common";
  if (jlpt === "N4") return "core";
  if (jlpt === "N3" || jlpt === "Spoken") return "nuance";
  return "rare";
}

function loadModularGrammarPacks() {
  const packsDir = path.join(__dirname, "grammar_packs");
  if (!fs.existsSync(packsDir)) return;
  const files = fs.readdirSync(packsDir).filter((f) => f.endsWith(".json")).sort();
  const byId = new Map(RAW_ENTRIES.map((e, idx) => [e.id, idx]));
  let added = 0;
  let updated = 0;
  for (const f of files) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(path.join(packsDir, f), "utf8"));
    } catch (err) {
      console.warn(`[grammar_packs] Skipping invalid JSON ${f}: ${err.message}`);
      continue;
    }
    const isGuardPatch = f.startsWith("99_");
    const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.entries) ? parsed.entries : []);
    for (const item of items) {
      if (!item || !item.id) continue;
      if (byId.has(item.id)) {
        const idx = byId.get(item.id);
        // Merge matcher overrides or full entry updates cleanly without losing base fields
        const base = RAW_ENTRIES[idx];
        if (isGuardPatch) {
          const addGuards = [
            ...(Array.isArray(item.add_negative_guards) ? item.add_negative_guards : []),
            ...(Array.isArray(item.matchers?.negative_guards) ? item.matchers.negative_guards : []),
          ];
          const dropSet = new Set(Array.isArray(item.drop_patterns) ? item.drop_patterns : []);
          const nextPats = dropSet.size
            ? base.matchers.patterns.filter((p) => !dropSet.has(p))
            : base.matchers.patterns;
          RAW_ENTRIES[idx] = {
            ...base,
            matchers: {
              patterns: nextPats.length ? nextPats : base.matchers.patterns,
              negative_guards: [...new Set([...base.matchers.negative_guards, ...addGuards])],
            },
          };
          updated++;
          continue;
        }
        RAW_ENTRIES[idx] = {
          ...base,
          ...item,
          matchers: item.matchers
            ? {
                patterns: Array.isArray(item.matchers.patterns) ? item.matchers.patterns : base.matchers.patterns,
                negative_guards: Array.isArray(item.matchers.negative_guards)
                  ? item.matchers.negative_guards
                  : base.matchers.negative_guards,
              }
            : base.matchers,
          fallback_examples:
            Array.isArray(item.fallback_examples) && item.fallback_examples.length >= 2
              ? item.fallback_examples
              : base.fallback_examples,
        };
        updated++;
      } else {
        byId.set(item.id, RAW_ENTRIES.length);
        RAW_ENTRIES.push(item);
        added++;
      }
    }
  }
  // Global matcher hygiene:
  // 1) Strip any self-sabotaging negative_guard that is a substring of one of the entry's own positive patterns!
  // 2) Strip exact duplicate patterns from less-specific parent entries
  //    so specific constructions (e.g. `〜としても`, `〜だけは`, `〜さえも`, `〜つつも`) are never shadowed!
  const patOwners = new Map();
  let selfSabotageStripped = 0;
  for (const e of RAW_ENTRIES) {
    const pats = Array.isArray(e.matchers?.patterns) ? [...new Set(e.matchers.patterns.map((p) => String(p || "").trim()).filter(Boolean))] : [];
    const rawGuards = Array.isArray(e.matchers?.negative_guards)
      ? [...new Set(e.matchers.negative_guards.map((g) => String(g || "").trim()).filter(Boolean))]
      : [];
    const safeGuards = rawGuards.filter((g) => {
      if (pats.some((p) => p.includes(g))) {
        selfSabotageStripped++;
        return false;
      }
      return true;
    });
    e.matchers = {
      patterns: pats,
      negative_guards: safeGuards,
    };
    for (const p of pats) {
      if (!patOwners.has(p)) patOwners.set(p, []);
      patOwners.get(p).push(e);
    }
  }
  const cleanP = (s) => String(s || "").replace(/[〜～~・\s()（）]/g, "");
  let dedupRemoved = 0;
  for (const [pat, owners] of patOwners.entries()) {
    if (owners.length <= 1) continue;
    // Keep pattern ONLY on the owner whose canonical pattern clauses most specifically match `pat`!
    const scored = owners.map((e) => {
      const clauses = String(e.pattern || "").split(/[\/／・]/).map(cleanP).filter(Boolean);
      const exactClause = clauses.some((c) => c === pat) ? 2 : (clauses.some((c) => c.includes(pat) || pat.includes(c)) ? 1 : 0);
      const lenFit = clauses.length ? -Math.min(...clauses.map((c) => Math.abs(c.length - pat.length))) : -99;
      return { e, score: exactClause * 100 + lenFit };
    });
    scored.sort((a, b) => b.score - a.score);
    for (let k = 1; k < scored.length; k++) {
      const loser = scored[k].e;
      if (loser.matchers.patterns.length > 1) {
        loser.matchers.patterns = loser.matchers.patterns.filter((x) => x !== pat);
        dedupRemoved++;
      }
    }
  }
  if (added || updated || dedupRemoved || selfSabotageStripped) {
    console.log(`[grammar_packs] Loaded +${added} new, ${updated} updated entries (${RAW_ENTRIES.length} total; deduped ${dedupRemoved} shadowed patterns, stripped ${selfSabotageStripped} self-sabotaging guards)`);
  }
}

function main() {
  const t0 = Date.now();
  loadModularGrammarPacks();
  const idSet = new Set();
  for (const e of RAW_ENTRIES) {
    if (idSet.has(e.id)) {
      throw new Error(`Duplicate grammar ID: ${e.id}`);
    }
    idSet.add(e.id);
    if (!e.intuition || e.intuition.length < 60) {
      throw new Error(`Entry ${e.id} has thin/missing intuition prose!`);
    }
    if (!e.fallback_examples || e.fallback_examples.length < 2) {
      throw new Error(`Entry ${e.id} needs at least 2 fallback_examples!`);
    }
    for (const ex of e.fallback_examples) {
      if (!ex.jp || !ex.en) {
        throw new Error(`Entry ${e.id} has empty fallback example!`);
      }
      if (ex.hl_text && !ex.jp.includes(ex.hl_text)) {
        // Auto-repair hl_text if needed by checking patterns
        const found = e.matchers.patterns.find((p) => ex.jp.includes(p));
        ex.hl_text = found || "";
      }
    }
  }

  // Clean & validate `near` links (guarantee 100% valid IDs!)
  for (const e of RAW_ENTRIES) {
    e.near = [...new Set(e.near.filter((nid) => nid !== e.id && idSet.has(nid)))];
  }

  // Build fast lossless anchor index for literal patterns + compiled regex list
  const anchor2 = new Map(); // 2-char prefix -> [{ idx, pat }]
  const anchor1 = new Map(); // 1-char pattern -> [{ idx, pat }]
  const regexEntries = []; // [{ idx, re }]

  RAW_ENTRIES.forEach((e, idx) => {
    if (e._regex) {
      regexEntries.push({ idx, re: new RegExp(e._regex, "u") });
    } else {
      const pats = [...e.matchers.patterns].filter(Boolean).sort((a, b) => b.length - a.length);
      for (const pat of pats) {
        if (pat.includes("〜")) continue;
        if (pat.length === 1) {
          if (!anchor1.has(pat)) anchor1.set(pat, []);
          anchor1.get(pat).push({ idx, pat });
        } else {
          const k = pat.slice(0, 2);
          if (!anchor2.has(k)) anchor2.set(k, []);
          anchor2.get(k).push({ idx, pat });
        }
      }
    }
  });

  // Per-entry accumulators
  const stats = RAW_ENTRIES.map(() => ({
    hits: 0,
    shows: new Set(),
    pool: [], // top candidates before final show-diverse selection
    poolMinScore: -999,
  }));

  // Discover all tokenized shows
  const showDirs = fs.existsSync(MEDIA_DIR)
    ? fs
        .readdirSync(MEDIA_DIR)
        .filter((d) => fs.existsSync(path.join(MEDIA_DIR, d, ".tokens")))
        .sort()
    : [];

  let episodesScanned = 0;
  let totalCuesScanned = 0;

  for (const animeId of showDirs) {
    const showDir = path.join(MEDIA_DIR, animeId);
    let showTitle = prettySlug(animeId);
    const metaPath = path.join(showDir, "series_meta.json");
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        showTitle = meta.title || meta.romaji_title || showTitle;
      } catch {}
    }

    const enSubMap = buildEnSubMapForShow(showDir);
    const tokDir = path.join(showDir, ".tokens");
    const epFiles = fs
      .readdirSync(tokDir)
      .filter((f) => f.endsWith(".json") && !f.endsWith(".grammar.json"))
      .sort();

    for (const epFile of epFiles) {
      const epPath = path.join(tokDir, epFile);
      let epData;
      try {
        epData = JSON.parse(fs.readFileSync(epPath, "utf8"));
      } catch {
        continue;
      }
      const sentences = epData.sentences;
      if (!Array.isArray(sentences) || sentences.length === 0) continue;
      episodesScanned += 1;
      const epId = epData.episode_id || epFile.replace(/\.json$/, "");
      const epLabel = formatEpLabel(epId);

      // Load aligned EN cues lazily once per episode if available
      let enCues = null;
      const subFile = epData.subtitle_file || "";
      if (subFile && enSubMap.size > 0) {
        const stem = subFile.replace(/\.(srt|ass|ssa|vtt)$/i, "");
        const enPath = enSubMap.get(stem);
        if (enPath) enCues = parseSrtFile(enPath);
      }

      for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
        const sent = sentences[sIdx];
        const jp = cleanSubtitleText(sent.text);
        if (!jp || jp.length < 3) continue;
        totalCuesScanned += 1;

        // Track matched entry indices for this cue (at most once per entry per cue)
        const matchedThisCue = new Map(); // entryIdx -> { span_start, span_end, hl_text }

        // 1. Regex entries (if capture group 1 exists, highlight only group 1!)
        for (let r = 0; r < regexEntries.length; r++) {
          const { idx, re } = regexEntries[r];
          const m = re.exec(jp);
          if (!m) continue;
          const entry = RAW_ENTRIES[idx];
          const guards = entry.matchers.negative_guards;
          if (guards.length > 0 && guards.some((gStr) => jp.includes(gStr))) continue;
          const hl = m[1] || m[0];
          const relOffset = m[1] ? m[0].lastIndexOf(m[1]) : 0;
          const sStart = m.index + Math.max(0, relOffset);
          matchedThisCue.set(idx, {
            span_start: sStart,
            span_end: sStart + hl.length,
            hl_text: hl,
          });
        }

        // 2. Anchor-indexed literal patterns
        const L = jp.length;
        for (let pos = 0; pos < L; pos++) {
          const c1 = jp[pos];
          const list1 = anchor1.get(c1);
          if (list1) {
            for (let j = 0; j < list1.length; j++) {
              const { idx, pat } = list1[j];
              if (matchedThisCue.has(idx)) continue;
              const guards = RAW_ENTRIES[idx].matchers.negative_guards;
              if (guards.length > 0 && guards.some((gStr) => jp.includes(gStr))) continue;
              matchedThisCue.set(idx, { span_start: pos, span_end: pos + 1, hl_text: pat });
            }
          }
          if (pos + 1 < L) {
            const c2 = jp.slice(pos, pos + 2);
            const list2 = anchor2.get(c2);
            if (list2) {
              for (let j = 0; j < list2.length; j++) {
                const { idx, pat } = list2[j];
                if (matchedThisCue.has(idx)) continue;
                if (!jp.startsWith(pat, pos)) continue;
                const guards = RAW_ENTRIES[idx].matchers.negative_guards;
                if (guards.length > 0 && guards.some((gStr) => jp.includes(gStr))) continue;
                matchedThisCue.set(idx, {
                  span_start: pos,
                  span_end: pos + pat.length,
                  hl_text: pat,
                });
              }
            }
          }
        }

        if (matchedThisCue.size === 0) continue;

        const cleanForSample = isCleanSampleSentence(jp);
        const startSec = Number((sent.start ?? 0).toFixed(2));
        const endSec = Number((sent.end ?? startSec + 2).toFixed(2));
        let enText = null; // lazy align only if needed for sample candidate
        const lemmas = Array.isArray(sent.lemmas) ? sent.lemmas.slice(0, 14) : [];

        for (const [idx, span] of matchedThisCue.entries()) {
          const st = stats[idx];
          st.hits += 1;
          st.shows.add(animeId);

          if (!cleanForSample) continue;
          // Avoid duplicate identical JP text in the pool
          if (st.pool.some((c) => c.jp === jp)) continue;
          // Limit per-show crowding in candidate pool to max 4 per show
          let sameShow = 0;
          for (const c of st.pool) {
            if (c.anime_id === animeId) sameShow += 1;
          }
          if (sameShow >= 4) continue;

          if (enText === null) {
            enText = enCues ? findAlignedEn(enCues, startSec, endSec) : "";
          }
          const sc = scoreCandidate(jp, enText, startSec, endSec, lemmas);
          if (st.pool.length < 36) {
            st.pool.push({
              score: sc,
              anime_id: animeId,
              show_title: showTitle,
              ep_id: epId,
              ep_label: epLabel,
              start_sec: startSec,
              end_sec: endSec,
              jp,
              en: enText,
              span_start: span.span_start,
              span_end: span.span_end,
              hl_text: span.hl_text,
              lemmas,
            });
            if (st.pool.length === 36) {
              st.pool.sort((a, b) => b.score - a.score);
              st.poolMinScore = st.pool[st.pool.length - 1].score;
            }
          } else if (sc > st.poolMinScore) {
            st.pool[st.pool.length - 1] = {
              score: sc,
              anime_id: animeId,
              show_title: showTitle,
              ep_id: epId,
              ep_label: epLabel,
              start_sec: startSec,
              end_sec: endSec,
              jp,
              en: enText,
              span_start: span.span_start,
              span_end: span.span_end,
              hl_text: span.hl_text,
              lemmas,
            };
            st.pool.sort((a, b) => b.score - a.score);
            st.poolMinScore = st.pool[st.pool.length - 1].score;
          }
        }
      }
    }
  }

  // Finalize entries with show-diverse top 8 sample_cues & empirical rarity tiers
  let entriesWithHits = 0;
  let totalSampleCues = 0;
  let sampleCuesWithEn = 0;
  const tierCounts = { ubiquitous: 0, common: 0, core: 0, nuance: 0, rare: 0 };
  const constellationCounts = {};

  const finalEntries = RAW_ENTRIES.map((e, idx) => {
    const st = stats[idx];
    const hits = st.hits;
    const shows = st.shows.size;
    if (hits > 0) entriesWithHits += 1;
    const hitsPer100k =
      totalCuesScanned > 0 ? Number(((hits / totalCuesScanned) * 100000).toFixed(2)) : 0;
    const rarityTier = computeRarityTier(hits, shows, totalCuesScanned, showDirs.length, e.jlpt);
    tierCounts[rarityTier] += 1;
    constellationCounts[e.constellation] = (constellationCounts[e.constellation] || 0) + 1;

    // Pick top 8 cleanest, show-diverse cues (pass 1: max 1/show, pass 2: max 2/show)
    st.pool.sort((a, b) => b.score - a.score);
    const chosen = [];
    const perShow = new Map();
    for (const maxPerShow of [1, 2, 4]) {
      for (const cand of st.pool) {
        if (chosen.length >= 8) break;
        if (chosen.includes(cand)) continue;
        const cnt = perShow.get(cand.anime_id) || 0;
        if (cnt >= maxPerShow) continue;
        chosen.push(cand);
        perShow.set(cand.anime_id, cnt + 1);
      }
      if (chosen.length >= 8) break;
    }

    const sample_cues = chosen.map((c) => {
      totalSampleCues += 1;
      if (c.en) sampleCuesWithEn += 1;
      return {
        anime_id: c.anime_id,
        show_title: c.show_title,
        ep_id: c.ep_id,
        ep_label: c.ep_label,
        start_sec: c.start_sec,
        end_sec: c.end_sec,
        jp: c.jp,
        en: c.en,
        span_start: c.span_start,
        span_end: c.span_end,
        hl_text: c.hl_text,
        lemmas: c.lemmas,
      };
    });

    return {
      id: e.id,
      pattern: e.pattern,
      reading: e.reading,
      meaning_short: e.meaning_short,
      intuition: e.intuition,
      structure: e.structure,
      constellation: e.constellation,
      jlpt: e.jlpt,
      difficulty: e.difficulty,
      register: e.register,
      pedagogical_order: e.pedagogical_order,
      near: e.near,
      matchers: {
        patterns: e.matchers.patterns.filter((p) => p && !p.includes("〜")),
        negative_guards: e.matchers.negative_guards,
      },
      corpus_hits: hits,
      corpus_shows: shows,
      hits_per_100k: hitsPer100k,
      rarity_tier: rarityTier,
      sample_cues,
      fallback_examples: e.fallback_examples,
    };
  });

  const payload = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    corpus_stats: {
      total_entries: finalEntries.length,
      shows_scanned: showDirs.length,
      episodes_scanned: episodesScanned,
      total_cues_scanned: totalCuesScanned,
      entries_with_hits: entriesWithHits,
    },
    constellations: CONSTELLATIONS,
    entries: finalEntries,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(`\nSango Grammar Corpus built in ${elapsedSec}s -> ${OUT_PATH}`);
  console.log(`  Total curated entries : ${finalEntries.length}`);
  console.log(`  Shows scanned         : ${showDirs.length} (${episodesScanned} episodes, ${totalCuesScanned.toLocaleString()} cues)`);
  console.log(`  Entries with real hits: ${entriesWithHits} / ${finalEntries.length} (${((entriesWithHits / finalEntries.length) * 100).toFixed(1)}%)`);
  console.log(`  Pre-indexed cues      : ${totalSampleCues} (${sampleCuesWithEn} with aligned EN subs)`);
  console.log(`  Rarity tiers          :`, tierCounts);
  console.log(`  Constellations        :`, constellationCounts);
}

main();

