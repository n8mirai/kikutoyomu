//! Sango Forge IDE Backend (`/api/forge/*`):
//! - Padlock-gated behind Sango's Engine PIN (`engine_unlocked` signed cookie OR `X-Sango-Engine-Pin` header; 403 when locked)
//! - `GET  /api/forge/state`    -> live Antigravity swarm inspector (`swarm.json`, `members.json`, `plan.json`, `board.jsonl`,
//!                                 transcript tails, `@mention` arcs) + merged Human Feedback/Bug-Flag triage + Swarmandeer inbox
//! - `GET  /api/forge/feedback` -> merged `data/feedback.json` + `data/eval/jp_flags.jsonl` (+ `data/jp_flags.jsonl`) with triage state
//! - `POST /api/forge/prompt`   -> 1:1 Swarmandeer Prompt Tunnel (atomic `data/forge_inbox.jsonl` + auto-triage + background dispatch)
//! - `POST /api/forge/triage`   -> atomic triage state update (`open` | `dispatched` | `resolved`) in `data/forge_triage.json`

use super::*;

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

const MAX_BOARD_LINES: usize = 60;
const MAX_BOARD_TAIL_BYTES: u64 = 256 * 1024;
const MAX_TRANSCRIPT_TAIL_BYTES: u64 = 16 * 1024;
const MAX_INBOX_ITEMS: usize = 80;

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/forge" || path_only.starts_with("/api/forge/")
}

// ================= PADLOCK SECURITY GATE =================

/// Pure PIN/cookie authorization helper (never leaks secrets; used by all `/api/forge/*` routes & unit tests).
pub fn check_forge_pin_authorized(engine_unlocked: bool, header_pin: Option<&str>) -> bool {
    engine_unlocked || header_pin.is_some_and(|pin| {
        engine_pin_matches(pin, std::env::var("SANGO_ENGINE_PIN").ok().as_deref())
    })
}

fn is_forge_request_authorized(req: &Request, engine_unlocked: bool) -> bool {
    let header_pin = req.headers().iter().find_map(|h| {
        if h.field.as_str().as_str().eq_ignore_ascii_case("x-sango-engine-pin") {
            Some(h.value.as_str())
        } else {
            None
        }
    });
    check_forge_pin_authorized(engine_unlocked, header_pin)
}

// ================= DATA MODELS =================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgeGoal {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub line: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgeThread {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default)]
    pub tasks: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgeSwarmSummary {
    pub found: bool,
    pub swarm_id: String,
    pub title: String,
    pub created_at: String,
    pub board_head: u64,
    pub goal: ForgeGoal,
    pub threads: Vec<ForgeThread>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeMemberPost {
    pub seq: u64,
    pub time: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeMember {
    pub name: String,
    pub role: String,
    pub state: String,
    pub killed: bool,
    pub model: String,
    pub workspace_mode: String,
    pub conversation_id: String,
    pub task: String,
    pub focus: String,
    pub last_tool: String,
    pub last_tool_summary: String,
    pub last_activity: String,
    pub last_post_seq: u64,
    pub last_post_preview: String,
    pub recent_posts: Vec<ForgeMemberPost>,
    pub screenshots: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeBoardMessage {
    pub seq: u64,
    pub agent: String,
    pub time: String,
    pub text: String,
    pub mentions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ForgeMentionArc {
    pub seq: u64,
    pub from: String,
    pub to: String,
    pub time: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgeTriageRecord {
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgeFeedbackCounts {
    pub open: usize,
    pub dispatched: usize,
    pub resolved: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeFeedbackItem {
    pub id: String,
    pub source: String,
    pub category: String,
    pub status: String,
    pub reporter: String,
    pub created_at: String,
    pub ts_ms: u64,
    pub title: String,
    pub text: String,
    pub page: String,
    pub word: String,
    pub surface: String,
    pub lemma: String,
    pub reading: String,
    pub sentence: String,
    pub anime_id: String,
    pub ep_id: String,
    pub triage_note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgePromptContext {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub ref_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeInboxEntry {
    pub id: String,
    pub ts_ms: u64,
    pub author: String,
    pub mode: String,
    pub text: String,
    pub context: Option<ForgePromptContext>,
    pub status: String,
    pub dispatch_mode: String,
    pub conversation_id: String,
    pub reply_preview: String,
}

// ================= LOCKS & PATH HELPERS =================

fn forge_triage_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn forge_inbox_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn next_forge_seq() -> u64 {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

fn antigravity_brain_root() -> Option<PathBuf> {
    if let Ok(app_data) = std::env::var("ANTIGRAVITY_APP_DATA_DIR") {
        let p = PathBuf::from(app_data.trim()).join("brain");
        if p.is_dir() {
            return Some(p);
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let p = PathBuf::from(home.trim())
            .join(".gemini")
            .join("antigravity")
            .join("brain");
        if p.is_dir() {
            return Some(p);
        }
    }
    None
}

fn file_mtime_nanos(path: &Path) -> u128 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_string();
    }
    let mut out: String = trimmed.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

fn read_tail_lines(path: &Path, max_bytes: u64) -> Vec<String> {
    let Ok(mut f) = File::open(path) else {
        return Vec::new();
    };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    if len == 0 {
        return Vec::new();
    }
    let start = len.saturating_sub(max_bytes);
    if start > 0 && f.seek(SeekFrom::Start(start)).is_err() {
        return Vec::new();
    }
    let mut buf = Vec::new();
    if f.read_to_end(&mut buf).is_err() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&buf);
    let mut lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    // Drop possibly truncated first line when seeking mid-file
    if start > 0 && !lines.is_empty() {
        lines.remove(0);
    }
    lines
}

// ================= SWARM & TRANSCRIPT INSPECTOR =================

fn find_latest_swarm_dir(brain_root: &Path) -> Option<(String, PathBuf)> {
    let entries = fs::read_dir(brain_root).ok()?;
    let mut best: Option<(u128, String, PathBuf)> = None;
    for ent in entries.flatten() {
        let p = ent.path();
        if !p.is_dir() {
            continue;
        }
        let swarm_dir = p.join(".system_generated").join("swarm");
        if !swarm_dir.is_dir() {
            continue;
        }
        let board_mt = file_mtime_nanos(&swarm_dir.join("board.jsonl"));
        let members_mt = file_mtime_nanos(&swarm_dir.join("members.json"));
        let mt = board_mt.max(members_mt);
        if mt == 0 {
            continue;
        }
        let conv_id = ent.file_name().to_string_lossy().to_string();
        if best.as_ref().map(|b| mt > b.0).unwrap_or(true) {
            best = Some((mt, conv_id, swarm_dir));
        }
    }
    best.map(|(_, id, dir)| (id, dir))
}

#[derive(Debug, Default)]
struct TranscriptActivity {
    focus: String,
    last_tool: String,
    last_tool_summary: String,
    last_activity: String,
}

fn unquote_maybe_json_str(val: &serde_json::Value) -> String {
    let Some(s) = val.as_str() else {
        return String::new();
    };
    let trimmed = s.trim();
    if trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2 {
        if let Ok(unq) = serde_json::from_str::<String>(trimmed) {
            return unq.trim().to_string();
        }
    }
    trimmed.to_string()
}

fn read_transcript_tail_activity(brain_root: &Path, conv_id: &str) -> TranscriptActivity {
    let mut act = TranscriptActivity::default();
    if conv_id.is_empty()
        || conv_id.contains("..")
        || conv_id.contains('/')
        || conv_id.contains('\\')
    {
        return act;
    }
    let tr_path = brain_root
        .join(conv_id)
        .join(".system_generated")
        .join("logs")
        .join("transcript.jsonl");
    if !tr_path.is_file() {
        return act;
    }
    let lines = read_tail_lines(&tr_path, MAX_TRANSCRIPT_TAIL_BYTES);
    for line in lines.iter().rev() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        if act.last_activity.is_empty() {
            if let Some(ts) = v.get("created_at").and_then(|x| x.as_str()) {
                act.last_activity = ts.to_string();
            }
        }
        if let Some(calls) = v.get("tool_calls").and_then(|x| x.as_array()) {
            for tc in calls.iter().rev() {
                let name = tc.get("name").and_then(|x| x.as_str()).unwrap_or("").trim();
                if name.is_empty() {
                    continue;
                }
                let args = tc.get("args");
                if name == "update_focus" && act.focus.is_empty() {
                    if let Some(f) = args.and_then(|a| a.get("focus")) {
                        let clean = unquote_maybe_json_str(f);
                        if !clean.is_empty() {
                            act.focus = truncate_chars(&clean, 96);
                        }
                    }
                    continue;
                }
                if act.last_tool.is_empty() {
                    act.last_tool = name.to_string();
                    let summary = args
                        .and_then(|a| {
                            a.get("toolSummary")
                                .or_else(|| a.get("focus"))
                                .or_else(|| a.get("Description"))
                                .or_else(|| a.get("Path"))
                        })
                        .map(unquote_maybe_json_str)
                        .unwrap_or_default();
                    let clean_summary = if summary.contains('/') && !summary.contains(' ') {
                        Path::new(&summary)
                            .file_name()
                            .and_then(|f| f.to_str())
                            .unwrap_or(&summary)
                            .to_string()
                    } else {
                        summary
                    };
                    act.last_tool_summary = truncate_chars(&clean_summary, 96);
                }
            }
        }
        if !act.focus.is_empty() && !act.last_tool.is_empty() && !act.last_activity.is_empty() {
            break;
        }
    }
    act
}

/// Extracts unique `@mention` targets from a swarm board post against known roster names.
pub fn parse_board_mentions(
    text: &str,
    from: &str,
    known_names: &HashSet<String>,
    active_names: &[String],
) -> Vec<String> {
    let mut targets: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let bytes = text.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'@' {
            // Avoid matching email addresses like `user@example.com`
            let preceded_by_ident = i > 0
                && (bytes[i - 1].is_ascii_alphanumeric()
                    || bytes[i - 1] == b'_'
                    || bytes[i - 1] == b'.');
            if !preceded_by_ident {
                let start = i + 1;
                let mut end = start;
                while end < bytes.len()
                    && (bytes[end].is_ascii_alphanumeric()
                        || bytes[end] == b'-'
                        || bytes[end] == b'_')
                {
                    end += 1;
                }
                if end > start {
                    let tok = text[start..end].to_ascii_lowercase();
                    if tok == "all" {
                        for peer in active_names {
                            if peer != from && seen.insert(peer.clone()) {
                                targets.push(peer.clone());
                            }
                        }
                    } else if tok != from && known_names.contains(&tok) && seen.insert(tok.clone())
                    {
                        targets.push(tok);
                    }
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }
    targets
}

fn extract_screenshots_from_text(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("Screenshot:") {
            let clean = rest.trim();
            if !clean.is_empty() {
                // Keep basename + caption if present; never expose full sensitive paths unnecessarily
                let (raw_path, caption) = clean
                    .split_once('|')
                    .map(|(a, b)| (a.trim(), b.trim()))
                    .unwrap_or((clean, ""));
                let fname = Path::new(raw_path)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(raw_path);
                let label = if caption.is_empty() {
                    fname.to_string()
                } else {
                    format!("{} — {}", fname, caption)
                };
                out.push(truncate_chars(&label, 120));
            }
        }
    }
    out
}

fn inspect_swarm_from_brain_root(
    brain_root: &Path,
) -> (
    ForgeSwarmSummary,
    Vec<ForgeMember>,
    Vec<ForgeBoardMessage>,
    Vec<ForgeMentionArc>,
) {
    let Some((folder_id, swarm_dir)) = find_latest_swarm_dir(brain_root) else {
        return (ForgeSwarmSummary::default(), Vec::new(), Vec::new(), Vec::new());
    };

    // 1. swarm.json
    let swarm_json: serde_json::Value = fs::read_to_string(swarm_dir.join("swarm.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::Value::Null);
    let swarm_id = swarm_json
        .get("swarm_id")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(&folder_id)
        .to_string();
    let created_at = swarm_json
        .get("created_at")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();

    // 2. plan.json
    let plan_json: serde_json::Value = fs::read_to_string(swarm_dir.join("plan.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::Value::Null);
    let goal = ForgeGoal {
        title: plan_json
            .pointer("/goal/title")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        line: plan_json
            .pointer("/goal/line")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
    };
    let mut plan_tasks: HashMap<String, String> = HashMap::new();
    if let Some(obj) = plan_json.get("tasks").and_then(|x| x.as_object()) {
        for (k, v) in obj {
            if let Some(s) = v.as_str() {
                plan_tasks.insert(k.to_ascii_lowercase(), s.to_string());
            }
        }
    }
    let threads: Vec<ForgeThread> = plan_json
        .get("threads")
        .and_then(|x| serde_json::from_value(x.clone()).ok())
        .unwrap_or_default();

    // 3. members.json
    let members_json: serde_json::Value = fs::read_to_string(swarm_dir.join("members.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::Value::Null);
    let title = members_json
        .get("title")
        .and_then(|x| x.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if !goal.title.is_empty() {
                &goal.title
            } else {
                "Sango Swarm"
            }
        })
        .to_string();

    let mut members: Vec<ForgeMember> = Vec::new();
    let mut known_names: HashSet<String> = HashSet::new();
    known_names.insert("coordinator".to_string());

    if let Some(map) = members_json.get("members").and_then(|x| x.as_object()) {
        for (name, mv) in map {
            let lname = name.to_ascii_lowercase();
            known_names.insert(lname.clone());
            let killed = mv.get("killed").and_then(|x| x.as_bool()).unwrap_or(false);
            let phase = mv
                .get("phase")
                .and_then(|x| x.as_str())
                .or_else(|| mv.get("desired_state").and_then(|x| x.as_str()))
                .unwrap_or("");
            let wake_mode = mv.get("wake_mode").and_then(|x| x.as_str()).unwrap_or("");
            let state = if killed || phase.eq_ignore_ascii_case("killed") {
                "killed"
            } else if phase.eq_ignore_ascii_case("working")
                || wake_mode.eq_ignore_ascii_case("working")
            {
                "working"
            } else if phase.eq_ignore_ascii_case("stopped") {
                "stopped"
            } else {
                "waiting"
            }
            .to_string();
            let role = mv
                .get("role")
                .and_then(|x| x.as_str())
                .unwrap_or("worker")
                .to_string();
            let model = mv
                .get("applied_model")
                .or_else(|| mv.get("model"))
                .or_else(|| mv.get("desired_model"))
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let workspace_mode = mv
                .get("workspace_mode")
                .and_then(|x| x.as_str())
                .unwrap_or("inherit")
                .to_string();
            let conversation_id = mv
                .get("conversation_id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .to_string();
            let task = plan_tasks.get(&lname).cloned().unwrap_or_default();

            // Read transcript tail for active (non-killed) members to stay blazingly fast
            let act = if !killed {
                read_transcript_tail_activity(brain_root, &conversation_id)
            } else {
                TranscriptActivity::default()
            };

            members.push(ForgeMember {
                name: lname,
                role,
                state,
                killed,
                model,
                workspace_mode,
                conversation_id,
                task,
                focus: act.focus,
                last_tool: act.last_tool,
                last_tool_summary: act.last_tool_summary,
                last_activity: act.last_activity,
                last_post_seq: 0,
                last_post_preview: String::new(),
                recent_posts: Vec::new(),
                screenshots: Vec::new(),
            });
        }
    }

    // Ensure `coordinator` cube exists so `@coordinator` arcs resolve cleanly
    if !members.iter().any(|m| m.name == "coordinator") {
        let any_working = members.iter().any(|m| m.state == "working");
        let coord_act = read_transcript_tail_activity(brain_root, &swarm_id);
        let coord_task = if !goal.line.is_empty() {
            goal.line.clone()
        } else {
            "Swarmandeer coordinator".to_string()
        };
        members.push(ForgeMember {
            name: "coordinator".to_string(),
            role: "coordinator".to_string(),
            state: if any_working {
                "working".to_string()
            } else {
                "waiting".to_string()
            },
            killed: false,
            model: String::new(),
            workspace_mode: "inherit".to_string(),
            conversation_id: swarm_id.clone(),
            task: coord_task,
            focus: coord_act.focus,
            last_tool: coord_act.last_tool,
            last_tool_summary: coord_act.last_tool_summary,
            last_activity: coord_act.last_activity,
            last_post_seq: 0,
            last_post_preview: String::new(),
            recent_posts: Vec::new(),
            screenshots: Vec::new(),
        });
    }

    let active_names: Vec<String> = members
        .iter()
        .filter(|m| !m.killed)
        .map(|m| m.name.clone())
        .collect();

    // 4. board.jsonl (last 60 messages + @mention arcs + per-member recent posts)
    let raw_board_lines = read_tail_lines(&swarm_dir.join("board.jsonl"), MAX_BOARD_TAIL_BYTES);
    let mut all_msgs: Vec<ForgeBoardMessage> = Vec::new();
    let mut board_head = 0u64;
    for line in raw_board_lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        let seq = v.get("seq").and_then(|x| x.as_u64()).unwrap_or(0);
        if seq > board_head {
            board_head = seq;
        }
        let agent = v
            .get("agent")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let time = v
            .get("time")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let text = v
            .get("text")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        if agent.is_empty() && text.is_empty() {
            continue;
        }
        let mentions = parse_board_mentions(&text, &agent, &known_names, &active_names);
        all_msgs.push(ForgeBoardMessage {
            seq,
            agent,
            time,
            text,
            mentions,
        });
    }

    let keep_from = all_msgs.len().saturating_sub(MAX_BOARD_LINES);
    let board: Vec<ForgeBoardMessage> = all_msgs.into_iter().skip(keep_from).collect();

    // Attach recent posts + screenshots to each member
    let mut member_idx: HashMap<String, usize> = HashMap::new();
    for (idx, m) in members.iter().enumerate() {
        member_idx.insert(m.name.clone(), idx);
    }
    for msg in &board {
        if let Some(&idx) = member_idx.get(&msg.agent) {
            let m = &mut members[idx];
            m.last_post_seq = msg.seq;
            m.last_post_preview = truncate_chars(&msg.text, 140);
            m.recent_posts.push(ForgeMemberPost {
                seq: msg.seq,
                time: msg.time.clone(),
                text: truncate_chars(&msg.text, 600),
            });
            if m.recent_posts.len() > 8 {
                m.recent_posts.remove(0);
            }
            for sc in extract_screenshots_from_text(&msg.text) {
                if !m.screenshots.contains(&sc) {
                    m.screenshots.push(sc);
                }
            }
        }
    }

    // Build recent @mention arcs (up to last 40 edges from recent board messages)
    let mut arcs: Vec<ForgeMentionArc> = Vec::new();
    for msg in board.iter().rev().take(30).rev() {
        for to in &msg.mentions {
            arcs.push(ForgeMentionArc {
                seq: msg.seq,
                from: msg.agent.clone(),
                to: to.clone(),
                time: msg.time.clone(),
                text: truncate_chars(&msg.text, 120),
            });
        }
    }
    if arcs.len() > 40 {
        let drop_n = arcs.len() - 40;
        arcs.drain(0..drop_n);
    }

    // Sort members cleanly: coordinator -> working -> waiting -> stopped -> killed -> alpha
    members.sort_by(|a, b| {
        let rank = |m: &ForgeMember| -> u8 {
            if m.name == "coordinator" {
                0
            } else {
                match m.state.as_str() {
                    "working" => 1,
                    "waiting" => 2,
                    "stopped" => 3,
                    _ => 4,
                }
            }
        };
        rank(a).cmp(&rank(b)).then_with(|| a.name.cmp(&b.name))
    });

    let summary = ForgeSwarmSummary {
        found: true,
        swarm_id,
        title,
        created_at,
        board_head,
        goal,
        threads,
    };
    (summary, members, board, arcs)
}

// ================= HUMAN FEEDBACK & JP_FLAGS TRIAGE =================

fn triage_path(app_root: &Path) -> PathBuf {
    app_root.join("data").join("forge_triage.json")
}

fn inbox_path(app_root: &Path) -> PathBuf {
    app_root.join("data").join("forge_inbox.jsonl")
}

pub fn normalize_triage_status(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "open" => Some("open"),
        "dispatched" => Some("dispatched"),
        "resolved" => Some("resolved"),
        _ => None,
    }
}

fn load_triage_map(app_root: &Path) -> HashMap<String, ForgeTriageRecord> {
    let path = triage_path(app_root);
    crate::vocab::load_json_checked::<HashMap<String, ForgeTriageRecord>>(&path)
        .ok()
        .flatten()
        .unwrap_or_default()
}

pub fn update_triage_status(
    app_root: &Path,
    id: &str,
    raw_status: &str,
    note: Option<&str>,
    now_ms: u64,
) -> Result<ForgeTriageRecord, String> {
    let status = normalize_triage_status(raw_status)
        .ok_or_else(|| "Invalid status (expected 'open', 'dispatched', or 'resolved')".to_string())?;
    let clean_id = id.trim();
    if clean_id.is_empty() {
        return Err("Missing triage item id".to_string());
    }
    let _guard = forge_triage_lock().lock().unwrap_or_else(|e| e.into_inner());
    let path = triage_path(app_root);
    let mut map = crate::vocab::load_json_checked::<HashMap<String, ForgeTriageRecord>>(&path)
        .map_err(|e| format!("Corrupt forge triage store: {}", e))?
        .unwrap_or_default();
    let prev_note = map
        .get(clean_id)
        .map(|r| r.note.clone())
        .unwrap_or_default();
    let rec = ForgeTriageRecord {
        status: status.to_string(),
        note: note
            .map(|n| truncate_chars(n, 400))
            .unwrap_or(prev_note),
        updated_at_ms: now_ms,
    };
    map.insert(clean_id.to_string(), rec.clone());
    crate::vocab::save_json_with_backup(&path, &map)
        .map_err(|e| format!("Failed saving forge triage store: {}", e))?;

    // Keep in-app `data/feedback.json` `resolved` flag in sync when toggling `fb-*` items
    if clean_id.starts_with("fb-") && (status == "resolved" || status == "open") {
        let fb_path = app_root.join("data").join("feedback.json");
        if let Ok(Some(mut items)) =
            crate::vocab::load_json_checked::<Vec<serde_json::Value>>(&fb_path)
        {
            let mut changed = false;
            for it in &mut items {
                if it.get("id").and_then(|x| x.as_str()) == Some(clean_id) {
                    it["resolved"] = serde_json::Value::Bool(status == "resolved");
                    changed = true;
                }
            }
            if changed {
                let _ = crate::vocab::save_json_with_backup(&fb_path, &items);
            }
        }
    }

    Ok(rec)
}

fn stable_flag_id(ts: u64, word: &str, surface: &str, sentence: &str, user: &str) -> String {
    let sig = format!("{}|{}|{}|{}|{}", ts, word, surface, sentence, user);
    let h = fnv1a_hash64(&sig);
    format!("flag-{}-{:08x}", ts, (h & 0xffff_ffff) as u32)
}

fn parse_rfc3339_rough_ms(s: &str) -> u64 {
    // Handles `fb-<millis>` or ISO strings cleanly without extra crate deps
    if let Some(rest) = s.strip_prefix("fb-") {
        if let Ok(ms) = rest.parse::<u64>() {
            return ms;
        }
    }
    0
}

pub fn load_merged_feedback(app_root: &Path) -> (Vec<ForgeFeedbackItem>, ForgeFeedbackCounts) {
    let triage = load_triage_map(app_root);
    let mut items: Vec<ForgeFeedbackItem> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();

    // 1. In-app user/peer feedback (`data/feedback.json`)
    let fb_path = app_root.join("data").join("feedback.json");
    if let Ok(raw) = fs::read_to_string(&fb_path) {
        if let Ok(arr) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
            for (idx, v) in arr.into_iter().enumerate() {
                let id = v
                    .get("id")
                    .and_then(|x| x.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| s.trim().to_string())
                    .unwrap_or_else(|| format!("fb-idx-{}", idx + 1));
                if !seen_ids.insert(id.clone()) {
                    continue;
                }
                let resolved_raw = v.get("resolved").and_then(|x| x.as_bool()).unwrap_or(false);
                let (status, triage_note) = match triage.get(&id) {
                    Some(tr) if !tr.status.is_empty() => (tr.status.clone(), tr.note.clone()),
                    _ => (
                        if resolved_raw { "resolved" } else { "open" }.to_string(),
                        String::new(),
                    ),
                };
                let text = v
                    .get("text")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let category = v
                    .get("category")
                    .and_then(|x| x.as_str())
                    .unwrap_or("bug")
                    .to_string();
                let reporter = v
                    .get("author_name")
                    .or_else(|| v.get("username"))
                    .or_else(|| v.get("account_id"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("user")
                    .to_string();
                let created_at = v
                    .get("created_at")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let page = v
                    .get("page")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let ts_ms = parse_rfc3339_rough_ms(&id);
                let title = truncate_chars(&text, 72);

                items.push(ForgeFeedbackItem {
                    id,
                    source: "feedback".to_string(),
                    category,
                    status,
                    reporter,
                    created_at,
                    ts_ms,
                    title,
                    text,
                    page,
                    word: String::new(),
                    surface: String::new(),
                    lemma: String::new(),
                    reading: String::new(),
                    sentence: String::new(),
                    anime_id: String::new(),
                    ep_id: String::new(),
                    triage_note,
                });
            }
        }
    }

    // 2. Dictionary parser bug flags (`data/eval/jp_flags.jsonl` + legacy/direct `data/jp_flags.jsonl`)
    let flag_paths = [
        app_root.join("data").join("eval").join("jp_flags.jsonl"),
        app_root.join("data").join("jp_flags.jsonl"),
    ];
    for fpath in flag_paths {
        let Ok(raw) = fs::read_to_string(&fpath) else {
            continue;
        };
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                continue;
            };
            let ts = v.get("ts").and_then(|x| x.as_u64()).unwrap_or(0);
            let user = v
                .get("user")
                .or_else(|| v.get("reporter"))
                .and_then(|x| x.as_str())
                .unwrap_or("user")
                .to_string();
            let category = v
                .get("category")
                .and_then(|x| x.as_str())
                .unwrap_or("parser")
                .to_string();
            let surface = v
                .get("surface")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let word = v
                .get("word")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let lemma = v
                .get("lemma")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let reading = v
                .get("reading")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let sentence = v
                .get("sentence")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let anime_id = v
                .get("anime_id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let ep_id = v
                .get("ep_id")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let note = v
                .get("note")
                .and_then(|x| x.as_str())
                .unwrap_or("")
                .trim()
                .to_string();

            let id = v
                .get("id")
                .and_then(|x| x.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| stable_flag_id(ts, &word, &surface, &sentence, &user));
            if !seen_ids.insert(id.clone()) {
                continue;
            }

            let (status, triage_note) = match triage.get(&id) {
                Some(tr) if !tr.status.is_empty() => (tr.status.clone(), tr.note.clone()),
                _ => ("open".to_string(), String::new()),
            };
            let head = if !word.is_empty() {
                word.clone()
            } else if !surface.is_empty() {
                surface.clone()
            } else {
                truncate_chars(&sentence, 36)
            };
            let title = if !reading.is_empty() && reading != head {
                format!("{} ({})", head, reading)
            } else {
                head
            };
            let text = if !note.is_empty() {
                note
            } else if !sentence.is_empty() {
                sentence.clone()
            } else {
                title.clone()
            };
            let ts_ms = if ts > 1_000_000_000_000 {
                ts
            } else {
                ts.saturating_mul(1000)
            };

            items.push(ForgeFeedbackItem {
                id,
                source: "jp_flag".to_string(),
                category,
                status,
                reporter: user,
                created_at: String::new(),
                ts_ms,
                title,
                text,
                page: if !anime_id.is_empty() {
                    format!("{}/{}", anime_id, ep_id)
                } else {
                    "dict".to_string()
                },
                word,
                surface,
                lemma,
                reading,
                sentence,
                anime_id,
                ep_id,
                triage_note,
            });
        }
    }

    // Sort: open -> dispatched -> resolved, newest first inside each bucket
    let status_rank = |s: &str| -> u8 {
        match s {
            "open" => 0,
            "dispatched" => 1,
            _ => 2,
        }
    };
    items.sort_by(|a, b| {
        status_rank(&a.status)
            .cmp(&status_rank(&b.status))
            .then_with(|| b.ts_ms.cmp(&a.ts_ms))
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| a.id.cmp(&b.id))
    });

    let mut counts = ForgeFeedbackCounts {
        open: 0,
        dispatched: 0,
        resolved: 0,
        total: items.len(),
    };
    for it in &items {
        match it.status.as_str() {
            "open" => counts.open += 1,
            "dispatched" => counts.dispatched += 1,
            _ => counts.resolved += 1,
        }
    }
    (items, counts)
}

// ================= SWARMANDEER INBOX & SANCTIONED DISPATCH =================

pub fn load_forge_inbox(app_root: &Path) -> Vec<ForgeInboxEntry> {
    let path = inbox_path(app_root);
    let Ok(f) = File::open(&path) else {
        return Vec::new();
    };
    let reader = BufReader::new(f);
    let mut entries: Vec<ForgeInboxEntry> = Vec::new();
    for line in reader.lines().map_while(Result::ok) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(entry) = serde_json::from_str::<ForgeInboxEntry>(trimmed) {
            entries.push(entry);
        }
    }
    if entries.len() > MAX_INBOX_ITEMS {
        let drop_n = entries.len() - MAX_INBOX_ITEMS;
        entries.drain(0..drop_n);
    }
    entries
}

fn write_inbox_atomic(app_root: &Path, entries: &[ForgeInboxEntry]) -> Result<(), String> {
    let path = inbox_path(app_root);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating inbox dir: {}", e))?;
    }
    let mut buf = String::new();
    for e in entries {
        let line = serde_json::to_string(e).map_err(|err| format!("Inbox JSON error: {}", err))?;
        buf.push_str(&line);
        buf.push('\n');
    }
    let tmp = path.with_extension(format!(
        "jsonl.tmp.{}.{}",
        std::process::id(),
        next_forge_seq()
    ));
    {
        let mut f = File::create(&tmp).map_err(|e| format!("Failed creating inbox tmp: {}", e))?;
        f.write_all(buf.as_bytes())
            .map_err(|e| format!("Failed writing inbox tmp: {}", e))?;
        let _ = f.sync_all();
    }
    fs::rename(&tmp, &path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Failed committing inbox file: {}", e)
    })?;
    Ok(())
}

pub fn append_forge_inbox_entry(app_root: &Path, entry: &ForgeInboxEntry) -> Result<(), String> {
    let _guard = forge_inbox_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut entries = load_forge_inbox(app_root);
    entries.push(entry.clone());
    if entries.len() > MAX_INBOX_ITEMS * 2 {
        let drop_n = entries.len() - MAX_INBOX_ITEMS * 2;
        entries.drain(0..drop_n);
    }
    write_inbox_atomic(app_root, &entries)
}

fn update_forge_inbox_entry(
    app_root: &Path,
    entry_id: &str,
    status: &str,
    dispatch_mode: &str,
    conversation_id: Option<&str>,
    reply_preview: Option<&str>,
) {
    let _guard = forge_inbox_lock().lock().unwrap_or_else(|e| e.into_inner());
    let mut entries = load_forge_inbox(app_root);
    let mut updated = false;
    for e in &mut entries {
        if e.id == entry_id {
            e.status = status.to_string();
            e.dispatch_mode = dispatch_mode.to_string();
            if let Some(cid) = conversation_id {
                if !cid.is_empty() {
                    e.conversation_id = cid.to_string();
                }
            }
            if let Some(rp) = reply_preview {
                if !rp.is_empty() {
                    e.reply_preview = truncate_chars(rp, 280);
                }
            }
            updated = true;
            break;
        }
    }
    if updated {
        let _ = write_inbox_atomic(app_root, &entries);
    }
}

fn find_agy_binary() -> Option<PathBuf> {
    if let Ok(home) = std::env::var("HOME") {
        let local_bin = PathBuf::from(home.trim()).join(".local/bin/agy");
        if local_bin.is_file() {
            return Some(local_bin);
        }
    }
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let cand = dir.join("agy");
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

fn detect_dispatch_available() -> &'static str {
    let has_ls = std::env::var("ANTIGRAVITY_LS_ADDRESS")
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
        && std::env::var("ANTIGRAVITY_CSRF_TOKEN")
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
    if has_ls {
        "conversation_service"
    } else if find_agy_binary().is_some() {
        "agy_cli"
    } else {
        "inbox_queue"
    }
}

fn format_dispatch_prompt(text: &str, ctx: Option<&ForgePromptContext>, mode: &str) -> String {
    let mut out = String::new();
    if mode == "swarm" {
        out.push_str("[Sango Forge -> Swarmandeer]\n");
    } else {
        out.push_str("[Sango Forge -> Direct]\n");
    }
    if let Some(c) = ctx {
        if !c.kind.is_empty() || !c.title.is_empty() || !c.detail.is_empty() {
            out.push_str(&format!(
                "Context ({}{}): {}\n",
                if c.kind.is_empty() { "item" } else { &c.kind },
                if c.ref_id.is_empty() {
                    String::new()
                } else {
                    format!(" #{}", c.ref_id)
                },
                c.title
            ));
            if !c.detail.is_empty() {
                out.push_str(&format!("Detail: {}\n", c.detail));
            }
        }
    }
    out.push_str(text);
    out
}

fn dispatch_via_conversation_service(
    ls_addr: &str,
    csrf_token: &str,
    title: &str,
    prompt_text: &str,
) -> Result<(String, String), String> {
    let mut payload = serde_json::json!({
        "title": truncate_chars(title, 72),
        "tags": ["sango-forge"],
        "prompt": [{ "text": prompt_text }],
    });
    if let Ok(proj) = std::env::var("ANTIGRAVITY_PROJECT_ID") {
        let p = proj.trim();
        if !p.is_empty() {
            payload["projectId"] = serde_json::Value::String(p.to_string());
        }
    }
    let body = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    let addr = ls_addr
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/');
    let sock_addr = addr
        .to_socket_addrs()
        .map_err(|e| format!("Resolve error: {}", e))?
        .next()
        .ok_or_else(|| "No address resolved".to_string())?;
    let mut stream =
        TcpStream::connect_timeout(&sock_addr, Duration::from_secs(4)).map_err(|e| e.to_string())?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let req_str = format!(
        "POST /product.v1.ConversationService/CreateConversation HTTP/1.1\r\n\
         Host: {}\r\n\
         Content-Type: application/json\r\n\
         Connect-Protocol-Version: 1\r\n\
         x-antigravity-csrf-token: {}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{}",
        addr,
        csrf_token.trim(),
        body.len(),
        body
    );
    stream
        .write_all(req_str.as_bytes())
        .map_err(|e| e.to_string())?;

    let mut resp = String::new();
    stream
        .read_to_string(&mut resp)
        .map_err(|e| e.to_string())?;
    let (head, resp_body) = resp.split_once("\r\n\r\n").unwrap_or((&resp, ""));
    let status_code = head
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(500);
    if !(200..300).contains(&status_code) {
        return Err(format!("ConversationService HTTP {}", status_code));
    }
    let parsed: serde_json::Value =
        serde_json::from_str(resp_body.trim()).unwrap_or(serde_json::Value::Null);
    let conv_id = parsed
        .pointer("/conversation/id")
        .or_else(|| parsed.pointer("/conversation/conversationId"))
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    Ok((conv_id, "Dispatched to Antigravity ConversationService".to_string()))
}

fn dispatch_via_agy_cli(app_root: &Path, agy_bin: &Path, prompt_text: &str) -> Result<(String, String), String> {
    let out = Command::new(agy_bin)
        .arg("--print")
        .arg("--output-format")
        .arg("json")
        .arg("--print-timeout")
        .arg("90s")
        .arg(prompt_text)
        .current_dir(app_root)
        .output()
        .map_err(|e| format!("agy spawn failed: {}", e))?;
    if !out.status.success() {
        return Err(format!("agy exited {}", out.status));
    }
    let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&stdout) {
        let conv_id = v
            .get("conversation_id")
            .or_else(|| v.get("conversationId"))
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string();
        let reply = v
            .get("result")
            .or_else(|| v.get("text"))
            .or_else(|| v.get("response"))
            .and_then(|x| x.as_str())
            .unwrap_or(&stdout)
            .to_string();
        Ok((conv_id, truncate_chars(&reply, 280)))
    } else {
        Ok((String::new(), truncate_chars(&stdout, 280)))
    }
}

fn spawn_forge_dispatch(
    app_root: PathBuf,
    entry_id: String,
    title: String,
    prompt_text: String,
    dispatch_mode: String,
) {
    thread::spawn(move || {
        if dispatch_mode == "conversation_service" {
            let ls = std::env::var("ANTIGRAVITY_LS_ADDRESS").unwrap_or_default();
            let csrf = std::env::var("ANTIGRAVITY_CSRF_TOKEN").unwrap_or_default();
            if !ls.trim().is_empty() && !csrf.trim().is_empty() {
                match dispatch_via_conversation_service(&ls, &csrf, &title, &prompt_text) {
                    Ok((cid, preview)) => {
                        update_forge_inbox_entry(
                            &app_root,
                            &entry_id,
                            "dispatched",
                            "conversation_service",
                            Some(&cid),
                            Some(&preview),
                        );
                        return;
                    }
                    Err(_) => {
                        // Fall through cleanly to agy CLI or inbox queue
                    }
                }
            }
        }

        if let Some(agy_bin) = find_agy_binary() {
            if dispatch_mode == "agy_cli" || dispatch_mode == "conversation_service" {
                match dispatch_via_agy_cli(&app_root, &agy_bin, &prompt_text) {
                    Ok((cid, preview)) => {
                        update_forge_inbox_entry(
                            &app_root,
                            &entry_id,
                            "replied",
                            "agy_cli",
                            Some(&cid),
                            Some(&preview),
                        );
                        return;
                    }
                    Err(_) => {
                        // Fall through cleanly to queued_for_swarmandeer
                    }
                }
            }
        }

        update_forge_inbox_entry(
            &app_root,
            &entry_id,
            "queued_for_swarmandeer",
            "queued_for_swarmandeer",
            None,
            Some("Queued cleanly in data/forge_inbox.jsonl for Swarmandeer"),
        );
    });
}

// ================= REQUEST HANDLER =================

#[derive(Deserialize)]
struct ForgePromptReq {
    #[serde(default)]
    text: String,
    #[serde(default)]
    context: Option<ForgePromptContext>,
    #[serde(default)]
    mode: String,
}

#[derive(Deserialize)]
struct ForgeTriageReq {
    #[serde(default)]
    id: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    note: Option<String>,
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    engine_unlocked: bool,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // STRICT PADLOCK SECURITY GATE ON ALL /api/forge/* ROUTES
    if !is_forge_request_authorized(&req, engine_unlocked) {
        respond_json(
            req,
            403,
            &serde_json::json!({
                "ok": false,
                "error": "Engine PIN required",
                "engine_locked": true,
            }),
        );
        return;
    }

    let app_root = {
        let st = state_arc.lock().unwrap();
        st.app_root.clone()
    };

    // 1. GET /api/forge/state
    if method == Method::Get && path_only == "/api/forge/state" {
        let (swarm, members, board, arcs) = match antigravity_brain_root() {
            Some(ref brain) => inspect_swarm_from_brain_root(brain),
            None => (ForgeSwarmSummary::default(), Vec::new(), Vec::new(), Vec::new()),
        };
        let (feedback, feedback_counts) = load_merged_feedback(&app_root);
        let inbox = load_forge_inbox(&app_root);
        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "now_ms": now_ms,
                "swarm": swarm,
                "members": members,
                "board": board,
                "arcs": arcs,
                "feedback": feedback,
                "feedback_counts": feedback_counts,
                "inbox": inbox,
                "dispatch_available": detect_dispatch_available(),
            }),
        );
        return;
    }

    // 2. GET /api/forge/feedback
    if method == Method::Get && path_only == "/api/forge/feedback" {
        let (items, counts) = load_merged_feedback(&app_root);
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "items": items,
                "counts": counts,
            }),
        );
        return;
    }

    // 3. POST /api/forge/prompt
    if method == Method::Post && path_only == "/api/forge/prompt" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: ForgePromptReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => return respond_err(req, 400, "Invalid JSON payload"),
        };
        let text = parsed.text.trim();
        if text.is_empty() {
            return respond_err(req, 400, "Prompt text is required");
        }
        let clean_text = truncate_chars(text, 4000);
        let mode = if parsed.mode.trim().eq_ignore_ascii_case("direct") {
            "direct".to_string()
        } else {
            "swarm".to_string()
        };
        let now_ms = timeutil::now_unix_millis().max(0) as u64;

        // If dispatching from a feedback or jp_flag item, atomically mark it "dispatched"
        if let Some(ref ctx) = parsed.context {
            let kind_low = ctx.kind.trim().to_ascii_lowercase();
            if (kind_low == "feedback" || kind_low == "jp_flag") && !ctx.ref_id.trim().is_empty() {
                let _ = update_triage_status(
                    &app_root,
                    ctx.ref_id.trim(),
                    "dispatched",
                    Some(&truncate_chars(&clean_text, 160)),
                    now_ms,
                );
            }
        }

        let avail = detect_dispatch_available();
        let dry_run = std::env::var("SANGO_FORGE_DRY_RUN")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let (dispatch_mode, initial_status) = if dry_run || avail == "inbox_queue" {
            ("queued_for_swarmandeer", "queued_for_swarmandeer")
        } else {
            (avail, "dispatching")
        };

        let entry = ForgeInboxEntry {
            id: format!("forge-{}-{}", now_ms, next_forge_seq()),
            ts_ms: now_ms,
            author: if caller_acct_id.trim().is_empty() {
                "default".to_string()
            } else {
                caller_acct_id
            },
            mode: mode.clone(),
            text: clean_text.clone(),
            context: parsed.context.clone(),
            status: initial_status.to_string(),
            dispatch_mode: dispatch_mode.to_string(),
            conversation_id: String::new(),
            reply_preview: if initial_status == "queued_for_swarmandeer" {
                "Queued cleanly for Swarmandeer".to_string()
            } else {
                String::new()
            },
        };

        if let Err(e) = append_forge_inbox_entry(&app_root, &entry) {
            return respond_err(req, 500, &e);
        }

        if initial_status == "dispatching" {
            let title = parsed
                .context
                .as_ref()
                .map(|c| c.title.clone())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| truncate_chars(&clean_text, 64));
            let prompt_body = format_dispatch_prompt(&clean_text, parsed.context.as_ref(), &mode);
            spawn_forge_dispatch(
                app_root,
                entry.id.clone(),
                title,
                prompt_body,
                dispatch_mode.to_string(),
            );
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "entry": entry,
                "dispatch_mode": dispatch_mode,
            }),
        );
        return;
    }

    // 4. POST /api/forge/triage
    if method == Method::Post && path_only == "/api/forge/triage" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: ForgeTriageReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => return respond_err(req, 400, "Invalid JSON payload"),
        };
        let Some(norm_status) = normalize_triage_status(&parsed.status) else {
            return respond_err(
                req,
                400,
                "Invalid status (expected 'open', 'dispatched', or 'resolved')",
            );
        };
        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        if let Err(e) = update_triage_status(
            &app_root,
            &parsed.id,
            norm_status,
            parsed.note.as_deref(),
            now_ms,
        ) {
            return respond_err(req, 400, &e);
        }
        let (_, counts) = load_merged_feedback(&app_root);
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "id": parsed.id.trim(),
                "status": norm_status,
                "counts": counts,
            }),
        );
        return;
    }

    respond_err(req, 404, "Not found");
}

// ================= UNIT TESTS =================

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("sango_forge_test_{}_{}", tag, nanos));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    #[test]
    fn test_padlock_gate_blocks_when_locked_and_allows_cookie_or_valid_pin() {
        assert!(!check_forge_pin_authorized(false, None));
        assert!(!check_forge_pin_authorized(false, Some("")));
        assert!(check_forge_pin_authorized(true, None));
        assert!(!engine_pin_matches("demo", None));
        assert!(!engine_pin_matches("", Some("  ")));
        assert!(!engine_pin_matches("other", Some("demo")));
        assert!(engine_pin_matches(" demo ", Some("demo")));
    }

    #[test]
    fn test_mention_arc_parsing_and_swarm_inspector() {
        let brain = make_temp_dir("swarm_inspect");
        let swarm_id = "swarm-test-001";
        let sw_dir = brain.join(swarm_id).join(".system_generated").join("swarm");
        fs::create_dir_all(&sw_dir).unwrap();

        fs::write(
            sw_dir.join("swarm.json"),
            r#"{"version":1,"swarm_id":"swarm-test-001","created_at":"2026-12-14T15:00:00Z"}"#,
        )
        .unwrap();
        fs::write(
            sw_dir.join("plan.json"),
            r#"{
              "goal": {"title":"Forge IDE","line":"Build unified IDE"},
              "tasks": {"continuum":"Build routes_forge.rs","forge-ui":"Build engine_forge.js"},
              "threads": [{"id":"t1","title":"Backend","goal":"Routes","tasks":["continuum"]}]
            }"#,
        )
        .unwrap();
        fs::write(
            sw_dir.join("members.json"),
            r#"{
              "title": "Sango Forge Swarm",
              "members": {
                "continuum": {"conversation_id":"conv-cont","role":"worker","phase":"WORKING","killed":false,"model":"gemini-4-neon-high","workspace_mode":"inherit"},
                "forge-ui": {"conversation_id":"conv-ui","role":"worker","phase":"WAITING","killed":false,"model":"gemini-4-neon-high","workspace_mode":"inherit"},
                "old-worker": {"conversation_id":"conv-old","role":"worker","phase":"KILLED","killed":true,"model":"gemini-4-neon-high","workspace_mode":"inherit"}
              }
            }"#,
        )
        .unwrap();
        fs::write(
            sw_dir.join("board.jsonl"),
            concat!(
                r#"{"seq":1,"agent":"coordinator","time":"2026-12-14 13:00:00","text":"@continuum build routes and ignore user@example.com"}"#, "\n",
                r#"{"seq":2,"agent":"continuum","time":"2026-12-14 13:01:00","text":"@forge-ui schema ready; @all heads up\nScreenshot: /tmp/forge.png | Forge live"}"#, "\n",
                "{partial_corrupt_line\n"
            ),
        )
        .unwrap();

        // Create continuum transcript tail with update_focus + tool_calls + malformed partial line
        let tr_dir = brain
            .join("conv-cont")
            .join(".system_generated")
            .join("logs");
        fs::create_dir_all(&tr_dir).unwrap();
        fs::write(
            tr_dir.join("transcript.jsonl"),
            concat!(
                "{truncated_first_line\n",
                r#"{"step_index":1,"created_at":"2026-12-14T18:01:00Z","tool_calls":[{"name":"update_focus","args":{"focus":"\"Building Forge backend routes\""}},{"name":"run_command","args":{"toolSummary":"\"Run routes_forge tests\""}}]}"#, "\n"
            ),
        )
        .unwrap();

        let (summary, members, board, arcs) = inspect_swarm_from_brain_root(&brain);
        assert!(summary.found);
        assert_eq!(summary.swarm_id, "swarm-test-001");
        assert_eq!(summary.title, "Sango Forge Swarm");
        assert_eq!(summary.board_head, 2);
        assert_eq!(board.len(), 2);

        // Coordinator synthesized + 3 members = 4
        assert_eq!(members.len(), 4);
        let cont = members.iter().find(|m| m.name == "continuum").unwrap();
        assert_eq!(cont.state, "working");
        assert_eq!(cont.focus, "Building Forge backend routes");
        assert_eq!(cont.last_tool, "run_command");
        assert_eq!(cont.last_tool_summary, "Run routes_forge tests");
        assert_eq!(cont.screenshots, vec!["forge.png — Forge live"]);

        // Arcs: seq 1 (coordinator -> continuum), seq 2 (continuum -> forge-ui, continuum -> coordinator via @all; NOT killed old-worker and NOT email)
        assert!(arcs.iter().any(|a| a.seq == 1 && a.from == "coordinator" && a.to == "continuum"));
        assert!(arcs.iter().any(|a| a.seq == 2 && a.from == "continuum" && a.to == "forge-ui"));
        assert!(arcs.iter().any(|a| a.seq == 2 && a.from == "continuum" && a.to == "coordinator"));
        assert!(!arcs.iter().any(|a| a.to == "old-worker"));
        assert!(!arcs.iter().any(|a| a.to == "example"));

        let _ = fs::remove_dir_all(&brain);
    }

    #[test]
    fn test_feedback_and_jp_flags_triage_merge_and_atomic_persistence() {
        let root = make_temp_dir("feedback_triage");
        fs::create_dir_all(root.join("data/eval")).unwrap();

        fs::write(
            root.join("data/feedback.json"),
            r#"[
              {"id":"fb-1700000001000","account_id":"default","author_name":"Nate","category":"bug","text":"Subtitle spacing glitch","page":"subs","created_at":"2026-12-14T10:00:00Z","resolved":false},
              {"id":"fb-1700000002000","account_id":"peer","author_name":"Schoenin","category":"idea","text":"Add hotkey","page":"books","created_at":"2026-12-14T11:00:00Z","resolved":true}
            ]"#,
        )
        .unwrap();
        fs::write(
            root.join("data/eval/jp_flags.jsonl"),
            r#"{"ts":1700000005,"user":"default","category":"parser","surface":"話しとうなって","word":"唸る","lemma":"唸る","reading":"うなる","sentence":"話しとうなってな","anime_id":"mha","ep_id":"ep-01","note":"Wrong verb match"}"#,
        )
        .unwrap();

        let (items, counts) = load_merged_feedback(&root);
        assert_eq!(counts.total, 3);
        assert_eq!(counts.open, 2);
        assert_eq!(counts.resolved, 1);

        let flag_item = items.iter().find(|it| it.source == "jp_flag").unwrap();
        assert_eq!(flag_item.word, "唸る");
        assert_eq!(flag_item.status, "open");
        let flag_id = flag_item.id.clone();

        // Dispatch flag + resolve feedback atomically via save_json_with_backup
        update_triage_status(&root, &flag_id, "dispatched", Some("Sent to Swarmandeer"), 1700000100)
            .unwrap();
        update_triage_status(&root, "fb-1700000001000", "resolved", Some("Fixed"), 1700000200)
            .unwrap();

        let (items2, counts2) = load_merged_feedback(&root);
        assert_eq!(counts2.open, 0);
        assert_eq!(counts2.dispatched, 1);
        assert_eq!(counts2.resolved, 2);
        assert_eq!(
            items2.iter().find(|it| it.id == flag_id).unwrap().status,
            "dispatched"
        );
        assert_eq!(
            items2.iter().find(|it| it.id == flag_id).unwrap().triage_note,
            "Sent to Swarmandeer"
        );

        // Verify atomic inbox persistence
        let entry = ForgeInboxEntry {
            id: "forge-1700000300-1".to_string(),
            ts_ms: 1700000300,
            author: "default".to_string(),
            mode: "swarm".to_string(),
            text: "Fix wrong verb match on 話しとうなって".to_string(),
            context: Some(ForgePromptContext {
                kind: "jp_flag".to_string(),
                title: "唸る".to_string(),
                detail: "話しとうなってな".to_string(),
                ref_id: flag_id.clone(),
            }),
            status: "queued_for_swarmandeer".to_string(),
            dispatch_mode: "queued_for_swarmandeer".to_string(),
            conversation_id: String::new(),
            reply_preview: "Queued cleanly".to_string(),
        };
        append_forge_inbox_entry(&root, &entry).unwrap();
        let loaded_inbox = load_forge_inbox(&root);
        assert_eq!(loaded_inbox.len(), 1);
        assert_eq!(loaded_inbox[0].id, "forge-1700000300-1");
        assert_eq!(
            loaded_inbox[0].context.as_ref().unwrap().ref_id,
            flag_id
        );

        let _ = fs::remove_dir_all(&root);
    }
}
