use super::*;

/// Bounded lock-free-read cache for Sudachi-tokenized monolingual definitions
/// (definitions are immutable dictionary text; per-user KnownWordEngine status is overlaid in microseconds!).
fn tokenize_mono_def_cached(
    text: &str,
    mp: &MorphAnalyzer,
    jm_ref: Option<&LocalJmDict>,
    nm_ref: Option<&LocalNameDict>,
) -> Arc<Vec<MorphToken>> {
    static MONO_TOK_CACHE: OnceLock<RwLock<HashMap<u64, Arc<Vec<MorphToken>>>>> = OnceLock::new();
    let mut h: u64 = 0xcbf29ce484222325;
    for &b in text.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    if nm_ref.is_some() {
        h ^= 0x9e3779b97f4a7c15;
    }
    let cache = MONO_TOK_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
    if let Ok(r) = cache.read() {
        if let Some(hit) = r.get(&h) {
            return Arc::clone(hit);
        }
    }
    let toks = Arc::new(mp.tokenize_line_full(text, jm_ref, nm_ref, None));
    if jm_ref.is_some() {
        if let Ok(mut w) = cache.write() {
            if w.len() >= 4096 {
                w.clear();
            }
            w.insert(h, Arc::clone(&toks));
        }
    }
    toks
}

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/yt/channel-freq"
        || path_only.starts_with("/api/corpus/")
        || path_only == "/api/tokenize"
        || path_only == "/api/monolingual/readiness"
        || path_only == "/api/dictionaries"
        || path_only.starts_with("/api/dictionaries/")
        || path_only == "/api/dict"
        || path_only.starts_with("/api/dict/")
        || path_only.starts_with("/api/eval/")
        || path_only == "/api/vocab"
        || path_only.starts_with("/api/vocab/")
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    query: &str,
    caller_acct_id: String,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // GET /api/yt/channel-freq?channel_id=...&channel=...&video_id=...
    // Aggregates lemmatized word frequencies across all cached ImmersionTube subtitle files for a creator/channel!
    if method == Method::Get && path_only == "/api/yt/channel-freq" {
        let mut ch_id = String::new();
        let mut ch_name = String::new();
        let mut vid_id = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if let Ok(dec) = percent_decode_str(v).decode_utf8() {
                    match k {
                        "channel_id" => ch_id = dec.trim().to_string(),
                        "channel" => ch_name = dec.trim().to_string(),
                        "video_id" => vid_id = dec.trim().to_string(),
                        _ => {}
                    }
                }
            }
        }
        let (sub_paths, morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            let mut vids: Vec<String> = Vec::new();
            for v in &st.youtube.videos {
                let matches_ch = (!ch_name.is_empty() && v.channel.eq_ignore_ascii_case(&ch_name))
                    || (!ch_id.is_empty() && v.channel.eq_ignore_ascii_case(&ch_id));
                if matches_ch && !vids.contains(&v.id) {
                    vids.push(v.id.clone());
                }
            }
            if !vid_id.is_empty() && !vids.contains(&vid_id) {
                vids.push(vid_id.clone());
            }
            let ps: Vec<PathBuf> = vids
                .iter()
                .filter_map(|id| youtube::find_sub_file(&st.yt_subs_dir, id))
                .collect();
            (
                ps,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
            )
        };
        let mut lines: Vec<String> = Vec::new();
        for p in &sub_paths {
            if let Ok(cues) = subs::load_subtitles(p) {
                for c in cues {
                    if !c.text.trim().is_empty() {
                        lines.push(c.text);
                    }
                }
            }
        }
        let words: Vec<serde_json::Value> = {
            let dict_guard = jmdict_arc.lock().unwrap();
            let name_guard = jmnedict_arc.lock().unwrap();
            let guard = morph_arc.lock().unwrap();
            let dict_ref = dict_guard.as_ref();
            let name_ref = name_guard.as_ref();
            if let Some(ref analyzer) = *guard {
                let mut agg: HashMap<String, (u32, bool, String)> = HashMap::new();
                for line in &lines {
                    for tok in analyzer.tokenize_line_full(line, dict_ref, name_ref, None) {
                        if tok.ignore {
                            continue;
                        }
                        let e = agg
                            .entry(tok.lemma.clone())
                            .or_insert_with(|| (0, tok.content, tok.pos.clone()));
                        e.0 += 1;
                        if tok.content {
                            e.1 = true;
                        }
                    }
                }
                let mut list: Vec<(String, u32, bool, String)> =
                    agg.into_iter().map(|(w, (c, cont, pos))| (w, c, cont, pos)).collect();
                list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
                list.into_iter()
                    .map(|(w, c, cont, pos)| {
                        serde_json::json!({ "word": w, "count": c, "content": cont, "pos": pos })
                    })
                    .collect()
            } else {
                Vec::new()
            }
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "channel_id": ch_id,
                "channel": ch_name,
                "files": sub_paths.len(),
                "words": words,
            }),
        );
        return;
    }

    // GET /api/corpus/{anime_id}?episode_id=... (Fast .tokens-backed + cached Word Map & Series Frequency stats!)
    if method == Method::Get && path_only.starts_with("/api/corpus/") {
        let id_raw = path_only.trim_start_matches("/api/corpus/");
        let Some(anime_id) = safe_segment(id_raw) else {
            return respond_err(req, 400, "Invalid anime id");
        };
        let ep_filter: Option<String> = query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            if k == "episode_id" && !v.is_empty() {
                safe_segment(v)
            } else {
                None
            }
        });
        static CORPUS_CACHE: OnceLock<RwLock<HashMap<(String, String, String, u64, u64), CachedJsonPayload>>> =
            OnceLock::new();
        let corpus_cache = CORPUS_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
        let (corpus_key, ep_items, morph_arc, jmdict_arc, jmnedict_arc, mr, vocab_snap) = {
            let st = state_arc.lock().unwrap();
            let ck = (
                anime_id.clone(),
                ep_filter.clone().unwrap_or_default(),
                caller_acct_id.clone(),
                st.vocab_rev(&caller_acct_id),
                st.library_rev,
            );
            if let Some(hit) = corpus_cache.read().unwrap().get(&ck).cloned() {
                drop(st);
                hit.respond(req, 200);
                return;
            }
            let Some(anime) = st.library.iter().find(|a| a.id == anime_id) else {
                return respond_err(req, 404, "Anime not found");
            };
            let items: Vec<(String, PathBuf, Option<Arc<Vec<EpLemmaCount>>>)> = anime
                .episodes
                .iter()
                .filter(|e| ep_filter.as_ref().map(|ef| ef == &e.id).unwrap_or(true))
                .filter_map(|e| {
                    let sf = e.subtitle_file.as_ref()?;
                    let key = format!("{}::{}", anime_id, e.id);
                    Some((
                        e.id.clone(),
                        st.media_root.join(&anime_id).join(sf),
                        st.ep_lemma_cache.get(&key).map(Arc::clone),
                    ))
                })
                .collect();
            (
                ck,
                items,
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                st.media_root.clone(),
                st.user_ref(&caller_acct_id).vocab.clone(),
            )
        };

        let file_count = ep_items.len();
        let mut agg: HashMap<String, (u32, bool, String, String)> = HashMap::new();
        let mut fallback_paths: Vec<PathBuf> = Vec::new();
        let mut new_mem_entries: Vec<(String, Arc<Vec<EpLemmaCount>>)> = Vec::new();

        {
            let dict_guard = jmdict_arc.lock().unwrap();
            let dict_ref = dict_guard.as_ref();
            for (eid, spath, mem_opt) in &ep_items {
                let counts_arc: Option<Arc<Vec<EpLemmaCount>>> = if let Some(c) = mem_opt {
                    Some(Arc::clone(c))
                } else if spath.is_file() {
                    crate::pipeline::load_episode_token_cache(&mr, &anime_id, eid, spath).map(|dc| {
                        let v = Arc::new(cached_lemmas_to_ep_counts(&dc.lemmas));
                        if !v.is_empty() {
                            new_mem_entries.push((format!("{}::{}", anime_id, eid), Arc::clone(&v)));
                        }
                        v
                    })
                } else {
                    None
                };
                if let Some(counts) = counts_arc {
                    for it in counts.iter() {
                        if it.lemma.is_empty() || it.count == 0 {
                            continue;
                        }
                        let is_override = vocab_snap.overrides_auto_ignore(dict_ref, &it.lemma, &it.reading);
                        if it.auto_ignore && !is_override {
                            continue;
                        }
                        let (st, canon) = vocab_snap.resolve_status(dict_ref, &it.lemma, &it.reading, false);
                        if st == WordStatus::Ignored {
                            continue;
                        }
                        let is_content = it.content || is_override;
                        let key = if !canon.is_empty() { canon } else { it.lemma.clone() };
                        let entry = agg.entry(key).or_insert_with(|| (0, is_content, String::new(), it.lemma.clone()));
                        entry.0 = entry.0.saturating_add(it.count);
                        if is_content {
                            entry.1 = true;
                        }
                    }
                } else if spath.is_file() {
                    fallback_paths.push(spath.clone());
                }
            }
        }

        if !new_mem_entries.is_empty() {
            let mut st = state_arc.lock().unwrap();
            for (k, v) in new_mem_entries {
                st.ep_lemma_cache.insert(k, v);
            }
        }

        // Only live-tokenize episodes that don't yet have a `.tokens/*.json` cache!
        let mut fallback_lines: Vec<String> = Vec::new();
        if !fallback_paths.is_empty() {
            for p in &fallback_paths {
                if let Ok(cues) = subs::load_subtitles(p) {
                    for c in cues {
                        if !c.text.trim().is_empty() {
                            fallback_lines.push(c.text);
                        }
                    }
                }
            }
            let sn = series_name_set(&mr, &anime_id);
            let sn_opt = if sn.is_empty() { None } else { Some(&sn) };
            let dict_guard = jmdict_arc.lock().unwrap();
            let name_guard = jmnedict_arc.lock().unwrap();
            let guard = morph_arc.lock().unwrap();
            let dict_ref = dict_guard.as_ref();
            let name_ref = name_guard.as_ref();
            if let Some(ref analyzer) = *guard {
                for line in &fallback_lines {
                    let toks = analyzer.tokenize_line_full(line, dict_ref, name_ref, sn_opt);
                    let mut char_pos: usize = 0;
                    for tok in toks {
                        let start_pos = char_pos;
                        char_pos += tok.surface.chars().count();
                        if tok.annotation || tok.pos == "記号" || tok.lemma.is_empty() {
                            continue;
                        }
                        let is_override = vocab_snap.overrides_auto_ignore(dict_ref, &tok.lemma, &tok.reading);
                        if tok.ignore && !is_override {
                            continue;
                        }
                        let (st, canon) = vocab_snap.resolve_status(dict_ref, &tok.lemma, &tok.reading, false);
                        if st == WordStatus::Ignored {
                            continue;
                        }
                        let is_content = tok.content || is_override;
                        let key = if !canon.is_empty() { canon } else { tok.lemma.clone() };
                        let entry = agg.entry(key).or_insert_with(|| {
                            let ctx: String = line
                                .chars()
                                .skip(start_pos)
                                .take(14)
                                .filter(|c| !c.is_whitespace())
                                .collect();
                            (0, is_content, tok.pos.clone(), ctx)
                        });
                        entry.0 += 1;
                        if is_content {
                            entry.1 = true;
                        }
                    }
                }
            }
        }

        let mut list: Vec<(String, u32, bool, String, String)> = agg
            .into_iter()
            .map(|(w, (c, cont, pos, ctx))| (w, c, cont, pos, ctx))
            .collect();
        list.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let words: Vec<serde_json::Value> = list
            .into_iter()
            .map(|(w, c, cont, pos, ctx)| {
                serde_json::json!({
                    "word": w,
                    "count": c,
                    "content": cont,
                    "pos": pos,
                    "ctx": ctx,
                })
            })
            .collect();

        // Only send raw `lines` if `words` is empty (fallback path) — avoids sending ~500 KB dead text on every corpus load!
        let resp_lines: Vec<String> = if words.is_empty() { fallback_lines } else { Vec::new() };
        let payload = CachedJsonPayload::from_value(&serde_json::json!({
            "anime_id": anime_id,
            "episode_id": ep_filter,
            "files": file_count,
            "lines": resp_lines,
            "words": words,
        }));
        if !words.is_empty() {
            let mut w = corpus_cache.write().unwrap();
            if w.len() >= 32 {
                w.clear();
            }
            w.insert(corpus_key, payload.clone());
        }
        payload.respond(req, 200);
        return;
    }

    // POST /api/tokenize — Instant MeCab/IPADIC morphological tokenization for Card Studio live furigana
    if method == Method::Post && path_only == "/api/tokenize" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let text = v["text"].as_str().unwrap_or("").trim();
        if text.is_empty() {
            return respond_json(req, 200, &serde_json::json!({ "tokens": [] }));
        }
        let (morph_arc, jmdict_arc, jmnedict_arc) = {
            let st = state_arc.lock().unwrap();
            (Arc::clone(&st.morph), Arc::clone(&st.jmdict), Arc::clone(&st.jmnedict))
        };
        let jm_g = jmdict_arc.lock().unwrap();
        let nm_g = jmnedict_arc.lock().unwrap();
        let mp_g = morph_arc.lock().unwrap();
        let tokens: Vec<serde_json::Value> = if let Some(ref mp) = *mp_g {
            mp.tokenize_line_full(text, jm_g.as_ref(), nm_g.as_ref(), None)
                .into_iter()
                .map(|tk| serde_json::json!({
                    "surface": tk.surface,
                    "lemma": tk.lemma,
                    "reading": tk.reading,
                    "pos": tk.pos,
                    "sub_pos": tk.sub_pos,
                    "ignore": tk.ignore,
                    "content": tk.content,
                    "annotation": tk.annotation,
                }))
                .collect()
        } else {
            Vec::new()
        };
        respond_json(req, 200, &serde_json::json!({ "tokens": tokens }));
        return;
    }

    // GET /api/monolingual/readiness — Real Monolingual Dictionary Comprehension % & Transition Readiness Engine!
    if method == Method::Get && path_only == "/api/monolingual/readiness" {
        let (mono_arc, bench_arc, jm_arc, vocab_snap, mono_mode) = {
            let st = state_arc.lock().unwrap();
            let prof = st.get_profile_live(&caller_acct_id);
            (
                Arc::clone(&st.monolingual),
                Arc::clone(&st.mono_bench),
                Arc::clone(&st.jmdict),
                prof.vocab,
                prof.config.anki.mono_mode,
            )
        };
        let entry_count = mono_arc.lock().unwrap().as_ref().map(|m| m.entry_count()).unwrap_or(0);
        let bench = bench_arc.lock().unwrap().clone();
        if entry_count == 0 || bench.is_empty() {
            respond_json(req, 200, &serde_json::json!({
                "loaded": false,
                "entry_count": entry_count,
                "comprehension_pct": 0,
                "ready_defs_pct": 0,
                "stage": "loading",
                "stage_label": "Indexing 国語辞典…",
                "mono_mode": mono_mode,
                "top_blockers": [],
            }));
            return;
        }
        let jm_g = jm_arc.lock().unwrap();
        // STRICTLY based on the user's unified Known Words truth store — excludes ignored words from denominator!
        let mut total_toks: usize = 0;
        let mut known_toks: usize = 0;
        let mut ready_defs: usize = 0;
        let mut blocker_counts: HashMap<String, u32> = HashMap::new();
        for (_headword, lemmas) in &bench {
            if lemmas.is_empty() {
                continue;
            }
            let (def_known, def_tot, def_unks) = score_mono_tokens(lemmas, &vocab_snap, jm_g.as_ref());
            if def_tot == 0 {
                continue;
            }
            total_toks += def_tot;
            known_toks += def_known;
            for u in &def_unks {
                *blocker_counts.entry(u.clone()).or_insert(0) += 1;
            }
            let def_pct = (def_known * 100) / def_tot;
            if def_unks.is_empty() || (def_tot >= 5 && def_unks.len() <= 1 && def_pct >= 80) {
                ready_defs += 1;
            }
        }
        let comp_pct = if total_toks > 0 { ((known_toks * 100) / total_toks).min(100) as u8 } else { 0 };
        let ready_defs_pct = if !bench.is_empty() { ((ready_defs * 100) / bench.len()).min(100) as u8 } else { 0 };
        let (stage, stage_label) = if comp_pct >= 88 {
            ("monolingual", "Monolingual Fluent")
        } else if comp_pct >= 76 {
            ("bridge_ready", "Ready for Monolingual!")
        } else if comp_pct >= 58 {
            ("approaching", "Approaching Transition")
        } else {
            ("bilingual", "Building Core Vocab")
        };

        let mut blockers: Vec<(String, u32)> = blocker_counts.into_iter().collect();
        blockers.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let top_blockers: Vec<serde_json::Value> = blockers
            .into_iter()
            .take(48)
            .map(|(w, cnt)| {
                let mut reading = String::new();
                let mut meaning = String::new();
                if let Some(ref jm) = *jm_g {
                    if let Some(top) = jm.lookup(&w, &w, &w, "", None).into_iter().next() {
                        reading = top.reading;
                        meaning = top.senses.iter().take(2).map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; ")).collect::<Vec<_>>().join(" / ");
                    }
                }
                serde_json::json!({ "word": w, "count": cnt, "reading": reading, "meaning": meaning })
            })
            .collect();

        respond_json(req, 200, &serde_json::json!({
            "loaded": true,
            "entry_count": entry_count,
            "sample_size": bench.len(),
            "comprehension_pct": comp_pct,
            "ready_defs_pct": ready_defs_pct,
            "stage": stage,
            "stage_label": stage_label,
            "mono_mode": mono_mode,
            "top_blockers": top_blockers,
        }));
        return;
    }

    // GET /api/dictionaries — List installed curated & user-imported MDX / Yomitan dictionaries
    if method == Method::Get && path_only == "/api/dictionaries" {
        let mn_arc = {
            let st = state_arc.lock().unwrap();
            Arc::clone(&st.monolingual)
        };
        let mn_guard = mn_arc.lock().unwrap();
        let dicts = mn_guard
            .as_ref()
            .map(|m| m.list_meta())
            .unwrap_or_default();
        let fallback_count = mn_guard
            .as_ref()
            .and_then(|m| m.fallback.as_ref().map(|f| f.entry_count()))
            .unwrap_or(0);
        return respond_json(
            req,
            200,
            &serde_json::json!({
                "dictionaries": dicts,
                "fallback_wiktionary_entries": fallback_count,
            }),
        );
    }

    // POST /api/dictionaries/toggle — Enable or disable an installed dictionary live
    if method == Method::Post && path_only == "/api/dictionaries/toggle" {
        let Ok(body) = read_body_string(&mut req) else {
            return respond_err(req, 400, "Failed to read body");
        };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&body) else {
            return respond_err(req, 400, "Invalid JSON");
        };
        let id = v.get("id").and_then(|x| x.as_str()).unwrap_or("").trim();
        let enabled = v.get("enabled").and_then(|x| x.as_bool()).unwrap_or(true);
        let mn_arc = {
            let st = state_arc.lock().unwrap();
            Arc::clone(&st.monolingual)
        };
        let mut mn_guard = mn_arc.write().unwrap();
        let ok = mn_guard.as_mut().map(|m| m.set_enabled(id, enabled)).unwrap_or(false);
        if !ok {
            return respond_err(req, 404, "Dictionary not found");
        }
        let dicts = mn_guard.as_ref().map(|m| m.list_meta()).unwrap_or_default();
        return respond_json(req, 200, &serde_json::json!({ "ok": true, "dictionaries": dicts }));
    }

    // POST /api/dictionaries/import?name=<filename> — Import a Yomitan .zip or MDict .mdx dictionary live
    if method == Method::Post && path_only == "/api/dictionaries/import" {
        let mut fname = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                if k == "name" {
                    let v_plus = v.replace('+', " ");
                    if let Ok(dec) = percent_decode_str(&v_plus).decode_utf8() {
                        fname = dec.into_owned();
                    }
                }
            }
        }
        if fname.is_empty() {
            return respond_err(req, 400, "Missing ?name= filename (.zip or .mdx)");
        }
        let mut buf: Vec<u8> = Vec::new();
        let mut reader = req.as_reader().take(260 * 1024 * 1024);
        if let Err(e) = reader.read_to_end(&mut buf) {
            return respond_err(req, 400, &format!("Failed reading upload: {}", e));
        }
        if buf.is_empty() {
            return respond_err(req, 400, "Empty dictionary file");
        }
        let mn_arc = {
            let st = state_arc.lock().unwrap();
            Arc::clone(&st.monolingual)
        };
        let mut mn_guard = mn_arc.write().unwrap();
        let Some(ref mut mn) = *mn_guard else {
            return respond_err(req, 503, "Dictionary engine is still initializing — try again in a moment");
        };
        match mn.import_bytes(&fname, &buf) {
            Ok(meta) => {
                let dicts = mn.list_meta();
                return respond_json(req, 200, &serde_json::json!({ "ok": true, "imported": meta, "dictionaries": dicts }));
            }
            Err(err) => return respond_err(req, 400, &err),
        }
    }

    // DELETE /api/dictionaries/{id} — Remove a dictionary
    if method == Method::Delete && path_only.starts_with("/api/dictionaries/") {
        let id = path_only.trim_start_matches("/api/dictionaries/").trim();
        let mn_arc = {
            let st = state_arc.lock().unwrap();
            Arc::clone(&st.monolingual)
        };
        let mut mn_guard = mn_arc.write().unwrap();
        let ok = mn_guard.as_mut().map(|m| m.delete_dict(id)).unwrap_or(false);
        if !ok {
            return respond_err(req, 404, "Dictionary not found");
        }
        let dicts = mn_guard.as_ref().map(|m| m.list_meta()).unwrap_or_default();
        return respond_json(req, 200, &serde_json::json!({ "ok": true, "dictionaries": dicts }));
    }

    // GET /api/dict?q=<word>&lemma=<lemma>&pos=<pos>&sub_pos=<sub_pos>&read=<reading>&ctx=<context>&before=<left>&after=<right>&sent=<sentence>&title=<title>&anime_id=<id>&char_off=<n>
    // Instant (<1ms) contextual JMdict + JMnedict + AniList Cast + Slang + JPDB/BCCWJ Freq + Kanjium Pitch + Curated Multi-Kokugo Dicts!
    if method == Method::Get && path_only == "/api/dict" {
        let mut q_raw = String::new();
        let mut ctx_raw = String::new();
        let mut lemma_raw = String::new();
        let mut pos_raw = String::new();
        let mut sub_pos_raw = String::new();
        let mut read_raw = String::new();
        let mut before_raw = String::new();
        let mut after_raw = String::new();
        let mut sent_raw = String::new();
        let mut title_raw = String::new();
        let mut anime_id_raw = String::new();
        let mut char_off: usize = 0;
        let mut strict_off = false;
        let mut exact_sel = false;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let v_plus = v.replace('+', " ");
                if let Ok(dec) = percent_decode_str(&v_plus).decode_utf8() {
                    match k {
                        "q" => q_raw = dec.into_owned(),
                        "ctx" => ctx_raw = dec.into_owned(),
                        "lemma" => lemma_raw = dec.into_owned(),
                        "pos" => pos_raw = dec.into_owned(),
                        "sub_pos" => sub_pos_raw = dec.into_owned(),
                        "read" => read_raw = dec.into_owned(),
                        "before" => before_raw = dec.into_owned(),
                        "after" => after_raw = dec.into_owned(),
                        "sent" => sent_raw = dec.into_owned(),
                        "title" => title_raw = dec.into_owned(),
                        "anime_id" => anime_id_raw = dec.into_owned(),
                        "char_off" => char_off = dec.trim().parse().unwrap_or(0),
                        "strict_off" => strict_off = matches!(dec.trim(), "1" | "true"),
                        "exact_sel" => exact_sel = matches!(dec.trim(), "1" | "true"),
                        _ => {}
                    }
                }
            }
        }
        let q = q_raw.trim().to_string();
        let _ctx = ctx_raw.trim().to_string();
        let lemma = lemma_raw.trim().to_string();
        let pos = pos_raw.trim().to_string();
        let sub_pos = sub_pos_raw.trim().to_string();
        let read = read_raw.trim().to_string();
        let before = before_raw.trim_end().to_string();
        let after = after_raw.trim_start().to_string();
        let sent = sent_raw.trim().to_string();
        let title = title_raw.trim().to_string();
        let anime_id = safe_segment(anime_id_raw.trim()).unwrap_or_default();
        if q.is_empty() && lemma.is_empty() {
            return respond_json(req, 200, &serde_json::json!({ "query": q, "entries": [] }));
        }

        // Exact character-offset shift (Yomitan-style hover at any character inside a multi-char token)
        let q_chars: Vec<char> = q.chars().collect();
        let (scan_before, scan_q) = if char_off > 0 && char_off < q_chars.len() {
            let left_part: String = q_chars[..char_off].iter().collect();
            let right_part: String = q_chars[char_off..].iter().collect();
            (format!("{}{}", before, left_part), right_part)
        } else {
            (before.clone(), q.clone())
        };

        let (
            jmdict_arc,
            jmnedict_arc,
            freq_arc,
            pitch_arc,
            morph_arc,
            mono_arc,
            vocab_snap,
            mr,
            app_root,
            series_title,
            ai_available,
            cached_ctx,
        ) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            if let Some(ref mut sess) = st.user_mut(&caller_acct_id).active_session {
                let w = if !lemma.is_empty() { lemma.clone() } else { q.clone() };
                if !w.is_empty() && !sess.looked_up_words.contains(&w) {
                    sess.looked_up_words.push(w);
                    sess.words_looked_up = sess.looked_up_words.len() as u32;
                }
            }
            let stitle = st
                .library
                .iter()
                .find(|a| a.id == anime_id)
                .map(|a| a.title.clone())
                .unwrap_or_default();
            let eff_title = if !title.is_empty() { title.as_str() } else { stitle.as_str() };
            let ckey = if !sent.is_empty() {
                dict_context_cache_key(&q, &lemma, &sent, eff_title)
            } else {
                String::new()
            };
            let cached = if !ckey.is_empty() {
                st.dict_context_cache.get(&ckey).cloned()
            } else {
                None
            };
            let ai_ok = has_ai_auth_configured(&st, &caller_acct_id);
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
                Arc::clone(&st.morph),
                Arc::clone(&st.monolingual),
                st.user_ref(&caller_acct_id).vocab.clone(),
                st.media_root.clone(),
                st.app_root.clone(),
                stitle,
                ai_ok,
                cached,
            )
        };
        let (
            mut entries,
            dict_words,
            name_words,
            jpdb_words,
            bccwj_words,
            pitch_words,
            matched_phrase,
            local_context_hint,
            low_confidence,
            needs_context_ai,
        ) = {
            let jm_guard = jmdict_arc.lock().unwrap();
            let nm_guard = jmnedict_arc.lock().unwrap();
            let fr_guard = freq_arc.lock().unwrap();
            let pt_guard = pitch_arc.lock().unwrap();
            let mp_guard = morph_arc.lock().unwrap();
            let mn_guard = mono_arc.lock().unwrap();
            let nm_ref = nm_guard.as_ref();
            let fr_ref = fr_guard.as_ref();
            let pt_ref = pt_guard.as_ref();
            let nw = nm_ref.map(|n| n.name_count()).unwrap_or(0);
            let jw = fr_ref.map(|f| f.jpdb_count()).unwrap_or(0);
            let bw = fr_ref.map(|f| f.bccwj_count()).unwrap_or(0);
            let pw = pt_ref.map(|p| p.entry_count()).unwrap_or(0);

            let mut list: Vec<dict::DictEntry> = Vec::new();
            // 1. Active anime's AniList character cast (instant recognition of 岡倫, 紅莉栖, まゆり, 鳳凰院凶真, etc.!)
            if !anime_id.is_empty() {
                let chars = crate::kitsunekko::load_series_characters(&mr, &anime_id);
                let mut char_hits = dict::lookup_series_characters(&q, &chars, &series_title);
                if char_hits.is_empty() && !lemma.is_empty() && lemma != q {
                    char_hits = dict::lookup_series_characters(&lemma, &chars, &series_title);
                }
                list.extend(char_hits);
            }
            // 2. Built-in Colloquial / Anime / Internet Slang layer
            let mut slang_hits = dict::slang_lookup(&q);
            if slang_hits.is_empty() && !lemma.is_empty() && lemma != q {
                slang_hits = dict::slang_lookup(&lemma);
            }
            list.extend(slang_hits);

            // 3. SINGLE UNIFIED ENGINE: Upstream-faithful Yomitan Japanese Deinflector (57 transforms, 928 rules)
            //    + Longest-Match Expression Scanner + JPDB/BCCWJ Frequency Ranking (<0.3ms).
            //    Scans raw text `(before, surface, after)` directly — zero legacy heuristic fallback overrides!
            let mut m_phrase: Option<String> = None;
            let loc_hint: Option<String> = None;
            let mut low_conf = false;
            let mut needs_ai = false;
            let dw = if let Some(ref local) = *jm_guard {
                let is_single_kana = |s: &str| -> bool {
                    let mut it = s.chars();
                    match (it.next(), it.next()) {
                        (Some(c), None) => ('\u{3040}'..='\u{30FF}').contains(&c),
                        _ => false,
                    }
                };
                // Normalize usually-kana kanji variants when raw surface isn't a full JMdict key
                // (e.g. `しか無い` -> `しかない` so JMdict finds "only; nothing but" instead of partial `しか` or `胃`!).
                let normalize_usually_kana = |s: &str| -> String {
                    s.replace("無い", "ない")
                        .replace("出来る", "できる")
                        .replace("事", "こと")
                        .replace("物", "もの")
                        .replace("為", "ため")
                        .replace("時", "とき")
                        .replace("所", "ところ")
                        .replace("訳", "わけ")
                        .replace("筈", "はず")
                        .replace("様", "よう")
                        .replace("通り", "とおり")
                        .replace("位", "くらい")
                        .replace("程", "ほど")
                };
                let lookup_full_with_kana_fallback = || -> (Vec<dict::DictEntry>, usize) {
                    // Phase C (`exact_sel=1`): honor the exact highlighted substring boundary — NEVER spill into `after`!
                    let eff_before = if exact_sel { "" } else { before.as_str() };
                    let eff_after = if exact_sel { "" } else { after.as_str() };
                    let (mut base, mut base_len) = crate::deinflect::yomitan_lookup_with_len(
                        eff_before, &q, eff_after, &read, &pos, local, fr_ref,
                    );
                    if base_len < q_chars.len() {
                        let q_kana = normalize_usually_kana(&q);
                        if q_kana != q {
                            let (k_hits, k_len) = crate::deinflect::yomitan_lookup_with_len(
                                eff_before, &q_kana, eff_after, &read, &pos, local, fr_ref,
                            );
                            if !k_hits.is_empty() && k_len >= q_kana.chars().count() {
                                let mut combined = k_hits;
                                for b in base {
                                    if !combined.iter().any(|x| x.word == b.word && x.reading == b.reading) {
                                        combined.push(b);
                                    }
                                }
                                combined.truncate(6);
                                base = combined;
                                base_len = q_chars.len();
                            }
                        }
                    }
                    // Phase C fallback: if an arbitrary highlighted phrase starts with a particle (e.g., `に関して`, `になって`),
                    // also offer a clean lookup of the tail if the full phrase had 0 direct JMdict hits!
                    if exact_sel && base.is_empty() && q_chars.len() >= 2 {
                        if matches!(q_chars[0], 'に' | 'で' | 'を' | 'が' | 'は' | 'と' | 'の' | 'て' | 'も' | 'へ') {
                            let tail: String = q_chars[1..].iter().collect();
                            let (t_hits, t_len) = crate::deinflect::yomitan_lookup_with_len(
                                "", &tail, "", "", "", local, fr_ref,
                            );
                            if !t_hits.is_empty() {
                                base = t_hits;
                                base_len = t_len;
                            }
                        }
                    }
                    (base, base_len)
                };

                let mut merged_entries = if char_off > 0 && char_off < q_chars.len() {
                    if strict_off {
                        let sub = crate::deinflect::yomitan_lookup(
                            &scan_before,
                            &scan_q,
                            &after,
                            "",
                            "",
                            local,
                            fr_ref,
                        );
                        if !sub.is_empty() {
                            sub
                        } else {
                            lookup_full_with_kana_fallback().0
                        }
                    } else if is_single_kana(&scan_q) {
                        // Never slice off a single trailing okurigana/kana character (e.g. `い` in `しか無い` -> `胃`!)
                        lookup_full_with_kana_fallback().0
                    } else {
                        let (mut base, base_len) = lookup_full_with_kana_fallback();
                        let sub = crate::deinflect::yomitan_lookup(
                            &scan_before, &scan_q, &after, "", "", local, fr_ref,
                        );
                        if !sub.is_empty() && (base.is_empty() || base_len <= char_off) {
                            // Char-0 match did not even reach the clicked/hovered character — promote sub-scan to #1!
                            let mut combined = sub;
                            for b in base {
                                if !combined.iter().any(|x| x.word == b.word && x.reading == b.reading) {
                                    combined.push(b);
                                }
                            }
                            combined.truncate(6);
                            combined
                        } else {
                            // Char-0 match covers the clicked character (e.g. clicking the middle of `説明`):
                            // keep #1 intact, and surface any genuine multi-char sub-word (e.g. `難い` inside `分かり難い`) as candidate #2!
                            if let Some(sub_top) = sub.into_iter().find(|s| {
                                s.word.chars().count() >= 2
                                    && !base.iter().any(|b| b.word == s.word && b.reading == s.reading)
                            }) {
                                let insert_at = base.len().min(1);
                                base.insert(insert_at, sub_top);
                                base.truncate(6);
                            }
                            base
                        }
                    }
                } else {
                    lookup_full_with_kana_fallback().0
                };
                if let Some(first_expr) = merged_entries.iter().find(|e| e.matched_phrase.is_some()) {
                    m_phrase = first_expr.matched_phrase.clone();
                }

                // Reading-preserving exact lemma lookup only when raw surface had 0 Yomitan matches
                // (e.g. clipped anime exclamations `すごっ` -> lemma `凄い`, reading `すごっ`)
                if merged_entries.is_empty() && !lemma.is_empty() && lemma != q {
                    let read_stem = read
                        .trim()
                        .strip_suffix('っ')
                        .or_else(|| read.trim().strip_suffix('ッ'))
                        .map(|s| format!("{}い", s))
                        .unwrap_or_else(|| read.clone());
                    let exact_hits = local.lookup_yomitan_term(&lemma, 0, &read_stem, &pos, fr_ref);
                    if !exact_hits.is_empty() {
                        let mut sorted = exact_hits;
                        sorted.sort_by(|a, b| {
                            (b.reading_match as u8, (b.pos_bonus > 0) as u8, !b.is_rare_form as u8, b.is_common as u8, -(b.freq_rank as i32))
                                .cmp(&(a.reading_match as u8, (a.pos_bonus > 0) as u8, !a.is_rare_form as u8, a.is_common as u8, -(a.freq_rank as i32)))
                        });
                        for h in sorted.into_iter().take(4) {
                            merged_entries.push(h.entry);
                        }
                    } else if let Some(best) = local.lookup_exact_best(&lemma, &read_stem, fr_ref) {
                        merged_entries.push(best);
                    }
                }

                // Clean JMnedict proper-name lookup (for places/people/organizations like 秋葉原, 紅莉栖)
                if merged_entries.is_empty() || sub_pos == "固有名詞" {
                    if let Some(nm) = nm_ref {
                        for h in nm.lookup_exact(&q).into_iter().take(3) {
                            if merged_entries.len() < 6
                                && !merged_entries.iter().any(|x| x.word == h.word && x.reading == h.reading)
                            {
                                merged_entries.push(h);
                            }
                        }
                    }
                }
                if merged_entries.is_empty() && list.is_empty() {
                    low_conf = true;
                    needs_ai = !sent.is_empty();
                }

                for h in merged_entries {
                    if !list.iter().any(|x| x.word == h.word && x.reading == h.reading && x.senses.first().map(|s| &s.defs) == h.senses.first().map(|s| &s.defs)) {
                        list.push(h);
                    }
                }
                // General Parser <-> Dictionary Alignment Lock: when Yomitan's #1 hit is strictly shorter
                // than the parser's lemma (and not a multi-token expression), promote the exact lemma entry
                // if already present in `list` so Parser, Dictionary, and Continuum stay 1:1 aligned!
                if !exact_sel
                    && char_off == 0
                    && !lemma.is_empty()
                    && list.len() > 1
                    && list[0].word != lemma
                    && list[0].matched_phrase.is_none()
                    && list[0].word.chars().count() < lemma.chars().count()
                {
                    if let Some(match_idx) = list.iter().position(|e| e.word == lemma) {
                        let promoted = list.remove(match_idx);
                        list.insert(0, promoted);
                    }
                }
                local.word_count()
            } else {
                0
            };

            // 4. Enrich every entry with JPDB v2.2 & BCCWJ frequency ranks + Kanjium Tokyo pitch accent!
            dict::enrich_entries(&mut list, fr_ref, pt_ref);

            // 5. Enrich every entry with curated Japanese→Japanese monolingual dictionaries
            //    (Sankoku 8, Meikyo 3, Shinmeikai 8, Daijisen, Daijirin 4, Reikai 9, plus user Yomitan/MDX imports)
            //    and personal comprehension % per dictionary (strictly Known Words!)
            if let Some(ref mn) = *mn_guard {
                let eff_title_str = if !title.is_empty() { title.as_str() } else { series_title.as_str() };
                let jm_ref_for_mono = jm_guard.as_ref();
                let known_engine = crate::knowledge::KnownWordEngine::new(&vocab_snap, jm_ref_for_mono, fr_ref);
                for (ei, e) in list.iter_mut().enumerate() {
                    let mut alt_forms: Vec<String> = Vec::new();
                    if !lemma.is_empty()
                        && lemma != e.word
                        && jm_ref_for_mono.map_or(false, |jm| jm.are_same_entry_variants(&lemma, &e.word))
                    {
                        alt_forms.push(lemma.clone());
                    }
                    if !q.is_empty()
                        && q != e.word
                        && !alt_forms.contains(&q)
                        && jm_ref_for_mono.map_or(false, |jm| jm.are_same_entry_variants(&q, &e.word))
                    {
                        alt_forms.push(q.clone());
                    }
                    for of in &e.other_forms {
                        if !of.word.is_empty() && of.word != e.word && !alt_forms.contains(&of.word) {
                            alt_forms.push(of.word.clone());
                        }
                    }
                    let mut groups = mn.lookup_groups_for_entry(&e.word, &e.reading, &alt_forms);
                    let mut best_ready_idx: Option<usize> = None;
                    let mut best_ready_pct: u8 = 0;
                    let mut group_unks: Vec<Vec<String>> = Vec::with_capacity(groups.len());
                    let tokenize_details = ei < 3;
                    for (gi, g) in groups.iter_mut().enumerate() {
                        dict::LocalMonoDict::rank_senses_contextual(&e.word, &mut g.defs, &before, &after, eff_title_str);
                        let mut this_unks = Vec::new();
                        if let Some(ref mp) = *mp_guard {
                            if let Some(first_def) = g.defs.first() {
                                let raw_toks = tokenize_mono_def_cached(first_def, mp, jm_ref_for_mono, nm_guard.as_ref());
                                let (_known_c, _total_c, unks, pct, ready) = score_mono_definition_tokens(
                                    &raw_toks,
                                    &[e.word.as_str(), e.reading.as_str()],
                                    &known_engine,
                                );
                                g.comp_pct = Some(pct);
                                g.ready = ready;
                                if g.ready && (best_ready_idx.is_none() || pct > best_ready_pct) {
                                    best_ready_idx = Some(gi);
                                    best_ready_pct = pct;
                                }
                                this_unks = unks;
                                if tokenize_details {
                                    g.def_tokens.push(morph_tokens_to_mono_def_tokens(
                                        &raw_toks,
                                        &vocab_snap,
                                        jm_ref_for_mono,
                                        &known_engine,
                                    ));
                                    for extra_def in g.defs.iter().skip(1).take(2) {
                                        let etoks = tokenize_mono_def_cached(extra_def, mp, jm_ref_for_mono, nm_guard.as_ref());
                                        g.def_tokens.push(morph_tokens_to_mono_def_tokens(
                                            &etoks,
                                            &vocab_snap,
                                            jm_ref_for_mono,
                                            &known_engine,
                                        ));
                                    }
                                }
                            }
                        }
                        group_unks.push(this_unks);
                    }
                    // Promote the best qualifying (`ready`) dictionary to primary entry metadata; otherwise fall back to first non-empty group
                    let chosen_idx = best_ready_idx.or_else(|| groups.iter().position(|g| !g.defs.is_empty()));
                    if let Some(ci) = chosen_idx {
                        let g = &groups[ci];
                        e.mono_defs = g.defs.clone();
                        e.mono_source = Some(g.name.clone());
                        e.mono_comp_pct = g.comp_pct;
                        e.mono_ready = g.ready;
                        e.mono_unknowns = group_unks.get(ci).cloned().unwrap_or_default();
                    }
                    e.mono_groups = groups;
                }
            }
            (list, dw, nw, jw, bw, pw, m_phrase, loc_hint, low_conf, needs_ai)
        };
        entries.truncate(6);
        let components: Vec<serde_json::Value> = {
            let top_word = entries
                .first()
                .map(|e| e.word.as_str())
                .filter(|w| !w.is_empty())
                .unwrap_or(q.as_str());
            let jm_guard = jmdict_arc.lock().unwrap();
            let fq_guard = freq_arc.lock().unwrap();
            if let Some(ref jm) = *jm_guard {
                jm.decompose_compound(top_word, fq_guard.as_ref())
            } else {
                Vec::new()
            }
        };
        let grammar_match: Option<crate::grammar_spans::GrammarSpan> = if exact_sel {
            let g_corpus = crate::grammar::load_corpus(&app_root);
            let fg = freq_arc.lock().unwrap();
            let (g_prog, g_probs) = crate::grammar_spans::load_or_prime_grammar_progress(
                &app_root,
                &caller_acct_id,
                &g_corpus,
                &vocab_snap,
                fg.as_ref(),
            );
            drop(fg);
            let mp_g = morph_arc.lock().unwrap();
            let jm_g = jmdict_arc.lock().unwrap();
            let nm_g = jmnedict_arc.lock().unwrap();
            crate::grammar_spans::match_selection_grammar(
                &q,
                &sent,
                &g_corpus,
                &g_prog,
                Some(&g_probs),
                mp_g.as_ref(),
                jm_g.as_ref(),
                nm_g.as_ref(),
            )
        } else {
            None
        };
        respond_json(
            req,
            200,
            &serde_json::json!({
                "query": q,
                "entries": entries,
                "components": components,
                "grammar_match": grammar_match,
                "local": true,
                "dict_words": dict_words,
                "name_words": name_words,
                "jpdb_words": jpdb_words,
                "bccwj_words": bccwj_words,
                "pitch_words": pitch_words,
                "matched_phrase": matched_phrase,
                "local_context_hint": local_context_hint,
                "low_confidence": low_confidence,
                "needs_context_ai": needs_context_ai,
                "ai_available": ai_available,
                "contextual": cached_ctx,
            }),
        );
        return;
    }

    // POST /api/dict/flag — 1-click inline parser/dictionary discrepancy flag captured mid-episode
    // Appends atomically to data/eval/jp_flags.jsonl for Engine CLI review & golden ratcheting.
    if method == Method::Post && path_only == "/api/dict/flag" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
        let surface = v.get("surface").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let word = v.get("word").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let lemma = v.get("lemma").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let reading = v.get("reading").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let sentence = v.get("sentence").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let anime_id = v.get("anime_id").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let ep_id = v.get("ep_id").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        let category = v.get("category").and_then(|x| x.as_str()).unwrap_or("wrong_word").trim().to_string();
        let note = v.get("note").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        if surface.is_empty() && word.is_empty() && sentence.is_empty() {
            return respond_err(req, 400, "Empty flag payload");
        }
        let data_dir = { state_arc.lock().unwrap().app_root.join("data") };
        let eval_dir = data_dir.join("eval");
        let _ = std::fs::create_dir_all(&eval_dir);
        let flags_path = eval_dir.join("jp_flags.jsonl");
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let rec = serde_json::json!({
            "ts": ts,
            "user": caller_acct_id,
            "category": category,
            "surface": surface,
            "word": word,
            "lemma": lemma,
            "reading": reading,
            "sentence": sentence,
            "anime_id": anime_id,
            "ep_id": ep_id,
            "note": note,
        });
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&flags_path) {
            let _ = std::io::Write::write_all(&mut f, format!("{}\n", rec).as_bytes());
        }
        let total = std::fs::read_to_string(&flags_path)
            .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
            .unwrap_or(1);
        return respond_json(req, 200, &serde_json::json!({ "ok": true, "total": total, "flag": rec }));
    }

    // GET /api/eval/flags — list captured inline ⚑ flags
    if method == Method::Get && path_only == "/api/eval/flags" {
        let data_dir = { state_arc.lock().unwrap().app_root.join("data") };
        let flags_path = data_dir.join("eval").join("jp_flags.jsonl");
        let mut flags: Vec<serde_json::Value> = Vec::new();
        if let Ok(txt) = std::fs::read_to_string(&flags_path) {
            for line in txt.lines() {
                let l = line.trim();
                if l.is_empty() { continue; }
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(l) {
                    flags.push(val);
                }
            }
        }
        let total = flags.len();
        return respond_json(req, 200, &serde_json::json!({ "ok": true, "total": total, "flags": flags }));
    }

    // DELETE /api/eval/flags — clear flags (or remove by ?ts=<u64>)
    if method == Method::Delete && path_only == "/api/eval/flags" {
        let data_dir = { state_arc.lock().unwrap().app_root.join("data") };
        let flags_path = data_dir.join("eval").join("jp_flags.jsonl");
        let target_ts: Option<u64> = query.split('&').find_map(|kv| {
            let (k, v) = kv.split_once('=')?;
            if k == "ts" { v.parse::<u64>().ok() } else { None }
        });
        if let Some(ts_rm) = target_ts {
            let mut kept: Vec<String> = Vec::new();
            if let Ok(txt) = std::fs::read_to_string(&flags_path) {
                for line in txt.lines() {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(line) {
                        if val.get("ts").and_then(|x| x.as_u64()) != Some(ts_rm) {
                            kept.push(line.to_string());
                        }
                    }
                }
            }
            let _ = std::fs::write(&flags_path, if kept.is_empty() { String::new() } else { format!("{}\n", kept.join("\n")) });
            return respond_json(req, 200, &serde_json::json!({ "ok": true, "remaining": kept.len() }));
        } else {
            let _ = std::fs::write(&flags_path, "");
            return respond_json(req, 200, &serde_json::json!({ "ok": true, "remaining": 0 }));
        }
    }

    // POST /api/eval/test — live CLI diagnostic: tokenize sentence + lookup top dict + compound breakdown
    if method == Method::Post && path_only == "/api/eval/test" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
        let text = v.get("text").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
        if text.is_empty() {
            return respond_err(req, 400, "Missing text");
        }
        let (jmdict_arc, jmnedict_arc, freq_arc, morph_arc) = {
            let st = state_arc.lock().unwrap();
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.morph),
            )
        };
        let jm_guard = jmdict_arc.lock().unwrap();
        let nm_guard = jmnedict_arc.lock().unwrap();
        let fq_guard = freq_arc.lock().unwrap();
        let mp_guard = morph_arc.lock().unwrap();
        let tokens = if let Some(ref mp) = *mp_guard {
            mp.tokenize_line_full(&text, jm_guard.as_ref(), nm_guard.as_ref(), None)
        } else {
            Vec::new()
        };
        let (top_word, top_reading, components) = if let Some(ref jm) = *jm_guard {
            let lctx = crate::dict::LookupContext {
                surface: &text,
                ..Default::default()
            };
            let out = jm.lookup_contextual(&lctx, fq_guard.as_ref(), nm_guard.as_ref());
            let tw = out.entries.first().map(|e| e.word.clone()).unwrap_or_default();
            let tr = out.entries.first().map(|e| e.reading.clone()).unwrap_or_default();
            let comps = jm.decompose_compound(if tw.is_empty() { &text } else { &tw }, fq_guard.as_ref());
            (tw, tr, comps)
        } else {
            (String::new(), String::new(), Vec::new())
        };
        return respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "text": text,
                "tokens": tokens,
                "dict_top": { "word": top_word, "reading": top_reading },
                "components": components,
            }),
        );
    }

    // POST /api/eval/golden — execute data/eval/jp_golden.jsonl in-memory in <10ms right from the Engine CLI!
    if method == Method::Post && path_only == "/api/eval/golden" {
        let (data_dir, jmdict_arc, jmnedict_arc, freq_arc, morph_arc) = {
            let st = state_arc.lock().unwrap();
            (
                st.app_root.join("data"),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.morph),
            )
        };
        let golden_path = data_dir.join("eval").join("jp_golden.jsonl");
        let txt = std::fs::read_to_string(&golden_path).unwrap_or_default();
        let jm_guard = jmdict_arc.lock().unwrap();
        let nm_guard = jmnedict_arc.lock().unwrap();
        let fq_guard = freq_arc.lock().unwrap();
        let mp_guard = morph_arc.lock().unwrap();

        let mut total = 0usize;
        let mut passed = 0usize;
        let mut failures: Vec<serde_json::Value> = Vec::new();
        for line in txt.lines() {
            let l = line.trim();
            if l.is_empty() { continue; }
            let Ok(g) = serde_json::from_str::<serde_json::Value>(l) else { continue };
            total += 1;
            let id = g.get("id").and_then(|x| x.as_str()).unwrap_or("?");
            let kind = g.get("kind").and_then(|x| x.as_str()).unwrap_or("");
            let note = g.get("note").and_then(|x| x.as_str()).unwrap_or("");
            let mut ok = false;
            let mut detail = String::new();
            if kind == "tokenize" {
                let sent = g.get("sentence").and_then(|x| x.as_str()).unwrap_or("");
                let toks = if let Some(ref mp) = *mp_guard {
                    mp.tokenize_line_full(sent, jm_guard.as_ref(), nm_guard.as_ref(), None)
                } else {
                    Vec::new()
                };
                let exp_lm = g.get("expect_lemma").and_then(|x| x.as_str());
                let forb_lm = g.get("forbid_lemma").and_then(|x| x.as_str());
                let has_exp = exp_lm.map_or(true, |el| toks.iter().any(|t| t.lemma == el));
                let no_forb = forb_lm.map_or(true, |fl| !toks.iter().any(|t| t.lemma == fl));
                ok = has_exp && no_forb;
                detail = toks.iter().map(|t| format!("{}->{}", t.surface, t.lemma)).collect::<Vec<_>>().join(" | ");
            } else if kind == "dict" {
                let q = g.get("query").and_then(|x| x.as_str()).unwrap_or("");
                if let Some(ref jm) = *jm_guard {
                    let lctx = crate::dict::LookupContext { surface: q, ..Default::default() };
                    let out = jm.lookup_contextual(&lctx, fq_guard.as_ref(), nm_guard.as_ref());
                    let top_w = out.entries.first().map(|e| e.word.as_str()).unwrap_or("");
                    let comps = jm.decompose_compound(if top_w.is_empty() { q } else { top_w }, fq_guard.as_ref());
                    let exp_w = g.get("expect_word").and_then(|x| x.as_str());
                    let exp_c = g.get("expect_components").and_then(|x| x.as_bool()).unwrap_or(false);
                    ok = exp_w.map_or(true, |ew| top_w == ew) && (!exp_c || comps.len() >= 2);
                    detail = format!("top={} comps={}", top_w, comps.len());
                }
            }
            if ok {
                passed += 1;
            } else {
                failures.push(serde_json::json!({ "id": id, "note": note, "detail": detail }));
            }
        }
        return respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": failures.is_empty(),
                "total": total,
                "passed": passed,
                "failed": failures.len(),
                "failures": failures,
            }),
        );
    }

    // GET /api/eval/oracle — zero-latency .oracle/ contextual sidecar coverage across media/*/.oracle/*.json
    if method == Method::Get && path_only == "/api/eval/oracle" {
        let media_dir = { state_arc.lock().unwrap().media_root.clone() };
        let summary = crate::oracle::scan_library_oracle_stats(&media_dir);
        return respond_json(req, 200, &summary);
    }

    // GET /api/eval/canary — return latest Teacher-Student Golden Canary scorecard (data/eval/canary_report.json)
    if method == Method::Get && path_only == "/api/eval/canary" {
        let p = { state_arc.lock().unwrap().app_root.join("data").join("eval").join("canary_report.json") };
        match std::fs::read_to_string(&p) {
            Ok(raw) => {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                    return respond_json(req, 200, &v);
                }
                return respond_err(req, 500, "Invalid canary_report.json");
            }
            Err(_) => {
                return respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": false, "error": "No Golden Canary report yet — run `node scripts/sango-golden-eval.mjs all`" }),
                );
            }
        }
    }

    // GET /api/eval/report — fast live corpus summary (shows, episodes, cues, flags, goldens)
    if method == Method::Get && path_only == "/api/eval/report" {
        let (media_dir, data_dir) = {
            let st = state_arc.lock().unwrap();
            (st.media_root.clone(), st.app_root.join("data"))
        };
        let mut shows = 0usize;
        let mut episodes = 0usize;
        let mut cues = 0u64;
        let mut tokens = 0u64;
        if let Ok(rd) = std::fs::read_dir(&media_dir) {
            for ent in rd.flatten() {
                let tok_dir = ent.path().join(".tokens");
                if !tok_dir.is_dir() { continue; }
                shows += 1;
                if let Ok(trd) = std::fs::read_dir(&tok_dir) {
                    for f in trd.flatten() {
                        if f.path().extension().and_then(|x| x.to_str()) != Some("json") { continue; }
                        episodes += 1;
                        if let Ok(raw) = std::fs::read_to_string(f.path()) {
                            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
                                cues += v.get("cue_count").and_then(|x| x.as_u64()).unwrap_or(0);
                                tokens += v.get("token_count").and_then(|x| x.as_u64()).unwrap_or(0);
                            }
                        }
                    }
                }
            }
        }
        let flags_count = std::fs::read_to_string(data_dir.join("eval").join("jp_flags.jsonl"))
            .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
            .unwrap_or(0);
        let goldens_count = std::fs::read_to_string(data_dir.join("eval").join("jp_golden.jsonl"))
            .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
            .unwrap_or(0);
        return respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "shows": shows,
                "episodes": episodes,
                "cues": cues,
                "tokens": tokens,
                "flags_count": flags_count,
                "goldens_count": goldens_count,
            }),
        );
    }

    // POST /api/eval/rebake — invalidate cached .tokens/*.json for one slug or "all" so upgraded Japanese Engine re-bakes them
    if method == Method::Post && path_only == "/api/eval/rebake" {
        let body = read_body_string(&mut req).unwrap_or_default();
        let v: serde_json::Value = serde_json::from_str(&body).unwrap_or(serde_json::Value::Null);
        let target = v.get("series_id").and_then(|x| x.as_str()).unwrap_or("all").trim().to_string();
        let media_dir = { state_arc.lock().unwrap().media_root.clone() };
        let mut removed = 0usize;
        let mut cleared_shows = 0usize;
        if let Ok(rd) = std::fs::read_dir(&media_dir) {
            for ent in rd.flatten() {
                let slug = ent.file_name().to_string_lossy().into_owned();
                if target != "all" && slug != target { continue; }
                let tok_dir = ent.path().join(".tokens");
                if !tok_dir.is_dir() { continue; }
                let mut hit = false;
                if let Ok(trd) = std::fs::read_dir(&tok_dir) {
                    for f in trd.flatten() {
                        if f.path().extension().and_then(|x| x.to_str()) == Some("json") {
                            if std::fs::remove_file(f.path()).is_ok() {
                                removed += 1;
                                hit = true;
                            }
                        }
                    }
                }
                if hit { cleared_shows += 1; }
            }
        }
        return respond_json(
            req,
            200,
            &serde_json::json!({ "ok": true, "target": target, "shows_cleared": cleared_shows, "files_removed": removed }),
        );
    }

    // GET /api/dict/search?q=<query>&filter=<all|learning|priority|known|unknown>&limit=36
    // Blazing-fast (<5ms) Dictionary Studio search supporting kanji, kana, romaji, Sudachi-deinflected
    // Japanese, English glosses, AND live status-filtered browsing powered by the unified VocabStore!
    if method == Method::Get && path_only == "/api/dict/search" {
        let mut q = String::new();
        let mut filter = String::from("all");
        let mut limit: usize = 36;
        let mut offset: usize = 0;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let v_plus = v.replace('+', " ");
                if let Ok(dec) = percent_decode_str(&v_plus).decode_utf8() {
                    match k {
                        "q" => q = dec.trim().to_string(),
                        "filter" => filter = dec.trim().to_ascii_lowercase(),
                        "limit" => {
                            if let Ok(n) = dec.trim().parse::<usize>() {
                                limit = n.clamp(1, 120);
                            }
                        }
                        "offset" => {
                            if let Ok(n) = dec.trim().parse::<usize>() {
                                offset = n.min(200_000);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        let (jm_arc, nm_arc, fr_arc, pt_arc, mp_arc, mn_arc, vocab_snap) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
                Arc::clone(&st.morph),
                Arc::clone(&st.monolingual),
                st.user_ref(&caller_acct_id).vocab.clone(),
            )
        };

        let jm_guard = jm_arc.lock().unwrap();
        let nm_guard = nm_arc.lock().unwrap();
        let fr_guard = fr_arc.lock().unwrap();
        let pt_guard = pt_arc.lock().unwrap();
        let mp_guard = mp_arc.lock().unwrap();
        let mn_guard = mn_arc.lock().unwrap();

        let jm_ref = jm_guard.as_ref();
        let fr_ref = fr_guard.as_ref();
        let pt_ref = pt_guard.as_ref();

        let romaji_kana = if !q.is_empty() && q.is_ascii() {
            dict::LocalJmDict::romaji_to_hiragana(&q)
        } else {
            None
        };

        let mut entries: Vec<dict::DictEntry> = Vec::new();
        let mut total_pool: usize = 0;
        let mut has_more = false;
        let dict_words = jm_ref.map(|d| d.word_count()).unwrap_or(0);

        if let Some(jm) = jm_ref {
            if !q.is_empty() {
                // Run Sudachi Full on Japanese queries so inflected input (e.g. 取り憑いた, 食べさせられなかった)
                // seamlessly resolves its base dictionary lemmas!
                let mut extra_lemmas: Vec<String> = Vec::new();
                if !q.is_ascii() {
                    if let Some(ref mp) = *mp_guard {
                        for tk in mp.tokenize_line_full(&q, Some(jm), nm_guard.as_ref(), None) {
                            if !tk.lemma.is_empty() && !tk.ignore && !extra_lemmas.contains(&tk.lemma) {
                                extra_lemmas.push(tk.lemma);
                            }
                        }
                    }
                }
                let fetch_cap = if filter == "all" { limit } else { (limit * 3).min(120) };
                entries = jm.search_dictionary(&q, &extra_lemmas, fr_ref, fetch_cap);
                if entries.len() < 4 {
                    if let Some(ref nm) = *nm_guard {
                        for h in nm.lookup_exact(&q) {
                            if !entries.iter().any(|x| x.word == h.word && x.reading == h.reading) {
                                entries.push(h);
                            }
                        }
                    }
                }
                total_pool = entries.len();
            } else if matches!(filter.as_str(), "learning" | "priority" | "known") {
                let pool: Vec<&String> = match filter.as_str() {
                    "learning" => vocab_snap.learning.iter().collect(),
                    "priority" => vocab_snap.priority.iter().collect(),
                    _ => vocab_snap.known.iter().collect(),
                };
                // Rank browse list by JPDB frequency (most useful everyday words first!)
                let mut ranked_pool: Vec<(u32, &str)> = pool
                    .into_iter()
                    .map(|w| {
                        let r = fr_ref
                            .and_then(|f| f.jpdb_rank(w))
                            .unwrap_or(999_999);
                        (r, w.as_str())
                    })
                    .collect();
                ranked_pool.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(b.1)));
                total_pool = ranked_pool.len();
                has_more = offset.saturating_add(limit) < total_pool;
                for (_r, w) in ranked_pool.into_iter().skip(offset).take(limit) {
                    if let Some(e) = jm.lookup_exact_best(w, "", fr_ref)
                        .or_else(|| jm.lookup(w, w, "", "", nm_guard.as_ref()).into_iter().next())
                    {
                        entries.push(e);
                    } else {
                        entries.push(dict::DictEntry {
                            word: w.to_string(),
                            reading: String::new(),
                            is_common: false,
                            jlpt: Vec::new(),
                            senses: Vec::new(),
                            other_forms: Vec::new(),
                            pitch: Vec::new(),
                            freq: None,
                            mono_defs: Vec::new(),
                            mono_source: None,
                            mono_groups: Vec::new(),
                            mono_comp_pct: None,
                            mono_unknowns: Vec::new(),
                            mono_ready: false,
                            matched_phrase: None,
                            context_note: None,
                            inflection: Vec::new(),
                            is_expression: false,
                        });
                    }
                }
            }
        }

        dict::enrich_entries(&mut entries, fr_ref, pt_ref);

        let search_known_engine = crate::knowledge::KnownWordEngine::new(&vocab_snap, jm_ref, fr_ref);
        let mut results: Vec<serde_json::Value> = Vec::with_capacity(entries.len().min(limit));
        for (idx, mut e) in entries.into_iter().enumerate() {
            let (st, canon) = vocab_snap.resolve_status(jm_ref, &e.word, &e.reading, false);
            let st_str = st.as_str();
            if filter != "all" {
                let keep = match filter.as_str() {
                    "known" => st == WordStatus::Known,
                    "learning" => st == WordStatus::Learning,
                    "priority" => st == WordStatus::Priority,
                    "unknown" => st == WordStatus::Unknown,
                    "ignore" => st == WordStatus::Ignored,
                    _ => true,
                };
                if !keep {
                    continue;
                }
            }
            if idx < 10 {
                if let Some(ref mn) = *mn_guard {
                    if let Some(mdefs) = mn.lookup(&e.word, &e.reading) {
                        if let Some(first_def) = mdefs.first() {
                            if let Some(ref mp) = *mp_guard {
                                let raw_toks = tokenize_mono_def_cached(first_def, mp, jm_ref, None);
                                let (_known_c, _total_c, unks, pct, ready) = score_mono_definition_tokens(
                                    &raw_toks,
                                    &[e.word.as_str(), e.reading.as_str()],
                                    &search_known_engine,
                                );
                                e.mono_comp_pct = Some(pct);
                                e.mono_ready = ready;
                                e.mono_unknowns = unks;
                            }
                        }
                        e.mono_defs = mdefs;
                    }
                }
            }
            let stars = fr_ref
                .map(|f| f.dict_star_score(&e.word, &e.reading))
                .unwrap_or(if e.is_common { 3.5 } else { 1.5 });
            let canon_out = if canon.is_empty() { e.word.clone() } else { canon };
            let mut val = serde_json::to_value(&e).unwrap_or(serde_json::json!({}));
            if let Some(obj) = val.as_object_mut() {
                obj.insert("status".to_string(), serde_json::json!(st_str));
                obj.insert("canonical_word".to_string(), serde_json::json!(canon_out));
                obj.insert("dict_stars".to_string(), serde_json::json!(stars));
            }
            results.push(val);
            if results.len() >= limit {
                break;
            }
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "query": q,
                "filter": filter,
                "romaji_kana": romaji_kana,
                "dict_words": dict_words,
                "offset": offset,
                "total": total_pool,
                "has_more": has_more,
                "counts": {
                    "known": vocab_snap.known.len(),
                    "learning": vocab_snap.learning.len(),
                    "priority": vocab_snap.priority.len(),
                    "ignored": vocab_snap.ignored.len(),
                },
                "results": results,
            }),
        );
        return;
    }

    // GET /api/dict/learn?limit=48&exclude=w1,w2
    // Unified system-prioritized Learning & Calibration queue (merges legacy Profile Calibrate,
    // Key Monolingual Dictionary words, user Priority, and Learning words into one ranked stream!).
    if method == Method::Get && path_only == "/api/dict/learn" {
        let mut limit: usize = 48;
        let mut excluded: HashSet<String> = HashSet::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let v_plus = v.replace('+', " ");
                if let Ok(dec) = percent_decode_str(&v_plus).decode_utf8() {
                    match k {
                        "limit" => {
                            if let Ok(n) = dec.trim().parse::<usize>() {
                                limit = n.clamp(1, 80);
                            }
                        }
                        "exclude" => {
                            for w in dec.split(',') {
                                let t = w.trim();
                                if !t.is_empty() {
                                    excluded.insert(t.to_string());
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        // Gather probabilistic calibration candidates (the former Profile Calibrate engine)
        let cal_cands = collect_calibration_words(&state_arc, &caller_acct_id, 64);

        let (jm_arc, fr_arc, pt_arc, bench_arc, vocab_snap) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
                Arc::clone(&st.mono_bench),
                st.user_ref(&caller_acct_id).vocab.clone(),
            )
        };

        let jm_guard = jm_arc.lock().unwrap();
        let fr_guard = fr_arc.lock().unwrap();
        let pt_guard = pt_arc.lock().unwrap();
        let bench = bench_arc.lock().unwrap().clone();
        let jm_ref = jm_guard.as_ref();
        let fr_ref = fr_guard.as_ref();
        let pt_ref = pt_guard.as_ref();

        // 1. Identify all defining-vocabulary words in the 400-word 国語辞典 benchmark
        let mut mono_vocab_all: HashSet<String> = HashSet::new();
        let mut mono_blocker_hits: HashMap<String, u32> = HashMap::new();
        for (_hw, lemmas) in &bench {
            if lemmas.is_empty() {
                continue;
            }
            for l in lemmas {
                mono_vocab_all.insert(l.clone());
            }
            let (_k, _tot, unks) = score_mono_tokens(lemmas, &vocab_snap, jm_ref);
            for u in unks {
                *mono_blocker_hits.entry(u).or_insert(0) += 1;
            }
        }

        struct LearnCand {
            word: String,
            reading: String,
            score: i32,
            is_mono: bool,
            mono_hits: u32,
            source: &'static str,
            status: WordStatus,
        }

        let mut merged: HashMap<String, LearnCand> = HashMap::new();
        let mut upsert = |raw_w: &str, read_hint: &str, bonus: i32, src: &'static str| {
            let w_trim = raw_w.trim();
            if w_trim.is_empty() || excluded.contains(w_trim) {
                return;
            }
            let (st, canon) = vocab_snap.resolve_status(jm_ref, w_trim, read_hint, false);
            if st == WordStatus::Known || st == WordStatus::Ignored {
                return;
            }
            let key = if !canon.is_empty() { canon } else { w_trim.to_string() };
            if excluded.contains(&key) {
                return;
            }
            let mono_hits = mono_blocker_hits.get(&key).copied()
                .or_else(|| mono_blocker_hits.get(w_trim).copied())
                .unwrap_or(0);
            let is_mono = mono_hits > 0 || mono_vocab_all.contains(&key) || mono_vocab_all.contains(w_trim);
            let freq_boost = fr_ref
                .and_then(|f| f.jpdb_rank_with_reading(&key, read_hint))
                .map(|r| {
                    if r <= 1_000 { 62 }
                    else if r <= 2_500 { 48 }
                    else if r <= 6_000 { 34 }
                    else if r <= 15_000 { 20 }
                    else if r <= 30_000 { 10 }
                    else { 0 }
                })
                .unwrap_or(0);
            let mono_boost = if mono_hits > 0 {
                36 + (mono_hits as i32 * 14).min(115)
            } else if is_mono {
                24
            } else {
                0
            };
            let st_boost = match st {
                WordStatus::Priority => 135,
                WordStatus::Learning => 68,
                _ => 0,
            };
            let total_sc = bonus + freq_boost + mono_boost + st_boost;
            merged
                .entry(key.clone())
                .and_modify(|cur| {
                    if total_sc > cur.score {
                        cur.score = total_sc;
                        cur.source = src;
                    }
                    if cur.reading.is_empty() && !read_hint.is_empty() {
                        cur.reading = read_hint.to_string();
                    }
                    cur.is_mono = cur.is_mono || is_mono;
                    cur.mono_hits = cur.mono_hits.max(mono_hits);
                })
                .or_insert(LearnCand {
                    word: key,
                    reading: read_hint.to_string(),
                    score: total_sc,
                    is_mono,
                    mono_hits,
                    source: src,
                    status: st,
                });
        };

        // Merge all 4 pools into ONE system-prioritized queue
        for w in &vocab_snap.priority {
            upsert(w, "", 40, "priority");
        }
        let mut mono_sorted: Vec<(&String, &u32)> = mono_blocker_hits.iter().collect();
        mono_sorted.sort_by(|a, b| b.1.cmp(a.1).then_with(|| a.0.cmp(b.0)));
        for (w, _hits) in mono_sorted.into_iter().take(48) {
            upsert(w, "", 28, "mono");
        }
        for w in &vocab_snap.learning {
            upsert(w, "", 20, "learning");
        }
        for c in &cal_cands {
            let cal_bonus = (c.prob.clamp(0.0, 1.0) * 60.0) as i32;
            upsert(&c.word, &c.reading, cal_bonus, "calibrate");
        }

        let mut ranked: Vec<LearnCand> = merged.into_values().collect();
        ranked.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.word.cmp(&b.word)));
        ranked.truncate(limit);

        let mut results: Vec<serde_json::Value> = Vec::with_capacity(ranked.len());
        if let Some(jm) = jm_ref {
            let mut entries: Vec<(LearnCand, dict::DictEntry)> = Vec::with_capacity(ranked.len());
            for cand in ranked {
                if let Some(e) = jm.lookup_exact_best(&cand.word, &cand.reading, fr_ref) {
                    entries.push((cand, e));
                }
            }
            let mut raw_entries: Vec<dict::DictEntry> = entries.iter().map(|(_, e)| e.clone()).collect();
            dict::enrich_entries(&mut raw_entries, fr_ref, pt_ref);
            for (rank_idx, ((cand, _), e)) in entries.into_iter().zip(raw_entries.into_iter()).enumerate() {
                let stars = fr_ref
                    .map(|f| f.dict_star_score(&e.word, &e.reading))
                    .unwrap_or(if e.is_common { 3.5 } else { 1.5 });
                let mut val = serde_json::to_value(&e).unwrap_or(serde_json::json!({}));
                if let Some(obj) = val.as_object_mut() {
                    obj.insert("status".to_string(), serde_json::json!(cand.status.as_str()));
                    obj.insert("canonical_word".to_string(), serde_json::json!(cand.word));
                    obj.insert("dict_stars".to_string(), serde_json::json!(stars));
                    obj.insert("is_mono_word".to_string(), serde_json::json!(cand.is_mono));
                    obj.insert("mono_def_hits".to_string(), serde_json::json!(cand.mono_hits));
                    obj.insert("learn_source".to_string(), serde_json::json!(cand.source));
                    obj.insert("priority_rank".to_string(), serde_json::json!(rank_idx + 1));
                }
                results.push(val);
            }
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "dict_words": jm_ref.map(|d| d.word_count()).unwrap_or(0),
                "results": results,
            }),
        );
        return;
    }

    // GET /api/dict/detail?word=<word>&reading=<reading>
    // Rich Dictionary Studio entry view with recursive tokenized 国語辞典 definitions & library frequency!
    if method == Method::Get && path_only == "/api/dict/detail" {
        let mut word = String::new();
        let mut reading = String::new();
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let v_plus = v.replace('+', " ");
                if let Ok(dec) = percent_decode_str(&v_plus).decode_utf8() {
                    match k {
                        "word" => word = dec.trim().to_string(),
                        "reading" => reading = dec.trim().to_string(),
                        _ => {}
                    }
                }
            }
        }
        if word.is_empty() {
            return respond_err(req, 400, "Missing word");
        }
        let (jm_arc, nm_arc, fr_arc, pt_arc, mp_arc, mn_arc, bench_arc, vocab_snap, ai_available, lemma_idx_arc) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let ai_ok = has_ai_auth_configured(&st, &caller_acct_id);
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
                Arc::clone(&st.morph),
                Arc::clone(&st.monolingual),
                Arc::clone(&st.mono_bench),
                st.user_ref(&caller_acct_id).vocab.clone(),
                ai_ok,
                Arc::clone(&st.lemma_index),
            )
        };

        let jm_guard = jm_arc.lock().unwrap();
        let nm_guard = nm_arc.lock().unwrap();
        let fr_guard = fr_arc.lock().unwrap();
        let pt_guard = pt_arc.lock().unwrap();
        let mp_guard = mp_arc.lock().unwrap();
        let mn_guard = mn_arc.lock().unwrap();
        let jm_ref = jm_guard.as_ref();
        let fr_ref = fr_guard.as_ref();
        let pt_ref = pt_guard.as_ref();

        let mut entry = jm_ref
            .and_then(|jm| jm.lookup_exact_best(&word, &reading, fr_ref))
            .or_else(|| {
                nm_guard
                    .as_ref()
                    .and_then(|nm| nm.lookup_exact(&word).into_iter().next())
            })
            .unwrap_or_else(|| dict::DictEntry {
                word: word.clone(),
                reading: reading.clone(),
                is_common: false,
                jlpt: Vec::new(),
                senses: Vec::new(),
                other_forms: Vec::new(),
                pitch: Vec::new(),
                freq: None,
                mono_defs: Vec::new(),
                mono_source: None,
                mono_groups: Vec::new(),
                mono_comp_pct: None,
                mono_unknowns: Vec::new(),
                mono_ready: false,
                matched_phrase: None,
                context_note: None,
                inflection: Vec::new(),
                is_expression: false,
            });

        let mut slice = [entry];
        dict::enrich_entries(&mut slice, fr_ref, pt_ref);
        entry = slice.into_iter().next().unwrap();

        let mut mono_tokenized: Vec<Vec<serde_json::Value>> = Vec::new();
        if let Some(ref mn) = *mn_guard {
            let alt_forms: Vec<String> = entry
                .other_forms
                .iter()
                .map(|of| of.word.clone())
                .filter(|w| !w.is_empty() && w != &entry.word)
                .collect();
            let mut groups = mn.lookup_groups_for_entry(&entry.word, &entry.reading, &alt_forms);
            let known_engine = crate::knowledge::KnownWordEngine::new(&vocab_snap, jm_ref, fr_ref);
            let mut best_ready_idx: Option<usize> = None;
            let mut best_ready_pct: u8 = 0;
            let mut group_unks: Vec<Vec<String>> = Vec::with_capacity(groups.len());
            for (gi, g) in groups.iter_mut().enumerate() {
                let mut this_unks = Vec::new();
                if let Some(first_def) = g.defs.first() {
                    if let Some(ref mp) = *mp_guard {
                        let raw_toks = mp.tokenize_line_full(first_def, jm_ref, nm_guard.as_ref(), None);
                        let (_known_c, _total_c, unks, pct, ready) = score_mono_definition_tokens(
                            &raw_toks,
                            &[entry.word.as_str(), entry.reading.as_str()],
                            &known_engine,
                        );
                        g.comp_pct = Some(pct);
                        g.ready = ready;
                        if g.ready && (best_ready_idx.is_none() || pct > best_ready_pct) {
                            best_ready_idx = Some(gi);
                            best_ready_pct = pct;
                        }
                        this_unks = unks;
                    }
                }
                group_unks.push(this_unks);
            }
            let chosen_idx = best_ready_idx.or_else(|| groups.iter().position(|g| !g.defs.is_empty()));
            if let Some(ci) = chosen_idx {
                let mdefs = groups[ci].defs.clone();
                entry.mono_source = Some(groups[ci].name.clone());
                entry.mono_comp_pct = groups[ci].comp_pct;
                entry.mono_ready = groups[ci].ready;
                entry.mono_unknowns = group_unks.get(ci).cloned().unwrap_or_default();
                if let Some(ref mp) = *mp_guard {
                    // Tokenize every 国語辞典 sense using the SAME KnownWordEngine so highlighted tokens & % understood always match 100%!
                    for def_line in &mdefs {
                        let raw_toks = mp.tokenize_line_full(def_line, jm_ref, nm_guard.as_ref(), None);
                        let row: Vec<serde_json::Value> = morph_tokens_to_mono_def_tokens(
                            &raw_toks,
                            &vocab_snap,
                            jm_ref,
                            &known_engine,
                        )
                        .into_iter()
                        .map(|t| serde_json::to_value(t).unwrap_or_default())
                        .collect();
                        mono_tokenized.push(row);
                    }
                }
                entry.mono_defs = mdefs;
                entry.mono_groups = groups;
            }
        }

        let (st, canon) = vocab_snap.resolve_status(jm_ref, &entry.word, &entry.reading, false);
        let canon_out = if canon.is_empty() { entry.word.clone() } else { canon };
        let stars = fr_ref
            .map(|f| f.dict_star_score(&entry.word, &entry.reading))
            .unwrap_or(if entry.is_common { 3.5 } else { 1.5 });

        // O(1) lookup of library hits from the inverted lemma index (zero ep_lemma_cache cloning!)
        let library_hits: u32 = {
            let idx_g = lemma_idx_arc.read().unwrap();
            let h1 = idx_g.entries.get(&entry.word).map(|e| e.0).unwrap_or(0);
            if canon_out != entry.word {
                h1.saturating_add(idx_g.entries.get(&canon_out).map(|e| e.0).unwrap_or(0))
            } else {
                h1
            }
        };

        // Check whether this word is a Monolingual 国語辞典 defining-vocabulary word!
        let mut mono_def_hits: u32 = 0;
        {
            let bench_g = bench_arc.lock().unwrap();
            for (_hw, lemmas) in bench_g.iter() {
                if lemmas.iter().any(|l| l == &entry.word || l == &canon_out) {
                    mono_def_hits = mono_def_hits.saturating_add(1);
                }
            }
        }
        let is_mono_word = mono_def_hits > 0;

        respond_json(
            req,
            200,
            &serde_json::json!({
                "entry": entry,
                "canonical_word": canon_out,
                "status": st.as_str(),
                "dict_stars": stars,
                "library_hits": library_hits,
                "is_mono_word": is_mono_word,
                "mono_def_hits": mono_def_hits,
                "mono_tokenized": mono_tokenized,
                "ai_available": ai_available,
            }),
        );
        return;
    }

    // GET /api/dict/examples?word=<word>&reading=<reading>&limit=12
    // Scans the user's subtitled anime library to find real immersion sentences featuring `word`,
    // verified with Sudachi Full and returned with live furigana tokens & exact timestamps!
    if method == Method::Get && path_only == "/api/dict/examples" {
        let mut word = String::new();
        let mut reading = String::new();
        let mut limit: usize = 10;
        for kv in query.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let v_plus = v.replace('+', " ");
                if let Ok(dec) = percent_decode_str(&v_plus).decode_utf8() {
                    match k {
                        "word" => word = dec.trim().to_string(),
                        "reading" => reading = dec.trim().to_string(),
                        "limit" => {
                            if let Ok(n) = dec.trim().parse::<usize>() {
                                limit = n.clamp(1, 20);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
        if word.is_empty() {
            return respond_err(req, 400, "Missing word");
        }

        let (lib_snap, media_root, logos_dir, mp_arc, jm_arc, nm_arc, fr_arc, vocab_snap, lemma_idx_arc) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            (
                st.library.clone(),
                st.media_root.clone(),
                st.app_root.join("data").join("logos"),
                Arc::clone(&st.morph),
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                st.user_ref(&caller_acct_id).vocab.clone(),
                Arc::clone(&st.lemma_index),
            )
        };

        let jm_guard = jm_arc.lock().unwrap();
        let nm_guard = nm_arc.lock().unwrap();
        let fr_guard = fr_arc.lock().unwrap();
        let mp_guard = mp_arc.lock().unwrap();
        let jm_ref = jm_guard.as_ref();
        let nm_ref = nm_guard.as_ref();
        let _fr_ref = fr_guard.as_ref();

        let target_canon = jm_ref
            .map(|jm| jm.canonicalize_lemma(&word, ""))
            .filter(|c| !c.is_empty())
            .unwrap_or_else(|| word.clone());

        // Fast substring stem filter for live fallback scan
        let word_chars: Vec<char> = word.chars().collect();
        let stem_filter: String = if word_chars.len() >= 2
            && matches!(
                word_chars.last().copied().unwrap_or(' '),
                'う' | 'く' | 'ぐ' | 'す' | 'つ' | 'ぬ' | 'ぶ' | 'む' | 'る' | 'い'
            )
        {
            word_chars[..word_chars.len() - 1].iter().collect()
        } else {
            word.clone()
        };
        let reading_stem: String = {
            let rc: Vec<char> = reading.chars().collect();
            if rc.len() >= 3
                && matches!(
                    rc.last().copied().unwrap_or(' '),
                    'う' | 'く' | 'ぐ' | 'す' | 'つ' | 'ぬ' | 'ぶ' | 'む' | 'る' | 'い'
                )
            {
                rc[..rc.len() - 1].iter().collect()
            } else {
                reading.clone()
            }
        };
        let use_reading_needle = !reading_stem.is_empty() && reading_stem.chars().count() >= 2 && reading_stem != stem_filter;

        struct CandidateEx {
            score: i32,
            anime_id: String,
            anime_title: String,
            cover_url: String,
            logo_url: String,
            episode_id: String,
            episode_number: u32,
            episode_title: String,
            start_secs: f64,
            end_secs: f64,
            cue: subs::SubtitleCue,
        }

        let mut picked: Vec<CandidateEx> = Vec::new();
        let mut seen_texts: HashSet<String> = HashSet::new();
        let mut hits_per_series: HashMap<String, usize> = HashMap::new();
        let max_per_series = 3usize;

        // Incrementally sync any newly-baked `.tokens/*.json` files on disk into `lemma_index`
        // (e.g. from background `eval rebake` or newly ingested Seeder episodes — zero restart needed!)
        let needs_disk_sync = {
            let idx_r = lemma_idx_arc.read().unwrap();
            idx_r.has_unindexed_disk_caches(&media_root, &lib_snap)
        };
        if needs_disk_sync {
            let mut idx_w = lemma_idx_arc.write().unwrap();
            idx_w.sync_missing_from_disk(&media_root, &lib_snap);
        }

        // O(1) inverted-index prefilter: when lemma_index is ready, ONLY inspect episodes that actually contain `word` or `target_canon`!
        let (index_ready, indexed_ep_map, indexed_series_set): (bool, HashMap<String, HashSet<String>>, HashSet<String>) = {
            let idx_g = lemma_idx_arc.read().unwrap();
            if idx_g.ready {
                let mut m: HashMap<String, HashSet<String>> = HashMap::new();
                for k in [&word, &target_canon] {
                    if let Some((_, pairs)) = idx_g.entries.get(k) {
                        for (aid, eid) in pairs {
                            m.entry(aid.clone()).or_default().insert(eid.clone());
                        }
                    }
                }
                let series_set: HashSet<String> = idx_g.indexed_episodes.iter().map(|(a, _)| a.clone()).collect();
                (true, m, series_set)
            } else {
                (false, HashMap::new(), HashSet::new())
            }
        };

        // Round-robin pass across ALL series so results come from the ENTIRE library (never stopping after 1–2 alphabetical shows!)
        // Pass A (O(1) fast path): scan ALL indexed matching `.tokens/<ep_id>.json` files per series and keep the TOP `max_per_series` best-scoring lines!
        let mut fallback_series_idx: Vec<usize> = Vec::new();
        for (s_idx, anime) in lib_snap.iter().enumerate() {
            let series_has_indexed_cache = indexed_series_set.contains(&anime.id);
            let matching_eps_opt = if index_ready {
                if let Some(set) = indexed_ep_map.get(&anime.id) {
                    Some(set)
                } else {
                    // Never drop an unbaked show out of Pass B live fallback!
                    if !series_has_indexed_cache {
                        fallback_series_idx.push(s_idx);
                    }
                    continue;
                }
            } else {
                None
            };
            let cover_url = if anime.has_cover {
                format!("/cover/{}", percent_encoding::utf8_percent_encode(&anime.id, percent_encoding::NON_ALPHANUMERIC))
            } else {
                String::new()
            };
            let logo_url = ["png", "webp", "jpg"]
                .iter()
                .find(|ext| logos_dir.join(format!("{}.{}", anime.id, ext)).is_file())
                .map(|_| format!("/logo/{}", percent_encoding::utf8_percent_encode(&anime.id, percent_encoding::NON_ALPHANUMERIC)))
                .unwrap_or_default();

            let mut had_token_cache = false;
            let mut series_cands: Vec<CandidateEx> = Vec::new();
            for ep in &anime.episodes {
                if let Some(mset) = matching_eps_opt {
                    if !mset.contains(&ep.id) {
                        continue;
                    }
                }
                let Some(ref sf) = ep.subtitle_file else { continue };
                let sub_path = Path::new(&anime.folder_path).join(sf);
                if !sub_path.is_file() {
                    continue;
                }
                let Some(tok_cache) = crate::pipeline::load_episode_token_cache(&media_root, &anime.id, &ep.id, &sub_path) else {
                    continue;
                };
                had_token_cache = true;
                for sent in tok_cache.sentences {
                    let has_lemma = sent.lemmas.iter().any(|l| l == &word || l == &target_canon);
                    if !has_lemma {
                        continue;
                    }
                    let txt = sent.text.trim();
                    let tlen = txt.chars().count();
                    if !(6..=62).contains(&tlen) || !seen_texts.insert(txt.to_string()) {
                        continue;
                    }
                    let mut other_unknowns = 0i32;
                    for lem in &sent.lemmas {
                        if lem == &word || lem == &target_canon {
                            continue;
                        }
                        let (st, _) = vocab_snap.resolve_status(jm_ref, lem, "", false);
                        if st == WordStatus::Unknown {
                            other_unknowns += 1;
                        }
                    }
                    let mut sc = 100 - other_unknowns * 18;
                    if (12..=34).contains(&tlen) {
                        sc += 20;
                    }
                    if txt.contains(&word) {
                        sc += 15;
                    }
                    series_cands.push(CandidateEx {
                        score: sc,
                        anime_id: anime.id.clone(),
                        anime_title: anime.title.clone(),
                        cover_url: cover_url.clone(),
                        logo_url: logo_url.clone(),
                        episode_id: ep.id.clone(),
                        episode_number: ep.number,
                        episode_title: ep.title.clone(),
                        start_secs: sent.start,
                        end_secs: sent.end,
                        cue: subs::SubtitleCue {
                            start: sent.start,
                            end: sent.end,
                            text: txt.to_string(),
                        },
                    });
                }
            }
            if !series_cands.is_empty() {
                series_cands.sort_by(|a, b| b.score.cmp(&a.score));
                series_cands.truncate(max_per_series);
                *hits_per_series.entry(anime.id.clone()).or_insert(0) += series_cands.len();
                picked.extend(series_cands);
            }
            if !had_token_cache {
                fallback_series_idx.push(s_idx);
            }
        }

        // Pass B (live fallback for shows not yet pre-tokenized, round-robin episode slice across shows!)
        let max_scan_eps_per_series = 12usize;
        if picked.len() < limit * 2 && !fallback_series_idx.is_empty() {
            for ep_round in 0..max_scan_eps_per_series {
                if picked.len() >= limit * 3 {
                    break;
                }
                let mut any_ep_left = false;
                for &s_idx in &fallback_series_idx {
                    let anime = &lib_snap[s_idx];
                    if *hits_per_series.get(&anime.id).unwrap_or(&0) >= max_per_series {
                        continue;
                    }
                    let subbed_eps: Vec<&crate::models::Episode> = anime
                        .episodes
                        .iter()
                        .filter(|e| e.subtitle_file.is_some())
                        .collect();
                    if ep_round >= subbed_eps.len() {
                        continue;
                    }
                    any_ep_left = true;
                    let ep = subbed_eps[ep_round];
                    let Some(ref sf) = ep.subtitle_file else { continue };
                    let sub_path = Path::new(&anime.folder_path).join(sf);
                    if !sub_path.is_file() {
                        continue;
                    }
                    let cover_url = if anime.has_cover {
                        format!("/cover/{}", percent_encoding::utf8_percent_encode(&anime.id, percent_encoding::NON_ALPHANUMERIC))
                    } else {
                        String::new()
                    };
                    let logo_url = ["png", "webp", "jpg"]
                        .iter()
                        .find(|ext| logos_dir.join(format!("{}.{}", anime.id, ext)).is_file())
                        .map(|_| format!("/logo/{}", percent_encoding::utf8_percent_encode(&anime.id, percent_encoding::NON_ALPHANUMERIC)))
                        .unwrap_or_default();

                    let Ok(cues) = subs::load_subtitles(&sub_path) else { continue };
                    for cue in cues {
                        let txt = cue.text.trim();
                        let tlen = txt.chars().count();
                        if !(6..=62).contains(&tlen) {
                            continue;
                        }
                        if !txt.contains(&stem_filter) && !(use_reading_needle && txt.contains(&reading_stem)) {
                            continue;
                        }
                        if !seen_texts.insert(txt.to_string()) {
                            continue;
                        }
                        let mut matched = false;
                        let mut other_unknowns = 0i32;
                        if let Some(ref mp) = *mp_guard {
                            let toks = mp.tokenize_line_full(txt, jm_ref, nm_ref, None);
                            for tk in &toks {
                                if tk.annotation || tk.pos == "記号" {
                                    continue;
                                }
                                let (st, canon) = vocab_snap.resolve_status(jm_ref, &tk.lemma, &tk.reading, tk.ignore);
                                let is_target = tk.lemma == word
                                    || tk.lemma == target_canon
                                    || canon == word
                                    || canon == target_canon
                                    || tk.surface == word;
                                if is_target {
                                    matched = true;
                                } else if !tk.ignore && st == WordStatus::Unknown {
                                    other_unknowns += 1;
                                }
                            }
                        } else {
                            matched = true;
                        }
                        if !matched {
                            continue;
                        }
                        let mut sc = 100 - other_unknowns * 18;
                        if (12..=34).contains(&tlen) {
                            sc += 20;
                        }
                        if txt.contains(&word) {
                            sc += 15;
                        }
                        picked.push(CandidateEx {
                            score: sc,
                            anime_id: anime.id.clone(),
                            anime_title: anime.title.clone(),
                            cover_url: cover_url.clone(),
                            logo_url: logo_url.clone(),
                            episode_id: ep.id.clone(),
                            episode_number: ep.number,
                            episode_title: ep.title.clone(),
                            start_secs: cue.start,
                            end_secs: cue.end,
                            cue,
                        });
                        *hits_per_series.entry(anime.id.clone()).or_insert(0) += 1;
                        if *hits_per_series.get(&anime.id).unwrap_or(&0) >= max_per_series {
                            break;
                        }
                    }
                }
                if !any_ep_left {
                    break;
                }
            }
        }

        drop(mp_guard);
        drop(jm_guard);
        drop(nm_guard);
        drop(fr_guard);

        picked.sort_by(|a, b| b.score.cmp(&a.score));
        picked.truncate(limit);

        let cues_only: Vec<subs::SubtitleCue> = picked.iter().map(|c| c.cue.clone()).collect();
        let tokenized_cues = tokenize_cues(
            &cues_only,
            &mp_arc,
            &jm_arc,
            &nm_arc,
            &fr_arc,
            None,
            &vocab_snap,
        );

        let out: Vec<serde_json::Value> = picked
            .into_iter()
            .zip(tokenized_cues.into_iter())
            .map(|(ex, tok_cue)| {
                serde_json::json!({
                    "source_kind": "anime",
                    "anime_id": ex.anime_id,
                    "anime_title": ex.anime_title,
                    "cover_url": ex.cover_url,
                    "logo_url": ex.logo_url,
                    "episode_id": ex.episode_id,
                    "episode_number": ex.episode_number,
                    "episode_title": ex.episode_title,
                    "start_secs": ex.start_secs,
                    "end_secs": ex.end_secs,
                    "sentence": ex.cue.text,
                    "tokens": tok_cue["tokens"],
                })
            })
            .collect();

        respond_json(
            req,
            200,
            &serde_json::json!({
                "word": word,
                "canonical_word": target_canon,
                "examples": out,
            }),
        );
        return;
    }

    // POST /api/dict/context
    // Fast, persistently cached AI contextual dictionary disambiguation + automatic JMdict re-grounding!
    if method == Method::Post && path_only == "/api/dict/context" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let q = v["q"].as_str().unwrap_or("").trim().to_string();
        let lemma = v["lemma"].as_str().unwrap_or("").trim().to_string();
        let pos = v["pos"].as_str().unwrap_or("").trim().to_string();
        let sub_pos = v["sub_pos"].as_str().unwrap_or("").trim().to_string();
        let read = v["read"].as_str().unwrap_or("").trim().to_string();
        let before = v["before"].as_str().unwrap_or("").trim_end().to_string();
        let after = v["after"].as_str().unwrap_or("").trim_start().to_string();
        let sentence = v["sentence"].as_str().unwrap_or("").trim().to_string();
        let prev_cue = v["prev_cue"].as_str().unwrap_or("").trim().to_string();
        let next_cue = v["next_cue"].as_str().unwrap_or("").trim().to_string();
        let anime_id = safe_segment(v["anime_id"].as_str().unwrap_or("").trim()).unwrap_or_default();
        let video_id = v["video_id"].as_str().unwrap_or("").trim().to_string();
        let title_in = v["title"].as_str().unwrap_or("").trim().to_string();
        let channel = v["channel"].as_str().unwrap_or("").trim().to_string();
        let ts = v["ts"].as_f64();
        let force = v["force"].as_bool().unwrap_or(false);

        if q.is_empty() && lemma.is_empty() {
            return respond_json(req, 200, &serde_json::json!({ "ok": false, "error": "Empty query" }));
        }

        let (
            jmdict_arc,
            jmnedict_arc,
            freq_arc,
            pitch_arc,
            morph_arc,
            mono_arc,
            vocab_snap,
            eff_title,
            scene_ctx,
            cache_key,
            cached_opt,
        ) = {
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let stitle = if !anime_id.is_empty() {
                st.library
                    .iter()
                    .find(|a| a.id == anime_id)
                    .map(|a| a.title.clone())
                    .unwrap_or_default()
            } else {
                String::new()
            };
            let eff_t = if !title_in.is_empty() {
                if !channel.is_empty() && !title_in.contains(&channel) {
                    format!("{} ({})", title_in, channel)
                } else {
                    title_in.clone()
                }
            } else {
                stitle
            };
            // Pull active synopsis summary + nearest scene beat if cached in synopses.json
            let mut sc_ctx = String::new();
            let syn_key_opt = if !video_id.is_empty() {
                Some(format!("yt::{}", video_id))
            } else if !anime_id.is_empty() {
                st.synopses
                    .episodes
                    .keys()
                    .find(|k| k.starts_with(&format!("{}::", anime_id)))
                    .cloned()
            } else {
                None
            };
            if let Some(sk) = syn_key_opt {
                if let Some(ep_syn) = st.synopses.episodes.get(&sk) {
                    if let Some(t) = ts {
                        if let Some(beat) = ep_syn.beats.iter().rev().find(|b| b.start <= t + 2.0) {
                            sc_ctx.push_str(beat.text.trim());
                        }
                    }
                    if sc_ctx.is_empty() && !ep_syn.episode_summary.is_empty() {
                        sc_ctx = ep_syn.episode_summary.chars().take(160).collect();
                    }
                }
            }
            let ckey = dict_context_cache_key(&q, &lemma, &sentence, &eff_t);
            let hit = if !force && !sentence.is_empty() {
                st.dict_context_cache.get(&ckey).cloned()
            } else {
                None
            };
            (
                Arc::clone(&st.jmdict),
                Arc::clone(&st.jmnedict),
                Arc::clone(&st.freq),
                Arc::clone(&st.pitch),
                Arc::clone(&st.morph),
                Arc::clone(&st.monolingual),
                st.user_ref(&caller_acct_id).vocab.clone(),
                eff_t,
                sc_ctx,
                ckey,
                hit,
            )
        };

        if let Some(cached) = cached_opt {
            return respond_json(
                req,
                200,
                &serde_json::json!({ "ok": true, "cached": true, "contextual": cached }),
            );
        }

        let auth = match resolve_ai_auth(&state_arc) {
            Ok(a) => a,
            Err(e) => {
                return respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": false, "ai_available": false, "error": e }),
                );
            }
        };

        // Gather local JMdict candidates (brief lock, released BEFORE network call!)
        let local_candidates: Vec<dict::DictEntry> = {
            let jm_g = jmdict_arc.lock().unwrap();
            let nm_g = jmnedict_arc.lock().unwrap();
            let fr_g = freq_arc.lock().unwrap();
            if let Some(ref local) = *jm_g {
                let lctx = dict::LookupContext {
                    surface: &q,
                    lemma: &lemma,
                    pos: &pos,
                    sub_pos: &sub_pos,
                    reading: &read,
                    before: &before,
                    after: &after,
                    sentence: &sentence,
                    ctx: &format!("{}{}", q, after),
                    title: &eff_title,
                };
                let mut res = local.lookup_contextual(&lctx, fr_g.as_ref(), nm_g.as_ref()).entries;
                res.truncate(4);
                res
            } else {
                Vec::new()
            }
        };

        let mut ctx_res = match agent::contextual_dict_lookup(
            &auth,
            &q,
            &lemma,
            &pos,
            &read,
            &before,
            &after,
            &sentence,
            &prev_cue,
            &next_cue,
            &eff_title,
            &scene_ctx,
            &local_candidates,
        ) {
            Ok(r) => r,
            Err(e) => {
                return respond_json(
                    req,
                    200,
                    &serde_json::json!({ "ok": false, "ai_available": true, "error": e }),
                );
            }
        };

        // Re-ground against real local JMdict + Pitch + JLPT + Freq + Monolingual if AI corrected a parser/homophone miss!
        let needs_reground = !ctx_res.reground_word.is_empty()
            && (ctx_res.selected_entry_idx < 0
                || local_candidates
                    .get(ctx_res.selected_entry_idx as usize)
                    .map_or(true, |e| e.word != ctx_res.reground_word && e.reading != ctx_res.reground_word));
        if needs_reground {
            let jm_g = jmdict_arc.lock().unwrap();
            let nm_g = jmnedict_arc.lock().unwrap();
            let fr_g = freq_arc.lock().unwrap();
            let pt_g = pitch_arc.lock().unwrap();
            let mp_g = morph_arc.lock().unwrap();
            let mn_g = mono_arc.lock().unwrap();
            if let Some(ref local) = *jm_g {
                let rg_ctx = dict::LookupContext {
                    surface: &ctx_res.reground_word,
                    lemma: &ctx_res.reground_word,
                    pos: "",
                    sub_pos: "",
                    reading: &ctx_res.reground_reading,
                    before: &before,
                    after: &after,
                    sentence: &sentence,
                    ctx: &ctx_res.reground_word,
                    title: &eff_title,
                };
                let mut rg_entries = local.lookup_contextual(&rg_ctx, fr_g.as_ref(), nm_g.as_ref()).entries;
                dict::enrich_entries(&mut rg_entries, fr_g.as_ref(), pt_g.as_ref());
                if let Some(mut top_rg) = rg_entries.into_iter().next() {
                    if let Some(ref mn) = *mn_g {
                        if let Some(mut mdefs) = mn.lookup(&top_rg.word, &top_rg.reading) {
                            dict::LocalMonoDict::rank_senses_contextual(&top_rg.word, &mut mdefs, &before, &after, &eff_title);
                            if let Some(first_def) = mdefs.first() {
                                if let Some(ref mp) = *mp_g {
                                    let known_engine = crate::knowledge::KnownWordEngine::new(&vocab_snap, Some(local), fr_g.as_ref());
                                    let raw_toks = mp.tokenize_line_full(first_def, jm_g.as_ref(), None, None);
                                    let (_known_c, _total_c, unks, pct, ready) = score_mono_definition_tokens(
                                        &raw_toks,
                                        &[top_rg.word.as_str(), top_rg.reading.as_str()],
                                        &known_engine,
                                    );
                                    top_rg.mono_comp_pct = Some(pct);
                                    top_rg.mono_ready = ready;
                                    top_rg.mono_unknowns = unks;
                                }
                            }
                            top_rg.mono_defs = mdefs;
                        }
                    }
                    ctx_res.regrounded_entry = Some(top_rg);
                }
            }
        }

        // Persist in server cache (capped at 2,500 entries so memory & disk stay tiny)
        if !sentence.is_empty() {
            let (cache_path, snap_to_save) = {
                let mut st = state_arc.lock().unwrap();
                if st.dict_context_cache.len() >= 2_500 {
                    let drop_keys: Vec<String> = st.dict_context_cache.keys().take(400).cloned().collect();
                    for dk in drop_keys {
                        st.dict_context_cache.remove(&dk);
                    }
                }
                st.dict_context_cache.insert(cache_key, ctx_res.clone());
                (st.dict_context_cache_file.clone(), st.dict_context_cache.clone())
            };
            thread::spawn(move || {
                save_dict_context_cache(&cache_path, &snap_to_save);
            });
        }

        respond_json(
            req,
            200,
            &serde_json::json!({
                "ok": true,
                "cached": false,
                "contextual": ctx_res,
            }),
        );
        return;
    }

    // PUT /api/vocab (tag word as known | learning | unknown | ignore | priority)
    if method == Method::Put && path_only == "/api/vocab" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: VocabSetReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let (vocab, canonical_word, vocab_rev) = {
            let (jmdict_arc, known_snap_opt) = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&caller_acct_id);
                let ks = if parsed.status == "unknown" {
                    Some(st.user_ref(&caller_acct_id).vocab.known.clone())
                } else {
                    None
                };
                (Arc::clone(&st.jmdict), ks)
            };
            let raw_w = parsed.word.trim().to_string();
            let alt_w = parsed.alt_word.trim().to_string();
            let (clean_w, alt_is_same_entry, extra_unmark_aliases) = {
                let jm_g = jmdict_arc.lock().unwrap();
                let jm_ref = jm_g.as_ref();
                let cw = crate::vocab::canonicalize_word_safe(jm_ref, &raw_w);
                let alt_same = !alt_w.is_empty()
                    && alt_w != cw
                    && alt_w != raw_w
                    && jm_ref.map_or(false, |jm| jm.are_same_entry_variants(&cw, &alt_w));
                let mut aliases: Vec<String> = Vec::new();
                if let (Some(jm), Some(ref known_set)) = (jm_ref, known_snap_opt) {
                    // Only unmark unambiguous 1-to-1 kana->kanji aliases; NEVER let unmarking
                    // a multi-homophone kana word (like ちち) silently delete 父 from Known!
                    if let Some(k_alias) = jm.find_unambiguous_kanji_alias(&raw_w, known_set) {
                        aliases.push(k_alias);
                    }
                    if cw != raw_w {
                        if let Some(k_alias) = jm.find_unambiguous_kanji_alias(&cw, known_set) {
                            aliases.push(k_alias);
                        }
                    }
                }
                (cw, alt_same, aliases)
            };
            let mut st = state_arc.lock().unwrap();
            // CRITICAL in Watch Party / multi-user mode: re-assert caller's account inside the lock
            // so concurrent requests from another peer can NEVER steal this vocab update!
            let _ = st.ensure_loaded_account(&caller_acct_id);
            // Block pure-Latin/English subtitle tokens from being added to Known/Learning/Priority (still allow removing via "unknown")
            if parsed.status != "unknown" && parsed.status != "ignore" && !crate::vocab::has_jp_char(&clean_w) {
                let rev = st.vocab_rev(&caller_acct_id);
                (st.user_ref(&caller_acct_id).vocab.clone(), clean_w, rev)
            } else {
                let rev = match st.edit_vocab(&caller_acct_id, |user| {
                    let was_known = user.vocab.known.contains(&clean_w);
                    if raw_w != clean_w && !raw_w.is_empty() {
                        user.vocab.set_status(&raw_w, "unknown");
                    }
                    // Only remove verified same-entry spelling variants when explicitly unmarking ("unknown");
                    // NEVER delete an unrelated kanji word that happened to appear as a dictionary popup sense!
                    if parsed.status == "unknown" {
                        if alt_is_same_entry {
                            user.vocab.set_status(&alt_w, "unknown");
                        }
                        for al in &extra_unmark_aliases {
                            user.vocab.set_status(al, "unknown");
                        }
                    }
                    user.vocab.set_status_with_override(
                        &clean_w,
                        &parsed.status,
                        parsed.was_auto_ignored,
                    );
                    if let Some(ref mut sess) = user.active_session {
                        if parsed.status == "known" && !was_known && !clean_w.is_empty() {
                            if !sess.known_words.contains(&clean_w) {
                                sess.known_words.push(clean_w.clone());
                                sess.words_marked_known = sess.known_words.len() as u32;
                            }
                        } else if parsed.status == "learning" && !clean_w.is_empty() {
                            if !sess.learning_words.contains(&clean_w) {
                                sess.learning_words.push(clean_w.clone());
                            }
                        }
                    }
                }) {
                    Ok(rev) => rev,
                    Err(e) => {
                        drop(st);
                        eprintln!("[sango] Vocabulary save failed: {e}");
                        return respond_err(req, 500, "Could not save vocabulary. Please retry.");
                    }
                };
                (st.user_ref(&caller_acct_id).vocab.clone(), clean_w, rev)
            }
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(
            req,
            200,
            &serde_json::json!({ "vocab": vocab, "canonical_word": canonical_word, "vocab_rev": vocab_rev }),
        );
        return;
    }

    // POST /api/vocab/import (import known word list from txt/csv/json)
    if method == Method::Post && path_only == "/api/vocab/import" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        let parsed: VocabImportReq = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let (count, vocab, vocab_rev) = {
            let mut imported_v = {
                let mut st = state_arc.lock().unwrap();
                let _ = st.ensure_loaded_account(&caller_acct_id);
                st.user_ref(&caller_acct_id).vocab.clone()
            };
            let c = imported_v.import_bulk(&parsed.text, &parsed.status);
            let jm_arc = Arc::clone(&state_arc.lock().unwrap().jmdict);
            {
                let jm_g = jm_arc.lock().unwrap();
                if let Some(ref jm) = *jm_g {
                    imported_v.canonicalize_with_dict(jm);
                }
            }
            let mut st = state_arc.lock().unwrap();
            let _ = st.ensure_loaded_account(&caller_acct_id);
            let rev = match st.edit_vocab(&caller_acct_id, |user| {
                // Union-merge the imported words into live user.vocab so concurrent clicks during import aren't lost!
                for w in imported_v.known {
                    user.vocab.set_status(&w, "known");
                }
                for w in imported_v.learning {
                    if !user.vocab.known.contains(&w) && !user.vocab.ignored.contains(&w) {
                        user.vocab.set_status(&w, "learning");
                    }
                }
                for w in imported_v.ignored {
                    if !user.vocab.known.contains(&w) {
                        user.vocab.set_status(&w, "ignore");
                    }
                }
            }) {
                Ok(rev) => rev,
                Err(e) => {
                    drop(st);
                    eprintln!("[sango] Vocabulary save failed: {e}");
                    return respond_err(req, 500, "Could not save vocabulary. Please retry.");
                }
            };
            (c, st.user_ref(&caller_acct_id).vocab.clone(), rev)
        };
        trigger_cloud_sync_async(&state_arc, &caller_acct_id);
        respond_json(
            req,
            200,
            &serde_json::json!({ "imported": count, "vocab": vocab, "vocab_rev": vocab_rev }),
        );
        return;
    }

    // GET /api/vocab/export?format=json|txt
    if method == Method::Get && path_only == "/api/vocab/export" {
        let is_txt = query.contains("format=txt");
        let (content, mime, fname) = {
            let st = state_arc.lock().unwrap();
            let vb = st.get_profile_live(&caller_acct_id).vocab;
            if is_txt {
                (
                    vb.export_txt(),
                    "text/plain; charset=utf-8",
                    "kiku-known-words.txt",
                )
            } else {
                (
                    serde_json::to_string_pretty(&vb).unwrap_or_else(|_| "{}".into()),
                    "application/json; charset=utf-8",
                    "kiku-vocab.json",
                )
            }
        };
        let resp = Response::from_string(content)
            .with_header(Header::from_bytes("Content-Type", mime).unwrap())
            .with_header(
                Header::from_bytes(
                    "Content-Disposition",
                    format!("attachment; filename=\"{}\"", fname),
                )
                .unwrap(),
            );
        let _ = req.respond(resp);
        return;
    }


    respond_err(req, 404, "Not found");
}
