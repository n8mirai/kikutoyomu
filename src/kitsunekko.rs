use std::collections::{BTreeMap, HashSet};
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
}

// ================= CROSS-PLATFORM HTTPS GET (ZERO NEW CRATES) =================

pub fn https_get_text(url: &str) -> Result<String, String> {
    let bytes = https_get_bytes(url)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(not(windows))]
fn https_get_bytes(url: &str) -> Result<Vec<u8>, String> {
    use std::process::Command;

    let out = Command::new("/usr/bin/curl")
        .args([
            "-sSL",
            "--fail",
            "--max-time",
            "20",
            "-H",
            "User-Agent: Mingo-Kiku/1.0",
            "-H",
            "Accept: application/vnd.github+json",
            url,
        ])
        .output()
        .map_err(|e| format!("curl failed: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "HTTP GET {} failed: {}",
            url,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(out.stdout)
}

#[cfg(windows)]
fn https_get_bytes(url: &str) -> Result<Vec<u8>, String> {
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

pub fn https_get_json(url: &str) -> Result<Value, String> {
    let bytes = https_get_bytes(url)?;
    serde_json::from_slice(&bytes).map_err(|e| format!("Invalid JSON from {}: {}", url, e))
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

fn normalize_title(s: &str) -> String {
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

fn title_similarity(query: &str, candidate: &str) -> f64 {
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
        let is_spin_or_ova = f.category == "anime_movie"
            || f_low.contains("movie")
            || f_low.contains("(ona)")
            || f_low.contains("ova")
            || f_low.contains("special");

        if season <= 1 {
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
        if f.category == "anime_tv" {
            s += 0.02;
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

// ================= EPISODE NUMBER EXTRACTION =================

fn extract_episode_number(filename: &str) -> Option<u32> {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);

    // Strip bracketed tags like [1080p], [BD], [CRC32], (1920x1080), (2024)
    let mut cleaned = String::new();
    let mut sq = 0usize;
    let mut pa = 0usize;
    for ch in stem.chars() {
        match ch {
            '[' => sq += 1,
            ']' => sq = sq.saturating_sub(1),
            '(' => pa += 1,
            ')' => pa = pa.saturating_sub(1),
            _ if sq == 0 && pa == 0 => cleaned.push(ch),
            _ => {}
        }
    }
    let work = if cleaned.trim().is_empty() {
        stem.to_string()
    } else {
        cleaned
    };

    // 1. Explicit SxxExx or Exx / EPxx / 第xx話
    let lower = work.to_ascii_lowercase();
    let bytes = lower.as_bytes();
    for i in 0..bytes.len() {
        // S01E05 or E05 or EP05
        if bytes[i] == b'e' {
            let start = if i + 1 < bytes.len() && bytes[i + 1] == b'p' {
                i + 2
            } else {
                i + 1
            };
            let prev_ok = i == 0 || !bytes[i - 1].is_ascii_alphabetic() || bytes[i - 1] == b's' || bytes[i - 1].is_ascii_digit();
            if prev_ok && start < bytes.len() && bytes[start].is_ascii_digit() {
                let mut end = start;
                while end < bytes.len() && bytes[end].is_ascii_digit() {
                    end += 1;
                }
                if let Ok(n) = lower[start..end].parse::<u32>() {
                    if n > 0 && n < 2000 {
                        return Some(n);
                    }
                }
            }
        }
    }

    // 2. Japanese 第01話 / 01話
    if let Some(pos) = work.find('第') {
        let rest = &work[pos + '第'.len_utf8()..];
        let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = digits.parse::<u32>() {
            if n > 0 && n < 2000 {
                return Some(n);
            }
        }
    }

    // 3. Separator-bounded numbers (e.g. " - 01", "_01_", " 01 ") — take the last plausible episode number
    let mut nums = Vec::new();
    let mut cur = String::new();
    for ch in work.chars() {
        if ch.is_ascii_digit() {
            cur.push(ch);
        } else if !cur.is_empty() {
            if let Ok(n) = cur.parse::<u32>() {
                // Skip resolutions & years
                if n > 0 && n < 1500 && !matches!(n, 480 | 576 | 720 | 1080) {
                    nums.push(n);
                }
            }
            cur.clear();
        }
    }
    if !cur.is_empty() {
        if let Ok(n) = cur.parse::<u32>() {
            if n > 0 && n < 1500 && !matches!(n, 480 | 576 | 720 | 1080) {
                nums.push(n);
            }
        }
    }
    nums.last().copied()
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

// ================= MAIN MATCHING ENTRYPOINT =================

pub fn match_series_subtitles(
    app_root: &Path,
    media_root: &Path,
    series: &AnimeSeries,
    query_override: Option<&str>,
) -> Result<MatchSubtitlesResult, String> {
    let idx = load_or_fetch_index(app_root)?;

    let mut base_queries = Vec::new();
    if let Some(q) = query_override.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        base_queries.push(q.to_string());
    }
    base_queries.push(series.title.clone());
    if !series.jp_title.is_empty() {
        base_queries.push(series.jp_title.clone());
    }
    // Also include cached AniList romaji_title (e.g. "Yakusoku no Neverland" for "The Promised Neverland")
    let meta_path = media_root.join(&series.id).join("series_meta.json");
    if let Ok(raw_meta) = fs::read_to_string(&meta_path) {
        if let Ok(meta) = serde_json::from_str::<CachedSeriesMeta>(&raw_meta) {
            if !meta.romaji_title.trim().is_empty() && !base_queries.iter().any(|q| q.eq_ignore_ascii_case(meta.romaji_title.trim())) {
                base_queries.push(meta.romaji_title.trim().to_string());
            }
        }
    }
    base_queries.push(series.id.replace('-', " "));

    let is_special_file = |name: &str| -> bool {
        crate::library::is_extra_or_special_filename(name)
    };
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
        s
    };

    let series_dir = media_root.join(&series.id);
    let _ = fs::create_dir_all(&series_dir);

    let mut downloaded = 0usize;
    let mut skipped_existing = 0usize;
    let mut saved_files = Vec::new();
    let available_eps: Vec<_> = series.episodes.iter().filter(|e| e.available).collect();
    let total_episodes = available_eps.len();

    // Group episodes needing subtitles by season (S01, S02, ..., S08) so multi-season folders
    // automatically match each season's exact kitsunekko-mirror folder (never stamping S01 onto S02-S08!).
    let mut by_season: BTreeMap<u32, Vec<&crate::models::Episode>> = BTreeMap::new();
    for ep in &available_eps {
        let Some(ref fname) = ep.filename else {
            continue;
        };
        if ep.has_subtitles {
            if let Some(ref sname) = ep.subtitle_file {
                let media_path = series_dir.join(fname);
                let sub_path = series_dir.join(sname);
                if media_path.is_file() && sub_path.is_file() {
                    let _ = crate::subs::auto_sync_subtitles_to_media(&media_path, &sub_path);
                }
            }
            skipped_existing += 1;
            continue;
        }
        if ep.season == 0 || (is_special_file(fname) && total_episodes > 1) {
            continue;
        }
        let s_num = ep.season.max(1);
        by_season.entry(s_num).or_default().push(ep);
    }

    let mut matched_folders: Vec<String> = Vec::new();
    let mut last_category = "anime_tv".to_string();
    let mut best_score = 0.0f64;

    if by_season.is_empty() {
        let fallback_name = best_folder_match(&base_queries, &idx.folders)
            .map(|(f, sc)| {
                last_category = f.category.clone();
                best_score = sc;
                f.name.clone()
            })
            .unwrap_or_default();
        return Ok(MatchSubtitlesResult {
            anime_id: series.id.clone(),
            matched_folder: fallback_name,
            category: last_category,
            score: best_score,
            downloaded,
            skipped_existing,
            total_episodes,
            files: saved_files,
        });
    }

    for (season_num, season_eps) in by_season {
        let match_res = if let Some(q) = query_override.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            best_folder_match(&[q.to_string()], &idx.folders)
        } else {
            best_folder_match_for_season(&base_queries, season_num, &idx.folders)
        };
        let Some((folder, score)) = match_res else {
            continue;
        };
        matched_folders.push(folder.name.clone());
        last_category = folder.category.clone();
        best_score = best_score.max(score);

        let tree_url = format!(
            "https://api.github.com/repos/{}/{}/git/trees/{}?recursive=1",
            REPO_OWNER, REPO_NAME, folder.sha
        );
        let Ok(tree_json) = https_get_json(&tree_url) else {
            continue;
        };
        let Some(tree_items) = tree_json.get("tree").and_then(|v| v.as_array()) else {
            continue;
        };

        let mut by_ep: BTreeMap<u32, Vec<(String, String, u8)>> = BTreeMap::new();
        let mut all_subs: Vec<(String, String, u8)> = Vec::new();
        for item in tree_items {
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
            if prio == 0 {
                continue;
            }
            all_subs.push((rel.to_string(), ext.clone(), prio));
            if let Some(ep_num) = extract_episode_number(rel) {
                by_ep.entry(ep_num).or_default().push((rel.to_string(), ext, prio));
            }
        }
        // Build sorted keys so seasons using cumulative episode numbers (e.g. S2 = EP 14..38)
        // map cleanly BOTH ways (cumulative files <-> relative subs AND relative files <-> cumulative subs)!
        let sorted_ep_keys: Vec<u32> = by_ep.keys().copied().collect();
        let min_key = sorted_ep_keys.first().copied().unwrap_or(1);
        let season_min_ep = season_eps
            .iter()
            .filter_map(|e| e.filename.as_deref().and_then(|f| crate::library::extract_season_episode(f).1))
            .min()
            .unwrap_or(1);

        for ep in season_eps {
            let Some(ref fname) = ep.filename else {
                continue;
            };
            let ep_in_season = crate::library::extract_season_episode(fname)
                .1
                .or_else(|| extract_episode_number(fname))
                .unwrap_or(ep.number);
            let rel_idx = if season_min_ep > 1 && ep_in_season >= season_min_ep {
                ep_in_season - season_min_ep + 1
            } else {
                ep_in_season
            };
            let picked = by_ep
                .get(&ep_in_season)
                .or_else(|| {
                    // Absolute file numbering (e.g. S02 EP 14..38) -> Kitsunekko 1-based season subs (1..25)
                    if rel_idx != ep_in_season {
                        by_ep.get(&rel_idx)
                    } else {
                        None
                    }
                })
                .or_else(|| {
                    // Cumulative Kitsunekko numbering (e.g. kitsunekko S2 starts at 14, file is S02E01 -> 14 + 0 = 14)
                    if min_key > 1 && rel_idx >= 1 {
                        by_ep.get(&(min_key + rel_idx - 1))
                    } else {
                        None
                    }
                })
                .and_then(|cands| {
                    cands
                        .iter()
                        .max_by_key(|(rel, _, p)| score_candidate(rel, *p, fname))
                        .cloned()
                })
                .or_else(|| {
                    if total_episodes == 1 {
                        all_subs
                            .iter()
                            .max_by_key(|(rel, _, p)| score_candidate(rel, *p, fname))
                            .cloned()
                    } else {
                        None
                    }
                });

            let Some((rel_path, ext, _)) = picked else {
                continue;
            };

            let full_repo_path = format!("subtitles/{}/{}/{}", folder.category, folder.name, rel_path);
            let raw_url = format!(
                "https://raw.githubusercontent.com/{}/{}/main/{}",
                REPO_OWNER,
                REPO_NAME,
                encode_github_path(&full_repo_path)
            );
            if let Ok(bytes) = https_get_bytes(&raw_url) {
                if !bytes.is_empty() {
                    let stem = Path::new(fname)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or(&ep.id);
                    let out_name = format!("{}.{}", stem, ext);
                    let out_path = series_dir.join(&out_name);
                    if fs::write(&out_path, &bytes).is_ok() {
                        let media_path = series_dir.join(fname);
                        let _ = crate::subs::auto_sync_subtitles_to_media(&media_path, &out_path);
                        downloaded += 1;
                        saved_files.push(out_name);
                    }
                }
            }
        }
    }

    if matched_folders.is_empty() {
        return Err(format!(
            "No close match found in kitsunekko-mirror for \"{}\"",
            base_queries[0]
        ));
    }

    Ok(MatchSubtitlesResult {
        anime_id: series.id.clone(),
        matched_folder: matched_folders.join(" + "),
        category: last_category,
        score: best_score,
        downloaded,
        skipped_existing,
        total_episodes,
        files: saved_files,
    })
}

// ================= AUTOMATIC ANIME METADATA, EPISODE TITLES & COVER CACHE =================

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

/// Loads cached AniList character cast for a series from `media/<anime_id>/series_meta.json`.
pub fn load_series_characters(media_root: &Path, anime_id: &str) -> Vec<SeriesCharacter> {
    let meta_path = media_root.join(anime_id).join("series_meta.json");
    fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str::<CachedSeriesMeta>(&s).ok())
        .map(|m| m.characters)
        .unwrap_or_default()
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

fn build_clean_anilist_queries(raw_title: &str, slug: &str) -> Vec<String> {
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

/// Fetches official title, Japanese title, high-res cover art, and ALL seasons & episode titles
/// from AniList GraphQL + TVMaze, caching them in `media/<series_id>/series_meta.json` and `cover.jpg`.
pub fn fetch_series_metadata_and_cover(
    media_root: &Path,
    series: &AnimeSeries,
) -> Result<bool, String> {
    let series_dir = media_root.join(&series.id);
    let _ = fs::create_dir_all(&series_dir);
    let meta_path = series_dir.join("series_meta.json");

    let mut meta: CachedSeriesMeta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let queries = build_clean_anilist_queries(&series.title, &series.id);
    let query = queries.first().cloned().unwrap_or_else(|| series.id.replace('-', " "));

    let mut changed = false;
    let mut cover_url: Option<String> = None;

    // 1. AniList GraphQL: fetch top TV matches and prefer the earliest root Season 1 entry
    // (never lock onto "FINAL SEASON" / "Season 7" when naming a multi-season franchise folder!)
    let mut matched_media: Option<serde_json::Value> = None;
    for q in &queries {
        let anilist_body = serde_json::json!({
            "query": "query($s:String){Page(page:1,perPage:8){media(search:$s,type:ANIME,format_in:[TV,TV_SHORT,ONA,MOVIE]){startDate{year} format genres title{romaji english native} description(asHtml:false) coverImage{extraLarge large} streamingEpisodes{title} characters(perPage:25,sort:[ROLE,RELEVANCE]){edges{role node{name{first last full native alternative}}}}}}}",
            "variables": { "s": q }
        })
        .to_string();
        if let Ok(al) = https_post_json("https://graphql.anilist.co", &anilist_body) {
            if let Some(arr) = al.pointer("/data/Page/media").and_then(|v| v.as_array()) {
                let q_low = q.to_ascii_lowercase();
                let want_root = !q_low.contains("season") && !q_low.contains("final") && !q_low.contains("movie");
                let best = arr
                    .iter()
                    .max_by(|a, b| {
                        let score = |m: &serde_json::Value| -> i64 {
                            let eng = m.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or("");
                            let rom = m.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("");
                            let fmt = m.get("format").and_then(|v| v.as_str()).unwrap_or("");
                            let yr = m.pointer("/startDate/year").and_then(|v| v.as_i64()).unwrap_or(2099);
                            let sim = title_similarity(q, eng).max(title_similarity(q, rom));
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
                                // Slightly favor earlier Season 1 start year among close title matches
                                sc += (2050 - yr).clamp(0, 60) * 2;
                            }
                            sc
                        };
                        score(a).cmp(&score(b))
                    })
                    .cloned();
                if let Some(m) = best {
                    matched_media = Some(m);
                    break;
                }
            }
        }
    }
    if let Some(ref m) = matched_media {
        {
            let eng = m.pointer("/title/english").and_then(|v| v.as_str()).unwrap_or("").trim();
            let rom = m.pointer("/title/romaji").and_then(|v| v.as_str()).unwrap_or("").trim();
            let nat = m.pointer("/title/native").and_then(|v| v.as_str()).unwrap_or("").trim();
            let best_title = if !eng.is_empty() { eng } else { rom };
            if !best_title.is_empty() && meta.title != best_title {
                meta.title = best_title.to_string();
                changed = true;
            }
            if !rom.is_empty() && meta.romaji_title != rom {
                meta.romaji_title = rom.to_string();
                changed = true;
            }
            if !nat.is_empty() && meta.jp_title != nat {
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
                        // Streaming titles look like "Episode 1 - Turning Point"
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
        }
    }

    // 2. TVMaze: complete multi-season episode title table across ALL seasons in one fast GET!
    let tv_q = if !meta.title.is_empty() {
        meta.title.as_str()
    } else {
        query.as_str()
    };
    let enc_q = utf8_percent_encode(tv_q, PATH_SEG_ENCODE_SET).to_string();
    let tvmaze_url = format!(
        "https://api.tvmaze.com/singlesearch/shows?q={}&embed=episodes",
        enc_q
    );
    if let Ok(tv) = https_get_json(&tvmaze_url) {
        if meta.title.is_empty() {
            if let Some(nm) = tv.get("name").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                meta.title = nm.to_string();
                changed = true;
            }
        }
        if cover_url.is_none() {
            if let Some(u) = tv
                .pointer("/image/original")
                .or_else(|| tv.pointer("/image/medium"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
            {
                cover_url = Some(u.to_string());
            }
        }
        if let Some(eps) = tv.pointer("/_embedded/episodes").and_then(|v| v.as_array()) {
            for ep in eps {
                let s = ep.get("season").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
                let n = ep.get("number").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                let nm = ep.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                if n > 0 && !nm.is_empty() {
                    let key = format!("{}:{}", s, n);
                    if meta.episodes.get(&key).map(|v| v.as_str()) != Some(nm) {
                        meta.episodes.insert(key, nm.to_string());
                        changed = true;
                    }
                }
            }
        }
    }

    if changed || (!meta_path.exists() && (!meta.title.is_empty() || !meta.episodes.is_empty())) {
        if let Ok(s) = serde_json::to_string_pretty(&meta) {
            let _ = fs::write(&meta_path, s);
        }
    }

    // 3. Download cover.jpg if missing
    let has_local_cover = ["cover.jpg", "cover.jpeg", "cover.png", "cover.webp"]
        .iter()
        .any(|name| series_dir.join(name).exists());
    if !has_local_cover {
        if let Some(img_url) = cover_url {
            if let Ok(bytes) = https_get_bytes(&img_url) {
                if bytes.len() >= 1024 && fs::write(series_dir.join("cover.jpg"), &bytes).is_ok() {
                    changed = true;
                }
            }
        }
    }

    Ok(changed)
}

pub fn fetch_anime_cover(media_root: &Path, series: &AnimeSeries) -> Result<bool, String> {
    fetch_series_metadata_and_cover(media_root, series)
}
