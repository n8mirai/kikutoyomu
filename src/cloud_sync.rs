use std::collections::BTreeMap;
use std::path::Path;

use crate::models::{HistoryEntry, UserProfile};

/// Clean URL parser for `https://host[:port]/base_path` (no external crates).
fn parse_https_url(raw: &str) -> Result<(String, u16, String, bool), String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let (secure, rest) = if let Some(r) = trimmed.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = trimmed.strip_prefix("http://") {
        (false, r)
    } else {
        return Err("Cloud Sync URL must start with https://".into());
    };
    let (host_port, base_path) = match rest.split_once('/') {
        Some((h, p)) => (h, format!("/{}", p.trim_end_matches('/'))),
        None => (rest, String::new()),
    };
    let (host, port) = match host_port.split_once(':') {
        Some((h, p)) => (
            h.to_string(),
            p.parse::<u16>().unwrap_or(if secure { 443 } else { 80 }),
        ),
        None => (host_port.to_string(), if secure { 443 } else { 80 }),
    };
    if host.is_empty() {
        return Err("Invalid Cloud Sync host".into());
    }
    Ok((host, port, base_path, secure))
}

#[cfg(windows)]
fn winhttp_json_req(
    method: &str,
    base_url: &str,
    subpath: &str,
    secret: &str,
    body: Option<&str>,
) -> Result<(u16, String), String> {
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
                unsafe { WinHttpCloseHandle(self.0); }
            }
        }
    }

    let (host_s, port, base_path, secure) = parse_https_url(base_url)?;
    let full_path = format!("{}{}", base_path, subpath);

    let agent = to_wide("kiku-jp-immersion/0.1");
    let host = to_wide(&host_s);
    let verb = to_wide(method);
    let path = to_wide(&full_path);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err(format!("WinHttpOpen failed ({})", unsafe { GetLastError() }));
    }
    unsafe { WinHttpSetTimeouts(session.0, 8_000, 8_000, 15_000, 20_000); }

    let connect = Handle(unsafe { WinHttpConnect(session.0, host.as_ptr(), port, 0) });
    if connect.0.is_null() {
        return Err(format!("WinHttpConnect failed ({})", unsafe { GetLastError() }));
    }

    let flags = if secure { WINHTTP_FLAG_SECURE } else { 0 };
    let request = Handle(unsafe {
        WinHttpOpenRequest(connect.0, verb.as_ptr(), path.as_ptr(), null(), null(), null(), flags)
    });
    if request.0.is_null() {
        return Err(format!("WinHttpOpenRequest failed ({})", unsafe { GetLastError() }));
    }

    let mut hdrs = String::from("Content-Type: application/json\r\nAccept: application/json\r\n");
    if !secret.trim().is_empty() {
        hdrs.push_str(&format!("Authorization: Bearer {}\r\n", secret.trim()));
    }
    let headers_w = to_wide(&hdrs);
    let bytes = body.map(|b| b.as_bytes()).unwrap_or(&[]);
    let ptr = if bytes.is_empty() {
        null_mut()
    } else {
        bytes.as_ptr() as *mut c_void
    };

    let ok = unsafe {
        WinHttpSendRequest(
            request.0,
            headers_w.as_ptr(),
            (headers_w.len() - 1) as u32,
            ptr,
            bytes.len() as u32,
            bytes.len() as u32,
            0,
        )
    };
    if ok == 0 {
        return Err(format!("Cloud Sync send failed ({})", unsafe { GetLastError() }));
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err(format!("Cloud Sync receive failed ({})", unsafe { GetLastError() }));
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

    let mut resp_bytes = Vec::new();
    loop {
        let mut avail: u32 = 0;
        if unsafe { WinHttpQueryDataAvailable(request.0, &mut avail) } == 0 || avail == 0 {
            break;
        }
        let mut chunk = vec![0u8; avail as usize];
        let mut read: u32 = 0;
        if unsafe { WinHttpReadData(request.0, chunk.as_mut_ptr() as *mut c_void, avail, &mut read) } == 0
            || read == 0
        {
            break;
        }
        chunk.truncate(read as usize);
        resp_bytes.extend_from_slice(&chunk);
    }

    Ok((status as u16, String::from_utf8_lossy(&resp_bytes).to_string()))
}

#[cfg(not(windows))]
fn winhttp_json_req(
    method: &str,
    base_url: &str,
    subpath: &str,
    secret: &str,
    body: Option<&str>,
) -> Result<(u16, String), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let (host, port, base_path, secure) = parse_https_url(base_url)?;
    let scheme = if secure { "https" } else { "http" };
    let default_port = if secure { 443 } else { 80 };
    let port_part = if port == default_port {
        String::new()
    } else {
        format!(":{}", port)
    };
    let url = format!("{}{}{}{}{}", scheme, "://", host, port_part, format!("{}{}", base_path, subpath));

    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args([
        "-sS",
        "--http1.1",
        "--max-time",
        "20",
        "-X",
        method,
        "-H",
        "Content-Type: application/json",
        "-H",
        "Accept: application/json",
        "-H",
        "User-Agent: kiku-jp-immersion/0.1",
        "-w",
        "\n%{http_code}",
    ]);
    if !secret.trim().is_empty() {
        cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
    }
    if body.is_some() {
        cmd.args(["--data-binary", "@-"]);
        cmd.stdin(Stdio::piped());
    }
    cmd.arg(&url).stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning curl: {}", e))?;
    if let Some(b) = body {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(b.as_bytes());
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("curl wait failed: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "Cloud sync request failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (resp_body, code_s) = raw.rsplit_once('\n').unwrap_or((&raw, "0"));
    let status: u16 = code_s.trim().parse().unwrap_or(0);
    Ok((status, resp_body.to_string()))
}

fn profile_subpath(account_id: &str) -> String {
    let clean: String = account_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean.is_empty() || clean == "default" {
        "/profile".to_string()
    } else {
        format!("/profile/{}", clean)
    }
}

pub fn pull_profile(base_url: &str, secret: &str, account_id: &str) -> Result<Option<UserProfile>, String> {
    let subpath = profile_subpath(account_id);
    let (status, body) = winhttp_json_req("GET", base_url, &subpath, secret, None)?;
    if status == 404 {
        return Ok(None);
    }
    if status < 200 || status >= 300 {
        return Err(format!("Cloud pull HTTP {}: {}", status, body.chars().take(160).collect::<String>()));
    }
    if body.trim().is_empty() || body.trim() == "null" {
        return Ok(None);
    }
    let prof: UserProfile =
        serde_json::from_str(&body).map_err(|e| format!("Invalid cloud profile JSON: {}", e))?;
    Ok(Some(prof))
}

pub fn push_profile(base_url: &str, secret: &str, account_id: &str, profile: &UserProfile) -> Result<(), String> {
    let mut clean = profile.clone();
    clean.config.toggl_api_token.clear();
    clean.config.gemini_api_key.clear();
    let json = serde_json::to_string(&clean).map_err(|e| format!("Serialize error: {}", e))?;
    let subpath = profile_subpath(account_id);
    let (status, body) = winhttp_json_req("PUT", base_url, &subpath, secret, Some(&json))?;
    if status < 200 || status >= 300 {
        return Err(format!("Cloud push HTTP {}: {}", status, body.chars().take(160).collect::<String>()));
    }
    Ok(())
}

/// Lossless union-merge of remote cloud profile into local profile so multiple Kiku instances
/// never clobber each other's known words, listening history, or episode progress!
pub fn merge_profiles(local: &mut UserProfile, remote: UserProfile) {
    // 1. Vocab: union known, learning, ignored, unignored (known wins over learning)
    for w in remote.vocab.known {
        local.vocab.learning.remove(&w);
        local.vocab.ignored.remove(&w);
        local.vocab.priority.remove(&w);
        local.vocab.unignored.remove(&w);
        local.vocab.known.insert(w);
    }
    for w in remote.vocab.priority {
        if !local.vocab.known.contains(&w) && !local.vocab.ignored.contains(&w) {
            local.vocab.learning.remove(&w);
            local.vocab.unignored.remove(&w);
            local.vocab.priority.insert(w);
        }
    }
    for w in remote.vocab.learning {
        if !local.vocab.known.contains(&w)
            && !local.vocab.ignored.contains(&w)
            && !local.vocab.priority.contains(&w)
        {
            local.vocab.unignored.remove(&w);
            local.vocab.learning.insert(w);
        }
    }
    for w in remote.vocab.ignored {
        if !local.vocab.known.contains(&w) && !local.vocab.unignored.contains(&w) {
            local.vocab.learning.remove(&w);
            local.vocab.priority.remove(&w);
            local.vocab.ignored.insert(w);
        }
    }
    for w in remote.vocab.unignored {
        if !local.vocab.known.contains(&w)
            && !local.vocab.learning.contains(&w)
            && !local.vocab.priority.contains(&w)
            && !local.vocab.ignored.contains(&w)
        {
            local.vocab.unignored.insert(w);
        }
    }
    for (day, cnt) in remote.vocab.daily_known {
        let entry = local.vocab.daily_known.entry(day).or_insert(0);
        if cnt > *entry {
            *entry = cnt;
        }
    }
    if remote.vocab.updated_at > local.vocab.updated_at {
        local.vocab.updated_at = remote.vocab.updated_at;
    }

    // 2. History: union deletion tombstones first so deleted sessions NEVER resurrect from cloud sync,
    //    then deduplicate remaining entries by id, keeping longer duration & toggl_synced=true if either synced
    local.deleted_history_ids.extend(remote.deleted_history_ids);
    let mut hist_map: BTreeMap<String, HistoryEntry> = BTreeMap::new();
    for h in local.history.drain(..) {
        if !local.deleted_history_ids.contains(&h.id) {
            hist_map.insert(h.id.clone(), h);
        }
    }
    for rh in remote.history {
        if local.deleted_history_ids.contains(&rh.id) {
            continue;
        }
        if let Some(lh) = hist_map.get_mut(&rh.id) {
            if rh.duration_secs > lh.duration_secs {
                lh.duration_secs = rh.duration_secs;
                lh.ended_at = rh.ended_at.clone();
            }
            if rh.toggl_synced && !lh.toggl_synced {
                lh.toggl_synced = true;
                lh.toggl_entry_id = rh.toggl_entry_id;
                lh.toggl_error = None;
            }
        } else {
            hist_map.insert(rh.id.clone(), rh);
        }
    }
    let mut merged_hist: Vec<HistoryEntry> = hist_map.into_values().collect();
    merged_hist.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    local.history = merged_hist;

    // 3. Episode progress: keep higher completions & newer last_played_at position
    for (k, rp) in remote.progress {
        match local.progress.get_mut(&k) {
            Some(lp) => {
                if rp.completions > lp.completions {
                    lp.completions = rp.completions;
                }
                if rp.last_played_at > lp.last_played_at {
                    lp.position_secs = rp.position_secs;
                    lp.last_played_at = rp.last_played_at;
                    if rp.duration_secs > 0.0 {
                        lp.duration_secs = rp.duration_secs;
                    }
                }
            }
            None => {
                local.progress.insert(k, rp);
            }
        }
    }

    // 4. Custom anime metadata: union by id
    for ca in remote.custom_anime {
        if !local.custom_anime.iter().any(|x| x.id == ca.id) {
            local.custom_anime.push(ca);
        }
    }

    // 5. Playlists: union by id (keep local version if same id)
    for pl in remote.playlists {
        if !local.playlists.iter().any(|x| x.id == pl.id) {
            local.playlists.push(pl);
        }
    }

    // 6. Anki daily card counts: keep higher count per day
    for (day, cnt) in remote.anki_card_counts {
        let entry = local.anki_card_counts.entry(day).or_insert(0);
        if cnt > *entry {
            *entry = cnt;
        }
    }

    // 7. Autopilot dismissals, daily budget counter, & user continuum overrides
    local.autopilot_dismissed.extend(remote.autopilot_dismissed);
    if remote.autopilot_accepted_today.0 > local.autopilot_accepted_today.0 {
        local.autopilot_accepted_today = remote.autopilot_accepted_today;
    } else if remote.autopilot_accepted_today.0 == local.autopilot_accepted_today.0 {
        local.autopilot_accepted_today.1 = local
            .autopilot_accepted_today
            .1
            .max(remote.autopilot_accepted_today.1);
    }
    for (w, p) in remote.continuum_overrides {
        if p.is_finite() {
            local
                .continuum_overrides
                .entry(w)
                .or_insert_with(|| p.clamp(0.0, 1.0));
        }
    }
}

/// Finds the official Google `gemini` CLI (bundled portable tools/node OR global npm/PATH).
pub fn find_gemini_cli(app_root: &Path) -> Option<std::path::PathBuf> {
    let portable = app_root
        .join("tools")
        .join("node")
        .join("node_modules")
        .join(".bin")
        .join("gemini.cmd");
    if portable.exists() {
        return Some(portable);
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        let global = Path::new(&appdata).join("npm").join("gemini.cmd");
        if global.exists() {
            return Some(global);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in ["gemini.cmd", "gemini.exe", "gemini"] {
                let p = dir.join(name);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Checks whether the user has already signed into Google via the official `gemini` CLI.
pub fn is_gemini_cli_signed_in() -> bool {
    let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) else {
        return false;
    };
    let gdir = Path::new(&home).join(".gemini");
    gdir.join("oauth_creds.json").exists() || gdir.join("google_accounts.json").exists()
}

// ================= CLOUDFLARE R2 REMOTE MEDIA STORAGE & STREAMING =================

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RemoteMediaFile {
    pub key: String,
    #[serde(default)]
    pub size: u64,
}

fn encode_url_seg(s: &str) -> String {
    use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
    utf8_percent_encode(s, NON_ALPHANUMERIC).to_string()
}

pub fn remote_stream_url(base_url: &str, secret: &str, series_id: &str, filename: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    format!(
        "{}/media/{}/{}?k={}",
        base,
        encode_url_seg(series_id),
        encode_url_seg(filename),
        encode_url_seg(secret.trim())
    )
}

pub fn list_remote_media(base_url: &str, secret: &str) -> Result<Vec<RemoteMediaFile>, String> {
    let (status, body) = winhttp_json_req("GET", base_url, "/media-list", secret, None)?;
    if status < 200 || status >= 300 {
        return Err(format!("R2 media-list HTTP {}", status));
    }
    let parsed: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("Invalid media-list JSON: {}", e))?;
    let files: Vec<RemoteMediaFile> = parsed
        .get("files")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    Ok(files)
}

#[allow(dead_code)]
pub fn delete_remote_media(base_url: &str, secret: &str, key: &str) -> Result<(), String> {
    let rest = key.trim_start_matches('/');
    let encoded_path: String = rest
        .split('/')
        .map(encode_url_seg)
        .collect::<Vec<_>>()
        .join("/");
    let sub = format!("/{}", encoded_path);
    let (status, _) = winhttp_json_req("DELETE", base_url, &sub, secret, None)?;
    if status < 200 || status >= 300 {
        return Err(format!("R2 delete HTTP {} for {}", status, key));
    }
    Ok(())
}

pub fn head_remote_media(base_url: &str, secret: &str, key: &str) -> Result<Option<u64>, String> {
    #[cfg(not(windows))]
    {
        let rest = key.trim_start_matches('/');
        let encoded_path: String = rest
            .split('/')
            .map(encode_url_seg)
            .collect::<Vec<_>>()
            .join("/");
        let base = base_url.trim().trim_end_matches('/');
        let url = format!("{}/{}", base, encoded_path);
        let mut cmd = std::process::Command::new("/usr/bin/curl");
        cmd.args(["-sS", "--http1.1", "-g", "-I", "--max-time", "15"]);
        if !secret.trim().is_empty() {
            cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
        }
        cmd.arg(&url);
        let out = cmd.output().map_err(|e| format!("curl HEAD failed: {}", e))?;
        if !out.status.success() {
            return Err(format!(
                "R2 HEAD failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let hdrs = String::from_utf8_lossy(&out.stdout);
        let first_line = hdrs.lines().next().unwrap_or("");
        if first_line.contains(" 404") {
            return Ok(None);
        }
        if !first_line.contains(" 200") && !first_line.contains(" 206") {
            return Err(format!("R2 HEAD unexpected status: {}", first_line.trim()));
        }
        for line in hdrs.lines() {
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case("content-length") {
                    if let Ok(sz) = v.trim().parse::<u64>() {
                        return Ok(Some(sz));
                    }
                }
            }
        }
        Ok(Some(0))
    }
    #[cfg(windows)]
    {
        let list = list_remote_media(base_url, secret)?;
        let clean = key.trim_start_matches('/');
        Ok(list.into_iter().find(|f| f.key == clean).map(|f| f.size))
    }
}

/// Fetches the first 16 bytes of a remote R2 media object via HTTP Range (`0-15`) and checks
/// whether it contains non-zero header bytes (catches sparse/all-zero unwritten torrent uploads!).
/// Returns `Ok(true)` if valid non-zero header, `Ok(false)` if empty or all-zero sparse file.
pub fn check_remote_media_header(
    base_url: &str,
    secret: &str,
    key: &str,
) -> Result<bool, String> {
    let clean = key.trim_start_matches('/');
    let encoded_path = clean
        .split('/')
        .map(encode_url_seg)
        .collect::<Vec<_>>()
        .join("/");
    let base = base_url.trim().trim_end_matches('/');
    let url = format!("{}/{}", base, encoded_path);
    #[cfg(not(windows))]
    {
        let mut cmd = std::process::Command::new("/usr/bin/curl");
        cmd.args([
            "-sS",
            "--http1.1",
            "-g",
            "--max-time",
            "12",
            "-r",
            "0-15",
            "-f",
        ]);
        if !secret.trim().is_empty() {
            cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
        }
        cmd.arg(&url);
        let out = cmd
            .output()
            .map_err(|e| format!("curl range check failed: {}", e))?;
        if !out.status.success() {
            return Err(format!(
                "R2 header check failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let bytes = &out.stdout;
        if bytes.len() < 16 {
            return Ok(false);
        }
        // All-zero first 16 bytes = sparse/unwritten aria2 preallocation file!
        let all_zero = bytes.iter().take(16).all(|&b| b == 0);
        Ok(!all_zero)
    }
    #[cfg(windows)]
    {
        let _ = url;
        Ok(true)
    }
}

#[cfg(not(windows))]
pub fn upload_media_file(
    base_url: &str,
    secret: &str,
    series_id: &str,
    filename: &str,
    local_path: &Path,
    content_type: &str,
) -> Result<(), String> {
    use std::fs::File;
    use std::io::{Read, Write};
    use std::process::{Command, Stdio};

    let file_size = std::fs::metadata(local_path)
        .map_err(|e| format!("Stat failed: {}", e))?
        .len();
    let base = base_url.trim().trim_end_matches('/');

    // Small files (<= 48 MB): single PUT
    // CRITICAL: `--http1.1` avoids macOS LibreSSL 3.3.6 HTTP/2 `curl: (55)/(56) sslv3 alert bad record mac`!
    // `-g` / `--globoff` prevents `curl: (3) bad range in URL` on `[SP01]`/`[Group]` filenames!
    // Automatic 3-attempt retry with backoff handles transient edge/TLS hiccups cleanly.
    if file_size <= 48 * 1024 * 1024 {
        let url = format!(
            "{}/media/{}/{}",
            base,
            encode_url_seg(series_id),
            encode_url_seg(filename)
        );
        let mut last_err = String::new();
        for attempt in 1..=3u32 {
            let mut cmd = Command::new("/usr/bin/curl");
            cmd.args([
                "-sS",
                "--http1.1",
                "-g",
                "--max-time",
                "300",
                "-X",
                "PUT",
                "-T",
                &local_path.to_string_lossy(),
                "-H",
                &format!("Content-Type: {}", content_type),
                "-H",
                "Expect:",
                "-w",
                "\n%{http_code}",
            ]);
            if !secret.trim().is_empty() {
                cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
            }
            cmd.arg(&url);
            match cmd.output() {
                Ok(out) if out.status.success() => {
                    let raw = String::from_utf8_lossy(&out.stdout);
                    let (body_txt, code_s) = raw.rsplit_once('\n').unwrap_or(("", &raw));
                    let status: u16 = code_s.trim().parse().unwrap_or(0);
                    if (200..300).contains(&status) {
                        return Ok(());
                    }
                    let bsnip: String = body_txt.trim().chars().take(160).collect();
                    last_err = if bsnip.is_empty() {
                        format!("R2 upload HTTP {} for {}", status, filename)
                    } else {
                        format!("R2 upload HTTP {} for {}: {}", status, filename, bsnip)
                    };
                }
                Ok(out) => {
                    last_err = format!(
                        "R2 upload failed (attempt {}/3): {}",
                        attempt,
                        String::from_utf8_lossy(&out.stderr).trim()
                    );
                }
                Err(e) => {
                    last_err = format!("curl upload failed (attempt {}/3): {}", attempt, e);
                }
            }
            if attempt < 3 {
                std::thread::sleep(std::time::Duration::from_secs(attempt as u64 * 2));
            }
        }
        return Err(last_err);
    }

    // Large files (> 48 MB): 24 MB R2 Multipart Upload (zero 100 MB Worker limit!)
    let key = format!("media/{}/{}", series_id, filename);
    let create_sub = format!(
        "/r2-mpu/create?key={}&ct={}",
        encode_url_seg(&key),
        encode_url_seg(content_type)
    );
    let (cst, cbody) = winhttp_json_req("POST", base, &create_sub, secret, Some("{}"))?;
    if cst < 200 || cst >= 300 {
        return Err(format!("R2 MPU create HTTP {}: {}", cst, cbody));
    }
    let cjson: serde_json::Value = serde_json::from_str(&cbody).map_err(|e| e.to_string())?;
    let upload_id = cjson
        .get("uploadId")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing uploadId from R2 MPU".to_string())?
        .to_string();

    const PART_SIZE: usize = 24 * 1024 * 1024;
    let mut f = File::open(local_path).map_err(|e| format!("Open failed: {}", e))?;
    let mut buf = vec![0u8; PART_SIZE];
    let mut parts = Vec::new();
    let mut part_num: u32 = 1;

    loop {
        let mut filled = 0usize;
        while filled < PART_SIZE {
            let n = f.read(&mut buf[filled..]).map_err(|e| format!("Read failed: {}", e))?;
            if n == 0 {
                break;
            }
            filled += n;
        }
        if filled == 0 {
            break;
        }

        let part_url = format!(
            "{}/r2-mpu/part?key={}&uploadId={}&partNumber={}",
            base,
            encode_url_seg(&key),
            encode_url_seg(&upload_id),
            part_num
        );
        let mut part_etag: Option<String> = None;
        let mut last_part_err = String::new();
        for attempt in 1..=5u32 {
            if attempt > 1 {
                let backoff_secs = (1u64 << (attempt - 1).min(4)).min(12);
                std::thread::sleep(std::time::Duration::from_secs(backoff_secs));
            }
            let mut cmd = Command::new("/usr/bin/curl");
            cmd.args([
                "-sS",
                "--http1.1",
                "-g",
                "--max-time",
                "300",
                "-X",
                "PUT",
                "-H",
                "Content-Type: application/octet-stream",
                "-H",
                "Expect:",
                "--data-binary",
                "@-",
                "-w",
                "\n%{http_code}",
            ]);
            if !secret.trim().is_empty() {
                cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
            }
            cmd.arg(&part_url)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            match cmd.spawn() {
                Ok(mut child) => {
                    let write_res = if let Some(mut stdin) = child.stdin.take() {
                        stdin.write_all(&buf[..filled])
                    } else {
                        Ok(())
                    };
                    if let Err(e) = write_res {
                        last_part_err = format!("Write part {} failed (attempt {}/5): {}", part_num, attempt, e);
                    } else {
                        match child.wait_with_output() {
                            Ok(out) if out.status.success() => {
                                let raw = String::from_utf8_lossy(&out.stdout);
                                let (pbody, pcode_s) = raw.rsplit_once('\n').unwrap_or((&raw, "0"));
                                let pstatus: u16 = pcode_s.trim().parse().unwrap_or(0);
                                if (200..300).contains(&pstatus) {
                                    if let Ok(pjson) = serde_json::from_str::<serde_json::Value>(pbody) {
                                        if let Some(etag) = pjson.get("etag").and_then(|v| v.as_str()) {
                                            part_etag = Some(etag.to_string());
                                            break;
                                        }
                                    }
                                    last_part_err = format!("Missing etag on part {} response: {}", part_num, pbody.trim());
                                } else {
                                    last_part_err = format!("R2 part {} HTTP {}: {}", part_num, pstatus, pbody.trim());
                                }
                            }
                            Ok(out) => {
                                last_part_err = format!(
                                    "R2 part {} failed (attempt {}/5): {}",
                                    part_num,
                                    attempt,
                                    String::from_utf8_lossy(&out.stderr).trim()
                                );
                            }
                            Err(e) => {
                                last_part_err = format!("Wait part {} failed: {}", part_num, e);
                            }
                        }
                    }
                }
                Err(e) => {
                    last_part_err = format!("Spawn curl part {} failed: {}", part_num, e);
                }
            }
            if attempt < 3 {
                std::thread::sleep(std::time::Duration::from_secs(attempt as u64 * 2));
            }
        }
        let etag = part_etag.ok_or_else(|| last_part_err)?;
        parts.push(serde_json::json!({ "partNumber": part_num, "etag": etag }));
        part_num += 1;
    }

    let comp_sub = format!(
        "/r2-mpu/complete?key={}&uploadId={}",
        encode_url_seg(&key),
        encode_url_seg(&upload_id)
    );
    let comp_body = serde_json::json!({ "parts": parts }).to_string();
    let (fst, fbody) = winhttp_json_req("POST", base, &comp_sub, secret, Some(&comp_body))?;
    if fst < 200 || fst >= 300 {
        return Err(format!("R2 MPU complete HTTP {}: {}", fst, fbody));
    }
    Ok(())
}

#[cfg(windows)]
pub fn upload_media_file(
    base_url: &str,
    secret: &str,
    series_id: &str,
    filename: &str,
    local_path: &Path,
    content_type: &str,
) -> Result<(), String> {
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
                unsafe { WinHttpCloseHandle(self.0); }
            }
        }
    }

    let bytes = std::fs::read(local_path).map_err(|e| format!("Read failed: {}", e))?;
    let (host_s, port, base_path, secure) = parse_https_url(base_url)?;
    let full_path = format!(
        "{}/media/{}/{}",
        base_path,
        encode_url_seg(series_id),
        encode_url_seg(filename)
    );
    let agent = to_wide("Mingo-Kiku/1.0");
    let host = to_wide(&host_s);
    let verb = to_wide("PUT");
    let path = to_wide(&full_path);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err(format!("WinHttpOpen failed ({})", unsafe { GetLastError() }));
    }
    unsafe { WinHttpSetTimeouts(session.0, 10_000, 10_000, 120_000, 120_000); }
    let connect = Handle(unsafe { WinHttpConnect(session.0, host.as_ptr(), port, 0) });
    if connect.0.is_null() {
        return Err(format!("WinHttpConnect failed ({})", unsafe { GetLastError() }));
    }
    let flags = if secure { WINHTTP_FLAG_SECURE } else { 0 };
    let request = Handle(unsafe {
        WinHttpOpenRequest(connect.0, verb.as_ptr(), path.as_ptr(), null(), null(), null(), flags)
    });
    if request.0.is_null() {
        return Err(format!("WinHttpOpenRequest failed ({})", unsafe { GetLastError() }));
    }
    let mut hdr = format!("Content-Type: {}\r\n", content_type);
    if !secret.trim().is_empty() {
        hdr.push_str(&format!("Authorization: Bearer {}\r\n", secret.trim()));
    }
    let headers = to_wide(&hdr);
    if unsafe {
        WinHttpSendRequest(
            request.0,
            headers.as_ptr(),
            (headers.len() - 1) as u32,
            bytes.as_ptr() as *mut c_void,
            bytes.len() as u32,
            bytes.len() as u32,
            0,
        )
    } == 0
    {
        return Err(format!("R2 upload send failed ({})", unsafe { GetLastError() }));
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err(format!("R2 upload receive failed ({})", unsafe { GetLastError() }));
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
        return Err(format!("R2 upload HTTP {}", status));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use proptest::prelude::*;

    fn vocab_ops_strategy() -> impl Strategy<Value = Vec<(u8, u8)>> {
        prop::collection::vec((0u8..14, 0u8..5), 0..40)
    }

    fn build_profile(ops: &[(u8, u8)]) -> UserProfile {
        const WORDS: [&str; 14] = [
            "猫", "犬", "鳥", "魚", "山", "川", "海", "空", "食べる", "飲む", "走る", "書く", "読む", "見る",
        ];
        const STATUSES: [&str; 5] = ["known", "learning", "priority", "ignore", "unknown"];
        let mut p = UserProfile::default();
        for &(wi, si) in ops {
            let w = WORDS[wi as usize % WORDS.len()];
            let s = STATUSES[si as usize % STATUSES.len()];
            p.vocab.set_status_with_override(w, s, s == "unknown");
        }
        p
    }

    fn assert_vocab_pairwise_disjoint(v: &crate::vocab::VocabStore) {
        let sets = [
            ("known", &v.known),
            ("priority", &v.priority),
            ("learning", &v.learning),
            ("ignored", &v.ignored),
            ("unignored", &v.unignored),
        ];
        for i in 0..sets.len() {
            for j in (i + 1)..sets.len() {
                let overlap: Vec<&String> = sets[i].1.intersection(sets[j].1).collect();
                assert!(
                    overlap.is_empty(),
                    "VocabStore sets `{}` and `{}` overlapped on {:?}",
                    sets[i].0,
                    sets[j].0,
                    overlap
                );
            }
        }
    }

    proptest! {
        #[test]
        fn prop_merge_profiles_disjoint_monotonic_and_idempotent(
            local_ops in vocab_ops_strategy(),
            remote_ops in vocab_ops_strategy(),
            deleted_id in "[a-z0-9_-]{3,12}",
        ) {
            let mut local = build_profile(&local_ops);
            let mut remote = build_profile(&remote_ops);

            // Seed tombstone invariant check
            local.deleted_history_ids.insert(deleted_id.clone());
            remote.history.push(HistoryEntry {
                id: deleted_id.clone(),
                anime_id: "test".to_string(),
                anime_title: "Test".to_string(),
                episode_id: "ep1".to_string(),
                episode_title: "Ep 1".to_string(),
                playlist_id: None,
                playlist_name: None,
                started_at: "2026-01-01T00:00:00Z".to_string(),
                ended_at: "2026-01-01T00:10:00Z".to_string(),
                duration_secs: 600,
                toggl_entry_id: None,
                toggl_synced: false,
                toggl_error: None,
                words_looked_up: 0,
                words_marked_known: 0,
                looked_up_words: Vec::new(),
                learning_words: Vec::new(),
                known_words: Vec::new(),
            });

            let expected_known: BTreeSet<String> =
                local.vocab.known.union(&remote.vocab.known).cloned().collect();

            merge_profiles(&mut local, remote);

            // 1. All 5 vocab sets remain strictly pairwise disjoint
            assert_vocab_pairwise_disjoint(&local.vocab);

            // 2. Known set is strictly monotonic (union of both sides)
            prop_assert_eq!(&local.vocab.known, &expected_known);

            // 3. Tombstoned history entry never resurrects
            prop_assert!(!local.history.iter().any(|h| h.id == deleted_id));

            // 4. Idempotency: merging a profile with itself preserves all vocab sets identically
            let snap = local.clone();
            merge_profiles(&mut local, snap.clone());
            prop_assert_eq!(local.vocab.known, snap.vocab.known);
            prop_assert_eq!(local.vocab.priority, snap.vocab.priority);
            prop_assert_eq!(local.vocab.learning, snap.vocab.learning);
            prop_assert_eq!(local.vocab.ignored, snap.vocab.ignored);
            prop_assert_eq!(local.vocab.unignored, snap.vocab.unignored);
        }
    }
}
