use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::Path;

use crate::kitsunekko::{
    build_clean_anilist_queries, https_get_bytes, https_get_json, normalize_title,
    title_similarity, CachedSeriesMeta, SeriesCharacter,
};
use crate::models::AnimeSeries;

pub const MEDIA_TYPE_ANIME: &str = "anime";
pub const MEDIA_TYPE_LIVE_ACTION: &str = "live_action";
pub const MEDIA_TYPE_MOVIE: &str = "movie";
pub const MEDIA_TYPE_ANIME_MOVIE: &str = "anime_movie";

/// Normalizes any media_type string to one of Sango's canonical Japanese Media DB categories.
pub fn normalize_media_type(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "live_action" | "live-action" | "liveaction" | "drama" | "jdrama" | "j-drama" | "tv" | "scripted" => {
            MEDIA_TYPE_LIVE_ACTION
        }
        "movie" | "film" | "cinema" | "live_action_movie" => MEDIA_TYPE_MOVIE,
        "anime_movie" | "anime-movie" | "animemovie" => MEDIA_TYPE_ANIME_MOVIE,
        _ => MEDIA_TYPE_ANIME,
    }
}

pub fn default_subtitle_for_type(media_type: &str) -> &'static str {
    match normalize_media_type(media_type) {
        MEDIA_TYPE_LIVE_ACTION => "Live Action · J-Drama",
        MEDIA_TYPE_MOVIE => "Japanese Movie",
        MEDIA_TYPE_ANIME_MOVIE => "Anime Movie",
        _ => "Anime",
    }
}

fn is_title_stopword(tok: &str) -> bool {
    matches!(
        tok,
        "the"
            | "a"
            | "an"
            | "in"
            | "of"
            | "to"
            | "and"
            | "or"
            | "for"
            | "on"
            | "at"
            | "by"
            | "from"
            | "with"
            | "no"
            | "wa"
            | "ga"
            | "ni"
            | "wo"
            | "de"
            | "season"
            | "part"
            | "movie"
            | "film"
            | "ova"
            | "special"
            | "complete"
            | "series"
    )
}

fn distinctive_tokens(norm: &str) -> HashSet<&str> {
    norm.split_whitespace()
        .filter(|t| t.len() >= 2 && !is_title_stopword(t) && !t.chars().all(|c| c.is_ascii_digit()))
        .collect()
}

/// Strict title match that prevents false positives like "Alice in Borderland" -> "Alice in Wonderland".
/// Returns `(accepted, similarity_score)`.
pub fn strict_title_match(query: &str, candidate: &str) -> (bool, f64) {
    let q = normalize_title(query);
    let c = normalize_title(candidate);
    if q.is_empty() || c.is_empty() {
        return (false, 0.0);
    }
    if q == c {
        return (true, 1.0);
    }
    let sim = title_similarity(&q, &c);

    // Exact phrase containment (e.g. "Steins Gate" inside "Steins Gate 0" or "Attack on Titan")
    if (c.contains(&q) && q.len() >= 5) || (q.contains(&c) && c.len() >= 5) {
        let qt = distinctive_tokens(&q);
        let ct = distinctive_tokens(&c);
        if !qt.is_empty() && !ct.is_empty() {
            let inter = qt.intersection(&ct).count();
            let min_sz = qt.len().min(ct.len()).max(1);
            if inter * 2 >= min_sz {
                return (sim >= 0.62, sim);
            }
        }
    }

    let qt = distinctive_tokens(&q);
    let ct = distinctive_tokens(&c);
    if !qt.is_empty() && !ct.is_empty() {
        let inter = qt.intersection(&ct).count() as f64;
        let union = qt.union(&ct).count().max(1) as f64;
        let dist_jaccard = inter / union;

        // If query has >=2 distinctive tokens (e.g. "alice", "borderland") and candidate has >=2
        // ("alice", "wonderland"), require at least 60% distinctive-token overlap so swapped key words fail!
        if qt.len() >= 2 && ct.len() >= 2 && dist_jaccard < 0.60 {
            return (false, sim * 0.5);
        }
        // Single-word titles (e.g. "Monster" vs "Monsters" or "Baki"): require strong similarity
        if qt.len() == 1 && ct.len() == 1 && inter == 0.0 && sim < 0.86 {
            return (false, sim * 0.6);
        }
    }

    (sim >= 0.72, sim)
}

pub fn percent_encode_query(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            b' ' => "%20".to_string(),
            _ => format!("%{:02X}", b),
        })
        .collect()
}

pub fn strip_html_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let decoded = out
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#039;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_wiki_disambig(title: &str) -> String {
    let t = title.trim();
    for sep in [" (", "（"] {
        if let Some((head, _)) = t.split_once(sep) {
            let h = head.trim();
            if !h.is_empty() {
                return h.to_string();
            }
        }
    }
    t.to_string()
}

#[derive(Debug, Clone)]
pub struct TvMazeMatch {
    pub id: u64,
    pub name: String,
    pub show_type: String,
    pub language: String,
    pub imdb_id: String,
    pub year: Option<u32>,
    pub genres: Vec<String>,
    pub summary: String,
    pub cover_url: Option<String>,
    pub episodes: BTreeMap<String, String>,
    pub characters: Vec<SeriesCharacter>,
    pub sim: f64,
}

impl TvMazeMatch {
    pub fn is_live_action(&self) -> bool {
        let t = self.show_type.to_ascii_lowercase();
        t != "animation" && t != "anime"
    }
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct ImdbMatch {
    pub imdb_id: String,
    pub title: String,
    pub qid: String, // "movie", "tvSeries", "tvMiniSeries", etc.
    pub year: Option<u32>,
    pub poster_url: Option<String>,
    pub sim: f64,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct UnifiedCanonicalIdentity {
    pub canonical_slug: String,
    pub media_type: String,
    pub source_db: String,
    pub anilist_root_id: u64,
    pub tvmaze_id: u64,
    pub imdb_id: String,
    pub title_en: String,
    pub title_romaji: String,
    pub title_native: String,
}

/// Searches TVMaze and returns the highest-scoring strictly-matched show (with episodes & cast).
pub fn search_tvmaze_show(query: &str, fetch_embed: bool) -> Option<TvMazeMatch> {
    let q = query.trim();
    if q.is_empty() {
        return None;
    }
    let url = format!(
        "https://api.tvmaze.com/search/shows?q={}",
        percent_encode_query(q)
    );
    let val = https_get_json(&url).ok()?;
    let arr = val.as_array()?;

    let mut best: Option<(i64, f64, serde_json::Value)> = None;
    for item in arr.iter().take(10) {
        let Some(show) = item.get("show") else {
            continue;
        };
        let name = show.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
        let (ok, sim) = strict_title_match(q, name);
        if !ok {
            continue;
        }
        let lang = show.get("language").and_then(|v| v.as_str()).unwrap_or("");
        let stype = show.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let has_imdb = show
            .pointer("/externals/imdb")
            .and_then(|v| v.as_str())
            .map_or(false, |s| s.starts_with("tt"));
        let mut score = (sim * 1000.0) as i64;
        if lang.eq_ignore_ascii_case("Japanese") {
            score += 220;
        }
        if stype.eq_ignore_ascii_case("Scripted") || stype.eq_ignore_ascii_case("Animation") {
            score += 60;
        }
        if has_imdb {
            score += 40;
        }
        if best.as_ref().map_or(true, |(bs, _, _)| score > *bs) {
            best = Some((score, sim, show.clone()));
        }
    }

    let (_, sim, mut show) = best?;
    let id = show.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
    if fetch_embed && id > 0 {
        let embed_url = format!(
            "https://api.tvmaze.com/shows/{}?embed[]=episodes&embed[]=cast",
            id
        );
        if let Ok(full) = https_get_json(&embed_url) {
            show = full;
        }
    }

    let name = show.get("name").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let show_type = show.get("type").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let language = show.get("language").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let imdb_id = show
        .pointer("/externals/imdb")
        .and_then(|v| v.as_str())
        .filter(|s| s.starts_with("tt"))
        .unwrap_or("")
        .to_string();
    let year = show
        .get("premiered")
        .and_then(|v| v.as_str())
        .and_then(|s| s.get(..4))
        .and_then(|y| y.parse::<u32>().ok());
    let genres: Vec<String> = show
        .get("genres")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let summary = show
        .get("summary")
        .and_then(|v| v.as_str())
        .map(strip_html_tags)
        .unwrap_or_default();
    let cover_url = show
        .pointer("/image/original")
        .or_else(|| show.pointer("/image/medium"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let mut episodes = BTreeMap::new();
    if let Some(eps) = show.pointer("/_embedded/episodes").and_then(|v| v.as_array()) {
        for ep in eps {
            let s = ep.get("season").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
            let n = ep.get("number").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let nm = ep.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
            if n > 0 && !nm.is_empty() {
                episodes.insert(format!("{}:{}", s, n), nm.to_string());
            }
        }
    }

    let mut characters = Vec::new();
    if let Some(cast) = show.pointer("/_embedded/cast").and_then(|v| v.as_array()) {
        for item in cast.iter().take(20) {
            let cname = item
                .pointer("/character/name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if cname.is_empty() {
                continue;
            }
            let primary = cname.split('/').next().unwrap_or(cname).trim().to_string();
            let aliases = crate::kitsunekko::extract_character_jp_aliases_public("", &[primary.clone()]);
            characters.push(SeriesCharacter {
                full_name: primary,
                native: String::new(),
                role: "MAIN".to_string(),
                aliases,
            });
        }
    }

    Some(TvMazeMatch {
        id,
        name,
        show_type,
        language,
        imdb_id,
        year,
        genres,
        summary,
        cover_url,
        episodes,
        characters,
        sim,
    })
}

/// Zero-key IMDb Suggestion API lookup — covers Japanese Movies, Live Action Dramas, and Anime Movies.
pub fn search_imdb_title(query: &str, prefer_movie: bool) -> Option<ImdbMatch> {
    let q = query.trim();
    if q.is_empty() {
        return None;
    }
    let slug: String = q
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    let slug = slug.trim_matches('_').to_string();
    let first = slug.chars().find(|c| c.is_ascii_alphanumeric())?;
    let url = format!(
        "https://v3.sg.media-imdb.com/suggestion/{}/{}.json",
        first,
        percent_encode_query(&slug)
    );
    let val = https_get_json(&url).ok()?;
    let arr = val.get("d").and_then(|v| v.as_array())?;

    let mut best: Option<(i64, ImdbMatch)> = None;
    for item in arr.iter().take(10) {
        let id = item.get("id").and_then(|v| v.as_str()).unwrap_or("");
        if !id.starts_with("tt") {
            continue;
        }
        let title = item.get("l").and_then(|v| v.as_str()).unwrap_or("").trim();
        let qid = item.get("qid").and_then(|v| v.as_str()).unwrap_or("").trim();
        if qid.eq_ignore_ascii_case("videoGame") || qid.eq_ignore_ascii_case("podcastSeries") {
            continue;
        }
        let (ok, sim) = strict_title_match(q, title);
        if !ok {
            continue;
        }
        let year = item.get("y").and_then(|v| v.as_u64()).map(|y| y as u32);
        let poster_url = item
            .pointer("/i/imageUrl")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let mut sc = (sim * 1000.0) as i64;
        if prefer_movie && qid.eq_ignore_ascii_case("movie") {
            sc += 180;
        } else if !prefer_movie && (qid.eq_ignore_ascii_case("tvSeries") || qid.eq_ignore_ascii_case("tvMiniSeries")) {
            sc += 140;
        }
        if poster_url.is_some() {
            sc += 30;
        }
        let cand = ImdbMatch {
            imdb_id: id.to_string(),
            title: title.to_string(),
            qid: qid.to_string(),
            year,
            poster_url,
            sim,
        };
        if best.as_ref().map_or(true, |(bs, _)| sc > *bs) {
            best = Some((sc, cand));
        }
    }
    best.map(|(_, m)| m)
}

/// Fetches the native Japanese title (via ja langlink) and clean intro summary from Wikipedia (zero-key).
pub fn fetch_wikipedia_ja_info(title: &str, media_type: &str) -> (String, String) {
    let q = title.trim();
    if q.is_empty() {
        return (String::new(), String::new());
    }
    let hint = match normalize_media_type(media_type) {
        MEDIA_TYPE_LIVE_ACTION => format!("{} TV series", q),
        MEDIA_TYPE_MOVIE => format!("{} Japanese film", q),
        _ => q.to_string(),
    };
    let search_url = format!(
        "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={}&srlimit=5&format=json",
        percent_encode_query(&hint)
    );
    let Ok(sv) = https_get_json(&search_url) else {
        return (String::new(), String::new());
    };
    let Some(results) = sv.pointer("/query/search").and_then(|v| v.as_array()) else {
        return (String::new(), String::new());
    };

    let page_title = results
        .iter()
        .filter_map(|r| r.get("title").and_then(|v| v.as_str()))
        .find(|pt| {
            let base = strip_wiki_disambig(pt);
            strict_title_match(q, &base).0
        })
        .map(|s| s.to_string());

    let Some(pt) = page_title else {
        return (String::new(), String::new());
    };
    let detail_url = format!(
        "https://en.wikipedia.org/w/api.php?action=query&titles={}&prop=langlinks|extracts&lllang=ja&exintro=1&explaintext=1&exsentences=3&format=json",
        percent_encode_query(&pt)
    );
    let Ok(dv) = https_get_json(&detail_url) else {
        return (String::new(), String::new());
    };
    let Some(pages) = dv.pointer("/query/pages").and_then(|v| v.as_object()) else {
        return (String::new(), String::new());
    };
    if let Some((_, page)) = pages.iter().next() {
        let jp_raw = page
            .get("langlinks")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
            .and_then(|x| x.get("*"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let jp = strip_wiki_disambig(jp_raw);
        let extract = page
            .get("extract")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        return (jp, extract);
    }
    (String::new(), String::new())
}

/// Unified IMDb ID lookup for `/logo/<id>`, `/banner/<id>`, and eager art prefetch.
/// Checks `series_meta.json`'s stored `imdb_id` first, then TVMaze (strict match), then IMDb Suggestion API.
pub fn resolve_imdb_id_for_media(
    media_root: &Path,
    series_id: &str,
    clean_title: &str,
) -> Option<String> {
    let meta_path = media_root.join(series_id).join("series_meta.json");
    let cached: Option<CachedSeriesMeta> = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok());

    if let Some(ref cm) = cached {
        if cm.imdb_id.starts_with("tt") {
            return Some(cm.imdb_id.clone());
        }
    }

    let prefer_movie = cached
        .as_ref()
        .map(|m| {
            let mt = normalize_media_type(&m.media_type);
            mt == MEDIA_TYPE_MOVIE || mt == MEDIA_TYPE_ANIME_MOVIE
        })
        .unwrap_or(false);

    if prefer_movie {
        if let Some(im) = search_imdb_title(clean_title, true) {
            return Some(im.imdb_id);
        }
    }

    if let Some(tv) = search_tvmaze_show(clean_title, false) {
        if tv.imdb_id.starts_with("tt") {
            return Some(tv.imdb_id);
        }
    }

    if let Some(im) = search_imdb_title(clean_title, prefer_movie) {
        return Some(im.imdb_id);
    }

    None
}

/// Unified canonical media identity resolver for torrent/upload cataloguing (replaces AniList-only resolution).
/// Never overwrites a live-action J-Drama or Japanese movie with an unrelated anime!
pub fn resolve_unified_media_identity(
    raw_title: &str,
    alt_titles: &[String],
) -> Option<UnifiedCanonicalIdentity> {
    let queries = build_clean_anilist_queries(raw_title, "");
    let primary_q = queries.first().map(|s| s.as_str()).unwrap_or(raw_title).trim();

    // 1. Check TVMaze for a strict Japanese Scripted (Live Action) match first!
    let tv_match = search_tvmaze_show(primary_q, false);
    if let Some(ref tv) = tv_match {
        if tv.is_live_action() && tv.language.eq_ignore_ascii_case("Japanese") && tv.sim >= 0.85 {
            let (jp, _) = fetch_wikipedia_ja_info(&tv.name, MEDIA_TYPE_LIVE_ACTION);
            return Some(UnifiedCanonicalIdentity {
                canonical_slug: crate::media_parser::deterministic_slug(&tv.name),
                media_type: MEDIA_TYPE_LIVE_ACTION.to_string(),
                source_db: "tvmaze".to_string(),
                anilist_root_id: 0,
                tvmaze_id: tv.id,
                imdb_id: tv.imdb_id.clone(),
                title_en: tv.name.clone(),
                title_romaji: String::new(),
                title_native: jp,
            });
        }
    }

    // 2. Check AniList with STRICT title matching (no false Alice-in-Wonderland hijacks!)
    if let Some(al) = crate::kitsunekko::resolve_canonical_anilist_title(raw_title, alt_titles) {
        let is_movie = al.format.eq_ignore_ascii_case("MOVIE");
        return Some(UnifiedCanonicalIdentity {
            canonical_slug: al.canonical_slug,
            media_type: if is_movie {
                MEDIA_TYPE_ANIME_MOVIE.to_string()
            } else {
                MEDIA_TYPE_ANIME.to_string()
            },
            source_db: "anilist".to_string(),
            anilist_root_id: al.anilist_root_id,
            tvmaze_id: 0,
            imdb_id: String::new(),
            title_en: al.title_en,
            title_romaji: al.title_romaji,
            title_native: al.title_native,
        });
    }

    // 3. Fallback to TVMaze (any strict live-action or TV match)
    if let Some(tv) = tv_match {
        let mt = if tv.is_live_action() {
            MEDIA_TYPE_LIVE_ACTION
        } else {
            MEDIA_TYPE_ANIME
        };
        let (jp, _) = fetch_wikipedia_ja_info(&tv.name, mt);
        return Some(UnifiedCanonicalIdentity {
            canonical_slug: crate::media_parser::deterministic_slug(&tv.name),
            media_type: mt.to_string(),
            source_db: "tvmaze".to_string(),
            anilist_root_id: 0,
            tvmaze_id: tv.id,
            imdb_id: tv.imdb_id,
            title_en: tv.name,
            title_romaji: String::new(),
            title_native: jp,
        });
    }

    // 4. Fallback to IMDb Suggestion API (Japanese Movies & Live-Action films!)
    if let Some(im) = search_imdb_title(primary_q, true) {
        let mt = if im.qid.eq_ignore_ascii_case("movie") {
            MEDIA_TYPE_MOVIE
        } else {
            MEDIA_TYPE_LIVE_ACTION
        };
        let (jp, _) = fetch_wikipedia_ja_info(&im.title, mt);
        return Some(UnifiedCanonicalIdentity {
            canonical_slug: crate::media_parser::deterministic_slug(&im.title),
            media_type: mt.to_string(),
            source_db: "imdb".to_string(),
            anilist_root_id: 0,
            tvmaze_id: 0,
            imdb_id: im.imdb_id,
            title_en: im.title,
            title_romaji: String::new(),
            title_native: jp,
        });
    }

    None
}

/// Unified Japanese Media metadata + cover fetcher supporting Anime (AniList),
/// Live Action / J-Dramas (TVMaze + Wikipedia), and Movies (IMDb + MetaHub + Wikipedia).
pub fn fetch_unified_metadata_and_cover(
    media_root: &Path,
    series: &AnimeSeries,
    force_refresh: bool,
) -> Result<bool, String> {
    let series_dir = media_root.join(&series.id);
    let _ = fs::create_dir_all(&series_dir);
    let meta_path = series_dir.join("series_meta.json");

    let mut meta: CachedSeriesMeta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let manual_type = if !meta.media_type.is_empty() && meta.source_db == "manual" {
        Some(normalize_media_type(&meta.media_type))
    } else if !series.media_type.is_empty() && series.media_type != MEDIA_TYPE_ANIME {
        Some(normalize_media_type(&series.media_type))
    } else {
        None
    };

    let queries = build_clean_anilist_queries(&series.title, &series.id);
    let primary_q = queries
        .first()
        .cloned()
        .unwrap_or_else(|| series.id.replace('-', " "));

    let looks_like_movie = series.episodes.len() == 1
        && series
            .episodes
            .first()
            .and_then(|e| e.duration_secs)
            .map_or(false, |d| d >= 3600);

    // Decide whether to resolve via Live-Action / Movie DB vs Anime DB (AniList)
    let tv_probe = if manual_type == Some(MEDIA_TYPE_MOVIE) {
        None
    } else {
        search_tvmaze_show(&primary_q, true)
    };

    let prefer_live_action = match manual_type {
        Some(MEDIA_TYPE_LIVE_ACTION) => true,
        Some(_) => false,
        None => tv_probe.as_ref().map_or(false, |tv| {
            tv.is_live_action() && tv.language.eq_ignore_ascii_case("Japanese") && tv.sim >= 0.85
        }),
    };

    let mut changed = false;
    let mut cover_url: Option<String> = None;

    if prefer_live_action {
        if let Some(tv) = tv_probe {
            if meta.media_type != MEDIA_TYPE_LIVE_ACTION {
                meta.media_type = MEDIA_TYPE_LIVE_ACTION.to_string();
                changed = true;
            }
            if meta.source_db != "manual" && meta.source_db != "tvmaze" {
                meta.source_db = "tvmaze".to_string();
                changed = true;
            }
            if meta.anilist_root_id != 0 {
                meta.anilist_root_id = 0;
                changed = true;
            }
            if tv.id > 0 && meta.tvmaze_id != tv.id {
                meta.tvmaze_id = tv.id;
                changed = true;
            }
            if !tv.imdb_id.is_empty() && meta.imdb_id != tv.imdb_id {
                meta.imdb_id = tv.imdb_id.clone();
                changed = true;
            }
            if tv.year.is_some() && meta.year != tv.year {
                meta.year = tv.year;
                changed = true;
            }
            if !tv.name.is_empty() && (meta.title.is_empty() || force_refresh || meta.source_db != "manual") {
                if meta.title != tv.name {
                    meta.title = tv.name.clone();
                    changed = true;
                }
            }
            if !tv.summary.is_empty() && (meta.description.is_empty() || force_refresh) {
                if meta.description != tv.summary {
                    meta.description = tv.summary.clone();
                    changed = true;
                }
            }
            if !tv.genres.is_empty() && (meta.genres.is_empty() || force_refresh) {
                if meta.genres != tv.genres {
                    meta.genres = tv.genres.clone();
                    changed = true;
                }
            }
            if !tv.episodes.is_empty() {
                if force_refresh {
                    meta.episodes = tv.episodes.clone();
                    changed = true;
                } else {
                    for (k, v) in tv.episodes {
                        if meta.episodes.get(&k).map(|x| x.as_str()) != Some(v.as_str()) {
                            meta.episodes.insert(k, v);
                            changed = true;
                        }
                    }
                }
            }
            if !tv.characters.is_empty() && (meta.characters.is_empty() || force_refresh) {
                meta.characters = tv.characters;
                changed = true;
            }
            if tv.cover_url.is_some() {
                cover_url = tv.cover_url;
            }
            if meta.jp_title.is_empty() || force_refresh {
                let (jp, wiki_sum) = fetch_wikipedia_ja_info(&meta.title, MEDIA_TYPE_LIVE_ACTION);
                if !jp.is_empty() && meta.jp_title != jp {
                    meta.jp_title = jp;
                    changed = true;
                }
                if meta.description.is_empty() && !wiki_sum.is_empty() {
                    meta.description = wiki_sum;
                    changed = true;
                }
            }
        }
    } else if manual_type == Some(MEDIA_TYPE_MOVIE) {
        if let Some(im) = search_imdb_title(&primary_q, true) {
            if meta.media_type != MEDIA_TYPE_MOVIE {
                meta.media_type = MEDIA_TYPE_MOVIE.to_string();
                changed = true;
            }
            if meta.source_db != "manual" && meta.source_db != "imdb" {
                meta.source_db = "imdb".to_string();
                changed = true;
            }
            if meta.imdb_id != im.imdb_id {
                meta.imdb_id = im.imdb_id.clone();
                changed = true;
            }
            if im.year.is_some() && meta.year != im.year {
                meta.year = im.year;
                changed = true;
            }
            if !im.title.is_empty() && (meta.title.is_empty() || force_refresh) {
                meta.title = im.title.clone();
                changed = true;
            }
            if im.poster_url.is_some() {
                cover_url = im.poster_url;
            }
            let (jp, wiki_sum) = fetch_wikipedia_ja_info(&meta.title, MEDIA_TYPE_MOVIE);
            if !jp.is_empty() && (meta.jp_title.is_empty() || force_refresh) {
                meta.jp_title = jp;
                changed = true;
            }
            if !wiki_sum.is_empty() && (meta.description.is_empty() || force_refresh) {
                meta.description = wiki_sum;
                changed = true;
            }
        }
    } else {
        // Primary Anime path (strict AniList match inside kitsunekko::fetch_anilist_strict_for_series)
        let al_res = crate::kitsunekko::fetch_anilist_strict_for_series(&mut meta, &queries, force_refresh);
        if let Some((al_changed, al_cover, al_is_movie)) = al_res {
            changed |= al_changed;
            if al_cover.is_some() {
                cover_url = al_cover;
            }
            let target_mt = if al_is_movie { MEDIA_TYPE_ANIME_MOVIE } else { MEDIA_TYPE_ANIME };
            if meta.source_db != "manual" {
                if meta.media_type != target_mt {
                    meta.media_type = target_mt.to_string();
                    changed = true;
                }
                if meta.source_db != "anilist" {
                    meta.source_db = "anilist".to_string();
                    changed = true;
                }
            }
            // Enrich AniList show with TVMaze episode table & IMDb ID ONLY if TVMaze strictly matches
            if let Some(tv) = tv_probe {
                if !tv.imdb_id.is_empty() && meta.imdb_id.is_empty() {
                    meta.imdb_id = tv.imdb_id;
                    changed = true;
                }
                if tv.id > 0 && meta.tvmaze_id == 0 {
                    meta.tvmaze_id = tv.id;
                    changed = true;
                }
                for (k, v) in tv.episodes {
                    if meta.episodes.get(&k).map(|x| x.as_str()) != Some(v.as_str()) {
                        meta.episodes.insert(k, v);
                        changed = true;
                    }
                }
                if cover_url.is_none() {
                    cover_url = tv.cover_url;
                }
            } else if al_is_movie && meta.imdb_id.is_empty() {
                if let Some(im) = search_imdb_title(&meta.title, true) {
                    meta.imdb_id = im.imdb_id;
                    changed = true;
                }
            }
        } else if let Some(tv) = tv_probe {
            // AniList had NO strict match -> TVMaze fallback (Live Action or TV)
            let mt = if tv.is_live_action() { MEDIA_TYPE_LIVE_ACTION } else { MEDIA_TYPE_ANIME };
            if meta.source_db != "manual" {
                meta.media_type = mt.to_string();
                meta.source_db = "tvmaze".to_string();
            }
            meta.tvmaze_id = tv.id;
            if !tv.imdb_id.is_empty() {
                meta.imdb_id = tv.imdb_id;
            }
            if tv.year.is_some() {
                meta.year = tv.year;
            }
            if !tv.name.is_empty() {
                meta.title = tv.name;
            }
            if !tv.summary.is_empty() {
                meta.description = tv.summary;
            }
            if !tv.genres.is_empty() {
                meta.genres = tv.genres;
            }
            if !tv.episodes.is_empty() {
                meta.episodes = tv.episodes;
            }
            if !tv.characters.is_empty() {
                meta.characters = tv.characters;
            }
            cover_url = tv.cover_url;
            let (jp, wiki_sum) = fetch_wikipedia_ja_info(&meta.title, mt);
            if !jp.is_empty() {
                meta.jp_title = jp;
            }
            if meta.description.is_empty() && !wiki_sum.is_empty() {
                meta.description = wiki_sum;
            }
            changed = true;
        } else if let Some(im) = search_imdb_title(&primary_q, looks_like_movie || true) {
            // AniList + TVMaze both missed -> IMDb Movie / Live Action fallback!
            let mt = if im.qid.eq_ignore_ascii_case("movie") || looks_like_movie {
                MEDIA_TYPE_MOVIE
            } else {
                MEDIA_TYPE_LIVE_ACTION
            };
            if meta.source_db != "manual" {
                meta.media_type = mt.to_string();
                meta.source_db = "imdb".to_string();
            }
            meta.imdb_id = im.imdb_id;
            meta.year = im.year;
            if !im.title.is_empty() {
                meta.title = im.title;
            }
            cover_url = im.poster_url;
            let (jp, wiki_sum) = fetch_wikipedia_ja_info(&meta.title, mt);
            if !jp.is_empty() {
                meta.jp_title = jp;
            }
            if !wiki_sum.is_empty() {
                meta.description = wiki_sum;
            }
            changed = true;
        }
    }

    if changed || (!meta_path.exists() && (!meta.title.is_empty() || !meta.episodes.is_empty())) {
        if let Ok(s) = serde_json::to_string_pretty(&meta) {
            let _ = fs::write(&meta_path, s);
        }
    }

    // Download cover.jpg if missing or force_refresh
    let has_local_cover = !force_refresh
        && ["cover.jpg", "cover.jpeg", "cover.png", "cover.webp"]
            .iter()
            .any(|name| series_dir.join(name).exists());
    if !has_local_cover {
        if let Some(img_url) = cover_url {
            if let Ok(bytes) = https_get_bytes(&img_url) {
                if bytes.len() >= 1024 && fs::write(series_dir.join("cover.jpg"), &bytes).is_ok() {
                    changed = true;
                }
            }
        }
    }

    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_strict_title_match_rejects_alice_wonderland_for_borderland() {
        let (ok, _sim) = strict_title_match("Alice in Borderland", "Alice in Wonderland");
        assert!(
            !ok,
            "Alice in Borderland MUST NOT match Alice in Wonderland"
        );
        let (ok_exact, sim_exact) = strict_title_match("Alice in Borderland", "Alice in Borderland");
        assert!(ok_exact && sim_exact >= 0.99);
    }

    #[test]
    fn test_strict_title_match_accepts_legitimate_anime_variants() {
        assert!(strict_title_match("Steins;Gate", "Steins;Gate").0);
        assert!(strict_title_match("Dr. STONE", "Dr. STONE").0);
        assert!(strict_title_match("Attack on Titan", "Attack on Titan").0);
        assert!(strict_title_match("Demon Slayer Kimetsu no Yaiba", "Demon Slayer: Kimetsu no Yaiba").0);
        assert!(!strict_title_match("Fire Force", "Fire Punch").0);
    }

    #[test]
    fn test_media_type_normalization() {
        assert_eq!(normalize_media_type("live_action"), MEDIA_TYPE_LIVE_ACTION);
        assert_eq!(normalize_media_type("J-Drama"), MEDIA_TYPE_LIVE_ACTION);
        assert_eq!(normalize_media_type("movie"), MEDIA_TYPE_MOVIE);
        assert_eq!(normalize_media_type("anime_movie"), MEDIA_TYPE_ANIME_MOVIE);
        assert_eq!(normalize_media_type(""), MEDIA_TYPE_ANIME);
    }

    #[test]
    fn test_strip_helpers() {
        assert_eq!(strip_html_tags("<p>Hello <b>world</b> &amp; friends</p>"), "Hello world & friends");
        assert_eq!(strip_wiki_disambig("今際の国のアリス (テレビドラマ)"), "今際の国のアリス");
    }

    mod prop_tests {
        use super::*;
        use proptest::prelude::*;

        proptest! {
            #[test]
            fn prop_media_type_and_title_matching_invariants(
                raw_type in "\\PC{0,64}",
                t1 in "[A-Za-z0-9 :;-]{1,48}",
                t2 in "\\PC{0,48}",
            ) {
                let mt = normalize_media_type(&raw_type);
                prop_assert!(
                    mt == MEDIA_TYPE_ANIME
                        || mt == MEDIA_TYPE_LIVE_ACTION
                        || mt == MEDIA_TYPE_MOVIE
                        || mt == MEDIA_TYPE_ANIME_MOVIE
                );
                let (_ok, sim) = strict_title_match(&t1, &t2);
                prop_assert!(sim.is_finite() && (0.0..=1.0001).contains(&sim));

                // Reflexivity on non-empty alphanumeric titles
                if t1.chars().any(|c| c.is_ascii_alphanumeric()) {
                    let (same, same_sim) = strict_title_match(&t1, &t1);
                    prop_assert!(same && same_sim >= 0.99);
                }
            }
        }
    }
}
