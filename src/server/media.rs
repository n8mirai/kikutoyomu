use super::*;

pub(super) fn probe_media_audio(src_input: &str) -> AudioProbeInfo {
    let out = Command::new("ffprobe")
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            "-select_streams",
            "a",
            src_input,
        ])
        .output();
    let Ok(out) = out else {
        return AudioProbeInfo {
            needs_aac_remux: false,
            audio_codec: String::new(),
            jpn_audio_idx: None,
            duration_secs: 0.0,
        };
    };
    let parsed: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap_or_default();
    let mut duration_secs = parsed
        .get("format")
        .and_then(|f| f.get("duration"))
        .and_then(|v| v.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| v.as_f64()))
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(0.0);
    let streams = parsed
        .get("streams")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if streams.is_empty() {
        return AudioProbeInfo {
            needs_aac_remux: false,
            audio_codec: String::new(),
            jpn_audio_idx: None,
            duration_secs,
        };
    }
    let mut chosen_pos: Option<usize> = None;
    let mut first_non_eng: Option<usize> = None;
    for (i, s) in streams.iter().enumerate() {
        if duration_secs <= 0.0 {
            if let Some(sd) = s
                .get("duration")
                .and_then(|v| v.as_str().and_then(|x| x.parse::<f64>().ok()).or_else(|| v.as_f64()))
                .filter(|d| d.is_finite() && *d > 0.0)
            {
                duration_secs = sd;
            }
        }
        let lang = s
            .get("tags")
            .and_then(|t| t.get("language").or_else(|| t.get("LANGUAGE")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let title = s
            .get("tags")
            .and_then(|t| t.get("title").or_else(|| t.get("TITLE")))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if lang == "jpn"
            || lang == "ja"
            || lang == "jp"
            || lang == "japanese"
            || title.contains("japanese")
            || title.contains("jpn")
        {
            chosen_pos = Some(i);
            break;
        }
        let is_dub = lang == "eng"
            || lang == "en"
            || lang == "english"
            || title.contains("english")
            || title.contains("dub");
        if !is_dub && first_non_eng.is_none() {
            first_non_eng = Some(i);
        }
    }
    let chosen_pos = chosen_pos.or(first_non_eng).unwrap_or(0);
    let chosen = &streams[chosen_pos];
    let codec = chosen
        .get("codec_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let stream_idx = chosen
        .get("index")
        .and_then(|v| v.as_u64())
        .map(|v| v as usize);
    // Chrome/Chromium decodes Opus, AAC, Vorbis, MP3, FLAC natively in MKV,
    // but plays SILENT video for Dolby AC-3 / E-AC-3 / DTS / TrueHD / MLP!
    // Also remux whenever the Japanese track is not track 0 OR when any other audio track
    // (such as an English dub!) exists / has `disposition.default == 1`, so browsers NEVER auto-play English dubs!
    let other_audio_is_default = streams.iter().enumerate().any(|(i, s)| {
        i != chosen_pos
            && s.get("disposition")
                .and_then(|d| d.get("default"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0)
                == 1
    });
    let browser_safe = matches!(
        codec.as_str(),
        "opus" | "aac" | "vorbis" | "mp3" | "flac" | ""
    );
    let needs_aac_remux = !browser_safe || chosen_pos != 0 || other_audio_is_default || streams.len() > 1;
    AudioProbeInfo {
        needs_aac_remux,
        audio_codec: codec,
        jpn_audio_idx: stream_idx,
        duration_secs,
    }
}

pub(super) fn remux_cache_key_and_path(app_root: &Path, anime_id: &str, filename: &str) -> (String, PathBuf) {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in format!("aac:{}/{}", anime_id, filename).as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let key = format!("{:016x}", h);
    let path = app_root
        .join("data")
        .join("remux_cache")
        .join(format!("{}.mkv", key));
    (key, path)
}

pub(super) static REMUX_JOBS: std::sync::OnceLock<Mutex<HashMap<String, String>>> = std::sync::OnceLock::new();

pub(super) fn run_lossless_aac_remux(src_input: &str, out_path: &Path, jpn_audio_idx: Option<usize>) -> bool {
    let tmp_path = out_path.with_extension("mkv.tmp");
    let _ = fs::remove_file(&tmp_path);
    let audio_map = jpn_audio_idx
        .map(|i| format!("0:{}", i))
        .unwrap_or_else(|| "0:a:0?".to_string());
    let try_enc = |enc: &str| -> bool {
        let _ = fs::remove_file(&tmp_path);
        let ok = Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                src_input,
                "-map",
                "0:v:0",
                "-map",
                &audio_map,
                "-c:v",
                "copy",
                "-c:a",
                enc,
                "-ac",
                "2",
                "-b:a",
                "192k",
                "-f",
                "matroska",
                &tmp_path.to_string_lossy(),
            ])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        ok && tmp_path.is_file()
            && fs::metadata(&tmp_path).map(|m| m.len() > 65_536).unwrap_or(false)
    };
    let ok = if cfg!(target_os = "macos") {
        try_enc("aac_at") || try_enc("aac")
    } else {
        try_enc("aac")
    };
    if ok {
        if fs::rename(&tmp_path, out_path).is_ok() {
            return true;
        }
    }
    let _ = fs::remove_file(&tmp_path);
    false
}

pub(super) fn ensure_aac_remux_started(
    app_root: PathBuf,
    src_input: String,
    cache_key: String,
    out_path: PathBuf,
    jpn_audio_idx: Option<usize>,
) -> (bool, bool, Option<String>) {
    if out_path.is_file() {
        return (true, false, None);
    }
    let jobs = REMUX_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
    let need_spawn = {
        let mut g = jobs.lock().unwrap();
        match g.get(&cache_key).map(|s| s.as_str()) {
            Some("running") => false,
            _ => {
                g.insert(cache_key.clone(), "running".to_string());
                true
            }
        }
    };
    if need_spawn {
        let cache_dir = app_root.join("data").join("remux_cache");
        let _ = fs::create_dir_all(&cache_dir);
        // Prune oldest remuxed MKVs (keep at most 6 recent episodes so SSD stays lean)
        if let Ok(rd) = fs::read_dir(&cache_dir) {
            let mut files: Vec<(std::time::SystemTime, PathBuf)> = rd
                .flatten()
                .filter(|e| {
                    let p = e.path();
                    p.is_file() && p.extension().and_then(|x| x.to_str()) == Some("mkv")
                })
                .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                .collect();
            files.sort_by_key(|(mt, _)| *mt);
            while files.len() >= 6 {
                if let Some((_, old)) = files.first().cloned() {
                    let _ = fs::remove_file(&old);
                    files.remove(0);
                }
            }
        }
        let key_c = cache_key.clone();
        let out_c = out_path.clone();
        thread::spawn(move || {
            let ok = run_lossless_aac_remux(&src_input, &out_c, jpn_audio_idx);
            let jobs = REMUX_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
            let mut g = jobs.lock().unwrap();
            if ok {
                g.remove(&key_c);
            } else {
                g.insert(key_c, "error:Audio remux failed".to_string());
            }
        });
    }
    let st = jobs.lock().unwrap().get(&cache_key).cloned();
    if out_path.is_file() {
        (true, false, None)
    } else if let Some(err) = st.as_deref().and_then(|s| s.strip_prefix("error:")) {
        (false, false, Some(err.to_string()))
    } else {
        (false, true, None)
    }
}

pub(super) fn m4a_cache_key_and_path(app_root: &Path, anime_id: &str, filename: &str) -> (String, PathBuf) {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in format!("m4a:{}/{}", anime_id, filename).as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    let key = format!("{:016x}", h);
    let path = app_root
        .join("data")
        .join("m4a_cache")
        .join(format!("{}.m4a", key));
    (key, path)
}

pub(super) static M4A_JOBS: std::sync::OnceLock<Mutex<HashMap<String, String>>> = std::sync::OnceLock::new();

pub(super) fn run_audio_only_m4a_extract(src_input: &str, out_path: &Path, jpn_audio_idx: Option<usize>) -> bool {
    let tmp_path = out_path.with_extension("m4a.tmp");
    let _ = fs::remove_file(&tmp_path);
    let audio_map = jpn_audio_idx
        .map(|i| format!("0:{}", i))
        .unwrap_or_else(|| "0:a:0?".to_string());
    let try_enc = |enc: &str| -> bool {
        let _ = fs::remove_file(&tmp_path);
        let ok = Command::new("ffmpeg")
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                src_input,
                "-map",
                &audio_map,
                "-vn",
                "-sn",
                "-dn",
                "-c:a",
                enc,
                "-ac",
                "2",
                "-b:a",
                "128k",
                "-movflags",
                "+faststart",
                "-f",
                "ipod",
                &tmp_path.to_string_lossy(),
            ])
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        ok && tmp_path.is_file()
            && fs::metadata(&tmp_path).map(|m| m.len() > 16_384).unwrap_or(false)
    };
    let ok = if cfg!(target_os = "macos") {
        try_enc("aac_at") || try_enc("aac")
    } else {
        try_enc("aac")
    };
    if ok && fs::rename(&tmp_path, out_path).is_ok() {
        return true;
    }
    let _ = fs::remove_file(&tmp_path);
    false
}

pub(super) fn ensure_m4a_started(
    app_root: PathBuf,
    src_input: String,
    cache_key: String,
    out_path: PathBuf,
    jpn_audio_idx: Option<usize>,
) -> (bool, bool, Option<String>) {
    if out_path.is_file() {
        return (true, false, None);
    }
    let jobs = M4A_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
    let need_spawn = {
        let mut g = jobs.lock().unwrap();
        match g.get(&cache_key).map(|s| s.as_str()) {
            Some("running") => false,
            _ => {
                g.insert(cache_key.clone(), "running".to_string());
                true
            }
        }
    };
    if need_spawn {
        let cache_dir = app_root.join("data").join("m4a_cache");
        let _ = fs::create_dir_all(&cache_dir);
        // Keep up to 16 cached driving-mode .m4a tracks (~20MB each -> tiny footprint, instant binge/drive!)
        if let Ok(rd) = fs::read_dir(&cache_dir) {
            let mut files: Vec<(std::time::SystemTime, PathBuf)> = rd
                .flatten()
                .filter(|e| {
                    let p = e.path();
                    p.is_file() && p.extension().and_then(|x| x.to_str()) == Some("m4a")
                })
                .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
                .collect();
            files.sort_by_key(|(mt, _)| *mt);
            while files.len() >= 16 {
                if let Some((_, old)) = files.first().cloned() {
                    let _ = fs::remove_file(&old);
                    files.remove(0);
                }
            }
        }
        let key_c = cache_key.clone();
        let out_c = out_path.clone();
        thread::spawn(move || {
            let ok = run_audio_only_m4a_extract(&src_input, &out_c, jpn_audio_idx);
            let jobs = M4A_JOBS.get_or_init(|| Mutex::new(HashMap::new()));
            let mut g = jobs.lock().unwrap();
            if ok {
                g.remove(&key_c);
            } else {
                g.insert(key_c, "error:Audio extraction failed".to_string());
            }
        });
    }
    let st = jobs.lock().unwrap().get(&cache_key).cloned();
    if out_path.is_file() {
        (true, false, None)
    } else if let Some(err) = st.as_deref().and_then(|s| s.strip_prefix("error:")) {
        (false, false, Some(err.to_string()))
    } else {
        (false, true, None)
    }
}

pub(super) fn get_or_probe_media_audio(
    state_arc: &Arc<Mutex<SharedState>>,
    anime_id: &str,
    filename: &str,
    src_input: &str,
) -> AudioProbeInfo {
    let cache_k = format!("{}/{}", anime_id, filename);
    if let Some(hit) = state_arc.lock().unwrap().audio_probe_cache.get(&cache_k).cloned() {
        return hit;
    }
    let info = probe_media_audio(src_input);
    {
        let mut st = state_arc.lock().unwrap();
        st.audio_probe_cache.insert(cache_k, info.clone());
        // Opportunistically backfill missing episode duration_secs in memory so players never guess!
        if info.duration_secs.is_finite() && info.duration_secs > 1.0 {
            if let Some(anime) = st.library.iter_mut().find(|a| a.id == anime_id) {
                if let Some(ep) = anime.episodes.iter_mut().find(|e| e.filename.as_deref() == Some(filename)) {
                    if ep.duration_secs.unwrap_or(0) == 0 {
                        ep.duration_secs = Some(info.duration_secs.round() as u64);
                    }
                }
            }
        }
    }
    info
}

pub(super) fn handle_stream(req: Request, file_path: &Path) {
    let mut file = match File::open(file_path) {
        Ok(f) => f,
        Err(_) => {
            respond_err(req, 404, "Audio file not found");
            return;
        }
    };
    let file_len = match file.metadata() {
        Ok(m) => m.len(),
        Err(_) => {
            respond_err(req, 500, "Could not inspect audio file");
            return;
        }
    };
    let mime = mime_for_ext(file_path);

    if req.method() == &Method::Head {
        let resp = Response::empty(StatusCode(200))
            .with_header(Header::from_bytes("Content-Type", mime).unwrap())
            .with_header(Header::from_bytes("Accept-Ranges", "bytes").unwrap())
            .with_header(Header::from_bytes("Content-Length", file_len.to_string()).unwrap());
        let _ = req.respond(resp);
        return;
    }

    let range_hdr = req
        .headers()
        .iter()
        .find(|h| h.field.equiv("Range"))
        .map(|h| h.value.as_str().to_string());

    if let Some(rh) = range_hdr {
        if let Some(spec) = rh.strip_prefix("bytes=") {
            let parts: Vec<&str> = spec.split(',').next().unwrap_or("").split('-').collect();
            if parts.len() == 2 {
                let start: u64 = parts[0].trim().parse().unwrap_or(0);
                let end: u64 = if parts[1].trim().is_empty() {
                    // Stream in smooth 1 MB chunks or up to EOF
                    (start + 1_048_575).min(file_len.saturating_sub(1))
                } else {
                    parts[1]
                        .trim()
                        .parse::<u64>()
                        .unwrap_or(file_len.saturating_sub(1))
                        .min(file_len.saturating_sub(1))
                };
                if start >= file_len || start > end {
                    let resp = Response::empty(StatusCode(416)).with_header(
                        Header::from_bytes("Content-Range", format!("bytes */{}", file_len))
                            .unwrap(),
                    );
                    let _ = req.respond(resp);
                    return;
                }
                let chunk_len = (end - start) + 1;
                if file.seek(SeekFrom::Start(start)).is_ok() {
                    let is_immutable_seg = file_path
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("ts") || e.eq_ignore_ascii_case("m4s"))
                        .unwrap_or(false)
                        || file_path.file_name().and_then(|n| n.to_str()) == Some("init.mp4");
                    let cache_hdr = if is_immutable_seg {
                        "public, max-age=86400, immutable"
                    } else {
                        "private, max-age=3600"
                    };
                    let headers = vec![
                        Header::from_bytes("Content-Type", mime).unwrap(),
                        Header::from_bytes("Accept-Ranges", "bytes").unwrap(),
                        Header::from_bytes(
                            "Content-Range",
                            format!("bytes {}-{}/{}", start, end, file_len),
                        )
                        .unwrap(),
                        Header::from_bytes("Cache-Control", cache_hdr).unwrap(),
                    ];
                    let resp = Response::new(
                        StatusCode(206),
                        headers,
                        file.take(chunk_len),
                        Some(chunk_len as usize),
                        None,
                    );
                    let _ = req.respond(resp);
                    return;
                }
            }
        }
    }

    let resp = Response::from_file(file)
        .with_status_code(StatusCode(200))
        .with_header(Header::from_bytes("Content-Type", mime).unwrap())
        .with_header(Header::from_bytes("Accept-Ranges", "bytes").unwrap());
    let _ = req.respond(resp);
}

/// Resolves active AI auth:
/// (1) Gemini API key (aistudio.google.com/apikey — fast, reliable, token-efficient),
/// (2) Google OAuth 2.0 Bearer with automatic token refresh.

pub(super) fn find_ffmpeg() -> Option<PathBuf> {
    for p in ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"] {
        let pb = PathBuf::from(p);
        if pb.exists() {
            return Some(pb);
        }
    }
    if let Ok(pv) = std::env::var("PATH") {
        for dir in std::env::split_paths(&pv) {
            for name in ["ffmpeg.exe", "ffmpeg"] {
                let p = dir.join(name);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Runs local `whisper-cli` to generate speech-synced Japanese `.srt` subtitles for any local OR R2-streamed audio/video file.
/// Always prefers the Japanese audio track (`jpn`/`ja`) on dual-audio MKVs so English dubs are never transcribed!
#[allow(dead_code)]
pub(super) fn run_whisper_for_file(exe: &Path, model: &Path, media_path: &Path, remote_url: Option<&str>) -> Result<PathBuf, String> {
    if let Some(parent) = media_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let out_base = media_path.with_extension("");
    let srt_path = media_path.with_extension("srt");
    let use_remote = !media_path.is_file();
    let src_input = if !use_remote {
        media_path.to_string_lossy().to_string()
    } else if let Some(u) = remote_url.filter(|s| !s.trim().is_empty()) {
        u.to_string()
    } else {
        return Err("Episode media file not found locally or in cloud storage".into());
    };
    let ext = media_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let needs_ffmpeg = use_remote || ext != "wav";
    let mut temp_wav: Option<PathBuf> = None;
    let input_path = if needs_ffmpeg {
        let Some(ff) = find_ffmpeg() else {
            return Err("ffmpeg not found (needed to extract audio from video for Whisper)".into());
        };
        static WHISPER_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        let seq = WHISPER_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let wav = std::env::temp_dir().join(format!(
            "mingo_whisper_{}_{}_{}.wav",
            std::process::id(),
            timeutil::now_unix_secs(),
            seq
        ));
        let mut extracted = false;
        let mut last_ff_err = String::new();
        // Prefer Japanese audio stream on dual-audio MKVs; fall back cleanly to first audio stream
        for map_spec in ["0:a:m:language:jpn", "0:a:m:language:ja", "0:a:0"] {
            let _ = fs::remove_file(&wav);
            let mut fcmd = Command::new(&ff);
            fcmd.args(["-v", "error", "-y"]);
            if src_input.starts_with("http://") || src_input.starts_with("https://") {
                fcmd.args(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5"]);
            }
            fcmd.args(["-i", &src_input, "-map", map_spec, "-vn", "-ac", "1", "-ar", "16000", "-f", "wav"])
                .arg(&wav);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                fcmd.creation_flags(0x0800_0000);
            }
            match fcmd.output() {
                Ok(fout) if fout.status.success() && wav.metadata().map(|m| m.len() > 1024).unwrap_or(false) => {
                    extracted = true;
                    break;
                }
                Ok(fout) => {
                    let se = String::from_utf8_lossy(&fout.stderr);
                    let tail = se.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
                    if !tail.is_empty() {
                        last_ff_err = tail.chars().take(180).collect();
                    }
                }
                Err(e) => {
                    last_ff_err = format!("spawn ffmpeg: {}", e);
                }
            }
        }
        if !extracted {
            let _ = fs::remove_file(&wav);
            return Err(if last_ff_err.is_empty() {
                "ffmpeg audio extraction failed (no audio stream found)".into()
            } else {
                format!("ffmpeg audio extraction failed: {}", last_ff_err)
            });
        }
        temp_wav = Some(wav.clone());
        wav
    } else {
        media_path.to_path_buf()
    };

    let mut cmd = Command::new(exe);
    cmd.arg("-m")
        .arg(model)
        .arg("-l")
        .arg("ja")
        .arg("-t")
        .arg("8")
        .arg("-ml")
        .arg("72")
        .arg("-sow")
        .arg("-osrt")
        .arg("-of")
        .arg(&out_base)
        .arg(&input_path);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    let res = cmd.output();
    if let Some(tw) = temp_wav {
        let _ = fs::remove_file(tw);
    }
    match res {
        Ok(out) if out.status.success() && srt_path.exists() => Ok(srt_path),
        Ok(out) => {
            let err_txt = String::from_utf8_lossy(&out.stderr);
            let tail: String = err_txt.chars().rev().take(200).collect::<String>().chars().rev().collect();
            Err(format!("Whisper failed: {}", tail.trim()))
        }
        Err(e) => Err(format!("Failed to launch whisper-cli: {}", e)),
    }
}

/// Spawns background cover thumbnailing + Japanese subtitle matching (`kitsunekko-mirror` + Whisper fallback)
/// whenever a series is added/uploaded or auto-catalogued from a magnet.

pub(super) fn ensure_episode_thumb_from_input(
    series_dir: &Path,
    anime_id: &str,
    ep_id: &str,
    media_input: &str,
) -> bool {
    if media_input.trim().is_empty() {
        return false;
    }
    let safe_eid: String = ep_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let thumbs_dir = series_dir.join(".thumbs");
    let thumb_path = thumbs_dir.join(format!("{}.jpg", safe_eid));
    if thumb_path.is_file() {
        return false;
    }
    let _ = fs::create_dir_all(&thumbs_dir);
    let mut h: u64 = 5381;
    for b in format!("{}:{}", anime_id, ep_id).bytes() {
        h = h.wrapping_mul(33).wrapping_add(b as u64);
    }
    let seek_secs = 160 + (h % 900);
    let is_http = media_input.starts_with("http://") || media_input.starts_with("https://");
    let run_ff = |ss: u64| -> bool {
        let mut cmd = Command::new("ffmpeg");
        cmd.args(["-v", "error"]);
        if is_http {
            cmd.args(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "3"]);
        }
        cmd.args([
            "-ss",
            &ss.to_string(),
            "-i",
            media_input,
            "-vframes",
            "1",
            "-vf",
            "scale=320:-1",
            "-q:v",
            "4",
            "-y",
            &thumb_path.to_string_lossy(),
        ]);
        cmd.status().map(|s| s.success()).unwrap_or(false) && thumb_path.is_file()
    };
    if run_ff(seek_secs) {
        return true;
    }
    run_ff(20)
}

pub(super) fn ensure_episode_thumb_before_offload(
    series_dir: &Path,
    anime_id: &str,
    ep_id: &str,
    media_path: &Path,
) {
    if !crate::media_parser::is_video_path(media_path) {
        return;
    }
    ensure_episode_thumb_from_input(series_dir, anime_id, ep_id, &media_path.to_string_lossy());
}

