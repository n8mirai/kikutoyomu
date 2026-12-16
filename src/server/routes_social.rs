use super::*;
use super::routes_cards::file_mtime_sig;

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/presence"
        || path_only == "/api/dms"
        || path_only.starts_with("/api/dms/")
        || path_only == "/api/notifications"
        || path_only.starts_with("/api/notifications/")
}

fn notif_store_path(app_root: &Path, account_id: &str) -> PathBuf {
    app_root
        .join("data")
        .join("notifications")
        .join(format!("{}.json", account_id))
}

fn notif_lock_for(path: &Path) -> &'static Mutex<()> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    static LOCKS: [Mutex<()>; 32] = [const { Mutex::new(()) }; 32];
    let mut h = DefaultHasher::new();
    path.hash(&mut h);
    &LOCKS[(h.finish() as usize) % LOCKS.len()]
}

fn default_notif_store() -> serde_json::Value {
    serde_json::json!({ "items": [], "read_ids": [], "read_all_before": 0u64 })
}

fn load_notif_checked_at(path: &Path) -> std::io::Result<serde_json::Value> {
    match crate::vocab::load_json_checked::<serde_json::Value>(path)? {
        Some(v) if v.is_object() => Ok(v),
        Some(_) => Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("Notification store {} root is not a JSON object", path.display()),
        )),
        None => Ok(default_notif_store()),
    }
}

fn load_notif_store_checked(app_root: &Path, account_id: &str) -> std::io::Result<serde_json::Value> {
    let p = notif_store_path(app_root, account_id);
    let _guard = notif_lock_for(&p).lock().unwrap_or_else(|e| e.into_inner());
    load_notif_checked_at(&p)
}

struct NotifStoreWrite {
    _guard: std::sync::MutexGuard<'static, ()>,
    path: PathBuf,
    store: serde_json::Value,
}

impl NotifStoreWrite {
    fn open(app_root: &Path, account_id: &str) -> std::io::Result<Self> {
        let path = notif_store_path(app_root, account_id);
        let guard = notif_lock_for(&path).lock().unwrap_or_else(|e| e.into_inner());
        let store = load_notif_checked_at(&path)?;
        Ok(Self { _guard: guard, path, store })
    }

    fn commit(&self) -> std::io::Result<()> {
        crate::vocab::save_json_with_backup(&self.path, &self.store)
    }

    fn into_store(self) -> serde_json::Value {
        self.store
    }
}

pub(super) fn push_user_notification(app_root: &Path, target_acct_id: &str, item: serde_json::Value) {
    if target_acct_id.trim().is_empty() {
        return;
    }
    let mut writer = match NotifStoreWrite::open(app_root, target_acct_id) {
        Ok(w) => w,
        Err(e) => {
            eprintln!(
                "[notifications] Refusing to overwrite corrupt notification store for {}: {}",
                target_acct_id, e
            );
            return;
        }
    };
    let new_id = item.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let arr = writer
        .store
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
    if let Err(e) = writer.commit() {
        eprintln!(
            "[notifications] Failed saving notification store for {}: {}",
            target_acct_id, e
        );
    }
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


fn dm_io_lock() -> &'static Mutex<()> {
    static DM_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    DM_IO_LOCK.get_or_init(|| Mutex::new(()))
}

fn dms_file_sig(dms_file: &Path) -> (u64, u64) {
    let primary = file_mtime_sig(dms_file);
    let backup = file_mtime_sig(&crate::vocab::backup_path_for(dms_file));
    (primary, backup)
}

fn dms_mem_cache() -> &'static RwLock<HashMap<PathBuf, ((u64, u64), Arc<Vec<DmMessage>>, bool)>> {
    static DMS_MEM: OnceLock<RwLock<HashMap<PathBuf, ((u64, u64), Arc<Vec<DmMessage>>, bool)>>> = OnceLock::new();
    DMS_MEM.get_or_init(|| RwLock::new(HashMap::new()))
}

fn has_active_timed_dm_game(msgs: &[DmMessage]) -> bool {
    msgs.iter().any(|m| {
        m.game.as_ref().map(|g| g.phase == "playing" && g.started_at_unix > 0).unwrap_or(false)
            || m.draw_game.as_ref().map(|g| g.phase == "playing" && g.started_at_unix > 0).unwrap_or(false)
            || m.poker_game.as_ref().map(|g| g.phase == "playing" || g.phase == "reveal").unwrap_or(false)
    })
}

fn read_dms_checked(dms_file: &Path) -> std::io::Result<Vec<DmMessage>> {
    Ok(crate::vocab::load_json_checked::<Vec<DmMessage>>(dms_file)?.unwrap_or_default())
}

fn load_dms_cached_checked(dms_file: &Path) -> std::io::Result<Vec<DmMessage>> {
    let sig = dms_file_sig(dms_file);
    let cache = dms_mem_cache();
    if let Ok(r) = cache.read() {
        if let Some((csig, arc, _)) = r.get(dms_file) {
            if *csig == sig {
                return Ok((**arc).clone());
            }
        }
    }
    // Fail-closed on corrupt disk: NEVER cache `[]` in DMS_MEM on parse/IO error!
    let loaded = read_dms_checked(dms_file)?;
    let has_timed = has_active_timed_dm_game(&loaded);
    if let Ok(mut w) = cache.write() {
        if dms_file_sig(dms_file) == sig {
            w.insert(dms_file.to_path_buf(), (sig, Arc::new(loaded.clone()), has_timed));
        }
    }
    Ok(loaded)
}

pub(super) fn load_dms_cached(dms_file: &Path) -> Vec<DmMessage> {
    // Only read-only callers (e.g. Arena) use an empty fallback. Never cache a failed read.
    match load_dms_cached_checked(dms_file) {
        Ok(dms) => dms,
        Err(e) => {
            eprintln!(
                "[dms] Corrupt DM store at {}: {} (read-only fallback, not cached)",
                dms_file.display(),
                e
            );
            Vec::new()
        }
    }
}

fn dms_cached_has_active_timed_game(dms_file: &Path) -> Option<bool> {
    let sig = dms_file_sig(dms_file);
    dms_mem_cache()
        .read()
        .ok()
        .and_then(|r| r.get(dms_file).filter(|(csig, _, _)| *csig == sig).map(|(_, _, ht)| *ht))
}

/// Exclusive read-modify-write guard for `data/dms.json` (mirroring `routes_cards::DeckWrite`).
/// Holds `DM_IO_LOCK` across load -> mutate -> atomic `save_json_with_backup`, failing closed
/// if the store on disk is corrupt.
struct DmStoreWrite<'a> {
    _guard: std::sync::MutexGuard<'static, ()>,
    path: &'a Path,
    dms: Vec<DmMessage>,
}

impl<'a> DmStoreWrite<'a> {
    fn open(path: &'a Path) -> std::io::Result<Self> {
        let guard = dm_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let dms = read_dms_checked(path)?;
        Ok(Self { _guard: guard, path, dms })
    }

    fn commit(&self) -> std::io::Result<()> {
        crate::vocab::save_json_with_backup(self.path, &self.dms)?;
        let sig = dms_file_sig(self.path);
        let has_timed = has_active_timed_dm_game(&self.dms);
        if let Ok(mut w) = dms_mem_cache().write() {
            w.insert(self.path.to_path_buf(), (sig, Arc::new(self.dms.clone()), has_timed));
        }
        Ok(())
    }

    fn into_dms(self) -> Vec<DmMessage> {
        self.dms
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
        let dms_file = app_root.join("data").join("dms.json");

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
            let card_word: String;
            let card_larp_pct: u8;
            let a_ok: bool;
            let b_ok: bool;
            let a_claimed: bool;
            let b_claimed: bool;

            {
                let card = &mut pg.cards[idx];
                card_word = card.word.clone();
                card_larp_pct = card.larp_pct;
                a_ok = card.answers.get(from_a).map(|x| x.correct).unwrap_or(false);
                b_ok = card.answers.get(to_a).map(|x| x.correct).unwrap_or(false);
                card.demoted_accounts.clear();
                card.stolen_by.clear();

                a_claimed = known_a_set.contains(&card.word) || card.claim_scope == "shared" || card.claim_scope == from_a;
                b_claimed = known_b_set.contains(&card.word) || card.claim_scope == "shared" || card.claim_scope == to_a;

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
                    if st.ensure_loaded_account(from_a) {
                        if let Err(e) = st.edit_vocab(from_a, |u| {
                            if let Some(ref w) = demote_a { u.vocab.set_status(w, "learning"); }
                            if let Some(ref w) = keep_known_a { u.vocab.set_status(w, "known"); }
                        }) {
                            eprintln!("[sango] Poker vocab persist failed for {from_a}: {e}");
                        }
                    }
                }
                if demote_b.is_some() || keep_known_b.is_some() {
                    if st.ensure_loaded_account(to_a) {
                        if let Err(e) = st.edit_vocab(to_a, |u| {
                            if let Some(ref w) = demote_b { u.vocab.set_status(w, "learning"); }
                            if let Some(ref w) = keep_known_b { u.vocab.set_status(w, "known"); }
                        }) {
                            eprintln!("[sango] Poker vocab persist failed for {to_a}: {e}");
                        }
                    }
                }
            }

            // Update Attention & Poker Sus scrutiny based on bluff-call outcome (proved vs busted)
            if !card_word.is_empty() {
                if a_ok {
                    crate::attention::record_poker_sus(&app_root, from_a, &card_word, card_larp_pct, "proved");
                } else if a_claimed {
                    crate::attention::record_poker_sus(&app_root, from_a, &card_word, card_larp_pct, "busted");
                }
                if b_ok {
                    crate::attention::record_poker_sus(&app_root, to_a, &card_word, card_larp_pct, "proved");
                } else if b_claimed {
                    crate::attention::record_poker_sus(&app_root, to_a, &card_word, card_larp_pct, "busted");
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut expired_any = false;
            for m in &mut dm_store.dms {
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
            if expired_any {
                if let Err(e) = dm_store.commit() {
                    return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
                }
            }
            let (presences, dm_ver, party_rooms) = {
                let mut st = state_arc.lock().unwrap();
                if expired_any {
                    st.dm_version = st.dm_version.saturating_add(1);
                }
                let rooms = build_party_rooms_map(&st, now_unix);
                (st.presences.clone(), st.dm_version, rooms)
            };
            let all = dm_store.into_dms();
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
            // Enrich every DM card sentence & Japanese chat message with Sango's real Rust Sudachi Brain
            // (so DM card artifacts & messages NEVER fall back to naive browser Intl.Segmenter splits like ま+まだ!)
            let (morph_arc, jmdict_arc, jmnedict_arc) = {
                let st = state_arc.lock().unwrap();
                (Arc::clone(&st.morph), Arc::clone(&st.jmdict), Arc::clone(&st.jmnedict))
            };
            let mp_g = morph_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            let nm_g = jmnedict_arc.lock().unwrap();
            let has_jp = |s: &str| {
                s.chars().any(|c| {
                    ('\u{3040}'..='\u{309F}').contains(&c)
                        || ('\u{30A0}'..='\u{30FF}').contains(&c)
                        || ('\u{4E00}'..='\u{9FFF}').contains(&c)
                })
            };
            let tokenize_for_dm = |s: &str| -> Option<Vec<serde_json::Value>> {
                if !has_jp(s) {
                    return None;
                }
                let mp = mp_g.as_ref()?;
                Some(
                    mp.tokenize_line_full(s, jm_g.as_ref(), nm_g.as_ref(), None)
                        .into_iter()
                        .map(|tk| serde_json::json!({
                            "surface": tk.surface,
                            "lemma": tk.lemma,
                            "reading": tk.reading,
                            "pos": tk.pos,
                            "ignore": tk.ignore,
                        }))
                        .collect(),
                )
            };
            let enriched_messages: Vec<serde_json::Value> = mine
                .into_iter()
                .filter_map(|m| {
                    let mut val = serde_json::to_value(m).ok()?;
                    if let Some(obj) = val.as_object_mut() {
                        if let Some(txt) = obj.get("text").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                            if let Some(toks) = tokenize_for_dm(&txt) {
                                obj.insert("text_tokens".to_string(), serde_json::Value::Array(toks));
                            }
                        }
                        if let Some(card_obj) = obj.get_mut("card").and_then(|v| v.as_object_mut()) {
                            if let Some(sent) = card_obj.get("sentence").and_then(|v| v.as_str()).map(|s| s.to_string()) {
                                if let Some(toks) = tokenize_for_dm(&sent) {
                                    card_obj.insert("sentence_tokens".to_string(), serde_json::Value::Array(toks));
                                }
                            }
                        }
                    }
                    Some(val)
                })
                .collect();
            drop(nm_g);
            drop(jm_g);
            drop(mp_g);
            respond_json(req, 200, &serde_json::json!({
                "me_id": cur_acct,
                "peers": peers,
                "messages": enriched_messages,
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
            let prev_dms = match load_dms_cached_checked(&dms_file) {
                Ok(d) => d,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };

            // Exclude ALL words already used in previous games in this thread so New Round NEVER repeats!
            let mut recent_words: HashSet<String> = HashSet::new();
            for m in prev_dms.iter().rev() {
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
            drop(pt_g);
            drop(nm_g);
            drop(jm_g);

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
                grammar: None,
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            dm_store.dms.push(msg.clone());
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<&'static str> = None;
            for m in &mut dm_store.dms {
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated_msg: Option<DmMessage> = None;
            let mut now_checked = false;
            let mut time_up = false;
            for m in &mut dm_store.dms {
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
                if !st.ensure_loaded_account(&caller_acct_id) {
                    return respond_err(req, 500, "Failed to persist account data: account not found");
                }
                let rev = match st.edit_vocab(&caller_acct_id, |u| {
                    if now_checked {
                        if target_w != word {
                            u.vocab.set_status(&word, "unknown");
                        }
                        if !target_w.is_empty() && crate::vocab::has_jp_char(&target_w) {
                            u.vocab.set_status(&target_w, "known");
                        }
                        if let Some(ref mut sess) = u.active_session {
                            if !sess.known_words.contains(&target_w) {
                                sess.known_words.push(target_w.clone());
                                sess.words_marked_known = sess.known_words.len() as u32;
                            }
                        }
                    } else {
                        u.vocab.set_status(&word, "unknown");
                        if target_w != word {
                            u.vocab.set_status(&target_w, "unknown");
                        }
                    }
                }) {
                    Ok(r) => r,
                    Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
                };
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated_msg: Option<DmMessage> = None;
            let mut peer_id = String::new();
            let mut my_checked_words: Vec<String> = Vec::new();
            let mut my_cnt = 0usize;
            let mut peer_cnt = 0usize;
            let mut both_cnt = 0usize;
            let mut total_cnt = 0usize;
            let mut round_complete = false;
            let mut newly_submitted = false;

            for m in &mut dm_store.dms {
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

            // Post ONE iMessage-style turn reply ping ONLY on first submission (prevents duplicate spam!)
            let reply_msg: Option<DmMessage> = if newly_submitted {
                let (my_name, peer_name) = {
                    let st = state_arc.lock().unwrap();
                    let mn = st.accounts.accounts.iter().find(|a| a.id == cur_acct).map(|a| a.display_name.clone()).unwrap_or_else(|| "Player".into());
                    let pn = st.accounts.accounts.iter().find(|a| a.id == peer_id).map(|a| a.display_name.clone()).unwrap_or_else(|| "Friend".into());
                    (mn, pn)
                };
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
                    grammar: None,
                    game: None,
                    draw_game: None,
                    poker_game: None,
                    read: false,
                };
                dm_store.dms.push(rm.clone());
                Some(rm)
            } else {
                None
            };
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);

            // Guarantee EVERY checked word in this round is persisted into caller's real known word list!
            let (ver, vocab_snap, vocab_rev) = {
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
                if !st.ensure_loaded_account(&caller_acct_id) {
                    return respond_err(req, 500, "Failed to persist account data: account not found");
                }
                let rev = match st.edit_vocab(&caller_acct_id, |u| {
                    for target_w in &canon_words {
                        u.vocab.set_status(target_w, "known");
                    }
                }) {
                    Ok(r) => r,
                    Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
                };
                st.dm_version = st.dm_version.saturating_add(1);
                (st.dm_version, st.user_ref(&caller_acct_id).vocab.clone(), rev)
            };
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
                grammar: None,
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            dm_store.dms.push(msg.clone());
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<&'static str> = None;
            for m in &mut dm_store.dms {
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated: Option<DmMessage> = None;
            for m in &mut dm_store.dms {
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated: Option<DmMessage> = None;
            let mut was_correct = false;
            for m in &mut dm_store.dms {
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            // Pre-pick next drawable word BEFORE acquiring DmStoreWrite so JMdict lookups don't block DM I/O!
            let snap_dms = match load_dms_cached_checked(&dms_file) {
                Ok(d) => d,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let pre_picked: Option<(String, String, String)> = snap_dms
                .iter()
                .find(|m| m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct))
                .and_then(|m| {
                    let dg = m.draw_game.as_ref()?;
                    let tot = dg.total_rounds.max(4);
                    if dg.phase == "round_over" && dg.turn_owner == cur_acct && dg.round_num < tot {
                        pick_shared_drawable_word(&m.from_account, &m.to_account, &dg.used_words)
                    } else {
                        None
                    }
                });
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated: Option<DmMessage> = None;
            for m in &mut dm_store.dms {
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
                                let picked = pre_picked
                                    .as_ref()
                                    .filter(|(w, _, _)| !dg.used_words.iter().any(|u| u == w))
                                    .cloned()
                                    .or_else(|| pick_shared_drawable_word(&from_a, &to_a, &dg.used_words));
                                let Some((word, reading, meaning)) = picked else {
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
        let build_poker_deck = |acct_a: &str, acct_b: &str, card_count: usize, existing_dms: &[DmMessage]| -> Vec<crate::models::DmPokerCard> {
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
                let cards: Vec<MingoCard> = crate::vocab::load_json_checked::<Vec<MingoCard>>(&p)
                    .ok()
                    .flatten()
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
            for dm in existing_dms {
                let is_pair = (dm.from_account == acct_a && dm.to_account == acct_b)
                    || (dm.from_account == acct_b && dm.to_account == acct_a);
                if let Some(ref pg) = dm.poker_game {
                    if pg.phase == "declined" { continue; }
                    for card in &pg.cards {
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
            // Prime Attention Sus scrutiny for high-sus cards dealt onto the Poker table
            for card in &deck {
                if card.larp_pct >= 50 && !card.word.is_empty() {
                    if card.claim_scope == "shared" {
                        crate::attention::record_poker_sus(&app_root, acct_a, &card.word, card.larp_pct, "dealt");
                        crate::attention::record_poker_sus(&app_root, acct_b, &card.word, card.larp_pct, "dealt");
                    } else if card.claim_scope == acct_a {
                        crate::attention::record_poker_sus(&app_root, acct_a, &card.word, card.larp_pct, "dealt");
                    } else if card.claim_scope == acct_b {
                        crate::attention::record_poker_sus(&app_root, acct_b, &card.word, card.larp_pct, "dealt");
                    }
                }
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
            let snap_dms = match load_dms_cached_checked(&dms_file) {
                Ok(d) => d,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let cards = build_poker_deck(&cur_acct, &to_account, card_count, &snap_dms);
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
                grammar: None,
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            dm_store.dms.push(msg.clone());
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            // Pre-build replacement poker deck BEFORE acquiring DmStoreWrite if card_count changed!
            let precomputed_deck: Option<(usize, Vec<crate::models::DmPokerCard>)> = if let Some(cnt) = v["card_count"].as_u64() {
                let nc = cnt.clamp(3, 7) as usize;
                let snap_dms = match load_dms_cached_checked(&dms_file) {
                    Ok(d) => d,
                    Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
                };
                snap_dms
                    .iter()
                    .find(|m| m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct))
                    .and_then(|m| {
                        let pg = m.poker_game.as_ref()?;
                        if pg.phase == "invite" && nc != pg.card_count {
                            Some((nc, build_poker_deck(&m.from_account, &m.to_account, nc, &snap_dms)))
                        } else {
                            None
                        }
                    })
            } else {
                None
            };
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<String> = None;
            for m in &mut dm_store.dms {
                if m.id == msg_id && (m.from_account == cur_acct || m.to_account == cur_acct) {
                    let to_a = m.to_account.clone();
                    if let Some(ref mut pg) = m.poker_game {
                        if let Some(sec) = v["per_card_secs"].as_u64() {
                            if pg.phase == "invite" {
                                pg.per_card_secs = sec.clamp(8, 25);
                            }
                        }
                        if let Some((nc, ref new_cards)) = precomputed_deck {
                            if pg.phase == "invite" && nc != pg.card_count && !new_cards.is_empty() {
                                pg.card_count = new_cards.len();
                                pg.cards = new_cards.clone();
                                let top_sus = pg.cards.first().map(|c| c.larp_pct).unwrap_or(85);
                                pg.dealer_line = format!("{} ROUNDS · PEAK {}% SUS", pg.cards.len(), top_sus);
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut updated: Option<DmMessage> = None;
            let mut err_msg: Option<String> = None;
            let mut last_correct = false;
            let mut round_resolved = false;
            let mut match_finished = false;
            let mut other_acct = String::new();

            for m in &mut dm_store.dms {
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
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let Some(pos) = dm_store.dms.iter().position(|m| m.id == msg_id) else {
                return respond_err(req, 404, "Message not found");
            };
            if dm_store.dms[pos].from_account != cur_acct {
                return respond_err(req, 403, "You can only delete messages you sent");
            }
            dm_store.dms.remove(pos);
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
            let mut changed = false;
            for m in &mut dm_store.dms {
                if m.to_account == cur_acct && !m.read && (peer_id.is_empty() || m.from_account == peer_id) {
                    m.read = true;
                    changed = true;
                }
            }
            if changed {
                if let Err(e) = dm_store.commit() {
                    return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
                }
            }
            let unread_total = dm_store.dms.iter().filter(|m| m.to_account == cur_acct && !m.read).count();
            drop(dm_store);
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
                match st.mutate_account_data(&caller_acct_id, |data| {
                    data.config.dm_auto_share_to = targets.clone();
                    data.config.dm_auto_share_to.clone()
                }) {
                    Ok(saved) => saved,
                    Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
                }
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
                crate::vocab::load_json_checked::<Vec<MingoCard>>(&cf)
                    .ok()
                    .flatten()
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
            let attached_grammar: Option<DmGrammarShare> = if let Some(gs) = v.get("grammar") {
                let app_root_g = {
                    let st = state_arc.lock().unwrap();
                    st.app_root.clone()
                };
                if let Some(raw_id) = gs.as_str().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                    let corpus = crate::grammar::load_corpus(&app_root_g);
                    corpus.get(raw_id).map(|e| DmGrammarShare {
                        id: e.id.clone(),
                        pattern: e.pattern.clone(),
                        reading: e.reading.clone(),
                        meaning: e.meaning_short.clone(),
                        jlpt: crate::grammar::entry_chapter_id(e).to_string(),
                        structure: e.structure.clone(),
                    })
                } else if gs.is_object() {
                    if let Ok(mut gobj) = serde_json::from_value::<DmGrammarShare>(gs.clone()) {
                        gobj.id = gobj.id.trim().to_string();
                        gobj.pattern = gobj.pattern.trim().to_string();
                        if !gobj.id.is_empty() && (gobj.pattern.is_empty() || gobj.meaning.is_empty()) {
                            let corpus = crate::grammar::load_corpus(&app_root_g);
                            if let Some(e) = corpus.get(&gobj.id) {
                                if gobj.pattern.is_empty() {
                                    gobj.pattern = e.pattern.clone();
                                }
                                if gobj.reading.is_empty() {
                                    gobj.reading = e.reading.clone();
                                }
                                if gobj.meaning.is_empty() {
                                    gobj.meaning = e.meaning_short.clone();
                                }
                                if gobj.jlpt.is_empty() {
                                    gobj.jlpt = crate::grammar::entry_chapter_id(e).to_string();
                                }
                                if gobj.structure.is_empty() {
                                    gobj.structure = e.structure.clone();
                                }
                            }
                        }
                        if gobj.id.is_empty() && gobj.pattern.is_empty() {
                            None
                        } else {
                            Some(gobj)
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

            if text.is_empty()
                && attached_card.is_none()
                && attached_content.is_none()
                && attached_word.is_none()
                && attached_grammar.is_none()
            {
                return respond_err(req, 400, "Message needs text, a card, content, a word, or grammar");
            }

            let base_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let mut dm_store = match DmStoreWrite::open(&dms_file) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("DM store unreadable: {}", e)),
            };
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
                    grammar: attached_grammar.clone(),
                    game: None,
                    draw_game: None,
                    poker_game: None,
                    read: false,
                };
                dm_store.dms.push(msg.clone());
                sent_msgs.push(msg);
            }
            if let Err(e) = dm_store.commit() {
                return respond_err(req, 500, &format!("Failed saving DM store: {}", e));
            }
            drop(dm_store);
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
            if let Ok(Some(cards)) = crate::vocab::load_json_checked::<Vec<MingoCard>>(&cards_file) {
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

            // 3. Live incoming DMs, Word/Card/Content shares, and Word Game / Draw & Guess invites!
            let dms_path = app_root.join("data").join("dms.json");
            if let Ok(dm_msgs) = load_dms_cached_checked(&dms_path) {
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
                        } else if let Some(ref gr) = m.grammar {
                            ("dm", format!("{} shared grammar 「{}」", aname, gr.pattern), gr.meaning.clone())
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
            let store = match load_notif_store_checked(&app_root, &caller_acct_id) {
                Ok(s) => s,
                Err(e) => return respond_err(req, 500, &format!("Notification store unreadable: {}", e)),
            };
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
            let mut notif_w = match NotifStoreWrite::open(&app_root, &caller_acct_id) {
                Ok(w) => w,
                Err(e) => return respond_err(req, 500, &format!("Notification store unreadable: {}", e)),
            };
            let (cur_feed, _) = build_feed(&notif_w.store);
            if let Some(obj) = notif_w.store.as_object_mut() {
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
            if let Err(e) = notif_w.commit() {
                return respond_err(req, 500, &format!("Failed saving notification store: {}", e));
            }
            let store = notif_w.into_store();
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

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_dm(id: &str, text: &str) -> DmMessage {
        DmMessage {
            id: id.to_string(),
            from_account: "alice".to_string(),
            to_account: "bob".to_string(),
            created_at: "2026-12-14T12:00:00Z".to_string(),
            text: text.to_string(),
            card: None,
            content: None,
            word: None,
            grammar: None,
            game: None,
            draw_game: None,
            poker_game: None,
            read: false,
        }
    }

    #[test]
    fn test_dm_store_fails_closed_on_corrupt_json_and_recovers_from_bak() {
        let dir = std::env::temp_dir().join(format!("sango_dms_hardening_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let corrupt_dms = dir.join("corrupt_dms.json");
        fs::write(&corrupt_dms, "{corrupt_dm_json").unwrap();

        assert!(
            DmStoreWrite::open(&corrupt_dms).is_err(),
            "DmStoreWrite::open must fail closed on corrupt dms.json"
        );
        assert!(
            load_dms_cached_checked(&corrupt_dms).is_err(),
            "load_dms_cached_checked must return Err on corrupt dms.json"
        );
        // Read-only fallback must NOT poison DMS_MEM cache with empty `[]`!
        let ro = load_dms_cached(&corrupt_dms);
        assert!(ro.is_empty());
        assert!(
            dms_cached_has_active_timed_game(&corrupt_dms).is_none(),
            "Corrupt read must NEVER be cached in DMS_MEM"
        );
        assert_eq!(
            fs::read_to_string(&corrupt_dms).unwrap(),
            "{corrupt_dm_json",
            "Corrupt dms.json must remain untouched on disk"
        );

        // Two valid commits create .bak; corrupting primary recovers from .bak
        let dms_path = dir.join("dms.json");
        {
            let mut w = DmStoreWrite::open(&dms_path).unwrap();
            w.dms.push(sample_dm("dm-1", "first"));
            w.commit().unwrap();
        }
        {
            let mut w = DmStoreWrite::open(&dms_path).unwrap();
            w.dms.push(sample_dm("dm-2", "second"));
            w.commit().unwrap();
        }
        assert!(crate::vocab::backup_path_for(&dms_path).exists());

        fs::write(&dms_path, "{{truncated").unwrap();
        {
            let mut w = DmStoreWrite::open(&dms_path).unwrap();
            assert_eq!(w.dms.len(), 1);
            assert_eq!(w.dms[0].id, "dm-1");
            w.dms.push(sample_dm("dm-3", "recovered"));
            w.commit().unwrap();
        }
        let reloaded = load_dms_cached_checked(&dms_path).unwrap();
        assert_eq!(reloaded.len(), 2);
        assert_eq!(reloaded[0].id, "dm-1");
        assert_eq!(reloaded[1].id, "dm-3");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_dm_store_concurrent_writes_no_lost_updates() {
        let dir = std::env::temp_dir().join(format!("sango_dms_concurrent_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let dms_path = dir.join("dms.json");

        let p1 = dms_path.clone();
        let p2 = dms_path.clone();
        let t1 = std::thread::spawn(move || {
            for i in 0..15 {
                let mut w = DmStoreWrite::open(&p1).unwrap();
                w.dms.push(sample_dm(&format!("a-{}", i), "from-a"));
                w.commit().unwrap();
            }
        });
        let t2 = std::thread::spawn(move || {
            for i in 0..15 {
                let mut w = DmStoreWrite::open(&p2).unwrap();
                w.dms.push(sample_dm(&format!("b-{}", i), "from-b"));
                w.commit().unwrap();
            }
        });
        t1.join().unwrap();
        t2.join().unwrap();

        let final_dms = load_dms_cached_checked(&dms_path).unwrap();
        assert_eq!(final_dms.len(), 30, "All 30 concurrent DM writes must be preserved");
        for i in 0..15 {
            assert!(final_dms.iter().any(|m| m.id == format!("a-{}", i)));
            assert!(final_dms.iter().any(|m| m.id == format!("b-{}", i)));
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_notif_store_fails_closed_on_corrupt_json_and_recovers_from_bak() {
        let root = std::env::temp_dir().join(format!("sango_notif_hardening_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let corrupt_p = notif_store_path(&root, "u_corrupt");
        fs::create_dir_all(corrupt_p.parent().unwrap()).unwrap();
        fs::write(&corrupt_p, "{corrupt_notif_json").unwrap();

        assert!(NotifStoreWrite::open(&root, "u_corrupt").is_err());
        assert!(load_notif_store_checked(&root, "u_corrupt").is_err());
        push_user_notification(&root, "u_corrupt", serde_json::json!({ "id": "n-1", "title": "hi" }));
        assert_eq!(
            fs::read_to_string(&corrupt_p).unwrap(),
            "{corrupt_notif_json",
            "push_user_notification must refuse to overwrite corrupt file"
        );

        // .bak recovery test
        push_user_notification(&root, "u_bak", serde_json::json!({ "id": "n-1", "title": "first" }));
        push_user_notification(&root, "u_bak", serde_json::json!({ "id": "n-2", "title": "second" }));
        let p_bak = notif_store_path(&root, "u_bak");
        assert!(crate::vocab::backup_path_for(&p_bak).exists());

        fs::write(&p_bak, "{{corrupt").unwrap();
        push_user_notification(&root, "u_bak", serde_json::json!({ "id": "n-3", "title": "third" }));
        let loaded = load_notif_store_checked(&root, "u_bak").unwrap();
        let ids: Vec<&str> = loaded["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|x| x.get("id").and_then(|v| v.as_str()))
            .collect();
        assert!(ids.contains(&"n-1"), "must recover n-1 from .bak");
        assert!(ids.contains(&"n-3"), "must persist n-3");

        let _ = fs::remove_dir_all(&root);
    }
}
