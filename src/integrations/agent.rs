use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::oauth::AiAuth;
use crate::subs::SubtitleCue;
use crate::synopsis::EpisodeSynopsis;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentMessage {
    pub role: String, // "user" | "model"
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentAction {
    pub tool: String,
    pub summary: String,
}

#[cfg(windows)]
fn winhttp_get_bytes(host_s: &str, path_s: &str) -> Result<Vec<u8>, String> {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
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

    let agent = to_wide("kiku-jp-immersion/0.1");
    let host = to_wide(host_s);
    let verb = to_wide("GET");
    let path = to_wide(path_s);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err("WinHttpOpen failed".into());
    }
    unsafe { WinHttpSetTimeouts(session.0, 4_000, 4_000, 5_000, 6_000); }

    let connect = Handle(unsafe {
        WinHttpConnect(session.0, host.as_ptr(), INTERNET_DEFAULT_HTTPS_PORT, 0)
    });
    if connect.0.is_null() {
        return Err("WinHttpConnect failed".into());
    }
    let request = Handle(unsafe {
        WinHttpOpenRequest(connect.0, verb.as_ptr(), path.as_ptr(), null(), null(), null(), WINHTTP_FLAG_SECURE)
    });
    if request.0.is_null() {
        return Err("WinHttpOpenRequest failed".into());
    }
    if unsafe { WinHttpSendRequest(request.0, null(), 0, null_mut(), 0, 0, 0) } == 0 {
        return Err("WinHttpSendRequest failed".into());
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err("WinHttpReceiveResponse failed".into());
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
        return Err(format!("HTTP {}", status));
    }

    let mut out = Vec::new();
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
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

#[cfg(not(windows))]
fn winhttp_get_bytes(host_s: &str, path_s: &str) -> Result<Vec<u8>, String> {
    use std::process::Command;

    let url = format!("https://{}{}", host_s, path_s);
    let out = Command::new("/usr/bin/curl")
        .args([
            "-sSL",
            "--max-time",
            "12",
            "-H",
            "User-Agent: kiku-jp-immersion/0.1",
            &url,
        ])
        .output()
        .map_err(|e| format!("Failed running curl: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "HTTP GET {} failed: {}",
            host_s,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(out.stdout)
}

#[cfg(windows)]
pub fn gemini_generate_raw(
    auth: &AiAuth,
    model: &str,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, String> {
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

    let (path_str, hdr_str) = match auth {
        AiAuth::ApiKey(key) => (
            format!("/v1beta/models/{}:generateContent?key={}", model, key.trim()),
            "Content-Type: application/json\r\nAccept: application/json\r\n".to_string(),
        ),
        AiAuth::Bearer(tok) => (
            format!("/v1beta/models/{}:generateContent", model),
            format!(
                "Content-Type: application/json\r\nAccept: application/json\r\nAuthorization: Bearer {}\r\n",
                tok.trim()
            ),
        ),
        AiAuth::GeminiCli(_) => {
            return Err("Add a Gemini API key in Settings (Google deprecated individual Gemini CLI login)".into());
        }
    };

    let req_body = payload.to_string();
    let agent = to_wide("kiku-jp-immersion/0.1");
    let host = to_wide("generativelanguage.googleapis.com");
    let verb = to_wide("POST");
    let path = to_wide(&path_str);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err(format!("WinHttpOpen failed ({})", unsafe { GetLastError() }));
    }
    unsafe { WinHttpSetTimeouts(session.0, 6_000, 6_000, 12_000, 18_000); }

    let connect = Handle(unsafe {
        WinHttpConnect(session.0, host.as_ptr(), INTERNET_DEFAULT_HTTPS_PORT, 0)
    });
    if connect.0.is_null() {
        return Err(format!("WinHttpConnect failed ({})", unsafe { GetLastError() }));
    }
    let request = Handle(unsafe {
        WinHttpOpenRequest(connect.0, verb.as_ptr(), path.as_ptr(), null(), null(), null(), WINHTTP_FLAG_SECURE)
    });
    if request.0.is_null() {
        return Err(format!("WinHttpOpenRequest failed ({})", unsafe { GetLastError() }));
    }

    let headers = to_wide(&hdr_str);
    let bytes = req_body.as_bytes();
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
        return Err(format!("Gemini send failed ({})", unsafe { GetLastError() }));
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err(format!("Gemini receive failed ({})", unsafe { GetLastError() }));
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

    let resp_str = String::from_utf8_lossy(&resp_bytes).to_string();
    if status < 200 || status >= 300 {
        return Err(format!("Gemini HTTP {}: {}", status, resp_str.chars().take(200).collect::<String>()));
    }
    serde_json::from_str(&resp_str).map_err(|e| format!("Invalid Gemini JSON: {}", e))
}

#[cfg(not(windows))]
pub fn gemini_generate_raw(
    auth: &AiAuth,
    model: &str,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let (url, auth_hdr) = match auth {
        AiAuth::ApiKey(key) => (
            format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent?key={}",
                model,
                key.trim()
            ),
            None,
        ),
        AiAuth::Bearer(tok) => (
            format!(
                "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
                model
            ),
            Some(format!("Authorization: Bearer {}", tok.trim())),
        ),
        AiAuth::GeminiCli(_) => {
            return Err("Add a Gemini API key in Settings (Google deprecated individual Gemini CLI login)".into());
        }
    };

    let req_body = payload.to_string();
    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args([
        "-sS",
        "--max-time",
        "12",
        "-X",
        "POST",
        "-H",
        "Content-Type: application/json",
        "-H",
        "Accept: application/json",
        "-H",
        "User-Agent: kiku-jp-immersion/0.1",
        "--data-binary",
        "@-",
        "-w",
        "\n%{http_code}",
    ]);
    if let Some(ref h) = auth_hdr {
        cmd.args(["-H", h]);
    }
    cmd.arg(&url)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning curl: {}", e))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(req_body.as_bytes());
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("curl wait failed: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "Gemini request failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let (resp_str, code_s) = raw.rsplit_once('\n').unwrap_or((&raw, "0"));
    let status: u16 = code_s.trim().parse().unwrap_or(0);
    if status < 200 || status >= 300 {
        return Err(format!(
            "Gemini HTTP {}: {}",
            status,
            resp_str.chars().take(200).collect::<String>()
        ));
    }
    serde_json::from_str(resp_str).map_err(|e| format!("Invalid Gemini JSON: {}", e))
}

/// Resilient modern Gemini Flash cascade: puts fast, low-latency Flash models first and fails over cleanly across timeouts, 503, 429, and 404.
pub fn gemini_generate_flash(
    auth: &AiAuth,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let models = [
        "gemini-3.5-flash",
        "gemini-flash-lite-latest",
        "gemini-3-flash-preview",
        "gemini-3.5-flash-lite",
        "gemini-3.6-flash",
        "gemini-flash-latest",
    ];
    let mut last_err = String::from("No Gemini model succeeded");
    for m in models {
        match gemini_generate_raw(auth, m, payload) {
            Ok(v) => return Ok(v),
            Err(e) => {
                let retryable = e.contains("HTTP 503")
                    || e.contains("HTTP 500")
                    || e.contains("HTTP 502")
                    || e.contains("HTTP 504")
                    || e.contains("HTTP 404")
                    || e.contains("HTTP 429")
                    || e.contains("12002")
                    || e.contains("timed out")
                    || e.contains("timeout")
                    || e.contains("Gemini request failed")
                    || e.contains("DEADLINE_EXCEEDED")
                    || e.contains("UNAVAILABLE");
                last_err = e;
                if !retryable {
                    return Err(last_err);
                }
            }
        }
    }
    Err(last_err)
}

/// Ultra-fast Flash-Lite-first Gemini cascade tailored for real-time contextual dictionary disambiguation.
pub fn gemini_generate_fast_dict(
    auth: &AiAuth,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let models = [
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-3-flash-preview",
        "gemini-3.5-flash",
        "gemini-flash-lite-latest",
    ];
    let mut last_err = String::from("No Gemini model succeeded");
    for m in models {
        match gemini_generate_raw(auth, m, payload) {
            Ok(v) => return Ok(v),
            Err(e) => {
                let retryable = e.contains("HTTP 503")
                    || e.contains("HTTP 500")
                    || e.contains("HTTP 502")
                    || e.contains("HTTP 504")
                    || e.contains("HTTP 404")
                    || e.contains("HTTP 429")
                    || e.contains("12002")
                    || e.contains("timed out")
                    || e.contains("timeout")
                    || e.contains("Gemini request failed")
                    || e.contains("DEADLINE_EXCEEDED")
                    || e.contains("UNAVAILABLE");
                last_err = e;
                if !retryable {
                    return Err(last_err);
                }
            }
        }
    }
    Err(last_err)
}

fn default_neg_one() -> i32 {
    -1
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ContextualDictResult {
    #[serde(default)]
    pub headword: String,
    #[serde(default)]
    pub reading: String,
    #[serde(default)]
    pub phrase: String,
    #[serde(default)]
    pub pos: String,
    #[serde(default)]
    pub contextual_meaning: String,
    #[serde(default)]
    pub nuance: String,
    #[serde(default)]
    pub mono_gloss: String,
    #[serde(default = "default_neg_one")]
    pub selected_entry_idx: i32,
    #[serde(default = "default_neg_one")]
    pub selected_sense_idx: i32,
    #[serde(default)]
    pub reground_word: String,
    #[serde(default)]
    pub reground_reading: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub regrounded_entry: Option<crate::dict::DictEntry>,
}

/// Context-aware Japanese dictionary disambiguation using fast Gemini Flash-Lite/Flash:
/// Resolves exact in-sentence meaning, polysemous senses (`する`, `かける`, `つく`, `ところ`, `分`, `よく`),
/// multi-word idioms & suru-verbs (`爆発する`, `気にする`, `戦う分には`), domain/gaming/anime terminology (`火力`, `振り方`),
/// and parser contraction edge cases (`わかん` -> `分かる`, `ござい` -> `ござる`)!
#[allow(clippy::too_many_arguments)]
pub fn contextual_dict_lookup(
    auth: &AiAuth,
    surface: &str,
    lemma: &str,
    pos: &str,
    reading: &str,
    before: &str,
    after: &str,
    sentence: &str,
    prev_cue: &str,
    next_cue: &str,
    media_title: &str,
    scene_context: &str,
    candidates: &[crate::dict::DictEntry],
) -> Result<ContextualDictResult, String> {
    // Build clearly bracketed sentence so the model knows the EXACT token occurrence
    let marked_sent = if !before.is_empty() || !after.is_empty() {
        format!("{}【{}】{}", before, surface, after)
    } else if !sentence.is_empty() && !surface.is_empty() {
        sentence.replacen(surface, &format!("【{}】", surface), 1)
    } else {
        format!("【{}】", surface)
    };

    let mut cand_lines = String::new();
    for (ei, e) in candidates.iter().take(4).enumerate() {
        cand_lines.push_str(&format!("[{}] {} ({})", ei, e.word, e.reading));
        for (si, s) in e.senses.iter().take(6).enumerate() {
            let defs = s.defs.iter().take(3).cloned().collect::<Vec<_>>().join("; ");
            let info_s = if !s.info.is_empty() {
                format!(" [{}]", s.info[0])
            } else {
                String::new()
            };
            cand_lines.push_str(&format!(" | {}: {}{}", si, defs, info_s));
        }
        cand_lines.push('\n');
    }

    let mut extra_ctx = String::new();
    if !prev_cue.trim().is_empty() {
        extra_ctx.push_str(&format!("Prev line: {}\n", prev_cue.trim()));
    }
    if !next_cue.trim().is_empty() {
        extra_ctx.push_str(&format!("Next line: {}\n", next_cue.trim()));
    }
    if !media_title.trim().is_empty() {
        extra_ctx.push_str(&format!("Media: {}\n", media_title.trim()));
    }
    if !scene_context.trim().is_empty() {
        extra_ctx.push_str(&format!("Scene: {}\n", scene_context.trim()));
    }

    let prompt = format!(
        "You are an expert Japanese-to-English contextual immersion dictionary.\n\
         Explain ONLY what the bracketed span 【{surface}】 means in this exact sentence.\n\
         Sentence: {marked_sent}\n\
         {extra_ctx}\
         Parser hint: lemma={lemma}, pos={pos}, reading={reading}\n\
         Local JMdict candidates:\n\
         {cand_lines}\n\
         RULES:\n\
         1. Pick the TRUE contextual meaning in THIS sentence and media domain (e.g. gaming/anime/spoken slang/colloquialism).\n\
         2. NEVER pick an unrelated homophone (e.g. 刷る/擦る/掏る for する, 和姦 for わかん, 五罪 for ござい) just because the kana matches.\n\
         3. If 【{surface}】 is part of a suru-verb, idiom, grammar pattern, or colloquial contraction (e.g. 爆発する, わかんねえ -> 分かる, 気にする, 戦う分には, ところではございます, いいにおいがする), set \"phrase\" to that exact in-sentence phrase (otherwise \"\").\n\
         4. If one of the Local JMdict candidates matches, set \"selected_entry_idx\" and \"selected_sense_idx\" to its exact 0-based indices. If NONE match (e.g. parser missed a contraction like わかん->分かる, or wrong kanji/reading), set both to -1 and fill \"reground_word\" (canonical dictionary base word) + \"reground_reading\" (hiragana).\n\
         5. \"contextual_meaning\": crisp dictionary-style English gloss for THIS sentence (<= 90 chars, semicolon-separated, NO meta-phrases like 'In this sentence').\n\
         6. \"nuance\": optional ultra-concise 1-sentence note (<= 115 chars) ONLY if grammar/idiom/tone/contraction/domain nuance helps; otherwise \"\".\n\
         7. \"mono_gloss\": natural concise Japanese gloss for this context (<= 55 chars).\n\
         Return ONLY valid JSON (no markdown fences) with keys:\n\
         {{\"headword\":\"\",\"reading\":\"\",\"phrase\":\"\",\"pos\":\"\",\"contextual_meaning\":\"\",\"nuance\":\"\",\"mono_gloss\":\"\",\"selected_entry_idx\":0,\"selected_sense_idx\":0,\"reground_word\":\"\",\"reground_reading\":\"\"}}",
        surface = surface,
        marked_sent = marked_sent,
        extra_ctx = extra_ctx,
        lemma = lemma,
        pos = pos,
        reading = reading,
        cand_lines = if cand_lines.is_empty() { "(none)\n" } else { &cand_lines },
    );

    let payload = serde_json::json!({
        "contents": [{ "parts": [{ "text": prompt }] }],
        "generationConfig": {
            "temperature": 0.1,
            "maxOutputTokens": 260,
            "responseMimeType": "application/json"
        }
    });

    let root = gemini_generate_fast_dict(auth, &payload)?;
    let text = root["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .ok_or_else(|| "Empty Gemini contextual dict response".to_string())?;
    let clean = match (text.find('{'), text.rfind('}')) {
        (Some(s), Some(e)) if e > s => &text[s..=e],
        _ => text.trim(),
    };
    let mut parsed: ContextualDictResult = serde_json::from_str(clean)
        .map_err(|e| format!("Failed parsing contextual dict JSON: {}", e))?;
    parsed.headword = parsed.headword.trim().to_string();
    parsed.reading = parsed.reading.trim().to_string();
    parsed.phrase = parsed.phrase.trim().to_string();
    parsed.pos = parsed.pos.trim().to_string();
    parsed.contextual_meaning = parsed.contextual_meaning.trim().to_string();
    parsed.nuance = parsed.nuance.trim().to_string();
    parsed.mono_gloss = parsed.mono_gloss.trim().to_string();
    parsed.reground_word = parsed.reground_word.trim().to_string();
    parsed.reground_reading = parsed.reground_reading.trim().to_string();
    if parsed.contextual_meaning.is_empty() {
        return Err("Contextual dict returned empty meaning".into());
    }
    Ok(parsed)
}

/// Suggests a clean 1-2 word broad category label when a user's YT search query is messy/long.
pub fn suggest_search_category(auth: &AiAuth, raw_query: &str) -> Option<String> {
    let payload = serde_json::json!({
        "contents": [{ "parts": [{ "text": format!(
            "Convert this YouTube search query into a clean 1-2 word category tab name (e.g. Gaming, Minecraft, Cooking, Tech, Vlog, Anime, Podcast, Travel). Return ONLY the short label, nothing else.\nQuery: {}",
            raw_query
        ) }] }],
        "generationConfig": { "temperature": 0.2, "maxOutputTokens": 16 }
    });
    let root = gemini_generate_flash(auth, &payload).ok()?;
    let txt = root["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()?
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .to_string();
    if txt.is_empty() || txt.len() > 24 {
        None
    } else {
        Some(txt)
    }
}

/// Converts a non-Japanese search query into a natural native Japanese YouTube search phrase
/// (e.g. "horror games" -> "ホラーゲーム 実況", "street food" -> "屋台 グルメ 日本").
pub fn localize_search_query_jp(auth: &AiAuth, raw_query: &str) -> Option<String> {
    let payload = serde_json::json!({
        "contents": [{ "parts": [{ "text": format!(
            "Translate/adapt this search query into the most natural 1-3 word Japanese YouTube search query that a native Japanese viewer would type to find Japanese videos on this topic. Return ONLY the Japanese search words, no quotes, no explanation.\nQuery: {}",
            raw_query
        ) }] }],
        "generationConfig": { "temperature": 0.2, "maxOutputTokens": 24 }
    });
    let root = gemini_generate_flash(auth, &payload).ok()?;
    let txt = root["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()?
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if txt.is_empty() || txt.chars().count() > 40 {
        None
    } else {
        Some(txt)
    }
}

/// Token-efficient multimodal YouTube synopsis generator:
/// Intakes compact timestamped Japanese transcript + 4 YouTube keyframe JPEGs (`hqdefault`, `hq1`, `hq2`, `hq3`)
/// using `gemini-2.5-flash-lite` (~$0.0005 per video, permanently cached in `synopses.json`!).
pub fn generate_yt_multimodal_synopsis(
    auth: &AiAuth,
    video_id: &str,
    channel: &str,
    title: &str,
    cues: &[SubtitleCue],
) -> Result<EpisodeSynopsis, String> {
    if cues.is_empty() {
        return Err("No subtitles available for this video".into());
    }

    // Compact transcript capped at ~10,000 chars for ultra-high token efficiency
    let mut transcript = String::new();
    for c in cues {
        let line = format!("[{}s] {}\n", c.start as u64, c.text.trim());
        if transcript.len() + line.len() > 10_000 {
            break;
        }
        transcript.push_str(&line);
    }

    // Fetch up to 4 lightweight YouTube keyframes in parallel (hqdefault, hq1, hq2, hq3)
    let names = ["hqdefault.jpg", "hq1.jpg", "hq2.jpg", "hq3.jpg"];
    let mut handles = Vec::new();
    for name in names {
        let path = format!("/vi/{}/{}", video_id, name);
        handles.push(std::thread::spawn(move || winhttp_get_bytes("i.ytimg.com", &path)));
    }
    let mut parts: Vec<serde_json::Value> = Vec::new();
    for h in handles {
        if let Ok(Ok(bytes)) = h.join() {
            if bytes.len() > 1000 && bytes.len() < 150_000 {
                let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
                parts.push(serde_json::json!({
                    "inlineData": { "mimeType": "image/jpeg", "data": b64 }
                }));
            }
        }
    }

    let prompt = format!(
        "You are an English immersion companion for a Japanese learner watching \"{}\" on channel \"{}\".\n\
        Using the keyframes and timestamped Japanese transcript below, return ONLY valid JSON (no markdown fences):\n\
        {{\"episode_summary\":\"2-3 concise English sentences summarizing this video (incorporating visual context from the frames).\",\n\
          \"series_summary\":\"1-2 concise English sentences describing this channel's style and vibe.\",\n\
          \"beats\":[{{\"start\":0,\"text\":\"One short evocative present-tense English line (<= 90 chars) describing what is happening right now\"}}]}}\n\
        Generate one beat roughly every 30-50 seconds covering the transcript.\n\nTranscript:\n{}",
        title, channel, transcript
    );
    parts.push(serde_json::json!({ "text": prompt }));

    let payload = serde_json::json!({
        "contents": [{ "parts": parts }],
        "generationConfig": {
            "temperature": 0.3,
            "responseMimeType": "application/json"
        }
    });

    // Resilient modern Gemini 3.x Flash cascade (multimodal keyframes + transcript, cached permanently!)
    let root = gemini_generate_flash(auth, &payload)?;

    let text = root["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .ok_or_else(|| "Empty Gemini response".to_string())?;
    let clean = match (text.find('{'), text.rfind('}')) {
        (Some(s), Some(e)) if e > s => &text[s..=e],
        _ => text.trim(),
    };
    let mut parsed: EpisodeSynopsis =
        serde_json::from_str(clean).map_err(|e| format!("Failed parsing YT synopsis JSON: {}", e))?;
    parsed.ai_generated = true;
    parsed.series_title = channel.to_string();
    parsed.beats.sort_by(|a, b| a.start.total_cmp(&b.start));
    Ok(parsed)
}

/// Returns the MCP-compatible Gemini tool declarations for the Kiku Immersion Agent.
pub fn tool_declarations() -> serde_json::Value {
    serde_json::json!([{
        "functionDeclarations": [
            {
                "name": "mark_vocab",
                "description": "Update a Japanese word's knowledge status in the user's Kiku VocabStore (known, learning, unknown, ignore).",
                "parameters": {
                    "type": "OBJECT",
                    "properties": {
                        "word": { "type": "STRING", "description": "Canonical Japanese dictionary form (lemma), e.g. 食べる or 無限" },
                        "status": { "type": "STRING", "enum": ["known", "learning", "unknown", "ignore"] }
                    },
                    "required": ["word", "status"]
                }
            },
            {
                "name": "suggest_calibration_words",
                "description": "Run Kiku's probabilistic knowledge model to find untagged Japanese words the user probably already knows, so you can ask them to confirm.",
                "parameters": {
                    "type": "OBJECT",
                    "properties": {
                        "count": { "type": "INTEGER", "description": "Number of candidate words to return (1-12)" }
                    }
                }
            }
        ]
    }])
}
