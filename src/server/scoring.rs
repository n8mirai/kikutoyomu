use super::*;

pub(super) fn series_name_set(media_root: &Path, anime_id: &str) -> HashSet<String> {
    let mut set = HashSet::new();
    for ch in crate::kitsunekko::load_series_characters(media_root, anime_id) {
        let nat_clean = ch.native.replace(' ', "");
        if nat_clean.chars().count() >= 2 {
            set.insert(nat_clean);
        }
        for a in ch.aliases {
            if a.chars().count() >= 2 {
                set.insert(a);
            }
        }
    }
    set
}

/// Unified per-episode lemma counter shared by Series 5-Brain Meter AND Episode % Badges.
/// Always applies `series_name_set` + `JMnedict` and strips `(annotations)` and punctuation,
/// while preserving `auto_ignore` flags so per-user `unignored` overrides stay 100% accurate!
pub(super) fn tokenize_episode_lemma_counts(
    spath: &Path,
    media_root: &Path,
    anime_id: &str,
    morph: Option<&MorphAnalyzer>,
    jmdict: Option<&LocalJmDict>,
    jmnedict: Option<&LocalNameDict>,
) -> Vec<EpLemmaCount> {
    let Some(mp) = morph else { return Vec::new() };
    let Ok(cues) = subs::load_subtitles(spath) else { return Vec::new() };
    let sn = series_name_set(media_root, anime_id);
    let sn_opt = if sn.is_empty() { None } else { Some(&sn) };
    // Aggregate by (lemma, auto_ignore, content) preserving first reading
    let mut map: HashMap<(String, bool, bool), (String, u32)> = HashMap::new();
    for cue in &cues {
        for tk in mp.tokenize_line_full(&cue.text, jmdict, jmnedict, sn_opt) {
            if tk.annotation || tk.pos == "記号" || tk.lemma.is_empty() || !crate::vocab::has_jp_char(&tk.lemma) {
                continue;
            }
            let e = map
                .entry((tk.lemma, tk.ignore, tk.content))
                .or_insert_with(|| (tk.reading, 0));
            e.1 += 1;
        }
    }
    map.into_iter()
        .map(|((lemma, auto_ignore, content), (reading, count))| EpLemmaCount {
            lemma,
            reading,
            content,
            auto_ignore,
            count,
        })
        .collect()
}

/// Scores comprehension for a slice of `EpLemmaCount` strictly through `VocabStore::resolve_status`.
/// Consistent everywhere:
///   - Counts real content words (`c.content && !c.auto_ignore`) PLUS any word the user explicitly
///     un-ignored / tracked (`overrides_auto_ignore`), NEVER inflating % with grammar particles (`の`/`ます`)!
///   - `WordStatus::Ignored` is strictly EXCLUDED from both numerator and denominator!
/// Returns `(known_tokens, total_tokens, known_unique, unknown_unique)`.
pub(super) fn score_episode_counts(
    counts: &[EpLemmaCount],
    vocab: &VocabStore,
    jmdict: Option<&LocalJmDict>,
) -> (u64, u64, u32, u32) {
    let mut known_toks: u64 = 0;
    let mut total_toks: u64 = 0;
    let mut known_uniq_set: HashSet<String> = HashSet::new();
    let mut unk_uniq_set: HashSet<String> = HashSet::new();
    for c in counts {
        let active = (c.content && !c.auto_ignore)
            || vocab.overrides_auto_ignore(jmdict, &c.lemma, &c.reading);
        if !active {
            continue;
        }
        let (st, canon) = vocab.resolve_status(jmdict, &c.lemma, &c.reading, false);
        if st == WordStatus::Ignored {
            continue;
        }
        let n = c.count as u64;
        total_toks += n;
        if st == WordStatus::Known {
            known_toks += n;
            known_uniq_set.insert(canon);
        } else {
            unk_uniq_set.insert(canon);
        }
    }
    (known_toks, total_toks, known_uniq_set.len() as u32, unk_uniq_set.len() as u32)
}

/// Unified monolingual-definition comprehension scorer shared across `/api/monolingual/readiness`,
/// `/api/dict`, `/api/dict/entry`, `/api/dict/search`, `/api/dict/context`, and Card Studio.
/// Excludes explicitly ignored words from denominator.
pub(super) fn score_mono_tokens(
    lemmas: &[String],
    vocab: &VocabStore,
    jmdict: Option<&LocalJmDict>,
) -> (usize, usize, Vec<String>) {
    let mut known_c = 0usize;
    let mut total_c = 0usize;
    let mut unks: Vec<String> = Vec::new();
    for l in lemmas {
        let (st, canon) = vocab.resolve_status(jmdict, l, "", false);
        if st == WordStatus::Ignored {
            continue;
        }
        total_c += 1;
        if st == WordStatus::Known {
            known_c += 1;
        } else {
            let key = if canon.is_empty() { l.clone() } else { canon };
            if !unks.contains(&key) {
                unks.push(key);
            }
        }
    }
    (known_c, total_c, unks)
}

/// Canonical token-level monolingual definition scorer powered by `KnownWordEngine`.
/// Evaluates EVERY non-punctuation, non-annotation token (including adverbs like `さっぱり`
/// and 1-kanji nouns like `気` even when `tk.content == false`!) using the EXACT same
/// `resolve_status` rules as subtitle highlighting, Flex, and Sango Poker.
/// Guarantees that a definition with ANY unknown/learning word NEVER falsely claims 100%!
pub(super) fn score_mono_definition_tokens(
    tokens: &[MorphToken],
    exclude_words: &[&str],
    engine: &crate::knowledge::KnownWordEngine<'_>,
) -> (usize, usize, Vec<String>, u8, bool) {
    let mut known_c = 0usize;
    let mut total_c = 0usize;
    let mut unks: Vec<String> = Vec::new();
    for tk in tokens {
        if tk.annotation || tk.pos == "記号" || tk.lemma.trim().is_empty() {
            continue;
        }
        if !crate::vocab::has_jp_char(&tk.surface) && !crate::vocab::has_jp_char(&tk.lemma) {
            continue;
        }
        let (st, canon) = engine.resolve_status(&tk.lemma, &tk.reading, tk.ignore);
        if st == WordStatus::Ignored {
            continue;
        }
        let key = if canon.is_empty() { tk.lemma.clone() } else { canon };
        if exclude_words.iter().any(|&ex| !ex.is_empty() && (ex == tk.lemma || ex == key || ex == tk.surface)) {
            continue;
        }
        total_c += 1;
        if st == WordStatus::Known {
            known_c += 1;
        } else if !unks.contains(&key) {
            unks.push(key);
        }
    }
    let pct: u8 = if total_c == 0 {
        0
    } else if !unks.is_empty() {
        ((known_c * 100) / total_c).min(99) as u8
    } else {
        100
    };
    let ready = total_c > 0 && (unks.is_empty() || (total_c >= 5 && unks.len() <= 1 && pct >= 80));
    (known_c, total_c, unks, pct, ready)
}

/// Converts tokenized monolingual definition tokens into frontend-ready `MonoDefToken`s
/// using the exact same `KnownWordEngine` status & Purple-likely frontier.
pub(super) fn morph_tokens_to_mono_def_tokens(
    tokens: &[MorphToken],
    vocab: &VocabStore,
    jmdict: Option<&LocalJmDict>,
    engine: &crate::knowledge::KnownWordEngine<'_>,
) -> Vec<crate::dict::MonoDefToken> {
    tokens
        .iter()
        .map(|tk| {
            let mut ign = tk.ignore;
            if !tk.annotation
                && tk.pos != "記号"
                && ign
                && vocab.overrides_auto_ignore(jmdict, &tk.lemma, &tk.reading)
            {
                ign = false;
            }
            let (st, canon) = engine.resolve_status(&tk.lemma, &tk.reading, ign);
            let lem = if !canon.is_empty() { canon } else { tk.lemma.clone() };
            let likely = !ign
                && !tk.annotation
                && tk.pos != "記号"
                && st == WordStatus::Unknown
                && engine.is_purple_likely(&lem, &tk.reading);
            crate::dict::MonoDefToken {
                surface: tk.surface.clone(),
                lemma: lem,
                reading: tk.reading.clone(),
                pos: tk.pos.clone(),
                ignore: ign,
                annotation: tk.annotation,
                likely,
                status: st.as_str().to_string(),
            }
        })
        .collect()
}

/// Unified YouTube feed scorer passing MeCab, JMdict, JMnedict, JPDB FreqStore, and cached `yt_subs_dir`.
pub(super) fn score_yt_feed_for_account(
    state_arc: &Arc<Mutex<SharedState>>,
    acct_id: &str,
    items: &mut Vec<youtube::FeedVideo>,
    vocab_snap: &VocabStore,
    watched_ids: &HashSet<String>,
) {
    let (morph_arc, jmdict_arc, jmnedict_arc, freq_arc, app_root_c, yt_subs_dir, fp_snap, taste_snap, sub_chs) = {
        let mut st = state_arc.lock().unwrap();
        let _ = st.ensure_loaded_account(acct_id);
        let u = st.user_ref(acct_id);
        let taste = u.data.config.yt_taste.clone();
        let subs: HashSet<String> = u
            .data
            .config
            .yt_subscriptions
            .iter()
            .filter(|s| !s.channel_id.is_empty())
            .map(|s| s.channel_id.clone())
            .collect();
        (
            Arc::clone(&st.morph),
            Arc::clone(&st.jmdict),
            Arc::clone(&st.jmnedict),
            Arc::clone(&st.freq),
            st.app_root.clone(),
            st.yt_subs_dir.clone(),
            st.yt_fingerprints.clone(),
            taste,
            subs,
        )
    };
    let mut mined_chs: HashSet<String> = HashSet::new();
    for c in routes_cards::load_cards_cached(&app_root_c, acct_id) {
        if c.source_kind == "youtube" && !c.source_title.is_empty() {
            mined_chs.insert(c.source_title);
        }
    }
    let jm_g = jmdict_arc.lock().unwrap();
    let nm_g = jmnedict_arc.lock().unwrap();
    let fr_g = freq_arc.lock().unwrap();
    let mp_g = morph_arc.lock().unwrap();
    youtube::score_immersion_feed_rich(
        items,
        mp_g.as_ref(),
        jm_g.as_ref(),
        nm_g.as_ref(),
        fr_g.as_ref(),
        Some(&yt_subs_dir),
        Some(&fp_snap),
        Some(&taste_snap),
        &mined_chs,
        &sub_chs,
        vocab_snap,
        watched_ids,
    );
}

pub(super) fn score_yt_feed_live(
    state_arc: &Arc<Mutex<SharedState>>,
    items: &mut [youtube::FeedVideo],
    vocab_snap: &VocabStore,
    watched_ids: &HashSet<String>,
) {
    let (morph_arc, jmdict_arc, jmnedict_arc, freq_arc, yt_subs_dir, fp_snap) = {
        let st = state_arc.lock().unwrap();
        (
            Arc::clone(&st.morph),
            Arc::clone(&st.jmdict),
            Arc::clone(&st.jmnedict),
            Arc::clone(&st.freq),
            st.yt_subs_dir.clone(),
            st.yt_fingerprints.clone(),
        )
    };
    let jm_g = jmdict_arc.lock().unwrap();
    let nm_g = jmnedict_arc.lock().unwrap();
    let fr_g = freq_arc.lock().unwrap();
    let mp_g = morph_arc.lock().unwrap();
    let mut vec = items.to_vec();
    let empty_set: HashSet<String> = HashSet::new();
    youtube::score_immersion_feed_rich(
        &mut vec,
        mp_g.as_ref(),
        jm_g.as_ref(),
        nm_g.as_ref(),
        fr_g.as_ref(),
        Some(&yt_subs_dir),
        Some(&fp_snap),
        None,
        &empty_set,
        &empty_set,
        vocab_snap,
        watched_ids,
    );
    for (dst, src) in items.iter_mut().zip(vec.into_iter()) {
        *dst = src;
    }
}

pub(super) fn record_yt_channel_fingerprint(
    state_arc: &Arc<Mutex<SharedState>>,
    channel_id: &str,
    channel_name: &str,
    channel_pfp: &str,
    duration_secs: f64,
    is_manual_cc: bool,
    cues: &[subs::SubtitleCue],
) {
    if channel_id.is_empty() || cues.is_empty() {
        return;
    }
    let (morph_arc, jmdict_arc, jmnedict_arc, mut fp_local, fp_path) = {
        let st = state_arc.lock().unwrap();
        (
            Arc::clone(&st.morph),
            Arc::clone(&st.jmdict),
            Arc::clone(&st.jmnedict),
            st.yt_fingerprints.clone(),
            st.yt_fp_file.clone(),
        )
    };
    {
        let jm_g = jmdict_arc.lock().unwrap();
        let nm_g = jmnedict_arc.lock().unwrap();
        let mp_g = morph_arc.lock().unwrap();
        let Some(mp) = mp_g.as_ref() else { return; };
        fp_local.record_from_cues(
            channel_id,
            channel_name,
            channel_pfp,
            duration_secs,
            is_manual_cc,
            cues,
            mp,
            jm_g.as_ref(),
            nm_g.as_ref(),
        );
    }
    if let Some(updated_entry) = fp_local.channels.get(channel_id).cloned() {
        let mut st = state_arc.lock().unwrap();
        st.yt_fingerprints.channels.insert(channel_id.to_string(), updated_entry);
        st.yt_fingerprints.save(&fp_path);
    }
}

pub(super) struct GrammarSpanCtx<'a> {
    pub corpus: &'a crate::grammar::GrammarCorpus,
    pub progress: &'a crate::grammar::GrammarProgress,
    pub cached_probs: Option<&'a HashMap<String, f64>>,
}

pub(super) fn tokenize_cues(
    cues: &[subs::SubtitleCue],
    morph_arc: &Arc<SharedStore<MorphAnalyzer>>,
    jmdict_arc: &Arc<SharedStore<LocalJmDict>>,
    jmnedict_arc: &Arc<SharedStore<LocalNameDict>>,
    freq_arc: &Arc<SharedStore<FreqStore>>,
    series_names: Option<&HashSet<String>>,
    vocab: &VocabStore,
) -> Vec<serde_json::Value> {
    tokenize_cues_with_oracle(
        cues,
        morph_arc,
        jmdict_arc,
        jmnedict_arc,
        freq_arc,
        series_names,
        vocab,
        None,
        None,
    )
    .0
}

pub(super) fn tokenize_cues_with_grammar(
    cues: &[subs::SubtitleCue],
    morph_arc: &Arc<SharedStore<MorphAnalyzer>>,
    jmdict_arc: &Arc<SharedStore<LocalJmDict>>,
    jmnedict_arc: &Arc<SharedStore<LocalNameDict>>,
    freq_arc: &Arc<SharedStore<FreqStore>>,
    series_names: Option<&HashSet<String>>,
    vocab: &VocabStore,
    grammar_ctx: Option<&GrammarSpanCtx<'_>>,
) -> Vec<serde_json::Value> {
    tokenize_cues_with_oracle(
        cues,
        morph_arc,
        jmdict_arc,
        jmnedict_arc,
        freq_arc,
        series_names,
        vocab,
        None,
        grammar_ctx,
    )
    .0
}

pub(super) fn tokenize_cues_with_oracle(
    cues: &[subs::SubtitleCue],
    morph_arc: &Arc<SharedStore<MorphAnalyzer>>,
    jmdict_arc: &Arc<SharedStore<LocalJmDict>>,
    jmnedict_arc: &Arc<SharedStore<LocalNameDict>>,
    freq_arc: &Arc<SharedStore<FreqStore>>,
    series_names: Option<&HashSet<String>>,
    vocab: &VocabStore,
    oracle: Option<&crate::oracle::EpisodeOracle>,
    grammar_ctx: Option<&GrammarSpanCtx<'_>>,
) -> (Vec<serde_json::Value>, usize) {
    let dict_guard = jmdict_arc.lock().unwrap();
    let name_guard = jmnedict_arc.lock().unwrap();
    let freq_guard = freq_arc.lock().unwrap();
    let guard = morph_arc.lock().unwrap();
    let dict_ref = dict_guard.as_ref();
    let name_ref = name_guard.as_ref();
    let freq_ref = freq_guard.as_ref();
    let known_engine = crate::knowledge::KnownWordEngine::new(vocab, dict_ref, freq_ref);
    let mut total_oracle_applied = 0usize;
    let out: Vec<serde_json::Value> = cues.iter()
        .map(|c| {
            let (tokens, grammar_spans): (Vec<serde_json::Value>, Vec<crate::grammar_spans::GrammarSpan>) = if let Some(ref analyzer) = *guard {
                let mut raw_toks = analyzer.tokenize_line_full(&c.text, dict_ref, name_ref, series_names);
                let oracle_notes: Vec<Option<(String, String)>> = if let Some(or) = oracle {
                    let (applied, notes) = or.apply_to_tokens(&c.text, &mut raw_toks);
                    total_oracle_applied += applied;
                    notes
                        .into_iter()
                        .map(|n| n.map(|(r, nt)| (r.to_string(), nt.to_string())))
                        .collect()
                } else {
                    vec![None; raw_toks.len()]
                };
                // Layer 2: Non-destructive wholesale grammar spans over Track 1 tokens
                let gspans = if let Some(gctx) = grammar_ctx {
                    crate::grammar_spans::detect_and_stamp_spans(
                        &raw_toks,
                        gctx.corpus,
                        gctx.progress,
                        gctx.cached_probs,
                    )
                } else {
                    Vec::new()
                };
                let tok_vals = raw_toks
                    .into_iter()
                    .enumerate()
                    .map(|(ti, mut tk): (usize, MorphToken)| {
                        let (st, resolved_key) = known_engine.resolve_status(&tk.lemma, &tk.reading, tk.ignore);
                        // One-time auto-ignore rule: if the user explicitly tracked or un-ignored this word,
                        // NEVER re-ignore it even if the parser flagged `tk.ignore`!
                        if !tk.annotation
                            && tk.pos != "記号"
                            && tk.ignore
                            && vocab.overrides_auto_ignore(dict_ref, &tk.lemma, &tk.reading)
                        {
                            tk.ignore = false;
                            tk.content = true;
                        }
                        if !tk.ignore && st == WordStatus::Known && !resolved_key.is_empty() {
                            tk.lemma = resolved_key;
                        }
                        let likely = tk.content
                            && !tk.ignore
                            && !tk.annotation
                            && st == WordStatus::Unknown
                            && known_engine.is_purple_likely(&tk.lemma, &tk.reading);
                        let dict_stars = if !tk.ignore {
                            let s = freq_ref
                                .map(|f| f.dict_star_score(&tk.lemma, &tk.reading))
                                .unwrap_or_else(|| {
                                    if dict_ref.map(|d| d.is_common_word(&tk.lemma)).unwrap_or(false) {
                                        3.8
                                    } else {
                                        1.2
                                    }
                                });
                            (s * 100.0).round() / 100.0
                        } else {
                            0.0
                        };
                        let mut obj = serde_json::json!({
                            "surface": tk.surface,
                            "lemma": tk.lemma,
                            "reading": tk.reading,
                            "pos": tk.pos,
                            "sub_pos": tk.sub_pos,
                            "ignore": tk.ignore,
                            "content": tk.content,
                            "annotation": tk.annotation,
                            "likely": likely,
                            "dict_stars": dict_stars,
                        });
                        if let Some(Some((reason, note))) = oracle_notes.get(ti) {
                            obj["oracle"] = serde_json::Value::Bool(true);
                            if !reason.is_empty() {
                                obj["oracle_reason"] = serde_json::Value::String(reason.clone());
                            }
                            if !note.is_empty() {
                                obj["oracle_note"] = serde_json::Value::String(note.clone());
                            }
                        }
                        obj
                    })
                    .collect();
                (tok_vals, gspans)
            } else {
                (Vec::new(), Vec::new())
            };
            let mut cue_obj = serde_json::json!({
                "start": c.start,
                "end": c.end,
                "text": c.text,
                "tokens": tokens,
            });
            if !grammar_spans.is_empty() {
                cue_obj["grammar_spans"] = serde_json::to_value(&grammar_spans)
                    .unwrap_or_else(|_| serde_json::Value::Array(Vec::new()));
            }
            cue_obj
        })
        .collect();
    (out, total_oracle_applied)
}

pub(super) fn collect_calibration_words(
    state_arc: &Arc<Mutex<SharedState>>,
    account_id: &str,
    limit: usize,
) -> Vec<CalibrationCandidate> {
    let (vocab, morph_arc, jmdict_arc, jmnedict_arc, freq_arc, yt_subs_dir, media_root, yt_ids, lib_paths) = {
        let st = state_arc.lock().unwrap();
        let yids: Vec<String> = st.youtube.videos.iter().take(6).map(|v| v.id.clone()).collect();
        let mr_base = st.media_root.clone();
        let mut lpaths: Vec<(String, PathBuf)> = Vec::new();
        'outer: for a in &st.library {
            for e in &a.episodes {
                if let Some(ref sf) = e.subtitle_file {
                    lpaths.push((a.id.clone(), mr_base.join(&a.id).join(sf)));
                    if lpaths.len() >= 6 {
                        break 'outer;
                    }
                }
            }
        }
        (
            st.get_profile_live(account_id).vocab,
            Arc::clone(&st.morph),
            Arc::clone(&st.jmdict),
            Arc::clone(&st.jmnedict),
            Arc::clone(&st.freq),
            st.yt_subs_dir.clone(),
            st.media_root.clone(),
            yids,
            lpaths,
        )
    };
    let mut sub_jobs: Vec<(Option<String>, PathBuf)> = yt_ids
        .iter()
        .filter_map(|id| youtube::find_sub_file(&yt_subs_dir, id).map(|p| (None, p)))
        .collect();
    for (aid, p) in lib_paths {
        sub_jobs.push((Some(aid), p));
    }

    let mut lemmas: Vec<String> = Vec::new();
    let jm_g = jmdict_arc.lock().unwrap();
    let nm_g = jmnedict_arc.lock().unwrap();
    let fr_g = freq_arc.lock().unwrap();
    let mp_g = morph_arc.lock().unwrap();
    if let Some(ref mp) = *mp_g {
        for (aid_opt, p) in sub_jobs.iter().take(8) {
            let sn = aid_opt.as_ref().map(|aid| series_name_set(&media_root, aid));
            let sn_opt = sn.as_ref().filter(|s| !s.is_empty());
            if let Ok(cues) = subs::load_subtitles(p) {
                for c in cues.iter().take(120) {
                    for tk in mp.tokenize_line_full(&c.text, jm_g.as_ref(), nm_g.as_ref(), sn_opt) {
                        if tk.content && !tk.ignore && !tk.annotation {
                            lemmas.push(tk.lemma);
                        }
                    }
                }
            }
        }
    }
    let km = KnowledgeModel::build_with_freq(&vocab, fr_g.as_ref());
    km.suggest_calibration(&vocab, jm_g.as_ref(), fr_g.as_ref(), &lemmas, limit.clamp(1, 80))
}


pub(super) fn trigger_yt_curation_cycle_async(state_arc: &Arc<Mutex<SharedState>>, acct_id: String) -> bool {
    let (
        cycle_salt,
        sub_ids,
        oauth_liked_ids,
        oauth_taste_keywords,
        taste_snap,
        fresh_mixup,
        recent_ids,
        tab_queries,
        pri_words,
    ) = {
        let mut st = state_arc.lock().unwrap();
        if st.yt_curation_inflight {
            return false;
        }
        st.yt_curation_inflight = true;
        let _ = st.ensure_loaded_account(&acct_id);
        let salt = (st.yt_curation_pool.cycle_count as usize)
            .wrapping_mul(17)
            .wrapping_add((oauth::now_unix_secs() as usize / 60) % 97);
        let u = st.user_ref(&acct_id);
        let blocked = u.data.config.yt_blocked_channels.clone();
        let subs: Vec<String> = u
            .data
            .config
            .yt_subscriptions
            .iter()
            .filter(|s| {
                !s.channel_id.is_empty()
                    && !blocked.iter().any(|b| b.channel_id == s.channel_id)
            })
            .map(|s| s.channel_id.clone())
            .collect();
        let liked = u.data.config.yt_oauth_taste.liked_video_ids.clone();
        let kws = u.data.config.yt_oauth_taste.taste_keywords.clone();
        let taste = u.data.config.yt_taste.clone();
        let fresh_mix = u.data.config.prefs.yt_fresh_mixup;
        let tqs: Vec<String> = u.data.config.yt_tabs.iter().map(|t| t.query.clone()).collect();
        let mut rids: Vec<String> = u
            .data
            .history
            .iter()
            .filter(|h| h.anime_id == "yt" && !h.episode_id.is_empty())
            .take(6)
            .map(|h| h.episode_id.clone())
            .collect();
        if rids.is_empty() {
            rids = st.youtube.videos.iter().take(4).map(|v| v.id.clone()).collect();
        }
        let pws: Vec<String> = u
            .vocab
            .priority
            .iter()
            .chain(u.vocab.learning.iter())
            .take(8)
            .cloned()
            .collect();
        (salt, subs, liked, kws, taste, fresh_mix, rids, tqs, pws)
    };

    let st_bg = Arc::clone(state_arc);
    thread::spawn(move || {
        let h_native = thread::spawn(move || {
            let mut base = youtube::fetch_hybrid_immersion_wave(
                &recent_ids,
                &tab_queries,
                &pri_words,
                &sub_ids,
                &oauth_liked_ids,
                &oauth_taste_keywords,
                fresh_mixup,
                cycle_salt,
                "foryou",
                0,
            );
            let extra = youtube::fetch_taste_boosted_wave(&taste_snap, cycle_salt);
            let mut seen: HashSet<String> = base.iter().map(|v| v.id.clone()).collect();
            for v in extra {
                if seen.insert(v.id.clone()) {
                    base.push(v);
                }
            }
            base
        });
        let h_learner = thread::spawn(move || {
            youtube::fetch_hybrid_immersion_wave(
                &[],
                &[],
                &[],
                &[],
                &[],
                &[],
                false,
                cycle_salt,
                "learner",
                0,
            )
        });
        let fresh_n = h_native.join().ok().unwrap_or_default();
        let fresh_l = h_learner.join().ok().unwrap_or_default();
        let now_u = oauth::now_unix_secs();
        let mut st = st_bg.lock().unwrap();
        if !fresh_n.is_empty() || !fresh_l.is_empty() {
            st.yt_curation_pool.merge_wave(fresh_n, fresh_l, now_u);
            let path = st.yt_curation_file.clone();
            st.yt_curation_pool.save(&path);
        }
        st.yt_curation_inflight = false;
    });
    true
}

pub(super) fn spawn_background_yt_curation_cycler(state_arc: &Arc<Mutex<SharedState>>) {
    let st_bg = Arc::clone(state_arc);
    thread::spawn(move || {
        // Warm cache right after boot if missing or older than 25 minutes
        thread::sleep(std::time::Duration::from_secs(3));
        loop {
            let (need_now, acct_id) = {
                let st = st_bg.lock().unwrap();
                let now = oauth::now_unix_secs();
                let age = now.saturating_sub(st.yt_curation_pool.updated_at_unix);
                let empty = st.yt_curation_pool.native_pool.len() < 40;
                (empty || age >= 1500, st.accounts.active_account_id.clone())
            };
            if need_now {
                let _ = trigger_yt_curation_cycle_async(&st_bg, acct_id);
            }
            // Background curation cycle every 30 minutes
            thread::sleep(std::time::Duration::from_secs(1800));
        }
    });
}

#[cfg(test)]
mod mono_scoring_tests {
    use super::*;

    fn mk_tok(surface: &str, lemma: &str, pos: &str, content: bool, ignore: bool) -> MorphToken {
        MorphToken {
            surface: surface.into(),
            lemma: lemma.into(),
            reading: surface.into(),
            pos: pos.into(),
            sub_pos: String::new(),
            content,
            ignore,
            annotation: false,
        }
    }

    #[test]
    fn test_unknown_adverb_never_claims_100_percent_understood() {
        // Exact regression for: "あとまで気になって、気持ちがさっぱりしないこと。"
        // さっぱり (副詞) has content=false, ignore=false in morph.rs -> MUST still count in denominator!
        let tokens = vec![
            mk_tok("あと", "あと", "名詞", true, false),
            mk_tok("まで", "まで", "助詞", false, true),
            mk_tok("気", "気", "名詞", false, false),
            mk_tok("に", "に", "助詞", false, true),
            mk_tok("なって", "なる", "動詞", false, true),
            mk_tok("、", "、", "記号", false, true),
            mk_tok("気持ち", "気持ち", "名詞", true, false),
            mk_tok("が", "が", "助詞", false, true),
            mk_tok("さっぱり", "さっぱり", "副詞", false, false),
            mk_tok("しない", "する", "動詞", false, true),
            mk_tok("こと", "こと", "名詞", false, true),
            mk_tok("。", "。", "記号", false, true),
        ];
        let mut vocab = VocabStore::default();
        vocab.known.insert("あと".into());
        vocab.known.insert("気".into());
        vocab.known.insert("気持ち".into());
        // さっぱり is NOT known!
        let engine = crate::knowledge::KnownWordEngine::new(&vocab, None, None);
        let (known_c, total_c, unks, pct, ready) =
            score_mono_definition_tokens(&tokens, &["心残り"], &engine);

        assert_eq!(known_c, 3);
        assert_eq!(total_c, 4);
        assert_eq!(unks, vec!["さっぱり".to_string()]);
        assert_eq!(pct, 75, "must NEVER claim 100% when さっぱり is unknown");
        assert!(!ready, "4-word definition with unknown さっぱり must not be READY");
    }
}

