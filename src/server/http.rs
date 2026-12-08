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


pub(super) fn sample_vibrant_palette(src: &str) -> Option<(String, String)> {
    let out = Command::new("ffmpeg")
        .args([
            "-v", "error", "-i", src,
            "-vframes", "1", "-vf", "scale=24:24:flags=area",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ])
        .output()
        .ok()?;
    if !out.status.success() || out.stdout.len() < 3 * 16 {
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
    for px in out.stdout.chunks_exact(3) {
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
