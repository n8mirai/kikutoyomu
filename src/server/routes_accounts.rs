use super::*;

const MAX_ACCOUNT_JSON_BYTES: usize = 8192;
const MAX_DISPLAY_NAME_CHARS: usize = 64;
const MAX_DISPLAY_NAME_BYTES: usize = 192;
const MAX_USERNAME_CHARS: usize = 48;
const MAX_ACCOUNTS_TOTAL: usize = 128;

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/palette"
        || path_only == "/api/profiles/upload"
        || path_only == "/api/profiles/catalog"
        || path_only == "/api/accounts"
        || path_only.starts_with("/api/accounts/")
}

#[allow(clippy::too_many_arguments)]
pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    is_local_req: bool,
    is_https_req: bool,
    is_authenticated: bool,
    engine_unlocked: bool,
    state_arc: Arc<Mutex<SharedState>>,
) {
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
            if t.starts_with("/avatars/") {
                let fname = safe_segment(t.trim_start_matches("/avatars/"))?;
                let p = app_root.join("data").join("avatars").join(fname);
                if p.is_file() { return Some(p.to_string_lossy().to_string()); }
                return None;
            }
            if t.starts_with("http://") || t.starts_with("https://") {
                // SEC-003: Enforce DNS + IP SSRF guard BEFORE ever attempting a remote fetch
                if validate_safe_remote_image_url(t).is_ok() {
                    return Some(t.to_string());
                }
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
        let body = match read_body_capped(&mut req, MAX_ACCOUNT_JSON_BYTES) {
            Ok(b) => b,
            Err(e) => return respond_err(req, e.status_code(), &e.message()),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let display_name = v["display_name"].as_str().unwrap_or("").trim().to_string();
        if display_name.is_empty() {
            return respond_err(req, 400, "Enter a name (at least 2 letters/numbers)");
        }
        if display_name.chars().count() > MAX_DISPLAY_NAME_CHARS
            || display_name.len() > MAX_DISPLAY_NAME_BYTES
        {
            return respond_err(
                req,
                400,
                "Display name is too long (max 64 characters / 192 bytes)",
            );
        }
        let explicit_user = v["username"].as_str().map(str::trim).filter(|s| !s.is_empty());
        if let Some(eu) = explicit_user {
            if eu.chars().count() > MAX_USERNAME_CHARS {
                return respond_err(req, 400, "Username is too long (max 48 characters)");
            }
        }
        let raw_user = explicit_user.unwrap_or(&display_name).to_lowercase();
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
        let raw_avatar = v["avatar_url"].as_str().unwrap_or("").trim();
        if let Err(e) = validate_safe_remote_image_url(raw_avatar) {
            return respond_err(req, 400, &format!("Invalid avatar_url: {}", e));
        }
        let avatar_url = raw_avatar.to_string();

        let raw_bg = v["background_url"].as_str().unwrap_or("").trim();
        if let Err(e) = validate_safe_remote_image_url(raw_bg) {
            return respond_err(req, 400, &format!("Invalid background_url: {}", e));
        }
        let background_url = raw_bg.to_string();

        if username.len() < 2 {
            return respond_err(req, 400, "Enter a name (at least 2 letters/numbers)");
        }

        let res: Result<String, (u16, String)> = {
            let mut st = state_arc.lock().unwrap();
            if st.accounts.accounts.len() >= MAX_ACCOUNTS_TOTAL {
                Err((
                    429,
                    format!("Maximum account limit ({}) reached", MAX_ACCOUNTS_TOTAL),
                ))
            } else if st.accounts.accounts.iter().any(|a| a.username == username) {
                Err((400, "That username already exists".to_string()))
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
                st.switch_account(&id).map(|_| id).map_err(|e| (400, e))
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
            Err((code, e)) => respond_err(req, code, &e),
        }
        return;
    }

    // POST /api/accounts/login (Verify PIN + issue HMAC-signed HttpOnly session cookie)
    if method == Method::Post && path_only == "/api/accounts/login" {
        let body = match read_body_capped(&mut req, MAX_ACCOUNT_JSON_BYTES) {
            Ok(b) => b,
            Err(e) => return respond_err(req, e.status_code(), &e.message()),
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
        let body = match read_body_capped(&mut req, MAX_ACCOUNT_JSON_BYTES) {
            Ok(b) => b,
            Err(e) => return respond_err(req, e.status_code(), &e.message()),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        // Validate fields (including DNS/IP SSRF guard on URLs) BEFORE acquiring SharedState lock!
        let validated_display_name: Option<String> = if let Some(dn) = v["display_name"].as_str() {
            let trimmed = dn.trim();
            if trimmed.is_empty() {
                return respond_err(req, 400, "Display name cannot be empty");
            }
            if trimmed.chars().count() > MAX_DISPLAY_NAME_CHARS
                || trimmed.len() > MAX_DISPLAY_NAME_BYTES
            {
                return respond_err(
                    req,
                    400,
                    "Display name is too long (max 64 characters / 192 bytes)",
                );
            }
            Some(trimmed.to_string())
        } else {
            None
        };
        let validated_avatar_url: Option<String> = if let Some(av) = v["avatar_url"].as_str() {
            let trimmed = av.trim();
            if let Err(e) = validate_safe_remote_image_url(trimmed) {
                return respond_err(req, 400, &format!("Invalid avatar_url: {}", e));
            }
            Some(trimmed.to_string())
        } else {
            None
        };
        let validated_background_url: Option<String> = if let Some(bg) = v["background_url"].as_str() {
            let trimmed = bg.trim();
            if let Err(e) = validate_safe_remote_image_url(trimmed) {
                return respond_err(req, 400, &format!("Invalid background_url: {}", e));
            }
            Some(trimmed.to_string())
        } else {
            None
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
            if let Some(dn) = validated_display_name {
                acc.display_name = dn;
            }
            if let Some(col) = v["avatar_color"].as_str() {
                if col.starts_with('#') && col.len() <= 9 {
                    acc.avatar_color = col.to_string();
                }
            }
            if let Some(av) = validated_avatar_url {
                acc.avatar_url = av;
            }
            if let Some(bg) = validated_background_url {
                acc.background_url = bg;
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
    respond_err(req, 404, "Not found");
}
