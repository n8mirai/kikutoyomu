use super::*;

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/knowledge/calibrate"
        || path_only.starts_with("/api/ai/")
        || path_only == "/api/cloud/sync"
        || path_only.starts_with("/api/oauth/")
        || path_only.starts_with("/api/toggl/")
        || path_only.starts_with("/api/seeder/")
        || path_only == "/api/subs/match-kitsunekko"
        || path_only.starts_with("/api/pipeline/")
}

static PIPELINE_JOBS_RESP_CACHE: std::sync::OnceLock<
    std::sync::Mutex<Option<(std::time::Instant, u64, Arc<CachedJsonPayload>)>>,
> = std::sync::OnceLock::new();

fn invalidate_pipeline_jobs_cache() {
    if let Some(c) = PIPELINE_JOBS_RESP_CACHE.get() {
        if let Ok(mut g) = c.lock() {
            *g = None;
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    is_local_req: bool,
    engine_unlocked: bool,
    state_arc: Arc<Mutex<SharedState>>,
) {
    if method != Method::Get
        && (path_only.starts_with("/api/pipeline/") || path_only.starts_with("/api/seeder/"))
    {
        invalidate_pipeline_jobs_cache();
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
            let stats = st.compute_stats_for(&caller_acct_id);
            let learning: Vec<&str> = st.user_ref(&caller_acct_id).vocab.learning.iter().take(30).map(|s| s.as_str()).collect();
            let recent: Vec<String> = st
                .user_ref(&caller_acct_id)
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
                st.user_ref(&caller_acct_id).vocab.known.len(),
                st.user_ref(&caller_acct_id).vocab.learning.len(),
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
                                    st.user_mut(&caller_acct_id).vocab.set_status(&raw_w, "unknown");
                                }
                                st.user_mut(&caller_acct_id).vocab.set_status(&word, &status);
                                let _ = st.save_vocab_and_profile_for(&caller_acct_id);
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
        let body = match read_body_capped(&mut req, 8192) {
            Ok(b) => b,
            Err(e) => return respond_err(req, e.status_code(), &e.message()),
        };
        let parsed: CloudSyncReq = serde_json::from_str(&body).unwrap_or(CloudSyncReq {
            url: None,
            secret: None,
        });
        let new_url = parsed
            .url
            .map(|u| u.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty());
        let new_secret = parsed
            .secret
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        // SEC-001: Cloud Sync Worker URL and global bearer secret are strictly host-owner managed.
        // Non-owner accounts MUST NOT redirect sync traffic or mutate host-global credentials.
        let can_edit_host_cloud =
            is_cloud_sync_host_owner(&caller_acct_id, is_local_req, engine_unlocked);
        if !can_edit_host_cloud && (new_url.is_some() || new_secret.is_some()) {
            return respond_err(
                req,
                403,
                "Only the host owner can configure Cloud Sync URL or secret",
            );
        }
        if let Some(ref u) = new_url {
            if let Err(e) = cloud_sync::resolve_and_validate_outbound_public_url(u) {
                return respond_err(req, 400, &format!("Invalid Cloud Sync URL: {}", e));
            }
        }
        if can_edit_host_cloud && (new_url.is_some() || new_secret.is_some()) {
            let save_res: std::io::Result<()> = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&caller_acct_id);
                let prev_host_url = st.host_cloud_sync_url.clone();
                let prev_secret = st.cloud_sync_secret.clone();
                let mut changed = false;
                if let Some(ref clean_u) = new_url {
                    if st.host_cloud_sync_url != *clean_u
                        || st.user_ref(&caller_acct_id).data.config.cloud_sync_url != *clean_u
                    {
                        st.host_cloud_sync_url = clean_u.clone();
                        changed = true;
                    }
                }
                if let Some(ref clean_s) = new_secret {
                    if st.cloud_sync_secret != *clean_s {
                        st.cloud_sync_secret = clean_s.clone();
                        changed = true;
                    }
                }
                if changed {
                    let res = st.mutate_account_data(&caller_acct_id, |data| {
                        if let Some(ref clean_u) = new_url {
                            data.config.cloud_sync_url = clean_u.clone();
                        }
                    });
                    if res.is_err() {
                        st.host_cloud_sync_url = prev_host_url;
                        st.cloud_sync_secret = prev_secret;
                    }
                    res
                } else {
                    Ok(())
                }
            };
            if let Err(e) = save_res {
                return respond_err(
                    req,
                    500,
                    &format!("Failed saving Cloud Sync settings: {}", e),
                );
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
                        "config": st.public_config_for(&caller_acct_id),
                        "vocab": st.user_ref(&caller_acct_id).vocab,
                        "vocab_rev": rev,
                        "history": st.user_ref(&caller_acct_id).data.history,
                        "progress": st.user_ref(&caller_acct_id).data.progress,
                        "playlists": st.user_ref(&caller_acct_id).data.playlists,
                        "stats": st.compute_stats_for(&caller_acct_id),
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
            let prev_oauth = st.google_oauth.clone();
            let prev_pending = st.pending_oauth.clone();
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
                st.google_oauth = prev_oauth;
                st.pending_oauth = prev_pending;
                return respond_err(req, 400, "Enter your Google Desktop OAuth Client ID first");
            }
            let (pending, url) = oauth::start_google_pkce(&cid, &redirect_uri);
            st.pending_oauth = Some(pending);
            if let Err(e) = st.mutate_account_data(&caller_acct_id, |_| ()) {
                st.google_oauth = prev_oauth;
                st.pending_oauth = prev_pending;
                return respond_err(req, 500, &format!("Failed saving OAuth state: {}", e));
            }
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
                let save_res: std::io::Result<()> = {
                    let mut st = state_arc.lock().unwrap();
                    let save_acct = if caller_acct_id.is_empty() {
                        "default"
                    } else {
                        caller_acct_id.as_str()
                    };
                    let prev_oauth = st.google_oauth.clone();
                    st.google_oauth = oauth_sec;
                    let res = st.mutate_account_data(save_acct, |_| ());
                    if res.is_err() {
                        st.google_oauth = prev_oauth;
                    }
                    res
                };
                if let Err(e) = save_res {
                    let resp = Response::from_string(html_page(
                        false,
                        "OAuth save failed",
                        &format!("Failed saving OAuth credentials: {}", e),
                    ))
                    .with_status_code(StatusCode(500))
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                    let _ = req.respond(resp);
                    return;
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
            let prev_oauth = st.google_oauth.clone();
            let prev_pending = st.pending_oauth.clone();
            st.google_oauth.access_token.clear();
            st.google_oauth.refresh_token.clear();
            st.google_oauth.expires_at_unix = 0;
            st.google_oauth.email.clear();
            st.pending_oauth = None;
            if let Err(e) = st.mutate_account_data(&caller_acct_id, |_| ()) {
                st.google_oauth = prev_oauth;
                st.pending_oauth = prev_pending;
                return respond_err(req, 500, &format!("Failed disconnecting Google OAuth: {}", e));
            }
            st.public_config_for(&caller_acct_id)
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
            let prev_oauth = st.google_oauth.clone();
            let prev_yt_pending = st.pending_yt_oauth.clone();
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
                st.google_oauth = prev_oauth;
                st.pending_yt_oauth = prev_yt_pending;
                return respond_err(req, 400, "Host Google OAuth Client ID is not configured yet");
            }
            let acct_id = caller_acct_id.clone();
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
            if let Err(e) = st.mutate_account_data(&caller_acct_id, |_| ()) {
                st.google_oauth = prev_oauth;
                st.pending_yt_oauth = prev_yt_pending;
                return respond_err(req, 500, &format!("Failed saving YouTube OAuth state: {}", e));
            }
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
                let save_res: std::io::Result<()> = {
                    let mut st = state_arc.lock().unwrap();
                    let prev_tok = st.profile_yt_oauth.get(&acct_id).cloned();
                    if toks.refresh_token.is_empty() {
                        if let Some(ref prev) = prev_tok {
                            toks.refresh_token = prev.refresh_token.clone();
                        }
                    }
                    st.profile_yt_oauth.insert(acct_id.clone(), toks);
                    let res = st.mutate_account_data(&acct_id, |_| ());
                    if res.is_err() {
                        match prev_tok {
                            Some(prev) => {
                                st.profile_yt_oauth.insert(acct_id, prev);
                            }
                            None => {
                                st.profile_yt_oauth.remove(&acct_id);
                            }
                        }
                    }
                    res
                };
                if let Err(e) = save_res {
                    let resp = Response::from_string(html_page(
                        false,
                        "YouTube OAuth Save Failed",
                        &format!("Failed saving YouTube OAuth token: {}", e),
                    ))
                    .with_status_code(StatusCode(500))
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap());
                    let _ = req.respond(resp);
                    return;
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
            let save_res: std::io::Result<()> = {
                let mut st = state_arc.lock().unwrap();
                let prev_tok = st.profile_yt_oauth.get(&acct_id).cloned();
                st.profile_yt_oauth.insert(acct_id.clone(), toks.clone());
                let res = st.mutate_account_data(&caller_acct_id, |_| ());
                if res.is_err() {
                    match prev_tok {
                        Some(prev) => {
                            st.profile_yt_oauth.insert(acct_id.clone(), prev);
                        }
                        None => {
                            st.profile_yt_oauth.remove(&acct_id);
                        }
                    }
                }
                res
            };
            if let Err(e) = save_res {
                return respond_err(req, 500, &format!("Failed saving refreshed YouTube token: {}", e));
            }
        }
        let access_token = toks.access_token.clone();
        if toks.pfp_url.trim().is_empty() {
            if let Some(pfp) = oauth::fetch_youtube_my_pfp(&access_token) {
                let mut st = state_arc.lock().unwrap();
                if let Some(t) = st.profile_yt_oauth.get_mut(&acct_id) {
                    t.pfp_url = pfp;
                }
                st.save_secrets_only();
            }
        }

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
        let now_rfc = timeutil::now_utc_rfc3339();
        let (added, skipped_non_jp, pub_cfg, subs_after) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let prev_synced_at = st.profile_yt_oauth.get(&acct_id).map(|t| t.synced_at.clone());
            if let Some(t) = st.profile_yt_oauth.get_mut(&acct_id) {
                t.synced_at = now_rfc.clone();
            }
            let mut added_local = 0usize;
            let mut skipped_local = 0usize;
            let save_res = st.mutate_account_data(&caller_acct_id, |data| {
                let blocked_snap = data.config.yt_blocked_channels.clone();
                let list = &mut data.config.yt_subscriptions;
                for (ch_id, title, desc, pfp) in raw_subs {
                    let t_lc = title.trim().to_ascii_lowercase();
                    if blocked_snap.iter().any(|b| {
                        (!ch_id.is_empty() && b.channel_id == ch_id)
                            || (!t_lc.is_empty() && b.name.trim().to_ascii_lowercase() == t_lc)
                    }) {
                        skipped_local += 1;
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
                        skipped_local += 1;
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
                        added_local += 1;
                    }
                }
                data.config.yt_oauth_taste = crate::models::YtOAuthTaste {
                    liked_video_ids: liked_jp_ids.clone(),
                    liked_channel_ids: liked_ch_ids.clone(),
                    taste_keywords: taste_keywords.clone(),
                    synced_at: now_rfc.clone(),
                };
            });
            if let Err(e) = save_res {
                if let (Some(t), Some(prev)) = (st.profile_yt_oauth.get_mut(&acct_id), prev_synced_at) {
                    t.synced_at = prev;
                }
                return respond_err(req, 500, &format!("Failed saving YouTube sync: {}", e));
            }
            st.user_mut(&caller_acct_id).yt_cat_cache.clear();
            (
                added_local,
                skipped_local,
                st.public_config_for(&caller_acct_id),
                st.user_ref(&caller_acct_id).data.config.yt_subscriptions.clone(),
            )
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
            let id = caller_acct_id.clone();
            let prev_yt = st.profile_yt_oauth.remove(&id);
            if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                data.config.yt_oauth_taste = crate::models::YtOAuthTaste::default();
            }) {
                if let Some(prev) = prev_yt {
                    st.profile_yt_oauth.insert(id, prev);
                }
                return respond_err(req, 500, &format!("Failed disconnecting YouTube OAuth: {}", e));
            }
            st.user_mut(&caller_acct_id).yt_cat_cache.clear();
            st.public_config_for(&caller_acct_id)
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
                .unwrap_or_else(|| st.user_ref(&caller_acct_id).data.config.toggl_api_token.clone())
        };
        match toggl::test_connection(&token) {
            Ok(res) => {
                // Persist token + default workspace if none set yet
                let pub_cfg = {
                    let mut st = state_arc.lock().unwrap();
                    let clean_tok = token.trim().to_string();
                    if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                        data.config.toggl_api_token = clean_tok;
                        if data.config.toggl_workspace_id.is_none() {
                            if let Some(wid) = res.default_workspace_id {
                                data.config.toggl_workspace_id = Some(wid);
                                if let Some(w) = res.workspaces.iter().find(|w| w.id == wid) {
                                    data.config.toggl_workspace_name = w.name.clone();
                                }
                            }
                        }
                    }) {
                        return respond_err(req, 500, &format!("Failed saving Toggl config: {}", e));
                    }
                    st.public_config_for(&caller_acct_id)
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
                st.user_ref(&caller_acct_id).data.config.toggl_api_token.clone(),
                st.user_ref(&caller_acct_id).data.config.toggl_workspace_id,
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
        let app_root = state_arc.lock().unwrap().app_root.clone();
        // Pure read-only status + live metric sync into jobs.json (NO racing auto-cataloguer on GET!)
        let st = crate::seeder::get_status(&app_root);
        crate::seeder::sync_live_status_to_jobs(&app_root, &st);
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
                "newly_catalogued": serde_json::json!([]),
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
                // Single unified 9-stage pipeline (NEVER spawns offload concurrently with subs!)
                let opts = PipelineRunOpts {
                    job_id: if cat.job_id.is_empty() {
                        None
                    } else {
                        Some(cat.job_id.clone())
                    },
                    is_final_window: true,
                    ..Default::default()
                };
                spawn_pipeline_for_series(&state_arc, cat.series_id.clone(), opts);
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
        let (r2_url, r2_secret, jimaku_key) = {
            let st = state_arc.lock().unwrap();
            let jk = st.jimaku_api_key.trim().to_string();
            (
                st.cloud_sync_url(),
                st.cloud_sync_secret.trim().to_string(),
                if jk.is_empty() { None } else { Some(jk) },
            )
        };
        let sdir_sub = media_root.join(&anime_id);
        match crate::kitsunekko::match_series_subtitles_detailed(
            &app_root,
            &media_root,
            &refreshed_series,
            query_opt.as_deref(),
            jimaku_key.as_deref(),
            |ep, _def| {
                let Some(ref fnm) = ep.filename else {
                    return String::new();
                };
                let lp = sdir_sub.join(fnm);
                if lp.is_file() {
                    return lp.to_string_lossy().to_string();
                }
                if !r2_url.is_empty() {
                    let st = state_arc.lock().unwrap();
                    let r2_sid = st.resolve_r2_series_id(&anime_id, fnm);
                    return cloud_sync::remote_stream_url(&r2_url, &r2_secret, &r2_sid, fnm);
                }
                String::new()
            },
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
                // Eagerly pre-tokenize newly acquired subtitles in the background!
                if res.downloaded > 0 || embedded_extracted > 0 {
                    let mut opts = PipelineRunOpts::default();
                    opts.only_stage = Some("tokenize".into());
                    opts.skip_offload = true;
                    spawn_pipeline_for_series(&state_arc, anime_id.clone(), opts);
                }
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
                    let mut opts = PipelineRunOpts::default();
                    opts.only_stage = Some("tokenize".into());
                    opts.skip_offload = true;
                    spawn_pipeline_for_series(&state_arc, anime_id.clone(), opts);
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

    // ================= TRANSPARENT LIQUID GLASS PIPELINE & AUDIT/REPAIR API =================

    // GET /api/pipeline/jobs — Complete transparent view of all jobs, per-stage & per-episode telemetry, Engine Health & R2 storage!
    if method == Method::Get && path_only == "/api/pipeline/jobs" {
        let cur_lib_rev = state_arc.lock().unwrap().library_rev;
        let cache_cell = PIPELINE_JOBS_RESP_CACHE.get_or_init(|| std::sync::Mutex::new(None));
        let cached_payload: Option<Arc<CachedJsonPayload>> = cache_cell
            .lock()
            .ok()
            .and_then(|g| {
                g.as_ref().and_then(|(ts, rev, p)| {
                    if *rev == cur_lib_rev && ts.elapsed() < std::time::Duration::from_millis(1500) {
                        Some(Arc::clone(p))
                    } else {
                        None
                    }
                })
            });
        if let Some(hit) = cached_payload {
            hit.respond(req, 200);
            return;
        }
        let (
            app_root,
            sudachi_ready,
            whisper_ready,
            r2_configured,
            jimaku_configured,
            r2_total_bytes,
            r2_file_count,
            r2_offload_status,
            library_rev,
        ) = {
            let st = state_arc.lock().unwrap();
            let sud = st.morph.lock().unwrap().is_some();
            let bytes: u64 = st.remote_media.iter().map(|m| m.size).sum();
            (
                st.app_root.clone(),
                sud,
                false, // Whisper AI subtitle fallback permanently disabled (human JP subs only)
                !st.cloud_sync_url().is_empty(),
                !st.jimaku_api_key.trim().is_empty(),
                bytes,
                st.remote_media.len(),
                st.r2_offload_status.clone(),
                st.library_rev,
            )
        };
        let seeder_st = crate::seeder::get_status(&app_root);
        crate::seeder::sync_live_status_to_jobs(&app_root, &seeder_st);
        let now_ts = timeutil::now_unix_secs();
        let mut jobs = crate::pipeline::load_jobs(&app_root);
        for j in &mut jobs {
            j.evaluate_live_stall(now_ts);
        }
        let health = crate::pipeline::collect_engine_health(
            &app_root,
            sudachi_ready,
            whisper_ready,
            r2_configured,
            jimaku_configured,
            seeder_st.aria2_available,
            seeder_st.daemon_running,
            seeder_st.version.clone(),
        );
        let r2_gb = (r2_total_bytes as f64) / 1_000_000_000.0;
        let billable_gb = (r2_gb - 10.0).max(0.0);
        let monthly_cost_usd = billable_gb * 0.015;
        let ign_path = app_root.join("data/seeder/ignored_warnings.json");
        let ignored_warnings: Vec<String> = fs::read_to_string(&ign_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default();
        let payload = Arc::new(CachedJsonPayload::from_value(&serde_json::json!({
            "jobs": jobs,
            "health": health,
            "seeder": seeder_st,
            "library_rev": library_rev,
            "ignored_warnings": ignored_warnings,
            "auto_healed": crate::server::pipeline_runner::auto_healed_total(),
            "r2_storage": {
                "total_bytes": r2_total_bytes,
                "gb": r2_gb,
                "file_count": r2_file_count,
                "free_tier_gb": 10.0,
                "monthly_cost_usd": monthly_cost_usd,
                "offload_status": r2_offload_status
            }
        })));
        if let Ok(mut g) = cache_cell.lock() {
            *g = Some((std::time::Instant::now(), library_rev, Arc::clone(&payload)));
        }
        payload.respond(req, 200);
        return;
    }

    // POST /api/pipeline/ignore-warning — Persist ignored engine warnings/errors (e.g. missing OVA/Special subs)
    if method == Method::Post && path_only == "/api/pipeline/ignore-warning" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let mut keys: Vec<String> = Vec::new();
        if let Some(k) = parsed.get("key").and_then(|v| v.as_str()) {
            if !k.trim().is_empty() {
                keys.push(k.trim().to_string());
            }
        }
        if let Some(arr) = parsed.get("keys").and_then(|v| v.as_array()) {
            for v in arr {
                if let Some(s) = v.as_str() {
                    if !s.trim().is_empty() {
                        keys.push(s.trim().to_string());
                    }
                }
            }
        }
        let ignore = parsed.get("ignore").and_then(|v| v.as_bool()).unwrap_or(true);
        let clear_all = parsed.get("clear_all").and_then(|v| v.as_bool()).unwrap_or(false);
        let app_root = state_arc.lock().unwrap().app_root.clone();
        let ign_dir = app_root.join("data/seeder");
        let _ = fs::create_dir_all(&ign_dir);
        let ign_path = ign_dir.join("ignored_warnings.json");
        let mut set: std::collections::BTreeSet<String> = fs::read_to_string(&ign_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default()
            .into_iter()
            .collect();
        if clear_all {
            set.clear();
        } else if ignore {
            for k in keys {
                set.insert(k);
            }
        } else {
            for k in keys {
                set.remove(&k);
            }
        }
        let out: Vec<String> = set.into_iter().collect();
        if let Ok(raw) = serde_json::to_string_pretty(&out) {
            let tmp = ign_path.with_extension("json.tmp");
            if fs::write(&tmp, &raw).is_ok() {
                let _ = fs::rename(&tmp, &ign_path);
            } else {
                let _ = fs::write(&ign_path, &raw);
            }
        }
        respond_json(req, 200, &serde_json::json!({ "ok": true, "ignored_warnings": out }));
        return;
    }

    // POST /api/pipeline/jobs/clear-completed — Prune completed job cards from history
    if method == Method::Post && path_only == "/api/pipeline/jobs/clear-completed" {
        let app_root = state_arc.lock().unwrap().app_root.clone();
        let removed = crate::pipeline::clear_completed_jobs(&app_root);
        respond_json(req, 200, &serde_json::json!({ "ok": true, "removed": removed }));
        return;
    }

    // POST /api/pipeline/jobs/{id}/retry — Re-run a single stage or full pipeline with optional custom subtitle query
    if method == Method::Post
        && path_only.starts_with("/api/pipeline/jobs/")
        && path_only.ends_with("/retry")
    {
        let raw_jid = path_only
            .trim_start_matches("/api/pipeline/jobs/")
            .trim_end_matches("/retry");
        let job_id = percent_decode_str(raw_jid).decode_utf8_lossy().to_string();
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let raw_stage = parsed
            .get("stage")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != "all");
        let stage = raw_stage
            .as_deref()
            .map(|s| crate::pipeline::canonical_stage_key(s).to_string());
        let query_override = parsed
            .get("query_override")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let force_resub = parsed.get("force_resub").and_then(|v| v.as_bool()).unwrap_or(false);
        let force_resync = parsed.get("force_resync").and_then(|v| v.as_bool()).unwrap_or(false);
        let force_retokenize = parsed
            .get("force_retokenize")
            .and_then(|v| v.as_bool())
            .unwrap_or(raw_stage.as_deref() == Some("tokenize"));

        let app_root = state_arc.lock().unwrap().app_root.clone();
        let job_opt = crate::pipeline::load_jobs(&app_root)
            .into_iter()
            .find(|j| j.id.eq_ignore_ascii_case(&job_id));
        let Some(job) = job_opt else {
            return respond_err(req, 404, "Pipeline job not found");
        };
        if job.resolved_series_id.is_empty() {
            return respond_err(req, 400, "Job has no resolved series folder yet — wait for acquire or remap series");
        }
        let stage_lbl = stage.clone().unwrap_or_else(|| "all".into());
        crate::pipeline::update_job(&app_root, &job.id, |j| {
            j.status = "active".into();
            j.stuck_reason = None;
            j.touch_progress(format!("Manual retry queued (stage: {})", stage_lbl));
            j.push_event(
                "info",
                &stage_lbl,
                None,
                format!("Manual retry triggered (stage: {})", stage_lbl),
            );
        });
        let force_retrace = parsed.get("force_retrace").and_then(|v| v.as_bool()).unwrap_or(false);
        let skip_offload = matches!(stage.as_deref(), Some("acquire" | "subtitles"));
        let opts = PipelineRunOpts {
            job_id: Some(job.id.clone()),
            only_filenames: None,
            query_override,
            only_stage: stage,
            force_resub,
            force_resync,
            force_retokenize,
            force_retrace,
            is_final_window: true,
            skip_offload,
        };
        spawn_pipeline_for_series(&state_arc, job.resolved_series_id.clone(), opts);
        respond_json(req, 200, &serde_json::json!({ "ok": true, "job_id": job.id }));
        return;
    }

    // POST /api/pipeline/jobs/{id}/remap — Remap a job to a different target series slug & re-identify!
    if method == Method::Post
        && path_only.starts_with("/api/pipeline/jobs/")
        && path_only.ends_with("/remap")
    {
        let raw_jid = path_only
            .trim_start_matches("/api/pipeline/jobs/")
            .trim_end_matches("/remap");
        let job_id = percent_decode_str(raw_jid).decode_utf8_lossy().to_string();
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let raw_series = parsed
            .get("series_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        let Some(new_sid) = safe_segment(&crate::media_parser::deterministic_slug(raw_series)) else {
            return respond_err(req, 400, "Invalid target series_id");
        };
        let (app_root, media_root) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), st.media_root.clone())
        };
        let old_sid_opt = crate::pipeline::load_jobs(&app_root)
            .into_iter()
            .find(|j| j.id.eq_ignore_ascii_case(&job_id))
            .map(|j| j.resolved_series_id);
        let Some(old_sid) = old_sid_opt else {
            return respond_err(req, 404, "Pipeline job not found");
        };
        // If old local folder exists and differs from new_sid, merge files safely into new_sid!
        if !old_sid.is_empty() && old_sid != new_sid {
            let old_dir = media_root.join(&old_sid);
            let new_dir = media_root.join(&new_sid);
            if old_dir.is_dir() && !new_dir.exists() {
                let _ = fs::rename(&old_dir, &new_dir);
            }
        }
        crate::pipeline::update_job(&app_root, &job_id, |j| {
            j.resolved_series_id = new_sid.clone();
            j.push_event(
                "info",
                "identify",
                None,
                format!("Remapped series '{}' -> '{}' by user", old_sid, new_sid),
            );
        });
        state_arc.lock().unwrap().rescan();
        // Trigger fresh identify + subtitles + tokenize on the remapped series!
        let opts = PipelineRunOpts {
            job_id: Some(job_id.clone()),
            is_final_window: true,
            ..Default::default()
        };
        spawn_pipeline_for_series(&state_arc, new_sid.clone(), opts);
        respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "job_id": job_id, "series_id": new_sid }),
        );
        return;
    }

    // POST /api/pipeline/jobs/{id}/include-item — Opt-in a skipped NCOP/NCED/Extra file from a torrent batch!
    if method == Method::Post
        && path_only.starts_with("/api/pipeline/jobs/")
        && path_only.ends_with("/include-item")
    {
        let raw_jid = path_only
            .trim_start_matches("/api/pipeline/jobs/")
            .trim_end_matches("/include-item");
        let job_id = percent_decode_str(raw_jid).decode_utf8_lossy().to_string();
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = match serde_json::from_str(&body) {
            Ok(v) => v,
            Err(_) => return respond_err(req, 400, "Invalid JSON"),
        };
        let Some(aria2_idx) = parsed.get("aria2_idx").and_then(|v| v.as_u64()).map(|n| n as usize) else {
            return respond_err(req, 400, "Missing aria2_idx");
        };
        let app_root = state_arc.lock().unwrap().app_root.clone();
        match crate::seeder::include_skipped_torrent_item(&app_root, &job_id, aria2_idx) {
            Ok(()) => respond_json(req, 200, &serde_json::json!({ "ok": true })),
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // DELETE /api/pipeline/jobs/{id} — Remove a job card from pipeline history (and aria2 if active)
    if method == Method::Delete && path_only.starts_with("/api/pipeline/jobs/") {
        let raw_jid = path_only.trim_start_matches("/api/pipeline/jobs/");
        let job_id = percent_decode_str(raw_jid).decode_utf8_lossy().to_string();
        let app_root = state_arc.lock().unwrap().app_root.clone();
        let job_opt = crate::pipeline::load_jobs(&app_root)
            .into_iter()
            .find(|j| j.id.eq_ignore_ascii_case(&job_id));
        if let Some(j) = job_opt {
            if !j.gid.is_empty() || j.id.len() == 40 {
                let _ = crate::seeder::remove_gid(&app_root, &j.gid, &j.id);
            }
        }
        let removed = crate::pipeline::remove_job(&app_root, &job_id);
        respond_json(req, 200, &serde_json::json!({ "ok": true, "removed": removed }));
        return;
    }

    // GET /api/pipeline/audit — Non-destructive dry-run diagnostic audit of every series in media/
    if method == Method::Get && path_only == "/api/pipeline/audit" {
        let (app_root, media_root, lib_snap, r2_configured) = {
            let st = state_arc.lock().unwrap();
            (
                st.app_root.clone(),
                st.media_root.clone(),
                st.library.clone(),
                !st.cloud_sync_url().is_empty(),
            )
        };
        let report = crate::pipeline::audit_library(&app_root, &media_root, &lib_snap, r2_configured);
        respond_json(req, 200, &report);
        return;
    }

    // POST /api/pipeline/backfill-traces — Fast Engine AI Trace validation, orphan prune & backfill!
    if method == Method::Post && path_only == "/api/pipeline/backfill-traces" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let target = parsed
            .get("series_id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let force = parsed.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
        match spawn_engine_trace_backfill(&state_arc, target, force) {
            Ok(v) => respond_json(req, 200, &v),
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // POST /api/pipeline/repair — Opt-in 1-click tracked Repair Job for a single series_id OR "all"!
    if method == Method::Post && path_only == "/api/pipeline/repair" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let target = parsed
            .get("series_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if target.is_empty() {
            return respond_err(req, 400, "Missing series_id (or \"all\")");
        }
        let force_resync = parsed.get("force_resync").and_then(|v| v.as_bool()).unwrap_or(false);
        let (app_root, media_root, lib_snap, r2_configured) = {
            let st = state_arc.lock().unwrap();
            (
                st.app_root.clone(),
                st.media_root.clone(),
                st.library.clone(),
                !st.cloud_sync_url().is_empty(),
            )
        };
        let audit = crate::pipeline::audit_library(&app_root, &media_root, &lib_snap, r2_configured);
        let targets: Vec<crate::pipeline::SeriesAuditFinding> = if target == "all" {
            audit
                .series
                .into_iter()
                .filter(|s| !s.issues.is_empty())
                .collect()
        } else {
            audit
                .series
                .into_iter()
                .filter(|s| s.series_id == target)
                .collect()
        };
        if targets.is_empty() {
            return respond_json(
                req,
                200,
                &serde_json::json!({ "ok": true, "started": 0, "job_ids": [] }),
            );
        }

        let existing_jobs = crate::pipeline::load_jobs(&app_root);
        let mut job_ids = Vec::new();
        let mut pairs: Vec<(crate::pipeline::SeriesAuditFinding, String)> = Vec::new();
        for f in targets {
            let jid = format!("repair-{}", f.series_id);
            // Prevent double-spawning an already running repair job for the same series
            if existing_jobs
                .iter()
                .any(|j| j.id.eq_ignore_ascii_case(&jid) && j.status == "active")
            {
                job_ids.push(jid);
                continue;
            }
            // Reuse prior repair job for this series if present so attempt_count & STUCK_LOOP detection work cleanly!
            let prev_opt = existing_jobs
                .iter()
                .find(|j| j.id.eq_ignore_ascii_case(&jid))
                .cloned();
            let mut pjob = if let Some(mut prev) = prev_opt {
                prev.ensure_stages();
                prev.status = "active".into();
                prev.stuck_reason = None;
                prev.raw_name = format!("Repair: {}", f.title);
                for st in &mut prev.stages {
                    st.status = "pending".into();
                    st.detail.clear();
                    st.error = None;
                    st.started_at = 0;
                    st.finished_at = 0;
                }
                prev
            } else {
                crate::pipeline::PipelineJob::new(
                    jid.clone(),
                    "repair",
                    &format!("Repair: {}", f.title),
                    &f.series_id,
                )
            };
            pjob.set_stage("acquire", "pending", format!("{} issue(s) queued for repair", f.issues.len()), None);
            pjob.touch_progress(format!("Queued for repair ({} finding(s))", f.issues.len()));
            for iss in &f.issues {
                pjob.push_event("info", "acquire", None, format!("Audit finding: {}", iss));
            }
            crate::pipeline::upsert_job(&app_root, pjob);
            job_ids.push(jid.clone());
            pairs.push((f, jid));
        }

        // Run repair jobs sequentially in one background worker so we don't stampede AniList/GitHub/CPU!
        if !pairs.is_empty() {
            let st_clone = Arc::clone(&state_arc);
            thread::spawn(move || {
                for (finding, jid) in pairs {
                    let opts = PipelineRunOpts {
                        job_id: Some(jid),
                        force_resub: finding.duplicate_sub_groups > 0,
                        force_resync,
                        force_retokenize: false,
                        is_final_window: true,
                        ..Default::default()
                    };
                    run_nine_stage_pipeline_sync(&st_clone, &finding.series_id, &opts);
                }
            });
        }

        respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "started": job_ids.len(), "job_ids": job_ids }),
        );
        return;
    }


    respond_err(req, 404, "Not found");
}
