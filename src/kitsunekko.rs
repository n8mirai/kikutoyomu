use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::models::AnimeSeries;
use crate::timeutil::now_unix_secs;

const REPO_OWNER: &str = "Ajatt-Tools";
const REPO_NAME: &str = "kitsunekko-mirror";
const INDEX_TTL_SECS: i64 = 24 * 3600;

// Encode path segments safely for raw.githubusercontent.com URLs
const PATH_SEG_ENCODE_SET: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'"')
    .add(b'#')
    .add(b'%')
    .add(b'<')
    .add(b'>')
    .add(b'?')
    .add(b'`')
    .add(b'{')
    .add(b'}')
    .add(b'[')
    .add(b']')
    .add(b'&')
    .add(b'+')
    .add(b'\'');

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KitsunekkoFolder {
    pub category: String,
    pub name: String,
    pub sha: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct KitsunekkoIndex {
    pub fetched_at: i64,
    pub folders: Vec<KitsunekkoFolder>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MatchSubtitlesResult {
    pub anime_id: String,
    pub matched_folder: String,
    pub category: String,
    pub score: f64,
    pub downloaded: usize,
    pub skipped_existing: usize,
    pub total_episodes: usize,
    pub files: Vec<String>,
    #[serde(default)]
    pub source: String, // "jimaku" | "kitsunekko" | "mixed" | ""
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub episode_results: Vec<EpisodeSubOutcome>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EpisodeSubOutcome {
    pub episode_id: String,
    pub season: u32,
    pub episode_num: u32,
    pub status: String, // "matched" | "existing" | "missing" | "error"
    pub source: String, // "jimaku" | "kitsunekko" | "existing" | ""
    pub matched_folder: String,
    pub subtitle_file: Option<String>,
    pub sync: Option<crate::subs::SyncReport>,
    pub error: Option<String>,
}

// ================= CROSS-PLATFORM HTTPS GET (ZERO NEW CRATES) =================

pub fn https_get_text(url: &str) -> Result<String, String> {
    let bytes = https_get_bytes(url)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(not(windows))]
fn https_get_bytes_with_auth(url: &str, auth_header: Option<&str>) -> Result<Vec<u8>, String> {
    use std::process::Command;

    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args([
        "-sSL",
        "--fail",
        "--max-time",
        "25",
        "-H",
        "User-Agent: Mingo-Kiku/1.0",
        "-H",
        "Accept: application/vnd.github+json, application/json, */*",
    ]);
    if let Some(auth) = auth_header.filter(|s| !s.trim().is_empty()) {
        cmd.args(["-H", &format!("Authorization: {}", auth.trim())]);
    } else if url.starts_with("https://api.github.com/") {
        if let Ok(tok) = std::env::var("GITHUB_TOKEN") {
            if !tok.trim().is_empty() {
                cmd.args(["-H", &format!("Authorization: Bearer {}", tok.trim())]);
            }
        }
    }
    cmd.arg(url);

    let out = cmd.output().map_err(|e| format!("curl failed: {}", e))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let hint = if stderr.contains("403") && url.contains("api.github.com") {
            " (GitHub API 60 req/hr rate limit — set GITHUB_TOKEN or Jimaku API key)"
        } else {
            ""
        };
        return Err(format!("HTTP GET {} failed: {}{}", url, stderr, hint));
    }
    Ok(out.stdout)
}

#[cfg(not(windows))]
pub(crate) fn https_get_bytes(url: &str) -> Result<Vec<u8>, String> {
    https_get_bytes_with_auth(url, None)
}

#[cfg(windows)]
pub(crate) fn https_get_bytes(url: &str) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Networking::WinHttp::*;

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    struct Handle(*mut c_void);
    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    let rest = url
        .strip_prefix("https://")
        .ok_or_else(|| "URL must start with https://".to_string())?;
    let (host_s, path_s) = match rest.split_once('/') {
        Some((h, p)) => (h, format!("/{}", p)),
        None => (rest, "/".to_string()),
    };

    let agent = to_wide("Mingo-Kiku/1.0");
    let host = to_wide(host_s);
    let verb = to_wide("GET");
    let path = to_wide(&path_s);
    let headers = to_wide("Accept: application/vnd.github+json\r\n");

    let session = Handle(unsafe {
        WinHttpOpen(
            agent.as_ptr(),
            WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
            null(),
            null(),
            0,
        )
    });
    if session.0.is_null() {
        return Err(format!("WinHttpOpen failed ({})", unsafe { GetLastError() }));
    }
    unsafe {
        WinHttpSetTimeouts(session.0, 8_000, 8_000, 15_000, 20_000);
    }
    let connect = Handle(unsafe {
        WinHttpConnect(session.0, host.as_ptr(), INTERNET_DEFAULT_HTTPS_PORT, 0)
    });
    if connect.0.is_null() {
        return Err(format!("WinHttpConnect failed ({})", unsafe { GetLastError() }));
    }
    let request = Handle(unsafe {
        WinHttpOpenRequest(
            connect.0,
            verb.as_ptr(),
            path.as_ptr(),
            null(),
            null(),
            null(),
            WINHTTP_FLAG_SECURE,
        )
    });
    if request.0.is_null() {
        return Err(format!("WinHttpOpenRequest failed ({})", unsafe { GetLastError() }));
    }
    if unsafe {
        WinHttpSendRequest(
            request.0,
            headers.as_ptr(),
            (headers.len() - 1) as u32,
            null_mut(),
            0,
            0,
            0,
        )
    } == 0
    {
        return Err(format!("WinHttpSendRequest failed ({})", unsafe { GetLastError() }));
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err(format!("WinHttpReceiveResponse failed ({})", unsafe { GetLastError() }));
    }

    let mut status: u32 = 0;
    let mut slen: u32 = std::mem::size_of::<u32>() as u32;
    unsafe {
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            &mut status as *mut u32 as *mut c_void,
            &mut slen,
            null_mut(),
        );
    }
    if status < 200 || status >= 300 {
        return Err(format!("HTTP {} for {}", status, url));
    }

    let mut out = Vec::new();
    loop {
        let mut avail: u32 = 0;
        if unsafe { WinHttpQueryDataAvailable(request.0, &mut avail) } == 0 || avail == 0 {
            break;
        }
        let mut chunk = vec![0u8; avail as usize];
        let mut read: u32 = 0;
        if unsafe {
            WinHttpReadData(
                request.0,
                chunk.as_mut_ptr() as *mut c_void,
                avail,
                &mut read,
            )
        } == 0
            || read == 0
        {
            break;
        }
        chunk.truncate(read as usize);
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

#[cfg(windows)]
fn https_get_bytes_with_auth(url: &str, _auth_header: Option<&str>) -> Result<Vec<u8>, String> {
    https_get_bytes(url)
}

pub fn https_get_json(url: &str) -> Result<Value, String> {
    let bytes = https_get_bytes(url)?;
    serde_json::from_slice(&bytes).map_err(|e| format!("Invalid JSON from {}: {}", url, e))
}

fn https_get_json_with_auth(url: &str, auth_header: Option<&str>) -> Result<Value, String> {
    let bytes = https_get_bytes_with_auth(url, auth_header)?;
    serde_json::from_slice(&bytes).map_err(|e| format!("Invalid JSON from {}: {}", url, e))
}

/// Disk-cached GitHub folder tree lookup (7-day TTL) to prevent 60 req/hr unauthenticated rate limits!
fn load_or_fetch_folder_tree(app_root: &Path, folder_sha: &str) -> Result<Vec<Value>, String> {
    let cache_dir = app_root.join("data").join("kitsunekko-trees");
    let cache_p = cache_dir.join(format!("{}.json", folder_sha));
    let now = now_unix_secs();
    const TREE_TTL_SECS: i64 = 7 * 24 * 3600;

    if let Ok(raw) = fs::read_to_string(&cache_p) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            let fetched_at = val.get("fetched_at").and_then(|v| v.as_i64()).unwrap_or(0);
            if (now - fetched_at) < TREE_TTL_SECS {
                if let Some(arr) = val.get("tree").and_then(|v| v.as_array()) {
                    return Ok(arr.clone());
                }
            }
        }
    }

    let tree_url = format!(
        "https://api.github.com/repos/{}/{}/git/trees/{}?recursive=1",
        REPO_OWNER, REPO_NAME, folder_sha
    );
    let tree_json = https_get_json(&tree_url)?;
    let arr = tree_json
        .get("tree")
        .and_then(|v| v.as_array())
        .ok_or_else(|| format!("Unexpected tree response for sha {}", folder_sha))?
        .clone();

    let _ = fs::create_dir_all(&cache_dir);
    let cached = serde_json::json!({ "fetched_at": now, "tree": arr });
    if let Ok(s) = serde_json::to_string(&cached) {
        let _ = fs::write(&cache_p, s);
    }
    Ok(arr)
}

/// Safely extracts subtitle files from a `.zip` / `.7z` / `.rar` archive bytes into a temporary directory
/// and returns `(rel_name, ext, file_bytes)` pairs.
pub fn extract_subtitles_from_archive_bytes(
    archive_name: &str,
    bytes: &[u8],
) -> Result<Vec<(String, String, Vec<u8>)>, String> {
    let ext = Path::new(archive_name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "zip" | "7z" | "rar") {
        return Ok(Vec::new());
    }
    let tmp_dir = std::env::temp_dir().join(format!(
        "sango_sub_arc_{}_{}",
        now_unix_secs(),
        crate::media_parser::short_hash8(archive_name)
    ));
    let _ = fs::remove_dir_all(&tmp_dir);
    fs::create_dir_all(&tmp_dir).map_err(|e| format!("Failed creating temp archive dir: {}", e))?;
    let arc_path = tmp_dir.join(format!("pack.{}", ext));
    fs::write(&arc_path, bytes).map_err(|e| format!("Failed writing temp archive: {}", e))?;
    let out_dir = tmp_dir.join("out");
    let _ = fs::create_dir_all(&out_dir);

    let extracted_ok = match ext.as_str() {
        "zip" => std::process::Command::new("unzip")
            .args(["-o", "-q", &arc_path.to_string_lossy(), "-d", &out_dir.to_string_lossy()])
            .status()
            .map(|s| s.success())
            .unwrap_or(false),
        "7z" | "rar" => ["7z", "7zz", "unrar"]
            .iter()
            .any(|bin| {
                let mut cmd = std::process::Command::new(bin);
                if *bin == "unrar" {
                    cmd.args(["x", "-o+", "-idq", &arc_path.to_string_lossy(), &format!("{}/", out_dir.to_string_lossy())]);
                } else {
                    cmd.args(["x", "-y", &format!("-o{}", out_dir.to_string_lossy()), &arc_path.to_string_lossy()]);
                }
                cmd.status().map(|s| s.success()).unwrap_or(false)
            }),
        _ => false,
    };

    let mut found = Vec::new();
    if extracted_ok {
        fn walk(root: &Path, cur: &Path, out: &mut Vec<(String, String, Vec<u8>)>) {
            let Ok(rd) = fs::read_dir(cur) else { return };
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(root, &p, out);
                } else if p.is_file() && crate::media_parser::is_subtitle_path(&p) {
                    let rel = p
                        .strip_prefix(root)
                        .ok()
                        .and_then(|r| r.to_str())
                        .map(|s| s.replace('\\', "/"))
                        .unwrap_or_default();
                    let ext = p
                        .extension()
                        .and_then(|x| x.to_str())
                        .unwrap_or("srt")
                        .to_ascii_lowercase();
                    if let Ok(b) = fs::read(&p) {
                        if !b.is_empty() {
                            out.push((rel, ext, b));
                        }
                    }
                }
            }
        }
        walk(&out_dir, &out_dir, &mut found);
    }
    let _ = fs::remove_dir_all(&tmp_dir);
    Ok(found)
}

// ================= INDEX CACHING =================

fn index_cache_path(app_root: &Path) -> PathBuf {
    app_root.join("data").join("kitsunekko-index.json")
}

fn load_or_fetch_index(app_root: &Path) -> Result<KitsunekkoIndex, String> {
    let cache_p = index_cache_path(app_root);
    let now = now_unix_secs();
    if let Ok(raw) = fs::read_to_string(&cache_p) {
        if let Ok(idx) = serde_json::from_str::<KitsunekkoIndex>(&raw) {
            if !idx.folders.is_empty() && (now - idx.fetched_at) < INDEX_TTL_SECS {
                return Ok(idx);
            }
        }
    }

    // 1. Fetch `subtitles/` directory SHAs
    let sub_url = format!(
        "https://api.github.com/repos/{}/{}/contents/subtitles",
        REPO_OWNER, REPO_NAME
    );
    let sub_entries = https_get_json(&sub_url)?;
    let arr = sub_entries
        .as_array()
        .ok_or_else(|| "Unexpected kitsunekko subtitles listing".to_string())?;

    let mut folders = Vec::new();
    for entry in arr {
        let cat = entry.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let sha = entry.get("sha").and_then(|v| v.as_str()).unwrap_or("");
        if !matches!(cat, "anime_tv" | "anime_movie" | "drama_tv" | "drama_movie") || sha.is_empty()
        {
            continue;
        }
        let tree_url = format!(
            "https://api.github.com/repos/{}/{}/git/trees/{}",
            REPO_OWNER, REPO_NAME, sha
        );
        if let Ok(tree_json) = https_get_json(&tree_url) {
            if let Some(items) = tree_json.get("tree").and_then(|v| v.as_array()) {
                for item in items {
                    if item.get("type").and_then(|v| v.as_str()) != Some("tree") {
                        continue;
                    }
                    let Some(name) = item.get("path").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    let Some(fsha) = item.get("sha").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    folders.push(KitsunekkoFolder {
                        category: cat.to_string(),
                        name: name.to_string(),
                        sha: fsha.to_string(),
                    });
                }
            }
        }
    }

    if folders.is_empty() {
        return Err("Failed to load kitsunekko-mirror folder index (GitHub rate limit?)".into());
    }

    let idx = KitsunekkoIndex {
        fetched_at: now,
        folders,
    };
    if let Some(parent) = cache_p.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(s) = serde_json::to_string(&idx) {
        let _ = fs::write(&cache_p, s);
    }
    Ok(idx)
}

// ================= FUZZY TITLE MATCHING =================

pub(crate) fn normalize_title(s: &str) -> String {
    let mut out = String::new();
    let mut prev_space = false;
    for ch in s.chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_space = false;
        } else if !prev_space && !out.is_empty() {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn bigrams(s: &str) -> HashSet<(char, char)> {
    let chars: Vec<char> = s.chars().filter(|c| !c.is_whitespace()).collect();
    let mut set = HashSet::new();
    for w in chars.windows(2) {
        set.insert((w[0], w[1]));
    }
    set
}

pub(crate) fn title_similarity(query: &str, candidate: &str) -> f64 {
    let q = normalize_title(query);
    let c = normalize_title(candidate);
    if q.is_empty() || c.is_empty() {
        return 0.0;
    }
    if q == c {
        return 1.0;
    }

    let q_tokens: HashSet<&str> = q.split_whitespace().collect();
    let c_tokens: HashSet<&str> = c.split_whitespace().collect();
    let inter_tok = q_tokens.intersection(&c_tokens).count() as f64;
    let union_tok = q_tokens.union(&c_tokens).count().max(1) as f64;
    let tok_jaccard = inter_tok / union_tok;

    let qb = bigrams(&q);
    let cb = bigrams(&c);
    let dice = if qb.is_empty() || cb.is_empty() {
        0.0
    } else {
        (2.0 * qb.intersection(&cb).count() as f64) / ((qb.len() + cb.len()) as f64)
    };

    let mut score = 0.55 * tok_jaccard + 0.45 * dice;
    if c.contains(&q) && q.len() >= 4 {
        score = score.max(0.84 - (c.len().saturating_sub(q.len()) as f64 * 0.004).min(0.18));
    } else if q.contains(&c) && c.len() >= 4 {
        score = score.max(0.80 - (q.len().saturating_sub(c.len()) as f64 * 0.004).min(0.18));
    }
    score
}

fn folder_season_hint(folder_name: &str) -> Option<u32> {
    let low = folder_name.to_ascii_lowercase();
    let toks: Vec<&str> = low
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect();
    if toks.is_empty() {
        return None;
    }
    // Check explicit "season N", "sN", "2nd/3rd/4th/5th/6th/7th/8th/9th"
    for i in 0..toks.len() {
        let t = toks[i];
        if t == "season" {
            if let Some(nxt) = toks.get(i + 1).and_then(|x| x.parse::<u32>().ok()) {
                if (1..=15).contains(&nxt) {
                    return Some(nxt);
                }
            }
        }
        if let Some(ord) = t
            .strip_suffix("nd")
            .or_else(|| t.strip_suffix("rd"))
            .or_else(|| t.strip_suffix("th"))
            .and_then(|x| x.parse::<u32>().ok())
        {
            if (2..=15).contains(&ord) {
                return Some(ord);
            }
        }
        if let Some(rest) = t.strip_prefix('s') {
            if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                if let Ok(n) = rest.parse::<u32>() {
                    if (1..=15).contains(&n) {
                        return Some(n);
                    }
                }
            }
        }
    }
    // Trailing single season digit (e.g. "Boku no Hero Academia 2" .. "7")
    if let Some(last) = toks.last().and_then(|x| x.parse::<u32>().ok()) {
        if (2..=15).contains(&last) {
            return Some(last);
        }
    }
    // Roman numerals at end ("II", "III", "IV")
    match toks.last().copied() {
        Some("ii") => return Some(2),
        Some("iii") => return Some(3),
        Some("iv") => return Some(4),
        _ => {}
    }
    None
}

fn is_final_season_folder(folder_name: &str) -> bool {
    let low = folder_name.to_ascii_lowercase();
    low.contains("final season") || low.contains("the final")
}

fn strip_season_suffix_from_query(q: &str) -> String {
    let low = q.to_ascii_lowercase();
    let mut out = q.trim().to_string();
    for pat in ["final season", "the final season", "2nd season", "3rd season", "4th season", "5th season", "6th season", "7th season", "8th season", "season 2", "season 3", "season 4", "season 5", "season 6", "season 7", "season 8"] {
        if let Some(pos) = low.find(pat) {
            out = q[..pos].trim().trim_end_matches(&['-', ':', '–', '—'][..]).trim().to_string();
            break;
        }
    }
    if out.is_empty() { q.trim().to_string() } else { out }
}

fn best_folder_match_for_season<'a>(
    base_queries: &[String],
    season: u32,
    is_movie: bool,
    is_live: bool,
    folders: &'a [KitsunekkoFolder],
) -> Option<(&'a KitsunekkoFolder, f64)> {
    let ordinal = |n: u32| -> String {
        match n {
            2 => "2nd".into(),
            3 => "3rd".into(),
            _ => format!("{}th", n),
        }
    };
    let mut season_queries: Vec<String> = Vec::new();
    for q in base_queries {
        let clean = strip_season_suffix_from_query(q);
        if clean.is_empty() {
            continue;
        }
        if season <= 1 {
            season_queries.push(clean);
        } else {
            season_queries.push(format!("{} {}", clean, season));
            season_queries.push(format!("{} Season {}", clean, season));
            season_queries.push(format!("{} {} Season", clean, ordinal(season)));
            season_queries.push(format!("{} FINAL SEASON", clean));
        }
    }

    let mut best: Option<(&KitsunekkoFolder, f64)> = None;
    for f in folders {
        let mut s = 0.0f64;
        for q in &season_queries {
            s = s.max(title_similarity(q, &f.name));
        }
        let base_sim = base_queries
            .iter()
            .map(|q| title_similarity(&strip_season_suffix_from_query(q), &f.name))
            .fold(0.0f64, f64::max);
        // Must actually resemble the series name!
        if base_sim < 0.42 && s < 0.50 {
            continue;
        }
        let f_season = folder_season_hint(&f.name);
        let f_final = is_final_season_folder(&f.name);
        let f_low = f.name.to_ascii_lowercase();
        let is_movie_folder = f.category == "anime_movie"
            || f.category == "drama_movie"
            || f_low.contains("movie");
        let is_spin_or_ova = is_movie_folder
            || f_low.contains("(ona)")
            || f_low.contains("ova")
            || f_low.contains("special");

        if is_movie {
            if is_movie_folder {
                s += if (is_live && f.category == "drama_movie") || (!is_live && f.category == "anime_movie") {
                    0.18
                } else {
                    0.10
                };
            }
            if f_season.map(|n| n >= 2).unwrap_or(false) || f_final {
                s -= 0.35;
            }
        } else if season <= 1 {
            if f_season.map(|n| n >= 2).unwrap_or(false) || f_final {
                s -= 0.40;
            }
            if is_spin_or_ova {
                s -= 0.28;
            }
        } else {
            if f_season == Some(season) {
                s += 0.28;
            } else if f_season.is_some() {
                // Explicit DIFFERENT season (e.g. Season 2 when looking for Season 8) -> hard reject!
                s -= 0.55;
            } else if f_final {
                // "FINAL SEASON" folder (like MHA S8 or AoT S4) matches cleanly if no exact numbered season exists!
                s = s.max(base_sim) + 0.16;
            } else {
                // Bare Season 1 folder -> strongly penalize so Season 2-8 NEVER silently download Season 1 subs!
                s -= 0.42;
            }
            if is_spin_or_ova {
                s -= 0.30;
            }
        }
        if !is_movie {
            if is_live && f.category == "drama_tv" {
                s += 0.08;
            } else if !is_live && f.category == "anime_tv" {
                s += 0.02;
            }
        }
        if best.map(|(_, bs)| s > bs).unwrap_or(true) {
            best = Some((f, s));
        }
    }
    best.filter(|(_, score)| *score >= 0.48)
}

fn best_folder_match<'a>(
    queries: &[String],
    folders: &'a [KitsunekkoFolder],
) -> Option<(&'a KitsunekkoFolder, f64)> {
    let mut best: Option<(&KitsunekkoFolder, f64)> = None;
    for f in folders {
        let mut s = 0.0f64;
        for q in queries {
            if q.trim().is_empty() {
                continue;
            }
            s = s.max(title_similarity(q, &f.name));
        }
        // Slight preference for anime_tv / anime_movie over drama when tied
        if f.category == "anime_tv" || f.category == "anime_movie" {
            s += 0.015;
        }
        if best.map(|(_, bs)| s > bs).unwrap_or(true) {
            best = Some((f, s));
        }
    }
    best.filter(|(_, score)| *score >= 0.42)
}

/// Finds ALL candidate Kitsunekko folders matching a given season (including split cours like
/// `Mushoku Tensei...` + `...Part 2`, or named sequels from the AniList franchise graph like
/// `Dr. STONE. STONE WARS` and `Dr. STONE. NEW WORLD` + `Part 2`!).
fn match_folders_for_season<'a>(
    base_queries: &[String],
    franchise_entries: &[FranchiseEntry],
    season: u32,
    is_movie: bool,
    is_live: bool,
    folders: &'a [KitsunekkoFolder],
) -> Vec<(&'a KitsunekkoFolder, f64, Option<u32>)> {
    let mut picked: Vec<(&KitsunekkoFolder, f64, Option<u32>)> = Vec::new();
    let mut seen_sha: HashSet<&str> = HashSet::new();

    // 1. First try explicit AniList franchise entries mapped to this season (solves STONE WARS, NEW WORLD Part 2, Dai Raitaisai-hen, Mushoku Part 2, and Movies!)
    let matching_entries: Vec<&FranchiseEntry> = if season == 0 || is_movie {
        franchise_entries
            .iter()
            .filter(|e| matches!(e.format.as_str(), "MOVIE" | "OVA" | "SPECIAL") || e.season_num == season)
            .collect()
    } else {
        franchise_entries
            .iter()
            .filter(|e| e.season_num == season)
            .collect()
    };

    for fe in matching_entries {
        let mut qs = Vec::new();
        if !fe.title_romaji.trim().is_empty() {
            qs.push(fe.title_romaji.clone());
        }
        if !fe.title_en.trim().is_empty() && !qs.iter().any(|x| x.eq_ignore_ascii_case(&fe.title_en)) {
            qs.push(fe.title_en.clone());
        }
        if qs.is_empty() {
            continue;
        }
        if let Some((folder, sc)) = best_folder_match(&qs, folders) {
            if sc >= 0.64 && seen_sha.insert(folder.sha.as_str()) {
                picked.push((folder, sc, fe.part_num));
            }
        }
    }

    // 2. Fallback / supplement via numeric season matcher (e.g. `Ansatsu Kyoushitsu 2`, `Boku no Hero Academia 7`, `FINAL SEASON`, or `anime_movie`/`drama_movie`)
    if season >= 1 {
        if let Some((folder, sc)) = best_folder_match_for_season(base_queries, season, is_movie, is_live, folders) {
            if seen_sha.insert(folder.sha.as_str()) {
                picked.push((folder, sc, None));
            }
        }
        // Also look for explicit `Part 2` / `Cour 2` sibling folders of any matched folder!
        if !is_movie {
            let base_names: Vec<String> = picked.iter().map(|(f, _, _)| f.name.clone()).collect();
            for bn in base_names {
                for p_suf in ["Part 2", "Part 3", "Cour 2"] {
                    let target = format!("{} {}", bn, p_suf);
                    if let Some((pf, psc)) = best_folder_match(&[target], folders) {
                        if psc >= 0.72 && pf.name.to_ascii_lowercase().contains("part") && seen_sha.insert(pf.sha.as_str()) {
                            let pnum = if p_suf.contains('3') { Some(3) } else { Some(2) };
                            picked.push((pf, psc, pnum));
                        }
                    }
                }
            }
        }
    }
    if picked.is_empty() && (season == 0 || is_movie) {
        // Movie / OVA fallback: search anime_movie & drama_movie broadly (>= 0.46),
        // AND allow high-confidence (>= 0.72) TV-special / anime_tv / drama_tv folders
        // (e.g. Studio Ghibli's 1993 TV movie `Umi ga Kikoeru` is filed under `anime_tv` on Kitsunekko!).
        let mut mv_qs = Vec::new();
        for q in base_queries {
            let clean = strip_season_suffix_from_query(q);
            if !clean.is_empty() {
                mv_qs.push(clean.clone());
                mv_qs.push(format!("{} Movie", clean));
            }
        }
        for f in folders {
            let is_movie_cat = f.category == "anime_movie"
                || f.category == "drama_movie"
                || f.name.to_ascii_lowercase().contains("ova");
            let sc = mv_qs
                .iter()
                .map(|q| title_similarity(q, &f.name))
                .fold(0.0f64, f64::max);
            let min_req = if is_movie_cat { 0.46 } else { 0.72 };
            if sc >= min_req && seen_sha.insert(f.sha.as_str()) {
                picked.push((f, sc, None));
            }
        }
    }

    picked.sort_by(|a, b| {
        a.2.unwrap_or(1)
            .cmp(&b.2.unwrap_or(1))
            .then_with(|| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal))
    });
    picked
}

// ================= EPISODE NUMBER EXTRACTION (UNIFIED MEDIA PARSER) =================

/// Detects half-episode recaps (e.g. `第13.5話`, `13.5`, `recap`, `総集編`) so they NEVER hijack regular episodes!
fn is_recap_or_half_ep_filename(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    if low.contains("recap") || low.contains("総集編") || low.contains("ダイジェスト") {
        return true;
    }
    let bytes = name.as_bytes();
    for i in 0..bytes.len().saturating_sub(2) {
        if bytes[i].is_ascii_digit() && bytes[i + 1] == b'.' && bytes[i + 2] == b'5' {
            let after_ok = i + 3 >= bytes.len() || !bytes[i + 3].is_ascii_digit();
            if after_ok {
                return true;
            }
        }
    }
    false
}

/// Extracts explicit Japanese episode number `第(\d+)話` (ignoring decimals like `第13.5話`).
/// Critical for Amazon releases like `S02E14.第26話` where S02E14 is shifted relative numbering
/// while `第26話` is the true ground-truth absolute episode number!
fn extract_explicit_jp_episode(name: &str) -> Option<u32> {
    let idx = name.find('第')?;
    let rest = &name[idx + '第'.len_utf8()..];
    let mut digits = String::new();
    let mut rest_chars = rest.chars().peekable();
    while let Some(&ch) = rest_chars.peek() {
        if ch.is_ascii_digit() {
            digits.push(ch);
            rest_chars.next();
        } else if ch >= '０' && ch <= '９' {
            digits.push((b'0' + (ch as u32 - '０' as u32) as u8) as char);
            rest_chars.next();
        } else {
            break;
        }
    }
    if digits.is_empty() {
        return None;
    }
    // Reject decimal half-episodes like `第13.5話`
    if matches!(rest_chars.peek(), Some('.') | Some('．')) {
        return None;
    }
    if matches!(rest_chars.peek(), Some('話')) {
        return digits.parse::<u32>().ok();
    }
    None
}

/// Groups subtitle files into a canonical Release Pack key so multi-pack acoustic scoring
/// can evaluate multiple season ZIPs / release groups and pick the one consistent across the whole episode!
fn subtitle_pack_key(name: &str, archive_origin: Option<&str>) -> String {
    if let Some(arc) = archive_origin {
        let a = arc.trim().to_ascii_lowercase();
        if !a.is_empty() {
            return format!("arc:{}", a);
        }
    }
    let low = name.to_ascii_lowercase();
    let mut parts: Vec<String> = Vec::new();
    // Leading release group tag like `[ghost]`, `[horriblesubs]`, `[animekaizoku]`, `[sfeo-raws]`
    let trimmed = name.trim();
    if trimmed.starts_with('[') {
        if let Some(end) = trimmed.find(']') {
            let grp = trimmed[1..end].trim().to_ascii_lowercase();
            if !grp.is_empty() && grp.len() <= 24 {
                parts.push(format!("grp:{}", grp));
            }
        }
    }
    if low.contains("[fixed]") {
        parts.push("fixed".into());
    }
    if low.contains("retimed") {
        parts.push("retimed".into());
    }
    if low.contains("netflix") || low.contains(".nf.") {
        parts.push("netflix".into());
    } else if low.contains("amazon") || low.contains(".amzn.") {
        parts.push("amazon".into());
    } else if low.contains("bdrip") || low.contains("[bd") || low.contains("(bd") || low.contains("bluray") {
        parts.push("bd".into());
    } else if low.contains("[tv]") || low.contains("(tbs") || low.contains("(ntv") || low.contains("(mx") {
        parts.push("tv".into());
    }
    if parts.is_empty() {
        let ext = Path::new(name)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("sub")
            .to_ascii_lowercase();
        format!("loose:{}", ext)
    } else {
        parts.join("|")
    }
}

fn is_bitmap_sub_archive(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    low.contains(" sup.") || low.contains(" sup]") || low.contains("pgs") || low.contains("vobsub")
}

fn extract_episode_number(filename: &str) -> Option<u32> {
    if is_recap_or_half_ep_filename(filename) {
        return None;
    }
    if let Some(jp_ep) = extract_explicit_jp_episode(filename) {
        return Some(jp_ep);
    }
    crate::media_parser::parse_media_path(None, filename).episode
}

fn sub_ext_priority(ext: &str) -> u8 {
    match ext {
        "srt" => 4,
        "ass" => 3,
        "vtt" => 2,
        "ssa" => 1,
        _ => 0,
    }
}

fn encode_github_path(rel: &str) -> String {
    rel.split('/')
        .map(|seg| utf8_percent_encode(seg, PATH_SEG_ENCODE_SET).to_string())
        .collect::<Vec<_>>()
        .join("/")
}

// ================= JIMAKU.CC API CLIENT (OPTIONAL KEY, DIRECT ANILIST ID LOOKUP) =================

struct JimakuFileCand {
    name: String,
    url: String,
    ext: String,
    prio: u8,
    ep_num: Option<u32>,
    is_archive: bool,
}

fn fetch_jimaku_candidates(
    api_key: &str,
    anilist_ids: &[u64],
    fallback_queries: &[String],
) -> Result<(Vec<JimakuFileCand>, Vec<String>), String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Ok((Vec::new(), Vec::new()));
    }
    let mut entry_ids: Vec<(u64, String)> = Vec::new();
    let mut seen_entries: HashSet<u64> = HashSet::new();

    for &al_id in anilist_ids {
        if al_id == 0 {
            continue;
        }
        let url = format!("https://jimaku.cc/api/entries/search?anilist_id={}", al_id);
        match https_get_json_with_auth(&url, Some(key)) {
            Ok(val) => {
                if let Some(arr) = val.as_array() {
                    for item in arr {
                        if let Some(eid) = item.get("id").and_then(|v| v.as_u64()) {
                            let nm = item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            if seen_entries.insert(eid) {
                                entry_ids.push((eid, nm));
                            }
                        }
                    }
                }
            }
            Err(e) => {
                if e.contains("401") || e.contains("403") {
                    return Err(format!("Jimaku API auth failed: {}", e));
                }
            }
        }
    }

    if entry_ids.is_empty() {
        for q in fallback_queries.iter().take(2) {
            let enc = utf8_percent_encode(q, PATH_SEG_ENCODE_SET).to_string();
            let url = format!("https://jimaku.cc/api/entries/search?query={}", enc);
            if let Ok(val) = https_get_json_with_auth(&url, Some(key)) {
                if let Some(arr) = val.as_array() {
                    for item in arr.iter().take(3) {
                        if let Some(eid) = item.get("id").and_then(|v| v.as_u64()) {
                            let nm = item.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            if title_similarity(q, &nm) >= 0.45 && seen_entries.insert(eid) {
                                entry_ids.push((eid, nm));
                            }
                        }
                    }
                }
            }
            if !entry_ids.is_empty() {
                break;
            }
        }
    }

    let mut cands = Vec::new();
    let mut matched_names = Vec::new();
    for (eid, nm) in entry_ids {
        let files_url = format!("https://jimaku.cc/api/entries/{}/files", eid);
        let Ok(val) = https_get_json_with_auth(&files_url, Some(key)) else {
            continue;
        };
        let Some(arr) = val.as_array() else { continue };
        if !arr.is_empty() && !nm.is_empty() {
            matched_names.push(format!("Jimaku:{}", nm));
        }
        for f in arr {
            let Some(name) = f.get("name").and_then(|v| v.as_str()) else { continue };
            let Some(url) = f.get("url").and_then(|v| v.as_str()) else { continue };
            let ext = Path::new(name)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let prio = sub_ext_priority(&ext);
            let is_arc = crate::media_parser::is_archive_ext(&ext);
            if prio == 0 && !is_arc {
                continue;
            }
            if crate::subs::is_suspected_ai_subtitle_filename(name) {
                continue;
            }
            cands.push(JimakuFileCand {
                name: name.to_string(),
                url: url.to_string(),
                ext,
                prio,
                ep_num: extract_episode_number(name),
                is_archive: is_arc,
            });
        }
    }
    Ok((cands, matched_names))
}

// ================= MAIN MATCHING ENTRYPOINTS =================

/// Rich, transparent, multi-source (Jimaku.cc + Franchise-Aware Kitsunekko + `.zip`/`.7z`)
/// Japanese subtitle matcher with R2-capable 2-pass auto-timing sync!
pub fn match_series_subtitles_detailed<F>(
    app_root: &Path,
    media_root: &Path,
    series: &AnimeSeries,
    query_override: Option<&str>,
    jimaku_api_key: Option<&str>,
    media_input_resolver: F,
) -> Result<MatchSubtitlesResult, String>
where
    F: Fn(&crate::models::Episode, &Path) -> String,
{
    let series_dir = media_root.join(&series.id);
    let _ = fs::create_dir_all(&series_dir);

    let meta_path = series_dir.join("series_meta.json");
    let cached_meta: CachedSeriesMeta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let mut base_queries = Vec::new();
    if let Some(q) = query_override.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        base_queries.push(q.to_string());
    }
    base_queries.push(series.title.clone());
    if !cached_meta.romaji_title.trim().is_empty()
        && !base_queries
            .iter()
            .any(|q| q.eq_ignore_ascii_case(cached_meta.romaji_title.trim()))
    {
        base_queries.push(cached_meta.romaji_title.trim().to_string());
    }
    if !series.jp_title.is_empty() {
        base_queries.push(series.jp_title.clone());
    }
    base_queries.push(series.id.replace('-', " "));
    // Also include parsed titles from the actual video filenames (recovers cleanly if AniList matched an alternate title!)
    for ep in &series.episodes {
        if let Some(ref fname) = ep.filename {
            let parsed_t = crate::media_parser::parse_media_name(fname).title;
            let trimmed = parsed_t.trim();
            if trimmed.len() >= 3
                && !base_queries.iter().any(|q| q.eq_ignore_ascii_case(trimmed))
            {
                base_queries.push(trimmed.to_string());
            }
        }
    }

    let is_special_file = |name: &str| -> bool { crate::library::is_extra_or_special_filename(name) };
    let score_candidate = |rel: &str, prio: u8, video_name: &str| -> i32 {
        let rlow = rel.to_ascii_lowercase();
        let vlow = video_name.to_ascii_lowercase();
        let mut s = (prio as i32) * 10;
        let vid_bd = vlow.contains("bd") || vlow.contains("bluray") || vlow.contains("blu-ray");
        let sub_bd = rlow.contains("bd") || rlow.contains("bluray") || rlow.contains("blu-ray");
        let vid_web = vlow.contains("web") || vlow.contains("netflix") || vlow.contains("nf");
        let sub_web = rlow.contains("web") || rlow.contains("netflix") || rlow.contains("nf");
        if vid_bd && sub_bd {
            s += 35;
        }
        if vid_web && sub_web {
            s += 25;
        }
        if !is_special_file(video_name) && is_special_file(rel) {
            s -= 60;
        }
        if is_recap_or_half_ep_filename(rel) && !is_recap_or_half_ep_filename(video_name) {
            s -= 500;
        }
        if rlow.contains("netflix") {
            s += 20;
        }
        if rlow.contains("retimed from netflix") || rlow.contains("[fixed]") {
            s += 15;
        }
        // Strongly penalize explicit non-Japanese language tags
        let p = crate::media_parser::parse_media_name(rel);
        let vp = crate::media_parser::parse_media_path(None, video_name);
        if let (Some(cs), Some(vs)) = (p.season, vp.season) {
            if cs > 0 && vs > 0 {
                if cs == vs {
                    s += 15;
                } else {
                    s -= 120;
                }
            }
        }
        if let Some(ref lang) = p.sub_lang_hint {
            if lang == "ja" {
                s += 15;
            } else {
                s -= 200;
            }
        }
        s
    };

    let available_eps: Vec<&crate::models::Episode> = series.episodes.iter().filter(|e| e.available).collect();
    let total_episodes = available_eps.len();
    let is_live = matches!(
        cached_meta.media_type.as_str(),
        "live_action" | "live_movie" | "drama" | "live_tv"
    );
    let is_movie = matches!(
        cached_meta.media_type.as_str(),
        "anime_movie" | "live_movie" | "movie"
    ) || (!cached_meta.franchise_seasons.is_empty()
        && cached_meta
            .franchise_seasons
            .iter()
            .all(|fe| fe.format == "MOVIE"));

    // CRITICAL FIX: Compute `season_min_ep` across ALL available episodes of each season
    // (NOT just the remaining unmatched episodes!) so multi-window batches NEVER shift episode numbers!
    let mut all_season_min_ep: BTreeMap<u32, u32> = BTreeMap::new();
    for ep in &available_eps {
        if let Some(ref fname) = ep.filename {
            let parsed = crate::media_parser::parse_media_path(None, fname);
            let s = parsed.effective_season();
            if s >= 1 {
                if let Some(e) = parsed.episode {
                    if e > 0 {
                        all_season_min_ep
                            .entry(s)
                            .and_modify(|m| *m = (*m).min(e))
                            .or_insert(e);
                    }
                }
            }
        }
    }

    let mut downloaded = 0usize;
    let mut skipped_existing = 0usize;
    let mut saved_files = Vec::new();
    let mut warnings: Vec<String> = Vec::new();
    let mut episode_results: Vec<EpisodeSubOutcome> = Vec::new();
    let mut matched_folders: Vec<String> = Vec::new();
    let mut used_jimaku = false;
    let mut used_kitsunekko = false;
    let mut last_category = "anime_tv".to_string();
    let mut best_score = 0.0f64;

    let mut by_season: BTreeMap<u32, Vec<&crate::models::Episode>> = BTreeMap::new();
    for ep in &available_eps {
        let Some(ref fname) = ep.filename else { continue };
        let parsed_ep = crate::media_parser::parse_media_path(None, fname);
        if parsed_ep.skip_by_default {
            continue;
        }
        if ep.has_subtitles {
            // Fast-path: do NOT re-stream gigabytes of already-subtitled R2 MKVs here!
            // Newly downloaded subs are synced on download below, and existing local subs
            // are synced in Stage 2's dedicated auto-time pass (which respects .subs_orig & force_resync).
            skipped_existing += 1;
            episode_results.push(EpisodeSubOutcome {
                episode_id: ep.id.clone(),
                season: ep.season,
                episode_num: ep.number,
                status: "existing".into(),
                source: "existing".into(),
                matched_folder: String::new(),
                subtitle_file: ep.subtitle_file.clone(),
                sync: None,
                error: None,
            });
            continue;
        }
        by_season.entry(ep.season).or_default().push(ep);
    }

    if by_season.is_empty() {
        return Ok(MatchSubtitlesResult {
            anime_id: series.id.clone(),
            matched_folder: String::new(),
            category: last_category,
            score: 1.0,
            downloaded,
            skipped_existing,
            total_episodes,
            files: saved_files,
            source: "existing".into(),
            warnings,
            episode_results,
        });
    }

    // Track which episodes still need subs after Jimaku so Kitsunekko fills any remainder
    let mut matched_ep_ids: HashSet<String> = HashSet::new();

    // ---- SOURCE 2A: JIMAKU.CC (when API key configured) ----
    if let Some(jkey) = jimaku_api_key.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        for (&season_num, season_eps) in &by_season {
            let mut al_ids: Vec<u64> = cached_meta
                .franchise_seasons
                .iter()
                .filter(|fe| {
                    if season_num == 0 {
                        matches!(fe.format.as_str(), "MOVIE" | "OVA" | "SPECIAL")
                    } else {
                        fe.season_num == season_num
                    }
                })
                .map(|fe| fe.anilist_id)
                .filter(|&id| id > 0)
                .collect();
            if al_ids.is_empty() && season_num <= 1 && cached_meta.anilist_root_id > 0 {
                al_ids.push(cached_meta.anilist_root_id);
            }
            match fetch_jimaku_candidates(jkey, &al_ids, &base_queries) {
                Ok((cands, jnames)) => {
                    for jn in jnames {
                        if !matched_folders.contains(&jn) {
                            matched_folders.push(jn);
                        }
                    }
                    struct JimakuPackItem {
                        name: String,
                        ext: String,
                        prio: u8,
                        url: String,
                        pre_bytes: Option<Vec<u8>>,
                        pack_key: String,
                    }
                    let mut by_ep: BTreeMap<u32, Vec<JimakuPackItem>> = BTreeMap::new();
                    let mut all_jimaku_subs: Vec<JimakuPackItem> = Vec::new();
                    for c in &cands {
                        if !c.is_archive {
                            if is_recap_or_half_ep_filename(&c.name) {
                                continue;
                            }
                            // Never let an explicitly mismatched season tag (e.g. S02E01 inside S1 Jimaku entry) poison this season!
                            if !is_movie && season_num >= 1 {
                                if let Some(cs) = crate::media_parser::parse_media_name(&c.name).season {
                                    if cs > 0 && cs != season_num {
                                        continue;
                                    }
                                }
                            }
                            let pk = subtitle_pack_key(&c.name, None);
                            let item = JimakuPackItem {
                                name: c.name.clone(),
                                ext: c.ext.clone(),
                                prio: c.prio,
                                url: c.url.clone(),
                                pre_bytes: None,
                                pack_key: pk,
                            };
                            if let Some(en) = c.ep_num {
                                by_ep.entry(en).or_default().push(item);
                            } else {
                                all_jimaku_subs.push(item);
                            }
                        }
                    }
                    // Always inspect & unpack up to 4 season subtitle archives (.zip/.7z/.rar) so multi-pack
                    // dual-act audio scoring can compare ZIP packs alongside loose files (skipping bitmap SUP packs)!
                    let mut arc_cands: Vec<&JimakuFileCand> = cands
                        .iter()
                        .filter(|x| x.is_archive && !is_bitmap_sub_archive(&x.name))
                        .collect();
                    arc_cands.sort_by_key(|a| {
                        let low = a.name.to_ascii_lowercase();
                        let mut sc = 0i32;
                        if low.contains("bd") || low.contains("bluray") { sc += 25; }
                        if low.contains("retimed") || low.contains("fixed") { sc += 20; }
                        if low.contains("ja") || low.contains("jp") { sc += 10; }
                        -sc
                    });
                    for c in arc_cands.into_iter().take(4) {
                        if let Ok(arc_bytes) = https_get_bytes_with_auth(&c.url, Some(jkey)) {
                            if let Ok(extracted) = extract_subtitles_from_archive_bytes(&c.name, &arc_bytes) {
                                for (rel, ext, bytes) in extracted {
                                    let prio = sub_ext_priority(&ext);
                                    if prio == 0 || is_recap_or_half_ep_filename(&rel) {
                                        continue;
                                    }
                                    if season_num >= 1 {
                                        if let Some(cs) = crate::media_parser::parse_media_name(&rel).season {
                                            if cs > 0 && cs != season_num {
                                                continue;
                                            }
                                        }
                                    }
                                    let pk = subtitle_pack_key(&rel, Some(&c.name));
                                    let item = JimakuPackItem {
                                        name: rel.clone(),
                                        ext,
                                        prio,
                                        url: String::new(),
                                        pre_bytes: Some(bytes),
                                        pack_key: pk,
                                    };
                                    if let Some(en) = extract_episode_number(&rel) {
                                        by_ep.entry(en).or_default().push(item);
                                    } else {
                                        all_jimaku_subs.push(item);
                                    }
                                }
                            }
                        }
                    }

                    let season_min = all_season_min_ep.get(&season_num).copied().unwrap_or(1);
                    let min_key = by_ep.keys().next().copied().unwrap_or(1);

                    // ---- MULTI-PACK DUAL-ACT ACOUSTIC TOURNAMENT (Act 1 + Act 2 Eyecatch Verification!) ----
                    // Probe the first episode of this season ONCE against BOTH halves of the video audio,
                    // then score up to 8 distinct release packs/archives to pick the pack that stays locked
                    // across the ENTIRE episode (including the mid-episode ad break / eyecatch)!
                    let mut pack_bonus: HashMap<String, i32> = HashMap::new();
                    if let Some(probe_ep) = season_eps.first() {
                        if let Some(ref probe_fname) = probe_ep.filename {
                            let probe_media = media_input_resolver(probe_ep, &series_dir.join(probe_fname));
                            let probe_raw_ep = crate::media_parser::parse_media_path(None, probe_fname)
                                .episode
                                .unwrap_or(probe_ep.number);
                            let probe_rel_idx = if season_num >= 2 && season_min >= 10 && probe_raw_ep >= season_min {
                                probe_raw_ep - season_min + 1
                            } else {
                                probe_raw_ep
                            };
                            let mut probe_keys = vec![probe_rel_idx, probe_raw_ep];
                            if min_key >= 10 && probe_rel_idx >= 1 {
                                probe_keys.push(min_key + probe_rel_idx - 1);
                            }
                            probe_keys.sort_unstable();
                            probe_keys.dedup();

                            // Collect one representative candidate per distinct release pack for the probe episode
                            let mut rep_by_pack: HashMap<String, &JimakuPackItem> = HashMap::new();
                            for pk_ep in &probe_keys {
                                if let Some(cs) = by_ep.get(pk_ep) {
                                    for item in cs {
                                        rep_by_pack
                                            .entry(item.pack_key.clone())
                                            .and_modify(|cur| {
                                                if score_candidate(&item.name, item.prio, probe_fname)
                                                    > score_candidate(&cur.name, cur.prio, probe_fname)
                                                {
                                                    *cur = item;
                                                }
                                            })
                                            .or_insert(item);
                                    }
                                }
                            }
                            if rep_by_pack.len() > 1 {
                                if let Some(vad_probe) = crate::subs::extract_dual_act_vad(&probe_media, None) {
                                    let mut pack_reps: Vec<(String, &JimakuPackItem)> = rep_by_pack.into_iter().collect();
                                    pack_reps.sort_by_key(|(_, it)| -score_candidate(&it.name, it.prio, probe_fname));
                                    let mut scored_packs: Vec<(String, crate::subs::DualActPackScore)> = Vec::new();
                                    for (pk, item) in pack_reps.into_iter().take(8) {
                                        let bytes_opt = if let Some(ref b) = item.pre_bytes {
                                            Some(b.clone())
                                        } else {
                                            https_get_bytes_with_auth(&item.url, Some(jkey)).ok()
                                        };
                                        if let Some(bytes) = bytes_opt {
                                            if let Some(sc) = crate::subs::score_subtitle_bytes_dual_act(&vad_probe, &item.ext, &bytes) {
                                                scored_packs.push((pk, sc));
                                            }
                                        }
                                    }
                                    scored_packs.sort_by(|a, b| {
                                        b.1.composite
                                            .partial_cmp(&a.1.composite)
                                            .unwrap_or(std::cmp::Ordering::Equal)
                                    });
                                    for (rank, (pk, sc)) in scored_packs.iter().enumerate() {
                                        let mut bonus = match rank {
                                            0 => 300,
                                            1 => 170,
                                            2 => 80,
                                            _ => 0,
                                        };
                                        if sc.act2_delta.is_some() && sc.eyecatch_drift >= 1.5 {
                                            bonus -= 220;
                                        }
                                        pack_bonus.insert(pk.clone(), bonus);
                                    }
                                    if let Some((win_pk, win_sc)) = scored_packs.first() {
                                        warnings.push(format!(
                                            "S{} multi-pack check ({} packs): picked '{}' (Act1 {:+.1}s, Act2 {}s, drift {:.1}s)",
                                            season_num,
                                            scored_packs.len(),
                                            win_pk,
                                            win_sc.act1_delta,
                                            win_sc.act2_delta.map(|d| format!("{:+.1}", d)).unwrap_or_else(|| "n/a".into()),
                                            win_sc.eyecatch_drift
                                        ));
                                    }
                                }
                            }
                        }
                    }

                    for ep in season_eps {
                        let Some(ref fname) = ep.filename else { continue };
                        let raw_ep = crate::media_parser::parse_media_path(None, fname)
                            .episode
                            .unwrap_or(ep.number);
                        let rel_idx = if season_num >= 2 && season_min >= 10 && raw_ep >= season_min {
                            raw_ep - season_min + 1
                        } else {
                            raw_ep
                        };
                        let mut cand_refs: Vec<&JimakuPackItem> = Vec::new();
                        let mut ep_keys = vec![rel_idx, raw_ep];
                        if min_key >= 10 && rel_idx >= 1 {
                            ep_keys.push(min_key + rel_idx - 1);
                        }
                        ep_keys.sort_unstable();
                        ep_keys.dedup();
                        for ek in ep_keys {
                            if let Some(cs) = by_ep.get(&ek) {
                                cand_refs.extend(cs.iter());
                            }
                        }
                        if is_movie || total_episodes == 1 || season_num == 0 {
                            cand_refs.extend(all_jimaku_subs.iter());
                        }
                        let picked = cand_refs.into_iter().max_by_key(|x| {
                            score_candidate(&x.name, x.prio, fname)
                                + pack_bonus.get(&x.pack_key).copied().unwrap_or(0)
                        });

                        let Some(item) = picked else {
                            continue;
                        };
                        let cand_name = &item.name;
                        let ext = &item.ext;
                        let bytes_res = if let Some(ref b) = item.pre_bytes {
                            Ok(b.clone())
                        } else {
                            https_get_bytes_with_auth(&item.url, Some(jkey))
                        };
                        match bytes_res {
                            Ok(bytes) if !bytes.is_empty() => {
                                let stem = Path::new(fname)
                                    .file_stem()
                                    .and_then(|s| s.to_str())
                                    .unwrap_or(&ep.id);
                                let out_name = format!("{}.{}", stem, ext);
                                let out_path = series_dir.join(&out_name);
                                if let Some(parent) = out_path.parent() {
                                    let _ = fs::create_dir_all(parent);
                                }
                                if fs::write(&out_path, &bytes).is_ok() {
                                    // Verify genuine human Japanese content before keeping!
                                    let is_jp = crate::subs::is_japanese_subtitle_file(&out_path)
                                        .map(|(ok, _, _)| ok)
                                        .unwrap_or(false);
                                    if !is_jp {
                                        let _ = fs::remove_file(&out_path);
                                        warnings.push(format!(
                                            "Rejected non-JP Jimaku candidate '{}' for {}",
                                            cand_name, ep.id
                                        ));
                                        continue;
                                    }
                                    if let Some(ai_reason) = crate::subs::is_suspected_ai_subtitle_file(&out_path) {
                                        let _ = fs::remove_file(&out_path);
                                        warnings.push(format!(
                                            "Rejected suspected AI/Whisper Jimaku candidate '{}' for {} ({})",
                                            cand_name, ep.id, ai_reason
                                        ));
                                        continue;
                                    }
                                    let media_input = media_input_resolver(ep, &series_dir.join(fname));
                                    let sync_rep = crate::subs::auto_sync_subtitles_detailed(&media_input, &out_path, None);
                                    let final_sub_name = sync_rep
                                        .output_path
                                        .as_deref()
                                        .and_then(|p| Path::new(p).strip_prefix(&series_dir).ok())
                                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                                        .unwrap_or_else(|| out_name.clone());
                                    downloaded += 1;
                                    used_jimaku = true;
                                    best_score = 1.0;
                                    saved_files.push(final_sub_name.clone());
                                    matched_ep_ids.insert(ep.id.clone());
                                    episode_results.push(EpisodeSubOutcome {
                                        episode_id: ep.id.clone(),
                                        season: ep.season,
                                        episode_num: ep.number,
                                        status: "matched".into(),
                                        source: "jimaku".into(),
                                        matched_folder: "jimaku.cc".into(),
                                        subtitle_file: Some(final_sub_name),
                                        sync: Some(sync_rep),
                                        error: None,
                                    });
                                }
                            }
                            Ok(_) => {}
                            Err(e) => warnings.push(format!("Jimaku download failed for {}: {}", ep.id, e)),
                        }
                    }
                }
                Err(e) => warnings.push(e),
            }
        }
    }

    // ---- SOURCE 2B: FRANCHISE-AWARE KITSUNEKKO MIRROR ----
    let need_kitsunekko = by_season
        .values()
        .flat_map(|v| v.iter())
        .any(|ep| !matched_ep_ids.contains(&ep.id));

    if need_kitsunekko {
        match load_or_fetch_index(app_root) {
            Err(e) => warnings.push(format!("Kitsunekko index load failed: {}", e)),
            Ok(idx) => {
                for (&season_num, season_eps) in &by_season {
                    let remaining: Vec<&crate::models::Episode> = season_eps
                        .iter()
                        .copied()
                        .filter(|ep| !matched_ep_ids.contains(&ep.id))
                        .collect();
                    if remaining.is_empty() {
                        continue;
                    }

                    let candidate_folders: Vec<(&KitsunekkoFolder, f64, Option<u32>)> =
                        if let Some(q) = query_override.map(|s| s.trim()).filter(|s| !s.is_empty()) {
                            best_folder_match(&[q.to_string()], &idx.folders)
                                .map(|(f, sc)| vec![(f, sc, None)])
                                .unwrap_or_default()
                        } else {
                            match_folders_for_season(
                                &base_queries,
                                &cached_meta.franchise_seasons,
                                season_num,
                                is_movie,
                                is_live,
                                &idx.folders,
                            )
                        };

                    if candidate_folders.is_empty() {
                        warnings.push(format!(
                            "No Kitsunekko folder matched Season {} for \"{}\"",
                            season_num,
                            base_queries.first().cloned().unwrap_or_default()
                        ));
                        continue;
                    }

                    // Aggregate subtitle blobs across ALL matched cour folders for this season
                    // (e.g. Mushoku Tensei S1 Cour 1 [1..11] + Part 2 [12..23]!)
                    struct KitBlob {
                        folder_cat: String,
                        folder_name: String,
                        rel_path: String,
                        ext: String,
                        prio: u8,
                        pre_bytes: Option<Vec<u8>>,
                        pack_key: String,
                    }

                    let mut by_ep: BTreeMap<u32, Vec<KitBlob>> = BTreeMap::new();
                    let mut all_subs: Vec<KitBlob> = Vec::new();
                    let mut cour_offset_acc: u32 = 0;

                    for (folder, score, part_hint) in candidate_folders {
                        if !matched_folders.contains(&folder.name) {
                            matched_folders.push(folder.name.clone());
                        }
                        last_category = folder.category.clone();
                        best_score = best_score.max(score);

                        let tree_items = match load_or_fetch_folder_tree(app_root, &folder.sha) {
                            Ok(t) => t,
                            Err(e) => {
                                warnings.push(format!("Kitsunekko tree '{}': {}", folder.name, e));
                                continue;
                            }
                        };

                        let mut folder_by_ep: BTreeMap<u32, Vec<KitBlob>> = BTreeMap::new();
                        let mut archive_blobs: Vec<String> = Vec::new();

                        for item in &tree_items {
                            if item.get("type").and_then(|v| v.as_str()) != Some("blob") {
                                continue;
                            }
                            let Some(rel) = item.get("path").and_then(|v| v.as_str()) else {
                                continue;
                            };
                            let ext = Path::new(rel)
                                .extension()
                                .and_then(|e| e.to_str())
                                .unwrap_or("")
                                .to_ascii_lowercase();
                            let prio = sub_ext_priority(&ext);
                            if prio > 0 {
                                if is_recap_or_half_ep_filename(rel) {
                                    continue;
                                }
                                let pk = subtitle_pack_key(rel, None);
                                let blob = KitBlob {
                                    folder_cat: folder.category.clone(),
                                    folder_name: folder.name.clone(),
                                    rel_path: rel.to_string(),
                                    ext: ext.clone(),
                                    prio,
                                    pre_bytes: None,
                                    pack_key: pk,
                                };
                                if let Some(ep_n) = extract_episode_number(rel) {
                                    folder_by_ep.entry(ep_n).or_default().push(blob);
                                } else {
                                    all_subs.push(blob);
                                }
                            } else if crate::media_parser::is_archive_ext(&ext) && !is_bitmap_sub_archive(rel) {
                                archive_blobs.push(rel.to_string());
                            }
                        }

                        // Always pull & inspect up to 4 season `.zip`/`.7z`/`.rar` archives (even when loose files exist!)
                        // so our Dual-Act acoustic tournament can compare multiple season packs against Act 1 + Act 2!
                        if !archive_blobs.is_empty() {
                            archive_blobs.sort_by_key(|a| {
                                let low = a.to_ascii_lowercase();
                                let mut sc = 0i32;
                                if low.contains("bd") || low.contains("bluray") { sc += 25; }
                                if low.contains("retimed") || low.contains("fixed") { sc += 20; }
                                if low.contains("ja") || low.contains("jp") { sc += 10; }
                                -sc
                            });
                            for arc_rel in archive_blobs.iter().take(4) {
                                let full_repo_path = format!("subtitles/{}/{}/{}", folder.category, folder.name, arc_rel);
                                let raw_url = format!(
                                    "https://raw.githubusercontent.com/{}/{}/main/{}",
                                    REPO_OWNER,
                                    REPO_NAME,
                                    encode_github_path(&full_repo_path)
                                );
                                if let Ok(ab) = https_get_bytes(&raw_url) {
                                    if let Ok(extracted) = extract_subtitles_from_archive_bytes(arc_rel, &ab) {
                                        for (erel, eext, ebytes) in extracted {
                                            let prio = sub_ext_priority(&eext);
                                            if prio == 0
                                                || is_recap_or_half_ep_filename(&erel)
                                                || crate::subs::is_suspected_ai_subtitle_filename(&erel)
                                            {
                                                continue;
                                            }
                                            let pk = subtitle_pack_key(&erel, Some(arc_rel));
                                            let blob = KitBlob {
                                                folder_cat: folder.category.clone(),
                                                folder_name: folder.name.clone(),
                                                rel_path: erel.clone(),
                                                ext: eext,
                                                prio,
                                                pre_bytes: Some(ebytes),
                                                pack_key: pk,
                                            };
                                            if let Some(ep_n) = extract_episode_number(&erel) {
                                                folder_by_ep.entry(ep_n).or_default().push(blob);
                                            } else {
                                                all_subs.push(blob);
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        // Handle Part 2 folders that restart numbering at 1 (e.g. `Part 2` has eps 1..12 while Part 1 had 1..11 -> shift to 12..23!)
                        let folder_min = folder_by_ep.keys().next().copied().unwrap_or(1);
                        let folder_max = folder_by_ep.keys().next_back().copied().unwrap_or(0);
                        let shift_cour = part_hint.unwrap_or(1) >= 2 && folder_min == 1 && cour_offset_acc > 0;
                        for (k, blobs) in folder_by_ep {
                            let target_k = if shift_cour { k + cour_offset_acc } else { k };
                            for b in blobs {
                                by_ep.entry(target_k).or_default().push(b);
                            }
                        }
                        if folder_max > 0 {
                            cour_offset_acc = cour_offset_acc.max(if shift_cour {
                                folder_max + cour_offset_acc
                            } else {
                                folder_max
                            });
                        }
                    }

                    let min_key = by_ep.keys().next().copied().unwrap_or(1);
                    let season_min_ep = all_season_min_ep.get(&season_num).copied().unwrap_or(1);

                    // ---- MULTI-PACK DUAL-ACT ACOUSTIC TOURNAMENT FOR KITSUNEKKO ----
                    let mut kit_pack_bonus: HashMap<String, i32> = HashMap::new();
                    if let Some(probe_ep) = remaining.first() {
                        if let Some(ref probe_fname) = probe_ep.filename {
                            let probe_media = media_input_resolver(probe_ep, &series_dir.join(probe_fname));
                            let ep_in_s = crate::media_parser::parse_media_path(None, probe_fname)
                                .episode
                                .unwrap_or(probe_ep.number);
                            let rel_i = if season_num >= 2 && season_min_ep >= 10 && ep_in_s >= season_min_ep {
                                ep_in_s - season_min_ep + 1
                            } else {
                                ep_in_s
                            };
                            let mut pkeys = vec![ep_in_s, rel_i];
                            if min_key >= 10 && rel_i >= 1 {
                                pkeys.push(min_key + rel_i - 1);
                            }
                            pkeys.sort_unstable();
                            pkeys.dedup();
                            let mut rep_by_pack: HashMap<String, &KitBlob> = HashMap::new();
                            for pk_ep in &pkeys {
                                if let Some(cs) = by_ep.get(pk_ep) {
                                    for b in cs {
                                        rep_by_pack
                                            .entry(b.pack_key.clone())
                                            .and_modify(|cur| {
                                                if score_candidate(&b.rel_path, b.prio, probe_fname)
                                                    > score_candidate(&cur.rel_path, cur.prio, probe_fname)
                                                {
                                                    *cur = b;
                                                }
                                            })
                                            .or_insert(b);
                                    }
                                }
                            }
                            if is_movie || total_episodes == 1 || season_num == 0 {
                                for b in &all_subs {
                                    // For movies, treat each distinct filename as its own candidate in the acoustic tournament!
                                    let mk = format!("movie:{}", b.rel_path.to_ascii_lowercase());
                                    rep_by_pack.entry(mk).or_insert(b);
                                }
                            }
                            if rep_by_pack.len() > 1 {
                                if let Some(vad_probe) = crate::subs::extract_dual_act_vad(&probe_media, None) {
                                    let mut pack_reps: Vec<(String, &KitBlob)> = rep_by_pack.into_iter().collect();
                                    pack_reps.sort_by_key(|(_, b)| -score_candidate(&b.rel_path, b.prio, probe_fname));
                                    let mut scored_packs: Vec<(String, crate::subs::DualActPackScore)> = Vec::new();
                                    for (pk, b) in pack_reps.into_iter().take(8) {
                                        let bytes_opt = if let Some(ref pre) = b.pre_bytes {
                                            Some(pre.clone())
                                        } else {
                                            let full_repo_path = format!(
                                                "subtitles/{}/{}/{}",
                                                b.folder_cat, b.folder_name, b.rel_path
                                            );
                                            let raw_url = format!(
                                                "https://raw.githubusercontent.com/{}/{}/main/{}",
                                                REPO_OWNER,
                                                REPO_NAME,
                                                encode_github_path(&full_repo_path)
                                            );
                                            https_get_bytes(&raw_url).ok()
                                        };
                                        if let Some(bytes) = bytes_opt {
                                            if let Some(sc) = crate::subs::score_subtitle_bytes_dual_act(&vad_probe, &b.ext, &bytes) {
                                                scored_packs.push((pk, sc));
                                            }
                                        }
                                    }
                                    scored_packs.sort_by(|a, b| {
                                        b.1.composite
                                            .partial_cmp(&a.1.composite)
                                            .unwrap_or(std::cmp::Ordering::Equal)
                                    });
                                    for (rank, (pk, sc)) in scored_packs.iter().enumerate() {
                                        let mut bonus = match rank {
                                            0 => 300,
                                            1 => 170,
                                            2 => 80,
                                            _ => 0,
                                        };
                                        if sc.act2_delta.is_some() && sc.eyecatch_drift >= 1.5 {
                                            bonus -= 220;
                                        }
                                        kit_pack_bonus.insert(pk.clone(), bonus);
                                    }
                                    if let Some((win_pk, win_sc)) = scored_packs.first() {
                                        warnings.push(format!(
                                            "S{} Kitsunekko multi-pack check ({} packs): picked '{}' (Act1 {:+.1}s, Act2 {}s, drift {:.1}s)",
                                            season_num,
                                            scored_packs.len(),
                                            win_pk,
                                            win_sc.act1_delta,
                                            win_sc.act2_delta.map(|d| format!("{:+.1}", d)).unwrap_or_else(|| "n/a".into()),
                                            win_sc.eyecatch_drift
                                        ));
                                    }
                                }
                            }
                        }
                    }

                    for ep in remaining {
                        let Some(ref fname) = ep.filename else { continue };
                        let ep_in_season = crate::media_parser::parse_media_path(None, fname)
                            .episode
                            .unwrap_or(ep.number);
                        // FIXED: Only rebase `rel_idx` when season >= 2 AND season's ALL-episode min >= 10!
                        let rel_idx = if season_num >= 2 && season_min_ep >= 10 && ep_in_season >= season_min_ep {
                            ep_in_season - season_min_ep + 1
                        } else {
                            ep_in_season
                        };

                        let mut cand_refs: Vec<&KitBlob> = Vec::new();
                        let mut ep_keys = vec![ep_in_season, rel_idx];
                        if min_key >= 10 && rel_idx >= 1 {
                            ep_keys.push(min_key + rel_idx - 1);
                        }
                        ep_keys.sort_unstable();
                        ep_keys.dedup();
                        for ek in ep_keys {
                            if let Some(cs) = by_ep.get(&ek) {
                                cand_refs.extend(cs.iter());
                            }
                        }
                        if is_movie || total_episodes == 1 || season_num == 0 {
                            cand_refs.extend(all_subs.iter());
                        }

                        let picked = cand_refs
                            .into_iter()
                            .max_by_key(|b| {
                                let mk = format!("movie:{}", b.rel_path.to_ascii_lowercase());
                                score_candidate(&b.rel_path, b.prio, fname)
                                    + kit_pack_bonus
                                        .get(&mk)
                                        .or_else(|| kit_pack_bonus.get(&b.pack_key))
                                        .copied()
                                        .unwrap_or(0)
                            });

                        let Some(blob) = picked else {
                            episode_results.push(EpisodeSubOutcome {
                                episode_id: ep.id.clone(),
                                season: ep.season,
                                episode_num: ep.number,
                                status: "missing".into(),
                                source: String::new(),
                                matched_folder: matched_folders.join(" + "),
                                subtitle_file: None,
                                sync: None,
                                error: Some(format!(
                                    "No episode {} found in Kitsunekko folder(s) [{}]",
                                    rel_idx,
                                    matched_folders.join(", ")
                                )),
                            });
                            continue;
                        };

                        let bytes_res = if let Some(ref b) = blob.pre_bytes {
                            Ok(b.clone())
                        } else {
                            let full_repo_path = format!(
                                "subtitles/{}/{}/{}",
                                blob.folder_cat, blob.folder_name, blob.rel_path
                            );
                            let raw_url = format!(
                                "https://raw.githubusercontent.com/{}/{}/main/{}",
                                REPO_OWNER,
                                REPO_NAME,
                                encode_github_path(&full_repo_path)
                            );
                            https_get_bytes(&raw_url)
                        };

                        match bytes_res {
                            Ok(bytes) if !bytes.is_empty() => {
                                // Place subtitle right next to the media file (preserving nested subdir if any!)
                                let media_rel = Path::new(fname);
                                let sub_rel_path = media_rel.with_extension(&blob.ext);
                                let out_name = sub_rel_path.to_string_lossy().replace('\\', "/");
                                let out_path = series_dir.join(&sub_rel_path);
                                if let Some(parent) = out_path.parent() {
                                    let _ = fs::create_dir_all(parent);
                                }
                                match fs::write(&out_path, &bytes) {
                                    Ok(()) => {
                                        if let Some(ai_reason) = crate::subs::is_suspected_ai_subtitle_file(&out_path) {
                                            let _ = fs::remove_file(&out_path);
                                            warnings.push(format!(
                                                "Rejected suspected AI/Whisper Kitsunekko file '{}' for {} ({})",
                                                blob.rel_path, ep.id, ai_reason
                                            ));
                                            continue;
                                        }
                                        let media_input = media_input_resolver(ep, &series_dir.join(fname));
                                        let sync_rep = crate::subs::auto_sync_subtitles_detailed(
                                            &media_input,
                                            &out_path,
                                            None,
                                        );
                                        let final_sub_name = sync_rep
                                            .output_path
                                            .as_deref()
                                            .and_then(|p| Path::new(p).strip_prefix(&series_dir).ok())
                                            .map(|p| p.to_string_lossy().replace('\\', "/"))
                                            .unwrap_or_else(|| out_name.clone());
                                        downloaded += 1;
                                        used_kitsunekko = true;
                                        saved_files.push(final_sub_name.clone());
                                        matched_ep_ids.insert(ep.id.clone());
                                        episode_results.push(EpisodeSubOutcome {
                                            episode_id: ep.id.clone(),
                                            season: ep.season,
                                            episode_num: ep.number,
                                            status: "matched".into(),
                                            source: "kitsunekko".into(),
                                            matched_folder: blob.folder_name.clone(),
                                            subtitle_file: Some(final_sub_name),
                                            sync: Some(sync_rep),
                                            error: None,
                                        });
                                    }
                                    Err(e) => {
                                        let msg = format!("Failed writing subtitle {}: {}", out_name, e);
                                        warnings.push(msg.clone());
                                        episode_results.push(EpisodeSubOutcome {
                                            episode_id: ep.id.clone(),
                                            season: ep.season,
                                            episode_num: ep.number,
                                            status: "error".into(),
                                            source: "kitsunekko".into(),
                                            matched_folder: blob.folder_name.clone(),
                                            subtitle_file: None,
                                            sync: None,
                                            error: Some(msg),
                                        });
                                    }
                                }
                            }
                            Ok(_) => {
                                warnings.push(format!("Empty subtitle payload from Kitsunekko for {}", ep.id));
                            }
                            Err(e) => {
                                warnings.push(format!("Download failed for {}: {}", ep.id, e));
                                episode_results.push(EpisodeSubOutcome {
                                    episode_id: ep.id.clone(),
                                    season: ep.season,
                                    episode_num: ep.number,
                                    status: "error".into(),
                                    source: "kitsunekko".into(),
                                    matched_folder: blob.folder_name.clone(),
                                    subtitle_file: None,
                                    sync: None,
                                    error: Some(e),
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    if matched_folders.is_empty() && downloaded == 0 {
        return Err(if !warnings.is_empty() {
            warnings.join(" | ")
        } else {
            format!(
                "No close match found in Jimaku/Kitsunekko for \"{}\"",
                base_queries.first().cloned().unwrap_or_default()
            )
        });
    }

    let source = match (used_jimaku, used_kitsunekko) {
        (true, true) => "mixed",
        (true, false) => "jimaku",
        (false, true) => "kitsunekko",
        (false, false) => "",
    }
    .to_string();

    Ok(MatchSubtitlesResult {
        anime_id: series.id.clone(),
        matched_folder: matched_folders.join(" + "),
        category: last_category,
        score: best_score,
        downloaded,
        skipped_existing,
        total_episodes,
        files: saved_files,
        source,
        warnings,
        episode_results,
    })
}

// ================= AUTOMATIC ANIME METADATA, FRANCHISE GRAPH, EPISODE TITLES & COVER CACHE =================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct FranchiseEntry {
    pub anilist_id: u64,
    #[serde(default)]
    pub season_num: u32, // 1..N for TV seasons, 0 for Movie/OVA/Special
    #[serde(default)]
    pub part_num: Option<u32>,
    #[serde(default)]
    pub title_en: String,
    #[serde(default)]
    pub title_romaji: String,
    #[serde(default)]
    pub title_native: String,
    #[serde(default)]
    pub format: String, // "TV" | "TV_SHORT" | "ONA" | "MOVIE" | "OVA" | "SPECIAL"
    #[serde(default)]
    pub episodes: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SeriesCharacter {
    pub full_name: String,
    pub native: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub aliases: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CachedSeriesMeta {
    #[serde(default)]
    pub anilist_root_id: u64,
    #[serde(default)]
    pub tvmaze_id: u64,
    #[serde(default)]
    pub imdb_id: String,
    #[serde(default)]
    pub media_type: String,
    #[serde(default)]
    pub source_db: String,
    #[serde(default)]
    pub year: Option<u32>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub romaji_title: String,
    #[serde(default)]
    pub jp_title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub episodes: BTreeMap<String, String>, // key: "season:episode" e.g. "1:13" -> "Metaphysics Necrosis"
    #[serde(default)]
    pub characters: Vec<SeriesCharacter>,
    #[serde(default)]
    pub franchise_seasons: Vec<FranchiseEntry>,
}

/// Strictly converts a single-word Japanese Romaji nickname (e.g. "Daru" -> "ダル", "Mayushii" -> "マユシー",
/// "Kurisu" -> "クリス", "Baki" -> "バキ") into Katakana + Hiragana.
/// Rejects English words with non-Japanese consonant clusters (e.g. "Assistant", "Scientist", "Zombie").
fn romaji_nickname_to_kana(raw: &str) -> Option<(String, String)> {
    let clean = raw.trim();
    if clean.len() < 3 || clean.len() > 14 || !clean.chars().all(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let s = clean.to_ascii_lowercase();
    let bytes = s.as_bytes();
    let mut i = 0;
    let mut kata = String::new();
    let mut hira = String::new();

    const TABLE: &[(&str, &str, &str)] = &[
        ("kya", "キャ", "きゃ"), ("kyu", "キュ", "きゅ"), ("kyo", "キョ", "きょ"),
        ("sha", "シャ", "しゃ"), ("shu", "シュ", "しゅ"), ("sho", "ショ", "しょ"),
        ("sya", "シャ", "しゃ"), ("syu", "シュ", "しゅ"), ("syo", "ショ", "しょ"),
        ("cha", "チャ", "ちゃ"), ("chu", "チュ", "ちゅ"), ("cho", "チョ", "ちょ"),
        ("tya", "チャ", "ちゃ"), ("tyu", "チュ", "ちゅ"), ("tyo", "チョ", "ちょ"),
        ("nya", "ニャ", "にゃ"), ("nyu", "ニュ", "にゅ"), ("nyo", "ニョ", "にょ"),
        ("hya", "ヒャ", "ひゃ"), ("hyu", "ヒュ", "ひゅ"), ("hyo", "ヒョ", "ひょ"),
        ("mya", "ミャ", "みゃ"), ("myu", "ミュ", "みゅ"), ("myo", "ミョ", "みょ"),
        ("rya", "リャ", "りゃ"), ("ryu", "リュ", "りゅ"), ("ryo", "リョ", "りょ"),
        ("gya", "ギャ", "ぎゃ"), ("gyu", "ギュ", "ぎゅ"), ("gyo", "ギョ", "ぎょ"),
        ("bya", "ビャ", "びゃ"), ("byu", "ビュ", "びゅ"), ("byo", "ビョ", "びょ"),
        ("pya", "ピャ", "ぴゃ"), ("pyu", "ピュ", "ぴゅ"), ("pyo", "ピョ", "ぴょ"),
        ("shi", "シ", "し"), ("chi", "チ", "ち"), ("tsu", "ツ", "つ"),
        ("ja", "ジャ", "じゃ"), ("ju", "ジュ", "じゅ"), ("jo", "ジョ", "じょ"),
        ("fa", "ファ", "ふぁ"), ("fi", "フィ", "ふぃ"), ("fe", "フェ", "ふぇ"), ("fo", "フォ", "ふぉ"),
        ("ka", "カ", "か"), ("ki", "キ", "き"), ("ku", "ク", "く"), ("ke", "ケ", "け"), ("ko", "コ", "こ"),
        ("sa", "サ", "さ"), ("si", "シ", "し"), ("su", "ス", "す"), ("se", "セ", "せ"), ("so", "ソ", "そ"),
        ("ta", "タ", "た"), ("ti", "チ", "ち"), ("tu", "ツ", "つ"), ("te", "テ", "て"), ("to", "ト", "と"),
        ("na", "ナ", "な"), ("ni", "ニ", "に"), ("nu", "ヌ", "ぬ"), ("ne", "ネ", "ね"), ("no", "ノ", "の"),
        ("ha", "ハ", "は"), ("hi", "ヒ", "ひ"), ("fu", "フ", "ふ"), ("hu", "フ", "ふ"), ("he", "ヘ", "へ"), ("ho", "ホ", "ほ"),
        ("ma", "マ", "ま"), ("mi", "ミ", "み"), ("mu", "ム", "む"), ("me", "メ", "め"), ("mo", "モ", "も"),
        ("ya", "ヤ", "や"), ("yu", "ユ", "ゆ"), ("yo", "ヨ", "よ"),
        ("ra", "ラ", "ら"), ("ri", "リ", "り"), ("ru", "ル", "る"), ("re", "レ", "れ"), ("ro", "ロ", "ろ"),
        ("wa", "ワ", "わ"), ("wo", "ヲ", "を"),
        ("ga", "ガ", "が"), ("gi", "ギ", "ぎ"), ("gu", "グ", "ぐ"), ("ge", "ゲ", "げ"), ("go", "ゴ", "ご"),
        ("za", "ザ", "ざ"), ("ji", "ジ", "じ"), ("zi", "ジ", "じ"), ("zu", "ズ", "ず"), ("ze", "ゼ", "ぜ"), ("zo", "ゾ", "ぞ"),
        ("da", "ダ", "だ"), ("di", "ヂ", "ぢ"), ("du", "ヅ", "づ"), ("de", "デ", "で"), ("do", "ド", "ど"),
        ("ba", "バ", "ば"), ("bi", "ビ", "び"), ("bu", "ブ", "ぶ"), ("be", "ベ", "べ"), ("bo", "ボ", "ぼ"),
        ("pa", "パ", "ぱ"), ("pi", "ピ", "ぴ"), ("pu", "プ", "ぷ"), ("pe", "ペ", "ぺ"), ("po", "ポ", "ぽ"),
        ("a", "ア", "あ"), ("i", "イ", "い"), ("u", "ウ", "う"), ("e", "エ", "え"), ("o", "オ", "お"),
    ];

    while i < bytes.len() {
        let rest = &s[i..];
        // Geminate consonant (sokuon っ/ッ), e.g., "tt", "kk", "pp", "ss"
        if rest.len() >= 2
            && bytes[i] == bytes[i + 1]
            && !matches!(bytes[i], b'a' | b'i' | b'u' | b'e' | b'o' | b'n')
        {
            kata.push('ッ');
            hira.push('っ');
            i += 1;
            continue;
        }
        let mut matched = false;
        for &(rom, kt, hr) in TABLE {
            if rest.starts_with(rom) {
                kata.push_str(kt);
                hira.push_str(hr);
                i += rom.len();
                matched = true;
                break;
            }
        }
        if matched {
            continue;
        }
        // Moraic 'n' before consonant or end of word
        if bytes[i] == b'n' {
            let next_is_vowel_or_y = bytes
                .get(i + 1)
                .map(|b| matches!(b, b'a' | b'i' | b'u' | b'e' | b'o' | b'y'))
                .unwrap_or(false);
            if !next_is_vowel_or_y {
                kata.push('ン');
                hira.push('ん');
                i += 1;
                continue;
            }
        }
        return None;
    }

    if kata.chars().count() < 2 {
        return None;
    }
    Some((kata, hira))
}

fn clean_anilist_description(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    // Strip trailing "(Source: ...)" boilerplate & collapse extra newlines
    let trimmed = if let Some(idx) = out.rfind("(Source:") {
        out[..idx].trim()
    } else {
        out.trim()
    };
    trimmed
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("\r\n", "\n")
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

fn is_jp_name_char(c: char) -> bool {
    ('\u{3040}'..='\u{309F}').contains(&c)
        || ('\u{30A0}'..='\u{30FF}').contains(&c)
        || ('\u{4E00}'..='\u{9FFF}').contains(&c)
        || c == '々'
        || c == 'ー'
}

fn is_kanji_ch(c: char) -> bool {
    ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々'
}

/// Extracts all Japanese name variants (full name, surname, given name, Japanese aliases, and
/// common 2-kanji surname+given contractions like 岡部倫太郎 -> 岡倫) for tokenizer + dictionary!
fn extract_character_jp_aliases(native: &str, alternatives: &[String]) -> Vec<String> {
    let mut set: HashSet<String> = HashSet::new();
    let mut add = |s: &str| {
        let clean: String = s.trim().chars().filter(|c| !c.is_whitespace()).collect();
        if clean.chars().count() >= 2 && clean.chars().all(is_jp_name_char) {
            set.insert(clean);
        }
    };

    let nat_trim = native.trim();
    if !nat_trim.is_empty() {
        add(nat_trim);
        // Split on whitespace or interpunct ・
        let parts: Vec<&str> = nat_trim
            .split(|c: char| c.is_whitespace() || c == '・' || c == '　')
            .filter(|p| !p.is_empty())
            .collect();
        if parts.len() >= 2 {
            for p in &parts {
                add(p);
            }
            // Add 2-kanji contraction of surname[0] + given[0] (e.g., 岡部 倫太郎 -> 岡倫)
            if let (Some(c1), Some(c2)) = (parts[0].chars().next(), parts[1].chars().next()) {
                if is_kanji_ch(c1) && is_kanji_ch(c2) {
                    add(&format!("{}{}", c1, c2));
                }
            }
        } else {
            let chars: Vec<char> = nat_trim.chars().collect();
            // Script boundary split: Kanji surname + Kana given name (e.g., 椎名まゆり -> 椎名, まゆり; 漆原るか -> 漆原, るか)
            if let Some(split_idx) = chars.iter().position(|c| !is_kanji_ch(*c)) {
                if split_idx >= 2 && chars.len() - split_idx >= 2 {
                    let sur: String = chars[..split_idx].iter().collect();
                    let giv: String = chars[split_idx..].iter().collect();
                    add(&sur);
                    add(&giv);
                }
            } else if chars.len() == 4 || chars.len() == 5 {
                // Classic Japanese 2-kanji surname + 2/3-kanji given name (e.g. 岡部倫太郎, 牧瀬紅莉栖, 桐生萌郁, 範馬刃牙, 範馬勇次郎, 愚地独歩)
                let sur: String = chars[..2].iter().collect();
                let giv: String = chars[2..].iter().collect();
                add(&sur);
                add(&giv);
                // Common nickname contraction: 1st kanji of surname + 1st kanji of given name (岡部倫太郎 -> 岡倫)
                add(&format!("{}{}", chars[0], chars[2]));
            }
        }
    }

    // Extract Japanese substrings AND clean single-word Romaji nicknames (e.g. "Daru" -> ダル, "Mayushii" -> マユシー/まゆしぃ)
    for alt in alternatives {
        if let Some((kata, hira)) = romaji_nickname_to_kana(alt) {
            add(&kata);
            add(&hira);
            // Also support elongated-i nickname variants (Mayushii -> まゆしぃ / マユシー)
            if hira.ends_with("しい") {
                add(&format!("{}しぃ", hira.trim_end_matches("しい")));
                add(&format!("{}シー", kata.trim_end_matches("シイ")));
            }
        }
        let mut run = String::new();
        for ch in alt.chars() {
            if is_jp_name_char(ch) {
                run.push(ch);
            } else {
                if !run.is_empty() {
                    add(&run);
                    // Also split 5-char chuunibyou/compound aliases like 鳳凰院凶真 -> 鳳凰院 + 凶真
                    let rc: Vec<char> = run.chars().collect();
                    if rc.len() == 5 && rc.iter().all(|c| is_kanji_ch(*c)) {
                        add(&rc[..3].iter().collect::<String>());
                        add(&rc[3..].iter().collect::<String>());
                    } else if rc.len() == 4 && rc.iter().all(|c| is_kanji_ch(*c)) {
                        add(&rc[..2].iter().collect::<String>());
                        add(&rc[2..].iter().collect::<String>());
                    }
                    run.clear();
                }
            }
        }
        if !run.is_empty() {
            add(&run);
            let rc: Vec<char> = run.chars().collect();
            if rc.len() == 5 && rc.iter().all(|c| is_kanji_ch(*c)) {
                add(&rc[..3].iter().collect::<String>());
                add(&rc[3..].iter().collect::<String>());
            } else if rc.len() == 4 && rc.iter().all(|c| is_kanji_ch(*c)) {
                add(&rc[..2].iter().collect::<String>());
                add(&rc[2..].iter().collect::<String>());
            }
        }
    }

    let mut out: Vec<String> = set.into_iter().collect();
    out.sort_by(|a, b| b.chars().count().cmp(&a.chars().count()).then_with(|| a.cmp(b)));
    out
}

/// Public helper so `media_db` can generate JP kana aliases for TVMaze/IMDb live-action casts too.
pub(crate) fn extract_character_jp_aliases_public(native_name: &str, alts: &[String]) -> Vec<String> {
    extract_character_jp_aliases(native_name, alts)
}

/// Loads cached character cast for a series from `media/<anime_id>/series_meta.json`
/// with an in-memory mtime cache so hover lookups never re-read or re-parse JSON from disk!
pub fn load_series_characters(media_root: &Path, anime_id: &str) -> Vec<SeriesCharacter> {
    use std::sync::{OnceLock, RwLock};
    static CAST_CACHE: OnceLock<RwLock<HashMap<PathBuf, (u64, Vec<SeriesCharacter>)>>> = OnceLock::new();
    let meta_path = media_root.join(anime_id).join("series_meta.json");
    let sig = fs::metadata(&meta_path)
        .ok()
        .map(|m| {
            let mt = m
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            m.len().wrapping_mul(31) ^ mt
        })
        .unwrap_or(0);
    let cache = CAST_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(r) = cache.read() {
        if let Some((cached_sig, chars)) = r.get(&meta_path) {
            if *cached_sig == sig {
                return chars.clone();
            }
        }
    }
    let chars = if sig == 0 {
        Vec::new()
    } else {
        fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str::<CachedSeriesMeta>(&s).ok())
            .map(|m| m.characters)
            .unwrap_or_default()
    };
    if let Ok(mut w) = cache.write() {
        if w.len() >= 256 {
            w.clear();
        }
        w.insert(meta_path, (sig, chars.clone()));
    }
    chars
}

#[cfg(not(windows))]
pub fn https_post_json(url: &str, body_json: &str) -> Result<Value, String> {
    use std::process::Command;
    let out = Command::new("/usr/bin/curl")
        .args([
            "-sSL",
            "--fail",
            "--max-time",
            "10",
            "-X",
            "POST",
            "-H",
            "Content-Type: application/json",
            "-H",
            "Accept: application/json",
            "-H",
            "User-Agent: Mingo-Kiku/1.0",
            "-d",
            body_json,
            url,
        ])
        .output()
        .map_err(|e| format!("curl POST failed: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "HTTP POST {} failed: {}",
            url,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("Invalid JSON: {}", e))
}

#[cfg(windows)]
pub fn https_post_json(_url: &str, _body_json: &str) -> Result<Value, String> {
    Err("AniList POST skipped on windows; using TVMaze GET".into())
}

pub(crate) fn build_clean_anilist_queries(raw_title: &str, slug: &str) -> Vec<String> {
    let raw = if !raw_title.trim().is_empty() {
        raw_title.trim().to_string()
    } else {
        slug.replace('-', " ")
    };
    let cleaned_chars: String = raw
        .replace('.', " ")
        .replace('_', " ")
        .replace('+', " ")
        .replace('~', " ")
        .replace('-', " ");
    let mut kept: Vec<&str> = Vec::new();
    for w in cleaned_chars.split_whitespace() {
        let low = w.to_ascii_lowercase();
        let is_season = low.starts_with('s')
            && low.len() >= 2
            && low.len() <= 3
            && low[1..].chars().all(|c| c.is_ascii_digit());
        let is_num = low.len() <= 4 && low.chars().all(|c| c.is_ascii_digit()) && !kept.is_empty();
        let is_noise = is_season
            || is_num
            || matches!(
                low.as_str(),
                "sp" | "ova" | "oad" | "ona" | "special" | "specials" | "season" | "seasons"
                    | "complete" | "batch" | "part" | "cour" | "bd" | "bdrip" | "bluray"
                    | "1080p" | "720p" | "2160p" | "dual" | "subs" | "sub" | "dub" | "raw"
                    | "web" | "x264" | "x265" | "hevc" | "10bit" | "flac" | "opus"
            );
        if is_noise && !kept.is_empty() {
            break;
        }
        kept.push(w);
    }
    let mut out: Vec<String> = Vec::new();
    let clean = kept.join(" ").trim().to_string();
    if !clean.is_empty() {
        out.push(clean.clone());
    }
    // Progressive shorter prefix fallback if full title has extra torrent suffixes
    if kept.len() > 3 {
        let p3 = kept[..3].join(" ");
        if !out.contains(&p3) {
            out.push(p3);
        }
    }
    if kept.len() > 2 {
        let p2 = kept[..2].join(" ");
        if !out.contains(&p2) {
            out.push(p2);
        }
    }
    if !raw.is_empty() && !out.contains(&raw) {
        out.push(raw);
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CanonicalAnilistIdentity {
    pub anilist_root_id: u64,
    pub canonical_slug: String,
    pub title_en: String,
    pub title_romaji: String,
    pub title_native: String,
    #[serde(default)]
    pub format: String,
    pub franchise_seasons: Vec<FranchiseEntry>,
}

fn fetch_anilist_by_id(id: u64) -> Option<serde_json::Value> {
    let body = serde_json::json!({
        "query": "query($id:Int){Media(id:$id,type:ANIME){id episodes startDate{year} format genres title{romaji english native} description(asHtml:false) coverImage{extraLarge large} streamingEpisodes{title} relations{edges{relationType node{id format episodes startDate{year} title{romaji english native}}}} characters(perPage:25,sort:[ROLE,RELEVANCE]){edges{role node{name{first last full native alternative}}}}}}",
        "variables": { "id": id }
    })
    .to_string();
    https_post_json("https://graphql.anilist.co", &body)
        .ok()
        .and_then(|v| v.pointer("/data/Media").cloned())
        .filter(|v| v.is_object())
}

/// Walks `PREQUEL` edges to find the canonical Season 1 root entry, then walks `SEQUEL` / `SIDE_STORY` / `MOVIE`
/// edges to map every season & cour (`Dr. STONE` -> `STONE WARS` -> `NEW WORLD` -> `NEW WORLD Part 2`,
/// `Mushoku Tensei` -> `Part 2` -> `Mushoku Tensei II`, `Baki` -> `Dai Raitaisai-hen`, etc.)!
fn build_franchise_from_media(initial: serde_json::Value) -> (serde_json::Value, Vec<FranchiseEntry>) {
    let mut root = initial;
    let mut visited_pre: HashSet<u64> = HashSet::new();
    // Walk up PREQUEL edges (up to 4 hops) when matched media is a TV sequel/cour
    for _ in 0..4 {
        let cur_id = root.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
        if cur_id == 0 || !visited_pre.insert(cur_id) {
            break;
        }
        let pre_id = root
            .pointer("/relations/edges")
            .and_then(|v| v.as_array())
            .and_then(|edges| {
                edges.iter().find_map(|e| {
                    let rtype = e.get("relationType").and_then(|v| v.as_str()).unwrap_or("");
                    let fmt = e.pointer("/node/format").and_then(|v| v.as_str()).unwrap_or("");
                    if rtype == "PREQUEL" && matches!(fmt, "TV" | "TV_SHORT" | "ONA") {
                        e.pointer("/node/id").and_then(|v| v.as_u64())
                    } else {
                        None
                    }
                })
            });
        let Some(pid) = pre_id else { break };
        if visited_pre.contains(&pid) {
            break;
        }
        if let Some(prev_media) = fetch_anilist_by_id(pid) {
            root = prev_media;
        } else {
            break;
        }
    }

    let make_entry = |m: &serde_json::Value, season_num: u32, part_num: Option<u32>| -> FranchiseEntry {
        FranchiseEntry {
            anilist_id: m.get("id").and_then(|v| v.as_u64()).unwrap_or(0),
            season_num,
            part_num,
            title_en: m.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
            title_romaji: m.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
            title_native: m.pointer("/title/native").and_then(|v| v.as_str()).unwrap_or("").trim().to_string(),
            format: m.get("format").and_then(|v| v.as_str()).unwrap_or("TV").to_string(),
            episodes: m.get("episodes").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
        }
    };

    let mut entries: Vec<FranchiseEntry> = Vec::new();
    let mut seen_ids: HashSet<u64> = HashSet::new();
    let root_id = root.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
    if root_id > 0 {
        seen_ids.insert(root_id);
        entries.push(make_entry(&root, 1, Some(1)));
    }

    // Collect immediate MOVIE / OVA / SPECIAL relations from root & walk SEQUEL chain up to 8 hops
    let mut cur_node = root.clone();
    let mut cur_season: u32 = 1;
    for _ in 0..8 {
        let mut next_sequel_id: Option<u64> = None;
        let mut next_is_part2 = false;
        if let Some(edges) = cur_node.pointer("/relations/edges").and_then(|v| v.as_array()) {
            for e in edges {
                let rtype = e.get("relationType").and_then(|v| v.as_str()).unwrap_or("");
                let Some(node) = e.get("node") else { continue };
                let nid = node.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                let fmt = node.get("format").and_then(|v| v.as_str()).unwrap_or("");
                if nid == 0 || seen_ids.contains(&nid) {
                    continue;
                }
                if rtype == "SEQUEL" && matches!(fmt, "TV" | "TV_SHORT" | "ONA") && next_sequel_id.is_none() {
                    let t_check = format!(
                        "{} {}",
                        node.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or(""),
                        node.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("")
                    )
                    .to_ascii_lowercase();
                    next_is_part2 = t_check.contains("part 2") || t_check.contains("cour 2") || t_check.contains("part ii");
                    next_sequel_id = Some(nid);
                } else if matches!(fmt, "MOVIE" | "OVA" | "SPECIAL")
                    && matches!(rtype, "SIDE_STORY" | "SEQUEL" | "SPIN_OFF" | "ALTERNATIVE")
                    && entries.len() < 24
                {
                    seen_ids.insert(nid);
                    entries.push(make_entry(node, 0, None));
                }
            }
        }
        let Some(sid) = next_sequel_id else { break };
        if !seen_ids.insert(sid) {
            break;
        }
        if let Some(seq_node) = fetch_anilist_by_id(sid) {
            if next_is_part2 {
                entries.push(make_entry(&seq_node, cur_season, Some(2)));
            } else {
                cur_season += 1;
                entries.push(make_entry(&seq_node, cur_season, Some(1)));
            }
            cur_node = seq_node;
        } else {
            break;
        }
    }

    (root, entries)
}

/// Resolves a parsed media/torrent title (+ optional alt titles) to its canonical AniList Season 1 root identity.
pub fn resolve_canonical_anilist_title(
    raw_title: &str,
    alt_titles: &[String],
) -> Option<CanonicalAnilistIdentity> {
    let mut queries = build_clean_anilist_queries(raw_title, "");
    for alt in alt_titles {
        let a = alt.trim();
        if !a.is_empty() && !queries.iter().any(|q| q.eq_ignore_ascii_case(a)) {
            queries.push(a.to_string());
        }
    }
    for q in queries.iter().take(4) {
        let anilist_body = serde_json::json!({
            "query": "query($s:String){Page(page:1,perPage:6){media(search:$s,type:ANIME,format_in:[TV,TV_SHORT,ONA,MOVIE]){id episodes startDate{year} format title{romaji english native} relations{edges{relationType node{id format episodes startDate{year} title{romaji english native}}}}}}}",
            "variables": { "s": q }
        })
        .to_string();
        let Ok(al) = https_post_json("https://graphql.anilist.co", &anilist_body) else {
            continue;
        };
        let Some(arr) = al.pointer("/data/Page/media").and_then(|v| v.as_array()) else {
            continue;
        };
        let best = arr
            .iter()
            .filter_map(|m| {
                let eng = m.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or("");
                let rom = m.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("");
                let nat = m.pointer("/title/native").and_then(|v| v.as_str()).unwrap_or("");
                let (ok_e, sim_e) = crate::media_db::strict_title_match(q, eng);
                let (ok_r, sim_r) = crate::media_db::strict_title_match(q, rom);
                let (ok_n, sim_n) = crate::media_db::strict_title_match(q, nat);
                if !(ok_e || ok_r || ok_n) {
                    return None;
                }
                let sim = sim_e.max(sim_r).max(sim_n);
                let fmt = m.get("format").and_then(|v| v.as_str()).unwrap_or("");
                let yr = m.pointer("/startDate/year").and_then(|v| v.as_i64()).unwrap_or(2099);
                let mut sc = (sim * 1000.0) as i64;
                if fmt == "TV" {
                    sc += 120;
                }
                sc += (2050 - yr).clamp(0, 60) * 2;
                Some((sc, m))
            })
            .max_by_key(|(sc, _)| *sc)
            .map(|(_, m)| m.clone());

        if let Some(m) = best {
            let (root, franchise) = build_franchise_from_media(m);
            let root_id = root.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
            let eng = root.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let rom = root.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let nat = root.pointer("/title/native").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
            let fmt = root.get("format").and_then(|v| v.as_str()).unwrap_or("TV").trim().to_string();
            let pref = if !eng.is_empty() { &eng } else if !rom.is_empty() { &rom } else { &nat };
            return Some(CanonicalAnilistIdentity {
                anilist_root_id: root_id,
                canonical_slug: crate::media_parser::deterministic_slug(pref),
                title_en: eng,
                title_romaji: rom,
                title_native: nat,
                format: fmt,
                franchise_seasons: franchise,
            });
        }
    }
    None
}

/// Strictly matches and populates AniList metadata into `meta`.
/// Returns `Some((changed, cover_url, is_movie))` ONLY when a strict title match succeeds.
pub(crate) fn fetch_anilist_strict_for_series(
    meta: &mut CachedSeriesMeta,
    queries: &[String],
    force_refresh: bool,
) -> Option<(bool, Option<String>, bool)> {
    let mut changed = false;
    let mut cover_url: Option<String> = None;
    let mut matched_media: Option<serde_json::Value> = None;

    if !force_refresh && meta.anilist_root_id > 0 && meta.franchise_seasons.is_empty() {
        matched_media = fetch_anilist_by_id(meta.anilist_root_id);
    }
    if matched_media.is_none() {
        for q in queries {
            let anilist_body = serde_json::json!({
                "query": "query($s:String){Page(page:1,perPage:8){media(search:$s,type:ANIME,format_in:[TV,TV_SHORT,ONA,MOVIE]){id episodes startDate{year} format genres title{romaji english native} description(asHtml:false) coverImage{extraLarge large} streamingEpisodes{title} relations{edges{relationType node{id format episodes startDate{year} title{romaji english native}}}} characters(perPage:25,sort:[ROLE,RELEVANCE]){edges{role node{name{first last full native alternative}}}}}}}",
                "variables": { "s": q }
            })
            .to_string();
            if let Ok(al) = https_post_json("https://graphql.anilist.co", &anilist_body) {
                if let Some(arr) = al.pointer("/data/Page/media").and_then(|v| v.as_array()) {
                    let q_low = q.to_ascii_lowercase();
                    let want_root = !q_low.contains("season") && !q_low.contains("final") && !q_low.contains("movie");
                    let best = arr
                        .iter()
                        .filter_map(|m| {
                            let eng = m.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or("");
                            let rom = m.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("");
                            let nat = m.pointer("/title/native").and_then(|v| v.as_str()).unwrap_or("");
                            let (ok_e, sim_e) = crate::media_db::strict_title_match(q, eng);
                            let (ok_r, sim_r) = crate::media_db::strict_title_match(q, rom);
                            let (ok_n, sim_n) = crate::media_db::strict_title_match(q, nat);
                            if !(ok_e || ok_r || ok_n) {
                                return None;
                            }
                            let sim = sim_e.max(sim_r).max(sim_n);
                            let fmt = m.get("format").and_then(|v| v.as_str()).unwrap_or("");
                            let yr = m.pointer("/startDate/year").and_then(|v| v.as_i64()).unwrap_or(2099);
                            let mut sc = (sim * 1000.0) as i64;
                            if fmt == "TV" { sc += 140; }
                            let low = format!("{} {}", eng, rom).to_ascii_lowercase();
                            if want_root {
                                if low.contains("final season") || low.contains("season 2") || low.contains("season 3")
                                    || low.contains("season 4") || low.contains("season 5") || low.contains("season 6")
                                    || low.contains("season 7") || low.contains("season 8") || low.contains("2nd season")
                                    || low.contains("3rd season") || low.contains("4th season") || low.contains("5th season")
                                    || low.contains("6th season") || low.contains("7th season") || low.contains("8th season")
                                {
                                    sc -= 360;
                                }
                                sc += (2050 - yr).clamp(0, 60) * 2;
                            }
                            Some((sc, m.clone()))
                        })
                        .max_by_key(|(sc, _)| *sc)
                        .map(|(_, m)| m);
                    if let Some(m) = best {
                        matched_media = Some(m);
                        break;
                    }
                }
            }
        }
    }

    let raw_m = matched_media?;
    let is_movie = raw_m
        .get("format")
        .and_then(|v| v.as_str())
        .map_or(false, |f| f.eq_ignore_ascii_case("MOVIE"));
    let (m, franchise) = if meta.franchise_seasons.is_empty() || force_refresh {
        build_franchise_from_media(raw_m)
    } else {
        (raw_m, meta.franchise_seasons.clone())
    };
    if let Some(rid) = m.get("id").and_then(|v| v.as_u64()) {
        if rid > 0 && meta.anilist_root_id != rid {
            meta.anilist_root_id = rid;
            changed = true;
        }
    }
    if let Some(yr) = m.pointer("/startDate/year").and_then(|v| v.as_u64()) {
        if meta.year != Some(yr as u32) {
            meta.year = Some(yr as u32);
            changed = true;
        }
    }
    if !franchise.is_empty() && meta.franchise_seasons.len() != franchise.len() {
        meta.franchise_seasons = franchise;
        changed = true;
    }
    let eng = m.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or("").trim();
    let rom = m.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("").trim();
    let nat = m.pointer("/title/native").and_then(|v| v.as_str()).unwrap_or("").trim();
    let best_title = if !eng.is_empty() { eng } else { rom };
    if !best_title.is_empty() && meta.title != best_title && meta.source_db != "manual" {
        meta.title = best_title.to_string();
        changed = true;
    }
    if !rom.is_empty() && meta.romaji_title != rom {
        meta.romaji_title = rom.to_string();
        changed = true;
    }
    if !nat.is_empty() && meta.jp_title != nat && (meta.jp_title.is_empty() || meta.source_db != "manual") {
        meta.jp_title = nat.to_string();
        changed = true;
    }
    if let Some(raw_desc) = m.get("description").and_then(|v| v.as_str()) {
        let clean_desc = clean_anilist_description(raw_desc);
        if !clean_desc.is_empty() && meta.description != clean_desc {
            meta.description = clean_desc;
            changed = true;
        }
    }
    if let Some(g_arr) = m.get("genres").and_then(|v| v.as_array()) {
        let genres: Vec<String> = g_arr
            .iter()
            .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
            .filter(|s| !s.is_empty())
            .collect();
        if !genres.is_empty() && meta.genres != genres {
            meta.genres = genres;
            changed = true;
        }
    }
    if let Some(u) = m
        .pointer("/coverImage/extraLarge")
        .or_else(|| m.pointer("/coverImage/large"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        cover_url = Some(u.to_string());
    }
    if let Some(edges) = m.pointer("/characters/edges").and_then(|v| v.as_array()) {
        let mut chars_out: Vec<SeriesCharacter> = Vec::new();
        for edge in edges {
            let role = edge.get("role").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let full_name = edge
                .pointer("/node/name/full")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let native_name = edge
                .pointer("/node/name/native")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let mut alts: Vec<String> = edge
                .pointer("/node/name/alternative")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            if let Some(first_rom) = edge.pointer("/node/name/first").and_then(|v| v.as_str()) {
                alts.push(first_rom.to_string());
            }
            let jp_aliases = extract_character_jp_aliases(&native_name, &alts);
            if !full_name.is_empty() && (!native_name.is_empty() || !jp_aliases.is_empty()) {
                chars_out.push(SeriesCharacter {
                    full_name,
                    native: native_name,
                    role,
                    aliases: jp_aliases,
                });
            }
        }
        if !chars_out.is_empty() {
            let prev_aliases: usize = meta.characters.iter().map(|c| c.aliases.len()).sum();
            let next_aliases: usize = chars_out.iter().map(|c| c.aliases.len()).sum();
            if meta.characters.len() != chars_out.len() || prev_aliases != next_aliases {
                meta.characters = chars_out;
                changed = true;
            }
        }
    }
    if let Some(seps) = m.get("streamingEpisodes").and_then(|v| v.as_array()) {
        for (idx, item) in seps.iter().enumerate() {
            if let Some(raw_t) = item.get("title").and_then(|v| v.as_str()) {
                let clean_t = raw_t
                    .split_once(" - ")
                    .map(|(_, r)| r.trim())
                    .unwrap_or(raw_t.trim());
                let key = format!("1:{}", idx + 1);
                if !clean_t.is_empty() && !meta.episodes.contains_key(&key) {
                    meta.episodes.insert(key, clean_t.to_string());
                    changed = true;
                }
            }
        }
    }

    Some((changed, cover_url, is_movie))
}

/// Fetches unified Japanese Media metadata (Anime via AniList, Live Action via TVMaze+Wikipedia,
/// Movies via IMDb+Wikipedia) and high-res cover art into `media/<series_id>/series_meta.json` and `cover.jpg`.
pub fn fetch_series_metadata_and_cover(
    media_root: &Path,
    series: &AnimeSeries,
) -> Result<bool, String> {
    crate::media_db::fetch_unified_metadata_and_cover(media_root, series, false)
}

pub fn fetch_anime_cover(media_root: &Path, series: &AnimeSeries) -> Result<bool, String> {
    fetch_series_metadata_and_cover(media_root, series)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_movie_kitsunekko_folder_matches_spirited_away() {
        let folders = vec![
            KitsunekkoFolder {
                category: "anime_movie".into(),
                name: "Sen to Chihiro no Kamikakushi".into(),
                sha: "9d02ba3d0f9abdfaef3ca2d815557d26f4802a8f".into(),
            },
            KitsunekkoFolder {
                category: "drama_tv".into(),
                name: "Mou Hitotsu no Sen to Chihiro no Kamikakushi. Butaika, 200-nichi no Kiroku".into(),
                sha: "982c3250e618d9c4e5635cbc7bf36fca019896cc".into(),
            },
        ];
        let queries = vec![
            "Spirited Away".to_string(),
            "Sen to Chihiro no Kamikakushi".to_string(),
            "千と千尋の神隠し".to_string(),
            "spirited away".to_string(),
        ];
        let picked = match_folders_for_season(&queries, &[], 1, true, false, &folders);
        assert!(!picked.is_empty(), "Expected anime_movie folder match for Spirited Away");
        assert_eq!(picked[0].0.category, "anime_movie");
        assert_eq!(picked[0].0.name, "Sen to Chihiro no Kamikakushi");
    }

    #[test]
    fn test_kitsunekko_movie_matches_tv_special_folder_umi_ga_kikoeru() {
        let folders = vec![
            KitsunekkoFolder {
                category: "anime_tv".into(),
                name: "Umi ga Kikoeru".into(),
                sha: "0ebfe0f6c0b26712b7b21f8797294fde7df41772".into(),
            },
            KitsunekkoFolder {
                category: "anime_movie".into(),
                name: "Umi no Momotarou".into(),
                sha: "33dee31361c947473139678fc35784b379c267d7".into(),
            },
        ];
        let queries = vec![
            "Ocean Waves".to_string(),
            "Umi Ga Kikoeru".to_string(),
        ];
        let picked = match_folders_for_season(&queries, &[], 1, true, false, &folders);
        assert!(!picked.is_empty(), "Expected anime_tv TV-movie match for Umi ga Kikoeru");
        assert_eq!(picked[0].0.name, "Umi ga Kikoeru");
    }
}
