use std::fs;
use std::path::Path;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct SubtitleCue {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

pub fn is_subtitle_file(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(ext.to_ascii_lowercase().as_str(), "srt" | "vtt" | "ass" | "ssa")
}

fn parse_timestamp(raw: &str) -> Option<f64> {
    let s = raw.trim().replace(',', ".");
    let parts: Vec<&str> = s.split(':').collect();
    match parts.len() {
        3 => {
            let h: f64 = parts[0].trim().parse().ok()?;
            let m: f64 = parts[1].trim().parse().ok()?;
            let sec: f64 = parts[2].trim().parse().ok()?;
            Some(h * 3600.0 + m * 60.0 + sec)
        }
        2 => {
            let m: f64 = parts[0].trim().parse().ok()?;
            let sec: f64 = parts[1].trim().parse().ok()?;
            Some(m * 60.0 + sec)
        }
        _ => None,
    }
}

fn is_invisible_bidi(ch: char) -> bool {
    matches!(
        ch,
        '\u{200E}' | '\u{200F}' | '\u{FEFF}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
    )
}

fn strip_html_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag && !is_invisible_bidi(ch) => out.push(ch),
            _ => {}
        }
    }
    out
}

fn strip_ass_overrides(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_brace = false;
    for ch in s.chars() {
        match ch {
            '{' => in_brace = true,
            '}' => in_brace = false,
            _ if !in_brace && !is_invisible_bidi(ch) => out.push(ch),
            _ => {}
        }
    }
    out.replace("\\N", "\n")
        .replace("\\n", "\n")
        .replace("\\h", " ")
        .trim()
        .to_string()
}

fn parse_srt_or_vtt(content: &str) -> Vec<SubtitleCue> {
    let normalized = content
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let mut cues = Vec::new();

    for block in normalized.split("\n\n") {
        let lines: Vec<&str> = block
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect();
        if lines.is_empty() {
            continue;
        }
        // Find the line containing "-->"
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
        let text = lines[arrow_idx + 1..]
            .iter()
            .map(|l| strip_html_tags(l))
            .collect::<Vec<_>>()
            .join("\n")
            .trim()
            .to_string();
        if !text.is_empty() {
            cues.push(SubtitleCue { start, end, text });
        }
    }

    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    dedupe_rolling_captions(cues)
}

/// Cleans YouTube auto-generated rolling WebVTT cues where consecutive cues repeat the previous
/// line as a 2-line window (e.g. "A" -> "A\nB" -> "B\nC") or emit 10ms duplicate micro-cues.
fn dedupe_rolling_captions(raw: Vec<SubtitleCue>) -> Vec<SubtitleCue> {
    let mut out: Vec<SubtitleCue> = Vec::with_capacity(raw.len());
    let mut prev_line = String::new();

    for cue in raw {
        let mut kept_lines: Vec<String> = Vec::new();
        for line in cue.text.lines() {
            let t = line.trim();
            if t.is_empty() {
                continue;
            }
            if t == prev_line {
                continue;
            }
            kept_lines.push(t.to_string());
        }
        let cleaned = kept_lines.join(" ").trim().to_string();
        if cleaned.is_empty() {
            if let Some(last) = out.last_mut() {
                if cue.end > last.end {
                    last.end = cue.end;
                }
            }
            continue;
        }
        if let Some(last_kept) = kept_lines.last() {
            prev_line = last_kept.clone();
        }
        // Skip ultra-short duplicate/prefix flashes (<0.08s) when identical to previous cue
        if let Some(last) = out.last_mut() {
            if last.text == cleaned {
                if cue.end > last.end {
                    last.end = cue.end;
                }
                continue;
            }
            if cleaned.starts_with(&last.text) && (cue.start - last.start).abs() < 0.25 {
                last.text = cleaned;
                if cue.end > last.end {
                    last.end = cue.end;
                }
                continue;
            }
        }
        out.push(SubtitleCue {
            start: cue.start,
            end: cue.end,
            text: cleaned,
        });
    }
    out
}

fn parse_ass(content: &str) -> Vec<SubtitleCue> {
    let mut cues = Vec::new();
    let normalized = content.trim_start_matches('\u{feff}');
    for line in normalized.lines() {
        let trimmed = line.trim();
        let Some(rest) = trimmed.strip_prefix("Dialogue:") else {
            continue;
        };
        // Standard ASS Dialogue has 10 comma-separated fields; text is field 9+
        let mut fields = rest.splitn(10, ',');
        let _layer = fields.next();
        let start_s = fields.next().unwrap_or("");
        let end_s = fields.next().unwrap_or("");
        let _style = fields.next();
        let _name = fields.next();
        let _ml = fields.next();
        let _mr = fields.next();
        let _mv = fields.next();
        let _effect = fields.next();
        let text_raw = fields.next().unwrap_or("");

        let (Some(start), Some(end)) = (parse_timestamp(start_s), parse_timestamp(end_s)) else {
            continue;
        };
        let text = strip_ass_overrides(text_raw);
        if !text.is_empty() {
            cues.push(SubtitleCue { start, end, text });
        }
    }
    cues.sort_by(|a, b| a.start.total_cmp(&b.start));
    cues
}

pub fn load_subtitles(path: &Path) -> Result<Vec<SubtitleCue>, String> {
    let raw = fs::read_to_string(path)
        .map_err(|e| format!("Failed reading subtitle file: {}", e))?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let cues = if ext == "ass" || ext == "ssa" {
        parse_ass(&raw)
    } else {
        parse_srt_or_vtt(&raw)
    };
    Ok(normalize_japanese_cues(cues))
}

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

/// Detects whether a subtitle track is already well-formed (human-composed anime/YT subs with
/// natural punctuation and reasonable cue lengths). When true, we stay out of the way and never
/// slice genuine sentences.
fn is_well_formed_track(cues: &[SubtitleCue]) -> bool {
    if cues.is_empty() {
        return true;
    }
    let mut lengths: Vec<usize> = cues.iter().map(|c| c.text.chars().count()).collect();
    lengths.sort_unstable();
    let median = lengths[lengths.len() / 2];
    let within_52 = lengths.iter().filter(|&&l| l <= 52).count();
    let punct_count = cues
        .iter()
        .filter(|c| c.text.chars().any(|ch| matches!(ch, '。' | '、' | '！' | '？' | '」')))
        .count();
    let has_good_lengths = median <= 38 && (within_52 * 100 / cues.len()) >= 88;
    let has_punctuation = (punct_count * 100 / cues.len()) >= 25;
    has_good_lengths && has_punctuation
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
    // Never glue cues across long durations (> 5.5s combined)
    if (next.end - cur.start) > 5.5 {
        return false;
    }
    let cur_last = cur_t.chars().last().unwrap();
    let next_first = next_t.chars().next().unwrap();

    // 1. Mid-word fracture (e.g. 関 + 係, 帰 + ってきた, パレット + ナイフ)
    let mid_word = is_jp_continuation_start(next_t)
        || (is_kanji_char(cur_last) && (is_kanji_char(next_first) || is_kana_char(next_first)))
        || (is_kana_char(cur_last) && is_kana_char(next_first) && cur_last != '、');
    if mid_word && gap <= 0.45 {
        return true;
    }
    // 2. Tiny dangling tail (e.g. "です。", "ました。")
    if next_len <= 8 && gap <= 0.65 {
        return true;
    }
    false
}

/// Finds the most natural Japanese clause boundary near the middle of an overly long unpunctuated
/// block (NEVER splitting mid-word!). Prioritizes:
/// 1) Sentence terminals (`。！？`)
/// 2) Commas (`、`)
/// 3) Polite/clause endings (`ます`, `です`, `ました`, `でした`, `けど`, `から`, `ので`, `のに`)
/// 4) Natural particle boundaries (`は`, `が`, `を`, `に`, `も`, `と`, `て`, `で`) followed by kanji/katakana
fn find_natural_jp_split(chars: &[char]) -> Option<usize> {
    let total = chars.len();
    let min_side = 10usize;
    if total < min_side * 2 {
        return None;
    }
    let mid = total / 2;

    // Tier 1: Sentence terminal punctuation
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
        // Tier 1: hard sentence terminals
        if matches!(c, '。' | '！' | '？' | '!' | '?') {
            consider(i, 5);
            continue;
        }
        // Tier 2: commas or spaces
        if matches!(c, '、' | ' ' | '　') {
            consider(i, 4);
            continue;
        }
        // Tier 3: polite / clause endings (2-3 char suffixes)
        if i >= 2 {
            let tail2: String = chars[i - 2..i].iter().collect();
            if matches!(
                tail2.as_str(),
                "ます" | "です" | "した" | "けど" | "から" | "ので" | "のに" | "れば" | "たら" | "ても" | "でも"
            ) && !is_jp_continuation_start(&next.to_string())
            {
                consider(i, 3);
                continue;
            }
        }
        // Tier 4: topic/case/conjunctive particle followed by a new content word (kanji or katakana)
        if matches!(c, 'は' | 'が' | 'を' | 'に' | 'も' | 'と' | 'て' | 'で' | 'ね' | 'よ')
            && (is_kanji_char(next) || ('\u{30A0}'..='\u{30FF}').contains(&next))
        {
            consider(i, 2);
        }
    }

    best.map(|(pos, _)| pos)
}

/// Splits runaway unpunctuated blocks ONLY on natural Japanese clause boundaries (never mid-word!),
/// interpolating timestamps proportionally by character length.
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

/// Respects well-formed / human-authored subtitles (stays out of the way of genuine sentences!),
/// while tightening unpunctuated auto-captions & Whisper chunks into crisp, bounded 1–2 line blocks.
fn normalize_japanese_cues(raw: Vec<SubtitleCue>) -> Vec<SubtitleCue> {
    if raw.len() <= 1 {
        return raw;
    }
    let well_formed = is_well_formed_track(&raw);
    if well_formed {
        // Stay out of the way of genuine human-composed subtitles!
        // Only split truly extreme runaway walls (> 68 chars) on natural clause boundaries.
        let mut result: Vec<SubtitleCue> = Vec::with_capacity(raw.len());
        for c in raw {
            split_runaway_cue(c, 68, &mut result);
        }
        return result;
    }

    // Unpunctuated auto-captions or raw Whisper chunks:
    // Stitch only short mid-word fractures (capped at 36 chars), then split runaway blocks (> 36 chars)
    // at natural Japanese clause/particle boundaries.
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

// ================= AUTOMATIC AUDIO-TO-SUBTITLE TIMING SYNC =================

fn fmt_srt_time(secs: f64) -> String {
    let total_ms = (secs.max(0.0) * 1000.0).round() as u64;
    let ms = total_ms % 1000;
    let total_s = total_ms / 1000;
    let s = total_s % 60;
    let m = (total_s / 60) % 60;
    let h = total_s / 3600;
    format!("{:02}:{:02}:{:02},{:03}", h, m, s, ms)
}

fn has_jp_kana(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{3040}'..='\u{309F}').contains(&c) || ('\u{30A0}'..='\u{30FF}').contains(&c)
    })
}

fn parse_ass_time(s: &str) -> Option<f64> {
    let parts: Vec<&str> = s.trim().split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let h: f64 = parts[0].parse().ok()?;
    let m: f64 = parts[1].parse().ok()?;
    let sec: f64 = parts[2].replace(',', ".").parse().ok()?;
    Some(h * 3600.0 + m * 60.0 + sec)
}

fn strip_ass_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_brace = false;
    for ch in raw.chars() {
        match ch {
            '{' => in_brace = true,
            '}' => in_brace = false,
            _ if !in_brace => out.push(ch),
            _ => {}
        }
    }
    out.replace("\\h", " ").trim().to_string()
}

fn is_text_sub_codec(codec: &str) -> bool {
    matches!(
        codec.to_ascii_lowercase().as_str(),
        "ass" | "ssa" | "subrip" | "srt" | "webvtt" | "mov_text" | "text"
    )
}

fn write_cues_as_srt(cues: &[SubtitleCue], out_path: &Path) -> bool {
    let mut srt_out = String::with_capacity(cues.len() * 64);
    for (idx, c) in cues.iter().enumerate() {
        let ns = c.start.max(0.0);
        let ne = c.end.max(ns + 0.25);
        srt_out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            idx + 1,
            fmt_srt_time(ns),
            fmt_srt_time(ne),
            c.text
        ));
    }
    fs::write(out_path, srt_out).is_ok()
}

fn extract_jp_cues_from_ass(ass_text: &str, bilingual: bool) -> Vec<SubtitleCue> {
    let mut cues: Vec<SubtitleCue> = Vec::new();
    for line in ass_text.lines() {
        let Some(rest) = line.strip_prefix("Dialogue:") else {
            continue;
        };
        // ASS Dialogue fields: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text (10 fields, 9 commas)
        let mut iter = rest.splitn(10, ',');
        let _layer = iter.next();
        let Some(st_s) = iter.next() else { continue };
        let Some(en_s) = iter.next() else { continue };
        let style = iter.next().unwrap_or("").trim().to_ascii_lowercase();
        let _name = iter.next();
        let _ml = iter.next();
        let _mr = iter.next();
        let _mv = iter.next();
        let _eff = iter.next();
        let Some(raw_text) = iter.next() else { continue };

        // Skip credits/disclaimers/staff/karaoke/sign styles
        if style.contains("mianze")
            || style.contains("staff")
            || style.contains("credit")
            || style.contains("disclaimer")
            || style.contains("logo")
            || style.contains("note")
            || style.contains("screen")
            || style.contains("sign")
            || style.contains("title")
        {
            continue;
        }
        // Skip positioned/drawing vector lines (\pos, \move, \p1)
        if raw_text.contains("\\p1") || raw_text.contains("\\pos(") || raw_text.contains("\\move(") {
            continue;
        }

        let Some(start) = parse_ass_time(st_s) else { continue };
        let Some(end) = parse_ass_time(en_s) else { continue };
        if end <= start + 0.05 {
            continue;
        }

        // Split on ASS explicit line breaks (\N or \n)
        let normalized = raw_text.replace("\\N", "\n").replace("\\n", "\n");
        let segments: Vec<String> = normalized
            .split('\n')
            .map(strip_ass_tags)
            .map(|s| s.replace('\u{3000}', " ").trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if segments.is_empty() {
            continue;
        }

        let text = if bilingual {
            // Keep ONLY Japanese lines (lines containing Hiragana/Katakana)
            let jp_parts: Vec<&str> = segments
                .iter()
                .map(|s| s.as_str())
                .filter(|s| has_jp_kana(s))
                .collect();
            if jp_parts.is_empty() {
                continue;
            }
            jp_parts.join(" ")
        } else {
            let joined = segments.join(" ");
            if !has_jp_kana(&joined) && !joined.chars().any(|c| ('\u{4E00}'..='\u{9FFF}').contains(&c)) {
                continue;
            }
            joined
        };

        // Deduplicate identical overlapping lines (common in ASS shadow/border layers)
        if let Some(last) = cues.last_mut() {
            if last.text == text && (last.start - start).abs() < 0.25 {
                if end > last.end {
                    last.end = end;
                }
                continue;
            }
        }
        cues.push(SubtitleCue { start, end, text });
    }
    cues.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    cues
}

/// Ensures multi-audio MKV/MP4 files ALWAYS default to Japanese audio (track 0) so browsers never play
/// English/foreign dubs! Uses zero-reencode stream copy (`-c copy`), writing to a temp file and replacing
/// atomically so aria2c's hardlinked seeding copy in `data/seeder/downloads/` remains 100% untouched.
pub fn ensure_japanese_default_audio(media_path: &Path) -> bool {
    if !media_path.is_file() {
        return false;
    }
    let ext = media_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "mkv" | "mp4" | "m4v" | "webm" | "mov") {
        return false;
    }
    let probe = std::process::Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "a",
            "-show_entries",
            "stream=index:stream_tags=language,title",
            "-of",
            "json",
            &media_path.to_string_lossy(),
        ])
        .output();
    let Ok(probe) = probe else { return false };
    if !probe.status.success() {
        return false;
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&probe.stdout) else {
        return false;
    };
    let Some(streams) = val.get("streams").and_then(|v| v.as_array()) else {
        return false;
    };
    if streams.len() <= 1 {
        return false;
    }

    let is_jp = |st: &serde_json::Value| -> bool {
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
        matches!(lang.as_str(), "jpn" | "ja" | "jp")
            || title.contains("japanese")
            || title.contains("日本語")
    };
    let is_ad = |st: &serde_json::Value| -> bool {
        let title = st
            .pointer("/tags/title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        title.contains("description") || title.contains("commentary")
    };

    // Already Japanese (and not audio description) as Track 0 -> nothing to do!
    if is_jp(&streams[0]) && !is_ad(&streams[0]) {
        return false;
    }

    // Pick best Japanese audio stream (preferring standard Japanese over Audio Description / Commentary)
    let best_jp_pos = streams
        .iter()
        .enumerate()
        .filter(|(_, st)| is_jp(st))
        .min_by_key(|(pos, st)| (if is_ad(st) { 1usize } else { 0usize }, *pos))
        .map(|(pos, _)| pos);
    let Some(jp_pos) = best_jp_pos else {
        return false;
    };

    let tmp_path = media_path.with_extension(format!("jp_tmp.{}", ext));
    let audio_map = format!("0:a:{}", jp_pos);
    let status = std::process::Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-y",
            "-i",
            &media_path.to_string_lossy(),
            "-map",
            "0:v:0",
            "-map",
            &audio_map,
            "-c",
            "copy",
            "-disposition:a:0",
            "default",
            &tmp_path.to_string_lossy(),
        ])
        .status();

    match status {
        Ok(s) if s.success() && tmp_path.metadata().map(|m| m.len() > 100_000).unwrap_or(false) => {
            if fs::rename(&tmp_path, media_path).is_ok() {
                true
            } else {
                let _ = fs::remove_file(&tmp_path);
                false
            }
        }
        _ => {
            let _ = fs::remove_file(&tmp_path);
            false
        }
    }
}

/// Tier 1 General Subtitle Extractor:
/// Probes `media_path` (MKV/MP4) with `ffprobe` for embedded Japanese or bilingual (`chs&jpn`, `eng&jpn`, etc.)
/// text subtitle streams. When found, extracts a clean Japanese `.srt` that is 100% frame-accurate to the video!
pub fn extract_embedded_jp_subtitles(media_path: &Path, out_srt_path: &Path) -> bool {
    if !media_path.is_file() {
        return false;
    }
    let probe = std::process::Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "s",
            "-show_entries",
            "stream=index,codec_name:stream_tags=language,title",
            "-of",
            "json",
            &media_path.to_string_lossy(),
        ])
        .output();
    let Ok(probe) = probe else { return false };
    if !probe.status.success() {
        return false;
    }
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&probe.stdout) else {
        return false;
    };
    let Some(streams) = val.get("streams").and_then(|v| v.as_array()) else {
        return false;
    };

    // Rank subtitle streams: pure Japanese (100) > bilingual with Japanese (60)
    let mut candidates: Vec<(i32, usize, bool)> = Vec::new();
    for (sub_pos, st) in streams.iter().enumerate() {
        let codec = st.get("codec_name").and_then(|v| v.as_str()).unwrap_or("");
        if !is_text_sub_codec(codec) {
            continue;
        }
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

        let is_pure_jp = matches!(lang.as_str(), "jpn" | "ja" | "jp")
            && !title.contains('&')
            && !title.contains("chs")
            && !title.contains("cht")
            && !title.contains("eng");
        let is_bilingual_jp = title.contains("jpn")
            || title.contains("japanese")
            || title.contains("日")
            || (matches!(lang.as_str(), "jpn" | "ja" | "jp") && !is_pure_jp);

        if is_pure_jp {
            // Prefer dialogue over signs/songs tracks
            let penalty = if title.contains("sign") || title.contains("song") { 40 } else { 0 };
            candidates.push((100 - penalty, sub_pos, false));
        } else if is_bilingual_jp {
            // Prefer chs&jpn over cht&jpn slightly as tie-breaker
            let bonus = if title.contains("chs") || title.contains("eng") { 5 } else { 0 };
            candidates.push((60 + bonus, sub_pos, true));
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0));

    for (_, sub_pos, bilingual) in candidates {
        let map_arg = format!("0:s:{}", sub_pos);
        let ext_out = std::process::Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-i",
                &media_path.to_string_lossy(),
                "-map",
                &map_arg,
                "-f",
                "ass",
                "pipe:1",
            ])
            .output();
        let Ok(ext_out) = ext_out else { continue };
        if !ext_out.status.success() || ext_out.stdout.is_empty() {
            continue;
        }
        let ass_str = String::from_utf8_lossy(&ext_out.stdout);
        let cues = extract_jp_cues_from_ass(&ass_str, bilingual);
        let jp_kana_count = cues.iter().filter(|c| has_jp_kana(&c.text)).count();
        // Validate it's genuinely a full Japanese dialogue track (at least 35 kana cues)
        if jp_kana_count >= 35 && write_cues_as_srt(&cues, out_srt_path) {
            return true;
        }
    }
    false
}

/// Extract dialogue timing cues from ANY embedded text subtitle track (e.g. English) as a frame-accurate
/// reference timeline to align external Kitsunekko JP subtitles with ±100ms precision!
fn extract_reference_sub_timings(media_path: &Path) -> Option<Vec<(f64, f64)>> {
    let probe = std::process::Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            "s",
            "-show_entries",
            "stream=index,codec_name:stream_tags=title",
            "-of",
            "json",
            &media_path.to_string_lossy(),
        ])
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
        if !is_text_sub_codec(codec) || title.contains("sign") || title.contains("song") {
            continue;
        }
        let map_arg = format!("0:s:{}", sub_pos);
        let out = std::process::Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-i",
                &media_path.to_string_lossy(),
                "-map",
                &map_arg,
                "-f",
                "ass",
                "pipe:1",
            ])
            .output()
            .ok()?;
        if !out.status.success() {
            continue;
        }
        let ass_str = String::from_utf8_lossy(&out.stdout);
        let mut times = Vec::new();
        for line in ass_str.lines() {
            let Some(rest) = line.strip_prefix("Dialogue:") else { continue };
            let mut it = rest.splitn(10, ',');
            let _ = it.next();
            let (Some(s), Some(e)) = (it.next(), it.next()) else { continue };
            if let (Some(st_t), Some(en_t)) = (parse_ass_time(s), parse_ass_time(e)) {
                if en_t > st_t + 0.1 && en_t - st_t < 15.0 {
                    times.push((st_t, en_t));
                }
            }
        }
        if times.len() >= 40 {
            return Some(times);
        }
    }
    None
}

/// Pure-Rust + ffmpeg automatic subtitle timing sync.
/// First attempts dialogue-to-dialogue cross-correlation against any embedded text subtitle track
/// (immune to anime BGM/music!), falling back to 8kHz audio speech-activity cross-correlation.
/// Shifts timestamps in-place when a confident offset (|delta| >= 0.35s) is detected.
pub fn auto_sync_subtitles_to_media(media_path: &Path, sub_path: &Path) -> Option<f64> {
    if !media_path.is_file() || !sub_path.is_file() {
        return None;
    }
    let cues = load_subtitles(sub_path).ok()?;
    if cues.len() < 8 {
        return None;
    }

    // Sub-Tier A: Cross-correlate against embedded reference subtitle timings (e.g. English track in MKV)
    if let Some(ref_times) = extract_reference_sub_timings(media_path) {
        let max_t = ref_times
            .iter()
            .map(|(_, e)| *e)
            .fold(0.0f64, f64::max)
            .min(1800.0);
        let n_bins = ((max_t * 10.0).ceil() as usize).max(600);
        let mut ref_act = vec![-0.25f32; n_bins];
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
        let mut sub_act = vec![0.0f32; n_bins];
        let mut active_bins = 0usize;
        for c in &cues {
            if c.start >= max_t {
                break;
            }
            let sb = ((c.start.max(0.0)) * 10.0).floor() as usize;
            let eb = ((c.end.min(max_t)) * 10.0).ceil() as usize;
            for b in sb.min(n_bins)..eb.min(n_bins) {
                if sub_act[b] == 0.0 {
                    sub_act[b] = 1.0;
                    active_bins += 1;
                }
            }
        }
        if active_bins >= 40 {
            let max_lag: isize = 300; // [-30s, +30s]
            let score_at = |lag: isize| -> f32 {
                let mut acc = 0.0f32;
                for (i, &sa) in sub_act.iter().enumerate() {
                    if sa == 0.0 {
                        continue;
                    }
                    let j = i as isize + lag;
                    if j >= 0 && (j as usize) < n_bins {
                        acc += ref_act[j as usize];
                    }
                }
                acc
            };
            let zero_score = score_at(0);
            let mut best_lag: isize = 0;
            let mut best_score = zero_score;
            for lag in -max_lag..=max_lag {
                let sc = score_at(lag);
                if sc > best_score {
                    best_score = sc;
                    best_lag = lag;
                }
            }
            let delta = best_lag as f64 * 0.1;
            if delta.abs() < 0.35 || best_score < zero_score + (active_bins as f32 * 0.05) {
                return Some(0.0);
            }
            let shifted: Vec<SubtitleCue> = cues
                .iter()
                .map(|c| SubtitleCue {
                    start: (c.start + delta).max(0.0),
                    end: (c.end + delta).max((c.start + delta).max(0.0) + 0.25),
                    text: c.text.clone(),
                })
                .collect();
            let out_path = if sub_path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("srt"))
                .unwrap_or(false)
            {
                sub_path.to_path_buf()
            } else {
                sub_path.with_extension("srt")
            };
            return if write_cues_as_srt(&shifted, &out_path) {
                Some(delta)
            } else {
                None
            };
        }
    }

    // Sub-Tier B: Decode first 600s (10 min) of voice-band audio (300Hz-3000Hz) at 8kHz mono s16le via ffmpeg
    // Bandpass filtering suppresses anime bass BGM & cymbals so speech-activity correlation locks onto real dialogue!
    let out = std::process::Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-i",
            &media_path.to_string_lossy(),
            "-t",
            "600",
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
        .output()
        .ok()?;
    if !out.status.success() || out.stdout.len() < 16000 {
        return None;
    }

    // 100ms hop = 800 samples = 1600 bytes per bin
    let samples_per_bin = 800usize;
    let bytes_per_bin = samples_per_bin * 2;
    let n_bins = out.stdout.len() / bytes_per_bin;
    if n_bins < 300 {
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
        energies.push((sum_sq / samples_per_bin as f64).sqrt());
    }

    // Adaptive speech-activity threshold (45th percentile + 0.18 * (85th - 45th))
    let mut sorted = energies.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p45 = sorted[(n_bins * 45) / 100];
    let p85 = sorted[(n_bins * 85) / 100];
    let thresh = p45 + (p85 - p45) * 0.22;
    if thresh <= 1.0 {
        return None;
    }

    // Normalize audio activity vector to [-1.0, +1.0] (zero-meanish so silence penalizes false matches)
    let audio_act: Vec<f32> = energies
        .iter()
        .map(|&e| if e >= thresh { 1.0 } else { -0.45 })
        .collect();

    // Build subtitle dialogue presence vector (only cues within the analyzed 600s window)
    let mut sub_act = vec![0.0f32; n_bins];
    let mut active_bins = 0usize;
    for c in &cues {
        if c.start >= 600.0 {
            break;
        }
        let s_bin = ((c.start.max(0.0)) * 10.0).floor() as usize;
        let e_bin = ((c.end.min(600.0)) * 10.0).ceil() as usize;
        for bin in s_bin.min(n_bins)..e_bin.min(n_bins) {
            if sub_act[bin] == 0.0 {
                sub_act[bin] = 1.0;
                active_bins += 1;
            }
        }
    }
    if active_bins < 40 {
        return None;
    }

    // Cross-correlate lag in [-250..=250] bins (-25.0s to +25.0s in 0.1s steps)
    // Positive lag = subtitles need to be shifted LATER (+delta) to align with audio
    let max_lag: isize = 250;
    let score_at = |lag: isize| -> f32 {
        let mut acc = 0.0f32;
        for (i, &sa) in sub_act.iter().enumerate() {
            if sa == 0.0 {
                continue;
            }
            let j = i as isize + lag;
            if j >= 0 && (j as usize) < n_bins {
                acc += audio_act[j as usize];
            }
        }
        acc
    };

    let zero_score = score_at(0);
    let mut best_lag: isize = 0;
    let mut best_score: f32 = zero_score;
    for lag in -max_lag..=max_lag {
        let sc = score_at(lag);
        if sc > best_score {
            best_score = sc;
            best_lag = lag;
        }
    }

    let delta_secs = best_lag as f64 * 0.1;
    // Require meaningful offset (>= 0.35s) AND clear confidence improvement over 0-lag
    if delta_secs.abs() < 0.35 || best_score < zero_score + (active_bins as f32 * 0.06) {
        return Some(0.0);
    }

    // Rewrite cleanly shifted .srt
    let mut srt_out = String::with_capacity(cues.len() * 64);
    for (idx, c) in cues.iter().enumerate() {
        let ns = (c.start + delta_secs).max(0.0);
        let ne = (c.end + delta_secs).max(ns + 0.25);
        srt_out.push_str(&format!(
            "{}\n{} --> {}\n{}\n\n",
            idx + 1,
            fmt_srt_time(ns),
            fmt_srt_time(ne),
            c.text
        ));
    }
    let out_path = if sub_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("srt"))
        .unwrap_or(false)
    {
        sub_path.to_path_buf()
    } else {
        sub_path.with_extension("srt")
    };
    if fs::write(&out_path, srt_out).is_ok() {
        Some(delta_secs)
    } else {
        None
    }
}
