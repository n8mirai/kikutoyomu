use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::agent::{self, AgentAction, AgentMessage};
use crate::cloud_sync;
use crate::dict::{self, FreqStore, LocalJmDict, LocalNameDict, PitchStore};
use crate::knowledge::{CalibrationCandidate, KnowledgeModel};
use crate::library::{
    default_playlists, detect_anime_for_file, scan_library, slugify, sync_japanese_stories_playlist,
};
use crate::models::{
    AccountRecord, AccountsStore, ActiveSession, AnimeSeries, AnimeStat, AnkiConfig, AppConfig,
    CardWordDef, CustomAnimeMeta, DmContentShare, DmMessage, DmWordGame, DmWordGameItem, DmWordShare, EpisodeProgress, GoogleOAuthSecrets, HistoryEntry, ImmersionStats,
    LocalSecrets, MingoCard, PersistedData, Playlist, PlaylistItem, PublicAccount, PublicConfig,
    UserPrefs, UserPresence, UserProfile, YtBlockedChannel, YtCustomTab, YtSubscription, YtWatchLaterItem,
};
use crate::morph::{MorphAnalyzer, MorphToken};
use crate::oauth::{self, AiAuth, PendingOAuth};
use crate::skip;
use crate::subs;
use crate::synopsis::{self, EpisodeSynopsis, SynopsisStore};
use crate::timeutil;
use crate::toggl;
use crate::vocab::VocabStore;
use crate::youtube::{self, YoutubeStore};

const UI_HTML: &str = include_str!("ui.html");
const FAVICON_SVG: &[u8] = include_bytes!("../assets/favicon.svg");
const APPLE_TOUCH_ICON_PNG: &[u8] = include_bytes!("../assets/apple-touch-icon.png");
const ICON_192_PNG: &[u8] = include_bytes!("../assets/icon-192.png");
const ICON_512_PNG: &[u8] = include_bytes!("../assets/icon-512.png");
const WEB_MANIFEST_JSON: &str = r##"{"name":"Sango","short_name":"Sango","description":"Japanese immersion player & vocabulary companion","start_url":"/","display":"standalone","background_color":"#0A0A10","theme_color":"#0A0A10","icons":[{"src":"/icon-192.png","sizes":"192x192","type":"image/png","purpose":"any maskable"},{"src":"/icon-512.png","sizes":"512x512","type":"image/png","purpose":"any maskable"}]}"##;

fn hash_pin(salt: &str, pin: &str) -> String {
    let p = pin.trim();
    if p.is_empty() {
        return String::new();
    }
    let mut h1: u64 = 0xcbf29ce484222325;
    let mut h2: u64 = 0x84222325cbf29ce4;
    let input = format!("mingo-pin:{}:{}", salt, p);
    for round in 0..2048u64 {
        for b in input.as_bytes() {
            h1 ^= (*b as u64).wrapping_add(round);
            h1 = h1.wrapping_mul(0x100000001b3);
            h2 ^= h1.rotate_left(17) ^ (*b as u64);
            h2 = h2.wrapping_mul(0x100000001b3);
        }
    }
    format!("{:016x}{:016x}", h1, h2)
}

fn profile_path_for_account(app_root: &Path, account_id: &str) -> PathBuf {
    if account_id.is_empty() || account_id == "default" {
        app_root.join("profile").join("profile.json")
    } else {
        let dir = app_root.join("profile").join("users").join(account_id);
        let _ = fs::create_dir_all(&dir);
        dir.join("profile.json")
    }
}

pub struct UserSessionData {
    pub data: PersistedData,
    pub vocab: VocabStore,
    pub active_session: Option<ActiveSession>,
    pub yt_cat_cache: HashMap<String, (Vec<youtube::FeedVideo>, u64)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct IngestJobStatus {
    pub anime_id: String,
    pub stage: String,
    pub label: String,
    pub progress_pct: u8,
}

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
pub struct AudioProbeInfo {
    pub needs_aac_remux: bool,
    pub audio_codec: String,
    pub jpn_audio_idx: Option<usize>,
    #[serde(default)]
    pub duration_secs: f64,
}

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WatchPartyMember {
    pub account_id: String,
    pub display_name: String,
    pub avatar_url: String,
    pub avatar_color: String,
    pub partner_id: String,
    #[serde(default)]
    pub room_host_id: String,
    pub source_kind: String,
    pub source_id: String,
    pub episode_id: String,
    pub title: String,
    pub mx: f32,
    pub my: f32,
    #[serde(default)]
    pub path: Vec<[f32; 3]>,
    #[serde(default)]
    pub path_seq: u64,
    pub time_secs: f64,
    pub paused: bool,
    #[serde(default)]
    pub active_tab: String,
    pub lookup_word: String,
    #[serde(default)]
    pub lookup_cue: i32,
    #[serde(default)]
    pub hover_word: String,
    #[serde(default)]
    pub hover_cue: i32,
    pub action_text: String,
    pub action_seq: u64,
    #[serde(default)]
    pub joined_ms: u64,
    pub updated_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PartySyncClock {
    pub rev: u64,
    #[serde(default)]
    pub host_id: String,
    pub source_kind: String,
    pub source_id: String,
    pub episode_id: String,
    pub title: String,
    pub anchor_time: f64,
    pub anchor_ms: u64,
    pub paused: bool,
    pub by_id: String,
    pub by_name: String,
    pub updated_ms: u64,
}

fn build_party_rooms_map(st: &SharedState, now_unix: u64) -> serde_json::Value {
    let mut by_host: HashMap<String, Vec<&WatchPartyMember>> = HashMap::new();
    for m in st.party_states.values() {
        let rh = if !m.room_host_id.is_empty() {
            m.room_host_id.clone()
        } else if !m.partner_id.is_empty() {
            m.partner_id.clone()
        } else {
            continue;
        };
        by_host.entry(rh).or_default().push(m);
    }
    let mut out = serde_json::Map::new();
    for (host_id, mut members) in by_host {
        members.sort_by(|a, b| {
            let ah = a.account_id == host_id;
            let bh = b.account_id == host_id;
            bh.cmp(&ah)
                .then_with(|| a.joined_ms.cmp(&b.joined_ms))
                .then_with(|| a.account_id.cmp(&b.account_id))
        });
        let mut member_objs: Vec<serde_json::Value> = Vec::new();
        let mut member_ids: Vec<String> = Vec::new();
        let mut member_names: Vec<String> = Vec::new();
        let host_in_list = members.iter().any(|m| m.account_id == host_id);
        if !host_in_list {
            let host_online = st
                .presences
                .get(&host_id)
                .map(|p| now_unix.saturating_sub(p.updated_unix) <= 90)
                .unwrap_or(false);
            if host_online {
                if let Some(acct) = st.accounts.accounts.iter().find(|a| a.id == host_id) {
                    member_ids.push(acct.id.clone());
                    member_names.push(acct.display_name.clone());
                    member_objs.push(serde_json::json!({
                        "account_id": acct.id,
                        "display_name": acct.display_name,
                        "avatar_url": acct.avatar_url,
                        "avatar_color": acct.avatar_color,
                        "is_host": true,
                    }));
                }
            }
        }
        for m in &members {
            member_ids.push(m.account_id.clone());
            member_names.push(m.display_name.clone());
            member_objs.push(serde_json::json!({
                "account_id": m.account_id,
                "display_name": m.display_name,
                "avatar_url": m.avatar_url,
                "avatar_color": m.avatar_color,
                "is_host": m.account_id == host_id,
            }));
        }
        if member_ids.len() < 2 {
            continue;
        }
        let clk = st.party_clocks.get(&format!("room::{}", host_id));
        let host_m = members.iter().find(|m| m.account_id == host_id);
        let host_p = st.presences.get(&host_id);
        let source_kind = clk
            .map(|c| c.source_kind.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.source_kind.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.source_kind.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let source_id = clk
            .map(|c| c.source_id.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.source_id.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.source_id.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let episode_id = clk
            .map(|c| c.episode_id.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.episode_id.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.episode_id.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let title = clk
            .map(|c| c.title.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.title.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.title.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let summary = serde_json::json!({
            "host_id": host_id,
            "count": member_ids.len(),
            "member_ids": member_ids,
            "member_names": member_names,
            "members": member_objs,
            "source_kind": source_kind,
            "source_id": source_id,
            "episode_id": episode_id,
            "title": title,
        });
        for mid in &member_ids {
            out.insert(mid.clone(), summary.clone());
        }
    }
    serde_json::Value::Object(out)
}

pub struct SharedState {
    pub app_root: PathBuf,
    pub accounts_file: PathBuf,
    pub accounts: AccountsStore,
    pub current_loaded_id: String,
    pub loaded_users: HashMap<String, UserSessionData>,
    pub vocab_revs: HashMap<String, u64>,
    pub profile_file: PathBuf,
    pub secrets_file: PathBuf,
    pub vocab_file: PathBuf,
    pub synopsis_file: PathBuf,
    pub youtube_file: PathBuf,
    pub yt_subs_dir: PathBuf,
    pub media_root: PathBuf,
    pub data: PersistedData,
    pub library: Vec<AnimeSeries>,
    pub remote_media: Vec<cloud_sync::RemoteMediaFile>,
    pub active_session: Option<ActiveSession>,
    pub morph: Arc<Mutex<Option<MorphAnalyzer>>>,
    pub jmdict: Arc<Mutex<Option<LocalJmDict>>>,
    pub jmnedict: Arc<Mutex<Option<LocalNameDict>>>,
    pub freq: Arc<Mutex<Option<FreqStore>>>,
    pub pitch: Arc<Mutex<Option<PitchStore>>>,
    pub monolingual: Arc<Mutex<Option<dict::LocalMonoDict>>>,
    pub mono_bench: Arc<Mutex<Vec<(String, Vec<String>)>>>,
    pub vocab: VocabStore,
    pub synopses: SynopsisStore,
    pub youtube: YoutubeStore,
    pub yt_cat_cache: HashMap<String, (Vec<youtube::FeedVideo>, u64)>,
    pub yt_query_loc_cache: HashMap<String, String>,
    pub host_gemini_api_key: String,
    pub host_cloud_sync_url: String,
    pub google_oauth: GoogleOAuthSecrets,
    pub pending_oauth: Option<PendingOAuth>,
    pub profile_yt_oauth: HashMap<String, crate::models::YouTubeOAuthTokens>,
    pub pending_yt_oauth: HashMap<String, PendingOAuth>,
    pub cloud_sync_secret: String,
    pub ingest_jobs: HashMap<String, IngestJobStatus>,
    pub r2_offload_status: String,
    pub ep_lemma_cache: HashMap<String, Vec<(String, u32)>>,
    pub presences: HashMap<String, UserPresence>,
    pub party_states: HashMap<String, WatchPartyMember>,
    pub party_clocks: HashMap<String, PartySyncClock>,
    pub party_ended_for: HashMap<String, String>,
    pub dm_version: u64,
    pub card_job_progress: HashMap<String, (u8, String)>,
    pub audio_probe_cache: HashMap<String, AudioProbeInfo>,
    pub palette_cache: HashMap<String, (String, String)>,
    pub card_art_inflight: HashSet<String>,
    pub dict_context_cache_file: PathBuf,
    pub dict_context_cache: HashMap<String, agent::ContextualDictResult>,
}

fn normalize_ctx_key_part(s: &str, max_chars: usize) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join("")
        .chars()
        .take(max_chars)
        .collect()
}

fn dict_context_cache_key(surface: &str, lemma: &str, sentence: &str, _media_title: &str) -> String {
    format!(
        "{}|{}|{}",
        normalize_ctx_key_part(surface, 24),
        normalize_ctx_key_part(lemma, 24),
        normalize_ctx_key_part(sentence, 120),
    )
}

fn load_dict_context_cache(path: &Path) -> HashMap<String, agent::ContextualDictResult> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_dict_context_cache(path: &Path, map: &HashMap<String, agent::ContextualDictResult>) {
    if let Ok(json) = serde_json::to_string(map) {
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, path);
        } else {
            let _ = fs::write(path, &json);
        }
    }
}

fn has_ai_auth_configured(st: &SharedState) -> bool {
    !st.data.config.gemini_api_key.trim().is_empty()
        || !st.host_gemini_api_key.trim().is_empty()
        || !st.google_oauth.access_token.trim().is_empty()
        || !st.google_oauth.refresh_token.trim().is_empty()
}

fn load_profile_from_disk_safe(
    profile_file: &Path,
    legacy_vocab_file: Option<&Path>,
) -> Option<UserProfile> {
    let try_parse = |p: &Path| -> Option<UserProfile> {
        if !p.is_file() {
            return None;
        }
        let raw = fs::read_to_string(p).ok()?;
        serde_json::from_str::<UserProfile>(&raw).ok()
    };
    let mut prof_opt = try_parse(profile_file).or_else(|| {
        let bak = profile_file.with_extension("json.bak");
        let rec = try_parse(&bak);
        if rec.is_some() {
            eprintln!(
                "[sango] Recovered profile from backup {} after primary read failure",
                bak.display()
            );
        }
        rec
    });
    if let Some(leg_vf) = legacy_vocab_file {
        let leg_v = VocabStore::load(leg_vf);
        if !leg_v.known.is_empty() {
            match prof_opt {
                Some(ref mut p) => {
                    // Guard against catastrophic wipe: if default profile loaded with 0 known words while
                    // legacy data/vocab.json still has known words, recover from data/vocab.json!
                    if p.vocab.known.is_empty() {
                        eprintln!(
                            "[sango] Recovered {} known words from {} into empty default profile",
                            leg_v.known.len(),
                            leg_vf.display()
                        );
                        p.vocab = leg_v;
                    }
                }
                None => {
                    let mut p = UserProfile::default();
                    p.vocab = leg_v;
                    prof_opt = Some(p);
                }
            }
        }
    }
    prof_opt
}

impl SharedState {
    pub fn load(app_root: &Path) -> Self {
        let data_dir = app_root.join("data");
        let profile_dir = app_root.join("profile");
        let _ = fs::create_dir_all(&data_dir);
        let _ = fs::create_dir_all(&profile_dir);

        let accounts_file = profile_dir.join("accounts.json");
        let default_profile_file = profile_dir.join("profile.json");
        let secrets_file = data_dir.join("secrets.json");
        let legacy_state_file = data_dir.join("state.json");
        let vocab_file = data_dir.join("vocab.json");
        let synopsis_file = data_dir.join("synopses.json");
        let youtube_file = data_dir.join("youtube.json");
        let yt_subs_dir = data_dir.join("yt_subs");
        let _ = fs::create_dir_all(&yt_subs_dir);
        let ipadic_file = data_dir.join("ipadic.dic.zst");
        let jmdict_file = data_dir.join("jmdict-eng.json");
        let jmnedict_file = data_dir.join("jmnedict.json");
        let media_root = app_root.join("media");

        // 0. Load or auto-migrate multi-user AccountsStore (`profile/accounts.json`)
        let mut accounts: AccountsStore = fs::read_to_string(&accounts_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        if accounts.accounts.is_empty() {
            let has_existing_profile = default_profile_file.exists() || legacy_state_file.exists();
            accounts.accounts.push(AccountRecord {
                id: "default".to_string(),
                username: "nathan".to_string(),
                display_name: "Nathan".to_string(),
                avatar_color: "#F59E0B".to_string(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                created_at: timeutil::now_utc_rfc3339(),
                onboarded: has_existing_profile,
            });
            accounts.active_account_id = "default".to_string();
        }
        if accounts.active_account_id.is_empty()
            || !accounts.accounts.iter().any(|a| a.id == accounts.active_account_id)
        {
            accounts.active_account_id = accounts.accounts[0].id.clone();
        }
        let profile_file = profile_path_for_account(app_root, &accounts.active_account_id);

        // 1. Load active account's portable profile, or auto-migrate from legacy `data/state.json` + `data/vocab.json`
        let leg_vf_opt = if accounts.active_account_id == "default" {
            Some(vocab_file.as_path())
        } else {
            None
        };
        let (mut data, vocab) = if let Some(prof) = load_profile_from_disk_safe(&profile_file, leg_vf_opt) {
            let pd = PersistedData {
                config: prof.config,
                custom_anime: prof.custom_anime,
                playlists: prof.playlists,
                history: prof.history,
                progress: prof.progress,
                anki_card_counts: prof.anki_card_counts,
            };
            (pd, prof.vocab)
        } else if accounts.active_account_id == "default" {
            let pd: PersistedData = if legacy_state_file.exists() {
                fs::read_to_string(&legacy_state_file)
                    .ok()
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default()
            } else {
                PersistedData::default()
            };
            let vb = VocabStore::load(&vocab_file);
            (pd, vb)
        } else {
            (PersistedData::default(), VocabStore::default())
        };

        // 2. Load machine-local secrets (Toggl + Universal Gemini API key) from gitignored `data/secrets.json`
        let loaded_secrets = fs::read_to_string(&secrets_file)
            .ok()
            .and_then(|s| serde_json::from_str::<LocalSecrets>(&s).ok())
            .unwrap_or_default();
        let mut token = loaded_secrets.toggl_api_token;
        if token.is_empty() && !data.config.toggl_api_token.is_empty() {
            token = data.config.toggl_api_token.clone();
        }
        if token.is_empty() && accounts.active_account_id == "default" && legacy_state_file.exists() {
            if let Some(leg) = fs::read_to_string(&legacy_state_file)
                .ok()
                .and_then(|s| serde_json::from_str::<PersistedData>(&s).ok())
            {
                if !leg.config.toggl_api_token.is_empty() {
                    token = leg.config.toggl_api_token;
                }
            }
        }
        if accounts.active_account_id == "default" {
            data.config.toggl_api_token = token;
            if !data.config.toggl_api_token.trim().is_empty() && data.config.tracking_mode == "builtin" && !data.config.onboarded {
                data.config.tracking_mode = "toggl".into();
            }
        }
        if let Some(acc) = accounts.accounts.iter().find(|a| a.id == accounts.active_account_id) {
            if acc.onboarded {
                data.config.onboarded = true;
            }
        }
        let host_gemini_api_key = if !loaded_secrets.gemini_api_key.is_empty() {
            loaded_secrets.gemini_api_key
        } else {
            data.config.gemini_api_key.clone()
        };
        if !host_gemini_api_key.is_empty() {
            data.config.gemini_api_key = host_gemini_api_key.clone();
        }
        let mut google_oauth = loaded_secrets.google_oauth;
        if google_oauth.client_id.trim().is_empty() {
            if let Ok(cid) = std::env::var("SANGO_GOOGLE_CLIENT_ID") {
                if !cid.trim().is_empty() {
                    google_oauth.client_id = cid.trim().to_string();
                }
            }
        }
        if google_oauth.client_secret.trim().is_empty() {
            if let Ok(csec) = std::env::var("SANGO_GOOGLE_CLIENT_SECRET") {
                if !csec.trim().is_empty() {
                    google_oauth.client_secret = csec.trim().to_string();
                }
            }
        }
        let profile_yt_oauth = loaded_secrets.profile_yt_oauth;
        let cloud_sync_secret = loaded_secrets.cloud_sync_secret;
        let synopses = SynopsisStore::load(&synopsis_file);
        let youtube = YoutubeStore::load(&youtube_file);

        let library = scan_library(&media_root, &data.custom_anime);
        if data.playlists.is_empty() {
            data.playlists = default_playlists(&library);
        } else {
            sync_japanese_stories_playlist(&mut data.playlists, &library);
        }

        // Load MeCab/IPADIC (~150ms!) FIRST, then JMdict, JMnedict, JPDB/BCCWJ frequency lists, & Kanjium pitch accent DB
        let freq_dir = data_dir.join("freq");
        let pitch_file = data_dir.join("pitch_accents.tsv");
        let mono_file = data_dir.join("monolingual-ja.tsv");
        let morph: Arc<Mutex<Option<MorphAnalyzer>>> = Arc::new(Mutex::new(None));
        let jmdict: Arc<Mutex<Option<LocalJmDict>>> = Arc::new(Mutex::new(None));
        let jmnedict: Arc<Mutex<Option<LocalNameDict>>> = Arc::new(Mutex::new(None));
        let freq: Arc<Mutex<Option<FreqStore>>> = Arc::new(Mutex::new(None));
        let pitch: Arc<Mutex<Option<PitchStore>>> = Arc::new(Mutex::new(None));
        let monolingual: Arc<Mutex<Option<dict::LocalMonoDict>>> = Arc::new(Mutex::new(None));
        let mono_bench: Arc<Mutex<Vec<(String, Vec<String>)>>> = Arc::new(Mutex::new(Vec::new()));
        {
            let slot_mp = Arc::clone(&morph);
            let slot_jm = Arc::clone(&jmdict);
            let slot_nm = Arc::clone(&jmnedict);
            let slot_fr = Arc::clone(&freq);
            let slot_pt = Arc::clone(&pitch);
            let slot_mn = Arc::clone(&monolingual);
            let slot_mb = Arc::clone(&mono_bench);
            thread::spawn(move || {
                if ipadic_file.exists() {
                    if let Ok(loaded) = MorphAnalyzer::load_from_zst(&ipadic_file) {
                        *slot_mp.lock().unwrap() = Some(loaded);
                    }
                }
                if freq_dir.exists() {
                    let loaded = FreqStore::load_from_dir(&freq_dir);
                    if loaded.jpdb_count() > 0 || loaded.bccwj_count() > 0 {
                        *slot_fr.lock().unwrap() = Some(loaded);
                    }
                }
                if pitch_file.exists() {
                    let loaded = PitchStore::load_from_file(&pitch_file);
                    if loaded.entry_count() > 0 {
                        *slot_pt.lock().unwrap() = Some(loaded);
                    }
                }
                if jmdict_file.exists() {
                    if let Ok(loaded) = LocalJmDict::load_from_file(&jmdict_file) {
                        *slot_jm.lock().unwrap() = Some(loaded);
                    }
                }
                if jmnedict_file.exists() {
                    if let Ok(loaded) = LocalNameDict::load_from_file(&jmnedict_file) {
                        *slot_nm.lock().unwrap() = Some(loaded);
                    }
                }
                if mono_file.exists() {
                    if let Ok(loaded_mn) = dict::LocalMonoDict::load_from_tsv(&mono_file) {
                        // Pre-tokenize 400 common dictionary definitions once so /api/monolingual/readiness runs in <1ms!
                        let bench_raw = {
                            let fr_g = slot_fr.lock().unwrap();
                            loaded_mn.benchmark_definitions(fr_g.as_ref(), 400)
                        };
                        let bench_toks: Vec<(String, Vec<String>)> = {
                            let mp_g = slot_mp.lock().unwrap();
                            let jm_g = slot_jm.lock().unwrap();
                            if let Some(ref mp) = *mp_g {
                                bench_raw
                                    .into_iter()
                                    .filter_map(|(headword, def_txt)| {
                                        let lemmas: Vec<String> = mp
                                            .tokenize_line_full(&def_txt, jm_g.as_ref(), None, None)
                                            .into_iter()
                                            .filter(|tk| tk.content && !tk.ignore && !tk.annotation && tk.lemma != headword && !tk.lemma.is_empty())
                                            .map(|tk| tk.lemma)
                                            .collect();
                                        if lemmas.len() >= 2 { Some((headword, lemmas)) } else { None }
                                    })
                                    .collect()
                            } else {
                                Vec::new()
                            }
                        };
                        *slot_mb.lock().unwrap() = bench_toks;
                        *slot_mn.lock().unwrap() = Some(loaded_mn);
                    }
                }
            });
        }
        // Background backfill AniList character casts + series descriptions into series_meta.json
        {
            let mr_clone = media_root.clone();
            let lib_clone = library.clone();
            thread::spawn(move || {
                for s in lib_clone {
                    if s.id.starts_with('_') || s.id == "example-japanese-stories" {
                        continue;
                    }
                    let need_meta = s.description.is_empty()
                        || s.genres.is_empty()
                        || crate::kitsunekko::load_series_characters(&mr_clone, &s.id).is_empty();
                    if need_meta {
                        let _ = crate::kitsunekko::fetch_series_metadata_and_cover(&mr_clone, &s);
                    }
                }
            });
        }

        let initial_loaded_id = accounts.active_account_id.clone();
        let host_cloud_sync_url = if !data.config.cloud_sync_url.trim().is_empty() {
            data.config.cloud_sync_url.trim().to_string()
        } else {
            fs::read_to_string(&default_profile_file)
                .ok()
                .and_then(|s| serde_json::from_str::<UserProfile>(&s).ok())
                .map(|p| p.config.cloud_sync_url.trim().to_string())
                .unwrap_or_default()
        };
        let dict_context_cache_file = data_dir.join("dict_context_cache.json");
        let dict_context_cache = load_dict_context_cache(&dict_context_cache_file);
        let state = Self {
            app_root: app_root.to_path_buf(),
            accounts_file,
            accounts,
            current_loaded_id: initial_loaded_id,
            loaded_users: HashMap::new(),
            vocab_revs: HashMap::new(),
            profile_file,
            secrets_file,
            vocab_file,
            synopsis_file,
            youtube_file,
            yt_subs_dir,
            media_root,
            data,
            library,
            remote_media: Vec::new(),
            active_session: None,
            morph,
            jmdict,
            jmnedict,
            freq,
            pitch,
            monolingual,
            mono_bench,
            vocab,
            synopses,
            youtube,
            yt_cat_cache: HashMap::new(),
            yt_query_loc_cache: HashMap::new(),
            host_gemini_api_key,
            host_cloud_sync_url,
            google_oauth,
            pending_oauth: None,
            profile_yt_oauth,
            pending_yt_oauth: HashMap::new(),
            cloud_sync_secret,
            ingest_jobs: HashMap::new(),
            r2_offload_status: String::new(),
            ep_lemma_cache: HashMap::new(),
            presences: HashMap::new(),
            party_states: HashMap::new(),
            party_clocks: HashMap::new(),
            party_ended_for: HashMap::new(),
            dm_version: 1,
            card_job_progress: HashMap::new(),
            audio_probe_cache: HashMap::new(),
            palette_cache: HashMap::new(),
            card_art_inflight: HashSet::new(),
            dict_context_cache_file,
            dict_context_cache,
        };
        state.save_accounts();
        state.save();
        state
    }

    pub fn save_accounts(&self) {
        if let Ok(json) = serde_json::to_string_pretty(&self.accounts) {
            let tmp = self.accounts_file.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, &self.accounts_file);
            } else {
                let _ = fs::write(&self.accounts_file, &json);
            }
        }
    }

    fn resolve_r2_series_id(&self, anime_id: &str, filename: &str) -> String {
        let exact = format!("media/{}/{}", anime_id, filename);
        if self.remote_media.iter().any(|m| m.key == exact) {
            return anime_id.to_string();
        }
        let suffix = format!("/{}", filename);
        for m in &self.remote_media {
            if let Some(rest) = m.key.strip_prefix("media/") {
                if rest.ends_with(&suffix) {
                    if let Some((sid, fnm)) = rest.split_once('/') {
                        if fnm == filename {
                            return sid.to_string();
                        }
                    }
                }
            }
        }
        anime_id.to_string()
    }

    pub fn vocab_rev(&self, acct_id: &str) -> u64 {
        *self.vocab_revs.get(acct_id).unwrap_or(&1)
    }

    /// Single authoritative source of truth for reading ANY account's live profile:
    /// checks currently active memory -> parked in-memory `loaded_users` -> safe disk fallback (with `.bak` recovery).
    pub fn get_profile_live(&self, acct_id: &str) -> UserProfile {
        if acct_id == self.current_loaded_id {
            return self.to_clean_profile();
        }
        if let Some(sess) = self.loaded_users.get(acct_id) {
            let mut clean_cfg = sess.data.config.clone();
            clean_cfg.toggl_api_token.clear();
            clean_cfg.gemini_api_key.clear();
            return UserProfile {
                profile_name: acct_id.to_string(),
                vocab: sess.vocab.clone(),
                config: clean_cfg,
                playlists: sess.data.playlists.clone(),
                history: sess.data.history.clone(),
                progress: sess.data.progress.clone(),
                custom_anime: sess.data.custom_anime.clone(),
                anki_card_counts: sess.data.anki_card_counts.clone(),
            };
        }
        let pf = profile_path_for_account(&self.app_root, acct_id);
        let leg = if acct_id == "default" {
            Some(self.vocab_file.as_path())
        } else {
            None
        };
        load_profile_from_disk_safe(&pf, leg).unwrap_or_default()
    }

    fn known_stats_for_account(
        &self,
        acct_id: &str,
    ) -> (usize, std::collections::BTreeMap<String, usize>, std::collections::BTreeMap<String, f64>) {
        let build_mins = |hist: &[crate::models::HistoryEntry]| -> std::collections::BTreeMap<String, f64> {
            let mut m: std::collections::BTreeMap<String, f64> = std::collections::BTreeMap::new();
            for s in hist {
                let raw = if !s.ended_at.is_empty() { &s.ended_at } else { &s.started_at };
                if raw.len() >= 10 {
                    *m.entry(raw[..10].to_string()).or_insert(0.0) += (s.duration_secs as f64) / 60.0;
                }
            }
            m
        };
        if acct_id == self.current_loaded_id {
            return (
                self.vocab.known.len(),
                self.vocab.daily_known.clone(),
                build_mins(&self.data.history),
            );
        }
        if let Some(sess) = self.loaded_users.get(acct_id) {
            return (
                sess.vocab.known.len(),
                sess.vocab.daily_known.clone(),
                build_mins(&sess.data.history),
            );
        }
        let p = self.get_profile_live(acct_id);
        (p.vocab.known.len(), p.vocab.daily_known, build_mins(&p.history))
    }

    pub fn active_public_account(&self) -> Option<PublicAccount> {
        self.accounts
            .accounts
            .iter()
            .find(|a| a.id == self.current_loaded_id)
            .map(|a| {
                let mut pa = PublicAccount::from(a);
                let (kc, dk, rm) = self.known_stats_for_account(&a.id);
                pa.known_count = kc;
                pa.daily_known = dk;
                pa.recent_daily_mins = rm;
                pa
            })
    }

    pub fn public_accounts(&self) -> Vec<PublicAccount> {
        self.accounts
            .accounts
            .iter()
            .map(|a| {
                let mut pa = PublicAccount::from(a);
                let (kc, dk, rm) = self.known_stats_for_account(&a.id);
                pa.known_count = kc;
                pa.daily_known = dk;
                pa.recent_daily_mins = rm;
                pa
            })
            .collect()
    }

    /// Fast in-memory per-request account swap (zero disk I/O once loaded, never stomps other browsers!).
    pub fn ensure_loaded_account(&mut self, account_id: &str) -> bool {
        if account_id == self.current_loaded_id {
            return true;
        }
        let Some(acc) = self.accounts.accounts.iter().find(|a| a.id == account_id).cloned() else {
            return false;
        };

        // Park outgoing user session in memory
        let outgoing_id = self.current_loaded_id.clone();
        let outgoing = UserSessionData {
            data: std::mem::take(&mut self.data),
            vocab: std::mem::take(&mut self.vocab),
            active_session: self.active_session.take(),
            yt_cat_cache: std::mem::take(&mut self.yt_cat_cache),
        };
        if !outgoing_id.is_empty() {
            self.loaded_users.insert(outgoing_id, outgoing);
        }

        self.current_loaded_id = acc.id.clone();
        self.profile_file = profile_path_for_account(&self.app_root, &acc.id);

        if let Some(mut sess) = self.loaded_users.remove(&acc.id) {
            if !self.host_gemini_api_key.is_empty() {
                sess.data.config.gemini_api_key = self.host_gemini_api_key.clone();
            }
            self.data = sess.data;
            self.vocab = sess.vocab;
            self.active_session = sess.active_session;
            self.yt_cat_cache = sess.yt_cat_cache;
            return true;
        }

        // First access for this account since boot: load from its isolated profile.json (with .bak & legacy safety recovery!)
        let leg_vf = if acc.id == "default" {
            Some(self.vocab_file.as_path())
        } else {
            None
        };
        let (mut pd, vb) = if let Some(prof) = load_profile_from_disk_safe(&self.profile_file, leg_vf) {
            (
                PersistedData {
                    config: prof.config,
                    custom_anime: prof.custom_anime,
                    playlists: prof.playlists,
                    history: prof.history,
                    progress: prof.progress,
                    anki_card_counts: prof.anki_card_counts,
                },
                prof.vocab,
            )
        } else {
            (PersistedData::default(), VocabStore::default())
        };

        if !self.host_gemini_api_key.is_empty() {
            pd.config.gemini_api_key = self.host_gemini_api_key.clone();
        }
        if acc.id == "default" {
            if let Ok(raw) = fs::read_to_string(&self.secrets_file) {
                if let Ok(sec) = serde_json::from_str::<LocalSecrets>(&raw) {
                    if !sec.toggl_api_token.is_empty() {
                        pd.config.toggl_api_token = sec.toggl_api_token;
                    }
                }
            }
        }
        pd.config.onboarded = pd.config.onboarded || acc.onboarded;
        if pd.playlists.is_empty() {
            pd.playlists = default_playlists(&self.library);
        } else {
            sync_japanese_stories_playlist(&mut pd.playlists, &self.library);
        }

        self.data = pd;
        self.vocab = vb;
        self.active_session = None;
        self.yt_cat_cache = HashMap::new();
        true
    }

    pub fn switch_account(&mut self, account_id: &str) -> Result<(), String> {
        if !self.accounts.accounts.iter().any(|a| a.id == account_id) {
            return Err("Account not found".into());
        }
        self.save();
        if !self.ensure_loaded_account(account_id) {
            return Err("Account not found".into());
        }
        self.save();
        Ok(())
    }

    pub fn find_whisper(&self) -> Option<(PathBuf, PathBuf)> {
        let wdir = self.app_root.join("tools").join("whisper");
        let exe = [
            wdir.join("whisper-cli.exe"),
            wdir.join("whisper-cli"),
            PathBuf::from("/opt/homebrew/bin/whisper-cli"),
            PathBuf::from("/usr/local/bin/whisper-cli"),
        ]
        .into_iter()
        .find(|p| p.exists())?;
        for name in [
            "ggml-small-q5_1.bin",
            "ggml-small.bin",
            "ggml-base.bin",
            "ggml-medium-q5_0.bin",
            "ggml-tiny.bin",
        ] {
            let m = wdir.join(name);
            if m.exists() {
                return Some((exe, m));
            }
        }
        None
    }

    pub fn to_clean_profile(&self) -> UserProfile {
        let mut clean_cfg = self.data.config.clone();
        clean_cfg.toggl_api_token.clear();
        clean_cfg.gemini_api_key.clear();
        UserProfile {
            profile_name: self.current_loaded_id.clone(),
            vocab: self.vocab.clone(),
            config: clean_cfg,
            playlists: self.data.playlists.clone(),
            history: self.data.history.clone(),
            progress: self.data.progress.clone(),
            custom_anime: self.data.custom_anime.clone(),
            anki_card_counts: self.data.anki_card_counts.clone(),
        }
    }

    pub fn apply_merged_profile(&mut self, prof: UserProfile) {
        self.vocab = prof.vocab;
        self.data.playlists = prof.playlists;
        self.data.history = prof.history;
        self.data.progress = prof.progress;
        self.data.custom_anime = prof.custom_anime;
        sync_japanese_stories_playlist(&mut self.data.playlists, &self.library);
    }

    /// Single unified write path for EVERY vocabulary mutation across ALL accounts:
    /// updates `updated_at` & `daily_known` (not just for default!), increments monotonic `vocab_rev`,
    /// writes atomic `profile.json` + `.bak` backup, and mirrors `data/vocab.json` ONLY for `"default"`.
    pub fn save_vocab_and_profile(&mut self) -> u64 {
        self.vocab.touch_metadata();
        let rev = {
            let e = self
                .vocab_revs
                .entry(self.current_loaded_id.clone())
                .or_insert(1);
            *e = e.saturating_add(1);
            *e
        };
        if self.current_loaded_id == "default" {
            let vf = self.vocab_file.clone();
            self.vocab.save(&vf);
        }
        self.save();
        rev
    }

    pub fn save(&self) {
        // 1. Write portable, secret-free user profile to `profile/profile.json` (with `.bak` safety backup before replace!)
        let prof = self.to_clean_profile();
        if let Ok(json) = serde_json::to_string_pretty(&prof) {
            if self.profile_file.is_file() {
                if let Ok(prev) = fs::read_to_string(&self.profile_file) {
                    if serde_json::from_str::<UserProfile>(&prev).is_ok() {
                        let bak = self.profile_file.with_extension("json.bak");
                        let _ = fs::write(&bak, &prev);
                    }
                }
            }
            let tmp = self.profile_file.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, &self.profile_file);
            } else {
                let _ = fs::write(&self.profile_file, &json);
            }
        }
        // 2. Write machine-local secrets (Universal Gemini + Host Toggl + OAuth + Cloud Sync) to gitignored `data/secrets.json`
        let existing_sec: LocalSecrets = fs::read_to_string(&self.secrets_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let toggl_tok = if self.current_loaded_id == "default" {
            self.data.config.toggl_api_token.clone()
        } else {
            existing_sec.toggl_api_token
        };
        let gem_key = if !self.host_gemini_api_key.trim().is_empty() {
            self.host_gemini_api_key.clone()
        } else if !self.data.config.gemini_api_key.trim().is_empty() {
            self.data.config.gemini_api_key.clone()
        } else {
            existing_sec.gemini_api_key
        };
        let sec = LocalSecrets {
            toggl_api_token: toggl_tok,
            gemini_api_key: gem_key,
            google_oauth: self.google_oauth.clone(),
            profile_yt_oauth: self.profile_yt_oauth.clone(),
            cloud_sync_secret: self.cloud_sync_secret.clone(),
        };
        if let Ok(json) = serde_json::to_string_pretty(&sec) {
            let tmp = self.secrets_file.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, &self.secrets_file);
            } else {
                let _ = fs::write(&self.secrets_file, &json);
            }
        }
    }

    pub fn public_config(&self) -> PublicConfig {
        let mut pc = PublicConfig::from(&self.data.config);
        let oauth_ok = !self.google_oauth.access_token.trim().is_empty()
            || !self.google_oauth.refresh_token.trim().is_empty();
        let gcli_installed = cloud_sync::find_gemini_cli(&self.app_root).is_some();
        let gcli_signed_in = gcli_installed && cloud_sync::is_gemini_cli_signed_in();
        pc.has_gemini_key = !self.host_gemini_api_key.trim().is_empty() || !self.data.config.gemini_api_key.trim().is_empty();
        pc.google_oauth_connected = oauth_ok;
        pc.google_oauth_email = self.google_oauth.email.clone();
        pc.google_oauth_client_id = self.google_oauth.client_id.clone();
        pc.has_google_client_secret = !self.google_oauth.client_secret.trim().is_empty();
        if let Some(yt_tok) = self.profile_yt_oauth.get(&self.current_loaded_id) {
            let yt_ok = !yt_tok.access_token.trim().is_empty() || !yt_tok.refresh_token.trim().is_empty();
            pc.yt_oauth_connected = yt_ok;
            pc.yt_oauth_email = yt_tok.email.clone();
            if !yt_tok.synced_at.is_empty() {
                pc.yt_oauth_synced_at = yt_tok.synced_at.clone();
            }
        }
        pc.gemini_cli_installed = gcli_installed;
        pc.gemini_cli_signed_in = gcli_signed_in;
        pc.cloud_sync_url = self.data.config.cloud_sync_url.clone();
        pc.has_cloud_sync_secret = !self.cloud_sync_secret.trim().is_empty();
        pc.has_ai_auth = pc.has_gemini_key || oauth_ok;
        pc
    }

    pub fn rescan(&mut self) {
        self.library = crate::library::scan_library_with_remote(
            &self.media_root,
            &self.data.custom_anime,
            &self.remote_media,
        );
        let deleted = crate::library::load_deleted_anime(&self.media_root);
        if !deleted.is_empty() {
            self.library.retain(|a| !deleted.contains(&a.id));
        }
        sync_japanese_stories_playlist(&mut self.data.playlists, &self.library);
    }

    pub fn compute_stats(&self) -> ImmersionStats {
        let today = timeutil::today_local_day_index();
        let mut today_secs: u64 = 0;
        let mut total_secs: u64 = 0;
        let mut days: BTreeSet<i64> = BTreeSet::new();
        let mut by_anime: BTreeMap<String, (String, u64, usize)> = BTreeMap::new();

        for h in &self.data.history {
            total_secs += h.duration_secs;
            if let Some(unix) = timeutil::parse_rfc3339_unix(&h.started_at) {
                let local_day = timeutil::local_day_index(unix);
                days.insert(local_day);
                if local_day == today {
                    today_secs += h.duration_secs;
                }
            }
            let entry = by_anime
                .entry(h.anime_id.clone())
                .or_insert_with(|| (h.anime_title.clone(), 0, 0));
            entry.1 += h.duration_secs;
            entry.2 += 1;
        }

        // Streak calculation (today or yesterday counts as active streak)
        let mut streak: u32 = 0;
        let mut cursor = if days.contains(&today) {
            today
        } else if days.contains(&(today - 1)) {
            today - 1
        } else {
            today
        };
        while days.contains(&cursor) {
            streak += 1;
            cursor -= 1;
        }

        let mut per_anime: Vec<AnimeStat> = by_anime
            .into_iter()
            .map(|(anime_id, (anime_title, total_secs, sessions))| AnimeStat {
                anime_id,
                anime_title,
                total_secs,
                sessions,
            })
            .collect();
        per_anime.sort_by(|a, b| b.total_secs.cmp(&a.total_secs));

        ImmersionStats {
            today_secs,
            total_secs,
            session_count: self.data.history.len(),
            streak_days: streak,
            per_anime,
        }
    }
}

fn json_header() -> Header {
    Header::from_bytes("Content-Type", "application/json; charset=utf-8").unwrap()
}

fn respond_json<T: Serialize>(req: Request, status: u16, value: &T) {
    let body = serde_json::to_string(value).unwrap_or_else(|_| "{}".into());
    let resp = Response::from_string(body)
        .with_status_code(StatusCode(status))
        .with_header(json_header());
    let _ = req.respond(resp);
}

fn respond_err(req: Request, status: u16, msg: &str) {
    respond_json(req, status, &serde_json::json!({ "error": msg }));
}

fn read_body_string(req: &mut Request) -> Result<String, String> {
    let mut s = String::new();
    req.as_reader()
        .read_to_string(&mut s)
        .map_err(|e| format!("Failed reading request body: {}", e))?;
    Ok(s)
}

fn mime_for_ext(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "webm" => "video/webm",
        "mp4" | "m4v" => "video/mp4",
        "m4s" => "video/iso.segment",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "ts" => "video/mp2t",
        "m3u8" => "application/vnd.apple.mpegurl",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

fn safe_segment(seg: &str) -> Option<String> {
    let decoded = percent_decode_str(seg).decode_utf8().ok()?.into_owned();
    if decoded.is_empty()
        || decoded.contains('/')
        || decoded.contains('\\')
        || decoded.contains("..")
        || decoded.contains('\0')
    {
        None
    } else {
        Some(decoded)
    }
}

fn build_toggl_description(cfg: &AppConfig, anime_title: &str, episode_title: &str) -> String {
    let tpl = if cfg.description_template.trim().is_empty() {
        "{anime} — {episode}"
    } else {
        cfg.description_template.as_str()
    };
    tpl.replace("{anime}", anime_title)
        .replace("{episode}", episode_title)
}

fn build_toggl_tags(cfg: &AppConfig, anime_title: &str) -> Vec<String> {
    let mut tags: Vec<String> = cfg
        .toggl_tags
        .iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    if cfg.toggl_tag_anime && !anime_title.trim().is_empty() {
        if !tags.iter().any(|t| t.eq_ignore_ascii_case(anime_title)) {
            tags.push(anime_title.to_string());
        }
    }
    tags
}

fn stop_active_session_internal(
    state_arc: &Arc<Mutex<SharedState>>,
    acct_id: Option<&str>,
    stop_req: Option<&SessionStopReq>,
) -> Option<HistoryEntry> {
    let checkpoint = stop_req.map(|r| r.checkpoint).unwrap_or(false);
    let override_duration_secs = stop_req.and_then(|r| r.elapsed_secs);
    let now_unix = timeutil::now_unix_secs();
    let ended_at = timeutil::format_utc_rfc3339(now_unix);

    let (active, cfg) = {
        let mut st = state_arc.lock().unwrap();
        if let Some(aid) = acct_id {
            let _ = st.ensure_loaded_account(aid);
        }
        let cfg = st.data.config.clone();
        let active_opt = if checkpoint {
            if let Some(ref mut cur) = st.active_session {
                let snap = cur.clone();
                // Keep active_session alive across checkpoints, resetting window start & draining word counters
                cur.started_at = ended_at.clone();
                cur.words_looked_up = 0;
                cur.words_marked_known = 0;
                cur.looked_up_words.clear();
                cur.learning_words.clear();
                cur.known_words.clear();
                Some(snap)
            } else {
                None
            }
        } else {
            st.active_session.take()
        };

        let active = match active_opt {
            Some(a) => a,
            None => {
                // Recovery path: if server restarted mid-episode (in-memory active_session lost),
                // synthesize a clean session from the client's fallback (anime_id, episode_id, elapsed_secs)!
                let req = stop_req?;
                let req_aid = req.anime_id.as_deref()?.trim();
                let req_eid = req.episode_id.as_deref()?.trim();
                let req_dur = override_duration_secs.unwrap_or(0);
                if req_aid.is_empty() || req_eid.is_empty() || req_dur < cfg.toggl_min_seconds {
                    return None;
                }
                let (anime_title, episode_title) = if req_aid == "yt" {
                    let yt_vid = st.youtube.videos.iter().find(|v| v.id == req_eid);
                    let ch = yt_vid.map(|v| v.channel.as_str()).filter(|s| !s.is_empty()).unwrap_or("YouTube");
                    let title = yt_vid.map(|v| v.title.clone()).unwrap_or_else(|| req_eid.to_string());
                    (format!("YT · {}", ch), title)
                } else {
                    let anime = st.library.iter().find(|a| a.id == req_aid);
                    let at = anime.map(|a| a.title.clone()).unwrap_or_else(|| req_aid.to_string());
                    let et = anime
                        .and_then(|a| a.episodes.iter().find(|e| e.id == req_eid))
                        .map(|e| format!("Ep {:02}: {}", e.number, e.title))
                        .unwrap_or_else(|| req_eid.to_string());
                    (at, et)
                };
                let playlist_name = req.playlist_id.as_ref().and_then(|pid| {
                    st.data.playlists.iter().find(|p| &p.id == pid).map(|p| p.name.clone())
                });
                let start_unix = now_unix.saturating_sub(req_dur.min(7200) as i64);
                let recovered = ActiveSession {
                    id: format!("ses-{}", timeutil::now_unix_millis()),
                    anime_id: req_aid.to_string(),
                    anime_title,
                    episode_id: req_eid.to_string(),
                    episode_title,
                    playlist_id: req.playlist_id.clone(),
                    playlist_name,
                    started_at: timeutil::format_utc_rfc3339(start_unix),
                    toggl_entry_id: None,
                    toggl_workspace_id: cfg.toggl_workspace_id,
                    toggl_live: false,
                    toggl_error: None,
                    words_looked_up: 0,
                    words_marked_known: 0,
                    looked_up_words: Vec::new(),
                    learning_words: Vec::new(),
                    known_words: Vec::new(),
                };
                if checkpoint {
                    let mut live_again = recovered.clone();
                    live_again.started_at = ended_at.clone();
                    st.active_session = Some(live_again);
                }
                recovered
            }
        };
        (active, cfg)
    };

    let wall_secs = timeutil::parse_rfc3339_unix(&active.started_at)
        .map(|s| (now_unix - s).clamp(0, 7200) as u64)
        .unwrap_or(0);
    let duration_secs = override_duration_secs
        .map(|d| d.clamp(1, 7200))
        .unwrap_or(wall_secs)
        .max(1);

    let min_secs = cfg.toggl_min_seconds;
    if duration_secs < min_secs {
        return None;
    }

    // Airgapped local logging: NEVER hit Toggl API on pause/stop!
    // Coalesce consecutive unsynced chunks for the SAME episode on the SAME local calendar day
    // (within 2 hours) so post-midnight watching NEVER gets swallowed into yesterday's stats!
    let today_day = timeutil::today_local_day_index();
    let mut st = state_arc.lock().unwrap();
    if let Some(aid) = acct_id {
        let _ = st.ensure_loaded_account(aid);
    }
    if let Some(prev) = st.data.history.first_mut() {
        let same_local_day = timeutil::parse_rfc3339_unix(&prev.started_at)
            .map(|u| timeutil::local_day_index(u) == today_day)
            .unwrap_or(false);
        let recent_enough = timeutil::parse_rfc3339_unix(&prev.ended_at)
            .map(|u| (now_unix - u).abs() <= 7200)
            .unwrap_or(false);
        if !prev.toggl_synced
            && same_local_day
            && recent_enough
            && prev.anime_id == active.anime_id
            && prev.episode_id == active.episode_id
        {
            prev.duration_secs += duration_secs;
            prev.ended_at = ended_at;
            prev.words_looked_up = prev.words_looked_up.saturating_add(active.words_looked_up);
            prev.words_marked_known = prev.words_marked_known.saturating_add(active.words_marked_known);
            for w in active.looked_up_words {
                if !prev.looked_up_words.contains(&w) { prev.looked_up_words.push(w); }
            }
            for w in active.learning_words {
                if !prev.learning_words.contains(&w) { prev.learning_words.push(w); }
            }
            for w in active.known_words {
                if !prev.known_words.contains(&w) { prev.known_words.push(w); }
            }
            let merged = prev.clone();
            st.save();
            return Some(merged);
        }
    }

    let entry = HistoryEntry {
        id: active.id,
        anime_id: active.anime_id,
        anime_title: active.anime_title,
        episode_id: active.episode_id,
        episode_title: active.episode_title,
        playlist_id: active.playlist_id,
        playlist_name: active.playlist_name,
        started_at: active.started_at,
        ended_at,
        duration_secs,
        toggl_entry_id: None,
        toggl_synced: false,
        toggl_error: None,
        words_looked_up: active.words_looked_up,
        words_marked_known: active.words_marked_known,
        looked_up_words: active.looked_up_words,
        learning_words: active.learning_words,
        known_words: active.known_words,
    };
    st.data.history.insert(0, entry.clone());
    st.save();
    Some(entry)
}

/// Batch-commits all pending unsynced local history entries to Toggl (called on 15-min cycle & on app close).
fn flush_pending_toggl(state_arc: &Arc<Mutex<SharedState>>, acct_id: Option<&str>) -> usize {
    let (cfg, pending): (AppConfig, Vec<HistoryEntry>) = {
        let mut st = state_arc.lock().unwrap();
        if let Some(aid) = acct_id {
            let _ = st.ensure_loaded_account(aid);
        }
        let cfg = st.data.config.clone();
        if cfg.tracking_mode != "toggl" || !cfg.toggl_auto_sync || cfg.toggl_api_token.trim().is_empty() || cfg.toggl_workspace_id.is_none() {
            return 0;
        }
        let items: Vec<HistoryEntry> = st
            .data
            .history
            .iter()
            .filter(|h| !h.toggl_synced && h.duration_secs >= cfg.toggl_min_seconds)
            .cloned()
            .collect();
        (cfg, items)
    };

    if pending.is_empty() {
        return 0;
    }
    let wid = cfg.toggl_workspace_id.unwrap();
    let mut synced_count = 0usize;

    for entry in pending {
        let desc = build_toggl_description(&cfg, &entry.anime_title, &entry.episode_title);
        let tags = build_toggl_tags(&cfg, &entry.anime_title);
        match toggl::create_completed_entry(
            &cfg.toggl_api_token,
            wid,
            cfg.toggl_project_id,
            &desc,
            &tags,
            &entry.started_at,
            &entry.ended_at,
            entry.duration_secs,
        ) {
            Ok(eid) => {
                let mut st = state_arc.lock().unwrap();
                if let Some(aid) = acct_id {
                    let _ = st.ensure_loaded_account(aid);
                }
                if let Some(h) = st.data.history.iter_mut().find(|h| h.id == entry.id) {
                    h.toggl_entry_id = Some(eid);
                    h.toggl_synced = true;
                    h.toggl_error = None;
                }
                st.save();
                synced_count += 1;
            }
            Err(e) => {
                let mut st = state_arc.lock().unwrap();
                if let Some(aid) = acct_id {
                    let _ = st.ensure_loaded_account(aid);
                }
                if let Some(h) = st.data.history.iter_mut().find(|h| h.id == entry.id) {
                    h.toggl_error = Some(e);
                }
                st.save();
                // Stop batch early on rate-limit / network error so we don't burn quota
                break;
            }
        }
    }
    synced_count
}

#[derive(Deserialize)]
struct CreateAnimeReq {
    title: String,
    #[serde(default)]
    jp_title: String,
    #[serde(default)]
    subtitle: String,
    #[serde(default)]
    accent: String,
}

#[derive(Deserialize)]
struct PlaylistReq {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    items: Vec<PlaylistItem>,
}

#[derive(Deserialize)]
struct SessionStartReq {
    anime_id: String,
    episode_id: String,
    #[serde(default)]
    playlist_id: Option<String>,
}

#[derive(Deserialize, Default)]
struct SessionStopReq {
    #[serde(default)]
    elapsed_secs: Option<u64>,
    #[serde(default)]
    anime_id: Option<String>,
    #[serde(default)]
    episode_id: Option<String>,
    #[serde(default)]
    playlist_id: Option<String>,
    #[serde(default)]
    checkpoint: bool,
}

#[derive(Deserialize)]
struct ConfigUpdateReq {
    #[serde(default)]
    toggl_api_token: Option<String>,
    #[serde(default)]
    clear_toggl_token: bool,
    #[serde(default)]
    gemini_api_key: Option<String>,
    #[serde(default)]
    toggl_workspace_id: Option<i64>,
    #[serde(default)]
    toggl_workspace_name: Option<String>,
    #[serde(default)]
    toggl_project_id: Option<i64>,
    #[serde(default)]
    clear_toggl_project: bool,
    #[serde(default)]
    toggl_project_name: Option<String>,
    #[serde(default)]
    toggl_tags: Option<Vec<String>>,
    #[serde(default)]
    toggl_tag_anime: Option<bool>,
    #[serde(default)]
    toggl_auto_sync: Option<bool>,
    #[serde(default)]
    toggl_min_seconds: Option<u64>,
    #[serde(default)]
    description_template: Option<String>,
    #[serde(default)]
    daily_goal_minutes: Option<u32>,
    #[serde(default)]
    anki: Option<AnkiConfig>,
    #[serde(default)]
    cloud_sync_url: Option<String>,
    #[serde(default)]
    cloud_sync_secret: Option<String>,
    #[serde(default)]
    yt_tabs: Option<Vec<YtCustomTab>>,
    #[serde(default)]
    tracking_mode: Option<String>,
    #[serde(default)]
    onboarded: Option<bool>,
    #[serde(default)]
    prefs: Option<UserPrefs>,
}

#[derive(Deserialize)]
struct TogglTestReq {
    #[serde(default)]
    token: Option<String>,
}

#[derive(Deserialize)]
struct VocabSetReq {
    word: String,
    status: String,
    #[serde(default)]
    alt_word: String,
}

#[derive(Deserialize)]
struct VocabImportReq {
    text: String,
    #[serde(default = "default_known_status")]
    status: String,
}

#[derive(Deserialize)]
struct ProgressUpdateReq {
    anime_id: String,
    episode_id: String,
    position_secs: f64,
    #[serde(default)]
    duration_secs: f64,
    #[serde(default)]
    completed: bool,
}

fn default_known_status() -> String {
    "known".into()
}

fn probe_media_audio(src_input: &str) -> AudioProbeInfo {
    let out = Command::new("ffprobe")
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            "-select_streams",
            "a",
            src_input,
        ])
        .output();
    let Ok(out) = out else {
        return AudioProbeInfo {
            needs_aac_remux: false,
            audio_codec: String::new(),
            jpn_audio_idx: None,
            duration_secs: 0.0,
        };
    };
    let parsed: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
    let mut duration_secs = parsed
        .get("format")
        .and_then(|f| f.get("duration"))
        .and_then(|v| v.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| v.as_f64()))
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(0.0);
    let streams = parsed
        .get("streams")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if streams.is_empty() {
        return AudioProbeInfo {
            needs_aac_remux: false,
            audio_codec: String::new(),
            jpn_audio_idx: None,
            duration_secs,
        };
    }
    let mut chosen_pos = 0usize;
    for (i, s) in streams.iter().enumerate() {
        if duration_secs <= 0.0 {
            if let Some(sd) = s
                .get("duration")
                .and_then(|v| v.as_str().and_then(|x| x.parse::<f64>().ok()).or_else(|| v.as_f64()))
                .filter(|d| d.is_finite() && *d > 0.0)
            {
                duration_secs = sd;
            }
        }
        let lang = s
            .get("tags")
            .and_then(|t| t.get("language").or_else(|| t.get("LANGUAGE")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let title = s
            .get("tags")
            .and_then(|t| t.get("title").or_else(|| t.get("TITLE")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if lang == "jpn"
            || lang == "ja"
            || lang == "jp"
            || lang == "japanese"
            || title.contains("japanese")
            || title.contains("jpn")
        {
            chosen_pos = i;
            break;
        }
    }
    let chosen = &streams[chosen_pos];
    let codec = chosen
        .get("codec_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let stream_idx = chosen
        .get("index")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize);
    // Chrome/Chromium decodes Opus, AAC, Vorbis, MP3, FLAC natively in MKV,
    // but plays SILENT video for Dolby AC-3 / E-AC-3 / DTS / TrueHD / MLP!
    // Also remux if the Japanese track is not track 0 (e.g. English-first dual audio).
    let browser_safe = matches!(
        codec.as_str(),
        "opus" | "aac" | "vorbis" | "mp3" | "flac" | ""
    );
    let needs_aac_remux = !browser_safe || chosen_pos != 0;
    AudioProbeInfo {
        needs_aac_remux,
        audio_codec: codec,
        jpn_audio_idx: stream_idx,
        duration_secs,
    }
}

fn remux_cache_key_and_path(app_root: &Path, anime_id: &str, filename: &str) -> (String, PathBuf) {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in format!("aac:{}/{}", anime_id, filename).as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let key = format!("{:016x}", h);
    let path = app_root
        .join("data")
        .join("remux_cache")
        .join(format!("{}.mkv", key));
    (key, path)
}

static REMUX_JOBS: std::sync::OnceLock<Mutex<HashMap<String, String>>> = std::sync::OnceLock::new();

fn run_lossless_aac_remux(src_input: &str, out_path: &Path, jpn_audio_idx: Option<usize>) -> bool {
    let tmp_path = out_path.with_extension("mkv.tmp");
    let _ = fs::remove_file(&tmp_path);
    let audio_map = jpn_audio_idx
        .map(|i| format!("0:{}", i))
        .unwrap_or_else(|| "0:a:0?".to_string());
    let try_enc = |enc: &str| -> bool {
        let _ = fs::remove_file(&tmp_path);
        let ok = Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                src_input,
                "-map",
                "0:v:0",
                "-map",
                &audio_map,
                "-c:v",
                "copy",
                "-c:a",
                enc,
                "-ac",
                "2",
                "-b:a",
                "192k",
                "-f",
                "matroska",
                &tmp_path.to_string_lossy(),
            ])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        ok && tmp_path.is_file()
            && fs::metadata(&tmp_path).map(|m| m.len() > 65_536).unwrap_or(false)
    };
    let ok = if cfg!(target_os = "macos") {
        try_enc("aac_at") || try_enc("aac")
    } else {
        try_enc("aac")
    };
    if ok {
        if fs::rename(&tmp_path, out_path).is_ok() {
            return true;
        }
    }
    let _ = fs::remove_file(&tmp_path);
    false
}

fn ensure_aac_remux_started(
    app_root: PathBuf,
    src_input: String,
    cache_key: String,
    out_path: PathBuf,
    jpn_audio_idx: Option<usize>,
) -> (bool, bool, Option<String>) {
    if out_path.is_file() {
        return (true, false, None);
    }
    let jobs = REMUX_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
    let need_spawn = {
        let mut g = jobs.lock().unwrap();
        match g.get(&cache_key).map(|s| s.as_str()) {
            Some("running") => false,
            _ => {
                g.insert(cache_key.clone(), "running".to_string());
                true
            }
        }
    };
    if need_spawn {
        let cache_dir = app_root.join("data").join("remux_cache");
        let _ = fs::create_dir_all(&cache_dir);
        // Prune oldest remuxed MKVs (keep at most 6 recent episodes so SSD stays lean)
        if let Ok(rd) = fs::read_dir(&cache_dir) {
            let mut files: Vec<(std::time::SystemTime, PathBuf)> = rd
                .flatten()
                .filter(|e| {
                    let p = e.path();
                    p.is_file() && p.extension().and_then(|x| x.to_str()) == Some("mkv")
                })
                .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                .collect();
            files.sort_by_key(|(mt, _)| *mt);
            while files.len() >= 6 {
                if let Some((_, old)) = files.first().cloned() {
                    let _ = fs::remove_file(&old);
                    files.remove(0);
                }
            }
        }
        let key_c = cache_key.clone();
        let out_c = out_path.clone();
        thread::spawn(move || {
            let ok = run_lossless_aac_remux(&src_input, &out_c, jpn_audio_idx);
            let jobs = REMUX_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
            let mut g = jobs.lock().unwrap();
            if ok {
                g.remove(&key_c);
            } else {
                g.insert(key_c, "error:Audio remux failed".to_string());
            }
        });
    }
    let st = jobs.lock().unwrap().get(&cache_key).cloned();
    if out_path.is_file() {
        (true, false, None)
    } else if let Some(err) = st.as_deref().and_then(|s| s.strip_prefix("error:")) {
        (false, false, Some(err.to_string()))
    } else {
        (false, true, None)
    }
}

fn m4a_cache_key_and_path(app_root: &Path, anime_id: &str, filename: &str) -> (String, PathBuf) {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in format!("m4a:{}/{}", anime_id, filename).as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let key = format!("{:016x}", h);
    let path = app_root
        .join("data")
        .join("m4a_cache")
        .join(format!("{}.m4a", key));
    (key, path)
}

static M4A_JOBS: std::sync::OnceLock<Mutex<HashMap<String, String>>> = std::sync::OnceLock::new();

fn run_audio_only_m4a_extract(src_input: &str, out_path: &Path, jpn_audio_idx: Option<usize>) -> bool {
    let tmp_path = out_path.with_extension("m4a.tmp");
    let _ = fs::remove_file(&tmp_path);
    let audio_map = jpn_audio_idx
        .map(|i| format!("0:{}", i))
        .unwrap_or_else(|| "0:a:0?".to_string());
    let try_enc = |enc: &str| -> bool {
        let _ = fs::remove_file(&tmp_path);
        let ok = Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                src_input,
                "-map",
                &audio_map,
                "-vn",
                "-sn",
                "-dn",
                "-c:a",
                enc,
                "-ac",
                "2",
                "-b:a",
                "128k",
                "-movflags",
                "+faststart",
                "-f",
                "ipod",
                &tmp_path.to_string_lossy(),
            ])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        ok && tmp_path.is_file()
            && fs::metadata(&tmp_path).map(|m| m.len() > 16_384).unwrap_or(false)
    };
    let ok = if cfg!(target_os = "macos") {
        try_enc("aac_at") || try_enc("aac")
    } else {
        try_enc("aac")
    };
    if ok && fs::rename(&tmp_path, out_path).is_ok() {
        return true;
    }
    let _ = fs::remove_file(&tmp_path);
    false
}

fn ensure_m4a_started(
    app_root: PathBuf,
    src_input: String,
    cache_key: String,
    out_path: PathBuf,
    jpn_audio_idx: Option<usize>,
) -> (bool, bool, Option<String>) {
    if out_path.is_file() {
        return (true, false, None);
    }
    let jobs = M4A_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
    let need_spawn = {
        let mut g = jobs.lock().unwrap();
        match g.get(&cache_key).map(|s| s.as_str()) {
            Some("running") => false,
            _ => {
                g.insert(cache_key.clone(), "running".to_string());
                true
            }
        }
    };
    if need_spawn {
        let cache_dir = app_root.join("data").join("m4a_cache");
        let _ = fs::create_dir_all(&cache_dir);
        // Keep up to 16 cached driving-mode .m4a tracks (~20MB each -> tiny footprint, instant binge/drive!)
        if let Ok(rd) = fs::read_dir(&cache_dir) {
            let mut files: Vec<(std::time::SystemTime, PathBuf)> = rd
                .flatten()
                .filter(|e| {
                    let p = e.path();
                    p.is_file() && p.extension().and_then(|x| x.to_str()) == Some("m4a")
                })
                .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                .collect();
            files.sort_by_key(|(mt, _)| *mt);
            while files.len() >= 16 {
                if let Some((_, old)) = files.first().cloned() {
                    let _ = fs::remove_file(&old);
                    files.remove(0);
                }
            }
        }
        let key_c = cache_key.clone();
        let out_c = out_path.clone();
        thread::spawn(move || {
            let ok = run_audio_only_m4a_extract(&src_input, &out_c, jpn_audio_idx);
            let jobs = M4A_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
            let mut g = jobs.lock().unwrap();
            if ok {
                g.remove(&key_c);
            } else {
                g.insert(key_c, "error:Audio extraction failed".to_string());
            }
        });
    }
    let st = jobs.lock().unwrap().get(&cache_key).cloned();
    if out_path.is_file() {
        (true, false, None)
    } else if let Some(err) = st.as_deref().and_then(|s| s.strip_prefix("error:")) {
        (false, false, Some(err.to_string()))
    } else {
        (false, true, None)
    }
}

fn get_or_probe_media_audio(
    state_arc: &Arc<Mutex<SharedState>>,
    anime_id: &str,
    filename: &str,
    src_input: &str,
) -> AudioProbeInfo {
    let cache_k = format!("{}/{}", anime_id, filename);
    if let Some(hit) = state_arc.lock().unwrap().audio_probe_cache.get(&cache_k).cloned() {
        return hit;
    }
    let info = probe_media_audio(src_input);
    {
        let mut st = state_arc.lock().unwrap();
        st.audio_probe_cache.insert(cache_k, info.clone());
        // Opportunistically backfill missing episode duration_secs in memory so players never guess!
        if info.duration_secs.is_finite() && info.duration_secs > 1.0 {
            if let Some(anime) = st.library.iter_mut().find(|a| a.id == anime_id) {
                if let Some(ep) = anime.episodes.iter_mut().find(|e| e.filename.as_deref() == Some(filename)) {
                    if ep.duration_secs.unwrap_or(0) == 0 {
                        ep.duration_secs = Some(info.duration_secs.round() as u64);
                    }
                }
            }
        }
    }
    info
}

fn handle_stream(req: Request, file_path: &Path) {
    let mut file = match File::open(file_path) {
        Ok(f) => f,
        Err(_) => {
            respond_err(req, 404, "Audio file not found");
            return;
        }
    };
    let file_len = match file.metadata() {
        Ok(m) => m.len(),
        Err(_) => {
            respond_err(req, 500, "Could not inspect audio file");
            return;
        }
    };
    let mime = mime_for_ext(file_path);

    if req.method() == &Method::Head {
        let resp = Response::empty(StatusCode(200))
            .with_header(Header::from_bytes("Content-Type", mime).unwrap())
            .with_header(Header::from_bytes("Accept-Ranges", "bytes").unwrap())
            .with_header(Header::from_bytes("Content-Length", file_len.to_string()).unwrap());
        let _ = req.respond(resp);
        return;
    }

    let range_hdr = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());

    if let Some(rh) = range_hdr {
        if let Some(spec) = rh.strip_prefix("bytes=") {
            let parts: Vec<&str> = spec.split(',').next().unwrap_or("").split('-').collect();
            if parts.len() == 2 {
                let start: u64 = parts[0].trim().parse().unwrap_or(0);
                let end: u64 = if parts[1].trim().is_empty() {
                    // Stream in smooth 1 MB chunks or up to EOF
                    (start + 1_048_575).min(file_len.saturating_sub(1))
                } else {
                    parts[1]
                        .trim()
                        .parse::<u64>()
                        .unwrap_or(file_len.saturating_sub(1))
                        .min(file_len.saturating_sub(1))
                };
                if start >= file_len || start > end {
                    let resp = Response::empty(StatusCode(416)).with_header(
                        Header::from_bytes("Content-Range", format!("bytes */{}", file_len))
                            .unwrap(),
                    );
                    let _ = req.respond(resp);
                    return;
                }
                let chunk_len = (end - start) + 1;
                if file.seek(SeekFrom::Start(start)).is_ok() {
                    let mut buf = vec![0u8; chunk_len as usize];
                    if file.read_exact(&mut buf).is_ok() {
                        let is_immutable_seg = file_path
                            .extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.eq_ignore_ascii_case("ts") || e.eq_ignore_ascii_case("m4s"))
                            .unwrap_or(false)
                            || file_path.file_name().and_then(|n| n.to_str()) == Some("init.mp4");
                        let cache_hdr = if is_immutable_seg {
                            "public, max-age=86400, immutable"
                        } else {
                            "private, max-age=3600"
                        };
                        let resp = Response::from_data(buf)
                            .with_status_code(StatusCode(206))
                            .with_header(Header::from_bytes("Content-Type", mime).unwrap())
                            .with_header(Header::from_bytes("Accept-Ranges", "bytes").unwrap())
                            .with_header(
                                Header::from_bytes(
                                    "Content-Range",
                                    format!("bytes {}-{}/{}", start, end, file_len),
                                )
                                .unwrap(),
                            )
                            .with_header(Header::from_bytes("Cache-Control", cache_hdr).unwrap());
                        let _ = req.respond(resp);
                        return;
                    }
                }
            }
        }
    }

    let resp = Response::from_file(file)
        .with_status_code(StatusCode(200))
        .with_header(Header::from_bytes("Content-Type", mime).unwrap())
        .with_header(Header::from_bytes("Accept-Ranges", "bytes").unwrap());
    let _ = req.respond(resp);
}

/// Resolves active AI auth:
/// (1) Gemini API key (aistudio.google.com/apikey — fast, reliable, token-efficient),
/// (2) Google OAuth 2.0 Bearer with automatic token refresh.
fn resolve_ai_auth(state_arc: &Arc<Mutex<SharedState>>) -> Result<AiAuth, String> {
    let (mut oauth_sec, api_key, host_key) = {
        let st = state_arc.lock().unwrap();
        (
            st.google_oauth.clone(),
            st.data.config.gemini_api_key.clone(),
            st.host_gemini_api_key.clone(),
        )
    };
    if !api_key.trim().is_empty() {
        return Ok(AiAuth::ApiKey(api_key));
    }
    if !host_key.trim().is_empty() {
        return Ok(AiAuth::ApiKey(host_key));
    }
    if !oauth_sec.access_token.trim().is_empty() || !oauth_sec.refresh_token.trim().is_empty() {
        let now = oauth::now_unix_secs();
        if oauth_sec.access_token.trim().is_empty() || now >= oauth_sec.expires_at_unix.saturating_sub(60) {
            oauth::refresh_google_token(&mut oauth_sec)?;
            let mut st = state_arc.lock().unwrap();
            st.google_oauth = oauth_sec.clone();
            st.save();
        }
        return Ok(AiAuth::Bearer(oauth_sec.access_token));
    }
    Err("Add a Gemini API key in Settings first".into())
}

#[derive(Deserialize)]
struct AiAskReq {
    message: String,
    #[serde(default)]
    history: Vec<AgentMessage>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    timestamp: Option<f64>,
    #[serde(default)]
    context_lines: Vec<String>,
    #[serde(default)]
    visible_tokens: Vec<String>,
}

#[derive(Deserialize)]
struct YtAddReq {
    url: String,
}

#[derive(Deserialize)]
struct CloudSyncReq {
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    secret: Option<String>,
}

fn find_ffmpeg() -> Option<PathBuf> {
    for p in ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"] {
        let pb = PathBuf::from(p);
        if pb.exists() {
            return Some(pb);
        }
    }
    if let Ok(pv) = std::env::var("PATH") {
        for dir in std::env::split_paths(&pv) {
            for name in ["ffmpeg.exe", "ffmpeg"] {
                let p = dir.join(name);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Runs local `whisper-cli` to generate speech-synced Japanese `.srt` subtitles for any local OR R2-streamed audio/video file.
/// Always prefers the Japanese audio track (`jpn`/`ja`) on dual-audio MKVs so English dubs are never transcribed!
fn run_whisper_for_file(exe: &Path, model: &Path, media_path: &Path, remote_url: Option<&str>) -> Result<PathBuf, String> {
    if let Some(parent) = media_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let out_base = media_path.with_extension("");
    let srt_path = media_path.with_extension("srt");
    let use_remote = !media_path.is_file();
    let src_input = if !use_remote {
        media_path.to_string_lossy().to_string()
    } else if let Some(u) = remote_url.filter(|s| !s.trim().is_empty()) {
        u.to_string()
    } else {
        return Err("Episode media file not found locally or in cloud storage".into());
    };
    let ext = media_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let needs_ffmpeg = use_remote || matches!(ext.as_str(), "mkv" | "mp4" | "m4v" | "mov" | "webm" | "m4a" | "aac" | "opus");
    let mut temp_wav: Option<PathBuf> = None;
    let input_path = if needs_ffmpeg {
        let Some(ff) = find_ffmpeg() else {
            return Err("ffmpeg not found (needed to extract audio from video for Whisper)".into());
        };
        let wav = std::env::temp_dir().join(format!(
            "mingo_whisper_{}.wav",
            timeutil::now_unix_secs()
        ));
        let mut extracted = false;
        // Prefer Japanese audio stream on dual-audio MKVs; fall back cleanly to first audio stream
        for map_spec in ["0:a:m:language:jpn", "0:a:m:language:ja", "0:a:0"] {
            let _ = fs::remove_file(&wav);
            let mut fcmd = Command::new(&ff);
            fcmd.args(["-y", "-i", &src_input, "-map", map_spec, "-vn", "-ac", "1", "-ar", "16000", "-f", "wav"])
                .arg(&wav);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                fcmd.creation_flags(0x0800_0000);
            }
            if let Ok(fout) = fcmd.output() {
                if fout.status.success() && wav.metadata().map(|m| m.len() > 1024).unwrap_or(false) {
                    extracted = true;
                    break;
                }
            }
        }
        if !extracted {
            let _ = fs::remove_file(&wav);
            return Err("ffmpeg audio extraction failed".into());
        }
        temp_wav = Some(wav.clone());
        wav
    } else {
        media_path.to_path_buf()
    };

    let mut cmd = Command::new(exe);
    cmd.arg("-m")
        .arg(model)
        .arg("-l")
        .arg("ja")
        .arg("-t")
        .arg("8")
        .arg("-ml")
        .arg("72")
        .arg("-sow")
        .arg("-osrt")
        .arg("-of")
        .arg(&out_base)
        .arg(&input_path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    let res = cmd.output();
    if let Some(tw) = temp_wav {
        let _ = fs::remove_file(tw);
    }
    match res {
        Ok(out) if out.status.success() && srt_path.exists() => Ok(srt_path),
        Ok(out) => {
            let err_txt = String::from_utf8_lossy(&out.stderr);
            let tail: String = err_txt.chars().rev().take(200).collect::<String>().chars().rev().collect();
            Err(format!("Whisper failed: {}", tail.trim()))
        }
        Err(e) => Err(format!("Failed to launch whisper-cli: {}", e)),
    }
}

/// Spawns background cover thumbnailing + Japanese subtitle matching (`kitsunekko-mirror` + Whisper fallback)
/// whenever a series is added/uploaded or auto-catalogued from a magnet.
fn set_ingest_job(state_arc: &Arc<Mutex<SharedState>>, anime_id: &str, stage: &str, label: &str, progress_pct: u8) {
    let mut st = state_arc.lock().unwrap();
    st.ingest_jobs.insert(
        anime_id.to_string(),
        IngestJobStatus {
            anime_id: anime_id.to_string(),
            stage: stage.to_string(),
            label: label.to_string(),
            progress_pct,
        },
    );
}

fn clear_ingest_job(state_arc: &Arc<Mutex<SharedState>>, anime_id: &str) {
    let mut st = state_arc.lock().unwrap();
    st.ingest_jobs.remove(anime_id);
}

fn build_skip_inputs_for_series(state_arc: &Arc<Mutex<SharedState>>, anime_id: &str) -> Option<(PathBuf, Vec<skip::SkipEpisodeInput>)> {
    let st = state_arc.lock().unwrap();
    let series = st.library.iter().find(|a| a.id == anime_id)?;
    let sdir = st.media_root.join(anime_id);
    let r2_u = if !st.host_cloud_sync_url.trim().is_empty() {
        st.host_cloud_sync_url.trim().to_string()
    } else {
        st.data.config.cloud_sync_url.trim().to_string()
    };
    let secret = st.cloud_sync_secret.clone();
    let mut out = Vec::new();
    for ep in &series.episodes {
        let Some(fname) = ep.filename.as_ref() else { continue };
        let lp = sdir.join(fname);
        let input = if lp.is_file() {
            lp.to_string_lossy().to_string()
        } else if !r2_u.is_empty() {
            cloud_sync::remote_stream_url(&r2_u, &secret, anime_id, fname)
        } else {
            continue;
        };
        out.push(skip::SkipEpisodeInput {
            episode_id: ep.id.clone(),
            season: ep.season,
            duration_secs: ep.duration_secs.unwrap_or(1440) as f64,
            media_input: input,
        });
    }
    Some((sdir, out))
}

fn spawn_detect_series_skip(state_arc: &Arc<Mutex<SharedState>>, anime_id: String, force: bool) {
    let st_arc = Arc::clone(state_arc);
    std::thread::spawn(move || {
        let Some((sdir, inputs)) = build_skip_inputs_for_series(&st_arc, &anime_id) else {
            return;
        };
        if inputs.len() < 2 {
            return;
        }
        if !force {
            if let Some(existing) = skip::load_series_skip(&sdir) {
                if !existing.episodes.is_empty() && existing.episodes.len() >= inputs.len() / 2 {
                    return;
                }
            }
        }
        eprintln!("[skip] Detecting intro/outro waveform signatures for {} ({} eps)…", anime_id, inputs.len());
        let store = skip::detect_series_skips(&inputs);
        let intro_cnt = store.episodes.values().filter(|e| e.intro.is_some()).count();
        let outro_cnt = store.episodes.values().filter(|e| e.outro.is_some()).count();
        skip::save_series_skip(&sdir, &store);
        eprintln!("[skip] {} complete: {} intros, {} outros detected.", anime_id, intro_cnt, outro_cnt);
    });
}

fn spawn_background_library_skip_scanner(state_arc: &Arc<Mutex<SharedState>>) {
    let st_arc = Arc::clone(state_arc);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(12));
        let series_ids: Vec<(String, PathBuf, usize)> = {
            let st = st_arc.lock().unwrap();
            st.library
                .iter()
                .filter(|a| a.id != "example-japanese-stories")
                .map(|a| (a.id.clone(), st.media_root.join(&a.id), a.episodes.iter().filter(|e| e.available).count()))
                .filter(|(_, _, cnt)| *cnt >= 2)
                .collect()
        };
        for (sid, sdir, cnt) in series_ids {
            if let Some(existing) = skip::load_series_skip(&sdir) {
                if !existing.episodes.is_empty() && existing.episodes.len() >= cnt / 2 {
                    continue;
                }
            }
            if let Some((dir, inputs)) = build_skip_inputs_for_series(&st_arc, &sid) {
                if inputs.len() >= 2 {
                    eprintln!("[skip] Background library scan: {} ({} eps)…", sid, inputs.len());
                    let store = skip::detect_series_skips(&inputs);
                    let ic = store.episodes.values().filter(|e| e.intro.is_some()).count();
                    let oc = store.episodes.values().filter(|e| e.outro.is_some()).count();
                    skip::save_series_skip(&dir, &store);
                    eprintln!("[skip] {} done: {} intros, {} outros.", sid, ic, oc);
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    });
}

fn spawn_auto_match_subtitles(state_arc: &Arc<Mutex<SharedState>>, anime_id: String) {
    spawn_detect_series_skip(state_arc, anime_id.clone(), false);
    set_ingest_job(state_arc, &anime_id, "metadata", "Fetching anime info, cover & episode titles…", 15);
    let st_clone = Arc::clone(state_arc);
    thread::spawn(move || {
        let (app_root, media_root, series_opt, whisper_opt) = {
            let st = st_clone.lock().unwrap();
            let s = st.library.iter().find(|a| a.id == anime_id).cloned();
            (st.app_root.clone(), st.media_root.clone(), s, st.find_whisper())
        };
        let Some(series) = series_opt else {
            clear_ingest_job(&st_clone, &anime_id);
            return;
        };
        let mut changed = false;
        // 1. Fetch official title, JP title, HD cover art & ALL seasons/episode titles (AniList + TVMaze)
        if let Ok(true) = crate::kitsunekko::fetch_series_metadata_and_cover(&media_root, &series) {
            changed = true;
            st_clone.lock().unwrap().rescan();
        }
        // 2. Tier 1: Extract frame-accurate embedded Japanese/bilingual subs AND ensure Japanese default audio track!
        let local_all: Vec<(String, PathBuf, bool)> = {
            let st = st_clone.lock().unwrap();
            st.library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|s| {
                    s.episodes
                        .iter()
                        .filter(|e| e.available)
                        .filter_map(|e| {
                            e.filename
                                .as_ref()
                                .map(|f| (f.clone(), st.media_root.join(&anime_id).join(f), e.has_subtitles))
                        })
                        .filter(|(_, p, _)| p.exists())
                        .collect()
                })
                .unwrap_or_default()
        };
        if !local_all.is_empty() {
            let total = local_all.len();
            for (idx, (fname, mp, has_sub)) in local_all.into_iter().enumerate() {
                let pct = 22 + (((idx + 1) * 32) / total.max(1)) as u8;
                set_ingest_job(
                    &st_clone,
                    &anime_id,
                    "subtitles",
                    &format!("Preparing JP audio & subtitles ({}/{})…", idx + 1, total),
                    pct.min(54),
                );
                // Extract embedded JP subs FIRST (before remuxing strips non-JP tracks!)
                if !has_sub {
                    let stem = Path::new(&fname)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("sub");
                    let out_srt = media_root.join(&anime_id).join(format!("{}.srt", stem));
                    if crate::subs::extract_embedded_jp_subtitles(&mp, &out_srt) {
                        changed = true;
                    }
                }
                // Always ensure Japanese audio is Track 0 on multi-audio MKVs (zero re-encoding, preserves seeding copy!)
                if crate::subs::ensure_japanese_default_audio(&mp) {
                    changed = true;
                }
            }
            if changed {
                st_clone.lock().unwrap().rescan();
            }
        }
        // 3. Tier 2: Auto-match remaining Japanese subtitles from kitsunekko-mirror + auto-sync timing
        let series_refreshed = {
            let st = st_clone.lock().unwrap();
            st.library.iter().find(|a| a.id == anime_id).cloned()
        };
        if let Some(series_now) = series_refreshed {
            let needs_subs = series_now.episodes.iter().any(|e| e.available && !e.has_subtitles);
            if needs_subs {
                set_ingest_job(&st_clone, &anime_id, "subtitles", "Matching & syncing Japanese subtitles…", 58);
                if let Ok(res) = crate::kitsunekko::match_series_subtitles(&app_root, &media_root, &series_now, None) {
                    if res.downloaded > 0 {
                        changed = true;
                    }
                }
            }
        }
        if changed {
            st_clone.lock().unwrap().rescan();
        }
        // 4. Tier 3: Whisper speech-synced fallback for any local episode still missing subtitles
        if let Some((w_exe, w_model)) = whisper_opt {
            let missing_eps: Vec<PathBuf> = {
                let st = st_clone.lock().unwrap();
                st.library
                    .iter()
                    .find(|a| a.id == anime_id)
                    .map(|s| {
                        s.episodes
                            .iter()
                            .filter(|e| e.available && !e.has_subtitles)
                            .filter_map(|e| e.filename.as_ref().map(|f| st.media_root.join(&anime_id).join(f)))
                            .filter(|p| p.exists())
                            .collect()
                    })
                    .unwrap_or_default()
            };
            let total_missing = missing_eps.len();
            let mut w_changed = false;
            for (idx, mp) in missing_eps.into_iter().enumerate() {
                let pct = 65 + (((idx + 1) * 30) / total_missing.max(1)) as u8;
                set_ingest_job(
                    &st_clone,
                    &anime_id,
                    "timing",
                    &format!("Timing subtitles ({}/{})…", idx + 1, total_missing),
                    pct.min(95),
                );
                if run_whisper_for_file(&w_exe, &w_model, &mp, None).is_ok() {
                    w_changed = true;
                }
            }
            if w_changed {
                st_clone.lock().unwrap().rescan();
            }
        }
        clear_ingest_job(&st_clone, &anime_id);
        // 5. Only offload to R2 AFTER cover art + embedded sub extraction + Kitsunekko/Whisper timing are 100% finished!
        spawn_offload_series_to_r2(&st_clone, anime_id);
    });
}

fn ensure_episode_thumb_before_offload(series_dir: &Path, anime_id: &str, ep_id: &str, media_path: &Path) {
    let ext = media_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "mkv" | "mp4" | "m4v" | "webm" | "mov" | "avi") {
        return;
    }
    let safe_eid: String = ep_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    let thumbs_dir = series_dir.join(".thumbs");
    let thumb_path = thumbs_dir.join(format!("{}.jpg", safe_eid));
    if thumb_path.is_file() {
        return;
    }
    let _ = fs::create_dir_all(&thumbs_dir);
    let mut h: u64 = 5381;
    for b in format!("{}:{}", anime_id, ep_id).bytes() {
        h = h.wrapping_mul(33).wrapping_add(b as u64);
    }
    let seek_secs = 160 + (h % 900);
    let ok = Command::new("ffmpeg")
        .args([
            "-v", "error", "-ss", &seek_secs.to_string(),
            "-i", &media_path.to_string_lossy(),
            "-vframes", "1", "-vf", "scale=320:-1", "-q:v", "4", "-y",
            &thumb_path.to_string_lossy(),
        ])
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ok || !thumb_path.is_file() {
        let _ = Command::new("ffmpeg")
            .args([
                "-v", "error", "-ss", "20",
                "-i", &media_path.to_string_lossy(),
                "-vframes", "1", "-vf", "scale=320:-1", "-q:v", "4", "-y",
                &thumb_path.to_string_lossy(),
            ])
            .status();
    }
}

/// Uploads all local media & subtitles of a series to Cloudflare R2 (`kiku-media`),
/// pre-caches episode thumbnails locally, removes the heavy local video/audio files once verified in R2,
/// and cleans up the duplicate completed torrent folder in `data/seeder/downloads/` to reclaim Mac SSD space!
fn offload_series_to_r2_sync(state_arc: &Arc<Mutex<SharedState>>, anime_id: &str) {
    let (url, secret, app_root, series_dir, ep_ids_by_file) = {
        let st = state_arc.lock().unwrap();
        let u = if !st.host_cloud_sync_url.trim().is_empty() {
            st.host_cloud_sync_url.trim().to_string()
        } else {
            st.data.config.cloud_sync_url.trim().to_string()
        };
        let mut map: HashMap<String, String> = HashMap::new();
        if let Some(ser) = st.library.iter().find(|a| a.id == anime_id) {
            for ep in &ser.episodes {
                if let Some(ref f) = ep.filename {
                    map.insert(f.clone(), ep.id.clone());
                }
            }
        }
        (
            u,
            st.cloud_sync_secret.trim().to_string(),
            st.app_root.clone(),
            st.media_root.join(anime_id),
            map,
        )
    };
    if url.is_empty() || !series_dir.is_dir() {
        return;
    }

    // Fetch current R2 inventory so already-uploaded files are skipped cleanly!
    let mut remote_sizes: HashMap<String, u64> = HashMap::new();
    if let Ok(files) = cloud_sync::list_remote_media(&url, &secret) {
        for f in &files {
            remote_sizes.insert(f.key.clone(), f.size);
        }
        let mut st = state_arc.lock().unwrap();
        st.remote_media = files;
    }

    let Ok(entries) = fs::read_dir(&series_dir) else {
        return;
    };
    let mut items: Vec<(String, PathBuf, bool, u64)> = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(fname) = path.file_name().and_then(|s| s.to_str()).map(|s| s.to_string()) else {
            continue;
        };
        let is_media = crate::library::is_audio_file(&path);
        let is_sub = matches!(
            path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str(),
            "srt" | "vtt" | "ass" | "ssa"
        );
        if !is_media && !is_sub {
            continue;
        }
        let sz = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        items.push((fname, path, is_media, sz));
    }
    items.sort_by(|a, b| a.0.cmp(&b.0));

    let media_total = items.iter().filter(|x| x.2).count();
    if media_total == 0 {
        // Already zero local videos — still ensure duplicate seeder download folder is cleaned up!
        let _ = crate::seeder::cleanup_offloaded_torrent(&app_root, anime_id);
        return;
    }

    let mut media_done = 0usize;
    let mut all_media_ok = true;

    for (fname, path, is_media, sz) in items {
        let key = format!("media/{}/{}", anime_id, fname);
        if is_media {
            media_done += 1;
            {
                let mut st = state_arc.lock().unwrap();
                st.r2_offload_status = format!("Offloading {} ({}/{}) → R2", anime_id, media_done, media_total);
            }
            // Pre-generate cached scene thumbnail BEFORE deleting local video!
            if let Some(ep_id) = ep_ids_by_file.get(&fname) {
                ensure_episode_thumb_before_offload(&series_dir, anime_id, ep_id, &path);
            }
            // If this local MKV has browser-incompatible audio (e.g. Dolby AC-3/DTS) or non-Japanese track 0,
            // losslessly remux video + convert Japanese audio to stereo AAC (~1.5s locally) BEFORE R2 upload!
            if path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("mkv")).unwrap_or(false) {
                let pinfo = probe_media_audio(&path.to_string_lossy());
                if pinfo.needs_aac_remux {
                    let fixed_tmp = path.with_extension("aac_fixed.mkv");
                    if run_lossless_aac_remux(&path.to_string_lossy(), &fixed_tmp, pinfo.jpn_audio_idx) {
                        let _ = fs::rename(&fixed_tmp, &path);
                    }
                }
            }
        }
        let sz = fs::metadata(&path).map(|m| m.len()).unwrap_or(sz);

        let already_in_r2 = remote_sizes.get(&key).copied() == Some(sz) && sz > 0;
        let ok = if already_in_r2 {
            true
        } else {
            let ct = mime_for_ext(&path);
            cloud_sync::upload_media_file(&url, &secret, anime_id, &fname, &path, ct).is_ok()
        };

        if ok {
            if is_media {
                // Refresh remote_media BEFORE deleting local copy so episode never flickers unavailable!
                if !already_in_r2 {
                    let mut st = state_arc.lock().unwrap();
                    if !st.remote_media.iter().any(|m| m.key == key) {
                        st.remote_media.push(cloud_sync::RemoteMediaFile { key: key.clone(), size: sz });
                    }
                    st.rescan();
                }
                let _ = fs::remove_file(&path);
            }
        } else if is_media {
            all_media_ok = false;
        }
    }

    if let Ok(files) = cloud_sync::list_remote_media(&url, &secret) {
        let mut st = state_arc.lock().unwrap();
        st.remote_media = files;
        st.rescan();
    }

    if all_media_ok {
        let _ = crate::seeder::cleanup_offloaded_torrent(&app_root, anime_id);
    }

    {
        let mut st = state_arc.lock().unwrap();
        st.r2_offload_status.clear();
    }
}

fn spawn_offload_series_to_r2(state_arc: &Arc<Mutex<SharedState>>, anime_id: String) {
    let st_clone = Arc::clone(state_arc);
    thread::spawn(move || {
        offload_series_to_r2_sync(&st_clone, &anime_id);
    });
}

/// Continuous autonomous daemon:
/// 1. Auto-catalogues completed aria2c torrents even when nobody has the Seeder tab open.
/// 2. Runs cover/subtitle ingest on any un-ingested series before offloading.
/// 3. Resumable Cloudflare R2 offload for every local anime video -> cleans up Mac SSD copies & duplicate torrent folders!
fn spawn_background_r2_offloader(state_arc: &Arc<Mutex<SharedState>>) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static OFFLOAD_RUNNING: AtomicBool = AtomicBool::new(false);

    let st_clone = Arc::clone(state_arc);
    thread::spawn(move || {
        // Initial boot: fetch R2 inventory right away so offloaded shows are instantly playable!
        {
            let (url, secret) = {
                let st = st_clone.lock().unwrap();
                let u = if !st.host_cloud_sync_url.trim().is_empty() {
                    st.host_cloud_sync_url.trim().to_string()
                } else {
                    st.data.config.cloud_sync_url.trim().to_string()
                };
                (u, st.cloud_sync_secret.trim().to_string())
            };
            if !url.is_empty() {
                if let Ok(files) = cloud_sync::list_remote_media(&url, &secret) {
                    let mut st = st_clone.lock().unwrap();
                    st.remote_media = files;
                    st.rescan();
                }
            }
        }

        thread::sleep(std::time::Duration::from_secs(4));
        loop {
            // 0. Episode-by-episode streaming torrent pipeline (downloads ≤2 episodes -> offloads to R2 -> deletes local!)
            let (app_root, media_root, has_r2) = {
                let st = st_clone.lock().unwrap();
                let u = if !st.host_cloud_sync_url.trim().is_empty() {
                    st.host_cloud_sync_url.trim().to_string()
                } else {
                    st.data.config.cloud_sync_url.trim().to_string()
                };
                (st.app_root.clone(), st.media_root.clone(), !u.is_empty())
            };

            let stream_ready = crate::seeder::tick_streaming_batches(&app_root, &media_root);
            if !stream_ready.is_empty() {
                st_clone.lock().unwrap().rescan();
                for win in stream_ready {
                    if has_r2 {
                        OFFLOAD_RUNNING.store(true, Ordering::SeqCst);
                        offload_series_to_r2_sync(&st_clone, &win.series_id);
                        OFFLOAD_RUNNING.store(false, Ordering::SeqCst);
                        crate::seeder::finish_stream_window_offload(&app_root, &win);
                    }
                    if win.trigger_subs {
                        spawn_auto_match_subtitles(&st_clone, win.series_id.clone());
                    }
                }
            }

            // 1. Auto-catalogue any newly finished non-windowed (1–2 ep) torrent downloads
            let newly = crate::seeder::auto_catalogue_completed(&app_root, &media_root);
            if !newly.is_empty() {
                st_clone.lock().unwrap().rescan();
                for sid in newly {
                    spawn_auto_match_subtitles(&st_clone, sid);
                }
            }

            // 2. Resumable R2 offload for any local anime video files not yet offloaded
            if has_r2 && !OFFLOAD_RUNNING.swap(true, Ordering::SeqCst) {
                let candidates: Vec<(String, bool)> = {
                    let st = st_clone.lock().unwrap();
                    let deleted = crate::library::load_deleted_anime(&st.media_root);
                    let mut out = Vec::new();
                    if let Ok(entries) = fs::read_dir(&st.media_root) {
                        for ent in entries.flatten() {
                            if !ent.path().is_dir() { continue; }
                            let Ok(sid) = ent.file_name().into_string() else { continue; };
                            if sid.starts_with('.') || sid == "example-japanese-stories" || deleted.contains(&sid) {
                                continue;
                            }
                            if st.ingest_jobs.contains_key(&sid) {
                                continue;
                            }
                            let mut has_local_vid = false;
                            let mut has_sub = false;
                            if let Ok(files) = fs::read_dir(ent.path()) {
                                for f in files.flatten() {
                                    let p = f.path();
                                    if !p.is_file() { continue; }
                                    if crate::library::is_audio_file(&p) { has_local_vid = true; }
                                    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
                                    if matches!(ext.as_str(), "srt" | "ass" | "vtt" | "ssa") { has_sub = true; }
                                }
                            }
                            if has_local_vid {
                                let has_meta = ent.path().join("series_meta.json").is_file();
                                let needs_ingest = !has_sub && !has_meta;
                                out.push((sid, needs_ingest));
                            }
                        }
                    }
                    out.sort_by(|a, b| a.0.cmp(&b.0));
                    out
                };

                for (sid, needs_ingest) in candidates {
                    if needs_ingest {
                        // Run cover/subtitle/metadata ingest FIRST; it chains into R2 offload at the end!
                        spawn_auto_match_subtitles(&st_clone, sid);
                    } else {
                        offload_series_to_r2_sync(&st_clone, &sid);
                    }
                }
                OFFLOAD_RUNNING.store(false, Ordering::SeqCst);
            }

            // Poll fast (5s) whenever an episode-by-episode batch or aria2c metadata fetch is running!
            let sleep_secs = if crate::seeder::has_active_stream_jobs(&app_root) { 5 } else { 10 };
            thread::sleep(std::time::Duration::from_secs(sleep_secs));
        }
    });
}

fn sync_cloud_profile_internal(
    state_arc: &Arc<Mutex<SharedState>>,
    account_id: &str,
    pull_merge: bool,
) -> Result<(), String> {
    let target_id = if account_id.trim().is_empty() {
        "default".to_string()
    } else {
        account_id.trim().to_string()
    };
    let (url, secret) = {
        let st = state_arc.lock().unwrap();
        let prof = st.get_profile_live(&target_id);
        (
            prof.config.cloud_sync_url.trim().to_string(),
            st.cloud_sync_secret.trim().to_string(),
        )
    };
    if url.is_empty() {
        return Err("Enter your Cloudflare Worker URL in Settings first".into());
    }
    let remote = if pull_merge {
        cloud_sync::pull_profile(&url, &secret, &target_id)?
    } else {
        None
    };
    let merged_to_push = {
        let mut local_opt = if let Some(rem) = remote {
            let mut local = {
                let st = state_arc.lock().unwrap();
                st.get_profile_live(&target_id)
            };
            cloud_sync::merge_profiles(&mut local, rem);
            let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
            {
                let jm_g = jm_arc.lock().unwrap();
                if let Some(ref jm) = *jm_g {
                    local.vocab.canonicalize_with_dict(jm);
                }
            }
            Some(local)
        } else {
            None
        };
        let mut st = state_arc.lock().unwrap();
        if !st.ensure_loaded_account(&target_id) {
            return Ok(());
        }
        if let Some(local) = local_opt.take() {
            st.apply_merged_profile(local);
            st.save_vocab_and_profile();
        }
        st.to_clean_profile()
    };
    cloud_sync::push_profile(&url, &secret, &target_id, &merged_to_push)?;
    // Also refresh remote R2 media listing so offloaded episodes appear across all devices!
    if let Ok(remote_files) = cloud_sync::list_remote_media(&url, &secret) {
        let mut st = state_arc.lock().unwrap();
        st.remote_media = remote_files;
        st.rescan();
    }
    Ok(())
}

/// Schedules a lightweight per-account debounced background cloud backup push (at most once every 6s)
/// strictly scoped to `account_id`. Push-only (pull_merge=false) so unmarking a word is NEVER
/// resurrected by a stale cloud copy 2 seconds later, and other online accounts NEVER cross-sync!
fn trigger_cloud_sync_async(state_arc: &Arc<Mutex<SharedState>>, account_id: &str) {
    static LAST_TRIGGERS: std::sync::OnceLock<Mutex<HashMap<String, i64>>> = std::sync::OnceLock::new();
    let target_id = if account_id.trim().is_empty() {
        "default".to_string()
    } else {
        account_id.trim().to_string()
    };
    let has_url = {
        let st = state_arc.lock().unwrap();
        !st.get_profile_live(&target_id).config.cloud_sync_url.trim().is_empty()
    };
    if !has_url {
        return;
    }
    let now = timeutil::now_unix_secs();
    {
        let mut map = LAST_TRIGGERS
            .get_or_init(|| Mutex::new(HashMap::new()))
            .lock()
            .unwrap();
        let prev = *map.get(&target_id).unwrap_or(&0);
        if now - prev < 6 {
            return;
        }
        map.insert(target_id.clone(), now);
    }
    let st_clone = Arc::clone(state_arc);
    thread::spawn(move || {
        thread::sleep(std::time::Duration::from_secs(2));
        let _ = sync_cloud_profile_internal(&st_clone, &target_id, false);
    });
}

#[derive(Deserialize)]
struct OAuthStartReq {
    #[serde(default)]
    client_id: Option<String>,
    #[serde(default)]
    client_secret: Option<String>,
}

fn series_name_set(media_root: &Path, anime_id: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    for ch in crate::kitsunekko::load_series_characters(media_root, anime_id) {
        let nat_clean = ch.native.replace(' ', "");
        if nat_clean.chars().count() >= 2 {
            set.insert(nat_clean);
        }
        for a in ch.aliases {
            if a.chars().count() >= 2 {
                set.insert(a);
            }
        }
    }
    set
}

fn tokenize_cues(
    cues: &[subs::SubtitleCue],
    morph_arc: &Arc<Mutex<Option<MorphAnalyzer>>>,
    jmdict_arc: &Arc<Mutex<Option<LocalJmDict>>>,
    jmnedict_arc: &Arc<Mutex<Option<LocalNameDict>>>,
    freq_arc: &Arc<Mutex<Option<FreqStore>>>,
    series_names: Option<&HashSet<String>>,
    vocab: &VocabStore,
) -> Vec<serde_json::Value> {
    let guard = morph_arc.lock().unwrap();
    let dict_guard = jmdict_arc.lock().unwrap();
    let name_guard = jmnedict_arc.lock().unwrap();
    let freq_guard = freq_arc.lock().unwrap();
    let dict_ref = dict_guard.as_ref();
    let name_ref = name_guard.as_ref();
    let freq_ref = freq_guard.as_ref();
    let km = KnowledgeModel::build(vocab);
    cues.iter()
        .map(|c| {
            let tokens: Vec<serde_json::Value> = if let Some(ref analyzer) = *guard {
                analyzer
                    .tokenize_line_full(&c.text, dict_ref, name_ref, series_names)
                    .into_iter()
                    .map(|mut tk: MorphToken| {
                        // Bidirectional kanji<->kana known-word alias unification:
                        // If user already knows `凄い` and subtitle writes `すごい` (or knows `すごい` and subtitle writes `凄い`),
                        // unify the token's lemma to their known form so it NEVER flickers back to unknown!
                        if !tk.ignore && !vocab.known.contains(&tk.lemma) && !vocab.ignored.contains(&tk.lemma) {
                            if let Some(d) = dict_ref {
                                if let Some(k_alias) = d.find_known_kanji_alias(&tk.lemma, &vocab.known) {
                                    tk.lemma = k_alias;
                                } else if !tk.reading.is_empty() && vocab.known.contains(&tk.reading) {
                                    if d.find_known_kanji_alias(&tk.reading, &std::collections::BTreeSet::from([tk.lemma.clone()])).is_some() {
                                        tk.lemma = tk.reading.clone();
                                    }
                                }
                            }
                        }
                        let likely = tk.content
                            && !tk.ignore
                            && !vocab.known.contains(&tk.lemma)
                            && !vocab.ignored.contains(&tk.lemma)
                            && km.is_likely_known_with_freq(&tk.lemma, dict_ref, freq_ref);
                        let dict_stars = if !tk.ignore {
                            let s = freq_ref
                                .map(|f| f.dict_star_score(&tk.lemma, &tk.reading))
                                .unwrap_or_else(|| {
                                    if dict_ref.map(|d| d.is_common_word(&tk.lemma)).unwrap_or(false) {
                                        3.8
                                    } else {
                                        1.2
                                    }
                                });
                            (s * 100.0).round() / 100.0
                        } else {
                            0.0
                        };
                        serde_json::json!({
                            "surface": tk.surface,
                            "lemma": tk.lemma,
                            "reading": tk.reading,
                            "pos": tk.pos,
                            "sub_pos": tk.sub_pos,
                            "ignore": tk.ignore,
                            "content": tk.content,
                            "annotation": tk.annotation,
                            "likely": likely,
                            "dict_stars": dict_stars,
                        })
                    })
                    .collect()
            } else {
                Vec::new()
            };
            serde_json::json!({
                "start": c.start,
                "end": c.end,
                "text": c.text,
                "tokens": tokens,
            })
        })
        .collect()
}

fn collect_calibration_words(
    state_arc: &Arc<Mutex<SharedState>>,
    account_id: &str,
    limit: usize,
) -> Vec<CalibrationCandidate> {
    let (vocab, morph_arc, jmdict_arc, yt_subs_dir, media_root, yt_ids, lib_paths) = {
        let st = state_arc.lock().unwrap();
        let yids: Vec<String> = st.youtube.videos.iter().take(6).map(|v| v.id.clone()).collect();
        let lpaths: Vec<PathBuf> = st
            .library
            .iter()
            .flat_map(|a| {
                a.episodes.iter().filter_map(|e| {
                    e.subtitle_file
                        .as_ref()
                        .map(|sf| st.media_root.join(&a.id).join(sf))
                })
            })
            .take(6)
            .collect();
        (
            st.get_profile_live(account_id).vocab,
            Arc::clone(&st.morph),
            Arc::clone(&st.jmdict),
            st.yt_subs_dir.clone(),
            st.media_root.clone(),
            yids,
            lpaths,
        )
    };
    let _ = media_root;
    let mut sub_paths: Vec<PathBuf> = yt_ids
        .iter()
        .filter_map(|id| youtube::find_sub_file(&yt_subs_dir, id))
        .collect();
    sub_paths.extend(lib_paths);

    let mut lemmas: Vec<String> = Vec::new();
    let mp_g = morph_arc.lock().unwrap();
    let jm_g = jmdict_arc.lock().unwrap();
    if let Some(ref mp) = *mp_g {
        for p in sub_paths.iter().take(8) {
            if let Ok(cues) = subs::load_subtitles(p) {
                for c in cues.iter().take(120) {
                    for tk in mp.tokenize_line(&c.text, jm_g.as_ref()) {
                        if tk.content && !tk.ignore {
                            lemmas.push(tk.lemma);
                        }
                    }
                }
            }
        }
    }
    let km = KnowledgeModel::build(&vocab);
    km.suggest_calibration(&vocab, jm_g.as_ref(), &lemmas, limit.clamp(1, 80))
}

fn handle_request(mut req: Request, state_arc: Arc<Mutex<SharedState>>) {
    let raw_url = req.url().to_string();
    let (path_only, query) = raw_url.split_once('?').unwrap_or((&raw_url, ""));
    let method = req.method().clone();

    // Static UI
    if method == Method::Get && (path_only == "/" || path_only == "/index.html") {
        let resp = Response::from_string(UI_HTML)
            .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
        let _ = req.respond(resp);
        return;
    }

    // Minimal Sango brand icons & Apple Home Screen / PWA Web App Manifest
    if method == Method::Get || method == Method::Head {
        let static_asset: Option<(&[u8], &str)> = match path_only {
            "/apple-touch-icon.png"
            | "/apple-touch-icon-precomposed.png"
            | "/apple-touch-icon-180x180.png"
            | "/apple-touch-icon-180x180-precomposed.png"
            | "/favicon.ico" => Some((APPLE_TOUCH_ICON_PNG, "image/png")),
            "/icon-192.png" => Some((ICON_192_PNG, "image/png")),
            "/icon-512.png" => Some((ICON_512_PNG, "image/png")),
            "/favicon.svg" => Some((FAVICON_SVG, "image/svg+xml")),
            "/manifest.webmanifest" | "/manifest.json" => {
                Some((WEB_MANIFEST_JSON.as_bytes(), "application/manifest+json; charset=utf-8"))
            }
            _ => None,
        };
        if let Some((bytes, ct)) = static_asset {
            let body = if method == Method::Head { Vec::new() } else { bytes.to_vec() };
            let resp = Response::from_data(body)
                .with_header(Header::from_bytes("Content-Type", ct).unwrap())
                .with_header(Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap());
            let _ = req.respond(resp);
            return;
        }
    }

    // Per-browser account isolation via X-Mingo-Account header (or ?acct= fallback for navigator.sendBeacon)!
    let req_acct = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("X-Mingo-Account"))
        .map(|h| h.value.as_str().trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == "acct" {
                    percent_decode_str(v).decode_utf8().ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
                } else {
                    None
                }
            })
        });
    let is_stateless_social_api = path_only == "/api/presence" || path_only.starts_with("/api/party/");
    let caller_acct_id: String = if path_only.starts_with("/api/")
        && path_only != "/api/accounts"
        && path_only != "/api/accounts/register"
        && path_only != "/api/accounts/login"
        && path_only != "/api/profiles/catalog"
        && path_only != "/api/oauth/google/callback"
        && path_only != "/api/oauth/youtube/callback"
    {
        let mut st = state_arc.lock().unwrap();
        let resolved = req_acct
            .as_deref()
            .filter(|id| st.accounts.accounts.iter().any(|a| a.id == *id))
            .unwrap_or("default")
            .to_string();
        // High-frequency /api/party/* and /api/presence NEVER touch st.data/st.vocab, so skip
        // swapping current_loaded_id (prevents 5Hz party pulses from clobbering concurrent /api/dict or /api/cards!).
        if !is_stateless_social_api && !st.ensure_loaded_account(&resolved) {
            let _ = st.ensure_loaded_account("default");
        }
        resolved
    } else {
        req_acct.clone().unwrap_or_else(|| "default".to_string())
    };

    // Card media static serving (screenshots .jpg + sentence audio .mp3 with Range support!)
    if method == Method::Get && path_only.starts_with("/card-media/") {
        let rest = path_only.trim_start_matches("/card-media/");
        let Some((acct_raw, fname_raw)) = rest.split_once('/') else {
            return respond_err(req, 400, "Invalid card media path");
        };
        let (Some(acct_id), Some(fname)) = (safe_segment(acct_raw), safe_segment(fname_raw)) else {
            return respond_err(req, 400, "Unsafe card media path");
        };
        let p = {
            let st = state_arc.lock().unwrap();
            st.app_root.join("data").join("cards").join(&acct_id).join("media").join(&fname)
        };
        if p.is_file() {
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            if matches!(ext.as_str(), "mp3" | "m4a" | "ogg" | "opus" | "wav") {
                handle_stream(req, &p);
                return;
            }
            if let Ok(file) = File::open(&p) {
                let mime = mime_for_ext(&p);
                let resp = Response::from_file(file)
                    .with_header(Header::from_bytes("Content-Type", mime).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "max-age=3600").unwrap());
                let _ = req.respond(resp);
                return;
            }
        }
        let _ = req.respond(Response::empty(StatusCode(404)));
        return;
    }

    // Profile media static images (custom uploaded PFPs, backdrops, & special-guest avatars)
    if method == Method::Get && path_only.starts_with("/profile-media/") {
        let raw_name = path_only.trim_start_matches("/profile-media/");
        let Some(fname) = safe_segment(raw_name) else {
            respond_err(req, 400, "Invalid filename");
            return;
        };
        let p = {
            let st = state_arc.lock().unwrap();
            st.app_root.join("data").join("profile_media").join(&fname)
        };
        if let Ok(file) = File::open(&p) {
            let mime = mime_for_ext(&p);
            let resp = Response::from_file(file)
                .with_header(Header::from_bytes("Content-Type", mime).unwrap())
                .with_header(Header::from_bytes("Cache-Control", "max-age=3600").unwrap());
            let _ = req.respond(resp);
            return;
        }
        let _ = req.respond(Response::empty(StatusCode(404)));
        return;
    }

    // GET /api/palette — Sample vibrant ambient accent colors from active profile's PFP + Background (zero CORS issues!)
    if method == Method::Get && path_only == "/api/palette" {
        let (app_root, pfp_url, bg_url, fallback_col) = {
            let st = state_arc.lock().unwrap();
            let acct = st.accounts.accounts.iter().find(|a| a.id == st.current_loaded_id);
            (
                st.app_root.clone(),
                acct.map(|a| a.avatar_url.clone()).unwrap_or_default(),
                acct.map(|a| a.background_url.clone()).unwrap_or_default(),
                acct.map(|a| a.avatar_color.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| "#F59E0B".to_string()),
            )
        };
        let resolve_src = |u: &str| -> Option<String> {
            let t = u.trim();
            if t.is_empty() { return None; }
            if t.starts_with("/profile-media/") {
                let fname = safe_segment(t.trim_start_matches("/profile-media/"))?;
                let p = app_root.join("data").join("profile_media").join(fname);
                if p.is_file() { return Some(p.to_string_lossy().to_string()); }
                return None;
            }
            if t.starts_with("http://") || t.starts_with("https://") {
                return Some(t.to_string());
            }
            None
        };
        let sample_cached = |raw_url: &str| -> Option<(String, String)> {
            let src = resolve_src(raw_url)?;
            if let Some(hit) = state_arc.lock().unwrap().palette_cache.get(&src).cloned() {
                return Some(hit);
            }
            let sampled = sample_vibrant_palette(&src)?;
            state_arc.lock().unwrap().palette_cache.insert(src, sampled.clone());
            Some(sampled)
        };
        let (pfp1, pfp2) = sample_cached(&pfp_url)
            .unwrap_or_else(|| (fallback_col.clone(), "#818CF8".to_string()));
        let (bg1, bg2) = sample_cached(&bg_url)
            .unwrap_or_else(|| (pfp2.clone(), pfp1.clone()));
        respond_json(req, 200, &serde_json::json!({
            "pfp": pfp1,
            "pfp2": pfp2,
            "bg1": bg1,
            "bg2": bg2,
        }));
        return;
    }

    // POST /api/profiles/upload (Upload a custom avatar or backdrop image, up to 8MB)
    if method == Method::Post && path_only == "/api/profiles/upload" {
        let ext = query
            .split('&')
            .find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == "ext" { Some(v.to_lowercase()) } else { None }
            })
            .filter(|e| matches!(e.as_str(), "jpg" | "jpeg" | "png" | "webp" | "gif"))
            .unwrap_or_else(|| "jpg".to_string());
        let mut bytes: Vec<u8> = Vec::new();
        let max_bytes = 8 * 1024 * 1024;
        if let Err(e) = req.as_reader().take((max_bytes + 1) as u64).read_to_end(&mut bytes) {
            return respond_err(req, 400, &format!("Read error: {}", e));
        }
        if bytes.is_empty() || bytes.len() > max_bytes {
            return respond_err(req, 400, "Image must be under 8 MB");
        }
        let dir = {
            let st = state_arc.lock().unwrap();
            st.app_root.join("data").join("profile_media")
        };
        let _ = fs::create_dir_all(&dir);
        let fname = format!("custom_{}.{}", timeutil::now_unix_millis(), ext);
        if let Err(e) = fs::write(dir.join(&fname), &bytes) {
            return respond_err(req, 500, &format!("Save failed: {}", e));
        }
        respond_json(req, 200, &serde_json::json!({ "url": format!("/profile-media/{}", fname) }));
        return;
    }

    // Cover image
    if method == Method::Get && path_only.starts_with("/cover/") {
        let id = path_only.trim_start_matches("/cover/");
        let Some(anime_id) = safe_segment(id) else {
            respond_err(req, 400, "Invalid anime id");
            return;
        };
        let cover_path = {
            let st = state_arc.lock().unwrap();
            st.library
                .iter()
                .find(|a| a.id == anime_id)
                .and_then(|a| a.cover_file.as_ref())
                .map(|cf| st.media_root.join(&anime_id).join(cf))
        };
        if let Some(p) = cover_path {
            if let Ok(file) = File::open(&p) {
                let mime = mime_for_ext(&p);
                let resp = Response::from_file(file)
                    .with_header(Header::from_bytes("Content-Type", mime).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "max-age=300").unwrap());
                let _ = req.respond(resp);
                return;
            }
        }
        let _ = req.respond(Response::empty(StatusCode(404)));
        return;
    }

    // Anime Logo Database (GET /logo/<anime_id>?title=...) — resolves & caches crisp transparent PNG logos!
    if method == Method::Get && path_only.starts_with("/logo/") {
        let raw_id = path_only.trim_start_matches("/logo/");
        let Some(anime_id) = safe_segment(raw_id) else {
            respond_err(req, 400, "Invalid anime id");
            return;
        };
        let (app_root, media_root, lib_title) = {
            let st = state_arc.lock().unwrap();
            let t = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone());
            (st.app_root.clone(), st.media_root.clone(), t)
        };
        let logos_dir = app_root.join("data").join("logos");
        let _ = fs::create_dir_all(&logos_dir);
        let override_path = media_root.join(&anime_id).join("logo.png");
        let cached_path = logos_dir.join(format!("{}.png", anime_id));

        for p in [&override_path, &cached_path] {
            if p.exists() {
                if let Ok(file) = File::open(p) {
                    let resp = Response::from_file(file)
                        .with_header(Header::from_bytes("Content-Type", "image/png").unwrap())
                        .with_header(Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap());
                    let _ = req.respond(resp);
                    return;
                }
            }
        }

        // Check persistent negative cache in data/logos/index.json (avoid hammering TVMaze for missing titles)
        let index_path = logos_dir.join("index.json");
        let mut idx_val: serde_json::Value = fs::read_to_string(&index_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .filter(|v: &serde_json::Value| v.is_object())
            .unwrap_or_else(|| serde_json::json!({}));
        let now_secs = timeutil::now_unix_secs();
        if let Some(entry) = idx_val.get(&anime_id) {
            let status = entry.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let ts = entry.get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
            if status == "miss" && now_secs.saturating_sub(ts) < 86_400 {
                let _ = req.respond(Response::empty(StatusCode(404)));
                return;
            }
        }

        let query_title = query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            if k == "title" && !v.is_empty() {
                let mut out = Vec::with_capacity(v.len());
                let b = v.as_bytes();
                let mut i = 0;
                while i < b.len() {
                    if b[i] == b'%' && i + 2 < b.len() {
                        if let Ok(hex) = std::str::from_utf8(&b[i + 1..i + 3]) {
                            if let Ok(val) = u8::from_str_radix(hex, 16) {
                                out.push(val);
                                i += 3;
                                continue;
                            }
                        }
                    } else if b[i] == b'+' {
                        out.push(b' ');
                        i += 1;
                        continue;
                    }
                    out.push(b[i]);
                    i += 1;
                }
                Some(String::from_utf8_lossy(&out).to_string())
            } else {
                None
            }
        });
        let raw_title = lib_title
            .or(query_title)
            .unwrap_or_else(|| anime_id.replace(['-', '_'], " "));
        // Strip episode suffixes like " · EP 03", " · S2 EP 05", " - Episode 3", "(2011)"
        let clean_title = raw_title
            .split('·')
            .next()
            .unwrap_or(&raw_title)
            .split(" - EP")
            .next()
            .unwrap_or(&raw_title)
            .trim()
            .to_string();

        let encoded_q: String = clean_title
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                b' ' => "%20".to_string(),
                _ => format!("%{:02X}", b),
            })
            .collect();

        let mut imdb_id: Option<String> = None;
        if let Ok(val) = crate::kitsunekko::https_get_json(&format!(
            "https://api.tvmaze.com/search/shows?q={}",
            encoded_q
        )) {
            if let Some(arr) = val.as_array() {
                for item in arr.iter().take(5) {
                    if let Some(imdb) = item
                        .pointer("/show/externals/imdb")
                        .and_then(|v| v.as_str())
                        .filter(|s| s.starts_with("tt"))
                    {
                        imdb_id = Some(imdb.to_string());
                        break;
                    }
                }
            }
        }

        let mut fetched_ok = false;
        if let Some(ref imdb) = imdb_id {
            let logo_url = format!("https://images.metahub.space/logo/medium/{}/img", imdb);
            let tmp_path = logos_dir.join(format!("{}.tmp.png", anime_id));
            let ok = Command::new("curl")
                .args(["-fsSL", "--max-time", "8", "-A", "Mozilla/5.0", "-o"])
                .arg(&tmp_path)
                .arg(&logo_url)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                if let Ok(bytes) = fs::read(&tmp_path) {
                    let is_png = bytes.len() > 1024 && bytes.starts_with(&[0x89, b'P', b'N', b'G']);
                    let is_webp = bytes.len() > 1024 && bytes.starts_with(b"RIFF");
                    if is_png || is_webp {
                        if fs::rename(&tmp_path, &cached_path).is_ok() {
                            fetched_ok = true;
                        }
                    }
                }
            }
            let _ = fs::remove_file(&tmp_path);
        }

        if let Some(obj) = idx_val.as_object_mut() {
            obj.insert(
                anime_id.clone(),
                serde_json::json!({
                    "title": clean_title,
                    "imdb": imdb_id,
                    "status": if fetched_ok { "ok" } else { "miss" },
                    "ts": now_secs,
                }),
            );
        }
        if let Ok(s) = serde_json::to_string_pretty(&idx_val) {
            let _ = fs::write(&index_path, s);
        }

        if fetched_ok {
            if let Ok(file) = File::open(&cached_path) {
                let resp = Response::from_file(file)
                    .with_header(Header::from_bytes("Content-Type", "image/png").unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap());
                let _ = req.respond(resp);
                return;
            }
        }
        let _ = req.respond(Response::empty(StatusCode(404)));
        return;
    }

    // Widescreen Anime Hero Backdrop Database (GET /banner/<anime_id>?title=...) — caches HD 16:9 anime hero art!
    if method == Method::Get && path_only.starts_with("/banner/") {
        let raw_id = path_only.trim_start_matches("/banner/");
        let Some(anime_id) = safe_segment(raw_id) else {
            respond_err(req, 400, "Invalid anime id");
            return;
        };
        let (app_root, media_root, lib_title) = {
            let st = state_arc.lock().unwrap();
            let t = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone());
            (st.app_root.clone(), st.media_root.clone(), t)
        };
        let banners_dir = app_root.join("data").join("banners");
        let logos_dir = app_root.join("data").join("logos");
        let _ = fs::create_dir_all(&banners_dir);
        let _ = fs::create_dir_all(&logos_dir);
        let override_path = media_root.join(&anime_id).join("banner.jpg");
        let cached_path = banners_dir.join(format!("{}.jpg", anime_id));

        for p in [&override_path, &cached_path] {
            if p.exists() {
                if let Ok(file) = File::open(p) {
                    let resp = Response::from_file(file)
                        .with_header(Header::from_bytes("Content-Type", "image/jpeg").unwrap())
                        .with_header(Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap());
                    let _ = req.respond(resp);
                    return;
                }
            }
        }

        let b_idx_path = banners_dir.join("index.json");
        let mut b_idx: serde_json::Value = fs::read_to_string(&b_idx_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .filter(|v: &serde_json::Value| v.is_object())
            .unwrap_or_else(|| serde_json::json!({}));
        let now_secs = timeutil::now_unix_secs();
        if let Some(entry) = b_idx.get(&anime_id) {
            let status = entry.get("status").and_then(|v| v.as_str()).unwrap_or("");
            let ts = entry.get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
            if status == "miss" && now_secs.saturating_sub(ts) < 86_400 {
                let _ = req.respond(Response::empty(StatusCode(404)));
                return;
            }
        }

        // Reuse IMDb ID from logos/index.json if already resolved!
        let logo_idx: serde_json::Value = fs::read_to_string(logos_dir.join("index.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| serde_json::json!({}));
        let mut imdb_id: Option<String> = logo_idx
            .get(&anime_id)
            .and_then(|e| e.get("imdb"))
            .and_then(|v| v.as_str())
            .filter(|s| s.starts_with("tt"))
            .map(|s| s.to_string());

        let clean_title = lib_title
            .unwrap_or_else(|| anime_id.replace(['-', '_'], " "))
            .split('·')
            .next()
            .unwrap_or(&anime_id)
            .trim()
            .to_string();

        if imdb_id.is_none() {
            let encoded_q: String = clean_title
                .bytes()
                .map(|b| match b {
                    b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                    b' ' => "%20".to_string(),
                    _ => format!("%{:02X}", b),
                })
                .collect();
            if let Ok(val) = crate::kitsunekko::https_get_json(&format!(
                "https://api.tvmaze.com/search/shows?q={}",
                encoded_q
            )) {
                if let Some(arr) = val.as_array() {
                    for item in arr.iter().take(5) {
                        if let Some(imdb) = item
                            .pointer("/show/externals/imdb")
                            .and_then(|v| v.as_str())
                            .filter(|s| s.starts_with("tt"))
                        {
                            imdb_id = Some(imdb.to_string());
                            break;
                        }
                    }
                }
            }
        }

        let mut fetched_ok = false;
        if let Some(ref imdb) = imdb_id {
            let bg_url = format!("https://images.metahub.space/background/medium/{}/img", imdb);
            let tmp_path = banners_dir.join(format!("{}.tmp.jpg", anime_id));
            let ok = Command::new("curl")
                .args(["-fsSL", "--max-time", "8", "-A", "Mozilla/5.0", "-o"])
                .arg(&tmp_path)
                .arg(&bg_url)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                if let Ok(bytes) = fs::read(&tmp_path) {
                    let valid = bytes.len() > 4096
                        && (bytes.starts_with(&[0xFF, 0xD8, 0xFF])
                            || bytes.starts_with(&[0x89, b'P', b'N', b'G'])
                            || bytes.starts_with(b"RIFF"));
                    if valid && fs::rename(&tmp_path, &cached_path).is_ok() {
                        fetched_ok = true;
                    }
                }
            }
            let _ = fs::remove_file(&tmp_path);
        }

        if let Some(obj) = b_idx.as_object_mut() {
            obj.insert(
                anime_id.clone(),
                serde_json::json!({
                    "title": clean_title,
                    "imdb": imdb_id,
                    "status": if fetched_ok { "ok" } else { "miss" },
                    "ts": now_secs,
                }),
            );
        }
        if let Ok(s) = serde_json::to_string_pretty(&b_idx) {
            let _ = fs::write(&b_idx_path, s);
        }

        if fetched_ok {
            if let Ok(file) = File::open(&cached_path) {
                let resp = Response::from_file(file)
                    .with_header(Header::from_bytes("Content-Type", "image/jpeg").unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap());
                let _ = req.respond(resp);
                return;
            }
        }
        let _ = req.respond(Response::empty(StatusCode(404)));
        return;
    }

    // Audio Codec Probe & On-Demand Lossless Video + Japanese AAC Remux for Dolby AC-3/E-AC-3/DTS/Dual-Audio MKVs:
    // GET /api/media/probe/<anime_id>/<filename>
    if method == Method::Get && path_only.starts_with("/api/media/probe/") {
        let rest = path_only.trim_start_matches("/api/media/probe/");
        let Some((id_part, file_part)) = rest.split_once('/') else {
            respond_err(req, 400, "Invalid probe path");
            return;
        };
        let (Some(anime_id), Some(filename)) = (safe_segment(id_part), safe_segment(file_part)) else {
            respond_err(req, 400, "Unsafe probe path");
            return;
        };
        let (app_root, local_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.app_root.clone(),
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        let src_input = if local_path.is_file() {
            local_path.to_string_lossy().to_string()
        } else if !r2_url.is_empty() {
            cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename)
        } else {
            respond_err(req, 404, "Episode media not found");
            return;
        };
        let info = get_or_probe_media_audio(&state_arc, &anime_id, &filename, &src_input);
        let (cache_key, out_path) = remux_cache_key_and_path(&app_root, &anime_id, &filename);
        let aac_ready = out_path.is_file();
        let remuxing = REMUX_JOBS
            .get()
            .and_then(|m| m.lock().ok())
            .and_then(|g| g.get(&cache_key).cloned())
            .as_deref()
            == Some("running");
        let (_, m4a_path) = m4a_cache_key_and_path(&app_root, &anime_id, &filename);
        let m4a_ready = m4a_path.is_file();
        respond_json(
            req,
            200,
            &serde_json::json!({
                "needs_aac_remux": info.needs_aac_remux,
                "audio_codec": info.audio_codec,
                "jpn_audio_idx": info.jpn_audio_idx,
                "duration_secs": info.duration_secs,
                "aac_ready": aac_ready,
                "remuxing": remuxing,
                "m4a_ready": m4a_ready,
            }),
        );
        return;
    }

    // POST /api/media/prepare-m4a/<anime_id>/<filename> (Fast driving-mode audio-only M4A pre-warmer)
    if method == Method::Post && path_only.starts_with("/api/media/prepare-m4a/") {
        let rest = path_only.trim_start_matches("/api/media/prepare-m4a/");
        let Some((id_part, file_part)) = rest.split_once('/') else {
            respond_err(req, 400, "Invalid prepare-m4a path");
            return;
        };
        let (Some(anime_id), Some(filename)) = (safe_segment(id_part), safe_segment(file_part)) else {
            respond_err(req, 400, "Unsafe prepare-m4a path");
            return;
        };
        let (app_root, local_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.app_root.clone(),
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        let src_input = if local_path.is_file() {
            local_path.to_string_lossy().to_string()
        } else if !r2_url.is_empty() {
            cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename)
        } else {
            respond_err(req, 404, "Episode media not found");
            return;
        };
        let info = get_or_probe_media_audio(&state_arc, &anime_id, &filename, &src_input);
        let (cache_key, out_path) = m4a_cache_key_and_path(&app_root, &anime_id, &filename);
        let (ready, working, err) = ensure_m4a_started(
            app_root,
            src_input,
            cache_key,
            out_path,
            info.jpn_audio_idx,
        );
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ready": ready,
                "working": working,
                "error": err,
                "duration_secs": info.duration_secs,
            }),
        );
        return;
    }

    // GET|HEAD /stream-m4a/<anime_id>/<filename> (Lightweight audio-only faststart M4A for mobile/car driving with exact duration + 206 seeking!)
    if matches!(method, Method::Get | Method::Head) && path_only.starts_with("/stream-m4a/") {
        let rest = path_only.trim_start_matches("/stream-m4a/");
        let Some((id_part, file_part)) = rest.split_once('/') else {
            respond_err(req, 400, "Invalid stream-m4a path");
            return;
        };
        let (Some(anime_id), Some(filename)) = (safe_segment(id_part), safe_segment(file_part)) else {
            respond_err(req, 400, "Unsafe stream-m4a path");
            return;
        };
        let (app_root, local_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.app_root.clone(),
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        let src_input = if local_path.is_file() {
            local_path.to_string_lossy().to_string()
        } else if !r2_url.is_empty() {
            cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename)
        } else {
            respond_err(req, 404, "Episode media not found");
            return;
        };
        let info = get_or_probe_media_audio(&state_arc, &anime_id, &filename, &src_input);
        let (cache_key, out_path) = m4a_cache_key_and_path(&app_root, &anime_id, &filename);
        let _ = ensure_m4a_started(
            app_root,
            src_input,
            cache_key.clone(),
            out_path.clone(),
            info.jpn_audio_idx,
        );
        for _ in 0..240 {
            if out_path.is_file() {
                handle_stream(req, &out_path);
                return;
            }
            let failed = M4A_JOBS
                .get()
                .and_then(|m| m.lock().ok())
                .and_then(|g| g.get(&cache_key).cloned())
                .map(|s| s.starts_with("error:"))
                .unwrap_or(false);
            if failed {
                respond_err(req, 500, "Audio extraction failed");
                return;
            }
            thread::sleep(std::time::Duration::from_millis(200));
        }
        respond_err(req, 503, "Audio stream warming up — retry shortly");
        return;
    }

    // POST /api/media/prepare-aac/<anime_id>/<filename>
    if method == Method::Post && path_only.starts_with("/api/media/prepare-aac/") {
        let rest = path_only.trim_start_matches("/api/media/prepare-aac/");
        let Some((id_part, file_part)) = rest.split_once('/') else {
            respond_err(req, 400, "Invalid prepare-aac path");
            return;
        };
        let (Some(anime_id), Some(filename)) = (safe_segment(id_part), safe_segment(file_part)) else {
            respond_err(req, 400, "Unsafe prepare-aac path");
            return;
        };
        let (app_root, local_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.app_root.clone(),
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        let src_input = if local_path.is_file() {
            local_path.to_string_lossy().to_string()
        } else if !r2_url.is_empty() {
            cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename)
        } else {
            respond_err(req, 404, "Episode media not found");
            return;
        };
        let info = get_or_probe_media_audio(&state_arc, &anime_id, &filename, &src_input);
        let (cache_key, out_path) = remux_cache_key_and_path(&app_root, &anime_id, &filename);
        let (ready, remuxing, err) = ensure_aac_remux_started(
            app_root,
            src_input,
            cache_key,
            out_path,
            info.jpn_audio_idx,
        );
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ready": ready,
                "remuxing": remuxing,
                "error": err,
                "audio_codec": info.audio_codec,
            }),
        );
        return;
    }

    // GET|HEAD /stream-aac/<anime_id>/<filename> (Lossless video + Japanese stereo AAC MKV with full HTTP 206 seeking!)
    if matches!(method, Method::Get | Method::Head) && path_only.starts_with("/stream-aac/") {
        let rest = path_only.trim_start_matches("/stream-aac/");
        let Some((id_part, file_part)) = rest.split_once('/') else {
            respond_err(req, 400, "Invalid stream-aac path");
            return;
        };
        let (Some(anime_id), Some(filename)) = (safe_segment(id_part), safe_segment(file_part)) else {
            respond_err(req, 400, "Unsafe stream-aac path");
            return;
        };
        let (app_root, local_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.app_root.clone(),
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        let src_input = if local_path.is_file() {
            local_path.to_string_lossy().to_string()
        } else if !r2_url.is_empty() {
            cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename)
        } else {
            respond_err(req, 404, "Episode media not found");
            return;
        };
        let info = get_or_probe_media_audio(&state_arc, &anime_id, &filename, &src_input);
        let (cache_key, out_path) = remux_cache_key_and_path(&app_root, &anime_id, &filename);
        let _ = ensure_aac_remux_started(
            app_root,
            src_input,
            cache_key.clone(),
            out_path.clone(),
            info.jpn_audio_idx,
        );
        for _ in 0..300 {
            if out_path.is_file() {
                handle_stream(req, &out_path);
                return;
            }
            let failed = REMUX_JOBS
                .get()
                .and_then(|m| m.lock().ok())
                .and_then(|g| g.get(&cache_key).cloned())
                .map(|s| s.starts_with("error:"))
                .unwrap_or(false);
            if failed {
                respond_err(req, 500, "Audio remux failed");
                return;
            }
            thread::sleep(std::time::Duration::from_millis(250));
        }
        respond_err(req, 503, "Audio remux still warming up — retry shortly");
        return;
    }

    // Hardware-accelerated Mobile / Safari fMP4 CMAF HLS Transcoder: GET|HEAD /hls/<anime_id>/<filename>/<asset>
    // Uses sample-accurate fMP4 segments (init.mp4 + seg*.m4s) for ZERO audio lag on iOS Safari pause/unpause!
    if matches!(method, Method::Get | Method::Head) && path_only.starts_with("/hls/") {
        let rest = path_only.trim_start_matches("/hls/");
        let parts: Vec<&str> = rest.splitn(3, '/').collect();
        if parts.len() != 3 {
            respond_err(req, 400, "Invalid HLS path");
            return;
        }
        let (Some(anime_id), Some(filename), Some(asset)) = (
            safe_segment(parts[0]),
            safe_segment(parts[1]),
            safe_segment(parts[2]),
        ) else {
            respond_err(req, 400, "Unsafe HLS path");
            return;
        };
        let (app_root, local_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.app_root.clone(),
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        let src_input = if local_path.is_file() {
            local_path.to_string_lossy().to_string()
        } else if !r2_url.is_empty() {
            cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename)
        } else {
            respond_err(req, 404, "Episode media not found");
            return;
        };

        // Stable short cache key per (anime_id, filename) — fmp4-v2 namespace replaces legacy .ts caches with zero-lag CMAF fMP4!
        let mut h: u64 = 0xcbf29ce484222325;
        for b in format!("fmp4-v2/{}/{}", anime_id, filename).as_bytes() {
            h ^= *b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        let cache_key = format!("{:016x}", h);
        let hls_root = app_root.join("data").join("hls_cache");
        let hls_dir = hls_root.join(&cache_key);
        let playlist_path = hls_dir.join("index.m3u8");

        static HLS_ACTIVE: std::sync::OnceLock<Mutex<HashSet<String>>> = std::sync::OnceLock::new();
        let active_set = HLS_ACTIVE.get_or_init(|| Mutex::new(HashSet::new()));

        if asset == "index.m3u8" {
            let need_spawn = {
                let mut g = active_set.lock().unwrap();
                let ready = playlist_path.is_file()
                    && fs::read_to_string(&playlist_path)
                        .map(|s| s.contains("#EXTINF"))
                        .unwrap_or(false);
                if !ready && !g.contains(&cache_key) {
                    g.insert(cache_key.clone());
                    true
                } else {
                    false
                }
            };
            if need_spawn {
                // Prune older HLS caches (keep at most 4 recent episodes so disk stays lean)
                if let Ok(rd) = fs::read_dir(&hls_root) {
                    let mut dirs: Vec<(std::time::SystemTime, PathBuf)> = rd
                        .flatten()
                        .filter(|e| e.path().is_dir() && e.file_name().to_string_lossy() != cache_key)
                        .filter_map(|e| {
                            let mt = e.metadata().ok()?.modified().ok()?;
                            Some((mt, e.path()))
                        })
                        .collect();
                    dirs.sort_by_key(|(mt, _)| *mt);
                    while dirs.len() >= 4 {
                        if let Some((_, old)) = dirs.first().cloned() {
                            let _ = fs::remove_dir_all(&old);
                            dirs.remove(0);
                        }
                    }
                }
                let _ = fs::create_dir_all(&hls_dir);
                let out_dir = hls_dir.clone();
                let key_clone = cache_key.clone();
                let src_clone = src_input.clone();
                let jpn_audio_map = get_or_probe_media_audio(&state_arc, &anime_id, &filename, &src_input)
                    .jpn_audio_idx
                    .map(|i| format!("0:{}", i))
                    .unwrap_or_else(|| "0:a:0?".to_string());
                thread::spawn(move || {
                    let seg_pat = out_dir.join("seg%04d.m4s");
                    let m3u8 = out_dir.join("index.m3u8");
                    let run_ff = |use_vt: bool| -> bool {
                        let mut cmd = Command::new("ffmpeg");
                        cmd.args([
                            "-hide_banner", "-loglevel", "error", "-y",
                            "-i", &src_clone,
                            "-map", "0:v:0", "-map", &jpn_audio_map,
                        ]);
                        if use_vt {
                            cmd.args([
                                "-c:v", "h264_videotoolbox",
                                "-profile:v", "main",
                                "-pix_fmt", "yuv420p",
                                "-b:v", "2200k",
                                "-vf", "scale='min(1280,iw)':-2",
                            ]);
                        } else {
                            cmd.args([
                                "-c:v", "libx264",
                                "-preset", "veryfast",
                                "-profile:v", "main",
                                "-pix_fmt", "yuv420p",
                                "-crf", "23",
                                "-vf", "scale='min(1280,iw)':-2",
                            ]);
                        }
                        cmd.args([
                            "-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "128k",
                            "-af", "aresample=async=1:first_pts=0",
                            "-avoid_negative_ts", "make_zero",
                            "-g", "48", "-keyint_min", "48",
                            "-f", "hls",
                            "-hls_segment_type", "fmp4",
                            "-hls_fmp4_init_filename", "init.mp4",
                            "-hls_time", "4",
                            "-hls_list_size", "0",
                            "-hls_playlist_type", "event",
                            "-hls_flags", "independent_segments+temp_file",
                            "-hls_segment_filename", &seg_pat.to_string_lossy(),
                            &m3u8.to_string_lossy(),
                        ]);
                        cmd.status().map(|s| s.success()).unwrap_or(false)
                    };
                    let ok = if cfg!(target_os = "macos") {
                        run_ff(true) || run_ff(false)
                    } else {
                        run_ff(false)
                    };
                    if !ok {
                        eprintln!("[hls] ffmpeg failed for {}", src_clone);
                    }
                    if let Some(set) = HLS_ACTIVE.get() {
                        set.lock().unwrap().remove(&key_clone);
                    }
                });
            }

            // Wait up to 14 seconds for init.mp4 + first segment to appear (usually ~0.8s on Apple Silicon!)
            let init_path = hls_dir.join("init.mp4");
            for _ in 0..70 {
                if init_path.is_file() {
                    if let Ok(txt) = fs::read_to_string(&playlist_path) {
                        if txt.contains("#EXTINF") {
                            let cc = if txt.contains("#EXT-X-ENDLIST") {
                                "private, max-age=3600"
                            } else {
                                "no-store"
                            };
                            let resp = Response::from_string(txt)
                                .with_header(Header::from_bytes("Content-Type", "application/vnd.apple.mpegurl").unwrap())
                                .with_header(Header::from_bytes("Cache-Control", cc).unwrap())
                                .with_header(Header::from_bytes("Access-Control-Allow-Origin", "*").unwrap());
                            let _ = req.respond(resp);
                            return;
                        }
                    }
                }
                thread::sleep(std::time::Duration::from_millis(200));
            }
            respond_err(req, 503, "HLS stream warming up — retry in a moment");
            return;
        }

        // Serve HLS segment (.ts) via handle_stream so iOS AVFoundation Range requests (206 Partial Content) always succeed!
        let seg_path = hls_dir.join(&asset);
        if seg_path.is_file() {
            handle_stream(req, &seg_path);
            return;
        }
        let _ = req.respond(Response::empty(StatusCode(404)));
        return;
    }

    // Live Fragmented H.264/AAC MP4 Fallback for non-HLS browsers (Android Chrome / Firefox on x265 MKV):
    // GET /stream-mp4/<anime_id>/<filename>
    if method == Method::Get && path_only.starts_with("/stream-mp4/") {
        let rest = path_only.trim_start_matches("/stream-mp4/");
        let Some((id_part, file_part)) = rest.split_once('/') else {
            respond_err(req, 400, "Invalid stream-mp4 path");
            return;
        };
        let (Some(anime_id), Some(filename)) = (safe_segment(id_part), safe_segment(file_part)) else {
            respond_err(req, 400, "Unsafe stream-mp4 path");
            return;
        };
        let (local_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        let src_input = if local_path.is_file() {
            local_path.to_string_lossy().to_string()
        } else if !r2_url.is_empty() {
            cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename)
        } else {
            respond_err(req, 404, "Episode media not found");
            return;
        };
        let jpn_audio_map = get_or_probe_media_audio(&state_arc, &anime_id, &filename, &src_input)
            .jpn_audio_idx
            .map(|i| format!("0:{}", i))
            .unwrap_or_else(|| "0:a:0?".to_string());
        let mut cmd = Command::new("ffmpeg");
        cmd.args(["-hide_banner", "-loglevel", "error", "-i", &src_input, "-map", "0:v:0", "-map", &jpn_audio_map]);
        if cfg!(target_os = "macos") {
            cmd.args(["-c:v", "h264_videotoolbox", "-profile:v", "main", "-pix_fmt", "yuv420p", "-b:v", "2200k", "-vf", "scale='min(1280,iw)':-2"]);
        } else {
            cmd.args(["-c:v", "libx264", "-preset", "veryfast", "-profile:v", "main", "-pix_fmt", "yuv420p", "-crf", "23", "-vf", "scale='min(1280,iw)':-2"]);
        }
        cmd.args([
            "-c:a", "aac", "-ac", "2", "-b:a", "128k",
            "-movflags", "frag_keyframe+empty_moov+default_base_moof",
            "-f", "mp4", "pipe:1",
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null());
        if let Ok(mut child) = cmd.spawn() {
            if let Some(stdout) = child.stdout.take() {
                let resp = Response::new(
                    StatusCode(200),
                    vec![
                        Header::from_bytes("Content-Type", "video/mp4").unwrap(),
                        Header::from_bytes("Cache-Control", "no-store").unwrap(),
                    ],
                    stdout,
                    None,
                    None,
                );
                let _ = req.respond(resp);
            }
            let _ = child.kill();
            let _ = child.wait();
            return;
        }
        respond_err(req, 500, "Could not start ffmpeg stream");
        return;
    }

    // Audio streaming with HTTP 206 Range support
    if matches!(method, Method::Get | Method::Head) && path_only.starts_with("/stream/") {
        let rest = path_only.trim_start_matches("/stream/");
        let Some((id_part, file_part)) = rest.split_once('/') else {
            respond_err(req, 400, "Invalid stream path");
            return;
        };
        let (Some(anime_id), Some(filename)) = (safe_segment(id_part), safe_segment(file_part))
        else {
            respond_err(req, 400, "Unsafe stream path");
            return;
        };
        let (audio_path, r2_url, r2_sec, r2_sid) = {
            let st = state_arc.lock().unwrap();
            let u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let sid = st.resolve_r2_series_id(&anime_id, &filename);
            (
                st.media_root.join(&anime_id).join(&filename),
                u,
                st.cloud_sync_secret.trim().to_string(),
                sid,
            )
        };
        if !audio_path.exists() && !r2_url.is_empty() {
            let loc = cloud_sync::remote_stream_url(&r2_url, &r2_sec, &r2_sid, &filename);
            let mut resp = Response::empty(302);
            if let Ok(h) = Header::from_bytes(&b"Location"[..], loc.as_bytes()) {
                resp = resp.with_header(h);
            }
            if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
                resp = resp.with_header(h);
            }
            let _ = req.respond(resp);
            return;
        }
        handle_stream(req, &audio_path);
        return;
    }

    // POST /api/subtitles/{anime_id}/{episode_id}/generate (local whisper.cpp speech-synced SRT)
    if method == Method::Post
        && path_only.starts_with("/api/subtitles/")
        && path_only.ends_with("/generate")
    {
        let mid = path_only
            .trim_start_matches("/api/subtitles/")
            .trim_end_matches("/generate");
        let Some((aid_raw, eid_raw)) = mid.split_once('/') else {
            return respond_err(req, 400, "Invalid subtitle path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe subtitle path");
        };

        let (whisper_opt, audio_path_opt, r2_stream_opt) = {
            let st = state_arc.lock().unwrap();
            let fname_opt = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                .and_then(|e| e.filename.clone());
            let ap = fname_opt.as_ref().map(|f| st.media_root.join(&anime_id).join(f));
            let r2_u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let r2_sec = st.cloud_sync_secret.trim().to_string();
            let remote = fname_opt.as_ref().and_then(|f| {
                if r2_u.is_empty() {
                    None
                } else {
                    let sid = st.resolve_r2_series_id(&anime_id, f);
                    Some(cloud_sync::remote_stream_url(&r2_u, &r2_sec, &sid, f))
                }
            });
            (st.find_whisper(), ap, remote)
        };

        let Some((exe, model)) = whisper_opt else {
            return respond_err(
                req,
                400,
                "Local Whisper engine not found in tools/whisper/",
            );
        };
        let Some(audio_path) = audio_path_opt else {
            return respond_err(req, 404, "Audio file not found for episode");
        };
        match run_whisper_for_file(&exe, &model, &audio_path, r2_stream_opt.as_deref()) {
            Ok(srt_path) => {
                let library = {
                    let mut st = state_arc.lock().unwrap();
                    st.rescan();
                    st.library.clone()
                };
                match subs::load_subtitles(&srt_path) {
                    Ok(cues) => {
                        let (morph_arc, jmdict_arc, jmnedict_arc, freq_arc, mr, vocab_snap) = {
                            let st = state_arc.lock().unwrap();
                            (
                                Arc::clone(&st.morph),
                                Arc::clone(&st.jmdict),
                                Arc::clone(&st.jmnedict),
                                Arc::clone(&st.freq),
                                st.media_root.clone(),
                                st.get_profile_live(&caller_acct_id).vocab,
                            )
                        };
                        let sn = series_name_set(&mr, &anime_id);
                        let rich_cues = tokenize_cues(
                            &cues,
                            &morph_arc,
                            &jmdict_arc,
                            &jmnedict_arc,
                            &freq_arc,
                            if sn.is_empty() { None } else { Some(&sn) },
                            &vocab_snap,
                        );
                        respond_json(
                            req,
                            200,
                            &serde_json::json!({ "cues": rich_cues, "library": library }),
                        );
                    }
                    Err(e) => respond_err(req, 500, &e),
                }
            }
            Err(e) => respond_err(req, 500, &e),
        }
        return;
    }

    // POST /api/synopsis/{anime_id}/{episode_id}/generate (optional 1-click Gemini AI narrative beats)
    if method == Method::Post
        && path_only.starts_with("/api/synopsis/")
        && path_only.ends_with("/generate")
    {
        let mid = path_only
            .trim_start_matches("/api/synopsis/")
            .trim_end_matches("/generate");
        let Some((aid_raw, eid_raw)) = mid.split_once('/') else {
            return respond_err(req, 400, "Invalid synopsis path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe synopsis path");
        };
        let (anime_title, ep_title, sub_path, syn_file) = {
            let st = state_arc.lock().unwrap();
            let anime = st.library.iter().find(|a| a.id == anime_id);
            let at = anime.map(|a| a.title.clone()).unwrap_or_else(|| anime_id.clone());
            let ep = anime.and_then(|a| a.episodes.iter().find(|e| e.id == episode_id));
            let et = ep.map(|e| e.title.clone()).unwrap_or_else(|| episode_id.clone());
            let sp = ep
                .and_then(|e| e.subtitle_file.as_ref())
                .map(|sf| st.media_root.join(&anime_id).join(sf));
            (at, et, sp, st.synopsis_file.clone())
        };
        let force = query.contains("force=1");
        let key = format!("{}/{}", anime_id, episode_id);
        if !force {
            let cached = {
                let st = state_arc.lock().unwrap();
                st.synopses
                    .episodes
                    .get(&key)
                    .filter(|e| e.ai_generated && !e.beats.is_empty())
                    .cloned()
            };
            if let Some(hit) = cached {
                respond_json(req, 200, &hit);
                return;
            }
        }
        let auth = match resolve_ai_auth(&state_arc) {
            Ok(a) => a,
            Err(e) => return respond_err(req, 400, &e),
        };
        let Some(p) = sub_path else {
            return respond_err(req, 400, "No subtitles synced for this episode yet");
        };
        let cues = match subs::load_subtitles(&p) {
            Ok(c) => c,
            Err(e) => return respond_err(req, 500, &e),
        };
        let (work_title, _) = synopsis::builtin_series_synopsis(&anime_id, &ep_title);
        let display_series = if anime_id == "example-japanese-stories" { work_title } else { anime_title };
        match synopsis::generate_ai_synopsis(&auth, &display_series, &ep_title, &cues) {
            Ok(gen) => {
                let key = format!("{}/{}", anime_id, episode_id);
                {
                    let mut st = state_arc.lock().unwrap();
                    st.synopses.episodes.insert(key, gen.clone());
                    st.synopses.save(&syn_file);
                }
                respond_json(req, 200, &gen);
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // GET /api/synopsis/{anime_id}/{episode_id} (ephemeral scene trace + episode & series synopsis!)
    if method == Method::Get && path_only.starts_with("/api/synopsis/") {
        let rest = path_only.trim_start_matches("/api/synopsis/");
        let Some((aid_raw, eid_raw)) = rest.split_once('/') else {
            return respond_err(req, 400, "Invalid synopsis path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe synopsis path");
        };
        let key = format!("{}/{}", anime_id, episode_id);
        let (cached_ep, cached_series, ep_title, sub_path, morph_arc, jmdict_arc) = {
            let st = state_arc.lock().unwrap();
            let anime = st.library.iter().find(|a| a.id == anime_id);
            let ep = anime.and_then(|a| a.episodes.iter().find(|e| e.id == episode_id));
            let et = ep.map(|e| e.title.clone()).unwrap_or_else(|| episode_id.clone());
            let sp = ep
                .and_then(|e| e.subtitle_file.as_ref())
                .map(|sf| st.media_root.join(&anime_id).join(sf));
            (
                st.synopses.episodes.get(&key).cloned(),
                st.synopses.series.get(&anime_id).cloned(),
                et,
                sp,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
            )
        };

        let (builtin_title, builtin_series) = synopsis::builtin_series_synopsis(&anime_id, &ep_title);
        let builtin_ep = synopsis::builtin_episode_synopsis(&anime_id, &ep_title);

        let mut out: EpisodeSynopsis = cached_ep.unwrap_or_default();
        if out.series_title.is_empty() {
            out.series_title = builtin_title;
        }
        if out.series_summary.is_empty() {
            out.series_summary = cached_series.unwrap_or(builtin_series);
        }
        if out.episode_summary.is_empty() {
            out.episode_summary = builtin_ep;
        }
        // Zero-API offline fallback: synthesize clean ~22s scene concept traces from MeCab + JMdict!
        if out.beats.is_empty() {
            if let Some(p) = sub_path {
                if let Ok(cues) = subs::load_subtitles(&p) {
                    let mp_guard = morph_arc.lock().unwrap();
                    let jm_guard = jmdict_arc.lock().unwrap();
                    out.beats = synopsis::build_offline_beats(&cues, mp_guard.as_ref(), jm_guard.as_ref());
                }
            }
        }
        respond_json(req, 200, &out);
        return;
    }

    // GET /api/subtitles/{anime_id}/{episode_id} (pre-tokenized by MeCab/IPADIC + JMdict compound merge!)
    if method == Method::Get && path_only.starts_with("/api/subtitles/") {
        let rest = path_only.trim_start_matches("/api/subtitles/");
        let Some((aid_raw, eid_raw)) = rest.split_once('/') else {
            return respond_err(req, 400, "Invalid subtitle path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe subtitle path");
        };
        let (sub_path, morph_arc, jmdict_arc, jmnedict_arc, freq_arc, mr, vocab_snap) = {
            let st = state_arc.lock().unwrap();
            let sp = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                .and_then(|e| e.subtitle_file.as_ref())
                .map(|sf| st.media_root.join(&anime_id).join(sf));
            (
                sp,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                st.media_root.clone(),
                st.get_profile_live(&caller_acct_id).vocab,
            )
        };
        let Some(p) = sub_path else {
            return respond_json(req, 200, &serde_json::json!({ "cues": [] }));
        };
        match subs::load_subtitles(&p) {
            Ok(cues) => {
                let sn = series_name_set(&mr, &anime_id);
                let rich_cues = tokenize_cues(
                    &cues,
                    &morph_arc,
                    &jmdict_arc,
                    &jmnedict_arc,
                    &freq_arc,
                    if sn.is_empty() { None } else { Some(&sn) },
                    &vocab_snap,
                );
                respond_json(req, 200, &serde_json::json!({ "cues": rich_cues }));
            }
            Err(e) => respond_err(req, 500, &e),
        }
        return;
    }

    // GET /api/yt/channel-freq?channel_id=...&channel=...&video_id=...
    // Aggregates lemmatized word frequencies across all cached ImmersionTube subtitle files for a creator/channel!
    if method == Method::Get && path_only == "/api/yt/channel-freq" {
        let mut ch_id = String::new();
        let mut ch_name = String::new();
        let mut vid_id = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if let Ok(dec) = percent_decode_str(v).decode_utf8() {
                    match k {
                        "channel_id" => ch_id = dec.trim().to_string(),
                        "channel" => ch_name = dec.trim().to_string(),
                        "video_id" => vid_id = dec.trim().to_string(),
                        _ => {}
                    }
                }
            }
        }
        let (sub_paths, morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            let mut vids: Vec<String> = Vec::new();
            for v in &st.youtube.videos {
                let matches_ch = (!ch_name.is_empty() && v.channel.eq_ignore_ascii_case(&ch_name))
                    || (!ch_id.is_empty() && v.channel.eq_ignore_ascii_case(&ch_id));
                if matches_ch && !vids.contains(&v.id) {
                    vids.push(v.id.clone());
                }
            }
            if !vid_id.is_empty() && !vids.contains(&vid_id) {
                vids.push(vid_id.clone());
            }
            let ps: Vec<PathBuf> = vids
                .iter()
                .filter_map(|id| youtube::find_sub_file(&st.yt_subs_dir, id))
                .collect();
            (
                ps,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };
        let mut lines: Vec<String> = Vec::new();
        for p in &sub_paths {
            if let Ok(cues) = subs::load_subtitles(p) {
                for c in cues {
                    if !c.text.trim().is_empty() {
                        lines.push(c.text);
                    }
                }
            }
        }
        let words: Vec<serde_json::Value> = {
            let guard = morph_arc.lock().unwrap();
            let dict_guard = jmdict_arc.lock().unwrap();
            let name_guard = jmnedict_arc.lock().unwrap();
            let dict_ref = dict_guard.as_ref();
            let name_ref = name_guard.as_ref();
            if let Some(ref analyzer) = *guard {
                let mut agg: HashMap<String, (u32, bool, String)> = HashMap::new();
                for line in &lines {
                    for tok in analyzer.tokenize_line_full(line, dict_ref, name_ref, None) {
                        if tok.ignore {
                            continue;
                        }
                        let e = agg
                            .entry(tok.lemma.clone())
                            .or_insert_with(|| (0, tok.content, tok.pos.clone()));
                        e.0 += 1;
                        if tok.content {
                            e.1 = true;
                        }
                    }
                }
                let mut list: Vec<(String, u32, bool, String)> =
                    agg.into_iter().map(|(w, (c, cont, pos))| (w, c, cont, pos)).collect();
                list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
                list.into_iter()
                    .map(|(w, c, cont, pos)| {
                        serde_json::json!({ "word": w, "count": c, "content": cont, "pos": pos })
                    })
                    .collect()
            } else {
                Vec::new()
            }
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "channel_id": ch_id,
                "channel": ch_name,
                "files": sub_paths.len(),
                "words": words,
            }),
        );
        return;
    }

    // GET /api/corpus/{anime_id}?episode_id=... (MeCab/IPADIC lemmatized Word Map & Series Frequency stats!)
    if method == Method::Get && path_only.starts_with("/api/corpus/") {
        let id_raw = path_only.trim_start_matches("/api/corpus/");
        let Some(anime_id) = safe_segment(id_raw) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let ep_filter: Option<String> = query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            if k == "episode_id" && !v.is_empty() {
                safe_segment(v)
            } else {
                None
            }
        });
        let (paths, morph_arc, jmdict_arc, jmnedict_arc, mr) = {
            let st = state_arc.lock().unwrap();
            let Some(anime) = st.library.iter().find(|a| a.id == anime_id) else {
                return respond_err(req, 404, "Anime not found");
            };
            let ps: Vec<PathBuf> = anime
                .episodes
                .iter()
                .filter(|e| ep_filter.as_ref().map(|ef| ef == &e.id).unwrap_or(true))
                .filter_map(|e| {
                    e.subtitle_file
                        .as_ref()
                        .map(|sf| st.media_root.join(&anime_id).join(sf))
                })
                .collect();
            (
                ps,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                st.media_root.clone(),
            )
        };
        let mut lines: Vec<String> = Vec::new();
        for p in &paths {
            if let Ok(cues) = subs::load_subtitles(p) {
                for c in cues {
                    if !c.text.trim().is_empty() {
                        lines.push(c.text);
                    }
                }
            }
        }

        // Aggregate true MeCab/IPADIC + Name/Cast-aware lemma counts across the corpus in Rust
        let sn = series_name_set(&mr, &anime_id);
        let sn_opt = if sn.is_empty() { None } else { Some(&sn) };
        let words: Vec<serde_json::Value> = {
            let guard = morph_arc.lock().unwrap();
            let dict_guard = jmdict_arc.lock().unwrap();
            let name_guard = jmnedict_arc.lock().unwrap();
            let dict_ref = dict_guard.as_ref();
            let name_ref = name_guard.as_ref();
            if let Some(ref analyzer) = *guard {
                let mut agg: HashMap<String, (u32, bool, String, String)> = HashMap::new();
                for line in &lines {
                    let toks = analyzer.tokenize_line_full(line, dict_ref, name_ref, sn_opt);
                    let mut char_pos: usize = 0;
                    for tok in toks {
                        let start_pos = char_pos;
                        char_pos += tok.surface.chars().count();
                        if tok.ignore {
                            continue;
                        }
                        let entry = agg.entry(tok.lemma.clone()).or_insert_with(|| {
                            let ctx: String = line
                                .chars()
                                .skip(start_pos)
                                .take(14)
                                .filter(|c| !c.is_whitespace())
                                .collect();
                            (0, tok.content, tok.pos.clone(), ctx)
                        });
                        entry.0 += 1;
                        if tok.content {
                            entry.1 = true;
                        }
                    }
                }
                let mut list: Vec<(String, u32, bool, String, String)> = agg
                    .into_iter()
                    .map(|(w, (c, cont, pos, ctx))| (w, c, cont, pos, ctx))
                    .collect();
                list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
                list.into_iter()
                    .map(|(w, c, cont, pos, ctx)| {
                        serde_json::json!({
                            "word": w,
                            "count": c,
                            "content": cont,
                            "pos": pos,
                            "ctx": ctx,
                        })
                    })
                    .collect()
            } else {
                Vec::new()
            }
        };

        respond_json(
            req,
            200,
            &serde_json::json!({
                "anime_id": anime_id,
                "episode_id": ep_filter,
                "files": paths.len(),
                "lines": lines,
                "words": words,
            }),
        );
        return;
    }

    // POST /api/tokenize — Instant MeCab/IPADIC morphological tokenization for Card Studio live furigana
    if method == Method::Post && path_only == "/api/tokenize" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let text = v["text"].as_str().unwrap_or("").trim();
        if text.is_empty() {
            return respond_json(req, 200, &serde_json::json!({ "tokens": [] }));
        }
        let (morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            (Arc::clone(&st.morph), Arc::clone(&st.jmdict), Arc::clone(&st.jmnedict))
        };
        let mp_g = morph_arc.lock().unwrap();
        let jm_g = jmdict_arc.lock().unwrap();
        let nm_g = jmnedict_arc.lock().unwrap();
        let tokens: Vec<serde_json::Value> = if let Some(ref mp) = *mp_g {
            mp.tokenize_line_full(text, jm_g.as_ref(), nm_g.as_ref(), None)
                .into_iter()
                .map(|tk| serde_json::json!({
                    "surface": tk.surface,
                    "lemma": tk.lemma,
                    "reading": tk.reading,
                    "pos": tk.pos,
                    "sub_pos": tk.sub_pos,
                    "ignore": tk.ignore,
                    "content": tk.content,
                    "annotation": tk.annotation,
                }))
                .collect()
        } else {
            Vec::new()
        };
        respond_json(req, 200, &serde_json::json!({ "tokens": tokens }));
        return;
    }

    // GET /api/monolingual/readiness — Real Monolingual Dictionary Comprehension % & Transition Readiness Engine!
    if method == Method::Get && path_only == "/api/monolingual/readiness" {
        let (mono_arc, bench_arc, jm_arc, vocab_snap, mono_mode) = {
            let st = state_arc.lock().unwrap();
            let prof = st.get_profile_live(&caller_acct_id);
            (
                Arc::clone(&st.monolingual),
                Arc::clone(&st.mono_bench),
                Arc::clone(&st.jmdict),
                prof.vocab,
                prof.config.anki.mono_mode,
            )
        };
        let entry_count = mono_arc.lock().unwrap().as_ref().map(|m| m.entry_count()).unwrap_or(0);
        let bench = bench_arc.lock().unwrap().clone();
        if entry_count == 0 || bench.is_empty() {
            respond_json(req, 200, &serde_json::json!({
                "loaded": false,
                "entry_count": entry_count,
                "comprehension_pct": 0,
                "ready_defs_pct": 0,
                "stage": "loading",
                "stage_label": "Indexing 国語辞典…",
                "mono_mode": mono_mode,
                "top_blockers": [],
            }));
            return;
        }
        let jm_g = jm_arc.lock().unwrap();
        // STRICTLY based on the user's actual Known Words (plus kana↔kanji aliases & ignored) — ZERO guessed/predicted credit!
        let is_known_for_mono = |lemma: &str| -> bool {
            vocab_snap.known.contains(lemma)
                || vocab_snap.ignored.contains(lemma)
                || jm_g
                    .as_ref()
                    .and_then(|jm| jm.find_known_kanji_alias(lemma, &vocab_snap.known))
                    .is_some()
        };

        let mut total_toks: usize = 0;
        let mut known_toks: usize = 0;
        let mut ready_defs: usize = 0;
        let mut blocker_counts: HashMap<String, u32> = HashMap::new();
        for (_headword, lemmas) in &bench {
            if lemmas.is_empty() {
                continue;
            }
            let mut def_unk: HashSet<&str> = HashSet::new();
            let mut def_known = 0usize;
            for l in lemmas {
                total_toks += 1;
                if is_known_for_mono(l) {
                    known_toks += 1;
                    def_known += 1;
                } else {
                    def_unk.insert(l.as_str());
                }
            }
            for u in &def_unk {
                *blocker_counts.entry((*u).to_string()).or_insert(0) += 1;
            }
            let def_pct = (def_known * 100) / lemmas.len();
            if def_unk.is_empty() || (lemmas.len() >= 5 && def_unk.len() <= 1 && def_pct >= 80) {
                ready_defs += 1;
            }
        }
        let comp_pct = if total_toks > 0 { ((known_toks * 100) / total_toks).min(100) as u8 } else { 0 };
        let ready_defs_pct = if !bench.is_empty() { ((ready_defs * 100) / bench.len()).min(100) as u8 } else { 0 };
        let (stage, stage_label) = if comp_pct >= 88 {
            ("monolingual", "Monolingual Fluent")
        } else if comp_pct >= 76 {
            ("bridge_ready", "Ready for Monolingual!")
        } else if comp_pct >= 58 {
            ("approaching", "Approaching Transition")
        } else {
            ("bilingual", "Building Core Vocab")
        };

        let mut blockers: Vec<(String, u32)> = blocker_counts.into_iter().collect();
        blockers.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let top_blockers: Vec<serde_json::Value> = blockers
            .into_iter()
            .take(48)
            .map(|(w, cnt)| {
                let mut reading = String::new();
                let mut meaning = String::new();
                if let Some(ref jm) = *jm_g {
                    if let Some(top) = jm.lookup(&w, &w, &w, "", None).into_iter().next() {
                        reading = top.reading;
                        meaning = top.senses.iter().take(2).map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; ")).collect::<Vec<_>>().join(" / ");
                    }
                }
                serde_json::json!({ "word": w, "count": cnt, "reading": reading, "meaning": meaning })
            })
            .collect();

        respond_json(req, 200, &serde_json::json!({
            "loaded": true,
            "entry_count": entry_count,
            "sample_size": bench.len(),
            "comprehension_pct": comp_pct,
            "ready_defs_pct": ready_defs_pct,
            "stage": stage,
            "stage_label": stage_label,
            "mono_mode": mono_mode,
            "top_blockers": top_blockers,
        }));
        return;
    }

    // GET /api/dict?q=<word>&lemma=<lemma>&pos=<pos>&sub_pos=<sub_pos>&read=<reading>&ctx=<context>&before=<left>&after=<right>&sent=<sentence>&title=<title>&anime_id=<id>
    // Instant (<1ms) contextual JMdict + JMnedict + AniList Cast + Slang + JPDB/BCCWJ Freq + Kanjium Pitch + cached AI contextual gloss!
    if method == Method::Get && path_only == "/api/dict" {
        let mut q_raw = String::new();
        let mut ctx_raw = String::new();
        let mut lemma_raw = String::new();
        let mut pos_raw = String::new();
        let mut sub_pos_raw = String::new();
        let mut read_raw = String::new();
        let mut before_raw = String::new();
        let mut after_raw = String::new();
        let mut sent_raw = String::new();
        let mut title_raw = String::new();
        let mut anime_id_raw = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let v_plus = v.replace('+', " ");
                if let Ok(dec) = percent_decode_str(&v_plus).decode_utf8() {
                    match k {
                        "q" => q_raw = dec.into_owned(),
                        "ctx" => ctx_raw = dec.into_owned(),
                        "lemma" => lemma_raw = dec.into_owned(),
                        "pos" => pos_raw = dec.into_owned(),
                        "sub_pos" => sub_pos_raw = dec.into_owned(),
                        "read" => read_raw = dec.into_owned(),
                        "before" => before_raw = dec.into_owned(),
                        "after" => after_raw = dec.into_owned(),
                        "sent" => sent_raw = dec.into_owned(),
                        "title" => title_raw = dec.into_owned(),
                        "anime_id" => anime_id_raw = dec.into_owned(),
                        _ => {}
                    }
                }
            }
        }
        let q = q_raw.trim().to_string();
        let ctx = ctx_raw.trim().to_string();
        let lemma = lemma_raw.trim().to_string();
        let pos = pos_raw.trim().to_string();
        let sub_pos = sub_pos_raw.trim().to_string();
        let read = read_raw.trim().to_string();
        let before = before_raw.trim_end().to_string();
        let after = after_raw.trim_start().to_string();
        let sent = sent_raw.trim().to_string();
        let title = title_raw.trim().to_string();
        let anime_id = safe_segment(anime_id_raw.trim()).unwrap_or_default();
        if q.is_empty() && lemma.is_empty() {
            return respond_json(req, 200, &serde_json::json!({ "query": q, "entries": [] }));
        }

        let (
            jmdict_arc,
            jmnedict_arc,
            freq_arc,
            pitch_arc,
            morph_arc,
            mono_arc,
            vocab_snap,
            mr,
            series_title,
            ai_available,
            cached_ctx,
        ) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            if let Some(ref mut sess) = st.active_session {
                let w = if !lemma.is_empty() { lemma.clone() } else { q.clone() };
                if !w.is_empty() && !sess.looked_up_words.contains(&w) {
                    sess.looked_up_words.push(w);
                    sess.words_looked_up = sess.looked_up_words.len() as u32;
                }
            }
            let stitle = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone())
                .unwrap_or_default();
            let eff_title = if !title.is_empty() { title.as_str() } else { stitle.as_str() };
            let ckey = if !sent.is_empty() {
                dict_context_cache_key(&q, &lemma, &sent, eff_title)
            } else {
                String::new()
            };
            let cached = if !ckey.is_empty() {
                st.dict_context_cache.get(&ckey).cloned()
            } else {
                None
            };
            let ai_ok = has_ai_auth_configured(&st);
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
                Arc::clone(&st.morph),
                Arc::clone(&st.monolingual),
                st.vocab.clone(),
                st.media_root.clone(),
                stitle,
                ai_ok,
                cached,
            )
        };
        let (
            mut entries,
            dict_words,
            name_words,
            jpdb_words,
            bccwj_words,
            pitch_words,
            matched_phrase,
            local_context_hint,
            low_confidence,
            needs_context_ai,
        ) = {
            let jm_guard = jmdict_arc.lock().unwrap();
            let nm_guard = jmnedict_arc.lock().unwrap();
            let fr_guard = freq_arc.lock().unwrap();
            let pt_guard = pitch_arc.lock().unwrap();
            let mp_guard = morph_arc.lock().unwrap();
            let mn_guard = mono_arc.lock().unwrap();
            let nm_ref = nm_guard.as_ref();
            let fr_ref = fr_guard.as_ref();
            let pt_ref = pt_guard.as_ref();
            let nw = nm_ref.map(|n| n.name_count()).unwrap_or(0);
            let jw = fr_ref.map(|f| f.jpdb_count()).unwrap_or(0);
            let bw = fr_ref.map(|f| f.bccwj_count()).unwrap_or(0);
            let pw = pt_ref.map(|p| p.entry_count()).unwrap_or(0);

            let mut list: Vec<dict::DictEntry> = Vec::new();
            // 1. Active anime's AniList character cast (instant recognition of 岡倫, 紅莉栖, まゆり, 鳳凰院凶真, etc.!)
            if !anime_id.is_empty() {
                let chars = crate::kitsunekko::load_series_characters(&mr, &anime_id);
                let mut char_hits = dict::lookup_series_characters(&q, &chars, &series_title);
                if char_hits.is_empty() && !lemma.is_empty() && lemma != q {
                    char_hits = dict::lookup_series_characters(&lemma, &chars, &series_title);
                }
                list.extend(char_hits);
            }
            // 2. Built-in Colloquial / Anime / Internet Slang layer
            let mut slang_hits = dict::slang_lookup(&q);
            if slang_hits.is_empty() && !lemma.is_empty() && lemma != q {
                slang_hits = dict::slang_lookup(&lemma);
            }
            list.extend(slang_hits);

            // 3. Full local contextual JMdict (219k) + JMnedict (715k)
            let mut m_phrase: Option<String> = None;
            let mut loc_hint: Option<String> = None;
            let mut low_conf = false;
            let mut needs_ai = !sent.is_empty();
            let dw = if let Some(ref local) = *jm_guard {
                let eff_title_str = if !title.is_empty() { title.as_str() } else { series_title.as_str() };
                let lctx = dict::LookupContext {
                    surface: &q,
                    lemma: &lemma,
                    pos: &pos,
                    sub_pos: &sub_pos,
                    reading: &read,
                    before: &before,
                    after: &after,
                    sentence: &sent,
                    ctx: &ctx,
                    title: eff_title_str,
                };
                let outcome = local.lookup_contextual(&lctx, fr_ref, nm_ref);
                m_phrase = outcome.matched_phrase;
                loc_hint = outcome.local_context_hint;
                low_conf = outcome.low_confidence && list.is_empty();
                needs_ai = outcome.needs_context_ai;
                for h in outcome.entries {
                    if !list.iter().any(|x| x.word == h.word && x.reading == h.reading && x.senses.first().map(|s| &s.defs) == h.senses.first().map(|s| &s.defs)) {
                        list.push(h);
                    }
                }
                local.word_count()
            } else {
                0
            };

            // 4. Enrich every entry with JPDB v2.2 & BCCWJ frequency ranks + Kanjium Tokyo pitch accent!
            dict::enrich_entries(&mut list, fr_ref, pt_ref);

            // 5. Enrich every entry with local Japanese→Japanese monolingual definitions & personal readiness % (strictly Known Words!)
            if let Some(ref mn) = *mn_guard {
                let eff_title_str = if !title.is_empty() { title.as_str() } else { series_title.as_str() };
                for e in &mut list {
                    if let Some(mut mdefs) = mn.lookup(&e.word, &e.reading) {
                        dict::LocalMonoDict::rank_senses_contextual(&e.word, &mut mdefs, &before, &after, eff_title_str);
                        if let Some(first_def) = mdefs.first() {
                            if let Some(ref mp) = *mp_guard {
                                let toks: Vec<String> = mp
                                    .tokenize_line_full(first_def, jm_guard.as_ref(), None, None)
                                    .into_iter()
                                    .filter(|tk| tk.content && !tk.ignore && !tk.annotation && tk.lemma != e.word && !tk.lemma.is_empty())
                                    .map(|tk| tk.lemma)
                                    .collect();
                                let mut unks: Vec<String> = Vec::new();
                                let mut known_c = 0usize;
                                for l in &toks {
                                    if vocab_snap.known.contains(l)
                                        || vocab_snap.ignored.contains(l)
                                        || jm_guard
                                            .as_ref()
                                            .and_then(|jm| jm.find_known_kanji_alias(l, &vocab_snap.known))
                                            .is_some()
                                    {
                                        known_c += 1;
                                    } else if !unks.contains(l) {
                                        unks.push(l.clone());
                                    }
                                }
                                let pct = if toks.is_empty() { 0 } else { ((known_c * 100) / toks.len()).min(100) as u8 };
                                e.mono_comp_pct = Some(pct);
                                e.mono_ready = !toks.is_empty() && (unks.is_empty() || (toks.len() >= 5 && unks.len() <= 1 && pct >= 80));
                                e.mono_unknowns = unks;
                            }
                        }
                        e.mono_defs = mdefs;
                    }
                }
            }
            (list, dw, nw, jw, bw, pw, m_phrase, loc_hint, low_conf, needs_ai)
        };
        entries.truncate(6);
        respond_json(
            req,
            200,
            &serde_json::json!({
                "query": q,
                "entries": entries,
                "local": true,
                "dict_words": dict_words,
                "name_words": name_words,
                "jpdb_words": jpdb_words,
                "bccwj_words": bccwj_words,
                "pitch_words": pitch_words,
                "matched_phrase": matched_phrase,
                "local_context_hint": local_context_hint,
                "low_confidence": low_confidence,
                "needs_context_ai": needs_context_ai,
                "ai_available": ai_available,
                "contextual": cached_ctx,
            }),
        );
        return;
    }

    // POST /api/dict/context
    // Fast, persistently cached AI contextual dictionary disambiguation + automatic JMdict re-grounding!
    if method == Method::Post && path_only == "/api/dict/context" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let q = v["q"].as_str().unwrap_or("").trim().to_string();
        let lemma = v["lemma"].as_str().unwrap_or("").trim().to_string();
        let pos = v["pos"].as_str().unwrap_or("").trim().to_string();
        let sub_pos = v["sub_pos"].as_str().unwrap_or("").trim().to_string();
        let read = v["read"].as_str().unwrap_or("").trim().to_string();
        let before = v["before"].as_str().unwrap_or("").trim_end().to_string();
        let after = v["after"].as_str().unwrap_or("").trim_start().to_string();
        let sentence = v["sentence"].as_str().unwrap_or("").trim().to_string();
        let prev_cue = v["prev_cue"].as_str().unwrap_or("").trim().to_string();
        let next_cue = v["next_cue"].as_str().unwrap_or("").trim().to_string();
        let anime_id = safe_segment(v["anime_id"].as_str().unwrap_or("").trim()).unwrap_or_default();
        let video_id = v["video_id"].as_str().unwrap_or("").trim().to_string();
        let title_in = v["title"].as_str().unwrap_or("").trim().to_string();
        let channel = v["channel"].as_str().unwrap_or("").trim().to_string();
        let ts = v["ts"].as_f64();
        let force = v["force"].as_bool().unwrap_or(false);

        if q.is_empty() && lemma.is_empty() {
            return respond_json(req, 200, &serde_json::json!({ "ok": false, "error": "Empty query" }));
        }

        let (
            jmdict_arc,
            jmnedict_arc,
            freq_arc,
            pitch_arc,
            morph_arc,
            mono_arc,
            vocab_snap,
            eff_title,
            scene_ctx,
            cache_key,
            cached_opt,
        ) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let stitle = if !anime_id.is_empty() {
                st.library
                    .iter()
                    .find(|a| a.id == anime_id)
                    .map(|a| a.title.clone())
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let eff_t = if !title_in.is_empty() {
                if !channel.is_empty() && !title_in.contains(&channel) {
                    format!("{} ({})", title_in, channel)
                } else {
                    title_in.clone()
                }
            } else {
                stitle
            };
            // Pull active synopsis summary + nearest scene beat if cached in synopses.json
            let mut sc_ctx = String::new();
            let syn_key_opt = if !video_id.is_empty() {
                Some(format!("yt::{}", video_id))
            } else if !anime_id.is_empty() {
                st.synopses
                    .episodes
                    .keys()
                    .find(|k| k.starts_with(&format!("{}::", anime_id)))
                    .cloned()
            } else {
                None
            };
            if let Some(sk) = syn_key_opt {
                if let Some(ep_syn) = st.synopses.episodes.get(&sk) {
                    if let Some(t) = ts {
                        if let Some(beat) = ep_syn.beats.iter().rev().find(|b| b.start <= t + 2.0) {
                            sc_ctx.push_str(beat.text.trim());
                        }
                    }
                    if sc_ctx.is_empty() && !ep_syn.episode_summary.is_empty() {
                        sc_ctx = ep_syn.episode_summary.chars().take(160).collect();
                    }
                }
            }
            let ckey = dict_context_cache_key(&q, &lemma, &sentence, &eff_t);
            let hit = if !force && !sentence.is_empty() {
                st.dict_context_cache.get(&ckey).cloned()
            } else {
                None
            };
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
                Arc::clone(&st.morph),
                Arc::clone(&st.monolingual),
                st.vocab.clone(),
                eff_t,
                sc_ctx,
                ckey,
                hit,
            )
        };

        if let Some(cached) = cached_opt {
            return respond_json(
                req,
                200,
                &serde_json::json!({ "ok": true, "cached": true, "contextual": cached }),
            );
        }

        let auth = match resolve_ai_auth(&state_arc) {
            Ok(a) => a,
            Err(e) => {
                return respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": false, "ai_available": false, "error": e }),
                );
            }
        };

        // Gather local JMdict candidates (brief lock, released BEFORE network call!)
        let local_candidates: Vec<dict::DictEntry> = {
            let jm_g = jmdict_arc.lock().unwrap();
            let nm_g = jmnedict_arc.lock().unwrap();
            let fr_g = freq_arc.lock().unwrap();
            if let Some(ref local) = *jm_g {
                let lctx = dict::LookupContext {
                    surface: &q,
                    lemma: &lemma,
                    pos: &pos,
                    sub_pos: &sub_pos,
                    reading: &read,
                    before: &before,
                    after: &after,
                    sentence: &sentence,
                    ctx: &format!("{}{}", q, after),
                    title: &eff_title,
                };
                let mut res = local.lookup_contextual(&lctx, fr_g.as_ref(), nm_g.as_ref()).entries;
                res.truncate(4);
                res
            } else {
                Vec::new()
            }
        };

        let mut ctx_res = match agent::contextual_dict_lookup(
            &auth,
            &q,
            &lemma,
            &pos,
            &read,
            &before,
            &after,
            &sentence,
            &prev_cue,
            &next_cue,
            &eff_title,
            &scene_ctx,
            &local_candidates,
        ) {
            Ok(r) => r,
            Err(e) => {
                return respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": false, "ai_available": true, "error": e }),
                );
            }
        };

        // Re-ground against real local JMdict + Pitch + JLPT + Freq + Monolingual if AI corrected a parser/homophone miss!
        let needs_reground = !ctx_res.reground_word.is_empty()
            && (ctx_res.selected_entry_idx < 0
                || local_candidates
                    .get(ctx_res.selected_entry_idx as usize)
                    .map_or(true, |e| e.word != ctx_res.reground_word && e.reading != ctx_res.reground_word));
        if needs_reground {
            let jm_g = jmdict_arc.lock().unwrap();
            let nm_g = jmnedict_arc.lock().unwrap();
            let fr_g = freq_arc.lock().unwrap();
            let pt_g = pitch_arc.lock().unwrap();
            let mp_g = morph_arc.lock().unwrap();
            let mn_g = mono_arc.lock().unwrap();
            if let Some(ref local) = *jm_g {
                let rg_ctx = dict::LookupContext {
                    surface: &ctx_res.reground_word,
                    lemma: &ctx_res.reground_word,
                    pos: "",
                    sub_pos: "",
                    reading: &ctx_res.reground_reading,
                    before: &before,
                    after: &after,
                    sentence: &sentence,
                    ctx: &ctx_res.reground_word,
                    title: &eff_title,
                };
                let mut rg_entries = local.lookup_contextual(&rg_ctx, fr_g.as_ref(), nm_g.as_ref()).entries;
                dict::enrich_entries(&mut rg_entries, fr_g.as_ref(), pt_g.as_ref());
                if let Some(mut top_rg) = rg_entries.into_iter().next() {
                    if let Some(ref mn) = *mn_g {
                        if let Some(mut mdefs) = mn.lookup(&top_rg.word, &top_rg.reading) {
                            dict::LocalMonoDict::rank_senses_contextual(&top_rg.word, &mut mdefs, &before, &after, &eff_title);
                            if let Some(first_def) = mdefs.first() {
                                if let Some(ref mp) = *mp_g {
                                    let toks: Vec<String> = mp
                                        .tokenize_line_full(first_def, jm_g.as_ref(), None, None)
                                        .into_iter()
                                        .filter(|tk| tk.content && !tk.ignore && !tk.annotation && tk.lemma != top_rg.word && !tk.lemma.is_empty())
                                        .map(|tk| tk.lemma)
                                        .collect();
                                    let mut unks: Vec<String> = Vec::new();
                                    let mut known_c = 0usize;
                                    for l in &toks {
                                        if vocab_snap.known.contains(l)
                                            || vocab_snap.ignored.contains(l)
                                            || local.find_known_kanji_alias(l, &vocab_snap.known).is_some()
                                        {
                                            known_c += 1;
                                        } else if !unks.contains(l) {
                                            unks.push(l.clone());
                                        }
                                    }
                                    let pct = if toks.is_empty() { 0 } else { ((known_c * 100) / toks.len()).min(100) as u8 };
                                    top_rg.mono_comp_pct = Some(pct);
                                    top_rg.mono_ready = !toks.is_empty() && (unks.is_empty() || (toks.len() >= 5 && unks.len() <= 1 && pct >= 80));
                                    top_rg.mono_unknowns = unks;
                                }
                            }
                            top_rg.mono_defs = mdefs;
                        }
                    }
                    ctx_res.regrounded_entry = Some(top_rg);
                }
            }
        }

        // Persist in server cache (capped at 2,500 entries so memory & disk stay tiny)
        if !sentence.is_empty() {
            let (cache_path, snap_to_save) = {
                let mut st = state_arc.lock().unwrap();
                if st.dict_context_cache.len() >= 2_500 {
                    let drop_keys: Vec<String> = st.dict_context_cache.keys().take(400).cloned().collect();
                    for dk in drop_keys {
                        st.dict_context_cache.remove(&dk);
                    }
                }
                st.dict_context_cache.insert(cache_key, ctx_res.clone());
                (st.dict_context_cache_file.clone(), st.dict_context_cache.clone())
            };
            thread::spawn(move || {
                save_dict_context_cache(&cache_path, &snap_to_save);
            });
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "cached": false,
                "contextual": ctx_res,
            }),
        );
        return;
    }

    // PUT /api/vocab (tag word as known | learning | unknown | ignore | priority)
    if method == Method::Put && path_only == "/api/vocab" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: VocabSetReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let (vocab, canonical_word, vocab_rev) = {
            let (jmdict_arc, known_snap_opt) = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&caller_acct_id);
                let ks = if parsed.status == "unknown" {
                    Some(st.vocab.known.clone())
                } else {
                    None
                };
                (Arc::clone(&st.jmdict), ks)
            };
            let raw_w = parsed.word.trim().to_string();
            let alt_w = parsed.alt_word.trim().to_string();
            let (clean_w, extra_unmark_aliases) = {
                let jm_g = jmdict_arc.lock().unwrap();
                let jm_ref = jm_g.as_ref();
                let cw = crate::vocab::canonicalize_word_safe(jm_ref, &raw_w);
                let mut aliases: Vec<String> = Vec::new();
                if let (Some(jm), Some(ref known_set)) = (jm_ref, known_snap_opt) {
                    if let Some(k_alias) = jm.find_known_kanji_alias(&raw_w, known_set) {
                        aliases.push(k_alias);
                    }
                    if cw != raw_w {
                        if let Some(k_alias) = jm.find_known_kanji_alias(&cw, known_set) {
                            aliases.push(k_alias);
                        }
                    }
                }
                (cw, aliases)
            };
            let mut st = state_arc.lock().unwrap();
            // CRITICAL in Watch Party / multi-user mode: re-assert caller's account inside the lock
            // so concurrent requests from another peer can NEVER steal this vocab update!
            let _ = st.ensure_loaded_account(&caller_acct_id);
            // Block pure-Latin/English subtitle tokens from being added to Known/Learning/Priority (still allow removing via "unknown")
            if parsed.status != "unknown" && parsed.status != "ignore" && !crate::vocab::has_jp_char(&clean_w) {
                let rev = st.vocab_rev(&caller_acct_id);
                (st.vocab.clone(), clean_w, rev)
            } else {
                let was_known = st.vocab.known.contains(&clean_w);
                if raw_w != clean_w && !raw_w.is_empty() {
                    st.vocab.set_status(&raw_w, "unknown");
                }
                // Only remove alternate/kanji-alias forms when explicitly unmarking ("unknown"); NEVER delete an alternate spelling
                // when marking known (prevents すごい/凄い from ping-ponging back to unknown!)
                if parsed.status == "unknown" {
                    if !alt_w.is_empty() && alt_w != clean_w && alt_w != raw_w {
                        st.vocab.set_status(&alt_w, "unknown");
                    }
                    for al in &extra_unmark_aliases {
                        st.vocab.set_status(al, "unknown");
                    }
                }
                st.vocab.set_status(&clean_w, &parsed.status);
                if let Some(ref mut sess) = st.active_session {
                    if parsed.status == "known" && !was_known && !clean_w.is_empty() {
                        if !sess.known_words.contains(&clean_w) {
                            sess.known_words.push(clean_w.clone());
                            sess.words_marked_known = sess.known_words.len() as u32;
                        }
                    } else if parsed.status == "learning" && !clean_w.is_empty() {
                        if !sess.learning_words.contains(&clean_w) {
                            sess.learning_words.push(clean_w.clone());
                        }
                    }
                }
                let rev = st.save_vocab_and_profile();
                (st.vocab.clone(), clean_w, rev)
            }
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(
            req,
            200,
            &serde_json::json!({ "vocab": vocab, "canonical_word": canonical_word, "vocab_rev": vocab_rev }),
        );
        return;
    }

    // POST /api/vocab/import (import known word list from txt/csv/json)
    if method == Method::Post && path_only == "/api/vocab/import" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: VocabImportReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let (count, vocab, vocab_rev) = {
            let mut imported_v = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&caller_acct_id);
                st.vocab.clone()
            };
            let c = imported_v.import_bulk(&parsed.text, &parsed.status);
            let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
            {
                let jm_g = jm_arc.lock().unwrap();
                if let Some(ref jm) = *jm_g {
                    imported_v.canonicalize_with_dict(jm);
                }
            }
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            // Union-merge the imported words into live st.vocab so concurrent clicks during import aren't lost!
            for w in imported_v.known {
                st.vocab.set_status(&w, "known");
            }
            for w in imported_v.learning {
                if !st.vocab.known.contains(&w) && !st.vocab.ignored.contains(&w) {
                    st.vocab.set_status(&w, "learning");
                }
            }
            for w in imported_v.ignored {
                if !st.vocab.known.contains(&w) {
                    st.vocab.set_status(&w, "ignore");
                }
            }
            let rev = st.save_vocab_and_profile();
            (c, st.vocab.clone(), rev)
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(
            req,
            200,
            &serde_json::json!({ "imported": count, "vocab": vocab, "vocab_rev": vocab_rev }),
        );
        return;
    }

    // GET /api/vocab/export?format=json|txt
    if method == Method::Get && path_only == "/api/vocab/export" {
        let is_txt = query.contains("format=txt");
        let (content, mime, fname) = {
            let st = state_arc.lock().unwrap();
            let vb = st.get_profile_live(&caller_acct_id).vocab;
            if is_txt {
                (
                    vb.export_txt(),
                    "text/plain; charset=utf-8",
                    "kiku-known-words.txt",
                )
            } else {
                (
                    serde_json::to_string_pretty(&vb).unwrap_or_else(|_| "{}".into()),
                    "application/json; charset=utf-8",
                    "kiku-vocab.json",
                )
            }
        };
        let resp = Response::from_string(content)
            .with_header(Header::from_bytes("Content-Type", mime).unwrap())
            .with_header(
                Header::from_bytes(
                    "Content-Disposition",
                    format!("attachment; filename=\"{}\"", fname),
                )
                .unwrap(),
            );
        let _ = req.respond(resp);
        return;
    }

    // POST /api/progress or PUT /api/progress (cache audio position + full-listen count)
    if (method == Method::Put || method == Method::Post) && path_only == "/api/progress" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: ProgressUpdateReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let key = format!("{}/{}", parsed.anime_id, parsed.episode_id);
        let entry = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let p = st
                .data
                .progress
                .entry(key.clone())
                .or_insert_with(EpisodeProgress::default);
            if parsed.duration_secs > 0.0 {
                p.duration_secs = parsed.duration_secs;
            }
            let near_end = p.duration_secs > 15.0
                && (parsed.position_secs >= (p.duration_secs - 10.0)
                    || (parsed.position_secs / p.duration_secs) >= 0.95);
            if parsed.completed {
                p.completions = p.completions.saturating_add(1);
                p.position_secs = 0.0;
            } else if near_end {
                p.position_secs = 0.0;
            } else {
                p.position_secs = parsed.position_secs.max(0.0);
            }
            p.last_played_at = timeutil::now_utc_rfc3339();
            let cloned = p.clone();
            st.save();
            cloned
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "key": key, "progress": entry }),
        );
        return;
    }

    // GET /api/thumb/{anime_id}/{ep_id} (cached random scene frame extracted from episode video via ffmpeg)
    if method == Method::Get && path_only.starts_with("/api/thumb/") {
        let rest = path_only.trim_start_matches("/api/thumb/");
        if let Some((raw_aid, raw_eid)) = rest.split_once('/') {
            let Some(anime_id) = safe_segment(raw_aid) else {
                return respond_err(req, 400, "Invalid anime id");
            };
            let ep_id = percent_decode_str(raw_eid)
                .decode_utf8()
                .map(|c| c.into_owned())
                .unwrap_or_else(|_| raw_eid.to_string());
            let safe_eid: String = ep_id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let (media_root, fname_opt, cover_opt) = {
                let st = state_arc.lock().unwrap();
                let series = st.library.iter().find(|a| a.id == anime_id);
                let ep_fname = series
                    .and_then(|s| s.episodes.iter().find(|e| e.id == ep_id))
                    .and_then(|e| e.filename.clone());
                let cov = series.and_then(|s| s.cover_file.clone());
                (st.media_root.clone(), ep_fname, cov)
            };
            let series_dir = media_root.join(&anime_id);
            let thumbs_dir = series_dir.join(".thumbs");
            let thumb_path = thumbs_dir.join(format!("{}.jpg", safe_eid));

            if !thumb_path.is_file() {
                if let Some(ref fname) = fname_opt {
                    let media_path = series_dir.join(fname);
                    let ext = media_path
                        .extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    if media_path.is_file() && matches!(ext.as_str(), "mkv" | "mp4" | "m4v" | "webm" | "mov" | "avi") {
                        let _ = fs::create_dir_all(&thumbs_dir);
                        // Deterministic-random frame timestamp in [160s .. 1060s] (past OP, before ED!)
                        let mut h: u64 = 5381;
                        for b in format!("{}:{}", anime_id, ep_id).bytes() {
                            h = h.wrapping_mul(33).wrapping_add(b as u64);
                        }
                        let seek_secs = 160 + (h % 900);
                        let ok = Command::new("ffmpeg")
                            .args([
                                "-v",
                                "error",
                                "-ss",
                                &seek_secs.to_string(),
                                "-i",
                                &media_path.to_string_lossy(),
                                "-vframes",
                                "1",
                                "-vf",
                                "scale=320:-1",
                                "-q:v",
                                "4",
                                "-y",
                                &thumb_path.to_string_lossy(),
                            ])
                            .status()
                            .map(|s| s.success())
                            .unwrap_or(false);
                        // Fallback to 20s if episode is shorter than seek_secs (e.g. short OVA/Special!)
                        if !ok || !thumb_path.is_file() || thumb_path.metadata().map(|m| m.len() < 512).unwrap_or(true) {
                            let _ = Command::new("ffmpeg")
                                .args([
                                    "-v",
                                    "error",
                                    "-ss",
                                    "20",
                                    "-i",
                                    &media_path.to_string_lossy(),
                                    "-vframes",
                                    "1",
                                    "-vf",
                                    "scale=320:-1",
                                    "-q:v",
                                    "4",
                                    "-y",
                                    &thumb_path.to_string_lossy(),
                                ])
                                .status();
                        }
                    }
                }
            }

            if thumb_path.is_file() {
                if let Ok(bytes) = fs::read(&thumb_path) {
                    let mut resp = Response::from_data(bytes).with_status_code(200);
                    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"image/jpeg"[..]) {
                        resp.add_header(h);
                    }
                    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"public, max-age=86400"[..]) {
                        resp.add_header(h);
                    }
                    let _ = req.respond(resp);
                    return;
                }
            }
            // Fallback to series cover if audio-only or thumbnail failed
            if let Some(cov) = cover_opt {
                let cov_path = series_dir.join(cov);
                if let Ok(bytes) = fs::read(&cov_path) {
                    let mut resp = Response::from_data(bytes).with_status_code(200);
                    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], mime_for_ext(&cov_path).as_bytes()) {
                        resp.add_header(h);
                    }
                    let _ = req.respond(resp);
                    return;
                }
            }
            return respond_err(req, 404, "Thumbnail not available");
        }
    }

    // GET /api/state
    if method == Method::Get && path_only == "/api/state" {
        let payload = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let rev = st.vocab_rev(&caller_acct_id);
            serde_json::json!({
                "config": st.public_config(),
                "library": st.library,
                "playlists": st.data.playlists,
                "history": st.data.history,
                "active_session": st.active_session,
                "stats": st.compute_stats(),
                "media_root": st.media_root.to_string_lossy(),
                "whisper_ready": st.find_whisper().is_some(),
                "vocab": st.vocab,
                "vocab_rev": rev,
                "progress": st.data.progress,
                "anki_card_counts": st.data.anki_card_counts,
                "ingest_jobs": st.ingest_jobs,
                "youtube": st.youtube.videos,
                "active_account": st.active_public_account(),
                "accounts": st.public_accounts(),
            })
        };
        respond_json(req, 200, &payload);
        return;
    }

    // GET /api/accounts/<id>/known-words — Explore ANY user's ENTIRE live known word list (zero truncation!)
    if method == Method::Get
        && path_only.starts_with("/api/accounts/")
        && path_only.ends_with("/known-words")
    {
        let raw_id = path_only
            .trim_start_matches("/api/accounts/")
            .trim_end_matches("/known-words")
            .trim_matches('/');
        let target_id = percent_decode_str(raw_id)
            .decode_utf8_lossy()
            .trim()
            .to_string();
        let (target_acct_opt, target_vocab, my_vocab, my_rev, jm_arc, fr_arc, all_accts) = {
            let st = state_arc.lock().unwrap();
            let tgt = st
                .accounts
                .accounts
                .iter()
                .find(|a| a.id == target_id || a.username.eq_ignore_ascii_case(&target_id))
                .cloned();
            let tv = tgt
                .as_ref()
                .map(|a| st.get_profile_live(&a.id).vocab)
                .unwrap_or_default();
            let mv = st.get_profile_live(&caller_acct_id).vocab;
            let mrev = st.vocab_rev(&caller_acct_id);
            (
                tgt,
                tv,
                mv,
                mrev,
                Arc::clone(&st.jmdict),
                Arc::clone(&st.freq),
                st.public_accounts(),
            )
        };
        let Some(target_acct) = target_acct_opt else {
            return respond_err(req, 404, "Account not found");
        };
        let is_self = target_acct.id == caller_acct_id;
        let jm_g = jm_arc.lock().unwrap();
        let fr_g = fr_arc.lock().unwrap();
        let jm_ref = jm_g.as_ref();
        let fr_ref = fr_g.as_ref();

        let mut shared_count = 0usize;
        let mut only_them_count = 0usize;
        let mut my_learning_count = 0usize;
        let mut entries: Vec<(u32, String, String, String, &'static str, bool)> =
            Vec::with_capacity(target_vocab.known.len());

        for w in &target_vocab.known {
            let my_status: &'static str = if is_self
                || my_vocab.known.contains(w)
                || jm_ref
                    .and_then(|jm| jm.find_known_kanji_alias(w, &my_vocab.known))
                    .is_some()
            {
                "known"
            } else if my_vocab.learning.contains(w) {
                "learning"
            } else if my_vocab.priority.contains(w) {
                "priority"
            } else if my_vocab.ignored.contains(w) {
                "ignore"
            } else {
                "unknown"
            };
            let shared = my_status == "known";
            if shared {
                shared_count += 1;
            } else {
                only_them_count += 1;
            }
            if my_status == "learning" {
                my_learning_count += 1;
            }
            let (reading, meaning) = jm_ref
                .and_then(|jm| jm.quick_gloss(w))
                .unwrap_or_default();
            let rk_raw = fr_ref.and_then(|f| f.jpdb_rank(w)).unwrap_or(u32::MAX);
            entries.push((rk_raw, w.clone(), reading, meaning, my_status, shared));
        }

        // Default order: most common JPDB rank first, then lexicographical
        entries.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
        let total_known = entries.len();
        let words_json: Vec<serde_json::Value> = entries
            .into_iter()
            .map(|(rk_raw, word, reading, meaning, my_status, shared)| {
                let freq_rank = if rk_raw == u32::MAX { None } else { Some(rk_raw) };
                serde_json::json!({
                    "word": word,
                    "reading": reading,
                    "meaning": meaning,
                    "freq_rank": freq_rank,
                    "my_status": my_status,
                    "shared": shared,
                })
            })
            .collect();

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "account": {
                    "id": target_acct.id,
                    "username": target_acct.username,
                    "display_name": target_acct.display_name,
                    "avatar_color": target_acct.avatar_color,
                    "avatar_url": target_acct.avatar_url,
                    "known_count": total_known,
                },
                "is_self": is_self,
                "total_known": total_known,
                "shared_count": shared_count,
                "only_them_count": only_them_count,
                "my_learning_count": my_learning_count,
                "vocab_rev": my_rev,
                "accounts": all_accts,
                "words": words_json,
            }),
        );
        return;
    }

    // GET /api/accounts
    if method == Method::Get && path_only == "/api/accounts" {
        let payload = {
            let st = state_arc.lock().unwrap();
            let active_pub = st
                .accounts
                .accounts
                .iter()
                .find(|a| a.id == caller_acct_id)
                .map(|a| {
                    let mut pa = PublicAccount::from(a);
                    let (kc, dk, rm) = st.known_stats_for_account(&a.id);
                    pa.known_count = kc;
                    pa.daily_known = dk;
                    pa.recent_daily_mins = rm;
                    pa
                })
                .or_else(|| st.active_public_account());
            serde_json::json!({
                "active_account": active_pub,
                "accounts": st.public_accounts(),
            })
        };
        respond_json(req, 200, &payload);
        return;
    }

    // POST /api/accounts/register (Create new isolated user account + launch onboarding)
    if method == Method::Post && path_only == "/api/accounts/register" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let display_name = v["display_name"].as_str().unwrap_or("").trim().to_string();
        let raw_user = v["username"].as_str().unwrap_or(&display_name).trim().to_lowercase();
        let username: String = raw_user
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .take(24)
            .collect();
        let pin = v["pin"].as_str().unwrap_or("").trim().to_string();
        let avatar_color = v["avatar_color"]
            .as_str()
            .filter(|s| s.starts_with('#') && s.len() <= 9)
            .unwrap_or("#F59E0B")
            .to_string();
        let avatar_url = v["avatar_url"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| s.is_empty() || s.starts_with("https://") || s.starts_with("http://") || s.starts_with('/'))
            .unwrap_or("")
            .to_string();
        let background_url = v["background_url"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| s.is_empty() || s.starts_with("https://") || s.starts_with("http://") || s.starts_with('/'))
            .unwrap_or("")
            .to_string();

        if display_name.is_empty() || username.len() < 2 {
            return respond_err(req, 400, "Enter a name (at least 2 letters/numbers)");
        }

        let res = {
            let mut st = state_arc.lock().unwrap();
            if st.accounts.accounts.iter().any(|a| a.username == username) {
                Err("That username already exists".to_string())
            } else {
                let id = format!("u-{}-{}", username, timeutil::now_unix_millis() % 100_000);
                let pin_hash = hash_pin(&id, &pin);
                st.accounts.accounts.push(AccountRecord {
                    id: id.clone(),
                    username,
                    display_name,
                    avatar_color,
                    avatar_url,
                    background_url,
                    pin_hash,
                    created_at: timeutil::now_utc_rfc3339(),
                    onboarded: false,
                });
                st.save_accounts();
                st.switch_account(&id).map(|_| id)
            }
        };
        match res {
            Ok(new_id) => {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&new_id);
                respond_json(
                    req,
                    200,
                    &serde_json::json!({
                        "ok": true,
                        "active_account": st.active_public_account(),
                        "accounts": st.public_accounts(),
                    }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // POST /api/accounts/login (Switch to existing account with optional PIN check)
    if method == Method::Post && path_only == "/api/accounts/login" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let account_id = v["account_id"].as_str().unwrap_or("").trim().to_string();
        let pin = v["pin"].as_str().unwrap_or("").trim().to_string();
        let res = {
            let mut st = state_arc.lock().unwrap();
            let target = st
                .accounts
                .accounts
                .iter()
                .find(|a| a.id == account_id || a.username == account_id.to_lowercase())
                .cloned();
            match target {
                None => Err("Account not found".to_string()),
                Some(acc) => {
                    if !acc.pin_hash.is_empty() && hash_pin(&acc.id, &pin) != acc.pin_hash {
                        Err("Incorrect PIN".to_string())
                    } else {
                        st.switch_account(&acc.id).map(|_| acc.id)
                    }
                }
            }
        };
        match res {
            Ok(switched_id) => {
                trigger_cloud_sync_async(&state_arc, &switched_id);
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&switched_id);
                respond_json(
                    req,
                    200,
                    &serde_json::json!({
                        "ok": true,
                        "active_account": st.active_public_account(),
                        "accounts": st.public_accounts(),
                    }),
                );
            }
            Err(e) => respond_err(req, 401, &e),
        }
        return;
    }

    // POST /api/accounts/onboarding (Save theme, tracking mode, interests, starter vocab seed & complete onboarding)
    if method == Method::Post && path_only == "/api/accounts/onboarding" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let level = v["level"].as_str().unwrap_or("beginner");
        let theme = v["theme"].as_str().unwrap_or("washi").to_string();
        let tracking_mode = if v["tracking_mode"].as_str() == Some("toggl") {
            "toggl".to_string()
        } else {
            "builtin".to_string()
        };
        let goal = v["daily_goal_minutes"].as_u64().unwrap_or(45).clamp(5, 720) as u32;
        let interests: Vec<String> = v["interests"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
            .unwrap_or_default();

        // Starter core vocabulary seeds by self-selected level so T+1 is useful from minute 1
        let n5_seed: &[&str] = &[
            "人","日","今","今日","昨日","明日","時間","年","月","水","火","木","山","川","家","学校","仕事","会社","友達","先生","学生","名前","言葉","本","映画","音楽","料理","食べる","飲む","見る","聞く","話す","書く","読む","行く","来る","帰る","買う","使う","作る","知る","分かる","思う","言う","持つ","待つ","寝る","起きる","遊ぶ","歩く","走る","大きい","小さい","新しい","古い","良い","悪い","高い","安い","多い","少ない","長い","短い","早い","遅い","近い","遠い","熱い","冷たい","面白い","楽しい","嬉しい","悲しい","難しい","優しい","好き","嫌い","元気","静か","綺麗","有名","大切","大丈夫","本当に","とても","少し","たくさん","いつも","時々","もう","まだ","すぐ","一緒に",
        ];
        let n4_extra: &[&str] = &[
            "世界","社会","生活","文化","歴史","科学","自然","経験","理由","意味","問題","答え","質問","説明","意見","気持ち","心","体","頭","顔","目","耳","口","手","足","声","音","光","風","雨","雪","空","海","森","花","動物","考える","決める","始める","終わる","続ける","変える","変わる","選ぶ","調べる","探す","見つける","忘れる","覚える","信じる","頼む","手伝う","助ける","守る","勝つ","負ける","笑う","泣く","怒る","驚く","喜ぶ","心配","安心","自由","安全","危険","必要","特別","普通","簡単","複雑","正確","最近","最初","最後","突然","偶然","必ず","多分","絶対","実は","もちろん","やっぱり",
        ];

        let payload = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.data.config.prefs.theme = theme;
            st.data.config.tracking_mode = tracking_mode;
            st.data.config.daily_goal_minutes = goal;
            st.data.config.onboarded = true;

            if !interests.is_empty() && st.data.config.yt_tabs.is_empty() {
                let builtin_lower = ["for you", "all", "vlog", "vlogs", "talk", "gaming", "tech", "jp", "news", "saved"];
                for (idx, lbl) in interests.iter().take(6).enumerate() {
                    if builtin_lower.contains(&lbl.to_lowercase().as_str()) {
                        continue;
                    }
                    st.data.config.yt_tabs.push(YtCustomTab {
                        id: format!("ob-{}-{}", idx, timeutil::now_unix_millis() % 10000),
                        label: lbl.clone(),
                        query: lbl.clone(),
                    });
                }
            }

            if level == "n4" || level == "intermediate" || level == "advanced" {
                for w in n5_seed {
                    st.vocab.set_status(w, "known");
                }
            }
            if level == "intermediate" || level == "advanced" {
                for w in n4_extra {
                    st.vocab.set_status(w, "known");
                }
            }
            if let Some(arr) = v["seed_known_words"].as_array() {
                for x in arr {
                    if let Some(w) = x.as_str() {
                        st.vocab.set_status(w, "known");
                    }
                }
            }

            let active_id = st.current_loaded_id.clone();
            if let Some(acc) = st.accounts.accounts.iter_mut().find(|a| a.id == active_id) {
                acc.onboarded = true;
            }
            st.yt_cat_cache.clear();
            st.save_accounts();
            let rev = st.save_vocab_and_profile();
            serde_json::json!({
                "ok": true,
                "config": st.public_config(),
                "vocab": st.vocab,
                "vocab_rev": rev,
                "active_account": st.active_public_account(),
            })
        };
        respond_json(req, 200, &payload);
        return;
    }

    // GET /api/profiles/catalog (Curated Anime + Japanese Live-Action PFPs & Backdrops, plus live AniList & TVMaze search via ?q=...)
    if method == Method::Get && path_only == "/api/profiles/catalog" {
        let q: String = query
            .split('&')
            .find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == "q" {
                    Some(
                        percent_encoding::percent_decode_str(&v.replace('+', " "))
                            .decode_utf8_lossy()
                            .trim()
                            .to_string(),
                    )
                } else {
                    None
                }
            })
            .unwrap_or_default();
        if q.chars().count() >= 2 {
            let mut series: Vec<serde_json::Value> = Vec::new();
            let mut backgrounds: Vec<serde_json::Value> = Vec::new();

            // 1. Live AniList Anime search (characters + banners)
            let gql = serde_json::json!({
                "query": "query ($s: String) { Page(page: 1, perPage: 6) { media(search: $s, type: ANIME, sort: POPULARITY_DESC) { id title { romaji english native } bannerImage coverImage { color } characters(sort: [ROLE, FAVOURITES_DESC], perPage: 10) { nodes { id name { full native } image { large } } } } } }",
                "variables": { "s": q }
            });
            if let Ok(val) = crate::kitsunekko::https_post_json("https://graphql.anilist.co", &gql.to_string()) {
                if let Some(arr) = val["data"]["Page"]["media"].as_array() {
                    for m in arr {
                        let aid = m["id"].as_i64().unwrap_or(0);
                        let title = m["title"]["english"]
                            .as_str()
                            .or_else(|| m["title"]["romaji"].as_str())
                            .unwrap_or("")
                            .to_string();
                        let native = m["title"]["native"].as_str().unwrap_or("").to_string();
                        let banner = m["bannerImage"].as_str().unwrap_or("").to_string();
                        let accent = m["coverImage"]["color"].as_str().unwrap_or("#F59E0B").to_string();
                        let mut avatars = Vec::new();
                        if let Some(nodes) = m["characters"]["nodes"].as_array() {
                            for ch in nodes {
                                let img = ch["image"]["large"].as_str().unwrap_or("");
                                if img.is_empty() || img.contains("default.jpg") {
                                    continue;
                                }
                                avatars.push(serde_json::json!({
                                    "id": format!("al-{}", ch["id"].as_i64().unwrap_or(0)),
                                    "name": ch["name"]["full"].as_str().unwrap_or(""),
                                    "native": ch["name"]["native"].as_str().unwrap_or(""),
                                    "url": img,
                                }));
                            }
                        }
                        if !avatars.is_empty() {
                            series.push(serde_json::json!({
                                "id": format!("anime-{}", aid),
                                "category": "anime",
                                "anilist_id": aid,
                                "title": title,
                                "native": native,
                                "accent": accent,
                                "banner": banner,
                                "avatars": avatars,
                            }));
                        }
                        if !banner.is_empty() {
                            backgrounds.push(serde_json::json!({
                                "id": format!("bg-al-{}", aid),
                                "category": "anime",
                                "title": title,
                                "native": native,
                                "url": banner,
                                "accent": accent,
                            }));
                        }
                    }
                }
            }

            // 2. Live TVMaze Live-Action Drama search
            let encoded_q = percent_encoding::utf8_percent_encode(&q, percent_encoding::NON_ALPHANUMERIC).to_string();
            if let Ok(val) = crate::kitsunekko::https_get_json(&format!("https://api.tvmaze.com/search/shows?q={}", encoded_q)) {
                if let Some(items) = val.as_array() {
                    let mut la_found = 0usize;
                    for it in items {
                        if la_found >= 3 { break; }
                        let sh = &it["show"];
                        if sh["type"].as_str() == Some("Animation") { continue; }
                        let sid = sh["id"].as_i64().unwrap_or(0);
                        if sid == 0 { continue; }
                        let title = sh["name"].as_str().unwrap_or("").to_string();
                        let lang = sh["language"].as_str().unwrap_or("");
                        let country = sh["network"]["country"]["code"]
                            .as_str()
                            .or_else(|| sh["webChannel"]["country"]["code"].as_str())
                            .unwrap_or("");
                        if !lang.eq_ignore_ascii_case("japanese") && country != "JP" { continue; }
                        let mut avatars = Vec::new();
                        if let Ok(cval) = crate::kitsunekko::https_get_json(&format!("https://api.tvmaze.com/shows/{}/cast", sid)) {
                            if let Some(carr) = cval.as_array() {
                                for c in carr.iter().take(10) {
                                    let img = c["character"]["image"]["medium"]
                                        .as_str()
                                        .or_else(|| c["person"]["image"]["medium"].as_str())
                                        .unwrap_or("");
                                    if img.is_empty() { continue; }
                                    avatars.push(serde_json::json!({
                                        "id": format!("tv-{}-{}", sid, c["character"]["id"].as_i64().unwrap_or(0)),
                                        "name": c["character"]["name"].as_str().or_else(|| c["person"]["name"].as_str()).unwrap_or(""),
                                        "native": c["person"]["name"].as_str().unwrap_or(""),
                                        "url": img,
                                    }));
                                }
                            }
                        }
                        let mut bg_url = String::new();
                        if let Ok(ival) = crate::kitsunekko::https_get_json(&format!("https://api.tvmaze.com/shows/{}/images", sid)) {
                            if let Some(iarr) = ival.as_array() {
                                for im in iarr {
                                    if im["type"].as_str() == Some("background") || im["type"].as_str() == Some("banner") {
                                        if let Some(u) = im["resolutions"]["original"]["url"].as_str() {
                                            bg_url = u.to_string();
                                            if im["type"].as_str() == Some("background") { break; }
                                        }
                                    }
                                }
                            }
                        }
                        if !avatars.is_empty() {
                            series.push(serde_json::json!({
                                "id": format!("la-{}", sid),
                                "category": "live_action",
                                "title": title,
                                "native": "",
                                "accent": "#E11D48",
                                "banner": bg_url,
                                "avatars": avatars,
                            }));
                            la_found += 1;
                        }
                        if !bg_url.is_empty() {
                            backgrounds.push(serde_json::json!({
                                "id": format!("bg-la-{}", sid),
                                "category": "live_action",
                                "title": title,
                                "native": "",
                                "url": bg_url,
                                "accent": "#E11D48",
                            }));
                        }
                    }
                }
            }
            respond_json(req, 200, &serde_json::json!({ "query": q, "series": series, "backgrounds": backgrounds }));
            return;
        }

        let catalog_path = {
            let st = state_arc.lock().unwrap();
            st.app_root.join("data").join("profile_catalog.json")
        };
        let val: serde_json::Value = fs::read_to_string(&catalog_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| serde_json::json!({ "version": 2, "series": [], "backgrounds": [] }));
        respond_json(req, 200, &val);
        return;
    }

    // PUT /api/accounts/<id> (Update profile display_name, avatar_url, background_url, avatar_color, or PIN)
    if method == Method::Put && path_only.starts_with("/api/accounts/") {
        let edit_id = path_only["/api/accounts/".len()..].trim().to_string();
        if edit_id.is_empty() || edit_id.contains('/') || edit_id.contains("..") {
            return respond_err(req, 400, "Invalid account id");
        }
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let res: Result<serde_json::Value, (u16, String)> = {
            let mut st = state_arc.lock().unwrap();
            let Some(acc) = st.accounts.accounts.iter_mut().find(|a| a.id == edit_id) else {
                return respond_err(req, 404, "Account not found");
            };
            // If profile is PIN-protected and caller is editing a DIFFERENT account (or modifying PIN), verify current_pin
            let current_pin = v["current_pin"].as_str().unwrap_or("").trim();
            let caller_is_owner = req_acct.as_deref() == Some(edit_id.as_str());
            let changing_pin = v.get("pin").is_some() || v["clear_pin"].as_bool() == Some(true);
            if !acc.pin_hash.is_empty() && (!caller_is_owner || changing_pin) {
                if hash_pin(&acc.id, current_pin) != acc.pin_hash {
                    return respond_err(req, 401, "Incorrect PIN");
                }
            }
            if let Some(dn) = v["display_name"].as_str() {
                let dn = dn.trim();
                if !dn.is_empty() {
                    acc.display_name = dn.chars().take(32).collect();
                }
            }
            if let Some(col) = v["avatar_color"].as_str() {
                if col.starts_with('#') && col.len() <= 9 {
                    acc.avatar_color = col.to_string();
                }
            }
            if let Some(av) = v["avatar_url"].as_str() {
                let av = av.trim();
                if av.is_empty() || av.starts_with("https://") || av.starts_with("http://") || av.starts_with('/') {
                    acc.avatar_url = av.to_string();
                }
            }
            if let Some(bg) = v["background_url"].as_str() {
                let bg = bg.trim();
                if bg.is_empty() || bg.starts_with("https://") || bg.starts_with("http://") || bg.starts_with('/') {
                    acc.background_url = bg.to_string();
                }
            }
            if v["clear_pin"].as_bool() == Some(true) {
                acc.pin_hash.clear();
            } else if let Some(new_pin) = v["pin"].as_str() {
                let np = new_pin.trim();
                if !np.is_empty() {
                    acc.pin_hash = hash_pin(&acc.id, np);
                }
            }
            st.save_accounts();
            Ok(serde_json::json!({
                "ok": true,
                "active_account": st.active_public_account(),
                "accounts": st.public_accounts(),
            }))
        };
        match res {
            Ok(payload) => respond_json(req, 200, &payload),
            Err((code, msg)) => respond_err(req, code, &msg),
        }
        return;
    }

    // DELETE /api/accounts/<id> (Remove a non-default account cleanly)
    if method == Method::Delete && path_only.starts_with("/api/accounts/") {
        let del_id = path_only["/api/accounts/".len()..].trim().to_string();
        if del_id.is_empty() || del_id == "default" || del_id.contains('/') || del_id.contains("..") {
            return respond_err(req, 400, "Cannot delete the primary account");
        }
        let payload = {
            let mut st = state_arc.lock().unwrap();
            let before = st.accounts.accounts.len();
            st.accounts.accounts.retain(|a| a.id != del_id);
            if st.accounts.accounts.len() == before {
                return respond_err(req, 404, "Account not found");
            }
            st.loaded_users.remove(&del_id);
            if st.accounts.active_account_id == del_id {
                st.accounts.active_account_id = "default".to_string();
            }
            if st.current_loaded_id == del_id {
                let _ = st.ensure_loaded_account("default");
            }
            let dir = st.app_root.join("profile").join("users").join(&del_id);
            let _ = fs::remove_dir_all(&dir);
            st.save_accounts();
            serde_json::json!({
                "ok": true,
                "active_account": st.active_public_account(),
                "accounts": st.public_accounts(),
            })
        };
        respond_json(req, 200, &payload);
        return;
    }

    // ================= MINGO CARD VAULT & SENTENCE MINING (PRE-ANKI PHASE 1) =================
    if path_only == "/api/cards" || path_only.starts_with("/api/cards/") {
        let (app_root, cur_acct) = {
            let st = state_arc.lock().unwrap();
            let target = req_acct
                .as_deref()
                .filter(|id| st.accounts.accounts.iter().any(|a| a.id == *id))
                .unwrap_or("default")
                .to_string();
            (st.app_root.clone(), target)
        };
        let cards_dir = app_root.join("data").join("cards").join(&cur_acct);
        let cards_file = cards_dir.join("cards.json");
        let media_dir = cards_dir.join("media");

        let load_cards = || -> Vec<MingoCard> {
            fs::read_to_string(&cards_file)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        };
        let save_cards = |cards: &[MingoCard]| {
            let _ = fs::create_dir_all(&cards_dir);
            if let Ok(json) = serde_json::to_string_pretty(cards) {
                let tmp = cards_file.with_extension("json.tmp");
                if fs::write(&tmp, &json).is_ok() {
                    let _ = fs::rename(&tmp, &cards_file);
                } else {
                    let _ = fs::write(&cards_file, &json);
                }
            }
        };

        // GET /api/cards
        if method == Method::Get && path_only == "/api/cards" {
            let cards = load_cards();
            ensure_missing_card_art_async(&state_arc, &cur_acct, &cards);
            respond_json(req, 200, &serde_json::json!({ "cards": cards, "total": cards.len() }));
            return;
        }

        // GET /api/cards/<id>/media-b64 (Base64-encoded screenshot & audio clip for 1-click AnkiConnect storeMediaFile!)
        if method == Method::Get && path_only.starts_with("/api/cards/") && path_only.ends_with("/media-b64") {
            use base64::Engine;
            let raw_id = path_only
                .trim_start_matches("/api/cards/")
                .trim_end_matches("/media-b64");
            let Some(cid) = safe_segment(raw_id) else {
                return respond_err(req, 400, "Invalid card id");
            };
            let img_path = media_dir.join(format!("{}.jpg", cid));
            let aud_path = media_dir.join(format!("{}.mp3", cid));
            let image_b64 = fs::read(&img_path)
                .ok()
                .filter(|b| !b.is_empty())
                .map(|b| base64::engine::general_purpose::STANDARD.encode(b))
                .unwrap_or_default();
            let audio_b64 = fs::read(&aud_path)
                .ok()
                .filter(|b| !b.is_empty())
                .map(|b| base64::engine::general_purpose::STANDARD.encode(b))
                .unwrap_or_default();
            respond_json(req, 200, &serde_json::json!({
                "image_b64": image_b64,
                "image_filename": if image_b64.is_empty() { String::new() } else { format!("sango_{}.jpg", cid) },
                "audio_b64": audio_b64,
                "audio_filename": if audio_b64.is_empty() { String::new() } else { format!("sango_{}.mp3", cid) },
            }));
            return;
        }

        // POST /api/cards/clone (1-click steal/clone a friend's mined card + screenshot + sentence audio into your deck!)
        if method == Method::Post && path_only == "/api/cards/clone" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let from_raw = v["from_account"].as_str().unwrap_or("").trim();
            let src_card_id = v["card_id"].as_str().unwrap_or("").trim();
            let Some(from_acct) = safe_segment(from_raw) else {
                return respond_err(req, 400, "Invalid source account");
            };
            if src_card_id.is_empty() {
                return respond_err(req, 400, "Missing card_id");
            }
            let src_dir = app_root.join("data").join("cards").join(&from_acct);
            let src_cards: Vec<MingoCard> = fs::read_to_string(src_dir.join("cards.json"))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            let Some(orig) = src_cards.into_iter().find(|c| c.id == src_card_id) else {
                return respond_err(req, 404, "Source card not found");
            };
            let new_id = format!(
                "card-{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0)
            );
            let _ = fs::create_dir_all(&media_dir);
            let mut new_img = orig.image_url.clone();
            let src_img = src_dir.join("media").join(format!("{}.jpg", src_card_id));
            if src_img.is_file() {
                let dst_img = media_dir.join(format!("{}.jpg", new_id));
                if fs::copy(&src_img, &dst_img).is_ok() {
                    new_img = format!("/card-media/{}/{}.jpg", cur_acct, new_id);
                }
            }
            let mut new_art = String::new();
            let src_art = src_dir.join("media").join(format!("{}_art.jpg", src_card_id));
            if src_art.is_file() {
                let dst_art = media_dir.join(format!("{}_art.jpg", new_id));
                if fs::copy(&src_art, &dst_art).is_ok() {
                    new_art = format!("/card-media/{}/{}_art.jpg", cur_acct, new_id);
                }
            }
            let mut new_aud = String::new();
            let src_aud = src_dir.join("media").join(format!("{}.mp3", src_card_id));
            if src_aud.is_file() {
                let dst_aud = media_dir.join(format!("{}.mp3", new_id));
                if fs::copy(&src_aud, &dst_aud).is_ok() {
                    new_aud = format!("/card-media/{}/{}.mp3", cur_acct, new_id);
                }
            }
            let cloned = MingoCard {
                id: new_id,
                created_at: timeutil::now_utc_rfc3339(),
                source_kind: orig.source_kind,
                source_id: orig.source_id.clone(),
                source_title: orig.source_title,
                episode_id: orig.episode_id,
                start_secs: orig.start_secs,
                end_secs: orig.end_secs,
                sentence: orig.sentence,
                target_word: orig.target_word,
                target_reading: orig.target_reading,
                target_pitch: orig.target_pitch,
                definitions: orig.definitions,
                image_url: new_img,
                card_art_url: new_art,
                audio_url: new_aud,
                notes: orig.notes,
                anki_synced: false,
                anki_note_id: None,
                anki_interval_days: 0,
                anki_reps: 0,
                anki_lapses: 0,
                anki_mature: false,
                card_mode: if orig.card_mode.is_empty() { "reading".to_string() } else { orig.card_mode },
                card_scope: if orig.card_scope.is_empty() { "sentence".to_string() } else { orig.card_scope },
            };
            let mut cards = load_cards();
            cards.insert(0, cloned.clone());
            save_cards(&cards);
            if cloned.card_art_url.is_empty() && !cloned.image_url.is_empty() {
                spawn_card_art_extension(
                    Arc::clone(&state_arc),
                    cur_acct.clone(),
                    cloned.id.clone(),
                    cloned.image_url.clone(),
                    cloned.source_title.clone(),
                );
            }
            let (counts, vocab_snap, vocab_rev) = {
                let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                let canon_target = {
                    let tw = cloned.target_word.trim();
                    if tw.is_empty() {
                        String::new()
                    } else {
                        let jm_g = jm_arc.lock().unwrap();
                        crate::vocab::canonicalize_word_safe(jm_g.as_ref(), tw)
                    }
                };
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&cur_acct);
                let mut dirty = false;
                let mut vocab_dirty = false;
                if !cloned.source_id.is_empty() {
                    *st.data.anki_card_counts.entry(cloned.source_id.clone()).or_insert(0) += 1;
                    dirty = true;
                }
                if st.data.config.anki.auto_sync_vocab && !canon_target.is_empty()
                    && crate::vocab::has_jp_char(&canon_target)
                    && !st.vocab.known.contains(&canon_target)
                    && !st.vocab.ignored.contains(&canon_target)
                {
                    st.vocab.set_status(&canon_target, "learning");
                    if let Some(ref mut sess) = st.active_session {
                        if !sess.learning_words.contains(&canon_target) {
                            sess.learning_words.push(canon_target.clone());
                        }
                    }
                    vocab_dirty = true;
                    dirty = true;
                }
                let rev = if vocab_dirty {
                    st.save_vocab_and_profile()
                } else {
                    if dirty { st.save(); }
                    st.vocab_rev(&cur_acct)
                };
                (st.data.anki_card_counts.clone(), st.vocab.clone(), rev)
            };
            trigger_cloud_sync_async(&state_arc, &cur_acct);
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "card": cloned,
                "total": cards.len(),
                "anki_card_counts": counts,
                "vocab": vocab_snap,
                "vocab_rev": vocab_rev,
            }));
            return;
        }

        // PUT /api/cards/<id> (Freely edit any card field, definitions, notes, or replace/clear media!)
        if method == Method::Put && path_only.starts_with("/api/cards/") {
            let edit_id = path_only["/api/cards/".len()..].trim().to_string();
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let mut cards = load_cards();
            let Some(card) = cards.iter_mut().find(|c| c.id == edit_id) else {
                return respond_err(req, 404, "Card not found");
            };
            if let Some(s) = v.get("target_word").and_then(|x| x.as_str()) {
                card.target_word = s.trim().to_string();
            }
            if let Some(s) = v.get("target_reading").and_then(|x| x.as_str()) {
                card.target_reading = s.trim().to_string();
            }
            if let Some(arr) = v.get("target_pitch").and_then(|x| x.as_array()) {
                card.target_pitch = arr
                    .iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .collect();
            } else if let Some(s) = v.get("target_pitch").and_then(|x| x.as_str()) {
                card.target_pitch = s
                    .split(',')
                    .map(|p| p.trim().to_string())
                    .filter(|p| !p.is_empty())
                    .collect();
            }
            if let Some(s) = v.get("sentence").and_then(|x| x.as_str()) {
                card.sentence = s.trim().to_string();
            }
            if let Some(s) = v.get("source_title").and_then(|x| x.as_str()) {
                card.source_title = s.trim().to_string();
            }
            if let Some(s) = v.get("notes").and_then(|x| x.as_str()) {
                card.notes = s.to_string();
            }
            if let Some(s) = v.get("card_mode").and_then(|x| x.as_str()) {
                if s == "audio" || s == "reading" {
                    card.card_mode = s.to_string();
                }
            }
            if let Some(s) = v.get("card_scope").and_then(|x| x.as_str()) {
                if s == "sentence" || s == "vocab" {
                    card.card_scope = s.to_string();
                }
            }
            if let Some(defs_arr) = v.get("definitions").and_then(|x| x.as_array()) {
                let mut next_defs = Vec::new();
                for d in defs_arr {
                    let word = d["word"].as_str().unwrap_or("").trim().to_string();
                    let reading = d["reading"].as_str().unwrap_or("").trim().to_string();
                    let pos = d["pos"].as_str().unwrap_or("").trim().to_string();
                    let meaning = d["meaning"].as_str().unwrap_or("").trim().to_string();
                    let pitch: Vec<String> = if let Some(pa) = d["pitch"].as_array() {
                        pa.iter()
                            .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                            .filter(|s| !s.is_empty())
                            .collect()
                    } else if let Some(ps) = d["pitch"].as_str() {
                        ps.split(',')
                            .map(|p| p.trim().to_string())
                            .filter(|p| !p.is_empty())
                            .collect()
                    } else {
                        Vec::new()
                    };
                    let is_monolingual = d["is_monolingual"].as_bool().unwrap_or(false);
                    let mono_comp_pct = d["mono_comp_pct"].as_u64().unwrap_or(0).min(100) as u8;
                    let english_fallback = d["english_fallback"].as_str().unwrap_or("").trim().to_string();
                    if !word.is_empty() || !meaning.is_empty() {
                        next_defs.push(CardWordDef { word, reading, pitch, pos, meaning, is_monolingual, mono_comp_pct, english_fallback });
                    }
                }
                card.definitions = next_defs;
            }
            if v.get("clear_image").and_then(|x| x.as_bool()).unwrap_or(false) {
                let _ = fs::remove_file(media_dir.join(format!("{}.jpg", edit_id)));
                card.image_url.clear();
            } else if let Some(data_url) = v.get("screenshot_data_url").and_then(|x| x.as_str()) {
                use base64::Engine;
                if let Some(comma) = data_url.find(',') {
                    if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(&data_url[comma + 1..]) {
                        if bytes.len() > 256 {
                            let _ = fs::create_dir_all(&media_dir);
                            let img_path = media_dir.join(format!("{}.jpg", edit_id));
                            if fs::write(&img_path, &bytes).is_ok() {
                                let ts = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .map(|d| d.as_millis())
                                    .unwrap_or(0);
                                card.image_url = format!("/card-media/{}/{}.jpg?v={}", cur_acct, edit_id, ts);
                            }
                        }
                    }
                }
            }
            if v.get("clear_audio").and_then(|x| x.as_bool()).unwrap_or(false) {
                let _ = fs::remove_file(media_dir.join(format!("{}.mp3", edit_id)));
                card.audio_url.clear();
            }
            if let Some(synced) = v.get("anki_synced").and_then(|x| x.as_bool()) {
                card.anki_synced = synced;
            }
            if let Some(nid_val) = v.get("anki_note_id") {
                if nid_val.is_null() {
                    card.anki_note_id = None;
                } else if let Some(nid) = nid_val.as_i64() {
                    card.anki_note_id = Some(nid);
                }
            }
            let updated = card.clone();
            save_cards(&cards);
            // Auto-mark card target word as learning if currently unknown
            let (vocab_opt, vocab_rev_opt) = {
                let tw = updated.target_word.trim().to_string();
                if tw.is_empty() {
                    (None, None)
                } else {
                    let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                    let canon = {
                        let jm_g = jm_arc.lock().unwrap();
                        crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &tw)
                    };
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&cur_acct);
                    if st.data.config.anki.auto_sync_vocab
                        && !canon.is_empty()
                        && crate::vocab::has_jp_char(&canon)
                        && !st.vocab.known.contains(&canon)
                        && !st.vocab.ignored.contains(&canon)
                        && !st.vocab.learning.contains(&canon)
                    {
                        st.vocab.set_status(&canon, "learning");
                        let rev = st.save_vocab_and_profile();
                        (Some(st.vocab.clone()), Some(rev))
                    } else {
                        (None, None)
                    }
                }
            };
            if vocab_opt.is_some() {
                trigger_cloud_sync_async(&state_arc, &cur_acct);
            }
            respond_json(req, 200, &serde_json::json!({ "ok": true, "card": updated, "vocab": vocab_opt, "vocab_rev": vocab_rev_opt }));
            return;
        }

        // DELETE /api/cards/<id>
        if method == Method::Delete && path_only.starts_with("/api/cards/") {
            let del_id = path_only["/api/cards/".len()..].trim().to_string();
            let mut cards = load_cards();
            let mut removed_src: Option<String> = None;
            cards.retain(|c| {
                if c.id == del_id {
                    removed_src = Some(c.source_id.clone());
                    false
                } else {
                    true
                }
            });
            if let Some(src_id) = removed_src {
                save_cards(&cards);
                let _ = fs::remove_file(media_dir.join(format!("{}.jpg", del_id)));
                let _ = fs::remove_file(media_dir.join(format!("{}.mp3", del_id)));
                let counts = {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&cur_acct);
                    if !src_id.is_empty() {
                        if let Some(v) = st.data.anki_card_counts.get_mut(&src_id) {
                            *v = v.saturating_sub(1);
                        }
                        st.save();
                    }
                    st.data.anki_card_counts.clone()
                };
                respond_json(req, 200, &serde_json::json!({ "ok": true, "cards": cards, "anki_card_counts": counts }));
            } else {
                respond_err(req, 404, "Card not found");
            }
            return;
        }

        // GET /api/cards/progress?job_id=... (Live step-by-step card creation progress!)
        if method == Method::Get && path_only == "/api/cards/progress" {
            let jid = query
                .split('&')
                .find_map(|kv| kv.split_once('=').filter(|(k, _)| *k == "job_id").map(|(_, v)| v.to_string()))
                .unwrap_or_default();
            let (step, label) = {
                let st = state_arc.lock().unwrap();
                st.card_job_progress
                    .get(&jid)
                    .cloned()
                    .unwrap_or((0, String::new()))
            };
            respond_json(req, 200, &serde_json::json!({ "step": step, "label": label }));
            return;
        }

        // POST /api/cards (1-click sentence/dict card creation: screenshot + sentence audio + unknown word definitions!)
        if method == Method::Post && path_only == "/api/cards" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let job_id = v["job_id"].as_str().unwrap_or("").trim().to_string();
            let set_job_step = |step: u8, label: &str| {
                if !job_id.is_empty() {
                    let mut st = state_arc.lock().unwrap();
                    st.card_job_progress.insert(job_id.clone(), (step, label.to_string()));
                }
            };
            set_job_step(1, "Looking up dictionary, pitch accent & 国語 readiness…");
            let source_kind = v["source_kind"].as_str().unwrap_or("anime").to_string();
            let source_id = v["source_id"].as_str().unwrap_or("").trim().to_string();
            let source_title = v["source_title"].as_str().unwrap_or("").trim().to_string();
            let episode_id = v["episode_id"].as_str().unwrap_or("").trim().to_string();
            let start_secs = v["start_secs"].as_f64().unwrap_or(0.0).max(0.0);
            let end_secs = v["end_secs"].as_f64().unwrap_or(start_secs + 3.0).max(start_secs + 0.4);
            let sentence = v["sentence"].as_str().unwrap_or("").trim().to_string();
            let target_word_in = v["target_word"].as_str().unwrap_or("").trim().to_string();
            let explicit_target = v["explicit_target"].as_bool().unwrap_or(false);
            let ctx_meaning_in = v["contextual_meaning"].as_str().unwrap_or("").trim().to_string();
            let ctx_reading_in = v["contextual_reading"].as_str().unwrap_or("").trim().to_string();
            let ctx_pos_in = v["contextual_pos"].as_str().unwrap_or("").trim().to_string();
            let ctx_mono_in = v["contextual_mono"].as_str().unwrap_or("").trim().to_string();
            let screenshot_data_url = v["screenshot_data_url"].as_str().unwrap_or("").trim().to_string();
            let mut raw_words: Vec<String> = Vec::new();
            if !target_word_in.is_empty() {
                raw_words.push(target_word_in.clone());
            }
            if let Some(arr) = v["unknown_words"].as_array() {
                for x in arr {
                    if let Some(w) = x.as_str() {
                        let wt = w.trim().to_string();
                        if !wt.is_empty() && !raw_words.contains(&wt) {
                            raw_words.push(wt);
                        }
                    }
                }
            }
            if sentence.is_empty() && raw_words.is_empty() && source_kind != "manual" {
                return respond_err(req, 400, "Card needs a sentence or word");
            }

            // 1. Enrich unknown words + target word using JMdict + JMnedict + Kanjium Pitch + Per-Card Monolingual Readiness!
            let (definitions, media_input_opt, yt_vid_opt) = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&cur_acct);
                let jm_arc = Arc::clone(&st.jmdict);
                let nm_arc = Arc::clone(&st.jmnedict);
                let fr_arc = Arc::clone(&st.freq);
                let pt_arc = Arc::clone(&st.pitch);
                let mp_arc = Arc::clone(&st.morph);
                let mn_arc = Arc::clone(&st.monolingual);
                let vocab_snap = st.vocab.clone();
                let mono_mode = st.data.config.anki.mono_mode.clone();
                let dict_ctx_snap = st.dict_context_cache.clone();
                let media_in: Option<String> = if source_kind == "anime" && !source_id.is_empty() && !episode_id.is_empty() {
                    let fname_opt = st.library
                        .iter()
                        .find(|a| a.id == source_id)
                        .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                        .and_then(|e| e.filename.clone());
                    fname_opt.map(|fname| {
                        let lp = st.media_root.join(&source_id).join(&fname);
                        if lp.is_file() {
                            lp.to_string_lossy().to_string()
                        } else {
                            let r2_u = if !st.host_cloud_sync_url.trim().is_empty() {
                                st.host_cloud_sync_url.trim().to_string()
                            } else {
                                st.data.config.cloud_sync_url.trim().to_string()
                            };
                            if !r2_u.is_empty() {
                                let r2_sid = st.resolve_r2_series_id(&source_id, &fname);
                                cloud_sync::remote_stream_url(&r2_u, &st.cloud_sync_secret, &r2_sid, &fname)
                            } else {
                                String::new()
                            }
                        }
                    }).filter(|s| !s.is_empty())
                } else {
                    None
                };
                let yt_v = if source_kind == "youtube" && !source_id.is_empty() {
                    Some(source_id.clone())
                } else {
                    None
                };
                drop(st);

                let jm_g = jm_arc.lock().unwrap();
                let nm_g = nm_arc.lock().unwrap();
                let fr_g = fr_arc.lock().unwrap();
                let pt_g = pt_arc.lock().unwrap();
                let mp_g = mp_arc.lock().unwrap();
                let mn_g = mn_arc.lock().unwrap();

                // T2 edge case guard: when a sentence has 1 already-learning word and 1 strictly-unknown word
                // (and the user did not explicitly pick a specific word via dict popup), promote the strictly-unknown
                // word to the front so the card targets it and marks it as learning!
                if !explicit_target && raw_words.len() > 1 {
                    let is_strictly_unknown = |w: &str| -> bool {
                        let c = jm_g.as_ref().map(|jm| {
                            let cw = jm.canonicalize_lemma(w, "");
                            if cw.is_empty() { w.to_string() } else { cw }
                        }).unwrap_or_else(|| w.to_string());
                        !vocab_snap.known.contains(w)
                            && !vocab_snap.known.contains(&c)
                            && !vocab_snap.ignored.contains(w)
                            && !vocab_snap.ignored.contains(&c)
                            && !vocab_snap.learning.contains(w)
                            && !vocab_snap.learning.contains(&c)
                    };
                    if !is_strictly_unknown(&raw_words[0]) {
                        if let Some(pos) = raw_words.iter().position(|w| is_strictly_unknown(w)) {
                            let chosen = raw_words.remove(pos);
                            raw_words.insert(0, chosen);
                        }
                    }
                }

                let mut defs: Vec<CardWordDef> = Vec::new();
                for (w_idx, w) in raw_words.iter().take(12).enumerate() {
                    let (before_s, after_s) = if let Some(bi) = sentence.find(w.as_str()) {
                        (&sentence[..bi], &sentence[bi + w.len()..])
                    } else {
                        ("", "")
                    };
                    let mut entry_opt = None;
                    if let Some(ref jm) = *jm_g {
                        let lctx = dict::LookupContext {
                            surface: w,
                            lemma: w,
                            pos: "",
                            sub_pos: "",
                            reading: "",
                            before: before_s,
                            after: after_s,
                            sentence: &sentence,
                            ctx: &sentence,
                            title: &source_title,
                        };
                        let hits = jm.lookup_contextual(&lctx, fr_g.as_ref(), nm_g.as_ref()).entries;
                        entry_opt = hits.into_iter().next();
                    }
                    let cached_ai = if !sentence.is_empty() {
                        dict_ctx_snap
                            .get(&dict_context_cache_key(w, w, &sentence, &source_title))
                            .or_else(|| dict_ctx_snap.get(&dict_context_cache_key(w, w, &sentence, "")))
                            .cloned()
                    } else {
                        None
                    };
                    let is_primary_override = w_idx == 0 && !ctx_meaning_in.is_empty();
                    let (mut reading, pitch, mut pos, mut eng_meaning, lookup_word) = if let Some(e) = entry_opt {
                        let pitch = if !e.pitch.is_empty() {
                            e.pitch.clone()
                        } else if let Some(ref pt) = *pt_g {
                            pt.lookup(&e.word, &e.reading)
                        } else {
                            Vec::new()
                        };
                        let pos = e.senses.first().and_then(|s| s.pos.first()).cloned().unwrap_or_default();
                        let meaning = e.senses.iter().take(3)
                            .map(|s| s.defs.iter().take(3).cloned().collect::<Vec<_>>().join("; "))
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<_>>()
                            .join(" / ");
                        (e.reading, pitch, pos, meaning, e.word)
                    } else {
                        (String::new(), Vec::new(), String::new(), String::new(), w.clone())
                    };
                    if is_primary_override {
                        eng_meaning = ctx_meaning_in.clone();
                        if !ctx_reading_in.is_empty() {
                            reading = ctx_reading_in.clone();
                        }
                        if !ctx_pos_in.is_empty() {
                            pos = ctx_pos_in.clone();
                        }
                    } else if let Some(ref ai) = cached_ai {
                        if !ai.contextual_meaning.is_empty() {
                            eng_meaning = ai.contextual_meaning.clone();
                        }
                        if reading.is_empty() && !ai.reading.is_empty() {
                            reading = ai.reading.clone();
                        }
                        if pos.is_empty() && !ai.pos.is_empty() {
                            pos = ai.pos.clone();
                        }
                    }

                    // Evaluate per-card monolingual readiness!
                    let mut mono_meaning = String::new();
                    let mut mono_pct: u8 = 0;
                    let mut mono_ready = false;
                    if let Some(ref mn) = *mn_g {
                        if let Some(mut mdefs) = mn.lookup(&lookup_word, &reading).or_else(|| mn.lookup(w, &reading)) {
                            dict::LocalMonoDict::rank_senses_contextual(&lookup_word, &mut mdefs, before_s, after_s, &source_title);
                            if let Some(first_def) = mdefs.first() {
                                mono_meaning = mdefs.iter().take(2).cloned().collect::<Vec<_>>().join(" ／ ");
                                if let Some(ref mp) = *mp_g {
                                    let toks: Vec<String> = mp
                                        .tokenize_line_full(first_def, jm_g.as_ref(), None, None)
                                        .into_iter()
                                        .filter(|tk| tk.content && !tk.ignore && !tk.annotation && tk.lemma != lookup_word && tk.lemma != *w && !tk.lemma.is_empty())
                                        .map(|tk| tk.lemma)
                                        .collect();
                                    let mut unks = HashSet::new();
                                    let mut known_c = 0usize;
                                    for l in &toks {
                                        if vocab_snap.known.contains(l)
                                            || vocab_snap.ignored.contains(l)
                                            || jm_g
                                                .as_ref()
                                                .and_then(|jm| jm.find_known_kanji_alias(l, &vocab_snap.known))
                                                .is_some()
                                        {
                                            known_c += 1;
                                        } else {
                                            unks.insert(l.as_str());
                                        }
                                    }
                                    mono_pct = if toks.is_empty() { 0 } else { ((known_c * 100) / toks.len()).min(100) as u8 };
                                    mono_ready = !toks.is_empty() && (unks.is_empty() || (toks.len() >= 5 && unks.len() <= 1 && mono_pct >= 80));
                                }
                            }
                        }
                    }
                    if is_primary_override && !ctx_mono_in.is_empty() {
                        mono_meaning = ctx_mono_in.clone();
                    } else if let Some(ref ai) = cached_ai {
                        if !ai.mono_gloss.is_empty() && !mono_meaning.is_empty() {
                            mono_meaning = ai.mono_gloss.clone();
                        }
                    }

                    let use_mono = !mono_meaning.is_empty()
                        && (mono_mode == "always" || (mono_mode != "manual" && mono_ready));
                    defs.push(CardWordDef {
                        word: w.clone(),
                        reading,
                        pitch,
                        pos: if use_mono {
                            if pos.is_empty() { "国語".to_string() } else { format!("国語 · {}", pos) }
                        } else {
                            pos
                        },
                        meaning: if use_mono { mono_meaning } else { eng_meaning.clone() },
                        is_monolingual: use_mono,
                        mono_comp_pct: mono_pct,
                        english_fallback: if use_mono { eng_meaning } else { String::new() },
                    });
                }
                (defs, media_in, yt_v)
            };

            let card_id = format!("card-{}", timeutil::now_unix_millis());
            let _ = fs::create_dir_all(&media_dir);
            let img_path = media_dir.join(format!("{}.jpg", card_id));
            let aud_path = media_dir.join(format!("{}.mp3", card_id));
            let mut image_url = String::new();
            let mut audio_url = String::new();

            // 2. Save client-grabbed canvas screenshot immediately if provided
            if let Some(b64) = screenshot_data_url.split_once("base64,").map(|(_, b)| b) {
                use base64::Engine;
                if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                    if !bytes.is_empty() && bytes.len() <= 5 * 1024 * 1024 && fs::write(&img_path, &bytes).is_ok() {
                        image_url = format!("/card-media/{}/{}.jpg", cur_acct, card_id);
                    }
                }
            }

            // 3. Extract screenshot (if needed) + sentence audio clip via ffmpeg (local SSD, R2 HTTPS, or YouTube yt-dlp --download-sections!)
            let mid_secs = ((start_secs + end_secs) * 0.5).max(0.0);
            let clip_start = (start_secs - 0.16).max(0.0);
            let clip_dur = ((end_secs - start_secs) + 0.44).clamp(0.6, 22.0);
            let clip_end = clip_start + clip_dur;
            let fade_out = (clip_dur - 0.06).max(0.1);

            if let Some(ref src_in) = media_input_opt {
                if image_url.is_empty() {
                    set_job_step(2, "Capturing crisp video frame…");
                    let ok = Command::new("ffmpeg")
                        .args([
                            "-v", "error", "-ss", &format!("{:.2}", mid_secs),
                            "-i", src_in,
                            "-vframes", "1", "-vf", "scale=960:-1", "-q:v", "3", "-y",
                            &img_path.to_string_lossy(),
                        ])
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false);
                    if ok && img_path.is_file() {
                        image_url = format!("/card-media/{}/{}.jpg", cur_acct, card_id);
                    }
                } else {
                    set_job_step(2, "Frame captured ✓");
                }
                set_job_step(3, "Clipping sentence audio…");
                let aud_ok = Command::new("ffmpeg")
                    .args([
                        "-v", "error", "-ss", &format!("{:.2}", clip_start),
                        "-t", &format!("{:.2}", clip_dur),
                        "-i", src_in,
                        "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k",
                        "-af", &format!("afade=t=in:st=0:d=0.04,afade=t=out:st={:.2}:d=0.06", fade_out),
                        "-y", &aud_path.to_string_lossy(),
                    ])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if aud_ok && aud_path.is_file() {
                    audio_url = format!("/card-media/{}/{}.mp3", cur_acct, card_id);
                }
            } else if let Some(ref vid) = yt_vid_opt {
                // Download ONLY the exact 2-6s clip via yt-dlp --download-sections (avoids HTTP 403 on signed googlevideo URLs!)
                set_job_step(2, "Downloading YouTube clip for frame & audio…");
                let yt_url = format!("https://www.youtube.com/watch?v={}", vid);
                let ytdlp_bin = youtube::find_yt_dlp(&app_root)
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| "yt-dlp".to_string());
                let section = format!("*{:.2}-{:.2}", clip_start, clip_end);
                let tmp_base = media_dir.join(format!("{}_yt", card_id));
                let tmp_tmpl = format!("{}.%(ext)s", tmp_base.to_string_lossy());
                let tmp_mp4 = media_dir.join(format!("{}_yt.mp4", card_id));

                let mut got_clip = Command::new(&ytdlp_bin)
                    .args([
                        "--no-playlist",
                        "--download-sections", &section,
                        "-f", "best[height<=720][ext=mp4]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]/best",
                        "--merge-output-format", "mp4",
                        "-o", &tmp_tmpl,
                        &yt_url,
                    ])
                    .output()
                    .map(|o| o.status.success())
                    .unwrap_or(false)
                    && tmp_mp4.is_file()
                    && fs::metadata(&tmp_mp4).map(|m| m.len() > 2048).unwrap_or(false);

                if !got_clip {
                    let _ = fs::remove_file(&tmp_mp4);
                    got_clip = Command::new(&ytdlp_bin)
                        .args([
                            "--no-playlist",
                            "--download-sections", &section,
                            "--force-keyframes-at-cuts",
                            "-f", "best[height<=720]/best",
                            "--merge-output-format", "mp4",
                            "-o", &tmp_tmpl,
                            &yt_url,
                        ])
                        .output()
                        .map(|o| o.status.success())
                        .unwrap_or(false)
                        && tmp_mp4.is_file()
                        && fs::metadata(&tmp_mp4).map(|m| m.len() > 2048).unwrap_or(false);
                }

                if got_clip {
                    let tmp_str = tmp_mp4.to_string_lossy().to_string();
                    let rel_mid = (mid_secs - clip_start).clamp(0.1, (clip_dur - 0.1).max(0.1));
                    if image_url.is_empty() {
                        let ok = Command::new("ffmpeg")
                            .args([
                                "-v", "error", "-ss", &format!("{:.2}", rel_mid),
                                "-i", &tmp_str,
                                "-vframes", "1", "-vf", "scale=960:-1", "-q:v", "3", "-y",
                                &img_path.to_string_lossy(),
                            ])
                            .status()
                            .map(|s| s.success())
                            .unwrap_or(false);
                        if ok && img_path.is_file() && fs::metadata(&img_path).map(|m| m.len() > 512).unwrap_or(false) {
                            image_url = format!("/card-media/{}/{}.jpg", cur_acct, card_id);
                        } else {
                            // Retry frame 0 if seek overshot
                            let ok0 = Command::new("ffmpeg")
                                .args([
                                    "-v", "error", "-i", &tmp_str,
                                    "-vframes", "1", "-vf", "scale=960:-1", "-q:v", "3", "-y",
                                    &img_path.to_string_lossy(),
                                ])
                                .status()
                                .map(|s| s.success())
                                .unwrap_or(false);
                            if ok0 && img_path.is_file() {
                                image_url = format!("/card-media/{}/{}.jpg", cur_acct, card_id);
                            }
                        }
                    }
                    set_job_step(3, "Extracting YouTube sentence audio…");
                    let aud_ok = Command::new("ffmpeg")
                        .args([
                            "-v", "error", "-i", &tmp_str,
                            "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k",
                            "-af", &format!("afade=t=in:st=0:d=0.04,afade=t=out:st={:.2}:d=0.06", fade_out),
                            "-y", &aud_path.to_string_lossy(),
                        ])
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false);
                    if aud_ok && aud_path.is_file() && fs::metadata(&aud_path).map(|m| m.len() > 512).unwrap_or(false) {
                        audio_url = format!("/card-media/{}/{}.mp3", cur_acct, card_id);
                    }
                    let _ = fs::remove_file(&tmp_mp4);
                }
                if image_url.is_empty() {
                    image_url = format!("https://i.ytimg.com/vi/{}/hqdefault.jpg", vid);
                }
            }
            set_job_step(4, "Saving card…");

            let (def_mode, def_scope) = {
                let st = state_arc.lock().unwrap();
                (st.data.config.anki.card_mode.clone(), st.data.config.anki.card_scope.clone())
            };
            let card_mode_in = v["card_mode"].as_str().filter(|s| *s == "audio" || *s == "reading").unwrap_or(&def_mode).to_string();
            let card_scope_in = v["card_scope"].as_str().filter(|s| *s == "sentence" || *s == "vocab").unwrap_or(&def_scope).to_string();
            let primary = definitions.first();
            let card = MingoCard {
                id: card_id,
                created_at: timeutil::now_utc_rfc3339(),
                source_kind,
                source_id: source_id.clone(),
                source_title,
                episode_id,
                start_secs,
                end_secs,
                sentence,
                target_word: primary.map(|d| d.word.clone()).unwrap_or(target_word_in),
                target_reading: primary.map(|d| d.reading.clone()).unwrap_or_default(),
                target_pitch: primary.map(|d| d.pitch.clone()).unwrap_or_default(),
                definitions,
                image_url,
                card_art_url: String::new(),
                audio_url,
                notes: v["notes"].as_str().unwrap_or("").to_string(),
                anki_synced: false,
                anki_note_id: None,
                anki_interval_days: 0,
                anki_reps: 0,
                anki_lapses: 0,
                anki_mature: false,
                card_mode: card_mode_in,
                card_scope: card_scope_in,
            };

            let mut cards = load_cards();
            cards.insert(0, card.clone());
            save_cards(&cards);
            if !card.image_url.is_empty() {
                spawn_card_art_extension(
                    Arc::clone(&state_arc),
                    cur_acct.clone(),
                    card.id.clone(),
                    card.image_url.clone(),
                    card.source_title.clone(),
                );
            }
            if !job_id.is_empty() {
                state_arc.lock().unwrap().card_job_progress.remove(&job_id);
            }

            let (counts, vocab_snap, canon_target_out, vocab_rev) = {
                let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                let canon_target = {
                    let tw = card.target_word.trim();
                    if tw.is_empty() {
                        String::new()
                    } else {
                        let jm_g = jm_arc.lock().unwrap();
                        crate::vocab::canonicalize_word_safe(jm_g.as_ref(), tw)
                    }
                };
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&cur_acct);
                let mut dirty = false;
                let mut vocab_dirty = false;
                if !source_id.is_empty() {
                    *st.data.anki_card_counts.entry(source_id).or_insert(0) += 1;
                    dirty = true;
                }
                if st.data.config.anki.auto_sync_vocab
                    && !canon_target.is_empty()
                    && crate::vocab::has_jp_char(&canon_target)
                    && !st.vocab.known.contains(&canon_target)
                    && !st.vocab.ignored.contains(&canon_target)
                {
                    st.vocab.set_status(&canon_target, "learning");
                    if let Some(ref mut sess) = st.active_session {
                        if !sess.learning_words.contains(&canon_target) {
                            sess.learning_words.push(canon_target.clone());
                        }
                    }
                    vocab_dirty = true;
                    dirty = true;
                }
                let rev = if vocab_dirty {
                    st.save_vocab_and_profile()
                } else {
                    if dirty { st.save(); }
                    st.vocab_rev(&cur_acct)
                };
                (st.data.anki_card_counts.clone(), st.vocab.clone(), canon_target, rev)
            };
            trigger_cloud_sync_async(&state_arc, &cur_acct);

            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "card": card,
                "total": cards.len(),
                "anki_card_counts": counts,
                "vocab": vocab_snap,
                "vocab_rev": vocab_rev,
                "canonical_target": canon_target_out,
            }));
            return;
        }
    }

    // Live Multi-User Presence (/api/presence — "Currently Watching / Listening / Mining / Online")
    if path_only == "/api/presence" {
        let now_unix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        if method == Method::Post {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let (presences, party_incoming, party_rooms) = {
                let mut st = state_arc.lock().unwrap();
                let aid = caller_acct_id.clone();
                let act = v["activity"].as_str().unwrap_or("online").trim().to_string();
                st.presences.insert(
                    aid.clone(),
                    UserPresence {
                        account_id: aid.clone(),
                        activity: if act.is_empty() { "online".into() } else { act },
                        title: v["title"].as_str().unwrap_or("").trim().chars().take(90).collect(),
                        source_kind: v["source_kind"].as_str().unwrap_or("").trim().to_string(),
                        source_id: v["source_id"].as_str().unwrap_or("").trim().to_string(),
                        episode_id: v["episode_id"].as_str().unwrap_or("").trim().to_string(),
                        updated_unix: now_unix,
                    },
                );
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                st.party_states.retain(|_, m| now_ms.saturating_sub(m.updated_ms) < 300_000);
                // Only notify about a brand-new explicit /api/party/join targeting our room within the last 15 seconds (NEVER zombie-rejoin!)
                let incoming: Vec<WatchPartyMember> = st
                    .party_states
                    .values()
                    .filter(|m| {
                        let rh = if !m.room_host_id.is_empty() { m.room_host_id.as_str() } else { m.partner_id.as_str() };
                        m.account_id != aid
                            && rh == aid
                            && m.joined_ms > 0
                            && now_ms.saturating_sub(m.joined_ms) < 15_000
                    })
                    .cloned()
                    .collect();
                let party_rooms = build_party_rooms_map(&st, now_unix);
                (st.presences.clone(), incoming, party_rooms)
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "now_unix": now_unix,
                "presences": presences,
                "party_incoming": party_incoming,
                "party_rooms": party_rooms,
            }));
            return;
        }
        if method == Method::Get {
            let (presences, party_rooms) = {
                let mut st = state_arc.lock().unwrap();
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                st.party_states.retain(|_, m| now_ms.saturating_sub(m.updated_ms) < 300_000);
                let rooms = build_party_rooms_map(&st, now_unix);
                (st.presences.clone(), rooms)
            };
            respond_json(req, 200, &serde_json::json!({
                "now_unix": now_unix,
                "presences": presences,
                "party_rooms": party_rooms,
            }));
            return;
        }
    }

    // Phantom Multiplayer Immersion Mode (Multi-Person Watch Party Rooms: /api/party/join, /api/party/pulse, /api/party/leave)
    if path_only.starts_with("/api/party/") {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if method == Method::Post && path_only == "/api/party/leave" {
            let mut st = state_arc.lock().unwrap();
            st.party_states.retain(|_, m| now_ms.saturating_sub(m.updated_ms) < 300_000);
            let my_id = caller_acct_id.clone();
            let my_name = st
                .accounts
                .accounts
                .iter()
                .find(|a| a.id == my_id)
                .map(|a| a.display_name.clone())
                .unwrap_or_else(|| "Friend".into());
            let prev_member = st.party_states.remove(&my_id);
            st.party_ended_for.remove(&my_id);

            let prev_room_host = prev_member
                .as_ref()
                .map(|m| {
                    if !m.room_host_id.is_empty() {
                        m.room_host_id.clone()
                    } else if !m.partner_id.is_empty() {
                        m.partner_id.clone()
                    } else {
                        my_id.clone()
                    }
                })
                .unwrap_or_else(|| my_id.clone());

            // Collect all remaining active members of this room (sorted by joined_ms ascending)
            let mut remaining: Vec<(String, u64)> = st
                .party_states
                .values()
                .filter(|m| {
                    let rh = if !m.room_host_id.is_empty() { m.room_host_id.as_str() } else { m.partner_id.as_str() };
                    m.account_id != my_id && (rh == prev_room_host || rh == my_id)
                })
                .map(|m| (m.account_id.clone(), m.joined_ms))
                .collect();
            remaining.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));

            let old_room_key = format!("room::{}", prev_room_host);
            if remaining.is_empty() {
                st.party_clocks.remove(&old_room_key);
            } else if remaining.len() == 1 {
                // Last remaining person would be alone -> end cleanly for them
                let solo_id = remaining[0].0.clone();
                st.party_states.remove(&solo_id);
                st.party_ended_for.insert(solo_id, my_name);
                st.party_clocks.remove(&old_room_key);
            } else if my_id == prev_room_host {
                // Host left a 3+ person room -> seamlessly promote earliest remaining guest to host!
                let new_host = remaining[0].0.clone();
                for (rid, _) in &remaining {
                    if let Some(rm) = st.party_states.get_mut(rid) {
                        rm.room_host_id = new_host.clone();
                        rm.partner_id = new_host.clone();
                    }
                }
                let new_room_key = format!("room::{}", new_host);
                if let Some(mut clk) = st.party_clocks.remove(&old_room_key) {
                    clk.host_id = new_host.clone();
                    clk.rev = clk.rev.saturating_add(1);
                    clk.updated_ms = now_ms;
                    st.party_clocks.insert(new_room_key, clk);
                }
            }
            // If a guest left a 3+ person room, host + remaining guests stay seamlessly connected!

            respond_json(req, 200, &serde_json::json!({ "ok": true }));
            return;
        }
        if method == Method::Post && (path_only == "/api/party/join" || path_only == "/api/party/pulse") {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let (peers, sync_json, ended_by, room_host_out): (Vec<WatchPartyMember>, Option<serde_json::Value>, Option<String>, String) = {
                let mut st = state_arc.lock().unwrap();
                st.party_states.retain(|_, m| now_ms.saturating_sub(m.updated_ms) < 300_000);
                st.party_clocks.retain(|_, c| now_ms.saturating_sub(c.updated_ms) < 3_600_000);
                let my_id = caller_acct_id.clone();

                // If room closed for us (last peer left), deliver clean termination once (only on pulse, not fresh join!)
                let mut early_ended: Option<String> = None;
                if path_only == "/api/party/pulse" {
                    if let Some(leaver) = st.party_ended_for.remove(&my_id) {
                        st.party_states.remove(&my_id);
                        early_ended = Some(leaver);
                    }
                } else {
                    st.party_ended_for.remove(&my_id);
                }

                if let Some(leaver) = early_ended {
                    (Vec::new(), None, Some(leaver), String::new())
                } else {
                let acct = st.accounts.accounts.iter().find(|a| a.id == my_id).cloned();
                let (dname, av_url, av_col) = acct
                    .map(|a| (a.display_name, a.avatar_url, a.avatar_color))
                    .unwrap_or_else(|| ("Friend".into(), String::new(), "#6366F1".into()));

                let req_target = v["host_id"]
                    .as_str()
                    .or_else(|| v["partner_id"].as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();

                let prev = st.party_states.get(&my_id).cloned();

                // Resolve canonical multi-person room host (supports transitive join via ANY active member + host migration!)
                let room_host = if path_only == "/api/party/join" {
                    if !req_target.is_empty() && req_target != my_id {
                        if let Some(tm) = st.party_states.get(&req_target) {
                            if !tm.room_host_id.is_empty() {
                                tm.room_host_id.clone()
                            } else {
                                req_target.clone()
                            }
                        } else {
                            req_target.clone()
                        }
                    } else {
                        my_id.clone()
                    }
                } else if let Some(ref p) = prev {
                    if !p.room_host_id.is_empty() {
                        p.room_host_id.clone()
                    } else if !req_target.is_empty() {
                        if let Some(tm) = st.party_states.get(&req_target) {
                            if !tm.room_host_id.is_empty() { tm.room_host_id.clone() } else { req_target.clone() }
                        } else {
                            req_target.clone()
                        }
                    } else {
                        my_id.clone()
                    }
                } else if !req_target.is_empty() {
                    if req_target == my_id {
                        my_id.clone()
                    } else if let Some(tm) = st.party_states.get(&req_target) {
                        if !tm.room_host_id.is_empty() { tm.room_host_id.clone() } else { req_target.clone() }
                    } else {
                        req_target.clone()
                    }
                } else if st.party_states.values().any(|m| m.account_id != my_id && (m.room_host_id == my_id || m.partner_id == my_id)) {
                    my_id.clone()
                } else {
                    String::new()
                };

                if path_only == "/api/party/join" && !room_host.is_empty() && room_host != my_id {
                    st.party_ended_for.remove(&room_host);
                    if let Some(hm) = st.party_states.get_mut(&room_host) {
                        hm.room_host_id = room_host.clone();
                        hm.partner_id = room_host.clone();
                    }
                }

                let incoming_act = v["action_text"].as_str().unwrap_or("").trim().chars().take(90).collect::<String>();
                let incoming_seq = v["action_seq"].as_u64().unwrap_or(0);
                let (action_text, action_seq) = if !incoming_act.is_empty() && incoming_seq > 0 {
                    (incoming_act, incoming_seq)
                } else if path_only == "/api/party/join" {
                    (format!("{} joined your watch party!", dname), now_ms)
                } else if let Some(ref p) = prev {
                    (p.action_text.clone(), p.action_seq)
                } else {
                    (String::new(), 0)
                };
                let incoming_path: Vec<[f32; 3]> = v["path"]
                    .as_array()
                    .map(|arr| {
                        arr.iter()
                            .take(28)
                            .filter_map(|pt| {
                                let a = pt.as_array()?;
                                if a.len() < 3 { return None; }
                                Some([
                                    a[0].as_f64()?.clamp(0.0, 1.0) as f32,
                                    a[1].as_f64()?.clamp(0.0, 1.0) as f32,
                                    a[2].as_f64()?.clamp(0.0, 1500.0) as f32,
                                ])
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let incoming_path_seq = v["path_seq"].as_u64().unwrap_or(0);
                let (path, path_seq) = if !incoming_path.is_empty() && incoming_path_seq > 0 {
                    (incoming_path, incoming_path_seq)
                } else if let Some(ref p) = prev {
                    (p.path.clone(), p.path_seq)
                } else {
                    (Vec::new(), 0)
                };
                let joined_ms = if path_only == "/api/party/join" {
                    now_ms
                } else {
                    prev.as_ref().map(|p| p.joined_ms).unwrap_or(now_ms)
                };
                let active_tab = v["active_tab"].as_str().unwrap_or("subs").trim().chars().take(24).collect::<String>();
                let member = WatchPartyMember {
                    account_id: my_id.clone(),
                    display_name: dname.clone(),
                    avatar_url: av_url,
                    avatar_color: av_col,
                    partner_id: room_host.clone(),
                    room_host_id: room_host.clone(),
                    source_kind: v["source_kind"].as_str().unwrap_or("").trim().to_string(),
                    source_id: v["source_id"].as_str().unwrap_or("").trim().to_string(),
                    episode_id: v["episode_id"].as_str().unwrap_or("").trim().to_string(),
                    title: v["title"].as_str().unwrap_or("").trim().chars().take(90).collect(),
                    mx: v["mx"].as_f64().unwrap_or(0.5).clamp(0.0, 1.0) as f32,
                    my: v["my"].as_f64().unwrap_or(0.5).clamp(0.0, 1.0) as f32,
                    path,
                    path_seq,
                    time_secs: v["time_secs"].as_f64().unwrap_or(0.0).max(0.0),
                    paused: v["paused"].as_bool().unwrap_or(false),
                    active_tab,
                    lookup_word: v["lookup_word"].as_str().unwrap_or("").trim().chars().take(48).collect(),
                    lookup_cue: v["lookup_cue"].as_i64().unwrap_or(-1) as i32,
                    hover_word: v["hover_word"].as_str().unwrap_or("").trim().chars().take(48).collect(),
                    hover_cue: v["hover_cue"].as_i64().unwrap_or(-1) as i32,
                    action_text,
                    action_seq,
                    joined_ms,
                    updated_ms: now_ms,
                };
                st.party_states.insert(my_id.clone(), member.clone());

                // ONE shared authoritative room clock keyed strictly by room_host (supports unlimited simultaneous guests!)
                let room_key = if !room_host.is_empty() {
                    format!("room::{}", room_host)
                } else {
                    String::new()
                };

                let sync_out = if !room_key.is_empty() {
                    // On explicit /api/party/join, seed clock from host ONLY if room clock doesn't already have a live rev!
                    if path_only == "/api/party/join" && room_host != my_id {
                        let has_live_clock = st.party_clocks.get(&room_key).map(|c| c.rev > 0).unwrap_or(false);
                        if !has_live_clock {
                            if let Some(host_m) = st.party_states.get(&room_host).cloned() {
                                if !host_m.source_id.is_empty() {
                                    st.party_clocks.insert(room_key.clone(), PartySyncClock {
                                        rev: 1,
                                        host_id: room_host.clone(),
                                        source_kind: host_m.source_kind,
                                        source_id: host_m.source_id,
                                        episode_id: host_m.episode_id,
                                        title: host_m.title,
                                        anchor_time: host_m.time_secs,
                                        anchor_ms: host_m.updated_ms.max(now_ms.saturating_sub(2000)),
                                        paused: host_m.paused,
                                        by_id: host_m.account_id,
                                        by_name: host_m.display_name,
                                        updated_ms: now_ms,
                                    });
                                }
                            } else if !st.party_clocks.contains_key(&room_key) {
                                st.party_clocks.insert(room_key.clone(), PartySyncClock {
                                    rev: 0,
                                    host_id: room_host.clone(),
                                    source_kind: member.source_kind.clone(),
                                    source_id: member.source_id.clone(),
                                    episode_id: member.episode_id.clone(),
                                    title: member.title.clone(),
                                    anchor_time: 0.0,
                                    anchor_ms: now_ms,
                                    paused: true,
                                    by_id: room_host.clone(),
                                    by_name: String::new(),
                                    updated_ms: now_ms,
                                });
                            }
                        }
                    }

                    // STRICTLY HOST-AUTHORITATIVE CLOCK: ONLY room_host updates playback state!
                    let is_room_host = room_host == my_id;

                    if is_room_host {
                        if let Some(cmd) = v.get("sync_cmd").and_then(|c| c.as_object()) {
                            let kind = cmd.get("kind").and_then(|x| x.as_str()).unwrap_or("");
                            let cmd_src_kind = cmd.get("source_kind").and_then(|x| x.as_str()).unwrap_or(&member.source_kind).trim().to_string();
                            let cmd_src_id = cmd.get("source_id").and_then(|x| x.as_str()).unwrap_or(&member.source_id).trim().to_string();
                            let cmd_ep_id = cmd.get("episode_id").and_then(|x| x.as_str()).unwrap_or(&member.episode_id).trim().to_string();
                            let cmd_title = cmd.get("title").and_then(|x| x.as_str()).unwrap_or(&member.title).trim().chars().take(90).collect::<String>();
                            let cmd_time = cmd.get("time_secs").and_then(|x| x.as_f64()).unwrap_or(member.time_secs).max(0.0);
                            let cmd_paused = cmd.get("paused").and_then(|x| x.as_bool()).unwrap_or(member.paused);
                            if !cmd_src_id.is_empty() && matches!(kind, "seed" | "play" | "pause" | "seek" | "media") {
                                let existing_rev = st.party_clocks.get(&room_key).map(|c| c.rev).unwrap_or(0);
                                st.party_clocks.insert(room_key.clone(), PartySyncClock {
                                    rev: existing_rev + 1,
                                    host_id: my_id.clone(),
                                    source_kind: cmd_src_kind,
                                    source_id: cmd_src_id,
                                    episode_id: cmd_ep_id,
                                    title: cmd_title,
                                    anchor_time: cmd_time,
                                    anchor_ms: now_ms,
                                    paused: cmd_paused,
                                    by_id: my_id.clone(),
                                    by_name: dname.clone(),
                                    updated_ms: now_ms,
                                });
                            }
                        } else if !member.source_id.is_empty() {
                            let needs_refresh = match st.party_clocks.get(&room_key) {
                                None => true,
                                Some(clk) => {
                                    let elapsed = if clk.paused { 0.0 } else { (now_ms.saturating_sub(clk.anchor_ms) as f64) / 1000.0 };
                                    let exp = (clk.anchor_time + elapsed).max(0.0);
                                    clk.rev == 0
                                        || clk.source_kind != member.source_kind
                                        || clk.source_id != member.source_id
                                        || clk.episode_id != member.episode_id
                                        || clk.paused != member.paused
                                        || (member.time_secs - exp).abs() > 1.6
                                }
                            };
                            if needs_refresh {
                                let existing_rev = st.party_clocks.get(&room_key).map(|c| c.rev).unwrap_or(0);
                                st.party_clocks.insert(room_key.clone(), PartySyncClock {
                                    rev: existing_rev + 1,
                                    host_id: my_id.clone(),
                                    source_kind: member.source_kind.clone(),
                                    source_id: member.source_id.clone(),
                                    episode_id: member.episode_id.clone(),
                                    title: member.title.clone(),
                                    anchor_time: member.time_secs,
                                    anchor_ms: now_ms,
                                    paused: member.paused,
                                    by_id: my_id.clone(),
                                    by_name: dname.clone(),
                                    updated_ms: now_ms,
                                });
                            }
                        }
                    }

                    // Compute exact server-authoritative expected_time right now
                    st.party_clocks.get_mut(&room_key).and_then(|clk| {
                        clk.updated_ms = now_ms;
                        if clk.rev == 0 {
                            return None;
                        }
                        let elapsed = if clk.paused {
                            0.0
                        } else {
                            (now_ms.saturating_sub(clk.anchor_ms) as f64) / 1000.0
                        };
                        let expected_time = (clk.anchor_time + elapsed).max(0.0);
                        Some(serde_json::json!({
                            "rev": clk.rev,
                            "host_id": clk.host_id,
                            "source_kind": clk.source_kind,
                            "source_id": clk.source_id,
                            "episode_id": clk.episode_id,
                            "title": clk.title,
                            "expected_time": expected_time,
                            "paused": clk.paused,
                            "by_id": clk.by_id,
                            "by_name": clk.by_name,
                        }))
                    })
                } else {
                    None
                };

                // Return ALL other active members in this exact room (Host first, then guests by join time!)
                let mut peer_list: Vec<WatchPartyMember> = st.party_states
                    .values()
                    .filter(|m| {
                        m.account_id != my_id
                            && !room_host.is_empty()
                            && (m.room_host_id == room_host
                                || (m.room_host_id.is_empty() && (m.partner_id == room_host || m.account_id == room_host)))
                    })
                    .cloned()
                    .collect();
                peer_list.sort_by(|a, b| {
                    let ah = a.account_id == room_host;
                    let bh = b.account_id == room_host;
                    bh.cmp(&ah)
                        .then_with(|| a.joined_ms.cmp(&b.joined_ms))
                        .then_with(|| a.account_id.cmp(&b.account_id))
                });
                (peer_list, sync_out, None, room_host)
                }
            };
            let party_ended = ended_by.is_some();
            let member_count = if party_ended || room_host_out.is_empty() { 0 } else { peers.len() + 1 };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "now_ms": now_ms,
                "room_host_id": room_host_out,
                "member_count": member_count,
                "peers": peers,
                "sync": sync_json,
                "party_ended": party_ended,
                "ended_by": ended_by,
            }));
            return;
        }
    }

    // Sango DMs + Automatic Card Sharing (/api/dms, /api/dms/send, /api/dms/read, /api/dms/auto-share)
    if path_only == "/api/dms" || path_only.starts_with("/api/dms/") {
        let (app_root, cur_acct, peers, auto_share_to) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let my_id = caller_acct_id.clone();
            let peer_list: Vec<serde_json::Value> = st
                .accounts
                .accounts
                .iter()
                .filter(|a| a.id != my_id)
                .map(|a| {
                    serde_json::json!({
                        "id": a.id,
                        "username": a.username,
                        "display_name": a.display_name,
                        "avatar_color": a.avatar_color,
                        "avatar_url": a.avatar_url,
                    })
                })
                .collect();
            (
                st.app_root.clone(),
                my_id,
                peer_list,
                st.data.config.dm_auto_share_to.clone(),
            )
        };
        let dms_file = app_root.join("data").join("dms.json");
        let load_dms = || -> Vec<DmMessage> {
            fs::read_to_string(&dms_file)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        };
        let save_dms = |dms: &[DmMessage]| {
            if let Ok(json) = serde_json::to_string_pretty(dms) {
                let tmp = dms_file.with_extension("json.tmp");
                if fs::write(&tmp, &json).is_ok() {
                    let _ = fs::rename(&tmp, &dms_file);
                } else {
                    let _ = fs::write(&dms_file, &json);
                }
            }
        };

        let finalize_word_game = |g: &mut DmWordGame, from_a: &str, to_a: &str| {
            g.phase = "finished".to_string();
            g.turn_owner.clear();
            g.started_at_unix = 0;
            if !g.submitted_by.iter().any(|u| u == from_a) { g.submitted_by.push(from_a.to_string()); }
            if !g.submitted_by.iter().any(|u| u == to_a) { g.submitted_by.push(to_a.to_string()); }
            let c_from = g.items.iter().filter(|it| it.checked_by.iter().any(|u| u == from_a)).count();
            let c_to = g.items.iter().filter(|it| it.checked_by.iter().any(|u| u == to_a)).count();
            g.winner_id = if c_from > c_to {
                from_a.to_string()
            } else if c_to > c_from {
                to_a.to_string()
            } else {
                String::new()
            };
        };

        let finalize_draw_match = |dg: &mut crate::models::DmDrawGame, from_a: &str, to_a: &str| {
            dg.phase = "finished".to_string();
            dg.turn_owner.clear();
            dg.started_at_unix = 0;
            let sf = *dg.scores.get(from_a).unwrap_or(&0);
            let st = *dg.scores.get(to_a).unwrap_or(&0);
            dg.winner_id = if sf > st {
                from_a.to_string()
            } else if st > sf {
                to_a.to_string()
            } else {
                String::new()
            };
        };

        let sanitize_dm_for_user = |mut m: DmMessage, viewer: &str, now_u: u64| -> DmMessage {
            // GamePigeon blind-turn enforcement: while Word Check-Off is still playing, hide opponent's picks!
            if let Some(ref mut g) = m.game {
                if g.phase == "playing" {
                    for it in &mut g.items {
                        it.checked_by.retain(|u| u == viewer);
                    }
                }
            }
            if let Some(ref mut dg) = m.draw_game {
                if (dg.phase == "invite" || dg.phase == "drawing" || dg.phase == "guessing")
                    && dg.drawer_id != viewer
                {
                    let gdur = dg.guess_duration_secs.max(30);
                    let elapsed = if dg.started_at_unix > 0 { now_u.saturating_sub(dg.started_at_unix) } else { 0 };
                    let reveal_first = dg.phase == "guessing" && dg.started_at_unix > 0 && elapsed * 2 >= gdur;
                    if !reveal_first {
                        dg.hint_first.clear();
                    }
                    if dg.phase == "drawing" {
                        dg.strokes.clear(); // Don't peek at incomplete drawing until Drawer locks it in!
                    }
                    dg.secret_word.clear();
                    dg.secret_reading.clear();
                    dg.secret_meaning.clear();
                }
            }
            m
        };

        // GET /api/dms (Supports ultra-fast ?if_ver=<N> live polling + strict turn timer expiry!)
        if method == Method::Get && path_only == "/api/dms" {
            let now_unix = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let if_ver: Option<u64> = query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == "if_ver" { v.parse::<u64>().ok() } else { None }
            });
            let mut all = load_dms();
            let mut expired_any = false;
            for m in &mut all {
                let from_a = m.from_account.clone();
                let to_a = m.to_account.clone();
                if let Some(ref mut g) = m.game {
                    if g.phase == "playing" && g.duration_secs > 0 && g.started_at_unix > 0
                        && now_unix >= g.started_at_unix.saturating_add(g.duration_secs)
                    {
                        let active = g.turn_owner.clone();
                        if !active.is_empty() && !g.submitted_by.contains(&active) {
                            g.submitted_by.push(active.clone());
                        }
                        let other = if active == from_a { to_a.clone() } else { from_a.clone() };
                        if g.submitted_by.contains(&other) || g.submitted_by.len() >= 2 {
                            finalize_word_game(g, &from_a, &to_a);
                        } else {
                            g.turn_owner = other;
                            g.started_at_unix = 0; // Next player's clock waits until they open their turn!
                        }
                        expired_any = true;
                    }
                }
                if let Some(ref mut dg) = m.draw_game {
                    if dg.phase == "drawing" && dg.duration_secs > 0 && dg.started_at_unix > 0
                        && now_unix >= dg.started_at_unix.saturating_add(dg.duration_secs)
                    {
                        dg.phase = "guessing".to_string();
                        dg.turn_owner = dg.guesser_id.clone();
                        dg.started_at_unix = 0;
                        expired_any = true;
                    } else if dg.phase == "guessing" && dg.started_at_unix > 0 {
                        let gdur = dg.guess_duration_secs.max(30);
                        if now_unix >= dg.started_at_unix.saturating_add(gdur) {
                            dg.history.push(crate::models::DmDrawRoundSummary {
                                round_num: dg.round_num,
                                drawer_id: dg.drawer_id.clone(),
                                guesser_id: dg.guesser_id.clone(),
                                word: dg.secret_word.clone(),
                                reading: dg.secret_reading.clone(),
                                meaning: dg.secret_meaning.clone(),
                                solved: false,
                                guesser_pts: 0,
                                drawer_pts: 0,
                                strokes: dg.strokes.clone(),
                            });
                            let tot = dg.total_rounds.max(4);
                            if dg.round_num >= tot {
                                finalize_draw_match(dg, &from_a, &to_a);
                            } else {
                                dg.phase = "round_over".to_string();
                                dg.turn_owner = dg.guesser_id.clone();
                                dg.started_at_unix = 0;
                                dg.winner_id.clear();
                            }
                            expired_any = true;
                        }
                    }
                }
            }
            let (presences, dm_ver, party_rooms) = {
                let mut st = state_arc.lock().unwrap();
                if expired_any {
                    save_dms(&all);
                    st.dm_version = st.dm_version.saturating_add(1);
                }
                let rooms = build_party_rooms_map(&st, now_unix);
                (st.presences.clone(), st.dm_version, rooms)
            };
            if let Some(cv) = if_ver {
                if cv == dm_ver && !expired_any {
                    respond_json(req, 200, &serde_json::json!({
                        "unchanged": true,
                        "ver": dm_ver,
                        "presences": presences,
                        "party_rooms": party_rooms,
                        "now_unix": now_unix,
                    }));
                    return;
                }
            }
            let mine: Vec<DmMessage> = all
                .into_iter()
                .filter(|m| m.from_account == cur_acct || m.to_account == cur_acct)
                .map(|m| sanitize_dm_for_user(m, &cur_acct, now_unix))
                .collect();
            let mut unread_by_peer: HashMap<String, u32> = HashMap::new();
            let mut unread_total: u32 = 0;
            for m in &mine {
                if m.to_account == cur_acct && !m.read {
                    unread_total += 1;
                    *unread_by_peer.entry(m.from_account.clone()).or_insert(0) += 1;
                }
            }
            respond_json(req, 200, &serde_json::json!({
                "me_id": cur_acct,
                "peers": peers,
                "messages": mine,
                "unread_total": unread_total,
                "unread_by_peer": unread_by_peer,
                "presences": presences,
                "party_rooms": party_rooms,
                "now_unix": now_unix,
                "ver": dm_ver,
            }));
            return;
        }

        // POST /api/dms/game/start — Deal a shared live Word Check-Off Game board of recommended words in this DM!
        if method == Method::Post && path_only == "/api/dms/game/start" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let to_account = v["to_account"].as_str().unwrap_or("").trim().to_string();
            if to_account.is_empty() || to_account == cur_acct {
                return respond_err(req, 400, "Select a friend to start a Word Game");
            }
            let count = v["count"].as_u64().unwrap_or(16).clamp(8, 24) as usize;
            let mut all = load_dms();

            // Exclude ALL words already used in previous games in this thread so New Round NEVER repeats!
            let mut recent_words: HashSet<String> = HashSet::new();
            for m in all.iter().rev() {
                if (m.from_account == cur_acct && m.to_account == to_account)
                    || (m.from_account == to_account && m.to_account == cur_acct)
                {
                    if let Some(ref g) = m.game {
                        for it in &g.items {
                            recent_words.insert(it.word.clone());
                        }
                    }
                }
            }

            // Load BOTH players' live known/ignored sets from single in-memory source of truth!
            let (my_known, peer_known, jm_arc, nm_arc, pt_arc) = {
                let st = state_arc.lock().unwrap();
                let my_v = st.get_profile_live(&cur_acct).vocab;
                let mut mk = my_v.known;
                for w in my_v.ignored {
                    mk.insert(w);
                }
                let peer_v = st.get_profile_live(&to_account).vocab;
                let mut pk: HashSet<String> = HashSet::new();
                for w in peer_v.known {
                    pk.insert(w);
                }
                for w in peer_v.ignored {
                    pk.insert(w);
                }
                (mk, pk, Arc::clone(&st.jmdict), Arc::clone(&st.jmnedict), Arc::clone(&st.pitch))
            };

            // Large candidate pool so even after 20+ rounds we still have brand-new frontier words!
            let cands = collect_calibration_words(&state_arc, &cur_acct, 420);
            let jm_g = jm_arc.lock().unwrap();
            let nm_g = nm_arc.lock().unwrap();
            let pt_g = pt_arc.lock().unwrap();

            let mut items: Vec<DmWordGameItem> = Vec::with_capacity(count);
            let mut seen_w: HashSet<String> = HashSet::new();
            // Pass 0: unseen in DMs AND unknown to BOTH players
            // Pass 1: unseen in DMs AND unknown to caller (peer may know it — fun comparison!)
            // Pass 2: fallback only if literally exhausted
            for pass in 0..3 {
                for c in &cands {
                    if items.len() >= count {
                        break;
                    }
                    if seen_w.contains(&c.word) || my_known.contains(&c.word) {
                        continue;
                    }
                    if pass < 2 && recent_words.contains(&c.word) {
                        continue;
                    }
                    if pass == 0 && peer_known.contains(&c.word) {
                        continue;
                    }
                    seen_w.insert(c.word.clone());
                    let mut reading = c.reading.clone();
                    let mut meaning = c.gloss.clone();
                    let mut pitch = Vec::new();
                    if let Some(ref jm) = *jm_g {
                        if let Some(top) = jm.lookup(&c.word, &c.word, &c.word, "", nm_g.as_ref()).into_iter().next() {
                            if reading.is_empty() {
                                reading = top.reading.clone();
                            }
                            if meaning.is_empty() {
                                meaning = top.senses.iter().take(2).map(|s| s.defs.join("; ")).collect::<Vec<_>>().join(" / ");
                            }
                            if let Some(ref pt) = *pt_g {
                                pitch = pt.lookup(&top.word, &top.reading);
                            }
                        }
                    }
                    items.push(DmWordGameItem {
                        word: c.word.clone(),
                        reading,
                        pitch,
                        meaning,
                        checked_by: Vec::new(),
                    });
                }
            }
            if items.is_empty() {
                return respond_err(req, 400, "No recommended words available yet");
            }

            let duration_secs = v["duration_secs"].as_u64().unwrap_or(45).clamp(15, 120);
            let base_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let msg = DmMessage {
                id: format!("dmg-{}", base_ms),
                from_account: cur_acct.clone(),
                to_account: to_account.clone(),
                created_at: timeutil::now_utc_rfc3339(),
                text: String::new(),
                card: None,
                content: None,
                word: None,
                game: Some(DmWordGame {
                    title: "Word Check-Off".to_string(),
                    items,
                    turn_owner: to_account, // Waiting on invited friend to accept!
                    submitted_by: Vec::new(),
                    phase: "invite".to_string(),
                    duration_secs,
                    started_at_unix: 0,
                    joined_by: vec![cur_acct.clone()],
                    winner_id: String::new(),
                }),
                draw_game: None,
                read: false,
            };
            all.push(msg.clone());
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "message": msg,
                "ver": ver,
            }));
            return;
        }

        // POST /api/dms/game/join — GamePigeon Invite Accept/Decline, Timer Adjust, or Begin Your Locked Turn!
        if method == Method::Post && path_only == "/api/dms/game/join" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let action = v["action"].as_str().unwrap_or("accept");
            let new_dur = v["duration_secs"].as_u64();
            if msg_id.is_empty() {
                return respond_err(req, 400, "Missing message_id");
            }
            let now_unix = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let mut all = load_dms();
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<&'static str> = None;
            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    if let Some(ref mut g) = m.game {
                        if g.phase == "invite" || g.phase == "lobby" {
                            if action == "set_timer" {
                                if let Some(d) = new_dur { g.duration_secs = d.clamp(15, 120); }
                                updated = Some(m.clone());
                            } else if action == "decline" {
                                g.phase = "declined".to_string();
                                g.turn_owner.clear();
                                updated = Some(m.clone());
                            } else if m.to_account == cur_acct {
                                // Invited friend accepted -> Game begins immediately with acceptor's Turn 1!
                                if let Some(d) = new_dur { g.duration_secs = d.clamp(15, 120); }
                                if g.duration_secs == 0 { g.duration_secs = 45; }
                                if !g.joined_by.contains(&cur_acct) { g.joined_by.push(cur_acct.clone()); }
                                g.phase = "playing".to_string();
                                g.turn_owner = cur_acct.clone();
                                g.started_at_unix = now_unix;
                                updated = Some(m.clone());
                            } else {
                                err_msg = Some("Waiting for your friend to accept the invite");
                            }
                        } else if g.phase == "playing" && action == "begin_turn" {
                            if g.turn_owner == cur_acct {
                                if g.started_at_unix == 0 {
                                    g.started_at_unix = now_unix;
                                }
                                updated = Some(m.clone());
                            } else {
                                err_msg = Some("It is your friend's turn");
                            }
                        } else {
                            updated = Some(m.clone());
                        }
                    }
                    break;
                }
            }
            if let Some(e) = err_msg {
                return respond_err(req, 403, e);
            }
            let Some(msg) = updated else {
                return respond_err(req, 404, "Word game not found");
            };
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "message": sanitize_dm_for_user(msg, &cur_acct, now_unix),
                "ver": ver,
                "now_unix": now_unix,
            }));
            return;
        }

        // POST /api/dms/game/toggle — Live check-off toggle on a shared DM Word Game word (syncs vocab.known too!)
        if method == Method::Post && path_only == "/api/dms/game/toggle" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let word = v["word"].as_str().unwrap_or("").trim().to_string();
            if msg_id.is_empty() || word.is_empty() {
                return respond_err(req, 400, "Missing message_id or word");
            }
            let now_unix = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let mut all = load_dms();
            let mut updated_msg: Option<DmMessage> = None;
            let mut now_checked = false;
            let mut time_up = false;
            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    let from_a = m.from_account.clone();
                    let to_a = m.to_account.clone();
                    if let Some(ref mut g) = m.game {
                        // Strict GamePigeon lock: ONLY active turn_owner can toggle during playing!
                        if g.phase == "invite" || g.phase == "lobby" || g.phase == "finished" || g.phase == "declined"
                            || (g.phase == "playing" && g.turn_owner != cur_acct)
                            || g.submitted_by.contains(&cur_acct)
                        {
                            time_up = true;
                            updated_msg = Some(m.clone());
                            break;
                        }
                        if g.phase == "playing" && g.duration_secs > 0 && g.started_at_unix > 0
                            && now_unix >= g.started_at_unix.saturating_add(g.duration_secs)
                        {
                            if !g.submitted_by.contains(&cur_acct) { g.submitted_by.push(cur_acct.clone()); }
                            let other = if cur_acct == from_a { to_a.clone() } else { from_a.clone() };
                            if g.submitted_by.contains(&other) || g.submitted_by.len() >= 2 {
                                finalize_word_game(g, &from_a, &to_a);
                            } else {
                                g.turn_owner = other;
                                g.started_at_unix = 0;
                            }
                            time_up = true;
                            updated_msg = Some(m.clone());
                            break;
                        }
                        if let Some(it) = g.items.iter_mut().find(|x| x.word == word) {
                            if let Some(pos) = it.checked_by.iter().position(|u| u == &cur_acct) {
                                it.checked_by.remove(pos);
                                now_checked = false;
                            } else {
                                it.checked_by.push(cur_acct.clone());
                                now_checked = true;
                            }
                            updated_msg = Some(m.clone());
                        }
                    }
                    break;
                }
            }
            let Some(msg) = updated_msg else {
                return respond_err(req, 404, "Word game or word not found");
            };
            save_dms(&all);
            if time_up {
                let ver = {
                    let mut st = state_arc.lock().unwrap();
                    st.dm_version = st.dm_version.saturating_add(1);
                    st.dm_version
                };
                respond_json(req, 200, &serde_json::json!({
                    "ok": false,
                    "time_up": true,
                    "message": msg,
                    "ver": ver,
                    "now_unix": now_unix,
                }));
                return;
            }
            // Mirror check-off into caller's real Sango vocab knowledge (for ALL profiles!) & bump live dm_version!
            let (ver, vocab_snap, vocab_rev) = {
                let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                let target_w = {
                    let jm_g = jm_arc.lock().unwrap();
                    crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &word)
                };
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&cur_acct);
                if now_checked {
                    if target_w != word {
                        st.vocab.set_status(&word, "unknown");
                    }
                    if !target_w.is_empty() && crate::vocab::has_jp_char(&target_w) {
                        st.vocab.set_status(&target_w, "known");
                    }
                    if let Some(ref mut sess) = st.active_session {
                        if !sess.known_words.contains(&target_w) {
                            sess.known_words.push(target_w.clone());
                            sess.words_marked_known = sess.known_words.len() as u32;
                        }
                    }
                } else {
                    st.vocab.set_status(&word, "unknown");
                    if target_w != word {
                        st.vocab.set_status(&target_w, "unknown");
                    }
                }
                let rev = st.save_vocab_and_profile();
                st.dm_version = st.dm_version.saturating_add(1);
                (st.dm_version, st.vocab.clone(), rev)
            };
            trigger_cloud_sync_async(&state_arc, &cur_acct);
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "checked": now_checked,
                "message": msg,
                "ver": ver,
                "vocab": vocab_snap,
                "vocab_rev": vocab_rev,
            }));
            return;
        }

        // POST /api/dms/game/submit — iMessage-style "Send Turn" (locks & syncs known words + hands turn to friend!)
        if method == Method::Post && path_only == "/api/dms/game/submit" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            if msg_id.is_empty() {
                return respond_err(req, 400, "Missing message_id");
            }
            let mut all = load_dms();
            let mut updated_msg: Option<DmMessage> = None;
            let mut peer_id = String::new();
            let mut my_checked_words: Vec<String> = Vec::new();
            let mut my_cnt = 0usize;
            let mut peer_cnt = 0usize;
            let mut both_cnt = 0usize;
            let mut total_cnt = 0usize;
            let mut round_complete = false;
            let mut newly_submitted = false;

            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    peer_id = if m.from_account == cur_acct {
                        m.to_account.clone()
                    } else {
                        m.from_account.clone()
                    };
                    if let Some(ref mut g) = m.game {
                        if !g.submitted_by.contains(&cur_acct) {
                            g.submitted_by.push(cur_acct.clone());
                            newly_submitted = true;
                        }
                        total_cnt = g.items.len();
                        for it in &g.items {
                            let has_me = it.checked_by.iter().any(|u| u == &cur_acct);
                            let has_peer = it.checked_by.iter().any(|u| u == &peer_id);
                            if has_me {
                                my_cnt += 1;
                                my_checked_words.push(it.word.clone());
                            }
                            if has_peer {
                                peer_cnt += 1;
                            }
                            if has_me && has_peer {
                                both_cnt += 1;
                            }
                        }
                        if g.submitted_by.iter().any(|u| u == &peer_id) || g.phase == "finished" {
                            let from_a = m.from_account.clone();
                            let to_a = m.to_account.clone();
                            finalize_word_game(g, &from_a, &to_a);
                            round_complete = true;
                        } else {
                            g.turn_owner = peer_id.clone();
                            g.started_at_unix = 0; // Friend's timer starts when they tap Play Your Turn!
                        }
                        updated_msg = Some(m.clone());
                    }
                    break;
                }
            }
            let Some(msg) = updated_msg else {
                return respond_err(req, 404, "Word game not found");
            };

            // Guarantee EVERY checked word in this round is persisted into caller's real known word list!
            let (ver, vocab_snap, vocab_rev, my_name, peer_name) = {
                let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                let canon_words: Vec<String> = {
                    let jm_g = jm_arc.lock().unwrap();
                    my_checked_words
                        .iter()
                        .map(|w| crate::vocab::canonicalize_word_safe(jm_g.as_ref(), w))
                        .filter(|w| !w.is_empty() && crate::vocab::has_jp_char(w))
                        .collect()
                };
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&cur_acct);
                for target_w in &canon_words {
                    st.vocab.set_status(target_w, "known");
                }
                let rev = st.save_vocab_and_profile();
                st.dm_version = st.dm_version.saturating_add(1);
                let mn = st.accounts.accounts.iter().find(|a| a.id == cur_acct).map(|a| a.display_name.clone()).unwrap_or_else(|| "Player".into());
                let pn = st.accounts.accounts.iter().find(|a| a.id == peer_id).map(|a| a.display_name.clone()).unwrap_or_else(|| "Friend".into());
                (st.dm_version, st.vocab.clone(), rev, mn, pn)
            };

            // Post ONE iMessage-style turn reply ping ONLY on first submission (prevents duplicate spam!)
            let reply_msg: Option<DmMessage> = if newly_submitted {
                let base_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0);
                let summary_txt = if round_complete {
                    format!(
                        "⚔ Word Check-Off complete! {} {}/{} · {} {}/{} ({} shared) — synced to Known Words ✓",
                        my_name, my_cnt, total_cnt, peer_name, peer_cnt, total_cnt, both_cnt
                    )
                } else {
                    format!(
                        "⚔ {} sent Word Check-Off ({}/{} known) — Your turn, {}!",
                        my_name, my_cnt, total_cnt, peer_name
                    )
                };
                let rm = DmMessage {
                    id: format!("dmt-{}", base_ms),
                    from_account: cur_acct.clone(),
                    to_account: peer_id,
                    created_at: timeutil::now_utc_rfc3339(),
                    text: summary_txt,
                    card: None,
                    content: None,
                    word: None,
                    game: None,
                    draw_game: None,
                    read: false,
                };
                all.push(rm.clone());
                Some(rm)
            } else {
                None
            };
            save_dms(&all);
            trigger_cloud_sync_async(&state_arc, &cur_acct);
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "already_submitted": !newly_submitted,
                "message": msg,
                "reply": reply_msg,
                "round_complete": round_complete,
                "ver": ver,
                "vocab": vocab_snap,
                "vocab_rev": vocab_rev,
            }));
            return;
        }

        // ================= 🎨 DRAW & GUESS (SHARED KNOWN WORDS PICTIONARY) =================
        let pick_shared_drawable_word = |acct_a: &str, acct_b: &str, used: &[String]| -> Option<(String, String, String)> {
            let (set_a, set_b, jm_arc) = {
                let st = state_arc.lock().unwrap();
                (
                    st.get_profile_live(acct_a).vocab.known,
                    st.get_profile_live(acct_b).vocab.known,
                    Arc::clone(&st.jmdict),
                )
            };
            let used_set: HashSet<&str> = used.iter().map(|s| s.as_str()).collect();
            let jm_g = jm_arc.lock().unwrap();
            let jm_ref = jm_g.as_ref();
            let mut pool: Vec<String> = set_a
                .intersection(&set_b)
                .filter(|w| !used_set.contains(w.as_str()))
                .cloned()
                .collect();
            if pool.len() < 4 {
                pool = set_a
                    .union(&set_b)
                    .filter(|w| !used_set.contains(w.as_str()))
                    .cloned()
                    .collect();
            }
            if pool.is_empty() {
                pool = set_a.intersection(&set_b).cloned().collect();
            }
            if pool.is_empty() {
                return None;
            }
            // Score shared known words for fun drawability (concrete nouns & action verbs first!)
            let mut scored: Vec<(i32, String, String, String)> = Vec::new();
            for w in pool {
                let clen = w.chars().count();
                if clen == 0 || clen > 7 {
                    continue;
                }
                let mut score: i32 = 10;
                let mut reading = String::new();
                let mut meaning = String::new();
                if let Some(jm) = jm_ref {
                    if let Some(top) = jm.lookup(&w, &w, &w, "", None).into_iter().next() {
                        reading = top.reading.clone();
                        meaning = top
                            .senses
                            .iter()
                            .take(2)
                            .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<_>>()
                            .join(" / ");
                        let all_pos: Vec<String> = top.senses.iter().flat_map(|s| s.pos.clone()).collect();
                        let has_noun = all_pos.iter().any(|p| p == "noun" || p == "n");
                        let has_verb = all_pos.iter().any(|p| p.contains("verb"));
                        let has_bad = all_pos.iter().any(|p| {
                            p.contains("particle")
                                || p.contains("conjunction")
                                || p.contains("pronoun")
                                || p.contains("prefix")
                                || p.contains("suffix")
                                || p.contains("interjection")
                                || p.contains("expression")
                                || p.contains("auxiliary")
                        });
                        if has_noun { score += 32; }
                        else if has_verb { score += 18; }
                        if has_bad { score -= 45; }
                    }
                }
                if w.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c)) {
                    score += 8;
                }
                if clen <= 3 {
                    score += 6;
                }
                if reading.is_empty() {
                    reading = w.clone();
                }
                scored.push((score, w, reading, meaning));
            }
            if scored.is_empty() {
                return None;
            }
            scored.sort_by(|a, b| b.0.cmp(&a.0));
            let top_n = scored.len().min(48);
            let seed = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as usize)
                .unwrap_or(0);
            let pick = &scored[seed % top_n];
            Some((pick.1.clone(), pick.2.clone(), pick.3.clone()))
        };

        fn normalize_jp_guess(raw: &str) -> String {
            let trimmed: String = raw
                .trim()
                .to_ascii_lowercase()
                .chars()
                .filter(|c| !c.is_whitespace() && !matches!(c, '。' | '、' | '!' | '！' | '?' | '？' | '.' | ',' | 'ー' | '-'))
                .map(|c| {
                    // Katakana -> Hiragana
                    let u = c as u32;
                    if (0x30A1..=0x30F6).contains(&u) {
                        char::from_u32(u - 0x60).unwrap_or(c)
                    } else {
                        c
                    }
                })
                .collect();
            if !trimmed.is_ascii() {
                return trimmed;
            }
            // Pure-Rust romaji -> hiragana converter so typing "neko" / "hashiru" / "gakkou" matches effortlessly!
            let bytes = trimmed.as_bytes();
            let mut out = String::new();
            let mut i = 0;
            const TABLE: &[(&str, &str)] = &[
                ("sha","しゃ"),("shu","しゅ"),("sho","しょ"),("chi","ち"),("tsu","つ"),
                ("cha","ちゃ"),("chu","ちゅ"),("cho","ちょ"),("shi","し"),
                ("kya","きゃ"),("kyu","きゅ"),("kyo","きょ"),("gya","ぎゃ"),("gyu","ぎゅ"),("gyo","ぎょ"),
                ("nya","にゃ"),("nyu","にゅ"),("nyo","にょ"),("hya","ひゃ"),("hyu","ひゅ"),("hyo","ひょ"),
                ("bya","びゃ"),("byu","びゅ"),("byo","びょ"),("pya","ぴゃ"),("pyu","ぴゅ"),("pyo","ぴょ"),
                ("mya","みゃ"),("myu","みゅ"),("myo","みょ"),("rya","りゃ"),("ryu","りゅ"),("ryo","りょ"),
                ("ja","じゃ"),("ju","じゅ"),("jo","じょ"),("sya","しゃ"),("syu","しゅ"),("syo","しょ"),
                ("tya","ちゃ"),("tyu","ちゅ"),("tyo","ちょ"),("dya","ぢゃ"),("dyu","ぢゅ"),("dyo","ぢょ"),
                ("ka","か"),("ki","き"),("ku","く"),("ke","け"),("ko","こ"),
                ("ga","が"),("gi","ぎ"),("gu","ぐ"),("ge","げ"),("go","ご"),
                ("sa","さ"),("si","し"),("su","す"),("se","せ"),("so","そ"),
                ("za","ざ"),("ji","じ"),("zi","じ"),("zu","ず"),("ze","ぜ"),("zo","ぞ"),
                ("ta","た"),("ti","ち"),("tu","つ"),("te","て"),("to","と"),
                ("da","だ"),("di","ぢ"),("du","づ"),("de","で"),("do","ど"),
                ("na","な"),("ni","に"),("nu","ぬ"),("ne","ね"),("no","の"),
                ("ha","は"),("hi","ひ"),("fu","ふ"),("hu","ふ"),("he","へ"),("ho","ほ"),
                ("ba","ば"),("bi","び"),("bu","ぶ"),("be","べ"),("bo","ぼ"),
                ("pa","ぱ"),("pi","ぴ"),("pu","ぷ"),("pe","ぺ"),("po","ぽ"),
                ("ma","ま"),("mi","み"),("mu","む"),("me","め"),("mo","も"),
                ("ya","や"),("yu","ゆ"),("yo","よ"),
                ("ra","ら"),("ri","り"),("ru","る"),("re","れ"),("ro","ろ"),
                ("wa","わ"),("wo","を"),("nn","ん"),
                ("a","あ"),("i","い"),("u","う"),("e","え"),("o","お"),
            ];
            while i < bytes.len() {
                let rest = &trimmed[i..];
                // Double consonant -> っ (except 'n')
                if bytes.len() - i >= 2
                    && bytes[i] == bytes[i + 1]
                    && bytes[i].is_ascii_alphabetic()
                    && !matches!(bytes[i], b'a' | b'i' | b'u' | b'e' | b'o' | b'n')
                {
                    out.push('っ');
                    i += 1;
                    continue;
                }
                let mut matched = false;
                for (rom, hira) in TABLE {
                    if rest.starts_with(rom) {
                        out.push_str(hira);
                        i += rom.len();
                        matched = true;
                        break;
                    }
                }
                if !matched {
                    if bytes[i] == b'n' {
                        out.push('ん');
                    } else {
                        out.push(bytes[i] as char);
                    }
                    i += 1;
                }
            }
            out
        }

        // POST /api/dms/draw/start — Send a GamePigeon Draw & Guess Invite (4-round fixed match from Shared Known Words!)
        if method == Method::Post && path_only == "/api/dms/draw/start" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let to_account = v["to_account"].as_str().unwrap_or("").trim().to_string();
            if to_account.is_empty() || to_account == cur_acct {
                return respond_err(req, 400, "Select a friend to send a Draw & Guess invite");
            }
            let duration_secs = v["duration_secs"].as_u64().unwrap_or(60).clamp(30, 120);
            let Some((word, reading, meaning)) = pick_shared_drawable_word(&cur_acct, &to_account, &[]) else {
                return respond_err(req, 400, "No shared known words available yet — learn a few shared words first!");
            };
            let hint_len = reading.chars().count().max(word.chars().count());
            let hint_first = reading.chars().next().map(|c| c.to_string()).unwrap_or_default();
            let base_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let mut scores = HashMap::new();
            scores.insert(cur_acct.clone(), 0);
            scores.insert(to_account.clone(), 0);
            let msg = DmMessage {
                id: format!("dmd-{}", base_ms),
                from_account: cur_acct.clone(),
                to_account: to_account.clone(),
                created_at: timeutil::now_utc_rfc3339(),
                text: String::new(),
                card: None,
                content: None,
                word: None,
                game: None,
                draw_game: Some(crate::models::DmDrawGame {
                    phase: "invite".to_string(),
                    round_num: 1,
                    total_rounds: 4,
                    drawer_id: to_account.clone(),   // Acceptor draws Round 1 immediately!
                    guesser_id: cur_acct.clone(),
                    turn_owner: to_account,
                    duration_secs,
                    guess_duration_secs: 30,
                    started_at_unix: 0,
                    secret_word: word.clone(),
                    secret_reading: reading,
                    secret_meaning: meaning,
                    hint_len,
                    hint_first,
                    strokes: Vec::new(),
                    guesses: Vec::new(),
                    max_guesses: 3,
                    scores,
                    used_words: vec![word],
                    history: Vec::new(),
                    winner_id: String::new(),
                }),
                read: false,
            };
            let mut all = load_dms();
            all.push(msg.clone());
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            let now_unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "message": sanitize_dm_for_user(msg, &cur_acct, now_unix),
                "ver": ver,
                "now_unix": now_unix,
            }));
            return;
        }

        // POST /api/dms/draw/join — Accept/Decline Invite, Adjust Timer, or Begin Your Locked Turn!
        if method == Method::Post && path_only == "/api/dms/draw/join" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let action = v["action"].as_str().unwrap_or("accept");
            let new_dur = v["duration_secs"].as_u64();
            let now_unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let mut all = load_dms();
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<&'static str> = None;
            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    if let Some(ref mut dg) = m.draw_game {
                        if dg.phase == "invite" || dg.phase == "lobby" {
                            if action == "set_timer" {
                                if let Some(d) = new_dur { dg.duration_secs = d.clamp(30, 120); }
                                updated = Some(m.clone());
                            } else if action == "decline" {
                                dg.phase = "declined".to_string();
                                dg.turn_owner.clear();
                                updated = Some(m.clone());
                            } else if m.to_account == cur_acct {
                                // Acceptor begins Round 1 Drawing immediately!
                                if let Some(d) = new_dur { dg.duration_secs = d.clamp(30, 120); }
                                if dg.duration_secs == 0 { dg.duration_secs = 60; }
                                if dg.guess_duration_secs == 0 { dg.guess_duration_secs = 30; }
                                if dg.total_rounds == 0 { dg.total_rounds = 4; }
                                if dg.max_guesses == 0 { dg.max_guesses = 3; }
                                dg.drawer_id = cur_acct.clone();
                                dg.guesser_id = m.from_account.clone();
                                dg.turn_owner = cur_acct.clone();
                                dg.phase = "drawing".to_string();
                                dg.started_at_unix = now_unix;
                                updated = Some(m.clone());
                            } else {
                                err_msg = Some("Waiting for your friend to accept the invite");
                            }
                        } else if (dg.phase == "drawing" || dg.phase == "guessing") && action == "begin_turn" {
                            if dg.turn_owner == cur_acct {
                                if dg.started_at_unix == 0 {
                                    dg.started_at_unix = now_unix;
                                }
                                updated = Some(m.clone());
                            } else {
                                err_msg = Some("It is your friend's turn");
                            }
                        } else {
                            updated = Some(m.clone());
                        }
                    }
                    break;
                }
            }
            if let Some(e) = err_msg {
                return respond_err(req, 403, e);
            }
            let Some(msg) = updated else {
                return respond_err(req, 404, "Draw game not found");
            };
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "message": sanitize_dm_for_user(msg, &cur_acct, now_unix),
                "ver": ver,
                "now_unix": now_unix,
            }));
            return;
        }

        // POST /api/dms/draw/stroke — Drawer pushes stroke, undo, clear, OR locks drawing & hands turn to Guesser!
        if method == Method::Post && path_only == "/api/dms/draw/stroke" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let action = v["action"].as_str().unwrap_or("push");
            let now_unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let mut all = load_dms();
            let mut updated: Option<DmMessage> = None;
            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    if let Some(ref mut dg) = m.draw_game {
                        if dg.phase == "drawing" && dg.drawer_id == cur_acct && dg.turn_owner == cur_acct {
                            let expired = dg.duration_secs > 0 && dg.started_at_unix > 0
                                && now_unix >= dg.started_at_unix.saturating_add(dg.duration_secs);
                            if expired || action == "lock_drawing" {
                                dg.phase = "guessing".to_string();
                                dg.turn_owner = dg.guesser_id.clone();
                                dg.started_at_unix = 0; // Guesser's 30s clock starts when they open their turn!
                            } else if action == "clear" {
                                dg.strokes.clear();
                            } else if action == "undo" {
                                dg.strokes.pop();
                            } else if let Ok(mut st_in) = serde_json::from_value::<crate::models::DmDrawStroke>(v["stroke"].clone()) {
                                if st_in.pts.len() >= 2 && dg.strokes.len() < 160 {
                                    if st_in.pts.len() > 240 {
                                        st_in.pts.truncate(240);
                                    }
                                    dg.strokes.push(st_in);
                                }
                            }
                        }
                        updated = Some(m.clone());
                    }
                    break;
                }
            }
            let Some(msg) = updated else {
                return respond_err(req, 404, "Draw game not found");
            };
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "message": sanitize_dm_for_user(msg, &cur_acct, now_unix),
                "ver": ver,
                "now_unix": now_unix,
            }));
            return;
        }

        // POST /api/dms/draw/guess — Strictly locked to Guesser's turn (30s, max 3 guesses -> Round Outcome / Set Match Outcome!)
        if method == Method::Post && path_only == "/api/dms/draw/guess" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let guess_txt = v["text"].as_str().unwrap_or("").trim().to_string();
            if msg_id.is_empty() || guess_txt.is_empty() {
                return respond_err(req, 400, "Missing message_id or guess text");
            }
            let now_unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let mut all = load_dms();
            let mut updated: Option<DmMessage> = None;
            let mut was_correct = false;
            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    let from_a = m.from_account.clone();
                    let to_a = m.to_account.clone();
                    if let Some(ref mut dg) = m.draw_game {
                        if dg.phase == "guessing" && dg.guesser_id == cur_acct && dg.turn_owner == cur_acct {
                            let gdur = dg.guess_duration_secs.max(30);
                            if dg.started_at_unix == 0 {
                                dg.started_at_unix = now_unix;
                            }
                            let end_at = dg.started_at_unix.saturating_add(gdur);
                            let max_g = dg.max_guesses.max(3) as usize;
                            let tot = dg.total_rounds.max(4);
                            let expired = now_unix >= end_at;
                            let mut round_ended = false;
                            let mut g_pts = 0u32;
                            let mut d_pts = 0u32;

                            if !expired && dg.guesses.len() < max_g {
                                let g_norm = normalize_jp_guess(&guess_txt);
                                let w_norm = normalize_jp_guess(&dg.secret_word);
                                let r_norm = normalize_jp_guess(&dg.secret_reading);
                                let is_hit = !g_norm.is_empty() && (g_norm == w_norm || (!r_norm.is_empty() && g_norm == r_norm));
                                let elapsed = now_unix.saturating_sub(dg.started_at_unix);
                                dg.guesses.push(crate::models::DmDrawGuess {
                                    from_account: cur_acct.clone(),
                                    text: guess_txt.chars().take(36).collect(),
                                    correct: is_hit,
                                    at_secs: elapsed,
                                });
                                if is_hit {
                                    was_correct = true;
                                    let rem = end_at.saturating_sub(now_unix) as u32;
                                    g_pts = 100 + rem * 3;
                                    d_pts = 60 + rem;
                                    *dg.scores.entry(dg.guesser_id.clone()).or_insert(0) += g_pts;
                                    *dg.scores.entry(dg.drawer_id.clone()).or_insert(0) += d_pts;
                                    dg.winner_id = cur_acct.clone();
                                    round_ended = true;
                                } else if dg.guesses.len() >= max_g {
                                    dg.winner_id.clear();
                                    round_ended = true;
                                }
                            } else {
                                dg.winner_id.clear();
                                round_ended = true;
                            }

                            if round_ended {
                                dg.history.push(crate::models::DmDrawRoundSummary {
                                    round_num: dg.round_num,
                                    drawer_id: dg.drawer_id.clone(),
                                    guesser_id: dg.guesser_id.clone(),
                                    word: dg.secret_word.clone(),
                                    reading: dg.secret_reading.clone(),
                                    meaning: dg.secret_meaning.clone(),
                                    solved: was_correct,
                                    guesser_pts: g_pts,
                                    drawer_pts: d_pts,
                                    strokes: dg.strokes.clone(),
                                });
                                if dg.round_num >= tot {
                                    finalize_draw_match(dg, &from_a, &to_a);
                                } else {
                                    dg.phase = "round_over".to_string();
                                    dg.turn_owner = dg.guesser_id.clone(); // Guesser now becomes the next round's Drawer!
                                    dg.started_at_unix = 0;
                                }
                            }
                        }
                        updated = Some(m.clone());
                    }
                    break;
                }
            }
            let Some(msg) = updated else {
                return respond_err(req, 404, "Draw game not found");
            };
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "correct": was_correct,
                "message": sanitize_dm_for_user(msg, &cur_acct, now_unix),
                "ver": ver,
                "now_unix": now_unix,
            }));
            return;
        }

        // POST /api/dms/draw/next — Advance to next round (Guesser becomes Drawer immediately with fresh Shared Known Word!)
        if method == Method::Post && path_only == "/api/dms/draw/next" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let now_unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let mut all = load_dms();
            let mut updated: Option<DmMessage> = None;
            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    let from_a = m.from_account.clone();
                    let to_a = m.to_account.clone();
                    if let Some(ref mut dg) = m.draw_game {
                        if dg.phase == "round_over" && dg.turn_owner == cur_acct {
                            let tot = dg.total_rounds.max(4);
                            if dg.round_num >= tot {
                                finalize_draw_match(dg, &from_a, &to_a);
                            } else {
                                let next_drawer = dg.guesser_id.clone();
                                let next_guesser = dg.drawer_id.clone();
                                let Some((word, reading, meaning)) = pick_shared_drawable_word(&from_a, &to_a, &dg.used_words) else {
                                    finalize_draw_match(dg, &from_a, &to_a);
                                    updated = Some(m.clone());
                                    break;
                                };
                                dg.drawer_id = next_drawer.clone();
                                dg.guesser_id = next_guesser;
                                dg.turn_owner = next_drawer;
                                dg.round_num = dg.round_num.saturating_add(1);
                                dg.secret_word = word.clone();
                                dg.secret_reading = reading.clone();
                                dg.secret_meaning = meaning;
                                dg.hint_len = reading.chars().count().max(word.chars().count());
                                dg.hint_first = reading.chars().next().map(|c| c.to_string()).unwrap_or_default();
                                dg.used_words.push(word);
                                dg.strokes.clear();
                                dg.guesses.clear();
                                dg.winner_id.clear();
                                dg.started_at_unix = now_unix;
                                dg.phase = "drawing".to_string();
                            }
                        }
                        updated = Some(m.clone());
                    }
                    break;
                }
            }
            let Some(msg) = updated else {
                return respond_err(req, 404, "Draw game not found");
            };
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "message": sanitize_dm_for_user(msg, &cur_acct, now_unix),
                "ver": ver,
                "now_unix": now_unix,
            }));
            return;
        }

        // POST /api/dms/delete or DELETE /api/dms/<id> — Allow senders to delete their own sent DM messages!
        if (method == Method::Post && path_only == "/api/dms/delete")
            || (method == Method::Delete && path_only.starts_with("/api/dms/"))
        {
            let msg_id = if method == Method::Delete {
                path_only.trim_start_matches("/api/dms/").trim().to_string()
            } else {
                let body = match read_body_string(&mut req) {
                    Ok(b) => b,
                    Err(e) => return respond_err(req, 400, &e),
                };
                let v: serde_json::Value = match serde_json::from_str(&body) {
                    Ok(p) => p,
                    Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
                };
                v["message_id"]
                    .as_str()
                    .or_else(|| v["id"].as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string()
            };
            if msg_id.is_empty() {
                return respond_err(req, 400, "Missing message_id");
            }
            let mut all = load_dms();
            let Some(pos) = all.iter().position(|m| m.id == msg_id) else {
                return respond_err(req, 404, "Message not found");
            };
            if all[pos].from_account != cur_acct {
                return respond_err(req, 403, "You can only delete messages you sent");
            }
            all.remove(pos);
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "deleted_id": msg_id,
                "version": ver,
            }));
            return;
        }

        // POST /api/dms/read
        if method == Method::Post && path_only == "/api/dms/read" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let peer_id = v["peer_id"].as_str().unwrap_or("").trim().to_string();
            let mut all = load_dms();
            let mut changed = false;
            for m in &mut all {
                if m.to_account == cur_acct && !m.read && (peer_id.is_empty() || m.from_account == peer_id) {
                    m.read = true;
                    changed = true;
                }
            }
            if changed {
                save_dms(&all);
            }
            let unread_total = all.iter().filter(|m| m.to_account == cur_acct && !m.read).count();
            respond_json(req, 200, &serde_json::json!({ "ok": true, "unread_total": unread_total }));
            return;
        }

        // PUT /api/dms/auto-share
        if method == Method::Put && path_only == "/api/dms/auto-share" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let targets: Vec<String> = v["targets"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty() && s != &cur_acct)
                        .collect()
                })
                .unwrap_or_default();
            let saved_targets = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&cur_acct);
                st.data.config.dm_auto_share_to = targets.clone();
                st.save();
                st.data.config.dm_auto_share_to.clone()
            };
            respond_json(req, 200, &serde_json::json!({ "ok": true, "auto_share_to": saved_targets }));
            return;
        }

        // POST /api/dms/send (Send text, a mined card, anime/YT content, and/or a Japanese word to one or multiple profiles!)
        if method == Method::Post && path_only == "/api/dms/send" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let mut recipients: Vec<String> = Vec::new();
            if let Some(arr) = v["to_accounts"].as_array() {
                for x in arr {
                    if let Some(s) = x.as_str() {
                        let t = s.trim().to_string();
                        if !t.is_empty() && t != cur_acct && !recipients.contains(&t) {
                            recipients.push(t);
                        }
                    }
                }
            }
            if recipients.is_empty() {
                let single = v["to_account"].as_str().unwrap_or("").trim().to_string();
                if !single.is_empty() && single != cur_acct {
                    recipients.push(single);
                }
            }
            if recipients.is_empty() {
                return respond_err(req, 400, "Select at least one recipient");
            }
            let text = v["text"].as_str().unwrap_or("").trim().to_string();
            let card_id = v["card_id"].as_str().unwrap_or("").trim().to_string();
            let attached_card: Option<MingoCard> = if !card_id.is_empty() {
                let cf = app_root.join("data").join("cards").join(&cur_acct).join("cards.json");
                fs::read_to_string(&cf)
                    .ok()
                    .and_then(|s| serde_json::from_str::<Vec<MingoCard>>(&s).ok())
                    .and_then(|cs| cs.into_iter().find(|c| c.id == card_id))
            } else {
                None
            };
            let attached_content: Option<DmContentShare> = v
                .get("content")
                .filter(|x| x.is_object())
                .and_then(|x| serde_json::from_value(x.clone()).ok());
            let attached_word: Option<DmWordShare> = if let Some(ws) = v.get("word") {
                if let Some(raw_w) = ws.as_str().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                    let (jm_arc, nm_arc, pt_arc) = {
                        let st = state_arc.lock().unwrap();
                        (Arc::clone(&st.jmdict), Arc::clone(&st.jmnedict), Arc::clone(&st.pitch))
                    };
                    let jm_g = jm_arc.lock().unwrap();
                    let nm_g = nm_arc.lock().unwrap();
                    let pt_g = pt_arc.lock().unwrap();
                    let mut reading = String::new();
                    let mut meaning = String::new();
                    let mut pitch = Vec::new();
                    if let Some(ref jm) = *jm_g {
                        if let Some(top) = jm.lookup(raw_w, raw_w, raw_w, "", nm_g.as_ref()).into_iter().next() {
                            reading = top.reading.clone();
                            meaning = top.senses.iter().take(2).map(|s| s.defs.join("; ")).collect::<Vec<_>>().join(" / ");
                            if let Some(ref pt) = *pt_g {
                                pitch = pt.lookup(&top.word, &top.reading);
                            }
                        }
                    }
                    Some(DmWordShare { word: raw_w.to_string(), reading, pitch, meaning })
                } else if ws.is_object() {
                    serde_json::from_value(ws.clone()).ok()
                } else {
                    None
                }
            } else {
                None
            };

            if text.is_empty() && attached_card.is_none() && attached_content.is_none() && attached_word.is_none() {
                return respond_err(req, 400, "Message needs text, a card, content, or a word");
            }

            let base_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let mut all = load_dms();
            let mut sent_msgs = Vec::new();
            for (idx, recip) in recipients.into_iter().enumerate() {
                let msg = DmMessage {
                    id: format!("dm-{}-{}", base_ms, idx),
                    from_account: cur_acct.clone(),
                    to_account: recip,
                    created_at: timeutil::now_utc_rfc3339(),
                    text: text.clone(),
                    card: attached_card.clone(),
                    content: attached_content.clone(),
                    word: attached_word.clone(),
                    game: None,
                    draw_game: None,
                    read: false,
                };
                all.push(msg.clone());
                sent_msgs.push(msg);
            }
            save_dms(&all);
            let ver = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                st.dm_version
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "message": sent_msgs.first(),
                "messages": sent_msgs,
                "ver": ver,
            }));
            return;
        }
    }

    // POST /api/anki/sync-vocab — Proficient AnkiConnect <-> Sango SRS Vocab & Maturity Bridge!
    // Automatically marks words with Anki cards as `learning` and graduates cards >= maturity_days to `known`!
    if method == Method::Post && path_only == "/api/anki/sync-vocab" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        // Reject unrefreshed pre-v2 browser tabs so stale JS can never re-inject RTK/parent-deck cards!
        if v["sync_v"].as_u64().unwrap_or(0) < 2 {
            let (vocab_snap, vocab_rev) = {
                let st = state_arc.lock().unwrap();
                (st.get_profile_live(&caller_acct_id).vocab, st.vocab_rev(&caller_acct_id))
            };
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "skipped_stale_client": true,
                "vocab": vocab_snap,
                "vocab_rev": vocab_rev,
            }));
            return;
        }
        let cur_acct = caller_acct_id.clone();
        let (app_root, jm_arc, cfg_maturity, auto_sync) = {
            let st = state_arc.lock().unwrap();
            let prof = st.get_profile_live(&cur_acct);
            (
                st.app_root.clone(),
                Arc::clone(&st.jmdict),
                prof.config.anki.maturity_days,
                prof.config.anki.auto_sync_vocab,
            )
        };
        let maturity_days = v["maturity_days"]
            .as_u64()
            .map(|d| (d as u32).clamp(1, 365))
            .unwrap_or_else(|| if cfg_maturity == 0 { 21 } else { cfg_maturity.clamp(1, 365) });

        #[derive(Clone, Default)]
        struct AnkiWordSrs {
            interval: u32,
            reps: u32,
            lapses: u32,
            mature: bool,
            active_learning: bool,
            note_id: Option<i64>,
        }

        let mut by_word: HashMap<String, AnkiWordSrs> = HashMap::new();
        let mut by_note: HashMap<i64, AnkiWordSrs> = HashMap::new();

        {
            let jm_g = jm_arc.lock().unwrap();
            let canonicalize = |raw: &str| -> String {
                let t = raw.trim();
                if t.is_empty() || !crate::vocab::has_jp_char(t) {
                    return String::new();
                }
                crate::vocab::canonicalize_word_safe(jm_g.as_ref(), t)
            };

            if let Some(arr) = v["cards"].as_array() {
                for c in arr {
                    let raw_w = c["word"].as_str().unwrap_or("").trim();
                    let note_id = c["note_id"].as_i64().filter(|&n| n > 0);
                    let interval = c["interval"].as_i64().unwrap_or(0).max(0) as u32;
                    let reps = c["reps"].as_u64().unwrap_or(0) as u32;
                    let lapses = c["lapses"].as_u64().unwrap_or(0) as u32;
                    let queue = c["queue"].as_i64().unwrap_or(0);
                    let is_sango_card = c["is_sango"].as_bool().unwrap_or(false);
                    // In Anki: review card interval >= maturity_days (default 21d) is Mature!
                    let is_mature = interval >= maturity_days;
                    // Active learning:
                    // - For Sango's own mining deck / mined cards: immediately `learning` even at reps == 0!
                    // - For optional pre-made decks (e.g. Kaishi): ONLY cards actually studied (reps > 0 || interval > 0), never unseen New cards!
                    let is_active = if is_sango_card {
                        is_mature || queue != -1 || reps > 0
                    } else {
                        is_mature || (queue != -1 && (reps > 0 || interval > 0))
                    };

                    if let Some(nid) = note_id {
                        let ne = by_note.entry(nid).or_default();
                        if interval > ne.interval { ne.interval = interval; }
                        if reps > ne.reps { ne.reps = reps; }
                        if lapses > ne.lapses { ne.lapses = lapses; }
                        ne.mature |= is_mature;
                        ne.active_learning |= is_active;
                        ne.note_id = Some(nid);
                    }

                    let canon = canonicalize(raw_w);
                    if canon.is_empty() { continue; }
                    let e = by_word.entry(canon).or_default();
                    if interval > e.interval { e.interval = interval; }
                    if reps > e.reps { e.reps = reps; }
                    if lapses > e.lapses { e.lapses = lapses; }
                    e.mature |= is_mature;
                    e.active_learning |= is_active;
                    if e.note_id.is_none() { e.note_id = note_id; }
                }
            }
        }

        // Update Sango's local MingoCards with live Anki SRS intervals & maturity!
        let cards_dir = app_root.join("data").join("cards").join(&cur_acct);
        let cards_file = cards_dir.join("cards.json");
        let mut cards: Vec<MingoCard> = fs::read_to_string(&cards_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let mut cards_dirty = false;
        let mut sango_card_words: Vec<String> = Vec::new();
        {
            let jm_g = jm_arc.lock().unwrap();
            for card in &mut cards {
                let raw_tw = card.target_word.trim();
                let canon_tw = if !raw_tw.is_empty() && crate::vocab::has_jp_char(raw_tw) {
                    crate::vocab::canonicalize_word_safe(jm_g.as_ref(), raw_tw)
                } else {
                    String::new()
                };
                if !canon_tw.is_empty() {
                    sango_card_words.push(canon_tw.clone());
                }
                let matched_srs = card.anki_note_id
                    .and_then(|nid| by_note.get(&nid))
                    .or_else(|| if !canon_tw.is_empty() { by_word.get(&canon_tw) } else { None });
                if let Some(srs) = matched_srs {
                    if card.anki_interval_days != srs.interval
                        || card.anki_reps != srs.reps
                        || card.anki_lapses != srs.lapses
                        || card.anki_mature != srs.mature
                        || (srs.note_id.is_some() && !card.anki_synced)
                    {
                        card.anki_interval_days = srs.interval;
                        card.anki_reps = srs.reps;
                        card.anki_lapses = srs.lapses;
                        card.anki_mature = srs.mature;
                        if card.anki_note_id.is_none() && srs.note_id.is_some() {
                            card.anki_note_id = srs.note_id;
                        }
                        if card.anki_note_id.is_some() {
                            card.anki_synced = true;
                        }
                        cards_dirty = true;
                    }
                }
            }
        }
        if cards_dirty {
            let _ = fs::create_dir_all(&cards_dir);
            if let Ok(js) = serde_json::to_string_pretty(&cards) {
                let _ = fs::write(&cards_file, js);
            }
        }

        let force_sync = v["force"].as_bool().unwrap_or(false);
        let mut newly_known: Vec<String> = Vec::new();
        let mut newly_learning: Vec<String> = Vec::new();
        let mut mature_total = 0usize;
        let mut learning_total = 0usize;

        let (vocab_snap, vocab_rev) = {
            let mut st = state_arc.lock().unwrap();
            // CRITICAL: Re-ensure caller's exact account after releasing mutex during JMdict/cards I/O!
            let _ = st.ensure_loaded_account(&cur_acct);
            let mut vocab_dirty = false;

            if auto_sync || force_sync {
                for (w, srs) in &by_word {
                    if !crate::vocab::has_jp_char(w) {
                        continue;
                    }
                    if srs.mature {
                        mature_total += 1;
                        if !st.vocab.known.contains(w) && !st.vocab.ignored.contains(w) {
                            st.vocab.set_status(w, "known");
                            newly_known.push(w.clone());
                            if let Some(ref mut sess) = st.active_session {
                                if !sess.known_words.contains(w) {
                                    sess.known_words.push(w.clone());
                                    sess.words_marked_known = sess.known_words.len() as u32;
                                }
                            }
                            vocab_dirty = true;
                        }
                    } else if srs.active_learning {
                        learning_total += 1;
                        if !st.vocab.known.contains(w) && !st.vocab.ignored.contains(w) && !st.vocab.learning.contains(w) {
                            st.vocab.set_status(w, "learning");
                            newly_learning.push(w.clone());
                            vocab_dirty = true;
                        }
                    }
                }
                // Also ensure every Sango mined card word is at least Learning (if not already Known/Ignored)
                for w in &sango_card_words {
                    if !crate::vocab::has_jp_char(w) {
                        continue;
                    }
                    if !st.vocab.known.contains(w) && !st.vocab.ignored.contains(w) && !st.vocab.learning.contains(w) {
                        st.vocab.set_status(w, "learning");
                        newly_learning.push(w.clone());
                        vocab_dirty = true;
                    }
                }
                if vocab_dirty {
                    let rev = st.save_vocab_and_profile();
                    (st.vocab.clone(), rev)
                } else {
                    let rev = st.vocab_rev(&cur_acct);
                    (st.vocab.clone(), rev)
                }
            } else {
                let rev = st.vocab_rev(&cur_acct);
                (st.vocab.clone(), rev)
            }
        };

        if !newly_known.is_empty() || !newly_learning.is_empty() || cards_dirty {
            trigger_cloud_sync_async(&state_arc, &cur_acct);
        }

        newly_known.sort();
        newly_learning.sort();
        respond_json(req, 200, &serde_json::json!({
            "ok": true,
            "maturity_days": maturity_days,
            "total_anki_words": by_word.len(),
            "mature_count": mature_total,
            "learning_count": learning_total,
            "promoted_known": newly_known.len(),
            "marked_learning": newly_learning.len(),
            "newly_known_words": newly_known.iter().take(25).cloned().collect::<Vec<_>>(),
            "newly_learning_words": newly_learning.iter().take(25).cloned().collect::<Vec<_>>(),
            "vocab": vocab_snap,
            "vocab_rev": vocab_rev,
            "cards": cards,
        }));
        return;
    }

    // POST /api/anki/proxy (Zero-CORS local AnkiConnect proxy for localhost users!)
    if method == Method::Post && path_only == "/api/anki/proxy" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let url_str = v["url"].as_str().unwrap_or("http://127.0.0.1:8765").trim();
        let payload = v.get("payload").cloned().unwrap_or(serde_json::Value::Null);
        let payload_bytes = serde_json::to_vec(&payload).unwrap_or_default();
        // Strictly restrict proxy destination to loopback only (127.0.0.1 / localhost)
        let stripped = url_str
            .strip_prefix("http://")
            .unwrap_or(url_str)
            .split('/')
            .next()
            .unwrap_or("127.0.0.1:8765");
        let (host, port) = match stripped.rsplit_once(':') {
            Some((h, p)) => (h, p.parse::<u16>().unwrap_or(8765)),
            None => (stripped, 8765),
        };
        if host != "127.0.0.1" && !host.eq_ignore_ascii_case("localhost") {
            return respond_err(req, 400, "AnkiConnect proxy only allows localhost / 127.0.0.1");
        }
        let addr = format!("127.0.0.1:{}", port);
        match std::net::TcpStream::connect_timeout(
            &addr.parse().unwrap_or_else(|_| "127.0.0.1:8765".parse().unwrap()),
            std::time::Duration::from_secs(3),
        ) {
            Ok(mut stream) => {
                use std::io::{Read, Write};
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(15)));
                let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(5)));
                let http_req = format!(
                    "POST / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    port,
                    payload_bytes.len()
                );
                if stream.write_all(http_req.as_bytes()).is_err() || stream.write_all(&payload_bytes).is_err() {
                    return respond_err(req, 502, "Failed writing to AnkiConnect");
                }
                let mut resp_buf = Vec::new();
                if stream.read_to_end(&mut resp_buf).is_err() {
                    return respond_err(req, 502, "Failed reading from AnkiConnect");
                }
                let body_start = resp_buf
                    .windows(4)
                    .position(|w| w == b"\r\n\r\n")
                    .map(|p| p + 4)
                    .unwrap_or(0);
                let resp_str = String::from_utf8_lossy(&resp_buf[body_start..]).to_string();
                let resp_json: serde_json::Value = serde_json::from_str(resp_str.trim())
                    .unwrap_or_else(|_| serde_json::json!({ "error": format!("Invalid AnkiConnect response: {}", resp_str.chars().take(120).collect::<String>()) }));
                respond_json(req, 200, &resp_json);
            }
            Err(_) => {
                respond_err(req, 502, "Could not reach AnkiConnect at 127.0.0.1 — make sure Anki desktop is open with AnkiConnect installed");
            }
        }
        return;
    }

    // GET /api/compare?target=<account_id> (Profile Arena: head-to-head stats, word overlap, archetypes, shared shows, card exchange!)
    if method == Method::Get && path_only == "/api/compare" {
        let mut target_req = String::new();
        for kv in query.split('&') {
            if let Some(("target", val)) = kv.split_once('=') {
                if let Ok(dec) = percent_decode_str(val).decode_utf8() {
                    target_req = dec.trim().to_string();
                }
            }
        }
        let (me_acct, them_acct_opt, other_accts, other_profiles, app_root, me_prof, them_prof_opt, lib_meta, jm_arc, fr_arc) = {
            let st = state_arc.lock().unwrap();
            let my_id = caller_acct_id.clone();
            let me_rec = st.accounts.accounts.iter().find(|a| a.id == my_id).cloned().unwrap_or_else(|| st.accounts.accounts[0].clone());
            let others: Vec<AccountRecord> = st.accounts.accounts.iter().filter(|a| a.id != me_rec.id).cloned().collect();
            let them_rec = if !target_req.is_empty() {
                others.iter().find(|a| a.id == target_req || a.username.eq_ignore_ascii_case(&target_req)).cloned()
            } else {
                None
            }.or_else(|| others.first().cloned());

            // Read ALL profiles from live in-memory single source of truth (`get_profile_live`)!
            let me_p = st.get_profile_live(&me_rec.id);
            let them_p = them_rec.as_ref().map(|tr| st.get_profile_live(&tr.id));
            let other_profs: Vec<(AccountRecord, UserProfile)> = others
                .iter()
                .filter(|a| them_rec.as_ref().map(|t| t.id != a.id).unwrap_or(true))
                .map(|a| (a.clone(), st.get_profile_live(&a.id)))
                .collect();
            let lmeta: HashMap<String, (String, bool)> = st.library.iter().map(|a| (a.id.clone(), (a.title.clone(), a.has_cover))).collect();
            (me_rec, them_rec, others, other_profs, st.app_root.clone(), me_p, them_p, lmeta, Arc::clone(&st.jmdict), Arc::clone(&st.freq))
        };

        let load_acct_cards = |aid: &str| -> Vec<MingoCard> {
            let f = app_root.join("data").join("cards").join(aid).join("cards.json");
            let all: Vec<MingoCard> = fs::read_to_string(&f)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            // Card Exchange only shows official cards that have been sent to Anki!
            all.into_iter().filter(|c| c.anki_synced).collect()
        };

        let is_kanji = |ch: char| -> bool { ('\u{4E00}'..='\u{9FFF}').contains(&ch) || ('\u{3400}'..='\u{4DBF}').contains(&ch) };
        let extract_kanji_set = |words: &std::collections::BTreeSet<String>| -> std::collections::HashSet<char> {
            let mut ks = std::collections::HashSet::new();
            for w in words {
                for ch in w.chars() {
                    if is_kanji(ch) { ks.insert(ch); }
                }
            }
            ks
        };

        // Last 7 days (UTC date prefixes YYYY-MM-DD)
        let now_secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let fmt_ymd = |unix: i64| -> String {
            let days = unix.div_euclid(86400);
            let z = days + 719468;
            let era = if z >= 0 { z } else { z - 146096 } / 146097;
            let doe = (z - era * 146097) as u64;
            let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
            let y = yoe as i64 + era * 400;
            let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
            let mp = (5 * doy + 2) / 153;
            let d = doy - (153 * mp + 2) / 5 + 1;
            let m = if mp < 10 { mp + 3 } else { mp - 9 };
            let yr = if m <= 2 { y + 1 } else { y };
            format!("{:04}-{:02}-{:02}", yr, m, d)
        };
        let day_dates: Vec<String> = (0..7).rev().map(|d| fmt_ymd(now_secs - d * 86400)).collect();
        let today_str = day_dates.last().cloned().unwrap_or_default();

        // Parse RFC3339 / ISO-8601 UTC timestamp ("YYYY-MM-DDTHH:MM:SS...") into Unix seconds for sub-day 4-hour bins!
        let parse_iso_unix = |s: &str| -> Option<i64> {
            if s.len() < 10 { return None; }
            let y: i64 = s[0..4].parse().ok()?;
            let m: i64 = s[5..7].parse().ok()?;
            let d: i64 = s[8..10].parse().ok()?;
            let hh: i64 = if s.len() >= 13 { s[11..13].parse().unwrap_or(12) } else { 12 };
            let mm: i64 = if s.len() >= 16 { s[14..16].parse().unwrap_or(0) } else { 0 };
            let ss: i64 = if s.len() >= 19 { s[17..19].parse().unwrap_or(0) } else { 0 };
            // Howard Hinnant civil_from_days inverse -> days since 1970-01-01
            let yr = if m <= 2 { y - 1 } else { y };
            let era = if yr >= 0 { yr } else { yr - 399 } / 400;
            let yoe = (yr - era * 400) as u64;
            let mp = if m > 2 { m - 3 } else { m + 9 } as u64;
            let doy = (153 * mp + 2) / 5 + (d as u64) - 1;
            let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
            let days = era * 146097 + (doe as i64) - 719468;
            Some(days * 86400 + hh * 3600 + mm * 60 + ss)
        };
        const BIN_SECS: i64 = 4 * 3600; // 4-hour bins (6 bins/day * 7 days = 42 fine-grained points!)
        const NUM_BINS: usize = 42;
        let race_end_ts = ((now_secs / BIN_SECS) + 1) * BIN_SECS;
        let race_start_ts = race_end_ts - (NUM_BINS as i64) * BIN_SECS;

        let summarize_profile = |acct: &AccountRecord, prof: &UserProfile, cards: &[MingoCard]| -> serde_json::Value {
            let mut total_secs: u64 = 0;
            let mut today_secs: u64 = 0;
            let mut week_secs: u64 = 0;
            let mut yt_secs: u64 = 0;
            let mut anime_secs: u64 = 0;
            let mut day_map: HashMap<String, u64> = HashMap::new();
            let mut hour_buckets = [0u64; 24];
            let mut bins_4h = [0f64; NUM_BINS];
            let mut active_days: std::collections::HashSet<String> = std::collections::HashSet::new();
            let mut recent_anime_7d: HashMap<String, (String, u64)> = HashMap::new();
            for h in &prof.history {
                total_secs += h.duration_secs;
                let is_yt_h = h.anime_id == "yt" || h.anime_id.starts_with("yt-") || h.anime_id == "youtube" || h.anime_title.starts_with("YT · ");
                if is_yt_h {
                    yt_secs += h.duration_secs;
                } else {
                    anime_secs += h.duration_secs;
                }
                if h.started_at.len() >= 10 {
                    let d = h.started_at[..10].to_string();
                    *day_map.entry(d.clone()).or_insert(0) += h.duration_secs;
                    if h.duration_secs >= 30 {
                        active_days.insert(d.clone());
                    }
                    if d == today_str {
                        today_secs += h.duration_secs;
                    }
                    if day_dates.contains(&d) {
                        week_secs += h.duration_secs;
                        if !is_yt_h
                            && !h.anime_id.is_empty()
                            && h.anime_id != "example-japanese-stories"
                            && !h.anime_title.eq_ignore_ascii_case("Japanese Stories")
                        {
                            let e = recent_anime_7d
                                .entry(h.anime_id.clone())
                                .or_insert_with(|| (h.anime_title.clone(), 0));
                            e.1 += h.duration_secs;
                        }
                    }
                }
                if h.started_at.len() >= 13 {
                    if let Ok(hr) = h.started_at[11..13].parse::<usize>() {
                        if hr < 24 { hour_buckets[hr] += h.duration_secs; }
                    }
                }
                if let Some(st_ts) = parse_iso_unix(&h.started_at) {
                    let dur = (h.duration_secs as i64).max(1);
                    let en_ts = st_ts + dur;
                    if en_ts > race_start_ts && st_ts < race_end_ts {
                        let s_clamped = st_ts.max(race_start_ts);
                        let e_clamped = en_ts.min(race_end_ts);
                        let first_b = ((s_clamped - race_start_ts) / BIN_SECS).clamp(0, (NUM_BINS - 1) as i64) as usize;
                        let last_b = (((e_clamped - 1).max(s_clamped) - race_start_ts) / BIN_SECS).clamp(0, (NUM_BINS - 1) as i64) as usize;
                        for b in first_b..=last_b {
                            let b_lo = race_start_ts + (b as i64) * BIN_SECS;
                            let b_hi = b_lo + BIN_SECS;
                            let ov = (e_clamped.min(b_hi) - s_clamped.max(b_lo)).max(0) as f64;
                            bins_4h[b] += ov;
                        }
                    }
                }
            }
            // Streak calculation (consecutive days ending today or yesterday)
            let mut streak: u32 = 0;
            let start_offset = if active_days.contains(&today_str) { 0 } else { 1 };
            for d in start_offset..365 {
                let ds = fmt_ymd(now_secs - (d as i64) * 86400);
                if active_days.contains(&ds) {
                    streak += 1;
                } else {
                    break;
                }
            }
            let eps_completed: u32 = prof.progress.values().map(|p| p.completions).sum();
            let sess_cnt = prof.history.len() as u64;
            let avg_sess = if sess_cnt > 0 { total_secs / sess_cnt } else { 0 };
            let kanji_cnt = extract_kanji_set(&prof.vocab.known).len();
            let peak_hr = hour_buckets.iter().enumerate().max_by_key(|(_, v)| **v).map(|(i, _)| i).unwrap_or(20);
            let daily_7d: Vec<serde_json::Value> = day_dates.iter().map(|d| {
                let sec = *day_map.get(d).unwrap_or(&0);
                serde_json::json!({ "date": d, "label": &d[5..], "secs": sec })
            }).collect();
            let race_7d_bins: Vec<serde_json::Value> = (0..NUM_BINS).map(|i| {
                let b_ts = race_start_ts + (i as i64) * BIN_SECS;
                let ymd = fmt_ymd(b_ts);
                let hr = (b_ts.rem_euclid(86400) / 3600) as u32;
                serde_json::json!({
                    "ts": b_ts,
                    "date": ymd,
                    "day_label": &ymd[5..],
                    "hour": hr,
                    "secs": bins_4h[i].round() as u64,
                })
            }).collect();

            // Traditional Japanese Kyū -> Dan Immersion Rank strictly from Known Words (zero partial credit!)
            let known_n = prof.vocab.known.len();
            // (tier, jp, en, color, subtitle, floor_III, floor_II, floor_I, next_tier_floor)
            const RANKS: &[(u8, &str, &str, &str, &str, usize, usize, usize, usize)] = &[
                (1,  "五級", "5-Kyū",  "#94A3B8", "First contact — kana rhythm & core particles",               0,     80,    160,    250),
                (2,  "四級", "4-Kyū",  "#34D399", "Core foundation (~N5) — everyday verbs & dialogue",         250,   360,    480,    600),
                (3,  "三級", "3-Kyū",  "#38BDF8", "Immersion foothold (~N5→N4) — T+1 mining takes off",        600,   800,  1_000,  1_200),
                (4,  "二級", "2-Kyū",  "#60A5FA", "Conversational (~N4→N3) — slice-of-life & vlogs flow",    1_200, 1_500,  1_850,  2_200),
                (5,  "一級", "1-Kyū",  "#818CF8", "Immersion takeoff (~N3) — plot-driven anime clicks",      2_200, 2_600,  3_000,  3_500),
                (6,  "初段", "1-Dan",  "#A78BFA", "Monolingual transition (~N3→N2) — 国語辞典 unlocks",      3_500, 4_150,  4_800,  5_500),
                (7,  "二段", "2-Dan",  "#FB7185", "Fluent immersion (~N2) — drama, sci-fi & manga smooth",   5_500, 6_500,  7_500,  8_500),
                (8,  "三段", "3-Dan",  "#F59E0B", "High fluency (~N1) — native video & podcasts effortless", 8_500,10_000, 11_500, 13_000),
                (9,  "四段", "4-Dan",  "#F97316", "Literary depth — novels, news, essays & idioms",         13_000,15_300, 17_600, 20_000),
                (10, "五段", "5-Dan",  "#FACC15", "Kaiden (皆伝) — native-grade passive lexicon",           20_000,25_000, 30_000, 35_000),
            ];
            let r_idx = RANKS
                .iter()
                .rposition(|r| known_n >= r.5)
                .unwrap_or(0);
            let &(tier, r_jp, r_en, r_col, r_sub, f3, f2, f1, next_t) = &RANKS[r_idx];
            let (sub_lbl, cur_floor, next_at, next_label) = if known_n < f2 {
                ("Ⅲ", f3, f2, format!("{} Ⅱ", r_jp))
            } else if known_n < f1 {
                ("Ⅱ", f2, f1, format!("{} Ⅰ", r_jp))
            } else if r_idx + 1 < RANKS.len() {
                ("Ⅰ", f1, next_t, format!("{} Ⅲ", RANKS[r_idx + 1].1))
            } else {
                ("皆伝", f1, next_t, "皆伝".to_string())
            };
            let span = next_at.saturating_sub(cur_floor).max(1);
            let pct = if known_n >= next_at { 100 } else { (((known_n.saturating_sub(cur_floor)) * 100) / span).min(100) };
            let to_next = next_at.saturating_sub(known_n);
            let arch_title = format!("{} {}", r_jp, sub_lbl);
            let arch_sub = r_sub;
            let rank_obj = serde_json::json!({
                "tier": tier,
                "jp": r_jp,
                "en": r_en,
                "sub": sub_lbl,
                "full_title": arch_title,
                "subtitle": arch_sub,
                "color": r_col,
                "known_count": known_n,
                "cur_floor": cur_floor,
                "next_at": next_at,
                "next_label": next_label,
                "to_next": to_next,
                "pct": pct,
            });

            let mut recent_anime_vec: Vec<(String, String, u64)> = recent_anime_7d
                .into_iter()
                .map(|(aid, (t, s))| {
                    let title = lib_meta.get(&aid).map(|x| x.0.clone()).unwrap_or(t);
                    (aid, title, s)
                })
                .collect();
            recent_anime_vec.sort_by(|a, b| b.2.cmp(&a.2));
            recent_anime_vec.truncate(6);
            let recent_7d_anime: Vec<serde_json::Value> = recent_anime_vec
                .into_iter()
                .map(|(aid, title, secs)| {
                    let has_cov = lib_meta.get(&aid).map(|x| x.1).unwrap_or(false);
                    let thumb = if has_cov { format!("/cover/{}?v=2", aid) } else { String::new() };
                    serde_json::json!({
                        "anime_id": aid,
                        "title": title,
                        "thumb_url": thumb,
                        "secs": secs,
                    })
                })
                .collect();

            serde_json::json!({
                "id": acct.id,
                "username": acct.username,
                "display_name": acct.display_name,
                "avatar_color": acct.avatar_color,
                "avatar_url": acct.avatar_url,
                "background_url": acct.background_url,
                "total_secs": total_secs,
                "today_secs": today_secs,
                "week_secs": week_secs,
                "streak_days": streak,
                "session_count": sess_cnt,
                "avg_session_secs": avg_sess,
                "episodes_completed": eps_completed,
                "known_count": known_n,
                "learning_count": prof.vocab.learning.len(),
                "priority_count": prof.vocab.priority.len(),
                "kanji_known": kanji_cnt,
                "cards_count": cards.len(),
                "anime_secs": anime_secs,
                "yt_secs": yt_secs,
                "peak_hour_utc": peak_hr,
                "rank": rank_obj,
                "archetype_title": arch_title,
                "archetype_sub": arch_sub,
                "daily_7d": daily_7d,
                "race_7d_bins": race_7d_bins,
                "recent_7d_anime": recent_7d_anime,
            })
        };

        let my_cards = load_acct_cards(&me_acct.id);
        let me_summary = summarize_profile(&me_acct, &me_prof, &my_cards);
        let other_list: Vec<serde_json::Value> = other_accts.iter().map(|a| serde_json::json!({
            "id": a.id,
            "username": a.username,
            "display_name": a.display_name,
            "avatar_color": a.avatar_color,
            "avatar_url": a.avatar_url,
        })).collect();

        if let (Some(them_acct), Some(them_prof)) = (them_acct_opt, them_prof_opt) {
            let their_cards = load_acct_cards(&them_acct.id);
            ensure_missing_card_art_async(&state_arc, &me_acct.id, &my_cards);
            ensure_missing_card_art_async(&state_arc, &them_acct.id, &their_cards);
            let them_summary = summarize_profile(&them_acct, &them_prof, &their_cards);

            // Word overlap & flex sets — compare in canonical lemma space (matching PUT /api/vocab!)
            // and unify kana/kanji aliases (e.g. みなさん <-> 皆さん) so clicking any Flex word ALWAYS moves it cleanly!
            let (shared_known, only_me, only_them, shared_learning) = {
                let jm_g = jm_arc.try_lock().ok();
                let jm_ref = jm_g.as_deref().and_then(|o| o.as_ref());
                let norm_set = |raw: &std::collections::BTreeSet<String>| -> std::collections::BTreeSet<String> {
                    let mut out = std::collections::BTreeSet::new();
                    for w in raw {
                        let c = crate::vocab::canonicalize_word_safe(jm_ref, w);
                        if !c.is_empty() {
                            out.insert(c);
                        }
                    }
                    out
                };
                let me_kn = norm_set(&me_prof.vocab.known);
                let th_kn = norm_set(&them_prof.vocab.known);
                let me_lr = norm_set(&me_prof.vocab.learning);
                let th_lr = norm_set(&them_prof.vocab.learning);
                let mut shared_k: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
                let mut only_m: Vec<String> = Vec::new();
                let mut only_t: Vec<String> = Vec::new();
                for w in &th_kn {
                    if me_kn.contains(w) {
                        shared_k.insert(w.clone());
                    } else if let Some(alias) = jm_ref.and_then(|jm| jm.find_known_kanji_alias(w, &me_kn)) {
                        shared_k.insert(alias);
                    } else {
                        only_t.push(w.clone());
                    }
                }
                for w in &me_kn {
                    if shared_k.contains(w) || th_kn.contains(w) {
                        shared_k.insert(w.clone());
                    } else if let Some(alias) = jm_ref.and_then(|jm| jm.find_known_kanji_alias(w, &th_kn)) {
                        shared_k.insert(alias.clone());
                        only_t.retain(|x| x != &alias);
                    } else {
                        only_m.push(w.clone());
                    }
                }
                let shared_l: Vec<String> = me_lr.intersection(&th_lr).cloned().collect();
                (shared_k.into_iter().collect::<Vec<_>>(), only_m, only_t, shared_l)
            };

            let shared_known_count = shared_known.len();
            let only_me_count = only_me.len();
            let only_them_count = only_them.len();
            let shared_learning_count = shared_learning.len();
            let union_cnt = shared_known_count + only_me_count + only_them_count;
            let overlap_pct = if union_cnt > 0 {
                ((shared_known_count as f64 / union_cnt as f64) * 100.0).round() as u32
            } else {
                0
            };

            let my_kanji = extract_kanji_set(&me_prof.vocab.known);
            let their_kanji = extract_kanji_set(&them_prof.vocab.known);
            let kanji_overlap = my_kanji.intersection(&their_kanji).count();

            let (shared_known_rich, only_me_rich, only_them_rich, shared_learning_rich) = {
                let jm_g = jm_arc.try_lock().ok();
                let fr_g = fr_arc.try_lock().ok();
                let jm_ref = jm_g.as_deref().and_then(|o| o.as_ref());
                let fr_ref = fr_g.as_deref().and_then(|o| o.as_ref());
                let me_km = KnowledgeModel::build(&me_prof.vocab);
                let rank_of = |w: &str| -> u32 {
                    fr_ref.and_then(|f| f.jpdb_rank(w)).unwrap_or(u32::MAX)
                };
                let me_pri = &me_prof.vocab.priority;
                let enrich_bucket = |mut words: Vec<String>, sort_by_likely: bool| -> Vec<serde_json::Value> {
                    if sort_by_likely {
                        let mut scored: Vec<(bool, f64, u32, String)> = words
                            .into_iter()
                            .map(|w| {
                                let p = me_km.predict_prob_with_freq(&w, jm_ref, fr_ref);
                                let rk = rank_of(&w);
                                let is_pri = me_pri.contains(&w);
                                (is_pri, p, rk, w)
                            })
                            .collect();
                        // Rank most ought-to-know -> least ought-to-know (already-flagged Priority words pushed to back)
                        scored.sort_by(|a, b| {
                            a.0.cmp(&b.0)
                                .then_with(|| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal))
                                .then_with(|| a.2.cmp(&b.2))
                                .then_with(|| a.3.cmp(&b.3))
                        });
                        return scored
                            .into_iter()
                            .map(|(_, p, rk_raw, w)| {
                                let (reading, meaning) = jm_ref
                                    .and_then(|jm| jm.quick_gloss(&w))
                                    .unwrap_or_default();
                                let rk = if rk_raw == u32::MAX { None } else { Some(rk_raw) };
                                serde_json::json!({
                                    "word": w,
                                    "reading": reading,
                                    "meaning": meaning,
                                    "freq_rank": rk,
                                    "likely": p >= 0.72,
                                    "likely_prob": (p * 100.0).round() as u8,
                                })
                            })
                            .collect();
                    }
                    words.sort_by(|a, b| rank_of(a).cmp(&rank_of(b)).then_with(|| a.cmp(b)));
                    words
                        .into_iter()
                        .map(|w| {
                            let (reading, meaning) = jm_ref
                                .and_then(|jm| jm.quick_gloss(&w))
                                .unwrap_or_default();
                            let rk = fr_ref.and_then(|f| f.jpdb_rank(&w));
                            serde_json::json!({
                                "word": w,
                                "reading": reading,
                                "meaning": meaning,
                                "freq_rank": rk,
                                "likely": false,
                            })
                        })
                        .collect()
                };
                (
                    enrich_bucket(shared_known, false),
                    enrich_bucket(only_me, false),
                    enrich_bucket(only_them, true),
                    enrich_bucket(shared_learning, false),
                )
            };

            let compat_title = if union_cnt == 0 {
                "Fresh Rivalry"
            } else if overlap_pct >= 75 {
                "Lexical Soulmates"
            } else if overlap_pct >= 50 {
                "Synced Immersion Partners"
            } else if overlap_pct >= 25 {
                "Complementary Brains"
            } else {
                "Wildly Different Worlds"
            };

            // Shared media (anime + YouTube channels/videos) — skip deleted demo "example-japanese-stories"!
            // Value: (title, secs, eps, kind, yt_video_id, ep_title)
            let collect_series = |prof: &UserProfile| -> HashMap<String, (String, u64, u32, String, String, String)> {
                let mut m: HashMap<String, (String, u64, u32, String, String, String)> = HashMap::new();
                for h in &prof.history {
                    if h.anime_id.is_empty()
                        || h.anime_id == "example-japanese-stories"
                        || h.anime_title.eq_ignore_ascii_case("Japanese Stories")
                    {
                        continue;
                    }
                    let is_yt = h.anime_id == "yt" || h.anime_id.starts_with("yt-") || h.anime_title.starts_with("YT · ");
                    let key = if is_yt {
                        format!("yt::{}", h.anime_title)
                    } else {
                        h.anime_id.clone()
                    };
                    let e = m.entry(key).or_insert_with(|| (
                        h.anime_title.clone(),
                        0,
                        0,
                        if is_yt { "youtube".to_string() } else { "anime".to_string() },
                        if is_yt { h.episode_id.clone() } else { String::new() },
                        h.episode_title.clone(),
                    ));
                    e.1 += h.duration_secs;
                    if is_yt && e.4.is_empty() && !h.episode_id.is_empty() {
                        e.4 = h.episode_id.clone();
                        e.5 = h.episode_title.clone();
                    }
                }
                for (k, p) in &prof.progress {
                    if let Some((aid, _)) = k.split_once("::").or_else(|| k.split_once('/')) {
                        if aid == "yt" || aid == "example-japanese-stories" { continue; }
                        if p.completions > 0 || p.position_secs > 15.0 {
                            let title = lib_meta.get(aid).map(|x| x.0.clone()).unwrap_or_else(|| aid.to_string());
                            let e = m.entry(aid.to_string()).or_insert_with(|| (title, 0, 0, "anime".to_string(), String::new(), String::new()));
                            e.2 += p.completions.max(if p.position_secs > 15.0 { 1 } else { 0 });
                        }
                    }
                }
                m
            };
            let my_series = collect_series(&me_prof);
            let their_series = collect_series(&them_prof);
            let mut shared_shows: Vec<serde_json::Value> = Vec::new();
            for (key, (t_me, s_me, ep_me, kind, yt_vid_me, ep_title_me)) in &my_series {
                if let Some((_, s_th, ep_th, _, yt_vid_th, ep_title_th)) = their_series.get(key) {
                    if kind == "youtube" {
                        let vid = if !yt_vid_me.is_empty() { yt_vid_me } else { yt_vid_th };
                        let vtitle = if !ep_title_me.is_empty() { ep_title_me } else { ep_title_th };
                        let thumb = if !vid.is_empty() {
                            format!("https://i.ytimg.com/vi/{}/mqdefault.jpg", vid)
                        } else {
                            String::new()
                        };
                        shared_shows.push(serde_json::json!({
                            "anime_id": key,
                            "kind": "youtube",
                            "yt_video_id": vid,
                            "yt_video_title": vtitle,
                            "title": t_me,
                            "has_cover": !thumb.is_empty(),
                            "thumb_url": thumb,
                            "me_secs": s_me,
                            "them_secs": s_th,
                            "me_eps": ep_me,
                            "them_eps": ep_th,
                        }));
                    } else {
                        let (title, has_cov) = lib_meta.get(key).cloned().unwrap_or_else(|| (t_me.clone(), false));
                        let thumb = if has_cov { format!("/cover/{}?v=2", key) } else { String::new() };
                        shared_shows.push(serde_json::json!({
                            "anime_id": key,
                            "kind": "anime",
                            "title": title,
                            "has_cover": has_cov,
                            "thumb_url": thumb,
                            "me_secs": s_me,
                            "them_secs": s_th,
                            "me_eps": ep_me,
                            "them_eps": ep_th,
                        }));
                    }
                }
            }
            shared_shows.sort_by(|a, b| {
                let ta = a["me_secs"].as_u64().unwrap_or(0) + a["them_secs"].as_u64().unwrap_or(0);
                let tb = b["me_secs"].as_u64().unwrap_or(0) + b["them_secs"].as_u64().unwrap_or(0);
                tb.cmp(&ta)
            });

            let ghost_race_profiles: Vec<serde_json::Value> = other_profiles
                .iter()
                .map(|(acc, prof)| {
                    let sum = summarize_profile(acc, prof, &[]);
                    serde_json::json!({
                        "id": sum["id"],
                        "username": sum["username"],
                        "display_name": sum["display_name"],
                        "avatar_color": sum["avatar_color"],
                        "avatar_url": sum["avatar_url"],
                        "week_secs": sum["week_secs"],
                        "known_count": sum["known_count"],
                        "daily_7d": sum["daily_7d"],
                        "race_7d_bins": sum["race_7d_bins"],
                    })
                })
                .collect();

            respond_json(req, 200, &serde_json::json!({
                "me": me_summary,
                "them": them_summary,
                "other_accounts": other_list,
                "ghost_race_profiles": ghost_race_profiles,
                "overlap": {
                    "pct": overlap_pct,
                    "title": compat_title,
                    "shared_known_count": shared_known_count,
                    "only_me_count": only_me_count,
                    "only_them_count": only_them_count,
                    "shared_learning_count": shared_learning_count,
                    "kanji_overlap": kanji_overlap,
                    "shared_known": shared_known_rich,
                    "only_me": only_me_rich,
                    "only_them": only_them_rich,
                    "shared_learning": shared_learning_rich,
                },
                "shared_shows": shared_shows,
                "my_cards": my_cards.into_iter().take(40).collect::<Vec<_>>(),
                "their_cards": their_cards.into_iter().take(40).collect::<Vec<_>>(),
            }));
        } else {
            respond_json(req, 200, &serde_json::json!({
                "me": me_summary,
                "them": null,
                "other_accounts": other_list,
                "my_cards": my_cards.into_iter().take(40).collect::<Vec<_>>(),
                "their_cards": [],
            }));
        }
        return;
    }

    // GET /api/anime/{id}/skip & POST /api/anime/{id}/detect-skip (Acoustic Intro & Outro timestamps!)
    if path_only.starts_with("/api/anime/") && (path_only.ends_with("/skip") || path_only.ends_with("/detect-skip")) {
        let is_detect = path_only.ends_with("/detect-skip");
        let raw_id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches(if is_detect { "/detect-skip" } else { "/skip" });
        let Some(anime_id) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let sdir = state_arc.lock().unwrap().media_root.join(&anime_id);
        if method == Method::Post && is_detect {
            spawn_detect_series_skip(&state_arc, anime_id.clone(), true);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "scanning": true }));
            return;
        }
        if method == Method::Get && !is_detect {
            if let Some(store) = skip::load_series_skip(&sdir) {
                respond_json(req, 200, &store);
            } else {
                spawn_detect_series_skip(&state_arc, anime_id.clone(), false);
                respond_json(req, 200, &serde_json::json!({ "version": 1, "scanning": true, "episodes": {} }));
            }
            return;
        }
    }

    // GET /api/anime/comprehension (Fast cached per-series comprehension % for the 5-Brain Meter across Hero & Shelves!)
    if method == Method::Get && path_only == "/api/anime/comprehension" {
        let (series_jobs, vocab, morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            let mut jobs: Vec<(String, Vec<(String, PathBuf, Option<Vec<(String, u32)>>)>)> = Vec::new();
            for a in &st.library {
                let sdir = st.media_root.join(&a.id);
                let subbed: Vec<(String, PathBuf)> = a
                    .episodes
                    .iter()
                    .filter_map(|e| {
                        let sf = e.subtitle_file.as_ref()?;
                        let p = sdir.join(sf);
                        if p.is_file() { Some((e.id.clone(), p)) } else { None }
                    })
                    .collect();
                if subbed.is_empty() {
                    continue;
                }
                // Pick up to 5 evenly-spaced episodes (or all already-cached episodes) for fast, representative coverage
                let mut picked_indices: Vec<usize> = Vec::new();
                let n = subbed.len();
                let max_sample = 5usize.min(n);
                for s in 0..max_sample {
                    let idx = if max_sample <= 1 { 0 } else { (s * (n - 1)) / (max_sample - 1) };
                    if !picked_indices.contains(&idx) {
                        picked_indices.push(idx);
                    }
                }
                // Also include any extra episodes already hot in cache at zero cost
                for (i, (eid, _)) in subbed.iter().enumerate() {
                    let ck = format!("{}::{}", a.id, eid);
                    if st.ep_lemma_cache.contains_key(&ck) && !picked_indices.contains(&i) {
                        picked_indices.push(i);
                    }
                }
                let ep_items = picked_indices
                    .into_iter()
                    .map(|i| {
                        let (eid, p) = &subbed[i];
                        let ck = format!("{}::{}", a.id, eid);
                        (eid.clone(), p.clone(), st.ep_lemma_cache.get(&ck).cloned())
                    })
                    .collect();
                jobs.push((a.id.clone(), ep_items));
            }
            (
                jobs,
                st.get_profile_live(&caller_acct_id).vocab,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };

        let mut new_cache_entries: Vec<(String, Vec<(String, u32)>)> = Vec::new();
        let mut out_map = serde_json::Map::new();

        for (aid, ep_items) in series_jobs {
            let mut series_counts: HashMap<String, u32> = HashMap::new();
            let mut sampled = 0u32;
            for (eid, spath, cached_opt) in ep_items {
                let counts: Vec<(String, u32)> = if let Some(c) = cached_opt {
                    c
                } else {
                    let mut map: HashMap<String, u32> = HashMap::new();
                    if let Ok(cues) = subs::load_subtitles(&spath) {
                        let mp_g = morph_arc.lock().unwrap();
                        let jm_g = jmdict_arc.lock().unwrap();
                        let nm_g = jmnedict_arc.lock().unwrap();
                        if let Some(ref mp) = *mp_g {
                            for cue in &cues {
                                for tk in mp.tokenize_line_full(&cue.text, jm_g.as_ref(), nm_g.as_ref(), None) {
                                    if tk.content && !tk.ignore && !tk.lemma.is_empty() {
                                        *map.entry(tk.lemma).or_insert(0) += 1;
                                    }
                                }
                            }
                        }
                    }
                    let vec: Vec<(String, u32)> = map.into_iter().collect();
                    new_cache_entries.push((format!("{}::{}", aid, eid), vec.clone()));
                    vec
                };
                if !counts.is_empty() {
                    sampled += 1;
                    for (w, cnt) in counts {
                        *series_counts.entry(w).or_insert(0) += cnt;
                    }
                }
            }
            let mut total_toks: u64 = 0;
            let mut known_toks: u64 = 0;
            let mut known_uniq: u32 = 0;
            let total_uniq = series_counts.len() as u32;
            let jm_g = jmdict_arc.lock().unwrap();
            for (w, cnt) in &series_counts {
                let c = *cnt as u64;
                total_toks += c;
                let is_kn = vocab.known.contains(w)
                    || vocab.ignored.contains(w)
                    || jm_g
                        .as_ref()
                        .and_then(|jm| jm.find_known_kanji_alias(w, &vocab.known))
                        .is_some();
                if is_kn {
                    known_toks += c;
                    known_uniq += 1;
                }
            }
            if total_toks > 0 {
                let pct = ((known_toks as f64 / total_toks as f64) * 100.0).round() as u32;
                out_map.insert(aid, serde_json::json!({
                    "pct": pct.min(100),
                    "known_uniq": known_uniq,
                    "total_uniq": total_uniq,
                    "sampled_eps": sampled,
                }));
            }
        }

        if !new_cache_entries.is_empty() {
            let mut st = state_arc.lock().unwrap();
            for (k, v) in new_cache_entries {
                st.ep_lemma_cache.insert(k, v);
            }
        }

        respond_json(req, 200, &serde_json::json!({ "series": out_map }));
        return;
    }

    // GET /api/anime/{id}/episode-comprehension (Cached fast per-episode comprehension % for thumbnail badges!)
    if method == Method::Get
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/episode-comprehension")
    {
        let raw_id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/episode-comprehension");
        let Some(anime_id) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let (ep_subs, cached_lemmas, vocab, morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            let sdir = st.media_root.join(&anime_id);
            let eps: Vec<(String, PathBuf)> = st.library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| {
                    a.episodes
                        .iter()
                        .filter_map(|e| {
                            let sf = e.subtitle_file.as_ref()?;
                            let p = sdir.join(sf);
                            if p.is_file() { Some((e.id.clone(), p)) } else { None }
                        })
                        .collect()
                })
                .unwrap_or_default();
            let mut cached = HashMap::new();
            for (eid, _) in &eps {
                let ck = format!("{}::{}", anime_id, eid);
                if let Some(v) = st.ep_lemma_cache.get(&ck) {
                    cached.insert(eid.clone(), v.clone());
                }
            }
            (
                eps,
                cached,
                st.get_profile_live(&caller_acct_id).vocab,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };

        let mut new_cache_entries: Vec<(String, Vec<(String, u32)>)> = Vec::new();
        let mut ep_stats = serde_json::Map::new();

        for (eid, spath) in ep_subs {
            let counts: Vec<(String, u32)> = if let Some(c) = cached_lemmas.get(&eid) {
                c.clone()
            } else {
                let mut map: HashMap<String, u32> = HashMap::new();
                if let Ok(cues) = subs::load_subtitles(&spath) {
                    let mp_g = morph_arc.lock().unwrap();
                    let jm_g = jmdict_arc.lock().unwrap();
                    let nm_g = jmnedict_arc.lock().unwrap();
                    if let Some(ref mp) = *mp_g {
                        for cue in &cues {
                            for tk in mp.tokenize_line_full(&cue.text, jm_g.as_ref(), nm_g.as_ref(), None) {
                                if tk.content && !tk.ignore && !tk.lemma.is_empty() {
                                    *map.entry(tk.lemma).or_insert(0) += 1;
                                }
                            }
                        }
                    }
                }
                let vec: Vec<(String, u32)> = map.into_iter().collect();
                new_cache_entries.push((format!("{}::{}", anime_id, eid), vec.clone()));
                vec
            };

            let mut total_toks: u32 = 0;
            let mut known_toks: u32 = 0;
            let mut unk_uniq: u32 = 0;
            for (w, cnt) in &counts {
                total_toks += *cnt;
                if vocab.known.contains(w) || vocab.ignored.contains(w) {
                    known_toks += *cnt;
                } else {
                    unk_uniq += 1;
                }
            }
            if total_toks > 0 {
                let pct = ((known_toks as f64 / total_toks as f64) * 100.0).round() as u32;
                ep_stats.insert(eid, serde_json::json!({
                    "pct": pct,
                    "known_tokens": known_toks,
                    "total_tokens": total_toks,
                    "unknown_unique": unk_uniq,
                }));
            }
        }

        if !new_cache_entries.is_empty() {
            let mut st = state_arc.lock().unwrap();
            for (k, v) in new_cache_entries {
                st.ep_lemma_cache.insert(k, v);
            }
        }

        respond_json(req, 200, &serde_json::json!({
            "anime_id": anime_id,
            "episodes": ep_stats,
        }));
        return;
    }

    // FEEDBACK BIN: GET / POST / PUT / DELETE /api/feedback (persisted in data/feedback.json)
    if path_only == "/api/feedback" || path_only.starts_with("/api/feedback/") {
        let (fb_file, cur_id, author_name, username) = {
            let st = state_arc.lock().unwrap();
            let target_id = req_acct
                .as_deref()
                .filter(|id| st.accounts.accounts.iter().any(|a| a.id == *id))
                .unwrap_or("default");
            let acc = st.accounts.accounts.iter().find(|a| a.id == target_id);
            (
                st.app_root.join("data").join("feedback.json"),
                target_id.to_string(),
                acc.map(|a| a.display_name.clone()).unwrap_or_else(|| "Guest".to_string()),
                acc.map(|a| a.username.clone()).unwrap_or_else(|| "guest".to_string()),
            )
        };
        let load_items = |p: &Path| -> Vec<serde_json::Value> {
            fs::read_to_string(p)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        };
        let save_items = |p: &Path, items: &[serde_json::Value]| {
            if let Ok(json) = serde_json::to_string_pretty(items) {
                let tmp = p.with_extension("json.tmp");
                if fs::write(&tmp, &json).is_ok() {
                    let _ = fs::rename(&tmp, p);
                } else {
                    let _ = fs::write(p, &json);
                }
            }
        };
        let filter_for_user = |items: Vec<serde_json::Value>| -> Vec<serde_json::Value> {
            if cur_id == "default" {
                items
            } else {
                items
                    .into_iter()
                    .filter(|it| it["account_id"].as_str() == Some(cur_id.as_str()))
                    .collect()
            }
        };

        if method == Method::Get && path_only == "/api/feedback" {
            let items = filter_for_user(load_items(&fb_file));
            respond_json(req, 200, &serde_json::json!({ "items": items, "is_admin": cur_id == "default" }));
            return;
        }
        if method == Method::Post && path_only == "/api/feedback" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let text = v["text"].as_str().unwrap_or("").trim().to_string();
            if text.is_empty() {
                return respond_err(req, 400, "Write a note first");
            }
            let category = match v["category"].as_str().unwrap_or("bug") {
                "idea" => "idea",
                "note" => "note",
                _ => "bug",
            };
            let page = v["page"].as_str().unwrap_or("").trim().chars().take(120).collect::<String>();
            let item = serde_json::json!({
                "id": format!("fb-{}", timeutil::now_unix_millis()),
                "account_id": cur_id,
                "author_name": author_name,
                "username": username,
                "category": category,
                "text": text.chars().take(2000).collect::<String>(),
                "page": page,
                "created_at": timeutil::now_utc_rfc3339(),
                "resolved": false,
            });
            let mut items = load_items(&fb_file);
            items.insert(0, item.clone());
            save_items(&fb_file, &items);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "item": item, "items": filter_for_user(items) }));
            return;
        }
        if method == Method::Put && path_only.starts_with("/api/feedback/") {
            let fid = path_only["/api/feedback/".len()..].trim();
            let mut items = load_items(&fb_file);
            for it in &mut items {
                if it["id"].as_str() == Some(fid) {
                    let next = !it["resolved"].as_bool().unwrap_or(false);
                    it["resolved"] = serde_json::Value::Bool(next);
                }
            }
            save_items(&fb_file, &items);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "items": filter_for_user(items) }));
            return;
        }
        if method == Method::Delete && path_only.starts_with("/api/feedback/") {
            let fid = path_only["/api/feedback/".len()..].trim();
            let mut items = load_items(&fb_file);
            items.retain(|it| {
                if it["id"].as_str() != Some(fid) {
                    return true;
                }
                !(cur_id == "default" || it["account_id"].as_str() == Some(cur_id.as_str()))
            });
            save_items(&fb_file, &items);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "items": filter_for_user(items) }));
            return;
        }
    }

    // POST /api/rescan
    if method == Method::Post && path_only == "/api/rescan" {
        let library = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            st.library.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "library": library }));
        return;
    }

    // POST /api/open-media-root
    if method == Method::Post && path_only == "/api/open-media-root" {
        let root = { state_arc.lock().unwrap().media_root.clone() };
        let _ = fs::create_dir_all(&root);
        let _ = Command::new("explorer.exe").arg(&root).spawn();
        respond_json(
            req,
            200,
            &serde_json::json!({ "opened": root.to_string_lossy() }),
        );
        return;
    }

    // POST /api/anime (create new anime folder)
    if method == Method::Post && path_only == "/api/anime" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: CreateAnimeReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        if parsed.title.trim().is_empty() {
            return respond_err(req, 400, "Anime title is required");
        }
        let id = slugify(&parsed.title);
        let library = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            crate::library::unmark_anime_deleted(&st.media_root, &id);
            let folder = st.media_root.join(&id);
            let _ = fs::create_dir_all(&folder);
            if !st.data.custom_anime.iter().any(|a| a.id == id) {
                st.data.custom_anime.push(CustomAnimeMeta {
                    id: id.clone(),
                    title: parsed.title.trim().to_string(),
                    jp_title: parsed.jp_title.trim().to_string(),
                    subtitle: if parsed.subtitle.trim().is_empty() {
                        "Local Anime Folder · Drop MP3s here".into()
                    } else {
                        parsed.subtitle.trim().to_string()
                    },
                    accent: if parsed.accent.trim().is_empty() {
                        "#EE4766".into()
                    } else {
                        parsed.accent.trim().to_string()
                    },
                });
                st.save();
            }
            st.rescan();
            st.library.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "id": id, "library": library }));
        return;
    }

    // POST /api/anime/{id}/whisper (run local Whisper across episodes missing subtitles in this series)
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/whisper")
    {
        let raw_id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/whisper");
        let Some(anime_id) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let (whisper_opt, missing_eps) = {
            let st = state_arc.lock().unwrap();
            let r2_u = if !st.host_cloud_sync_url.trim().is_empty() {
                st.host_cloud_sync_url.trim().to_string()
            } else {
                st.data.config.cloud_sync_url.trim().to_string()
            };
            let r2_sec = st.cloud_sync_secret.trim().to_string();
            let eps: Vec<(PathBuf, Option<String>)> = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|s| {
                    s.episodes
                        .iter()
                        .filter(|e| e.available && !e.has_subtitles)
                        .filter_map(|e| {
                            let f = e.filename.as_ref()?;
                            let p = st.media_root.join(&anime_id).join(f);
                            let r2 = if !p.is_file() && !r2_u.is_empty() {
                                let sid = st.resolve_r2_series_id(&anime_id, f);
                                Some(cloud_sync::remote_stream_url(&r2_u, &r2_sec, &sid, f))
                            } else {
                                None
                            };
                            if p.is_file() || r2.is_some() { Some((p, r2)) } else { None }
                        })
                        .collect()
                })
                .unwrap_or_default();
            (st.find_whisper(), eps)
        };
        let Some((w_exe, w_model)) = whisper_opt else {
            return respond_err(req, 400, "Whisper CLI / model not available on host");
        };
        if missing_eps.is_empty() {
            return respond_json(
                req,
                200,
                &serde_json::json!({ "ok": true, "queued": 0, "message": "All episodes already have subtitles" }),
            );
        }
        let queued = missing_eps.len();
        set_ingest_job(
            &state_arc,
            &anime_id,
            "timing",
            &format!("Whisper timing subtitles (0/{})…", queued),
            10,
        );
        let st_clone = Arc::clone(&state_arc);
        let aid_clone = anime_id.clone();
        thread::spawn(move || {
            for (idx, (mp, r2_opt)) in missing_eps.into_iter().enumerate() {
                let pct = 10 + (((idx + 1) * 85) / queued.max(1)) as u8;
                set_ingest_job(
                    &st_clone,
                    &aid_clone,
                    "timing",
                    &format!("Whisper timing subtitles ({}/{})…", idx + 1, queued),
                    pct.min(95),
                );
                if run_whisper_for_file(&w_exe, &w_model, &mp, r2_opt.as_deref()).is_ok() {
                    st_clone.lock().unwrap().rescan();
                }
            }
            clear_ingest_job(&st_clone, &aid_clone);
        });
        let ingest_jobs = state_arc.lock().unwrap().ingest_jobs.clone();
        respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "queued": queued, "ingest_jobs": ingest_jobs }),
        );
        return;
    }

    // POST /api/anime/{id}/open-folder
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/open-folder")
    {
        let id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/open-folder");
        let Some(anime_id) = safe_segment(id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let folder = { state_arc.lock().unwrap().media_root.join(&anime_id) };
        let _ = fs::create_dir_all(&folder);
        #[cfg(target_os = "macos")]
        let _ = Command::new("open").arg(&folder).spawn();
        #[cfg(target_os = "windows")]
        let _ = Command::new("explorer.exe").arg(&folder).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let _ = Command::new("xdg-open").arg(&folder).spawn();
        respond_json(
            req,
            200,
            &serde_json::json!({ "opened": folder.to_string_lossy() }),
        );
        return;
    }

    // DELETE /api/anime/{id}/episode/{ep_id} (permanently delete a single episode's media & subtitle files)
    if method == Method::Delete
        && path_only.starts_with("/api/anime/")
        && path_only.contains("/episode/")
    {
        let rest = path_only.trim_start_matches("/api/anime/");
        if let Some((raw_aid, raw_eid)) = rest.split_once("/episode/") {
            let Some(anime_id) = safe_segment(raw_aid) else {
                return respond_err(req, 400, "Invalid anime id");
            };
            let ep_id = percent_decode_str(raw_eid)
                .decode_utf8()
                .map(|c| c.into_owned())
                .unwrap_or_else(|_| raw_eid.to_string());
            let (library, progress) = {
                let mut st = state_arc.lock().unwrap();
                let folder = st.media_root.join(&anime_id);
                if let Some(series) = st.library.iter().find(|a| a.id == anime_id) {
                    if let Some(ep) = series.episodes.iter().find(|e| e.id == ep_id) {
                        if let Some(fname) = &ep.filename {
                            if let Some(safe) = safe_segment(fname) {
                                let _ = fs::remove_file(folder.join(safe));
                            }
                        }
                        if let Some(sname) = &ep.subtitle_file {
                            if let Some(safe) = safe_segment(sname) {
                                let _ = fs::remove_file(folder.join(safe));
                            }
                        }
                    }
                }
                let pkey = format!("{}::{}", anime_id, ep_id);
                st.data.progress.remove(&pkey);
                for pl in &mut st.data.playlists {
                    pl.items
                        .retain(|it| !(it.anime_id == anime_id && it.episode_id == ep_id));
                }
                st.save();
                st.rescan();
                (st.library.clone(), st.data.progress.clone())
            };
            respond_json(
                req,
                200,
                &serde_json::json!({ "ok": true, "library": library, "progress": progress }),
            );
            return;
        }
    }

    // DELETE /api/anime/{id} (permanently delete an anime series, its local folder, & prevent built-in resurrection)
    if method == Method::Delete && path_only.starts_with("/api/anime/") {
        let raw_id = path_only.trim_start_matches("/api/anime/");
        let Some(anime_id) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let (library, playlists, progress) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let folder = st.media_root.join(&anime_id);
            if folder.exists() && folder.is_dir() {
                let _ = fs::remove_dir_all(&folder);
            }
            crate::library::mark_anime_deleted(&st.media_root, &anime_id);
            st.data.custom_anime.retain(|a| a.id != anime_id);
            let prefix = format!("{}::", anime_id);
            st.data.progress.retain(|k, _| !k.starts_with(&prefix));
            for pl in &mut st.data.playlists {
                pl.items.retain(|it| it.anime_id != anime_id);
            }
            st.save();
            st.rescan();
            (
                st.library.clone(),
                st.data.playlists.clone(),
                st.data.progress.clone(),
            )
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "deleted": anime_id,
                "library": library,
                "playlists": playlists,
                "progress": progress
            }),
        );
        return;
    }

    // POST /api/upload/bulk-item (bulk MP3 upload with auto-route + auto-sort)
    if method == Method::Post && path_only == "/api/upload/bulk-item" {
        let header_val = |name: &'static str| -> String {
            req.headers()
                .iter()
                .find(|h| h.field.equiv(name))
                .map(|h| h.value.as_str().to_string())
                .unwrap_or_default()
        };
        let raw_name = header_val("X-Filename");
        let Some(filename) = safe_segment(&raw_name) else {
            return respond_err(req, 400, "Missing or invalid X-Filename header");
        };
        let rel_path = percent_decode_str(&header_val("X-RelPath"))
            .decode_utf8()
            .map(|c| c.into_owned())
            .unwrap_or_default();
        let target_hdr = header_val("X-Target-Anime");
        let skip_rescan = header_val("X-Skip-Rescan") == "1";

        let mut bytes = Vec::new();
        if let Err(e) = req.as_reader().read_to_end(&mut bytes) {
            return respond_err(req, 400, &format!("Upload read failed: {}", e));
        }

        let (resolved_anime_id, anime_title, library_opt) = {
            let mut st = state_arc.lock().unwrap();
            let anime_id = if !target_hdr.is_empty() && target_hdr != "auto" {
                safe_segment(&target_hdr).unwrap_or_else(|| "my-hero-academia".into())
            } else if let Some(detected) =
                detect_anime_for_file(&filename, &rel_path, &st.library)
            {
                detected
            } else if let Some(first_dir) = rel_path
                .split(['/', '\\'])
                .find(|s| !s.trim().is_empty() && *s != filename)
            {
                // Auto-create anime folder named after the dropped parent folder
                let slug = slugify(first_dir);
                if !st.library.iter().any(|a| a.id == slug)
                    && !st.data.custom_anime.iter().any(|a| a.id == slug)
                {
                    st.data.custom_anime.push(CustomAnimeMeta {
                        id: slug.clone(),
                        title: first_dir.trim().to_string(),
                        jp_title: String::new(),
                        subtitle: "Imported Folder".into(),
                        accent: "#B49DE0".into(),
                    });
                    st.save();
                }
                slug
            } else {
                // Default fallback to first non-example anime or custom unsorted folder
                "my-hero-academia".into()
            };

            let dir = st.media_root.join(&anime_id);
            let _ = fs::create_dir_all(&dir);
            let target = dir.join(&filename);
            if let Err(e) = fs::write(&target, &bytes) {
                return respond_err(req, 500, &format!("Failed writing file: {}", e));
            }
            if !skip_rescan {
                st.rescan();
            }
            let title = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone())
                .unwrap_or_else(|| anime_id.clone());
            let lib = if skip_rescan {
                None
            } else {
                Some(st.library.clone())
            };
            (anime_id, title, lib)
        };

        if !skip_rescan && crate::library::is_audio_file(Path::new(&filename)) {
            spawn_auto_match_subtitles(&state_arc, resolved_anime_id.clone());
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "saved": filename,
                "anime_id": resolved_anime_id,
                "anime_title": anime_title,
                "bytes": bytes.len(),
                "library": library_opt,
            }),
        );
        return;
    }

    // POST /api/anime/{id}/upload (upload MP3 or cover file straight to disk)
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/upload")
    {
        let id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/upload");
        let Some(anime_id) = safe_segment(id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let raw_name = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Filename"))
            .map(|h| h.value.as_str().to_string())
            .unwrap_or_default();
        let Some(filename) = safe_segment(&raw_name) else {
            return respond_err(req, 400, "Missing or invalid X-Filename header");
        };
        let mut bytes = Vec::new();
        if let Err(e) = req.as_reader().read_to_end(&mut bytes) {
            return respond_err(req, 400, &format!("Upload read failed: {}", e));
        }
        let target = {
            let st = state_arc.lock().unwrap();
            let dir = st.media_root.join(&anime_id);
            let _ = fs::create_dir_all(&dir);
            dir.join(&filename)
        };
        if let Err(e) = fs::write(&target, &bytes) {
            return respond_err(req, 500, &format!("Failed writing file: {}", e));
        }
        let library = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            st.library.clone()
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "saved": filename, "bytes": bytes.len(), "library": library }),
        );
        return;
    }

    // POST /api/playlists (create)
    if method == Method::Post && path_only == "/api/playlists" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: PlaylistReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        if parsed.name.trim().is_empty() {
            return respond_err(req, 400, "Playlist name is required");
        }
        let pl = Playlist {
            id: format!("pl-{}", timeutil::now_unix_millis()),
            name: parsed.name.trim().to_string(),
            description: parsed.description.trim().to_string(),
            items: parsed.items,
        };
        let playlists = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.data.playlists.push(pl.clone());
            st.save();
            st.data.playlists.clone()
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "playlist": pl, "playlists": playlists }),
        );
        return;
    }

    // PUT /api/playlists/{id}
    if method == Method::Put && path_only.starts_with("/api/playlists/") {
        let id = path_only.trim_start_matches("/api/playlists/");
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: PlaylistReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let playlists = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let Some(pl) = st.data.playlists.iter_mut().find(|p| p.id == id) else {
                return respond_err(req, 404, "Playlist not found");
            };
            if !parsed.name.trim().is_empty() {
                pl.name = parsed.name.trim().to_string();
            }
            pl.description = parsed.description.trim().to_string();
            pl.items = parsed.items;
            st.save();
            st.data.playlists.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "playlists": playlists }));
        return;
    }

    // DELETE /api/playlists/{id}
    if method == Method::Delete && path_only.starts_with("/api/playlists/") {
        let id = path_only.trim_start_matches("/api/playlists/");
        let playlists = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.data.playlists.retain(|p| p.id != id);
            st.save();
            st.data.playlists.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "playlists": playlists }));
        return;
    }

    // POST /api/session/start
    if method == Method::Post && path_only == "/api/session/start" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: SessionStartReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };

        // Close any previous active session cleanly first (strictly scoped to caller_acct_id!)
        let _ = stop_active_session_internal(&state_arc, Some(&caller_acct_id), None);

        let (anime_title, episode_title, playlist_name, cfg) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            if parsed.anime_id == "yt" {
                let yt_vid = st.youtube.videos.iter().find(|v| v.id == parsed.episode_id);
                let feed_vid = st
                    .yt_cat_cache
                    .values()
                    .flat_map(|(list, _)| list.iter())
                    .find(|v| v.id == parsed.episode_id);
                let ch = yt_vid
                    .map(|v| v.channel.as_str())
                    .filter(|s| !s.is_empty())
                    .or_else(|| feed_vid.map(|v| v.channel.as_str()).filter(|s| !s.is_empty()))
                    .unwrap_or("YouTube");
                let title = yt_vid
                    .map(|v| v.title.clone())
                    .or_else(|| feed_vid.map(|v| v.title.clone()))
                    .unwrap_or_else(|| parsed.episode_id.clone());
                (
                    format!("YT · {}", ch),
                    title,
                    None,
                    st.data.config.clone(),
                )
            } else {
                let anime = st.library.iter().find(|a| a.id == parsed.anime_id);
                let anime_title = anime
                    .map(|a| a.title.clone())
                    .unwrap_or_else(|| parsed.anime_id.clone());
                let episode_title = anime
                    .and_then(|a| a.episodes.iter().find(|e| e.id == parsed.episode_id))
                    .map(|e| format!("Ep {:02}: {}", e.number, e.title))
                    .unwrap_or_else(|| parsed.episode_id.clone());
                let playlist_name = parsed.playlist_id.as_ref().and_then(|pid| {
                    st.data
                        .playlists
                        .iter()
                        .find(|p| &p.id == pid)
                        .map(|p| p.name.clone())
                });
                (anime_title, episode_title, playlist_name, st.data.config.clone())
            }
        };

        let started_at = timeutil::now_utc_rfc3339();
        let toggl_wid = cfg.toggl_workspace_id;

        // Airgapped: NEVER call Toggl API on play/pause! Sessions accumulate locally and
        // batch-commit on the 15-minute cycle or when closing the app.
        let session = ActiveSession {
            id: format!("ses-{}", timeutil::now_unix_millis()),
            anime_id: parsed.anime_id,
            anime_title,
            episode_id: parsed.episode_id,
            episode_title,
            playlist_id: parsed.playlist_id,
            playlist_name,
            started_at,
            toggl_entry_id: None,
            toggl_workspace_id: toggl_wid,
            toggl_live: false,
            toggl_error: None,
            words_looked_up: 0,
            words_marked_known: 0,
            looked_up_words: Vec::new(),
            learning_words: Vec::new(),
            known_words: Vec::new(),
        };

        let (history, stats) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.active_session = Some(session.clone());
            (st.data.history.clone(), st.compute_stats())
        };

        respond_json(
            req,
            200,
            &serde_json::json!({
                "active_session": session,
                "history": history,
                "stats": stats,
            }),
        );
        return;
    }

    // POST /api/session/stop (also supports live periodic checkpoint=true without clearing active_session!)
    if method == Method::Post && path_only == "/api/session/stop" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: SessionStopReq = serde_json::from_str(&body).unwrap_or_default();
        let logged = stop_active_session_internal(&state_arc, Some(&caller_acct_id), Some(&parsed));
        let (history, stats, active_sess) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            (st.data.history.clone(), st.compute_stats(), st.active_session.clone())
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "logged": logged,
                "active_session": active_sess,
                "history": history,
                "stats": stats,
            }),
        );
        return;
    }

    // POST /api/history/{id}/sync-toggl
    if method == Method::Post
        && path_only.starts_with("/api/history/")
        && path_only.ends_with("/sync-toggl")
    {
        let id = path_only
            .trim_start_matches("/api/history/")
            .trim_end_matches("/sync-toggl");
        let (entry_opt, cfg) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let e = st.data.history.iter().find(|h| h.id == id).cloned();
            (e, st.data.config.clone())
        };
        let Some(entry) = entry_opt else {
            return respond_err(req, 404, "History entry not found");
        };
        if cfg.toggl_api_token.trim().is_empty() {
            return respond_err(req, 400, "Add your Toggl API token in Settings first.");
        }
        let Some(wid) = cfg.toggl_workspace_id else {
            return respond_err(req, 400, "Select a Toggl workspace in Settings first.");
        };

        let desc = build_toggl_description(&cfg, &entry.anime_title, &entry.episode_title);
        let tags = build_toggl_tags(&cfg, &entry.anime_title);
        match toggl::create_completed_entry(
            &cfg.toggl_api_token,
            wid,
            cfg.toggl_project_id,
            &desc,
            &tags,
            &entry.started_at,
            &entry.ended_at,
            entry.duration_secs,
        ) {
            Ok(eid) => {
                let history = {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&caller_acct_id);
                    if let Some(h) = st.data.history.iter_mut().find(|h| h.id == id) {
                        h.toggl_entry_id = Some(eid);
                        h.toggl_synced = true;
                        h.toggl_error = None;
                    }
                    st.save();
                    st.data.history.clone()
                };
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "synced": true, "toggl_entry_id": eid, "history": history }),
                );
            }
            Err(e) => {
                {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&caller_acct_id);
                    if let Some(h) = st.data.history.iter_mut().find(|h| h.id == id) {
                        h.toggl_error = Some(e.clone());
                    }
                    st.save();
                }
                respond_err(req, 502, &e);
            }
        }
        return;
    }

    // DELETE /api/history/{id}
    if method == Method::Delete && path_only.starts_with("/api/history/") {
        let id = path_only.trim_start_matches("/api/history/");
        let (history, stats) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.data.history.retain(|h| h.id != id);
            st.save();
            (st.data.history.clone(), st.compute_stats())
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "history": history, "stats": stats }),
        );
        return;
    }

    // PUT /api/config
    if method == Method::Put && path_only == "/api/config" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let upd: ConfigUpdateReq = match serde_json::from_str(&body) {
            Ok(u) => u,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let pub_cfg = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let mut new_host_gem: Option<String> = None;
            {
                let c = &mut st.data.config;
                if upd.clear_toggl_token {
                    c.toggl_api_token.clear();
                } else if let Some(tok) = upd.toggl_api_token {
                    if !tok.trim().is_empty() {
                        c.toggl_api_token = tok.trim().to_string();
                    }
                }
                if let Some(gkey) = upd.gemini_api_key {
                    if !gkey.trim().is_empty() {
                        let clean = gkey.trim().to_string();
                        c.gemini_api_key = clean.clone();
                        new_host_gem = Some(clean);
                    }
                }
                if let Some(tm) = upd.tracking_mode {
                    c.tracking_mode = if tm == "toggl" { "toggl".into() } else { "builtin".into() };
                }
                if let Some(ob) = upd.onboarded {
                    c.onboarded = ob;
                }
                if let Some(prefs) = upd.prefs {
                    c.prefs = prefs;
                }
            }
            if let Some(clean) = new_host_gem {
                st.host_gemini_api_key = clean;
            }
            let c = &mut st.data.config;
            if let Some(wid) = upd.toggl_workspace_id {
                c.toggl_workspace_id = Some(wid);
            }
            if let Some(wn) = upd.toggl_workspace_name {
                c.toggl_workspace_name = wn;
            }
            if upd.clear_toggl_project {
                c.toggl_project_id = None;
                c.toggl_project_name.clear();
            } else if let Some(pid) = upd.toggl_project_id {
                c.toggl_project_id = Some(pid);
            }
            if let Some(pn) = upd.toggl_project_name {
                c.toggl_project_name = pn;
            }
            if let Some(tags) = upd.toggl_tags {
                c.toggl_tags = tags;
            }
            if let Some(ta) = upd.toggl_tag_anime {
                c.toggl_tag_anime = ta;
            }
            if let Some(auto) = upd.toggl_auto_sync {
                c.toggl_auto_sync = auto;
            }
            if let Some(min_s) = upd.toggl_min_seconds {
                c.toggl_min_seconds = min_s.min(600);
            }
            if let Some(tpl) = upd.description_template {
                c.description_template = tpl;
            }
            if let Some(goal) = upd.daily_goal_minutes {
                c.daily_goal_minutes = goal.clamp(5, 720);
            }
            if let Some(curl) = upd.cloud_sync_url {
                let clean = curl.trim().trim_end_matches('/').to_string();
                c.cloud_sync_url = clean.clone();
                if !clean.is_empty() {
                    st.host_cloud_sync_url = clean;
                }
            }
            if let Some(csec) = upd.cloud_sync_secret {
                if !csec.trim().is_empty() {
                    st.cloud_sync_secret = csec.trim().to_string();
                }
            }
            if let Some(tabs) = upd.yt_tabs {
                st.data.config.yt_tabs = tabs;
            }
            if let Some(mut anki_cfg) = upd.anki {
                if anki_cfg.url.trim().is_empty() {
                    anki_cfg.url = "http://127.0.0.1:8765".to_string();
                } else {
                    anki_cfg.url = anki_cfg.url.trim().trim_end_matches('/').to_string();
                }
                if anki_cfg.deck.trim().is_empty() {
                    anki_cfg.deck = "Sango::Mining".to_string();
                }
                if anki_cfg.note_type.trim().is_empty() {
                    anki_cfg.note_type = "Sango Mining".to_string();
                }
                if anki_cfg.maturity_days == 0 {
                    anki_cfg.maturity_days = 21;
                } else {
                    anki_cfg.maturity_days = anki_cfg.maturity_days.clamp(1, 365);
                }
                st.data.config.anki = anki_cfg;
            }
            st.save();
            st.public_config()
        };
        respond_json(req, 200, &serde_json::json!({ "config": pub_cfg }));
        return;
    }

    // Helper: extract personalization context from SharedState (recent YT watches, custom tabs, priority/learning words, watched set)
    let collect_yt_ctx = |st: &SharedState| {
        let mut recent_ids: Vec<String> = Vec::new();
        let mut seen_recent: std::collections::HashSet<String> = std::collections::HashSet::new();
        for h in st.data.history.iter().rev() {
            if h.anime_id == "yt" && youtube::is_valid_yt_id(&h.episode_id) && seen_recent.insert(h.episode_id.clone()) {
                recent_ids.push(h.episode_id.clone());
                if recent_ids.len() >= 8 {
                    break;
                }
            }
        }
        for v in st.youtube.videos.iter().rev() {
            if youtube::is_valid_yt_id(&v.id) && seen_recent.insert(v.id.clone()) {
                recent_ids.push(v.id.clone());
                if recent_ids.len() >= 10 {
                    break;
                }
            }
        }
        let tab_queries: Vec<String> = st
            .data
            .config
            .yt_tabs
            .iter()
            .map(|t| t.query.clone())
            .collect();
        let mut pri_words: Vec<String> = st.vocab.priority.iter().cloned().collect();
        for w in &st.vocab.learning {
            if !pri_words.contains(w) {
                pri_words.push(w.clone());
            }
        }
        let mut watched_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
        for (k, pr) in &st.data.progress {
            if let Some(vid) = k.strip_prefix("yt/") {
                if pr.completions > 0 || (pr.duration_secs > 30.0 && pr.position_secs / pr.duration_secs > 0.65) {
                    watched_ids.insert(vid.to_string());
                }
            }
        }
        (recent_ids, tab_queries, pri_words, watched_ids)
    };

    // GET /api/yt/feed?cat=foryou&wave=0&refresh=1 (Hybrid Japanese YouTube Breadth & Depth Engine)
    if method == Method::Get && path_only == "/api/yt/feed" {
        let mut force_refresh = false;
        let mut cat = "foryou".to_string();
        let mut wave: usize = 0;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                match k {
                    "refresh" if v == "1" || v == "true" => force_refresh = true,
                    "cat" if !v.is_empty() => {
                        if let Ok(dec) = percent_decode_str(v).decode_utf8() {
                            cat = dec.to_string();
                        }
                    }
                    "wave" => {
                        if let Ok(n) = v.parse::<usize>() {
                            wave = n;
                        }
                    }
                    _ => {}
                }
            }
        }

        let now = oauth::now_unix_secs();
        let (
            cached_opt,
            recent_ids,
            tab_queries,
            pri_words,
            watched_ids,
            sub_channel_ids,
            blocked_channels,
            oauth_liked_ids,
            oauth_taste_keywords,
            fresh_mixup,
            exclude_ids,
            oauth_powered,
            morph_arc,
            jmdict_arc,
            vocab_snap,
        ) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let fresh_mix = st.data.config.prefs.yt_fresh_mixup;
            let cache_key = format!("{}:{}", cat, if fresh_mix { "fresh" } else { "classic" });
            let cached = if wave == 0 && !force_refresh {
                st.yt_cat_cache.get(&cache_key).and_then(|(list, ts)| {
                    if !list.is_empty() && now.saturating_sub(*ts) < 600 {
                        Some(list.clone())
                    } else {
                        None
                    }
                })
            } else {
                None
            };
            let (rids, tqs, pws, wids) = collect_yt_ctx(&st);
            let blocked = st.data.config.yt_blocked_channels.clone();
            let is_blk = |cid: &str, cname: &str| -> bool {
                let cn = cname.trim().to_ascii_lowercase();
                blocked.iter().any(|b| {
                    (!cid.is_empty() && !b.channel_id.is_empty() && b.channel_id == cid)
                        || (!cn.is_empty() && !b.name.is_empty() && b.name.trim().to_ascii_lowercase() == cn)
                })
            };
            let subs: Vec<String> = st
                .data
                .config
                .yt_subscriptions
                .iter()
                .filter(|s| !is_blk(&s.channel_id, &s.name))
                .map(|s| s.channel_id.clone())
                .filter(|s| !s.is_empty())
                .collect();
            let liked = st.data.config.yt_oauth_taste.liked_video_ids.clone();
            let kws = st.data.config.yt_oauth_taste.taste_keywords.clone();
            // Build comprehensive exclusion set for Fresh Mixup (ALL watch history + progress + already-liked!)
            let mut excl = wids.clone();
            for h in &st.data.history {
                if h.anime_id == "yt" && !h.episode_id.is_empty() {
                    excl.insert(h.episode_id.clone());
                }
            }
            for v in &st.youtube.videos {
                if !v.id.is_empty() {
                    excl.insert(v.id.clone());
                }
            }
            for lid in &liked {
                excl.insert(lid.clone());
            }
            let oauth_on = !subs.is_empty() || !liked.is_empty();
            (
                cached,
                rids,
                tqs,
                pws,
                wids,
                subs,
                blocked,
                liked,
                kws,
                fresh_mix,
                excl,
                oauth_on,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                st.vocab.clone(),
            )
        };

        // Rotate seed_salt every 5 minutes (or immediately on explicit refresh=1!) so Fresh Mixup actually feels fresh!
        let seed_salt: usize = if force_refresh {
            (now as usize).wrapping_mul(31).wrapping_add(wave * 7 + 1)
        } else {
            ((now / 300) as usize).wrapping_add(wave)
        };

        let mut items = match cached_opt {
            Some(c) => c,
            None => {
                let fresh = youtube::fetch_hybrid_immersion_wave(
                    &recent_ids,
                    &tab_queries,
                    &pri_words,
                    &sub_channel_ids,
                    &oauth_liked_ids,
                    &oauth_taste_keywords,
                    fresh_mixup,
                    seed_salt,
                    &cat,
                    wave,
                );
                if wave == 0 && !fresh.is_empty() {
                    let cache_key = format!("{}:{}", cat, if fresh_mixup { "fresh" } else { "classic" });
                    let mut st = state_arc.lock().unwrap();
                    st.yt_cat_cache.insert(cache_key, (fresh.clone(), now));
                }
                fresh
            }
        };

        // Always strip user-blocked ("Don't recommend this channel") channels even from cached waves!
        if !blocked_channels.is_empty() {
            items.retain(|v| {
                let cn = v.channel.trim().to_ascii_lowercase();
                !blocked_channels.iter().any(|b| {
                    (!v.channel_id.is_empty() && !b.channel_id.is_empty() && b.channel_id == v.channel_id)
                        || (!cn.is_empty() && !b.name.is_empty() && b.name.trim().to_ascii_lowercase() == cn)
                })
            });
        }

        // Always re-score live against the user's current VocabStore, KnowledgeModel, & MeCab/IPADIC!
        {
            let mp_g = morph_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            youtube::score_immersion_feed_smart(
                &mut items,
                mp_g.as_ref(),
                jm_g.as_ref(),
                &vocab_snap,
                &watched_ids,
            );
            if fresh_mixup {
                youtube::apply_fresh_mixup_filter(&mut items, &exclude_ids, seed_salt);
            }
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "cat": cat,
                "wave": wave,
                "has_more": true,
                "fresh_mixup": fresh_mixup,
                "oauth_powered": oauth_powered,
                "items": items
            }),
        );
        return;
    }

    // POST /api/yt/search (Native Japan-region InnerTube search + infinite continuation + English->JP query localization + T+1 scoring)
    if method == Method::Post && path_only == "/api/yt/search" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let q = v["query"].as_str().unwrap_or("").trim().to_string();
        let cont_in = v["continuation"]
            .as_str()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let loc_in = v["localized_query"]
            .as_str()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if q.is_empty() && cont_in.is_none() {
            return respond_err(req, 400, "Enter a search term or YouTube URL");
        }

        let (app_root, cached_loc, watched_ids, morph_arc, jmdict_arc, vocab_snap) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let (_, _, _, wids) = collect_yt_ctx(&st);
            let cloc = st.yt_query_loc_cache.get(&q.to_lowercase()).cloned();
            (
                st.app_root.clone(),
                cloc,
                wids,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                st.vocab.clone(),
            )
        };

        // Resolve natural native Japanese YouTube search query (instant map -> cache -> Gemini Flash -> "{q} 日本語")
        let localized_q = if let Some(l) = loc_in {
            l
        } else if let Some(l) = cached_loc {
            l
        } else if let Some(l) = youtube::quick_localize_jp(&q) {
            l
        } else {
            let ai_loc = resolve_ai_auth(&state_arc)
                .ok()
                .and_then(|auth| agent::localize_search_query_jp(&auth, &q));
            let resolved = ai_loc.unwrap_or_else(|| format!("{} 日本語", q));
            state_arc
                .lock()
                .unwrap()
                .yt_query_loc_cache
                .insert(q.to_lowercase(), resolved.clone());
            resolved
        };

        let page = match youtube::innertube_search_jp(&localized_q, cont_in.as_deref(), "search", "search") {
            Ok(sp) => sp,
            Err(_) => {
                // Only fall back to yt-dlp on page 1 if InnerTube itself failed!
                if cont_in.is_none() {
                    let fb = youtube::search_youtube_jp_fallback(&app_root, &localized_q, 20)
                        .unwrap_or_default();
                    youtube::SearchPage {
                        items: fb,
                        continuation: None,
                        localized_query: localized_q.clone(),
                    }
                } else {
                    youtube::SearchPage {
                        items: Vec::new(),
                        continuation: None,
                        localized_query: localized_q.clone(),
                    }
                }
            }
        };

        let mut items = page.items;
        let blocked_channels = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.data.config.yt_blocked_channels.clone()
        };
        if !blocked_channels.is_empty() {
            items.retain(|v| {
                let cn = v.channel.trim().to_ascii_lowercase();
                !blocked_channels.iter().any(|b| {
                    (!v.channel_id.is_empty() && !b.channel_id.is_empty() && b.channel_id == v.channel_id)
                        || (!cn.is_empty() && !b.name.is_empty() && b.name.trim().to_ascii_lowercase() == cn)
                })
            });
        }
        {
            let mp_g = morph_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            youtube::score_immersion_feed_smart(
                &mut items,
                mp_g.as_ref(),
                jm_g.as_ref(),
                &vocab_snap,
                &watched_ids,
            );
        }

        // Only suggest category name on initial search (not pagination waves)
        let suggested = if cont_in.is_some() {
            String::new()
        } else {
            let word_count = q.split_whitespace().count();
            if word_count > 2 || q.chars().count() > 16 {
                resolve_ai_auth(&state_arc)
                    .ok()
                    .and_then(|auth| agent::suggest_search_category(&auth, &q))
                    .unwrap_or_else(|| q.split_whitespace().next().unwrap_or(&q).to_string())
            } else {
                let mut chs = q.chars();
                match chs.next() {
                    Some(first) => first.to_uppercase().collect::<String>() + chs.as_str(),
                    None => q.clone(),
                }
            }
        };

        respond_json(
            req,
            200,
            &serde_json::json!({
                "query": q,
                "localized_query": localized_q,
                "suggested_category": suggested,
                "continuation": page.continuation,
                "items": items,
            }),
        );
        return;
    }

    // POST /api/yt/watch-later/toggle (Per-profile ImmersionTube Watch Later bookmarking)
    if method == Method::Post && path_only == "/api/yt/watch-later/toggle" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let vid = v["id"].as_str().unwrap_or("").trim().to_string();
        if vid.is_empty() {
            return respond_err(req, 400, "Missing video id");
        }
        let (saved, list) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let list = &mut st.data.config.yt_watch_later;
            let saved = if let Some(pos) = list.iter().position(|x| x.id == vid) {
                list.remove(pos);
                false
            } else {
                list.insert(
                    0,
                    YtWatchLaterItem {
                        id: vid,
                        title: v["title"].as_str().unwrap_or("").trim().to_string(),
                        channel: v["channel"].as_str().unwrap_or("").trim().to_string(),
                        channel_id: v["channel_id"].as_str().unwrap_or("").trim().to_string(),
                        channel_pfp: v["channel_pfp"].as_str().unwrap_or("").trim().to_string(),
                        duration: v["duration"].as_str().unwrap_or("").trim().to_string(),
                        duration_secs: v["duration_secs"].as_u64().unwrap_or(0),
                        added_at: timeutil::now_utc_rfc3339(),
                    },
                );
                true
            };
            let out = list.clone();
            st.save();
            (saved, out)
        };
        respond_json(req, 200, &serde_json::json!({ "ok": true, "saved": saved, "watch_later": list }));
        return;
    }

    // POST /api/yt/subscriptions/toggle (Per-profile ImmersionTube channel subscribe/unsubscribe)
    if method == Method::Post && path_only == "/api/yt/subscriptions/toggle" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let ch_id = v["channel_id"].as_str().unwrap_or("").trim().to_string();
        if ch_id.is_empty() {
            return respond_err(req, 400, "Missing channel_id");
        }
        let (subscribed, subs) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let list = &mut st.data.config.yt_subscriptions;
            let subscribed = if let Some(pos) = list.iter().position(|x| x.channel_id == ch_id) {
                list.remove(pos);
                false
            } else {
                list.insert(
                    0,
                    YtSubscription {
                        channel_id: ch_id,
                        name: v["name"].as_str().unwrap_or("Channel").trim().to_string(),
                        pfp: v["pfp"].as_str().unwrap_or("").trim().to_string(),
                        subscribed_at: timeutil::now_utc_rfc3339(),
                    },
                );
                true
            };
            let out = list.clone();
            st.save();
            (subscribed, out)
        };
        respond_json(req, 200, &serde_json::json!({ "ok": true, "subscribed": subscribed, "subscriptions": subs }));
        return;
    }

    // POST /api/yt/block-channel ("Don't recommend this channel" — per-profile persistent channel block/unblock)
    if method == Method::Post && path_only == "/api/yt/block-channel" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let ch_id = v["channel_id"].as_str().unwrap_or("").trim().to_string();
        let ch_name = v["name"].as_str().unwrap_or("").trim().to_string();
        let unblock = v["unblock"].as_bool().unwrap_or(false);
        if ch_id.is_empty() && ch_name.is_empty() {
            return respond_err(req, 400, "Missing channel_id or name");
        }
        let ch_name_lc = ch_name.to_ascii_lowercase();
        let (blocked_now, blocked_list, subs_list) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let matches_entry = |id: &str, name: &str| -> bool {
                (!ch_id.is_empty() && !id.is_empty() && id == ch_id)
                    || (!ch_name_lc.is_empty() && !name.is_empty() && name.trim().to_ascii_lowercase() == ch_name_lc)
            };
            if unblock {
                st.data.config.yt_blocked_channels.retain(|b| !matches_entry(&b.channel_id, &b.name));
            } else {
                if !st.data.config.yt_blocked_channels.iter().any(|b| matches_entry(&b.channel_id, &b.name)) {
                    st.data.config.yt_blocked_channels.insert(
                        0,
                        YtBlockedChannel {
                            channel_id: ch_id.clone(),
                            name: if ch_name.is_empty() { ch_id.clone() } else { ch_name.clone() },
                            blocked_at: timeutil::now_utc_rfc3339(),
                        },
                    );
                }
                // Also remove from subscriptions & OAuth taste so it never leaks back into feeds!
                st.data.config.yt_subscriptions.retain(|s| !matches_entry(&s.channel_id, &s.name));
                if !ch_id.is_empty() {
                    st.data.config.yt_oauth_taste.liked_channel_ids.retain(|id| id != &ch_id);
                }
            }
            st.yt_cat_cache.clear();
            let bl = st.data.config.yt_blocked_channels.clone();
            let sl = st.data.config.yt_subscriptions.clone();
            st.save();
            (!unblock, bl, sl)
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "blocked": blocked_now,
                "blocked_channels": blocked_list,
                "subscriptions": subs_list,
            }),
        );
        return;
    }

    // POST /api/yt/subscriptions/import — Import YouTube subscriptions (CSV / OPML / @handles / URLs) with automatic Japanese channel detection!
    if method == Method::Post && path_only == "/api/yt/subscriptions/import" {
        let import_acct_id = caller_acct_id.clone();
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let filter_jp = v["filter_japanese"].as_bool().unwrap_or(true);
        let raw_arr = v["channels"].as_array().cloned().unwrap_or_default();
        if raw_arr.is_empty() {
            return respond_err(req, 400, "No channels provided");
        }

        fn has_jp_script(s: &str) -> bool {
            s.chars().any(|c| {
                ('\u{3040}'..='\u{309F}').contains(&c)
                    || ('\u{30A0}'..='\u{30FF}').contains(&c)
                    || ('\u{4E00}'..='\u{9FFF}').contains(&c)
            })
        }
        fn has_jp_keyword(s: &str) -> bool {
            let l = s.to_ascii_lowercase();
            ["nihongo", "japanese", "jp ", " jp", "tokyo", "osaka", "kyoto", "dogen", "sambon", "kanji", "anime", "manga", "vtuber", "hololive", "nijisanji"]
                .iter()
                .any(|k| l.contains(k))
        }
        fn resolve_yt_channel_handle(input: &str) -> Option<(String, String)> {
            let trimmed = input.trim();
            if trimmed.starts_with("UC") && trimmed.len() >= 20 && !trimmed.contains('/') {
                return Some((trimmed.to_string(), String::new()));
            }
            if let Some(pos) = trimmed.find("/channel/") {
                let after = &trimmed[pos + 9..];
                let cid: String = after.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
                if cid.starts_with("UC") && cid.len() >= 18 {
                    return Some((cid, String::new()));
                }
            }
            let url = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
                trimmed.to_string()
            } else if trimmed.starts_with('@') {
                format!("https://www.youtube.com/{}", trimmed)
            } else {
                format!("https://www.youtube.com/@{}", trimmed)
            };
            let html = crate::kitsunekko::https_get_text(&url).ok()?;
            let mut cid = String::new();
            for pat in ["\"externalId\":\"UC", "\"channelId\":\"UC", "channel_id=UC"] {
                if let Some(p) = html.find(pat) {
                    let start = p + pat.len() - 2;
                    let cand: String = html[start..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
                    if cand.len() >= 20 {
                        cid = cand;
                        break;
                    }
                }
            }
            if cid.is_empty() {
                return None;
            }
            let mut title = String::new();
            if let Some(p) = html.find("<meta property=\"og:title\" content=\"") {
                let rest = &html[p + 35..];
                if let Some(e) = rest.find('"') {
                    title = rest[..e].to_string();
                }
            }
            Some((cid, title))
        }
        fn probe_rss_for_jp(cid: &str) -> (bool, String) {
            let url = format!("https://www.youtube.com/feeds/videos.xml?channel_id={}", cid);
            let Ok(xml) = crate::kitsunekko::https_get_text(&url) else {
                return (false, String::new());
            };
            let mut ch_name = String::new();
            if let Some(p) = xml.find("<title>") {
                let rest = &xml[p + 7..];
                if let Some(e) = rest.find("</title>") {
                    ch_name = rest[..e].trim().to_string();
                }
            }
            let mut jp_hits = 0usize;
            for seg in xml.split("<media:title>").skip(1).take(10) {
                if let Some(e) = seg.find("</media:title>") {
                    if has_jp_script(&seg[..e]) {
                        jp_hits += 1;
                    }
                }
            }
            (jp_hits >= 2 || has_jp_script(&ch_name), ch_name)
        }

        let parsed: Vec<(String, String, String)> = raw_arr
            .iter()
            .take(200)
            .filter_map(|x| {
                let cid = x["channel_id"].as_str().unwrap_or("").trim().to_string();
                let name = x["name"].as_str().unwrap_or("").trim().to_string();
                let url = x["url"].as_str().unwrap_or("").trim().to_string();
                if cid.is_empty() && url.is_empty() && name.is_empty() {
                    None
                } else {
                    Some((cid, name, url))
                }
            })
            .collect();

        let total_scanned = parsed.len();
        let jobs = Arc::new(Mutex::new(parsed.into_iter()));
        let results: Arc<Mutex<Vec<(String, String, bool)>>> = Arc::new(Mutex::new(Vec::new()));
        let mut handles = Vec::new();
        for _ in 0..8 {
            let j_arc = Arc::clone(&jobs);
            let r_arc = Arc::clone(&results);
            handles.push(thread::spawn(move || loop {
                let next = j_arc.lock().unwrap().next();
                let Some((mut cid, mut name, url)) = next else { break };
                if cid.is_empty() {
                    let target = if !url.is_empty() { url } else { name.clone() };
                    if let Some((rcid, rname)) = resolve_yt_channel_handle(&target) {
                        cid = rcid;
                        if name.is_empty() || name.starts_with('@') || name.starts_with("http") {
                            name = rname;
                        }
                    } else {
                        continue;
                    }
                }
                if cid.is_empty() {
                    continue;
                }
                let is_jp = if !filter_jp {
                    true
                } else if has_jp_script(&name) || has_jp_keyword(&name) {
                    true
                } else {
                    let (rss_jp, rss_name) = probe_rss_for_jp(&cid);
                    if name.is_empty() && !rss_name.is_empty() {
                        name = rss_name;
                    }
                    rss_jp
                };
                if name.is_empty() {
                    name = cid.clone();
                }
                r_arc.lock().unwrap().push((cid, name, is_jp));
            }));
        }
        for h in handles {
            let _ = h.join();
        }
        let evaluated = results.lock().unwrap().clone();
        let mut added_list: Vec<String> = Vec::new();
        let mut skipped_non_jp = 0usize;
        let now = timeutil::now_utc_rfc3339();
        let subs_after = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.switch_account(&import_acct_id);
            {
                let list = &mut st.data.config.yt_subscriptions;
                for (cid, name, is_jp) in evaluated {
                    if !is_jp {
                        skipped_non_jp += 1;
                        continue;
                    }
                    if !list.iter().any(|x| x.channel_id == cid) {
                        list.push(crate::models::YtSubscription {
                            channel_id: cid,
                            name: name.clone(),
                            pfp: String::new(),
                            subscribed_at: now.clone(),
                        });
                        added_list.push(name);
                    }
                }
            }
            st.save();
            st.data.config.yt_subscriptions.clone()
        };
        respond_json(req, 200, &serde_json::json!({
            "ok": true,
            "total_scanned": total_scanned,
            "added": added_list.len(),
            "added_list": added_list,
            "skipped_non_jp": skipped_non_jp,
            "subscriptions": subs_after,
        }));
        return;
    }

    // GET /api/yt/subscriptions/feed (Aggregated latest videos from all subscribed Japanese channels, scored with comprehension %)
    if method == Method::Get && path_only == "/api/yt/subscriptions/feed" {
        let (subs, watched_ids, morph_arc, jmdict_arc, vocab_snap) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let (_, _, _, wids) = collect_yt_ctx(&st);
            (
                st.data.config.yt_subscriptions.clone(),
                wids,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                st.vocab.clone(),
            )
        };
        if subs.is_empty() {
            respond_json(req, 200, &serde_json::json!({ "items": [], "subscriptions": subs }));
            return;
        }
        let handles: Vec<_> = subs
            .iter()
            .take(10)
            .cloned()
            .map(|sub| {
                std::thread::spawn(move || {
                    match youtube::innertube_channel_videos(&sub.channel_id, None) {
                        Ok(mut page) => {
                            let pfp = if !page.channel_pfp.is_empty() { page.channel_pfp } else { sub.pfp };
                            let cname = if !page.channel_name.is_empty() { page.channel_name } else { sub.name };
                            for it in &mut page.items {
                                if it.channel.is_empty() { it.channel = cname.clone(); }
                                if it.channel_id.is_empty() { it.channel_id = sub.channel_id.clone(); }
                                if it.channel_pfp.is_empty() { it.channel_pfp = pfp.clone(); }
                            }
                            page.items.into_iter().take(6).collect::<Vec<_>>()
                        }
                        Err(_) => Vec::new(),
                    }
                })
            })
            .collect();
        let mut buckets: Vec<Vec<youtube::FeedVideo>> = handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .filter(|v| !v.is_empty())
            .collect();
        // Round-robin interleave so every subscribed channel appears fresh at the top
        let mut items: Vec<youtube::FeedVideo> = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for round in 0..6 {
            for b in &mut buckets {
                if round < b.len() {
                    let v = b[round].clone();
                    if seen.insert(v.id.clone()) {
                        items.push(v);
                    }
                }
            }
        }
        {
            let mp_g = morph_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            youtube::score_immersion_feed_smart(
                &mut items,
                mp_g.as_ref(),
                jm_g.as_ref(),
                &vocab_snap,
                &watched_ids,
            );
        }
        respond_json(req, 200, &serde_json::json!({ "items": items, "subscriptions": subs }));
        return;
    }

    // GET /api/yt/channel/{channel_id} (Browse any Japanese YouTube channel's catalog with infinite continuation)
    if method == Method::Get && path_only.starts_with("/api/yt/channel/") {
        let ch_raw = path_only.trim_start_matches("/api/yt/channel/");
        let channel_id = percent_decode_str(ch_raw).decode_utf8_lossy().to_string();
        if channel_id.is_empty() {
            return respond_err(req, 400, "Missing channel id");
        }
        let cont_in: Option<String> = query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            if k == "continuation" && !v.is_empty() {
                percent_decode_str(v).decode_utf8().ok().map(|s| s.to_string())
            } else {
                None
            }
        });
        let (watched_ids, morph_arc, jmdict_arc, vocab_snap) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let (_, _, _, wids) = collect_yt_ctx(&st);
            (wids, Arc::clone(&st.morph), Arc::clone(&st.jmdict), st.vocab.clone())
        };
        let mut page = match youtube::innertube_channel_videos(&channel_id, cont_in.as_deref()) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 502, &e),
        };
        {
            let mp_g = morph_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            youtube::score_immersion_feed_smart(
                &mut page.items,
                mp_g.as_ref(),
                jm_g.as_ref(),
                &vocab_snap,
                &watched_ids,
            );
        }
        respond_json(req, 200, &page);
        return;
    }

    // GET /api/yt/{id}/related (Real YouTube "Up Next" Japanese recommendations + real channel PFP/ID)
    if method == Method::Get
        && path_only.starts_with("/api/yt/")
        && path_only.ends_with("/related")
    {
        let vid_raw = path_only
            .trim_start_matches("/api/yt/")
            .trim_end_matches("/related");
        let vid = percent_decode_str(vid_raw).decode_utf8_lossy().to_string();
        let cont_in: Option<String> = query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            if k == "continuation" && !v.is_empty() {
                percent_decode_str(v).decode_utf8().ok().map(|s| s.to_string())
            } else {
                None
            }
        });
        let (watched_ids, blocked_channels, morph_arc, jmdict_arc, vocab_snap) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let (_, _, _, wids) = collect_yt_ctx(&st);
            (
                wids,
                st.data.config.yt_blocked_channels.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                st.vocab.clone(),
            )
        };
        let mut page = match youtube::innertube_next_jp(&vid, cont_in.as_deref()) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 502, &e),
        };
        if !blocked_channels.is_empty() {
            page.items.retain(|v| {
                let cn = v.channel.trim().to_ascii_lowercase();
                !blocked_channels.iter().any(|b| {
                    (!v.channel_id.is_empty() && !b.channel_id.is_empty() && b.channel_id == v.channel_id)
                        || (!cn.is_empty() && !b.name.is_empty() && b.name.trim().to_ascii_lowercase() == cn)
                })
            });
        }
        {
            let mp_g = morph_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            youtube::score_immersion_feed_smart(
                &mut page.items,
                mp_g.as_ref(),
                jm_g.as_ref(),
                &vocab_snap,
                &watched_ids,
            );
        }
        respond_json(req, 200, &page);
        return;
    }

    // POST /api/yt/add (extract YouTube ID, fetch title + Japanese subtitles via yt-dlp, return tokenized cues)
    if method == Method::Post && path_only == "/api/yt/add" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: YtAddReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let Some(video_id) = youtube::extract_video_id(&parsed.url) else {
            return respond_err(req, 400, "Paste a valid YouTube URL or 11-char video ID");
        };
        let (app_root, yt_subs_dir, yt_file, morph_arc, jmdict_arc) = {
            let st = state_arc.lock().unwrap();
            (
                st.app_root.clone(),
                st.yt_subs_dir.clone(),
                st.youtube_file.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
            )
        };
        let video = match youtube::fetch_video_and_subs(&app_root, &yt_subs_dir, &video_id) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let videos = {
            let mut st = state_arc.lock().unwrap();
            st.youtube.videos.retain(|v| v.id != video.id);
            st.youtube.videos.insert(0, video.clone());
            st.youtube.save(&yt_file);
            st.youtube.videos.clone()
        };
        let rich_cues = if let Some(sub_p) = youtube::find_sub_file(&yt_subs_dir, &video_id) {
            let (jmnedict_arc, freq_arc, vocab_snap) = {
                let st = state_arc.lock().unwrap();
                (Arc::clone(&st.jmnedict), Arc::clone(&st.freq), st.get_profile_live(&caller_acct_id).vocab)
            };
            match subs::load_subtitles(&sub_p) {
                Ok(cues) => tokenize_cues(&cues, &morph_arc, &jmdict_arc, &jmnedict_arc, &freq_arc, None, &vocab_snap),
                Err(_) => Vec::new(),
            }
        } else {
            Vec::new()
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "video": video, "videos": videos, "cues": rich_cues }),
        );
        return;
    }

    // POST /api/yt/{id}/synopsis/generate (AI moment-by-moment context trace + video/channel synopsis)
    if method == Method::Post
        && path_only.starts_with("/api/yt/")
        && path_only.ends_with("/synopsis/generate")
    {
        let id_raw = path_only
            .trim_start_matches("/api/yt/")
            .trim_end_matches("/synopsis/generate");
        let Some(video_id) = youtube::extract_video_id(id_raw) else {
            return respond_err(req, 400, "Invalid YouTube video ID");
        };
        let force = query.contains("force=1");
        let key = format!("yt/{}", video_id);
        if !force {
            let cached = {
                let st = state_arc.lock().unwrap();
                st.synopses
                    .episodes
                    .get(&key)
                    .filter(|e| e.ai_generated && !e.beats.is_empty())
                    .cloned()
            };
            if let Some(hit) = cached {
                respond_json(req, 200, &hit);
                return;
            }
        }
        let auth = match resolve_ai_auth(&state_arc) {
            Ok(a) => a,
            Err(e) => return respond_err(req, 400, &e),
        };
        let (yt_subs_dir, syn_file, title, channel) = {
            let st = state_arc.lock().unwrap();
            let yt_v = st.youtube.videos.iter().find(|v| v.id == video_id);
            let fd_v = st
                .yt_cat_cache
                .values()
                .flat_map(|(list, _)| list.iter())
                .find(|v| v.id == video_id);
            let t = yt_v
                .map(|v| v.title.clone())
                .or_else(|| fd_v.map(|v| v.title.clone()))
                .unwrap_or_else(|| video_id.clone());
            let ch = yt_v
                .map(|v| v.channel.clone())
                .filter(|s| !s.is_empty())
                .or_else(|| fd_v.map(|v| v.channel.clone()).filter(|s| !s.is_empty()))
                .unwrap_or_else(|| "YouTube".to_string());
            (st.yt_subs_dir.clone(), st.synopsis_file.clone(), t, ch)
        };
        let Some(sub_p) = youtube::find_sub_file(&yt_subs_dir, &video_id) else {
            return respond_err(req, 400, "No Japanese subtitles cached for this video yet");
        };
        let cues = match subs::load_subtitles(&sub_p) {
            Ok(c) => c,
            Err(e) => return respond_err(req, 500, &e),
        };
        match agent::generate_yt_multimodal_synopsis(&auth, &video_id, &channel, &title, &cues) {
            Ok(gen) => {
                let key = format!("yt/{}", video_id);
                {
                    let mut st = state_arc.lock().unwrap();
                    st.synopses.episodes.insert(key, gen.clone());
                    st.synopses.save(&syn_file);
                }
                respond_json(req, 200, &gen);
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // GET /api/yt/{id}/synopsis (ephemeral scene trace + video/channel synopsis for YT videos)
    if method == Method::Get
        && path_only.starts_with("/api/yt/")
        && path_only.ends_with("/synopsis")
    {
        let id_raw = path_only
            .trim_start_matches("/api/yt/")
            .trim_end_matches("/synopsis");
        let Some(video_id) = youtube::extract_video_id(id_raw) else {
            return respond_err(req, 400, "Invalid YouTube video ID");
        };
        let key = format!("yt/{}", video_id);
        let (cached_ep, yt_subs_dir, title, channel, morph_arc, jmdict_arc) = {
            let st = state_arc.lock().unwrap();
            let yt_v = st.youtube.videos.iter().find(|v| v.id == video_id);
            let fd_v = st
                .yt_cat_cache
                .values()
                .flat_map(|(list, _)| list.iter())
                .find(|v| v.id == video_id);
            let t = yt_v
                .map(|v| v.title.clone())
                .or_else(|| fd_v.map(|v| v.title.clone()))
                .unwrap_or_else(|| video_id.clone());
            let ch = yt_v
                .map(|v| v.channel.clone())
                .filter(|s| !s.is_empty())
                .or_else(|| fd_v.map(|v| v.channel.clone()).filter(|s| !s.is_empty()))
                .unwrap_or_else(|| "YouTube".to_string());
            (
                st.synopses.episodes.get(&key).cloned(),
                st.yt_subs_dir.clone(),
                t,
                ch,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
            )
        };
        let mut out: EpisodeSynopsis = cached_ep.unwrap_or_default();
        if out.series_title.is_empty() {
            out.series_title = channel.clone();
        }
        if out.beats.is_empty() {
            if let Some(p) = youtube::find_sub_file(&yt_subs_dir, &video_id) {
                if let Ok(cues) = subs::load_subtitles(&p) {
                    let mp_g = morph_arc.lock().unwrap();
                    let jm_g = jmdict_arc.lock().unwrap();
                    out.beats = synopsis::build_offline_beats(&cues, mp_g.as_ref(), jm_g.as_ref());
                }
            }
        }
        respond_json(req, 200, &out);
        return;
    }

    // GET /api/yt/{id}/subtitles (MeCab/IPADIC tokenized Japanese captions for a YouTube video)
    if method == Method::Get
        && path_only.starts_with("/api/yt/")
        && path_only.ends_with("/subtitles")
    {
        let id_raw = path_only
            .trim_start_matches("/api/yt/")
            .trim_end_matches("/subtitles");
        let Some(video_id) = youtube::extract_video_id(id_raw) else {
            return respond_err(req, 400, "Invalid YouTube video ID");
        };
        let (app_root, yt_subs_dir, morph_arc, jmdict_arc) = {
            let st = state_arc.lock().unwrap();
            (
                st.app_root.clone(),
                st.yt_subs_dir.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
            )
        };
        let sub_path = youtube::find_sub_file(&yt_subs_dir, &video_id).or_else(|| {
            let _ = youtube::fetch_video_and_subs(&app_root, &yt_subs_dir, &video_id);
            youtube::find_sub_file(&yt_subs_dir, &video_id)
        });
        let rich_cues = if let Some(p) = sub_path {
            let (jmnedict_arc, freq_arc, vocab_snap) = {
                let st = state_arc.lock().unwrap();
                (Arc::clone(&st.jmnedict), Arc::clone(&st.freq), st.get_profile_live(&caller_acct_id).vocab)
            };
            match subs::load_subtitles(&p) {
                Ok(cues) => tokenize_cues(&cues, &morph_arc, &jmdict_arc, &jmnedict_arc, &freq_arc, None, &vocab_snap),
                Err(_) => Vec::new(),
            }
        } else {
            Vec::new()
        };
        respond_json(req, 200, &serde_json::json!({ "cues": rich_cues }));
        return;
    }

    // DELETE /api/yt/{id}
    if method == Method::Delete && path_only.starts_with("/api/yt/") {
        let id_raw = path_only.trim_start_matches("/api/yt/");
        let Some(video_id) = safe_segment(id_raw) else {
            return respond_err(req, 400, "Invalid YouTube ID");
        };
        let videos = {
            let mut st = state_arc.lock().unwrap();
            let yf = st.youtube_file.clone();
            st.youtube.videos.retain(|v| v.id != video_id);
            st.youtube.save(&yf);
            st.youtube.videos.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "videos": videos }));
        return;
    }

    // GET /api/knowledge/calibrate?exclude=w1,w2 (Probabilistic Knowledge Model — likely-known untagged words)
    if method == Method::Get && path_only == "/api/knowledge/calibrate" {
        let mut excluded: std::collections::HashSet<String> = std::collections::HashSet::new();
        for kv in query.split('&') {
            if let Some(("exclude", val)) = kv.split_once('=') {
                if let Ok(dec) = percent_decode_str(val).decode_utf8() {
                    for w in dec.split(',') {
                        let t = w.trim();
                        if !t.is_empty() {
                            excluded.insert(t.to_string());
                        }
                    }
                }
            }
        }
        let mut items = collect_calibration_words(&state_arc, &caller_acct_id, 72);
        if !excluded.is_empty() {
            items.retain(|c| !excluded.contains(&c.word));
        }
        items.truncate(36);
        respond_json(req, 200, &serde_json::json!({ "candidates": items }));
        return;
    }

    // POST /api/ai/ask (Kiku Immersion Agent + MCP-style Tool Router!)
    if method == Method::Post && path_only == "/api/ai/ask" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: AiAskReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let auth = match resolve_ai_auth(&state_arc) {
            Ok(a) => a,
            Err(e) => return respond_err(req, 400, &e),
        };

        // Compact, token-efficient user immersion context snapshot
        let sys_ctx = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let stats = st.compute_stats();
            let learning: Vec<&str> = st.vocab.learning.iter().take(30).map(|s| s.as_str()).collect();
            let recent: Vec<String> = st
                .data
                .history
                .iter()
                .take(8)
                .map(|h| format!("{} — {} ({}m)", h.anime_title, h.episode_title, (h.duration_secs / 60).max(1)))
                .collect();
            let vis_str = if parsed.visible_tokens.is_empty() {
                "none".to_string()
            } else {
                parsed.visible_tokens.join("、")
            };
            let mut ctx = format!(
                "You are Sango (珊瑚), a concise, insightful Japanese immersion AI companion.\n\
                User profile: {} known words, {} learning words (sample: {}), {}m immersed today ({}d streak).\n\
                Recent immersion: {}.\n\
                Calibration tokens ALREADY visible at the top of the user's screen: [{}].\n\
                IMPORTANT RULES:\n\
                - NEVER repeat or suggest any word that is already in the visible calibration tokens list above.\n\
                - Whenever you want to suggest or check candidate words with the user, ALWAYS call `suggest_calibration_words` (which renders interactive clickable pills) and NEVER write out a plain-text bulleted list of those candidate words in your text reply.\n\
                - You can call `mark_vocab(word, status)` to directly update the user's VocabStore.\n\
                Keep responses concise, warm, and directly helpful.",
                st.vocab.known.len(),
                st.vocab.learning.len(),
                learning.join("、"),
                stats.today_secs / 60,
                stats.streak_days,
                if recent.is_empty() { "none yet".to_string() } else { recent.join(" | ") },
                vis_str,
            );
            if let Some(ref t) = parsed.title {
                ctx.push_str(&format!("\nCurrently watching/listening: \"{}\"", t));
                if let Some(ref ch) = parsed.channel {
                    ctx.push_str(&format!(" ({})", ch));
                }
                if let Some(ts) = parsed.timestamp {
                    ctx.push_str(&format!(" at {:02}:{:02}", (ts as u64) / 60, (ts as u64) % 60));
                }
            }
            if !parsed.context_lines.is_empty() {
                ctx.push_str("\nNearby Japanese lines:\n");
                for l in parsed.context_lines.iter().take(12) {
                    ctx.push_str(l);
                    ctx.push('\n');
                }
            }
            ctx
        };

        let mut contents: Vec<serde_json::Value> = Vec::new();
        for m in parsed.history.iter().rev().take(8).rev() {
            let role = if m.role == "model" { "model" } else { "user" };
            contents.push(serde_json::json!({ "role": role, "parts": [{ "text": m.text }] }));
        }
        contents.push(serde_json::json!({ "role": "user", "parts": [{ "text": parsed.message }] }));

        let mut actions: Vec<AgentAction> = Vec::new();
        let mut calibration: Vec<CalibrationCandidate> = Vec::new();
        let mut vocab_changed = false;
        let mut final_reply = String::new();

        for _hop in 0..3 {
            let payload = serde_json::json!({
                "system_instruction": { "parts": [{ "text": sys_ctx }] },
                "contents": contents,
                "tools": agent::tool_declarations(),
                "generationConfig": { "temperature": 0.4, "maxOutputTokens": 700 }
            });
            let resp = match agent::gemini_generate_flash(&auth, &payload) {
                Ok(v) => v,
                Err(e) => return respond_err(req, 400, &e),
            };

            let parts = resp["candidates"][0]["content"]["parts"]
                .as_array()
                .cloned()
                .unwrap_or_default();

            let mut tool_calls: Vec<(String, serde_json::Value)> = Vec::new();
            for p in &parts {
                if let Some(txt) = p.get("text").and_then(|t| t.as_str()) {
                    if !txt.trim().is_empty() {
                        if !final_reply.is_empty() {
                            final_reply.push('\n');
                        }
                        final_reply.push_str(txt.trim());
                    }
                }
                if let Some(fc) = p.get("functionCall") {
                    if let Some(name) = fc.get("name").and_then(|n| n.as_str()) {
                        let args = fc.get("args").cloned().unwrap_or(serde_json::json!({}));
                        tool_calls.push((name.to_string(), args));
                    }
                }
            }

            if tool_calls.is_empty() {
                break;
            }

            contents.push(serde_json::json!({ "role": "model", "parts": parts }));
            let mut fn_resp_parts: Vec<serde_json::Value> = Vec::new();
            for (name, args) in tool_calls {
                let result_val = match name.as_str() {
                    "mark_vocab" => {
                        let raw_w = args["word"].as_str().unwrap_or("").trim().to_string();
                        let status = args["status"].as_str().unwrap_or("known").trim().to_string();
                        if !raw_w.is_empty() {
                            let jmdict_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                            let word = {
                                let jm_g = jmdict_arc.lock().unwrap();
                                crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &raw_w)
                            };
                            if status != "unknown" && status != "ignore" && !crate::vocab::has_jp_char(&word) {
                                serde_json::json!({ "ok": false, "error": "not a Japanese word" })
                            } else {
                                let mut st = state_arc.lock().unwrap();
                                let _ = st.ensure_loaded_account(&caller_acct_id);
                                if raw_w != word {
                                    st.vocab.set_status(&raw_w, "unknown");
                                }
                                st.vocab.set_status(&word, &status);
                                let _ = st.save_vocab_and_profile();
                                vocab_changed = true;
                                actions.push(AgentAction {
                                    tool: "mark_vocab".into(),
                                    summary: format!("Marked {} → {}", word, status),
                                });
                                serde_json::json!({ "ok": true, "word": word, "status": status })
                            }
                        } else {
                            serde_json::json!({ "ok": false, "error": "empty word" })
                        }
                    }
                    "suggest_calibration_words" => {
                        let cnt = args["count"].as_u64().unwrap_or(6) as usize;
                        let vis_set: std::collections::HashSet<&str> =
                            parsed.visible_tokens.iter().map(|s| s.as_str()).collect();
                        let mut cands = collect_calibration_words(&state_arc, &caller_acct_id, cnt + vis_set.len() + 12);
                        cands.retain(|c| !vis_set.contains(c.word.as_str()));
                        cands.truncate(cnt.clamp(1, 8));
                        calibration = cands.clone();
                        actions.push(AgentAction {
                            tool: "suggest_calibration_words".into(),
                            summary: format!("Suggested {} new words", cands.len()),
                        });
                        serde_json::json!({ "candidates": cands, "note": "Rendered as interactive clickable pills below your reply — do NOT repeat these words as a text list." })
                    }
                    _ => serde_json::json!({ "error": "unknown tool" }),
                };
                fn_resp_parts.push(serde_json::json!({
                    "functionResponse": { "name": name, "response": result_val }
                }));
            }
            contents.push(serde_json::json!({ "role": "user", "parts": fn_resp_parts }));
        }

        let (vocab_out, vocab_rev_out) = if vocab_changed {
            trigger_cloud_sync_async(&state_arc, &caller_acct_id);
            let st = state_arc.lock().unwrap();
            (Some(st.get_profile_live(&caller_acct_id).vocab), Some(st.vocab_rev(&caller_acct_id)))
        } else {
            (None, None)
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "reply": final_reply,
                "actions": actions,
                "calibration": calibration,
                "vocab_changed": vocab_changed,
                "vocab": vocab_out,
                "vocab_rev": vocab_rev_out,
            }),
        );
        return;
    }

    // POST /api/ai/gemini-cli/login (launches official Google `gemini` CLI interactive Google sign-in)
    if method == Method::Post && path_only == "/api/ai/gemini-cli/login" {
        let app_root = { state_arc.lock().unwrap().app_root.clone() };
        let Some(bin) = cloud_sync::find_gemini_cli(&app_root) else {
            return respond_err(
                req,
                400,
                "Gemini CLI not installed — run setup.ps1 to install portable Node + @google/gemini-cli",
            );
        };
        let node_dir = bin
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let ps_cmd = format!(
            "$env:Path = '{};' + $env:Path; Write-Host '=== Kiku: Sign in with Google (Google AI Plus) ===' -ForegroundColor Cyan; Write-Host 'Choose Login with Google below. Once signed in, close this window.' -ForegroundColor DarkGray; & '{}'",
            node_dir.replace('\'', "''"),
            bin.to_string_lossy().replace('\'', "''"),
        );
        let mut cmd = Command::new("powershell.exe");
        cmd.args(["-NoLogo", "-NoProfile", "-NoExit", "-Command", &ps_cmd]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0000_0010); // CREATE_NEW_CONSOLE (visible foreground terminal!)
        }
        let launched = cmd.spawn();
        match launched {
            Ok(_) => respond_json(req, 200, &serde_json::json!({ "launched": true })),
            Err(e) => respond_err(req, 500, &format!("Could not launch Google sign-in: {}", e)),
        }
        return;
    }

    // POST /api/cloud/sync (pull remote profile -> union-merge -> save -> push merged profile to Cloudflare Worker)
    if method == Method::Post && path_only == "/api/cloud/sync" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: CloudSyncReq = serde_json::from_str(&body).unwrap_or(CloudSyncReq {
            url: None,
            secret: None,
        });
        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let mut changed = false;
            if let Some(u) = parsed.url {
                let clean = u.trim().trim_end_matches('/').to_string();
                if !clean.is_empty() && st.data.config.cloud_sync_url != clean {
                    st.data.config.cloud_sync_url = clean;
                    changed = true;
                }
            }
            if let Some(s) = parsed.secret {
                let clean = s.trim().to_string();
                if !clean.is_empty() && st.cloud_sync_secret != clean {
                    st.cloud_sync_secret = clean;
                    changed = true;
                }
            }
            if changed {
                st.save();
            }
        }
        match sync_cloud_profile_internal(&state_arc, &caller_acct_id, true) {
            Ok(()) => {
                let payload = {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&caller_acct_id);
                    let rev = st.vocab_rev(&caller_acct_id);
                    serde_json::json!({
                        "ok": true,
                        "config": st.public_config(),
                        "vocab": st.vocab,
                        "vocab_rev": rev,
                        "history": st.data.history,
                        "progress": st.data.progress,
                        "playlists": st.data.playlists,
                        "stats": st.compute_stats(),
                    })
                };
                respond_json(req, 200, &payload);
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // POST /api/oauth/google/start (RFC 8252 Desktop App PKCE flow!)
    if method == Method::Post && path_only == "/api/oauth/google/start" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: OAuthStartReq = serde_json::from_str(&body).unwrap_or(OAuthStartReq {
            client_id: None,
            client_secret: None,
        });
        let host_hdr = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("Host"))
            .map(|h| h.value.as_str().to_string())
            .unwrap_or_else(|| "127.0.0.1:41937".to_string());
        let redirect_uri = format!("http://{}/api/oauth/google/callback", host_hdr);

        let (client_id, auth_url) = {
            let mut st = state_arc.lock().unwrap();
            if let Some(cid) = parsed.client_id {
                if !cid.trim().is_empty() {
                    st.google_oauth.client_id = cid.trim().to_string();
                }
            }
            if let Some(csec) = parsed.client_secret {
                if !csec.trim().is_empty() {
                    st.google_oauth.client_secret = csec.trim().to_string();
                }
            }
            let cid = st.google_oauth.client_id.trim().to_string();
            if cid.is_empty() {
                return respond_err(req, 400, "Enter your Google Desktop OAuth Client ID first");
            }
            let (pending, url) = oauth::start_google_pkce(&cid, &redirect_uri);
            st.pending_oauth = Some(pending);
            st.save();
            (cid, url)
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "auth_url": auth_url, "client_id": client_id, "redirect_uri": redirect_uri }),
        );
        return;
    }

    // GET /api/oauth/google/callback?code=...&state=...
    if method == Method::Get && path_only == "/api/oauth/google/callback" {
        let mut code = String::new();
        let mut state_param = String::new();
        let mut err_param = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if let Ok(dec) = percent_decode_str(v).decode_utf8() {
                    match k {
                        "code" => code = dec.into_owned(),
                        "state" => state_param = dec.into_owned(),
                        "error" => err_param = dec.into_owned(),
                        _ => {}
                    }
                }
            }
        }

        let html_page = |ok: bool, title: &str, msg: &str| {
            let accent = if ok { "#2ECC40" } else { "#EE4766" };
            let auto_close = if ok {
                "<script>try{if(window.opener)window.opener.postMessage('kiku-oauth-ok','*');}catch(e){} setTimeout(()=>window.close(),1400);</script>"
            } else {
                ""
            };
            format!(
                "<!doctype html><html><head><meta charset='utf-8'><title>Kiku OAuth</title>\
                <style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#120A1C;color:#F4EAF3;font-family:Inter,Segoe UI,sans-serif}}\
                .card{{max-width:420px;padding:24px 28px;border-radius:16px;background:#180F24;border:1px solid rgba(180,157,224,.22);text-align:center}}\
                h2{{margin:0 0 8px;font-size:17px;color:{}}}p{{margin:0;font-size:13px;color:#B6A5C7;line-height:1.5}}</style></head>\
                <body><div class='card'><h2>{}</h2><p>{}</p></div>{}</body></html>",
                accent, title, msg, auto_close
            )
        };

        if !err_param.is_empty() {
            let resp = Response::from_string(html_page(false, "Sign-in cancelled", &err_param))
                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
            let _ = req.respond(resp);
            return;
        }

        let (pending_opt, mut oauth_sec) = {
            let mut st = state_arc.lock().unwrap();
            (st.pending_oauth.take(), st.google_oauth.clone())
        };
        let Some(pending) = pending_opt else {
            let resp = Response::from_string(html_page(false, "Session expired", "Please click Sign in with Google again from Kiku."))
                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
            let _ = req.respond(resp);
            return;
        };
        if pending.state != state_param || code.is_empty() {
            let resp = Response::from_string(html_page(false, "Invalid OAuth state", "State mismatch — please retry sign-in from Kiku."))
                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
            let _ = req.respond(resp);
            return;
        }

        match oauth::exchange_google_code(&mut oauth_sec, &code, &pending) {
            Ok(()) => {
                let email = oauth_sec.email.clone();
                {
                    let mut st = state_arc.lock().unwrap();
                    st.google_oauth = oauth_sec;
                    st.save();
                }
                let msg = if email.is_empty() {
                    "Google OAuth connected. You can close this tab.".to_string()
                } else {
                    format!("Signed in as {}. You can close this tab.", email)
                };
                let resp = Response::from_string(html_page(true, "Connected to Kiku", &msg))
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                let _ = req.respond(resp);
            }
            Err(e) => {
                let resp = Response::from_string(html_page(false, "OAuth exchange failed", &e))
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                let _ = req.respond(resp);
            }
        }
        return;
    }

    // POST /api/oauth/google/disconnect
    if method == Method::Post && path_only == "/api/oauth/google/disconnect" {
        let pub_cfg = {
            let mut st = state_arc.lock().unwrap();
            st.google_oauth.access_token.clear();
            st.google_oauth.refresh_token.clear();
            st.google_oauth.expires_at_unix = 0;
            st.google_oauth.email.clear();
            st.pending_oauth = None;
            st.save();
            st.public_config()
        };
        respond_json(req, 200, &serde_json::json!({ "config": pub_cfg }));
        return;
    }

    // POST /api/oauth/youtube/start (Per-profile YouTube OAuth 2.0 PKCE flow for JP Subscriptions & Fresh Recommendations!)
    if method == Method::Post && path_only == "/api/oauth/youtube/start" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: OAuthStartReq = serde_json::from_str(&body).unwrap_or(OAuthStartReq {
            client_id: None,
            client_secret: None,
        });
        let host_hdr = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Forwarded-Host"))
            .or_else(|| req.headers().iter().find(|h| h.field.equiv("Host")))
            .map(|h| h.value.as_str().split(',').next().unwrap_or("").trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "127.0.0.1:41937".to_string());
        let proto_hdr = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Forwarded-Proto"))
            .map(|h| h.value.as_str().split(',').next().unwrap_or("").trim().to_ascii_lowercase())
            .filter(|s| s == "http" || s == "https")
            .unwrap_or_else(|| {
                if host_hdr.starts_with("127.0.0.1") || host_hdr.starts_with("localhost") {
                    "http".to_string()
                } else {
                    "https".to_string()
                }
            });
        let redirect_uri = format!("{}://{}/api/oauth/youtube/callback", proto_hdr, host_hdr);

        let (client_id, auth_url) = {
            let mut st = state_arc.lock().unwrap();
            if let Some(cid) = parsed.client_id {
                if !cid.trim().is_empty() {
                    st.google_oauth.client_id = cid.trim().to_string();
                }
            }
            if let Some(csec) = parsed.client_secret {
                if !csec.trim().is_empty() {
                    st.google_oauth.client_secret = csec.trim().to_string();
                }
            }
            let cid = st.google_oauth.client_id.trim().to_string();
            if cid.is_empty() {
                return respond_err(req, 400, "Host Google OAuth Client ID is not configured yet");
            }
            let acct_id = st.current_loaded_id.clone();
            let (pending, url) = oauth::start_google_pkce_with_scopes(
                &cid,
                &redirect_uri,
                oauth::YOUTUBE_READONLY_SCOPES,
                &acct_id,
            );
            st.pending_yt_oauth.insert(pending.state.clone(), pending);
            if st.pending_yt_oauth.len() > 24 {
                if let Some(old_k) = st.pending_yt_oauth.keys().next().cloned() {
                    st.pending_yt_oauth.remove(&old_k);
                }
            }
            st.save();
            (cid, url)
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "auth_url": auth_url, "client_id": client_id, "redirect_uri": redirect_uri }),
        );
        return;
    }

    // GET /api/oauth/youtube/callback?code=...&state=...
    if method == Method::Get && path_only == "/api/oauth/youtube/callback" {
        let mut code = String::new();
        let mut state_param = String::new();
        let mut err_param = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if let Ok(dec) = percent_decode_str(v).decode_utf8() {
                    match k {
                        "code" => code = dec.into_owned(),
                        "state" => state_param = dec.into_owned(),
                        "error" => err_param = dec.into_owned(),
                        _ => {}
                    }
                }
            }
        }
        let html_page = |ok: bool, title: &str, msg: &str| {
            let accent = if ok { "#34D399" } else { "#F87171" };
            let auto_close = if ok {
                "<script>try{if(window.opener){window.opener.postMessage('sango-yt-oauth-ok','*');setTimeout(()=>window.close(),900);}else{setTimeout(()=>location.replace('/?yt_oauth=ok'),900);}}catch(e){setTimeout(()=>location.replace('/?yt_oauth=ok'),900);}</script>"
            } else {
                ""
            };
            format!(
                "<!doctype html><html><head><meta charset='utf-8'><title>Sango YouTube Sign-In</title>\
                <style>body{{margin:0;min-height:100vh;display:grid;place-items:center;background:#0F1117;color:#F8FAFC;font-family:Inter,-apple-system,sans-serif}}\
                .card{{max-width:420px;padding:24px 28px;border-radius:18px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);text-align:center}}\
                h2{{margin:0 0 8px;font-size:17px;color:{}}}p{{margin:0;font-size:13px;color:#94A3B8;line-height:1.5}}</style></head>\
                <body><div class='card'><h2>{}</h2><p>{}</p></div>{}</body></html>",
                accent, title, msg, auto_close
            )
        };
        if !err_param.is_empty() {
            let resp = Response::from_string(html_page(false, "YouTube Sign-in Cancelled", &err_param))
                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
            let _ = req.respond(resp);
            return;
        }
        let (pending_opt, cid, csec) = {
            let mut st = state_arc.lock().unwrap();
            (
                st.pending_yt_oauth.remove(&state_param),
                st.google_oauth.client_id.clone(),
                st.google_oauth.client_secret.clone(),
            )
        };
        let Some(pending) = pending_opt else {
            let resp = Response::from_string(html_page(false, "Session Expired", "Please click Sign in with Google again in ImmersionTube."))
                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
            let _ = req.respond(resp);
            return;
        };
        if pending.state != state_param || code.is_empty() {
            let resp = Response::from_string(html_page(false, "Invalid OAuth State", "State mismatch — please retry from Sango."))
                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
            let _ = req.respond(resp);
            return;
        }
        match oauth::exchange_youtube_code(&cid, &csec, &code, &pending) {
            Ok(mut toks) => {
                let email = toks.email.clone();
                let acct_id = if pending.account_id.is_empty() {
                    "default".to_string()
                } else {
                    pending.account_id.clone()
                };
                {
                    let mut st = state_arc.lock().unwrap();
                    if toks.refresh_token.is_empty() {
                        if let Some(prev) = st.profile_yt_oauth.get(&acct_id) {
                            toks.refresh_token = prev.refresh_token.clone();
                        }
                    }
                    st.profile_yt_oauth.insert(acct_id, toks);
                    st.save();
                }
                let msg = if email.is_empty() {
                    "YouTube connected! Syncing your Japanese subscriptions & fresh recommendations…".to_string()
                } else {
                    format!("Connected {}! Syncing your Japanese subscriptions & fresh recommendations…", email)
                };
                let resp = Response::from_string(html_page(true, "YouTube Connected ✓", &msg))
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                let _ = req.respond(resp);
            }
            Err(e) => {
                let resp = Response::from_string(html_page(false, "YouTube OAuth Failed", &e))
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                let _ = req.respond(resp);
            }
        }
        return;
    }

    // POST /api/oauth/youtube/sync (Pulls Japanese subscriptions + liked-video taste signals from YouTube Data API v3 — NO watch history!)
    if method == Method::Post && path_only == "/api/oauth/youtube/sync" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::json!({}));
        let filter_jp = v["filter_japanese"].as_bool().unwrap_or(true);

        let (acct_id, cid, csec, mut toks) = {
            let st = state_arc.lock().unwrap();
            let id = caller_acct_id.clone();
            let Some(t) = st.profile_yt_oauth.get(&id).cloned() else {
                return respond_err(req, 400, "Connect YouTube with Google OAuth first");
            };
            (id, st.google_oauth.client_id.clone(), st.google_oauth.client_secret.clone(), t)
        };

        let now = oauth::now_unix_secs();
        if toks.access_token.trim().is_empty() || now >= toks.expires_at_unix.saturating_sub(60) {
            if let Err(e) = oauth::refresh_youtube_token(&cid, &csec, &mut toks) {
                return respond_err(req, 401, &e);
            }
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&acct_id);
            st.profile_yt_oauth.insert(acct_id.clone(), toks.clone());
            st.save();
        }
        let access_token = toks.access_token.clone();

        fn yt_has_jp(s: &str) -> bool {
            s.chars().any(|c| {
                ('\u{3040}'..='\u{309F}').contains(&c)
                    || ('\u{30A0}'..='\u{30FF}').contains(&c)
                    || ('\u{4E00}'..='\u{9FFF}').contains(&c)
            })
        }
        fn yt_has_jp_kw(s: &str) -> bool {
            let l = s.to_ascii_lowercase();
            ["nihongo", "japanese", "tokyo", "osaka", "kyoto", "kanji", "anime", "manga", "vtuber", "hololive", "nijisanji", "dogen", "sambon", "kiku"]
                .iter()
                .any(|k| l.contains(k))
        }

        // 1. Paginate YouTube subscriptions (up to 10 pages = 500 channels)
        let mut raw_subs: Vec<(String, String, String, String)> = Vec::new();
        let mut next_page: Option<String> = None;
        for _ in 0..10 {
            let mut url = "https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=50".to_string();
            if let Some(ref pt) = next_page {
                url.push_str("&pageToken=");
                url.push_str(pt);
            }
            let (status, resp_body) = match oauth::https_get_bearer(&url, &access_token) {
                Ok(r) => r,
                Err(e) => return respond_err(req, 502, &e),
            };
            if status == 401 {
                return respond_err(req, 401, "YouTube OAuth token expired — please reconnect Google");
            }
            if status < 200 || status >= 300 {
                return respond_err(
                    req,
                    502,
                    &format!("YouTube Data API error HTTP {}: {}", status, resp_body.chars().take(240).collect::<String>()),
                );
            }
            let j: serde_json::Value = match serde_json::from_str(&resp_body) {
                Ok(x) => x,
                Err(_) => break,
            };
            if let Some(items) = j["items"].as_array() {
                for it in items {
                    let sn = &it["snippet"];
                    let ch_id = sn["resourceId"]["channelId"].as_str().unwrap_or("").trim().to_string();
                    let title = sn["title"].as_str().unwrap_or("").trim().to_string();
                    let desc = sn["description"].as_str().unwrap_or("").trim().to_string();
                    let pfp = sn["thumbnails"]["medium"]["url"]
                        .as_str()
                        .or_else(|| sn["thumbnails"]["default"]["url"].as_str())
                        .unwrap_or("")
                        .to_string();
                    if !ch_id.is_empty() {
                        raw_subs.push((ch_id, title, desc, pfp));
                    }
                }
            }
            next_page = j["nextPageToken"]
                .as_str()
                .map(|s| s.to_string())
                .filter(|s| !s.is_empty());
            if next_page.is_none() {
                break;
            }
        }

        // 2. Fetch Liked Videos (myRating=like, max 50) for fresh adjacent taste signals (NO watch history!)
        let mut liked_jp_ids: Vec<String> = Vec::new();
        let mut liked_ch_ids: Vec<String> = Vec::new();
        let mut taste_keywords: Vec<String> = Vec::new();
        if let Ok((200, like_body)) = oauth::https_get_bearer(
            "https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=50",
            &access_token,
        ) {
            if let Ok(lj) = serde_json::from_str::<serde_json::Value>(&like_body) {
                if let Some(items) = lj["items"].as_array() {
                    let mut seen_kw: std::collections::HashSet<String> = std::collections::HashSet::new();
                    for it in items {
                        let vid = it["id"].as_str().unwrap_or("").trim().to_string();
                        let sn = &it["snippet"];
                        let title = sn["title"].as_str().unwrap_or("");
                        let ch_title = sn["channelTitle"].as_str().unwrap_or("");
                        let ch_id = sn["channelId"].as_str().unwrap_or("").trim().to_string();
                        let default_lang = sn["defaultAudioLanguage"]
                            .as_str()
                            .or_else(|| sn["defaultLanguage"].as_str())
                            .unwrap_or("");
                        // Hard-reject explicitly non-Japanese audio languages (blocks auto-dubbed English videos like RealLifeLore!)
                        if !default_lang.is_empty() && !default_lang.starts_with("ja") {
                            continue;
                        }
                        let is_jp = default_lang.starts_with("ja")
                            || yt_has_jp(title)
                            || yt_has_jp(ch_title);
                        if !is_jp {
                            continue;
                        }
                        if youtube::is_valid_yt_id(&vid) && !liked_jp_ids.contains(&vid) {
                            liked_jp_ids.push(vid);
                        }
                        if !ch_id.is_empty() && !liked_ch_ids.contains(&ch_id) {
                            liked_ch_ids.push(ch_id);
                        }
                        if let Some(tags) = sn["tags"].as_array() {
                            for t in tags.iter().take(4) {
                                if let Some(ts) = t.as_str() {
                                    let clean = ts.trim();
                                    if clean.chars().count() >= 2
                                        && clean.chars().count() <= 16
                                        && yt_has_jp(clean)
                                        && seen_kw.insert(clean.to_string())
                                        && taste_keywords.len() < 24
                                    {
                                        taste_keywords.push(clean.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // 3. Filter Japanese channels & merge into profile's yt_subscriptions + yt_oauth_taste
        let total_scanned = raw_subs.len();
        let mut added = 0usize;
        let mut skipped_non_jp = 0usize;
        let now_rfc = timeutil::now_utc_rfc3339();
        let (pub_cfg, subs_after) = {
            let mut st = state_arc.lock().unwrap();
            // CRITICAL: Re-select the requesting user's account before writing & returning public_config!
            // Another user's background poll (e.g. /api/dms/poll) may have switched current_loaded_id during the YouTube API fetch.
            let _ = st.switch_account(&acct_id);
            {
                let blocked_snap = st.data.config.yt_blocked_channels.clone();
                let list = &mut st.data.config.yt_subscriptions;
                for (ch_id, title, desc, pfp) in raw_subs {
                    let t_lc = title.trim().to_ascii_lowercase();
                    if blocked_snap.iter().any(|b| {
                        (!ch_id.is_empty() && b.channel_id == ch_id)
                            || (!t_lc.is_empty() && b.name.trim().to_ascii_lowercase() == t_lc)
                    }) {
                        skipped_non_jp += 1;
                        continue;
                    }
                    let is_jp = if !filter_jp {
                        true
                    } else if yt_has_jp(&title) || yt_has_jp(&desc) || yt_has_jp_kw(&title) {
                        true
                    } else if liked_ch_ids.contains(&ch_id) {
                        youtube::is_native_japanese_channel(&ch_id, &title)
                    } else {
                        false
                    };
                    if !is_jp {
                        skipped_non_jp += 1;
                        continue;
                    }
                    if let Some(existing) = list.iter_mut().find(|x| x.channel_id == ch_id) {
                        if existing.pfp.is_empty() && !pfp.is_empty() {
                            existing.pfp = pfp;
                        }
                        if existing.name.is_empty() && !title.is_empty() {
                            existing.name = title;
                        }
                    } else {
                        list.push(crate::models::YtSubscription {
                            channel_id: ch_id,
                            name: if title.is_empty() { "YouTube Channel".into() } else { title },
                            pfp,
                            subscribed_at: now_rfc.clone(),
                        });
                        added += 1;
                    }
                }
            }
            st.data.config.yt_oauth_taste = crate::models::YtOAuthTaste {
                liked_video_ids: liked_jp_ids.clone(),
                liked_channel_ids: liked_ch_ids.clone(),
                taste_keywords: taste_keywords.clone(),
                synced_at: now_rfc.clone(),
            };
            if let Some(t) = st.profile_yt_oauth.get_mut(&acct_id) {
                t.synced_at = now_rfc.clone();
            }
            st.yt_cat_cache.clear();
            st.save();
            (st.public_config(), st.data.config.yt_subscriptions.clone())
        };

        respond_json(req, 200, &serde_json::json!({
            "ok": true,
            "total_scanned": total_scanned,
            "added": added,
            "skipped_non_jp": skipped_non_jp,
            "liked_jp_count": liked_jp_ids.len(),
            "taste_keywords_count": taste_keywords.len(),
            "subscriptions": subs_after,
            "config": pub_cfg,
        }));
        return;
    }

    // POST /api/oauth/youtube/disconnect
    if method == Method::Post && path_only == "/api/oauth/youtube/disconnect" {
        let pub_cfg = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let id = caller_acct_id.clone();
            st.profile_yt_oauth.remove(&id);
            st.data.config.yt_oauth_taste = crate::models::YtOAuthTaste::default();
            st.yt_cat_cache.clear();
            st.save();
            st.public_config()
        };
        respond_json(req, 200, &serde_json::json!({ "ok": true, "config": pub_cfg }));
        return;
    }

    // POST /api/toggl/flush (called on app close or manually to batch-commit all pending local entries + cloud profile push)
    if method == Method::Post && path_only == "/api/toggl/flush" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: SessionStopReq = serde_json::from_str(&body).unwrap_or_default();
        let _ = stop_active_session_internal(&state_arc, Some(&caller_acct_id), Some(&parsed));
        let st_bg = Arc::clone(&state_arc);
        let flush_acct = caller_acct_id.clone();
        thread::spawn(move || {
            let _ = flush_pending_toggl(&st_bg, Some(&flush_acct));
            let _ = sync_cloud_profile_internal(&st_bg, &flush_acct, false);
        });
        respond_json(req, 200, &serde_json::json!({ "flushing": true }));
        return;
    }

    // POST /api/toggl/test
    if method == Method::Post && path_only == "/api/toggl/test" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: TogglTestReq =
            serde_json::from_str(&body).unwrap_or(TogglTestReq { token: None });
        let token = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            parsed
                .token
                .filter(|t| !t.trim().is_empty())
                .unwrap_or_else(|| st.data.config.toggl_api_token.clone())
        };
        match toggl::test_connection(&token) {
            Ok(res) => {
                // Persist token + default workspace if none set yet
                let pub_cfg = {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&caller_acct_id);
                    st.data.config.toggl_api_token = token.trim().to_string();
                    if st.data.config.toggl_workspace_id.is_none() {
                        if let Some(wid) = res.default_workspace_id {
                            st.data.config.toggl_workspace_id = Some(wid);
                            if let Some(w) = res.workspaces.iter().find(|w| w.id == wid) {
                                st.data.config.toggl_workspace_name = w.name.clone();
                            }
                        }
                    }
                    st.save();
                    st.public_config()
                };
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "toggl": res, "config": pub_cfg }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // GET /api/toggl/projects?workspace_id=...
    if method == Method::Get && path_only == "/api/toggl/projects" {
        let wid: Option<i64> = query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            if k == "workspace_id" {
                v.parse().ok()
            } else {
                None
            }
        });
        let (token, fallback_wid) = {
            let st = state_arc.lock().unwrap();
            (
                st.data.config.toggl_api_token.clone(),
                st.data.config.toggl_workspace_id,
            )
        };
        let Some(workspace_id) = wid.or(fallback_wid) else {
            return respond_err(req, 400, "Missing workspace_id");
        };
        match toggl::get_projects(&token, workspace_id) {
            Ok(projects) => respond_json(req, 200, &serde_json::json!({ "projects": projects })),
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // ================= LIGHTWEIGHT MAGNET SEEDER API =================
    if method == Method::Get && path_only == "/api/seeder/status" {
        let (app_root, media_root) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), st.media_root.clone())
        };
        let newly = crate::seeder::auto_catalogue_completed(&app_root, &media_root);
        if !newly.is_empty() {
            state_arc.lock().unwrap().rescan();
            for sid in &newly {
                spawn_auto_match_subtitles(&state_arc, sid.clone());
            }
        }
        let st = crate::seeder::get_status(&app_root);
        let (ingest_jobs, r2_total_bytes, r2_file_count, r2_offload_status) = {
            let s = state_arc.lock().unwrap();
            let bytes: u64 = s.remote_media.iter().map(|m| m.size).sum();
            (
                s.ingest_jobs.clone(),
                bytes,
                s.remote_media.len(),
                s.r2_offload_status.clone(),
            )
        };
        let r2_gb = (r2_total_bytes as f64) / 1_000_000_000.0;
        let billable_gb = (r2_gb - 10.0).max(0.0);
        let monthly_cost_usd = billable_gb * 0.015;
        respond_json(
            req,
            200,
            &serde_json::json!({
                "aria2_available": st.aria2_available,
                "daemon_running": st.daemon_running,
                "version": st.version,
                "global_upload_speed": st.global_upload_speed,
                "global_download_speed": st.global_download_speed,
                "active_count": st.active_count,
                "items": st.items,
                "newly_catalogued": newly,
                "ingest_jobs": ingest_jobs,
                "r2_storage": {
                    "total_bytes": r2_total_bytes,
                    "gb": r2_gb,
                    "file_count": r2_file_count,
                    "free_tier_gb": 10.0,
                    "monthly_cost_usd": monthly_cost_usd,
                    "offload_status": r2_offload_status
                }
            }),
        );
        return;
    }

    if method == Method::Post && path_only == "/api/seeder/catalogue" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let gid = parsed.get("gid").and_then(|v| v.as_str()).unwrap_or("");
        if gid.is_empty() {
            return respond_err(req, 400, "Missing gid");
        }
        let (app_root, media_root) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), st.media_root.clone())
        };
        match crate::seeder::catalogue_gid(&app_root, &media_root, gid) {
            Ok(cat) => {
                state_arc.lock().unwrap().rescan();
                spawn_auto_match_subtitles(&state_arc, cat.series_id.clone());
                spawn_offload_series_to_r2(&state_arc, cat.series_id.clone());
                let st = crate::seeder::get_status(&app_root);
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "catalogued": cat, "seeder": st }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Post && path_only == "/api/seeder/start" {
        let app_root = state_arc.lock().unwrap().app_root.clone();
        match crate::seeder::ensure_daemon(&app_root) {
            Ok(_) => {
                let st = crate::seeder::get_status(&app_root);
                respond_json(req, 200, &serde_json::json!({ "ok": true, "seeder": st }));
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Post && path_only == "/api/seeder/seed-series" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let anime_id = parsed
            .get("anime_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if anime_id.is_empty() {
            return respond_err(req, 400, "Missing anime_id");
        }
        let (app_root, series_dir, title) = {
            let st = state_arc.lock().unwrap();
            let title = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone())
                .unwrap_or_else(|| anime_id.clone());
            (st.app_root.clone(), st.media_root.join(&anime_id), title)
        };
        match crate::seeder::seed_local_path(&app_root, &series_dir, Some(&title)) {
            Ok(created) => {
                let st = crate::seeder::get_status(&app_root);
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "created": created, "seeder": st }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Post && path_only == "/api/seeder/seed-path" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let raw_path = parsed
            .get("path")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if raw_path.is_empty() {
            return respond_err(req, 400, "Enter a file or folder path to seed");
        }
        let expanded = if let Some(rest) = raw_path.strip_prefix("~/") {
            if let Ok(home) = std::env::var("HOME") {
                PathBuf::from(home).join(rest)
            } else {
                PathBuf::from(&raw_path)
            }
        } else {
            PathBuf::from(&raw_path)
        };
        let name_opt = parsed
            .get("name")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let app_root = state_arc.lock().unwrap().app_root.clone();
        match crate::seeder::seed_local_path(&app_root, &expanded, name_opt.as_deref()) {
            Ok(created) => {
                let st = crate::seeder::get_status(&app_root);
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "created": created, "seeder": st }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Post && path_only == "/api/seeder/add-magnet" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let magnet = parsed
            .get("magnet")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let dir_opt = parsed
            .get("dir")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let target_series = parsed
            .get("target_series")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let app_root = state_arc.lock().unwrap().app_root.clone();
        match crate::seeder::add_magnet(&app_root, &magnet, dir_opt.as_deref(), target_series.as_deref()) {
            Ok(gid) => {
                let st = crate::seeder::get_status(&app_root);
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "gid": gid, "seeder": st }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Post && path_only == "/api/seeder/add-torrent" {
        let fname = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Filename"))
            .map(|h| {
                percent_decode_str(h.value.as_str())
                    .decode_utf8()
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| h.value.as_str().to_string())
            })
            .filter(|s| !s.is_empty());
        let target_series = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Target-Series"))
            .map(|h| {
                percent_decode_str(h.value.as_str())
                    .decode_utf8()
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| h.value.as_str().to_string())
            })
            .filter(|s| !s.is_empty());
        let mut bytes = Vec::new();
        if let Err(e) = req.as_reader().read_to_end(&mut bytes) {
            return respond_err(req, 400, &format!("Failed reading .torrent body: {}", e));
        }
        let app_root = state_arc.lock().unwrap().app_root.clone();
        match crate::seeder::add_torrent_bytes(&app_root, &bytes, fname.as_deref(), None, target_series.as_deref()) {
            Ok(gid) => {
                let st = crate::seeder::get_status(&app_root);
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "gid": gid, "seeder": st }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Post && path_only == "/api/seeder/action" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let action = parsed.get("action").and_then(|v| v.as_str()).unwrap_or("");
        let gid = parsed.get("gid").and_then(|v| v.as_str()).unwrap_or("");
        let info_hash = parsed
            .get("info_hash")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if gid.is_empty() {
            return respond_err(req, 400, "Missing gid");
        }
        let app_root = state_arc.lock().unwrap().app_root.clone();
        let res = match action {
            "pause" => crate::seeder::pause_gid(&app_root, gid),
            "resume" => crate::seeder::resume_gid(&app_root, gid),
            "remove" => crate::seeder::remove_gid(&app_root, gid, info_hash),
            _ => Err("Unknown action".into()),
        };
        match res {
            Ok(_) => {
                let st = crate::seeder::get_status(&app_root);
                respond_json(req, 200, &serde_json::json!({ "ok": true, "seeder": st }));
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Get && path_only.starts_with("/api/seeder/torrent/") {
        let tail = path_only
            .trim_start_matches("/api/seeder/torrent/")
            .trim_end_matches(".torrent");
        let app_root = state_arc.lock().unwrap().app_root.clone();
        if let Some(bytes) = crate::seeder::read_torrent_file(&app_root, tail) {
            let mut resp = Response::from_data(bytes).with_status_code(200);
            if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"application/x-bittorrent"[..])
            {
                resp = resp.with_header(h);
            }
            let disp = format!("attachment; filename=\"{}.torrent\"", tail);
            if let Ok(h) = Header::from_bytes(&b"Content-Disposition"[..], disp.as_bytes()) {
                resp = resp.with_header(h);
            }
            let _ = req.respond(resp);
        } else {
            respond_err(req, 404, "Torrent file not found");
        }
        return;
    }

    // POST /api/subs/match-kitsunekko — Match & download Japanese subtitles from Ajatt-Tools/kitsunekko-mirror
    if method == Method::Post && path_only == "/api/subs/match-kitsunekko" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let anime_id = parsed
            .get("anime_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if anime_id.is_empty() {
            return respond_err(req, 400, "Missing anime_id");
        }
        let query_opt = parsed
            .get("query")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let (app_root, media_root, series_opt) = {
            let st = state_arc.lock().unwrap();
            let s = st.library.iter().find(|a| a.id == anime_id).cloned();
            (st.app_root.clone(), st.media_root.clone(), s)
        };
        let Some(series) = series_opt else {
            return respond_err(req, 404, "Series not found");
        };
        // Step 0: Refresh official AniList + TVMaze series metadata, cover art & ALL episode titles!
        let _ = crate::kitsunekko::fetch_series_metadata_and_cover(&media_root, &series);
        // Tier 1: Extract frame-accurate embedded Japanese/bilingual subs directly from local MKV/MP4 first!
        let mut embedded_extracted = 0usize;
        let force_reextract = parsed.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
        for ep in series.episodes.iter().filter(|e| e.available) {
            if ep.has_subtitles && !force_reextract {
                continue;
            }
            if let Some(ref fname) = ep.filename {
                let mp = media_root.join(&series.id).join(fname);
                if mp.is_file() {
                    let stem = Path::new(fname)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or(&ep.id);
                    let out_srt = media_root.join(&series.id).join(format!("{}.srt", stem));
                    if (!ep.has_subtitles || force_reextract)
                        && crate::subs::extract_embedded_jp_subtitles(&mp, &out_srt)
                    {
                        embedded_extracted += 1;
                    }
                    let _ = crate::subs::ensure_japanese_default_audio(&mp);
                }
            }
        }
        if embedded_extracted > 0 {
            state_arc.lock().unwrap().rescan();
        }
        let refreshed_series = {
            let st = state_arc.lock().unwrap();
            st.library.iter().find(|a| a.id == anime_id).cloned().unwrap_or(series)
        };
        match crate::kitsunekko::match_series_subtitles(
            &app_root,
            &media_root,
            &refreshed_series,
            query_opt.as_deref(),
        ) {
            Ok(mut res) => {
                res.downloaded += embedded_extracted;
                let lib = {
                    let mut st = state_arc.lock().unwrap();
                    if res.downloaded > 0 || embedded_extracted > 0 {
                        st.rescan();
                    }
                    st.library.clone()
                };
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "match": res, "library": lib }),
                );
            }
            Err(e) => {
                if embedded_extracted > 0 {
                    let lib = {
                        let mut st = state_arc.lock().unwrap();
                        st.rescan();
                        st.library.clone()
                    };
                    respond_json(
                        req,
                        200,
                        &serde_json::json!({
                            "ok": true,
                            "match": {
                                "anime_id": anime_id,
                                "matched_folder": "Embedded MKV JP Subtitles",
                                "downloaded": embedded_extracted,
                                "skipped_existing": 0
                            },
                            "library": lib
                        }),
                    );
                } else {
                    respond_err(req, 400, &e);
                }
            }
        }
        return;
    }

    respond_err(req, 404, "Not found");
}

pub fn run_server(port: u16, state: Arc<Mutex<SharedState>>) -> Result<(u16, Server), String> {
    // One-shot startup canonicalization across ALL accounts once JMdict finishes loading
    // (ZERO nested locks: snapshot vocab -> canonicalize under jmdict lock -> re-apply under state lock!)
    {
        let st_clone = Arc::clone(&state);
        thread::spawn(move || {
            for _ in 0..80 {
                let jm_arc = Arc::clone(&st_clone.lock().unwrap().jmdict);
                let ready = jm_arc.lock().unwrap().is_some();
                if ready {
                    let acct_ids: Vec<String> = {
                        let st = st_clone.lock().unwrap();
                        st.accounts.accounts.iter().map(|a| a.id.clone()).collect()
                    };
                    for aid in acct_ids {
                        let mut snap_vocab = {
                            let st = st_clone.lock().unwrap();
                            st.get_profile_live(&aid).vocab
                        };
                        let changed = {
                            let jm_g = jm_arc.lock().unwrap();
                            if let Some(ref jm) = *jm_g {
                                snap_vocab.canonicalize_with_dict(jm)
                            } else {
                                0
                            }
                        };
                        if changed > 0 {
                            let applied = {
                                let mut st = st_clone.lock().unwrap();
                                let prev_id = st.current_loaded_id.clone();
                                let mut did = false;
                                if st.ensure_loaded_account(&aid) {
                                    // Only apply if no live edits happened during canonicalization!
                                    if st.vocab.updated_at == snap_vocab.updated_at {
                                        st.vocab = snap_vocab;
                                        let _ = st.save_vocab_and_profile();
                                        did = true;
                                    }
                                    let _ = st.ensure_loaded_account(&prev_id);
                                }
                                did
                            };
                            if applied {
                                trigger_cloud_sync_async(&st_clone, &aid);
                            }
                        }
                    }
                    break;
                }
                thread::sleep(std::time::Duration::from_millis(150));
            }
        });
    }
    for p in port..port.saturating_add(25) {
        let addr = format!("127.0.0.1:{}", p);
        if let Ok(server) = Server::http(&addr) {
            return Ok((p, server));
        }
    }
    Err(format!("Could not bind to localhost starting at port {}", port))
}

pub fn serve_loop(server: Server, state: Arc<Mutex<SharedState>>) {
    // Autonomous background torrent auto-catalogue + ingest + resumable Cloudflare R2 offload + SSD cleanup!
    spawn_background_r2_offloader(&state);
    spawn_background_library_skip_scanner(&state);
    // Background startup cloud profile pull & lossless union-merge (if Cloudflare Worker URL is configured)
    {
        let st_boot = Arc::clone(&state);
        thread::spawn(move || {
            // Wait briefly for JMdict to finish loading so boot cloud merge canonicalizes cleanly in one pass
            for _ in 0..50 {
                let jm_arc = Arc::clone(&st_boot.lock().unwrap().jmdict);
                if jm_arc.lock().unwrap().is_some() {
                    break;
                }
                thread::sleep(std::time::Duration::from_millis(150));
            }
            let boot_acct_ids: Vec<String> = {
                let st = st_boot.lock().unwrap();
                st.accounts.accounts.iter().map(|a| a.id.clone()).collect()
            };
            for aid in boot_acct_ids {
                let _ = sync_cloud_profile_internal(&st_boot, &aid, true);
            }
            // Auto-backfill missing anime cover thumbnails & AniList series metadata in the background
            let (media_root, missing): (PathBuf, Vec<AnimeSeries>) = {
                let st = st_boot.lock().unwrap();
                let list = st
                    .library
                    .iter()
                    .filter(|a| {
                        a.id != "example-japanese-stories"
                            && (!a.has_cover || !st.media_root.join(&a.id).join("series_meta.json").is_file())
                    })
                    .cloned()
                    .collect();
                (st.media_root.clone(), list)
            };
            let mut got_any = false;
            for series in missing {
                if let Ok(true) = crate::kitsunekko::fetch_anime_cover(&media_root, &series) {
                    got_any = true;
                }
                thread::sleep(std::time::Duration::from_millis(350));
            }
            if got_any {
                st_boot.lock().unwrap().rescan();
            }
        });
    }
    // Airgapped Toggl + Cloud Profile periodic batch-sync thread (commits every 15 min)
    {
        let st_cycle = Arc::clone(&state);
        thread::spawn(move || loop {
            thread::sleep(std::time::Duration::from_secs(900));
            let acct_ids: Vec<String> = {
                let st = st_cycle.lock().unwrap();
                st.accounts.accounts.iter().map(|a| a.id.clone()).collect()
            };
            for aid in acct_ids {
                let _ = flush_pending_toggl(&st_cycle, Some(&aid));
                let _ = sync_cloud_profile_internal(&st_cycle, &aid, false);
            }
        });
    }
    // Background magnet auto-resume & auto-cataloguer (links completed downloads into media/<series>/ & rescans)
    {
        let st_seed = Arc::clone(&state);
        thread::spawn(move || {
            let init_root = st_seed.lock().unwrap().app_root.clone();
            crate::seeder::auto_resume_if_cached(&init_root);
            loop {
                thread::sleep(std::time::Duration::from_secs(12));
                let (app_root, media_root) = {
                    let st = st_seed.lock().unwrap();
                    (st.app_root.clone(), st.media_root.clone())
                };
                let newly = crate::seeder::auto_catalogue_completed(&app_root, &media_root);
                if !newly.is_empty() {
                    st_seed.lock().unwrap().rescan();
                    for sid in newly {
                        spawn_auto_match_subtitles(&st_seed, sid);
                    }
                }
            }
        });
    }
    for req in server.incoming_requests() {
        let st = Arc::clone(&state);
        thread::spawn(move || {
            handle_request(req, st);
        });
    }
}

/// Samples two vibrant atmospheric hex colors from any image URL or local file using ffmpeg (zero CORS issues!).
fn sample_vibrant_palette(src: &str) -> Option<(String, String)> {
    let out = Command::new("ffmpeg")
        .args([
            "-v", "error", "-i", src,
            "-vframes", "1", "-vf", "scale=24:24:flags=area",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ])
        .output()
        .ok()?;
    if !out.status.success() || out.stdout.len() < 3 * 16 {
        return None;
    }
    let rgb_to_hsl = |r: f32, g: f32, b: f32| -> (f32, f32, f32) {
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        let l = (max + min) * 0.5;
        let d = max - min;
        if d < 1e-4 {
            return (0.0, 0.0, l);
        }
        let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
        let h = if (max - r).abs() < 1e-4 {
            ((g - b) / d + if g < b { 6.0 } else { 0.0 }) * 60.0
        } else if (max - g).abs() < 1e-4 {
            ((b - r) / d + 2.0) * 60.0
        } else {
            ((r - g) / d + 4.0) * 60.0
        };
        (h % 360.0, s, l)
    };
    let hsl_to_hex = |h: f32, s: f32, l: f32| -> String {
        let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
        let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
        let m = l - c * 0.5;
        let (r1, g1, b1) = match (h as i32) % 360 {
            0..=59 => (c, x, 0.0),
            60..=119 => (x, c, 0.0),
            120..=179 => (0.0, c, x),
            180..=239 => (0.0, x, c),
            240..=299 => (x, 0.0, c),
            _ => (c, 0.0, x),
        };
        let to_u8 = |v: f32| ((v + m).clamp(0.0, 1.0) * 255.0).round() as u8;
        format!("#{:02X}{:02X}{:02X}", to_u8(r1), to_u8(g1), to_u8(b1))
    };

    // 18 hue buckets (20 deg each) weighted by vibrancy = saturation * mid-luminance
    let mut bucket_w = [0.0f32; 18];
    let mut bucket_s = [0.0f32; 18];
    let mut bucket_l = [0.0f32; 18];
    let mut bucket_h = [0.0f32; 18];
    for px in out.stdout.chunks_exact(3) {
        let (r, g, b) = (px[0] as f32 / 255.0, px[1] as f32 / 255.0, px[2] as f32 / 255.0);
        let (h, s, l) = rgb_to_hsl(r, g, b);
        if s < 0.14 || l < 0.12 || l > 0.90 {
            continue;
        }
        let lum_score = 1.0 - (l - 0.52).abs() * 1.4;
        let w = (s * s) * lum_score.max(0.15);
        let bi = ((h / 20.0).floor() as usize).min(17);
        bucket_w[bi] += w;
        bucket_s[bi] += s * w;
        bucket_l[bi] += l * w;
        bucket_h[bi] += h * w;
    }
    let mut order: Vec<usize> = (0..18).filter(|&i| bucket_w[i] > 0.01).collect();
    order.sort_by(|&a, &b| bucket_w[b].partial_cmp(&bucket_w[a]).unwrap_or(std::cmp::Ordering::Equal));
    let b1 = *order.first()?;
    let h1 = (bucket_h[b1] / bucket_w[b1]) % 360.0;
    let s1 = (bucket_s[b1] / bucket_w[b1]).clamp(0.52, 0.86);
    let l1 = (bucket_l[b1] / bucket_w[b1]).clamp(0.48, 0.62);
    let c1 = hsl_to_hex(h1, s1, l1);

    let b2_opt = order.iter().skip(1).copied().find(|&bi| {
        let h2 = bucket_h[bi] / bucket_w[bi];
        let diff = (h1 - h2).abs();
        diff.min(360.0 - diff) >= 36.0
    });
    let c2 = if let Some(b2) = b2_opt {
        let h2 = (bucket_h[b2] / bucket_w[b2]) % 360.0;
        let s2 = (bucket_s[b2] / bucket_w[b2]).clamp(0.48, 0.82);
        let l2 = (bucket_l[b2] / bucket_w[b2]).clamp(0.46, 0.60);
        hsl_to_hex(h2, s2, l2)
    } else {
        hsl_to_hex((h1 + 42.0) % 360.0, s1.clamp(0.46, 0.78), (l1 - 0.04).clamp(0.44, 0.58))
    };
    Some((c1, c2))
}

/// Silently queues background FLUX.2 Klein 4B card art extension for up to 4 cards lacking full-bleed `card_art_url`.
fn ensure_missing_card_art_async(
    state_arc: &Arc<Mutex<SharedState>>,
    acct_id: &str,
    cards: &[MingoCard],
) {
    let mut queued = 0usize;
    for c in cards {
        if queued >= 4 {
            break;
        }
        if !c.card_art_url.is_empty() || c.image_url.is_empty() {
            continue;
        }
        let key = format!("{}:{}", acct_id, c.id);
        let already = state_arc.lock().unwrap().card_art_inflight.contains(&key);
        if already {
            continue;
        }
        queued += 1;
        spawn_card_art_extension(
            Arc::clone(state_arc),
            acct_id.to_string(),
            c.id.clone(),
            c.image_url.clone(),
            c.source_title.clone(),
        );
    }
}

/// Completely automatic background engine: extends a 16:9 card screenshot into a full-bleed 3:4 Liquid Glass card artifact
/// via Nathan's Cloudflare Workers AI endpoint (FLUX.2 Klein 4B -> FLUX.1 Schnell seamless fallback). Zero UI buttons!
fn spawn_card_art_extension(
    state_arc: Arc<Mutex<SharedState>>,
    acct_id: String,
    card_id: String,
    image_url: String,
    source_title: String,
) {
    let inflight_key = format!("{}:{}", acct_id, card_id);
    let (app_root, worker_url, secret) = {
        let mut st = state_arc.lock().unwrap();
        if !st.card_art_inflight.insert(inflight_key.clone()) {
            return;
        }
        let u = if !st.host_cloud_sync_url.trim().is_empty() {
            st.host_cloud_sync_url.trim().to_string()
        } else {
            st.data.config.cloud_sync_url.trim().to_string()
        };
        (st.app_root.clone(), u, st.cloud_sync_secret.clone())
    };
    if worker_url.is_empty() || secret.is_empty() {
        state_arc.lock().unwrap().card_art_inflight.remove(&inflight_key);
        return;
    }

    thread::spawn(move || {
        let media_dir = app_root.join("data").join("cards").join(&acct_id).join("media");
        let _ = fs::create_dir_all(&media_dir);
        let art_path = media_dir.join(format!("{}_art.jpg", card_id));
        let art_rel_url = format!("/card-media/{}/{}_art.jpg?v={}", acct_id, card_id, timeutil::now_unix_secs());

        // If already generated on disk, just attach it cleanly
        let mut generated = art_path.is_file() && fs::metadata(&art_path).map(|m| m.len() > 2048).unwrap_or(false);
        if !generated {
            let local_src = media_dir.join(format!("{}.jpg", card_id));
            let tmp_src = media_dir.join(format!("{}_src_tmp.jpg", card_id));
            let src_path = if local_src.is_file() {
                Some(local_src.clone())
            } else if image_url.starts_with("http://") || image_url.starts_with("https://") {
                let dl_ok = Command::new("curl")
                    .args([
                        "-sS", "-L", "--max-time", "15", "-A", "Sango/1.0",
                        "-o", &tmp_src.to_string_lossy(),
                        &image_url,
                    ])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);
                if dl_ok && tmp_src.is_file() && fs::metadata(&tmp_src).map(|m| m.len() > 512).unwrap_or(false) {
                    Some(tmp_src.clone())
                } else {
                    None
                }
            } else {
                None
            };

            if let Some(src_p) = src_path {
                // Build a 384x512 (3:4) top-anchored canvas (exact untouched 384x216 snapshot on top + 2px edge-pull stripes below, ZERO blur)
                // so FLUX keeps the original snapshot anchored in exact position & scale and paints crisp anime continuation below it!
                let tmp_canvas = media_dir.join(format!("{}_canvas.jpg", card_id));
                let canvas_ok = Command::new("ffmpeg")
                    .args([
                        "-v", "error", "-y", "-i", &src_p.to_string_lossy(),
                        "-filter_complex",
                        "[0:v]scale=384:216:force_original_aspect_ratio=increase,crop=384:216,split=2[top][row];[row]crop=384:2:0:214,scale=384:296:flags=neighbor[bot];[top][bot]vstack=inputs=2",
                        "-frames:v", "1", "-q:v", "2",
                        &tmp_canvas.to_string_lossy(),
                    ])
                    .status()
                    .map(|s| s.success())
                    .unwrap_or(false);

                let mut ai_raw_ready = false;
                let tmp_req = media_dir.join(format!("{}_ai_req.json", card_id));
                let tmp_ai = media_dir.join(format!("{}_ai_raw.jpg", card_id));
                if canvas_ok && tmp_canvas.is_file() {
                    if let Ok(bytes_canvas) = fs::read(&tmp_canvas) {
                        use base64::Engine;
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes_canvas);
                        let endpoint = format!("{}/ai/extend-card", worker_url.trim_end_matches('/'));
                        let body = serde_json::json!({
                            "image_b64": b64,
                            "title": source_title,
                        });
                        if fs::write(&tmp_req, body.to_string()).is_ok() {
                            let post_ok = Command::new("curl")
                                .args([
                                    "-sS", "--fail", "--max-time", "70",
                                    "-X", "POST",
                                    "-A", "Sango/1.0",
                                    "-H", &format!("Authorization: Bearer {}", secret),
                                    "-H", "Content-Type: application/json",
                                    "-o", &tmp_ai.to_string_lossy(),
                                    "--data-binary", &format!("@{}", tmp_req.to_string_lossy()),
                                    &endpoint,
                                ])
                                .status()
                                .map(|s| s.success())
                                .unwrap_or(false);
                            if post_ok && tmp_ai.is_file() && fs::metadata(&tmp_ai).map(|m| m.len() > 4096).unwrap_or(false) {
                                ai_raw_ready = true;
                            }
                        }
                    }
                }

                // Final 720x960 (3:4) collectible Card Artifact:
                // - Top 720x405: 100% PIXEL-EXACT untouched original anime snapshot (preserved identically to what Anki receives!)
                //   micro-feathered cleanly over just 28px (Y=377..405) into the crisp unblurred AI continuation below (ZERO blur!).
                // - If AI is ever unavailable (e.g. daily neuron cap), keep original snapshot untouched (don't save a blurred fallback!).
                let comp_ok = if ai_raw_ready {
                    Command::new("ffmpeg")
                        .args([
                            "-v", "error", "-y",
                            "-i", &src_p.to_string_lossy(),
                            "-i", &tmp_ai.to_string_lossy(),
                            "-filter_complex",
                            "[1:v]scale=720:960:force_original_aspect_ratio=increase,crop=720:960[bot];[0:v]scale=720:405:force_original_aspect_ratio=increase,crop=720:405,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(Y,377),255,max(0,255*(405-Y)/28))'[top];[bot][top]overlay=0:0,format=yuvj420p",
                            "-frames:v", "1", "-q:v", "2",
                            &art_path.to_string_lossy(),
                        ])
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false)
                } else {
                    false
                };
                if comp_ok && art_path.is_file() {
                    generated = true;
                }
                let _ = fs::remove_file(&tmp_canvas);
                let _ = fs::remove_file(&tmp_req);
                let _ = fs::remove_file(&tmp_ai);
            }
            let _ = fs::remove_file(&tmp_src);
        }

        if generated {
            // Update cards.json for this account
            let cards_file = app_root.join("data").join("cards").join(&acct_id).join("cards.json");
            if let Ok(raw) = fs::read_to_string(&cards_file) {
                if let Ok(mut cards) = serde_json::from_str::<Vec<MingoCard>>(&raw) {
                    let mut touched = false;
                    for c in &mut cards {
                        if c.id == card_id && c.card_art_url != art_rel_url {
                            c.card_art_url = art_rel_url.clone();
                            touched = true;
                        }
                    }
                    if touched {
                        if let Ok(js) = serde_json::to_string_pretty(&cards) {
                            let tmp = cards_file.with_extension("json.tmp");
                            if fs::write(&tmp, &js).is_ok() {
                                let _ = fs::rename(&tmp, &cards_file);
                            }
                        }
                    }
                }
            }
            // Also update any DM card embeds sharing this card_id so live DMs seamlessly upgrade!
            let dms_file = app_root.join("data").join("dms.json");
            if let Ok(raw) = fs::read_to_string(&dms_file) {
                if let Ok(mut dms) = serde_json::from_str::<Vec<DmMessage>>(&raw) {
                    let mut touched = false;
                    for m in &mut dms {
                        if let Some(ref mut c) = m.card {
                            if c.id == card_id && c.card_art_url != art_rel_url {
                                c.card_art_url = art_rel_url.clone();
                                touched = true;
                            }
                        }
                    }
                    if touched {
                        if let Ok(js) = serde_json::to_string_pretty(&dms) {
                            let tmp = dms_file.with_extension("json.tmp");
                            if fs::write(&tmp, &js).is_ok() {
                                let _ = fs::rename(&tmp, &dms_file);
                            }
                        }
                        state_arc.lock().unwrap().dm_version += 1;
                    }
                }
            }
        }

        state_arc.lock().unwrap().card_art_inflight.remove(&inflight_key);
    });
}

#[cfg(test)]
mod vocab_truth_tests {
    use super::*;

    #[test]
    fn test_profile_safe_recovery_from_bak_and_legacy() {
        let dir = std::env::temp_dir().join(format!("sango_prof_test_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        let prof_path = dir.join("profile.json");
        let bak_path = prof_path.with_extension("json.bak");
        let leg_path = dir.join("vocab.json");

        let mut p = UserProfile::default();
        p.vocab.set_status("食べる", "known");
        p.vocab.set_status("分かる", "known");
        fs::write(&bak_path, serde_json::to_string_pretty(&p).unwrap()).unwrap();
        fs::write(&prof_path, "{ truncated json!").unwrap();

        let rec = load_profile_from_disk_safe(&prof_path, None).expect("must recover from .bak");
        assert_eq!(rec.vocab.known.len(), 2);
        assert!(rec.vocab.known.contains("食べる"));

        // Now test legacy data/vocab.json fallback if default profile was wiped to 0 known words
        let empty_p = UserProfile::default();
        fs::write(&prof_path, serde_json::to_string_pretty(&empty_p).unwrap()).unwrap();
        let mut leg_v = VocabStore::default();
        leg_v.set_status("歩く", "known");
        leg_v.set_status("走る", "known");
        leg_v.set_status("飛ぶ", "known");
        leg_v.save(&leg_path);

        let rec2 = load_profile_from_disk_safe(&prof_path, Some(&leg_path)).expect("must recover from legacy vocab");
        assert_eq!(rec2.vocab.known.len(), 3);
        assert!(rec2.vocab.known.contains("歩く"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_multi_account_single_source_of_truth_isolation() {
        let dir = std::env::temp_dir().join(format!("sango_iso_test_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        let mut st = SharedState::load(&dir);

        // Add default user's word
        assert!(st.ensure_loaded_account("default"));
        st.vocab.set_status("食べる", "known");
        let rev_a1 = st.save_vocab_and_profile();
        assert!(rev_a1 >= 2);
        assert!(!st.vocab.updated_at.is_empty());

        // Add second user
        let peer_id = "u-peer-test".to_string();
        st.accounts.accounts.push(AccountRecord {
            id: peer_id.clone(),
            username: "peer".into(),
            display_name: "Peer".into(),
            avatar_color: "#38BDF8".into(),
            avatar_url: String::new(),
            background_url: String::new(),
            pin_hash: String::new(),
            created_at: timeutil::now_utc_rfc3339(),
            onboarded: true,
        });
        st.save_accounts();

        // Switch to peer, add peer-only words, verify non-default updates updated_at/daily_known/rev
        // AND NEVER pollutes default's vocab or data/vocab.json!
        assert!(st.ensure_loaded_account(&peer_id));
        st.vocab.set_status("飲む", "known");
        st.vocab.set_status("寝る", "known");
        let rev_b1 = st.save_vocab_and_profile();
        assert!(rev_b1 >= 2);
        assert!(!st.vocab.updated_at.is_empty());
        assert_eq!(st.vocab.daily_known.values().copied().max(), Some(2));

        // Live single-source-of-truth reads must reflect BOTH accounts accurately while peer is active!
        let live_default = st.get_profile_live("default");
        let live_peer = st.get_profile_live(&peer_id);
        assert_eq!(live_default.vocab.known.len(), 1);
        assert!(live_default.vocab.known.contains("食べる"));
        assert!(!live_default.vocab.known.contains("飲む"));
        assert_eq!(live_peer.vocab.known.len(), 2);
        assert!(live_peer.vocab.known.contains("飲む"));
        assert!(!live_peer.vocab.known.contains("食べる"));

        // Verify legacy data/vocab.json still belongs strictly to default (1 word, NOT peer's 2 words!)
        let disk_leg = VocabStore::load(&dir.join("data").join("vocab.json"));
        assert_eq!(disk_leg.known.len(), 1);
        assert!(disk_leg.known.contains("食べる"));

        let _ = fs::remove_dir_all(&dir);
    }
}
