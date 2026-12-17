use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::dict::LocalJmDict;
use crate::morph::MorphAnalyzer;
use crate::oauth::AiAuth;
use crate::subs::SubtitleCue;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SceneBeat {
    pub start: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EpisodeSynopsis {
    #[serde(default)]
    pub episode_summary: String,
    #[serde(default)]
    pub series_summary: String,
    #[serde(default)]
    pub series_title: String,
    #[serde(default)]
    pub ai_generated: bool,
    #[serde(default)]
    pub beats: Vec<SceneBeat>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SynopsisStore {
    #[serde(default)]
    pub series: BTreeMap<String, String>,
    #[serde(default)]
    pub episodes: BTreeMap<String, EpisodeSynopsis>,
}

impl SynopsisStore {
    pub fn load(path: &Path) -> Self {
        if path.exists() {
            if let Ok(raw) = fs::read_to_string(path) {
                if let Ok(store) = serde_json::from_str::<Self>(&raw) {
                    return store;
                }
            }
        }
        Self::default()
    }

    pub fn save(&self, path: &Path) {
        if let Ok(json) = serde_json::to_string_pretty(self) {
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, path);
            } else {
                let _ = fs::write(path, &json);
            }
        }
    }
}

/// Built-in series & literary work synopses so every catalog anime and all 8 Japanese Stories
/// have rich, accurate English context out of the box (zero API key required!).
pub fn builtin_series_synopsis(anime_id: &str, episode_title: &str) -> (String, String) {
    if anime_id == "example-japanese-stories" {
        let low = episode_title.to_ascii_lowercase();
        if low.contains("toshishun") {
            return (
                "Toshishun — Ryūnosuke Akutagawa".into(),
                "In Tang-dynasty Luoyang, a ruined young man named Toshishun is granted immense wealth twice by an enigmatic sage, only to lose his friends whenever his fortune vanishes. Disillusioned with human greed, he asks to become an immortal hermit on Mount Emei—where a terrifying final trial forces him to choose between transcendence and human love.".into(),
            );
        }
        if low.contains("garasudo") {
            return (
                "Inside My Glass Doors — Natsume Sōseki".into(),
                "A collection of quiet, intimate late-life essays written by Natsume Sōseki from his study. Looking out through his glass doors, he reflects on visitors, stray dogs, childhood memories of old Tokyo, mortality, and the gentle absurdities of everyday life.".into(),
            );
        }
        if low.contains("hyakunin") {
            return (
                "Hyakunin Isshu — Classical Waka Anthology".into(),
                "Japan's most beloved anthology of one hundred classical 31-syllable waka poems compiled in the 13th century by Fujiwara no Teika, weaving together seasonal nature imagery, longing, courtly love, and the impermanence of time.".into(),
            );
        }
        if low.contains("gongitsune") {
            return (
                "Gon, the Little Fox — Nankichi Niimi".into(),
                "A poignant Japanese folk classic about Gon, a lonely mischievous orphan fox living near Nakayama village. After a thoughtless prank harms a poor villager named Hyōjū on the day his mother dies, Gon secretly leaves chestnuts and mushrooms at Hyōjū's door every day to atone—leading to a heartbreaking misunderstanding.".into(),
            );
        }
        if low.contains("akai rosoku") {
            return (
                "Red Candles and the Mermaid — Mimei Ogawa".into(),
                "A haunting modern fairy tale set in a northern coastal town. A mermaid leaves her infant daughter with a kind elderly candle-making couple; the girl grows up painting enchanting red candles that protect sailors at sea, until human greed shatters their quiet life.".into(),
            );
        }
        if low.contains("good-bye") {
            return (
                "Good-Bye — Osamu Dazai".into(),
                "Osamu Dazai's brisk, darkly comic final unfinished novel. Shūji Tajima, a roguish Tokyo magazine editor entangled with too many women, recruits the strikingly beautiful yet fiercely blunt black-market peddler Kinuko to pose as his wife so he can break off each affair one by one.".into(),
            );
        }
        if low.contains("kaze tachinu") {
            return (
                "The Wind Has Risen — Tatsuo Hori".into(),
                "A lyrical, deeply moving autobiographical novella set in the mountain highlands of Karuizawa. A young writer stays by the side of his fiancée Setsuko at a tuberculosis sanatorium, finding fragile beauty and quiet devotion in the mountain wind, light, and passing seasons.".into(),
            );
        }
        if low.contains("botchan") {
            return (
                "Botchan — Natsume Sōseki".into(),
                "One of Japan's most famous comic novels. A hot-headed, brutally honest young man from Tokyo takes a job teaching mathematics at a rural middle school in Shikoku, where he clashes hilariously with scheming colleagues—nicknaming them Redshirt, Clown, and Porcupine—while stubbornly defending his sense of justice.".into(),
            );
        }
        return (
            "Japanese Stories (Classic Literature)".into(),
            "Nine hours of unabridged public-domain Japanese literary classics—featuring Akutagawa, Natsume Sōseki, Osamu Dazai, Tatsuo Hori, Nankichi Niimi, and Mimei Ogawa—paired with speech-synced Japanese subtitles.".into(),
        );
    }

    match anime_id {
        "my-hero-academia" => (
            "My Hero Academia".into(),
            "In a world where almost everyone is born with a superpower called a Quirk, Quirkless teenager Izuku Midoriya inherits the legendary power of All Might and enrolls at U.A. High School to become a true hero.".into(),
        ),
        "monster" => (
            "Monster".into(),
            "Brilliant Japanese neurosurgeon Dr. Kenzo Tenma risks his career in 1980s Germany to save a young boy's life over a politician's—only to discover years later that the boy has grown into Johan Liebert, a charismatic sociopath.".into(),
        ),
        "great-pretender" => (
            "Great Pretender".into(),
            "Self-proclaimed Japan's greatest swindler Makoto Edamura gets outsmarted by suave French con man Laurent Thierry and swept into globe-trotting, high-stakes heists targeting corrupt billionaires.".into(),
        ),
        "death-note" => (
            "Death Note".into(),
            "Genius high schooler Light Yagami discovers a supernatural notebook that kills anyone whose name is written inside, igniting a ruthless cat-and-mouse battle of wits against the enigmatic detective L.".into(),
        ),
        "spy-x-family" => (
            "Spy × Family".into(),
            "To preserve peace between rival nations, master spy Twilight must build a fake family overnight—unaware that his new wife is a deadly assassin and his adopted daughter is a telepath who knows everyone's secrets.".into(),
        ),
        "fullmetal-alchemist-brotherhood" => (
            "Fullmetal Alchemist: Brotherhood".into(),
            "After a forbidden alchemical ritual costs Edward Elric his limbs and traps his brother Alphonse's soul in a suit of armor, the two brothers search for the Philosopher's Stone—uncovering a vast conspiracy beneath Amestris.".into(),
        ),
        "steins-gate" => (
            "Steins;Gate".into(),
            "Eccentric self-proclaimed mad scientist Rintaro Okabe and his Akihabara labmates accidentally invent a microwave capable of sending text messages into the past, spiraling into a desperate race across diverging worldlines.".into(),
        ),
        "attack-on-titan" => (
            "Attack on Titan".into(),
            "Humanity survives behind towering concentric walls to keep out man-eating Titans—until a Colossal Titan breaches the outer gate, driving Eren Yeager, Mikasa, and Armin to uncover the truth beyond the walls.".into(),
        ),
        _ => (
            anime_id.replace('-', " "),
            "Japanese audio immersion series synced in Kiku.".into(),
        ),
    }
}

pub fn builtin_episode_synopsis(anime_id: &str, episode_title: &str) -> String {
    if anime_id != "example-japanese-stories" {
        return String::new();
    }
    let low = episode_title.to_ascii_lowercase();
    if low.contains("toshishun") {
        if low.contains("pt 1") {
            return "Impoverished under the west gate of Luoyang, Toshishun meets the mysterious old sage Tekkanshi, who reveals a buried cart of gold and makes him the richest man in the capital overnight.".into();
        }
        if low.contains("pt 2") {
            return "Once wealthy again, Toshishun throws lavish banquets and is surrounded by flattering friends—until his fortune runs dry after three years and everyone immediately abandons him.".into();
        }
        if low.contains("pt 3") {
            return "Granted a second fortune by the sage and betrayed by fair-weather friends once more, Toshishun grows disillusioned with humanity and begs Tekkanshi to take him as a disciple of the immortal arts.".into();
        }
        if low.contains("pt 4") {
            return "Tekkanshi carries Toshishun on a bamboo staff to the misty peaks of Mount Emei and warns him that no matter what terrors appear before him, he must remain completely silent.".into();
        }
        if low.contains("pt 5") {
            return "Tigers, serpents, thunder, and towering demons assault Toshishun, eventually dragging his soul down into the underworld before King Enma—yet he refuses to utter a single word.".into();
        }
        if low.contains("pt 6") {
            return "Seeing his dead parents transformed into starving horses and beaten by demons, Toshishun cries out 'Mother!'—failing the trial, yet discovering through the sage's warmth that he wants to live an honest human life.".into();
        }
    }
    if low.contains("gongitsune") {
        if low.contains("pt 1") {
            return "Near the old castle ruins of Nakayama lives Gon, a lonely orphan fox who loves sneaking into the village for mischievous pranks. One rainy autumn day he spies Hyōjū catching eels in the river.".into();
        }
        if low.contains("pt 2") {
            return "Gon steals the fish from Hyōjū's basket and runs off with the slippery eel wrapped around his neck—only to learn days later that Hyōjū's sick mother had wanted eels right before she passed away.".into();
        }
        if low.contains("pt 3") {
            return "Filled with quiet remorse during the funeral, Gon resolves to make amends and begins secretly leaving sardines and forest chestnuts at Hyōjū's house.".into();
        }
        if low.contains("pt 4") {
            return "Perplexed by the daily gifts appearing at his doorway, Hyōjū talks with his friend Kasuke and begins to wonder if a mountain deity is watching over him.".into();
        }
        if low.contains("pt 5") {
            return "Quietly trailing behind Hyōjū and Kasuke on the moonlit path, Gon realizes Hyōjū credits the gods rather than him—leaving the little fox wistful, yet still devoted.".into();
        }
        if low.contains("pt 6") {
            return "The next day Gon slips inside Hyōjū's shed to leave fresh chestnuts; mistaking him for a thief, Hyōjū fires his matchlock—only to spot the neat pile of chestnuts too late as Gon closes his eyes.".into();
        }
    }
    if low.contains("kaze tachinu") {
        if low.contains("ch 1") {
            return "Prelude ('The Wind Has Risen'): In the bright summer highlands of Karuizawa, the narrator recalls first meeting Setsuko while painting beneath the wind-swept trees and watching their quiet bond take root.".into();
        }
        if low.contains("ch 2") {
            return "Spring: As Setsuko's illness deepens, the narrator accompanies her to the mountain sanatorium, cherishing small ordinary walks and conversations while trying to keep fear at bay.".into();
        }
        if low.contains("ch 3") {
            return "The Wind Has Risen: Settling into daily life at the mountain sanatorium, the narrator walks past the examination room, nurses, and patients sunbathing on balconies, holding onto vivid moments of calm and tenderness with Setsuko.".into();
        }
        if low.contains("ch 4") {
            return "Winter: Snow closes in around the sanatorium as the seasons turn colder; the narrator watches over Setsuko through quiet winter days, reflecting on love, transience, and the fragile light outside.".into();
        }
        if low.contains("ch 5") {
            return "Valley of the Shadow of Death: Returning alone to a snowbound mountain cottage in winter, the narrator listens to the wind and writes through grief, discovering that Setsuko's memory still gently sustains him.".into();
        }
    }
    if low.contains("botchan") {
        return "A chapter from Natsume Sōseki's classic comic novel following the blunt, hot-headed Tokyo math teacher navigating eccentric colleagues and mischievous students in rural Shikoku.".into();
    }
    if low.contains("good-bye") {
        return "A brisk chapter from Osamu Dazai's comic final novel as Tajima and the fiercely pragmatic Kinuko plot their next theatrical breakup with one of his entangled mistresses.".into();
    }
    if low.contains("garasudo") {
        return "A quiet, reflective essay by Natsume Sōseki observing daily visitors, old Tokyo memories, and human nature from behind his study's glass doors.".into();
    }
    if low.contains("akai rosoku") {
        return "A chapter from Mimei Ogawa's haunting fairy tale of the mermaid's daughter raised by elderly candle makers in a northern seaside town.".into();
    }
    if low.contains("hyakunin") {
        return "A recitation of classical 31-syllable Japanese waka poems from the Hyakunin Isshu anthology, evoking nature, longing, and courtly memory.".into();
    }
    String::new()
}

/// Cleans a JMdict English gloss into a short, readable concept phrase (e.g. "(way of) life" -> "way of life").
fn clean_gloss(raw: &str) -> String {
    let mut s = raw.trim().to_string();
    // Strip leading parenthetical notes like "(common) " or "(e.g. ...)"
    while let Some(rest) = s.strip_prefix('(') {
        if let Some((_, after)) = rest.split_once(')') {
            s = after.trim().to_string();
        } else {
            break;
        }
    }
    if let Some((before, _)) = s.split_once('(') {
        let trimmed = before.trim();
        if trimmed.len() >= 3 {
            s = trimmed.to_string();
        }
    }
    s.trim_end_matches(&['.', ',', ';'][..]).trim().to_string()
}

/// Zero-API offline fallback: groups synced subtitles into ~22s scene windows and builds concise
/// ephemeral English concept traces using MeCab + JMdict (so ANY episode has live traces immediately!).
pub fn build_offline_beats(
    cues: &[SubtitleCue],
    morph: Option<&MorphAnalyzer>,
    jmdict: Option<&LocalJmDict>,
) -> Vec<SceneBeat> {
    if cues.is_empty() {
        return Vec::new();
    }
    let (Some(mp), Some(jm)) = (morph, jmdict) else {
        return Vec::new();
    };

    let mut beats: Vec<SceneBeat> = Vec::new();
    let mut win_start = cues[0].start;
    let mut win_cues: Vec<&SubtitleCue> = Vec::new();

    let flush_window = |start_t: f64, group: &[&SubtitleCue], out: &mut Vec<SceneBeat>| {
        if group.is_empty() {
            return;
        }
        let mut score_map: HashMap<String, (u32, String)> = HashMap::new();
        for c in group {
            let toks = mp.tokenize_line(&c.text, Some(jm));
            for tk in toks {
                if !tk.content || tk.ignore {
                    continue;
                }
                let entry = score_map.entry(tk.lemma.clone()).or_insert((0, tk.pos.clone()));
                // Prefer nouns slightly over generic verbs for crisp scene imagery
                let boost = if tk.pos == "名詞" { 2 } else { 1 };
                entry.0 += boost;
            }
        }
        let mut ranked: Vec<(String, u32, String)> = score_map
            .into_iter()
            .map(|(w, (sc, p))| (w, sc, p))
            .collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.0.chars().count().cmp(&a.0.chars().count())));

        let mut concepts: Vec<String> = Vec::new();
        for (lemma, _sc, pos) in ranked.into_iter().take(12) {
            let hits = jm.lookup(&lemma, &lemma, &lemma, &pos, None);
            if let Some(first) = hits.first() {
                if let Some(s0) = first.senses.first() {
                    if let Some(g0) = s0.defs.first() {
                        let g = clean_gloss(g0);
                        if !g.is_empty()
                            && g.len() <= 28
                            && !concepts.iter().any(|x| x.eq_ignore_ascii_case(&g))
                        {
                            concepts.push(g);
                            if concepts.len() >= 4 {
                                break;
                            }
                        }
                    }
                }
            }
        }
        if !concepts.is_empty() {
            out.push(SceneBeat {
                start: start_t,
                text: concepts.join(" · "),
            });
        }
    };

    for cue in cues {
        if !win_cues.is_empty() && (cue.start - win_start >= 22.0 || win_cues.len() >= 4) {
            flush_window(win_start, &win_cues, &mut beats);
            win_cues.clear();
            win_start = cue.start;
        }
        win_cues.push(cue);
    }
    flush_window(win_start, &win_cues, &mut beats);
    beats
}

/// Builds a timestamped Japanese transcript for Gemini Trace generation.
/// - For videos <= 60 minutes (or transcripts <= max_bytes): preserves every dialogue cue verbatim.
/// - For long videos (> 60 minutes or > max_bytes): runs a **Compaction Protocol** that partitions
///   the entire duration [0..last_ts] into even temporal buckets and packs representative lines from
///   every single bucket so Trace stays accurate from minute 0 all the way to the final minute.
fn build_compacted_transcript(cues: &[SubtitleCue], max_bytes: usize) -> (String, bool) {
    let last_ts = cues.last().map(|c| c.start).unwrap_or(0.0);
    let mut raw = String::new();
    let mut fits_raw = last_ts <= 3600.0;
    if fits_raw {
        for c in cues {
            let txt = c.text.trim();
            if txt.is_empty() {
                continue;
            }
            let m = (c.start as u64) / 60;
            let s = (c.start as u64) % 60;
            let line = format!("[{:02}:{:02}|{}s] {}\n", m, s, c.start as u64, txt);
            if raw.len() + line.len() > max_bytes {
                fits_raw = false;
                break;
            }
            raw.push_str(&line);
        }
    }
    if fits_raw {
        return (raw, false);
    }

    // Compaction Protocol for long videos (>60 min or >max_bytes):
    // Divide full timeline into ~180 even buckets (~20s-60s each) and sample cleanly across ALL buckets.
    let num_buckets: usize = 180;
    let total_secs = last_ts.max(60.0);
    let bucket_secs = (total_secs / num_buckets as f64).max(20.0);
    let per_bucket_budget = (max_bytes / num_buckets).max(240);

    let mut out = String::with_capacity(max_bytes.min(128_000));
    let mut cur_bucket: i64 = -1;
    let mut bucket_bytes: usize = 0;

    for c in cues {
        let txt = c.text.trim();
        if txt.is_empty() {
            continue;
        }
        let b = (c.start / bucket_secs).floor() as i64;
        if b != cur_bucket {
            cur_bucket = b;
            bucket_bytes = 0;
        }
        if bucket_bytes >= per_bucket_budget {
            continue;
        }
        let m = (c.start as u64) / 60;
        let s = (c.start as u64) % 60;
        let line = format!("[{:02}:{:02}|{}s] {}\n", m, s, c.start as u64, txt);
        if out.len() + line.len() > max_bytes {
            break;
        }
        out.push_str(&line);
        bucket_bytes += line.len();
    }
    (out, true)
}

/// Returns the effective episode dialogue runtime in seconds (ignoring absurd corrupt timestamps > 5h).
pub fn effective_sub_runtime(cues: &[SubtitleCue]) -> f64 {
    cues.iter()
        .filter(|c| c.start.is_finite() && c.start >= 0.0 && c.start <= 18_000.0 && !c.text.trim().is_empty())
        .map(|c| c.start)
        .fold(0.0_f64, f64::max)
}

/// Normalizes timestamps and text on an EpisodeSynopsis before validation/persistence.
pub fn normalize_episode_synopsis(syn: &mut EpisodeSynopsis, last_sub: f64) {
    let mut cleaned: Vec<SceneBeat> = Vec::with_capacity(syn.beats.len());
    for mut b in syn.beats.drain(..) {
        b.text = b.text.split_whitespace().collect::<Vec<_>>().join(" ");
        if b.text.is_empty() || !b.start.is_finite() || b.start < -1.0 {
            continue;
        }
        if b.start < 0.0 {
            b.start = 0.0;
        }
        // Gently clamp a closing beat that lands only slightly after the final cue (e.g. ED music note).
        if last_sub > 60.0 && b.start > last_sub && b.start <= last_sub + 25.0 {
            b.start = last_sub.floor();
        }
        cleaned.push(b);
    }
    cleaned.sort_by(|a, b| a.start.total_cmp(&b.start));
    // Deduplicate beats placed within 3 seconds of each other (keep the later/more specific beat).
    let mut deduped: Vec<SceneBeat> = Vec::with_capacity(cleaned.len());
    for b in cleaned {
        if let Some(prev) = deduped.last_mut() {
            if (b.start - prev.start).abs() < 3.0 {
                if b.text.len() > prev.text.len() {
                    *prev = b;
                }
                continue;
            }
        }
        deduped.push(b);
    }
    syn.beats = deduped;
}

/// Deterministic Trace validator: rejects drifted, truncated, empty, past-end, or synthetic uniform-step traces.
pub fn validate_episode_synopsis(syn: &EpisodeSynopsis, cues: &[SubtitleCue]) -> Result<(), String> {
    if !syn.ai_generated {
        return Err("Trace is not AI-generated".into());
    }
    if syn.beats.is_empty() {
        return Err("Trace has zero beats".into());
    }
    let last_sub = effective_sub_runtime(cues);
    let mut prev_start = -1.0_f64;
    let mut max_gap = 0.0_f64;
    let mut deltas: Vec<i64> = Vec::with_capacity(syn.beats.len());

    for (idx, b) in syn.beats.iter().enumerate() {
        if !b.start.is_finite() || b.start < 0.0 {
            return Err(format!("Beat {} has invalid timestamp {}", idx, b.start));
        }
        if b.text.trim().is_empty() {
            return Err(format!("Beat {} has empty text", idx));
        }
        if idx > 0 {
            if b.start < prev_start {
                return Err(format!("Non-monotonic beat timestamps ({} < {})", b.start, prev_start));
            }
            let gap = b.start - prev_start;
            if gap > max_gap {
                max_gap = gap;
            }
            deltas.push(gap.round() as i64);
        }
        prev_start = b.start;
    }

    if last_sub > 60.0 {
        let last_beat = syn.beats.last().map(|b| b.start).unwrap_or(0.0);
        if last_beat > last_sub + 45.0 {
            return Err(format!(
                "Beats drift past episode end ({:.0}s > {:.0}s)",
                last_beat, last_sub
            ));
        }
        if last_sub > 240.0 {
            let coverage = last_beat / last_sub;
            if coverage < 0.68 {
                return Err(format!(
                    "Trace stops too early ({:.0}% coverage: {:.0}s / {:.0}s)",
                    coverage * 100.0,
                    last_beat,
                    last_sub
                ));
            }
            let min_beats = ((last_sub / 240.0).ceil() as usize).clamp(5, 8);
            if syn.beats.len() < min_beats {
                return Err(format!(
                    "Trace is too sparse ({} beats for {:.0}s episode)",
                    syn.beats.len(),
                    last_sub
                ));
            }
            let max_allowed_gap = (last_sub * 0.35).max(360.0);
            if max_gap > max_allowed_gap {
                return Err(format!(
                    "Trace has a {:.0}s dead-zone gap (limit {:.0}s)",
                    max_gap, max_allowed_gap
                ));
            }
        }
        // Catch LLM synthetic uniform-step hallucinations (e.g., 0, 30, 60, 90... or 0, 35, 70...)
        if deltas.len() >= 7 {
            let mut counts: HashMap<i64, usize> = HashMap::new();
            for &d in &deltas {
                *counts.entry(d).or_insert(0) += 1;
            }
            let max_same = counts.values().copied().max().unwrap_or(0);
            let same_ratio = max_same as f64 / deltas.len() as f64;
            if same_ratio >= 0.85 {
                return Err(format!(
                    "Synthetic uniform-interval timestamps detected ({}/{} identical step deltas)",
                    max_same,
                    deltas.len()
                ));
            }
        }
    }
    Ok(())
}

/// Prunes stale anime keys from `store.episodes` whose `anime_id/episode_id` no longer exist in `valid_keys`.
/// Preserves all YouTube (`yt/...`) entries untouched.
pub fn prune_orphan_anime_entries(
    store: &mut SynopsisStore,
    valid_keys: &std::collections::HashSet<String>,
) -> usize {
    let before = store.episodes.len();
    store
        .episodes
        .retain(|k, _| k.starts_with("yt/") || valid_keys.contains(k));
    before.saturating_sub(store.episodes.len())
}

fn build_trace_prompt(
    series_title: &str,
    episode_title: &str,
    transcript: &str,
    compacted: bool,
    last_ts: u64,
    retry_note: Option<&str>,
) -> String {
    let cadence = if compacted { "every 55-100 seconds" } else { "every 35-65 seconds" };
    let target_end = ((last_ts as f64) * 0.88).round() as u64;
    let retry_block = retry_note
        .map(|n| format!("\nCORRECTION FROM PREVIOUS ATTEMPT (MUST FIX): {}\n", n))
        .unwrap_or_default();
    format!(
        "You are an English immersion companion for a Japanese learner watching/listening to \"{}\" ({}).\n\
        Given the timestamped Japanese transcript below (running from 0s through {}s{}), return ONLY valid JSON (no markdown fences) with this exact shape:\n\
        {{\"episode_summary\":\"2 concise spoiler-free English sentences setting the premise of this episode/chapter.\",\n\
          \"series_summary\":\"2 concise spoiler-free English sentences summarizing the overall series/work.\",\n\
          \"beats\":[{{\"start\":0,\"text\":\"One short evocative English line (<= 95 chars) reflecting ONLY what is happening right at this timestamp or just happened before it\"}}]}}\n\
        CRITICAL RULES FOR BEATS:\n\
        1. NEVER spoil, foreshadow, or mention anything from dialogue AFTER a beat's \"start\" timestamp.\n\
        2. A beat at \"start\": T may ONLY describe what is already happening at T or just happened immediately before T — place \"start\" AT OR SLIGHTLY AFTER the line/event it describes, never before.\n\
        3. Every beat's \"start\" MUST be a REAL integer second copied directly from a [MM:SS|SSs] timestamp in the transcript (0 <= start <= {}). NEVER invent uniform synthetic intervals like 0, 30, 60, 90 or 0, 35, 70, 105!\n\
        4. Cover the ENTIRE episode evenly from opening through at least {}s up to {}s — roughly one beat {} (do NOT stop halfway and NEVER exceed {}s!). Keep each line subtle and grounded in the immediate moment.{}\n\nTranscript:\n{}",
        series_title,
        episode_title,
        last_ts,
        if compacted { ", evenly compacted across full runtime" } else { "" },
        last_ts,
        target_end,
        last_ts,
        cadence,
        last_ts,
        retry_block,
        transcript
    )
}

/// Optional 1-click AI narrative scene-trace & synopsis generator using Gemini Flash.
/// Supports: (1) Official `gemini` CLI (personal Google / Google AI Plus sign-in),
/// (2) Google OAuth 2.0 Bearer token, and (3) plain Gemini API key.
#[cfg(windows)]
pub fn generate_ai_synopsis(
    auth: &AiAuth,
    series_title: &str,
    episode_title: &str,
    cues: &[SubtitleCue],
) -> Result<EpisodeSynopsis, String> {
    use std::ffi::c_void;
    use std::io::Write;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::*;

    if cues.is_empty() {
        return Err("No subtitles available for this episode".into());
    }

    let (transcript, compacted) = build_compacted_transcript(cues, 120_000);
    let last_sub = effective_sub_runtime(cues);
    let last_ts = last_sub.round() as u64;
    let prompt = build_trace_prompt(series_title, episode_title, &transcript, compacted, last_ts, None);

    if let AiAuth::GeminiCli(bin_path) = auth {
        let mut cmd = Command::new("cmd.exe");
        cmd.arg("/C")
            .arg(bin_path)
            .arg("-m")
            .arg("gemini-3.5-flash")
            .arg("--output-format")
            .arg("text")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(0x0800_0000); // CREATE_NO_WINDOW

        // Ensure bundled portable Node.js directory is first in PATH so gemini.cmd finds node.exe
        if let Some(node_dir) = bin_path
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
        {
            let cur_path = std::env::var("PATH").unwrap_or_default();
            cmd.env("PATH", format!("{};{}", node_dir.to_string_lossy(), cur_path));
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start gemini CLI: {}", e))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(prompt.as_bytes());
        }
        let out = child
            .wait_with_output()
            .map_err(|e| format!("Failed waiting for gemini CLI: {}", e))?;
        if !out.status.success() {
            let err_s = String::from_utf8_lossy(&out.stderr);
            let tail: String = err_s.chars().rev().take(240).collect::<String>().chars().rev().collect();
            return Err(format!("Gemini CLI failed: {}", tail.trim()));
        }
        let raw_stdout = String::from_utf8_lossy(&out.stdout).to_string();
        let clean = match (raw_stdout.find('{'), raw_stdout.rfind('}')) {
            (Some(s), Some(e)) if e > s => &raw_stdout[s..=e],
            _ => raw_stdout.trim(),
        };
        let mut parsed: EpisodeSynopsis =
            serde_json::from_str(clean).map_err(|e| format!("Failed parsing Gemini CLI JSON: {}", e))?;
        parsed.ai_generated = true;
        parsed.series_title = series_title.to_string();
        normalize_episode_synopsis(&mut parsed, last_sub);
        validate_episode_synopsis(&parsed, cues)?;
        return Ok(parsed);
    }

    let req_body = serde_json::json!({
        "contents": [{ "parts": [{ "text": prompt }] }],
        "generationConfig": {
            "temperature": 0.35,
            "responseMimeType": "application/json"
        }
    })
    .to_string();

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    struct Handle(*mut c_void);
    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { WinHttpCloseHandle(self.0); }
            }
        }
    }

    let agent = to_wide("kiku-jp-immersion/0.1");
    let host = to_wide("generativelanguage.googleapis.com");
    let verb = to_wide("POST");
    let (path_str, hdr_str) = match auth {
        AiAuth::Bearer(tok) => (
            "/v1beta/models/gemini-3.5-flash:generateContent".to_string(),
            format!(
                "Content-Type: application/json\r\nAccept: application/json\r\nAuthorization: Bearer {}\r\n",
                tok.trim()
            ),
        ),
        AiAuth::ApiKey(key) => (
            format!("/v1beta/models/gemini-3.5-flash:generateContent?key={}", key.trim()),
            "Content-Type: application/json\r\nAccept: application/json\r\n".to_string(),
        ),
        AiAuth::GeminiCli(_) => unreachable!(),
    };
    let path = to_wide(&path_str);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err(format!("WinHttpOpen failed ({})", unsafe { GetLastError() }));
    }
    unsafe { WinHttpSetTimeouts(session.0, 10_000, 10_000, 30_000, 45_000); }

    let connect = Handle(unsafe {
        WinHttpConnect(session.0, host.as_ptr(), INTERNET_DEFAULT_HTTPS_PORT, 0)
    });
    if connect.0.is_null() {
        return Err(format!("WinHttpConnect failed ({})", unsafe { GetLastError() }));
    }

    let request = Handle(unsafe {
        WinHttpOpenRequest(
            connect.0,
            verb.as_ptr(),
            path.as_ptr(),
            null(),
            null(),
            null(),
            WINHTTP_FLAG_SECURE,
        )
    });
    if request.0.is_null() {
        return Err(format!("WinHttpOpenRequest failed ({})", unsafe { GetLastError() }));
    }

    let headers = to_wide(&hdr_str);
    let bytes = req_body.as_bytes();
    let ok = unsafe {
        WinHttpSendRequest(
            request.0,
            headers.as_ptr(),
            (headers.len() - 1) as u32,
            bytes.as_ptr() as *mut c_void,
            bytes.len() as u32,
            bytes.len() as u32,
            0,
        )
    };
    if ok == 0 {
        return Err(format!("Gemini request failed ({})", unsafe { GetLastError() }));
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err(format!("Gemini response failed ({})", unsafe { GetLastError() }));
    }

    let mut status: u32 = 0;
    let mut status_len: u32 = std::mem::size_of::<u32>() as u32;
    unsafe {
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            &mut status as *mut u32 as *mut c_void,
            &mut status_len,
            null_mut(),
        );
    }

    let mut resp_bytes = Vec::new();
    loop {
        let mut avail: u32 = 0;
        if unsafe { WinHttpQueryDataAvailable(request.0, &mut avail) } == 0 || avail == 0 {
            break;
        }
        let mut chunk = vec![0u8; avail as usize];
        let mut read: u32 = 0;
        if unsafe { WinHttpReadData(request.0, chunk.as_mut_ptr() as *mut c_void, avail, &mut read) } == 0
            || read == 0
        {
            break;
        }
        chunk.truncate(read as usize);
        resp_bytes.extend_from_slice(&chunk);
    }

    let resp_str = String::from_utf8_lossy(&resp_bytes).to_string();
    if status < 200 || status >= 300 {
        return Err(format!("Gemini API HTTP {}: {}", status, resp_str.chars().take(180).collect::<String>()));
    }

    let root: serde_json::Value =
        serde_json::from_str(&resp_str).map_err(|e| format!("Invalid Gemini JSON: {}", e))?;
    let text = root["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .ok_or_else(|| "Empty Gemini response".to_string())?;
    let clean = text
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    let mut parsed: EpisodeSynopsis =
        serde_json::from_str(clean).map_err(|e| format!("Failed parsing synopsis JSON: {}", e))?;
    parsed.ai_generated = true;
    parsed.series_title = series_title.to_string();
    normalize_episode_synopsis(&mut parsed, last_sub);
    validate_episode_synopsis(&parsed, cues)?;
    Ok(parsed)
}

#[cfg(not(windows))]
pub fn generate_ai_synopsis(
    auth: &AiAuth,
    series_title: &str,
    episode_title: &str,
    cues: &[SubtitleCue],
) -> Result<EpisodeSynopsis, String> {
    if cues.is_empty() {
        return Err("No subtitles available for this episode".into());
    }

    let (transcript, compacted) = build_compacted_transcript(cues, 120_000);
    let last_sub = effective_sub_runtime(cues);
    let last_ts = last_sub.round() as u64;

    let mut retry_note: Option<String> = None;
    let mut last_err = String::from("Trace generation failed");
    for attempt in 0..2 {
        let prompt = build_trace_prompt(
            series_title,
            episode_title,
            &transcript,
            compacted,
            last_ts,
            retry_note.as_deref(),
        );
        let payload = serde_json::json!({
            "contents": [{
                "role": "user",
                "parts": [{ "text": prompt }]
            }],
            "generationConfig": {
                "temperature": if attempt == 0 { 0.30 } else { 0.20 },
                "responseMimeType": "application/json"
            }
        });

        let root = crate::agent::gemini_generate_flash(auth, &payload)?;
        let text = root["candidates"][0]["content"]["parts"][0]["text"]
            .as_str()
            .ok_or_else(|| "Empty Gemini response".to_string())?;
        let clean = text
            .trim()
            .trim_start_matches("```json")
            .trim_start_matches("```")
            .trim_end_matches("```")
            .trim();

        let mut parsed: EpisodeSynopsis = match serde_json::from_str(clean) {
            Ok(p) => p,
            Err(e) => {
                last_err = format!("Failed parsing synopsis JSON: {}", e);
                retry_note = Some("Return strictly valid JSON with keys episode_summary, series_summary, beats.".into());
                continue;
            }
        };
        parsed.ai_generated = true;
        parsed.series_title = series_title.to_string();
        normalize_episode_synopsis(&mut parsed, last_sub);
        match validate_episode_synopsis(&parsed, cues) {
            Ok(()) => return Ok(parsed),
            Err(verr) => {
                last_err = verr.clone();
                retry_note = Some(format!(
                    "{}. Copy exact integer timestamps from [MM:SS|SSs] across the entire 0..{}s transcript with natural scene timing.",
                    verr, last_ts
                ));
            }
        }
    }
    Err(last_err)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_cues(max_sec: u64) -> Vec<SubtitleCue> {
        (0..=(max_sec / 10))
            .map(|i| SubtitleCue {
                start: (i * 10) as f64,
                end: (i * 10 + 4) as f64,
                text: format!("台詞 {}", i),
            })
            .collect()
    }

    #[test]
    fn test_validate_accepts_realistic_full_episode_trace() {
        let cues = mk_cues(1420);
        let syn = EpisodeSynopsis {
            episode_summary: "Summary".into(),
            series_summary: "Series".into(),
            series_title: "Test".into(),
            ai_generated: true,
            beats: vec![
                SceneBeat { start: 0.0, text: "Opening scene begins.".into() },
                SceneBeat { start: 84.0, text: "Characters meet at the gate.".into() },
                SceneBeat { start: 215.0, text: "A rival interrupts.".into() },
                SceneBeat { start: 412.0, text: "Training intensifies.".into() },
                SceneBeat { start: 670.0, text: "A secret is revealed.".into() },
                SceneBeat { start: 945.0, text: "The clash reaches its climax.".into() },
                SceneBeat { start: 1210.0, text: "Aftermath settles in.".into() },
                SceneBeat { start: 1380.0, text: "The episode closes on a vow.".into() },
            ],
        };
        assert!(validate_episode_synopsis(&syn, &cues).is_ok());
    }

    #[test]
    fn test_validate_rejects_past_end_timestamp_drift() {
        let cues = mk_cues(1467);
        let syn = EpisodeSynopsis {
            ai_generated: true,
            beats: vec![
                SceneBeat { start: 0.0, text: "Start".into() },
                SceneBeat { start: 511.0, text: "Mid".into() },
                SceneBeat { start: 1134.0, text: "Late".into() },
                SceneBeat { start: 1559.0, text: "Past end 1".into() },
                SceneBeat { start: 1957.0, text: "Past end 2".into() },
                SceneBeat { start: 2354.0, text: "Way past end".into() },
            ],
            ..Default::default()
        };
        let err = validate_episode_synopsis(&syn, &cues).unwrap_err();
        assert!(err.contains("past episode end"), "unexpected err: {}", err);
    }

    #[test]
    fn test_validate_rejects_half_episode_cutoff_and_uniform_steps() {
        let cues = mk_cues(1428);
        let short_syn = EpisodeSynopsis {
            ai_generated: true,
            beats: (0..12)
                .map(|i| SceneBeat {
                    start: (i * 52 + (i % 3) * 7) as f64,
                    text: format!("Beat {}", i),
                })
                .collect(),
            ..Default::default()
        };
        let err = validate_episode_synopsis(&short_syn, &cues).unwrap_err();
        assert!(err.contains("stops too early"), "unexpected err: {}", err);

        let uniform_syn = EpisodeSynopsis {
            ai_generated: true,
            beats: (0..43)
                .map(|i| SceneBeat {
                    start: (i * 30) as f64,
                    text: format!("Beat {}", i),
                })
                .collect(),
            ..Default::default()
        };
        let err2 = validate_episode_synopsis(&uniform_syn, &cues).unwrap_err();
        assert!(err2.contains("uniform-interval"), "unexpected err: {}", err2);
    }

    #[test]
    fn test_normalize_and_prune_orphans() {
        let mut syn = EpisodeSynopsis {
            ai_generated: true,
            beats: vec![
                SceneBeat { start: 120.0, text: "  Second   beat ".into() },
                SceneBeat { start: -0.2, text: "Opening".into() },
                SceneBeat { start: 121.0, text: "Richer second beat".into() },
                SceneBeat { start: 1445.0, text: "Closing beat".into() },
                SceneBeat { start: 50.0, text: "   ".into() },
            ],
            ..Default::default()
        };
        normalize_episode_synopsis(&mut syn, 1430.0);
        assert_eq!(syn.beats.len(), 3);
        assert_eq!(syn.beats[0].start, 0.0);
        assert_eq!(syn.beats[1].text, "Richer second beat");
        assert_eq!(syn.beats[2].start, 1430.0);

        let mut store = SynopsisStore::default();
        store.episodes.insert("erased/ep-01".into(), syn.clone());
        store.episodes.insert("steins-gate/ep-25".into(), syn.clone());
        store.episodes.insert("yt/abc123".into(), syn);
        let valid: std::collections::HashSet<String> = ["erased/ep-01".to_string()].into_iter().collect();
        let pruned = prune_orphan_anime_entries(&mut store, &valid);
        assert_eq!(pruned, 1);
        assert!(store.episodes.contains_key("erased/ep-01"));
        assert!(store.episodes.contains_key("yt/abc123"));
        assert!(!store.episodes.contains_key("steins-gate/ep-25"));
    }
}
