use super::*;

pub(super) fn hash_pin(salt: &str, pin: &str) -> String {
    let p = pin.trim();
    if p.is_empty() {
        return String::new();
    }
    let mut h1: u64 = 0xcbf29ce484222325;
    let mut h2: u64 = 0x84222325cbf29ce4;
    let input = format!("mingo-pin:{}:{}", salt, p);
    for round in 0..2048u64 {
        for b in input.as_bytes() {
            h1 ^= (*b as u64).wrapping_add(round);
            h1 = h1.wrapping_mul(0x100000001b3);
            h2 ^= h1.rotate_left(17) ^ (*b as u64);
            h2 = h2.wrapping_mul(0x100000001b3);
        }
    }
    format!("{:016x}{:016x}", h1, h2)
}

pub(super) fn profile_path_for_account(app_root: &Path, account_id: &str) -> PathBuf {
    if account_id.is_empty() || account_id == "default" {
        app_root.join("profile").join("profile.json")
    } else {
        let dir = app_root.join("profile").join("users").join(account_id);
        let _ = fs::create_dir_all(&dir);
        dir.join("profile.json")
    }
}


pub(super) fn normalize_ctx_key_part(s: &str, max_chars: usize) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join("")
        .chars()
        .take(max_chars)
        .collect()
}

pub(super) fn dict_context_cache_key(surface: &str, lemma: &str, sentence: &str, _media_title: &str) -> String {
    format!(
        "{}|{}|{}",
        normalize_ctx_key_part(surface, 24),
        normalize_ctx_key_part(lemma, 24),
        normalize_ctx_key_part(sentence, 120),
    )
}

pub(super) fn load_dict_context_cache(path: &Path) -> HashMap<String, agent::ContextualDictResult> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub(super) fn save_dict_context_cache(path: &Path, map: &HashMap<String, agent::ContextualDictResult>) {
    if let Ok(json) = serde_json::to_string(map) {
        let tmp = path.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, path);
        } else {
            let _ = fs::write(path, &json);
        }
    }
}

pub(super) fn has_ai_auth_configured(st: &SharedState, acct_id: &str) -> bool {
    let acct_key = st
        .loaded_users
        .get(acct_id)
        .map(|u| !u.data.config.gemini_api_key.trim().is_empty())
        .unwrap_or(false);
    acct_key
        || !st.host_gemini_api_key.trim().is_empty()
        || !st.google_oauth.access_token.trim().is_empty()
        || !st.google_oauth.refresh_token.trim().is_empty()
}


pub(super) fn json_header() -> Header {
    Header::from_bytes("Content-Type", "application/json; charset=utf-8").unwrap()
}

pub(super) fn respond_json_bytes(req: Request, status: u16, body: Vec<u8>, cookie_header: Option<&str>) {
    let want_gz = body.len() > 1024 && auth::accepts_gzip(&req);
    let (payload, is_gz) = if want_gz {
        if let Some(gz) = auth::compress_gzip_fast(&body) {
            if gz.len() + 32 < body.len() {
                (gz, true)
            } else {
                (body, false)
            }
        } else {
            (body, false)
        }
    } else {
        (body, false)
    };
    let mut resp = Response::from_data(payload)
        .with_status_code(StatusCode(status))
        .with_header(json_header());
    if is_gz {
        resp = resp
            .with_header(Header::from_bytes("Content-Encoding", "gzip").unwrap())
            .with_header(Header::from_bytes("Vary", "Accept-Encoding").unwrap());
    }
    if let Some(ck) = cookie_header {
        resp = resp.with_header(Header::from_bytes("Set-Cookie", ck).unwrap());
    }
    let _ = req.respond(resp);
}

#[derive(Clone)]
pub(super) struct CachedJsonPayload {
    pub(super) raw: Arc<Vec<u8>>,
    pub(super) gzip: Option<Arc<Vec<u8>>>,
}

impl CachedJsonPayload {
    pub(super) fn from_value<T: Serialize>(value: &T) -> Self {
        let raw = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
        let gzip = if raw.len() > 1024 {
            auth::compress_gzip_fast(&raw)
                .filter(|g| g.len() + 32 < raw.len())
                .map(Arc::new)
        } else {
            None
        };
        Self {
            raw: Arc::new(raw),
            gzip,
        }
    }

    pub(super) fn respond(&self, req: Request, status: u16) {
        let use_gz = auth::accepts_gzip(&req) && self.gzip.is_some();
        let data_arc: Arc<Vec<u8>> = if use_gz {
            Arc::clone(self.gzip.as_ref().unwrap())
        } else {
            Arc::clone(&self.raw)
        };
        let len = data_arc.len();
        struct ArcReader(Arc<Vec<u8>>, usize);
        impl std::io::Read for ArcReader {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                let rem = &self.0[self.1..];
                if rem.is_empty() {
                    return Ok(0);
                }
                let n = rem.len().min(buf.len());
                buf[..n].copy_from_slice(&rem[..n]);
                self.1 += n;
                Ok(n)
            }
        }
        let mut headers = vec![json_header()];
        if use_gz {
            headers.push(Header::from_bytes("Content-Encoding", "gzip").unwrap());
            headers.push(Header::from_bytes("Vary", "Accept-Encoding").unwrap());
        }
        let resp = Response::new(StatusCode(status), headers, ArcReader(data_arc, 0), Some(len), None);
        let _ = req.respond(resp);
    }
}

pub(super) fn respond_json<T: Serialize>(req: Request, status: u16, value: &T) {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    respond_json_bytes(req, status, body, None);
}

pub(super) fn respond_json_with_cookie<T: Serialize>(req: Request, status: u16, value: &T, cookie_header: &str) {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    respond_json_bytes(req, status, body, Some(cookie_header));
}

pub(super) fn respond_err(req: Request, status: u16, msg: &str) {
    respond_json(req, status, &serde_json::json!({ "error": msg }));
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum BodyReadError {
    TooLarge(usize),
    Io(String),
}

impl BodyReadError {
    pub(super) fn status_code(&self) -> u16 {
        match self {
            Self::TooLarge(_) => 413,
            Self::Io(_) => 400,
        }
    }

    pub(super) fn message(&self) -> String {
        match self {
            Self::TooLarge(limit) => format!("Request body too large (max {} bytes)", limit),
            Self::Io(e) => format!("Failed reading request body: {}", e),
        }
    }
}

pub(super) fn read_reader_capped<R: Read>(
    reader: R,
    content_length_hint: Option<u64>,
    max_bytes: usize,
) -> Result<String, BodyReadError> {
    if let Some(cl) = content_length_hint {
        if cl > max_bytes as u64 {
            return Err(BodyReadError::TooLarge(max_bytes));
        }
    }
    let cap = content_length_hint
        .map(|n| (n as usize).min(max_bytes))
        .unwrap_or(0)
        .min(64 * 1024);
    let mut buf: Vec<u8> = Vec::with_capacity(cap);
    reader
        .take((max_bytes as u64).saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| BodyReadError::Io(e.to_string()))?;
    if buf.len() > max_bytes {
        return Err(BodyReadError::TooLarge(max_bytes));
    }
    String::from_utf8(buf).map_err(|e| BodyReadError::Io(format!("Invalid UTF-8: {}", e)))
}

pub(super) fn read_body_capped(req: &mut Request, max_bytes: usize) -> Result<String, BodyReadError> {
    let cl_header = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("Content-Length"))
        .map(|h| h.value.as_str().trim());
    let cl_hint: Option<u64> = match cl_header {
        Some(raw) => match raw.parse::<u64>() {
            Ok(n) => Some(n),
            Err(_) => {
                if !raw.is_empty() && raw.chars().all(|c| c.is_ascii_digit()) {
                    return Err(BodyReadError::TooLarge(max_bytes));
                }
                None
            }
        },
        None => None,
    };
    read_reader_capped(req.as_reader(), cl_hint, max_bytes)
}

pub(super) fn read_body_string(req: &mut Request) -> Result<String, String> {
    let mut s = String::new();
    req.as_reader()
        .read_to_string(&mut s)
        .map_err(|e| format!("Failed reading request body: {}", e))?;
    Ok(s)
}

pub(super) fn mime_for_ext(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "mp3" => "audio/mpeg",
        "m4a" | "aac" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "webm" => "video/webm",
        "mp4" | "m4v" => "video/mp4",
        "m4s" => "video/iso.segment",
        "mkv" => "video/x-matroska",
        "mov" => "video/quicktime",
        "ts" => "video/mp2t",
        "m3u8" => "application/vnd.apple.mpegurl",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

pub(super) fn safe_segment(seg: &str) -> Option<String> {
    let decoded = percent_decode_str(seg).decode_utf8().ok()?.into_owned();
    if decoded.is_empty()
        || decoded.contains('/')
        || decoded.contains('\\')
        || decoded.contains("..")
        || decoded.contains('\0')
    {
        None
    } else {
        Some(decoded)
    }
}

pub(super) fn build_toggl_description(cfg: &AppConfig, anime_title: &str, episode_title: &str) -> String {
    let tpl = if cfg.description_template.trim().is_empty() {
        "{anime} — {episode}"
    } else {
        cfg.description_template.as_str()
    };
    tpl.replace("{anime}", anime_title)
        .replace("{episode}", episode_title)
}

pub(super) fn build_toggl_tags(cfg: &AppConfig, anime_title: &str) -> Vec<String> {
    let mut tags: Vec<String> = cfg
        .toggl_tags
        .iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();
    if cfg.toggl_tag_anime && !anime_title.trim().is_empty() {
        if !tags.iter().any(|t| t.eq_ignore_ascii_case(anime_title)) {
            tags.push(anime_title.to_string());
        }
    }
    tags
}

/// Computes the exact number of seconds inside `[cand_start, cand_end]` that are NOT already
/// covered by any logged interval in `history` (making concurrent multi-tab / multi-device
/// double-counting mathematically impossible: logged time over any window never exceeds 1.0x wall clock!).
pub(super) fn compute_non_overlapping_secs(cand_start: i64, cand_end: i64, history: &[HistoryEntry]) -> u64 {
    if cand_end <= cand_start {
        return 0;
    }
    let mut covered: Vec<(i64, i64)> = Vec::new();
    for h in history.iter().take(60) {
        let Some(hs) = timeutil::parse_rfc3339_unix(&h.started_at) else { continue };
        let he = timeutil::parse_rfc3339_unix(&h.ended_at)
            .unwrap_or_else(|| hs + h.duration_secs as i64);
        // Tight effective interval covered by this entry (capped to actual logged duration ending at `he`
        // so paused gaps inside a coalesced episode do NOT wrongly block later real watching!)
        let eff_start = hs.max(he.saturating_sub(h.duration_secs as i64));
        let eff_end = he;
        if eff_end <= cand_start || eff_start >= cand_end {
            continue;
        }
        covered.push((eff_start.max(cand_start), eff_end.min(cand_end)));
    }
    if covered.is_empty() {
        return (cand_end - cand_start) as u64;
    }
    covered.sort_unstable_by_key(|&(s, _)| s);
    let mut overlap: i64 = 0;
    let mut cur_s = covered[0].0;
    let mut cur_e = covered[0].1;
    for &(s, e) in &covered[1..] {
        if s <= cur_e {
            cur_e = cur_e.max(e);
        } else {
            overlap += cur_e - cur_s;
            cur_s = s;
            cur_e = e;
        }
    }
    overlap += cur_e - cur_s;
    ((cand_end - cand_start) - overlap).max(0) as u64
}


/// Returns true for client-side SPA routes that should serve `UI_HTML` (gzip + ETag 304)
/// so direct loads, bookmarks, and browser reloads on `/watch/...`, `/anime/...`, `/dict/...`, etc.
/// work seamlessly without ever intercepting `/api/*`, `/stream*`, `/cover/*`, `/media/*`, or static files.
pub(super) fn is_spa_page_route(path: &str) -> bool {
    if path == "/" || path == "/index.html" {
        return true;
    }
    let trimmed = path.trim_start_matches('/');
    let first = trimmed.split('/').next().unwrap_or("");
    matches!(
        first,
        "anime"
            | "watch"
            | "youtube"
            | "anki"
            | "dict"
            | "books"
            | "cards"
            | "profile"
            | "friends"
            | "playlists"
            | "seeder"
            | "ai"
            | "settings"
            | "history"
            | "wordmap"
    )
}


pub(super) const MAX_PROFILE_IMAGE_URL_BYTES: usize = 1024;
pub(super) const MAX_REMOTE_IMAGE_BYTES: usize = 5 * 1024 * 1024;

struct TempFileGuard(PathBuf);

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn next_palette_tmp_path(suffix: &str) -> PathBuf {
    static PALETTE_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let seq = PALETTE_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    std::env::temp_dir().join(format!(
        "sango_palette_{}_{}.{}",
        std::process::id(),
        seq,
        suffix
    ))
}

pub(super) fn is_valid_image_magic(bytes: &[u8]) -> bool {
    if bytes.len() < 6 {
        return false;
    }
    // PNG
    if bytes.len() >= 8 && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return true;
    }
    // JPEG
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return true;
    }
    // GIF87a / GIF89a
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return true;
    }
    // WebP (RIFF....WEBP)
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return true;
    }
    // BMP
    if bytes.starts_with(b"BM") {
        return true;
    }
    // AVIF / HEIF ISO BMFF
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        return true;
    }
    false
}

/// Validates a user-supplied profile image URL (`avatar_url` / `background_url`) against SSRF:
/// allows empty string, safe local relative `/profile-media/<file>` or `/avatars/<file>` paths,
/// or public `http://`/`https://` URLs whose DNS resolution contains zero private/loopback/link-local IPs.
pub(super) fn validate_safe_remote_image_url(raw: &str) -> Result<(), String> {
    let t = raw.trim();
    if t.is_empty() {
        return Ok(());
    }
    if t.len() > MAX_PROFILE_IMAGE_URL_BYTES {
        return Err(format!(
            "Image URL is too long (max {} bytes)",
            MAX_PROFILE_IMAGE_URL_BYTES
        ));
    }
    if t.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Image URL contains invalid control or whitespace characters".into());
    }
    if t.starts_with('/') {
        if t.starts_with("//") {
            return Err("Protocol-relative image URLs are not allowed".into());
        }
        if let Some(rest) = t.strip_prefix("/profile-media/") {
            if safe_segment(rest).is_some() {
                return Ok(());
            }
            return Err("Invalid /profile-media/ path".into());
        }
        if let Some(rest) = t.strip_prefix("/avatars/") {
            if safe_segment(rest).is_some() {
                return Ok(());
            }
            return Err("Invalid /avatars/ path".into());
        }
        return Err("Relative image URL must start with /profile-media/ or /avatars/".into());
    }
    let _ = cloud_sync::resolve_and_validate_outbound_public_url(t)?;
    Ok(())
}

fn resolve_redirect_url(base: &cloud_sync::ParsedOutboundUrl, location: &str) -> Option<String> {
    let loc = location.trim();
    if loc.is_empty() || loc.len() > 2048 || loc.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    if loc.starts_with("http://") || loc.starts_with("https://") {
        return Some(loc.to_string());
    }
    if loc.starts_with("//") {
        return Some(format!("{}:{}", base.scheme, loc));
    }
    if loc.starts_with('/') {
        return Some(format!("{}{}", base.origin, loc));
    }
    None
}

fn parse_curl_response_headers(raw_hdrs: &str) -> (u16, Option<String>, Option<String>) {
    let mut status: u16 = 0;
    let mut location: Option<String> = None;
    let mut content_type: Option<String> = None;
    for line in raw_hdrs.lines() {
        let l = line.trim_end_matches('\r');
        if l.starts_with("HTTP/") {
            status = l
                .split_whitespace()
                .nth(1)
                .and_then(|s| s.parse::<u16>().ok())
                .unwrap_or(0);
            location = None;
            content_type = None;
            continue;
        }
        if let Some((k, v)) = l.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if kl == "location" && !val.is_empty() {
                location = Some(val.to_string());
            } else if kl == "content-type" && !val.is_empty() {
                content_type = Some(val.to_ascii_lowercase());
            }
        }
    }
    (status, location, content_type)
}

/// Downloads a remote raster image safely with per-hop DNS/IP SSRF validation, IP pinning,
/// redirect cap, hard wall-clock timeout, hard byte ceiling, Content-Type check, and magic-byte verification.
pub(super) fn download_safe_remote_image(
    url: &str,
    timeout: std::time::Duration,
    max_bytes: usize,
) -> Option<Vec<u8>> {
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    const MAX_REDIRECTS: usize = 5;
    let deadline = Instant::now() + timeout;
    let mut current_url = url.trim().to_string();
    let curl_bin = if cfg!(windows) { "curl.exe" } else { "/usr/bin/curl" };

    for _hop in 0..=MAX_REDIRECTS {
        let now = Instant::now();
        if now >= deadline {
            return None;
        }
        let rem_secs = (deadline - now).as_secs().clamp(1, 5);
        let connect_secs = rem_secs.min(3);

        let (parsed, ips) = cloud_sync::resolve_and_validate_outbound_public_url(&current_url).ok()?;
        let hdr_guard = TempFileGuard(next_palette_tmp_path("hdr"));

        let mut cmd = Command::new(curl_bin);
        cmd.args([
            "-sS",
            "--http1.1",
            "--proto",
            "=http,https",
            "--max-redirs",
            "0",
            "--connect-timeout",
            &connect_secs.to_string(),
            "--max-time",
            &rem_secs.to_string(),
            "--max-filesize",
            &max_bytes.to_string(),
            "-A",
            "Sango/1.0",
            "-D",
        ]);
        cmd.arg(&hdr_guard.0);
        if let Some(res_arg) = cloud_sync::curl_resolve_arg(&parsed, &ips) {
            cmd.args(["--resolve", &res_arg]);
        }
        cmd.arg("--")
            .arg(&current_url)
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        let mut child = cmd.spawn().ok()?;
        let mut body_bytes: Vec<u8> = Vec::new();
        if let Some(stdout) = child.stdout.take() {
            let _ = stdout
                .take((max_bytes as u64).saturating_add(1))
                .read_to_end(&mut body_bytes);
        }
        if body_bytes.len() > max_bytes {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        let exit_ok = loop {
            match child.try_wait() {
                Ok(Some(st)) => break st.success(),
                Ok(None) => {
                    if Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return None;
                    }
                    std::thread::sleep(Duration::from_millis(15));
                }
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
            }
        };
        if !exit_ok {
            return None;
        }

        let raw_hdrs = fs::read_to_string(&hdr_guard.0).unwrap_or_default();
        let (status, location, content_type) = parse_curl_response_headers(&raw_hdrs);
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let next_loc = location?;
            current_url = resolve_redirect_url(&parsed, &next_loc)?;
            continue;
        }
        if status != 200 {
            return None;
        }
        if let Some(ct) = content_type {
            let mime = ct.split(';').next().unwrap_or("").trim();
            if mime == "image/svg+xml"
                || (!mime.starts_with("image/") && mime != "application/octet-stream")
            {
                return None;
            }
        }
        if body_bytes.len() > max_bytes || !is_valid_image_magic(&body_bytes) {
            return None;
        }
        return Some(body_bytes);
    }
    None
}

pub(super) fn sample_vibrant_palette_from_local_file(local_path: &Path) -> Option<(String, String)> {
    use std::process::Stdio;
    use std::time::{Duration, Instant};

    let mut f = File::open(local_path).ok()?;
    let mut head = [0u8; 16];
    let n = f.read(&mut head).ok()?;
    if !is_valid_image_magic(&head[..n]) {
        return None;
    }

    let mut child = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-i",
        ])
        .arg(local_path)
        .args([
            "-vframes",
            "1",
            "-vf",
            "scale=24:24:flags=area",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;

    let deadline = Instant::now() + Duration::from_secs(5);
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    };
    if !status.success() {
        return None;
    }
    let mut stdout_bytes = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        let _ = stdout.take(4096).read_to_end(&mut stdout_bytes);
    }
    if stdout_bytes.len() < 3 * 16 {
        return None;
    }
    let rgb_to_hsl = |r: f32, g: f32, b: f32| -> (f32, f32, f32) {
        let max = r.max(g).max(b);
        let min = r.min(g).min(b);
        let l = (max + min) * 0.5;
        let d = max - min;
        if d < 1e-4 {
            return (0.0, 0.0, l);
        }
        let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
        let h = if (max - r).abs() < 1e-4 {
            ((g - b) / d + if g < b { 6.0 } else { 0.0 }) * 60.0
        } else if (max - g).abs() < 1e-4 {
            ((b - r) / d + 2.0) * 60.0
        } else {
            ((r - g) / d + 4.0) * 60.0
        };
        (h % 360.0, s, l)
    };
    let hsl_to_hex = |h: f32, s: f32, l: f32| -> String {
        let c = (1.0 - (2.0 * l - 1.0).abs()) * s;
        let x = c * (1.0 - ((h / 60.0) % 2.0 - 1.0).abs());
        let m = l - c * 0.5;
        let (r1, g1, b1) = match (h as i32) % 360 {
            0..=59 => (c, x, 0.0),
            60..=119 => (x, c, 0.0),
            120..=179 => (0.0, c, x),
            180..=239 => (0.0, x, c),
            240..=299 => (x, 0.0, c),
            _ => (c, 0.0, x),
        };
        let to_u8 = |v: f32| ((v + m).clamp(0.0, 1.0) * 255.0).round() as u8;
        format!("#{:02X}{:02X}{:02X}", to_u8(r1), to_u8(g1), to_u8(b1))
    };

    // 18 hue buckets (20 deg each) weighted by vibrancy = saturation * mid-luminance
    let mut bucket_w = [0.0f32; 18];
    let mut bucket_s = [0.0f32; 18];
    let mut bucket_l = [0.0f32; 18];
    let mut bucket_h = [0.0f32; 18];
    for px in stdout_bytes.chunks_exact(3) {
        let (r, g, b) = (px[0] as f32 / 255.0, px[1] as f32 / 255.0, px[2] as f32 / 255.0);
        let (h, s, l) = rgb_to_hsl(r, g, b);
        if s < 0.14 || l < 0.12 || l > 0.90 {
            continue;
        }
        let lum_score = 1.0 - (l - 0.52).abs() * 1.4;
        let w = (s * s) * lum_score.max(0.15);
        let bi = ((h / 20.0).floor() as usize).min(17);
        bucket_w[bi] += w;
        bucket_s[bi] += s * w;
        bucket_l[bi] += l * w;
        bucket_h[bi] += h * w;
    }
    let mut order: Vec<usize> = (0..18).filter(|&i| bucket_w[i] > 0.01).collect();
    order.sort_by(|&a, &b| bucket_w[b].partial_cmp(&bucket_w[a]).unwrap_or(std::cmp::Ordering::Equal));
    let b1 = *order.first()?;
    let h1 = (bucket_h[b1] / bucket_w[b1]) % 360.0;
    let s1 = (bucket_s[b1] / bucket_w[b1]).clamp(0.52, 0.86);
    let l1 = (bucket_l[b1] / bucket_w[b1]).clamp(0.48, 0.62);
    let c1 = hsl_to_hex(h1, s1, l1);

    let b2_opt = order.iter().skip(1).copied().find(|&bi| {
        let h2 = bucket_h[bi] / bucket_w[bi];
        let diff = (h1 - h2).abs();
        diff.min(360.0 - diff) >= 36.0
    });
    let c2 = if let Some(b2) = b2_opt {
        let h2 = (bucket_h[b2] / bucket_w[b2]) % 360.0;
        let s2 = (bucket_s[b2] / bucket_w[b2]).clamp(0.48, 0.82);
        let l2 = (bucket_l[b2] / bucket_w[b2]).clamp(0.46, 0.60);
        hsl_to_hex(h2, s2, l2)
    } else {
        hsl_to_hex((h1 + 42.0) % 360.0, s1.clamp(0.46, 0.78), (l1 - 0.04).clamp(0.44, 0.58))
    };
    Some((c1, c2))
}

pub(super) fn sample_vibrant_palette(src: &str) -> Option<(String, String)> {
    let trimmed = src.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let bytes = download_safe_remote_image(
            trimmed,
            std::time::Duration::from_secs(5),
            MAX_REMOTE_IMAGE_BYTES,
        )?;
        let tmp_guard = TempFileGuard(next_palette_tmp_path("img"));
        fs::write(&tmp_guard.0, &bytes).ok()?;
        return sample_vibrant_palette_from_local_file(&tmp_guard.0);
    }
    sample_vibrant_palette_from_local_file(Path::new(trimmed))
}
