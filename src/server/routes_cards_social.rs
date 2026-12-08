use super::*;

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
    path_only == "/api/cards"
        || path_only.starts_with("/api/cards/")
        || path_only == "/api/presence"
        || path_only.starts_with("/api/party/")
        || path_only == "/api/dms"
        || path_only.starts_with("/api/dms/")
        || path_only == "/api/notifications"
        || path_only.starts_with("/api/notifications/")
        || path_only == "/api/anki/sync-vocab"
        || path_only == "/api/anki/proxy"
        || path_only.starts_with("/api/anki/tunnel/")
        || path_only.starts_with("/api/anki/media/")
        || path_only == "/api/compare"
        || path_only == "/api/arena"
        || path_only == "/api/profile/public"
}

fn notif_store_path(app_root: &Path, account_id: &str) -> PathBuf {
    app_root
        .join("data")
        .join("notifications")
        .join(format!("{}.json", account_id))
}

fn load_notif_store(app_root: &Path, account_id: &str) -> serde_json::Value {
    let p = notif_store_path(app_root, account_id);
    fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .filter(|v| v.is_object())
        .unwrap_or_else(|| serde_json::json!({ "items": [], "read_ids": [], "read_all_before": 0u64 }))
}

fn save_notif_store(app_root: &Path, account_id: &str, store: &serde_json::Value) {
    let p = notif_store_path(app_root, account_id);
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(txt) = serde_json::to_string_pretty(store) {
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, &txt).is_ok() {
            let _ = fs::rename(&tmp, &p);
        }
    }
}

fn push_user_notification(app_root: &Path, target_acct_id: &str, item: serde_json::Value) {
    if target_acct_id.trim().is_empty() {
        return;
    }
    let mut store = load_notif_store(app_root, target_acct_id);
    let new_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let arr = store
        .as_object_mut()
        .and_then(|o| o.entry("items").or_insert_with(|| serde_json::json!([])).as_array_mut());
    if let Some(items) = arr {
        if !new_id.is_empty() {
            items.retain(|x| x.get("id").and_then(|v| v.as_str()) != Some(new_id.as_str()));
        }
        items.insert(0, item);
        if items.len() > 80 {
            items.truncate(80);
        }
    }
    save_notif_store(app_root, target_acct_id, &store);
}

fn parse_iso_to_unix(iso: &str) -> u64 {
    // Parse YYYY-MM-DDTHH:MM:SSZ cleanly without external crates
    let b = iso.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || b[13] != b':' || b[16] != b':' {
        return 0;
    }
    let y: i64 = iso[0..4].parse().unwrap_or(0);
    let mo: i64 = iso[5..7].parse().unwrap_or(0);
    let d: i64 = iso[8..10].parse().unwrap_or(0);
    let h: i64 = iso[11..13].parse().unwrap_or(0);
    let mi: i64 = iso[14..16].parse().unwrap_or(0);
    let s: i64 = iso[17..19].parse().unwrap_or(0);
    if y < 1970 || !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
        return 0;
    }
    let adj_y = if mo <= 2 { y - 1 } else { y };
    let adj_m = if mo <= 2 { mo + 9 } else { mo - 3 };
    let era = adj_y.div_euclid(400);
    let yoe = adj_y - era * 400;
    let doy = (153 * adj_m + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let secs = days * 86400 + h * 3600 + mi * 60 + s;
    secs.max(0) as u64
}

fn file_mtime_sig(p: &Path) -> u64 {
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

pub(super) fn load_cards_cached(app_root: &Path, acct_id: &str) -> Vec<MingoCard> {
    static CARDS_MEM: OnceLock<RwLock<HashMap<PathBuf, (u64, Arc<Vec<MingoCard>>)>>> = OnceLock::new();
    let f = app_root.join("data").join("cards").join(acct_id).join("cards.json");
    let sig = file_mtime_sig(&f);
    let cache = CARDS_MEM.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(r) = cache.read() {
        if let Some((csig, arc)) = r.get(&f) {
            if *csig == sig {
                return (**arc).clone();
            }
        }
    }
    let loaded: Vec<MingoCard> = if sig == 0 {
        Vec::new()
    } else {
        fs::read_to_string(&f)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    };
    if let Ok(mut w) = cache.write() {
        w.insert(f, (sig, Arc::new(loaded.clone())));
    }
    loaded
}

fn save_cards_cached(cards_dir: &Path, cards_file: &Path, cards: &[MingoCard]) {
    let _ = fs::create_dir_all(cards_dir);
    if let Ok(json) = serde_json::to_vec(cards) {
        let tmp = cards_file.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, cards_file);
        } else {
            let _ = fs::write(cards_file, &json);
        }
    }
    CARDS_CACHE_REV.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

fn dms_mem_cache() -> &'static RwLock<HashMap<PathBuf, (u64, Arc<Vec<DmMessage>>, bool)>> {
    static DMS_MEM: OnceLock<RwLock<HashMap<PathBuf, (u64, Arc<Vec<DmMessage>>, bool)>>> = OnceLock::new();
    DMS_MEM.get_or_init(|| RwLock::new(HashMap::new()))
}

fn has_active_timed_dm_game(msgs: &[DmMessage]) -> bool {
    msgs.iter().any(|m| {
        m.game.as_ref().map(|g| g.phase == "playing" && g.started_at_unix > 0).unwrap_or(false)
            || m.draw_game.as_ref().map(|g| g.phase == "playing" && g.started_at_unix > 0).unwrap_or(false)
            || m.poker_game.as_ref().map(|g| g.phase == "playing" || g.phase == "reveal").unwrap_or(false)
    })
}

fn load_dms_cached(dms_file: &Path) -> Vec<DmMessage> {
    let sig = file_mtime_sig(dms_file);
    let cache = dms_mem_cache();
    if let Ok(r) = cache.read() {
        if let Some((csig, arc, _)) = r.get(dms_file) {
            if *csig == sig {
                return (**arc).clone();
            }
        }
    }
    let loaded: Vec<DmMessage> = if sig == 0 {
        Vec::new()
    } else {
        fs::read_to_string(dms_file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    };
    let has_timed = has_active_timed_dm_game(&loaded);
    if let Ok(mut w) = cache.write() {
        w.insert(dms_file.to_path_buf(), (sig, Arc::new(loaded.clone()), has_timed));
    }
    loaded
}

fn dms_cached_has_active_timed_game(dms_file: &Path) -> Option<bool> {
    let sig = file_mtime_sig(dms_file);
    dms_mem_cache()
        .read()
        .ok()
        .and_then(|r| r.get(dms_file).filter(|(csig, _, _)| *csig == sig).map(|(_, _, ht)| *ht))
}

fn save_dms_cached(dms_file: &Path, dms: &[DmMessage]) {
    if let Ok(json) = serde_json::to_vec(dms) {
        let tmp = dms_file.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, dms_file);
        } else {
            let _ = fs::write(dms_file, &json);
        }
    }
    let sig = file_mtime_sig(dms_file);
    let has_timed = has_active_timed_dm_game(dms);
    if let Ok(mut w) = dms_mem_cache().write() {
        w.insert(dms_file.to_path_buf(), (sig, Arc::new(dms.to_vec()), has_timed));
    }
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

        let load_cards = || -> Vec<MingoCard> { load_cards_cached(&app_root, &cur_acct) };
        let save_cards = |cards: &[MingoCard]| { save_cards_cached(&cards_dir, &cards_file, cards) };

        // GET /api/cards
        if method == Method::Get && path_only == "/api/cards" {
            let cards = load_cards();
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
            let mut cards = load_cards();
            cards.insert(0, cloned.clone());
            save_cards(&cards);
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
                    *st.user_mut(&caller_acct_id).data.anki_card_counts.entry(cloned.source_id.clone()).or_insert(0) += 1;
                    dirty = true;
                }
                if cloned.anki_synced
                    && st.user_ref(&caller_acct_id).data.config.anki.auto_sync_vocab
                    && !canon_target.is_empty()
                    && crate::vocab::has_jp_char(&canon_target)
                    && !st.user_ref(&caller_acct_id).vocab.known.contains(&canon_target)
                    && !st.user_ref(&caller_acct_id).vocab.ignored.contains(&canon_target)
                {
                    st.user_mut(&caller_acct_id).vocab.set_status(&canon_target, "learning");
                    if let Some(ref mut sess) = st.user_mut(&caller_acct_id).active_session {
                        if !sess.learning_words.contains(&canon_target) {
                            sess.learning_words.push(canon_target.clone());
                        }
                    }
                    vocab_dirty = true;
                    dirty = true;
                }
                let rev = if vocab_dirty {
                    st.save_vocab_and_profile_for(&caller_acct_id)
                } else {
                    if dirty { st.save_account(&caller_acct_id); }
                    st.vocab_rev(&cur_acct)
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
            save_cards(&cards);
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
                    let _ = st.ensure_loaded_account(&cur_acct);
                    if !canon.is_empty()
                        && crate::vocab::has_jp_char(&canon)
                        && !st.user_ref(&caller_acct_id).vocab.known.contains(&canon)
                        && !st.user_ref(&caller_acct_id).vocab.ignored.contains(&canon)
                        && !st.user_ref(&caller_acct_id).vocab.learning.contains(&canon)
                    {
                        st.user_mut(&caller_acct_id).vocab.set_status(&canon, "learning");
                        if let Some(ref mut sess) = st.user_mut(&caller_acct_id).active_session {
                            if !sess.learning_words.contains(&canon) {
                                sess.learning_words.push(canon.clone());
                            }
                        }
                        let rev = st.save_vocab_and_profile_for(&caller_acct_id);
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
                        if let Some(v) = st.user_mut(&caller_acct_id).data.anki_card_counts.get_mut(&src_id) {
                            *v = v.saturating_sub(1);
                        }
                        st.save_account(&caller_acct_id);
                    }
                    st.user_ref(&caller_acct_id).data.anki_card_counts.clone()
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

            let (def_mode, def_scope, include_translation, app_root_t, media_root_t, gemini_key_t) = {
                let st = state_arc.lock().unwrap();
                let a = &st.user_ref(&caller_acct_id).data.config.anki;
                (
                    a.card_mode.clone(),
                    a.card_scope.clone(),
                    a.include_translation,
                    st.app_root.clone(),
                    st.media_root.clone(),
                    st.gemini_api_key_for(&caller_acct_id),
                )
            };
            let card_mode_in = v["card_mode"].as_str().filter(|s| *s == "audio" || *s == "reading").unwrap_or(&def_mode).to_string();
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

            let mut cards = load_cards();
            cards.insert(0, card.clone());
            save_cards(&cards);
            if !job_id.is_empty() {
                state_arc.lock().unwrap().card_job_progress.remove(&job_id);
            }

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
                let _ = st.ensure_loaded_account(&cur_acct);
                let mut dirty = false;
                let mut vocab_dirty = false;
                let mut newly_learning: Vec<String> = Vec::new();
                if !source_id.is_empty() {
                    *st.user_mut(&caller_acct_id).data.anki_card_counts.entry(source_id).or_insert(0) += 1;
                    dirty = true;
                }
                // Immediately promote all respective previously-unknown words on this card to `learning`!
                for cw in learn_candidates {
                    let already_known = st.user_ref(&caller_acct_id).vocab.known.contains(&cw);
                    let already_ign = st.user_ref(&caller_acct_id).vocab.ignored.contains(&cw);
                    let already_lrn = st.user_ref(&caller_acct_id).vocab.learning.contains(&cw);
                    if !already_known && !already_ign && !already_lrn {
                        st.user_mut(&caller_acct_id).vocab.set_status(&cw, "learning");
                        if let Some(ref mut sess) = st.user_mut(&caller_acct_id).active_session {
                            if !sess.learning_words.contains(&cw) {
                                sess.learning_words.push(cw.clone());
                            }
                        }
                        newly_learning.push(cw);
                        vocab_dirty = true;
                        dirty = true;
                    }
                }
                let rev = if vocab_dirty {
                    st.save_vocab_and_profile_for(&caller_acct_id)
                } else {
                    if dirty { st.save_account(&caller_acct_id); }
                    st.vocab_rev(&cur_acct)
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
                "total": cards.len(),
                "anki_card_counts": counts,
                "vocab": vocab_snap,
                "vocab_rev": vocab_rev,
                "canonical_target": canon_target_out,
                "newly_learning": newly_learning_out,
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
        // Ultra-fast O(1) `?if_ver=` short-circuit BEFORE building peer histories or touching dms.json!
        if method == Method::Get && path_only == "/api/dms" {
            let mut if_ver_fast: Option<u64> = None;
            for kv in query.split('&') {
                if let Some((k, v)) = kv.split_once('=') {
                    if k == "if_ver" {
                        if let Ok(n) = v.trim().parse::<u64>() {
                            if_ver_fast = Some(n);
                        }
                    }
                }
            }
            if let Some(cv) = if_ver_fast {
                let now_u = timeutil::now_unix_secs();
                let fast_hit = {
                    let st = state_arc.lock().unwrap();
                    let dms_p = st.app_root.join("data").join("dms.json");
                    if cv == st.dm_version && dms_cached_has_active_timed_game(&dms_p) == Some(false) {
                        let rooms = build_party_rooms_map(&st, now_u.max(0) as u64);
                        Some((st.dm_version, st.presences.clone(), rooms))
                    } else {
                        None
                    }
                };
                if let Some((dm_ver, presences, party_rooms)) = fast_hit {
                    respond_json(req, 200, &serde_json::json!({
                        "unchanged": true,
                        "ver": dm_ver,
                        "presences": presences,
                        "party_rooms": party_rooms,
                        "now_unix": now_u,
                    }));
                    return;
                }
            }
        }
        let (app_root, cur_acct, peers, _auto_share_to) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let my_id = caller_acct_id.clone();
            let today_day = timeutil::today_local_day_index();
            let peer_list: Vec<serde_json::Value> = st
                .accounts
                .accounts
                .iter()
                .filter(|a| a.id != my_id)
                .map(|a| {
                    let sum_today = |hist: &[crate::models::HistoryEntry]| -> u64 {
                        hist.iter()
                            .filter(|h| {
                                timeutil::parse_rfc3339_unix(&h.started_at)
                                    .map(|u| timeutil::local_day_index(u) == today_day)
                                    .unwrap_or(false)
                            })
                            .map(|h| h.duration_secs)
                            .sum()
                    };
                    let today_secs: u64 = if let Some(sess) = st.loaded_users.get(&a.id) {
                        sum_today(&sess.data.history)
                    } else {
                        let p = st.get_profile_live(&a.id);
                        sum_today(&p.history)
                    };
                    serde_json::json!({
                        "id": a.id,
                        "username": a.username,
                        "display_name": a.display_name,
                        "avatar_color": a.avatar_color,
                        "avatar_url": a.avatar_url,
                        "today_secs": today_secs,
                    })
                })
                .collect();
            (
                st.app_root.clone(),
                my_id,
                peer_list,
                st.user_ref(&caller_acct_id).data.config.dm_auto_share_to.clone(),
            )
        };
        static DM_IO_LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();
        let dms_file = app_root.join("data").join("dms.json");
        let load_dms = || -> Vec<DmMessage> { load_dms_cached(&dms_file) };
        let save_dms = |dms: &[DmMessage]| { save_dms_cached(&dms_file, dms) };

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

        // Sango Poker Simultaneous Round Resolver: resolves one card immediately when BOTH players lock in
        // (or the shared clock expires), applies real Known -> Learning demotions on disk, and tallies steals & LARPs!
        let resolve_poker_round = |pg: &mut crate::models::DmPokerGame, idx: usize, from_a: &str, to_a: &str, now_u: u64| {
            if idx >= pg.cards.len() { return; }
            if !pg.cards[idx].outcome.is_empty() { return; } // Already resolved!

            let (known_a_set, known_b_set) = {
                let st = state_arc.lock().unwrap();
                (
                    st.get_profile_live(from_a).vocab.known,
                    st.get_profile_live(to_a).vocab.known,
                )
            };

            let mut demote_a: Option<String> = None;
            let mut demote_b: Option<String> = None;
            let mut keep_known_a: Option<String> = None;
            let mut keep_known_b: Option<String> = None;

            {
                let card = &mut pg.cards[idx];
                let a_ok = card.answers.get(from_a).map(|x| x.correct).unwrap_or(false);
                let b_ok = card.answers.get(to_a).map(|x| x.correct).unwrap_or(false);
                card.demoted_accounts.clear();
                card.stolen_by.clear();

                let a_claimed = known_a_set.contains(&card.word) || card.claim_scope == "shared" || card.claim_scope == from_a;
                let b_claimed = known_b_set.contains(&card.word) || card.claim_scope == "shared" || card.claim_scope == to_a;

                if a_ok && !b_ok {
                    card.outcome = "steal".to_string();
                    card.stolen_by = from_a.to_string();
                    keep_known_a = Some(card.word.clone());
                    if b_claimed {
                        demote_b = Some(card.word.clone());
                        card.demoted_accounts.push(to_a.to_string());
                    }
                    pg.dealer_line = format!("R{} · STOLEN ⚡", idx + 1);
                } else if b_ok && !a_ok {
                    card.outcome = "steal".to_string();
                    card.stolen_by = to_a.to_string();
                    keep_known_b = Some(card.word.clone());
                    if a_claimed {
                        demote_a = Some(card.word.clone());
                        card.demoted_accounts.push(from_a.to_string());
                    }
                    pg.dealer_line = format!("R{} · STOLEN ⚡", idx + 1);
                } else if a_ok && b_ok {
                    card.outcome = "verified".to_string();
                    pg.dealer_line = format!("R{} · CLEAN SPLIT", idx + 1);
                } else {
                    card.outcome = "double_larp".to_string();
                    if a_claimed {
                        demote_a = Some(card.word.clone());
                        card.demoted_accounts.push(from_a.to_string());
                    }
                    if b_claimed {
                        demote_b = Some(card.word.clone());
                        card.demoted_accounts.push(to_a.to_string());
                    }
                    pg.dealer_line = format!("R{} · DOUBLE LARP", idx + 1);
                }
            }

            // Recompute live running scores across all resolved cards
            let mut steals_a = 0u32;
            let mut steals_b = 0u32;
            let mut correct_a = 0u32;
            let mut correct_b = 0u32;
            let mut larp_a = 0u32;
            let mut larp_b = 0u32;
            let mut ms_a = 0u64;
            let mut ms_b = 0u64;
            for c in &pg.cards {
                if c.outcome.is_empty() { continue; }
                if let Some(a) = c.answers.get(from_a) {
                    if a.correct { correct_a += 1; ms_a = ms_a.saturating_add(a.elapsed_ms); }
                }
                if let Some(b) = c.answers.get(to_a) {
                    if b.correct { correct_b += 1; ms_b = ms_b.saturating_add(b.elapsed_ms); }
                }
                if c.stolen_by == from_a { steals_a += 1; }
                else if c.stolen_by == to_a { steals_b += 1; }
                if c.demoted_accounts.iter().any(|u| u == from_a) { larp_a += 1; }
                if c.demoted_accounts.iter().any(|u| u == to_a) { larp_b += 1; }
            }
            pg.steals.clear();
            pg.steals.insert(from_a.to_string(), steals_a);
            pg.steals.insert(to_a.to_string(), steals_b);
            pg.correct_counts.clear();
            pg.correct_counts.insert(from_a.to_string(), correct_a);
            pg.correct_counts.insert(to_a.to_string(), correct_b);
            pg.larp_counts.clear();
            pg.larp_counts.insert(from_a.to_string(), larp_a);
            pg.larp_counts.insert(to_a.to_string(), larp_b);

            // Apply real vocab demotions (Known -> Learning) atomically on disk!
            if demote_a.is_some() || demote_b.is_some() || keep_known_a.is_some() || keep_known_b.is_some() {
                let mut st = state_arc.lock().unwrap();
                if demote_a.is_some() || keep_known_a.is_some() {
                    let _ = st.ensure_loaded_account(from_a);
                    if let Some(ref w) = demote_a { st.user_mut(from_a).vocab.set_status(w, "learning"); }
                    if let Some(ref w) = keep_known_a { st.user_mut(from_a).vocab.set_status(w, "known"); }
                    let _ = st.save_vocab_and_profile_for(from_a);
                }
                if demote_b.is_some() || keep_known_b.is_some() {
                    let _ = st.ensure_loaded_account(to_a);
                    if let Some(ref w) = demote_b { st.user_mut(to_a).vocab.set_status(w, "learning"); }
                    if let Some(ref w) = keep_known_b { st.user_mut(to_a).vocab.set_status(w, "known"); }
                    let _ = st.save_vocab_and_profile_for(to_a);
                }
            }

            // Final round -> settle match immediately; otherwise enter 4-second cyber reveal beat!
            if idx + 1 >= pg.cards.len() {
                pg.phase = "finished".to_string();
                pg.turn_owner.clear();
                pg.card_started_at_unix = 0;
                pg.reveal_started_at_unix = 0;
                if !pg.completed_by.iter().any(|u| u == from_a) { pg.completed_by.push(from_a.to_string()); }
                if !pg.completed_by.iter().any(|u| u == to_a) { pg.completed_by.push(to_a.to_string()); }
                pg.winner_id = if steals_a > steals_b {
                    from_a.to_string()
                } else if steals_b > steals_a {
                    to_a.to_string()
                } else if correct_a > correct_b {
                    from_a.to_string()
                } else if correct_b > correct_a {
                    to_a.to_string()
                } else if correct_a > 0 && ms_a != ms_b {
                    if ms_a < ms_b { from_a.to_string() } else { to_a.to_string() }
                } else {
                    String::new()
                };
                let total_larps = larp_a + larp_b;
                pg.dealer_line = if total_larps == 0 {
                    "CLEAN TABLE · 0 LARPS".to_string()
                } else {
                    format!("SHOWDOWN · {} LARP{}", total_larps, if total_larps == 1 { "" } else { "S" })
                };
            } else {
                pg.phase = "reveal".to_string();
                pg.reveal_started_at_unix = now_u;
                pg.card_started_at_unix = 0;
            }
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
            if let Some(ref mut pg) = m.poker_game {
                let cur_idx = pg.current_card_idx;
                for (idx, card) in pg.cards.iter_mut().enumerate() {
                    card.locked_players = card.answers.keys().cloned().collect();
                    if pg.phase == "finished" {
                        continue;
                    }
                    // Already-resolved rounds (past cards OR active card during "reveal") are fully visible!
                    let card_resolved = !card.outcome.is_empty()
                        || idx < cur_idx
                        || (pg.phase == "reveal" && idx == cur_idx);
                    if card_resolved {
                        continue;
                    }
                    // Unresolved card: NEVER leak opponent's choice!
                    card.answers.retain(|u, _| u == viewer);
                    let viewer_answered = card.answers.contains_key(viewer);
                    let live_now = pg.phase == "playing"
                        && idx == cur_idx
                        && pg.card_started_at_unix > 0
                        && now_u >= pg.card_started_at_unix;
                    if live_now {
                        if !viewer_answered {
                            // Active flipped card: show word & 4 deceptive choices, hide answer key!
                            card.reading.clear();
                            card.meaning.clear();
                            card.correct_idx = -1;
                        }
                        // If viewer already locked in, keep reading/meaning/correct_idx so they get instant personal feedback!
                    } else {
                        // Face-down card or 3-2-1 countdown: strip word, choices, answer key!
                        card.word.clear();
                        card.reading.clear();
                        card.meaning.clear();
                        card.choices.clear();
                        card.correct_idx = -1;
                    }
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
            let _dm_io_guard = DM_IO_LOCK.get_or_init(|| std::sync::Mutex::new(())).lock().unwrap();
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
                if let Some(ref mut pg) = m.poker_game {
                    if pg.phase == "playing" && pg.card_started_at_unix > 0 {
                        let dur = pg.per_card_secs.max(8);
                        if now_unix >= pg.card_started_at_unix.saturating_add(dur) {
                            let idx = pg.current_card_idx;
                            if idx < pg.cards.len() {
                                for uid in [&from_a, &to_a] {
                                    if !pg.cards[idx].answers.contains_key(uid) {
                                        pg.cards[idx].answers.insert(uid.clone(), crate::models::DmPokerAnswer {
                                            choice_idx: -1,
                                            correct: false,
                                            folded: false,
                                            timed_out: true,
                                            elapsed_ms: dur * 1000,
                                        });
                                    }
                                }
                                resolve_poker_round(pg, idx, &from_a, &to_a, now_unix);
                                expired_any = true;
                            }
                        }
                    } else if pg.phase == "reveal" && pg.reveal_started_at_unix > 0 {
                        // Snappy 3-second auto-advance between simultaneous rounds!
                        if now_unix >= pg.reveal_started_at_unix.saturating_add(3) {
                            let next_idx = pg.current_card_idx + 1;
                            if next_idx < pg.cards.len() {
                                pg.current_card_idx = next_idx;
                                pg.phase = "playing".to_string();
                                pg.card_started_at_unix = now_unix.saturating_add(1);
                                pg.reveal_started_at_unix = 0;
                                pg.dealer_line = format!("R{} · LIVE", next_idx + 1);
                            } else {
                                pg.phase = "finished".to_string();
                                pg.reveal_started_at_unix = 0;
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
            let mut larp_totals: HashMap<String, u32> = HashMap::new();
            let mut poker_steals: HashMap<String, u32> = HashMap::new();
            for m in &all {
                if let Some(ref pg) = m.poker_game {
                    if pg.phase == "finished" {
                        for (uid, cnt) in &pg.larp_counts {
                            *larp_totals.entry(uid.clone()).or_insert(0) += *cnt;
                        }
                        for (uid, cnt) in &pg.steals {
                            *poker_steals.entry(uid.clone()).or_insert(0) += *cnt;
                        }
                    }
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
                "larp_totals": larp_totals,
                "poker_steals": poker_steals,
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
                poker_game: None,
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
                        st.user_mut(&caller_acct_id).vocab.set_status(&word, "unknown");
                    }
                    if !target_w.is_empty() && crate::vocab::has_jp_char(&target_w) {
                        st.user_mut(&caller_acct_id).vocab.set_status(&target_w, "known");
                    }
                    if let Some(ref mut sess) = st.user_mut(&caller_acct_id).active_session {
                        if !sess.known_words.contains(&target_w) {
                            sess.known_words.push(target_w.clone());
                            sess.words_marked_known = sess.known_words.len() as u32;
                        }
                    }
                } else {
                    st.user_mut(&caller_acct_id).vocab.set_status(&word, "unknown");
                    if target_w != word {
                        st.user_mut(&caller_acct_id).vocab.set_status(&target_w, "unknown");
                    }
                }
                let rev = st.save_vocab_and_profile_for(&caller_acct_id);
                st.dm_version = st.dm_version.saturating_add(1);
                (st.dm_version, st.user_ref(&caller_acct_id).vocab.clone(), rev)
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
                    st.user_mut(&caller_acct_id).vocab.set_status(target_w, "known");
                }
                let rev = st.save_vocab_and_profile_for(&caller_acct_id);
                st.dm_version = st.dm_version.saturating_add(1);
                let mn = st.accounts.accounts.iter().find(|a| a.id == cur_acct).map(|a| a.display_name.clone()).unwrap_or_else(|| "Player".into());
                let pn = st.accounts.accounts.iter().find(|a| a.id == peer_id).map(|a| a.display_name.clone()).unwrap_or_else(|| "Friend".into());
                (st.dm_version, st.user_ref(&caller_acct_id).vocab.clone(), rev, mn, pn)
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
                    poker_game: None,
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
                poker_game: None,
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

        // ================= SANGO POKER (珊瑚ポーカー) — INVERTED PURPLE-HIGHLIGHT LARP DEALER =================
        let build_poker_deck = |acct_a: &str, acct_b: &str, card_count: usize| -> Vec<crate::models::DmPokerCard> {
            let (vocab_a, vocab_b, jm_arc, fr_arc, app_root) = {
                let st = state_arc.lock().unwrap();
                (
                    st.get_profile_live(acct_a).vocab,
                    st.get_profile_live(acct_b).vocab,
                    Arc::clone(&st.jmdict),
                    Arc::clone(&st.freq),
                    st.app_root.clone(),
                )
            };
            let load_mined_words = |aid: &str| -> HashSet<String> {
                let p = app_root.join("data").join("cards").join(aid).join("cards.json");
                let cards: Vec<MingoCard> = fs::read_to_string(&p)
                    .ok()
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default();
                cards.into_iter().map(|c| c.target_word).collect()
            };
            let mined_a = load_mined_words(acct_a);
            let mined_b = load_mined_words(acct_b);

            // Remember EVERY previously bluff-called Sango Poker card across all past matches!
            // Proved cards drop way down in suspicion (~99% -> ~12%), and previously dealt cards get strong cooldown!
            let mut proved_by_a: HashMap<String, u32> = HashMap::new();
            let mut proved_by_b: HashMap<String, u32> = HashMap::new();
            let mut dealt_between: HashMap<String, u32> = HashMap::new();
            for dm in load_dms() {
                let is_pair = (dm.from_account == acct_a && dm.to_account == acct_b)
                    || (dm.from_account == acct_b && dm.to_account == acct_a);
                if let Some(pg) = dm.poker_game {
                    if pg.phase == "declined" { continue; }
                    for card in pg.cards {
                        if card.word.is_empty() { continue; }
                        if is_pair && (!card.outcome.is_empty() || pg.phase == "finished" || pg.phase == "playing" || pg.phase == "reveal") {
                            *dealt_between.entry(card.word.clone()).or_insert(0) += 1;
                        }
                        if card.answers.get(acct_a).map(|a| a.correct).unwrap_or(false) {
                            *proved_by_a.entry(card.word.clone()).or_insert(0) += 1;
                        }
                        if card.answers.get(acct_b).map(|a| a.correct).unwrap_or(false) {
                            *proved_by_b.entry(card.word.clone()).or_insert(0) += 1;
                        }
                    }
                }
            }

            let jm_g = jm_arc.lock().unwrap();
            let fr_g = fr_arc.lock().unwrap();
            let jm_ref = jm_g.as_ref();
            let fr_ref = fr_g.as_ref();

            // Single Source of Truth: KnownWordEngine powers Purple Highlighting, Sus/Bluff/LARP cards, AND Flex!
            // Priority Purple highlights UNKNOWN words with HIGH P(knows);
            // Sango Poker deals KNOWN words with LOWEST P(knows) -> HIGHEST larp_prob = 1.0 - P(knows)!
            let engine_a = crate::knowledge::KnownWordEngine::new(&vocab_a, jm_ref, fr_ref);
            let engine_b = crate::knowledge::KnownWordEngine::new(&vocab_b, jm_ref, fr_ref);

            let clean_gloss = |raw: &str| -> String {
                let mut s = raw.trim().to_string();
                if let Some(pos) = s.find(" (e.g.") {
                    s.truncate(pos);
                }
                if s.chars().count() > 54 {
                    s = s.chars().take(52).collect::<String>().trim_end().to_string() + "…";
                }
                s
            };

            // Strictly classify glosses into 4 grammatical buckets so fake choices NEVER mix POS:
            // 0 = pure English verb ("to ..."), 1 = adjective, 2 = noun, 3 = adverb!
            let classify_pos = |gloss: &str, pos_list: &[String]| -> u8 {
                let gl = gloss.trim().to_ascii_lowercase();
                if gl.starts_with("to ") {
                    return 0;
                }
                let pos_l: Vec<String> = pos_list.iter().map(|p| p.to_ascii_lowercase()).collect();
                let has_adv = pos_l.iter().any(|p| p.contains("adverb") || p == "adv" || p == "adv-to");
                let has_adj = pos_l.iter().any(|p| p.contains("adj") || p == "adj-i" || p == "adj-na" || p == "adj-no");
                let has_noun = pos_l.iter().any(|p| p.contains("noun") || p == "n" || p.starts_with("n-"));
                if has_adv && !has_noun && !has_adj {
                    3
                } else if has_adj && !has_noun {
                    1
                } else if has_noun {
                    2
                } else if has_adv {
                    3
                } else if has_adj {
                    1
                } else {
                    2
                }
            };
            let is_kanji_ch = |ch: char| -> bool { ('\u{4E00}'..='\u{9FFF}').contains(&ch) };

            struct Cand {
                word: String,
                reading: String,
                meaning: String,
                pos_bucket: u8,
                freq_rank: u32,
                larp_pct: u8,
                sort_score: f64,
                claim_scope: String,
                sus_tag: String,
            }

            let mut cands: Vec<Cand> = Vec::new();
            let mut distractor_bank: Vec<(String, String, u8)> = Vec::new(); // (word, concise gloss, pos_bucket)
            let mut seen: HashSet<String> = HashSet::new();

            // Gather canonical union of both players' Known words via the SAME KnownWordEngine as Flex & Purple Highlighting!
            let cmp_ab = crate::knowledge::KnownWordEngine::compare_known_spaces(&engine_a, &engine_b);
            let mut all_known: Vec<(String, bool, bool)> = Vec::new();
            for w in cmp_ab.shared_known {
                if seen.insert(w.clone()) {
                    all_known.push((w, true, true));
                }
            }
            for w in cmp_ab.only_a {
                if seen.insert(w.clone()) {
                    all_known.push((w, true, false));
                }
            }
            for w in cmp_ab.only_b {
                if seen.insert(w.clone()) {
                    all_known.push((w, false, true));
                }
            }

            for (w, in_a, in_b) in all_known {
                let clen = w.chars().count();
                if clen == 0 || clen > 8 || !crate::vocab::has_jp_char(&w) {
                    continue;
                }
                let Some(jm) = jm_ref else { continue; };
                let Some(top) = jm.lookup(&w, &w, &w, "", None).into_iter().next() else { continue; };
                let all_pos: Vec<String> = top.senses.iter().flat_map(|s| s.pos.clone()).collect();
                let is_grammar = all_pos.iter().any(|p| {
                    p.contains("particle")
                        || p.contains("auxiliary")
                        || p.contains("prefix")
                        || p.contains("suffix")
                        || p.contains("conjunction")
                        || p.contains("interjection")
                        || p.contains("pronoun")
                });
                let raw_gloss = top.senses.iter()
                    .find_map(|s| {
                        let g = s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; ");
                        if g.trim().len() >= 3 { Some(g) } else { None }
                    })
                    .unwrap_or_default();
                let meaning = clean_gloss(&raw_gloss);
                if meaning.len() < 3 {
                    continue;
                }
                let pos_bucket = classify_pos(&meaning, &all_pos);
                distractor_bank.push((w.clone(), meaning.clone(), pos_bucket));
                if is_grammar {
                    continue;
                }

                let reading = if top.reading.is_empty() { w.clone() } else { top.reading.clone() };
                let freq_rank = fr_ref
                    .and_then(|f| f.jpdb_rank_with_reading(&w, &reading).or_else(|| f.jpdb_rank(&w)))
                    .unwrap_or(0);
                // Skip ultra-basic top-350 words if we have richer claims, unless forced
                let mut p_a = if in_a { engine_a.predict_known_prob(&w, &reading) } else { 1.0 };
                let mut p_b = if in_b { engine_b.predict_known_prob(&w, &reading) } else { 1.0 };
                let pa_proved = *proved_by_a.get(&w).unwrap_or(&0);
                let pb_proved = *proved_by_b.get(&w).unwrap_or(&0);
                let prev_dealt = *dealt_between.get(&w).unwrap_or(&0);
                if pa_proved > 0 {
                    p_a = 1.0 - (1.0 - p_a) * 0.12_f64.powi(pa_proved.min(6) as i32);
                }
                if pb_proved > 0 {
                    p_b = 1.0 - (1.0 - p_b) * 0.12_f64.powi(pb_proved.min(6) as i32);
                }
                let shared = in_a && in_b;
                let p_expected = if shared { p_a.min(p_b) } else if in_a { p_a } else { p_b };

                // Inverted Priority Purple probability: higher = MORE suspicious!
                // Previously bluff-called / proved cards drop WAY down so the Dealer always surfaces fresh sus words!
                let mut larp_prob = (1.0 - p_expected).clamp(0.02, 0.99);
                let has_anki = (in_a && mined_a.contains(&w)) || (in_b && mined_b.contains(&w));
                if !has_anki && prev_dealt == 0 && pa_proved == 0 && pb_proved == 0 {
                    larp_prob = (larp_prob + 0.04).min(0.99);
                }
                if prev_dealt > 0 {
                    larp_prob = (larp_prob * 0.35_f64.powi(prev_dealt.min(5) as i32)).clamp(0.01, 0.99);
                }
                let has_kanji = w.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c));
                let larp_pct = (larp_prob * 100.0).round().clamp(1.0, 99.0) as u8;

                let mut sort_score = larp_prob;
                if shared { sort_score += 2.0; } // Always prioritize Shared Known Words first!
                if has_kanji { sort_score += 0.12; }
                if freq_rank > 0 && freq_rank <= 350 { sort_score -= 0.45; }
                if prev_dealt > 0 { sort_score -= 1.40 * (prev_dealt as f64); }
                if (shared && pa_proved > 0 && pb_proved > 0) || (!shared && (pa_proved > 0 || pb_proved > 0)) {
                    sort_score -= 1.80;
                }

                let claim_scope = if shared {
                    "shared".to_string()
                } else if in_a {
                    acct_a.to_string()
                } else {
                    acct_b.to_string()
                };
                let sus_tag = if larp_pct >= 90 && shared {
                    "HIGH SUS".to_string()
                } else if freq_rank == 0 || freq_rank >= 8000 {
                    "RARE CLAIM".to_string()
                } else if !has_anki && shared {
                    "NO ANKI CARD".to_string()
                } else if shared {
                    "SHARED CLAIM".to_string()
                } else {
                    "CALLED BLUFF".to_string()
                };

                cands.push(Cand {
                    word: w,
                    reading,
                    meaning,
                    pos_bucket,
                    freq_rank,
                    larp_pct,
                    sort_score,
                    claim_scope,
                    sus_tag,
                });
            }

            if cands.is_empty() {
                return Vec::new();
            }

            cands.sort_by(|a, b| {
                b.sort_score
                    .partial_cmp(&a.sort_score)
                    .unwrap_or(std::cmp::Ordering::Equal)
                    .then_with(|| b.freq_rank.cmp(&a.freq_rank))
            });

            // Deterministic-entropy shuffle inside the top sus tier so every rematch deals fresh suspected LARPs!
            let mut rng = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos() as u64)
                .unwrap_or(0x9E37_79B9_7F4A_7C15);
            let mut next_u64 = || -> u64 {
                rng ^= rng << 13;
                rng ^= rng >> 7;
                rng ^= rng << 17;
                rng
            };

            let shared_cnt = cands.iter().filter(|c| c.claim_scope == "shared").count();
            let pool_len = if shared_cnt >= card_count {
                shared_cnt.min(card_count * 6).max(card_count)
            } else {
                cands.len().min(card_count * 6).max(card_count.min(cands.len()))
            };
            let mut top_slice: Vec<Cand> = cands.into_iter().take(pool_len).collect();
            for i in (1..top_slice.len()).rev() {
                let j = (next_u64() as usize) % (i + 1);
                top_slice.swap(i, j);
            }
            let mut chosen: Vec<Cand> = top_slice.into_iter().take(card_count).collect();
            // Sort dealt hand by larp_pct desc so the Ace is ALWAYS the #1 most suspicious LARP card!
            chosen.sort_by(|a, b| b.larp_pct.cmp(&a.larp_pct).then_with(|| b.freq_rank.cmp(&a.freq_rank)));

            const FALLBACK_VERBS: &[&str] = &[
                "to hesitate; to waver",
                "to negotiate; to bargain",
                "to postpone; to defer",
                "to unravel; to untangle",
                "to scrutinize; to examine closely",
                "to subside; to die down",
            ];
            const FALLBACK_ADJ: &[&str] = &[
                "stubborn; obstinate",
                "ambiguous; vague",
                "fragile; brittle",
                "meticulous; thorough",
                "abrupt; sudden",
                "reluctant; unwilling",
            ];
            const FALLBACK_ADVERBS: &[&str] = &[
                "gradually; little by little",
                "suddenly; unexpectedly",
                "deliberately; on purpose",
                "completely; utterly",
                "barely; narrowly",
                "immediately; at once",
            ];
            const FALLBACK_NOUNS: &[&str] = &[
                "contradiction; inconsistency",
                "atmosphere; ambiance",
                "relief; peace of mind",
                "coincidence; by chance",
                "pretense; putting on airs",
                "misunderstanding; wrong impression",
            ];
            let suits = ["spade", "heart", "diamond", "club"];
            let ranks = ["A", "K", "Q", "J", "10", "9", "8"];

            let mut deck: Vec<crate::models::DmPokerCard> = Vec::with_capacity(chosen.len());
            for (idx, c) in chosen.into_iter().enumerate() {
                let true_lower = c.meaning.to_ascii_lowercase();
                let true_tokens: HashSet<String> = true_lower
                    .split(|ch: char| !ch.is_ascii_alphabetic())
                    .filter(|t| t.len() >= 4 && !matches!(*t, "with" | "from" | "that" | "this" | "into" | "onto" | "about"))
                    .map(|t| t.to_string())
                    .collect();
                let true_len = c.meaning.chars().count() as i32;
                let mut choices: Vec<String> = vec![c.meaning.clone()];

                let is_good_trap = |dg: &str, existing: &[String]| -> bool {
                    let dl = dg.trim().to_ascii_lowercase();
                    if dl.len() < 3 || dl == true_lower || dl.contains(&true_lower) || true_lower.contains(&dl) {
                        return false;
                    }
                    // Reject synonyms sharing significant content words with the true gloss
                    for tok in dl.split(|ch: char| !ch.is_ascii_alphabetic()) {
                        if tok.len() >= 4 && true_tokens.contains(tok) {
                            return false;
                        }
                    }
                    !existing.iter().any(|x| x.eq_ignore_ascii_case(dg))
                };

                // TIER 1 (DIABOLICAL KANJI-OVERLAP TRAPS):
                // Mine JMDict words that share an EXACT kanji with the card AND match the same grammatical POS!
                // If a LARPer tries to guess from the kanji components (e.g. 金+玉 -> "gold coin; gem"), they get caught!
                let mut kanji_traps_same_pos: Vec<String> = Vec::new();
                if let Some(jm) = jm_ref {
                    let kanjis: Vec<char> = c.word.chars().filter(|ch| is_kanji_ch(*ch)).collect();
                    for kch in kanjis.iter().take(3) {
                        let hits = jm.search_dictionary(&kch.to_string(), &[], fr_ref, 36);
                        for ent in hits {
                            if ent.word == c.word || ent.reading == c.reading { continue; }
                            if !ent.word.contains(*kch) { continue; }
                            let e_pos: Vec<String> = ent.senses.iter().flat_map(|s| s.pos.clone()).collect();
                            let raw_g = ent.senses.iter()
                                .find_map(|s| {
                                    let g = s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; ");
                                    if g.trim().len() >= 3 { Some(g) } else { None }
                                })
                                .unwrap_or_default();
                            let cg = clean_gloss(&raw_g);
                            if cg.len() < 3 { continue; }
                            let pb = classify_pos(&cg, &e_pos);
                            let len_diff = (cg.chars().count() as i32 - true_len).abs();
                            if len_diff > 28 { continue; }
                            if pb == c.pos_bucket {
                                kanji_traps_same_pos.push(cg);
                            }
                        }
                    }
                }
                // Shuffle Tier 1 kanji traps for variety
                for i in (1..kanji_traps_same_pos.len()).rev() {
                    let j = (next_u64() as usize) % (i + 1);
                    kanji_traps_same_pos.swap(i, j);
                }
                for trap in &kanji_traps_same_pos {
                    if choices.len() >= 4 { break; }
                    if is_good_trap(trap, &choices) { choices.push(trap.clone()); }
                }

                // TIER 2 (SAME-POS + SIMILAR-LENGTH TRAPS FROM PLAYERS' OWN KNOWN VOCAB!)
                let mut tries = 0usize;
                while choices.len() < 4 && !distractor_bank.is_empty() && tries < 120 {
                    tries += 1;
                    let pick_i = (next_u64() as usize) % distractor_bank.len();
                    let (ref dw, ref dg, dpos) = distractor_bank[pick_i];
                    if dw == &c.word || dpos != c.pos_bucket { continue; }
                    if tries < 70 && (dg.chars().count() as i32 - true_len).abs() > 20 { continue; }
                    if is_good_trap(dg, &choices) { choices.push(dg.clone()); }
                }

                // TIER 3 (STRICT SAME-POS FALLBACKS — NEVER MIX VERBS / NOUNS / ADJECTIVES / ADVERBS!)
                let fb_slice = match c.pos_bucket {
                    0 => FALLBACK_VERBS,
                    1 => FALLBACK_ADJ,
                    3 => FALLBACK_ADVERBS,
                    _ => FALLBACK_NOUNS,
                };
                for fb in fb_slice {
                    if choices.len() >= 4 { break; }
                    if is_good_trap(fb, &choices) { choices.push((*fb).to_string()); }
                }

                // Shuffle choices and track correct_idx
                let mut order: Vec<usize> = (0..choices.len()).collect();
                for i in (1..order.len()).rev() {
                    let j = (next_u64() as usize) % (i + 1);
                    order.swap(i, j);
                }
                let mut shuffled: Vec<String> = Vec::with_capacity(order.len());
                let mut correct_idx: i32 = 0;
                for (new_pos, old_pos) in order.into_iter().enumerate() {
                    if old_pos == 0 {
                        correct_idx = new_pos as i32;
                    }
                    shuffled.push(choices[old_pos].clone());
                }

                deck.push(crate::models::DmPokerCard {
                    word: c.word,
                    reading: c.reading,
                    meaning: c.meaning,
                    choices: shuffled,
                    correct_idx,
                    freq_rank: c.freq_rank,
                    larp_pct: c.larp_pct,
                    claim_scope: c.claim_scope,
                    sus_tag: c.sus_tag,
                    suit: suits[idx % suits.len()].to_string(),
                    card_rank: ranks[idx % ranks.len()].to_string(),
                    answers: HashMap::new(),
                    locked_players: Vec::new(),
                    outcome: String::new(),
                    stolen_by: String::new(),
                    demoted_accounts: Vec::new(),
                });
            }
            deck
        };

        // POST /api/dms/poker/start — Deal a Simultaneous 5-Round Sango Poker table!
        if method == Method::Post && path_only == "/api/dms/poker/start" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let to_account = v["to_account"].as_str().unwrap_or("").trim().to_string();
            if to_account.is_empty() || to_account == cur_acct {
                return respond_err(req, 400, "Select a friend to challenge to Sango Poker");
            }
            let card_count = v["card_count"].as_u64().unwrap_or(5).clamp(3, 7) as usize;
            let per_card_secs = v["per_card_secs"].as_u64().unwrap_or(12).clamp(8, 25);
            let cards = build_poker_deck(&cur_acct, &to_account, card_count);
            if cards.is_empty() {
                return respond_err(req, 400, "No known words available to deal yet — mark a few known words first!");
            }
            let top_sus = cards.first().map(|c| c.larp_pct).unwrap_or(85);
            let dealer_line = format!("{} ROUNDS · PEAK {}% SUS", cards.len(), top_sus);

            let base_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let now_unix = (base_ms / 1000) as u64;
            let actual_cnt = cards.len();
            let msg = DmMessage {
                id: format!("dmp-{}", base_ms),
                from_account: cur_acct.clone(),
                to_account: to_account.clone(),
                created_at: timeutil::now_utc_rfc3339(),
                text: String::new(),
                card: None,
                content: None,
                word: None,
                game: None,
                draw_game: None,
                poker_game: Some(crate::models::DmPokerGame {
                    phase: "invite".to_string(),
                    turn_owner: to_account.clone(),
                    per_card_secs,
                    card_count: actual_cnt,
                    current_card_idx: 0,
                    card_started_at_unix: 0,
                    reveal_started_at_unix: 0,
                    completed_by: Vec::new(),
                    cards,
                    dealer_line,
                    steals: HashMap::new(),
                    correct_counts: HashMap::new(),
                    larp_counts: HashMap::new(),
                    winner_id: String::new(),
                }),
                read: false,
            };
            let _dm_io_guard = DM_IO_LOCK.get_or_init(|| std::sync::Mutex::new(())).lock().unwrap();
            let mut all = load_dms();
            all.push(msg.clone());
            save_dms(&all);
            drop(_dm_io_guard);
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

        // POST /api/dms/poker/join — Accept (launches simultaneous Round 1!), Decline, Adjust Stakes, or Next Round!
        if method == Method::Post && path_only == "/api/dms/poker/join" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let action = v["action"].as_str().unwrap_or("accept").trim().to_string();
            if msg_id.is_empty() {
                return respond_err(req, 400, "Missing message_id");
            }
            let now_unix = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let _dm_io_guard = DM_IO_LOCK.get_or_init(|| std::sync::Mutex::new(())).lock().unwrap();
            let mut all = load_dms();
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<String> = None;
            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    let from_a = m.from_account.clone();
                    let to_a = m.to_account.clone();
                    if let Some(ref mut pg) = m.poker_game {
                        if let Some(sec) = v["per_card_secs"].as_u64() {
                            if pg.phase == "invite" {
                                pg.per_card_secs = sec.clamp(8, 25);
                            }
                        }
                        if let Some(cnt) = v["card_count"].as_u64() {
                            let nc = cnt.clamp(3, 7) as usize;
                            if pg.phase == "invite" && nc != pg.card_count {
                                let new_cards = build_poker_deck(&from_a, &to_a, nc);
                                if !new_cards.is_empty() {
                                    pg.card_count = new_cards.len();
                                    pg.cards = new_cards;
                                    let top_sus = pg.cards.first().map(|c| c.larp_pct).unwrap_or(85);
                                    pg.dealer_line = format!("{} ROUNDS · PEAK {}% SUS", pg.cards.len(), top_sus);
                                }
                            }
                        }
                        if action == "decline" {
                            if pg.phase == "invite" {
                                pg.phase = "declined".to_string();
                                pg.turn_owner.clear();
                                pg.dealer_line = "TABLE FOLDED".to_string();
                            }
                        } else if action == "accept" {
                            if pg.phase == "invite" {
                                if cur_acct != to_a {
                                    err_msg = Some("Waiting for opponent to sit down".to_string());
                                    break;
                                }
                                // Launch SIMULTANEOUS Round 1 with snappy 1-second sync beat (or 0s if instant)!
                                let cd = if v["instant"].as_bool().unwrap_or(false) { 0 } else { 1 };
                                pg.phase = "playing".to_string();
                                pg.turn_owner.clear(); // Simultaneous: BOTH players play every round together!
                                pg.current_card_idx = 0;
                                pg.card_started_at_unix = now_unix.saturating_add(cd);
                                pg.reveal_started_at_unix = 0;
                                pg.dealer_line = "R1 · LIVE".to_string();
                            }
                        } else if action == "next" {
                            if pg.phase == "reveal" {
                                let next_idx = pg.current_card_idx + 1;
                                if next_idx < pg.cards.len() {
                                    let cd = if v["instant"].as_bool().unwrap_or(false) { 0 } else { 1 };
                                    pg.current_card_idx = next_idx;
                                    pg.phase = "playing".to_string();
                                    pg.card_started_at_unix = now_unix.saturating_add(cd);
                                    pg.reveal_started_at_unix = 0;
                                    pg.dealer_line = format!("R{} · LIVE", next_idx + 1);
                                } else {
                                    pg.phase = "finished".to_string();
                                    pg.reveal_started_at_unix = 0;
                                }
                            }
                        }
                        updated = Some(m.clone());
                    }
                    break;
                }
            }
            if let Some(em) = err_msg {
                return respond_err(req, 400, &em);
            }
            let Some(msg) = updated else {
                return respond_err(req, 404, "Poker table not found");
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

        // POST /api/dms/poker/answer — Simultaneous round call! Both players answer the same flipped card at the same time!
        if method == Method::Post && path_only == "/api/dms/poker/answer" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let msg_id = v["message_id"].as_str().unwrap_or("").trim().to_string();
            let card_idx = v["card_idx"].as_u64().unwrap_or(0) as usize;
            let choice_idx = v["choice_idx"].as_i64().unwrap_or(-1) as i32;
            let folded = v["fold"].as_bool().unwrap_or(false);
            let timed_out = v["timed_out"].as_bool().unwrap_or(false);
            if msg_id.is_empty() {
                return respond_err(req, 400, "Missing message_id");
            }
            let now_unix = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let _dm_io_guard = DM_IO_LOCK.get_or_init(|| std::sync::Mutex::new(())).lock().unwrap();
            let mut all = load_dms();
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<String> = None;
            let mut last_correct = false;
            let mut round_resolved = false;
            let mut match_finished = false;
            let mut other_acct = String::new();

            for m in &mut all {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    let from_a = m.from_account.clone();
                    let to_a = m.to_account.clone();
                    other_acct = if cur_acct == from_a { to_a.clone() } else { from_a.clone() };
                    if let Some(ref mut pg) = m.poker_game {
                        if pg.phase != "playing" {
                            err_msg = Some("Round already settled".to_string());
                            break;
                        }
                        if card_idx >= pg.cards.len() || card_idx != pg.current_card_idx {
                            err_msg = Some("Card already resolved — syncing".to_string());
                            break;
                        }
                        if pg.cards[card_idx].answers.contains_key(&cur_acct) {
                            // Idempotent: already locked this round
                            updated = Some(m.clone());
                            break;
                        }
                        let dur_secs = pg.per_card_secs.max(8);
                        let elapsed_ms = if pg.card_started_at_unix > 0 && now_unix >= pg.card_started_at_unix {
                            now_unix.saturating_sub(pg.card_started_at_unix).min(dur_secs) * 1000
                        } else {
                            0
                        };
                        let is_expired = timed_out || (pg.card_started_at_unix > 0 && now_unix >= pg.card_started_at_unix.saturating_add(dur_secs + 1));
                        let correct = !folded && !is_expired && choice_idx >= 0 && choice_idx == pg.cards[card_idx].correct_idx;
                        last_correct = correct;

                        pg.cards[card_idx].answers.insert(cur_acct.clone(), crate::models::DmPokerAnswer {
                            choice_idx: if folded || is_expired { -1 } else { choice_idx },
                            correct,
                            folded,
                            timed_out: is_expired && !folded,
                            elapsed_ms,
                        });

                        let both_locked = pg.cards[card_idx].answers.contains_key(&from_a)
                            && pg.cards[card_idx].answers.contains_key(&to_a);
                        if both_locked || is_expired {
                            // Fill timeout for anyone who didn't answer before clock expired
                            if is_expired {
                                for uid in [&from_a, &to_a] {
                                    if !pg.cards[card_idx].answers.contains_key(uid) {
                                        pg.cards[card_idx].answers.insert(uid.clone(), crate::models::DmPokerAnswer {
                                            choice_idx: -1,
                                            correct: false,
                                            folded: false,
                                            timed_out: true,
                                            elapsed_ms: dur_secs * 1000,
                                        });
                                    }
                                }
                            }
                            resolve_poker_round(pg, card_idx, &from_a, &to_a, now_unix);
                            round_resolved = true;
                            match_finished = pg.phase == "finished";
                        } else {
                            pg.dealer_line = format!("R{} · 1/2 LOCKED ⚡", card_idx + 1);
                        }
                        updated = Some(m.clone());
                    }
                    break;
                }
            }
            if let Some(em) = err_msg {
                return respond_err(req, 400, &em);
            }
            let Some(msg) = updated else {
                return respond_err(req, 404, "Poker table not found");
            };
            save_dms(&all);
            let (ver, vocab_snap, vocab_rev) = {
                let mut st = state_arc.lock().unwrap();
                st.dm_version = st.dm_version.saturating_add(1);
                let _ = st.ensure_loaded_account(&cur_acct);
                let vs = st.user_ref(&cur_acct).vocab.clone();
                let vr = st.vocab_rev(&cur_acct);
                (st.dm_version, vs, vr)
            };
            if round_resolved {
                trigger_cloud_sync_async(&state_arc, &cur_acct);
                if !other_acct.is_empty() {
                    trigger_cloud_sync_async(&state_arc, &other_acct);
                }
            }
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "correct": last_correct,
                "round_resolved": round_resolved,
                "finished": match_finished,
                "message": sanitize_dm_for_user(msg, &cur_acct, now_unix),
                "vocab": if round_resolved { Some(vocab_snap) } else { None },
                "vocab_rev": vocab_rev,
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
                st.user_mut(&caller_acct_id).data.config.dm_auto_share_to = targets.clone();
                st.save_account(&caller_acct_id);
                st.user_ref(&caller_acct_id).data.config.dm_auto_share_to.clone()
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
                let (jm_arc, nm_arc, fr_arc, pt_arc, mp_arc) = {
                    let st = state_arc.lock().unwrap();
                    (
                        Arc::clone(&st.jmdict),
                        Arc::clone(&st.jmnedict),
                        Arc::clone(&st.freq),
                        Arc::clone(&st.pitch),
                        Arc::clone(&st.morph),
                    )
                };
                if let Some(raw_w) = ws.as_str().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                    let jm_g = jm_arc.lock().unwrap();
                    let nm_g = nm_arc.lock().unwrap();
                    let fr_g = fr_arc.lock().unwrap();
                    let pt_g = pt_arc.lock().unwrap();
                    let mp_g = mp_arc.lock().unwrap();
                    let mut final_word = raw_w.to_string();
                    let mut reading = String::new();
                    let mut meaning = String::new();
                    let mut pitch = Vec::new();
                    if let Some(ref jm) = *jm_g {
                        let mut top_opt = jm
                            .lookup(raw_w, raw_w, raw_w, "", nm_g.as_ref())
                            .into_iter()
                            .next();
                        if top_opt.is_none() {
                            let mut extra_lemmas: Vec<String> = Vec::new();
                            if !raw_w.is_ascii() {
                                if let Some(ref mp) = *mp_g {
                                    for tk in mp.tokenize_line_full(raw_w, Some(jm), nm_g.as_ref(), None) {
                                        if !tk.lemma.is_empty() && !tk.ignore && !extra_lemmas.contains(&tk.lemma) {
                                            extra_lemmas.push(tk.lemma);
                                        }
                                    }
                                }
                            }
                            top_opt = jm
                                .search_dictionary(raw_w, &extra_lemmas, fr_g.as_ref(), 1)
                                .into_iter()
                                .next();
                        }
                        if let Some(top) = top_opt {
                            if !top.word.is_empty() {
                                final_word = top.word.clone();
                            }
                            reading = top.reading.clone();
                            meaning = top
                                .senses
                                .iter()
                                .take(2)
                                .map(|s| s.defs.join("; "))
                                .collect::<Vec<_>>()
                                .join(" / ");
                            if let Some(ref pt) = *pt_g {
                                pitch = pt.lookup(&top.word, &top.reading);
                            }
                        }
                    }
                    Some(DmWordShare { word: final_word, reading, pitch, meaning })
                } else if ws.is_object() {
                    if let Ok(mut wobj) = serde_json::from_value::<DmWordShare>(ws.clone()) {
                        wobj.word = wobj.word.trim().to_string();
                        if wobj.word.is_empty() {
                            None
                        } else {
                            if wobj.reading.is_empty() || wobj.meaning.is_empty() || wobj.pitch.is_empty() {
                                let jm_g = jm_arc.lock().unwrap();
                                let nm_g = nm_arc.lock().unwrap();
                                let pt_g = pt_arc.lock().unwrap();
                                if let Some(ref jm) = *jm_g {
                                    if let Some(top) = jm
                                        .lookup(&wobj.word, &wobj.word, &wobj.reading, "", nm_g.as_ref())
                                        .into_iter()
                                        .next()
                                    {
                                        if wobj.reading.is_empty() {
                                            wobj.reading = top.reading.clone();
                                        }
                                        if wobj.meaning.is_empty() {
                                            wobj.meaning = top
                                                .senses
                                                .iter()
                                                .take(2)
                                                .map(|s| s.defs.join("; "))
                                                .collect::<Vec<_>>()
                                                .join(" / ");
                                        }
                                        if wobj.pitch.is_empty() {
                                            if let Some(ref pt) = *pt_g {
                                                wobj.pitch = pt.lookup(&wobj.word, &wobj.reading);
                                            }
                                        }
                                    }
                                }
                            }
                            Some(wobj)
                        }
                    } else {
                        None
                    }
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
                    poker_game: None,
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
                if card.anki_synced && !canon_tw.is_empty() {
                    sango_card_words.push(canon_tw.clone());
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
                        if !st.user_ref(&caller_acct_id).vocab.known.contains(w) && !st.user_ref(&caller_acct_id).vocab.ignored.contains(w) {
                            st.user_mut(&caller_acct_id).vocab.set_status(w, "known");
                            newly_known.push(w.clone());
                            if let Some(ref mut sess) = st.user_mut(&caller_acct_id).active_session {
                                if !sess.known_words.contains(w) {
                                    sess.known_words.push(w.clone());
                                    sess.words_marked_known = sess.known_words.len() as u32;
                                }
                            }
                            vocab_dirty = true;
                        }
                    } else if srs.active_learning {
                        learning_total += 1;
                        if !st.user_ref(&caller_acct_id).vocab.known.contains(w) && !st.user_ref(&caller_acct_id).vocab.ignored.contains(w) && !st.user_ref(&caller_acct_id).vocab.learning.contains(w) {
                            st.user_mut(&caller_acct_id).vocab.set_status(w, "learning");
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
                    if !st.user_ref(&caller_acct_id).vocab.known.contains(w) && !st.user_ref(&caller_acct_id).vocab.ignored.contains(w) && !st.user_ref(&caller_acct_id).vocab.learning.contains(w) {
                        st.user_mut(&caller_acct_id).vocab.set_status(w, "learning");
                        newly_learning.push(w.clone());
                        vocab_dirty = true;
                    }
                }
                if vocab_dirty {
                    let rev = st.save_vocab_and_profile_for(&caller_acct_id);
                    (st.user_ref(&caller_acct_id).vocab.clone(), rev)
                } else {
                    let rev = st.vocab_rev(&cur_acct);
                    (st.user_ref(&caller_acct_id).vocab.clone(), rev)
                }
            } else {
                let rev = st.vocab_rev(&cur_acct);
                (st.user_ref(&caller_acct_id).vocab.clone(), rev)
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

    // POST /api/anki/proxy (Zero-CORS AnkiConnect bridge for the host Mac's Anki Desktop — strictly owner `default` account!)
    if method == Method::Post && path_only == "/api/anki/proxy" {
        if caller_acct_id != "default" {
            return respond_err(req, 403, "Host AnkiConnect proxy is restricted to the host owner account");
        }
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

    // ==================== sango2anki MULTI-USER TUNNEL & NATIVE ANKI MEDIA PROXY ====================
    // 1. Standalone zero-dependency tunnel clients (Node.js & Python 3)
    if method == Method::Get && path_only == "/api/anki/tunnel/client.mjs" {
        let resp = Response::from_data(crate::anki_tunnel::SANGO2ANKI_CLIENT_MJS.as_bytes().to_vec())
            .with_header(Header::from_bytes("Content-Type", "application/javascript; charset=utf-8").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "no-cache").unwrap());
        let _ = req.respond(resp);
        return;
    }
    if method == Method::Get && path_only == "/api/anki/tunnel/client.py" {
        let resp = Response::from_data(crate::anki_tunnel::SANGO2ANKI_CLIENT_PY.as_bytes().to_vec())
            .with_header(Header::from_bytes("Content-Type", "text/x-python; charset=utf-8").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "no-cache").unwrap());
        let _ = req.respond(resp);
        return;
    }

    // Helper: authenticate bearer token for sango2anki tunnel poll/reply
    let resolve_bearer_account = |req_ref: &Request| -> Option<String> {
        let auth_hdr = req_ref
            .headers()
            .iter()
            .find(|h| h.field.equiv("Authorization"))
            .map(|h| h.value.as_str().trim())?;
        let tok = auth_hdr.strip_prefix("Bearer ").map(|s| s.trim())?;
        if tok.is_empty() {
            return None;
        }
        let st = state_arc.lock().unwrap();
        for (aid, saved_tok) in &st.anki_tunnel_tokens {
            if !saved_tok.is_empty() && saved_tok == tok {
                return Some(aid.clone());
            }
        }
        None
    };

    // 2. GET /api/anki/tunnel/poll — Long-poll endpoint for remote sango2anki CLI agent
    if method == Method::Get && path_only == "/api/anki/tunnel/poll" {
        let Some(acct_id) = resolve_bearer_account(&req) else {
            return respond_err(req, 401, "Invalid or missing sango2anki Bearer token");
        };
        let mut agent_name = String::new();
        let mut anki_ver = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if let Ok(dec) = percent_decode_str(v).decode_utf8() {
                    if k == "agent" {
                        agent_name = dec.to_string();
                    } else if k == "ver" {
                        anki_ver = dec.to_string();
                    }
                }
            }
        }
        let job_opt = crate::anki_tunnel::global_hub().poll_next(
            &acct_id,
            &agent_name,
            &anki_ver,
            std::time::Duration::from_secs(24),
        );
        match job_opt {
            Some(job) => respond_json(req, 200, &job),
            None => respond_json(req, 200, &serde_json::json!({ "keepalive": true })),
        }
        return;
    }

    // 3. POST /api/anki/tunnel/reply — Remote sango2anki CLI agent posts AnkiConnect JSON result
    if method == Method::Post && path_only == "/api/anki/tunnel/reply" {
        let Some(acct_id) = resolve_bearer_account(&req) else {
            return respond_err(req, 401, "Invalid or missing sango2anki Bearer token");
        };
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let req_id = v["req_id"].as_str().unwrap_or("").trim();
        if req_id.is_empty() {
            return respond_err(req, 400, "Missing req_id");
        }
        let resp_val = v.get("response").cloned().unwrap_or(serde_json::Value::Null);
        let delivered = crate::anki_tunnel::global_hub().submit_reply(&acct_id, req_id, resp_val);
        respond_json(req, 200, &serde_json::json!({ "ok": true, "delivered": delivered }));
        return;
    }

    // 4. GET /api/anki/tunnel/status — Connection state (tunnel / host-local / offline) + user token
    if method == Method::Get && path_only == "/api/anki/tunnel/status" {
        let (has_token, token_val, local_url) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let tok = st.anki_tunnel_tokens.get(&caller_acct_id).cloned().unwrap_or_default();
            let url = st.user_ref(&caller_acct_id).data.config.anki.url.clone();
            (!tok.is_empty(), tok, url)
        };
        let hub = crate::anki_tunnel::global_hub();
        let (tunnel_live, agent_name, tunnel_ver, last_seen_secs) = hub.tunnel_snapshot(&caller_acct_id);
        let mut mode = if tunnel_live { "tunnel" } else { "offline" };
        let mut connected = tunnel_live;
        let mut version = tunnel_ver;

        // Owner (`default`) seamlessly uses local host AnkiConnect when no remote tunnel is attached
        if !tunnel_live && caller_acct_id == "default" {
            let probe_url = if local_url.trim().is_empty() {
                "http://127.0.0.1:8765"
            } else {
                local_url.as_str()
            };
            if let Ok(r) = crate::anki_tunnel::invoke_local_ankiconnect(
                probe_url,
                "version",
                &serde_json::json!({}),
                std::time::Duration::from_millis(1200),
            ) {
                if let Some(vnum) = r.get("result").and_then(|x| x.as_u64()) {
                    connected = true;
                    mode = "host-local";
                    version = format!("v{}", vnum);
                }
            }
        }
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "connected": connected,
                "mode": mode,
                "account_id": caller_acct_id,
                "agent_name": agent_name,
                "version": version,
                "last_seen_secs": last_seen_secs,
                "has_token": has_token,
                "token": token_val,
            }),
        );
        return;
    }

    // 5. POST /api/anki/tunnel/token — Generate or rotate caller's personal sango2anki token
    if method == Method::Post && path_only == "/api/anki/tunnel/token" {
        let new_tok = crate::anki_tunnel::generate_tunnel_token(&caller_acct_id);
        {
            let mut st = state_arc.lock().unwrap();
            st.anki_tunnel_tokens.insert(caller_acct_id.clone(), new_tok.clone());
            st.save_secrets_only();
        }
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "token": new_tok,
                "account_id": caller_acct_id,
            }),
        );
        return;
    }

    // 6. POST /api/anki/tunnel/rpc — Authenticated AnkiConnect RPC routed strictly to caller's tunnel (or owner local)
    if method == Method::Post && path_only == "/api/anki/tunnel/rpc" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let action = v["action"].as_str().unwrap_or("").trim();
        if action.is_empty() {
            return respond_err(req, 400, "Missing AnkiConnect action");
        }
        // Whitelist safe Anki review, deck, media, sync & mining actions
        let allowed = matches!(
            action,
            "version"
                | "deckNames"
                | "deckNamesAndIds"
                | "getDeckStats"
                | "getDeckConfig"
                | "getNumCardsReviewedToday"
                | "getNumCardsReviewedByDay"
                | "findCards"
                | "cardsInfo"
                | "notesInfo"
                | "modelNames"
                | "modelFieldNames"
                | "modelTemplates"
                | "modelStyling"
                | "guiDeckReview"
                | "guiDeckOverview"
                | "guiDeckBrowser"
                | "guiCurrentCard"
                | "guiShowQuestion"
                | "guiShowAnswer"
                | "guiAnswerCard"
                | "guiStartCardTimer"
                | "guiUndo"
                | "guiPlayAudio"
                | "guiReviewActive"
                | "answerCards"
                | "suspend"
                | "unsuspend"
                | "areSuspended"
                | "retrieveMediaFile"
                | "storeMediaFile"
                | "sync"
                | "addNote"
                | "createDeck"
                | "createModel"
                | "updateNoteFields"
                | "updateModelTemplates"
                | "updateModelStyling"
                | "modelFieldAdd"
                | "multi"
        );
        if !allowed {
            return respond_err(req, 403, &format!("Anki action `{}` is not permitted via sango2anki", action));
        }
        let params = v.get("params").cloned().unwrap_or_else(|| serde_json::json!({}));
        let local_url = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let u = st.user_ref(&caller_acct_id).data.config.anki.url.clone();
            if u.trim().is_empty() { "http://127.0.0.1:8765".to_string() } else { u }
        };
        let timeout = if action == "sync" {
            std::time::Duration::from_secs(30)
        } else {
            std::time::Duration::from_secs(15)
        };
        match crate::anki_tunnel::global_hub().invoke_for_account(
            &caller_acct_id,
            action,
            params,
            Some(&local_url),
            timeout,
        ) {
            Ok(resp) => respond_json(req, 200, &resp),
            Err(e) => respond_err(req, 502, &e),
        }
        return;
    }

    // 7. GET /api/anki/media/<filename> — Cached raw Anki collection.media bridge (images, MP3/OGG, @font-face TTF/TTC)
    if method == Method::Get && path_only.starts_with("/api/anki/media/") {
        let raw_name = path_only.trim_start_matches("/api/anki/media/");
        let filename = percent_decode_str(raw_name)
            .decode_utf8()
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        if filename.is_empty() || filename.contains('/') || filename.contains('\\') || filename.contains("..") {
            return respond_err(req, 400, "Invalid Anki media filename");
        }
        let local_url = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let u = st.user_ref(&caller_acct_id).data.config.anki.url.clone();
            if u.trim().is_empty() { "http://127.0.0.1:8765".to_string() } else { u }
        };
        match crate::anki_tunnel::global_hub().fetch_media_cached(&caller_acct_id, &filename, Some(&local_url)) {
            Ok((bytes, mime)) => {
                let resp = Response::from_data(bytes)
                    .with_header(Header::from_bytes("Content-Type", mime).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "private, max-age=86400").unwrap());
                let _ = req.respond(resp);
            }
            Err(e) => respond_err(req, 404, &e),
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
        static COMPARE_CACHE: OnceLock<RwLock<HashMap<(String, String, u64, u64, u64), CachedJsonPayload>>> =
            OnceLock::new();
        let cmp_cache = COMPARE_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
        let (cmp_cache_key_opt, me_acct, them_acct_opt, other_accts, other_profiles, app_root, me_prof, them_prof_opt, lib_meta, jm_arc, fr_arc) = {
            let st = state_arc.lock().unwrap();
            let my_id = caller_acct_id.clone();
            let me_rec = st.accounts.accounts.iter().find(|a| a.id == my_id).cloned().unwrap_or_else(|| st.accounts.accounts[0].clone());
            let others: Vec<AccountRecord> = st.accounts.accounts.iter().filter(|a| a.id != me_rec.id).cloned().collect();
            let them_rec = if !target_req.is_empty() {
                others.iter().find(|a| a.id == target_req || a.username.eq_ignore_ascii_case(&target_req)).cloned()
            } else {
                None
            }.or_else(|| others.first().cloned());

            let ck_opt = them_rec.as_ref().map(|tr| {
                (
                    me_rec.id.clone(),
                    tr.id.clone(),
                    st.vocab_rev(&me_rec.id),
                    st.vocab_rev(&tr.id),
                    cards_global_rev().wrapping_add(st.library_rev.wrapping_mul(31)),
                )
            });
            if let Some(ref ck) = ck_opt {
                if let Some(hit) = cmp_cache.read().unwrap().get(ck).cloned() {
                    drop(st);
                    hit.respond(req, 200);
                    return;
                }
            }

            // Read ALL profiles from live in-memory single source of truth (`get_profile_live`)!
            let me_p = st.get_profile_live(&me_rec.id);
            let them_p = them_rec.as_ref().map(|tr| st.get_profile_live(&tr.id));
            let other_profs: Vec<(AccountRecord, UserProfile)> = others
                .iter()
                .filter(|a| them_rec.as_ref().map(|t| t.id != a.id).unwrap_or(true))
                .map(|a| (a.clone(), st.get_profile_live(&a.id)))
                .collect();
            let lmeta: HashMap<String, (String, bool)> = st.library.iter().map(|a| (a.id.clone(), (a.title.clone(), a.has_cover))).collect();
            (ck_opt, me_rec, them_rec, others, other_profs, st.app_root.clone(), me_p, them_p, lmeta, Arc::clone(&st.jmdict), Arc::clone(&st.freq))
        };

        let load_acct_cards = |aid: &str| -> Vec<MingoCard> {
            // Card Exchange only shows official cards that have been sent to Anki (served from in-memory cards cache!)
            load_cards_cached(&app_root, aid).into_iter().filter(|c| c.anki_synced).collect()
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
            let them_summary = summarize_profile(&them_acct, &them_prof, &their_cards);

            // Single Source of Truth: compute Shared Known, Your Flex, Peer's Flex, Likely-Known (Purple),
            // and LARP suspicion using the EXACT SAME KnownWordEngine as Purple Highlighting & Sango Poker!
            let (shared_known, only_me, only_them, shared_learning, shared_known_rich, only_me_rich, only_them_rich, shared_learning_rich) = {
                let jm_g = jm_arc.lock().ok();
                let fr_g = fr_arc.lock().ok();
                let jm_ref = jm_g.as_deref().and_then(|o| o.as_ref());
                let fr_ref = fr_g.as_deref().and_then(|o| o.as_ref());
                let me_engine = crate::knowledge::KnownWordEngine::new(&me_prof.vocab, jm_ref, fr_ref);
                let them_engine = crate::knowledge::KnownWordEngine::new(&them_prof.vocab, jm_ref, fr_ref);
                let cmp = crate::knowledge::KnownWordEngine::compare_known_spaces(&me_engine, &them_engine);
                let rank_of = |w: &str, reading: &str| -> u32 {
                    fr_ref
                        .and_then(|f| f.jpdb_rank_with_reading(w, reading).or_else(|| f.jpdb_rank(w)))
                        .unwrap_or(u32::MAX)
                };
                let me_pri = &me_prof.vocab.priority;
                let enrich_bucket = |words: &[String], sort_by_likely: bool| -> Vec<serde_json::Value> {
                    if sort_by_likely {
                        let mut scored: Vec<(bool, f64, u32, String, String, String)> = words
                            .iter()
                            .map(|w| {
                                let (reading, meaning) = jm_ref
                                    .and_then(|jm| jm.quick_gloss(w))
                                    .unwrap_or_default();
                                let p = me_engine.predict_known_prob(w, &reading);
                                let rk = rank_of(w, &reading);
                                let is_pri = me_pri.contains(w);
                                (is_pri, p, rk, w.clone(), reading, meaning)
                            })
                            .collect();
                        scored.sort_by(|a, b| {
                            a.0.cmp(&b.0)
                                .then_with(|| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal))
                                .then_with(|| a.2.cmp(&b.2))
                                .then_with(|| a.3.cmp(&b.3))
                        });
                        return scored
                            .into_iter()
                            .map(|(_, p, rk_raw, w, reading, meaning)| {
                                let rk = if rk_raw == u32::MAX { None } else { Some(rk_raw) };
                                let likely = p >= crate::knowledge::LIKELY_KNOWN_THRESHOLD;
                                let larp_pct = ((1.0 - p).clamp(0.02, 0.99) * 100.0).round() as u8;
                                serde_json::json!({
                                    "word": w,
                                    "reading": reading,
                                    "meaning": meaning,
                                    "freq_rank": rk,
                                    "likely": likely,
                                    "likely_prob": (p * 100.0).round() as u8,
                                    "larp_pct": larp_pct,
                                })
                            })
                            .collect();
                    }
                    let mut rows: Vec<(u32, String, String, String)> = words
                        .iter()
                        .map(|w| {
                            let (reading, meaning) = jm_ref
                                .and_then(|jm| jm.quick_gloss(w))
                                .unwrap_or_default();
                            let rk = rank_of(w, &reading);
                            (rk, w.clone(), reading, meaning)
                        })
                        .collect();
                    rows.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
                    rows.into_iter()
                        .map(|(rk_raw, w, reading, meaning)| {
                            let rk = if rk_raw == u32::MAX { None } else { Some(rk_raw) };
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
                let s_rich = enrich_bucket(&cmp.shared_known, false);
                let m_rich = enrich_bucket(&cmp.only_a, false);
                let t_rich = enrich_bucket(&cmp.only_b, true);
                let l_rich = enrich_bucket(&cmp.shared_learning, false);
                (cmp.shared_known, cmp.only_a, cmp.only_b, cmp.shared_learning, s_rich, m_rich, t_rich, l_rich)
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

            let cmp_val = serde_json::json!({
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
            });
            let payload = CachedJsonPayload::from_value(&cmp_val);
            if let Some(ck) = cmp_cache_key_opt {
                if jm_arc.lock().unwrap().is_some() {
                    let mut w = cmp_cache.write().unwrap();
                    if w.len() >= 16 {
                        w.clear();
                    }
                    w.insert(ck, payload.clone());
                }
            }
            payload.respond(req, 200);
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


    // ================= ALL-USER COMPETITIVE ARENA & PUBLIC PROFILE ANALYTICS (/api/arena & /api/profile/public) =================
    if method == Method::Get && (path_only == "/api/arena" || path_only == "/api/profile/public") {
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
        let day_dates_7d: Vec<String> = (0..7).rev().map(|d| fmt_ymd(now_secs - d * 86400)).collect();
        let day_dates_182d: Vec<String> = (0..182).rev().map(|d| fmt_ymd(now_secs - d * 86400)).collect();
        let today_str = day_dates_7d.last().cloned().unwrap_or_default();
        let cutoff_7d_str = day_dates_7d.first().cloned().unwrap_or_default();

        let compute_rank_obj = |known_n: usize| -> serde_json::Value {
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
            let r_idx = RANKS.iter().rposition(|r| known_n >= r.5).unwrap_or(0);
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
            serde_json::json!({
                "tier": tier,
                "jp": r_jp,
                "en": r_en,
                "sub": sub_lbl,
                "full_title": format!("{} {}", r_jp, sub_lbl),
                "subtitle": r_sub,
                "color": r_col,
                "known_count": known_n,
                "cur_floor": cur_floor,
                "next_at": next_at,
                "next_label": next_label,
                "to_next": to_next,
                "pct": pct,
            })
        };

        let compute_weekly_grade = |week_secs: u64, streak_days: u32, words_7d: usize, cards_7d: usize, known_n: usize| -> serde_json::Value {
            let hours_7d = (week_secs as f64) / 3600.0;
            // 50% 7-day immersion hours (14h/wk = 50 pts; overdrive above 14h up to +12 bonus!)
            let base_hrs = if hours_7d <= 0.0 {
                0.0
            } else {
                (hours_7d / 14.0).min(1.0).powf(0.82) * 50.0
            };
            let overdrive_hrs = if hours_7d > 14.0 {
                ((hours_7d - 14.0) / 14.0).min(1.0) * 12.0
            } else {
                0.0
            };
            // 20% active streak consistency (14d streak = full 20 pts)
            let streak_pts = if streak_days == 0 {
                0.0
            } else {
                ((streak_days as f64) / 14.0).min(1.0).powf(0.75) * 20.0
            };
            // 20% 7-day words gained (12 pts @ 70 words/wk) + cards mined (8 pts @ 21 cards/wk)
            let w_pts = ((words_7d as f64) / 70.0).min(1.0) * 12.0;
            let c_pts = ((cards_7d as f64) / 21.0).min(1.0) * 8.0;
            let growth_pts = (w_pts + c_pts).min(20.0);
            // 10% overall vocab rank bonus (10,000 known = full 10 pts)
            let rank_pts = ((known_n as f64) / 10_000.0).min(1.0).sqrt() * 10.0;

            let total_score = (base_hrs + overdrive_hrs + streak_pts + growth_pts + rank_pts).round() as u32;
            let (grade, color, label) = if total_score >= 92 {
                ("S+", "#FACC15", "Transcendent")
            } else if total_score >= 80 {
                ("S", "#F59E0B", "Unstoppable")
            } else if total_score >= 68 {
                ("A+", "#A78BFA", "Elite Pace")
            } else if total_score >= 55 {
                ("A", "#38BDF8", "Locked In")
            } else if total_score >= 40 {
                ("B", "#34D399", "Steady Climb")
            } else if total_score >= 22 {
                ("C", "#94A3B8", "Warming Up")
            } else {
                ("D", "#64748B", "Idle")
            };
            serde_json::json!({
                "score": total_score,
                "grade": grade,
                "color": color,
                "label": label,
                "breakdown": {
                    "hours_pts": (base_hrs + overdrive_hrs).round() as u32,
                    "hours_max": 50,
                    "hours_7d": (hours_7d * 10.0).round() / 10.0,
                    "streak_pts": streak_pts.round() as u32,
                    "streak_max": 20,
                    "streak_days": streak_days,
                    "growth_pts": growth_pts.round() as u32,
                    "growth_max": 20,
                    "words_7d": words_7d,
                    "cards_7d": cards_7d,
                    "rank_pts": rank_pts.round() as u32,
                    "rank_max": 10,
                }
            })
        };

        let compute_words_7d = |prof: &UserProfile| -> usize {
            let known_now = prof.vocab.known.len();
            if known_now == 0 { return 0; }
            let mut baseline: Option<usize> = None;
            for (d, cnt) in &prof.vocab.daily_known {
                if d.as_str() <= cutoff_7d_str.as_str() {
                    baseline = Some(*cnt);
                }
            }
            if baseline.is_none() {
                if let Some((first_d, first_cnt)) = prof.vocab.daily_known.iter().next() {
                    if first_d.as_str() < today_str.as_str() {
                        baseline = Some(*first_cnt);
                    }
                }
            }
            if let Some(b) = baseline {
                known_now.saturating_sub(b)
            } else {
                // Fallback: count known_words logged inside watch sessions over the last 7 days
                let mut set = std::collections::HashSet::new();
                for h in &prof.history {
                    if h.started_at.len() >= 10 && day_dates_7d.contains(&h.started_at[..10].to_string()) {
                        for w in &h.known_words {
                            set.insert(w.as_str());
                        }
                    }
                }
                set.len()
            }
        };

        let extract_kanji_cnt = |set: &std::collections::BTreeSet<String>| -> usize {
            let mut ks: HashSet<char> = HashSet::new();
            for w in set {
                for ch in w.chars() {
                    let c = ch as u32;
                    if (0x4E00..=0x9FFF).contains(&c) || (0x3400..=0x4DBF).contains(&c) {
                        ks.insert(ch);
                    }
                }
            }
            ks.len()
        };

        let (app_root, all_accounts, all_profiles, presences_snap, lb_freq_arc) = {
            let st = state_arc.lock().unwrap();
            let accts = st.accounts.accounts.clone();
            let mut profs: Vec<(AccountRecord, UserProfile)> = Vec::new();
            for acc in &accts {
                profs.push((acc.clone(), st.get_profile_live(&acc.id)));
            }
            (st.app_root.clone(), accts, profs, st.presences.clone(), Arc::clone(&st.freq))
        };

        let load_cards_for = |acct_id: &str| -> Vec<MingoCard> {
            load_cards_cached(&app_root, acct_id)
        };

        // Scan DM games once (from in-memory dms cache!) for Word Check-Off, Draw & Guess, & Sango Poker wins + lifetime LARP counter!
        let mut game_wins: HashMap<String, u32> = HashMap::new();
        let mut game_played: HashMap<String, u32> = HashMap::new();
        let mut game_win_dates: HashMap<String, Vec<String>> = HashMap::new();
        let mut larp_totals: HashMap<String, u32> = HashMap::new();
        let mut poker_steals_totals: HashMap<String, u32> = HashMap::new();
        let mut poker_proved_words: HashMap<String, HashSet<String>> = HashMap::new();
        let dms_path = app_root.join("data").join("dms.json");
        {
            let msgs = load_dms_cached(&dms_path);
            if !msgs.is_empty() {
                for m in msgs {
                    let msg_day = if m.created_at.len() >= 10 { m.created_at[..10].to_string() } else { today_str.clone() };
                    if let Some(ref g) = m.game {
                        if g.phase == "finished" {
                            *game_played.entry(m.from_account.clone()).or_insert(0) += 1;
                            *game_played.entry(m.to_account.clone()).or_insert(0) += 1;
                            if !g.winner_id.is_empty() {
                                *game_wins.entry(g.winner_id.clone()).or_insert(0) += 1;
                                game_win_dates.entry(g.winner_id.clone()).or_default().push(msg_day.clone());
                            }
                        }
                    }
                    if let Some(ref dg) = m.draw_game {
                        if dg.phase == "finished" {
                            *game_played.entry(m.from_account.clone()).or_insert(0) += 1;
                            *game_played.entry(m.to_account.clone()).or_insert(0) += 1;
                            if !dg.winner_id.is_empty() {
                                *game_wins.entry(dg.winner_id.clone()).or_insert(0) += 1;
                                game_win_dates.entry(dg.winner_id.clone()).or_default().push(msg_day.clone());
                            }
                        }
                    }
                    if let Some(ref pg) = m.poker_game {
                        for card in &pg.cards {
                            if card.word.is_empty() { continue; }
                            for (uid, ans) in &card.answers {
                                if ans.correct {
                                    poker_proved_words.entry(uid.clone()).or_default().insert(card.word.clone());
                                }
                            }
                        }
                        if pg.phase == "finished" {
                            *game_played.entry(m.from_account.clone()).or_insert(0) += 1;
                            *game_played.entry(m.to_account.clone()).or_insert(0) += 1;
                            if !pg.winner_id.is_empty() {
                                *game_wins.entry(pg.winner_id.clone()).or_insert(0) += 1;
                                game_win_dates.entry(pg.winner_id.clone()).or_default().push(msg_day.clone());
                            }
                            for (uid, cnt) in &pg.larp_counts {
                                *larp_totals.entry(uid.clone()).or_insert(0) += *cnt;
                            }
                            for (uid, cnt) in &pg.steals {
                                *poker_steals_totals.entry(uid.clone()).or_insert(0) += *cnt;
                            }
                        }
                    }
                }
            }
        }

        // Branch A: GET /api/profile/public?id=<account_id>
        if path_only == "/api/profile/public" {
            let mut req_id = String::new();
            for kv in query.split('&') {
                if let Some(("id", val)) = kv.split_once('=') {
                    if let Ok(dec) = percent_decode_str(val).decode_utf8() {
                        req_id = dec.trim().to_string();
                    }
                }
            }
            let target_id = if req_id.trim().is_empty() { caller_acct_id.clone() } else { req_id.trim().to_string() };
            let found = all_profiles
                .iter()
                .find(|(a, _)| a.id == target_id || a.username.eq_ignore_ascii_case(&target_id));
            let Some((acc, prof)) = found else {
                return respond_err(req, 404, "Profile not found");
            };
            let cards = load_cards_for(&acc.id);
            let mut total_secs: u64 = 0;
            let mut today_secs: u64 = 0;
            let mut week_secs: u64 = 0;
            let mut anime_secs: u64 = 0;
            let mut yt_secs: u64 = 0;
            let mut day_secs: HashMap<String, u64> = HashMap::new();
            let mut day_sess: HashMap<String, u32> = HashMap::new();
            let mut active_days: HashSet<String> = HashSet::new();
            let mut hour_buckets = [0u64; 24];

            for h in &prof.history {
                total_secs += h.duration_secs;
                let is_yt_h = h.anime_id == "yt" || h.anime_id.starts_with("yt-") || h.anime_id == "youtube" || h.anime_title.starts_with("YT · ");
                if is_yt_h { yt_secs += h.duration_secs; } else { anime_secs += h.duration_secs; }
                if h.started_at.len() >= 10 {
                    let d = h.started_at[..10].to_string();
                    *day_secs.entry(d.clone()).or_insert(0) += h.duration_secs;
                    *day_sess.entry(d.clone()).or_insert(0) += 1;
                    if h.duration_secs >= 30 { active_days.insert(d.clone()); }
                    if d == today_str { today_secs += h.duration_secs; }
                    if day_dates_7d.contains(&d) { week_secs += h.duration_secs; }
                }
                if h.started_at.len() >= 13 {
                    if let Ok(hr) = h.started_at[11..13].parse::<usize>() {
                        if hr < 24 { hour_buckets[hr] += h.duration_secs; }
                    }
                }
            }
            let mut streak: u32 = 0;
            let start_off = if active_days.contains(&today_str) { 0 } else { 1 };
            for d in start_off..365 {
                let ds = fmt_ymd(now_secs - (d as i64) * 86400);
                if active_days.contains(&ds) { streak += 1; } else { break; }
            }
            let max_streak: u32 = {
                let mut day_nums: Vec<i64> = active_days
                    .iter()
                    .filter_map(|ds| timeutil::parse_rfc3339_unix(&format!("{}T12:00:00Z", ds)).map(|u| u.div_euclid(86400)))
                    .collect();
                day_nums.sort_unstable();
                day_nums.dedup();
                let mut best: u32 = 0;
                let mut run: u32 = 0;
                let mut prev: Option<i64> = None;
                for dn in day_nums {
                    if prev == Some(dn - 1) {
                        run += 1;
                    } else {
                        run = 1;
                    }
                    if run > best { best = run; }
                    prev = Some(dn);
                }
                best.max(streak)
            };
            let cards_7d = cards.iter().filter(|c| c.created_at.len() >= 10 && day_dates_7d.contains(&c.created_at[..10].to_string())).count();
            let words_7d = compute_words_7d(prof);
            let known_n = prof.vocab.known.len();
            let kanji_cnt = extract_kanji_cnt(&prof.vocab.known);
            let eps_completed: u32 = prof.progress.values().map(|p| p.completions).sum();
            let peak_hour = hour_buckets.iter().enumerate().max_by_key(|(_, v)| **v).map(|(i, _)| i).unwrap_or(20);
            let max_day_secs = day_dates_182d.iter().map(|d| *day_secs.get(d).unwrap_or(&0)).max().unwrap_or(0).max(1800);
            let heatmap_90d: Vec<serde_json::Value> = day_dates_182d.iter().map(|d| {
                let secs = *day_secs.get(d).unwrap_or(&0);
                let sessions = *day_sess.get(d).unwrap_or(&0);
                let level = if secs == 0 {
                    0
                } else if secs < 900 {
                    1
                } else if secs < 2400 {
                    2
                } else if secs < (max_day_secs * 3 / 4).max(4200) {
                    3
                } else {
                    4
                };
                serde_json::json!({ "date": d, "secs": secs, "sessions": sessions, "level": level })
            }).collect();

            let mut known_words: Vec<String> = prof.vocab.known.iter().cloned().collect();
            known_words.sort();
            let mut learning_words: Vec<String> = prof.vocab.learning.iter().cloned().collect();
            learning_words.sort();
            let mut priority_words: Vec<String> = prof.vocab.priority.iter().cloned().collect();
            priority_words.sort();

            let mut hist_sorted = prof.history.clone();
            hist_sorted.sort_by(|a, b| b.started_at.cmp(&a.started_at));
            hist_sorted.truncate(80);

            let rank = compute_rank_obj(known_n);
            let grade = compute_weekly_grade(week_secs, streak, words_7d, cards_7d, known_n);
            let wins = *game_wins.get(&acc.id).unwrap_or(&0);
            let played = *game_played.get(&acc.id).unwrap_or(&0);
            let is_me = acc.id == caller_acct_id;
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "is_me": is_me,
                "account": {
                    "id": acc.id,
                    "username": acc.username,
                    "display_name": acc.display_name,
                    "avatar_color": acc.avatar_color,
                    "avatar_url": acc.avatar_url,
                    "background_url": acc.background_url,
                },
                "rank": rank,
                "grade": grade,
                "stats": {
                    "total_secs": total_secs,
                    "today_secs": today_secs,
                    "week_secs": week_secs,
                    "anime_secs": anime_secs,
                    "yt_secs": yt_secs,
                    "streak_days": streak,
                "max_streak_days": max_streak,
                    "session_count": prof.history.len(),
                    "avg_session_secs": if prof.history.is_empty() { 0 } else { total_secs / (prof.history.len() as u64) },
                    "episodes_completed": eps_completed,
                    "known_count": known_n,
                    "learning_count": prof.vocab.learning.len(),
                    "priority_count": prof.vocab.priority.len(),
                    "kanji_known": kanji_cnt,
                    "cards_count": cards.len(),
                    "cards_7d": cards_7d,
                    "words_gained_7d": words_7d,
                    "peak_hour": peak_hour,
                    "game_wins": wins,
                    "game_played": played,
                    "larp_count": *larp_totals.get(&acc.id).unwrap_or(&0),
                    "poker_steals": *poker_steals_totals.get(&acc.id).unwrap_or(&0),
                },
                "heatmap_90d": heatmap_90d,
                "hour_buckets": hour_buckets,
                "daily_known": prof.vocab.daily_known,
                "history": hist_sorted,
                "cards": cards.into_iter().take(80).collect::<Vec<_>>(),
                "known_words": known_words,
                "learning_words": learning_words,
                "priority_words": priority_words,
            }));
            return;
        }

        // Branch B: GET /api/arena?week_offset=N (Continuous Rolling-7d Scoring Displayed in Connected Mon–Sun 7d Intervals!)
        // Every day `d` uses its rolling 7-day window ending on `d` so nobody drops from S+ on Sunday 23:59 to D^0 on Monday 00:00!
        // `series_dates` spans 8 anchor dates `[PrevSun, Mon, Tue, Wed, Thu, Fri, Sat, Sun]`, where `PrevSun` (u=0)
        // connects seamlessly to the end of `week_offset - 1` and active week curves plot up to `elapsed_days` (1=Mon .. 7=Sun)!
        let mut req_week_offset: i64 = 0;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if k == "week_offset" {
                    if let Ok(n) = v.trim().parse::<i64>() {
                        req_week_offset = n.clamp(-104, 0);
                    }
                }
            }
        }
        // 1970-01-01 (day 0) was Thursday -> mon0 weekday = (unix_day + 3).rem_euclid(7) where Mon=0..Sun=6.
        let today_unix_day = now_secs.div_euclid(86400);
        let today_wday_mon0 = (today_unix_day + 3).rem_euclid(7);
        let current_monday_day = today_unix_day - today_wday_mon0;

        // Preload cards once per account and discover the exact earliest dated activity across all users
        // so week scrolling stops cleanly when no historical data remains!
        let mut cards_by_acct = HashMap::with_capacity(all_profiles.len());
        let mut earliest_day_unix: Option<i64> = None;
        let mut consider_ymd = |ymd: &str| {
            if ymd.len() < 10 { return; }
            let d10 = &ymd[..10];
            if d10 > today_str.as_str() { return; }
            if let Some(ts) = timeutil::parse_rfc3339_unix(&format!("{}T12:00:00Z", d10)) {
                let dn = ts.div_euclid(86400);
                earliest_day_unix = Some(match earliest_day_unix {
                    Some(cur) => cur.min(dn),
                    None => dn,
                });
            }
        };
        for (acc, prof) in &all_profiles {
            let cards = load_cards_for(&acc.id);
            for h in &prof.history {
                if h.duration_secs > 0 && h.started_at.len() >= 10 {
                    consider_ymd(&h.started_at[..10]);
                }
            }
            for c in &cards {
                if c.created_at.len() >= 10 {
                    consider_ymd(&c.created_at[..10]);
                }
            }
            if let Some((first_dk, _)) = prof.vocab.daily_known.iter().next() {
                consider_ymd(first_dk);
            }
            if let Some(wdates) = game_win_dates.get(&acc.id) {
                for wd in wdates {
                    consider_ymd(wd);
                }
            }
            cards_by_acct.insert(acc.id.clone(), cards);
        }
        let min_week_offset: i64 = match earliest_day_unix {
            Some(ed) => {
                let e_wday = (ed + 3).rem_euclid(7);
                let e_monday = ed - e_wday;
                ((e_monday - current_monday_day).div_euclid(7)).clamp(-104, 0)
            }
            None => 0,
        };
        let week_offset: i64 = req_week_offset.clamp(min_week_offset, 0);
        let week_monday_day = current_monday_day + week_offset * 7;
        // 8 boundary-connected anchor days: index 0 = Prev Sunday (seam with previous week), indices 1..=7 = Mon..Sun
        let series_days_unix: Vec<i64> = (-1..=6).map(|i| (week_monday_day + i) * 86400 + 43200).collect();
        let series_dates: Vec<String> = series_days_unix.iter().map(|&u| fmt_ymd(u)).collect();
        let week_start_str = series_dates[1].clone(); // Monday
        let week_end_str = series_dates[7].clone();   // Sunday
        let elapsed_days: usize = if week_offset == 0 {
            (today_wday_mon0 + 1).clamp(1, 7) as usize
        } else {
            7
        };
        let week_ref_unix = if week_offset == 0 {
            now_secs
        } else {
            series_days_unix[7]
        };
        let week_ref_str = if week_offset == 0 {
            today_str.clone()
        } else {
            week_end_str.clone()
        };
        // Continuous rolling 7-day window ending on `week_ref_str` (`ref - 6d ..= ref`)
        let ref_day_num = if week_offset == 0 { today_unix_day } else { week_monday_day + 6 };
        let roll7_dates: Vec<String> = (0..7)
            .rev()
            .map(|back| fmt_ymd((ref_day_num - back) * 86400 + 43200))
            .collect();
        let roll7_start_str = roll7_dates.first().cloned().unwrap_or_default();
        let fmt_mmdd = |ymd: &str| -> String {
            if ymd.len() >= 10 {
                format!("{}/{}", &ymd[5..7], &ymd[8..10])
            } else {
                ymd.to_string()
            }
        };
        let week_label = format!("{} - {}", fmt_mmdd(&week_start_str), fmt_mmdd(&week_end_str));

        let mut users_out: Vec<serde_json::Value> = Vec::with_capacity(all_accounts.len());
        for (acc, prof) in &all_profiles {
            let cards = cards_by_acct.remove(&acc.id).unwrap_or_default();
            let mut total_secs_all: u64 = 0;
            let mut total_secs_at_ref: u64 = 0;
            let mut today_secs: u64 = 0;
            let mut week_secs: u64 = 0;
            let mut anime_secs: u64 = 0;
            let mut yt_secs: u64 = 0;
            let mut night_owl_secs: u64 = 0;
            let mut active_days: HashSet<String> = HashSet::new();
            let mut secs_by_day: HashMap<String, u64> = HashMap::new();
            let mut day_title_secs: HashMap<String, HashMap<String, u64>> = HashMap::new();
            let mut hour_buckets = [0u64; 24];
            for h in &prof.history {
                total_secs_all += h.duration_secs;
                let d_opt = if h.started_at.len() >= 10 {
                    Some(h.started_at[..10].to_string())
                } else {
                    None
                };
                let in_or_before_ref = d_opt.as_deref().map_or(week_offset == 0, |d| d <= week_ref_str.as_str());
                let in_roll7 = d_opt
                    .as_deref()
                    .map_or(false, |d| d >= roll7_start_str.as_str() && d <= week_ref_str.as_str());
                if in_or_before_ref {
                    total_secs_at_ref += h.duration_secs;
                    let is_yt_h = h.anime_id == "yt" || h.anime_id.starts_with("yt-") || h.anime_id == "youtube" || h.anime_title.starts_with("YT · ");
                    if is_yt_h { yt_secs += h.duration_secs; } else { anime_secs += h.duration_secs; }
                }
                if let Some(d) = d_opt {
                    *secs_by_day.entry(d.clone()).or_insert(0) += h.duration_secs;
                    let show_lbl = if !h.anime_title.trim().is_empty() {
                        h.anime_title.trim().to_string()
                    } else {
                        h.episode_title.trim().to_string()
                    };
                    if !show_lbl.is_empty() {
                        *day_title_secs.entry(d.clone()).or_default().entry(show_lbl).or_insert(0) += h.duration_secs;
                    }
                    if h.duration_secs >= 30 { active_days.insert(d.clone()); }
                    if d == week_ref_str { today_secs += h.duration_secs; }
                    if in_roll7 { week_secs += h.duration_secs; }
                }
                if h.started_at.len() >= 13 && in_or_before_ref {
                    if let Ok(hr) = h.started_at[11..13].parse::<usize>() {
                        if hr < 24 {
                            hour_buckets[hr] += h.duration_secs;
                            if in_roll7 && (hr >= 22 || hr < 5) {
                                night_owl_secs += h.duration_secs;
                            }
                        }
                    }
                }
            }
            let total_secs = if week_offset == 0 { total_secs_all } else { total_secs_at_ref };
            let mut streak: u32 = 0;
            if week_offset == 0 {
                let start_off = if active_days.contains(&today_str) { 0 } else { 1 };
                for d in start_off..365 {
                    let ds = fmt_ymd(now_secs - (d as i64) * 86400);
                    if active_days.contains(&ds) { streak += 1; } else { break; }
                }
            } else if active_days.contains(&week_ref_str) {
                for d in 0..365 {
                    let ds = fmt_ymd(week_ref_unix - (d as i64) * 86400);
                    if active_days.contains(&ds) { streak += 1; } else { break; }
                }
            }
            let max_streak: u32 = {
                let mut day_nums: Vec<i64> = active_days
                    .iter()
                    .filter(|ds| ds.as_str() <= week_ref_str.as_str())
                    .filter_map(|ds| timeutil::parse_rfc3339_unix(&format!("{}T12:00:00Z", ds)).map(|u| u.div_euclid(86400)))
                    .collect();
                day_nums.sort_unstable();
                day_nums.dedup();
                let mut best: u32 = 0;
                let mut run: u32 = 0;
                let mut prev: Option<i64> = None;
                for dn in day_nums {
                    if prev == Some(dn - 1) {
                        run += 1;
                    } else {
                        run = 1;
                    }
                    if run > best { best = run; }
                    prev = Some(dn);
                }
                best.max(streak)
            };
            let mut cards_by_day: HashMap<String, usize> = HashMap::new();
            for c in &cards {
                let d = if c.created_at.len() >= 10 { c.created_at[..10].to_string() } else { today_str.clone() };
                *cards_by_day.entry(d).or_insert(0) += 1;
            }
            let cards_7d = cards
                .iter()
                .filter(|c| {
                    c.created_at.len() >= 10
                        && &c.created_at[..10] >= roll7_start_str.as_str()
                        && &c.created_at[..10] <= week_ref_str.as_str()
                })
                .count();
            let cards_count_at_ref = if week_offset == 0 {
                cards.len()
            } else {
                cards_by_day
                    .iter()
                    .filter(|(k, _)| k.as_str() <= week_ref_str.as_str())
                    .map(|(_, &v)| v)
                    .sum()
            };
            let known_n_live = prof.vocab.known.len();
            let known_at_day = |day_str: &str| -> usize {
                if day_str >= today_str.as_str() {
                    return known_n_live;
                }
                let mut best: Option<usize> = None;
                for (dk, &cnt) in &prof.vocab.daily_known {
                    if dk.as_str() <= day_str {
                        best = Some(cnt);
                    } else {
                        break;
                    }
                }
                if let Some(v) = best {
                    v
                } else if let Some((_, &first_cnt)) = prof.vocab.daily_known.iter().next() {
                    first_cnt.min(known_n_live)
                } else {
                    known_n_live
                }
            };
            let known_n = known_at_day(&week_ref_str);
            let words_7d = if week_offset == 0 {
                compute_words_7d(prof)
            } else {
                let prev7_ref = fmt_ymd((ref_day_num - 7) * 86400 + 43200);
                known_n.saturating_sub(known_at_day(&prev7_ref))
            };
            let kanji_cnt = extract_kanji_cnt(&prof.vocab.known);
            let eps_completed: u32 = prof.progress.values().map(|p| p.completions).sum();
            let peak_hour = hour_buckets.iter().enumerate().max_by_key(|(_, v)| **v).map(|(i, _)| i).unwrap_or(20);
            let rank = compute_rank_obj(known_n);
            let grade = compute_weekly_grade(week_secs, streak, words_7d, cards_7d, known_n);
            let wins_live = *game_wins.get(&acc.id).unwrap_or(&0);
            let played = *game_played.get(&acc.id).unwrap_or(&0);
            let win_dates = game_win_dates.get(&acc.id);
            let wins: u32 = if week_offset == 0 {
                wins_live
            } else {
                win_dates
                    .map(|v| v.iter().filter(|d| d.as_str() <= week_ref_str.as_str()).count() as u32)
                    .unwrap_or(0)
            };

            // Build connected 7-day interval series `[PrevSun, Mon, ..., elapsed_day]` using continuous rolling-7d metrics!
            // Future days beyond `elapsed_days` (when `week_offset == 0`) are NOT plotted so on Monday the comet sits at the start of the week!
            let active_len = (elapsed_days + 1).min(series_days_unix.len());
            let mut s_grade: Vec<u32> = Vec::with_capacity(active_len);
            let mut s_week_secs: Vec<u64> = Vec::with_capacity(active_len);
            let mut s_total_secs: Vec<u64> = Vec::with_capacity(active_len);
            let mut s_known: Vec<usize> = Vec::with_capacity(active_len);
            let mut s_cards: Vec<usize> = Vec::with_capacity(active_len);
            let mut s_streak: Vec<u32> = Vec::with_capacity(active_len);
            let mut s_games: Vec<u32> = Vec::with_capacity(active_len);
            for di in 0..active_len {
                let day_unix = series_days_unix[di];
                let ds = &series_dates[di];
                let is_ref_day = di + 1 == active_len;
                // Continuous rolling 7-day window ending on `ds` (exact continuity across Sunday -> Monday!)
                let mut roll7_secs: u64 = 0;
                let mut roll7_cards: usize = 0;
                for back in 0..7 {
                    let bd = fmt_ymd(day_unix - (back as i64) * 86400);
                    roll7_secs += *secs_by_day.get(&bd).unwrap_or(&0);
                    roll7_cards += *cards_by_day.get(&bd).unwrap_or(&0);
                }
                // Cumulative total_secs up through `ds`
                let cum_secs: u64 = if is_ref_day {
                    total_secs
                } else {
                    secs_by_day.iter().filter(|(k, _)| k.as_str() <= ds.as_str()).map(|(_, &v)| v).sum()
                };
                // Cumulative cards up through `ds`
                let cum_cards: usize = if is_ref_day {
                    cards_count_at_ref
                } else {
                    cards_by_day.iter().filter(|(k, _)| k.as_str() <= ds.as_str()).map(|(_, &v)| v).sum()
                };
                // Streak as of end of day `ds`
                let day_streak: u32 = if is_ref_day {
                    streak
                } else if active_days.contains(ds) {
                    let mut st_d = 0u32;
                    for b in 0..180 {
                        let bd = fmt_ymd(day_unix - (b as i64) * 86400);
                        if active_days.contains(&bd) { st_d += 1; } else { break; }
                    }
                    st_d
                } else {
                    0
                };
                let day_known = known_at_day(ds);
                let prev7_known = known_at_day(&fmt_ymd(day_unix - 7 * 86400));
                let day_words_7d = if is_ref_day { words_7d } else { day_known.saturating_sub(prev7_known) };
                let day_grade = if is_ref_day {
                    grade["score"].as_u64().unwrap_or(0) as u32
                } else {
                    compute_weekly_grade(roll7_secs, day_streak, day_words_7d, roll7_cards, day_known)["score"]
                        .as_u64()
                        .unwrap_or(0) as u32
                };
                let cum_wins: u32 = if is_ref_day {
                    wins
                } else {
                    win_dates
                        .map(|v| v.iter().filter(|d| d.as_str() <= ds.as_str()).count() as u32)
                        .unwrap_or(0)
                };
                s_grade.push(day_grade);
                s_week_secs.push(if is_ref_day { week_secs } else { roll7_secs });
                s_total_secs.push(cum_secs);
                s_known.push(day_known);
                s_cards.push(cum_cards);
                s_streak.push(day_streak);
                s_games.push(cum_wins);
            }

            // Detect significant rate-of-change inflection points (surges & dips) with exact causal reasons!
            let fmt_dur_short = |secs: u64| -> String {
                let m = secs / 60;
                if m < 1 { format!("{}s", secs) }
                else if m < 60 { format!("{}m", m) }
                else {
                    let h = m / 60; let r = m % 60;
                    if r == 0 { format!("{}h", h) } else { format!("{}h {}m", h, r) }
                }
            };
            let top_show_on = |ds: &str| -> String {
                day_title_secs
                    .get(ds)
                    .and_then(|m| m.iter().max_by_key(|(_, &v)| v).map(|(k, _)| k.clone()))
                    .unwrap_or_default()
            };
            let mut ev_grade: Vec<(i64, serde_json::Value)> = Vec::new();
            let mut ev_week: Vec<(i64, serde_json::Value)> = Vec::new();
            let mut ev_total: Vec<(i64, serde_json::Value)> = Vec::new();
            let mut ev_known: Vec<(i64, serde_json::Value)> = Vec::new();
            let mut ev_cards: Vec<(i64, serde_json::Value)> = Vec::new();
            let mut ev_streak: Vec<(i64, serde_json::Value)> = Vec::new();
            let mut ev_games: Vec<(i64, serde_json::Value)> = Vec::new();

            for di in 1..active_len {
                let ds = &series_dates[di];
                let d_secs = *secs_by_day.get(ds).unwrap_or(&0);
                let aged_ds = fmt_ymd(series_days_unix[di] - 7 * 86400);
                let aged_secs = *secs_by_day.get(&aged_ds).unwrap_or(&0);
                let d_cards = *cards_by_day.get(ds).unwrap_or(&0);
                let d_known_diff = (s_known[di] as i64) - (s_known[di - 1] as i64);
                let d_streak_diff = (s_streak[di] as i64) - (s_streak[di - 1] as i64);
                let show = top_show_on(ds);
                let show_sfx = if show.is_empty() { String::new() } else { format!(" · {}", show) };

                // 1) Grade inflection (surge >= +5 pts OR decline <= -3 pts)
                let dg = (s_grade[di] as i64) - (s_grade[di - 1] as i64);
                if dg >= 5 || dg <= -3 {
                    let mut reasons: Vec<String> = Vec::new();
                    if dg > 0 {
                        if d_secs >= 180 {
                            reasons.push(format!("Watched {}{}", fmt_dur_short(d_secs), show_sfx));
                        }
                        if d_cards > 0 {
                            reasons.push(format!("Mined {} Anki card{}", d_cards, if d_cards == 1 { "" } else { "s" }));
                        }
                        if d_known_diff >= 5 {
                            reasons.push(format!("+{} known words learned", d_known_diff));
                        }
                        if d_streak_diff > 0 {
                            reasons.push(format!("Streak extended to {}d", s_streak[di]));
                        }
                        if reasons.is_empty() {
                            reasons.push("Higher rolling 7-day immersion pace".into());
                        }
                    } else {
                        if s_streak[di] < s_streak[di - 1] && s_streak[di - 1] >= 1 {
                            reasons.push(format!("Streak reset ({}d → {}d)", s_streak[di - 1], s_streak[di]));
                        }
                        if aged_secs >= 300 {
                            reasons.push(format!("{} rolled off 7d window", fmt_dur_short(aged_secs)));
                        }
                        if d_secs < 60 {
                            reasons.push("No immersion logged this day".into());
                        }
                        if reasons.is_empty() {
                            reasons.push("Rolling 7d growth cooled off".into());
                        }
                    }
                    ev_grade.push((dg.abs(), serde_json::json!({
                        "day_idx": di,
                        "dir": if dg > 0 { "up" } else { "down" },
                        "delta_label": format!("{}{} pts", if dg > 0 { "+" } else { "" }, dg),
                        "headline": if dg > 0 { "Score Surge" } else { "Score Dip" },
                        "reasons": reasons,
                    })));
                }

                // 2) 7d Time inflection (|Δ| >= 20 min)
                let dw = (s_week_secs[di] as i64) - (s_week_secs[di - 1] as i64);
                if dw.abs() >= 1200 {
                    let mut reasons: Vec<String> = Vec::new();
                    if d_secs >= 180 {
                        reasons.push(format!("Watched {}{}", fmt_dur_short(d_secs), show_sfx));
                    }
                    if aged_secs >= 300 {
                        reasons.push(format!("{} aged off 7d window", fmt_dur_short(aged_secs)));
                    }
                    if reasons.is_empty() {
                        reasons.push(if dw > 0 { "Big immersion session".into() } else { "Older session rotated out".into() });
                    }
                    ev_week.push((dw.abs(), serde_json::json!({
                        "day_idx": di,
                        "dir": if dw > 0 { "up" } else { "down" },
                        "delta_label": format!("{}{}", if dw > 0 { "+" } else { "-" }, fmt_dur_short(dw.unsigned_abs())),
                        "headline": if dw > 0 { "7d Pace Jump" } else { "7d Window Roll-Off" },
                        "reasons": reasons,
                    })));
                }

                // 3) All-Time immersion surge (day >= 25 min)
                if d_secs >= 1500 {
                    ev_total.push((d_secs as i64, serde_json::json!({
                        "day_idx": di,
                        "dir": "up",
                        "delta_label": format!("+{}", fmt_dur_short(d_secs)),
                        "headline": "Heavy Immersion Day",
                        "reasons": [format!("Logged {}{}", fmt_dur_short(d_secs), show_sfx)],
                    })));
                }

                // 4) Known words surge (>= 15 words in a day)
                if d_known_diff >= 15 {
                    let mut reasons = vec![format!("+{} words marked known", d_known_diff)];
                    if d_secs >= 180 {
                        reasons.push(format!("While watching {}{}", fmt_dur_short(d_secs), show_sfx));
                    }
                    ev_known.push((d_known_diff, serde_json::json!({
                        "day_idx": di,
                        "dir": "up",
                        "delta_label": format!("+{}語", d_known_diff),
                        "headline": "Vocab Breakthrough",
                        "reasons": reasons,
                    })));
                }

                // 5) Cards mining burst (>= 3 cards in a day)
                if d_cards >= 3 {
                    let mut reasons = vec![format!("Forged {} Anki cards", d_cards)];
                    if !show.is_empty() {
                        reasons.push(format!("Main source: {}", show));
                    }
                    ev_cards.push((d_cards as i64, serde_json::json!({
                        "day_idx": di,
                        "dir": "up",
                        "delta_label": format!("+{} cards", d_cards),
                        "headline": "Mining Burst",
                        "reasons": reasons,
                    })));
                }

                // 6) Streak break or milestone
                if (s_streak[di] == 0 && s_streak[di - 1] >= 2) || (s_streak[di] >= 3 && s_streak[di] % 3 == 0 && d_streak_diff > 0) {
                    let up = d_streak_diff > 0;
                    ev_streak.push((d_streak_diff.abs().max(2), serde_json::json!({
                        "day_idx": di,
                        "dir": if up { "up" } else { "down" },
                        "delta_label": if up { format!("{}d streak", s_streak[di]) } else { format!("{}d → 0d", s_streak[di - 1]) },
                        "headline": if up { "Streak Milestone" } else { "Streak Broken" },
                        "reasons": if up {
                            vec![format!("Kept immersion alive ({}{})", fmt_dur_short(d_secs), show_sfx)]
                        } else {
                            vec!["Missed daily immersion window".into()]
                        },
                    })));
                }

                // 7) Game wins
                let d_win = (s_games[di] as i64) - (s_games[di - 1] as i64);
                if d_win >= 1 {
                    ev_games.push((d_win, serde_json::json!({
                        "day_idx": di,
                        "dir": "up",
                        "delta_label": format!("+{}W", d_win),
                        "headline": "Arena Victory",
                        "reasons": [format!("Won {} DM word/draw game{}", d_win, if d_win == 1 { "" } else { "s" })],
                    })));
                }
            }
            let top_events = |mut v: Vec<(i64, serde_json::Value)>| -> Vec<serde_json::Value> {
                v.sort_by(|a, b| b.0.cmp(&a.0));
                // Preserve top surges AND ensure up to 2 biggest dips are never crowded out
                let mut picked: Vec<(i64, serde_json::Value)> = Vec::new();
                for item in v.iter().filter(|x| x.1["dir"] == "down").take(2) {
                    picked.push(item.clone());
                }
                for item in v.into_iter() {
                    if picked.len() >= 5 { break; }
                    let di = item.1["day_idx"].as_u64().unwrap_or(999);
                    if !picked.iter().any(|p| p.1["day_idx"].as_u64().unwrap_or(998) == di) {
                        picked.push(item);
                    }
                }
                picked.sort_by_key(|x| x.1["day_idx"].as_u64().unwrap_or(0));
                picked.into_iter().map(|x| x.1).collect()
            };

            let pres_json = presences_snap.get(&acc.id).map(|p| {
                let fresh = (now_secs as u64).saturating_sub(p.updated_unix) < 120;
                serde_json::json!({
                    "online": fresh,
                    "activity": if fresh { p.activity.as_str() } else { "offline" },
                    "title": if fresh { p.title.as_str() } else { "" },
                })
            }).unwrap_or_else(|| serde_json::json!({ "online": false, "activity": "offline", "title": "" }));

            let series_json = serde_json::json!({
                "grade": s_grade,
                "week_secs": s_week_secs,
                "total_secs": s_total_secs,
                "known_count": s_known,
                "cards_count": s_cards,
                "streak_days": s_streak,
                "game_wins": s_games,
            });
            let events_json = serde_json::json!({
                "grade": top_events(ev_grade),
                "week_secs": top_events(ev_week),
                "total_secs": top_events(ev_total),
                "known_count": top_events(ev_known),
                "cards_count": top_events(ev_cards),
                "streak_days": top_events(ev_streak),
                "game_wins": top_events(ev_games),
            });

            let proved_set = poker_proved_words.get(&acc.id);
            let sus_known_cnt: usize = {
                let fg = lb_freq_arc.lock().unwrap();
                if let Some(fr) = fg.as_ref() {
                    prof.vocab.known.iter().filter(|w| {
                        if proved_set.map_or(false, |s| s.contains(w.as_str())) {
                            return false;
                        }
                        match fr.jpdb_rank(w) {
                            Some(r) => r >= 10_000,
                            None => w.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c)),
                        }
                    }).count()
                } else {
                    0
                }
            };

            users_out.push(serde_json::json!({
                "id": acc.id,
                "username": acc.username,
                "display_name": acc.display_name,
                "avatar_color": acc.avatar_color,
                "avatar_url": acc.avatar_url,
                "background_url": acc.background_url,
                "is_me": acc.id == caller_acct_id,
                "rank": rank,
                "immersion_score": grade["score"],
                "immersion_grade": grade["grade"],
                "grade_color": grade["color"],
                "grade_label": grade["label"],
                "grade_breakdown": grade["breakdown"],
                "week_secs": week_secs,
                "today_secs": today_secs,
                "total_secs": total_secs,
                "anime_secs": anime_secs,
                "yt_secs": yt_secs,
                "streak_days": streak,
                "max_streak_days": max_streak,
                "known_count": known_n,
                "learning_count": prof.vocab.learning.len(),
                "kanji_known": kanji_cnt,
                "cards_count": cards_count_at_ref,
                "cards_7d": cards_7d,
                "words_gained_7d": words_7d,
                "episodes_completed": eps_completed,
                "session_count": prof.history.len(),
                "peak_hour": peak_hour,
                "night_owl_secs": night_owl_secs,
                "game_wins": wins,
                "game_played": played,
                "larp_count": *larp_totals.get(&acc.id).unwrap_or(&0),
                "poker_steals": *poker_steals_totals.get(&acc.id).unwrap_or(&0),
                "sus_known_count": sus_known_cnt,
                "presence": pres_json,
                "series": series_json,
                "events": events_json,
            }));
        }

        // Default order: Weekly Immersion Score Grade DESC, tiebreak by week_secs DESC, known_count DESC
        users_out.sort_by(|a, b| {
            let sa = a["immersion_score"].as_u64().unwrap_or(0);
            let sb = b["immersion_score"].as_u64().unwrap_or(0);
            sb.cmp(&sa)
                .then_with(|| b["week_secs"].as_u64().unwrap_or(0).cmp(&a["week_secs"].as_u64().unwrap_or(0)))
                .then_with(|| b["known_count"].as_u64().unwrap_or(0).cmp(&a["known_count"].as_u64().unwrap_or(0)))
        });

        // Build Category Award Superlatives dynamically from real user data!
        let fmt_hrs = |secs: u64| -> String {
            let m = secs / 60;
            if m < 60 { format!("{}m", m) } else {
                let h = m / 60; let r = m % 60;
                if r == 0 { format!("{}h", h) } else { format!("{}h {}m", h, r) }
            }
        };
        let mut awards: Vec<serde_json::Value> = Vec::new();
        let push_award = |awards: &mut Vec<serde_json::Value>, key: &str, title: &str, subtitle: &str, val_lbl: String, color: &str, u: &serde_json::Value| {
            awards.push(serde_json::json!({
                "key": key,
                "title": title,
                "subtitle": subtitle,
                "value_label": val_lbl,
                "color": color,
                "user_id": u["id"],
                "display_name": u["display_name"],
                "avatar_url": u["avatar_url"],
                "avatar_color": u["avatar_color"],
                "immersion_grade": u["immersion_grade"],
            }));
        };
        if let Some(u) = users_out.iter().max_by_key(|u| (u["week_secs"].as_u64().unwrap_or(0), u["total_secs"].as_u64().unwrap_or(0))) {
            let ws = u["week_secs"].as_u64().unwrap_or(0);
            let ts = u["total_secs"].as_u64().unwrap_or(0);
            let lbl = if ws > 0 { format!("{} this week", fmt_hrs(ws)) } else { format!("{} total", fmt_hrs(ts)) };
            push_award(&mut awards, "dedicated", "Most Dedicated", "Top immersion hours", lbl, "#F59E0B", u);
        }
        if let Some(u) = users_out.iter().max_by_key(|u| (u["words_gained_7d"].as_u64().unwrap_or(0), u["known_count"].as_u64().unwrap_or(0))) {
            let wg = u["words_gained_7d"].as_u64().unwrap_or(0);
            let kn = u["known_count"].as_u64().unwrap_or(0);
            let lbl = if wg > 0 { format!("+{} words / 7d", wg) } else { format!("{} known", kn) };
            push_award(&mut awards, "climber", "Fastest Climber", "Biggest lexicon surge", lbl, "#38BDF8", u);
        }
        if let Some(u) = users_out.iter().max_by_key(|u| (u["cards_7d"].as_u64().unwrap_or(0), u["cards_count"].as_u64().unwrap_or(0))) {
            let c7 = u["cards_7d"].as_u64().unwrap_or(0);
            let ct = u["cards_count"].as_u64().unwrap_or(0);
            let lbl = if c7 > 0 { format!("{} cards / 7d ({} total)", c7, ct) } else { format!("{} cards mined", ct) };
            push_award(&mut awards, "cards", "Card Machine", "Most Anki cards forged", lbl, "#A78BFA", u);
        }
        if let Some(u) = users_out.iter().max_by_key(|u| (u["streak_days"].as_u64().unwrap_or(0), u["today_secs"].as_u64().unwrap_or(0))) {
            let sd = u["streak_days"].as_u64().unwrap_or(0);
            push_award(&mut awards, "streak", "Iron Streak", "Longest active streak", format!("{} day streak", sd), "#34D399", u);
        }
        if let Some(u) = users_out.iter().max_by_key(|u| (u["night_owl_secs"].as_u64().unwrap_or(0), u["total_secs"].as_u64().unwrap_or(0))) {
            let ns = u["night_owl_secs"].as_u64().unwrap_or(0);
            let lbl = if ns > 0 { format!("{} after 10 PM", fmt_hrs(ns)) } else { format!("Peak {}:00", u["peak_hour"].as_u64().unwrap_or(20)) };
            push_award(&mut awards, "night_owl", "Night Owl", "Late-night immersion", lbl, "#818CF8", u);
        }
        let any_game_wins = users_out.iter().any(|u| u["game_wins"].as_u64().unwrap_or(0) > 0);
        if any_game_wins {
            if let Some(u) = users_out.iter().max_by_key(|u| (u["game_wins"].as_u64().unwrap_or(0), u["game_played"].as_u64().unwrap_or(0))) {
                let gw = u["game_wins"].as_u64().unwrap_or(0);
                let gp = u["game_played"].as_u64().unwrap_or(0);
                push_award(&mut awards, "games", "Arena Champion", "Word Games victor", format!("{}W / {} games", gw, gp), "#FB7185", u);
            }
        } else if let Some(u) = users_out.iter().max_by_key(|u| u["kanji_known"].as_u64().unwrap_or(0)) {
            let kj = u["kanji_known"].as_u64().unwrap_or(0);
            push_award(&mut awards, "kanji", "Kanji Scholar", "Most unique kanji known", format!("{} kanji", kj), "#FB7185", u);
        }
        // Sango Poker LARPing Superlative!
        let any_larps = users_out.iter().any(|u| u["larp_count"].as_u64().unwrap_or(0) > 0);
        if any_larps {
            if let Some(u) = users_out.iter().max_by_key(|u| (u["larp_count"].as_u64().unwrap_or(0), u["sus_known_count"].as_u64().unwrap_or(0))) {
                let lc = u["larp_count"].as_u64().unwrap_or(0);
                let lbl = format!("{} bluff{} busted", lc, if lc == 1 { "" } else { "s" });
                push_award(&mut awards, "larping", "Biggest LARPer", "Most bluffs caught in Poker", lbl, "#F43F5E", u);
            }
        } else if let Some(u) = users_out.iter().max_by_key(|u| (u["sus_known_count"].as_u64().unwrap_or(0), u["known_count"].as_u64().unwrap_or(0))) {
            let sc = u["sus_known_count"].as_u64().unwrap_or(0);
            push_award(&mut awards, "larping", "Biggest LARPer", "Most rare known claims", format!("{} sus claims · 0 busted", sc), "#F43F5E", u);
        }

        respond_json(req, 200, &serde_json::json!({
            "ok": true,
            "me_id": caller_acct_id,
            "now_unix": now_secs,
            "week": {
                "offset": week_offset,
                "min_offset": min_week_offset,
                "start": week_start_str,
                "end": week_end_str,
                "label": week_label,
                "elapsed_days": elapsed_days,
                "total_days": 7,
                "can_prev": week_offset > min_week_offset,
                "can_next": week_offset < 0,
                "is_current": week_offset == 0,
            },
            "series_dates": series_dates,
            "users": users_out,
            "awards": awards,
        }));
        return;
    }

    // ================= NOTIFICATIONS CENTER (GET /api/notifications, POST /api/notifications/read) =================
    if path_only == "/api/notifications" || path_only.starts_with("/api/notifications/") {
        let (app_root, accounts_snap) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), st.accounts.clone())
        };
        let acct_map: HashMap<String, (String, String, String)> = accounts_snap
            .accounts
            .iter()
            .map(|a| (a.id.clone(), (a.display_name.clone(), a.avatar_url.clone(), a.avatar_color.clone())))
            .collect();

        let build_feed = |store: &serde_json::Value| -> (Vec<serde_json::Value>, usize) {
            let read_all_before = store.get("read_all_before").and_then(|v| v.as_u64()).unwrap_or(0);
            let read_set: std::collections::HashSet<String> = store
                .get("read_ids")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();

            let mut feed: Vec<serde_json::Value> = Vec::new();
            let mut seen_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

            // 1. Persisted explicit notifications (card clones, system notices, audio repairs, etc.)
            if let Some(items) = store.get("items").and_then(|v| v.as_array()) {
                for it in items {
                    let id = it.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    if id.is_empty() || !seen_ids.insert(id.clone()) {
                        continue;
                    }
                    let ts = it.get("created_at").and_then(|v| v.as_u64()).unwrap_or(0);
                    let is_read = read_set.contains(&id) || (read_all_before > 0 && ts <= read_all_before);
                    let mut obj = it.clone();
                    if let Some(m) = obj.as_object_mut() {
                        m.insert("read".into(), serde_json::json!(is_read));
                    }
                    feed.push(obj);
                }
            }

            // 2. Live pending Anki Japanese-audio repair banner (e.g. Schoenin's 38 upgraded cards!)
            let cards_file = app_root.join("data").join("cards").join(&caller_acct_id).join("cards.json");
            if let Ok(raw) = fs::read_to_string(&cards_file) {
                if let Ok(cards) = serde_json::from_str::<Vec<MingoCard>>(&raw) {
                    let patch_cnt = cards.iter().filter(|c| c.anki_audio_needs_patch).count();
                    if patch_cnt > 0 {
                        let nid = format!("anki-audio-patch-{}", patch_cnt);
                        if seen_ids.insert(nid.clone()) {
                            let is_read = read_set.contains(&nid);
                            feed.push(serde_json::json!({
                                "id": nid,
                                "kind": "anki_patch",
                                "title": format!("{} Anki cards upgraded to Japanese audio", patch_cnt),
                                "body": "English dub clips were replaced with original Japanese audio. Keep Anki Desktop open and Sango will auto-patch them via AnkiConnect.",
                                "actor_id": "",
                                "actor_name": "Sango",
                                "actor_avatar": "",
                                "actor_color": "#34D399",
                                "action_tab": "cards",
                                "action_peer_id": "",
                                "created_at": timeutil::now_unix_secs(),
                                "read": is_read,
                            }));
                        }
                    }
                }
            }

            // 3. Live incoming DMs, Word/Card/Content shares, and Word Game / Draw & Guess invites!
            let dms_path = app_root.join("data").join("dms.json");
            if let Ok(raw) = fs::read_to_string(&dms_path) {
                if let Ok(dm_msgs) = serde_json::from_str::<Vec<DmMessage>>(&raw) {
                    let mut incoming: Vec<&DmMessage> = dm_msgs
                        .iter()
                        .filter(|m| m.to_account == caller_acct_id && m.from_account != caller_acct_id)
                        .collect();
                    incoming.sort_by(|a, b| b.created_at.cmp(&a.created_at));
                    for m in incoming.into_iter().take(40) {
                        let nid = format!("dm:{}", m.id);
                        if !seen_ids.insert(nid.clone()) {
                            continue;
                        }
                        let ts = parse_iso_to_unix(&m.created_at);
                        let (aname, aav, acol) = acct_map
                            .get(&m.from_account)
                            .cloned()
                            .unwrap_or_else(|| (m.from_account.clone(), String::new(), "#F59E0B".into()));
                        let (kind, title, body) = if let Some(ref pg) = m.poker_game {
                            let st_lbl = match pg.phase.as_str() {
                                "invite" => format!("♠ {} challenged you to Sango Poker", aname),
                                "finished" => format!("♠ Sango Poker showdown with {}", aname),
                                _ => format!("♠ Your turn in Sango Poker with {}", aname),
                            };
                            ("game", st_lbl, format!("{} suspected LARP cards · {}", pg.cards.len(), pg.phase))
                        } else if let Some(ref dg) = m.draw_game {
                            let st_lbl = match dg.phase.as_str() {
                                "invite" => format!("{} invited you to Draw & Guess", aname),
                                "finished" => format!("Draw & Guess match finished with {}", aname),
                                _ => format!("Your turn in Draw & Guess with {}", aname),
                            };
                            ("game", st_lbl, format!("4-round shared vocab match · {}", dg.phase))
                        } else if let Some(ref g) = m.game {
                            let st_lbl = match g.phase.as_str() {
                                "invite" => format!("{} invited you to Word Check-Off", aname),
                                "finished" => format!("Word Check-Off match finished with {}", aname),
                                _ => format!("Your turn in Word Check-Off with {}", aname),
                            };
                            ("game", st_lbl, format!("{} words · {}", g.items.len(), g.phase))
                        } else if let Some(ref card) = m.card {
                            ("dm", format!("{} shared a mined card 「{}」", aname, card.target_word), card.sentence.clone())
                        } else if let Some(ref w) = m.word {
                            ("dm", format!("{} shared the word 「{}」", aname, w.word), w.meaning.clone())
                        } else if let Some(ref ct) = m.content {
                            ("dm", format!("{} shared {}", aname, ct.title), ct.subtitle.clone())
                        } else {
                            ("dm", format!("New message from {}", aname), m.text.clone())
                        };
                        let is_read = m.read || read_set.contains(&nid) || (read_all_before > 0 && ts <= read_all_before);
                        feed.push(serde_json::json!({
                            "id": nid,
                            "kind": kind,
                            "title": title,
                            "body": body,
                            "actor_id": m.from_account,
                            "actor_name": aname,
                            "actor_avatar": aav,
                            "actor_color": acol,
                            "action_tab": "dms",
                            "action_peer_id": m.from_account,
                            "created_at": ts,
                            "read": is_read,
                        }));
                    }
                }
            }

            feed.sort_by(|a, b| {
                let ta = a.get("created_at").and_then(|v| v.as_u64()).unwrap_or(0);
                let tb = b.get("created_at").and_then(|v| v.as_u64()).unwrap_or(0);
                tb.cmp(&ta)
            });
            feed.truncate(60);
            let unread = feed
                .iter()
                .filter(|x| !x.get("read").and_then(|v| v.as_bool()).unwrap_or(true))
                .count();
            (feed, unread)
        };

        if method == Method::Get && path_only == "/api/notifications" {
            let store = load_notif_store(&app_root, &caller_acct_id);
            let (feed, unread) = build_feed(&store);
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "notifications": feed,
                "unread_count": unread,
            }));
            return;
        }

        if method == Method::Post && path_only == "/api/notifications/read" {
            let body = read_body_string(&mut req).unwrap_or_default();
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let mark_all = v.get("all").and_then(|x| x.as_bool()).unwrap_or(false);
            let single_id = v.get("id").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
            let mut store = load_notif_store(&app_root, &caller_acct_id);
            let (cur_feed, _) = build_feed(&store);
            if let Some(obj) = store.as_object_mut() {
                if mark_all {
                    obj.insert("read_all_before".into(), serde_json::json!(timeutil::now_unix_secs()));
                }
                let rarr = obj.entry("read_ids").or_insert_with(|| serde_json::json!([])).as_array_mut();
                if let Some(rids) = rarr {
                    let mut existing: std::collections::HashSet<String> = rids
                        .iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect();
                    if mark_all {
                        for it in &cur_feed {
                            if let Some(id) = it.get("id").and_then(|x| x.as_str()) {
                                if existing.insert(id.to_string()) {
                                    rids.push(serde_json::json!(id));
                                }
                            }
                        }
                    } else if !single_id.is_empty() && existing.insert(single_id.clone()) {
                        rids.push(serde_json::json!(single_id));
                    }
                    if rids.len() > 250 {
                        let keep_from = rids.len() - 250;
                        rids.drain(0..keep_from);
                    }
                }
            }
            save_notif_store(&app_root, &caller_acct_id, &store);
            let (feed, unread) = build_feed(&store);
            respond_json(req, 200, &serde_json::json!({
                "ok": true,
                "notifications": feed,
                "unread_count": unread,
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
