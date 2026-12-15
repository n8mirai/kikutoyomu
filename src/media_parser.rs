//! Unified Anitomy-grade lexical tokenizer and media classifier for Sango.
//!
//! Replaces all ad-hoc filename / torrent / series / season / episode heuristics across
//! `seeder.rs`, `library.rs`, `kitsunekko.rs`, and `server.rs` with a single deterministic,
//! transparent parser that exposes every classified token to the Liquid Glass Inspector UI.

use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    #[default]
    Episode,
    Special,
    Ova,
    Movie,
    CreditlessOpEd,
    Extra,
    AudioTrack,
    Subtitle,
    Cover,
    Archive,
    Other,
}

impl MediaKind {
    pub fn is_special_season(self) -> bool {
        matches!(
            self,
            MediaKind::Special
                | MediaKind::Ova
                | MediaKind::Movie
                | MediaKind::CreditlessOpEd
                | MediaKind::Extra
        )
    }

    pub fn skip_by_default(self) -> bool {
        matches!(self, MediaKind::CreditlessOpEd | MediaKind::Extra)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TokenKind {
    ReleaseGroup,
    Title,
    AltTitle,
    Season,
    SeasonRange,
    Part,
    Episode,
    EpisodeRange,
    EpisodeTitle,
    Version,
    SpecialTag,
    Resolution,
    VideoCodec,
    AudioCodec,
    AudioLang,
    SubtitleTag,
    Source,
    Year,
    Checksum,
    Container,
    Delimiter,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaToken {
    pub text: String,
    pub kind: TokenKind,
    pub enclosed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ParsedMediaName {
    pub raw_input: String,
    pub media_kind: MediaKind,
    pub is_video: bool,
    pub is_audio_only: bool,
    pub is_subtitle: bool,
    pub is_archive: bool,
    pub extension: String,
    pub release_group: Option<String>,
    pub title: String,
    pub alt_titles: Vec<String>,
    pub episode_title: Option<String>,
    pub season: Option<u32>,
    pub season_range: Option<(u32, u32)>,
    pub part: Option<u32>,
    pub episode: Option<u32>,
    pub episode_end: Option<u32>,
    pub episode_half: bool,
    pub version: Option<u32>,
    pub year: Option<u32>,
    pub resolution: Option<String>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub source: Option<String>,
    pub checksum: Option<String>,
    pub dual_audio: bool,
    pub sub_lang_hint: Option<String>,
    pub skip_by_default: bool,
    pub canonical_slug: String,
    pub tokens: Vec<MediaToken>,
}

impl ParsedMediaName {
    /// Effective season number for library grouping:
    /// `0` for specials/OVAs/movies/extras, otherwise explicit `season` or `1`.
    pub fn effective_season(&self) -> u32 {
        if self.media_kind.is_special_season() {
            0
        } else {
            self.season.unwrap_or(1)
        }
    }

    /// Deterministic, stable episode ID that NEVER shifts when other seasons gain episodes:
    /// - Season 1 regular: `ep-01` (or `ep-12p5` for half-episode `12.5`) — 100% legacy compatible!
    /// - Season 2+ regular: `s02e01` (or `s02e12p5`)
    /// - Specials / OVAs / Movies / Extras: `ova-01`, `mv-01`, `sp-01`, `op-01`, `ex-<hash>`
    pub fn stable_episode_id(&self, fallback_name: &str) -> String {
        let half_sfx = if self.episode_half { "p5" } else { "" };
        match self.media_kind {
            MediaKind::Episode | MediaKind::AudioTrack => {
                let s = self.season.unwrap_or(1);
                if let Some(ep) = self.episode {
                    if s <= 1 {
                        format!("ep-{:02}{}", ep, half_sfx)
                    } else {
                        format!("s{:02}e{:02}{}", s, ep, half_sfx)
                    }
                } else {
                    format!("file-{}", deterministic_slug(fallback_name))
                }
            }
            MediaKind::Movie => match self.episode {
                Some(n) => format!("mv-{:02}", n),
                None => format!("mv-{}", short_hash8(fallback_name)),
            },
            MediaKind::Ova => match self.episode {
                Some(n) => format!("ova-{:02}", n),
                None => format!("ova-{}", short_hash8(fallback_name)),
            },
            MediaKind::Special => match self.episode {
                Some(n) => format!("sp-{:02}", n),
                None => format!("sp-{}", short_hash8(fallback_name)),
            },
            MediaKind::CreditlessOpEd => format!("op-{}", short_hash8(fallback_name)),
            MediaKind::Extra => format!("ex-{}", short_hash8(fallback_name)),
            _ => format!("file-{}", short_hash8(fallback_name)),
        }
    }
}

// ================= FORMAT MATRIX (SINGLE SOURCE OF TRUTH) =================

pub fn is_temp_media_filename(name: &str) -> bool {
    let low = name.to_ascii_lowercase();
    low.contains(".whisper_tmp.")
        || low.contains(".jp_tmp.")
        || low.contains(".aac_fixed.")
        || low.contains(".prep_tmp.")
        || low.ends_with(".aria2")
        || low.ends_with(".part")
        || low.ends_with(".tmp")
}

pub fn is_video_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mkv"
            | "mp4"
            | "m4v"
            | "webm"
            | "mov"
            | "avi"
            | "ts"
            | "m2ts"
            | "mts"
            | "flv"
            | "wmv"
            | "mpg"
            | "mpeg"
            | "ogm"
            | "ogv"
            | "3gp"
            | "rmvb"
            | "vob"
            | "divx"
    )
}

pub fn is_audio_only_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp3"
            | "m4a"
            | "aac"
            | "opus"
            | "ogg"
            | "flac"
            | "wav"
            | "wma"
            | "aiff"
            | "aif"
            | "alac"
            | "mka"
            | "caf"
            | "ac3"
            | "eac3"
            | "dts"
            | "amr"
            | "mp2"
    )
}

pub fn is_subtitle_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "srt" | "vtt" | "ass" | "ssa" | "ttml" | "dfxp" | "sbv" | "lrc"
    )
}

pub fn is_archive_ext(ext: &str) -> bool {
    matches!(ext.to_ascii_lowercase().as_str(), "zip" | "7z" | "rar")
}

pub fn is_cover_ext(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "jpg" | "jpeg" | "png" | "webp" | "svg" | "avif"
    )
}

pub fn is_temp_or_incomplete_path(path: &Path) -> bool {
    path.file_name()
        .and_then(|s| s.to_str())
        .map(|name| is_temp_media_filename(name) || name.starts_with('.'))
        .unwrap_or(false)
}

pub fn is_playable_media_path(path: &Path) -> bool {
    if is_temp_or_incomplete_path(path) {
        return false;
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    is_video_ext(ext) || is_audio_only_ext(ext)
}

pub fn is_media_path(path: &Path) -> bool {
    is_playable_media_path(path)
}

pub fn is_video_path(path: &Path) -> bool {
    if is_temp_or_incomplete_path(path) {
        return false;
    }
    path.extension()
        .and_then(|e| e.to_str())
        .map(is_video_ext)
        .unwrap_or(false)
}

pub fn is_archive_path(path: &Path) -> bool {
    if is_temp_or_incomplete_path(path) {
        return false;
    }
    path.extension()
        .and_then(|e| e.to_str())
        .map(is_archive_ext)
        .unwrap_or(false)
}

pub fn is_subtitle_path(path: &Path) -> bool {
    if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
        if is_temp_media_filename(name) || name.starts_with('.') {
            return false;
        }
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    is_subtitle_ext(ext)
}

pub fn is_cover_path(path: &Path) -> bool {
    let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
        return false;
    };
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let stem_low = stem.to_ascii_lowercase();
    matches!(
        stem_low.as_str(),
        "cover" | "folder" | "poster" | "thumb" | "thumbnail" | "fanart" | "banner" | "backdrop"
    ) && is_cover_ext(ext)
}

pub fn is_cataloguable_path(path: &Path) -> bool {
    if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
        if is_temp_media_filename(name) || name.starts_with('.') {
            return false;
        }
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    is_video_ext(ext) || is_audio_only_ext(ext) || is_subtitle_ext(ext) || is_archive_ext(ext)
}

/// Containers that modern browsers cannot stream directly and should be transmuxed/transcoded in Stage 7.
pub fn needs_container_transmux(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "avi"
            | "ts"
            | "m2ts"
            | "mts"
            | "flv"
            | "wmv"
            | "mpg"
            | "mpeg"
            | "ogm"
            | "3gp"
            | "rmvb"
            | "vob"
            | "divx"
            | "wma"
            | "aiff"
            | "aif"
            | "mka"
            | "caf"
            | "ac3"
            | "eac3"
            | "dts"
    )
}

// ================= SLUG & HASH UTILITIES =================

pub fn short_hash8(s: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{:08x}", (h & 0xffff_ffff) as u32)
}

/// Deterministic ASCII slug. Unlike legacy `slugify`, pure Japanese/non-ASCII titles
/// NEVER collapse to a timestamp (`anime-<unix_secs>`): they get a stable `jp-<hash8>`.
pub fn deterministic_slug(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    let has_non_ascii = raw.chars().any(|c| !c.is_ascii() && c.is_alphanumeric());
    // If pure Japanese or if non-ASCII title only leaked a single digit/short ASCII fragment (e.g. "鬼滅の刃 2期" -> "2"),
    // use a deterministic Japanese hash instead of colliding on "2" or "re"!
    if trimmed.is_empty()
        || (has_non_ascii
            && (trimmed.chars().all(|c| c.is_ascii_digit() || c == '-')
                || trimmed.len() <= 2))
    {
        format!("jp-{}", short_hash8(raw.trim()))
    } else if trimmed.len() > 64 {
        trimmed[..64].trim_end_matches('-').to_string()
    } else {
        trimmed
    }
}

/// Normalizes fullwidth ASCII digits/letters/punctuation (`０-９`, `Ａ-Ｚ`, `ａ-ｚ`, `　`, `－`) to ASCII.
pub fn normalize_fullwidth(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\u{FF10}'..='\u{FF19}' => out.push(((ch as u32 - 0xFF10) as u8 + b'0') as char),
            '\u{FF21}'..='\u{FF3A}' => out.push(((ch as u32 - 0xFF21) as u8 + b'A') as char),
            '\u{FF41}'..='\u{FF5A}' => out.push(((ch as u32 - 0xFF41) as u8 + b'a') as char),
            '\u{3000}' => out.push(' '),
            '\u{FF0D}' | '–' | '—' | '−' => out.push('-'),
            '\u{FF0E}' => out.push('.'),
            '\u{FF3F}' => out.push('_'),
            '\u{FF1A}' => out.push(':'),
            '\u{FF0B}' => out.push('+'),
            _ => out.push(ch),
        }
    }
    out
}

/// Parses simple Japanese Kanji numerals (1..999), e.g., 一=1, 十=10, 十二=12, 二十四=24, 百五=105.
pub fn parse_kanji_number(s: &str) -> Option<u32> {
    if s.is_empty() {
        return None;
    }
    if let Ok(n) = s.parse::<u32>() {
        return Some(n);
    }
    let digit = |c: char| -> Option<u32> {
        match c {
            '〇' | '零' => Some(0),
            '一' | '壱' => Some(1),
            '二' | '弐' => Some(2),
            '三' | '参' => Some(3),
            '四' => Some(4),
            '五' => Some(5),
            '六' => Some(6),
            '七' => Some(7),
            '八' => Some(8),
            '九' => Some(9),
            _ => None,
        }
    };
    let mut total: u32 = 0;
    let mut cur: u32 = 0;
    let mut any = false;
    for ch in s.chars() {
        if let Some(d) = digit(ch) {
            cur = cur * 10 + d;
            any = true;
        } else if ch == '十' {
            total += if cur == 0 { 10 } else { cur * 10 };
            cur = 0;
            any = true;
        } else if ch == '百' {
            total += if cur == 0 { 100 } else { cur * 100 };
            cur = 0;
            any = true;
        } else {
            return None;
        }
    }
    if any {
        Some(total + cur)
    } else {
        None
    }
}

// ================= LEXICAL ZONES & METADATA CLASSIFIERS =================

#[derive(Debug, Clone)]
struct RawZone {
    text: String,
    enclosed: bool,
    open_ch: char,
}

fn split_enclosure_zones(input: &str) -> Vec<RawZone> {
    let mut zones = Vec::new();
    let mut cur = String::new();
    let mut enclosed = false;
    let mut close_expected: Option<char> = None;
    let mut open_ch = '\0';
    let mut depth = 0usize;

    let match_close = |c: char| -> Option<char> {
        match c {
            '[' => Some(']'),
            '(' => Some(')'),
            '{' => Some('}'),
            '【' => Some('】'),
            '「' => Some('」'),
            '『' => Some('』'),
            _ => None,
        }
    };

    for ch in input.chars() {
        if !enclosed {
            if let Some(closer) = match_close(ch) {
                if !cur.trim().is_empty() {
                    zones.push(RawZone {
                        text: cur.trim().to_string(),
                        enclosed: false,
                        open_ch: '\0',
                    });
                }
                cur.clear();
                enclosed = true;
                open_ch = ch;
                close_expected = Some(closer);
                depth = 1;
            } else {
                cur.push(ch);
            }
        } else if ch == open_ch {
            depth += 1;
            cur.push(ch);
        } else if Some(ch) == close_expected {
            depth -= 1;
            if depth == 0 {
                if !cur.trim().is_empty() {
                    zones.push(RawZone {
                        text: cur.trim().to_string(),
                        enclosed: true,
                        open_ch,
                    });
                }
                cur.clear();
                enclosed = false;
                close_expected = None;
                open_ch = '\0';
            } else {
                cur.push(ch);
            }
        } else {
            cur.push(ch);
        }
    }
    if !cur.trim().is_empty() {
        zones.push(RawZone {
            text: cur.trim().to_string(),
            enclosed: false,
            open_ch: '\0',
        });
    }
    zones
}

fn is_hex_crc32(s: &str) -> bool {
    if s.len() != 8 || !s.chars().all(|c| c.is_ascii_hexdigit()) {
        return false;
    }
    // Pure 8-digit decimal could be YYYYMMDD date (e.g. 20240415); require at least one A-F or not starting with 19/20
    let has_alpha = s.chars().any(|c| c.is_ascii_alphabetic());
    has_alpha || !(s.starts_with("19") || s.starts_with("20"))
}

fn is_resolution_token(low: &str) -> bool {
    if matches!(
        low,
        "2160p"
            | "1440p"
            | "1080p"
            | "1080i"
            | "720p"
            | "576p"
            | "480p"
            | "360p"
            | "4k"
            | "uhd"
            | "fhd"
            | "hd"
            | "sd"
    ) {
        return true;
    }
    if let Some((w, h)) = low.split_once('x').or_else(|| low.split_once('×')) {
        if let (Ok(wn), Ok(hn)) = (w.parse::<u32>(), h.parse::<u32>()) {
            if (320..=7680).contains(&wn) && (240..=4320).contains(&hn) {
                return true;
            }
        }
    }
    false
}

fn is_video_codec_token(low: &str) -> bool {
    matches!(
        low,
        "x264"
            | "x265"
            | "h264"
            | "h.264"
            | "h265"
            | "h.265"
            | "hevc"
            | "avc"
            | "av1"
            | "vp9"
            | "vp8"
            | "xvid"
            | "divx"
            | "mpeg2"
            | "mpeg4"
            | "10bit"
            | "10-bit"
            | "10bits"
            | "8bit"
            | "8-bit"
            | "hi10p"
            | "hi10"
            | "hi444pp"
            | "hdr"
            | "hdr10"
            | "hdr10+"
            | "dv"
            | "dovi"
            | "sdr"
            | "60fps"
            | "24fps"
            | "30fps"
            | "vfr"
            | "cfr"
            | "ma10p"
    )
}

fn is_audio_codec_token(low: &str) -> bool {
    if matches!(
        low,
        "aac"
            | "aac2.0"
            | "aac5.1"
            | "qaac"
            | "flac"
            | "flac2.0"
            | "flac5.1"
            | "opus"
            | "ac3"
            | "ac-3"
            | "eac3"
            | "e-ac-3"
            | "dd"
            | "dd+"
            | "ddp"
            | "ddp2.0"
            | "ddp5.1"
            | "dd2.0"
            | "dd5.1"
            | "dts"
            | "dts-hd"
            | "dtshd"
            | "dts-hdma"
            | "truehd"
            | "atmos"
            | "mp3"
            | "vorbis"
            | "pcm"
            | "lpcm"
            | "alac"
            | "2.0"
            | "5.1"
            | "7.1"
            | "2.0ch"
            | "5.1ch"
            | "320k"
            | "320kbps"
            | "256k"
            | "192k"
            | "128k"
            | "48khz"
            | "44.1khz"
            | "24bit"
            | "16bit"
    ) {
        return true;
    }
    if let Some(num) = low.strip_suffix("kbps").or_else(|| low.strip_suffix("khz")) {
        if !num.is_empty() && num.chars().all(|c| c.is_ascii_digit() || c == '.') {
            return true;
        }
    }
    if let Some(num) = low.strip_suffix("fps") {
        if !num.is_empty() && num.chars().all(|c| c.is_ascii_digit() || c == '.') {
            return true;
        }
    }
    false
}

fn is_source_token(low: &str) -> bool {
    matches!(
        low,
        "bd"
            | "bdrip"
            | "bd-rip"
            | "bdremux"
            | "bluray"
            | "blu-ray"
            | "web"
            | "web-dl"
            | "webdl"
            | "webrip"
            | "web-rip"
            | "nf"
            | "netflix"
            | "cr"
            | "crunchyroll"
            | "amzn"
            | "amazon"
            | "hidive"
            | "b-global"
            | "bilibili"
            | "at-x"
            | "atx"
            | "bs11"
            | "tokyo mx"
            | "dvd"
            | "dvdrip"
            | "dvd-rip"
            | "dvdrip-hi"
            | "hdtv"
            | "tvrip"
            | "tv"
            | "remux"
            | "batch"
            | "complete"
            | "uncensored"
            | "repack"
            | "proper"
            | "internal"
            | "retail"
            | "r2"
            | "r2j"
            | "raw"
            | "raws"
            | "mux"
            | "remastered"
    )
}

fn is_audio_lang_token(low: &str) -> bool {
    matches!(
        low,
        "dual-audio"
            | "dualaudio"
            | "dual"
            | "multi-audio"
            | "multiaudio"
            | "jpn"
            | "jap"
            | "japanese"
            | "eng"
            | "english"
            | "dub"
            | "dubbed"
            | "jp"
            | "en"
            | "ja"
    )
}

fn is_sub_tag_token(low: &str) -> bool {
    matches!(
        low,
        "msubs"
            | "multisubs"
            | "multi-subs"
            | "multisub"
            | "multi-sub"
            | "eng-sub"
            | "engsub"
            | "engsubs"
            | "sub"
            | "subs"
            | "subbed"
            | "softsub"
            | "hardsub"
            | "cc"
            | "sdh"
            | "hi"
            | "chs"
            | "cht"
            | "jp-sub"
            | "jpsub"
    )
}

fn classify_metadata_word(word: &str) -> Option<TokenKind> {
    let low = word.to_ascii_lowercase();
    if is_hex_crc32(word) {
        return Some(TokenKind::Checksum);
    }
    if is_resolution_token(&low) {
        return Some(TokenKind::Resolution);
    }
    if is_video_codec_token(&low) {
        return Some(TokenKind::VideoCodec);
    }
    if is_audio_codec_token(&low) {
        return Some(TokenKind::AudioCodec);
    }
    if is_source_token(&low) {
        return Some(TokenKind::Source);
    }
    if is_audio_lang_token(&low) {
        return Some(TokenKind::AudioLang);
    }
    if is_sub_tag_token(&low) {
        return Some(TokenKind::SubtitleTag);
    }
    None
}

/// Checks if an entire bracketed zone is purely release metadata (e.g. `[HEVC 10bit x265]`, `(BD 1280x720 x264 QAAC)`).
fn is_pure_metadata_zone(text: &str) -> bool {
    let norm = text.replace(['_', ',', '/', '|'], " ");
    let words: Vec<&str> = norm
        .split(|c: char| c.is_whitespace() || c == '+' || c == '&')
        .filter(|w| !w.is_empty())
        .collect();
    if words.is_empty() {
        return false;
    }
    let mut meta_hits = 0usize;
    for w in &words {
        let low = w.to_ascii_lowercase();
        let dot_parts_all_meta = low.contains('.')
            && low
                .split('.')
                .filter(|p| !p.is_empty())
                .all(|p| classify_metadata_word(p).is_some() || matches!(p, "0" | "1" | "2" | "5"));
        let is_meta = classify_metadata_word(w).is_some()
            || dot_parts_all_meta
            || matches!(
                low.as_str(),
                "audio"
                    | "video"
                    | "bit"
                    | "bits"
                    | "multi"
                    | "dual"
                    | "sub"
                    | "subs"
                    | "soft"
                    | "hard"
                    | "h"
                    | "264"
                    | "265"
                    | "ch"
                    | "flac"
                    | "ac3"
                    | "aac"
                    | "hevc"
                    | "av1"
                    | "v2"
                    | "v3"
                    | "v4"
            );
        if is_meta {
            meta_hits += 1;
        }
    }
    meta_hits == words.len()
}

/// Parses explicit compound season/episode tokens like `S01E05`, `S08E01v2`, `S01EP05`, `S01E12.5`,
/// `S01E01-E02`, `S00E02`, `2x12`.
/// Returns `(season, episode, episode_end, half, version)`.
fn parse_compound_se(tok: &str) -> Option<(u32, u32, Option<u32>, bool, Option<u32>)> {
    let up = tok.to_ascii_uppercase();
    let b = up.as_bytes();

    // Pattern A: S<1-2 digits>E[P]<1-4 digits>[.5][v<n>][-E<digits>]
    if b.len() >= 4 && b[0] == b'S' {
        let mut i = 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i > 1 && i <= 3 && i < b.len() && b[i] == b'E' {
            let season = up[1..i].parse::<u32>().ok()?;
            if season > 50 {
                return None;
            }
            i += 1;
            if i < b.len() && b[i] == b'P' {
                i += 1;
            }
            let e_start = i;
            while i < b.len() && b[i].is_ascii_digit() {
                i += 1;
            }
            if i == e_start {
                return None;
            }
            let ep = up[e_start..i].parse::<u32>().ok()?;
            if ep >= 2000 {
                return None;
            }
            let mut half = false;
            let mut version = None;
            let mut ep_end = None;

            if up[i..].starts_with(".5") {
                half = true;
                i += 2;
            }
            if i < b.len() && b[i] == b'V' {
                let v_start = i + 1;
                let mut v_end = v_start;
                while v_end < b.len() && b[v_end].is_ascii_digit() {
                    v_end += 1;
                }
                if v_end > v_start {
                    version = up[v_start..v_end].parse::<u32>().ok();
                    i = v_end;
                }
            }
            // Optional multi-episode range: -E02 or -02
            if i < b.len() && b[i] == b'-' {
                let mut r = i + 1;
                if r < b.len() && b[r] == b'E' {
                    r += 1;
                    if r < b.len() && b[r] == b'P' {
                        r += 1;
                    }
                }
                let r_start = r;
                while r < b.len() && b[r].is_ascii_digit() {
                    r += 1;
                }
                if r > r_start && r == b.len() {
                    if let Ok(en) = up[r_start..r].parse::<u32>() {
                        if en > ep && en < 2000 {
                            ep_end = Some(en);
                            i = r;
                        }
                    }
                }
            }
            if i == b.len() {
                return Some((season, ep, ep_end, half, version));
            }
        }
    }

    // Pattern B: <1-2 digits>x<1-3 digits>[v<n>] (e.g. 2x12, 01x05)
    if let Some((left, right)) = up.split_once('X') {
        if !left.is_empty()
            && left.len() <= 2
            && left.chars().all(|c| c.is_ascii_digit())
            && !right.is_empty()
        {
            let rb = right.as_bytes();
            let mut j = 0;
            while j < rb.len() && rb[j].is_ascii_digit() {
                j += 1;
            }
            if j > 0 && j <= 3 {
                let mut version = None;
                let mut half = false;
                let mut k = j;
                if right[k..].starts_with(".5") {
                    half = true;
                    k += 2;
                }
                if k < rb.len() && rb[k] == b'V' {
                    let vs = k + 1;
                    let mut ve = vs;
                    while ve < rb.len() && rb[ve].is_ascii_digit() {
                        ve += 1;
                    }
                    if ve > vs {
                        version = right[vs..ve].parse::<u32>().ok();
                        k = ve;
                    }
                }
                if k == rb.len() {
                    if let (Ok(s), Ok(e)) = (left.parse::<u32>(), right[..j].parse::<u32>()) {
                        if s <= 30 && e < 2000 {
                            return Some((s, e, None, half, version));
                        }
                    }
                }
            }
        }
    }

    None
}

/// Parses compact season/part/range tags like `S01`, `S2`, `S02P02`, `S01P01`, `S01+02`, `S01-S07`, `S01+SP`, `S01-S02+SP`.
/// Returns `(season, season_end, part, has_sp)`.
fn parse_compact_season_tag(tok: &str) -> Option<(u32, Option<u32>, Option<u32>, bool)> {
    let up = tok.to_ascii_uppercase();
    let b = up.as_bytes();
    if b.len() < 2 || b[0] != b'S' || !b[1].is_ascii_digit() {
        return None;
    }
    let mut i = 1;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i > 3 {
        return None;
    }
    let s1 = up[1..i].parse::<u32>().ok()?;
    if s1 > 30 {
        return None;
    }
    if i == b.len() {
        return Some((s1, None, None, false));
    }
    let rest = &up[i..];
    // S02P02 or S01P01+SP
    if let Some(after_p) = rest.strip_prefix('P') {
        let mut j = 0;
        let ab = after_p.as_bytes();
        while j < ab.len() && ab[j].is_ascii_digit() {
            j += 1;
        }
        if j > 0 && j <= 2 {
            let p = after_p[..j].parse::<u32>().ok()?;
            let tail = &after_p[j..];
            if tail.is_empty() {
                return Some((s1, None, Some(p), false));
            }
            if tail.starts_with('+') {
                let has_sp = tail.contains("SP") || tail.contains("OVA") || tail.contains("MOVIE");
                return Some((s1, None, Some(p), has_sp));
            }
        }
    }
    // S01+02, S01-02, S01-S07, S01+SP, S01-S07+Movies+OVAs
    if rest.starts_with('+') || rest.starts_with('-') {
        let mut s2 = None;
        let has_sp = rest.contains("SP") || rest.contains("OVA") || rest.contains("MOVIE");
        let after_sep = &rest[1..];
        let num_str = after_sep.strip_prefix('S').unwrap_or(after_sep);
        let nb = num_str.as_bytes();
        let mut j = 0;
        while j < nb.len() && nb[j].is_ascii_digit() {
            j += 1;
        }
        if j > 0 && j <= 2 {
            if let Ok(n2) = num_str[..j].parse::<u32>() {
                if n2 >= s1 && n2 <= 30 {
                    s2 = Some(n2);
                }
            }
        }
        if s2.is_some() || has_sp {
            return Some((s1, s2, None, has_sp));
        }
    }
    None
}

/// Parses explicit episode tokens: `EP01`, `E01`, `Ep12v2`, `#01`, `01v2`, `12.5`.
fn parse_explicit_ep_token(tok: &str) -> Option<(u32, bool, Option<u32>)> {
    let up = tok.to_ascii_uppercase();
    // #01 or #12.5
    if let Some(rest) = up.strip_prefix('#') {
        return parse_num_half_ver(rest);
    }
    // EP01 / EP12v2 / E01
    if let Some(rest) = up.strip_prefix("EP") {
        if rest.as_bytes().first().map(|b| b.is_ascii_digit()).unwrap_or(false) {
            return parse_num_half_ver(rest);
        }
    }
    if let Some(rest) = up.strip_prefix('E') {
        if rest.as_bytes().first().map(|b| b.is_ascii_digit()).unwrap_or(false) {
            // Avoid E1080p etc. (handled by parse_num_half_ver requiring end-of-token!)
            return parse_num_half_ver(rest);
        }
    }
    // 01v2 or 12.5 (explicit version or .5 marker!)
    if up.contains('V') || up.contains(".5") {
        if let Some((n, half, ver)) = parse_num_half_ver(&up) {
            if half || ver.is_some() {
                return Some((n, half, ver));
            }
        }
    }
    None
}

fn parse_num_half_ver(up: &str) -> Option<(u32, bool, Option<u32>)> {
    let b = up.as_bytes();
    let mut i = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i == 0 || i > 4 {
        return None;
    }
    let n = up[..i].parse::<u32>().ok()?;
    if n >= 2000 || matches!(n, 360 | 480 | 576 | 720 | 1080 | 2160) {
        return None;
    }
    let mut half = false;
    let mut ver = None;
    if up[i..].starts_with(".5") {
        half = true;
        i += 2;
    }
    if i < b.len() && b[i] == b'V' {
        let vs = i + 1;
        let mut ve = vs;
        while ve < b.len() && b[ve].is_ascii_digit() {
            ve += 1;
        }
        if ve > vs {
            ver = up[vs..ve].parse::<u32>().ok();
            i = ve;
        }
    }
    if i == b.len() {
        Some((n, half, ver))
    } else {
        None
    }
}

/// Checks if a single word is a strict special/extra tag (word-boundary safe: NEVER matches "Operation" or "Special Grade" inside a title unless standalone!).
fn classify_special_word(word: &str) -> Option<(MediaKind, Option<u32>)> {
    let up = word.to_ascii_uppercase();
    // NCOP / NCOP1 / NCOP01 / NCED / NCED02 / OP1 / ED2 / TEXTLESS
    for pfx in ["NCOP", "NCED", "TEXTLESS"] {
        if up == pfx {
            return Some((MediaKind::CreditlessOpEd, None));
        }
        if let Some(rest) = up.strip_prefix(pfx) {
            let digits = rest.trim_start_matches(['-', '_', '.']);
            if !digits.is_empty() && digits.chars().all(|c| c.is_ascii_digit()) {
                return Some((MediaKind::CreditlessOpEd, digits.parse::<u32>().ok()));
            }
        }
    }
    // OP1 / OP01 / ED1 / ED02 (strictly OP/ED + digits, never "Operation" or "Edward"!)
    for pfx in ["OP", "ED"] {
        if up == pfx {
            return Some((MediaKind::CreditlessOpEd, None));
        }
        if let Some(rest) = up.strip_prefix(pfx) {
            if !rest.is_empty() && rest.len() <= 2 && rest.chars().all(|c| c.is_ascii_digit()) {
                return Some((MediaKind::CreditlessOpEd, rest.parse::<u32>().ok()));
            }
        }
    }
    // OVA / OVA01 / OAD / OAD1 / ONA
    for pfx in ["OVA", "OAD"] {
        if up == pfx {
            return Some((MediaKind::Ova, None));
        }
        if let Some(rest) = up.strip_prefix(pfx) {
            if !rest.is_empty() && rest.len() <= 2 && rest.chars().all(|c| c.is_ascii_digit()) {
                return Some((MediaKind::Ova, rest.parse::<u32>().ok()));
            }
        }
    }
    // SP01 / SP1 / SP / SPECIAL / SPECIALS / 特別編 / 番外編
    if matches!(up.as_str(), "SP" | "SPECIAL" | "SPECIALS" | "OMAKE" | "BONUS" | "RECAP")
        || matches!(word, "特別編" | "番外編" | "総集編")
    {
        return Some((MediaKind::Special, None));
    }
    if let Some(rest) = up.strip_prefix("SP") {
        if !rest.is_empty() && rest.len() <= 2 && rest.chars().all(|c| c.is_ascii_digit()) {
            return Some((MediaKind::Special, rest.parse::<u32>().ok()));
        }
    }
    if matches!(up.as_str(), "MOVIE" | "MOVIES" | "FILM" | "GEKIJOUBAN") || word == "劇場版" {
        return Some((MediaKind::Movie, None));
    }
    if matches!(up.as_str(), "PV" | "CM" | "TRAILER" | "TRAILERS" | "MENU" | "MENUS" | "PREVIEW" | "TEASER") {
        return Some((MediaKind::Extra, None));
    }
    None
}

/// Extracts Japanese season (`第2期`, `2期`, `シーズン2`) and episode (`第05話`, `第一話`, `05話`) patterns.
fn extract_jp_season_episode(s: &str) -> (Option<u32>, Option<u32>, Option<MediaKind>) {
    let mut season = None;
    let mut episode = None;
    let mut kind = None;

    if s.contains("劇場版") {
        kind = Some(MediaKind::Movie);
    } else if s.contains("特別編") || s.contains("番外編") || s.contains("総集編") {
        kind = Some(MediaKind::Special);
    }

    // 第N期 / N期 / シーズンN
    let chars: Vec<char> = s.chars().collect();
    for i in 0..chars.len() {
        if chars[i] == '第' {
            let mut j = i + 1;
            let mut buf = String::new();
            while j < chars.len() && (chars[j].is_ascii_digit() || "〇零一二三四五六七八九十百壱弐参".contains(chars[j])) {
                buf.push(chars[j]);
                j += 1;
            }
            if !buf.is_empty() && j < chars.len() {
                if let Some(n) = parse_kanji_number(&buf) {
                    if chars[j] == '期' && (1..=30).contains(&n) && season.is_none() {
                        season = Some(n);
                    } else if matches!(chars[j], '話' | '回' | '幕') && n < 2000 && episode.is_none() {
                        episode = Some(n);
                        if n == 0 && kind.is_none() {
                            kind = Some(MediaKind::Special);
                        }
                    }
                }
            }
        } else if chars[i] == '期' && i > 0 && season.is_none() {
            let mut start = i;
            while start > 0 && (chars[start - 1].is_ascii_digit() || "一二三四五六七八九十".contains(chars[start - 1])) {
                start -= 1;
            }
            if start < i {
                let buf: String = chars[start..i].iter().collect();
                if let Some(n) = parse_kanji_number(&buf) {
                    if (1..=30).contains(&n) {
                        season = Some(n);
                    }
                }
            }
        } else if matches!(chars[i], '話' | '回') && i > 0 && episode.is_none() {
            let mut start = i;
            while start > 0 && (chars[start - 1].is_ascii_digit() || "〇零一二三四五六七八九十百".contains(chars[start - 1])) {
                start -= 1;
            }
            if start < i {
                let buf: String = chars[start..i].iter().collect();
                if let Some(n) = parse_kanji_number(&buf) {
                    if n < 2000 {
                        episode = Some(n);
                    }
                }
            }
        }
    }
    if season.is_none() {
        if let Some(pos) = s.find("シーズン") {
            let rest = s[pos + "シーズン".len()..].trim_start();
            let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(n) = digits.parse::<u32>() {
                if (1..=30).contains(&n) {
                    season = Some(n);
                }
            }
        }
    }
    (season, episode, kind)
}

/// Detects subtitle language suffix in filenames like `Show - 01.ja.srt`, `Show.en.srt`, `Show.ja-JP.ass`.
fn detect_sub_lang_hint(stem: &str) -> (String, Option<String>) {
    let low = stem.to_ascii_lowercase();
    let lang_suffixes: &[(&str, &str)] = &[
        (".ja-jp", "ja"),
        (".jp-jp", "ja"),
        (".japanese", "ja"),
        (".jpn.default", "ja"),
        (".ja.default", "ja"),
        (".ja.hi", "ja"),
        (".ja.cc", "ja"),
        (".jpn", "ja"),
        (".jap", "ja"),
        (".ja", "ja"),
        (".jp", "ja"),
        ("_jpn", "ja"),
        ("_jp", "ja"),
        ("_ja", "ja"),
        (".en-us", "en"),
        (".en-gb", "en"),
        (".english", "en"),
        (".eng.default", "en"),
        (".en.default", "en"),
        (".eng", "en"),
        (".en", "en"),
        (".zh-hans", "zh"),
        (".zh-hant", "zh"),
        (".chs", "zh"),
        (".cht", "zh"),
        (".zh", "zh"),
        (".ko", "ko"),
        (".kor", "ko"),
        (".es", "es"),
        (".fr", "fr"),
        (".de", "de"),
        (".pt", "pt"),
        (".ru", "ru"),
    ];
    for &(sfx, code) in lang_suffixes {
        if low.ends_with(sfx) && stem.len() > sfx.len() {
            let stripped = &stem[..stem.len() - sfx.len()];
            return (stripped.to_string(), Some(code.to_string()));
        }
    }
    (stem.to_string(), None)
}

/// Normalizes dot-separated scene names (`Firefly.Wedding.S01E01...` or `MONSTER.TV.2004.DVDRip-Hi...`)
/// into space-separated tokens while preserving decimal codecs (`H.264`, `AAC2.0`, `DDP5.1`, `12.5`) and `Dr.`.
fn smart_tokenize_words(segment: &str) -> Vec<String> {
    let mut s = segment.replace('_', " ");
    // Protect known dot-bearing tokens before deciding whether dots are word separators
    let dot_count = s.chars().filter(|&c| c == '.').count();
    let space_count = s.chars().filter(|&c| c == ' ').count();
    let is_dot_delimited = dot_count >= 2 && space_count <= 1;

    if is_dot_delimited {
        // Preserve H.264, H.265, 2.0, 5.1, 7.1, 12.5, Dr.
        let mut out = String::with_capacity(s.len());
        let chars: Vec<char> = s.chars().collect();
        for i in 0..chars.len() {
            if chars[i] == '.' {
                let prev = if i > 0 { Some(chars[i - 1]) } else { None };
                let next = chars.get(i + 1).copied();
                let next2 = chars.get(i + 2).copied();
                let keep_h26x = matches!(prev, Some('H' | 'h'))
                    && matches!(next, Some('2'))
                    && matches!(next2, Some('6'));
                let keep_decimal = prev.map(|c| c.is_ascii_digit()).unwrap_or(false)
                    && next.map(|c| c.is_ascii_digit()).unwrap_or(false)
                    && !chars.get(i + 2).map(|c| c.is_ascii_digit()).unwrap_or(false);
                if keep_h26x || keep_decimal {
                    out.push('.');
                } else {
                    out.push(' ');
                }
            } else {
                out.push(chars[i]);
            }
        }
        s = out;
    }

    // Split by whitespace while keeping standalone `-` as delimiter tokens,
    // and splitting `S01E01-Title` or `EP01-nezumi` cleanly without breaking `Hanako-kun` or `WEB-DL` or `10-bit` or `S01E01-E02`!
    let mut words = Vec::new();
    for raw_w in s.split_whitespace() {
        let w = raw_w.trim_matches(|c: char| matches!(c, ',' | ';' | '|'));
        if w.is_empty() {
            continue;
        }
        // Check `S01E01-Title` (compound SE followed by `-` + non-episode text)
        if let Some((left, right)) = w.split_once('-') {
            let low_w = w.to_ascii_lowercase();
            let keep_whole = classify_metadata_word(w).is_some()
                || parse_compound_se(w).is_some()
                || parse_compact_season_tag(w).is_some()
                || matches!(
                    low_w.as_str(),
                    "web-dl"
                        | "blu-ray"
                        | "dual-audio"
                        | "multi-audio"
                        | "multi-subs"
                        | "10-bit"
                        | "8-bit"
                        | "at-x"
                        | "op-ed"
                        | "dvdrip-hi"
                        | "dts-hd"
                        | "e-ac-3"
                );
            if !keep_whole && !left.is_empty() && !right.is_empty() {
                if parse_compound_se(left).is_some()
                    || parse_explicit_ep_token(left).is_some()
                    || parse_compact_season_tag(left).is_some()
                    || classify_special_word(left).is_some()
                {
                    words.push(left.to_string());
                    words.push("-".to_string());
                    words.push(right.to_string());
                    continue;
                }
                // Trailing release group after metadata token, e.g. `x265-EMBER`, `MSubs-ToonsHub`, `EP01-nezumi`
                if classify_metadata_word(left).is_some() {
                    words.push(left.to_string());
                    words.push(format!("-{}", right));
                    continue;
                }
                // Trailing `-` like `S01E01-`
            }
        }
        if let Some(stripped) = w.strip_suffix('-') {
            if !stripped.is_empty() {
                words.push(stripped.to_string());
                words.push("-".to_string());
                continue;
            }
        }
        if let Some(stripped) = w.strip_prefix('-') {
            if !stripped.is_empty() && w.len() > 1 && classify_metadata_word(stripped).is_none() {
                // Keep `-Group` intact only if at end; we'll handle `-Group` during classification
                words.push(w.to_string());
                continue;
            }
        }
        words.push(w.to_string());
    }
    words
}

fn is_year_token(w: &str) -> Option<u32> {
    if w.len() == 4 && w.chars().all(|c| c.is_ascii_digit()) {
        if let Ok(y) = w.parse::<u32>() {
            if (1960..=2035).contains(&y) {
                return Some(y);
            }
        }
    }
    None
}

fn parse_ordinal_season(w: &str) -> Option<u32> {
    let low = w.to_ascii_lowercase();
    let num_s = low
        .strip_suffix("nd")
        .or_else(|| low.strip_suffix("rd"))
        .or_else(|| low.strip_suffix("th"))?;
    let n = num_s.parse::<u32>().ok()?;
    if (2..=20).contains(&n) {
        Some(n)
    } else {
        None
    }
}

fn parse_roman_season(w: &str) -> Option<u32> {
    match w {
        "II" => Some(2),
        "III" => Some(3),
        "IV" => Some(4),
        "V" => Some(5),
        "VI" => Some(6),
        _ => None,
    }
}

/// Core single-string Anitomy parser (used on filenames, torrent names, or folder names).
pub fn parse_media_name(input: &str) -> ParsedMediaName {
    let mut res = ParsedMediaName {
        raw_input: input.to_string(),
        ..Default::default()
    };

    let trimmed = input.trim();
    if trimmed.is_empty() {
        return res;
    }

    // 1. Detect known file extension (only if real media/sub/cover/archive ext — never strip `.5` or `.Wedding`!)
    let mut stem = trimmed.to_string();
    if let Some((base, ext_raw)) = trimmed.rsplit_once('.') {
        let ext_low = ext_raw.to_ascii_lowercase();
        if !base.is_empty()
            && (is_video_ext(&ext_low)
                || is_audio_only_ext(&ext_low)
                || is_subtitle_ext(&ext_low)
                || is_archive_ext(&ext_low)
                || is_cover_ext(&ext_low))
        {
            res.extension = ext_low.clone();
            res.is_video = is_video_ext(&ext_low);
            res.is_audio_only = is_audio_only_ext(&ext_low);
            res.is_subtitle = is_subtitle_ext(&ext_low);
            res.is_archive = is_archive_ext(&ext_low);
            if res.is_subtitle {
                res.media_kind = MediaKind::Subtitle;
            } else if res.is_archive {
                res.media_kind = MediaKind::Archive;
            } else if is_cover_ext(&ext_low) {
                res.media_kind = MediaKind::Cover;
            } else if res.is_audio_only {
                res.media_kind = MediaKind::AudioTrack;
            }
            stem = base.to_string();
        }
    }

    // Subtitle language suffix detection (e.g. `.en`, `.ja`, `.jpn`)
    if res.is_subtitle {
        let (clean_stem, lang) = detect_sub_lang_hint(&stem);
        stem = clean_stem;
        res.sub_lang_hint = lang;
    }

    let norm_stem = normalize_fullwidth(&stem);

    // 2. Check Japanese native season/episode patterns early (第2期, 第05話, 第一話, 劇場版, 特別編)
    let (jp_s, jp_e, jp_k) = extract_jp_season_episode(&norm_stem);
    if let Some(s) = jp_s {
        res.season = Some(s);
    }
    if let Some(e) = jp_e {
        res.episode = Some(e);
    }
    if let Some(k) = jp_k {
        if !res.is_subtitle && !res.is_archive {
            res.media_kind = k;
        }
    }

    // 3. Split into enclosure zones ([...], (...), {...}, 【...】) and bare text zones
    let zones = split_enclosure_zones(&norm_stem);
    let mut main_words: Vec<(String, bool)> = Vec::new(); // (word, from_enclosed_special)

    for (zi, zone) in zones.iter().enumerate() {
        if zone.enclosed {
            let zt = zone.text.trim();
            let zlow = zt.to_ascii_lowercase();

            // Checksum [911C3607]
            if is_hex_crc32(zt) {
                res.checksum = Some(zt.to_ascii_uppercase());
                res.tokens.push(MediaToken {
                    text: zt.to_string(),
                    kind: TokenKind::Checksum,
                    enclosed: true,
                });
                continue;
            }

            // Leading bracket release group: [Anime Time], [EMBER], [Judas], [Sokudo], [SpeedSubs], 【字幕組】
            // EXCEPT when it's pure metadata like [BDrip] or an episode number like [01] or special tag like [OVA]/[SP01]!
            if zi == 0 && (zone.open_ch == '[' || zone.open_ch == '【') {
                if is_pure_metadata_zone(zt) {
                    record_metadata_zone_tokens(&mut res, zt);
                    continue;
                }
                if let Some((n, half, ver)) = parse_num_half_ver(&zt.to_ascii_uppercase()) {
                    if res.episode.is_none() {
                        res.episode = Some(n);
                        res.episode_half = half;
                        if ver.is_some() {
                            res.version = ver;
                        }
                        res.tokens.push(MediaToken {
                            text: zt.to_string(),
                            kind: TokenKind::Episode,
                            enclosed: true,
                        });
                        continue;
                    }
                }
                if let Some((sk, sn)) = classify_special_word(zt) {
                    if !res.is_subtitle {
                        res.media_kind = sk;
                    }
                    if sn.is_some() && res.episode.is_none() {
                        res.episode = sn;
                    }
                    res.tokens.push(MediaToken {
                        text: zt.to_string(),
                        kind: TokenKind::SpecialTag,
                        enclosed: true,
                    });
                    continue;
                }
                res.release_group = Some(zt.to_string());
                res.tokens.push(MediaToken {
                    text: zt.to_string(),
                    kind: TokenKind::ReleaseGroup,
                    enclosed: true,
                });
                continue;
            }

            // Pure metadata bracket: [1080p BD AV1], [Dual Audio], (BD 1280x720 x264 QAAC), [HEVC 10bit x265]
            if is_pure_metadata_zone(zt) {
                record_metadata_zone_tokens(&mut res, zt);
                continue;
            }

            // Explicit special tag in brackets: [OVA], [SP01], [OAD], [NCOP], (OVA)
            if let Some((sk, sn)) = classify_special_word(zt) {
                if !res.is_subtitle {
                    res.media_kind = sk;
                }
                if sn.is_some() && res.episode.is_none() {
                    res.episode = sn;
                }
                res.tokens.push(MediaToken {
                    text: zt.to_string(),
                    kind: TokenKind::SpecialTag,
                    enclosed: true,
                });
                continue;
            }

            // Explicit bracketed season/range: (Season 08), (Seasons 1-2), (S01-S07+Movies+OVAs), (Season 01+Season 02+Movie), [S2]
            if let Some((s1, s2, p)) = parse_bracket_season_expr(zt) {
                if res.season.is_none() {
                    res.season = Some(s1);
                }
                if let Some(end) = s2 {
                    res.season_range = Some((s1, end));
                }
                if p.is_some() && res.part.is_none() {
                    res.part = p;
                }
                res.tokens.push(MediaToken {
                    text: zt.to_string(),
                    kind: if s2.is_some() {
                        TokenKind::SeasonRange
                    } else {
                        TokenKind::Season
                    },
                    enclosed: true,
                });
                continue;
            }

            // Bracketed episode number: [01], [#01], (05)
            if let Some((n, half, ver)) = parse_explicit_ep_token(zt)
                .or_else(|| parse_num_half_ver(&zt.to_ascii_uppercase()))
            {
                if res.episode.is_none() && n < 1500 {
                    res.episode = Some(n);
                    res.episode_half = half;
                    if ver.is_some() {
                        res.version = ver;
                    }
                    res.tokens.push(MediaToken {
                        text: zt.to_string(),
                        kind: TokenKind::Episode,
                        enclosed: true,
                    });
                    continue;
                }
            }

            // Bracketed year: (2018), (2024)
            if let Some(y) = is_year_token(zt) {
                res.year = Some(y);
                res.tokens.push(MediaToken {
                    text: zt.to_string(),
                    kind: TokenKind::Year,
                    enclosed: true,
                });
                continue;
            }

            // Trailing `[Group]` at the very end when no group was at start (e.g. `[BDrip] Steins;Gate S01 [7³ACG]`)
            if zi + 1 == zones.len() && zone.open_ch == '[' && res.release_group.is_none() {
                res.release_group = Some(zt.to_string());
                res.tokens.push(MediaToken {
                    text: zt.to_string(),
                    kind: TokenKind::ReleaseGroup,
                    enclosed: true,
                });
                continue;
            }

            // Parenthetical alternate title: `(My Hero Academia)`, `(Ansatsu Kyoushitsu)`, `(Baki the Grappler 2018)`
            if zone.open_ch == '(' && zt.len() >= 3 && !zlow.contains("subs") && !zlow.contains("audio") {
                // Strip trailing year from alt title like "Baki the Grappler 2018"
                let mut alt = zt.to_string();
                let alt_words: Vec<&str> = zt.split_whitespace().collect();
                if alt_words.len() >= 2 {
                    if let Some(y) = is_year_token(alt_words.last().unwrap()) {
                        if res.year.is_none() {
                            res.year = Some(y);
                        }
                        alt = alt_words[..alt_words.len() - 1].join(" ");
                    }
                }
                if !alt.is_empty() {
                    res.alt_titles.push(alt.clone());
                    res.tokens.push(MediaToken {
                        text: alt,
                        kind: TokenKind::AltTitle,
                        enclosed: true,
                    });
                }
                continue;
            }

            // Fallback: record unknown enclosed token
            res.tokens.push(MediaToken {
                text: zt.to_string(),
                kind: TokenKind::Unknown,
                enclosed: true,
            });
        } else {
            for w in smart_tokenize_words(&zone.text) {
                main_words.push((w, false));
            }
        }
    }

    // 4. Token-by-token classification over bare text words
    let n_words = main_words.len();
    let mut word_kinds: Vec<TokenKind> = vec![TokenKind::Unknown; n_words];
    let mut first_boundary_idx: Option<usize> = None; // index where title ends (season/episode/meta starts)
    let mut ep_token_idx: Option<usize> = None;

    let mut i = 0;
    while i < n_words {
        let w = &main_words[i].0;
        let low = w.to_ascii_lowercase();
        let up = w.to_ascii_uppercase();

        if w == "-" || w == "~" || w == "/" {
            word_kinds[i] = TokenKind::Delimiter;
            i += 1;
            continue;
        }

        // Trailing `-Group` at end of word list (e.g. `-EMBER`, `-ToonsHub`, or `...x264.1280.EP01 - nezumi`)
        if i + 1 == n_words && res.release_group.is_none() {
            if w.starts_with('-') && w.len() >= 3 {
                let grp = &w[1..];
                if grp.chars().any(|c| c.is_ascii_alphabetic()) {
                    res.release_group = Some(grp.to_string());
                    word_kinds[i] = TokenKind::ReleaseGroup;
                    if first_boundary_idx.is_none() {
                        first_boundary_idx = Some(i);
                    }
                    i += 1;
                    continue;
                }
            } else if i >= 2
                && main_words[i - 1].0 == "-"
                && w.len() >= 3
                && w.chars().any(|c| c.is_ascii_alphabetic())
                && (res.video_codec.is_some() || res.audio_codec.is_some() || res.source.is_some())
                && matches!(
                    word_kinds[i - 2],
                    TokenKind::Episode
                        | TokenKind::Resolution
                        | TokenKind::VideoCodec
                        | TokenKind::AudioCodec
                        | TokenKind::Source
                        | TokenKind::SubtitleTag
                        | TokenKind::SpecialTag
                )
            {
                res.release_group = Some(w.clone());
                word_kinds[i] = TokenKind::ReleaseGroup;
                i += 1;
                continue;
            }
        }

        // Compound SxxExx / SxxEPxx / 2x12 (HIGHEST PRIORITY!)
        if let Some((s, e, e_end, half, ver)) = parse_compound_se(w) {
            res.season = Some(s);
            res.episode = Some(e);
            res.episode_end = e_end;
            res.episode_half = half;
            if ver.is_some() {
                res.version = ver;
            }
            if s == 0 && !res.is_subtitle && !res.media_kind.is_special_season() {
                res.media_kind = MediaKind::Special;
            }
            word_kinds[i] = if e_end.is_some() {
                TokenKind::EpisodeRange
            } else {
                TokenKind::Episode
            };
            ep_token_idx = Some(i);
            if first_boundary_idx.is_none() {
                first_boundary_idx = Some(i);
            }
            i += 1;
            continue;
        }

        // "Season 02" / "Season 2:" / "Seasons 1-2"
        if matches!(low.as_str(), "season" | "seasons") && i + 1 < n_words {
            let nxt = main_words[i + 1].0.trim_end_matches(':');
            if let Some((a, b)) = nxt.split_once('-').or_else(|| nxt.split_once('+')) {
                if let (Ok(s1), Ok(s2)) = (a.parse::<u32>(), b.parse::<u32>()) {
                    if s1 <= 30 && s2 <= 30 {
                        if res.season.is_none() {
                            res.season = Some(s1);
                        }
                        res.season_range = Some((s1, s2));
                        word_kinds[i] = TokenKind::SeasonRange;
                        word_kinds[i + 1] = TokenKind::SeasonRange;
                        if first_boundary_idx.is_none() {
                            first_boundary_idx = Some(i);
                        }
                        i += 2;
                        continue;
                    }
                }
            } else if let Ok(s) = nxt.parse::<u32>() {
                if s <= 30 {
                    res.season = Some(s);
                    if s == 0 && !res.is_subtitle && !res.media_kind.is_special_season() {
                        res.media_kind = MediaKind::Special;
                    }
                    word_kinds[i] = TokenKind::Season;
                    word_kinds[i + 1] = TokenKind::Season;
                    if first_boundary_idx.is_none() {
                        first_boundary_idx = Some(i);
                    }
                    i += 2;
                    continue;
                }
            }
        }

        // "2nd Season", "3rd Season", "Final Season"
        if i + 1 < n_words && main_words[i + 1].0.eq_ignore_ascii_case("season") {
            if let Some(ord) = parse_ordinal_season(w) {
                res.season = Some(ord);
                word_kinds[i] = TokenKind::Season;
                word_kinds[i + 1] = TokenKind::Season;
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 2;
                continue;
            }
        }

        // "Part 2" / "Cour 2" (sets `part`, NOT `season`!)
        if matches!(low.as_str(), "part" | "cour") && i + 1 < n_words {
            let nxt = main_words[i + 1].0.trim_end_matches(':');
            if let Ok(p) = nxt.parse::<u32>() {
                if (1..=10).contains(&p) {
                    // Only treat as series-level Part/Cour if it's NOT after an episode token (like "Frightening Monsters Part 2"!)
                    if ep_token_idx.is_none() {
                        res.part = Some(p);
                        word_kinds[i] = TokenKind::Part;
                        word_kinds[i + 1] = TokenKind::Part;
                        if first_boundary_idx.is_none() {
                            first_boundary_idx = Some(i);
                        }
                        i += 2;
                        continue;
                    }
                }
            }
        }

        // Compact season tags: S01, S2, S02P02, S01+02, S01+SP (skip false positives inside episode titles like "S2 Engine" / "S13 vs AE86" if an episode was ALREADY found!)
        if let Some((s1, s2, p, _has_sp)) = parse_compact_season_tag(w) {
            let looks_like_title_noun = ep_token_idx.is_some()
                || main_words
                    .get(i + 1)
                    .map(|(nw, _)| {
                        let nl = nw.to_ascii_lowercase();
                        matches!(nl.as_str(), "engine" | "vs" | "unit" | "class" | "rank" | "tier" | "type")
                    })
                    .unwrap_or(false);
            if !looks_like_title_noun {
                if res.season.is_none() || s1 > 0 {
                    res.season = Some(s1);
                }
                if let Some(end) = s2 {
                    res.season_range = Some((s1, end));
                }
                if p.is_some() {
                    res.part = p;
                }
                if s1 == 0 && !res.is_subtitle && !res.media_kind.is_special_season() {
                    res.media_kind = MediaKind::Special;
                }
                word_kinds[i] = if s2.is_some() {
                    TokenKind::SeasonRange
                } else {
                    TokenKind::Season
                };
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 1;
                continue;
            }
        }

        // "Episode 01" / "Ep 01" / "Track 03" / "Chapter 04"
        if matches!(low.as_str(), "episode" | "ep" | "ep." | "track" | "vol" | "vol.")
            && i + 1 < n_words
            && res.episode.is_none()
        {
            if let Some((n, half, ver)) = parse_num_half_ver(&main_words[i + 1].0.to_ascii_uppercase()) {
                res.episode = Some(n);
                res.episode_half = half;
                if ver.is_some() {
                    res.version = ver;
                }
                word_kinds[i] = TokenKind::Episode;
                word_kinds[i + 1] = TokenKind::Episode;
                ep_token_idx = Some(i);
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 2;
                continue;
            }
        }

        // Explicit episode token: `EP01`, `#01`, `01v2`, `12.5` (skip `E-2` or `E1080p`!)
        if res.episode.is_none() {
            if let Some((n, half, ver)) = parse_explicit_ep_token(w) {
                // Only accept bare `E<n>` if not preceded by `Plan` / `Type` / `Class`
                let is_e_prefix = up.starts_with('E') && !up.starts_with("EP");
                let prev_blocks_e = is_e_prefix
                    && i > 0
                    && matches!(
                        main_words[i - 1].0.to_ascii_lowercase().as_str(),
                        "plan" | "class" | "type" | "rank" | "grade" | "tier" | "model" | "section"
                    );
                if !prev_blocks_e {
                    res.episode = Some(n);
                    res.episode_half = half;
                    if ver.is_some() {
                        res.version = ver;
                    }
                    word_kinds[i] = TokenKind::Episode;
                    ep_token_idx = Some(i);
                    if first_boundary_idx.is_none() {
                        first_boundary_idx = Some(i);
                    }
                    i += 1;
                    continue;
                }
            }
        }

        // Version marker standalone: `v2`, `v3` (when preceded by season/ep/title)
        if i > 0
            && up.starts_with('V')
            && up.len() == 2
            && up.as_bytes()[1].is_ascii_digit()
        {
            res.version = up[1..].parse::<u32>().ok();
            word_kinds[i] = TokenKind::Version;
            i += 1;
            continue;
        }

        // Multi-word metadata pairs: `10 bits`, `Dual Audio`, `Eng Sub`, `H 264`, `AAC 2.0`, `74EP+EX`
        if i + 1 < n_words {
            let nxt_low = main_words[i + 1].0.to_ascii_lowercase();
            if (low == "10" || low == "8") && matches!(nxt_low.as_str(), "bit" | "bits") {
                res.video_codec.get_or_insert_with(|| format!("{}bit", low));
                word_kinds[i] = TokenKind::VideoCodec;
                word_kinds[i + 1] = TokenKind::VideoCodec;
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 2;
                continue;
            }
            if (low == "dual" || low == "multi") && nxt_low == "audio" {
                res.dual_audio = true;
                word_kinds[i] = TokenKind::AudioLang;
                word_kinds[i + 1] = TokenKind::AudioLang;
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 2;
                continue;
            }
            if low == "h" && matches!(nxt_low.as_str(), "264" | "265") {
                res.video_codec = Some(format!("H.{}", nxt_low));
                word_kinds[i] = TokenKind::VideoCodec;
                word_kinds[i + 1] = TokenKind::VideoCodec;
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 2;
                continue;
            }
            if low == "eng" && matches!(nxt_low.as_str(), "sub" | "subs") {
                word_kinds[i] = TokenKind::SubtitleTag;
                word_kinds[i + 1] = TokenKind::SubtitleTag;
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 2;
                continue;
            }
        }
        // Pack count tags like `74EP+EX`
        if up.contains("EP+") || up.ends_with("EPS") {
            word_kinds[i] = TokenKind::Source;
            if first_boundary_idx.is_none() {
                first_boundary_idx = Some(i);
            }
            i += 1;
            continue;
        }

        // Single-word technical metadata (resolution, codec, source, audio/sub tags, CRC)
        if let Some(mk) = classify_metadata_word(w) {
            // Avoid stripping title word `"TV"` only when it's literally first word, or `"Raw"`/`"Hi"` inside titles
            let protect_title_word = i == 0 && matches!(low.as_str(), "tv" | "hi" | "raw" | "en" | "jp");
            if !protect_title_word {
                apply_meta_field(&mut res, mk, w);
                word_kinds[i] = mk;
                if first_boundary_idx.is_none() && i > 0 {
                    first_boundary_idx = Some(i);
                }
                i += 1;
                continue;
            }
        }

        // Special / OVA / Movie / NCOP / NCED / Trailer tags (ONLY if no explicit regular `S01E01` episode was ALREADY parsed,
        // so `JJK - S01E01 - Special Grade` and `Show - S01E08 - Movie Night` NEVER get hijacked to Season 0!)
        if let Some((sk, sn)) = classify_special_word(w) {
            let after_regular_ep = ep_token_idx.is_some() && res.season.unwrap_or(1) >= 1;
            let followed_by_title_noun = matches!(low.as_str(), "special" | "movie" | "film")
                && main_words
                    .get(i + 1)
                    .map(|(nw, _)| {
                        let nl = nw.to_ascii_lowercase();
                        matches!(nl.as_str(), "grade" | "night" | "day" | "time" | "class" | "force" | "forces" | "delivery" | "attack")
                    })
                    .unwrap_or(false);
            if !after_regular_ep && !followed_by_title_noun {
                if !res.is_subtitle {
                    res.media_kind = sk;
                }
                word_kinds[i] = TokenKind::SpecialTag;
                if first_boundary_idx.is_none() && i > 0 {
                    first_boundary_idx = Some(i);
                }
                if sn.is_some() && res.episode.is_none() {
                    res.episode = sn;
                    ep_token_idx = Some(i);
                } else if res.episode.is_none() && i + 1 < n_words {
                    // e.g. "Movie 04", "OVA 02", "NCOP 01" (or "NCOP - 01")
                    let next_idx = if main_words[i + 1].0 == "-" && i + 2 < n_words {
                        i + 2
                    } else {
                        i + 1
                    };
                    if let Some((n, half, ver)) = parse_num_half_ver(&main_words[next_idx].0.to_ascii_uppercase()) {
                        if n < 100 {
                            res.episode = Some(n);
                            res.episode_half = half;
                            if ver.is_some() {
                                res.version = ver;
                            }
                            word_kinds[next_idx] = TokenKind::Episode;
                            ep_token_idx = Some(next_idx);
                            i = next_idx + 1;
                            continue;
                        }
                    }
                }
                i += 1;
                continue;
            }
        }

        // Year `1960..=2035` (preserve `Cyberpunk 2077` since 2077 > 2035; preserve if first word like `1999`)
        if i > 0 {
            if let Some(y) = is_year_token(w) {
                res.year = Some(y);
                word_kinds[i] = TokenKind::Year;
                if first_boundary_idx.is_none() {
                    first_boundary_idx = Some(i);
                }
                i += 1;
                continue;
            }
        }

        // Standalone `1280` (width-only scene tag in `MONSTER.TV.2004.DVDRip-Hi.x264.AC3.1280.EP01`)
        if matches!(w.as_str(), "1920" | "1280" | "1440" | "3840" | "848" | "640") && first_boundary_idx.is_some() {
            res.resolution.get_or_insert_with(|| format!("{}w", w));
            word_kinds[i] = TokenKind::Resolution;
            i += 1;
            continue;
        }

        // Roman numeral season (`Overlord III - 01`, `Mob Psycho 100 II - 05`) when followed by delimiter/end/ep
        if i > 0 && res.season.is_none() && ep_token_idx.is_none() {
            if let Some(rs) = parse_roman_season(w) {
                let next_is_boundary = i + 1 == n_words
                    || main_words[i + 1].0 == "-"
                    || parse_num_half_ver(&main_words[i + 1].0.to_ascii_uppercase()).is_some();
                if next_is_boundary {
                    res.season = Some(rs);
                    word_kinds[i] = TokenKind::Season;
                    if first_boundary_idx.is_none() {
                        first_boundary_idx = Some(i);
                    }
                    i += 1;
                    continue;
                }
            }
        }

        i += 1;
    }

    // 5. Positional episode number extraction (ONLY when no explicit SxxExx / EPxx / 第N話 / [01] was found!)
    // Priority order fixes ALL legacy bugs (`Monster - 11 - 511 Kinderheim`, `86 - 01`, `Mob Psycho 100 - 01`, `Show - 01 - 24 Hours`):
    //   5a. First number immediately after a `-` delimiter (`Title - 11 - 511 Kinderheim` -> `11`!)
    //   5b. Leading number followed by `-` or `.` or space + title (`01 - Toshishun.mp3`, `01. Rashomon.flac`, `01.srt`)
    //   5c. Standalone number right before metadata/end (skipping franchise title numbers like `86`, `91`, `Mob Psycho 100`, `Steins;Gate 0`!)
    if res.episode.is_none() {
        // 5a: Look for `- <num>` (or `- <num>-<num2>` multi-ep)
        for idx in 1..n_words {
            if word_kinds[idx] != TokenKind::Unknown {
                continue;
            }
            if main_words[idx - 1].0 == "-" {
                // Multi-ep range `01-02`
                if let Some((a, b)) = main_words[idx].0.split_once('-') {
                    if let (Ok(n1), Ok(n2)) = (a.parse::<u32>(), b.parse::<u32>()) {
                        if n1 > 0 && n2 > n1 && n2 < 1500 && !matches!(n1, 360 | 480 | 576 | 720 | 1080 | 2160) {
                            res.episode = Some(n1);
                            res.episode_end = Some(n2);
                            word_kinds[idx] = TokenKind::EpisodeRange;
                            ep_token_idx = Some(idx);
                            if first_boundary_idx.map(|b| idx < b).unwrap_or(true) {
                                first_boundary_idx = Some(idx.saturating_sub(1));
                            }
                            break;
                        }
                    }
                }
                if let Some((n, half, ver)) = parse_num_half_ver(&main_words[idx].0.to_ascii_uppercase()) {
                    // Reject title numbers like `86 - ...` (already skipped since idx >= 1) and reject 5-6 digit numeric titles if another ep exists
                    if n < 1500 {
                        res.episode = Some(n);
                        res.episode_half = half;
                        if ver.is_some() {
                            res.version = ver;
                        }
                        word_kinds[idx] = TokenKind::Episode;
                        ep_token_idx = Some(idx);
                        if first_boundary_idx.map(|b| idx < b).unwrap_or(true) {
                            first_boundary_idx = Some(idx.saturating_sub(1));
                        }
                        break;
                    }
                }
            }
        }
    }

    if res.episode.is_none() && n_words > 0 && word_kinds[0] == TokenKind::Unknown {
        // 5b: Leading episode number ONLY if:
        //   - Single-word filename (`01.srt`, `12.mkv`), OR
        //   - Immediately followed by `-` AND NO later `- <num>` existed AND it's not a famous numeric title (`86 - 01` already matched 5a!)
        let first_clean = main_words[0].0.trim_end_matches('.');
        if let Some((n, half, ver)) = parse_num_half_ver(&first_clean.to_ascii_uppercase()) {
            let is_single = n_words == 1;
            let followed_by_delim_or_meta = n_words >= 2
                && (main_words[1].0 == "-"
                    || main_words[0].0.ends_with('.')
                    || word_kinds[1] != TokenKind::Unknown);
            // Protect `91 Days`, `3-gatsu no Lion`, `100-man no Inochi` (leading num followed by plain word without `.` or `-`)
            if n < 1500 && (is_single || followed_by_delim_or_meta) {
                res.episode = Some(n);
                res.episode_half = half;
                if ver.is_some() {
                    res.version = ver;
                }
                word_kinds[0] = TokenKind::Episode;
                ep_token_idx = Some(0);
            }
        }
    }

    if res.episode.is_none() {
        // 5c: First plausible standalone episode number right after title words (before metadata boundary)
        // Prefer the number closest to metadata/end among unknowns AFTER index 0, skipping known title-embedded numbers (`100` in `Mob Psycho 100` if followed by another number or end of series name)
        let boundary = first_boundary_idx.unwrap_or(n_words);
        let mut candidate: Option<(usize, u32, bool, Option<u32>)> = None;
        for idx in (1..boundary).rev() {
            if word_kinds[idx] != TokenKind::Unknown {
                continue;
            }
            if let Some((n, half, ver)) = parse_num_half_ver(&main_words[idx].0.to_ascii_uppercase()) {
                // If this is a series/torrent pack name (no media extension) or `0` in `Steins;Gate 0` or `100` in `Mob Psycho 100`,
                // do NOT steal `0` or `100` when there's no file extension or when it's a single digit `0`!
                let is_series_title_num = (res.extension.is_empty() && n <= 100)
                    || (n == 0 && !main_words[idx].0.starts_with("00"));
                if !is_series_title_num && n < 1500 {
                    candidate = Some((idx, n, half, ver));
                    break;
                }
            }
        }
        if let Some((idx, n, half, ver)) = candidate {
            res.episode = Some(n);
            res.episode_half = half;
            if ver.is_some() {
                res.version = ver;
            }
            word_kinds[idx] = TokenKind::Episode;
            ep_token_idx = Some(idx);
            if first_boundary_idx.map(|b| idx < b).unwrap_or(true) {
                first_boundary_idx = Some(idx);
            }
        }
    }

    // 6. Reconstruct canonical `title` (words before `first_boundary_idx`) and `episode_title` (unknown words after `ep_token_idx` before metadata)
    let title_end = first_boundary_idx.unwrap_or(n_words);
    let mut title_parts: Vec<String> = Vec::new();
    for idx in 0..title_end {
        if word_kinds[idx] == TokenKind::Unknown {
            // Strip Japanese 第N期 / 第N話 suffix from title cleanly
            let cleaned_jp = strip_jp_season_ep_from_title(&main_words[idx].0);
            if !cleaned_jp.is_empty() {
                title_parts.push(cleaned_jp);
                word_kinds[idx] = TokenKind::Title;
            }
        } else if word_kinds[idx] == TokenKind::Delimiter && !title_parts.is_empty() {
            // Keep internal title dashes ONLY if followed by another Unknown title word before title_end
            let has_more_title = (idx + 1..title_end).any(|k| word_kinds[k] == TokenKind::Unknown);
            if has_more_title {
                title_parts.push("-".to_string());
            }
        }
    }
    res.title = clean_joined_title(&title_parts.join(" "));

    // Episode title: Unknown words after `ep_token_idx` up to the first technical metadata / release group token
    if let Some(eidx) = ep_token_idx {
        let mut ep_title_parts: Vec<String> = Vec::new();
        for idx in (eidx + 1)..n_words {
            match word_kinds[idx] {
                TokenKind::Unknown => {
                    ep_title_parts.push(main_words[idx].0.clone());
                    word_kinds[idx] = TokenKind::EpisodeTitle;
                }
                TokenKind::Delimiter if !ep_title_parts.is_empty() => {
                    let has_more = (idx + 1..n_words).any(|k| word_kinds[k] == TokenKind::Unknown);
                    if has_more {
                        ep_title_parts.push("-".to_string());
                    }
                }
                TokenKind::Delimiter | TokenKind::Version => {}
                _ => break,
            }
        }
        let et = clean_joined_title(&ep_title_parts.join(" "));
        if !et.is_empty() {
            res.episode_title = Some(et);
        }
    }

    // Record bare tokens in order for the Liquid Glass Inspector UI
    for idx in 0..n_words {
        if word_kinds[idx] == TokenKind::Delimiter {
            continue;
        }
        res.tokens.push(MediaToken {
            text: main_words[idx].0.clone(),
            kind: word_kinds[idx],
            enclosed: false,
        });
    }

    if !res.extension.is_empty() {
        res.tokens.push(MediaToken {
            text: res.extension.clone(),
            kind: TokenKind::Container,
            enclosed: false,
        });
    }

    // Strip subtitle-arc subtitles on known season packs like `Dr. STONE - New World`? Keep full clean title;
    // AniList franchise graph resolves `Dr. STONE - New World` -> root `Dr. STONE`!
    res.skip_by_default = res.media_kind.skip_by_default();
    res.canonical_slug = if !res.title.is_empty() {
        deterministic_slug(&res.title)
    } else if let Some(alt) = res.alt_titles.first() {
        deterministic_slug(alt)
    } else {
        deterministic_slug(&norm_stem)
    };

    res
}

/// Hierarchical parser: parses the filename first, then inherits missing `title`, `alt_titles`,
/// `season`, `part`, or `media_kind` (e.g. `OVA/`, `Movies/`, `OP-ED/`, `Dr Stone Season 2/`,
/// `Mushoku Tensei S01P02+SP...`) from `torrent_root` + relative parent directory components!
pub fn parse_media_path(torrent_root: Option<&str>, rel_path: &str) -> ParsedMediaName {
    let norm_rel = rel_path.replace('\\', "/");
    let parts: Vec<&str> = norm_rel
        .split('/')
        .filter(|s| !s.is_empty() && *s != ".")
        .collect();
    let filename = parts.last().copied().unwrap_or(rel_path);
    let mut parsed = parse_media_name(filename);

    // Build parent chain from closest parent outward to `torrent_root`
    let mut parents: Vec<&str> = Vec::new();
    if parts.len() > 1 {
        for p in parts[..parts.len() - 1].iter().rev() {
            parents.push(p);
        }
    }
    let norm_root_owned = torrent_root.map(|s| s.trim().replace('\\', "/"));
    if let Some(ref norm_root) = norm_root_owned {
        if !norm_root.is_empty() {
            let root_parts: Vec<&str> = norm_root
                .split('/')
                .filter(|s| !s.is_empty() && *s != ".")
                .collect();
            let trimmed_root = if root_parts.len() > 1
                && root_parts
                    .last()
                    .map(|last| last.eq_ignore_ascii_case(filename))
                    .unwrap_or(false)
            {
                &root_parts[..root_parts.len() - 1]
            } else {
                &root_parts[..]
            };
            for rp in trimmed_root.iter().rev() {
                if !parents.contains(rp) && !rp.eq_ignore_ascii_case(filename) {
                    parents.push(rp);
                }
            }
        }
    }

    for pdir in parents {
        let p_low = pdir.to_ascii_lowercase();
        let pp = parse_media_name(pdir);

        // Check special folder names (OP-ED/, NCOP/, OVA/, Movies/, Specials/, Extras/)
        if !parsed.media_kind.is_special_season() && !parsed.is_subtitle {
            if matches!(p_low.as_str(), "op-ed" | "oped" | "ncop" | "nced" | "creditless" | "credits") {
                parsed.media_kind = MediaKind::CreditlessOpEd;
                parsed.skip_by_default = true;
            } else if matches!(p_low.as_str(), "extras" | "extra" | "trailers" | "pv" | "cm" | "menu" | "menus") {
                parsed.media_kind = MediaKind::Extra;
                parsed.skip_by_default = true;
            } else if matches!(p_low.as_str(), "ova" | "ovas" | "oad" | "oads") {
                parsed.media_kind = MediaKind::Ova;
            } else if p_low == "movies" || p_low == "movie" || p_low.ends_with(" movies") {
                parsed.media_kind = MediaKind::Movie;
            } else if matches!(p_low.as_str(), "sp" | "sps" | "special" | "specials") {
                parsed.media_kind = MediaKind::Special;
            }
        }

        // Inherit season from parent directory ONLY when the filename itself had no explicit season
        // and the parent directory specifies a SINGLE season (not a multi-season range like `S01-S07`!)
        if parsed.season.is_none() && pp.season_range.is_none() {
            if let Some(ps) = pp.season {
                if ps >= 1 {
                    parsed.season = Some(ps);
                }
            }
        }
        if parsed.part.is_none() && pp.part.is_some() {
            parsed.part = pp.part;
        }
        // Inherit title when filename omitted series title (e.g. `S01E02-Teacher V2.mkv`, `01.mkv`, `EP01.avi`)
        if (parsed.title.is_empty() || parsed.title.len() < 2) && !pp.title.is_empty() {
            parsed.title = pp.title.clone();
            parsed.canonical_slug = pp.canonical_slug.clone();
        }
        for alt in pp.alt_titles {
            if !parsed.alt_titles.iter().any(|x| x.eq_ignore_ascii_case(&alt)) {
                parsed.alt_titles.push(alt);
            }
        }
        if parsed.release_group.is_none() && pp.release_group.is_some() {
            parsed.release_group = pp.release_group;
        }
        if !parsed.dual_audio && pp.dual_audio {
            parsed.dual_audio = true;
        }
    }

    // Recompute canonical_slug cleanly from final title
    if !parsed.title.is_empty() {
        parsed.canonical_slug = deterministic_slug(&parsed.title);
    }
    parsed.skip_by_default = parsed.media_kind.skip_by_default();
    parsed
}

fn record_metadata_zone_tokens(res: &mut ParsedMediaName, zt: &str) {
    let low_all = zt.to_ascii_lowercase();
    if low_all.contains("dual") || low_all.contains("multi-audio") || low_all.contains("multi audio") {
        res.dual_audio = true;
    }
    for w in zt.split(|c: char| c.is_whitespace() || c == ',' || c == '/' || c == '|' || c == '+') {
        let w = w.trim();
        if w.is_empty() {
            continue;
        }
        let kind = classify_metadata_word(w).unwrap_or(TokenKind::Source);
        apply_meta_field(res, kind, w);
        res.tokens.push(MediaToken {
            text: w.to_string(),
            kind,
            enclosed: true,
        });
    }
}

fn apply_meta_field(res: &mut ParsedMediaName, kind: TokenKind, w: &str) {
    let low = w.to_ascii_lowercase();
    match kind {
        TokenKind::Resolution => {
            if res.resolution.is_none() {
                res.resolution = Some(w.to_string());
            }
        }
        TokenKind::VideoCodec => {
            if res.video_codec.is_none() {
                res.video_codec = Some(w.to_string());
            }
        }
        TokenKind::AudioCodec => {
            if res.audio_codec.is_none() {
                res.audio_codec = Some(w.to_string());
            }
        }
        TokenKind::Source => {
            if res.source.is_none() {
                res.source = Some(w.to_string());
            }
        }
        TokenKind::AudioLang => {
            if low.contains("dual") || low.contains("multi") {
                res.dual_audio = true;
            }
        }
        TokenKind::Checksum => {
            res.checksum = Some(w.to_ascii_uppercase());
        }
        _ => {}
    }
}

/// Parses bracketed season expressions like `Season 08`, `Seasons 1-2`, `S01-S07+Movies+OVAs`, `Season 01+Season 02+Movie`, `S2`.
fn parse_bracket_season_expr(zt: &str) -> Option<(u32, Option<u32>, Option<u32>)> {
    let norm = zt.replace('+', " ").replace('&', " ");
    let words: Vec<&str> = norm.split_whitespace().collect();
    if words.is_empty() {
        return None;
    }
    if words.len() == 1 {
        if let Some((s1, s2, p, _)) = parse_compact_season_tag(words[0]) {
            return Some((s1, s2, p));
        }
    }
    // Check if the bracket contains `Season` / `Seasons` or `S01-S07`
    let up = zt.to_ascii_uppercase();
    if up.contains("SEASON") || up.starts_with('S') {
        let mut seasons: Vec<u32> = Vec::new();
        let mut idx = 0;
        while idx < words.len() {
            let wu = words[idx].to_ascii_uppercase();
            if let Some((s1, s2, p, _)) = parse_compact_season_tag(&wu) {
                seasons.push(s1);
                if let Some(end) = s2 {
                    seasons.push(end);
                }
                if seasons.len() == 1 && p.is_some() {
                    return Some((s1, s2, p));
                }
            } else if matches!(wu.as_str(), "SEASON" | "SEASONS") && idx + 1 < words.len() {
                let nxt = words[idx + 1];
                if let Some((a, b)) = nxt.split_once('-') {
                    if let (Ok(s1), Ok(s2)) = (a.parse::<u32>(), b.parse::<u32>()) {
                        seasons.push(s1);
                        seasons.push(s2);
                    }
                } else if let Ok(s1) = nxt.parse::<u32>() {
                    seasons.push(s1);
                }
                idx += 1;
            }
            idx += 1;
        }
        if !seasons.is_empty() {
            let min_s = *seasons.iter().min().unwrap();
            let max_s = *seasons.iter().max().unwrap();
            return Some((min_s, if max_s > min_s { Some(max_s) } else { None }, None));
        }
    }
    None
}

fn strip_jp_season_ep_from_title(word: &str) -> String {
    let mut s = word.to_string();
    // Strip trailing `第N話`, `第N期`, `N期`, `N話`
    for marker in ['第', 'シ'] {
        if let Some(pos) = s.find(marker) {
            let tail = &s[pos..];
            if tail.contains('期') || tail.contains('話') || tail.starts_with("シーズン") {
                s = s[..pos].trim().to_string();
            }
        }
    }
    if s.ends_with('期') || s.ends_with('話') {
        let trimmed = s.trim_end_matches(|c: char| c == '期' || c == '話' || c.is_ascii_digit() || "〇零一二三四五六七八九十百".contains(c));
        s = trimmed.trim().to_string();
    }
    s
}

fn clean_joined_title(raw: &str) -> String {
    let mut out = raw.trim().trim_matches(['-', ':', '_', '.', ' ']).to_string();
    while out.contains("  ") {
        out = out.replace("  ", " ");
    }
    out
}

/// Checks if a word-bounded needle appears as whole token(s) in a haystack (fixes `aot` -> `Naoto`, `monster` -> `Monster Musume`!).
pub fn has_token_match(haystack: &str, needle: &str) -> bool {
    let h_toks: Vec<String> = haystack
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    let n_toks: Vec<String> = needle
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    if n_toks.is_empty() || h_toks.len() < n_toks.len() {
        return false;
    }
    // Single short token (< 4 chars like "aot", "fma", "k") requires exact whole-title equality or explicit alias match!
    if n_toks.len() == 1 && n_toks[0].chars().count() < 4 {
        return h_toks.len() == 1 && h_toks[0] == n_toks[0];
    }
    h_toks.windows(n_toks.len()).any(|w| w == n_toks.as_slice())
}

// ================= COMPREHENSIVE UNIT TEST SUITE (50+ REAL-WORLD VECTORS) =================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_real_torrent_roots_from_disk() {
        let p = parse_media_name("[Sokudo] Dr. STONE - New World - S03 v3 [1080p BD AV1][Dual Audio]");
        assert_eq!(p.release_group.as_deref(), Some("Sokudo"));
        assert_eq!(p.season, Some(3));
        assert!(p.dual_audio);
        assert!(p.title.to_lowercase().contains("dr. stone"));

        let p = parse_media_name("[Anime Time] Assassination Classroom (Season 01+Season 02+Movie) [BD] [Dual Audio][1080p][HEVC 10bit x265][AAC][Eng Sub] [Batch] (Ansatsu Kyoushitsu)");
        assert_eq!(p.release_group.as_deref(), Some("Anime Time"));
        assert_eq!(p.title, "Assassination Classroom");
        assert_eq!(p.canonical_slug, "assassination-classroom");
        assert_eq!(p.season_range, Some((1, 2)));
        assert!(p.alt_titles.iter().any(|a| a == "Ansatsu Kyoushitsu"));

        let p = parse_media_name("Jibaku Shounen Hanako-kun S02P02 1080p WEBRip AAC x265-EMBER");
        assert_eq!(p.title, "Jibaku Shounen Hanako-kun");
        assert_eq!(p.canonical_slug, "jibaku-shounen-hanako-kun");
        assert_eq!(p.season, Some(2));
        assert_eq!(p.part, Some(2));
        assert_eq!(p.release_group.as_deref(), Some("EMBER"));

        let p = parse_media_name("Mushoku Tensei S01+SP 1080p Dual Audio BDRip 10 bits DDP x265-EMBER");
        assert_eq!(p.title, "Mushoku Tensei");
        assert_eq!(p.canonical_slug, "mushoku-tensei");
        assert_eq!(p.season, Some(1));
        assert!(p.dual_audio);

        let p = parse_media_name("[Anime Time] Dr Stone S01+02 [Dual Audio][BD][1080p][HEVC 10bit x265][AAC][Eng Sub]");
        assert_eq!(p.title, "Dr Stone");
        assert_eq!(p.canonical_slug, "dr-stone");
        assert_eq!(p.season_range, Some((1, 2)));

        let p = parse_media_name("[Judas] Baki (Baki the Grappler 2018) (Seasons 1-2) [1080p][HEVC x265 10bit][Multi-Audio][Multi-Subs]");
        assert_eq!(p.title, "Baki");
        assert_eq!(p.canonical_slug, "baki");
        assert_eq!(p.season_range, Some((1, 2)));
        assert_eq!(p.year, Some(2018));

        let p = parse_media_name("[BDrip] Steins;Gate S01 [7³ACG]");
        assert_eq!(p.title, "Steins;Gate");
        assert_eq!(p.canonical_slug, "steins-gate");
        assert_eq!(p.season, Some(1));
        assert_eq!(p.release_group.as_deref(), Some("7³ACG"));
    }

    #[test]
    fn test_real_episode_files_and_hierarchy() {
        // Mushoku Tensei subdirs + OVA
        let p = parse_media_path(
            Some("Mushoku Tensei S01+SP 1080p Dual Audio BDRip 10 bits DDP x265-EMBER"),
            "Mushoku Tensei S01P02+SP 1080p Dual Audio BDRip 10 bits DD+ x265-EMBER/S01E15-Slow Life in the Doldia Village [80618A7A].mkv",
        );
        assert_eq!(p.title, "Mushoku Tensei");
        assert_eq!(p.season, Some(1));
        assert_eq!(p.part, Some(2));
        assert_eq!(p.episode, Some(15));
        assert_eq!(p.episode_title.as_deref(), Some("Slow Life in the Doldia Village"));
        assert_eq!(p.checksum.as_deref(), Some("80618A7A"));
        assert_eq!(p.media_kind, MediaKind::Episode);

        let p_ova = parse_media_path(
            Some("Mushoku Tensei S01+SP"),
            "Mushoku Tensei S01P02+SP/S01E24 [OVA]-Eris the Goblin Slayer [7BEBDB9E].mkv",
        );
        assert_eq!(p_ova.media_kind, MediaKind::Ova);
        assert_eq!(p_ova.effective_season(), 0);
        assert_eq!(p_ova.episode, Some(24));
        assert!(!p_ova.skip_by_default);

        // Dr Stone identical basename in two season folders!
        let p1 = parse_media_path(Some("[Anime Time] Dr Stone S01+02"), "Dr Stone/Dr Stone - 01.mkv");
        let p2 = parse_media_path(Some("[Anime Time] Dr Stone S01+02"), "Dr Stone Season 2/Dr Stone - 01.mkv");
        assert_eq!(p1.effective_season(), 1);
        assert_eq!(p1.episode, Some(1));
        assert_eq!(p2.effective_season(), 2);
        assert_eq!(p2.episode, Some(1));

        // Firefly Wedding dot-delimited scene naming
        let p = parse_media_name("Firefly.Wedding.S01E01.Unwanted.Repayment.1080p.NF.WEB-DL.JPN.AAC2.0.H.264.MSubs-ToonsHub.mkv");
        assert_eq!(p.title, "Firefly Wedding");
        assert_eq!(p.canonical_slug, "firefly-wedding");
        assert_eq!(p.season, Some(1));
        assert_eq!(p.episode, Some(1));
        assert_eq!(p.episode_title.as_deref(), Some("Unwanted Repayment"));
        assert_eq!(p.release_group.as_deref(), Some("ToonsHub"));

        // Numeric episode title (The Promised Neverland!)
        let p = parse_media_path(
            Some("The Promised Neverland S01-S02+SP 1080p Dual Audio BDRip 10 bits DD x265-EMBER"),
            "The Promised Neverland S01/S01E05-301045 [2030AAEB].mkv",
        );
        assert_eq!(p.title, "The Promised Neverland");
        assert_eq!(p.season, Some(1));
        assert_eq!(p.episode, Some(5));
        assert_eq!(p.episode_title.as_deref(), Some("301045"));

        // Monster TV 2004 .avi + trailer
        let p = parse_media_name("MONSTER.TV.2004.DVDRip-Hi.x264.AC3.1280.EP01-nezumi.avi");
        assert!(p.is_video);
        assert_eq!(p.title, "MONSTER");
        assert_eq!(p.year, Some(2004));
        assert_eq!(p.episode, Some(1));
        assert_eq!(p.release_group.as_deref(), Some("nezumi"));
        assert_eq!(p.media_kind, MediaKind::Episode);

        let pt = parse_media_name("MONSTER.TV.2004.DVDRip-Hi.x264.AC3.1280.trailer-nezumi.avi");
        assert_eq!(pt.media_kind, MediaKind::Extra);
        assert!(pt.skip_by_default);

        // JoJo Part 2 inside episode title must NOT change season!
        let pj = parse_media_name("JoJos.Bizarre.Adventure.S06E10.Frightening.Monsters.Part.2.1080p.NF.WEB-DL.DUAL.AAC2.0.H.264.MSubs-ToonsHub.mkv");
        assert_eq!(pj.season, Some(6));
        assert_eq!(pj.episode, Some(10));
        assert_eq!(pj.part, None);
        assert!(pj.dual_audio);

        // MHA NCOP/NCED vs Movies vs OVAs vs S08v2
        let ncop = parse_media_name("Boku no Hero Academia S2 [SP01] NCOP - 01.mkv");
        assert_eq!(ncop.media_kind, MediaKind::CreditlessOpEd);
        assert!(ncop.skip_by_default);
        assert_eq!(ncop.effective_season(), 0);

        let mv = parse_media_path(
            Some("[Anime Time] Boku No Hero Academia (S01-S07+Movies+OVAs)"),
            "[Anime Time] My Hero Academia Movies/[Anime Time] My Hero Academia Movie 04 - You're Next.mkv",
        );
        assert_eq!(mv.media_kind, MediaKind::Movie);
        assert_eq!(mv.episode, Some(4));
        assert!(!mv.skip_by_default);

        let s8 = parse_media_name("[Judas] Boku no Hero Academia - S08E01v2.mkv");
        assert_eq!(s8.season, Some(8));
        assert_eq!(s8.episode, Some(1));
        assert_eq!(s8.version, Some(2));
        assert_eq!(s8.stable_episode_id(""), "s08e01");
    }

    #[test]
    fn test_all_previously_broken_edge_cases() {
        // Spy x Family "Operation" must NEVER hit " - OP"!
        let spy = parse_media_name("Spy x Family - S01E01 - Operation Strix.mkv");
        assert_eq!(spy.media_kind, MediaKind::Episode);
        assert_eq!(spy.effective_season(), 1);
        assert_eq!(spy.episode, Some(1));

        // [SpeedSubs] and Special Grade / Movie Night
        let sp = parse_media_name("[SpeedSubs] Jujutsu Kaisen - S01E01 - Special Grade.mkv");
        assert_eq!(sp.media_kind, MediaKind::Episode);
        assert_eq!(sp.effective_season(), 1);
        assert_eq!(sp.episode, Some(1));
        assert_eq!(sp.release_group.as_deref(), Some("SpeedSubs"));

        // Monster - 11 - 511 Kinderheim (NOT Ep 511!)
        let mon = parse_media_name("Monster - 11 - 511 Kinderheim.mkv");
        assert_eq!(mon.title, "Monster");
        assert_eq!(mon.episode, Some(11));
        assert_eq!(mon.episode_title.as_deref(), Some("511 Kinderheim"));

        // Numeric leading titles: 86, 91 Days, 3-gatsu no Lion
        let e86 = parse_media_name("86 - 01.mkv");
        assert_eq!(e86.title, "86");
        assert_eq!(e86.episode, Some(1));

        let d91 = parse_media_name("91 Days - 01.mkv");
        assert_eq!(d91.title, "91 Days");
        assert_eq!(d91.episode, Some(1));

        let g3 = parse_media_name("3-gatsu no Lion - 04.mkv");
        assert_eq!(g3.title, "3-gatsu no Lion");
        assert_eq!(g3.episode, Some(4));

        // Franchise trailing numbers preserved: Mob Psycho 100, Steins;Gate 0, Cyberpunk 2077
        let mob = parse_media_name("Mob Psycho 100 - 01.mkv");
        assert_eq!(mob.title, "Mob Psycho 100");
        assert_eq!(mob.episode, Some(1));

        let sg0 = parse_media_name("Steins;Gate 0 - 03.mkv");
        assert_eq!(sg0.title, "Steins;Gate 0");
        assert_eq!(sg0.episode, Some(3));

        let cp = parse_media_name("Cyberpunk 2077 - 01.mkv");
        assert_eq!(cp.title, "Cyberpunk 2077");
        assert_eq!(cp.episode, Some(1));

        // Unbracketed codecs & audio specs must NOT hijack episode number!
        let tech = parse_media_name("Show.01.1080p.H.264.DDP5.1.10-bit.AAC2.0.x265.mkv");
        assert_eq!(tech.episode, Some(1));

        // Half episodes, 2x12, S02EP05, bracketed [01], Roman numerals, Japanese 第N期 第N話
        let half = parse_media_name("Show - 12.5.mkv");
        assert_eq!(half.episode, Some(12));
        assert!(half.episode_half);
        assert_eq!(half.stable_episode_id(""), "ep-12p5");

        let sx = parse_media_name("Show 2x12.mkv");
        assert_eq!(sx.season, Some(2));
        assert_eq!(sx.episode, Some(12));

        let sep = parse_media_name("Show S02EP05.mkv");
        assert_eq!(sep.season, Some(2));
        assert_eq!(sep.episode, Some(5));

        let br = parse_media_name("Show [01].mkv");
        assert_eq!(br.episode, Some(1));

        let brs = parse_media_name("Show (Season 2) - 01.mkv");
        assert_eq!(brs.season, Some(2));
        assert_eq!(brs.episode, Some(1));

        let rom = parse_media_name("Overlord III - 05.mkv");
        assert_eq!(rom.title, "Overlord");
        assert_eq!(rom.season, Some(3));
        assert_eq!(rom.episode, Some(5));

        let jp = parse_media_name("進撃の巨人 第2期 第05話 1000年前の約束.mkv");
        assert_eq!(jp.season, Some(2));
        assert_eq!(jp.episode, Some(5));

        let jp_kanji = parse_media_name("葬送のフリーレン 第一話.mkv");
        assert_eq!(jp_kanji.episode, Some(1));
        assert!(jp_kanji.canonical_slug.starts_with("jp-"));
        assert_eq!(jp_kanji.canonical_slug, parse_media_name("葬送のフリーレン 第二話.mkv").canonical_slug);

        let fw = parse_media_name("第０１話.srt");
        assert_eq!(fw.episode, Some(1));
        assert!(fw.is_subtitle);

        // False positive `S2 Engine` inside episode title
        let eva = parse_media_name("Evangelion - 05 - S2 Engine.mkv");
        assert_eq!(eva.effective_season(), 1);
        assert_eq!(eva.episode, Some(5));

        // Audio-only files
        let aud = parse_media_name("01 - Akutagawa Ryunosuke - Toshishun.mp3");
        assert!(aud.is_audio_only);
        assert_eq!(aud.episode, Some(1));

        let flac = parse_media_name("Podcast_Ep12_Japanese.flac");
        assert!(flac.is_audio_only);
        assert_eq!(flac.episode, Some(12));

        // Subtitle language hints
        let sub_en = parse_media_name("Show - 01.en.srt");
        assert_eq!(sub_en.sub_lang_hint.as_deref(), Some("en"));
        assert_eq!(sub_en.episode, Some(1));

        let sub_ja = parse_media_name("Show - 01.ja-JP.ass");
        assert_eq!(sub_ja.sub_lang_hint.as_deref(), Some("ja"));
        assert_eq!(sub_ja.episode, Some(1));
    }

    #[test]
    fn test_token_matching_no_substring_hijack() {
        assert!(!has_token_match("Naoto's Story", "aot"));
        assert!(!has_token_match("Saotome Academy", "aot"));
        assert!(has_token_match("aot", "aot"));
        assert!(!has_token_match("Ghost Stories", "example japanese stories"));
        assert!(!has_token_match("Shingeki no Bahamut", "shingeki no kyojin"));
        assert!(has_token_match("[Judas] Shingeki no Kyojin - 01", "shingeki no kyojin"));
    }
}
