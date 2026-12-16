use super::*;

impl LocalJmDict {
    /// Yomitan-grade longest-prefix + MeCab lemma/POS/reading hints + compositional de-inflection + grammatical context ranking,
    /// seamlessly backed by JMnedict for Japanese proper names!
    pub fn lookup(
        &self,
        surface: &str,
        ctx: &str,
        lemma_hint: &str,
        pos_hint: &str,
        names: Option<&LocalNameDict>,
    ) -> Vec<DictEntry> {
        self.lookup_with_reading(surface, ctx, lemma_hint, pos_hint, "", names)
    }

    pub fn lookup_with_reading(
        &self,
        surface: &str,
        ctx: &str,
        lemma_hint: &str,
        pos_hint: &str,
        reading_hint: &str,
        names: Option<&LocalNameDict>,
    ) -> Vec<DictEntry> {
        let lctx = LookupContext {
            surface,
            lemma: lemma_hint,
            pos: pos_hint,
            sub_pos: "",
            reading: reading_hint,
            before: "",
            after: "",
            sentence: "",
            ctx,
            title: "",
        };
        self.lookup_contextual(&lctx, None, names).entries
    }

    /// Context-aware local dictionary lookup (<1ms):
    /// - Enforces verb conjugation-class compatibility (e.g. `して`/`した`/`しない` ONLY matches `為る`, NEVER `刷る`/`擦る`/`掏る`/`剃る`!)
    /// - Eliminates conjugated surface homophone pollution (`下`/`舌`/`市内`/`仕様`/`仕手`/`城`/`白`)
    /// - Uses left+right sentence syntax (`before` + `after`) to filter impossible homophones (even on bare `する`!)
    /// - Integrates JPDB/BCCWJ frequency ranks + pure-kana `uk` calibration + score-gap pruning
    /// - Detects multi-word idioms & `サ変名詞 + する` compounds across left+right token boundaries
    /// - Re-ranks JMdict senses contextually using JMdict `info` triggers + syntactic patterns!
    pub fn lookup_contextual(
        &self,
        lctx: &LookupContext<'_>,
        freq: Option<&FreqStore>,
        names: Option<&LocalNameDict>,
    ) -> LocalLookupOutcome {
        let strip_chars = |c: char| {
            matches!(
                c,
                '。' | '、'
                    | '「'
                    | '」'
                    | '『'
                    | '』'
                    | '！'
                    | '？'
                    | '…'
                    | '・'
                    | '（'
                    | '）'
                    | '.'
                    | ','
                    | '!'
                    | '?'
            )
        };
        let q = lctx.surface.trim().trim_matches(strip_chars);
        let lh = lctx.lemma.trim().trim_matches(strip_chars);
        let pos_hint = lctx.pos.trim();
        let sub_pos_hint = lctx.sub_pos.trim();
        let mut rh_hira = katakana_to_hiragana_str(lctx.reading.trim().trim_matches(strip_chars));
        if q.is_empty() && lh.is_empty() {
            return LocalLookupOutcome::default();
        }
        let q_eff = if q.is_empty() { lh } else { q };
        let before_clean = lctx.before.trim_end();
        let after_raw = if !lctx.after.is_empty() {
            lctx.after.trim_start()
        } else if let Some(rest) = lctx.ctx.trim().strip_prefix(q_eff) {
            rest.trim_start()
        } else {
            ""
        };
        let ctx_clean = if !lctx.ctx.trim().is_empty() {
            lctx.ctx.trim().trim_start_matches(strip_chars)
        } else {
            q_eff
        };
        let search_str = if ctx_clean.starts_with(q_eff) {
            ctx_clean
        } else {
            q_eff
        };
        let search_chars: Vec<char> = search_str.chars().collect();
        let q_len = q_eff.chars().count();
        let max_len = search_chars.len().min(12);

        // Contextual reading disambiguation for high-impact homographs when left/right context is decisive!
        if let Some(ctx_read) = infer_contextual_reading(lh, q_eff, before_clean, after_raw) {
            if rh_hira.is_empty() || matches!(lh, "分" | "方" | "中" | "辛い") {
                rh_hira = ctx_read.to_string();
            }
        }

        // Build lightweight statistical context profile from left+right sentence & media title (<0.2ms):
        // extracts neighbor English gloss stems (Cross-Lingual Lesk), JMdict domain fields, and register cues.
        let ctx_profile = self.build_context_profile(
            before_clean,
            after_raw,
            lctx.sentence,
            lctx.title,
            q_eff,
            lh,
        );

        // Required verb conjugation class from (surface, lemma, pos) — eliminates morphologically impossible homophones!
        let req_vclass = infer_required_verb_class(q_eff, lh, pos_hint);

        // Detect `サ変名詞 + する` (e.g. `爆発` + `する` -> `爆発する`) when hovering `する`!
        let mut matched_phrase: Option<String> = None;
        let mut local_context_hint: Option<String> = None;
        let mut extra_phrase_entry: Option<DictEntry> = None;

        if lh == "する" && !before_clean.is_empty() {
            if let Some((stem, stem_id)) = self.detect_preceding_suru_noun(before_clean) {
                let sw = &self.words[stem_id as usize];
                let short_gloss = sw
                    .senses
                    .iter()
                    .find(|s| !s.arch_or_obs)
                    .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
                    .unwrap_or_default();
                let phrase = format!("{}{}", stem, q_eff);
                matched_phrase = Some(phrase.clone());
                if !short_gloss.is_empty() {
                    local_context_hint = Some(format!("In {} ({}: {})", phrase, stem, short_gloss));
                } else {
                    local_context_hint = Some(format!("Suru-verb with {}", stem));
                }
                let mut pe = self.to_dict_entry_contextual(sw, &stem, "", "名詞", "", before_clean, after_raw, q_eff, &ctx_profile);
                pe.matched_phrase = Some(phrase.clone());
                pe.context_note = Some(format!("Used as suru-verb ({})", phrase));
                extra_phrase_entry = Some(pe);
            }
        }

        // Scan bidirectional multi-word JMdict expressions (e.g. 気がする, 気にする, に関して, 役に立つ, 声をかける, 嘘をつく)
        if matched_phrase.is_none() && (!before_clean.is_empty() || !after_raw.is_empty()) {
            if let Some((phrase_str, expr_id)) = self.scan_contextual_expression(before_clean, q_eff, after_raw) {
                let ew = &self.words[expr_id as usize];
                let e_head = self.canonical_display_word(ew, &phrase_str);
                if e_head != lh && e_head != q_eff {
                    matched_phrase = Some(phrase_str.clone());
                    let short_g = ew
                        .senses
                        .iter()
                        .find(|s| !s.arch_or_obs)
                        .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
                        .unwrap_or_default();
                    if !short_g.is_empty() {
                        local_context_hint = Some(format!("Expression {}: {}", e_head, short_g));
                    }
                    let mut pe = self.to_dict_entry_contextual(ew, &e_head, "", "表現", "", before_clean, after_raw, q_eff, &ctx_profile);
                    pe.matched_phrase = Some(phrase_str);
                    extra_phrase_entry = Some(pe);
                }
            }
        }

        // Pass 0 (Parser-Anchored Contextual Mode): Honor the parser's resolved (lemma, pos, reading) FIRST
        // with morphological compatibility, syntactic disambiguation, and frequency calibration!
        let mut best_scores: HashMap<u32, i32> = HashMap::new();
        let mut used_suru_filter = false;
        if !lh.is_empty() {
            // Normalize casual spoken particle spellings (ていう -> っていう, ねー/ねぇ[助詞] -> ね, なー/なぁ[助詞] -> な)
            let prt_alias: Option<&str> = if pos_hint == "助詞" {
                match lh {
                    "ていう" => Some("っていう"),
                    "ねー" | "ねぇ" | "ねえ" => Some("ね"),
                    "なー" | "なぁ" | "なあ" => Some("な"),
                    "よー" | "よぉ" => Some("よ"),
                    "さー" | "さぁ" => Some("さ"),
                    _ => None,
                }
            } else {
                None
            };
            let lh_eff = prt_alias.unwrap_or(lh);
            let is_conjugated_pred = !q.is_empty()
                && q != lh_eff
                && matches!(pos_hint, "動詞" | "形容詞");

            // Score `lh_eff` first; ONLY also search raw surface `q` when it's NOT a conjugated verb/i-adj
            // (prevents `した`->下/舌, `しない`->市内/竹刀, `しよう`->仕様/使用, `して`->仕手, `しろ`->城/白, `し`->死/市!)
            let mut exact_terms: Vec<(&str, i32)> = vec![(lh_eff, 145)];
            if !q.is_empty() && q != lh_eff && prt_alias.is_none() && !is_conjugated_pred {
                exact_terms.push((q, 45));
            }

            for (term, base_bonus) in exact_terms {
                let t_kana = is_pure_kana(term);
                let t_kanji = has_kanji(term);
                let t_hira = katakana_to_hiragana_str(term);
                let ids = self.get_ids_flex(term);
                // Check if any entry in `ids` satisfies `req_vclass` (so we never drop all candidates on an irregular edge case!)
                let any_vclass_ok = req_vclass == RequiredVerbClass::Any
                    || ids.iter().any(|&id| {
                        let w = &self.words[id as usize];
                        let ap: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
                        verb_class_matches(req_vclass, &ap)
                    });

                for id in ids {
                    let w = &self.words[id as usize];
                    let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();

                    // Hard morphological conjugation-class guard!
                    if term == lh_eff && any_vclass_ok && !verb_class_matches(req_vclass, &all_pos) {
                        continue;
                    }

                    // Syntactic `する` disambiguation even on bare dictionary form `する`!
                    let mut suru_domain_bonus: i32 = 0;
                    if term == "する" && (pos_hint.is_empty() || pos_hint == "動詞") {
                        let is_vs_i = all_pos.iter().any(|p| p == "vs-i");
                        let is_v5r = all_pos.iter().any(|p| p.starts_with("v5r"));
                        if is_v5r && !is_vs_i {
                            used_suru_filter = true;
                            if let Some(bonus) = suru_context_godan_bonus(w, q_eff, before_clean, after_raw, matched_phrase.is_some()) {
                                suru_domain_bonus = bonus;
                            } else {
                                continue;
                            }
                        }
                    }

                    let mut sc: i32 = base_bonus + suru_domain_bonus;
                    let exact_kanji = w.kanji.iter().find(|(t, _, _)| t == term);
                    let exact_kana = w.kana.iter().find(|(t, _, _)| t == term || t == &t_hira);
                    if let Some((_, common, rare)) = exact_kanji {
                        sc += 80 + if *common { 34 } else { 0 } - if *rare { 35 } else { 0 };
                    } else if let Some((_, common, rare)) = exact_kana {
                        sc += (if t_kana { 76 } else { 30 }) + if *common { 34 } else { 0 } - if *rare { 35 } else { 0 };
                    }
                    // Primary kana headword match (so `て` beats `って` [alt kana て], `じゃ` beats `じゃあ`!)
                    if t_kana && w.kana.first().map(|(r, _, _)| r == term || r == &t_hira).unwrap_or(false) {
                        sc += 34;
                    }
                    // Direct match with canonical display word guarantees 100% Parser <-> Dict parity!
                    let canon_w = self.canonical_display_word(w, term);
                    if term == lh && canon_w == lh {
                        sc += 36;
                    }
                    // Contextual reading match (disambiguates homographs like 誘う[いざなう vs さそう], 開く[あく vs ひらく], 辛い[つらい vs からい], 分[ぶん vs ふん]!)
                    if term == lh_eff && !rh_hira.is_empty() && w.kana.iter().any(|(r, _, _)| r == &rh_hira) {
                        sc += 58;
                    } else if t_kana && w.kana.iter().any(|(r, _, _)| r == &t_hira) {
                        sc += 22;
                    }
                    let any_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                    if any_common {
                        sc += 24;
                    }
                    let has_uk = w.senses.iter().any(|s| s.uk);
                    if t_kana && has_uk {
                        sc += 42;
                    } else if t_kana && !w.kanji.is_empty() {
                        // Pure-kana surface matching a word normally written in kanji (not `uk`) gets penalized!
                        let kana_is_common = exact_kana.map(|(_, c, _)| *c).unwrap_or(false);
                        sc -= if kana_is_common { 22 } else { 52 };
                    }
                    if t_kana && w.kanji.is_empty() && all_pos.iter().any(|p| p == "prt" || p == "exp" || p == "conj") {
                        sc += 28;
                    }
                    if t_kanji && exact_kanji.is_some() {
                        sc += 20;
                    }
                    if w.senses.iter().all(|s| s.arch_or_obs) {
                        sc -= 60;
                    }
                    // Multi-corpus frequency calibration (JPDB + BCCWJ)!
                    if let Some(fs) = freq {
                        let prim_r = w.kana.first().map(|x| x.0.as_str()).unwrap_or("");
                        sc += freq_rank_bonus(fs, &canon_w, prim_r, t_kana);
                    }
                    // Transitivity (`vt` vs `vi`) syntactic likelihood on verbs
                    if pos_hint == "動詞" || is_verb_pos(&all_pos) {
                        let has_vt = all_pos.iter().any(|p| p == "vt");
                        let has_vi = all_pos.iter().any(|p| p == "vi");
                        if ctx_profile.before_ends_wo {
                            if has_vt {
                                sc += 16;
                            } else if has_vi {
                                sc -= 14;
                            }
                        } else if ctx_profile.before_ends_ga && term != "する" {
                            if has_vi && !has_vt {
                                sc += 10;
                            }
                        }
                    }
                    // Statistical Cross-Lingual Lesk & JMdict Domain Field semantic feedback
                    // (promotes the candidate entry whose senses best match surrounding sentence words!)
                    if !ctx_profile.is_empty() && !w.senses.iter().all(|s| s.arch_or_obs) {
                        let best_sem = w
                            .senses
                            .iter()
                            .filter(|s| !s.arch_or_obs)
                            .map(|s| score_sense_lesk_and_field(s, &ctx_profile))
                            .max()
                            .unwrap_or(0)
                            .clamp(0, 48);
                        sc += best_sem;
                    }
                    sc += pos_hint_bonus(pos_hint, &all_pos);
                    let prev = best_scores.entry(id).or_insert(i32::MIN);
                    if sc > *prev {
                        *prev = sc;
                    }
                }
            }
            // Honorific お/ご prefix fallback when polite compound isn't listed separately in JMdict
            if best_scores.is_empty() {
                let stem_opt = lh.strip_prefix('お').or_else(|| lh.strip_prefix('ご'));
                if let Some(stem) = stem_opt {
                    if !stem.is_empty() && (stem.chars().count() >= 2 || has_kanji(stem)) {
                        for id in self.get_ids_flex(stem) {
                            let w = &self.words[id as usize];
                            if w.senses.iter().all(|s| s.arch_or_obs) {
                                continue;
                            }
                            let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
                            let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
                            let sc = 180 + if is_common { 30 } else { 0 } + pos_hint_bonus(pos_hint, &all_pos);
                            let prev = best_scores.entry(id).or_insert(i32::MIN);
                            if sc > *prev {
                                *prev = sc;
                            }
                        }
                    }
                }
            }
            // De-inflected lookup of exact surface (without crossing into the next word)
            if best_scores.is_empty() && !q.is_empty() {
                let q_chars: Vec<char> = q.chars().collect();
                best_scores = self.score_range(&q_chars, q_chars.len(), q_chars.len(), q_chars.len(), pos_hint, &rh_hira, true, &strip_chars);
            }
            // Spoken ai/oi -> ee i-adj contraction fallback (e.g. うるせぇ, ヤベえ, すげえ)
            if best_scores.is_empty() && !q.is_empty() {
                let q_trim = q.trim_end_matches(|c| matches!(c, 'え' | 'ぇ' | 'ー' | '〜' | '～'));
                if let Some(adj_base) = self.match_adj_ee_contraction(q_trim) {
                    for id in self.get_ids_flex(&adj_base) {
                        best_scores.insert(id, 220);
                    }
                }
            }
            // If MeCab gave us a proper noun (e.g. 中山, 岡部) not in JMdict, resolve via JMnedict immediately!
            if best_scores.is_empty() {
                if let Some(nd) = names {
                    let hits = nd.lookup_exact(lh);
                    if !hits.is_empty() {
                        return LocalLookupOutcome {
                            entries: hits,
                            matched_phrase,
                            local_context_hint,
                            low_confidence: false,
                            needs_context_ai: lctx.sentence.chars().count() >= 4,
                        };
                    }
                    if !q.is_empty() && q != lh {
                        let hits2 = nd.lookup_exact(q);
                        if !hits2.is_empty() {
                            return LocalLookupOutcome {
                                entries: hits2,
                                matched_phrase,
                                local_context_hint,
                                low_confidence: false,
                                needs_context_ai: lctx.sentence.chars().count() >= 4,
                            };
                        }
                    }
                }
            }
        }

        // Pass 1 (Compound / De-inflection Scan across `ctx` at >= q_len):
        if best_scores.is_empty() {
            best_scores = self.score_range(&search_chars, q_len, max_len, q_len, pos_hint, &rh_hira, true, &strip_chars);
        }

        // Pass 2: JMnedict spans, then meaningful sub-prefix (>= 2 chars ONLY)
        if best_scores.is_empty() {
            if let Some(nd) = names {
                let name_hits = nd.lookup_span(&search_chars, q_len, max_len, &strip_chars);
                if !name_hits.is_empty() {
                    return LocalLookupOutcome {
                        entries: name_hits,
                        matched_phrase,
                        local_context_hint,
                        low_confidence: false,
                        needs_context_ai: lctx.sentence.chars().count() >= 4,
                    };
                }
            }
            let allow_sub = if is_pure_katakana(q_eff) { q_len >= 8 } else { q_len > 2 };
            if allow_sub {
                let min_sub = if is_pure_katakana(q_eff) { 4 } else { 2 };
                best_scores = self.score_range(&search_chars, min_sub, q_len - 1, q_len, pos_hint, &rh_hira, false, &strip_chars);
            }
        }

        let mut ranked: Vec<(i32, u32, u32)> = best_scores
            .into_iter()
            .map(|(id, mut sc)| {
                let mut rank = u32::MAX;
                if let Some(fs) = freq {
                    let w = &self.words[id as usize];
                    let head = w
                        .kanji
                        .first()
                        .map(|(t, _, _)| t.as_str())
                        .or_else(|| w.kana.first().map(|(t, _, _)| t.as_str()))
                        .unwrap_or("");
                    let read = w.kana.first().map(|(t, _, _)| t.as_str()).unwrap_or("");
                    let is_uk = w.senses.iter().any(|s| s.uk) || w.kanji.is_empty();
                    rank = fs.headword_rank(head, read, is_uk);
                    if rank <= 500 {
                        sc += 28;
                    } else if rank <= 2_000 {
                        sc += 20;
                    } else if rank <= 6_000 {
                        sc += 12;
                    } else if rank <= 15_000 {
                        sc += 6;
                    } else if rank <= 40_000 {
                        sc += 2;
                    }
                }
                (sc, rank, id)
            })
            .collect();
        ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)).then_with(|| a.2.cmp(&b.2)));

        // Smart score-gap pruning: drop irrelevant low-scoring homophones instead of polluting the popup!
        let top_score = ranked.first().map(|x| x.0).unwrap_or(0);
        let top_is_strong_common = ranked.first().map_or(false, |&(_, _, id)| {
            let w = &self.words[id as usize];
            w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1) || w.senses.iter().any(|s| s.uk)
        });
        let pruned_ranked: Vec<(i32, u32)> = ranked
            .into_iter()
            .enumerate()
            .filter(|&(idx, (sc, _rank, id))| {
                if idx == 0 {
                    return true;
                }
                // Never show far-below homophones (e.g. 野老 under ところ, 刷る/擦る under する, archaic kanji under kana words)
                if sc < top_score - 82 {
                    return false;
                }
                if top_is_strong_common && is_pure_kana(q_eff) {
                    let w = &self.words[id as usize];
                    let is_comm = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                    let is_uk = w.senses.iter().any(|s| s.uk);
                    if !is_comm && !is_uk {
                        return false;
                    }
                    if w.senses.iter().all(|s| s.arch_or_obs) {
                        return false;
                    }
                }
                true
            })
            .take(4)
            .map(|(_, (sc, _rank, id))| (sc, id))
            .collect();

        // Low-confidence detection: pure-kana token whose ONLY JMdict match is a rare/unranked non-uk kanji homophone
        // (e.g. a shattered fragment like `わかん` -> `和姦`/`和漢`, or `ござい` -> `五罪`)!
        let low_confidence = if let Some(&(_, top_id)) = pruned_ranked.first() {
            let w = &self.words[top_id as usize];
            let pure_kana_q = is_pure_kana(q_eff) && !has_kanji(lh);
            let any_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
            let any_uk = w.senses.iter().any(|s| s.uk);
            let has_common_freq = freq
                .and_then(|fs| {
                    let cw = self.canonical_display_word(w, q_eff);
                    let pr = w.kana.first().map(|x| x.0.as_str()).unwrap_or("");
                    fs.lookup(&cw, pr).and_then(|wf| match (wf.jpdb, wf.bccwj) {
                        (Some(j), Some(b)) => Some(j.min(b)),
                        (Some(j), None) => Some(j),
                        (None, Some(b)) => Some(b),
                        (None, None) => None,
                    })
                })
                .map(|r| r <= 18_000)
                .unwrap_or(false);
            pure_kana_q && !any_common && !any_uk && !w.kanji.is_empty() && !has_common_freq
        } else {
            true
        };

        let pref_read = if !rh_hira.is_empty() {
            rh_hira.as_str()
        } else {
            ""
        };
        let q_hira_opt = if is_pure_kana(q_eff) { katakana_to_hiragana_str(q_eff) } else { String::new() };
        let eff_read = if !pref_read.is_empty() { pref_read } else { q_hira_opt.as_str() };

        let mut out: Vec<DictEntry> = pruned_ranked
            .into_iter()
            .map(|(_sc, id)| {
                self.to_dict_entry_contextual(
                    &self.words[id as usize],
                    q_eff,
                    eff_read,
                    pos_hint,
                    sub_pos_hint,
                    before_clean,
                    after_raw,
                    q_eff,
                    &ctx_profile,
                )
            })
            .collect();

        // Derive local syntactic hint for top entry if not already set by a matched phrase
        if local_context_hint.is_none() {
            if let Some(top) = out.first() {
                if let Some(ref cn) = top.context_note {
                    local_context_hint = Some(cn.clone());
                }
            }
        }

        // Attach detected multi-word idiom / suru-verb compound cleanly WITHOUT overriding the parsed token!
        // Always keep the parser-resolved word strictly at index 0 unless it had no JMdict entry (fallback only).
        if let Some(pe) = extra_phrase_entry {
            if !out.iter().any(|e| e.word == pe.word && e.reading == pe.reading) {
                if let Some(first) = out.first_mut() {
                    if matched_phrase.is_some() {
                        first.matched_phrase = matched_phrase.clone();
                        if first.context_note.is_none() {
                            first.context_note = local_context_hint.clone();
                        }
                    }
                    out.insert(1, pe);
                } else {
                    out.insert(0, pe);
                }
            }
        } else if let Some(ref mp) = matched_phrase {
            if let Some(first) = out.first_mut() {
                first.matched_phrase = Some(mp.clone());
            }
        }

        // If JMnedict also has an exact proper-name match for a 2+ char kanji surface, append as an extra sense
        if q_len >= 2 && has_kanji(q_eff) && out.len() < 4 && !used_suru_filter {
            if let Some(nd) = names {
                if let Some(n_entry) = nd.lookup_exact(q_eff).into_iter().next() {
                    if !out.iter().any(|e| e.word == n_entry.word && e.reading == n_entry.reading) {
                        out.push(n_entry);
                    }
                }
            }
        }

        let has_sentence = lctx.sentence.chars().count() >= 4
            || (before_clean.chars().count() + after_raw.chars().count()) >= 3;
        let top_sense_count = out.first().map(|e| e.senses.len()).unwrap_or(0);
        let needs_context_ai = has_sentence
            && (low_confidence
                || out.is_empty()
                || top_sense_count >= 2
                || out.len() >= 2
                || is_pure_kana(q_eff)
                || matched_phrase.is_some()
                || has_kanji(q_eff));

        LocalLookupOutcome {
            entries: out,
            matched_phrase,
            local_context_hint,
            low_confidence,
            needs_context_ai,
        }
    }

    /// Detects a `サ変接続` noun immediately preceding `する` in `before` (e.g. `爆発` in `爆発するよね`).
    fn detect_preceding_suru_noun(&self, before: &str) -> Option<(String, u32)> {
        let trimmed = before.trim_end();
        if trimmed.is_empty() {
            return None;
        }
        let chars: Vec<char> = trimmed.chars().collect();
        let n = chars.len();
        let max_w = n.min(6);
        for wlen in (1..=max_w).rev() {
            let sub: String = chars[n - wlen..].iter().collect();
            if sub.chars().any(|c| {
                c.is_whitespace()
                    || matches!(c, '。' | '、' | '！' | '？' | '「' | '」' | '（' | '）' | 'を' | 'が' | 'に' | 'は' | 'で' | 'と' | 'の' | 'も' | 'へ')
            }) {
                continue;
            }
            // Require at least one kanji or katakana (prevents stealing bare hiragana adverbs/particles)
            if !has_kanji(&sub) && !has_katakana(&sub) {
                continue;
            }
            for id in self.get_ids(&sub) {
                let w = &self.words[id as usize];
                if w.senses.iter().all(|s| s.arch_or_obs) {
                    continue;
                }
                let has_vs = w.senses.iter().any(|s| s.pos.iter().any(|p| p == "vs"));
                if has_vs {
                    return Some((sub, id));
                }
            }
        }
        None
    }

    /// Scans across `before + surface + after` for genuine JMdict multi-word idioms & grammatical expressions
    /// (e.g. `気がする`, `気にする`, `に関して`, `役に立つ`, `声をかける`, `嘘をつく`, `に違いない`).
    fn scan_contextual_expression(&self, before: &str, surface: &str, after: &str) -> Option<(String, u32)> {
        let b_chars: Vec<char> = before.chars().collect();
        let s_chars: Vec<char> = surface.chars().collect();
        let a_chars: Vec<char> = after.chars().collect();
        let s_len = s_chars.len();
        if s_len == 0 || s_len > 8 {
            return None;
        }
        let max_l = b_chars.len().min(6);
        let max_r = a_chars.len().min(6);
        let mut best: Option<(i32, String, u32)> = None;

        for l in 0..=max_l {
            let left_slice = &b_chars[b_chars.len() - l..];
            // Don't start an expression inside punctuation or whitespace
            if left_slice.iter().any(|&c| {
                c.is_whitespace() || matches!(c, '。' | '、' | '「' | '」' | '！' | '？' | '…' | '（' | '）')
            }) {
                continue;
            }
            for r in 0..=max_r {
                if l == 0 && r == 0 {
                    continue;
                }
                let total_len = l + s_len + r;
                if !(3..=10).contains(&total_len) {
                    continue;
                }
                let right_slice = &a_chars[..r];
                if right_slice.iter().any(|&c| {
                    c.is_whitespace() || matches!(c, '。' | '、' | '「' | '」' | '！' | '？' | '…' | '（' | '）')
                }) {
                    continue;
                }
                // Never synthesize a false "expression" from bare verb + trailing progressive/polite auxiliary
                // (e.g. `して` + `いる` must NEVER de-inflect into `知る`!). Multi-word idioms must add real lexical content!
                if l == 0 {
                    let r_str: String = right_slice.iter().collect();
                    if matches!(
                        r_str.as_str(),
                        "いる" | "いた" | "いて" | "いない" | "います" | "いました"
                            | "る" | "た" | "て" | "ない" | "ます" | "ました" | "ません"
                            | "よ" | "ね" | "な" | "か" | "わ" | "ぞ" | "ぜ" | "さ"
                    ) {
                        continue;
                    }
                }
                let mut span = String::with_capacity(total_len * 3);
                for &c in left_slice { span.push(c); }
                for &c in &s_chars { span.push(c); }
                for &c in right_slice { span.push(c); }

                // Must cross an internal grammatical glue char (に/が/を/と/の/て/で/は/も) OR be an explicit `exp`
                let has_internal_glue = span.chars().skip(1).take(total_len.saturating_sub(2)).any(|c| {
                    matches!(c, 'に' | 'が' | 'を' | 'と' | 'の' | 'て' | 'で' | 'は' | 'も' | 'く')
                });

                // Check exact form and conjugated verb/adj forms of `span`
                for (cand, mode, kind) in deinflect_multi(&span) {
                    if !matches!(mode, DeinflectMode::Exact | DeinflectMode::Conjugated) {
                        continue;
                    }
                    // Multi-word idiom candidates must be >= 3 chars (never collapse `している` into 2-char `しる`!)
                    if cand.chars().count() < 3 {
                        continue;
                    }
                    for id in self.get_ids(&cand) {
                        let w = &self.words[id as usize];
                        if w.senses.iter().all(|s| s.arch_or_obs) {
                            continue;
                        }
                        let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
                        if mode == DeinflectMode::Conjugated {
                            let ok = match kind {
                                DeinflectKind::Verb => is_main_verb_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::VerbIchidan => is_ichidan_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::VerbGodan => is_godan_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::AdjI => is_adj_i_pos(&all_pos) || all_pos.iter().any(|p| p == "exp"),
                                DeinflectKind::None => true,
                            };
                            if !ok {
                                continue;
                            }
                        }
                        let is_exp = all_pos.iter().any(|p| p == "exp");
                        let is_real_verb = is_main_verb_pos(&all_pos);
                        let is_pure_suru_noun = is_noun_pos(&all_pos) && !is_real_verb && !is_exp;
                        if is_pure_suru_noun {
                            continue;
                        }
                        if !is_exp && !has_internal_glue {
                            continue;
                        }
                        // Never match a plain non-expression noun that accidentally starts/ends with a loose particle
                        if !is_exp && is_noun_pos(&all_pos) && !is_real_verb && !is_adj_i_pos(&all_pos) {
                            continue;
                        }
                        // A pure-kana multi-word span MUST match a genuine kana/uk expression — NEVER a kanji compound homophone like `して+い` -> `指定`!
                        let span_is_pure_kana = is_pure_kana(&span);
                        let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
                        let is_uk = w.senses.iter().any(|s| s.uk);
                        if span_is_pure_kana && !w.kanji.is_empty() && !is_uk && !is_exp {
                            continue;
                        }
                        if span_is_pure_kana && !w.kanji.is_empty() && !is_uk && !w.kana.iter().any(|(t, c, _)| t == &cand && *c) {
                            continue;
                        }
                        // JMdict leaves many iconic kanji+particle `exp` idioms (`気にする`, `気がする`, `気になる`, `声をかける`, `嘘をつく`)
                        // without a `common` flag — allow non-archaic kanji `exp` spans with internal glue!
                        let allow_unflagged_exp = is_exp && !span_is_pure_kana && has_internal_glue;
                        if !is_common && !is_uk && !allow_unflagged_exp {
                            continue;
                        }
                        // Require the expression to genuinely span across a token boundary (not start with bare case particle unless `に〜` like に関して/について/によって!)
                        if l > 0 {
                            let first_c = left_slice[0];
                            if matches!(first_c, 'が' | 'を' | 'は' | 'も' | 'の' | 'へ') {
                                continue;
                            }
                            if first_c == 'に' && !matches!(
                                cand.as_str(),
                                "に関して" | "に関する" | "について" | "によって" | "による" | "にとって" | "に対して" | "に対する"
                                    | "において" | "における" | "にかけて" | "に限らず" | "に違いない" | "に決まっている" | "に過ぎない"
                                    | "にすぎない" | "にわたって" | "につれて" | "にしたがって" | "に応じて" | "に比べて" | "に反して"
                            ) {
                                continue;
                            }
                        }
                        let sc = (total_len as i32 * 25)
                            + if is_exp { 60 } else { 30 }
                            + if is_common { 40 } else { 0 }
                            + if is_uk { 20 } else { 0 }
                            + if mode == DeinflectMode::Exact { 18 } else { 0 };
                        if best.as_ref().map_or(true, |b| sc > b.0) {
                            best = Some((sc, span.clone(), id));
                        }
                    }
                }
            }
        }
        best.map(|(_, s, id)| (s, id))
    }

    fn score_range(
        &self,
        search_chars: &[char],
        min_len: usize,
        max_len: usize,
        q_len: usize,
        pos_hint: &str,
        reading_hint_hira: &str,
        allow_kata_to_hira: bool,
        strip_chars: &dyn Fn(char) -> bool,
    ) -> HashMap<u32, i32> {
        let mut best_scores: HashMap<u32, i32> = HashMap::new();

        for len in (min_len..=max_len).rev() {
            let sub: String = search_chars[..len].iter().collect();
            if sub.chars().any(strip_chars) {
                continue;
            }
            let after: String = search_chars[len..].iter().collect();
            let sub_is_kana = is_pure_kana(&sub);
            let sub_has_kanji = has_kanji(&sub);
            let verb_after = is_verb_continuation(&after);

            // Check exact form + all compositional de-inflected forms of `sub`
            let mut cands: Vec<(String, DeinflectMode, DeinflectKind, DialectVClass)> =
                deinflect_multi(&sub)
                    .into_iter()
                    .map(|(c, m, k)| (c, m, k, DialectVClass::Any))
                    .collect();
            append_colloq_dialect_candidates(&sub, &mut cands);
            for (cand, deinf_mode, expect_kind, vclass) in cands {
                let ids = self.get_ids_flex_opts(&cand, allow_kata_to_hira);
                if ids.is_empty() {
                    continue;
                }
                let cand_hira = katakana_to_hiragana_str(&cand);
                for id in ids {
                    let w = &self.words[id as usize];
                    let all_pos: Vec<String> = w
                        .senses
                        .iter()
                        .flat_map(|s| s.pos.iter().cloned())
                        .collect();
                    let is_v = is_verb_pos(&all_pos);
                    let is_v1 = is_ichidan_pos(&all_pos);
                    let is_v5 = is_godan_pos(&all_pos);
                    let is_n = is_noun_pos(&all_pos);
                    let is_vs = is_suru_pos(&all_pos);
                    let is_ai = is_adj_i_pos(&all_pos);
                    let is_ana = is_adj_na_pos(&all_pos);

                    if deinf_mode != DeinflectMode::Exact {
                        match expect_kind {
                            DeinflectKind::Verb if !is_v => continue,
                            DeinflectKind::VerbIchidan if !is_v1 => continue,
                            DeinflectKind::VerbGodan if !is_v5 => continue,
                            DeinflectKind::AdjI if !is_ai => continue,
                            DeinflectKind::None => {}
                            _ => {}
                        }
                        match vclass {
                            DialectVClass::Any => {}
                            DialectVClass::SuruOnly if !is_vs => continue,
                            DialectVClass::KuruOnly if !all_pos.iter().any(|p| p == "vk") => continue,
                            _ => {}
                        }
                    }

                    // Score this match!
                    let mut sc: i32 = 0;

                    // 1. Span length in actual sentence (longer real compound/verb wins!)
                    sc += (len as i32) * 32;
                    if len == q_len {
                        sc += 18;
                    }

                    // 2. Exact kanji/kana form quality
                    let exact_kanji = w.kanji.iter().find(|(t, _, _)| t == &cand);
                    let exact_kana = w.kana.iter().find(|(t, _, _)| t == &cand || t == &cand_hira);
                    if let Some((_, common, rare)) = exact_kanji {
                        sc += 80;
                        if *common {
                            sc += 34;
                        }
                        if *rare {
                            sc -= 35;
                        }
                    } else if let Some((_, common, rare)) = exact_kana {
                        sc += if sub_is_kana { 76 } else { 30 };
                        if sub_is_kana {
                            let is_primary_read = w
                                .kana
                                .first()
                                .map(|(r, _, _)| r == &cand || r == &cand_hira)
                                .unwrap_or(false);
                            if is_primary_read {
                                sc += 14;
                            } else {
                                sc -= 14;
                            }
                        }
                        if *common {
                            sc += 34;
                        }
                        if *rare {
                            sc -= 35;
                        }
                    }

                    // Contextual reading boost
                    if !reading_hint_hira.is_empty() && w.kana.iter().any(|(r, _, _)| r == reading_hint_hira) {
                        sc += 42;
                    }

                    let any_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                    if any_common {
                        sc += 24;
                    }

                    let uk = w.senses.iter().any(|s| s.uk);
                    if sub_is_kana && uk {
                        sc += 30;
                    }
                    if sub_has_kanji && exact_kanji.is_some() {
                        sc += 20;
                    }

                    if w.senses.iter().all(|s| s.arch_or_obs) {
                        sc -= 45;
                    }
                    // Penalize classical Nidan/Yodan/archaic POS verbs (e.g. `v2a-s` 得る[うる]) vs modern spoken verbs (`v5r` 売る)
                    if all_pos.iter().any(|p| p.starts_with("v2") || p.starts_with("v4") || p == "adj-ku" || p == "adj-shiku")
                        && !all_pos.iter().any(|p| p.starts_with("v1") || p.starts_with("v5") || p == "adj-i")
                    {
                        sc -= 28;
                    }
                    sc += pos_hint_bonus(pos_hint, &all_pos);

                    // 3. Grammatical context sensitivity!
                    let noun_after = after.starts_with('の')
                        || after.starts_with('を')
                        || after.starts_with('が')
                        || after.starts_with('は')
                        || after.starts_with('へ')
                        || after.starts_with('で')
                        || after.starts_with('に')
                        || after.starts_with('も')
                        || after.starts_with("です")
                        || after.starts_with("だ");

                    match deinf_mode {
                        DeinflectMode::Conjugated => {
                            // Guard short 2-char pure-kana queries (e.g. まえ -> 前, わけ -> 訳) from being hijacked
                            // by speculative godan imperative deinflections (舞う -> まえ, 湧く -> わけ)!
                            if sub_is_kana && len <= 2 && !verb_after {
                                sc += 26;
                            } else {
                                sc += 44;
                            }
                        }
                        DeinflectMode::ColloqAux => {
                            sc += 20;
                        }
                        DeinflectMode::Stem => {
                            if verb_after {
                                sc += 30;
                            } else if noun_after {
                                sc -= 46;
                            } else {
                                sc -= 34;
                            }
                        }
                        DeinflectMode::Exact => {
                            if !verb_after {
                                sc += 58;
                            }
                            if verb_after {
                                if is_v {
                                    sc += 35;
                                } else if is_n && !is_vs {
                                    sc -= 30;
                                }
                            } else if after.starts_with("する")
                                || after.starts_with("し")
                                || after.starts_with("さ")
                                || after.starts_with("でき")
                            {
                                if is_vs {
                                    sc += 42;
                                }
                            } else if noun_after {
                                if is_n {
                                    sc += 36;
                                }
                            } else if after.starts_with('な') {
                                if is_ana {
                                    sc += 32;
                                }
                            } else if after.starts_with('く') || after.starts_with("かった") {
                                if is_ai {
                                    sc += 30;
                                }
                            }
                        }
                    }

                    let prev = best_scores.entry(id).or_insert(i32::MIN);
                    if sc > *prev {
                        *prev = sc;
                    }
                }
            }
        }
        best_scores
    }

    /// Builds a fast (<0.2ms) statistical context profile from left+right sentence & media title:
    /// scans surrounding Japanese content words via longest-match in JMdict to build an IDF-damped
    /// English semantic bag (Cross-Lingual Lesk), a JMdict `field` domain vector, and register cues.
    fn build_context_profile(
        &self,
        before: &str,
        after: &str,
        sentence: &str,
        title: &str,
        target_surface: &str,
        target_lemma: &str,
    ) -> ContextProfile {
        let mut prof = ContextProfile::default();
        let b_trim = before.trim_end();
        prof.before_ends_wo = b_trim.ends_with('を');
        prof.before_ends_ga = b_trim.ends_with('が');
        prof.before_ends_ni = b_trim.ends_with('に');
        prof.before_ends_te = b_trim.ends_with('て') || b_trim.ends_with('で');

        let full_sent = if !sentence.is_empty() {
            sentence.to_string()
        } else {
            format!("{}{}{}", before, target_surface, after)
        };
        prof.colloquial_register = [
            "ねえ", "ねぇ", "ねー", "じゃん", "っす", "だろ", "だよ", "よね", "かな",
            "マジ", "ヤバ", "わけ", "って", "ちゃう", "てる", "でる", "わかん",
        ]
        .iter()
        .any(|m| full_sent.contains(m));

        // Direct Latin / katakana high-signal domain tokens (e.g. Elden Ring, RPG, DPS, HP, MP, FPS)
        let title_and_sent = format!("{} {}", full_sent, title);
        let ts_lower = title_and_sent.to_ascii_lowercase();
        let gaming_hits = [
            "エルデンリング", "elden ring", "ダークソウル", "モンハン", "ポケモン", "ゼノブレイド",
            "ゼルダ", "ファイナルファンタジー", "rpg", "fps", "dps", "hp", "mp", "ステータス",
            "スキル", "ボス", "ダメージ", "装備", "レベル", "ゲーム", "武器", "攻略", "検証",
        ]
        .iter()
        .filter(|k| ts_lower.contains(**k))
        .count();
        if gaming_hits > 0 {
            let gw = (gaming_hits as f32 * 0.75).min(2.2);
            *prof.fields.entry("vidg".to_string()).or_insert(0.0) += gw;
            *prof.fields.entry("mil".to_string()).or_insert(0.0) += gw * 0.65;
            *prof.en_terms.entry("firepower".to_string()).or_insert(0.0) += gw * 0.55;
        }

        let mut seen_words: HashSet<String> = HashSet::new();
        if !target_surface.is_empty() {
            seen_words.insert(target_surface.to_string());
        }
        if !target_lemma.is_empty() {
            seen_words.insert(target_lemma.to_string());
        }

        // Helper: scan a text span via longest-match JMdict lookup and harvest gloss stems & fields
        let mut harvest_span = |text: &str, base_weight: f32, reverse_near: bool, budget: usize| {
            let chars: Vec<char> = text.chars().collect();
            let n = chars.len();
            if n == 0 {
                return;
            }
            let mut harvested = 0usize;
            if reverse_near {
                let mut end = n;
                while end > 0 && harvested < budget {
                    let mut matched_len = 0usize;
                    let max_l = end.min(6);
                    for l in (1..=max_l).rev() {
                        let slice = &chars[end - l..end];
                        if !is_context_candidate_slice(slice) {
                            continue;
                        }
                        let sub: String = slice.iter().collect();
                        if let Some(w) = self.pick_context_word_entry(&sub) {
                            matched_len = l;
                            if seen_words.insert(sub) {
                                let dist = n - end;
                                let prox = if dist <= 8 { 1.45 } else { 1.0 };
                                prof.absorb_word(w, base_weight * prox);
                                harvested += 1;
                            }
                            break;
                        }
                    }
                    end = end.saturating_sub(matched_len.max(1));
                }
            } else {
                let mut start = 0usize;
                while start < n && harvested < budget {
                    let mut matched_len = 0usize;
                    let max_l = (n - start).min(6);
                    for l in (1..=max_l).rev() {
                        let slice = &chars[start..start + l];
                        if !is_context_candidate_slice(slice) {
                            continue;
                        }
                        let sub: String = slice.iter().collect();
                        if let Some(w) = self.pick_context_word_entry(&sub) {
                            matched_len = l;
                            if seen_words.insert(sub) {
                                let prox = if start <= 8 { 1.45 } else { 1.0 };
                                prof.absorb_word(w, base_weight * prox);
                                harvested += 1;
                            }
                            break;
                        }
                    }
                    start += matched_len.max(1);
                }
            }
        };

        harvest_span(before, 1.0, true, 6);
        harvest_span(after, 1.0, false, 6);
        if !title.is_empty() {
            harvest_span(title, 0.65, false, 5);
        }

        prof
    }

    /// Picks the best primary non-archaic JMdict entry for a surrounding context content word.
    fn pick_context_word_entry(&self, sub: &str) -> Option<&CompactWord> {
        let sub_has_kanji = has_kanji(sub);
        let sub_is_kana = is_pure_kana(sub);
        // Ignore single-char hiragana/katakana (particles/noise) and common grammatical function words
        if sub_is_kana && sub.chars().count() < 2 {
            return None;
        }
        if matches!(
            sub,
            "する" | "した" | "して" | "いる" | "いた" | "ある" | "あった" | "なる" | "なった"
                | "こと" | "もの" | "それ" | "これ" | "あれ" | "どれ" | "ここ" | "そこ" | "あそこ"
                | "ない" | "ねえ" | "ねぇ" | "です" | "ます" | "から" | "まで" | "より" | "だけ"
                | "など" | "みたい" | "ような" | "よう" | "ので" | "のに" | "けど" | "けれど"
                | "って" | "という" | "ところ" | "ため" | "はず" | "わけ"
        ) {
            return None;
        }
        let ids = if sub_has_kanji {
            self.kanji_index.get(sub)
        } else {
            self.kana_index.get(sub)
        }?;
        let mut best: Option<(i32, &CompactWord)> = None;
        for &id in ids {
            let w = &self.words[id as usize];
            if w.senses.iter().all(|s| s.arch_or_obs) {
                continue;
            }
            let is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
            let is_uk = w.senses.iter().any(|s| s.uk);
            // For pure-kana context words, require common or uk (avoids obscure kanji homophone pollution!)
            if sub_is_kana && !is_common && !is_uk {
                continue;
            }
            let all_pos: Vec<&str> = w
                .senses
                .iter()
                .flat_map(|s| s.pos.iter().map(|p| p.as_str()))
                .collect();
            // Skip pure particles/conjunctions/auxiliaries/interjections as semantic neighbors
            let has_content_pos = all_pos.iter().any(|p| {
                matches!(
                    *p,
                    "n" | "n-t" | "n-adv" | "vs" | "adj-i" | "adj-na" | "adj-no" | "adv"
                ) || p.starts_with("v1")
                    || p.starts_with("v5")
            });
            if !has_content_pos {
                continue;
            }
            let sc = (if is_common { 40 } else { 0 })
                + (if sub_is_kana && is_uk { 35 } else { 0 })
                + (if sub_has_kanji { 20 } else { 0 });
            if best.map_or(true, |b| sc > b.0) {
                best = Some((sc, w));
            }
        }
        best.map(|(_, w)| w)
    }

    pub(super) fn to_dict_entry_contextual(
        &self,
        w: &CompactWord,
        fallback: &str,
        preferred_reading: &str,
        pos_hint: &str,
        sub_pos_hint: &str,
        before: &str,
        after: &str,
        surface: &str,
        ctx_profile: &ContextProfile,
    ) -> DictEntry {
        let best_kana = (!preferred_reading.is_empty())
            .then(|| w.kana.iter().find(|x| x.0 == preferred_reading))
            .flatten()
            .or_else(|| w.kana.iter().find(|x| x.1 && !x.2))
            .or_else(|| w.kana.iter().find(|x| !x.2))
            .or_else(|| w.kana.first());

        let reading = best_kana.map(|k| k.0.clone()).unwrap_or_default();
        let word = self.canonical_display_word(w, fallback);

        let is_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
        let mut other_forms = Vec::new();
        for (k, _, rare) in &w.kanji {
            if !*rare && k != &word {
                other_forms.push(DictForm {
                    word: k.clone(),
                    reading: reading.clone(),
                });
                if other_forms.len() >= 4 {
                    break;
                }
            }
        }
        // Also include alternate readings (e.g. いざなう / さそう) if not already primary
        for (r, _, rare) in &w.kana {
            if !*rare && r != &reading && other_forms.len() < 5 {
                other_forms.push(DictForm {
                    word: word.clone(),
                    reading: r.clone(),
                });
            }
        }

        // Statistical contextual sense ranking:
        // Bayesian JMdict rank prior + POS/transitivity + JMdict `info` triggers + domain `field` + Cross-Lingual Lesk!
        let mut context_note: Option<String> = None;
        let mut sense_refs: Vec<(i32, usize, &CompactSense, Option<String>)> = w
            .senses
            .iter()
            .enumerate()
            .map(|(idx, s)| {
                let (sc, note) = score_sense_contextual(
                    &word,
                    &reading,
                    s,
                    idx,
                    pos_hint,
                    sub_pos_hint,
                    before,
                    after,
                    surface,
                    ctx_profile,
                );
                (sc, idx, s, note)
            })
            .collect();
        sense_refs.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        if let Some((top_sc, _, _, top_note)) = sense_refs.first() {
            if *top_sc > 0 && top_note.is_some() {
                context_note = top_note.clone();
            }
        }

        let senses = sense_refs
            .into_iter()
            .take(8)
            .map(|(_, _, s, _)| {
                let mut pos_labels = Vec::new();
                for p in &s.pos {
                    let lbl = friendly_pos(p);
                    if !lbl.is_empty() && !pos_labels.contains(&lbl.to_string()) {
                        pos_labels.push(lbl.to_string());
                    }
                }
                DictSense {
                    pos: pos_labels,
                    defs: s.defs.clone(),
                    info: s.info.clone(),
                }
            })
            .collect();

        DictEntry {
            word,
            reading,
            is_common,
            jlpt: Vec::new(),
            senses,
            other_forms,
            pitch: Vec::new(),
            freq: None,
            mono_defs: Vec::new(),
            mono_source: None,
            mono_groups: Vec::new(),
            mono_comp_pct: None,
            mono_unknowns: Vec::new(),
            mono_ready: false,
            matched_phrase: None,
            context_note,
            inflection: Vec::new(),
            is_expression: false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DialectVClass {
    Any,
    SuruOnly,
    KuruOnly,
}

/// Expands colloquial Kansai/Western Japanese progressive verb endings (`〜とる` / `〜どる` / `〜よる`
/// and their past/te/negative/polite inflections) into ranked verb candidates so context-free
/// dictionary lookups agree with the parser (e.g. `しとる` -> `する`, `食べとる` -> `食べる`,
/// `やっとる` -> `やる`, `飲んどる` -> `飲む`) while strictly enforcing conjugation class so
/// `しとる` never leaks Godan-r homophones (`刷る`/`擦る`/`剃る`/`掏る`) and kanji `湿る` stays untouched.
fn append_colloq_dialect_candidates(
    sub: &str,
    out: &mut Vec<(String, DeinflectMode, DeinflectKind, DialectVClass)>,
) {
    let mut push_cand = |term: String, kind: DeinflectKind, vclass: DialectVClass| {
        if !term.is_empty()
            && !out
                .iter()
                .any(|(c, _, k, vc)| c == &term && *k == kind && *vc == vclass)
        {
            out.push((term, DeinflectMode::ColloqAux, kind, vclass));
        }
    };

    // 1. `〜とる` family (contracted `〜て + おる`: しとる, 食べとる, やっとる, 話しとる, 勉強しとる)
    const TORU_SUFFIXES: &[&str] = &[
        "とらんかった",
        "とりません",
        "とりました",
        "とらない",
        "とらへん",
        "とります",
        "とった",
        "とって",
        "とらん",
        "とる",
    ];
    for &suf in TORU_SUFFIXES {
        if let Some(stem) = sub.strip_suffix(suf) {
            if stem.is_empty() {
                continue;
            }
            if stem == "し" {
                push_cand("する".to_string(), DeinflectKind::Verb, DialectVClass::SuruOnly);
            } else if stem == "き" {
                push_cand("くる".to_string(), DeinflectKind::Verb, DialectVClass::KuruOnly);
                let expanded = format!("{}ている", stem);
                for (cand, mode, kind) in deinflect_multi(&expanded) {
                    if mode != DeinflectMode::Exact {
                        push_cand(cand, kind, DialectVClass::Any);
                    }
                }
            } else if stem == "来" {
                push_cand("来る".to_string(), DeinflectKind::Verb, DialectVClass::KuruOnly);
            } else {
                if let Some(noun_stem) = stem.strip_suffix('し') {
                    if !noun_stem.is_empty() && (has_kanji(noun_stem) || has_katakana(noun_stem)) {
                        push_cand(
                            noun_stem.to_string(),
                            DeinflectKind::Verb,
                            DialectVClass::SuruOnly,
                        );
                    }
                }
                let expanded = format!("{}ている", stem);
                for (cand, mode, kind) in deinflect_multi(&expanded) {
                    if mode != DeinflectMode::Exact {
                        push_cand(cand, kind, DialectVClass::Any);
                    }
                }
            }
            break;
        }
    }

    // 2. `〜どる` family (voiced contracted `〜で + おる` after `ん`/`い`: 飲んどる, 読んどる, 泳いどる)
    const DORU_SUFFIXES: &[&str] = &[
        "どらんかった",
        "どりません",
        "どりました",
        "どらない",
        "どらへん",
        "どります",
        "どった",
        "どって",
        "どらん",
        "どる",
    ];
    for &suf in DORU_SUFFIXES {
        if let Some(stem) = sub.strip_suffix(suf) {
            if !stem.is_empty() && (stem.ends_with('ん') || stem.ends_with('い')) {
                let expanded = format!("{}でいる", stem);
                for (cand, mode, kind) in deinflect_multi(&expanded) {
                    if mode != DeinflectMode::Exact {
                        push_cand(cand, kind, DialectVClass::Any);
                    }
                }
            }
            break;
        }
    }

    // 3. `〜よる` family (Kansai/Western progressive/inceptive `V-renyoukei + よる`: しよる, 食べよる, やりよる)
    const YORU_SUFFIXES: &[&str] = &[
        "よらんかった",
        "よりません",
        "よりました",
        "よらない",
        "よらへん",
        "よります",
        "よった",
        "よって",
        "よらん",
        "よる",
    ];
    for &suf in YORU_SUFFIXES {
        if let Some(stem) = sub.strip_suffix(suf) {
            if stem.is_empty() {
                continue;
            }
            if stem == "し" {
                push_cand("する".to_string(), DeinflectKind::Verb, DialectVClass::SuruOnly);
            } else if stem == "き" {
                push_cand("くる".to_string(), DeinflectKind::Verb, DialectVClass::KuruOnly);
            } else if stem == "来" {
                push_cand("来る".to_string(), DeinflectKind::Verb, DialectVClass::KuruOnly);
            } else if stem.chars().count() >= 2 || has_kanji(stem) {
                let last_ok = stem.chars().last().map_or(false, |c| {
                    "いきしちにひみりぎじぢびぴえけせてねへめれげぜでべぺ".contains(c)
                        || ('\u{4E00}'..='\u{9FFF}').contains(&c)
                });
                if last_ok {
                    let expanded = format!("{}ます", stem);
                    for (cand, mode, kind) in deinflect_multi(&expanded) {
                        if mode != DeinflectMode::Exact {
                            push_cand(cand, kind, DialectVClass::Any);
                        }
                    }
                }
            }
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn test_kansai_dialect_progressive_lookup_ranks_verb_over_shimeru() {
        let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("data/jmdict-eng.json");
        if !p.is_file() {
            return;
        }
        let dict = LocalJmDict::load_from_file(&p).expect("load jmdict-eng.json");

        // JB-003: Context-free lookup on Kansai `しとる` puts `する` #1 (never `湿る` or Godan `刷る`/`擦る`)
        let res_shitoru = dict.lookup_contextual(
            &LookupContext {
                surface: "しとる",
                ..Default::default()
            },
            None,
            None,
        );
        assert!(!res_shitoru.entries.is_empty(), "Expected entries for しとる");
        assert_eq!(
            res_shitoru.entries[0].word, "する",
            "Context-free しとる must rank する #1, got {:?}",
            res_shitoru.entries.iter().map(|e| &e.word).collect::<Vec<_>>()
        );
        assert!(
            res_shitoru
                .entries
                .iter()
                .all(|e| !matches!(e.word.as_str(), "刷る" | "摺る" | "擦る" | "剃る" | "掏る")),
            "しとる must not leak Godan-r homophones: {:?}",
            res_shitoru.entries.iter().map(|e| &e.word).collect::<Vec<_>>()
        );

        // Other Kansai `〜とる`/`〜どる`/`〜よる` forms also resolve cleanly to their verb lemmas
        for (surf, expected) in [
            ("食べとる", "食べる"),
            ("やっとる", "やる"),
            ("飲んどる", "飲む"),
            ("しよる", "する"),
        ] {
            let res = dict.lookup_contextual(
                &LookupContext {
                    surface: surf,
                    ..Default::default()
                },
                None,
                None,
            );
            assert_eq!(
                res.entries.first().map(|e| e.word.as_str()),
                Some(expected),
                "Expected {} -> {}, got {:?}",
                surf,
                expected,
                res.entries.iter().map(|e| &e.word).collect::<Vec<_>>()
            );
        }

        // True wetness forms `湿る` / `湿っている` still resolve cleanly to `湿る` #1
        for surf in ["湿る", "湿っている"] {
            let res = dict.lookup_contextual(
                &LookupContext {
                    surface: surf,
                    ..Default::default()
                },
                None,
                None,
            );
            assert_eq!(
                res.entries.first().map(|e| e.word.as_str()),
                Some("湿る"),
                "Expected {} -> 湿る, got {:?}",
                surf,
                res.entries.iter().map(|e| &e.word).collect::<Vec<_>>()
            );
        }
    }
}
