//! Sango Forge IDE Backend (`/api/forge/*`):
//! - Padlock-gated behind Sango's Engine PIN (`engine_unlocked` signed cookie OR `X-Sango-Engine-Pin` header; 403 when locked)
//! - `GET  /api/forge/state`      -> live Antigravity swarm + managed Codex/AGY workers + Smart Auto-Preview telemetry
//!                                   + live Atlas file mutation heat + merged Human Feedback/Bug-Flag triage + Architect inbox
//! - `GET  /api/forge/stream`     -> pure-Rust chunked SSE stream pushing live worker & Atlas mutation updates (<20ms on events)
//! - `GET  /api/forge/feedback`   -> merged `data/feedback.json` + `data/eval/jp_flags.jsonl` (+ `data/jp_flags.jsonl`) with triage state
//! - `GET  /api/forge/screenshot` -> safe basename-validated UI screenshot thumbnail for cubicle Smart Auto-Preview
//! - `POST /api/forge/prompt`     -> 1:1 Lead Architect command bar (Auto-routing AGY + ChatGPT/Codex CLI + manual override)
//! - `POST /api/forge/worker`     -> direct cubicle lifecycle control (`spawn` | `steer` | `kill` | `clear`)
//! - `POST /api/forge/triage`     -> atomic triage state update (`open` | `dispatched` | `resolved`) in `data/forge_triage.json`

use super::*;

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Condvar;
use std::time::{Duration, Instant};

const MAX_BOARD_LINES: usize = 60;
const MAX_BOARD_TAIL_BYTES: u64 = 256 * 1024;
const MAX_TRANSCRIPT_TAIL_BYTES: u64 = 24 * 1024;
const MAX_INBOX_ITEMS: usize = 80;
const MAX_PREVIEW_LOG_LINES: usize = 12;
const MAX_PREVIEW_DIFF_LINES: usize = 18;
const MAX_TOUCHED_FILES: usize = 10;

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
    #[serde(default = "default_provider_agy")]
    pub provider: String,
    #[serde(default)]
    pub touched_files: Vec<String>,
    #[serde(default)]
    pub preview_kind: String,
    #[serde(default)]
    pub preview_file: String,
    #[serde(default)]
    pub preview_diff: String,
    #[serde(default)]
    pub preview_log: Vec<String>,
    #[serde(default)]
    pub preview_image: String,
    #[serde(default)]
    pub thread_id: String,
    #[serde(default)]
    pub can_control: bool,
}

fn default_provider_agy() -> String {
    "agy".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForgeFileHeat {
    pub path: String,
    pub agent: String,
    pub provider: String,
    pub action: String,
    pub added: usize,
    pub removed: usize,
    pub ts_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgeProviderInfo {
    pub available: bool,
    pub logged_in: bool,
    pub mode: String,
    pub label: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ForgeProvidersStatus {
    pub agy: ForgeProviderInfo,
    pub gpt: ForgeProviderInfo,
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
    #[serde(default = "default_provider_agy")]
    pub provider: String,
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
    let now_nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    // Ignore stale/finished swarms older than 6 hours (unless test env with synthetic files)
    let stale_cutoff_nanos: u128 = 6 * 3600 * 1_000_000_000;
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
        if now_nanos > mt && (now_nanos - mt) > stale_cutoff_nanos {
            continue;
        }
        // Also require at least one non-killed worker (or working member) so finished swarms never haunt Forge
        if let Ok(raw) = fs::read_to_string(swarm_dir.join("members.json")) {
            if let Ok(mv) = serde_json::from_str::<serde_json::Value>(&raw) {
                let any_alive = mv
                    .get("members")
                    .and_then(|x| x.as_object())
                    .map(|map| {
                        map.values().any(|m| {
                            let killed = m.get("killed").and_then(|x| x.as_bool()).unwrap_or(false);
                            let phase = m.get("phase").and_then(|x| x.as_str()).unwrap_or("");
                            !killed && !phase.eq_ignore_ascii_case("killed")
                        })
                    })
                    .unwrap_or(false);
                if !any_alive {
                    continue;
                }
            }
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
    touched_files: Vec<String>,
    preview_log: Vec<String>,
    screenshot_files: Vec<String>,
}

/// Normalize a raw path (absolute or relative) to a safe repo-relative path (e.g. `src/server/routes_forge.rs`).
pub fn normalize_repo_rel_path(raw: &str) -> Option<String> {
    let pre = raw
        .trim()
        .trim_matches(|c: char| matches!(c, '"' | '\'' | '`' | '(' | ')' | ',' | ';' | '[' | ']'));
    // Truncate at escaped quotes/newlines or shell delimiters before normalizing slashes
    let pre_clean = pre
        .split(['"', '\'', '`', ';', '\n', '\r', '{', '}', '<', '>', '|'])
        .next()
        .unwrap_or(pre);
    let cleaned = pre_clean.replace("\\n", "").replace('\\', "/");
    if cleaned.is_empty() || cleaned.contains("..") {
        return None;
    }
    let rel = if let Some(idx) = cleaned.find("/src/") {
        &cleaned[idx + 1..]
    } else if let Some(idx) = cleaned.find("/scripts/") {
        &cleaned[idx + 1..]
    } else if cleaned.starts_with("src/") || cleaned.starts_with("scripts/") {
        cleaned.as_str()
    } else if cleaned.ends_with("/Cargo.toml") || cleaned == "Cargo.toml" {
        "Cargo.toml"
    } else if cleaned.ends_with("/build.rs") || cleaned == "build.rs" {
        "build.rs"
    } else {
        return None;
    };
    // Strip trailing line numbers like `:123` or `#L10`
    let base = rel
        .split('#')
        .next()
        .unwrap_or(rel)
        .split(':')
        .next()
        .unwrap_or(rel)
        .trim_end_matches(|c: char| matches!(c, '.' | '/' | ',' | ')' | ']'));
    if base.is_empty()
        || base.len() > 180
        || base.contains("..")
        || !base
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '_' | '-' | '.'))
    {
        return None;
    }
    Some(base.to_string())
}

pub fn extract_repo_rel_paths_from_text(text: &str, out: &mut Vec<String>) {
    for tok in text.split_whitespace() {
        if !(tok.contains("src/") || tok.contains("scripts/") || tok.contains("Cargo.toml") || tok.contains("build.rs")) {
            continue;
        }
        if let Some(rel) = normalize_repo_rel_path(tok) {
            if !out.contains(&rel) && out.len() < MAX_TOUCHED_FILES {
                out.push(rel);
            }
        }
    }
}

pub fn sanitize_screenshot_basename(raw: &str) -> Option<String> {
    let base = Path::new(raw.trim()).file_name()?.to_str()?.trim();
    if base.is_empty()
        || base.len() > 140
        || base.contains("..")
        || base.contains('/')
        || base.contains('\\')
    {
        return None;
    }
    let low = base.to_ascii_lowercase();
    if !(low.ends_with(".png") || low.ends_with(".jpg") || low.ends_with(".jpeg") || low.ends_with(".webp")) {
        return None;
    }
    Some(base.to_string())
}

fn push_unique_capped(vec: &mut Vec<String>, item: String, max_len: usize) {
    if item.is_empty() {
        return;
    }
    if let Some(pos) = vec.iter().position(|x| x == &item) {
        vec.remove(pos);
    }
    vec.insert(0, item);
    if vec.len() > max_len {
        vec.truncate(max_len);
    }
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
    let mut log_rev: Vec<String> = Vec::new();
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
                // Extract touched repo files from Path / TargetFile / CommandLine
                if let Some(a) = args {
                    for key in ["Path", "TargetFile", "path", "file"] {
                        if let Some(pv) = a.get(key) {
                            let s = unquote_maybe_json_str(pv);
                            if let Some(rel) = normalize_repo_rel_path(&s) {
                                if !act.touched_files.contains(&rel) && act.touched_files.len() < MAX_TOUCHED_FILES {
                                    act.touched_files.push(rel);
                                }
                            } else if let Some(img) = sanitize_screenshot_basename(&s) {
                                if !act.screenshot_files.contains(&img) && act.screenshot_files.len() < 4 {
                                    act.screenshot_files.push(img);
                                }
                            }
                        }
                    }
                    if let Some(cmd) = a.get("CommandLine").map(unquote_maybe_json_str) {
                        extract_repo_rel_paths_from_text(&cmd, &mut act.touched_files);
                    }
                }
                let summary = args
                    .and_then(|a| {
                        a.get("toolSummary")
                            .or_else(|| a.get("focus"))
                            .or_else(|| a.get("Description"))
                            .or_else(|| a.get("Path"))
                            .or_else(|| a.get("TargetFile"))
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
                if act.last_tool.is_empty() {
                    act.last_tool = name.to_string();
                    act.last_tool_summary = truncate_chars(&clean_summary, 96);
                }
                if log_rev.len() < MAX_PREVIEW_LOG_LINES && name != "update_steps" {
                    let entry = if clean_summary.is_empty() {
                        format!("{}()", name)
                    } else {
                        format!("{} → {}", name, truncate_chars(&clean_summary, 78))
                    };
                    log_rev.push(entry);
                }
            }
        }
        if !act.focus.is_empty()
            && !act.last_tool.is_empty()
            && !act.last_activity.is_empty()
            && log_rev.len() >= 6
            && act.touched_files.len() >= 4
        {
            break;
        }
    }
    log_rev.reverse();
    act.preview_log = log_rev;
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

            let preview_file = act.touched_files.first().cloned().unwrap_or_default();
            let preview_image = act
                .screenshot_files
                .first()
                .map(|f| format!("/api/forge/screenshot?name={}", f))
                .unwrap_or_default();
            let preview_kind = if !preview_image.is_empty() || preview_file.starts_with("src/ui/") {
                "ui"
            } else if !preview_file.is_empty() {
                "diff"
            } else if !act.preview_log.is_empty() {
                "log"
            } else {
                "text"
            }
            .to_string();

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
                provider: "agy".to_string(),
                touched_files: act.touched_files,
                preview_kind,
                preview_file,
                preview_diff: String::new(),
                preview_log: act.preview_log,
                preview_image,
                thread_id: String::new(),
                can_control: false,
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
            "Lead Architect · routes AGY & Codex workers".to_string()
        };
        let coord_file = coord_act.touched_files.first().cloned().unwrap_or_default();
        let coord_img = coord_act
            .screenshot_files
            .first()
            .map(|f| format!("/api/forge/screenshot?name={}", f))
            .unwrap_or_default();
        let coord_kind = if !coord_img.is_empty() || coord_file.starts_with("src/ui/") {
            "ui"
        } else if !coord_file.is_empty() {
            "diff"
        } else if !coord_act.preview_log.is_empty() {
            "log"
        } else {
            "text"
        }
        .to_string();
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
            provider: "agy".to_string(),
            touched_files: coord_act.touched_files,
            preview_kind: coord_kind,
            preview_file: coord_file,
            preview_diff: String::new(),
            preview_log: coord_act.preview_log,
            preview_image: coord_img,
            thread_id: String::new(),
            can_control: false,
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
            extract_repo_rel_paths_from_text(&msg.text, &mut m.touched_files);
            if m.preview_file.is_empty() {
                if let Some(first_f) = m.touched_files.first() {
                    m.preview_file = first_f.clone();
                }
            }
            if m.preview_image.is_empty() {
                if let Some(sc_line) = m.screenshots.last() {
                    let raw_fname = sc_line.split('—').next().unwrap_or(sc_line).trim();
                    if let Some(clean_img) = sanitize_screenshot_basename(raw_fname) {
                        m.preview_image = format!("/api/forge/screenshot?name={}", clean_img);
                    }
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

#[allow(dead_code)]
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

#[allow(dead_code)]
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

// ================= LIVE SSE HUB, PROVIDERS (AGY + CHATGPT/CODEX) & MANAGED WORKERS =================

fn forge_change_hub() -> &'static (Mutex<u64>, Condvar) {
    static HUB: OnceLock<(Mutex<u64>, Condvar)> = OnceLock::new();
    HUB.get_or_init(|| (Mutex::new(1), Condvar::new()))
}

pub fn notify_forge_change() {
    let (lock, cvar) = forge_change_hub();
    if let Ok(mut rev) = lock.lock() {
        *rev = rev.wrapping_add(1);
        cvar.notify_all();
    }
}

fn find_codex_binary() -> Option<PathBuf> {
    let candidates = [
        PathBuf::from("/opt/homebrew/bin/codex"),
        PathBuf::from("/usr/local/bin/codex"),
    ];
    for c in candidates {
        if c.is_file() {
            return Some(c);
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let local_bin = PathBuf::from(home.trim()).join(".local/bin/codex");
        if local_bin.is_file() {
            return Some(local_bin);
        }
    }
    if let Ok(path_env) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_env) {
            let cand = dir.join("codex");
            if cand.is_file() {
                return Some(cand);
            }
        }
    }
    None
}

fn check_providers_status() -> ForgeProvidersStatus {
    static CACHE: OnceLock<Mutex<Option<(Instant, ForgeProvidersStatus)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((at, ref status)) = *guard {
            if at.elapsed() < Duration::from_secs(30) {
                return status.clone();
            }
        }
    }

    let agy_mode = detect_dispatch_available();
    let agy = ForgeProviderInfo {
        available: agy_mode != "inbox_queue",
        logged_in: agy_mode != "inbox_queue",
        mode: agy_mode.to_string(),
        label: match agy_mode {
            "conversation_service" => "Live Tunnel".to_string(),
            "agy_cli" => "AGY CLI".to_string(),
            _ => "Inbox Queue".to_string(),
        },
        version: String::new(),
    };

    let gpt = if let Some(codex_bin) = find_codex_binary() {
        let version = Command::new(&codex_bin)
            .arg("--version")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_default();
        let status_out = Command::new(&codex_bin)
            .args(["login", "status"])
            .output()
            .ok();
        let status_txt = status_out
            .as_ref()
            .map(|o| {
                let mut s = String::from_utf8_lossy(&o.stdout).to_string();
                s.push_str(&String::from_utf8_lossy(&o.stderr));
                s
            })
            .unwrap_or_default();
        let logged_in = status_out.as_ref().map(|o| o.status.success()).unwrap_or(false)
            && status_txt.to_ascii_lowercase().contains("logged in");
        ForgeProviderInfo {
            available: true,
            logged_in,
            mode: if logged_in { "codex_oauth" } else { "codex_unauth" }.to_string(),
            label: if logged_in {
                "ChatGPT OAuth".to_string()
            } else {
                "Run codex login".to_string()
            },
            version,
        }
    } else {
        ForgeProviderInfo {
            available: false,
            logged_in: false,
            mode: "missing".to_string(),
            label: "Install codex".to_string(),
            version: String::new(),
        }
    };

    let result = ForgeProvidersStatus { agy, gpt };
    if let Ok(mut guard) = cache.lock() {
        *guard = Some((Instant::now(), result.clone()));
    }
    result
}

/// Lead Architect auto-routing: decides whether a prompt should run on `agy` or `gpt` (Codex CLI).
pub fn decide_auto_provider(
    requested: &str,
    text: &str,
    ctx: Option<&ForgePromptContext>,
    gpt_logged_in: bool,
) -> &'static str {
    let req = requested.trim().to_ascii_lowercase();
    if req == "gpt" || req == "codex" || req == "chatgpt" {
        return "gpt";
    }
    if req == "agy" || req == "antigravity" || req == "gemini" {
        return "agy";
    }
    if !gpt_logged_in {
        return "agy";
    }
    let mut hay = text.to_ascii_lowercase();
    if let Some(c) = ctx {
        hay.push(' ');
        hay.push_str(&c.title.to_ascii_lowercase());
        hay.push(' ');
        hay.push_str(&c.detail.to_ascii_lowercase());
        hay.push(' ');
        hay.push_str(&c.ref_id.to_ascii_lowercase());
    }
    let wants_ui = [
        "css", "ui", "visual", "layout", "3d", "webgl", "three.js", "animation", "figma",
        "atlas", "glass", "theme", "washi", "screenshot", "design", "style", "modal", "dock",
        "src/ui/",
    ]
    .iter()
    .any(|kw| hay.contains(kw));
    let wants_backend_or_gpt = [
        "codex", "chatgpt", "gpt", ".rs", "rust", "cargo", "unit test", "benchmark",
        "sql", "sqlite", "refactor", "parser", "tokenizer", "backend", "route", "api ",
        "src/server/", "speed up", "optimize",
    ]
    .iter()
    .any(|kw| hay.contains(kw));

    if wants_backend_or_gpt && !wants_ui {
        "gpt"
    } else {
        "agy"
    }
}

#[derive(Debug, Clone)]
struct ManagedForgeWorker {
    name: String,
    role: String,
    provider: String,
    state: String,
    killed: bool,
    model: String,
    workspace_mode: String,
    conversation_id: String,
    thread_id: String,
    pid: Option<u32>,
    task: String,
    focus: String,
    last_tool: String,
    last_tool_summary: String,
    last_activity_ms: u64,
    last_post_seq: u64,
    last_post_preview: String,
    recent_posts: Vec<ForgeMemberPost>,
    touched_files: Vec<String>,
    preview_file: String,
    preview_diff: String,
    preview_log: Vec<String>,
}

impl ManagedForgeWorker {
    fn to_member(&self) -> ForgeMember {
        let preview_kind = if self.preview_file.starts_with("src/ui/") {
            "ui"
        } else if !self.preview_diff.is_empty() || !self.preview_file.is_empty() {
            "diff"
        } else if !self.preview_log.is_empty() {
            "log"
        } else {
            "text"
        }
        .to_string();
        ForgeMember {
            name: self.name.clone(),
            role: self.role.clone(),
            state: self.state.clone(),
            killed: self.killed,
            model: self.model.clone(),
            workspace_mode: self.workspace_mode.clone(),
            conversation_id: self.conversation_id.clone(),
            task: self.task.clone(),
            focus: self.focus.clone(),
            last_tool: self.last_tool.clone(),
            last_tool_summary: self.last_tool_summary.clone(),
            last_activity: self.last_activity_ms.to_string(),
            last_post_seq: self.last_post_seq,
            last_post_preview: self.last_post_preview.clone(),
            recent_posts: self.recent_posts.clone(),
            screenshots: Vec::new(),
            provider: self.provider.clone(),
            touched_files: self.touched_files.clone(),
            preview_kind,
            preview_file: self.preview_file.clone(),
            preview_diff: self.preview_diff.clone(),
            preview_log: self.preview_log.clone(),
            preview_image: String::new(),
            thread_id: self.thread_id.clone(),
            can_control: true,
        }
    }
}

fn forge_workers_store() -> &'static Mutex<HashMap<String, ManagedForgeWorker>> {
    static STORE: OnceLock<Mutex<HashMap<String, ManagedForgeWorker>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn push_worker_log(log: &mut Vec<String>, line: String) {
    let clean = truncate_chars(&line.replace('\r', ""), 160);
    if clean.is_empty() {
        return;
    }
    log.push(clean);
    if log.len() > MAX_PREVIEW_LOG_LINES {
        let drop_n = log.len() - MAX_PREVIEW_LOG_LINES;
        log.drain(0..drop_n);
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct CodexJsonlDelta {
    pub thread_id: Option<String>,
    pub focus: Option<String>,
    pub last_tool: Option<String>,
    pub last_tool_summary: Option<String>,
    pub log_line: Option<String>,
    pub agent_message: Option<String>,
    pub touched_files: Vec<String>,
    pub diff_snippet: Option<String>,
    pub turn_done: bool,
    pub turn_failed: bool,
}

/// Parses a single `codex exec --json` JSONL event into structured cubicle & Atlas updates.
pub fn parse_codex_jsonl_line(line: &str) -> Option<CodexJsonlDelta> {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(trimmed).ok()?;
    let ev_type = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
    let mut d = CodexJsonlDelta::default();

    match ev_type {
        "thread.started" => {
            if let Some(tid) = v.get("thread_id").and_then(|x| x.as_str()) {
                d.thread_id = Some(tid.to_string());
                d.log_line = Some(format!("codex thread {}", truncate_chars(tid, 24)));
            }
        }
        "turn.started" => {
            d.focus = Some("Thinking & inspecting workspace…".to_string());
            d.log_line = Some("turn.started".to_string());
        }
        "turn.completed" => {
            d.turn_done = true;
            d.focus = Some("Turn completed".to_string());
        }
        "turn.failed" | "error" => {
            d.turn_failed = true;
            let msg = v
                .pointer("/error/message")
                .or_else(|| v.get("message"))
                .and_then(|x| x.as_str())
                .unwrap_or("Codex worker error");
            d.focus = Some(truncate_chars(msg, 96));
            d.log_line = Some(format!("ERR: {}", truncate_chars(msg, 120)));
        }
        "item.started" | "item.updated" | "item.completed" => {
            let Some(item) = v.get("item") else {
                return Some(d);
            };
            let item_type = item.get("type").and_then(|x| x.as_str()).unwrap_or("");
            match item_type {
                "reasoning" => {
                    if let Some(txt) = item.get("text").and_then(|x| x.as_str()) {
                        let first = txt.lines().next().unwrap_or(txt).trim();
                        if !first.is_empty() {
                            d.focus = Some(truncate_chars(first, 96));
                        }
                    }
                }
                "agent_message" => {
                    if let Some(txt) = item.get("text").and_then(|x| x.as_str()) {
                        let clean = txt.trim();
                        if !clean.is_empty() {
                            d.agent_message = Some(clean.to_string());
                            d.log_line = Some(format!("gpt: {}", truncate_chars(clean, 120)));
                            extract_repo_rel_paths_from_text(clean, &mut d.touched_files);
                        }
                    }
                }
                "command_execution" => {
                    let cmd = item.get("command").and_then(|x| x.as_str()).unwrap_or("").trim();
                    let status = item.get("status").and_then(|x| x.as_str()).unwrap_or("");
                    d.last_tool = Some("shell".to_string());
                    if !cmd.is_empty() {
                        d.last_tool_summary = Some(truncate_chars(cmd, 88));
                        d.focus = Some(format!("$ {}", truncate_chars(cmd, 72)));
                        extract_repo_rel_paths_from_text(cmd, &mut d.touched_files);
                        if ev_type == "item.started" || status == "in_progress" {
                            d.log_line = Some(format!("$ {}", truncate_chars(cmd, 110)));
                        }
                    }
                    if let Some(out) = item
                        .get("aggregated_output")
                        .or_else(|| item.get("output"))
                        .and_then(|x| x.as_str())
                    {
                        if let Some(last_line) = out.lines().rev().find(|l| !l.trim().is_empty()) {
                            d.log_line = Some(truncate_chars(last_line, 120));
                        }
                    }
                }
                "file_change" => {
                    d.last_tool = Some("file_change".to_string());
                    if let Some(changes) = item.get("changes").and_then(|x| x.as_array()) {
                        let mut first_label = String::new();
                        for ch in changes {
                            if let Some(p) = ch.get("path").and_then(|x| x.as_str()) {
                                if let Some(rel) = normalize_repo_rel_path(p) {
                                    if first_label.is_empty() {
                                        first_label = rel.clone();
                                    }
                                    if !d.touched_files.contains(&rel) {
                                        d.touched_files.push(rel);
                                    }
                                }
                            }
                        }
                        if !first_label.is_empty() {
                            d.last_tool_summary = Some(first_label.clone());
                            d.focus = Some(format!("Editing {}", first_label));
                            d.log_line = Some(format!("edit → {}", first_label));
                        }
                    } else if let Some(p) = item.get("path").and_then(|x| x.as_str()) {
                        if let Some(rel) = normalize_repo_rel_path(p) {
                            d.last_tool_summary = Some(rel.clone());
                            d.focus = Some(format!("Editing {}", rel));
                            d.log_line = Some(format!("edit → {}", rel));
                            d.touched_files.push(rel);
                        }
                    }
                    if let Some(diff) = item.get("diff").and_then(|x| x.as_str()) {
                        let snippet: String = diff
                            .lines()
                            .take(MAX_PREVIEW_DIFF_LINES)
                            .collect::<Vec<_>>()
                            .join("\n");
                        if !snippet.trim().is_empty() {
                            d.diff_snippet = Some(snippet);
                        }
                    }
                }
                "mcp_tool_call" => {
                    let tool = item.get("tool").and_then(|x| x.as_str()).unwrap_or("mcp");
                    d.last_tool = Some(tool.to_string());
                    d.focus = Some(format!("Tool: {}", tool));
                    d.log_line = Some(format!("mcp → {}", tool));
                }
                _ => {}
            }
        }
        _ => {}
    }

    Some(d)
}

fn next_worker_name(prefix: &str, custom: Option<&str>) -> String {
    if let Some(raw) = custom {
        let clean: String = raw
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .take(24)
            .collect();
        if !clean.is_empty() {
            return clean;
        }
    }
    format!("{}-{}", prefix, next_forge_seq())
}

fn spawn_codex_worker(
    app_root: PathBuf,
    worker_name: String,
    prompt_text: String,
    resume_thread_id: Option<String>,
    use_worktree: bool,
    inbox_entry_id: Option<String>,
    model_override: Option<String>,
    effort_override: Option<String>,
    fast_mode: Option<bool>,
    author_id: String,
) -> Result<String, String> {
    let codex_bin = find_codex_binary()
        .ok_or_else(|| "Codex CLI not installed (run `npm i -g @openai/codex`)".to_string())?;
    let now_ms = timeutil::now_unix_millis().max(0) as u64;
    let is_resume = resume_thread_id.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
    let clean_model = model_override
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')))
        .map(|s| s.to_string());
    let clean_effort = effort_override
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent"));
    let display_model = clean_model
        .clone()
        .unwrap_or_else(|| "gpt-6.3-astra".to_string());

    {
        let mut store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
        let entry = store.entry(worker_name.clone()).or_insert_with(|| ManagedForgeWorker {
            name: worker_name.clone(),
            role: "codex-worker".to_string(),
            provider: "gpt".to_string(),
            state: "working".to_string(),
            killed: false,
            model: display_model.clone(),
            workspace_mode: if use_worktree { "worktree" } else { "workspace-write" }.to_string(),
            conversation_id: worker_name.clone(),
            thread_id: resume_thread_id.clone().unwrap_or_default(),
            pid: None,
            task: truncate_chars(&prompt_text, 180),
            focus: format!("Running {}…", display_model),
            last_tool: "codex".to_string(),
            last_tool_summary: display_model.clone(),
            last_activity_ms: now_ms,
            last_post_seq: 0,
            last_post_preview: String::new(),
            recent_posts: Vec::new(),
            touched_files: Vec::new(),
            preview_file: String::new(),
            preview_diff: String::new(),
            preview_log: vec![format!("$ codex exec -m {}", display_model)],
        });
        entry.state = "working".to_string();
        entry.killed = false;
        entry.model = display_model.clone();
        entry.last_activity_ms = now_ms;
        let clean_author = if author_id.trim().is_empty() { "default" } else { author_id.trim() };
        entry.recent_posts.push(ForgeMemberPost {
            seq: entry.last_post_seq + 1,
            time: now_ms.to_string(),
            text: format!("__USER__[{}]:{}", clean_author, truncate_chars(&prompt_text, 1200)),
        });
        entry.last_post_seq += 1;
        if is_resume {
            entry.focus = format!("Steer: {}", truncate_chars(&prompt_text, 72));
            push_worker_log(&mut entry.preview_log, format!("steer → {}", truncate_chars(&prompt_text, 100)));
        }
    }
    notify_forge_change();

    let name_bg = worker_name.clone();
    thread::spawn(move || {
        let mut cmd = Command::new(&codex_bin);
        cmd.arg("exec");
        if let Some(ref tid) = resume_thread_id {
            if !tid.is_empty() {
                cmd.arg("resume").arg(tid);
            }
        }
        cmd.arg("--json")
            .arg("--sandbox")
            .arg("workspace-write")
            .arg("-C")
            .arg(&app_root);
        if let Some(ref m) = clean_model {
            cmd.arg("-m").arg(m);
        }
        if let Some(ref eff) = clean_effort {
            cmd.arg("-c").arg(format!("model_reasoning_effort={}", eff));
        }
        if let Some(fast) = fast_mode {
            cmd.arg("-c")
                .arg(if fast { "service_tier=priority" } else { "service_tier=default" });
        }
        if use_worktree && !is_resume {
            cmd.arg("--worktree");
        }
        cmd.arg(&prompt_text)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                if let Ok(mut store) = forge_workers_store().lock() {
                    if let Some(w) = store.get_mut(&name_bg) {
                        w.state = "stopped".to_string();
                        w.focus = format!("Spawn failed: {}", e);
                        push_worker_log(&mut w.preview_log, format!("ERR: {}", e));
                    }
                }
                if let Some(ref eid) = inbox_entry_id {
                    update_forge_inbox_entry(&app_root, eid, "error", "codex_cli", None, Some(&e.to_string()));
                }
                notify_forge_change();
                return;
            }
        };

        let child_pid = child.id();
        if let Ok(mut store) = forge_workers_store().lock() {
            if let Some(w) = store.get_mut(&name_bg) {
                w.pid = Some(child_pid);
            }
        }
        notify_forge_change();

        // Drain stderr on a helper thread so large stderr never deadlocks stdout
        if let Some(stderr) = child.stderr.take() {
            let name_err = name_bg.clone();
            thread::spawn(move || {
                let rdr = BufReader::new(stderr);
                for line in rdr.lines().map_while(Result::ok) {
                    let clean = line.trim();
                    if clean.is_empty() {
                        continue;
                    }
                    if let Ok(mut store) = forge_workers_store().lock() {
                        if let Some(w) = store.get_mut(&name_err) {
                            push_worker_log(&mut w.preview_log, clean.to_string());
                            w.last_activity_ms = timeutil::now_unix_millis().max(0) as u64;
                        }
                    }
                    notify_forge_change();
                }
            });
        }

        let mut last_reply = String::new();
        let mut captured_tid = resume_thread_id.unwrap_or_default();

        if let Some(stdout) = child.stdout.take() {
            let rdr = BufReader::new(stdout);
            for line in rdr.lines().map_while(Result::ok) {
                let now = timeutil::now_unix_millis().max(0) as u64;
                if let Some(delta) = parse_codex_jsonl_line(&line) {
                    if let Ok(mut store) = forge_workers_store().lock() {
                        if let Some(w) = store.get_mut(&name_bg) {
                            w.last_activity_ms = now;
                            if let Some(tid) = delta.thread_id {
                                w.thread_id = tid.clone();
                                captured_tid = tid;
                            }
                            if let Some(f) = delta.focus {
                                w.focus = f;
                            }
                            if let Some(lt) = delta.last_tool {
                                w.last_tool = lt;
                            }
                            if let Some(ls) = delta.last_tool_summary {
                                w.last_tool_summary = ls;
                            }
                            if let Some(ll) = delta.log_line {
                                push_worker_log(&mut w.preview_log, ll);
                            }
                            for tf in delta.touched_files {
                                push_unique_capped(&mut w.touched_files, tf.clone(), MAX_TOUCHED_FILES);
                                w.preview_file = tf;
                            }
                            if let Some(diff) = delta.diff_snippet {
                                w.preview_diff = diff;
                            }
                            if let Some(msg) = delta.agent_message {
                                last_reply = msg.clone();
                                w.last_post_seq += 1;
                                w.last_post_preview = truncate_chars(&msg, 160);
                                w.recent_posts.push(ForgeMemberPost {
                                    seq: w.last_post_seq,
                                    time: now.to_string(),
                                    text: truncate_chars(&msg, 600),
                                });
                                if w.recent_posts.len() > 8 {
                                    w.recent_posts.remove(0);
                                }
                            }
                            if delta.turn_failed {
                                w.state = "stopped".to_string();
                            }
                        }
                    }
                    notify_forge_change();
                } else if !line.trim().is_empty() {
                    if let Ok(mut store) = forge_workers_store().lock() {
                        if let Some(w) = store.get_mut(&name_bg) {
                            push_worker_log(&mut w.preview_log, line);
                            w.last_activity_ms = now;
                        }
                    }
                    notify_forge_change();
                }
            }
        }

        let status = child.wait().ok();
        let ok_exit = status.map(|s| s.success()).unwrap_or(false);
        let now_end = timeutil::now_unix_millis().max(0) as u64;
        if let Ok(mut store) = forge_workers_store().lock() {
            if let Some(w) = store.get_mut(&name_bg) {
                w.pid = None;
                w.last_activity_ms = now_end;
                if !w.killed {
                    w.state = if ok_exit { "waiting" } else { "stopped" }.to_string();
                    if ok_exit && w.focus.starts_with("Booting") {
                        w.focus = "Ready for next instruction".to_string();
                    }
                }
            }
        }
        if !captured_tid.is_empty() {
            record_sango_session_id(&app_root, &captured_tid);
        }
        if let Some(ref eid) = inbox_entry_id {
            let preview = if !last_reply.is_empty() {
                truncate_chars(&last_reply, 260)
            } else if ok_exit {
                format!("Codex worker @{} completed", name_bg)
            } else {
                format!("Codex worker @{} exited with error", name_bg)
            };
            update_forge_inbox_entry(
                &app_root,
                eid,
                if ok_exit { "replied" } else { "error" },
                "codex_oauth",
                if captured_tid.is_empty() { None } else { Some(&captured_tid) },
                Some(&preview),
            );
        }
        notify_forge_change();
    });

    Ok(worker_name)
}

fn spawn_agy_managed_worker(
    app_root: PathBuf,
    worker_name: String,
    prompt_text: String,
    inbox_entry_id: Option<String>,
) -> Result<String, String> {
    let agy_bin = find_agy_binary().ok_or_else(|| "agy CLI not found".to_string())?;
    let now_ms = timeutil::now_unix_millis().max(0) as u64;
    {
        let mut store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
        store.insert(
            worker_name.clone(),
            ManagedForgeWorker {
                name: worker_name.clone(),
                role: "agy-worker".to_string(),
                provider: "agy".to_string(),
                state: "working".to_string(),
                killed: false,
                model: "Antigravity".to_string(),
                workspace_mode: "inherit".to_string(),
                conversation_id: worker_name.clone(),
                thread_id: String::new(),
                pid: None,
                task: truncate_chars(&prompt_text, 180),
                focus: "Dispatching via AGY CLI…".to_string(),
                last_tool: "agy".to_string(),
                last_tool_summary: "Starting turn".to_string(),
                last_activity_ms: now_ms,
                last_post_seq: 0,
                last_post_preview: String::new(),
                recent_posts: Vec::new(),
                touched_files: Vec::new(),
                preview_file: String::new(),
                preview_diff: String::new(),
                preview_log: vec!["$ agy --print --output-format json".to_string()],
            },
        );
    }
    notify_forge_change();

    let name_bg = worker_name.clone();
    thread::spawn(move || {
        match dispatch_via_agy_cli(&app_root, &agy_bin, &prompt_text) {
            Ok((cid, preview)) => {
                let now = timeutil::now_unix_millis().max(0) as u64;
                if let Ok(mut store) = forge_workers_store().lock() {
                    if let Some(w) = store.get_mut(&name_bg) {
                        w.state = "waiting".to_string();
                        w.last_activity_ms = now;
                        if !cid.is_empty() {
                            w.conversation_id = cid.clone();
                        }
                        w.focus = "Completed AGY turn".to_string();
                        w.last_post_seq += 1;
                        w.last_post_preview = truncate_chars(&preview, 160);
                        w.recent_posts.push(ForgeMemberPost {
                            seq: w.last_post_seq,
                            time: now.to_string(),
                            text: preview.clone(),
                        });
                        extract_repo_rel_paths_from_text(&preview, &mut w.touched_files);
                        if let Some(f) = w.touched_files.first() {
                            w.preview_file = f.clone();
                        }
                        push_worker_log(&mut w.preview_log, format!("agy: {}", truncate_chars(&preview, 120)));
                    }
                }
                if let Some(ref eid) = inbox_entry_id {
                    update_forge_inbox_entry(&app_root, eid, "replied", "agy_cli", Some(&cid), Some(&preview));
                }
            }
            Err(err) => {
                if let Ok(mut store) = forge_workers_store().lock() {
                    if let Some(w) = store.get_mut(&name_bg) {
                        w.state = "stopped".to_string();
                        w.focus = truncate_chars(&err, 96);
                        push_worker_log(&mut w.preview_log, format!("ERR: {}", err));
                    }
                }
                if let Some(ref eid) = inbox_entry_id {
                    update_forge_inbox_entry(&app_root, eid, "queued_for_swarmandeer", "queued_for_swarmandeer", None, Some(&err));
                }
            }
        }
        notify_forge_change();
    });
    Ok(worker_name)
}

fn kill_managed_worker(name: &str) -> bool {
    let pid_to_kill = {
        let mut store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
        let Some(w) = store.get_mut(name) else {
            return false;
        };
        w.killed = true;
        w.state = "killed".to_string();
        w.focus = "Terminated by Architect".to_string();
        w.last_activity_ms = timeutil::now_unix_millis().max(0) as u64;
        push_worker_log(&mut w.preview_log, "SIGTERM sent by Architect".to_string());
        w.pid.take()
    };
    if let Some(pid) = pid_to_kill {
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status();
    }
    notify_forge_change();
    true
}

fn execute_forge_worker_req(
    app_root: PathBuf,
    parsed: &ForgeWorkerReq,
    caller_acct_id: String,
) -> Result<serde_json::Value, String> {
    let action = parsed.action.trim().to_ascii_lowercase();
    let act = if action.is_empty() { "spawn" } else { action.as_str() };
    match act {
        "spawn" => {
            let prompt = parsed.prompt.trim();
            if prompt.is_empty() {
                return Err("Worker prompt is required".to_string());
            }
            let providers = check_providers_status();
            let model_opt = if parsed.model.trim().is_empty() {
                None
            } else {
                Some(parsed.model.trim().to_string())
            };
            let effort_opt = if parsed.effort.trim().is_empty() {
                None
            } else {
                Some(parsed.effort.trim().to_string())
            };
            let chosen = decide_auto_provider(&parsed.provider, prompt, None, providers.gpt.logged_in);
            let res = if chosen == "gpt" {
                let wname = next_worker_name("gpt", if parsed.name.is_empty() { None } else { Some(&parsed.name) });
                spawn_codex_worker(
                    app_root,
                    wname,
                    truncate_chars(prompt, 4000),
                    None,
                    parsed.worktree,
                    None,
                    model_opt,
                    effort_opt,
                    parsed.fast_mode,
                    caller_acct_id,
                )
            } else {
                let wname = next_worker_name("agy", if parsed.name.is_empty() { None } else { Some(&parsed.name) });
                spawn_agy_managed_worker(app_root, wname, truncate_chars(prompt, 4000), None)
            };
            res.map(|name| {
                serde_json::json!({
                    "ok": true,
                    "name": name,
                    "provider": chosen,
                })
            })
        }
        "steer" => {
            let name = parsed.name.trim();
            let prompt = parsed.prompt.trim();
            if name.is_empty() || prompt.is_empty() {
                return Err("Worker name and steer prompt are required".to_string());
            }
            let (provider, thread_id) = {
                let store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
                match store.get(name) {
                    Some(w) => (w.provider.clone(), w.thread_id.clone()),
                    None => return Err("Managed worker not found".to_string()),
                }
            };
            let model_opt = if parsed.model.trim().is_empty() {
                None
            } else {
                Some(parsed.model.trim().to_string())
            };
            let effort_opt = if parsed.effort.trim().is_empty() {
                None
            } else {
                Some(parsed.effort.trim().to_string())
            };
            let res = if provider == "gpt" {
                spawn_codex_worker(
                    app_root,
                    name.to_string(),
                    truncate_chars(prompt, 4000),
                    if thread_id.is_empty() { None } else { Some(thread_id) },
                    false,
                    None,
                    model_opt,
                    effort_opt,
                    parsed.fast_mode,
                    caller_acct_id,
                )
            } else {
                spawn_agy_managed_worker(app_root, name.to_string(), truncate_chars(prompt, 4000), None)
            };
            res.map(|nm| serde_json::json!({ "ok": true, "name": nm, "provider": provider }))
        }
        "kill" => {
            let name = parsed.name.trim();
            if name.is_empty() {
                return Err("Worker name is required".to_string());
            }
            if !kill_managed_worker(name) {
                return Err("Managed worker not found".to_string());
            }
            Ok(serde_json::json!({ "ok": true, "name": name, "state": "killed" }))
        }
        "clear" => {
            let mut store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
            store.retain(|_, w| w.state == "working");
            drop(store);
            notify_forge_change();
            Ok(serde_json::json!({ "ok": true }))
        }
        _ => Err("Unknown worker action (expected spawn, steer, kill, clear)".to_string()),
    }
}

/// Zero-network filesystem queue watcher (`data/forge_spawn_queue/*.req.json`) so sandboxed
/// Antigravity or Codex agents can spawn/steer/kill Forge swarm workers without localhost HTTP.
pub fn start_forge_spawn_queue_watcher(app_root: PathBuf) {
    static STARTED: OnceLock<()> = OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    thread::spawn(move || {
        let queue_dir = app_root.join("data").join("forge_spawn_queue");
        let _ = fs::create_dir_all(&queue_dir);
        loop {
            if let Ok(entries) = fs::read_dir(&queue_dir) {
                let mut req_files: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| {
                        p.file_name()
                            .and_then(|s| s.to_str())
                            .map(|s| s.ends_with(".req.json"))
                            .unwrap_or(false)
                    })
                    .collect();
                req_files.sort();
                for req_path in req_files {
                    let Some(fname) = req_path.file_name().and_then(|s| s.to_str()) else {
                        continue;
                    };
                    let stem = fname.trim_end_matches(".req.json");
                    let res_path = queue_dir.join(format!("{}.res.json", stem));
                    let raw = fs::read_to_string(&req_path).unwrap_or_default();
                    let _ = fs::remove_file(&req_path);
                    let resp_val = match serde_json::from_str::<ForgeWorkerReq>(&raw) {
                        Ok(parsed) => match execute_forge_worker_req(app_root.clone(), &parsed, "default".to_string()) {
                            Ok(v) => v,
                            Err(e) => serde_json::json!({ "ok": false, "error": e }),
                        },
                        Err(e) => serde_json::json!({ "ok": false, "error": format!("Invalid request JSON: {}", e) }),
                    };
                    if let Ok(s) = serde_json::to_string_pretty(&resp_val) {
                        let tmp = queue_dir.join(format!("{}.res.tmp", stem));
                        if fs::write(&tmp, s).is_ok() {
                            let _ = fs::rename(&tmp, &res_path);
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(350));
        }
    });
}

// ================= LIVE GIT HEAT & SMART DIFF PREVIEWS =================

#[derive(Clone, Default)]
struct CachedGitSnapshot {
    dirty_files: Vec<(String, usize, usize, String)>, // (path, added, removed, action)
    file_diffs: HashMap<String, String>,
}

fn collect_git_snapshot_cached(app_root: &Path) -> CachedGitSnapshot {
    static CACHE: OnceLock<Mutex<Option<(Instant, CachedGitSnapshot)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((at, ref snap)) = *guard {
            if at.elapsed() < Duration::from_secs(2) {
                return snap.clone();
            }
        }
    }

    let mut snap = CachedGitSnapshot::default();
    let mut stat_map: HashMap<String, (usize, usize)> = HashMap::new();
    if let Ok(out) = Command::new("git")
        .args(["diff", "--numstat", "HEAD"])
        .current_dir(app_root)
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let parts: Vec<&str> = line.split('\t').collect();
                if parts.len() >= 3 {
                    if let Some(rel) = normalize_repo_rel_path(parts[2]) {
                        let a = parts[0].parse::<usize>().unwrap_or(0);
                        let r = parts[1].parse::<usize>().unwrap_or(0);
                        stat_map.insert(rel, (a, r));
                    }
                }
            }
        }
    }

    if let Ok(out) = Command::new("git")
        .args(["status", "--porcelain"])
        .current_dir(app_root)
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                if line.len() < 4 {
                    continue;
                }
                let code = &line[0..2];
                let raw_path = line[3..].split(" -> ").last().unwrap_or(&line[3..]).trim();
                let Some(rel) = normalize_repo_rel_path(raw_path) else {
                    continue;
                };
                let (added, removed) = stat_map.get(&rel).copied().unwrap_or((0, 0));
                let action = if code.contains('?') || code.contains('A') {
                    "create"
                } else {
                    "edit"
                }
                .to_string();
                snap.dirty_files.push((rel, added, removed, action));
                if snap.dirty_files.len() >= 24 {
                    break;
                }
            }
        }
    }

    // Grab compact unified diff snippets for up to 6 most relevant modified files
    for (rel, _, _, _) in snap.dirty_files.iter().take(6) {
        if let Ok(out) = Command::new("git")
            .args(["diff", "-U1", "--no-color", "--", rel])
            .current_dir(app_root)
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                let hunk: Vec<&str> = text
                    .lines()
                    .filter(|l| {
                        l.starts_with("@@")
                            || (l.starts_with('+') && !l.starts_with("+++"))
                            || (l.starts_with('-') && !l.starts_with("---"))
                            || l.starts_with(' ')
                    })
                    .take(MAX_PREVIEW_DIFF_LINES)
                    .collect();
                if !hunk.is_empty() {
                    snap.file_diffs.insert(rel.clone(), hunk.join("\n"));
                }
            }
        }
    }

    if let Ok(mut guard) = cache.lock() {
        *guard = Some((Instant::now(), snap.clone()));
    }
    snap
}

fn antigravity_cli_brain_root() -> Option<PathBuf> {
    let home = std::env::var("HOME").ok()?;
    let p = PathBuf::from(home.trim()).join(".gemini/antigravity-cli/brain");
    if p.is_dir() { Some(p) } else { None }
}

fn extract_invoke_subagent_roles_from_transcript(
    tr_path: &Path,
    parent_id: &str,
    out: &mut HashMap<String, (String, String, String)>,
) {
    let lines = read_tail_lines(tr_path, 480 * 1024);
    let mut pending: std::collections::VecDeque<(String, String)> = std::collections::VecDeque::new();
    for line in &lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        let stype = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
        if stype == "PLANNER_RESPONSE" {
            if let Some(calls) = v.get("tool_calls").and_then(|x| x.as_array()) {
                for tc in calls {
                    if tc.get("name").and_then(|x| x.as_str()) == Some("invoke_subagent") {
                        let role = tc
                            .pointer("/args/Role")
                            .map(unquote_maybe_json_str)
                            .unwrap_or_default();
                        let tname = tc
                            .pointer("/args/TypeName")
                            .map(unquote_maybe_json_str)
                            .unwrap_or_else(|| "subagent".to_string());
                        if !role.is_empty() {
                            pending.push_back((role, tname));
                        }
                    }
                }
            }
        } else if stype == "GENERIC" {
            let content = v.get("content").and_then(|x| x.as_str()).unwrap_or("");
            if content.contains("\"conversationId\"") {
                if let Some(idx) = content.find("\"conversationId\"") {
                    let rest = &content[idx + "\"conversationId\"".len()..];
                    if let Some(q1) = rest.find('"') {
                        let after_q1 = &rest[q1 + 1..];
                        if let Some(q2) = after_q1.find('"') {
                            let cid = after_q1[..q2].trim();
                            if !cid.is_empty() {
                                if let Some((role, tname)) = pending.pop_front() {
                                    out.insert(cid.to_string(), (role, tname, parent_id.to_string()));
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

fn collect_live_subagent_members(focus_conv: Option<&str>) -> Vec<ForgeMember> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(cli) = antigravity_cli_brain_root() {
        roots.push(cli);
    }
    if let Some(desk) = antigravity_brain_root() {
        if !roots.contains(&desk) {
            roots.push(desk);
        }
    }
    if roots.is_empty() {
        return Vec::new();
    }

    let mut role_map: HashMap<String, (String, String, String)> = HashMap::new();
    let mut candidates: Vec<(u128, String, PathBuf)> = Vec::new();

    for root in &roots {
        let Ok(entries) = fs::read_dir(root) else { continue };
        for entry in entries.flatten() {
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            let Some(cid) = dir.file_name().and_then(|s| s.to_str()).map(|s| s.to_string()) else {
                continue;
            };
            let tr = dir.join(".system_generated/logs/transcript.jsonl");
            if !tr.is_file() {
                continue;
            }
            candidates.push((file_mtime_nanos(&tr), cid, tr));
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));

    let mut scanned_parents: HashSet<String> = HashSet::new();
    if let Some(fc) = focus_conv.filter(|s| !s.is_empty()) {
        for (_, cid, tr) in &candidates {
            if cid == fc && scanned_parents.insert(cid.clone()) {
                extract_invoke_subagent_roles_from_transcript(tr, cid, &mut role_map);
            }
        }
    }
    for (_, cid, tr) in candidates.iter().take(12) {
        if scanned_parents.insert(cid.clone()) {
            extract_invoke_subagent_roles_from_transcript(tr, cid, &mut role_map);
        }
    }

    let now_ns = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let max_age_ns: u128 = 72u128 * 3600 * 1_000_000_000;

    let mut out_focus: Vec<ForgeMember> = Vec::new();
    let mut out_other: Vec<ForgeMember> = Vec::new();

    for (mtime_ns, cid, tr_path) in candidates.into_iter().take(40) {
        let age_ns = now_ns.saturating_sub(mtime_ns);
        let is_focus_child = role_map
            .get(&cid)
            .map(|(_, _, p)| focus_conv == Some(p.as_str()))
            .unwrap_or(false);
        if age_ns > max_age_ns && !is_focus_child {
            continue;
        }

        let lines = read_tail_lines(&tr_path, 220 * 1024);
        if lines.is_empty() {
            continue;
        }
        let mut sender_id = String::new();
        let mut task_prompt = String::new();
        let mut has_user_input = false;
        let mut model = String::new();
        let mut focus = String::new();
        let mut last_tool = String::new();
        let mut last_tool_sum = String::new();
        let mut last_activity = String::new();
        let mut preview_log: Vec<String> = Vec::new();
        let mut touched_files: Vec<String> = Vec::new();
        let mut seen_files: HashSet<String> = HashSet::new();
        let mut recent_posts: Vec<ForgeMemberPost> = Vec::new();
        let mut post_seq = 0u64;
        let mut last_step_type = String::new();
        let mut last_step_had_tools = false;

        for (idx, line) in lines.iter().enumerate() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                continue;
            };
            let stype = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
            let created_at = v.get("created_at").and_then(|x| x.as_str()).unwrap_or("");
            if !created_at.is_empty() {
                last_activity = created_at.to_string();
            }
            if stype == "USER_INPUT" {
                has_user_input = true;
                break;
            }
            if idx == 0 && stype == "SYSTEM_MESSAGE" {
                let c = v.get("content").and_then(|x| x.as_str()).unwrap_or("");
                if let Some(si) = c.find("sender=") {
                    let rest = &c[si + 7..];
                    sender_id = rest.split_whitespace().next().unwrap_or("").to_string();
                }
                if let Some(ci) = c.find("content=") {
                    let body = &c[ci + 8..];
                    let end = body.find("</SYSTEM_MESSAGE>").unwrap_or(body.len());
                    task_prompt = truncate_chars(body[..end].trim(), 160);
                }
            } else if stype == "PLANNER_RESPONSE" {
                let m = v.get("model").and_then(|x| x.as_str()).unwrap_or("").trim();
                if !m.is_empty() {
                    model = human_model_label(m);
                }
                let calls = v.get("tool_calls").and_then(|x| x.as_array());
                last_step_type = "PLANNER_RESPONSE".to_string();
                last_step_had_tools = calls.map(|a| !a.is_empty()).unwrap_or(false);
                if let Some(arr) = calls {
                    for tc in arr {
                        let tname = tc.get("name").and_then(|x| x.as_str()).unwrap_or("").trim();
                        if tname.is_empty() {
                            continue;
                        }
                        let args = tc.get("args");
                        if tname == "update_focus" {
                            if let Some(fv) = args.and_then(|a| a.get("focus")) {
                                let f = unquote_maybe_json_str(fv);
                                if !f.is_empty() {
                                    focus = f;
                                }
                            }
                            continue;
                        }
                        if tname == "send_message" {
                            if let Some(mv) = args.and_then(|a| a.get("Message")) {
                                let msg = unquote_maybe_json_str(mv);
                                if !msg.is_empty() {
                                    post_seq += 1;
                                    recent_posts.push(ForgeMemberPost {
                                        seq: post_seq,
                                        time: created_at.to_string(),
                                        text: truncate_chars(&msg, 420),
                                    });
                                }
                            }
                        }
                        let raw_sum = args
                            .and_then(|a| {
                                a.get("toolSummary")
                                    .or_else(|| a.get("Path"))
                                    .or_else(|| a.get("TargetFile"))
                                    .or_else(|| a.get("CommandLine"))
                                    .or_else(|| a.get("query"))
                            })
                            .map(unquote_maybe_json_str)
                            .unwrap_or_default();
                        let rel = normalize_repo_rel_path(&raw_sum).unwrap_or_default();
                        if !rel.is_empty() && seen_files.insert(rel.clone()) {
                            touched_files.push(rel.clone());
                        }
                        let sum = if !rel.is_empty() { rel } else { truncate_chars(&raw_sum, 72) };
                        last_tool = tname.to_string();
                        last_tool_sum = sum.clone();
                        push_worker_log(
                            &mut preview_log,
                            if sum.is_empty() { format!("{}()", tname) } else { format!("{} · {}", tname, sum) },
                        );
                    }
                }
                let text = v.get("content").and_then(|x| x.as_str()).unwrap_or("").trim();
                if !text.is_empty() {
                    post_seq += 1;
                    recent_posts.push(ForgeMemberPost {
                        seq: post_seq,
                        time: created_at.to_string(),
                        text: truncate_chars(text, 420),
                    });
                    push_worker_log(&mut preview_log, truncate_chars(text, 120));
                }
            } else {
                last_step_type = stype.to_string();
                last_step_had_tools = false;
            }
        }

        if has_user_input || (sender_id.is_empty() && !role_map.contains_key(&cid)) {
            continue;
        }
        let age_secs = (age_ns / 1_000_000_000) as u64;
        let is_working = age_secs < 150 && !(last_step_type == "PLANNER_RESPONSE" && !last_step_had_tools);
        let mapped = role_map.get(&cid).cloned();
        // Never clutter the live board with unnamed one-off `Subagent <hex>` obituaries!
        if mapped.is_none() && !is_working {
            continue;
        }
        let (role_name, type_name, mapped_parent) = mapped.unwrap_or_else(|| {
            let short = cid.chars().take(6).collect::<String>();
            (format!("Subagent {}", short), "subagent".to_string(), sender_id.clone())
        });
        let parent_ref = if !sender_id.is_empty() { sender_id } else { mapped_parent };
        let matches_focus = focus_conv
            .map(|fc| !fc.is_empty() && fc == parent_ref)
            .unwrap_or(false);
        // Ephemeral finished one-offs retire cleanly to Finished after 20 minutes (no permanent obituary)
        let retired_one_off = !is_working && age_secs > 1200;

        if focus.is_empty() {
            focus = if is_working {
                if !last_tool.is_empty() {
                    format!("Running {}…", last_tool)
                } else {
                    "Working…".to_string()
                }
            } else {
                recent_posts
                    .last()
                    .map(|p| truncate_chars(&p.text, 110))
                    .unwrap_or_else(|| "Completed".to_string())
            };
        }

        let member = ForgeMember {
            name: role_name,
            role: type_name,
            state: if is_working { "working" } else { "done" }.to_string(),
            killed: retired_one_off,
            model: if model.is_empty() { "Antigravity".to_string() } else { model },
            workspace_mode: "inherit".to_string(),
            conversation_id: cid,
            task: if task_prompt.is_empty() { "Subagent task".to_string() } else { task_prompt },
            focus,
            last_tool,
            last_tool_summary: last_tool_sum,
            last_activity,
            last_post_seq: post_seq,
            last_post_preview: recent_posts
                .last()
                .map(|p| truncate_chars(&p.text, 120))
                .unwrap_or_default(),
            recent_posts,
            screenshots: Vec::new(),
            provider: "agy".to_string(),
            touched_files,
            preview_kind: "log".to_string(),
            preview_file: String::new(),
            preview_diff: String::new(),
            preview_log,
            preview_image: String::new(),
            thread_id: parent_ref,
            can_control: false,
        };
        if matches_focus || is_working {
            out_focus.push(member);
        } else {
            out_other.push(member);
        }
    }

    let mut combined = out_focus;
    if combined.len() < 8 {
        let need = 8 - combined.len();
        combined.extend(out_other.into_iter().take(need));
    }
    combined
}

fn build_forge_state_value(app_root: &Path, focus_conv: Option<&str>) -> serde_json::Value {
    let (swarm, mut members, board, arcs) = match antigravity_brain_root() {
        Some(ref brain) => inspect_swarm_from_brain_root(brain),
        None => (ForgeSwarmSummary::default(), Vec::new(), Vec::new(), Vec::new()),
    };

    // Merge real live & recent Antigravity subagents (both CLI & Desktop!) right into Swarm cubicles
    let subagents = collect_live_subagent_members(focus_conv);
    for sub in subagents {
        if !members.iter().any(|m| m.conversation_id == sub.conversation_id && !sub.conversation_id.is_empty()) {
            members.push(sub);
        }
    }

    // Merge managed Forge workers (ChatGPT/Codex CLI & Forge-spawned AGY workers)
    {
        let store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
        for w in store.values() {
            if let Some(pos) = members.iter().position(|m| m.name == w.name) {
                members[pos] = w.to_member();
            } else {
                members.push(w.to_member());
            }
        }
    }

    // Ensure Lead Architect (`coordinator`) cubicle always exists so Nathan always has 1 Architect to talk to
    if !members.iter().any(|m| m.name == "coordinator") {
        let any_working = members.iter().any(|m| m.state == "working");
        members.insert(
            0,
            ForgeMember {
                name: "coordinator".to_string(),
                role: "coordinator".to_string(),
                state: if any_working { "working" } else { "waiting" }.to_string(),
                killed: false,
                model: "Lead Architect".to_string(),
                workspace_mode: "inherit".to_string(),
                conversation_id: swarm.swarm_id.clone(),
                task: "Lead Architect · routes Antigravity & ChatGPT/Codex workers".to_string(),
                focus: if any_working {
                    "Orchestrating active worker wave".to_string()
                } else {
                    "Standing by · message below to spawn a wave".to_string()
                },
                last_tool: String::new(),
                last_tool_summary: String::new(),
                last_activity: String::new(),
                last_post_seq: 0,
                last_post_preview: String::new(),
                recent_posts: Vec::new(),
                screenshots: Vec::new(),
                provider: "agy".to_string(),
                touched_files: Vec::new(),
                preview_kind: "text".to_string(),
                preview_file: String::new(),
                preview_diff: String::new(),
                preview_log: Vec::new(),
                preview_image: String::new(),
                thread_id: String::new(),
                can_control: false,
            },
        );
    }

    // Enrich members with live git diff previews + build Atlas file heat overlay
    let git_snap = collect_git_snapshot_cached(app_root);
    let now_ms = timeutil::now_unix_millis().max(0) as u64;
    let mut atlas_heat: Vec<ForgeFileHeat> = Vec::new();
    let mut seen_heat_paths: HashSet<String> = HashSet::new();

    for m in &mut members {
        // Attach live git diff hunk if this worker touched a currently modified file
        if m.preview_diff.is_empty() {
            for tf in &m.touched_files {
                if let Some(diff) = git_snap.file_diffs.get(tf) {
                    m.preview_diff = diff.clone();
                    m.preview_file = tf.clone();
                    break;
                }
            }
        }
        // Smart Auto-Preview priority: UI screenshot/file -> live diff -> terminal log -> text
        if !m.preview_image.is_empty() || m.preview_file.starts_with("src/ui/") {
            m.preview_kind = "ui".to_string();
        } else if !m.preview_diff.is_empty() {
            m.preview_kind = "diff".to_string();
        } else if !m.preview_log.is_empty() {
            m.preview_kind = "log".to_string();
        } else if m.preview_kind.is_empty() {
            m.preview_kind = "text".to_string();
        }

        if !m.killed && m.state != "killed" {
            for tf in m.touched_files.iter().take(4) {
                if seen_heat_paths.insert(tf.clone()) {
                    let (added, removed) = git_snap
                        .dirty_files
                        .iter()
                        .find(|(p, _, _, _)| p == tf)
                        .map(|(_, a, r, _)| (*a, *r))
                        .unwrap_or((0, 0));
                    atlas_heat.push(ForgeFileHeat {
                        path: tf.clone(),
                        agent: m.name.clone(),
                        provider: m.provider.clone(),
                        action: if m.state == "working" { "edit" } else { "touch" }.to_string(),
                        added,
                        removed,
                        ts_ms: now_ms,
                    });
                }
            }
        }
    }

    // Add live uncommitted workspace changes to Atlas heat (attributed to coordinator if no worker claimed them)
    for (rel, added, removed, action) in &git_snap.dirty_files {
        if seen_heat_paths.insert(rel.clone()) {
            atlas_heat.push(ForgeFileHeat {
                path: rel.clone(),
                agent: "workspace".to_string(),
                provider: "agy".to_string(),
                action: action.clone(),
                added: *added,
                removed: *removed,
                ts_ms: now_ms,
            });
        }
    }

    // Re-sort cleanly: working -> coordinator -> waiting -> stopped -> killed
    members.sort_by(|a, b| {
        let rank = |m: &ForgeMember| -> u8 {
            if m.state == "working" {
                0
            } else if m.name == "coordinator" {
                1
            } else {
                match m.state.as_str() {
                    "waiting" => 2,
                    "stopped" => 3,
                    _ => 4,
                }
            }
        };
        rank(a).cmp(&rank(b)).then_with(|| a.name.cmp(&b.name))
    });

    let (feedback, feedback_counts) = load_merged_feedback(app_root);
    let inbox = load_forge_inbox(app_root);
    let providers = check_providers_status();

    serde_json::json!({
        "ok": true,
        "now_ms": now_ms,
        "swarm": swarm,
        "members": members,
        "board": board,
        "arcs": arcs,
        "atlas_heat": atlas_heat,
        "providers": providers,
        "feedback": feedback,
        "feedback_counts": feedback_counts,
        "inbox": inbox,
        "dispatch_available": detect_dispatch_available(),
    })
}

/// Pure-Rust SSE stream reader for `GET /api/forge/stream` (zero extra deps, wakes in <10ms on worker events).
struct ForgeSseReader {
    app_root: PathBuf,
    focus_conv: Option<String>,
    buf: Vec<u8>,
    pos: usize,
    last_rev: u64,
    last_hash: u64,
    sent_initial: bool,
    started_at: Instant,
}

impl ForgeSseReader {
    fn new(app_root: PathBuf, focus_conv: Option<String>) -> Self {
        Self {
            app_root,
            focus_conv,
            buf: Vec::new(),
            pos: 0,
            last_rev: 0,
            last_hash: 0,
            sent_initial: false,
            started_at: Instant::now(),
        }
    }

    fn fill_next_event(&mut self) -> bool {
        // Close cleanly after 15 minutes so EventSource rotates sockets cleanly
        if self.started_at.elapsed() > Duration::from_secs(900) {
            return false;
        }
        if !self.sent_initial {
            self.sent_initial = true;
            let (lock, _) = forge_change_hub();
            self.last_rev = lock.lock().map(|g| *g).unwrap_or(0);
            let payload = build_forge_state_value(&self.app_root, self.focus_conv.as_deref());
            let json_str = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
            let mut hash_payload = payload.clone();
            if let Some(obj) = hash_payload.as_object_mut() {
                obj.remove("now_ms");
            }
            self.last_hash = fnv1a_hash64(&hash_payload.to_string());
            self.buf = format!("retry: 2000\nevent: state\ndata: {}\n\n", json_str).into_bytes();
            self.pos = 0;
            return true;
        }

        let (lock, cvar) = forge_change_hub();
        let woke_on_change = if let Ok(guard) = lock.lock() {
            if *guard != self.last_rev {
                self.last_rev = *guard;
                true
            } else {
                let (g2, _) = cvar
                    .wait_timeout(guard, Duration::from_millis(1600))
                    .unwrap_or_else(|e| e.into_inner());
                let changed = *g2 != self.last_rev;
                self.last_rev = *g2;
                changed
            }
        } else {
            thread::sleep(Duration::from_millis(1600));
            false
        };

        let payload = build_forge_state_value(&self.app_root, self.focus_conv.as_deref());
        let mut hash_payload = payload.clone();
        if let Some(obj) = hash_payload.as_object_mut() {
            obj.remove("now_ms");
        }
        let next_hash = fnv1a_hash64(&hash_payload.to_string());
        if woke_on_change || next_hash != self.last_hash {
            self.last_hash = next_hash;
            let json_str = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
            self.buf = format!("event: state\ndata: {}\n\n", json_str).into_bytes();
        } else {
            self.buf = b": ping\n\n".to_vec();
        }
        self.pos = 0;
        true
    }
}

impl Read for ForgeSseReader {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.pos >= self.buf.len() {
            if !self.fill_next_event() {
                return Ok(0);
            }
        }
        let avail = self.buf.len().saturating_sub(self.pos);
        let n = avail.min(out.len());
        out[..n].copy_from_slice(&self.buf[self.pos..self.pos + n]);
        self.pos += n;
        Ok(n)
    }
}

// ================= 1:1 ANTIGRAVITY & CODEX MIRROR (SESSIONS · TRANSCRIPT · MODELS · GIT REVIEW) =================

pub fn extract_user_request_text(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Some(start) = trimmed.find("<USER_REQUEST>") {
        let after = &trimmed[start + "<USER_REQUEST>".len()..];
        let body = if let Some(end) = after.find("</USER_REQUEST>") {
            &after[..end]
        } else {
            after
        };
        return body.trim().to_string();
    }
    // Strip trailing <ADDITIONAL_METADATA> if present without <USER_REQUEST>
    let body = if let Some(idx) = trimmed.find("<ADDITIONAL_METADATA>") {
        &trimmed[..idx]
    } else {
        trimmed
    };
    body.trim().to_string()
}

pub fn human_model_label(model_id: &str) -> String {
    let m = model_id.trim();
    if m.is_empty() {
        return String::new();
    }
    match m {
        "gemini-4-neon-xhigh" => "Gemini 4 Neon (XHigh)".to_string(),
        "gemini-4-neon-high" => "Gemini 4 Neon (High)".to_string(),
        "gemini-4-neon-medium" => "Gemini 4 Neon (Medium)".to_string(),
        "gemini-4-neon-low" => "Gemini 4 Neon (Low)".to_string(),
        "gemini-4-carbon-high" => "Gemini 4 Carbon (High)".to_string(),
        "gemini-4-carbon-medium" => "Gemini 4 Carbon (Medium)".to_string(),
        "gemini-4-carbon-low" => "Gemini 4 Carbon (Low)".to_string(),
        "gemini-4-hydrogen-xhigh" => "Gemini 4 Hydrogen (XHigh)".to_string(),
        "gemini-4-hydrogen-high" => "Gemini 4 Hydrogen (High)".to_string(),
        "gemini-pro-orchestrator-neon" => "Orchestrator (Neon)".to_string(),
        "gemini-pro-orchestrator" => "Orchestrator (Carbon)".to_string(),
        "claude-opus-5-5-high" => "Claude Opus 5.5 (High)".to_string(),
        "claude-opus-5-5-medium" => "Claude Opus 5.5 (Medium)".to_string(),
        "claude-opus-5-5-low" => "Claude Opus 5.5 (Low)".to_string(),
        "claude-sonnet-5-5-high" => "Claude Sonnet 5.5 (High)".to_string(),
        "claude-sonnet-5-5-medium" => "Claude Sonnet 5.5 (Medium)".to_string(),
        "claude-sonnet-5-5-low" => "Claude Sonnet 5.5 (Low)".to_string(),
        "gpt-6.3-astra" => "GPT-6.3 Astra".to_string(),
        "gpt-6.2-astra" => "GPT-6.2 Astra".to_string(),
        "gpt-6.2-sol" => "GPT-6.2 Sol".to_string(),
        "gpt-6.1-terra" => "GPT-6.1 Terra".to_string(),
        "gpt-6-astra" => "GPT-6 Astra".to_string(),
        _ => m.to_string(),
    }
}

fn sanitize_session_id(raw: &str) -> Option<String> {
    let s = raw.trim();
    if s.is_empty()
        || s.len() > 96
        || s.contains("..")
        || s.contains('/')
        || s.contains('\\')
        || !s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return None;
    }
    Some(s.to_string())
}

fn call_conversation_service(method_name: &str, body_val: &serde_json::Value) -> Result<serde_json::Value, String> {
    let ls_addr = std::env::var("ANTIGRAVITY_LS_ADDRESS").unwrap_or_default();
    let csrf_token = std::env::var("ANTIGRAVITY_CSRF_TOKEN").unwrap_or_default();
    if ls_addr.trim().is_empty() || csrf_token.trim().is_empty() {
        return Err("ConversationService env unavailable".to_string());
    }
    let body = serde_json::to_string(body_val).map_err(|e| e.to_string())?;
    let addr = ls_addr
        .trim()
        .trim_start_matches("http://")
        .trim_start_matches("https://")
        .trim_end_matches('/');
    let mut addrs: Vec<_> = addr
        .to_socket_addrs()
        .map_err(|e| format!("Resolve error: {}", e))?
        .collect();
    // Prefer IPv4 first on macOS where localhost resolves ::1 first while local LS binds 127.0.0.1
    addrs.sort_by_key(|a| if a.is_ipv4() { 0u8 } else { 1u8 });
    let mut stream_opt = None;
    let mut last_err = "No address resolved".to_string();
    for sa in addrs {
        match TcpStream::connect_timeout(&sa, Duration::from_secs(3)) {
            Ok(s) => {
                stream_opt = Some(s);
                break;
            }
            Err(e) => last_err = e.to_string(),
        }
    }
    let mut stream = stream_opt.ok_or(last_err)?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(8)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(4)));

    let req_str = format!(
        "POST /product.v1.ConversationService/{} HTTP/1.0\r\n\
         Host: {}\r\n\
         Content-Type: application/json\r\n\
         Connect-Protocol-Version: 1\r\n\
         x-antigravity-csrf-token: {}\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n{}",
        method_name,
        addr,
        csrf_token.trim(),
        body.len(),
        body
    );
    stream.write_all(req_str.as_bytes()).map_err(|e| e.to_string())?;
    let mut resp = String::new();
    stream.read_to_string(&mut resp).map_err(|e| e.to_string())?;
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
    let decoded_body = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        decode_http_chunked(resp_body)
    } else {
        resp_body.trim().to_string()
    };
    serde_json::from_str(decoded_body.trim()).map_err(|e| format!("JSON parse error: {}", e))
}

fn decode_http_chunked(raw: &str) -> String {
    let mut out = String::new();
    let mut rest = raw;
    loop {
        let Some((len_line, after)) = rest.split_once("\r\n") else {
            break;
        };
        let hex_str = len_line.split(';').next().unwrap_or("").trim();
        let Ok(chunk_len) = usize::from_str_radix(hex_str, 16) else {
            break;
        };
        if chunk_len == 0 || after.len() < chunk_len {
            break;
        }
        out.push_str(&after[..chunk_len]);
        rest = after[chunk_len..].strip_prefix("\r\n").unwrap_or(&after[chunk_len..]);
    }
    if out.is_empty() { raw.trim().to_string() } else { out }
}

#[derive(Debug, Clone, Serialize)]
struct ForgeModelItem {
    id: String,
    label: String,
    provider: String,
    family: String,
    efforts: Vec<String>,
    variants: HashMap<String, String>,
}

fn split_model_effort_suffix(id: &str) -> (&str, Option<&str>) {
    for eff in ["xhigh", "high", "medium", "low"] {
        let suf = format!("-{}", eff);
        if id.ends_with(&suf) {
            return (&id[..id.len() - suf.len()], Some(eff));
        }
    }
    (id, None)
}

fn clean_base_model_label(base_id: &str, family: &str) -> String {
    let low = base_id.to_ascii_lowercase();
    if family == "gemini" {
        if low == "gemini-4-neon" { return "Neon".to_string(); }
        if low == "gemini-4-hydrogen" { return "Hydrogen".to_string(); }
        if low == "gemini-4-carbon" { return "Carbon".to_string(); }
        if low == "gemini-pro-orchestrator-neon" { return "Orchestrator (Neon)".to_string(); }
        if low == "gemini-pro-orchestrator" { return "Orchestrator (Carbon)".to_string(); }
        let stripped = low.trim_start_matches("gemini-4-").trim_start_matches("gemini-");
        return stripped
            .split('-')
            .filter(|s| !s.is_empty())
            .map(|w| {
                let mut c = w.chars();
                match c.next() {
                    Some(f) => format!("{}{}", f.to_ascii_uppercase(), c.as_str()),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" ");
    }
    if family == "claude" {
        let rest = low.trim_start_matches("claude-");
        let parts: Vec<&str> = rest.split('-').filter(|s| !s.is_empty()).collect();
        if parts.len() >= 3 && parts[1].chars().all(|c| c.is_ascii_digit()) && parts[2].chars().all(|c| c.is_ascii_digit()) {
            let mut c = parts[0].chars();
            let name = match c.next() {
                Some(f) => format!("{}{}", f.to_ascii_uppercase(), c.as_str()),
                None => String::new(),
            };
            return format!("{} {}.{}", name, parts[1], parts[2]);
        }
        return parts
            .iter()
            .map(|w| {
                let mut c = w.chars();
                match c.next() {
                    Some(f) => format!("{}{}", f.to_ascii_uppercase(), c.as_str()),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" ");
    }
    // OpenAI / ChatGPT: `gpt-6.3-astra` -> `Astra 6.3`
    if let Some(rest) = low.strip_prefix("gpt-") {
        let parts: Vec<&str> = rest.split('-').filter(|s| !s.is_empty()).collect();
        if parts.len() >= 2 && parts[0].chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) {
            let ver = parts[0];
            let codename = parts[1..]
                .iter()
                .map(|w| {
                    let mut c = w.chars();
                    match c.next() {
                        Some(f) => format!("{}{}", f.to_ascii_uppercase(), c.as_str()),
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ");
            return format!("{} {}", codename, ver);
        }
    }
    human_model_label(base_id)
}

fn resolve_model_for_dispatch(model_id: &str, effort: &str) -> String {
    let m = model_id.trim();
    if m.is_empty() {
        return String::new();
    }
    let eff = effort.trim().to_ascii_lowercase();
    let low = m.to_ascii_lowercase();
    // OpenAI/Codex models take effort via `-c model_reasoning_effort=<eff>` rather than slug suffix
    if low.starts_with("gpt-") || low.starts_with("o3") || low.starts_with("o4") || low.starts_with("codex") {
        return m.to_string();
    }
    if low.contains("orchestrator") {
        return m.to_string();
    }
    let (base, already_eff) = split_model_effort_suffix(m);
    if already_eff.is_some() {
        return m.to_string();
    }
    if matches!(eff.as_str(), "low" | "medium" | "high" | "xhigh") {
        // Claude models cap at `high`
        let eff_norm = if low.starts_with("claude") && eff == "xhigh" {
            "high"
        } else if low.contains("carbon") && eff == "xhigh" {
            "high"
        } else {
            eff.as_str()
        };
        return format!("{}-{}", base, eff_norm);
    }
    format!("{}-high", base)
}

pub fn parse_agy_models_output(raw: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Fetching") || trimmed.starts_with("Available") {
            continue;
        }
        let (id, label) = if let Some((a, b)) = trimmed.split_once('\t') {
            (a.trim(), b.trim())
        } else if let Some((a, b)) = trimmed.split_once("  ") {
            (a.trim(), b.trim())
        } else {
            (trimmed, trimmed)
        };
        if !id.is_empty() && !id.contains(' ') {
            out.push((id.to_string(), if label.is_empty() { id.to_string() } else { label.to_string() }));
        }
    }
    out
}

fn dedupe_agy_base_models(raw_pairs: Vec<(String, String)>) -> (Vec<ForgeModelItem>, Vec<ForgeModelItem>) {
    let mut order: Vec<(String, String)> = Vec::new(); // (family, base_id)
    let mut variants_map: HashMap<String, HashMap<String, String>> = HashMap::new();

    for (id, _) in raw_pairs {
        let fam = if id.starts_with("claude") { "claude" } else { "gemini" }.to_string();
        let (base, eff_opt) = split_model_effort_suffix(&id);
        let base_s = base.to_string();
        if !variants_map.contains_key(&base_s) {
            order.push((fam.clone(), base_s.clone()));
            variants_map.insert(base_s.clone(), HashMap::new());
        }
        if let Some(eff) = eff_opt {
            if let Some(vm) = variants_map.get_mut(&base_s) {
                vm.insert(eff.to_string(), id);
            }
        }
    }

    let effort_order = ["low", "medium", "high", "xhigh"];
    let mut gemini = Vec::new();
    let mut claude = Vec::new();
    for (fam, base_id) in order {
        let vm = variants_map.remove(&base_id).unwrap_or_default();
        let efforts: Vec<String> = effort_order
            .iter()
            .filter(|e| vm.contains_key(**e))
            .map(|e| (*e).to_string())
            .collect();
        let item = ForgeModelItem {
            label: clean_base_model_label(&base_id, &fam),
            id: base_id,
            provider: "agy".to_string(),
            family: fam.clone(),
            efforts,
            variants: vm,
        };
        if fam == "claude" {
            claude.push(item);
        } else {
            gemini.push(item);
        }
    }
    // Preferred Gemini ordering: Neon, Hydrogen, Carbon, Orchestrators
    gemini.sort_by_key(|m| match m.id.as_str() {
        "gemini-4-neon" => 0u8,
        "gemini-4-hydrogen" => 1,
        "gemini-4-carbon" => 2,
        "gemini-pro-orchestrator-neon" => 3,
        "gemini-pro-orchestrator" => 4,
        _ => 10,
    });
    (gemini, claude)
}

fn load_models_catalog_cached() -> serde_json::Value {
    static CACHE: OnceLock<Mutex<Option<(Instant, serde_json::Value)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((at, ref val)) = *guard {
            if at.elapsed() < Duration::from_secs(300) {
                return val.clone();
            }
        }
    }

    let mut raw_agy: Vec<(String, String)> = Vec::new();
    if let Some(agy_bin) = find_agy_binary() {
        if let Ok(out) = Command::new(&agy_bin).arg("models").output() {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                raw_agy = parse_agy_models_output(&text);
            }
        }
    }
    if raw_agy.is_empty() {
        raw_agy = vec![
            ("gemini-4-neon-xhigh".to_string(), "Gemini 4 Neon (XHigh)".to_string()),
            ("gemini-4-neon-high".to_string(), "Gemini 4 Neon (High)".to_string()),
            ("gemini-4-neon-medium".to_string(), "Gemini 4 Neon (Medium)".to_string()),
            ("gemini-4-neon-low".to_string(), "Gemini 4 Neon (Low)".to_string()),
            ("gemini-4-hydrogen-xhigh".to_string(), "Gemini 4 Hydrogen (XHigh)".to_string()),
            ("gemini-4-hydrogen-high".to_string(), "Gemini 4 Hydrogen (High)".to_string()),
            ("gemini-4-carbon-high".to_string(), "Gemini 4 Carbon (High)".to_string()),
            ("claude-opus-5-5-high".to_string(), "Claude Opus 5.5 (High)".to_string()),
            ("claude-sonnet-5-5-high".to_string(), "Claude Sonnet 5.5 (High)".to_string()),
        ];
    }
    let (gemini_models, claude_models) = dedupe_agy_base_models(raw_agy);

    // 2. Live Codex / ChatGPT OAuth models (`~/.codex/config.toml` + `models_cache.json`)
    let mut default_gpt = "gpt-6.3-astra".to_string();
    let mut default_gpt_effort = "xhigh".to_string();
    let mut default_gpt_fast = false;
    let mut openai_models: Vec<ForgeModelItem> = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        let codex_dir = PathBuf::from(home.trim()).join(".codex");
        if let Ok(cfg) = fs::read_to_string(codex_dir.join("config.toml")) {
            for line in cfg.lines() {
                let l = line.trim();
                if let Some(rest) = l.strip_prefix("model =") {
                    let v = rest.trim().trim_matches('"').trim_matches('\'');
                    if !v.is_empty() {
                        default_gpt = v.to_string();
                    }
                } else if let Some(rest) = l.strip_prefix("model_reasoning_effort =") {
                    let v = rest.trim().trim_matches('"').trim_matches('\'');
                    if !v.is_empty() {
                        default_gpt_effort = v.to_string();
                    }
                } else if let Some(rest) = l.strip_prefix("service_tier =") {
                    let v = rest.trim().trim_matches('"').trim_matches('\'');
                    default_gpt_fast = v.eq_ignore_ascii_case("priority") || v.eq_ignore_ascii_case("fast");
                }
            }
        }
        if let Ok(raw) = fs::read_to_string(codex_dir.join("models_cache.json")) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                let arr = v.get("models").and_then(|x| x.as_array()).or_else(|| v.as_array());
                if let Some(list) = arr {
                    let mut seen = HashSet::new();
                    for entry in list.iter().take(20) {
                        let vis = entry.get("visibility").and_then(|x| x.as_str()).unwrap_or("list");
                        if vis.eq_ignore_ascii_case("hide") {
                            continue;
                        }
                        let slug = entry
                            .get("slug")
                            .or_else(|| entry.get("id"))
                            .and_then(|x| x.as_str())
                            .unwrap_or("")
                            .trim();
                        if slug.is_empty()
                            || slug == "gpt-reserve"
                            || slug.contains("auto-review")
                            || !seen.insert(slug.to_string())
                        {
                            continue;
                        }
                        let mut efforts: Vec<String> = entry
                            .get("supported_reasoning_levels")
                            .and_then(|x| x.as_array())
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|it| it.get("effort").and_then(|e| e.as_str()).map(|s| s.to_string()))
                                    .collect()
                            })
                            .unwrap_or_default();
                        if efforts.is_empty() {
                            efforts = vec!["low".into(), "medium".into(), "high".into(), "xhigh".into()];
                        }
                        openai_models.push(ForgeModelItem {
                            id: slug.to_string(),
                            label: clean_base_model_label(slug, "openai"),
                            provider: "gpt".to_string(),
                            family: "openai".to_string(),
                            efforts,
                            variants: HashMap::new(),
                        });
                    }
                }
            }
        }
    }
    if openai_models.is_empty() {
        openai_models.push(ForgeModelItem {
            id: default_gpt.clone(),
            label: clean_base_model_label(&default_gpt, "openai"),
            provider: "gpt".to_string(),
            family: "openai".to_string(),
            efforts: vec!["low".into(), "medium".into(), "high".into(), "xhigh".into()],
            variants: HashMap::new(),
        });
    }

    let val = serde_json::json!({
        "ok": true,
        "default_agy": gemini_models.first().map(|m| m.id.as_str()).unwrap_or("gemini-4-neon"),
        "default_gpt": default_gpt,
        "default_gpt_effort": default_gpt_effort,
        "default_gpt_fast": default_gpt_fast,
        "groups": [
            { "id": "gemini", "label": "Gemini", "provider": "agy", "models": gemini_models },
            { "id": "claude", "label": "Claude", "provider": "agy", "models": claude_models },
            { "id": "openai", "label": "Codex", "provider": "gpt", "models": openai_models },
        ]
    });
    if let Ok(mut guard) = cache.lock() {
        *guard = Some((Instant::now(), val.clone()));
    }
    val
}

/* ================= SANGO-TAGGED SESSION REGISTRY (`data/forge_sessions.json`) ================= */
fn forge_sessions_registry_path(app_root: &Path) -> PathBuf {
    app_root.join("data").join("forge_sessions.json")
}

fn forge_deleted_sessions_path(app_root: &Path) -> PathBuf {
    app_root.join("data").join("forge_deleted_sessions.json")
}

fn load_deleted_session_ids(app_root: &Path) -> HashSet<String> {
    let p = forge_deleted_sessions_path(app_root);
    let Ok(raw) = fs::read_to_string(&p) else {
        return HashSet::new();
    };
    serde_json::from_str::<Vec<String>>(&raw)
        .map(|v| v.into_iter().collect())
        .unwrap_or_default()
}

fn record_deleted_session_id(app_root: &Path, sid: &str) {
    let clean = sid.trim();
    if clean.is_empty() {
        return;
    }
    let mut set = load_deleted_session_ids(app_root);
    if !set.insert(clean.to_string()) {
        return;
    }
    let mut list: Vec<String> = set.into_iter().collect();
    list.sort();
    let p = forge_deleted_sessions_path(app_root);
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(s) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(&p, s);
    }
}

fn load_sango_session_ids(app_root: &Path) -> HashSet<String> {
    let p = forge_sessions_registry_path(app_root);
    let Ok(raw) = fs::read_to_string(&p) else {
        return HashSet::new();
    };
    serde_json::from_str::<Vec<String>>(&raw)
        .map(|v| v.into_iter().collect())
        .unwrap_or_default()
}

fn record_sango_session_id(app_root: &Path, sid: &str) {
    let clean = sid.trim();
    if clean.is_empty() {
        return;
    }
    let mut set = load_sango_session_ids(app_root);
    if !set.insert(clean.to_string()) {
        return;
    }
    let mut list: Vec<String> = set.into_iter().collect();
    list.sort();
    let p = forge_sessions_registry_path(app_root);
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(s) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(&p, s);
    }
}

fn remove_sango_session_id(app_root: &Path, sid: &str) {
    let clean = sid.trim();
    if clean.is_empty() {
        return;
    }
    let mut set = load_sango_session_ids(app_root);
    if !set.remove(clean) {
        return;
    }
    let mut list: Vec<String> = set.into_iter().collect();
    list.sort();
    let p = forge_sessions_registry_path(app_root);
    if let Ok(s) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(&p, s);
    }
}

fn forge_session_meta_path(app_root: &Path) -> PathBuf {
    app_root.join("data").join("forge_session_meta.json")
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct ForgeSessionMeta {
    #[serde(default)]
    titles: HashMap<String, String>,
    #[serde(default)]
    folders: Vec<String>,
    #[serde(default)]
    session_folders: HashMap<String, String>,
}

fn load_forge_session_meta(app_root: &Path) -> ForgeSessionMeta {
    let p = forge_session_meta_path(app_root);
    let Ok(raw) = fs::read_to_string(&p) else {
        return ForgeSessionMeta::default();
    };
    serde_json::from_str::<ForgeSessionMeta>(&raw).unwrap_or_default()
}

fn save_forge_session_meta(app_root: &Path, meta: &ForgeSessionMeta) {
    let p = forge_session_meta_path(app_root);
    if let Some(parent) = p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(s) = serde_json::to_string_pretty(meta) {
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, s).is_ok() {
            let _ = fs::rename(&tmp, &p);
        }
    }
}

#[derive(Debug, Deserialize)]
struct ForgeSessionMetaReq {
    #[serde(default)]
    action: String,
    #[serde(default)]
    id: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    folder: String,
    #[serde(default)]
    new_folder: String,
}

fn update_forge_session_meta(app_root: &Path, req: &ForgeSessionMetaReq) -> Result<serde_json::Value, String> {
    let mut meta = load_forge_session_meta(app_root);
    let act = req.action.trim().to_ascii_lowercase();
    match act.as_str() {
        "rename" => {
            let cid = sanitize_session_id(&req.id).ok_or_else(|| "Invalid session ID".to_string())?;
            let title = truncate_chars(req.title.trim(), 72);
            if title.is_empty() {
                return Err("Title cannot be empty".to_string());
            }
            let resolved = resolve_forge_session_alias(&cid);
            meta.titles.insert(cid.clone(), title.clone());
            if resolved != cid {
                meta.titles.insert(resolved.clone(), title.clone());
            }
            save_forge_session_meta(app_root, &meta);
            // Also update local thread mirror file + Antigravity Desktop title best-effort
            for cand in [&cid, &resolved] {
                if let Some(mp) = forge_thread_mirror_path(app_root, cand) {
                    if let Ok(raw) = fs::read_to_string(&mp) {
                        if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&raw) {
                            v["title"] = serde_json::Value::String(title.clone());
                            if let Ok(out) = serde_json::to_string_pretty(&v) {
                                let _ = fs::write(&mp, out);
                            }
                        }
                    }
                }
            }
            let _ = call_conversation_service(
                "UpdateConversation",
                &serde_json::json!({
                    "conversation": { "id": resolved, "annotations": { "title": title } },
                    "updateMask": "annotations.title"
                }),
            );
            notify_forge_change();
            Ok(serde_json::json!({ "ok": true, "id": cid, "title": title }))
        }
        "create_folder" => {
            let fname = truncate_chars(req.folder.trim(), 40);
            if fname.is_empty() {
                return Err("Folder name is required".to_string());
            }
            if !meta.folders.iter().any(|f| f.eq_ignore_ascii_case(&fname)) {
                meta.folders.push(fname.clone());
                save_forge_session_meta(app_root, &meta);
                notify_forge_change();
            }
            Ok(serde_json::json!({ "ok": true, "folder": fname, "folders": meta.folders }))
        }
        "rename_folder" => {
            let old_f = req.folder.trim();
            let new_f = truncate_chars(req.new_folder.trim(), 40);
            if old_f.is_empty() || new_f.is_empty() {
                return Err("Both current and new folder names are required".to_string());
            }
            let mut found = false;
            for f in &mut meta.folders {
                if f == old_f {
                    *f = new_f.clone();
                    found = true;
                }
            }
            if !found {
                return Err("Folder not found".to_string());
            }
            // Deduplicate case-insensitively while preserving order
            let mut dedup: Vec<String> = Vec::new();
            for f in meta.folders.drain(..) {
                if !dedup.iter().any(|x| x.eq_ignore_ascii_case(&f)) {
                    dedup.push(f);
                }
            }
            meta.folders = dedup;
            for val in meta.session_folders.values_mut() {
                if val == old_f {
                    *val = new_f.clone();
                }
            }
            save_forge_session_meta(app_root, &meta);
            notify_forge_change();
            Ok(serde_json::json!({ "ok": true, "folder": new_f, "folders": meta.folders }))
        }
        "delete_folder" => {
            let fname = req.folder.trim();
            if fname.is_empty() {
                return Err("Folder name is required".to_string());
            }
            meta.folders.retain(|f| f != fname);
            meta.session_folders.retain(|_, v| v != fname);
            save_forge_session_meta(app_root, &meta);
            notify_forge_change();
            Ok(serde_json::json!({ "ok": true, "folders": meta.folders }))
        }
        "move" => {
            let cid = sanitize_session_id(&req.id).ok_or_else(|| "Invalid session ID".to_string())?;
            let fname = truncate_chars(req.folder.trim(), 40);
            let resolved = resolve_forge_session_alias(&cid);
            if fname.is_empty() {
                meta.session_folders.remove(&cid);
                meta.session_folders.remove(&resolved);
            } else {
                if !meta.folders.iter().any(|f| f == &fname) {
                    meta.folders.push(fname.clone());
                }
                meta.session_folders.insert(cid.clone(), fname.clone());
                if resolved != cid {
                    meta.session_folders.insert(resolved, fname.clone());
                }
            }
            save_forge_session_meta(app_root, &meta);
            notify_forge_change();
            Ok(serde_json::json!({ "ok": true, "id": cid, "folder": fname, "folders": meta.folders }))
        }
        _ => Err("Unknown session meta action".to_string()),
    }
}

fn delete_forge_session(app_root: &Path, raw_id: &str) -> Result<String, String> {
    let clean_id = sanitize_session_id(raw_id)
        .ok_or_else(|| "Invalid session ID".to_string())?;
    let current_conv_id = std::env::var("ANTIGRAVITY_CONVERSATION_ID").unwrap_or_default();
    if !current_conv_id.is_empty() && clean_id == current_conv_id {
        return Err("Cannot delete the live Master desktop mirror".to_string());
    }
    let resolved = resolve_forge_session_alias(&clean_id);
    remove_sango_session_id(app_root, &clean_id);
    record_deleted_session_id(app_root, &clean_id);
    if resolved != clean_id {
        remove_sango_session_id(app_root, &resolved);
        record_deleted_session_id(app_root, &resolved);
    }
    for cand in [&clean_id, &resolved] {
        if let Some(mp) = forge_thread_mirror_path(app_root, cand) {
            let _ = fs::remove_file(mp);
        }
    }
    {
        let mut meta = load_forge_session_meta(app_root);
        let mut dirty = false;
        for cand in [&clean_id, &resolved] {
            if meta.titles.remove(cand).is_some() {
                dirty = true;
            }
            if meta.session_folders.remove(cand).is_some() {
                dirty = true;
            }
        }
        if dirty {
            save_forge_session_meta(app_root, &meta);
        }
    }
    {
        let mut live = forge_live_turns_store().lock().unwrap_or_else(|e| e.into_inner());
        live.retain(|k, lt| {
            k != &clean_id && k != &resolved && lt.conv_id != clean_id && lt.conv_id != resolved
        });
    }
    {
        let matching_workers: Vec<String> = {
            let store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
            store
                .values()
                .filter(|w| {
                    w.name == clean_id
                        || w.thread_id == clean_id
                        || w.name == resolved
                        || w.thread_id == resolved
                })
                .map(|w| w.name.clone())
                .collect()
        };
        for wname in matching_workers {
            let _ = kill_managed_worker(&wname);
            let mut store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
            store.remove(&wname);
        }
    }
    notify_forge_change();
    Ok(clean_id)
}

fn is_sango_related_text(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    low.contains("sango") || low.contains("kikutoyomu")
}

fn codex_rollout_is_sango(sess_root: &Path, session_id: &str) -> bool {
    let Some(p) = find_codex_rollout_file(sess_root, session_id) else {
        return false;
    };
    let Ok(f) = fs::File::open(&p) else {
        return false;
    };
    let rdr = BufReader::new(f);
    for line in rdr.lines().take(24).map_while(Result::ok) {
        if line.contains("\"cwd\"") || line.contains("session_meta") || line.contains("turn_context") {
            let low = line.to_ascii_lowercase();
            if low.contains("kikutoyomu") || low.contains("/sango") || low.contains("sango\"") {
                return true;
            }
        }
    }
    false
}

fn list_all_sessions(app_root: &Path) -> serde_json::Value {
    let mut sessions: Vec<serde_json::Value> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let brain_root = antigravity_brain_root();
    let current_conv_id = std::env::var("ANTIGRAVITY_CONVERSATION_ID").unwrap_or_default();
    let sango_ids = load_sango_session_ids(app_root);
    let deleted_ids = load_deleted_session_ids(app_root);

    // 1. Live Antigravity ConversationService/ListConversations (ONLY Master + `sango-forge` tagged!)
    if let Ok(v) = call_conversation_service(
        "ListConversations",
        &serde_json::json!({ "pageSize": 40, "includeArchived": false }),
    ) {
        if let Some(arr) = v.get("conversations").and_then(|x| x.as_array()) {
            for c in arr {
                let id = c.get("id").and_then(|x| x.as_str()).unwrap_or("").trim();
                if id.is_empty() {
                    continue;
                }
                let title = c
                    .pointer("/annotations/title")
                    .and_then(|x| x.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| c.pointer("/state/summary").and_then(|x| x.as_str()))
                    .unwrap_or("Untitled Session");
                let has_sango_tag = c
                    .pointer("/annotations/tags")
                    .or_else(|| c.pointer("/metadata/tags"))
                    .and_then(|x| x.as_array())
                    .map(|tags| {
                        tags.iter().any(|t| {
                            t.as_str()
                                .map(|s| s.eq_ignore_ascii_case("sango-forge") || s.eq_ignore_ascii_case("sango"))
                                .unwrap_or(false)
                        })
                    })
                    .unwrap_or(false);
                let is_master = id == current_conv_id || title.eq_ignore_ascii_case("Master");
                let is_tracked = sango_ids.contains(id);
                if !is_master && (deleted_ids.contains(id) || (!has_sango_tag && !is_tracked)) {
                    continue;
                }
                if !seen.insert(format!("agy:{}", id)) {
                    continue;
                }
                let run_state = c
                    .pointer("/state/runState")
                    .and_then(|x| x.as_str())
                    .unwrap_or("RUN_STATE_IDLE");
                let updated = c
                    .pointer("/state/updateTime")
                    .and_then(|x| x.as_str())
                    .unwrap_or("");
                let has_tr = brain_root
                    .as_ref()
                    .map(|b| b.join(id).join(".system_generated/logs/transcript.jsonl").is_file())
                    .unwrap_or(false);
                sessions.push(serde_json::json!({
                    "id": id,
                    "provider": "agy",
                    "title": truncate_chars(title, 64),
                    "running": run_state == "RUN_STATE_RUNNING",
                    "updated_at": updated,
                    "has_transcript": has_tr,
                    "is_current": id == current_conv_id,
                    "tagged": has_sango_tag || is_tracked,
                    "desktop_readonly": !agy_cli_has_conversation(id),
                }));
            }
        }
    }

    // Fallback: include Master + tracked Sango IDs from brain dir if LS didn't respond
    if sessions.is_empty() && !current_conv_id.is_empty() {
        if seen.insert(format!("agy:{}", current_conv_id)) {
            sessions.push(serde_json::json!({
                "id": current_conv_id,
                "provider": "agy",
                "title": "Master",
                "running": false,
                "updated_at": "",
                "has_transcript": true,
                "is_current": true,
                "tagged": true,
                "desktop_readonly": !agy_cli_has_conversation(&current_conv_id),
            }));
        }
    }

    // 1b. Forge-created interactive Antigravity CLI sessions (`data/forge_threads/*.json` + live turns)
    {
        let live = forge_live_turns_store().lock().unwrap_or_else(|e| e.into_inner());
        for lt in live.values() {
            let sid = if !lt.conv_id.is_empty() { lt.conv_id.clone() } else { lt.session_key.clone() };
            if deleted_ids.contains(&sid) {
                continue;
            }
            if seen.insert(format!("agy:{}", sid)) {
                sessions.push(serde_json::json!({
                    "id": sid,
                    "provider": "agy",
                    "title": truncate_chars(&lt.title, 56),
                    "running": lt.running,
                    "updated_at": lt.started_ms.to_string(),
                    "has_transcript": true,
                    "is_current": false,
                    "tagged": true,
                }));
            }
        }
    }
    let th_dir = app_root.join("data").join("forge_threads");
    if let Ok(entries) = fs::read_dir(&th_dir) {
        let mut th_files: Vec<(u128, PathBuf)> = entries
            .flatten()
            .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("json"))
            .map(|e| (file_mtime_nanos(&e.path()), e.path()))
            .collect();
        th_files.sort_by(|a, b| b.0.cmp(&a.0));
        for (_, p) in th_files.into_iter().take(15) {
            if let Ok(raw) = fs::read_to_string(&p) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                    let sid = v.get("id").and_then(|x| x.as_str()).unwrap_or("").trim();
                    let title = v.get("title").and_then(|x| x.as_str()).unwrap_or("Forge Session");
                    let upd = v.get("updated_ms").and_then(|x| x.as_u64()).unwrap_or(0);
                    if !sid.is_empty() && !deleted_ids.contains(sid) && seen.insert(format!("agy:{}", sid)) {
                        sessions.push(serde_json::json!({
                            "id": sid,
                            "provider": "agy",
                            "title": truncate_chars(title, 56),
                            "running": false,
                            "updated_at": if upd > 0 { upd.to_string() } else { String::new() },
                            "has_transcript": true,
                            "is_current": false,
                            "tagged": true,
                        }));
                    }
                }
            }
        }
    }

    // 2. Live Managed Forge GPT/Codex workers (always created inside Sango Forge!)
    {
        let store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
        for w in store.values() {
            let sid = if !w.thread_id.is_empty() { w.thread_id.clone() } else { w.name.clone() };
            if deleted_ids.contains(&sid) || deleted_ids.contains(&w.name) {
                continue;
            }
            if !seen.insert(format!("gpt:{}", sid)) {
                continue;
            }
            sessions.push(serde_json::json!({
                "id": sid,
                "worker_name": w.name,
                "provider": w.provider,
                "title": format!("{} ({})", w.name, clean_base_model_label(&w.model, "openai")),
                "model": w.model,
                "running": w.state == "working",
                "updated_at": w.last_activity_ms.to_string(),
                "has_transcript": true,
                "is_current": false,
                "tagged": true,
            }));
        }
    }

    // 3. Codex CLI sessions strictly related to Sango / kikutoyomu (or created in Forge)
    if let Ok(home) = std::env::var("HOME") {
        let codex_root = PathBuf::from(home.trim()).join(".codex");
        let idx_path = codex_root.join("session_index.jsonl");
        let sess_root = codex_root.join("sessions");
        let lines = read_tail_lines(&idx_path, 128 * 1024);
        let mut added_codex = 0usize;
        for line in lines.iter().rev() {
            if added_codex >= 12 {
                break;
            }
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
                continue;
            };
            let id = v.get("id").and_then(|x| x.as_str()).unwrap_or("").trim();
            let title = v.get("thread_name").and_then(|x| x.as_str()).unwrap_or("Codex Thread").trim();
            if id.is_empty() || title.eq_ignore_ascii_case("Guardian review") || deleted_ids.contains(id) {
                continue;
            }
            let keep = sango_ids.contains(id)
                || is_sango_related_text(title)
                || codex_rollout_is_sango(&sess_root, id);
            if !keep || !seen.insert(format!("gpt:{}", id)) {
                continue;
            }
            let updated = v.get("updated_at").and_then(|x| x.as_str()).unwrap_or("");
            sessions.push(serde_json::json!({
                "id": id,
                "provider": "gpt",
                "title": truncate_chars(title, 56),
                "model": "gpt-6.3-astra",
                "running": false,
                "updated_at": updated,
                "has_transcript": true,
                "is_current": false,
                "tagged": sango_ids.contains(id),
            }));
            added_codex += 1;
        }
    }

    let meta = load_forge_session_meta(app_root);
    for s in &mut sessions {
        let sid = s.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
        if sid.is_empty() {
            continue;
        }
        if let Some(custom_title) = meta.titles.get(&sid) {
            s["title"] = serde_json::Value::String(custom_title.clone());
        }
        let folder = meta.session_folders.get(&sid).cloned().unwrap_or_default();
        s["folder"] = serde_json::Value::String(folder);
    }

    let default_id = if !current_conv_id.is_empty() {
        current_conv_id
    } else {
        sessions
            .first()
            .and_then(|s| s.get("id").and_then(|x| x.as_str()))
            .unwrap_or("")
            .to_string()
    };

    serde_json::json!({
        "ok": true,
        "active_conv_id": default_id,
        "folders": meta.folders,
        "sessions": sessions,
    })
}

/* ================= LIVE QUOTA / USAGE API (`GET /api/forge/usage`) ================= */
fn read_codex_latest_rate_limit() -> Option<serde_json::Value> {
    let home = std::env::var("HOME").ok()?;
    let sess_root = PathBuf::from(home.trim()).join(".codex/sessions");
    if !sess_root.is_dir() {
        return None;
    }
    let mut files: Vec<(u128, PathBuf)> = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(sess_root, 0)];
    while let Some((dir, depth)) = stack.pop() {
        if depth > 4 { continue; }
        let Ok(entries) = fs::read_dir(&dir) else { continue; };
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() {
                stack.push((p, depth + 1));
            } else if p.extension().and_then(|s| s.to_str()) == Some("jsonl") {
                files.push((file_mtime_nanos(&p), p));
            }
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, p) in files.into_iter().take(10) {
        let lines = read_tail_lines(&p, 96 * 1024);
        for line in lines.iter().rev() {
            if !line.contains("\"rate_limits\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
                continue;
            };
            let Some(rl) = v.pointer("/payload/rate_limits") else {
                continue;
            };
            let Some(prim) = rl.get("primary").and_then(|x| x.as_object()) else {
                continue;
            };
            let used = prim.get("used_percent").and_then(|x| x.as_f64()).unwrap_or(0.0);
            let rem = (100.0 - used).clamp(0.0, 100.0).round() as i64;
            let win_min = prim.get("window_minutes").and_then(|x| x.as_u64()).unwrap_or(10080);
            let resets_at = prim.get("resets_at").and_then(|x| x.as_i64()).unwrap_or(0);
            let plan = rl.get("plan_type").and_then(|x| x.as_str()).unwrap_or("chatgpt");
            return Some(serde_json::json!({
                "available": true,
                "remaining_pct": rem,
                "used_pct": used.round() as i64,
                "window_minutes": win_min,
                "resets_at_epoch": resets_at,
                "plan": plan,
            }));
        }
    }
    None
}

fn load_forge_usage_cached(force: bool) -> serde_json::Value {
    static CACHE: OnceLock<Mutex<Option<(Instant, serde_json::Value)>>> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    if !force {
        if let Ok(guard) = cache.lock() {
            if let Some((at, ref val)) = *guard {
                if at.elapsed() < Duration::from_secs(60) {
                    return val.clone();
                }
            }
        }
    }

    let mut gemini_5h = serde_json::json!({ "remaining_pct": null, "reset_time": "" });
    let mut gemini_wk = serde_json::json!({ "remaining_pct": null, "reset_time": "" });
    let mut claude_5h = serde_json::json!({ "remaining_pct": null, "reset_time": "" });
    let mut claude_wk = serde_json::json!({ "remaining_pct": null, "reset_time": "" });

    if let Some(agy_bin) = find_agy_binary() {
        if let Ok(out) = Command::new(&agy_bin).args(["usage", "--json"]).output() {
            if out.status.success() {
                let raw = String::from_utf8_lossy(&out.stdout);
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(raw.trim()) {
                    if let Some(groups) = v.pointer("/command/data/groups").and_then(|x| x.as_array()) {
                        for g in groups {
                            let gname = g.get("name").and_then(|x| x.as_str()).unwrap_or("").to_ascii_lowercase();
                            let is_gem = gname.contains("gemini");
                            if let Some(buckets) = g.get("buckets").and_then(|x| x.as_array()) {
                                for b in buckets {
                                    let win = b.get("window").and_then(|x| x.as_str()).unwrap_or("");
                                    let frac = b.get("remaining_fraction").and_then(|x| x.as_f64()).unwrap_or(1.0);
                                    let pct = (frac * 100.0).clamp(0.0, 100.0).round() as i64;
                                    let rt = b.get("reset_time").and_then(|x| x.as_str()).unwrap_or("");
                                    let obj = serde_json::json!({ "remaining_pct": pct, "reset_time": rt });
                                    match (is_gem, win) {
                                        (true, "5h") => gemini_5h = obj,
                                        (true, "weekly") => gemini_wk = obj,
                                        (false, "5h") => claude_5h = obj,
                                        (false, "weekly") => claude_wk = obj,
                                        _ => {}
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let codex = read_codex_latest_rate_limit()
        .unwrap_or_else(|| serde_json::json!({ "available": false, "remaining_pct": null }));

    let val = serde_json::json!({
        "ok": true,
        "gemini": { "five_hour": gemini_5h, "weekly": gemini_wk },
        "claude": { "five_hour": claude_5h, "weekly": claude_wk },
        "codex": codex,
    });
    if let Ok(mut guard) = cache.lock() {
        *guard = Some((Instant::now(), val.clone()));
    }
    val
}

/* ================= SKILLS, PLUGINS & FILES CATALOG (`GET /api/forge/catalog`) ================= */
pub fn parse_skill_frontmatter(raw: &str, fallback_name: &str) -> (String, String) {
    let mut name = fallback_name.to_string();
    let mut desc = String::new();
    let trimmed = raw.trim_start();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some((fm, _)) = rest.split_once("\n---") {
            for line in fm.lines() {
                let l = line.trim();
                if let Some(v) = l.strip_prefix("name:") {
                    let v = v.trim().trim_matches('"').trim_matches('\'');
                    if !v.is_empty() { name = v.to_string(); }
                } else if let Some(v) = l.strip_prefix("description:") {
                    let v = v.trim().trim_matches('"').trim_matches('\'');
                    if !v.is_empty() { desc = v.to_string(); }
                }
            }
        }
    }
    (name, truncate_chars(&desc, 160))
}

fn load_forge_catalog(app_root: &Path) -> serde_json::Value {
    let mut sango_skills: Vec<serde_json::Value> = Vec::new();
    let mut plugin_skills: Vec<serde_json::Value> = Vec::new();
    let mut plugins: Vec<serde_json::Value> = Vec::new();

    if let Ok(home) = std::env::var("HOME") {
        let cfg_root = PathBuf::from(home.trim()).join(".gemini/config");
        // 1. User / Sango custom skills (`~/.gemini/config/skills/*/SKILL.md`)
        let skills_dir = cfg_root.join("skills");
        if let Ok(entries) = fs::read_dir(&skills_dir) {
            let mut items: Vec<_> = entries.flatten().collect();
            items.sort_by_key(|e| e.file_name());
            for ent in items {
                let p = ent.path().join("SKILL.md");
                if !p.is_file() { continue; }
                let folder = ent.file_name().to_string_lossy().to_string();
                let raw = fs::read_to_string(&p).unwrap_or_default();
                let (name, desc) = parse_skill_frontmatter(&raw, &folder);
                sango_skills.push(serde_json::json!({
                    "id": name,
                    "slash": format!("/{}", name),
                    "scope": "sango",
                    "description": desc,
                }));
            }
        }
        // 2. Installed plugins (`~/.gemini/config/plugins/*`)
        let plugins_dir = cfg_root.join("plugins");
        if let Ok(entries) = fs::read_dir(&plugins_dir) {
            let mut items: Vec<_> = entries.flatten().collect();
            items.sort_by_key(|e| e.file_name());
            for ent in items {
                if !ent.path().is_dir() { continue; }
                let pname = ent.file_name().to_string_lossy().to_string();
                if pname.starts_with('.') { continue; }
                let mut p_skill_cnt = 0usize;
                let p_skills_dir = ent.path().join("skills");
                if let Ok(sk_ents) = fs::read_dir(&p_skills_dir) {
                    let mut sk_list: Vec<_> = sk_ents.flatten().collect();
                    sk_list.sort_by_key(|e| e.file_name());
                    for ske in sk_list {
                        let sp = ske.path().join("SKILL.md");
                        if !sp.is_file() { continue; }
                        p_skill_cnt += 1;
                        let folder = ske.file_name().to_string_lossy().to_string();
                        let raw = fs::read_to_string(&sp).unwrap_or_default();
                        let (sname, sdesc) = parse_skill_frontmatter(&raw, &folder);
                        plugin_skills.push(serde_json::json!({
                            "id": sname,
                            "plugin": pname,
                            "scope": "plugin",
                            "description": sdesc,
                        }));
                    }
                }
                plugins.push(serde_json::json!({
                    "id": pname,
                    "mention": format!("@[plugin:{}]", pname),
                    "skill_count": p_skill_cnt,
                }));
            }
        }
        // Also discover active MCP servers from `~/.gemini/antigravity/mcp_config.json` (e.g. `spotify-dj`)
        let mcp_cfg = PathBuf::from(home.trim()).join(".gemini/antigravity/mcp_config.json");
        if let Ok(raw) = fs::read_to_string(&mcp_cfg) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(servers) = v.get("mcpServers").and_then(|x| x.as_object()) {
                    let mut keys: Vec<&String> = servers.keys().collect();
                    keys.sort();
                    for k in keys {
                        let base = k.split('_').next().unwrap_or(k.as_str()).trim();
                        if base.is_empty() {
                            continue;
                        }
                        let already = plugins.iter().any(|p| {
                            p.get("id")
                                .and_then(|x| x.as_str())
                                .map(|id| id.eq_ignore_ascii_case(base) || id.eq_ignore_ascii_case(k))
                                .unwrap_or(false)
                        });
                        if !already {
                            plugins.push(serde_json::json!({
                                "id": k,
                                "mention": format!("@[plugin:{}]", k),
                                "skill_count": 1,
                            }));
                        }
                    }
                }
            }
        }
    }

    // 3. Repo source files for `@file` autocomplete
    let mut files: Vec<String> = Vec::new();
    fn collect_repo_files(root: &Path, dir: &str, depth: usize, out: &mut Vec<String>) {
        if depth > 4 || out.len() >= 180 { return; }
        let Ok(ents) = fs::read_dir(root.join(dir)) else { return; };
        let mut items: Vec<_> = ents.flatten().collect();
        items.sort_by_key(|e| e.file_name());
        for ent in items {
            let nm = ent.file_name().to_string_lossy().to_string();
            if nm.starts_with('.') || nm == "node_modules" || nm == "target" { continue; }
            let rel = format!("{}/{}", dir, nm);
            let p = ent.path();
            if p.is_dir() {
                collect_repo_files(root, &rel, depth + 1, out);
            } else if p.is_file() {
                let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
                if matches!(ext, "rs" | "js" | "mjs" | "ts" | "css" | "html" | "toml" | "json") {
                    out.push(rel);
                }
            }
        }
    }
    collect_repo_files(app_root, "src", 0, &mut files);
    collect_repo_files(app_root, "workers", 0, &mut files);

    serde_json::json!({
        "ok": true,
        "skills": sango_skills,
        "plugin_skills": plugin_skills,
        "plugins": plugins,
        "files": files,
    })
}

fn sanitize_upload_filename(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("upload.bin");
    let clean: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .take(72)
        .collect();
    if clean.is_empty() || clean.starts_with('.') {
        "upload.png".to_string()
    } else {
        clean
    }
}

/* ================= LIVE STREAMING AGY TURNS & PERSISTENT FORGE THREADS ================= */
#[derive(Debug, Clone, Serialize)]
struct LiveAgyTurn {
    session_key: String,
    conv_id: String,
    title: String,
    model: String,
    author: String,
    running: bool,
    started_ms: u64,
    focus: String,
    user_text: String,
    media: Vec<String>,
    files: Vec<String>,
    streamed_text: String,
    error: String,
}

fn forge_live_turns_store() -> &'static Mutex<HashMap<String, LiveAgyTurn>> {
    static STORE: OnceLock<Mutex<HashMap<String, LiveAgyTurn>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn forge_session_aliases() -> &'static Mutex<HashMap<String, String>> {
    static ALIASES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    ALIASES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn resolve_forge_session_alias(id: &str) -> String {
    let aliases = forge_session_aliases().lock().unwrap_or_else(|e| e.into_inner());
    aliases.get(id).cloned().unwrap_or_else(|| id.to_string())
}

fn split_attached_files_from_user_text(raw: &str) -> (String, Vec<String>, Vec<String>) {
    let mut media_urls = Vec::new();
    let mut file_names = Vec::new();
    let Some(idx) = raw.find("\n\nAttached files:\n") else {
        return (raw.to_string(), media_urls, file_names);
    };
    let head = raw[..idx].trim_end().to_string();
    let tail = &raw[idx + "\n\nAttached files:\n".len()..];
    for line in tail.lines() {
        let l = line.trim();
        if l.is_empty() {
            continue;
        }
        let is_img = l.to_ascii_lowercase().contains("[image/");
        if is_img {
            if let (Some(lp), Some(rp)) = (l.rfind('('), l.rfind(')')) {
                if rp > lp + 1 {
                    let p = &l[lp + 1..rp];
                    if let Some(base) = sanitize_screenshot_basename(p) {
                        media_urls.push(format!("/api/forge/screenshot?name={}", base));
                        continue;
                    }
                }
            }
        }
        // Extract clean display filename from `- name (abs_path) [mime]`
        let stripped = l.strip_prefix("- ").unwrap_or(l);
        let fname = stripped
            .find(" (")
            .map(|i| stripped[..i].trim())
            .unwrap_or(stripped)
            .to_string();
        if !fname.is_empty() {
            file_names.push(fname);
        }
    }
    (head, media_urls, file_names)
}

fn agy_cli_has_conversation(conv_id: &str) -> bool {
    let Some(clean) = sanitize_session_id(conv_id) else {
        return false;
    };
    let Ok(home) = std::env::var("HOME") else {
        return false;
    };
    let cli_root = PathBuf::from(home.trim()).join(".gemini/antigravity-cli");
    cli_root.join("brain").join(&clean).is_dir()
        || cli_root.join("conversations").join(format!("{}.pb", clean)).is_file()
        || cli_root.join("conversations").join(format!("{}.db", clean)).is_file()
}

fn forge_thread_mirror_path(app_root: &Path, id: &str) -> Option<PathBuf> {
    let clean = sanitize_session_id(id)?;
    Some(app_root.join("data").join("forge_threads").join(format!("{}.json", clean)))
}

fn append_forge_thread_mirror(
    app_root: &Path,
    session_id: &str,
    title: &str,
    model: &str,
    author: &str,
    user_text: &str,
    media: &[String],
    files: &[String],
    assistant_text: &str,
    now_ms: u64,
) {
    let Some(path) = forge_thread_mirror_path(app_root, session_id) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let mut doc = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .unwrap_or_else(|| serde_json::json!({
            "id": session_id,
            "title": truncate_chars(title, 56),
            "updated_ms": now_ms,
            "turns": []
        }));
    doc["id"] = serde_json::Value::String(session_id.to_string());
    doc["updated_ms"] = serde_json::json!(now_ms);
    if doc.get("title").and_then(|x| x.as_str()).unwrap_or("").is_empty() {
        doc["title"] = serde_json::Value::String(truncate_chars(title, 56));
    }
    let clean_author = if author.trim().is_empty() { "default" } else { author.trim() };
    if let Some(turns) = doc.get_mut("turns").and_then(|x| x.as_array_mut()) {
        let base_step = turns.len() as u64 + 1;
        if !user_text.trim().is_empty() || !media.is_empty() || !files.is_empty() {
            turns.push(serde_json::json!({
                "step": base_step,
                "role": "user",
                "author": clean_author,
                "created_at": now_ms.to_string(),
                "text": user_text,
                "media": media,
                "files": files,
            }));
        }
        if !assistant_text.trim().is_empty() {
            turns.push(serde_json::json!({
                "step": base_step + 1,
                "role": "assistant",
                "created_at": now_ms.to_string(),
                "model": model,
                "model_label": human_model_label(model),
                "text": assistant_text,
                "thinking": "",
                "tool_calls": [],
            }));
        }
    }
    if let Ok(raw) = serde_json::to_string_pretty(&doc) {
        let _ = fs::write(&path, raw);
    }
}

fn read_agy_transcript(app_root: &Path, conv_id: &str, max_turns: usize) -> serde_json::Value {
    let Some(raw_clean) = sanitize_session_id(conv_id) else {
        return serde_json::json!({ "ok": false, "error": "Invalid session id" });
    };
    let clean_id = resolve_forge_session_alias(&raw_clean);
    let mut conv_dir = antigravity_brain_root().map(|b| b.join(&clean_id));
    let mut tr_path = conv_dir.as_ref().map(|d| d.join(".system_generated/logs/transcript.jsonl"));
    // Also check ~/.gemini/antigravity-cli/brain/<id>/ for CLI-created conversations!
    if !tr_path.as_ref().map(|p| p.is_file()).unwrap_or(false) {
        if let Ok(home) = std::env::var("HOME") {
            let cli_dir = PathBuf::from(home.trim()).join(".gemini/antigravity-cli/brain").join(&clean_id);
            let cli_tr = cli_dir.join(".system_generated/logs/transcript.jsonl");
            if cli_tr.is_file() {
                conv_dir = Some(cli_dir);
                tr_path = Some(cli_tr);
            }
        }
    }

    let lines = tr_path
        .as_ref()
        .filter(|p| p.is_file())
        .map(|p| read_tail_lines(p, 1200 * 1024))
        .unwrap_or_default();

    let mut turns: Vec<serde_json::Value> = Vec::new();
    let mut latest_model = String::new();
    let mut latest_model_label = String::new();
    let mut total_in_tokens = 0u64;
    let mut total_out_tokens = 0u64;
    let mut total_cache_tokens = 0u64;
    let mut live_steps: Vec<serde_json::Value> = Vec::new();
    let mut live_focus = String::new();
    let mut live_focus_at = String::new();
    let mut last_user_at = String::new();

    for line in &lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        let step_type = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
        let step_idx = v.get("step_index").and_then(|x| x.as_u64()).unwrap_or(0);
        let created_at = v.get("created_at").and_then(|x| x.as_str()).unwrap_or("");

        if step_type == "USER_INPUT" {
            let raw_content = v.get("content").and_then(|x| x.as_str()).unwrap_or("");
            let (clean_text, mut media_urls, file_names) =
                split_attached_files_from_user_text(&extract_user_request_text(raw_content));
            if !created_at.is_empty() {
                last_user_at = created_at.to_string();
            }
            if let Some(arr) = v.get("media").and_then(|x| x.as_array()) {
                for m in arr {
                    if let Some(uri) = m.get("uri").and_then(|x| x.as_str()) {
                        if let Some(base) = sanitize_screenshot_basename(uri) {
                            media_urls.push(format!("/api/forge/screenshot?conv={}&name={}", clean_id, base));
                        }
                    }
                }
            }
            if !clean_text.is_empty() || !media_urls.is_empty() || !file_names.is_empty() {
                turns.push(serde_json::json!({
                    "step": step_idx,
                    "role": "user",
                    "author": "default",
                    "created_at": created_at,
                    "text": clean_text,
                    "media": media_urls,
                    "files": file_names,
                }));
            }
        } else if step_type == "PLANNER_RESPONSE" {
            let model = v.get("model").and_then(|x| x.as_str()).unwrap_or("").trim();
            if !model.is_empty() {
                latest_model = model.to_string();
                latest_model_label = human_model_label(model);
            }
            let in_tok = v.get("input_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
            let out_tok = v.get("output_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
            let cache_tok = v.get("cache_read_tokens").and_then(|x| x.as_u64()).unwrap_or(0);
            if in_tok > 0 { total_in_tokens = in_tok; }
            if out_tok > 0 { total_out_tokens += out_tok; }
            if cache_tok > 0 { total_cache_tokens = cache_tok; }

            let text = v.get("content").and_then(|x| x.as_str()).unwrap_or("").trim();
            let thinking = v.get("thinking").and_then(|x| x.as_str()).unwrap_or("").trim();
            let mut tools: Vec<serde_json::Value> = Vec::new();
            if let Some(calls) = v.get("tool_calls").and_then(|x| x.as_array()) {
                for tc in calls {
                    let tname = tc.get("name").and_then(|x| x.as_str()).unwrap_or("").trim();
                    if tname.is_empty() {
                        continue;
                    }
                    let args = tc.get("args");
                    // Extract live Antigravity `update_steps` checklist & `update_focus`!
                    if tname == "update_steps" {
                        if let Some(steps_val) = args.and_then(|a| a.get("steps")) {
                            let parsed_steps = if let Some(arr) = steps_val.as_array() {
                                Some(arr.clone())
                            } else if let Some(s) = steps_val.as_str() {
                                serde_json::from_str::<Vec<serde_json::Value>>(s).ok()
                            } else {
                                None
                            };
                            if let Some(arr) = parsed_steps {
                                live_steps = arr;
                            }
                        }
                    } else if tname == "update_focus" {
                        if let Some(fval) = args.and_then(|a| a.get("focus")) {
                            let f = unquote_maybe_json_str(fval);
                            if !f.is_empty() {
                                live_focus = f;
                                live_focus_at = created_at.to_string();
                            }
                        }
                    }
                    let raw_sum = args
                        .and_then(|a| {
                            a.get("toolSummary")
                                .or_else(|| a.get("focus"))
                                .or_else(|| a.get("Path"))
                                .or_else(|| a.get("TargetFile"))
                                .or_else(|| a.get("CommandLine"))
                                .or_else(|| a.get("query"))
                        })
                        .map(unquote_maybe_json_str)
                        .unwrap_or_default();
                    let rel_path = normalize_repo_rel_path(&raw_sum).unwrap_or_default();
                    let sum = if !rel_path.is_empty() {
                        rel_path.clone()
                    } else {
                        truncate_chars(&raw_sum, 84)
                    };
                    tools.push(serde_json::json!({
                        "name": tname,
                        "summary": sum,
                        "path": rel_path,
                    }));
                }
            }
            if !text.is_empty() || !thinking.is_empty() || !tools.is_empty() {
                turns.push(serde_json::json!({
                    "step": step_idx,
                    "role": "assistant",
                    "created_at": created_at,
                    "model": model,
                    "model_label": human_model_label(model),
                    "text": text,
                    "thinking": truncate_chars(thinking, 1200),
                    "tool_calls": tools,
                    "errors": Vec::<String>::new(),
                    "input_tokens": in_tok,
                    "cache_read_tokens": cache_tok,
                    "output_tokens": out_tok,
                }));
            }
        } else if step_type == "GENERIC" {
            let status = v.get("status").and_then(|x| x.as_str()).unwrap_or("");
            let err_field = v.get("error").and_then(|x| x.as_str()).unwrap_or("").trim();
            if status.eq_ignore_ascii_case("ERROR") || !err_field.is_empty() {
                let raw_err = if !err_field.is_empty() {
                    err_field
                } else {
                    v.get("content").and_then(|x| x.as_str()).unwrap_or("Tool execution failed").trim()
                };
                let clean_err = truncate_chars(raw_err, 320);
                if let Some(last) = turns.last_mut() {
                    if last.get("role").and_then(|x| x.as_str()) == Some("assistant") {
                        if let Some(arr) = last.get_mut("errors").and_then(|x| x.as_array_mut()) {
                            arr.push(serde_json::Value::String(clean_err));
                        } else {
                            last["errors"] = serde_json::json!([clean_err]);
                        }
                        continue;
                    }
                }
                turns.push(serde_json::json!({
                    "step": step_idx,
                    "role": "assistant",
                    "created_at": created_at,
                    "model": latest_model,
                    "model_label": latest_model_label,
                    "text": "",
                    "thinking": "",
                    "tool_calls": Vec::<serde_json::Value>::new(),
                    "errors": [clean_err],
                }));
            }
        }
    }

    // Merge Forge local thread mirror (`data/forge_threads/<id>.json`) for empty transcript OR per-message Sango sender attribution
    if let Some(mp) = forge_thread_mirror_path(app_root, &clean_id) {
        if let Ok(raw) = fs::read_to_string(&mp) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(arr) = v.get("turns").and_then(|x| x.as_array()) {
                    if turns.is_empty() {
                        turns = arr.clone();
                    } else {
                        let mirror_users: Vec<(&str, &str)> = arr
                            .iter()
                            .filter(|t| t.get("role").and_then(|x| x.as_str()) == Some("user"))
                            .map(|t| {
                                (
                                    t.get("text").and_then(|x| x.as_str()).unwrap_or("").trim(),
                                    t.get("author").and_then(|x| x.as_str()).unwrap_or("default"),
                                )
                            })
                            .collect();
                        let mut m_idx = 0usize;
                        for t in &mut turns {
                            if t.get("role").and_then(|x| x.as_str()) == Some("user") {
                                let txt = t.get("text").and_then(|x| x.as_str()).unwrap_or("").trim();
                                if let Some((_, auth)) = mirror_users
                                    .iter()
                                    .skip(m_idx)
                                    .find(|(mt, _)| !mt.is_empty() && (*mt == txt || txt.starts_with(mt)))
                                {
                                    t["author"] = serde_json::Value::String((*auth).to_string());
                                    m_idx += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if turns.len() > max_turns {
        let drop_n = turns.len() - max_turns;
        turns.drain(0..drop_n);
    }

    // Check active live streaming turn from Forge (`forge_live_turns_store`)
    let live_turn_opt = {
        let store = forge_live_turns_store().lock().unwrap_or_else(|e| e.into_inner());
        store
            .values()
            .find(|lt| lt.session_key == clean_id || lt.conv_id == clean_id)
            .cloned()
    };

    // Determine whether all live_steps are done (hide card cleanly when idle & completed)
    let has_active_step = live_steps.iter().any(|s| {
        let st = s.get("status").and_then(|x| x.as_str()).unwrap_or("");
        st == "in_progress" || st == "pending"
    });
    let live_turn_json = if let Some(lt) = live_turn_opt {
        serde_json::json!({
            "running": lt.running,
            "started_ms": lt.started_ms,
            "focus": lt.focus,
            "author": lt.author,
            "user_text": lt.user_text,
            "media": lt.media,
            "files": lt.files,
            "streamed_text": lt.streamed_text,
            "error": lt.error,
            "conv_id": lt.conv_id,
            "steps": [],
        })
    } else if has_active_step {
        serde_json::json!({
            "running": true,
            "started_at": if !last_user_at.is_empty() { last_user_at } else { live_focus_at },
            "focus": live_focus,
            "steps": live_steps,
            "streamed_text": "",
            "error": "",
        })
    } else {
        serde_json::Value::Null
    };

    // Live background tasks & artifacts in brain dir (if present)
    let mut tasks: Vec<serde_json::Value> = Vec::new();
    let mut artifacts: Vec<serde_json::Value> = Vec::new();
    if let Some(ref cdir) = conv_dir {
        let tasks_dir = cdir.join(".system_generated/tasks");
        if let Ok(entries) = fs::read_dir(&tasks_dir) {
            let mut tfiles: Vec<(u128, PathBuf)> = entries
                .flatten()
                .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("log"))
                .map(|e| (file_mtime_nanos(&e.path()), e.path()))
                .collect();
            tfiles.sort_by(|a, b| b.0.cmp(&a.0));
            for (_, p) in tfiles.into_iter().take(8) {
                let fname = p.file_stem().and_then(|s| s.to_str()).unwrap_or("task").to_string();
                let tail = read_tail_lines(&p, 2048);
                let preview: Vec<String> = tail.into_iter().rev().take(4).rev().collect();
                let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                tasks.push(serde_json::json!({
                    "id": fname,
                    "size": size,
                    "tail": preview,
                }));
            }
        }
        if let Ok(entries) = fs::read_dir(cdir) {
            let mut afiles: Vec<(u128, String)> = entries
                .flatten()
                .filter_map(|e| {
                    let p = e.path();
                    if !p.is_file() { return None; }
                    let ext = p.extension()?.to_str()?;
                    if ext == "md" || ext == "html" {
                        Some((file_mtime_nanos(&p), e.file_name().to_string_lossy().to_string()))
                    } else {
                        None
                    }
                })
                .collect();
            afiles.sort_by(|a, b| b.0.cmp(&a.0));
            for (_, name) in afiles.into_iter().take(10) {
                artifacts.push(serde_json::json!({ "name": name }));
            }
        }
    }

    let is_desktop_readonly = !agy_cli_has_conversation(&clean_id)
        && !clean_id.starts_with("forge-agy-")
        && live_turn_json.get("conv_id").is_none();

    serde_json::json!({
        "ok": true,
        "id": clean_id,
        "provider": "agy",
        "desktop_readonly": is_desktop_readonly,
        "model": latest_model,
        "model_label": latest_model_label,
        "tokens": {
            "input": total_in_tokens,
            "cache_read": total_cache_tokens,
            "output": total_out_tokens,
        },
        "live_turn": live_turn_json,
        "turns": turns,
        "tasks": tasks,
        "artifacts": artifacts,
    })
}

fn read_codex_transcript(session_id: &str) -> serde_json::Value {
    let Some(clean_id) = sanitize_session_id(session_id) else {
        return serde_json::json!({ "ok": false, "error": "Invalid session id" });
    };
    let store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
    let hit = store
        .values()
        .find(|w| w.name == clean_id || w.thread_id == clean_id)
        .cloned();
    drop(store);

    if let Some(w) = hit {
        let mut turns: Vec<serde_json::Value> = Vec::new();
        for p in &w.recent_posts {
            if let Some(rest) = p.text.strip_prefix("__USER__") {
                let (author_id, user_txt) = if let Some(after_br) = rest.strip_prefix('[') {
                    if let Some(end) = after_br.find("]:") {
                        (&after_br[..end], &after_br[end + 2..])
                    } else {
                        ("default", rest.strip_prefix(':').unwrap_or(rest))
                    }
                } else {
                    ("default", rest.strip_prefix(':').unwrap_or(rest))
                };
                let (clean_u, u_media, u_files) = split_attached_files_from_user_text(user_txt);
                turns.push(serde_json::json!({
                    "step": p.seq,
                    "role": "user",
                    "author": if author_id.is_empty() { "default" } else { author_id },
                    "created_at": p.time,
                    "text": clean_u,
                    "media": u_media,
                    "files": u_files,
                }));
            } else {
                turns.push(serde_json::json!({
                    "step": p.seq,
                    "role": "assistant",
                    "created_at": p.time,
                    "model": w.model,
                    "model_label": human_model_label(&w.model),
                    "text": p.text,
                    "thinking": "",
                    "tool_calls": [],
                }));
            }
        }
        if turns.is_empty() && !w.task.is_empty() {
            let (clean_u, u_media, u_files) = split_attached_files_from_user_text(&w.task);
            turns.push(serde_json::json!({
                "step": 1,
                "role": "user",
                "author": "default",
                "created_at": w.last_activity_ms.to_string(),
                "text": clean_u,
                "media": u_media,
                "files": u_files,
            }));
        }
        return serde_json::json!({
            "ok": true,
            "id": clean_id,
            "worker_name": w.name,
            "provider": "gpt",
            "model": w.model,
            "model_label": human_model_label(&w.model),
            "running": w.state == "working",
            "focus": w.focus,
            "preview_log": w.preview_log,
            "preview_diff": w.preview_diff,
            "touched_files": w.touched_files,
            "turns": turns,
            "tasks": [],
            "artifacts": [],
        });
    }

    // Historical Codex CLI rollout file in ~/.codex/sessions/YYYY/MM/DD/rollout-...-<id>.jsonl
    if let Ok(home) = std::env::var("HOME") {
        let sess_root = PathBuf::from(home.trim()).join(".codex/sessions");
        if let Some(rollout) = find_codex_rollout_file(&sess_root, &clean_id) {
            let lines = read_tail_lines(&rollout, 420 * 1024);
            let mut turns: Vec<serde_json::Value> = Vec::new();
            let mut model = "gpt-6.3-astra".to_string();
            let mut effort = "xhigh".to_string();
            let mut pending_tools: Vec<serde_json::Value> = Vec::new();
            let mut step_n = 0u64;

            for line in &lines {
                let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
                    continue;
                };
                let ev_type = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                let ts = v.get("timestamp").and_then(|x| x.as_str()).unwrap_or("");
                let Some(pl) = v.get("payload").and_then(|x| x.as_object()) else {
                    continue;
                };
                if ev_type == "turn_context" {
                    if let Some(m) = pl.get("model").and_then(|x| x.as_str()) {
                        if !m.trim().is_empty() && !m.contains("auto-review") {
                            model = m.trim().to_string();
                        }
                    }
                    if let Some(e) = pl.get("effort").and_then(|x| x.as_str()) {
                        if !e.trim().is_empty() {
                            effort = e.trim().to_string();
                        }
                    }
                    continue;
                }
                if ev_type != "response_item" {
                    continue;
                }
                let pt = pl.get("type").and_then(|x| x.as_str()).unwrap_or("");
                if pt == "function_call" || pt == "custom_tool_call" {
                    let tname = pl.get("name").and_then(|x| x.as_str()).unwrap_or("tool");
                    let args_s = pl.get("arguments").or_else(|| pl.get("input")).and_then(|x| x.as_str()).unwrap_or("");
                    pending_tools.push(serde_json::json!({
                        "name": tname,
                        "summary": truncate_chars(args_s.trim(), 72),
                        "path": "",
                    }));
                } else if pt == "message" {
                    let role = pl.get("role").and_then(|x| x.as_str()).unwrap_or("");
                    if role != "user" && role != "assistant" {
                        continue;
                    }
                    let mut text_parts: Vec<String> = Vec::new();
                    if let Some(arr) = pl.get("content").and_then(|x| x.as_array()) {
                        for item in arr {
                            if let Some(t) = item.get("text").and_then(|x| x.as_str()) {
                                let tt = t.trim();
                                if tt.is_empty()
                                    || tt.starts_with("<environment_context>")
                                    || tt.starts_with("<permissions")
                                    || tt.starts_with("<collaboration_mode")
                                    || tt.starts_with("# AGENTS.md")
                                    || tt.starts_with("<turn_aborted>")
                                {
                                    continue;
                                }
                                text_parts.push(tt.to_string());
                            }
                        }
                    }
                    let combined = text_parts.join("\n\n");
                    if combined.is_empty() && pending_tools.is_empty() {
                        continue;
                    }
                    step_n += 1;
                    if role == "user" {
                        turns.push(serde_json::json!({
                            "step": step_n,
                            "role": "user",
                            "created_at": ts,
                            "text": combined,
                            "media": [],
                        }));
                    } else {
                        let tools = std::mem::take(&mut pending_tools);
                        turns.push(serde_json::json!({
                            "step": step_n,
                            "role": "assistant",
                            "created_at": ts,
                            "model": model,
                            "model_label": human_model_label(&model),
                            "text": combined,
                            "thinking": "",
                            "tool_calls": tools,
                        }));
                    }
                }
            }
            if turns.len() > 80 {
                let drop_n = turns.len() - 80;
                turns.drain(0..drop_n);
            }
            return serde_json::json!({
                "ok": true,
                "id": clean_id,
                "provider": "gpt",
                "model": model,
                "model_label": human_model_label(&model),
                "effort": effort,
                "running": false,
                "turns": turns,
                "tasks": [],
                "artifacts": [],
            });
        }
    }

    serde_json::json!({
        "ok": true,
        "id": clean_id,
        "provider": "gpt",
        "model": "gpt-6.3-astra",
        "model_label": "GPT-6.3 Astra",
        "running": false,
        "turns": [],
        "tasks": [],
        "artifacts": [],
    })
}

fn find_codex_rollout_file(root: &Path, session_id: &str) -> Option<PathBuf> {
    if !root.is_dir() || session_id.len() < 8 {
        return None;
    }
    let mut stack: Vec<(PathBuf, usize)> = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        if depth > 4 {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for ent in entries.flatten() {
            let p = ent.path();
            if p.is_dir() {
                stack.push((p, depth + 1));
            } else if p.is_file() {
                let fname = ent.file_name().to_string_lossy().to_string();
                if fname.ends_with(".jsonl") && fname.contains(session_id) {
                    return Some(p);
                }
            }
        }
    }
    None
}

fn forge_query_param(raw_url: &str, key: &str) -> Option<String> {
    let (_, query) = raw_url.split_once('?')?;
    for pair in query.split('&') {
        let Some((k, v)) = pair.split_once('=') else {
            continue;
        };
        if k == key {
            return Some(percent_decode_simple(v));
        }
    }
    None
}

fn percent_decode_simple(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
        } else if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(b) = u8::from_str_radix(hex, 16) {
                    out.push(b);
                    i += 3;
                    continue;
                }
            }
            out.push(bytes[i]);
            i += 1;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn collect_git_review(app_root: &Path) -> serde_json::Value {
    let branch = Command::new("git")
        .args(["branch", "--show-current"])
        .current_dir(app_root)
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|| "main".to_string());

    let mut stat_map: HashMap<String, (usize, usize)> = HashMap::new();
    if let Ok(out) = Command::new("git")
        .args(["diff", "--numstat", "HEAD"])
        .current_dir(app_root)
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let parts: Vec<&str> = line.split('\t').collect();
                if parts.len() >= 3 {
                    let p = parts[2].trim().to_string();
                    let a = parts[0].parse::<usize>().unwrap_or(0);
                    let r = parts[1].parse::<usize>().unwrap_or(0);
                    stat_map.insert(p, (a, r));
                }
            }
        }
    }

    let mut raw_entries: Vec<(u8, String, String)> = Vec::new();
    if let Ok(out) = Command::new("git")
        .args(["status", "--porcelain"])
        .current_dir(app_root)
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                if line.len() < 4 {
                    continue;
                }
                let code = line[0..2].trim().to_string();
                let raw_path = line[3..]
                    .split(" -> ")
                    .last()
                    .unwrap_or(&line[3..])
                    .trim()
                    .trim_matches('"')
                    .to_string();
                // Skip non-code bulk media/binary noise so Review surfaces real source diffs first
                if raw_path.starts_with("media/")
                    || raw_path.ends_with(".zst")
                    || raw_path.ends_with(".prev")
                    || raw_path == "kiku"
                {
                    continue;
                }
                let is_code = raw_path.starts_with("src/")
                    || raw_path.starts_with("scripts/")
                    || raw_path.starts_with("workers/")
                    || raw_path.ends_with(".rs")
                    || raw_path.ends_with(".js")
                    || raw_path.ends_with(".mjs")
                    || raw_path.ends_with(".css")
                    || raw_path.ends_with(".html")
                    || raw_path.ends_with(".toml");
                let prio: u8 = if is_code && code != "D" {
                    0
                } else if code != "D" && code != "??" {
                    1
                } else if is_code {
                    2
                } else {
                    3
                };
                raw_entries.push((prio, code, raw_path));
            }
        }
    }
    raw_entries.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.2.cmp(&b.2)));

    let mut files: Vec<serde_json::Value> = Vec::new();
    let mut total_added = 0usize;
    let mut total_removed = 0usize;

    for (_, code, raw_path) in raw_entries.into_iter().take(28) {
        let (added, removed) = stat_map.get(&raw_path).copied().unwrap_or((0, 0));
        total_added += added;
        total_removed += removed;

        let diff = Command::new("git")
            .args(["diff", "-U2", "--no-color", "--", &raw_path])
            .current_dir(app_root)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| {
                String::from_utf8_lossy(&o.stdout)
                    .lines()
                    .filter(|l| {
                        l.starts_with("@@")
                            || (l.starts_with('+') && !l.starts_with("+++"))
                            || (l.starts_with('-') && !l.starts_with("---"))
                            || l.starts_with(' ')
                    })
                    .take(120)
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();

        files.push(serde_json::json!({
            "path": raw_path,
            "status": code,
            "added": added,
            "removed": removed,
            "diff": diff,
        }));
    }

    serde_json::json!({
        "ok": true,
        "branch": branch,
        "total_added": total_added,
        "total_removed": total_removed,
        "files": files,
    })
}

fn spawn_agy_conversation_turn(
    app_root: PathBuf,
    entry_id: String,
    session_key: String,
    conv_id: Option<String>,
    model_override: Option<String>,
    effort_override: Option<String>,
    mode_override: Option<String>,
    author_id: String,
    user_display_text: String,
    media_urls: Vec<String>,
    file_names: Vec<String>,
    prompt_text: String,
    new_session: bool,
) {
    let now_ms = timeutil::now_unix_millis().max(0) as u64;
    let display_model = model_override
        .clone()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "gemini-4-neon-xhigh".to_string());
    let resume_cli_id = if !new_session {
        conv_id.as_deref().filter(|id| agy_cli_has_conversation(id)).map(|s| s.to_string())
    } else {
        None
    };

    let clean_author = if author_id.trim().is_empty() {
        "default".to_string()
    } else {
        author_id.trim().to_string()
    };

    {
        let mut live = forge_live_turns_store().lock().unwrap_or_else(|e| e.into_inner());
        live.insert(
            session_key.clone(),
            LiveAgyTurn {
                session_key: session_key.clone(),
                conv_id: resume_cli_id.clone().unwrap_or_default(),
                title: truncate_chars(&user_display_text, 56),
                model: display_model.clone(),
                author: clean_author.clone(),
                running: true,
                started_ms: now_ms,
                focus: "Connecting…".to_string(),
                user_text: user_display_text.clone(),
                media: media_urls.clone(),
                files: file_names.clone(),
                streamed_text: String::new(),
                error: String::new(),
            },
        );
    }
    notify_forge_change();

    thread::spawn(move || {
        let Some(agy_bin) = find_agy_binary() else {
            if let Ok(mut live) = forge_live_turns_store().lock() {
                if let Some(lt) = live.get_mut(&session_key) {
                    lt.running = false;
                    lt.error = "agy CLI not found on PATH".to_string();
                }
            }
            update_forge_inbox_entry(&app_root, &entry_id, "error", "agy_stream", None, Some("agy CLI not found"));
            notify_forge_change();
            return;
        };

        let mut cmd = Command::new(&agy_bin);
        if let Some(ref cid) = resume_cli_id {
            cmd.arg("--conversation").arg(cid);
        }
        cmd.arg("--model").arg(&display_model);
        // Only pass --effort when the model slug itself does not already encode effort
        let (_, slug_has_eff) = split_model_effort_suffix(&display_model);
        if slug_has_eff.is_none() {
            if let Some(ref eff) = effort_override {
                if matches!(eff.as_str(), "low" | "medium" | "high" | "xhigh" | "max") {
                    cmd.arg("--effort").arg(eff);
                }
            }
        }
        let md = mode_override.as_deref().unwrap_or("auto");
        if matches!(md, "accept-edits" | "auto" | "plan") {
            cmd.arg("--mode").arg(md);
        }
        // CRITICAL: `--output-format stream-json` MUST precede `--print <prompt>` because `--print` consumes its next arg as the prompt!
        cmd.arg("--output-format")
            .arg("stream-json")
            .arg("--print")
            .arg(&prompt_text)
            .current_dir(&app_root)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                if let Ok(mut live) = forge_live_turns_store().lock() {
                    if let Some(lt) = live.get_mut(&session_key) {
                        lt.running = false;
                        lt.error = format!("Spawn failed: {}", e);
                    }
                }
                update_forge_inbox_entry(&app_root, &entry_id, "error", "agy_stream", None, Some(&e.to_string()));
                notify_forge_change();
                return;
            }
        };

        let stderr_handle = child.stderr.take().map(|err_io| {
            thread::spawn(move || {
                let mut buf = String::new();
                let mut rdr = BufReader::new(err_io);
                let _ = rdr.read_to_string(&mut buf);
                buf
            })
        });

        let mut final_cid = resume_cli_id.clone().unwrap_or_default();
        let mut streamed_acc = String::new();
        let mut final_reply = String::new();

        if let Some(stdout) = child.stdout.take() {
            let rdr = BufReader::new(stdout);
            for line in rdr.lines().map_while(Result::ok) {
                let trimmed = line.trim();
                if !trimmed.starts_with('{') {
                    continue;
                }
                let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) else {
                    continue;
                };
                if let Some(cid) = v
                    .get("conversation_id")
                    .or_else(|| v.pointer("/step_update/conversation_id"))
                    .or_else(|| v.pointer("/result/conversation_id"))
                    .and_then(|x| x.as_str())
                {
                    if !cid.is_empty() {
                        final_cid = cid.to_string();
                        record_sango_session_id(&app_root, &final_cid);
                        if let Ok(mut aliases) = forge_session_aliases().lock() {
                            aliases.insert(session_key.clone(), final_cid.clone());
                        }
                    }
                }
                let ev = v.get("event").and_then(|x| x.as_str()).unwrap_or("");
                let mut next_focus: Option<String> = None;
                if ev == "init" {
                    next_focus = Some("Thinking…".to_string());
                } else if ev == "step_update" {
                    if let Some(su) = v.get("step_update") {
                        let stype = su.get("step_type").and_then(|x| x.as_str()).unwrap_or("");
                        if let Some(td) = su.get("text_delta").and_then(|x| x.as_str()) {
                            streamed_acc.push_str(td);
                            next_focus = Some("Responding…".to_string());
                        } else if let Some(th) = su.get("thinking_delta").and_then(|x| x.as_str()) {
                            if !th.trim().is_empty() {
                                next_focus = Some("Thinking…".to_string());
                            }
                        } else if !stype.is_empty() && stype != "user_input" && stype != "system_message" {
                            next_focus = Some(format!("Running {}…", stype.replace('_', " ")));
                        }
                    }
                } else if ev == "result" {
                    if let Some(resp) = v.pointer("/result/response").and_then(|x| x.as_str()) {
                        if !resp.trim().is_empty() {
                            final_reply = resp.trim().to_string();
                        }
                    }
                }
                if let Ok(mut live) = forge_live_turns_store().lock() {
                    if let Some(lt) = live.get_mut(&session_key) {
                        if !final_cid.is_empty() {
                            lt.conv_id = final_cid.clone();
                        }
                        if let Some(f) = next_focus {
                            lt.focus = f;
                        }
                        if !streamed_acc.is_empty() {
                            lt.streamed_text = streamed_acc.clone();
                        }
                    }
                }
                notify_forge_change();
            }
        }

        let ok = child.wait().map(|s| s.success()).unwrap_or(false);
        let stderr_txt = stderr_handle
            .and_then(|h| h.join().ok())
            .unwrap_or_default();
        let reply_out = if !final_reply.is_empty() {
            final_reply.clone()
        } else {
            streamed_acc.trim().to_string()
        };
        let err_msg = if ok {
            String::new()
        } else {
            stderr_txt
                .lines()
                .rev()
                .find(|l| !l.trim().is_empty())
                .map(|s| truncate_chars(s.trim(), 220))
                .unwrap_or_else(|| "Antigravity turn exited with error".to_string())
        };

        let persist_id = if !final_cid.is_empty() {
            final_cid.clone()
        } else {
            session_key.clone()
        };
        record_sango_session_id(&app_root, &persist_id);
        if persist_id != session_key {
            if let Ok(mut aliases) = forge_session_aliases().lock() {
                aliases.insert(session_key.clone(), persist_id.clone());
            }
        }
        let end_ms = timeutil::now_unix_millis().max(0) as u64;
        append_forge_thread_mirror(
            &app_root,
            &persist_id,
            &user_display_text,
            &display_model,
            &clean_author,
            &user_display_text,
            &media_urls,
            &file_names,
            if !reply_out.is_empty() { &reply_out } else { &err_msg },
            end_ms,
        );

        if let Ok(mut live) = forge_live_turns_store().lock() {
            if ok {
                live.remove(&session_key);
            } else if let Some(lt) = live.get_mut(&session_key) {
                lt.running = false;
                lt.conv_id = persist_id.clone();
                lt.focus = String::new();
                lt.error = err_msg.clone();
            }
        }

        update_forge_inbox_entry(
            &app_root,
            &entry_id,
            if ok { "replied" } else { "error" },
            "agy_stream",
            Some(&persist_id),
            Some(if !reply_out.is_empty() {
                &reply_out
            } else if ok {
                "Turn completed"
            } else {
                &err_msg
            }),
        );
        notify_forge_change();
    });
}

fn find_forge_screenshot_path(app_root: &Path, basename: &str, conv_hint: Option<&str>) -> Option<PathBuf> {
    let clean = sanitize_screenshot_basename(basename)?;
    // 0. Forge uploaded attachments in `data/forge_uploads/`
    let up = app_root.join("data").join("forge_uploads").join(&clean);
    if up.is_file() {
        return Some(up);
    }
    let check_conv_dir = |base: &Path| -> Option<PathBuf> {
        for sub in ["", ".user_uploaded", "scratch"] {
            let p = if sub.is_empty() { base.join(&clean) } else { base.join(sub).join(&clean) };
            if p.is_file() {
                return Some(p);
            }
        }
        None
    };
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(b) = antigravity_brain_root() { roots.push(b); }
    if let Some(c) = antigravity_cli_brain_root() { if !roots.contains(&c) { roots.push(c); } }

    for brain in &roots {
        if let Some(ch) = conv_hint.and_then(sanitize_session_id) {
            if let Some(hit) = check_conv_dir(&brain.join(&ch)) { return Some(hit); }
        }
        let tmp = brain.join("tempmediaStorage").join(&clean);
        if tmp.is_file() { return Some(tmp); }
        if let Ok(cur) = std::env::var("ANTIGRAVITY_CONVERSATION_ID") {
            if let Some(cid) = sanitize_session_id(&cur) {
                if let Some(hit) = check_conv_dir(&brain.join(&cid)) { return Some(hit); }
            }
        }
        if let Some((conv_id, _)) = find_latest_swarm_dir(brain) {
            if let Some(hit) = check_conv_dir(&brain.join(&conv_id)) { return Some(hit); }
        }
        if let Ok(entries) = fs::read_dir(brain) {
            for ent in entries.flatten().take(24) {
                if let Some(hit) = check_conv_dir(&ent.path()) { return Some(hit); }
            }
        }
    }
    None
}

// ================= REQUEST HANDLER =================

#[derive(Deserialize, Clone, Debug)]
struct ForgeAttachment {
    #[serde(default)]
    name: String,
    #[serde(default)]
    path: String,
    #[serde(default)]
    mime: String,
}

#[derive(Deserialize)]
struct ForgeUploadReq {
    #[serde(default)]
    filename: String,
    #[serde(default)]
    mime: String,
    #[serde(default)]
    data_b64: String,
}

#[derive(Deserialize)]
struct ForgePromptReq {
    #[serde(default)]
    text: String,
    #[serde(default)]
    context: Option<ForgePromptContext>,
    #[serde(default)]
    attachments: Vec<ForgeAttachment>,
    #[serde(default)]
    mode: String,
    #[serde(default)]
    provider: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    effort: String,
    #[serde(default)]
    fast_mode: Option<bool>,
    #[serde(default)]
    conversation_id: String,
    #[serde(default)]
    new_session: bool,
    #[serde(default)]
    worktree: bool,
}

#[derive(Deserialize)]
struct ForgeWorkerReq {
    #[serde(default)]
    action: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    provider: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    effort: String,
    #[serde(default)]
    fast_mode: Option<bool>,
    #[serde(default)]
    prompt: String,
    #[serde(default)]
    worktree: bool,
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
        let focus_conv = forge_query_param(req.url(), "conv").filter(|s| !s.is_empty());
        let val = build_forge_state_value(&app_root, focus_conv.as_deref());
        respond_json(req, 200, &val);
        return;
    }

    // 1b. GET /api/forge/stream (True Pure-Rust SSE)
    if method == Method::Get && path_only == "/api/forge/stream" {
        let focus_conv = forge_query_param(req.url(), "conv").filter(|s| !s.is_empty());
        let reader = ForgeSseReader::new(app_root, focus_conv);
        let headers = vec![
            Header::from_bytes(&b"Content-Type"[..], &b"text/event-stream; charset=utf-8"[..]).unwrap(),
            Header::from_bytes(&b"Cache-Control"[..], &b"no-cache, no-transform"[..]).unwrap(),
            Header::from_bytes(&b"X-Accel-Buffering"[..], &b"no"[..]).unwrap(),
        ];
        let resp = Response::new(StatusCode(200), headers, reader, None, None)
            .with_chunked_threshold(1);
        let _ = req.respond(resp);
        return;
    }

    // 1c. GET /api/forge/screenshot?name=<basename>&conv=<optional_id>
    if method == Method::Get && path_only == "/api/forge/screenshot" {
        let raw_url = req.url().to_string();
        let name = forge_query_param(&raw_url, "name").unwrap_or_default();
        let conv = forge_query_param(&raw_url, "conv");
        let Some(path) = find_forge_screenshot_path(&app_root, &name, conv.as_deref()) else {
            return respond_err(req, 404, "Screenshot not found");
        };
        let Ok(bytes) = fs::read(&path) else {
            return respond_err(req, 404, "Screenshot unreadable");
        };
        let low = name.to_ascii_lowercase();
        let ct = if low.ends_with(".jpg") || low.ends_with(".jpeg") {
            "image/jpeg"
        } else if low.ends_with(".webp") {
            "image/webp"
        } else if low.ends_with(".gif") {
            "image/gif"
        } else if low.ends_with(".svg") {
            "image/svg+xml"
        } else if low.ends_with(".pdf") {
            "application/pdf"
        } else if low.ends_with(".png") {
            "image/png"
        } else {
            "application/octet-stream"
        };
        let headers = vec![
            Header::from_bytes(&b"Content-Type"[..], ct.as_bytes()).unwrap(),
            Header::from_bytes(&b"Cache-Control"[..], &b"private, max-age=30"[..]).unwrap(),
        ];
        let mut resp = Response::from_data(bytes).with_status_code(StatusCode(200));
        for h in headers {
            resp.add_header(h);
        }
        let _ = req.respond(resp);
        return;
    }

    // 1d. GET /api/forge/sessions (Strictly Sango-scoped Master + tagged AGY + Sango Codex threads)
    if method == Method::Get && path_only == "/api/forge/sessions" {
        let val = list_all_sessions(&app_root);
        respond_json(req, 200, &val);
        return;
    }

    // 1d-del. DELETE /api/forge/sessions/:id (Delete/hide a Forge thread)
    if method == Method::Delete && path_only.starts_with("/api/forge/sessions/") {
        let raw_id = path_only.trim_start_matches("/api/forge/sessions/");
        match delete_forge_session(&app_root, raw_id) {
            Ok(id) => respond_json(req, 200, &serde_json::json!({ "ok": true, "id": id })),
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // 1d-meta. POST /api/forge/sessions/meta (Rename threads, create/rename/delete folders, move thread to folder)
    if method == Method::Post && path_only == "/api/forge/sessions/meta" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: ForgeSessionMetaReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => return respond_err(req, 400, "Invalid JSON payload"),
        };
        match update_forge_session_meta(&app_root, &parsed) {
            Ok(v) => respond_json(req, 200, &v),
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // 1e. GET /api/forge/transcript?id=<id>&provider=<agy|gpt>&limit=<n>
    if method == Method::Get && path_only == "/api/forge/transcript" {
        let raw_url = req.url().to_string();
        let id = forge_query_param(&raw_url, "id")
            .filter(|s| !s.trim().is_empty())
            .or_else(|| std::env::var("ANTIGRAVITY_CONVERSATION_ID").ok())
            .unwrap_or_default();
        let provider = forge_query_param(&raw_url, "provider").unwrap_or_else(|| "agy".to_string());
        let limit = forge_query_param(&raw_url, "limit")
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(60)
            .clamp(10, 120);
        let val = if provider.eq_ignore_ascii_case("gpt") {
            read_codex_transcript(&id)
        } else {
            read_agy_transcript(&app_root, &id, limit)
        };
        respond_json(req, 200, &val);
        return;
    }

    // 1f. GET /api/forge/models (Deduplicated base models across Gemini, Claude & ChatGPT)
    if method == Method::Get && path_only == "/api/forge/models" {
        let val = load_models_catalog_cached();
        respond_json(req, 200, &val);
        return;
    }

    // 1g. GET /api/forge/review (Live git diff per modified file + branch)
    if method == Method::Get && path_only == "/api/forge/review" {
        let val = collect_git_review(&app_root);
        respond_json(req, 200, &val);
        return;
    }

    // 1h. GET /api/forge/usage (Live Antigravity Gemini/Claude 5h+Weekly & Codex single quota)
    if method == Method::Get && path_only == "/api/forge/usage" {
        let raw_url = req.url().to_string();
        let force = forge_query_param(&raw_url, "refresh")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let val = load_forge_usage_cached(force);
        respond_json(req, 200, &val);
        return;
    }

    // 1i. GET /api/forge/catalog (Live Sango Skills, Installed Plugins & Repo Files for / and @)
    if method == Method::Get && path_only == "/api/forge/catalog" {
        let val = load_forge_catalog(&app_root);
        respond_json(req, 200, &val);
        return;
    }

    // 1j. GET /api/forge/graph (Slice 2: Real Rust-parsed static AST codebase graph)
    if method == Method::Get && path_only == "/api/forge/graph" {
        static GRAPH_CACHE: OnceLock<Mutex<Option<(Instant, serde_json::Value)>>> = OnceLock::new();
        let raw_url = req.url().to_string();
        let force = forge_query_param(&raw_url, "refresh")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        let cache = GRAPH_CACHE.get_or_init(|| Mutex::new(None));
        if !force {
            if let Ok(guard) = cache.lock() {
                if let Some((at, ref val)) = *guard {
                    if at.elapsed() < Duration::from_secs(15) {
                        respond_json(req, 200, val);
                        return;
                    }
                }
            }
        }
        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        let payload = super::forge_graph::build_static_ast_graph(&app_root, now_ms);
        let val = serde_json::to_value(&payload).unwrap_or_else(|_| serde_json::json!({ "ok": false }));
        if let Ok(mut guard) = cache.lock() {
            *guard = Some((Instant::now(), val.clone()));
        }
        respond_json(req, 200, &val);
        return;
    }

    // 1k. POST /api/forge/upload (File Upload & Clipboard Image Paste -> data/forge_uploads/)
    if method == Method::Post && path_only == "/api/forge/upload" {
        use base64::Engine as _;
        let mut raw_buf = Vec::new();
        if req.as_reader().take(16 * 1024 * 1024).read_to_end(&mut raw_buf).is_err() {
            return respond_err(req, 400, "Failed to read upload body");
        }
        let parsed: ForgeUploadReq = match serde_json::from_slice(&raw_buf) {
            Ok(p) => p,
            Err(_) => return respond_err(req, 400, "Invalid upload JSON"),
        };
        let b64_clean = parsed
            .data_b64
            .split_once(",")
            .map(|(_, b)| b)
            .unwrap_or(&parsed.data_b64)
            .trim();
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64_clean) else {
            return respond_err(req, 400, "Invalid base64 payload");
        };
        if bytes.is_empty() || bytes.len() > 12 * 1024 * 1024 {
            return respond_err(req, 400, "File must be between 1 byte and 12 MB");
        }
        let safe = sanitize_upload_filename(&parsed.filename);
        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        let stored_name = format!("{}_{}", now_ms, safe);
        let up_dir = app_root.join("data").join("forge_uploads");
        let _ = fs::create_dir_all(&up_dir);
        let abs_path = up_dir.join(&stored_name);
        if fs::write(&abs_path, &bytes).is_err() {
            return respond_err(req, 500, "Failed to store upload");
        }
        let rel_path = format!("data/forge_uploads/{}", stored_name);
        let url = format!("/api/forge/screenshot?name={}", stored_name);
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "name": safe,
                "stored_name": stored_name,
                "path": rel_path,
                "abs_path": abs_path.to_string_lossy(),
                "mime": parsed.mime,
                "size": bytes.len(),
                "url": url,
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

    // 3. POST /api/forge/prompt (Lead Architect 1:1 with Auto-Routing AGY + ChatGPT/Codex)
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
        let model_trimmed = parsed.model.trim().to_string();
        let effort_trimmed = parsed.effort.trim().to_ascii_lowercase();
        let mode_trimmed = parsed.mode.trim().to_ascii_lowercase();
        let conv_trimmed = parsed.conversation_id.trim().to_string();
        let mode = match mode_trimmed.as_str() {
            "accept-edits" | "auto" | "plan" | "direct" | "swarm" => mode_trimmed.clone(),
            _ => "auto".to_string(),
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

        let providers = check_providers_status();
        let model_low = model_trimmed.to_ascii_lowercase();
        let explicit_provider = if model_low.starts_with("gpt-")
            || model_low.starts_with("o3")
            || model_low.starts_with("o4")
            || model_low.starts_with("codex")
        {
            "gpt"
        } else if !model_low.is_empty() {
            "agy"
        } else {
            parsed.provider.as_str()
        };
        let chosen_provider = decide_auto_provider(
            explicit_provider,
            &clean_text,
            parsed.context.as_ref(),
            providers.gpt.logged_in,
        );
        let dry_run = std::env::var("SANGO_FORGE_DRY_RUN")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);

        let avail = detect_dispatch_available();
        let (dispatch_mode, initial_status) = if dry_run {
            ("queued_for_swarmandeer", "queued_for_swarmandeer")
        } else if chosen_provider == "gpt" && providers.gpt.logged_in {
            ("codex_oauth", "dispatching")
        } else if avail == "inbox_queue" {
            ("queued_for_swarmandeer", "queued_for_swarmandeer")
        } else {
            ("agy_stream", "dispatching")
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
            provider: chosen_provider.to_string(),
            text: clean_text.clone(),
            context: parsed.context.clone(),
            status: initial_status.to_string(),
            dispatch_mode: dispatch_mode.to_string(),
            conversation_id: conv_trimmed.clone(),
            reply_preview: if initial_status == "queued_for_swarmandeer" {
                "Queued cleanly for session".to_string()
            } else {
                String::new()
            },
        };

        if let Err(e) = append_forge_inbox_entry(&app_root, &entry) {
            return respond_err(req, 500, &e);
        }

        let resolved_model = resolve_model_for_dispatch(&model_trimmed, &effort_trimmed);
        let model_opt = if resolved_model.is_empty() { None } else { Some(resolved_model.clone()) };
        let effort_opt = if effort_trimmed.is_empty() { None } else { Some(effort_trimmed.clone()) };
        let mode_opt = match mode.as_str() {
            "accept-edits" | "auto" | "plan" => Some(mode.clone()),
            _ => Some("auto".to_string()),
        };

        let mut spawned_worker = String::new();
        let mut live_session_id = String::new();
        if initial_status == "dispatching" {
            let mut prompt_body = if let Some(ref ctx) = parsed.context {
                format_dispatch_prompt(&clean_text, Some(ctx), &mode)
            } else {
                clean_text.clone()
            };
            let mut media_urls: Vec<String> = Vec::new();
            let mut file_names: Vec<String> = Vec::new();
            if !parsed.attachments.is_empty() {
                let mut att_lines: Vec<String> = Vec::new();
                for a in parsed.attachments.iter().take(8) {
                    let rel = a.path.trim();
                    let abs = app_root.join(rel);
                    att_lines.push(format!("- {} ({}) [{}]", a.name.trim(), abs.to_string_lossy(), a.mime.trim()));
                    if a.mime.trim().to_ascii_lowercase().starts_with("image/") {
                        if let Some(base) = sanitize_screenshot_basename(rel) {
                            media_urls.push(format!("/api/forge/screenshot?name={}", base));
                        }
                    } else if !a.name.trim().is_empty() {
                        file_names.push(a.name.trim().to_string());
                    }
                }
                prompt_body.push_str("\n\nAttached files:\n");
                prompt_body.push_str(&att_lines.join("\n"));
            }
            if dispatch_mode == "codex_oauth" {
                let resume_tid = if !parsed.new_session && !conv_trimmed.is_empty() {
                    Some(conv_trimmed.clone())
                } else {
                    None
                };
                // Reuse worker name if continuing a live managed GPT worker
                let existing_name = if let Some(ref tid) = resume_tid {
                    let store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
                    store
                        .values()
                        .find(|w| w.name == *tid || w.thread_id == *tid)
                        .map(|w| w.name.clone())
                } else {
                    None
                };
                let wname = existing_name.unwrap_or_else(|| next_worker_name("codex", None));
                match spawn_codex_worker(
                    app_root.clone(),
                    wname,
                    prompt_body,
                    resume_tid,
                    parsed.worktree,
                    Some(entry.id.clone()),
                    model_opt,
                    effort_opt,
                    parsed.fast_mode,
                    entry.author.clone(),
                ) {
                    Ok(nm) => {
                        live_session_id = nm.clone();
                        spawned_worker = nm;
                    }
                    Err(err) => {
                        update_forge_inbox_entry(
                            &app_root,
                            &entry.id,
                            "error",
                            "codex_oauth",
                            None,
                            Some(&err),
                        );
                    }
                }
            } else {
                let conv_opt = if parsed.new_session || conv_trimmed.is_empty() {
                    None
                } else {
                    Some(resolve_forge_session_alias(&conv_trimmed))
                };
                let can_resume_cli = conv_opt
                    .as_deref()
                    .map(agy_cli_has_conversation)
                    .unwrap_or(false);
                // NEVER silently spawn a brand-new thread when user tried to reply inside a Desktop-App-only mirror (e.g. Master)!
                if conv_opt.is_some() && !parsed.new_session && !can_resume_cli {
                    respond_json(
                        req,
                        200,
                        &serde_json::json!({
                            "ok": false,
                            "desktop_readonly": true,
                            "error": "Antigravity Desktop threads (like Master) are read-only mirrors here — start a Forge or Codex session for live multi-turn follow-ups.",
                        }),
                    );
                    return;
                }
                let skey = if can_resume_cli {
                    conv_opt.clone().unwrap()
                } else {
                    format!("forge-agy-{}", next_forge_seq())
                };
                live_session_id = skey.clone();
                spawn_agy_conversation_turn(
                    app_root,
                    entry.id.clone(),
                    skey,
                    conv_opt,
                    model_opt,
                    effort_opt,
                    mode_opt,
                    entry.author.clone(),
                    clean_text.clone(),
                    media_urls,
                    file_names,
                    prompt_body,
                    parsed.new_session || !can_resume_cli,
                );
            }
        }
        notify_forge_change();

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "entry": entry,
                "provider": chosen_provider,
                "model": model_trimmed,
                "worker": spawned_worker,
                "session_id": live_session_id,
                "dispatch_mode": dispatch_mode,
            }),
        );
        return;
    }

    // 3b. POST /api/forge/worker (Direct cubicle lifecycle: spawn | steer | kill | clear)
    if method == Method::Post && path_only == "/api/forge/worker" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: ForgeWorkerReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => return respond_err(req, 400, "Invalid JSON payload"),
        };
        let action = parsed.action.trim().to_ascii_lowercase();
        match action.as_str() {
            "spawn" => {
                let prompt = parsed.prompt.trim();
                if prompt.is_empty() {
                    return respond_err(req, 400, "Worker prompt is required");
                }
                let providers = check_providers_status();
                let model_opt = if parsed.model.trim().is_empty() { None } else { Some(parsed.model.trim().to_string()) };
                let effort_opt = if parsed.effort.trim().is_empty() { None } else { Some(parsed.effort.trim().to_string()) };
                let chosen = decide_auto_provider(&parsed.provider, prompt, None, providers.gpt.logged_in);
                let res = if chosen == "gpt" {
                    let wname = next_worker_name("gpt", if parsed.name.is_empty() { None } else { Some(&parsed.name) });
                    spawn_codex_worker(app_root, wname, truncate_chars(prompt, 4000), None, parsed.worktree, None, model_opt, effort_opt, parsed.fast_mode, caller_acct_id.clone())
                } else {
                    let wname = next_worker_name("agy", if parsed.name.is_empty() { None } else { Some(&parsed.name) });
                    spawn_agy_managed_worker(app_root, wname, truncate_chars(prompt, 4000), None)
                };
                match res {
                    Ok(name) => respond_json(req, 200, &serde_json::json!({ "ok": true, "name": name, "provider": chosen })),
                    Err(e) => respond_err(req, 400, &e),
                }
                return;
            }
            "steer" => {
                let name = parsed.name.trim();
                let prompt = parsed.prompt.trim();
                if name.is_empty() || prompt.is_empty() {
                    return respond_err(req, 400, "Worker name and steer prompt are required");
                }
                let (provider, thread_id) = {
                    let store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
                    match store.get(name) {
                        Some(w) => (w.provider.clone(), w.thread_id.clone()),
                        None => return respond_err(req, 404, "Managed worker not found"),
                    }
                };
                let model_opt = if parsed.model.trim().is_empty() { None } else { Some(parsed.model.trim().to_string()) };
                let effort_opt = if parsed.effort.trim().is_empty() { None } else { Some(parsed.effort.trim().to_string()) };
                let res = if provider == "gpt" {
                    spawn_codex_worker(
                        app_root,
                        name.to_string(),
                        truncate_chars(prompt, 4000),
                        if thread_id.is_empty() { None } else { Some(thread_id) },
                        false,
                        None,
                        model_opt,
                        effort_opt,
                        parsed.fast_mode,
                        caller_acct_id.clone(),
                    )
                } else {
                    spawn_agy_managed_worker(app_root, name.to_string(), truncate_chars(prompt, 4000), None)
                };
                match res {
                    Ok(nm) => respond_json(req, 200, &serde_json::json!({ "ok": true, "name": nm, "provider": provider })),
                    Err(e) => respond_err(req, 400, &e),
                }
                return;
            }
            "kill" => {
                let name = parsed.name.trim();
                if name.is_empty() {
                    return respond_err(req, 400, "Worker name is required");
                }
                let ok = kill_managed_worker(name);
                if !ok {
                    return respond_err(req, 404, "Managed worker not found");
                }
                respond_json(req, 200, &serde_json::json!({ "ok": true, "name": name, "state": "killed" }));
                return;
            }
            "clear" => {
                let mut store = forge_workers_store().lock().unwrap_or_else(|e| e.into_inner());
                store.retain(|_, w| w.state == "working");
                drop(store);
                notify_forge_change();
                respond_json(req, 200, &serde_json::json!({ "ok": true }));
                return;
            }
            _ => return respond_err(req, 400, "Unknown worker action (expected spawn, steer, kill, clear)"),
        }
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
        notify_forge_change();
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
            provider: "agy".to_string(),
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

    #[test]
    fn test_auto_provider_routing_and_codex_jsonl_parser() {
        // Manual overrides always win
        assert_eq!(decide_auto_provider("gpt", "fix css glass", None, true), "gpt");
        assert_eq!(decide_auto_provider("agy", "speed up rust cargo", None, true), "agy");
        // Auto-routing: Rust/backend -> gpt when logged in, fallback agy when not
        assert_eq!(decide_auto_provider("auto", "optimize src/server/routes_dict.rs parser", None, true), "gpt");
        assert_eq!(decide_auto_provider("auto", "optimize src/server/routes_dict.rs parser", None, false), "agy");
        // Auto-routing: UI/CSS/Atlas -> agy even when gpt is logged in
        assert_eq!(decide_auto_provider("auto", "polish glass css animation on atlas", None, true), "agy");

        // Codex JSONL parsing
        let t0 = parse_codex_jsonl_line(r#"{"type":"thread.started","thread_id":"thr_abc123"}"#).unwrap();
        assert_eq!(t0.thread_id.as_deref(), Some("thr_abc123"));

        let f1 = parse_codex_jsonl_line(
            r#"{"type":"item.completed","item":{"type":"file_change","changes":[{"path":"/Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/server/routes_forge.rs"}],"diff":"@@ -1,2 +1,3 @@\n+hello"}}"#,
        )
        .unwrap();
        assert_eq!(f1.touched_files, vec!["src/server/routes_forge.rs"]);
        assert!(f1.diff_snippet.unwrap().contains("+hello"));

        let c1 = parse_codex_jsonl_line(
            r#"{"type":"item.completed","item":{"type":"command_execution","command":"cargo test routes_forge","aggregated_output":"running 3 tests\ntest result: ok."}}"#,
        )
        .unwrap();
        assert_eq!(c1.last_tool.as_deref(), Some("shell"));
        assert_eq!(c1.log_line.as_deref(), Some("test result: ok."));

        // Path normalization & screenshot traversal rejection
        assert_eq!(
            normalize_repo_rel_path("/Users/n8kako/.gemini/antigravity/scratch/kikutoyomu/src/ui/js/features/engine_forge.js:42"),
            Some("src/ui/js/features/engine_forge.js".to_string())
        );
        assert_eq!(normalize_repo_rel_path("../../etc/passwd"), None);
        assert_eq!(sanitize_screenshot_basename("forge_shot.png"), Some("forge_shot.png".to_string()));
        assert_eq!(sanitize_screenshot_basename("../../secrets.json"), None);
    }

    #[test]
    fn test_transcript_extraction_models_parser_and_query_params() {
        let raw_user = "<USER_REQUEST>\nYes. Slice 1 GO!\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nignore me\n</ADDITIONAL_METADATA>";
        assert_eq!(extract_user_request_text(raw_user), "Yes. Slice 1 GO!");
        assert_eq!(extract_user_request_text("Plain prompt"), "Plain prompt");

        assert_eq!(human_model_label("gemini-4-neon-xhigh"), "Gemini 4 Neon (XHigh)");
        assert_eq!(human_model_label("claude-opus-5-5-high"), "Claude Opus 5.5 (High)");
        assert_eq!(human_model_label("gpt-6.3-astra"), "GPT-6.3 Astra");

        let sample_agy = "Fetching available models...\ngemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n";
        let parsed_models = parse_agy_models_output(sample_agy);
        assert!(parsed_models.iter().any(|(id, lbl)| id == "gemini-4-neon-xhigh" && lbl == "Gemini 4 Neon (XHigh)"));
        assert!(parsed_models.iter().any(|(id, lbl)| id == "claude-opus-5-5-high" && lbl == "Claude Opus 5.5 (High)"));

        assert_eq!(
            forge_query_param("/api/forge/transcript?id=abc-123&provider=gpt&limit=40", "provider").as_deref(),
            Some("gpt")
        );
        assert_eq!(
            forge_query_param("/api/forge/screenshot?name=hello%20world.png", "name").as_deref(),
            Some("hello world.png")
        );

        // Deduplicated base model & effort dispatch resolution
        let (gem_b, cla_b) = dedupe_agy_base_models(vec![
            ("gemini-4-neon-xhigh".into(), "Gemini 4 Neon (XHigh)".into()),
            ("gemini-4-neon-high".into(), "Gemini 4 Neon (High)".into()),
            ("gemini-4-neon-low".into(), "Gemini 4 Neon (Low)".into()),
            ("claude-opus-5-5-high".into(), "Claude Opus 5.5 (High)".into()),
            ("claude-opus-5-5-low".into(), "Claude Opus 5.5 (Low)".into()),
        ]);
        assert_eq!(gem_b.len(), 1);
        assert_eq!(gem_b[0].label, "Neon");
        assert_eq!(gem_b[0].efforts, vec!["low", "high", "xhigh"]);
        assert_eq!(cla_b.len(), 1);
        assert_eq!(cla_b[0].label, "Opus 5.5");
        assert_eq!(clean_base_model_label("gpt-6.3-astra", "openai"), "Astra 6.3");
        assert_eq!(resolve_model_for_dispatch("gemini-4-neon", "xhigh"), "gemini-4-neon-xhigh");
        assert_eq!(resolve_model_for_dispatch("claude-opus-5-5", "xhigh"), "claude-opus-5-5-high");
        assert_eq!(resolve_model_for_dispatch("gpt-6.3-astra", "xhigh"), "gpt-6.3-astra");

        let (sk_n, sk_d) = parse_skill_frontmatter("---\nname: ui\ndescription: Fast visual loop\n---\n# body", "fallback");
        assert_eq!(sk_n, "ui");
        assert_eq!(sk_d, "Fast visual loop");
    }
}
