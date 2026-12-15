use super::*;

#[derive(Clone, Default, Debug)]
pub(super) struct AnkiWordSrs {
    pub interval: u32,
    pub reps: u32,
    pub lapses: u32,
    pub mature: bool,
    pub active_learning: bool,
    pub note_id: Option<i64>,
}

/// Reconciles local `MingoCard` rows against imported Anki SRS entries (SG-014):
/// - Updates SRS ONLY via a verified persistent `anki_note_id` link OR an explicit `sango_card_id`.
/// - NEVER claims an unlinked queued card by word alone (word matches inform vocab maturity only).
pub(super) fn reconcile_anki_cards_with_srs(
    cards: &mut [MingoCard],
    by_note: &HashMap<i64, AnkiWordSrs>,
    by_sango_card_id: &HashMap<String, AnkiWordSrs>,
    jm: Option<&LocalJmDict>,
) -> (bool, Vec<String>) {
    let mut claimed_notes: HashMap<i64, String> = HashMap::new();
    for card in cards.iter() {
        if let Some(nid) = card.anki_note_id {
            claimed_notes.entry(nid).or_insert_with(|| card.id.clone());
        }
    }

    let mut cards_dirty = false;
    let mut sango_card_words: Vec<String> = Vec::new();

    for card in cards.iter_mut() {
        let raw_tw = card.target_word.trim();
        let canon_tw = if !raw_tw.is_empty() && crate::vocab::has_jp_char(raw_tw) {
            crate::vocab::canonicalize_word_safe(jm, raw_tw)
        } else {
            String::new()
        };

        let matched_srs: Option<(&AnkiWordSrs, bool)> = if let Some(nid) = card.anki_note_id {
            by_note.get(&nid).map(|s| (s, false))
        } else if let Some(srs) = by_sango_card_id.get(&card.id) {
            let can_bind = match srs.note_id {
                Some(nid) => claimed_notes
                    .get(&nid)
                    .map(|owner| owner == &card.id)
                    .unwrap_or(true),
                None => false,
            };
            if can_bind {
                Some((srs, true))
            } else {
                None
            }
        } else {
            None
        };

        if let Some((srs, bind_from_explicit_id)) = matched_srs {
            let bind_note_id = if bind_from_explicit_id && card.anki_note_id.is_none() {
                srs.note_id
            } else {
                None
            };
            let next_note_id = card.anki_note_id.or(bind_note_id);
            let next_synced = card.anki_synced || next_note_id.is_some();
            if card.anki_interval_days != srs.interval
                || card.anki_reps != srs.reps
                || card.anki_lapses != srs.lapses
                || card.anki_mature != srs.mature
                || card.anki_note_id != next_note_id
                || card.anki_synced != next_synced
            {
                card.anki_interval_days = srs.interval;
                card.anki_reps = srs.reps;
                card.anki_lapses = srs.lapses;
                card.anki_mature = srs.mature;
                card.anki_note_id = next_note_id;
                card.anki_synced = next_synced;
                if let Some(nid) = next_note_id {
                    claimed_notes.insert(nid, card.id.clone());
                }
                cards_dirty = true;
            }
        }

        if card.anki_synced && !canon_tw.is_empty() {
            sango_card_words.push(canon_tw);
        }
    }

    (cards_dirty, sango_card_words)
}

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/anki/sync-vocab"
        || path_only == "/api/anki/proxy"
        || path_only.starts_with("/api/anki/tunnel/")
        || path_only.starts_with("/api/anki/media/")
        || path_only.starts_with("/api/anki/rwkv/")
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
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

        let mut by_word: HashMap<String, AnkiWordSrs> = HashMap::new();
        let mut by_note: HashMap<i64, AnkiWordSrs> = HashMap::new();
        let mut by_sango_card_id: HashMap<String, AnkiWordSrs> = HashMap::new();
        let mut ambiguous_sango_card_ids: HashSet<String> = HashSet::new();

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
                    let explicit_sango_card_id: Option<String> = c["sango_card_id"]
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string())
                        .or_else(|| {
                            c["tags"].as_array().and_then(|tags| {
                                tags.iter().find_map(|t| {
                                    t.as_str()
                                        .and_then(|s| s.strip_prefix("sango::card::"))
                                        .map(str::trim)
                                        .filter(|s| !s.is_empty())
                                        .map(|s| s.to_string())
                                })
                            })
                        });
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

                        if let Some(ref scid) = explicit_sango_card_id {
                            if !ambiguous_sango_card_ids.contains(scid) {
                                if let Some(existing) = by_sango_card_id.get(scid) {
                                    if existing.note_id != Some(nid) {
                                        by_sango_card_id.remove(scid);
                                        ambiguous_sango_card_ids.insert(scid.clone());
                                    }
                                }
                                if !ambiguous_sango_card_ids.contains(scid) {
                                    let se = by_sango_card_id.entry(scid.clone()).or_default();
                                    if interval > se.interval { se.interval = interval; }
                                    if reps > se.reps { se.reps = reps; }
                                    if lapses > se.lapses { se.lapses = lapses; }
                                    se.mature |= is_mature;
                                    se.active_learning |= is_active;
                                    se.note_id = Some(nid);
                                }
                            }
                        }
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
        // SG-014: Bind note identity ONLY via explicit `sango_card_id` or verified persistent `anki_note_id`.
        let cards_dir = app_root.join("data").join("cards").join(&cur_acct);
        let cards_file = cards_dir.join("cards.json");
        let mut deck = match routes_cards::DeckWrite::open(&cards_file) {
            Ok(deck) => deck,
            Err(e) => return routes_cards::deck_error(req, e),
        };
        let (cards_dirty, sango_card_words) = {
            let jm_g = jm_arc.lock().unwrap();
            reconcile_anki_cards_with_srs(
                &mut deck.cards,
                &by_note,
                &by_sango_card_id,
                jm_g.as_ref(),
            )
        };
        if cards_dirty {
            if let Err(e) = deck.commit() {
                return routes_cards::deck_error(req, e);
            }
        }
        let cards = deck.into_cards();

        let force_sync = v["force"].as_bool().unwrap_or(false);
        let mut newly_known: Vec<String> = Vec::new();
        let mut newly_learning: Vec<String> = Vec::new();
        let mut mature_total = 0usize;
        let mut learning_total = 0usize;

        let (vocab_snap, vocab_rev) = {
            let mut st = state_arc.lock().unwrap();
            // CRITICAL: Re-ensure caller's exact account after releasing mutex during JMdict/cards I/O!
            let _ = st.ensure_loaded_account(&cur_acct);
            let prev_vocab = st.user_ref(&caller_acct_id).vocab.clone();
            let prev_active = st.user_ref(&caller_acct_id).active_session.clone();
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
                    // SG-012: Commit profile to disk BEFORE publishing memory/revision/200 OK!
                    let rev = match st.try_save_vocab(&caller_acct_id) {
                        Ok(r) => r,
                        Err(e) => {
                            let u = st.user_mut(&caller_acct_id);
                            u.vocab = prev_vocab;
                            u.active_session = prev_active;
                            return respond_err(req, 500, &format!("Failed persisting Anki vocab sync: {}", e));
                        }
                    };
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

        // Feed canonicalized Anki card SRS snapshots into the universal per-user RWKV pool
        if !by_word.is_empty() {
            let rwkv_cards: Vec<serde_json::Value> = by_word
                .iter()
                .filter(|(_, srs)| srs.reps > 0 || srs.interval > 0)
                .map(|(w, srs)| {
                    serde_json::json!({
                        "word": w,
                        "note_id": srs.note_id.unwrap_or(0),
                        "interval": srs.interval,
                        "reps": srs.reps,
                        "lapses": srs.lapses,
                    })
                })
                .collect();
            if !rwkv_cards.is_empty() {
                let rwkv_payload = serde_json::json!({
                    "source": if cur_acct == "default" { "host-local" } else { "sango2anki" },
                    "cards": rwkv_cards,
                });
                let _ = crate::rwkv_pool::sync_user_revlog(&app_root, &cur_acct, &rwkv_payload);
            }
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

    // 8. /api/anki/rwkv/* — Universal per-user RWKV pool + owner-only host `sango_rwkv_bridge` (127.0.0.1:8766)
    if path_only.starts_with("/api/anki/rwkv/") {
        // 8a. POST /api/anki/rwkv/sync-revlog — Universal (owner OR remote sango2anki peer, scoped strictly to caller_acct_id)
        if method == Method::Post && path_only == "/api/anki/rwkv/sync-revlog" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let mut v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let (app_root, jm_arc) = {
                let st = state_arc.lock().unwrap();
                (st.app_root.clone(), Arc::clone(&st.jmdict))
            };
            // Canonicalize card words against JMdict so word_retrievability_map keys match vocab/knowledge SSoT
            if let Some(arr) = v.get_mut("cards").and_then(|c| c.as_array_mut()) {
                let jm_g = jm_arc.lock().unwrap();
                for c in arr.iter_mut() {
                    if let Some(raw_w) = c.get("word").and_then(|w| w.as_str()).map(|s| s.trim().to_string()) {
                        if !raw_w.is_empty() && crate::vocab::has_jp_char(&raw_w) {
                            let canon = crate::vocab::canonicalize_word_safe(jm_g.as_ref(), &raw_w);
                            if !canon.is_empty() {
                                if let Some(obj) = c.as_object_mut() {
                                    obj.insert("word".to_string(), serde_json::json!(canon));
                                }
                            }
                        }
                    }
                }
            }
            match crate::rwkv_pool::sync_user_revlog(&app_root, &caller_acct_id, &v) {
                Ok(summary) => {
                    respond_json(
                        req,
                        200,
                        &serde_json::json!({
                            "ok": true,
                            "account_id": caller_acct_id,
                            "has_data": summary.has_data,
                            "source": summary.source,
                            "reviews_7d": summary.reviews_7d,
                            "review_days_7d": summary.review_days_7d,
                            "retention_pct": summary.retention_pct,
                            "mean_r": summary.mean_r,
                            "tracked_words": summary.tracked_words,
                            "updated_at_ms": summary.updated_at_ms,
                            "summary": summary,
                        }),
                    );
                }
                Err(e) => respond_err(req, 400, &e),
            }
            return;
        }

        // 8b. GET /api/anki/rwkv/summary — Universal per-account RWKV memory & consistency summary
        if method == Method::Get && path_only == "/api/anki/rwkv/summary" {
            let app_root = {
                let st = state_arc.lock().unwrap();
                st.app_root.clone()
            };
            let summary = crate::rwkv_pool::load_user_summary(&app_root, &caller_acct_id);
            respond_json(
                req,
                200,
                &serde_json::json!({
                    "ok": true,
                    "account_id": caller_acct_id,
                    "has_data": summary.has_data,
                    "source": summary.source,
                    "reviews_7d": summary.reviews_7d,
                    "review_days_7d": summary.review_days_7d,
                    "retention_pct": summary.retention_pct,
                    "mean_r": summary.mean_r,
                    "tracked_words": summary.tracked_words,
                    "updated_at_ms": summary.updated_at_ms,
                    "summary": summary,
                }),
            );
            return;
        }

        // 8c. Host-only bridge endpoints (`sango_rwkv_bridge` on 127.0.0.1:8766)
        if method == Method::Get && path_only == "/api/anki/rwkv/status" {
            if caller_acct_id != "default" {
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "available": false }),
                );
                return;
            }
            match crate::anki_tunnel::invoke_local_rwkv_bridge(
                "GET",
                "/status",
                None,
                std::time::Duration::from_millis(1500),
            ) {
                Ok((200, mut val)) => {
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("available".to_string(), serde_json::json!(true));
                    }
                    respond_json(req, 200, &val);
                }
                _ => {
                    respond_json(
                        req,
                        200,
                        &serde_json::json!({ "ok": true, "available": false }),
                    );
                }
            }
            return;
        }
        if caller_acct_id != "default" {
            return respond_err(req, 403, "RWKV bridge is restricted to the host owner account");
        }
        if method == Method::Post && path_only == "/api/anki/rwkv/start" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            match crate::anki_tunnel::invoke_local_rwkv_bridge(
                "POST",
                "/live/start",
                Some(&v),
                std::time::Duration::from_secs(22),
            ) {
                Ok((code, val)) => respond_json(req, code, &val),
                Err(e) => respond_err(req, 502, &e),
            }
            return;
        }
        if method == Method::Post && path_only == "/api/anki/rwkv/stop" {
            match crate::anki_tunnel::invoke_local_rwkv_bridge(
                "POST",
                "/live/stop",
                Some(&serde_json::json!({})),
                std::time::Duration::from_secs(10),
            ) {
                Ok((code, val)) => respond_json(req, code, &val),
                Err(e) => respond_err(req, 502, &e),
            }
            return;
        }
        if method == Method::Post && path_only == "/api/anki/rwkv/checkpoint" {
            let body = read_body_string(&mut req).unwrap_or_else(|_| "{}".to_string());
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_else(|_| serde_json::json!({}));
            match crate::anki_tunnel::invoke_local_rwkv_bridge(
                "POST",
                "/checkpoint",
                Some(&v),
                std::time::Duration::from_secs(15),
            ) {
                Ok((code, val)) => respond_json(req, code, &val),
                Err(e) => respond_err(req, 502, &e),
            }
            return;
        }
    }

    respond_err(req, 404, "Not found");
}
