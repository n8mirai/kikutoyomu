//! Transparent, crash-safe 4-stage Pipeline Engine (`Acquire → Subtitles → Process → Ready`),
//! persistent job store (`data/seeder/jobs.json`), stuck/repeat-loop watchdog,
//! disk-backed Sudachi token/sentence cache, and Library Audit/Repair.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use crate::media_parser::{MediaKind, ParsedMediaName};
use crate::timeutil::now_unix_secs;

pub const STAGE_KEYS: [&str; 4] = ["acquire", "subtitles", "process", "ready"];

pub const STAGE_LABELS: [&str; 4] = ["Acquire", "Subtitles", "Process", "Ready"];

/// Normalize any legacy 9-stage key into one of the 4 canonical stage keys.
pub fn canonical_stage_key(key: &str) -> &'static str {
    match key.trim().to_ascii_lowercase().as_str() {
        "acquire" | "verify" | "identify" => "acquire",
        "subtitles" | "subs" | "sync" | "auto-time" => "subtitles",
        "process" | "tokenize" | "prep" | "offload" | "r2" => "process",
        "ready" => "ready",
        _ => "ready",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StageProgress {
    pub key: String,
    pub label: String,
    /// "pending" | "running" | "done" | "warning" | "failed" | "skipped"
    pub status: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub started_at: i64,
    #[serde(default)]
    pub finished_at: i64,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ItemStageCell {
    /// "pending" | "running" | "done" | "warning" | "failed" | "skipped"
    pub status: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub error: Option<String>,
}

impl ItemStageCell {
    pub fn pending() -> Self {
        Self {
            status: "pending".into(),
            detail: String::new(),
            error: None,
        }
    }
    pub fn done(detail: impl Into<String>) -> Self {
        Self {
            status: "done".into(),
            detail: detail.into(),
            error: None,
        }
    }
    pub fn warning(detail: impl Into<String>, err: Option<String>) -> Self {
        Self {
            status: "warning".into(),
            detail: detail.into(),
            error: err,
        }
    }
    pub fn failed(detail: impl Into<String>, err: impl Into<String>) -> Self {
        Self {
            status: "failed".into(),
            detail: detail.into(),
            error: Some(err.into()),
        }
    }
    pub fn skipped(detail: impl Into<String>) -> Self {
        Self {
            status: "skipped".into(),
            detail: detail.into(),
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct JobItem {
    pub item_id: String,
    #[serde(default)]
    pub aria2_idx: Option<usize>,
    pub rel_path: String,
    pub final_name: String,
    #[serde(default)]
    pub file_size: u64,
    #[serde(default)]
    pub media_kind: MediaKind,
    #[serde(default)]
    pub skip_by_default: bool,
    #[serde(default = "default_true")]
    pub included: bool,
    #[serde(default)]
    pub parsed: ParsedMediaName,
    #[serde(default)]
    pub episode_id: String,
    #[serde(default)]
    pub duration_secs: f64,
    #[serde(default)]
    pub jp_audio_codec: String,
    #[serde(default)]
    pub sub_source: String,
    #[serde(default)]
    pub sub_file: Option<String>,
    #[serde(default)]
    pub sync_delta_ms: i64,
    #[serde(default)]
    pub sync_act2_delta_ms: Option<i64>,
    #[serde(default)]
    pub sync_snr: f32,
    #[serde(default)]
    pub token_count: usize,
    #[serde(default)]
    pub unique_lemmas: usize,
    #[serde(default)]
    pub r2_verified: bool,
    #[serde(default)]
    pub acquire: ItemStageCell,
    #[serde(default)]
    pub verify: ItemStageCell,
    #[serde(default)]
    pub subtitles: ItemStageCell,
    #[serde(default)]
    pub sync: ItemStageCell,
    #[serde(default)]
    pub tokenize: ItemStageCell,
    #[serde(default)]
    pub trace: ItemStageCell,
    #[serde(default)]
    pub prep: ItemStageCell,
    #[serde(default)]
    pub offload: ItemStageCell,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineEvent {
    pub ts: i64,
    /// "info" | "warn" | "error"
    pub level: String,
    pub stage: String,
    #[serde(default)]
    pub item: Option<String>,
    pub message: String,
}

/// Structured, actionable diagnostic banner attached to a PipelineJob.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct JobDiagnostic {
    /// "SUB_MISSING" | "SUB_DUP_HASH" | "R2_UPLOAD_ERR" | "MEDIA_CORRUPT" | "PROCESS_ERR" |
    /// "ACQUIRE_ERR" | "IDENTIFY_WARN" | "STUCK_LOOP" | "STUCK_STALLED" | "INTERRUPTED"
    pub code: String,
    /// "error" | "warn"
    pub severity: String,
    pub stage: String,
    pub summary: String,
    #[serde(default)]
    pub affected_items: Vec<String>,
    #[serde(default)]
    pub action_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PipelineJob {
    pub id: String,
    /// "magnet" | "torrent" | "upload" | "repair" | "local"
    pub source_kind: String,
    pub raw_name: String,
    /// "active" | "needs_attention" | "complete" | "failed" | "paused"
    pub status: String,
    #[serde(default)]
    pub gid: String,
    #[serde(default)]
    pub magnet: String,
    #[serde(default)]
    pub has_torrent: bool,
    #[serde(default)]
    pub parsed_series: ParsedMediaName,
    #[serde(default)]
    pub resolved_series_id: String,
    #[serde(default)]
    pub anilist_id: Option<u64>,
    #[serde(default)]
    pub anilist_title: String,
    #[serde(default)]
    pub anilist_romaji: String,
    #[serde(default)]
    pub anilist_native: String,
    #[serde(default)]
    pub total_bytes: u64,
    #[serde(default)]
    pub completed_bytes: u64,
    #[serde(default)]
    pub uploaded_bytes: u64,
    #[serde(default)]
    pub download_speed: u64,
    #[serde(default)]
    pub upload_speed: u64,
    #[serde(default)]
    pub connections: u64,
    #[serde(default)]
    pub num_seeders: u64,
    #[serde(default)]
    pub window_done: usize,
    #[serde(default)]
    pub window_total: usize,
    #[serde(default)]
    pub stalled_since: i64,
    /// Live CLI sub-step indicator (e.g. "[SUBS 3/10] Whisper transcribing ep-15.mkv")
    #[serde(default)]
    pub active_step: String,
    /// Unix timestamp of the last forward progress heartbeat (used by stuck-job watchdog)
    #[serde(default)]
    pub last_progress_at: i64,
    /// Number of times this pipeline job has been executed/retried
    #[serde(default)]
    pub attempt_count: u32,
    /// Canonical signature of the most recent failure/warning set (for repeat-loop detection)
    #[serde(default)]
    pub last_failure_sig: String,
    /// How many consecutive runs ended with the exact same `last_failure_sig`
    #[serde(default)]
    pub repeat_count: u32,
    /// Non-empty when the watchdog detected a repeat loop or stalled worker
    #[serde(default)]
    pub stuck_reason: Option<String>,
    /// Autonomous self-healing supervisor state (silent background recovery attempts)
    #[serde(default)]
    pub auto_heal_attempts: u32,
    #[serde(default)]
    pub last_auto_heal_at: i64,
    #[serde(default)]
    pub auto_healed_count: u32,
    /// True when only irreducible dead-end issues remain (e.g. no human JP subs exist)
    #[serde(default)]
    pub dead_end: bool,
    /// Monotonic update sequence for deterministic tie-breaking of terminal history within the same second
    #[serde(default)]
    pub updated_seq: u64,
    /// Deterministic structured diagnostics explaining why a job needs attention or failed
    #[serde(default)]
    pub diagnostics: Vec<JobDiagnostic>,
    #[serde(default)]
    pub stages: Vec<StageProgress>,
    #[serde(default)]
    pub items: Vec<JobItem>,
    #[serde(default)]
    pub events: Vec<PipelineEvent>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

pub fn default_stages() -> Vec<StageProgress> {
    STAGE_KEYS
        .iter()
        .zip(STAGE_LABELS.iter())
        .map(|(k, l)| StageProgress {
            key: (*k).to_string(),
            label: (*l).to_string(),
            status: "pending".to_string(),
            detail: String::new(),
            started_at: 0,
            finished_at: 0,
            error: None,
        })
        .collect()
}

fn status_severity_rank(s: &str) -> u8 {
    match s {
        "failed" => 5,
        "running" => 4,
        "warning" => 3,
        "pending" => 2,
        "done" => 1,
        "skipped" => 0,
        _ => 2,
    }
}

fn fold_legacy_group(old: &[StageProgress], keys: &[&str], target_key: &str, target_label: &str) -> StageProgress {
    let members: Vec<&StageProgress> = old
        .iter()
        .filter(|s| keys.iter().any(|k| s.key.eq_ignore_ascii_case(k)))
        .collect();
    if members.is_empty() {
        return StageProgress {
            key: target_key.to_string(),
            label: target_label.to_string(),
            status: "pending".to_string(),
            detail: String::new(),
            started_at: 0,
            finished_at: 0,
            error: None,
        };
    }

    let mut best_status = "skipped";
    let mut best_rank = 0u8;
    let mut started_at = 0i64;
    let mut finished_at = 0i64;
    let mut details: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();

    for m in &members {
        let r = status_severity_rank(&m.status);
        if r > best_rank {
            best_rank = r;
            best_status = m.status.as_str();
        }
        if m.started_at > 0 && (started_at == 0 || m.started_at < started_at) {
            started_at = m.started_at;
        }
        if m.finished_at > finished_at {
            finished_at = m.finished_at;
        }
        let d = m.detail.trim();
        if !d.is_empty() && !details.iter().any(|x| x == d) {
            details.push(d.to_string());
        }
        if let Some(ref e) = m.error {
            let et = e.trim();
            if !et.is_empty() && !errors.iter().any(|x| x == et) {
                errors.push(et.to_string());
            }
        }
    }

    // If all members are "done" or "skipped" and at least one is "done", result is "done"
    if best_status == "skipped" && members.iter().any(|m| m.status == "done") {
        best_status = "done";
    }
    // If any member is running, keep running; if some are done and some pending (interrupted), keep pending
    let detail_joined = if details.len() > 2 {
        details[details.len() - 2..].join(" · ")
    } else {
        details.join(" · ")
    };

    StageProgress {
        key: target_key.to_string(),
        label: target_label.to_string(),
        status: best_status.to_string(),
        detail: detail_joined,
        started_at,
        finished_at,
        error: if errors.is_empty() {
            None
        } else {
            Some(errors.join(" | "))
        },
    }
}

impl PipelineJob {
    pub fn new(id: String, source_kind: &str, raw_name: &str, series_id: &str) -> Self {
        let now = now_unix_secs();
        let parsed = crate::media_parser::parse_media_name(raw_name);
        Self {
            id,
            source_kind: source_kind.to_string(),
            raw_name: raw_name.to_string(),
            status: "active".to_string(),
            parsed_series: parsed,
            resolved_series_id: series_id.to_string(),
            stages: default_stages(),
            last_progress_at: now,
            created_at: now,
            updated_at: now,
            ..Default::default()
        }
    }

    /// Ensure stages strictly conform to the 4 canonical stages, losslessly migrating legacy 9-stage jobs.
    pub fn ensure_stages(&mut self) {
        let already_four = self.stages.len() == STAGE_KEYS.len()
            && self
                .stages
                .iter()
                .zip(STAGE_KEYS.iter())
                .all(|(s, k)| s.key == *k);
        if already_four {
            for (s, lbl) in self.stages.iter_mut().zip(STAGE_LABELS.iter()) {
                s.label = (*lbl).to_string();
            }
            return;
        }
        if self.stages.is_empty() {
            self.stages = default_stages();
            return;
        }
        let old = std::mem::take(&mut self.stages);
        self.stages = vec![
            fold_legacy_group(&old, &["acquire", "verify", "identify"], "acquire", "Acquire"),
            fold_legacy_group(&old, &["subtitles", "sync"], "subtitles", "Subtitles"),
            fold_legacy_group(&old, &["process", "tokenize", "prep", "offload"], "process", "Process"),
            fold_legacy_group(&old, &["ready"], "ready", "Ready"),
        ];
        // Also normalize event stage labels for legacy jobs
        for ev in &mut self.events {
            ev.stage = canonical_stage_key(&ev.stage).to_string();
        }
    }

    pub fn touch_progress(&mut self, active_step: impl Into<String>) {
        let now = now_unix_secs();
        self.active_step = active_step.into();
        self.last_progress_at = now;
        self.updated_at = now;
    }

    pub fn push_event(&mut self, level: &str, stage: &str, item: Option<String>, msg: impl Into<String>) {
        let now = now_unix_secs();
        let message = msg.into();
        let cstage = canonical_stage_key(stage);
        self.events.push(PipelineEvent {
            ts: now,
            level: level.to_string(),
            stage: cstage.to_string(),
            item,
            message,
        });
        if self.events.len() > 300 {
            let drain = self.events.len() - 300;
            self.events.drain(..drain);
        }
        self.last_progress_at = now;
        self.updated_at = now;
    }

    pub fn set_stage(&mut self, key: &str, status: &str, detail: impl Into<String>, error: Option<String>) {
        self.ensure_stages();
        let ckey = canonical_stage_key(key);
        let now = now_unix_secs();
        let detail_s = detail.into();
        if let Some(st) = self.stages.iter_mut().find(|s| s.key == ckey) {
            if st.started_at == 0 && status != "pending" {
                st.started_at = now;
            }
            if status == "running" && st.finished_at > 0 {
                // Re-running a stage on retry: reset timer cleanly
                st.started_at = now;
                st.finished_at = 0;
            }
            if matches!(status, "done" | "warning" | "failed" | "skipped") {
                st.finished_at = now;
            }
            st.status = status.to_string();
            st.detail = detail_s.clone();
            st.error = error;
        }
        if status == "running" {
            self.active_step = format!("[{}] {}", ckey.to_ascii_uppercase(), detail_s);
        }
        self.last_progress_at = now;
        self.updated_at = now;
    }

    /// Recompute `diagnostics`, `status`, and repeat-loop tracking deterministically from stage & item state.
    /// Guarantees:
    /// 1) Every `needs_attention` or `failed` job ALWAYS carries at least one explicit `JobDiagnostic`.
    /// 2) Benign low-SNR auto-sync notes NEVER falsely mark an otherwise complete show as `needs_attention`.
    /// 3) Repeating the exact same failure signature >= 2 times automatically raises `STUCK_LOOP`.
    pub fn recompute_overall_status(&mut self) {
        self.ensure_stages();
        if self.status == "paused" {
            return;
        }

        let any_running = self.stages.iter().any(|s| s.status == "running");
        if any_running {
            self.status = "active".into();
            return;
        }

        let mut diags: Vec<JobDiagnostic> = Vec::new();
        let included_items: Vec<&JobItem> = self.items.iter().filter(|i| i.included).collect();

        // 1. Corrupt media items
        let corrupt: Vec<String> = included_items
            .iter()
            .filter(|i| i.verify.status == "failed")
            .map(|i| i.final_name.clone())
            .collect();
        if !corrupt.is_empty() {
            diags.push(JobDiagnostic {
                code: "MEDIA_CORRUPT".into(),
                severity: "error".into(),
                stage: "acquire".into(),
                summary: format!("{} corrupt media file(s)", corrupt.len()),
                affected_items: corrupt.into_iter().take(12).collect(),
                action_hint: String::new(),
            });
        }

        // 2. Acquire stage explicit error/warning (e.g. aria2 error or AniList mismatch)
        if let Some(acq) = self.stages.iter().find(|s| s.key == "acquire") {
            if acq.status == "failed" && diags.iter().all(|d| d.code != "MEDIA_CORRUPT") {
                diags.push(JobDiagnostic {
                    code: "ACQUIRE_ERR".into(),
                    severity: "error".into(),
                    stage: "acquire".into(),
                    summary: acq.error.clone().unwrap_or_else(|| acq.detail.clone()),
                    affected_items: vec![],
                    action_hint: String::new(),
                });
            } else if acq.status == "warning" {
                let err_txt = acq.error.clone().unwrap_or_else(|| acq.detail.clone());
                let code = if err_txt.to_ascii_lowercase().contains("restart") {
                    "INTERRUPTED"
                } else {
                    "IDENTIFY_WARN"
                };
                diags.push(JobDiagnostic {
                    code: code.into(),
                    severity: "warn".into(),
                    stage: "acquire".into(),
                    summary: err_txt,
                    affected_items: vec![],
                    action_hint: String::new(),
                });
            }
        }

        // 3. Missing Japanese subtitles
        let missing_sub_items: Vec<String> = included_items
            .iter()
            .filter(|i| {
                !i.skip_by_default
                    && (i.subtitles.status == "warning" || i.subtitles.status == "failed")
            })
            .map(|i| {
                if let Some(ref e) = i.subtitles.error {
                    format!("{} ({})", i.final_name, e)
                } else {
                    i.final_name.clone()
                }
            })
            .collect();
        if !missing_sub_items.is_empty() {
            diags.push(JobDiagnostic {
                code: "SUB_MISSING".into(),
                severity: "warn".into(),
                stage: "subtitles".into(),
                summary: format!("{} ep · no JP subs", missing_sub_items.len()),
                affected_items: missing_sub_items.into_iter().take(15).collect(),
                action_hint: String::new(),
            });
        } else if let Some(sub_st) = self.stages.iter().find(|s| s.key == "subtitles") {
            if matches!(sub_st.status.as_str(), "warning" | "failed") {
                let msg = sub_st.error.clone().unwrap_or_else(|| sub_st.detail.clone());
                let code = if msg.to_ascii_lowercase().contains("duplicate") {
                    "SUB_DUP_HASH"
                } else if msg.to_ascii_lowercase().contains("restart") {
                    "INTERRUPTED"
                } else {
                    "SUB_MISSING"
                };
                diags.push(JobDiagnostic {
                    code: code.into(),
                    severity: if sub_st.status == "failed" { "error" } else { "warn" }.into(),
                    stage: "subtitles".into(),
                    summary: msg,
                    affected_items: vec![],
                    action_hint: String::new(),
                });
            }
        }

        // 4. Duplicate subtitle hash warning explicitly recorded in subtitles stage error
        if let Some(sub_st) = self.stages.iter().find(|s| s.key == "subtitles") {
            if let Some(ref err) = sub_st.error {
                if err.to_ascii_lowercase().contains("duplicate")
                    && !diags.iter().any(|d| d.code == "SUB_DUP_HASH")
                {
                    diags.push(JobDiagnostic {
                        code: "SUB_DUP_HASH".into(),
                        severity: "warn".into(),
                        stage: "subtitles".into(),
                        summary: err.clone(),
                        affected_items: vec![],
                        action_hint: String::new(),
                    });
                }
            }
        }

        // 5. R2 Upload / HEAD verify failures
        let r2_failed: Vec<String> = included_items
            .iter()
            .filter(|i| i.offload.status == "failed")
            .map(|i| {
                if let Some(ref e) = i.offload.error {
                    format!("{}: {}", i.final_name, e)
                } else {
                    i.final_name.clone()
                }
            })
            .collect();
        if !r2_failed.is_empty() {
            diags.push(JobDiagnostic {
                code: "R2_UPLOAD_ERR".into(),
                severity: "error".into(),
                stage: "process".into(),
                summary: format!("{} R2 upload failed", r2_failed.len()),
                affected_items: r2_failed.into_iter().take(12).collect(),
                action_hint: String::new(),
            });
        }

        // 6. Media Prep / Tokenize failures
        let proc_failed: Vec<String> = included_items
            .iter()
            .filter(|i| i.prep.status == "failed" || i.tokenize.status == "failed")
            .map(|i| {
                let err = i
                    .prep
                    .error
                    .as_deref()
                    .or(i.tokenize.error.as_deref())
                    .unwrap_or("processing error");
                format!("{}: {}", i.final_name, err)
            })
            .collect();
        if !proc_failed.is_empty() {
            diags.push(JobDiagnostic {
                code: "PROCESS_ERR".into(),
                severity: "error".into(),
                stage: "process".into(),
                summary: format!("{} prep/tokenize failed", proc_failed.len()),
                affected_items: proc_failed.into_iter().take(12).collect(),
                action_hint: String::new(),
            });
        } else if let Some(proc_st) = self.stages.iter().find(|s| s.key == "process") {
            if matches!(proc_st.status.as_str(), "failed" | "warning")
                && !diags.iter().any(|d| d.stage == "process")
            {
                let msg = proc_st.error.clone().unwrap_or_else(|| proc_st.detail.clone());
                let code = if msg.to_ascii_lowercase().contains("restart") {
                    "INTERRUPTED"
                } else if msg.to_ascii_lowercase().contains("r2") {
                    "R2_UPLOAD_ERR"
                } else {
                    "PROCESS_ERR"
                };
                diags.push(JobDiagnostic {
                    code: code.into(),
                    severity: if proc_st.status == "failed" { "error" } else { "warn" }.into(),
                    stage: "process".into(),
                    summary: msg,
                    affected_items: vec![],
                    action_hint: String::new(),
                });
            }
        }

        // 7. Repeat-Loop Stuck Detector: if consecutive runs end with the exact same failure signature >= 2x!
        let failure_sig: String = diags
            .iter()
            .map(|d| format!("{}:{}:{}", d.code, d.affected_items.len(), d.summary))
            .collect::<Vec<_>>()
            .join("||");

        if failure_sig.is_empty() {
            self.last_failure_sig.clear();
            self.repeat_count = 0;
            self.stuck_reason = None;
        } else {
            if self.last_failure_sig == failure_sig && self.attempt_count >= 2 {
                self.repeat_count = self.repeat_count.saturating_add(1).max(2);
            } else {
                self.last_failure_sig = failure_sig;
                self.repeat_count = 1;
            }
            if self.repeat_count >= 2 {
                let first_sum = diags
                    .first()
                    .map(|d| d.summary.clone())
                    .unwrap_or_else(|| "Unresolved failure".into());
                let stuck_msg = format!("{} ({}x)", first_sum, self.repeat_count);
                self.stuck_reason = Some(stuck_msg.clone());
                diags.insert(
                    0,
                    JobDiagnostic {
                        code: "STUCK_LOOP".into(),
                        severity: "error".into(),
                        stage: diags.first().map(|d| d.stage.clone()).unwrap_or_else(|| "ready".into()),
                        summary: stuck_msg,
                        affected_items: vec![],
                        action_hint: String::new(),
                    },
                );
            } else {
                self.stuck_reason = None;
            }
        }

        self.diagnostics = diags;
        self.dead_end = self.is_dead_end_only();
        self.active_step.clear();

        let has_error = self.diagnostics.iter().any(|d| d.severity == "error")
            || self.stages.iter().any(|s| s.status == "failed");
        let has_warn = !self.diagnostics.is_empty()
            || self.stages.iter().any(|s| s.status == "warning");
        let ready_done = self
            .stages
            .iter()
            .find(|s| s.key == "ready")
            .map(|s| s.status == "done" || s.status == "warning")
            .unwrap_or(false);

        if has_error {
            self.status = if ready_done {
                "needs_attention".into()
            } else {
                "failed".into()
            };
        } else if has_warn {
            self.status = "needs_attention".into();
        } else if ready_done {
            self.status = "complete".into();
        } else {
            self.status = "active".into();
        }
    }

    /// True when the job has reached a terminal state eligible for history retention pruning.
    /// Non-terminal jobs (active, queued, running, pending, paused, needs_attention) are never evicted.
    pub fn is_terminal(&self) -> bool {
        matches!(
            self.status.as_str(),
            "complete" | "completed" | "failed" | "cancelled" | "canceled"
        )
    }

    /// True when the job has a technical failure the autonomous supervisor can silently retry/heal.
    pub fn is_recoverable_technical_failure(&self) -> bool {
        if self.auto_heal_attempts >= 3 || self.resolved_series_id.is_empty() {
            return false;
        }
        if !matches!(self.status.as_str(), "failed" | "needs_attention") {
            return false;
        }
        self.diagnostics.iter().any(|d| {
            matches!(
                d.code.as_str(),
                "R2_UPLOAD_ERR" | "PROCESS_ERR" | "INTERRUPTED" | "SUB_DUP_HASH" | "ACQUIRE_ERR"
            )
        })
    }

    /// True when every non-STUCK_LOOP diagnostic is an irreducible dead end (no subs or corrupt file).
    pub fn is_dead_end_only(&self) -> bool {
        let real: Vec<&JobDiagnostic> = self
            .diagnostics
            .iter()
            .filter(|d| d.code != "STUCK_LOOP")
            .collect();
        !real.is_empty()
            && real
                .iter()
                .all(|d| matches!(d.code.as_str(), "SUB_MISSING" | "MEDIA_CORRUPT"))
    }

    /// Exponential backoff (45s -> 300s -> 900s) for silent background auto-healing.
    pub fn auto_heal_backoff_secs(&self) -> i64 {
        match self.auto_heal_attempts {
            0 => 45,
            1 => 300,
            _ => 900,
        }
    }

    /// Runtime read-time stall check: annotates an `active` job with `STUCK_STALLED` if it has made
    /// zero progress for `stall_threshold_secs` (default 180s for workers, 90s for 0-peer torrents).
    pub fn evaluate_live_stall(&mut self, now: i64) {
        if self.status != "active" {
            return;
        }
        let ref_ts = if self.last_progress_at > 0 {
            self.last_progress_at
        } else {
            self.updated_at
        };
        if ref_ts <= 0 || now <= ref_ts {
            return;
        }
        let idle_secs = now - ref_ts;
        let is_torrent = matches!(self.source_kind.as_str(), "torrent" | "magnet");
        let acq_running = self
            .stages
            .iter()
            .find(|s| s.key == "acquire")
            .map(|s| s.status == "running")
            .unwrap_or(false);

        if is_torrent && acq_running && self.download_speed == 0 && self.connections == 0 && idle_secs >= 90 {
            let reason = format!(
                "Torrent stalled with 0 peers / 0 B/s for {}m {}s — waiting for seeders or dead magnet",
                idle_secs / 60,
                idle_secs % 60
            );
            self.stuck_reason = Some(reason.clone());
            if !self.diagnostics.iter().any(|d| d.code == "STUCK_STALLED") {
                self.diagnostics.insert(
                    0,
                    JobDiagnostic {
                        code: "STUCK_STALLED".into(),
                        severity: "warn".into(),
                        stage: "acquire".into(),
                        summary: reason,
                        affected_items: vec![],
                        action_hint: String::new(),
                    },
                );
            }
        } else if !acq_running && idle_secs >= 180 {
            let step = if self.active_step.is_empty() {
                "pipeline worker".to_string()
            } else {
                self.active_step.clone()
            };
            let reason = format!(
                "No progress heartbeat for {}m {}s while in {}",
                idle_secs / 60,
                idle_secs % 60,
                step
            );
            self.stuck_reason = Some(reason.clone());
            if !self.diagnostics.iter().any(|d| d.code == "STUCK_STALLED") {
                self.diagnostics.insert(
                    0,
                    JobDiagnostic {
                        code: "STUCK_STALLED".into(),
                        severity: "warn".into(),
                        stage: self
                            .stages
                            .iter()
                            .find(|s| s.status == "running")
                            .map(|s| s.key.clone())
                            .unwrap_or_else(|| "process".into()),
                        summary: reason,
                        affected_items: vec![],
                        action_hint: String::new(),
                    },
                );
            }
        }
    }
}

// ================= ATOMIC CRASH-SAFE PERSISTENT JOB STORE =================

static JOBS_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn jobs_lock() -> &'static Mutex<()> {
    JOBS_LOCK.get_or_init(|| Mutex::new(()))
}

fn jobs_file_path(app_root: &Path) -> PathBuf {
    app_root.join("data").join("seeder").join("jobs.json")
}

fn jobs_mem_cache() -> &'static Mutex<HashMap<PathBuf, Vec<PipelineJob>>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Vec<PipelineJob>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Atomic JSON read with in-memory cache & `.bak` recovery — NEVER wipes jobs to `[]` on transient corruption!
pub fn load_jobs(app_root: &Path) -> Vec<PipelineJob> {
    let _g = jobs_lock().lock().unwrap();
    load_jobs_unlocked(app_root)
}

fn load_jobs_unlocked(app_root: &Path) -> Vec<PipelineJob> {
    let p = jobs_file_path(app_root);
    if let Ok(c) = jobs_mem_cache().lock() {
        if let Some(hit) = c.get(&p) {
            return hit.clone();
        }
    }
    let bak = p.with_extension("json.bak");
    let loaded = if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(mut jobs) = serde_json::from_str::<Vec<PipelineJob>>(&raw) {
            for j in &mut jobs {
                j.ensure_stages();
            }
            Some(jobs)
        } else {
            None
        }
    } else {
        None
    };
    let jobs = loaded
        .or_else(|| {
            fs::read_to_string(&bak).ok().and_then(|raw| {
                serde_json::from_str::<Vec<PipelineJob>>(&raw).ok().map(|mut jobs| {
                    for j in &mut jobs {
                        j.ensure_stages();
                    }
                    jobs
                })
            })
        })
        .unwrap_or_default();
    if let Ok(mut c) = jobs_mem_cache().lock() {
        c.insert(p, jobs.clone());
    }
    jobs
}

pub const MAX_TERMINAL_JOB_HISTORY: usize = 80;

fn next_job_update_seq(jobs: &[PipelineJob]) -> u64 {
    jobs.iter()
        .map(|j| j.updated_seq)
        .max()
        .unwrap_or(0)
        .saturating_add(1)
}

/// Enforces retention ONLY on terminal jobs (`complete`, `failed`, `cancelled`),
/// preserving 100% of non-terminal (active/queued/running/paused/needs_attention) jobs.
fn prune_terminal_history(jobs: &mut Vec<PipelineJob>, max_terminal: usize) {
    let mut terminal_entries: Vec<(usize, i64, u64)> = jobs
        .iter()
        .enumerate()
        .filter(|(_, j)| j.is_terminal())
        .map(|(idx, j)| (idx, j.updated_at, j.updated_seq))
        .collect();
    if terminal_entries.len() <= max_terminal {
        return;
    }
    let to_evict = terminal_entries.len() - max_terminal;
    // Evict oldest terminal jobs first: lowest `updated_at`, then lowest monotonic `updated_seq`, then tail index.
    terminal_entries
        .sort_by_key(|&(idx, updated_at, updated_seq)| (updated_at, updated_seq, std::cmp::Reverse(idx)));
    let evict_set: std::collections::HashSet<usize> = terminal_entries
        .into_iter()
        .take(to_evict)
        .map(|(idx, _, _)| idx)
        .collect();
    let mut cur = 0usize;
    jobs.retain(|_| {
        let keep = !evict_set.contains(&cur);
        cur += 1;
        keep
    });
}

fn save_jobs_unlocked(app_root: &Path, jobs: &[PipelineJob]) -> Result<(), String> {
    let p = jobs_file_path(app_root);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create seeder dir failed: {}", e))?;
    }
    let json = serde_json::to_vec(jobs).map_err(|e| format!("serialize jobs failed: {}", e))?;
    if p.is_file() {
        if let Ok(meta) = fs::metadata(&p) {
            if meta.len() > 2 {
                let _ = fs::copy(&p, p.with_extension("json.bak"));
            }
        }
    }
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, &json).map_err(|e| format!("write jobs.tmp failed: {}", e))?;
    if let Err(e) = fs::rename(&tmp, &p) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("rename jobs.tmp failed: {}", e));
    }
    if let Ok(mut c) = jobs_mem_cache().lock() {
        c.insert(p, jobs.to_vec());
    }
    Ok(())
}

/// Conditional mutation that surfaces persistence errors directly to callers.
/// Only writes `jobs.json` to disk when closure returns `(true, R)`.
pub fn try_mutate_jobs_if_dirty<F, R>(app_root: &Path, f: F) -> Result<R, String>
where
    F: FnOnce(&mut Vec<PipelineJob>) -> (bool, R),
{
    let _g = jobs_lock().lock().unwrap();
    let mut jobs = load_jobs_unlocked(app_root);
    let (dirty, out) = f(&mut jobs);
    if dirty {
        prune_terminal_history(&mut jobs, MAX_TERMINAL_JOB_HISTORY);
        save_jobs_unlocked(app_root, &jobs)?;
    }
    Ok(out)
}

/// Unconditional mutation that surfaces persistence errors directly to callers.
pub fn try_mutate_jobs<F, R>(app_root: &Path, f: F) -> Result<R, String>
where
    F: FnOnce(&mut Vec<PipelineJob>) -> R,
{
    let _g = jobs_lock().lock().unwrap();
    let mut jobs = load_jobs_unlocked(app_root);
    let out = f(&mut jobs);
    prune_terminal_history(&mut jobs, MAX_TERMINAL_JOB_HISTORY);
    save_jobs_unlocked(app_root, &jobs)?;
    Ok(out)
}

/// Conditional mutation: only writes `jobs.json` to disk when closure returns `(true, R)`!
pub fn mutate_jobs_if_dirty<F, R>(app_root: &Path, f: F) -> R
where
    F: FnOnce(&mut Vec<PipelineJob>) -> (bool, R),
{
    let _g = jobs_lock().lock().unwrap();
    let mut jobs = load_jobs_unlocked(app_root);
    let (dirty, out) = f(&mut jobs);
    if dirty {
        prune_terminal_history(&mut jobs, MAX_TERMINAL_JOB_HISTORY);
        if let Err(e) = save_jobs_unlocked(app_root, &jobs) {
            eprintln!("[pipeline] save_jobs failed: {}", e);
        }
    }
    out
}

pub fn mutate_jobs<F, R>(app_root: &Path, f: F) -> R
where
    F: FnOnce(&mut Vec<PipelineJob>) -> R,
{
    let _g = jobs_lock().lock().unwrap();
    let mut jobs = load_jobs_unlocked(app_root);
    let out = f(&mut jobs);
    prune_terminal_history(&mut jobs, MAX_TERMINAL_JOB_HISTORY);
    if let Err(e) = save_jobs_unlocked(app_root, &jobs) {
        eprintln!("[pipeline] save_jobs failed: {}", e);
    }
    out
}

pub fn try_upsert_job(app_root: &Path, mut job: PipelineJob) -> Result<(), String> {
    job.ensure_stages();
    try_mutate_jobs(app_root, |jobs| {
        job.updated_seq = next_job_update_seq(jobs);
        if let Some(existing) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job.id)) {
            *existing = job;
        } else {
            jobs.insert(0, job);
        }
    })
}

pub fn upsert_job(app_root: &Path, mut job: PipelineJob) {
    job.ensure_stages();
    mutate_jobs(app_root, |jobs| {
        job.updated_seq = next_job_update_seq(jobs);
        if let Some(existing) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job.id)) {
            *existing = job;
        } else {
            jobs.insert(0, job);
        }
    });
}

pub fn try_update_job<F>(app_root: &Path, job_id: &str, f: F) -> Result<bool, String>
where
    F: FnOnce(&mut PipelineJob),
{
    try_mutate_jobs_if_dirty(app_root, |jobs| {
        let seq = next_job_update_seq(jobs);
        if let Some(j) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(job_id)) {
            j.ensure_stages();
            f(j);
            j.updated_at = now_unix_secs();
            j.updated_seq = seq;
            (true, true)
        } else {
            (false, false)
        }
    })
}

pub fn update_job<F>(app_root: &Path, job_id: &str, f: F) -> bool
where
    F: FnOnce(&mut PipelineJob),
{
    mutate_jobs_if_dirty(app_root, |jobs| {
        let seq = next_job_update_seq(jobs);
        if let Some(j) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(job_id)) {
            j.ensure_stages();
            f(j);
            j.updated_at = now_unix_secs();
            j.updated_seq = seq;
            (true, true)
        } else {
            (false, false)
        }
    })
}

pub fn remove_job(app_root: &Path, job_id: &str) -> bool {
    mutate_jobs(app_root, |jobs| {
        let before = jobs.len();
        jobs.retain(|j| !j.id.eq_ignore_ascii_case(job_id));
        jobs.len() != before
    })
}

/// Removes ALL pipeline jobs belonging to a deleted series (`resolved_series_id == series_id`,
/// `upload-{series_id}`, or `repair-{series_id}`) and returns removed `(id, gid)` pairs for aria2 cleanup.
pub fn remove_jobs_for_series(app_root: &Path, series_id: &str) -> Vec<(String, String)> {
    let up_id = format!("upload-{}", series_id);
    let rep_id = format!("repair-{}", series_id);
    mutate_jobs(app_root, |jobs| {
        let mut removed = Vec::new();
        jobs.retain(|j| {
            let matches_series = j.resolved_series_id.eq_ignore_ascii_case(series_id)
                || j.id.eq_ignore_ascii_case(&up_id)
                || j.id.eq_ignore_ascii_case(&rep_id);
            if matches_series {
                removed.push((j.id.clone(), j.gid.clone()));
                false
            } else {
                true
            }
        });
        removed
    })
}

pub fn clear_completed_jobs(app_root: &Path) -> usize {
    mutate_jobs(app_root, |jobs| {
        let before = jobs.len();
        jobs.retain(|j| j.status != "complete");
        before.saturating_sub(jobs.len())
    })
}

/// On first boot after upgrading, seeds historical receipts from `data/seeder/index.json`
/// so existing catalogued torrents are immediately visible in the Completed tab!
pub fn bootstrap_legacy_jobs_if_empty(app_root: &Path) {
    let p = jobs_file_path(app_root);
    if p.exists() {
        return;
    }
    let idx_path = app_root.join("data").join("seeder").join("index.json");
    let Ok(raw) = fs::read_to_string(&idx_path) else {
        return;
    };
    let Ok(recs) = serde_json::from_str::<Vec<crate::seeder::SavedSeedRecord>>(&raw) else {
        return;
    };
    if recs.is_empty() {
        return;
    }
    let mut initial_jobs = Vec::new();
    for r in recs {
        if r.info_hash.is_empty() {
            continue;
        }
        let mut job = PipelineJob::new(
            r.info_hash.clone(),
            "torrent",
            &r.name,
            &r.catalog_series_id,
        );
        job.magnet = r.magnet;
        job.total_bytes = r.total_bytes;
        job.completed_bytes = if r.catalogued { r.total_bytes } else { 0 };
        job.created_at = r.created_at;
        job.updated_at = r.created_at;
        job.has_torrent = app_root
            .join("data")
            .join("seeder")
            .join(format!("{}.torrent", r.info_hash))
            .is_file();
        if r.catalogued {
            job.status = "complete".into();
            for st in &mut job.stages {
                st.status = "done".into();
                st.detail = "Imported from prior seeder history".into();
                st.started_at = r.created_at;
                st.finished_at = r.created_at;
            }
            job.push_event(
                "info",
                "ready",
                None,
                format!("Migrated legacy completed record -> series '{}'", r.catalog_series_id),
            );
        }
        initial_jobs.push(job);
    }
    if !initial_jobs.is_empty() {
        mutate_jobs(app_root, |jobs| {
            if jobs.is_empty() {
                *jobs = initial_jobs;
            }
        });
    }
}

/// On server startup:
/// 1) Migrates all jobs cleanly to the 4-stage schema and recomputes honest diagnostics/statuses
///    (fixing false `needs_attention` cards where all stages were actually done!).
/// 2) Deduplicates historical `repair-<series_id>-<timestamp>` piles, keeping only the latest
///    per series (normalized to `repair-<series_id>`).
/// 3) Transitions any orphaned mid-flight `active` repair/upload/local job cleanly into
///    `needs_attention` with an explicit `INTERRUPTED` diagnostic so nothing stays stuck forever.
pub fn recover_interrupted_jobs_on_boot(app_root: &Path) {
    mutate_jobs(app_root, |jobs| {
        // First migrate every job to 4 stages
        for j in jobs.iter_mut() {
            j.ensure_stages();
        }

        // Deduplicate multiple repair jobs for the same series_id (keep the newest one!)
        let mut seen_repair_series: HashMap<String, usize> = HashMap::new();
        let mut keep_flags = vec![true; jobs.len()];
        for (idx, j) in jobs.iter().enumerate() {
            if j.source_kind == "repair" && !j.resolved_series_id.is_empty() {
                let key = j.resolved_series_id.to_ascii_lowercase();
                if let Some(&prev_idx) = seen_repair_series.get(&key) {
                    if j.updated_at > jobs[prev_idx].updated_at {
                        keep_flags[prev_idx] = false;
                        seen_repair_series.insert(key, idx);
                    } else {
                        keep_flags[idx] = false;
                    }
                } else {
                    seen_repair_series.insert(key, idx);
                }
            }
        }
        let mut idx = 0usize;
        jobs.retain(|_| {
            let k = keep_flags[idx];
            idx += 1;
            k
        });

        for j in jobs.iter_mut() {
            if j.source_kind == "repair" && !j.resolved_series_id.is_empty() {
                j.id = format!("repair-{}", j.resolved_series_id);
            }
            if j.status == "active" && matches!(j.source_kind.as_str(), "repair" | "upload" | "local") {
                let mut had_running = false;
                for st in &mut j.stages {
                    if st.status == "running" {
                        st.status = "warning".into();
                        st.error = Some("Interrupted by server restart — click Retry".into());
                        st.finished_at = now_unix_secs();
                        had_running = true;
                    }
                }
                if !had_running {
                    if let Some(st) = j.stages.iter_mut().find(|s| s.status == "pending") {
                        st.status = "warning".into();
                        st.detail = "Interrupted before start".into();
                        st.error = Some("Interrupted by server restart — click Retry".into());
                    }
                }
                j.push_event(
                    "warn",
                    "ready",
                    None,
                    "Interrupted by server restart — click Retry to resume",
                );
                j.recompute_overall_status();
            } else if j.status == "needs_attention" || j.status == "failed" {
                // Recompute diagnostics & status with honest 4-stage rules (clears false alarms!)
                j.recompute_overall_status();
            }
        }
    });
}

// ================= DISK-BACKED EPISODE TOKEN & SENTENCE INDEX CACHE =================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedLemmaRow {
    pub lemma: String,
    pub reading: String,
    pub content: bool,
    pub auto_ignore: bool,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedExampleSentence {
    pub start: f64,
    pub end: f64,
    pub text: String,
    /// Distinct Japanese content lemmas present in this cue (for O(1) Dictionary lookup!)
    pub lemmas: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodeTokenDiskCache {
    pub version: u32,
    pub sub_sig: String,
    pub anime_id: String,
    pub episode_id: String,
    pub subtitle_file: String,
    pub cue_count: usize,
    pub token_count: usize,
    pub unique_lemmas: usize,
    pub lemmas: Vec<CachedLemmaRow>,
    pub sentences: Vec<CachedExampleSentence>,
}

pub fn subtitle_file_signature(sub_path: &Path) -> String {
    match fs::metadata(sub_path) {
        Ok(m) => {
            let mtime = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            format!("{}:{}", m.len(), mtime)
        }
        Err(_) => String::new(),
    }
}

pub fn token_cache_path(media_root: &Path, anime_id: &str, episode_id: &str) -> PathBuf {
    let safe_ep: String = episode_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    media_root
        .join(anime_id)
        .join(".tokens")
        .join(format!("{}.json", safe_ep))
}

pub const TOKEN_CACHE_VERSION: u32 = 8;

pub fn load_episode_token_cache(
    media_root: &Path,
    anime_id: &str,
    episode_id: &str,
    sub_path: &Path,
) -> Option<EpisodeTokenDiskCache> {
    let p = token_cache_path(media_root, anime_id, episode_id);
    let raw = fs::read_to_string(&p).ok()?;
    let cached: EpisodeTokenDiskCache = serde_json::from_str(&raw).ok()?;
    let expected_sig = subtitle_file_signature(sub_path);
    if cached.version == TOKEN_CACHE_VERSION && !expected_sig.is_empty() && cached.sub_sig == expected_sig {
        Some(cached)
    } else {
        None
    }
}

pub fn save_episode_token_cache(
    media_root: &Path,
    cache: &EpisodeTokenDiskCache,
) -> Result<(), String> {
    let p = token_cache_path(media_root, &cache.anime_id, &cache.episode_id);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create .tokens dir failed: {}", e))?;
    }
    let json = serde_json::to_string(cache).map_err(|e| format!("serialize token cache failed: {}", e))?;
    let tmp = p.with_extension("json.tmp");
    fs::write(&tmp, &json).map_err(|e| format!("write token cache tmp failed: {}", e))?;
    fs::rename(&tmp, &p).map_err(|e| format!("rename token cache tmp failed: {}", e))
}

/// Saves a probed media duration into `media/<series_id>/.media_probe.json` atomically.
pub fn record_media_probe_duration(
    media_root: &Path,
    series_id: &str,
    filename: &str,
    probe: &crate::subs::MediaStreamProbe,
) {
    if !probe.valid || probe.duration_secs < 1.0 {
        return;
    }
    let dir = media_root.join(series_id);
    let _ = fs::create_dir_all(&dir);
    let p = dir.join(".media_probe.json");
    let mut map: serde_json::Map<String, serde_json::Value> = fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();
    map.insert(
        filename.to_string(),
        serde_json::json!({
            "duration_secs": probe.duration_secs,
            "has_video": probe.has_video,
            "video_codec": probe.video_codec,
            "jpn_audio_codec": probe.jpn_audio_codec,
            "audio_count": probe.audio_count,
        }),
    );
    if let Ok(json) = serde_json::to_string_pretty(&serde_json::Value::Object(map)) {
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, &p);
        }
    }
}

/// Loads `media/<series_id>/.r2_verified.json` mapping `filename -> verified_size` (non-zero header confirmed).
pub fn load_r2_verified_map(media_root: &Path, series_id: &str) -> HashMap<String, u64> {
    let p = media_root.join(series_id).join(".r2_verified.json");
    fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, u64>>(&s).ok())
        .unwrap_or_default()
}

/// Atomically persists `media/<series_id>/.r2_verified.json`.
pub fn save_r2_verified_map(media_root: &Path, series_id: &str, map: &HashMap<String, u64>) {
    let dir = media_root.join(series_id);
    let _ = fs::create_dir_all(&dir);
    let p = dir.join(".r2_verified.json");
    if let Ok(json) = serde_json::to_string_pretty(map) {
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, &p);
        }
    }
}

/// Loads known corrupt R2 filenames persisted in `media/<series_id>/.r2_corrupt.json` (for Audit display).
pub fn load_r2_corrupt_list(media_root: &Path, series_id: &str) -> Vec<String> {
    let p = media_root.join(series_id).join(".r2_corrupt.json");
    fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

/// Atomically persists (or removes when empty) `media/<series_id>/.r2_corrupt.json`.
pub fn save_r2_corrupt_list(media_root: &Path, series_id: &str, bad: &[String]) {
    let dir = media_root.join(series_id);
    let p = dir.join(".r2_corrupt.json");
    if bad.is_empty() {
        let _ = fs::remove_file(&p);
        return;
    }
    let _ = fs::create_dir_all(&dir);
    if let Ok(json) = serde_json::to_string_pretty(bad) {
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, &p);
        }
    }
}

// ================= ENGINE HEALTH DIAGNOSTICS =================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineHealthReport {
    pub aria2_installed: bool,
    pub aria2_running: bool,
    pub aria2_version: String,
    pub ffmpeg_ok: bool,
    pub ffprobe_ok: bool,
    pub archive_tools: Vec<String>,
    pub sudachi_ready: bool,
    pub whisper_ready: bool,
    pub r2_configured: bool,
    pub jimaku_configured: bool,
    pub free_disk_gb: Option<f64>,
    pub dynamic_window_gb: Option<f64>,
    pub disk_reserve_gb: Option<f64>,
    pub committed_download_gb: Option<f64>,
    pub aria2_log_tail: Vec<String>,
}

fn cmd_exists(bin: &str, arg: &str) -> bool {
    Command::new(bin)
        .arg(arg)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

pub fn collect_engine_health(
    app_root: &Path,
    sudachi_ready: bool,
    whisper_ready: bool,
    r2_configured: bool,
    jimaku_configured: bool,
    aria2_available: bool,
    aria2_running: bool,
    aria2_version: String,
) -> EngineHealthReport {
    // Static binary probes cached once per process lifetime (eliminates 6 subprocess spawns per /api/pipeline/jobs poll!)
    static STATIC_PROBES: OnceLock<(Vec<String>, bool, bool)> = OnceLock::new();
    let (archive_tools, ffmpeg_ok, ffprobe_ok) = STATIC_PROBES.get_or_init(|| {
        let mut tools = Vec::new();
        if cmd_exists("unzip", "-v") {
            tools.push("unzip".into());
        }
        for b in ["7z", "7zz", "unrar"] {
            if Command::new(b)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok()
            {
                tools.push(b.into());
            }
        }
        (tools, cmd_exists("ffmpeg", "-version"), cmd_exists("ffprobe", "-version"))
    });
    let budget_plan = crate::seeder::live_storage_budget_pub(app_root);
    let free_disk_gb = budget_plan
        .map(|p| ((p.avail_bytes as f64 / 1e9) * 10.0).round() / 10.0)
        .or_else(|| {
            crate::seeder::available_disk_bytes_pub(&app_root.join("data"))
                .map(|b| ((b as f64 / 1e9) * 10.0).round() / 10.0)
        });
    let dynamic_window_gb = budget_plan.map(|p| ((p.window_budget_bytes as f64 / 1e9) * 10.0).round() / 10.0);
    let disk_reserve_gb = budget_plan.map(|p| ((p.reserve_bytes as f64 / 1e9) * 10.0).round() / 10.0);
    let committed_download_gb = budget_plan.map(|p| ((p.committed_bytes as f64 / 1e9) * 10.0).round() / 10.0);

    // Read only the tail 16 KB of aria2c.log instead of the entire file!
    let log_path = app_root.join("data").join("seeder").join("aria2c.log");
    let aria2_log_tail: Vec<String> = fs::File::open(&log_path)
        .ok()
        .and_then(|mut f| {
            use std::io::{Read, Seek, SeekFrom};
            let len = f.metadata().ok()?.len();
            if len > 16384 {
                let _ = f.seek(SeekFrom::End(-16384));
            }
            let mut s = String::new();
            let _ = f.read_to_string(&mut s);
            let lines: Vec<String> = s.lines().map(|l| l.to_string()).collect();
            let start = lines.len().saturating_sub(35);
            Some(lines[start..].to_vec())
        })
        .unwrap_or_default();

    EngineHealthReport {
        aria2_installed: aria2_available,
        aria2_running,
        aria2_version,
        ffmpeg_ok: *ffmpeg_ok,
        ffprobe_ok: *ffprobe_ok,
        archive_tools: archive_tools.clone(),
        sudachi_ready,
        whisper_ready,
        r2_configured,
        jimaku_configured,
        free_disk_gb,
        dynamic_window_gb,
        disk_reserve_gb,
        committed_download_gb,
        aria2_log_tail,
    }
}

// ================= EXISTING LIBRARY AUDIT (DRY-RUN DIAGNOSTIC) =================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeriesAuditFinding {
    pub series_id: String,
    pub title: String,
    pub total_episodes: usize,
    pub available_episodes: usize,
    pub missing_subs: usize,
    pub duplicate_sub_groups: usize,
    pub untokenized_subs: usize,
    #[serde(default)]
    pub missing_traces: usize,
    #[serde(default)]
    pub invalid_traces: usize,
    pub stranded_local_videos: usize,
    pub missing_thumbs: usize,
    pub has_meta: bool,
    pub has_franchise_graph: bool,
    pub has_cover: bool,
    pub has_logo: bool,
    pub suggested_clean_slug: Option<String>,
    pub issues: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryAuditReport {
    pub audited_at: i64,
    pub series_count: usize,
    pub total_issues: usize,
    pub series: Vec<SeriesAuditFinding>,
}

fn fnv1a_file_hash(path: &Path) -> Option<u64> {
    let bytes = fs::read(path).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    Some(h)
}

pub fn find_duplicate_subtitle_groups(series_dir: &Path) -> Vec<Vec<String>> {
    let mut sub_hashes: HashMap<u64, Vec<String>> = HashMap::new();
    let Ok(rd) = fs::read_dir(series_dir) else {
        return Vec::new();
    };
    for ent in rd.flatten() {
        let p = ent.path();
        if !p.is_file() || !crate::media_parser::is_subtitle_path(&p) {
            continue;
        }
        if let (Some(name), Some(h)) = (p.file_name().and_then(|n| n.to_str()), fnv1a_file_hash(&p)) {
            sub_hashes.entry(h).or_default().push(name.to_string());
        }
    }
    let mut groups: Vec<Vec<String>> = sub_hashes
        .into_values()
        .filter(|v| v.len() >= 2)
        .map(|mut v| {
            v.sort();
            v
        })
        .collect();
    groups.sort();
    groups
}

pub fn audit_library(
    app_root: &Path,
    media_root: &Path,
    library: &[crate::models::AnimeSeries],
    r2_configured: bool,
) -> LibraryAuditReport {
    let mut out = Vec::new();
    let mut total_issues = 0usize;
    let logos_dir = app_root.join("data").join("logos");
    let syn_store = crate::synopsis::SynopsisStore::load(&app_root.join("data").join("synopses.json"));

    for ser in library {
        let dir = media_root.join(&ser.id);
        let avail: Vec<_> = ser.episodes.iter().filter(|e| e.available).collect();
        if avail.is_empty() {
            continue;
        }
        let mut issues = Vec::new();
        let mut missing_subs = 0usize;
        let mut untokenized_subs = 0usize;
        let mut missing_traces = 0usize;
        let mut invalid_traces = 0usize;
        let mut stranded_local_videos = 0usize;
        let mut missing_thumbs = 0usize;
        let mut sub_hashes: HashMap<u64, Vec<String>> = HashMap::new();

        for ep in &avail {
            let Some(ref fname) = ep.filename else { continue };
            let parsed = crate::media_parser::parse_media_path(None, fname);
            let local_media = dir.join(fname);
            if r2_configured && local_media.is_file() {
                stranded_local_videos += 1;
            }
            if !parsed.skip_by_default && !ep.has_subtitles {
                missing_subs += 1;
            }
            if let Some(ref sf) = ep.subtitle_file {
                let sp = dir.join(sf);
                if sp.is_file() {
                    if load_episode_token_cache(media_root, &ser.id, &ep.id, &sp).is_none() {
                        untokenized_subs += 1;
                    }
                    if let Some(h) = fnv1a_file_hash(&sp) {
                        sub_hashes.entry(h).or_default().push(sf.clone());
                    }
                    let syn_key = format!("{}/{}", ser.id, ep.id);
                    match syn_store.episodes.get(&syn_key) {
                        Some(entry) if entry.ai_generated => {
                            if let Ok(cues) = crate::subs::load_subtitles(&sp) {
                                if !cues.is_empty()
                                    && crate::synopsis::validate_episode_synopsis(entry, &cues).is_err()
                                {
                                    invalid_traces += 1;
                                }
                            }
                        }
                        _ => {
                            missing_traces += 1;
                        }
                    }
                }
            }
            if parsed.is_video {
                let safe_eid: String = ep
                    .id
                    .chars()
                    .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                    .collect();
                let thumb_a = dir.join(".thumbs").join(format!("{}.jpg", safe_eid));
                let thumb_b = dir.join(".thumbs").join(format!("ep-{:02}.jpg", ep.number));
                if !thumb_a.is_file() && !thumb_b.is_file() {
                    missing_thumbs += 1;
                }
            }
        }

        let dup_groups: Vec<&Vec<String>> = sub_hashes.values().filter(|v| v.len() >= 2).collect();
        let duplicate_sub_groups = dup_groups.len();

        let meta_path = dir.join("series_meta.json");
        let meta_opt: Option<crate::kitsunekko::CachedSeriesMeta> = fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok());
        let has_meta = meta_opt.is_some();
        let has_franchise_graph = meta_opt
            .as_ref()
            .map(|m| !m.franchise_seasons.is_empty())
            .unwrap_or(false);
        let has_logo = ["png", "webp", "jpg"]
            .iter()
            .any(|ext| logos_dir.join(format!("{}.{}", ser.id, ext)).is_file());
        let logo_checked = dir.join(".logo_checked").is_file();

        let clean_slug = crate::media_parser::parse_media_name(&ser.id.replace('-', " ")).canonical_slug;
        let suggested_clean_slug = if !clean_slug.is_empty()
            && clean_slug != ser.id
            && !clean_slug.starts_with("jp-")
            && ser.id.len() > clean_slug.len() + 2
        {
            Some(clean_slug)
        } else {
            None
        };

        let r2_corrupt = load_r2_corrupt_list(media_root, &ser.id);

        // ONLY flag real, actionable issues that Repair can genuinely address or diagnose!
        if !r2_corrupt.is_empty() {
            issues.push(format!(
                "[R2_CORRUPT] {} cloud episode(s) have zeroed/corrupt headers (auto-healable from stored .torrent): {}",
                r2_corrupt.len(),
                r2_corrupt.iter().take(3).cloned().collect::<Vec<_>>().join(", ")
            ));
        }
        if stranded_local_videos > 0 {
            issues.push(format!(
                "[R2_STRANDED] {} local video(s) still on SSD — need R2 offload",
                stranded_local_videos
            ));
        }
        if missing_subs > 0 {
            issues.push(format!(
                "[SUB_MISSING] {} episode(s) missing Japanese subtitles",
                missing_subs
            ));
        }
        if duplicate_sub_groups > 0 {
            let dup_files: usize = dup_groups.iter().map(|v| v.len()).sum();
            issues.push(format!(
                "[SUB_DUP_HASH] {} duplicate subtitle hash group(s) ({} identical files)",
                duplicate_sub_groups, dup_files
            ));
        }
        if untokenized_subs > 0 {
            issues.push(format!(
                "[TOKENS_STALE] {} subtitled episode(s) need Sudachi pre-tokenization",
                untokenized_subs
            ));
        }
        if invalid_traces > 0 {
            issues.push(format!(
                "[TRACE_INVALID] {} episode(s) have drifted/incomplete AI Trace beats — regenerate in Engine",
                invalid_traces
            ));
        }
        if missing_traces > 0 {
            issues.push(format!(
                "[TRACE_MISSING] {} subtitled episode(s) missing Engine AI Trace",
                missing_traces
            ));
        }
        if !has_franchise_graph {
            issues.push("[META_MISSING] Missing AniList franchise season/cour graph".into());
        }
        if !has_logo && !logo_checked {
            issues.push("[LOGO_MISSING] Series logo not yet fetched".into());
        }
        if missing_thumbs > 0 {
            issues.push(format!(
                "[THUMB_MISSING] {} episode thumbnail(s) missing",
                missing_thumbs
            ));
        }

        total_issues += issues.len();
        out.push(SeriesAuditFinding {
            series_id: ser.id.clone(),
            title: ser.title.clone(),
            total_episodes: ser.episodes.len(),
            available_episodes: avail.len(),
            missing_subs,
            duplicate_sub_groups,
            untokenized_subs,
            missing_traces,
            invalid_traces,
            stranded_local_videos,
            missing_thumbs,
            has_meta,
            has_franchise_graph,
            has_cover: ser.has_cover,
            has_logo,
            suggested_clean_slug,
            issues,
        });
    }

    LibraryAuditReport {
        audited_at: now_unix_secs(),
        series_count: out.len(),
        total_issues,
        series: out,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_four_stage_rollup_stuck_loop_and_atomic_persistence() {
        let tmp = std::env::temp_dir().join(format!("sango_pipe_test_{}", now_unix_secs()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let mut job = PipelineJob::new(
            "abc123".into(),
            "torrent",
            "Mushoku Tensei S01+SP 1080p Dual Audio BDRip 10 bits DDP x265-EMBER",
            "mushoku-tensei",
        );
        assert_eq!(job.stages.len(), 4);
        assert_eq!(job.parsed_series.canonical_slug, "mushoku-tensei");

        job.attempt_count = 1;
        job.set_stage("acquire", "done", "24 files verified & identified", None);
        job.set_stage("subtitles", "warning", "22/24 matched", Some("2 missing".into()));
        job.set_stage("process", "done", "22 tokenized · R2 ok", None);
        job.set_stage("ready", "warning", "Catalogued (2 missing subs)", None);
        job.recompute_overall_status();
        assert_eq!(job.status, "needs_attention");
        assert!(job.diagnostics.iter().any(|d| d.code == "SUB_MISSING"));
        assert!(job.stuck_reason.is_none());

        // Second consecutive run with exact same failure -> triggers STUCK_LOOP!
        job.attempt_count = 2;
        job.recompute_overall_status();
        assert_eq!(job.repeat_count, 2);
        assert!(job.stuck_reason.is_some());
        assert!(job.diagnostics.iter().any(|d| d.code == "STUCK_LOOP"));

        upsert_job(&tmp, job.clone());
        let loaded = load_jobs(&tmp);
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, "abc123");
        assert_eq!(loaded[0].status, "needs_attention");

        // Corrupt primary jobs.json and verify `.bak` recovery prevents silent wipe!
        upsert_job(&tmp, job);
        fs::write(jobs_file_path(&tmp), "{corrupt_json").unwrap();
        let recovered = load_jobs(&tmp);
        assert_eq!(recovered.len(), 1);
        assert_eq!(recovered[0].id, "abc123");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_legacy_nine_stage_migration_clears_false_needs_attention() {
        let mut job = PipelineJob::new("repair-hanako-1".into(), "repair", "Hanako", "hanako");
        // Simulate legacy 9 stages all "done" + 1 item with low-SNR sync warning
        job.stages = [
            "acquire", "verify", "identify", "subtitles", "sync", "tokenize", "prep", "offload", "ready",
        ]
        .iter()
        .map(|k| StageProgress {
            key: (*k).into(),
            label: (*k).into(),
            status: "done".into(),
            detail: "ok".into(),
            started_at: 100,
            finished_at: 110,
            error: None,
        })
        .collect();
        job.items.push(JobItem {
            item_id: "ep1.mkv".into(),
            rel_path: "ep1.mkv".into(),
            final_name: "ep1.mkv".into(),
            included: true,
            subtitles: ItemStageCell::done("sidecar"),
            sync: ItemStageCell::warning("inconclusive (SNR 1.1)", None),
            tokenize: ItemStageCell::done("500 tokens"),
            ..Default::default()
        });
        job.status = "needs_attention".into();

        job.ensure_stages();
        assert_eq!(job.stages.len(), 4);
        assert_eq!(job.stages[0].key, "acquire");
        assert_eq!(job.stages[1].key, "subtitles");
        assert_eq!(job.stages[2].key, "process");
        assert_eq!(job.stages[3].key, "ready");

        job.recompute_overall_status();
        // Low-SNR sync warning on an already-subtitled episode should NOT falsely mark the show broken!
        assert_eq!(job.status, "complete");
        assert!(job.diagnostics.is_empty());
    }

    #[test]
    fn test_live_stall_watchdog() {
        let mut job = PipelineJob::new("job-stall".into(), "repair", "Test", "test");
        job.set_stage("acquire", "done", "ok", None);
        job.set_stage("subtitles", "running", "Whisper ep-15", None);
        job.last_progress_at = 1000;
        job.evaluate_live_stall(1250);
        assert!(job.stuck_reason.is_some());
        assert!(job.diagnostics.iter().any(|d| d.code == "STUCK_STALLED"));
    }

    #[test]
    fn test_autonomous_heal_classification_and_terse_diags() {
        let mut r2_job = PipelineJob::new("job-r2".into(), "repair", "Test", "test-series");
        r2_job.set_stage("acquire", "done", "ok", None);
        r2_job.set_stage("subtitles", "done", "ok", None);
        r2_job.set_stage("process", "failed", "r2 fail", Some("R2 503".into()));
        r2_job.set_stage("ready", "warning", "r2 pending", None);
        r2_job.recompute_overall_status();
        assert!(r2_job.is_recoverable_technical_failure());
        assert!(!r2_job.dead_end);
        assert!(r2_job.diagnostics.iter().all(|d| d.action_hint.is_empty()));

        // Exhausting 3 silent auto-heal attempts stops retrying automatically
        r2_job.auto_heal_attempts = 3;
        assert!(!r2_job.is_recoverable_technical_failure());

        // Missing human JP subs alone is classified as an irreducible dead end (not auto-retried blindly)
        let mut sub_job = PipelineJob::new("job-sub".into(), "repair", "Test", "test-series");
        sub_job.set_stage("acquire", "done", "ok", None);
        sub_job.set_stage("subtitles", "warning", "1/2", Some("1 missing".into()));
        sub_job.set_stage("process", "done", "ok", None);
        sub_job.set_stage("ready", "warning", "partial", None);
        sub_job.recompute_overall_status();
        assert!(!sub_job.is_recoverable_technical_failure());
        assert!(sub_job.dead_end);
        assert!(sub_job.diagnostics.iter().all(|d| d.action_hint.is_empty()));
    }

    #[test]
    fn sg019_81_active_jobs_remain_addressable_until_terminal_then_enforce_history_limit() {
        let tmp = std::env::temp_dir().join(format!(
            "sango_pipe_sg019_{}_{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        // Insert 81 active (non-terminal) jobs: NONE may be evicted!
        for i in 0..81usize {
            let mut job = PipelineJob::new(
                format!("job-{:02}", i),
                "torrent",
                &format!("Show {}", i),
                &format!("show-{}", i),
            );
            job.status = "active".into();
            job.updated_at = 1_000 + (i as i64);
            try_upsert_job(&tmp, job).unwrap();
        }

        let after_insert = load_jobs(&tmp);
        assert_eq!(after_insert.len(), 81);
        for i in 0..81usize {
            let id = format!("job-{:02}", i);
            assert!(
                update_job(&tmp, &id, |j| j.active_step = "running".into()),
                "active job {} must remain addressable",
                id
            );
        }

        // Complete 80 jobs out of order (all except job-00), checking all 81 remain addressable.
        let mut order: Vec<usize> = (1..81usize).filter(|i| i % 2 == 1).collect();
        order.extend((1..81usize).filter(|i| i % 2 == 0));
        for (step, i) in order.into_iter().enumerate() {
            let id = format!("job-{:02}", i);
            let ok = try_update_job(&tmp, &id, |j| {
                j.status = "complete".into();
                j.updated_at = 2_000 + (step as i64);
            })
            .unwrap();
            assert!(ok, "job {} must still be addressable when completing", id);
        }

        // 80 terminal + 1 still-active job-00 => all 81 must still exist!
        let before_last = load_jobs(&tmp);
        assert_eq!(before_last.len(), 81);
        assert!(before_last
            .iter()
            .any(|j| j.id == "job-00" && j.status == "active"));

        // Completing the 81st job pushes terminal count to 81 -> history cap (80) is now enforced!
        let completed_oldest = try_update_job(&tmp, "job-00", |j| {
            j.status = "complete".into();
        })
        .unwrap();
        assert!(completed_oldest);

        let after_all_terminal = load_jobs(&tmp);
        assert_eq!(after_all_terminal.len(), MAX_TERMINAL_JOB_HISTORY);
        assert!(after_all_terminal.iter().all(|j| j.is_terminal()));
        assert!(
            after_all_terminal.iter().any(|j| j.id == "job-00"),
            "most recently completed job-00 must survive terminal history pruning"
        );

        // Adding a new active job on top of 80 terminal jobs must keep 80 terminal + 1 active = 81.
        let mut live_82 = PipelineJob::new("job-82-live".into(), "torrent", "Live", "live");
        live_82.status = "active".into();
        try_upsert_job(&tmp, live_82).unwrap();
        let with_live = load_jobs(&tmp);
        assert_eq!(with_live.len(), MAX_TERMINAL_JOB_HISTORY + 1);
        assert!(with_live
            .iter()
            .any(|j| j.id == "job-82-live" && !j.is_terminal()));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn sg019_try_mutate_surfaces_persistence_errors() {
        let tmp = std::env::temp_dir().join(format!(
            "sango_pipe_sg019_err_{}_{}",
            std::process::id(),
            now_unix_secs()
        ));
        let _ = fs::remove_dir_all(&tmp);
        // Make jobs.json path a directory so atomic rename fails deterministically.
        fs::create_dir_all(jobs_file_path(&tmp)).unwrap();

        let job = PipelineJob::new("job-fail-io".into(), "torrent", "FailIO", "fail-io");
        let res = try_upsert_job(&tmp, job);
        assert!(
            res.is_err(),
            "try_upsert_job must surface persistence errors to callers"
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
