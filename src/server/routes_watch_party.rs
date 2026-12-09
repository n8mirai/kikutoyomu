use super::*;

#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct WatchPartyMember {
    pub account_id: String,
    pub display_name: String,
    pub avatar_url: String,
    pub avatar_color: String,
    pub partner_id: String,
    #[serde(default)]
    pub room_host_id: String,
    pub source_kind: String,
    pub source_id: String,
    pub episode_id: String,
    pub title: String,
    pub mx: f32,
    pub my: f32,
    #[serde(default)]
    pub path: Vec<[f32; 3]>,
    #[serde(default)]
    pub path_seq: u64,
    pub time_secs: f64,
    pub paused: bool,
    #[serde(default)]
    pub active_tab: String,
    pub lookup_word: String,
    #[serde(default)]
    pub lookup_cue: i32,
    #[serde(default)]
    pub hover_word: String,
    #[serde(default)]
    pub hover_cue: i32,
    pub action_text: String,
    pub action_seq: u64,
    #[serde(default)]
    pub joined_ms: u64,
    pub updated_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PartySyncClock {
    pub rev: u64,
    #[serde(default)]
    pub host_id: String,
    pub source_kind: String,
    pub source_id: String,
    pub episode_id: String,
    pub title: String,
    pub anchor_time: f64,
    pub anchor_ms: u64,
    pub paused: bool,
    pub by_id: String,
    pub by_name: String,
    pub updated_ms: u64,
}

pub(super) fn build_party_rooms_map(st: &SharedState, now_unix: u64) -> serde_json::Value {
    let mut by_host: HashMap<String, Vec<&WatchPartyMember>> = HashMap::new();
    for m in st.party_states.values() {
        let rh = if !m.room_host_id.is_empty() {
            m.room_host_id.clone()
        } else if !m.partner_id.is_empty() {
            m.partner_id.clone()
        } else {
            continue;
        };
        by_host.entry(rh).or_default().push(m);
    }
    let mut out = serde_json::Map::new();
    for (host_id, mut members) in by_host {
        members.sort_by(|a, b| {
            let ah = a.account_id == host_id;
            let bh = b.account_id == host_id;
            bh.cmp(&ah)
                .then_with(|| a.joined_ms.cmp(&b.joined_ms))
                .then_with(|| a.account_id.cmp(&b.account_id))
        });
        let mut member_objs: Vec<serde_json::Value> = Vec::new();
        let mut member_ids: Vec<String> = Vec::new();
        let mut member_names: Vec<String> = Vec::new();
        let host_in_list = members.iter().any(|m| m.account_id == host_id);
        if !host_in_list {
            let host_online = st
                .presences
                .get(&host_id)
                .map(|p| now_unix.saturating_sub(p.updated_unix) <= 90)
                .unwrap_or(false);
            if host_online {
                if let Some(acct) = st.accounts.accounts.iter().find(|a| a.id == host_id) {
                    member_ids.push(acct.id.clone());
                    member_names.push(acct.display_name.clone());
                    member_objs.push(serde_json::json!({
                        "account_id": acct.id,
                        "display_name": acct.display_name,
                        "avatar_url": acct.avatar_url,
                        "avatar_color": acct.avatar_color,
                        "is_host": true,
                    }));
                }
            }
        }
        for m in &members {
            member_ids.push(m.account_id.clone());
            member_names.push(m.display_name.clone());
            member_objs.push(serde_json::json!({
                "account_id": m.account_id,
                "display_name": m.display_name,
                "avatar_url": m.avatar_url,
                "avatar_color": m.avatar_color,
                "is_host": m.account_id == host_id,
            }));
        }
        if member_ids.len() < 2 {
            continue;
        }
        let clk = st.party_clocks.get(&format!("room::{}", host_id));
        let host_m = members.iter().find(|m| m.account_id == host_id);
        let host_p = st.presences.get(&host_id);
        let source_kind = clk
            .map(|c| c.source_kind.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.source_kind.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.source_kind.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let source_id = clk
            .map(|c| c.source_id.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.source_id.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.source_id.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let episode_id = clk
            .map(|c| c.episode_id.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.episode_id.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.episode_id.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let title = clk
            .map(|c| c.title.clone())
            .filter(|s| !s.is_empty())
            .or_else(|| host_m.map(|m| m.title.clone()).filter(|s| !s.is_empty()))
            .or_else(|| host_p.map(|p| p.title.clone()).filter(|s| !s.is_empty()))
            .unwrap_or_default();
        let summary = serde_json::json!({
            "host_id": host_id,
            "count": member_ids.len(),
            "member_ids": member_ids,
            "member_names": member_names,
            "members": member_objs,
            "source_kind": source_kind,
            "source_id": source_id,
            "episode_id": episode_id,
            "title": title,
        });
        for mid in &member_ids {
            out.insert(mid.clone(), summary.clone());
        }
    }
    serde_json::Value::Object(out)
}

pub(super) fn matches(path_only: &str) -> bool {
    path_only.starts_with("/api/party/")
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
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
    respond_err(req, 404, "Not found");
}
