use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::thread;

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::agent::{self, AgentAction, AgentMessage};
use crate::auth;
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
use crate::vocab::{VocabStore, WordStatus};
use crate::youtube::{self, YoutubeStore};

use crate::ui_loader::{self, UI_HTML};
const FAVICON_SVG: &[u8] = include_bytes!("../../assets/favicon.svg");
const APPLE_TOUCH_ICON_PNG: &[u8] = include_bytes!("../../assets/apple-touch-icon.png");
const ICON_192_PNG: &[u8] = include_bytes!("../../assets/icon-192.png");
const ICON_512_PNG: &[u8] = include_bytes!("../../assets/icon-512.png");
const THREE_MODULE_JS: &[u8] = include_bytes!("../../assets/vendor/three.module.min.js");
const ONI_MASK_BIN: &[u8] = include_bytes!("../../assets/oni_mask.bin");
const MOON_LRO_JPG: &[u8] = include_bytes!("../../assets/moon_lro.jpg");
const WEB_MANIFEST_JSON: &str = r##"{"name":"Sango","short_name":"Sango","description":"Japanese immersion player & vocabulary companion","start_url":"/","display":"standalone","background_color":"#0A0A10","theme_color":"#0A0A10","icons":[{"src":"/icon-192.png?v=coral2","sizes":"192x192","type":"image/png","purpose":"any maskable"},{"src":"/icon-512.png?v=coral2","sizes":"512x512","type":"image/png","purpose":"any maskable"}]}"##;


mod http;
mod media;
mod pipeline_runner;
mod routes_anki;
mod routes_arena;
mod routes_cards;
mod routes_dict_vocab;
mod routes_seeder_oauth;
mod routes_social;
mod routes_yt;
mod scoring;

use http::*;
use media::*;
use pipeline_runner::*;
use scoring::*;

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

/// Lock-free-for-readers wrapper around `RwLock<Option<T>>`:
/// exposes `.lock()` / `.try_lock()` returning shared read guards (so all 80+ dictionary/Sudachi
/// readers run in parallel across CPU cores!) and `.write()` for rare startup/import mutations.
pub struct SharedStore<T>(RwLock<Option<T>>);

impl<T> SharedStore<T> {
    pub fn new(val: Option<T>) -> Self {
        Self(RwLock::new(val))
    }
    pub fn lock(&self) -> std::sync::LockResult<std::sync::RwLockReadGuard<'_, Option<T>>> {
        self.0.read()
    }
    #[allow(dead_code)]
    pub fn try_lock(&self) -> std::sync::TryLockResult<std::sync::RwLockReadGuard<'_, Option<T>>> {
        self.0.try_read()
    }
    pub fn write(&self) -> std::sync::LockResult<std::sync::RwLockWriteGuard<'_, Option<T>>> {
        self.0.write()
    }
}

#[derive(Default)]
pub struct LemmaInvertedIndex {
    pub ready: bool,
    /// lemma -> (total_hits_across_library, deduplicated list of (anime_id, ep_id))
    pub entries: HashMap<String, (u32, Vec<(String, String)>)>,
}

impl LemmaInvertedIndex {
    pub fn ingest_episode(&mut self, anime_id: &str, ep_id: &str, counts: &[EpLemmaCount]) {
        for c in counts {
            if c.lemma.is_empty() || c.count == 0 {
                continue;
            }
            let e = self.entries.entry(c.lemma.clone()).or_insert_with(|| (0, Vec::new()));
            e.0 = e.0.saturating_add(c.count);
            let pair = (anime_id.to_string(), ep_id.to_string());
            if e.1.last() != Some(&pair) && !e.1.contains(&pair) {
                e.1.push(pair);
            }
        }
    }
}

#[derive(Clone)]
pub struct EpLemmaCount {
    pub lemma: String,
    pub reading: String,
    pub content: bool,
    pub auto_ignore: bool,
    pub count: u32,
}

pub struct SharedState {
    pub app_root: PathBuf,
    pub sandbox_mode: bool,
    pub accounts_file: PathBuf,
    pub accounts: AccountsStore,
    pub session_signer: auth::SessionSigner,
    pub loaded_users: HashMap<String, UserSessionData>,
    pub vocab_revs: HashMap<String, u64>,
    pub secrets_file: PathBuf,
    pub vocab_file: PathBuf,
    pub synopsis_file: PathBuf,
    pub youtube_file: PathBuf,
    pub yt_subs_dir: PathBuf,
    pub yt_fp_file: PathBuf,
    pub yt_fingerprints: youtube::ChannelFingerprintStore,
    pub yt_curation_file: PathBuf,
    pub yt_curation_pool: youtube::YtCurationPoolStore,
    pub yt_curation_inflight: bool,
    pub yt_home_reload_seq: u64,
    pub media_root: PathBuf,
    pub library: Vec<AnimeSeries>,
    pub remote_media: Vec<cloud_sync::RemoteMediaFile>,
    pub morph: Arc<SharedStore<MorphAnalyzer>>,
    pub jmdict: Arc<SharedStore<LocalJmDict>>,
    pub jmnedict: Arc<SharedStore<LocalNameDict>>,
    pub freq: Arc<SharedStore<FreqStore>>,
    pub pitch: Arc<SharedStore<PitchStore>>,
    pub monolingual: Arc<SharedStore<crate::ext_dict::MultiMonoDict>>,
    pub mono_bench: Arc<Mutex<Vec<(String, Vec<String>)>>>,
    pub synopses: SynopsisStore,
    pub youtube: YoutubeStore,
    pub yt_query_loc_cache: HashMap<String, String>,
    pub host_gemini_api_key: String,
    pub host_cloud_sync_url: String,
    pub google_oauth: GoogleOAuthSecrets,
    pub pending_oauth: Option<PendingOAuth>,
    pub profile_yt_oauth: HashMap<String, crate::models::YouTubeOAuthTokens>,
    pub anki_tunnel_tokens: HashMap<String, String>,
    pub pending_yt_oauth: HashMap<String, PendingOAuth>,
    pub cloud_sync_secret: String,
    pub jimaku_api_key: String,
    pub library_rev: u64,
    pub ingest_jobs: HashMap<String, IngestJobStatus>,
    pub r2_offload_status: String,
    pub ep_lemma_cache: HashMap<String, Arc<Vec<EpLemmaCount>>>,
    pub lemma_index: Arc<RwLock<LemmaInvertedIndex>>,
    pub presences: HashMap<String, UserPresence>,
    pub party_states: HashMap<String, WatchPartyMember>,
    pub party_clocks: HashMap<String, PartySyncClock>,
    pub party_ended_for: HashMap<String, String>,
    pub dm_version: u64,
    pub card_job_progress: HashMap<String, (u8, String)>,
    pub audio_probe_cache: HashMap<String, AudioProbeInfo>,
    pub palette_cache: HashMap<String, (String, String)>,
    pub dict_context_cache_file: PathBuf,
    pub dict_context_cache: HashMap<String, agent::ContextualDictResult>,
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
    #[allow(dead_code)]
    pub fn load(app_root: &Path) -> Self {
        Self::load_with_opts(app_root, false)
    }

    pub fn load_with_opts(app_root: &Path, sandbox_mode: bool) -> Self {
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
        let yt_fp_file = data_dir.join("yt_channel_fingerprints.json");
        let yt_fingerprints = youtube::ChannelFingerprintStore::load(&yt_fp_file);
        let yt_curation_file = data_dir.join("yt_curation_pool.json");
        let yt_curation_pool = youtube::YtCurationPoolStore::load(&yt_curation_file);
        let sudachi_file = data_dir.join("sudachi").join("system_full.dic");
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
                deleted_history_ids: prof.deleted_history_ids,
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
        let anki_tunnel_tokens = loaded_secrets.anki_tunnel_tokens;
        let cloud_sync_secret = loaded_secrets.cloud_sync_secret;
        let jimaku_api_key = if !loaded_secrets.jimaku_api_key.trim().is_empty() {
            loaded_secrets.jimaku_api_key
        } else {
            std::env::var("JIMAKU_API_KEY").unwrap_or_default()
        };
        let synopses = SynopsisStore::load(&synopsis_file);
        let youtube = YoutubeStore::load(&youtube_file);

        let library = scan_library(&media_root, &data.custom_anime);
        if data.playlists.is_empty() {
            data.playlists = default_playlists(&library);
        } else {
            sync_japanese_stories_playlist(&mut data.playlists, &library);
        }

        // Load Sudachi Full (UniDic + NEologd, zero-copy mmap ~5ms!) FIRST, then JMdict, JMnedict, JPDB/BCCWJ frequency lists, & Kanjium pitch accent DB
        let freq_dir = data_dir.join("freq");
        let pitch_file = data_dir.join("pitch_accents.tsv");
        let mono_file = data_dir.join("monolingual-ja.tsv");
        let morph: Arc<SharedStore<MorphAnalyzer>> = Arc::new(SharedStore::new(None));
        let jmdict: Arc<SharedStore<LocalJmDict>> = Arc::new(SharedStore::new(None));
        let jmnedict: Arc<SharedStore<LocalNameDict>> = Arc::new(SharedStore::new(None));
        let freq: Arc<SharedStore<FreqStore>> = Arc::new(SharedStore::new(None));
        let pitch: Arc<SharedStore<PitchStore>> = Arc::new(SharedStore::new(None));
        let monolingual: Arc<SharedStore<crate::ext_dict::MultiMonoDict>> = Arc::new(SharedStore::new(None));
        let mono_bench: Arc<Mutex<Vec<(String, Vec<String>)>>> = Arc::new(Mutex::new(Vec::new()));
        let has_any_dict_asset = sudachi_file.exists()
            || jmdict_file.exists()
            || jmnedict_file.exists()
            || freq_dir.exists()
            || pitch_file.exists()
            || mono_file.exists();
        if !sandbox_mode || has_any_dict_asset {
            let data_dir_bg = data_dir.clone();
            let slot_mp = Arc::clone(&morph);
            let slot_jm = Arc::clone(&jmdict);
            let slot_nm = Arc::clone(&jmnedict);
            let slot_fr = Arc::clone(&freq);
            let slot_pt = Arc::clone(&pitch);
            let slot_mn = Arc::clone(&monolingual);
            let slot_mb = Arc::clone(&mono_bench);
            // Parallel cold-boot dictionary loading across CPU cores (~4x faster startup!)
            thread::spawn(move || {
                thread::scope(|s| {
                    let slot_mp_t = Arc::clone(&slot_mp);
                    let sf_t = sudachi_file.clone();
                    s.spawn(move || {
                        if sf_t.exists() {
                            match MorphAnalyzer::load_from_sudachi(&sf_t) {
                                Ok(loaded) => { *slot_mp_t.write().unwrap() = Some(loaded); }
                                Err(err) => eprintln!("[Sango] Sudachi load error ({}): {}", sf_t.display(), err),
                            }
                        } else {
                            eprintln!("[Sango] Sudachi dictionary not found at {}", sf_t.display());
                        }
                    });
                    let slot_fr_t = Arc::clone(&slot_fr);
                    let slot_pt_t = Arc::clone(&slot_pt);
                    let fd_t = freq_dir.clone();
                    let pf_t = pitch_file.clone();
                    s.spawn(move || {
                        if fd_t.exists() {
                            let loaded = FreqStore::load_from_dir(&fd_t);
                            if loaded.jpdb_count() > 0 || loaded.bccwj_count() > 0 {
                                *slot_fr_t.write().unwrap() = Some(loaded);
                            }
                        }
                        if pf_t.exists() {
                            let loaded = PitchStore::load_from_file(&pf_t);
                            if loaded.entry_count() > 0 {
                                *slot_pt_t.write().unwrap() = Some(loaded);
                            }
                        }
                    });
                    let slot_jm_t = Arc::clone(&slot_jm);
                    let jf_t = jmdict_file.clone();
                    s.spawn(move || {
                        if jf_t.exists() {
                            if let Ok(loaded) = LocalJmDict::load_from_file(&jf_t) {
                                *slot_jm_t.write().unwrap() = Some(loaded);
                            }
                        }
                    });
                    let slot_nm_t = Arc::clone(&slot_nm);
                    let nf_t = jmnedict_file.clone();
                    s.spawn(move || {
                        if nf_t.exists() {
                            if let Ok(loaded) = LocalNameDict::load_from_file(&nf_t) {
                                *slot_nm_t.write().unwrap() = Some(loaded);
                            }
                        }
                    });
                    let slot_mn_t = Arc::clone(&slot_mn);
                    let mf_t = mono_file.clone();
                    let dd_t = data_dir_bg.clone();
                    s.spawn(move || {
                        let fb_mono = if mf_t.exists() {
                            dict::LocalMonoDict::load_from_tsv(&mf_t).ok()
                        } else {
                            None
                        };
                        let loaded_mn = crate::ext_dict::MultiMonoDict::load_or_bootstrap(&dd_t, fb_mono);
                        *slot_mn_t.write().unwrap() = Some(loaded_mn);
                    });
                });
                // All dictionaries are now loaded in parallel — pre-tokenize 400 benchmark definitions once!
                let bench_raw = {
                    let mn_g = slot_mn.lock().unwrap();
                    let fr_g = slot_fr.lock().unwrap();
                    mn_g.as_ref()
                        .map(|mn| mn.benchmark_definitions(fr_g.as_ref(), 400))
                        .unwrap_or_default()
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
                                    .filter(|tk| !tk.ignore && !tk.annotation && tk.pos != "記号" && tk.lemma != headword && !tk.lemma.is_empty() && crate::vocab::has_jp_char(&tk.lemma))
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
            });
        }
        // Background backfill AniList character casts + series descriptions into series_meta.json
        if !sandbox_mode {
            let mr_clone = media_root.clone();
            let lib_clone = library.clone();
            thread::spawn(move || {
                for s in lib_clone {
                    if s.id.starts_with('_') || s.id == "example-japanese-stories" {
                        continue;
                    }
                    let is_anime_like = s.media_type.is_empty()
                        || s.media_type == crate::media_db::MEDIA_TYPE_ANIME
                        || s.media_type == crate::media_db::MEDIA_TYPE_ANIME_MOVIE;
                    let need_meta = s.description.is_empty()
                        || s.genres.is_empty()
                        || (is_anime_like && crate::kitsunekko::load_series_characters(&mr_clone, &s.id).is_empty());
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
        let session_signer = auth::SessionSigner::load_or_create(app_root);
        // Pre-compress UI_HTML once at startup so mobile cold loads get ~265 KB gzip + ETag immediately!
        let _ = auth::prepared_ui_html(UI_HTML);
        let mut loaded_users: HashMap<String, UserSessionData> = HashMap::new();
        loaded_users.insert(
            initial_loaded_id.clone(),
            UserSessionData {
                data,
                vocab,
                active_session: None,
                yt_cat_cache: HashMap::new(),
            },
        );
        let mut state = Self {
            app_root: app_root.to_path_buf(),
            sandbox_mode,
            accounts_file,
            accounts,
            session_signer,
            loaded_users,
            vocab_revs: HashMap::new(),
            secrets_file,
            vocab_file,
            synopsis_file,
            youtube_file,
            yt_subs_dir,
            yt_fp_file,
            yt_fingerprints,
            yt_curation_file,
            yt_curation_pool,
            yt_curation_inflight: false,
            yt_home_reload_seq: 1,
            media_root,
            library,
            remote_media: Vec::new(),
            morph,
            jmdict,
            jmnedict,
            freq,
            pitch,
            monolingual,
            mono_bench,
            synopses,
            youtube,
            yt_query_loc_cache: HashMap::new(),
            host_gemini_api_key,
            host_cloud_sync_url,
            google_oauth,
            pending_oauth: None,
            profile_yt_oauth,
            anki_tunnel_tokens,
            pending_yt_oauth: HashMap::new(),
            cloud_sync_secret,
            jimaku_api_key,
            library_rev: 1,
            ingest_jobs: HashMap::new(),
            r2_offload_status: String::new(),
            ep_lemma_cache: HashMap::new(),
            lemma_index: Arc::new(RwLock::new(LemmaInvertedIndex::default())),
            presences: HashMap::new(),
            party_states: HashMap::new(),
            party_clocks: HashMap::new(),
            party_ended_for: HashMap::new(),
            dm_version: 1,
            card_job_progress: HashMap::new(),
            audio_probe_cache: HashMap::new(),
            palette_cache: HashMap::new(),
            dict_context_cache_file,
            dict_context_cache,
        };
        // Preload ALL accounts into memory once (~450 KB total) so /api/state, /api/dms, /api/arena, /api/compare NEVER hit disk for profiles!
        let _ = state.ensure_loaded_account("default");
        let all_acct_ids: Vec<String> = state.accounts.accounts.iter().map(|a| a.id.clone()).collect();
        for aid in all_acct_ids {
            let _ = state.ensure_loaded_account(&aid);
        }
        // Build O(1) inverted lemma index in background from pre-tokenized .tokens/*.json files
        {
            let idx_arc = Arc::clone(&state.lemma_index);
            let mr = state.media_root.clone();
            let lib_snap: Vec<(String, Vec<(String, PathBuf)>)> = state
                .library
                .iter()
                .map(|a| {
                    let sdir = mr.join(&a.id);
                    let eps = a
                        .episodes
                        .iter()
                        .filter_map(|e| {
                            let sf = e.subtitle_file.as_ref()?;
                            Some((e.id.clone(), sdir.join(sf)))
                        })
                        .collect();
                    (a.id.clone(), eps)
                })
                .collect();
            thread::spawn(move || {
                let mut built = LemmaInvertedIndex::default();
                for (aid, eps) in lib_snap {
                    for (eid, spath) in eps {
                        if !spath.is_file() {
                            continue;
                        }
                        if let Some(c) = crate::pipeline::load_episode_token_cache(&mr, &aid, &eid, &spath) {
                            let counts = cached_lemmas_to_ep_counts(&c.lemmas);
                            built.ingest_episode(&aid, &eid, &counts);
                        }
                    }
                }
                built.ready = true;
                *idx_arc.write().unwrap() = built;
            });
        }
        state.save_accounts();
        state.save_account(&initial_loaded_id);
        crate::pipeline::bootstrap_legacy_jobs_if_empty(&state.app_root);
        crate::pipeline::recover_interrupted_jobs_on_boot(&state.app_root);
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

    pub fn cloud_sync_url(&self) -> String {
        if !self.host_cloud_sync_url.trim().is_empty() {
            return self.host_cloud_sync_url.trim().to_string();
        }
        self.loaded_users
            .get("default")
            .map(|u| u.data.config.cloud_sync_url.trim().to_string())
            .unwrap_or_default()
    }

    pub fn gemini_api_key_for(&self, acct_id: &str) -> String {
        if !self.host_gemini_api_key.trim().is_empty() {
            return self.host_gemini_api_key.clone();
        }
        self.loaded_users
            .get(acct_id)
            .map(|u| u.data.config.gemini_api_key.clone())
            .unwrap_or_default()
    }

    /// Borrow a loaded user's isolated session data immutably (never swaps or touches any other user).
    pub fn user(&self, acct_id: &str) -> Option<&UserSessionData> {
        self.loaded_users.get(acct_id)
    }

    /// Borrow a loaded user's isolated session data immutably, falling back to `"default"`.
    pub fn user_ref(&self, acct_id: &str) -> &UserSessionData {
        self.loaded_users
            .get(acct_id)
            .or_else(|| self.loaded_users.get("default"))
            .expect("default account is always loaded")
    }

    /// Ensure `account_id` is loaded in `self.loaded_users` and borrow it mutably (zero slot swapping!).
    pub fn user_mut(&mut self, acct_id: &str) -> &mut UserSessionData {
        let key = if self.ensure_loaded_account(acct_id) {
            acct_id.to_string()
        } else {
            let _ = self.ensure_loaded_account("default");
            "default".to_string()
        };
        self.loaded_users
            .entry(key)
            .or_insert_with(|| UserSessionData {
                data: PersistedData::default(),
                vocab: VocabStore::default(),
                active_session: None,
                yt_cat_cache: HashMap::new(),
            })
    }

    /// Single authoritative source of truth for reading ANY account's live profile:
    /// checks in-memory `loaded_users` HashMap -> safe disk fallback (with `.bak` recovery).
    pub fn get_profile_live(&self, acct_id: &str) -> UserProfile {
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
                deleted_history_ids: sess.data.deleted_history_ids.clone(),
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

    pub fn public_account_for(&self, acct_id: &str) -> Option<PublicAccount> {
        self.accounts
            .accounts
            .iter()
            .find(|a| a.id == acct_id)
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

    /// Minimal public profile cards for the unauthenticated login picker (ZERO vocab/history/study stats!).
    pub fn public_accounts_minimal(&self) -> Vec<PublicAccount> {
        self.accounts
            .accounts
            .iter()
            .map(PublicAccount::from)
            .collect()
    }

    /// Concurrent-safe per-account loader: loads `account_id` into `self.loaded_users` once on first access,
    /// NEVER swapping or evicting any other active user's in-memory state!
    pub fn ensure_loaded_account(&mut self, account_id: &str) -> bool {
        if let Some(sess) = self.loaded_users.get_mut(account_id) {
            if !self.host_gemini_api_key.is_empty() {
                sess.data.config.gemini_api_key = self.host_gemini_api_key.clone();
            }
            return true;
        }
        let Some(acc) = self.accounts.accounts.iter().find(|a| a.id == account_id).cloned() else {
            return false;
        };

        let profile_file = profile_path_for_account(&self.app_root, &acc.id);
        let leg_vf = if acc.id == "default" {
            Some(self.vocab_file.as_path())
        } else {
            None
        };
        let (mut pd, vb) = if let Some(prof) = load_profile_from_disk_safe(&profile_file, leg_vf) {
            (
                PersistedData {
                    config: prof.config,
                    custom_anime: prof.custom_anime,
                    playlists: prof.playlists,
                    history: prof.history,
                    progress: prof.progress,
                    anki_card_counts: prof.anki_card_counts,
                    deleted_history_ids: prof.deleted_history_ids,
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

        self.loaded_users.insert(
            acc.id,
            UserSessionData {
                data: pd,
                vocab: vb,
                active_session: None,
                yt_cat_cache: HashMap::new(),
            },
        );
        true
    }

    pub fn switch_account(&mut self, account_id: &str) -> Result<(), String> {
        if !self.accounts.accounts.iter().any(|a| a.id == account_id) {
            return Err("Account not found".into());
        }
        if !self.ensure_loaded_account(account_id) {
            return Err("Account not found".into());
        }
        self.save_account(account_id);
        Ok(())
    }

    #[allow(dead_code)]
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

    pub fn to_clean_profile_for(&self, acct_id: &str) -> UserProfile {
        self.get_profile_live(acct_id)
    }

    pub fn apply_merged_profile_for(&mut self, acct_id: &str, prof: UserProfile) {
        let _ = self.ensure_loaded_account(acct_id);
        let lib_ref = &self.library;
        if let Some(u) = self.loaded_users.get_mut(acct_id) {
            u.vocab = prof.vocab;
            u.data.playlists = prof.playlists;
            u.data.history = prof.history;
            u.data.progress = prof.progress;
            u.data.custom_anime = prof.custom_anime;
            u.data.deleted_history_ids = prof.deleted_history_ids;
            sync_japanese_stories_playlist(&mut u.data.playlists, lib_ref);
        }
    }

    /// Single unified write path for EVERY vocabulary mutation across ALL accounts:
    /// updates `updated_at` & `daily_known`, increments monotonic `vocab_rev`,
    /// writes atomic `profile.json` + `.bak` backup, and mirrors `data/vocab.json` ONLY for `"default"`.
    pub fn save_vocab_and_profile_for(&mut self, acct_id: &str) -> u64 {
        let _ = self.ensure_loaded_account(acct_id);
        if let Some(u) = self.loaded_users.get_mut(acct_id) {
            u.vocab.touch_metadata();
            if acct_id == "default" {
                let vf = self.vocab_file.clone();
                u.vocab.save(&vf);
            }
        }
        let rev = {
            let e = self.vocab_revs.entry(acct_id.to_string()).or_insert(1);
            *e = e.saturating_add(1);
            *e
        };
        self.save_account(acct_id);
        rev
    }

    pub fn save_secrets_only(&self) {
        let existing_sec: LocalSecrets = fs::read_to_string(&self.secrets_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let default_toggl = self
            .loaded_users
            .get("default")
            .map(|u| u.data.config.toggl_api_token.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or(existing_sec.toggl_api_token);
        let gem_key = if !self.host_gemini_api_key.trim().is_empty() {
            self.host_gemini_api_key.clone()
        } else if let Some(k) = self
            .loaded_users
            .get("default")
            .map(|u| u.data.config.gemini_api_key.clone())
            .filter(|s| !s.trim().is_empty())
        {
            k
        } else {
            existing_sec.gemini_api_key
        };
        let sec = LocalSecrets {
            toggl_api_token: default_toggl,
            gemini_api_key: gem_key,
            google_oauth: self.google_oauth.clone(),
            profile_yt_oauth: self.profile_yt_oauth.clone(),
            anki_tunnel_tokens: self.anki_tunnel_tokens.clone(),
            cloud_sync_secret: self.cloud_sync_secret.clone(),
            jimaku_api_key: self.jimaku_api_key.clone(),
        };
        if let Ok(json) = serde_json::to_vec(&sec) {
            static LAST_SEC_DIGEST: OnceLock<Mutex<Option<[u8; 32]>>> = OnceLock::new();
            let dig = auth::sha256(&json);
            let slot = LAST_SEC_DIGEST.get_or_init(|| Mutex::new(None));
            if let Ok(mut g) = slot.lock() {
                if g.as_ref() == Some(&dig) && self.secrets_file.is_file() {
                    return;
                }
                *g = Some(dig);
            }
            let tmp = self.secrets_file.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, &self.secrets_file);
            } else {
                let _ = fs::write(&self.secrets_file, &json);
            }
        }
    }

    pub fn save_account(&self, acct_id: &str) {
        if !self.loaded_users.contains_key(acct_id) {
            self.save_secrets_only();
            return;
        }
        let profile_file = profile_path_for_account(&self.app_root, acct_id);
        if let Some(p) = profile_file.parent() {
            let _ = fs::create_dir_all(p);
        }
        let prof = self.to_clean_profile_for(acct_id);
        if let Ok(json) = serde_json::to_vec(&prof) {
            if profile_file.is_file() {
                if let Ok(meta) = fs::metadata(&profile_file) {
                    if meta.len() > 2 {
                        let bak = profile_file.with_extension("json.bak");
                        let _ = fs::copy(&profile_file, &bak);
                    }
                }
            }
            let tmp = profile_file.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, &profile_file);
            } else {
                let _ = fs::write(&profile_file, &json);
            }
        }
        self.save_secrets_only();
    }

    pub fn public_config_for(&self, acct_id: &str) -> PublicConfig {
        let default_cfg = AppConfig::default();
        let cfg = self
            .loaded_users
            .get(acct_id)
            .map(|u| &u.data.config)
            .unwrap_or(&default_cfg);
        let mut pc = PublicConfig::from(cfg);
        let oauth_ok = !self.google_oauth.access_token.trim().is_empty()
            || !self.google_oauth.refresh_token.trim().is_empty();
        // Cache $PATH / ~/.gemini CLI probe for 60s so /api/state never touches disk under SharedState lock!
        static GCLI_CACHE: OnceLock<Mutex<(i64, bool, bool)>> = OnceLock::new();
        let now_u = timeutil::now_unix_secs();
        let (gcli_installed, gcli_signed_in) = {
            let m = GCLI_CACHE.get_or_init(|| Mutex::new((0, false, false)));
            let mut g = m.lock().unwrap();
            if now_u.saturating_sub(g.0) < 60 && g.0 > 0 {
                (g.1, g.2)
            } else {
                let inst = cloud_sync::find_gemini_cli(&self.app_root).is_some();
                let sign = inst && cloud_sync::is_gemini_cli_signed_in();
                *g = (now_u, inst, sign);
                (inst, sign)
            }
        };
        pc.has_gemini_key = !self.host_gemini_api_key.trim().is_empty() || !cfg.gemini_api_key.trim().is_empty();
        pc.google_oauth_connected = oauth_ok;
        pc.google_oauth_email = self.google_oauth.email.clone();
        pc.google_oauth_client_id = self.google_oauth.client_id.clone();
        pc.has_google_client_secret = !self.google_oauth.client_secret.trim().is_empty();
        if let Some(yt_tok) = self.profile_yt_oauth.get(acct_id) {
            let yt_ok = !yt_tok.access_token.trim().is_empty() || !yt_tok.refresh_token.trim().is_empty();
            pc.yt_oauth_connected = yt_ok;
            pc.yt_oauth_email = yt_tok.email.clone();
            pc.yt_oauth_pfp = yt_tok.pfp_url.clone();
            if !yt_tok.synced_at.is_empty() {
                pc.yt_oauth_synced_at = yt_tok.synced_at.clone();
            }
        }
        pc.gemini_cli_installed = gcli_installed;
        pc.gemini_cli_signed_in = gcli_signed_in;
        pc.cloud_sync_url = cfg.cloud_sync_url.clone();
        pc.has_cloud_sync_secret = !self.cloud_sync_secret.trim().is_empty();
        pc.has_jimaku_key = !self.jimaku_api_key.trim().is_empty();
        pc.has_ai_auth = pc.has_gemini_key || oauth_ok;
        pc
    }

    pub fn rescan_for(&mut self, acct_id: &str) {
        let custom_anime = self
            .loaded_users
            .get(acct_id)
            .or_else(|| self.loaded_users.get("default"))
            .map(|u| u.data.custom_anime.clone())
            .unwrap_or_default();
        self.library = crate::library::scan_library_with_remote(
            &self.media_root,
            &custom_anime,
            &self.remote_media,
        );
        let deleted = crate::library::load_deleted_anime(&self.media_root);
        if !deleted.is_empty() {
            self.library.retain(|a| !deleted.contains(&a.id));
        }
        let lib_ref = &self.library;
        for u in self.loaded_users.values_mut() {
            sync_japanese_stories_playlist(&mut u.data.playlists, lib_ref);
        }
        self.library_rev = self.library_rev.saturating_add(1);
    }

    pub fn rescan(&mut self) {
        self.rescan_for("default");
    }

    pub fn compute_stats_for(&self, acct_id: &str) -> ImmersionStats {
        let today = timeutil::today_local_day_index();
        let mut today_secs: u64 = 0;
        let mut total_secs: u64 = 0;
        let mut days: BTreeSet<i64> = BTreeSet::new();
        let mut by_anime: BTreeMap<String, (String, u64, usize)> = BTreeMap::new();
        let empty_hist: Vec<HistoryEntry> = Vec::new();
        let history = self
            .loaded_users
            .get(acct_id)
            .map(|u| &u.data.history)
            .unwrap_or(&empty_hist);

        for h in history {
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
            session_count: history.len(),
            streak_days: streak,
            per_anime,
        }
    }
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

    let target_aid = acct_id.unwrap_or("default").to_string();
    let (active, cfg) = {
        let mut st = state_arc.lock().unwrap();
        let _ = st.ensure_loaded_account(&target_aid);
        let cfg = st.user_mut(&target_aid).data.config.clone();
        let active_opt = if checkpoint {
            if let Some(ref mut cur) = st.user_mut(&target_aid).active_session {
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
            st.user_mut(&target_aid).active_session.take()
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
                    st.user(&target_aid)
                        .and_then(|u| u.data.playlists.iter().find(|p| &p.id == pid))
                        .map(|p| p.name.clone())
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
                    st.user_mut(&target_aid).active_session = Some(live_again);
                }
                recovered
            }
        };
        (active, cfg)
    };

    let wall_secs = timeutil::parse_rfc3339_unix(&active.started_at)
        .map(|s| (now_unix - s).clamp(0, 7200) as u64)
        .unwrap_or(0);
    // Hard wall-clock cap: client-reported playback seconds can NEVER exceed real elapsed wall-clock
    // time since session start (prevents 2x speed-up or stale client timers from logging 30m in 15m!).
    let raw_duration_secs = match override_duration_secs {
        Some(d) => {
            let clamped = d.clamp(0, 7200);
            if wall_secs > 0 {
                clamped.min(wall_secs + 3)
            } else {
                clamped
            }
        }
        None => wall_secs,
    };

    let min_secs = cfg.toggl_min_seconds;
    if raw_duration_secs < min_secs {
        return None;
    }

    // Airgapped local logging with strict multi-tab / multi-device wall-clock de-overlapping:
    // Coalesce consecutive unsynced chunks for the SAME episode on the SAME local calendar day
    // (within 2 hours) so post-midnight watching NEVER gets swallowed into yesterday's stats!
    let today_day = timeutil::today_local_day_index();
    let mut st = state_arc.lock().unwrap();
    let cand_start = now_unix - raw_duration_secs as i64;
    let duration_secs = compute_non_overlapping_secs(
        cand_start,
        now_unix,
        &st.user_ref(&target_aid).data.history,
    );
    if duration_secs < min_secs {
        return None;
    }
    if let Some(prev) = st.user_mut(&target_aid).data.history.first_mut() {
        let prev_start_unix = timeutil::parse_rfc3339_unix(&prev.started_at);
        let same_local_day = prev_start_unix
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
            let max_wall = prev_start_unix
                .map(|su| (now_unix - su).max(0) as u64 + 3)
                .unwrap_or(u64::MAX);
            prev.duration_secs = (prev.duration_secs + duration_secs).min(max_wall);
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
            st.save_account(&target_aid);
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
    st.user_mut(&target_aid).data.history.insert(0, entry.clone());
    st.save_account(&target_aid);
    Some(entry)
}

/// Batch-commits all pending unsynced local history entries to Toggl (called on 15-min cycle & on app close).
fn flush_pending_toggl(state_arc: &Arc<Mutex<SharedState>>, acct_id: Option<&str>) -> usize {
    let target_aid = acct_id.unwrap_or("default").to_string();
    let (cfg, pending): (AppConfig, Vec<HistoryEntry>) = {
        let mut st = state_arc.lock().unwrap();
        let u = st.user_mut(&target_aid);
        let cfg = u.data.config.clone();
        if cfg.tracking_mode != "toggl" || !cfg.toggl_auto_sync || cfg.toggl_api_token.trim().is_empty() || cfg.toggl_workspace_id.is_none() {
            return 0;
        }
        let items: Vec<HistoryEntry> = u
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
                if let Some(h) = st.user_mut(&target_aid).data.history.iter_mut().find(|h| h.id == entry.id) {
                    h.toggl_entry_id = Some(eid);
                    h.toggl_synced = true;
                    h.toggl_error = None;
                }
                st.save_account(&target_aid);
                synced_count += 1;
            }
            Err(e) => {
                let mut st = state_arc.lock().unwrap();
                if let Some(h) = st.user_mut(&target_aid).data.history.iter_mut().find(|h| h.id == entry.id) {
                    h.toggl_error = Some(e);
                }
                st.save_account(&target_aid);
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
    #[serde(default)]
    media_type: String,
}

#[derive(Deserialize)]
struct UpdateMediaMetaReq {
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    jp_title: Option<String>,
    #[serde(default)]
    media_type: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    imdb_id: Option<String>,
    #[serde(default)]
    year: Option<u32>,
    #[serde(default)]
    genres: Option<Vec<String>>,
    #[serde(default)]
    refresh_from_db: bool,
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
    jimaku_api_key: Option<String>,
    #[serde(default)]
    clear_jimaku_key: bool,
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
    #[serde(default)]
    was_auto_ignored: bool,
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


fn resolve_ai_auth(state_arc: &Arc<Mutex<SharedState>>) -> Result<AiAuth, String> {
    let (mut oauth_sec, api_key, host_key) = {
        let st = state_arc.lock().unwrap();
        (
            st.google_oauth.clone(),
            st.gemini_api_key_for("default"),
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
            st.save_secrets_only();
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
            st.apply_merged_profile_for(&target_id, local);
            st.save_vocab_and_profile_for(&target_id);
        }
        st.to_clean_profile_for(&target_id)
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


#[derive(Clone, Serialize)]
struct ClientErrorEntry {
    kind: String,
    message: String,
    source: String,
    line: u32,
    col: u32,
    stack: String,
    tab: String,
    url: String,
    count: u64,
    first_seen: String,
    last_seen: String,
}

#[derive(Default)]
struct RouteLatencyRing {
    count: u64,
    max_ms: f64,
    last_ms: f64,
    samples: VecDeque<f64>,
}

impl RouteLatencyRing {
    fn record(&mut self, ms: f64) {
        self.count = self.count.saturating_add(1);
        self.last_ms = ms;
        if ms > self.max_ms {
            self.max_ms = ms;
        }
        if self.samples.len() >= 128 {
            self.samples.pop_front();
        }
        self.samples.push_back(ms);
    }

    fn summary(&self) -> serde_json::Value {
        let mut sorted: Vec<f64> = self.samples.iter().copied().collect();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let pct = |p: f64| -> f64 {
            if sorted.is_empty() {
                return 0.0;
            }
            let idx = (((sorted.len() - 1) as f64) * p).round() as usize;
            (sorted[idx.min(sorted.len() - 1)] * 100.0).round() / 100.0
        };
        serde_json::json!({
            "count": self.count,
            "p50_ms": pct(0.50),
            "p95_ms": pct(0.95),
            "max_ms": (self.max_ms * 100.0).round() / 100.0,
            "last_ms": (self.last_ms * 100.0).round() / 100.0,
        })
    }
}

struct TelemetryStore {
    boot_unix_secs: i64,
    total_requests: u64,
    client_error_total: u64,
    routes: BTreeMap<String, RouteLatencyRing>,
    client_errors: VecDeque<ClientErrorEntry>,
}

impl TelemetryStore {
    fn new() -> Self {
        Self {
            boot_unix_secs: timeutil::now_unix_secs(),
            total_requests: 0,
            client_error_total: 0,
            routes: BTreeMap::new(),
            client_errors: VecDeque::with_capacity(100),
        }
    }

    fn record_request(&mut self, bucket: &str, elapsed_ms: f64) {
        self.total_requests = self.total_requests.saturating_add(1);
        self.routes
            .entry(bucket.to_string())
            .or_default()
            .record(elapsed_ms);
    }

    fn record_client_error(
        &mut self,
        kind: String,
        message: String,
        source: String,
        line: u32,
        col: u32,
        stack: String,
        tab: String,
        url: String,
    ) {
        let now = timeutil::now_utc_rfc3339();
        self.client_error_total = self.client_error_total.saturating_add(1);
        if let Some(existing) = self.client_errors.iter_mut().find(|e| {
            e.kind == kind && e.message == message && e.source == source && e.line == line
        }) {
            existing.count = existing.count.saturating_add(1);
            existing.last_seen = now;
            if !tab.is_empty() {
                existing.tab = tab;
            }
            return;
        }
        if self.client_errors.len() >= 100 {
            self.client_errors.pop_front();
        }
        self.client_errors.push_back(ClientErrorEntry {
            kind,
            message,
            source,
            line,
            col,
            stack,
            tab,
            url,
            count: 1,
            first_seen: now.clone(),
            last_seen: now,
        });
    }
}

fn telemetry_store() -> &'static Mutex<TelemetryStore> {
    static STORE: OnceLock<Mutex<TelemetryStore>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(TelemetryStore::new()))
}

fn classify_telemetry_bucket(method: &Method, path: &str) -> String {
    let m = method.as_str();
    if is_spa_page_route(path) {
        return format!("{} /", m);
    }
    let norm = if path == "/api/state"
        || path == "/api/vocab"
        || path == "/api/cards"
        || path == "/api/dms"
        || path == "/api/dms/send"
        || path == "/api/compare"
        || path == "/api/arena"
        || path == "/api/dict"
        || path == "/api/dict/search"
        || path == "/api/tokenize"
        || path == "/api/accounts"
        || path == "/api/accounts/register"
        || path == "/api/accounts/login"
        || path == "/api/telemetry/error"
        || path == "/api/debug/telemetry"
    {
        path
    } else if path.starts_with("/api/cards/") {
        "/api/cards/:id"
    } else if path.starts_with("/api/dms/") {
        "/api/dms/*"
    } else if path.starts_with("/api/dict/") {
        "/api/dict/*"
    } else if path.starts_with("/api/anime/") {
        "/api/anime/*"
    } else if path.starts_with("/api/yt/") {
        "/api/yt/*"
    } else if path.starts_with("/api/accounts/") {
        "/api/accounts/*"
    } else if path.starts_with("/api/") {
        "/api/*"
    } else if path.starts_with("/stream") || path.starts_with("/hls/") || path.starts_with("/media/") {
        "/media/*"
    } else if path.starts_with("/cover/") || path.starts_with("/banner/") || path.starts_with("/logo/") {
        "/assets/*"
    } else {
        "OTHER"
    };
    format!("{} {}", m, norm)
}

struct RouteTimer {
    bucket: String,
    started: std::time::Instant,
}

impl RouteTimer {
    fn start(method: &Method, path: &str) -> Self {
        Self {
            bucket: classify_telemetry_bucket(method, path),
            started: std::time::Instant::now(),
        }
    }
}

impl Drop for RouteTimer {
    fn drop(&mut self) {
        let ms = self.started.elapsed().as_secs_f64() * 1000.0;
        if let Ok(mut store) = telemetry_store().lock() {
            store.record_request(&self.bucket, ms);
        }
    }
}

fn handle_request(mut req: Request, state_arc: Arc<Mutex<SharedState>>) {
    let raw_url = req.url().to_string();
    let (path_only, query) = raw_url.split_once('?').unwrap_or((&raw_url, ""));
    let method = req.method().clone();
    let _route_timer = RouteTimer::start(&method, path_only);

    // Static UI: In SANGO_DEV_UI=1 mode, hot-assemble src/ui/* straight from disk (~3ms, zero Cargo rebuild);
    // otherwise serve pre-compressed gzip (~265 KB vs 1.9 MB) + SHA-256 ETag + 304 Not Modified!
    if (method == Method::Get || method == Method::Head) && is_spa_page_route(path_only) {
        if ui_loader::is_dev_ui_enabled() {
            if let Ok((raw, etag)) = ui_loader::load_dev_ui_bytes() {
                if auth::if_none_match_matches(&req, &etag) {
                    let resp = Response::empty(StatusCode(304))
                        .with_header(Header::from_bytes("ETag", etag.as_str()).unwrap())
                        .with_header(Header::from_bytes("Cache-Control", "no-cache").unwrap())
                        .with_header(Header::from_bytes("X-Sango-Ui", "dev-hot").unwrap());
                    let _ = req.respond(resp);
                    return;
                }
                let bytes = if method == Method::Head { Vec::new() } else { raw };
                let resp = Response::from_data(bytes)
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap())
                    .with_header(Header::from_bytes("ETag", etag.as_str()).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "no-cache").unwrap())
                    .with_header(Header::from_bytes("X-Sango-Ui", "dev-hot").unwrap());
                let _ = req.respond(resp);
                return;
            }
        }
        let prep = auth::prepared_ui_html(UI_HTML);
        if auth::if_none_match_matches(&req, &prep.etag) {
            let resp = Response::empty(StatusCode(304))
                .with_header(Header::from_bytes("ETag", prep.etag.as_str()).unwrap())
                .with_header(Header::from_bytes("Cache-Control", "no-cache").unwrap())
                .with_header(Header::from_bytes("Vary", "Accept-Encoding").unwrap());
            let _ = req.respond(resp);
            return;
        }
        let use_gzip = auth::accepts_gzip(&req) && prep.gzip.is_some();
        let slice: &'static [u8] = if method == Method::Head {
            &[]
        } else if use_gzip {
            prep.gzip.as_deref().unwrap()
        } else {
            prep.raw
        };
        let mut headers = vec![
            Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap(),
            Header::from_bytes("ETag", prep.etag.as_str()).unwrap(),
            Header::from_bytes("Cache-Control", "no-cache").unwrap(),
            Header::from_bytes("Vary", "Accept-Encoding").unwrap(),
        ];
        if use_gzip {
            headers.push(Header::from_bytes("Content-Encoding", "gzip").unwrap());
        }
        let resp = Response::new(
            StatusCode(200),
            headers,
            std::io::Cursor::new(slice),
            Some(slice.len()),
            None,
        );
        let _ = req.respond(resp);
        return;
    }

    // Minimal Sango brand icons, pre-gzipped vendor bundles & Apple Home Screen / PWA Web App Manifest
    if method == Method::Get || method == Method::Head {
        static ASSET_APPLE_ICON: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_ICON_192: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_ICON_512: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_FAVICON_SVG: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_THREE_JS: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_ONI_MASK: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_MOON_JPG: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_MANIFEST: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();

        let prepared_asset: Option<&'static auth::PreparedStaticAsset> = match path_only {
            "/apple-touch-icon.png"
            | "/apple-touch-icon-precomposed.png"
            | "/apple-touch-icon-180x180.png"
            | "/apple-touch-icon-180x180-precomposed.png"
            | "/favicon.ico" => Some(ASSET_APPLE_ICON.get_or_init(|| auth::prepare_static_asset(APPLE_TOUCH_ICON_PNG, "image/png", false))),
            "/icon-192.png" => Some(ASSET_ICON_192.get_or_init(|| auth::prepare_static_asset(ICON_192_PNG, "image/png", false))),
            "/icon-512.png" => Some(ASSET_ICON_512.get_or_init(|| auth::prepare_static_asset(ICON_512_PNG, "image/png", false))),
            "/favicon.svg" => Some(ASSET_FAVICON_SVG.get_or_init(|| auth::prepare_static_asset(FAVICON_SVG, "image/svg+xml", true))),
            "/vendor/three.module.min.js" => Some(ASSET_THREE_JS.get_or_init(|| auth::prepare_static_asset(THREE_MODULE_JS, "application/javascript; charset=utf-8", true))),
            "/assets/oni_mask.bin" => Some(ASSET_ONI_MASK.get_or_init(|| auth::prepare_static_asset(ONI_MASK_BIN, "application/octet-stream", true))),
            "/assets/moon_lro.jpg" => Some(ASSET_MOON_JPG.get_or_init(|| auth::prepare_static_asset(MOON_LRO_JPG, "image/jpeg", false))),
            "/manifest.webmanifest" | "/manifest.json" => Some(ASSET_MANIFEST.get_or_init(|| auth::prepare_static_asset(WEB_MANIFEST_JSON.as_bytes(), "application/manifest+json; charset=utf-8", true))),
            _ => None,
        };
        if let Some(asset) = prepared_asset {
            if auth::if_none_match_matches(&req, &asset.etag) {
                let resp = Response::empty(StatusCode(304))
                    .with_header(Header::from_bytes("ETag", asset.etag.as_str()).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap())
                    .with_header(Header::from_bytes("Vary", "Accept-Encoding").unwrap());
                let _ = req.respond(resp);
                return;
            }
            let use_gz = auth::accepts_gzip(&req) && asset.gzip.is_some();
            let slice: &'static [u8] = if method == Method::Head {
                &[]
            } else if use_gz {
                asset.gzip.as_deref().unwrap()
            } else {
                asset.raw
            };
            let mut headers = vec![
                Header::from_bytes("Content-Type", asset.content_type).unwrap(),
                Header::from_bytes("ETag", asset.etag.as_str()).unwrap(),
                Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap(),
                Header::from_bytes("Vary", "Accept-Encoding").unwrap(),
            ];
            if use_gz {
                headers.push(Header::from_bytes("Content-Encoding", "gzip").unwrap());
            }
            let resp = Response::new(
                StatusCode(200),
                headers,
                std::io::Cursor::new(slice),
                Some(slice.len()),
                None,
            );
            let _ = req.respond(resp);
            return;
        }
    }

    // ================= SIGNED SESSION COOKIE AUTH & PUBLIC API LOCKDOWN =================
    // On public/proxied hosts (e.g. sango.n8kako-mingo.workers.dev):
    //   - Require an HMAC-SHA256-signed HttpOnly session cookie (`sango_session`) for ALL API & media routes
    //     (whitelisting ONLY login/register/logout/accounts-picker/profiles-catalog/OAuth callbacks & /profile-media/).
    //   - Derive `caller_acct_id` STRICTLY from the verified cookie — NEVER trust client X-Mingo-Account headers!
    // On direct loopback localhost (127.0.0.1 / localhost):
    //   - Honor verified session cookie when present; otherwise allow local convenience header / "default".
    let is_local_req = auth::is_local_request(&req);
    let is_https_req = auth::is_https_request(&req);
    let local_req_acct = if is_local_req {
        req.headers()
            .iter()
            .find(|h| h.field.equiv("X-Mingo-Account"))
            .map(|h| h.value.as_str().trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                query.split('&').find_map(|kv| {
                    let (k, v) = kv.split_once('=')?;
                    if k == "acct" {
                        percent_decode_str(v)
                            .decode_utf8()
                            .ok()
                            .map(|s| s.trim().to_string())
                            .filter(|s| !s.is_empty())
                    } else {
                        None
                    }
                })
            })
    } else {
        None
    };

    let verified_cookie_acct: Option<String> = {
        let raw_cookie = auth::parse_cookie_value(&req, auth::SESSION_COOKIE_NAME);
        if let Some(tok) = raw_cookie {
            let st = state_arc.lock().unwrap();
            st.session_signer
                .verify(&tok)
                .filter(|id| st.accounts.accounts.iter().any(|a| a.id == *id))
        } else {
            None
        }
    };

    let is_public_unauth_route = path_only == "/api/accounts"
        || path_only == "/api/accounts/login"
        || path_only == "/api/accounts/register"
        || path_only == "/api/accounts/logout"
        || path_only == "/api/profiles/catalog"
        || path_only == "/api/telemetry/error"
        || path_only == "/api/anki/tunnel/poll"
        || path_only == "/api/anki/tunnel/reply"
        || path_only == "/api/anki/tunnel/client.mjs"
        || path_only == "/api/anki/tunnel/client.py"
        || path_only == "/api/oauth/google/callback"
        || path_only == "/api/oauth/youtube/callback"
        || path_only.starts_with("/profile-media/");

    let is_protected_route = !is_public_unauth_route
        && (path_only.starts_with("/api/")
            || path_only.starts_with("/stream/")
            || path_only.starts_with("/hls/")
            || path_only.starts_with("/stream-aac/")
            || path_only.starts_with("/stream-m4a/")
            || path_only.starts_with("/stream-mp4/")
            || path_only.starts_with("/card-media/")
            || path_only.starts_with("/media/")
            || path_only.starts_with("/cover/")
            || path_only.starts_with("/banner/")
            || path_only.starts_with("/logo/"));

    if !is_local_req && is_protected_route && verified_cookie_acct.is_none() {
        respond_json(
            req,
            401,
            &serde_json::json!({
                "error": "Authentication required",
                "auth_required": true,
            }),
        );
        return;
    }

    let is_authenticated = is_local_req || verified_cookie_acct.is_some();
    let engine_unlocked = auth::parse_cookie_value(&req, auth::ENGINE_COOKIE_NAME)
        .and_then(|tok| state_arc.lock().unwrap().session_signer.verify(&tok))
        .map(|sub| sub == auth::ENGINE_SESSION_SUBJECT)
        .unwrap_or(false);

    // Runtime Observability: client JS error beacon + per-route latency telemetry
    if method == Method::Post && path_only == "/api/telemetry/error" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        if body.len() > 8192 {
            return respond_err(req, 413, "Telemetry payload too large");
        }
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let clip = |key: &str, max_chars: usize| -> String {
            v[key]
                .as_str()
                .unwrap_or("")
                .trim()
                .chars()
                .take(max_chars)
                .collect()
        };
        let kind = {
            let k = clip("kind", 48);
            if k.is_empty() { "error".to_string() } else { k }
        };
        let message = clip("message", 512);
        if message.is_empty() {
            return respond_err(req, 400, "Missing error message");
        }
        let source = clip("source", 256);
        let line = v["line"].as_u64().unwrap_or(0).min(u32::MAX as u64) as u32;
        let col = v["col"].as_u64().unwrap_or(0).min(u32::MAX as u64) as u32;
        let stack = clip("stack", 1024);
        let tab = clip("tab", 64);
        let url = clip("url", 256);
        if let Ok(mut store) = telemetry_store().lock() {
            store.record_client_error(kind, message, source, line, col, stack, tab, url);
        }
        respond_json(req, 200, &serde_json::json!({ "ok": true }));
        return;
    }
    if method == Method::Get && path_only == "/api/debug/telemetry" {
        let sandbox_mode = state_arc.lock().unwrap().sandbox_mode;
        let payload = if let Ok(store) = telemetry_store().lock() {
            let uptime_secs = (timeutil::now_unix_secs() - store.boot_unix_secs).max(0);
            let mut routes_map = serde_json::Map::new();
            for (k, ring) in &store.routes {
                routes_map.insert(k.clone(), ring.summary());
            }
            let errs: Vec<&ClientErrorEntry> = store.client_errors.iter().rev().collect();
            serde_json::json!({
                "ok": true,
                "uptime_secs": uptime_secs,
                "sandbox_mode": sandbox_mode,
                "total_requests": store.total_requests,
                "client_error_total": store.client_error_total,
                "client_errors": errs,
                "routes": routes_map,
            })
        } else {
            serde_json::json!({ "ok": false, "error": "Telemetry lock poisoned" })
        };
        respond_json(req, 200, &payload);
        return;
    }

    // Engine PIN Lock endpoints (GET /api/engine/status, POST /api/engine/unlock, POST /api/engine/lock)
    if method == Method::Get && path_only == "/api/engine/status" {
        respond_json(req, 200, &serde_json::json!({ "ok": true, "unlocked": engine_unlocked }));
        return;
    }
    if method == Method::Post && path_only == "/api/engine/unlock" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let pin = v["pin"].as_str().unwrap_or("").trim();
        if hash_pin("__engine__", pin) != hash_pin("__engine__", auth::ENGINE_PIN_VALUE) {
            return respond_err(req, 401, "Incorrect PIN");
        }
        let cookie = {
            let st = state_arc.lock().unwrap();
            let tok = st.session_signer.sign(auth::ENGINE_SESSION_SUBJECT);
            auth::build_engine_cookie_header(&tok, is_https_req)
        };
        respond_json_with_cookie(
            req,
            200,
            &serde_json::json!({ "ok": true, "unlocked": true }),
            &cookie,
        );
        return;
    }
    if method == Method::Post && path_only == "/api/engine/lock" {
        let cookie = auth::build_clear_engine_cookie_header(is_https_req);
        respond_json_with_cookie(
            req,
            200,
            &serde_json::json!({ "ok": true, "unlocked": false }),
            &cookie,
        );
        return;
    }

    // Centralized Engine PIN Lock enforcement for ALL Engine & Anime admin/delete/retime/audit/edit routes!
    let requires_engine_unlock =
        (method != Method::Get && path_only.starts_with("/api/seeder/"))
        || path_only == "/api/subs/match-kitsunekko"
        || path_only == "/api/pipeline/audit"
        || path_only == "/api/pipeline/repair"
        || (method != Method::Get && path_only.starts_with("/api/pipeline/"))
        || (method == Method::Delete && path_only.starts_with("/api/anime/"))
        || ((method == Method::Put || method == Method::Patch) && path_only.starts_with("/api/anime/"))
        || (method == Method::Post && path_only == "/api/anime")
        || (method == Method::Post && path_only == "/api/open-media-root")
        || (method == Method::Post
            && (path_only == "/api/upload/bulk-item" || path_only == "/api/upload/bulk-finalize"))
        || (method == Method::Post
            && path_only.starts_with("/api/anime/")
            && (path_only.ends_with("/whisper")
                || path_only.ends_with("/open-folder")
                || path_only.ends_with("/upload")))
        || (method == Method::Post
            && path_only.starts_with("/api/subtitles/")
            && path_only.ends_with("/generate"));
    if requires_engine_unlock && !engine_unlocked {
        respond_json(
            req,
            403,
            &serde_json::json!({
                "error": "Engine PIN required",
                "engine_locked": true
            }),
        );
        return;
    }
    let is_stateless_social_api = path_only == "/api/presence" || path_only.starts_with("/api/party/");
    let caller_acct_id: String = if let Some(ref verified) = verified_cookie_acct {
        if path_only.starts_with("/api/") && !is_public_unauth_route && !is_stateless_social_api {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(verified);
        }
        verified.clone()
    } else if is_local_req {
        let mut st = state_arc.lock().unwrap();
        let resolved = local_req_acct
            .as_deref()
            .filter(|id| st.accounts.accounts.iter().any(|a| a.id == *id))
            .unwrap_or("default")
            .to_string();
        if path_only.starts_with("/api/") && !is_public_unauth_route && !is_stateless_social_api {
            let _ = st.ensure_loaded_account(&resolved);
        }
        resolved
    } else {
        String::new()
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
            let acct = st.accounts.accounts.iter().find(|a| a.id == caller_acct_id);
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

    // Sango Poker 3D Studio Art Assets (GET /poker-assets/<name>) — cached immutably for 0ms load!
    if method == Method::Get && path_only.starts_with("/poker-assets/") {
        let raw_name = path_only.trim_start_matches("/poker-assets/");
        if let Some(fname) = safe_segment(raw_name) {
            let p = {
                let st = state_arc.lock().unwrap();
                st.app_root.join("assets").join("poker").join(&fname)
            };
            if let Ok(bytes) = fs::read(&p) {
                let mime = if fname.ends_with(".webp") {
                    "image/webp"
                } else if fname.ends_with(".jpg") || fname.ends_with(".jpeg") {
                    "image/jpeg"
                } else {
                    "image/png"
                };
                let resp = Response::from_data(bytes)
                    .with_header(Header::from_bytes("Content-Type", mime).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "public, max-age=31536000, immutable").unwrap());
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

        let imdb_id = crate::media_db::resolve_imdb_id_for_media(&media_root, &anime_id, &clean_title);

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
            imdb_id = crate::media_db::resolve_imdb_id_for_media(&media_root, &anime_id, &clean_title);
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
            let u = st.cloud_sync_url();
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
            let u = st.cloud_sync_url();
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
            let u = st.cloud_sync_url();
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
            let u = st.cloud_sync_url();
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
            let u = st.cloud_sync_url();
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
            let u = st.cloud_sync_url();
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
            let u = st.cloud_sync_url();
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
            let u = st.cloud_sync_url();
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

    // GET /api/subtitles/{anime_id}/{episode_id}/en (Time-aligned English subtitles from .subs_en/, sidecar, or embedded MKV track!)
    if method == Method::Get
        && path_only.starts_with("/api/subtitles/")
        && path_only.ends_with("/en")
    {
        let mid = path_only
            .trim_start_matches("/api/subtitles/")
            .trim_end_matches("/en");
        let Some((aid_raw, eid_raw)) = mid.split_once('/') else {
            return respond_err(req, 400, "Invalid subtitles path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe subtitles path");
        };
        let (series_dir, fname_opt, media_in) = {
            let st = state_arc.lock().unwrap();
            let fname_opt = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                .and_then(|e| e.filename.clone());
            let sdir = st.media_root.join(&anime_id);
            let min = fname_opt
                .as_ref()
                .map(|fname| {
                    let lp = sdir.join(fname);
                    if lp.is_file() {
                        lp.to_string_lossy().to_string()
                    } else {
                        let r2_u = st.cloud_sync_url();
                        if !r2_u.is_empty() {
                            let r2_sid = st.resolve_r2_series_id(&anime_id, fname);
                            cloud_sync::remote_stream_url(&r2_u, &st.cloud_sync_secret, &r2_sid, fname)
                        } else {
                            String::new()
                        }
                    }
                })
                .unwrap_or_default();
            (sdir, fname_opt, min)
        };
        let Some(fname) = fname_opt else {
            return respond_json(req, 200, &serde_json::json!({ "ok": true, "available": false, "cues": [] }));
        };
        if let Some(en_path) = subs::find_or_extract_en_subtitles(&series_dir, &fname, &media_in) {
            if let Ok(cues) = subs::load_raw_subtitles(&en_path) {
                return respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "available": !cues.is_empty(), "cues": cues }),
                );
            }
        }
        return respond_json(req, 200, &serde_json::json!({ "ok": true, "available": false, "cues": [] }));
    }

    // POST /api/subtitles/{anime_id}/{episode_id}/generate — DISABLED (human JP subtitles only; no Whisper AI generation)
    if method == Method::Post
        && path_only.starts_with("/api/subtitles/")
        && path_only.ends_with("/generate")
    {
        return respond_err(
            req,
            400,
            "Whisper AI subtitle generation is disabled — Sango uses human-transcribed Japanese subtitles only.",
        );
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
                    let jm_guard = jmdict_arc.lock().unwrap();
                    let mp_guard = morph_arc.lock().unwrap();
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
        let (sub_path, morph_arc, jmdict_arc, jmnedict_arc, freq_arc, mr, vocab_snap, vocab_rev) = {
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
                st.user_ref(&caller_acct_id).vocab.clone(),
                st.vocab_rev(&caller_acct_id),
            )
        };
        let Some(p) = sub_path else {
            return respond_json(req, 200, &serde_json::json!({ "cues": [] }));
        };
        let sub_sig = fs::metadata(&p)
            .ok()
            .map(|m| {
                let mt = m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                format!("{}:{}", m.len(), mt)
            })
            .unwrap_or_default();
        static SUB_RESP_CACHE: OnceLock<RwLock<HashMap<(String, String, String, u64), CachedJsonPayload>>> =
            OnceLock::new();
        let cache_key = (
            format!("{}::{}", anime_id, episode_id),
            sub_sig,
            caller_acct_id.clone(),
            vocab_rev,
        );
        let sub_cache = SUB_RESP_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
        if let Some(hit) = sub_cache.read().unwrap().get(&cache_key).cloned() {
            hit.respond(req, 200);
            return;
        }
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
                let payload = CachedJsonPayload::from_value(&serde_json::json!({ "cues": rich_cues }));
                if !rich_cues.is_empty() && morph_arc.lock().unwrap().is_some() {
                    let mut w = sub_cache.write().unwrap();
                    if w.len() >= 48 {
                        w.clear();
                    }
                    w.insert(cache_key, payload.clone());
                }
                payload.respond(req, 200);
            }
            Err(e) => respond_err(req, 500, &e),
        }
        return;
    }


    if routes_dict_vocab::matches(path_only) {
        routes_dict_vocab::handle(req, method, path_only, query, caller_acct_id, state_arc);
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
                .user_mut(&caller_acct_id)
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
            st.save_account(&caller_acct_id);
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
            let (media_root, fname_opt, ep_num_opt, ep_seq_opt, cover_opt) = {
                let st = state_arc.lock().unwrap();
                let series = st.library.iter().find(|a| a.id == anime_id);
                let ep_match = series.and_then(|s| {
                    s.episodes
                        .iter()
                        .enumerate()
                        .find(|(_, e)| e.id == ep_id)
                        .map(|(idx, e)| (e.filename.clone(), e.number, idx + 1))
                });
                let cov = series.and_then(|s| s.cover_file.clone());
                (
                    st.media_root.clone(),
                    ep_match.as_ref().and_then(|m| m.0.clone()),
                    ep_match.as_ref().map(|m| m.1),
                    ep_match.as_ref().map(|m| m.2),
                    cov,
                )
            };
            let series_dir = media_root.join(&anime_id);
            let thumbs_dir = series_dir.join(".thumbs");
            let mut thumb_path = thumbs_dir.join(format!("{}.jpg", safe_eid));
            // Seamless backward compatibility with pre-overhaul sequential S2+ thumbnail filenames (`ep-25.jpg`)
            if !thumb_path.is_file() {
                if let Some(seq) = ep_seq_opt {
                    let legacy_seq = thumbs_dir.join(format!("ep-{:02}.jpg", seq));
                    if legacy_seq.is_file() {
                        thumb_path = legacy_seq;
                    }
                }
            }
            if !thumb_path.is_file() {
                if let Some(num) = ep_num_opt {
                    let legacy_num = thumbs_dir.join(format!("ep-{:02}.jpg", num));
                    if legacy_num.is_file() {
                        thumb_path = legacy_num;
                    }
                }
            }

            if !thumb_path.is_file() {
                if let Some(ref fname) = fname_opt {
                    let media_path = series_dir.join(fname);
                    if media_path.is_file() && crate::media_parser::is_video_path(&media_path) {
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

    // GET /api/clip/{anime_id}/{ep_id}?start=<secs>&end=<secs>
    // Fast cached short H.264+AAC MP4 clip (local SSD or Cloudflare R2) for floating hover video previews!
    if matches!(method, Method::Get | Method::Head) && path_only.starts_with("/api/clip/") {
        let rest = path_only.trim_start_matches("/api/clip/");
        let Some((raw_aid, raw_eid)) = rest.split_once('/') else {
            return respond_err(req, 400, "Invalid clip path");
        };
        let Some(anime_id) = safe_segment(raw_aid) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let ep_id = percent_decode_str(raw_eid)
            .decode_utf8()
            .map(|c| c.into_owned())
            .unwrap_or_else(|_| raw_eid.to_string());
        let mut start_s: f64 = 0.0;
        let mut end_s: f64 = 0.0;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if k == "start" {
                    start_s = v.parse::<f64>().unwrap_or(0.0).max(0.0);
                } else if k == "end" {
                    end_s = v.parse::<f64>().unwrap_or(0.0).max(0.0);
                }
            }
        }
        let clip_start = (start_s - 0.12).max(0.0);
        let clip_dur = (if end_s > start_s { end_s - start_s + 0.55 } else { 3.8 }).clamp(1.8, 8.0);

        let (app_root, fname_str, media_input) = {
            let st = state_arc.lock().unwrap();
            let fname_opt = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .and_then(|s| s.episodes.iter().find(|e| e.id == ep_id))
                .and_then(|e| e.filename.clone());
            let inp = fname_opt.as_ref().and_then(|fname| {
                let lp = st.media_root.join(&anime_id).join(fname);
                if lp.is_file() {
                    Some(lp.to_string_lossy().to_string())
                } else {
                    let r2_u = st.cloud_sync_url();
                    if !r2_u.is_empty() {
                        let r2_sid = st.resolve_r2_series_id(&anime_id, fname);
                        Some(cloud_sync::remote_stream_url(&r2_u, &st.cloud_sync_secret, &r2_sid, fname))
                    } else {
                        None
                    }
                }
            });
            (st.app_root.clone(), fname_opt.unwrap_or_default(), inp)
        };
        let Some(media_src) = media_input else {
            return respond_err(req, 404, "Episode media not available");
        };

        let clip_dir = app_root.join("data").join("clip_cache");
        let _ = fs::create_dir_all(&clip_dir);
        let mut h: u64 = 14695981039346656037;
        for b in format!("v3|{}|{}|{:.2}|{:.2}", anime_id, ep_id, clip_start, clip_dur).bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(1099511628211);
        }
        let clip_path = clip_dir.join(format!("c_{:016x}.mp4", h));
        if !clip_path.is_file() || clip_path.metadata().map(|m| m.len() < 2048).unwrap_or(true) {
            let jpn_audio_map = if !fname_str.is_empty() {
                get_or_probe_media_audio(&state_arc, &anime_id, &fname_str, &media_src)
                    .jpn_audio_idx
                    .map(|i| format!("0:{}", i))
                    .unwrap_or_else(|| "0:a:0?".to_string())
            } else {
                "0:a:0?".to_string()
            };
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let tmp_path = clip_dir.join(format!("c_{:016x}.{}.tmp.mp4", h, nonce));
            // Hybrid 2-stage seek: fast keyframe seek ~2.5s before target, then exact frame+sample trim
            // after -i so video frame 0 and audio sample 0 start at 0.000s with zero B-frame reorder jitter!
            let fast_ss = (clip_start - 2.5).max(0.0);
            let fine_ss = (clip_start - fast_ss).max(0.0);
            let mut cmd = Command::new("ffmpeg");
            cmd.args(["-hide_banner", "-loglevel", "error"]);
            if media_src.starts_with("http") {
                cmd.args(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "2"]);
            }
            if fast_ss > 0.001 {
                cmd.args(["-ss", &format!("{:.3}", fast_ss)]);
            }
            cmd.args(["-i", &media_src]);
            if fine_ss > 0.001 {
                cmd.args(["-ss", &format!("{:.3}", fine_ss)]);
            }
            cmd.args([
                "-t", &format!("{:.3}", clip_dur),
                "-map", "0:v:0",
                "-map", &jpn_audio_map,
                "-sn", "-dn", "-map_chapters", "-1",
                "-vf", "scale=640:-2,format=yuv420p,setpts=PTS-STARTPTS",
                "-fps_mode", "cfr",
                "-af", "asetpts=PTS-STARTPTS,aresample=async=1:min_hard_comp=0.100000,afade=t=in:st=0:d=0.012",
                "-c:v", "libx264",
                "-preset", "veryfast",
                "-profile:v", "main",
                "-level", "3.1",
                "-crf", "24",
                "-bf", "0",
                "-g", "24",
                "-c:a", "aac",
                "-ar", "48000",
                "-ac", "2",
                "-b:a", "128k",
                "-shortest",
                "-movflags", "+faststart",
                "-y",
                &tmp_path.to_string_lossy(),
            ]);
            let ok = cmd.status().map(|s| s.success()).unwrap_or(false);
            if ok && tmp_path.is_file() && tmp_path.metadata().map(|m| m.len() >= 2048).unwrap_or(true) {
                let _ = fs::rename(&tmp_path, &clip_path);
            } else {
                let _ = fs::remove_file(&tmp_path);
                return respond_err(req, 502, "Clip render failed");
            }
        }
        handle_stream(req, &clip_path);
        return;
    }

    // GET /api/state
    if method == Method::Get && path_only == "/api/state" {
        let payload = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let rev = st.vocab_rev(&caller_acct_id);
            serde_json::json!({
                "config": st.public_config_for(&caller_acct_id),
                "library": st.library,
                "playlists": st.user_ref(&caller_acct_id).data.playlists,
                "history": st.user_ref(&caller_acct_id).data.history,
                "active_session": st.user_ref(&caller_acct_id).active_session,
                "stats": st.compute_stats_for(&caller_acct_id),
                "media_root": st.media_root.to_string_lossy(),
                "whisper_ready": false,
                "vocab": st.user_ref(&caller_acct_id).vocab,
                "vocab_rev": rev,
                "library_rev": st.library_rev,
                "progress": st.user_ref(&caller_acct_id).data.progress,
                "anki_card_counts": st.user_ref(&caller_acct_id).data.anki_card_counts,
                "ingest_jobs": st.ingest_jobs,
                "youtube": st.youtube.videos,
                "active_account": st.public_account_for(&caller_acct_id),
                "accounts": st.public_accounts(),
                "engine_unlocked": engine_unlocked,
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
        let (target_acct_opt, target_vocab, my_vocab, my_rev, tgt_rev, jm_arc, fr_arc, all_accts) = {
            let st = state_arc.lock().unwrap();
            let tgt = st
                .accounts
                .accounts
                .iter()
                .find(|a| a.id == target_id || a.username.eq_ignore_ascii_case(&target_id))
                .cloned();
            let trev = tgt.as_ref().map(|a| st.vocab_rev(&a.id)).unwrap_or(0);
            let tv = tgt
                .as_ref()
                .map(|a| st.user_ref(&a.id).vocab.clone())
                .unwrap_or_default();
            let mv = st.user_ref(&caller_acct_id).vocab.clone();
            let mrev = st.vocab_rev(&caller_acct_id);
            (
                tgt,
                tv,
                mv,
                mrev,
                trev,
                Arc::clone(&st.jmdict),
                Arc::clone(&st.freq),
                st.public_accounts(),
            )
        };
        let Some(target_acct) = target_acct_opt else {
            return respond_err(req, 404, "Account not found");
        };
        static KNOWN_WORDS_CACHE: OnceLock<RwLock<HashMap<(String, u64, String, u64), CachedJsonPayload>>> =
            OnceLock::new();
        let kw_cache = KNOWN_WORDS_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
        let kw_key = (caller_acct_id.clone(), my_rev, target_acct.id.clone(), tgt_rev);
        if let Some(hit) = kw_cache.read().unwrap().get(&kw_key).cloned() {
            hit.respond(req, 200);
            return;
        }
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
            let my_status: &'static str = if is_self {
                "known"
            } else {
                my_vocab.resolve_status(jm_ref, w, "", false).0.as_str()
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

        let kw_val = serde_json::json!({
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
            });
        let cached_kw = CachedJsonPayload::from_value(&kw_val);
        if jm_ref.is_some() {
            let mut w = kw_cache.write().unwrap();
            if w.len() >= 24 {
                w.clear();
            }
            w.insert(kw_key, cached_kw.clone());
        }
        cached_kw.respond(req, 200);
        return;
    }

    // GET /api/accounts (sanitized minimal login-picker cards when unauthenticated on public host!)
    if method == Method::Get && path_only == "/api/accounts" {
        let payload = {
            let st = state_arc.lock().unwrap();
            if is_authenticated {
                let active_pub = st
                    .public_account_for(&caller_acct_id)
                    .or_else(|| st.public_account_for("default"));
                serde_json::json!({
                    "authenticated": true,
                    "active_account": active_pub,
                    "accounts": st.public_accounts(),
                })
            } else {
                serde_json::json!({
                    "authenticated": false,
                    "active_account": serde_json::Value::Null,
                    "accounts": st.public_accounts_minimal(),
                })
            }
        };
        respond_json(req, 200, &payload);
        return;
    }

    // POST /api/accounts/logout (Clear signed HttpOnly session cookie)
    if method == Method::Post && path_only == "/api/accounts/logout" {
        let cookie = auth::build_clear_session_cookie_header(is_https_req);
        respond_json_with_cookie(req, 200, &serde_json::json!({ "ok": true }), &cookie);
        return;
    }

    // POST /api/accounts/register (Create new isolated user account + issue HMAC-signed session cookie)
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
                let (payload, cookie) = {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&new_id);
                    let tok = st.session_signer.sign(&new_id);
                    let cookie = auth::build_session_cookie_header(&tok, is_https_req);
                    let payload = serde_json::json!({
                        "ok": true,
                        "active_account": st.public_account_for(&new_id),
                        "accounts": st.public_accounts(),
                    });
                    (payload, cookie)
                };
                respond_json_with_cookie(req, 200, &payload, &cookie);
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // POST /api/accounts/login (Verify PIN + issue HMAC-signed HttpOnly session cookie)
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
                let (payload, cookie) = {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.ensure_loaded_account(&switched_id);
                    let tok = st.session_signer.sign(&switched_id);
                    let cookie = auth::build_session_cookie_header(&tok, is_https_req);
                    let payload = serde_json::json!({
                        "ok": true,
                        "active_account": st.public_account_for(&switched_id),
                        "accounts": st.public_accounts(),
                    });
                    (payload, cookie)
                };
                respond_json_with_cookie(req, 200, &payload, &cookie);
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
            st.user_mut(&caller_acct_id).data.config.prefs.theme = theme;
            st.user_mut(&caller_acct_id).data.config.tracking_mode = tracking_mode;
            st.user_mut(&caller_acct_id).data.config.daily_goal_minutes = goal;
            st.user_mut(&caller_acct_id).data.config.onboarded = true;

            if !interests.is_empty() && st.user_ref(&caller_acct_id).data.config.yt_tabs.is_empty() {
                let builtin_lower = ["for you", "all", "vlog", "vlogs", "talk", "gaming", "tech", "jp", "news", "saved"];
                for (idx, lbl) in interests.iter().take(6).enumerate() {
                    if builtin_lower.contains(&lbl.to_lowercase().as_str()) {
                        continue;
                    }
                    st.user_mut(&caller_acct_id).data.config.yt_tabs.push(YtCustomTab {
                        id: format!("ob-{}-{}", idx, timeutil::now_unix_millis() % 10000),
                        label: lbl.clone(),
                        query: lbl.clone(),
                    });
                }
            }

            if level == "n4" || level == "intermediate" || level == "advanced" {
                for w in n5_seed {
                    st.user_mut(&caller_acct_id).vocab.set_status(w, "known");
                }
            }
            if level == "intermediate" || level == "advanced" {
                for w in n4_extra {
                    st.user_mut(&caller_acct_id).vocab.set_status(w, "known");
                }
            }
            if let Some(arr) = v["seed_known_words"].as_array() {
                for x in arr {
                    if let Some(w) = x.as_str() {
                        st.user_mut(&caller_acct_id).vocab.set_status(w, "known");
                    }
                }
            }

            let active_id = caller_acct_id.clone();
            if let Some(acc) = st.accounts.accounts.iter_mut().find(|a| a.id == active_id) {
                acc.onboarded = true;
            }
            st.user_mut(&caller_acct_id).yt_cat_cache.clear();
            st.save_accounts();
            let rev = st.save_vocab_and_profile_for(&caller_acct_id);
            serde_json::json!({
                "ok": true,
                "config": st.public_config_for(&caller_acct_id),
                "vocab": st.user_ref(&caller_acct_id).vocab,
                "vocab_rev": rev,
                "active_account": st.public_account_for(&caller_acct_id),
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
        if !is_local_req && edit_id != caller_acct_id {
            return respond_err(req, 403, "You can only edit your own profile");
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
            let caller_is_owner = caller_acct_id == edit_id;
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
                "active_account": st.public_account_for(&caller_acct_id),
                "accounts": st.public_accounts(),
                "engine_unlocked": engine_unlocked,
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
        if !is_local_req && del_id != caller_acct_id {
            return respond_err(req, 403, "You can only delete your own profile");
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
            let dir = st.app_root.join("profile").join("users").join(&del_id);
            let _ = fs::remove_dir_all(&dir);
            st.save_accounts();
            serde_json::json!({
                "ok": true,
                "active_account": st.public_account_for(&caller_acct_id),
                "accounts": st.public_accounts(),
                "engine_unlocked": engine_unlocked,
            })
        };
        if del_id == caller_acct_id {
            let cookie = auth::build_clear_session_cookie_header(is_https_req);
            respond_json_with_cookie(req, 200, &payload, &cookie);
        } else {
            respond_json(req, 200, &payload);
        }
        return;
    }


    if routes_cards::matches(path_only) {
        routes_cards::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }
    if routes_social::matches(path_only) {
        routes_social::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }
    if routes_anki::matches(path_only) {
        routes_anki::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }
    if routes_arena::matches(path_only) {
        routes_arena::handle(req, method, path_only, query, caller_acct_id, state_arc);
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
        static ANIME_COMP_CACHE: OnceLock<RwLock<HashMap<(String, u64, u64), CachedJsonPayload>>> = OnceLock::new();
        let comp_cache = ANIME_COMP_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
        let (comp_key, series_jobs, media_root, vocab, morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            let ck_top = (caller_acct_id.clone(), st.vocab_rev(&caller_acct_id), st.library_rev);
            if let Some(hit) = comp_cache.read().unwrap().get(&ck_top).cloned() {
                drop(st);
                hit.respond(req, 200);
                return;
            }
            let mut jobs: Vec<(String, Vec<(String, PathBuf, Option<Arc<Vec<EpLemmaCount>>>)>)> = Vec::new();
            for a in &st.library {
                let sdir = st.media_root.join(&a.id);
                let subbed: Vec<(String, PathBuf)> = a
                    .episodes
                    .iter()
                    .filter_map(|e| {
                        let sf = e.subtitle_file.as_ref()?;
                        Some((e.id.clone(), sdir.join(sf)))
                    })
                    .collect();
                if subbed.is_empty() {
                    continue;
                }
                let mut picked_indices: Vec<usize> = Vec::new();
                let n = subbed.len();
                let max_sample = 5usize.min(n);
                for s in 0..max_sample {
                    let idx = if max_sample <= 1 { 0 } else { (s * (n - 1)) / (max_sample - 1) };
                    if !picked_indices.contains(&idx) {
                        picked_indices.push(idx);
                    }
                }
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
                        (eid.clone(), p.clone(), st.ep_lemma_cache.get(&ck).map(Arc::clone))
                    })
                    .collect();
                jobs.push((a.id.clone(), ep_items));
            }
            (
                ck_top,
                jobs,
                st.media_root.clone(),
                st.user_ref(&caller_acct_id).vocab.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };

        let mut new_cache_entries: Vec<(String, Arc<Vec<EpLemmaCount>>)> = Vec::new();
        let mut out_map = serde_json::Map::new();
        let mut any_missing_morph = false;

        for (aid, ep_items) in series_jobs {
            let mut series_counts: Vec<EpLemmaCount> = Vec::new();
            let mut sampled = 0u32;
            for (eid, spath, cached_opt) in ep_items {
                let counts_arc: Option<Arc<Vec<EpLemmaCount>>> = if let Some(c) = cached_opt {
                    Some(c)
                } else if !spath.is_file() {
                    None
                } else if let Some(disk_c) = crate::pipeline::load_episode_token_cache(&media_root, &aid, &eid, &spath) {
                    let vec = cached_lemmas_to_ep_counts(&disk_c.lemmas);
                    if !vec.is_empty() {
                        let a_vec = Arc::new(vec);
                        new_cache_entries.push((format!("{}::{}", aid, eid), Arc::clone(&a_vec)));
                        Some(a_vec)
                    } else {
                        None
                    }
                } else {
                    let jm_g = jmdict_arc.lock().unwrap();
                    let nm_g = jmnedict_arc.lock().unwrap();
                    let mp_g = morph_arc.lock().unwrap();
                    if mp_g.is_some() {
                        let sub_rel = spath
                            .strip_prefix(media_root.join(&aid))
                            .ok()
                            .map(|p| p.to_string_lossy().replace('\\', "/"))
                            .unwrap_or_default();
                        let vec = match tokenize_and_cache_episode(
                            &spath,
                            &media_root,
                            &aid,
                            &eid,
                            &sub_rel,
                            mp_g.as_ref(),
                            jm_g.as_ref(),
                            nm_g.as_ref(),
                        ) {
                            Ok(cache) => cached_lemmas_to_ep_counts(&cache.lemmas),
                            Err(_) => tokenize_episode_lemma_counts(
                                &spath,
                                &media_root,
                                &aid,
                                mp_g.as_ref(),
                                jm_g.as_ref(),
                                nm_g.as_ref(),
                            ),
                        };
                        if !vec.is_empty() {
                            let a_vec = Arc::new(vec);
                            new_cache_entries.push((format!("{}::{}", aid, eid), Arc::clone(&a_vec)));
                            Some(a_vec)
                        } else {
                            None
                        }
                    } else {
                        any_missing_morph = true;
                        None
                    }
                };
                if let Some(ca) = counts_arc {
                    if !ca.is_empty() {
                        sampled += 1;
                        series_counts.extend(ca.iter().cloned());
                    }
                }
            }
            let jm_g = jmdict_arc.lock().unwrap();
            let (known_toks, total_toks, known_uniq, unk_uniq) =
                score_episode_counts(&series_counts, &vocab, jm_g.as_ref());
            if total_toks > 0 {
                let pct = ((known_toks as f64 / total_toks as f64) * 100.0).round() as u32;
                out_map.insert(aid, serde_json::json!({
                    "pct": pct.min(100),
                    "known_uniq": known_uniq,
                    "total_uniq": known_uniq + unk_uniq,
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

        let payload = CachedJsonPayload::from_value(&serde_json::json!({ "series": out_map }));
        if !any_missing_morph && jmdict_arc.lock().unwrap().is_some() {
            let mut w = comp_cache.write().unwrap();
            if w.len() >= 24 {
                w.clear();
            }
            w.insert(comp_key, payload.clone());
        }
        payload.respond(req, 200);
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
        let (ep_subs, cached_lemmas, media_root, vocab, morph_arc, jmdict_arc, jmnedict_arc) = {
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
            let mut cached: HashMap<String, Arc<Vec<EpLemmaCount>>> = HashMap::new();
            for (eid, _) in &eps {
                let ck = format!("{}::{}", anime_id, eid);
                if let Some(v) = st.ep_lemma_cache.get(&ck) {
                    cached.insert(eid.clone(), Arc::clone(v));
                }
            }
            (
                eps,
                cached,
                st.media_root.clone(),
                st.user_ref(&caller_acct_id).vocab.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };

        let mut new_cache_entries: Vec<(String, Arc<Vec<EpLemmaCount>>)> = Vec::new();
        let mut ep_stats = serde_json::Map::new();

        for (eid, spath) in ep_subs {
            let counts_arc: Option<Arc<Vec<EpLemmaCount>>> = if let Some(c) = cached_lemmas.get(&eid) {
                Some(Arc::clone(c))
            } else if let Some(disk_c) = crate::pipeline::load_episode_token_cache(&media_root, &anime_id, &eid, &spath) {
                let vec = cached_lemmas_to_ep_counts(&disk_c.lemmas);
                if !vec.is_empty() {
                    let av = Arc::new(vec);
                    new_cache_entries.push((format!("{}::{}", anime_id, eid), Arc::clone(&av)));
                    Some(av)
                } else {
                    None
                }
            } else {
                let jm_g = jmdict_arc.lock().unwrap();
                let nm_g = jmnedict_arc.lock().unwrap();
                let mp_g = morph_arc.lock().unwrap();
                if mp_g.is_some() {
                    let sub_rel = spath
                        .strip_prefix(media_root.join(&anime_id))
                        .ok()
                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                        .unwrap_or_default();
                    let vec = match tokenize_and_cache_episode(
                        &spath,
                        &media_root,
                        &anime_id,
                        &eid,
                        &sub_rel,
                        mp_g.as_ref(),
                        jm_g.as_ref(),
                        nm_g.as_ref(),
                    ) {
                        Ok(cache) => cached_lemmas_to_ep_counts(&cache.lemmas),
                        Err(_) => tokenize_episode_lemma_counts(
                            &spath,
                            &media_root,
                            &anime_id,
                            mp_g.as_ref(),
                            jm_g.as_ref(),
                            nm_g.as_ref(),
                        ),
                    };
                    if !vec.is_empty() {
                        let av = Arc::new(vec);
                        new_cache_entries.push((format!("{}::{}", anime_id, eid), Arc::clone(&av)));
                        Some(av)
                    } else {
                        None
                    }
                } else {
                    None
                }
            };

            let jm_g = jmdict_arc.lock().unwrap();
            let empty_slice: &[EpLemmaCount] = &[];
            let (known_toks, total_toks, _known_uniq, unk_uniq) =
                score_episode_counts(counts_arc.as_deref().map_or(empty_slice, |v| v.as_slice()), &vocab, jm_g.as_ref());
            if total_toks > 0 {
                let pct = ((known_toks as f64 / total_toks as f64) * 100.0).round() as u32;
                ep_stats.insert(eid, serde_json::json!({
                    "pct": pct.min(100),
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
            let target_id = caller_acct_id.as_str();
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
        let norm_mt = crate::media_db::normalize_media_type(&parsed.media_type).to_string();
        let library = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            crate::library::unmark_anime_deleted(&st.media_root, &id);
            let folder = st.media_root.join(&id);
            let _ = fs::create_dir_all(&folder);
            // Persist media_type in series_meta.json so unified DB & scanner honor it immediately
            let meta_path = folder.join("series_meta.json");
            let mut meta: crate::kitsunekko::CachedSeriesMeta = fs::read_to_string(&meta_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            meta.title = parsed.title.trim().to_string();
            if !parsed.jp_title.trim().is_empty() {
                meta.jp_title = parsed.jp_title.trim().to_string();
            }
            meta.media_type = norm_mt.clone();
            if meta.source_db.is_empty() {
                meta.source_db = "manual".to_string();
            }
            if let Ok(s) = serde_json::to_string_pretty(&meta) {
                let _ = fs::write(&meta_path, s);
            }
            if !st.user_ref(&caller_acct_id).data.custom_anime.iter().any(|a| a.id == id) {
                st.user_mut(&caller_acct_id).data.custom_anime.push(CustomAnimeMeta {
                    id: id.clone(),
                    title: parsed.title.trim().to_string(),
                    jp_title: parsed.jp_title.trim().to_string(),
                    subtitle: if parsed.subtitle.trim().is_empty() {
                        crate::media_db::default_subtitle_for_type(&norm_mt).into()
                    } else {
                        parsed.subtitle.trim().to_string()
                    },
                    accent: if parsed.accent.trim().is_empty() {
                        "#EE4766".into()
                    } else {
                        parsed.accent.trim().to_string()
                    },
                    media_type: norm_mt.clone(),
                });
                st.save_account(&caller_acct_id);
            }
            st.rescan();
            st.library.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "id": id, "library": library }));
        return;
    }

    // PUT /api/anime/{id}/meta or PATCH /api/anime/{id} — edit media metadata, media_type, or refresh from Unified DB
    if (method == Method::Put || method == Method::Patch) && path_only.starts_with("/api/anime/") {
        let rest = path_only.trim_start_matches("/api/anime/");
        let raw_id = rest.strip_suffix("/meta").unwrap_or(rest);
        let Some(aid) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid media id");
        };
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: UpdateMediaMetaReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };

        let (app_root, media_root) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), st.media_root.clone())
        };
        let folder = media_root.join(&aid);
        if !folder.is_dir() {
            return respond_err(req, 404, "Media folder not found");
        }
        let meta_path = folder.join("series_meta.json");
        let mut meta: crate::kitsunekko::CachedSeriesMeta = fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        if let Some(ref t) = parsed.title {
            let tt = t.trim();
            if !tt.is_empty() {
                meta.title = tt.to_string();
            }
        }
        if let Some(ref jp) = parsed.jp_title {
            meta.jp_title = jp.trim().to_string();
        }
        if let Some(ref mt) = parsed.media_type {
            meta.media_type = crate::media_db::normalize_media_type(mt).to_string();
            meta.source_db = "manual".to_string();
        }
        if let Some(ref desc) = parsed.description {
            meta.description = desc.trim().to_string();
        }
        if let Some(ref imdb) = parsed.imdb_id {
            meta.imdb_id = imdb.trim().to_string();
        }
        if let Some(yr) = parsed.year {
            meta.year = if yr > 1900 { Some(yr) } else { None };
        }
        if let Some(ref g) = parsed.genres {
            meta.genres = g.iter().map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect();
        }
        if let Ok(s) = serde_json::to_string_pretty(&meta) {
            let _ = fs::write(&meta_path, s);
        }

        // Update matching custom_anime entry if one exists so it doesn't shadow the edited title/type
        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            if let Some(ca) = st
                .user_mut(&caller_acct_id)
                .data
                .custom_anime
                .iter_mut()
                .find(|a| a.id == aid)
            {
                if !meta.title.is_empty() {
                    ca.title = meta.title.clone();
                }
                ca.jp_title = meta.jp_title.clone();
                if !meta.media_type.is_empty() {
                    ca.media_type = meta.media_type.clone();
                    ca.subtitle = crate::media_db::default_subtitle_for_type(&meta.media_type).into();
                }
                st.save_account(&caller_acct_id);
            }
            st.rescan();
        }

        if parsed.refresh_from_db {
            // Clear stale art caches so fresh cover, logo, and banner are fetched for the updated identity
            for cf in ["cover.jpg", "cover.jpeg", "cover.png", "cover.webp"] {
                let _ = fs::remove_file(folder.join(cf));
            }
            let _ = fs::remove_file(app_root.join("data").join("logos").join(format!("{}.png", aid)));
            let _ = fs::remove_file(app_root.join("data").join("banners").join(format!("{}.jpg", aid)));
            let series_opt = {
                let st = state_arc.lock().unwrap();
                st.library.iter().find(|a| a.id == aid).cloned()
            };
            if let Some(s) = series_opt {
                let _ = crate::media_db::fetch_unified_metadata_and_cover(&media_root, &s, true);
                let fresh_title = fs::read_to_string(&meta_path)
                    .ok()
                    .and_then(|raw| serde_json::from_str::<crate::kitsunekko::CachedSeriesMeta>(&raw).ok())
                    .map(|m| m.title)
                    .filter(|t| !t.is_empty())
                    .unwrap_or(s.title);
                let _ = pipeline_runner::prefetch_series_logo_and_banner(
                    &app_root,
                    &media_root,
                    &aid,
                    &fresh_title,
                );
            }
        }

        let (library, updated_series) = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            let u = st.library.iter().find(|a| a.id == aid).cloned();
            (st.library.clone(), u)
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "series": updated_series, "library": library }),
        );
        return;
    }

    // POST /api/anime/{id}/whisper — DISABLED (human JP subtitles only; no Whisper AI generation)
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/whisper")
    {
        return respond_err(
            req,
            400,
            "Whisper AI subtitle generation is disabled — Sango uses human-transcribed Japanese subtitles only.",
        );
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
                st.user_mut(&caller_acct_id).data.progress.remove(&pkey);
                for pl in &mut st.user_mut(&caller_acct_id).data.playlists {
                    pl.items
                        .retain(|it| !(it.anime_id == anime_id && it.episode_id == ep_id));
                }
                st.save_account(&caller_acct_id);
                st.rescan();
                (st.library.clone(), st.user_ref(&caller_acct_id).data.progress.clone())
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
            st.user_mut(&caller_acct_id).data.custom_anime.retain(|a| a.id != anime_id);
            let prefix = format!("{}::", anime_id);
            st.user_mut(&caller_acct_id).data.progress.retain(|k, _| !k.starts_with(&prefix));
            for pl in &mut st.user_mut(&caller_acct_id).data.playlists {
                pl.items.retain(|it| it.anime_id != anime_id);
            }
            st.save_account(&caller_acct_id);
            st.rescan();
            (
                st.library.clone(),
                st.user_ref(&caller_acct_id).data.playlists.clone(),
                st.user_ref(&caller_acct_id).data.progress.clone(),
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

        let (app_root_up, resolved_anime_id, saved_name, anime_title, library_opt, is_media_file) = {
            let mut st = state_arc.lock().unwrap();
            let parsed_up = crate::media_parser::parse_media_path(Some(&rel_path), &filename);
            let anime_id = if !target_hdr.is_empty() && target_hdr != "auto" {
                safe_segment(&target_hdr).unwrap_or_else(|| "imported-media".into())
            } else if let Some(detected) =
                detect_anime_for_file(&filename, &rel_path, &st.library)
            {
                detected
            } else if let Some(first_dir) = rel_path
                .split(['/', '\\'])
                .find(|s| !s.trim().is_empty() && *s != filename)
            {
                let slug = crate::seeder::resolve_series_id(&st.media_root, first_dir);
                if !st.library.iter().any(|a| a.id == slug)
                    && !st.user_ref(&caller_acct_id).data.custom_anime.iter().any(|a| a.id == slug)
                {
                    let clean_title = crate::media_parser::parse_media_name(first_dir).title;
                    st.user_mut(&caller_acct_id).data.custom_anime.push(CustomAnimeMeta {
                        id: slug.clone(),
                        title: if clean_title.is_empty() { first_dir.trim().to_string() } else { clean_title },
                        jp_title: String::new(),
                        subtitle: "Imported Folder".into(),
                        accent: "#B49DE0".into(),
                        media_type: String::new(),
                    });
                    st.save_account(&caller_acct_id);
                }
                slug
            } else {
                // Derive canonical series slug from parsed media title — NEVER silently dump into my-hero-academia!
                let slug = if !parsed_up.canonical_slug.is_empty() {
                    crate::seeder::resolve_series_id(&st.media_root, &parsed_up.title)
                } else {
                    "imported-media".to_string()
                };
                if !st.library.iter().any(|a| a.id == slug)
                    && !st.user_ref(&caller_acct_id).data.custom_anime.iter().any(|a| a.id == slug)
                {
                    st.user_mut(&caller_acct_id).data.custom_anime.push(CustomAnimeMeta {
                        id: slug.clone(),
                        title: if parsed_up.title.is_empty() { slug.replace('-', " ") } else { parsed_up.title.clone() },
                        jp_title: String::new(),
                        subtitle: "Imported Media".into(),
                        accent: "#B49DE0".into(),
                        media_type: String::new(),
                    });
                    st.save_account(&caller_acct_id);
                }
                slug
            };

            let dir = st.media_root.join(&anime_id);
            let _ = fs::create_dir_all(&dir);
            // Prevent S1/01.mkv & S2/01.mkv collisions by prefixing season tag when parent dir supplies season > 1
            let final_fname = if let Some(s) = parsed_up.season {
                if s >= 2 && !filename.to_ascii_lowercase().contains(&format!("s{:02}", s))
                    && !filename.to_ascii_lowercase().contains(&format!("s{}", s))
                {
                    format!("S{:02} - {}", s, filename)
                } else {
                    filename.clone()
                }
            } else {
                filename.clone()
            };
            let target = dir.join(&final_fname);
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
            let is_med = crate::media_parser::is_media_path(&target)
                || crate::media_parser::is_subtitle_path(&target)
                || crate::media_parser::is_archive_path(&target);
            (st.app_root.clone(), anime_id, final_fname, title, lib, is_med)
        };

        // Record uploaded file in a tracked Liquid Glass PipelineJob immediately!
        let up_job_id = format!("upload-{}", resolved_anime_id);
        let fsz_up = bytes.len() as u64;
        let has_job = crate::pipeline::load_jobs(&app_root_up)
            .iter()
            .any(|j| j.id.eq_ignore_ascii_case(&up_job_id));
        if !has_job {
            let mut pjob = crate::pipeline::PipelineJob::new(
                up_job_id.clone(),
                "upload",
                &anime_title,
                &resolved_anime_id,
            );
            pjob.set_stage("acquire", "done", "Uploaded via browser", None);
            crate::pipeline::upsert_job(&app_root_up, pjob);
        }
        let sname_c = saved_name.clone();
        crate::pipeline::update_job(&app_root_up, &up_job_id, |j| {
            let it = find_or_insert_job_item(j, &sname_c, None);
            it.file_size = fsz_up;
            it.acquire = crate::pipeline::ItemStageCell::done(format!("Uploaded ({:.1} MB)", fsz_up as f64 / 1_048_576.0));
            j.total_bytes = j.total_bytes.saturating_add(fsz_up);
            j.completed_bytes = j.completed_bytes.saturating_add(fsz_up);
            j.set_stage("acquire", "done", format!("{} file(s) uploaded", j.items.len()), None);
        });

        if !skip_rescan && is_media_file {
            let opts = PipelineRunOpts {
                job_id: Some(up_job_id),
                is_final_window: true,
                ..Default::default()
            };
            spawn_pipeline_for_series(&state_arc, resolved_anime_id.clone(), opts);
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "saved": saved_name,
                "anime_id": resolved_anime_id,
                "anime_title": anime_title,
                "bytes": bytes.len(),
                "library": library_opt,
            }),
        );
        return;
    }

    // POST /api/upload/bulk-finalize — Triggers the full 9-stage pipeline for EVERY series touched in a multi-file upload!
    if method == Method::Post && path_only == "/api/upload/bulk-finalize" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let mut series_ids: Vec<String> = parsed
            .get("series_ids")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().and_then(safe_segment))
                    .collect()
            })
            .unwrap_or_default();
        series_ids.sort();
        series_ids.dedup();
        let lib = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            st.library.clone()
        };
        for sid in &series_ids {
            let opts = PipelineRunOpts {
                job_id: Some(format!("upload-{}", sid)),
                is_final_window: true,
                ..Default::default()
            };
            spawn_pipeline_for_series(&state_arc, sid.clone(), opts);
        }
        respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "triggered": series_ids, "library": lib }),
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
            st.user_mut(&caller_acct_id).data.playlists.push(pl.clone());
            st.save_account(&caller_acct_id);
            st.user_ref(&caller_acct_id).data.playlists.clone()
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
            let Some(pl) = st.user_mut(&caller_acct_id).data.playlists.iter_mut().find(|p| p.id == id) else {
                return respond_err(req, 404, "Playlist not found");
            };
            if !parsed.name.trim().is_empty() {
                pl.name = parsed.name.trim().to_string();
            }
            pl.description = parsed.description.trim().to_string();
            pl.items = parsed.items;
            st.save_account(&caller_acct_id);
            st.user_ref(&caller_acct_id).data.playlists.clone()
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
            st.user_mut(&caller_acct_id).data.playlists.retain(|p| p.id != id);
            st.save_account(&caller_acct_id);
            st.user_ref(&caller_acct_id).data.playlists.clone()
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
                    .user_ref(&caller_acct_id)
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
                    st.user_ref(&caller_acct_id).data.config.clone(),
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
                    st.user_ref(&caller_acct_id).data
                        .playlists
                        .iter()
                        .find(|p| &p.id == pid)
                        .map(|p| p.name.clone())
                });
                (anime_title, episode_title, playlist_name, st.user_ref(&caller_acct_id).data.config.clone())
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
            st.user_mut(&caller_acct_id).active_session = Some(session.clone());
            (st.user_ref(&caller_acct_id).data.history.clone(), st.compute_stats_for(&caller_acct_id))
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
            (st.user_ref(&caller_acct_id).data.history.clone(), st.compute_stats_for(&caller_acct_id), st.user_ref(&caller_acct_id).active_session.clone())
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
            let e = st.user_ref(&caller_acct_id).data.history.iter().find(|h| h.id == id).cloned();
            (e, st.user_ref(&caller_acct_id).data.config.clone())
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
                    if let Some(h) = st.user_mut(&caller_acct_id).data.history.iter_mut().find(|h| h.id == id) {
                        h.toggl_entry_id = Some(eid);
                        h.toggl_synced = true;
                        h.toggl_error = None;
                    }
                    st.save_account(&caller_acct_id);
                    st.user_ref(&caller_acct_id).data.history.clone()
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
                    if let Some(h) = st.user_mut(&caller_acct_id).data.history.iter_mut().find(|h| h.id == id) {
                        h.toggl_error = Some(e.clone());
                    }
                    st.save_account(&caller_acct_id);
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
            let u = st.user_mut(&caller_acct_id);
            u.data.history.retain(|h| h.id != id);
            u.data.deleted_history_ids.insert(id.to_string());
            st.save_account(&caller_acct_id);
            (st.user_ref(&caller_acct_id).data.history.clone(), st.compute_stats_for(&caller_acct_id))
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
                let c = &mut st.user_mut(&caller_acct_id).data.config;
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
            let c = &mut st.user_mut(&caller_acct_id).data.config;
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
            if upd.clear_jimaku_key {
                st.jimaku_api_key.clear();
            } else if let Some(jkey) = upd.jimaku_api_key {
                if !jkey.trim().is_empty() {
                    st.jimaku_api_key = jkey.trim().to_string();
                }
            }
            if let Some(tabs) = upd.yt_tabs {
                st.user_mut(&caller_acct_id).data.config.yt_tabs = tabs;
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
                st.user_mut(&caller_acct_id).data.config.anki = anki_cfg;
            }
            st.save_account(&caller_acct_id);
            st.public_config_for(&caller_acct_id)
        };
        respond_json(req, 200, &serde_json::json!({ "config": pub_cfg }));
        return;
    }


    if routes_yt::matches(path_only) {
        routes_yt::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }

    if routes_seeder_oauth::matches(path_only) {
        routes_seeder_oauth::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }
    respond_err(req, 404, "Not found");
}

pub fn run_server(port: u16, state: Arc<Mutex<SharedState>>) -> Result<(u16, Server), String> {
    let sandbox_mode = state.lock().unwrap().sandbox_mode;
    // One-shot startup canonicalization across ALL accounts once JMdict finishes loading
    // (ZERO nested locks: snapshot vocab -> canonicalize under jmdict lock -> re-apply under state lock!)
    if !sandbox_mode {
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
                                let mut did = false;
                                if st.ensure_loaded_account(&aid) {
                                    // Only apply if no live edits happened during canonicalization!
                                    if st.user_mut(&aid).vocab.updated_at == snap_vocab.updated_at {
                                        st.user_mut(&aid).vocab = snap_vocab;
                                        let _ = st.save_vocab_and_profile_for(&aid);
                                        did = true;
                                    }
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
    if port == 0 {
        let server = Server::http("127.0.0.1:0")
            .map_err(|e| format!("Could not bind ephemeral localhost port: {}", e))?;
        let bound_port = server
            .server_addr()
            .to_ip()
            .map(|a| a.port())
            .ok_or_else(|| "Could not determine ephemeral bound port".to_string())?;
        return Ok((bound_port, server));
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
    let sandbox_mode = state.lock().unwrap().sandbox_mode;
    if !sandbox_mode {
        // Autonomous background torrent auto-catalogue + ingest + resumable Cloudflare R2 offload + SSD cleanup!
        spawn_background_r2_offloader(&state);
        spawn_background_library_skip_scanner(&state);
        spawn_background_yt_curation_cycler(&state);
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
    }
    // NOTE: Torrent auto-resume, streaming windows, and auto-cataloguing are handled exclusively
    // by the single unified coordinator `spawn_background_r2_offloader(&state)` above (zero racing pollers!).
    // Fixed 32-worker pure-Rust threadpool for API & static requests (zero OS thread spawn/teardown overhead!);
    // long-lived media streams / clips / transcodes still run on dedicated threads so they never starve API workers.
    let worker_queue: Arc<(Mutex<std::collections::VecDeque<Request>>, std::sync::Condvar)> =
        Arc::new((Mutex::new(std::collections::VecDeque::with_capacity(128)), std::sync::Condvar::new()));
    let num_workers = std::thread::available_parallelism().map(|n| n.get().clamp(16, 48)).unwrap_or(32);
    for _ in 0..num_workers {
        let q_arc = Arc::clone(&worker_queue);
        let st_w = Arc::clone(&state);
        thread::spawn(move || loop {
            let req = {
                let (lock, cvar) = &*q_arc;
                let mut q = lock.lock().unwrap();
                while q.is_empty() {
                    q = cvar.wait(q).unwrap();
                }
                q.pop_front()
            };
            if let Some(r) = req {
                handle_request(r, Arc::clone(&st_w));
            }
        });
    }
    for req in server.incoming_requests() {
        let u = req.url();
        let is_long_stream = u.starts_with("/stream/")
            || u.starts_with("/media/")
            || u.starts_with("/hls/")
            || u.starts_with("/api/clip")
            || u.starts_with("/api/transcode")
            || u.starts_with("/api/yt/stream")
            || u.starts_with("/api/anki/tunnel/poll")
            || u.starts_with("/api/dictionaries/import");
        if is_long_stream {
            let st = Arc::clone(&state);
            thread::spawn(move || {
                handle_request(req, st);
            });
        } else {
            let (lock, cvar) = &*worker_queue;
            let mut q = lock.lock().unwrap();
            q.push_back(req);
            cvar.notify_one();
        }
    }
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
        st.user_mut("default").vocab.set_status("食べる", "known");
        let rev_a1 = st.save_vocab_and_profile_for("default");
        assert!(rev_a1 >= 2);
        assert!(!st.user_ref("default").vocab.updated_at.is_empty());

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

        // Load peer, add peer-only words, verify non-default updates updated_at/daily_known/rev
        // AND NEVER pollutes default's vocab or data/vocab.json!
        assert!(st.ensure_loaded_account(&peer_id));
        st.user_mut(&peer_id).vocab.set_status("飲む", "known");
        st.user_mut(&peer_id).vocab.set_status("寝る", "known");
        let rev_b1 = st.save_vocab_and_profile_for(&peer_id);
        assert!(rev_b1 >= 2);
        assert!(!st.user_ref(&peer_id).vocab.updated_at.is_empty());
        assert_eq!(st.user_ref(&peer_id).vocab.daily_known.values().copied().max(), Some(2));

        // Live single-source-of-truth reads must reflect BOTH accounts accurately simultaneously!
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

    #[test]
    fn test_concurrent_multi_user_isolation() {
        let dir = std::env::temp_dir().join(format!("sango_conc_test_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        let state_arc = Arc::new(Mutex::new(SharedState::load(&dir)));
        {
            let mut st = state_arc.lock().unwrap();
            for uid in ["u-alice", "u-bob"] {
                st.accounts.accounts.push(AccountRecord {
                    id: uid.to_string(),
                    username: uid.to_string(),
                    display_name: uid.to_string(),
                    avatar_color: "#FB7185".into(),
                    avatar_url: String::new(),
                    background_url: String::new(),
                    pin_hash: String::new(),
                    created_at: timeutil::now_utc_rfc3339(),
                    onboarded: true,
                });
            }
            st.save_accounts();
        }

        let s1 = Arc::clone(&state_arc);
        let t1 = thread::spawn(move || {
            for i in 0..20 {
                let w = format!("犬{}", i);
                {
                    let mut st = s1.lock().unwrap();
                    let _ = st.ensure_loaded_account("u-alice");
                }
                thread::yield_now();
                {
                    let mut st = s1.lock().unwrap();
                    st.user_mut("u-alice").vocab.set_status(&w, "known");
                    st.save_vocab_and_profile_for("u-alice");
                }
            }
        });

        let s2 = Arc::clone(&state_arc);
        let t2 = thread::spawn(move || {
            for i in 0..20 {
                let w = format!("猫{}", i);
                {
                    let mut st = s2.lock().unwrap();
                    let _ = st.ensure_loaded_account("u-bob");
                }
                thread::yield_now();
                {
                    let mut st = s2.lock().unwrap();
                    st.user_mut("u-bob").vocab.set_status(&w, "known");
                    st.save_vocab_and_profile_for("u-bob");
                }
            }
        });

        t1.join().unwrap();
        t2.join().unwrap();

        let st = state_arc.lock().unwrap();
        let alice = st.get_profile_live("u-alice");
        let bob = st.get_profile_live("u-bob");
        assert_eq!(alice.vocab.known.len(), 20);
        assert_eq!(bob.vocab.known.len(), 20);
        assert!(alice.vocab.known.iter().all(|w| w.starts_with('犬')));
        assert!(bob.vocab.known.iter().all(|w| w.starts_with('猫')));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_immersion_tracking_deoverlap_and_wall_cap() {
        let mk_hist = |s: i64, e: i64, dur: u64| HistoryEntry {
            id: format!("h-{}-{}", s, e),
            anime_id: "sg".into(),
            anime_title: "Steins;Gate".into(),
            episode_id: "ep1".into(),
            episode_title: "Ep 1".into(),
            playlist_id: None,
            playlist_name: None,
            started_at: timeutil::format_utc_rfc3339(s),
            ended_at: timeutil::format_utc_rfc3339(e),
            duration_secs: dur,
            toggl_entry_id: None,
            toggl_synced: false,
            toggl_error: None,
            words_looked_up: 0,
            words_marked_known: 0,
            looked_up_words: Vec::new(),
            learning_words: Vec::new(),
            known_words: Vec::new(),
        };

        // 1. Concurrent Tab B overlapping the exact same 45s window as Tab A -> 0s added!
        let hist = vec![mk_hist(1_700_000_000, 1_700_000_045, 45)];
        assert_eq!(compute_non_overlapping_secs(1_700_000_000, 1_700_000_045, &hist), 0);
        // 2. Partial overlap (Tab B lags by 3s) -> only the 3 non-overlapping seconds count!
        assert_eq!(compute_non_overlapping_secs(1_700_000_003, 1_700_000_048, &hist), 3);
        // 3. Consecutive non-overlapping 45s checkpoint -> full 45s counted!
        assert_eq!(compute_non_overlapping_secs(1_700_000_045, 1_700_000_090, &hist), 45);
        // 4. Coalesced episode with a 10m pause inside (started 0, ended 700, duration 100s) does NOT block real watching at 100..200!
        let paused_hist = vec![mk_hist(1_700_000_000, 1_700_000_700, 100)];
        assert_eq!(compute_non_overlapping_secs(1_700_000_100, 1_700_000_145, &paused_hist), 45);
        // 5. Same coalesced episode DOES block overlapping tail 650..700!
        assert_eq!(compute_non_overlapping_secs(1_700_000_650, 1_700_000_700, &paused_hist), 0);
    }

    #[test]
    fn test_spa_route_matching() {
        for p in [
            "/",
            "/index.html",
            "/anime",
            "/anime/steins-gate",
            "/watch/steins-gate/ep-06",
            "/youtube",
            "/youtube/abc123",
            "/dict",
            "/dict/%E8%AA%AC%E6%98%8E",
            "/cards/c-123",
            "/profile",
            "/friends",
            "/settings",
            "/wordmap/steins-gate/ep-06",
        ] {
            assert!(is_spa_page_route(p), "expected SPA route: {}", p);
        }
        for p in [
            "/api/state",
            "/api/dict",
            "/cover/steins-gate",
            "/stream/steins-gate/ep06.mkv",
            "/hls/steins-gate/ep06.mkv/index.m3u8",
            "/sw.js",
            "/manifest.json",
        ] {
            assert!(!is_spa_page_route(p), "must NOT hijack non-SPA path: {}", p);
        }
    }

    #[test]
    fn test_modular_route_dispatch_disjoint_and_complete() {
        // 1. Dict / Vocab / Corpus / Eval domain
        for p in [
            "/api/yt/channel-freq",
            "/api/corpus/steins-gate",
            "/api/tokenize",
            "/api/monolingual/readiness",
            "/api/dictionaries",
            "/api/dictionaries/toggle",
            "/api/dict",
            "/api/dict/search",
            "/api/dict/context",
            "/api/dict/flag",
            "/api/eval/golden",
            "/api/vocab",
            "/api/vocab/import",
            "/api/vocab/export",
        ] {
            assert!(routes_dict_vocab::matches(p), "dict_vocab must match {}", p);
            assert!(!routes_cards::matches(p) && !routes_social::matches(p) && !routes_anki::matches(p) && !routes_arena::matches(p));
            assert!(!routes_seeder_oauth::matches(p), "seeder_oauth must not match {}", p);
        }

        // 2a. Card Studio / Mining domain
        for p in ["/api/cards", "/api/cards/c-1"] {
            assert!(routes_cards::matches(p), "routes_cards must match {}", p);
            assert!(!routes_social::matches(p) && !routes_anki::matches(p) && !routes_arena::matches(p));
            assert!(!routes_dict_vocab::matches(p) && !routes_yt::matches(p) && !routes_seeder_oauth::matches(p));
        }
        // 2b. Social / Presence / Watch Party / DMs / Games / Notifications domain
        for p in ["/api/presence", "/api/party/join", "/api/dms", "/api/dms/send", "/api/notifications", "/api/notifications/read"] {
            assert!(routes_social::matches(p), "routes_social must match {}", p);
            assert!(!routes_cards::matches(p) && !routes_anki::matches(p) && !routes_arena::matches(p));
            assert!(!routes_dict_vocab::matches(p) && !routes_yt::matches(p) && !routes_seeder_oauth::matches(p));
        }
        // 2c. Anki Engine & sango2anki Tunnel domain
        for p in ["/api/anki/sync-vocab", "/api/anki/proxy", "/api/anki/tunnel/status", "/api/anki/tunnel/rpc", "/api/anki/media/test.mp3"] {
            assert!(routes_anki::matches(p), "routes_anki must match {}", p);
            assert!(!routes_cards::matches(p) && !routes_social::matches(p) && !routes_arena::matches(p));
            assert!(!routes_dict_vocab::matches(p) && !routes_yt::matches(p) && !routes_seeder_oauth::matches(p));
        }
        // 2d. Arena / Profile / Peer Compare domain
        for p in ["/api/compare", "/api/arena", "/api/profile/public"] {
            assert!(routes_arena::matches(p), "routes_arena must match {}", p);
            assert!(!routes_cards::matches(p) && !routes_social::matches(p) && !routes_anki::matches(p));
            assert!(!routes_dict_vocab::matches(p) && !routes_yt::matches(p) && !routes_seeder_oauth::matches(p));
        }

        // 3. YouTube ImmersionTube domain
        for p in [
            "/api/yt/home",
            "/api/yt/hls/p",
            "/api/yt/hls/abc12345678/master.m3u8",
            "/api/yt/feed",
            "/api/yt/search",
            "/api/yt/subscriptions/toggle",
            "/api/yt/channel/UC123",
            "/api/yt/add",
        ] {
            assert!(routes_yt::matches(p), "routes_yt must match {}", p);
            assert!(!routes_dict_vocab::matches(p));
            assert!(!routes_cards::matches(p) && !routes_social::matches(p) && !routes_anki::matches(p) && !routes_arena::matches(p));
            assert!(!routes_seeder_oauth::matches(p));
        }

        // 4. Seeder / Pipeline / OAuth / AI / Toggl domain
        for p in [
            "/api/knowledge/calibrate",
            "/api/ai/ask",
            "/api/cloud/sync",
            "/api/oauth/google/start",
            "/api/oauth/youtube/callback",
            "/api/toggl/projects",
            "/api/seeder/status",
            "/api/subs/match-kitsunekko",
            "/api/pipeline/jobs",
            "/api/pipeline/audit",
        ] {
            assert!(routes_seeder_oauth::matches(p), "seeder_oauth must match {}", p);
            assert!(!routes_dict_vocab::matches(p));
            assert!(!routes_cards::matches(p) && !routes_social::matches(p) && !routes_anki::matches(p) && !routes_arena::matches(p));
            assert!(!routes_yt::matches(p));
        }

        // 5. Core mod.rs routes must NOT be stolen by any domain router
        for p in [
            "/api/state",
            "/api/accounts",
            "/api/config",
            "/api/progress",
            "/api/anime",
            "/api/anime/comprehension",
            "/api/playlists",
            "/api/session/start",
            "/api/feedback",
            "/api/telemetry/error",
            "/api/debug/telemetry",
        ] {
            assert!(!routes_dict_vocab::matches(p), "dict_vocab must not steal {}", p);
            assert!(!routes_cards::matches(p) && !routes_social::matches(p) && !routes_anki::matches(p) && !routes_arena::matches(p), "split route module must not steal {}", p);
            assert!(!routes_yt::matches(p), "routes_yt must not steal {}", p);
            assert!(!routes_seeder_oauth::matches(p), "seeder_oauth must not steal {}", p);
        }
    }
}
