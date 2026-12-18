use super::*;

/* ================= COMPACT LOCAL JMNEDICT (740K JAPANESE PROPER NAMES) ================= */
#[derive(Debug, Clone)]
struct CompactName {
    reading: String,
    kind: String,
    gloss: String,
    priority: u8,
}

#[derive(Default)]
pub struct LocalNameDict {
    by_surface: HashMap<String, Vec<CompactName>>,
    count: usize,
}

#[derive(Deserialize)]
struct RawNmWord {
    #[serde(default)]
    kanji: Vec<RawNmText>,
    #[serde(default)]
    kana: Vec<RawNmText>,
    #[serde(default)]
    translation: Vec<RawNmTrans>,
}

#[derive(Deserialize)]
struct RawNmText {
    text: String,
}

#[derive(Deserialize)]
struct RawNmTrans {
    #[serde(default, rename = "type")]
    kind: Vec<String>,
    #[serde(default)]
    translation: Vec<RawNmText>,
}

fn friendly_name_type(code: &str) -> (&'static str, u8) {
    match code {
        "place" => ("Place", 40),
        "surname" => ("Surname", 36),
        "person" => ("Person", 30),
        "work" => ("Work", 26),
        "station" => ("Station", 24),
        "fict" | "char" => ("Character", 25),
        "company" => ("Company", 22),
        "organization" | "group" => ("Org", 20),
        "product" => ("Product", 18),
        "myth" | "leg" | "dei" => ("Myth/Deity", 22),
        "given" | "masc" | "fem" => ("Given name", 14),
        _ => ("Proper noun", 8),
    }
}

impl LocalNameDict {
    pub fn load_from_file(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Cannot open JMnedict: {}", e))?;
        let reader = BufReader::with_capacity(1 << 20, file);

        let mut dict = LocalNameDict {
            by_surface: HashMap::with_capacity(320_000),
            count: 0,
        };

        let mut in_words = false;
        for line_res in reader.lines() {
            let Ok(line) = line_res else { continue };
            let t = line.trim();
            if !in_words {
                if t.starts_with("\"words\"") {
                    in_words = true;
                }
                continue;
            }
            if t.starts_with(']') {
                break;
            }
            if !t.starts_with('{') {
                continue;
            }
            let json_str = t.trim_end_matches(',');
            let Ok(raw) = serde_json::from_str::<RawNmWord>(json_str) else {
                continue;
            };
            let Some(reading) = raw.kana.first().map(|k| k.text.clone()) else {
                continue;
            };
            let mut prio_sum: u16 = 0;
            let mut kinds: Vec<&'static str> = Vec::new();
            let mut glosses: Vec<String> = Vec::new();
            for tr in raw.translation {
                for tc in &tr.kind {
                    let (lbl, pr) = friendly_name_type(tc);
                    if !kinds.contains(&lbl) {
                        kinds.push(lbl);
                        prio_sum = prio_sum.saturating_add(pr as u16);
                    }
                }
                for g in tr.translation {
                    if !g.text.is_empty() && !glosses.contains(&g.text) && glosses.len() < 3 {
                        glosses.push(g.text);
                    }
                }
            }
            if glosses.is_empty() {
                continue;
            }
            // Prefer native Japanese readings when a name has both Place & Surname (e.g. 中山 なかやま vs ちゅうざん)
            if kinds.contains(&"Place") && kinds.contains(&"Surname") {
                prio_sum = prio_sum.saturating_add(25);
            }
            let best_prio: u8 = prio_sum.min(255) as u8;
            let kind = if kinds.is_empty() {
                "Proper noun".to_string()
            } else {
                kinds.join(", ")
            };
            let gloss = glosses.join("; ");

            // Index kanji forms (or kana form if pure katakana/kana proper name like ゴン)
            let surfaces: Vec<String> = if !raw.kanji.is_empty() {
                raw.kanji.into_iter().map(|k| k.text).collect()
            } else if reading.chars().count() >= 2 {
                vec![reading.clone()]
            } else {
                continue;
            };

            for surf in surfaces {
                if surf.chars().count() < 2 {
                    continue;
                }
                let slot = dict.by_surface.entry(surf).or_default();
                // Keep at most 4 highest-priority readings per surface; merge same reading cumulatively!
                if let Some(existing) = slot.iter_mut().find(|x| x.reading == reading) {
                    existing.priority = existing.priority.saturating_add(best_prio);
                    for k in kind.split(", ") {
                        if !existing.kind.split(", ").any(|ek| ek == k) {
                            existing.kind.push_str(", ");
                            existing.kind.push_str(k);
                        }
                    }
                    if !existing.gloss.contains(&gloss) && existing.gloss.len() < 60 {
                        existing.gloss.push_str("; ");
                        existing.gloss.push_str(&gloss);
                    }
                } else if slot.len() < 4 {
                    slot.push(CompactName {
                        reading: reading.clone(),
                        kind: kind.clone(),
                        gloss: gloss.clone(),
                        priority: best_prio,
                    });
                    dict.count += 1;
                } else if let Some((min_idx, min_item)) =
                    slot.iter().enumerate().min_by_key(|(_, x)| x.priority)
                {
                    if best_prio > min_item.priority {
                        slot[min_idx] = CompactName {
                            reading: reading.clone(),
                            kind: kind.clone(),
                            gloss: gloss.clone(),
                            priority: best_prio,
                        };
                    }
                }
            }
        }
        Ok(dict)
    }

    pub fn name_count(&self) -> usize {
        self.count
    }

    pub fn has_proper_name(&self, term: &str) -> bool {
        self.by_surface.contains_key(term)
    }

    pub fn lookup_exact(&self, term: &str) -> Vec<DictEntry> {
        let Some(items) = self.by_surface.get(term) else {
            return Vec::new();
        };
        let mut sorted = items.clone();
        sorted.sort_by(|a, b| b.priority.cmp(&a.priority).then_with(|| a.reading.cmp(&b.reading)));
        sorted
            .into_iter()
            .take(4)
            .map(|it| DictEntry {
                word: term.to_string(),
                reading: it.reading,
                is_common: false,
                jlpt: Vec::new(),
                senses: vec![DictSense {
                    pos: vec![it.kind],
                    defs: vec![it.gloss],
                    info: Vec::new(),
                }],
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
            })
            .collect()
    }

    pub fn lookup_span(
        &self,
        search_chars: &[char],
        min_len: usize,
        max_len: usize,
        strip_chars: &dyn Fn(char) -> bool,
    ) -> Vec<DictEntry> {
        for len in (min_len..=max_len).rev() {
            let sub: String = search_chars[..len].iter().collect();
            if sub.chars().any(strip_chars) {
                continue;
            }
            let hits = self.lookup_exact(&sub);
            if !hits.is_empty() {
                return hits;
            }
        }
        Vec::new()
    }
}

// ================= MULTI-CORPUS FREQUENCY ENGINE (JPDB v2.2 + BCCWJ) =================

/// Maps a JPDB v2.2 rank into one of 8 empirical frequency bands:
/// 0: 1..=500, 1: 501..=1000, 2: 1001..=2000, 3: 2001..=3500,
/// 4: 3501..=6000, 5: 6001..=10000, 6: 10001..=20000, 7: >20000 or unranked.
pub fn jpdb_rank_band(rank: Option<u32>) -> usize {
    match rank {
        Some(r) if r <= 500 => 0,
        Some(r) if r <= 1_000 => 1,
        Some(r) if r <= 2_000 => 2,
        Some(r) if r <= 3_500 => 3,
        Some(r) if r <= 6_000 => 4,
        Some(r) if r <= 10_000 => 5,
        Some(r) if r <= 20_000 => 6,
        _ => 7,
    }
}

#[derive(Default)]
pub struct FreqStore {
    // A new load gets a new identity even if its tables occupy the same address.
    identity: std::sync::Arc<()>,
    jpdb: HashMap<String, u32>,
    bccwj: HashMap<String, u32>,
    jpdb_band_totals: [u32; 8],
}

fn load_freq_tsv(path: &Path) -> HashMap<String, u32> {
    let mut map = HashMap::new();
    let Ok(file) = File::open(path) else { return map };
    let reader = BufReader::with_capacity(1 << 20, file);
    for line_res in reader.lines() {
        let Ok(line) = line_res else { continue };
        let Some((term, rank_s)) = line.split_once('\t') else { continue };
        let Ok(rank) = rank_s.trim().parse::<u32>() else { continue };
        if rank == 0 || term.is_empty() {
            continue;
        }
        map.entry(term.to_string())
            .and_modify(|e| {
                if rank < *e {
                    *e = rank;
                }
            })
            .or_insert(rank);
    }
    map
}

impl FreqStore {
    pub fn load_from_dir(freq_dir: &Path) -> Self {
        let jpdb = load_freq_tsv(&freq_dir.join("jpdb.tsv"));
        let bccwj = load_freq_tsv(&freq_dir.join("bccwj.tsv"));
        let mut jpdb_band_totals = [0u32; 8];
        for &r in jpdb.values() {
            jpdb_band_totals[jpdb_rank_band(Some(r))] += 1;
        }
        Self { identity: Default::default(), jpdb, bccwj, jpdb_band_totals }
    }

    pub(crate) fn identity(&self) -> &std::sync::Arc<()> {
        &self.identity
    }

    pub fn jpdb_count(&self) -> usize {
        self.jpdb.len()
    }

    pub fn bccwj_count(&self) -> usize {
        self.bccwj.len()
    }

    pub fn jpdb_band_totals(&self) -> &[u32; 8] {
        &self.jpdb_band_totals
    }

    pub fn jpdb_rank(&self, word: &str) -> Option<u32> {
        self.jpdb.get(word).copied()
    }

    pub fn jpdb_rank_with_reading(&self, word: &str, reading: &str) -> Option<u32> {
        self.jpdb
            .get(word)
            .copied()
            .or_else(|| if !reading.is_empty() { self.jpdb.get(reading).copied() } else { None })
    }

    /// Smooth [0.4 .. 5.0] dictionary commonality score blending JPDB v2.2 (65%) + BCCWJ (35%).
    pub fn dict_star_score(&self, word: &str, reading: &str) -> f64 {
        fn rank_to_stars(rank: u32) -> f64 {
            let r = (rank as f64).max(1.0);
            (5.0 - 0.72 * (r / 250.0).max(1.0).ln()).clamp(0.4, 5.0)
        }
        let Some(wf) = self.lookup(word, reading) else {
            return 0.5;
        };
        match (wf.jpdb, wf.bccwj) {
            (Some(j), Some(b)) => rank_to_stars(j) * 0.65 + rank_to_stars(b) * 0.35,
            (Some(j), None) => rank_to_stars(j),
            (None, Some(b)) => rank_to_stars(b),
            (None, None) => 0.5,
        }
    }

    /// Headword-specific frequency rank for homophone disambiguation:
    /// checks exact kanji headword first, only falling back to kana reading when `prefer_kana` (`uk` or kana-only) is true!
    pub fn headword_rank(&self, word: &str, reading: &str, prefer_kana: bool) -> u32 {
        let j_word = self.jpdb.get(word).copied();
        let b_word = self.bccwj.get(word).copied();
        let j = if prefer_kana {
            let jr = if !reading.is_empty() { self.jpdb.get(reading).copied() } else { None };
            match (j_word, jr) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            }
        } else {
            j_word
        };
        let b = if prefer_kana {
            let br = if !reading.is_empty() { self.bccwj.get(reading).copied() } else { None };
            match (b_word, br) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            }
        } else {
            b_word
        };
        match (j, b) {
            (Some(jv), Some(bv)) => jv.min(bv),
            (Some(jv), None) => jv,
            (None, Some(bv)) => bv,
            (None, None) => u32::MAX,
        }
    }

    pub fn lookup(&self, word: &str, reading: &str) -> Option<WordFreq> {
        let jpdb = self
            .jpdb
            .get(word)
            .copied()
            .or_else(|| if !reading.is_empty() { self.jpdb.get(reading).copied() } else { None });
        let bccwj = self
            .bccwj
            .get(word)
            .copied()
            .or_else(|| if !reading.is_empty() { self.bccwj.get(reading).copied() } else { None });
        if jpdb.is_none() && bccwj.is_none() {
            None
        } else {
            Some(WordFreq { jpdb, bccwj })
        }
    }
}

// ================= KANJIUM TOKYO PITCH ACCENT DB =================

#[derive(Default)]
pub struct PitchStore {
    /// surface -> Vec<(reading, downsteps)>
    by_word: HashMap<String, Vec<(String, String)>>,
    count: usize,
}

impl PitchStore {
    pub fn load_from_file(path: &Path) -> Self {
        let mut store = Self::default();
        let Ok(file) = File::open(path) else { return store };
        let reader = BufReader::with_capacity(1 << 20, file);
        for line_res in reader.lines() {
            let Ok(line) = line_res else { continue };
            let mut parts = line.split('\t');
            let Some(word) = parts.next() else { continue };
            let Some(reading) = parts.next() else { continue };
            let Some(accent) = parts.next() else { continue };
            let w = word.trim();
            let r = reading.trim();
            let a = accent.trim();
            if w.is_empty() || a.is_empty() {
                continue;
            }
            store
                .by_word
                .entry(w.to_string())
                .or_default()
                .push((r.to_string(), a.to_string()));
            store.count += 1;
        }
        store
    }

    pub fn entry_count(&self) -> usize {
        self.count
    }

    pub fn lookup(&self, word: &str, reading: &str) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let read_hira: String = reading
            .chars()
            .map(|c| {
                let u = c as u32;
                if (0x30A1..=0x30F6).contains(&u) {
                    char::from_u32(u - 0x60).unwrap_or(c)
                } else {
                    c
                }
            })
            .collect();
        if let Some(list) = self.by_word.get(word) {
            for (r, a) in list {
                if read_hira.is_empty() || r.is_empty() || *r == read_hira {
                    for piece in a.split(',') {
                        let p = piece.trim();
                        if !p.is_empty() && !out.iter().any(|x| x == p) {
                            out.push(p.to_string());
                        }
                    }
                }
            }
            if out.is_empty() {
                if let Some((_, a)) = list.first() {
                    for piece in a.split(',') {
                        let p = piece.trim();
                        if !p.is_empty() && !out.iter().any(|x| x == p) {
                            out.push(p.to_string());
                        }
                    }
                }
            }
        }
        if out.is_empty() && !read_hira.is_empty() && read_hira != word {
            if let Some(list) = self.by_word.get(&read_hira) {
                for (_, a) in list.iter().take(2) {
                    for piece in a.split(',') {
                        let p = piece.trim();
                        if !p.is_empty() && !out.iter().any(|x| x == p) {
                            out.push(p.to_string());
                        }
                    }
                }
            }
        }
        out.truncate(3);
        out
    }
}

// ================= ANIME / COLLOQUIAL / INTERNET SLANG & CHARACTER LOOKUP =================

pub fn slang_lookup(term: &str) -> Vec<DictEntry> {
    let clean = term.trim();
    let hit: Option<(&str, &str, &str, &str)> = match clean {
        "むっさい" | "むっさ" => Some(("むっさい", "むっさい", "Colloquial / Slang", "shabby; scruffy; unkempt; grungy (colloquial contraction of むさくるしい)")),
        "草" => Some(("草", "くさ", "Internet Slang", "lol; lmao (from www looking like grass)")),
        "ガチ" | "がち" => Some(("ガチ", "がち", "Colloquial / Slang", "for real; seriously; dead serious; genuine")),
        "マジ" | "まじ" => Some(("マジ", "まじ", "Colloquial / Slang", "really; seriously; no kidding")),
        "厨二病" | "中二病" => Some(("厨二病", "ちゅうにびょう", "Anime / Net Slang", "eighth-grader syndrome; adolescent delusions of grandeur")),
        "ツンデレ" | "つんでれ" => Some(("ツンデレ", "つんでれ", "Anime Slang", "tsundere; initially cold or hostile before gradually showing a warm side")),
        "ヤンデレ" | "やんでれ" => Some(("ヤンデレ", "やんでれ", "Anime Slang", "yandere; obsessively and dangerously devoted lover")),
        "推し" => Some(("推し", "おし", "Slang", "favorite character/idol; bias; one's top pick")),
        "神回" => Some(("神回", "かみかい", "Anime Slang", "god-tier episode; legendary episode")),
        "黒歴史" => Some(("黒歴史", "くろれきし", "Slang", "dark past; embarrassing history one wants to forget")),
        "リア充" => Some(("リア充", "りあじゅう", "Internet Slang", "normie; someone with a fulfilling real-world social/love life")),
        "ワンチャン" => Some(("ワンチャン", "わんちゃん", "Colloquial / Slang", "maybe; there's a chance; one shot (from 'one chance')")),
        "ぶっちゃけ" => Some(("ぶっちゃけ", "ぶっちゃけ", "Colloquial", "frankly; honestly; to be blunt")),
        "エモい" => Some(("エモい", "えもい", "Slang", "emotional; nostalgic; deeply moving; aesthetic")),
        "バズる" => Some(("バズる", "ばずる", "Internet Slang", "to go viral on social media")),
        "チート" => Some(("チート", "ちーと", "Anime / Gaming Slang", "overpowered; broken; cheat-level ability")),
        "うざい" | "ウザい" | "うぜえ" | "うぜぇ" => Some(("うざい", "うざい", "Colloquial / Slang", "annoying; irritating; obnoxious")),
        "キモい" | "きもい" => Some(("キモい", "きもい", "Colloquial / Slang", "gross; creepy; disgusting (from 気持ち悪い)")),
        "だるい" | "ダルい" => Some(("だるい", "だるい", "Colloquial / Slang", "sluggish; tedious; a pain; can't be bothered")),
        "すげえ" | "すげぇ" | "スゲー" => Some(("すげえ", "すげえ", "Colloquial", "awesome; amazing; crazy (colloquial for すごい)")),
        "やべえ" | "やべぇ" | "ヤベー" => Some(("やべえ", "やべえ", "Colloquial / Slang", "oh crap; crazy; insane; awesome (colloquial for やばい)")),
        "ラボメン" => Some(("ラボメン", "らぼめん", "Anime Term", "Lab Member (short for ラボラトリー・メンバー)")),
        "世界線" => Some(("世界線", "せかいせん", "Sci-Fi / Physics", "world line; timeline / parallel branch of spacetime")),
        "タイムリープ" => Some(("タイムリープ", "たいむりーぷ", "Sci-Fi / Anime", "time leap; sending one's consciousness/memories back in time")),
        "トゥットゥルー" => Some(("トゥットゥルー", "とぅっとぅるー", "Catchphrase", "Tuturu! (Mayuri's cheerful signature greeting)")),
        _ => None,
    };
    let Some((w, r, pos, def)) = hit else { return Vec::new() };
    vec![DictEntry {
        word: w.to_string(),
        reading: r.to_string(),
        is_common: true,
        jlpt: Vec::new(),
        senses: vec![DictSense {
            pos: vec![pos.to_string()],
            defs: vec![def.to_string()],
            info: Vec::new(),
        }],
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
    }]
}

pub fn lookup_series_characters(
    term: &str,
    chars: &[crate::kitsunekko::SeriesCharacter],
    series_title: &str,
) -> Vec<DictEntry> {
    let clean = term.trim();
    if clean.is_empty() || chars.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for ch in chars {
        let matched = ch.native.replace(' ', "") == clean
            || ch.aliases.iter().any(|a| a == clean);
        if matched {
            let role_lbl = match ch.role.as_str() {
                "MAIN" => "Main Character",
                "SUPPORTING" => "Supporting Character",
                _ => "Character",
            };
            let def = if !series_title.is_empty() {
                format!("{} — {} in {}", ch.full_name, role_lbl, series_title)
            } else {
                format!("{} ({})", ch.full_name, role_lbl)
            };
            out.push(DictEntry {
                word: clean.to_string(),
                reading: if ch.native != clean { ch.native.clone() } else { String::new() },
                is_common: false,
                jlpt: Vec::new(),
                senses: vec![DictSense {
                    pos: vec![role_lbl.to_string()],
                    defs: vec![def],
                    info: Vec::new(),
                }],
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
            if out.len() >= 2 {
                break;
            }
        }
    }
    out
}

struct JlptStore {
    by_pair: HashMap<(String, String), &'static str>,
    by_word: HashMap<String, &'static str>,
    by_kana: HashMap<String, &'static str>,
}

fn jlpt_store() -> &'static JlptStore {
    static STORE: std::sync::OnceLock<JlptStore> = std::sync::OnceLock::new();
    STORE.get_or_init(|| {
        let mut by_pair = HashMap::new();
        let mut by_word = HashMap::new();
        let mut by_kana = HashMap::new();
        let mut candidates = vec![std::path::PathBuf::from("data/jlpt.tsv")];
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("data/jlpt.tsv"));
            }
        }
        if let Some(text) = candidates.into_iter().find_map(|p| std::fs::read_to_string(p).ok()) {
            for line in text.lines() {
                let mut parts = line.split('\t');
                let expr = parts.next().unwrap_or("").trim();
                let read = parts.next().unwrap_or("").trim();
                let raw_tag = parts.next().unwrap_or("").trim();
                let tag: &'static str = match raw_tag {
                    "N5" => "N5",
                    "N4" => "N4",
                    "N3" => "N3",
                    "N2" => "N2",
                    "N1" => "N1",
                    _ => continue,
                };
                if !expr.is_empty() {
                    if !read.is_empty() {
                        by_pair.entry((expr.to_string(), read.to_string())).or_insert(tag);
                    }
                    by_word.entry(expr.to_string()).or_insert(tag);
                    // Only register in kana fallback if the expression itself is pure kana (avoids kanji homophone leaks!)
                    let is_kana_only = expr.chars().all(|c| {
                        ('\u{3040}'..='\u{30FF}').contains(&c) || c == 'ー' || c == '〜'
                    });
                    if is_kana_only {
                        by_kana.entry(expr.to_string()).or_insert(tag);
                    }
                }
            }
        }
        JlptStore { by_pair, by_word, by_kana }
    })
}

pub(super) fn lookup_jlpt(word: &str, reading: &str, other_forms: &[DictForm]) -> Option<&'static str> {
    let store = jlpt_store();
    if !word.is_empty() && !reading.is_empty() {
        if let Some(&t) = store.by_pair.get(&(word.to_string(), reading.to_string())) {
            return Some(t);
        }
    }
    if !word.is_empty() {
        if let Some(&t) = store.by_word.get(word) {
            return Some(t);
        }
    }
    for f in other_forms {
        if !f.word.is_empty() && !f.reading.is_empty() {
            if let Some(&t) = store.by_pair.get(&(f.word.clone(), f.reading.clone())) {
                return Some(t);
            }
        }
        if !f.word.is_empty() {
            if let Some(&t) = store.by_word.get(&f.word) {
                return Some(t);
            }
        }
    }
    if !reading.is_empty() {
        if let Some(&t) = store.by_kana.get(reading) {
            return Some(t);
        }
    }
    None
}

pub fn enrich_entries(entries: &mut [DictEntry], freq: Option<&FreqStore>, pitch: Option<&PitchStore>) {
    for e in entries.iter_mut() {
        if e.freq.is_none() {
            if let Some(fs) = freq {
                e.freq = fs.lookup(&e.word, &e.reading);
            }
        }
        if e.pitch.is_empty() {
            if let Some(ps) = pitch {
                e.pitch = ps.lookup(&e.word, &e.reading);
            }
        }
        if e.jlpt.is_empty() {
            if let Some(tag) = lookup_jlpt(&e.word, &e.reading, &e.other_forms) {
                e.jlpt.push(tag.to_string());
            }
        }
    }
}

/// Fast local Japanese→Japanese monolingual dictionary (国語辞典, compiled from Kaikki Wiktionary).
pub struct LocalMonoDict {
    by_word: HashMap<String, (String, Vec<String>)>, // word -> (optional TSV reading tag, defs)
    by_word_reading: HashMap<(String, String), Vec<String>>,
}

fn is_kaikki_english_stub(s: &str) -> bool {
    let low = s.to_ascii_lowercase();
    if low.contains("transliteration") || low.contains("-row ") {
        return true;
    }
    const STUB_SUFFIXES: &[&str] = &[
        "alternative",
        "continuative",
        "imperfective",
        "imperative",
        "attributive",
        "hypothetical",
        "terminal",
        "volitional",
        "jitai",
        "appearance stem",
        "stem",
        "inflection",
        "conjugation",
        "romanization",
        "spelling",
        "variant",
        "godan",
        "ichidan",
        "realis",
        "irrealis",
    ];
    STUB_SUFFIXES.iter().any(|sf| low.ends_with(sf))
}

fn clean_mono_gloss(raw: &str) -> Option<String> {
    let mut s = raw.trim().to_string();
    if is_kaikki_english_stub(&s) {
        return None;
    }
    // Strip trailing " はしる 参照" / "参照" stub pointers
    if let Some(idx) = s.rfind(" 参照") {
        // Trim back to sentence end if present
        let before = s[..idx].trim_end();
        if let Some(dot) = before.rfind('。') {
            s = before[..dot + '。'.len_utf8()].to_string();
        } else {
            s = before.to_string();
        }
    }
    let s = s.trim().to_string();
    if s.chars().count() < 4 || is_kaikki_english_stub(&s) {
        return None;
    }
    Some(s)
}

impl LocalMonoDict {
    pub fn load_from_tsv(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Cannot open monolingual dict: {}", e))?;
        let reader = BufReader::with_capacity(1 << 20, file);
        let mut by_word: HashMap<String, (String, Vec<String>)> = HashMap::with_capacity(260_000);
        let mut by_word_reading: HashMap<(String, String), Vec<String>> = HashMap::with_capacity(60_000);
        for line in reader.lines().map_while(Result::ok) {
            let mut parts = line.splitn(4, '\t');
            let Some(word) = parts.next() else { continue };
            let reading_raw = parts.next().unwrap_or("").trim();
            let _pos = parts.next();
            let Some(defs_raw) = parts.next() else { continue };
            let w = word.trim();
            if w.is_empty() {
                continue;
            }
            let defs: Vec<String> = defs_raw
                .split(" ｜ ")
                .filter_map(clean_mono_gloss)
                .take(8)
                .collect();
            if !defs.is_empty() {
                let r_hira = katakana_to_hiragana_str(reading_raw);
                if !r_hira.is_empty() {
                    by_word_reading.insert((w.to_string(), r_hira.clone()), defs.clone());
                }
                by_word.entry(w.to_string()).or_insert((r_hira, defs));
            }
        }
        Ok(Self { by_word, by_word_reading })
    }

    pub fn entry_count(&self) -> usize {
        self.by_word.len()
    }

    pub fn lookup(&self, word: &str, reading: &str) -> Option<Vec<String>> {
        let resolve_xref = |v: &Vec<String>| -> Option<Vec<String>> {
            if v.len() == 1 {
                let s = v[0].trim();
                // Resolve single-line cross-reference stubs like `「いたる」を参照。` -> real definition!
                if let Some(rest) = s.strip_prefix('「') {
                    if let Some((target, tail)) = rest.split_once('」') {
                        if tail.contains("参照") && !target.is_empty() && target != word {
                            if let Some((_, tv)) = self.by_word.get(target) {
                                if !tv.is_empty() {
                                    return Some(tv.clone());
                                }
                            }
                        }
                    }
                }
            }
            None
        };
        let is_dead_xref = |v: &[String]| -> bool {
            v.len() == 1 && v[0].contains("を参照")
        };
        let read_hira = katakana_to_hiragana_str(reading.trim());
        let mut found: Option<Vec<String>> = None;

        // 1. Exact `(word, reading)` match first so homograph readings (`難い[にくい]` vs `難い[かたい]`) NEVER collide!
        if !word.is_empty() && !read_hira.is_empty() {
            if let Some(v) = self.by_word_reading.get(&(word.to_string(), read_hira.clone())) {
                if let Some(resolved) = resolve_xref(v) {
                    found = Some(resolved);
                } else if !is_dead_xref(v) {
                    found = Some(v.clone());
                }
            }
        }
        // 2. Word-keyed lookup — skip if the TSV entry is explicitly tagged for a DIFFERENT reading (`難い[かたい]` != `にくい`)!
        if found.is_none() && !word.is_empty() {
            if let Some((entry_r, v)) = self.by_word.get(word) {
                let reading_conflicts = !entry_r.is_empty() && !read_hira.is_empty() && entry_r != &read_hira;
                if !reading_conflicts {
                    if let Some(resolved) = resolve_xref(v) {
                        found = Some(resolved);
                    } else if is_dead_xref(v) && !read_hira.is_empty() && read_hira != word {
                        if let Some((_, rv)) = self.by_word.get(&read_hira) {
                            if !rv.is_empty() && !is_dead_xref(rv) {
                                found = Some(rv.clone());
                            }
                        }
                    } else if !is_dead_xref(v) {
                        found = Some(v.clone());
                    }
                }
            }
        }
        // 3. Fallback to hiragana reading entry (`にくい`) when word lookup didn't find a matching-reading entry
        if found.is_none() && !read_hira.is_empty() && read_hira != word {
            if let Some((_, v)) = self.by_word.get(&read_hira) {
                if let Some(resolved) = resolve_xref(v) {
                    found = Some(resolved);
                } else if !is_dead_xref(v) {
                    found = Some(v.clone());
                }
            }
        }
        if let Some(mut defs) = found {
            Self::filter_orthographic_homophones(word, &mut defs);
            return Some(defs);
        }
        None
    }

    /// Computes a homophone/orthography compatibility score for a single Kaikki monolingual gloss.
    /// Prevents pure-kana words like `その` ("that; the") from displaying kanji-homophone senses like
    /// `《転義》（園、苑）ある物事が行われる場所。` instead of `聞き手の近くに意識されるものを指す。`!
    fn mono_orthography_score(word: &str, gloss: &str) -> f32 {
        let mut sc: f32 = 0.0;
        let word_has_kanji = has_kanji(word);
        let word_kanji: HashSet<char> = word
            .chars()
            .filter(|c| ('\u{4E00}'..='\u{9FFF}').contains(c))
            .collect();

        // Inspect leading prefix (first ~32 chars) for parenthesized kanji annotations like `（園、苑）` or `（園/薗）`
        let prefix: String = gloss.chars().take(36).collect();
        let mut cursor = prefix.as_str();
        let mut saw_kanji_tag = false;
        let mut matched_target_kanji = false;
        while let Some(open_i) = cursor.find('（') {
            let after_open = &cursor[open_i + '（'.len_utf8()..];
            let Some(close_i) = after_open.find('）') else { break };
            let inner = &after_open[..close_i];
            // Ignore furigana/reading tags like `（おんな）` (pure kana); check kanji-bearing tags like `（園、苑）`
            if has_kanji(inner) {
                saw_kanji_tag = true;
                if word_has_kanji && inner.chars().any(|c| word_kanji.contains(&c)) {
                    matched_target_kanji = true;
                }
            }
            cursor = &after_open[close_i + '）'.len_utf8()..];
        }

        if saw_kanji_tag {
            if !word_has_kanji {
                // Pure-kana target (e.g. `その`): a sense tagged `（園、苑）` belongs to a kanji homophone!
                sc -= 68.0;
            } else if matched_target_kanji {
                sc += 26.0;
            } else {
                // Kanji target (e.g. `園`) vs sense tagged with DIFFERENT kanji!
                sc -= 56.0;
            }
        }
        // Penalize archaic / historical / narrow encyclopedic glosses when a modern core sense exists
        if gloss.contains("［古義］") || gloss.contains("《日本史》") || gloss.contains("《古語》") || gloss.contains("《廃語》") {
            sc -= 30.0;
        }
        sc
    }

    fn filter_orthographic_homophones(word: &str, defs: &mut Vec<String>) {
        if defs.len() <= 1 || word.is_empty() {
            return;
        }
        let mut scored: Vec<(f32, usize, String)> = defs
            .drain(..)
            .enumerate()
            .map(|(idx, d)| {
                let ortho = Self::mono_orthography_score(word, &d);
                let prior = -2.5 * (idx as f32);
                (ortho + prior, idx, d)
            })
            .collect();
        scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        // If we have clean non-homophone senses (score > -20), drop blatant wrong-homophone senses (score < -45)
        let has_clean = scored.iter().any(|(s, _, _)| *s > -20.0);
        *defs = scored
            .into_iter()
            .filter(|(s, _, _)| !has_clean || *s > -45.0)
            .take(4)
            .map(|(_, _, d)| d)
            .collect();
    }

    /// Statistically ranks multiple `｜`-separated Japanese monolingual definitions (`国語辞典`)
    /// against the surrounding sentence & title using Bayesian log-rank prior + Japanese Lesk overlap
    /// (kanji/subword matching excluding target word's own kanji) + syntactic markers!
    pub fn rank_senses_contextual(
        word: &str,
        defs: &mut Vec<String>,
        before: &str,
        after: &str,
        title: &str,
    ) {
        if defs.len() <= 1 || (before.is_empty() && after.is_empty() && title.is_empty()) {
            return;
        }
        let target_kanji: HashSet<char> = word
            .chars()
            .filter(|c| ('\u{4E00}'..='\u{9FFF}').contains(c))
            .collect();
        let ctx_sent = format!("{} {}", before, after);
        let ctx_all = format!("{} {}", ctx_sent, title);
        let b_trim = before.trim_end();

        // Collect content kanji from sentence (1.5x) and title (0.8x), excluding target's own kanji!
        let mut ctx_kanji: HashMap<char, f32> = HashMap::new();
        for c in ctx_sent.chars() {
            if ('\u{4E00}'..='\u{9FFF}').contains(&c) && !target_kanji.contains(&c) {
                *ctx_kanji.entry(c).or_insert(0.0) += 1.5;
            }
        }
        for c in title.chars() {
            if ('\u{4E00}'..='\u{9FFF}').contains(&c) && !target_kanji.contains(&c) {
                *ctx_kanji.entry(c).or_insert(0.0) += 0.8;
            }
        }
        // Collect 2-char Japanese content bigrams from sentence for strong exact-word Lesk matches (e.g. `物事`, `態度`, `武器`, `金額`)
        let sent_chars: Vec<char> = ctx_all.chars().collect();
        let mut ctx_bigrams: HashSet<String> = HashSet::new();
        for win in sent_chars.windows(2) {
            if win.iter().all(|c| ('\u{4E00}'..='\u{9FFF}').contains(c) || ('\u{30A0}'..='\u{30FF}').contains(c)) {
                let bg: String = win.iter().collect();
                if bg != word {
                    ctx_bigrams.insert(bg);
                }
            }
        }

        let is_gaming_or_combat = ["武器", "攻撃", "装備", "ダメージ", "ボス", "スキル", "ステータス", "エルデンリング", "ゲーム", "銃", "砲"]
            .iter()
            .any(|k| ctx_all.contains(k));
        let is_mental_attitude = ["物事", "態度", "褒め", "素晴ら", "感心", "対する", "向き合", "前向き", "真剣", "努力", "気持ち", "心", "精神"]
            .iter()
            .any(|k| ctx_all.contains(k));
        let is_physical_posture = ["体", "背筋", "腰", "肩", "座", "立", "正す", "猫背", "構え"]
            .iter()
            .any(|k| ctx_all.contains(k));
        let is_price = b_trim.ends_with('円') || b_trim.ends_with("ドル") || b_trim.ends_with("万円");
        let is_sensory_ga = b_trim.ends_with('が')
            && ["におい", "匂い", "臭い", "音", "声", "味", "気", "感じ", "寒気", "吐き気", "頭痛"]
                .iter()
                .any(|k| before.contains(k));

        let mut scored: Vec<(f32, usize, String)> = defs
            .drain(..)
            .enumerate()
            .map(|(idx, d)| {
                let mut sc: f32 = -11.0 * ((idx + 1) as f32).ln() + Self::mono_orthography_score(word, &d);
                // 1. Kanji overlap (excluding target word's own kanji so e.g. `火` in `火力` doesn't falsely boost `火の勢い`!)
                let mut seen_k: HashSet<char> = HashSet::new();
                for c in d.chars() {
                    if ('\u{4E00}'..='\u{9FFF}').contains(&c) && seen_k.insert(c) {
                        if let Some(&kw) = ctx_kanji.get(&c) {
                            sc += kw * 9.0;
                        }
                    }
                }
                // 2. Exact 2-char kanji/katakana content bigram overlap
                for bg in &ctx_bigrams {
                    if d.contains(bg.as_str()) {
                        sc += 18.0;
                    }
                }
                // 3. Direct syntactic / semantic clues inside Japanese glosses
                if is_price && (d.contains("金額") || d.contains("価格") || d.contains("値段")) {
                    sc += 42.0;
                }
                if is_sensory_ga && (d.contains("におい") || d.contains("音") || d.contains("味") || d.contains("感じられる")) {
                    sc += 40.0;
                }
                if is_gaming_or_combat && (d.contains("火器") || d.contains("武器") || d.contains("威力") || d.contains("ダメージ")) {
                    sc += 26.0;
                }
                if is_mental_attitude && (d.contains("態度") || d.contains("心") || d.contains("気持ち") || d.contains("物事")) {
                    sc += 24.0;
                }
                if is_physical_posture && (d.contains("体") || d.contains("構え") || d.contains("かまえ")) {
                    sc += 24.0;
                }
                (sc, idx, d)
            })
            .collect();
        scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        *defs = scored.into_iter().map(|(_, _, d)| d).collect();
    }

    /// Picks a deterministic, balanced benchmark set of ~400 common Japanese words' real monolingual definitions
    /// (covering N5-N2 everyday vocabulary) to compute accurate Monolingual Dictionary Comprehension %.
    pub fn benchmark_definitions(&self, freq: Option<&FreqStore>, limit: usize) -> Vec<(String, String)> {
        let mut scored: Vec<(u32, String, String)> = Vec::new();
        for (w, (_, defs)) in &self.by_word {
            let wlen = w.chars().count();
            if wlen < 2 || wlen > 6 {
                continue;
            }
            let Some(first) = defs.first() else { continue };
            let dlen = first.chars().count();
            if dlen < 8 || dlen > 95 {
                continue;
            }
            let rank = freq
                .and_then(|f| f.lookup(w, ""))
                .and_then(|wf| wf.jpdb.or(wf.bccwj))
                .unwrap_or(999_999);
            if (300..=8500).contains(&rank) {
                scored.push((rank, w.clone(), first.clone()));
            }
        }
        scored.sort_by_key(|(r, _, _)| *r);
        if scored.is_empty() {
            // Fallback if freq store hasn't loaded yet
            let mut out = Vec::new();
            for (w, (_, defs)) in &self.by_word {
                if let Some(first) = defs.first() {
                    if w.chars().count() >= 2 && first.chars().count() >= 10 && first.chars().count() <= 80 {
                        out.push((w.clone(), first.clone()));
                        if out.len() >= limit {
                            break;
                        }
                    }
                }
            }
            return out;
        }
        // Sample evenly across the frequency ladder (ranks 300..8500) so the score reflects real dictionary reading!
        let step = (scored.len() / limit.max(1)).max(1);
        scored
            .into_iter()
            .step_by(step)
            .take(limit)
            .map(|(_, w, d)| (w, d))
            .collect()
    }
}

