use std::collections::{BTreeMap, HashMap, HashSet};
#[cfg(test)]
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use crate::timeutil;

const MAX_RECENT_CUES: usize = 200;
const MAX_PASSIVE_DAYS: usize = 64;
const MAX_PASSIVE_SHOWS: usize = 32;
const MAX_BATCH_EVENTS: usize = 256;
const MAX_TRACKED_WORDS: usize = 50_000;
const MS_PER_DAY: f64 = 86_400_000.0;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WordAttentionRecord {
    #[serde(default)]
    pub passive_days: Vec<String>,
    #[serde(default)]
    pub passive_shows: Vec<String>,
    #[serde(default)]
    pub last_ep_key: String,
    #[serde(default)]
    pub lookup_count: u32,
    #[serde(default)]
    pub last_lookup_ms: u64,
    #[serde(default)]
    pub replay_count: u32,
    #[serde(default)]
    pub sus_score: f64,
    #[serde(default)]
    pub last_seen_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct ObservedCue {
    pub media_id: String,
    pub ep_key: String,
    pub sentence: String,
    #[serde(default)]
    pub words: Vec<String>,
    #[serde(default)]
    pub start_sec: f64,
    #[serde(default)]
    pub end_sec: f64,
    #[serde(default)]
    pub ts_ms: u64,
}

/// Additive log-odds deltas for a canonical word derived from attentive immersion telemetry
/// and Sango Poker bluff-suspicion priming.
///
/// Sign convention for callers (e.g. `KnowledgeModel::predict_continuum_prob`):
/// - `passive_delta >= 0.0`: ADD to log-odds (`+ passive_delta`)
/// - `lookup_delta >= 0.0`: SUBTRACT from log-odds (`- lookup_delta`)
/// - `sus_scrutiny in 0.0..=1.0`: suspicion level (already baked into `passive_delta` attenuation
///   and `lookup_delta` amplification, and exposed for UI/ranking badges).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AttentionLogitDelta {
    pub passive_delta: f64,
    pub lookup_delta: f64,
    pub sus_scrutiny: f64,
    pub attentive_days: usize,
    pub lookups: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct AttentionStore {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    updated_at_ms: u64,
    #[serde(default)]
    words: BTreeMap<String, WordAttentionRecord>,
    #[serde(default)]
    recent_cues: Vec<ObservedCue>,
}

fn io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

#[cfg(test)]
fn tmp_seq() -> u64 {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

fn sanitize_acct_id(acct_id: &str) -> String {
    let clean: String = acct_id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if clean.is_empty() {
        "default".to_string()
    } else {
        clean
    }
}

fn store_path(app_root: &Path, acct_id: &str) -> PathBuf {
    let safe = sanitize_acct_id(acct_id);
    app_root
        .join("profile")
        .join(format!("attention_{}.json", safe))
}

fn now_ms_u64() -> u64 {
    timeutil::now_unix_millis().max(0) as u64
}

fn ymd_from_ms(ts_ms: u64) -> String {
    let secs = (ts_ms / 1000) as i64;
    let days = secs.div_euclid(86_400);
    let (y, m, d) = timeutil::civil_from_days(days);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn load_store_checked_unlocked(app_root: &Path, acct_id: &str) -> Result<AttentionStore, String> {
    let p = store_path(app_root, acct_id);
    crate::vocab::load_json_checked::<AttentionStore>(&p)
        .map(|opt| opt.unwrap_or_default())
        .map_err(|e| format!("Corrupt attention store {}: {}", p.display(), e))
}

fn save_store_unlocked(
    app_root: &Path,
    acct_id: &str,
    store: &mut AttentionStore,
) -> Result<(), String> {
    store.version = 1;
    store.updated_at_ms = now_ms_u64();

    if store.words.len() > MAX_TRACKED_WORDS {
        let excess = store.words.len() - MAX_TRACKED_WORDS;
        let mut by_age: Vec<(u64, String)> = store
            .words
            .iter()
            .map(|(w, r)| (r.last_seen_ms, w.clone()))
            .collect();
        by_age.sort_by_key(|(ts, _)| *ts);
        for (_, w) in by_age.into_iter().take(excess) {
            store.words.remove(&w);
        }
    }
    if store.recent_cues.len() > MAX_RECENT_CUES {
        let drop_n = store.recent_cues.len() - MAX_RECENT_CUES;
        store.recent_cues.drain(0..drop_n);
    }

    let p = store_path(app_root, acct_id);
    crate::vocab::save_json_with_backup(&p, store)
        .map_err(|e| format!("save_json_with_backup failed for {}: {}", p.display(), e))
}

fn extract_event_words(ev: &serde_json::Value) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    if let Some(w) = ev.get("word").and_then(|v| v.as_str()) {
        let clean = w.trim();
        if !clean.is_empty() && clean.chars().count() <= 32 && seen.insert(clean.to_string()) {
            out.push(clean.to_string());
        }
    }
    if let Some(arr) = ev.get("words").and_then(|v| v.as_array()) {
        for item in arr.iter().take(40) {
            if let Some(w) = item.as_str() {
                let clean = w.trim();
                if !clean.is_empty()
                    && clean.chars().count() <= 32
                    && seen.insert(clean.to_string())
                {
                    out.push(clean.to_string());
                }
            }
        }
    }
    out
}

fn push_observed_cue(store: &mut AttentionStore, cue: ObservedCue) {
    let sent = cue.sentence.trim();
    if sent.is_empty() || sent.chars().count() > 260 {
        return;
    }
    if let Some(pos) = store
        .recent_cues
        .iter()
        .position(|c| c.ep_key == cue.ep_key && c.sentence == sent)
    {
        let mut existing = store.recent_cues.remove(pos);
        existing.ts_ms = existing.ts_ms.max(cue.ts_ms);
        if existing.words.is_empty() && !cue.words.is_empty() {
            existing.words = cue.words;
        }
        if existing.end_sec <= existing.start_sec && cue.end_sec > cue.start_sec {
            existing.start_sec = cue.start_sec;
            existing.end_sec = cue.end_sec;
        }
        store.recent_cues.push(existing);
    } else {
        store.recent_cues.push(cue);
    }
    if store.recent_cues.len() > MAX_RECENT_CUES {
        let drop_n = store.recent_cues.len() - MAX_RECENT_CUES;
        store.recent_cues.drain(0..drop_n);
    }
}

/// Ingests a batch of client attention telemetry events through the Anti-Zoning-Out Attention Gate.
///
/// Expected payload shapes:
/// - `{ "events": [ { kind, word?, words?, media_id, ep_key, active_playing, tab_visible, en_hidden, hover_ms, sentence, start_sec, end_sec, ts_ms }, ... ] }`
/// - or a bare JSON array `[ ... ]` / single event object `{ "kind": ... }`
///
/// Returns the number of accepted word-level behavioral updates.
pub fn ingest_telemetry_batch(
    app_root: &Path,
    acct_id: &str,
    payload: &serde_json::Value,
) -> Result<usize, String> {
    let events_slice: Vec<&serde_json::Value> = if let Some(arr) =
        payload.get("events").and_then(|v| v.as_array())
    {
        arr.iter().take(MAX_BATCH_EVENTS).collect()
    } else if let Some(arr) = payload.as_array() {
        arr.iter().take(MAX_BATCH_EVENTS).collect()
    } else if payload.is_object() && payload.get("kind").is_some() {
        vec![payload]
    } else {
        return Err("Expected JSON object with 'events' array".to_string());
    };

    if events_slice.is_empty() {
        return Ok(0);
    }

    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut store = load_store_checked_unlocked(app_root, acct_id)?;
    let fallback_now = now_ms_u64();
    let mut accepted: usize = 0;
    let mut dirty = false;

    for ev in events_slice {
        let kind = ev
            .get("kind")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        if kind != "exposure" && kind != "lookup" && kind != "replay" {
            continue;
        }

        let words = extract_event_words(ev);
        let media_id = ev
            .get("media_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .chars()
            .take(128)
            .collect::<String>();
        let raw_ep_key = ev
            .get("ep_key")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .chars()
            .take(160)
            .collect::<String>();
        let ep_key = if raw_ep_key.is_empty() {
            media_id.clone()
        } else {
            raw_ep_key
        };
        let active_playing = ev
            .get("active_playing")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let tab_visible = ev
            .get("tab_visible")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let en_hidden = ev
            .get("en_hidden")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let hover_ms = ev.get("hover_ms").and_then(|v| v.as_u64()).unwrap_or(0);
        let sentence = ev
            .get("sentence")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .chars()
            .take(260)
            .collect::<String>();
        let start_sec = ev
            .get("start_sec")
            .and_then(|v| v.as_f64())
            .filter(|x| x.is_finite() && *x >= 0.0)
            .unwrap_or(0.0);
        let end_sec = ev
            .get("end_sec")
            .and_then(|v| v.as_f64())
            .filter(|x| x.is_finite() && *x >= 0.0)
            .unwrap_or(start_sec);
        let ts_ms = ev
            .get("ts_ms")
            .and_then(|v| v.as_u64())
            .filter(|t| *t > 0)
            .unwrap_or(fallback_now);

        match kind.as_str() {
            "exposure" => {
                // Anti-Zoning-Out Attention Gate: reject unless actively playing, tab visible,
                // AND English subtitles are hidden/off!
                if !(active_playing && tab_visible && en_hidden) {
                    continue;
                }

                if !sentence.is_empty() {
                    push_observed_cue(
                        &mut store,
                        ObservedCue {
                            media_id: media_id.clone(),
                            ep_key: ep_key.clone(),
                            sentence: sentence.clone(),
                            words: words.clone(),
                            start_sec,
                            end_sec,
                            ts_ms,
                        },
                    );
                    dirty = true;
                }

                let ymd = ymd_from_ms(ts_ms);
                for w in &words {
                    let rec = store.words.entry(w.clone()).or_default();
                    // Cap passive exposure credit at <= 1 per episode per word!
                    if !ep_key.is_empty() && rec.last_ep_key == ep_key {
                        continue;
                    }
                    if !ep_key.is_empty() {
                        rec.last_ep_key = ep_key.clone();
                    }
                    if !rec.passive_days.iter().any(|d| d == &ymd) {
                        rec.passive_days.push(ymd.clone());
                        rec.passive_days.sort();
                        if rec.passive_days.len() > MAX_PASSIVE_DAYS {
                            let drop_n = rec.passive_days.len() - MAX_PASSIVE_DAYS;
                            rec.passive_days.drain(0..drop_n);
                        }
                    }
                    if !media_id.is_empty() && !rec.passive_shows.iter().any(|s| s == &media_id) {
                        if rec.passive_shows.len() >= MAX_PASSIVE_SHOWS {
                            rec.passive_shows.remove(0);
                        }
                        rec.passive_shows.push(media_id.clone());
                    }
                    rec.last_seen_ms = rec.last_seen_ms.max(ts_ms);
                    accepted += 1;
                    dirty = true;
                }
            }
            "lookup" => {
                // Dictionary lookups ALWAYS count immediately as strong negative evidence
                // (even if English subtitles are visible or playback is paused).
                if !sentence.is_empty() {
                    push_observed_cue(
                        &mut store,
                        ObservedCue {
                            media_id: media_id.clone(),
                            ep_key: ep_key.clone(),
                            sentence: sentence.clone(),
                            words: words.clone(),
                            start_sec,
                            end_sec,
                            ts_ms,
                        },
                    );
                    dirty = true;
                }
                let sus_bump = if hover_ms >= 2500 { 0.14 } else { 0.08 };
                for w in &words {
                    let rec = store.words.entry(w.clone()).or_default();
                    rec.lookup_count = rec.lookup_count.saturating_add(1);
                    rec.last_lookup_ms = rec.last_lookup_ms.max(ts_ms);
                    rec.last_seen_ms = rec.last_seen_ms.max(ts_ms);
                    rec.sus_score = (rec.sus_score + sus_bump).clamp(0.0, 1.0);
                    accepted += 1;
                    dirty = true;
                }
            }
            "replay" => {
                // Seeking back to replay a subtitle line ALWAYS counts immediately as scrutiny.
                if !sentence.is_empty() {
                    push_observed_cue(
                        &mut store,
                        ObservedCue {
                            media_id: media_id.clone(),
                            ep_key: ep_key.clone(),
                            sentence: sentence.clone(),
                            words: words.clone(),
                            start_sec,
                            end_sec,
                            ts_ms,
                        },
                    );
                    dirty = true;
                }
                for w in &words {
                    let rec = store.words.entry(w.clone()).or_default();
                    rec.replay_count = rec.replay_count.saturating_add(1);
                    rec.last_seen_ms = rec.last_seen_ms.max(ts_ms);
                    rec.sus_score = (rec.sus_score + 0.06).clamp(0.0, 1.0);
                    accepted += 1;
                    dirty = true;
                }
            }
            _ => {}
        }
    }

    if dirty {
        save_store_unlocked(app_root, acct_id, &mut store)?;
    }

    Ok(accepted)
}

/// Primes or updates a word's bluff-suspicion scrutiny score from Sango Poker.
///
/// `outcome`:
/// - `"dealt"`: primes `sus_score` from the card's `larp_pct` (`0..=100`)
/// - `"busted"`: caught bluff — spikes `sus_score` to `0.95`
/// - `"proved"`: verified knowledge — drops `sus_score` smoothly toward `0.10`
pub fn record_poker_sus(
    app_root: &Path,
    acct_id: &str,
    word: &str,
    larp_pct: u8,
    outcome: &str,
) {
    let clean_word = word.trim();
    if clean_word.is_empty() || acct_id.trim().is_empty() {
        return;
    }

    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut store = match load_store_checked_unlocked(app_root, acct_id) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("[attention] Refusing to overwrite corrupt store on poker_sus: {}", e);
            return;
        }
    };
    let now = now_ms_u64();
    let rec = store.words.entry(clean_word.to_string()).or_default();
    let larp_norm = (f64::from(larp_pct) / 100.0).clamp(0.0, 1.0);

    match outcome.trim().to_ascii_lowercase().as_str() {
        "dealt" => {
            // Prime suspicion proportionally to dealer larp_pct without downgrading a busted word.
            let primed = (larp_norm * 0.92).clamp(0.05, 0.90);
            rec.sus_score = rec.sus_score.max(primed).clamp(0.0, 1.0);
        }
        "busted" => {
            // Caught LARPing in Sango Poker: spike scrutiny to 0.95!
            rec.sus_score = rec.sus_score.max(0.95).clamp(0.0, 1.0);
        }
        "proved" => {
            // Proved knowledge under pressure: drop suspicion smoothly toward 0.10.
            let next = 0.10 + (rec.sus_score - 0.10).max(0.0) * 0.15;
            rec.sus_score = next.clamp(0.05, 0.25);
        }
        _ => return,
    }
    rec.last_seen_ms = rec.last_seen_ms.max(now);

    let _ = save_store_unlocked(app_root, acct_id, &mut store);
}

/// Applies a soft downward attention friction nudge to specificity-gated lexical anchor words
/// when the user explicitly marks a grammar point Unknown (`unseen` / `< 0.30`).
/// Respects verified Anki RWKV traces (never erases card state) and fails closed on corrupt disk files.
pub fn record_grammar_friction(
    app_root: &Path,
    acct_id: &str,
    words: &[String],
    now_ms: u64,
) -> Result<usize, String> {
    if acct_id.trim().is_empty() || words.is_empty() {
        return Ok(0);
    }
    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut store = load_store_checked_unlocked(app_root, acct_id)?;
    let eff_now = if now_ms > 0 { now_ms } else { now_ms_u64() };
    let mut touched = 0usize;

    for raw in words {
        let w = raw.trim();
        if w.is_empty() {
            continue;
        }
        let rec = store.words.entry(w.to_string()).or_default();
        rec.lookup_count = rec.lookup_count.saturating_add(1);
        rec.last_lookup_ms = rec.last_lookup_ms.max(eff_now);
        rec.last_seen_ms = rec.last_seen_ms.max(eff_now);
        // Gentle scrutiny lift (capped at 0.80 — never a full Poker bust)
        rec.sus_score = (rec.sus_score + 0.22).clamp(0.0, 0.80);
        touched += 1;
    }

    if touched > 0 {
        save_store_unlocked(app_root, acct_id, &mut store)?;
    }
    Ok(touched)
}

fn compute_record_delta(rec: &WordAttentionRecord, now_ms: u64) -> AttentionLogitDelta {
    let attentive_days = rec.passive_days.len();
    let distinct_shows = rec.passive_shows.len();
    let sus_scrutiny = rec.sus_score.clamp(0.0, 1.0);

    // 1. Half-Life time decay on passive attentive exposure
    let elapsed_days = if now_ms > rec.last_seen_ms && rec.last_seen_ms > 0 {
        (now_ms - rec.last_seen_ms) as f64 / MS_PER_DAY
    } else {
        0.0
    };
    let half_life_days = (14.0 + (attentive_days as f64) * 10.0).min(180.0);
    let passive_decay = 0.5_f64.powf(elapsed_days / half_life_days);

    // 2. Bounded spaced-day passive positive logit (+ small cross-show generalization bonus)
    let raw_day_gain = if attentive_days > 0 {
        1.45 * (1.0 - (-0.42 * (attentive_days as f64)).exp())
    } else {
        0.0
    };
    let show_bonus = if attentive_days > 0 && distinct_shows > 1 {
        ((distinct_shows - 1) as f64 * 0.12).min(0.30)
    } else {
        0.0
    };

    // High sus_scrutiny attenuates passive credit so suspected words must genuinely prove themselves.
    let passive_attenuation = if sus_scrutiny <= 0.25 {
        1.0
    } else {
        (1.0 - ((sus_scrutiny - 0.25) / 0.75) * 0.75).clamp(0.25, 1.0)
    };
    let passive_delta = ((raw_day_gain + show_bonus) * passive_decay * passive_attenuation)
        .clamp(0.0, 1.75);

    // 3. Strong negative evidence from dictionary lookups & subtitle replays, amplified by sus_scrutiny
    let lookup_elapsed_days = if now_ms > rec.last_lookup_ms && rec.last_lookup_ms > 0 {
        (now_ms - rec.last_lookup_ms) as f64 / MS_PER_DAY
    } else {
        0.0
    };
    let lookup_decay = 0.5_f64.powf(lookup_elapsed_days / 45.0).max(0.35);

    let base_lookup = if rec.lookup_count > 0 {
        (0.85 + 0.55 * f64::from(rec.lookup_count).ln_1p()) * lookup_decay
    } else {
        0.0
    };
    let base_replay = if rec.replay_count > 0 {
        (0.35 * f64::from(rec.replay_count).ln_1p()).min(1.10)
    } else {
        0.0
    };
    let scrutiny_amp = 1.0 + (sus_scrutiny - 0.30).max(0.0) * 0.85;
    let busted_penalty = if sus_scrutiny >= 0.90 { 0.65 } else { 0.0 };
    let lookup_delta = ((base_lookup + base_replay) * scrutiny_amp + busted_penalty).clamp(0.0, 4.0);

    AttentionLogitDelta {
        passive_delta,
        lookup_delta,
        sus_scrutiny,
        attentive_days,
        lookups: rec.lookup_count,
    }
}

/// Computes time-decayed log-odds deltas for all tracked words of `acct_id` at `now_ms`.
pub fn compute_word_deltas(
    app_root: &Path,
    acct_id: &str,
    now_ms: u64,
) -> HashMap<String, AttentionLogitDelta> {
    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    let store = match load_store_checked_unlocked(app_root, acct_id) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("[attention] {}", e);
            return HashMap::new();
        }
    };
    let eff_now = if now_ms > 0 { now_ms } else { now_ms_u64() };
    let mut out = HashMap::with_capacity(store.words.len());
    for (word, rec) in &store.words {
        out.insert(word.clone(), compute_record_delta(rec, eff_now));
    }
    out
}

/// Loads up to `200` most recent observed subtitle cues for `acct_id` (newest last).
pub fn load_recent_cues(app_root: &Path, acct_id: &str) -> Vec<ObservedCue> {
    let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
    match load_store_checked_unlocked(app_root, acct_id) {
        Ok(store) => store.recent_cues,
        Err(e) => {
            eprintln!("[attention] {}", e);
            Vec::new()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn make_temp_root(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "sango_attention_test_{}_{}_{}",
            tag,
            std::process::id(),
            tmp_seq()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rejects_en_visible_and_unattended_exposures() {
        let root = make_temp_root("en_gate");
        let base_ts: u64 = 1_735_689_600_000; // 2025-01-01T00:00:00Z

        let payload = json!({
            "events": [
                {
                    "kind": "exposure",
                    "word": "挑戦",
                    "media_id": "anime_1",
                    "ep_key": "anime_1/ep01",
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": false,
                    "sentence": "新しい挑戦が始まる",
                    "start_sec": 10.0,
                    "end_sec": 13.0,
                    "ts_ms": base_ts
                },
                {
                    "kind": "exposure",
                    "word": "挑戦",
                    "media_id": "anime_1",
                    "ep_key": "anime_1/ep02",
                    "active_playing": false,
                    "tab_visible": true,
                    "en_hidden": true,
                    "ts_ms": base_ts + 86_400_000
                },
                {
                    "kind": "exposure",
                    "word": "挑戦",
                    "media_id": "anime_1",
                    "ep_key": "anime_1/ep03",
                    "active_playing": true,
                    "tab_visible": false,
                    "en_hidden": true,
                    "ts_ms": base_ts + 172_800_000
                }
            ]
        });

        let accepted = ingest_telemetry_batch(&root, "tester", &payload).unwrap();
        assert_eq!(accepted, 0, "EN-visible / paused / hidden-tab exposures must be rejected");
        let deltas = compute_word_deltas(&root, "tester", base_ts + 200_000_000);
        assert!(!deltas.contains_key("挑戦"));
        assert!(load_recent_cues(&root, "tester").is_empty());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn caps_duplicate_same_episode_exposures_at_one() {
        let root = make_temp_root("ep_cap");
        let day1: u64 = 1_735_689_600_000; // 2025-01-01
        let day2: u64 = day1 + 86_400_000; // 2025-01-02

        let payload = json!({
            "events": [
                {
                    "kind": "exposure",
                    "word": "記憶",
                    "media_id": "show_a",
                    "ep_key": "show_a/ep01",
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": true,
                    "sentence": "記憶が戻った",
                    "start_sec": 5.0,
                    "end_sec": 7.5,
                    "ts_ms": day1
                },
                {
                    "kind": "exposure",
                    "word": "記憶",
                    "media_id": "show_a",
                    "ep_key": "show_a/ep01",
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": true,
                    "sentence": "その記憶は消えない",
                    "start_sec": 45.0,
                    "end_sec": 48.0,
                    "ts_ms": day1 + 60_000
                },
                {
                    "kind": "exposure",
                    "word": "記憶",
                    "media_id": "show_a",
                    "ep_key": "show_a/ep01",
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": true,
                    "ts_ms": day2
                }
            ]
        });

        let accepted = ingest_telemetry_batch(&root, "u1", &payload).unwrap();
        assert_eq!(accepted, 1, "Same ep_key must cap passive credit at 1");

        let deltas = compute_word_deltas(&root, "u1", day2);
        let d = deltas.get("記憶").expect("record exists");
        assert_eq!(d.attentive_days, 1);
        assert!(d.passive_delta > 0.3 && d.passive_delta < 0.7);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn multi_day_spacing_builds_bounded_positive_logit_with_half_life_decay() {
        let root = make_temp_root("spacing");
        let day0: u64 = 1_735_689_600_000;

        // Day 1
        ingest_telemetry_batch(
            &root,
            "u2",
            &json!({
                "events": [{
                    "kind": "exposure",
                    "word": "約束",
                    "media_id": "show_1",
                    "ep_key": "show_1/ep01",
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": true,
                    "ts_ms": day0
                }]
            }),
        )
        .unwrap();
        let d1 = compute_word_deltas(&root, "u2", day0)["約束"].passive_delta;

        // Days 2..5 across two shows
        let mut evs = Vec::new();
        for i in 1u64..=5 {
            evs.push(json!({
                "kind": "exposure",
                "word": "約束",
                "media_id": if i % 2 == 0 { "show_2" } else { "show_1" },
                "ep_key": format!("show/ep{:02}", i + 1),
                "active_playing": true,
                "tab_visible": true,
                "en_hidden": true,
                "ts_ms": day0 + i * 86_400_000
            }));
        }
        let acc = ingest_telemetry_batch(&root, "u2", &json!({ "events": evs })).unwrap();
        assert_eq!(acc, 5);

        let now_day5 = day0 + 5 * 86_400_000;
        let fresh = compute_word_deltas(&root, "u2", now_day5);
        let d6 = &fresh["約束"];
        assert_eq!(d6.attentive_days, 6);
        assert!(d6.passive_delta > d1, "Multi-day spacing must increase passive_delta");
        assert!(d6.passive_delta <= 1.75, "passive_delta must remain bounded");

        // Half-life decay after 90 days without seeing the word
        let decayed = compute_word_deltas(&root, "u2", now_day5 + 90 * 86_400_000);
        assert!(
            decayed["約束"].passive_delta < d6.passive_delta * 0.6,
            "Half-life decay should attenuate stale passive exposures"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn lookups_and_replays_drop_logit_sharply_even_with_en_visible() {
        let root = make_temp_root("lookups");
        let ts: u64 = 1_735_689_600_000;

        let payload = json!({
            "events": [
                {
                    "kind": "lookup",
                    "word": "矛盾",
                    "media_id": "yt_abc",
                    "ep_key": "yt/abc",
                    "active_playing": false,
                    "tab_visible": true,
                    "en_hidden": false,
                    "hover_ms": 3200,
                    "sentence": "そこには大きな矛盾がある",
                    "start_sec": 12.0,
                    "end_sec": 15.0,
                    "ts_ms": ts
                },
                {
                    "kind": "replay",
                    "word": "矛盾",
                    "media_id": "yt_abc",
                    "ep_key": "yt/abc",
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": false,
                    "ts_ms": ts + 2000
                }
            ]
        });

        let acc = ingest_telemetry_batch(&root, "u3", &payload).unwrap();
        assert_eq!(acc, 2);

        let deltas = compute_word_deltas(&root, "u3", ts + 5000);
        let d = &deltas["矛盾"];
        assert_eq!(d.lookups, 1);
        assert!(d.lookup_delta > 1.3, "Lookup + replay must produce sharp negative logit drop");
        assert!(d.sus_scrutiny > 0.15);
        assert_eq!(load_recent_cues(&root, "u3").len(), 1);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn poker_sus_priming_attenuates_passive_and_amplifies_lookup_drop() {
        let root = make_temp_root("poker_sus");
        let day0: u64 = 1_735_689_600_000;

        // Baseline: two identical words with identical exposures + 1 lookup
        for w in ["潔白", "疑惑"] {
            ingest_telemetry_batch(
                &root,
                "u4",
                &json!({
                    "events": [
                        {
                            "kind": "exposure",
                            "word": w,
                            "media_id": "s1",
                            "ep_key": "s1/e1",
                            "active_playing": true,
                            "tab_visible": true,
                            "en_hidden": true,
                            "ts_ms": day0
                        },
                        {
                            "kind": "exposure",
                            "word": w,
                            "media_id": "s1",
                            "ep_key": "s1/e2",
                            "active_playing": true,
                            "tab_visible": true,
                            "en_hidden": true,
                            "ts_ms": day0 + 86_400_000
                        },
                        {
                            "kind": "lookup",
                            "word": w,
                            "media_id": "s1",
                            "ep_key": "s1/e2",
                            "ts_ms": day0 + 86_400_000
                        }
                    ]
                }),
            )
            .unwrap();
        }

        // Prime "疑惑" as dealt high-sus (92%) then busted; prove "潔白"
        record_poker_sus(&root, "u4", "疑惑", 92, "dealt");
        let after_dealt = compute_word_deltas(&root, "u4", day0 + 86_400_000);
        assert!(after_dealt["疑惑"].sus_scrutiny >= 0.80);
        assert!(after_dealt["疑惑"].passive_delta < after_dealt["潔白"].passive_delta);
        assert!(after_dealt["疑惑"].lookup_delta > after_dealt["潔白"].lookup_delta);

        record_poker_sus(&root, "u4", "疑惑", 92, "busted");
        let after_busted = compute_word_deltas(&root, "u4", day0 + 86_400_000);
        assert!(after_busted["疑惑"].sus_scrutiny >= 0.95);
        assert!(after_busted["疑惑"].lookup_delta > after_dealt["疑惑"].lookup_delta);

        record_poker_sus(&root, "u4", "疑惑", 92, "proved");
        let after_proved = compute_word_deltas(&root, "u4", day0 + 86_400_000);
        assert!(after_proved["疑惑"].sus_scrutiny <= 0.25);
        assert!(after_proved["疑惑"].passive_delta > after_busted["疑惑"].passive_delta);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn recent_cues_ring_buffer_is_bounded_at_200() {
        let root = make_temp_root("ring");
        let ts: u64 = 1_735_689_600_000;
        let mut evs = Vec::new();
        for i in 0..240usize {
            evs.push(json!({
                "kind": "exposure",
                "word": "テスト",
                "media_id": "s1",
                "ep_key": format!("s1/e{}", i),
                "active_playing": true,
                "tab_visible": true,
                "en_hidden": true,
                "sentence": format!("これは文番号{}です", i),
                "start_sec": i as f64,
                "end_sec": (i + 2) as f64,
                "ts_ms": ts + (i as u64) * 1000
            }));
        }
        ingest_telemetry_batch(&root, "u5", &json!({ "events": evs })).unwrap();
        let cues = load_recent_cues(&root, "u5");
        assert_eq!(cues.len(), MAX_RECENT_CUES);
        assert!(cues.last().unwrap().sentence.contains("239"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn corrupt_store_fails_closed_and_refuses_overwrite() {
        let root = make_temp_root("corrupt_fail_closed");
        let p = store_path(&root, "u_corrupt");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, "{corrupt_attention_json").unwrap();

        let payload = json!({
            "events": [{
                "kind": "lookup",
                "word": "矛盾",
                "media_id": "s1",
                "ep_key": "s1/e1",
                "ts_ms": 1_735_689_600_000u64
            }]
        });
        assert!(
            ingest_telemetry_batch(&root, "u_corrupt", &payload).is_err(),
            "ingest_telemetry_batch must fail closed on corrupt disk store"
        );
        assert_eq!(
            fs::read_to_string(&p).unwrap(),
            "{corrupt_attention_json",
            "corrupt primary file must NOT be overwritten"
        );

        record_poker_sus(&root, "u_corrupt", "矛盾", 95, "busted");
        assert_eq!(
            fs::read_to_string(&p).unwrap(),
            "{corrupt_attention_json",
            "record_poker_sus must NOT overwrite corrupt file"
        );

        // Verify .bak recovery when primary is corrupt
        let ts = 1_735_689_600_000u64;
        ingest_telemetry_batch(
            &root,
            "u_bak",
            &json!({ "events": [{ "kind": "lookup", "word": "約束", "media_id": "s1", "ep_key": "s1/e1", "ts_ms": ts }] }),
        )
        .unwrap();
        ingest_telemetry_batch(
            &root,
            "u_bak",
            &json!({ "events": [{ "kind": "lookup", "word": "記憶", "media_id": "s1", "ep_key": "s1/e2", "ts_ms": ts + 1000 }] }),
        )
        .unwrap();
        let bak = crate::vocab::backup_path_for(&store_path(&root, "u_bak"));
        assert!(bak.exists(), ".bak should be created after second save");

        fs::write(store_path(&root, "u_bak"), "{{truncated").unwrap();
        ingest_telemetry_batch(
            &root,
            "u_bak",
            &json!({ "events": [{ "kind": "lookup", "word": "挑戦", "media_id": "s1", "ep_key": "s1/e3", "ts_ms": ts + 2000 }] }),
        )
        .unwrap();
        let deltas = compute_word_deltas(&root, "u_bak", ts + 3000);
        assert!(deltas.contains_key("約束"), "must recover prior word from .bak");
        assert!(deltas.contains_key("挑戦"), "must persist newly ingested word");

        let _ = fs::remove_dir_all(&root);
    }
}
