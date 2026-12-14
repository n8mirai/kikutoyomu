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

fn ranked_reading_id_fast(
    corpus: &GrammarCorpus,
    snap: &GrammarRequestSnapshot,
    progress: &grammar::GrammarProgress,
) -> (Vec<usize>, String) {
    let (_, ev_map) = build_continuum_evidence_map(&snap.app_root, &snap.acct_id);
    let jm_g = snap.jmdict_arc.lock().unwrap();
    let fr_g = snap.freq_arc.lock().unwrap();
    let km = KnowledgeModel::build_with_freq(&snap.vocab, fr_g.as_ref());
    let ctx = UserGrammarContext {
        vocab: &snap.vocab,
        knowledge: &km,
        evidence: &ev_map,
        jmdict: jm_g.as_ref(),
        jmnedict: None,
        freq: fr_g.as_ref(),
        morph: None,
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
    let ranked = grammar::rank_entry_indices(corpus, progress, &ctx);
    let reading_id = grammar::resolve_reading_id(corpus, &ranked, progress);
    (ranked, reading_id)
}

#[derive(Deserialize)]
struct ProgressUpdateReq {
    #[serde(default)]
    id: String,
    #[serde(default)]
    state: String,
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

    // 4. POST /api/grammar/progress -> { id, state: "unseen" | "reading" | "settled" }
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
        let Some(norm_state) = grammar::normalize_state(&parsed.state) else {
            return respond_err(
                req,
                400,
                "Invalid state (expected 'unseen', 'reading', or 'settled')",
            );
        };

        let snap = snapshot_for_grammar(&state_arc, &caller_acct_id);
        let corpus = grammar::load_corpus(&snap.app_root);
        if !corpus.is_empty() && corpus.get(gid).is_none() {
            return respond_err(req, 404, "Grammar point not found");
        }

        let now_ms = timeutil::now_unix_millis().max(0) as u64;
        let updated = match grammar::update_progress(&snap.app_root, &snap.acct_id, gid, norm_state, now_ms) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 500, &e),
        };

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

    respond_err(req, 404, "Grammar route not found");
}
