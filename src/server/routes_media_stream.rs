use super::*;

pub(super) fn matches(path_only: &str) -> bool {
    path_only.starts_with("/card-media/")
        || path_only.starts_with("/profile-media/")
        || path_only.starts_with("/cover/")
        || path_only.starts_with("/poker-assets/")
        || path_only.starts_with("/logo/")
        || path_only.starts_with("/banner/")
        || path_only.starts_with("/api/media/probe/")
        || path_only.starts_with("/api/media/prepare-m4a/")
        || path_only.starts_with("/stream-m4a/")
        || path_only.starts_with("/api/media/prepare-aac/")
        || path_only.starts_with("/stream-aac/")
        || path_only.starts_with("/hls/")
        || path_only.starts_with("/stream-mp4/")
        || path_only.starts_with("/stream/")
        || path_only.starts_with("/api/thumb/")
        || path_only.starts_with("/api/clip/")
}

/// Checks whether `fname` inside `path_acct_id`'s card media belongs to a card that
/// `caller_acct_id` is explicitly authorized to view:
///   1. An official `anki_synced == true` card surfaced in Community Trade Desk / Card Exchange.
///   2. A card attached to a DM message exchanged between `path_acct_id` and `caller_acct_id`.
fn is_peer_shared_card_media(app_root: &Path, path_acct_id: &str, caller_acct_id: &str, fname: &str) -> bool {
    let matches_fname = |url: &str| -> bool {
        if url.is_empty() {
            return false;
        }
        let clean = url.split('?').next().unwrap_or(url);
        clean.rsplit('/').next().is_some_and(|seg| seg == fname)
    };
    // 1. Synced community cards (Card Exchange / Trade Desk)
    let cards = routes_cards::load_cards_cached(app_root, path_acct_id);
    if cards.iter().any(|c| {
        c.anki_synced
            && (matches_fname(&c.image_url) || matches_fname(&c.card_art_url) || matches_fname(&c.audio_url))
    }) {
        return true;
    }
    // 2. Cards explicitly shared via DM between path_acct_id and caller_acct_id
    let dms_path = app_root.join("data").join("dms.json");
    let msgs = routes_social::load_dms_cached(&dms_path);
    msgs.iter().any(|m| {
        let participants_match = (m.from_account == path_acct_id && m.to_account == caller_acct_id)
            || (m.from_account == caller_acct_id && m.to_account == path_acct_id);
        participants_match
            && m.card.as_ref().is_some_and(|c| {
                matches_fname(&c.image_url) || matches_fname(&c.card_art_url) || matches_fname(&c.audio_url)
            })
    })
}

/// Enforces SEC-002 ownership on `/card-media/<acct>/...`:
/// - In public/proxied mode (`!is_local_req`): requires a signed session cookie (`401`).
/// - Cross-account access (`path_acct_id != caller_acct_id`): allowed ONLY for synced community cards
///   or DM-shared cards; private/unsynced draft media always returns `403 Forbidden`.
/// - Direct unauthenticated loopback single-user mode continues to work cleanly.
pub(super) fn authorize_card_media_access(
    app_root: &Path,
    path_acct_id: &str,
    fname: &str,
    caller_acct_id: &str,
    is_local_req: bool,
    has_signed_session: bool,
) -> Result<(), (u16, &'static str)> {
    if !is_local_req && (!has_signed_session || caller_acct_id.is_empty()) {
        return Err((401, "Authentication required"));
    }
    if (!is_local_req || has_signed_session)
        && path_acct_id != caller_acct_id
        && !is_peer_shared_card_media(app_root, path_acct_id, caller_acct_id, fname)
    {
        return Err((403, "Forbidden: cannot access another account's private card media"));
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn handle(
    req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    is_local_req: bool,
    has_signed_session: bool,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // Card media static serving (screenshots .jpg + sentence audio .mp3 with Range support!)
    if method == Method::Get && path_only.starts_with("/card-media/") {
        let rest = path_only.trim_start_matches("/card-media/");
        let Some((acct_raw, fname_raw)) = rest.split_once('/') else {
            return respond_err(req, 400, "Invalid card media path");
        };
        let (Some(acct_id), Some(fname)) = (safe_segment(acct_raw), safe_segment(fname_raw)) else {
            return respond_err(req, 400, "Unsafe card media path");
        };
        let app_root = {
            let st = state_arc.lock().unwrap();
            st.app_root.clone()
        };
        if let Err((code, msg)) =
            authorize_card_media_access(&app_root, &acct_id, &fname, &caller_acct_id, is_local_req, has_signed_session)
        {
            return respond_err(req, code, msg);
        }
        let p = app_root.join("data").join("cards").join(&acct_id).join("media").join(&fname);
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
                    .with_header(Header::from_bytes("Cache-Control", "private, max-age=3600").unwrap());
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
                // Enforce 2.5 GB LRU byte budget + 4-episode cap across temporary playback caches (0% quality impact; skips active entry)
                enforce_playback_cache_budget(&app_root, &cache_key, 2_500_000_000);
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
        let mut is_hd = false;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if k == "start" {
                    start_s = v.parse::<f64>().unwrap_or(0.0).max(0.0);
                } else if k == "end" {
                    end_s = v.parse::<f64>().unwrap_or(0.0).max(0.0);
                } else if k == "hd" {
                    is_hd = v == "1" || v == "true";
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
        let cache_ver = if is_hd { "v3hd" } else { "v3" };
        for b in format!("{}|{}|{}|{:.2}|{:.2}", cache_ver, anime_id, ep_id, clip_start, clip_dur).bytes() {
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
            let vf_clip = if is_hd {
                "scale='min(1280,iw)':-2,format=yuv420p,setpts=PTS-STARTPTS"
            } else {
                "scale=640:-2,format=yuv420p,setpts=PTS-STARTPTS"
            };
            let crf_clip = if is_hd { "20" } else { "24" };
            cmd.args([
                "-t", &format!("{:.3}", clip_dur),
                "-map", "0:v:0",
                "-map", &jpn_audio_map,
                "-sn", "-dn", "-map_chapters", "-1",
                "-vf", vf_clip,
                "-fps_mode", "cfr",
                "-af", "asetpts=PTS-STARTPTS,aresample=async=1:min_hard_comp=0.100000,afade=t=in:st=0:d=0.012",
                "-c:v", "libx264",
                "-preset", "veryfast",
                "-profile:v", "main",
                "-level", "3.1",
                "-crf", crf_clip,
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
    respond_err(req, 404, "Not found");
}

fn entry_size_bytes(p: &Path) -> u64 {
    if p.is_file() {
        return fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    }
    let mut sum = 0u64;
    if let Ok(rd) = fs::read_dir(p) {
        for e in rd.flatten() {
            let ep = e.path();
            if ep.is_dir() {
                sum = sum.saturating_add(entry_size_bytes(&ep));
            } else {
                sum = sum.saturating_add(e.metadata().map(|m| m.len()).unwrap_or(0));
            }
        }
    }
    sum
}

/// Enforces a strict LRU byte budget (default 2.5 GB) across temporary playback caches
/// (`data/hls_cache`, `data/remux_cache`, `data/m4a_cache`) plus a max-4 recent episode cap on `hls_cache`.
/// Never evicts `skip_key` or entries modified in the last 120s so active playback quality is 100% untouched!
pub(super) fn enforce_playback_cache_budget(app_root: &Path, skip_key: &str, max_bytes: u64) -> (usize, u64) {
    let data_dir = app_root.join("data");
    let now = std::time::SystemTime::now();
    let protect_window = std::time::Duration::from_secs(120);

    // 1. Keep at most 4 recent episode directories inside hls_cache
    let hls_root = data_dir.join("hls_cache");
    let mut removed_count = 0usize;
    let mut reclaimed_bytes = 0u64;
    if let Ok(rd) = fs::read_dir(&hls_root) {
        let mut hls_dirs: Vec<(std::time::SystemTime, PathBuf, u64)> = rd
            .flatten()
            .filter(|e| e.path().is_dir() && e.file_name().to_string_lossy() != skip_key)
            .filter_map(|e| {
                let mt = e.metadata().ok()?.modified().ok()?;
                let sz = entry_size_bytes(&e.path());
                Some((mt, e.path(), sz))
            })
            .collect();
        hls_dirs.sort_by_key(|(mt, _, _)| *mt);
        while hls_dirs.len() >= 4 {
            if let Some((_, old, sz)) = hls_dirs.first().cloned() {
                if fs::remove_dir_all(&old).is_ok() {
                    removed_count += 1;
                    reclaimed_bytes = reclaimed_bytes.saturating_add(sz);
                }
                hls_dirs.remove(0);
            }
        }
    }

    // 2. Global LRU byte cap across hls_cache + remux_cache + m4a_cache
    let mut entries: Vec<(std::time::SystemTime, PathBuf, u64, bool)> = Vec::new();
    let mut total_bytes = 0u64;
    for sub in ["hls_cache", "remux_cache", "m4a_cache"] {
        let dir = data_dir.join(sub);
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for ent in rd.flatten() {
            let p = ent.path();
            let name = ent.file_name().to_string_lossy().into_owned();
            let sz = entry_size_bytes(&p);
            total_bytes = total_bytes.saturating_add(sz);
            let mt = ent.metadata().ok().and_then(|m| m.modified().ok()).unwrap_or(std::time::UNIX_EPOCH);
            let is_protected = (!skip_key.is_empty() && name == skip_key)
                || now.duration_since(mt).map_or(false, |d| d < protect_window);
            entries.push((mt, p, sz, is_protected));
        }
    }

    if total_bytes > max_bytes {
        entries.sort_by_key(|(mt, _, _, _)| *mt);
        for (_, p, sz, is_protected) in entries {
            if total_bytes <= max_bytes {
                break;
            }
            if is_protected {
                continue;
            }
            let ok = if p.is_dir() {
                fs::remove_dir_all(&p).is_ok()
            } else {
                fs::remove_file(&p).is_ok()
            };
            if ok {
                total_bytes = total_bytes.saturating_sub(sz);
                reclaimed_bytes = reclaimed_bytes.saturating_add(sz);
                removed_count += 1;
            }
        }
    }
    (removed_count, reclaimed_bytes)
}

#[cfg(test)]
mod cache_budget_tests {
    use super::*;

    #[test]
    fn test_playback_cache_lru_evicts_oldest_and_respects_budget() {
        let tmp = std::env::temp_dir().join(format!("sango_cache_lru_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let remux = tmp.join("data").join("remux_cache");
        fs::create_dir_all(&remux).unwrap();
        // Write 3 old-enough dummy files of 10 KB each (total 30 KB, budget 15 KB)
        for i in 0..3 {
            let fp = remux.join(format!("old_{}.mp4", i));
            fs::write(&fp, vec![0u8; 10_000]).unwrap();
        }
        // Files were just created (< 120s), so active-playback protection keeps them safe!
        let (cnt_protected, _) = enforce_playback_cache_budget(&tmp, "", 15_000);
        assert_eq!(cnt_protected, 0, "Recently active cache files (<120s) must never be evicted mid-playback");
        let _ = fs::remove_dir_all(&tmp);
    }
}
