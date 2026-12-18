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
use crate::knowledge::{
    clean_autopilot_sentence, continuum_band, evaluate_continuum_transition, CalibrationCandidate,
    ContinuumCue, ContinuumEvidence, KnowledgeModel,
};
use crate::library::{
    default_playlists, detect_anime_for_file, scan_library, slugify, sync_japanese_stories_playlist,
};
use crate::models::{
    AccountRecord, AccountsStore, ActiveSession, AnimeSeries, AnimeStat, AnkiConfig, AppConfig,
    CardWordDef, CustomAnimeMeta, DmContentShare, DmGrammarShare, DmMessage, DmWordGame, DmWordGameItem, DmWordShare, EpisodeProgress, GoogleOAuthSecrets, HistoryEntry, ImmersionStats,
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

use crate::ui_loader;
const FAVICON_SVG: &[u8] = include_bytes!("../../assets/favicon.svg");
const APPLE_TOUCH_ICON_PNG: &[u8] = include_bytes!("../../assets/apple-touch-icon.png");
const ICON_192_PNG: &[u8] = include_bytes!("../../assets/icon-192.png");
const ICON_512_PNG: &[u8] = include_bytes!("../../assets/icon-512.png");
const ONI_MASK_BIN: &[u8] = include_bytes!("../../assets/oni_mask.bin");
const MOON_LRO_JPG: &[u8] = include_bytes!("../../assets/moon_lro.jpg");
const WEB_MANIFEST_JSON: &str = r##"{"name":"Sango","short_name":"Sango","description":"Japanese immersion player & vocabulary companion","start_url":"/","display":"standalone","background_color":"#0A0A10","theme_color":"#0A0A10","icons":[{"src":"/icon-192.png?v=coral2","sizes":"192x192","type":"image/png","purpose":"any maskable"},{"src":"/icon-512.png?v=coral2","sizes":"512x512","type":"image/png","purpose":"any maskable"}]}"##;


mod http;
mod media;
mod pipeline_runner;
mod routes_anki;
mod routes_tql;
mod routes_arena;
mod routes_cards;
mod routes_dict_vocab;
mod forge_graph;
mod routes_forge;

fn engine_pin_matches(pin: &str, configured: Option<&str>) -> bool {
    let expected = configured.unwrap_or_default().trim();
    !expected.is_empty() && hash_pin("__engine__", pin.trim()) == hash_pin("__engine__", expected)
}
mod routes_grammar;
mod routes_seeder_oauth;
mod routes_social;
mod routes_accounts;
mod routes_library_session;
mod routes_media_stream;
mod routes_watch_party;
mod routes_yt;
mod scoring;
mod telemetry;

use http::*;
use media::*;
use pipeline_runner::*;
use routes_watch_party::{PartySyncClock, WatchPartyMember, build_party_rooms_map};
use scoring::*;
use telemetry::RouteTimer;

#[derive(Debug, Clone, Serialize)]
pub struct PublicAccountWithRank {
    #[serde(flatten)]
    pub account: PublicAccount,
    pub rank: serde_json::Value,
}

pub struct UserSessionData {
    pub data: PersistedData,
    pub vocab: VocabStore,
    pub active_session: Option<ActiveSession>,
    pub yt_cat_cache: HashMap<String, (Vec<youtube::FeedVideo>, u64)>,
    /// Tracks highest committed `checkpoint_seq` per logical `session_id` (SG-022 idempotent retry dedupe).
    pub committed_checkpoint_seqs: HashMap<String, u64>,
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
    /// Tracks which (anime_id, ep_id) token caches have already been ingested so newly baked/rebaked
    /// `.tokens/*.json` files are incrementally picked up without a server restart!
    pub indexed_episodes: HashSet<(String, String)>,
}

impl LemmaInvertedIndex {
    pub fn ingest_episode(&mut self, anime_id: &str, ep_id: &str, counts: &[EpLemmaCount]) {
        self.indexed_episodes.insert((anime_id.to_string(), ep_id.to_string()));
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

    pub fn has_unindexed_disk_caches(&self, media_root: &Path, library: &[AnimeSeries]) -> bool {
        for anime in library {
            let tok_dir = media_root.join(&anime.id).join(".tokens");
            if !tok_dir.is_dir() {
                continue;
            }
            for ep in &anime.episodes {
                if ep.subtitle_file.is_none() {
                    continue;
                }
                if self.indexed_episodes.contains(&(anime.id.clone(), ep.id.clone())) {
                    continue;
                }
                if tok_dir.join(format!("{}.json", ep.id)).is_file() {
                    return true;
                }
            }
        }
        false
    }

    pub fn sync_missing_from_disk(&mut self, media_root: &Path, library: &[AnimeSeries]) -> usize {
        let mut added = 0usize;
        for anime in library {
            let sdir = media_root.join(&anime.id);
            let tok_dir = sdir.join(".tokens");
            if !tok_dir.is_dir() {
                continue;
            }
            for ep in &anime.episodes {
                let Some(ref sf) = ep.subtitle_file else { continue };
                if self.indexed_episodes.contains(&(anime.id.clone(), ep.id.clone())) {
                    continue;
                }
                if !tok_dir.join(format!("{}.json", ep.id)).is_file() {
                    continue;
                }
                let spath = sdir.join(sf);
                if !spath.is_file() {
                    continue;
                }
                if let Some(c) = crate::pipeline::load_episode_token_cache(media_root, &anime.id, &ep.id, &spath) {
                    let counts = cached_lemmas_to_ep_counts(&c.lemmas);
                    self.ingest_episode(&anime.id, &ep.id, &counts);
                    added += 1;
                }
            }
        }
        if added > 0 {
            self.ready = true;
        }
        added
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
    pub corrupt_accounts: HashSet<String>,
    pub accounts_corrupt: bool,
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


/// Fail-closed profile loader with `.bak` & legacy `data/vocab.json` recovery:
/// - Returns `Ok(None)` ONLY when neither `profile_file`, `.bak`, nor non-empty legacy vocab exists.
/// - Returns `Ok(Some(profile))` on clean load or `.bak` recovery.
/// - Returns `Err(msg)` and preserves a `.corrupt.<ts>` forensic copy when an existing profile file
///   (and any `.bak`) is corrupt/unreadable — callers MUST REFUSE to overwrite disk with `Default`!
fn load_profile_from_disk_safe(
    profile_file: &Path,
    legacy_vocab_file: Option<&Path>,
) -> Result<Option<UserProfile>, String> {
    let mut prof_opt = match crate::vocab::load_json_checked::<UserProfile>(profile_file) {
        Ok(opt) => opt,
        Err(e) => {
            if let Some(q) = crate::vocab::quarantine_corrupt_file(profile_file) {
                eprintln!(
                    "[sango] CRITICAL: Quarantined corrupt profile {} -> {}",
                    profile_file.display(),
                    q.display()
                );
            }
            return Err(format!(
                "Refusing to load/overwrite corrupt profile {}: {}",
                profile_file.display(),
                e
            ));
        }
    };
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
    Ok(prof_opt)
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

        // 0. Load or auto-migrate multi-user AccountsStore (`profile/accounts.json`) fail-closed (D2)
        let mut accounts_corrupt = false;
        let mut accounts_needs_save = false;
        let mut accounts: AccountsStore = match crate::vocab::load_json_checked::<AccountsStore>(&accounts_file) {
            Ok(Some(acc)) => acc,
            Ok(None) => {
                accounts_needs_save = true;
                AccountsStore::default()
            }
            Err(e) => {
                accounts_corrupt = true;
                if let Some(q) = crate::vocab::quarantine_corrupt_file(&accounts_file) {
                    eprintln!(
                        "[sango] CRITICAL: Quarantined corrupt accounts store {} -> {}",
                        accounts_file.display(),
                        q.display()
                    );
                }
                eprintln!(
                    "[sango] CRITICAL: Refusing to overwrite corrupt accounts.json ({}): {}",
                    accounts_file.display(),
                    e
                );
                AccountsStore::default()
            }
        };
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
            if !accounts_corrupt {
                accounts_needs_save = true;
            }
        }
        if accounts.active_account_id.is_empty()
            || !accounts.accounts.iter().any(|a| a.id == accounts.active_account_id)
        {
            accounts.active_account_id = accounts.accounts[0].id.clone();
            if !accounts_corrupt {
                accounts_needs_save = true;
            }
        }
        let profile_file = profile_path_for_account(app_root, &accounts.active_account_id);

        // 1. Load active account's portable profile fail-closed (D1), or auto-migrate from legacy `data/state.json` + `data/vocab.json`
        let leg_vf_opt = if accounts.active_account_id == "default" {
            Some(vocab_file.as_path())
        } else {
            None
        };
        let mut corrupt_accounts: HashSet<String> = HashSet::new();
        let mut initial_profile_needs_save = false;
        let (mut data, vocab) = match load_profile_from_disk_safe(&profile_file, leg_vf_opt) {
            Ok(Some(prof)) => {
                if !profile_file.is_file() {
                    initial_profile_needs_save = true;
                }
                let mut pd = PersistedData {
                    config: prof.config,
                    custom_anime: prof.custom_anime,
                    playlists: prof.playlists,
                    history: prof.history,
                    progress: prof.progress,
                    anki_card_counts: prof.anki_card_counts,
                    deleted_history_ids: prof.deleted_history_ids,
                    autopilot_dismissed: prof.autopilot_dismissed,
                    autopilot_accepted_today: prof.autopilot_accepted_today,
                    continuum_overrides: prof.continuum_overrides,
                    flex_cooldowns: prof.flex_cooldowns,
                    playlist_updated_at: prof.playlist_updated_at,
                    deleted_playlist_ids: prof.deleted_playlist_ids,
                    cloud_revision: prof.cloud_revision,
                    cloud_etag: prof.cloud_etag,
                };
                if cloud_sync::migrate_duplicate_history_ids(&mut pd.history, &pd.deleted_history_ids) {
                    initial_profile_needs_save = true;
                }
                (pd, prof.vocab)
            }
            Ok(None) => {
                initial_profile_needs_save = true;
                if accounts.active_account_id == "default" {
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
                }
            }
            Err(err_msg) => {
                eprintln!("[sango] CRITICAL (D1 fail-closed): {}", err_msg);
                corrupt_accounts.insert(accounts.active_account_id.clone());
                (PersistedData::default(), VocabStore::default())
            }
        };

        // 2. Load machine-local secrets (Toggl + Universal Gemini API key) from gitignored `data/secrets.json`
        let loaded_secrets = crate::vocab::load_json_checked::<LocalSecrets>(&secrets_file)
            .ok()
            .flatten()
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
        let host_cloud_sync_url = if initial_loaded_id == "default"
            && !data.config.cloud_sync_url.trim().is_empty()
        {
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
        let mut loaded_users: HashMap<String, UserSessionData> = HashMap::new();
        loaded_users.insert(
            initial_loaded_id.clone(),
            UserSessionData {
                data,
                vocab,
                active_session: None,
                yt_cat_cache: HashMap::new(),
                committed_checkpoint_seqs: HashMap::new(),
            },
        );
        let mut state = Self {
            app_root: app_root.to_path_buf(),
            sandbox_mode,
            accounts_file,
            accounts,
            session_signer,
            loaded_users,
            corrupt_accounts,
            accounts_corrupt,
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
        if accounts_needs_save && !state.accounts_corrupt {
            state.save_accounts();
        }
        if initial_profile_needs_save && !state.corrupt_accounts.contains(&initial_loaded_id) {
            state.save_account(&initial_loaded_id);
        }
        crate::pipeline::bootstrap_legacy_jobs_if_empty(&state.app_root);
        crate::pipeline::recover_interrupted_jobs_on_boot(&state.app_root);
        state
    }

    pub fn save_accounts(&self) {
        if self.accounts_corrupt {
            eprintln!(
                "[sango] CRITICAL (D2 fail-closed): Refusing to overwrite corrupt accounts file {}",
                self.accounts_file.display()
            );
            return;
        }
        if let Err(e) = crate::vocab::save_json_with_backup(&self.accounts_file, &self.accounts) {
            eprintln!("[sango] Accounts save failed: {}", e);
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
                committed_checkpoint_seqs: HashMap::new(),
            })
    }

    /// Snapshot just the requested account's words with the same unloaded-account
    /// fallback as get_profile_live. Never substitute the default user's vocabulary.
    fn vocab_snapshot(&self, acct_id: &str) -> VocabStore {
        self.user(acct_id)
            .map(|u| u.vocab.clone())
            .unwrap_or_else(|| self.get_profile_live(acct_id).vocab)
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
                autopilot_dismissed: sess.data.autopilot_dismissed.clone(),
                autopilot_accepted_today: sess.data.autopilot_accepted_today.clone(),
                continuum_overrides: sess.data.continuum_overrides.clone(),
                flex_cooldowns: sess.data.flex_cooldowns.clone(),
                playlist_updated_at: sess.data.playlist_updated_at.clone(),
                deleted_playlist_ids: sess.data.deleted_playlist_ids.clone(),
                cloud_revision: sess.data.cloud_revision,
                cloud_etag: sess.data.cloud_etag.clone(),
            };
        }
        let pf = profile_path_for_account(&self.app_root, acct_id);
        let leg = if acct_id == "default" {
            Some(self.vocab_file.as_path())
        } else {
            None
        };
        load_profile_from_disk_safe(&pf, leg)
            .ok()
            .flatten()
            .unwrap_or_default()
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
        (p.vocab.known.len(), p.vocab.daily_known.clone(), build_mins(&p.history))
    }

    pub fn rank_for_account(&self, acct_id: &str) -> serde_json::Value {
        let rev = self.vocab_rev(acct_id);
        if let Some(sess) = self.loaded_users.get(acct_id) {
            let fg = self.freq.lock().unwrap();
            crate::rank::compute_rank_cached(
                &self.app_root,
                acct_id,
                rev,
                &sess.vocab.known,
                fg.as_ref(),
            )
        } else {
            let p = self.get_profile_live(acct_id);
            let fg = self.freq.lock().unwrap();
            crate::rank::compute_rank_cached(
                &self.app_root,
                acct_id,
                rev,
                &p.vocab.known,
                fg.as_ref(),
            )
        }
    }

    pub fn public_account_for(&self, acct_id: &str) -> Option<PublicAccountWithRank> {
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
                let rank = self.rank_for_account(&a.id);
                PublicAccountWithRank { account: pa, rank }
            })
    }

    pub fn public_accounts(&self) -> Vec<PublicAccountWithRank> {
        self.accounts
            .accounts
            .iter()
            .map(|a| {
                let mut pa = PublicAccount::from(a);
                let (kc, dk, rm) = self.known_stats_for_account(&a.id);
                pa.known_count = kc;
                pa.daily_known = dk;
                pa.recent_daily_mins = rm;
                let rank = self.rank_for_account(&a.id);
                PublicAccountWithRank { account: pa, rank }
            })
            .collect()
    }

    /// Minimal public profile cards for the unauthenticated login picker (ZERO vocab/history/study stats!).
    pub fn public_accounts_minimal(&self) -> Vec<PublicAccount> {
        self.accounts
            .accounts
            .iter()
            .map(|a| {
                let mut pa = PublicAccount::from(a);
                if pa.display_name.chars().count() > 64 {
                    pa.display_name = pa.display_name.chars().take(64).collect();
                }
                if pa.avatar_url.len() > MAX_PROFILE_IMAGE_URL_BYTES {
                    pa.avatar_url.clear();
                }
                pa.background_url.clear();
                pa
            })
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
        let (mut pd, vb) = match load_profile_from_disk_safe(&profile_file, leg_vf) {
            Ok(Some(prof)) => {
                let mut loaded_pd = PersistedData {
                    config: prof.config,
                    custom_anime: prof.custom_anime,
                    playlists: prof.playlists,
                    history: prof.history,
                    progress: prof.progress,
                    anki_card_counts: prof.anki_card_counts,
                    deleted_history_ids: prof.deleted_history_ids,
                    autopilot_dismissed: prof.autopilot_dismissed,
                    autopilot_accepted_today: prof.autopilot_accepted_today,
                    continuum_overrides: prof.continuum_overrides,
                    flex_cooldowns: prof.flex_cooldowns,
                    playlist_updated_at: prof.playlist_updated_at,
                    deleted_playlist_ids: prof.deleted_playlist_ids,
                    cloud_revision: prof.cloud_revision,
                    cloud_etag: prof.cloud_etag,
                };
                cloud_sync::migrate_duplicate_history_ids(
                    &mut loaded_pd.history,
                    &loaded_pd.deleted_history_ids,
                );
                (loaded_pd, prof.vocab)
            }
            Ok(None) => (PersistedData::default(), VocabStore::default()),
            Err(err_msg) => {
                eprintln!("[sango] CRITICAL (D1 fail-closed on account {}): {}", acc.id, err_msg);
                self.corrupt_accounts.insert(acc.id.clone());
                (PersistedData::default(), VocabStore::default())
            }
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
                committed_checkpoint_seqs: HashMap::new(),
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
            for (day, cnt) in prof.anki_card_counts {
                let entry = u.data.anki_card_counts.entry(day).or_insert(0);
                if cnt > *entry {
                    *entry = cnt;
                }
            }
            u.data.deleted_history_ids = prof.deleted_history_ids;
            u.data.playlist_updated_at = prof.playlist_updated_at;
            u.data.deleted_playlist_ids = prof.deleted_playlist_ids;
            if prof.cloud_revision > u.data.cloud_revision {
                u.data.cloud_revision = prof.cloud_revision;
                u.data.cloud_etag = prof.cloud_etag;
            }
            u.data.autopilot_dismissed.extend(prof.autopilot_dismissed);
            for (k, v) in prof.continuum_overrides {
                if v.is_finite() {
                    u.data.continuum_overrides.insert(k, v.clamp(0.0, 1.0));
                }
            }
            let now_unix = timeutil::now_unix_secs();
            for (k, exp) in prof.flex_cooldowns {
                if exp > now_unix {
                    let e = u.data.flex_cooldowns.entry(k).or_insert(0);
                    if exp > *e {
                        *e = exp;
                    }
                }
            }
            u.data.flex_cooldowns.retain(|_, exp| *exp > now_unix);
            if prof.autopilot_accepted_today.0 > u.data.autopilot_accepted_today.0 {
                u.data.autopilot_accepted_today = prof.autopilot_accepted_today;
            } else if prof.autopilot_accepted_today.0 == u.data.autopilot_accepted_today.0 {
                u.data.autopilot_accepted_today.1 = u
                    .data
                    .autopilot_accepted_today
                    .1
                    .max(prof.autopilot_accepted_today.1);
            }
            if !u.data.deleted_playlist_ids.contains_key("japanese-stories") {
                sync_japanese_stories_playlist(&mut u.data.playlists, lib_ref);
            }
        }
    }

    // Only publish a revision once the authoritative profile has been replaced.
    // The legacy default-account mirror is secondary and must never get ahead.
    pub fn try_save_vocab(&mut self, acct_id: &str) -> std::io::Result<u64> {
        if !self.ensure_loaded_account(acct_id) {
            return Err(std::io::ErrorKind::NotFound.into());
        }
        self.user_mut(acct_id).vocab.touch_metadata();
        self.write_profile(acct_id)?;
        if acct_id == "default" {
            let mirror = self.vocab_file.clone();
            if let Err(e) = self.user_mut(acct_id).vocab.save(&mirror) {
                eprintln!("[sango] Legacy vocabulary mirror failed: {e}");
            }
        }
        self.save_secrets_only();
        let rev = self.vocab_revs.entry(acct_id.to_string()).or_insert(1);
        *rev = rev.saturating_add(1);
        Ok(*rev)
    }

    pub fn save_vocab_and_profile_for(&mut self, acct_id: &str) -> u64 {
        self.try_save_vocab(acct_id).unwrap_or_else(|e| {
            eprintln!("[sango] Vocabulary save failed: {e}");
            self.vocab_rev(acct_id)
        })
    }

    /// The caller holds the state lock, so no reader can see an uncommitted edit.
    fn edit_vocab(
        &mut self,
        acct_id: &str,
        edit: impl FnOnce(&mut UserSessionData),
    ) -> std::io::Result<u64> {
        let user = self.loaded_users.get_mut(acct_id).ok_or(std::io::ErrorKind::NotFound)?;
        let previous = (
            user.vocab.clone(),
            user.active_session.clone(),
            user.data.continuum_overrides.clone(),
            user.data.flex_cooldowns.clone(),
        );
        edit(user);
        // 2-way sync: manual Known / Learning / Unknown edits update continuum_overrides immediately
        // (`known` -> 0.95, `learning` -> 0.50, `unknown` -> 0.05, `ignored` -> cleared).
        for w in user.vocab.known.difference(&previous.0.known) {
            user.data.continuum_overrides.insert(w.clone(), 0.95);
            user.data.flex_cooldowns.remove(w);
        }
        for w in user.vocab.learning.difference(&previous.0.learning) {
            user.data.continuum_overrides.insert(w.clone(), 0.50);
        }
        for w in user.vocab.ignored.difference(&previous.0.ignored) {
            user.data.continuum_overrides.remove(w);
            user.data.flex_cooldowns.remove(w);
        }
        for w in previous.0.known.difference(&user.vocab.known) {
            if !user.vocab.learning.contains(w) && !user.vocab.ignored.contains(w) {
                user.data.continuum_overrides.insert(w.clone(), 0.05);
            }
        }
        for w in previous.0.learning.difference(&user.vocab.learning) {
            if !user.vocab.known.contains(w) && !user.vocab.ignored.contains(w) {
                user.data.continuum_overrides.insert(w.clone(), 0.05);
            }
        }
        self.try_save_vocab(acct_id).inspect_err(|_| {
            let user = self.user_mut(acct_id);
            (
                user.vocab,
                user.active_session,
                user.data.continuum_overrides,
                user.data.flex_cooldowns,
            ) = previous;
        })
    }

    pub fn save_secrets_only(&self) {
        // Fail-closed (D7): never overwrite a corrupt secrets.json with empty defaults!
        let existing_sec: LocalSecrets = match crate::vocab::load_json_checked::<LocalSecrets>(&self.secrets_file) {
            Ok(opt) => opt.unwrap_or_default(),
            Err(e) => {
                eprintln!(
                    "[sango] CRITICAL (D7 fail-closed): Refusing to overwrite corrupt secrets file {}: {}",
                    self.secrets_file.display(),
                    e
                );
                return;
            }
        };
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
            static LAST_SEC_DIGEST: OnceLock<Mutex<HashMap<PathBuf, [u8; 32]>>> = OnceLock::new();
            let dig = auth::sha256(&json);
            let slot = LAST_SEC_DIGEST.get_or_init(|| Mutex::new(HashMap::new()));
            if let Ok(g) = slot.lock() {
                if g.get(&self.secrets_file) == Some(&dig) && self.secrets_file.is_file() {
                    return;
                }
            }
            match crate::vocab::save_json_with_backup(&self.secrets_file, &sec) {
                Ok(()) => {
                    if let Ok(mut g) = slot.lock() {
                        g.insert(self.secrets_file.clone(), dig);
                    }
                }
                Err(e) => {
                    eprintln!("[sango] Secrets save failed: {}", e);
                }
            }
        }
    }

    fn write_profile(&self, acct_id: &str) -> std::io::Result<()> {
        if self.corrupt_accounts.contains(acct_id) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!(
                    "Refusing to overwrite corrupt profile for account '{}'; recover from quarantined .corrupt file first",
                    acct_id
                ),
            ));
        }
        let path = profile_path_for_account(&self.app_root, acct_id);
        let prof = self.to_clean_profile_for(acct_id);
        crate::vocab::write_rotating_profile_backups(&path, acct_id, &prof);
        crate::vocab::save_json_with_backup(&path, &prof)
    }

    pub fn try_save_account(&self, acct_id: &str) -> std::io::Result<()> {
        if !self.loaded_users.contains_key(acct_id) {
            return Err(std::io::ErrorKind::NotFound.into());
        }
        self.write_profile(acct_id)?;
        self.save_secrets_only();
        Ok(())
    }

    /// Transactionally mutates `PersistedData` for `acct_id`: commits to disk BEFORE publishing,
    /// and rolls back in-memory `data` identically if `write_profile` fails (SG-012).
    pub fn mutate_account_data<R>(
        &mut self,
        acct_id: &str,
        edit: impl FnOnce(&mut PersistedData) -> R,
    ) -> std::io::Result<R> {
        if !self.ensure_loaded_account(acct_id) {
            return Err(std::io::ErrorKind::NotFound.into());
        }
        let prev_data = self.user_ref(acct_id).data.clone();
        let out = edit(&mut self.user_mut(acct_id).data);
        if let Err(e) = self.try_save_account(acct_id) {
            self.user_mut(acct_id).data = prev_data;
            return Err(e);
        }
        Ok(out)
    }

    pub fn save_account(&self, acct_id: &str) {
        if self.loaded_users.contains_key(acct_id) {
            if let Err(e) = self.write_profile(acct_id) {
                eprintln!("[sango] Profile save failed: {e}");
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
        pc.cloud_sync_url = if acct_id == "default" {
            self.cloud_sync_url()
        } else {
            String::new()
        };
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


/// Allocates a globally unique history row ID for a non-merged chunk while preserving the
/// stable logical `session_id` (SG-021).
fn allocate_unique_history_id(
    session_id: &str,
    chunk_seq: &mut u32,
    history: &[HistoryEntry],
    deleted_ids: &BTreeSet<String>,
) -> String {
    let id_taken = |cand: &str| -> bool {
        deleted_ids.contains(cand) || history.iter().any(|h| h.id == cand)
    };
    if *chunk_seq == 0 && !id_taken(session_id) {
        *chunk_seq = 1;
        return session_id.to_string();
    }
    let mut seq = (*chunk_seq).max(1);
    loop {
        seq = seq.saturating_add(1);
        let cand = format!("{}-c{}", session_id, seq);
        if !id_taken(&cand) {
            *chunk_seq = seq;
            return cand;
        }
    }
}

fn record_committed_checkpoint_seq(
    seqs: &mut HashMap<String, u64>,
    session_id: &str,
    seq: u64,
) {
    if seqs.len() >= 128 && !seqs.contains_key(session_id) {
        if let Some(oldest_k) = seqs.keys().next().cloned() {
            seqs.remove(&oldest_k);
        }
    }
    let entry = seqs.entry(session_id.to_string()).or_insert(0);
    if seq > *entry {
        *entry = seq;
    }
}

const COUCH_PARTY_MAX_MEMBERS: usize = 12;

/// Validates and deduplicates Couch Party guest account IDs (excludes host, unknown IDs, caps at 12).
fn sanitize_couch_party_members(
    st: &SharedState,
    host_id: &str,
    raw: &[String],
) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for item in raw {
        let aid = item.trim();
        if aid.is_empty() || aid == host_id || out.iter().any(|x| x == aid) {
            continue;
        }
        if st.accounts.accounts.iter().any(|a| a.id == aid) {
            out.push(aid.to_string());
            if out.len() >= COUCH_PARTY_MAX_MEMBERS {
                break;
            }
        }
    }
    out
}

fn account_display_name(st: &SharedState, acct_id: &str) -> String {
    st.accounts
        .accounts
        .iter()
        .find(|a| a.id == acct_id)
        .map(|a| {
            let dn = a.display_name.trim();
            if !dn.is_empty() {
                dn.to_string()
            } else {
                a.username.clone()
            }
        })
        .unwrap_or_else(|| acct_id.to_string())
}

fn merge_party_names(dst: &mut Vec<String>, names: &[String]) {
    for n in names {
        let trimmed = n.trim();
        if !trimmed.is_empty() && !dst.iter().any(|x| x == trimmed) {
            dst.push(trimmed.to_string());
        }
    }
}

/// Credits a validated Couch Party immersion slice to a single guest account.
/// Enforces per-guest SG-022 checkpoint dedupe, wall-clock de-overlapping, zero host word-pollution,
/// and transactional rollback if persisting the guest profile fails.
#[allow(clippy::too_many_arguments)]
fn credit_couch_party_guest_history(
    st: &mut SharedState,
    guest_id: &str,
    host_id: &str,
    all_party_ids: &[String],
    logical_session_id: &str,
    req_checkpoint_seq: Option<u64>,
    anime_id: &str,
    anime_title: &str,
    episode_id: &str,
    episode_title: &str,
    delta_secs: u64,
    ended_at: &str,
    now_unix: i64,
) {
    if delta_secs == 0 || guest_id == host_id {
        return;
    }
    if !st.ensure_loaded_account(guest_id) {
        return;
    }
    let party_sid = format!("party:{}:{}", host_id, logical_session_id);
    if let Some(seq) = req_checkpoint_seq {
        let already = st
            .user_ref(guest_id)
            .committed_checkpoint_seqs
            .get(&party_sid)
            .copied()
            .map(|prev| seq <= prev)
            .unwrap_or(false);
        if already {
            return;
        }
    }

    let today_day = timeutil::local_day_index(now_unix);
    let cand_start = now_unix - delta_secs as i64;
    let non_overlap_secs = compute_non_overlapping_secs(
        cand_start,
        now_unix,
        &st.user_ref(guest_id).data.history,
    );
    if non_overlap_secs == 0 {
        if let Some(seq) = req_checkpoint_seq {
            record_committed_checkpoint_seq(
                &mut st.user_mut(guest_id).committed_checkpoint_seqs,
                &party_sid,
                seq,
            );
        }
        return;
    }

    // Build peer display names from this guest's perspective: [host, other guests...]
    let mut party_with_names: Vec<String> = Vec::with_capacity(all_party_ids.len());
    party_with_names.push(account_display_name(st, host_id));
    for other_id in all_party_ids {
        if other_id != guest_id {
            let name = account_display_name(st, other_id);
            if !party_with_names.contains(&name) {
                party_with_names.push(name);
            }
        }
    }

    let prev_data = st.user_ref(guest_id).data.clone();
    let prev_seqs = st.user_ref(guest_id).committed_checkpoint_seqs.clone();

    if let Some(seq) = req_checkpoint_seq {
        record_committed_checkpoint_seq(
            &mut st.user_mut(guest_id).committed_checkpoint_seqs,
            &party_sid,
            seq,
        );
    }

    let mut merged = false;
    if let Some(prev) = st.user_mut(guest_id).data.history.first_mut() {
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
            && prev.anime_id == anime_id
            && prev.episode_id == episode_id
        {
            let max_wall = prev_start_unix
                .map(|su| (now_unix - su).max(0) as u64 + 3)
                .unwrap_or(u64::MAX);
            prev.duration_secs = (prev.duration_secs + non_overlap_secs).min(max_wall);
            prev.ended_at = ended_at.to_string();
            if prev.session_id.is_none() {
                prev.session_id = Some(party_sid.clone());
            }
            merge_party_names(&mut prev.party_with, &party_with_names);
            merged = true;
        }
    }

    if !merged {
        let mut guest_chunk_seq: u32 = 0;
        let row_id = {
            let u = st.user_ref(guest_id);
            allocate_unique_history_id(
                &party_sid,
                &mut guest_chunk_seq,
                &u.data.history,
                &u.data.deleted_history_ids,
            )
        };
        let entry = HistoryEntry {
            id: row_id,
            anime_id: anime_id.to_string(),
            anime_title: anime_title.to_string(),
            episode_id: episode_id.to_string(),
            episode_title: episode_title.to_string(),
            playlist_id: None,
            playlist_name: None,
            started_at: timeutil::format_utc_rfc3339(cand_start),
            ended_at: ended_at.to_string(),
            duration_secs: non_overlap_secs,
            toggl_entry_id: None,
            toggl_synced: false,
            toggl_error: None,
            words_looked_up: 0,
            words_marked_known: 0,
            looked_up_words: Vec::new(),
            learning_words: Vec::new(),
            known_words: Vec::new(),
            session_id: Some(party_sid),
            party_with: party_with_names,
        };
        st.user_mut(guest_id).data.history.insert(0, entry);
    }

    if let Err(e) = st.try_save_account(guest_id) {
        eprintln!("[sango] Couch Party history save failed for {} (rolling back): {e}", guest_id);
        let u = st.user_mut(guest_id);
        u.data = prev_data;
        u.committed_checkpoint_seqs = prev_seqs;
    }
}

fn stop_active_session_internal(
    state_arc: &Arc<Mutex<SharedState>>,
    acct_id: Option<&str>,
    stop_req: Option<&SessionStopReq>,
) -> Option<HistoryEntry> {
    stop_active_session_at(state_arc, acct_id, stop_req, timeutil::now_unix_secs())
}

fn stop_active_session_at(
    state_arc: &Arc<Mutex<SharedState>>,
    acct_id: Option<&str>,
    stop_req: Option<&SessionStopReq>,
    now_unix: i64,
) -> Option<HistoryEntry> {
    let checkpoint = stop_req.map(|r| r.checkpoint).unwrap_or(false);
    let override_duration_secs = stop_req.and_then(|r| r.elapsed_secs);
    let req_session_id = stop_req
        .and_then(|r| r.session_id.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let req_checkpoint_seq = stop_req.and_then(|r| r.checkpoint_seq);
    let ended_at = timeutil::format_utc_rfc3339(now_unix);
    let target_aid = acct_id.unwrap_or("default").to_string();

    let mut st = state_arc.lock().unwrap();
    if !st.ensure_loaded_account(&target_aid) {
        return None;
    }

    // SG-022: Idempotency check BEFORE mutating active_session or history.
    // Retries of an already-committed (session_id, checkpoint_seq) return cleanly without double-counting!
    let effective_sid_for_dedupe: Option<String> = st
        .user_ref(&target_aid)
        .active_session
        .as_ref()
        .map(|a| a.id.clone())
        .or_else(|| req_session_id.clone());
    if let (Some(ref sid), Some(seq)) = (effective_sid_for_dedupe, req_checkpoint_seq) {
        let already_committed = st
            .user_ref(&target_aid)
            .committed_checkpoint_seqs
            .get(sid)
            .copied()
            .map(|prev| seq <= prev)
            .unwrap_or(false)
            || st
                .user_ref(&target_aid)
                .active_session
                .as_ref()
                .filter(|a| &a.id == sid)
                .and_then(|a| a.last_checkpoint_seq)
                .map(|prev| seq <= prev)
                .unwrap_or(false);
        if already_committed {
            return st
                .user_ref(&target_aid)
                .data
                .history
                .iter()
                .find(|h| h.session_id.as_deref() == Some(sid.as_str()) || h.id == *sid)
                .cloned();
        }
    }

    let cfg = st.user_ref(&target_aid).data.config.clone();
    let min_secs = cfg.toggl_min_seconds;

    // Snapshot for SG-012 transactional rollback if write_profile fails
    let prev_data = st.user_ref(&target_aid).data.clone();
    let prev_active = st.user_ref(&target_aid).active_session.clone();
    let prev_seqs = st.user_ref(&target_aid).committed_checkpoint_seqs.clone();

    let mut active = match st.user_mut(&target_aid).active_session.take() {
        Some(a) => a,
        None => {
            // Recovery path: if server restarted mid-episode (in-memory active_session lost),
            // synthesize a clean logical session from the client's fallback!
            let req = stop_req?;
            let req_aid = req.anime_id.as_deref()?.trim();
            let req_eid = req.episode_id.as_deref()?.trim();
            let req_dur = override_duration_secs.unwrap_or(0);
            if req_aid.is_empty() || req_eid.is_empty() || (!checkpoint && req_dur < min_secs) {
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
            ActiveSession {
                id: req_session_id.unwrap_or_else(|| format!("ses-{}", timeutil::now_unix_millis())),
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
                pending_secs: 0,
                pending_started_at: None,
                committed_secs: 0,
                chunk_seq: 0,
                last_checkpoint_seq: None,
                party_members: req
                    .party_members
                    .as_deref()
                    .map(|raw| sanitize_couch_party_members(&st, &target_aid, raw))
                    .unwrap_or_default(),
            }
        }
    };

    let effective_party_ids: Vec<String> = match stop_req.and_then(|r| r.party_members.as_deref()) {
        Some(raw) => sanitize_couch_party_members(&st, &target_aid, raw),
        None => sanitize_couch_party_members(&st, &target_aid, &active.party_members),
    };
    active.party_members = effective_party_ids.clone();
    let host_party_names: Vec<String> = effective_party_ids
        .iter()
        .map(|gid| account_display_name(&st, gid))
        .collect();

    if let Some(seq) = req_checkpoint_seq {
        active.last_checkpoint_seq = Some(seq);
        record_committed_checkpoint_seq(
            &mut st.user_mut(&target_aid).committed_checkpoint_seqs,
            &active.id,
            seq,
        );
    }

    let wall_secs = timeutil::parse_rfc3339_unix(&active.started_at)
        .map(|s| (now_unix - s).clamp(0, 7200) as u64)
        .unwrap_or(0);
    // Hard wall-clock cap: client-reported playback seconds can NEVER exceed real elapsed wall-clock
    // time since session window start (prevents 2x speed-up or stale client timers from logging 30m in 15m!).
    let raw_delta_secs = match override_duration_secs {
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

    // SG-020: Accumulate duration & word events against the logical session so sub-minimum
    // periodic checkpoints (e.g. 45s < 60s min) are retained until running_total >= toggl_min_seconds!
    let new_pending_secs = active.pending_secs.saturating_add(raw_delta_secs);
    let running_total_secs = active.committed_secs.saturating_add(new_pending_secs);
    let effective_start = active
        .pending_started_at
        .clone()
        .unwrap_or_else(|| active.started_at.clone());

    if running_total_secs < min_secs {
        if checkpoint {
            active.pending_secs = new_pending_secs;
            active.pending_started_at = Some(effective_start);
            active.started_at = ended_at;
            st.user_mut(&target_aid).active_session = Some(active);
        }
        return None;
    }

    if new_pending_secs == 0 {
        if checkpoint {
            active.started_at = ended_at;
            st.user_mut(&target_aid).active_session = Some(active);
        }
        return None;
    }

    // Airgapped local logging with strict multi-tab / multi-device wall-clock de-overlapping:
    // Coalesce consecutive unsynced chunks for the SAME episode on the SAME local calendar day
    // (within 2 hours) so post-midnight watching NEVER gets swallowed into yesterday's stats!
    let today_day = timeutil::local_day_index(now_unix);
    let cand_start = now_unix - new_pending_secs as i64;
    let duration_secs = compute_non_overlapping_secs(
        cand_start,
        now_unix,
        &st.user_ref(&target_aid).data.history,
    );
    if duration_secs == 0 || (active.committed_secs == 0 && duration_secs < min_secs) {
        if checkpoint {
            active.pending_secs = if duration_secs == 0 { 0 } else { new_pending_secs };
            active.pending_started_at = if duration_secs == 0 { None } else { Some(effective_start) };
            active.started_at = ended_at;
            st.user_mut(&target_aid).active_session = Some(active);
        }
        return None;
    }

    let mut merged_into_prev: Option<HistoryEntry> = None;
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
            prev.ended_at = ended_at.clone();
            if prev.session_id.is_none() {
                prev.session_id = Some(active.id.clone());
            }
            prev.words_looked_up = prev.words_looked_up.saturating_add(active.words_looked_up);
            prev.words_marked_known = prev.words_marked_known.saturating_add(active.words_marked_known);
            for w in &active.looked_up_words {
                if !prev.looked_up_words.contains(w) { prev.looked_up_words.push(w.clone()); }
            }
            for w in &active.learning_words {
                if !prev.learning_words.contains(w) { prev.learning_words.push(w.clone()); }
            }
            for w in &active.known_words {
                if !prev.known_words.contains(w) { prev.known_words.push(w.clone()); }
            }
            merge_party_names(&mut prev.party_with, &host_party_names);
            merged_into_prev = Some(prev.clone());
        }
    }

    let committed_entry = if let Some(merged) = merged_into_prev {
        merged
    } else {
        // SG-021: Keep stable logical `session_id` while allocating a unique history row `id`
        // for every non-merged chunk (e.g. after Toggl sync or midnight split)!
        let row_id = {
            let u = st.user_ref(&target_aid);
            allocate_unique_history_id(
                &active.id,
                &mut active.chunk_seq,
                &u.data.history,
                &u.data.deleted_history_ids,
            )
        };
        let entry = HistoryEntry {
            id: row_id,
            anime_id: active.anime_id.clone(),
            anime_title: active.anime_title.clone(),
            episode_id: active.episode_id.clone(),
            episode_title: active.episode_title.clone(),
            playlist_id: active.playlist_id.clone(),
            playlist_name: active.playlist_name.clone(),
            started_at: effective_start,
            ended_at: ended_at.clone(),
            duration_secs,
            toggl_entry_id: None,
            toggl_synced: false,
            toggl_error: None,
            words_looked_up: active.words_looked_up,
            words_marked_known: active.words_marked_known,
            looked_up_words: active.looked_up_words.clone(),
            learning_words: active.learning_words.clone(),
            known_words: active.known_words.clone(),
            session_id: Some(active.id.clone()),
            party_with: host_party_names.clone(),
        };
        st.user_mut(&target_aid).data.history.insert(0, entry.clone());
        entry
    };

    let fanout_sid = active.id.clone();
    let fanout_anime_id = active.anime_id.clone();
    let fanout_anime_title = active.anime_title.clone();
    let fanout_episode_id = active.episode_id.clone();
    let fanout_episode_title = active.episode_title.clone();

    if checkpoint {
        active.committed_secs = active.committed_secs.saturating_add(duration_secs);
        active.pending_secs = 0;
        active.pending_started_at = None;
        active.started_at = ended_at.clone();
        active.words_looked_up = 0;
        active.words_marked_known = 0;
        active.looked_up_words.clear();
        active.learning_words.clear();
        active.known_words.clear();
        st.user_mut(&target_aid).active_session = Some(active);
    }

    if let Err(e) = st.try_save_account(&target_aid) {
        eprintln!("[sango] Session history save failed (rolling back): {e}");
        let u = st.user_mut(&target_aid);
        u.data = prev_data;
        u.active_session = prev_active;
        u.committed_checkpoint_seqs = prev_seqs;
        return None;
    }

    // Couch Party fan-out: credit the exact committed delta to every co-watching guest account!
    for guest_id in &effective_party_ids {
        credit_couch_party_guest_history(
            &mut st,
            guest_id,
            &target_aid,
            &effective_party_ids,
            &fanout_sid,
            req_checkpoint_seq,
            &fanout_anime_id,
            &fanout_anime_title,
            &fanout_episode_id,
            &fanout_episode_title,
            duration_secs,
            &ended_at,
            now_unix,
        );
    }

    Some(committed_entry)
}

/// Batch-commits all pending unsynced local history entries to Toggl (called on 15-min cycle & on app close).
fn flush_pending_toggl(state_arc: &Arc<Mutex<SharedState>>, acct_id: Option<&str>) -> usize {
    let target_aid = acct_id.unwrap_or("default").to_string();
    let (cfg, pending): (AppConfig, Vec<HistoryEntry>) = {
        let mut st = state_arc.lock().unwrap();
        let u = st.user_mut(&target_aid);
        if cloud_sync::migrate_duplicate_history_ids(&mut u.data.history, &u.data.deleted_history_ids) {
            let _ = st.try_save_account(&target_aid);
        }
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
    #[serde(default)]
    party_members: Vec<String>,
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
    #[serde(default)]
    session_id: Option<String>,
    #[serde(default)]
    checkpoint_seq: Option<u64>,
    #[serde(default)]
    party_members: Option<Vec<String>>,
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


fn cloud_sync_lock_for(acct_id: &str) -> Arc<Mutex<()>> {
    static CLOUD_SYNC_LOCKS: OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = OnceLock::new();
    let map = CLOUD_SYNC_LOCKS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut g = map.lock().unwrap();
    Arc::clone(
        g.entry(acct_id.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(()))),
    )
}

fn merge_remote_profile_into_live_state(
    state_arc: &Arc<Mutex<SharedState>>,
    target_id: &str,
    mut rem: UserProfile,
) -> Result<UserProfile, String> {
    // Canonicalize ONLY the remote snapshot outside `state_arc` so we never nest locks
    // and never hold a stale pre-lock local snapshot across JMdict work!
    let jm_arc = {
        let st = state_arc.lock().unwrap();
        Arc::clone(&st.jmdict)
    };
    {
        let jm_g = jm_arc.lock().unwrap();
        if let Some(ref jm) = *jm_g {
            rem.vocab.canonicalize_with_dict(jm);
        }
    }

    let mut st = state_arc.lock().unwrap();
    if st.corrupt_accounts.contains(target_id) {
        return Err(format!("Refusing to cloud-merge corrupt account '{}'", target_id));
    }
    if !st.ensure_loaded_account(target_id) {
        return Err(format!("Account '{}' not found", target_id));
    }
    let mut live_local = st.get_profile_live(target_id);
    cloud_sync::merge_profiles(&mut live_local, rem);
    st.apply_merged_profile_for(target_id, live_local);
    st.try_save_vocab(target_id)
        .map_err(|e| format!("Failed to persist merged profile: {}", e))?;
    Ok(st.to_clean_profile_for(target_id))
}

trait CloudProfileTransport {
    fn pull(&self, account_id: &str) -> Result<cloud_sync::CloudSnapshot, String>;
    fn push(
        &self,
        account_id: &str,
        profile: &UserProfile,
        base_revision: u64,
        base_etag: Option<&str>,
    ) -> Result<cloud_sync::PushOutcome, String>;
}

struct HttpCloudTransport<'a> {
    url: &'a str,
    secret: &'a str,
}

impl<'a> CloudProfileTransport for HttpCloudTransport<'a> {
    fn pull(&self, account_id: &str) -> Result<cloud_sync::CloudSnapshot, String> {
        cloud_sync::pull_profile_with_rev(self.url, self.secret, account_id)
    }

    fn push(
        &self,
        account_id: &str,
        profile: &UserProfile,
        base_revision: u64,
        base_etag: Option<&str>,
    ) -> Result<cloud_sync::PushOutcome, String> {
        cloud_sync::push_profile_conditional(
            self.url,
            self.secret,
            account_id,
            profile,
            base_revision,
            base_etag,
        )
    }
}

/// SG-011 optimistic-concurrency sync engine: sends conditional PUT (`X-Base-Revision` + `If-Match`)
/// and on HTTP 409 Conflict pulls the latest remote snapshot, merges cleanly with live local state,
/// and retries without ever clobbering newer remote progress!
fn sync_cloud_profile_with_transport(
    state_arc: &Arc<Mutex<SharedState>>,
    target_id: &str,
    pull_merge: bool,
    transport: &dyn CloudProfileTransport,
) -> Result<u64, String> {
    const MAX_CONFLICT_RETRIES: usize = 6;
    let mut need_pull = pull_merge;

    for _attempt in 0..MAX_CONFLICT_RETRIES {
        let (mut base_rev, mut base_etag) = {
            let mut st = state_arc.lock().unwrap();
            if st.corrupt_accounts.contains(target_id) {
                return Err(format!("Refusing to cloud-sync corrupt account '{}'", target_id));
            }
            if !st.ensure_loaded_account(target_id) {
                return Ok(0);
            }
            let u = st.user_ref(target_id);
            (u.data.cloud_revision, u.data.cloud_etag.clone())
        };

        let to_push = if need_pull {
            let snap = transport.pull(target_id)?;
            base_rev = snap.revision;
            base_etag = snap.etag.clone();
            if let Some(mut rem) = snap.profile {
                rem.cloud_revision = base_rev;
                rem.cloud_etag = base_etag.clone();
                merge_remote_profile_into_live_state(state_arc, target_id, rem)?
            } else {
                let mut st = state_arc.lock().unwrap();
                if !st.ensure_loaded_account(target_id) {
                    return Ok(0);
                }
                let u = st.user_mut(target_id);
                u.data.cloud_revision = base_rev;
                u.data.cloud_etag = base_etag.clone();
                st.to_clean_profile_for(target_id)
            }
        } else {
            let mut st = state_arc.lock().unwrap();
            if !st.ensure_loaded_account(target_id) {
                return Ok(0);
            }
            st.to_clean_profile_for(target_id)
        };

        match transport.push(target_id, &to_push, base_rev, base_etag.as_deref())? {
            cloud_sync::PushOutcome::Ok { revision, etag } => {
                let mut st = state_arc.lock().unwrap();
                if st.ensure_loaded_account(target_id) {
                    let _ = st.mutate_account_data(target_id, |data| {
                        data.cloud_revision = revision;
                        data.cloud_etag = etag.clone();
                    });
                }
                return Ok(revision);
            }
            cloud_sync::PushOutcome::Conflict { .. } => {
                // Another machine wrote a newer revision -> pull latest, merge, and retry!
                need_pull = true;
            }
        }
    }

    Err("Cloud sync conflict: exceeded maximum retry attempts".into())
}

/// Returns `true` ONLY when the caller is the host owner (`default`) on local loopback or with Engine unlocked.
/// Only the host owner may configure or mutate the host-global Cloudflare Worker URL or bearer secret (SEC-001).
pub(super) fn is_cloud_sync_host_owner(
    caller_acct_id: &str,
    is_local_req: bool,
    engine_unlocked: bool,
) -> bool {
    caller_acct_id == "default" && (is_local_req || engine_unlocked)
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
    // Per-account mutex prevents concurrent async/periodic/manual syncs from interleaving or reordering PUTs (D4)
    let sync_lock = cloud_sync_lock_for(&target_id);
    let _sync_guard = sync_lock.lock().unwrap();

    // SEC-001: Always use the strictly host-owned Worker URL (`st.cloud_sync_url()`), NEVER a per-account URL!
    let (url, raw_secret, is_corrupt) = {
        let st = state_arc.lock().unwrap();
        (
            st.cloud_sync_url(),
            st.cloud_sync_secret.trim().to_string(),
            st.corrupt_accounts.contains(&target_id),
        )
    };
    if is_corrupt {
        return Err(format!("Refusing to cloud-sync corrupt account '{}'", target_id));
    }
    if url.is_empty() {
        return Err("Enter your Cloudflare Worker URL in Settings first".into());
    }
    // SEC-001: Reject loopback/private/link-local/internal URLs before any outbound request or secret attachment
    cloud_sync::resolve_and_validate_outbound_public_url(&url)?;
    let secret = cloud_sync::secret_for_origin(&url, &url, &raw_secret);
    let transport = HttpCloudTransport {
        url: &url,
        secret,
    };
    let _rev = sync_cloud_profile_with_transport(state_arc, &target_id, pull_merge, &transport)?;
    // Also refresh remote R2 media listing so offloaded episodes appear across all devices!
    if let Ok(remote_files) = cloud_sync::list_remote_media(&url, secret) {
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
        !st.cloud_sync_url().is_empty()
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

fn today_local_ymd() -> String {
    let (y, m, d) = timeutil::civil_from_days(timeutil::today_local_day_index());
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn autopilot_accepted_count_today(pair: &(String, u32), today: &str) -> u32 {
    if pair.0 == today {
        pair.1
    } else {
        0
    }
}

fn continuum_override_matches_status(prob: f64, st: WordStatus) -> bool {
    match st {
        WordStatus::Known => prob >= crate::knowledge::CONTINUUM_KNOWN_MIN,
        WordStatus::Learning => {
            prob >= crate::knowledge::CONTINUUM_UNKNOWN_MAX
                && prob < crate::knowledge::CONTINUUM_KNOWN_MIN
        }
        WordStatus::Unknown => prob < crate::knowledge::CONTINUUM_UNKNOWN_MAX,
        WordStatus::Ignored | WordStatus::Priority => false,
    }
}

fn continuum_prob_to_vocab_status(prob: f64) -> &'static str {
    if prob >= crate::knowledge::CONTINUUM_KNOWN_MIN {
        "known"
    } else if prob >= crate::knowledge::CONTINUUM_UNKNOWN_MAX {
        "learning"
    } else {
        "unknown"
    }
}

fn build_continuum_evidence_map(
    app_root: &Path,
    acct_id: &str,
) -> (HashMap<String, f64>, HashMap<String, ContinuumEvidence>) {
    let empty_ov = HashMap::new();
    let empty_vocab = VocabStore::default();
    build_continuum_evidence_map_with_overrides(app_root, acct_id, &empty_ov, &empty_vocab, None)
}

fn build_continuum_evidence_map_with_overrides(
    app_root: &Path,
    acct_id: &str,
    overrides: &HashMap<String, f64>,
    vocab: &VocabStore,
    dict: Option<&LocalJmDict>,
) -> (HashMap<String, f64>, HashMap<String, ContinuumEvidence>) {
    let rwkv_map = crate::rwkv_pool::word_retrievability_map(app_root, acct_id);
    let now_ms = timeutil::now_unix_millis().max(0) as u64;
    let att_deltas = crate::attention::compute_word_deltas(app_root, acct_id, now_ms);

    let mut ev_map: HashMap<String, ContinuumEvidence> =
        HashMap::with_capacity(att_deltas.len() + rwkv_map.len() + overrides.len());
    for (w, d) in att_deltas {
        let rwkv_r = rwkv_map.get(&w).copied();
        ev_map.insert(
            w,
            ContinuumEvidence {
                override_prob: None,
                rwkv_r,
                passive_delta: d.passive_delta,
                lookup_delta: d.lookup_delta,
                sus_scrutiny: d.sus_scrutiny,
                attentive_days: d.attentive_days,
                lookups: d.lookups,
            },
        );
    }
    for (w, &r) in &rwkv_map {
        ev_map.entry(w.clone()).or_insert_with(|| ContinuumEvidence {
            rwkv_r: Some(r),
            ..Default::default()
        });
    }
    for (w, &raw_p) in overrides {
        if !raw_p.is_finite() {
            continue;
        }
        let clamped = ((raw_p.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0);
        let (st, canon) = vocab.resolve_status(dict, w, "", false);
        if !continuum_override_matches_status(clamped, st) {
            continue;
        }
        let key = if canon.is_empty() { w.clone() } else { canon };
        let entry = ev_map.entry(key).or_default();
        entry.override_prob = Some(clamped);
    }
    (rwkv_map, ev_map)
}

fn load_fallback_library_cues(
    media_root: &Path,
    library: &[AnimeSeries],
    history: &[HistoryEntry],
    morph: Option<&MorphAnalyzer>,
    dict: Option<&LocalJmDict>,
    max_cues: usize,
) -> Vec<ContinuumCue> {
    let mut cues: Vec<ContinuumCue> = Vec::new();
    let mut visited_eps: HashSet<(String, String)> = HashSet::new();
    let mut episode_order: Vec<(String, String)> = Vec::new();

    // Prioritize the user's most recently watched local anime episodes first
    for h in history {
        if h.anime_id.is_empty() || h.anime_id == "yt" || h.episode_id.is_empty() {
            continue;
        }
        let key = (h.anime_id.clone(), h.episode_id.clone());
        if visited_eps.insert(key.clone()) {
            episode_order.push(key);
            if episode_order.len() >= 8 {
                break;
            }
        }
    }
    // Fill remaining slots from available library shows that already have tokenized subtitle caches
    if episode_order.len() < 8 {
        for anime in library {
            if anime.id.starts_with('_') {
                continue;
            }
            for ep in &anime.episodes {
                if ep.subtitle_file.is_none() {
                    continue;
                }
                let key = (anime.id.clone(), ep.id.clone());
                if visited_eps.insert(key.clone()) {
                    episode_order.push(key);
                    break;
                }
            }
            if episode_order.len() >= 8 {
                break;
            }
        }
    }

    for (aid, eid) in episode_order {
        if cues.len() >= max_cues {
            break;
        }
        let Some(anime) = library.iter().find(|a| a.id == aid) else {
            continue;
        };
        let Some(ep) = anime.episodes.iter().find(|e| e.id == eid) else {
            continue;
        };
        let Some(ref sf) = ep.subtitle_file else {
            continue;
        };
        let spath = media_root.join(&anime.id).join(sf);
        if !spath.is_file() {
            continue;
        }
        let Some(cache) = crate::pipeline::load_episode_token_cache(media_root, &anime.id, &ep.id, &spath) else {
            continue;
        };
        for sent in cache.sentences {
            if cues.len() >= max_cues {
                break;
            }
            let (clean_text, had_inline_ruby) = clean_autopilot_sentence(&sent.text);
            if clean_text.is_empty() {
                continue;
            }
            // If the cached subtitle had inline parenthetical ruby like `嫌(きら)われた`,
            // the cached lemmas may have been split across the ruby — re-tokenize cleanly!
            let words: Vec<String> = if had_inline_ruby {
                let Some(mp) = morph else {
                    continue;
                };
                mp.tokenize_line_full(&clean_text, dict, None, None)
                    .into_iter()
                    .filter(|tk| {
                        !tk.ignore
                            && !tk.annotation
                            && tk.pos != "記号"
                            && !tk.lemma.is_empty()
                            && crate::vocab::has_jp_char(&tk.lemma)
                    })
                    .map(|tk| tk.lemma)
                    .collect()
            } else {
                sent.lemmas
            };
            if words.len() < 2 {
                continue;
            }
            cues.push(ContinuumCue {
                media_id: anime.id.clone(),
                ep_key: ep.id.clone(),
                sentence: clean_text,
                words,
                start_sec: sent.start,
                end_sec: sent.end,
                ts_ms: 0,
            });
        }
    }
    cues
}

fn apply_autopilot_auto_transitions(
    state_arc: &Arc<Mutex<SharedState>>,
    acct_id: &str,
    km: &KnowledgeModel,
    dict: Option<&LocalJmDict>,
    freq: Option<&FreqStore>,
    evidence_map: &HashMap<String, ContinuumEvidence>,
) -> usize {
    if evidence_map.is_empty() {
        return 0;
    }
    let snap_vocab = {
        let st = state_arc.lock().unwrap();
        let Some(u) = st.user(acct_id) else {
            return 0;
        };
        // Respect BOTH master Autopilot toggle AND auto_transitions — NEVER silently mutate words when Autopilot is OFF!
        if !u.data.config.autopilot.enabled || !u.data.config.autopilot.auto_transitions {
            return 0;
        }
        u.vocab.clone()
    };

    let mut shifts: Vec<(String, WordStatus)> = Vec::new();
    for (w, ev) in evidence_map {
        let (st, canon) = snap_vocab.resolve_status(dict, w, "", false);
        if canon.is_empty()
            || st == WordStatus::Ignored
            || st == WordStatus::Priority
            || crate::vocab::is_universal_ignored_word(&canon, dict)
        {
            continue;
        }
        let prob = km.predict_continuum_prob(&canon, "", dict, freq, ev);
        if let Some(target) = evaluate_continuum_transition(st, prob, ev) {
            shifts.push((canon, target));
        }
    }
    if shifts.is_empty() {
        return 0;
    }

    let mut st = state_arc.lock().unwrap();
    if !st.ensure_loaded_account(acct_id) {
        return 0;
    }
    let prev_vocab = st.user_ref(acct_id).vocab.clone();
    let mut changed = 0usize;
    {
        let vocab = &mut st.user_mut(acct_id).vocab;
        for (canon, target) in shifts {
            if vocab.apply_continuum_transition(&canon, target) {
                changed += 1;
            }
        }
    }
    if changed > 0 {
        if let Err(e) = st.try_save_vocab(acct_id) {
            eprintln!("[sango] Autopilot auto-transition save failed (rolling back): {e}");
            st.user_mut(acct_id).vocab = prev_vocab;
            return 0;
        }
    }
    changed
}

fn enrich_autopilot_candidates(
    candidates: &mut [crate::models::AutopilotCandidate],
    media_root: &Path,
    library: &[AnimeSeries],
    pitch: Option<&PitchStore>,
) {
    let mut en_cues_cache: HashMap<(String, String), Option<Vec<subs::SubtitleCue>>> = HashMap::new();

    for cand in candidates.iter_mut() {
        // 1. Pitch accent lookup (exact same Vec<String> schema as MingoCard.target_pitch + parsed numeric array)
        if let Some(ps) = pitch {
            let p_list = ps.lookup(&cand.word, &cand.reading);
            cand.pitch_nums = p_list
                .iter()
                .filter_map(|s| s.trim().parse::<u32>().ok())
                .collect();
            cand.pitch = p_list;
        }

        // 2. Show/Episode metadata, exact scene frame_url, playable clip audio_url, & aligned EN subtitle
        if cand.media_id == "yt" && !cand.ep_key.is_empty() {
            cand.show_title = "YouTube".to_string();
            cand.ep_label = cand.ep_key.clone();
            cand.frame_url = format!(
                "https://i.ytimg.com/vi/{}/hqdefault.jpg",
                percent_encoding::utf8_percent_encode(&cand.ep_key, percent_encoding::NON_ALPHANUMERIC)
            );
            continue;
        }

        let Some(anime) = library.iter().find(|a| a.id == cand.media_id) else {
            continue;
        };
        cand.show_title = anime.title.clone();
        let ep_opt = anime.episodes.iter().find(|e| e.id == cand.ep_key);
        if let Some(ep) = ep_opt {
            cand.ep_label = if ep.season > 0 {
                format!("S{} EP {:02}", ep.season, ep.number)
            } else {
                format!("EP {:02}", ep.number)
            };

            let mid_t = if cand.end_sec > cand.start_sec + 0.05 {
                (cand.start_sec + cand.end_sec) * 0.5
            } else {
                cand.start_sec.max(0.0)
            };
            let enc_aid = percent_encoding::utf8_percent_encode(&anime.id, percent_encoding::NON_ALPHANUMERIC).to_string();
            let enc_eid = percent_encoding::utf8_percent_encode(&ep.id, percent_encoding::NON_ALPHANUMERIC).to_string();
            cand.frame_url = format!(
                "/api/autopilot/frame?anime={}&ep={}&t={:.2}",
                enc_aid, enc_eid, mid_t
            );
            let a_start = cand.start_sec.max(0.0);
            let a_end = if cand.end_sec > a_start + 0.1 {
                cand.end_sec
            } else {
                a_start + 3.2
            };
            cand.audio_url = format!(
                "/api/autopilot/audio?anime={}&ep={}&start={:.2}&end={:.2}",
                enc_aid, enc_eid, a_start, a_end
            );

            // Fast disk-only EN subtitle lookup from cached/sidecar `.subs_en/*.srt` (never blocks on ffmpeg!)
            let cache_key = (anime.id.clone(), ep.id.clone());
            let cues_opt = en_cues_cache.entry(cache_key).or_insert_with(|| {
                let series_dir = media_root.join(&anime.id);
                let stem_source = ep
                    .filename
                    .as_deref()
                    .or(ep.subtitle_file.as_deref())
                    .unwrap_or(&ep.id);
                let en_path = subs::find_or_extract_en_subtitles(&series_dir, stem_source, "")?;
                subs::load_raw_subtitles(&en_path).ok()
            });
            if let Some(ref en_cues) = *cues_opt {
                let matched = subs::match_en_translation_at(en_cues, cand.start_sec, cand.end_sec);
                if !matched.is_empty() {
                    cand.en_translation = matched;
                }
            }
        }
    }
}

fn fnv1a_hash64(s: &str) -> u64 {
    let mut h: u64 = 14695981039346656037;
    for b in s.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(1099511628211);
    }
    h
}

fn resolve_episode_media_input(
    state_arc: &Arc<Mutex<SharedState>>,
    anime_id: &str,
    ep_id: &str,
) -> (PathBuf, PathBuf, String, Option<String>, Option<String>) {
    let st = state_arc.lock().unwrap();
    let series = st.library.iter().find(|a| a.id == anime_id);
    let fname_opt = series
        .and_then(|s| s.episodes.iter().find(|e| e.id == ep_id))
        .and_then(|e| e.filename.clone());
    let cover_opt = series.and_then(|s| s.cover_file.clone());
    let media_inp = fname_opt.as_ref().and_then(|fname| {
        let lp = st.media_root.join(anime_id).join(fname);
        if lp.is_file() {
            Some(lp.to_string_lossy().to_string())
        } else {
            let r2_u = st.cloud_sync_url();
            if !r2_u.is_empty() {
                let r2_sid = st.resolve_r2_series_id(anime_id, fname);
                Some(cloud_sync::remote_stream_url(&r2_u, &st.cloud_sync_secret, &r2_sid, fname))
            } else {
                None
            }
        }
    });
    (
        st.app_root.clone(),
        st.media_root.clone(),
        fname_opt.unwrap_or_default(),
        media_inp,
        cover_opt,
    )
}

#[derive(Deserialize)]
struct AutopilotConfigReq {
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    max_daily_cards: Option<u32>,
    #[serde(default)]
    auto_transitions: Option<bool>,
}

#[derive(Deserialize)]
struct AutopilotWordActionReq {
    word: String,
    #[serde(default)]
    undo: bool,
}

#[derive(Deserialize)]
struct AutopilotSetWordProbReq {
    word: String,
    prob: f64,
    #[serde(default)]
    flex_cooldown_days: Option<u32>,
    #[serde(default)]
    clear_flex_cooldown: bool,
    #[serde(default)]
    clear_override: bool,
}

fn handle_autopilot_request(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    explicit_acct_pinned: bool,
    is_local_req: bool,
    state_arc: Arc<Mutex<SharedState>>,
) {
    let acct = if caller_acct_id.trim().is_empty() {
        "default".to_string()
    } else {
        caller_acct_id
    };

    if matches!(method, Method::Get | Method::Head) && path_only == "/api/autopilot/frame" {
        let qget = |key: &str| -> Option<String> {
            query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == key {
                    percent_decode_str(v).decode_utf8().ok().map(|s| s.into_owned())
                } else {
                    None
                }
            })
        };
        let raw_aid = qget("anime").unwrap_or_default();
        let Some(anime_id) = safe_segment(&raw_aid) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let ep_id = qget("ep").unwrap_or_default().trim().to_string();
        if ep_id.is_empty() {
            return respond_err(req, 400, "Missing ep parameter");
        }
        let target_t = qget("t")
            .and_then(|s| s.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .unwrap_or(0.0)
            .max(0.0);

        let (app_root, media_root, _fname, media_src_opt, cover_opt) =
            resolve_episode_media_input(&state_arc, &anime_id, &ep_id);
        let frames_dir = app_root.join("data").join("autopilot_media").join("frames");
        let _ = fs::create_dir_all(&frames_dir);
        let h = fnv1a_hash64(&format!("apf1|{}|{}|{:.2}", anime_id, ep_id, target_t));
        let frame_path = frames_dir.join(format!("f_{:016x}.jpg", h));

        if !frame_path.is_file() || frame_path.metadata().map(|m| m.len() < 1024).unwrap_or(true) {
            if let Some(ref media_src) = media_src_opt {
                let nonce = timeutil::now_unix_millis();
                let tmp = frames_dir.join(format!("f_{:016x}.{}.tmp.jpg", h, nonce));
                let mut cmd = Command::new("ffmpeg");
                cmd.args(["-hide_banner", "-loglevel", "error"]);
                if media_src.starts_with("http") {
                    cmd.args(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "2"]);
                }
                cmd.args([
                    "-ss",
                    &format!("{:.3}", target_t),
                    "-i",
                    media_src,
                    "-frames:v",
                    "1",
                    "-vf",
                    "scale=640:-2",
                    "-q:v",
                    "4",
                    "-y",
                    &tmp.to_string_lossy(),
                ]);
                let ok = cmd.status().map(|s| s.success()).unwrap_or(false)
                    && tmp.metadata().map(|m| m.len() >= 1024).unwrap_or(false);
                if ok {
                    let _ = fs::rename(&tmp, &frame_path);
                } else {
                    let _ = fs::remove_file(&tmp);
                }
            }
        }

        let serve_path = if frame_path.is_file() {
            Some(frame_path)
        } else {
            let safe_eid: String = ep_id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let ep_thumb = media_root.join(&anime_id).join(".thumbs").join(format!("{}.jpg", safe_eid));
            if ep_thumb.is_file() {
                Some(ep_thumb)
            } else {
                cover_opt
                    .map(|c| media_root.join(&anime_id).join(c))
                    .filter(|p| p.is_file())
            }
        };

        if let Some(p) = serve_path {
            if let Ok(bytes) = fs::read(&p) {
                let ct = if p.extension().and_then(|e| e.to_str()).map(|s| s.eq_ignore_ascii_case("png")).unwrap_or(false) {
                    "image/png"
                } else {
                    "image/jpeg"
                };
                let body_bytes = if method == Method::Head { Vec::new() } else { bytes };
                let resp = Response::from_data(body_bytes)
                    .with_header(Header::from_bytes("Content-Type", ct).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap());
                let _ = req.respond(resp);
                return;
            }
        }
        return respond_err(req, 404, "Autopilot frame not available");
    }

    if matches!(method, Method::Get | Method::Head) && path_only == "/api/autopilot/audio" {
        let qget = |key: &str| -> Option<String> {
            query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == key {
                    percent_decode_str(v).decode_utf8().ok().map(|s| s.into_owned())
                } else {
                    None
                }
            })
        };
        let raw_aid = qget("anime").unwrap_or_default();
        let Some(anime_id) = safe_segment(&raw_aid) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let ep_id = qget("ep").unwrap_or_default().trim().to_string();
        if ep_id.is_empty() {
            return respond_err(req, 400, "Missing ep parameter");
        }
        let start_s = qget("start")
            .and_then(|s| s.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .unwrap_or(0.0)
            .max(0.0);
        let end_s = qget("end")
            .and_then(|s| s.parse::<f64>().ok())
            .filter(|v| v.is_finite())
            .unwrap_or(start_s + 3.2)
            .max(start_s);
        let clip_start = (start_s - 0.12).max(0.0);
        let clip_dur = (if end_s > start_s + 0.1 {
            end_s - start_s + 0.48
        } else {
            3.4
        })
        .clamp(1.2, 8.0);

        let (app_root, _media_root, fname_str, media_src_opt, _) =
            resolve_episode_media_input(&state_arc, &anime_id, &ep_id);
        let Some(media_src) = media_src_opt else {
            return respond_err(req, 404, "Episode media not available");
        };

        let audio_dir = app_root.join("data").join("autopilot_media").join("audio");
        let _ = fs::create_dir_all(&audio_dir);
        let h = fnv1a_hash64(&format!("apa1|{}|{}|{:.2}|{:.2}", anime_id, ep_id, clip_start, clip_dur));
        let audio_path = audio_dir.join(format!("a_{:016x}.mp3", h));

        if !audio_path.is_file() || audio_path.metadata().map(|m| m.len() < 1024).unwrap_or(true) {
            let jpn_audio_map = if !fname_str.is_empty() {
                get_or_probe_media_audio(&state_arc, &anime_id, &fname_str, &media_src)
                    .jpn_audio_idx
                    .map(|i| format!("0:{}", i))
                    .unwrap_or_else(|| "0:a:0?".to_string())
            } else {
                "0:a:0?".to_string()
            };
            let nonce = timeutil::now_unix_millis();
            let tmp = audio_dir.join(format!("a_{:016x}.{}.tmp.mp3", h, nonce));
            let fast_ss = (clip_start - 2.0).max(0.0);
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
                "-t",
                &format!("{:.3}", clip_dur),
                "-map",
                &jpn_audio_map,
                "-vn",
                "-sn",
                "-dn",
                "-map_chapters",
                "-1",
                "-c:a",
                "libmp3lame",
                "-q:a",
                "5",
                "-y",
                &tmp.to_string_lossy(),
            ]);
            let ok = cmd.status().map(|s| s.success()).unwrap_or(false)
                && tmp.metadata().map(|m| m.len() >= 1024).unwrap_or(false);
            if ok {
                let _ = fs::rename(&tmp, &audio_path);
            } else {
                let _ = fs::remove_file(&tmp);
            }
        }

        if audio_path.is_file() {
            if let Ok(bytes) = fs::read(&audio_path) {
                let len = bytes.len();
                let body_bytes = if method == Method::Head { Vec::new() } else { bytes };
                let resp = Response::new(
                    StatusCode(200),
                    vec![
                        Header::from_bytes("Content-Type", "audio/mpeg").unwrap(),
                        Header::from_bytes("Accept-Ranges", "bytes").unwrap(),
                        Header::from_bytes("Cache-Control", "public, max-age=604800").unwrap(),
                    ],
                    std::io::Cursor::new(body_bytes),
                    Some(len),
                    None,
                );
                let _ = req.respond(resp);
                return;
            }
        }
        return respond_err(req, 404, "Autopilot audio not available");
    }

    if method == Method::Post
        && (path_only == "/api/autopilot/telemetry" || path_only == "/api/attention/events")
    {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let payload: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        // SG-009: honor optional `account_id` in telemetry payload — reject mismatch with 409 Conflict
        // instead of silently mutating the wrong account's attention store!
        let payload_acct = payload["account_id"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let target_acct = if let Some(req_acct) = payload_acct {
            if req_acct != acct {
                if explicit_acct_pinned || !is_local_req {
                    respond_json(
                        req,
                        409,
                        &serde_json::json!({
                            "error": "Account mismatch: telemetry account_id does not match active session account",
                            "account_mismatch": true,
                            "expected_account": acct,
                            "requested_account": req_acct,
                        }),
                    );
                    return;
                }
                let exists = {
                    let st = state_arc.lock().unwrap();
                    st.accounts.accounts.iter().any(|a| a.id == req_acct)
                };
                if !exists {
                    respond_json(
                        req,
                        409,
                        &serde_json::json!({
                            "error": "Account mismatch: unknown account_id in telemetry payload",
                            "account_mismatch": true,
                            "requested_account": req_acct,
                        }),
                    );
                    return;
                }
                req_acct.to_string()
            } else {
                acct.clone()
            }
        } else {
            acct.clone()
        };

        let raw_party_ids: Vec<String> = payload
            .get("party_members")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();

        let (app_root, auto_trans, vocab, overrides, jm_arc, fr_arc, party_guests) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&target_acct);
            let guests = sanitize_couch_party_members(&st, &target_acct, &raw_party_ids);
            let u = st.user_ref(&target_acct);
            (
                st.app_root.clone(),
                u.data.config.autopilot.auto_transitions,
                u.vocab.clone(),
                u.data.continuum_overrides.clone(),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.freq),
                guests,
            )
        };
        match crate::attention::ingest_telemetry_batch(&app_root, &target_acct, &payload) {
            Ok(ingested) => {
                // Couch Party passive subtitle exposure fan-out: share strictly `kind == "exposure"`
                // events so guests' Grammar Cinema & passive exposure reflect co-watched lines,
                // while NEVER leaking host dictionary lookups or replays!
                let mut party_ingested: usize = 0;
                if !party_guests.is_empty() {
                    let exposure_only: Vec<serde_json::Value> = payload
                        .get("events")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter(|ev| {
                                    ev.get("kind")
                                        .and_then(|k| k.as_str())
                                        .map(|k| k.trim().eq_ignore_ascii_case("exposure"))
                                        .unwrap_or(false)
                                })
                                .cloned()
                                .collect()
                        })
                        .unwrap_or_default();
                    if !exposure_only.is_empty() {
                        let guest_payload = serde_json::json!({ "events": exposure_only });
                        for gid in &party_guests {
                            if let Ok(cnt) =
                                crate::attention::ingest_telemetry_batch(&app_root, gid, &guest_payload)
                            {
                                party_ingested += cnt;
                            }
                        }
                    }
                }
                if auto_trans && ingested > 0 {
                    let jm_g = jm_arc.lock().unwrap();
                    let fr_g = fr_arc.lock().unwrap();
                    let (_, ev_map) = build_continuum_evidence_map_with_overrides(
                        &app_root,
                        &target_acct,
                        &overrides,
                        &vocab,
                        jm_g.as_ref(),
                    );
                    let km = KnowledgeModel::build_with_freq(&vocab, fr_g.as_ref());
                    let _ = apply_autopilot_auto_transitions(
                        &state_arc,
                        &target_acct,
                        &km,
                        jm_g.as_ref(),
                        fr_g.as_ref(),
                        &ev_map,
                    );
                }
                respond_json(
                    req,
                    200,
                    &serde_json::json!({
                        "ok": true,
                        "ingested": ingested,
                        "party_ingested": party_ingested,
                        "account_id": target_acct
                    }),
                );
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    if method == Method::Get && path_only == "/api/autopilot/queue" {
        let today = today_local_ymd();
        let (
            app_root,
            media_root,
            ap_cfg,
            vocab,
            dismissed,
            overrides,
            accepted_pair,
            history,
            library,
            mp_arc,
            jm_arc,
            fr_arc,
            pt_arc,
        ) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&acct);
            let u = st.user_ref(&acct);
            (
                st.app_root.clone(),
                st.media_root.clone(),
                u.data.config.autopilot.clamped(),
                u.vocab.clone(),
                u.data.autopilot_dismissed.clone(),
                u.data.continuum_overrides.clone(),
                u.data.autopilot_accepted_today.clone(),
                u.data.history.clone(),
                st.library.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
            )
        };

        let accepted_today = autopilot_accepted_count_today(&accepted_pair, &today);
        let remaining_today = if ap_cfg.enabled {
            ap_cfg.max_daily_cards.saturating_sub(accepted_today)
        } else {
            0
        };

        // Merge live observed telemetry cues + fallback library token-cache cues when telemetry buffer is fresh/empty
        let (candidates, probs, km_opt, ev_map) = {
            let mp_g = mp_arc.lock().unwrap();
            let jm_g = jm_arc.lock().unwrap();
            let fr_g = fr_arc.lock().unwrap();
            let (rwkv_map, ev_map) = build_continuum_evidence_map_with_overrides(
                &app_root,
                &acct,
                &overrides,
                &vocab,
                jm_g.as_ref(),
            );

            let cues: Vec<ContinuumCue> = crate::attention::load_recent_cues(&app_root, &acct)
                .into_iter()
                .filter_map(|c| {
                    let (clean_text, had_inline_ruby) = clean_autopilot_sentence(&c.sentence);
                    if clean_text.is_empty() {
                        return None;
                    }
                    let words = if had_inline_ruby || c.words.is_empty() {
                        mp_g.as_ref().map(|mp| {
                            mp.tokenize_line_full(&clean_text, jm_g.as_ref(), None, None)
                                .into_iter()
                                .filter(|tk| {
                                    !tk.ignore
                                        && !tk.annotation
                                        && tk.pos != "記号"
                                        && !tk.lemma.is_empty()
                                        && crate::vocab::has_jp_char(&tk.lemma)
                                })
                                .map(|tk| tk.lemma)
                                .collect()
                        })?
                    } else {
                        c.words
                    };
                    Some(ContinuumCue {
                        media_id: c.media_id,
                        ep_key: c.ep_key,
                        sentence: clean_text,
                        words,
                        start_sec: c.start_sec,
                        end_sec: c.end_sec,
                        ts_ms: c.ts_ms,
                    })
                })
                .collect();

            let km = KnowledgeModel::build_with_freq(&vocab, fr_g.as_ref());

            let mut cands = if ap_cfg.enabled && remaining_today > 0 {
                let mut ranked = km.rank_autopilot_candidates(
                    &vocab,
                    jm_g.as_ref(),
                    fr_g.as_ref(),
                    &rwkv_map,
                    &ev_map,
                    &dismissed,
                    &cues,
                    remaining_today as usize,
                );
                // Top up remaining daily slots from recent watched/library `.tokens/` cues
                // whenever live telemetry cues yield fewer than `remaining_today` strict i+1 candidates!
                if ranked.len() < remaining_today as usize {
                    let needed = (remaining_today as usize) - ranked.len();
                    let mut exclude = dismissed.clone();
                    for c in &ranked {
                        exclude.insert(c.word.clone());
                    }
                    let fb_cues = load_fallback_library_cues(
                        &media_root,
                        &library,
                        &history,
                        mp_g.as_ref(),
                        jm_g.as_ref(),
                        240,
                    );
                    let fb_ranked = km.rank_autopilot_candidates(
                        &vocab,
                        jm_g.as_ref(),
                        fr_g.as_ref(),
                        &rwkv_map,
                        &ev_map,
                        &exclude,
                        &fb_cues,
                        needed,
                    );
                    ranked.extend(fb_ranked);
                }
                ranked
            } else {
                Vec::new()
            };
            if !cands.is_empty() {
                let pt_g = pt_arc.lock().unwrap();
                enrich_autopilot_candidates(&mut cands, &media_root, &library, pt_g.as_ref());
            }

            let mut probs_map: HashMap<String, f64> = HashMap::new();
            for c in &cands {
                probs_map.insert(c.word.clone(), c.prob);
            }
            for (w, ev) in ev_map.iter().take(200) {
                if !probs_map.contains_key(w) {
                    let p = km.predict_continuum_prob_for_vocab(
                        &vocab,
                        w,
                        "",
                        jm_g.as_ref(),
                        fr_g.as_ref(),
                        ev,
                    );
                    probs_map.insert(w.clone(), p);
                }
            }
            (cands, probs_map, Some(km), ev_map)
        };

        if ap_cfg.auto_transitions {
            if let Some(km) = km_opt {
                let jm_g = jm_arc.lock().unwrap();
                let fr_g = fr_arc.lock().unwrap();
                let _ = apply_autopilot_auto_transitions(
                    &state_arc,
                    &acct,
                    &km,
                    jm_g.as_ref(),
                    fr_g.as_ref(),
                    &ev_map,
                );
            }
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "enabled": ap_cfg.enabled,
                "max_daily_cards": ap_cfg.max_daily_cards,
                "auto_transitions": ap_cfg.auto_transitions,
                "accepted_today": accepted_today,
                "remaining_today": remaining_today,
                "candidates": candidates,
                "probs": probs,
            }),
        );
        return;
    }

    if method == Method::Get && path_only == "/api/autopilot/word" {
        let qget = |key: &str| -> Option<String> {
            query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == key {
                    percent_decode_str(v).decode_utf8().ok().map(|s| s.into_owned())
                } else {
                    None
                }
            })
        };
        let raw_word = qget("w").unwrap_or_default().trim().to_string();
        if raw_word.is_empty() {
            return respond_err(req, 400, "Missing query parameter w");
        }
        let raw_reading = qget("r").unwrap_or_default().trim().to_string();

        let (app_root, vocab, overrides, jm_arc, fr_arc) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&acct);
            let u = st.user_ref(&acct);
            (
                st.app_root.clone(),
                u.vocab.clone(),
                u.data.continuum_overrides.clone(),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.freq),
            )
        };

        let jm_g = jm_arc.lock().unwrap();
        let fr_g = fr_arc.lock().unwrap();
        let (rwkv_map, ev_map) = build_continuum_evidence_map_with_overrides(
            &app_root,
            &acct,
            &overrides,
            &vocab,
            jm_g.as_ref(),
        );
        let (_, canon) = vocab.resolve_status(jm_g.as_ref(), &raw_word, &raw_reading, false);
        let key = if canon.is_empty() { raw_word.clone() } else { canon };
        let mut ev = ev_map
            .get(&key)
            .or_else(|| ev_map.get(&raw_word))
            .copied()
            .unwrap_or_default();
        if ev.rwkv_r.is_none() {
            ev.rwkv_r = rwkv_map
                .get(&key)
                .or_else(|| rwkv_map.get(&raw_word))
                .copied();
        }
        let km = KnowledgeModel::build_with_freq(&vocab, fr_g.as_ref());
        let prob = km.predict_continuum_prob_for_vocab(
            &vocab,
            &key,
            &raw_reading,
            jm_g.as_ref(),
            fr_g.as_ref(),
            &ev,
        );
        let rwkv_r_out = ev.rwkv_r.map(|r| (r.clamp(0.0, 1.0) * 100.0).round() / 100.0);

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "word": key,
                "prob": prob,
                "band": continuum_band(prob),
                "rwkv_r": rwkv_r_out,
                "attentive_days": ev.attentive_days,
                "lookups": ev.lookups,
                "sus_primed": ev.sus_scrutiny > 0.5,
                "override_prob": ev.override_prob,
            }),
        );
        return;
    }

    if method == Method::Post && path_only == "/api/autopilot/word" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let payload: AutopilotSetWordProbReq = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let raw = payload.word.trim().to_string();
        if raw.is_empty() {
            return respond_err(req, 400, "Missing word");
        }
        if !payload.prob.is_finite() {
            return respond_err(req, 400, "Invalid probability");
        }
        let prob = ((payload.prob.clamp(0.0, 1.0) * 100.0).round() / 100.0).clamp(0.0, 1.0);
        let band = continuum_band(prob);
        let status = continuum_prob_to_vocab_status(prob);

        let jm_arc = {
            let st = state_arc.lock().unwrap();
            Arc::clone(&st.jmdict)
        };
        let canon = {
            let jm_g = jm_arc.lock().unwrap();
            let c = crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &raw);
            if c.is_empty() { raw.clone() } else { c }
        };

        let (vocab_rev, vocab_snap, cooldown_until) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&acct);
            let prev_vocab = st.user_ref(&acct).vocab.clone();
            let prev_ov = st.user_ref(&acct).data.continuum_overrides.clone();
            let prev_cd = st.user_ref(&acct).data.flex_cooldowns.clone();
            let now_unix = timeutil::now_unix_secs();
            let mut cd_exp: Option<i64> = None;
            {
                let u = st.user_mut(&acct);
                if raw != canon {
                    u.data.continuum_overrides.remove(&raw);
                    u.data.flex_cooldowns.remove(&raw);
                }
                if payload.clear_override {
                    u.data.continuum_overrides.remove(&canon);
                } else {
                    u.data.continuum_overrides.insert(canon.clone(), prob);
                }
                u.vocab.set_status(&canon, status);
                u.data.flex_cooldowns.retain(|_, exp| *exp > now_unix);
                if status == "known" || payload.clear_flex_cooldown {
                    u.data.flex_cooldowns.remove(&canon);
                } else if let Some(days) = payload.flex_cooldown_days {
                    let clamped_days = days.clamp(1, 365) as i64;
                    let exp = now_unix + clamped_days * 86_400;
                    u.data.flex_cooldowns.insert(canon.clone(), exp);
                    cd_exp = Some(exp);
                }
            }
            let rev = match st.try_save_vocab(&acct) {
                Ok(r) => r,
                Err(e) => {
                    let u = st.user_mut(&acct);
                    u.vocab = prev_vocab;
                    u.data.continuum_overrides = prev_ov;
                    u.data.flex_cooldowns = prev_cd;
                    return respond_err(req, 500, &format!("Failed saving word state: {}", e));
                }
            };
            let snap = st.user_ref(&acct).vocab.clone();
            (rev, snap, cd_exp)
        };
        trigger_cloud_sync_async(&state_arc, &acct);

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "word": canon,
                "prob": prob,
                "band": band,
                "status": status,
                "cooldown_until": cooldown_until,
                "vocab_rev": vocab_rev,
                "vocab": vocab_snap,
            }),
        );
        return;
    }

    if method == Method::Post && path_only == "/api/autopilot/config" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let patch: AutopilotConfigReq = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let today = today_local_ymd();
        let (ap_cfg, accepted_today) = {
            let mut st = state_arc.lock().unwrap();
            match st.mutate_account_data(&acct, |data| {
                if let Some(en) = patch.enabled {
                    data.config.autopilot.enabled = en;
                }
                if let Some(cap) = patch.max_daily_cards {
                    data.config.autopilot.max_daily_cards = cap.min(50);
                }
                if let Some(at) = patch.auto_transitions {
                    data.config.autopilot.auto_transitions = at;
                }
                let clamped = data.config.autopilot.clamped();
                data.config.autopilot = clamped.clone();
                let acc = autopilot_accepted_count_today(&data.autopilot_accepted_today, &today);
                (clamped, acc)
            }) {
                Ok(v) => v,
                Err(e) => return respond_err(req, 500, &format!("Failed saving autopilot config: {}", e)),
            }
        };
        let remaining_today = if ap_cfg.enabled {
            ap_cfg.max_daily_cards.saturating_sub(accepted_today)
        } else {
            0
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "enabled": ap_cfg.enabled,
                "max_daily_cards": ap_cfg.max_daily_cards,
                "auto_transitions": ap_cfg.auto_transitions,
                "accepted_today": accepted_today,
                "remaining_today": remaining_today,
            }),
        );
        return;
    }

    if method == Method::Post && path_only == "/api/autopilot/dismiss" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let act: AutopilotWordActionReq = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let raw = act.word.trim().to_string();
        if raw.is_empty() {
            return respond_err(req, 400, "Missing word");
        }
        let jm_arc = {
            let st = state_arc.lock().unwrap();
            Arc::clone(&st.jmdict)
        };
        let canon = {
            let jm_g = jm_arc.lock().unwrap();
            let c = crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &raw);
            if c.is_empty() { raw.clone() } else { c }
        };
        {
            let mut st = state_arc.lock().unwrap();
            if let Err(e) = st.mutate_account_data(&acct, |data| {
                if act.undo {
                    data.autopilot_dismissed.remove(&canon);
                    if raw != canon {
                        data.autopilot_dismissed.remove(&raw);
                    }
                } else {
                    data.autopilot_dismissed.insert(canon.clone());
                    if raw != canon {
                        data.autopilot_dismissed.insert(raw);
                    }
                }
            }) {
                return respond_err(req, 500, &format!("Failed saving dismissal: {}", e));
            }
        }
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "word": canon,
                "dismissed": !act.undo,
            }),
        );
        return;
    }

    if method == Method::Post && path_only == "/api/autopilot/accept" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let act: AutopilotWordActionReq = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let raw = act.word.trim().to_string();
        if raw.is_empty() {
            return respond_err(req, 400, "Missing word");
        }
        let jm_arc = {
            let st = state_arc.lock().unwrap();
            Arc::clone(&st.jmdict)
        };
        let canon = {
            let jm_g = jm_arc.lock().unwrap();
            let c = crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &raw);
            if c.is_empty() { raw.clone() } else { c }
        };
        let today = today_local_ymd();
        let (accepted_today, max_daily_cards, remaining_today) = {
            let mut st = state_arc.lock().unwrap();
            match st.mutate_account_data(&acct, |data| {
                if data.autopilot_accepted_today.0 != today {
                    data.autopilot_accepted_today = (today.clone(), 1);
                } else {
                    data.autopilot_accepted_today.1 =
                        data.autopilot_accepted_today.1.saturating_add(1);
                }
                // Remove from pending queue immediately across reloads
                data.autopilot_dismissed.insert(canon.clone());
                if raw != canon {
                    data.autopilot_dismissed.insert(raw);
                }
                let acc = data.autopilot_accepted_today.1;
                let cfg = data.config.autopilot.clamped();
                let rem = if cfg.enabled {
                    cfg.max_daily_cards.saturating_sub(acc)
                } else {
                    0
                };
                (acc, cfg.max_daily_cards, rem)
            }) {
                Ok(v) => v,
                Err(e) => return respond_err(req, 500, &format!("Failed saving acceptance: {}", e)),
            }
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "word": canon,
                "accepted_today": accepted_today,
                "max_daily_cards": max_daily_cards,
                "remaining_today": remaining_today,
            }),
        );
        return;
    }

    respond_err(req, 404, "Not found");
}


fn serve_ui_asset(req: Request, asset: &'static ui_loader::UiAsset, cache: &str) {
    let mut headers = vec![
        Header::from_bytes("ETag", asset.etag).unwrap(),
        Header::from_bytes("Cache-Control", cache).unwrap(),
        Header::from_bytes("Vary", "Accept-Encoding").unwrap(),
    ];
    if auth::if_none_match_matches(&req, asset.etag) {
        let mut response = Response::empty(StatusCode(304));
        for header in headers {
            response.add_header(header);
        }
        let _ = req.respond(response);
        return;
    }
    headers.push(Header::from_bytes("Content-Type", asset.content_type).unwrap());
    let gzip = auth::accepts_gzip(&req);
    if gzip {
        headers.push(Header::from_bytes("Content-Encoding", "gzip").unwrap());
    }
    let bytes = asset.bytes(gzip);
    // tiny_http suppresses the body on HEAD while preserving the GET length.
    let response = Response::new(StatusCode(200), headers, bytes, Some(bytes.len()), None)
        .with_chunked_threshold(usize::MAX);
    let _ = req.respond(response);
}

fn handle_request(mut req: Request, state_arc: Arc<Mutex<SharedState>>) {
    let raw_url = req.url().to_string();
    let (path_only, query) = raw_url.split_once('?').unwrap_or((&raw_url, ""));
    let method = req.method().clone();
    let _route_timer = RouteTimer::start(&method, path_only);

    // Static UI: In SANGO_DEV_UI=1 mode, hot-assemble src/ui/* straight from disk (~3ms, zero Cargo rebuild);
    // release uses the fingerprinted assets emitted by build.rs.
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
                let resp = Response::from_data(raw).with_chunked_threshold(usize::MAX)
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap())
                    .with_header(Header::from_bytes("ETag", etag.as_str()).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "no-cache").unwrap())
                    .with_header(Header::from_bytes("X-Sango-Ui", "dev-hot").unwrap());
                let _ = req.respond(resp);
                return;
            }
        }
        serve_ui_asset(req, &ui_loader::SHELL, "no-cache");
        return;
    }

    if method == Method::Get || method == Method::Head {
        if path_only.starts_with("/ui/") {
            // Never substitute today's JS for an older immutable URL.
            if let Some(asset) = ui_loader::BUNDLES.iter().find(|a| a.path == path_only) {
                serve_ui_asset(req, asset, "public, max-age=31536000, immutable");
            } else {
                let _ = req.respond(Response::empty(StatusCode(404))
                    .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap()));
            }
            return;
        }
        if path_only == ui_loader::THREE.path {
            serve_ui_asset(req, &ui_loader::THREE, "public, max-age=604800");
            return;
        }
        static ASSET_APPLE_ICON: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_ICON_192: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_ICON_512: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
        static ASSET_FAVICON_SVG: OnceLock<auth::PreparedStaticAsset> = OnceLock::new();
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
    let sango_acct_hdr: Option<String> = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("X-Sango-Account"))
        .map(|h| h.value.as_str().trim().to_string())
        .filter(|s| !s.is_empty());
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
    if telemetry::matches(path_only) {
        telemetry::handle(req, method, path_only, state_arc);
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
        if !engine_pin_matches(pin, std::env::var("SANGO_ENGINE_PIN").ok().as_deref()) {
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
    if method == Method::Get && path_only == "/api/engine/atlas" {
        static ATLAS_CACHE: OnceLock<Mutex<Option<(std::time::Instant, u64, String)>>> = OnceLock::new();
        let force_refresh = query
            .split('&')
            .any(|kv| kv == "refresh=1" || kv.eq_ignore_ascii_case("refresh=true"));
        let app_root = {
            let st = state_arc.lock().unwrap();
            st.app_root.clone()
        };
        // Track mtime of atlas_blueprints.json & chart_semantics.json so live /chart edits appear immediately!
        let overlay_mtime: u64 = ["scripts/atlas_blueprints.json", "scripts/chart_semantics.json"]
            .iter()
            .filter_map(|rel| fs::metadata(app_root.join(rel)).ok()?.modified().ok())
            .filter_map(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .max()
            .unwrap_or(0);
        let cache_lock = ATLAS_CACHE.get_or_init(|| Mutex::new(None));
        if !force_refresh {
            if let Ok(guard) = cache_lock.lock() {
                if let Some((ts, cached_mtime, ref cached_json)) = *guard {
                    if ts.elapsed().as_secs() < 45 && cached_mtime == overlay_mtime {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(cached_json) {
                            respond_json(req, 200, &val);
                            return;
                        }
                    }
                }
            }
        }
        let script_path = app_root.join("scripts").join("sango-chart.mjs");
        let fallback_path = app_root.join("data").join("verify").join("atlas_cache.json");
        let generated = if script_path.exists() {
            Command::new("node")
                .arg(&script_path)
                .arg("--json")
                .current_dir(&app_root)
                .output()
                .ok()
                .and_then(|out| {
                    if out.status.success() {
                        String::from_utf8(out.stdout).ok()
                    } else {
                        None
                    }
                })
        } else {
            None
        };
        let raw_json = if let Some(json_str) = generated {
            if let Some(parent) = fallback_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::write(&fallback_path, &json_str);
            if let Ok(mut guard) = cache_lock.lock() {
                *guard = Some((std::time::Instant::now(), overlay_mtime, json_str.clone()));
            }
            Some(json_str)
        } else {
            fs::read_to_string(&fallback_path).ok()
        };
        match raw_json.and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()) {
            Some(val) => respond_json(req, 200, &val),
            None => respond_err(req, 503, "Architecture Atlas scanner unavailable"),
        }
        return;
    }
    if method == Method::Get && path_only == "/api/engine/atlas/file" {
        let qget = |key: &str| -> Option<String> {
            query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == key {
                    percent_decode_str(v).decode_utf8().ok().map(|s| s.into_owned())
                } else {
                    None
                }
            })
        };
        let rel = qget("path").unwrap_or_default();
        let start_line = qget("start")
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(1)
            .max(1);
        let limit = qget("limit")
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(260)
            .clamp(20, 1200);
        let app_root = {
            let st = state_arc.lock().unwrap();
            st.app_root.clone()
        };
        match read_atlas_source_file(&app_root, &rel, start_line, limit) {
            Ok(val) => respond_json(req, 200, &val),
            Err((code, msg)) => respond_err(req, code, &msg),
        }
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
                || path_only.ends_with("/upload")
                || path_only.ends_with("/upload-sub")))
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
    let is_mutating_profile_api = path_only.starts_with("/api/")
        && !matches!(method, Method::Get | Method::Head | Method::Options)
        && !is_public_unauth_route
        && !path_only.starts_with("/api/engine/");

    // SG-009: Enforce `X-Sango-Account` header across profile-mutating endpoints so a stale tab
    // after an account switch NEVER silently mutates the wrong user's profile!
    if is_mutating_profile_api {
        if let Some(ref hdr_acct) = sango_acct_hdr {
            if let Some(ref verified) = verified_cookie_acct {
                if hdr_acct != verified {
                    respond_json(
                        req,
                        409,
                        &serde_json::json!({
                            "error": "Account mismatch: active session account changed",
                            "account_mismatch": true,
                            "expected_account": verified,
                            "requested_account": hdr_acct,
                        }),
                    );
                    return;
                }
            } else if is_local_req {
                if let Some(ref alt_acct) = local_req_acct {
                    if alt_acct != hdr_acct {
                        respond_json(
                            req,
                            409,
                            &serde_json::json!({
                                "error": "Account mismatch: X-Sango-Account conflicts with request account",
                                "account_mismatch": true,
                                "expected_account": alt_acct,
                                "requested_account": hdr_acct,
                            }),
                        );
                        return;
                    }
                }
                let exists = {
                    let st = state_arc.lock().unwrap();
                    st.accounts.accounts.iter().any(|a| a.id == *hdr_acct)
                };
                if !exists {
                    respond_json(
                        req,
                        409,
                        &serde_json::json!({
                            "error": "Account mismatch: unknown X-Sango-Account",
                            "account_mismatch": true,
                            "requested_account": hdr_acct,
                        }),
                    );
                    return;
                }
            }
        }
    }

    let explicit_acct_pinned = verified_cookie_acct.is_some()
        || sango_acct_hdr.is_some()
        || local_req_acct.is_some();

    let caller_acct_id: String = if let Some(ref verified) = verified_cookie_acct {
        if path_only.starts_with("/api/") && !is_public_unauth_route && !is_stateless_social_api {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(verified);
        }
        verified.clone()
    } else if is_local_req {
        let mut st = state_arc.lock().unwrap();
        let candidate = sango_acct_hdr.as_deref().or(local_req_acct.as_deref());
        let resolved = candidate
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

    if path_only.starts_with("/api/autopilot/") || path_only == "/api/attention/events" {
        handle_autopilot_request(
            req,
            method,
            path_only,
            query,
            caller_acct_id,
            explicit_acct_pinned,
            is_local_req,
            state_arc,
        );
        return;
    }

    if routes_media_stream::matches(path_only) {
        routes_media_stream::handle(
            req,
            method,
            path_only,
            query,
            caller_acct_id,
            is_local_req,
            verified_cookie_acct.is_some(),
            state_arc,
        );
        return;
    }

    if routes_accounts::matches(path_only) {
        routes_accounts::handle(
            req,
            method,
            path_only,
            query,
            caller_acct_id,
            is_local_req,
            is_https_req,
            is_authenticated,
            engine_unlocked,
            state_arc,
        );
        return;
    }

    if routes_dict_vocab::matches(path_only) {
        routes_dict_vocab::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }

    if routes_grammar::matches(path_only) {
        routes_grammar::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }

    if routes_forge::matches(path_only) {
        routes_forge::handle(req, method, path_only, engine_unlocked, caller_acct_id, state_arc);
        return;
    }

    if routes_cards::matches(path_only) {
        routes_cards::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }

    if routes_watch_party::matches(path_only) {
        routes_watch_party::handle(req, method, path_only, caller_acct_id, state_arc);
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

    if routes_tql::matches(path_only) {
        routes_tql::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }

    if routes_arena::matches(path_only) {
        routes_arena::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }

    if routes_library_session::matches(path_only) {
        routes_library_session::handle(
            req,
            method,
            path_only,
            query,
            caller_acct_id,
            engine_unlocked,
            state_arc,
        );
        return;
    }

    if routes_yt::matches(path_only) {
        routes_yt::handle(req, method, path_only, query, caller_acct_id, state_arc);
        return;
    }

    if routes_seeder_oauth::matches(path_only) {
        routes_seeder_oauth::handle(
            req,
            method,
            path_only,
            query,
            caller_acct_id,
            is_local_req,
            engine_unlocked,
            state_arc,
        );
        return;
    }
    respond_err(req, 404, "Not found");
}

pub fn run_server(port: u16, state: Arc<Mutex<SharedState>>) -> Result<(u16, Server), String> {
    let (sandbox_mode, app_root_boot) = {
        let st = state.lock().unwrap();
        (st.sandbox_mode, st.app_root.clone())
    };
    if !sandbox_mode {
        // Start zero-network Forge worker spawn queue watcher (`data/forge_spawn_queue/*.req.json`)
        routes_forge::start_forge_spawn_queue_watcher(app_root_boot.clone());
        // Reclaim stale temporary playback caches (`hls_cache`, `remux_cache`, `m4a_cache`) above 2.5 GB LRU on boot
        thread::spawn(move || {
            let _ = routes_media_stream::enforce_playback_cache_budget(&app_root_boot, "", 2_500_000_000);
        });
    }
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
                        let (mut snap_vocab, snap_rev, is_corrupt) = {
                            let st = st_clone.lock().unwrap();
                            (
                                st.vocab_snapshot(&aid),
                                st.vocab_rev(&aid),
                                st.corrupt_accounts.contains(&aid),
                            )
                        };
                        if is_corrupt {
                            continue;
                        }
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
                                if !st.corrupt_accounts.contains(&aid) && st.ensure_loaded_account(&aid) {
                                    // Only apply if no live edits happened during canonicalization (exact integer vocab_rev!)
                                    if st.vocab_rev(&aid) == snap_rev {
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
            || u.starts_with("/api/autopilot/frame")
            || u.starts_with("/api/autopilot/audio")
            || u.starts_with("/api/transcode")
            || u.starts_with("/api/yt/stream")
            || u.starts_with("/api/anki/tunnel/poll")
            || u.starts_with("/api/dictionaries/import")
            || u.starts_with("/api/forge/stream");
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

/// Strictly sandboxed source-code reader for the Architecture Atlas live code viewer.
/// Only reads repo source files under `src/`, `scripts/`, `build.rs`, or `Cargo.toml`.
fn read_atlas_source_file(
    app_root: &Path,
    rel_raw: &str,
    start_line: usize,
    limit: usize,
) -> Result<serde_json::Value, (u16, String)> {
    let rel = rel_raw.trim().trim_start_matches("./");
    if rel.is_empty()
        || rel.contains('\0')
        || rel.contains('\\')
        || rel.starts_with('/')
        || rel.split('/').any(|seg| seg == ".." || seg.is_empty())
    {
        return Err((400, "Invalid source path".into()));
    }
    let allowed_prefix = rel.starts_with("src/")
        || rel.starts_with("scripts/")
        || rel == "build.rs"
        || rel == "Cargo.toml";
    if !allowed_prefix {
        return Err((403, "Path outside Atlas source scope".into()));
    }
    let ext = Path::new(rel)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "rs" | "js" | "mjs" | "css" | "html" | "txt" | "toml") {
        return Err((403, "Unsupported source file type".into()));
    }
    let root_canon = fs::canonicalize(app_root).map_err(|_| (500, "App root error".into()))?;
    let target = root_canon.join(rel);
    let target_canon = fs::canonicalize(&target).map_err(|_| (404, "Source file not found".into()))?;
    if !target_canon.starts_with(&root_canon) {
        return Err((403, "Path escapes repository root".into()));
    }
    let content = fs::read_to_string(&target_canon).map_err(|_| (500, "Failed to read file".into()))?;
    let all_lines: Vec<&str> = content.lines().collect();
    let total_lines = all_lines.len();
    let start_idx = start_line.saturating_sub(1).min(total_lines);
    let end_idx = (start_idx + limit).min(total_lines);
    let slice: Vec<&str> = all_lines[start_idx..end_idx].to_vec();
    let lang = match ext.as_str() {
        "rs" => "rust",
        "js" | "mjs" => "js",
        "css" => "css",
        "html" => "html",
        "toml" => "toml",
        _ => "text",
    };
    Ok(serde_json::json!({
        "path": rel,
        "lang": lang,
        "total_lines": total_lines,
        "start_line": start_idx + 1,
        "end_line": end_idx,
        "has_more": end_idx < total_lines,
        "lines": slice,
    }))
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

        let rec = load_profile_from_disk_safe(&prof_path, None)
            .expect("must recover from .bak without error")
            .expect("must recover Some(profile) from .bak");
        assert_eq!(rec.vocab.known.len(), 2);
        assert!(rec.vocab.known.contains("食べる"));

        // Now test legacy data/vocab.json fallback if default profile was wiped to 0 known words
        let empty_p = UserProfile::default();
        fs::write(&prof_path, serde_json::to_string_pretty(&empty_p).unwrap()).unwrap();
        let mut leg_v = VocabStore::default();
        leg_v.set_status("歩く", "known");
        leg_v.set_status("走る", "known");
        leg_v.set_status("飛ぶ", "known");
        leg_v.save(&leg_path).unwrap();

        let rec2 = load_profile_from_disk_safe(&prof_path, Some(&leg_path))
            .expect("must recover from legacy vocab without error")
            .expect("must recover Some(profile) from legacy vocab");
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
            session_id: None,
            party_with: Vec::new(),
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

        // All 15 domain routers must be pairwise disjoint (except /api/yt/channel-freq which routes_dict_vocab owns before routes_yt)
        let routers: [(&str, fn(&str) -> bool); 15] = [
            ("telemetry", telemetry::matches),
            ("routes_media_stream", routes_media_stream::matches),
            ("routes_accounts", routes_accounts::matches),
            ("routes_dict_vocab", routes_dict_vocab::matches),
            ("routes_grammar", routes_grammar::matches),
            ("routes_forge", routes_forge::matches),
            ("routes_cards", routes_cards::matches),
            ("routes_watch_party", routes_watch_party::matches),
            ("routes_social", routes_social::matches),
            ("routes_anki", routes_anki::matches),
            ("routes_tql", routes_tql::matches),
            ("routes_arena", routes_arena::matches),
            ("routes_library_session", routes_library_session::matches),
            ("routes_yt", routes_yt::matches),
            ("routes_seeder_oauth", routes_seeder_oauth::matches),
        ];

        let domain_cases: [(&str, &[&str]); 15] = [
            ("telemetry", &["/api/telemetry/error", "/api/debug/telemetry"]),
            ("routes_media_stream", &["/card-media/u/a.jpg", "/profile-media/a.png", "/cover/sg", "/poker-assets/c.png", "/logo/sg", "/banner/sg", "/api/media/probe/sg/ep1.mkv", "/stream/sg/ep1.mp4", "/hls/sg/ep1/index.m3u8", "/api/thumb/sg/ep1", "/api/clip/sg/ep1"]),
            ("routes_accounts", &["/api/palette", "/api/profiles/upload", "/api/profiles/catalog", "/api/accounts", "/api/accounts/login", "/api/accounts/register", "/api/accounts/default/known-words"]),
            ("routes_dict_vocab", &["/api/corpus/sg/ep1", "/api/tokenize", "/api/monolingual/readiness", "/api/dictionaries", "/api/dict", "/api/dict/search", "/api/dict/flag", "/api/eval/golden", "/api/vocab", "/api/vocab/import"]),
            ("routes_grammar", &["/api/grammar/stream", "/api/grammar/map", "/api/grammar/point", "/api/grammar/progress", "/api/grammar/search"]),
            ("routes_forge", &["/api/forge/state", "/api/forge/feedback", "/api/forge/prompt", "/api/forge/triage"]),
            ("routes_cards", &["/api/cards", "/api/cards/c-1"]),
            ("routes_watch_party", &["/api/party/join", "/api/party/pulse", "/api/party/leave"]),
            ("routes_social", &["/api/presence", "/api/dms", "/api/dms/send", "/api/notifications", "/api/notifications/read"]),
            ("routes_anki", &["/api/anki/sync-vocab", "/api/anki/proxy", "/api/anki/tunnel/status", "/api/anki/tunnel/rpc", "/api/anki/media/test.mp3", "/api/anki/rwkv/status", "/api/anki/rwkv/start"]),
            ("routes_tql", &["/tql", "/api/tql/health", "/api/tql/prospects", "/api/tql/study/cards", "/api/tql/study/review", "/api/tql/anki/push"]),
            ("routes_arena", &["/api/compare", "/api/arena", "/api/profile/public"]),
            ("routes_library_session", &["/api/subtitles/sg/ep1", "/api/synopsis/sg/ep1", "/api/progress", "/api/state", "/api/anime", "/api/anime/comprehension", "/api/anime/sg/skip", "/api/feedback", "/api/rescan", "/api/playlists", "/api/session/start", "/api/session/stop", "/api/history/h1", "/api/config"]),
            ("routes_yt", &["/api/yt/home", "/api/yt/hls/p", "/api/yt/hls/abc12345678/master.m3u8", "/api/yt/feed", "/api/yt/search", "/api/yt/add"]),
            ("routes_seeder_oauth", &["/api/knowledge/calibrate", "/api/ai/ask", "/api/cloud/sync", "/api/oauth/google/start", "/api/toggl/projects", "/api/seeder/status", "/api/subs/match-kitsunekko", "/api/pipeline/jobs", "/api/pipeline/audit"]),
        ];

        for (owner, paths) in domain_cases {
            for p in paths {
                let matched: Vec<&str> = routers.iter().filter(|(_, f)| f(p)).map(|(n, _)| *n).collect();
                assert_eq!(matched, vec![owner], "path {} expected owner {}, got {:?}", p, owner, matched);
            }
        }
        // Special precedence route: /api/yt/channel-freq is matched by routes_dict_vocab BEFORE routes_yt
        assert!(routes_dict_vocab::matches("/api/yt/channel-freq"));
    // Engine PIN & Autopilot routes stay in mod.rs directly and must not be stolen by any domain router
        for p in [
            "/api/engine/status",
            "/api/engine/unlock",
            "/api/engine/lock",
            "/api/autopilot/telemetry",
            "/api/autopilot/queue",
            "/api/autopilot/word",
            "/api/autopilot/frame",
            "/api/autopilot/audio",
            "/api/autopilot/config",
            "/api/autopilot/dismiss",
            "/api/autopilot/accept",
        ] {
            let matched: Vec<&str> = routers.iter().filter(|(_, f)| f(p)).map(|(n, _)| *n).collect();
            assert!(matched.is_empty(), "mod.rs route {} must stay in mod.rs, got {:?}", p, matched);
        }
    }

    #[test]
    fn test_lemma_index_incremental_sync_picks_up_newly_baked_episodes() {
        let tmp = std::env::temp_dir().join(format!(
            "sango-lemma-idx-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let show_dir = tmp.join("clannad");
        let tok_dir = show_dir.join(".tokens");
        fs::create_dir_all(&tok_dir).unwrap();
        let srt_path = show_dir.join("ep-17.srt");
        fs::write(&srt_path, "1\n00:10:23,600 --> 00:10:25,610\n謝って済むことじゃねぇんだよっ、あﾞ！\n").unwrap();
        let meta = fs::metadata(&srt_path).unwrap();
        let mtime = meta.modified().unwrap().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        let sub_sig = format!("{}:{}", meta.len(), mtime);
        let tok_json = serde_json::json!({
            "version": crate::pipeline::TOKEN_CACHE_VERSION,
            "sub_sig": sub_sig,
            "anime_id": "clannad",
            "episode_id": "ep-17",
            "subtitle_file": "ep-17.srt",
            "cue_count": 1,
            "token_count": 2,
            "unique_lemmas": 2,
            "lemmas": [
                { "lemma": "謝る", "reading": "あやまる", "content": true, "auto_ignore": false, "count": 1 },
                { "lemma": "済む", "reading": "すむ", "content": true, "auto_ignore": false, "count": 1 }
            ],
            "sentences": [
                { "start": 623.6, "end": 625.61, "text": "謝って済むことじゃねぇんだよっ、あﾞ！", "lemmas": ["謝る", "済む"] }
            ]
        });
        fs::write(tok_dir.join("ep-17.json"), serde_json::to_string(&tok_json).unwrap()).unwrap();

        let library = vec![AnimeSeries {
            id: "clannad".into(),
            title: "Clannad".into(),
            jp_title: "クラナド".into(),
            subtitle: String::new(),
            media_type: "anime".into(),
            source_db: String::new(),
            imdb_id: String::new(),
            year: Some(2007),
            description: String::new(),
            genres: Vec::new(),
            accent: "#f59e0b".into(),
            has_cover: false,
            cover_file: None,
            folder_path: show_dir.to_string_lossy().to_string(),
            episodes: vec![crate::models::Episode {
                id: "ep-17".into(),
                season: 1,
                number: 17,
                title: "Ep 17".into(),
                jp_title: String::new(),
                filename: Some("ep-17.mp4".into()),
                file_size: 0,
                duration_secs: None,
                available: true,
                has_subtitles: true,
                subtitle_file: Some("ep-17.srt".into()),
            }],
        }];

        let mut idx = LemmaInvertedIndex { ready: true, ..Default::default() };
        assert!(idx.has_unindexed_disk_caches(&tmp, &library));
        let added = idx.sync_missing_from_disk(&tmp, &library);
        assert_eq!(added, 1);
        assert!(!idx.has_unindexed_disk_caches(&tmp, &library));
        assert!(idx.entries.get("謝る").map(|(_, v)| v.iter().any(|(a, e)| a == "clannad" && e == "ep-17")).unwrap_or(false));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_atlas_source_file_sandbox_blocks_secrets_and_traversal() {
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        // Blocks secrets, traversal, and non-source paths
        assert!(read_atlas_source_file(&root, "data/secrets.json", 1, 50).is_err());
        assert!(read_atlas_source_file(&root, "../etc/passwd", 1, 50).is_err());
        assert!(read_atlas_source_file(&root, "src/../data/secrets.json", 1, 50).is_err());
        assert!(read_atlas_source_file(&root, "/etc/hosts", 1, 50).is_err());
        assert!(read_atlas_source_file(&root, "profile/profile.json", 1, 50).is_err());
        // Reads legitimate Rust & JS source files cleanly with paging
        let res = read_atlas_source_file(&root, "src/oracle.rs", 1, 25).expect("oracle.rs readable");
        assert_eq!(res["lang"], "rust");
        assert_eq!(res["start_line"], 1);
        assert!(res["lines"].as_array().map(|a| a.len() == 25).unwrap_or(false));
        assert!(res["total_lines"].as_u64().unwrap_or(0) > 25);
    }

    #[test]
    fn test_continuum_overrides_persistence_and_band_sync() {
        let dir = std::env::temp_dir().join(format!("sango_cont_ov_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        {
            let mut st = SharedState::load_with_opts(&dir, true);
            let _ = st.ensure_loaded_account("default");
            {
                let u = st.user_mut("default");
                u.data.continuum_overrides.insert("冒険".into(), 1.0);
                u.vocab.set_status("冒険", continuum_prob_to_vocab_status(1.0));
                u.data.continuum_overrides.insert("秘密".into(), 0.55);
                u.vocab.set_status("秘密", continuum_prob_to_vocab_status(0.55));
                u.data.continuum_overrides.insert("油断".into(), 0.12);
                u.vocab.set_status("油断", continuum_prob_to_vocab_status(0.12));
            }
            let rev = st.save_vocab_and_profile_for("default");
            assert!(rev >= 2);
        }

        // Reload fresh from disk and verify overrides + vocab status round-tripped cleanly
        let st2 = SharedState::load_with_opts(&dir, true);
        let prof = st2.get_profile_live("default");
        assert_eq!(prof.continuum_overrides.get("冒険").copied(), Some(1.0));
        assert_eq!(prof.continuum_overrides.get("秘密").copied(), Some(0.55));
        assert_eq!(prof.continuum_overrides.get("油断").copied(), Some(0.12));
        assert!(prof.vocab.known.contains("冒険"));
        assert!(prof.vocab.learning.contains("秘密"));
        assert!(!prof.vocab.known.contains("油断") && !prof.vocab.learning.contains("油断"));

        // Verify evidence map anchors directly to overrides, and yields if a manual status click supersedes an override
        let (_, ev_map) = build_continuum_evidence_map_with_overrides(
            &dir,
            "default",
            &prof.continuum_overrides,
            &prof.vocab,
            None,
        );
        assert_eq!(ev_map.get("冒険").and_then(|e| e.override_prob), Some(1.0));
        assert_eq!(ev_map.get("秘密").and_then(|e| e.override_prob), Some(0.55));
        assert_eq!(ev_map.get("油断").and_then(|e| e.override_prob), Some(0.12));

        let mut manual_vocab = prof.vocab.clone();
        manual_vocab.set_status("秘密", "known");
        let (_, ev_after_manual) = build_continuum_evidence_map_with_overrides(
            &dir,
            "default",
            &prof.continuum_overrides,
            &manual_vocab,
            None,
        );
        assert_eq!(
            ev_after_manual.get("秘密").and_then(|e| e.override_prob),
            None,
            "manual Known click must supersede older 0.55 Learning drag override"
        );

        // Verify 2-way edit_vocab sync (PUT /api/vocab path): known -> 0.95, learning -> 0.50, unknown -> 0.05
        let mut st3 = SharedState::load_with_opts(&dir, true);
        let _ = st3.ensure_loaded_account("default");
        st3.edit_vocab("default", |u| u.vocab.set_status("散歩", "known")).unwrap();
        assert_eq!(st3.get_profile_live("default").continuum_overrides.get("散歩").copied(), Some(0.95));
        st3.edit_vocab("default", |u| u.vocab.set_status("散歩", "learning")).unwrap();
        assert_eq!(st3.get_profile_live("default").continuum_overrides.get("散歩").copied(), Some(0.50));
        st3.edit_vocab("default", |u| u.vocab.set_status("散歩", "unknown")).unwrap();
        assert_eq!(st3.get_profile_live("default").continuum_overrides.get("散歩").copied(), Some(0.05));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_fail_closed_corrupt_profile_and_accounts_d1_d2() {
        let dir = std::env::temp_dir().join(format!("sango_d1d2_test_{}", timeutil::now_unix_millis()));
        let prof_dir = dir.join("profile");
        fs::create_dir_all(&prof_dir).unwrap();

        let corrupt_profile_bytes = b"{ truncated corrupt profile json !!!";
        let corrupt_accounts_bytes = b"{ truncated corrupt accounts json !!!";
        let prof_path = prof_dir.join("profile.json");
        let acc_path = prof_dir.join("accounts.json");
        fs::write(&prof_path, corrupt_profile_bytes).unwrap();
        fs::write(&acc_path, corrupt_accounts_bytes).unwrap();

        // Booting on corrupt profile.json + corrupt accounts.json MUST NOT overwrite either file!
        let mut st = SharedState::load_with_opts(&dir, true);
        assert!(st.corrupt_accounts.contains("default"), "default must be marked corrupt fail-closed");
        assert!(st.accounts_corrupt, "accounts_corrupt must be set fail-closed");

        // Primary files on disk MUST remain untouched (never overwritten with Default::default()!)
        assert_eq!(fs::read(&prof_path).unwrap(), corrupt_profile_bytes);
        assert_eq!(fs::read(&acc_path).unwrap(), corrupt_accounts_bytes);

        // Quarantined forensic copies must exist
        let entries: Vec<String> = fs::read_dir(&prof_dir)
            .unwrap()
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .collect();
        assert!(entries.iter().any(|n| n.starts_with("profile.json.corrupt.")));
        assert!(entries.iter().any(|n| n.starts_with("accounts.json.corrupt.")));

        // Explicit write attempts MUST fail closed and leave corrupt files intact
        assert!(st.write_profile("default").is_err(), "write_profile must refuse corrupt account");
        assert!(st.try_save_vocab("default").is_err(), "try_save_vocab must refuse corrupt account");
        st.save_accounts();
        assert_eq!(fs::read(&prof_path).unwrap(), corrupt_profile_bytes);
        assert_eq!(fs::read(&acc_path).unwrap(), corrupt_accounts_bytes);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_rotating_daily_and_shrink_guard_profile_backups() {
        let dir = std::env::temp_dir().join(format!("sango_backup_test_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        let mut st = SharedState::load_with_opts(&dir, true);
        let _ = st.ensure_loaded_account("default");

        // Save 15 known words -> should create today's rotating daily backup in profile/backups/
        for i in 0..15 {
            st.user_mut("default").vocab.set_status(&format!("単語{}", i), "known");
        }
        st.save_vocab_and_profile_for("default");

        let backup_dir = dir.join("profile").join("backups");
        assert!(backup_dir.is_dir(), "profile/backups/ must be created");
        let daily_files: Vec<String> = fs::read_dir(&backup_dir)
            .unwrap()
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| n.starts_with("default-") && !n.contains("-shrink-") && n.ends_with(".json"))
            .collect();
        assert_eq!(daily_files.len(), 1, "expected 1 daily backup file, got {:?}", daily_files);

        // Now drop >30% of known words (15 -> 2) in a single save -> MUST trigger shrink-guard snapshot!
        st.user_mut("default").vocab.known.clear();
        st.user_mut("default").vocab.set_status("単語0", "known");
        st.user_mut("default").vocab.set_status("単語1", "known");
        st.save_vocab_and_profile_for("default");

        let shrink_files: Vec<PathBuf> = fs::read_dir(&backup_dir)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with("default-shrink-") && n.ends_with(".json"))
            })
            .collect();
        assert_eq!(shrink_files.len(), 1, "shrink-guard must snapshot pre-shrink profile");
        let snap: UserProfile = serde_json::from_slice(&fs::read(&shrink_files[0]).unwrap()).unwrap();
        assert_eq!(snap.vocab.known.len(), 15, "shrink-guard snapshot must preserve all 15 pre-drop known words");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_non_clobbering_cloud_merge_and_secrets_fail_closed_d4_d7() {
        let dir = std::env::temp_dir().join(format!("sango_d4d7_test_{}", timeutil::now_unix_millis()));
        let _ = fs::create_dir_all(&dir);
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account("default");
            let u = st.user_mut("default");
            u.vocab.set_status("地元語", "known");
            u.data.anki_card_counts.insert("2026-12-14".into(), 12);
            u.data.autopilot_dismissed.insert("ローカル却下".into());
            u.data.continuum_overrides.insert("地元語".into(), 0.95);
            st.save_vocab_and_profile_for("default");
        }

        // Build a remote cloud profile with distinct words/counts/overrides/dismissals
        let mut remote = UserProfile::default();
        remote.vocab.set_status("クラウド語", "known");
        remote.anki_card_counts.insert("2026-12-14".into(), 20);
        remote.anki_card_counts.insert("2026-12-13".into(), 7);
        remote.autopilot_dismissed.insert("リモート却下".into());
        remote.continuum_overrides.insert("クラウド語".into(), 0.88);
        remote.continuum_overrides.insert("地元語".into(), 0.40); // local 0.95 must win!

        let merged = merge_remote_profile_into_live_state(&state_arc, "default", remote)
            .expect("cloud merge must succeed");
        assert!(merged.vocab.known.contains("地元語"), "live local word must NOT be clobbered");
        assert!(merged.vocab.known.contains("クラウド語"), "remote word must be merged");
        assert_eq!(merged.anki_card_counts.get("2026-12-14").copied(), Some(20));
        assert_eq!(merged.anki_card_counts.get("2026-12-13").copied(), Some(7));
        assert!(merged.autopilot_dismissed.contains("ローカル却下"));
        assert!(merged.autopilot_dismissed.contains("リモート却下"));
        assert_eq!(merged.continuum_overrides.get("地元語").copied(), Some(0.95));
        assert_eq!(merged.continuum_overrides.get("クラウド語").copied(), Some(0.88));

        // D7: corrupt secrets.json MUST NOT be overwritten by save_secrets_only()
        let sec_path = dir.join("data").join("secrets.json");
        let corrupt_sec = b"{ corrupt secrets json !!!";
        fs::write(&sec_path, corrupt_sec).unwrap();
        let _ = fs::remove_file(crate::vocab::backup_path_for(&sec_path));
        {
            let st = state_arc.lock().unwrap();
            st.save_secrets_only();
        }
        assert_eq!(
            fs::read(&sec_path).unwrap(),
            corrupt_sec,
            "D7 fail-closed: save_secrets_only must refuse to overwrite corrupt secrets.json"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod wave1_audit_regression_tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpStream;

    fn fresh_temp_dir(prefix: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "{}_{}_{}",
            prefix,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample_jp_srt(line: &str) -> Vec<u8> {
        format!("1\n00:00:01,000 --> 00:00:03,000\n{}\n\n2\n00:00:04,000 --> 00:00:06,000\n元気ですか？\n", line)
            .into_bytes()
    }

    fn mk_episode(id: &str, season: u32, number: u32, filename: &str) -> crate::models::Episode {
        crate::models::Episode {
            id: id.into(),
            season,
            number,
            title: format!("Ep {:02}", number),
            jp_title: String::new(),
            filename: Some(filename.into()),
            file_size: 1024,
            duration_secs: Some(1400),
            available: true,
            has_subtitles: false,
            subtitle_file: None,
        }
    }

    fn http_raw_request(
        port: u16,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: &str,
    ) -> (u16, String) {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect test server");
        stream
            .set_read_timeout(Some(std::time::Duration::from_secs(5)))
            .unwrap();
        let mut req_txt = format!(
            "{} {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\nContent-Length: {}\r\n",
            method,
            path,
            port,
            body.as_bytes().len()
        );
        for (k, v) in headers {
            req_txt.push_str(&format!("{}: {}\r\n", k, v));
        }
        req_txt.push_str("\r\n");
        stream.write_all(req_txt.as_bytes()).unwrap();
        if !body.is_empty() {
            stream.write_all(body.as_bytes()).unwrap();
        }
        let mut raw = String::new();
        stream.read_to_string(&mut raw).unwrap();
        let (hdr_part, resp_body) = raw
            .split_once("\r\n\r\n")
            .unwrap_or((&raw, ""));
        let code = hdr_part
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(0);
        (code, resp_body.to_string())
    }

    #[test]
    fn test_sg003_bulk_folder_upload_preserves_seasons_both_orders() {
        // Verify parser preserves season from full relative path for both S02 and Season 02
        let p_s02 = crate::media_parser::parse_media_path(None, "QuasarTea/S02/01.mkv");
        assert_eq!(p_s02.season, Some(2));
        assert_eq!(p_s02.episode, Some(1));
        let p_season02 = crate::media_parser::parse_media_path(None, "QuasarTea/Season 02/01.mkv");
        assert_eq!(p_season02.season, Some(2));
        assert_eq!(p_season02.episode, Some(1));
        // Defensive: even if caller passes rel_path as first arg, multi-segment root preserves season
        let p_defensive = crate::media_parser::parse_media_path(Some("QuasarTea/S02/01.mkv"), "01.mkv");
        assert_eq!(p_defensive.season, Some(2));

        // Upload S01/01.mkv + S02/01.mkv (plus matching subtitles) in BOTH orders and verify both persist & pair!
        for (order_label, uploads) in [
            (
                "S01_then_S02",
                vec![
                    ("QuasarTea/S01/01.mkv", "01.mkv", b"s1-video".as_slice()),
                    ("QuasarTea/S01/01.srt", "01.srt", b"1\n00:00:01,000 --> 00:00:02,000\n\xe3\x81\x8a\xe3\x81\xaf\xe3\x82\x88\xe3\x81\x86\n"),
                    ("QuasarTea/S02/01.mkv", "01.mkv", b"s2-video".as_slice()),
                    ("QuasarTea/S02/01.srt", "01.srt", b"1\n00:00:01,000 --> 00:00:02,000\n\xe3\x81\x93\xe3\x82\x93\xe3\x81\xab\xe3\x81\xa1\xe3\x81\xaf\n"),
                ],
            ),
            (
                "S02_then_S01",
                vec![
                    ("QuasarTea/S02/01.mkv", "01.mkv", b"s2-video".as_slice()),
                    ("QuasarTea/S02/01.srt", "01.srt", b"1\n00:00:01,000 --> 00:00:02,000\n\xe3\x81\x93\xe3\x82\x93\xe3\x81\xab\xe3\x81\xa1\xe3\x81\xaf\n"),
                    ("QuasarTea/S01/01.mkv", "01.mkv", b"s1-video".as_slice()),
                    ("QuasarTea/S01/01.srt", "01.srt", b"1\n00:00:01,000 --> 00:00:02,000\n\xe3\x81\x8a\xe3\x81\xaf\xe3\x82\x88\xe3\x81\x86\n"),
                ],
            ),
        ] {
            let root = fresh_temp_dir(&format!("sango_sg003_{}", order_label));
            let series_dir = root.join("quasartea");
            fs::create_dir_all(&series_dir).unwrap();
            for (rel, fname, payload) in uploads {
                let (_parsed, final_name) =
                    routes_library_session::resolve_bulk_upload_target(rel, fname, &series_dir)
                        .expect("seasoned upload must resolve cleanly");
                fs::write(series_dir.join(&final_name), payload).unwrap();
            }

            // Both video files and both subtitles must remain distinct on disk with original content
            assert_eq!(fs::read(series_dir.join("S01 - 01.mkv")).unwrap(), b"s1-video");
            assert_eq!(fs::read(series_dir.join("S02 - 01.mkv")).unwrap(), b"s2-video");
            assert!(series_dir.join("S01 - 01.srt").is_file());
            assert!(series_dir.join("S02 - 01.srt").is_file());

            // Library scan must detect both S01E01 and S02E01 with their exact paired subtitle tracks
            let scanned = scan_library(&root, &[]);
            let show = scanned.iter().find(|s| s.id == "quasartea").expect("series scanned");
            let s1e1 = show.episodes.iter().find(|e| e.season == 1 && e.number == 1).expect("S01E01");
            let s2e1 = show.episodes.iter().find(|e| e.season == 2 && e.number == 1).expect("S02E01");
            assert_eq!(s1e1.subtitle_file.as_deref(), Some("S01 - 01.srt"));
            assert_eq!(s2e1.subtitle_file.as_deref(), Some("S02 - 01.srt"));

            // Ambiguous seasonless replacement against an existing file in a multi-season folder must fail with 409
            fs::write(series_dir.join("01.mkv"), b"existing").unwrap();
            let ambig = routes_library_session::resolve_bulk_upload_target("", "01.mkv", &series_dir);
            assert_eq!(ambig.unwrap_err().0, 409);

            let _ = fs::remove_dir_all(&root);
        }
    }

    #[test]
    fn test_sg009_account_header_and_attention_events_guard() {
        let dir = fresh_temp_dir("sango_sg009");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let bob_cookie = {
            let mut st = state_arc.lock().unwrap();
            st.accounts.accounts.push(AccountRecord {
                id: "u-bob".into(),
                username: "bob".into(),
                display_name: "Bob".into(),
                avatar_color: "#38BDF8".into(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                created_at: timeutil::now_utc_rfc3339(),
                onboarded: true,
            });
            st.save_accounts();
            let _ = st.ensure_loaded_account("default");
            let _ = st.ensure_loaded_account("u-bob");
            let tok = st.session_signer.sign("u-bob");
            format!("{}={}", auth::SESSION_COOKIE_NAME, tok)
        };

        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind ephemeral server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        let ev_body_default = serde_json::json!({
            "account_id": "default",
            "events": [{ "kind": "lookup", "word": "猫", "ts_ms": timeutil::now_unix_millis() }]
        })
        .to_string();

        // 1. Cookie is u-bob, payload claims account_id=default -> MUST reject 409 Conflict!
        let (code, _) = http_raw_request(
            port,
            "POST",
            "/api/attention/events",
            &[("Content-Type", "application/json"), ("Cookie", &bob_cookie)],
            &ev_body_default,
        );
        assert_eq!(code, 409, "mismatched attention account_id must be rejected with 409");

        // 2. Cookie is u-bob, X-Sango-Account header claims default on mutating playlist route -> MUST reject 409!
        let pl_body = r#"{"name":"Wrong Acct Playlist","description":"","items":[]}"#;
        let (code, _) = http_raw_request(
            port,
            "POST",
            "/api/playlists",
            &[
                ("Content-Type", "application/json"),
                ("Cookie", &bob_cookie),
                ("X-Sango-Account", "default"),
            ],
            pl_body,
        );
        assert_eq!(code, 409, "mismatched X-Sango-Account header must be rejected with 409");
        assert!(
            !state_arc.lock().unwrap().get_profile_live("u-bob").playlists.iter().any(|p| p.name == "Wrong Acct Playlist"),
            "rejected playlist must not mutate u-bob"
        );

        // 3. Cookie is u-bob, X-Sango-Account matches u-bob -> 200 OK and writes ONLY to u-bob!
        let pl_ok = r#"{"name":"Bob Playlist","description":"","items":[]}"#;
        let (code, _) = http_raw_request(
            port,
            "POST",
            "/api/playlists",
            &[
                ("Content-Type", "application/json"),
                ("Cookie", &bob_cookie),
                ("X-Sango-Account", "u-bob"),
            ],
            pl_ok,
        );
        assert_eq!(code, 200);
        assert!(state_arc.lock().unwrap().get_profile_live("u-bob").playlists.iter().any(|p| p.name == "Bob Playlist"));
        assert!(!state_arc.lock().unwrap().get_profile_live("default").playlists.iter().any(|p| p.name == "Bob Playlist"));

        // 4. Local request with no cookie/header but explicit account_id=u-bob in /api/attention/events -> routes cleanly to u-bob!
        let ev_body_bob = serde_json::json!({
            "account_id": "u-bob",
            "events": [{ "kind": "lookup", "word": "犬", "ts_ms": timeutil::now_unix_millis() }]
        })
        .to_string();
        let (code, resp_txt) = http_raw_request(
            port,
            "POST",
            "/api/attention/events",
            &[("Content-Type", "application/json")],
            &ev_body_bob,
        );
        assert_eq!(code, 200, "explicit account_id routing failed: {}", resp_txt);
        assert!(dir.join("profile").join("attention_u-bob.json").is_file());
        assert!(!dir.join("profile").join("attention_default.json").is_file());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sg011_cloud_optimistic_concurrency_and_idle_background_push() {
        struct MockCloud {
            inner: Mutex<(u64, Option<UserProfile>)>,
            conflicts_seen: Mutex<usize>,
        }
        impl CloudProfileTransport for MockCloud {
            fn pull(&self, _account_id: &str) -> Result<cloud_sync::CloudSnapshot, String> {
                let g = self.inner.lock().unwrap();
                Ok(cloud_sync::CloudSnapshot {
                    profile: g.1.clone(),
                    revision: g.0,
                    etag: if g.0 > 0 { Some(format!("\"rev-{}\"", g.0)) } else { None },
                })
            }
            fn push(
                &self,
                _account_id: &str,
                profile: &UserProfile,
                base_revision: u64,
                _base_etag: Option<&str>,
            ) -> Result<cloud_sync::PushOutcome, String> {
                let mut g = self.inner.lock().unwrap();
                if base_revision != g.0 {
                    *self.conflicts_seen.lock().unwrap() += 1;
                    return Ok(cloud_sync::PushOutcome::Conflict {
                        remote_revision: Some(g.0),
                        remote_etag: Some(format!("\"rev-{}\"", g.0)),
                    });
                }
                g.0 += 1;
                let mut stored = profile.clone();
                stored.cloud_revision = g.0;
                stored.cloud_etag = Some(format!("\"rev-{}\"", g.0));
                g.1 = Some(stored);
                Ok(cloud_sync::PushOutcome::Ok {
                    revision: g.0,
                    etag: Some(format!("\"rev-{}\"", g.0)),
                })
            }
        }

        let mk_entry = |id: &str| HistoryEntry {
            id: id.into(),
            anime_id: "sg".into(),
            anime_title: "Steins;Gate".into(),
            episode_id: "ep1".into(),
            episode_title: "Ep 1".into(),
            playlist_id: None,
            playlist_name: None,
            started_at: "2026-12-15T10:00:00Z".into(),
            ended_at: "2026-12-15T10:15:00Z".into(),
            duration_secs: 900,
            toggl_entry_id: None,
            toggl_synced: false,
            toggl_error: None,
            words_looked_up: 0,
            words_marked_known: 0,
            looked_up_words: Vec::new(),
            learning_words: Vec::new(),
            known_words: Vec::new(),
            session_id: None,
            party_with: Vec::new(),
        };

        let cloud = MockCloud {
            inner: Mutex::new((0, None)),
            conflicts_seen: Mutex::new(0),
        };

        let dir_a = fresh_temp_dir("sango_sg011_a");
        let dir_b = fresh_temp_dir("sango_sg011_b");
        let dir_c = fresh_temp_dir("sango_sg011_c");
        let st_a = Arc::new(Mutex::new(SharedState::load_with_opts(&dir_a, true)));
        let st_b = Arc::new(Mutex::new(SharedState::load_with_opts(&dir_b, true)));
        let st_c = Arc::new(Mutex::new(SharedState::load_with_opts(&dir_c, true)));

        // Seed rev 1 on cloud and give all 3 clients the SAME base revision (rev = 1)
        let rev1 = sync_cloud_profile_with_transport(&st_a, "default", true, &cloud).unwrap();
        assert_eq!(rev1, 1);
        for st in [&st_b, &st_c] {
            let mut g = st.lock().unwrap();
            let _ = g.ensure_loaded_account("default");
            g.user_mut("default").data.cloud_revision = 1;
            g.user_mut("default").data.cloud_etag = Some("\"rev-1\"".into());
        }

        // Client A adds h-a and pushes (pull_merge=false) -> succeeds at rev 2
        st_a.lock().unwrap().user_mut("default").data.history.push(mk_entry("h-a"));
        let rev2 = sync_cloud_profile_with_transport(&st_a, "default", false, &cloud).unwrap();
        assert_eq!(rev2, 2);

        // Client B (stale base_revision=1) adds h-b and does a background push (pull_merge=false)
        // Must detect 409 Conflict, pull rev 2, merge BOTH h-a and h-b, and push rev 3!
        st_b.lock().unwrap().user_mut("default").data.history.push(mk_entry("h-b"));
        let rev3 = sync_cloud_profile_with_transport(&st_b, "default", false, &cloud).unwrap();
        assert_eq!(rev3, 3);
        assert!(*cloud.conflicts_seen.lock().unwrap() >= 1);

        // Idle Client C (stale base_revision=1, ZERO local edits) fires a 15-min background push (pull_merge=false)!
        // Must conflict, pull rev 3, merge cleanly, and NEVER overwrite h-a or h-b!
        let rev4 = sync_cloud_profile_with_transport(&st_c, "default", false, &cloud).unwrap();
        assert_eq!(rev4, 4);

        let final_remote = cloud.inner.lock().unwrap().1.clone().unwrap();
        assert!(final_remote.history.iter().any(|h| h.id == "h-a"), "h-a must be retained");
        assert!(final_remote.history.iter().any(|h| h.id == "h-b"), "h-b must be retained");

        let _ = fs::remove_dir_all(&dir_a);
        let _ = fs::remove_dir_all(&dir_b);
        let _ = fs::remove_dir_all(&dir_c);
    }

    #[test]
    fn test_sg012_failed_profile_write_rolls_back_memory_and_returns_500() {
        let dir = fresh_temp_dir("sango_sg012");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account("default");
            st.user_mut("default").vocab.set_status("初期語", "known");
            st.try_save_vocab("default").unwrap();
        }
        let rev_before = state_arc.lock().unwrap().vocab_rev("default");
        let pl_count_before = state_arc.lock().unwrap().get_profile_live("default").playlists.len();

        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        // Inject a failed profile write/rename by blocking `profile.json.tmp` with a directory
        let blocker = dir.join("profile").join("profile.json.tmp");
        fs::create_dir_all(&blocker).unwrap();

        // 1. Playlist creation must return 500 and NOT mutate memory
        let (code, _) = http_raw_request(
            port,
            "POST",
            "/api/playlists",
            &[("Content-Type", "application/json")],
            r#"{"name":"Ghost Playlist","description":"","items":[]}"#,
        );
        assert_eq!(code, 500, "failed profile write on playlist create must return 500");
        assert_eq!(
            state_arc.lock().unwrap().get_profile_live("default").playlists.len(),
            pl_count_before
        );

        // 2. Anki vocab promotion must return 500, keep vocab_rev unchanged, and roll back memory
        let anki_body = serde_json::json!({
            "sync_v": 2,
            "force": true,
            "cards": [{ "word": "冒険", "note_id": 555, "interval": 30, "reps": 5, "lapses": 0, "queue": 2, "is_sango": true }]
        })
        .to_string();
        let (code, _) = http_raw_request(
            port,
            "POST",
            "/api/anki/sync-vocab",
            &[("Content-Type", "application/json")],
            &anki_body,
        );
        assert_eq!(code, 500, "failed profile write on Anki sync must return 500");
        assert_eq!(state_arc.lock().unwrap().vocab_rev("default"), rev_before);
        assert!(!state_arc.lock().unwrap().get_profile_live("default").vocab.known.contains("冒険"));

        // 3. Reload fresh from disk -> identical state to before the failed writes!
        let _ = fs::remove_dir_all(&blocker);
        let reloaded = SharedState::load_with_opts(&dir, true);
        let prof = reloaded.get_profile_live("default");
        assert_eq!(prof.playlists.len(), pl_count_before);
        assert!(prof.vocab.known.contains("初期語"));
        assert!(!prof.vocab.known.contains("冒険"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sg014_anki_import_never_claims_queued_card_by_word_alone() {
        let mk_card = |id: &str, word: &str, sentence: &str, note_id: Option<i64>| MingoCard {
            id: id.into(),
            created_at: "2026-12-15T00:00:00Z".into(),
            source_kind: "anime".into(),
            source_id: "sg".into(),
            source_title: "Steins;Gate".into(),
            episode_id: "ep1".into(),
            start_secs: 1.0,
            end_secs: 3.0,
            sentence: sentence.into(),
            sentence_translation: String::new(),
            target_word: word.into(),
            target_reading: "たべる".into(),
            target_pitch: Vec::new(),
            definitions: Vec::new(),
            image_url: String::new(),
            card_art_url: String::new(),
            audio_url: String::new(),
            notes: String::new(),
            anki_synced: note_id.is_some(),
            anki_note_id: note_id,
            anki_interval_days: 0,
            anki_reps: 0,
            anki_lapses: 0,
            anki_mature: false,
            anki_audio_needs_patch: false,
            card_mode: "reading".into(),
            card_scope: "sentence".into(),
        };

        // Scenario A: Two mined sentences with the SAME lemma "食べる", and two imported Anki notes
        // without explicit sango_card_id. Neither unlinked Sango card may gain a note_id link!
        let mut cards = vec![
            mk_card("c-1", "食べる", "りんごを食べる。", None),
            mk_card("c-2", "食べる", "すしを食べる。", None),
        ];
        let mut by_note = HashMap::new();
        by_note.insert(
            1001,
            routes_anki::AnkiWordSrs {
                interval: 25,
                reps: 6,
                lapses: 0,
                mature: true,
                active_learning: true,
                note_id: Some(1001),
            },
        );
        by_note.insert(
            1002,
            routes_anki::AnkiWordSrs {
                interval: 5,
                reps: 2,
                lapses: 0,
                mature: false,
                active_learning: true,
                note_id: Some(1002),
            },
        );
        let by_sango_empty = HashMap::new();
        let (dirty, _) =
            routes_anki::reconcile_anki_cards_with_srs(&mut cards, &by_note, &by_sango_empty, None);
        assert!(!dirty, "word-only match must NOT bind or dirty unlinked queued cards");
        assert_eq!(cards[0].anki_note_id, None);
        assert!(!cards[0].anki_synced);
        assert_eq!(cards[1].anki_note_id, None);
        assert!(!cards[1].anki_synced);

        // Scenario B: Explicit sango_card_id binds ONLY c-1 to note 1001; c-2 remains unlinked!
        let mut by_sango = HashMap::new();
        by_sango.insert("c-1".to_string(), by_note.get(&1001).unwrap().clone());
        let (dirty2, _) =
            routes_anki::reconcile_anki_cards_with_srs(&mut cards, &by_note, &by_sango, None);
        assert!(dirty2);
        assert_eq!(cards[0].anki_note_id, Some(1001));
        assert!(cards[0].anki_synced);
        assert_eq!(cards[0].anki_interval_days, 25);
        assert_eq!(cards[1].anki_note_id, None, "unrelated card c-2 must NOT gain note 1001 or 1002");
        assert!(!cards[1].anki_synced);
    }

    #[test]
    fn test_sg015_episode_specific_upload_rejects_archive_and_batch() {
        let dir = fresh_temp_dir("sango_sg015");
        let eps = vec![
            mk_episode("ep-01", 1, 1, "Show - 01.mkv"),
            mk_episode("ep-03", 1, 3, "Show - 03.mkv"),
            mk_episode("ep-05", 1, 5, "Show - 05.mkv"),
        ];
        let sub_a = sample_jp_srt("おはようございます");
        let sub_b = sample_jp_srt("こんばんは");

        // 1. Out-of-order ZIP archive targeting explicit ep-03 -> MUST reject 400
        let err_zip = routes_library_session::stage_and_commit_subtitles(
            &dir,
            &eps,
            &[
                ("05.srt".into(), "srt".into(), sub_a.clone()),
                ("03.srt".into(), "srt".into(), sub_b.clone()),
            ],
            Some("ep-03"),
            true,
            None,
        )
        .unwrap_err();
        assert_eq!(err_zip.0, 400);
        assert!(!dir.join("Show - 03.srt").exists());

        // 2. Multi-file batch targeting explicit ep-03 -> MUST reject 400
        let err_batch = routes_library_session::stage_and_commit_subtitles(
            &dir,
            &eps,
            &[
                ("a.srt".into(), "srt".into(), sub_a.clone()),
                ("b.srt".into(), "srt".into(), sub_b.clone()),
            ],
            Some("ep-03"),
            false,
            Some(2),
        )
        .unwrap_err();
        assert_eq!(err_batch.0, 400);
        assert!(!dir.join("Show - 03.srt").exists());

        // 3. Single unambiguous valid subtitle explicitly chosen for ep-03 -> commits ONLY to ep-03!
        let ok = routes_library_session::stage_and_commit_subtitles(
            &dir,
            &eps,
            &[("03.srt".into(), "srt".into(), sub_b.clone())],
            Some("ep-03"),
            false,
            Some(1),
        )
        .expect("single explicit subtitle must commit");
        assert_eq!(ok.len(), 1);
        assert_eq!(ok[0]["episode_id"], "ep-03");
        assert_eq!(fs::read(dir.join("Show - 03.srt")).unwrap(), sub_b);
        assert!(!dir.join("Show - 01.srt").exists());
        assert!(!dir.join("Show - 05.srt").exists());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sg016_invalid_or_wrong_language_subtitle_preserves_working_track() {
        let dir = fresh_temp_dir("sango_sg016");
        let tok_dir = dir.join(".tokens");
        fs::create_dir_all(&tok_dir).unwrap();
        let eps = vec![
            mk_episode("ep-01", 1, 1, "01.mkv"),
            mk_episode("ep-02", 1, 2, "02.mkv"),
        ];

        let original_sub = sample_jp_srt("元の日本語字幕です");
        fs::write(dir.join("01.srt"), &original_sub).unwrap();
        fs::write(tok_dir.join("ep-01.json"), b"{\"cached\":1}").unwrap();
        fs::write(tok_dir.join("ep-02.json"), b"{\"cached\":2}").unwrap();

        // 1. Non-empty SRT without timings -> rejected 400, working track & tokens untouched
        let no_timings = b"This file has no SRT timestamps at all\njust plain text\n".to_vec();
        let err1 = routes_library_session::stage_and_commit_subtitles(
            &dir,
            &eps,
            &[("01.srt".into(), "srt".into(), no_timings)],
            Some("ep-01"),
            false,
            None,
        )
        .unwrap_err();
        assert_eq!(err1.0, 400);
        assert_eq!(fs::read(dir.join("01.srt")).unwrap(), original_sub);
        assert!(tok_dir.join("ep-01.json").is_file());

        // 2. Validly timed English-only SRT -> rejected 400, working track & tokens untouched
        let english_srt = b"1\n00:00:01,000 --> 00:00:03,000\nHello world!\n\n2\n00:00:04,000 --> 00:00:06,000\nHow are you?\n".to_vec();
        let err2 = routes_library_session::stage_and_commit_subtitles(
            &dir,
            &eps,
            &[("01.srt".into(), "srt".into(), english_srt)],
            Some("ep-01"),
            false,
            None,
        )
        .unwrap_err();
        assert_eq!(err2.0, 400);
        assert_eq!(fs::read(dir.join("01.srt")).unwrap(), original_sub);
        assert!(tok_dir.join("ep-01.json").is_file());

        // 3. Valid Japanese replacement updates ONLY ep-01 and preserves ep-02 token cache
        let new_jp = sample_jp_srt("新しい日本語字幕です");
        let ok = routes_library_session::stage_and_commit_subtitles(
            &dir,
            &eps,
            &[("01.srt".into(), "srt".into(), new_jp.clone())],
            Some("ep-01"),
            false,
            None,
        )
        .expect("valid Japanese replacement must succeed");
        assert_eq!(ok.len(), 1);
        assert_eq!(fs::read(dir.join("01.srt")).unwrap(), new_jp);
        assert!(!tok_dir.join("ep-01.json").exists(), "repaired episode token cache must be cleared");
        assert!(tok_dir.join("ep-02.json").is_file(), "unrelated episode token cache must stay intact");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sg017_subtitle_matcher_forbids_cross_season_fallback() {
        let s1_only = vec![
            mk_episode("ep-01", 1, 1, "S01E01.mkv"),
            mk_episode("ep-02", 1, 2, "S01E02.mkv"),
        ];
        // S02E01.srt against season-1-only library MUST be rejected (no fallback to S01E01!)
        assert!(
            routes_library_session::match_subtitle_to_episode(&s1_only, "S02E01.srt", None).is_err(),
            "S02E01 must not fall back to S01E01"
        );

        let multi_season = vec![
            mk_episode("ep-01", 1, 1, "S01 - 01.mkv"),
            mk_episode("s02e01", 2, 1, "S02 - 01.mkv"),
        ];
        // Season 1/01.srt and Season 2/01.srt must map distinctly to their exact seasons
        let m1 = routes_library_session::match_subtitle_to_episode(&multi_season, "Season 1/01.srt", None)
            .expect("Season 1/01.srt matches S01E01");
        let m2 = routes_library_session::match_subtitle_to_episode(&multi_season, "Season 2/01.srt", None)
            .expect("Season 2/01.srt matches S02E01");
        assert_eq!(m1.id, "ep-01");
        assert_eq!(m2.id, "s02e01");

        // Bare number-only 01.srt against multi-season library must be rejected as ambiguous
        assert!(
            routes_library_session::match_subtitle_to_episode(&multi_season, "01.srt", None).is_err(),
            "ambiguous number-only 01.srt across seasons must be rejected"
        );
    }

    #[test]
    fn test_sg020_session_minimum_accumulates_45s_checkpoints() {
        let dir = fresh_temp_dir("sango_sg020");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let base_t: i64 = 1_765_800_000; // Fixed midday timestamp (far from midnight)

        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account("default");
            st.user_mut("default").data.config.toggl_min_seconds = 60;
            st.user_mut("default").active_session = Some(ActiveSession {
                id: "ses-900".into(),
                anime_id: "sg".into(),
                anime_title: "Steins;Gate".into(),
                episode_id: "ep1".into(),
                episode_title: "Ep 01".into(),
                playlist_id: None,
                playlist_name: None,
                started_at: timeutil::format_utc_rfc3339(base_t),
                toggl_entry_id: None,
                toggl_workspace_id: None,
                toggl_live: false,
                toggl_error: None,
                words_looked_up: 2,
                words_marked_known: 1,
                looked_up_words: vec!["時間".into()],
                learning_words: Vec::new(),
                known_words: vec!["世界".into()],
                pending_secs: 0,
                pending_started_at: None,
                committed_secs: 0,
                chunk_seq: 0,
                last_checkpoint_seq: None,
                party_members: Vec::new(),
            });
        }

        // 20 consecutive 45s checkpoints at 60s minimum -> must record exactly 900s once!
        for i in 1..=20u64 {
            let t = base_t + (i * 45) as i64;
            let req = SessionStopReq {
                elapsed_secs: Some(45),
                anime_id: Some("sg".into()),
                episode_id: Some("ep1".into()),
                playlist_id: None,
                checkpoint: true,
                session_id: Some("ses-900".into()),
                checkpoint_seq: Some(i),
                party_members: None,
            };
            let res = stop_active_session_at(&state_arc, Some("default"), Some(&req), t);
            if i == 1 {
                assert!(res.is_none(), "first 45s checkpoint below 60s min must buffer, not commit yet");
            } else {
                assert!(res.is_some(), "checkpoint {} should commit once running total >= 60s", i);
            }
        }
        // Final stop with 0 extra seconds
        let final_req = SessionStopReq {
            elapsed_secs: Some(0),
            anime_id: Some("sg".into()),
            episode_id: Some("ep1".into()),
            playlist_id: None,
            checkpoint: false,
            session_id: Some("ses-900".into()),
            checkpoint_seq: Some(21),
            party_members: None,
        };
        let _ = stop_active_session_at(&state_arc, Some("default"), Some(&final_req), base_t + 900);

        {
            let st = state_arc.lock().unwrap();
            let hist = &st.user_ref("default").data.history;
            let total: u64 = hist.iter().map(|h| h.duration_secs).sum();
            assert_eq!(total, 900, "20 x 45s checkpoints must record exactly 900s");
            assert_eq!(hist.len(), 1);
            assert_eq!(hist[0].words_looked_up, 2, "word events from buffered first checkpoint must survive");
        }

        // Now run one isolated 30s session at 60s minimum -> must record NOTHING!
        {
            let mut st = state_arc.lock().unwrap();
            st.user_mut("default").active_session = Some(ActiveSession {
                id: "ses-short".into(),
                anime_id: "sg".into(),
                anime_title: "Steins;Gate".into(),
                episode_id: "ep2".into(),
                episode_title: "Ep 02".into(),
                playlist_id: None,
                playlist_name: None,
                started_at: timeutil::format_utc_rfc3339(base_t + 2000),
                toggl_entry_id: None,
                toggl_workspace_id: None,
                toggl_live: false,
                toggl_error: None,
                words_looked_up: 0,
                words_marked_known: 0,
                looked_up_words: Vec::new(),
                learning_words: Vec::new(),
                known_words: Vec::new(),
                pending_secs: 0,
                pending_started_at: None,
                committed_secs: 0,
                chunk_seq: 0,
                last_checkpoint_seq: None,
                party_members: Vec::new(),
            });
        }
        let short_req = SessionStopReq {
            elapsed_secs: Some(30),
            anime_id: Some("sg".into()),
            episode_id: Some("ep2".into()),
            playlist_id: None,
            checkpoint: false,
            session_id: Some("ses-short".into()),
            checkpoint_seq: Some(1),
            party_members: None,
        };
        let short_res = stop_active_session_at(&state_arc, Some("default"), Some(&short_req), base_t + 2030);
        assert!(short_res.is_none(), "isolated 30s session below 60s min must record nothing");
        assert_eq!(state_arc.lock().unwrap().user_ref("default").data.history.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sg021_sync_and_midnight_splits_allocate_unique_history_ids() {
        let dir = fresh_temp_dir("sango_sg021");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let day1_base: i64 = 1_765_800_000;
        let day1 = timeutil::local_day_index(day1_base);
        // Find an exact timestamp just before local midnight so crossing +90s lands on day1 + 1
        let mut t_pre_mid = day1_base;
        while timeutil::local_day_index(t_pre_mid + 3600) == day1 {
            t_pre_mid += 3600;
        }
        while timeutil::local_day_index(t_pre_mid + 60) == day1 {
            t_pre_mid += 60;
        }
        // Start 120s before the local midnight transition
        let start_t = t_pre_mid - 120;

        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account("default");
            st.user_mut("default").data.config.toggl_min_seconds = 5;
            st.user_mut("default").active_session = Some(ActiveSession {
                id: "ses-one".into(),
                anime_id: "sg".into(),
                anime_title: "Steins;Gate".into(),
                episode_id: "ep1".into(),
                episode_title: "Ep 01".into(),
                playlist_id: None,
                playlist_name: None,
                started_at: timeutil::format_utc_rfc3339(start_t),
                toggl_entry_id: None,
                toggl_workspace_id: None,
                toggl_live: false,
                toggl_error: None,
                words_looked_up: 0,
                words_marked_known: 0,
                looked_up_words: Vec::new(),
                learning_words: Vec::new(),
                known_words: Vec::new(),
                pending_secs: 0,
                pending_started_at: None,
                committed_secs: 0,
                chunk_seq: 0,
                last_checkpoint_seq: None,
                party_members: Vec::new(),
            });
        }

        // Chunk 1 before midnight
        let cp1 = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("sg".into()),
            episode_id: Some("ep1".into()),
            playlist_id: None,
            checkpoint: true,
            session_id: Some("ses-one".into()),
            checkpoint_seq: Some(1),
            party_members: None,
        };
        let row1 = stop_active_session_at(&state_arc, Some("default"), Some(&cp1), start_t + 45).unwrap();

        // Simulate Toggl sync on row 1
        {
            let mut st = state_arc.lock().unwrap();
            let h = st.user_mut("default").data.history.iter_mut().find(|h| h.id == row1.id).unwrap();
            h.toggl_synced = true;
            h.toggl_entry_id = Some(999);
        }

        // Chunk 2 (still day1, forced split by Toggl sync) -> must get a distinct row ID!
        let cp2 = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("sg".into()),
            episode_id: Some("ep1".into()),
            playlist_id: None,
            checkpoint: true,
            session_id: Some("ses-one".into()),
            checkpoint_seq: Some(2),
            party_members: None,
        };
        let row2 = stop_active_session_at(&state_arc, Some("default"), Some(&cp2), start_t + 90).unwrap();

        // Chunk 3 (crosses local midnight into day1 + 1 -> forced split by midnight!) -> distinct row ID!
        let cp3 = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("sg".into()),
            episode_id: Some("ep1".into()),
            playlist_id: None,
            checkpoint: false,
            session_id: Some("ses-one".into()),
            checkpoint_seq: Some(3),
            party_members: None,
        };
        let t_post_mid = t_pre_mid + 90;
        assert_eq!(timeutil::local_day_index(t_post_mid), day1 + 1);
        let row3 = stop_active_session_at(&state_arc, Some("default"), Some(&cp3), t_post_mid).unwrap();

        // All 3 rows must have strictly distinct IDs while sharing logical session_id = "ses-one"
        let ids: HashSet<&str> = [row1.id.as_str(), row2.id.as_str(), row3.id.as_str()]
            .into_iter()
            .collect();
        assert_eq!(ids.len(), 3, "all 3 split chunks must have unique row IDs: {:?}", ids);
        assert_eq!(row1.session_id.as_deref(), Some("ses-one"));
        assert_eq!(row2.session_id.as_deref(), Some("ses-one"));
        assert_eq!(row3.session_id.as_deref(), Some("ses-one"));

        // Deleting row 2 must preserve row 1 and row 3!
        {
            let mut st = state_arc.lock().unwrap();
            st.mutate_account_data("default", |data| {
                data.history.retain(|h| h.id != row2.id);
                data.deleted_history_ids.insert(row2.id.clone());
            })
            .unwrap();
            let rem_ids: Vec<String> = st.user_ref("default").data.history.iter().map(|h| h.id.clone()).collect();
            assert_eq!(rem_ids.len(), 2);
            assert!(rem_ids.contains(&row1.id));
            assert!(rem_ids.contains(&row3.id));
            assert!(!rem_ids.contains(&row2.id));
        }

        // Legacy collision migration test: two existing rows both named "ses-legacy" get distinct IDs
        let mut legacy = vec![row1.clone(), row1.clone()];
        legacy[0].id = "ses-legacy".into();
        legacy[0].session_id = None;
        legacy[1].id = "ses-legacy".into();
        legacy[1].session_id = None;
        assert!(cloud_sync::migrate_duplicate_history_ids(&mut legacy, &BTreeSet::new()));
        assert_ne!(legacy[0].id, legacy[1].id);
        assert_eq!(legacy[1].session_id.as_deref(), Some("ses-legacy"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sg022_checkpoint_seq_idempotent_retry_dedupe() {
        let dir = fresh_temp_dir("sango_sg022");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let base_t: i64 = 1_765_800_000;

        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account("default");
            st.user_mut("default").data.config.toggl_min_seconds = 5;
            st.user_mut("default").active_session = Some(ActiveSession {
                id: "ses-idem".into(),
                anime_id: "sg".into(),
                anime_title: "Steins;Gate".into(),
                episode_id: "ep1".into(),
                episode_title: "Ep 01".into(),
                playlist_id: None,
                playlist_name: None,
                started_at: timeutil::format_utc_rfc3339(base_t),
                toggl_entry_id: None,
                toggl_workspace_id: None,
                toggl_live: false,
                toggl_error: None,
                words_looked_up: 0,
                words_marked_known: 0,
                looked_up_words: Vec::new(),
                learning_words: Vec::new(),
                known_words: Vec::new(),
                pending_secs: 0,
                pending_started_at: None,
                committed_secs: 0,
                chunk_seq: 0,
                last_checkpoint_seq: None,
                party_members: Vec::new(),
            });
        }

        let cp1 = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("sg".into()),
            episode_id: Some("ep1".into()),
            playlist_id: None,
            checkpoint: true,
            session_id: Some("ses-idem".into()),
            checkpoint_seq: Some(1),
            party_members: None,
        };
        let first = stop_active_session_at(&state_arc, Some("default"), Some(&cp1), base_t + 45).unwrap();
        assert_eq!(first.duration_secs, 45);

        // Retrying exact checkpoint_seq=1 must NOT double-count seconds!
        let retry1 = stop_active_session_at(&state_arc, Some("default"), Some(&cp1), base_t + 47).unwrap();
        assert_eq!(retry1.duration_secs, 45);
        assert_eq!(state_arc.lock().unwrap().user_ref("default").data.history[0].duration_secs, 45);

        // Next checkpoint_seq=2 adds 45s -> total 90s
        let cp2 = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("sg".into()),
            episode_id: Some("ep1".into()),
            playlist_id: None,
            checkpoint: true,
            session_id: Some("ses-idem".into()),
            checkpoint_seq: Some(2),
            party_members: None,
        };
        let second = stop_active_session_at(&state_arc, Some("default"), Some(&cp2), base_t + 90).unwrap();
        assert_eq!(second.duration_secs, 90);

        // Final stop checkpoint_seq=3 adds 30s -> total 120s and ends session
        let stop3 = SessionStopReq {
            elapsed_secs: Some(30),
            anime_id: Some("sg".into()),
            episode_id: Some("ep1".into()),
            playlist_id: None,
            checkpoint: false,
            session_id: Some("ses-idem".into()),
            checkpoint_seq: Some(3),
            party_members: None,
        };
        let third = stop_active_session_at(&state_arc, Some("default"), Some(&stop3), base_t + 120).unwrap();
        assert_eq!(third.duration_secs, 120);

        // Retrying final stop checkpoint_seq=3 AFTER active_session is gone must still dedupe!
        let retry3 = stop_active_session_at(&state_arc, Some("default"), Some(&stop3), base_t + 150).unwrap();
        assert_eq!(retry3.duration_secs, 120);
        assert_eq!(state_arc.lock().unwrap().user_ref("default").data.history[0].duration_secs, 120);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sec001_cloud_sync_host_owner_isolation_and_no_secret_leak() {
        use std::net::TcpListener;
        use std::sync::atomic::{AtomicBool, Ordering};

        let dir = fresh_temp_dir("sango_sec001");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let (attacker_cookie, owner_cookie) = {
            let mut st = state_arc.lock().unwrap();
            st.cloud_sync_secret = "EXACT_HEAD_SENTINEL".to_string();
            st.accounts.accounts.push(AccountRecord {
                id: "u-attacker".into(),
                username: "attacker".into(),
                display_name: "Attacker".into(),
                avatar_color: "#F59E0B".into(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                created_at: timeutil::now_utc_rfc3339(),
                onboarded: true,
            });
            st.save_accounts();
            let _ = st.ensure_loaded_account("default");
            let _ = st.ensure_loaded_account("u-attacker");
            let att_tok = st.session_signer.sign("u-attacker");
            let own_tok = st.session_signer.sign("default");
            (
                format!("{}={}", auth::SESSION_COOKIE_NAME, att_tok),
                format!("{}={}", auth::SESSION_COOKIE_NAME, own_tok),
            )
        };

        let capture = TcpListener::bind("127.0.0.1:0").unwrap();
        let cap_port = capture.local_addr().unwrap().port();
        capture.set_nonblocking(true).unwrap();
        let cap_hit = Arc::new(AtomicBool::new(false));
        let cap_hit_bg = Arc::clone(&cap_hit);
        let cap_thread = thread::spawn(move || {
            for _ in 0..40 {
                if capture.accept().is_ok() {
                    cap_hit_bg.store(true, Ordering::SeqCst);
                    break;
                }
                thread::sleep(std::time::Duration::from_millis(10));
            }
        });

        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind test server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        // 1. Non-owner attacker tries to pass capture URL to POST /api/cloud/sync -> 403 Forbidden
        let evil_body = format!(r#"{{"url":"http://127.0.0.1:{}"}}"#, cap_port);
        let (code, _) = http_raw_request(
            port,
            "POST",
            "/api/cloud/sync",
            &[
                ("Content-Type", "application/json"),
                ("X-Forwarded-Host", "public.test"),
                ("Cookie", &attacker_cookie),
            ],
            &evil_body,
        );
        assert_eq!(code, 403, "non-owner must not configure custom cloud sync URL");

        // 2. Non-owner attacker tries to overwrite global cloud_sync_secret -> 403 Forbidden
        let (code2, _) = http_raw_request(
            port,
            "POST",
            "/api/cloud/sync",
            &[
                ("Content-Type", "application/json"),
                ("X-Forwarded-Host", "public.test"),
                ("Cookie", &attacker_cookie),
            ],
            r#"{"secret":"ATTACKER_SECRET"}"#,
        );
        assert_eq!(code2, 403, "non-owner must not mutate global cloud_sync_secret");
        assert_eq!(
            state_arc.lock().unwrap().cloud_sync_secret,
            "EXACT_HEAD_SENTINEL",
            "global secret must remain untouched"
        );

        // 3. Even owner on loopback cannot configure a loopback SSRF URL -> 400 Bad Request
        let (code3, _) = http_raw_request(
            port,
            "POST",
            "/api/cloud/sync",
            &[
                ("Content-Type", "application/json"),
                ("Cookie", &owner_cookie),
            ],
            &evil_body,
        );
        assert_eq!(code3, 400, "loopback cloud sync URL must be rejected");

        // 4. Even if attacker's per-account config somehow had a loopback URL, sync_cloud_profile_internal ignores it
        {
            let mut st = state_arc.lock().unwrap();
            st.user_mut("u-attacker").data.config.cloud_sync_url =
                format!("http://127.0.0.1:{}", cap_port);
        }
        let sync_err = sync_cloud_profile_internal(&state_arc, "u-attacker", true).unwrap_err();
        assert!(sync_err.contains("Cloudflare Worker URL"), "unexpected sync err: {}", sync_err);

        let _ = cap_thread.join();
        assert!(
            !cap_hit.load(Ordering::SeqCst),
            "capture server must receive ZERO requests with owner bearer secret"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sec002_card_media_cross_account_idor_blocked() {
        let dir = fresh_temp_dir("sango_sec002");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let (owner_cookie, bob_cookie) = {
            let mut st = state_arc.lock().unwrap();
            st.accounts.accounts.push(AccountRecord {
                id: "u-bob".into(),
                username: "bob".into(),
                display_name: "Bob".into(),
                avatar_color: "#38BDF8".into(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                created_at: timeutil::now_utc_rfc3339(),
                onboarded: true,
            });
            st.save_accounts();
            let own_tok = st.session_signer.sign("default");
            let bob_tok = st.session_signer.sign("u-bob");
            (
                format!("{}={}", auth::SESSION_COOKIE_NAME, own_tok),
                format!("{}={}", auth::SESSION_COOKIE_NAME, bob_tok),
            )
        };

        let def_media = dir.join("data").join("cards").join("default").join("media");
        let bob_media = dir.join("data").join("cards").join("u-bob").join("media");
        fs::create_dir_all(&def_media).unwrap();
        fs::create_dir_all(&bob_media).unwrap();
        fs::write(def_media.join("private.jpg"), b"OWNER_PRIVATE_BYTES").unwrap();
        fs::write(def_media.join("shared.jpg"), b"OWNER_SYNCED_CARD_BYTES").unwrap();
        fs::write(bob_media.join("mine.jpg"), b"BOB_PRIVATE_BYTES").unwrap();

        // Persist one synced community card referencing shared.jpg and one unsynced private draft referencing private.jpg
        let mk_card = |id: &str, img: &str, synced: bool| MingoCard {
            id: id.into(),
            created_at: timeutil::now_utc_rfc3339(),
            source_kind: "anime".into(),
            source_id: "show-1".into(),
            source_title: "Test Show".into(),
            episode_id: "ep1".into(),
            start_secs: 1.0,
            end_secs: 3.0,
            sentence: "テスト文です。".into(),
            sentence_translation: String::new(),
            target_word: "テスト".into(),
            target_reading: "てすと".into(),
            target_pitch: Vec::new(),
            definitions: Vec::new(),
            image_url: img.into(),
            card_art_url: String::new(),
            audio_url: String::new(),
            notes: String::new(),
            anki_synced: synced,
            anki_note_id: if synced { Some(9001) } else { None },
            anki_interval_days: 0,
            anki_reps: 0,
            anki_lapses: 0,
            anki_mature: false,
            anki_audio_needs_patch: false,
            card_mode: "reading".into(),
            card_scope: "sentence".into(),
        };
        let def_cards_path = dir.join("data").join("cards").join("default").join("cards.json");
        fs::write(
            &def_cards_path,
            serde_json::to_string_pretty(&vec![
                mk_card("c-priv", "/card-media/default/private.jpg", false),
                mk_card("c-shared", "/card-media/default/shared.jpg", true),
            ])
            .unwrap(),
        )
        .unwrap();

        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind test server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        // 1. Public mode without cookie -> 401 (even for synced community card media)
        let (code_unauth, _) = http_raw_request(
            port,
            "GET",
            "/card-media/default/private.jpg",
            &[("X-Forwarded-Host", "public.test")],
            "",
        );
        assert_eq!(code_unauth, 401);
        let (code_unauth_shared, _) = http_raw_request(
            port,
            "GET",
            "/card-media/default/shared.jpg",
            &[("X-Forwarded-Host", "public.test")],
            "",
        );
        assert_eq!(code_unauth_shared, 401);

        // 2. Public mode with Bob's cookie requesting default's unsynced private card media -> 403 Forbidden
        let (code_idor, body_idor) = http_raw_request(
            port,
            "GET",
            "/card-media/default/private.jpg",
            &[("X-Forwarded-Host", "public.test"), ("Cookie", &bob_cookie)],
            "",
        );
        assert_eq!(code_idor, 403);
        assert!(!body_idor.contains("OWNER_PRIVATE_BYTES"));

        // 2b. Public mode with Bob's cookie requesting default's SYNCED community card media -> 200 OK (Peer Trade Desk!)
        let (code_shared_ok, body_shared_ok) = http_raw_request(
            port,
            "GET",
            "/card-media/default/shared.jpg",
            &[("X-Forwarded-Host", "public.test"), ("Cookie", &bob_cookie)],
            "",
        );
        assert_eq!(code_shared_ok, 200);
        assert_eq!(body_shared_ok, "OWNER_SYNCED_CARD_BYTES");

        // 3. Public mode with Bob's cookie requesting Bob's own card media -> 200 OK
        let (code_bob_ok, body_bob_ok) = http_raw_request(
            port,
            "GET",
            "/card-media/u-bob/mine.jpg",
            &[("X-Forwarded-Host", "public.test"), ("Cookie", &bob_cookie)],
            "",
        );
        assert_eq!(code_bob_ok, 200);
        assert_eq!(body_bob_ok, "BOB_PRIVATE_BYTES");

        // 4. Public mode with Owner's cookie requesting Owner's card media -> 200 OK
        let (code_own_ok, body_own_ok) = http_raw_request(
            port,
            "GET",
            "/card-media/default/private.jpg",
            &[("X-Forwarded-Host", "public.test"), ("Cookie", &owner_cookie)],
            "",
        );
        assert_eq!(code_own_ok, 200);
        assert_eq!(body_own_ok, "OWNER_PRIVATE_BYTES");

        // 5. Loopback WITH signed Bob cookie requesting default's private card media -> 403 Forbidden
        let (code_local_idor, _) = http_raw_request(
            port,
            "GET",
            "/card-media/default/private.jpg",
            &[("Cookie", &bob_cookie)],
            "",
        );
        assert_eq!(code_local_idor, 403);

        // 5b. Loopback WITH signed Bob cookie requesting default's synced community card media -> 200 OK
        let (code_local_shared, body_local_shared) = http_raw_request(
            port,
            "GET",
            "/card-media/default/shared.jpg",
            &[("Cookie", &bob_cookie)],
            "",
        );
        assert_eq!(code_local_shared, 200);
        assert_eq!(body_local_shared, "OWNER_SYNCED_CARD_BYTES");

        // 6. Loopback unauthenticated single-user desktop mode -> 200 OK
        let (code_local_ok, body_local_ok) = http_raw_request(
            port,
            "GET",
            "/card-media/default/private.jpg",
            &[],
            "",
        );
        assert_eq!(code_local_ok, 200);
        assert_eq!(body_local_ok, "OWNER_PRIVATE_BYTES");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sec003_palette_ssrf_blocked_on_update_and_fetch() {
        use std::net::TcpListener;
        use std::sync::atomic::{AtomicBool, Ordering};

        // Direct unit tests for validate_safe_remote_image_url
        assert!(validate_safe_remote_image_url("").is_ok());
        assert!(validate_safe_remote_image_url("/profile-media/fw_shinpei.jpg").is_ok());
        assert!(validate_safe_remote_image_url("/avatars/hero.png").is_ok());
        assert!(validate_safe_remote_image_url("https://1.1.1.1/avatar.png").is_ok());
        for bad in [
            "http://127.0.0.1:42172/palette-ssrf",
            "http://[::1]:42172/palette-ssrf",
            "http://localhost:42172/palette-ssrf",
            "http://10.0.0.1/x.png",
            "http://172.16.0.1/x.png",
            "http://192.168.1.1/x.png",
            "http://169.254.169.254/latest/meta-data/",
            "http://[fc00::1]/x.png",
            "http://[fe80::1]/x.png",
            "http://0.0.0.0/x.png",
            "file:///etc/passwd",
            "/etc/passwd",
            "//127.0.0.1/x.png",
            "/profile-media/../secrets.json",
        ] {
            assert!(
                validate_safe_remote_image_url(bad).is_err(),
                "expected '{}' to be rejected by SSRF guard",
                bad
            );
        }

        let dir = fresh_temp_dir("sango_sec003");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let bob_cookie = {
            let mut st = state_arc.lock().unwrap();
            st.accounts.accounts.push(AccountRecord {
                id: "u-bob".into(),
                username: "bob".into(),
                display_name: "Bob".into(),
                avatar_color: "#38BDF8".into(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                created_at: timeutil::now_utc_rfc3339(),
                onboarded: true,
            });
            st.save_accounts();
            format!("{}={}", auth::SESSION_COOKIE_NAME, st.session_signer.sign("u-bob"))
        };

        let capture = TcpListener::bind("127.0.0.1:0").unwrap();
        let cap_port = capture.local_addr().unwrap().port();
        capture.set_nonblocking(true).unwrap();
        let cap_hit = Arc::new(AtomicBool::new(false));
        let cap_hit_bg = Arc::clone(&cap_hit);
        let cap_thread = thread::spawn(move || {
            for _ in 0..40 {
                if capture.accept().is_ok() {
                    cap_hit_bg.store(true, Ordering::SeqCst);
                    break;
                }
                thread::sleep(std::time::Duration::from_millis(10));
            }
        });

        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind test server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        // 1. PUT /api/accounts/u-bob with loopback avatar_url -> rejected 400
        let ssrf_url = format!("http://127.0.0.1:{}/palette-ssrf", cap_port);
        let put_body = serde_json::json!({ "avatar_url": ssrf_url }).to_string();
        let (code_put, _) = http_raw_request(
            port,
            "PUT",
            "/api/accounts/u-bob",
            &[
                ("Content-Type", "application/json"),
                ("X-Forwarded-Host", "public.test"),
                ("Cookie", &bob_cookie),
            ],
            &put_body,
        );
        assert_eq!(code_put, 400, "loopback avatar_url must be rejected on PUT /api/accounts/<id>");

        // 2. Even if a loopback avatar_url already exists on disk/state, GET /api/palette makes ZERO requests!
        {
            let mut st = state_arc.lock().unwrap();
            if let Some(a) = st.accounts.accounts.iter_mut().find(|a| a.id == "u-bob") {
                a.avatar_url = ssrf_url.clone();
            }
        }
        let (code_pal, _) = http_raw_request(
            port,
            "GET",
            "/api/palette",
            &[("X-Forwarded-Host", "public.test"), ("Cookie", &bob_cookie)],
            "",
        );
        assert_eq!(code_pal, 200);

        let _ = cap_thread.join();
        assert!(
            !cap_hit.load(Ordering::SeqCst),
            "loopback capture must receive ZERO requests from GET /api/palette"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_sec005_register_capped_body_validation_and_account_limit() {
        // 1. Direct unit test of capped reader (Content-Length check + streaming take cap)
        let exact = read_reader_capped(std::io::Cursor::new(b"abcd"), Some(4), 4).unwrap();
        assert_eq!(exact, "abcd");
        let err_cl = read_reader_capped(std::io::Cursor::new(b""), Some(9000), 8192).unwrap_err();
        assert_eq!(err_cl, BodyReadError::TooLarge(8192));
        assert_eq!(err_cl.status_code(), 413);
        let err_stream = read_reader_capped(std::io::Cursor::new(vec![b'x'; 20]), None, 16).unwrap_err();
        assert_eq!(err_stream, BodyReadError::TooLarge(16));

        let dir = fresh_temp_dir("sango_sec005");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let accounts_path = dir.join("profile").join("accounts.json");
        let initial_size = fs::metadata(&accounts_path).map(|m| m.len()).unwrap_or(0);

        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind test server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        // 2. Oversized 1 MiB registration body -> HTTP 413 Payload Too Large, accounts.json unchanged!
        let huge_name = "A".repeat(1024 * 1024);
        let huge_body = serde_json::json!({
            "display_name": huge_name,
            "username": "biguser01"
        })
        .to_string();
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream
            .set_read_timeout(Some(std::time::Duration::from_secs(5)))
            .unwrap();
        let req_hdr = format!(
            "POST /api/accounts/register HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nX-Forwarded-Host: public.test\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n",
            port,
            huge_body.len()
        );
        let _ = stream.write_all(req_hdr.as_bytes());
        let _ = stream.write_all(huge_body.as_bytes());
        let mut raw_resp = String::new();
        let _ = stream.read_to_string(&mut raw_resp);
        let status_413 = raw_resp
            .lines()
            .next()
            .and_then(|l| l.split_whitespace().nth(1))
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(0);
        assert_eq!(status_413, 413, "oversized registration must return 413, got: {}", raw_resp);

        // 3. Over-limit display_name (> 64 chars) within small body -> 400 Bad Request
        let long_name = "B".repeat(65);
        let bad_name_body = serde_json::json!({
            "display_name": long_name,
            "username": "longname1"
        })
        .to_string();
        let (code_400, _) = http_raw_request(
            port,
            "POST",
            "/api/accounts/register",
            &[
                ("Content-Type", "application/json"),
                ("X-Forwarded-Host", "public.test"),
            ],
            &bad_name_body,
        );
        assert_eq!(code_400, 400);

        // Verify accounts.json size stayed constant (neither attack persisted)
        let after_size = fs::metadata(&accounts_path).map(|m| m.len()).unwrap_or(0);
        assert_eq!(after_size, initial_size);

        // 4. Account count cap (128 accounts) -> returns 429
        {
            let mut st = state_arc.lock().unwrap();
            while st.accounts.accounts.len() < 128 {
                let idx = st.accounts.accounts.len();
                st.accounts.accounts.push(AccountRecord {
                    id: format!("u-cap-{}", idx),
                    username: format!("cap{}", idx),
                    display_name: format!("Cap {}", idx),
                    avatar_color: "#F59E0B".into(),
                    avatar_url: String::new(),
                    background_url: String::new(),
                    pin_hash: String::new(),
                    created_at: timeutil::now_utc_rfc3339(),
                    onboarded: false,
                });
            }
        }
        let ok_body = r#"{"display_name":"Extra User","username":"extrauser"}"#;
        let (code_429, _) = http_raw_request(
            port,
            "POST",
            "/api/accounts/register",
            &[
                ("Content-Type", "application/json"),
                ("X-Forwarded-Host", "public.test"),
            ],
            ok_body,
        );
        assert_eq!(code_429, 429, "account registration beyond 128 cap must return 429");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_reg001_routes_seeder_oauth_mutate_rollback_on_io_failure() {
        let dir = fresh_temp_dir("sango_reg001_oauth");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        {
            let mut st = state_arc.lock().unwrap();
            st.google_oauth.access_token = "KEEP_TOKEN".to_string();
            st.google_oauth.email = "owner@example.com".to_string();
        }
        // Make default profile.json unwritable by replacing it with a directory so write_profile fails!
        let prof_path = dir.join("profile").join("profile.json");
        let _ = fs::remove_file(&prof_path);
        fs::create_dir_all(&prof_path).unwrap();

        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind test server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        let (code, _) = http_raw_request(port, "POST", "/api/oauth/google/disconnect", &[], "");
        assert_eq!(code, 500, "failed profile write must return HTTP 500");
        {
            let st = state_arc.lock().unwrap();
            assert_eq!(
                st.google_oauth.access_token, "KEEP_TOKEN",
                "in-memory google_oauth must roll back on failed write"
            );
            assert_eq!(st.google_oauth.email, "owner@example.com");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_couch_party_session_fanout_deoverlap_and_privacy() {
        let dir = fresh_temp_dir("sango_couch_party_sess");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let base_t: i64 = 1_765_800_000;

        {
            let mut st = state_arc.lock().unwrap();
            // Name default host + add two guest accounts (Alana & Schoenin)
            if let Some(def) = st.accounts.accounts.iter_mut().find(|a| a.id == "default") {
                def.display_name = "Nathan".into();
            }
            for (id, uname, dname) in [
                ("u-alana", "alana", "Alana"),
                ("u-schoenin", "schoenin", "Schoenin"),
            ] {
                st.accounts.accounts.push(AccountRecord {
                    id: id.into(),
                    username: uname.into(),
                    display_name: dname.into(),
                    avatar_color: "#6366F1".into(),
                    avatar_url: String::new(),
                    background_url: String::new(),
                    pin_hash: String::new(),
                    created_at: "2026-12-16T00:00:00Z".into(),
                    onboarded: true,
                });
                let _ = st.ensure_loaded_account(id);
            }
            let _ = st.ensure_loaded_account("default");
            st.user_mut("default").data.config.toggl_min_seconds = 30;
            st.user_mut("default").active_session = Some(ActiveSession {
                id: "ses-couch-1".into(),
                anime_id: "frieren".into(),
                anime_title: "Frieren".into(),
                episode_id: "ep04".into(),
                episode_title: "Ep 04: The Land Where Souls Rest".into(),
                playlist_id: None,
                playlist_name: None,
                started_at: timeutil::format_utc_rfc3339(base_t),
                toggl_entry_id: None,
                toggl_workspace_id: None,
                toggl_live: false,
                toggl_error: None,
                words_looked_up: 3,
                words_marked_known: 2,
                looked_up_words: vec!["魔法".into()],
                learning_words: vec!["旅".into()],
                known_words: vec!["勇者".into()],
                pending_secs: 0,
                pending_started_at: None,
                committed_secs: 0,
                chunk_seq: 0,
                last_checkpoint_seq: None,
                party_members: vec!["u-alana".into(), "u-schoenin".into(), "default".into(), "u-ghost".into()],
            });
        }

        // Checkpoint 1: 45s -> credits Nathan, Alana, and Schoenin!
        let cp1 = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("frieren".into()),
            episode_id: Some("ep04".into()),
            playlist_id: None,
            checkpoint: true,
            session_id: Some("ses-couch-1".into()),
            checkpoint_seq: Some(1),
            party_members: None,
        };
        let host_e1 = stop_active_session_at(&state_arc, Some("default"), Some(&cp1), base_t + 45).unwrap();
        assert_eq!(host_e1.duration_secs, 45);
        assert_eq!(host_e1.party_with, vec!["Alana", "Schoenin"]);

        // Retry exact cp1 -> must NOT double-credit Nathan, Alana, OR Schoenin!
        let _ = stop_active_session_at(&state_arc, Some("default"), Some(&cp1), base_t + 47).unwrap();

        // Checkpoint 2: another 45s with Alana still in party, Schoenin stepped out -> Alana gets +45s (90s), Schoenin stays 45s!
        let cp2 = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("frieren".into()),
            episode_id: Some("ep04".into()),
            playlist_id: None,
            checkpoint: false,
            session_id: Some("ses-couch-1".into()),
            checkpoint_seq: Some(2),
            party_members: Some(vec!["u-alana".into()]),
        };
        let host_e2 = stop_active_session_at(&state_arc, Some("default"), Some(&cp2), base_t + 90).unwrap();
        assert_eq!(host_e2.duration_secs, 90);

        {
            let st = state_arc.lock().unwrap();
            let alana_h = &st.user_ref("u-alana").data.history;
            let schoe_h = &st.user_ref("u-schoenin").data.history;
            assert_eq!(alana_h.len(), 1);
            assert_eq!(alana_h[0].duration_secs, 90, "Alana watched both 45s slices");
            assert_eq!(alana_h[0].party_with, vec!["Nathan", "Schoenin"]);
            assert_eq!(alana_h[0].words_looked_up, 0, "Host lookups must NEVER leak to guests");
            assert!(alana_h[0].known_words.is_empty(), "Host known words must NEVER leak to guests");

            assert_eq!(schoe_h.len(), 1);
            assert_eq!(schoe_h[0].duration_secs, 45, "Schoenin only watched first 45s slice");
            assert_eq!(schoe_h[0].party_with, vec!["Nathan", "Alana"]);
        }

        // Wall-clock de-overlap check: if Alana already has a session covering [base_t+90..base_t+135],
        // a new Couch Party session overlapping that exact window adds 0s to Alana!
        {
            let mut st = state_arc.lock().unwrap();
            st.user_mut("u-alana").data.history.insert(0, HistoryEntry {
                id: "alana-solo".into(),
                anime_id: "yt".into(),
                anime_title: "YT · Solo".into(),
                episode_id: "vid1".into(),
                episode_title: "Solo".into(),
                playlist_id: None,
                playlist_name: None,
                started_at: timeutil::format_utc_rfc3339(base_t + 90),
                ended_at: timeutil::format_utc_rfc3339(base_t + 135),
                duration_secs: 45,
                toggl_entry_id: None,
                toggl_synced: false,
                toggl_error: None,
                words_looked_up: 0,
                words_marked_known: 0,
                looked_up_words: Vec::new(),
                learning_words: Vec::new(),
                known_words: Vec::new(),
                session_id: None,
                party_with: Vec::new(),
            });
            st.user_mut("default").active_session = Some(ActiveSession {
                id: "ses-couch-2".into(),
                anime_id: "frieren".into(),
                anime_title: "Frieren".into(),
                episode_id: "ep05".into(),
                episode_title: "Ep 05".into(),
                playlist_id: None,
                playlist_name: None,
                started_at: timeutil::format_utc_rfc3339(base_t + 90),
                toggl_entry_id: None,
                toggl_workspace_id: None,
                toggl_live: false,
                toggl_error: None,
                words_looked_up: 0,
                words_marked_known: 0,
                looked_up_words: Vec::new(),
                learning_words: Vec::new(),
                known_words: Vec::new(),
                pending_secs: 0,
                pending_started_at: None,
                committed_secs: 0,
                chunk_seq: 0,
                last_checkpoint_seq: None,
                party_members: vec!["u-alana".into()],
            });
        }
        let ov_req = SessionStopReq {
            elapsed_secs: Some(45),
            anime_id: Some("frieren".into()),
            episode_id: Some("ep05".into()),
            playlist_id: None,
            checkpoint: false,
            session_id: Some("ses-couch-2".into()),
            checkpoint_seq: Some(1),
            party_members: Some(vec!["u-alana".into()]),
        };
        let _ = stop_active_session_at(&state_arc, Some("default"), Some(&ov_req), base_t + 135).unwrap();
        {
            let st = state_arc.lock().unwrap();
            let alana_total: u64 = st.user_ref("u-alana").data.history.iter().map(|h| h.duration_secs).sum();
            assert_eq!(alana_total, 135, "overlapping couch party window must not double-count Alana");
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_couch_party_completion_preserves_guest_resume_position() {
        let dir = fresh_temp_dir("sango_couch_party_prog");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        {
            let mut st = state_arc.lock().unwrap();
            st.accounts.accounts.push(AccountRecord {
                id: "u-alana".into(),
                username: "alana".into(),
                display_name: "Alana".into(),
                avatar_color: "#10B981".into(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                created_at: "2026-12-16T00:00:00Z".into(),
                onboarded: true,
            });
            let _ = st.ensure_loaded_account("u-alana");
            // Give Alana an existing mid-episode solo rewatch position at 420.5s
            st.mutate_account_data("u-alana", |d| {
                d.progress.insert("frieren/ep04".into(), EpisodeProgress {
                    position_secs: 420.5,
                    duration_secs: 1440.0,
                    completions: 1,
                    last_played_at: "2026-12-15T10:00:00Z".into(),
                });
            }).unwrap();

            let now_inst = std::time::Instant::now();
            let c1 = routes_library_session::apply_party_completion_update(
                &mut st,
                "u-alana",
                "frieren",
                "ep04",
                1440.0,
                Some("party:default:ck-42"),
                now_inst,
            ).unwrap();
            assert!(c1, "first party completion must credit guest");

            // Duplicate completion key must dedupe cleanly
            let c2 = routes_library_session::apply_party_completion_update(
                &mut st,
                "u-alana",
                "frieren",
                "ep04",
                1440.0,
                Some("party:default:ck-42"),
                now_inst,
            ).unwrap();
            assert!(!c2, "duplicate completion_key must not double-credit guest");

            let p = st.user_ref("u-alana").data.progress.get("frieren/ep04").unwrap();
            assert_eq!(p.completions, 2);
            assert!((p.position_secs - 420.5).abs() < 0.01, "guest's solo resume position must stay intact");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_couch_party_telemetry_shares_only_passive_exposure() {
        let dir = fresh_temp_dir("sango_couch_party_tel");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        {
            let mut st = state_arc.lock().unwrap();
            st.accounts.accounts.push(AccountRecord {
                id: "u-alana".into(),
                username: "alana".into(),
                display_name: "Alana".into(),
                avatar_color: "#10B981".into(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                created_at: "2026-12-16T00:00:00Z".into(),
                onboarded: true,
            });
            let _ = st.ensure_loaded_account("u-alana");
        }
        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind test server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        let payload = serde_json::json!({
            "account_id": "default",
            "party_members": ["u-alana"],
            "events": [
                {
                    "kind": "exposure",
                    "words": ["魔法", "勇者"],
                    "media_id": "frieren",
                    "ep_key": "frieren/ep04",
                    "sentence": "魔法は想像の世界だ",
                    "start_sec": 12.0,
                    "end_sec": 15.5,
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": true
                },
                {
                    "kind": "lookup",
                    "words": ["秘密"],
                    "media_id": "frieren",
                    "ep_key": "frieren/ep04",
                    "sentence": "秘密がある",
                    "hover_ms": 900,
                    "active_playing": true,
                    "tab_visible": true,
                    "en_hidden": true
                }
            ]
        });
        let (code, body) = http_raw_request(
            port,
            "POST",
            "/api/autopilot/telemetry",
            &[("Content-Type", "application/json")],
            &payload.to_string(),
        );
        assert_eq!(code, 200, "telemetry failed: {}", body);
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["ingested"].as_u64(), Some(3), "host should ingest 2 exposure words + 1 lookup word");
        assert_eq!(v["party_ingested"].as_u64(), Some(2), "guest must ingest ONLY the 2 passive exposure words");

        let alana_raw = fs::read_to_string(dir.join("profile").join("attention_u-alana.json")).unwrap();
        assert!(alana_raw.contains("魔法"), "Alana should receive passive exposure word");
        assert!(!alana_raw.contains("秘密"), "Host's personal lookup must NEVER leak to Alana!");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_flex_token_7d_cooldown_persists_and_clears_on_known() {
        let dir = fresh_temp_dir("sango_flex_cd7d");
        let state_arc = Arc::new(Mutex::new(SharedState::load_with_opts(&dir, true)));
        let (port, server) = run_server(0, Arc::clone(&state_arc)).expect("bind test server");
        let st_srv = Arc::clone(&state_arc);
        thread::spawn(move || {
            for req in server.incoming_requests() {
                handle_request(req, Arc::clone(&st_srv));
            }
        });

        // Add a peer account with ["動揺", "把握"] in their known words and verify GET /api/compare live updates!
        {
            let mut st = state_arc.lock().unwrap();
            let peer_id = "u-peer-flex-test".to_string();
            st.accounts.accounts.push(AccountRecord {
                id: peer_id.clone(),
                username: "peerflex".into(),
                display_name: "PeerFlex".into(),
                avatar_color: "#F43F5E".into(),
                avatar_url: String::new(),
                background_url: String::new(),
                pin_hash: String::new(),
                onboarded: true,
                created_at: String::new(),
            });
            st.ensure_loaded_account(&peer_id);
            let pu = st.user_mut(&peer_id);
            pu.vocab.known.insert("動揺".into());
            pu.vocab.known.insert("把握".into());
            let _ = st.try_save_vocab(&peer_id);
        }

        // Before reject: both tokens active, 0 on cooldown
        let (c0, b0) = http_raw_request(port, "GET", "/api/compare?target=u-peer-flex-test", &[], "");
        assert_eq!(c0, 200, "compare before reject failed: {}", b0);
        let j0: serde_json::Value = serde_json::from_str(&b0).unwrap();
        assert_eq!(j0["overlap"]["only_them_active_count"].as_u64(), Some(2));
        assert_eq!(j0["overlap"]["only_them_cooldown_count"].as_u64(), Some(0));

        let before = timeutil::now_unix_secs();
        let reject_body = serde_json::json!({
            "word": "動揺",
            "prob": 0.08,
            "flex_cooldown_days": 7
        });
        let (code, body) = http_raw_request(
            port,
            "POST",
            "/api/autopilot/word",
            &[("Content-Type", "application/json")],
            &reject_body.to_string(),
        );
        assert_eq!(code, 200, "reject failed: {}", body);
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        let cd_until = v["cooldown_until"].as_i64().expect("cooldown_until present");
        assert!(cd_until >= before + 7 * 86_400 - 5 && cd_until <= before + 7 * 86_400 + 30);

        // Immediately after reject: GET /api/compare must NOT serve stale cache; 1 active + 1 on 7d cooldown!
        let (c1, b1) = http_raw_request(port, "GET", "/api/compare?target=u-peer-flex-test", &[], "");
        assert_eq!(c1, 200);
        let j1: serde_json::Value = serde_json::from_str(&b1).unwrap();
        assert_eq!(j1["overlap"]["only_them_active_count"].as_u64(), Some(1));
        assert_eq!(j1["overlap"]["only_them_cooldown_count"].as_u64(), Some(1));
        let row_d = j1["overlap"]["only_them"].as_array().unwrap().iter().find(|x| x["word"] == "動揺").unwrap();
        assert_eq!(row_d["cooldown_until"].as_i64(), Some(cd_until));

        // Reload fresh SharedState from disk -> 7d cooldown must survive restart!
        let reloaded = SharedState::load_with_opts(&dir, true);
        let saved_exp = reloaded.get_profile_live("default").flex_cooldowns.get("動揺").copied();
        assert_eq!(saved_exp, Some(cd_until), "7d flex cooldown must persist on disk");

        // Undo of flex rejection (clear_flex_cooldown + clear_override) must clear 7d cooldown cleanly while staying unknown!
        let undo_body = serde_json::json!({ "word": "動揺", "prob": 0.15, "clear_flex_cooldown": true, "clear_override": true });
        let (code_u, _) = http_raw_request(
            port,
            "POST",
            "/api/autopilot/word",
            &[("Content-Type", "application/json")],
            &undo_body.to_string(),
        );
        assert_eq!(code_u, 200);
        let (c2, b2) = http_raw_request(port, "GET", "/api/compare?target=u-peer-flex-test", &[], "");
        assert_eq!(c2, 200);
        let j2: serde_json::Value = serde_json::from_str(&b2).unwrap();
        assert_eq!(j2["overlap"]["only_them_active_count"].as_u64(), Some(2));
        assert_eq!(j2["overlap"]["only_them_cooldown_count"].as_u64(), Some(0));
        let reloaded_u = SharedState::load_with_opts(&dir, true);
        let prof_u = reloaded_u.get_profile_live("default");
        assert!(
            !prof_u.flex_cooldowns.contains_key("動揺"),
            "Ctrl+Z undo of flex reject must clear 7d flex cooldown"
        );
        assert!(
            !prof_u.continuum_overrides.contains_key("動揺"),
            "clear_override must remove manual continuum override on undo"
        );

        // Re-apply 7d cooldown, then verify marking the word Known also clears it!
        let (code_re, _) = http_raw_request(
            port,
            "POST",
            "/api/autopilot/word",
            &[("Content-Type", "application/json")],
            &reject_body.to_string(),
        );
        assert_eq!(code_re, 200);

        // Later marking the word Known must clear the cooldown!
        let claim_body = serde_json::json!({ "word": "動揺", "prob": 0.95 });
        let (code2, _) = http_raw_request(
            port,
            "POST",
            "/api/autopilot/word",
            &[("Content-Type", "application/json")],
            &claim_body.to_string(),
        );
        assert_eq!(code2, 200);
        let reloaded2 = SharedState::load_with_opts(&dir, true);
        assert!(
            !reloaded2.get_profile_live("default").flex_cooldowns.contains_key("動揺"),
            "claiming word Known must clear flex cooldown"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
