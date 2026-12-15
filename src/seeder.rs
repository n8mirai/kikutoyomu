use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use base64::Engine;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::timeutil::now_unix_secs;

const ARIA2_RPC_PORT: u16 = 41938;

const DEFAULT_TRACKERS: &[&str] = &[
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://exodus.desync.com:6969/announce",
    "https://tracker.tamersunion.org:443/announce",
    "udp://tracker.openbittorrent.com:6969/announce",
    "udp://explodie.org:6969/announce",
    "http://nyaa.tracker.wf:7777/announce",
];

// ================= PURE-RUST SHA-1 =================

struct Sha1 {
    state: [u32; 5],
    buf: [u8; 64],
    buf_len: usize,
    total_bits: u64,
}

impl Sha1 {
    fn new() -> Self {
        Self {
            state: [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0],
            buf: [0u8; 64],
            buf_len: 0,
            total_bits: 0,
        }
    }

    fn compress(state: &mut [u32; 5], block: &[u8; 64]) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                block[i * 4],
                block[i * 4 + 1],
                block[i * 4 + 2],
                block[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let [mut a, mut b, mut c, mut d, mut e] = *state;
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        state[0] = state[0].wrapping_add(a);
        state[1] = state[1].wrapping_add(b);
        state[2] = state[2].wrapping_add(c);
        state[3] = state[3].wrapping_add(d);
        state[4] = state[4].wrapping_add(e);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bits = self.total_bits.wrapping_add((data.len() as u64) * 8);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                Self::compress(&mut self.state, &block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[..64]);
            Self::compress(&mut self.state, &block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn finalize(mut self) -> [u8; 20] {
        self.buf[self.buf_len] = 0x80;
        self.buf_len += 1;
        if self.buf_len > 56 {
            for b in &mut self.buf[self.buf_len..64] {
                *b = 0;
            }
            let block = self.buf;
            Self::compress(&mut self.state, &block);
            self.buf_len = 0;
        }
        for b in &mut self.buf[self.buf_len..56] {
            *b = 0;
        }
        self.buf[56..64].copy_from_slice(&self.total_bits.to_be_bytes());
        let block = self.buf;
        Self::compress(&mut self.state, &block);

        let mut out = [0u8; 20];
        for (i, &word) in self.state.iter().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
        }
        out
    }
}

fn sha1_bytes(data: &[u8]) -> [u8; 20] {
    let mut h = Sha1::new();
    h.update(data);
    h.finalize()
}

fn to_hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

// ================= BENCODE HELPERS =================

fn bencode_bytes(out: &mut Vec<u8>, data: &[u8]) {
    out.extend_from_slice(data.len().to_string().as_bytes());
    out.push(b':');
    out.extend_from_slice(data);
}

fn bencode_str(out: &mut Vec<u8>, s: &str) {
    bencode_bytes(out, s.as_bytes());
}

fn bencode_int(out: &mut Vec<u8>, n: u64) {
    out.push(b'i');
    out.extend_from_slice(n.to_string().as_bytes());
    out.push(b'e');
}

// ================= PURE-RUST BENCODE DECODER (FOR .TORRENT FILE LISTS) =================

#[derive(Debug, Clone)]
enum BVal {
    Int(i64),
    Bytes(Vec<u8>),
    List(Vec<BVal>),
    Dict(Vec<(Vec<u8>, BVal)>),
}

impl BVal {
    fn as_str(&self) -> Option<String> {
        match self {
            BVal::Bytes(b) => Some(String::from_utf8_lossy(b).to_string()),
            _ => None,
        }
    }
    fn as_u64(&self) -> Option<u64> {
        match self {
            BVal::Int(n) if *n >= 0 => Some(*n as u64),
            _ => None,
        }
    }
    fn get(&self, key: &[u8]) -> Option<&BVal> {
        match self {
            BVal::Dict(entries) => entries.iter().find(|(k, _)| k.as_slice() == key).map(|(_, v)| v),
            _ => None,
        }
    }
}

fn bdecode_one(data: &[u8], pos: &mut usize) -> Option<BVal> {
    let b = *data.get(*pos)?;
    match b {
        b'i' => {
            *pos += 1;
            let start = *pos;
            while *pos < data.len() && data[*pos] != b'e' {
                *pos += 1;
            }
            if *pos >= data.len() { return None; }
            let n: i64 = std::str::from_utf8(&data[start..*pos]).ok()?.parse().ok()?;
            *pos += 1;
            Some(BVal::Int(n))
        }
        b'l' => {
            *pos += 1;
            let mut list = Vec::new();
            while *pos < data.len() && data[*pos] != b'e' {
                list.push(bdecode_one(data, pos)?);
            }
            if *pos >= data.len() { return None; }
            *pos += 1;
            Some(BVal::List(list))
        }
        b'd' => {
            *pos += 1;
            let mut entries = Vec::new();
            while *pos < data.len() && data[*pos] != b'e' {
                let BVal::Bytes(k) = bdecode_one(data, pos)? else { return None; };
                let v = bdecode_one(data, pos)?;
                entries.push((k, v));
            }
            if *pos >= data.len() { return None; }
            *pos += 1;
            Some(BVal::Dict(entries))
        }
        b'0'..=b'9' => {
            let start = *pos;
            while *pos < data.len() && data[*pos] != b':' {
                *pos += 1;
            }
            if *pos >= data.len() { return None; }
            let len: usize = std::str::from_utf8(&data[start..*pos]).ok()?.parse().ok()?;
            *pos += 1;
            let end = pos.checked_add(len)?;
            if end > data.len() { return None; }
            let bytes = data[*pos..end].to_vec();
            *pos = end;
            Some(BVal::Bytes(bytes))
        }
        _ => None,
    }
}

struct ParsedTorrentMeta {
    info_hash: String,
    name: String,
    /// (1-based aria2 select-file index, relative path inside torrent, byte length)
    files: Vec<(usize, String, u64)>,
    #[allow(dead_code)]
    total_bytes: u64,
}

fn parse_torrent_meta(bytes: &[u8]) -> Option<ParsedTorrentMeta> {
    // Locate exact raw `info` dict byte slice for SHA-1 info_hash
    if bytes.first().copied() != Some(b'd') {
        return None;
    }
    let mut pos = 1usize;
    let mut info_slice: Option<&[u8]> = None;
    let mut info_val: Option<BVal> = None;
    while pos < bytes.len() && bytes[pos] != b'e' {
        let BVal::Bytes(k) = bdecode_one(bytes, &mut pos)? else { return None; };
        let val_start = pos;
        let v = bdecode_one(bytes, &mut pos)?;
        if k.as_slice() == b"info" {
            info_slice = Some(&bytes[val_start..pos]);
            info_val = Some(v);
        }
    }
    let info_bytes = info_slice?;
    let info = info_val?;
    let mut sha = Sha1::new();
    sha.update(info_bytes);
    let digest = sha.finalize();
    let info_hash: String = digest.iter().map(|b| format!("{:02x}", b)).collect();

    let name = info
        .get(b"name.utf-8")
        .or_else(|| info.get(b"name"))
        .and_then(|v| v.as_str())
        .unwrap_or_else(|| info_hash.clone());

    let mut files = Vec::new();
    let mut total_bytes = 0u64;
    if let Some(BVal::List(flist)) = info.get(b"files") {
        for (i, item) in flist.iter().enumerate() {
            let len = item.get(b"length").and_then(|v| v.as_u64()).unwrap_or(0);
            let p_list = item
                .get(b"path.utf-8")
                .or_else(|| item.get(b"path"))
                .and_then(|v| match v { BVal::List(l) => Some(l), _ => None });
            if let Some(parts) = p_list {
                let rel = parts
                    .iter()
                    .filter_map(|p| p.as_str())
                    .collect::<Vec<_>>()
                    .join("/");
                if !rel.is_empty() {
                    total_bytes = total_bytes.saturating_add(len);
                    files.push((i + 1, rel, len));
                }
            }
        }
    } else if let Some(len) = info.get(b"length").and_then(|v| v.as_u64()) {
        total_bytes = len;
        files.push((1, name.clone(), len));
    }

    Some(ParsedTorrentMeta {
        info_hash,
        name,
        files,
        total_bytes,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamFileEntry {
    pub aria2_idx: usize,
    pub rel_path: String,
    pub final_name: String,
    pub length: u64,
    pub status: String, // "pending" | "downloading" | "offloaded"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamBatchJob {
    pub id: String,               // 40-char lowercase info_hash
    pub name: String,             // torrent root name
    pub torrent_path: String,     // saved .torrent path
    pub download_dir: String,     // data/seeder/downloads
    pub series_id: String,        // resolved series folder id in media/
    #[serde(default)]
    pub target_series_id: String,
    pub total_bytes: u64,
    pub files: Vec<StreamFileEntry>,
    #[serde(default)]
    pub active_gid: String,
    #[serde(default)]
    pub active_indices: Vec<usize>,
    #[serde(default)]
    pub paused: bool,
    #[serde(default)]
    pub user_paused: bool,
    #[serde(default)]
    pub auto_retries: u32,
    #[serde(default)]
    pub last_error: String,
    #[serde(default)]
    pub subs_matched_once: bool,
    #[serde(default)]
    pub revision: u64,
    pub created_at: i64,
}

static SEEDER_IO_LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();

fn seeder_io_lock() -> &'static std::sync::Mutex<()> {
    SEEDER_IO_LOCK.get_or_init(|| std::sync::Mutex::new(()))
}

fn atomic_read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    if let Ok(s) = fs::read_to_string(path) {
        if let Ok(v) = serde_json::from_str::<T>(&s) {
            return Some(v);
        }
    }
    let bak = path.with_extension("json.bak");
    if let Ok(s) = fs::read_to_string(&bak) {
        if let Ok(v) = serde_json::from_str::<T>(&s) {
            return Some(v);
        }
    }
    None
}

fn atomic_write_json<T: Serialize + ?Sized>(path: &Path, val: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create dir failed: {}", e))?;
    }
    let json = serde_json::to_string_pretty(val).map_err(|e| format!("serialize failed: {}", e))?;
    if path.is_file() {
        if let Ok(prev) = fs::read_to_string(path) {
            if serde_json::from_str::<serde_json::Value>(&prev).is_ok() {
                let _ = fs::write(path.with_extension("json.bak"), prev);
            }
        }
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, &json).map_err(|e| format!("write tmp failed: {}", e))?;
    if let Err(e) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("rename tmp failed: {}", e));
    }
    Ok(())
}

fn stream_queue_path(app_root: &Path) -> PathBuf {
    seeder_dir(app_root).join("stream_queue.json")
}

pub fn load_stream_queue(app_root: &Path) -> Vec<StreamBatchJob> {
    let _g = seeder_io_lock().lock().unwrap();
    atomic_read_json(&stream_queue_path(app_root)).unwrap_or_default()
}

/// Single-owner serialized read-modify-write for `stream_queue.json`.
/// Callers MUST perform slow RPCs and file I/O outside `f`, and commit only validated per-job deltas inside `f`.
fn mutate_stream_queue<F, R>(app_root: &Path, f: F) -> R
where
    F: FnOnce(&mut Vec<StreamBatchJob>) -> (bool, R),
{
    let _g = seeder_io_lock().lock().unwrap();
    let path = stream_queue_path(app_root);
    let mut jobs: Vec<StreamBatchJob> = atomic_read_json(&path).unwrap_or_default();
    let (dirty, out) = f(&mut jobs);
    if dirty {
        if let Err(e) = atomic_write_json(&path, &jobs) {
            eprintln!("[seeder] save_stream_queue failed: {}", e);
        }
    }
    out
}

fn matches_stream_job_gid(j: &StreamBatchJob, gid: &str) -> bool {
    !gid.is_empty()
        && (j.active_gid == gid
            || j.id == gid
            || format!("stream-{}", &j.id[..12.min(j.id.len())]) == gid)
}

fn upsert_stream_job_in_queue(app_root: &Path, mut job: StreamBatchJob) {
    mutate_stream_queue(app_root, |q| {
        let prev_rev = q
            .iter()
            .find(|j| j.id.eq_ignore_ascii_case(&job.id))
            .map(|j| j.revision)
            .unwrap_or(0);
        job.revision = prev_rev.saturating_add(1).max(job.revision.saturating_add(1));
        q.retain(|j| !j.id.eq_ignore_ascii_case(&job.id));
        q.insert(0, job);
        (true, ())
    });
}

fn insert_stream_job_if_absent(app_root: &Path, mut job: StreamBatchJob) -> bool {
    mutate_stream_queue(app_root, |q| {
        if q.iter().any(|j| j.id.eq_ignore_ascii_case(&job.id)) {
            return (false, false);
        }
        job.revision = job.revision.saturating_add(1).max(1);
        q.insert(0, job);
        (true, true)
    })
}

fn apply_manual_pause_in_queue(app_root: &Path, gid: &str) -> Vec<(String, String)> {
    mutate_stream_queue(app_root, |jobs| {
        let mut paused_hits: Vec<(String, String)> = Vec::new();
        for j in jobs.iter_mut() {
            if matches_stream_job_gid(j, gid) {
                j.paused = true;
                j.user_paused = true;
                j.revision = j.revision.saturating_add(1);
                paused_hits.push((j.id.clone(), j.active_gid.clone()));
            }
        }
        (!paused_hits.is_empty(), paused_hits)
    })
}

fn apply_manual_resume_in_queue(
    app_root: &Path,
    gid: &str,
) -> Vec<(String, String, Option<StreamBatchJob>)> {
    mutate_stream_queue(app_root, |jobs| {
        let mut resumed_hits: Vec<(String, String, Option<StreamBatchJob>)> = Vec::new();
        for j in jobs.iter_mut() {
            if matches_stream_job_gid(j, gid) {
                j.paused = false;
                j.user_paused = false;
                j.auto_retries = 0;
                j.last_error.clear();
                for it in &mut j.files {
                    if it.status == "failed" {
                        it.status = "pending".to_string();
                    }
                }
                j.revision = j.revision.saturating_add(1);
                let launch_snap = if j.active_gid.is_empty() {
                    Some(j.clone())
                } else {
                    None
                };
                resumed_hits.push((j.id.clone(), j.active_gid.clone(), launch_snap));
            }
        }
        (!resumed_hits.is_empty(), resumed_hits)
    })
}

fn apply_manual_remove_in_queue(
    app_root: &Path,
    gid: &str,
    info_hash: &str,
) -> Vec<StreamBatchJob> {
    mutate_stream_queue(app_root, |jobs| {
        let mut removed_jobs = Vec::new();
        jobs.retain(|j| {
            let hit = matches_stream_job_gid(j, gid)
                || (!info_hash.is_empty() && j.id.eq_ignore_ascii_case(info_hash));
            if hit {
                removed_jobs.push(j.clone());
                false
            } else {
                true
            }
        });
        (!removed_jobs.is_empty(), removed_jobs)
    })
}

#[derive(Debug, PartialEq, Eq)]
enum LaunchedWindowCommit {
    Committed,
    DiscardedOrphanGid(String),
    NoChange,
}

/// Revalidates live queue state before committing a window launched outside the queue lock.
/// If the job was concurrently removed, paused by the user, or superseded, returns `DiscardedOrphanGid`
/// so the caller cancels the stale aria2c GID without overwriting user intent.
fn commit_launched_window_delta(
    app_root: &Path,
    job_id: &str,
    expected_rev: u64,
    launched_gid: String,
    launched_indices: Vec<usize>,
    last_error: String,
) -> LaunchedWindowCommit {
    mutate_stream_queue(app_root, |jobs| {
        let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(job_id)) else {
            return if launched_gid.is_empty() {
                (false, LaunchedWindowCommit::NoChange)
            } else {
                (false, LaunchedWindowCommit::DiscardedOrphanGid(launched_gid))
            };
        };

        if live.paused || live.user_paused {
            return if launched_gid.is_empty() {
                (false, LaunchedWindowCommit::NoChange)
            } else {
                (false, LaunchedWindowCommit::DiscardedOrphanGid(launched_gid))
            };
        }

        if launched_gid.is_empty() {
            if live.revision == expected_rev && live.last_error != last_error {
                live.last_error = last_error;
                live.revision = live.revision.saturating_add(1);
                return (true, LaunchedWindowCommit::Committed);
            }
            return (false, LaunchedWindowCommit::NoChange);
        }

        if !live.active_gid.is_empty() {
            return (false, LaunchedWindowCommit::DiscardedOrphanGid(launched_gid));
        }

        // Verify every launched index is still pending in live state before committing.
        let all_still_pending = !launched_indices.is_empty()
            && launched_indices.iter().all(|idx| {
                live.files
                    .iter()
                    .find(|f| f.aria2_idx == *idx)
                    .map(|f| f.status == "pending")
                    .unwrap_or(false)
            });
        if !all_still_pending {
            return (false, LaunchedWindowCommit::DiscardedOrphanGid(launched_gid));
        }

        live.active_gid = launched_gid;
        live.active_indices = launched_indices.clone();
        live.last_error = last_error;
        for f in &mut live.files {
            if launched_indices.contains(&f.aria2_idx) {
                f.status = "downloading".to_string();
            }
        }
        live.revision = live.revision.saturating_add(1);
        (true, LaunchedWindowCommit::Committed)
    })
}

enum CoordinatorJobDelta {
    AutoResumeDisk {
        job_id: String,
        expected_rev: u64,
    },
    AutoPauseLowDisk {
        job_id: String,
        error: String,
    },
    ResetLostActiveGid {
        job_id: String,
        expected_active_gid: String,
    },
    CompletedWindowPlacement {
        job_id: String,
        expected_active_gid: String,
        requeue_indices: Vec<usize>,
        failed_place_indices: Vec<usize>,
        place_error: Option<String>,
    },
    Aria2ErrorPause {
        job_id: String,
        expected_active_gid: String,
        error: String,
    },
    RecoverOrphanedDownloading {
        job_id: String,
    },
    RecordLaunchError {
        job_id: String,
        expected_rev: u64,
        error: String,
    },
}

#[derive(Debug, Default)]
struct CoordinatorCommitOutcome {
    committed: bool,
    active_gid_to_unpause: Option<String>,
    remaining_pending: usize,
    recovered_snapshot: Option<StreamBatchJob>,
    recovered_orphans: bool,
}

fn commit_coordinator_delta(
    app_root: &Path,
    delta: CoordinatorJobDelta,
) -> CoordinatorCommitOutcome {
    mutate_stream_queue(app_root, |jobs| {
        let mut outcome = CoordinatorCommitOutcome::default();
        match delta {
            CoordinatorJobDelta::AutoResumeDisk {
                job_id,
                expected_rev,
            } => {
                let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job_id)) else {
                    return (false, outcome);
                };
                if live.revision != expected_rev
                    || !live.paused
                    || live.user_paused
                    || !live.last_error.starts_with(AUTO_PAUSE_DISK_PREFIX)
                {
                    return (false, outcome);
                }
                live.paused = false;
                live.last_error.clear();
                live.revision = live.revision.saturating_add(1);
                if !live.active_gid.is_empty() {
                    outcome.active_gid_to_unpause = Some(live.active_gid.clone());
                }
                outcome.committed = true;
                (true, outcome)
            }
            CoordinatorJobDelta::AutoPauseLowDisk { job_id, error } => {
                let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job_id)) else {
                    return (false, outcome);
                };
                live.paused = true;
                // Never overwrite `live.user_paused`!
                live.last_error = error;
                live.revision = live.revision.saturating_add(1);
                outcome.committed = true;
                (true, outcome)
            }
            CoordinatorJobDelta::ResetLostActiveGid {
                job_id,
                expected_active_gid,
            } => {
                let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job_id)) else {
                    return (false, outcome);
                };
                if live.active_gid != expected_active_gid {
                    return (false, outcome);
                }
                for f in &mut live.files {
                    if f.status == "downloading" {
                        f.status = "pending".to_string();
                    }
                }
                live.active_gid.clear();
                live.active_indices.clear();
                live.revision = live.revision.saturating_add(1);
                outcome.committed = true;
                (true, outcome)
            }
            CoordinatorJobDelta::CompletedWindowPlacement {
                job_id,
                expected_active_gid,
                requeue_indices,
                failed_place_indices,
                place_error,
            } => {
                let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job_id)) else {
                    return (false, outcome);
                };
                if live.active_gid != expected_active_gid {
                    return (false, outcome);
                }
                for f in &mut live.files {
                    if requeue_indices.contains(&f.aria2_idx)
                        || failed_place_indices.contains(&f.aria2_idx)
                    {
                        f.status = "pending".to_string();
                    }
                }
                live.active_gid.clear();
                live.active_indices.clear();
                live.subs_matched_once = true;
                if let Some(err) = place_error {
                    live.last_error = err;
                }
                // Preserve live.paused & live.user_paused untouched!
                live.revision = live.revision.saturating_add(1);
                outcome.remaining_pending =
                    live.files.iter().filter(|f| f.status == "pending").count();
                outcome.committed = true;
                (true, outcome)
            }
            CoordinatorJobDelta::Aria2ErrorPause {
                job_id,
                expected_active_gid,
                error,
            } => {
                let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job_id)) else {
                    return (false, outcome);
                };
                if live.active_gid != expected_active_gid {
                    return (false, outcome);
                }
                for f in &mut live.files {
                    if f.status == "downloading" {
                        f.status = "pending".to_string();
                    }
                }
                live.active_gid.clear();
                live.active_indices.clear();
                live.paused = true;
                live.last_error = error;
                live.revision = live.revision.saturating_add(1);
                outcome.committed = true;
                (true, outcome)
            }
            CoordinatorJobDelta::RecoverOrphanedDownloading { job_id } => {
                let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job_id)) else {
                    return (false, outcome);
                };
                if live.paused || live.user_paused || !live.active_gid.is_empty() {
                    return (false, outcome);
                }
                let mut recovered = false;
                for f in &mut live.files {
                    if f.status == "downloading" {
                        f.status = "pending".to_string();
                        recovered = true;
                    }
                }
                if recovered {
                    live.revision = live.revision.saturating_add(1);
                }
                outcome.recovered_orphans = recovered;
                outcome.recovered_snapshot = Some(live.clone());
                outcome.committed = true;
                (recovered, outcome)
            }
            CoordinatorJobDelta::RecordLaunchError {
                job_id,
                expected_rev,
                error,
            } => {
                let Some(live) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&job_id)) else {
                    return (false, outcome);
                };
                if live.revision != expected_rev || live.paused || live.user_paused {
                    return (false, outcome);
                }
                live.last_error = error;
                live.revision = live.revision.saturating_add(1);
                outcome.committed = true;
                (true, outcome)
            }
        }
    })
}

static STAGE_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

fn files_byte_identical(a: &Path, b: &Path) -> std::io::Result<bool> {
    let ma = fs::metadata(a)?;
    let mb = fs::metadata(b)?;
    if !ma.is_file() || !mb.is_file() || ma.len() != mb.len() {
        return Ok(false);
    }
    let mut fa = File::open(a)?;
    let mut fb = File::open(b)?;
    let mut buf_a = [0u8; 64 * 1024];
    let mut buf_b = [0u8; 64 * 1024];
    loop {
        let mut na = 0usize;
        while na < buf_a.len() {
            let r = fa.read(&mut buf_a[na..])?;
            if r == 0 {
                break;
            }
            na += r;
        }
        let mut nb = 0usize;
        while nb < buf_b.len() {
            let r = fb.read(&mut buf_b[nb..])?;
            if r == 0 {
                break;
            }
            nb += r;
        }
        if na != nb || buf_a[..na] != buf_b[..nb] {
            return Ok(false);
        }
        if na == 0 {
            return Ok(true);
        }
    }
}

/// Atomically stages a replacement media file to a unique sibling path, verifies size and content,
/// and swaps it into `dst` via `fs::rename`. NEVER unlinks an existing `dst` before verification succeeds.
fn atomic_place_media_file_with<HL, CP>(
    src_path: &Path,
    dst: &Path,
    mut hard_link_fn: HL,
    mut copy_fn: CP,
) -> std::io::Result<()>
where
    HL: FnMut(&Path, &Path) -> std::io::Result<()>,
    CP: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let src_meta = fs::metadata(src_path)?;
    if !src_meta.is_file() || src_meta.len() == 0 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "source media file missing or empty",
        ));
    }
    let src_len = src_meta.len();
    let parent = dst.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "destination missing parent")
    })?;
    fs::create_dir_all(parent)?;

    let dst_fname = dst
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("media");
    let seq = STAGE_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let stage_path = parent.join(format!(
        ".{}.sango_stage.{}.{}.tmp",
        dst_fname,
        std::process::id(),
        seq
    ));

    let linked = match hard_link_fn(src_path, &stage_path) {
        Ok(()) => {
            let ok = fs::metadata(&stage_path)
                .map(|m| m.is_file() && m.len() == src_len)
                .unwrap_or(false);
            if !ok {
                let _ = fs::remove_file(&stage_path);
                false
            } else {
                true
            }
        }
        Err(_) => {
            let _ = fs::remove_file(&stage_path);
            false
        }
    };

    if !linked {
        if let Err(e) = copy_fn(src_path, &stage_path) {
            let _ = fs::remove_file(&stage_path);
            return Err(e);
        }
        match files_byte_identical(src_path, &stage_path) {
            Ok(true) => {}
            Ok(false) => {
                let _ = fs::remove_file(&stage_path);
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "staged media copy failed byte verification",
                ));
            }
            Err(e) => {
                let _ = fs::remove_file(&stage_path);
                return Err(e);
            }
        }
    }

    if let Err(e) = fs::rename(&stage_path, dst) {
        let _ = fs::remove_file(&stage_path);
        return Err(e);
    }
    // POSIX rename(2) is a no-op if stage_path and dst already refer to the exact same inode.
    if stage_path.exists() {
        let _ = fs::remove_file(&stage_path);
    }
    Ok(())
}

fn atomic_place_media_file(src_path: &Path, dst: &Path) -> std::io::Result<()> {
    atomic_place_media_file_with(
        src_path,
        dst,
        |s, d| fs::hard_link(s, d),
        |s, d| {
            let mut inp = File::open(s)?;
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(d)?;
            std::io::copy(&mut inp, &mut out)?;
            out.sync_all()?;
            Ok(())
        },
    )
}

#[derive(Debug, Default)]
struct WindowPlacementResult {
    placed_indices: Vec<usize>,
    placed_files: Vec<(usize, String, PathBuf)>,
    placed_download_sources: Vec<(usize, PathBuf)>,
    local_download_paths: Vec<PathBuf>,
    requeue_indices: Vec<usize>,
    failed_place_indices: Vec<usize>,
    place_errors: Vec<String>,
}

fn place_window_files_with<F>(
    job: &StreamBatchJob,
    dest_dir: &Path,
    files_arr: &[Value],
    mut placer: F,
) -> WindowPlacementResult
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    let mut res = WindowPlacementResult::default();
    for &idx in &job.active_indices {
        let Some(entry) = job.files.iter().find(|f| f.aria2_idx == idx) else {
            continue;
        };
        let src_path = files_arr
            .get(idx.saturating_sub(1))
            .and_then(|x| x.get("path"))
            .and_then(|x| x.as_str())
            .map(PathBuf::from)
            .filter(|p| p.is_file())
            .unwrap_or_else(|| PathBuf::from(&job.download_dir).join(&job.name).join(&entry.rel_path));
        let actual_len = fs::metadata(&src_path).map(|m| m.len()).unwrap_or(0);
        let len_invalid = actual_len == 0
            || (entry.length > 0 && actual_len < entry.length.saturating_sub(4096));
        if !src_path.is_file() || len_invalid {
            let _ = fs::remove_file(&src_path);
            res.requeue_indices.push(idx);
            continue;
        }
        let dst = dest_dir.join(&entry.final_name);
        match placer(&src_path, &dst) {
            Ok(()) => {
                res.placed_indices.push(idx);
                res.placed_files.push((idx, entry.final_name.clone(), dst));
                res.placed_download_sources.push((idx, src_path.clone()));
                res.local_download_paths.push(src_path);
            }
            Err(e) => {
                // Keep src_path intact on disk and requeue this index — NEVER treat as placed/offloaded!
                res.failed_place_indices.push(idx);
                res.place_errors
                    .push(format!("Failed placing {}: {}", entry.final_name, e));
            }
        }
    }
    res
}

pub fn has_active_stream_jobs(app_root: &Path) -> bool {
    !load_stream_queue(app_root).is_empty()
}

pub fn available_disk_bytes_pub(path: &Path) -> Option<u64> {
    available_disk_bytes(path)
}

fn available_disk_bytes(path: &Path) -> Option<u64> {
    let out = Command::new("df")
        .args(["-k", &path.to_string_lossy()])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout);
    let line = s.lines().nth(1)?;
    let cols: Vec<&str> = line.split_whitespace().collect();
    // macOS / Linux `df -k`: Filesystem 1024-blocks Used Available Capacity ...
    let avail_kb: u64 = cols.get(3)?.parse().ok()?;
    Some(avail_kb.saturating_mul(1024))
}

fn is_playable_video_or_audio(p: &Path) -> bool {
    crate::media_parser::is_playable_media_path(p)
}

/// Computes a collision-free relative destination filename using our unified Anitomy `media_parser`.
/// Uses `torrent_root` + relative path (NEVER host OS directories!), preserving season context cleanly
/// when identical basenames exist across season folders (e.g. `Dr Stone Season 2/Dr Stone - 01.mkv`!).
fn build_catalog_filename(torrent_root: Option<&str>, rel_path: &str) -> String {
    let p = Path::new(rel_path);
    let fname_str = p
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| rel_path.to_string());
    let file_only = crate::media_parser::parse_media_name(&fname_str);
    let full_parsed = crate::media_parser::parse_media_path(torrent_root, rel_path);

    // If the filename itself lacks an explicit season/special tag, prefix the season derived from parent dirs / torrent root!
    if file_only.season.is_none() && !file_only.media_kind.is_special_season() {
        if full_parsed.media_kind.is_special_season() {
            return format!("S00 - {}", fname_str);
        }
        if let Some(ps) = full_parsed.season {
            if ps >= 2 {
                return format!("S{:02} - {}", ps, fname_str);
            }
        }
    }
    fname_str
}

pub const CRITICAL_PAUSE_BYTES: u64 = 4 * 1024 * 1024 * 1024; // 4 GiB: auto-pause active downloads
pub const AUTO_RESUME_BYTES: u64 = 8 * 1024 * 1024 * 1024; // 8 GiB: auto-resume disk-paused downloads
const CACHE_PRUNE_THRESHOLD_BYTES: u64 = 12 * 1024 * 1024 * 1024; // 12 GiB: prune stale playback caches first
const MIN_RESERVE_BYTES: u64 = 6 * 1024 * 1024 * 1024; // 6 GiB minimum SSD reserve
const MAX_RESERVE_BYTES: u64 = 20 * 1024 * 1024 * 1024; // 20 GiB reserve cap on spacious drives
const MIN_WINDOW_BYTES: u64 = 1024 * 1024 * 1024; // 1 GiB minimum dynamic chunk
const MAX_WINDOW_BYTES: u64 = 24 * 1024 * 1024 * 1024; // 24 GiB max chunk before flushing to R2
const MAX_FULL_SEQ_BYTES: u64 = 32 * 1024 * 1024 * 1024; // up to 32 GiB in one continuous pass when SSD is spacious
const AUTO_PAUSE_DISK_PREFIX: &str = "Auto-paused: Mac SSD";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StorageBudgetPlan {
    pub avail_bytes: u64,
    pub committed_bytes: u64,
    pub effective_free_bytes: u64,
    pub reserve_bytes: u64,
    pub usable_bytes: u64,
    pub window_budget_bytes: u64,
    pub full_seq_max_bytes: u64,
    pub pause_required: bool,
}

/// Computes a dynamic download window budget from live SSD free space minus any bytes already
/// committed by other in-flight downloads. Scales smoothly from 1 GiB trickle chunks on tight
/// disks up to 24 GiB bursts (or 32 GiB single-pass downloads) on spacious drives while always
/// protecting macOS headroom.
pub fn compute_storage_budget(avail_bytes: u64, committed_bytes: u64) -> StorageBudgetPlan {
    let pause_required = avail_bytes < CRITICAL_PAUSE_BYTES;
    let effective_free_bytes = avail_bytes.saturating_sub(committed_bytes);
    let reserve_bytes = (avail_bytes / 6).clamp(MIN_RESERVE_BYTES, MAX_RESERVE_BYTES);
    let usable_bytes = effective_free_bytes.saturating_sub(reserve_bytes);
    let full_seq_max_bytes = (usable_bytes / 2).min(MAX_FULL_SEQ_BYTES);
    let window_budget_bytes = if pause_required || effective_free_bytes <= CRITICAL_PAUSE_BYTES {
        0
    } else if usable_bytes == 0 {
        // Tight zone (between 4 GiB and reserve): still allow a lean 1 GiB trickle if effective_free >= 4 GiB
        MIN_WINDOW_BYTES
    } else {
        (usable_bytes.saturating_mul(40) / 100).clamp(MIN_WINDOW_BYTES, MAX_WINDOW_BYTES)
    };
    StorageBudgetPlan {
        avail_bytes,
        committed_bytes,
        effective_free_bytes,
        reserve_bytes,
        usable_bytes,
        window_budget_bytes,
        full_seq_max_bytes,
        pause_required,
    }
}

/// Sums remaining un-downloaded bytes across all active aria2c tasks (optionally excluding one GID)
/// so concurrent torrents never double-spend the same free SSD headroom.
fn active_aria2_committed_bytes(exclude_gid: Option<&str>) -> u64 {
    let Ok(Value::Array(arr)) = rpc_call("aria2.tellActive", json!([])) else {
        return 0;
    };
    let mut sum: u64 = 0;
    for v in arr {
        let gid = v.get("gid").and_then(|x| x.as_str()).unwrap_or("");
        if let Some(ex) = exclude_gid {
            if !ex.is_empty() && gid == ex {
                continue;
            }
        }
        let total = parse_u64_field(&v, "totalLength");
        let done = parse_u64_field(&v, "completedLength");
        sum = sum.saturating_add(total.saturating_sub(done));
    }
    sum
}

/// Reclaims stale Sango playback caches (`remux_cache`, `hls_cache`, `m4a_cache`) older than 30 min
/// automatically whenever SSD space gets tight (< 12 GiB free) before shrinking or pausing torrents.
fn auto_prune_stale_playback_caches(app_root: &Path) -> u64 {
    let cutoff = std::time::SystemTime::now()
        .checked_sub(std::time::Duration::from_secs(30 * 60))
        .unwrap_or(std::time::UNIX_EPOCH);
    let mut freed: u64 = 0;
    for sub in ["remux_cache", "hls_cache", "m4a_cache"] {
        let dir = app_root.join("data").join(sub);
        let Ok(rd) = fs::read_dir(&dir) else {
            continue;
        };
        for ent in rd.flatten() {
            let p = ent.path();
            let Ok(meta) = ent.metadata() else {
                continue;
            };
            let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
            if modified > cutoff {
                continue;
            }
            if meta.is_file() {
                let len = meta.len();
                if fs::remove_file(&p).is_ok() {
                    freed = freed.saturating_add(len);
                }
            } else if meta.is_dir() {
                let dir_sz = dir_size_bytes(&p);
                if fs::remove_dir_all(&p).is_ok() {
                    freed = freed.saturating_add(dir_sz);
                }
            }
        }
    }
    freed
}

fn dir_size_bytes(path: &Path) -> u64 {
    let mut total = 0u64;
    let Ok(rd) = fs::read_dir(path) else {
        return 0;
    };
    for ent in rd.flatten() {
        let p = ent.path();
        if let Ok(m) = ent.metadata() {
            if m.is_file() {
                total = total.saturating_add(m.len());
            } else if m.is_dir() {
                total = total.saturating_add(dir_size_bytes(&p));
            }
        }
    }
    total
}

pub fn live_storage_budget_pub(app_root: &Path) -> Option<StorageBudgetPlan> {
    let avail = available_disk_bytes(&app_root.join("data"))?;
    let committed = active_aria2_committed_bytes(None);
    Some(compute_storage_budget(avail, committed))
}

fn launch_next_stream_window(app_root: &Path, job: &mut StreamBatchJob) -> Result<bool, String> {
    let pending_entries: Vec<(usize, String, u64)> = job
        .files
        .iter()
        .filter(|f| f.status == "pending")
        .map(|f| (f.aria2_idx, f.rel_path.clone(), f.length))
        .collect();
    if pending_entries.is_empty() {
        return Ok(false);
    }

    let dl_dir = PathBuf::from(&job.download_dir);
    let _ = fs::create_dir_all(&dl_dir);
    let mut avail = available_disk_bytes(&dl_dir);

    // Self-heal tight storage before shrinking/pausing: prune stale Sango playback caches (>30m old)
    if let Some(a) = avail {
        if a < CACHE_PRUNE_THRESHOLD_BYTES {
            let reclaimed = auto_prune_stale_playback_caches(app_root);
            if reclaimed > 0 {
                avail = available_disk_bytes(&dl_dir);
                crate::pipeline::update_job(app_root, &job.id, |pj| {
                    pj.push_event(
                        "info",
                        "acquire",
                        None,
                        format!(
                            "Auto-pruned {:.2} GB of stale playback caches to protect SSD headroom",
                            (reclaimed as f64) / 1e9
                        ),
                    );
                });
            }
        }
    }

    let committed = active_aria2_committed_bytes(Some(&job.active_gid));
    let plan = avail.map(|a| compute_storage_budget(a, committed));

    if let Some(pl) = plan {
        if pl.pause_required {
            job.last_error = format!(
                "{} below {:.1} GB free ({:.1} GB available) — will auto-resume at ≥ {:.1} GB",
                AUTO_PAUSE_DISK_PREFIX,
                (CRITICAL_PAUSE_BYTES as f64) / 1e9,
                (pl.avail_bytes as f64) / 1e9,
                (AUTO_RESUME_BYTES as f64) / 1e9
            );
            return Ok(false);
        }
        // Check if even the very next single file fits safely with a 2 GiB ffmpeg scratch cushion
        let next_file_len = pending_entries[0].2;
        if next_file_len.saturating_add(2 * 1024 * 1024 * 1024) > pl.effective_free_bytes {
            job.last_error = format!(
                "{} waiting for headroom: next file needs {:.2} GB, only {:.1} GB free after other active downloads",
                AUTO_PAUSE_DISK_PREFIX,
                (next_file_len as f64) / 1e9,
                (pl.effective_free_bytes as f64) / 1e9
            );
            return Ok(false);
        }
    }

    // Truly dynamic storage-adaptive window sizing:
    // - If ALL remaining episodes fit inside `full_seq_max_bytes` (up to 32 GiB on spacious drives),
    //   grab the entire remaining show in ONE continuous sequential pass!
    // - Otherwise fill a dynamic window up to `window_budget_bytes` (1 GiB .. 24 GiB proportional to free SSD).
    let pending_total_bytes: u64 = pending_entries.iter().map(|(_, _, l)| *l).sum();
    let (pending, chosen_bytes, is_full_pass): (Vec<usize>, u64, bool) = match plan {
        Some(pl) if pending_total_bytes <= pl.full_seq_max_bytes && pl.full_seq_max_bytes > 0 => (
            pending_entries.iter().map(|(idx, _, _)| *idx).collect(),
            pending_total_bytes,
            true,
        ),
        Some(pl) => {
            let budget = pl.window_budget_bytes.max(MIN_WINDOW_BYTES);
            let mut acc: u64 = 0;
            let mut chosen = Vec::new();
            for (idx, _, len) in &pending_entries {
                if !chosen.is_empty() && acc.saturating_add(*len) > budget {
                    break;
                }
                chosen.push(*idx);
                acc = acc.saturating_add(*len);
            }
            let full = chosen.len() == pending_entries.len();
            (chosen, acc, full)
        }
        None => {
            // Fallback when `df` is unavailable: conservative 4 GiB window
            let fallback_budget = 4 * 1024 * 1024 * 1024u64;
            let mut acc: u64 = 0;
            let mut chosen = Vec::new();
            for (idx, _, len) in &pending_entries {
                if !chosen.is_empty() && acc.saturating_add(*len) > fallback_budget {
                    break;
                }
                chosen.push(*idx);
                acc = acc.saturating_add(*len);
            }
            let full = chosen.len() == pending_entries.len();
            (chosen, acc, full)
        }
    };

    // Clean any stale `.aria2` control file and any 0-byte/truncated stub files for selected indices
    // so aria2c NEVER skips verification or ghosts 0-byte files after a restart/previous window!
    let ctrl = dl_dir.join(format!("{}.aria2", job.name));
    let _ = fs::remove_file(&ctrl);
    let torrent_root = dl_dir.join(&job.name);
    for (idx, rel, exp_len) in &pending_entries {
        if !pending.contains(idx) {
            continue;
        }
        let fp = torrent_root.join(rel);
        if fp.is_file() {
            let cur_len = fs::metadata(&fp).map(|m| m.len()).unwrap_or(0);
            if cur_len == 0 || (*exp_len > 0 && cur_len < exp_len.saturating_sub(4096)) {
                let _ = fs::remove_file(&fp);
            }
        }
    }

    let tbytes = fs::read(&job.torrent_path)
        .map_err(|e| format!("Failed reading .torrent for batch: {}", e))?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&tbytes);
    let select_str = pending
        .iter()
        .map(|i| i.to_string())
        .collect::<Vec<_>>()
        .join(",");

    let opts = json!({
        "dir": job.download_dir,
        "select-file": select_str,
        "bt-remove-unselected-file": "true",
        "bt-seed-unverified": "false",
        "seed-ratio": "0.0",
        "file-allocation": "none",
        "continue": "true",
        "allow-overwrite": "true",
        "check-integrity": "true",
    });
    let _ = ensure_daemon(app_root);
    let gid_val = match rpc_call("aria2.addTorrent", json!([b64, [], opts])) {
        Ok(v) => v,
        Err(e) if e.contains("Broken pipe") || e.contains("write failed") || e.contains("unreachable") => {
            let _ = ensure_daemon(app_root);
            rpc_call("aria2.addTorrent", json!([b64, [], opts]))?
        }
        Err(e) => return Err(e),
    };
    let gid = gid_val.as_str().unwrap_or("").to_string();
    job.active_gid = gid;
    job.active_indices = pending.clone();
    job.last_error.clear();
    for f in &mut job.files {
        if pending.contains(&f.aria2_idx) {
            f.status = "downloading".to_string();
        }
    }
    let _ = rpc_call("aria2.saveSession", json!([]));

    // Transparently log the dynamic storage-adaptive window decision into the Pipeline Inspector
    if let Some(pl) = plan {
        let mode_lbl = if is_full_pass {
            "Full-pass storage window"
        } else {
            "Storage-adaptive window"
        };
        let msg = format!(
            "{}: {} file(s) ({:.2} GB) · {:.1} GB free on SSD (keeping {:.1} GB reserve)",
            mode_lbl,
            pending.len(),
            (chosen_bytes as f64) / 1e9,
            (pl.avail_bytes as f64) / 1e9,
            (pl.reserve_bytes as f64) / 1e9
        );
        crate::pipeline::update_job(app_root, &job.id, |pj| {
            pj.gid = job.active_gid.clone();
            pj.set_stage("acquire", "running", &msg, None);
            pj.push_event("info", "acquire", None, msg);
        });
    }
    Ok(true)
}

fn create_stream_batch_from_torrent(
    app_root: &Path,
    media_root: &Path,
    torrent_bytes: &[u8],
    download_dir: &Path,
    target_series: &str,
) -> Result<Option<StreamBatchJob>, String> {
    let Some(meta) = parse_torrent_meta(torrent_bytes) else {
        return Ok(None);
    };
    let playable: Vec<(usize, String, u64)> = meta
        .files
        .into_iter()
        .filter(|(_, rel, _)| is_cataloguable_file(Path::new(rel)))
        .collect();
    let media_count = playable
        .iter()
        .filter(|(_, rel, _)| is_playable_video_or_audio(Path::new(rel)))
        .count();
    // Single/2-episode torrents download directly (no need for windowing!)
    if media_count <= 2 {
        return Ok(None);
    }

    let sdir = seeder_dir(app_root);
    let _ = fs::create_dir_all(&sdir);
    let tpath = torrent_file_path(app_root, &meta.info_hash);
    fs::write(&tpath, torrent_bytes)
        .map_err(|e| format!("Failed saving .torrent: {}", e))?;

    let series_id = if !target_series.trim().is_empty() {
        resolve_series_id(media_root, target_series)
    } else {
        resolve_series_id(media_root, &meta.name)
    };
    crate::library::unmark_anime_deleted(media_root, &series_id);

    // Deduplicate flattened names safely & separate skipped extras (NCOP/NCED/Trailer/CM + non-JP sidecars)!
    let mut used_names: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut entries: Vec<StreamFileEntry> = Vec::new();
    let mut job_items: Vec<crate::pipeline::JobItem> = Vec::new();

    for (idx, rel, len) in playable {
        let parsed = crate::media_parser::parse_media_path(Some(&meta.name), &rel);
        let mut final_name = build_catalog_filename(Some(&meta.name), &rel);
        if !used_names.insert(final_name.to_ascii_lowercase()) {
            let p = Path::new(&final_name);
            let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
            let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
            final_name = if ext.is_empty() {
                format!("{}_{}", stem, idx)
            } else {
                format!("{}_{}.{}", stem, idx, ext)
            };
            used_names.insert(final_name.to_ascii_lowercase());
        }

        // Skip NCOP/NCED/Trailer/CM AND explicit non-Japanese sidecar subs by default (still 100% visible in Glass Inspector!)
        let is_non_jp_sub = parsed.is_subtitle
            && parsed
                .sub_lang_hint
                .as_deref()
                .map(|l| l != "ja")
                .unwrap_or(false);
        let skip_default = parsed.skip_by_default || is_non_jp_sub;
        let ep_id = parsed.stable_episode_id(&final_name);

        let entry_status = if skip_default { "skipped" } else { "pending" };
        entries.push(StreamFileEntry {
            aria2_idx: idx,
            rel_path: rel.clone(),
            final_name: final_name.clone(),
            length: len,
            status: entry_status.to_string(),
        });

        let mut ji = crate::pipeline::JobItem {
            item_id: format!("idx-{}", idx),
            aria2_idx: Some(idx),
            rel_path: rel,
            final_name,
            file_size: len,
            media_kind: parsed.media_kind,
            skip_by_default: skip_default,
            included: !skip_default,
            parsed,
            episode_id: ep_id,
            acquire: if skip_default {
                crate::pipeline::ItemStageCell::skipped("Skipped extra / non-JP sidecar (click Include to add)")
            } else {
                crate::pipeline::ItemStageCell::pending()
            },
            verify: if skip_default { crate::pipeline::ItemStageCell::skipped("") } else { crate::pipeline::ItemStageCell::pending() },
            subtitles: if skip_default { crate::pipeline::ItemStageCell::skipped("") } else { crate::pipeline::ItemStageCell::pending() },
            sync: if skip_default { crate::pipeline::ItemStageCell::skipped("") } else { crate::pipeline::ItemStageCell::pending() },
            tokenize: if skip_default { crate::pipeline::ItemStageCell::skipped("") } else { crate::pipeline::ItemStageCell::pending() },
            prep: if skip_default { crate::pipeline::ItemStageCell::skipped("") } else { crate::pipeline::ItemStageCell::pending() },
            offload: if skip_default { crate::pipeline::ItemStageCell::skipped("") } else { crate::pipeline::ItemStageCell::pending() },
            ..Default::default()
        };
        if ji.parsed.is_subtitle && !skip_default {
            ji.subtitles = crate::pipeline::ItemStageCell::done("Bundled subtitle file");
        }
        job_items.push(ji);
    }

    // Sort main seasons (S01..S99) FIRST, then specials/OVAs/movies, then skipped extras LAST!
    entries.sort_by(|a, b| {
        let pa = crate::media_parser::parse_media_path(Some(&meta.name), &a.rel_path);
        let pb = crate::media_parser::parse_media_path(Some(&meta.name), &b.rel_path);
        let rank = |p: &crate::media_parser::ParsedMediaName, st: &str| -> u8 {
            if st == "skipped" {
                3
            } else if p.is_subtitle || p.is_archive {
                0
            } else if p.media_kind.is_special_season() {
                2
            } else {
                1
            }
        };
        rank(&pa, &a.status)
            .cmp(&rank(&pb, &b.status))
            .then_with(|| pa.effective_season().cmp(&pb.effective_season()))
            .then_with(|| pa.episode.unwrap_or(u32::MAX).cmp(&pb.episode.unwrap_or(u32::MAX)))
            .then_with(|| crate::library::natural_cmp(&a.final_name, &b.final_name))
    });

    let active_total_bytes: u64 = entries
        .iter()
        .filter(|e| e.status != "skipped")
        .map(|e| e.length)
        .sum();
    let active_total_eps = entries.iter().filter(|e| e.status != "skipped").count();
    let skipped_cnt = entries.iter().filter(|e| e.status == "skipped").count();

    let mut job = StreamBatchJob {
        id: meta.info_hash.clone(),
        name: meta.name.clone(),
        torrent_path: tpath.to_string_lossy().to_string(),
        download_dir: download_dir.to_string_lossy().to_string(),
        series_id: series_id.clone(),
        target_series_id: target_series.to_string(),
        total_bytes: active_total_bytes,
        files: entries,
        active_gid: String::new(),
        active_indices: Vec::new(),
        paused: false,
        user_paused: false,
        auto_retries: 0,
        last_error: String::new(),
        subs_matched_once: false,
        revision: 1,
        created_at: now_unix_secs(),
    };

    if let Err(e) = launch_next_stream_window(app_root, &mut job) {
        job.last_error = format!("Window launch error: {}", e);
    }

    upsert_stream_job_in_queue(app_root, job.clone());

    // Register rich PipelineJob in jobs.json for complete Liquid Glass transparency!
    let mut pjob = crate::pipeline::PipelineJob::new(
        job.id.clone(),
        "torrent",
        &job.name,
        &series_id,
    );
    pjob.gid = job.active_gid.clone();
    pjob.magnet = build_magnet(&job.id, &job.name);
    pjob.has_torrent = true;
    pjob.total_bytes = job.total_bytes;
    pjob.window_total = active_total_eps;
    pjob.items = job_items;
    let active_win_cnt = job.active_indices.len();
    let active_win_gb = job
        .files
        .iter()
        .filter(|f| job.active_indices.contains(&f.aria2_idx))
        .map(|f| f.length)
        .sum::<u64>() as f64
        / 1e9;
    pjob.set_stage(
        "acquire",
        if job.last_error.is_empty() { "running" } else { "warning" },
        if job.last_error.is_empty() && active_win_cnt > 0 {
            format!(
                "Storage-adaptive download: {}/{} item(s) in current window ({:.2} GB · {} extra(s) skipped)",
                active_win_cnt, active_total_eps, active_win_gb, skipped_cnt
            )
        } else {
            format!(
                "Storage-adaptive queue: {} item(s) ({} extra(s) skipped by default)",
                active_total_eps, skipped_cnt
            )
        },
        if job.last_error.is_empty() { None } else { Some(job.last_error.clone()) },
    );
    pjob.push_event(
        "info",
        "acquire",
        None,
        format!(
            "Parsed '{}' -> series '{}' ({} active files, {} skipped extras)",
            job.name, series_id, active_total_eps, skipped_cnt
        ),
    );
    crate::pipeline::upsert_job(app_root, pjob);

    upsert_record(
        app_root,
        SavedSeedRecord {
            gid: job.active_gid.clone(),
            info_hash: job.id.clone(),
            name: job.name.clone(),
            magnet: build_magnet(&job.id, &job.name),
            source_path: job.download_dir.clone(),
            total_bytes: job.total_bytes,
            created_at: job.created_at,
            catalogued: false,
            catalog_series_id: series_id,
            target_series_id: target_series.to_string(),
        },
    );

    Ok(Some(job))
}

#[derive(Debug, Clone)]
pub struct StreamWindowReady {
    pub job_id: String,
    pub series_id: String,
    pub episode_indices: Vec<usize>,
    pub local_download_paths: Vec<PathBuf>,
    pub placed_download_sources: Vec<(usize, PathBuf)>,
    pub placed_files: Vec<(usize, String, PathBuf)>,
    pub failed_place_indices: Vec<usize>,
    pub place_errors: Vec<String>,
    #[allow(dead_code)]
    pub trigger_subs: bool,
    pub is_final_window: bool,
}

/// Autonomous episode-by-episode streaming tick:
/// 1. Converts any completed `bt-metadata-only` magnet tasks into episode-windowed `StreamBatchJob`s (≤2 episodes at a time!).
/// 2. Recovers orphaned `"downloading"` entries after a crash (zero deadlocks!).
/// 3. Detects completed 2-episode windows, hardlinks/copies them into `media/<series_id>/`, and returns them for full 9-stage processing!
pub fn tick_streaming_batches(app_root: &Path, media_root: &Path) -> Vec<StreamWindowReady> {
    let mut ready_windows = Vec::new();
    if rpc_call("aria2.getVersion", json!([])).is_err() {
        let has_active = load_stream_queue(app_root).iter().any(|j| !j.paused);
        if !has_active || ensure_daemon(app_root).is_err() {
            return ready_windows;
        }
    }

    let default_dl_dir = seeder_dir(app_root).join("downloads");
    let saved_idx = load_index(app_root);

    // Phase 1: Promote completed metadata-only magnet tasks (paginated up to 256!)
    let mut stopped_and_active = Vec::new();
    for (m, p) in [("aria2.tellStopped", json!([0, 256])), ("aria2.tellActive", json!([]))] {
        if let Ok(Value::Array(arr)) = rpc_call(m, p) {
            stopped_and_active.extend(arr);
        }
    }
    let existing_jobs = load_stream_queue(app_root);
    for v in stopped_and_active {
        let status = v.get("status").and_then(|x| x.as_str()).unwrap_or("");
        let gid = v.get("gid").and_then(|x| x.as_str()).unwrap_or("");
        let ih = v.get("infoHash").and_then(|x| x.as_str()).unwrap_or("").to_lowercase();
        if ih.len() != 40 || existing_jobs.iter().any(|j| j.id.eq_ignore_ascii_case(&ih)) {
            continue;
        }
        let first_path = v.pointer("/files/0/path").and_then(|x| x.as_str()).unwrap_or("");
        let is_meta_task = first_path.starts_with("[METADATA]") || (status == "complete" && parse_u64_field(&v, "totalLength") == 0);
        if !is_meta_task || status != "complete" {
            continue;
        }
        let saved_rec = saved_idx
            .iter()
            .find(|r| r.info_hash.eq_ignore_ascii_case(&ih) || r.gid == gid);
        let dl_dir = saved_rec
            .map(|r| PathBuf::from(&r.source_path))
            .filter(|p| p.is_dir())
            .unwrap_or_else(|| default_dl_dir.clone());
        let saved_tor = {
            let p1 = dl_dir.join(format!("{}.torrent", ih));
            let p2 = dl_dir.join(format!("{}.torrent", ih.to_uppercase()));
            let p3 = default_dl_dir.join(format!("{}.torrent", ih));
            if p1.is_file() { p1 } else if p2.is_file() { p2 } else { p3 }
        };
        let Ok(tbytes) = fs::read(&saved_tor) else {
            continue;
        };
        let target_s = saved_rec
            .map(|r| r.target_series_id.clone())
            .unwrap_or_default();

        // Promote FIRST before removing metadata GID so errors never vanish the torrent!
        match create_stream_batch_from_torrent(app_root, media_root, &tbytes, &dl_dir, &target_s) {
            Ok(Some(_job)) => {
                let _ = rpc_call("aria2.forceRemove", json!([gid]));
                let _ = rpc_call("aria2.removeDownloadResult", json!([gid]));
            }
            Ok(None) => {
                // Small 1–2 episode torrent (or movie) -> verify SSD headroom before starting direct download!
                let tor_bytes_needed: u64 = parse_torrent_meta(&tbytes)
                    .map(|m| m.files.iter().map(|(_, _, l)| *l).sum())
                    .unwrap_or(0);
                if let Some(avail) = available_disk_bytes(&dl_dir) {
                    let committed = active_aria2_committed_bytes(None);
                    let eff_free = avail.saturating_sub(committed);
                    if avail < CRITICAL_PAUSE_BYTES
                        || tor_bytes_needed.saturating_add(2 * 1024 * 1024 * 1024) > eff_free
                    {
                        let msg = format!(
                            "{} waiting for headroom: torrent needs {:.2} GB, {:.1} GB safely free",
                            AUTO_PAUSE_DISK_PREFIX,
                            (tor_bytes_needed as f64) / 1e9,
                            (eff_free as f64) / 1e9
                        );
                        crate::pipeline::update_job(app_root, &ih, |pj| {
                            pj.set_stage("acquire", "warning", &msg, Some(msg.clone()));
                            pj.push_event("warn", "acquire", None, msg);
                        });
                        continue;
                    }
                }
                let b64 = base64::engine::general_purpose::STANDARD.encode(&tbytes);
                let opts = json!({
                    "dir": dl_dir.to_string_lossy().to_string(),
                    "seed-ratio": "0.0",
                    "file-allocation": "none",
                    "continue": "true",
                });
                match rpc_call("aria2.addTorrent", json!([b64, [], opts])) {
                    Ok(new_gid_v) => {
                        let _ = rpc_call("aria2.forceRemove", json!([gid]));
                        let _ = rpc_call("aria2.removeDownloadResult", json!([gid]));
                        if let Some(new_gid) = new_gid_v.as_str() {
                            let mut list = load_index(app_root);
                            for r in &mut list {
                                if r.info_hash.eq_ignore_ascii_case(&ih) || r.gid == gid {
                                    r.gid = new_gid.to_string();
                                }
                            }
                            save_index(app_root, &list);
                            crate::pipeline::update_job(app_root, &ih, |pj| {
                                pj.gid = new_gid.to_string();
                                pj.push_event("info", "acquire", None, "Metadata resolved -> downloading direct 1–2 ep torrent");
                            });
                        }
                    }
                    Err(e) => {
                        crate::pipeline::update_job(app_root, &ih, |pj| {
                            pj.set_stage("acquire", "failed", "Failed starting torrent after metadata", Some(e.clone()));
                            pj.push_event("error", "acquire", None, format!("aria2.addTorrent failed: {}", e));
                            pj.recompute_overall_status();
                        });
                    }
                }
            }
            Err(e) => {
                crate::pipeline::update_job(app_root, &ih, |pj| {
                    pj.set_stage("acquire", "failed", "Metadata promotion failed", Some(e.clone()));
                    pj.push_event("error", "acquire", None, format!("Stream batch create failed: {}", e));
                    pj.recompute_overall_status();
                });
            }
        }
    }

    // Phase 2: Advance active StreamBatchJobs window-by-window + Live Disk-Pressure Circuit Breaker.
    // All slow RPCs & file placements run OUTSIDE the queue lock; every state mutation commits
    // a revalidated per-job delta via `commit_coordinator_delta` / `commit_launched_window_delta`.
    let jobs_snapshot = load_stream_queue(app_root);

    for mut job in jobs_snapshot {
        let dl_dir_check = PathBuf::from(&job.download_dir);
        let live_avail = available_disk_bytes(&dl_dir_check);

        // Auto-resume jobs that were auto-paused for low disk once SSD space rebounds >= 8 GiB!
        if job.paused && !job.user_paused && job.last_error.starts_with(AUTO_PAUSE_DISK_PREFIX) {
            if let Some(avail) = live_avail {
                if avail >= AUTO_RESUME_BYTES {
                    let res = commit_coordinator_delta(
                        app_root,
                        CoordinatorJobDelta::AutoResumeDisk {
                            job_id: job.id.clone(),
                            expected_rev: job.revision,
                        },
                    );
                    if res.committed {
                        job.paused = false;
                        job.last_error.clear();
                        job.revision = job.revision.saturating_add(1);
                        if let Some(gid) = res.active_gid_to_unpause {
                            let _ = rpc_call("aria2.unpause", json!([gid]));
                        }
                        crate::pipeline::update_job(app_root, &job.id, |pj| {
                            pj.status = "active".into();
                            let msg = format!(
                                "Auto-resumed download: Mac SSD headroom restored ({:.1} GB free)",
                                (avail as f64) / 1e9
                            );
                            pj.set_stage("acquire", "running", &msg, None);
                            pj.push_event("info", "acquire", None, msg);
                        });
                    }
                }
            }
        }

        if job.paused {
            continue;
        }

        // In-flight low-disk circuit breaker: if live SSD free space drops below 4 GiB mid-download,
        // prune stale playback caches first, and if STILL < 4 GiB, pause aria2c before macOS chokes!
        if !job.active_gid.is_empty() {
            if let Some(mut avail) = live_avail {
                if avail < CRITICAL_PAUSE_BYTES {
                    let freed = auto_prune_stale_playback_caches(app_root);
                    if freed > 0 {
                        avail = available_disk_bytes(&dl_dir_check).unwrap_or(avail);
                    }
                }
                if avail < CRITICAL_PAUSE_BYTES {
                    let _ = rpc_call("aria2.forcePause", json!([job.active_gid]));
                    let emsg = format!(
                        "{} below {:.1} GB free ({:.1} GB available) — will auto-resume at ≥ {:.1} GB",
                        AUTO_PAUSE_DISK_PREFIX,
                        (CRITICAL_PAUSE_BYTES as f64) / 1e9,
                        (avail as f64) / 1e9,
                        (AUTO_RESUME_BYTES as f64) / 1e9
                    );
                    let res = commit_coordinator_delta(
                        app_root,
                        CoordinatorJobDelta::AutoPauseLowDisk {
                            job_id: job.id.clone(),
                            error: emsg.clone(),
                        },
                    );
                    if res.committed {
                        crate::pipeline::update_job(app_root, &job.id, |pj| {
                            pj.status = "paused".into();
                            pj.set_stage("acquire", "warning", &emsg, Some(emsg.clone()));
                            pj.push_event("warn", "acquire", None, emsg);
                        });
                    }
                    continue;
                }
            }
        }

        if !job.active_gid.is_empty() {
            let expected_active_gid = job.active_gid.clone();
            let Ok(tv) = rpc_call("aria2.tellStatus", json!([expected_active_gid])) else {
                let _ = commit_coordinator_delta(
                    app_root,
                    CoordinatorJobDelta::ResetLostActiveGid {
                        job_id: job.id.clone(),
                        expected_active_gid,
                    },
                );
                continue;
            };
            let st = tv.get("status").and_then(|x| x.as_str()).unwrap_or("");
            let seeder = tv
                .get("seeder")
                .and_then(|x| x.as_str())
                .map(|s| s == "true")
                .unwrap_or(false);
            let done_window = st == "complete" || (st == "active" && seeder);

            if done_window {
                let files_arr = tv
                    .get("files")
                    .and_then(|x| x.as_array())
                    .cloned()
                    .unwrap_or_default();
                let dest_dir = media_root.join(&job.series_id);
                if let Err(e) = fs::create_dir_all(&dest_dir) {
                    let _ = commit_coordinator_delta(
                        app_root,
                        CoordinatorJobDelta::RecordLaunchError {
                            job_id: job.id.clone(),
                            expected_rev: job.revision,
                            error: format!("Failed creating {}: {}", dest_dir.display(), e),
                        },
                    );
                    continue;
                }

                let placement =
                    place_window_files_with(&job, &dest_dir, &files_arr, atomic_place_media_file);

                let _ = rpc_call("aria2.forceRemove", json!([expected_active_gid]));
                let _ = rpc_call("aria2.removeDownloadResult", json!([expected_active_gid]));
                let ctrl = PathBuf::from(&job.download_dir).join(format!("{}.aria2", job.name));
                let _ = fs::remove_file(&ctrl);

                let place_err_summary = if placement.place_errors.is_empty() {
                    None
                } else {
                    Some(placement.place_errors.join("; "))
                };

                let commit = commit_coordinator_delta(
                    app_root,
                    CoordinatorJobDelta::CompletedWindowPlacement {
                        job_id: job.id.clone(),
                        expected_active_gid,
                        requeue_indices: placement.requeue_indices.clone(),
                        failed_place_indices: placement.failed_place_indices.clone(),
                        place_error: place_err_summary.clone(),
                    },
                );
                if !commit.committed {
                    // Job was concurrently removed or replaced — do not enqueue a stale window!
                    continue;
                }

                if let Some(ref perr) = place_err_summary {
                    let perr_c = perr.clone();
                    let fail_cnt = placement.failed_place_indices.len();
                    crate::pipeline::update_job(app_root, &job.id, |pj| {
                        pj.push_event(
                            "warn",
                            "acquire",
                            None,
                            format!(
                                "Placement failed for {} file(s) — preserved download copy & requeued cleanly: {}",
                                fail_cnt, perr_c
                            ),
                        );
                    });
                }

                if placement.placed_files.is_empty() {
                    if !placement.requeue_indices.is_empty() {
                        let rc = placement.requeue_indices.len();
                        crate::pipeline::update_job(app_root, &job.id, |pj| {
                            pj.push_event(
                                "warn",
                                "acquire",
                                None,
                                format!(
                                    "Rejected {} incomplete/0-byte file(s) from aria2c — re-queuing cleanly",
                                    rc
                                ),
                            );
                        });
                    }
                    continue;
                }

                let is_final_window = commit.remaining_pending == 0
                    && placement.failed_place_indices.is_empty()
                    && placement.place_errors.is_empty();

                // Trigger subtitle + sync + tokenize on EVERY completed window so every episode gets verified & timed while local!
                ready_windows.push(StreamWindowReady {
                    job_id: job.id.clone(),
                    series_id: job.series_id.clone(),
                    episode_indices: placement.placed_indices,
                    local_download_paths: placement.local_download_paths,
                    placed_download_sources: placement.placed_download_sources,
                    placed_files: placement.placed_files,
                    failed_place_indices: placement.failed_place_indices,
                    place_errors: placement.place_errors,
                    trigger_subs: true,
                    is_final_window,
                });
            } else if st == "error" {
                let emsg = tv
                    .get("errorMessage")
                    .and_then(|x| x.as_str())
                    .unwrap_or("Download error")
                    .to_string();
                let _ = rpc_call("aria2.forceRemove", json!([expected_active_gid]));
                let _ = rpc_call("aria2.removeDownloadResult", json!([expected_active_gid]));
                let res = commit_coordinator_delta(
                    app_root,
                    CoordinatorJobDelta::Aria2ErrorPause {
                        job_id: job.id.clone(),
                        expected_active_gid,
                        error: emsg.clone(),
                    },
                );
                if res.committed {
                    crate::pipeline::update_job(app_root, &job.id, |pj| {
                        pj.status = "paused".into();
                        pj.set_stage("acquire", "failed", "aria2c download error", Some(emsg.clone()));
                        pj.push_event("error", "acquire", None, format!("aria2c error: {}", emsg));
                    });
                }
            }
        } else {
            // CRASH RECOVERY: If process died mid-offload with active_gid == "", reset orphaned "downloading" entries to "pending"!
            let rec = commit_coordinator_delta(
                app_root,
                CoordinatorJobDelta::RecoverOrphanedDownloading {
                    job_id: job.id.clone(),
                },
            );
            let Some(mut launch_job) = rec.recovered_snapshot else {
                continue;
            };
            if rec.recovered_orphans {
                crate::pipeline::update_job(app_root, &launch_job.id, |pj| {
                    pj.push_event(
                        "warn",
                        "acquire",
                        None,
                        "Recovered interrupted window after restart — re-queuing cleanly",
                    );
                });
            }
            let expected_rev = launch_job.revision;
            let prev_err = launch_job.last_error.clone();
            match launch_next_stream_window(app_root, &mut launch_job) {
                Ok(launched) => {
                    if launched || launch_job.last_error != prev_err {
                        let commit_res = commit_launched_window_delta(
                            app_root,
                            &launch_job.id,
                            expected_rev,
                            if launched {
                                launch_job.active_gid.clone()
                            } else {
                                String::new()
                            },
                            if launched {
                                launch_job.active_indices.clone()
                            } else {
                                Vec::new()
                            },
                            launch_job.last_error.clone(),
                        );
                        match commit_res {
                            LaunchedWindowCommit::DiscardedOrphanGid(orphan_gid) => {
                                let _ = rpc_call("aria2.forceRemove", json!([orphan_gid]));
                                let _ = rpc_call("aria2.removeDownloadResult", json!([orphan_gid]));
                            }
                            LaunchedWindowCommit::Committed => {
                                if !launch_job.last_error.is_empty() {
                                    let emsg = launch_job.last_error.clone();
                                    crate::pipeline::update_job(app_root, &launch_job.id, |pj| {
                                        pj.set_stage("acquire", "warning", &emsg, Some(emsg.clone()));
                                        pj.push_event("warn", "acquire", None, emsg);
                                    });
                                }
                            }
                            LaunchedWindowCommit::NoChange => {}
                        }
                    }
                }
                Err(e) => {
                    let res = commit_coordinator_delta(
                        app_root,
                        CoordinatorJobDelta::RecordLaunchError {
                            job_id: launch_job.id.clone(),
                            expected_rev,
                            error: e.clone(),
                        },
                    );
                    if res.committed {
                        crate::pipeline::update_job(app_root, &launch_job.id, |pj| {
                            pj.set_stage(
                                "acquire",
                                "failed",
                                "Failed launching next window",
                                Some(e.clone()),
                            );
                            pj.push_event("error", "acquire", None, e);
                        });
                    }
                }
            }
        }
    }

    ready_windows
}

/// Completes a streaming window cleanly for BOTH R2-enabled (`delete_downloads = true`) AND local-only
/// non-R2 (`delete_downloads = false`) setups!
/// CRITICAL: Only marks episodes offloaded & deletes `downloads/` copies for indices with verified durable storage,
/// and NEVER closes the batch or deletes the torrent download folder while any placement error or pending index remains!
#[allow(dead_code)]
pub fn finish_stream_window(
    app_root: &Path,
    win: &StreamWindowReady,
    succeeded: bool,
    delete_downloads: bool,
) {
    let verified_indices: Vec<usize> = if succeeded {
        win.placed_files
            .iter()
            .map(|(idx, _, _)| *idx)
            .filter(|idx| !win.failed_place_indices.contains(idx))
            .collect()
    } else {
        Vec::new()
    };
    finish_stream_window_verified(app_root, win, &verified_indices, delete_downloads);
}

pub fn finish_stream_window_verified(
    app_root: &Path,
    win: &StreamWindowReady,
    verified_indices: &[usize],
    delete_downloads: bool,
) {
    finish_stream_window_core(app_root, win, verified_indices, delete_downloads, true);
}

fn finish_stream_window_core(
    app_root: &Path,
    win: &StreamWindowReady,
    verified_indices: &[usize],
    delete_downloads: bool,
    auto_launch_next: bool,
) {
    // Only indices that were actually placed AND passed durable storage verification may be marked offloaded/deleted.
    let placed_set: HashSet<usize> = win.placed_files.iter().map(|(i, _, _)| *i).collect();
    let failed_place_set: HashSet<usize> = win.failed_place_indices.iter().copied().collect();
    let verified_set: HashSet<usize> = verified_indices
        .iter()
        .copied()
        .filter(|i| placed_set.contains(i) && !failed_place_set.contains(i))
        .collect();

    if delete_downloads && !verified_set.is_empty() {
        let dl_root = seeder_dir(app_root).join("downloads");
        let remove_and_prune_empty = |p: &Path| {
            let _ = fs::remove_file(p);
            let mut cur = p.parent();
            while let Some(dir) = cur {
                if dir == dl_root || !dir.starts_with(&dl_root) {
                    break;
                }
                if fs::remove_dir(dir).is_err() {
                    break;
                }
                cur = dir.parent();
            }
        };
        if !win.placed_download_sources.is_empty() {
            for (idx, p) in &win.placed_download_sources {
                if verified_set.contains(idx) {
                    remove_and_prune_empty(p);
                }
            }
        } else if win.failed_place_indices.is_empty()
            && win.place_errors.is_empty()
            && verified_set.len() == win.episode_indices.len()
        {
            for p in &win.local_download_paths {
                remove_and_prune_empty(p);
            }
        }
    }

    let mut completed_batch: Option<(String, String, String)> = None;
    let mut next_launch_snap: Option<StreamBatchJob> = None;
    let mut ctrl_to_clean: Option<PathBuf> = None;

    mutate_stream_queue(app_root, |jobs| {
        let mut dirty = false;
        let mut remove_jid: Option<String> = None;

        for job in jobs.iter_mut() {
            if !job.id.eq_ignore_ascii_case(&win.job_id) {
                continue;
            }
            for f in &mut job.files {
                if failed_place_set.contains(&f.aria2_idx) {
                    f.status = "pending".to_string();
                } else if win.episode_indices.contains(&f.aria2_idx) {
                    f.status = if verified_set.contains(&f.aria2_idx) {
                        "offloaded".to_string()
                    } else {
                        "failed".to_string()
                    };
                }
            }
            ctrl_to_clean = Some(PathBuf::from(&job.download_dir).join(format!("{}.aria2", job.name)));

            let pending_left = job.files.iter().filter(|f| f.status == "pending").count();
            let downloading_left = job.files.iter().filter(|f| f.status == "downloading").count();
            let failed_cnt = job.files.iter().filter(|f| f.status == "failed").count();
            let all_included_offloaded = job
                .files
                .iter()
                .all(|f| f.status == "offloaded" || f.status == "skipped");

            let batch_fully_verified = pending_left == 0
                && downloading_left == 0
                && failed_cnt == 0
                && all_included_offloaded
                && win.place_errors.is_empty()
                && win.failed_place_indices.is_empty();

            if batch_fully_verified {
                remove_jid = Some(job.id.clone());
                completed_batch = Some((job.id.clone(), job.download_dir.clone(), job.name.clone()));
            } else if pending_left == 0 && downloading_left == 0 && failed_cnt > 0 {
                job.paused = true;
                job.last_error = format!(
                    "{} item(s) failed pipeline — inspect Glass view to retry",
                    failed_cnt
                );
            } else {
                if !win.place_errors.is_empty() {
                    job.last_error = win.place_errors.join("; ");
                }
                if pending_left > 0
                    && !job.paused
                    && !job.user_paused
                    && job.active_gid.is_empty()
                {
                    next_launch_snap = Some(job.clone());
                }
            }
            job.revision = job.revision.saturating_add(1);
            if let Some(ref mut snap) = next_launch_snap {
                snap.revision = job.revision;
            }
            dirty = true;
        }

        if let Some(ref jid) = remove_jid {
            jobs.retain(|j| !j.id.eq_ignore_ascii_case(jid));
        }
        (dirty, ())
    });

    if let Some(ctrl) = ctrl_to_clean {
        let _ = fs::remove_file(&ctrl);
    }

    if let Some((jid, dl_dir, tname)) = completed_batch {
        if delete_downloads {
            let root_folder = PathBuf::from(&dl_dir).join(&tname);
            if root_folder.is_dir() {
                let _ = fs::remove_dir_all(&root_folder);
            } else if root_folder.is_file() {
                let _ = fs::remove_file(&root_folder);
            }
            let _ = fs::remove_file(PathBuf::from(&dl_dir).join(format!("{}.aria2", tname)));
            let _ = fs::remove_file(PathBuf::from(&dl_dir).join(format!("{}.torrent", jid)));
        }

        // Guarantee final PipelineJob state transitions cleanly out of "active" into "complete"!
        let total_w = verified_set.len();
        crate::pipeline::update_job(app_root, &jid, |pj| {
            pj.gid.clear();
            pj.download_speed = 0;
            pj.upload_speed = 0;
            pj.connections = 0;
            if pj.total_bytes > 0 {
                pj.completed_bytes = pj.total_bytes;
            }
            if pj.window_total > 0 {
                pj.window_done = pj.window_total;
            }
            let acq_running = pj
                .stages
                .iter()
                .find(|s| s.key == "acquire")
                .map(|s| s.status == "running")
                .unwrap_or(false);
            if acq_running {
                pj.set_stage(
                    "acquire",
                    "done",
                    format!("All {} file(s) acquired & verified", pj.window_total.max(total_w)),
                    None,
                );
            }
            pj.recompute_overall_status();
        });

        // If this was an auto-heal job (`heal-<series_id>-*`), also clear the companion `repair-<series_id>` job!
        if jid.starts_with("heal-") && !win.series_id.is_empty() {
            let repair_jid = format!("repair-{}", win.series_id);
            let healed_names: Vec<String> = win
                .placed_files
                .iter()
                .filter(|(idx, _, _)| verified_set.contains(idx))
                .map(|(_, fname, _)| fname.clone())
                .collect();
            let heal_id_c = jid.clone();
            crate::pipeline::update_job(app_root, &repair_jid, |rj| {
                for fnm in &healed_names {
                    if let Some(it) = rj.items.iter_mut().find(|x| {
                        x.final_name.eq_ignore_ascii_case(fnm) || x.rel_path.eq_ignore_ascii_case(fnm)
                    }) {
                        it.verify = crate::pipeline::ItemStageCell::done("Auto-healed & verified in R2");
                        it.r2_verified = true;
                        if it.offload.status == "failed" {
                            it.offload = crate::pipeline::ItemStageCell::done("Healed in R2");
                        }
                    }
                }
                let still_corrupt = rj
                    .items
                    .iter()
                    .any(|i| i.included && i.verify.status == "failed");
                if !still_corrupt {
                    if let Some(acq) = rj.stages.iter_mut().find(|s| s.key == "acquire") {
                        if acq.status == "failed" {
                            acq.status = "done".into();
                            acq.error = None;
                            acq.detail = format!("Healed via {}", heal_id_c);
                        }
                    }
                    if let Some(rdy) = rj.stages.iter_mut().find(|s| s.key == "ready") {
                        if rdy.status == "failed" {
                            rdy.status = "done".into();
                            rdy.error = None;
                            rdy.detail = "Ready in Anime (auto-healed)".into();
                        }
                    }
                }
                rj.push_event(
                    "info",
                    "ready",
                    None,
                    format!(
                        "Auto-heal job {} succeeded — cleared resolved corrupt-media error(s)",
                        heal_id_c
                    ),
                );
                rj.recompute_overall_status();
            });
        }

        let mut list = load_index(app_root);
        for r in &mut list {
            if r.info_hash.eq_ignore_ascii_case(&jid) {
                r.catalogued = true;
                r.gid.clear();
            }
        }
        save_index(app_root, &list);
    } else if auto_launch_next {
        if let Some(mut launch_job) = next_launch_snap {
            let expected_rev = launch_job.revision;
            match launch_next_stream_window(app_root, &mut launch_job) {
                Ok(true) => {
                    if let LaunchedWindowCommit::DiscardedOrphanGid(orphan_gid) =
                        commit_launched_window_delta(
                            app_root,
                            &launch_job.id,
                            expected_rev,
                            launch_job.active_gid.clone(),
                            launch_job.active_indices.clone(),
                            launch_job.last_error.clone(),
                        )
                    {
                        let _ = rpc_call("aria2.forceRemove", json!([orphan_gid]));
                        let _ = rpc_call("aria2.removeDownloadResult", json!([orphan_gid]));
                    }
                }
                Ok(false) => {
                    if !launch_job.last_error.is_empty() {
                        let _ = commit_coordinator_delta(
                            app_root,
                            CoordinatorJobDelta::RecordLaunchError {
                                job_id: launch_job.id.clone(),
                                expected_rev,
                                error: launch_job.last_error.clone(),
                            },
                        );
                    }
                }
                Err(e) => {
                    let _ = commit_coordinator_delta(
                        app_root,
                        CoordinatorJobDelta::RecordLaunchError {
                            job_id: launch_job.id.clone(),
                            expected_rev,
                            error: format!("Next window launch failed: {}", e),
                        },
                    );
                }
            }
        }
    }
}

/// Allows the user to 1-click "Include" a previously skipped Extra/NCOP item in an active or finished torrent job!
pub fn include_skipped_torrent_item(app_root: &Path, job_id: &str, aria2_idx: usize) -> Result<(), String> {
    mutate_stream_queue(app_root, |jobs| {
        let mut found_in_queue = false;
        for j in jobs.iter_mut() {
            if j.id.eq_ignore_ascii_case(job_id) {
                for f in &mut j.files {
                    if f.aria2_idx == aria2_idx {
                        f.status = "pending".to_string();
                        found_in_queue = true;
                    }
                }
                if found_in_queue {
                    j.paused = false;
                    j.user_paused = false;
                    j.revision = j.revision.saturating_add(1);
                }
            }
        }
        (found_in_queue, ())
    });
    crate::pipeline::update_job(app_root, job_id, |pj| {
        for it in &mut pj.items {
            if it.aria2_idx == Some(aria2_idx) {
                it.included = true;
                it.acquire = crate::pipeline::ItemStageCell::pending();
                it.verify = crate::pipeline::ItemStageCell::pending();
            }
        }
        pj.push_event("info", "acquire", Some(format!("idx-{}", aria2_idx)), "User opted in skipped item — queued for download");
    });
    Ok(())
}

// ================= MODELS =================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SavedSeedRecord {
    pub gid: String,
    pub info_hash: String,
    pub name: String,
    pub magnet: String,
    pub source_path: String,
    pub total_bytes: u64,
    pub created_at: i64,
    #[serde(default)]
    pub catalogued: bool,
    #[serde(default)]
    pub catalog_series_id: String,
    #[serde(default)]
    pub target_series_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeedItem {
    pub gid: String,
    pub info_hash: String,
    pub name: String,
    pub status: String,
    pub magnet: String,
    pub has_torrent: bool,
    pub total_bytes: u64,
    pub completed_bytes: u64,
    pub uploaded_bytes: u64,
    pub upload_speed: u64,
    pub download_speed: u64,
    pub connections: u64,
    pub num_seeders: u64,
    pub ratio: f64,
    pub dir: String,
    pub error_message: String,
    pub catalogued: bool,
    pub catalog_series_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeederStatus {
    pub aria2_available: bool,
    pub daemon_running: bool,
    pub version: String,
    pub global_upload_speed: u64,
    pub global_download_speed: u64,
    pub active_count: usize,
    pub items: Vec<SeedItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatedTorrent {
    pub info_hash: String,
    pub name: String,
    pub magnet: String,
    pub total_bytes: u64,
    pub piece_length: u64,
    pub file_count: usize,
    pub gid: String,
}

// ================= PATHS & PERSISTENCE =================

fn seeder_dir(app_root: &Path) -> PathBuf {
    app_root.join("data").join("seeder")
}

fn index_path(app_root: &Path) -> PathBuf {
    seeder_dir(app_root).join("index.json")
}

fn torrent_file_path(app_root: &Path, info_hash: &str) -> PathBuf {
    seeder_dir(app_root).join(format!("{}.torrent", info_hash.to_lowercase()))
}

fn load_index(app_root: &Path) -> Vec<SavedSeedRecord> {
    let _g = seeder_io_lock().lock().unwrap();
    atomic_read_json(&index_path(app_root)).unwrap_or_default()
}

fn save_index(app_root: &Path, records: &[SavedSeedRecord]) {
    let _g = seeder_io_lock().lock().unwrap();
    if let Err(e) = atomic_write_json(&index_path(app_root), records) {
        eprintln!("[seeder] save_index failed: {}", e);
    }
}

fn upsert_record(app_root: &Path, rec: SavedSeedRecord) {
    let mut list = load_index(app_root);
    if let Some(existing) = list.iter_mut().find(|r| {
        (!rec.info_hash.is_empty() && r.info_hash.eq_ignore_ascii_case(&rec.info_hash))
            || (!rec.gid.is_empty() && r.gid == rec.gid)
    }) {
        *existing = rec;
    } else {
        list.insert(0, rec);
    }
    save_index(app_root, &list);
}

fn remove_record(app_root: &Path, gid: &str, info_hash: &str) {
    let mut list = load_index(app_root);
    list.retain(|r| {
        let same_gid = !gid.is_empty() && r.gid == gid;
        let same_ih = !info_hash.is_empty() && r.info_hash.eq_ignore_ascii_case(info_hash);
        !(same_gid || same_ih)
    });
    save_index(app_root, &list);
}

pub fn read_torrent_file(app_root: &Path, info_hash: &str) -> Option<Vec<u8>> {
    let clean: String = info_hash
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect();
    if clean.len() != 40 {
        return None;
    }
    fs::read(torrent_file_path(app_root, &clean)).ok()
}

// ================= TORRENT + MAGNET BUILDER =================

fn collect_files_recursive(base: &Path, cur: &Path, out: &mut Vec<(Vec<String>, PathBuf, u64)>) -> Result<(), String> {
    let mut entries: Vec<_> = fs::read_dir(cur)
        .map_err(|e| format!("Failed reading directory {}: {}", cur.display(), e))?
        .filter_map(|e| e.ok())
        .collect();
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".DS_Store" || name == "Thumbs.db" || name == ".git" || name.starts_with("._") {
            continue;
        }
        let path = entry.path();
        let meta = entry
            .metadata()
            .map_err(|e| format!("Failed reading metadata for {}: {}", path.display(), e))?;
        if meta.is_dir() {
            collect_files_recursive(base, &path, out)?;
        } else if meta.is_file() {
            let rel = path
                .strip_prefix(base)
                .map_err(|e| e.to_string())?
                .components()
                .map(|c| c.as_os_str().to_string_lossy().to_string())
                .collect::<Vec<_>>();
            out.push((rel, path, meta.len()));
        }
    }
    Ok(())
}

pub fn build_magnet(info_hash: &str, display_name: &str) -> String {
    let dn = utf8_percent_encode(display_name, NON_ALPHANUMERIC).to_string();
    let mut m = format!("magnet:?xt=urn:btih:{}&dn={}", info_hash.to_lowercase(), dn);
    for tr in DEFAULT_TRACKERS {
        let enc = utf8_percent_encode(tr, NON_ALPHANUMERIC).to_string();
        m.push_str("&tr=");
        m.push_str(&enc);
    }
    m
}

fn build_torrent_bytes(target: &Path, name_override: Option<&str>) -> Result<(Vec<u8>, String, String, u64, u64, usize), String> {
    let meta = fs::metadata(target)
        .map_err(|e| format!("Path not accessible ({}): {}", target.display(), e))?;

    let default_name = target
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "mingo-share".to_string());
    let name = name_override
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(&default_name)
        .to_string();

    let is_dir = meta.is_dir();
    let files: Vec<(Vec<String>, PathBuf, u64)> = if is_dir {
        let mut list = Vec::new();
        collect_files_recursive(target, target, &mut list)?;
        if list.is_empty() {
            return Err("Folder has no files to seed".into());
        }
        list
    } else if meta.is_file() {
        if meta.len() == 0 {
            return Err("Cannot seed an empty file".into());
        }
        vec![(vec![name.clone()], target.to_path_buf(), meta.len())]
    } else {
        return Err("Target must be a file or folder".into());
    };

    let total_bytes: u64 = files.iter().map(|(_, _, sz)| *sz).sum();
    if total_bytes == 0 {
        return Err("Total size is 0 bytes".into());
    }

    let piece_length: u64 = if total_bytes <= 64 * 1024 * 1024 {
        256 * 1024
    } else if total_bytes <= 256 * 1024 * 1024 {
        512 * 1024
    } else if total_bytes <= 1024 * 1024 * 1024 {
        1024 * 1024
    } else {
        2 * 1024 * 1024
    };

    // Hash piece-by-piece across concatenated file stream
    let mut pieces = Vec::new();
    let mut hasher = Sha1::new();
    let mut cur_piece_len: u64 = 0;
    let mut buf = vec![0u8; 64 * 1024];

    for (_, fpath, _) in &files {
        let mut f = File::open(fpath)
            .map_err(|e| format!("Failed opening {}: {}", fpath.display(), e))?;
        loop {
            let n = f
                .read(&mut buf)
                .map_err(|e| format!("Failed reading {}: {}", fpath.display(), e))?;
            if n == 0 {
                break;
            }
            let mut slice = &buf[..n];
            while !slice.is_empty() {
                let need = (piece_length - cur_piece_len) as usize;
                let take = need.min(slice.len());
                hasher.update(&slice[..take]);
                cur_piece_len += take as u64;
                slice = &slice[take..];
                if cur_piece_len == piece_length {
                    let digest = hasher.finalize();
                    pieces.extend_from_slice(&digest);
                    hasher = Sha1::new();
                    cur_piece_len = 0;
                }
            }
        }
    }
    if cur_piece_len > 0 {
        let digest = hasher.finalize();
        pieces.extend_from_slice(&digest);
    }

    // Build bencoded `info` dictionary (keys MUST be strictly sorted lexicographically!)
    let mut info = Vec::new();
    info.push(b'd');
    if is_dir {
        // Keys: files, name, piece length, pieces
        bencode_str(&mut info, "files");
        info.push(b'l');
        for (rel_parts, _, sz) in &files {
            info.push(b'd');
            bencode_str(&mut info, "length");
            bencode_int(&mut info, *sz);
            bencode_str(&mut info, "path");
            info.push(b'l');
            for part in rel_parts {
                bencode_str(&mut info, part);
            }
            info.push(b'e');
            info.push(b'e');
        }
        info.push(b'e');
        bencode_str(&mut info, "name");
        bencode_str(&mut info, &name);
    } else {
        // Keys: length, name, piece length, pieces
        bencode_str(&mut info, "length");
        bencode_int(&mut info, total_bytes);
        bencode_str(&mut info, "name");
        bencode_str(&mut info, &name);
    }
    bencode_str(&mut info, "piece length");
    bencode_int(&mut info, piece_length);
    bencode_str(&mut info, "pieces");
    bencode_bytes(&mut info, &pieces);
    info.push(b'e');

    let info_hash = to_hex(&sha1_bytes(&info));

    // Top-level torrent dict (sorted keys: announce, announce-list, created by, creation date, info)
    let mut root = Vec::new();
    root.push(b'd');
    bencode_str(&mut root, "announce");
    bencode_str(&mut root, DEFAULT_TRACKERS[0]);
    bencode_str(&mut root, "announce-list");
    root.push(b'l');
    for tr in DEFAULT_TRACKERS {
        root.push(b'l');
        bencode_str(&mut root, tr);
        root.push(b'e');
    }
    root.push(b'e');
    bencode_str(&mut root, "created by");
    bencode_str(&mut root, "Mingo Seeder");
    bencode_str(&mut root, "creation date");
    bencode_int(&mut root, now_unix_secs().max(0) as u64);
    bencode_str(&mut root, "info");
    root.extend_from_slice(&info);
    root.push(b'e');

    Ok((root, info_hash, name, total_bytes, piece_length, files.len()))
}

// ================= ARIA2C DAEMON & JSON-RPC =================

pub fn find_aria2c(app_root: &Path) -> Option<PathBuf> {
    for name in ["aria2c.exe", "aria2c"] {
        let local = app_root.join("tools").join("aria2").join(name);
        if local.exists() {
            return Some(local);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in ["aria2c.exe", "aria2c"] {
                let p = dir.join(name);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    for extra in ["/opt/homebrew/bin/aria2c", "/usr/local/bin/aria2c"] {
        let p = PathBuf::from(extra);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

fn decode_chunked(body: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < body.len() {
        let Some(crlf) = body[i..].windows(2).position(|w| w == b"\r\n") else {
            break;
        };
        let len_str = String::from_utf8_lossy(&body[i..i + crlf]);
        let hex = len_str.split(';').next().unwrap_or("").trim();
        let Ok(chunk_len) = usize::from_str_radix(hex, 16) else {
            break;
        };
        i += crlf + 2;
        if chunk_len == 0 {
            break;
        }
        let end = (i + chunk_len).min(body.len());
        out.extend_from_slice(&body[i..end]);
        i = (end + 2).min(body.len());
    }
    out
}

fn rpc_call(method: &str, params: Value) -> Result<Value, String> {
    let payload = json!({
        "jsonrpc": "2.0",
        "id": "mingo",
        "method": method,
        "params": params
    })
    .to_string();

    let addr = format!("127.0.0.1:{}", ARIA2_RPC_PORT);
    let mut stream = TcpStream::connect_timeout(
        &addr.parse().unwrap(),
        Duration::from_millis(900),
    )
    .map_err(|e| format!("aria2 RPC unreachable: {}", e))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));

    let req = format!(
        "POST /jsonrpc HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        addr,
        payload.len(),
        payload
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("aria2 RPC write failed: {}", e))?;

    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|e| format!("aria2 RPC read failed: {}", e))?;

    let Some(split) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Err("Invalid HTTP response from aria2".into());
    };
    let head = String::from_utf8_lossy(&raw[..split]).to_lowercase();
    let body_bytes = if head.contains("transfer-encoding: chunked") {
        decode_chunked(&raw[split + 4..])
    } else {
        raw[split + 4..].to_vec()
    };

    let parsed: Value = serde_json::from_slice(&body_bytes)
        .map_err(|e| format!("Invalid aria2 JSON: {}", e))?;
    if let Some(err) = parsed.get("error") {
        let msg = err
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("aria2 RPC error");
        return Err(msg.to_string());
    }
    Ok(parsed.get("result").cloned().unwrap_or(Value::Null))
}

const MIN_RPC_MAX_REQUEST_BYTES: u64 = 32 * 1024 * 1024;

pub fn ensure_daemon(app_root: &Path) -> Result<String, String> {
    if let Ok(v) = rpc_call("aria2.getVersion", json!([])) {
        // Auto-upgrade legacy aria2c instances running with the 2MB default RPC cap
        // (multi-season anime batch .torrent files exceed 2MB when base64-encoded!).
        let cur_cap: u64 = rpc_call("aria2.getGlobalOption", json!([]))
            .ok()
            .and_then(|o| o.get("rpc-max-request-size").and_then(|x| x.as_str()).map(|s| s.to_string()))
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        if cur_cap >= MIN_RPC_MAX_REQUEST_BYTES {
            return Ok(v
                .get("version")
                .and_then(|x| x.as_str())
                .unwrap_or("running")
                .to_string());
        }
        let _ = rpc_call("aria2.saveSession", json!([]));
        let _ = rpc_call("aria2.shutdown", json!([]));
        for i in 0..45 {
            std::thread::sleep(Duration::from_millis(120));
            if i == 20 {
                let _ = rpc_call("aria2.forceShutdown", json!([]));
            }
            if std::net::TcpListener::bind(("127.0.0.1", ARIA2_RPC_PORT)).is_ok() {
                break;
            }
        }
    }

    let bin = find_aria2c(app_root)
        .ok_or_else(|| "aria2c not found. Install aria2 (`brew install aria2` on macOS or place aria2c.exe in tools/aria2/)".to_string())?;

    let sdir = seeder_dir(app_root);
    let dl_dir = sdir.join("downloads");
    let _ = fs::create_dir_all(&dl_dir);
    let dht_path = sdir.join("dht.dat");
    let session_path = sdir.join("aria2.session");
    let log_path = sdir.join("aria2c.log");
    // Keep aria2c.log fresh on restart so Engine Health log viewer stays clean and fast
    let _ = fs::write(&log_path, "");

    let trackers_csv = DEFAULT_TRACKERS.join(",");
    let mut cmd = Command::new(&bin);
    cmd.args([
        "--enable-rpc=true",
        "--rpc-listen-all=false",
        &format!("--rpc-listen-port={}", ARIA2_RPC_PORT),
        "--rpc-max-request-size=64M",
        "--rpc-save-upload-metadata=false",
        "--async-dns=false",
        "--disable-ipv6=true",
        "--enable-dht=true",
        "--dht-entry-point=router.bittorrent.com:6881",
        "--enable-peer-exchange=true",
        "--bt-enable-lpd=true",
        &format!("--bt-tracker={}", trackers_csv),
        "--bt-max-peers=80",
        "--bt-tracker-connect-timeout=10",
        "--bt-tracker-timeout=10",
        "--seed-ratio=0.0",
        "--bt-save-metadata=true",
        "--file-allocation=none",
        "--continue=true",
        "--bt-max-open-files=100",
        "--max-concurrent-downloads=16",
        "--force-save=true",
        "--save-session-interval=15",
        "--log-level=notice",
        &format!("--log={}", log_path.to_string_lossy()),
        &format!("--save-session={}", session_path.to_string_lossy()),
        &format!("--dht-file-path={}", dht_path.to_string_lossy()),
        &format!("--dir={}", dl_dir.to_string_lossy()),
    ]);
    if session_path.exists() {
        cmd.arg(format!("--input-file={}", session_path.to_string_lossy()));
    }
    #[cfg(unix)]
    {
        cmd.arg("--daemon=true");
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    cmd.spawn()
        .map_err(|e| format!("Failed starting aria2c: {}", e))?;

    for _ in 0..25 {
        std::thread::sleep(Duration::from_millis(100));
        if let Ok(v) = rpc_call("aria2.getVersion", json!([])) {
            restore_saved_seeds(app_root);
            return Ok(v
                .get("version")
                .and_then(|x| x.as_str())
                .unwrap_or("running")
                .to_string());
        }
    }
    Err("aria2c started but RPC did not respond in time".into())
}

fn restore_saved_seeds(app_root: &Path) {
    let saved = load_index(app_root);
    if saved.is_empty() {
        return;
    }
    let mut active_hashes = std::collections::HashSet::<String>::new();
    for (method, params) in [
        ("aria2.tellActive", json!([])),
        ("aria2.tellWaiting", json!([0, 128])),
        ("aria2.tellStopped", json!([0, 128])),
    ] {
        if let Ok(Value::Array(arr)) = rpc_call(method, params) {
            for v in arr {
                if let Some(ih) = v.get("infoHash").and_then(|x| x.as_str()) {
                    if !ih.is_empty() {
                        active_hashes.insert(ih.to_lowercase());
                    }
                }
            }
        }
    }

    let default_dl = seeder_dir(app_root).join("downloads");
    let stream_ids: std::collections::HashSet<String> = load_stream_queue(app_root)
        .into_iter()
        .map(|j| j.id.to_lowercase())
        .collect();
    let mut restored_any = false;
    for rec in saved {
        // CRITICAL: NEVER re-download shows that were already catalogued & offloaded to Cloudflare R2!
        if rec.catalogued {
            continue;
        }
        let ih = rec.info_hash.to_lowercase();
        if !ih.is_empty() && (active_hashes.contains(&ih) || stream_ids.contains(&ih)) {
            continue;
        }
        let dir = if !rec.source_path.is_empty() && Path::new(&rec.source_path).exists() {
            let p = Path::new(&rec.source_path);
            if p.is_dir() && p != default_dl {
                // Local seeded folder: aria2 needs parent dir unless it's the downloads dir
                if rec.catalogued {
                    p.parent().unwrap_or(p).to_string_lossy().to_string()
                } else {
                    rec.source_path.clone()
                }
            } else if p.is_file() {
                p.parent().unwrap_or(&default_dl).to_string_lossy().to_string()
            } else {
                rec.source_path.clone()
            }
        } else {
            default_dl.to_string_lossy().to_string()
        };
        let opts = json!({
            "dir": dir,
            "seed-ratio": "0.0",
            "bt-save-metadata": "true",
            "file-allocation": "none",
            "continue": "true"
        });
        if ih.len() == 40 {
            if let Ok(bytes) = fs::read(torrent_file_path(app_root, &ih)) {
                let media_root = app_root.join("media");
                match create_stream_batch_from_torrent(
                    app_root,
                    &media_root,
                    &bytes,
                    Path::new(&dir),
                    &rec.target_series_id,
                ) {
                    Ok(Some(_job)) => {
                        active_hashes.insert(ih);
                        restored_any = true;
                        continue;
                    }
                    Ok(None) => {
                        // Small 1-2 episode torrent: safe to download directly
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                        if rpc_call("aria2.addTorrent", json!([b64, [], opts])).is_ok() {
                            active_hashes.insert(ih);
                            restored_any = true;
                            continue;
                        }
                    }
                    Err(e) => {
                        eprintln!("[seeder] stream batch init failed for {}: {} (NOT falling back to full download)", ih, e);
                        continue;
                    }
                }
            }
        }
        if rec.magnet.starts_with("magnet:?") {
            let mut m_opts = opts.clone();
            if let Some(m) = m_opts.as_object_mut() {
                m.insert("bt-metadata-only".into(), json!("true"));
                m.insert("follow-torrent".into(), json!("false"));
            }
            if rpc_call("aria2.addUri", json!([[rec.magnet], m_opts])).is_ok() {
                if !ih.is_empty() {
                    active_hashes.insert(ih);
                }
                restored_any = true;
            }
        }
    }
    if restored_any {
        let _ = rpc_call("aria2.saveSession", json!([]));
    }
}

pub fn auto_resume_if_cached(app_root: &Path) {
    // Self-heal any non-user-paused StreamBatchJobs that got parked by a restart/transient error (up to 2 automatic retries)
    let resumed_ids: Vec<String> = mutate_stream_queue(app_root, |sjobs| {
        let mut ids = Vec::new();
        for j in sjobs.iter_mut() {
            if j.paused && !j.user_paused && j.auto_retries < 2 {
                let has_retryable = j
                    .files
                    .iter()
                    .any(|f| f.status == "failed" || f.status == "pending" || f.status == "downloading");
                if has_retryable {
                    for f in &mut j.files {
                        if f.status == "failed" || f.status == "downloading" {
                            f.status = "pending".to_string();
                        }
                    }
                    j.paused = false;
                    j.active_gid.clear();
                    j.active_indices.clear();
                    j.last_error.clear();
                    j.auto_retries = j.auto_retries.saturating_add(1);
                    j.revision = j.revision.saturating_add(1);
                    ids.push(j.id.clone());
                }
            }
        }
        (!ids.is_empty(), ids)
    });
    for jid in resumed_ids {
        crate::pipeline::update_job(app_root, &jid, |pj| {
            pj.status = "active".into();
            pj.push_event("info", "acquire", None, "Auto-resumed interrupted batch after restart");
        });
    }

    let has_pending_idx = load_index(app_root).iter().any(|r| !r.catalogued);
    if has_pending_idx || has_active_stream_jobs(app_root) {
        if ensure_daemon(app_root).is_ok() {
            restore_saved_seeds(app_root);
        }
    }
}

// ================= PUBLIC API OPERATIONS =================

fn parse_u64_field(v: &Value, key: &str) -> u64 {
    v.get(key)
        .and_then(|x| {
            x.as_str()
                .and_then(|s| s.parse::<u64>().ok())
                .or_else(|| x.as_u64())
        })
        .unwrap_or(0)
}

fn parse_aria2_item(
    v: &Value,
    saved_by_ih: &HashMap<String, SavedSeedRecord>,
    saved_by_gid: &HashMap<String, SavedSeedRecord>,
    app_root: &Path,
) -> SeedItem {
    let gid = v
        .get("gid")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let info_hash = v
        .get("infoHash")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase();
    let saved = saved_by_ih
        .get(&info_hash)
        .or_else(|| saved_by_gid.get(&gid));

    let bt_name = v
        .pointer("/bittorrent/info/name")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty());
    let file_name = v
        .pointer("/files/0/path")
        .and_then(|x| x.as_str())
        .and_then(|p| Path::new(p).file_name())
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty());
    let name = bt_name
        .map(|s| s.to_string())
        .or_else(|| saved.map(|r| r.name.clone()).filter(|s| !s.is_empty()))
        .or(file_name)
        .unwrap_or_else(|| {
            if !info_hash.is_empty() {
                format!("Magnet {}", &info_hash[..8.min(info_hash.len())])
            } else {
                gid.clone()
            }
        });

    let total_bytes = parse_u64_field(v, "totalLength");
    let completed_bytes = parse_u64_field(v, "completedLength");
    let uploaded_bytes = parse_u64_field(v, "uploadLength");
    let upload_speed = parse_u64_field(v, "uploadSpeed");
    let download_speed = parse_u64_field(v, "downloadSpeed");
    let connections = parse_u64_field(v, "connections");
    let num_seeders = parse_u64_field(v, "numSeeders");
    let raw_status = v
        .get("status")
        .and_then(|x| x.as_str())
        .unwrap_or("unknown");
    let seeder_flag = v
        .get("seeder")
        .and_then(|x| x.as_str())
        .map(|s| s == "true")
        .unwrap_or(false);
    let status = if raw_status == "active" && (seeder_flag || (total_bytes > 0 && completed_bytes >= total_bytes)) {
        "seeding".to_string()
    } else {
        raw_status.to_string()
    };

    let ratio = if total_bytes > 0 {
        (uploaded_bytes as f64) / (total_bytes as f64)
    } else {
        0.0
    };

    let magnet = saved
        .map(|r| r.magnet.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if !info_hash.is_empty() {
                build_magnet(&info_hash, &name)
            } else {
                String::new()
            }
        });

    let has_torrent = !info_hash.is_empty() && torrent_file_path(app_root, &info_hash).exists();
    let dir = v
        .get("dir")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let error_message = v
        .get("errorMessage")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();

    let catalogued = saved.map(|r| r.catalogued).unwrap_or(false);
    let catalog_series_id = saved
        .map(|r| r.catalog_series_id.clone())
        .unwrap_or_default();

    SeedItem {
        gid,
        info_hash,
        name,
        status,
        magnet,
        has_torrent,
        total_bytes,
        completed_bytes,
        uploaded_bytes,
        upload_speed,
        download_speed,
        connections,
        num_seeders,
        ratio,
        dir,
        error_message,
        catalogued,
        catalog_series_id,
    }
}

pub fn get_status(app_root: &Path) -> SeederStatus {
    let aria2_available = find_aria2c(app_root).is_some();
    let Ok(ver_val) = rpc_call("aria2.getVersion", json!([])) else {
        return SeederStatus {
            aria2_available,
            daemon_running: false,
            version: String::new(),
            global_upload_speed: 0,
            global_download_speed: 0,
            active_count: 0,
            items: Vec::new(),
        };
    };
    let version = ver_val
        .get("version")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let gstat = rpc_call("aria2.getGlobalStat", json!([])).unwrap_or(Value::Null);
    let global_upload_speed = parse_u64_field(&gstat, "uploadSpeed");
    let global_download_speed = parse_u64_field(&gstat, "downloadSpeed");

    let saved = load_index(app_root);
    let mut by_ih = HashMap::new();
    let mut by_gid = HashMap::new();
    for r in saved {
        if !r.info_hash.is_empty() {
            by_ih.insert(r.info_hash.to_lowercase(), r.clone());
        }
        if !r.gid.is_empty() {
            by_gid.insert(r.gid.clone(), r);
        }
    }

    let mut items = Vec::new();
    let stream_jobs = load_stream_queue(app_root);
    let mut job_by_gid: HashMap<String, &StreamBatchJob> = HashMap::new();
    for j in &stream_jobs {
        if !j.active_gid.is_empty() {
            job_by_gid.insert(j.active_gid.clone(), j);
        }
    }
    let mut rendered_job_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

    for (method, params) in [
        ("aria2.tellActive", json!([])),
        ("aria2.tellWaiting", json!([0, 256])),
        ("aria2.tellStopped", json!([0, 256])),
    ] {
        if let Ok(Value::Array(arr)) = rpc_call(method, params) {
            for v in arr {
                let mut it = parse_aria2_item(&v, &by_ih, &by_gid, app_root);
                if let Some(job) = job_by_gid.get(&it.gid) {
                    rendered_job_ids.insert(job.id.clone());
                    let done_eps = job.files.iter().filter(|f| f.status == "offloaded").count();
                    let total_eps = job.files.len().max(1);
                    let offloaded_bytes: u64 = job
                        .files
                        .iter()
                        .filter(|f| f.status == "offloaded")
                        .map(|f| f.length)
                        .sum();
                    let cur_win_done = it.completed_bytes.min(
                        job.files
                            .iter()
                            .filter(|f| job.active_indices.contains(&f.aria2_idx))
                            .map(|f| f.length)
                            .sum(),
                    );
                    it.name = format!(
                        "[R2 Stream {}/{} eps] {}",
                        done_eps, total_eps, job.name
                    );
                    it.completed_bytes = offloaded_bytes.saturating_add(cur_win_done).min(job.total_bytes);
                    it.total_bytes = job.total_bytes;
                    it.catalog_series_id = job.series_id.clone();
                    if job.paused {
                        it.status = "paused".to_string();
                    }
                    if !job.last_error.is_empty() && it.error_message.is_empty() {
                        it.error_message = job.last_error.clone();
                    }
                }
                items.push(it);
            }
        }
    }

    // Also include StreamBatchJobs currently between windows (uploading to R2 or paused)
    for job in &stream_jobs {
        if rendered_job_ids.contains(&job.id) {
            continue;
        }
        let done_eps = job.files.iter().filter(|f| f.status == "offloaded").count();
        let total_eps = job.files.len().max(1);
        let offloaded_bytes: u64 = job
            .files
            .iter()
            .filter(|f| f.status == "offloaded")
            .map(|f| f.length)
            .sum();
        items.insert(
            0,
            SeedItem {
                gid: if job.active_gid.is_empty() { format!("stream-{}", &job.id[..12.min(job.id.len())]) } else { job.active_gid.clone() },
                info_hash: job.id.clone(),
                name: format!("[R2 Stream {}/{} eps] {}", done_eps, total_eps, job.name),
                status: if job.paused { "paused".to_string() } else { "active".to_string() },
                magnet: build_magnet(&job.id, &job.name),
                has_torrent: Path::new(&job.torrent_path).exists(),
                total_bytes: job.total_bytes,
                completed_bytes: offloaded_bytes,
                uploaded_bytes: 0,
                upload_speed: 0,
                download_speed: 0,
                connections: 0,
                num_seeders: 0,
                ratio: 0.0,
                dir: job.download_dir.clone(),
                error_message: job.last_error.clone(),
                catalogued: done_eps > 0,
                catalog_series_id: job.series_id.clone(),
            },
        );
    }

    let active_count = items
        .iter()
        .filter(|i| i.status == "seeding" || i.status == "active")
        .count();

    SeederStatus {
        aria2_available,
        daemon_running: true,
        version,
        global_upload_speed,
        global_download_speed,
        active_count,
        items,
    }
}

pub fn seed_local_path(
    app_root: &Path,
    target_path: &Path,
    display_name: Option<&str>,
) -> Result<CreatedTorrent, String> {
    let canonical = fs::canonicalize(target_path)
        .map_err(|e| format!("Path not found ({}): {}", target_path.display(), e))?;
    let parent_dir = canonical
        .parent()
        .ok_or_else(|| "Target path has no parent directory".to_string())?;

    // Note: for multi-file directory torrents, `info.name` MUST match the folder's actual basename
    // so aria2c finds all existing files inside `parent_dir/<folder_name>` without re-downloading!
    let real_name = canonical
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "mingo-share".to_string());

    let (torrent_bytes, info_hash, torrent_name, total_bytes, piece_length, file_count) =
        build_torrent_bytes(&canonical, Some(&real_name))?;

    let sdir = seeder_dir(app_root);
    let _ = fs::create_dir_all(&sdir);
    let tpath = torrent_file_path(app_root, &info_hash);
    fs::write(&tpath, &torrent_bytes)
        .map_err(|e| format!("Failed writing .torrent file: {}", e))?;

    let label = display_name
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(&torrent_name);
    let magnet = build_magnet(&info_hash, label);

    ensure_daemon(app_root)?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&torrent_bytes);
    let opts = json!({
        "dir": parent_dir.to_string_lossy().to_string(),
        "bt-seed-unverified": "true",
        "seed-ratio": "0.0",
        "continue": "true"
    });
    let _ = ensure_daemon(app_root);
    let gid_val = match rpc_call("aria2.addTorrent", json!([b64, [], opts])) {
        Ok(v) => v,
        Err(e) if e.contains("Broken pipe") || e.contains("write failed") || e.contains("unreachable") => {
            let _ = ensure_daemon(app_root);
            rpc_call("aria2.addTorrent", json!([b64, [], opts]))?
        }
        Err(e) => return Err(e),
    };
    let gid = gid_val.as_str().unwrap_or("").to_string();

    upsert_record(
        app_root,
        SavedSeedRecord {
            gid: gid.clone(),
            info_hash: info_hash.clone(),
            name: label.to_string(),
            magnet: magnet.clone(),
            source_path: canonical.to_string_lossy().to_string(),
            total_bytes,
            created_at: now_unix_secs(),
            catalogued: canonical.starts_with(app_root.join("media")),
            catalog_series_id: if canonical.starts_with(app_root.join("media")) {
                real_name.clone()
            } else {
                String::new()
            },
            target_series_id: String::new(),
        },
    );

    Ok(CreatedTorrent {
        info_hash,
        name: label.to_string(),
        magnet,
        total_bytes,
        piece_length,
        file_count,
        gid,
    })
}

fn decode_base32_btih_to_hex(raw: &str) -> String {
    let clean = raw.trim();
    if clean.len() == 40 && clean.chars().all(|c| c.is_ascii_hexdigit()) {
        return clean.to_lowercase();
    }
    if clean.len() == 32 {
        let mut bits: u64 = 0;
        let mut bit_count = 0u32;
        let mut bytes = Vec::with_capacity(20);
        for ch in clean.chars() {
            let val = match ch.to_ascii_uppercase() {
                'A'..='Z' => (ch.to_ascii_uppercase() as u8 - b'A') as u64,
                '2'..='7' => (ch as u8 - b'2' + 26) as u64,
                _ => return clean.to_lowercase(),
            };
            bits = (bits << 5) | val;
            bit_count += 5;
            while bit_count >= 8 {
                bit_count -= 8;
                bytes.push(((bits >> bit_count) & 0xff) as u8);
            }
        }
        if bytes.len() == 20 {
            return bytes.iter().map(|b| format!("{:02x}", b)).collect();
        }
    }
    clean.to_lowercase()
}

pub fn add_magnet(
    app_root: &Path,
    magnet_uri: &str,
    save_dir: Option<&str>,
    target_series: Option<&str>,
) -> Result<String, String> {
    let uri = magnet_uri.trim();
    if !uri.starts_with("magnet:?") {
        return Err("URL must start with magnet:?".into());
    }
    ensure_daemon(app_root)?;

    let dir = match save_dir.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(custom) => PathBuf::from(custom),
        None => seeder_dir(app_root).join("downloads"),
    };
    let _ = fs::create_dir_all(&dir);

    let opts = json!({
        "dir": dir.to_string_lossy().to_string(),
        "seed-ratio": "0.0",
        "bt-metadata-only": "true",
        "bt-save-metadata": "true",
        "follow-torrent": "false",
        "file-allocation": "none",
        "continue": "true"
    });
    let gid_val = rpc_call("aria2.addUri", json!([[uri], opts]))?;
    let gid = gid_val.as_str().unwrap_or("").to_string();

    // Extract btih (40-char hex OR 32-char Base32!) or btmh (v2)
    let raw_hash = uri
        .split("btih:")
        .nth(1)
        .or_else(|| uri.split("btmh:").nth(1))
        .and_then(|rest| rest.split('&').next())
        .unwrap_or("");
    let info_hash = decode_base32_btih_to_hex(raw_hash);

    // Extract display name `dn=` from magnet URI so the Glass card shows the real title immediately!
    let dn_name = uri
        .split('&')
        .find_map(|p| p.strip_prefix("dn=").or_else(|| p.strip_prefix("magnet:?dn=")))
        .map(|raw| {
            percent_encoding::percent_decode_str(&raw.replace('+', " "))
                .decode_utf8_lossy()
                .into_owned()
        })
        .unwrap_or_default();

    let target_slug = target_series
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(clean_series_slug)
        .unwrap_or_default();

    let job_id = if !info_hash.is_empty() {
        info_hash.clone()
    } else {
        gid.clone()
    };
    let display_nm = if !dn_name.is_empty() {
        dn_name.clone()
    } else {
        format!("Magnet {}", &job_id[..10.min(job_id.len())])
    };
    let mut pjob = crate::pipeline::PipelineJob::new(
        job_id,
        "magnet",
        &display_nm,
        &target_slug,
    );
    pjob.gid = gid.clone();
    pjob.magnet = uri.to_string();
    pjob.set_stage("acquire", "running", "Fetching torrent metadata via DHT & trackers…", None);
    pjob.push_event("info", "acquire", None, format!("Added magnet '{}'", display_nm));
    crate::pipeline::upsert_job(app_root, pjob);

    upsert_record(
        app_root,
        SavedSeedRecord {
            gid: gid.clone(),
            info_hash,
            name: dn_name,
            magnet: uri.to_string(),
            source_path: dir.to_string_lossy().to_string(),
            total_bytes: 0,
            created_at: now_unix_secs(),
            catalogued: false,
            catalog_series_id: String::new(),
            target_series_id: target_slug,
        },
    );

    let _ = rpc_call("aria2.saveSession", json!([]));
    Ok(gid)
}

pub fn add_torrent_bytes(
    app_root: &Path,
    torrent_bytes: &[u8],
    filename_hint: Option<&str>,
    save_dir: Option<&str>,
    target_series: Option<&str>,
) -> Result<String, String> {
    if torrent_bytes.is_empty() || torrent_bytes[0] != b'd' {
        return Err("Invalid .torrent file".into());
    }
    ensure_daemon(app_root)?;

    let dir = match save_dir.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(custom) => PathBuf::from(custom),
        None => seeder_dir(app_root).join("downloads"),
    };
    let _ = fs::create_dir_all(&dir);

    let target_slug = target_series
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(clean_series_slug)
        .unwrap_or_default();

    // Multi-episode batch torrent -> automatically stream 2 episodes at a time straight to R2!
    let media_root = app_root.join("media");
    if let Ok(Some(job)) = create_stream_batch_from_torrent(app_root, &media_root, torrent_bytes, &dir, &target_slug) {
        return Ok(if job.active_gid.is_empty() {
            format!("stream-{}", &job.id[..12.min(job.id.len())])
        } else {
            job.active_gid
        });
    }

    let b64 = base64::engine::general_purpose::STANDARD.encode(torrent_bytes);
    let opts = json!({
        "dir": dir.to_string_lossy().to_string(),
        "seed-ratio": "0.0",
        "bt-save-metadata": "true",
        "file-allocation": "none",
        "continue": "true"
    });
    let _ = ensure_daemon(app_root);
    let gid_val = match rpc_call("aria2.addTorrent", json!([b64, [], opts])) {
        Ok(v) => v,
        Err(e) if e.contains("Broken pipe") || e.contains("write failed") || e.contains("unreachable") => {
            let _ = ensure_daemon(app_root);
            rpc_call("aria2.addTorrent", json!([b64, [], opts]))?
        }
        Err(e) => return Err(e),
    };
    let gid = gid_val.as_str().unwrap_or("").to_string();

    // Query aria2 immediately for parsed infoHash & torrent name
    let status_val = rpc_call("aria2.tellStatus", json!([gid])).unwrap_or(Value::Null);
    let info_hash = status_val
        .get("infoHash")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase();
    let bt_name = status_val
        .pointer("/bittorrent/info/name")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            filename_hint
                .and_then(|f| Path::new(f).file_stem())
                .map(|s| s.to_string_lossy().to_string())
        })
        .unwrap_or_default();

    if info_hash.len() == 40 {
        let _ = fs::create_dir_all(seeder_dir(app_root));
        let _ = fs::write(torrent_file_path(app_root, &info_hash), torrent_bytes);
    }

    let magnet = if info_hash.len() == 40 {
        build_magnet(&info_hash, if bt_name.is_empty() { &info_hash } else { &bt_name })
    } else {
        String::new()
    };

    let saved_info_hash = info_hash.clone();
    let saved_name = bt_name.clone();
    let saved_magnet = magnet.clone();
    let saved_total = parse_u64_field(&status_val, "totalLength");
    upsert_record(
        app_root,
        SavedSeedRecord {
            gid: gid.clone(),
            info_hash: saved_info_hash.clone(),
            name: saved_name.clone(),
            magnet,
            source_path: dir.to_string_lossy().to_string(),
            total_bytes: saved_total,
            created_at: now_unix_secs(),
            catalogued: false,
            catalog_series_id: String::new(),
            target_series_id: target_slug.clone(),
        },
    );

    // Register a tracked PipelineJob immediately so non-streamed torrents are also visible in Liquid Glass!
    let job_id = if !saved_info_hash.is_empty() {
        saved_info_hash.clone()
    } else {
        format!("gid-{}", gid)
    };
    let display = if !saved_name.is_empty() {
        saved_name.clone()
    } else {
        filename_hint.unwrap_or("Torrent").to_string()
    };
    let resolved = if !target_slug.is_empty() {
        target_slug
    } else {
        resolve_series_id(&app_root.join("media"), &display)
    };
    let mut pjob = crate::pipeline::PipelineJob::new(
        job_id,
        "torrent",
        &display,
        &resolved,
    );
    pjob.magnet = saved_magnet;
    pjob.has_torrent = saved_info_hash.len() == 40;
    pjob.gid = gid.clone();
    pjob.total_bytes = saved_total;
    pjob.set_stage("acquire", "running", "Downloading torrent...", None);
    pjob.push_event(
        "info",
        "acquire",
        None,
        format!("Added torrent '{}' (gid {})", display, gid),
    );
    crate::pipeline::upsert_job(app_root, pjob);

    let _ = rpc_call("aria2.saveSession", json!([]));
    Ok(gid)
}

pub fn pause_gid(app_root: &Path, gid: &str) -> Result<(), String> {
    let paused_hits = apply_manual_pause_in_queue(app_root, gid);
    if !paused_hits.is_empty() {
        for (jid, active_gid) in paused_hits {
            if !active_gid.is_empty() {
                let _ = rpc_call("aria2.forcePause", json!([active_gid]));
            }
            crate::pipeline::update_job(app_root, &jid, |pj| {
                pj.status = "paused".to_string();
                pj.push_event("info", "acquire", None, "Paused by user");
            });
        }
        return Ok(());
    }
    let _ = rpc_call("aria2.forcePause", json!([gid]))?;
    let pjobs = crate::pipeline::load_jobs(app_root);
    for pj in pjobs {
        if pj.gid == gid || pj.id == gid {
            crate::pipeline::update_job(app_root, &pj.id, |job| {
                job.status = "paused".to_string();
                job.push_event("info", "acquire", None, "Paused by user");
            });
        }
    }
    Ok(())
}

pub fn resume_gid(app_root: &Path, gid: &str) -> Result<(), String> {
    let resumed_hits = apply_manual_resume_in_queue(app_root, gid);
    if !resumed_hits.is_empty() {
        for (jid, active_gid, launch_snap) in resumed_hits {
            if !active_gid.is_empty() {
                let _ = rpc_call("aria2.unpause", json!([active_gid]));
            } else if let Some(mut snap) = launch_snap {
                let expected_rev = snap.revision;
                match launch_next_stream_window(app_root, &mut snap) {
                    Ok(true) => {
                        if let LaunchedWindowCommit::DiscardedOrphanGid(orphan_gid) =
                            commit_launched_window_delta(
                                app_root,
                                &snap.id,
                                expected_rev,
                                snap.active_gid.clone(),
                                snap.active_indices.clone(),
                                snap.last_error.clone(),
                            )
                        {
                            let _ = rpc_call("aria2.forceRemove", json!([orphan_gid]));
                            let _ = rpc_call("aria2.removeDownloadResult", json!([orphan_gid]));
                        }
                    }
                    Ok(false) => {
                        if !snap.last_error.is_empty() {
                            let _ = commit_coordinator_delta(
                                app_root,
                                CoordinatorJobDelta::RecordLaunchError {
                                    job_id: snap.id.clone(),
                                    expected_rev,
                                    error: snap.last_error.clone(),
                                },
                            );
                        }
                    }
                    Err(e) => {
                        let _ = commit_coordinator_delta(
                            app_root,
                            CoordinatorJobDelta::RecordLaunchError {
                                job_id: snap.id.clone(),
                                expected_rev,
                                error: e,
                            },
                        );
                    }
                }
            }
            crate::pipeline::update_job(app_root, &jid, |pj| {
                pj.status = "active".to_string();
                pj.push_event("info", "acquire", None, "Resumed by user");
            });
        }
        return Ok(());
    }
    let _ = rpc_call("aria2.unpause", json!([gid]))?;
    let pjobs = crate::pipeline::load_jobs(app_root);
    for pj in pjobs {
        if pj.gid == gid || pj.id == gid {
            crate::pipeline::update_job(app_root, &pj.id, |job| {
                job.status = "active".to_string();
                job.push_event("info", "acquire", None, "Resumed by user");
            });
        }
    }
    Ok(())
}

pub fn remove_gid(app_root: &Path, gid: &str, info_hash: &str) -> Result<(), String> {
    let _ = rpc_call("aria2.forceRemove", json!([gid]));
    let _ = rpc_call("aria2.removeDownloadResult", json!([gid]));
    // Atomically remove any matching episode-by-episode StreamBatchJob BEFORE slow RPC/FS cleanup
    // so concurrent coordinator ticks can never resurrect it!
    let removed_jobs = apply_manual_remove_in_queue(app_root, gid, info_hash);
    if !removed_jobs.is_empty() {
        for j in &removed_jobs {
            if !j.active_gid.is_empty() {
                let _ = rpc_call("aria2.forceRemove", json!([j.active_gid]));
                let _ = rpc_call("aria2.removeDownloadResult", json!([j.active_gid]));
            }
            let folder = PathBuf::from(&j.download_dir).join(&j.name);
            if folder.is_dir() {
                let _ = fs::remove_dir_all(&folder);
            } else if folder.is_file() {
                let _ = fs::remove_file(&folder);
            }
            let _ = fs::remove_file(PathBuf::from(&j.download_dir).join(format!("{}.aria2", j.name)));
            // Clean up orphaned .torrent metadata file
            let tf = torrent_file_path(app_root, &j.id);
            if tf.is_file() {
                let _ = fs::remove_file(&tf);
            }
            crate::pipeline::remove_job(app_root, &j.id);
        }
    }
    if !info_hash.is_empty() {
        let tf = torrent_file_path(app_root, info_hash);
        if tf.is_file() {
            let _ = fs::remove_file(&tf);
        }
        crate::pipeline::remove_job(app_root, info_hash);
    }
    // Remove any PipelineJob matched by gid
    if !gid.is_empty() {
        let pjobs = crate::pipeline::load_jobs(app_root);
        for pj in pjobs {
            if pj.gid == gid || pj.id == gid {
                crate::pipeline::remove_job(app_root, &pj.id);
            }
        }
    }
    remove_record(app_root, gid, info_hash);
    Ok(())
}

// ================= AUTOMATIC LIBRARY CATALOGUING =================

fn clean_series_slug(raw: &str) -> String {
    let parsed = crate::media_parser::parse_media_name(raw);
    if !parsed.canonical_slug.is_empty() {
        parsed.canonical_slug
    } else {
        "magnet-import".to_string()
    }
}

fn is_cataloguable_file(p: &Path) -> bool {
    crate::media_parser::is_cataloguable_path(p)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogueResult {
    pub series_id: String,
    pub linked_files: usize,
    #[serde(default)]
    pub job_id: String,
    #[serde(default)]
    pub placed_files: Vec<(String, PathBuf)>,
}

/// Resolves a torrent/media name to an existing series folder OR a canonical AniList root slug.
/// Checks exact slug, normalized `series_meta.json` (`title`, `romaji_title`, `jp_title`, `anilist_root_id`,
/// and `franchise_seasons`), NEVER blindly merging distinct shows via 4-char prefix matching!
pub fn resolve_series_id(media_root: &Path, raw_name: &str) -> String {
    let parsed = crate::media_parser::parse_media_name(raw_name);
    let base_slug = if !parsed.canonical_slug.is_empty() {
        parsed.canonical_slug.clone()
    } else {
        clean_series_slug(raw_name)
    };
    let norm = |s: &str| -> String {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(|c| c.to_lowercase())
            .collect()
    };

    let mut target_norms: Vec<String> = Vec::new();
    let base_n = norm(&base_slug);
    if !base_n.is_empty() {
        target_norms.push(base_n);
    }
    if !parsed.title.is_empty() {
        let tn = norm(&parsed.title);
        if !tn.is_empty() && !target_norms.contains(&tn) {
            target_norms.push(tn);
        }
    }
    for alt in &parsed.alt_titles {
        let an = norm(alt);
        if !an.is_empty() && !target_norms.contains(&an) {
            target_norms.push(an);
        }
    }

    let deleted = crate::library::load_deleted_anime(media_root);
    let aliases = crate::library::load_series_aliases(media_root);
    if let Some(mapped) = aliases.get(&base_slug) {
        if !deleted.contains(mapped) {
            return mapped.clone();
        }
    }

    // 1. Scan existing media/ folders for exact slug, exact normalized title/romaji/jp_title, or franchise match
    if let Ok(entries) = fs::read_dir(media_root) {
        for entry in entries.flatten() {
            if !entry.path().is_dir() {
                continue;
            }
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if name.starts_with('.') || deleted.contains(&name) {
                continue;
            }
            if name == base_slug {
                return name;
            }
            let cand_norm = norm(&name);
            let cand_stripped = norm(&crate::media_parser::parse_media_name(&name.replace('-', " ")).canonical_slug);
            if target_norms.iter().any(|tn| tn.len() >= 3 && (tn == &cand_norm || (!cand_stripped.is_empty() && tn == &cand_stripped))) {
                return name;
            }
            if let Ok(meta_raw) = fs::read_to_string(entry.path().join("series_meta.json")) {
                if let Ok(meta) = serde_json::from_str::<crate::kitsunekko::CachedSeriesMeta>(&meta_raw) {
                    let mut meta_titles: Vec<&str> = vec![
                        meta.title.as_str(),
                        meta.romaji_title.as_str(),
                        meta.jp_title.as_str(),
                    ];
                    for fe in &meta.franchise_seasons {
                        meta_titles.push(fe.title_en.as_str());
                        meta_titles.push(fe.title_romaji.as_str());
                        meta_titles.push(fe.title_native.as_str());
                    }
                    for mt in meta_titles {
                        let mn = norm(mt);
                        if mn.len() >= 3 && target_norms.iter().any(|tn| tn == &mn) {
                            return name;
                        }
                    }
                }
            }
        }
    }

    // 2. Consult Unified Japanese Media DB (TVMaze Live-Action, AniList Anime, IMDb Movies)
    //    with strict title verification so e.g. `Alice in Borderland` NEVER gets hijacked as `Alice in Wonderland`!
    let query_title = if !parsed.title.is_empty() {
        parsed.title.as_str()
    } else {
        raw_name
    };
    if let Some(canon) = crate::media_db::resolve_unified_media_identity(query_title, &parsed.alt_titles) {
        if let Ok(entries) = fs::read_dir(media_root) {
            for entry in entries.flatten() {
                if !entry.path().is_dir() {
                    continue;
                }
                let Ok(name) = entry.file_name().into_string() else { continue };
                if name.starts_with('.') || deleted.contains(&name) {
                    continue;
                }
                if name == canon.canonical_slug {
                    return name;
                }
                if let Ok(meta_raw) = fs::read_to_string(entry.path().join("series_meta.json")) {
                    if let Ok(meta) = serde_json::from_str::<crate::kitsunekko::CachedSeriesMeta>(&meta_raw) {
                        if canon.anilist_root_id > 0 && meta.anilist_root_id == canon.anilist_root_id {
                            return name;
                        }
                        if canon.tvmaze_id > 0 && meta.tvmaze_id == canon.tvmaze_id {
                            return name;
                        }
                        if !canon.imdb_id.is_empty() && meta.imdb_id == canon.imdb_id {
                            return name;
                        }
                        let c_en = norm(&canon.title_en);
                        let c_rom = norm(&canon.title_romaji);
                        let m_t = norm(&meta.title);
                        let m_r = norm(&meta.romaji_title);
                        if (!c_en.is_empty() && (c_en == m_t || c_en == m_r))
                            || (!c_rom.is_empty() && (c_rom == m_t || c_rom == m_r))
                        {
                            return name;
                        }
                    }
                }
            }
        }
        if !canon.canonical_slug.is_empty() && !canon.canonical_slug.starts_with("jp-") {
            return canon.canonical_slug;
        }
    }

    base_slug
}

pub fn catalogue_gid(
    app_root: &Path,
    media_root: &Path,
    gid: &str,
) -> Result<CatalogueResult, String> {
    let v = rpc_call("aria2.tellStatus", json!([gid]))?;
    let info_hash = v
        .get("infoHash")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_lowercase();
    let bt_name = v
        .pointer("/bittorrent/info/name")
        .and_then(|x| x.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let dl_dir_str = v.get("dir").and_then(|x| x.as_str()).unwrap_or("");
    let files_arr = v
        .get("files")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();

    let mut media_paths: Vec<PathBuf> = Vec::new();
    for f in &files_arr {
        if let Some(p_str) = f.get("path").and_then(|x| x.as_str()) {
            let p = PathBuf::from(p_str);
            if p.is_file() && is_cataloguable_file(&p) {
                media_paths.push(p);
            }
        }
    }
    if media_paths.is_empty() {
        return Err("No playable audio/video/subtitle files found in completed download".into());
    }

    let raw_name = bt_name
        .clone()
        .or_else(|| {
            media_paths[0]
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
        })
        .unwrap_or_else(|| "magnet-import".to_string());

    let explicit_target = load_index(app_root)
        .into_iter()
        .find(|r| {
            (!gid.is_empty() && r.gid == gid)
                || (!info_hash.is_empty() && r.info_hash.eq_ignore_ascii_case(&info_hash))
        })
        .map(|r| r.target_series_id)
        .filter(|s| !s.trim().is_empty());

    let series_id = if let Some(target) = explicit_target {
        resolve_series_id(media_root, &target)
    } else {
        resolve_series_id(media_root, &raw_name)
    };
    crate::library::unmark_anime_deleted(media_root, &series_id);
    let dest_dir = media_root.join(&series_id);
    fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("Failed creating series folder {}: {}", dest_dir.display(), e))?;

    let mut linked_files = 0usize;
    let mut placed_files = Vec::new();
    let mut place_errors = Vec::new();
    let dl_dir_path = Path::new(dl_dir_str);

    for src in &media_paths {
        // Compute relative path inside torrent (NEVER inspecting host OS parent dirs!)
        // CRITICAL: For single-file torrents (e.g. a movie `.mkv`), `bt_name == filename`,
        // so `r.strip_prefix(root_nm)` returns `Ok("")`! Only strip `root_nm` when it is an
        // actual enclosing directory (i.e. remainder is non-empty).
        let rel_path = src
            .strip_prefix(dl_dir_path)
            .ok()
            .and_then(|r| {
                if let Some(ref root_nm) = bt_name {
                    match r.strip_prefix(root_nm) {
                        Ok(rest) if !rest.as_os_str().is_empty() => Some(rest),
                        _ => Some(r),
                    }
                } else {
                    Some(r)
                }
            })
            .map(|r| r.to_string_lossy().replace('\\', "/"))
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                src.file_name()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default()
            });

        let parsed = crate::media_parser::parse_media_path(bt_name.as_deref(), &rel_path);
        if parsed.skip_by_default {
            continue;
        }
        let mut final_name = build_catalog_filename(bt_name.as_deref(), &rel_path);
        if final_name.trim().is_empty() {
            final_name = src
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
        }
        if final_name.trim().is_empty() {
            continue;
        }
        let dst = dest_dir.join(&final_name);
        if dst.is_file() {
            linked_files += 1;
            placed_files.push((final_name, dst));
            continue;
        }
        match fs::hard_link(src, &dst).or_else(|_| fs::copy(src, &dst).map(|_| ())) {
            Ok(()) => {
                linked_files += 1;
                placed_files.push((final_name, dst));
            }
            Err(e) => {
                place_errors.push(format!("Failed linking {}: {}", final_name, e));
            }
        }
    }

    if linked_files == 0 {
        return Err(if !place_errors.is_empty() {
            place_errors.join("; ")
        } else {
            "No eligible episode/audio files remained after filtering extras".into()
        });
    }

    let job_id = if !info_hash.is_empty() {
        info_hash.clone()
    } else {
        gid.to_string()
    };

    // Upsert/update PipelineJob so 1-2 ep torrents have identical Liquid Glass visibility!
    let mut pj = crate::pipeline::load_jobs(app_root)
        .into_iter()
        .find(|j| j.id.eq_ignore_ascii_case(&job_id))
        .unwrap_or_else(|| crate::pipeline::PipelineJob::new(job_id.clone(), "torrent", &raw_name, &series_id));
    pj.raw_name = raw_name.clone();
    pj.parsed_series = crate::media_parser::parse_media_name(&raw_name);
    pj.resolved_series_id = series_id.clone();
    pj.total_bytes = parse_u64_field(&v, "totalLength");
    pj.completed_bytes = pj.total_bytes;
    pj.set_stage("acquire", "done", format!("{} file(s) acquired & staged", linked_files), None);
    pj.items = placed_files
        .iter()
        .enumerate()
        .map(|(i, (fname, dst))| {
            let p = crate::media_parser::parse_media_path(bt_name.as_deref(), fname);
            let eid = p.stable_episode_id(fname);
            let sz = fs::metadata(dst).map(|m| m.len()).unwrap_or(0);
            crate::pipeline::JobItem {
                item_id: format!("file-{}", i),
                aria2_idx: None,
                rel_path: fname.clone(),
                final_name: fname.clone(),
                file_size: sz,
                media_kind: p.media_kind,
                skip_by_default: false,
                included: true,
                parsed: p,
                episode_id: eid,
                acquire: crate::pipeline::ItemStageCell::done("Downloaded"),
                verify: crate::pipeline::ItemStageCell::pending(),
                subtitles: crate::pipeline::ItemStageCell::pending(),
                sync: crate::pipeline::ItemStageCell::pending(),
                tokenize: crate::pipeline::ItemStageCell::pending(),
                prep: crate::pipeline::ItemStageCell::pending(),
                offload: crate::pipeline::ItemStageCell::pending(),
                ..Default::default()
            }
        })
        .collect();
    pj.push_event(
        "info",
        "acquire",
        None,
        format!("Catalogued {} file(s) -> media/{}/", linked_files, series_id),
    );
    crate::pipeline::upsert_job(app_root, pj);

    // Mark record as catalogued
    let mut list = load_index(app_root);
    let mut updated = false;
    for r in &mut list {
        if (!gid.is_empty() && r.gid == gid)
            || (!info_hash.is_empty() && r.info_hash.eq_ignore_ascii_case(&info_hash))
        {
            r.catalogued = true;
            r.catalog_series_id = series_id.clone();
            if r.name.is_empty() {
                r.name = raw_name.clone();
            }
            updated = true;
        }
    }
    if !updated {
        list.insert(
            0,
            SavedSeedRecord {
                gid: gid.to_string(),
                info_hash: info_hash.clone(),
                name: raw_name.clone(),
                magnet: if !info_hash.is_empty() {
                    build_magnet(&info_hash, &raw_name)
                } else {
                    String::new()
                },
                source_path: dest_dir.to_string_lossy().to_string(),
                total_bytes: parse_u64_field(&v, "totalLength"),
                created_at: now_unix_secs(),
                catalogued: true,
                catalog_series_id: series_id.clone(),
                target_series_id: String::new(),
            },
        );
    }
    save_index(app_root, &list);

    Ok(CatalogueResult {
        series_id,
        linked_files,
        job_id,
        placed_files,
    })
}

/// Syncs live aria2 transfer metrics (download/upload speeds, peers, seeders, byte progress, stall warnings)
/// into `data/seeder/jobs.json` in a SINGLE batched dirty-checked write so idle polls do ZERO disk I/O!
pub fn sync_live_status_to_jobs(app_root: &Path, st: &SeederStatus) {
    if st.items.is_empty() {
        return;
    }
    let now = now_unix_secs();
    let queue = load_stream_queue(app_root);
    let mut q_by_id: HashMap<String, &StreamBatchJob> = HashMap::new();
    let mut q_by_gid: HashMap<String, &StreamBatchJob> = HashMap::new();
    for q in &queue {
        q_by_id.insert(q.id.to_lowercase(), q);
        if !q.active_gid.is_empty() {
            q_by_gid.insert(q.active_gid.clone(), q);
        }
    }
    crate::pipeline::mutate_jobs_if_dirty(app_root, |jobs| {
        let mut dirty = false;
        for it in &st.items {
            let jid = if let Some(sq) = q_by_gid.get(&it.gid) {
                sq.id.to_lowercase()
            } else if !it.info_hash.is_empty() {
                it.info_hash.to_lowercase()
            } else {
                it.gid.clone()
            };
            if jid.is_empty() {
                continue;
            }
            let Some(pj) = jobs.iter_mut().find(|j| j.id.eq_ignore_ascii_case(&jid)) else {
                continue;
            };
            pj.ensure_stages();
            let before_sig = (
                pj.gid.clone(),
                pj.completed_bytes,
                pj.uploaded_bytes,
                pj.download_speed,
                pj.upload_speed,
                pj.connections,
                pj.num_seeders,
                pj.status.clone(),
                pj.window_done,
                pj.window_total,
            );
            pj.gid = it.gid.clone();
            if !it.magnet.is_empty() {
                pj.magnet = it.magnet.clone();
            }
            pj.has_torrent = it.has_torrent;
            if it.total_bytes > 0 {
                pj.total_bytes = it.total_bytes;
            }
            pj.completed_bytes = it.completed_bytes;
            pj.uploaded_bytes = it.uploaded_bytes;
            pj.download_speed = it.download_speed;
            pj.upload_speed = it.upload_speed;
            pj.connections = it.connections;
            pj.num_seeders = it.num_seeders;

            if let Some(sq) = q_by_id.get(&jid) {
                let done_eps = sq.files.iter().filter(|f| f.status == "offloaded").count();
                let active_total = sq.files.iter().filter(|f| f.status != "skipped").count();
                pj.window_done = done_eps;
                pj.window_total = active_total;
                if sq.paused {
                    pj.status = "paused".into();
                } else if pj.status == "paused" {
                    pj.status = "active".into();
                }
                if sq.active_gid.is_empty() && !sq.paused && done_eps < active_total {
                    let acq_done = pj
                        .stages
                        .iter()
                        .find(|s| s.key == "acquire")
                        .map(|s| s.status == "done")
                        .unwrap_or(false);
                    if !acq_done {
                        pj.set_stage("acquire", "running", format!("Window {}/{} acquired · processing pipeline", done_eps, active_total), None);
                    }
                } else if !sq.active_gid.is_empty() {
                    if it.download_speed == 0 && it.connections == 0 && it.status == "active" {
                        if pj.stalled_since == 0 {
                            pj.stalled_since = now;
                        }
                        let wait_s = now.saturating_sub(pj.stalled_since);
                        let msg = if wait_s >= 45 {
                            format!("Stalled ({}s with 0 peers) · searching DHT & trackers", wait_s)
                        } else {
                            format!("Window {}/{} · searching DHT & trackers…", done_eps, active_total)
                        };
                        pj.set_stage("acquire", if wait_s >= 45 { "warning" } else { "running" }, msg, None);
                    } else {
                        pj.stalled_since = 0;
                        let pct = if it.total_bytes > 0 {
                            ((it.completed_bytes as f64 / it.total_bytes as f64) * 100.0).min(100.0)
                        } else {
                            0.0
                        };
                        pj.set_stage(
                            "acquire",
                            "running",
                            format!("Window {}/{} · {:.1}% · {} peers", done_eps, active_total, pct, it.connections),
                            None,
                        );
                    }
                }
            } else if it.status == "active" {
                if it.download_speed == 0 && it.connections == 0 {
                    if pj.stalled_since == 0 {
                        pj.stalled_since = now;
                    }
                    let wait_s = now.saturating_sub(pj.stalled_since);
                    let lbl = if it.total_bytes == 0 {
                        format!("Fetching magnet metadata via DHT… ({}s)", wait_s)
                    } else if wait_s >= 45 {
                        format!("Stalled ({}s with 0 peers) · searching trackers", wait_s)
                    } else {
                        "Connecting to peers…".into()
                    };
                    pj.set_stage("acquire", if wait_s >= 45 { "warning" } else { "running" }, lbl, None);
                } else {
                    pj.stalled_since = 0;
                    let pct = if it.total_bytes > 0 {
                        ((it.completed_bytes as f64 / it.total_bytes as f64) * 100.0).min(100.0)
                    } else {
                        0.0
                    };
                    pj.set_stage("acquire", "running", format!("Downloading {:.1}% · {} peers", pct, it.connections), None);
                }
            }
            let after_sig = (
                pj.gid.clone(),
                pj.completed_bytes,
                pj.uploaded_bytes,
                pj.download_speed,
                pj.upload_speed,
                pj.connections,
                pj.num_seeders,
                pj.status.clone(),
                pj.window_done,
                pj.window_total,
            );
            if after_sig != before_sig {
                pj.updated_at = now;
                dirty = true;
            }
        }
        (dirty, ())
    });
}

/// Automatically catalogues any completed direct (1-2 ep) magnet/torrent download into `media/<series>/`.
/// Guarded by a mutex so concurrent callers NEVER race!
static AUTO_CAT_LOCK: std::sync::OnceLock<std::sync::Mutex<()>> = std::sync::OnceLock::new();

pub fn auto_catalogue_completed_detailed(app_root: &Path, media_root: &Path) -> Vec<CatalogueResult> {
    let _g = AUTO_CAT_LOCK.get_or_init(|| std::sync::Mutex::new(())).lock().unwrap();
    let st = get_status(app_root);
    if !st.daemon_running {
        return Vec::new();
    }
    sync_live_status_to_jobs(app_root, &st);
    let active_stream_ids: std::collections::HashSet<String> = load_stream_queue(app_root)
        .into_iter()
        .map(|j| j.id.to_lowercase())
        .collect();
    let mut newly = Vec::new();
    let media_prefix = media_root.to_string_lossy().to_string();
    for it in st.items {
        // NEVER race with an active StreamBatchJob on its final window!
        if !it.info_hash.is_empty() && active_stream_ids.contains(&it.info_hash.to_lowercase()) {
            continue;
        }
        let is_done = (it.status == "seeding" || it.status == "complete")
            && it.total_bytes > 0
            && it.completed_bytes >= it.total_bytes;
        if !is_done || it.catalogued || it.dir.starts_with(&media_prefix) {
            continue;
        }
        match catalogue_gid(app_root, media_root, &it.gid) {
            Ok(res) if res.linked_files > 0 => {
                newly.push(res);
            }
            Ok(_) => {}
            Err(e) => {
                let jid = if !it.info_hash.is_empty() { it.info_hash.clone() } else { it.gid.clone() };
                crate::pipeline::update_job(app_root, &jid, |pj| {
                    pj.set_stage("acquire", "failed", "Catalogue failed", Some(e.clone()));
                    pj.push_event("error", "acquire", None, format!("catalogue_gid error: {}", e));
                    pj.recompute_overall_status();
                });
            }
        }
    }
    newly
}

/// After a catalogued series's videos are 100% verified offloaded to Cloudflare R2,
/// removes the completed aria2c task and deletes the duplicate hardlinked folder/files
/// in `data/seeder/downloads/` so Mac disk space is actually reclaimed!
pub fn cleanup_offloaded_torrent(app_root: &Path, series_id: &str) -> usize {
    // Never wipe an active episode-by-episode streaming batch while pending episodes remain!
    if load_stream_queue(app_root).iter().any(|j| j.series_id == series_id) {
        return 0;
    }
    let dl_dir = app_root.join("data").join("seeder").join("downloads");
    let mut list = load_index(app_root);
    let mut cleaned = 0usize;
    let mut changed = false;

    for rec in &mut list {
        if !rec.catalogued || rec.catalog_series_id != series_id {
            continue;
        }
        if !rec.gid.is_empty() {
            let _ = rpc_call("aria2.forceRemove", json!([rec.gid]));
            let _ = rpc_call("aria2.removeDownloadResult", json!([rec.gid]));
        }
        if !rec.name.is_empty() {
            let target = dl_dir.join(&rec.name);
            if target.is_dir() {
                if fs::remove_dir_all(&target).is_ok() {
                    cleaned += 1;
                }
            } else if target.is_file() {
                if fs::remove_file(&target).is_ok() {
                    cleaned += 1;
                }
            }
            let ctrl = dl_dir.join(format!("{}.aria2", rec.name));
            if ctrl.exists() {
                let _ = fs::remove_file(&ctrl);
            }
        }
        if !rec.gid.is_empty() {
            rec.gid.clear();
            changed = true;
        }
    }
    if changed {
        save_index(app_root, &list);
        let _ = rpc_call("aria2.saveSession", json!([]));
    }
    cleaned
}

#[derive(Debug, Clone)]
pub struct HealQueueOutcome {
    pub queued_jobs: Vec<String>,
    pub matched_files: Vec<(String, String, usize)>, // (final_name, info_hash, aria2_idx)
    pub unmatched_files: Vec<String>,
}

/// Autonomous single-episode self-healer:
/// Scans stored `.torrent` files in `data/seeder/` to locate exact 1-based `aria2_idx` entries
/// matching each corrupt/zeroed R2 filename, then queues surgical `select-file` re-downloads
/// through the existing streaming batch + 4-stage verification/R2-overwrite pipeline!
pub fn queue_single_file_heal_from_stored_torrents(
    app_root: &Path,
    media_root: &Path,
    series_id: &str,
    corrupt_filenames: &[String],
) -> Result<HealQueueOutcome, String> {
    let mut out = HealQueueOutcome {
        queued_jobs: Vec::new(),
        matched_files: Vec::new(),
        unmatched_files: Vec::new(),
    };
    if corrupt_filenames.is_empty() {
        return Ok(out);
    }

    let sdir = seeder_dir(app_root);
    let Ok(rd) = fs::read_dir(&sdir) else {
        out.unmatched_files = corrupt_filenames.to_vec();
        return Ok(out);
    };

    // Prioritize torrents already associated with this series_id in index.json
    let preferred_hashes: std::collections::HashSet<String> = load_index(app_root)
        .into_iter()
        .filter(|r| r.catalog_series_id == series_id || r.target_series_id == series_id)
        .map(|r| r.info_hash.to_ascii_lowercase())
        .collect();

    let mut torrent_paths: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("torrent"))
                    .unwrap_or(false)
        })
        .collect();
    torrent_paths.sort_by_key(|p| {
        let stem = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if preferred_hashes.contains(&stem) { 0u8 } else { 1u8 }
    });

    // Map info_hash -> (torrent_path, ParsedTorrentMeta, Vec<(aria2_idx, rel, final_name, len)>)
    let mut by_torrent: std::collections::BTreeMap<
        String,
        (PathBuf, ParsedTorrentMeta, Vec<(usize, String, String, u64)>),
    > = std::collections::BTreeMap::new();

    // Parse all candidate torrents once
    let mut parsed_torrents: Vec<(PathBuf, ParsedTorrentMeta)> = Vec::new();
    for tp in torrent_paths {
        if let Ok(bytes) = fs::read(&tp) {
            if let Some(meta) = parse_torrent_meta(&bytes) {
                parsed_torrents.push((tp, meta));
            }
        }
    }

    for target_fname in corrupt_filenames {
        let target_lc = target_fname.trim().to_ascii_lowercase();
        let target_base = Path::new(target_fname)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(target_fname)
            .to_ascii_lowercase();
        // Strip leading "s01 - " prefix that catalog naming sometimes prepends
        let stripped_target = if target_base.len() > 6
            && target_base.starts_with('s')
            && target_base.as_bytes().get(3..6) == Some(b" - ")
        {
            target_base[6..].to_string()
        } else {
            target_base.clone()
        };

        let mut found: Option<(PathBuf, usize, String, u64, String, String)> = None;
        for (tp, meta) in &parsed_torrents {
            for (idx, rel, len) in &meta.files {
                if !is_playable_video_or_audio(Path::new(rel)) {
                    continue;
                }
                let built = build_catalog_filename(Some(&meta.name), rel).to_ascii_lowercase();
                let rel_base = Path::new(rel)
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(rel)
                    .to_ascii_lowercase();
                if built == target_lc || rel_base == target_base || rel_base == stripped_target {
                    found = Some((
                        tp.clone(),
                        *idx,
                        rel.clone(),
                        *len,
                        meta.info_hash.clone(),
                        meta.name.clone(),
                    ));
                    break;
                }
            }
            if found.is_some() {
                break;
            }
        }

        if let Some((tp, idx, rel, len, ih, _tname)) = found {
            out.matched_files
                .push((target_fname.clone(), ih.clone(), idx));
            let entry = by_torrent.entry(ih.clone()).or_insert_with(|| {
                let bytes = fs::read(&tp).unwrap_or_default();
                let meta = parse_torrent_meta(&bytes).unwrap();
                (tp, meta, Vec::new())
            });
            if !entry.2.iter().any(|x| x.0 == idx) {
                entry.2.push((idx, rel, target_fname.clone(), len));
            }
        } else {
            out.unmatched_files.push(target_fname.clone());
        }
    }

    if by_torrent.is_empty() {
        return Ok(out);
    }

    // Ensure aria2c daemon is running before launching surgical single-episode heal windows!
    ensure_daemon(app_root)?;
    let dl_dir = app_root.join("data").join("seeder").join("downloads");
    let _ = fs::create_dir_all(&dl_dir);
    crate::library::unmark_anime_deleted(media_root, series_id);

    let existing_q = load_stream_queue(app_root);

    for (ih, (tpath, meta, matched)) in by_torrent {
        let short_ih = &ih[..ih.len().min(8)];
        let heal_job_id = format!("heal-{}-{}", series_id, short_ih);
        // Never double-queue if this exact heal job is already active in stream_queue.json!
        if existing_q
            .iter()
            .any(|j| j.id.eq_ignore_ascii_case(&heal_job_id))
        {
            out.queued_jobs.push(heal_job_id);
            continue;
        }

        let total_bytes: u64 = matched.iter().map(|x| x.3).sum();
        let mut entries = Vec::new();
        let mut job_items = Vec::new();
        for (idx, rel, final_name, len) in &matched {
            let parsed = crate::media_parser::parse_media_path(Some(&meta.name), rel);
            let ep_id = parsed.stable_episode_id(final_name);
            entries.push(StreamFileEntry {
                aria2_idx: *idx,
                rel_path: rel.clone(),
                final_name: final_name.clone(),
                length: *len,
                status: "pending".to_string(),
            });
            job_items.push(crate::pipeline::JobItem {
                item_id: format!("idx-{}", idx),
                aria2_idx: Some(*idx),
                rel_path: rel.clone(),
                final_name: final_name.clone(),
                file_size: *len,
                media_kind: parsed.media_kind,
                skip_by_default: false,
                included: true,
                parsed,
                episode_id: ep_id,
                acquire: crate::pipeline::ItemStageCell::pending(),
                verify: crate::pipeline::ItemStageCell::pending(),
                subtitles: crate::pipeline::ItemStageCell::pending(),
                sync: crate::pipeline::ItemStageCell::pending(),
                tokenize: crate::pipeline::ItemStageCell::pending(),
                prep: crate::pipeline::ItemStageCell::pending(),
                offload: crate::pipeline::ItemStageCell::pending(),
                ..Default::default()
            });
        }

        let mut sjob = StreamBatchJob {
            id: heal_job_id.clone(),
            name: meta.name.clone(),
            torrent_path: tpath.to_string_lossy().to_string(),
            download_dir: dl_dir.to_string_lossy().to_string(),
            series_id: series_id.to_string(),
            target_series_id: series_id.to_string(),
            total_bytes,
            files: entries,
            active_gid: String::new(),
            active_indices: Vec::new(),
            paused: false,
            user_paused: false,
            auto_retries: 0,
            last_error: String::new(),
            subs_matched_once: false,
            revision: 1,
            created_at: now_unix_secs(),
        };

        if let Err(e) = launch_next_stream_window(app_root, &mut sjob) {
            sjob.last_error = format!("Auto-heal launch error: {}", e);
        }

        if !insert_stream_job_if_absent(app_root, sjob.clone()) {
            if !sjob.active_gid.is_empty() {
                let _ = rpc_call("aria2.forceRemove", json!([sjob.active_gid]));
                let _ = rpc_call("aria2.removeDownloadResult", json!([sjob.active_gid]));
            }
            out.queued_jobs.push(heal_job_id);
            continue;
        }

        // Track transparently as a CLI PipelineJob!
        let mut pjob = crate::pipeline::PipelineJob::new(
            heal_job_id.clone(),
            "torrent",
            &format!("Auto-Heal ({} ep): {}", matched.len(), meta.name),
            series_id,
        );
        pjob.gid = sjob.active_gid.clone();
        pjob.magnet = build_magnet(&ih, &meta.name);
        pjob.has_torrent = true;
        pjob.total_bytes = total_bytes;
        pjob.window_total = matched.len();
        pjob.items = job_items;
        let idx_list: String = matched
            .iter()
            .map(|x| x.0.to_string())
            .collect::<Vec<_>>()
            .join(",");
        let names_list: String = matched
            .iter()
            .map(|x| x.2.clone())
            .collect::<Vec<_>>()
            .join(", ");
        pjob.set_stage(
            "acquire",
            if sjob.last_error.is_empty() { "running" } else { "warning" },
            format!(
                "Auto-healing {} corrupt R2 ep(s) via stored .torrent (select-file={})",
                matched.len(),
                idx_list
            ),
            if sjob.last_error.is_empty() {
                None
            } else {
                Some(sjob.last_error.clone())
            },
        );
        pjob.push_event(
            "info",
            "acquire",
            None,
            format!(
                "Auto-heal started from stored .torrent ({}…): re-downloading {}",
                short_ih, names_list
            ),
        );
        crate::pipeline::upsert_job(app_root, pjob);
        out.queued_jobs.push(heal_job_id);
    }

    Ok(out)
}

#[cfg(test)]
mod storage_budget_tests {
    use super::*;

    const GIB: u64 = 1024 * 1024 * 1024;

    #[test]
    fn pauses_below_critical_floor() {
        let p = compute_storage_budget(3 * GIB, 0);
        assert!(p.pause_required);
        assert_eq!(p.window_budget_bytes, 0);
        assert_eq!(p.full_seq_max_bytes, 0);
    }

    #[test]
    fn tight_disk_uses_lean_trickle_window() {
        let p = compute_storage_budget(8 * GIB, 0);
        assert!(!p.pause_required);
        assert_eq!(p.reserve_bytes, 6 * GIB);
        assert_eq!(p.usable_bytes, 2 * GIB);
        assert_eq!(p.window_budget_bytes, 1 * GIB);
        assert_eq!(p.full_seq_max_bytes, 1 * GIB);
    }

    #[test]
    fn medium_and_spacious_disks_scale_smoothly() {
        let p40 = compute_storage_budget(40 * GIB, 0);
        assert!(!p40.pause_required);
        assert!(p40.window_budget_bytes >= 13 * GIB && p40.window_budget_bytes <= 14 * GIB);
        assert!(p40.full_seq_max_bytes >= 16 * GIB && p40.full_seq_max_bytes <= 17 * GIB);

        let p83 = compute_storage_budget(83 * GIB, 0);
        assert_eq!(p83.window_budget_bytes, 24 * GIB);
        assert_eq!(p83.full_seq_max_bytes, 32 * GIB);
        assert!(p83.reserve_bytes >= 13 * GIB && p83.reserve_bytes <= 14 * GIB);

        let p140 = compute_storage_budget(140 * GIB, 0);
        assert_eq!(p140.reserve_bytes, 20 * GIB);
        assert_eq!(p140.window_budget_bytes, 24 * GIB);
        assert_eq!(p140.full_seq_max_bytes, 32 * GIB);
    }

    #[test]
    fn concurrent_committed_bytes_shrink_next_window() {
        // 30 GiB free, but another torrent already committed 18 GiB -> 12 GiB effective free
        let p = compute_storage_budget(30 * GIB, 18 * GIB);
        assert!(!p.pause_required);
        assert_eq!(p.effective_free_bytes, 12 * GIB);
        assert_eq!(p.reserve_bytes, 6 * GIB);
        assert_eq!(p.usable_bytes, 6 * GIB);
        assert!(p.window_budget_bytes >= 2 * GIB && p.window_budget_bytes <= 3 * GIB);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    static SEEDER_TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    fn make_temp_app_root(tag: &str) -> PathBuf {
        let seq = SEEDER_TEST_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "sango_seeder_test_{}_{}_{}",
            tag,
            std::process::id(),
            seq
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("data").join("seeder").join("downloads")).unwrap();
        fs::create_dir_all(dir.join("media")).unwrap();
        dir
    }

    fn mk_stream_job(app_root: &Path, id: &str, name: &str, series_id: &str, files: Vec<StreamFileEntry>) -> StreamBatchJob {
        let dl_dir = seeder_dir(app_root).join("downloads");
        let total_bytes = files.iter().map(|f| f.length).sum();
        StreamBatchJob {
            id: id.to_string(),
            name: name.to_string(),
            torrent_path: seeder_dir(app_root).join(format!("{}.torrent", id)).to_string_lossy().to_string(),
            download_dir: dl_dir.to_string_lossy().to_string(),
            series_id: series_id.to_string(),
            target_series_id: series_id.to_string(),
            total_bytes,
            files,
            active_gid: String::new(),
            active_indices: Vec::new(),
            paused: false,
            user_paused: false,
            auto_retries: 0,
            last_error: String::new(),
            subs_matched_once: false,
            revision: 1,
            created_at: now_unix_secs(),
        }
    }

    #[test]
    fn sg005_failed_replacement_preserves_existing_episode_byte_identical() {
        let root = make_temp_app_root("sg005");
        let series_dir = root.join("media").join("test-show");
        let src_dir = root.join("data").join("seeder").join("downloads").join("Show");
        fs::create_dir_all(&series_dir).unwrap();
        fs::create_dir_all(&src_dir).unwrap();

        // Playable original MKV bytes (EBML magic header + payload)
        let orig_bytes: Vec<u8> = b"\x1A\x45\xDF\xA3ORIGINAL_PLAYABLE_EPISODE_PAYLOAD_1234567890".to_vec();
        let new_bytes: Vec<u8> = b"\x1A\x45\xDF\xA3REPLACEMENT_EPISODE_PAYLOAD_ABCDEFGHIJKL".to_vec();

        let dst = series_dir.join("ep01.mkv");
        let src = src_dir.join("ep01.mkv");
        fs::write(&dst, &orig_bytes).unwrap();
        fs::write(&src, &new_bytes).unwrap();

        // 1) Inject error BEFORE copy (hard_link fails + copy fails immediately)
        let res_before = atomic_place_media_file_with(
            &src,
            &dst,
            |_, _| Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "EXDEV")),
            |_, _| Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "injected before copy")),
        );
        assert!(res_before.is_err());
        assert_eq!(fs::read(&dst).unwrap(), orig_bytes, "original episode must remain byte-identical on pre-copy failure");

        // 2) Inject error DURING copy after writing partial/corrupt bytes to sibling stage
        let res_during = atomic_place_media_file_with(
            &src,
            &dst,
            |_, _| Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "EXDEV")),
            |_, stage| {
                fs::write(stage, b"PARTIAL_CORRUPT_BYTES")?;
                Err(std::io::Error::new(std::io::ErrorKind::BrokenPipe, "injected mid-copy failure"))
            },
        );
        assert!(res_during.is_err());
        assert_eq!(fs::read(&dst).unwrap(), orig_bytes, "original episode must remain byte-identical on mid-copy failure");

        // 3) Copy claims Ok(()) but wrote truncated/wrong bytes -> verification must reject and preserve original!
        let res_corrupt = atomic_place_media_file_with(
            &src,
            &dst,
            |_, _| Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "EXDEV")),
            |_, stage| {
                fs::write(stage, b"SHORT_BAD_DATA")?;
                Ok(())
            },
        );
        assert!(res_corrupt.is_err());
        assert_eq!(fs::read(&dst).unwrap(), orig_bytes, "original episode must survive corrupt stage verification");

        // Ensure zero lingering staging temp files remain after failures.
        let stage_leftovers: Vec<_> = fs::read_dir(&series_dir)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().contains(".sango_stage."))
            .collect();
        assert!(stage_leftovers.is_empty(), "all failed staging files must be cleaned up");

        // 4) Successful fallback copy atomically replaces destination with verified bytes!
        let res_ok = atomic_place_media_file_with(
            &src,
            &dst,
            |_, _| Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "EXDEV")),
            |s, stage| {
                fs::copy(s, stage)?;
                Ok(())
            },
        );
        assert!(res_ok.is_ok());
        assert_eq!(fs::read(&dst).unwrap(), new_bytes);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sg004_partial_copy_window_keeps_failed_file_recoverable_and_retries_once() {
        let root = make_temp_app_root("sg004");
        let media_root = root.join("media");
        let dest_dir = media_root.join("sg004-show");
        fs::create_dir_all(&dest_dir).unwrap();

        let dl_folder = seeder_dir(&root).join("downloads").join("SG004Show");
        fs::create_dir_all(&dl_folder).unwrap();
        let bytes_a = vec![b'A'; 8192];
        let bytes_b = vec![b'B'; 8192];
        let src_a = dl_folder.join("ep01.mkv");
        let src_b = dl_folder.join("ep02.mkv");
        fs::write(&src_a, &bytes_a).unwrap();
        fs::write(&src_b, &bytes_b).unwrap();

        let mut job = mk_stream_job(
            &root,
            "sg004batch000000000000000000000000000001",
            "SG004Show",
            "sg004-show",
            vec![
                StreamFileEntry {
                    aria2_idx: 1,
                    rel_path: "ep01.mkv".into(),
                    final_name: "ep01.mkv".into(),
                    length: bytes_a.len() as u64,
                    status: "downloading".into(),
                },
                StreamFileEntry {
                    aria2_idx: 2,
                    rel_path: "ep02.mkv".into(),
                    final_name: "ep02.mkv".into(),
                    length: bytes_b.len() as u64,
                    status: "downloading".into(),
                },
            ],
        );
        job.active_gid = "gid-win-1".into();
        job.active_indices = vec![1, 2];
        upsert_stream_job_in_queue(&root, job.clone());

        let pjob = crate::pipeline::PipelineJob::new(
            job.id.clone(),
            "torrent",
            "SG004Show",
            "sg004-show",
        );
        crate::pipeline::upsert_job(&root, pjob);

        // Pass 1 (final 2-file window): A copies cleanly, B copy fails!
        let mut b_place_attempts = 0usize;
        let mut a_place_attempts = 0usize;
        let placement1 = place_window_files_with(&job, &dest_dir, &[], |src, dst| {
            let fname = dst.file_name().unwrap().to_string_lossy();
            if fname == "ep02.mkv" {
                b_place_attempts += 1;
                return Err(std::io::Error::new(std::io::ErrorKind::Other, "injected copy failure for B"));
            }
            a_place_attempts += 1;
            atomic_place_media_file(src, dst)
        });

        assert_eq!(a_place_attempts, 1);
        assert_eq!(b_place_attempts, 1);
        assert_eq!(placement1.placed_indices, vec![1]);
        assert_eq!(placement1.failed_place_indices, vec![2]);
        assert_eq!(placement1.place_errors.len(), 1);
        assert!(src_b.is_file(), "B download copy must remain untouched after placement failure");

        let commit1 = commit_coordinator_delta(
            &root,
            CoordinatorJobDelta::CompletedWindowPlacement {
                job_id: job.id.clone(),
                expected_active_gid: "gid-win-1".into(),
                requeue_indices: placement1.requeue_indices.clone(),
                failed_place_indices: placement1.failed_place_indices.clone(),
                place_error: Some(placement1.place_errors.join("; ")),
            },
        );
        assert!(commit1.committed);
        assert_eq!(commit1.remaining_pending, 1, "B must be requeued as pending");

        let win1 = StreamWindowReady {
            job_id: job.id.clone(),
            series_id: job.series_id.clone(),
            episode_indices: placement1.placed_indices,
            local_download_paths: placement1.local_download_paths,
            placed_download_sources: placement1.placed_download_sources,
            placed_files: placement1.placed_files,
            failed_place_indices: placement1.failed_place_indices,
            place_errors: placement1.place_errors,
            trigger_subs: true,
            is_final_window: false,
        };

        // A passes verification with cloud cleanup (`delete_downloads = true`) enabled!
        finish_stream_window_core(&root, &win1, &[1], true, false);

        // Verify A's download source was freed, B's download source SURVIVED intact, and batch is NOT complete!
        assert!(!src_a.exists(), "verified A download copy may be cleaned up");
        assert!(src_b.is_file(), "failed B download copy MUST remain recoverable on disk");
        assert_eq!(fs::read(&src_b).unwrap(), bytes_b);

        let q_after_1 = load_stream_queue(&root);
        assert_eq!(q_after_1.len(), 1, "batch MUST remain incomplete in queue");
        let st_a = q_after_1[0].files.iter().find(|f| f.aria2_idx == 1).unwrap().status.as_str();
        let st_b = q_after_1[0].files.iter().find(|f| f.aria2_idx == 2).unwrap().status.as_str();
        assert_eq!(st_a, "offloaded");
        assert_eq!(st_b, "pending", "B must stay pending, never marked offloaded");

        let pj_after_1 = crate::pipeline::load_jobs(&root);
        assert_ne!(pj_after_1[0].status, "complete", "pipeline job must not complete before B succeeds");

        // Pass 2 (retry): only pending index B (idx 2) is scheduled and processed exactly once!
        let pending_retry: Vec<usize> = q_after_1[0]
            .files
            .iter()
            .filter(|f| f.status == "pending")
            .map(|f| f.aria2_idx)
            .collect();
        assert_eq!(pending_retry, vec![2], "retry must select ONLY B (not already-offloaded A)");

        let launch_commit = commit_launched_window_delta(
            &root,
            &job.id,
            q_after_1[0].revision,
            "gid-win-2".into(),
            pending_retry.clone(),
            String::new(),
        );
        assert_eq!(launch_commit, LaunchedWindowCommit::Committed);

        let job_retry = load_stream_queue(&root).into_iter().next().unwrap();
        let mut retry_processed_indices = Vec::new();
        let placement2 = place_window_files_with(&job_retry, &dest_dir, &[], |src, dst| {
            retry_processed_indices.push(dst.file_name().unwrap().to_string_lossy().to_string());
            atomic_place_media_file(src, dst)
        });
        assert_eq!(retry_processed_indices, vec!["ep02.mkv".to_string()], "retry must process B exactly once");
        assert_eq!(placement2.placed_indices, vec![2]);
        assert!(placement2.failed_place_indices.is_empty());

        let commit2 = commit_coordinator_delta(
            &root,
            CoordinatorJobDelta::CompletedWindowPlacement {
                job_id: job.id.clone(),
                expected_active_gid: "gid-win-2".into(),
                requeue_indices: placement2.requeue_indices.clone(),
                failed_place_indices: placement2.failed_place_indices.clone(),
                place_error: None,
            },
        );
        assert!(commit2.committed);
        assert_eq!(commit2.remaining_pending, 0);

        let win2 = StreamWindowReady {
            job_id: job.id.clone(),
            series_id: job.series_id.clone(),
            episode_indices: placement2.placed_indices,
            local_download_paths: placement2.local_download_paths,
            placed_download_sources: placement2.placed_download_sources,
            placed_files: placement2.placed_files,
            failed_place_indices: placement2.failed_place_indices,
            place_errors: placement2.place_errors,
            trigger_subs: true,
            is_final_window: true,
        };
        finish_stream_window_core(&root, &win2, &[2], true, false);

        assert_eq!(fs::read(dest_dir.join("ep02.mkv")).unwrap(), bytes_b);
        assert!(load_stream_queue(&root).is_empty(), "batch closes cleanly only after B is verified");
        assert!(!dl_folder.exists(), "download folder cleaned only after all indices verified");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sg018_interleaved_coordinator_pause_remove_and_new_import_with_barriers() {
        let root = make_temp_app_root("sg018");

        let mut job_a = mk_stream_job(
            &root,
            "job-a-0000000000000000000000000000000001",
            "ShowA",
            "show-a",
            vec![StreamFileEntry {
                aria2_idx: 1,
                rel_path: "ep01.mkv".into(),
                final_name: "ep01.mkv".into(),
                length: 1024,
                status: "pending".into(),
            }],
        );
        job_a.active_gid = String::new();

        let mut job_b = mk_stream_job(
            &root,
            "job-b-0000000000000000000000000000000002",
            "ShowB",
            "show-b",
            vec![StreamFileEntry {
                aria2_idx: 1,
                rel_path: "ep01.mkv".into(),
                final_name: "ep01.mkv".into(),
                length: 1024,
                status: "downloading".into(),
            }],
        );
        job_b.active_gid = "gid-b".into();
        job_b.active_indices = vec![1];

        let mut job_d = mk_stream_job(
            &root,
            "job-d-0000000000000000000000000000000004",
            "ShowD",
            "show-d",
            vec![StreamFileEntry {
                aria2_idx: 1,
                rel_path: "ep01.mkv".into(),
                final_name: "ep01.mkv".into(),
                length: 1024,
                status: "pending".into(),
            }],
        );
        job_d.paused = true;
        job_d.user_paused = false;
        job_d.last_error = format!("{} below 4.0 GB free", AUTO_PAUSE_DISK_PREFIX);

        upsert_stream_job_in_queue(&root, job_a.clone());
        upsert_stream_job_in_queue(&root, job_b.clone());
        upsert_stream_job_in_queue(&root, job_d.clone());

        let b_after_load = Arc::new(Barrier::new(4));
        let b_before_coord_commit = Arc::new(Barrier::new(4));

        // Thread 1 (Coordinator): loads stale snapshot, pauses at barrier while concurrent user commands run,
        // then attempts dirty coordinator commits against live queue state.
        let t_coord = {
            let r = root.clone();
            let b1 = Arc::clone(&b_after_load);
            let b2 = Arc::clone(&b_before_coord_commit);
            let id_a = job_a.id.clone();
            let id_b = job_b.id.clone();
            let id_d = job_d.id.clone();
            std::thread::spawn(move || {
                let snap = load_stream_queue(&r);
                let rev_a = snap.iter().find(|j| j.id == id_a).unwrap().revision;
                let rev_d = snap.iter().find(|j| j.id == id_d).unwrap().revision;
                b1.wait();
                // Wait until manual pause, manual removal, and new import have all committed!
                b2.wait();

                // Stale coordinator tries to commit a launched window for A (now user-paused!)
                let launch_a = commit_launched_window_delta(
                    &r,
                    &id_a,
                    rev_a,
                    "gid-a-stale".into(),
                    vec![1],
                    String::new(),
                );
                // Stale coordinator tries to commit placement & launch for B (now removed!)
                let place_b = commit_coordinator_delta(
                    &r,
                    CoordinatorJobDelta::CompletedWindowPlacement {
                        job_id: id_b.clone(),
                        expected_active_gid: "gid-b".into(),
                        requeue_indices: vec![],
                        failed_place_indices: vec![],
                        place_error: None,
                    },
                );
                let launch_b = commit_launched_window_delta(
                    &r,
                    &id_b,
                    1,
                    "gid-b-stale".into(),
                    vec![1],
                    String::new(),
                );
                // Stale coordinator tries to auto-resume D for disk rebound (now manually user-paused!)
                let resume_d = commit_coordinator_delta(
                    &r,
                    CoordinatorJobDelta::AutoResumeDisk {
                        job_id: id_d,
                        expected_rev: rev_d,
                    },
                );
                (launch_a, place_b.committed, launch_b, resume_d.committed)
            })
        };

        // Thread 2 (Manual Pause): user pauses Job A and Job D while coordinator is mid-tick.
        let t_pause = {
            let r = root.clone();
            let b1 = Arc::clone(&b_after_load);
            let b2 = Arc::clone(&b_before_coord_commit);
            let id_a = job_a.id.clone();
            let id_d = job_d.id.clone();
            std::thread::spawn(move || {
                b1.wait();
                let hit_a = apply_manual_pause_in_queue(&r, &id_a);
                let hit_d = apply_manual_pause_in_queue(&r, &id_d);
                assert_eq!(hit_a.len(), 1);
                assert_eq!(hit_d.len(), 1);
                b2.wait();
            })
        };

        // Thread 3 (Manual Removal): user removes Job B while coordinator is mid-tick.
        let t_remove = {
            let r = root.clone();
            let b1 = Arc::clone(&b_after_load);
            let b2 = Arc::clone(&b_before_coord_commit);
            let id_b = job_b.id.clone();
            std::thread::spawn(move || {
                b1.wait();
                let removed = apply_manual_remove_in_queue(&r, "gid-b", &id_b);
                assert_eq!(removed.len(), 1);
                b2.wait();
            })
        };

        // Thread 4 (New Import): user adds brand-new Job C while coordinator is mid-tick.
        let id_c = "job-c-0000000000000000000000000000000003".to_string();
        let t_import = {
            let r = root.clone();
            let b1 = Arc::clone(&b_after_load);
            let b2 = Arc::clone(&b_before_coord_commit);
            let id_c_c = id_c.clone();
            std::thread::spawn(move || {
                b1.wait();
                let job_c = mk_stream_job(
                    &r,
                    &id_c_c,
                    "ShowC",
                    "show-c",
                    vec![StreamFileEntry {
                        aria2_idx: 1,
                        rel_path: "ep01.mkv".into(),
                        final_name: "ep01.mkv".into(),
                        length: 2048,
                        status: "pending".into(),
                    }],
                );
                upsert_stream_job_in_queue(&r, job_c);
                b2.wait();
            })
        };

        let (launch_a, place_b_committed, launch_b, resume_d_committed) = t_coord.join().unwrap();
        t_pause.join().unwrap();
        t_remove.join().unwrap();
        t_import.join().unwrap();

        // Coordinator stale commits must have respected every concurrent user command!
        assert_eq!(
            launch_a,
            LaunchedWindowCommit::DiscardedOrphanGid("gid-a-stale".into()),
            "stale coordinator launch must discard orphan GID instead of overriding manual pause"
        );
        assert!(!place_b_committed, "removed job B must not accept stale coordinator commits");
        assert_eq!(
            launch_b,
            LaunchedWindowCommit::DiscardedOrphanGid("gid-b-stale".into()),
            "removed job B must not be resurrected"
        );
        assert!(!resume_d_committed, "manual pause on D must block stale disk auto-resume");

        // Verify final persisted queue preserves the last intentional command for EVERY job:
        let final_q = load_stream_queue(&root);
        let final_a = final_q.iter().find(|j| j.id == job_a.id).expect("Job A must exist");
        assert!(final_a.paused && final_a.user_paused, "Job A manual pause must survive");
        assert!(final_a.active_gid.is_empty(), "Job A must not attach stale launched GID");

        assert!(
            final_q.iter().all(|j| j.id != job_b.id),
            "Job B manual removal must survive"
        );

        let final_c = final_q.iter().find(|j| j.id == id_c).expect("New import Job C must survive");
        assert!(!final_c.paused && final_c.series_id == "show-c");

        let final_d = final_q.iter().find(|j| j.id == job_d.id).expect("Job D must exist");
        assert!(final_d.paused && final_d.user_paused, "Job D manual pause must survive");

        // Follow-up intentional Resume on Job A must now win cleanly as the latest command!
        let resumed = apply_manual_resume_in_queue(&root, &job_a.id);
        assert_eq!(resumed.len(), 1);
        let after_resume = load_stream_queue(&root);
        let a_resumed = after_resume.iter().find(|j| j.id == job_a.id).unwrap();
        assert!(!a_resumed.paused && !a_resumed.user_paused);

        let _ = fs::remove_dir_all(&root);
    }
}
