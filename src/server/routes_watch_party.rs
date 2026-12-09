use super::*;

/// Active watch-party members pulse every ~0.75–3s; 24s tolerates mobile/background throttling
/// without leaving 5-minute ghost rooms behind after a closed tab or Wi-Fi drop.
pub const PARTY_MEMBER_TTL_MS: u64 = 24_000;
/// Grace window for an invited/target host to send their first pulse after a guest joins.
pub const PARTY_HOST_JOIN_GRACE_MS: u64 = 15_000;
/// Orphaned/unmaintained room clocks expire after 2 minutes without a host refresh.
pub const PARTY_CLOCK_TTL_MS: u64 = 120_000;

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

fn canonical_room_host(m: &WatchPartyMember) -> &str {
    if !m.room_host_id.is_empty() {
        m.room_host_id.as_str()
    } else {
        m.partner_id.as_str()
    }
}

fn clock_expected_time(clk: &PartySyncClock, now_ms: u64) -> f64 {
    let elapsed = if clk.paused {
        0.0
    } else {
        (now_ms.saturating_sub(clk.anchor_ms) as f64) / 1000.0
    };
    let t = clk.anchor_time + elapsed;
    if t.is_finite() && t >= 0.0 { t } else { 0.0 }
}

/// Deterministic Watch Party reaper & automatic host-handover engine.
/// 1. Drops members whose last pulse exceeded `PARTY_MEMBER_TTL_MS`.
/// 2. If a room's host silently timed out (tab closed / Wi-Fi dropped):
///    - 3+ person room (2+ survivors): seamlessly promotes earliest guest & migrates room clock.
///    - 2-person room (1 survivor): ends room cleanly and queues `party_ended_for` notice.
///    - Fresh guest join (< `PARTY_HOST_JOIN_GRACE_MS` ago) waiting for an online host to pulse: preserved.
/// 3. Drops orphaned or stale room clocks (`PARTY_CLOCK_TTL_MS`).
pub(super) fn prune_stale_party_state(
    party_states: &mut HashMap<String, WatchPartyMember>,
    party_clocks: &mut HashMap<String, PartySyncClock>,
    party_ended_for: &mut HashMap<String, String>,
    now_ms: u64,
) {
    let mut expired_hosts: HashMap<String, String> = HashMap::new();
    let expired_ids: Vec<String> = party_states
        .iter()
        .filter(|(_, m)| now_ms.saturating_sub(m.updated_ms) >= PARTY_MEMBER_TTL_MS)
        .map(|(k, _)| k.clone())
        .collect();
    for id in expired_ids {
        if let Some(m) = party_states.remove(&id) {
            let rh = canonical_room_host(&m);
            if rh == m.account_id || rh.is_empty() {
                let name = if m.display_name.is_empty() {
                    "Host".to_string()
                } else {
                    m.display_name.clone()
                };
                expired_hosts.insert(m.account_id, name);
            }
        }
    }

    // Group active members by their current room_host_id
    let mut by_host: HashMap<String, Vec<(String, u64)>> = HashMap::new();
    for m in party_states.values() {
        let rh = canonical_room_host(m);
        if rh.is_empty() {
            continue;
        }
        by_host
            .entry(rh.to_string())
            .or_default()
            .push((m.account_id.clone(), m.joined_ms));
    }

    for (host_id, mut members) in by_host {
        let host_present = party_states.contains_key(&host_id);
        if host_present {
            continue;
        }
        members.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
        let host_just_expired = expired_hosts.contains_key(&host_id);
        let old_room_key = format!("room::{}", host_id);
        let had_live_clock = party_clocks
            .get(&old_room_key)
            .map(|c| c.rev > 0)
            .unwrap_or(false);
        let all_fresh_joins = members
            .iter()
            .all(|(_, joined)| now_ms.saturating_sub(*joined) < PARTY_HOST_JOIN_GRACE_MS);

        // Give an invited host a short grace window to send their first pulse when a guest just joined.
        if !host_just_expired && !had_live_clock && all_fresh_joins {
            continue;
        }

        if members.len() >= 2 {
            // Seamlessly promote earliest active guest to host and migrate the authoritative room clock.
            let new_host = members[0].0.clone();
            let new_host_name = party_states
                .get(&new_host)
                .map(|m| m.display_name.clone())
                .unwrap_or_else(|| "Host".to_string());
            for (rid, _) in &members {
                if let Some(rm) = party_states.get_mut(rid) {
                    rm.room_host_id = new_host.clone();
                    rm.partner_id = new_host.clone();
                }
            }
            let new_room_key = format!("room::{}", new_host);
            if let Some(mut clk) = party_clocks.remove(&old_room_key) {
                let exp = clock_expected_time(&clk, now_ms);
                clk.host_id = new_host.clone();
                clk.anchor_time = exp;
                clk.anchor_ms = now_ms;
                clk.rev = clk.rev.saturating_add(1);
                clk.by_id = new_host.clone();
                clk.by_name = new_host_name;
                clk.updated_ms = now_ms;
                party_clocks.insert(new_room_key, clk);
            }
        } else if members.len() == 1 {
            // Last survivor would be stranded alone in a headless room -> end cleanly!
            let solo_id = members[0].0.clone();
            party_states.remove(&solo_id);
            party_clocks.remove(&old_room_key);
            let reason_name = expired_hosts
                .get(&host_id)
                .cloned()
                .unwrap_or_else(|| "Host".to_string());
            party_ended_for.insert(solo_id, reason_name);
        }
    }

    // Drop any room clock that has zero active members or went unrefreshed beyond PARTY_CLOCK_TTL_MS
    let active_room_keys: HashSet<String> = party_states
        .values()
        .filter_map(|m| {
            let rh = canonical_room_host(m);
            if rh.is_empty() { None } else { Some(format!("room::{}", rh)) }
        })
        .collect();
    party_clocks.retain(|k, c| {
        active_room_keys.contains(k) && now_ms.saturating_sub(c.updated_ms) < PARTY_CLOCK_TTL_MS
    });
}

pub(super) fn apply_party_leave(
    party_states: &mut HashMap<String, WatchPartyMember>,
    party_clocks: &mut HashMap<String, PartySyncClock>,
    party_ended_for: &mut HashMap<String, String>,
    my_id: &str,
    my_name: &str,
    now_ms: u64,
) {
    prune_stale_party_state(party_states, party_clocks, party_ended_for, now_ms);

    let prev_member = party_states.remove(my_id);
    party_ended_for.remove(my_id);

    let prev_room_host = prev_member
        .as_ref()
        .map(|m| {
            let rh = canonical_room_host(m);
            if rh.is_empty() { my_id.to_string() } else { rh.to_string() }
        })
        .unwrap_or_else(|| my_id.to_string());

    // Collect all remaining active members of this room (sorted by joined_ms ascending)
    let mut remaining: Vec<(String, u64)> = party_states
        .values()
        .filter(|m| {
            let rh = canonical_room_host(m);
            m.account_id != my_id && (rh == prev_room_host || rh == my_id)
        })
        .map(|m| (m.account_id.clone(), m.joined_ms))
        .collect();
    remaining.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));

    let old_room_key = format!("room::{}", prev_room_host);
    if remaining.is_empty() {
        party_clocks.remove(&old_room_key);
    } else if remaining.len() == 1 {
        // Last remaining person would be alone -> end cleanly for them
        let solo_id = remaining[0].0.clone();
        party_states.remove(&solo_id);
        party_ended_for.insert(solo_id, my_name.to_string());
        party_clocks.remove(&old_room_key);
    } else if my_id == prev_room_host {
        // Host left a 3+ person room -> seamlessly promote earliest remaining guest to host!
        let new_host = remaining[0].0.clone();
        let new_host_name = party_states
            .get(&new_host)
            .map(|m| m.display_name.clone())
            .unwrap_or_else(|| "Host".to_string());
        for (rid, _) in &remaining {
            if let Some(rm) = party_states.get_mut(rid) {
                rm.room_host_id = new_host.clone();
                rm.partner_id = new_host.clone();
            }
        }
        let new_room_key = format!("room::{}", new_host);
        if let Some(mut clk) = party_clocks.remove(&old_room_key) {
            let exp = clock_expected_time(&clk, now_ms);
            clk.host_id = new_host.clone();
            clk.anchor_time = exp;
            clk.anchor_ms = now_ms;
            clk.rev = clk.rev.saturating_add(1);
            clk.by_id = new_host;
            clk.by_name = new_host_name;
            clk.updated_ms = now_ms;
            party_clocks.insert(new_room_key, clk);
        }
    }
    // If a guest left a 3+ person room, host + remaining guests stay seamlessly connected!
}

#[allow(clippy::too_many_arguments)]
pub(super) fn apply_party_join_or_pulse(
    party_states: &mut HashMap<String, WatchPartyMember>,
    party_clocks: &mut HashMap<String, PartySyncClock>,
    party_ended_for: &mut HashMap<String, String>,
    is_join: bool,
    my_id: &str,
    dname: &str,
    av_url: &str,
    av_col: &str,
    v: &serde_json::Value,
    now_ms: u64,
) -> (Vec<WatchPartyMember>, Option<serde_json::Value>, Option<String>, String) {
    prune_stale_party_state(party_states, party_clocks, party_ended_for, now_ms);

    // If room closed for us (last peer left or host timed out), deliver clean termination once (only on pulse, not fresh join!)
    if !is_join {
        if let Some(leaver) = party_ended_for.remove(my_id) {
            party_states.remove(my_id);
            return (Vec::new(), None, Some(leaver), String::new());
        }
    } else {
        party_ended_for.remove(my_id);
    }

    let req_target = v["host_id"]
        .as_str()
        .or_else(|| v["partner_id"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let prev = party_states.get(my_id).cloned();

    // Prevent stale/late in-flight pulses from resurrecting an already-ended or timed-out room!
    if !is_join && prev.is_none() {
        let guests_waiting_for_me = party_states
            .values()
            .any(|m| m.account_id != my_id && canonical_room_host(m) == my_id);
        let target_is_active = !req_target.is_empty()
            && req_target != my_id
            && party_states.contains_key(&req_target);
        if !guests_waiting_for_me && !target_is_active {
            return (Vec::new(), None, Some("Host".to_string()), String::new());
        }
    }

    // Resolve canonical multi-person room host (supports transitive join via ANY active member + host migration!)
    let room_host = if is_join {
        if !req_target.is_empty() && req_target != my_id {
            if let Some(tm) = party_states.get(&req_target) {
                let rh = canonical_room_host(tm);
                if !rh.is_empty() { rh.to_string() } else { req_target.clone() }
            } else {
                req_target.clone()
            }
        } else {
            my_id.to_string()
        }
    } else if let Some(ref p) = prev {
        let rh = canonical_room_host(p);
        if !rh.is_empty() {
            rh.to_string()
        } else if !req_target.is_empty() {
            if let Some(tm) = party_states.get(&req_target) {
                let trh = canonical_room_host(tm);
                if !trh.is_empty() { trh.to_string() } else { req_target.clone() }
            } else {
                req_target.clone()
            }
        } else {
            my_id.to_string()
        }
    } else if party_states
        .values()
        .any(|m| m.account_id != my_id && canonical_room_host(m) == my_id)
    {
        my_id.to_string()
    } else if !req_target.is_empty() && req_target != my_id {
        if let Some(tm) = party_states.get(&req_target) {
            let trh = canonical_room_host(tm);
            if !trh.is_empty() { trh.to_string() } else { req_target.clone() }
        } else {
            String::new()
        }
    } else {
        String::new()
    };

    if room_host.is_empty() {
        return (Vec::new(), None, None, String::new());
    }

    if is_join && room_host != my_id {
        party_ended_for.remove(&room_host);
        if let Some(hm) = party_states.get_mut(&room_host) {
            hm.room_host_id = room_host.clone();
            hm.partner_id = room_host.clone();
        }
    }

    let incoming_act = v["action_text"]
        .as_str()
        .unwrap_or("")
        .trim()
        .chars()
        .take(90)
        .collect::<String>();
    let incoming_seq = v["action_seq"].as_u64().unwrap_or(0);
    let (action_text, action_seq) = if !incoming_act.is_empty() && incoming_seq > 0 {
        (incoming_act, incoming_seq)
    } else if is_join {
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
                    if a.len() < 3 {
                        return None;
                    }
                    let x = a[0].as_f64().filter(|n| n.is_finite())?.clamp(0.0, 1.0) as f32;
                    let y = a[1].as_f64().filter(|n| n.is_finite())?.clamp(0.0, 1.0) as f32;
                    let dt = a[2].as_f64().filter(|n| n.is_finite())?.clamp(0.0, 1500.0) as f32;
                    Some([x, y, dt])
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
    let joined_ms = if is_join {
        now_ms
    } else {
        prev.as_ref().map(|p| p.joined_ms).unwrap_or(now_ms)
    };
    let active_tab = v["active_tab"]
        .as_str()
        .unwrap_or("subs")
        .trim()
        .chars()
        .take(24)
        .collect::<String>();
    let time_secs = v["time_secs"]
        .as_f64()
        .filter(|t| t.is_finite() && *t >= 0.0)
        .unwrap_or(0.0);
    let mx = v["mx"]
        .as_f64()
        .filter(|n| n.is_finite())
        .unwrap_or(0.5)
        .clamp(0.0, 1.0) as f32;
    let my = v["my"]
        .as_f64()
        .filter(|n| n.is_finite())
        .unwrap_or(0.5)
        .clamp(0.0, 1.0) as f32;

    let member = WatchPartyMember {
        account_id: my_id.to_string(),
        display_name: dname.to_string(),
        avatar_url: av_url.to_string(),
        avatar_color: av_col.to_string(),
        partner_id: room_host.clone(),
        room_host_id: room_host.clone(),
        source_kind: v["source_kind"].as_str().unwrap_or("").trim().to_string(),
        source_id: v["source_id"].as_str().unwrap_or("").trim().to_string(),
        episode_id: v["episode_id"].as_str().unwrap_or("").trim().to_string(),
        title: v["title"].as_str().unwrap_or("").trim().chars().take(90).collect(),
        mx,
        my,
        path,
        path_seq,
        time_secs,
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
    party_states.insert(my_id.to_string(), member.clone());

    // ONE shared authoritative room clock keyed strictly by room_host (supports unlimited simultaneous guests!)
    let room_key = format!("room::{}", room_host);

    // On explicit /api/party/join, seed clock from host ONLY if room clock doesn't already have a live rev!
    if is_join && room_host != my_id {
        let has_live_clock = party_clocks.get(&room_key).map(|c| c.rev > 0).unwrap_or(false);
        if !has_live_clock {
            if let Some(host_m) = party_states.get(&room_host).cloned() {
                if !host_m.source_id.is_empty() {
                    party_clocks.insert(
                        room_key.clone(),
                        PartySyncClock {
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
                        },
                    );
                }
            } else if !party_clocks.contains_key(&room_key) {
                party_clocks.insert(
                    room_key.clone(),
                    PartySyncClock {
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
                    },
                );
            }
        }
    }

    // STRICTLY HOST-AUTHORITATIVE CLOCK: ONLY room_host updates playback state & clock liveness!
    let is_room_host = room_host == my_id;
    if is_room_host {
        if let Some(cmd) = v.get("sync_cmd").and_then(|c| c.as_object()) {
            let kind = cmd.get("kind").and_then(|x| x.as_str()).unwrap_or("");
            let cmd_src_kind = cmd
                .get("source_kind")
                .and_then(|x| x.as_str())
                .unwrap_or(&member.source_kind)
                .trim()
                .to_string();
            let cmd_src_id = cmd
                .get("source_id")
                .and_then(|x| x.as_str())
                .unwrap_or(&member.source_id)
                .trim()
                .to_string();
            let cmd_ep_id = cmd
                .get("episode_id")
                .and_then(|x| x.as_str())
                .unwrap_or(&member.episode_id)
                .trim()
                .to_string();
            let cmd_title = cmd
                .get("title")
                .and_then(|x| x.as_str())
                .unwrap_or(&member.title)
                .trim()
                .chars()
                .take(90)
                .collect::<String>();
            let cmd_time = cmd
                .get("time_secs")
                .and_then(|x| x.as_f64())
                .filter(|t| t.is_finite() && *t >= 0.0)
                .unwrap_or(member.time_secs);
            let cmd_paused = cmd
                .get("paused")
                .and_then(|x| x.as_bool())
                .unwrap_or(member.paused);
            if !cmd_src_id.is_empty() && matches!(kind, "seed" | "play" | "pause" | "seek" | "media") {
                let existing_rev = party_clocks.get(&room_key).map(|c| c.rev).unwrap_or(0);
                party_clocks.insert(
                    room_key.clone(),
                    PartySyncClock {
                        rev: existing_rev + 1,
                        host_id: my_id.to_string(),
                        source_kind: cmd_src_kind,
                        source_id: cmd_src_id,
                        episode_id: cmd_ep_id,
                        title: cmd_title,
                        anchor_time: cmd_time,
                        anchor_ms: now_ms,
                        paused: cmd_paused,
                        by_id: my_id.to_string(),
                        by_name: dname.to_string(),
                        updated_ms: now_ms,
                    },
                );
            }
        } else if !member.source_id.is_empty() {
            let needs_refresh = match party_clocks.get(&room_key) {
                None => true,
                Some(clk) => {
                    let exp = clock_expected_time(clk, now_ms);
                    clk.rev == 0
                        || clk.source_kind != member.source_kind
                        || clk.source_id != member.source_id
                        || clk.episode_id != member.episode_id
                        || clk.paused != member.paused
                        || (member.time_secs - exp).abs() > 1.6
                }
            };
            if needs_refresh {
                let existing_rev = party_clocks.get(&room_key).map(|c| c.rev).unwrap_or(0);
                party_clocks.insert(
                    room_key.clone(),
                    PartySyncClock {
                        rev: existing_rev + 1,
                        host_id: my_id.to_string(),
                        source_kind: member.source_kind.clone(),
                        source_id: member.source_id.clone(),
                        episode_id: member.episode_id.clone(),
                        title: member.title.clone(),
                        anchor_time: member.time_secs,
                        anchor_ms: now_ms,
                        paused: member.paused,
                        by_id: my_id.to_string(),
                        by_name: dname.to_string(),
                        updated_ms: now_ms,
                    },
                );
            } else if let Some(clk) = party_clocks.get_mut(&room_key) {
                // Only the active host refreshes clock liveness; guests never keep dead clocks alive.
                clk.updated_ms = now_ms;
            }
        }
    }

    // Read-only computation of exact server-authoritative expected_time right now
    let sync_out = party_clocks.get(&room_key).and_then(|clk| {
        if clk.rev == 0 {
            return None;
        }
        let expected_time = clock_expected_time(clk, now_ms);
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
    });

    // Return ALL other active members in this exact room (Host first, then guests by join time!)
    let mut peer_list: Vec<WatchPartyMember> = party_states
        .values()
        .filter(|m| {
            m.account_id != my_id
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

pub(super) fn build_party_rooms_map(st: &SharedState, now_unix: u64) -> serde_json::Value {
    let now_ms = now_unix.saturating_mul(1000);
    let mut by_host: HashMap<String, Vec<&WatchPartyMember>> = HashMap::new();
    for m in st.party_states.values() {
        if now_ms > 0 && now_ms.saturating_sub(m.updated_ms) >= PARTY_MEMBER_TTL_MS {
            continue;
        }
        let rh = canonical_room_host(m);
        if rh.is_empty() {
            continue;
        }
        by_host.entry(rh.to_string()).or_default().push(m);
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
    // Watch Party Rooms: /api/party/join, /api/party/pulse, /api/party/leave
    if path_only.starts_with("/api/party/") {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        if method == Method::Post && path_only == "/api/party/leave" {
            let mut st = state_arc.lock().unwrap();
            let my_id = caller_acct_id.clone();
            let my_name = st
                .accounts
                .accounts
                .iter()
                .find(|a| a.id == my_id)
                .map(|a| a.display_name.clone())
                .unwrap_or_else(|| "Friend".into());
            let SharedState {
                ref mut party_states,
                ref mut party_clocks,
                ref mut party_ended_for,
                ..
            } = *st;
            apply_party_leave(party_states, party_clocks, party_ended_for, &my_id, &my_name, now_ms);
            respond_json(req, 200, &serde_json::json!({ "ok": true }));
            return;
        }
        if method == Method::Post && (path_only == "/api/party/join" || path_only == "/api/party/pulse") {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
            let is_join = path_only == "/api/party/join";
            let (peers, sync_json, ended_by, room_host_out) = {
                let mut st = state_arc.lock().unwrap();
                let my_id = caller_acct_id.clone();
                let acct = st.accounts.accounts.iter().find(|a| a.id == my_id).cloned();
                let (dname, av_url, av_col) = acct
                    .map(|a| (a.display_name, a.avatar_url, a.avatar_color))
                    .unwrap_or_else(|| ("Friend".into(), String::new(), "#6366F1".into()));
                let SharedState {
                    ref mut party_states,
                    ref mut party_clocks,
                    ref mut party_ended_for,
                    ..
                } = *st;
                apply_party_join_or_pulse(
                    party_states,
                    party_clocks,
                    party_ended_for,
                    is_join,
                    &my_id,
                    &dname,
                    &av_url,
                    &av_col,
                    &v,
                    now_ms,
                )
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

#[cfg(test)]
mod tests {
    use super::*;

    fn host_payload(time_secs: f64, paused: bool) -> serde_json::Value {
        serde_json::json!({
            "source_kind": "anime",
            "source_id": "clannad",
            "episode_id": "ep17",
            "title": "Clannad",
            "time_secs": time_secs,
            "paused": paused,
        })
    }

    fn guest_payload(host_id: &str, time_secs: f64) -> serde_json::Value {
        serde_json::json!({
            "host_id": host_id,
            "source_kind": "anime",
            "source_id": "clannad",
            "episode_id": "ep17",
            "title": "Clannad",
            "time_secs": time_secs,
            "paused": false,
        })
    }

    #[test]
    fn test_watch_party_join_sync_and_leave_ends_2p_room() {
        let mut states = HashMap::new();
        let mut clocks = HashMap::new();
        let mut ended = HashMap::new();
        let t0 = 1_000_000u64;

        // Host starts room & seeds clock
        let (_, sync_h, ended_h, rh_h) = apply_party_join_or_pulse(
            &mut states, &mut clocks, &mut ended, true,
            "alice", "Alice", "", "#f00", &host_payload(120.0, false), t0,
        );
        assert_eq!(rh_h, "alice");
        assert!(ended_h.is_none());
        assert_eq!(sync_h.as_ref().unwrap()["rev"], 1);

        // Guest joins 2s later and sees expected_time ~122s
        let (peers_b, sync_b, ended_b, rh_b) = apply_party_join_or_pulse(
            &mut states, &mut clocks, &mut ended, true,
            "bob", "Bob", "", "#0f0", &guest_payload("alice", 0.0), t0 + 2_000,
        );
        assert_eq!(rh_b, "alice");
        assert!(ended_b.is_none());
        assert_eq!(peers_b.len(), 1);
        let exp = sync_b.unwrap()["expected_time"].as_f64().unwrap();
        assert!((exp - 122.0).abs() < 0.05, "expected ~122s, got {}", exp);

        // Alice leaves -> room ends cleanly for Bob on next pulse
        apply_party_leave(&mut states, &mut clocks, &mut ended, "alice", "Alice", t0 + 3_000);
        assert!(clocks.is_empty());
        let (peers_after, sync_after, ended_after, _) = apply_party_join_or_pulse(
            &mut states, &mut clocks, &mut ended, false,
            "bob", "Bob", "", "#0f0", &guest_payload("alice", 123.0), t0 + 3_500,
        );
        assert!(peers_after.is_empty());
        assert!(sync_after.is_none());
        assert_eq!(ended_after.as_deref(), Some("Alice"));
    }

    #[test]
    fn test_watch_party_3p_explicit_host_leave_promotes_earliest_guest() {
        let mut states = HashMap::new();
        let mut clocks = HashMap::new();
        let mut ended = HashMap::new();
        let t0 = 2_000_000u64;

        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "alice", "Alice", "", "", &host_payload(50.0, false), t0);
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "bob", "Bob", "", "", &guest_payload("alice", 50.0), t0 + 1_000);
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "cara", "Cara", "", "", &guest_payload("bob", 50.0), t0 + 2_000);

        // Transitive join via Bob resolves to room host Alice
        assert_eq!(states.get("cara").unwrap().room_host_id, "alice");

        // Alice leaves -> Bob (earliest guest) is promoted and Cara follows seamlessly
        apply_party_leave(&mut states, &mut clocks, &mut ended, "alice", "Alice", t0 + 4_000);
        assert_eq!(states.get("bob").unwrap().room_host_id, "bob");
        assert_eq!(states.get("cara").unwrap().room_host_id, "bob");
        let clk = clocks.get("room::bob").expect("room clock should migrate to bob");
        assert_eq!(clk.host_id, "bob");
        assert!((clk.anchor_time - 54.0).abs() < 0.05);
    }

    #[test]
    fn test_watch_party_3p_silent_host_timeout_auto_promotes_guest() {
        let mut states = HashMap::new();
        let mut clocks = HashMap::new();
        let mut ended = HashMap::new();
        let t0 = 3_000_000u64;

        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "alice", "Alice", "", "", &host_payload(10.0, false), t0);
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "bob", "Bob", "", "", &guest_payload("alice", 10.0), t0 + 1_000);
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "cara", "Cara", "", "", &guest_payload("alice", 10.0), t0 + 2_000);

        // Bob & Cara keep pulsing while Alice silently closes her tab (never sends /leave!)
        let t_mid = t0 + 15_000;
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, false, "bob", "Bob", "", "", &guest_payload("alice", 25.0), t_mid);
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, false, "cara", "Cara", "", "", &guest_payload("alice", 25.0), t_mid);

        // Past PARTY_MEMBER_TTL_MS (24s): Alice times out -> Bob is auto-promoted without freezing the room!
        let t_timeout = t0 + PARTY_MEMBER_TTL_MS + 1_000;
        let (peers, sync_out, ended_out, rh) = apply_party_join_or_pulse(
            &mut states, &mut clocks, &mut ended, false,
            "bob", "Bob", "", "", &guest_payload("alice", 35.0), t_timeout,
        );
        assert!(ended_out.is_none());
        assert_eq!(rh, "bob", "Bob should be auto-promoted when Alice times out");
        assert_eq!(peers.len(), 1);
        assert_eq!(peers[0].account_id, "cara");
        assert_eq!(sync_out.unwrap()["host_id"], "bob");
    }

    #[test]
    fn test_watch_party_2p_silent_host_timeout_notifies_survivor() {
        let mut states = HashMap::new();
        let mut clocks = HashMap::new();
        let mut ended = HashMap::new();
        let t0 = 4_000_000u64;

        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "alice", "Alice", "", "", &host_payload(40.0, false), t0);
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "bob", "Bob", "", "", &guest_payload("alice", 40.0), t0 + 1_000);
        // Bob pulses at +15s; Alice never pulses again
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, false, "bob", "Bob", "", "", &guest_payload("alice", 55.0), t0 + 15_000);

        // At +25s Alice expires -> Bob receives clean party_ended instead of being stuck in a ghost room for 5 minutes!
        let (peers, sync_out, ended_out, _) = apply_party_join_or_pulse(
            &mut states, &mut clocks, &mut ended, false,
            "bob", "Bob", "", "", &guest_payload("alice", 65.0), t0 + PARTY_MEMBER_TTL_MS + 1_000,
        );
        assert!(peers.is_empty());
        assert!(sync_out.is_none());
        assert_eq!(ended_out.as_deref(), Some("Alice"));
        assert!(clocks.is_empty());
    }

    #[test]
    fn test_watch_party_guest_pulse_does_not_mutate_clock_or_keep_dead_clock_alive() {
        let mut states = HashMap::new();
        let mut clocks = HashMap::new();
        let mut ended = HashMap::new();
        let t0 = 5_000_000u64;

        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "alice", "Alice", "", "", &host_payload(100.0, false), t0);
        let initial_clk_updated = clocks.get("room::alice").unwrap().updated_ms;

        // Guest pulses with malicious sync_cmd -> clock rev AND clock.updated_ms must remain untouched!
        let mut bad_guest = guest_payload("alice", 999.0);
        bad_guest["sync_cmd"] = serde_json::json!({ "kind": "seek", "time_secs": 999.0, "paused": true });
        apply_party_join_or_pulse(&mut states, &mut clocks, &mut ended, true, "bob", "Bob", "", "", &bad_guest, t0 + 5_000);
        let clk = clocks.get("room::alice").unwrap();
        assert_eq!(clk.rev, 1);
        assert_eq!(clk.anchor_time, 100.0);
        assert_eq!(clk.updated_ms, initial_clk_updated, "guest pulse must never bump clock updated_ms");
    }

    #[test]
    fn test_watch_party_stale_pulse_cannot_resurrect_ended_room() {
        let mut states = HashMap::new();
        let mut clocks = HashMap::new();
        let mut ended = HashMap::new();
        let t0 = 6_000_000u64;

        // Nobody is in any room; a stale browser tab fires /api/party/pulse referencing an old host
        let (peers, sync_out, ended_out, rh) = apply_party_join_or_pulse(
            &mut states, &mut clocks, &mut ended, false,
            "bob", "Bob", "", "", &guest_payload("alice", 50.0), t0,
        );
        assert!(peers.is_empty());
        assert!(sync_out.is_none());
        assert!(ended_out.is_some());
        assert!(rh.is_empty());
        assert!(states.is_empty(), "stale pulse must not re-insert zombie member");
    }
}
