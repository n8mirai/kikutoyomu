use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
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
    pub last_error: String,
    #[serde(default)]
    pub subs_matched_once: bool,
    pub created_at: i64,
}

fn stream_queue_path(app_root: &Path) -> PathBuf {
    seeder_dir(app_root).join("stream_queue.json")
}

pub fn load_stream_queue(app_root: &Path) -> Vec<StreamBatchJob> {
    let p = stream_queue_path(app_root);
    let Ok(s) = fs::read_to_string(&p) else {
        return Vec::new();
    };
    serde_json::from_str(&s).unwrap_or_default()
}

fn save_stream_queue(app_root: &Path, jobs: &[StreamBatchJob]) {
    let dir = seeder_dir(app_root);
    let _ = fs::create_dir_all(&dir);
    if let Ok(s) = serde_json::to_string_pretty(jobs) {
        let _ = fs::write(stream_queue_path(app_root), s);
    }
}

pub fn has_active_stream_jobs(app_root: &Path) -> bool {
    !load_stream_queue(app_root).is_empty()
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
    let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp4" | "mkv" | "mov" | "m4v" | "webm" | "mp3" | "m4a" | "ogg" | "opus" | "wav" | "flac" | "aac"
    )
}

fn parent_season_prefix(src: &Path, fname_str: &str) -> Option<String> {
    let fl = fname_str.to_ascii_lowercase();
    let bytes = fl.as_bytes();
    for i in 0..bytes.len().saturating_sub(1) {
        if bytes[i] == b's' && bytes[i + 1].is_ascii_digit() {
            let prev_ok = i == 0 || !bytes[i - 1].is_ascii_alphabetic();
            if prev_ok {
                return None;
            }
        }
    }
    for anc in src.ancestors().skip(1).take(3) {
        let Some(dir_name) = anc.file_name().and_then(|s| s.to_str()) else { continue };
        let dl = dir_name.to_ascii_lowercase();
        if dl.contains("special") || dl.contains("ova") || dl.contains("extra") || dl.contains("ncop") || dl.contains("nced") || dl.contains("movie") {
            return Some("S00".to_string());
        }
        let cleaned = dl.replace(['.', '_', '-', '[', ']', '(', ')'], " ");
        let toks: Vec<&str> = cleaned.split_whitespace().collect();
        for (idx, tok) in toks.iter().enumerate() {
            if *tok == "season" || *tok == "s" || *tok == "part" || *tok == "cour" {
                if let Some(nxt) = toks.get(idx + 1) {
                    if let Ok(n) = nxt.parse::<u32>() {
                        if (1..=30).contains(&n) {
                            return Some(format!("S{:02}", n));
                        }
                    }
                }
            } else if tok.starts_with('s') && tok.len() >= 2 && tok.len() <= 3 && tok[1..].chars().all(|c| c.is_ascii_digit()) {
                if let Ok(n) = tok[1..].parse::<u32>() {
                    if (1..=30).contains(&n) {
                        return Some(format!("S{:02}", n));
                    }
                }
            } else if let Some(ord) = match *tok {
                "2nd" => Some(2u32),
                "3rd" => Some(3u32),
                "4th" => Some(4u32),
                "5th" => Some(5u32),
                "6th" => Some(6u32),
                _ => None,
            } {
                if toks.get(idx + 1).copied() == Some("season") {
                    return Some(format!("S{:02}", ord));
                }
            }
        }
    }
    None
}

fn launch_next_stream_window(app_root: &Path, job: &mut StreamBatchJob) -> Result<bool, String> {
    const STREAM_WINDOW_EPISODES: usize = 2;
    const MIN_FREE_BYTES: u64 = 3 * 1024 * 1024 * 1024; // 3 GB safety floor

    let pending: Vec<usize> = job
        .files
        .iter()
        .filter(|f| f.status == "pending")
        .take(STREAM_WINDOW_EPISODES)
        .map(|f| f.aria2_idx)
        .collect();
    if pending.is_empty() {
        return Ok(false);
    }

    let dl_dir = PathBuf::from(&job.download_dir);
    let _ = fs::create_dir_all(&dl_dir);
    if let Some(avail) = available_disk_bytes(&dl_dir) {
        if avail < MIN_FREE_BYTES {
            job.last_error = format!(
                "Paused: low disk space ({:.1} GB free, need ≥ 3 GB)",
                (avail as f64) / 1e9
            );
            return Ok(false);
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
        "seed-ratio": "0.0",
        "file-allocation": "none",
        "continue": "true",
    });
    let gid_val = rpc_call("aria2.addTorrent", json!([b64, [], opts]))?;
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

    let mut entries: Vec<StreamFileEntry> = playable
        .into_iter()
        .map(|(idx, rel, len)| {
            let p = Path::new(&rel);
            let fname_str = p
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| rel.clone());
            let final_name = if let Some(sp) = parent_season_prefix(p, &fname_str) {
                format!("{} - {}", sp, fname_str)
            } else {
                fname_str
            };
            StreamFileEntry {
                aria2_idx: idx,
                rel_path: rel,
                final_name,
                length: len,
                status: "pending".to_string(),
            }
        })
        .collect();
    // Sort main seasons (S01..S99) FIRST, then regular files, then S00/Movies/OVAs/Specials LAST
    // so Season 1 Episode 1 downloads & streams to Cloudflare R2 immediately!
    entries.sort_by(|a, b| {
        let prio = |name: &str| -> u8 {
            if name.starts_with("S00") || name.to_ascii_lowercase().contains("movie") || name.to_ascii_lowercase().contains(" ova") {
                2
            } else if name.len() >= 3 && name.as_bytes()[0] == b'S' && name.as_bytes()[1].is_ascii_digit() && name.as_bytes()[2].is_ascii_digit() {
                0
            } else {
                1
            }
        };
        prio(&a.final_name)
            .cmp(&prio(&b.final_name))
            .then_with(|| a.final_name.cmp(&b.final_name))
    });

    let total_bytes: u64 = entries.iter().map(|e| e.length).sum();
    let mut job = StreamBatchJob {
        id: meta.info_hash.clone(),
        name: meta.name.clone(),
        torrent_path: tpath.to_string_lossy().to_string(),
        download_dir: download_dir.to_string_lossy().to_string(),
        series_id: series_id.clone(),
        target_series_id: target_series.to_string(),
        total_bytes,
        files: entries,
        active_gid: String::new(),
        active_indices: Vec::new(),
        paused: false,
        last_error: String::new(),
        subs_matched_once: false,
        created_at: now_unix_secs(),
    };

    let _ = launch_next_stream_window(app_root, &mut job);

    let mut q = load_stream_queue(app_root);
    q.retain(|j| !j.id.eq_ignore_ascii_case(&job.id));
    q.insert(0, job.clone());
    save_stream_queue(app_root, &q);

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
    pub trigger_subs: bool,
    pub is_final_window: bool,
}

/// Autonomous episode-by-episode streaming tick:
/// 1. Converts any completed `bt-metadata-only` magnet tasks into episode-windowed `StreamBatchJob`s (≤2 episodes at a time!).
/// 2. Detects completed 2-episode windows, moves them into `media/<series_id>/`, and returns them for immediate R2 offload + local delete!
/// 3. Launches the next 2-episode window once the previous window is offloaded!
pub fn tick_streaming_batches(app_root: &Path, media_root: &Path) -> Vec<StreamWindowReady> {
    let mut ready_windows = Vec::new();
    if rpc_call("aria2.getVersion", json!([])).is_err() {
        return ready_windows;
    }

    let dl_dir = seeder_dir(app_root).join("downloads");
    let saved_idx = load_index(app_root);

    // Phase 1: Promote completed metadata-only magnet tasks (where `<info_hash>.torrent` was saved in `downloads/`)
    let mut stopped_and_active = Vec::new();
    for (m, p) in [("aria2.tellStopped", json!([0, 64])), ("aria2.tellActive", json!([]))] {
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
        // Check if this is a metadata-only task that finished (no followedBy or status == "complete" with 0-byte or [METADATA] file)
        let first_path = v.pointer("/files/0/path").and_then(|x| x.as_str()).unwrap_or("");
        let is_meta_task = first_path.starts_with("[METADATA]") || (status == "complete" && parse_u64_field(&v, "totalLength") == 0);
        if !is_meta_task || status != "complete" {
            continue;
        }
        let saved_tor = {
            let p1 = dl_dir.join(format!("{}.torrent", ih));
            let p2 = dl_dir.join(format!("{}.torrent", ih.to_uppercase()));
            if p1.is_file() { p1 } else { p2 }
        };
        let Ok(tbytes) = fs::read(&saved_tor) else {
            continue;
        };
        let target_s = saved_idx
            .iter()
            .find(|r| r.info_hash.eq_ignore_ascii_case(&ih) || r.gid == gid)
            .map(|r| r.target_series_id.clone())
            .unwrap_or_default();

        let _ = rpc_call("aria2.forceRemove", json!([gid]));
        let _ = rpc_call("aria2.removeDownloadResult", json!([gid]));

        match create_stream_batch_from_torrent(app_root, media_root, &tbytes, &dl_dir, &target_s) {
            Ok(Some(_job)) => {
                // Windowed episode-by-episode job started!
            }
            Ok(None) => {
                // Small 1–2 episode torrent -> start full download normally!
                let b64 = base64::engine::general_purpose::STANDARD.encode(&tbytes);
                let opts = json!({
                    "dir": dl_dir.to_string_lossy().to_string(),
                    "seed-ratio": "0.0",
                    "file-allocation": "none",
                    "continue": "true",
                });
                if let Ok(new_gid_v) = rpc_call("aria2.addTorrent", json!([b64, [], opts])) {
                    if let Some(new_gid) = new_gid_v.as_str() {
                        let mut list = load_index(app_root);
                        for r in &mut list {
                            if r.info_hash.eq_ignore_ascii_case(&ih) || r.gid == gid {
                                r.gid = new_gid.to_string();
                            }
                        }
                        save_index(app_root, &list);
                    }
                }
            }
            Err(_) => {}
        }
    }

    // Phase 2: Advance active StreamBatchJobs window-by-window
    let mut jobs = load_stream_queue(app_root);
    let mut dirty = false;

    for job in &mut jobs {
        if job.paused {
            continue;
        }
        if !job.active_gid.is_empty() {
            let Ok(tv) = rpc_call("aria2.tellStatus", json!([job.active_gid])) else {
                // GID disappeared -> reset downloading entries back to pending and relaunch
                for f in &mut job.files {
                    if f.status == "downloading" {
                        f.status = "pending".to_string();
                    }
                }
                job.active_gid.clear();
                job.active_indices.clear();
                dirty = true;
                continue;
            };
            let st = tv.get("status").and_then(|x| x.as_str()).unwrap_or("");
            let seeder = tv.get("seeder").and_then(|x| x.as_str()).map(|s| s == "true").unwrap_or(false);
            let done_window = st == "complete" || (st == "active" && seeder);

            if done_window {
                // Collect exact paths of the completed window files BEFORE removing from aria2
                let files_arr = tv.get("files").and_then(|x| x.as_array()).cloned().unwrap_or_default();
                let dest_dir = media_root.join(&job.series_id);
                let _ = fs::create_dir_all(&dest_dir);

                let mut dl_paths_to_clean = Vec::new();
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
                    if src_path.is_file() {
                        let dst = dest_dir.join(&entry.final_name);
                        if !dst.exists() {
                            let _ = fs::hard_link(&src_path, &dst).or_else(|_| fs::copy(&src_path, &dst).map(|_| ()));
                        }
                        dl_paths_to_clean.push(src_path);
                    }
                }

                // Release file handles in aria2c immediately!
                let _ = rpc_call("aria2.forceRemove", json!([job.active_gid]));
                let _ = rpc_call("aria2.removeDownloadResult", json!([job.active_gid]));
                let idxs = job.active_indices.clone();
                job.active_gid.clear();
                job.active_indices.clear();
                dirty = true;

                let remaining_after = job
                    .files
                    .iter()
                    .filter(|f| f.status == "pending")
                    .count();
                let trigger_subs = !job.subs_matched_once || remaining_after == 0;
                if trigger_subs {
                    job.subs_matched_once = true;
                }
                ready_windows.push(StreamWindowReady {
                    job_id: job.id.clone(),
                    series_id: job.series_id.clone(),
                    episode_indices: idxs,
                    local_download_paths: dl_paths_to_clean,
                    trigger_subs,
                    is_final_window: remaining_after == 0,
                });
            } else if st == "error" {
                let emsg = tv.get("errorMessage").and_then(|x| x.as_str()).unwrap_or("Download error");
                job.last_error = emsg.to_string();
                let _ = rpc_call("aria2.forceRemove", json!([job.active_gid]));
                let _ = rpc_call("aria2.removeDownloadResult", json!([job.active_gid]));
                for f in &mut job.files {
                    if f.status == "downloading" {
                        f.status = "pending".to_string();
                    }
                }
                job.active_gid.clear();
                job.active_indices.clear();
                job.paused = true;
                dirty = true;
            }
        } else {
            // Ready to launch next 2-episode window!
            if let Ok(launched) = launch_next_stream_window(app_root, job) {
                if launched {
                    dirty = true;
                }
            }
        }
    }

    if dirty {
        save_stream_queue(app_root, &jobs);
    }
    ready_windows
}

/// Called right after `offload_series_to_r2_sync` finishes uploading a completed episode window to R2:
/// deletes those downloaded episode files from `data/seeder/downloads/`, marks them `"offloaded"`,
/// and immediately starts the next 2-episode window (or cleans up the finished batch!).
pub fn finish_stream_window_offload(app_root: &Path, win: &StreamWindowReady) {
    // Delete the just-offloaded episode files from data/seeder/downloads/ immediately!
    let dl_root = seeder_dir(app_root).join("downloads");
    for p in &win.local_download_paths {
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
    }

    let mut jobs = load_stream_queue(app_root);
    let mut completed_batch: Option<(String, String, String)> = None;

    for job in &mut jobs {
        if !job.id.eq_ignore_ascii_case(&win.job_id) {
            continue;
        }
        for f in &mut job.files {
            if win.episode_indices.contains(&f.aria2_idx) {
                f.status = "offloaded".to_string();
            }
        }
        // Delete .aria2 control file between windows so aria2 starts fresh on next 2 episodes cleanly
        let ctrl = PathBuf::from(&job.download_dir).join(format!("{}.aria2", job.name));
        let _ = fs::remove_file(&ctrl);

        let pending_left = job.files.iter().filter(|f| f.status == "pending").count();
        if pending_left == 0 {
            completed_batch = Some((job.id.clone(), job.download_dir.clone(), job.name.clone()));
        } else if !job.paused {
            let _ = launch_next_stream_window(app_root, job);
        }
    }

    if let Some((jid, dl_dir, tname)) = completed_batch {
        jobs.retain(|j| !j.id.eq_ignore_ascii_case(&jid));
        // Clean up the now-empty torrent folder and control files
        let root_folder = PathBuf::from(&dl_dir).join(&tname);
        if root_folder.is_dir() {
            let _ = fs::remove_dir_all(&root_folder);
        } else if root_folder.is_file() {
            let _ = fs::remove_file(&root_folder);
        }
        let _ = fs::remove_file(PathBuf::from(&dl_dir).join(format!("{}.aria2", tname)));
        let _ = fs::remove_file(PathBuf::from(&dl_dir).join(format!("{}.torrent", jid)));

        let mut list = load_index(app_root);
        for r in &mut list {
            if r.info_hash.eq_ignore_ascii_case(&jid) {
                r.catalogued = true;
                r.gid.clear();
            }
        }
        save_index(app_root, &list);
    }

    save_stream_queue(app_root, &jobs);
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
    let p = index_path(app_root);
    let Ok(s) = fs::read_to_string(&p) else {
        return Vec::new();
    };
    serde_json::from_str(&s).unwrap_or_default()
}

fn save_index(app_root: &Path, records: &[SavedSeedRecord]) {
    let dir = seeder_dir(app_root);
    let _ = fs::create_dir_all(&dir);
    if let Ok(json_s) = serde_json::to_string_pretty(records) {
        let _ = fs::write(index_path(app_root), json_s);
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
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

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

pub fn ensure_daemon(app_root: &Path) -> Result<String, String> {
    if let Ok(v) = rpc_call("aria2.getVersion", json!([])) {
        return Ok(v
            .get("version")
            .and_then(|x| x.as_str())
            .unwrap_or("running")
            .to_string());
    }

    let bin = find_aria2c(app_root)
        .ok_or_else(|| "aria2c not found. Install aria2 (`brew install aria2` on macOS or place aria2c.exe in tools/aria2/)".to_string())?;

    let sdir = seeder_dir(app_root);
    let dl_dir = sdir.join("downloads");
    let _ = fs::create_dir_all(&dl_dir);
    let dht_path = sdir.join("dht.dat");
    let session_path = sdir.join("aria2.session");

    let trackers_csv = DEFAULT_TRACKERS.join(",");
    let mut cmd = Command::new(&bin);
    cmd.args([
        "--enable-rpc=true",
        "--rpc-listen-all=false",
        &format!("--rpc-listen-port={}", ARIA2_RPC_PORT),
        "--enable-dht=true",
        "--dht-entry-point=router.bittorrent.com:6881",
        "--enable-peer-exchange=true",
        "--bt-enable-lpd=true",
        &format!("--bt-tracker={}", trackers_csv),
        "--bt-max-peers=80",
        "--bt-tracker-connect-timeout=10",
        "--bt-tracker-timeout=10",
        "--seed-ratio=0.0",
        "--bt-seed-unverified=true",
        "--bt-save-metadata=true",
        "--file-allocation=none",
        "--continue=true",
        "--bt-max-open-files=100",
        "--max-concurrent-downloads=16",
        "--quiet=true",
        "--force-save=true",
        "--save-session-interval=15",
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
        ("aria2.tellWaiting", json!([0, 64])),
        ("aria2.tellStopped", json!([0, 64])),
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
    let gid_val = rpc_call("aria2.addTorrent", json!([b64, [], opts]))?;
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

    // Fetch ONLY tiny .torrent metadata first (zero video bytes on SSD!),
    // then `tick_streaming_batches` splits multi-episode packs into 2-episode R2-offloaded windows!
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

    // Extract btih if present
    let info_hash = uri
        .split("btih:")
        .nth(1)
        .and_then(|rest| rest.split('&').next())
        .unwrap_or("")
        .to_lowercase();

    let target_slug = target_series
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(clean_series_slug)
        .unwrap_or_default();

    upsert_record(
        app_root,
        SavedSeedRecord {
            gid: gid.clone(),
            info_hash,
            name: String::new(),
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
    let gid_val = rpc_call("aria2.addTorrent", json!([b64, [], opts]))?;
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

    upsert_record(
        app_root,
        SavedSeedRecord {
            gid: gid.clone(),
            info_hash,
            name: bt_name,
            magnet,
            source_path: dir.to_string_lossy().to_string(),
            total_bytes: parse_u64_field(&status_val, "totalLength"),
            created_at: now_unix_secs(),
            catalogued: false,
            catalog_series_id: String::new(),
            target_series_id: target_slug,
        },
    );

    let _ = rpc_call("aria2.saveSession", json!([]));
    Ok(gid)
}

pub fn pause_gid(app_root: &Path, gid: &str) -> Result<(), String> {
    let mut jobs = load_stream_queue(app_root);
    let mut hit_job = false;
    for j in &mut jobs {
        if j.active_gid == gid || format!("stream-{}", &j.id[..12.min(j.id.len())]) == gid {
            j.paused = true;
            if !j.active_gid.is_empty() {
                let _ = rpc_call("aria2.forcePause", json!([j.active_gid]));
            }
            hit_job = true;
        }
    }
    if hit_job {
        save_stream_queue(app_root, &jobs);
        return Ok(());
    }
    let _ = rpc_call("aria2.forcePause", json!([gid]))?;
    Ok(())
}

pub fn resume_gid(app_root: &Path, gid: &str) -> Result<(), String> {
    let mut jobs = load_stream_queue(app_root);
    let mut hit_job = false;
    for j in &mut jobs {
        if j.active_gid == gid || format!("stream-{}", &j.id[..12.min(j.id.len())]) == gid {
            j.paused = false;
            j.last_error.clear();
            if !j.active_gid.is_empty() {
                let _ = rpc_call("aria2.unpause", json!([j.active_gid]));
            } else {
                let _ = launch_next_stream_window(app_root, j);
            }
            hit_job = true;
        }
    }
    if hit_job {
        save_stream_queue(app_root, &jobs);
        return Ok(());
    }
    let _ = rpc_call("aria2.unpause", json!([gid]))?;
    Ok(())
}

pub fn remove_gid(app_root: &Path, gid: &str, info_hash: &str) -> Result<(), String> {
    let _ = rpc_call("aria2.forceRemove", json!([gid]));
    let _ = rpc_call("aria2.removeDownloadResult", json!([gid]));
    // Also remove any matching episode-by-episode StreamBatchJob and clean partial download folder!
    let mut jobs = load_stream_queue(app_root);
    let mut removed_jobs = Vec::new();
    jobs.retain(|j| {
        let hit = (!gid.is_empty() && (j.active_gid == gid || format!("stream-{}", &j.id[..12.min(j.id.len())]) == gid))
            || (!info_hash.is_empty() && j.id.eq_ignore_ascii_case(info_hash));
        if hit {
            removed_jobs.push(j.clone());
            false
        } else {
            true
        }
    });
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
        }
        save_stream_queue(app_root, &jobs);
    }
    remove_record(app_root, gid, info_hash);
    Ok(())
}

// ================= AUTOMATIC LIBRARY CATALOGUING =================

fn clean_series_slug(raw: &str) -> String {
    // Strip bracketed release tags like [SubsPlease], (1080p), (BD), file extensions, and trailing episode numbers
    let mut cleaned = String::new();
    let mut depth_sq = 0usize;
    let mut depth_pa = 0usize;
    for ch in raw.chars() {
        match ch {
            '[' => depth_sq += 1,
            ']' => depth_sq = depth_sq.saturating_sub(1),
            '(' => depth_pa += 1,
            ')' => depth_pa = depth_pa.saturating_sub(1),
            _ if depth_sq == 0 && depth_pa == 0 => cleaned.push(ch),
            _ => {}
        }
    }
    // Strip known media extension if single-file torrent
    let lower = cleaned.trim().to_ascii_lowercase();
    let trimmed = if let Some(dot) = lower.rfind('.') {
        let ext = &lower[dot + 1..];
        if matches!(
            ext,
            "mp4" | "mkv" | "webm" | "mov" | "m4v" | "mp3" | "m4a" | "flac" | "wav" | "ogg" | "opus"
        ) {
            cleaned.trim()[..dot].trim()
        } else {
            cleaned.trim()
        }
    } else {
        cleaned.trim()
    };

    // Strip trailing " - 01" or scene/season/special/batch tags like S01-02, S01+SP, S06E10, E01, 1080p, BluRay
    let mut base = trimmed
        .split(" - ")
        .next()
        .unwrap_or(trimmed)
        .replace('.', " ")
        .replace('_', " ")
        .replace('+', " ")
        .replace('~', " ")
        .replace('–', " ")
        .replace('—', " ");
    // Also split hyphenated season/range tokens like "S01-02", "S01-S03", "S1-2", "01-24" while preserving real hyphenated names like "Steins-Gate" or "Re-Zero"
    let mut split_base = String::with_capacity(base.len() + 8);
    for part in base.split_whitespace() {
        let lp = part.to_ascii_lowercase();
        let is_range_hyphen = part.contains('-') && (
            lp.starts_with('s') && lp.chars().nth(1).map(|c| c.is_ascii_digit()).unwrap_or(false)
            || lp.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false)
        );
        if is_range_hyphen {
            for sub in part.split('-') {
                if !sub.is_empty() {
                    split_base.push_str(sub);
                    split_base.push(' ');
                }
            }
        } else {
            split_base.push_str(part);
            split_base.push(' ');
        }
    }
    base = split_base;
    let words: Vec<&str> = base.split_whitespace().collect();
    let mut kept = Vec::new();
    for w in words {
        let low = w.to_ascii_lowercase();
        let is_season_tag = low.starts_with('s')
            && low.len() >= 2
            && low.len() <= 3
            && low[1..].chars().all(|c| c.is_ascii_digit());
        // Catch compact multi-part / cour / season tags like S02P02, S2P2, S01C02, P02, Part2, Cour2, Season2, 2nd, 3rd, II, III!
        let is_compact_season_part = (low.starts_with('s')
            && low.len() >= 4
            && low.chars().nth(1).map(|c| c.is_ascii_digit()).unwrap_or(false)
            && (low[1..].contains('p') || low[1..].contains('c') || low[1..].contains('e') || low[1..].contains('s'))
            && low.chars().filter(|c| c.is_ascii_digit()).count() >= 2)
            || (low.starts_with('p') && low.len() >= 2 && low.len() <= 3 && low[1..].chars().all(|c| c.is_ascii_digit()) && !kept.is_empty())
            || (low.starts_with("part") && low.len() >= 5 && low[4..].chars().all(|c| c.is_ascii_digit()))
            || (low.starts_with("cour") && low.len() >= 5 && low[4..].chars().all(|c| c.is_ascii_digit()))
            || (low.starts_with("season") && low.len() >= 7 && low[6..].chars().all(|c| c.is_ascii_digit()))
            || (matches!(low.as_str(), "2nd" | "3rd" | "4th" | "5th" | "6th" | "ii" | "iii" | "iv") && !kept.is_empty());
        let is_year_tag = low.len() == 4
            && (low.starts_with("19") || low.starts_with("20"))
            && low.chars().all(|c| c.is_ascii_digit());
        let is_ep_num = low.len() <= 3 && low.chars().all(|c| c.is_ascii_digit()) && !kept.is_empty();
        let is_ep_v = low.len() >= 3
            && low.contains('v')
            && low.split_once('v').map(|(a, b)| !a.is_empty() && a.chars().all(|c| c.is_ascii_digit()) && !b.is_empty() && b.chars().all(|c| c.is_ascii_digit())).unwrap_or(false);
        let is_hash_ep = low.starts_with('#') && low.len() >= 2 && low[1..].chars().all(|c| c.is_ascii_digit());
        let is_ep_prefix = low.starts_with("ep") && low.len() >= 3 && low[2..].chars().all(|c| c.is_ascii_digit());
        let is_jp_ep = low.starts_with('第') && (low.ends_with('話') || low.ends_with('回'));
        let is_ep_tag = is_season_tag
            || is_compact_season_part
            || is_year_tag
            || is_ep_num
            || is_ep_v
            || is_hash_ep
            || is_ep_prefix
            || is_jp_ep
            || (low.starts_with('e') && low.len() >= 2 && low.len() <= 4 && low[1..].chars().all(|c| c.is_ascii_digit()))
            || matches!(
                low.as_str(),
                "season" | "seasons" | "episode" | "episodes" | "ep" | "complete" | "batch" | "bd" | "dvd" | "10bit" | "8bit" | "flac" | "opus"
                | "1080p" | "720p" | "2160p" | "480p" | "web-dl" | "webrip" | "web" | "bluray" | "hdtv"
                | "bdrip" | "dvdrip" | "remux" | "repack" | "h264" | "h265" | "x264" | "x265" | "hevc" | "av1"
                | "aac" | "ddp" | "dual" | "dual-audio" | "multi" | "msubs" | "subs" | "sub" | "dub" | "raw"
                | "nf" | "amzn" | "cr" | "sp" | "ova" | "oad" | "ona" | "special" | "specials" | "extras"
                | "ncop" | "nced" | "movie" | "movies" | "part" | "cour" | "vol" | "uncensored"
            );
        if is_ep_tag && !kept.is_empty() {
            break;
        }
        kept.push(w);
    }
    base = kept.join(" ");

    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in base.chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if ch.is_alphanumeric() {
            slug.push(ch);
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    let slug = slug.trim_matches('-').to_string();
    if slug.is_empty() {
        "magnet-import".to_string()
    } else {
        slug.chars().take(64).collect()
    }
}

fn is_cataloguable_file(p: &Path) -> bool {
    let Some(ext) = p.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp3" | "m4a" | "ogg" | "opus" | "wav" | "flac" | "webm" | "aac"
            | "mp4" | "mkv" | "mov" | "m4v"
            | "srt" | "vtt" | "ass" | "ssa"
            | "jpg" | "jpeg" | "png" | "webp"
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogueResult {
    pub series_id: String,
    pub linked_files: usize,
}

fn resolve_series_id(media_root: &Path, raw_name: &str) -> String {
    let base_slug = clean_series_slug(raw_name);
    let norm = |s: &str| -> String {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(|c| c.to_lowercase())
            .collect()
    };
    let target_norm = norm(&base_slug);
    let deleted = crate::library::load_deleted_anime(media_root);
    if let Ok(entries) = fs::read_dir(media_root) {
        let mut best: Option<(usize, String)> = None;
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
            if cand_norm.len() < 4 || target_norm.len() < 4 {
                continue;
            }
            if cand_norm == target_norm {
                return name;
            }
            if target_norm.starts_with(&cand_norm) || cand_norm.starts_with(&target_norm) {
                let score = cand_norm.len().min(target_norm.len());
                if best.as_ref().map(|(sc, _)| score > *sc).unwrap_or(true) {
                    best = Some((score, name.clone()));
                }
            }
            // Also match against existing folder's series_meta.json titles (English <-> Romaji <-> Japanese!)
            // e.g. "My Hero Academia S01" automatically merges into existing "boku-no-hero-academia" folder!
            if let Ok(meta_raw) = fs::read_to_string(entry.path().join("series_meta.json")) {
                if let Ok(mv) = serde_json::from_str::<serde_json::Value>(&meta_raw) {
                    for key in ["title", "title_en", "title_jp", "jp_title"] {
                        if let Some(t) = mv.get(key).and_then(|x| x.as_str()) {
                            let tn = norm(t);
                            if tn.len() >= 5
                                && (tn == target_norm
                                    || tn.starts_with(&target_norm)
                                    || target_norm.starts_with(&tn))
                            {
                                let score = tn.len().min(target_norm.len());
                                if best.as_ref().map(|(sc, _)| score > *sc).unwrap_or(true) {
                                    best = Some((score, name.clone()));
                                }
                            }
                        }
                    }
                }
            }
        }
        if let Some((_, matched)) = best {
            return matched;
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
    // Un-tombstone so an intentionally downloaded torrent always appears in Anime
    crate::library::unmark_anime_deleted(media_root, &series_id);
    let dest_dir = media_root.join(&series_id);
    fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("Failed creating series folder {}: {}", dest_dir.display(), e))?;

    let mut linked_files = 0usize;
    for src in &media_paths {
        let Some(fname) = src.file_name() else {
            continue;
        };
        let fname_str = fname.to_string_lossy();
        let final_name = if let Some(sp) = parent_season_prefix(src, &fname_str) {
            format!("{} - {}", sp, fname_str)
        } else {
            fname_str.to_string()
        };
        let dst = dest_dir.join(&final_name);
        if dst.exists() {
            linked_files += 1;
            continue;
        }
        // Hardlink first (zero duplicate disk space, aria2c continues seeding untouched!), fallback to copy
        if fs::hard_link(src, &dst).is_ok() || fs::copy(src, &dst).is_ok() {
            linked_files += 1;
        }
    }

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
    })
}

/// Automatically catalogues any completed magnet download into `media/<series>/` (idempotent).
/// Returns the list of newly catalogued series IDs so the server can trigger `rescan()`.
pub fn auto_catalogue_completed(app_root: &Path, media_root: &Path) -> Vec<String> {
    let st = get_status(app_root);
    if !st.daemon_running {
        return Vec::new();
    }
    let mut newly = Vec::new();
    let media_prefix = media_root.to_string_lossy().to_string();
    for it in st.items {
        let is_done = (it.status == "seeding" || it.status == "complete")
            && it.total_bytes > 0
            && it.completed_bytes >= it.total_bytes;
        if !is_done || it.catalogued || it.dir.starts_with(&media_prefix) {
            continue;
        }
        if let Ok(res) = catalogue_gid(app_root, media_root, &it.gid) {
            if res.linked_files > 0 {
                newly.push(res.series_id);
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
