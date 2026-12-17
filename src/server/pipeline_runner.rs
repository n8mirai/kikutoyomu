use super::*;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

static AUTO_HEALED_TOTAL: AtomicUsize = AtomicUsize::new(0);
static TRACE_BACKFILL_RUNNING: AtomicBool = AtomicBool::new(false);

pub(super) fn auto_healed_total() -> usize {
    AUTO_HEALED_TOTAL.load(Ordering::Relaxed)
}

pub(super) fn set_ingest_job(state_arc: &Arc<Mutex<SharedState>>, anime_id: &str, stage: &str, label: &str, progress_pct: u8) {
    let mut st = state_arc.lock().unwrap();
    st.ingest_jobs.insert(
        anime_id.to_string(),
        IngestJobStatus {
            anime_id: anime_id.to_string(),
            stage: stage.to_string(),
            label: label.to_string(),
            progress_pct,
        },
    );
}

pub(super) fn clear_ingest_job(state_arc: &Arc<Mutex<SharedState>>, anime_id: &str) {
    let mut st = state_arc.lock().unwrap();
    st.ingest_jobs.remove(anime_id);
}

pub(super) fn build_skip_inputs_for_series(state_arc: &Arc<Mutex<SharedState>>, anime_id: &str) -> Option<(PathBuf, Vec<skip::SkipEpisodeInput>)> {
    let st = state_arc.lock().unwrap();
    let series = st.library.iter().find(|a| a.id == anime_id)?;
    let sdir = st.media_root.join(anime_id);
    let r2_u = st.cloud_sync_url();
    let secret = st.cloud_sync_secret.clone();
    let mut out = Vec::new();
    for ep in &series.episodes {
        let Some(fname) = ep.filename.as_ref() else { continue };
        let lp = sdir.join(fname);
        let input = if lp.is_file() {
            lp.to_string_lossy().to_string()
        } else if !r2_u.is_empty() {
            cloud_sync::remote_stream_url(&r2_u, &secret, anime_id, fname)
        } else {
            continue;
        };
        out.push(skip::SkipEpisodeInput {
            episode_id: ep.id.clone(),
            season: ep.season,
            duration_secs: ep.duration_secs.unwrap_or(1440) as f64,
            media_input: input,
        });
    }
    Some((sdir, out))
}

pub(super) fn spawn_detect_series_skip(state_arc: &Arc<Mutex<SharedState>>, anime_id: String, force: bool) {
    let st_arc = Arc::clone(state_arc);
    std::thread::spawn(move || {
        let Some((sdir, inputs)) = build_skip_inputs_for_series(&st_arc, &anime_id) else {
            return;
        };
        if inputs.len() < 2 {
            return;
        }
        if !force {
            if let Some(existing) = skip::load_series_skip(&sdir) {
                if !existing.episodes.is_empty() && existing.episodes.len() >= inputs.len() / 2 {
                    return;
                }
            }
        }
        eprintln!("[skip] Detecting intro/outro waveform signatures for {} ({} eps)…", anime_id, inputs.len());
        let store = skip::detect_series_skips(&inputs);
        let intro_cnt = store.episodes.values().filter(|e| e.intro.is_some()).count();
        let outro_cnt = store.episodes.values().filter(|e| e.outro.is_some()).count();
        skip::save_series_skip(&sdir, &store);
        eprintln!("[skip] {} complete: {} intros, {} outros detected.", anime_id, intro_cnt, outro_cnt);
    });
}

pub(super) fn spawn_background_library_skip_scanner(state_arc: &Arc<Mutex<SharedState>>) {
    let st_arc = Arc::clone(state_arc);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(12));
        let series_ids: Vec<(String, PathBuf, usize)> = {
            let st = st_arc.lock().unwrap();
            st.library
                .iter()
                .filter(|a| a.id != "example-japanese-stories")
                .map(|a| (a.id.clone(), st.media_root.join(&a.id), a.episodes.iter().filter(|e| e.available).count()))
                .filter(|(_, _, cnt)| *cnt >= 2)
                .collect()
        };
        for (sid, sdir, cnt) in series_ids {
            if let Some(existing) = skip::load_series_skip(&sdir) {
                if !existing.episodes.is_empty() && existing.episodes.len() >= cnt / 2 {
                    continue;
                }
            }
            if let Some((dir, inputs)) = build_skip_inputs_for_series(&st_arc, &sid) {
                if inputs.len() >= 2 {
                    eprintln!("[skip] Background library scan: {} ({} eps)…", sid, inputs.len());
                    let store = skip::detect_series_skips(&inputs);
                    let ic = store.episodes.values().filter(|e| e.intro.is_some()).count();
                    let oc = store.episodes.values().filter(|e| e.outro.is_some()).count();
                    skip::save_series_skip(&dir, &store);
                    eprintln!("[skip] {} done: {} intros, {} outros.", sid, ic, oc);
                }
            }
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    });
}

pub(super) fn series_pipeline_lock(anime_id: &str) -> Arc<Mutex<()>> {
    static LOCKS: std::sync::OnceLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> =
        std::sync::OnceLock::new();
    let mut map = LOCKS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap();
    Arc::clone(
        map.entry(anime_id.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(()))),
    )
}

pub(super) fn clear_negative_art_cache(index_path: &Path, anime_id: &str) {
    if let Ok(raw) = fs::read_to_string(index_path) {
        if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw) {
            let should_remove = val
                .get(anime_id)
                .and_then(|e| e.get("status"))
                .and_then(|s| s.as_str())
                .map(|s| s == "miss")
                .unwrap_or(false);
            if should_remove {
                if let Some(obj) = val.as_object_mut() {
                    obj.remove(anime_id);
                    if let Ok(out) = serde_json::to_string_pretty(&val) {
                        let tmp = index_path.with_extension("json.tmp");
                        if fs::write(&tmp, &out).is_ok() {
                            let _ = fs::rename(&tmp, index_path);
                        }
                    }
                }
            }
        }
    }
}

/// Eagerly prefetches series transparent logo PNG & 16:9 widescreen hero banner JPG
/// right after AniList resolves the canonical title, clearing any stale 24h `"miss"` caches!
pub(super) fn prefetch_series_logo_and_banner(
    app_root: &Path,
    media_root: &Path,
    anime_id: &str,
    raw_title: &str,
) -> (bool, bool) {
    let logos_dir = app_root.join("data").join("logos");
    let banners_dir = app_root.join("data").join("banners");
    let _ = fs::create_dir_all(&logos_dir);
    let _ = fs::create_dir_all(&banners_dir);

    let logo_idx_path = logos_dir.join("index.json");
    let banner_idx_path = banners_dir.join("index.json");
    clear_negative_art_cache(&logo_idx_path, anime_id);
    clear_negative_art_cache(&banner_idx_path, anime_id);

    let logo_cached = logos_dir.join(format!("{}.png", anime_id));
    let logo_override = media_root.join(anime_id).join("logo.png");
    let banner_cached = banners_dir.join(format!("{}.jpg", anime_id));
    let banner_override = media_root.join(anime_id).join("banner.jpg");

    let mut has_logo = logo_override.is_file() || logo_cached.is_file();
    let mut has_banner = banner_override.is_file() || banner_cached.is_file();
    if has_logo && has_banner {
        return (true, true);
    }

    let clean_title = raw_title
        .split('·')
        .next()
        .unwrap_or(raw_title)
        .split(" - EP")
        .next()
        .unwrap_or(raw_title)
        .trim()
        .to_string();
    if clean_title.is_empty() {
        return (has_logo, has_banner);
    }

    let imdb_id = crate::media_db::resolve_imdb_id_for_media(media_root, anime_id, &clean_title);

    let now_secs = timeutil::now_unix_secs();
    if let Some(ref imdb) = imdb_id {
        if !has_logo {
            let logo_url = format!("https://images.metahub.space/logo/medium/{}/img", imdb);
            let tmp = logos_dir.join(format!("{}.tmp.png", anime_id));
            let ok = Command::new("curl")
                .args(["-fsSL", "--max-time", "8", "-A", "Mozilla/5.0", "-o"])
                .arg(&tmp)
                .arg(&logo_url)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                if let Ok(bytes) = fs::read(&tmp) {
                    if bytes.len() > 1024
                        && (bytes.starts_with(&[0x89, b'P', b'N', b'G']) || bytes.starts_with(b"RIFF"))
                    {
                        if fs::rename(&tmp, &logo_cached).is_ok() {
                            has_logo = true;
                        }
                    }
                }
            }
            let _ = fs::remove_file(&tmp);
            let mut idx_val: serde_json::Value = fs::read_to_string(&logo_idx_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .filter(|v: &serde_json::Value| v.is_object())
                .unwrap_or_else(|| serde_json::json!({}));
            if let Some(obj) = idx_val.as_object_mut() {
                obj.insert(
                    anime_id.to_string(),
                    serde_json::json!({
                        "title": clean_title,
                        "imdb": imdb,
                        "status": if has_logo { "ok" } else { "miss" },
                        "ts": now_secs,
                    }),
                );
            }
            if let Ok(s) = serde_json::to_string_pretty(&idx_val) {
                let _ = fs::write(&logo_idx_path, s);
            }
        }

        if !has_banner {
            let bg_url = format!("https://images.metahub.space/background/medium/{}/img", imdb);
            let tmp = banners_dir.join(format!("{}.tmp.jpg", anime_id));
            let ok = Command::new("curl")
                .args(["-fsSL", "--max-time", "8", "-A", "Mozilla/5.0", "-o"])
                .arg(&tmp)
                .arg(&bg_url)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                if let Ok(bytes) = fs::read(&tmp) {
                    let valid = bytes.len() > 4096
                        && (bytes.starts_with(&[0xFF, 0xD8, 0xFF])
                            || bytes.starts_with(&[0x89, b'P', b'N', b'G'])
                            || bytes.starts_with(b"RIFF"));
                    if valid && fs::rename(&tmp, &banner_cached).is_ok() {
                        has_banner = true;
                    }
                }
            }
            let _ = fs::remove_file(&tmp);
            let mut b_idx: serde_json::Value = fs::read_to_string(&banner_idx_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .filter(|v: &serde_json::Value| v.is_object())
                .unwrap_or_else(|| serde_json::json!({}));
            if let Some(obj) = b_idx.as_object_mut() {
                obj.insert(
                    anime_id.to_string(),
                    serde_json::json!({
                        "title": clean_title,
                        "imdb": imdb,
                        "status": if has_banner { "ok" } else { "miss" },
                        "ts": now_secs,
                    }),
                );
            }
            if let Ok(s) = serde_json::to_string_pretty(&b_idx) {
                let _ = fs::write(&banner_idx_path, s);
            }
        }
    }
    (has_logo, has_banner)
}

pub(super) fn cached_lemmas_to_ep_counts(rows: &[crate::pipeline::CachedLemmaRow]) -> Vec<EpLemmaCount> {
    rows.iter()
        .map(|r| EpLemmaCount {
            lemma: r.lemma.clone(),
            reading: r.reading.clone(),
            content: r.content,
            auto_ignore: r.auto_ignore,
            count: r.count,
        })
        .collect()
}

/// Tokenizes an episode subtitle file with Sudachi Full + JMdict + JMnedict + series cast names,
/// builds both lemma frequency rows AND indexed immersion example sentences, and writes
/// `media/<anime_id>/.tokens/<ep_id>.json` atomically.
pub(super) fn tokenize_and_cache_episode(
    spath: &Path,
    media_root: &Path,
    anime_id: &str,
    episode_id: &str,
    subtitle_rel: &str,
    morph: Option<&MorphAnalyzer>,
    jmdict: Option<&LocalJmDict>,
    jmnedict: Option<&LocalNameDict>,
) -> Result<crate::pipeline::EpisodeTokenDiskCache, String> {
    let Some(mp) = morph else {
        return Err("Sudachi Full analyzer not loaded yet".into());
    };
    let cues = subs::load_subtitles(spath)?;
    let sn = series_name_set(media_root, anime_id);
    let sn_opt = if sn.is_empty() { None } else { Some(&sn) };
    let ep_oracle = crate::oracle::load_episode_oracle(media_root, anime_id, episode_id);

    let mut lemma_map: HashMap<(String, bool, bool), (String, u32)> = HashMap::new();
    let mut sentences: Vec<crate::pipeline::CachedExampleSentence> = Vec::new();
    let mut seen_sent: HashSet<String> = HashSet::new();
    let mut total_tokens = 0usize;

    for cue in &cues {
        let mut toks = mp.tokenize_line_full(&cue.text, jmdict, jmnedict, sn_opt);
        if let Some(ref or) = ep_oracle {
            let _ = or.apply_to_tokens(&cue.text, &mut toks);
        }
        let mut cue_lemmas: Vec<String> = Vec::new();
        let mut cue_seen: HashSet<String> = HashSet::new();
        for tk in toks {
            if tk.annotation || tk.pos == "記号" || tk.lemma.is_empty() || !crate::vocab::has_jp_char(&tk.lemma) {
                continue;
            }
            total_tokens += 1;
            let e = lemma_map
                .entry((tk.lemma.clone(), tk.ignore, tk.content))
                .or_insert_with(|| (tk.reading.clone(), 0));
            e.1 += 1;

            if tk.content && !tk.ignore {
                if cue_seen.insert(tk.lemma.clone()) {
                    cue_lemmas.push(tk.lemma.clone());
                }
                if let Some(jm) = jmdict {
                    let canon = jm.canonicalize_lemma(&tk.lemma, &tk.reading);
                    if !canon.is_empty() && cue_seen.insert(canon.clone()) {
                        cue_lemmas.push(canon);
                    }
                }
            }
        }
        let txt = cue.text.trim();
        let tlen = txt.chars().count();
        if (6..=64).contains(&tlen) && !cue_lemmas.is_empty() && seen_sent.insert(txt.to_string()) {
            sentences.push(crate::pipeline::CachedExampleSentence {
                start: cue.start,
                end: cue.end,
                text: txt.to_string(),
                lemmas: cue_lemmas,
            });
        }
    }

    let lemmas: Vec<crate::pipeline::CachedLemmaRow> = lemma_map
        .into_iter()
        .map(|((lemma, auto_ignore, content), (reading, count))| {
            crate::pipeline::CachedLemmaRow {
                lemma,
                reading,
                content,
                auto_ignore,
                count,
            }
        })
        .collect();
    let unique_lemmas = lemmas.iter().filter(|l| l.content && !l.auto_ignore).count();
    let cache = crate::pipeline::EpisodeTokenDiskCache {
        version: crate::pipeline::TOKEN_CACHE_VERSION,
        sub_sig: crate::pipeline::subtitle_file_signature(spath),
        anime_id: anime_id.to_string(),
        episode_id: episode_id.to_string(),
        subtitle_file: subtitle_rel.to_string(),
        cue_count: cues.len(),
        token_count: total_tokens,
        unique_lemmas,
        lemmas,
        sentences,
    };
    crate::pipeline::save_episode_token_cache(media_root, &cache)?;
    Ok(cache)
}

pub(super) fn collect_local_files_recursive_rel(
    root: &Path,
    cur: &Path,
    out: &mut Vec<(String, PathBuf)>,
) {
    let Ok(entries) = fs::read_dir(cur) else {
        return;
    };
    for ent in entries.flatten() {
        let p = ent.path();
        let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            collect_local_files_recursive_rel(root, &p, out);
        } else if p.is_file() {
            if crate::media_parser::is_temp_or_incomplete_path(&p) {
                continue;
            }
            if let Ok(rel) = p.strip_prefix(root) {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                out.push((rel_str, p));
            }
        }
    }
}

pub(super) fn unpack_local_sub_archives(series_dir: &Path) -> usize {
    let mut files = Vec::new();
    collect_local_files_recursive_rel(series_dir, series_dir, &mut files);
    let mut unpacked = 0usize;
    for (rel, path) in files {
        if !crate::media_parser::is_archive_path(&path) {
            continue;
        }
        let Ok(bytes) = fs::read(&path) else { continue };
        let Ok(extracted) = crate::kitsunekko::extract_subtitles_from_archive_bytes(&rel, &bytes) else {
            continue;
        };
        if extracted.is_empty() {
            continue;
        }
        for (_sub_dir, sub_name, sub_bytes) in extracted {
            let clean_name = Path::new(&sub_name)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&sub_name);
            let out_p = series_dir.join(clean_name);
            if !out_p.exists() && fs::write(&out_p, &sub_bytes).is_ok() {
                unpacked += 1;
            }
        }
        let arch_dir = series_dir.join(".subs_orig").join("archives");
        let _ = fs::create_dir_all(&arch_dir);
        if let Some(fname) = path.file_name() {
            let _ = fs::rename(&path, arch_dir.join(fname));
        }
    }
    unpacked
}

pub(super) fn remove_duplicate_hash_subtitles(series_dir: &Path) -> usize {
    let mut files = Vec::new();
    collect_local_files_recursive_rel(series_dir, series_dir, &mut files);
    let mut by_hash: HashMap<u64, Vec<(String, PathBuf)>> = HashMap::new();
    for (rel, p) in files {
        if !crate::media_parser::is_subtitle_path(&p) {
            continue;
        }
        if let Ok(bytes) = fs::read(&p) {
            if bytes.is_empty() {
                continue;
            }
            let mut h: u64 = 0xcbf29ce484222325;
            for b in bytes {
                h ^= b as u64;
                h = h.wrapping_mul(0x100000001b3);
            }
            by_hash.entry(h).or_default().push((rel, p));
        }
    }
    let mut removed = 0usize;
    let backup_dir = series_dir.join(".subs_orig").join("dup_repair");
    for (_h, mut group) in by_hash {
        if group.len() < 2 {
            continue;
        }
        group.sort_by(|a, b| a.0.cmp(&b.0));
        let _ = fs::create_dir_all(&backup_dir);
        // Archive ALL colliding duplicates so clean franchise re-matching writes the right episode to each slot!
        for (_rel, p) in group {
            if let Some(fname) = p.file_name() {
                let dst = backup_dir.join(fname);
                if fs::rename(&p, &dst).is_ok() || fs::remove_file(&p).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    removed
}


#[derive(Debug, Clone)]
pub(super) struct PipelineRunOpts {
    pub(super) job_id: Option<String>,
    pub(super) only_filenames: Option<HashSet<String>>,
    pub(super) query_override: Option<String>,
    pub(super) only_stage: Option<String>,
    pub(super) force_resub: bool,
    pub(super) force_resync: bool,
    pub(super) force_retokenize: bool,
    pub(super) force_retrace: bool,
    pub(super) is_final_window: bool,
    pub(super) skip_offload: bool,
}

impl Default for PipelineRunOpts {
    fn default() -> Self {
        Self {
            job_id: None,
            only_filenames: None,
            query_override: None,
            only_stage: None,
            force_resub: false,
            force_resync: false,
            force_retokenize: false,
            force_retrace: false,
            is_final_window: true,
            skip_offload: false,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub(super) struct PipelineRunOutcome {
    all_media_offloaded_ok: bool,
    verified_ok: usize,
    verified_failed: usize,
    subs_ready: usize,
    subs_missing: usize,
    tokenized_ok: usize,
    traces_ok: usize,
    verified_media_files: HashSet<String>,
    failed_media_files: HashSet<String>,
    durable_media_files: HashSet<String>,
}

pub(super) fn find_or_insert_job_item<'a>(
    job: &'a mut crate::pipeline::PipelineJob,
    fname: &str,
    ep_id_hint: Option<&str>,
) -> &'a mut crate::pipeline::JobItem {
    let pos = job.items.iter().position(|it| {
        it.final_name == fname
            || it.rel_path == fname
            || (!it.episode_id.is_empty() && ep_id_hint.map(|e| e == it.episode_id).unwrap_or(false))
            || Path::new(&it.final_name).file_name() == Path::new(fname).file_name()
    });
    if let Some(idx) = pos {
        if let Some(eid) = ep_id_hint {
            if job.items[idx].episode_id.is_empty() {
                job.items[idx].episode_id = eid.to_string();
            }
        }
        return &mut job.items[idx];
    }
    let parsed = crate::media_parser::parse_media_path(None, fname);
    let item_id = ep_id_hint
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| format!("item-{}", job.items.len() + 1));
    job.items.push(crate::pipeline::JobItem {
        item_id,
        aria2_idx: None,
        rel_path: fname.to_string(),
        final_name: fname.to_string(),
        file_size: 0,
        media_kind: parsed.media_kind,
        skip_by_default: parsed.skip_by_default,
        included: !parsed.skip_by_default,
        parsed,
        episode_id: ep_id_hint.unwrap_or("").to_string(),
        acquire: crate::pipeline::ItemStageCell::done("Local / catalogued"),
        verify: crate::pipeline::ItemStageCell::pending(),
        subtitles: crate::pipeline::ItemStageCell::pending(),
        sync: crate::pipeline::ItemStageCell::pending(),
        tokenize: crate::pipeline::ItemStageCell::pending(),
        prep: crate::pipeline::ItemStageCell::pending(),
        offload: crate::pipeline::ItemStageCell::pending(),
        ..Default::default()
    });
    job.items.last_mut().unwrap()
}

/// THE UNIFIED 9-STAGE TRANSPARENT INGEST & REPAIR PIPELINE:
///   1. Acquire (already performed by Seeder/Upload/Repair)
///   2. Verify (`probe_media_integrity`, sparse/0x00 rejection, duration cache)
///   3. Identify (AniList franchise graph + cover + eager logo & banner prefetch)
///   4. Subtitles (Tier 0 JP sidecar verify -> Tier 1 embedded MKV/MP4 extraction WHILE LOCAL
///                 -> Tier 2 Jimaku.cc + Franchise Kitsunekko + archives -> Tier 3 Whisper)
///   5. Auto-Time (2-pass ref-sub / JP VAD WHILE LOCAL & EMBEDDED REFS INTACT, or R2 fallback)
///   6. Tokenize & Index (Sudachi Full -> `.tokens/<ep_id>.json` + `ep_lemma_cache` + Dictionary)
///   7. Media Prep (strip ALL non-JP dub tracks + browser-safe AAC/MKV + `.thumbs` + OP/ED skip)
///   8. R2 Offload & HEAD Verify (curl -g upload + HEAD size verify before deleting local SSD copy!)
///   9. Ready (`rescan()`, `library_rev += 1`, final Liquid Glass receipt!)
pub(super) fn run_nine_stage_pipeline_sync(
    state_arc: &Arc<Mutex<SharedState>>,
    anime_id: &str,
    opts: &PipelineRunOpts,
) -> PipelineRunOutcome {
    let app_root_guard = state_arc.lock().unwrap().app_root.clone();
    let jid_guard = opts
        .job_id
        .clone()
        .unwrap_or_else(|| format!("series-{}", anime_id));
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        run_nine_stage_pipeline_inner(state_arc, anime_id, opts)
    })) {
        Ok(out) => out,
        Err(payload) => {
            let msg = if let Some(s) = payload.downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = payload.downcast_ref::<String>() {
                s.clone()
            } else {
                "Unexpected internal panic during pipeline stage".to_string()
            };
            clear_ingest_job(state_arc, anime_id);
            {
                let mut st = state_arc.lock().unwrap();
                st.r2_offload_status.clear();
            }
            crate::pipeline::update_job(&app_root_guard, &jid_guard, |j| {
                let mut hit = false;
                for st in &mut j.stages {
                    if st.status == "running" {
                        st.status = "failed".into();
                        st.detail = "Stage aborted (recovered safely)".into();
                        st.error = Some(msg.clone());
                        st.finished_at = timeutil::now_unix_secs();
                        hit = true;
                    }
                }
                if !hit {
                    j.set_stage("ready", "failed", "Pipeline aborted", Some(msg.clone()));
                }
                j.push_event("error", "ready", None, format!("Recovered from internal error: {}", msg));
                j.recompute_overall_status();
            });
            PipelineRunOutcome {
                all_media_offloaded_ok: false,
                ..Default::default()
            }
        }
    }
}

pub(super) fn run_nine_stage_pipeline_inner(
    state_arc: &Arc<Mutex<SharedState>>,
    anime_id: &str,
    opts: &PipelineRunOpts,
) -> PipelineRunOutcome {
    let series_lock = series_pipeline_lock(anime_id);
    let _series_guard = series_lock.lock().unwrap();

    let mut outcome = PipelineRunOutcome {
        all_media_offloaded_ok: true,
        ..Default::default()
    };

    let (app_root, media_root, r2_url, r2_secret, jimaku_key) = {
        let st = state_arc.lock().unwrap();
        let jk = st.jimaku_api_key.trim().to_string();
        (
            st.app_root.clone(),
            st.media_root.clone(),
            st.cloud_sync_url(),
            st.cloud_sync_secret.trim().to_string(),
            if jk.is_empty() { None } else { Some(jk) },
        )
    };
    let has_r2 = !r2_url.is_empty();
    let series_dir = media_root.join(anime_id);
    if !series_dir.is_dir() {
        return outcome;
    }

    let job_id = opts
        .job_id
        .clone()
        .unwrap_or_else(|| format!("series-{}", anime_id));

    // Ensure PipelineJob exists in data/seeder/jobs.json
    let job_exists = crate::pipeline::load_jobs(&app_root)
        .iter()
        .any(|j| j.id.eq_ignore_ascii_case(&job_id));
    if !job_exists {
        let title_hint = {
            let st = state_arc.lock().unwrap();
            st.library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone())
                .unwrap_or_else(|| anime_id.to_string())
        };
        let mut pjob = crate::pipeline::PipelineJob::new(
            job_id.clone(),
            "local",
            &title_hint,
            anime_id,
        );
        pjob.set_stage("acquire", "done", "Files ready in series folder", None);
        crate::pipeline::upsert_job(&app_root, pjob);
    }

    let run_stage = |stage_key: &str| -> bool {
        match opts.only_stage.as_deref() {
            None | Some("all") | Some("") => true,
            Some(only) => crate::pipeline::canonical_stage_key(only) == stage_key,
        }
    };

    let upd_job = |f: Box<dyn FnOnce(&mut crate::pipeline::PipelineJob)>| {
        crate::pipeline::update_job(&app_root, &job_id, f);
    };

    // Track execution attempt count for repeat-loop / stuck detection
    let only_stage_lbl = opts
        .only_stage
        .clone()
        .unwrap_or_else(|| "all".into());
    upd_job(Box::new(move |j| {
        j.attempt_count = j.attempt_count.saturating_add(1);
        j.stuck_reason = None;
        let run_num = j.attempt_count;
        j.touch_progress(format!("Starting run #{} (scope: {})", run_num, only_stage_lbl));
        j.push_event(
            "info",
            "acquire",
            None,
            format!("─── Pipeline run #{} started (scope: {}) ───", run_num, only_stage_lbl),
        );
    }));

    // Unpack any dropped .zip/.7z/.rar subtitle archives first
    let unpacked_subs = unpack_local_sub_archives(&series_dir);
    if unpacked_subs > 0 {
        upd_job(Box::new(move |j| {
            j.push_event(
                "info",
                "subtitles",
                None,
                format!("Unpacked {} subtitle file(s) from local archive", unpacked_subs),
            );
        }));
        state_arc.lock().unwrap().rescan();
    }

    // Collect local media files currently present in media/<anime_id>/
    let mut all_local_files = Vec::new();
    collect_local_files_recursive_rel(&series_dir, &series_dir, &mut all_local_files);
    let local_media_files: Vec<(String, PathBuf)> = all_local_files
        .iter()
        .filter(|(rel, p)| {
            crate::media_parser::is_media_path(p)
                && opts
                    .only_filenames
                    .as_ref()
                    .map(|set| set.contains(rel))
                    .unwrap_or(true)
        })
        .cloned()
        .collect();

    // ==================== STAGE 1: ACQUIRE (VERIFY INTEGRITY + ANILIST IDENTIFY) ====================
    let mut probes_by_file: HashMap<String, crate::subs::MediaStreamProbe> = HashMap::new();
    let mut corrupt_files: HashSet<String> = HashSet::new();
    if run_stage("acquire") {
        set_ingest_job(
            state_arc,
            anime_id,
            "acquire",
            "Verifying media integrity & resolving AniList metadata…",
            15,
        );
        let clear_all_verify = opts.only_filenames.is_none();
        upd_job(Box::new(move |j| {
            j.set_stage("acquire", "running", "Verifying media integrity & AniList identity…", None);
            if clear_all_verify {
                // Never let stale past-run verify failures haunt already-healed episodes!
                for it in &mut j.items {
                    if it.verify.status == "failed" || it.verify.status == "warning" {
                        it.verify = crate::pipeline::ItemStageCell::pending();
                    }
                }
            }
        }));

        // 1A. Verify local media integrity via ffprobe
        let total_local = local_media_files.len();
        for (i, (rel, path)) in local_media_files.iter().enumerate() {
            let step = format!("[ACQUIRE {}/{}] ffprobe {}", i + 1, total_local, rel);
            upd_job(Box::new(move |j| j.touch_progress(step)));
            let probe = crate::subs::probe_media_integrity(&path.to_string_lossy());
            let rel_c = rel.clone();
            if probe.valid {
                outcome.verified_ok += 1;
                outcome.verified_media_files.insert(rel.clone());
                crate::pipeline::record_media_probe_duration(&media_root, anime_id, rel, &probe);
                let dur_min = (probe.duration_secs / 60.0).round() as u32;
                let kind_lbl = if probe.has_video {
                    if probe.video_codec.is_empty() {
                        "video".to_string()
                    } else {
                        probe.video_codec.clone()
                    }
                } else {
                    "audio".to_string()
                };
                let aud_lbl = if probe.jpn_audio_codec.is_empty() {
                    "no-audio".to_string()
                } else {
                    format!("JP {} ({}trk)", probe.jpn_audio_codec, probe.audio_count)
                };
                let detail = format!("{} · {}m · {}", kind_lbl, dur_min, aud_lbl);
                let dur_s = probe.duration_secs;
                let jpn_codec = probe.jpn_audio_codec.clone();
                let fsz = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                upd_job(Box::new(move |j| {
                    let it = find_or_insert_job_item(j, &rel_c, None);
                    it.file_size = fsz;
                    it.duration_secs = dur_s;
                    it.jp_audio_codec = jpn_codec;
                    it.verify = crate::pipeline::ItemStageCell::done(detail);
                }));
                probes_by_file.insert(rel.clone(), probe);
            } else {
                outcome.verified_failed += 1;
                corrupt_files.insert(rel.clone());
                outcome.failed_media_files.insert(rel.clone());
                let err_msg = probe
                    .error
                    .clone()
                    .unwrap_or_else(|| "Corrupt or unreadable media file".into());
                let err_ev = err_msg.clone();
                upd_job(Box::new(move |j| {
                    let it = find_or_insert_job_item(j, &rel_c, None);
                    it.verify = crate::pipeline::ItemStageCell::failed("Corrupt / sparse file", err_msg);
                    j.push_event(
                        "error",
                        "acquire",
                        Some(rel_c),
                        format!("[MEDIA_CORRUPT] ffprobe failed (blocked from R2): {}", err_ev),
                    );
                }));
            }
        }
        if outcome.verified_ok > 0 {
            state_arc.lock().unwrap().rescan();
        }

        // 1A-R2. Verify 16-byte headers of R2-hosted episodes (catches sparse/all-zero legacy uploads!)
        //        and AUTONOMOUSLY queue single-episode self-healing from stored .torrent files!
        if has_r2 && opts.only_filenames.is_none() {
            let r2_candidates: Vec<(String, String, u64)> = {
                let st = state_arc.lock().unwrap();
                let mut size_map: HashMap<String, u64> = HashMap::new();
                for rm in &st.remote_media {
                    size_map.insert(rm.key.clone(), rm.size);
                }
                st.library
                    .iter()
                    .find(|a| a.id == anime_id)
                    .map(|s| {
                        s.episodes
                            .iter()
                            .filter(|e| e.available)
                            .filter_map(|e| {
                                let fnm = e.filename.as_ref()?;
                                if series_dir.join(fnm).is_file() {
                                    return None; // Local file already verified via ffprobe above
                                }
                                let r2_sid = st.resolve_r2_series_id(anime_id, fnm);
                                let key = format!("media/{}/{}", r2_sid, fnm);
                                let sz = size_map.get(&key).copied().unwrap_or(0);
                                Some((fnm.clone(), key, sz))
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            };

            let mut verified_map = crate::pipeline::load_r2_verified_map(&media_root, anime_id);
            let mut cached_ok_names: Vec<String> = Vec::new();
            let mut to_check: Vec<(String, String, u64)> = Vec::new();
            for (fnm, key, sz) in r2_candidates {
                if sz > 0 && verified_map.get(&fnm).copied() == Some(sz) {
                    cached_ok_names.push(fnm);
                } else {
                    to_check.push((fnm, key, sz));
                }
            }
            if !cached_ok_names.is_empty() {
                upd_job(Box::new(move |j| {
                    for fnm in cached_ok_names {
                        if let Some(it) = j.items.iter_mut().find(|x| {
                            x.final_name.eq_ignore_ascii_case(&fnm) || x.rel_path.eq_ignore_ascii_case(&fnm)
                        }) {
                            if it.verify.status != "done" {
                                it.verify = crate::pipeline::ItemStageCell::done("R2 header verified");
                            }
                        }
                    }
                }));
            }

            if !to_check.is_empty() {
                let total_chk = to_check.len();
                upd_job(Box::new(move |j| {
                    j.touch_progress(format!("[ACQUIRE] Checking R2 headers for {} cloud file(s)…", total_chk));
                }));
                let mut r2_bad: Vec<String> = Vec::new();
                let mut verified_dirty = false;
                for (i, (fnm, key, sz)) in to_check.into_iter().enumerate() {
                    if i % 8 == 0 {
                        let step = format!("[ACQUIRE {}/{}] Verifying R2 header: {}", i + 1, total_chk, fnm);
                        upd_job(Box::new(move |j| j.touch_progress(step)));
                    }
                    match cloud_sync::check_remote_media_header(&r2_url, &r2_secret, &key) {
                        Ok(true) => {
                            if sz > 0 {
                                verified_map.insert(fnm.clone(), sz);
                                verified_dirty = true;
                            }
                            let fnm_c = fnm.clone();
                            upd_job(Box::new(move |j| {
                                if let Some(it) = j.items.iter_mut().find(|x| {
                                    x.final_name.eq_ignore_ascii_case(&fnm_c)
                                        || x.rel_path.eq_ignore_ascii_case(&fnm_c)
                                }) {
                                    it.verify = crate::pipeline::ItemStageCell::done("R2 header verified");
                                }
                            }));
                        }
                        Ok(false) => {
                            outcome.verified_failed += 1;
                            corrupt_files.insert(fnm.clone());
                            outcome.failed_media_files.insert(fnm.clone());
                            r2_bad.push(fnm.clone());
                            let mb = (sz as f64) / 1_048_576.0;
                            let fnm_c = fnm.clone();
                            upd_job(Box::new(move |j| {
                                let it = find_or_insert_job_item(j, &fnm_c, None);
                                it.file_size = sz;
                                it.verify = crate::pipeline::ItemStageCell::failed(
                                    "Corrupt/zeroed R2 file",
                                    format!("R2 object has all-zero sparse header ({:.1} MB)", mb),
                                );
                                j.push_event(
                                    "error",
                                    "acquire",
                                    Some(fnm_c),
                                    format!(
                                        "[MEDIA_CORRUPT] R2 object has all-zero sparse header ({:.1} MB) — attempting auto-heal from stored .torrent",
                                        mb
                                    ),
                                );
                            }));
                        }
                        Err(_) => {} // Transient network error — don't falsely mark corrupt
                    }
                }
                if verified_dirty {
                    crate::pipeline::save_r2_verified_map(&media_root, anime_id, &verified_map);
                }
                crate::pipeline::save_r2_corrupt_list(&media_root, anime_id, &r2_bad);

                if !r2_bad.is_empty() {
                    match crate::seeder::queue_single_file_heal_from_stored_torrents(
                        &app_root,
                        &media_root,
                        anime_id,
                        &r2_bad,
                    ) {
                        Ok(heal) => {
                            let matched = heal.matched_files.clone();
                            let unmatched = heal.unmatched_files.clone();
                            let qjobs = heal.queued_jobs.clone();
                            upd_job(Box::new(move |j| {
                                for (fnm, ih, idx) in matched {
                                    let short_ih = &ih[..ih.len().min(8)];
                                    j.push_event(
                                        "info",
                                        "acquire",
                                        Some(fnm),
                                        format!(
                                            "Auto-heal queued via aria2c from stored .torrent ({}…, select-file={}) — will verify & overwrite corrupt R2 copy automatically",
                                            short_ih, idx
                                        ),
                                    );
                                }
                                for fnm in unmatched {
                                    j.push_event(
                                        "warn",
                                        "acquire",
                                        Some(fnm),
                                        "No matching stored .torrent found in data/seeder/ — re-upload or re-import torrent to replace corrupt R2 file",
                                    );
                                }
                                if !qjobs.is_empty() {
                                    j.push_event(
                                        "info",
                                        "acquire",
                                        None,
                                        format!("Active auto-heal job(s): {}", qjobs.join(", ")),
                                    );
                                }
                            }));
                        }
                        Err(err) => {
                            let err_c = err.clone();
                            upd_job(Box::new(move |j| {
                                j.push_event(
                                    "error",
                                    "acquire",
                                    None,
                                    format!("Auto-heal launch failed: {}", err_c),
                                );
                            }));
                        }
                    }
                }
            }
        }

        // 1B. Identify via AniList Franchise Graph + Cover + Logo + Banner
        upd_job(Box::new(|j| {
            j.touch_progress("[ACQUIRE] Resolving AniList franchise graph & artwork…");
        }));
        let mut identify_summary = String::new();
        let mut identify_ok = true;
        let series_opt = {
            let st = state_arc.lock().unwrap();
            st.library.iter().find(|a| a.id == anime_id).cloned()
        };
        if let Some(series) = series_opt {
            let meta_res = crate::kitsunekko::fetch_series_metadata_and_cover(&media_root, &series);
            if let Ok(true) = meta_res {
                state_arc.lock().unwrap().rescan();
            }
            let meta: crate::kitsunekko::CachedSeriesMeta = fs::read_to_string(series_dir.join("series_meta.json"))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default();
            let art_title = if !meta.title.is_empty() {
                meta.title.clone()
            } else if !meta.romaji_title.is_empty() {
                meta.romaji_title.clone()
            } else {
                series.title.clone()
            };
            let (has_logo, has_banner) =
                prefetch_series_logo_and_banner(&app_root, &media_root, anime_id, &art_title);
            // Record that we attempted logo fetch so Audit does not nag forever on obscure titles with no upstream logo
            let _ = fs::write(series_dir.join(".logo_checked"), "1");
            let franchise_cnt = meta.franchise_seasons.len();
            identify_ok = meta.anilist_root_id > 0 || !meta.title.is_empty();
            let aid_opt = if meta.anilist_root_id > 0 {
                Some(meta.anilist_root_id)
            } else {
                None
            };
            let t_en = meta.title.clone();
            let t_ro = meta.romaji_title.clone();
            let t_jp = meta.jp_title.clone();
            identify_summary = format!(
                "{}{} · {} season(s) · logo:{} banner:{}",
                if !t_en.is_empty() { &t_en } else { &art_title },
                if let Some(id) = aid_opt {
                    format!(" (#{})", id)
                } else {
                    String::new()
                },
                franchise_cnt.max(1),
                if has_logo { "ok" } else { "none" },
                if has_banner { "ok" } else { "none" },
            );
            let sum_c = identify_summary.clone();
            upd_job(Box::new(move |j| {
                j.anilist_id = aid_opt;
                if !t_en.is_empty() {
                    j.anilist_title = t_en;
                }
                if !t_ro.is_empty() {
                    j.anilist_romaji = t_ro;
                }
                if !t_jp.is_empty() {
                    j.anilist_native = t_jp;
                }
                if identify_ok {
                    j.push_event("info", "acquire", None, format!("Identified: {}", sum_c));
                } else {
                    j.push_event(
                        "warn",
                        "acquire",
                        None,
                        "AniList match uncertain — use Remap Series if title is wrong",
                    );
                }
            }));
            state_arc.lock().unwrap().rescan();
        }

        // Roll up Stage 1: Acquire
        let v_ok = outcome.verified_ok;
        let v_fail = outcome.verified_failed;
        upd_job(Box::new(move |j| {
            let ver_part = if v_fail > 0 {
                format!("{} ok, {} corrupt", v_ok, v_fail)
            } else if v_ok > 0 {
                format!("{} local verified", v_ok)
            } else {
                "cloud media verified".into()
            };
            let full_det = if identify_summary.is_empty() {
                ver_part
            } else {
                format!("{} · {}", ver_part, identify_summary)
            };
            if v_fail > 0 {
                j.set_stage(
                    "acquire",
                    "failed",
                    full_det,
                    Some(format!("{} corrupt file(s) rejected before R2 offload", v_fail)),
                );
            } else if !identify_ok {
                j.set_stage(
                    "acquire",
                    "warning",
                    full_det,
                    Some("AniList match uncertain — check series title or Remap".into()),
                );
            } else {
                j.set_stage("acquire", "done", full_det, None);
            }
        }));
    }

    // Helper closure to build a local-first, R2-fallback ffmpeg input string for any Episode
    let resolve_media_input = |ep: &crate::models::Episode| -> String {
        let Some(ref fname) = ep.filename else {
            return String::new();
        };
        let local_p = series_dir.join(fname);
        if local_p.is_file() {
            return local_p.to_string_lossy().to_string();
        }
        if has_r2 {
            let st = state_arc.lock().unwrap();
            let r2_sid = st.resolve_r2_series_id(anime_id, fname);
            return cloud_sync::remote_stream_url(&r2_url, &r2_secret, &r2_sid, fname);
        }
        String::new()
    };

    // ==================== STAGE 2: SUBTITLES (FETCH TIERS 0–3 + 2-PASS AUTO-TIME) ====================
    let mut already_synced_eps: HashSet<String> = HashSet::new();
    if run_stage("subtitles") {
        set_ingest_job(
            state_arc,
            anime_id,
            "subtitles",
            "Acquiring & timing Japanese subtitles…",
            40,
        );
        upd_job(Box::new(|j| {
            j.set_stage("subtitles", "running", "Tier 0–3 JP subtitle search + 2-pass auto-time…", None);
        }));

        // If force_resub (repair mode), archive any duplicate-hash subtitle groups first!
        if opts.force_resub {
            let dup_removed = remove_duplicate_hash_subtitles(&series_dir);
            if dup_removed > 0 {
                upd_job(Box::new(move |j| {
                    j.push_event(
                        "warn",
                        "subtitles",
                        None,
                        format!(
                            "Archived {} duplicate-hash subtitle file(s) to .subs_orig/dup_repair/ for clean re-match",
                            dup_removed
                        ),
                    );
                }));
                state_arc.lock().unwrap().rescan();
            }
        }

        let series_snap = {
            let st = state_arc.lock().unwrap();
            st.library.iter().find(|a| a.id == anime_id).cloned()
        };

        if let Some(series_now) = series_snap {
            let mut changed = false;

            // --- TIER 0: Verify existing sidecar subtitles are actually Japanese ---
            upd_job(Box::new(|j| j.touch_progress("[SUBS] Tier 0: validating existing sidecars…")));
            for ep in series_now.episodes.iter().filter(|e| e.available) {
                let Some(ref fname) = ep.filename else { continue };
                if let Some(ref set) = opts.only_filenames {
                    if !set.contains(fname) {
                        continue;
                    }
                }
                if let Some(ref sf) = ep.subtitle_file {
                    let sp = series_dir.join(sf);
                    if sp.is_file() {
                        match crate::subs::is_japanese_subtitle_file(&sp) {
                            Ok((true, cues, jp_cues)) => {
                                let fname_c = fname.clone();
                                let eid_c = ep.id.clone();
                                let sf_c = sf.clone();
                                upd_job(Box::new(move |j| {
                                    let it = find_or_insert_job_item(j, &fname_c, Some(&eid_c));
                                    if it.sub_source.is_empty() {
                                        it.sub_source = "sidecar".into();
                                    }
                                    it.sub_file = Some(sf_c);
                                    it.subtitles = crate::pipeline::ItemStageCell::done(format!(
                                        "JP sidecar ({} cues, {} kana)",
                                        cues, jp_cues
                                    ));
                                }));
                            }
                            Ok((false, cues, jp_cues)) => {
                                let non_jp_dir = series_dir.join(".subs_orig").join("non_jp");
                                let _ = fs::create_dir_all(&non_jp_dir);
                                if let Some(bn) = sp.file_name() {
                                    let _ = fs::rename(&sp, non_jp_dir.join(bn));
                                    changed = true;
                                }
                                let sf_c = sf.clone();
                                let fname_c = fname.clone();
                                upd_job(Box::new(move |j| {
                                    j.push_event(
                                        "warn",
                                        "subtitles",
                                        Some(fname_c),
                                        format!(
                                            "Archived non-Japanese sidecar '{}' ({}/{} kana cues); searching JP subs",
                                            sf_c, jp_cues, cues
                                        ),
                                    );
                                }));
                            }
                            Err(_) => {}
                        }
                    }
                }
            }
            if changed {
                state_arc.lock().unwrap().rescan();
            }

            // --- TIER 1: Extract embedded JP text subs directly from MKV/MP4 ---
            let series_t1 = {
                let st = state_arc.lock().unwrap();
                st.library.iter().find(|a| a.id == anime_id).cloned()
            };
            if let Some(s1) = series_t1 {
                let t1_targets: Vec<_> = s1
                    .episodes
                    .iter()
                    .filter(|e| e.available && !e.has_subtitles)
                    .filter(|e| {
                        let Some(ref fname) = e.filename else { return false };
                        if corrupt_files.contains(fname) {
                            return false;
                        }
                        if let Some(ref set) = opts.only_filenames {
                            if !set.contains(fname) {
                                return false;
                            }
                        }
                        let parsed = crate::media_parser::parse_media_path(None, fname);
                        !(parsed.skip_by_default && opts.only_filenames.is_none())
                    })
                    .cloned()
                    .collect();
                let t1_len = t1_targets.len();
                for (i, ep) in t1_targets.iter().enumerate() {
                    let Some(ref fname) = ep.filename else { continue };
                    let step = format!("[SUBS {}/{}] Tier 1 embedded probe: {}", i + 1, t1_len, fname);
                    upd_job(Box::new(move |j| j.touch_progress(step)));
                    let media_in = resolve_media_input(ep);
                    if media_in.is_empty() {
                        continue;
                    }
                    let out_srt = series_dir.join(fname).with_extension("srt");
                    let rep = crate::subs::extract_embedded_jp_subtitles_detailed(&media_in, &out_srt);
                    if rep.ok {
                        changed = true;
                        already_synced_eps.insert(ep.id.clone());
                        let fname_c = fname.clone();
                        let eid_c = ep.id.clone();
                        let sub_rel = out_srt
                            .strip_prefix(&series_dir)
                            .ok()
                            .map(|p| p.to_string_lossy().replace('\\', "/"));
                        let det = format!(
                            "Embedded JP ({} cues, {})",
                            rep.cue_count,
                            rep.source_stream.unwrap_or_else(|| "mkv".into())
                        );
                        upd_job(Box::new(move |j| {
                            let it = find_or_insert_job_item(j, &fname_c, Some(&eid_c));
                            it.sub_source = "embedded".into();
                            it.sub_file = sub_rel;
                            it.subtitles = crate::pipeline::ItemStageCell::done(det.clone());
                            it.sync = crate::pipeline::ItemStageCell::done("Embedded native timing (0ms)");
                            it.sync_delta_ms = 0;
                            j.push_event("info", "subtitles", Some(fname_c), det);
                        }));
                    } else if !rep.bitmap_streams_skipped.is_empty() {
                        let fname_c = fname.clone();
                        let bms = rep.bitmap_streams_skipped.join(", ");
                        upd_job(Box::new(move |j| {
                            j.push_event(
                                "info",
                                "subtitles",
                                Some(fname_c),
                                format!("Skipped bitmap PGS/VobSub tracks ({}); trying Jimaku/Kitsunekko", bms),
                            );
                        }));
                    }
                }
            }
            if changed {
                state_arc.lock().unwrap().rescan();
            }

            // --- TIER 1B: Extract embedded English subtitles into .subs_en/ (for optional sentence translation!) ---
            let en_series_snap = {
                let st = state_arc.lock().unwrap();
                st.library.iter().find(|a| a.id == anime_id).cloned()
            };
            if let Some(s_en) = en_series_snap {
                let mut en_extracted = 0usize;
                for ep in s_en.episodes.iter().filter(|e| e.available) {
                    let Some(ref fname) = ep.filename else { continue };
                    if let Some(ref only) = opts.only_filenames {
                        if !only.contains(fname) {
                            continue;
                        }
                    }
                    let local_p = series_dir.join(fname);
                    if !local_p.is_file() {
                        continue;
                    }
                    let stem = Path::new(fname).file_stem().and_then(|s| s.to_str()).unwrap_or("");
                    let cached_en = series_dir.join(".subs_en").join(format!("{}.en.srt", stem));
                    let had_before = cached_en.is_file();
                    if crate::subs::find_or_extract_en_subtitles(&series_dir, fname, &local_p.to_string_lossy()).is_some()
                        && !had_before
                    {
                        en_extracted += 1;
                    }
                }
                if en_extracted > 0 {
                    upd_job(Box::new(move |j| {
                        j.push_event(
                            "info",
                            "subtitles",
                            None,
                            format!("Preserved {} embedded English subtitle track(s) in .subs_en/", en_extracted),
                        );
                    }));
                }
            }

            // --- TIER 2: Jimaku.cc + Franchise-Aware Kitsunekko + 2-Pass Auto-Sync ---
            let series_t2 = {
                let st = state_arc.lock().unwrap();
                st.library.iter().find(|a| a.id == anime_id).cloned()
            };
            if let Some(s2) = series_t2 {
                let needs_subs = s2.episodes.iter().any(|e| {
                    if !e.available || e.has_subtitles {
                        return false;
                    }
                    let Some(ref fnm) = e.filename else { return false };
                    if corrupt_files.contains(fnm) {
                        return false;
                    }
                    !crate::media_parser::parse_media_path(None, fnm).skip_by_default
                });
                if needs_subs {
                    set_ingest_job(
                        state_arc,
                        anime_id,
                        "subtitles",
                        "Searching Jimaku.cc & Kitsunekko + auto-timing…",
                        50,
                    );
                    let q_hint = opts.query_override.clone().unwrap_or_else(|| s2.title.clone());
                    upd_job(Box::new(move |j| {
                        j.touch_progress(format!("[SUBS] Tier 2 Jimaku/Kitsunekko search: \"{}\"", q_hint));
                        j.push_event(
                            "info",
                            "subtitles",
                            None,
                            format!("Tier 2: searching Jimaku/Kitsunekko for \"{}\"", q_hint),
                        );
                    }));
                    let match_res = crate::kitsunekko::match_series_subtitles_detailed(
                        &app_root,
                        &media_root,
                        &s2,
                        opts.query_override.as_deref(),
                        jimaku_key.as_deref(),
                        |ep, _default_path| resolve_media_input(ep),
                    );
                    match match_res {
                        Ok(res) => {
                            if res.downloaded > 0 {
                                changed = true;
                            }
                            let ep_fname_map: HashMap<String, String> = s2
                                .episodes
                                .iter()
                                .filter_map(|e| e.filename.as_ref().map(|f| (e.id.clone(), f.clone())))
                                .collect();
                            let warnings = res.warnings.clone();
                            let ep_outcomes = res.episode_results.clone();
                            let matched_folder = res.matched_folder.clone();
                            let src = res.source.clone();
                            let dl_count = res.downloaded;
                            for eo in &ep_outcomes {
                                if eo.status == "matched" {
                                    already_synced_eps.insert(eo.episode_id.clone());
                                }
                            }
                            upd_job(Box::new(move |j| {
                                for w in warnings {
                                    j.push_event("warn", "subtitles", None, w);
                                }
                                if dl_count > 0 {
                                    j.push_event(
                                        "info",
                                        "subtitles",
                                        None,
                                        format!(
                                            "Matched {} JP subtitle(s) via {} ({})",
                                            dl_count,
                                            if src.is_empty() { "kitsunekko" } else { &src },
                                            matched_folder
                                        ),
                                    );
                                } else {
                                    j.push_event(
                                        "warn",
                                        "subtitles",
                                        None,
                                        "Tier 2 (Jimaku/Kitsunekko) matched 0 new episodes",
                                    );
                                }
                                for eo in ep_outcomes {
                                    let fname = ep_fname_map
                                        .get(&eo.episode_id)
                                        .cloned()
                                        .unwrap_or_else(|| eo.episode_id.clone());
                                    let it = find_or_insert_job_item(j, &fname, Some(&eo.episode_id));
                                    match eo.status.as_str() {
                                        "matched" => {
                                            it.sub_source = eo.source.clone();
                                            it.sub_file = eo.subtitle_file.clone();
                                            it.subtitles = crate::pipeline::ItemStageCell::done(format!(
                                                "{} ({})",
                                                eo.source, eo.matched_folder
                                            ));
                                            if let Some(ref sr) = eo.sync {
                                                it.sync_delta_ms = sr.act1_delta_ms;
                                                it.sync_act2_delta_ms = sr.act2_delta_ms;
                                                it.sync_snr = sr.confidence_snr;
                                                it.sync = if sr.method == "error" || sr.method == "inconclusive" {
                                                    crate::pipeline::ItemStageCell::warning(
                                                        format!("{} (SNR {:.1})", sr.note, sr.confidence_snr),
                                                        sr.error.clone(),
                                                    )
                                                } else {
                                                    crate::pipeline::ItemStageCell::done(format!(
                                                        "{} ({:+}ms, SNR {:.1})",
                                                        sr.method, sr.act1_delta_ms, sr.confidence_snr
                                                    ))
                                                };
                                            }
                                        }
                                        "missing" | "error" => {
                                            if it.subtitles.status != "done" {
                                                it.subtitles = crate::pipeline::ItemStageCell::warning(
                                                    "No match in Jimaku/Kitsunekko",
                                                    eo.error.clone(),
                                                );
                                            }
                                        }
                                        _ => {}
                                    }
                                }
                            }));
                        }
                        Err(e) => {
                            let err_c = e.clone();
                            upd_job(Box::new(move |j| {
                                j.push_event(
                                    "warn",
                                    "subtitles",
                                    None,
                                    format!("Jimaku/Kitsunekko lookup failed: {}", err_c),
                                );
                            }));
                        }
                    }
                }
            }
            if changed {
                state_arc.lock().unwrap().rescan();
            }

            // --- TIER 3: Whisper AI Subtitle Fallback PERMANENTLY DISABLED (human JP subtitles only) ---
            {
                let missing_eps: Vec<(String, String)> = {
                    let st = state_arc.lock().unwrap();
                    st.library
                        .iter()
                        .find(|a| a.id == anime_id)
                        .map(|s| {
                            s.episodes
                                .iter()
                                .filter(|e| e.available && !e.has_subtitles)
                                .filter_map(|e| {
                                    let f = e.filename.as_ref()?;
                                    if corrupt_files.contains(f) {
                                        return None;
                                    }
                                    if let Some(ref set) = opts.only_filenames {
                                        if !set.contains(f) {
                                            return None;
                                        }
                                    }
                                    if crate::media_parser::parse_media_path(None, f).skip_by_default {
                                        return None;
                                    }
                                    Some((e.id.clone(), f.clone()))
                                })
                                .collect()
                        })
                        .unwrap_or_default()
                };
                for (eid, fname) in missing_eps {
                    upd_job(Box::new(move |j| {
                        let it = find_or_insert_job_item(j, &fname, Some(&eid));
                        it.subtitles = crate::pipeline::ItemStageCell::warning(
                            "Missing human JP subtitles",
                            Some("No human JP subtitles found in sidecar/embedded/Jimaku/Kitsunekko (Whisper AI fallback disabled)".into()),
                        );
                        j.push_event(
                            "warn",
                            "subtitles",
                            Some(fname),
                            "[SUB_MISSING] No human JP subtitles found — Whisper AI fallback is disabled",
                        );
                    }));
                }
            }

            // --- 2-PASS AUTO-TIME (folded cleanly into Stage 2: Subtitles!) ---
            set_ingest_job(
                state_arc,
                anime_id,
                "subtitles",
                "Auto-timing subtitles (2-pass Act 1 + Act 2)…",
                72,
            );
            let series_sync = {
                let st = state_arc.lock().unwrap();
                st.library.iter().find(|a| a.id == anime_id).cloned()
            };
            let mut synced_ok = 0usize;
            let mut synced_warn = 0usize;
            let mut sub_converted = false;
            if let Some(s_sync) = series_sync {
                for ep in s_sync.episodes.iter().filter(|e| e.available && e.has_subtitles) {
                    let Some(ref fname) = ep.filename else { continue };
                    let Some(ref sf) = ep.subtitle_file else { continue };
                    if let Some(ref set) = opts.only_filenames {
                        if !set.contains(fname) {
                            continue;
                        }
                    }
                    if !opts.force_resync && already_synced_eps.contains(&ep.id) {
                        synced_ok += 1;
                        continue;
                    }
                    let sub_p = series_dir.join(sf);
                    if !sub_p.is_file() {
                        continue;
                    }
                    let orig_backup = series_dir.join(".subs_orig").join(
                        sub_p.file_name().unwrap_or_default(),
                    );
                    if !opts.force_resync && orig_backup.is_file() {
                        synced_ok += 1;
                        continue;
                    }
                    let local_media_exists = series_dir.join(fname).is_file();
                    if !opts.force_resync && !local_media_exists {
                        synced_ok += 1;
                        let fname_c = fname.clone();
                        let eid_c = ep.id.clone();
                        upd_job(Box::new(move |j| {
                            let it = find_or_insert_job_item(j, &fname_c, Some(&eid_c));
                            if it.sync.status == "pending" {
                                it.sync = crate::pipeline::ItemStageCell::done("Existing R2 sub kept");
                            }
                        }));
                        continue;
                    }
                    let media_in = resolve_media_input(ep);
                    if media_in.is_empty() {
                        continue;
                    }
                    let f_step = fname.clone();
                    upd_job(Box::new(move |j| j.touch_progress(format!("[SUBS] Auto-timing {}", f_step))));
                    let jpn_idx = probes_by_file.get(fname).and_then(|p| p.jpn_audio_stream_idx);
                    let rep = crate::subs::auto_sync_subtitles_detailed(&media_in, &sub_p, jpn_idx);
                    if rep.applied {
                        sub_converted = true;
                    }
                    let fname_c = fname.clone();
                    let eid_c = ep.id.clone();
                    let is_warn = matches!(rep.method.as_str(), "inconclusive" | "error");
                    if is_warn {
                        synced_warn += 1;
                    } else {
                        synced_ok += 1;
                    }
                    upd_job(Box::new(move |j| {
                        let it = find_or_insert_job_item(j, &fname_c, Some(&eid_c));
                        it.sync_delta_ms = rep.act1_delta_ms;
                        it.sync_act2_delta_ms = rep.act2_delta_ms;
                        it.sync_snr = rep.confidence_snr;
                        if is_warn {
                            it.sync = crate::pipeline::ItemStageCell::warning(
                                format!("{} (SNR {:.1})", rep.note, rep.confidence_snr),
                                rep.error.clone(),
                            );
                        } else {
                            let a2 = rep
                                .act2_delta_ms
                                .map(|d| format!(" · Act2 {:+}ms", d))
                                .unwrap_or_default();
                            it.sync = crate::pipeline::ItemStageCell::done(format!(
                                "{} ({:+}ms{}, SNR {:.1})",
                                rep.method, rep.act1_delta_ms, a2, rep.confidence_snr
                            ));
                        }
                    }));
                }
            }
            if sub_converted {
                state_arc.lock().unwrap().rescan();
            }

            // Detect any remaining duplicate subtitle hashes AFTER matching!
            // Autonomous self-heal: quarantine duplicate clones and escalate with an alternate title once!
            let mut dup_groups = crate::pipeline::find_duplicate_subtitle_groups(&series_dir);
            if !dup_groups.is_empty() && opts.query_override.is_none() {
                let mut removed_dups = 0usize;
                for grp in &dup_groups {
                    // Keep the first file in each identical-hash group, quarantine identical duplicates
                    for dup_name in grp.iter().skip(1) {
                        let dp = series_dir.join(dup_name);
                        if dp.is_file() && fs::remove_file(&dp).is_ok() {
                            removed_dups += 1;
                        }
                    }
                }
                if removed_dups > 0 {
                    state_arc.lock().unwrap().rescan();
                    let alt_pair: Option<(crate::models::AnimeSeries, String)> = {
                        let st = state_arc.lock().unwrap();
                        st.library.iter().find(|a| a.id == anime_id).and_then(|s| {
                            let alt = if !s.jp_title.trim().is_empty() && s.jp_title.trim() != s.title.trim() {
                                s.jp_title.trim().to_string()
                            } else {
                                s.title.split(':').next().unwrap_or(&s.title).trim().to_string()
                            };
                            if alt.is_empty() { None } else { Some((s.clone(), alt)) }
                        })
                    };
                    if let Some((s_retry, alt_q)) = alt_pair {
                        let alt_log = alt_q.clone();
                        upd_job(Box::new(move |j| {
                            j.push_event(
                                "info",
                                "subtitles",
                                None,
                                format!("[AUTO-HEAL] Quarantined {} dup sub(s) -> re-matching \"{}\"", removed_dups, alt_log),
                            );
                        }));
                        let _ = crate::kitsunekko::match_series_subtitles_detailed(
                            &app_root,
                            &media_root,
                            &s_retry,
                            Some(alt_q.as_str()),
                            jimaku_key.as_deref(),
                            |ep, _default_path| resolve_media_input(ep),
                        );
                        state_arc.lock().unwrap().rescan();
                        dup_groups = crate::pipeline::find_duplicate_subtitle_groups(&series_dir);
                        if dup_groups.is_empty() {
                            AUTO_HEALED_TOTAL.fetch_add(1, Ordering::Relaxed);
                            upd_job(Box::new(move |j| {
                                j.auto_healed_count = j.auto_healed_count.saturating_add(1);
                                j.push_event("info", "subtitles", None, "[AUTO-HEAL] Duplicate subtitle hashes resolved");
                            }));
                        }
                    }
                }
            }
            let dup_count = dup_groups.len();
            if dup_count > 0 {
                let dup_lines: Vec<String> = dup_groups
                    .iter()
                    .take(5)
                    .map(|g| g.join(" == "))
                    .collect();
                upd_job(Box::new(move |j| {
                    for line in dup_lines {
                        j.push_event(
                            "warn",
                            "subtitles",
                            None,
                            format!("[SUB_DUP_HASH] Identical subs: {}", line),
                        );
                    }
                }));
            }

            // Summarize Stage 2 (Subtitles + Auto-Time) across all included episodes
            let (ready_c, miss_c, missing_names): (usize, usize, Vec<String>) = {
                let st = state_arc.lock().unwrap();
                st.library
                    .iter()
                    .find(|a| a.id == anime_id)
                    .map(|s| {
                        let mut r = 0usize;
                        let mut m = 0usize;
                        let mut names = Vec::new();
                        for ep in s.episodes.iter().filter(|e| e.available) {
                            let fname_opt = ep.filename.as_deref();
                            let is_extra = fname_opt
                                .map(|f| crate::media_parser::parse_media_path(None, f).skip_by_default)
                                .unwrap_or(false);
                            if ep.has_subtitles {
                                r += 1;
                            } else if !is_extra {
                                m += 1;
                                if let Some(fnm) = fname_opt {
                                    names.push(fnm.to_string());
                                }
                            }
                        }
                        (r, m, names)
                    })
                    .unwrap_or((0, 0, Vec::new()))
            };
            outcome.subs_ready = ready_c;
            outcome.subs_missing = miss_c;
            let sync_note = if synced_ok > 0 {
                format!(" · {} timed", synced_ok)
            } else {
                String::new()
            };
            let warn_sync_note = if synced_warn > 0 {
                format!(" ({} low-SNR)", synced_warn)
            } else {
                String::new()
            };
            upd_job(Box::new(move |j| {
                // Ensure every missing episode is explicitly represented as a warning item so SUB_MISSING lists it!
                for fnm in &missing_names {
                    let it = find_or_insert_job_item(j, fnm, None);
                    if it.subtitles.status != "done" {
                        if it.subtitles.status == "pending" {
                            it.subtitles = crate::pipeline::ItemStageCell::warning(
                                "Missing JP subtitles",
                                Some("No human JP subs found in sidecar/embedded/Jimaku/Kitsunekko (Whisper AI disabled)".into()),
                            );
                        }
                    }
                }
                if miss_c == 0 && dup_count == 0 && ready_c > 0 {
                    j.set_stage(
                        "subtitles",
                        "done",
                        format!("{}/{} JP subs{}{}", ready_c, ready_c, sync_note, warn_sync_note),
                        None,
                    );
                } else if dup_count > 0 && miss_c == 0 {
                    j.set_stage(
                        "subtitles",
                        "warning",
                        format!("{}/{} JP subs · {} dup group(s)", ready_c, ready_c, dup_count),
                        Some(format!("{} duplicate subtitle hash group(s)", dup_count)),
                    );
                } else if ready_c > 0 {
                    let sample = missing_names.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
                    j.set_stage(
                        "subtitles",
                        "warning",
                        format!("{}/{} JP subs ({} missing){}", ready_c, ready_c + miss_c, miss_c, sync_note),
                        Some(format!(
                            "{} episode(s) missing JP subtitles: {}{}",
                            miss_c,
                            sample,
                            if missing_names.len() > 3 { "…" } else { "" }
                        )),
                    );
                } else {
                    j.set_stage(
                        "subtitles",
                        "warning",
                        format!("0/{} episodes matched JP subtitles", miss_c),
                        Some("No human JP subtitles found across embedded/Jimaku/Kitsunekko (Whisper AI disabled)".into()),
                    );
                }
            }));
        }
    }

    // ==================== STAGE 3: PROCESS (TOKENIZE + MEDIA PREP + THUMBS + R2 CLOUD) ====================
    let mut prepped_rel_renames: HashMap<String, String> = HashMap::new();
    if run_stage("process") {
        set_ingest_job(
            state_arc,
            anime_id,
            "process",
            "Tokenizing subtitles, preparing media/thumbs & syncing R2…",
            78,
        );
        upd_job(Box::new(|j| {
            j.set_stage("process", "running", "Tokenizing + media prep + thumbnails + R2 sync…", None);
        }));

        // Also clear stale failed offload/prep cells on items that are now clean in R2 when no local copies remain
        if opts.only_filenames.is_none() {
            upd_job(Box::new(|j| {
                for it in &mut j.items {
                    if it.prep.status == "failed" {
                        it.prep = crate::pipeline::ItemStageCell::pending();
                    }
                    if it.offload.status == "failed" {
                        it.offload = crate::pipeline::ItemStageCell::pending();
                    }
                    if it.tokenize.status == "failed" {
                        it.tokenize = crate::pipeline::ItemStageCell::pending();
                    }
                    if it.trace.status == "failed" {
                        it.trace = crate::pipeline::ItemStageCell::pending();
                    }
                }
            }));
        }
        // --- 3A. Eager Sudachi Full Tokenization & Immersion Index ---
        let (morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            (
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };
        for _ in 0..30 {
            if morph_arc.lock().unwrap().is_some() {
                break;
            }
            thread::sleep(std::time::Duration::from_millis(200));
        }

        let eps_to_tok: Vec<(String, String, String, PathBuf)> = {
            let st = state_arc.lock().unwrap();
            st.library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|s| {
                    s.episodes
                        .iter()
                        .filter_map(|e| {
                            let sf = e.subtitle_file.as_ref()?;
                            let sp = series_dir.join(sf);
                            if !sp.is_file() {
                                return None;
                            }
                            let fnm = e.filename.clone().unwrap_or_else(|| e.id.clone());
                            Some((e.id.clone(), fnm, sf.clone(), sp))
                        })
                        .collect()
                })
                .unwrap_or_default()
        };

        let mut tok_ok = 0usize;
        let mut tok_fresh = 0usize;
        let mut tok_fail = 0usize;
        let mut new_mem_entries: Vec<(String, Vec<EpLemmaCount>)> = Vec::new();
        let total_tok = eps_to_tok.len();
        for (idx, (eid, fname, sf, sp)) in eps_to_tok.into_iter().enumerate() {
            if idx % 5 == 0 {
                let step = format!("[PROCESS] Tokenizing {}/{} episodes…", idx + 1, total_tok);
                upd_job(Box::new(move |j| j.touch_progress(step)));
            }
            if !opts.force_retokenize {
                if let Some(existing) =
                    crate::pipeline::load_episode_token_cache(&media_root, anime_id, &eid, &sp)
                {
                    let tc = existing.token_count;
                    let ul = existing.unique_lemmas;
                    new_mem_entries.push((
                        format!("{}::{}", anime_id, eid),
                        cached_lemmas_to_ep_counts(&existing.lemmas),
                    ));
                    tok_ok += 1;
                    upd_job(Box::new(move |j| {
                        let it = find_or_insert_job_item(j, &fname, Some(&eid));
                        it.token_count = tc;
                        it.unique_lemmas = ul;
                        it.tokenize = crate::pipeline::ItemStageCell::done(format!(
                            "{} tok · {} lemmas (cached)",
                            tc, ul
                        ));
                    }));
                    continue;
                }
            }
            let res = {
                let jm_g = jmdict_arc.lock().unwrap();
                let nm_g = jmnedict_arc.lock().unwrap();
                let mp_g = morph_arc.lock().unwrap();
                tokenize_and_cache_episode(
                    &sp,
                    &media_root,
                    anime_id,
                    &eid,
                    &sf,
                    mp_g.as_ref(),
                    jm_g.as_ref(),
                    nm_g.as_ref(),
                )
            };
            match res {
                Ok(cache) => {
                    let tc = cache.token_count;
                    let ul = cache.unique_lemmas;
                    let sc = cache.sentences.len();
                    new_mem_entries.push((
                        format!("{}::{}", anime_id, eid),
                        cached_lemmas_to_ep_counts(&cache.lemmas),
                    ));
                    tok_ok += 1;
                    tok_fresh += 1;
                    upd_job(Box::new(move |j| {
                        let it = find_or_insert_job_item(j, &fname, Some(&eid));
                        it.token_count = tc;
                        it.unique_lemmas = ul;
                        it.tokenize = crate::pipeline::ItemStageCell::done(format!(
                            "{} tok · {} lemmas · {} cues",
                            tc, ul, sc
                        ));
                    }));
                }
                Err(err) => {
                    tok_fail += 1;
                    let err_c = err.clone();
                    upd_job(Box::new(move |j| {
                        let it = find_or_insert_job_item(j, &fname, Some(&eid));
                        it.tokenize = crate::pipeline::ItemStageCell::failed("Tokenize failed", err_c.clone());
                        j.push_event("error", "process", Some(fname), format!("Tokenize failed: {}", err_c));
                    }));
                }
            }
        }
        if !new_mem_entries.is_empty() {
            // Automatically bake zero-latency `.oracle/` contextual sidecars for newly processed episodes!
            crate::oracle::spawn_background_oracle_bake(&app_root, anime_id);
            let idx_arc = {
                let mut st = state_arc.lock().unwrap();
                for (k, v) in &new_mem_entries {
                    st.ep_lemma_cache.insert(k.clone(), Arc::new(v.clone()));
                }
                st.library_rev = st.library_rev.saturating_add(1);
                Arc::clone(&st.lemma_index)
            };
            if let Ok(mut idx) = idx_arc.write() {
                for (k, v) in new_mem_entries {
                    if let Some((aid, eid)) = k.split_once("::") {
                        idx.ingest_episode(aid, eid, &v);
                    }
                }
            };
        }
        outcome.tokenized_ok = tok_ok;
        if tok_ok > 0 {
            upd_job(Box::new(move |j| {
                j.push_event(
                    "info",
                    "process",
                    None,
                    format!(
                        "Tokenized {}/{} episode(s) ({} freshly built into .tokens/)",
                        tok_ok,
                        tok_ok + tok_fail,
                        tok_fresh
                    ),
                );
            }));
        }

        // --- 3A-bis. Engine AI Narrative Trace Generation & Validation ---
        let mut trace_ok = 0usize;
        let mut trace_fresh = 0usize;
        let mut trace_fail = 0usize;
        {
            let (series_title_str, syn_file, trace_eps) = {
                let st = state_arc.lock().unwrap();
                let ser = st.library.iter().find(|a| a.id == anime_id);
                let stitle = ser.map(|s| s.title.clone()).unwrap_or_else(|| anime_id.to_string());
                let eps: Vec<(String, String, String, PathBuf)> = ser
                    .map(|s| {
                        s.episodes
                            .iter()
                            .filter(|e| e.available)
                            .filter_map(|e| {
                                let sf = e.subtitle_file.as_ref()?;
                                let sp = series_dir.join(sf);
                                if !sp.is_file() {
                                    return None;
                                }
                                let fnm = e.filename.clone().unwrap_or_else(|| e.id.clone());
                                if let Some(ref only_set) = opts.only_filenames {
                                    if !only_set.contains(&fnm) {
                                        return None;
                                    }
                                }
                                Some((e.id.clone(), fnm, e.title.clone(), sp))
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                (stitle, st.synopsis_file.clone(), eps)
            };

            if !trace_eps.is_empty() {
                match resolve_ai_auth(state_arc) {
                    Ok(auth) => {
                        let total_tr = trace_eps.len();
                        for (idx, (eid, fname, ep_title, sp)) in trace_eps.into_iter().enumerate() {
                            let Ok(cues) = crate::subs::load_subtitles(&sp) else {
                                continue;
                            };
                            if cues.is_empty() {
                                continue;
                            }
                            let key = format!("{}/{}", anime_id, eid);
                            if !opts.force_retrace {
                                let valid_beats = {
                                    let st = state_arc.lock().unwrap();
                                    st.synopses.episodes.get(&key).and_then(|existing| {
                                        if synopsis::validate_episode_synopsis(existing, &cues).is_ok() {
                                            Some(existing.beats.len())
                                        } else {
                                            None
                                        }
                                    })
                                };
                                if let Some(nb) = valid_beats {
                                    trace_ok += 1;
                                    upd_job(Box::new(move |j| {
                                        let it = find_or_insert_job_item(j, &fname, Some(&eid));
                                        it.trace = crate::pipeline::ItemStageCell::done(format!(
                                            "{} beats (verified)",
                                            nb
                                        ));
                                    }));
                                    continue;
                                }
                            }
                            let step = format!(
                                "[PROCESS] Generating AI Trace {}/{} ({})…",
                                idx + 1,
                                total_tr,
                                eid
                            );
                            upd_job(Box::new(move |j| j.touch_progress(step)));
                            let (work_title, _) = synopsis::builtin_series_synopsis(anime_id, &ep_title);
                            let display_series = if anime_id == "example-japanese-stories" {
                                work_title
                            } else {
                                series_title_str.clone()
                            };
                            match synopsis::generate_ai_synopsis(&auth, &display_series, &ep_title, &cues) {
                                Ok(gen) => {
                                    let nb = gen.beats.len();
                                    {
                                        let mut st = state_arc.lock().unwrap();
                                        st.synopses.episodes.insert(key, gen);
                                        st.synopses.save(&syn_file);
                                    }
                                    trace_ok += 1;
                                    trace_fresh += 1;
                                    upd_job(Box::new(move |j| {
                                        let it = find_or_insert_job_item(j, &fname, Some(&eid));
                                        it.trace = crate::pipeline::ItemStageCell::done(format!("{} beats", nb));
                                    }));
                                    thread::sleep(std::time::Duration::from_millis(250));
                                }
                                Err(err) => {
                                    trace_fail += 1;
                                    let err_c = err.clone();
                                    upd_job(Box::new(move |j| {
                                        let it = find_or_insert_job_item(j, &fname, Some(&eid));
                                        it.trace = crate::pipeline::ItemStageCell::failed("Trace failed", err_c.clone());
                                        j.push_event(
                                            "warn",
                                            "process",
                                            Some(fname),
                                            format!("AI Trace generation failed: {}", err_c),
                                        );
                                    }));
                                }
                            }
                        }
                        if trace_ok > 0 || trace_fail > 0 {
                            upd_job(Box::new(move |j| {
                                j.push_event(
                                    "info",
                                    "process",
                                    None,
                                    format!(
                                        "AI Traces: {}/{} verified ({} freshly generated)",
                                        trace_ok,
                                        trace_ok + trace_fail,
                                        trace_fresh
                                    ),
                                );
                            }));
                        }
                    }
                    Err(_) => {
                        for (eid, fname, _, _) in trace_eps {
                            upd_job(Box::new(move |j| {
                                let it = find_or_insert_job_item(j, &fname, Some(&eid));
                                if it.trace.status == "pending" {
                                    it.trace = crate::pipeline::ItemStageCell::skipped("No AI key");
                                }
                            }));
                        }
                    }
                }
            }
        }
        outcome.traces_ok = trace_ok;

        // --- 3B. Media Prep (JP-Only Audio/Codecs on local files) + Missing Thumbnails (local OR R2!) ---
        set_ingest_job(
            state_arc,
            anime_id,
            "process",
            "Preparing JP-only codecs & generating missing episode thumbnails…",
            86,
        );
        let ep_list_for_thumbs: Vec<crate::models::Episode> = {
            let st = state_arc.lock().unwrap();
            st.library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|s| s.episodes.iter().filter(|e| e.available).cloned().collect())
                .unwrap_or_default()
        };
        let ep_id_by_file: HashMap<String, String> = ep_list_for_thumbs
            .iter()
            .filter_map(|e| e.filename.as_ref().map(|f| (f.clone(), e.id.clone())))
            .collect();

        let mut prep_ok = 0usize;
        let mut prep_fail = 0usize;
        let mut any_changed = false;

        for (rel, path) in &local_media_files {
            if corrupt_files.contains(rel) || !path.is_file() {
                continue;
            }
            let f_step = rel.clone();
            upd_job(Box::new(move |j| j.touch_progress(format!("[PROCESS] Media prep {}", f_step))));
            let probe = probes_by_file
                .get(rel)
                .cloned()
                .unwrap_or_else(|| crate::subs::probe_media_integrity(&path.to_string_lossy()));
            if !probe.valid {
                continue;
            }
            if probe.has_video {
                if let Some(eid) = ep_id_by_file.get(rel) {
                    ensure_episode_thumb_before_offload(&series_dir, anime_id, eid, path);
                }
            }
            match crate::subs::prepare_japanese_only_media(path, &probe) {
                Ok((new_path, changed, note)) => {
                    prep_ok += 1;
                    if changed {
                        any_changed = true;
                        if let Ok(new_rel) = new_path.strip_prefix(&series_dir) {
                            let new_rel_str = new_rel.to_string_lossy().replace('\\', "/");
                            if new_rel_str != *rel {
                                prepped_rel_renames.insert(rel.clone(), new_rel_str);
                            }
                        }
                    }
                    let rel_c = rel.clone();
                    let note_c = note.clone();
                    upd_job(Box::new(move |j| {
                        let it = find_or_insert_job_item(j, &rel_c, None);
                        it.prep = crate::pipeline::ItemStageCell::done(note_c);
                    }));
                }
                Err(err) => {
                    prep_fail += 1;
                    let rel_c = rel.clone();
                    let err_c = err.clone();
                    upd_job(Box::new(move |j| {
                        let it = find_or_insert_job_item(j, &rel_c, None);
                        it.prep = crate::pipeline::ItemStageCell::failed("Media prep failed", err_c.clone());
                        j.push_event("error", "process", Some(rel_c), format!("Media prep failed: {}", err_c));
                    }));
                }
            }
        }

        // Repair missing thumbnails even for already-offloaded R2 video episodes!
        let mut thumbs_generated = 0usize;
        for ep in &ep_list_for_thumbs {
            let Some(ref fname) = ep.filename else { continue };
            if !crate::media_parser::parse_media_path(None, fname).is_video {
                continue;
            }
            let safe_eid: String = ep
                .id
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
                .collect();
            let thumb_a = series_dir.join(".thumbs").join(format!("{}.jpg", safe_eid));
            let thumb_b = series_dir.join(".thumbs").join(format!("ep-{:02}.jpg", ep.number));
            if thumb_a.is_file() || thumb_b.is_file() {
                continue;
            }
            let media_in = resolve_media_input(ep);
            if media_in.is_empty() {
                continue;
            }
            let eid_c = ep.id.clone();
            upd_job(Box::new(move |j| j.touch_progress(format!("[PROCESS] Extracting thumbnail for {}", eid_c))));
            if ensure_episode_thumb_from_input(&series_dir, anime_id, &ep.id, &media_in) {
                thumbs_generated += 1;
            }
        }
        if thumbs_generated > 0 {
            upd_job(Box::new(move |j| {
                j.push_event(
                    "info",
                    "process",
                    None,
                    format!("Generated {} missing episode thumbnail(s)", thumbs_generated),
                );
            }));
        }
        if any_changed {
            state_arc.lock().unwrap().rescan();
        }
        spawn_detect_series_skip(state_arc, anime_id.to_string(), false);

        // --- 3C. Cloudflare R2 Upload & HEAD Size Verification ---
        let mut media_ok = 0usize;
        let mut media_fail = 0usize;
        if !opts.skip_offload {
            if !has_r2 {
                upd_job(Box::new(|j| {
                    for it in &mut j.items {
                        if it.offload.status == "pending" {
                            it.offload = crate::pipeline::ItemStageCell::skipped("Local storage");
                        }
                    }
                }));
                outcome.all_media_offloaded_ok = true;
                for rel in &outcome.verified_media_files {
                    if !corrupt_files.contains(rel) {
                        outcome.durable_media_files.insert(rel.clone());
                    }
                }
                for (orig, prepped) in &prepped_rel_renames {
                    if !corrupt_files.contains(orig) && !corrupt_files.contains(prepped) {
                        if series_dir.join(prepped).is_file() {
                            outcome.durable_media_files.insert(orig.clone());
                            outcome.durable_media_files.insert(prepped.clone());
                        }
                    }
                }
            } else {
                set_ingest_job(
                    state_arc,
                    anime_id,
                    "process",
                    "Uploading & HEAD-verifying files in Cloudflare R2…",
                    92,
                );
                let mut remote_sizes: HashMap<String, u64> = HashMap::new();
                if let Ok(files) = cloud_sync::list_remote_media(&r2_url, &r2_secret) {
                    for f in &files {
                        remote_sizes.insert(f.key.clone(), f.size);
                    }
                    let mut st = state_arc.lock().unwrap();
                    st.remote_media = files;
                }

                let mut fresh_files = Vec::new();
                collect_local_files_recursive_rel(&series_dir, &series_dir, &mut fresh_files);
                let mut upload_items: Vec<(String, PathBuf, bool, u64)> = Vec::new();
                for (rel, path) in fresh_files {
                    let is_media = crate::media_parser::is_media_path(&path);
                    let is_sub = crate::media_parser::is_subtitle_path(&path);
                    if !is_media && !is_sub {
                        continue;
                    }
                    if is_media && corrupt_files.contains(&rel) {
                        outcome.all_media_offloaded_ok = false;
                        continue;
                    }
                    if is_media {
                        if let Some(ref set) = opts.only_filenames {
                            let orig_match = set.contains(&rel)
                                || prepped_rel_renames.values().any(|v| v == &rel);
                            if !orig_match {
                                continue;
                            }
                        }
                    }
                    let sz = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                    if sz == 0 {
                        continue;
                    }
                    upload_items.push((rel, path, is_media, sz));
                }
                upload_items.sort_by(|a, b| a.0.cmp(&b.0));

                let media_total = upload_items.iter().filter(|x| x.2).count();
                let mut media_done = 0usize;

                for (rel, path, is_media, sz) in upload_items {
                    let key = format!("media/{}/{}", anime_id, rel);
                    if is_media {
                        media_done += 1;
                        let mb = (sz as f64) / 1_048_576.0;
                        let step = format!(
                            "[PROCESS {}/{}] Uploading {} ({:.1} MB) → R2",
                            media_done, media_total, rel, mb
                        );
                        {
                            let mut st = state_arc.lock().unwrap();
                            st.r2_offload_status =
                                format!("Offloading {} ({}/{}) → R2", anime_id, media_done, media_total);
                        }
                        upd_job(Box::new(move |j| j.touch_progress(step)));
                    }
                    let size_matches = remote_sizes.get(&key).copied() == Some(sz) && sz > 0;
                    // CRITICAL: If a legacy zeroed/sparse R2 object has the exact same byte length as our
                    // newly healed local file, verify its 16-byte R2 header before skipping upload!
                    let already_in_r2 = if size_matches {
                        if is_media {
                            match cloud_sync::check_remote_media_header(&r2_url, &r2_secret, &key) {
                                Ok(true) => true,
                                Ok(false) => {
                                    let rel_c = rel.clone();
                                    upd_job(Box::new(move |j| {
                                        j.push_event(
                                            "warn",
                                            "process",
                                            Some(rel_c),
                                            "Existing R2 copy has all-zero sparse header — overwriting with verified local file",
                                        );
                                    }));
                                    false
                                }
                                Err(_) => false,
                            }
                        } else {
                            true
                        }
                    } else {
                        false
                    };
                    let upload_res = if already_in_r2 {
                        Ok(())
                    } else {
                        let ct = mime_for_ext(&path);
                        cloud_sync::upload_media_file(&r2_url, &r2_secret, anime_id, &rel, &path, ct)
                    };

                    match upload_res {
                        Ok(()) => {
                            if is_media {
                                let head_ok = if already_in_r2 {
                                    true
                                } else {
                                    let sz_ok = match cloud_sync::head_remote_media(&r2_url, &r2_secret, &key) {
                                        Ok(Some(remote_sz)) => remote_sz == sz && remote_sz > 0,
                                        _ => false,
                                    };
                                    let hdr_ok = sz_ok
                                        && cloud_sync::check_remote_media_header(&r2_url, &r2_secret, &key)
                                            .unwrap_or(false);
                                    hdr_ok
                                };
                                if head_ok {
                                    outcome.durable_media_files.insert(rel.clone());
                                    for (orig, prepped) in &prepped_rel_renames {
                                        if prepped == &rel {
                                            outcome.durable_media_files.insert(orig.clone());
                                        }
                                    }
                                    // Record verified R2 header & clear any prior .r2_corrupt.json entry!
                                    let mut vmap = crate::pipeline::load_r2_verified_map(&media_root, anime_id);
                                    vmap.insert(rel.clone(), sz);
                                    crate::pipeline::save_r2_verified_map(&media_root, anime_id, &vmap);
                                    let mut bad_list = crate::pipeline::load_r2_corrupt_list(&media_root, anime_id);
                                    if !bad_list.is_empty() {
                                        bad_list.retain(|x| !x.eq_ignore_ascii_case(&rel));
                                        crate::pipeline::save_r2_corrupt_list(&media_root, anime_id, &bad_list);
                                    }
                                    {
                                        let mut st = state_arc.lock().unwrap();
                                        if !st.remote_media.iter().any(|m| m.key == key) {
                                            st.remote_media.push(cloud_sync::RemoteMediaFile {
                                                key: key.clone(),
                                                size: sz,
                                            });
                                        }
                                        st.rescan();
                                    }
                                    let _ = fs::remove_file(&path);
                                    media_ok += 1;
                                    let rel_c = rel.clone();
                                    let mb = (sz as f64) / 1_048_576.0;
                                    upd_job(Box::new(move |j| {
                                        let it = find_or_insert_job_item(j, &rel_c, None);
                                        it.r2_verified = true;
                                        it.offload = crate::pipeline::ItemStageCell::done(format!(
                                            "Verified in R2 ({:.1} MB)",
                                            mb
                                        ));
                                        j.push_event(
                                            "info",
                                            "process",
                                            Some(rel_c),
                                            format!("R2 HEAD-verified ({:.1} MB) & freed local SSD copy", mb),
                                        );
                                    }));
                                } else {
                                    media_fail += 1;
                                    outcome.all_media_offloaded_ok = false;
                                    let rel_c = rel.clone();
                                    upd_job(Box::new(move |j| {
                                        let it = find_or_insert_job_item(j, &rel_c, None);
                                        it.offload = crate::pipeline::ItemStageCell::failed(
                                            "R2 HEAD verification mismatch",
                                            "Uploaded object size did not match local file; local copy preserved",
                                        );
                                        j.push_event(
                                            "error",
                                            "process",
                                            Some(rel_c),
                                            "[R2_UPLOAD_ERR] HEAD size check failed — kept local file safely",
                                        );
                                    }));
                                }
                            }
                        }
                        Err(err) => {
                            if is_media {
                                media_fail += 1;
                                outcome.all_media_offloaded_ok = false;
                                let rel_c = rel.clone();
                                let err_c = err.clone();
                                upd_job(Box::new(move |j| {
                                    let it = find_or_insert_job_item(j, &rel_c, None);
                                    it.offload = crate::pipeline::ItemStageCell::failed(
                                        "R2 upload failed",
                                        err_c.clone(),
                                    );
                                    j.push_event(
                                        "error",
                                        "process",
                                        Some(rel_c),
                                        format!("[R2_UPLOAD_ERR] {} (local copy preserved)", err_c),
                                    );
                                }));
                            }
                        }
                    }
                }

                if let Ok(files) = cloud_sync::list_remote_media(&r2_url, &r2_secret) {
                    let mut st = state_arc.lock().unwrap();
                    st.remote_media = files;
                    st.rescan();
                }
                {
                    let mut st = state_arc.lock().unwrap();
                    st.r2_offload_status.clear();
                }
                if outcome.all_media_offloaded_ok && outcome.verified_failed == 0 && opts.is_final_window {
                    let _ = crate::seeder::cleanup_offloaded_torrent(&app_root, anime_id);
                }
            }
        }

        // Roll up Stage 3: Process
        upd_job(Box::new(move |j| {
            let mut parts: Vec<String> = Vec::new();
            if tok_ok > 0 {
                parts.push(format!("{} tokenized", tok_ok));
            }
            if trace_ok > 0 {
                parts.push(format!("{} traced", trace_ok));
            }
            if prep_ok > 0 {
                parts.push(format!("{} prepped", prep_ok));
            }
            if thumbs_generated > 0 {
                parts.push(format!("+{} thumb(s)", thumbs_generated));
            }
            if media_ok > 0 {
                parts.push(format!("{} R2 verified", media_ok));
            } else if media_fail == 0 && has_r2 && !opts.skip_offload {
                parts.push("R2 synced".into());
            }
            let summary = if parts.is_empty() {
                "Media processed".into()
            } else {
                parts.join(" · ")
            };
            if media_fail > 0 || prep_fail > 0 {
                let mut errs = Vec::new();
                if media_fail > 0 {
                    errs.push(format!("{} file(s) failed R2 upload/HEAD verify", media_fail));
                }
                if prep_fail > 0 {
                    errs.push(format!("{} file(s) failed media prep", prep_fail));
                }
                j.set_stage("process", "failed", summary, Some(errs.join(" · ")));
            } else if tok_fail > 0 {
                j.set_stage(
                    "process",
                    "warning",
                    summary,
                    Some(format!("{} episode(s) failed Sudachi tokenization", tok_fail)),
                );
            } else {
                j.set_stage("process", "done", summary, None);
            }
        }));
    }

    // ==================== STAGE 4: READY & FINAL RECEIPT ====================
    clear_ingest_job(state_arc, anime_id);
    {
        let mut st = state_arc.lock().unwrap();
        st.r2_offload_status.clear();
        st.rescan();
    }
    let is_final = opts.is_final_window;
    let ok_flag = outcome.all_media_offloaded_ok && outcome.verified_failed == 0;
    let miss_subs = outcome.subs_missing;
    let tok_ok = outcome.tokenized_ok;
    upd_job(Box::new(move |j| {
        if is_final {
            let stage_has_err = j.stages.iter().any(|s| s.key != "ready" && s.status == "failed");
            let stage_has_warn = j.stages.iter().any(|s| s.key != "ready" && s.status == "warning");
            if !ok_flag || stage_has_err {
                j.set_stage(
                    "ready",
                    "failed",
                    "Blocked — inspect error diagnostics below",
                    Some("One or more files failed verification, prep, or R2 upload".into()),
                );
            } else if miss_subs > 0 || stage_has_warn {
                j.set_stage(
                    "ready",
                    "warning",
                    if miss_subs > 0 {
                        format!("Playable ({} tokenized · {} missing JP subs)", tok_ok, miss_subs)
                    } else {
                        format!("Playable ({} tokenized · check warnings)", tok_ok)
                    },
                    None,
                );
            } else {
                j.set_stage(
                    "ready",
                    "done",
                    format!("Ready in Anime ({} pre-tokenized)", tok_ok),
                    None,
                );
                j.push_event("info", "ready", None, "Pipeline complete — 100% ready in Anime library");
            }
        } else {
            j.set_stage(
                "ready",
                "running",
                format!("Window ready ({} tokenized) — streaming next window…", tok_ok),
                None,
            );
        }
        j.recompute_overall_status();
        if let Some(ref stuck) = j.stuck_reason.clone() {
            j.push_event("error", "ready", None, format!("[STUCK_LOOP] {}", stuck));
        }
    }));

    outcome
}

pub(super) fn spawn_pipeline_for_series(
    state_arc: &Arc<Mutex<SharedState>>,
    anime_id: String,
    opts: PipelineRunOpts,
) {
    let st_clone = Arc::clone(state_arc);
    thread::spawn(move || {
        run_nine_stage_pipeline_sync(&st_clone, &anime_id, &opts);
    });
}

#[derive(Clone)]
struct TraceTaskItem {
    anime_id: String,
    series_title: String,
    episode_id: String,
    episode_title: String,
    sub_path: PathBuf,
    was_invalid: bool,
}

/// Fast, crash-safe Engine Trace Sync worker:
/// 1) Prunes orphaned anime keys from `data/synopses.json`
/// 2) Repairs invalid/drifted traces FIRST, then backfills missing traces with 4 concurrent Gemini workers
/// 3) Persists `data/synopses.json` atomically after every single completed episode and tracks live Engine job progress!
pub(super) fn spawn_engine_trace_backfill(
    state_arc: &Arc<Mutex<SharedState>>,
    target_series: Option<String>,
    force: bool,
) -> Result<serde_json::Value, String> {
    let auth = resolve_ai_auth(state_arc)?;
    if TRACE_BACKFILL_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(serde_json::json!({
            "ok": true,
            "already_running": true,
            "job_id": "trace-sync",
            "queued": 0
        }));
    }

    let (app_root, syn_file, pruned_orphans, invalid_tasks, missing_tasks) = {
        let mut st = state_arc.lock().unwrap();
        let app_root = st.app_root.clone();
        let media_root = st.media_root.clone();
        let syn_file = st.synopsis_file.clone();

        let mut valid_keys: HashSet<String> = HashSet::new();
        for ser in &st.library {
            for ep in &ser.episodes {
                if ep.available && ep.subtitle_file.is_some() {
                    valid_keys.insert(format!("{}/{}", ser.id, ep.id));
                }
            }
        }
        let pruned = synopsis::prune_orphan_anime_entries(&mut st.synopses, &valid_keys);
        if pruned > 0 {
            st.synopses.save(&syn_file);
        }

        let mut invalid_q: Vec<TraceTaskItem> = Vec::new();
        let mut missing_q: Vec<TraceTaskItem> = Vec::new();
        for ser in &st.library {
            if let Some(ref only_sid) = target_series {
                if only_sid != "all" && ser.id != *only_sid {
                    continue;
                }
            }
            let dir = media_root.join(&ser.id);
            for ep in &ser.episodes {
                if !ep.available {
                    continue;
                }
                let Some(ref sf) = ep.subtitle_file else {
                    continue;
                };
                let sp = dir.join(sf);
                if !sp.is_file() {
                    continue;
                }
                let key = format!("{}/{}", ser.id, ep.id);
                let existing = st.synopses.episodes.get(&key);
                let task = TraceTaskItem {
                    anime_id: ser.id.clone(),
                    series_title: ser.title.clone(),
                    episode_id: ep.id.clone(),
                    episode_title: ep.title.clone(),
                    sub_path: sp.clone(),
                    was_invalid: false,
                };
                if force {
                    missing_q.push(task);
                    continue;
                }
                match existing {
                    Some(entry) if entry.ai_generated => {
                        if let Ok(cues) = crate::subs::load_subtitles(&sp) {
                            if !cues.is_empty()
                                && synopsis::validate_episode_synopsis(entry, &cues).is_err()
                            {
                                let mut inv = task;
                                inv.was_invalid = true;
                                invalid_q.push(inv);
                            }
                        }
                    }
                    _ => missing_q.push(task),
                }
            }
        }
        (app_root, syn_file, pruned, invalid_q, missing_q)
    };

    let invalid_count = invalid_tasks.len();
    let missing_count = missing_tasks.len();
    let total_queued = invalid_count + missing_count;

    if total_queued == 0 {
        TRACE_BACKFILL_RUNNING.store(false, Ordering::SeqCst);
        return Ok(serde_json::json!({
            "ok": true,
            "job_id": "trace-sync",
            "pruned_orphans": pruned_orphans,
            "invalid_queued": 0,
            "missing_queued": 0,
            "queued": 0
        }));
    }

    let jid = match target_series.as_deref() {
        Some(sid) if !sid.is_empty() && sid != "all" => format!("trace-{}", sid),
        _ => "trace-sync".to_string(),
    };
    let label = match target_series.as_deref() {
        Some(sid) if !sid.is_empty() && sid != "all" => format!("AI Traces: {}", sid),
        _ => format!("Catalogue AI Traces ({} eps)", total_queued),
    };
    let mut pjob = crate::pipeline::PipelineJob::new(
        jid.clone(),
        "repair",
        &label,
        target_series.as_deref().unwrap_or(""),
    );
    pjob.set_stage("acquire", "done", format!("{} episode(s) queued", total_queued), None);
    pjob.set_stage("subtitles", "done", "Subtitles verified", None);
    pjob.set_stage(
        "process",
        "running",
        format!("0/{} AI traces ({} repairs · {} backfill)", total_queued, invalid_count, missing_count),
        None,
    );
    pjob.touch_progress(format!("[TRACE 0/{}] Starting Engine AI Trace sync…", total_queued));
    if pruned_orphans > 0 {
        pjob.push_event(
            "info",
            "process",
            None,
            format!("Pruned {} orphaned anime key(s) from synopses.json", pruned_orphans),
        );
    }
    crate::pipeline::upsert_job(&app_root, pjob);

    let mut combined = VecDeque::with_capacity(total_queued);
    for t in invalid_tasks {
        combined.push_back(t);
    }
    for t in missing_tasks {
        combined.push_back(t);
    }

    let queue_arc = Arc::new(Mutex::new(combined));
    let done_cnt = Arc::new(AtomicUsize::new(0));
    let ok_cnt = Arc::new(AtomicUsize::new(0));
    let fail_cnt = Arc::new(AtomicUsize::new(0));
    let st_clone = Arc::clone(state_arc);
    let jid_bg = jid.clone();

    thread::spawn(move || {
        let worker_n = 4usize.min(total_queued.max(1));
        let mut handles = Vec::with_capacity(worker_n);
        for _ in 0..worker_n {
            let q = Arc::clone(&queue_arc);
            let st_w = Arc::clone(&st_clone);
            let auth_w = auth.clone();
            let syn_f = syn_file.clone();
            let app_r = app_root.clone();
            let jid_w = jid_bg.clone();
            let done_w = Arc::clone(&done_cnt);
            let ok_w = Arc::clone(&ok_cnt);
            let fail_w = Arc::clone(&fail_cnt);

            handles.push(thread::spawn(move || {
                loop {
                    let task = {
                        let mut g = q.lock().unwrap();
                        g.pop_front()
                    };
                    let Some(task) = task else { break };
                    let key = format!("{}/{}", task.anime_id, task.episode_id);
                    let cues = match crate::subs::load_subtitles(&task.sub_path) {
                        Ok(c) if !c.is_empty() => c,
                        _ => {
                            done_w.fetch_add(1, Ordering::SeqCst);
                            continue;
                        }
                    };
                    let (work_title, _) =
                        synopsis::builtin_series_synopsis(&task.anime_id, &task.episode_title);
                    let display_series = if task.anime_id == "example-japanese-stories" {
                        work_title
                    } else {
                        task.series_title.clone()
                    };

                    let mut res = synopsis::generate_ai_synopsis(
                        &auth_w,
                        &display_series,
                        &task.episode_title,
                        &cues,
                    );
                    if let Err(ref e) = res {
                        if e.contains("HTTP 429") || e.contains("HTTP 503") || e.contains("timed out") {
                            thread::sleep(std::time::Duration::from_secs(4));
                            res = synopsis::generate_ai_synopsis(
                                &auth_w,
                                &display_series,
                                &task.episode_title,
                                &cues,
                            );
                        }
                    }

                    let finished = done_w.fetch_add(1, Ordering::SeqCst) + 1;
                    match res {
                        Ok(gen) => {
                            let nb = gen.beats.len();
                            {
                                let mut st = st_w.lock().unwrap();
                                st.synopses.episodes.insert(key.clone(), gen);
                                st.synopses.save(&syn_f);
                            }
                            let ok_now = ok_w.fetch_add(1, Ordering::SeqCst) + 1;
                            let fail_now = fail_w.load(Ordering::SeqCst);
                            if task.was_invalid || finished == total_queued || finished % 4 == 0 {
                                let key_c = key.clone();
                                let tag = if task.was_invalid { "Repaired" } else { "Generated" };
                                crate::pipeline::update_job(&app_r, &jid_w, move |j| {
                                    j.set_stage(
                                        "process",
                                        "running",
                                        format!("{}/{} synced ({} ok · {} err)", finished, total_queued, ok_now, fail_now),
                                        None,
                                    );
                                    j.touch_progress(format!(
                                        "[TRACE {}/{}] {} {} ({} beats)",
                                        finished, total_queued, tag, key_c, nb
                                    ));
                                    if task.was_invalid {
                                        j.push_event(
                                            "info",
                                            "process",
                                            Some(key_c),
                                            format!("Repaired invalid AI Trace ({} validated beats)", nb),
                                        );
                                    }
                                });
                            }
                        }
                        Err(err) => {
                            let fail_now = fail_w.fetch_add(1, Ordering::SeqCst) + 1;
                            let ok_now = ok_w.load(Ordering::SeqCst);
                            let key_c = key.clone();
                            let err_c = err.clone();
                            crate::pipeline::update_job(&app_r, &jid_w, move |j| {
                                j.set_stage(
                                    "process",
                                    "running",
                                    format!("{}/{} synced ({} ok · {} err)", finished, total_queued, ok_now, fail_now),
                                    None,
                                );
                                j.push_event(
                                    "warn",
                                    "process",
                                    Some(key_c),
                                    format!("Trace failed: {}", err_c),
                                );
                            });
                        }
                    }
                    thread::sleep(std::time::Duration::from_millis(220));
                }
            }));
        }
        for h in handles {
            let _ = h.join();
        }
        let ok_final = ok_cnt.load(Ordering::SeqCst);
        let fail_final = fail_cnt.load(Ordering::SeqCst);
        crate::pipeline::update_job(&app_root, &jid_bg, move |j| {
            let summary = format!("{} AI trace(s) verified ({} failed)", ok_final, fail_final);
            if fail_final > 0 && ok_final == 0 {
                j.set_stage("process", "failed", summary.clone(), Some("All trace requests failed".into()));
                j.set_stage("ready", "failed", summary, None);
            } else if fail_final > 0 {
                j.set_stage("process", "warning", summary.clone(), Some(format!("{} episode(s) failed", fail_final)));
                j.set_stage("ready", "warning", summary, None);
            } else {
                j.set_stage("process", "done", summary.clone(), None);
                j.set_stage("ready", "done", format!("Catalogue Traces 100% synced ({})", ok_final), None);
                j.push_event("info", "ready", None, format!("Engine Trace sync complete: {} verified", ok_final));
            }
            j.recompute_overall_status();
        });
        TRACE_BACKFILL_RUNNING.store(false, Ordering::SeqCst);
    });

    Ok(serde_json::json!({
        "ok": true,
        "job_id": jid,
        "pruned_orphans": pruned_orphans,
        "invalid_queued": invalid_count,
        "missing_queued": missing_count,
        "queued": total_queued
    }))
}

/// THE SINGLE UNIFIED AUTONOMOUS PIPELINE COORDINATOR:
/// Replaces the 3 old racing pollers (`spawn_background_r2_offloader`, `GET /api/seeder/status`,
/// and `serve_loop` 12s thread) with ONE serialized, crash-safe 9-stage pipeline loop!
/// Never silently mutates existing legacy folders on boot — existing library issues are surfaced
/// transparently in Library Audit & Repair for opt-in 1-click repair.
pub(super) fn spawn_background_r2_offloader(state_arc: &Arc<Mutex<SharedState>>) {
    let st_clone = Arc::clone(state_arc);
    thread::spawn(move || {
        // 0. Auto-resume any cached aria2c session once at startup + fetch R2 inventory right away!
        let (init_root, init_url, init_secret) = {
            let st = st_clone.lock().unwrap();
            (
                st.app_root.clone(),
                st.cloud_sync_url(),
                st.cloud_sync_secret.trim().to_string(),
            )
        };
        crate::seeder::auto_resume_if_cached(&init_root);
        if !init_url.is_empty() {
            if let Ok(files) = cloud_sync::list_remote_media(&init_url, &init_secret) {
                let mut st = st_clone.lock().unwrap();
                st.remote_media = files;
                st.rescan();
            }
        }
        // Self-heal stale Engine job alerts on startup:
        // 1) Any series whose live library audit currently has ZERO issues automatically promotes stale
        //    needs_attention / failed / STUCK_LOOP repair & heal jobs to `complete` (never cries wolf!).
        // 2) Any old failed `repair-*` job superseded by an active/newer `heal-*` job for the same series is retired cleanly.
        {
            let (mroot, lib_snap, has_r2_now) = {
                let st = st_clone.lock().unwrap();
                (st.media_root.clone(), st.library.clone(), !st.cloud_sync_url().is_empty())
            };
            let report = crate::pipeline::audit_library(&init_root, &mroot, &lib_snap, has_r2_now);
            let clean_series: HashSet<String> = report
                .series
                .iter()
                .filter(|s| s.issues.is_empty())
                .map(|s| s.series_id.clone())
                .collect();
            let active_stream_ids: HashSet<String> = crate::seeder::load_stream_queue(&init_root)
                .into_iter()
                .map(|j| j.id)
                .collect();
            crate::pipeline::mutate_jobs(&init_root, |jobs| {
                let active_heal_series: HashSet<String> = jobs
                    .iter()
                    .filter(|j| j.id.starts_with("heal-") && (active_stream_ids.contains(&j.id) || j.status == "active" || j.status == "complete"))
                    .map(|j| j.resolved_series_id.clone())
                    .filter(|s| !s.is_empty())
                    .collect();
                jobs.retain(|j| {
                    !(j.id.starts_with("repair-")
                        && matches!(j.status.as_str(), "failed" | "needs_attention")
                        && !j.resolved_series_id.is_empty()
                        && active_heal_series.contains(&j.resolved_series_id))
                });
                for j in jobs.iter_mut() {
                    if !j.resolved_series_id.is_empty()
                        && clean_series.contains(&j.resolved_series_id)
                        && !active_stream_ids.contains(&j.id)
                        && matches!(j.status.as_str(), "needs_attention" | "failed")
                    {
                        j.stuck_reason = None;
                        j.diagnostics.clear();
                        j.repeat_count = 0;
                        j.last_failure_sig.clear();
                        for st in &mut j.stages {
                            if matches!(st.status.as_str(), "warning" | "failed") {
                                st.status = "done".into();
                                st.error = None;
                            }
                        }
                        j.set_stage("ready", "done", "Auto-resolved (library audit clean)", None);
                        j.push_event("info", "ready", None, "Auto-resolved stale alert: live library audit reports 0 issues");
                        j.status = "complete".into();
                    }
                }
            });
        }

        thread::sleep(std::time::Duration::from_secs(3));
        loop {
            let (app_root, media_root, has_r2) = {
                let st = st_clone.lock().unwrap();
                (
                    st.app_root.clone(),
                    st.media_root.clone(),
                    !st.cloud_sync_url().is_empty(),
                )
            };

            // 1. Keep live aria2 transfer metrics (bytes, speed, peers) synced into jobs.json
            let live_st = crate::seeder::get_status(&app_root);
            crate::seeder::sync_live_status_to_jobs(&app_root, &live_st);

            // 2. Episode-by-episode streaming torrent windows:
            //    CRITICAL ORDER: Run 9-stage pipeline (Verify -> Identify -> Subs WHILE LOCAL ->
            //    Auto-Time WHILE LOCAL -> Tokenize -> Prep JP-only -> R2 Offload & HEAD Verify)
            //    BEFORE calling `finish_stream_window`!
            let stream_ready = crate::seeder::tick_streaming_batches(&app_root, &media_root);
            if !stream_ready.is_empty() {
                st_clone.lock().unwrap().rescan();
                for win in stream_ready {
                    let verified_indices: Vec<usize> = if win.placed_files.is_empty() {
                        Vec::new()
                    } else {
                        let only_set: HashSet<String> = win
                            .placed_files
                            .iter()
                            .map(|(_, fname, _)| fname.clone())
                            .collect();
                        let opts = PipelineRunOpts {
                            job_id: Some(win.job_id.clone()),
                            only_filenames: Some(only_set),
                            is_final_window: win.is_final_window
                                && win.place_errors.is_empty()
                                && win.failed_place_indices.is_empty(),
                            ..Default::default()
                        };
                        let outcome = run_nine_stage_pipeline_sync(&st_clone, &win.series_id, &opts);
                        win.placed_files
                            .iter()
                            .filter_map(|(idx, fname, dst)| {
                                if win.failed_place_indices.contains(idx) {
                                    return None;
                                }
                                let is_media = crate::media_parser::is_media_path(Path::new(fname));
                                let durable = if is_media {
                                    !outcome.failed_media_files.contains(fname)
                                        && outcome.durable_media_files.contains(fname)
                                } else {
                                    dst.is_file() && outcome.verified_failed == 0
                                };
                                durable.then_some(*idx)
                            })
                            .collect()
                    };
                    crate::seeder::finish_stream_window_verified(
                        &app_root,
                        &win,
                        &verified_indices,
                        has_r2,
                    );
                }
            }

            // 3. Auto-catalogue any newly completed non-windowed (1–2 ep) torrents and run full 9-stage pipeline!
            let newly = crate::seeder::auto_catalogue_completed_detailed(&app_root, &media_root);
            if !newly.is_empty() {
                st_clone.lock().unwrap().rescan();
                for cat in newly {
                    let opts = PipelineRunOpts {
                        job_id: if cat.job_id.is_empty() {
                            None
                        } else {
                            Some(cat.job_id.clone())
                        },
                        is_final_window: true,
                        ..Default::default()
                    };
                    spawn_pipeline_for_series(&st_clone, cat.series_id, opts);
                }
            }

            // 4. Quiet Autonomous Self-Healing Supervisor (silently swoops recoverable technical failures!)
            let now_ts = timeutil::now_unix_secs();
            let heal_candidate: Option<(String, String, bool, bool)> = {
                let all_jobs = crate::pipeline::load_jobs(&app_root);
                let any_active = all_jobs.iter().any(|j| j.status == "active");
                if any_active {
                    None
                } else {
                    all_jobs.into_iter().find_map(|j| {
                        if !j.is_recoverable_technical_failure() {
                            return None;
                        }
                        let backoff = j.auto_heal_backoff_secs();
                        let ref_ts = if j.last_auto_heal_at > 0 { j.last_auto_heal_at } else { j.updated_at };
                        if now_ts.saturating_sub(ref_ts) < backoff {
                            return None;
                        }
                        let force_resub = j.diagnostics.iter().any(|d| d.code == "SUB_DUP_HASH");
                        let force_retok = j.diagnostics.iter().any(|d| d.code == "PROCESS_ERR");
                        Some((j.id, j.resolved_series_id, force_resub, force_retok))
                    })
                }
            };
            if let Some((jid, sid, force_resub, force_retok)) = heal_candidate {
                crate::pipeline::update_job(&app_root, &jid, |j| {
                    j.auto_heal_attempts = j.auto_heal_attempts.saturating_add(1);
                    j.last_auto_heal_at = now_ts;
                    j.push_event(
                        "info",
                        "ready",
                        None,
                        format!("[AUTO-HEAL] Silent recovery attempt {}/3", j.auto_heal_attempts),
                    );
                });
                let opts = PipelineRunOpts {
                    job_id: Some(jid.clone()),
                    force_resub,
                    force_retokenize: force_retok,
                    is_final_window: true,
                    ..Default::default()
                };
                let _ = run_nine_stage_pipeline_sync(&st_clone, &sid, &opts);
                // If auto-heal promoted the job out of technical failure, count it!
                let healed_now = crate::pipeline::load_jobs(&app_root)
                    .into_iter()
                    .find(|j| j.id == jid)
                    .map(|j| j.status == "complete" || j.dead_end)
                    .unwrap_or(false);
                if healed_now {
                    AUTO_HEALED_TOTAL.fetch_add(1, Ordering::Relaxed);
                    crate::pipeline::update_job(&app_root, &jid, |j| {
                        j.auto_healed_count = j.auto_healed_count.saturating_add(1);
                    });
                }
            }

            let sleep_secs = if crate::seeder::has_active_stream_jobs(&app_root) || live_st.active_count > 0 {
                5
            } else {
                10
            };
            thread::sleep(std::time::Duration::from_secs(sleep_secs));
        }
    });
}

