use super::*;

impl LocalJmDict {
    /// Converts ASCII romaji (Hepburn + Kunrei + `n'` + geminate `っ`) into hiragana.
    /// Returns `None` if the input contains unconvertible non-romaji English consonant clusters.
    pub fn romaji_to_hiragana(input: &str) -> Option<String> {
        let s: String = input
            .trim()
            .to_ascii_lowercase()
            .chars()
            .filter(|c| !c.is_ascii_whitespace())
            .collect();
        if s.is_empty() || !s.bytes().all(|b| b.is_ascii_alphabetic() || b == b'\'' || b == b'-') {
            return None;
        }
        const TABLE: &[(&str, &str)] = &[
            ("ltsu", "っ"), ("xtsu", "っ"),
            ("sha", "しゃ"), ("shu", "しゅ"), ("sho", "しょ"), ("shi", "し"),
            ("cha", "ちゃ"), ("chu", "ちゅ"), ("cho", "ちょ"), ("chi", "ち"),
            ("tsu", "つ"), ("dzu", "づ"),
            ("kya", "きゃ"), ("kyu", "きゅ"), ("kyo", "きょ"),
            ("gya", "ぎゃ"), ("gyu", "ぎゅ"), ("gyo", "ぎょ"),
            ("sya", "しゃ"), ("syu", "しゅ"), ("syo", "しょ"),
            ("zya", "じゃ"), ("zyu", "じゅ"), ("zyo", "じょ"),
            ("jya", "じゃ"), ("jyu", "じゅ"), ("jyo", "じょ"),
            ("tya", "ちゃ"), ("tyu", "ちゅ"), ("tyo", "ちょ"),
            ("cya", "ちゃ"), ("cyu", "ちゅ"), ("cyo", "ちょ"),
            ("dya", "ぢゃ"), ("dyu", "ぢゅ"), ("dyo", "ぢょ"),
            ("nya", "にゃ"), ("nyu", "にゅ"), ("nyo", "にょ"),
            ("hya", "ひゃ"), ("hyu", "ひゅ"), ("hyo", "ひょ"),
            ("bya", "びゃ"), ("byu", "びゅ"), ("byo", "びょ"),
            ("pya", "ぴゃ"), ("pyu", "ぴゅ"), ("pyo", "ぴょ"),
            ("mya", "みゃ"), ("myu", "みゅ"), ("myo", "みょ"),
            ("rya", "りゃ"), ("ryu", "りゅ"), ("ryo", "りょ"),
            ("fya", "ふゃ"), ("fyu", "ふゅ"), ("fyo", "ふょ"),
            ("vya", "ゔゃ"), ("vyu", "ゔゅ"), ("vyo", "ゔょ"),
            ("xtu", "っ"), ("ltu", "っ"),
            ("xya", "ゃ"), ("xyu", "ゅ"), ("xyo", "ょ"),
            ("lya", "ゃ"), ("lyu", "ゅ"), ("lyo", "ょ"),
            ("xa", "ぁ"), ("xi", "ぃ"), ("xu", "ぅ"), ("xe", "ぇ"), ("xo", "ぉ"),
            ("la", "ぁ"), ("li", "ぃ"), ("lu", "ぅ"), ("le", "ぇ"), ("lo", "ぉ"),
            ("ka", "か"), ("ki", "き"), ("ku", "く"), ("ke", "け"), ("ko", "こ"),
            ("ga", "が"), ("gi", "ぎ"), ("gu", "ぐ"), ("ge", "げ"), ("go", "ご"),
            ("sa", "さ"), ("si", "し"), ("su", "す"), ("se", "せ"), ("so", "そ"),
            ("za", "ざ"), ("zi", "じ"), ("zu", "ず"), ("ze", "ぜ"), ("zo", "ぞ"),
            ("ja", "じゃ"), ("ji", "じ"), ("ju", "じゅ"), ("je", "じぇ"), ("jo", "じょ"),
            ("ta", "た"), ("ti", "ち"), ("tu", "つ"), ("te", "て"), ("to", "と"),
            ("da", "だ"), ("di", "ぢ"), ("du", "づ"), ("de", "で"), ("do", "ど"),
            ("na", "な"), ("ni", "に"), ("nu", "ぬ"), ("ne", "ね"), ("no", "の"),
            ("ha", "は"), ("hi", "ひ"), ("hu", "ふ"), ("he", "へ"), ("ho", "ほ"),
            ("fa", "ふぁ"), ("fi", "ふぃ"), ("fu", "ふ"), ("fe", "ふぇ"), ("fo", "ふぉ"),
            ("ba", "ば"), ("bi", "び"), ("bu", "ぶ"), ("be", "べ"), ("bo", "ぼ"),
            ("pa", "ぱ"), ("pi", "ぴ"), ("pu", "ぷ"), ("pe", "ぺ"), ("po", "ぽ"),
            ("ma", "ま"), ("mi", "み"), ("mu", "む"), ("me", "め"), ("mo", "も"),
            ("ya", "や"), ("yu", "ゆ"), ("yo", "よ"),
            ("ra", "ら"), ("ri", "り"), ("ru", "る"), ("re", "れ"), ("ro", "ろ"),
            ("wa", "わ"), ("wi", "うぃ"), ("we", "うぇ"), ("wo", "を"),
            ("va", "ゔぁ"), ("vi", "ゔぃ"), ("vu", "ゔ"), ("ve", "ゔぇ"), ("vo", "ゔぉ"),
            ("nn", "ん"), ("n'", "ん"),
            ("a", "あ"), ("i", "い"), ("u", "う"), ("e", "え"), ("o", "お"),
            ("-", "ー"),
        ];
        let b = s.as_bytes();
        let mut out = String::with_capacity(s.len() * 2);
        let mut i = 0;
        while i < b.len() {
            // Geminate consonant -> っ (e.g. kk, tt, ss, pp, cc, tch -> っ + ch)
            if i + 2 < b.len() && &s[i..i + 3] == "tch" {
                out.push('っ');
                i += 1;
                continue;
            }
            if i + 1 < b.len()
                && b[i] == b[i + 1]
                && b[i].is_ascii_alphabetic()
                && !matches!(b[i], b'a' | b'i' | b'u' | b'e' | b'o' | b'n')
            {
                out.push('っ');
                i += 1;
                continue;
            }
            // Syllabic `n` before consonant (not vowel/y) or end of string
            if b[i] == b'n' {
                if i + 1 == b.len() {
                    out.push('ん');
                    i += 1;
                    continue;
                }
                let nx = b[i + 1];
                if nx == b'\'' {
                    out.push('ん');
                    i += 2;
                    continue;
                }
                if !matches!(nx, b'a' | b'i' | b'u' | b'e' | b'o' | b'y' | b'n') {
                    out.push('ん');
                    i += 1;
                    continue;
                }
            }
            let rest = &s[i..];
            let mut matched = false;
            for &(rom, kana) in TABLE {
                if rest.starts_with(rom) {
                    out.push_str(kana);
                    i += rom.len();
                    matched = true;
                    break;
                }
            }
            if !matched {
                return None;
            }
        }
        if out.is_empty() { None } else { Some(out) }
    }

    /// Instant (<5ms) Dictionary Studio search across all 219k JMdict entries.
    /// Supports kanji, hiragana, katakana, romaji, Sudachi-deinflected lemmas, AND English glosses!
    pub fn search_dictionary(
        &self,
        raw_query: &str,
        extra_lemmas: &[String],
        freq: Option<&FreqStore>,
        limit: usize,
    ) -> Vec<DictEntry> {
        let q = raw_query.trim();
        if q.is_empty() {
            return Vec::new();
        }
        let max_out = limit.clamp(1, 80);
        let q_lower = q.to_ascii_lowercase();
        let q_hira = katakana_to_hiragana_str(q);
        let romaji_hira = if q.is_ascii() {
            Self::romaji_to_hiragana(q)
        } else {
            None
        };
        let is_ascii_query = q.is_ascii();

        // Accumulate best score per word ID
        let mut best_scores: HashMap<u32, i32> = HashMap::with_capacity(256);
        let mut bump = |id: u32, sc: i32| {
            best_scores
                .entry(id)
                .and_modify(|e| {
                    if sc > *e {
                        *e = sc;
                    }
                })
                .or_insert(sc);
        };

        // 1. Exact kanji/kana matches for raw query, hiragana form, Sudachi deinflected lemmas, and romaji->hiragana.
        // Avoid boosting rare ateji kanji aliases (e.g. `留` -> `ルーブル`) ahead of real kanji headwords & compounds!
        for id in self.get_ids_flex(q) {
            let is_rare_ateji_only = self.words.get(id as usize).is_some_and(|w| {
                let any_exact_nonrare_kanji = w.kanji.iter().any(|(k, _, rare)| k == q && !*rare);
                let any_exact_kana = w.kana.iter().any(|(r, _, _)| r == q || r == &q_hira);
                let has_rare_kanji_match = w.kanji.iter().any(|(k, _, rare)| k == q && *rare);
                has_rare_kanji_match && !any_exact_nonrare_kanji && !any_exact_kana
            });
            bump(id, if is_rare_ateji_only { 150 } else { 420 });
        }
        if q_hira != q {
            for id in self.get_ids(&q_hira) {
                bump(id, 405);
            }
        }
        for lem in extra_lemmas {
            let l = lem.trim();
            if !l.is_empty() && l != q {
                for id in self.get_ids_flex(l) {
                    bump(id, 390);
                }
            }
        }
        if let Some(ref rh) = romaji_hira {
            for id in self.get_ids(rh) {
                bump(id, 380);
            }
        }

        // 2. O(log N) Prefix search across Japanese headwords & hiragana-normalized readings (fallback substring only if sparse!)
        let jp_needle = if !is_ascii_query {
            Some((q, q_hira.as_str()))
        } else {
            romaji_hira.as_deref().map(|r| (r, r))
        };
        if let Some((needle_raw, needle_hira)) = jp_needle {
            let n_chars = needle_hira.chars().count();
            if n_chars >= 1 {
                let score_jp_candidate = |id: u32, bump_fn: &mut dyn FnMut(u32, i32)| {
                    let Some(w) = self.words.get(id as usize) else { return };
                    let mut hit_sc: i32 = 0;
                    for (k, common, rare) in &w.kanji {
                        if k == needle_raw {
                            hit_sc = hit_sc.max(if *common { 430 } else if *rare { 150 } else { 400 });
                        } else if k.starts_with(needle_raw) {
                            let len_diff = (k.chars().count().saturating_sub(n_chars)) as i32;
                            hit_sc = hit_sc.max(260 - len_diff.min(10) * 8 + if *common { 28 } else { 0 });
                        } else if k.contains(needle_raw) {
                            let len_diff = (k.chars().count().saturating_sub(n_chars)) as i32;
                            hit_sc = hit_sc.max(165 - len_diff.min(10) * 5 + if *common { 24 } else { 0 });
                        }
                    }
                    for (r, common, rare) in &w.kana {
                        let r_hira = if has_katakana(r) { katakana_to_hiragana_str(r) } else { String::new() };
                        let r_cmp = if r_hira.is_empty() { r.as_str() } else { r_hira.as_str() };
                        if r == needle_raw || r_cmp == needle_hira {
                            hit_sc = hit_sc.max(if *common { 415 } else if *rare { 340 } else { 385 });
                        } else if r_cmp.starts_with(needle_hira) && n_chars >= 2 {
                            let len_diff = (r_cmp.chars().count().saturating_sub(n_chars)) as i32;
                            hit_sc = hit_sc.max(230 - len_diff.min(10) * 8 + if *common { 24 } else { 0 });
                        }
                    }
                    if hit_sc > 0 {
                        bump_fn(id, hit_sc);
                    }
                };

                if !self.jp_prefix_index.is_empty() {
                    let mut pfx_hits = 0usize;
                    let mut scan_prefix = |pfx: &str, cap: usize| {
                        if pfx.is_empty() { return; }
                        let start = self.jp_prefix_index.partition_point(|(k, _)| k.as_str() < pfx);
                        let mut scanned = 0usize;
                        for (k, id) in &self.jp_prefix_index[start..] {
                            if !k.starts_with(pfx) {
                                break;
                            }
                            score_jp_candidate(*id, &mut bump);
                            pfx_hits += 1;
                            scanned += 1;
                            if scanned >= cap {
                                break;
                            }
                        }
                    };
                    scan_prefix(needle_raw, 1200);
                    if needle_hira != needle_raw {
                        scan_prefix(needle_hira, 1200);
                    }
                    // O(1) single-kanji inverted index: ensures EVERY kanji (including bound/non-initial kanji like 昧/躇/曜/眺)
                    // immediately surfaces all compounds containing it, ranked by frequency!
                    if n_chars == 1 {
                        if let Some(ch) = needle_raw.chars().next() {
                            if ('\u{4E00}'..='\u{9FFF}').contains(&ch) {
                                if let Some(ids) = self.kanji_char_index.get(&ch) {
                                    for &id in ids.iter().take(2400) {
                                        score_jp_candidate(id, &mut bump);
                                    }
                                } else if pfx_hits < max_out {
                                    for (idx, w) in self.words.iter().enumerate() {
                                        if w.kanji.iter().any(|(k, _, _)| k.contains(ch)) {
                                            score_jp_candidate(idx as u32, &mut bump);
                                        }
                                    }
                                }
                            }
                        }
                    } else if pfx_hits < max_out && n_chars >= 2 {
                        // All prefixes were scored (the scan cap is above max_out).
                        // For any remaining infix hit, every query character except
                        // its last must be an interior character of the kanji form.
                        let mut chars = needle_raw.chars();
                        chars.next_back();
                        let ids = chars
                            .map(|ch| self.jp_interior.get(&ch).map_or(&[][..], Vec::as_slice))
                            .min_by_key(|ids| ids.len())
                            .unwrap_or_default();
                        for &id in ids {
                            let w = &self.words[id as usize];
                            if w.kanji.iter().any(|(k, _, _)| k.contains(needle_raw)) {
                                score_jp_candidate(id, &mut bump);
                            }
                        }
                    }
                } else {
                    for idx in 0..self.words.len() {
                        score_jp_candidate(idx as u32, &mut bump);
                    }
                }
            }
        }

        // 3. Indexed English gloss search when query is ASCII (e.g. "delete", "mountain", "beautiful girl")
        if is_ascii_query && q_lower.len() >= 2 {
            let terms: Vec<&str> = q_lower
                .split(|c: char| !c.is_ascii_alphanumeric())
                .filter(|t| t.len() >= 2)
                .collect();
            let to_prefixed = format!("to {}", q_lower);
            let score_en_candidate = |id: u32, bump_fn: &mut dyn FnMut(u32, i32)| {
                let Some(w) = self.words.get(id as usize) else { return };
                let mut eng_sc: i32 = 0;
                for (s_idx, s) in w.senses.iter().enumerate() {
                    let sense_pen = (s_idx as i32).min(4) * 10;
                    for d in &s.defs {
                        let dl = d.to_ascii_lowercase();
                        if dl == q_lower || dl == to_prefixed {
                            eng_sc = eng_sc.max(365 - sense_pen);
                        } else if dl.starts_with(&q_lower)
                            && dl.as_bytes().get(q_lower.len()).map_or(true, |&b| !b.is_ascii_alphanumeric())
                        {
                            eng_sc = eng_sc.max(305 - sense_pen);
                        } else if dl.starts_with(&to_prefixed)
                            && dl.as_bytes().get(to_prefixed.len()).map_or(true, |&b| !b.is_ascii_alphanumeric())
                        {
                            eng_sc = eng_sc.max(300 - sense_pen);
                        } else if let Some(pos) = dl.find(&q_lower) {
                            let left_ok = pos == 0 || !dl.as_bytes()[pos - 1].is_ascii_alphanumeric();
                            let right_ok = pos + q_lower.len() >= dl.len()
                                || !dl.as_bytes()[pos + q_lower.len()].is_ascii_alphanumeric();
                            if left_ok && right_ok {
                                eng_sc = eng_sc.max(245 - sense_pen);
                            } else if q_lower.len() >= 4 {
                                eng_sc = eng_sc.max(155 - sense_pen);
                            }
                        } else if terms.len() >= 2 && terms.iter().all(|t| dl.contains(t)) {
                            eng_sc = eng_sc.max(210 - sense_pen);
                        }
                    }
                    if eng_sc >= 355 {
                        break;
                    }
                }
                if eng_sc > 0 {
                    bump_fn(id, eng_sc);
                }
            };

            let mut used_en_index = false;
            if !self.en_word_index.is_empty() && !terms.is_empty() {
                // Gather posting lists for all query terms and intersect (smallest list first!)
                let mut lists: Vec<&[u32]> = Vec::with_capacity(terms.len());
                let mut all_found = true;
                for &t in &terms {
                    if let Some(ids) = self.en_word_index.get(t) {
                        lists.push(ids.as_slice());
                    } else {
                        all_found = false;
                        break;
                    }
                }
                if all_found && !lists.is_empty() {
                    lists.sort_by_key(|l| l.len());
                    if lists.len() == 1 {
                        for &id in lists[0] {
                            score_en_candidate(id, &mut bump);
                        }
                    } else {
                        let rest: Vec<HashSet<u32>> = lists[1..]
                            .iter()
                            .map(|l| l.iter().copied().collect())
                            .collect();
                        for &id in lists[0] {
                            if rest.iter().all(|s| s.contains(&id)) {
                                score_en_candidate(id, &mut bump);
                            }
                        }
                    }
                    used_en_index = true;
                } else {
                    // Every match (full phrase or all terms) must contain every
                    // ASCII pair of these terms inside a gloss token. Use the
                    // smallest posting, then verify with the existing scorer.
                    let longest = *terms.iter().max_by_key(|t| t.len()).unwrap();
                    let term_ids = longest.as_bytes().windows(2)
                        .map(|pair| self.en_pairs.get(pair).map_or(&[][..], Vec::as_slice))
                        .min_by_key(|ids| ids.len())
                        .unwrap_or_default();
                    let mut cand_ids = Vec::new();
                    if terms.len() == 1 && q_lower.len() >= 3 {
                        for &i in term_ids {
                            let k = &self.en_terms[i as usize];
                            if k.starts_with(terms[0]) {
                                cand_ids.extend_from_slice(&self.en_word_index[k]);
                                if cand_ids.len() >= 3000 {
                                    break;
                                }
                            }
                        }
                    }
                    // Preserve the substring fallback only for missing prefixes.
                    if cand_ids.is_empty() {
                        for &i in term_ids {
                            let k = &self.en_terms[i as usize];
                            if k.contains(longest) {
                                cand_ids.extend_from_slice(&self.en_word_index[k]);
                            }
                        }
                    }
                    cand_ids.sort_unstable();
                    cand_ids.dedup();
                    for id in cand_ids {
                        score_en_candidate(id, &mut bump);
                    }
                    used_en_index = true;
                }
            }
            if !used_en_index {
                for idx in 0..self.words.len() {
                    score_en_candidate(idx as u32, &mut bump);
                }
            }
        }

        // 4. Score final ranking using JMdict commonness + JPDB/BCCWJ frequency + non-archaic priority!
        let mut ranked: Vec<(i32, u32)> = best_scores
            .into_iter()
            .filter_map(|(id, base_sc)| {
                let w = self.words.get(id as usize)?;
                let mut sc = base_sc;
                let is_common = w.kanji.iter().any(|x| x.1) || w.kana.iter().any(|x| x.1);
                let all_arch = w.senses.iter().all(|s| s.arch_or_obs);
                if is_common {
                    sc += 34;
                }
                if all_arch {
                    sc -= 75;
                }
                let head = self.canonical_display_word(w, q);
                let read = w.kana.first().map(|k| k.0.as_str()).unwrap_or("");
                if let Some(f) = freq {
                    if let Some(wf) = f.lookup(&head, read) {
                        let best_rank = match (wf.jpdb, wf.bccwj) {
                            (Some(j), Some(b)) => j.min(b),
                            (Some(j), None) => j,
                            (None, Some(b)) => b,
                            (None, None) => 999_999,
                        };
                        if best_rank <= 1_500 {
                            sc += 48;
                        } else if best_rank <= 5_000 {
                            sc += 36;
                        } else if best_rank <= 15_000 {
                            sc += 24;
                        } else if best_rank <= 40_000 {
                            sc += 12;
                        }
                    }
                }
                Some((sc, id))
            })
            .collect();

        ranked.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

        let empty_ctx = ContextProfile::default();
        let mut seen: HashSet<(String, String)> = HashSet::new();
        let mut out: Vec<DictEntry> = Vec::with_capacity(max_out);
        for (_sc, id) in ranked {
            if out.len() >= max_out {
                break;
            }
            let Some(w) = self.words.get(id as usize) else { continue };
            let entry = self.to_dict_entry_contextual(w, q, "", "", "", "", "", q, &empty_ctx);
            if seen.insert((entry.word.clone(), entry.reading.clone())) {
                out.push(entry);
            }
        }
        out
    }

    /// Builds a clean standalone `DictEntry` for a known/canonical headword (for Dictionary Studio browse & detail).
    /// Decompose compound verbs (e.g. 取り込む -> 取る + 込む, 思い出す -> 思う + 出す, 巻き込む -> 巻く + 込む)
    /// and multi-kanji compounds (e.g. 図書館 -> 図書 + 館) into inspectable sub-elements for the hover popup!
    pub fn decompose_compound(
        &self,
        word: &str,
        freq: Option<&FreqStore>,
    ) -> Vec<serde_json::Value> {
        let chars: Vec<char> = word.chars().collect();
        if chars.len() < 3 || !has_kanji(word) {
            return Vec::new();
        }
        let mk_item = |surf: &str, e: &DictEntry| -> serde_json::Value {
            let gloss = e
                .senses
                .first()
                .map(|s| s.defs.iter().take(2).cloned().collect::<Vec<_>>().join("; "))
                .unwrap_or_default();
            serde_json::json!({
                "surface": surf,
                "lemma": e.word,
                "reading": e.reading,
                "gloss": gloss,
            })
        };

        let is_verb_entry = |e: &DictEntry| -> bool {
            e.senses.iter().any(|s| {
                s.pos.iter().any(|p| {
                    let pl = p.to_ascii_lowercase();
                    pl.contains("verb") || pl.starts_with('v')
                })
            })
        };
        let is_ichidan_entry = |e: &DictEntry| -> bool {
            e.senses.iter().any(|s| {
                s.pos.iter().any(|p| {
                    let pl = p.to_ascii_lowercase();
                    pl.contains("ichidan") || pl.starts_with("v1")
                })
            })
        };

        // 1. V1 + V2 compound verb decomposition (checks every split point where right is a real verb/suffix
        //    and left is a valid verb ren'youkei stem or noun/adj stem in JMdict!)
        for split in 1..chars.len() {
            let left: String = chars[..split].iter().collect();
            let right: String = chars[split..].iter().collect();
            if right.chars().count() < 2 {
                continue;
            }
            // Never mistake verb okurigana (e.g. `生 + ける` in `生ける` or `食 + べる`) for a compound verb (`生 + 蹴る`)!
            if left.chars().count() == 1 && !has_kanji(&right) {
                continue;
            }
            // Never mistake pure-kana emphatic geminate prefixes (`くっ` in `くっ付く`, `ぶっ` in `ぶっ壊す`, `ひっ` in `ひっかかる`)
            // for an unrelated godan sokuonbin verb stem (e.g., `くっ -> 食う`)!
            if !has_kanji(&left) && left.ends_with('っ') {
                continue;
            }
            // Right side must be an exact JMdict verb (or common >=2-char kanji noun/word)
            let right_entry = self.lookup_exact_best(&right, "", freq).filter(|e| {
                is_verb_entry(e) || (has_kanji(&right) && right.chars().count() >= 2 && has_kanji(&left))
            });
            let Some(re) = right_entry else { continue };
            let right_is_verb = is_verb_entry(&re);

            // Resolve left side: exact word OR verb ren'youkei stem (取り -> 取る, 巻き -> 巻く, 思い -> 思う, 見 -> 見る, 落ち -> 落ちる, 受け -> 受ける)
            let mut left_entry: Option<DictEntry> = None;
            if right_is_verb {
                // First try verb stems via deinflect_multi (handles godan -i stems like 取り/巻き/思い AND ichidan stems like 受け/落ち/見!)
                for (cand, mode, kind) in deinflect_multi(&left) {
                    if mode == DeinflectMode::Exact && left.chars().count() == 1 {
                        // Single-kanji ichidan stem like 見 (見る) or 出 (出る)
                        let ichi = format!("{}る", left);
                        if let Some(e) = self.lookup_exact_best(&ichi, "", freq) {
                            if is_ichidan_entry(&e) {
                                left_entry = Some(e);
                                break;
                            }
                        }
                    }
                    if matches!(mode, DeinflectMode::Stem | DeinflectMode::Conjugated)
                        || matches!(kind, DeinflectKind::Verb | DeinflectKind::VerbGodan | DeinflectKind::VerbIchidan)
                    {
                        if let Some(e) = self.lookup_exact_best(&cand, "", freq) {
                            if is_verb_entry(&e) {
                                left_entry = Some(e);
                                break;
                            }
                        }
                    }
                }
                // Explicit ren'youkei -> godan u-row fallback (e.g. 取り -> 取る, 引き -> 引く, 飛び -> 飛ぶ, 押し -> 押す, 立ち -> 立つ, 思い -> 思う, 巻き -> 巻く)
                if left_entry.is_none() {
                    if let Some(last_c) = left.chars().last() {
                        let base_u = match last_c {
                            'り' => Some('る'),
                            'き' => Some('く'),
                            'ぎ' => Some('ぐ'),
                            'し' => Some('す'),
                            'ち' => Some('つ'),
                            'に' => Some('ぬ'),
                            'び' => Some('ぶ'),
                            'み' => Some('む'),
                            'い' => Some('う'),
                            _ => None,
                        };
                        if let Some(u_ch) = base_u {
                            let prefix: String = left.chars().take(left.chars().count() - 1).collect();
                            let godan_cand = format!("{}{}", prefix, u_ch);
                            if let Some(e) = self.lookup_exact_best(&godan_cand, "", freq) {
                                if is_verb_entry(&e) {
                                    left_entry = Some(e);
                                }
                            }
                        }
                        if left_entry.is_none() {
                            let ichi_cand = format!("{}る", left);
                            if let Some(e) = self.lookup_exact_best(&ichi_cand, "", freq) {
                                if is_ichidan_entry(&e) {
                                    left_entry = Some(e);
                                }
                            }
                        }
                    }
                }
            }
            if left_entry.is_none() && (left.chars().count() >= 2 || has_kanji(&left)) {
                left_entry = self.lookup_exact_best(&left, "", freq);
            }
            if let Some(le) = left_entry {
                if le.word != word && re.word != word {
                    return vec![mk_item(&left, &le), mk_item(&right, &re)];
                }
            }
        }
        Vec::new()
    }

    pub fn lookup_exact_best(&self, word: &str, preferred_reading: &str, freq: Option<&FreqStore>) -> Option<DictEntry> {
        let w_trim = word.trim();
        if w_trim.is_empty() {
            return None;
        }
        let ids = self.get_ids_flex(w_trim);
        if ids.is_empty() {
            return None;
        }
        let empty_ctx = ContextProfile::default();
        let mut best: Option<(i32, DictEntry)> = None;
        for id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            let mut sc: i32 = 0;
            if w.kanji.iter().any(|(k, c, _)| k == w_trim && *c) {
                sc += 120;
            } else if w.kanji.iter().any(|(k, _, _)| k == w_trim) {
                sc += 95;
            }
            if !preferred_reading.is_empty() && w.kana.iter().any(|(r, _, _)| r == preferred_reading) {
                sc += 80;
            }
            if w.kana.iter().any(|(r, c, _)| r == w_trim && *c) {
                sc += 100;
            }
            if w.senses.iter().all(|s| s.arch_or_obs) {
                sc -= 60;
            }
            let entry = self.to_dict_entry_contextual(w, w_trim, preferred_reading, "", "", "", "", w_trim, &empty_ctx);
            if entry.word == w_trim {
                sc += 45;
            }
            if let Some(f) = freq {
                if let Some(r) = f.jpdb_rank_with_reading(&entry.word, &entry.reading) {
                    if r <= 5_000 { sc += 25; } else if r <= 20_000 { sc += 12; }
                }
            }
            if best.as_ref().map_or(true, |(bs, _)| sc > *bs) {
                best = Some((sc, entry));
            }
        }
        best.map(|(_, e)| e)
    }

    /// Yomitan-faithful JMdict POS condition flags (`v1`, `v5`, `vk`, `vs`, `vz`, `adj-i`)
    /// matching `crate::yomitan_rules::COND_*`.
    fn yomitan_entry_conditions(senses: &[CompactSense]) -> u32 {
        use crate::yomitan_rules::*;
        let mut flags: u32 = 0;
        for s in senses {
            if s.arch_or_obs {
                continue;
            }
            for p in &s.pos {
                match p.as_str() {
                    "v1" | "v1-s" => flags |= COND_V1,
                    "vk" => flags |= COND_VK,
                    "vs" | "vs-i" | "vs-s" | "vs-c" => flags |= COND_VS,
                    "vz" => flags |= COND_VZ,
                    "adj-i" | "adj-ix" => flags |= COND_ADJ_I,
                    _ if p.starts_with("v5") => flags |= COND_V5,
                    _ => {}
                }
            }
        }
        flags
    }

    /// Yomitan-faithful exact dictionary lookup with full 22-condition POS validation,
    /// rare/secondary-kanji detection, reading compatibility, and JPDB/BCCWJ frequency rank.
    pub fn lookup_yomitan_term(
        &self,
        term: &str,
        cond_mask: u32,
        reading_hint: &str,
        pos_hint: &str,
        freq: Option<&FreqStore>,
    ) -> Vec<crate::deinflect::YomitanTermHit> {
        let w_trim = term.trim();
        if w_trim.is_empty() {
            return Vec::new();
        }
        let ids = self.get_ids(w_trim);
        if ids.is_empty() {
            return Vec::new();
        }
        let empty_ctx = ContextProfile::default();
        let term_has_kanji = has_kanji(w_trim);
        let read_hint_hira = katakana_to_hiragana_str(reading_hint.trim());
        let mut out: Vec<crate::deinflect::YomitanTermHit> = Vec::new();

        for id in ids {
            let Some(w) = self.words.get(id as usize) else { continue };
            let entry_conds = Self::yomitan_entry_conditions(&w.senses);
            if cond_mask != 0 && (cond_mask & entry_conds) == 0 {
                continue;
            }

            let all_pos: Vec<String> = w.senses.iter().flat_map(|s| s.pos.iter().cloned()).collect();
            let is_classical_only = all_pos.iter().any(|p| p.starts_with("v2") || p.starts_with("v4") || p == "adj-ku" || p == "adj-shiku")
                && !all_pos.iter().any(|p| p.starts_with("v1") || p.starts_with("v5") || p == "adj-i");
            let is_archaic_only = w.senses.iter().all(|s| s.arch_or_obs) || is_classical_only;
            let entry_is_common = w.kanji.iter().any(|(_, c, _)| *c) || w.kana.iter().any(|(_, c, _)| *c);
            let has_lexical_adv_pos = w.senses.iter().any(|s| {
                !s.arch_or_obs && s.pos.iter().any(|p| matches!(p.as_str(), "adv" | "adv-to" | "pn" | "conj"))
            });
            let is_expression = !has_lexical_adv_pos
                && w.senses.iter().any(|s| !s.arch_or_obs && s.pos.iter().any(|p| p == "exp"));

            // Determine exact-form quality (primary vs rare/obscure secondary kanji/kana)
            let mut is_rare_form = false;
            let mut exact_primary = false;
            if term_has_kanji {
                if let Some((kidx, (_, kc, kr))) = w.kanji.iter().enumerate().find(|(_, (k, _, _))| k == w_trim) {
                    if *kr {
                        is_rare_form = true;
                    } else if *kc || kidx == 0 {
                        exact_primary = true;
                    } else if !entry_is_common {
                        // Secondary uncommon kanji on an uncommon entry (e.g. `説明し` on `説き明かし`)
                        is_rare_form = true;
                    }
                }
            } else if let Some((ridx, (_, rc, rr))) = w.kana.iter().enumerate().find(|(_, (r, _, _))| r == w_trim) {
                if *rr {
                    is_rare_form = true;
                } else if *rc || ridx == 0 {
                    exact_primary = true;
                }
            }

            let entry = self.to_dict_entry_contextual(w, w_trim, "", "", pos_hint, &read_hint_hira, "", w_trim, &empty_ctx);

            // Check reading compatibility against Sudachi's contextual reading hint (if supplied):
            // - For uninflected lookups (`cond_mask == 0`), compare exact/phonological reading (`今[いま]` vs `今[こん]`, `訳[わけ]` vs `訳[やく]`).
            // - For inflected verb/adjective lookups (`cond_mask != 0`), compare the uninflected dictionary stem
            //   (dropping the final inflecting mora of `rh`, e.g. `わかる`/`わかつ` -> `わか`, `たすける` -> `たすけ`,
            //   `いく` -> `い` vs `おこなう` -> `おこな`, `にくい` -> `にく` vs `かたい` -> `かた`) so all Godan/Ichidan
            //   conjugation rows (`促音便` `る/つ/う -> っ`, `て/た`, `ない`, etc.) match symmetrically and JPDB frequency breaks ties!
            let reading_match = if read_hint_hira.is_empty() {
                false
            } else if cond_mask == 0 {
                w.kana.iter().any(|(r, _, _)| {
                    let rh = katakana_to_hiragana_str(r);
                    rh == read_hint_hira || readings_phonologically_compatible(&read_hint_hira, &rh)
                })
            } else {
                w.kana.iter().any(|(r, _, _)| {
                    let rh = katakana_to_hiragana_str(r);
                    if rh == read_hint_hira || readings_phonologically_compatible(&read_hint_hira, &rh) {
                        return true;
                    }
                    let r_chars: Vec<char> = rh.chars().collect();
                    if r_chars.len() >= 2 {
                        let stem: String = r_chars[..r_chars.len() - 1].iter().collect();
                        if read_hint_hira.starts_with(&stem) {
                            return true;
                        }
                        // Handle `来る` (`くる` -> `き`/`こ`) and `する` (`する` -> `し`/`せ`/`さ`)
                        if rh == "くる" && (read_hint_hira.starts_with('き') || read_hint_hira.starts_with('こ')) {
                            return true;
                        }
                        if rh == "する" && (read_hint_hira.starts_with('し') || read_hint_hira.starts_with('せ') || read_hint_hira.starts_with('さ')) {
                            return true;
                        }
                    }
                    false
                })
            };

            let pos_bonus = if pos_hint.is_empty() { 0 } else { pos_hint_bonus(pos_hint, &all_pos) };
            let is_uk_entry = w.senses.iter().any(|s| s.uk) || w.kanji.is_empty();

            let freq_rank = freq
                .map(|f| f.headword_rank(&entry.word, &entry.reading, is_uk_entry))
                .filter(|&r| r < u32::MAX)
                .unwrap_or_else(|| {
                    // Deterministic polysemy/commonality tie-breaker when FreqStore is absent (e.g. morph pass):
                    // core everyday verbs like 見る (10+ senses) cleanly outrank narrow homophones like 看る (1 sense)
                    // instead of letting raw JMdict sequence order pick 看る (1214780 < 1259290)!
                    let active_senses = w.senses.iter().filter(|s| !s.arch_or_obs).count().min(30) as u32;
                    let common_kanji = if w.kanji.iter().any(|(_, c, r)| *c && !*r) { 500 } else { 0 };
                    999_999u32.saturating_sub(active_senses * 1000 + common_kanji)
                });

            // Treat top-10k JPDB/BCCWJ kanji-bearing words (e.g. modern spoken `行ける`) as common even when legacy JMdict omits `common: true`,
            // while never letting archaic kana-only entries (`なる` "who is called") steal frequency from `common: true` `uk` verbs (`成る`)!
            let effective_common = entry_is_common || (!w.kanji.is_empty() && freq_rank <= 10_000);
            out.push(crate::deinflect::YomitanTermHit {
                entry,
                is_common: effective_common,
                is_rare_form,
                exact_primary,
                is_archaic_only,
                is_expression,
                reading_match,
                pos_bonus,
                freq_rank,
            });
        }

        out
    }
}
