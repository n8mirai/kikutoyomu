use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use crate::models::{AnimeSeries, CustomAnimeMeta, Episode, Playlist, PlaylistItem};
use crate::subs::is_subtitle_file;

struct CatalogSeed {
    id: &'static str,
    title: &'static str,
    jp_title: &'static str,
    subtitle: &'static str,
    accent: &'static str,
    aliases: &'static [&'static str],
    episodes: &'static [(u32, &'static str, &'static str)],
}

const BUILTIN_CATALOG: &[CatalogSeed] = &[
    CatalogSeed {
        id: "my-hero-academia",
        title: "My Hero Academia",
        jp_title: "僕のヒーローアカデミア",
        subtitle: "Season 1",
        accent: "#EE4766",
        aliases: &[
            "mha",
            "bnha",
            "my hero",
            "myhero",
            "hero academia",
            "boku no hero",
            "bokunohero",
            "僕のヒーロー",
            "ヒロアカ",
        ],
        episodes: &[
            (1, "Izuku Midoriya: Origin", "緑谷出久：オリジン"),
            (2, "What It Takes to Be a Hero", "ヒーローの条件"),
            (3, "Roaring Muscles", "うなれ筋肉"),
            (4, "Start Line", "スタートライン"),
            (5, "What I Can Do For Now", "今 僕に出来ることを"),
            (6, "Rage, You Damned Nerd", "猛れクソナード"),
            (7, "Deku vs. Kacchan", "デクvsかっちゃん"),
            (8, "Bakugo's Start Line", "スタートライン、爆豪の。"),
            (9, "Yeah, Just Do Your Best, Ida!", "いいぞガンバレ飯田くん！"),
            (10, "Encounter with the Unknown", "未知との遭遇"),
            (11, "Game Over", "ゲームオーバー"),
            (12, "All Might", "オールマイト"),
            (13, "In Each of Our Hearts", "各々の胸に"),
        ],
    },
    CatalogSeed {
        id: "monster",
        title: "Monster",
        jp_title: "モンスター",
        subtitle: "Episodes 1–24",
        accent: "#B49DE0",
        aliases: &["monster", "モンスター", "tenma", "johan"],
        episodes: &[
            (1, "Herr Dr. Tenma", "ヘルDr.テンマ"),
            (2, "Downfall", "転落"),
            (3, "Murder Event", "殺人事件"),
            (4, "The Night of Execution", "処刑の夜"),
            (5, "The Girl from Heidelberg", "ハイデルベルクの少女"),
            (6, "Disappearance Report", "失踪記事"),
            (7, "Mansion of Tragedy", "惨劇の館"),
            (8, "The Fugitive", "追われる身"),
            (9, "The Old Soldier and the Girl", "老兵と少女"),
            (10, "An Erased Past", "消された過去"),
            (11, "511 Kinderheim", "511キンダーハイム"),
            (12, "A Modest Experiment", "ささやかな実験"),
            (13, "Petra and Schuhmann", "ペトラとシューマン"),
            (14, "The Last Man, the Last Woman", "残された男・残された女"),
            (15, "Be My Baby", "ビー・マイ・ベイビー"),
            (16, "Wolf's Confession", "ヴォルフの告白"),
            (17, "Reunion", "再会"),
            (18, "Five Spoonfuls of Sugar", "五杯目の砂糖"),
            (19, "The Monster's Abyss", "怪物の深淵"),
            (20, "Journey to Freiham", "フライハムへの旅"),
            (21, "A Wonderful Holiday", "幸せな休日"),
            (22, "Lunge's Trap", "ルンゲの罠"),
            (23, "Eva's Confession", "エヴァの告白"),
            (24, "The Men's Dining Table", "男達の食卓"),
        ],
    },
    CatalogSeed {
        id: "example-japanese-stories",
        title: "Japanese Stories",
        jp_title: "日本語の物語",
        subtitle: "Public Domain LibriVox",
        accent: "#2ECC40",
        aliases: &[
            "toshishun",
            "garasudo",
            "hyakunin",
            "botchan",
            "akutagawa",
            "soseki",
            "stories",
            "example",
        ],
        episodes: &[],
    },
    CatalogSeed {
        id: "great-pretender",
        title: "Great Pretender",
        jp_title: "グレートプリテンダー",
        subtitle: "Cases 1–3",
        accent: "#F6D47A",
        aliases: &["great pretender", "greatpretender", "pretender", "グレートプリテンダー"],
        episodes: &[
            (1, "Case 1_1: Los Angeles Connection", "CASE1_1 ロサンゼルス・コネクション"),
            (2, "Case 1_2: Los Angeles Connection", "CASE1_2 ロサンゼルス・コネクション"),
            (3, "Case 1_3: Los Angeles Connection", "CASE1_3 ロサンゼルス・コネクション"),
            (4, "Case 1_4: Los Angeles Connection", "CASE1_4 ロサンゼルス・コネクション"),
            (5, "Case 1_5: Los Angeles Connection", "CASE1_5 ロサンゼルス・コネクション"),
            (6, "Case 2_1: Singapore Sky", "CASE2_1 シンガポール・スカイ"),
            (7, "Case 2_2: Singapore Sky", "CASE2_2 シンガポール・スカイ"),
            (8, "Case 2_3: Singapore Sky", "CASE2_3 シンガポール・スカイ"),
            (9, "Case 2_4: Singapore Sky", "CASE2_4 シンガポール・スカイ"),
            (10, "Case 2_5: Singapore Sky", "CASE2_5 シンガポール・スカイ"),
            (11, "Case 3_1: Snow of London", "CASE3_1 ロンドンの雪"),
            (12, "Case 3_2: Snow of London", "CASE3_2 ロンドンの雪"),
            (13, "Case 3_3: Snow of London", "CASE3_3 ロンドンの雪"),
            (14, "Case 3_4: Snow of London", "CASE3_4 ロンドンの雪"),
        ],
    },
    CatalogSeed {
        id: "death-note",
        title: "Death Note",
        jp_title: "デスノート",
        subtitle: "Episodes 1–12",
        accent: "#EE4766",
        aliases: &["death note", "deathnote", "デスノート"],
        episodes: &[
            (1, "Rebirth", "新生"),
            (2, "Confrontation", "対決"),
            (3, "Dealings", "取引"),
            (4, "Pursuit", "追跡"),
            (5, "Tactics", "駆引"),
            (6, "Unraveling", "綻び"),
            (7, "Overcast", "曇天"),
            (8, "Glare", "目線"),
            (9, "Encounter", "接触"),
            (10, "Doubt", "疑惑"),
            (11, "Assault", "突入"),
            (12, "Love", "恋心"),
        ],
    },
    CatalogSeed {
        id: "spy-x-family",
        title: "Spy × Family",
        jp_title: "スパイファミリー",
        subtitle: "Cour 1",
        accent: "#FF7A8F",
        aliases: &["spy x family", "spyxfamily", "spy family", "スパイファミリー"],
        episodes: &[
            (1, "Operation Strix", "オペレーション〈梟〉"),
            (2, "Secure a Wife", "妻役を確保せよ"),
            (3, "Prepare for the Interview", "受験対策をせよ"),
            (4, "The Prestigious School's Interview", "名門校面接試験"),
            (5, "Will They Pass or Fail?", "合否の行方"),
            (6, "The Friendship Scheme", "ナカヨシ作戦"),
            (7, "The Target's Second Son", "標的の次男"),
            (8, "The Counter-Secret Police Cover Operation", "対秘密警察偽装作戦"),
            (9, "Show Off How in Love You Are", "ラブラブを見せつけよ"),
            (10, "The Great Dodgeball Plan", "ドッジボール大作戦"),
            (11, "Stella", "〈星〉"),
            (12, "Penguin Park", "ペンギンパーク"),
        ],
    },
    CatalogSeed {
        id: "fullmetal-alchemist-brotherhood",
        title: "Fullmetal Alchemist: Brotherhood",
        jp_title: "鋼の錬金術師",
        subtitle: "Episodes 1–12",
        accent: "#F9A893",
        aliases: &[
            "fmab",
            "fma",
            "fullmetal",
            "brotherhood",
            "hagaren",
            "鋼の錬金術師",
        ],
        episodes: &[
            (1, "Fullmetal Alchemist", "鋼の錬金術師"),
            (2, "The First Day", "はじまりの日"),
            (3, "City of Heresy", "邪教の街"),
            (4, "An Alchemist's Anguish", "錬金術師の苦悩"),
            (5, "Rain of Sorrows", "哀しみの雨"),
            (6, "Road of Hope", "希望の道"),
            (7, "Hidden Truths", "隠された真実"),
            (8, "The Fifth Laboratory", "第五研究所"),
            (9, "Created Feelings", "創られた想い"),
            (10, "Separate Destinations", "それぞれの行く先"),
            (11, "Miracle at Rush Valley", "ラッシュバレーの奇跡"),
            (12, "One Is All, All Is One", "一は全、全は一"),
        ],
    },
    CatalogSeed {
        id: "steins-gate",
        title: "Steins;Gate",
        jp_title: "シュタインズ・ゲート",
        subtitle: "Episodes 1–12",
        accent: "#B49DE0",
        aliases: &["steins gate", "steinsgate", "steins;gate", "シュタインズ", "シュタゲ"],
        episodes: &[
            (1, "Turning Point", "始まりと終わりのプロローグ"),
            (2, "Time Travel Paranoia", "時間跳躍のパラノイア"),
            (3, "Parallel World Paranoia", "並列過程のパラノイア"),
            (4, "Interpreter Rendezvous", "空理彷徨のランデヴー"),
            (5, "Starmine Rendezvous", "電荷衝突のランデヴー"),
            (6, "Butterfly Effect's Divergence", "蝶翼のダイバージェンス"),
            (7, "Divergence Singularity", "断層のダイバージェンス"),
            (8, "Chaos Theory Homeostasis I", "夢幻のホメオスタシス"),
            (9, "Chaos Theory Homeostasis II", "幻相のホメオスタシス"),
            (10, "Chaos Theory Homeostasis III", "相生のホメオスタシス"),
            (11, "Dogma in Event Horizon", "時空境界のドグマ"),
            (12, "Dogma in Ergosphere", "静止限界のドグマ"),
        ],
    },
    CatalogSeed {
        id: "attack-on-titan",
        title: "Attack on Titan",
        jp_title: "進撃の巨人",
        subtitle: "Season 1",
        accent: "#EE4766",
        aliases: &[
            "aot",
            "snk",
            "attack on titan",
            "attackontitan",
            "shingeki",
            "進撃の巨人",
        ],
        episodes: &[
            (1, "To You, in 2000 Years", "二千年後の君へ"),
            (2, "That Day", "その日"),
            (3, "A Dim Light Amid Despair", "絶望の中で鈍く光る"),
            (4, "The Night of the Closing Ceremony", "解散式の夜"),
            (5, "First Battle", "初陣"),
            (6, "The World the Girl Saw", "少女が見た世界"),
            (7, "Small Blade", "小さな刃"),
            (8, "I Can Hear His Heartbeat", "心臓の鼓動が聞こえる"),
            (9, "Whereabouts of His Left Arm", "左腕の行方"),
            (10, "Response", "応える"),
            (11, "Idol", "偶像"),
            (12, "Wound", "傷"),
        ],
    },
];

pub fn is_audio_file(path: &Path) -> bool {
    if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
        if name.contains(".whisper_tmp.") {
            return false;
        }
    }
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "mp3" | "m4a" | "ogg" | "opus" | "wav" | "flac" | "webm" | "aac" | "mp4" | "mkv" | "mov" | "m4v"
    )
}

pub fn is_cover_file(path: &Path) -> bool {
    let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
        return false;
    };
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let stem_low = stem.to_ascii_lowercase();
    let ext_low = ext.to_ascii_lowercase();
    matches!(
        stem_low.as_str(),
        "cover" | "folder" | "poster" | "thumb" | "thumbnail"
    ) && matches!(ext_low.as_str(), "jpg" | "jpeg" | "png" | "webp" | "svg")
}

pub fn slugify(raw: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        format!("anime-{}", crate::timeutil::now_unix_secs())
    } else {
        trimmed
    }
}

/// Natural numeric-aware string comparison: "ep2.mp3" < "ep10.mp3", "S01E02" < "S01E10".
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = a.chars().peekable();
    let mut ib = b.chars().peekable();

    loop {
        match (ia.peek().copied(), ib.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(ca), Some(cb)) if ca.is_ascii_digit() && cb.is_ascii_digit() => {
                let mut na = String::new();
                while let Some(&c) = ia.peek() {
                    if c.is_ascii_digit() {
                        na.push(c);
                        ia.next();
                    } else {
                        break;
                    }
                }
                let mut nb = String::new();
                while let Some(&c) = ib.peek() {
                    if c.is_ascii_digit() {
                        nb.push(c);
                        ib.next();
                    } else {
                        break;
                    }
                }
                let va = na.trim_start_matches('0');
                let vb = nb.trim_start_matches('0');
                let cmp = va.len().cmp(&vb.len()).then_with(|| va.cmp(vb));
                if cmp != Ordering::Equal {
                    return cmp;
                }
                let len_cmp = na.len().cmp(&nb.len());
                if len_cmp != Ordering::Equal {
                    return len_cmp;
                }
            }
            (Some(ca), Some(cb)) => {
                ia.next();
                ib.next();
                let cmp = ca.to_ascii_lowercase().cmp(&cb.to_ascii_lowercase());
                if cmp != Ordering::Equal {
                    return cmp;
                }
            }
        }
    }
}

pub fn detect_anime_for_file(
    filename: &str,
    rel_path: &str,
    library: &[AnimeSeries],
) -> Option<String> {
    let hay = format!("{} {}", rel_path, filename).to_lowercase();
    let hay_compact: String = hay
        .chars()
        .filter(|c| c.is_alphanumeric() || !c.is_ascii())
        .collect();

    for seed in BUILTIN_CATALOG {
        for &alias in seed.aliases {
            let a_low = alias.to_lowercase();
            let a_comp: String = a_low
                .chars()
                .filter(|c| c.is_alphanumeric() || !c.is_ascii())
                .collect();
            if hay.contains(&a_low) || (!a_comp.is_empty() && hay_compact.contains(&a_comp)) {
                return Some(seed.id.to_string());
            }
        }
    }

    for anime in library {
        let id_sp = anime.id.replace('-', " ");
        let title_low = anime.title.to_lowercase();
        let title_comp: String = title_low
            .chars()
            .filter(|c| c.is_alphanumeric() || !c.is_ascii())
            .collect();
        if hay.contains(&anime.id.to_lowercase())
            || hay.contains(&id_sp)
            || (!title_low.is_empty() && hay.contains(&title_low))
            || (title_comp.len() >= 4 && hay_compact.contains(&title_comp))
            || (!anime.jp_title.is_empty() && hay.contains(&anime.jp_title.to_lowercase()))
        {
            return Some(anime.id.clone());
        }
    }

    None
}

fn deleted_anime_path(media_root: &Path) -> PathBuf {
    media_root.join(".deleted_anime.json")
}

pub fn load_deleted_anime(media_root: &Path) -> HashSet<String> {
    let Ok(s) = fs::read_to_string(deleted_anime_path(media_root)) else {
        return HashSet::new();
    };
    serde_json::from_str::<Vec<String>>(&s)
        .unwrap_or_default()
        .into_iter()
        .collect()
}

pub fn mark_anime_deleted(media_root: &Path, id: &str) {
    let mut set = load_deleted_anime(media_root);
    set.insert(id.to_string());
    let mut list: Vec<String> = set.into_iter().collect();
    list.sort();
    let _ = fs::create_dir_all(media_root);
    if let Ok(json_s) = serde_json::to_string_pretty(&list) {
        let _ = fs::write(deleted_anime_path(media_root), json_s);
    }
}

pub fn unmark_anime_deleted(media_root: &Path, id: &str) {
    let mut set = load_deleted_anime(media_root);
    if set.remove(id) {
        let mut list: Vec<String> = set.into_iter().collect();
        list.sort();
        if let Ok(json_s) = serde_json::to_string_pretty(&list) {
            let _ = fs::write(deleted_anime_path(media_root), json_s);
        }
    }
}

pub fn ensure_seed_folders(media_root: &Path) {
    let _ = fs::create_dir_all(media_root);
    let deleted = load_deleted_anime(media_root);
    for seed in BUILTIN_CATALOG {
        if deleted.contains(seed.id) {
            continue;
        }
        let _ = fs::create_dir_all(media_root.join(seed.id));
    }
}

pub fn japanese_stories_items(library: &[AnimeSeries]) -> Vec<PlaylistItem> {
    let Some(stories) = library.iter().find(|a| a.id == "example-japanese-stories") else {
        return Vec::new();
    };
    stories
        .episodes
        .iter()
        .filter(|e| e.available)
        .map(|e| PlaylistItem {
            anime_id: "example-japanese-stories".into(),
            episode_id: e.id.clone(),
        })
        .collect()
}

pub fn default_playlists(library: &[AnimeSeries]) -> Vec<Playlist> {
    vec![
        Playlist {
            id: "pl-japanese-stories".into(),
            name: "Japanese Stories".into(),
            description: "Classic Japanese literature narration (Akutagawa, Sōseki & Hyakunin Isshu)".into(),
            items: japanese_stories_items(library),
        },
        Playlist {
            id: "pl-mha-monster".into(),
            name: "MHA × Monster".into(),
            description: "Alternating episodes — plays automatically once MP3s are added".into(),
            items: vec![
                PlaylistItem {
                    anime_id: "my-hero-academia".into(),
                    episode_id: "ep-01".into(),
                },
                PlaylistItem {
                    anime_id: "monster".into(),
                    episode_id: "ep-01".into(),
                },
                PlaylistItem {
                    anime_id: "my-hero-academia".into(),
                    episode_id: "ep-02".into(),
                },
                PlaylistItem {
                    anime_id: "monster".into(),
                    episode_id: "ep-02".into(),
                },
            ],
        },
    ]
}

pub fn sync_japanese_stories_playlist(playlists: &mut Vec<Playlist>, library: &[AnimeSeries]) {
    let items = japanese_stories_items(library);
    if items.is_empty() {
        return;
    }
    // Upgrade legacy "pl-starter" id or update existing "pl-japanese-stories"
    if let Some(pl) = playlists
        .iter_mut()
        .find(|p| p.id == "pl-japanese-stories" || p.id == "pl-starter")
    {
        pl.id = "pl-japanese-stories".into();
        pl.name = "Japanese Stories".into();
        pl.description =
            "Classic Japanese literature narration (Akutagawa, Sōseki & Hyakunin Isshu)".into();
        pl.items = items;
    } else {
        playlists.insert(
            0,
            Playlist {
                id: "pl-japanese-stories".into(),
                name: "Japanese Stories".into(),
                description:
                    "Classic Japanese literature narration (Akutagawa, Sōseki & Hyakunin Isshu)"
                        .into(),
                items,
            },
        );
    }
}

pub fn is_extra_or_special_filename(filename: &str) -> bool {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);
    let u = stem.to_ascii_uppercase();
    // Explicit S00 prefix (e.g. "S00 - ...", "S00E01")
    if u.starts_with("S00 ") || u.starts_with("S00-") || u.starts_with("S00_") || u.starts_with("S00.") || u.contains("S00E") {
        return true;
    }
    if u.contains("NCOP")
        || u.contains("NCED")
        || u.contains("TEXTLESS")
        || u.contains("[SP")
        || u.contains("(SP")
        || u.contains(" SP ")
        || u.contains("SPECIAL")
        || u.contains("MOVIE")
        || u.contains(" OVA")
        || u.contains("OVA ")
        || u.contains("OVA-")
        || u.contains(" OAD")
        || u.contains(" - OP")
        || u.contains(" - ED")
    {
        return true;
    }
    false
}

fn strip_brackets_and_parens(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut sq = 0usize;
    let mut pa = 0usize;
    for ch in s.chars() {
        match ch {
            '[' => sq += 1,
            ']' => sq = sq.saturating_sub(1),
            '(' => pa += 1,
            ')' => pa = pa.saturating_sub(1),
            _ if sq == 0 && pa == 0 => out.push(ch),
            _ => {}
        }
    }
    out
}

fn extract_ep_num_from_upper(upper: &str) -> Option<u32> {
    let bytes = upper.as_bytes();
    // 1. EPxx / E04 / Episode 04 pattern
    for i in 0..bytes.len() {
        if bytes[i] == b'E' {
            if i > 0 && bytes[i - 1].is_ascii_alphabetic() {
                continue;
            }
            let mut j = i + 1;
            if upper[j..].starts_with("PISODE") {
                j += 6;
            } else if j < bytes.len() && bytes[j] == b'P' {
                j += 1;
            }
            while j < bytes.len() && matches!(bytes[j], b' ' | b'.' | b'_' | b'-' | b'#') {
                j += 1;
            }
            let start = j;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > start {
                if let Ok(n) = upper[start..j].parse::<u32>() {
                    if n > 0 && n < 2000 {
                        return Some(n);
                    }
                }
            }
        }
    }

    // 2. Leading number
    let trimmed = upper.trim_start();
    let tb = trimmed.as_bytes();
    let mut end = 0;
    while end < tb.len() && tb[end].is_ascii_digit() {
        end += 1;
    }
    if end > 0 && (end == tb.len() || !tb[end].is_ascii_alphabetic()) {
        if let Ok(n) = trimmed[..end].parse::<u32>() {
            if n > 0 && n < 2000 {
                return Some(n);
            }
        }
    }

    // 3. Standalone number (skip resolutions/bitrates/codecs like 1080p, 720p, 10bit, x265)
    let mut last_num: Option<u32> = None;
    let mut k = 0;
    while k < bytes.len() {
        if bytes[k].is_ascii_digit() {
            let s = k;
            while k < bytes.len() && bytes[k].is_ascii_digit() {
                k += 1;
            }
            let prev_alpha = s > 0 && bytes[s - 1].is_ascii_alphabetic();
            let next_tag = upper[k..].starts_with("KB")
                || upper[k..].starts_with("P")
                || upper[k..].starts_with("BIT");
            if !prev_alpha && !next_tag {
                if let Ok(n) = upper[s..k].parse::<u32>() {
                    if n > 0 && n < 1500 && !matches!(n, 360 | 480 | 576 | 720 | 1080 | 2160) {
                        last_num = Some(n);
                    }
                }
            }
        } else {
            k += 1;
        }
    }
    last_num
}

pub fn extract_season_episode(filename: &str) -> (u32, Option<u32>) {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);
    let upper = stem.to_ascii_uppercase();
    let bytes = upper.as_bytes();

    // 0. Extras / Specials / Movies / OVAs / NCOP / NCED -> Season 0 (NEVER pollute S01..S08!)
    if is_extra_or_special_filename(filename) {
        // Strip leading "S00 - " / "S01 - " / "S2 " season prefix and brackets before extracting special number
        let clean = strip_brackets_and_parens(&upper);
        let mut work = clean.trim().to_string();
        if work.starts_with('S') {
            let wb = work.as_bytes();
            let mut j = 1;
            while j < wb.len() && wb[j].is_ascii_digit() {
                j += 1;
            }
            if j > 1 && j <= 3 && (j == wb.len() || matches!(wb[j], b' ' | b'-' | b'_' | b'.')) {
                work = work[j..].trim_start_matches([' ', '-', '_', '.']).to_string();
            }
        }
        return (0, extract_ep_num_from_upper(&work));
    }

    // 1. SxxExx pattern (e.g. "[Judas] Boku no Hero Academia - S08E01v2")
    for i in 0..bytes.len() {
        if bytes[i] == b'S' && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric()) {
            let mut j = i + 1;
            let s_start = j;
            while j < bytes.len() && bytes[j].is_ascii_digit() {
                j += 1;
            }
            if j > s_start && j - s_start <= 2 && j < bytes.len() && bytes[j] == b'E' {
                let season = upper[s_start..j].parse::<u32>().unwrap_or(1);
                j += 1;
                let e_start = j;
                while j < bytes.len() && bytes[j].is_ascii_digit() {
                    j += 1;
                }
                if j > e_start {
                    if let Ok(ep) = upper[e_start..j].parse::<u32>() {
                        if ep > 0 && ep < 2000 {
                            return (season, Some(ep));
                        }
                    }
                }
            }
        }
    }

    // 1b. Standalone season marker anywhere outside brackets:
    // e.g. "S02 - [Anime Time] My Hero Academia - 16", "S07 - My Hero Academia - 141", "Season 2 - 04"
    let clean_upper = strip_brackets_and_parens(&upper);
    let cb = clean_upper.as_bytes();
    for i in 0..cb.len() {
        if cb[i] == b'S' && (i == 0 || !cb[i - 1].is_ascii_alphanumeric()) {
            let mut j = i + 1;
            if clean_upper[j..].starts_with("EASON") {
                j += 5;
                while j < cb.len() && matches!(cb[j], b' ' | b'.' | b'_') {
                    j += 1;
                }
            }
            let s_start = j;
            while j < cb.len() && cb[j].is_ascii_digit() {
                j += 1;
            }
            let after_ok = j == cb.len() || matches!(cb[j], b' ' | b'-' | b'_' | b'.');
            if j > s_start && j - s_start <= 2 && after_ok {
                if let Ok(season) = clean_upper[s_start..j].parse::<u32>() {
                    if (1..=30).contains(&season) {
                        // Remove this season token and extract the episode number from the rest!
                        let remainder = format!("{} {}", &clean_upper[..i], &clean_upper[j..]);
                        let ep = extract_ep_num_from_upper(&remainder);
                        return (season, ep);
                    }
                }
            }
        }
    }

    // 2. Fallback: Season 1 + episode number from bracket-stripped filename
    (1, extract_ep_num_from_upper(&clean_upper))
}

fn clean_display_title(filename: &str) -> String {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);
    let mut s = stem.replace('_', " ").trim().to_string();
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i > 0 && i < bytes.len() {
        let rest = s[i..].trim_start();
        if let Some(after) = rest
            .strip_prefix('-')
            .or_else(|| rest.strip_prefix('.'))
            .or_else(|| rest.strip_prefix('–'))
        {
            let trimmed = after.trim();
            if !trimmed.is_empty() {
                s = trimmed.to_string();
            }
        }
    }
    s
}

pub fn estimate_mp3_duration(path: &Path, file_size: u64) -> Option<u64> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if ext != "mp3" || file_size < 128 {
        return None;
    }
    let mut f = fs::File::open(path).ok()?;
    let mut header10 = [0u8; 10];
    f.read_exact(&mut header10).ok()?;

    let mut offset: u64 = 0;
    if &header10[0..3] == b"ID3" {
        let sz = ((header10[6] as u64 & 0x7F) << 21)
            | ((header10[7] as u64 & 0x7F) << 14)
            | ((header10[8] as u64 & 0x7F) << 7)
            | (header10[9] as u64 & 0x7F);
        offset = 10 + sz;
    }
    f.seek(SeekFrom::Start(offset)).ok()?;

    let mut buf = vec![0u8; 16384];
    let n = f.read(&mut buf).ok()?;
    if n < 4 {
        return None;
    }

    for i in 0..n.saturating_sub(4) {
        if buf[i] == 0xFF && (buf[i + 1] & 0xE0) == 0xE0 {
            let version_bits = (buf[i + 1] >> 3) & 0x03;
            let layer_bits = (buf[i + 1] >> 1) & 0x03;
            let bitrate_idx = ((buf[i + 2] >> 4) & 0x0F) as usize;
            let sr_idx = ((buf[i + 2] >> 2) & 0x03) as usize;

            if version_bits == 1
                || layer_bits != 1
                || bitrate_idx == 0
                || bitrate_idx == 15
                || sr_idx == 3
            {
                continue;
            }
            const BR_V1_L3: [u64; 16] = [
                0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0,
            ];
            const BR_V2_L3: [u64; 16] = [
                0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0,
            ];
            let kbps = if version_bits == 3 {
                BR_V1_L3[bitrate_idx]
            } else {
                BR_V2_L3[bitrate_idx]
            };
            if kbps == 0 {
                continue;
            }
            let audio_bytes = file_size.saturating_sub(offset);
            let secs = (audio_bytes * 8) / (kbps * 1000);
            if secs > 0 {
                return Some(secs);
            }
        }
    }
    None
}

fn title_from_slug(slug: &str) -> String {
    slug.split(['-', '_'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn load_series_aliases(media_root: &Path) -> HashMap<String, String> {
    let p = media_root.join(".series_aliases.json");
    fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
        .unwrap_or_default()
}

fn save_series_aliases(media_root: &Path, aliases: &HashMap<String, String>) {
    let p = media_root.join(".series_aliases.json");
    if let Ok(s) = serde_json::to_string_pretty(aliases) {
        let _ = fs::write(&p, s);
    }
}

fn strip_slug_season_suffix(slug: &str) -> String {
    let parts: Vec<&str> = slug.split('-').filter(|s| !s.is_empty()).collect();
    let mut kept: Vec<&str> = Vec::new();
    for (i, &w) in parts.iter().enumerate() {
        let low = w.to_ascii_lowercase();
        let is_season_marker = i > 0 && (
            (low.starts_with('s') && low.len() >= 2 && low.chars().nth(1).map(|c| c.is_ascii_digit()).unwrap_or(false)
                && low[1..].chars().all(|c| c.is_ascii_digit() || c == 'p' || c == 'c' || c == 'e'))
            || (low.starts_with('p') && low.len() >= 2 && low.len() <= 3 && low[1..].chars().all(|c| c.is_ascii_digit()))
            || matches!(low.as_str(), "season" | "part" | "cour" | "sp" | "ova" | "specials" | "2nd" | "3rd" | "4th" | "ii" | "iii")
        );
        if is_season_marker {
            break;
        }
        kept.push(w);
    }
    if kept.is_empty() { slug.to_string() } else { kept.join("-") }
}

fn norm_merge_key(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Automatically detects and merges duplicate anime folders (e.g. `jibaku-shounen-hanako-kun` +
/// `jibaku-shounen-hanako-kun-s02p02` or Romaji vs English folders sharing the same AniList title).
/// Preserves all local media, subtitles, thumbnails, skip segments, AND records `.series_aliases.json`
/// so R2-offloaded episodes continue streaming cleanly without re-uploading a single byte!
pub fn merge_duplicate_series_folders(
    media_root: &Path,
    remote_files: &[crate::cloud_sync::RemoteMediaFile],
    deleted: &HashSet<String>,
) -> HashMap<String, String> {
    let mut aliases = load_series_aliases(media_root);
    let mut aliases_dirty = false;

    let mut local_dirs: Vec<String> = Vec::new();
    if let Ok(entries) = fs::read_dir(media_root) {
        for e in entries.flatten() {
            if !e.path().is_dir() {
                continue;
            }
            if let Ok(name) = e.file_name().into_string() {
                if !name.starts_with('.') && !deleted.contains(&name) {
                    local_dirs.push(name);
                }
            }
        }
    }
    local_dirs.sort_by(|a, b| natural_cmp(a, b));

    // Group candidate IDs (local folders + remote-only IDs) by canonical identity key:
    // 1. Normalized `series_meta.json` title (if present & >= 4 chars), else
    // 2. Normalized season-stripped base slug!
    let mut all_ids: Vec<String> = local_dirs.clone();
    let mut seen_all: HashSet<String> = local_dirs.iter().cloned().collect();
    for rf in remote_files {
        if let Some(rest) = rf.key.strip_prefix("media/") {
            if let Some((sid, fname)) = rest.split_once('/') {
                if !sid.is_empty() && !fname.is_empty() && !deleted.contains(sid) && !aliases.contains_key(sid) {
                    if seen_all.insert(sid.to_string()) {
                        all_ids.push(sid.to_string());
                    }
                }
            }
        }
    }

    let mut groups: HashMap<String, Vec<String>> = HashMap::new();
    for id in &all_ids {
        let meta_title: Option<String> = fs::read_to_string(media_root.join(id).join("series_meta.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.get("title").and_then(|t| t.as_str()).map(|s| s.to_string()))
            .filter(|t| norm_merge_key(t).len() >= 4);
        let key = if let Some(t) = meta_title {
            format!("title:{}", norm_merge_key(&t))
        } else {
            let base = strip_slug_season_suffix(id);
            let bn = norm_merge_key(&base);
            if bn.len() >= 4 {
                format!("slug:{}", bn)
            } else {
                format!("id:{}", id)
            }
        };
        groups.entry(key).or_default().push(id.clone());
    }

    // Secondary pass: also merge a `slug:` bucket into a `title:` bucket if their stripped slugs match
    let mut by_slug: HashMap<String, Vec<String>> = HashMap::new();
    for id in &all_ids {
        let base = strip_slug_season_suffix(id);
        let bn = norm_merge_key(&base);
        if bn.len() >= 5 {
            by_slug.entry(bn).or_default().push(id.clone());
        }
    }
    let mut merge_clusters: Vec<Vec<String>> = Vec::new();
    let mut clustered: HashSet<String> = HashSet::new();
    for (_, list) in groups.into_iter().chain(by_slug.into_iter()) {
        if list.len() < 2 {
            continue;
        }
        let fresh: Vec<String> = list.into_iter().filter(|x| !clustered.contains(x)).collect();
        if fresh.len() >= 2 {
            for x in &fresh {
                clustered.insert(x.clone());
            }
            merge_clusters.push(fresh);
        }
    }

    for mut cluster in merge_clusters {
        // Choose canonical primary: prefer clean base slug (no season suffix), then builtin, then shortest slug
        cluster.sort_by(|a, b| {
            let a_clean = strip_slug_season_suffix(a) == *a;
            let b_clean = strip_slug_season_suffix(b) == *b;
            b_clean
                .cmp(&a_clean)
                .then_with(|| a.len().cmp(&b.len()))
                .then_with(|| natural_cmp(a, b))
        });
        let primary = cluster[0].clone();
        let primary_dir = media_root.join(&primary);
        let _ = fs::create_dir_all(&primary_dir);

        for sec in cluster.into_iter().skip(1) {
            if sec == primary {
                continue;
            }
            let sec_dir = media_root.join(&sec);
            if sec_dir.is_dir() {
                // Move all media, subtitles, cover (if primary missing), and .thumbs into primary_dir
                if let Ok(entries) = fs::read_dir(&sec_dir) {
                    for entry in entries.flatten() {
                        let p = entry.path();
                        let Some(fname) = p.file_name().and_then(|n| n.to_str()) else {
                            continue;
                        };
                        if fname == ".thumbs" && p.is_dir() {
                            let dst_thumbs = primary_dir.join(".thumbs");
                            let _ = fs::create_dir_all(&dst_thumbs);
                            if let Ok(te) = fs::read_dir(&p) {
                                for tf in te.flatten() {
                                    if let Some(tn) = tf.file_name().to_str() {
                                        let dest = dst_thumbs.join(tn);
                                        if !dest.exists() {
                                            let _ = fs::rename(tf.path(), dest);
                                        }
                                    }
                                }
                            }
                            continue;
                        }
                        if fname == ".skip_segments.json" {
                            if let Ok(sec_sk) = fs::read_to_string(&p)
                                .ok()
                                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                                .ok_or(())
                            {
                                let pri_sk_path = primary_dir.join(".skip_segments.json");
                                let mut pri_sk = fs::read_to_string(&pri_sk_path)
                                    .ok()
                                    .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                                    .filter(|v| v.is_object())
                                    .unwrap_or_else(|| serde_json::json!({}));
                                if let (Some(po), Some(so)) = (pri_sk.as_object_mut(), sec_sk.as_object()) {
                                    for (k, v) in so {
                                        po.entry(k.clone()).or_insert_with(|| v.clone());
                                    }
                                    if let Ok(out) = serde_json::to_string_pretty(&pri_sk) {
                                        let _ = fs::write(&pri_sk_path, out);
                                    }
                                }
                            }
                            continue;
                        }
                        if fname == "series_meta.json" || fname == "cover.jpg" || fname == "cover.png" {
                            let dest = primary_dir.join(fname);
                            if !dest.exists() {
                                let _ = fs::rename(&p, dest);
                            }
                            continue;
                        }
                        if p.is_file() && (is_audio_file(&p) || is_subtitle_file(&p)) {
                            let dest = primary_dir.join(fname);
                            if !dest.exists() {
                                let _ = fs::rename(&p, dest);
                            }
                        }
                    }
                }
                let _ = fs::remove_dir_all(&sec_dir);
            }
            if aliases.get(&sec).map(|v| v.as_str()) != Some(primary.as_str()) {
                aliases.insert(sec.clone(), primary.clone());
                aliases_dirty = true;
            }
        }
    }

    if aliases_dirty {
        save_series_aliases(media_root, &aliases);
    }
    aliases
}

pub fn scan_library(media_root: &Path, custom_meta: &[CustomAnimeMeta]) -> Vec<AnimeSeries> {
    scan_library_with_remote(media_root, custom_meta, &[])
}

pub fn scan_library_with_remote(
    media_root: &Path,
    custom_meta: &[CustomAnimeMeta],
    remote_files: &[crate::cloud_sync::RemoteMediaFile],
) -> Vec<AnimeSeries> {
    ensure_seed_folders(media_root);
    let deleted = load_deleted_anime(media_root);
    let series_aliases = merge_duplicate_series_folders(media_root, remote_files, &deleted);

    let mut remote_by_series: HashMap<String, Vec<(String, u64)>> = HashMap::new();
    for rf in remote_files {
        if let Some(rest) = rf.key.strip_prefix("media/") {
            if let Some((raw_sid, fname)) = rest.split_once('/') {
                let sid = series_aliases.get(raw_sid).map(|s| s.as_str()).unwrap_or(raw_sid);
                if !sid.is_empty()
                    && !fname.is_empty()
                    && !fname.contains('/')
                    && !deleted.contains(sid)
                    && !deleted.contains(raw_sid)
                    && is_audio_file(Path::new(fname))
                {
                    remote_by_series
                        .entry(sid.to_string())
                        .or_default()
                        .push((fname.to_string(), rf.size));
                }
            }
        }
    }

    let custom_map: HashMap<&str, &CustomAnimeMeta> =
        custom_meta.iter().map(|m| (m.id.as_str(), m)).collect();
    let seed_map: HashMap<&str, &CatalogSeed> =
        BUILTIN_CATALOG.iter().map(|s| (s.id, s)).collect();

    let mut ordered_ids: Vec<String> = BUILTIN_CATALOG
        .iter()
        .filter(|s| !deleted.contains(s.id))
        .map(|s| s.id.to_string())
        .collect();
    let mut seen: HashSet<String> = ordered_ids.iter().cloned().collect();

    for c in custom_meta {
        if deleted.contains(&c.id) {
            continue;
        }
        if seen.insert(c.id.clone()) {
            ordered_ids.push(c.id.clone());
        }
    }

    if let Ok(entries) = fs::read_dir(media_root) {
        let mut discovered: Vec<String> = entries
            .flatten()
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| !n.starts_with('.') && !deleted.contains(n))
            .collect();
        discovered.sort_by(|a, b| natural_cmp(a, b));
        for dir_name in discovered {
            if seen.insert(dir_name.clone()) {
                ordered_ids.push(dir_name);
            }
        }
    }
    let mut remote_only_ids: Vec<String> = remote_by_series
        .keys()
        .filter(|sid| !seen.contains(*sid))
        .cloned()
        .collect();
    remote_only_ids.sort_by(|a, b| natural_cmp(a, b));
    for sid in remote_only_ids {
        if seen.insert(sid.clone()) {
            ordered_ids.push(sid);
        }
    }

    let mut library = Vec::new();

    for id in ordered_ids {
        let folder = media_root.join(&id);
        if !folder.exists() {
            let _ = fs::create_dir_all(&folder);
        }

        let mut cover_file: Option<String> = None;
        let mut audio_files: Vec<(String, PathBuf, u64)> = Vec::new();
        let mut sub_files: Vec<String> = Vec::new();

        if let Ok(entries) = fs::read_dir(&folder) {
            for entry in entries.flatten() {
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let Some(name) = p.file_name().and_then(|n| n.to_str()).map(|s| s.to_string())
                else {
                    continue;
                };
                if is_cover_file(&p) {
                    let replace = match &cover_file {
                        None => true,
                        Some(prev) => prev.ends_with(".svg") && !name.ends_with(".svg"),
                    };
                    if replace {
                        cover_file = Some(name);
                    }
                } else if is_audio_file(&p) {
                    let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    audio_files.push((name, p, sz));
                } else if is_subtitle_file(&p) {
                    sub_files.push(name);
                }
            }
        }
        // Merge R2 cloud-offloaded episodes directly into audio_files so IDs, titles, seasons, thumbs & progress stay 100% identical!
        if let Some(rfiles) = remote_by_series.get(&id) {
            for (rfname, rsize) in rfiles {
                if !audio_files.iter().any(|(n, _, _)| n == rfname) {
                    audio_files.push((rfname.clone(), folder.join(rfname), *rsize));
                }
            }
        }
        sub_files.sort_by(|a, b| natural_cmp(a, b));

        let find_sub = |season: u32, ep_num: u32, audio_name: Option<&str>| -> Option<String> {
            // 1. Exact stem match (or stem + .ja/.jp/.jpn)
            if let Some(af) = audio_name {
                let stem = Path::new(af)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if let Some(m) = sub_files.iter().find(|sf| {
                    let ss = Path::new(sf)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    ss == stem
                        || ss == format!("{}.ja", stem)
                        || ss == format!("{}.jp", stem)
                        || ss == format!("{}.jpn", stem)
                }) {
                    return Some(m.clone());
                }
            }
            // 2. Season + episode number match (ONLY for regular seasons >= 1 — NEVER cross-match S00 specials/movies/NCOPs!)
            if season == 0 {
                return None;
            }
            sub_files
                .iter()
                .find(|sf| {
                    let (sf_s, sf_e) = extract_season_episode(sf);
                    sf_s == season && sf_e == Some(ep_num)
                })
                .cloned()
        };

        audio_files.sort_by(|a, b| {
            let (sa, ea) = extract_season_episode(&a.0);
            let (sb, eb) = extract_season_episode(&b.0);
            let norm_s = |s: u32| if s == 0 { u32::MAX - 1 } else { s }; // Specials (S00E##) sort AFTER main seasons!
            norm_s(sa)
                .cmp(&norm_s(sb))
                .then_with(|| ea.unwrap_or(u32::MAX).cmp(&eb.unwrap_or(u32::MAX)))
                .then_with(|| natural_cmp(&a.0, &b.0))
        });

        let seed = seed_map.get(id.as_str()).copied();
        let custom = custom_map.get(id.as_str()).copied();
        let cached_meta: Option<crate::kitsunekko::CachedSeriesMeta> =
            fs::read_to_string(folder.join("series_meta.json"))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok());

        // Count how many distinct regular seasons (season >= 1) exist in this folder
        let regular_seasons: HashSet<u32> = audio_files
            .iter()
            .map(|(f, _, _)| extract_season_episode(f).0)
            .filter(|&s| s >= 1)
            .collect();
        let is_multi_season = regular_seasons.len() > 1;

        let (title, jp_title, subtitle, accent) = if let Some(c) = custom {
            (
                c.title.clone(),
                c.jp_title.clone(),
                c.subtitle.clone(),
                c.accent.clone(),
            )
        } else if let Some(s) = seed {
            (
                s.title.to_string(),
                s.jp_title.to_string(),
                s.subtitle.to_string(),
                s.accent.to_string(),
            )
        } else if let Some(ref cm) = cached_meta {
            (
                if !cm.title.is_empty() {
                    cm.title.clone()
                } else {
                    title_from_slug(&id)
                },
                cm.jp_title.clone(),
                "Local Anime".into(),
                "#B49DE0".into(),
            )
        } else {
            (
                title_from_slug(&id),
                String::new(),
                "Local Folder".into(),
                "#B49DE0".into(),
            )
        };

        let mut episodes: Vec<Episode> = Vec::new();
        let mut matched_files: HashSet<String> = HashSet::new();

        if let Some(s) = seed {
            if !s.episodes.is_empty() {
                let mut by_num: BTreeMap<u32, &(String, PathBuf, u64)> = BTreeMap::new();
                for af in &audio_files {
                    let (season, ep_opt) = extract_season_episode(&af.0);
                    if season == 1 {
                        if let Some(n) = ep_opt {
                            by_num.entry(n).or_insert(af);
                        }
                    }
                }

                for &(num, ep_title, ep_jp) in s.episodes {
                    if let Some((fname, fpath, fsize)) = by_num.get(&num).copied() {
                        matched_files.insert(fname.clone());
                        let sub = find_sub(1, num, Some(fname));
                        episodes.push(Episode {
                            id: format!("ep-{:02}", num),
                            season: 1,
                            number: num,
                            title: ep_title.to_string(),
                            jp_title: ep_jp.to_string(),
                            filename: Some(fname.clone()),
                            file_size: *fsize,
                            duration_secs: estimate_mp3_duration(fpath, *fsize),
                            available: true,
                            has_subtitles: sub.is_some(),
                            subtitle_file: sub,
                        });
                    } else {
                        let sub = find_sub(1, num, None);
                        episodes.push(Episode {
                            id: format!("ep-{:02}", num),
                            season: 1,
                            number: num,
                            title: ep_title.to_string(),
                            jp_title: ep_jp.to_string(),
                            filename: None,
                            file_size: 0,
                            duration_secs: None,
                            available: false,
                            has_subtitles: sub.is_some(),
                            subtitle_file: sub,
                        });
                    }
                }
            }
        }

        // Per-season minimum episode number so absolute-numbered seasons (e.g. MHA S02 = 14..38)
        // map cleanly onto TVMaze's 1-based per-season episode titles ("2:1".."2:25")!
        let mut season_min_ep: HashMap<u32, u32> = HashMap::new();
        for (f, _, _) in &audio_files {
            let (s, e_opt) = extract_season_episode(f);
            if s >= 1 {
                if let Some(e) = e_opt {
                    season_min_ep
                        .entry(s)
                        .and_modify(|m| *m = (*m).min(e))
                        .or_insert(e);
                }
            }
        }
        let max_s1_file_ep = audio_files
            .iter()
            .filter_map(|(f, _, _)| {
                let (s, e) = extract_season_episode(f);
                if s == 1 { e } else { None }
            })
            .max()
            .unwrap_or(0);
        let mut next_num = episodes
            .iter()
            .map(|e| e.number)
            .max()
            .unwrap_or(0)
            .max(max_s1_file_ep)
            + 1;
        for (fname, fpath, fsize) in audio_files {
            if matched_files.contains(&fname) {
                continue;
            }
            let (season, ep_opt) = extract_season_episode(&fname);
            let num = if season == 1 {
                ep_opt
                    .filter(|n| !episodes.iter().any(|e| e.number == *n))
                    .unwrap_or_else(|| {
                        let n = next_num;
                        next_num += 1;
                        n
                    })
            } else {
                let n = next_num;
                next_num += 1;
                n
            };
            let ep_id = format!("ep-{:02}", num);
            let final_id = if episodes.iter().any(|e| e.id == ep_id) {
                format!("file-{}", slugify(&fname))
            } else {
                ep_id
            };
            let raw_ep = ep_opt.unwrap_or(num);
            let s_min = season_min_ep.get(&season).copied().unwrap_or(1);
            let rel_ep = if season >= 1 && s_min > 1 && raw_ep >= s_min {
                raw_ep - s_min + 1
            } else {
                raw_ep
            };
            let jp = if id == "example-japanese-stories" {
                if fname.contains("Toshishun") {
                    "芥川龍之介・杜子春".into()
                } else if fname.contains("Garasudo") {
                    "夏目漱石・硝子戸の中".into()
                } else if fname.contains("Hyakunin") {
                    "藤原定家・小倉百人一首".into()
                } else if fname.contains("Botchan") {
                    "夏目漱石・坊っちゃん".into()
                } else if fname.contains("Good-Bye") {
                    "太宰治・グッド・バイ".into()
                } else if fname.contains("Gongitsune") {
                    "新美南吉・ごんぎつね".into()
                } else if fname.contains("Akai Rosoku") {
                    "小川未明・赤い蝋燭と人魚".into()
                } else if fname.contains("Kaze Tachinu") {
                    "堀辰雄・風立ちぬ".into()
                } else {
                    "日本語朗読音声".into()
                }
            } else if season > 1 {
                format!("Season {}", season)
            } else if season == 0 {
                "Special".into()
            } else {
                String::new()
            };
            let sub = find_sub(season, raw_ep, Some(&fname));
            let meta_ep_title = if season >= 1 {
                cached_meta.as_ref().and_then(|cm| {
                    let k_rel = format!("{}:{}", season, rel_ep);
                    let k_raw = format!("{}:{}", season, raw_ep);
                    cm.episodes.get(&k_rel).or_else(|| cm.episodes.get(&k_raw)).cloned()
                })
            } else {
                None
            };
            let display_title = if let Some(mt) = meta_ep_title {
                if is_multi_season && season >= 1 {
                    format!("S{}E{:02} · {}", season, rel_ep, mt)
                } else {
                    mt
                }
            } else if season == 0 {
                let cleaned_sp = strip_brackets_and_parens(
                    Path::new(&fname).file_stem().and_then(|s| s.to_str()).unwrap_or(&fname),
                );
                let trimmed_sp = cleaned_sp
                    .trim()
                    .trim_start_matches("S00")
                    .trim_start_matches("S01")
                    .trim_start_matches("S02")
                    .trim_start_matches("S03")
                    .trim_start_matches("S04")
                    .trim_start_matches("S05")
                    .trim_start_matches("S06")
                    .trim_start_matches("S07")
                    .trim_start_matches([' ', '-', '_', '.'])
                    .trim()
                    .to_string();
                if !trimmed_sp.is_empty() {
                    trimmed_sp
                } else {
                    format!("Special {:02}", raw_ep)
                }
            } else if is_multi_season {
                format!("Season {} · Episode {:02}", season, rel_ep)
            } else if let Some(epn) = ep_opt {
                // Clean fallback when not yet fetched from AniList/TVMaze: never dump raw [1080p][BDRIP][x265.OPUS]!
                let raw_clean = clean_display_title(&fname);
                if raw_clean.contains('[') || raw_clean.to_ascii_lowercase().contains("bdrip") || raw_clean.to_ascii_lowercase().contains("1080p") {
                    format!("Episode {:02}", epn)
                } else {
                    raw_clean
                }
            } else {
                clean_display_title(&fname)
            };
            episodes.push(Episode {
                id: final_id,
                season,
                number: num,
                title: display_title,
                jp_title: jp,
                filename: Some(fname),
                file_size: fsize,
                duration_secs: estimate_mp3_duration(&fpath, fsize),
                available: true,
                has_subtitles: sub.is_some(),
                subtitle_file: sub,
            });
        }

        episodes.sort_by(|a, b| {
            a.number.cmp(&b.number).then_with(|| {
                natural_cmp(
                    a.filename.as_deref().unwrap_or(&a.title),
                    b.filename.as_deref().unwrap_or(&b.title),
                )
            })
        });

        let description = cached_meta
            .as_ref()
            .map(|m| m.description.clone())
            .unwrap_or_default();
        let genres = cached_meta
            .as_ref()
            .map(|m| m.genres.clone())
            .unwrap_or_default();
        library.push(AnimeSeries {
            id,
            title,
            jp_title,
            subtitle,
            description,
            genres,
            accent,
            has_cover: cover_file.is_some(),
            cover_file,
            folder_path: folder.to_string_lossy().into_owned(),
            episodes,
        });
    }

    library
}

/// Merges remote Cloudflare R2 media objects (`media/<series_id>/<filename>`) into the local library
/// so offloaded episodes remain 100% playable via HTTP 206 streaming even with zero local media files.
pub fn merge_remote_media(
    library: &mut Vec<AnimeSeries>,
    remote_files: &[crate::cloud_sync::RemoteMediaFile],
    media_root: &Path,
) {
    use std::collections::BTreeMap;

    let mut by_series: BTreeMap<String, Vec<(String, u64)>> = BTreeMap::new();
    for rf in remote_files {
        let Some(rest) = rf.key.strip_prefix("media/") else {
            continue;
        };
        let Some((series_id, filename)) = rest.split_once('/') else {
            continue;
        };
        if series_id.is_empty() || filename.is_empty() || filename.contains('/') {
            continue;
        }
        if is_audio_file(Path::new(filename)) {
            by_series
                .entry(series_id.to_string())
                .or_default()
                .push((filename.to_string(), rf.size));
        }
    }

    for (series_id, mut files) in by_series {
        files.sort_by(|a, b| natural_cmp(&a.0, &b.0));

        let pos = library.iter().position(|s| s.id == series_id);
        let series_idx = if let Some(i) = pos {
            i
        } else {
            let pretty = series_id
                .split('-')
                .map(|w| {
                    let mut c = w.chars();
                    match c.next() {
                        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ");
            library.push(AnimeSeries {
                id: series_id.clone(),
                title: pretty,
                jp_title: String::new(),
                subtitle: "Cloudflare R2".into(),
                description: String::new(),
                genres: Vec::new(),
                accent: "#B49DE0".into(),
                has_cover: false,
                cover_file: None,
                folder_path: media_root.join(&series_id).to_string_lossy().into_owned(),
                episodes: Vec::new(),
            });
            library.len() - 1
        };

        let local_dir = media_root.join(&series_id);
        let series = &mut library[series_idx];
        for (idx, (fname, fsize)) in files.into_iter().enumerate() {
            if series
                .episodes
                .iter()
                .any(|e| e.filename.as_deref() == Some(fname.as_str()) && e.available)
            {
                continue;
            }
            let stem = Path::new(&fname)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&fname);
            // Check if a matching local subtitle file exists next to it
            let mut sub_file = None;
            for ext in ["srt", "ass", "vtt", "ssa"] {
                let cand = format!("{}.{}", stem, ext);
                if local_dir.join(&cand).exists() {
                    sub_file = Some(cand);
                    break;
                }
            }
            let (r2_season, r2_ep_opt) = extract_season_episode(&fname);
            let num = (idx + 1) as u32;
            let ep_id = if let Some(e) = r2_ep_opt {
                format!("r2-s{:02}e{:02}", r2_season, e)
            } else {
                format!("r2-ep-{:02}", num)
            };
            series.episodes.push(Episode {
                id: ep_id,
                season: r2_season,
                number: num,
                title: stem.to_string(),
                jp_title: String::new(),
                filename: Some(fname),
                file_size: fsize,
                duration_secs: None,
                available: true,
                has_subtitles: sub_file.is_some(),
                subtitle_file: sub_file,
            });
        }
        series.episodes.sort_by(|a, b| {
            let norm_s = |s: u32| if s == 0 { u32::MAX - 1 } else { s };
            norm_s(a.season)
                .cmp(&norm_s(b.season))
                .then_with(|| a.number.cmp(&b.number))
                .then_with(|| {
                    natural_cmp(
                        a.filename.as_deref().unwrap_or(&a.title),
                        b.filename.as_deref().unwrap_or(&b.title),
                    )
                })
        });
    }
}
