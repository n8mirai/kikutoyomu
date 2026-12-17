use super::*;
use super::routes_cards::{cards_global_rev, load_cards_cached};
use super::routes_social::load_dms_cached;

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/compare" || path_only == "/api/arena" || path_only == "/api/profile/public"
}

pub(super) fn handle(
    req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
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
        let (cmp_cache_key_opt, me_acct, them_acct_opt, other_accts, other_profiles, app_root, me_prof, them_prof_opt, lib_meta, mp_arc, jm_arc, fr_arc) = {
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
                // Include a compact live cooldown fingerprint + 5-min time bucket so 7d cooldown writes,
                // cloud-sync cooldown merges, and natural cooldown expirations NEVER serve stale compare JSON!
                let now_bucket = (crate::timeutil::now_unix_secs().max(0) as u64) / 300;
                let cd_fp = st.loaded_users.get(&me_rec.id).map(|u| {
                    let mut h: u64 = (u.data.flex_cooldowns.len() as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15);
                    for (k, &v) in &u.data.flex_cooldowns {
                        h = h.rotate_left(7) ^ (v as u64) ^ (k.len() as u64);
                    }
                    h
                }).unwrap_or(0);
                (
                    me_rec.id.clone(),
                    tr.id.clone(),
                    st.vocab_rev(&me_rec.id),
                    st.vocab_rev(&tr.id),
                    cards_global_rev()
                        .wrapping_add(st.library_rev.wrapping_mul(31))
                        .wrapping_add(cd_fp.wrapping_mul(17))
                        .wrapping_add(now_bucket.wrapping_mul(131)),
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
            (ck_opt, me_rec, them_rec, others, other_profs, st.app_root.clone(), me_p, them_p, lmeta, Arc::clone(&st.morph), Arc::clone(&st.jmdict), Arc::clone(&st.freq))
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

            // Sango Immersion Rank Ladder: N5 -> N4 -> N3 -> N2 -> N1 -> ぺらぺら (strictly from Known Words!)
            let known_n = prof.vocab.known.len();
            // (tier, jp, en, color, subtitle, floor_III, floor_II, floor_I, next_tier_floor)
            const RANKS: &[(u8, &str, &str, &str, &str, usize, usize, usize, usize)] = &[
                (1, "N5",     "N5",        "#94A3B8", "Foundations — kana rhythm, particles & core daily words",    0,      250,    500,    800),
                (2, "N4",     "N4",        "#34D399", "Everyday speech — slice-of-life & vlogs opening up",        800,   1_050,  1_300,  1_600),
                (3, "N3",     "N3",        "#38BDF8", "Immersion takeoff — plot-driven anime clicks",             1_600,  2_200,  2_850,  3_500),
                (4, "N2",     "N2",        "#A78BFA", "Monolingual unlock — 国語辞典 & native drama flow",        3_500,  4_650,  5_800,  7_000),
                (5, "N1",     "N1",        "#FB7185", "High fluency — novels, news & nuance effortless",          7_000,  8_800, 10_600, 12_500),
                (6, "ぺらぺら", "Pera Pera", "#FACC15", "Native-effortless flow — ペラペラ",                       12_500, 16_000, 20_000, 25_000),
            ];
            let r_idx = RANKS
                .iter()
                .rposition(|r| known_n >= r.5)
                .unwrap_or(0);
            let &(tier, r_jp, r_en, r_col, r_sub, f3, f2, f1, next_t) = &RANKS[r_idx];
            let is_top = r_idx + 1 >= RANKS.len();
            let (sub_lbl, cur_floor, next_at, next_label) = if is_top {
                ("", f3, next_t, "ぺらぺら".to_string())
            } else if known_n < f2 {
                ("Ⅲ", f3, f2, format!("{} Ⅱ", r_jp))
            } else if known_n < f1 {
                ("Ⅱ", f2, f1, format!("{} Ⅰ", r_jp))
            } else {
                let next_name = RANKS[r_idx + 1].1;
                let nl = if r_idx + 2 >= RANKS.len() { next_name.to_string() } else { format!("{} Ⅲ", next_name) };
                ("Ⅰ", f1, next_t, nl)
            };
            let span = next_at.saturating_sub(cur_floor).max(1);
            let pct = if known_n >= next_at { 100 } else { (((known_n.saturating_sub(cur_floor)) * 100) / span).min(100) };
            let to_next = next_at.saturating_sub(known_n);
            let arch_title = if sub_lbl.is_empty() { r_jp.to_string() } else { format!("{} {}", r_jp, sub_lbl) };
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

            let me_rwkv = crate::rwkv_pool::word_retrievability_map(&app_root, &me_acct.id);
            let them_rwkv = crate::rwkv_pool::word_retrievability_map(&app_root, &them_acct.id);
            let is_katakana_token = |w: &str| -> bool {
                let mut kata_cnt = 0usize;
                for ch in w.chars() {
                    if is_kanji(ch) { return false; }
                    if ('\u{30A0}'..='\u{30FF}').contains(&ch) {
                        kata_cnt += 1;
                    }
                }
                kata_cnt >= 2
            };

            // Single Source of Truth: compute Shared Known, Your Flex, Peer's Flex, Likely-Known (Purple),
            // LARP suspicion, AND Engine-Scored Trade Desk cards using KnownWordEngine + Sudachi i+1 + RWKV + Spoiler Gate!
            let (shared_known, only_me, only_them, shared_learning, shared_known_rich, only_me_rich, only_them_rich, shared_learning_rich, their_cards_scored, my_cards_scored, trade_summary) = {
                let mp_g = mp_arc.lock().ok();
                let jm_g = jm_arc.lock().ok();
                let fr_g = fr_arc.lock().ok();
                let mp_ref = mp_g.as_deref().and_then(|o| o.as_ref());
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
                let me_ov = &me_prof.continuum_overrides;
                let is_raw_grammar_clause = |w: &str| -> bool {
                    matches!(
                        w,
                        "てくれない" | "んだけど" | "んですが" | "じゃねえ" | "んじゃねえ"
                            | "わけではない" | "わけじゃない" | "かもしれない" | "かもしれないけど"
                    ) || (jm_ref.is_some_and(|jm| jm.quick_gloss(w).is_none())
                        && w.chars().all(|c| ('\u{3040}'..='\u{309F}').contains(&c))
                        && (w.starts_with("てく") || w.starts_with("んだ") || w.starts_with("んで")))
                };
                let enrich_bucket = |words: &[String], sort_by_likely: bool| -> Vec<serde_json::Value> {
                    if sort_by_likely {
                        let mut scored: Vec<(bool, f64, u32, String, String, String)> = words
                            .iter()
                            .filter(|w| !is_raw_grammar_clause(w))
                            .map(|w| {
                                let (reading, meaning) = jm_ref
                                    .and_then(|jm| jm.quick_gloss(w))
                                    .unwrap_or_default();
                                let base_p = me_engine.predict_known_prob(w, &reading);
                                let p = match me_ov.get(w.as_str()) {
                                    Some(&ov_p) if ov_p.is_finite() => ov_p.clamp(0.0, 1.0),
                                    _ => base_p,
                                };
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
                        let me_cd = &me_prof.flex_cooldowns;
                        let now_unix = crate::timeutil::now_unix_secs();
                        return scored
                            .into_iter()
                            .map(|(_, p, rk_raw, w, reading, meaning)| {
                                let rk = if rk_raw == u32::MAX { None } else { Some(rk_raw) };
                                let likely = p >= crate::knowledge::LIKELY_KNOWN_THRESHOLD;
                                let larp_pct = ((1.0 - p).clamp(0.02, 0.99) * 100.0).round() as u8;
                                let is_kata = is_katakana_token(&w);
                                // Check BOTH raw surface and JMdict canonical spelling so orthography variants
                                // placed on 7d cooldown NEVER leak back onto the table after a refresh!
                                let raw_exp = me_cd.get(&w).copied().unwrap_or(0);
                                let canon_exp = jm_ref
                                    .map(|jm| crate::vocab::canonicalize_word_safe(Some(jm), &w))
                                    .filter(|c| !c.is_empty() && c != &w)
                                    .and_then(|c| me_cd.get(&c).copied())
                                    .unwrap_or(0);
                                let best_exp = raw_exp.max(canon_exp);
                                let cd_until = (best_exp > now_unix).then_some(best_exp);
                                serde_json::json!({
                                    "word": w,
                                    "reading": reading,
                                    "meaning": meaning,
                                    "freq_rank": rk,
                                    "likely": likely,
                                    "likely_prob": (p * 100.0).round() as u8,
                                    "larp_pct": larp_pct,
                                    "is_katakana": is_kata,
                                    "cooldown_until": cd_until,
                                })
                            })
                            .collect();
                    }
                    let mut rows: Vec<(u32, String, String, String)> = words
                        .iter()
                        .filter(|w| !is_raw_grammar_clause(w))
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
                            let is_kata = is_katakana_token(&w);
                            serde_json::json!({
                                "word": w,
                                "reading": reading,
                                "meaning": meaning,
                                "freq_rank": rk,
                                "likely": false,
                                "is_katakana": is_kata,
                            })
                        })
                        .collect()
                };
                let s_rich = enrich_bucket(&cmp.shared_known, false);
                let m_rich = enrich_bucket(&cmp.only_a, false);
                let t_rich = enrich_bucket(&cmp.only_b, true);
                let l_rich = enrich_bucket(&cmp.shared_learning, false);

                // Engine-Powered Trade Desk Card Scorer: ranks sender's cards by exact i+1 yield,
                // JPDB frequency, known-kanji bridge, spoiler safety (seen ep/show), and sender RWKV retention!
                let build_seen_media = |prof: &UserProfile| -> (HashSet<String>, HashSet<(String, String)>) {
                    let mut shows: HashSet<String> = HashSet::new();
                    let mut eps: HashSet<(String, String)> = HashSet::new();
                    for h in &prof.history {
                        if !h.anime_id.is_empty() && h.anime_id != "yt" && !h.anime_id.starts_with("yt-") {
                            shows.insert(h.anime_id.clone());
                            if !h.episode_id.is_empty() && h.duration_secs >= 60 {
                                eps.insert((h.anime_id.clone(), h.episode_id.clone()));
                            }
                        }
                    }
                    for (k, p) in &prof.progress {
                        if p.completions > 0 || p.position_secs >= 45.0 {
                            if let Some((aid, ep)) = k.split_once("::").or_else(|| k.split_once('/')) {
                                if !aid.is_empty() && aid != "yt" {
                                    shows.insert(aid.to_string());
                                    eps.insert((aid.to_string(), ep.to_string()));
                                }
                            }
                        }
                    }
                    (shows, eps)
                };
                let (me_shows, me_eps) = build_seen_media(&me_prof);
                let (them_shows, them_eps) = build_seen_media(&them_prof);
                let me_kanji_set = extract_kanji_set(&me_prof.vocab.known);
                let them_kanji_set = extract_kanji_set(&them_prof.vocab.known);
                let my_card_words: HashSet<String> = my_cards
                    .iter()
                    .map(|c| c.target_word.trim().to_string())
                    .filter(|w| !w.is_empty())
                    .collect();
                let their_card_words: HashSet<String> = their_cards
                    .iter()
                    .map(|c| c.target_word.trim().to_string())
                    .filter(|w| !w.is_empty())
                    .collect();

                let score_cards_for_receiver = |
                    sender_cards: &[MingoCard],
                    sender_rwkv: &HashMap<String, f64>,
                    recv_engine: &crate::knowledge::KnownWordEngine,
                    recv_rwkv: &HashMap<String, f64>,
                    recv_card_words: &HashSet<String>,
                    recv_kanji: &HashSet<char>,
                    recv_shows: &HashSet<String>,
                    recv_eps: &HashSet<(String, String)>,
                | -> (Vec<serde_json::Value>, usize, usize) {
                    let mut scored_cards: Vec<(u32, serde_json::Value)> = Vec::with_capacity(sender_cards.len());
                    let mut i1_count = 0usize;
                    let mut novel_count = 0usize;
                    let mut seen_targets: HashSet<String> = HashSet::new();
                    for c in sender_cards.iter().take(160) {
                        let target = c.target_word.trim();
                        if target.is_empty() { continue; }
                        let reading = c.target_reading.trim();
                        let (_, target_canon) = recv_engine.resolve_status(target, reading, false);
                        let target_key = if target_canon.is_empty() { target.to_string() } else { target_canon };
                        if !seen_targets.insert(target_key.clone()) { continue; }

                        let already_known = recv_engine.is_known(target, reading);
                        let in_recv_deck = recv_rwkv.contains_key(target)
                            || recv_rwkv.contains_key(&target_key)
                            || recv_card_words.contains(target)
                            || recv_card_words.contains(&target_key);
                        let novel = !already_known && !in_recv_deck;
                        if novel { novel_count += 1; }

                        // Exact sentence i+1 check via Sudachi/morph tokenizer
                        let mut other_unknowns = 0usize;
                        let mut content_words = 0usize;
                        if !c.sentence.trim().is_empty() {
                            if let Some(mp) = mp_ref {
                                let (clean_sent, _) = crate::knowledge::clean_autopilot_sentence(&c.sentence);
                                let mut seen_sent: HashSet<String> = HashSet::new();
                                for tk in mp.tokenize_line_full(&clean_sent, jm_ref, None, None) {
                                    if tk.ignore || tk.annotation || tk.pos == "記号" || tk.lemma.is_empty() || !crate::vocab::has_jp_char(&tk.lemma) {
                                        continue;
                                    }
                                    if crate::vocab::is_universal_ignored_word(&tk.lemma, jm_ref) {
                                        continue;
                                    }
                                    let (_, lc) = recv_engine.resolve_status(&tk.lemma, &tk.reading, false);
                                    let key = if lc.is_empty() { tk.lemma.clone() } else { lc };
                                    if !seen_sent.insert(key.clone()) { continue; }
                                    content_words += 1;
                                    if key == target_key || tk.lemma == target || tk.surface == target {
                                        continue;
                                    }
                                    if !recv_engine.is_known(&key, &tk.reading) && !recv_engine.is_purple_likely(&key, &tk.reading) {
                                        other_unknowns += 1;
                                    }
                                }
                            }
                        }
                        let is_i1 = novel && other_unknowns == 0 && (content_words >= 2 || c.sentence.chars().count() >= 6);
                        if is_i1 { i1_count += 1; }

                        let rk_raw = rank_of(&target_key, reading);
                        let freq_rank = if rk_raw == u32::MAX { None } else { Some(rk_raw) };
                        let freq_w = match rk_raw {
                            0..=3000 => 1.00,
                            3001..=8000 => 0.88,
                            8001..=15000 => 0.72,
                            15001..=30000 => 0.52,
                            _ => 0.34,
                        };
                        let i1_w = if !novel {
                            0.08
                        } else if is_i1 {
                            1.00
                        } else if other_unknowns == 1 {
                            0.62
                        } else {
                            0.32
                        };

                        let media_status = if c.source_kind == "anime" && !c.source_id.is_empty() {
                            if !c.episode_id.is_empty() && recv_eps.contains(&(c.source_id.clone(), c.episode_id.clone())) {
                                "seen_ep"
                            } else if recv_shows.contains(&c.source_id) {
                                "seen_show"
                            } else {
                                "unseen_show"
                            }
                        } else {
                            "non_anime"
                        };
                        let media_w = match media_status {
                            "seen_ep" => 1.28,
                            "seen_show" => 1.12,
                            "non_anime" => 1.00,
                            _ => 0.72,
                        };

                        let mut k_tot = 0usize;
                        let mut k_kn = 0usize;
                        for ch in target.chars() {
                            if is_kanji(ch) {
                                k_tot += 1;
                                if recv_kanji.contains(&ch) { k_kn += 1; }
                            }
                        }
                        let kanji_w = if k_tot == 0 {
                            1.0
                        } else {
                            0.85 + 0.25 * (k_kn as f64 / k_tot as f64)
                        };

                        let sender_r_opt = sender_rwkv
                            .get(target)
                            .or_else(|| sender_rwkv.get(&target_key))
                            .copied()
                            .map(|r| (r.clamp(0.0, 1.0) * 100.0).round() as u8);
                        let stick_w = sender_r_opt.map(|r| if r >= 85 { 1.10 } else if r >= 70 { 1.0 } else { 0.88 }).unwrap_or(1.0);
                        let has_rich_media = if !c.audio_url.is_empty() && !c.image_url.is_empty() { 1.08 } else { 1.0 };

                        let raw_score = if !novel {
                            (12.0f64 * freq_w).round() as u32
                        } else {
                            ((78.0f64 * i1_w * freq_w * media_w * kanji_w * stick_w * has_rich_media).clamp(15.0, 99.0)).round() as u32
                        };

                        let reason = if !novel {
                            if in_recv_deck { "In Deck" } else { "Known" }
                        } else if is_i1 && media_status == "seen_ep" {
                            "Golden i+1 · Seen Ep"
                        } else if is_i1 {
                            "Exact i+1"
                        } else if other_unknowns == 1 {
                            "i+2 Stretch"
                        } else if media_status == "seen_ep" {
                            "Seen Ep"
                        } else {
                            "High Yield"
                        };

                        let mut card_val = serde_json::to_value(c).unwrap_or_else(|_| serde_json::json!({}));
                        if let Some(obj) = card_val.as_object_mut() {
                            obj.insert("exchange".to_string(), serde_json::json!({
                                "score": raw_score,
                                "is_i1": is_i1,
                                "novel": novel,
                                "already_known": already_known,
                                "in_deck": in_recv_deck,
                                "other_unknowns": other_unknowns,
                                "freq_rank": freq_rank,
                                "media_status": media_status,
                                "spoiler": media_status == "unseen_show",
                                "sender_r": sender_r_opt,
                                "kanji_known": k_kn,
                                "kanji_total": k_tot,
                                "reason": reason,
                            }));
                        }
                        scored_cards.push((raw_score, card_val));
                    }
                    scored_cards.sort_by(|a, b| b.0.cmp(&a.0));
                    let out: Vec<serde_json::Value> = scored_cards.into_iter().take(60).map(|(_, v)| v).collect();
                    (out, i1_count, novel_count)
                };

                let (th_scored, for_me_i1, for_me_novel) = score_cards_for_receiver(
                    &their_cards, &them_rwkv, &me_engine, &me_rwkv, &my_card_words, &me_kanji_set, &me_shows, &me_eps,
                );
                let (me_scored, for_them_i1, for_them_novel) = score_cards_for_receiver(
                    &my_cards, &me_rwkv, &them_engine, &them_rwkv, &their_card_words, &them_kanji_set, &them_shows, &them_eps,
                );
                let now_unix_cd = crate::timeutil::now_unix_secs();
                let kata_for_me = t_rich.iter().filter(|x| {
                    x["is_katakana"].as_bool().unwrap_or(false)
                        && x["cooldown_until"].as_i64().unwrap_or(0) <= now_unix_cd
                }).count();
                let kata_for_them = m_rich.iter().filter(|x| x["is_katakana"].as_bool().unwrap_or(false)).count();
                let t_sum = serde_json::json!({
                    "for_me_i1": for_me_i1,
                    "for_me_novel": for_me_novel,
                    "for_them_i1": for_them_i1,
                    "for_them_novel": for_them_novel,
                    "katakana_for_me": kata_for_me,
                    "katakana_for_them": kata_for_them,
                });

                (cmp.shared_known, cmp.only_a, cmp.only_b, cmp.shared_learning, s_rich, m_rich, t_rich, l_rich, th_scored, me_scored, t_sum)
            };

            let shared_known_count = shared_known.len();
            let only_me_count = only_me.len();
            let only_them_count = only_them.len();
            let now_unix_ov = crate::timeutil::now_unix_secs();
            let only_them_cooldown_count = only_them_rich
                .iter()
                .filter(|x| x["cooldown_until"].as_i64().unwrap_or(0) > now_unix_ov)
                .count();
            let only_them_active_count = only_them_rich.len().saturating_sub(only_them_cooldown_count);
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
                    "only_them_active_count": only_them_active_count,
                    "only_them_cooldown_count": only_them_cooldown_count,
                    "shared_learning_count": shared_learning_count,
                    "kanji_overlap": kanji_overlap,
                    "shared_known": shared_known_rich,
                    "only_me": only_me_rich,
                    "only_them": only_them_rich,
                    "shared_learning": shared_learning_rich,
                },
                "shared_shows": shared_shows,
                "trade_summary": trade_summary,
                "my_cards": my_cards_scored,
                "their_cards": their_cards_scored,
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
                (1, "N5",     "N5",        "#94A3B8", "Foundations — kana rhythm, particles & core daily words",    0,      250,    500,    800),
                (2, "N4",     "N4",        "#34D399", "Everyday speech — slice-of-life & vlogs opening up",        800,   1_050,  1_300,  1_600),
                (3, "N3",     "N3",        "#38BDF8", "Immersion takeoff — plot-driven anime clicks",             1_600,  2_200,  2_850,  3_500),
                (4, "N2",     "N2",        "#A78BFA", "Monolingual unlock — 国語辞典 & native drama flow",        3_500,  4_650,  5_800,  7_000),
                (5, "N1",     "N1",        "#FB7185", "High fluency — novels, news & nuance effortless",          7_000,  8_800, 10_600, 12_500),
                (6, "ぺらぺら", "Pera Pera", "#FACC15", "Native-effortless flow — ペラペラ",                       12_500, 16_000, 20_000, 25_000),
            ];
            let r_idx = RANKS.iter().rposition(|r| known_n >= r.5).unwrap_or(0);
            let &(tier, r_jp, r_en, r_col, r_sub, f3, f2, f1, next_t) = &RANKS[r_idx];
            let is_top = r_idx + 1 >= RANKS.len();
            let (sub_lbl, cur_floor, next_at, next_label) = if is_top {
                ("", f3, next_t, "ぺらぺら".to_string())
            } else if known_n < f2 {
                ("Ⅲ", f3, f2, format!("{} Ⅱ", r_jp))
            } else if known_n < f1 {
                ("Ⅱ", f2, f1, format!("{} Ⅰ", r_jp))
            } else {
                let next_name = RANKS[r_idx + 1].1;
                let nl = if r_idx + 2 >= RANKS.len() { next_name.to_string() } else { format!("{} Ⅲ", next_name) };
                ("Ⅰ", f1, next_t, nl)
            };
            let span = next_at.saturating_sub(cur_floor).max(1);
            let pct = if known_n >= next_at { 100 } else { (((known_n.saturating_sub(cur_floor)) * 100) / span).min(100) };
            let to_next = next_at.saturating_sub(known_n);
            let full_title = if sub_lbl.is_empty() { r_jp.to_string() } else { format!("{} {}", r_jp, sub_lbl) };
            serde_json::json!({
                "tier": tier,
                "jp": r_jp,
                "en": r_en,
                "sub": sub_lbl,
                "full_title": full_title,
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

        let compute_weekly_grade = |week_secs: u64,
                                    streak_days: u32,
                                    words_7d: usize,
                                    cards_7d: usize,
                                    known_n: usize,
                                    rwkv: &crate::rwkv_pool::RwkvUserSummary|
         -> serde_json::Value {
            let hours_7d = (week_secs as f64) / 3600.0;
            // 40% 7-day immersion hours (14h/wk = 40 pts; overdrive above 14h up to +10 bonus!)
            let base_hrs = if hours_7d <= 0.0 {
                0.0
            } else {
                (hours_7d / 14.0).min(1.0).powf(0.82) * 40.0
            };
            let overdrive_hrs = if hours_7d > 14.0 {
                ((hours_7d - 14.0) / 14.0).min(1.0) * 10.0
            } else {
                0.0
            };
            // 15% active streak consistency (14d streak = full 15 pts)
            let streak_pts = if streak_days == 0 {
                0.0
            } else {
                ((streak_days as f64) / 14.0).min(1.0).powf(0.75) * 15.0
            };
            // 20% RWKV / Anki Consistency + Healthy Retention Sweet Spot (10 pts daily reps + 10 pts 82–94% sweet spot)
            let (retention_pts, consistency_pts, sweet_spot_pts) =
                crate::rwkv_pool::compute_consistency_retention_score(rwkv);
            // 15% 7-day words gained (9 pts @ 70 words/wk) + cards mined (6 pts @ 21 cards/wk)
            let w_pts = ((words_7d as f64) / 70.0).min(1.0) * 9.0;
            let c_pts = ((cards_7d as f64) / 21.0).min(1.0) * 6.0;
            let growth_pts = (w_pts + c_pts).min(15.0);
            // 10% overall vocab rank bonus (10,000 known = full 10 pts)
            let rank_pts = ((known_n as f64) / 10_000.0).min(1.0).sqrt() * 10.0;

            let total_score = (base_hrs + overdrive_hrs + streak_pts + retention_pts + growth_pts + rank_pts)
                .round() as u32;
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
                    "hours_max": 40,
                    "hours_7d": (hours_7d * 10.0).round() / 10.0,
                    "streak_pts": streak_pts.round() as u32,
                    "streak_max": 15,
                    "streak_days": streak_days,
                    "retention_pts": retention_pts.round() as u32,
                    "retention_max": 20,
                    "consistency_pts": consistency_pts.round() as u32,
                    "sweet_spot_pts": sweet_spot_pts.round() as u32,
                    "has_anki_data": rwkv.has_data,
                    "retention_pct": rwkv.retention_pct,
                    "reviews_7d": rwkv.reviews_7d,
                    "review_days_7d": rwkv.review_days_7d,
                    "rwkv_mean_r": rwkv.mean_r,
                    "rwkv_source": rwkv.source,
                    "growth_pts": growth_pts.round() as u32,
                    "growth_max": 15,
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

        let (app_root, all_accounts, all_profiles, presences_snap, lb_freq_arc, pub_lib_meta) = {
            let st = state_arc.lock().unwrap();
            let accts = st.accounts.accounts.clone();
            let mut profs: Vec<(AccountRecord, UserProfile)> = Vec::new();
            for acc in &accts {
                profs.push((acc.clone(), st.get_profile_live(&acc.id)));
            }
            let lmeta: HashMap<String, (String, bool)> = st
                .library
                .iter()
                .map(|a| (a.id.clone(), (a.title.clone(), a.has_cover)))
                .collect();
            (st.app_root.clone(), accts, profs, st.presences.clone(), Arc::clone(&st.freq), lmeta)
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
            hist_sorted.truncate(300);

            // Top watched anime (for Personal Orbital Hero — verified covers, excluding YT & sample stories)
            let top_anime: Vec<serde_json::Value> = {
                let mut by_show: HashMap<String, (String, u64, u32)> = HashMap::new();
                for h in &prof.history {
                    if h.anime_id.is_empty()
                        || h.anime_id == "yt"
                        || h.anime_id.starts_with("yt-")
                        || h.anime_id == "youtube"
                        || h.anime_id == "example-japanese-stories"
                        || h.anime_title.starts_with("YT · ")
                    {
                        continue;
                    }
                    let e = by_show
                        .entry(h.anime_id.clone())
                        .or_insert_with(|| (h.anime_title.clone(), 0, 0));
                    e.1 += h.duration_secs;
                }
                for (k, p) in &prof.progress {
                    if p.completions > 0 || p.position_secs > 30.0 {
                        if let Some((aid, _)) = k.split_once("::").or_else(|| k.split_once('/')) {
                            if aid.is_empty() || aid == "yt" || aid == "example-japanese-stories" {
                                continue;
                            }
                            let title = pub_lib_meta.get(aid).map(|x| x.0.clone()).unwrap_or_else(|| aid.to_string());
                            let e = by_show.entry(aid.to_string()).or_insert_with(|| (title, 0, 0));
                            e.2 += p.completions.max(1);
                        }
                    }
                }
                let mut rows: Vec<(String, String, u64, u32)> = by_show
                    .into_iter()
                    .filter(|(aid, _)| pub_lib_meta.get(aid).map(|x| x.1).unwrap_or(false))
                    .map(|(aid, (t, s, eps))| {
                        let title = pub_lib_meta.get(&aid).map(|x| x.0.clone()).unwrap_or(t);
                        (aid, title, s, eps)
                    })
                    .collect();
                rows.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| b.3.cmp(&a.3)));
                rows.truncate(8);
                rows.into_iter()
                    .map(|(aid, title, secs, eps)| {
                        serde_json::json!({
                            "anime_id": aid,
                            "title": title,
                            "thumb_url": format!("/cover/{}?v=2", aid),
                            "secs": secs,
                            "eps": eps,
                        })
                    })
                    .collect()
            };

            let rank = compute_rank_obj(known_n);
            let rwkv_sum = crate::rwkv_pool::load_user_summary(&app_root, &acc.id);
            let daily_reviews = crate::rwkv_pool::load_user_daily_reviews(&app_root, &acc.id);
            let grammar_summary = {
                let corpus = crate::grammar::load_corpus(&app_root);
                let gprog = crate::grammar::load_progress(&app_root, &acc.id);
                let mut total = 0usize;
                let mut settled = 0usize;
                let mut reading = 0usize;
                let mut by_lvl: BTreeMap<&'static str, (usize, usize, usize)> = BTreeMap::new();
                for lvl in ["N5", "N4", "N3", "N2", "N1"] {
                    by_lvl.insert(lvl, (0, 0, 0));
                }
                for entry in &corpus.entries {
                    if gprog.is_ignored(&entry.id) {
                        continue;
                    }
                    total += 1;
                    let st_g = gprog.state_of(&entry.id);
                    if st_g == "settled" {
                        settled += 1;
                    } else if st_g == "reading" {
                        reading += 1;
                    }
                    let key = match entry.jlpt.trim().to_ascii_uppercase().as_str() {
                        "N5" => "N5",
                        "N4" => "N4",
                        "N3" => "N3",
                        "N2" => "N2",
                        _ => "N1",
                    };
                    let rec = by_lvl.entry(key).or_insert((0, 0, 0));
                    rec.0 += 1;
                    if st_g == "settled" {
                        rec.1 += 1;
                    } else if st_g == "reading" {
                        rec.2 += 1;
                    }
                }
                let levels: Vec<serde_json::Value> = ["N5", "N4", "N3", "N2", "N1"]
                    .iter()
                    .map(|lvl| {
                        let (t, s, r) = *by_lvl.get(lvl).unwrap_or(&(0, 0, 0));
                        serde_json::json!({ "level": lvl, "total": t, "settled": s, "reading": r })
                    })
                    .collect();
                serde_json::json!({
                    "total": total,
                    "settled": settled,
                    "reading": reading,
                    "levels": levels,
                })
            };
            let grade = compute_weekly_grade(week_secs, streak, words_7d, cards_7d, known_n, &rwkv_sum);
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
                "daily_reviews": daily_reviews,
                "grammar_summary": grammar_summary,
                "anki_card_counts": prof.anki_card_counts,
                "top_anime": top_anime,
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
            let rwkv_ref = if week_offset == 0 {
                crate::rwkv_pool::load_user_summary(&app_root, &acc.id)
            } else {
                crate::rwkv_pool::load_user_summary_for_day(&app_root, &acc.id, &week_ref_str)
            };
            let grade = compute_weekly_grade(week_secs, streak, words_7d, cards_7d, known_n, &rwkv_ref);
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
                    let day_rwkv = crate::rwkv_pool::load_user_summary_for_day(&app_root, &acc.id, ds);
                    compute_weekly_grade(roll7_secs, day_streak, day_words_7d, roll7_cards, day_known, &day_rwkv)["score"]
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

    respond_err(req, 404, "Not found");
}
