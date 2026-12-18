//! Sango Grammar Book HTTP API routes (`/api/grammar/*`):
//! - `GET  /api/grammar/stream?limit=24&offset=0&q=&constellation=`
//! - `GET  /api/grammar/map`
//! - `GET  /api/grammar/point?id=<id>` (and `/api/grammar/point/<id>`)
//! - `POST /api/grammar/progress`  `{ id, state: "unseen" | "reading" | "settled" }`
//! - `GET  /api/grammar/search?q=<query>&limit=30&constellation=`

use super::*;

use crate::grammar::{self, GrammarCorpus, GrammarSpineItem, UserGrammarContext};

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/grammar" || path_only.starts_with("/api/grammar/")
}

fn parse_query_params(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for kv in query.split('&') {
        if kv.is_empty() {
            continue;
        }
        let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
        let v_sp = v.replace('+', " ");
        if let Ok(dec) = percent_decode_str(&v_sp).decode_utf8() {
            map.insert(k.to_string(), dec.into_owned());
        }
    }
    map
}

struct GrammarRequestSnapshot {
    app_root: PathBuf,
    media_root: PathBuf,
    acct_id: String,
    vocab: VocabStore,
    watched_shows: HashSet<String>,
    watched_episodes: HashSet<(String, String)>,
    watched_positions: HashMap<(String, String), f64>,
    watched_ep_order: Vec<(String, String)>,
    ep_media_stems: HashMap<(String, String), String>,
    show_titles: HashMap<String, String>,
    ep_labels: HashMap<(String, String), String>,
    morph_arc: Arc<SharedStore<MorphAnalyzer>>,
    jmdict_arc: Arc<SharedStore<LocalJmDict>>,
    jmnedict_arc: Arc<SharedStore<LocalNameDict>>,
    freq_arc: Arc<SharedStore<FreqStore>>,
}

fn snapshot_for_grammar(
    state_arc: &Arc<Mutex<SharedState>>,
    caller_acct_id: &str,
) -> GrammarRequestSnapshot {
    let acct = if caller_acct_id.trim().is_empty() {
        "default".to_string()
    } else {
        caller_acct_id.trim().to_string()
    };
    let (
        app_root,
        media_root,
        prof,
        show_titles,
        ep_labels,
        ep_media_stems,
        morph_arc,
        jmdict_arc,
        jmnedict_arc,
        freq_arc,
    ) = {
        let st = state_arc.lock().unwrap();
        let prof = st.get_profile_live(&acct);
        let mut show_titles = HashMap::with_capacity(st.library.len());
        let mut ep_labels = HashMap::new();
        let mut ep_media_stems = HashMap::new();
        for anime in &st.library {
            show_titles.insert(anime.id.clone(), anime.title.clone());
            for ep in &anime.episodes {
                let lbl = if ep.number > 0 {
                    format!("Ep {}", ep.number)
                } else if !ep.title.trim().is_empty() {
                    ep.title.clone()
                } else {
                    ep.id.clone()
                };
                ep_labels.insert((anime.id.clone(), ep.id.clone()), lbl);
                if let Some(stem_src) = ep.filename.as_deref().or(ep.subtitle_file.as_deref()) {
                    if !stem_src.trim().is_empty() {
                        ep_media_stems.insert((anime.id.clone(), ep.id.clone()), stem_src.to_string());
                    }
                }
            }
        }
        (
            st.app_root.clone(),
            st.media_root.clone(),
            prof,
            show_titles,
            ep_labels,
            ep_media_stems,
            Arc::clone(&st.morph),
            Arc::clone(&st.jmdict),
            Arc::clone(&st.jmnedict),
            Arc::clone(&st.freq),
        )
    };

    let mut watched_shows = HashSet::new();
    let mut watched_episodes = HashSet::new();
    let mut watched_positions: HashMap<(String, String), f64> = HashMap::new();
    let mut watched_ep_order: Vec<(String, String)> = Vec::new();
    let mut seen_order: HashSet<(String, String)> = HashSet::new();

    // 1. Collect exact watched positions from profile.progress (`anime_id/ep_id` or legacy `anime_id::ep_id`)
    let mut prog_recent: Vec<(String, String, String)> = Vec::new();
    for (k, p) in &prof.progress {
        if p.position_secs > 10.0 || p.completions > 0 {
            if let Some((aid, eid)) = k.split_once('/').or_else(|| k.split_once("::")) {
                if !aid.is_empty() && aid != "_test" {
                    watched_shows.insert(aid.to_string());
                    if !eid.is_empty() {
                        let pair = (aid.to_string(), eid.to_string());
                        watched_episodes.insert(pair.clone());
                        let pos = if p.completions > 0 {
                            f64::INFINITY
                        } else {
                            p.position_secs
                        };
                        watched_positions
                            .entry(pair)
                            .and_modify(|cur| {
                                if pos > *cur {
                                    *cur = pos;
                                }
                            })
                            .or_insert(pos);
                        prog_recent.push((
                            p.last_played_at.clone(),
                            aid.to_string(),
                            eid.to_string(),
                        ));
                    }
                }
            }
        }
    }

    // 2. Prioritize most-recent watch history sessions first (preserving progress position cap when present)
    for h in &prof.history {
        if !h.anime_id.is_empty() && h.anime_id != "yt" && h.anime_id != "_test" {
            watched_shows.insert(h.anime_id.clone());
            if !h.episode_id.is_empty() {
                let pair = (h.anime_id.clone(), h.episode_id.clone());
                watched_episodes.insert(pair.clone());
                watched_positions.entry(pair.clone()).or_insert(f64::INFINITY);
                if seen_order.insert(pair.clone()) {
                    watched_ep_order.push(pair);
                }
            }
        }
    }

    // 3. Append remaining watched episodes from profile.progress sorted by last_played_at descending
    prog_recent.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, aid, eid) in prog_recent {
        let pair = (aid, eid);
        if seen_order.insert(pair.clone()) {
            watched_ep_order.push(pair);
        }
    }

    GrammarRequestSnapshot {
        app_root,
        media_root,
        acct_id: acct,
        vocab: prof.vocab,
        watched_shows,
        watched_episodes,
        watched_positions,
        watched_ep_order,
        ep_media_stems,
        show_titles,
        ep_labels,
        morph_arc,
        jmdict_arc,
        jmnedict_arc,
        freq_arc,
    }
}

fn with_ranking_context<R>(
    snap: &GrammarRequestSnapshot,
    run: impl FnOnce(&UserGrammarContext<'_>) -> R,
) -> R {
    let (_, ev_map) = build_continuum_evidence_map(&snap.app_root, &snap.acct_id);
    let mp_g = snap.morph_arc.lock().unwrap();
    let jm_g = snap.jmdict_arc.lock().unwrap();
    let nm_g = snap.jmnedict_arc.lock().unwrap();
    let fr_g = snap.freq_arc.lock().unwrap();
    let km = KnowledgeModel::build_with_freq(&snap.vocab, fr_g.as_ref());
    let ctx = UserGrammarContext {
        vocab: &snap.vocab,
        knowledge: &km,
        evidence: &ev_map,
        jmdict: jm_g.as_ref(),
        jmnedict: nm_g.as_ref(),
        freq: fr_g.as_ref(),
        morph: mp_g.as_ref(),
        watched_shows: snap.watched_shows.clone(),
        watched_episodes: snap.watched_episodes.clone(),
        watched_positions: snap.watched_positions.clone(),
        watched_ep_order: snap.watched_ep_order.clone(),
        media_root: Some(snap.media_root.clone()),
        ep_media_stems: snap.ep_media_stems.clone(),
        oracle: None,
        show_titles: snap.show_titles.clone(),
        ep_labels: snap.ep_labels.clone(),
    };
    run(&ctx)
}

fn ranked_reading_id_fast(
    corpus: &GrammarCorpus,
    snap: &GrammarRequestSnapshot,
    progress: &grammar::GrammarProgress,
) -> (Vec<usize>, String) {
    let ranked = with_ranking_context(snap, |ctx| grammar::rank_entry_indices(corpus, progress, ctx));
    let reading_id = grammar::resolve_reading_id(corpus, &ranked, progress);
    (ranked, reading_id)
}

#[derive(Deserialize)]
struct ProgressUpdateReq {
    #[serde(default)]
    id: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    prob: Option<f64>,
    #[serde(default)]
    priority: Option<bool>,
    #[serde(default)]
    ignored: Option<bool>,
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // 1. GET /api/grammar/stream?limit=24&offset=0&q=&constellation=&chapter=
    if method == Method::Get && path_only == "/api/grammar/stream" {
        let params = parse_query_params(query);
        let limit = params
            .get("limit")
            .and_then(|s| s.trim().parse::<usize>().ok())
            .unwrap_or(24)
            .clamp(1, 60);
        let offset = params
            .get("offset")
            .and_then(|s| s.trim().parse::<usize>().ok())
            .unwrap_or(0);
        let q = params.get("q").map(|s| s.trim().to_string()).unwrap_or_default();
        let constellation = params
            .get("constellation")
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default();
        let chapter_filter = params
            .get("chapter")
            .and_then(|s| grammar::normalize_chapter_id(s));

        let snap = snapshot_for_grammar(&state_arc, &caller_acct_id);
        let corpus = grammar::load_corpus(&snap.app_root);
        let oracle = grammar::load_grammar_oracle(&snap.app_root);
        let progress = grammar::load_progress(&snap.app_root, &snap.acct_id);
        let (_, ev_map) = build_continuum_evidence_map(&snap.app_root, &snap.acct_id);

        let mp_g = snap.morph_arc.lock().unwrap();
        let jm_g = snap.jmdict_arc.lock().unwrap();
        let nm_g = snap.jmnedict_arc.lock().unwrap();
        let fr_g = snap.freq_arc.lock().unwrap();
        let km = KnowledgeModel::build_with_freq(&snap.vocab, fr_g.as_ref());

        let ctx = UserGrammarContext {
            vocab: &snap.vocab,
            knowledge: &km,
            evidence: &ev_map,
            jmdict: jm_g.as_ref(),
            jmnedict: nm_g.as_ref(),
            freq: fr_g.as_ref(),
            morph: mp_g.as_ref(),
            watched_shows: snap.watched_shows.clone(),
            watched_episodes: snap.watched_episodes.clone(),
            watched_positions: snap.watched_positions.clone(),
            watched_ep_order: snap.watched_ep_order.clone(),
            media_root: Some(snap.media_root.clone()),
            ep_media_stems: snap.ep_media_stems.clone(),
            oracle: Some(oracle.as_ref()),
            show_titles: snap.show_titles.clone(),
            ep_labels: snap.ep_labels.clone(),
        };

        let full_ranked = grammar::rank_entry_indices(&corpus, &progress, &ctx);

        // Apply optional constellation filter
        let mut filtered: Vec<usize> = if constellation.is_empty() || constellation == "all" {
            full_ranked.clone()
        } else {
            full_ranked
                .iter()
                .copied()
                .filter(|&i| corpus.entries[i].constellation.eq_ignore_ascii_case(&constellation))
                .collect()
        };

        // Apply optional non-linear JLPT / Spoken chapter filter
        if let Some(ch_id) = chapter_filter {
            filtered.retain(|&i| grammar::entry_chapter_id(&corpus.entries[i]) == ch_id);
        }

        // Apply optional text search filter (ranked by search match quality, tie-broken by stream rank)
        if !q.is_empty() {
            let mut scored: Vec<(usize, i32, usize)> = filtered
                .iter()
                .enumerate()
                .filter_map(|(rank_pos, &idx)| {
                    grammar::search_score(&corpus.entries[idx], &q).map(|sc| (idx, sc, rank_pos))
                })
                .collect();
            scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
            filtered = scored.into_iter().map(|(idx, _, _)| idx).collect();
        }

        let reading_id = grammar::resolve_reading_id(&corpus, &filtered, &progress);
        let spine: Vec<GrammarSpineItem> = filtered
            .iter()
            .map(|&idx| {
                let e = &corpus.entries[idx];
                GrammarSpineItem {
                    id: e.id.clone(),
                    pattern: e.pattern.clone(),
                    state: progress.state_of(&e.id).to_string(),
                    continuum_prob: progress.prob_of(&e.id),
                    priority: progress.is_priority(&e.id),
                    ignored: progress.is_ignored(&e.id),
                    constellation: e.constellation.clone(),
                    jlpt: grammar::entry_chapter_id(e).to_string(),
                }
            })
            .collect();

        let points: Vec<grammar::GrammarLessonPayload> = filtered
            .iter()
            .skip(offset)
            .take(limit)
            .map(|&idx| grammar::build_lesson_payload(&corpus, &corpus.entries[idx], &progress, &ctx))
            .collect();

        let constellations = grammar::build_constellation_summaries(&corpus, &progress);
        let chapters = grammar::build_chapter_summaries(&corpus, &progress);
        let settled_count = progress.settled_count_in(&corpus);

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "total": corpus.len(),
                "filtered_total": filtered.len(),
                "settled_count": settled_count,
                "reading_id": reading_id,
                "chapters": chapters,
                "constellations": constellations,
                "points": points,
                "spine": spine,
            }),
        );
        return;
    }

    // 2. GET /api/grammar/map
    if method == Method::Get && path_only == "/api/grammar/map" {
        let snap = snapshot_for_grammar(&state_arc, &caller_acct_id);
        let corpus = grammar::load_corpus(&snap.app_root);
        let progress = grammar::load_progress(&snap.app_root, &snap.acct_id);
        let (ranked, reading_id) = ranked_reading_id_fast(&corpus, &snap, &progress);
        let constellations = grammar::build_constellation_summaries(&corpus, &progress);
        let chapters = grammar::build_chapter_summaries(&corpus, &progress);
        let nodes: Vec<grammar::GrammarMapNode> = ranked
            .iter()
            .map(|&idx| grammar::build_map_node(&corpus, &corpus.entries[idx], &progress))
            .collect();
        let settled_count = progress.settled_count_in(&corpus);

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "total": corpus.len(),
                "settled_count": settled_count,
                "reading_id": reading_id,
                "chapters": chapters,
                "constellations": constellations,
                "nodes": nodes,
            }),
        );
        return;
    }

    // 3. GET /api/grammar/point?id=<id> (also accepts /api/grammar/point/<id>)
    if method == Method::Get
        && (path_only == "/api/grammar/point" || path_only.starts_with("/api/grammar/point/"))
    {
        let params = parse_query_params(query);
        let id = if let Some(q_id) = params.get("id").map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
            q_id
        } else if let Some(seg) = path_only.strip_prefix("/api/grammar/point/") {
            percent_decode_str(seg)
                .decode_utf8()
                .map(|s| s.trim().to_string())
                .unwrap_or_default()
        } else {
            String::new()
        };
        if id.is_empty() {
            return respond_err(req, 400, "Missing grammar point id");
        }

        let snap = snapshot_for_grammar(&state_arc, &caller_acct_id);
        let corpus = grammar::load_corpus(&snap.app_root);
        let oracle = grammar::load_grammar_oracle(&snap.app_root);
        let Some(entry) = corpus.get(&id) else {
            return respond_err(req, 404, "Grammar point not found");
        };
        let progress = grammar::load_progress(&snap.app_root, &snap.acct_id);
        let (_, ev_map) = build_continuum_evidence_map(&snap.app_root, &snap.acct_id);

        let mp_g = snap.morph_arc.lock().unwrap();
        let jm_g = snap.jmdict_arc.lock().unwrap();
        let nm_g = snap.jmnedict_arc.lock().unwrap();
        let fr_g = snap.freq_arc.lock().unwrap();
        let km = KnowledgeModel::build_with_freq(&snap.vocab, fr_g.as_ref());

        let ctx = UserGrammarContext {
            vocab: &snap.vocab,
            knowledge: &km,
            evidence: &ev_map,
            jmdict: jm_g.as_ref(),
            jmnedict: nm_g.as_ref(),
            freq: fr_g.as_ref(),
            morph: mp_g.as_ref(),
            watched_shows: snap.watched_shows.clone(),
            watched_episodes: snap.watched_episodes.clone(),
            watched_positions: snap.watched_positions.clone(),
            watched_ep_order: snap.watched_ep_order.clone(),
            media_root: Some(snap.media_root.clone()),
            ep_media_stems: snap.ep_media_stems.clone(),
            oracle: Some(oracle.as_ref()),
            show_titles: snap.show_titles.clone(),
            ep_labels: snap.ep_labels.clone(),
        };

        let ranked = grammar::rank_entry_indices(&corpus, &progress, &ctx);
        let reading_id = grammar::resolve_reading_id(&corpus, &ranked, &progress);
        let point = grammar::build_lesson_payload(&corpus, entry, &progress, &ctx);
        let settled_count = progress.settled_count_in(&corpus);

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "total": corpus.len(),
                "settled_count": settled_count,
                "reading_id": reading_id,
                "point": point,
            }),
        );
        return;
    }

    // 4. POST /api/grammar/progress -> { id, state?: "unseen" | "reading" | "settled", prob?: 0.00..1.00 }
    if method == Method::Post && path_only == "/api/grammar/progress" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: ProgressUpdateReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => return respond_err(req, 400, "Invalid JSON payload"),
        };
        let gid = parsed.id.trim();
        let state_opt = if parsed.state.trim().is_empty() {
            None
        } else {
            let Some(ns) = grammar::normalize_state(&parsed.state) else {
                return respond_err(
                    req,
                    400,
                    "Invalid state (expected 'unseen', 'reading', or 'settled')",
                );
            };
            Some(ns)
        };
        if state_opt.is_none()
            && parsed.prob.is_none()
            && parsed.priority.is_none()
            && parsed.ignored.is_none()
        {
            return respond_err(req, 400, "Missing state, continuum prob, priority, or ignored");
        }
        if let Some(p) = parsed.prob {
            if !p.is_finite() {
                return respond_err(req, 400, "Invalid continuum probability");
            }
        }

        let snap = snapshot_for_grammar(&state_arc, &caller_acct_id);
        let corpus = grammar::load_corpus(&snap.app_root);
        let entry_opt = corpus.get(gid);
        if !corpus.is_empty() && entry_opt.is_none() {
            return respond_err(req, 404, "Grammar point not found");
        }

        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        let (updated, norm_state, continuum_prob, dropped_to_unseen, is_priority, is_ignored) =
            match grammar::update_progress_full(
                &snap.app_root,
                &snap.acct_id,
                gid,
                state_opt,
                parsed.prob,
                parsed.priority,
                parsed.ignored,
                now_ms,
            ) {
                Ok(r) => r,
                Err(e) => return respond_err(req, 500, &e),
            };

        // Specificity-gated downward word punishment when explicitly setting a grammar point Unknown (`unseen`):
        // softly nudges ONLY tightly-bound lexical anchors (e.g. `関する`, `訳`, `筈`) via `attention.rs`,
        // NEVER punishing generic polysemous verbs (`取る`, `決まる`, `する`, `最後`) or erasing RWKV traces!
        let mut punished_words: Vec<serde_json::Value> = Vec::new();
        if dropped_to_unseen {
            if let Some(entry) = entry_opt {
                let anchors = {
                    let mp_g = snap.morph_arc.lock().unwrap();
                    let jm_g = snap.jmdict_arc.lock().unwrap();
                    let nm_g = snap.jmnedict_arc.lock().unwrap();
                    let fr_g = snap.freq_arc.lock().unwrap();
                    grammar::specific_word_anchors(
                        entry,
                        mp_g.as_ref(),
                        jm_g.as_ref(),
                        nm_g.as_ref(),
                        fr_g.as_ref(),
                        &snap.vocab,
                    )
                };
                if !anchors.is_empty() {
                    if let Err(e) = crate::attention::record_grammar_friction(
                        &snap.app_root,
                        &snap.acct_id,
                        &anchors,
                        now_ms,
                    ) {
                        eprintln!("[grammar] downward word friction skipped: {}", e);
                    } else {
                        let (_, ev_map) = build_continuum_evidence_map(&snap.app_root, &snap.acct_id);
                        let jm_g = snap.jmdict_arc.lock().unwrap();
                        let fr_g = snap.freq_arc.lock().unwrap();
                        let km = KnowledgeModel::build_with_freq(&snap.vocab, fr_g.as_ref());
                        for w in &anchors {
                            let ev = ev_map.get(w).copied().unwrap_or_default();
                            let wp = km.predict_continuum_prob_for_vocab(
                                &snap.vocab,
                                w,
                                "",
                                jm_g.as_ref(),
                                fr_g.as_ref(),
                                &ev,
                            );
                            let band = if wp >= 0.70 {
                                "known"
                            } else if wp >= 0.30 {
                                "learning"
                            } else {
                                "unknown"
                            };
                            punished_words.push(serde_json::json!({
                                "word": w,
                                "prob": wp,
                                "band": band,
                            }));
                        }
                    }
                }
            }
        }

        let (_, reading_id) = ranked_reading_id_fast(&corpus, &snap, &updated);
        let chapters = grammar::build_chapter_summaries(&corpus, &updated);
        let settled_count = updated.settled_count_in(&corpus);

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "id": gid,
                "state": norm_state,
                "continuum_prob": continuum_prob,
                "priority": is_priority,
                "ignored": is_ignored,
                "punished_words": punished_words,
                "total": corpus.len(),
                "settled_count": settled_count,
                "reading_id": reading_id,
                "chapters": chapters,
            }),
        );
        return;
    }

    // 5. GET /api/grammar/search?q=<query>&limit=30&constellation=&chapter=
    if method == Method::Get && path_only == "/api/grammar/search" {
        let params = parse_query_params(query);
        let q = params.get("q").map(|s| s.trim().to_string()).unwrap_or_default();
        let limit = params
            .get("limit")
            .and_then(|s| s.trim().parse::<usize>().ok())
            .unwrap_or(30)
            .clamp(1, 100);
        let constellation = params
            .get("constellation")
            .map(|s| s.trim().to_ascii_lowercase())
            .unwrap_or_default();
        let chapter_filter = params
            .get("chapter")
            .and_then(|s| grammar::normalize_chapter_id(s));

        let snap = snapshot_for_grammar(&state_arc, &caller_acct_id);
        let corpus = grammar::load_corpus(&snap.app_root);
        let progress = grammar::load_progress(&snap.app_root, &snap.acct_id);
        with_ranking_context(&snap, |ctx| {
            grammar::populate_predictions(&corpus, &progress, ctx);
        });

        let mut scored: Vec<(usize, i32, u32)> = corpus
            .entries
            .iter()
            .enumerate()
            .filter(|(_, e)| {
                (constellation.is_empty()
                    || constellation == "all"
                    || e.constellation.eq_ignore_ascii_case(&constellation))
                    && chapter_filter
                        .map(|ch| grammar::entry_chapter_id(e) == ch)
                        .unwrap_or(true)
            })
            .filter_map(|(idx, e)| {
                grammar::search_score(e, &q).map(|sc| (idx, sc, e.pedagogical_order))
            })
            .collect();
        scored.sort_by(|a, b| {
            b.1.cmp(&a.1)
                .then_with(|| a.2.cmp(&b.2))
                .then_with(|| a.0.cmp(&b.0))
        });

        let total_matches = scored.len();
        let results: Vec<grammar::GrammarMapNode> = scored
            .into_iter()
            .take(limit)
            .map(|(idx, _, _)| grammar::build_map_node(&corpus, &corpus.entries[idx], &progress))
            .collect();

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "query": q,
                "total": total_matches,
                "results": results,
            }),
        );
        return;
    }

    // 6. POST /api/grammar/translate-examples — guarantees natural English translations on watched-episode
    //    lines that lacked an embedded `.subs_en/` track, backed permanently by `data/grammar_en_cache.json`.
    if method == Method::Post && path_only == "/api/grammar/translate-examples" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        #[derive(serde::Deserialize)]
        struct TranslateReq {
            #[serde(default)]
            sentences: Vec<String>,
        }
        let parsed: TranslateReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => return respond_err(req, 400, "Invalid JSON payload"),
        };

        let (app_root, api_key) = {
            let st = state_arc.lock().unwrap();
            (st.app_root.clone(), st.gemini_api_key_for(&caller_acct_id))
        };

        let cached_map = grammar::load_cached_en_map(&app_root);
        let mut out_map: HashMap<String, String> = HashMap::new();
        let mut missing: Vec<String> = Vec::new();
        let mut seen_req: HashSet<String> = HashSet::new();

        for raw in parsed.sentences.into_iter().take(16) {
            let s = raw.trim().to_string();
            if s.is_empty() || s.chars().count() > 220 || !seen_req.insert(s.clone()) {
                continue;
            }
            if let Some(hit) = cached_map.get(&s) {
                if !hit.trim().is_empty() {
                    out_map.insert(s, hit.clone());
                    continue;
                }
            }
            missing.push(s);
        }

        if !missing.is_empty() && !api_key.trim().is_empty() {
            let numbered: String = missing
                .iter()
                .enumerate()
                .map(|(i, s)| format!("{}. {}", i, s))
                .collect::<Vec<_>>()
                .join("\n");
            let prompt = format!(
                "Translate each Japanese anime dialogue line below into crisp, natural, faithful English (1 line each, matching the speaker's tone). Return ONLY valid JSON: {{\"items\":[{{\"i\":0,\"en\":\"...\"}}]}}.\n\n{}",
                numbered
            );
            let payload = serde_json::json!({
                "contents": [{ "role": "user", "parts": [{ "text": prompt }] }],
                "generationConfig": {
                    "temperature": 0.2,
                    "responseMimeType": "application/json"
                }
            });
            let auth = crate::oauth::AiAuth::ApiKey(api_key);
            if let Ok(resp) = crate::integrations::agent::gemini_generate_fast_dict(&auth, &payload) {
                let raw_txt = resp
                    .get("candidates")
                    .and_then(|c| c.as_array())
                    .and_then(|a| a.first())
                    .and_then(|c| c.get("content"))
                    .and_then(|c| c.get("parts"))
                    .and_then(|p| p.as_array())
                    .map(|parts| {
                        parts
                            .iter()
                            .filter_map(|pt| pt.get("text").and_then(|t| t.as_str()))
                            .collect::<String>()
                    })
                    .unwrap_or_default();
                let cleaned = raw_txt
                    .trim()
                    .trim_start_matches("```json")
                    .trim_start_matches("```")
                    .trim_end_matches("```")
                    .trim();
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(cleaned) {
                    let mut newly_added: HashMap<String, String> = HashMap::new();
                    if let Some(items) = val.get("items").and_then(|x| x.as_array()) {
                        for it in items {
                            let idx = it.get("i").and_then(|v| v.as_u64()).map(|u| u as usize);
                            let en = it
                                .get("en")
                                .and_then(|v| v.as_str())
                                .map(|s| s.trim().to_string())
                                .unwrap_or_default();
                            if let Some(i) = idx {
                                if i < missing.len() && !en.is_empty() {
                                    newly_added.insert(missing[i].clone(), en.clone());
                                    out_map.insert(missing[i].clone(), en);
                                }
                            }
                        }
                    }
                    let _ = grammar::save_cached_en_translations(&app_root, &newly_added);
                }
            }
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "translations": out_map,
            }),
        );
        return;
    }

    respond_err(req, 404, "Grammar route not found");
}
