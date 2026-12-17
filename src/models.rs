use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtCustomTab {
    pub id: String,
    pub label: String,
    pub query: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtWatchLaterItem {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub channel: String,
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub channel_pfp: String,
    #[serde(default)]
    pub duration: String,
    #[serde(default)]
    pub duration_secs: u64,
    #[serde(default)]
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtSubscription {
    pub channel_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub pfp: String,
    #[serde(default)]
    pub subscribed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YtBlockedChannel {
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub blocked_at: String,
}

fn default_anki_url() -> String {
    "http://127.0.0.1:8765".to_string()
}
fn default_anki_deck() -> String {
    "Sango::Mining".to_string()
}
fn default_anki_note_type() -> String {
    "Sango Mining".to_string()
}
fn default_true() -> bool {
    true
}
fn default_anki_tags() -> Vec<String> {
    vec!["sango".to_string()]
}
fn default_mono_mode() -> String {
    "auto".to_string()
}
fn default_maturity_days() -> u32 {
    21
}
fn default_autopilot_max_daily() -> u32 {
    10
}
fn default_sub_font_family() -> String {
    "gothic".to_string()
}
fn default_sub_font_weight() -> u16 {
    500
}
fn default_sub_satin_depth() -> u8 {
    82
}
fn default_sub_satin_spread() -> u8 {
    24
}
fn default_sub_stroke_size() -> f32 {
    1.2
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AnkiConfig {
    #[serde(default = "default_anki_url")]
    pub url: String,
    #[serde(default = "default_anki_deck")]
    pub deck: String,
    #[serde(default = "default_anki_note_type")]
    pub note_type: String,
    #[serde(default)]
    pub field_map: BTreeMap<String, String>,
    #[serde(default = "default_true")]
    pub auto_send: bool,
    #[serde(default)]
    pub stay_in_video: bool,
    #[serde(default = "default_anki_tags")]
    pub tags: Vec<String>,
    /// Monolingual card definition mode: "auto" (per-card readiness detection), "always", or "manual"
    #[serde(default = "default_mono_mode")]
    pub mono_mode: String,
    /// Interval in days at which an Anki card is considered mature and promoted to Known (standard Anki = 21d)
    #[serde(default = "default_maturity_days")]
    pub maturity_days: u32,
    /// Automatically mark mined/Anki target words as Learning and graduate mature cards to Known
    #[serde(default = "default_true")]
    pub auto_sync_vocab: bool,
    /// Optional explicit list of Anki decks to track for Learning/Mature vocab sync (empty = auto-detect JP & Sango decks)
    #[serde(default)]
    pub tracked_decks: Vec<String>,
    /// Default card front modality: "reading" (sentence/text front), "audio" (listening front), or "random"
    #[serde(default = "default_card_mode")]
    pub card_mode: String,
    /// Percentage (0..=100) of newly created cards that roll as Audio cards when card_mode == "random"
    #[serde(default = "default_audio_card_ratio")]
    pub audio_card_ratio: u8,
    /// Default card scope: "sentence" (sentence front) or "vocab" (target word front)
    #[serde(default = "default_card_scope")]
    pub card_scope: String,
    /// Automatically include English target sentence translation (from EN anime subs or AI fallback) on mined cards
    #[serde(default)]
    pub include_translation: bool,
}

fn default_card_mode() -> String { "reading".to_string() }
fn default_audio_card_ratio() -> u8 { 50 }
fn default_card_scope() -> String { "sentence".to_string() }

impl Default for AnkiConfig {
    fn default() -> Self {
        Self {
            url: default_anki_url(),
            deck: default_anki_deck(),
            note_type: default_anki_note_type(),
            field_map: BTreeMap::new(),
            auto_send: true,
            stay_in_video: false,
            tags: default_anki_tags(),
            mono_mode: default_mono_mode(),
            maturity_days: default_maturity_days(),
            auto_sync_vocab: true,
            tracked_decks: Vec::new(),
            card_mode: default_card_mode(),
            audio_card_ratio: default_audio_card_ratio(),
            card_scope: default_card_scope(),
            include_translation: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct UserPrefs {
    pub t1_highlight: bool,
    pub purple_guess: bool,
    #[serde(default = "default_true")]
    pub show_learning_hl: bool,
    pub cue_sounds: bool,
    pub auto_pause_lookup: bool,
    pub auto_scroll: bool,
    pub reveal_all_lines: bool,
    pub dim_past_lines: bool,
    pub show_unknown_underlines: bool,
    #[serde(default = "default_true")]
    pub show_grammar_underlines: bool,
    #[serde(default = "default_true")]
    pub show_furigana: bool,
    #[serde(default)]
    pub hide_annotations: bool,
    #[serde(default = "default_true")]
    pub show_trace: bool,
    #[serde(default = "default_true")]
    pub contextual_dict: bool,
    #[serde(default = "default_true")]
    pub hl_star_1: bool,
    #[serde(default = "default_true")]
    pub hl_star_2: bool,
    #[serde(default = "default_true")]
    pub hl_star_3: bool,
    #[serde(default = "default_true")]
    pub hl_star_4: bool,
    #[serde(default = "default_true")]
    pub hl_star_5: bool,
    #[serde(default = "default_true")]
    pub yt_fresh_mixup: bool,
    #[serde(default = "default_true")]
    pub liquid_glass: bool,
    #[serde(default)]
    pub rounded_edges: bool,
    pub sub_font_size: u16,
    #[serde(default = "default_sub_font_family")]
    pub sub_font_family: String,
    #[serde(default = "default_sub_font_weight")]
    pub sub_font_weight: u16,
    #[serde(default = "default_true")]
    pub sub_satin_on: bool,
    #[serde(default = "default_sub_satin_depth")]
    pub sub_satin_depth: u8,
    #[serde(default = "default_sub_satin_spread")]
    pub sub_satin_spread: u8,
    #[serde(default)]
    pub sub_stroke_on: bool,
    #[serde(default = "default_sub_stroke_size")]
    pub sub_stroke_size: f32,
    #[serde(default)]
    pub sub_height_pct: u8,
    #[serde(default)]
    pub sub_mode_prefs: std::collections::HashMap<String, serde_json::Value>,
    pub default_audio_only: bool,
    pub theme: String,
    #[serde(default)]
    pub arena_dev: Option<serde_json::Value>,
    #[serde(default)]
    pub ignored_anki_decks: Vec<String>,
}

impl Default for UserPrefs {
    fn default() -> Self {
        Self {
            t1_highlight: true,
            purple_guess: true,
            show_learning_hl: true,
            cue_sounds: true,
            auto_pause_lookup: true,
            auto_scroll: true,
            reveal_all_lines: false,
            dim_past_lines: true,
            show_unknown_underlines: true,
            show_grammar_underlines: true,
            show_furigana: true,
            hide_annotations: false,
            show_trace: true,
            contextual_dict: true,
            hl_star_1: true,
            hl_star_2: true,
            hl_star_3: true,
            hl_star_4: true,
            hl_star_5: true,
            yt_fresh_mixup: true,
            liquid_glass: true,
            rounded_edges: false,
            sub_font_size: 20,
            sub_font_family: default_sub_font_family(),
            sub_font_weight: default_sub_font_weight(),
            sub_satin_on: true,
            sub_satin_depth: default_sub_satin_depth(),
            sub_satin_spread: default_sub_satin_spread(),
            sub_stroke_on: false,
            sub_stroke_size: default_sub_stroke_size(),
            sub_height_pct: 0,
            sub_mode_prefs: std::collections::HashMap::new(),
            default_audio_only: false,
            theme: "washi".to_string(),
            arena_dev: None,
            ignored_anki_decks: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountRecord {
    pub id: String,
    pub username: String,
    pub display_name: String,
    #[serde(default = "default_avatar_color")]
    pub avatar_color: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub background_url: String,
    #[serde(default)]
    pub pin_hash: String,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub onboarded: bool,
}

fn default_avatar_color() -> String {
    "#F59E0B".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublicAccount {
    pub id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_color: String,
    #[serde(default)]
    pub avatar_url: String,
    #[serde(default)]
    pub background_url: String,
    pub has_pin: bool,
    pub onboarded: bool,
    #[serde(default)]
    pub known_count: usize,
    #[serde(default)]
    pub daily_known: BTreeMap<String, usize>,
    #[serde(default)]
    pub recent_daily_mins: BTreeMap<String, f64>,
}

impl From<&AccountRecord> for PublicAccount {
    fn from(a: &AccountRecord) -> Self {
        Self {
            id: a.id.clone(),
            username: a.username.clone(),
            display_name: a.display_name.clone(),
            avatar_color: a.avatar_color.clone(),
            avatar_url: a.avatar_url.clone(),
            background_url: a.background_url.clone(),
            has_pin: !a.pin_hash.is_empty(),
            onboarded: a.onboarded,
            known_count: 0,
            daily_known: BTreeMap::new(),
            recent_daily_mins: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AccountsStore {
    #[serde(default)]
    pub active_account_id: String,
    #[serde(default)]
    pub accounts: Vec<AccountRecord>,
}

fn default_tracking_mode() -> String {
    "builtin".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct YtOAuthTaste {
    #[serde(default)]
    pub liked_video_ids: Vec<String>,
    #[serde(default)]
    pub liked_channel_ids: Vec<String>,
    #[serde(default)]
    pub taste_keywords: Vec<String>,
    #[serde(default)]
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct YtTasteProfile {
    /// Channel ID -> learned affinity score (-3.0..+6.0) from deep watches, mined cards, & "More like this"
    #[serde(default)]
    pub boosted_channels: std::collections::HashMap<String, f32>,
    /// Genre/category slug -> learned affinity score
    #[serde(default)]
    pub boosted_categories: std::collections::HashMap<String, f32>,
    /// Learned Japanese keywords from completed videos, mined cards, & "More like this" (capped at 48)
    #[serde(default)]
    pub boosted_keywords: Vec<String>,
    /// Video IDs dismissed via "Not interested" (capped at 400)
    #[serde(default)]
    pub dismissed_video_ids: Vec<String>,
    /// Video ID -> max watch completion ratio (0.0..1.0)
    #[serde(default)]
    pub watch_signals: std::collections::HashMap<String, f32>,
    /// User-pinned favorite genres (e.g. ["essays", "vlog", "gaming"])
    #[serde(default)]
    pub favorite_genres: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AutopilotConfig {
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Per-user adjustable daily card cap (0..=50)
    #[serde(default = "default_autopilot_max_daily")]
    pub max_daily_cards: u32,
    /// Allow automatic Unknown <-> Learning <-> Known continuum shifts
    #[serde(default = "default_true")]
    pub auto_transitions: bool,
}

impl Default for AutopilotConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            max_daily_cards: default_autopilot_max_daily(),
            auto_transitions: true,
        }
    }
}

impl AutopilotConfig {
    pub fn clamped(&self) -> Self {
        Self {
            enabled: self.enabled,
            max_daily_cards: self.max_daily_cards.min(50),
            auto_transitions: self.auto_transitions,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutopilotCandidate {
    pub word: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub gloss: String,
    pub prob: f64,
    #[serde(default)]
    pub freq_rank: Option<u32>,
    #[serde(default)]
    pub sus_primed: bool,
    #[serde(default)]
    pub reason: String,
    pub sentence: String,
    #[serde(default)]
    pub media_id: String,
    #[serde(default)]
    pub ep_key: String,
    #[serde(default)]
    pub start_sec: f64,
    #[serde(default)]
    pub end_sec: f64,
    pub score: f64,
    #[serde(default)]
    pub show_title: String,
    #[serde(default)]
    pub ep_label: String,
    #[serde(default)]
    pub pitch: Vec<String>,
    #[serde(default)]
    pub pitch_nums: Vec<u32>,
    #[serde(default)]
    pub en_translation: String,
    #[serde(default)]
    pub frame_url: String,
    #[serde(default)]
    pub audio_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub toggl_api_token: String,
    #[serde(default)]
    pub gemini_api_key: String,
    #[serde(default)]
    pub cloud_sync_url: String,
    #[serde(default)]
    pub yt_tabs: Vec<YtCustomTab>,
    #[serde(default)]
    pub yt_watch_later: Vec<YtWatchLaterItem>,
    #[serde(default)]
    pub yt_subscriptions: Vec<YtSubscription>,
    #[serde(default)]
    pub yt_blocked_channels: Vec<YtBlockedChannel>,
    #[serde(default)]
    pub yt_oauth_taste: YtOAuthTaste,
    #[serde(default)]
    pub yt_taste: YtTasteProfile,
    #[serde(default)]
    pub anki: AnkiConfig,
    #[serde(default)]
    pub autopilot: AutopilotConfig,
    #[serde(default)]
    pub dm_auto_share_to: Vec<String>,
    #[serde(default = "default_tracking_mode")]
    pub tracking_mode: String, // "builtin" | "toggl"
    #[serde(default)]
    pub onboarded: bool,
    #[serde(default)]
    pub prefs: UserPrefs,
    pub toggl_workspace_id: Option<i64>,
    pub toggl_workspace_name: String,
    pub toggl_project_id: Option<i64>,
    pub toggl_project_name: String,
    pub toggl_tags: Vec<String>,
    pub toggl_tag_anime: bool,
    pub toggl_auto_sync: bool,
    pub toggl_min_seconds: u64,
    pub description_template: String,
    pub daily_goal_minutes: u32,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            toggl_api_token: String::new(),
            gemini_api_key: String::new(),
            cloud_sync_url: String::new(),
            yt_tabs: Vec::new(),
            yt_watch_later: Vec::new(),
            yt_subscriptions: Vec::new(),
            yt_blocked_channels: Vec::new(),
            yt_oauth_taste: YtOAuthTaste::default(),
            yt_taste: YtTasteProfile::default(),
            anki: AnkiConfig::default(),
            autopilot: AutopilotConfig::default(),
            dm_auto_share_to: Vec::new(),
            tracking_mode: "builtin".into(),
            onboarded: false,
            prefs: UserPrefs::default(),
            toggl_workspace_id: None,
            toggl_workspace_name: String::new(),
            toggl_project_id: None,
            toggl_project_name: String::new(),
            toggl_tags: vec!["japanese".into(), "immersion".into()],
            toggl_tag_anime: true,
            toggl_auto_sync: true,
            toggl_min_seconds: 5,
            description_template: "{anime} — {episode}".into(),
            daily_goal_minutes: 60,
        }
    }
}

fn default_season_one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Episode {
    pub id: String,
    #[serde(default = "default_season_one")]
    pub season: u32,
    pub number: u32,
    pub title: String,
    pub jp_title: String,
    pub filename: Option<String>,
    pub file_size: u64,
    pub duration_secs: Option<u64>,
    pub available: bool,
    pub has_subtitles: bool,
    pub subtitle_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnimeSeries {
    pub id: String,
    pub title: String,
    pub jp_title: String,
    pub subtitle: String,
    #[serde(default = "default_media_type")]
    pub media_type: String,
    #[serde(default)]
    pub source_db: String,
    #[serde(default)]
    pub imdb_id: String,
    #[serde(default)]
    pub year: Option<u32>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub genres: Vec<String>,
    pub accent: String,
    pub has_cover: bool,
    pub cover_file: Option<String>,
    pub folder_path: String,
    pub episodes: Vec<Episode>,
}

fn default_media_type() -> String {
    "anime".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardWordDef {
    pub word: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub pitch: Vec<String>,
    #[serde(default)]
    pub pos: String,
    #[serde(default)]
    pub meaning: String,
    #[serde(default)]
    pub is_monolingual: bool,
    #[serde(default)]
    pub mono_comp_pct: u8,
    #[serde(default)]
    pub english_fallback: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MingoCard {
    pub id: String,
    pub created_at: String,
    pub source_kind: String,
    #[serde(default)]
    pub source_id: String,
    #[serde(default)]
    pub source_title: String,
    #[serde(default)]
    pub episode_id: String,
    #[serde(default)]
    pub start_secs: f64,
    #[serde(default)]
    pub end_secs: f64,
    pub sentence: String,
    #[serde(default)]
    pub sentence_translation: String,
    #[serde(default)]
    pub target_word: String,
    #[serde(default)]
    pub target_reading: String,
    #[serde(default)]
    pub target_pitch: Vec<String>,
    #[serde(default)]
    pub definitions: Vec<CardWordDef>,
    #[serde(default)]
    pub image_url: String,
    #[serde(default)]
    pub card_art_url: String,
    #[serde(default)]
    pub audio_url: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub anki_synced: bool,
    #[serde(default)]
    pub anki_note_id: Option<i64>,
    #[serde(default)]
    pub anki_interval_days: u32,
    #[serde(default)]
    pub anki_reps: u32,
    #[serde(default)]
    pub anki_lapses: u32,
    #[serde(default)]
    pub anki_mature: bool,
    #[serde(default)]
    pub anki_audio_needs_patch: bool,
    /// "reading" | "audio"
    #[serde(default = "default_card_mode")]
    pub card_mode: String,
    /// "sentence" | "vocab"
    #[serde(default = "default_card_scope")]
    pub card_scope: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UserPresence {
    pub account_id: String,
    #[serde(default)]
    pub activity: String, // "watching" | "listening" | "mining" | "calibrating" | "online"
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub source_kind: String, // "anime" | "youtube" | ""
    #[serde(default)]
    pub source_id: String,
    #[serde(default)]
    pub episode_id: String,
    #[serde(default)]
    pub updated_unix: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmContentShare {
    pub kind: String, // "anime" | "youtube"
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub episode_id: String,
    #[serde(default)]
    pub thumb_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmWordShare {
    pub word: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub pitch: Vec<String>,
    #[serde(default)]
    pub meaning: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmGrammarShare {
    pub id: String,
    pub pattern: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub meaning: String,
    #[serde(default)]
    pub jlpt: String,
    #[serde(default)]
    pub structure: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmWordGameItem {
    pub word: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub pitch: Vec<String>,
    #[serde(default)]
    pub meaning: String,
    #[serde(default)]
    pub checked_by: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmWordGame {
    pub title: String,
    pub items: Vec<DmWordGameItem>,
    #[serde(default)]
    pub turn_owner: String,
    #[serde(default)]
    pub submitted_by: Vec<String>,
    #[serde(default)]
    pub phase: String,          // "" (legacy) | "invite" | "playing" | "finished" | "declined"
    #[serde(default)]
    pub duration_secs: u64,     // per-turn timer (30 | 45 | 60)
    #[serde(default)]
    pub started_at_unix: u64,   // 0 until active turn_owner begins their turn
    #[serde(default)]
    pub joined_by: Vec<String>,
    #[serde(default)]
    pub winner_id: String,      // "" = tie, else winning account id
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmDrawStroke {
    pub color: String,
    #[serde(default)]
    pub size: u8,
    /// Flattened normalized coords [x0, y0, x1, y1, ...] in 0..1000 space
    #[serde(default)]
    pub pts: Vec<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmDrawGuess {
    pub from_account: String,
    pub text: String,
    #[serde(default)]
    pub correct: bool,
    #[serde(default)]
    pub at_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmDrawRoundSummary {
    pub round_num: u32,
    pub drawer_id: String,
    pub guesser_id: String,
    pub word: String,
    pub reading: String,
    pub meaning: String,
    pub solved: bool,
    pub guesser_pts: u32,
    pub drawer_pts: u32,
    #[serde(default)]
    pub strokes: Vec<DmDrawStroke>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmDrawGame {
    pub phase: String, // "invite" | "drawing" | "guessing" | "round_over" | "finished" | "declined"
    #[serde(default)]
    pub round_num: u32,
    #[serde(default)]
    pub total_rounds: u32,
    pub drawer_id: String,
    pub guesser_id: String,
    #[serde(default)]
    pub turn_owner: String,
    #[serde(default)]
    pub duration_secs: u64,
    #[serde(default)]
    pub guess_duration_secs: u64,
    #[serde(default)]
    pub started_at_unix: u64,
    #[serde(default)]
    pub secret_word: String,
    #[serde(default)]
    pub secret_reading: String,
    #[serde(default)]
    pub secret_meaning: String,
    #[serde(default)]
    pub hint_len: usize,
    #[serde(default)]
    pub hint_first: String,
    #[serde(default)]
    pub strokes: Vec<DmDrawStroke>,
    #[serde(default)]
    pub guesses: Vec<DmDrawGuess>,
    #[serde(default)]
    pub max_guesses: u32,
    #[serde(default)]
    pub scores: std::collections::HashMap<String, u32>,
    #[serde(default)]
    pub used_words: Vec<String>,
    #[serde(default)]
    pub history: Vec<DmDrawRoundSummary>,
    #[serde(default)]
    pub winner_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmPokerAnswer {
    /// Chosen index 0..3, or -1 if folded / timed out
    pub choice_idx: i32,
    #[serde(default)]
    pub correct: bool,
    #[serde(default)]
    pub folded: bool,
    #[serde(default)]
    pub timed_out: bool,
    #[serde(default)]
    pub elapsed_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmPokerCard {
    pub word: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub meaning: String,
    #[serde(default)]
    pub choices: Vec<String>,
    /// True answer index in `choices` (stripped by sanitizer until player answers or showdown)
    #[serde(default)]
    pub correct_idx: i32,
    /// JPDB frequency rank (0 if unlisted/ultra-rare)
    #[serde(default)]
    pub freq_rank: u32,
    /// Inverted Empirical-Bayes Purple Highlight score (0..100, higher = more likely LARP!)
    #[serde(default)]
    pub larp_pct: u8,
    /// "shared" | account_id of who originally claimed it known
    #[serde(default)]
    pub claim_scope: String,
    /// Dealer's suspicion badge, e.g. "HIGH SUS" | "SHARED CLAIM" | "RARE KANJI" | "NO ANKI CARD"
    #[serde(default)]
    pub sus_tag: String,
    /// Card suit aesthetic: "spade" | "heart" | "diamond" | "club"
    #[serde(default)]
    pub suit: String,
    /// Card rank label aesthetic: "A" | "K" | "Q" | "J" | "10" | "9" | "8"
    #[serde(default)]
    pub card_rank: String,
    /// Per-account answers (opponent's answers hidden until card resolves)
    #[serde(default)]
    pub answers: std::collections::HashMap<String, DmPokerAnswer>,
    /// Account ids that have locked an answer for this card (safe to show live without leaking choice!)
    #[serde(default)]
    pub locked_players: Vec<String>,
    /// Outcome after round reveal: "" | "steal" | "verified" | "double_larp"
    #[serde(default)]
    pub outcome: String,
    /// Account id of the stealer if outcome == "steal"
    #[serde(default)]
    pub stolen_by: String,
    /// Account ids whose word was demoted from Known -> Learning
    #[serde(default)]
    pub demoted_accounts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmPokerGame {
    /// "invite" | "playing" | "reveal" | "finished" | "declined"
    pub phase: String,
    #[serde(default)]
    pub turn_owner: String,
    #[serde(default)]
    pub per_card_secs: u64,
    #[serde(default)]
    pub card_count: usize,
    /// Index of the current simultaneous round (0..cards.len())
    #[serde(default)]
    pub current_card_idx: usize,
    /// Unix timestamp when the current round's answer clock starts (may be +2..+3s in future for 3-2-1 deal countdown)
    #[serde(default)]
    pub card_started_at_unix: u64,
    /// Unix timestamp when the between-round reveal started (auto-advances after 4s)
    #[serde(default)]
    pub reveal_started_at_unix: u64,
    #[serde(default)]
    pub completed_by: Vec<String>,
    #[serde(default)]
    pub cards: Vec<DmPokerCard>,
    #[serde(default)]
    pub dealer_line: String,
    #[serde(default)]
    pub steals: std::collections::HashMap<String, u32>,
    #[serde(default)]
    pub correct_counts: std::collections::HashMap<String, u32>,
    #[serde(default)]
    pub larp_counts: std::collections::HashMap<String, u32>,
    #[serde(default)]
    pub winner_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmMessage {
    pub id: String,
    pub from_account: String,
    pub to_account: String,
    pub created_at: String,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub card: Option<MingoCard>,
    #[serde(default)]
    pub content: Option<DmContentShare>,
    #[serde(default)]
    pub word: Option<DmWordShare>,
    #[serde(default)]
    pub grammar: Option<DmGrammarShare>,
    #[serde(default)]
    pub game: Option<DmWordGame>,
    #[serde(default)]
    pub draw_game: Option<DmDrawGame>,
    #[serde(default)]
    pub poker_game: Option<DmPokerGame>,
    #[serde(default)]
    pub read: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistItem {
    pub anime_id: String,
    pub episode_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub description: String,
    pub items: Vec<PlaylistItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    pub id: String,
    pub anime_id: String,
    pub anime_title: String,
    pub episode_id: String,
    pub episode_title: String,
    pub playlist_id: Option<String>,
    pub playlist_name: Option<String>,
    pub started_at: String,
    pub ended_at: String,
    pub duration_secs: u64,
    pub toggl_entry_id: Option<i64>,
    pub toggl_synced: bool,
    pub toggl_error: Option<String>,
    #[serde(default)]
    pub words_looked_up: u32,
    #[serde(default)]
    pub words_marked_known: u32,
    #[serde(default)]
    pub looked_up_words: Vec<String>,
    #[serde(default)]
    pub learning_words: Vec<String>,
    #[serde(default)]
    pub known_words: Vec<String>,
    /// Stable logical session ID shared across chunks split by Toggl sync or midnight (SG-021).
    #[serde(default)]
    pub session_id: Option<String>,
    /// Display names of co-watching Couch Party friends who shared this immersion session.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub party_with: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActiveSession {
    pub id: String,
    pub anime_id: String,
    pub anime_title: String,
    pub episode_id: String,
    pub episode_title: String,
    pub playlist_id: Option<String>,
    pub playlist_name: Option<String>,
    pub started_at: String,
    pub toggl_entry_id: Option<i64>,
    pub toggl_workspace_id: Option<i64>,
    pub toggl_live: bool,
    pub toggl_error: Option<String>,
    #[serde(default)]
    pub words_looked_up: u32,
    #[serde(default)]
    pub words_marked_known: u32,
    #[serde(default)]
    pub looked_up_words: Vec<String>,
    #[serde(default)]
    pub learning_words: Vec<String>,
    #[serde(default)]
    pub known_words: Vec<String>,
    /// Uncommitted seconds accumulated across sub-minimum checkpoints for this logical session (SG-020).
    #[serde(default)]
    pub pending_secs: u64,
    /// Earliest start timestamp of the currently uncommitted pending tail (SG-020).
    #[serde(default)]
    pub pending_started_at: Option<String>,
    /// Total seconds already committed to history rows for this logical session (SG-020).
    #[serde(default)]
    pub committed_secs: u64,
    /// Monotonic chunk counter for allocating unique history row IDs on sync/midnight splits (SG-021).
    #[serde(default)]
    pub chunk_seq: u32,
    /// Highest committed `checkpoint_seq` processed for this logical session (SG-022).
    #[serde(default)]
    pub last_checkpoint_seq: Option<u64>,
    /// Validated co-watching Couch Party guest account IDs sharing credit for this session.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub party_members: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EpisodeProgress {
    pub position_secs: f64,
    pub duration_secs: f64,
    pub completions: u32,
    pub last_played_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PersistedData {
    pub config: AppConfig,
    pub custom_anime: Vec<CustomAnimeMeta>,
    pub playlists: Vec<Playlist>,
    pub history: Vec<HistoryEntry>,
    #[serde(default)]
    pub progress: BTreeMap<String, EpisodeProgress>,
    #[serde(default)]
    pub anki_card_counts: BTreeMap<String, u32>,
    #[serde(default)]
    pub deleted_history_ids: BTreeSet<String>,
    #[serde(default)]
    pub autopilot_dismissed: HashSet<String>,
    #[serde(default)]
    pub autopilot_accepted_today: (String, u32),
    #[serde(default)]
    pub continuum_overrides: HashMap<String, f64>,
    /// Per-word 7-day cooldown expiry timestamps (Unix secs) when thrown back to a peer's Flex pile.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub flex_cooldowns: BTreeMap<String, i64>,
    /// Per-playlist last-edit timestamp in Unix ms (SG-013).
    #[serde(default)]
    pub playlist_updated_at: BTreeMap<String, u64>,
    /// Playlist deletion tombstones mapping playlist_id -> deleted_at_ms (SG-013).
    #[serde(default)]
    pub deleted_playlist_ids: BTreeMap<String, u64>,
    /// Last synced remote cloud profile revision for optimistic concurrency (SG-011).
    #[serde(default)]
    pub cloud_revision: u64,
    /// Last synced remote cloud profile ETag for conditional If-Match writes (SG-011).
    #[serde(default)]
    pub cloud_etag: Option<String>,
}

/// Clean portable user profile stored in `profile/profile.json` (safe to commit & sync via git — zero secrets!).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct UserProfile {
    #[serde(default = "default_profile_name")]
    pub profile_name: String,
    #[serde(default)]
    pub vocab: crate::vocab::VocabStore,
    #[serde(default)]
    pub config: AppConfig,
    #[serde(default)]
    pub playlists: Vec<Playlist>,
    #[serde(default)]
    pub history: Vec<HistoryEntry>,
    #[serde(default)]
    pub progress: BTreeMap<String, EpisodeProgress>,
    #[serde(default)]
    pub custom_anime: Vec<CustomAnimeMeta>,
    #[serde(default)]
    pub anki_card_counts: BTreeMap<String, u32>,
    #[serde(default)]
    pub deleted_history_ids: BTreeSet<String>,
    #[serde(default)]
    pub autopilot_dismissed: HashSet<String>,
    #[serde(default)]
    pub autopilot_accepted_today: (String, u32),
    #[serde(default)]
    pub continuum_overrides: HashMap<String, f64>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub flex_cooldowns: BTreeMap<String, i64>,
    #[serde(default)]
    pub playlist_updated_at: BTreeMap<String, u64>,
    #[serde(default)]
    pub deleted_playlist_ids: BTreeMap<String, u64>,
    #[serde(default)]
    pub cloud_revision: u64,
    #[serde(default)]
    pub cloud_etag: Option<String>,
}

fn default_profile_name() -> String {
    "default".to_string()
}

/// Google OAuth 2.0 credentials & tokens stored strictly in gitignored `data/secrets.json` (never committed).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GoogleOAuthSecrets {
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub client_secret: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub expires_at_unix: u64,
    #[serde(default)]
    pub email: String,
}

/// Per-profile YouTube OAuth 2.0 tokens stored strictly in gitignored `data/secrets.json` (never committed).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct YouTubeOAuthTokens {
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub expires_at_unix: u64,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub pfp_url: String,
    #[serde(default)]
    pub synced_at: String,
}

/// Machine-local credentials stored in gitignored `data/secrets.json` (never committed).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LocalSecrets {
    #[serde(default)]
    pub toggl_api_token: String,
    #[serde(default)]
    pub gemini_api_key: String,
    #[serde(default)]
    pub cloud_sync_secret: String,
    #[serde(default)]
    pub jimaku_api_key: String,
    #[serde(default)]
    pub google_oauth: GoogleOAuthSecrets,
    #[serde(default)]
    pub profile_yt_oauth: std::collections::HashMap<String, YouTubeOAuthTokens>,
    #[serde(default)]
    pub anki_tunnel_tokens: std::collections::HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomAnimeMeta {
    pub id: String,
    pub title: String,
    pub jp_title: String,
    pub subtitle: String,
    pub accent: String,
    #[serde(default)]
    pub media_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TogglWorkspace {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TogglProject {
    pub id: i64,
    pub name: String,
    pub color: Option<String>,
    pub active: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PublicConfig {
    pub has_toggl_token: bool,
    pub toggl_token_hint: String,
    pub has_gemini_key: bool,
    pub google_oauth_connected: bool,
    pub google_oauth_email: String,
    pub google_oauth_client_id: String,
    pub has_google_client_secret: bool,
    pub yt_oauth_connected: bool,
    pub yt_oauth_email: String,
    pub yt_oauth_pfp: String,
    pub yt_oauth_synced_at: String,
    pub yt_oauth_liked_count: usize,
    pub gemini_cli_installed: bool,
    pub gemini_cli_signed_in: bool,
    pub has_ai_auth: bool,
    pub cloud_sync_url: String,
    pub has_cloud_sync_secret: bool,
    pub has_jimaku_key: bool,
    pub yt_tabs: Vec<YtCustomTab>,
    pub yt_watch_later: Vec<YtWatchLaterItem>,
    pub yt_subscriptions: Vec<YtSubscription>,
    pub yt_blocked_channels: Vec<YtBlockedChannel>,
    pub yt_favorite_genres: Vec<String>,
    pub yt_dismissed_ids: Vec<String>,
    pub anki: AnkiConfig,
    pub autopilot: AutopilotConfig,
    pub dm_auto_share_to: Vec<String>,
    pub tracking_mode: String,
    pub onboarded: bool,
    pub prefs: UserPrefs,
    pub toggl_workspace_id: Option<i64>,
    pub toggl_workspace_name: String,
    pub toggl_project_id: Option<i64>,
    pub toggl_project_name: String,
    pub toggl_tags: Vec<String>,
    pub toggl_tag_anime: bool,
    pub toggl_auto_sync: bool,
    pub toggl_min_seconds: u64,
    pub description_template: String,
    pub daily_goal_minutes: u32,
}

impl From<&AppConfig> for PublicConfig {
    fn from(c: &AppConfig) -> Self {
        let hint = if c.toggl_api_token.len() > 6 {
            format!(
                "{}••••{}",
                &c.toggl_api_token[..3],
                &c.toggl_api_token[c.toggl_api_token.len() - 3..]
            )
        } else if !c.toggl_api_token.is_empty() {
            "••••••".into()
        } else {
            String::new()
        };
        let has_gem = !c.gemini_api_key.trim().is_empty();
        Self {
            has_toggl_token: !c.toggl_api_token.trim().is_empty(),
            toggl_token_hint: hint,
            has_gemini_key: has_gem,
            google_oauth_connected: false,
            google_oauth_email: String::new(),
            google_oauth_client_id: String::new(),
            has_google_client_secret: false,
            yt_oauth_connected: false,
            yt_oauth_email: String::new(),
            yt_oauth_pfp: String::new(),
            yt_oauth_synced_at: c.yt_oauth_taste.synced_at.clone(),
            yt_oauth_liked_count: c.yt_oauth_taste.liked_video_ids.len(),
            gemini_cli_installed: false,
            gemini_cli_signed_in: false,
            has_ai_auth: has_gem,
            cloud_sync_url: c.cloud_sync_url.clone(),
            has_cloud_sync_secret: false,
            has_jimaku_key: false,
            yt_tabs: c.yt_tabs.clone(),
            yt_watch_later: c.yt_watch_later.clone(),
            yt_subscriptions: c.yt_subscriptions.clone(),
            yt_blocked_channels: c.yt_blocked_channels.clone(),
            yt_favorite_genres: c.yt_taste.favorite_genres.clone(),
            yt_dismissed_ids: c.yt_taste.dismissed_video_ids.clone(),
            anki: c.anki.clone(),
            autopilot: c.autopilot.clamped(),
            dm_auto_share_to: c.dm_auto_share_to.clone(),
            tracking_mode: if c.tracking_mode == "toggl" { "toggl".into() } else { "builtin".into() },
            onboarded: c.onboarded,
            prefs: c.prefs.clone(),
            toggl_workspace_id: c.toggl_workspace_id,
            toggl_workspace_name: c.toggl_workspace_name.clone(),
            toggl_project_id: c.toggl_project_id,
            toggl_project_name: c.toggl_project_name.clone(),
            toggl_tags: c.toggl_tags.clone(),
            toggl_tag_anime: c.toggl_tag_anime,
            toggl_auto_sync: c.toggl_auto_sync,
            toggl_min_seconds: c.toggl_min_seconds,
            description_template: c.description_template.clone(),
            daily_goal_minutes: c.daily_goal_minutes,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ImmersionStats {
    pub today_secs: u64,
    pub total_secs: u64,
    pub session_count: usize,
    pub streak_days: u32,
    pub per_anime: Vec<AnimeStat>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AnimeStat {
    pub anime_id: String,
    pub anime_title: String,
    pub total_secs: u64,
    pub sessions: usize,
}
