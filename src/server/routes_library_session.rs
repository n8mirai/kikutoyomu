use super::*;
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};

static SUB_STAGE_SEQ: AtomicU64 = AtomicU64::new(1);

// SEC-006: strict upload & ZIP decompression safety budgets for /api/anime/{id}/upload-sub
pub(super) const MAX_SUB_UPLOAD_BYTES: usize = 24 * 1024 * 1024;
pub(super) const MAX_ZIP_ENTRIES: usize = 256;
pub(super) const MAX_ZIP_ENTRY_EXPANDED_BYTES: usize = 4 * 1024 * 1024;
pub(super) const MAX_ZIP_TOTAL_EXPANDED_BYTES: usize = 32 * 1024 * 1024;
pub(super) const MAX_ZIP_COMPRESSION_RATIO: u64 = 100;
pub(super) const ZIP_RATIO_EXEMPT_BYTES: u64 = 256 * 1024;

// Platform-wide shared subtitle timing offsets (data/sub_offsets.json) so any user fixing
// an out-of-sync movie/episode/YouTube video calibrates it for everyone across all devices.
static PLATFORM_SUB_OFFSETS: OnceLock<Mutex<HashMap<PathBuf, HashMap<String, f64>>>> = OnceLock::new();

fn platform_sub_offsets_cache() -> &'static Mutex<HashMap<PathBuf, HashMap<String, f64>>> {
    PLATFORM_SUB_OFFSETS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn platform_sub_offsets_file(app_root: &Path) -> PathBuf {
    app_root.join("data").join("sub_offsets.json")
}

fn load_platform_sub_offsets_from_disk(app_root: &Path) -> HashMap<String, f64> {
    let p = platform_sub_offsets_file(app_root);
    let Ok(txt) = std::fs::read_to_string(&p) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, f64>>(&txt).unwrap_or_default()
}

pub(super) fn get_platform_sub_offset(app_root: &Path, key: &str) -> Option<f64> {
    let mut cache = platform_sub_offsets_cache().lock().unwrap();
    let map = cache
        .entry(app_root.to_path_buf())
        .or_insert_with(|| load_platform_sub_offsets_from_disk(app_root));
    map.get(key).copied()
}

pub(super) fn set_platform_sub_offset(app_root: &Path, key: &str, raw_offset: f64) -> std::io::Result<f64> {
    if !raw_offset.is_finite() {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "Non-finite offset"));
    }
    let clamped = (raw_offset.clamp(-600.0, 600.0) * 100.0).round() / 100.0;
    let normalized = if clamped.abs() < 0.005 { 0.0 } else { clamped };
    let mut cache = platform_sub_offsets_cache().lock().unwrap();
    let map = cache
        .entry(app_root.to_path_buf())
        .or_insert_with(|| load_platform_sub_offsets_from_disk(app_root));
    let prev = map.get(key).copied();
    if normalized == 0.0 {
        map.remove(key);
    } else {
        map.insert(key.to_string(), normalized);
    }
    let path = platform_sub_offsets_file(app_root);
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(map)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.to_string()))?;
    if let Err(e) = std::fs::write(&tmp, json).and_then(|_| std::fs::rename(&tmp, &path)) {
        if let Some(p_val) = prev {
            map.insert(key.to_string(), p_val);
        } else {
            map.remove(key);
        }
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(normalized)
}

#[derive(Deserialize)]
struct SubOffsetReq {
    #[serde(default)]
    anime_id: String,
    #[serde(default)]
    episode_id: String,
    #[serde(default)]
    key: String,
    offset_secs: f64,
}

fn sanitize_sub_offset_key(anime_id: &str, episode_id: &str, raw_key: &str) -> Option<String> {
    let (a, e) = if !anime_id.trim().is_empty() && !episode_id.trim().is_empty() {
        (anime_id.trim(), episode_id.trim())
    } else if let Some((ak, ek)) = raw_key.trim().split_once('/') {
        (ak.trim(), ek.trim())
    } else {
        return None;
    };
    let sa = safe_segment(a)?;
    let se = safe_segment(e)?;
    Some(format!("{}/{}", sa, se))
}

// UI-002: bounded per-account idempotency cache for PUT /api/progress completions
const COMPLETION_CACHE_MAX_PER_ACCOUNT: usize = 256;
const LEGACY_COMPLETION_DEDUPE_WINDOW: std::time::Duration = std::time::Duration::from_secs(30);

static RECENT_COMPLETION_KEYS: OnceLock<Mutex<HashMap<String, VecDeque<(String, std::time::Instant)>>>> =
    OnceLock::new();

#[derive(Deserialize)]
struct ProgressUpdateWithKey {
    #[serde(flatten)]
    base: ProgressUpdateReq,
    #[serde(default)]
    completion_key: Option<String>,
    #[serde(default)]
    party_members: Vec<String>,
}

fn recent_completion_cache() -> &'static Mutex<HashMap<String, VecDeque<(String, std::time::Instant)>>> {
    RECENT_COMPLETION_KEYS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn completion_cache_token(
    anime_id: &str,
    episode_id: &str,
    completion_key: Option<&str>,
) -> (String, bool) {
    if let Some(ck) = completion_key.map(str::trim).filter(|s| !s.is_empty()) {
        (format!("k:{}\0{}\0{}", anime_id, episode_id, ck), true)
    } else {
        (format!("l:{}\0{}", anime_id, episode_id), false)
    }
}

fn is_duplicate_completion_at(
    acct_id: &str,
    anime_id: &str,
    episode_id: &str,
    completion_key: Option<&str>,
    now: std::time::Instant,
) -> bool {
    let (token, is_explicit) = completion_cache_token(anime_id, episode_id, completion_key);
    let mut map = recent_completion_cache().lock().unwrap();
    let Some(q) = map.get_mut(acct_id) else {
        return false;
    };
    q.retain(|(tok, ts)| {
        if tok.starts_with("l:") {
            now.saturating_duration_since(*ts) < LEGACY_COMPLETION_DEDUPE_WINDOW
        } else {
            true
        }
    });
    if is_explicit {
        q.iter().any(|(tok, _)| tok == &token)
    } else {
        q.iter().any(|(tok, ts)| {
            tok == &token && now.saturating_duration_since(*ts) < LEGACY_COMPLETION_DEDUPE_WINDOW
        })
    }
}

fn record_completion_seen_at(
    acct_id: &str,
    anime_id: &str,
    episode_id: &str,
    completion_key: Option<&str>,
    now: std::time::Instant,
) {
    let (token, _is_explicit) = completion_cache_token(anime_id, episode_id, completion_key);
    let mut map = recent_completion_cache().lock().unwrap();
    let q = map.entry(acct_id.to_string()).or_default();
    q.retain(|(tok, ts)| {
        if tok == &token {
            return false;
        }
        if tok.starts_with("l:") {
            now.saturating_duration_since(*ts) < LEGACY_COMPLETION_DEDUPE_WINDOW
        } else {
            true
        }
    });
    q.push_back((token, now));
    while q.len() > COMPLETION_CACHE_MAX_PER_ACCOUNT {
        q.pop_front();
    }
}

fn clear_legacy_completion_guard(acct_id: &str, anime_id: &str, episode_id: &str) {
    let (legacy_token, _) = completion_cache_token(anime_id, episode_id, None);
    let mut map = recent_completion_cache().lock().unwrap();
    if let Some(q) = map.get_mut(acct_id) {
        q.retain(|(tok, _)| tok != &legacy_token);
    }
}

#[allow(clippy::too_many_arguments)]
fn apply_progress_update(
    st: &mut SharedState,
    acct_id: &str,
    anime_id: &str,
    episode_id: &str,
    position_secs: f64,
    duration_secs: f64,
    completed: bool,
    completion_key: Option<&str>,
    now: std::time::Instant,
) -> std::io::Result<(EpisodeProgress, bool)> {
    let key = format!("{}/{}", anime_id, episode_id);
    let duplicate_completion =
        completed && is_duplicate_completion_at(acct_id, anime_id, episode_id, completion_key, now);
    let mut cleared_legacy_guard = false;
    let entry = st.mutate_account_data(acct_id, |data| {
        let p = data
            .progress
            .entry(key.clone())
            .or_insert_with(EpisodeProgress::default);
        if duration_secs > 0.0 {
            p.duration_secs = duration_secs;
        }
        let near_end = p.duration_secs > 15.0
            && (position_secs >= (p.duration_secs - 10.0)
                || (position_secs / p.duration_secs) >= 0.95);
        if completed {
            if !duplicate_completion {
                p.completions = p.completions.saturating_add(1);
            }
            p.position_secs = 0.0;
        } else if near_end {
            p.position_secs = 0.0;
        } else {
            p.position_secs = position_secs.max(0.0);
            if p.position_secs > 0.0 {
                cleared_legacy_guard = true;
            }
        }
        p.last_played_at = timeutil::now_utc_rfc3339();
        p.clone()
    })?;
    if completed && !duplicate_completion {
        record_completion_seen_at(acct_id, anime_id, episode_id, completion_key, now);
    } else if cleared_legacy_guard {
        clear_legacy_completion_guard(acct_id, anime_id, episode_id);
    }
    Ok((entry, duplicate_completion))
}

/// Credits an episode completion to a co-watching Couch Party guest without clobbering
/// their solo mid-episode resume `position_secs`. Still respects per-account `completion_key` dedupe.
pub(super) fn apply_party_completion_update(
    st: &mut SharedState,
    guest_acct_id: &str,
    anime_id: &str,
    episode_id: &str,
    duration_secs: f64,
    completion_key: Option<&str>,
    now: std::time::Instant,
) -> std::io::Result<bool> {
    if !st.ensure_loaded_account(guest_acct_id) {
        return Ok(false);
    }
    if is_duplicate_completion_at(guest_acct_id, anime_id, episode_id, completion_key, now) {
        return Ok(false);
    }
    let key = format!("{}/{}", anime_id, episode_id);
    st.mutate_account_data(guest_acct_id, |data| {
        let p = data
            .progress
            .entry(key.clone())
            .or_insert_with(EpisodeProgress::default);
        if duration_secs > 0.0 && p.duration_secs <= 0.0 {
            p.duration_secs = duration_secs;
        }
        p.completions = p.completions.saturating_add(1);
        p.last_played_at = timeutil::now_utc_rfc3339();
    })?;
    record_completion_seen_at(guest_acct_id, anime_id, episode_id, completion_key, now);
    Ok(true)
}

/// Safely extracts text subtitle files (.srt/.ass/.ssa/.vtt) from a .zip archive
/// under strict entry-count, per-entry byte, aggregate byte, and compression-ratio budgets (SEC-006).
pub(super) fn extract_subtitles_from_zip(
    zip_bytes: &[u8],
) -> Result<Vec<(String, String, Vec<u8>)>, (u16, String)> {
    let cursor = std::io::Cursor::new(zip_bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|e| (400, format!("Could not open .zip archive: {}", e)))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err((
            413,
            format!(
                "Subtitle .zip contains too many entries ({} > max {})",
                archive.len(),
                MAX_ZIP_ENTRIES
            ),
        ));
    }

    let mut extracted_subs: Vec<(String, String, Vec<u8>)> = Vec::new();
    let mut saw_bitmap_in_zip = false;
    let mut total_expanded: usize = 0;

    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| (400, format!("Corrupt entry in .zip archive: {}", e)))?;
        if entry.is_dir() {
            continue;
        }
        let ename = entry.name().replace('\\', "/");
        if ename.contains("__MACOSX")
            || ename.split('/').any(|seg| seg.starts_with('.') || seg == "..")
        {
            continue;
        }
        let elow = ename.to_ascii_lowercase();
        if elow.ends_with(".sup") || elow.ends_with(".sub") || elow.ends_with(".idx") {
            saw_bitmap_in_zip = true;
            continue;
        }
        let ext = if elow.ends_with(".srt") {
            "srt"
        } else if elow.ends_with(".ass") {
            "ass"
        } else if elow.ends_with(".ssa") {
            "ssa"
        } else if elow.ends_with(".vtt") {
            "vtt"
        } else {
            continue;
        };

        // Pre-decompression header budget checks BEFORE allocating or reading any entry bytes
        let declared_uncompressed = entry.size();
        let compressed = entry.compressed_size().max(1);
        if declared_uncompressed > MAX_ZIP_ENTRY_EXPANDED_BYTES as u64 {
            return Err((
                413,
                format!(
                    "Subtitle entry '{}' exceeds maximum uncompressed size ({} MiB)",
                    ename,
                    MAX_ZIP_ENTRY_EXPANDED_BYTES / (1024 * 1024)
                ),
            ));
        }
        if (total_expanded as u64).saturating_add(declared_uncompressed)
            > MAX_ZIP_TOTAL_EXPANDED_BYTES as u64
        {
            return Err((
                413,
                format!(
                    "Subtitle .zip exceeds maximum total uncompressed size ({} MiB)",
                    MAX_ZIP_TOTAL_EXPANDED_BYTES / (1024 * 1024)
                ),
            ));
        }
        if declared_uncompressed > ZIP_RATIO_EXEMPT_BYTES
            && declared_uncompressed > MAX_ZIP_COMPRESSION_RATIO.saturating_mul(compressed)
        {
            return Err((
                413,
                format!(
                    "Subtitle entry '{}' rejected due to suspicious compression ratio (>{}x)",
                    ename, MAX_ZIP_COMPRESSION_RATIO
                ),
            ));
        }

        // Bounded streaming read so tampered ZIP headers claiming small `size()` cannot bypass caps
        let remaining_total = MAX_ZIP_TOTAL_EXPANDED_BYTES.saturating_sub(total_expanded);
        let read_cap = MAX_ZIP_ENTRY_EXPANDED_BYTES.min(remaining_total);
        let mut buf = Vec::new();
        entry
            .take((read_cap as u64).saturating_add(1))
            .read_to_end(&mut buf)
            .map_err(|e| (400, format!("Failed decompressing subtitle '{}': {}", ename, e)))?;
        if buf.len() > MAX_ZIP_ENTRY_EXPANDED_BYTES {
            return Err((
                413,
                format!(
                    "Subtitle entry '{}' exceeds maximum uncompressed size ({} MiB)",
                    ename,
                    MAX_ZIP_ENTRY_EXPANDED_BYTES / (1024 * 1024)
                ),
            ));
        }
        if total_expanded.saturating_add(buf.len()) > MAX_ZIP_TOTAL_EXPANDED_BYTES {
            return Err((
                413,
                format!(
                    "Subtitle .zip exceeds maximum total uncompressed size ({} MiB)",
                    MAX_ZIP_TOTAL_EXPANDED_BYTES / (1024 * 1024)
                ),
            ));
        }
        let actual_uncompressed = buf.len() as u64;
        if actual_uncompressed > ZIP_RATIO_EXEMPT_BYTES
            && actual_uncompressed > MAX_ZIP_COMPRESSION_RATIO.saturating_mul(compressed)
        {
            return Err((
                413,
                format!(
                    "Subtitle entry '{}' rejected due to suspicious compression ratio (>{}x)",
                    ename, MAX_ZIP_COMPRESSION_RATIO
                ),
            ));
        }

        total_expanded = total_expanded.saturating_add(buf.len());
        if !buf.is_empty() {
            // SG-017: preserve full relative path inside ZIP so `Season 1/01.srt` & `Season 2/01.srt` stay distinct!
            extracted_subs.push((ename, ext.to_string(), buf));
        }
    }

    if extracted_subs.is_empty() {
        let msg = if saw_bitmap_in_zip {
            "This .zip only contains bitmap PGS/VobSub image subtitles (.sup/.sub) — Sango requires text subtitles (.srt, .ass, or .vtt)."
        } else {
            "No .srt, .ass, .ssa, or .vtt text subtitle files found inside this .zip."
        };
        return Err((400, msg.to_string()));
    }

    Ok(extracted_subs)
}

/// Composes the full relative path for bulk folder uploads so `parse_media_path(None, &full_rel)`
/// always inspects parent season directories like `QuasarTea/S02/01.mkv` or `Season 02/01.mkv` (SG-003).
pub(super) fn compose_bulk_rel_path(rel_path: &str, filename: &str) -> String {
    let norm = rel_path.replace('\\', "/");
    let trimmed = norm.trim().trim_matches('/');
    if trimmed.is_empty() {
        return filename.to_string();
    }
    let last = trimmed.rsplit('/').next().unwrap_or("");
    if last.eq_ignore_ascii_case(filename) {
        trimmed.to_string()
    } else {
        format!("{}/{}", trimmed, filename)
    }
}

/// Resolves the canonical destination filename for a bulk upload inside `dir` (SG-003).
/// Preserves season prefixes supplied by parent folders so `S01/01.mkv` and `S02/01.mkv`
/// NEVER collide regardless of upload order, and refuses ambiguous replacements with HTTP 409.
pub(super) fn resolve_bulk_upload_target(
    rel_path: &str,
    filename: &str,
    dir: &Path,
) -> Result<(crate::media_parser::ParsedMediaName, String), (u16, String)> {
    let full_rel = compose_bulk_rel_path(rel_path, filename);
    let parsed_up = crate::media_parser::parse_media_path(None, &full_rel);
    let fname_parsed = crate::media_parser::parse_media_name(filename);

    let final_fname = if let Some(s) = parsed_up.season {
        if s >= 1 && fname_parsed.season.is_none() {
            format!("S{:02} - {}", s, filename)
        } else {
            filename.to_string()
        }
    } else if fname_parsed.media_kind == crate::media_parser::MediaKind::Episode
        && parsed_up.media_kind.is_special_season()
    {
        format!("S00 - {}", filename)
    } else {
        filename.to_string()
    };

    let target = dir.join(&final_fname);
    if target.exists() {
        let existing_parsed = crate::media_parser::parse_media_path(None, &final_fname);
        if let (Some(in_s), Some(ex_s)) = (parsed_up.season, existing_parsed.season) {
            if in_s != ex_s {
                return Err((
                    409,
                    format!(
                        "Ambiguous replacement refused: '{}' (S{:02}) conflicts with existing S{:02} file '{}'",
                        full_rel, in_s, ex_s, final_fname
                    ),
                ));
            }
        }
        if parsed_up.season.is_none() {
            // If destination already exists and the series folder already spans multiple seasons,
            // refuse a seasonless overwrite that could clobber the wrong season.
            let mut seasons_present: BTreeSet<u32> = BTreeSet::new();
            if let Ok(entries) = fs::read_dir(dir) {
                for ent in entries.flatten() {
                    if let Some(name) = ent.file_name().to_str() {
                        let p = crate::media_parser::parse_media_path(None, name);
                        if let Some(s) = p.season {
                            seasons_present.insert(s);
                        }
                    }
                }
            }
            if seasons_present.len() > 1 {
                return Err((
                    409,
                    format!(
                        "Ambiguous replacement refused: '{}' has no season tag while destination already contains multiple seasons",
                        filename
                    ),
                ));
            }
        }
    }

    Ok((parsed_up, final_fname))
}

/// Strictly matches a subtitle relative path to a target episode (SG-017):
/// - Never falls back across season boundaries when a season is supplied.
/// - Treats multiple number-only matches across seasons as ambiguous (error).
pub(super) fn match_subtitle_to_episode<'a>(
    eps: &'a [crate::models::Episode],
    orig_rel_path: &str,
    explicit_ep_id: Option<&str>,
) -> Result<&'a crate::models::Episode, String> {
    if let Some(eid) = explicit_ep_id {
        return eps
            .iter()
            .find(|e| e.id == eid)
            .ok_or_else(|| format!("Target episode '{}' not found in series", eid));
    }

    let parsed_s = crate::media_parser::parse_media_path(None, orig_rel_path);
    let explicit_season = if parsed_s.media_kind.is_special_season() {
        Some(0u32)
    } else {
        parsed_s.season
    };

    if let Some(ep_n) = parsed_s.episode {
        if let Some(sn) = explicit_season {
            let matches: Vec<&crate::models::Episode> = eps
                .iter()
                .filter(|e| e.season == sn && e.number == ep_n)
                .collect();
            return match matches.len() {
                1 => Ok(matches[0]),
                0 => Err(format!(
                    "No episode matching S{:02}E{:02} for '{}' (refusing cross-season fallback)",
                    sn, ep_n, orig_rel_path
                )),
                _ => Err(format!(
                    "Ambiguous episode match for S{:02}E{:02} ('{}')",
                    sn, ep_n, orig_rel_path
                )),
            };
        }

        let matches: Vec<&crate::models::Episode> =
            eps.iter().filter(|e| e.number == ep_n).collect();
        return match matches.len() {
            1 => Ok(matches[0]),
            0 => Err(format!(
                "No episode matching number {:02} for '{}'",
                ep_n, orig_rel_path
            )),
            _ => Err(format!(
                "Ambiguous subtitle '{}': episode {:02} exists in multiple seasons — include season folder or tag",
                orig_rel_path, ep_n
            )),
        };
    }

    if eps.len() == 1 && explicit_season.map(|sn| eps[0].season == sn).unwrap_or(true) {
        return Ok(&eps[0]);
    }

    Err(format!(
        "Could not match uploaded subtitle '{}' to a unique episode",
        orig_rel_path
    ))
}

/// Validates, stages, and atomically commits subtitle uploads with rollback on I/O failure (SG-015/SG-016/SG-017).
/// Rejects multi-file batches/archives on episode-specific uploads, duplicate destination collisions,
/// invalid/empty/non-Japanese tracks BEFORE touching any existing subtitle or token cache on disk.
pub(super) fn stage_and_commit_subtitles(
    series_dir: &Path,
    eps: &[crate::models::Episode],
    extracted_subs: &[(String, String, Vec<u8>)],
    explicit_ep_id: Option<&str>,
    was_archive: bool,
    batch_count: Option<usize>,
) -> Result<Vec<serde_json::Value>, (u16, String)> {
    // SG-015: episode-specific upload must ONLY accept 1 unambiguous non-archive file
    if explicit_ep_id.is_some() {
        if was_archive {
            return Err((
                400,
                "Episode-specific subtitle upload requires a single subtitle file (.srt, .ass, .ssa, or .vtt); upload .zip archives at the series level.".into(),
            ));
        }
        if batch_count.unwrap_or(1) > 1 || extracted_subs.len() != 1 {
            return Err((
                400,
                "Episode-specific subtitle upload only allows one unambiguous subtitle file at a time.".into(),
            ));
        }
    }

    if extracted_subs.is_empty() {
        return Err((400, "No subtitle files provided".into()));
    }

    struct PlannedSub<'a> {
        ep: &'a crate::models::Episode,
        orig_name: &'a str,
        out_name: String,
        out_path: PathBuf,
        stem: String,
        data: &'a [u8],
        cue_count: usize,
    }

    let mut planned: Vec<PlannedSub<'_>> = Vec::new();
    let mut seen_ep_ids: HashSet<String> = HashSet::new();
    let mut match_errors: Vec<String> = Vec::new();

    // Phase 1: Resolve targets & validate EVERY subtitle in memory BEFORE touching disk!
    for (orig_name, ext, data) in extracted_subs {
        let ep = match match_subtitle_to_episode(eps, orig_name, explicit_ep_id) {
            Ok(ep) => ep,
            Err(reason) => {
                if explicit_ep_id.is_some() || extracted_subs.len() == 1 {
                    return Err((400, reason));
                }
                match_errors.push(reason);
                continue;
            }
        };

        if !seen_ep_ids.insert(ep.id.clone()) {
            return Err((
                400,
                format!(
                    "Duplicate subtitle destination for episode '{}' (S{:02}E{:02}) — archive contains conflicting tracks",
                    ep.id, ep.season, ep.number
                ),
            ));
        }

        // SG-016: parse & validate cues + Japanese language from bytes BEFORE writing or clearing caches
        let cues = match crate::subs::validate_japanese_subtitle_bytes(data, ext) {
            Ok(c) => c,
            Err(e) => {
                return Err((400, format!("Rejected subtitle '{}': {}", orig_name, e)));
            }
        };

        let stem = ep
            .filename
            .as_deref()
            .and_then(|f| Path::new(f).file_stem())
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(&ep.id)
            .to_string();
        let out_name = format!("{}.{}", stem, ext);
        let out_path = series_dir.join(&out_name);
        planned.push(PlannedSub {
            ep,
            orig_name: orig_name.as_str(),
            out_name,
            out_path,
            stem,
            data: data.as_slice(),
            cue_count: cues.len(),
        });
    }

    if planned.is_empty() {
        let detail = match_errors.first().cloned().unwrap_or_else(|| {
            "Could not match uploaded subtitle filename to an episode — upload from the specific episode row in the Episodes tab.".into()
        });
        return Err((400, detail));
    }

    // Phase 2: Stage all files to unique temp paths first
    let _ = fs::create_dir_all(series_dir);
    let pid = std::process::id();
    let mut staged_paths: Vec<PathBuf> = Vec::with_capacity(planned.len());
    for item in &planned {
        let seq = SUB_STAGE_SEQ.fetch_add(1, Ordering::Relaxed);
        let tmp = series_dir.join(format!(".sub_stage_{}_{}.tmp", pid, seq));
        let write_res = fs::File::create(&tmp).and_then(|mut f| {
            f.write_all(item.data)?;
            f.sync_all()
        });
        if let Err(e) = write_res {
            let _ = fs::remove_file(&tmp);
            for p in &staged_paths {
                let _ = fs::remove_file(p);
            }
            return Err((500, format!("Failed staging subtitle file: {}", e)));
        }
        staged_paths.push(tmp);
    }

    // Phase 3: Snapshot existing files for rollback & atomically rename staged files into place
    let mut backups: Vec<(PathBuf, Option<Vec<u8>>)> = Vec::with_capacity(planned.len());
    for (idx, item) in planned.iter().enumerate() {
        let prev = fs::read(&item.out_path).ok();
        if let Err(e) = fs::rename(&staged_paths[idx], &item.out_path) {
            // Rollback any already-committed files
            for p in staged_paths.iter().skip(idx) {
                let _ = fs::remove_file(p);
            }
            for (dest, old_opt) in backups.into_iter().rev() {
                match old_opt {
                    Some(old_bytes) => {
                        let _ = fs::write(&dest, old_bytes);
                    }
                    None => {
                        let _ = fs::remove_file(&dest);
                    }
                }
            }
            return Err((500, format!("Failed committing subtitle '{}': {}", item.out_name, e)));
        }
        backups.push((item.out_path.clone(), prev));
    }

    // Phase 4: Clear stale cached tokens ONLY for episodes that actually succeeded
    let tok_dir = series_dir.join(".tokens");
    let mut attached_list: Vec<serde_json::Value> = Vec::with_capacity(planned.len());
    for item in &planned {
        let _ = fs::remove_file(tok_dir.join(format!("{}.json", item.ep.id)));
        let _ = fs::remove_file(tok_dir.join(format!("{}.json", item.stem)));
        attached_list.push(serde_json::json!({
            "episode_id": item.ep.id,
            "season": item.ep.season,
            "number": item.ep.number,
            "saved": item.out_name,
            "source_file": item.orig_name,
            "cue_count": item.cue_count,
        }));
    }

    Ok(attached_list)
}

pub(super) fn matches(path_only: &str) -> bool {
    path_only.starts_with("/api/subtitles/")
        || path_only.starts_with("/api/synopsis/")
        || path_only == "/api/progress"
        || path_only == "/api/state"
        || path_only == "/api/anime"
        || path_only.starts_with("/api/anime/")
        || path_only == "/api/feedback"
        || path_only.starts_with("/api/feedback/")
        || path_only == "/api/rescan"
        || path_only == "/api/open-media-root"
        || path_only == "/api/upload/bulk-item"
        || path_only == "/api/upload/bulk-finalize"
        || path_only == "/api/playlists"
        || path_only.starts_with("/api/playlists/")
        || path_only == "/api/session/start"
        || path_only == "/api/session/stop"
        || path_only.starts_with("/api/history/")
        || path_only == "/api/config"
}

// Serialize the large collections straight into the response buffer while the
// state is consistent. Do not build a second tree of JSON objects under the
// shared lock, or cache a user response across changes to live sessions.
fn state_bytes(st: &SharedState, id: &str, engine_unlocked: bool) -> Vec<u8> {
    #[derive(Serialize)]
    struct StateResponse<'a> {
        accounts: &'a [PublicAccountWithRank],
        active_account: Option<&'a PublicAccountWithRank>,
        active_session: &'a Option<ActiveSession>,
        anki_card_counts: &'a BTreeMap<String, u32>,
        config: serde_json::Value,
        engine_unlocked: bool,
        history: &'a [HistoryEntry],
        ingest_jobs: &'a HashMap<String, IngestJobStatus>,
        library: &'a [AnimeSeries],
        library_rev: u64,
        media_root: &'a str,
        playlists: &'a [Playlist],
        progress: &'a BTreeMap<String, EpisodeProgress>,
        stats: ImmersionStats,
        vocab: &'a VocabStore,
        vocab_rev: u64,
        whisper_ready: bool,
        youtube: &'a [youtube::YoutubeVideo],
    }
    let user = st.user_ref(id);
    let accounts = st.public_accounts();
    serde_json::to_vec(&StateResponse {
        accounts: &accounts,
        active_account: accounts.iter().find(|a| a.account.id == id),
        active_session: &user.active_session,
        anki_card_counts: &user.data.anki_card_counts,
        // Retain the previous f32-to-JSON conversion for player preferences.
        config: serde_json::json!(st.public_config_for(id)),
        engine_unlocked,
        history: &user.data.history,
        ingest_jobs: &st.ingest_jobs,
        library: &st.library,
        library_rev: st.library_rev,
        media_root: &st.media_root.to_string_lossy(),
        playlists: &user.data.playlists,
        progress: &user.data.progress,
        stats: st.compute_stats_for(id),
        vocab: &user.vocab,
        vocab_rev: st.vocab_rev(id),
        whisper_ready: false,
        youtube: &st.youtube.videos,
    }).unwrap_or_else(|_| b"{}".to_vec())
}

#[allow(clippy::too_many_arguments)]
pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    engine_unlocked: bool,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // GET /api/subtitles/offset?key=<anime_id>/<episode_id> (or yt/<video_id>)
    if method == Method::Get && path_only == "/api/subtitles/offset" {
        let qs_val = |k: &str| -> String {
            query
                .split('&')
                .find_map(|p| {
                    let (pk, pv) = p.split_once('=')?;
                    (pk == k).then(|| pv.replace("%2F", "/").replace("%2f", "/"))
                })
                .unwrap_or_default()
        };
        let raw_key = qs_val("key");
        let aid = qs_val("anime_id");
        let eid = qs_val("episode_id");
        let Some(key) = sanitize_sub_offset_key(&aid, &eid, &raw_key) else {
            return respond_err(req, 400, "Invalid subtitle offset key");
        };
        let app_root = state_arc.lock().unwrap().app_root.clone();
        let saved = get_platform_sub_offset(&app_root, &key);
        respond_json(
            req,
            200,
            &serde_json::json!({
                "key": key,
                "offset_secs": saved.unwrap_or(0.0),
                "has_platform_offset": saved.is_some(),
            }),
        );
        return;
    }

    // PUT / POST /api/subtitles/offset (platform-wide shared subtitle timing calibration)
    if (method == Method::Put || method == Method::Post) && path_only == "/api/subtitles/offset" {
        let body = match read_body_capped(&mut req, 2048) {
            Ok(b) => b,
            Err(BodyReadError::TooLarge(_)) => return respond_err(req, 413, "Payload too large"),
            Err(BodyReadError::Io(e)) => return respond_err(req, 400, &e),
        };
        let parsed: SubOffsetReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let Some(key) = sanitize_sub_offset_key(&parsed.anime_id, &parsed.episode_id, &parsed.key) else {
            return respond_err(req, 400, "Invalid subtitle offset key");
        };
        let app_root = state_arc.lock().unwrap().app_root.clone();
        match set_platform_sub_offset(&app_root, &key, parsed.offset_secs) {
            Ok(saved_offset) => {
                respond_json(
                    req,
                    200,
                    &serde_json::json!({
                        "ok": true,
                        "key": key,
                        "offset_secs": saved_offset,
                        "has_platform_offset": saved_offset != 0.0,
                    }),
                );
            }
            Err(e) => respond_err(req, 500, &format!("Failed to save subtitle offset: {}", e)),
        }
        return;
    }

    // GET /api/subtitles/{anime_id}/{episode_id}/en (Time-aligned English subtitles from .subs_en/, sidecar, or embedded MKV track!)
    if method == Method::Get
        && path_only.starts_with("/api/subtitles/")
        && path_only.ends_with("/en")
    {
        let mid = path_only
            .trim_start_matches("/api/subtitles/")
            .trim_end_matches("/en");
        let Some((aid_raw, eid_raw)) = mid.split_once('/') else {
            return respond_err(req, 400, "Invalid subtitles path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe subtitles path");
        };
        let (series_dir, fname_opt, media_in) = {
            let st = state_arc.lock().unwrap();
            let fname_opt = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                .and_then(|e| e.filename.clone());
            let sdir = st.media_root.join(&anime_id);
            let min = fname_opt
                .as_ref()
                .map(|fname| {
                    let lp = sdir.join(fname);
                    if lp.is_file() {
                        lp.to_string_lossy().to_string()
                    } else {
                        let r2_u = st.cloud_sync_url();
                        if !r2_u.is_empty() {
                            let r2_sid = st.resolve_r2_series_id(&anime_id, fname);
                            cloud_sync::remote_stream_url(&r2_u, &st.cloud_sync_secret, &r2_sid, fname)
                        } else {
                            String::new()
                        }
                    }
                })
                .unwrap_or_default();
            (sdir, fname_opt, min)
        };
        let Some(fname) = fname_opt else {
            return respond_json(req, 200, &serde_json::json!({ "ok": true, "available": false, "cues": [] }));
        };
        if let Some(en_path) = subs::find_or_extract_en_subtitles(&series_dir, &fname, &media_in) {
            if let Ok(cues) = subs::load_raw_subtitles(&en_path) {
                return respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": true, "available": !cues.is_empty(), "cues": cues }),
                );
            }
        }
        return respond_json(req, 200, &serde_json::json!({ "ok": true, "available": false, "cues": [] }));
    }

    // POST /api/subtitles/{anime_id}/{episode_id}/generate — DISABLED (human JP subtitles only; no Whisper AI generation)
    if method == Method::Post
        && path_only.starts_with("/api/subtitles/")
        && path_only.ends_with("/generate")
    {
        return respond_err(
            req,
            400,
            "Whisper AI subtitle generation is disabled — Sango uses human-transcribed Japanese subtitles only.",
        );
    }

    // POST /api/synopsis/{anime_id}/{episode_id}/generate (optional 1-click Gemini AI narrative beats)
    if method == Method::Post
        && path_only.starts_with("/api/synopsis/")
        && path_only.ends_with("/generate")
    {
        let mid = path_only
            .trim_start_matches("/api/synopsis/")
            .trim_end_matches("/generate");
        let Some((aid_raw, eid_raw)) = mid.split_once('/') else {
            return respond_err(req, 400, "Invalid synopsis path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe synopsis path");
        };
        let (anime_title, ep_title, sub_path, syn_file) = {
            let st = state_arc.lock().unwrap();
            let anime = st.library.iter().find(|a| a.id == anime_id);
            let at = anime.map(|a| a.title.clone()).unwrap_or_else(|| anime_id.clone());
            let ep = anime.and_then(|a| a.episodes.iter().find(|e| e.id == episode_id));
            let et = ep.map(|e| e.title.clone()).unwrap_or_else(|| episode_id.clone());
            let sp = ep
                .and_then(|e| e.subtitle_file.as_ref())
                .map(|sf| st.media_root.join(&anime_id).join(sf));
            (at, et, sp, st.synopsis_file.clone())
        };
        let force = query.contains("force=1");
        let Some(p) = sub_path else {
            return respond_err(req, 400, "No subtitles synced for this episode yet");
        };
        let cues = match subs::load_subtitles(&p) {
            Ok(c) => c,
            Err(e) => return respond_err(req, 500, &e),
        };
        let key = format!("{}/{}", anime_id, episode_id);
        if !force {
            let cached = {
                let st = state_arc.lock().unwrap();
                st.synopses
                    .episodes
                    .get(&key)
                    .filter(|e| synopsis::validate_episode_synopsis(e, &cues).is_ok())
                    .cloned()
            };
            if let Some(hit) = cached {
                respond_json(req, 200, &hit);
                return;
            }
        }
        let auth = match resolve_ai_auth(&state_arc) {
            Ok(a) => a,
            Err(e) => return respond_err(req, 400, &e),
        };
        let (work_title, _) = synopsis::builtin_series_synopsis(&anime_id, &ep_title);
        let display_series = if anime_id == "example-japanese-stories" { work_title } else { anime_title };
        match synopsis::generate_ai_synopsis(&auth, &display_series, &ep_title, &cues) {
            Ok(gen) => {
                let key = format!("{}/{}", anime_id, episode_id);
                {
                    let mut st = state_arc.lock().unwrap();
                    st.synopses.episodes.insert(key, gen.clone());
                    st.synopses.save(&syn_file);
                }
                respond_json(req, 200, &gen);
            }
            Err(e) => respond_err(req, 400, &e),
        }
        return;
    }

    // GET /api/synopsis/{anime_id}/{episode_id} (ephemeral scene trace + episode & series synopsis!)
    if method == Method::Get && path_only.starts_with("/api/synopsis/") {
        let rest = path_only.trim_start_matches("/api/synopsis/");
        let Some((aid_raw, eid_raw)) = rest.split_once('/') else {
            return respond_err(req, 400, "Invalid synopsis path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe synopsis path");
        };
        let key = format!("{}/{}", anime_id, episode_id);
        let (cached_ep, cached_series, ep_title, sub_path, morph_arc, jmdict_arc) = {
            let st = state_arc.lock().unwrap();
            let anime = st.library.iter().find(|a| a.id == anime_id);
            let ep = anime.and_then(|a| a.episodes.iter().find(|e| e.id == episode_id));
            let et = ep.map(|e| e.title.clone()).unwrap_or_else(|| episode_id.clone());
            let sp = ep
                .and_then(|e| e.subtitle_file.as_ref())
                .map(|sf| st.media_root.join(&anime_id).join(sf));
            (
                st.synopses.episodes.get(&key).cloned(),
                st.synopses.series.get(&anime_id).cloned(),
                et,
                sp,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
            )
        };

        let (builtin_title, builtin_series) = synopsis::builtin_series_synopsis(&anime_id, &ep_title);
        let builtin_ep = synopsis::builtin_episode_synopsis(&anime_id, &ep_title);

        let mut out: EpisodeSynopsis = cached_ep.unwrap_or_default();
        if out.series_title.is_empty() {
            out.series_title = builtin_title;
        }
        if out.series_summary.is_empty() {
            out.series_summary = cached_series.unwrap_or(builtin_series);
        }
        if out.episode_summary.is_empty() {
            out.episode_summary = builtin_ep;
        }
        // Zero-API offline fallback: synthesize clean ~22s scene concept traces from MeCab + JMdict!
        if out.beats.is_empty() {
            if let Some(p) = sub_path {
                if let Ok(cues) = subs::load_subtitles(&p) {
                    let jm_guard = jmdict_arc.lock().unwrap();
                    let mp_guard = morph_arc.lock().unwrap();
                    out.beats = synopsis::build_offline_beats(&cues, mp_guard.as_ref(), jm_guard.as_ref());
                }
            }
        }
        respond_json(req, 200, &out);
        return;
    }

    // GET /api/subtitles/{anime_id}/{episode_id} (pre-tokenized by MeCab/IPADIC + JMdict compound merge!)
    if method == Method::Get && path_only.starts_with("/api/subtitles/") {
        let rest = path_only.trim_start_matches("/api/subtitles/");
        let Some((aid_raw, eid_raw)) = rest.split_once('/') else {
            return respond_err(req, 400, "Invalid subtitle path");
        };
        let (Some(anime_id), Some(episode_id)) = (safe_segment(aid_raw), safe_segment(eid_raw))
        else {
            return respond_err(req, 400, "Unsafe subtitle path");
        };
        let (sub_path, morph_arc, jmdict_arc, jmnedict_arc, freq_arc, mr, app_root, vocab_snap, vocab_rev) = {
            let st = state_arc.lock().unwrap();
            let sp = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .and_then(|a| a.episodes.iter().find(|e| e.id == episode_id))
                .and_then(|e| e.subtitle_file.as_ref())
                .map(|sf| st.media_root.join(&anime_id).join(sf));
            (
                sp,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                st.media_root.clone(),
                st.app_root.clone(),
                st.user_ref(&caller_acct_id).vocab.clone(),
                st.vocab_rev(&caller_acct_id),
            )
        };
        let Some(p) = sub_path else {
            return respond_json(req, 200, &serde_json::json!({ "cues": [] }));
        };
        let sub_sig = fs::metadata(&p)
            .ok()
            .map(|m| {
                let mt = m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                format!("{}:{}", m.len(), mt)
            })
            .unwrap_or_default();
        let oracle_path = crate::oracle::episode_oracle_path(&mr, &anime_id, &episode_id);
        let oracle_sig = fs::metadata(&oracle_path)
            .map(|m| {
                let mt = m
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                format!(":o{}:{}", m.len(), mt)
            })
            .unwrap_or_default();
        let gprog_sig = crate::grammar::progress_sig(&app_root, &caller_acct_id);
        let off_sig_key = format!("{}/{}", anime_id, episode_id);
        let off_sig = get_platform_sub_offset(&app_root, &off_sig_key)
            .map(|v| format!(":off{:.2}", v))
            .unwrap_or_default();
        static SUB_RESP_CACHE: OnceLock<RwLock<HashMap<(String, String, String, u64), CachedJsonPayload>>> =
            OnceLock::new();
        let cache_key = (
            format!("{}::{}", anime_id, episode_id),
            format!("{}{}:g{}{}", sub_sig, oracle_sig, gprog_sig, off_sig),
            caller_acct_id.clone(),
            vocab_rev,
        );
        let sub_cache = SUB_RESP_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
        if let Some(hit) = sub_cache.read().unwrap().get(&cache_key).cloned() {
            hit.respond(req, 200);
            return;
        }
        match subs::load_subtitles(&p) {
            Ok(cues) => {
                let sn = series_name_set(&mr, &anime_id);
                let ep_oracle = crate::oracle::load_episode_oracle(&mr, &anime_id, &episode_id);
                let g_corpus = crate::grammar::load_corpus(&app_root);
                let (g_prog, g_probs) = {
                    let fg = freq_arc.lock().unwrap();
                    crate::grammar_spans::load_or_prime_grammar_progress(
                        &app_root,
                        &caller_acct_id,
                        &g_corpus,
                        &vocab_snap,
                        fg.as_ref(),
                    )
                };
                let g_ctx = GrammarSpanCtx {
                    corpus: &g_corpus,
                    progress: &g_prog,
                    cached_probs: Some(&g_probs),
                };
                let (rich_cues, oracle_applied) = tokenize_cues_with_oracle(
                    &cues,
                    &morph_arc,
                    &jmdict_arc,
                    &jmnedict_arc,
                    &freq_arc,
                    if sn.is_empty() { None } else { Some(&sn) },
                    &vocab_snap,
                    ep_oracle.as_ref(),
                    Some(&g_ctx),
                );
                let off_key = format!("{}/{}", anime_id, episode_id);
                let platform_off = get_platform_sub_offset(&app_root, &off_key);
                #[derive(Serialize)]
                struct SubtitleResponse<'a> {
                    cues: &'a [serde_json::Value],
                    has_platform_offset: bool,
                    offset_secs: f64,
                    oracle_overrides: usize,
                    oracle_timing_markers: &'a [crate::oracle::OracleTimingMarker],
                }
                let payload = CachedJsonPayload::from_value(&SubtitleResponse {
                    cues: &rich_cues,
                    has_platform_offset: platform_off.is_some(),
                    offset_secs: platform_off.unwrap_or(0.0),
                    oracle_overrides: oracle_applied,
                    oracle_timing_markers: ep_oracle.as_ref().map_or(&[], |o| o.timing_markers.as_slice()),
                });
                if !rich_cues.is_empty() && morph_arc.lock().unwrap().is_some() {
                    let mut w = sub_cache.write().unwrap();
                    if w.len() >= 48 {
                        w.clear();
                    }
                    w.insert(cache_key, payload.clone());
                }
                payload.respond(req, 200);
            }
            Err(e) => respond_err(req, 500, &e),
        }
        return;
    }

    // POST /api/progress or PUT /api/progress (cache audio position + full-listen count)
    if (method == Method::Put || method == Method::Post) && path_only == "/api/progress" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: ProgressUpdateWithKey = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let key = format!("{}/{}", parsed.base.anime_id, parsed.base.episode_id);
        let (entry, deduped, party_credited) = {
            let mut st = state_arc.lock().unwrap();
            let now_inst = std::time::Instant::now();
            let (entry, deduped) = match apply_progress_update(
                &mut st,
                &caller_acct_id,
                &parsed.base.anime_id,
                &parsed.base.episode_id,
                parsed.base.position_secs,
                parsed.base.duration_secs,
                parsed.base.completed,
                parsed.completion_key.as_deref(),
                now_inst,
            ) {
                Ok(res) => res,
                Err(e) => return respond_err(req, 500, &format!("Failed to persist account data: {}", e)),
            };
            let mut credited: Vec<String> = Vec::new();
            if parsed.base.completed && !parsed.party_members.is_empty() {
                let guests = sanitize_couch_party_members(&st, &caller_acct_id, &parsed.party_members);
                let party_ck = parsed
                    .completion_key
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|ck| format!("party:{}:{}", caller_acct_id, ck));
                for gid in guests {
                    if let Ok(true) = apply_party_completion_update(
                        &mut st,
                        &gid,
                        &parsed.base.anime_id,
                        &parsed.base.episode_id,
                        parsed.base.duration_secs,
                        party_ck.as_deref(),
                        now_inst,
                    ) {
                        credited.push(gid);
                    }
                }
            }
            (entry, deduped, credited)
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "key": key,
                "progress": entry,
                "deduped": deduped,
                "party_credited": party_credited
            }),
        );
        return;
    }

    // GET /api/state
    if method == Method::Get && path_only == "/api/state" {
        let payload = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            state_bytes(&st, &caller_acct_id, engine_unlocked)
        };
        respond_json_bytes(req, 200, payload, None);
        return;
    }

    // GET /api/anime/{id}/skip & POST /api/anime/{id}/detect-skip (Acoustic Intro & Outro timestamps!)
    if path_only.starts_with("/api/anime/") && (path_only.ends_with("/skip") || path_only.ends_with("/detect-skip")) {
        let is_detect = path_only.ends_with("/detect-skip");
        let raw_id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches(if is_detect { "/detect-skip" } else { "/skip" });
        let Some(anime_id) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let sdir = state_arc.lock().unwrap().media_root.join(&anime_id);
        if method == Method::Post && is_detect {
            spawn_detect_series_skip(&state_arc, anime_id.clone(), true);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "scanning": true }));
            return;
        }
        if method == Method::Get && !is_detect {
            if let Some(store) = skip::load_series_skip(&sdir) {
                respond_json(req, 200, &store);
            } else {
                spawn_detect_series_skip(&state_arc, anime_id.clone(), false);
                respond_json(req, 200, &serde_json::json!({ "version": 1, "scanning": true, "episodes": {} }));
            }
            return;
        }
    }

    // GET /api/anime/comprehension (Fast cached per-series comprehension % for the 5-Brain Meter across Hero & Shelves!)
    if method == Method::Get && path_only == "/api/anime/comprehension" {
        static ANIME_COMP_CACHE: OnceLock<RwLock<HashMap<(String, u64, u64), CachedJsonPayload>>> = OnceLock::new();
        let comp_cache = ANIME_COMP_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
        let (comp_key, series_jobs, media_root, vocab, morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            let ck_top = (caller_acct_id.clone(), st.vocab_rev(&caller_acct_id), st.library_rev);
            if let Some(hit) = comp_cache.read().unwrap().get(&ck_top).cloned() {
                drop(st);
                hit.respond(req, 200);
                return;
            }
            let mut jobs: Vec<(String, Vec<(String, PathBuf, Option<Arc<Vec<EpLemmaCount>>>)>)> = Vec::new();
            for a in &st.library {
                let sdir = st.media_root.join(&a.id);
                let subbed: Vec<(String, PathBuf)> = a
                    .episodes
                    .iter()
                    .filter_map(|e| {
                        let sf = e.subtitle_file.as_ref()?;
                        Some((e.id.clone(), sdir.join(sf)))
                    })
                    .collect();
                if subbed.is_empty() {
                    continue;
                }
                let mut picked_indices: Vec<usize> = Vec::new();
                let n = subbed.len();
                let max_sample = 5usize.min(n);
                for s in 0..max_sample {
                    let idx = if max_sample <= 1 { 0 } else { (s * (n - 1)) / (max_sample - 1) };
                    if !picked_indices.contains(&idx) {
                        picked_indices.push(idx);
                    }
                }
                for (i, (eid, _)) in subbed.iter().enumerate() {
                    let ck = format!("{}::{}", a.id, eid);
                    if st.ep_lemma_cache.contains_key(&ck) && !picked_indices.contains(&i) {
                        picked_indices.push(i);
                    }
                }
                let ep_items = picked_indices
                    .into_iter()
                    .map(|i| {
                        let (eid, p) = &subbed[i];
                        let ck = format!("{}::{}", a.id, eid);
                        (eid.clone(), p.clone(), st.ep_lemma_cache.get(&ck).map(Arc::clone))
                    })
                    .collect();
                jobs.push((a.id.clone(), ep_items));
            }
            (
                ck_top,
                jobs,
                st.media_root.clone(),
                st.user_ref(&caller_acct_id).vocab.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };

        let mut new_cache_entries: Vec<(String, Arc<Vec<EpLemmaCount>>)> = Vec::new();
        let mut out_map = serde_json::Map::new();
        let mut any_missing_morph = false;

        for (aid, ep_items) in series_jobs {
            let mut series_counts: Vec<EpLemmaCount> = Vec::new();
            let mut sampled = 0u32;
            for (eid, spath, cached_opt) in ep_items {
                let counts_arc: Option<Arc<Vec<EpLemmaCount>>> = if let Some(c) = cached_opt {
                    Some(c)
                } else if !spath.is_file() {
                    None
                } else if let Some(disk_c) = crate::pipeline::load_episode_token_cache(&media_root, &aid, &eid, &spath) {
                    let vec = cached_lemmas_to_ep_counts(&disk_c.lemmas);
                    if !vec.is_empty() {
                        let a_vec = Arc::new(vec);
                        new_cache_entries.push((format!("{}::{}", aid, eid), Arc::clone(&a_vec)));
                        Some(a_vec)
                    } else {
                        None
                    }
                } else {
                    let jm_g = jmdict_arc.lock().unwrap();
                    let nm_g = jmnedict_arc.lock().unwrap();
                    let mp_g = morph_arc.lock().unwrap();
                    if mp_g.is_some() {
                        let sub_rel = spath
                            .strip_prefix(media_root.join(&aid))
                            .ok()
                            .map(|p| p.to_string_lossy().replace('\\', "/"))
                            .unwrap_or_default();
                        let vec = match tokenize_and_cache_episode(
                            &spath,
                            &media_root,
                            &aid,
                            &eid,
                            &sub_rel,
                            mp_g.as_ref(),
                            jm_g.as_ref(),
                            nm_g.as_ref(),
                        ) {
                            Ok(cache) => cached_lemmas_to_ep_counts(&cache.lemmas),
                            Err(_) => tokenize_episode_lemma_counts(
                                &spath,
                                &media_root,
                                &aid,
                                mp_g.as_ref(),
                                jm_g.as_ref(),
                                nm_g.as_ref(),
                            ),
                        };
                        if !vec.is_empty() {
                            let a_vec = Arc::new(vec);
                            new_cache_entries.push((format!("{}::{}", aid, eid), Arc::clone(&a_vec)));
                            Some(a_vec)
                        } else {
                            None
                        }
                    } else {
                        any_missing_morph = true;
                        None
                    }
                };
                if let Some(ca) = counts_arc {
                    if !ca.is_empty() {
                        sampled += 1;
                        series_counts.extend(ca.iter().cloned());
                    }
                }
            }
            let jm_g = jmdict_arc.lock().unwrap();
            let (known_toks, total_toks, known_uniq, unk_uniq) =
                score_episode_counts(&series_counts, &vocab, jm_g.as_ref());
            if total_toks > 0 {
                let pct = ((known_toks as f64 / total_toks as f64) * 100.0).round() as u32;
                out_map.insert(aid, serde_json::json!({
                    "pct": pct.min(100),
                    "known_uniq": known_uniq,
                    "total_uniq": known_uniq + unk_uniq,
                    "sampled_eps": sampled,
                }));
            }
        }

        if !new_cache_entries.is_empty() {
            let mut st = state_arc.lock().unwrap();
            for (k, v) in new_cache_entries {
                st.ep_lemma_cache.insert(k, v);
            }
        }

        let payload = CachedJsonPayload::from_value(&serde_json::json!({ "series": out_map }));
        if !any_missing_morph && jmdict_arc.lock().unwrap().is_some() {
            let mut w = comp_cache.write().unwrap();
            if w.len() >= 24 {
                w.clear();
            }
            w.insert(comp_key, payload.clone());
        }
        payload.respond(req, 200);
        return;
    }

    // GET /api/anime/{id}/episode-comprehension (Cached fast per-episode comprehension % for thumbnail badges!)
    if method == Method::Get
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/episode-comprehension")
    {
        let raw_id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/episode-comprehension");
        let Some(anime_id) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let (ep_subs, cached_lemmas, media_root, vocab, morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            let sdir = st.media_root.join(&anime_id);
            let eps: Vec<(String, PathBuf)> = st.library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| {
                    a.episodes
                        .iter()
                        .filter_map(|e| {
                            let sf = e.subtitle_file.as_ref()?;
                            let p = sdir.join(sf);
                            if p.is_file() { Some((e.id.clone(), p)) } else { None }
                        })
                        .collect()
                })
                .unwrap_or_default();
            let mut cached: HashMap<String, Arc<Vec<EpLemmaCount>>> = HashMap::new();
            for (eid, _) in &eps {
                let ck = format!("{}::{}", anime_id, eid);
                if let Some(v) = st.ep_lemma_cache.get(&ck) {
                    cached.insert(eid.clone(), Arc::clone(v));
                }
            }
            (
                eps,
                cached,
                st.media_root.clone(),
                st.user_ref(&caller_acct_id).vocab.clone(),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };

        let mut new_cache_entries: Vec<(String, Arc<Vec<EpLemmaCount>>)> = Vec::new();
        let mut ep_stats = serde_json::Map::new();

        for (eid, spath) in ep_subs {
            let counts_arc: Option<Arc<Vec<EpLemmaCount>>> = if let Some(c) = cached_lemmas.get(&eid) {
                Some(Arc::clone(c))
            } else if let Some(disk_c) = crate::pipeline::load_episode_token_cache(&media_root, &anime_id, &eid, &spath) {
                let vec = cached_lemmas_to_ep_counts(&disk_c.lemmas);
                if !vec.is_empty() {
                    let av = Arc::new(vec);
                    new_cache_entries.push((format!("{}::{}", anime_id, eid), Arc::clone(&av)));
                    Some(av)
                } else {
                    None
                }
            } else {
                let jm_g = jmdict_arc.lock().unwrap();
                let nm_g = jmnedict_arc.lock().unwrap();
                let mp_g = morph_arc.lock().unwrap();
                if mp_g.is_some() {
                    let sub_rel = spath
                        .strip_prefix(media_root.join(&anime_id))
                        .ok()
                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                        .unwrap_or_default();
                    let vec = match tokenize_and_cache_episode(
                        &spath,
                        &media_root,
                        &anime_id,
                        &eid,
                        &sub_rel,
                        mp_g.as_ref(),
                        jm_g.as_ref(),
                        nm_g.as_ref(),
                    ) {
                        Ok(cache) => cached_lemmas_to_ep_counts(&cache.lemmas),
                        Err(_) => tokenize_episode_lemma_counts(
                            &spath,
                            &media_root,
                            &anime_id,
                            mp_g.as_ref(),
                            jm_g.as_ref(),
                            nm_g.as_ref(),
                        ),
                    };
                    if !vec.is_empty() {
                        let av = Arc::new(vec);
                        new_cache_entries.push((format!("{}::{}", anime_id, eid), Arc::clone(&av)));
                        Some(av)
                    } else {
                        None
                    }
                } else {
                    None
                }
            };

            let jm_g = jmdict_arc.lock().unwrap();
            let empty_slice: &[EpLemmaCount] = &[];
            let (known_toks, total_toks, _known_uniq, unk_uniq) =
                score_episode_counts(counts_arc.as_deref().map_or(empty_slice, |v| v.as_slice()), &vocab, jm_g.as_ref());
            if total_toks > 0 {
                let pct = ((known_toks as f64 / total_toks as f64) * 100.0).round() as u32;
                ep_stats.insert(eid, serde_json::json!({
                    "pct": pct.min(100),
                    "known_tokens": known_toks,
                    "total_tokens": total_toks,
                    "unknown_unique": unk_uniq,
                }));
            }
        }

        if !new_cache_entries.is_empty() {
            let mut st = state_arc.lock().unwrap();
            for (k, v) in new_cache_entries {
                st.ep_lemma_cache.insert(k, v);
            }
        }

        respond_json(req, 200, &serde_json::json!({
            "anime_id": anime_id,
            "episodes": ep_stats,
        }));
        return;
    }

    // FEEDBACK BIN: GET / POST / PUT / DELETE /api/feedback (persisted in data/feedback.json)
    if path_only == "/api/feedback" || path_only.starts_with("/api/feedback/") {
        let (fb_file, cur_id, author_name, username) = {
            let st = state_arc.lock().unwrap();
            let target_id = caller_acct_id.as_str();
            let acc = st.accounts.accounts.iter().find(|a| a.id == target_id);
            (
                st.app_root.join("data").join("feedback.json"),
                target_id.to_string(),
                acc.map(|a| a.display_name.clone()).unwrap_or_else(|| "Guest".to_string()),
                acc.map(|a| a.username.clone()).unwrap_or_else(|| "guest".to_string()),
            )
        };
        let load_items = |p: &Path| -> Vec<serde_json::Value> {
            fs::read_to_string(p)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        };
        let save_items = |p: &Path, items: &[serde_json::Value]| {
            if let Ok(json) = serde_json::to_string_pretty(items) {
                let tmp = p.with_extension("json.tmp");
                if fs::write(&tmp, &json).is_ok() {
                    let _ = fs::rename(&tmp, p);
                } else {
                    let _ = fs::write(p, &json);
                }
            }
        };
        let filter_for_user = |items: Vec<serde_json::Value>| -> Vec<serde_json::Value> {
            if cur_id == "default" {
                items
            } else {
                items
                    .into_iter()
                    .filter(|it| it["account_id"].as_str() == Some(cur_id.as_str()))
                    .collect()
            }
        };

        if method == Method::Get && path_only == "/api/feedback" {
            let items = filter_for_user(load_items(&fb_file));
            respond_json(req, 200, &serde_json::json!({ "items": items, "is_admin": cur_id == "default" }));
            return;
        }
        if method == Method::Post && path_only == "/api/feedback" {
            let body = match read_body_string(&mut req) {
                Ok(b) => b,
                Err(e) => return respond_err(req, 400, &e),
            };
            let v: serde_json::Value = match serde_json::from_str(&body) {
                Ok(p) => p,
                Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
            };
            let text = v["text"].as_str().unwrap_or("").trim().to_string();
            if text.is_empty() {
                return respond_err(req, 400, "Write a note first");
            }
            let category = match v["category"].as_str().unwrap_or("bug") {
                "idea" => "idea",
                "note" => "note",
                _ => "bug",
            };
            let page = v["page"].as_str().unwrap_or("").trim().chars().take(120).collect::<String>();
            let item = serde_json::json!({
                "id": format!("fb-{}", timeutil::now_unix_millis()),
                "account_id": cur_id,
                "author_name": author_name,
                "username": username,
                "category": category,
                "text": text.chars().take(2000).collect::<String>(),
                "page": page,
                "created_at": timeutil::now_utc_rfc3339(),
                "resolved": false,
            });
            let mut items = load_items(&fb_file);
            items.insert(0, item.clone());
            save_items(&fb_file, &items);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "item": item, "items": filter_for_user(items) }));
            return;
        }
        if method == Method::Put && path_only.starts_with("/api/feedback/") {
            let fid = path_only["/api/feedback/".len()..].trim();
            let mut items = load_items(&fb_file);
            for it in &mut items {
                if it["id"].as_str() == Some(fid) {
                    let next = !it["resolved"].as_bool().unwrap_or(false);
                    it["resolved"] = serde_json::Value::Bool(next);
                }
            }
            save_items(&fb_file, &items);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "items": filter_for_user(items) }));
            return;
        }
        if method == Method::Delete && path_only.starts_with("/api/feedback/") {
            let fid = path_only["/api/feedback/".len()..].trim();
            let mut items = load_items(&fb_file);
            items.retain(|it| {
                if it["id"].as_str() != Some(fid) {
                    return true;
                }
                !(cur_id == "default" || it["account_id"].as_str() == Some(cur_id.as_str()))
            });
            save_items(&fb_file, &items);
            respond_json(req, 200, &serde_json::json!({ "ok": true, "items": filter_for_user(items) }));
            return;
        }
    }

    // POST /api/rescan
    if method == Method::Post && path_only == "/api/rescan" {
        let library = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            st.library.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "library": library }));
        return;
    }

    // POST /api/open-media-root
    if method == Method::Post && path_only == "/api/open-media-root" {
        let root = { state_arc.lock().unwrap().media_root.clone() };
        let _ = fs::create_dir_all(&root);
        let _ = Command::new("explorer.exe").arg(&root).spawn();
        respond_json(
            req,
            200,
            &serde_json::json!({ "opened": root.to_string_lossy() }),
        );
        return;
    }

    // POST /api/anime (create new anime folder)
    if method == Method::Post && path_only == "/api/anime" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: CreateAnimeReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        if parsed.title.trim().is_empty() {
            return respond_err(req, 400, "Anime title is required");
        }
        let id = slugify(&parsed.title);
        let norm_mt = crate::media_db::normalize_media_type(&parsed.media_type).to_string();
        let library = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            crate::library::unmark_anime_deleted(&st.media_root, &id);
            let folder = st.media_root.join(&id);
            let _ = fs::create_dir_all(&folder);
            // Persist media_type in series_meta.json so unified DB & scanner honor it immediately
            let meta_path = folder.join("series_meta.json");
            let mut meta: crate::kitsunekko::CachedSeriesMeta = fs::read_to_string(&meta_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            meta.title = parsed.title.trim().to_string();
            if !parsed.jp_title.trim().is_empty() {
                meta.jp_title = parsed.jp_title.trim().to_string();
            }
            meta.media_type = norm_mt.clone();
            if meta.source_db.is_empty() {
                meta.source_db = "manual".to_string();
            }
            if let Ok(s) = serde_json::to_string_pretty(&meta) {
                let _ = fs::write(&meta_path, s);
            }
            if !st.user_ref(&caller_acct_id).data.custom_anime.iter().any(|a| a.id == id) {
                let meta_entry = CustomAnimeMeta {
                    id: id.clone(),
                    title: parsed.title.trim().to_string(),
                    jp_title: parsed.jp_title.trim().to_string(),
                    subtitle: if parsed.subtitle.trim().is_empty() {
                        crate::media_db::default_subtitle_for_type(&norm_mt).into()
                    } else {
                        parsed.subtitle.trim().to_string()
                    },
                    accent: if parsed.accent.trim().is_empty() {
                        "#EE4766".into()
                    } else {
                        parsed.accent.trim().to_string()
                    },
                    media_type: norm_mt.clone(),
                };
                if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                    data.custom_anime.push(meta_entry);
                }) {
                    return respond_err(req, 500, &format!("Failed saving profile: {}", e));
                }
            }
            st.rescan();
            st.library.clone()
        };
        respond_json(req, 200, &serde_json::json!({ "id": id, "library": library }));
        return;
    }

    // PUT /api/anime/{id}/meta or PATCH /api/anime/{id} — edit media metadata, media_type, or refresh from Unified DB
    if (method == Method::Put || method == Method::Patch) && path_only.starts_with("/api/anime/") {
        let rest = path_only.trim_start_matches("/api/anime/");
        let raw_id = rest.strip_suffix("/meta").unwrap_or(rest);
        let Some(aid) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid media id");
        };
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: UpdateMediaMetaReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };

        let (app_root, media_root) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), st.media_root.clone())
        };
        let folder = media_root.join(&aid);
        if !folder.is_dir() {
            return respond_err(req, 404, "Media folder not found");
        }
        let meta_path = folder.join("series_meta.json");
        let mut meta: crate::kitsunekko::CachedSeriesMeta = fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        if let Some(ref t) = parsed.title {
            let tt = t.trim();
            if !tt.is_empty() {
                meta.title = tt.to_string();
            }
        }
        if let Some(ref jp) = parsed.jp_title {
            meta.jp_title = jp.trim().to_string();
        }
        if let Some(ref mt) = parsed.media_type {
            meta.media_type = crate::media_db::normalize_media_type(mt).to_string();
            meta.source_db = "manual".to_string();
        }
        if let Some(ref desc) = parsed.description {
            meta.description = desc.trim().to_string();
        }
        if let Some(ref imdb) = parsed.imdb_id {
            meta.imdb_id = imdb.trim().to_string();
        }
        if let Some(yr) = parsed.year {
            meta.year = if yr > 1900 { Some(yr) } else { None };
        }
        if let Some(ref g) = parsed.genres {
            meta.genres = g.iter().map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect();
        }
        if let Ok(s) = serde_json::to_string_pretty(&meta) {
            let _ = fs::write(&meta_path, s);
        }

        // Update matching custom_anime entry if one exists so it doesn't shadow the edited title/type
        {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let has_ca = st
                .user_ref(&caller_acct_id)
                .data
                .custom_anime
                .iter()
                .any(|a| a.id == aid);
            if has_ca {
                if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                    if let Some(ca) = data.custom_anime.iter_mut().find(|a| a.id == aid) {
                        if !meta.title.is_empty() {
                            ca.title = meta.title.clone();
                        }
                        ca.jp_title = meta.jp_title.clone();
                        if !meta.media_type.is_empty() {
                            ca.media_type = meta.media_type.clone();
                            ca.subtitle = crate::media_db::default_subtitle_for_type(&meta.media_type).into();
                        }
                    }
                }) {
                    return respond_err(req, 500, &format!("Failed saving profile: {}", e));
                }
            }
            st.rescan();
        }

        if parsed.refresh_from_db {
            // Clear stale art caches so fresh cover, logo, and banner are fetched for the updated identity
            for cf in ["cover.jpg", "cover.jpeg", "cover.png", "cover.webp"] {
                let _ = fs::remove_file(folder.join(cf));
            }
            let _ = fs::remove_file(app_root.join("data").join("logos").join(format!("{}.png", aid)));
            let _ = fs::remove_file(app_root.join("data").join("banners").join(format!("{}.jpg", aid)));
            let series_opt = {
                let st = state_arc.lock().unwrap();
                st.library.iter().find(|a| a.id == aid).cloned()
            };
            if let Some(s) = series_opt {
                let _ = crate::media_db::fetch_unified_metadata_and_cover(&media_root, &s, true);
                let fresh_title = fs::read_to_string(&meta_path)
                    .ok()
                    .and_then(|raw| serde_json::from_str::<crate::kitsunekko::CachedSeriesMeta>(&raw).ok())
                    .map(|m| m.title)
                    .filter(|t| !t.is_empty())
                    .unwrap_or(s.title);
                let _ = pipeline_runner::prefetch_series_logo_and_banner(
                    &app_root,
                    &media_root,
                    &aid,
                    &fresh_title,
                );
            }
        }

        let (library, updated_series) = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            let u = st.library.iter().find(|a| a.id == aid).cloned();
            (st.library.clone(), u)
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "series": updated_series, "library": library }),
        );
        return;
    }

    // POST /api/anime/{id}/whisper — DISABLED (human JP subtitles only; no Whisper AI generation)
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/whisper")
    {
        return respond_err(
            req,
            400,
            "Whisper AI subtitle generation is disabled — Sango uses human-transcribed Japanese subtitles only.",
        );
    }

    // POST /api/anime/{id}/open-folder
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/open-folder")
    {
        let id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/open-folder");
        let Some(anime_id) = safe_segment(id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let folder = { state_arc.lock().unwrap().media_root.join(&anime_id) };
        let _ = fs::create_dir_all(&folder);
        #[cfg(target_os = "macos")]
        let _ = Command::new("open").arg(&folder).spawn();
        #[cfg(target_os = "windows")]
        let _ = Command::new("explorer.exe").arg(&folder).spawn();
        #[cfg(all(unix, not(target_os = "macos")))]
        let _ = Command::new("xdg-open").arg(&folder).spawn();
        respond_json(
            req,
            200,
            &serde_json::json!({ "opened": folder.to_string_lossy() }),
        );
        return;
    }

    // DELETE /api/anime/{id}/episode/{ep_id} (permanently delete a single episode's media & subtitle files)
    if method == Method::Delete
        && path_only.starts_with("/api/anime/")
        && path_only.contains("/episode/")
    {
        let rest = path_only.trim_start_matches("/api/anime/");
        if let Some((raw_aid, raw_eid)) = rest.split_once("/episode/") {
            let Some(anime_id) = safe_segment(raw_aid) else {
                return respond_err(req, 400, "Invalid anime id");
            };
            let ep_id = percent_decode_str(raw_eid)
                .decode_utf8()
                .map(|c| c.into_owned())
                .unwrap_or_else(|_| raw_eid.to_string());
            let (library, progress) = {
                let mut st = state_arc.lock().unwrap();
                let folder = st.media_root.join(&anime_id);
                if let Some(series) = st.library.iter().find(|a| a.id == anime_id) {
                    if let Some(ep) = series.episodes.iter().find(|e| e.id == ep_id) {
                        if let Some(fname) = &ep.filename {
                            if let Some(safe) = safe_segment(fname) {
                                let _ = fs::remove_file(folder.join(safe));
                            }
                        }
                        if let Some(sname) = &ep.subtitle_file {
                            if let Some(safe) = safe_segment(sname) {
                                let _ = fs::remove_file(folder.join(safe));
                            }
                        }
                    }
                }
                let pkey = format!("{}::{}", anime_id, ep_id);
                if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                    data.progress.remove(&pkey);
                    let now_ms = timeutil::now_unix_millis().max(0) as u64;
                    for pl in &mut data.playlists {
                        let before = pl.items.len();
                        pl.items
                            .retain(|it| !(it.anime_id == anime_id && it.episode_id == ep_id));
                        if pl.items.len() != before {
                            let prev = data.playlist_updated_at.get(&pl.id).copied().unwrap_or(0);
                            data.playlist_updated_at.insert(pl.id.clone(), now_ms.max(prev.saturating_add(1)));
                        }
                    }
                }) {
                    return respond_err(req, 500, &format!("Failed saving profile: {}", e));
                }
                st.rescan();
                (st.library.clone(), st.user_ref(&caller_acct_id).data.progress.clone())
            };
            respond_json(
                req,
                200,
                &serde_json::json!({ "ok": true, "library": library, "progress": progress }),
            );
            return;
        }
    }

    // DELETE /api/anime/{id} (permanently delete an anime series, its local folder, its pipeline jobs, & prevent built-in resurrection)
    if method == Method::Delete && path_only.starts_with("/api/anime/") {
        let raw_id = path_only.trim_start_matches("/api/anime/");
        let Some(anime_id) = safe_segment(raw_id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let (app_root, library, playlists, progress) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let app_root = st.app_root.clone();
            let folder = st.media_root.join(&anime_id);
            if folder.exists() && folder.is_dir() {
                let _ = fs::remove_dir_all(&folder);
            }
            crate::library::mark_anime_deleted(&st.media_root, &anime_id);
            let prefix = format!("{}::", anime_id);
            if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                data.custom_anime.retain(|a| a.id != anime_id);
                data.progress.retain(|k, _| !k.starts_with(&prefix));
                let now_ms = timeutil::now_unix_millis().max(0) as u64;
                for pl in &mut data.playlists {
                    let before = pl.items.len();
                    pl.items.retain(|it| it.anime_id != anime_id);
                    if pl.items.len() != before {
                        let prev = data.playlist_updated_at.get(&pl.id).copied().unwrap_or(0);
                        data.playlist_updated_at.insert(pl.id.clone(), now_ms.max(prev.saturating_add(1)));
                    }
                }
            }) {
                return respond_err(req, 500, &format!("Failed saving profile: {}", e));
            }
            st.rescan();
            (
                app_root,
                st.library.clone(),
                st.user_ref(&caller_acct_id).data.playlists.clone(),
                st.user_ref(&caller_acct_id).data.progress.clone(),
            )
        };
        // Purge ALL associated pipeline jobs (including `upload-*`, `repair-*`, and torrent jobs)
        // so deleted media NEVER respawns as a zombie core in the Engine!
        let purged_jobs = crate::pipeline::remove_jobs_for_series(&app_root, &anime_id);
        for (jid, gid) in &purged_jobs {
            if !gid.is_empty() || jid.len() == 40 {
                let _ = crate::seeder::remove_gid(&app_root, gid, jid);
            }
        }
        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "deleted": anime_id,
                "purged_jobs": purged_jobs.len(),
                "library": library,
                "playlists": playlists,
                "progress": progress
            }),
        );
        return;
    }

    // POST /api/upload/bulk-item (bulk MP3 upload with auto-route + auto-sort)
    if method == Method::Post && path_only == "/api/upload/bulk-item" {
        let header_val = |name: &'static str| -> String {
            req.headers()
                .iter()
                .find(|h| h.field.equiv(name))
                .map(|h| h.value.as_str().to_string())
                .unwrap_or_default()
        };
        let raw_name = header_val("X-Filename");
        let Some(filename) = safe_segment(&raw_name) else {
            return respond_err(req, 400, "Missing or invalid X-Filename header");
        };
        let rel_path = percent_decode_str(&header_val("X-RelPath"))
            .decode_utf8()
            .map(|c| c.into_owned())
            .unwrap_or_default();
        let target_hdr = header_val("X-Target-Anime");
        let skip_rescan = header_val("X-Skip-Rescan") == "1";

        let mut bytes = Vec::new();
        if let Err(e) = req.as_reader().read_to_end(&mut bytes) {
            return respond_err(req, 400, &format!("Upload read failed: {}", e));
        }

        // Guardrail: standalone subtitle files must NEVER spawn a fake anime series title!
        let lower_fn = filename.to_ascii_lowercase();
        let is_bitmap_sub = lower_fn.ends_with(".sup") || lower_fn.ends_with(".idx") || lower_fn.ends_with(".sub");
        if is_bitmap_sub {
            return respond_err(
                req,
                400,
                "Bitmap image subtitles (.sup/.sub/.idx) cannot be tokenized — upload text Japanese subtitles (.srt, .ass, or .vtt).",
            );
        }
        let is_sub_upload = crate::media_parser::is_subtitle_path(Path::new(&filename));
        if is_sub_upload {
            let sub_ext = Path::new(&filename)
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("srt");
            if let Err(e) = crate::subs::validate_japanese_subtitle_bytes(&bytes, sub_ext) {
                return respond_err(req, 400, &format!("Rejected subtitle '{}': {}", filename, e));
            }
        }

        let full_rel_path = compose_bulk_rel_path(&rel_path, &filename);
        let (app_root_up, resolved_anime_id, saved_name, anime_title, library_opt, is_media_file) = {
            let mut st = state_arc.lock().unwrap();
            let parsed_up = crate::media_parser::parse_media_path(None, &full_rel_path);
            let anime_id = if !target_hdr.is_empty() && target_hdr != "auto" {
                safe_segment(&target_hdr).unwrap_or_else(|| "imported-media".into())
            } else if let Some(detected) =
                detect_anime_for_file(&filename, &rel_path, &st.library)
            {
                detected
            } else if is_sub_upload {
                drop(st);
                return respond_err(
                    req,
                    400,
                    "Pick a target show first — subtitle files cannot create a new anime title on their own.",
                );
            } else if let Some(first_dir) = rel_path
                .split(['/', '\\'])
                .find(|s| !s.trim().is_empty() && *s != filename)
            {
                let slug = crate::seeder::resolve_series_id(&st.media_root, first_dir);
                if !st.library.iter().any(|a| a.id == slug)
                    && !st.user_ref(&caller_acct_id).data.custom_anime.iter().any(|a| a.id == slug)
                {
                    let clean_title = crate::media_parser::parse_media_name(first_dir).title;
                    let ca = CustomAnimeMeta {
                        id: slug.clone(),
                        title: if clean_title.is_empty() { first_dir.trim().to_string() } else { clean_title },
                        jp_title: String::new(),
                        subtitle: "Imported Folder".into(),
                        accent: "#B49DE0".into(),
                        media_type: String::new(),
                    };
                    if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                        data.custom_anime.push(ca);
                    }) {
                        return respond_err(req, 500, &format!("Failed saving profile: {}", e));
                    }
                }
                slug
            } else {
                // Derive canonical series slug from parsed media title — NEVER silently dump into my-hero-academia!
                let slug = if !parsed_up.canonical_slug.is_empty() {
                    crate::seeder::resolve_series_id(&st.media_root, &parsed_up.title)
                } else {
                    "imported-media".to_string()
                };
                if !st.library.iter().any(|a| a.id == slug)
                    && !st.user_ref(&caller_acct_id).data.custom_anime.iter().any(|a| a.id == slug)
                {
                    let ca = CustomAnimeMeta {
                        id: slug.clone(),
                        title: if parsed_up.title.is_empty() { slug.replace('-', " ") } else { parsed_up.title.clone() },
                        jp_title: String::new(),
                        subtitle: "Imported Media".into(),
                        accent: "#B49DE0".into(),
                        media_type: String::new(),
                    };
                    if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                        data.custom_anime.push(ca);
                    }) {
                        return respond_err(req, 500, &format!("Failed saving profile: {}", e));
                    }
                }
                slug
            };

            let dir = st.media_root.join(&anime_id);
            let _ = fs::create_dir_all(&dir);
            // SG-003: Pass full relative path, preserve parent season prefixes, and refuse ambiguous overwrites
            let (_parsed_final, final_fname) = match resolve_bulk_upload_target(&rel_path, &filename, &dir) {
                Ok(v) => v,
                Err((code, msg)) => return respond_err(req, code, &msg),
            };
            let target = dir.join(&final_fname);
            if let Err(e) = fs::write(&target, &bytes) {
                return respond_err(req, 500, &format!("Failed writing file: {}", e));
            }
            if !skip_rescan {
                st.rescan();
            }
            let title = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone())
                .unwrap_or_else(|| anime_id.clone());
            let lib = if skip_rescan {
                None
            } else {
                Some(st.library.clone())
            };
            let is_med = crate::media_parser::is_media_path(&target)
                || crate::media_parser::is_subtitle_path(&target)
                || crate::media_parser::is_archive_path(&target);
            (st.app_root.clone(), anime_id, final_fname, title, lib, is_med)
        };

        // Only record media/archive files as acquisition pipeline jobs — standalone subtitle uploads
        // attach directly to existing episodes without spawning fake anime acquisition jobs!
        if !is_sub_upload {
            let up_job_id = format!("upload-{}", resolved_anime_id);
            let fsz_up = bytes.len() as u64;
            let has_job = crate::pipeline::load_jobs(&app_root_up)
                .iter()
                .any(|j| j.id.eq_ignore_ascii_case(&up_job_id));
            if !has_job {
                let mut pjob = crate::pipeline::PipelineJob::new(
                    up_job_id.clone(),
                    "upload",
                    &anime_title,
                    &resolved_anime_id,
                );
                pjob.set_stage("acquire", "done", "Uploaded via browser", None);
                crate::pipeline::upsert_job(&app_root_up, pjob);
            }
            let sname_c = saved_name.clone();
            crate::pipeline::update_job(&app_root_up, &up_job_id, |j| {
                let it = find_or_insert_job_item(j, &sname_c, None);
                it.file_size = fsz_up;
                it.acquire = crate::pipeline::ItemStageCell::done(format!("Uploaded ({:.1} MB)", fsz_up as f64 / 1_048_576.0));
                j.total_bytes = j.total_bytes.saturating_add(fsz_up);
                j.completed_bytes = j.completed_bytes.saturating_add(fsz_up);
                j.set_stage("acquire", "done", format!("{} file(s) uploaded", j.items.len()), None);
            });

            if !skip_rescan && is_media_file {
                let opts = PipelineRunOpts {
                    job_id: Some(up_job_id),
                    is_final_window: true,
                    ..Default::default()
                };
                spawn_pipeline_for_series(&state_arc, resolved_anime_id.clone(), opts);
            }
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "saved": saved_name,
                "anime_id": resolved_anime_id,
                "anime_title": anime_title,
                "bytes": bytes.len(),
                "library": library_opt,
            }),
        );
        return;
    }

    // POST /api/upload/bulk-finalize — Triggers the full 9-stage pipeline for EVERY series touched in a multi-file upload!
    if method == Method::Post && path_only == "/api/upload/bulk-finalize" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let mut series_ids: Vec<String> = parsed
            .get("series_ids")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().and_then(safe_segment))
                    .collect()
            })
            .unwrap_or_default();
        series_ids.sort();
        series_ids.dedup();
        let lib = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            st.library.clone()
        };
        for sid in &series_ids {
            let opts = PipelineRunOpts {
                job_id: Some(format!("upload-{}", sid)),
                is_final_window: true,
                ..Default::default()
            };
            spawn_pipeline_for_series(&state_arc, sid.clone(), opts);
        }
        respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "triggered": series_ids, "library": lib }),
        );
        return;
    }

    // POST /api/anime/{id}/upload-sub — Seamless 1-click JP subtitle attach (.srt/.ass/.ssa/.vtt or .zip archive!)
    // Matches exact episode video stem, rejects bitmap-only .sup/.idx archives clearly, NEVER creates a fake anime title!
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/upload-sub")
    {
        let id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/upload-sub");
        let Some(anime_id) = safe_segment(id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        // SEC-006: verify target series exists BEFORE reading or decompressing any upload bytes!
        let series_exists = {
            let st = state_arc.lock().unwrap();
            st.library.iter().any(|a| a.id == anime_id)
        };
        if !series_exists {
            return respond_err(req, 404, "Series not found in library");
        }
        let header_val = |name: &'static str| -> String {
            req.headers()
                .iter()
                .find(|h| h.field.equiv(name))
                .map(|h| h.value.as_str().to_string())
                .unwrap_or_default()
        };
        let raw_name = percent_decode_str(&header_val("X-Filename"))
            .decode_utf8()
            .map(|c| c.into_owned())
            .unwrap_or_else(|_| header_val("X-Filename"));
        let Some(filename) = safe_segment(&raw_name) else {
            return respond_err(req, 400, "Missing or invalid X-Filename header");
        };
        let explicit_ep_id = query
            .split('&')
            .find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == "episode_id" {
                    percent_decode_str(v).decode_utf8().ok().map(|s| s.trim().to_string())
                } else {
                    None
                }
            })
            .or_else(|| {
                let h = header_val("X-Episode-Id");
                if h.trim().is_empty() { None } else { Some(h.trim().to_string()) }
            })
            .filter(|s| !s.is_empty());

        let sub_rel_path = percent_decode_str(&header_val("X-RelPath"))
            .decode_utf8()
            .map(|c| c.into_owned())
            .unwrap_or_default();
        let batch_count: Option<usize> = header_val("X-Batch-Count")
            .trim()
            .parse::<usize>()
            .ok()
            .or_else(|| header_val("X-File-Count").trim().parse::<usize>().ok());

        // Validate subtitle format & episode constraints BEFORE reading upload body bytes
        let lower_fn = filename.to_ascii_lowercase();
        if lower_fn.ends_with(".sup") || lower_fn.ends_with(".sub") || lower_fn.ends_with(".idx") {
            return respond_err(
                req,
                400,
                "Bitmap image subtitles (.sup/.sub/.idx) cannot be tokenized — upload text Japanese subtitles (.srt, .ass, or .vtt).",
            );
        }
        let is_zip = lower_fn.ends_with(".zip");
        // SG-015: episode-specific upload must reject archives and multi-file batches immediately!
        if explicit_ep_id.is_some() && is_zip {
            return respond_err(
                req,
                400,
                "Episode-specific subtitle upload requires a single subtitle file (.srt, .ass, .ssa, or .vtt); upload .zip archives at the series level.",
            );
        }
        if explicit_ep_id.is_some() && batch_count.unwrap_or(1) > 1 {
            return respond_err(
                req,
                400,
                "Episode-specific subtitle upload only allows one unambiguous subtitle file at a time.",
            );
        }
        let single_ext = if is_zip {
            None
        } else if lower_fn.ends_with(".srt") {
            Some("srt")
        } else if lower_fn.ends_with(".ass") {
            Some("ass")
        } else if lower_fn.ends_with(".ssa") {
            Some("ssa")
        } else if lower_fn.ends_with(".vtt") {
            Some("vtt")
        } else {
            return respond_err(
                req,
                400,
                "Unsupported subtitle format — upload .srt, .ass, .ssa, .vtt, or a .zip containing text subtitles.",
            );
        };

        // SEC-006: enforce raw upload body cap before reading / decompressing
        if let Some(content_len) = req.body_length() {
            if content_len > MAX_SUB_UPLOAD_BYTES {
                return respond_err(
                    req,
                    413,
                    &format!(
                        "Subtitle upload exceeds maximum allowed size ({} MiB)",
                        MAX_SUB_UPLOAD_BYTES / (1024 * 1024)
                    ),
                );
            }
        }
        let mut bytes = Vec::new();
        if let Err(e) = req
            .as_reader()
            .take((MAX_SUB_UPLOAD_BYTES as u64).saturating_add(1))
            .read_to_end(&mut bytes)
        {
            return respond_err(req, 400, &format!("Subtitle upload read failed: {}", e));
        }
        if bytes.len() > MAX_SUB_UPLOAD_BYTES {
            return respond_err(
                req,
                413,
                &format!(
                    "Subtitle upload exceeds maximum allowed size ({} MiB)",
                    MAX_SUB_UPLOAD_BYTES / (1024 * 1024)
                ),
            );
        }
        if bytes.is_empty() {
            return respond_err(req, 400, "Uploaded subtitle file is empty");
        }

        // Extract text subtitle entries from raw .srt/.ass/.ssa/.vtt OR from a budget-enforced .zip archive
        let extracted_subs: Vec<(String, String, Vec<u8>)> = if is_zip {
            match extract_subtitles_from_zip(&bytes) {
                Ok(subs) => subs,
                Err((code, msg)) => return respond_err(req, code, &msg),
            }
        } else {
            let ext = single_ext.unwrap();
            let full_sub_rel = compose_bulk_rel_path(&sub_rel_path, &filename);
            vec![(full_sub_rel, ext.to_string(), bytes)]
        };

        let (attached, library, app_root_sub, all_subs_present) = {
            let mut st = state_arc.lock().unwrap();
            let Some(series) = st.library.iter().find(|a| a.id == anime_id).cloned() else {
                return respond_err(req, 404, "Series not found in library");
            };
            let series_dir = st.media_root.join(&anime_id);
            let attached_list = match stage_and_commit_subtitles(
                &series_dir,
                &series.episodes,
                &extracted_subs,
                explicit_ep_id.as_deref(),
                is_zip,
                batch_count,
            ) {
                Ok(list) => list,
                Err((code, msg)) => return respond_err(req, code, &msg),
            };

            st.rescan();
            let all_present = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|s| !s.episodes.iter().any(|e| e.available && !e.has_subtitles))
                .unwrap_or(false);
            (attached_list, st.library.clone(), st.app_root.clone(), all_present)
        };

        // Clear SUB_MISSING diagnostics ONLY when repaired episodes eliminate the missing-subtitle state (SG-016)
        for job in crate::pipeline::load_jobs(&app_root_sub) {
            if job.resolved_series_id == anime_id {
                let jid = job.id.clone();
                let att_cnt = attached.len();
                let repaired_eps: HashSet<String> = attached
                    .iter()
                    .filter_map(|v| v["episode_id"].as_str().map(|s| s.to_string()))
                    .collect();
                crate::pipeline::update_job(&app_root_sub, &jid, |j| {
                    if all_subs_present {
                        j.diagnostics.retain(|d| d.code != "SUB_MISSING");
                    } else {
                        for d in &mut j.diagnostics {
                            if d.code == "SUB_MISSING" {
                                d.affected_items.retain(|name| {
                                    !repaired_eps.iter().any(|eid| name.contains(eid))
                                });
                            }
                        }
                        j.diagnostics.retain(|d| {
                            d.code != "SUB_MISSING" || !d.affected_items.is_empty()
                        });
                    }
                    j.push_event("info", "subtitles", Some(anime_id.clone()), format!("Manually attached {} JP subtitle file(s)", att_cnt));
                });
            }
        }

        // Trigger clean background tokenization + lemma index refresh without creating any new anime job
        let st_bg = Arc::clone(&state_arc);
        let aid_bg = anime_id.clone();
        thread::spawn(move || {
            let (series_opt, media_root, morph_arc, jm_arc, nm_arc) = {
                let st = st_bg.lock().unwrap();
                (
                    st.library.iter().find(|a| a.id == aid_bg).cloned(),
                    st.media_root.clone(),
                    Arc::clone(&st.morph),
                    Arc::clone(&st.jmdict),
                    Arc::clone(&st.jmnedict),
                )
            };
            if let Some(series) = series_opt {
                let mp_g = morph_arc.lock().unwrap();
                let jm_g = jm_arc.lock().unwrap();
                let nm_g = nm_arc.lock().unwrap();
                if let Some(ref mp) = *mp_g {
                    let sdir = media_root.join(&series.id);
                    let tdir = sdir.join(".tokens");
                    let _ = fs::create_dir_all(&tdir);
                    for ep in &series.episodes {
                        if let Some(ref sub_rel) = ep.subtitle_file {
                            let sp = sdir.join(sub_rel);
                            if let Ok(cues) = crate::subs::load_subtitles(&sp) {
                                let tokenized: Vec<serde_json::Value> = cues
                                    .iter()
                                    .map(|c| {
                                        let toks = mp.tokenize_line_full(&c.text, jm_g.as_ref(), nm_g.as_ref(), None);
                                        serde_json::json!({
                                            "start": c.start,
                                            "end": c.end,
                                            "text": c.text,
                                            "tokens": toks,
                                        })
                                    })
                                    .collect();
                                let cache_obj = serde_json::json!({
                                    "version": 6,
                                    "cue_count": tokenized.len(),
                                    "cues": tokenized,
                                });
                                if let Ok(txt) = serde_json::to_string(&cache_obj) {
                                    let _ = fs::write(tdir.join(format!("{}.json", ep.id)), txt);
                                }
                            }
                        }
                    }
                }
            }
            let app_root_bg = st_bg.lock().unwrap().app_root.clone();
            crate::oracle::spawn_background_oracle_bake(&app_root_bg, &aid_bg);
        });

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "anime_id": anime_id,
                "attached": attached,
                "library": library,
            }),
        );
        return;
    }

    // POST /api/anime/{id}/upload (upload MP3 or cover file straight to disk)
    if method == Method::Post
        && path_only.starts_with("/api/anime/")
        && path_only.ends_with("/upload")
    {
        let id = path_only
            .trim_start_matches("/api/anime/")
            .trim_end_matches("/upload");
        let Some(anime_id) = safe_segment(id) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let raw_name = req
            .headers()
            .iter()
            .find(|h| h.field.equiv("X-Filename"))
            .map(|h| h.value.as_str().to_string())
            .unwrap_or_default();
        let Some(filename) = safe_segment(&raw_name) else {
            return respond_err(req, 400, "Missing or invalid X-Filename header");
        };
        let mut bytes = Vec::new();
        if let Err(e) = req.as_reader().read_to_end(&mut bytes) {
            return respond_err(req, 400, &format!("Upload read failed: {}", e));
        }
        let target = {
            let st = state_arc.lock().unwrap();
            let dir = st.media_root.join(&anime_id);
            let _ = fs::create_dir_all(&dir);
            dir.join(&filename)
        };
        if let Err(e) = fs::write(&target, &bytes) {
            return respond_err(req, 500, &format!("Failed writing file: {}", e));
        }
        let library = {
            let mut st = state_arc.lock().unwrap();
            st.rescan();
            st.library.clone()
        };
        respond_json(
            req,
            200,
            &serde_json::json!({ "saved": filename, "bytes": bytes.len(), "library": library }),
        );
        return;
    }

    // POST /api/playlists (create)
    if method == Method::Post && path_only == "/api/playlists" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: PlaylistReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        if parsed.name.trim().is_empty() {
            return respond_err(req, 400, "Playlist name is required");
        }
        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        let pl = Playlist {
            id: format!("pl-{}", now_ms),
            name: parsed.name.trim().to_string(),
            description: parsed.description.trim().to_string(),
            items: parsed.items,
        };
        let playlists = {
            let mut st = state_arc.lock().unwrap();
            match st.mutate_account_data(&caller_acct_id, |data| {
                data.playlists.push(pl.clone());
                data.playlist_updated_at.insert(pl.id.clone(), now_ms);
                data.deleted_playlist_ids.remove(&pl.id);
                data.playlists.clone()
            }) {
                Ok(pls) => pls,
                Err(e) => return respond_err(req, 500, &format!("Failed saving playlist: {}", e)),
            }
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(
            req,
            200,
            &serde_json::json!({ "playlist": pl, "playlists": playlists }),
        );
        return;
    }

    // PUT /api/playlists/{id}
    if method == Method::Put && path_only.starts_with("/api/playlists/") {
        let id = path_only.trim_start_matches("/api/playlists/");
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: PlaylistReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let playlists = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            if !st.user_ref(&caller_acct_id).data.playlists.iter().any(|p| p.id == id) {
                return respond_err(req, 404, "Playlist not found");
            }
            let now_ms = timeutil::now_unix_millis().max(0) as u64;
            match st.mutate_account_data(&caller_acct_id, |data| {
                if let Some(pl) = data.playlists.iter_mut().find(|p| p.id == id) {
                    if !parsed.name.trim().is_empty() {
                        pl.name = parsed.name.trim().to_string();
                    }
                    pl.description = parsed.description.trim().to_string();
                    pl.items = parsed.items;
                    let prev = data.playlist_updated_at.get(id).copied().unwrap_or(0);
                    data.playlist_updated_at
                        .insert(id.to_string(), now_ms.max(prev.saturating_add(1)));
                }
                data.playlists.clone()
            }) {
                Ok(pls) => pls,
                Err(e) => return respond_err(req, 500, &format!("Failed saving playlist: {}", e)),
            }
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(req, 200, &serde_json::json!({ "playlists": playlists }));
        return;
    }

    // DELETE /api/playlists/{id}
    if method == Method::Delete && path_only.starts_with("/api/playlists/") {
        let id = path_only.trim_start_matches("/api/playlists/");
        let playlists = {
            let mut st = state_arc.lock().unwrap();
            let now_ms = timeutil::now_unix_millis().max(0) as u64;
            match st.mutate_account_data(&caller_acct_id, |data| {
                data.playlists.retain(|p| p.id != id);
                let prev_upd = data.playlist_updated_at.get(id).copied().unwrap_or(0);
                let prev_del = data.deleted_playlist_ids.get(id).copied().unwrap_or(0);
                let del_ts = now_ms.max(prev_upd.max(prev_del).saturating_add(1));
                data.deleted_playlist_ids.insert(id.to_string(), del_ts);
                data.playlists.clone()
            }) {
                Ok(pls) => pls,
                Err(e) => return respond_err(req, 500, &format!("Failed deleting playlist: {}", e)),
            }
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(req, 200, &serde_json::json!({ "playlists": playlists }));
        return;
    }

    // POST /api/session/start
    if method == Method::Post && path_only == "/api/session/start" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: SessionStartReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };

        // Close any previous active session cleanly first (strictly scoped to caller_acct_id!)
        let _ = stop_active_session_internal(&state_arc, Some(&caller_acct_id), None);

        let (anime_title, episode_title, playlist_name, cfg, party_members) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let sanitized_party = sanitize_couch_party_members(&st, &caller_acct_id, &parsed.party_members);
            if parsed.anime_id == "yt" {
                let yt_vid = st.youtube.videos.iter().find(|v| v.id == parsed.episode_id);
                let feed_vid = st
                    .user_ref(&caller_acct_id)
                    .yt_cat_cache
                    .values()
                    .flat_map(|(list, _)| list.iter())
                    .find(|v| v.id == parsed.episode_id);
                let ch = yt_vid
                    .map(|v| v.channel.as_str())
                    .filter(|s| !s.is_empty())
                    .or_else(|| feed_vid.map(|v| v.channel.as_str()).filter(|s| !s.is_empty()))
                    .unwrap_or("YouTube");
                let title = yt_vid
                    .map(|v| v.title.clone())
                    .or_else(|| feed_vid.map(|v| v.title.clone()))
                    .unwrap_or_else(|| parsed.episode_id.clone());
                (
                    format!("YT · {}", ch),
                    title,
                    None,
                    st.user_ref(&caller_acct_id).data.config.clone(),
                    sanitized_party,
                )
            } else {
                let anime = st.library.iter().find(|a| a.id == parsed.anime_id);
                let anime_title = anime
                    .map(|a| a.title.clone())
                    .unwrap_or_else(|| parsed.anime_id.clone());
                let episode_title = anime
                    .and_then(|a| a.episodes.iter().find(|e| e.id == parsed.episode_id))
                    .map(|e| format!("Ep {:02}: {}", e.number, e.title))
                    .unwrap_or_else(|| parsed.episode_id.clone());
                let playlist_name = parsed.playlist_id.as_ref().and_then(|pid| {
                    st.user_ref(&caller_acct_id).data
                        .playlists
                        .iter()
                        .find(|p| &p.id == pid)
                        .map(|p| p.name.clone())
                });
                (anime_title, episode_title, playlist_name, st.user_ref(&caller_acct_id).data.config.clone(), sanitized_party)
            }
        };

        let started_at = timeutil::now_utc_rfc3339();
        let toggl_wid = cfg.toggl_workspace_id;

        // Airgapped: NEVER call Toggl API on play/pause! Sessions accumulate locally and
        // batch-commit on the 15-minute cycle or when closing the app.
        let session = ActiveSession {
            id: format!("ses-{}", timeutil::now_unix_millis()),
            anime_id: parsed.anime_id,
            anime_title,
            episode_id: parsed.episode_id,
            episode_title,
            playlist_id: parsed.playlist_id,
            playlist_name,
            started_at,
            toggl_entry_id: None,
            toggl_workspace_id: toggl_wid,
            toggl_live: false,
            toggl_error: None,
            words_looked_up: 0,
            words_marked_known: 0,
            looked_up_words: Vec::new(),
            learning_words: Vec::new(),
            known_words: Vec::new(),
            pending_secs: 0,
            pending_started_at: None,
            committed_secs: 0,
            chunk_seq: 0,
            last_checkpoint_seq: None,
            party_members,
        };

        let (history, stats) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            st.user_mut(&caller_acct_id).active_session = Some(session.clone());
            (st.user_ref(&caller_acct_id).data.history.clone(), st.compute_stats_for(&caller_acct_id))
        };

        respond_json(
            req,
            200,
            &serde_json::json!({
                "active_session": session,
                "history": history,
                "stats": stats,
            }),
        );
        return;
    }

    // POST /api/session/stop (also supports live periodic checkpoint=true without clearing active_session!)
    if method == Method::Post && path_only == "/api/session/stop" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let parsed: SessionStopReq = serde_json::from_str(&body).unwrap_or_default();
        let logged = stop_active_session_internal(&state_arc, Some(&caller_acct_id), Some(&parsed));
        let (history, stats, active_sess) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            (st.user_ref(&caller_acct_id).data.history.clone(), st.compute_stats_for(&caller_acct_id), st.user_ref(&caller_acct_id).active_session.clone())
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "logged": logged,
                "active_session": active_sess,
                "history": history,
                "stats": stats,
            }),
        );
        return;
    }

    // POST /api/history/{id}/sync-toggl
    if method == Method::Post
        && path_only.starts_with("/api/history/")
        && path_only.ends_with("/sync-toggl")
    {
        let id = path_only
            .trim_start_matches("/api/history/")
            .trim_end_matches("/sync-toggl");
        let (entry_opt, cfg) = {
            let mut st = state_arc.lock().unwrap();
            if !st.ensure_loaded_account(&caller_acct_id) {
                return respond_err(req, 500, "Failed to persist account data: account not found");
            }
            let needs_migration = {
                let u = st.user_ref(&caller_acct_id);
                let mut seen = HashSet::with_capacity(u.data.history.len());
                u.data.history.iter().any(|h| !seen.insert(h.id.as_str()))
            };
            if needs_migration {
                if let Err(e) = st.mutate_account_data(&caller_acct_id, |data| {
                    crate::cloud_sync::migrate_duplicate_history_ids(&mut data.history, &data.deleted_history_ids);
                }) {
                    return respond_err(req, 500, &format!("Failed to persist account data: {}", e));
                }
            }
            let e = st.user_ref(&caller_acct_id).data.history.iter().find(|h| h.id == id).cloned();
            (e, st.user_ref(&caller_acct_id).data.config.clone())
        };
        let Some(entry) = entry_opt else {
            return respond_err(req, 404, "History entry not found");
        };
        if cfg.toggl_api_token.trim().is_empty() {
            return respond_err(req, 400, "Add your Toggl API token in Settings first.");
        }
        let Some(wid) = cfg.toggl_workspace_id else {
            return respond_err(req, 400, "Select a Toggl workspace in Settings first.");
        };

        let desc = build_toggl_description(&cfg, &entry.anime_title, &entry.episode_title);
        let tags = build_toggl_tags(&cfg, &entry.anime_title);
        match toggl::create_completed_entry(
            &cfg.toggl_api_token,
            wid,
            cfg.toggl_project_id,
            &desc,
            &tags,
            &entry.started_at,
            &entry.ended_at,
            entry.duration_secs,
        ) {
            Ok(eid) => {
                let history = {
                    let mut st = state_arc.lock().unwrap();
                    match st.mutate_account_data(&caller_acct_id, |data| {
                        if let Some(h) = data.history.iter_mut().find(|h| h.id == id) {
                            h.toggl_entry_id = Some(eid);
                            h.toggl_synced = true;
                            h.toggl_error = None;
                        }
                        data.history.clone()
                    }) {
                        Ok(h) => h,
                        Err(e) => return respond_err(req, 500, &format!("Failed saving history sync state: {}", e)),
                    }
                };
                respond_json(
                    req,
                    200,
                    &serde_json::json!({ "synced": true, "toggl_entry_id": eid, "history": history }),
                );
            }
            Err(e) => {
                {
                    let mut st = state_arc.lock().unwrap();
                    let _ = st.mutate_account_data(&caller_acct_id, |data| {
                        if let Some(h) = data.history.iter_mut().find(|h| h.id == id) {
                            h.toggl_error = Some(e.clone());
                        }
                    });
                }
                respond_err(req, 502, &e);
            }
        }
        return;
    }

    // DELETE /api/history/{id}
    if method == Method::Delete && path_only.starts_with("/api/history/") {
        let id = path_only.trim_start_matches("/api/history/");
        let (history, stats) = {
            let mut st = state_arc.lock().unwrap();
            match st.mutate_account_data(&caller_acct_id, |data| {
                // SG-021: ensure any legacy colliding IDs are migrated before deleting by unique row id
                crate::cloud_sync::migrate_duplicate_history_ids(&mut data.history, &data.deleted_history_ids);
                data.history.retain(|h| h.id != id);
                data.deleted_history_ids.insert(id.to_string());
                data.history.clone()
            }) {
                Ok(h) => (h, st.compute_stats_for(&caller_acct_id)),
                Err(e) => return respond_err(req, 500, &format!("Failed deleting history entry: {}", e)),
            }
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(
            req,
            200,
            &serde_json::json!({ "history": history, "stats": stats }),
        );
        return;
    }

    // PUT /api/config
    if method == Method::Put && path_only == "/api/config" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let is_local_req = auth::is_local_request(&req);
        let upd: ConfigUpdateReq = match serde_json::from_str(&body) {
            Ok(u) => u,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        // SEC-001: host-owned Cloudflare Worker sync URL & secret cannot be mutated by non-owner accounts.
        let mut validated_cloud_url: Option<String> = None;
        if let Some(ref curl) = upd.cloud_sync_url {
            if !is_cloud_sync_host_owner(&caller_acct_id, is_local_req, engine_unlocked) {
                return respond_err(req, 403, "Cloud sync URL is host-owned and cannot be modified by this account");
            }
            let clean = curl.trim().trim_end_matches('/').to_string();
            if !clean.is_empty() {
                if let Err(e) = cloud_sync::resolve_and_validate_outbound_public_url(&clean) {
                    return respond_err(req, 400, &format!("Invalid cloud sync URL: {}", e));
                }
            }
            validated_cloud_url = Some(clean);
        }
        if let Some(ref csec) = upd.cloud_sync_secret {
            if !csec.trim().is_empty()
                && !is_cloud_sync_host_owner(&caller_acct_id, is_local_req, engine_unlocked)
            {
                return respond_err(req, 403, "Cloud sync secret is host-owned and cannot be modified by this account");
            }
        }
        let pub_cfg = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let prev_data = st.user_ref(&caller_acct_id).data.clone();
            let prev_host_gem = st.host_gemini_api_key.clone();
            let prev_host_cloud = st.host_cloud_sync_url.clone();
            let prev_cloud_sec = st.cloud_sync_secret.clone();
            let prev_jimaku = st.jimaku_api_key.clone();
            let mut new_host_gem: Option<String> = None;
            {
                let c = &mut st.user_mut(&caller_acct_id).data.config;
                if upd.clear_toggl_token {
                    c.toggl_api_token.clear();
                } else if let Some(tok) = upd.toggl_api_token {
                    if !tok.trim().is_empty() {
                        c.toggl_api_token = tok.trim().to_string();
                    }
                }
                if let Some(gkey) = upd.gemini_api_key {
                    if !gkey.trim().is_empty() {
                        let clean = gkey.trim().to_string();
                        c.gemini_api_key = clean.clone();
                        new_host_gem = Some(clean);
                    }
                }
                if let Some(tm) = upd.tracking_mode {
                    c.tracking_mode = if tm == "toggl" { "toggl".into() } else { "builtin".into() };
                }
                if let Some(ob) = upd.onboarded {
                    c.onboarded = ob;
                }
                if let Some(prefs) = upd.prefs {
                    c.prefs = prefs;
                }
            }
            if let Some(clean) = new_host_gem {
                st.host_gemini_api_key = clean;
            }
            let c = &mut st.user_mut(&caller_acct_id).data.config;
            if let Some(wid) = upd.toggl_workspace_id {
                c.toggl_workspace_id = Some(wid);
            }
            if let Some(wn) = upd.toggl_workspace_name {
                c.toggl_workspace_name = wn;
            }
            if upd.clear_toggl_project {
                c.toggl_project_id = None;
                c.toggl_project_name.clear();
            } else if let Some(pid) = upd.toggl_project_id {
                c.toggl_project_id = Some(pid);
            }
            if let Some(pn) = upd.toggl_project_name {
                c.toggl_project_name = pn;
            }
            if let Some(tags) = upd.toggl_tags {
                c.toggl_tags = tags;
            }
            if let Some(ta) = upd.toggl_tag_anime {
                c.toggl_tag_anime = ta;
            }
            if let Some(auto) = upd.toggl_auto_sync {
                c.toggl_auto_sync = auto;
            }
            if let Some(min_s) = upd.toggl_min_seconds {
                c.toggl_min_seconds = min_s.min(600);
            }
            if let Some(tpl) = upd.description_template {
                c.description_template = tpl;
            }
            if let Some(goal) = upd.daily_goal_minutes {
                c.daily_goal_minutes = goal.clamp(5, 720);
            }
            if let Some(clean) = validated_cloud_url {
                c.cloud_sync_url = clean.clone();
                if !clean.is_empty() {
                    st.host_cloud_sync_url = clean;
                } else {
                    st.host_cloud_sync_url.clear();
                }
            }
            if let Some(csec) = upd.cloud_sync_secret {
                if !csec.trim().is_empty() {
                    st.cloud_sync_secret = csec.trim().to_string();
                }
            }
            if upd.clear_jimaku_key {
                st.jimaku_api_key.clear();
            } else if let Some(jkey) = upd.jimaku_api_key {
                if !jkey.trim().is_empty() {
                    st.jimaku_api_key = jkey.trim().to_string();
                }
            }
            if let Some(tabs) = upd.yt_tabs {
                st.user_mut(&caller_acct_id).data.config.yt_tabs = tabs;
            }
            if let Some(mut anki_cfg) = upd.anki {
                if anki_cfg.url.trim().is_empty() {
                    anki_cfg.url = "http://127.0.0.1:8765".to_string();
                } else {
                    anki_cfg.url = anki_cfg.url.trim().trim_end_matches('/').to_string();
                }
                if anki_cfg.deck.trim().is_empty() {
                    anki_cfg.deck = "Sango::Mining".to_string();
                }
                if anki_cfg.note_type.trim().is_empty() {
                    anki_cfg.note_type = "Sango Mining".to_string();
                }
                if anki_cfg.maturity_days == 0 {
                    anki_cfg.maturity_days = 21;
                } else {
                    anki_cfg.maturity_days = anki_cfg.maturity_days.clamp(1, 365);
                }
                if !matches!(anki_cfg.card_mode.as_str(), "reading" | "audio" | "random") {
                    anki_cfg.card_mode = "reading".to_string();
                }
                anki_cfg.audio_card_ratio = anki_cfg.audio_card_ratio.min(100);
                st.user_mut(&caller_acct_id).data.config.anki = anki_cfg;
            }
            if let Err(e) = st.try_save_account(&caller_acct_id) {
                st.user_mut(&caller_acct_id).data = prev_data;
                st.host_gemini_api_key = prev_host_gem;
                st.host_cloud_sync_url = prev_host_cloud;
                st.cloud_sync_secret = prev_cloud_sec;
                st.jimaku_api_key = prev_jimaku;
                return respond_err(req, 500, &format!("Failed saving config: {}", e));
            }
            st.public_config_for(&caller_acct_id)
        };
        respond_json(req, 200, &serde_json::json!({ "config": pub_cfg }));
        return;
    }
    respond_err(req, 404, "Not found");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use zip::write::SimpleFileOptions;

    fn make_deflated_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zw = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            zw.start_file(*name, opts).unwrap();
            zw.write_all(data).unwrap();
        }
        zw.finish().unwrap().into_inner()
    }

    #[test]
    fn state_payload_matches_public_contract_after_edits() {
        let root = std::env::temp_dir().join(format!("sango-state-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let mut st = SharedState::load_with_opts(&root, true);
        let id = "default";
        for unlocked in [false, true] {
            let actual: serde_json::Value = serde_json::from_slice(&state_bytes(&st, id, unlocked)).unwrap();
            let expected = serde_json::json!({
                "config": st.public_config_for(id),
                "library": st.library,
                "playlists": st.user_ref(id).data.playlists,
                "history": st.user_ref(id).data.history,
                "active_session": st.user_ref(id).active_session,
                "stats": st.compute_stats_for(id),
                "media_root": st.media_root.to_string_lossy(),
                "whisper_ready": false,
                "vocab": st.user_ref(id).vocab,
                "vocab_rev": st.vocab_rev(id),
                "library_rev": st.library_rev,
                "progress": st.user_ref(id).data.progress,
                "anki_card_counts": st.user_ref(id).data.anki_card_counts,
                "ingest_jobs": st.ingest_jobs,
                "youtube": st.youtube.videos,
                "active_account": st.public_account_for(id),
                "accounts": st.public_accounts(),
                "engine_unlocked": unlocked,
            });
            assert_eq!(actual, expected);
            let u = st.user_mut(id);
            u.vocab.set_status("食べる", "known");
            u.data.progress.insert("show/ep".into(), EpisodeProgress::default());
            u.data.anki_card_counts.insert("show".into(), 5);
            u.data.config.gemini_api_key = "never on wire".into();
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn sec006_rejects_1000x_zip_bomb_with_413_before_allocating() {
        // 1) 2 MiB of repeating bytes compresses ~1,000x into ~2 KiB -> exceeds MAX_ZIP_COMPRESSION_RATIO (100x)
        let bomb_2m = vec![b'0'; 2 * 1024 * 1024];
        let zip_ratio_bomb = make_deflated_zip(&[("ep01.srt", &bomb_2m)]);
        assert!(
            zip_ratio_bomb.len() < 16 * 1024,
            "expected >100x compression ratio for zip bomb, got {} bytes",
            zip_ratio_bomb.len()
        );
        let err = extract_subtitles_from_zip(&zip_ratio_bomb)
            .expect_err("1,000x ratio ZIP bomb must be rejected");
        assert_eq!(err.0, 413, "expected 413 Payload Too Large, got {:?}", err);

        // 2) 5 MiB of repeating bytes exceeds both MAX_ZIP_ENTRY_EXPANDED_BYTES (4 MiB) and ratio cap
        let bomb_5m = vec![b'A'; 5 * 1024 * 1024];
        let zip_size_bomb = make_deflated_zip(&[("ep01.srt", &bomb_5m)]);
        let err2 = extract_subtitles_from_zip(&zip_size_bomb)
            .expect_err("oversized ZIP entry must be rejected");
        assert_eq!(err2.0, 413, "expected 413 Payload Too Large, got {:?}", err2);

        // 3) Archive with MAX_ZIP_ENTRIES + 1 entries must be rejected with 413
        let names: Vec<String> = (0..=MAX_ZIP_ENTRIES).map(|i| format!("ep{:03}.srt", i)).collect();
        let tiny = b"1\n00:00:01,000 --> 00:00:02,000\nhello\n";
        let many_entries: Vec<(&str, &[u8])> = names.iter().map(|n| (n.as_str(), tiny.as_slice())).collect();
        let zip_many = make_deflated_zip(&many_entries);
        let err3 = extract_subtitles_from_zip(&zip_many)
            .expect_err("too many ZIP entries must be rejected");
        assert_eq!(err3.0, 413, "expected 413 Payload Too Large, got {:?}", err3);

        // 4) Legitimate Japanese .srt inside .zip still extracts cleanly
        let legit = "1\n00:00:01,000 --> 00:00:03,000\nおはようございます。\n".as_bytes();
        let zip_ok = make_deflated_zip(&[("Season 1/01.srt", legit)]);
        let extracted = extract_subtitles_from_zip(&zip_ok).expect("valid subtitle zip must succeed");
        assert_eq!(extracted.len(), 1);
        assert_eq!(extracted[0].0, "Season 1/01.srt");
        assert_eq!(extracted[0].1, "srt");
        assert_eq!(extracted[0].2, legit);
    }

    #[test]
    fn ui002_progress_completion_idempotency_dedupes_retries_and_allows_genuine_replay() {
        let uniq = format!(
            "sango_ui002_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let dir = std::env::temp_dir().join(&uniq);
        fs::create_dir_all(&dir).unwrap();
        let mut st = SharedState::load(&dir);

        // Verify payload deserialization with and without optional completion_key
        let p_legacy: ProgressUpdateWithKey = serde_json::from_str(
            r#"{"anime_id":"yt","episode_id":"ep1","position_secs":0,"duration_secs":100,"completed":true}"#,
        )
        .unwrap();
        assert!(p_legacy.base.completed);
        assert!(p_legacy.completion_key.is_none());

        let p_keyed: ProgressUpdateWithKey = serde_json::from_str(
            r#"{"anime_id":"yt","episode_id":"ep1","position_secs":0,"duration_secs":100,"completed":true,"completion_key":"run-1"}"#,
        )
        .unwrap();
        assert_eq!(p_keyed.completion_key.as_deref(), Some("run-1"));

        let t0 = std::time::Instant::now();
        let ep_legacy = format!("legacy_{}", uniq);

        // 1) Legacy caller (no completion_key): duplicate retry within window stays at 1
        let (e1, dup1) = apply_progress_update(&mut st, "default", "yt", &ep_legacy, 0.0, 100.0, true, None, t0).unwrap();
        assert_eq!(e1.completions, 1);
        assert!(!dup1);

        let (e2, dup2) = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_legacy,
            0.0,
            100.0,
            true,
            None,
            t0 + std::time::Duration::from_secs(2),
        )
        .unwrap();
        assert_eq!(e2.completions, 1, "duplicate legacy completion must not double-count");
        assert!(dup2);

        // Racing near-end non-completed heartbeat must NOT clear legacy dedupe guard
        let _ = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_legacy,
            98.0,
            100.0,
            false,
            None,
            t0 + std::time::Duration::from_secs(3),
        )
        .unwrap();
        let (e2b, dup2b) = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_legacy,
            0.0,
            100.0,
            true,
            None,
            t0 + std::time::Duration::from_secs(4),
        )
        .unwrap();
        assert_eq!(e2b.completions, 1);
        assert!(dup2b);

        // Genuine playback restart (mid-episode progress) clears guard -> next completion increments to 2
        let _ = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_legacy,
            25.0,
            100.0,
            false,
            None,
            t0 + std::time::Duration::from_secs(5),
        )
        .unwrap();
        let (e3, dup3) = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_legacy,
            0.0,
            100.0,
            true,
            None,
            t0 + std::time::Duration::from_secs(6),
        )
        .unwrap();
        assert_eq!(e3.completions, 2, "genuine replay after playback progress must increment");
        assert!(!dup3);

        // 2) Explicit completion_key: same key dedupes to 1; new key increments to 2 immediately
        let ep_keyed = format!("keyed_{}", uniq);
        let (k1, kdup1) = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_keyed,
            0.0,
            100.0,
            true,
            Some("play-alpha"),
            t0,
        )
        .unwrap();
        assert_eq!(k1.completions, 1);
        assert!(!kdup1);

        let (k2, kdup2) = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_keyed,
            0.0,
            100.0,
            true,
            Some("play-alpha"),
            t0 + std::time::Duration::from_secs(60),
        )
        .unwrap();
        assert_eq!(k2.completions, 1, "duplicate completion_key must remain deduped");
        assert!(kdup2);

        let (k3, kdup3) = apply_progress_update(
            &mut st,
            "default",
            "yt",
            &ep_keyed,
            0.0,
            100.0,
            true,
            Some("play-beta"),
            t0,
        )
        .unwrap();
        assert_eq!(k3.completions, 2, "genuine new completion_key must increment to 2");
        assert!(!kdup3);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_platform_sub_offset_persists_and_resets_atomically() {
        let tmp = std::env::temp_dir().join(format!(
            "sango_sub_offset_test_{}_{}",
            std::process::id(),
            timeutil::now_unix_millis()
        ));
        std::fs::create_dir_all(tmp.join("data")).unwrap();

        let key = sanitize_sub_offset_key("spirited-away", "ep01", "").expect("valid key");
        assert_eq!(key, "spirited-away/ep01");
        assert!(sanitize_sub_offset_key("../evil", "ep01", "").is_none());

        let saved = set_platform_sub_offset(&tmp, &key, 27.0).expect("save +27.0s");
        assert!((saved - 27.0).abs() < 1e-6);
        assert_eq!(get_platform_sub_offset(&tmp, &key), Some(27.0));

        // Simulate fresh process reload by clearing in-memory cache entry and reading back from data/sub_offsets.json
        platform_sub_offsets_cache().lock().unwrap().remove(&tmp);
        assert_eq!(get_platform_sub_offset(&tmp, &key), Some(27.0));

        // Clamp extreme input
        let clamped = set_platform_sub_offset(&tmp, &key, 9999.0).expect("clamp");
        assert!((clamped - 600.0).abs() < 1e-6);

        // Reset to 0.0 removes entry cleanly
        let reset = set_platform_sub_offset(&tmp, &key, 0.0).expect("reset");
        assert_eq!(reset, 0.0);
        platform_sub_offsets_cache().lock().unwrap().remove(&tmp);
        assert_eq!(get_platform_sub_offset(&tmp, &key), None);

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
