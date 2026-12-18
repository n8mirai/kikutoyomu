use super::*;

pub(super) fn matches(path_only: &str) -> bool {
    path_only.starts_with("/api/yt/")
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // Helper: extract personalization context from SharedState (recent YT watches, custom tabs, priority/learning words, watched set)
    let collect_yt_ctx = |st: &SharedState| {
        let mut recent_ids: Vec<String> = Vec::new();
        let mut seen_recent: std::collections::HashSet<String> = std::collections::HashSet::new();
        for h in st.user_ref(&caller_acct_id).data.history.iter().rev() {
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
            .user_ref(&caller_acct_id)
            .data
            .config
            .yt_tabs
            .iter()
            .map(|t| t.query.clone())
            .collect();
        let mut pri_words: Vec<String> = st.user_ref(&caller_acct_id).vocab.priority.iter().cloned().collect();
        for w in &st.user_ref(&caller_acct_id).vocab.learning {
            if !pri_words.contains(w) {
                pri_words.push(w.clone());
            }
        }
        let mut watched_ids: std::collections::HashSet<String> = std::collections::HashSet::new();
        for (k, pr) in &st.user_ref(&caller_acct_id).data.progress {
            if let Some(vid) = k.strip_prefix("yt/") {
                if pr.completions > 0 || (pr.duration_secs > 30.0 && pr.position_secs / pr.duration_secs > 0.65) {
                    watched_ids.insert(vid.to_string());
                }
            }
        }
        (recent_ids, tab_queries, pri_words, watched_ids)
    };

    // GET /api/yt/hls/p?t=<tok>&k=m|s&p=1 (Zero-Chrome YouTube HLS child playlist & segment proxy)
    if method == Method::Get && path_only == "/api/yt/hls/p" {
        let mut tok = String::new();
        let mut kind = "s".to_string();
        let mut preview = false;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                match k {
                    "t" => tok = percent_decode_str(v).decode_utf8_lossy().to_string(),
                    "k" => kind = v.to_string(),
                    "p" => preview = v == "1" || v == "true",
                    _ => {}
                }
            }
        }
        if tok.is_empty() {
            respond_err(req, 400, "Missing HLS token");
            return;
        }
        let range_hdr = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("Range"))
            .map(|h| h.value.as_str().to_string());
        match youtube::fetch_yt_hls_proxy(&tok, &kind, preview, range_hdr.as_deref()) {
            Ok((code, ct, bytes)) => {
                let cache_ctl = if kind == "m" {
                    "private, max-age=120"
                } else {
                    "private, max-age=1800"
                };
                let resp = Response::from_data(bytes)
                    .with_status_code(StatusCode(code))
                    .with_header(Header::from_bytes("Content-Type", ct.as_str()).unwrap())
                    .with_header(Header::from_bytes("Cache-Control", cache_ctl).unwrap());
                let _ = req.respond(resp);
            }
            Err(e) => respond_err(req, 502, &e),
        }
        return;
    }

    // GET /api/yt/hls/:id/master.m3u8?preview=1 (Zero-Chrome YouTube HLS master manifest — strips CC & English AI dubs!)
    if method == Method::Get
        && path_only.starts_with("/api/yt/hls/")
        && path_only.ends_with("/master.m3u8")
    {
        let vid = path_only
            .trim_start_matches("/api/yt/hls/")
            .trim_end_matches("/master.m3u8")
            .trim();
        let mut preview = false;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if k == "preview" && (v == "1" || v == "true") {
                    preview = true;
                }
            }
        }
        match youtube::fetch_yt_hls_master(vid, preview) {
            Ok(m3u8) => {
                let resp = Response::from_data(m3u8.into_bytes())
                    .with_status_code(StatusCode(200))
                    .with_header(
                        Header::from_bytes("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                            .unwrap(),
                    )
                    .with_header(Header::from_bytes("Cache-Control", "private, max-age=180").unwrap());
                let _ = req.respond(resp);
            }
            Err(e) => respond_err(req, 502, &e),
        }
        return;
    }

    // GET /api/yt/home?refresh=1 (Instant Disk-Cached Curation Pool + Fresh Per-Reload For-You Re-Surfacing + Background Cycles!)
    if method == Method::Get && path_only == "/api/yt/home" {
        let mut force_refresh = false;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if k == "refresh" && (v == "1" || v == "true") {
                    force_refresh = true;
                }
            }
        }
        let now = oauth::now_unix_secs();
        let (
            mut native_pool,
            mut learner_pool,
            pool_updated_at,
            pool_cycle_count,
            pool_inflight,
            reload_seq,
            recent_ids,
            tab_queries,
            pri_words,
            watched_ids,
            sub_list,
            blocked_channels,
            oauth_liked_ids,
            oauth_taste_keywords,
            taste_snap,
            fresh_mixup,
            exclude_ids,
            oauth_powered,
            vocab_snap,
        ) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.yt_home_reload_seq = st.yt_home_reload_seq.wrapping_add(1);
            let rseq = st.yt_home_reload_seq;
            let pool_n = st.yt_curation_pool.native_pool.clone();
            let pool_l = st.yt_curation_pool.learner_pool.clone();
            let pool_ts = st.yt_curation_pool.updated_at_unix;
            let pool_cyc = st.yt_curation_pool.cycle_count;
            let inflight = st.yt_curation_inflight;
            let fresh_mix = st.user_ref(&caller_acct_id).data.config.prefs.yt_fresh_mixup;
            let (rids, tqs, pws, wids) = collect_yt_ctx(&st);
            let blocked = st.user_ref(&caller_acct_id).data.config.yt_blocked_channels.clone();
            let subs = st.user_ref(&caller_acct_id).data.config.yt_subscriptions.clone();
            let liked = st.user_ref(&caller_acct_id).data.config.yt_oauth_taste.liked_video_ids.clone();
            let kws = st.user_ref(&caller_acct_id).data.config.yt_oauth_taste.taste_keywords.clone();
            let taste = st.user_ref(&caller_acct_id).data.config.yt_taste.clone();
            let mut excl = wids.clone();
            for h in &st.user_ref(&caller_acct_id).data.history {
                if h.anime_id == "yt" && !h.episode_id.is_empty() {
                    excl.insert(h.episode_id.clone());
                }
            }
            for lid in &liked {
                excl.insert(lid.clone());
            }
            let oauth_on = !subs.is_empty() || !liked.is_empty();
            (
                pool_n,
                pool_l,
                pool_ts,
                pool_cyc,
                inflight,
                rseq,
                rids,
                tqs,
                pws,
                wids,
                subs,
                blocked,
                liked,
                kws,
                taste,
                fresh_mix,
                excl,
                oauth_on,
                st.user_ref(&caller_acct_id).vocab.clone(),
            )
        };

        // Per-reload surfacing salt changes on EVERY reload so Hero, Taste, Creators & Shelves feel fresh instantly!
        let seed_salt: usize = (reload_seq as usize)
            .wrapping_mul(37)
            .wrapping_add((now as usize) & 0xff)
            .wrapping_add((pool_cycle_count as usize).wrapping_mul(13));

        let is_blocked_ch = |cid: &str, cname: &str| -> bool {
            let cn = cname.trim().to_ascii_lowercase();
            blocked_channels.iter().any(|b| {
                (!cid.is_empty() && !b.channel_id.is_empty() && b.channel_id == cid)
                    || (!cn.is_empty() && !b.name.is_empty() && b.name.trim().to_ascii_lowercase() == cn)
            })
        };

        let sub_ids: Vec<String> = sub_list
            .iter()
            .filter(|s| !s.channel_id.is_empty() && !is_blocked_ch(&s.channel_id, &s.name))
            .map(|s| s.channel_id.clone())
            .collect();

        // Only block synchronously on a brand-new cold install with empty disk cache;
        // otherwise serve INSTANTLY from disk/RAM pool and let background cycles keep it fresh!
        let pool_age = now.saturating_sub(pool_updated_at);
        let mut refreshing_bg = pool_inflight;
        if native_pool.is_empty() {
            let r_c = recent_ids.clone();
            let tq_c = tab_queries.clone();
            let pw_c = pri_words.clone();
            let s_c = sub_ids.clone();
            let lk_c = oauth_liked_ids.clone();
            let kw_c = oauth_taste_keywords.clone();
            let ts_c = taste_snap.clone();
            let h_native = std::thread::spawn(move || {
                let mut base = youtube::fetch_hybrid_immersion_wave(
                    &r_c, &tq_c, &pw_c, &s_c, &lk_c, &kw_c, fresh_mixup, seed_salt, "foryou", 0,
                );
                let extra = youtube::fetch_taste_boosted_wave(&ts_c, seed_salt);
                let mut seen: HashSet<String> = base.iter().map(|v| v.id.clone()).collect();
                for v in extra {
                    if seen.insert(v.id.clone()) {
                        base.push(v);
                    }
                }
                base
            });
            let h_learner = std::thread::spawn(move || {
                youtube::fetch_hybrid_immersion_wave(
                    &[], &[], &[], &[], &[], &[], false, seed_salt, "learner", 0,
                )
            });
            let fresh_n = h_native.join().ok().unwrap_or_default();
            let fresh_l = h_learner.join().ok().unwrap_or_default();
            {
                let mut st = state_arc.lock().unwrap();
                st.yt_curation_pool.merge_wave(fresh_n, fresh_l, now);
                let save_path = st.yt_curation_file.clone();
                st.yt_curation_pool.save(&save_path);
                native_pool = st.yt_curation_pool.native_pool.clone();
                learner_pool = st.yt_curation_pool.learner_pool.clone();
            }
        } else if (force_refresh && pool_age >= 120) || pool_age >= 1800 {
            if trigger_yt_curation_cycle_async(&state_arc, caller_acct_id.clone()) {
                refreshing_bg = true;
            }
        }

        // Strip blocked channels & learner channels from native pool
        native_pool.retain(|v| v.channel_tier != "learner" && !is_blocked_ch(&v.channel_id, &v.channel));
        learner_pool.retain(|v| !is_blocked_ch(&v.channel_id, &v.channel));

        // Fast local scoring (Channel Fingerprints + Multi-Signal Taste + Vocab) + Per-Reload Re-Surfacing!
        score_yt_feed_for_account(&state_arc, &caller_acct_id, &mut native_pool, &vocab_snap, &watched_ids);
        score_yt_feed_for_account(&state_arc, &caller_acct_id, &mut learner_pool, &vocab_snap, &watched_ids);

        if fresh_mixup {
            youtube::apply_fresh_mixup_filter(&mut native_pool, &exclude_ids, seed_salt);
        }
        youtube::re_surface_for_reload(&mut native_pool, seed_salt);

        // Hero Spotlight Picks (top 5 distinct creators with high richness/taste score)
        let mut used_ids: HashSet<String> = HashSet::new();
        let mut global_ch_cnt: HashMap<String, usize> = HashMap::new();
        let mut hero_picks: Vec<youtube::FeedVideo> = Vec::new();
        let mut hero_chs: HashSet<String> = HashSet::new();
        for v in &native_pool {
            let ckey = if !v.channel_id.is_empty() { v.channel_id.clone() } else { v.channel.clone() };
            if hero_chs.insert(ckey.clone()) && used_ids.insert(v.id.clone()) {
                *global_ch_cnt.entry(ckey).or_insert(0) += 1;
                hero_picks.push(v.clone());
                if hero_picks.len() >= 5 {
                    break;
                }
            }
        }

        // Featured Creators Rail: 100% ORTHOGONAL to subscribed channels & round-robin diverse across all 6 genres + live discoveries!
        let (fp_snap, jmdict_arc) = {
            let st = state_arc.lock().unwrap();
            (st.yt_fingerprints.clone(), Arc::clone(&st.jmdict))
        };
        let jm_g = jmdict_arc.lock().unwrap();
        let sub_id_set: HashSet<String> = sub_ids.iter().cloned().collect();
        let sub_name_set: HashSet<String> = sub_list
            .iter()
            .map(|s| s.name.trim().to_ascii_lowercase())
            .filter(|n| !n.is_empty())
            .collect();
        let is_subbed_ch = |cid: &str, cname: &str| -> bool {
            (!cid.is_empty() && sub_id_set.contains(cid))
                || (!cname.trim().is_empty() && sub_name_set.contains(&cname.trim().to_ascii_lowercase()))
        };

        let mut creators_json: Vec<serde_json::Value> = Vec::new();
        let mut seen_cr: HashSet<String> = HashSet::new();

        // Build per-genre buckets of unsubscribed native curated creators, rotated by seed_salt for freshness
        let genre_order = ["essays", "vlog", "talk", "gaming", "tech", "news"];
        let mut buckets: Vec<Vec<&youtube::CuratedChannel>> = genre_order
            .iter()
            .map(|g| {
                let mut list: Vec<&youtube::CuratedChannel> = youtube::CURATED_NATIVE_CHANNELS
                    .iter()
                    .filter(|c| c.category == *g && !is_blocked_ch(c.id, c.name) && !is_subbed_ch(c.id, c.name))
                    .collect();
                if !list.is_empty() {
                    let rot = (seed_salt + g.len()) % list.len();
                    list.rotate_left(rot);
                }
                list
            })
            .collect();

        // Also gather fresh non-subscribed live Japanese YouTube creators with real PFPs from native_pool
        let mut live_discover_chs: Vec<(String, String, String, String)> = Vec::new();
        let mut seen_live: HashSet<String> = HashSet::new();
        for v in &native_pool {
            if v.channel_id.is_empty()
                || v.channel.trim().is_empty()
                || v.channel_pfp.trim().is_empty()
                || v.channel_tier == "learner"
                || is_blocked_ch(&v.channel_id, &v.channel)
                || is_subbed_ch(&v.channel_id, &v.channel)
                || youtube::curated_channel_by_id(&v.channel_id).is_some()
            {
                continue;
            }
            if seen_live.insert(v.channel_id.clone()) {
                live_discover_chs.push((
                    v.channel_id.clone(),
                    v.channel.clone(),
                    v.channel_pfp.clone(),
                    if v.category.is_empty() { "discover".to_string() } else { v.category.clone() },
                ));
            }
        }
        let mut live_idx = 0usize;

        // Round-robin across all 6 genres, weaving a live discovered JP creator every 4th slot
        let mut round = 0usize;
        while creators_json.len() < 24 && round < 16 {
            let mut added_any = false;
            for b in &mut buckets {
                if creators_json.len() >= 24 {
                    break;
                }
                if round < b.len() {
                    let c = b[round];
                    if seen_cr.insert(c.id.to_string()) {
                        let fp = fp_snap.evaluate_comprehension(c.id, &vocab_snap, jm_g.as_ref());
                        creators_json.push(serde_json::json!({
                            "channel_id": c.id,
                            "name": c.name,
                            "pfp": c.pfp,
                            "category": c.category,
                            "tagline": c.tagline,
                            "tier": c.tier,
                            "subscribed": false,
                            "known_pct": fp.map(|x| x.0).unwrap_or(0),
                            "manual_cc_rate": fp.map(|x| x.1).unwrap_or(0.0),
                            "avg_wpm": fp.map(|x| x.2).unwrap_or(0),
                            "profiled": fp.is_some(),
                        }));
                        added_any = true;
                        // Every 3 curated creators, weave in 1 orthogonal live JP YouTube creator
                        if creators_json.len() % 4 == 3 && live_idx < live_discover_chs.len() && creators_json.len() < 24 {
                            let (lid, lname, lpfp, lcat) = &live_discover_chs[live_idx];
                            live_idx += 1;
                            if seen_cr.insert(lid.clone()) {
                                let fp2 = fp_snap.evaluate_comprehension(lid, &vocab_snap, jm_g.as_ref());
                                creators_json.push(serde_json::json!({
                                    "channel_id": lid,
                                    "name": lname,
                                    "pfp": lpfp,
                                    "category": lcat,
                                    "tagline": "Live JP YouTube Discovery",
                                    "tier": "native",
                                    "subscribed": false,
                                    "known_pct": fp2.map(|x| x.0).unwrap_or(0),
                                    "manual_cc_rate": fp2.map(|x| x.1).unwrap_or(0.0),
                                    "avg_wpm": fp2.map(|x| x.2).unwrap_or(0),
                                    "profiled": fp2.is_some(),
                                }));
                            }
                        }
                    }
                }
            }
            if !added_any {
                break;
            }
            round += 1;
        }
        drop(jm_g);

        // Build Editorial Horizontal Shelves with STRICT cross-shelf deduplication (zero repeated videos!)
        let mut take_unique_fresh = |list: &[youtube::FeedVideo], max_n: usize, max_per_ch: usize| -> Vec<youtube::FeedVideo> {
            let mut out = Vec::new();
            let mut ch_cnt: HashMap<String, usize> = HashMap::new();
            for v in list {
                if used_ids.contains(&v.id) {
                    continue;
                }
                let ck = if !v.channel_id.is_empty() { v.channel_id.clone() } else { v.channel.clone() };
                let c = ch_cnt.entry(ck.clone()).or_insert(0);
                if *c >= max_per_ch {
                    continue;
                }
                let gc = global_ch_cnt.entry(ck).or_insert(0);
                if *gc >= 3 {
                    continue;
                }
                *c += 1;
                *gc += 1;
                used_ids.insert(v.id.clone());
                out.push(v.clone());
                if out.len() >= max_n {
                    break;
                }
            }
            out
        };

        let mut shelves: Vec<serde_json::Value> = Vec::new();

        // Shelf 1: Picked For Your Taste (prioritize fresh taste/discovery native JP creators, saving sub uploads for Subscriptions shelf!)
        let mut taste_pool: Vec<youtube::FeedVideo> = native_pool
            .iter()
            .filter(|v| v.source != "oauth_sub" && !sub_id_set.contains(&v.channel_id))
            .cloned()
            .collect();
        if taste_pool.len() < 14 {
            for v in &native_pool {
                if !taste_pool.iter().any(|x| x.id == v.id) {
                    taste_pool.push(v.clone());
                }
            }
        }
        let taste_items = take_unique_fresh(&taste_pool, 14, 1);
        if !taste_items.is_empty() {
            shelves.push(serde_json::json!({
                "id": "taste",
                "title": "Picked For Your Taste",
                "subtitle": "Native Japanese creators tailored to your watching, mining & subscriptions",
                "cat": "foryou",
                "items": taste_items,
            }));
        }

        // Shelf 2: Sweet Spot (i+1) — strictly unused videos right at comprehension frontier
        let mut sweet_candidates: Vec<youtube::FeedVideo> = native_pool
            .iter()
            .filter(|v| (v.known_pct >= 70 && v.known_pct <= 96) || v.tier == "T1" || v.tier == "T2")
            .cloned()
            .collect();
        sweet_candidates.sort_by(|a, b| {
            let da = (a.known_pct as i32 - 86).abs();
            let db = (b.known_pct as i32 - 86).abs();
            da.cmp(&db).then_with(|| b.score.total_cmp(&a.score))
        });
        let sweet_items = take_unique_fresh(&sweet_candidates, 12, 1);
        if sweet_items.len() >= 3 {
            shelves.push(serde_json::json!({
                "id": "sweetspot",
                "title": "Sweet Spot · i+1",
                "subtitle": "High-comprehension native videos right at your frontier",
                "cat": "all",
                "items": sweet_items,
            }));
        }

        // Shelf 3: Fresh from Subscriptions (strictly subscribed channels, zero overlap with above!)
        let sub_items_raw: Vec<youtube::FeedVideo> = native_pool
            .iter()
            .filter(|v| v.source == "oauth_sub" || sub_id_set.contains(&v.channel_id))
            .cloned()
            .collect();
        let sub_items = take_unique_fresh(&sub_items_raw, 12, 2);
        if !sub_items.is_empty() {
            shelves.push(serde_json::json!({
                "id": "subs",
                "title": "Fresh from Subscriptions",
                "subtitle": "Latest uploads from your subscribed Japanese creators",
                "cat": "subs",
                "items": sub_items,
            }));
        }

        // Genre Spotlight Rails (ordered with user's favorite genres first, zero duplicates across shelves!)
        let mut genre_defs: Vec<(&str, &str, &str)> = vec![
            ("essays", "Deep Dives, Science & Linguistics", "Thought-provoking lectures, history & cultural analysis"),
            ("vlog", "Daily Vlogs, Tokyo & Travel", "Natural everyday speech, street walks & lifestyle"),
            ("talk", "Podcasts, Banter & Comedy", "Unscripted conversation, variety & quick-wit Japanese"),
            ("gaming", "Story & Commentary Gaming", "Narration-rich let's plays & expressive reactions"),
            ("tech", "Tech, Craft & Cooking", "Reviews, illustrator critiques & kitchen banter"),
            ("news", "Documentaries & Current Affairs", "Clear broadcast Japanese & investigative features"),
        ];
        genre_defs.sort_by_key(|(g, _, _)| {
            if taste_snap.favorite_genres.iter().any(|fg| fg == g) { 0 } else { 1 }
        });
        for (g_id, g_title, g_sub) in genre_defs {
            let g_list: Vec<youtube::FeedVideo> = native_pool
                .iter()
                .filter(|v| v.category == g_id)
                .cloned()
                .collect();
            let g_items = take_unique_fresh(&g_list, 12, 1);
            if g_items.len() >= 3 {
                shelves.push(serde_json::json!({
                    "id": g_id,
                    "title": g_title,
                    "subtitle": g_sub,
                    "cat": g_id,
                    "items": g_items,
                }));
            }
        }

        // Dedicated Separate Learner / Comprehensible Input Shelf at bottom!
        if !learner_pool.is_empty() {
            let learner_items = take_unique_fresh(&learner_pool, 12, 2);
            if !learner_items.is_empty() {
                shelves.push(serde_json::json!({
                    "id": "learner",
                    "title": "Comprehensible Input · Learner Shelf",
                    "subtitle": "Dedicated learner-friendly Japanese podcasts & clear-speech vlogs",
                    "cat": "learner",
                    "is_learner": true,
                    "items": learner_items,
                }));
            }
        }

        // Non-blocking Google/YouTube PFP backfill (NEVER stall /api/yt/home on external Google HTTPS!)
        let yt_oauth_pfp: String = {
            let maybe_need = {
                let st = state_arc.lock().unwrap();
                st.profile_yt_oauth.get(&caller_acct_id).map(|t| {
                    (
                        t.clone(),
                        st.google_oauth.client_id.clone(),
                        st.google_oauth.client_secret.clone(),
                    )
                })
            };
            if let Some((mut t, cid, csec)) = maybe_need {
                if !t.pfp_url.trim().is_empty() {
                    t.pfp_url
                } else {
                    static YT_PFP_COOLDOWN: std::sync::OnceLock<
                        std::sync::Mutex<HashMap<String, u64>>,
                    > = std::sync::OnceLock::new();
                    let cd = YT_PFP_COOLDOWN.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
                    let should_try = {
                        let mut g = cd.lock().unwrap();
                        let last = g.get(&caller_acct_id).copied().unwrap_or(0);
                        if now.saturating_sub(last) >= 3600 {
                            g.insert(caller_acct_id.clone(), now);
                            true
                        } else {
                            false
                        }
                    };
                    if should_try {
                        let st_bg = Arc::clone(&state_arc);
                        let acct_bg = caller_acct_id.clone();
                        std::thread::spawn(move || {
                            if t.access_token.trim().is_empty()
                                || now >= t.expires_at_unix.saturating_sub(60)
                            {
                                let _ = oauth::refresh_youtube_token(&cid, &csec, &mut t);
                            }
                            let fetched = oauth::fetch_youtube_my_pfp(&t.access_token).unwrap_or_default();
                            if !fetched.is_empty() {
                                t.pfp_url = fetched;
                                let mut st = st_bg.lock().unwrap();
                                st.profile_yt_oauth.insert(acct_bg, t);
                                st.save_secrets_only();
                            }
                        });
                    }
                    String::new()
                }
            } else {
                String::new()
            }
        };

        respond_json(
            req,
            200,
            &serde_json::json!({
                "hero_picks": hero_picks,
                "creators": creators_json,
                "shelves": shelves,
                "oauth_powered": oauth_powered,
                "yt_oauth_pfp": yt_oauth_pfp,
                "fresh_mixup": fresh_mixup,
                "favorite_genres": taste_snap.favorite_genres,
                "taste_stats": {
                    "boosted_channels": taste_snap.boosted_channels.len(),
                    "boosted_keywords": taste_snap.boosted_keywords.len(),
                    "dismissed": taste_snap.dismissed_video_ids.len(),
                },
                "curation_cache": {
                    "pool_size": native_pool.len(),
                    "cycle_count": pool_cycle_count,
                    "updated_at_unix": pool_updated_at,
                    "refreshing": refreshing_bg,
                }
            }),
        );
        return;
    }

    // POST /api/yt/taste/feedback (Active Multi-Signal Taste Learning & Steering)
    if method == Method::Post && path_only == "/api/yt/taste/feedback" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(x) => x,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let action = v["action"].as_str().unwrap_or("").trim();
        let video_id = v["video_id"].as_str().unwrap_or("").trim().to_string();
        let channel_id = v["channel_id"].as_str().unwrap_or("").trim().to_string();
        let category = v["category"].as_str().unwrap_or("").trim().to_string();
        let title = v["title"].as_str().unwrap_or("").trim().to_string();
        let genre = v["genre"].as_str().unwrap_or("").trim().to_string();
        let ratio = v["ratio"].as_f64().unwrap_or(0.0).clamp(0.0, 1.0) as f32;

        // Helper: extract up to 3 Japanese content lemmas from a title for Taste Keywords
        let extract_kws = |title_s: &str, morph_arc: &Arc<SharedStore<MorphAnalyzer>>, jm_arc: &Arc<SharedStore<LocalJmDict>>, nm_arc: &Arc<SharedStore<LocalNameDict>>| -> Vec<String> {
            if title_s.is_empty() { return Vec::new(); }
            let jm_g = jm_arc.lock().unwrap();
            let nm_g = nm_arc.lock().unwrap();
            let mp_g = morph_arc.lock().unwrap();
            let Some(mp) = mp_g.as_ref() else { return Vec::new(); };
            let mut out = Vec::new();
            for tk in mp.tokenize_line_full(title_s, jm_g.as_ref(), nm_g.as_ref(), None) {
                if !tk.content || tk.ignore || tk.annotation || tk.lemma.chars().count() < 2 {
                    continue;
                }
                if !out.contains(&tk.lemma) {
                    out.push(tk.lemma);
                    if out.len() >= 3 { break; }
                }
            }
            out
        };

        let (morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            (Arc::clone(&st.morph), Arc::clone(&st.jmdict), Arc::clone(&st.jmnedict))
        };
        let title_kws = if matches!(action, "more_like_this" | "watch_signal") && (action == "more_like_this" || ratio >= 0.35) {
            extract_kws(&title, &morph_arc, &jmdict_arc, &jmnedict_arc)
        } else {
            Vec::new()
        };

        let (fav_genres, dismissed_ids) = {
            let mut st = state_arc.lock().unwrap();
            let mut invalidate_cache = false;
            let out = match st.mutate_account_data(&caller_acct_id, |data| {
                let t = &mut data.config.yt_taste;
                match action {
                    "more_like_this" => {
                        if !channel_id.is_empty() {
                            let e = t.boosted_channels.entry(channel_id.clone()).or_insert(0.0);
                            *e = (*e + 1.5).clamp(-3.0, 6.0);
                        }
                        if !category.is_empty() && category != "foryou" && category != "all" {
                            let e = t.boosted_categories.entry(category.clone()).or_insert(0.0);
                            *e = (*e + 1.0).clamp(-3.0, 6.0);
                        }
                        for kw in title_kws {
                            t.boosted_keywords.retain(|x| x != &kw);
                            t.boosted_keywords.insert(0, kw);
                        }
                        t.boosted_keywords.truncate(48);
                        invalidate_cache = true;
                    }
                    "not_interested" => {
                        if !video_id.is_empty() {
                            t.dismissed_video_ids.retain(|x| x != &video_id);
                            t.dismissed_video_ids.insert(0, video_id.clone());
                            t.dismissed_video_ids.truncate(400);
                        }
                        if !channel_id.is_empty() {
                            let e = t.boosted_channels.entry(channel_id.clone()).or_insert(0.0);
                            *e = (*e - 0.7).clamp(-3.0, 6.0);
                        }
                    }
                    "watch_signal" => {
                        if !video_id.is_empty() {
                            let prev = t.watch_signals.get(&video_id).copied().unwrap_or(0.0);
                            if ratio > prev {
                                t.watch_signals.insert(video_id.clone(), ratio);
                                if ratio >= 0.35 && prev < 0.35 {
                                    if !channel_id.is_empty() {
                                        let e = t.boosted_channels.entry(channel_id.clone()).or_insert(0.0);
                                        *e = (*e + 0.9).clamp(-3.0, 6.0);
                                    }
                                    if !category.is_empty() && category != "foryou" && category != "all" {
                                        let e = t.boosted_categories.entry(category.clone()).or_insert(0.0);
                                        *e = (*e + 0.45).clamp(-3.0, 6.0);
                                    }
                                    for kw in title_kws {
                                        t.boosted_keywords.retain(|x| x != &kw);
                                        t.boosted_keywords.insert(0, kw);
                                    }
                                    t.boosted_keywords.truncate(48);
                                }
                            }
                        }
                    }
                    "toggle_genre" => {
                        if !genre.is_empty() {
                            if let Some(pos) = t.favorite_genres.iter().position(|g| g == &genre) {
                                t.favorite_genres.remove(pos);
                            } else {
                                t.favorite_genres.push(genre.clone());
                            }
                            invalidate_cache = true;
                        }
                    }
                    _ => {}
                }
                (t.favorite_genres.clone(), t.dismissed_video_ids.clone())
            }) {
                Ok(res) => res,
                Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
            };
            if invalidate_cache {
                st.user_mut(&caller_acct_id).yt_cat_cache.clear();
            }
            out
        };

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "favorite_genres": fav_genres,
                "dismissed_ids": dismissed_ids,
            }),
        );
        return;
    }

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
            let fresh_mix = st.user_ref(&caller_acct_id).data.config.prefs.yt_fresh_mixup;
            let cache_key = format!("{}:{}", cat, if fresh_mix { "fresh" } else { "classic" });
            let cached = if wave == 0 && !force_refresh {
                st.user_ref(&caller_acct_id).yt_cat_cache.get(&cache_key).and_then(|(list, ts)| {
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
            let blocked = st.user_ref(&caller_acct_id).data.config.yt_blocked_channels.clone();
            let is_blk = |cid: &str, cname: &str| -> bool {
                let cn = cname.trim().to_ascii_lowercase();
                blocked.iter().any(|b| {
                    (!cid.is_empty() && !b.channel_id.is_empty() && b.channel_id == cid)
                        || (!cn.is_empty() && !b.name.is_empty() && b.name.trim().to_ascii_lowercase() == cn)
                })
            };
            let subs: Vec<String> = st
                .user_ref(&caller_acct_id)
                .data
                .config
                .yt_subscriptions
                .iter()
                .filter(|s| !is_blk(&s.channel_id, &s.name))
                .map(|s| s.channel_id.clone())
                .filter(|s| !s.is_empty())
                .collect();
            let liked = st.user_ref(&caller_acct_id).data.config.yt_oauth_taste.liked_video_ids.clone();
            let kws = st.user_ref(&caller_acct_id).data.config.yt_oauth_taste.taste_keywords.clone();
            // Build comprehensive exclusion set for Fresh Mixup (ALL watch history + progress + already-liked!)
            let mut excl = wids.clone();
            for h in &st.user_ref(&caller_acct_id).data.history {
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
                st.user_ref(&caller_acct_id).vocab.clone(),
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
                    st.user_mut(&caller_acct_id).yt_cat_cache.insert(cache_key, (fresh.clone(), now));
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

        // Always re-score live against the user's current VocabStore, Channel Fingerprints, Taste Profile & cached yt_subs!
        {
            let _ = (&morph_arc, &jmdict_arc);
            score_yt_feed_for_account(&state_arc, &caller_acct_id, &mut items, &vocab_snap, &watched_ids);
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
                st.user_ref(&caller_acct_id).vocab.clone(),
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
            st.user_ref(&caller_acct_id).data.config.yt_blocked_channels.clone()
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
            let _ = (&morph_arc, &jmdict_arc);
            score_yt_feed_live(&state_arc, &mut items, &vocab_snap, &watched_ids);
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
            match st.mutate_account_data(&caller_acct_id, |data| {
                let list = &mut data.config.yt_watch_later;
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
                (saved, list.clone())
            }) {
                Ok(res) => res,
                Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
            }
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
            match st.mutate_account_data(&caller_acct_id, |data| {
                let list = &mut data.config.yt_subscriptions;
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
                (subscribed, list.clone())
            }) {
                Ok(res) => res,
                Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
            }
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
            let matches_entry = |id: &str, name: &str| -> bool {
                (!ch_id.is_empty() && !id.is_empty() && id == ch_id)
                    || (!ch_name_lc.is_empty() && !name.is_empty() && name.trim().to_ascii_lowercase() == ch_name_lc)
            };
            let out = match st.mutate_account_data(&caller_acct_id, |data| {
                if unblock {
                    data.config.yt_blocked_channels.retain(|b| !matches_entry(&b.channel_id, &b.name));
                } else {
                    if !data.config.yt_blocked_channels.iter().any(|b| matches_entry(&b.channel_id, &b.name)) {
                        data.config.yt_blocked_channels.insert(
                            0,
                            YtBlockedChannel {
                                channel_id: ch_id.clone(),
                                name: if ch_name.is_empty() { ch_id.clone() } else { ch_name.clone() },
                                blocked_at: timeutil::now_utc_rfc3339(),
                            },
                        );
                    }
                    // Also remove from subscriptions & OAuth taste so it never leaks back into feeds!
                    data.config.yt_subscriptions.retain(|s| !matches_entry(&s.channel_id, &s.name));
                    if !ch_id.is_empty() {
                        data.config.yt_oauth_taste.liked_channel_ids.retain(|id| id != &ch_id);
                    }
                }
                (!unblock, data.config.yt_blocked_channels.clone(), data.config.yt_subscriptions.clone())
            }) {
                Ok(res) => res,
                Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
            };
            st.user_mut(&caller_acct_id).yt_cat_cache.clear();
            out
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
        let now = timeutil::now_utc_rfc3339();
        let (added_list, skipped_non_jp, subs_after) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.switch_account(&import_acct_id);
            match st.mutate_account_data(&caller_acct_id, |data| {
                let mut added_list: Vec<String> = Vec::new();
                let mut skipped_non_jp = 0usize;
                let list = &mut data.config.yt_subscriptions;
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
                (added_list, skipped_non_jp, list.clone())
            }) {
                Ok(res) => res,
                Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
            }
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
                st.user_ref(&caller_acct_id).data.config.yt_subscriptions.clone(),
                wids,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                st.user_ref(&caller_acct_id).vocab.clone(),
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
            let _ = (&morph_arc, &jmdict_arc);
            score_yt_feed_live(&state_arc, &mut items, &vocab_snap, &watched_ids);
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
            (wids, Arc::clone(&st.morph), Arc::clone(&st.jmdict), st.user_ref(&caller_acct_id).vocab.clone())
        };
        let mut page = match youtube::innertube_channel_videos(&channel_id, cont_in.as_deref()) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 502, &e),
        };
        page.items.retain(|v| youtube::passes_immersion_quality_gate(v, true));
        {
            let _ = (&morph_arc, &jmdict_arc);
            score_yt_feed_for_account(&state_arc, &caller_acct_id, &mut page.items, &vocab_snap, &watched_ids);
        }
        let (fp_eval, subbed) = {
            let st = state_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            let fp = st.yt_fingerprints.evaluate_comprehension(&channel_id, &vocab_snap, jm_g.as_ref());
            let sub = st
                .user_ref(&caller_acct_id)
                .data
                .config
                .yt_subscriptions
                .iter()
                .any(|s| s.channel_id == channel_id);
            (fp, sub)
        };
        let cur = youtube::curated_channel_by_id(&channel_id);
        if page.channel_name.is_empty() {
            if let Some(c) = cur {
                page.channel_name = c.name.to_string();
            }
        }
        if page.channel_pfp.is_empty() {
            if let Some(c) = cur {
                page.channel_pfp = c.pfp.to_string();
            }
        }
        let avg_item_pct: u8 = {
            let vals: Vec<u32> = page.items.iter().filter(|x| x.known_pct > 0).map(|x| x.known_pct as u32).collect();
            if vals.is_empty() { 0 } else { (vals.iter().sum::<u32>() / vals.len() as u32) as u8 }
        };
        let manual_cc_rate = fp_eval.map(|x| x.1).unwrap_or_else(|| {
            let n = page.items.len().max(1) as f32;
            (page.items.iter().filter(|x| x.manual_cc || x.has_cc).count() as f32) / n
        });
        respond_json(
            req,
            200,
            &serde_json::json!({
                "channel_id": page.channel_id,
                "channel_name": page.channel_name,
                "channel_pfp": page.channel_pfp,
                "channel_banner": page.channel_banner,
                "channel_meta": page.channel_meta,
                "items": page.items,
                "continuation": page.continuation,
                "tagline": cur.map(|c| c.tagline).unwrap_or(""),
                "category": cur.map(|c| c.category).unwrap_or(""),
                "channel_tier": cur.map(|c| c.tier).unwrap_or(if youtube::is_curated_learner_channel(&channel_id, &page.channel_name) { "learner" } else { "native" }),
                "known_pct": fp_eval.map(|x| x.0).unwrap_or(avg_item_pct),
                "manual_cc_rate": manual_cc_rate,
                "avg_wpm": fp_eval.map(|x| x.2).unwrap_or(0),
                "profiled": fp_eval.is_some(),
                "subscribed": subbed,
            }),
        );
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
                st.user_ref(&caller_acct_id).data.config.yt_blocked_channels.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                st.user_ref(&caller_acct_id).vocab.clone(),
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
        page.items.retain(|v| youtube::passes_immersion_quality_gate(v, false));
        {
            let _ = (&morph_arc, &jmdict_arc);
            score_yt_feed_for_account(&state_arc, &caller_acct_id, &mut page.items, &vocab_snap, &watched_ids);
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
                Ok(cues) => {
                    // Feed real captions into the Channel Comprehension Fingerprint Store!
                    let sub_fname = sub_p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
                    let is_manual_cc = !sub_fname.contains(".auto.") && !sub_fname.contains("-orig");
                    let ch_id_match = {
                        let st = state_arc.lock().unwrap();
                        let ch_l = video.channel.trim().to_lowercase();
                        st.user_ref(&caller_acct_id)
                            .data
                            .config
                            .yt_subscriptions
                            .iter()
                            .find(|s| !s.channel_id.is_empty() && s.name.trim().to_lowercase() == ch_l)
                            .map(|s| (s.channel_id.clone(), s.pfp.clone()))
                            .or_else(|| {
                                youtube::CURATED_NATIVE_CHANNELS
                                    .iter()
                                    .chain(youtube::CURATED_LEARNER_CHANNELS.iter())
                                    .find(|c| c.name.trim().to_lowercase() == ch_l || ch_l.contains(&c.name.to_lowercase()))
                                    .map(|c| (c.id.to_string(), c.pfp.to_string()))
                            })
                    };
                    if let Some((cid, cpfp)) = ch_id_match {
                        record_yt_channel_fingerprint(
                            &state_arc,
                            &cid,
                            &video.channel,
                            &cpfp,
                            video.duration_secs,
                            is_manual_cc,
                            &cues,
                        );
                    }
                    let g_corpus = crate::grammar::load_corpus(&app_root);
                    let (g_prog, g_probs) = {
                        let fg = freq_arc.lock().unwrap();
                        crate::grammar_spans::load_or_prime_grammar_progress(
                            &app_root,
                            &caller_acct_id,
                            &g_corpus,
                            &vocab_snap,
                            fg.as_ref(),
                        )
                    };
                    let g_ctx = GrammarSpanCtx {
                        corpus: &g_corpus,
                        progress: &g_prog,
                        cached_probs: Some(&g_probs),
                    };
                    tokenize_cues_with_grammar(
                        &cues,
                        &morph_arc,
                        &jmdict_arc,
                        &jmnedict_arc,
                        &freq_arc,
                        None,
                        &vocab_snap,
                        Some(&g_ctx),
                    )
                }
                Err(_) => Vec::new(),
            }
        } else {
            Vec::new()
        };
        let mut response = serde_json::json!({ "video": video, "videos": videos });
        response["cues"] = serde_json::Value::Array(rich_cues);
        respond_json(req, 200, &response);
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
                .user_ref(&caller_acct_id)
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
        let (cached_ep, yt_subs_dir, _title, channel, morph_arc, jmdict_arc) = {
            let st = state_arc.lock().unwrap();
            let yt_v = st.youtube.videos.iter().find(|v| v.id == video_id);
            let fd_v = st
                .user_ref(&caller_acct_id)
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
                    let jm_g = jmdict_arc.lock().unwrap();
                    let mp_g = morph_arc.lock().unwrap();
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
                Ok(cues) => {
                    let g_corpus = crate::grammar::load_corpus(&app_root);
                    let (g_prog, g_probs) = {
                        let fg = freq_arc.lock().unwrap();
                        crate::grammar_spans::load_or_prime_grammar_progress(
                            &app_root,
                            &caller_acct_id,
                            &g_corpus,
                            &vocab_snap,
                            fg.as_ref(),
                        )
                    };
                    let g_ctx = GrammarSpanCtx {
                        corpus: &g_corpus,
                        progress: &g_prog,
                        cached_probs: Some(&g_probs),
                    };
                    tokenize_cues_with_grammar(
                        &cues,
                        &morph_arc,
                        &jmdict_arc,
                        &jmnedict_arc,
                        &freq_arc,
                        None,
                        &vocab_snap,
                        Some(&g_ctx),
                    )
                }
                Err(_) => Vec::new(),
            }
        } else {
            Vec::new()
        };
        let yt_off_key = format!("yt/{}", video_id);
        let yt_platform_off = routes_library_session::get_platform_sub_offset(&app_root, &yt_off_key);
        let mut response = serde_json::json!({
            "offset_secs": yt_platform_off.unwrap_or(0.0),
            "has_platform_offset": yt_platform_off.is_some(),
        });
        response["cues"] = serde_json::Value::Array(rich_cues);
        respond_json(req, 200, &response);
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


    respond_err(req, 404, "Not found");
}
