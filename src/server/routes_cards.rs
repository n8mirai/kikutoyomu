use super::*;
use super::routes_social::push_user_notification;

fn translate_sentence_gemini_cached(app_root: &Path, gemini_key: &str, sentence: &str, target_word: &str) -> String {
    let sent = sentence.trim();
    if sent.is_empty() {
        return String::new();
    }
    let cache_path = app_root.join("data").join("en_trans_cache.json");
    let mut cache: HashMap<String, String> = fs::read_to_string(&cache_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if let Some(hit) = cache.get(sent) {
        if !hit.trim().is_empty() {
            return hit.clone();
        }
    }
    if gemini_key.trim().is_empty() {
        return String::new();
    }
    let prompt = if target_word.trim().is_empty() {
        format!(
            "Translate this Japanese anime/video subtitle line into natural, concise English. Return ONLY the English translation on a single line with no quotes, no explanation, and no romaji.\n\n{}",
            sent
        )
    } else {
        format!(
            "Translate this Japanese anime/video subtitle line into natural, concise English (paying accurate attention to the word 「{}」 in context). Return ONLY the English translation on a single line with no quotes, no explanation, and no romaji.\n\n{}",
            target_word.trim(),
            sent
        )
    };
    let payload = serde_json::json!({
        "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
        "generationConfig": {
            "temperature": 0.15,
            "maxOutputTokens": 256,
            "thinkingConfig": { "thinkingBudget": 0 }
        }
    });
    let auth = crate::oauth::AiAuth::ApiKey(gemini_key.trim().to_string());
    let mut out_text = String::new();
    for model in [
        "gemini-flash-lite-latest",
        "gemini-flash-latest",
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-2.5-flash-lite",
        "gemini-2.5-flash",
    ] {
        if let Ok(resp) = crate::agent::gemini_generate_raw(&auth, model, &payload) {
            let txt = resp
                .pointer("/candidates/0/content/parts")
                .and_then(|v| v.as_array())
                .and_then(|parts| {
                    parts
                        .iter()
                        .rev()
                        .find(|p| !p.get("thought").and_then(|t| t.as_bool()).unwrap_or(false))
                        .and_then(|p| p.get("text"))
                        .and_then(|t| t.as_str())
                })
                .unwrap_or("");
            let cleaned = txt
                .trim()
                .trim_matches('"')
                .trim_matches('\'')
                .lines()
                .map(|l| l.trim())
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            if !cleaned.is_empty() {
                out_text = cleaned;
                break;
            }
        }
    }
    if !out_text.is_empty() {
        if cache.len() > 8000 {
            cache.clear();
        }
        cache.insert(sent.to_string(), out_text.clone());
        if let Some(parent) = cache_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(js) = serde_json::to_string(&cache) {
            let tmp = cache_path.with_extension("json.tmp");
            if fs::write(&tmp, js).is_ok() {
                let _ = fs::rename(&tmp, &cache_path);
            }
        }
    }
    out_text
}

fn resolve_sentence_translation(
    app_root: &Path,
    media_root: &Path,
    gemini_key: &str,
    source_kind: &str,
    source_id: &str,
    media_fname: &str,
    media_input: &str,
    sentence: &str,
    target_word: &str,
    start_secs: f64,
    end_secs: f64,
) -> (String, &'static str) {
    // 1. First prefer human English anime subtitles (cached .subs_en/, sidecar, or embedded MKV track)!
    if source_kind == "anime" && !source_id.is_empty() && !media_fname.is_empty() {
        let series_dir = media_root.join(source_id);
        if let Some(en_path) = subs::find_or_extract_en_subtitles(&series_dir, media_fname, media_input) {
            if let Ok(cues) = subs::load_raw_subtitles(&en_path) {
                let matched = subs::match_en_translation_at(&cues, start_secs, end_secs);
                if !matched.is_empty() {
                    return (matched, "en_sub");
                }
            }
        }
    }
    // 2. Fallback: natural contextual Gemini translation (cached in data/en_trans_cache.json) for shows without EN tracks or YouTube!
    let ai = translate_sentence_gemini_cached(app_root, gemini_key, sentence, target_word);
    if !ai.is_empty() {
        return (ai, "ai");
    }
    (String::new(), "")
}

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/cards" || path_only.starts_with("/api/cards/")
}

pub(super) fn file_mtime_sig(p: &Path) -> u64 {
    fs::metadata(p)
        .ok()
        .map(|m| {
            let mt = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs().wrapping_mul(1_000_000_000).wrapping_add(d.subsec_nanos() as u64))
                .unwrap_or(0);
            m.len().wrapping_mul(31) ^ mt
        })
        .unwrap_or(0)
}

static CARDS_CACHE_REV: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

pub(super) fn cards_global_rev() -> u64 {
    CARDS_CACHE_REV.load(std::sync::atomic::Ordering::Relaxed)
}

struct DeckSnapshot {
    signature: u64,
    cards: Arc<Vec<MingoCard>>,
    response: Option<CachedJsonPayload>,
}

type CardCache = RwLock<HashMap<PathBuf, DeckSnapshot>>;
static CARDS_MEM: OnceLock<CardCache> = OnceLock::new();

fn read_deck(path: &Path) -> std::io::Result<Vec<MingoCard>> {
    read_deck_or_backup(path).map(|(cards, _)| cards)
}

// Only cache an intact primary. A recovered deck depends on the backup's contents too.
fn read_deck_or_backup(path: &Path) -> std::io::Result<(Vec<MingoCard>, bool)> {
    use std::io::ErrorKind;
    fn read(path: &Path) -> std::io::Result<Vec<MingoCard>> {
        let bytes = fs::read(path)?;
        serde_json::from_slice(&bytes).map_err(|e| std::io::Error::new(ErrorKind::InvalidData, e))
    }
    match read(path) {
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::InvalidData) => {
            match read(&path.with_extension("json.bak")) {
                Ok(cards) => Ok((cards, false)),
                Err(b) if b.kind() == ErrorKind::NotFound && e.kind() == ErrorKind::NotFound => Ok((Vec::new(), false)),
                Err(b) if b.kind() == ErrorKind::NotFound => Err(e),
                Err(b) => Err(b),
            }
        }
        result => result.map(|cards| (cards, true)),
    }
}

pub(super) fn load_cards_cached(app_root: &Path, acct_id: &str) -> Arc<Vec<MingoCard>> {
    let path = app_root.join("data").join("cards").join(acct_id).join("cards.json");
    // Only read-only scoring has an empty fallback. Never cache a failed read.
    cached_deck(&path).unwrap_or_default()
}

pub(super) fn cached_deck(path: &Path) -> std::io::Result<Arc<Vec<MingoCard>>> {
    let sig = file_mtime_sig(path);
    let cache = CARDS_MEM.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(r) = cache.read() {
        if let Some(snapshot) = r.get(path) {
            if snapshot.signature == sig {
                return Ok(Arc::clone(&snapshot.cards));
            }
        }
    }
    let (loaded, primary) = read_deck_or_backup(path)?;
    let loaded = Arc::new(loaded);
    if !primary {
        return Ok(loaded);
    }
    if let Ok(mut w) = cache.write() {
        if sig != 0 && file_mtime_sig(path) == sig {
            w.insert(path.to_path_buf(), DeckSnapshot {
                signature: sig,
                cards: Arc::clone(&loaded),
                response: None,
            });
        }
    }
    Ok(loaded)
}

// Reuse only the response for this exact, still-live primary file snapshot.
// DeckWrite invalidates the entire entry. Never publish an in-flight encode
// after a write, or retain a response produced from a recovered backup.
fn deck_response(path: &Path, cards: &Arc<Vec<MingoCard>>) -> CachedJsonPayload {
    let cache = CARDS_MEM.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(r) = cache.read() {
        if let Some(hit) = r.get(path)
            .filter(|d| Arc::ptr_eq(&d.cards, cards))
            .and_then(|d| d.response.clone())
        {
            return hit;
        }
    }
    #[derive(Serialize)]
    struct CardList<'a> {
        cards: &'a [MingoCard],
        total: usize,
    }
    let payload = CachedJsonPayload::from_value(&CardList { cards, total: cards.len() });
    // Bound the additional retained buffers across accounts. Scoring-only
    // readers keep sharing the parsed cards without paying for serialization.
    const MAX_BYTES: usize = 32 * 1024 * 1024;
    let bytes = |p: &CachedJsonPayload| p.raw.capacity() + p.gzip.as_ref().map_or(0, |g| g.capacity());
    if bytes(&payload) <= MAX_BYTES {
        if let Ok(mut w) = cache.write() {
            if w.get(path).is_some_and(|d| Arc::ptr_eq(&d.cards, cards) && d.response.is_none()) {
                let used: usize = w.values().filter_map(|d| d.response.as_ref()).map(bytes).sum();
                if used + bytes(&payload) > MAX_BYTES {
                    for d in w.values_mut() {
                        d.response = None;
                    }
                }
                if let Some(d) = w.get_mut(path) {
                    d.response = Some(payload.clone());
                }
            }
        }
    }
    payload
}

// Mining and cloning may finish together, or during Anki sync. Lock only the
// read-modify-write step. A bounded set of locks avoids a permanent per-user registry.
pub(super) struct DeckWrite<'a> {
    _guard: std::sync::MutexGuard<'static, ()>,
    path: &'a Path,
    pub(super) cards: Vec<MingoCard>,
}

impl<'a> DeckWrite<'a> {
    pub(super) fn open(path: &'a Path) -> std::io::Result<Self> {
        use std::hash::{DefaultHasher, Hash, Hasher};
        static LOCKS: [Mutex<()>; 64] = [const { Mutex::new(()) }; 64];
        let mut hash = DefaultHasher::new();
        path.hash(&mut hash);
        let lock = &LOCKS[hash.finish() as usize % LOCKS.len()];
        let guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        let cards = read_deck(path)?;
        Ok(Self { _guard: guard, path, cards })
    }

    pub(super) fn commit(&self) -> std::io::Result<()> {
        crate::vocab::save_json_with_backup(self.path, &self.cards)?;
        if let Some(cache) = CARDS_MEM.get() {
            if let Ok(mut w) = cache.write() {
                w.remove(self.path);
            }
        }
        CARDS_CACHE_REV.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        Ok(())
    }

    pub(super) fn into_cards(self) -> Vec<MingoCard> {
        self.cards
    }
}

fn insert_card(path: &Path, card: &MingoCard) -> std::io::Result<usize> {
    let mut deck = DeckWrite::open(path)?;
    if deck.cards.iter().any(|c| c.id == card.id) {
        return Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "Duplicate card ID"));
    }
    deck.cards.insert(0, card.clone());
    deck.commit()?;
    Ok(deck.cards.len())
}

// Retain the numeric card-<millis> format even for parallel requests in one millisecond.
fn new_card_id() -> String {
    static LAST: Mutex<i64> = Mutex::new(0);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    *last = timeutil::now_unix_millis().max(*last + 1);
    format!("card-{}", *last)
}

pub(super) fn deck_error(req: Request, err: std::io::Error) {
    eprintln!("Card storage error: {:?}", err.kind());
    respond_err(req, 500, "Card storage unavailable. Check the deck and its backup before retrying.");
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // ================= MINGO CARD VAULT & SENTENCE MINING (PRE-ANKI PHASE 1) =================
    if path_only == "/api/cards" || path_only.starts_with("/api/cards/") {
        let (app_root, cur_acct) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), caller_acct_id.clone())
        };
        let cards_dir = app_root.join("data").join("cards").join(&cur_acct);
        let cards_file = cards_dir.join("cards.json");
        let media_dir = cards_dir.join("media");

        // GET /api/cards
        if method == Method::Get && path_only == "/api/cards" {
            let cards = match cached_deck(&cards_file) {
                Ok(cards) => cards,
                Err(e) => return deck_error(req, e),
            };
            deck_response(&cards_file, &cards).respond(req, 200);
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

        // POST /api/cards/translate-sentence (Resolves English sentence translation from EN anime subtitles or Gemini fallback!)
        if method == Method::Post && path_only == "/api/cards/translate-sentence" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let sentence = v["sentence"].as_str().unwrap_or("").trim().to_string();
            let target_word = v["target_word"].as_str().unwrap_or("").trim().to_string();
            let source_kind = v["source_kind"].as_str().unwrap_or("").trim().to_string();
            let source_id = v["source_id"].as_str().unwrap_or("").trim().to_string();
            let episode_id = v["episode_id"].as_str().unwrap_or("").trim().to_string();
            let start_secs = v["start_secs"].as_f64().unwrap_or(0.0);
            let end_secs = v["end_secs"].as_f64().unwrap_or(0.0);
            if sentence.is_empty() && (source_id.is_empty() || episode_id.is_empty()) {
                return respond_err(req, 400, "Need a sentence or episode timestamp to translate");
            }
            let (app_root, media_root, gemini_key, media_fname, media_in) = {
                let st = state_arc.lock().unwrap();
                let fname_opt = if source_kind == "anime" && !source_id.is_empty() && !episode_id.is_empty() {
                    st.library
                        .iter()
                        .find(|a| a.id == source_id)
                        .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                        .and_then(|e| e.filename.clone())
                } else {
                    None
                };
                let fname_s = fname_opt.clone().unwrap_or_default();
                let inp = fname_opt
                    .map(|fname| {
                        let lp = st.media_root.join(&source_id).join(&fname);
                        if lp.is_file() {
                            lp.to_string_lossy().to_string()
                        } else {
                            let r2_u = st.cloud_sync_url();
                            if !r2_u.is_empty() {
                                let r2_sid = st.resolve_r2_series_id(&source_id, &fname);
                                cloud_sync::remote_stream_url(&r2_u, &st.cloud_sync_secret, &r2_sid, &fname)
                            } else {
                                String::new()
                            }
                        }
                    })
                    .unwrap_or_default();
                (
                    st.app_root.clone(),
                    st.media_root.clone(),
                    st.gemini_api_key_for(&caller_acct_id),
                    fname_s,
                    inp,
                )
            };
            let (translation, source) = resolve_sentence_translation(
                &app_root,
                &media_root,
                &gemini_key,
                &source_kind,
                &source_id,
                &media_fname,
                &media_in,
                &sentence,
                &target_word,
                start_secs,
                end_secs,
            );
            respond_json(
                req,
                200,
                &serde_json::json!({
                    "ok": !translation.is_empty(),
                    "translation": translation,
                    "source": source,
                }),
            );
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
            let src_cards = match read_deck(&src_dir.join("cards.json")) {
                Ok(cards) => cards,
                Err(e) => return deck_error(req, e),
            };
            let Some(orig) = src_cards.into_iter().find(|c| c.id == src_card_id) else {
                return respond_err(req, 404, "Source card not found");
            };
            let new_id = new_card_id();
            let _ = fs::create_dir_all(&media_dir);
            let mut new_img = orig.image_url.clone();
            let src_img = src_dir.join("media").join(format!("{}.jpg", src_card_id));
            if src_img.is_file() {
                let dst_img = media_dir.join(format!("{}.jpg", new_id));
                if fs::copy(&src_img, &dst_img).is_ok() {
                    new_img = format!("/card-media/{}/{}.jpg", cur_acct, new_id);
                }
            }
            let new_art = String::new();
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
                sentence_translation: orig.sentence_translation,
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
                anki_audio_needs_patch: false,
                card_mode: if orig.card_mode.is_empty() { "reading".to_string() } else { orig.card_mode },
                card_scope: if orig.card_scope.is_empty() { "sentence".to_string() } else { orig.card_scope },
            };
            let total = match insert_card(&cards_file, &cloned) {
                Ok(total) => total,
                Err(e) => return deck_error(req, e),
            };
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
                if !st.ensure_loaded_account(&caller_acct_id) {
                    return respond_err(req, 500, "Failed to persist account data: account not found");
                }
                let needs_vocab_promote = cloned.anki_synced
                    && st.user_ref(&caller_acct_id).data.config.anki.auto_sync_vocab
                    && !canon_target.is_empty()
                    && crate::vocab::has_jp_char(&canon_target)
                    && !st.user_ref(&caller_acct_id).vocab.known.contains(&canon_target)
                    && !st.user_ref(&caller_acct_id).vocab.ignored.contains(&canon_target);
                let rev = if needs_vocab_promote {
                    let prev_data = st.user_ref(&caller_acct_id).data.clone();
                    match st.edit_vocab(&caller_acct_id, |u| {
                        if !cloned.source_id.is_empty() {
                            *u.data.anki_card_counts.entry(cloned.source_id.clone()).or_insert(0) += 1;
                        }
                        u.vocab.set_status(&canon_target, "learning");
                        if let Some(ref mut sess) = u.active_session {
                            if !sess.learning_words.contains(&canon_target) {
                                sess.learning_words.push(canon_target.clone());
                            }
                        }
                    }) {
                        Ok(r) => r,
                        Err(e) => {
                            st.user_mut(&caller_acct_id).data = prev_data;
                            return respond_err(req, 500, &format!("Failed to persist account data: {}", e));
                        }
                    }
                } else if !cloned.source_id.is_empty() {
                    if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                        *data.anki_card_counts.entry(cloned.source_id.clone()).or_insert(0) += 1;
                    }) {
                        return respond_err(req, 500, &format!("Failed to persist account data: {}", e));
                    }
                    st.vocab_rev(&caller_acct_id)
                } else {
                    st.vocab_rev(&caller_acct_id)
                };
                (st.user_ref(&caller_acct_id).data.anki_card_counts.clone(), st.user_ref(&caller_acct_id).vocab.clone(), rev)
            };
            trigger_cloud_sync_async(&state_arc, &cur_acct);
            if from_acct != cur_acct {
                let (cloner_name, cloner_av, cloner_col) = {
                    let st = state_arc.lock().unwrap();
                    st.accounts
                        .accounts
                        .iter()
                        .find(|a| a.id == cur_acct)
                        .map(|a| (a.display_name.clone(), a.avatar_url.clone(), a.avatar_color.clone()))
                        .unwrap_or_else(|| ("A friend".into(), String::new(), "#F59E0B".into()))
                };
                let now_ts = timeutil::now_unix_secs();
                push_user_notification(
                    &app_root,
                    &from_acct,
                    serde_json::json!({
                        "id": format!("clone-{}-{}", cloned.id, now_ts),
                        "kind": "card_clone",
                        "title": format!("{} cloned your card 「{}」", cloner_name, cloned.target_word),
                        "body": if !cloned.sentence.is_empty() { cloned.sentence.clone() } else { cloned.source_title.clone() },
                        "actor_id": cur_acct,
                        "actor_name": cloner_name,
                        "actor_avatar": cloner_av,
                        "actor_color": cloner_col,
                        "action_tab": "profile",
                        "action_peer_id": cur_acct,
                        "created_at": now_ts,
                    }),
                );
            }
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "card": cloned,
                "total": total,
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
            let mut deck = match DeckWrite::open(&cards_file) {
                Ok(deck) => deck,
                Err(e) => return deck_error(req, e),
            };
            let Some(card) = deck.cards.iter_mut().find(|c| c.id == edit_id) else {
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
            if let Some(s) = v.get("sentence_translation").and_then(|x| x.as_str()) {
                card.sentence_translation = s.trim().to_string();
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
            let mut pending_image = None;
            let clear_image = v.get("clear_image").and_then(|x| x.as_bool()).unwrap_or(false);
            if clear_image {
                card.image_url.clear();
            } else if let Some(data_url) = v.get("screenshot_data_url").and_then(|x| x.as_str()) {
                use base64::Engine;
                if let Some(comma) = data_url.find(',') {
                    if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(&data_url[comma + 1..]) {
                        if bytes.len() > 256 {
                            let _ = fs::create_dir_all(&media_dir);
                            let img_path = media_dir.join(format!("{}.jpg", edit_id));
                            let tmp = img_path.with_extension("jpg.tmp");
                            if let Err(e) = fs::write(&tmp, &bytes) {
                                let _ = fs::remove_file(tmp);
                                return deck_error(req, e);
                            }
                            pending_image = Some((tmp, img_path));
                            card.image_url = format!("/card-media/{}/{}.jpg?v={}", cur_acct, edit_id, timeutil::now_unix_millis());
                        }
                    }
                }
            }
            let clear_audio = v.get("clear_audio").and_then(|x| x.as_bool()).unwrap_or(false);
            if clear_audio {
                card.audio_url.clear();
            }
            if let Some(synced) = v.get("anki_synced").and_then(|x| x.as_bool()) {
                card.anki_synced = synced;
            }
            if let Some(patch_flag) = v.get("anki_audio_needs_patch").and_then(|x| x.as_bool()) {
                card.anki_audio_needs_patch = patch_flag;
            }
            if let Some(nid_val) = v.get("anki_note_id") {
                if nid_val.is_null() {
                    card.anki_note_id = None;
                } else if let Some(nid) = nid_val.as_i64() {
                    card.anki_note_id = Some(nid);
                }
            }
            let updated = card.clone();
            if let Err(e) = deck.commit() {
                if let Some((tmp, _)) = pending_image {
                    let _ = fs::remove_file(tmp);
                }
                return deck_error(req, e);
            }
            if let Some((tmp, path)) = pending_image {
                if let Err(e) = fs::rename(&tmp, path) {
                    let _ = fs::remove_file(tmp);
                    return deck_error(req, e);
                }
            }
            if clear_image {
                let _ = fs::remove_file(media_dir.join(format!("{}.jpg", edit_id)));
            }
            if clear_audio {
                let _ = fs::remove_file(media_dir.join(format!("{}.mp3", edit_id)));
            }
            drop(deck);
            // Auto-mark card target word as learning immediately whenever a card has a previously unknown Japanese target word
            let (vocab_opt, vocab_rev_opt, canon_target_upd) = {
                let tw = updated.target_word.trim().to_string();
                if tw.is_empty() {
                    (None, None, String::new())
                } else {
                    let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                    let canon = {
                        let jm_g = jm_arc.lock().unwrap();
                        crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &tw)
                    };
                    let mut st = state_arc.lock().unwrap();
                    if !st.ensure_loaded_account(&caller_acct_id) {
                        return respond_err(req, 500, "Failed to persist account data: account not found");
                    }
                    if !canon.is_empty()
                        && crate::vocab::has_jp_char(&canon)
                        && !st.user_ref(&caller_acct_id).vocab.known.contains(&canon)
                        && !st.user_ref(&caller_acct_id).vocab.ignored.contains(&canon)
                        && !st.user_ref(&caller_acct_id).vocab.learning.contains(&canon)
                    {
                        let rev = match st.edit_vocab(&caller_acct_id, |u| {
                            u.vocab.set_status(&canon, "learning");
                            if let Some(ref mut sess) = u.active_session {
                                if !sess.learning_words.contains(&canon) {
                                    sess.learning_words.push(canon.clone());
                                }
                            }
                        }) {
                            Ok(r) => r,
                            Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
                        };
                        (Some(st.user_ref(&caller_acct_id).vocab.clone()), Some(rev), canon)
                    } else {
                        (None, None, canon)
                    }
                }
            };
            if vocab_opt.is_some() {
                trigger_cloud_sync_async(&state_arc, &cur_acct);
            }
            respond_json(req, 200, &serde_json::json!({ "ok": true, "card": updated, "vocab": vocab_opt, "vocab_rev": vocab_rev_opt, "canonical_target": canon_target_upd }));
            return;
        }

        // POST /api/cards/restore — Losslessly restores a recently deleted card (Ctrl+Z undo) + its .trash media!
        if method == Method::Post && path_only == "/api/cards/restore" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let parsed: serde_json::Value = match serde_json::from_str(&body) {
                Ok(v) => v,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let card_val = parsed.get("card").cloned().unwrap_or(parsed);
            let card: MingoCard = match serde_json::from_value(card_val) {
                Ok(c) => c,
                Err(e) => return respond_err(req, 400, &format!("Invalid card payload: {}", e)),
            };
            let Some(safe_id) = safe_segment(&card.id) else {
                return respond_err(req, 400, "Invalid card id");
            };
            let mut deck = match DeckWrite::open(&cards_file) {
                Ok(deck) => deck,
                Err(e) => return deck_error(req, e),
            };
            let already = deck.cards.iter().any(|c| c.id == safe_id);
            if !already {
                let trash_dir = media_dir.join(".trash");
                for ext in ["jpg", "mp3"] {
                    let trashed = trash_dir.join(format!("{}.{}", safe_id, ext));
                    let dst = media_dir.join(format!("{}.{}", safe_id, ext));
                    if trashed.is_file() && !dst.exists() {
                        let _ = fs::rename(&trashed, &dst);
                    }
                }
                deck.cards.insert(0, card.clone());
                if let Err(e) = deck.commit() {
                    return deck_error(req, e);
                }
            }
            let cards = deck.into_cards();
            let counts = {
                let mut st = state_arc.lock().unwrap();
                if !already && !card.source_id.is_empty() {
                    match st.mutate_account_data(&caller_acct_id, |data| {
                        *data.anki_card_counts.entry(card.source_id.clone()).or_insert(0) += 1;
                        data.anki_card_counts.clone()
                    }) {
                        Ok(c) => c,
                        Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
                    }
                } else {
                    let _ = st.ensure_loaded_account(&caller_acct_id);
                    st.user_ref(&caller_acct_id).data.anki_card_counts.clone()
                }
            };
            respond_json(req, 200, &serde_json::json!({ "ok": true, "card": card, "cards": cards, "anki_card_counts": counts }));
            return;
        }

        // DELETE /api/cards/<id>
        if method == Method::Delete && path_only.starts_with("/api/cards/") {
            let del_id = path_only["/api/cards/".len()..].trim().to_string();
            let mut deck = match DeckWrite::open(&cards_file) {
                Ok(deck) => deck,
                Err(e) => return deck_error(req, e),
            };
            let mut removed_src: Option<String> = None;
            deck.cards.retain(|c| {
                if c.id == del_id {
                    removed_src = Some(c.source_id.clone());
                    false
                } else {
                    true
                }
            });
            if let Some(src_id) = removed_src {
                if let Err(e) = deck.commit() {
                    return deck_error(req, e);
                }
                // Move media into .trash/ instead of hard unlinking so Ctrl+Z can losslessly restore audio + image!
                if let Some(safe_id) = safe_segment(&del_id) {
                    let trash_dir = media_dir.join(".trash");
                    let _ = fs::create_dir_all(&trash_dir);
                    for ext in ["jpg", "mp3"] {
                        let src_f = media_dir.join(format!("{}.{}", safe_id, ext));
                        if src_f.is_file() {
                            let _ = fs::rename(&src_f, trash_dir.join(format!("{}.{}", safe_id, ext)));
                        }
                    }
                }
                let cards = deck.into_cards();
                let counts = {
                    let mut st = state_arc.lock().unwrap();
                    if !src_id.is_empty() {
                        match st.mutate_account_data(&caller_acct_id, |data| {
                            if let Some(v) = data.anki_card_counts.get_mut(&src_id) {
                                *v = v.saturating_sub(1);
                            }
                            data.anki_card_counts.clone()
                        }) {
                            Ok(c) => c,
                            Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
                        }
                    } else {
                        let _ = st.ensure_loaded_account(&caller_acct_id);
                        st.user_ref(&caller_acct_id).data.anki_card_counts.clone()
                    }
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
            let thumb_secs_opt = v["thumb_secs"].as_f64().filter(|x| x.is_finite() && *x >= 0.0);
            let mut audio_segments: Vec<(f64, f64)> = Vec::new();
            if let Some(arr) = v["audio_segments"].as_array() {
                for seg in arr.iter().take(10) {
                    let s = seg["start"].as_f64().or_else(|| seg.get(0).and_then(|x| x.as_f64()));
                    let e = seg["end"].as_f64().or_else(|| seg.get(1).and_then(|x| x.as_f64()));
                    if let (Some(sv), Some(ev)) = (s, e) {
                        if sv.is_finite() && ev.is_finite() {
                            let s0 = sv.max(0.0);
                            let e0 = ev.max(s0 + 0.3);
                            audio_segments.push((s0, e0));
                        }
                    }
                }
            }
            audio_segments.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
            // Merge overlapping or near-adjacent segments (gap <= 2.2s) into smooth continuous spans
            let mut merged_segs: Vec<(f64, f64)> = Vec::new();
            for (s, e) in audio_segments {
                if let Some(last) = merged_segs.last_mut() {
                    if s <= last.1 + 2.2 {
                        last.1 = last.1.max(e);
                        continue;
                    }
                }
                merged_segs.push((s, e));
            }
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
            let (definitions, media_input_opt, media_fname, yt_vid_opt) = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&cur_acct);
                let jm_arc = Arc::clone(&st.jmdict);
                let nm_arc = Arc::clone(&st.jmnedict);
                let fr_arc = Arc::clone(&st.freq);
                let pt_arc = Arc::clone(&st.pitch);
                let mp_arc = Arc::clone(&st.morph);
                let mn_arc = Arc::clone(&st.monolingual);
                let vocab_snap = st.user_ref(&caller_acct_id).vocab.clone();
                let mono_mode = st.user_ref(&caller_acct_id).data.config.anki.mono_mode.clone();
                let dict_ctx_snap = st.dict_context_cache.clone();
                let (media_in, media_fname): (Option<String>, String) = if source_kind == "anime" && !source_id.is_empty() && !episode_id.is_empty() {
                    let fname_opt = st.library
                        .iter()
                        .find(|a| a.id == source_id)
                        .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                        .and_then(|e| e.filename.clone());
                    let fname_s = fname_opt.clone().unwrap_or_default();
                    let inp = fname_opt.map(|fname| {
                        let lp = st.media_root.join(&source_id).join(&fname);
                        if lp.is_file() {
                            lp.to_string_lossy().to_string()
                        } else {
                            let r2_u = st.cloud_sync_url();
                            if !r2_u.is_empty() {
                                let r2_sid = st.resolve_r2_series_id(&source_id, &fname);
                                cloud_sync::remote_stream_url(&r2_u, &st.cloud_sync_secret, &r2_sid, &fname)
                            } else {
                                String::new()
                            }
                        }
                    }).filter(|s| !s.is_empty());
                    (inp, fname_s)
                } else {
                    (None, String::new())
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

                let card_known_engine = crate::knowledge::KnownWordEngine::new(&vocab_snap, jm_g.as_ref(), None);
                let mut defs: Vec<CardWordDef> = Vec::new();
                for (w_idx, w) in raw_words.iter().take(24).enumerate() {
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
                                    let raw_toks = mp.tokenize_line_full(first_def, jm_g.as_ref(), None, None);
                                    let (_known_c, _total_c, _unks, pct, ready) = score_mono_definition_tokens(
                                        &raw_toks,
                                        &[lookup_word.as_str(), w.as_str()],
                                        &card_known_engine,
                                    );
                                    mono_pct = pct;
                                    mono_ready = ready;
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
                (defs, media_in, media_fname, yt_v)
            };

            let card_id = new_card_id();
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

            // 3. Extract screenshot (from earliest chained subtitle!) + sentence audio clip via sample-accurate 2-stage ffmpeg seeking!
            // Always guarantee full subtitle coverage with clean pre-roll (0.30s) & post-roll (0.40s) and gentle 20ms de-click fades
            // so the beginning and end of any subtitle are NEVER clipped by keyframe snapping or tight boundaries!
            let mid_secs = thumb_secs_opt.unwrap_or_else(|| ((start_secs + end_secs) * 0.5).max(0.0));
            let clip_start = (start_secs - 0.30).max(0.0);
            let clip_end_raw = (end_secs + 0.40).max(start_secs + 0.80);
            let clip_dur = (clip_end_raw - clip_start).clamp(0.8, 45.0);
            let clip_end = clip_start + clip_dur;
            let fade_out = (clip_dur - 0.03).max(0.1);

            if let Some(ref src_in) = media_input_opt {
                if image_url.is_empty() {
                    set_job_step(2, "Capturing crisp video frame…");
                    let ok = Command::new("ffmpeg")
                        .args([
                            "-v", "error", "-ss", &format!("{:.3}", mid_secs),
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
                set_job_step(3, "Clipping Japanese sentence audio…");
                let jpn_audio_stream_opt = if !media_fname.is_empty() {
                    get_or_probe_media_audio(&state_arc, &source_id, &media_fname, src_in).jpn_audio_idx
                } else {
                    probe_media_audio(src_in).jpn_audio_idx
                };
                let jpn_audio_map = jpn_audio_stream_opt
                    .map(|i| format!("0:{}", i))
                    .unwrap_or_else(|| "0:a:0?".to_string());
                let aud_ok = if merged_segs.len() > 1 {
                    // Disjoint chained subtitles: sample-accurate 2-stage seek on each segment + smooth concat!
                    let mut cmd = Command::new("ffmpeg");
                    cmd.args(["-v", "error"]);
                    let mut filter_parts: Vec<String> = Vec::new();
                    let mut concat_in = String::new();
                    let mut total_d = 0.0f64;
                    let mut seg_cnt = 0usize;
                    for (si, (ss, ee)) in merged_segs.iter().enumerate() {
                        if total_d >= 45.0 { break; }
                        let seg_s = (ss - 0.28).max(0.0);
                        let seg_e = (ee + 0.36).max(ss + 0.6);
                        let seg_d = (seg_e - seg_s).clamp(0.5, (45.0 - total_d).max(0.5));
                        let coarse = (seg_s - 4.0).max(0.0);
                        let fine = (seg_s - coarse).max(0.0);
                        total_d += seg_d;
                        cmd.args(["-ss", &format!("{:.3}", coarse), "-i", src_in]);
                        let stream_spec = jpn_audio_stream_opt
                            .map(|idx| format!("{}:{}", si, idx))
                            .unwrap_or_else(|| format!("{}:a:0", si));
                        let fo = (seg_d - 0.03).max(0.05);
                        filter_parts.push(format!(
                            "[{}]atrim=start={:.3}:duration={:.3},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,afade=t=in:st=0:d=0.02,afade=t=out:st={:.3}:d=0.03[a{}]",
                            stream_spec, fine, seg_d, fo, si
                        ));
                        concat_in.push_str(&format!("[a{}]", si));
                        seg_cnt += 1;
                    }
                    if seg_cnt > 1 {
                        filter_parts.push(format!("{}concat=n={}:v=0:a=1[aout]", concat_in, seg_cnt));
                        cmd.args([
                            "-filter_complex", &filter_parts.join(";"),
                            "-map", "[aout]",
                            "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k",
                            "-y", &aud_path.to_string_lossy(),
                        ]);
                        cmd.status().map(|s| s.success()).unwrap_or(false)
                    } else {
                        false
                    }
                } else {
                    extract_card_audio_clip(src_in, clip_start, clip_dur, &jpn_audio_map, &aud_path)
                };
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
                        "-f", "bestvideo[height<=720][ext=mp4]+bestaudio[language^=ja][ext=m4a]/bestvideo[height<=720][ext=mp4]+bestaudio[language^=ja]/best[height<=720][ext=mp4]/bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]/best",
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
                    let aud_ok = if merged_segs.len() > 1 {
                        let mut filter_parts: Vec<String> = Vec::new();
                        let mut concat_in = String::new();
                        let mut seg_cnt = 0usize;
                        for (si, (ss, ee)) in merged_segs.iter().enumerate() {
                            let rs = (ss - 0.14 - clip_start).max(0.0);
                            let re = (ee + 0.20 - clip_start).min(clip_dur);
                            if re <= rs + 0.15 { continue; }
                            let sd = re - rs;
                            let fo = (sd - 0.04).max(0.05);
                            filter_parts.push(format!(
                                "[0:a]atrim=start={:.2}:end={:.2},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.03,afade=t=out:st={:.2}:d=0.04[a{}]",
                                rs, re, fo, si
                            ));
                            concat_in.push_str(&format!("[a{}]", si));
                            seg_cnt += 1;
                        }
                        if seg_cnt > 1 {
                            filter_parts.push(format!("{}concat=n={}:v=0:a=1[aout]", concat_in, seg_cnt));
                            Command::new("ffmpeg")
                                .args([
                                    "-v", "error", "-i", &tmp_str,
                                    "-filter_complex", &filter_parts.join(";"),
                                    "-map", "[aout]",
                                    "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k",
                                    "-y", &aud_path.to_string_lossy(),
                                ])
                                .status()
                                .map(|s| s.success())
                                .unwrap_or(false)
                        } else {
                            Command::new("ffmpeg")
                                .args([
                                    "-v", "error", "-i", &tmp_str,
                                    "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k",
                                    "-af", &format!("afade=t=in:st=0:d=0.04,afade=t=out:st={:.2}:d=0.06", fade_out),
                                    "-y", &aud_path.to_string_lossy(),
                                ])
                                .status()
                                .map(|s| s.success())
                                .unwrap_or(false)
                        }
                    } else {
                        Command::new("ffmpeg")
                            .args([
                                "-v", "error", "-i", &tmp_str,
                                "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k",
                                "-af", &format!("afade=t=in:st=0:d=0.04,afade=t=out:st={:.2}:d=0.06", fade_out),
                                "-y", &aud_path.to_string_lossy(),
                            ])
                            .status()
                            .map(|s| s.success())
                            .unwrap_or(false)
                    };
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

            let (def_mode, audio_ratio, def_scope, include_translation, app_root_t, media_root_t, gemini_key_t) = {
                let st = state_arc.lock().unwrap();
                let a = &st.user_ref(&caller_acct_id).data.config.anki;
                (
                    a.card_mode.clone(),
                    a.audio_card_ratio.min(100),
                    a.card_scope.clone(),
                    a.include_translation,
                    st.app_root.clone(),
                    st.media_root.clone(),
                    st.gemini_api_key_for(&caller_acct_id),
                )
            };
            let roll = random_percent_0_99();
            let card_mode_in = resolve_new_card_mode(
                v["card_mode"].as_str(),
                &def_mode,
                audio_ratio,
                !audio_url.is_empty(),
                roll,
            )
            .to_string();
            let card_scope_in = v["card_scope"].as_str().filter(|s| *s == "sentence" || *s == "vocab").unwrap_or(&def_scope).to_string();
            let primary = definitions.first();
            let target_word_final = primary.map(|d| d.word.clone()).unwrap_or(target_word_in);
            let mut sentence_translation = v["sentence_translation"].as_str().unwrap_or("").trim().to_string();
            let want_trans = v.get("include_translation").and_then(|x| x.as_bool()).unwrap_or(include_translation);
            if sentence_translation.is_empty() && want_trans && !sentence.is_empty() {
                let (tr, _src) = resolve_sentence_translation(
                    &app_root_t,
                    &media_root_t,
                    &gemini_key_t,
                    &source_kind,
                    &source_id,
                    &media_fname,
                    media_input_opt.as_deref().unwrap_or(""),
                    &sentence,
                    &target_word_final,
                    start_secs,
                    end_secs,
                );
                sentence_translation = tr;
            }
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
                sentence_translation,
                target_word: target_word_final,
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
                anki_audio_needs_patch: false,
                card_mode: card_mode_in,
                card_scope: card_scope_in,
            };

            let result = insert_card(&cards_file, &card);
            if !job_id.is_empty() {
                state_arc.lock().unwrap().card_job_progress.remove(&job_id);
            }
            let total = match result {
                Ok(total) => total,
                Err(e) => return deck_error(req, e),
            };

            let (counts, vocab_snap, canon_target_out, newly_learning_out, vocab_rev) = {
                let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
                let (canon_target, learn_candidates): (String, Vec<String>) = {
                    let jm_g = jm_arc.lock().unwrap();
                    let tw = card.target_word.trim();
                    let ct = if tw.is_empty() {
                        String::new()
                    } else {
                        crate::vocab::canonicalize_word_safe(jm_g.as_ref(), tw)
                    };
                    let mut cands: Vec<String> = Vec::new();
                    if !ct.is_empty() && crate::vocab::has_jp_char(&ct) {
                        cands.push(ct.clone());
                    }
                    // When mining a sentence/chain (not a single explicit dict word), promote ALL respective previously unknown words on the card to learning!
                    if !explicit_target {
                        for rw in &raw_words {
                            let w_tr = rw.trim();
                            if w_tr.is_empty() || !crate::vocab::has_jp_char(w_tr) {
                                continue;
                            }
                            let cw = crate::vocab::canonicalize_word_safe(jm_g.as_ref(), w_tr);
                            if !cw.is_empty() && crate::vocab::has_jp_char(&cw) && !cands.contains(&cw) {
                                cands.push(cw);
                            }
                        }
                    }
                    (ct, cands)
                };
                let mut st = state_arc.lock().unwrap();
                if !st.ensure_loaded_account(&caller_acct_id) {
                    return respond_err(req, 500, "Failed to persist account data: account not found");
                }
                // Immediately promote all respective previously-unknown words on this card to `learning`!
                let newly_learning: Vec<String> = learn_candidates
                    .into_iter()
                    .filter(|cw| {
                        let v = &st.user_ref(&caller_acct_id).vocab;
                        !v.known.contains(cw) && !v.ignored.contains(cw) && !v.learning.contains(cw)
                    })
                    .collect();
                let rev = if !newly_learning.is_empty() {
                    let prev_data = st.user_ref(&caller_acct_id).data.clone();
                    match st.edit_vocab(&caller_acct_id, |u| {
                        if !source_id.is_empty() {
                            *u.data.anki_card_counts.entry(source_id.clone()).or_insert(0) += 1;
                        }
                        for cw in &newly_learning {
                            u.vocab.set_status(cw, "learning");
                            if let Some(ref mut sess) = u.active_session {
                                if !sess.learning_words.contains(cw) {
                                    sess.learning_words.push(cw.clone());
                                }
                            }
                        }
                    }) {
                        Ok(r) => r,
                        Err(e) => {
                            st.user_mut(&caller_acct_id).data = prev_data;
                            return respond_err(req, 500, &format!("Failed to persist account data: {}", e));
                        }
                    }
                } else if !source_id.is_empty() {
                    if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                        *data.anki_card_counts.entry(source_id.clone()).or_insert(0) += 1;
                    }) {
                        return respond_err(req, 500, &format!("Failed to persist account data: {}", e));
                    }
                    st.vocab_rev(&caller_acct_id)
                } else {
                    st.vocab_rev(&caller_acct_id)
                };
                (
                    st.user_ref(&caller_acct_id).data.anki_card_counts.clone(),
                    st.user_ref(&caller_acct_id).vocab.clone(),
                    canon_target,
                    newly_learning,
                    rev,
                )
            };
            trigger_cloud_sync_async(&state_arc, &cur_acct);

            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "card": card,
                "total": total,
                "anki_card_counts": counts,
                "vocab": vocab_snap,
                "vocab_rev": vocab_rev,
                "canonical_target": canon_target_out,
                "newly_learning": newly_learning_out,
            }));
            return;
        }
    }

    respond_err(req, 404, "Not found");
}

/// Sample-accurate single-segment audio clip extraction for Anki cards.
/// Uses `-accurate_seek -ss` before `-i` and resets PTS (`asetpts=PTS-STARTPTS`) BEFORE
/// `afade=t=out` so short (<4s) clips are never accidentally muted to -91 dB.
pub(crate) fn extract_card_audio_clip(
    src_in: &str,
    clip_start: f64,
    clip_dur: f64,
    audio_map: &str,
    out_path: &Path,
) -> bool {
    let fade_out = (clip_dur - 0.03).max(0.05);
    Command::new("ffmpeg")
        .args([
            "-v", "error",
            "-accurate_seek",
            "-ss", &format!("{:.3}", clip_start.max(0.0)),
            "-i", src_in,
            "-t", &format!("{:.3}", clip_dur.max(0.1)),
            "-map", audio_map,
            "-vn", "-ac", "2", "-ar", "44100", "-b:a", "128k",
            "-af", &format!("asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.02,afade=t=out:st={:.3}:d=0.03", fade_out),
            "-y", &out_path.to_string_lossy(),
        ])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn random_percent_0_99() -> u8 {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(nanos ^ seq.wrapping_mul(0x9E37_79B9_7F4A_7C15));
    (hasher.finish() % 100) as u8
}

fn resolve_new_card_mode(
    explicit: Option<&str>,
    def_mode: &str,
    audio_ratio: u8,
    has_audio: bool,
    roll_0_99: u8,
) -> &'static str {
    if let Some(exp) = explicit {
        if exp == "audio" {
            return "audio";
        }
        if exp == "reading" {
            return "reading";
        }
    }
    match def_mode {
        "audio" => "audio",
        "random" => {
            if !has_audio {
                "reading"
            } else if audio_ratio == 0 {
                "reading"
            } else if audio_ratio >= 100 || roll_0_99 < audio_ratio {
                "audio"
            } else {
                "reading"
            }
        }
        _ => "reading",
    }
}

#[cfg(test)]
mod deck_tests {
    use super::*;

    #[test]
    fn test_resolve_new_card_mode_random_ratios_and_no_audio_fallback() {
        assert_eq!(resolve_new_card_mode(Some("audio"), "reading", 0, false, 99), "audio");
        assert_eq!(resolve_new_card_mode(Some("reading"), "audio", 100, true, 0), "reading");
        assert_eq!(resolve_new_card_mode(None, "random", 0, true, 0), "reading");
        assert_eq!(resolve_new_card_mode(None, "random", 100, true, 99), "audio");
        assert_eq!(resolve_new_card_mode(None, "random", 100, false, 0), "reading");
        assert_eq!(resolve_new_card_mode(None, "random", 30, true, 29), "audio");
        assert_eq!(resolve_new_card_mode(None, "random", 30, true, 30), "reading");
    }

    fn temp_deck() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sango-{}-{}", std::process::id(), new_card_id()));
        fs::create_dir(&dir).unwrap();
        dir.join("cards.json")
    }

    fn card() -> MingoCard {
        serde_json::from_value(serde_json::json!({
            "id": new_card_id(), "created_at": "", "source_kind": "anime", "sentence": "猫です。"
        })).unwrap()
    }

    #[test]
    fn cached_card_responses_follow_primary_writes_and_backup_changes() {
        let path = temp_deck();
        let first = card();
        insert_card(&path, &first).unwrap();
        let old = cached_deck(&path).unwrap();
        let payload = deck_response(&path, &old);
        assert!(Arc::ptr_eq(&old, &cached_deck(&path).unwrap()));
        assert!(Arc::ptr_eq(&payload.raw, &deck_response(&path, &old).raw));
        let second = card();
        insert_card(&path, &second).unwrap();
        let latest = cached_deck(&path).unwrap();
        assert_eq!(latest.len(), 2);
        // Simulate a slow reader finishing after the commit.
        deck_response(&path, &old);
        let check = |expected: &[MingoCard]| {
            let cards = cached_deck(&path).unwrap();
            let bytes = deck_response(&path, &cards).raw;
            let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(json, serde_json::json!({ "cards": expected, "total": expected.len() }));
        };
        check(&latest);
        fs::write(&path, b"[").unwrap();
        check(&old);
        fs::write(path.with_extension("json.bak"), serde_json::to_vec(&[&second]).unwrap()).unwrap();
        check(&[second]);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn concurrent_inserts_keep_all_cards_and_unique_ids() {
        let path = temp_deck();
        let barrier = std::sync::Barrier::new(8);
        thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| {
                    barrier.wait();
                    insert_card(&path, &card()).unwrap();
                });
            }
        });
        let cards = read_deck(&path).unwrap();
        assert_eq!(cards.len(), 8);
        assert_eq!(cards.iter().map(|c| &c.id).collect::<HashSet<_>>().len(), 8);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn deck_recovers_backup_and_refuses_to_overwrite_two_corrupt_copies() {
        let path = temp_deck();
        let backup = path.with_extension("json.bak");
        let first = card();
        insert_card(&path, &first).unwrap();
        insert_card(&path, &card()).unwrap();
        fs::write(&path, b"[").unwrap();
        assert_eq!(read_deck(&path).unwrap()[0].id, first.id);
        assert_eq!(insert_card(&path, &card()).unwrap(), 2);
        assert_eq!(read_deck(&path).unwrap()[1].id, first.id);
        assert_eq!(read_deck(&backup).unwrap()[0].id, first.id);
        fs::write(&path, b"[").unwrap();
        fs::write(&backup, b"x").unwrap();
        assert!(insert_card(&path, &card()).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"[");
        assert_eq!(fs::read(&backup).unwrap(), b"x");
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn deck_write_failure_does_not_truncate_previous_cards() {
        let path = temp_deck();
        insert_card(&path, &card()).unwrap();
        let before = fs::read(&path).unwrap();
        fs::create_dir(path.with_extension("json.tmp")).unwrap();
        assert!(insert_card(&path, &card()).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}

#[cfg(test)]
mod audio_regression_tests {
    use super::*;

    #[test]
    fn test_short_audio_clip_extraction_not_muted() {
        // Guard against the `-ss fine` after `-i` + `afade=t=out` regression that muted <4s clips to -91 dB.
        if Command::new("ffmpeg").arg("-version").output().is_err() {
            return; // skip cleanly only if ffmpeg is absent in minimal CI
        }
        let tmp = std::env::temp_dir().join(format!("sango-audio-reg-{}", std::process::id()));
        let _ = fs::create_dir_all(&tmp);
        let src_wav = tmp.join("tone_10s.wav");
        let out_mp3 = tmp.join("clip_2_4s.mp3");

        let gen_ok = Command::new("ffmpeg")
            .args([
                "-v", "error",
                "-f", "lavfi",
                "-i", "sine=frequency=440:duration=10",
                "-af", "volume=6",
                "-y", &src_wav.to_string_lossy(),
            ])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        assert!(gen_ok, "ffmpeg failed to synthesize 10s test tone");

        let ok = extract_card_audio_clip(
            &src_wav.to_string_lossy(),
            5.2,
            2.4,
            "0:a:0",
            &out_mp3,
        );
        assert!(ok, "extract_card_audio_clip failed");
        assert!(out_mp3.is_file(), "extracted MP3 was not created");

        let measure_max_db = |p: &Path| -> f64 {
            let vol = Command::new("ffmpeg")
                .args([
                    "-i", &p.to_string_lossy(),
                    "-af", "volumedetect",
                    "-f", "null", "-",
                ])
                .output()
                .expect("ffmpeg volumedetect");
            let stderr = String::from_utf8_lossy(&vol.stderr);
            stderr
                .lines()
                .find_map(|l| {
                    let idx = l.find("max_volume:")?;
                    let rest = l[idx + "max_volume:".len()..].trim();
                    rest.split_whitespace().next()?.parse::<f64>().ok()
                })
                .expect(&format!("could not parse max_volume from ffmpeg stderr:\n{}", stderr))
        };

        let src_db = measure_max_db(&src_wav);
        let clip_db = measure_max_db(&out_mp3);
        let _ = fs::remove_dir_all(&tmp);
        assert!(
            clip_db > -15.0 && (src_db - clip_db).abs() < 4.0,
            "Short 2.4s audio clip was muted or attenuated (src={:.1} dB, clip={:.1} dB)!",
            src_db,
            clip_db
        );
    }
}
