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
    crate::media_parser::is_playable_media_path(path)
}

pub fn is_cover_file(path: &Path) -> bool {
    crate::media_parser::is_cover_path(path)
}

pub fn slugify(raw: &str) -> String {
    crate::media_parser::deterministic_slug(raw)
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
    let input_path = if rel_path.trim().is_empty() {
        filename
    } else {
        rel_path
    };
    let parsed = crate::media_parser::parse_media_path(None, input_path);
    let mut query_titles: Vec<String> = Vec::new();
    if !parsed.title.is_empty() {
        query_titles.push(parsed.title.clone());
    }
    for alt in &parsed.alt_titles {
        if !alt.is_empty() {
            query_titles.push(alt.clone());
        }
    }
    let norm_key = |s: &str| -> String {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(|c| c.to_lowercase())
            .collect()
    };
    let query_norms: Vec<String> = query_titles
        .iter()
        .map(|t| norm_key(t))
        .filter(|s| !s.is_empty())
        .collect();

    // 1. Prefer exact normalized match against existing user library first!
    for anime in library {
        let cand_keys = [
            norm_key(&anime.id),
            norm_key(&anime.title),
            norm_key(&anime.jp_title),
        ];
        for qn in &query_norms {
            if cand_keys.iter().any(|ck| !ck.is_empty() && ck == qn) {
                return Some(anime.id.clone());
            }
        }
    }

    // 2. Strict word-bounded match against existing library (NO unbounded `.contains()` hijacking!)
    let hay = format!("{} {}", rel_path, filename);
    for anime in library {
        let id_sp = anime.id.replace('-', " ");
        let cands = [id_sp.as_str(), anime.title.as_str(), anime.jp_title.as_str()];
        for c in cands {
            if c.trim().is_empty() {
                continue;
            }
            if query_titles.iter().any(|qt| crate::media_parser::has_token_match(qt, c) || crate::media_parser::has_token_match(c, qt)) {
                return Some(anime.id.clone());
            }
        }
        // Only fall back to full path token match if title has >= 2 words or >= 6 chars (prevents `k`, `86`, `aot` hijacks)
        if anime.title.chars().count() >= 6 && crate::media_parser::has_token_match(&hay, &anime.title) {
            return Some(anime.id.clone());
        }
    }

    // 3. Builtin catalog seeds using strict exact or word-bounded alias match (never hijacking `Naoto` -> `aot` or `Monster Musume` -> `monster`!)
    for seed in BUILTIN_CATALOG {
        for &alias in seed.aliases {
            let a_norm = norm_key(alias);
            if a_norm.is_empty() {
                continue;
            }
            if query_norms.iter().any(|qn| qn == &a_norm) {
                return Some(seed.id.to_string());
            }
            // Only allow multi-word or >= 5-char aliases to match parsed title tokens
            let alias_words = alias.split_whitespace().count();
            if (alias_words >= 2 || a_norm.chars().count() >= 6)
                && query_titles
                    .iter()
                    .any(|qt| crate::media_parser::has_token_match(qt, alias))
            {
                return Some(seed.id.to_string());
            }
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
    crate::media_parser::parse_media_path(None, filename)
        .media_kind
        .is_special_season()
}

#[allow(dead_code)]
pub fn extract_season_episode(filename: &str) -> (u32, Option<u32>) {
    let parsed = crate::media_parser::parse_media_path(None, filename);
    (parsed.effective_season(), parsed.episode)
}

fn clean_display_title(filename: &str) -> String {
    let parsed = crate::media_parser::parse_media_path(None, filename);
    if let Some(et) = parsed.episode_title {
        if !et.is_empty() {
            return et;
        }
    }
    if !parsed.title.is_empty() && parsed.episode.is_none() {
        return parsed.title;
    }
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);
    stem.replace('_', " ").trim().to_string()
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
        let tmp = media_root.join(".series_aliases.json.tmp");
        if fs::write(&tmp, &s).is_ok() {
            if fs::rename(&tmp, &p).is_err() {
                let _ = fs::remove_file(&tmp);
            }
        }
    }
}

fn strip_slug_season_suffix(slug: &str) -> String {
    let parsed = crate::media_parser::parse_media_name(&slug.replace('-', " "));
    if !parsed.canonical_slug.is_empty() && !parsed.canonical_slug.starts_with("jp-") {
        return parsed.canonical_slug;
    }
    let parts: Vec<&str> = slug.split('-').filter(|s| !s.is_empty()).collect();
    let mut kept: Vec<&str> = Vec::new();
    for (i, &w) in parts.iter().enumerate() {
        let low = w.to_ascii_lowercase();
        let is_season_marker = i > 0
            && ((low.starts_with('s')
                && low.len() >= 2
                && low.chars().nth(1).map(|c| c.is_ascii_digit()).unwrap_or(false)
                && low[1..]
                    .chars()
                    .all(|c| c.is_ascii_digit() || c == 'p' || c == 'c' || c == 'e'))
                || (low.starts_with('p')
                    && low.len() >= 2
                    && low.len() <= 3
                    && low[1..].chars().all(|c| c.is_ascii_digit()))
                || matches!(
                    low.as_str(),
                    "season"
                        | "seasons"
                        | "part"
                        | "cour"
                        | "sp"
                        | "ova"
                        | "oad"
                        | "ona"
                        | "movie"
                        | "batch"
                        | "final"
                        | "specials"
                        | "2nd"
                        | "3rd"
                        | "4th"
                        | "5th"
                        | "6th"
                        | "7th"
                        | "8th"
                        | "ii"
                        | "iii"
                        | "iv"
                        | "v"
                ));
        if is_season_marker {
            break;
        }
        kept.push(w);
    }
    if kept.is_empty() {
        slug.to_string()
    } else {
        kept.join("-")
    }
}

fn norm_merge_key(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

#[derive(Debug, Default)]
struct MergeManifest {
    moved: Vec<(PathBuf, PathBuf)>,
    deduplicated: Vec<(PathBuf, PathBuf)>,
    merged_json: Vec<(PathBuf, PathBuf)>,
    errors: Vec<String>,
}

enum TransferOutcome {
    Moved(PathBuf),
    Deduplicated(PathBuf),
}

fn files_byte_identical(a: &Path, b: &Path) -> std::io::Result<bool> {
    let ma = fs::metadata(a)?;
    let mb = fs::metadata(b)?;
    if !ma.is_file() || !mb.is_file() || ma.len() != mb.len() {
        return Ok(false);
    }
    let mut fa = fs::File::open(a)?;
    let mut fb = fs::File::open(b)?;
    let mut buf_a = [0u8; 64 * 1024];
    let mut buf_b = [0u8; 64 * 1024];
    loop {
        let mut na = 0usize;
        while na < buf_a.len() {
            let r = fa.read(&mut buf_a[na..])?;
            if r == 0 {
                break;
            }
            na += r;
        }
        let mut nb = 0usize;
        while nb < buf_b.len() {
            let r = fb.read(&mut buf_b[nb..])?;
            if r == 0 {
                break;
            }
            nb += r;
        }
        if na != nb || buf_a[..na] != buf_b[..nb] {
            return Ok(false);
        }
        if na == 0 {
            return Ok(true);
        }
    }
}

/// Atomically transfers `src` to a brand-new `dst` (never overwriting an existing path),
/// verifies destination size & content, and removes `src` ONLY after verification succeeds.
fn transfer_file_to_new_dest(src: &Path, dst: &Path) -> std::io::Result<()> {
    let src_len = fs::metadata(src)?.len();
    match fs::hard_link(src, dst) {
        Ok(()) => {
            // Hard link shares the exact inode; still verify metadata length before unlinking src.
            let dst_len = fs::metadata(dst)?.len();
            if dst_len != src_len {
                let _ = fs::remove_file(dst);
                return Err(std::io::Error::new(
                    std::io::ErrorKind::InvalidData,
                    "hard-linked destination length mismatch",
                ));
            }
            fs::remove_file(src)?;
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(e),
        Err(_) => {
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(dst)?;
            let copy_res = (|| -> std::io::Result<()> {
                let mut inp = fs::File::open(src)?;
                std::io::copy(&mut inp, &mut out)?;
                out.sync_all()?;
                Ok(())
            })();
            drop(out);
            if let Err(e) = copy_res {
                let _ = fs::remove_file(dst);
                return Err(e);
            }
            match files_byte_identical(src, dst) {
                Ok(true) => {
                    fs::remove_file(src)?;
                    Ok(())
                }
                Ok(false) => {
                    let _ = fs::remove_file(dst);
                    Err(std::io::Error::new(
                        std::io::ErrorKind::InvalidData,
                        "copied destination verification failed",
                    ))
                }
                Err(e) => {
                    let _ = fs::remove_file(dst);
                    Err(e)
                }
            }
        }
    }
}

/// Transfers `src` into `dst`, comparing exact bytes on collision and preserving distinct files
/// under exclusively created `merged_<sec>_` names. Never deletes `src` without verified destination.
fn transfer_file_verified(
    src: &Path,
    dst: &Path,
    sec_name: &str,
    fname: &str,
) -> std::io::Result<TransferOutcome> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }

    if !dst.exists() {
        match transfer_file_to_new_dest(src, dst) {
            Ok(()) => return Ok(TransferOutcome::Moved(dst.to_path_buf())),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }

    // Destination exists: deduplicate ONLY if exact byte contents are identical.
    if dst.is_file() && files_byte_identical(src, dst)? {
        fs::remove_file(src)?;
        return Ok(TransferOutcome::Deduplicated(dst.to_path_buf()));
    }

    let parent = dst.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "destination missing parent")
    })?;
    for n in 1usize..=10_000 {
        let alt_name = if n == 1 {
            format!("merged_{}_{}", sec_name, fname)
        } else {
            format!("merged_{}_{}_{}", sec_name, n, fname)
        };
        let cand = parent.join(alt_name);
        match transfer_file_to_new_dest(src, &cand) {
            Ok(()) => return Ok(TransferOutcome::Moved(cand)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }

    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        format!("exhausted unique merged names for {}", fname),
    ))
}

fn merge_skip_segments_json(src_path: &Path, pri_path: &Path) -> std::io::Result<()> {
    let sec_raw = fs::read_to_string(src_path)?;
    let sec_val: serde_json::Value = serde_json::from_str(&sec_raw).map_err(|e| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("invalid secondary .skip_segments.json: {}", e),
        )
    })?;
    let Some(so) = sec_val.as_object() else {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "secondary .skip_segments.json is not a JSON object",
        ));
    };

    let mut pri_val = if pri_path.exists() {
        let meta = fs::metadata(pri_path)?;
        if meta.is_dir() || meta.permissions().readonly() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "primary .skip_segments.json is not writable",
            ));
        }
        let pri_raw = fs::read_to_string(pri_path)?;
        let parsed: serde_json::Value = serde_json::from_str(&pri_raw).map_err(|e| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("invalid primary .skip_segments.json: {}", e),
            )
        })?;
        if !parsed.is_object() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "primary .skip_segments.json is not a JSON object",
            ));
        }
        parsed
    } else {
        serde_json::json!({})
    };

    if let Some(po) = pri_val.as_object_mut() {
        for (k, v) in so {
            po.entry(k.clone()).or_insert_with(|| v.clone());
        }
    }

    let out = serde_json::to_string_pretty(&pri_val).map_err(|e| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("serialize merged .skip_segments.json failed: {}", e),
        )
    })?;

    let parent = pri_path.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "primary path missing parent")
    })?;
    fs::create_dir_all(parent)?;
    let tmp_path = parent.join(format!(
        ".skip_segments.json.merge.{}.tmp",
        std::process::id()
    ));
    let write_res = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&tmp_path)?;
        f.write_all(out.as_bytes())?;
        f.sync_all()?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }
    if let Err(e) = fs::rename(&tmp_path, pri_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }

    // Verify merged file on disk before removing source.
    let verify_raw = fs::read_to_string(pri_path)?;
    let verify_val: serde_json::Value = serde_json::from_str(&verify_raw).map_err(|e| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            format!("post-write .skip_segments.json verify failed: {}", e),
        )
    })?;
    let Some(vo) = verify_val.as_object() else {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "post-write .skip_segments.json is not an object",
        ));
    };
    for k in so.keys() {
        if !vo.contains_key(k) {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("post-write .skip_segments.json missing key {}", k),
            ));
        }
    }

    fs::remove_file(src_path)?;
    Ok(())
}

/// Safely moves ALL files (including hidden directories such as `.oracle/`, `.thumbs/`, `.tokens/`,
/// unrecognized files, and metadata) from `sec_dir` into `primary_dir` recursively.
/// - Compares exact bytes before deduplicating; preserves collisions under exclusively created unique names.
/// - Tracks every file in `manifest`, propagates all errors, and retains unresolved files at source.
/// - Removes ONLY empty directories via `fs::remove_dir` (never `remove_dir_all`).
fn safe_merge_dir_recursive(
    sec_name: &str,
    src_root: &Path,
    cur_src: &Path,
    primary_dir: &Path,
    manifest: &mut MergeManifest,
) -> bool {
    let mut dir_clean = true;
    let entries = match fs::read_dir(cur_src) {
        Ok(e) => e,
        Err(e) => {
            manifest
                .errors
                .push(format!("read_dir {} failed: {}", cur_src.display(), e));
            return false;
        }
    };

    for entry_res in entries {
        let entry = match entry_res {
            Ok(e) => e,
            Err(e) => {
                manifest
                    .errors
                    .push(format!("dir entry in {} failed: {}", cur_src.display(), e));
                dir_clean = false;
                continue;
            }
        };
        let p = entry.path();
        let ft = match entry.file_type() {
            Ok(ft) => ft,
            Err(e) => {
                manifest
                    .errors
                    .push(format!("file_type {} failed: {}", p.display(), e));
                dir_clean = false;
                continue;
            }
        };
        let Some(fname) = p.file_name().and_then(|n| n.to_str()) else {
            manifest
                .errors
                .push(format!("non-UTF8 filename preserved: {}", p.display()));
            dir_clean = false;
            continue;
        };
        let Ok(rel) = p.strip_prefix(src_root) else {
            manifest
                .errors
                .push(format!("strip_prefix failed for {}", p.display()));
            dir_clean = false;
            continue;
        };

        if ft.is_symlink() {
            manifest
                .errors
                .push(format!("symlink preserved at source: {}", p.display()));
            dir_clean = false;
            continue;
        }

        if ft.is_dir() {
            if !safe_merge_dir_recursive(sec_name, src_root, &p, primary_dir, manifest) {
                dir_clean = false;
            }
            continue;
        }

        if !ft.is_file() {
            manifest
                .errors
                .push(format!("special file preserved at source: {}", p.display()));
            dir_clean = false;
            continue;
        }

        if cur_src == src_root && fname == ".skip_segments.json" {
            let pri_sk_path = primary_dir.join(".skip_segments.json");
            match merge_skip_segments_json(&p, &pri_sk_path) {
                Ok(()) => manifest.merged_json.push((p, pri_sk_path)),
                Err(e) => {
                    manifest.errors.push(format!(
                        "merge .skip_segments.json {} failed: {}",
                        p.display(),
                        e
                    ));
                    dir_clean = false;
                }
            }
            continue;
        }

        let dest = primary_dir.join(rel);
        match transfer_file_verified(&p, &dest, sec_name, fname) {
            Ok(TransferOutcome::Moved(final_dst)) => manifest.moved.push((p, final_dst)),
            Ok(TransferOutcome::Deduplicated(final_dst)) => {
                manifest.deduplicated.push((p, final_dst))
            }
            Err(e) => {
                manifest
                    .errors
                    .push(format!("transfer {} -> {} failed: {}", p.display(), dest.display(), e));
                dir_clean = false;
            }
        }
    }

    if dir_clean {
        if let Err(e) = fs::remove_dir(cur_src) {
            manifest
                .errors
                .push(format!("remove_dir {} failed: {}", cur_src.display(), e));
            dir_clean = false;
        }
    }
    dir_clean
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
        let meta_val: Option<serde_json::Value> = fs::read_to_string(media_root.join(id).join("series_meta.json"))
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok());
        let anilist_key = meta_val
            .as_ref()
            .and_then(|v| v.get("anilist_root_id").or_else(|| v.get("anilist_id")))
            .and_then(|v| v.as_u64())
            .filter(|&n| n > 0)
            .map(|n| format!("al:{}", n));
        let meta_title: Option<String> = meta_val
            .as_ref()
            .and_then(|v| v.get("title").and_then(|t| t.as_str()).map(|s| s.to_string()))
            .filter(|t| norm_merge_key(t).len() >= 4);
        let key = if let Some(ak) = anilist_key {
            ak
        } else if let Some(t) = meta_title {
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

    let builtin_ids: HashSet<&str> = BUILTIN_CATALOG.iter().map(|s| s.id).collect();
    for mut cluster in merge_clusters {
        // Choose canonical primary: prefer clean base slug (no season suffix), then builtin, then shortest slug
        cluster.sort_by(|a, b| {
            let a_clean = strip_slug_season_suffix(a) == *a;
            let b_clean = strip_slug_season_suffix(b) == *b;
            let a_bi = builtin_ids.contains(a.as_str());
            let b_bi = builtin_ids.contains(b.as_str());
            b_clean
                .cmp(&a_clean)
                .then_with(|| b_bi.cmp(&a_bi))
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
            let move_ok = if sec_dir.is_dir() {
                let mut manifest = MergeManifest::default();
                let clean = safe_merge_dir_recursive(
                    &sec,
                    &sec_dir,
                    &sec_dir,
                    &primary_dir,
                    &mut manifest,
                );
                if !clean || !manifest.errors.is_empty() {
                    eprintln!(
                        "[library] series merge '{}' -> '{}' retained unresolved entries ({} error(s)): {:?}",
                        sec,
                        primary,
                        manifest.errors.len(),
                        manifest.errors
                    );
                }
                clean && manifest.errors.is_empty() && !sec_dir.exists()
            } else {
                true
            };
            if move_ok && aliases.get(&sec).map(|v| v.as_str()) != Some(primary.as_str()) {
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

/// Recursively collects media, subtitles, and covers inside a series folder (skipping hidden dot-dirs like `.thumbs`, `.tokens`, `.subs_orig`).
fn collect_series_files_recursive(
    series_root: &Path,
    cur_dir: &Path,
    depth: usize,
    cover_file: &mut Option<String>,
    audio_files: &mut Vec<(String, PathBuf, u64)>,
    sub_files: &mut Vec<String>,
) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = fs::read_dir(cur_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if p.is_dir() {
            collect_series_files_recursive(series_root, &p, depth + 1, cover_file, audio_files, sub_files);
            continue;
        }
        if !p.is_file() {
            continue;
        }
        let rel = p
            .strip_prefix(series_root)
            .ok()
            .and_then(|r| r.to_str())
            .map(|s| s.replace('\\', "/"))
            .unwrap_or_else(|| name.to_string());
        if depth == 0 && is_cover_file(&p) {
            let replace = match cover_file {
                None => true,
                Some(prev) => prev.ends_with(".svg") && !rel.ends_with(".svg"),
            };
            if replace {
                *cover_file = Some(rel);
            }
        } else if is_audio_file(&p) {
            let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
            audio_files.push((rel, p, sz));
        } else if is_subtitle_file(&p) {
            sub_files.push(rel);
        }
    }
}

/// Loads cached ffprobe durations (`filename -> duration_secs`) from `media/<series_id>/.media_probe.json`.
fn load_probed_durations(series_dir: &Path) -> HashMap<String, u64> {
    let p = series_dir.join(".media_probe.json");
    let Ok(raw) = fs::read_to_string(&p) else {
        return HashMap::new();
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return HashMap::new();
    };
    let mut out = HashMap::new();
    if let Some(obj) = val.as_object() {
        for (k, v) in obj {
            if let Some(d) = v.get("duration_secs").and_then(|x| x.as_f64()).or_else(|| v.as_f64()) {
                if d >= 1.0 {
                    out.insert(k.clone(), d.round() as u64);
                }
            }
        }
    }
    out
}

fn sub_ext_rank(path_str: &str) -> u8 {
    match Path::new(path_str)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "srt" => 0,
        "vtt" => 1,
        "ass" => 2,
        "ssa" => 3,
        _ => 4,
    }
}

fn is_explicitly_non_japanese_sub(path_str: &str) -> bool {
    let parsed = crate::media_parser::parse_media_name(path_str);
    match parsed.sub_lang_hint.as_deref() {
        Some("ja") | None => false,
        Some(_) => true,
    }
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
        let probed_durations = load_probed_durations(&folder);

        collect_series_files_recursive(&folder, &folder, 0, &mut cover_file, &mut audio_files, &mut sub_files);

        // Merge R2 cloud-offloaded episodes directly into audio_files so IDs, titles, seasons, thumbs & progress stay 100% identical!
        if let Some(rfiles) = remote_by_series.get(&id) {
            for (rfname, rsize) in rfiles {
                if !audio_files.iter().any(|(n, _, _)| n == rfname) {
                    audio_files.push((rfname.clone(), folder.join(rfname), *rsize));
                }
            }
        }
        // CRITICAL: Always rank `.srt` BEFORE `.vtt` BEFORE `.ass`/`.ssa` so synced `.srt` is NEVER shadowed by an unshifted `.ass`!
        sub_files.sort_by(|a, b| sub_ext_rank(a).cmp(&sub_ext_rank(b)).then_with(|| natural_cmp(a, b)));

        // Pre-filter Japanese-eligible subtitles (never let an explicit `.en.srt` block Japanese subtitle discovery!)
        let jp_sub_files: Vec<&String> = sub_files
            .iter()
            .filter(|sf| !is_explicitly_non_japanese_sub(sf))
            .collect();

        let find_sub = |season: u32,
                        ep_num: u32,
                        kind: crate::media_parser::MediaKind,
                        audio_name: Option<&str>|
         -> Option<String> {
            // 1. Exact stem match (or stem + .ja/.jp/.jpn/.ja-jp/.japanese/.jpn.default/.ja.cc)
            if let Some(af) = audio_name {
                let stem = Path::new(af)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if let Some(m) = jp_sub_files.iter().find(|sf| {
                    let ss = Path::new(sf.as_str())
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    ss == stem
                        || ss == format!("{}.ja", stem)
                        || ss == format!("{}.jp", stem)
                        || ss == format!("{}.jpn", stem)
                        || ss == format!("{}.ja-jp", stem)
                        || ss == format!("{}.japanese", stem)
                        || ss == format!("{}.jpn.default", stem)
                        || ss == format!("{}.ja.cc", stem)
                        || ss == format!("{}_jp", stem)
                        || ss == format!("{}_ja", stem)
                }) {
                    return Some((*m).clone());
                }
            }
            // 2. Season + episode number match (regular seasons >= 1)
            if season >= 1 {
                return jp_sub_files
                    .iter()
                    .find(|sf| {
                        let sp = crate::media_parser::parse_media_path(None, sf);
                        sp.effective_season() == season && sp.episode == Some(ep_num)
                    })
                    .map(|s| (*s).clone());
            }
            // 3. Specials/OVAs/Movies: only match if both share exact same special kind & episode number
            if matches!(
                kind,
                crate::media_parser::MediaKind::Movie
                    | crate::media_parser::MediaKind::Ova
                    | crate::media_parser::MediaKind::Special
            ) && ep_num > 0
            {
                return jp_sub_files
                    .iter()
                    .find(|sf| {
                        let sp = crate::media_parser::parse_media_path(None, sf);
                        sp.effective_season() == 0 && sp.episode == Some(ep_num)
                    })
                    .map(|s| (*s).clone());
            }
            None
        };

        audio_files.sort_by(|a, b| {
            let pa = crate::media_parser::parse_media_path(None, &a.0);
            let pb = crate::media_parser::parse_media_path(None, &b.0);
            let sa = pa.effective_season();
            let sb = pb.effective_season();
            let norm_s = |s: u32| if s == 0 { u32::MAX - 1 } else { s }; // Specials sort AFTER main seasons!
            norm_s(sa)
                .cmp(&norm_s(sb))
                .then_with(|| pa.episode.unwrap_or(u32::MAX).cmp(&pb.episode.unwrap_or(u32::MAX)))
                .then_with(|| pa.episode_half.cmp(&pb.episode_half))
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
            .map(|(f, _, _)| crate::media_parser::parse_media_path(None, f).effective_season())
            .filter(|&s| s >= 1)
            .collect();
        let is_multi_season = regular_seasons.len() > 1;

        let media_type = custom
            .and_then(|c| (!c.media_type.trim().is_empty()).then_some(c.media_type.as_str()))
            .or_else(|| {
                cached_meta
                    .as_ref()
                    .and_then(|m| (!m.media_type.trim().is_empty()).then_some(m.media_type.as_str()))
            })
            .map(crate::media_db::normalize_media_type)
            .unwrap_or(crate::media_db::MEDIA_TYPE_ANIME)
            .to_string();
        let source_db = cached_meta
            .as_ref()
            .map(|m| m.source_db.clone())
            .unwrap_or_default();
        let imdb_id = cached_meta
            .as_ref()
            .map(|m| m.imdb_id.clone())
            .unwrap_or_default();
        let year = cached_meta.as_ref().and_then(|m| m.year);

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
                crate::media_db::default_subtitle_for_type(&media_type).into(),
                "#B49DE0".into(),
            )
        } else {
            (
                title_from_slug(&id),
                String::new(),
                crate::media_db::default_subtitle_for_type(&media_type).into(),
                "#B49DE0".into(),
            )
        };

        let mut episodes: Vec<Episode> = Vec::new();
        let mut matched_files: HashSet<String> = HashSet::new();

        if let Some(s) = seed {
            if !s.episodes.is_empty() {
                let mut by_num: BTreeMap<u32, &(String, PathBuf, u64)> = BTreeMap::new();
                for af in &audio_files {
                    let parsed = crate::media_parser::parse_media_path(None, &af.0);
                    if parsed.effective_season() == 1 && !parsed.episode_half {
                        if let Some(n) = parsed.episode {
                            by_num.entry(n).or_insert(af);
                        }
                    }
                }

                for &(num, ep_title, ep_jp) in s.episodes {
                    if let Some((fname, fpath, fsize)) = by_num.get(&num).copied() {
                        matched_files.insert(fname.clone());
                        let sub = find_sub(1, num, crate::media_parser::MediaKind::Episode, Some(fname));
                        let dur = probed_durations
                            .get(fname)
                            .copied()
                            .or_else(|| estimate_mp3_duration(fpath, *fsize));
                        episodes.push(Episode {
                            id: format!("ep-{:02}", num),
                            season: 1,
                            number: num,
                            title: ep_title.to_string(),
                            jp_title: ep_jp.to_string(),
                            filename: Some(fname.clone()),
                            file_size: *fsize,
                            duration_secs: dur,
                            available: true,
                            has_subtitles: sub.is_some(),
                            subtitle_file: sub,
                        });
                    } else {
                        let sub = find_sub(1, num, crate::media_parser::MediaKind::Episode, None);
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

        // Per-season minimum episode number ONLY for Season 2+ absolute-numbered seasons (e.g. MHA S02 = 14..38, S03 = 39..63).
        // NEVER rebase Season 1 partial downloads (e.g. Ep 05..12 stays Ep 05..12!).
        let mut season_min_ep: HashMap<u32, u32> = HashMap::new();
        for (f, _, _) in &audio_files {
            let p = crate::media_parser::parse_media_path(None, f);
            let s = p.effective_season();
            if s >= 2 {
                if let Some(e) = p.episode {
                    if e > 0 {
                        season_min_ep
                            .entry(s)
                            .and_modify(|m| *m = (*m).min(e))
                            .or_insert(e);
                    }
                }
            }
        }

        let mut next_season_ep: HashMap<u32, u32> = HashMap::new();
        for ep in &episodes {
            next_season_ep
                .entry(ep.season)
                .and_modify(|m| *m = (*m).max(ep.number + 1))
                .or_insert(ep.number + 1);
        }

        for (fname, fpath, fsize) in audio_files {
            if matched_files.contains(&fname) {
                continue;
            }
            let parsed = crate::media_parser::parse_media_path(None, &fname);
            let season = parsed.effective_season();
            let ep_opt = parsed.episode;

            let s_min = season_min_ep.get(&season).copied().unwrap_or(1);
            let raw_ep = ep_opt.unwrap_or_else(|| {
                let entry = next_season_ep.entry(season).or_insert(1);
                let n = *entry;
                *entry += 1;
                n
            });
            // Only apply absolute->relative rebase for Season 2+ when the season clearly starts at an absolute offset (>= 10)!
            let rel_ep = if season >= 2 && s_min >= 10 && raw_ep >= s_min {
                raw_ep - s_min + 1
            } else {
                raw_ep
            };

            let display_num = if season >= 1 {
                rel_ep
            } else {
                ep_opt.unwrap_or_else(|| {
                    let entry = next_season_ep.entry(0).or_insert(1);
                    let n = *entry;
                    *entry += 1;
                    n
                })
            };

            // Stable deterministic episode ID: S1 -> `ep-01`, S2+ -> `s02e01`, Specials -> `ova-01` / `mv-01` / `sp-01`
            let mut base_id = if season >= 2 && rel_ep > 0 {
                let half_sfx = if parsed.episode_half { "p5" } else { "" };
                format!("s{:02}e{:02}{}", season, rel_ep, half_sfx)
            } else {
                parsed.stable_episode_id(&fname)
            };
            if episodes.iter().any(|e| e.id == base_id) {
                base_id = format!("{}-{}", base_id, crate::media_parser::short_hash8(&fname));
            }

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
                match parsed.media_kind {
                    crate::media_parser::MediaKind::Movie => "Movie".into(),
                    crate::media_parser::MediaKind::Ova => "OVA".into(),
                    crate::media_parser::MediaKind::CreditlessOpEd => "OP / ED".into(),
                    crate::media_parser::MediaKind::Extra => "Extra".into(),
                    _ => "Special".into(),
                }
            } else {
                String::new()
            };

            let sub = find_sub(season, raw_ep, parsed.media_kind, Some(&fname))
                .or_else(|| if rel_ep != raw_ep { find_sub(season, rel_ep, parsed.media_kind, Some(&fname)) } else { None });
            let meta_ep_title = if season >= 1 && !parsed.episode_half {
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
                if let Some(ref et) = parsed.episode_title {
                    et.clone()
                } else if !parsed.title.is_empty() && parsed.media_kind == crate::media_parser::MediaKind::Movie {
                    format!("{} (Movie{})", parsed.title, ep_opt.map(|n| format!(" {}", n)).unwrap_or_default())
                } else {
                    let lbl = match parsed.media_kind {
                        crate::media_parser::MediaKind::Movie => "Movie",
                        crate::media_parser::MediaKind::Ova => "OVA",
                        crate::media_parser::MediaKind::CreditlessOpEd => "Creditless OP/ED",
                        crate::media_parser::MediaKind::Extra => "Extra",
                        _ => "Special",
                    };
                    format!("{} {:02}", lbl, display_num)
                }
            } else if let Some(ref et) = parsed.episode_title {
                if is_multi_season {
                    format!("S{}E{:02} · {}", season, rel_ep, et)
                } else {
                    et.clone()
                }
            } else if is_multi_season {
                format!("Season {} · Episode {:02}{}", season, rel_ep, if parsed.episode_half { ".5" } else { "" })
            } else if ep_opt.is_some() {
                format!("Episode {:02}{}", rel_ep, if parsed.episode_half { ".5" } else { "" })
            } else {
                clean_display_title(&fname)
            };

            let dur = probed_durations
                .get(&fname)
                .copied()
                .or_else(|| estimate_mp3_duration(&fpath, fsize));
            episodes.push(Episode {
                id: base_id,
                season,
                number: display_num,
                title: display_title,
                jp_title: jp,
                filename: Some(fname),
                file_size: fsize,
                duration_secs: dur,
                available: true,
                has_subtitles: sub.is_some(),
                subtitle_file: sub,
            });
        }

        episodes.sort_by(|a, b| {
            let norm_s = |s: u32| if s == 0 { u32::MAX } else { s };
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
            media_type,
            source_db,
            imdb_id,
            year,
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
#[allow(dead_code)]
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
                media_type: crate::media_db::MEDIA_TYPE_ANIME.to_string(),
                source_db: String::new(),
                imdb_id: String::new(),
                year: None,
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(1);

    fn make_temp_media_root(tag: &str) -> PathBuf {
        let seq = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "sango_lib_test_{}_{}_{}",
            tag,
            std::process::id(),
            seq
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sg001_merge_preserves_equal_size_collisions_and_preexisting_merged_name() {
        let root = make_temp_media_root("sg001");
        let pri = root.join("alpha-show");
        let sec = root.join("alpha-show-s02");
        fs::create_dir_all(&pri).unwrap();
        fs::create_dir_all(&sec).unwrap();

        // Two different 3-byte files with the exact same name `01.srt`, plus a preexisting merged name!
        fs::write(pri.join("01.srt"), b"AAA").unwrap();
        fs::write(pri.join("merged_alpha-show-s02_01.srt"), b"CCC").unwrap();
        fs::write(sec.join("01.srt"), b"BBB").unwrap();

        // Also verify truly byte-identical files deduplicate cleanly without creating duplicates.
        fs::write(pri.join("02.srt"), b"DDD").unwrap();
        fs::write(sec.join("02.srt"), b"DDD").unwrap();

        let aliases = merge_duplicate_series_folders(&root, &[], &HashSet::new());

        // Both originals and the preexisting merged file must survive byte-for-byte!
        assert_eq!(fs::read(pri.join("01.srt")).unwrap(), b"AAA");
        assert_eq!(
            fs::read(pri.join("merged_alpha-show-s02_01.srt")).unwrap(),
            b"CCC"
        );
        assert_eq!(
            fs::read(pri.join("merged_alpha-show-s02_2_01.srt")).unwrap(),
            b"BBB"
        );

        // Byte-identical file deduplicated cleanly with no extra merged copy.
        assert_eq!(fs::read(pri.join("02.srt")).unwrap(), b"DDD");
        assert!(!pri.join("merged_alpha-show-s02_02.srt").exists());

        // Secondary dir was cleanly emptied & removed, and alias committed.
        assert!(!sec.exists());
        assert_eq!(
            aliases.get("alpha-show-s02").map(|s| s.as_str()),
            Some("alpha-show")
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn sg002_merge_preserves_oracle_overrides_unrecognized_files_and_failed_writes() {
        let root = make_temp_media_root("sg002");

        // Part A: Clean merge preserves `.oracle/` overrides and unrecognized files.
        let pri_clean = root.join("beta-show");
        let sec_clean = root.join("beta-show-s02");
        fs::create_dir_all(&pri_clean).unwrap();
        fs::create_dir_all(sec_clean.join(".oracle")).unwrap();
        fs::write(
            sec_clean.join(".oracle").join("ep1.json"),
            br#"{"scene":1,"fix":"kanji"}"#,
        )
        .unwrap();
        fs::write(sec_clean.join("custom_notes.txt"), b"keep me").unwrap();
        fs::write(
            sec_clean.join(".skip_segments.json"),
            br#"{"ep2":{"op":[0,90]}}"#,
        )
        .unwrap();

        // Part B: Injected failed write preserves `.oracle/` override, unrecognized file, AND failed file!
        let pri_fail = root.join("gamma-show");
        let sec_fail = root.join("gamma-show-s02");
        fs::create_dir_all(&pri_fail).unwrap();
        fs::create_dir_all(sec_fail.join(".oracle")).unwrap();
        fs::write(
            sec_fail.join(".oracle").join("ep1.json"),
            br#"{"override":"keep"}"#,
        )
        .unwrap();
        fs::write(sec_fail.join("unrecognized.nfo"), b"nfo metadata").unwrap();
        fs::write(
            sec_fail.join(".skip_segments.json"),
            br#"{"ep9":{"ed":[1200,1290]}}"#,
        )
        .unwrap();
        // Inject deterministic write failure on primary `.skip_segments.json` (directory blocks write/rename).
        fs::create_dir_all(pri_fail.join(".skip_segments.json")).unwrap();

        let aliases = merge_duplicate_series_folders(&root, &[], &HashSet::new());

        // Part A assertions: everything relocated cleanly, empty sec dir removed, alias committed.
        assert_eq!(
            fs::read(pri_clean.join(".oracle").join("ep1.json")).unwrap(),
            br#"{"scene":1,"fix":"kanji"}"#
        );
        assert_eq!(
            fs::read(pri_clean.join("custom_notes.txt")).unwrap(),
            b"keep me"
        );
        let merged_sk: serde_json::Value = serde_json::from_str(
            &fs::read_to_string(pri_clean.join(".skip_segments.json")).unwrap(),
        )
        .unwrap();
        assert!(merged_sk.get("ep2").is_some());
        assert!(!sec_clean.exists());
        assert_eq!(
            aliases.get("beta-show-s02").map(|s| s.as_str()),
            Some("beta-show")
        );

        // Part B assertions: override & unrecognized file exist at verified destinations,
        // failed write remains intact at source, non-empty source dir is NOT deleted, alias NOT committed.
        assert_eq!(
            fs::read(pri_fail.join(".oracle").join("ep1.json")).unwrap(),
            br#"{"override":"keep"}"#
        );
        assert_eq!(
            fs::read(pri_fail.join("unrecognized.nfo")).unwrap(),
            b"nfo metadata"
        );
        assert_eq!(
            fs::read(sec_fail.join(".skip_segments.json")).unwrap(),
            br#"{"ep9":{"ed":[1200,1290]}}"#
        );
        assert!(sec_fail.is_dir());
        assert!(!aliases.contains_key("gamma-show-s02"));

        let _ = fs::remove_dir_all(&root);
    }
}
