//! Subtitle decoding, parsing, Japanese content verification, embedded MKV/MP4 extraction,
//! Japanese-only audio preparation, and 2-pass (Act 1 + Act 2) local/R2 automatic timing sync.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleCue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ExtractSubReport {
    pub ok: bool,
    pub source_stream: Option<String>,
    pub cue_count: usize,
    pub jp_kana_count: usize,
    pub bitmap_streams_skipped: Vec<String>,
    pub note: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SyncReport {
    pub applied: bool,
    pub method: String, // "ref_sub" | "vad_audio" | "already_aligned" | "inconclusive" | "skipped" | "error"
    pub act1_delta_ms: i64,
    pub act2_delta_ms: Option<i64>,
    pub split_at_secs: Option<f64>,
    pub confidence_snr: f32,
    pub overlap_pct: f32,
    pub output_path: Option<String>,
    pub archived_orig_path: Option<String>,
    pub note: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct MediaStreamProbe {
    pub valid: bool,
    pub duration_secs: f64,
    pub has_video: bool,
    pub video_codec: String,
    pub audio_count: usize,
    pub jpn_audio_stream_idx: Option<usize>,
    pub jpn_audio_pos: Option<usize>,
    pub jpn_audio_codec: String,
    pub needs_dub_strip: bool,
    pub needs_audio_transcode: bool,
    pub needs_container_transmux: bool,
    pub text_sub_streams: usize,
    pub bitmap_sub_streams: usize,
    pub error: Option<String>,
}

pub fn is_subtitle_file(path: &Path) -> bool {
    crate::media_parser::is_subtitle_path(path)
}

// ================= ENCODING AUTO-DETECTION (UTF-8 / UTF-16 / SHIFT-JIS / EUC-JP) =================

pub fn decode_subtitle_bytes(bytes: &[u8]) -> Result<(String, &'static str), String> {
    if bytes.is_empty() {
        return Err("Subtitle file is empty".into());
    }
    // 1. UTF-8 BOM
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        if let Ok(s) = std::str::from_utf8(&bytes[3..]) {
            return Ok((s.to_string(), "utf-8-bom"));
        }
    }
    // 2. UTF-16 LE BOM
    if bytes.starts_with(&[0xFF, 0xFE]) && bytes.len() >= 4 {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        if let Ok(s) = String::from_utf16(&u16s) {
            return Ok((s, "utf-16le"));
        }
    }
    // 3. UTF-16 BE BOM
    if bytes.starts_with(&[0xFE, 0xFF]) && bytes.len() >= 4 {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        if let Ok(s) = String::from_utf16(&u16s) {
            return Ok((s, "utf-16be"));
        }
    }
    // 4. Plain valid UTF-8
    if let Ok(s) = std::str::from_utf8(bytes) {
        return Ok((s.to_string(), "utf-8"));
    }
    // 5. Shift-JIS (CP932) or EUC-JP via iconv on Unix (zero external crates!)
    #[cfg(not(windows))]
    {
        for enc in ["CP932", "SHIFT_JIS", "EUC-JP"] {
            if let Ok(mut child) = Command::new("/usr/bin/iconv")
                .args(["-f", enc, "-t", "UTF-8"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
            {
                if let Some(mut stdin) = child.stdin.take() {
                    use std::io::Write;
                    let _ = stdin.write_all(bytes);
                }
                if let Ok(out) = child.wait_with_output() {
                    if out.status.success() && !out.stdout.is_empty() {
                        if let Ok(s) = String::from_utf8(out.stdout) {
                            if has_jp_kana(&s) || s.contains("-->") || s.contains("Dialogue:") {
                                return Ok((s, enc));
                            }
                        }
                    }
                }
            }
        }
    }
    // 6. Lossy UTF-8 last resort so caller gets a readable error/text instead of panicking
    let lossy = String::from_utf8_lossy(bytes).into_owned();
    if lossy.contains("-->") || lossy.contains("Dialogue:") {
        Ok((lossy, "utf-8-lossy"))
    } else {
        Err("Unsupported or corrupted subtitle text encoding (not UTF-8, UTF-16, CP932, or EUC-JP)".into())
    }
}

// ================= TIMESTAMP & TEXT CLEANERS =================

fn parse_timestamp(raw: &str) -> Option<f64> {
    let s = raw.trim().replace(',', ".");
    let parts: Vec<&str> = s.split(':').collect();
    let val = match parts.len() {
        3 => {
            let h: f64 = parts[0].trim().parse().ok()?;
            let m: f64 = parts[1].trim().parse().ok()?;
            let sec: f64 = parts[2].trim().parse().ok()?;
            h * 3600.0 + m * 60.0 + sec
        }
        2 => {
            let m: f64 = parts[0].trim().parse().ok()?;
            let sec: f64 = parts[1].trim().parse().ok()?;
            m * 60.0 + sec
        }
        _ => return None,
    };
    if val.is_finite() && val >= 0.0 && val < 86_400.0 {
        Some(val)
    } else {
        None
    }
}

fn is_invisible_bidi(ch: char) -> bool {
    matches!(
        ch,
        '\u{200E}' | '\u{200F}' | '\u{FEFF}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
    )
}

fn decode_html_entities(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
}

/// Removes `<rt>...</rt>` and `<rp>...</rp>` furigana blocks so `<ruby>漢字<rt>かんじ</rt></ruby>`
/// becomes `漢字` instead of `漢字かんじ`!
fn strip_ruby_rt_blocks(s: &str) -> String {
    let mut work = s.to_string();
    for tag in ["rt", "rp"] {
        let open_pat = format!("<{}", tag);
        let close_pat = format!("</{}>", tag);
        loop {
            let low = work.to_ascii_lowercase();
            let Some(start) = low.find(&open_pat) else {
                break;
            };
            // Ensure tag name boundary (`>` or space)
            let after_name = start + open_pat.len();
            let valid_open = work
                .as_bytes()
                .get(after_name)
                .map(|b| matches!(b, b'>' | b' ' | b'\t'))
                .unwrap_or(false);
            if !valid_open {
                break;
            }
            if let Some(rel_end) = low[after_name..].find(&close_pat) {
                let end = after_name + rel_end + close_pat.len();
                work.replace_range(start..end, "");
            } else {
                break;
            }
        }
    }
    work
}

/// Strips real HTML/VTT tags (`<i>`, `</font>`, `<c.color>`, `<00:01:02.000>`) AND ASS-in-SRT `{...}`
/// overrides WITHOUT truncating literal `<` expressions like `A < B` or `<3`!
fn strip_html_tags(s: &str) -> String {
    let no_rt = strip_ruby_rt_blocks(s);
    let chars: Vec<char> = no_rt.chars().collect();
    let mut out = String::with_capacity(no_rt.len());
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '<' {
            // Check if this starts a genuine tag (`</...`, `<[A-Za-z]...`, or VTT timestamp `<00:...`)
            // AND has a closing `>` within 96 chars!
            let next_ok = chars
                .get(i + 1)
                .map(|c| c.is_ascii_alphabetic() || *c == '/' || c.is_ascii_digit())
                .unwrap_or(false);
            if next_ok {
                if let Some(rel_close) = chars[i + 1..chars.len().min(i + 96)]
                    .iter()
                    .position(|&c| c == '>')
                {
                    i = i + 1 + rel_close + 1;
                    continue;
                }
            }
            out.push(ch);
            i += 1;
        } else if ch == '{' {
            // Strip ASS-in-SRT override blocks like `{\an8}` or `{\i1}` when properly closed
            if let Some(rel_close) = chars[i + 1..chars.len().min(i + 128)]
                .iter()
                .position(|&c| c == '}')
            {
                let inner: String = chars[i + 1..i + 1 + rel_close].iter().collect();
                if inner.starts_with('\\') {
                    i = i + 1 + rel_close + 1;
                    continue;
                }
            }
            out.push(ch);
            i += 1;
        } else if !is_invisible_bidi(ch) {
            out.push(ch);
            i += 1;
        } else {
            i += 1;
        }
    }
    decode_html_entities(&out)
}

fn strip_ass_overrides(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '{' {
            if let Some(rel_close) = chars[i + 1..].iter().position(|&c| c == '}') {
                i = i + 1 + rel_close + 1;
                continue;
            }
            // Unclosed `{` — keep literal instead of truncating the rest of the line!
            out.push('{');
            i += 1;
        } else if !is_invisible_bidi(chars[i]) {
            out.push(chars[i]);
            i += 1;
        } else {
            i += 1;
        }
    }
    out.replace("\\N", "\n")
        .replace("\\n", "\n")
        .replace("\\h", " ")
        .trim()
        .to_string()
}

fn is_ass_drawing_line(raw_text: &str) -> bool {
    let bytes = raw_text.as_bytes();
    for i in 0..bytes.len().saturating_sub(2) {
        if bytes[i] == b'\\' && bytes[i + 1] == b'p' && bytes[i + 2].is_ascii_digit() && bytes[i + 2] != b'0' {
            // Confirm not `\pos(`
            if i + 3 >= bytes.len() || !bytes[i + 3].is_ascii_alphabetic() {
                return true;
            }
        }
    }
    false
}

/// Word-safe ASS non-dialogue style filter.
/// CRITICAL: Does NOT reject `"Subtitle"` / `"JP_Subtitle"` (fixes legacy `style.contains("title")` bug!).
fn is_non_dialogue_ass_style(style_lower: &str) -> bool {
    let toks: Vec<&str> = style_lower
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty())
        .collect();
    for &t in &toks {
        if matches!(
            t,
            "mianze"
                | "staff"
                | "credit"
                | "credits"
                | "disclaimer"
                | "logo"
                | "note"
                | "notes"
                | "screen"
                | "sign"
                | "signs"
                | "title"
                | "titles"
                | "eyecatch"
                | "karaoke"
                | "op"
                | "ed"
                | "romaji"
                | "kanji"
                | "lyrics"
                | "song"
                | "songs"
                | "watermark"
        ) {
            return true;
        }
    }
    false
}

// ================= SRT / VTT / ASS PARSERS =================

fn parse_srt_or_vtt(content: &str, is_vtt: bool) -> Vec<SubtitleCue> {
    let normalized = content
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");

    // Split into blocks on empty OR whitespace-only lines (fixes `\n \n` fusing cues!)
    let mut blocks: Vec<Vec<&str>> = Vec::new();
    let mut cur_block: Vec<&str> = Vec::new();
    for line in normalized.lines() {
        let t = line.trim();
        if t.is_empty() {
            if !cur_block.is_empty() {
                blocks.push(std::mem::take(&mut cur_block));
            }
        } else {
            cur_block.push(t);
        }
    }
    if !cur_block.is_empty() {
        blocks.push(cur_block);
    }

    let mut cues = Vec::new();
    for lines in blocks {
        let Some(arrow_idx) = lines.iter().position(|l| l.contains("-->")) else {
            continue;
        };
        let timing = lines[arrow_idx];
        let Some((left, right)) = timing.split_once("-->") else {
            continue;
        };
        let right_clean = right.trim().split_whitespace().next().unwrap_or("");
        let (Some(start), Some(end)) = (parse_timestamp(left), parse_timestamp(right_clean)) else {
            continue;
        };
        if end < start {
            continue;
        }
        let text = lines[arrow_idx + 1..]
            .iter()
            .map(|l| strip_html_tags(l).trim().to_string())
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
            .trim()
            .to_string();
        if !text.is_empty() {
            cues.push(SubtitleCue {
                start,
                end: end.max(start + 0.05),
                text,
            });
        }
    }

    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    if is_vtt {
        dedupe_rolling_captions(cues)
    } else {
        // For SRT: ONLY deduplicate overlapping identical shadow cues (< 0.15s gap), NEVER merge identical lines separated by silence!
        dedupe_overlapping_identical_cues(cues)
    }
}

fn dedupe_overlapping_identical_cues(raw: Vec<SubtitleCue>) -> Vec<SubtitleCue> {
    let mut out: Vec<SubtitleCue> = Vec::with_capacity(raw.len());
    for cue in raw {
        if let Some(last) = out.last_mut() {
            if last.text == cue.text && cue.start <= last.end + 0.08 && (cue.start - last.start).abs() < 0.25 {
                if cue.end > last.end {
                    last.end = cue.end;
                }
                continue;
            }
        }
        out.push(cue);
    }
    out
}

/// Cleans YouTube auto-generated rolling WebVTT cues where consecutive cues repeat the previous
/// line as a 2-line window ("A" -> "A\nB" -> "B\nC") or emit 10ms duplicate micro-cues.
/// CRITICAL FIX: resets `prev_line` on silence gaps (> 0.35s) and requires near-zero gap before merging identical cues!
fn dedupe_rolling_captions(raw: Vec<SubtitleCue>) -> Vec<SubtitleCue> {
    let mut out: Vec<SubtitleCue> = Vec::with_capacity(raw.len());
    let mut prev_line = String::new();
    let mut prev_end: f64 = -10.0;

    for cue in raw {
        // Reset rolling window state across genuine silence gaps!
        if cue.start - prev_end > 0.35 {
            prev_line.clear();
        }
        let mut kept_lines: Vec<String> = Vec::new();
        for line in cue.text.lines() {
            let t = line.trim();
            if t.is_empty() {
                continue;
            }
            if !prev_line.is_empty() && t == prev_line {
                continue;
            }
            kept_lines.push(t.to_string());
        }
        let cleaned = kept_lines.join(" ").trim().to_string();
        if cleaned.is_empty() {
            if let Some(last) = out.last_mut() {
                if cue.start <= last.end + 0.15 && cue.end > last.end {
                    last.end = cue.end;
                    prev_end = last.end;
                }
            }
            continue;
        }
        if let Some(last_kept) = kept_lines.last() {
            prev_line = last_kept.clone();
        }
        if let Some(last) = out.last_mut() {
            // ONLY merge adjacent/overlapping duplicates (< 0.12s gap), NEVER cues separated by seconds/minutes!
            if last.text == cleaned && cue.start <= last.end + 0.12 {
                if cue.end > last.end {
                    last.end = cue.end;
                    prev_end = last.end;
                }
                continue;
            }
            if cleaned.starts_with(&last.text) && (cue.start - last.start).abs() < 0.25 {
                last.text = cleaned;
                if cue.end > last.end {
                    last.end = cue.end;
                }
                prev_end = last.end;
                continue;
            }
        }
        prev_end = cue.end;
        out.push(SubtitleCue {
            start: cue.start,
            end: cue.end,
            text: cleaned,
        });
    }
    out
}

/// Parses ASS/SSA dynamically using `[Events] Format:` column indices and filtering vector drawings,
/// non-dialogue signs/credits/karaoke styles, and overlapping border/shadow duplicate layers.
fn parse_ass(content: &str, filter_jp_only: bool) -> Vec<SubtitleCue> {
    let mut cues = Vec::new();
    let normalized = content.trim_start_matches('\u{feff}');

    // Default ASS v4+ column layout: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
    let mut in_events = false;
    let mut n_fields = 10usize;
    let mut idx_start = 1usize;
    let mut idx_end = 2usize;
    let mut idx_style = 3usize;
    let mut idx_text = 9usize;

    for line in normalized.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            in_events = trimmed.eq_ignore_ascii_case("[Events]");
            continue;
        }
        if in_events
            && trimmed
                .as_bytes()
                .get(..7)
                .map(|b| b.eq_ignore_ascii_case(b"format:"))
                .unwrap_or(false)
        {
            let cols: Vec<String> = trimmed[7..]
                .split(',')
                .map(|c| c.trim().to_ascii_lowercase())
                .collect();
            if !cols.is_empty() {
                n_fields = cols.len();
                if let Some(p) = cols.iter().position(|c| c == "start") {
                    idx_start = p;
                }
                if let Some(p) = cols.iter().position(|c| c == "end") {
                    idx_end = p;
                }
                if let Some(p) = cols.iter().position(|c| c == "style") {
                    idx_style = p;
                }
                if let Some(p) = cols.iter().position(|c| c == "text") {
                    idx_text = p;
                }
            }
            continue;
        }

        let rest = if let Some(r) = trimmed.strip_prefix("Dialogue:") {
            r
        } else if trimmed
            .as_bytes()
            .get(..9)
            .map(|b| b.eq_ignore_ascii_case(b"dialogue:"))
            .unwrap_or(false)
        {
            &trimmed[9..]
        } else {
            continue;
        };

        let parts: Vec<&str> = rest.splitn(n_fields.max(idx_text + 1), ',').collect();
        let Some(start_s) = parts.get(idx_start) else { continue };
        let Some(end_s) = parts.get(idx_end) else { continue };
        let style = parts.get(idx_style).copied().unwrap_or("").trim().to_ascii_lowercase();
        let raw_text = parts.get(idx_text).copied().unwrap_or("");

        if is_non_dialogue_ass_style(&style) || is_ass_drawing_line(raw_text) {
            continue;
        }
        if raw_text.contains("\\move(") {
            continue;
        }

        let (Some(start), Some(end)) = (parse_timestamp(start_s), parse_timestamp(end_s)) else {
            continue;
        };
        if end <= start + 0.05 {
            continue;
        }

        let clean = strip_ass_overrides(raw_text);
        if clean.is_empty() {
            continue;
        }

        let text = if filter_jp_only {
            let lines: Vec<&str> = clean
                .lines()
                .map(|l| l.replace('\u{3000}', " "))
                .map(|_| "") // placeholder — handled below
                .collect();
            let _ = lines;
            let segs: Vec<String> = clean
                .lines()
                .map(|l| l.replace('\u{3000}', " ").trim().to_string())
                .filter(|l| !l.is_empty())
                .collect();
            let jp_segs: Vec<&str> = segs
                .iter()
                .map(|s| s.as_str())
                .filter(|s| has_jp_kana(s) || (has_kanji(s) && !is_likely_latin_or_cjk_only(s, &segs)))
                .collect();
            if jp_segs.is_empty() {
                continue;
            }
            jp_segs.join("\n")
        } else {
            clean
        };

        cues.push(SubtitleCue { start, end, text });
    }

    // Sort BEFORE deduplicating overlapping shadow/border layers!
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    dedupe_overlapping_identical_cues(cues)
}

fn has_kanji(s: &str) -> bool {
    s.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々')
}

/// On bilingual lines (`[Chinese/English line, Japanese line]`), distinguishes pure-kanji Japanese lines
/// (`大丈夫`, `了解`, `先生`) from paired Chinese/English translation lines.
fn is_likely_latin_or_cjk_only(seg: &str, all_segs: &[String]) -> bool {
    let has_latin = seg.chars().filter(|c| c.is_ascii_alphabetic()).count() >= 3;
    if has_latin {
        return true;
    }
    // If another sibling line in the same cue has Hiragana/Katakana, a sibling with zero kana is likely the Chinese track!
    let sibling_has_kana = all_segs.iter().any(|other| other != seg && has_jp_kana(other));
    sibling_has_kana && !has_jp_kana(seg)
}

/// Parses raw subtitle bytes in memory with full encoding auto-detection (without touching disk).
pub fn parse_raw_subtitles_bytes(bytes: &[u8], ext: &str) -> Result<Vec<SubtitleCue>, String> {
    if bytes.is_empty() {
        return Err("Subtitle file is empty".into());
    }
    let (raw, _enc) = decode_subtitle_bytes(bytes)?;
    let ext_low = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let cues = if ext_low == "ass" || ext_low == "ssa" {
        parse_ass(&raw, false)
    } else if matches!(ext_low.as_str(), "srt" | "vtt") {
        parse_srt_or_vtt(&raw, ext_low == "vtt")
    } else {
        return Err(format!("Unsupported subtitle format: .{}", ext_low));
    };
    Ok(cues)
}

/// Validates staged subtitle bytes BEFORE touching any existing track on disk (SG-016):
/// parses cues, verifies at least one timed cue survives normalization, and checks Japanese dialogue.
pub fn validate_japanese_subtitle_bytes(bytes: &[u8], ext: &str) -> Result<Vec<SubtitleCue>, String> {
    let raw_cues = parse_raw_subtitles_bytes(bytes, ext)?;
    if raw_cues.is_empty() {
        return Err("Subtitle file contains no valid timed cues".into());
    }
    let total = raw_cues.len();
    let jp_kana = raw_cues.iter().filter(|c| has_jp_kana(&c.text)).count();
    let jp_any = raw_cues
        .iter()
        .filter(|c| has_jp_kana(&c.text) || has_kanji(&c.text))
        .count();
    let is_jp = if total >= 5 {
        let ratio = jp_kana as f64 / total as f64;
        jp_kana >= 5 && (ratio >= 0.18 || (jp_any * 100 / total) >= 25)
    } else {
        jp_kana >= 1 && (jp_any * 100 / total) >= 50
    };
    if !is_jp {
        return Err(
            "Subtitle file does not appear to contain Japanese dialogue (non-Japanese or invalid track rejected)."
                .into(),
        );
    }
    let normalized = normalize_japanese_cues(raw_cues);
    if normalized.is_empty() {
        return Err("Subtitle file contains no usable dialogue cues after normalization".into());
    }
    Ok(normalized)
}

/// Loads raw un-normalized cues with full encoding auto-detection (used by Auto-Sync so we never
/// destructively bake cue-stitching or splitting into shifted `.srt` files!).
pub fn load_raw_subtitles(path: &Path) -> Result<Vec<SubtitleCue>, String> {
    let bytes = fs::read(path).map_err(|e| format!("Failed reading subtitle file: {}", e))?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("srt");
    parse_raw_subtitles_bytes(&bytes, ext)
}

pub fn load_subtitles(path: &Path) -> Result<Vec<SubtitleCue>, String> {
    let cues = load_raw_subtitles(path)?;
    Ok(normalize_japanese_cues(cues))
}

/// Verifies that a subtitle file genuinely contains Japanese dialogue (rejecting English/Chinese-only sidecars!).
pub fn is_japanese_subtitle_file(path: &Path) -> Result<(bool, usize, usize), String> {
    let cues = load_raw_subtitles(path)?;
    let total = cues.len();
    if total == 0 {
        return Ok((false, 0, 0));
    }
    let jp_kana = cues.iter().filter(|c| has_jp_kana(&c.text)).count();
    let jp_any = cues
        .iter()
        .filter(|c| has_jp_kana(&c.text) || has_kanji(&c.text))
        .count();
    let ratio = jp_kana as f64 / total as f64;
    let is_jp = jp_kana >= 5 && (ratio >= 0.18 || (jp_any * 100 / total) >= 25);
    Ok((is_jp, jp_kana, total))
}

/// Rejects community-uploaded Whisper / ASR / machine-translated subtitle filenames.
pub fn is_suspected_ai_subtitle_filename(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    for pat in [
        "whisper",
        "faster-whisper",
        "autosub",
        "auto-sub",
        "auto_sub",
        "machine",
        "ai-sub",
        "ai_sub",
        "ai.sub",
        "asr",
        "mtl",
        "autogenerated",
        "auto-generated",
        "auto_generated",
    ] {
        if low.contains(pat) {
            return true;
        }
    }
    false
}

/// Inspects parsed cues of a subtitle file for textbook Whisper/ASR hallucinations
/// (consecutive repeat loops, YouTube/Whisper `[音楽]`/`(音楽)`/`(泣き声)` tags, or
/// Whisper outro hallucinations without full-width Japanese CC speaker annotations).
/// Returns `Some(reason)` when the file appears AI-generated and must be rejected.
pub fn is_suspected_ai_subtitle_file(path: &Path) -> Option<String> {
    let cues = load_raw_subtitles(path).ok()?;
    let total = cues.len();
    if total == 0 {
        return Some("empty subtitle file".into());
    }
    let mut max_consec: usize = 1;
    let mut cur_consec: usize = 1;
    let mut asr_tags: usize = 0;
    let mut fw_speakers: usize = 0;
    let mut whisper_hallucs: usize = 0;

    for (idx, cue) in cues.iter().enumerate() {
        let t = cue.text.trim();
        if idx > 0 && t == cues[idx - 1].text.trim() && !t.is_empty() {
            cur_consec += 1;
            if cur_consec > max_consec {
                max_consec = cur_consec;
            }
        } else {
            cur_consec = 1;
        }
        if t.contains('（') && t.contains('）') {
            fw_speakers += 1;
        }
        for tag in [
            "[音楽]", "(音楽)", "(泣き声)", "(笑い声)", "(鳴き声)",
            "[拍手]", "(拍手)", "(ため息)", "(レン)", "(マヨシー)", "(ヴァン)",
        ] {
            if t.contains(tag) {
                asr_tags += 1;
                break;
            }
        }
        for hal in [
            "ご視聴ありがとう",
            "チャンネル登録",
            "高評価よろしく",
            "次回の動画",
        ] {
            if t.contains(hal) {
                whisper_hallucs += 1;
                break;
            }
        }
    }

    if max_consec >= 10 && fw_speakers == 0 {
        return Some(format!("Whisper repeat-loop detected ({}x consecutive)", max_consec));
    }
    if asr_tags >= 3 && fw_speakers < 3 {
        return Some(format!("AI/ASR caption tags detected ({} hits)", asr_tags));
    }
    if whisper_hallucs >= 1 && fw_speakers == 0 {
        return Some("Whisper hallucination phrase detected".into());
    }
    None
}

// ================= JAPANESE CUE NORMALIZATION =================

fn ends_with_sentence_terminal(s: &str) -> bool {
    let Some(c) = s.trim_end().chars().last() else {
        return true;
    };
    matches!(c, '。' | '！' | '？' | '」' | '』' | '…' | '!' | '?' | '.')
}

fn is_jp_continuation_start(s: &str) -> bool {
    let Some(c) = s.trim_start().chars().next() else {
        return false;
    };
    matches!(
        c,
        'っ' | 'ゃ' | 'ゅ' | 'ょ' | 'ぁ' | 'ぃ' | 'ぅ' | 'ぇ' | 'ぉ' | 'ー'
            | 'ッ' | 'ャ' | 'ュ' | 'ョ' | 'ァ' | 'ィ' | 'ゥ' | 'ェ' | 'ォ'
            | 'て' | 'で' | 'た' | 'だ' | 'る' | 'れ' | 'せ' | 'さ' | 'な'
            | 'に' | 'の' | 'を' | 'が' | 'は' | 'も' | 'と' | 'へ' | 'か'
            | 'よ' | 'ね' | 'わ' | '。' | '、' | '」' | '』' | '）'
    )
}

fn is_kanji_char(c: char) -> bool {
    ('\u{4E00}'..='\u{9FFF}').contains(&c) || c == '々'
}

fn is_kana_char(c: char) -> bool {
    ('\u{3040}'..='\u{30FF}').contains(&c) || c == 'ー'
}

/// Detects whether a subtitle track is already well-formed (human-composed anime/broadcast/Netflix subs,
/// including broadcast JP subs that use spaces/linebreaks instead of `。`/`、`).
fn is_well_formed_track(cues: &[SubtitleCue]) -> bool {
    if cues.is_empty() {
        return true;
    }
    let mut lengths: Vec<usize> = cues.iter().map(|c| c.text.chars().count()).collect();
    lengths.sort_unstable();
    let median = lengths[lengths.len() / 2];
    let within_52 = lengths.iter().filter(|&&l| l <= 52).count();
    let punct_or_space = cues
        .iter()
        .filter(|c| {
            c.text
                .chars()
                .any(|ch| matches!(ch, '。' | '、' | '！' | '？' | '」' | '…' | '\n' | '　'))
        })
        .count();
    let avg_dur = cues.iter().map(|c| (c.end - c.start).max(0.0)).sum::<f64>() / cues.len() as f64;
    let has_good_lengths = median <= 38 && (within_52 * 100 / cues.len()) >= 88;
    let has_structure = (punct_or_space * 100 / cues.len()) >= 15 || (median >= 8 && avg_dur >= 1.4);
    has_good_lengths && has_structure
}

fn should_stitch(cur: &SubtitleCue, next: &SubtitleCue, max_merged: usize) -> bool {
    let gap = next.start - cur.end;
    if gap > 1.0 {
        return false;
    }
    let cur_t = cur.text.trim_end();
    let next_t = next.text.trim_start();
    if cur_t.is_empty() || next_t.is_empty() {
        return false;
    }
    if ends_with_sentence_terminal(cur_t) {
        return false;
    }
    let cur_len = cur_t.chars().count();
    let next_len = next_t.chars().count();
    if cur_len + next_len > max_merged {
        return false;
    }
    if (next.end - cur.start) > 5.5 {
        return false;
    }
    let cur_last = cur_t.chars().last().unwrap();
    let next_first = next_t.chars().next().unwrap();

    let mid_word = is_jp_continuation_start(next_t)
        || (is_kanji_char(cur_last) && (is_kanji_char(next_first) || is_kana_char(next_first)))
        || (is_kana_char(cur_last) && is_kana_char(next_first) && cur_last != '、');
    if mid_word && gap <= 0.45 {
        return true;
    }
    if next_len <= 8 && gap <= 0.65 {
        return true;
    }
    false
}

fn find_natural_jp_split(chars: &[char]) -> Option<usize> {
    let total = chars.len();
    let min_side = 10usize;
    if total < min_side * 2 {
        return None;
    }
    let mid = total / 2;

    let mut best: Option<(usize, i32)> = None;
    let mut consider = |pos: usize, priority: i32| {
        if pos < min_side || total.saturating_sub(pos) < min_side {
            return;
        }
        let dist = pos.abs_diff(mid) as i32;
        let score = priority * 100 - dist;
        if best.map_or(true, |(_, bs)| score > bs) {
            best = Some((pos, score));
        }
    };

    for i in min_side..total.saturating_sub(min_side) {
        let c = chars[i - 1];
        let next = chars[i];
        if matches!(c, '。' | '！' | '？' | '!' | '?') {
            consider(i, 5);
            continue;
        }
        if matches!(c, '、' | ' ' | '　' | '\n') {
            consider(i, 4);
            continue;
        }
        if i >= 2 {
            let tail2: String = chars[i - 2..i].iter().collect();
            if matches!(
                tail2.as_str(),
                "ます" | "です" | "けど" | "ので" | "のに" | "れば" | "たら" | "ても" | "でも"
            ) && !is_jp_continuation_start(&next.to_string())
            {
                consider(i, 3);
                continue;
            }
        }
        if matches!(c, 'は' | 'が' | 'を' | 'に' | 'も' | 'と' | 'て' | 'で' | 'ね' | 'よ')
            && (is_kanji_char(next) || ('\u{30A0}'..='\u{30FF}').contains(&next))
        {
            consider(i, 2);
        }
    }

    best.map(|(pos, _)| pos)
}

fn split_runaway_cue(cue: SubtitleCue, max_chars: usize, out: &mut Vec<SubtitleCue>) {
    let chars: Vec<char> = cue.text.chars().collect();
    let total = chars.len();
    if total <= max_chars {
        out.push(cue);
        return;
    }
    let Some(split_at) = find_natural_jp_split(&chars) else {
        out.push(cue);
        return;
    };

    let left_text: String = chars[..split_at].iter().collect();
    let right_text: String = chars[split_at..].iter().collect();
    let frac = split_at as f64 / total as f64;
    let mid_t = cue.start + (cue.end - cue.start) * frac;

    split_runaway_cue(
        SubtitleCue {
            start: cue.start,
            end: mid_t,
            text: left_text.trim().to_string(),
        },
        max_chars,
        out,
    );
    split_runaway_cue(
        SubtitleCue {
            start: mid_t,
            end: cue.end,
            text: right_text.trim().to_string(),
        },
        max_chars,
        out,
    );
}

fn normalize_japanese_cues(raw: Vec<SubtitleCue>) -> Vec<SubtitleCue> {
    if raw.len() <= 1 {
        return raw;
    }
    let well_formed = is_well_formed_track(&raw);
    if well_formed {
        let mut result: Vec<SubtitleCue> = Vec::with_capacity(raw.len());
        for c in raw {
            split_runaway_cue(c, 68, &mut result);
        }
        return result;
    }

    let mut stitched: Vec<SubtitleCue> = Vec::with_capacity(raw.len());
    for cue in raw {
        if let Some(last) = stitched.last_mut() {
            if should_stitch(last, &cue, 36) {
                last.text = format!("{}{}", last.text.trim_end(), cue.text.trim_start());
                if cue.end > last.end {
                    last.end = cue.end;
                }
                continue;
            }
        }
        stitched.push(cue);
    }

    let mut result: Vec<SubtitleCue> = Vec::with_capacity(stitched.len());
    for c in stitched {
        split_runaway_cue(c, 36, &mut result);
    }
    result
}

// ================= MEDIA INTEGRITY & STREAM PROBE =================

fn fmt_srt_time(secs: f64) -> String {
    let total_ms = (secs.max(0.0) * 1000.0).round() as u64;
    let ms = total_ms % 1000;
    let total_s = total_ms / 1000;
    let s = total_s % 60;
    let m = (total_s / 60) % 60;
    let h = total_s / 3600;
    format!("{:02}:{:02}:{:02},{:03}", h, m, s, ms)
}

pub fn has_jp_kana(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{3040}'..='\u{309F}').contains(&c) || ('\u{30A0}'..='\u{30FF}').contains(&c)
    })
}

fn is_text_sub_codec(codec: &str) -> bool {
    matches!(
        codec.to_ascii_lowercase().as_str(),
        "ass" | "ssa" | "subrip" | "srt" | "webvtt" | "mov_text" | "text"
    )
}

pub fn write_cues_as_srt(cues: &[SubtitleCue], out_path: &Path) -> Result<(), String> {
    let mut srt_out = String::with_capacity(cues.len() * 64);
    for (idx, c) in cues.iter().enumerate() {
        let ns = c.start.max(0.0);
        let ne = c.end.max(ns + 0.20);
        srt_out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            idx + 1,
            fmt_srt_time(ns),
            fmt_srt_time(ne),
            c.text
        ));
    }
    let tmp = out_path.with_extension("srt.tmp");
    fs::write(&tmp, &srt_out).map_err(|e| format!("Failed writing temp SRT: {}", e))?;
    fs::rename(&tmp, out_path).map_err(|e| format!("Failed renaming temp SRT: {}", e))
}

/// Verifies container magic bytes (detects sparse-zero corrupt files like `0x00` EBML headers!)
/// AND probes all video, audio, and subtitle streams via `ffprobe`. Works on local paths AND HTTPS R2 URLs!
pub fn probe_media_integrity(media_input: &str) -> MediaStreamProbe {
    let mut rep = MediaStreamProbe::default();
    let is_url = media_input.starts_with("http://") || media_input.starts_with("https://");

    if !is_url {
        let p = Path::new(media_input);
        if !p.is_file() {
            rep.error = Some(format!("Media file not found on disk: {}", media_input));
            return rep;
        }
        let sz = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
        if sz < 256 {
            rep.error = Some(format!("Media file too small / truncated ({} bytes)", sz));
            return rep;
        }
        // Check first 64 bytes for all-zero sparse corruption (e.g. incomplete aria2c preallocation!)
        if let Ok(mut f) = fs::File::open(p) {
            use std::io::Read;
            let mut head = [0u8; 64];
            if let Ok(n) = f.read(&mut head) {
                if n >= 16 && head[..n].iter().all(|&b| b == 0) {
                    rep.error = Some("Corrupt container: leading bytes are all 0x00 (incomplete/sparse download)".into());
                    return rep;
                }
            }
        }
    }

    let out = match Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=index,codec_type,codec_name:stream_disposition=attached_pic,default:stream_tags=language,title",
            "-of",
            "json",
            media_input,
        ])
        .stdin(Stdio::null())
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            rep.error = Some(format!("ffprobe failed to spawn: {}", e));
            return rep;
        }
    };

    if !out.status.success() {
        let err_s = String::from_utf8_lossy(&out.stderr).trim().to_string();
        rep.error = Some(if err_s.is_empty() {
            "ffprobe failed: container unreadable or corrupt".into()
        } else {
            format!("ffprobe error: {}", err_s.chars().take(240).collect::<String>())
        });
        return rep;
    }

    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        rep.error = Some("ffprobe returned invalid JSON".into());
        return rep;
    };

    rep.duration_secs = val
        .pointer("/format/duration")
        .and_then(|v| v.as_str())
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(0.0);

    let streams = val
        .get("streams")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut audio_streams: Vec<(usize, usize, &serde_json::Value)> = Vec::new(); // (pos, stream_idx, json)
    for st in &streams {
        let ctype = st.get("codec_type").and_then(|v| v.as_str()).unwrap_or("");
        let cname = st.get("codec_name").and_then(|v| v.as_str()).unwrap_or("").to_ascii_lowercase();
        let attached_pic = st
            .pointer("/disposition/attached_pic")
            .and_then(|v| v.as_i64())
            .unwrap_or(0)
            != 0;
        let idx = st.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;

        match ctype {
            "video" if !attached_pic => {
                if !rep.has_video {
                    rep.has_video = true;
                    rep.video_codec = cname;
                }
            }
            "audio" => {
                let pos = audio_streams.len();
                audio_streams.push((pos, idx, st));
            }
            "subtitle" => {
                if is_text_sub_codec(&cname) {
                    rep.text_sub_streams += 1;
                } else {
                    rep.bitmap_sub_streams += 1;
                }
            }
            _ => {}
        }
    }

    rep.audio_count = audio_streams.len();
    if rep.audio_count == 0 && !rep.has_video {
        rep.error = Some("No playable video or audio streams found in container".into());
        return rep;
    }
    if rep.duration_secs < 0.5 {
        rep.error = Some(format!("Media duration is invalid ({:.2}s)", rep.duration_secs));
        return rep;
    }

    // Smart Japanese audio selection: prefer explicit Japanese dialogue over commentary/AD,
    // and never pick a `jpn` commentary track over an untagged main track!
    if !audio_streams.is_empty() {
        let score_audio = |(pos, _idx, st): &(usize, usize, &serde_json::Value)| -> i32 {
            let lang = st
                .pointer("/tags/language")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let title = st
                .pointer("/tags/title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let is_ad = title.contains("commentary")
                || title.contains("description")
                || title.contains("visual")
                || title.contains("blind")
                || title.contains("コメンタリー")
                || title.contains("解説");
            let is_jp = matches!(lang.as_str(), "jpn" | "ja" | "jp")
                || title.contains("japanese")
                || title.contains("日本語");
            let is_eng = matches!(lang.as_str(), "eng" | "en")
                || title.contains("english")
                || title.contains("dub");

            let mut sc = 0i32;
            if is_jp && !is_ad {
                sc += 200;
            } else if is_jp && is_ad {
                sc += 20; // heavily penalized so untagged main audio (+40) beats commentary!
            } else if !is_eng && !is_ad {
                sc += 40; // untagged / und main track
            } else if is_eng {
                sc -= 100;
            }
            if is_ad {
                sc -= 120;
            }
            // Prefer earlier track on tie
            sc - (*pos as i32)
        };

        if let Some(&(pos, sidx, st)) = audio_streams.iter().max_by_key(|x| score_audio(x)) {
            let codec = st
                .get("codec_name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            rep.jpn_audio_pos = Some(pos);
            rep.jpn_audio_stream_idx = Some(sidx);
            rep.jpn_audio_codec = codec.clone();

            let browser_safe_audio = matches!(codec.as_str(), "opus" | "aac" | "vorbis" | "mp3" | "flac" | "");
            // ALWAYS strip non-Japanese / dub tracks whenever there are 2+ audio tracks!
            rep.needs_dub_strip = rep.audio_count > 1;
            rep.needs_audio_transcode = !browser_safe_audio;
        }
    }

    if !is_url {
        let ext = Path::new(media_input)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("");
        rep.needs_container_transmux = crate::media_parser::needs_container_transmux(ext);
    }

    rep.valid = true;
    rep
}

/// Stage 7 Media Prep:
/// - Strips ALL non-Japanese / English dub audio tracks (even if Japanese is already Track 0!)
/// - Transcodes Dolby AC-3 / E-AC-3 / DTS / TrueHD / WMA to browser-safe stereo AAC
/// - Transmuxes legacy containers (`.avi`, `.ts`, `.flv`, `.wmv`) to `.mkv` (copying H.264/HEVC if valid, else H.264)
/// - Works safely on BOTH video AND audio-only files (`-map 0:V:0?` uppercase V skips cover art & is optional!)
/// - Atomic write-to-tmp + rename (never mutates hardlinked torrent seed files in place!)
pub fn prepare_japanese_only_media(
    media_path: &Path,
    probe: &MediaStreamProbe,
) -> Result<(PathBuf, bool, String), String> {
    if !media_path.is_file() {
        return Err("Media file missing for prep".into());
    }
    // Always preserve embedded English subtitles into .subs_en/ BEFORE any remux or dub-stripping!
    if let (Some(series_dir), Some(fname)) = (media_path.parent(), media_path.file_name().and_then(|s| s.to_str())) {
        let _ = find_or_extract_en_subtitles(series_dir, fname, &media_path.to_string_lossy());
    }
    if !probe.needs_dub_strip && !probe.needs_audio_transcode && !probe.needs_container_transmux {
        return Ok((
            media_path.to_path_buf(),
            false,
            format!(
                "Already browser-safe Japanese-only ({})",
                if probe.jpn_audio_codec.is_empty() {
                    "ok"
                } else {
                    &probe.jpn_audio_codec
                }
            ),
        ));
    }

    let orig_ext = media_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mkv")
        .to_ascii_lowercase();

    // Target container: keep .mkv/.mp4/.m4v/.webm/.mov if video; keep .m4a/.mp3/.opus/.ogg/.flac/.wav if audio-only;
    // transmux legacy video containers (.avi/.ts/.flv/.wmv) -> .mkv, legacy audio (.wma/.aiff/.mka) -> .m4a!
    let target_ext = if probe.has_video {
        if matches!(orig_ext.as_str(), "mkv" | "mp4" | "m4v" | "webm" | "mov") {
            orig_ext.clone()
        } else {
            "mkv".to_string()
        }
    } else if matches!(orig_ext.as_str(), "mp3" | "m4a" | "ogg" | "opus" | "flac" | "wav" | "aac")
        && !probe.needs_audio_transcode
    {
        orig_ext.clone()
    } else {
        "m4a".to_string()
    };

    let target_path = if target_ext == orig_ext {
        media_path.to_path_buf()
    } else {
        media_path.with_extension(&target_ext)
    };
    let tmp_path = media_path.with_extension(format!("prep_tmp.{}", target_ext));
    let _ = fs::remove_file(&tmp_path);

    let audio_map = probe
        .jpn_audio_stream_idx
        .map(|idx| format!("0:{}", idx))
        .unwrap_or_else(|| "0:a:0?".to_string());

    let video_browser_safe = matches!(
        probe.video_codec.as_str(),
        "h264" | "hevc" | "vp9" | "vp8" | "av1" | ""
    );

    let run_ffmpeg = |audio_enc: Option<&str>| -> Result<(), String> {
        let _ = fs::remove_file(&tmp_path);
        let mut args: Vec<String> = vec![
            "-hide_banner".into(),
            "-loglevel".into(),
            "error".into(),
            "-y".into(),
            "-i".into(),
            media_path.to_string_lossy().into_owned(),
        ];
        if probe.has_video {
            args.extend(["-map".into(), "0:V:0?".into()]);
            if video_browser_safe {
                args.extend(["-c:v".into(), "copy".into()]);
            } else {
                // Legacy MPEG-4/DivX/XviD/WMV -> crisp H.264
                args.extend([
                    "-c:v".into(),
                    "libx264".into(),
                    "-preset".into(),
                    "veryfast".into(),
                    "-crf".into(),
                    "21".into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                ]);
            }
        }
        if probe.audio_count > 0 {
            args.extend(["-map".into(), audio_map.clone()]);
            if let Some(enc) = audio_enc {
                args.extend([
                    "-c:a".into(),
                    enc.into(),
                    "-ac".into(),
                    "2".into(),
                    "-b:a".into(),
                    "192k".into(),
                ]);
            } else {
                args.extend(["-c:a".into(), "copy".into()]);
            }
            args.extend(["-disposition:a:0".into(), "default".into()]);
        }
        if target_ext == "mkv" {
            // Preserve embedded text/subtitle tracks in MKV containers so English & Japanese tracks survive R2 offload!
            args.extend(["-map".into(), "0:s?".into(), "-c:s".into(), "copy".into()]);
        }
        if target_ext == "mp4" || target_ext == "m4a" || target_ext == "m4v" {
            args.extend(["-movflags".into(), "+faststart".into()]);
        }
        args.push(tmp_path.to_string_lossy().into_owned());

        let out = Command::new("ffmpeg")
            .args(&args)
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("ffmpeg spawn failed: {}", e))?;
        if !out.status.success() {
            return Err(format!(
                "ffmpeg prep failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let sz = fs::metadata(&tmp_path).map(|m| m.len()).unwrap_or(0);
        if sz < 4_096 {
            return Err(format!("ffmpeg prep produced truncated file ({} bytes)", sz));
        }
        Ok(())
    };

    let res = if probe.needs_audio_transcode || target_ext == "m4a" {
        if cfg!(target_os = "macos") {
            run_ffmpeg(Some("aac_at")).or_else(|_| run_ffmpeg(Some("aac")))
        } else {
            run_ffmpeg(Some("aac"))
        }
    } else {
        run_ffmpeg(None)
    };

    match res {
        Ok(()) => {
            fs::rename(&tmp_path, &target_path)
                .map_err(|e| format!("Failed replacing prepared media: {}", e))?;
            if target_path != media_path {
                let _ = fs::remove_file(media_path);
            }
            let mut notes = Vec::new();
            if probe.needs_dub_strip {
                notes.push(format!("stripped {} non-JP audio track(s)", probe.audio_count.saturating_sub(1)));
            }
            if probe.needs_audio_transcode {
                notes.push(format!("transcoded {} -> AAC", probe.jpn_audio_codec));
            }
            if probe.needs_container_transmux {
                notes.push(format!("transmuxed .{} -> .{}", orig_ext, target_ext));
            }
            Ok((target_path, true, notes.join(", ")))
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp_path);
            Err(e)
        }
    }
}

/// Legacy wrapper kept for direct callers — preserves embedded subtitles!
pub fn ensure_japanese_default_audio(media_path: &Path) -> bool {
    let probe = probe_media_integrity(&media_path.to_string_lossy());
    if !probe.valid || !probe.needs_dub_strip {
        return false;
    }
    prepare_japanese_only_media(media_path, &probe).map(|(_, changed, _)| changed).unwrap_or(false)
}

// ================= TIER 1: EMBEDDED JAPANESE SUBTITLE EXTRACTION =================

pub fn extract_embedded_jp_subtitles_detailed(
    media_input: &str,
    out_srt_path: &Path,
) -> ExtractSubReport {
    let mut rep = ExtractSubReport::default();
    let is_url = media_input.starts_with("http://") || media_input.starts_with("https://");
    if !is_url && !Path::new(media_input).is_file() {
        rep.error = Some("Media file not found locally".into());
        return rep;
    }

    let probe = match Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "s",
            "-show_entries",
            "stream=index,codec_name:stream_tags=language,title",
            "-of",
            "json",
            media_input,
        ])
        .stdin(Stdio::null())
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            rep.error = Some(format!("ffprobe failed: {}", e));
            return rep;
        }
    };
    if !probe.status.success() {
        rep.error = Some(format!(
            "ffprobe sub probe failed: {}",
            String::from_utf8_lossy(&probe.stderr).trim()
        ));
        return rep;
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&probe.stdout) else {
        rep.error = Some("Invalid ffprobe JSON".into());
        return rep;
    };
    let Some(streams) = val.get("streams").and_then(|v| v.as_array()) else {
        rep.note = "No embedded subtitle streams".into();
        return rep;
    };
    if streams.is_empty() {
        rep.note = "No embedded subtitle streams".into();
        return rep;
    }

    // Rank candidates: pure JP (100) > bilingual JP (60) > untagged/und (20, sampled to verify!)
    let mut candidates: Vec<(i32, usize, bool, String)> = Vec::new();
    for (sub_pos, st) in streams.iter().enumerate() {
        let codec = st.get("codec_name").and_then(|v| v.as_str()).unwrap_or("");
        let lang = st
            .pointer("/tags/language")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let title = st
            .pointer("/tags/title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let label = format!("#s:{} ({}, lang={}, title='{}')", sub_pos, codec, lang, title);

        if !is_text_sub_codec(codec) {
            rep.bitmap_streams_skipped.push(label);
            continue;
        }

        let is_explicit_non_jp = matches!(
            lang.as_str(),
            "eng" | "en" | "spa" | "es" | "fre" | "fra" | "fr" | "ger" | "deu" | "de" | "por" | "pt" | "rus" | "ru" | "ara" | "ar" | "ita" | "it" | "kor" | "ko"
        ) && !title.contains("jp")
            && !title.contains("ja")
            && !title.contains("日");
        if is_explicit_non_jp {
            continue;
        }

        let has_other_lang = title.contains("chs")
            || title.contains("cht")
            || title.contains("eng")
            || title.contains("english")
            || title.contains("chinese")
            || title.contains("中");
        let is_jp_lang = matches!(lang.as_str(), "jpn" | "ja" | "jp");
        let is_jp_title = title.contains("jpn")
            || title.contains("japanese")
            || title.contains("日本語")
            || title.contains("日文")
            || title == "jp"
            || title == "ja";

        if (is_jp_lang || is_jp_title) && !has_other_lang {
            let penalty = if title.contains("sign") || title.contains("song") { 40 } else { 0 };
            candidates.push((100 - penalty, sub_pos, false, label));
        } else if is_jp_lang || is_jp_title || title.contains('日') {
            let bonus = if title.contains("chs") || title.contains("eng") { 5 } else { 0 };
            candidates.push((60 + bonus, sub_pos, true, label));
        } else if lang.is_empty() || lang == "und" {
            // Probe untagged tracks too — many Japanese fansubs/Netflix rips leave language blank!
            candidates.push((20, sub_pos, false, label));
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));

    for (_, sub_pos, bilingual, label) in candidates {
        let map_arg = format!("0:s:{}", sub_pos);
        let ext_out = match Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-i",
                media_input,
                "-map",
                &map_arg,
                "-f",
                "ass",
                "pipe:1",
            ])
            .stdin(Stdio::null())
            .output()
        {
            Ok(o) => o,
            Err(_) => continue,
        };
        if !ext_out.status.success() || ext_out.stdout.is_empty() {
            continue;
        }
        let ass_str = String::from_utf8_lossy(&ext_out.stdout);
        let cues = parse_ass(&ass_str, bilingual || true);
        let jp_kana_count = cues.iter().filter(|c| has_jp_kana(&c.text)).count();
        // Accept genuine Japanese tracks (>= 8 kana cues supports shorts/OVAs; ratio >= 25% rejects stray JP word in EN subs!)
        let ratio_ok = !cues.is_empty() && (jp_kana_count * 100 / cues.len()) >= 25;
        if jp_kana_count >= 8 && ratio_ok {
            match write_cues_as_srt(&cues, out_srt_path) {
                Ok(()) => {
                    rep.ok = true;
                    rep.source_stream = Some(label.clone());
                    rep.cue_count = cues.len();
                    rep.jp_kana_count = jp_kana_count;
                    rep.note = format!("Extracted {} JP cues from embedded {}", cues.len(), label);
                    return rep;
                }
                Err(e) => {
                    rep.error = Some(e);
                    return rep;
                }
            }
        }
    }

    if !rep.bitmap_streams_skipped.is_empty() {
        rep.note = format!(
            "No embedded text JP subs (skipped {} bitmap PGS/DVD stream(s): {})",
            rep.bitmap_streams_skipped.len(),
            rep.bitmap_streams_skipped.join(", ")
        );
    } else {
        rep.note = "No embedded Japanese text subtitle track found".into();
    }
    rep
}

pub fn extract_embedded_jp_subtitles(media_path: &Path, out_srt_path: &Path) -> bool {
    extract_embedded_jp_subtitles_detailed(&media_path.to_string_lossy(), out_srt_path).ok
}

fn has_latin_letters(s: &str) -> bool {
    s.chars().any(|c| c.is_ascii_alphabetic())
}

/// Probes an MKV/MP4 (local path or HTTP stream URL) for embedded English text subtitle streams,
/// preferring Full/Dialogue tracks over Signs & Songs, and writes clean `.srt` cues to `out_srt_path`.
pub fn extract_embedded_en_subtitles_detailed(
    media_input: &str,
    out_srt_path: &Path,
) -> ExtractSubReport {
    let mut rep = ExtractSubReport::default();
    let is_url = media_input.starts_with("http://") || media_input.starts_with("https://");
    if !is_url && !Path::new(media_input).is_file() {
        rep.error = Some("Media file not found locally".into());
        return rep;
    }

    let probe = match Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "s",
            "-show_entries",
            "stream=index,codec_name:stream_tags=language,title",
            "-of",
            "json",
            media_input,
        ])
        .stdin(Stdio::null())
        .output()
    {
        Ok(o) => o,
        Err(e) => {
            rep.error = Some(format!("ffprobe failed: {}", e));
            return rep;
        }
    };
    if !probe.status.success() {
        rep.error = Some(format!(
            "ffprobe sub probe failed: {}",
            String::from_utf8_lossy(&probe.stderr).trim()
        ));
        return rep;
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&probe.stdout) else {
        rep.error = Some("Invalid ffprobe JSON".into());
        return rep;
    };
    let Some(streams) = val.get("streams").and_then(|v| v.as_array()) else {
        rep.note = "No embedded subtitle streams".into();
        return rep;
    };
    if streams.is_empty() {
        rep.note = "No embedded subtitle streams".into();
        return rep;
    }

    let mut candidates: Vec<(i32, usize, String)> = Vec::new();
    for (sub_pos, st) in streams.iter().enumerate() {
        let codec = st.get("codec_name").and_then(|v| v.as_str()).unwrap_or("");
        let lang = st
            .pointer("/tags/language")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let title = st
            .pointer("/tags/title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let label = format!("#s:{} ({}, lang={}, title='{}')", sub_pos, codec, lang, title);

        if !is_text_sub_codec(codec) {
            rep.bitmap_streams_skipped.push(label);
            continue;
        }

        let is_en_lang = matches!(lang.as_str(), "eng" | "en" | "english");
        let is_en_title = title.contains("english")
            || title.contains("eng")
            || title.contains("dialogue")
            || title.contains("full subtitle");
        let is_other_explicit = !lang.is_empty()
            && lang != "und"
            && !is_en_lang;
        if is_other_explicit && !is_en_title {
            continue;
        }
        if is_en_lang || is_en_title {
            let mut score = if is_en_lang { 100 } else { 70 };
            if title.contains("full") || title.contains("dialogue") || title.contains("main") {
                score += 20;
            }
            if title.contains("sign") || title.contains("song") || title.contains("forced") || title.contains("commentary") {
                score -= 55;
            }
            if title.contains("sdh") || title.contains("cc") {
                score -= 8;
            }
            candidates.push((score, sub_pos, label));
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));

    if let Some(parent) = out_srt_path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    for (_, sub_pos, label) in candidates {
        let map_arg = format!("0:s:{}", sub_pos);
        let ext_out = match Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-i",
                media_input,
                "-map",
                &map_arg,
                "-f",
                "ass",
                "pipe:1",
            ])
            .stdin(Stdio::null())
            .output()
        {
            Ok(o) => o,
            Err(_) => continue,
        };
        if !ext_out.status.success() || ext_out.stdout.is_empty() {
            continue;
        }
        let ass_str = String::from_utf8_lossy(&ext_out.stdout);
        let cues = parse_ass(&ass_str, false);
        let en_count = cues.iter().filter(|c| has_latin_letters(&c.text) && !has_jp_kana(&c.text)).count();
        let ratio_ok = !cues.is_empty() && (en_count * 100 / cues.len()) >= 35;
        if en_count >= 8 && ratio_ok {
            match write_cues_as_srt(&cues, out_srt_path) {
                Ok(()) => {
                    rep.ok = true;
                    rep.source_stream = Some(label.clone());
                    rep.cue_count = cues.len();
                    rep.note = format!("Extracted {} EN cues from embedded {}", cues.len(), label);
                    return rep;
                }
                Err(e) => {
                    rep.error = Some(e);
                    return rep;
                }
            }
        }
    }

    rep.note = "No embedded English text subtitle track found".into();
    rep
}

/// Resolves cached, sidecar, or embedded English subtitles for an anime episode into `.subs_en/<stem>.en.srt`.
pub fn find_or_extract_en_subtitles(
    series_dir: &Path,
    episode_fname: &str,
    media_input: &str,
) -> Option<PathBuf> {
    let stem = Path::new(episode_fname)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .trim();
    if stem.is_empty() {
        return None;
    }
    let en_dir = series_dir.join(".subs_en");
    let cached_srt = en_dir.join(format!("{}.en.srt", stem));
    if cached_srt.is_file() && fs::metadata(&cached_srt).map(|m| m.len() > 64).unwrap_or(false) {
        return Some(cached_srt);
    }

    // Check explicit sidecar English subtitle files next to episode or inside .subs_en/
    for dir in [series_dir, en_dir.as_path()] {
        for suffix in [".en.srt", ".eng.srt", ".en.ass", ".eng.ass", ".en.vtt", ".eng.vtt"] {
            let cand = dir.join(format!("{}{}", stem, suffix));
            if cand.is_file() && fs::metadata(&cand).map(|m| m.len() > 64).unwrap_or(false) {
                return Some(cand);
            }
        }
    }

    // Avoid repeatedly probing an episode that we already verified has no embedded EN text track
    let none_sentinel = en_dir.join(format!("{}.none", stem));
    if none_sentinel.is_file() {
        return None;
    }

    if media_input.trim().is_empty() {
        return None;
    }
    let rep = extract_embedded_en_subtitles_detailed(media_input, &cached_srt);
    if rep.ok && cached_srt.is_file() {
        return Some(cached_srt);
    }
    if rep.error.is_none() {
        let _ = fs::create_dir_all(&en_dir);
        let _ = fs::write(&none_sentinel, b"no_en_text_sub");
    }
    None
}

/// Finds the best time-aligned English subtitle text matching a mined Japanese `[start_secs, end_secs]` span.
pub fn match_en_translation_at(cues: &[SubtitleCue], start_secs: f64, end_secs: f64) -> String {
    if cues.is_empty() {
        return String::new();
    }
    let s = start_secs.max(0.0);
    let e = if end_secs > s + 0.05 { end_secs } else { s + 2.5 };
    let mid = (s + e) * 0.5;
    let pad = 0.35;

    let mut matched: Vec<(f64, &SubtitleCue)> = Vec::new();
    for c in cues {
        let ov = (c.end.min(e + pad) - c.start.max(s - pad)).max(0.0);
        if ov > 0.08 {
            // Require meaningful overlap relative to either the EN cue or the JP window
            let c_dur = (c.end - c.start).max(0.2);
            let w_dur = (e - s).max(0.2);
            let exact_ov = (c.end.min(e) - c.start.max(s)).max(0.0);
            if exact_ov >= (c_dur * 0.25).min(w_dur * 0.25).min(0.35) || (c.start <= mid && c.end >= mid) {
                matched.push((exact_ov, c));
            }
        }
    }
    if matched.is_empty() {
        // Fallback: closest cue whose midpoint is within 1.1s of our Japanese midpoint
        if let Some(best) = cues
            .iter()
            .filter(|c| ((c.start + c.end) * 0.5 - mid).abs() <= 1.1)
            .min_by(|a, b| {
                (((a.start + a.end) * 0.5) - mid)
                    .abs()
                    .total_cmp(&(((b.start + b.end) * 0.5) - mid).abs())
            })
        {
            matched.push((0.1, best));
        }
    }
    if matched.is_empty() {
        return String::new();
    }
    matched.sort_by(|a, b| a.1.start.total_cmp(&b.1.start));
    let mut parts: Vec<String> = Vec::new();
    for (_, c) in matched {
        let cleaned = c
            .text
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        if !cleaned.is_empty() && !parts.iter().any(|p| p == &cleaned) {
            parts.push(cleaned);
        }
    }
    parts.join(" ").trim().to_string()
}

// ================= 2-PASS AUTO-SYNC ENGINE (LOCAL + R2, ACT 1 + ACT 2, SNR GATE) =================

/// Extracts clean dialogue timings from an embedded reference subtitle track (e.g. English track in MKV).
/// Filters out ASS signs/karaoke/drawings/credits so timing correlation locks onto actual dialogue!
fn extract_reference_sub_timings(media_input: &str) -> Option<(Vec<(f64, f64)>, String)> {
    let probe = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "s",
            "-show_entries",
            "stream=index,codec_name:stream_tags=language,title",
            "-of",
            "json",
            media_input,
        ])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    let val: serde_json::Value = serde_json::from_slice(&probe.stdout).ok()?;
    let streams = val.get("streams")?.as_array()?;
    for (sub_pos, st) in streams.iter().enumerate() {
        let codec = st.get("codec_name").and_then(|v| v.as_str()).unwrap_or("");
        let title = st
            .pointer("/tags/title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let lang = st
            .pointer("/tags/language")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if !is_text_sub_codec(codec) || title.contains("sign") || title.contains("song") {
            continue;
        }
        let map_arg = format!("0:s:{}", sub_pos);
        let out = Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-i",
                media_input,
                "-map",
                &map_arg,
                "-f",
                "ass",
                "pipe:1",
            ])
            .stdin(Stdio::null())
            .output()
            .ok()?;
        if !out.status.success() || out.stdout.is_empty() {
            continue;
        }
        let ass_str = String::from_utf8_lossy(&out.stdout);
        let cues = parse_ass(&ass_str, false);
        let times: Vec<(f64, f64)> = cues
            .into_iter()
            .filter(|c| c.end > c.start + 0.12 && c.end - c.start < 15.0)
            .map(|c| (c.start, c.end))
            .collect();
        if times.len() >= 25 {
            return Some((times, format!("#s:{} ({}, {})", sub_pos, codec, lang)));
        }
    }
    None
}

/// Core overlap-normalized cross-correlation with Peak-to-Second-Peak SNR gate!
/// Fixes the out-of-bounds edge-clipping bias by averaging strictly over in-bounds overlapping bins
/// (requiring >= 60% of `sub_active` bins to stay in-bounds so large shifts can never cheat!).
/// Returns `(best_delta_secs, zero_mean, best_mean, snr_ratio, overlap_pct)`.
pub fn correlate_activity_window(
    ref_act: &[f32], // values in [-1.0, +1.0], 100ms bins
    sub_bins: &[usize],
    max_lag: isize,
) -> Option<(f64, f32, f32, f32, f32)> {
    let n_bins = ref_act.len();
    if sub_bins.len() < 25 || n_bins < 100 {
        return None;
    }
    let min_overlap = ((sub_bins.len() as f32) * 0.55).ceil() as usize;

    let score_lag = |lag: isize| -> Option<(f32, f32)> {
        let mut acc = 0.0f32;
        let mut hit = 0usize;
        let mut count = 0usize;
        for &i in sub_bins {
            let j = i as isize + lag;
            if j >= 0 && (j as usize) < n_bins {
                let v = ref_act[j as usize];
                acc += v;
                if v > 0.0 {
                    hit += 1;
                }
                count += 1;
            }
        }
        if count < min_overlap {
            return None;
        }
        Some((acc / count as f32, (hit as f32 * 100.0) / count as f32))
    };

    let (zero_mean, _zero_ov) = score_lag(0).unwrap_or((-1.0, 0.0));
    let mut scores: Vec<(isize, f32, f32)> = Vec::with_capacity((max_lag * 2 + 1) as usize);
    let mut best_lag = 0isize;
    let mut best_mean = f32::NEG_INFINITY;
    let mut best_ov = 0.0f32;

    for lag in -max_lag..=max_lag {
        if let Some((mean, ov)) = score_lag(lag) {
            scores.push((lag, mean, ov));
            if mean > best_mean {
                best_mean = mean;
                best_lag = lag;
                best_ov = ov;
            }
        }
    }
    if scores.len() < 20 || !best_mean.is_finite() {
        return None;
    }

    // Compute robust baseline (median + MAD / std of lags at least 2.0s away from best_lag) for true SNR!
    let far_scores: Vec<f32> = scores
        .iter()
        .filter(|(l, _, _)| (l - best_lag).abs() >= 20)
        .map(|(_, m, _)| *m)
        .collect();
    if far_scores.len() < 10 {
        return None;
    }
    let mean_far = far_scores.iter().sum::<f32>() / far_scores.len() as f32;
    let var_far = far_scores
        .iter()
        .map(|&x| (x - mean_far) * (x - mean_far))
        .sum::<f32>()
        / far_scores.len() as f32;
    let std_far = var_far.sqrt().max(0.02);
    let snr = (best_mean - mean_far) / std_far;

    Some((best_lag as f64 * 0.1, zero_mean, best_mean, snr, best_ov))
}

/// Extracts 100ms voice-band speech-activity vector (`-0.45` silence / `+1.0` voice) for `[start_sec, start_sec + dur_sec]`
/// targeting the Japanese audio stream specifically. Works on local files AND HTTPS R2 URLs!
fn extract_vad_window(
    media_input: &str,
    jpn_audio_stream_idx: Option<usize>,
    start_sec: f64,
    dur_sec: f64,
) -> Option<Vec<f32>> {
    let ss = format!("{:.2}", start_sec.max(0.0));
    let dur = format!("{:.2}", dur_sec);
    let audio_map = jpn_audio_stream_idx
        .map(|i| format!("0:{}", i))
        .unwrap_or_else(|| "0:a:0".to_string());

    let out = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            &ss,
            "-t",
            &dur,
            "-i",
            media_input,
            "-map",
            &audio_map,
            "-vn",
            "-af",
            "highpass=f=300,lowpass=f=3000",
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() || out.stdout.len() < 16_000 * 15 {
        return None;
    }

    // 100ms hop = 800 samples = 1600 bytes per bin
    let samples_per_bin = 800usize;
    let bytes_per_bin = samples_per_bin * 2;
    let n_bins = out.stdout.len() / bytes_per_bin;
    if n_bins < 200 {
        return None;
    }

    let mut energies = Vec::with_capacity(n_bins);
    for b in 0..n_bins {
        let slice = &out.stdout[b * bytes_per_bin..(b + 1) * bytes_per_bin];
        let mut sum_sq: f64 = 0.0;
        for chunk in slice.chunks_exact(2) {
            let s = i16::from_le_bytes([chunk[0], chunk[1]]) as f64;
            sum_sq += s * s;
        }
        energies.push(((sum_sq / samples_per_bin as f64).sqrt() + 1.0).ln());
    }

    // Log-energy adaptive threshold using 30th..85th percentile (handles dialogue-heavy anime like Monogatari!)
    let mut sorted = energies.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p30 = sorted[(n_bins * 30) / 100];
    let p85 = sorted[(n_bins * 85) / 100];
    let span = p85 - p30;
    if span < 0.25 {
        return None;
    }
    let thresh = p30 + span * 0.34;
    Some(
        energies
            .iter()
            .map(|&e| if e >= thresh { 1.0 } else { -0.45 })
            .collect(),
    )
}

fn build_sub_bin_indices(cues: &[SubtitleCue], win_start: f64, win_len: f64) -> Vec<usize> {
    let n_bins = (win_len * 10.0).ceil() as usize;
    let mut mark = vec![false; n_bins];
    for c in cues {
        if c.end <= win_start {
            continue;
        }
        if c.start >= win_start + win_len {
            break;
        }
        let s = (((c.start - win_start).max(0.0)) * 10.0).floor() as usize;
        let e = (((c.end - win_start).min(win_len)) * 10.0).ceil() as usize;
        for b in s.min(n_bins)..e.min(n_bins) {
            mark[b] = true;
        }
    }
    mark.into_iter()
        .enumerate()
        .filter_map(|(i, on)| if on { Some(i) } else { None })
        .collect()
}

/// Archives original subtitle file into `<series_dir>/.subs_orig/<filename>` before overwriting/converting.
fn archive_original_subtitle(sub_path: &Path) -> Option<PathBuf> {
    let parent = sub_path.parent()?;
    let fname = sub_path.file_name()?;
    let orig_dir = parent.join(".subs_orig");
    let _ = fs::create_dir_all(&orig_dir);
    let dst = orig_dir.join(fname);
    if !dst.exists() {
        let _ = fs::copy(sub_path, &dst);
    }
    Some(dst)
}

/// Applies either uniform `delta1` or 2-segment split (`delta1` before `split_at`, `delta2` after `split_at`),
/// drops pre-zero cue pileups cleanly, writes canonical `.srt`, and removes shadowed `.ass`/`.vtt`!
fn commit_synced_subtitles(
    cues: &[SubtitleCue],
    sub_path: &Path,
    delta1: f64,
    delta2: Option<(f64, f64)>, // (split_at_secs, delta2_secs)
) -> Result<(PathBuf, Option<PathBuf>), String> {
    let archived = archive_original_subtitle(sub_path);
    let mut shifted: Vec<SubtitleCue> = Vec::with_capacity(cues.len());
    for c in cues {
        let d = match delta2 {
            Some((split_at, d2)) if c.start >= split_at => d2,
            _ => delta1,
        };
        let ns = c.start + d;
        let ne = c.end + d;
        // Drop cues shifted completely before 0s instead of piling 20 cues at 00:00:00,000!
        if ne <= 0.05 {
            continue;
        }
        let clamped_s = ns.max(0.0);
        let clamped_e = ne.max(clamped_s + 0.20);
        shifted.push(SubtitleCue {
            start: clamped_s,
            end: clamped_e,
            text: c.text.clone(),
        });
    }

    let is_srt = sub_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("srt"))
        .unwrap_or(false);
    let out_path = if is_srt {
        sub_path.to_path_buf()
    } else {
        sub_path.with_extension("srt")
    };
    write_cues_as_srt(&shifted, &out_path)?;

    // CRITICAL FIX: Remove the original `.ass`/`.vtt`/`.ssa` from the active series folder
    // (its untouched copy is safely archived in `.subs_orig/`) so `library.rs` NEVER shadows the synced `.srt`!
    if !is_srt && out_path != sub_path {
        let _ = fs::remove_file(sub_path);
    }

    Ok((out_path, archived))
}

/// Finds the exact mid-episode eyecatch / ad-break boundary (largest inter-cue silent gap in the middle 28%..72%
/// of the episode — scales cleanly across 24m anime, 50m live-action, and 2h movies!).
/// When a release differs across the commercial break (e.g. Netflix cut an 8s eyecatch that Blu-Ray kept),
/// splitting right at this exact cue gap keeps BOTH halves aligned with zero mis-shifted cues around the break!
pub fn find_eyecatch_split_time(cues: &[SubtitleCue]) -> f64 {
    let dur = cues.last().map(|c| c.end).unwrap_or(1440.0).max(600.0);
    let win_lo = (dur * 0.28).max(300.0);
    let win_hi = (dur * 0.72).max(930.0);
    let mut best_gap = 0.0f64;
    let mut best_mid = dur * 0.50;
    for win in cues.windows(2) {
        let end_a = win[0].end;
        let start_b = win[1].start;
        if end_a < win_lo || start_b > win_hi {
            continue;
        }
        let gap = start_b - end_a;
        if gap > best_gap {
            best_gap = gap;
            best_mid = (end_a + start_b) * 0.5;
        }
    }
    if best_gap >= 3.5 {
        best_mid
    } else {
        dur * 0.50
    }
}

/// Reusable dual-window (Act 1 before ad break + Act 2 after ad break) acoustic VAD probe.
/// Extracted ONCE per season probe episode so we can score many subtitle packs / ZIP archives in <5ms total!
#[derive(Debug, Clone)]
pub struct DualActVadProbe {
    pub vad1: Vec<f32>,
    pub vad2: Option<Vec<f32>>,
    pub act1_start: f64,
    pub act1_len: f64,
    pub act2_start: f64,
    pub act2_len: f64,
}

#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct DualActPackScore {
    pub composite: f64,
    pub act1_delta: f64,
    pub act2_delta: Option<f64>,
    pub eyecatch_drift: f64,
    pub act1_snr: f32,
    pub act2_snr: f32,
    pub act1_zero: f32,
    pub act2_zero: f32,
    pub cue_count: usize,
    pub jp_kana_cues: usize,
}

pub fn extract_dual_act_vad(
    media_input: &str,
    jpn_audio_stream_idx: Option<usize>,
) -> Option<DualActVadProbe> {
    let is_url = media_input.starts_with("http://") || media_input.starts_with("https://");
    if !is_url && !Path::new(media_input).is_file() {
        return None;
    }
    let act1_start = 0.0;
    let act1_len = 510.0; // 0:00 .. 8:30 (Act 1 before ad break)
    let act2_start = 720.0; // 12:00 .. 20:30 (Act 2 after ad break)
    let act2_len = 510.0;
    let vad1 = extract_vad_window(media_input, jpn_audio_stream_idx, act1_start, act1_len)?;
    let vad2 = extract_vad_window(media_input, jpn_audio_stream_idx, act2_start, act2_len);
    Some(DualActVadProbe {
        vad1,
        vad2,
        act1_start,
        act1_len,
        act2_start,
        act2_len,
    })
}

/// Evaluates raw subtitle file bytes (`.srt`/`.vtt`/`.ass`/`.ssa`) against BOTH Act 1 & Act 2 audio!
/// Strongly rewards packs that match BOTH halves at Δ≈0 with near-zero eyecatch/ad-break drift,
/// and heavily penalizes packs that drift across the commercial break (e.g. Netflix cut vs Blu-Ray).
pub fn score_subtitle_bytes_dual_act(
    probe: &DualActVadProbe,
    ext: &str,
    bytes: &[u8],
) -> Option<DualActPackScore> {
    let (raw, _enc) = decode_subtitle_bytes(bytes).ok()?;
    let ext_l = ext.to_ascii_lowercase();
    let cues = if ext_l == "ass" || ext_l == "ssa" {
        parse_ass(&raw, false)
    } else {
        parse_srt_or_vtt(&raw, ext_l == "vtt")
    };
    if cues.len() < 12 {
        return None;
    }
    let jp_kana_cues = cues.iter().filter(|c| has_jp_kana(&c.text)).count();
    if jp_kana_cues < 8 || (jp_kana_cues * 100 / cues.len().max(1)) < 30 {
        return None; // Reject English/Chinese/empty packs immediately!
    }

    let sub1 = build_sub_bin_indices(&cues, probe.act1_start, probe.act1_len);
    let (d1, z1, b1, snr1, ov1) = correlate_activity_window(&probe.vad1, &sub1, 250)?;

    let mut act2_delta: Option<f64> = None;
    let mut act2_snr = 0.0f32;
    let mut act2_zero = 0.0f32;
    let mut act2_best = 0.0f32;
    let mut act2_ov = 0.0f32;
    if let Some(ref v2) = probe.vad2 {
        let sub2 = build_sub_bin_indices(&cues, probe.act2_start, probe.act2_len);
        if let Some((d2, z2, b2, s2, o2)) = correlate_activity_window(v2, &sub2, 250) {
            act2_delta = Some(d2);
            act2_snr = s2;
            act2_zero = z2;
            act2_best = b2;
            act2_ov = o2;
        }
    }

    let eyecatch_drift = act2_delta.map(|d2| (d2 - d1).abs()).unwrap_or(0.0);

    // Composite pack quality score:
    // 1. Direct zero-lag alignment across BOTH Act 1 & Act 2 (rewards packs already dead-on without retiming!)
    let mut score = (z1 as f64) * 90.0 + (b1 as f64) * 35.0 + (snr1.min(10.0) as f64) * 4.0 + (ov1 as f64) * 0.25;
    if act2_delta.is_some() {
        score += (act2_zero as f64) * 110.0 + (act2_best as f64) * 40.0 + (act2_snr.min(10.0) as f64) * 5.0 + (act2_ov as f64) * 0.30;
        // HUGE reward for matching BOTH halves consistently across the ad break / eyecatch!
        if eyecatch_drift <= 0.6 {
            score += 55.0;
        } else if eyecatch_drift <= 1.2 {
            score += 20.0;
        } else {
            // Massive penalty for eyecatch/ad-break drift (e.g. 8s Netflix cut vs BD!)
            score -= 60.0 + eyecatch_drift.min(15.0) * 4.0;
        }
        // Extra bonus when BOTH halves are already aligned within ±0.8s (zero retiming needed!)
        if d1.abs() <= 0.8 && act2_delta.unwrap_or(99.0).abs() <= 0.8 {
            score += 45.0;
        }
    } else if d1.abs() <= 0.8 {
        score += 25.0;
    }

    // Small penalty for needing a large uniform shift even if drift is low
    score -= d1.abs().min(20.0) * 1.4;

    Some(DualActPackScore {
        composite: score,
        act1_delta: d1,
        act2_delta,
        eyecatch_drift,
        act1_snr: snr1,
        act2_snr,
        act1_zero: z1,
        act2_zero,
        cue_count: cues.len(),
        jp_kana_cues,
    })
}

/// Full 2-pass (Act 1 + Act 2) Automatic Subtitle Timing Sync with SNR confidence gate & R2 URL support!
pub fn auto_sync_subtitles_detailed(
    media_input: &str,
    sub_path: &Path,
    jpn_audio_stream_idx: Option<usize>,
) -> SyncReport {
    let mut rep = SyncReport {
        method: "skipped".into(),
        ..Default::default()
    };
    if !sub_path.is_file() {
        rep.error = Some("Subtitle file not found".into());
        rep.method = "error".into();
        return rep;
    }
    let is_url = media_input.starts_with("http://") || media_input.starts_with("https://");
    if !is_url && !Path::new(media_input).is_file() {
        rep.note = "Media not available locally or via R2 URL".into();
        return rep;
    }

    let cues = match load_raw_subtitles(sub_path) {
        Ok(c) => c,
        Err(e) => {
            rep.method = "error".into();
            rep.error = Some(e);
            return rep;
        }
    };
    if cues.len() < 8 {
        rep.note = format!("Too few cues ({}) for timing correlation", cues.len());
        return rep;
    }

    // ---- Sub-Tier A: Clean Embedded Reference Subtitle Alignment (immune to anime BGM/OP/ED!) ----
    if let Some((ref_times, ref_label)) = extract_reference_sub_timings(media_input) {
        let max_t = ref_times
            .iter()
            .map(|(_, e)| *e)
            .fold(0.0f64, f64::max)
            .min(3600.0);
        let n_bins = ((max_t * 10.0).ceil() as usize).max(600);
        let mut ref_act = vec![-0.30f32; n_bins];
        for &(s, e) in &ref_times {
            if s >= max_t {
                continue;
            }
            let sb = ((s.max(0.0)) * 10.0).floor() as usize;
            let eb = ((e.min(max_t)) * 10.0).ceil() as usize;
            for b in sb.min(n_bins)..eb.min(n_bins) {
                ref_act[b] = 1.0;
            }
        }
        let sub_all = build_sub_bin_indices(&cues, 0.0, max_t);
        if let Some((delta_all, zero_m, best_m, snr, ov)) =
            correlate_activity_window(&ref_act, &sub_all, 1200)
        // ±120s!
        {
            // Check 2-segment split (Act 1 vs Act 2 around midpoint) for mid-episode eyecatch/CM cuts!
            let mid_t = (max_t * 0.5).max(360.0);
            let mid_bin = ((mid_t * 10.0) as usize).min(n_bins);
            let mut split_info: Option<(f64, f64)> = None;
            let mut act1_delta = delta_all;

            if max_t >= 900.0 && mid_bin > 2000 && n_bins - mid_bin > 2000 {
                let s1 = build_sub_bin_indices(&cues, 0.0, mid_t);
                let s2 = build_sub_bin_indices(&cues, mid_t, max_t - mid_t);
                if let (Some((d1, _, _, snr1, _)), Some((d2, _, _, snr2, _))) = (
                    correlate_activity_window(&ref_act[..mid_bin], &s1, 900),
                    correlate_activity_window(&ref_act[mid_bin..], &s2, 900),
                ) {
                    if snr1 >= 3.2 && snr2 >= 3.2 && (d2 - d1).abs() >= 0.6 {
                        act1_delta = d1;
                        let exact_split = find_eyecatch_split_time(&cues);
                        split_info = Some((exact_split, d2));
                    }
                }
            }

            rep.confidence_snr = (snr * 10.0).round() / 10.0;
            rep.overlap_pct = (ov * 10.0).round() / 10.0;
            rep.act1_delta_ms = (act1_delta * 1000.0).round() as i64;
            if let Some((sp, d2)) = split_info {
                rep.split_at_secs = Some(sp);
                rep.act2_delta_ms = Some((d2 * 1000.0).round() as i64);
            }

            if snr >= 3.0 && best_m > 0.05 {
                let need_shift = act1_delta.abs() >= 0.25
                    || split_info.map(|(_, d2)| d2.abs() >= 0.25).unwrap_or(false);
                if !need_shift || (split_info.is_none() && best_m < zero_m + 0.04) {
                    rep.method = "already_aligned".into();
                    rep.note = format!(
                        "Aligned via ref {} (Δ {:+.2}s, SNR {:.1}x, overlap {:.0}%)",
                        ref_label, act1_delta, snr, ov
                    );
                    return rep;
                }
                match commit_synced_subtitles(&cues, sub_path, act1_delta, split_info) {
                    Ok((out_p, arch_p)) => {
                        rep.applied = true;
                        rep.method = "ref_sub".into();
                        rep.output_path = Some(out_p.to_string_lossy().into_owned());
                        rep.archived_orig_path = arch_p.map(|p| p.to_string_lossy().into_owned());
                        rep.note = match split_info {
                            Some((sp, d2)) => format!(
                                "Split-synced via ref {} (Act 1 {:+.2}s, Act 2 @{:.0}s {:+.2}s · SNR {:.1}x)",
                                ref_label, act1_delta, sp, d2, snr
                            ),
                            None => format!(
                                "Synced via ref {} ({:+.2}s · SNR {:.1}x · overlap {:.0}%)",
                                ref_label, act1_delta, snr, ov
                            ),
                        };
                        return rep;
                    }
                    Err(e) => {
                        rep.method = "error".into();
                        rep.error = Some(e);
                        return rep;
                    }
                }
            }
            // If reference track correlation was weak/garbage, fall through to Sub-Tier B VAD!
        }
    }

    // ---- Sub-Tier B: 2-Window Japanese Voice-Band Acoustic VAD Alignment (Works on Local AND R2!) ----
    // Cap VAD search to ±25s (250 × 100ms bins): real release/bumper offsets between Netflix/Amazon/BD/TV
    // are almost always within ±15s; searching ±90s on noisy anime audio (OP/ED/BGM/SFX) causes catastrophic
    // false positives (+57s..+89s) that blank out the start of episodes and shove cues past EOF!
    let act1_len = 540.0; // first 9 minutes
    let Some(vad1) = extract_vad_window(media_input, jpn_audio_stream_idx, 0.0, act1_len) else {
        rep.method = "inconclusive".into();
        rep.note = "Audio extraction failed or clip too short for VAD sync".into();
        return rep;
    };
    let sub1 = build_sub_bin_indices(&cues, 0.0, act1_len);
    let Some((d1, z1, b1, snr1, ov1)) = correlate_activity_window(&vad1, &sub1, 250) else {
        rep.method = "inconclusive".into();
        rep.note = "Insufficient subtitle dialogue in first 9 min for VAD sync".into();
        return rep;
    };

    // Also inspect Act 2 (11m..20m) if episode subtitles extend past 14 min to catch eyecatch cuts
    // and corroborate large shifts!
    let first_cue_t = cues.first().map(|c| c.start).unwrap_or(0.0);
    let last_cue_t = cues.last().map(|c| c.end).unwrap_or(0.0);
    let mut split_info: Option<(f64, f64)> = None;
    let mut final_d1 = d1;
    let mut final_z = z1;
    let mut final_b = b1;
    let mut final_snr = snr1;
    let mut final_ov = ov1;
    let mut act2_res: Option<(f64, f32, f32, f32, f32)> = None;

    if last_cue_t >= 780.0 {
        let exact_split = find_eyecatch_split_time(&cues);
        // Anchor Act 2 strictly AFTER the detected eyecatch/break gap so Act 1 audio never contaminates Act 2 correlation!
        let act2_start = (exact_split + 4.0)
            .max(540.0)
            .min((last_cue_t - 360.0).max(540.0));
        let act2_len = (last_cue_t - act2_start).clamp(300.0, 540.0);
        if let Some(vad2) = extract_vad_window(media_input, jpn_audio_stream_idx, act2_start, act2_len) {
            let sub2 = build_sub_bin_indices(&cues, act2_start, act2_len);
            if let Some((d2, z2, b2, snr2, ov2)) = correlate_activity_window(&vad2, &sub2, 250) {
                act2_res = Some((d2, z2, b2, snr2, ov2));
                if snr1 >= 3.0 && snr2 >= 3.0 && ov1 >= 40.0 && ov2 >= 40.0 && (d2 - d1).abs() >= 0.45 && (d2 - d1).abs() <= 25.0 {
                    // Split right at the exact mid-episode eyecatch / commercial break silent gap!
                    split_info = Some((exact_split, d2));
                    final_snr = snr1.min(snr2);
                    final_ov = (ov1 + ov2) * 0.5;
                } else if snr2 > snr1 && snr1 < 3.2 && snr2 >= 4.0 && ov2 >= 48.0 {
                    // Act 1 had loud OP/BGM masking speech, but Act 2 locked cleanly!
                    final_d1 = d2;
                    final_z = z2;
                    final_b = b2;
                    final_snr = snr2;
                    final_ov = ov2;
                }
            }
        }
    }

    rep.confidence_snr = (final_snr * 10.0).round() / 10.0;
    rep.overlap_pct = (final_ov * 10.0).round() / 10.0;
    rep.act1_delta_ms = (final_d1 * 1000.0).round() as i64;
    if let Some((sp, d2)) = split_info {
        rep.split_at_secs = Some(sp);
        rep.act2_delta_ms = Some((d2 * 1000.0).round() as i64);
    }

    // Strict SNR & overlap confidence gate so noisy anime BGM NEVER applies a bogus shift!
    if final_snr < 3.2 || final_ov < 42.0 {
        rep.method = "inconclusive".into();
        rep.note = format!(
            "VAD inconclusive (candidate {:+.2}s, SNR {:.1}x, overlap {:.0}%) — left untouched",
            final_d1, final_snr, final_ov
        );
        return rep;
    }

    // Large-shift corroboration guard: never apply |delta| > 12s (or create a >45s blank intro)
    // unless BOTH Act 1 & Act 2 independently agree within 2.0s with high confidence!
    let creates_blank_intro = first_cue_t < 15.0 && (first_cue_t + final_d1) > 45.0;
    if final_d1.abs() > 12.0 || creates_blank_intro {
        let corroborated = match act2_res {
            Some((d2, _, _, snr2, ov2)) => {
                snr1 >= 4.2 && snr2 >= 4.2 && ov1 >= 55.0 && ov2 >= 55.0 && (d1 - d2).abs() <= 2.0
            }
            None => final_snr >= 5.2 && final_ov >= 65.0 && !creates_blank_intro,
        };
        if !corroborated {
            rep.method = "inconclusive".into();
            rep.note = format!(
                "Rejected uncorroborated large VAD shift ({:+.2}s, SNR {:.1}x, overlap {:.0}%) — left untouched",
                final_d1, final_snr, final_ov
            );
            return rep;
        }
    }

    let need_shift = final_d1.abs() >= 0.30
        || split_info.map(|(_, d2)| d2.abs() >= 0.30).unwrap_or(false);
    // Always verify improvement margin over zero-lag on whichever window won (Act 1 OR Act 2)!
    if !need_shift || (split_info.is_none() && final_b < final_z + 0.06) {
        rep.method = "already_aligned".into();
        rep.note = format!(
            "Already aligned via JP VAD (Δ {:+.2}s, SNR {:.1}x, overlap {:.0}%)",
            final_d1, final_snr, final_ov
        );
        return rep;
    }

    match commit_synced_subtitles(&cues, sub_path, final_d1, split_info) {
        Ok((out_p, arch_p)) => {
            rep.applied = true;
            rep.method = "vad_audio".into();
            rep.output_path = Some(out_p.to_string_lossy().into_owned());
            rep.archived_orig_path = arch_p.map(|p| p.to_string_lossy().into_owned());
            rep.note = match split_info {
                Some((sp, d2)) => format!(
                    "Split-synced via JP VAD (Act 1 {:+.2}s, Act 2 @{:.0}s {:+.2}s · SNR {:.1}x)",
                    final_d1, sp, d2, final_snr
                ),
                None => format!(
                    "Synced via JP VAD ({:+.2}s · SNR {:.1}x · overlap {:.0}%)",
                    final_d1, final_snr, final_ov
                ),
            };
            rep
        }
        Err(e) => {
            rep.method = "error".into();
            rep.error = Some(e);
            rep
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_srt_never_merges_identical_lines_across_silence() {
        let srt = "1\n00:00:10,000 --> 00:00:11,500\n待て！\n\n2\n00:05:10,000 --> 00:05:11,500\n待て！\n";
        let cues = parse_srt_or_vtt(srt, false);
        assert_eq!(cues.len(), 2);
        assert!((cues[0].end - 11.5).abs() < 0.01);
        assert!((cues[1].start - 310.0).abs() < 0.01);
    }

    #[test]
    fn test_vtt_rolling_resets_across_gap() {
        let vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nこんにちは\n\n00:00:02.000 --> 00:00:03.000\nこんにちは\n世界\n\n00:01:00.000 --> 00:01:01.000\n世界\n";
        let cues = parse_srt_or_vtt(vtt, true);
        assert_eq!(cues.len(), 3);
        assert_eq!(cues[0].text, "こんにちは");
        assert_eq!(cues[1].text, "世界");
        assert_eq!(cues[2].text, "世界");
    }

    #[test]
    fn test_html_ruby_and_literal_lt() {
        assert_eq!(strip_html_tags("<ruby>漢字<rt>かんじ</rt></ruby>と<i>テスト</i>"), "漢字とテスト");
        assert_eq!(strip_html_tags("A < B &amp; C"), "A < B & C");
        assert_eq!(strip_html_tags("{\\an8}上のセリフ"), "上のセリフ");
    }

    #[test]
    fn test_ass_subtitle_style_not_dropped_and_drawings_filtered() {
        let ass = "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,JP_Subtitle,,0,0,0,,これはテストです。\nDialogue: 0,0:00:02.00,0:00:04.00,Title,,0,0,0,,Episode 1 Title\nDialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100{\\p0}\n";
        let cues = parse_ass(ass, false);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].text, "これはテストです。");
    }

    #[test]
    fn test_utf16_decoding() {
        let txt = "1\n00:00:01,000 --> 00:00:02,000\n日本語テスト\n";
        let mut bytes = vec![0xFFu8, 0xFEu8];
        for u in txt.encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        let (decoded, enc) = decode_subtitle_bytes(&bytes).unwrap();
        assert_eq!(enc, "utf-16le");
        assert_eq!(decoded, txt);
    }

    #[test]
    fn test_correlate_recovers_exact_synthetic_shift() {
        // Build a 120s synthetic dialogue timeline (1200 bins @ 100ms) with realistic aperiodic bursts
        let mut ref_act = vec![-0.45f32; 1200];
        let mut sub_bins = Vec::new();
        let bursts: &[(usize, usize)] = &[
            (80, 18), (135, 26), (210, 14), (295, 31), (360, 12), (445, 22),
            (530, 19), (640, 28), (710, 15), (815, 24), (910, 17), (1020, 20),
        ];
        let shift = 42isize; // +4.2 seconds!
        for &(sub_start, len) in bursts {
            for off in 0..len {
                sub_bins.push(sub_start + off);
                ref_act[(sub_start as isize + shift + off as isize) as usize] = 1.0;
            }
        }
        let (delta, _z, _b, snr, ov) = correlate_activity_window(&ref_act, &sub_bins, 200).unwrap();
        assert!((delta - 4.2).abs() < 0.15, "got delta={}", delta);
        assert!(snr >= 4.0, "got snr={}", snr);
        assert!(ov >= 95.0, "got ov={}", ov);
    }

    #[test]
    fn test_ass_multibyte_header_never_panics() {
        // Real-world Steins;Gate embedded ASS contained a multibyte Chinese/Kanji font name spanning byte 9!
        let ass = "[Script Info]\nTitle: 命运石之门\n\n[V4+ Styles]\nStyle: 黑体,20,&H00FFFFFF\nStyle: 默认黑体,20,&H00FFFFFF\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\ndialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,エル・プサイ・コングルゥ\n";
        let cues = parse_ass(ass, true);
        assert_eq!(cues.len(), 1);
        assert_eq!(cues[0].text, "エル・プサイ・コングルゥ");
    }

    #[test]
    fn test_eyecatch_split_scales_for_anime_and_live_action() {
        // 50-minute live action (3000s) with a 28s mid-episode break at 1420s..1448s (well past the old hardcoded 930s limit!)
        let cues = vec![
            SubtitleCue { start: 10.0, end: 15.0, text: "a".into() },
            SubtitleCue { start: 700.0, end: 705.0, text: "b".into() },
            SubtitleCue { start: 1415.0, end: 1420.0, text: "c".into() },
            SubtitleCue { start: 1448.0, end: 1453.0, text: "d".into() },
            SubtitleCue { start: 2990.0, end: 3000.0, text: "e".into() },
        ];
        let sp = find_eyecatch_split_time(&cues);
        assert!((sp - 1434.0).abs() < 0.1, "Expected 50m break-cut midpoint ~1434s, got {}", sp);
    }

    mod prop_tests {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn prop_subtitle_parsers_never_panic_and_emit_valid_timestamps(
                input in "\\PC{0,600}",
                vtt_mode in any::<bool>(),
                ass_keep_all in any::<bool>(),
            ) {
                let srt_cues = parse_srt_or_vtt(&input, vtt_mode);
                for c in &srt_cues {
                    prop_assert!(c.start.is_finite() && c.end.is_finite());
                    prop_assert!(c.start >= 0.0 && c.end >= c.start);
                }
                let ass_cues = parse_ass(&input, ass_keep_all);
                for c in &ass_cues {
                    prop_assert!(c.start.is_finite() && c.end.is_finite());
                    prop_assert!(c.start >= 0.0 && c.end >= c.start);
                }
                let _ = strip_html_tags(&input);
                let _ = strip_ass_overrides(&input);
            }
        }
    }
}
