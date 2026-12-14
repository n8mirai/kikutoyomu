//! Owner-only (`default`) TQL Data Center & Global Freight Command Center routes.
//!
//! Private workspace data lives strictly in gitignored `data/tql/` on the host:
//! - `data/tql/prospects.json`
//! - `data/tql/cards.json`
//! - `data/tql/rwkv_state.json`
//! - `data/tql/revlog.jsonl`
//! - `data/tql/card_style.css`
//! - `data/tql/command_center.html`
//! - `data/tql/TQL_DataCenter_Global_Mastery.apkg`

use std::collections::{BTreeSet, HashMap};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::*;

const DECAY: f64 = 0.20;
const DEFAULT_RETENTION: f64 = 0.92;
const MODEL_NAME: &str = "TQL Data Center Telemetry";

const FRONT_TMPL: &str = r#"<div class="dc-shell">
  <div class="dc-topbar">
    <div class="dc-meta-left">
      <span class="dc-id">{{CardID}}</span>
      <span class="dc-mode-badge">{{ModeBadge}}</span>
      <span class="dc-priority">{{Priority}}</span>
    </div>
    <span class="dc-category">{{Category}}</span>
  </div>
  <div class="dc-front-body">
    <div class="dc-prompt-label">Operational Scenario // Recall Prompt</div>
    <div class="dc-question">{{Front}}</div>
  </div>
  <div class="dc-footer">
    <span>TQL DATA CENTER &amp; GLOBAL OPS</span>
    <span class="dc-rwkv-pill"><span class="dc-rwkv-dot"></span>RWKV / FSRS READY</span>
  </div>
</div>"#;

const BACK_TMPL: &str = r#"<div class="dc-shell">
  <div class="dc-topbar">
    <div class="dc-meta-left">
      <span class="dc-id">{{CardID}}</span>
      <span class="dc-mode-badge">{{ModeBadge}}</span>
      <span class="dc-priority">{{Priority}}</span>
    </div>
    <span class="dc-category">{{Category}}</span>
  </div>
  <div class="dc-front-body">
    <div class="dc-prompt-label">Operational Scenario</div>
    <div class="dc-question">{{Front}}</div>
  </div>
  <div class="dc-divider">
    <span class="dc-divider-line"></span>
    <span class="dc-divider-tag">Verified Execution Play</span>
    <span class="dc-divider-line"></span>
  </div>
  <div class="dc-back-body">
    <div class="dc-answer">{{Back}}</div>
    <div class="dc-intel-grid">
      {{#CallAngle}}
      <div class="dc-intel-box call-angle">
        <div class="dc-intel-title">Call Angle &amp; Leverage</div>
        <div class="dc-intel-text">{{CallAngle}}</div>
      </div>
      {{/CallAngle}}
      {{#RedFlag}}
      <div class="dc-intel-box red-flag">
        <div class="dc-intel-title">Rookie Trap / Red Flag</div>
        <div class="dc-intel-text">{{RedFlag}}</div>
      </div>
      {{/RedFlag}}
    </div>
  </div>
  <div class="dc-footer">
    <span>TQL DATA CENTER &amp; GLOBAL OPS</span>
    <span class="dc-rwkv-pill"><span class="dc-rwkv-dot"></span>RWKV / FSRS READY</span>
  </div>
</div>"#;

fn tql_io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn now_unix_secs_f64() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn fsrs_factor() -> f64 {
    0.9_f64.powf(-1.0 / DECAY) - 1.0
}

fn init_stability(grade: u8) -> f64 {
    match grade {
        1 => 0.4,
        2 => 1.2,
        3 => 3.1,
        _ => 7.5,
    }
}

fn init_difficulty(grade: u8) -> f64 {
    match grade {
        1 => 7.4,
        2 => 6.1,
        3 => 4.8,
        _ => 3.2,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TqlProspect {
    pub id: String,
    pub company: String,
    #[serde(default)]
    pub website: String,
    pub sub_vertical: String,
    #[serde(default = "default_tier")]
    pub tier: String,
    #[serde(default)]
    pub equipment: String,
    #[serde(default)]
    pub hq_location: String,
    #[serde(default)]
    pub footprint_lanes: String,
    #[serde(default)]
    pub modes: Vec<String>,
    #[serde(default)]
    pub global_angle: String,
    #[serde(default)]
    pub target_titles: String,
    #[serde(default)]
    pub call_hook: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub updated_at: f64,
}

fn default_tier() -> String {
    "B".to_string()
}

fn default_status() -> String {
    "Ready".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TqlCard {
    pub card_id: String,
    pub subdeck: String,
    pub category: String,
    pub mode_badge: String,
    pub priority: String,
    pub front: String,
    pub back: String,
    #[serde(default)]
    pub call_angle: String,
    #[serde(default)]
    pub red_flag: String,
    #[serde(default)]
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CardScheduleState {
    #[serde(default)]
    pub stability: f64,
    #[serde(default = "default_difficulty")]
    pub difficulty: f64,
    #[serde(default)]
    pub reps: u32,
    #[serde(default)]
    pub lapses: u32,
    #[serde(default)]
    pub last_review_ts: f64,
    #[serde(default)]
    pub due_ts: f64,
    #[serde(default)]
    pub last_grade: u8,
    #[serde(default = "default_one")]
    pub last_retrievability: f64,
}

fn default_difficulty() -> f64 {
    5.0
}

fn default_one() -> f64 {
    1.0
}

impl Default for CardScheduleState {
    fn default() -> Self {
        Self {
            stability: 0.0,
            difficulty: 5.0,
            reps: 0,
            lapses: 0,
            last_review_ts: 0.0,
            due_ts: 0.0,
            last_grade: 0,
            last_retrievability: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecurrentDeckState {
    #[serde(default = "default_wkv_num")]
    pub wkv_num: f64,
    #[serde(default = "default_one")]
    pub wkv_den: f64,
    #[serde(default = "default_latency")]
    pub latency_ema_ms: f64,
    #[serde(default)]
    pub streak: u32,
    #[serde(default)]
    pub last_update_ts: f64,
}

fn default_wkv_num() -> f64 {
    0.85
}

fn default_latency() -> f64 {
    4500.0
}

impl Default for RecurrentDeckState {
    fn default() -> Self {
        Self {
            wkv_num: 0.85,
            wkv_den: 1.0,
            latency_ema_ms: 4500.0,
            streak: 0,
            last_update_ts: 0.0,
        }
    }
}

impl RecurrentDeckState {
    pub fn context_confidence(&self) -> f64 {
        let raw = self.wkv_num / self.wkv_den.max(1e-6);
        let latency_factor = if self.latency_ema_ms <= 7000.0 {
            1.0
        } else {
            (1.0 - (self.latency_ema_ms - 7000.0) / 80_000.0).max(0.88)
        };
        ((0.65 + 0.50 * raw) * latency_factor).clamp(0.55, 1.15)
    }

    pub fn step(&mut self, grade: u8, duration_ms: u32, now_ts: f64) -> f64 {
        let dt_hours = if self.last_update_ts > 0.0 {
            ((now_ts - self.last_update_ts) / 3600.0).max(0.0)
        } else {
            0.0
        };
        let decay = (-dt_hours / 36.0).exp();
        let recall_signal = match grade {
            1 => 0.05,
            2 => 0.65,
            3 => 0.92,
            4 => 1.0,
            _ => 0.85,
        };
        let receptance = match grade {
            1 => 1.35,
            4 => 1.15,
            _ => 1.0,
        };
        self.wkv_num = self.wkv_num * decay + receptance * recall_signal;
        self.wkv_den = self.wkv_den * decay + receptance;
        let clamped_ms = f64::from(duration_ms.clamp(500, 30_000));
        self.latency_ema_ms = 0.78 * self.latency_ema_ms + 0.22 * clamped_ms;
        self.streak = if grade == 1 { 0 } else { self.streak.saturating_add(1) };
        self.last_update_ts = now_ts;
        self.context_confidence()
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RwkvStore {
    #[serde(default)]
    pub cards: HashMap<String, CardScheduleState>,
    #[serde(default)]
    pub decks: HashMap<String, RecurrentDeckState>,
    #[serde(default)]
    pub reviewed_today: u32,
    #[serde(default)]
    pub last_review_day: String,
    #[serde(default)]
    pub total_reviews: u64,
}

pub fn predict_retrievability(
    card: &CardScheduleState,
    deck_state: Option<&RecurrentDeckState>,
    now_ts: f64,
) -> f64 {
    if card.reps == 0 || card.stability <= 0.0 {
        return 0.0;
    }
    let elapsed_days = ((now_ts - card.last_review_ts) / 86_400.0).max(0.0);
    let ctx_mod = deck_state.map_or(1.0, RecurrentDeckState::context_confidence);
    let effective_stability = (card.stability * ctx_mod).max(0.15);
    let r = (1.0 + fsrs_factor() * elapsed_days / effective_stability).powf(-DECAY);
    r.clamp(0.01, 0.999)
}

pub fn interval_for_retention(stability: f64, target_retention: f64) -> f64 {
    let inv = (target_retention.powf(-1.0 / DECAY) - 1.0) / fsrs_factor();
    (stability * inv).clamp(0.007, 90.0)
}

pub struct ReviewOutcome {
    pub retrievability_before: f64,
    pub rwkv_context_confidence: f64,
    pub new_stability_days: f64,
    pub new_difficulty: f64,
    pub next_interval_days: f64,
    pub due_ts: f64,
}

pub fn apply_review(
    card: &mut CardScheduleState,
    deck_state: &mut RecurrentDeckState,
    raw_grade: u8,
    duration_ms: u32,
    target_retention: f64,
    now_ts: f64,
) -> ReviewOutcome {
    let grade = raw_grade.clamp(1, 4);
    let r_before = if card.reps > 0 {
        predict_retrievability(card, Some(deck_state), now_ts)
    } else {
        0.90
    };
    let ctx = deck_state.step(grade, duration_ms, now_ts);

    if card.reps == 0 {
        card.stability = init_stability(grade) * ctx;
        card.difficulty = init_difficulty(grade);
    } else {
        let delta_d = match grade {
            1 => 1.45,
            2 => 0.55,
            3 => -0.20,
            _ => -0.75,
        };
        card.difficulty = (0.92 * (card.difficulty + delta_d) + 0.08 * 4.8).clamp(1.0, 10.0);

        if grade == 1 {
            card.lapses = card.lapses.saturating_add(1);
            card.stability = (0.32 * card.stability.powf(0.55) * ctx).max(0.25);
        } else {
            let grade_mult = match grade {
                2 => 0.85,
                3 => 1.0,
                _ => 1.38,
            };
            let hard_bonus = (1.15 * (1.0 - r_before)).exp();
            let diff_factor = (11.0 - card.difficulty) / 6.0;
            let growth = 1.0 + 0.85 * diff_factor * card.stability.powf(-0.18) * hard_bonus * grade_mult * ctx;
            card.stability = (card.stability * growth).max(card.stability + 0.2).min(120.0);
        }
    }

    card.reps = card.reps.saturating_add(1);
    card.last_review_ts = now_ts;
    card.last_grade = grade;
    card.last_retrievability = (r_before * 10_000.0).round() / 10_000.0;

    let next_days = if grade == 1 {
        0.007
    } else {
        interval_for_retention(card.stability * ctx, target_retention.clamp(0.75, 0.98))
    };
    card.due_ts = now_ts + next_days * 86_400.0;

    ReviewOutcome {
        retrievability_before: (r_before * 10_000.0).round() / 10_000.0,
        rwkv_context_confidence: (ctx * 10_000.0).round() / 10_000.0,
        new_stability_days: (card.stability * 100.0).round() / 100.0,
        new_difficulty: (card.difficulty * 100.0).round() / 100.0,
        next_interval_days: (next_days * 1000.0).round() / 1000.0,
        due_ts: card.due_ts,
    }
}

fn tql_dir(app_root: &Path) -> PathBuf {
    app_root.join("data").join("tql")
}

fn write_json_atomic<T: Serialize + serde::de::DeserializeOwned>(path: &Path, val: &T) -> Result<(), String> {
    crate::vocab::save_json_with_backup(path, val)
        .map_err(|e| format!("Failed saving {}: {}", path.display(), e))
}

fn load_prospects(dir: &Path) -> Result<Vec<TqlProspect>, String> {
    let p = dir.join("prospects.json");
    crate::vocab::load_json_checked::<Vec<TqlProspect>>(&p)
        .map(|opt| opt.unwrap_or_default())
        .map_err(|e| format!("Corrupt TQL prospects store {}: {}", p.display(), e))
}

fn load_cards(dir: &Path) -> Result<Vec<TqlCard>, String> {
    let p = dir.join("cards.json");
    crate::vocab::load_json_checked::<Vec<TqlCard>>(&p)
        .map(|opt| opt.unwrap_or_default())
        .map_err(|e| format!("Corrupt TQL cards store {}: {}", p.display(), e))
}

fn load_rwkv(dir: &Path) -> Result<RwkvStore, String> {
    let p = dir.join("rwkv_state.json");
    crate::vocab::load_json_checked::<RwkvStore>(&p)
        .map(|opt| opt.unwrap_or_default())
        .map_err(|e| format!("Corrupt TQL rwkv store {}: {}", p.display(), e))
}

fn csv_escape(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

fn render_prospects_csv(items: &[TqlProspect]) -> String {
    let mut out = String::from(
        "id,company,website,sub_vertical,tier,equipment,hq_location,footprint_lanes,modes,global_angle,target_titles,call_hook,status,notes\n",
    );
    for p in items {
        let modes_joined = p.modes.join("; ");
        let cols = [
            p.id.as_str(),
            p.company.as_str(),
            p.website.as_str(),
            p.sub_vertical.as_str(),
            p.tier.as_str(),
            p.equipment.as_str(),
            p.hq_location.as_str(),
            p.footprint_lanes.as_str(),
            modes_joined.as_str(),
            p.global_angle.as_str(),
            p.target_titles.as_str(),
            p.call_hook.as_str(),
            p.status.as_str(),
            p.notes.as_str(),
        ];
        for (i, c) in cols.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str(&csv_escape(c));
        }
        out.push('\n');
    }
    out
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        if k == key {
            percent_decode_str(v)
                .decode_utf8()
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        } else {
            None
        }
    })
}

fn current_day_key() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format!("d{}", secs / 86_400)
}

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/tql" || path_only == "/tql/" || path_only.starts_with("/api/tql/")
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // 1. Page route: GET /tql — Owner-only Command Center UI (prompts Sango login if unauthenticated remotely)
    if (method == Method::Get || method == Method::Head) && (path_only == "/tql" || path_only == "/tql/") {
        if caller_acct_id.is_empty() {
            let html = r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TQL Ops — Sign In Required</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0f14;color:#eef2f7;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif}.box{max-width:400px;padding:28px;border:1px solid rgba(148,163,184,.2);border-radius:14px;background:#121821;text-align:center}a{display:inline-block;margin-top:16px;padding:10px 18px;border-radius:8px;background:#f59e0b;color:#0b0f14;font-weight:700;text-decoration:none}p{color:#9fb0c3;font-size:14px;line-height:1.5}</style></head><body><div class="box"><h2>TQL Command Center</h2><p>Owner authentication required. Sign in to your Sango owner profile first, then reopen <code>/tql</code>.</p><a href="/">Open Sango Sign-In</a></div></body></html>"#;
            let bytes = if method == Method::Head { Vec::new() } else { html.as_bytes().to_vec() };
            let resp = Response::from_data(bytes)
                .with_status_code(StatusCode(401))
                .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap())
                .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
            let _ = req.respond(resp);
            return;
        }
        if caller_acct_id != "default" {
            return respond_err(req, 403, "Owner access required");
        }
        let app_root = state_arc.lock().unwrap().app_root.clone();
        let html_path = tql_dir(&app_root).join("command_center.html");
        match fs::read(&html_path) {
            Ok(raw) => {
                let bytes = if method == Method::Head { Vec::new() } else { raw };
                let resp = Response::from_data(bytes)
                    .with_header(Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap())
                    .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
                let _ = req.respond(resp);
            }
            Err(_) => respond_err(req, 404, "TQL Command Center UI not installed in data/tql/command_center.html"),
        }
        return;
    }

    // 2. All /api/tql/* endpoints strictly enforce owner (`default`) isolation
    if caller_acct_id != "default" {
        return respond_err(req, 403, "TQL Ops is restricted to the host owner account");
    }

    let (app_root, local_anki_url) = {
        let mut st = state_arc.lock().unwrap();
        let _ = st.ensure_loaded_account("default");
        let u = st.user_ref("default").data.config.anki.url.clone();
        let anki_url = if u.trim().is_empty() {
            "http://127.0.0.1:8765".to_string()
        } else {
            u
        };
        (st.app_root.clone(), anki_url)
    };
    let dir = tql_dir(&app_root);

    // GET /api/tql/health
    if method == Method::Get && path_only == "/api/tql/health" {
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let prospects = match load_prospects(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let cards = match load_cards(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let rwkv = match load_rwkv(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let anki_ok = crate::anki_tunnel::global_hub()
            .invoke_for_account(
                "default",
                "version",
                serde_json::json!({}),
                Some(&local_anki_url),
                Duration::from_millis(1200),
            )
            .ok()
            .and_then(|v| v.get("result").and_then(|x| x.as_u64()))
            .is_some();
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "service": "tql-datacenter-ops",
                "prospects": prospects.len(),
                "cards": cards.len(),
                "reviews_logged": rwkv.total_reviews,
                "scheduler": "RWKV-Recurrent + FSRS-6 Hybrid (Rust)",
                "anki_connected": anki_ok,
            }),
        );
        return;
    }

    // GET /api/tql/prospects/export.csv
    if method == Method::Get && path_only == "/api/tql/prospects/export.csv" {
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut items = match load_prospects(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        items.sort_by(|a, b| a.id.cmp(&b.id));
        let csv = render_prospects_csv(&items);
        let resp = Response::from_data(csv.into_bytes())
            .with_header(Header::from_bytes("Content-Type", "text/csv; charset=utf-8").unwrap())
            .with_header(
                Header::from_bytes(
                    "Content-Disposition",
                    "attachment; filename=\"tql_datacenter_prospects.csv\"",
                )
                .unwrap(),
            )
            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
        let _ = req.respond(resp);
        return;
    }

    // GET /api/tql/prospects
    if method == Method::Get && path_only == "/api/tql/prospects" {
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut items = match load_prospects(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let sub_v = query_param(query, "sub_vertical");
        let tier = query_param(query, "tier");
        let status = query_param(query, "status");
        let q = query_param(query, "q").map(|s| s.to_lowercase());

        items.retain(|x| {
            if let Some(ref sv) = sub_v {
                if sv != "ALL" && x.sub_vertical != *sv {
                    return false;
                }
            }
            if let Some(ref t) = tier {
                if t != "ALL" && x.tier != *t {
                    return false;
                }
            }
            if let Some(ref st) = status {
                if st != "ALL" && x.status != *st {
                    return false;
                }
            }
            if let Some(ref ql) = q {
                let hay = format!(
                    "{} {} {} {} {} {} {}",
                    x.id,
                    x.company,
                    x.equipment,
                    x.hq_location,
                    x.footprint_lanes,
                    x.global_angle,
                    x.call_hook
                )
                .to_lowercase();
                if !hay.contains(ql.as_str()) {
                    return false;
                }
            }
            true
        });
        items.sort_by(|a, b| a.tier.cmp(&b.tier).then_with(|| a.id.cmp(&b.id)));
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "count": items.len(),
                "goal": 200,
                "buffer_goal": 300,
                "items": items,
            }),
        );
        return;
    }

    // POST /api/tql/prospects
    if method == Method::Post && path_only == "/api/tql/prospects" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let company = v["company"].as_str().unwrap_or("").trim().to_string();
        if company.is_empty() {
            return respond_err(req, 400, "Missing company name");
        }
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut items = match load_prospects(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let pid = v["id"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| {
                let max_num = items
                    .iter()
                    .filter_map(|p| p.id.strip_prefix("DC-").and_then(|n| n.parse::<u32>().ok()))
                    .max()
                    .unwrap_or(items.len() as u32);
                format!("DC-{:03}", max_num + 1)
            });
        if items.iter().any(|p| p.id == pid) {
            return respond_err(req, 409, &format!("Prospect ID {} already exists", pid));
        }
        let modes = v["modes"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        let new_item = TqlProspect {
            id: pid,
            company,
            website: v["website"].as_str().unwrap_or("").trim().to_string(),
            sub_vertical: v["sub_vertical"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Power & Electrical")
                .trim()
                .to_string(),
            tier: v["tier"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("B")
                .trim()
                .to_string(),
            equipment: v["equipment"].as_str().unwrap_or("").trim().to_string(),
            hq_location: v["hq_location"].as_str().unwrap_or("").trim().to_string(),
            footprint_lanes: v["footprint_lanes"].as_str().unwrap_or("").trim().to_string(),
            modes,
            global_angle: v["global_angle"].as_str().unwrap_or("").trim().to_string(),
            target_titles: v["target_titles"].as_str().unwrap_or("").trim().to_string(),
            call_hook: v["call_hook"].as_str().unwrap_or("").trim().to_string(),
            status: v["status"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("Ready")
                .trim()
                .to_string(),
            notes: v["notes"].as_str().unwrap_or("").trim().to_string(),
            updated_at: now_unix_secs_f64(),
        };
        items.push(new_item.clone());
        if let Err(e) = write_json_atomic(&dir.join("prospects.json"), &items) {
            return respond_err(req, 500, &e);
        }
        respond_json(req, 200, &new_item);
        return;
    }

    // PATCH /api/tql/prospects/<id>
    if method == Method::Patch && path_only.starts_with("/api/tql/prospects/") {
        let raw_id = path_only.trim_start_matches("/api/tql/prospects/");
        let pid = percent_decode_str(raw_id)
            .decode_utf8()
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        if pid.is_empty() || pid.contains('/') {
            return respond_err(req, 400, "Invalid prospect ID");
        }
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut items = match load_prospects(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let Some(item) = items.iter_mut().find(|x| x.id == pid) else {
            return respond_err(req, 404, "Prospect not found");
        };
        if let Some(s) = v.get("status").and_then(|x| x.as_str()) {
            item.status = s.trim().to_string();
        }
        if let Some(s) = v.get("tier").and_then(|x| x.as_str()) {
            item.tier = s.trim().to_string();
        }
        if let Some(s) = v.get("notes").and_then(|x| x.as_str()) {
            item.notes = s.to_string();
        }
        if let Some(s) = v.get("call_hook").and_then(|x| x.as_str()) {
            item.call_hook = s.to_string();
        }
        if let Some(s) = v.get("global_angle").and_then(|x| x.as_str()) {
            item.global_angle = s.to_string();
        }
        if let Some(s) = v.get("target_titles").and_then(|x| x.as_str()) {
            item.target_titles = s.to_string();
        }
        item.updated_at = now_unix_secs_f64();
        let updated = item.clone();
        if let Err(e) = write_json_atomic(&dir.join("prospects.json"), &items) {
            return respond_err(req, 500, &e);
        }
        respond_json(req, 200, &updated);
        return;
    }

    // GET /api/tql/study/cards
    if method == Method::Get && path_only == "/api/tql/study/cards" {
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let cards = match load_cards(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let rwkv = match load_rwkv(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let subdeck_filter = query_param(query, "subdeck");
        let now = now_unix_secs_f64();
        let today = current_day_key();
        let reviewed_today = if rwkv.last_review_day == today {
            rwkv.reviewed_today
        } else {
            0
        };

        let mut enriched: Vec<(u8, f64, String, serde_json::Value)> = Vec::new();
        for c in &cards {
            if let Some(ref sd) = subdeck_filter {
                if sd != "ALL" && c.subdeck != *sd {
                    continue;
                }
            }
            let st = rwkv.cards.get(&c.card_id).cloned().unwrap_or_default();
            let ds = rwkv.decks.get(&c.subdeck).cloned().unwrap_or_default();
            let r_now = predict_retrievability(&st, Some(&ds), now);
            let is_due = st.reps == 0 || st.due_ts <= now;
            let due_rank = if is_due { 0 } else { 1 };
            let val = serde_json::json!({
                "card_id": c.card_id,
                "subdeck": c.subdeck,
                "category": c.category,
                "mode_badge": c.mode_badge,
                "priority": c.priority,
                "front": c.front,
                "back": c.back,
                "call_angle": c.call_angle,
                "red_flag": c.red_flag,
                "tags": c.tags,
                "schedule": {
                    "reps": st.reps,
                    "lapses": st.lapses,
                    "stability_days": (st.stability * 100.0).round() / 100.0,
                    "difficulty": (st.difficulty * 100.0).round() / 100.0,
                    "retrievability_now": (r_now * 10_000.0).round() / 10_000.0,
                    "rwkv_context": (ds.context_confidence() * 10_000.0).round() / 10_000.0,
                    "streak": ds.streak,
                    "is_due": is_due,
                    "due_ts": st.due_ts,
                    "last_review_ts": st.last_review_ts,
                }
            });
            enriched.push((due_rank, r_now, c.card_id.clone(), val));
        }
        enriched.sort_by(|a, b| {
            a.0.cmp(&b.0)
                .then_with(|| a.1.total_cmp(&b.1))
                .then_with(|| a.2.cmp(&b.2))
        });
        let due_count = enriched.iter().filter(|x| x.0 == 0).count();
        let out_cards: Vec<serde_json::Value> = enriched.into_iter().map(|x| x.3).collect();
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "total": out_cards.len(),
                "due_count": due_count,
                "reviewed_today": reviewed_today,
                "deck_states": rwkv.decks,
                "cards": out_cards,
            }),
        );
        return;
    }

    // POST /api/tql/study/cards — Add or upsert a custom study card (e.g. Prospect -> Flashcard)
    if method == Method::Post && path_only == "/api/tql/study/cards" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let card: TqlCard = match serde_json::from_str(&body) {
            Ok(c) => c,
            Err(e) => return respond_err(req, 400, &format!("Invalid card JSON: {}", e)),
        };
        if card.card_id.trim().is_empty() || card.front.trim().is_empty() {
            return respond_err(req, 400, "card_id and front are required");
        }
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut cards = match load_cards(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let mut created = false;
        if let Some(slot) = cards.iter_mut().find(|c| c.card_id == card.card_id) {
            *slot = card.clone();
        } else {
            cards.push(card.clone());
            created = true;
        }
        if let Err(e) = write_json_atomic(&dir.join("cards.json"), &cards) {
            return respond_err(req, 500, &e);
        }
        respond_json(req, 200, &serde_json::json!({ "ok": true, "created": created, "card": card }));
        return;
    }

    // POST /api/tql/study/review
    if method == Method::Post && path_only == "/api/tql/study/review" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let card_id = v["card_id"].as_str().unwrap_or("").trim().to_string();
        let grade = v["grade"].as_u64().unwrap_or(0) as u8;
        if card_id.is_empty() || !(1..=4).contains(&grade) {
            return respond_err(req, 400, "card_id and grade (1..4) required");
        }
        let duration_ms = v["duration_ms"].as_u64().unwrap_or(4500).clamp(200, 120_000) as u32;
        let target_retention = v["target_retention"]
            .as_f64()
            .unwrap_or(DEFAULT_RETENTION)
            .clamp(0.75, 0.98);

        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let cards = match load_cards(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let Some(card_def) = cards.iter().find(|c| c.card_id == card_id) else {
            return respond_err(req, 404, "Card not found");
        };
        let mut rwkv = match load_rwkv(&dir) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 500, &e),
        };
        let now = now_unix_secs_f64();
        let today = current_day_key();
        if rwkv.last_review_day != today {
            rwkv.last_review_day = today;
            rwkv.reviewed_today = 0;
        }
        let mut card_st = rwkv.cards.get(&card_id).cloned().unwrap_or_default();
        let mut deck_st = rwkv.decks.get(&card_def.subdeck).cloned().unwrap_or_default();
        let outcome = apply_review(
            &mut card_st,
            &mut deck_st,
            grade,
            duration_ms,
            target_retention,
            now,
        );
        rwkv.cards.insert(card_id.clone(), card_st);
        rwkv.decks.insert(card_def.subdeck.clone(), deck_st);
        rwkv.reviewed_today = rwkv.reviewed_today.saturating_add(1);
        rwkv.total_reviews = rwkv.total_reviews.saturating_add(1);
        if let Err(e) = write_json_atomic(&dir.join("rwkv_state.json"), &rwkv) {
            return respond_err(req, 500, &e);
        }
        let log_line = serde_json::json!({
            "card_id": card_id,
            "subdeck": card_def.subdeck,
            "grade": grade,
            "duration_ms": duration_ms,
            "r_before": outcome.retrievability_before,
            "rwkv_ctx": outcome.rwkv_context_confidence,
            "next_interval_days": outcome.next_interval_days,
            "reviewed_at": now,
        });
        if let Ok(mut f) = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("revlog.jsonl"))
        {
            let _ = writeln!(f, "{}", log_line);
        }
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "card_id": card_id,
                "subdeck": card_def.subdeck,
                "retrievability_before": outcome.retrievability_before,
                "rwkv_context_confidence": outcome.rwkv_context_confidence,
                "new_stability_days": outcome.new_stability_days,
                "new_difficulty": outcome.new_difficulty,
                "next_interval_days": outcome.next_interval_days,
                "due_ts": outcome.due_ts,
                "reviewed_today": rwkv.reviewed_today,
            }),
        );
        return;
    }

    // POST /api/tql/study/reset
    if method == Method::Post && path_only == "/api/tql/study/reset" {
        let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let fresh = RwkvStore::default();
        if let Err(e) = write_json_atomic(&dir.join("rwkv_state.json"), &fresh) {
            return respond_err(req, 500, &e);
        }
        respond_json(req, 200, &serde_json::json!({ "ok": true }));
        return;
    }

    // POST /api/tql/anki/push — One-click push of all cards + immersive telemetry CSS via Sango's AnkiConnect bridge
    if method == Method::Post && path_only == "/api/tql/anki/push" {
        let (cards, css) = {
            let _guard = tql_io_lock().lock().unwrap_or_else(|e| e.into_inner());
            let c = match load_cards(&dir) {
                Ok(v) => v,
                Err(e) => return respond_err(req, 500, &e),
            };
            let s = fs::read_to_string(dir.join("card_style.css")).unwrap_or_default();
            (c, s)
        };
        let hub = crate::anki_tunnel::global_hub();
        let invoke = |action: &str, params: serde_json::Value| -> Result<serde_json::Value, String> {
            let resp = hub.invoke_for_account(
                "default",
                action,
                params,
                Some(&local_anki_url),
                Duration::from_secs(15),
            )?;
            if let Some(err) = resp.get("error").and_then(|v| v.as_str()) {
                return Err(err.to_string());
            }
            Ok(resp.get("result").cloned().unwrap_or(serde_json::Value::Null))
        };

        let ver = match invoke("version", serde_json::json!({})) {
            Ok(v) => v,
            Err(e) => return respond_err(req, 502, &format!("AnkiConnect unreachable: {}", e)),
        };

        let mut subdecks: BTreeSet<String> = BTreeSet::new();
        subdecks.insert("TQL Data Center Ops".to_string());
        for c in &cards {
            subdecks.insert(c.subdeck.clone());
        }
        for d in &subdecks {
            if let Err(e) = invoke("createDeck", serde_json::json!({ "deck": d })) {
                return respond_err(req, 502, &format!("createDeck failed for {}: {}", d, e));
            }
        }

        let existing_models: Vec<String> = invoke("modelNames", serde_json::json!({}))
            .ok()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
        if !existing_models.iter().any(|m| m == MODEL_NAME) {
            if let Err(e) = invoke(
                "createModel",
                serde_json::json!({
                    "modelName": MODEL_NAME,
                    "inOrderFields": [
                        "CardID", "Category", "ModeBadge", "Priority",
                        "Front", "Back", "CallAngle", "RedFlag"
                    ],
                    "css": css,
                    "cardTemplates": [{
                        "Name": "Telemetry Recall",
                        "Front": FRONT_TMPL,
                        "Back": BACK_TMPL
                    }]
                }),
            ) {
                return respond_err(req, 502, &format!("createModel failed: {}", e));
            }
        } else {
            let _ = invoke(
                "updateModelStyling",
                serde_json::json!({ "model": { "name": MODEL_NAME, "css": css } }),
            );
            let _ = invoke(
                "updateModelTemplates",
                serde_json::json!({
                    "model": {
                        "name": MODEL_NAME,
                        "templates": {
                            "Telemetry Recall": { "Front": FRONT_TMPL, "Back": BACK_TMPL }
                        }
                    }
                }),
            );
        }

        let mut added = 0usize;
        let mut skipped = 0usize;
        let mut errors: Vec<String> = Vec::new();
        for c in &cards {
            let mut tags = vec!["tql-dc-ops".to_string()];
            tags.extend(c.tags.iter().cloned());
            let note = serde_json::json!({
                "note": {
                    "deckName": c.subdeck,
                    "modelName": MODEL_NAME,
                    "fields": {
                        "CardID": c.card_id,
                        "Category": c.category,
                        "ModeBadge": c.mode_badge,
                        "Priority": c.priority,
                        "Front": c.front,
                        "Back": c.back,
                        "CallAngle": c.call_angle,
                        "RedFlag": c.red_flag,
                    },
                    "options": { "allowDuplicate": false, "duplicateScope": "deck" },
                    "tags": tags,
                }
            });
            match invoke("addNote", note) {
                Ok(_) => added += 1,
                Err(e) if e.to_lowercase().contains("duplicate") => skipped += 1,
                Err(e) => errors.push(format!("{}: {}", c.card_id, e)),
            }
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "ankiconnect_version": ver,
                "total_cards": cards.len(),
                "added": added,
                "skipped_duplicates": skipped,
                "errors": errors,
            }),
        );
        return;
    }

    // GET /api/tql/anki/download-apkg
    if method == Method::Get && path_only == "/api/tql/anki/download-apkg" {
        let apkg_path = dir.join("TQL_DataCenter_Global_Mastery.apkg");
        match fs::read(&apkg_path) {
            Ok(bytes) => {
                let resp = Response::from_data(bytes)
                    .with_header(Header::from_bytes("Content-Type", "application/octet-stream").unwrap())
                    .with_header(
                        Header::from_bytes(
                            "Content-Disposition",
                            "attachment; filename=\"TQL_DataCenter_Global_Mastery.apkg\"",
                        )
                        .unwrap(),
                    )
                    .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
                let _ = req.respond(resp);
            }
            Err(_) => respond_err(req, 404, "APKG file not found in data/tql/"),
        }
        return;
    }

    respond_err(req, 404, "Not found");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tql_route_matching() {
        assert!(matches("/tql"));
        assert!(matches("/tql/"));
        assert!(matches("/api/tql/health"));
        assert!(matches("/api/tql/prospects"));
        assert!(matches("/api/tql/study/review"));
        assert!(!matches("/api/anki/tunnel/rpc"));
        assert!(!matches("/profile"));
    }

    #[test]
    fn test_rwkv_fsrs_scheduler_invariants() {
        let mut card = CardScheduleState::default();
        let mut deck = RecurrentDeckState::default();
        let t0 = 1_750_000_000.0;

        // First Good review sets stability & due timestamp cleanly
        let out1 = apply_review(&mut card, &mut deck, 3, 3500, 0.92, t0);
        assert_eq!(card.reps, 1);
        assert_eq!(card.lapses, 0);
        assert!(out1.next_interval_days > 0.5 && out1.next_interval_days <= 90.0);
        assert!(out1.rwkv_context_confidence >= 0.55 && out1.rwkv_context_confidence <= 1.15);

        // Retrievability decays monotonically with elapsed time
        let r_1d = predict_retrievability(&card, Some(&deck), t0 + 86_400.0);
        let r_10d = predict_retrievability(&card, Some(&deck), t0 + 10.0 * 86_400.0);
        assert!(r_1d > r_10d && r_10d >= 0.01);

        // Lapse increments lapses and schedules short 10m re-learning interval
        let out_lapse = apply_review(&mut card, &mut deck, 1, 9000, 0.92, t0 + 2.0 * 86_400.0);
        assert_eq!(card.lapses, 1);
        assert_eq!(deck.streak, 0);
        assert!((out_lapse.next_interval_days - 0.007).abs() < 1e-6);
    }

    #[test]
    fn test_csv_escaping() {
        let sample = vec![TqlProspect {
            id: "DC-001".into(),
            company: "Powell \"Power\" Co".into(),
            website: "https://example.com".into(),
            sub_vertical: "Power & Electrical".into(),
            tier: "A".into(),
            equipment: "Switchgear, E-Houses".into(),
            hq_location: "Houston, TX".into(),
            footprint_lanes: "TX -> VA".into(),
            modes: vec!["RGN".into(), "Step-Deck".into()],
            global_angle: "Port of Houston".into(),
            target_titles: "Logistics Mgr".into(),
            call_hook: "FAT recovery".into(),
            status: "Ready".into(),
            notes: "Note".into(),
            updated_at: 0.0,
        }];
        let csv = render_prospects_csv(&sample);
        assert!(csv.contains("\"Powell \"\"Power\"\" Co\""));
        assert!(csv.contains("\"RGN; Step-Deck\""));
    }

    #[test]
    fn test_tql_stores_fail_closed_and_recover_from_bak() {
        let dir = std::env::temp_dir().join(format!(
            "sango_tql_fail_closed_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        // Corrupt files must fail closed (Err), never silently return empty defaults
        fs::write(dir.join("prospects.json"), "{corrupt_prospects").unwrap();
        fs::write(dir.join("cards.json"), "{corrupt_cards").unwrap();
        fs::write(dir.join("rwkv_state.json"), "{corrupt_rwkv").unwrap();

        assert!(load_prospects(&dir).is_err());
        assert!(load_cards(&dir).is_err());
        assert!(load_rwkv(&dir).is_err());

        // Verify save_json_with_backup creates .bak and load_json_checked recovers from .bak
        let p1 = vec![TqlProspect {
            id: "DC-001".into(),
            company: "Alpha Power".into(),
            website: "".into(),
            sub_vertical: "Power".into(),
            tier: "A".into(),
            equipment: "".into(),
            hq_location: "".into(),
            footprint_lanes: "".into(),
            modes: vec![],
            global_angle: "".into(),
            target_titles: "".into(),
            call_hook: "".into(),
            status: "Ready".into(),
            notes: "".into(),
            updated_at: 1.0,
        }];
        let p2 = vec![TqlProspect {
            id: "DC-002".into(),
            company: "Beta Cooling".into(),
            ..p1[0].clone()
        }];
        let p_path = dir.join("prospects.json");
        fs::remove_file(&p_path).unwrap();
        write_json_atomic(&p_path, &p1).unwrap();
        write_json_atomic(&p_path, &p2).unwrap();
        assert!(crate::vocab::backup_path_for(&p_path).exists());

        // Corrupt primary -> must recover p1 from .bak
        fs::write(&p_path, "{{corrupt").unwrap();
        let recovered = load_prospects(&dir).unwrap();
        assert_eq!(recovered.len(), 1);
        assert_eq!(recovered[0].id, "DC-001");

        let _ = fs::remove_dir_all(&dir);
    }
}
