use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};

use crate::dict::{FreqStore, LocalJmDict, LocalNameDict};
use crate::knowledge::KnowledgeModel;
use crate::morph::MorphAnalyzer;
use crate::subs;
use crate::timeutil;
use crate::vocab::{VocabStore, WordStatus};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeedVideo {
    pub id: String,
    pub title: String,
    pub channel: String,
    pub category: String,
    pub published: String,
    pub known_pct: u8,
    pub unknown_count: u16,
    pub tier: String,
    pub score: f64,
    #[serde(default)]
    pub channel_id: String,
    #[serde(default)]
    pub channel_pfp: String,
    #[serde(default)]
    pub duration: String,
    #[serde(default)]
    pub duration_secs: u32,
    #[serde(default)]
    pub views: String,
    #[serde(default)]
    pub view_count: u64,
    #[serde(default)]
    pub has_cc: bool,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub manual_cc: bool,
    #[serde(default)]
    pub richness_score: f64,
    #[serde(default)]
    pub comp_source: String, // "exact" | "channel" | "title"
    #[serde(default)]
    pub channel_tier: String, // "native" | "learner"
    #[serde(default)]
    pub wpm: u16,
    #[serde(default)]
    pub taste_reason: String,
}

pub fn parse_duration_secs(s: &str) -> u32 {
    let parts: Vec<u32> = s
        .trim()
        .split(':')
        .filter_map(|p| p.trim().parse::<u32>().ok())
        .collect();
    match parts.as_slice() {
        [m, sec] => m * 60 + sec,
        [h, m, sec] => h * 3600 + m * 60 + sec,
        _ => 0,
    }
}

pub fn parse_view_count(s: &str) -> u64 {
    let t = s.trim().replace(',', "");
    if t.is_empty() {
        return 0;
    }
    let mult: f64 = if t.contains('億') {
        100_000_000.0
    } else if t.contains('万') {
        10_000.0
    } else if t.contains('M') || t.contains('m') {
        1_000_000.0
    } else if t.contains('K') || t.contains('k') {
        1_000.0
    } else {
        1.0
    };
    let num_str: String = t
        .chars()
        .skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit() || *c == '.')
        .collect();
    num_str
        .parse::<f64>()
        .map(|v| (v * mult).round() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchPage {
    pub items: Vec<FeedVideo>,
    pub continuation: Option<String>,
    pub localized_query: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelatedPage {
    pub items: Vec<FeedVideo>,
    pub channel_id: String,
    pub channel_name: String,
    pub channel_pfp: String,
    pub continuation: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelPage {
    pub channel_id: String,
    pub channel_name: String,
    pub channel_pfp: String,
    pub channel_banner: String,
    pub channel_meta: String,
    pub items: Vec<FeedVideo>,
    pub continuation: Option<String>,
}

#[derive(Debug, Clone, Copy)]
pub struct CuratedChannel {
    pub id: &'static str,
    pub name: &'static str,
    pub category: &'static str, // essays | vlog | talk | gaming | tech | news | learner
    pub tier: &'static str,     // "native" | "learner"
    pub pfp: &'static str,
    pub tagline: &'static str,
}

/// Verified Native-First Richness Roster across all 6 ImmersionTube pillars.
pub const CURATED_NATIVE_CHANNELS: &[CuratedChannel] = &[
    // === Essays, Science, History & Linguistics ===
    CuratedChannel { id: "UCmpkIzF3xFzhPez7gXOyhVg", name: "ゆる言語学ラジオ", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_na3cTkSA0sWhtO4SUp7lKdTc2LRjJ6ivp-UVHb3dzqqfU=s176-c-k-c0x00ffffff-no-rj", tagline: "Linguistics & word-nerd deep dives" },
    CuratedChannel { id: "UCpLu0KjNy616-E95gPx7LZg", name: "ゆるコンピュータ科学ラジオ", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_na3cTkSA0sWhtO4SUp7lKdTc2LRjJ6ivp-UVHb3dzqqfU=s176-c-k-c0x00ffffff-no-rj", tagline: "Computer science & tech history banter" },
    CuratedChannel { id: "UCdvci38aZHC_5qKPyL8BPcA", name: "QuizKnock", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/yENsCGcXHxlvxHdIla174BW3E3kqhzbPEBSqrTEX6llSigBiZ8TZvTq7UKb25qPr5nlcZQlj=s176-c-k-c0x00ffffff-no-rj", tagline: "Fast-paced trivia & intellectual banter" },
    CuratedChannel { id: "UCFo4kqllbcQ4nV83WCyraiw", name: "中田敦彦のYouTube大学", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/1o4KhOJ94ei8FiuPS-DHE9qqgRyx1pnydnG46vI4W8IOwQP7EV5aVWiSQfDlKrKKdNFUWAIJHuM=s176-c-k-c0x00ffffff-no-rj", tagline: "Clear lecture-style history, books & society" },
    CuratedChannel { id: "UCr5zQB5J5DJqZfar_WyWFAw", name: "コテンラジオ COTEN RADIO", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_lZOl-az7lBoUD5bNuuJHxffgbxAuSyEUmbsTzpdtoYD0w=s176-c-k-c0x00ffffff-no-rj", tagline: "Rich world history storytelling podcast" },
    CuratedChannel { id: "UCqmWJJolqAgjIdLqK3zD1QQ", name: "ヨビノリ (数学・物理)", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_ldTjTRRhqKIm5VGMvbHupP6K14w03-A-MnuGInEfNn0oM=s176-c-k-c0x00ffffff-no-rj", tagline: "Physics, math & science explanations" },
    CuratedChannel { id: "UC0FFHRF1mytLDhs6nxqGIQg", name: "岡田斗司夫", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/0TnuF5PYjmei3grJwVXNyizWA6gNmqu0-R3Mw3Bo7o-KzP3dj-OS3sy8-s2QbxyBV_d-CuobMg=s176-c-k-c0x00ffffff-no-rj", tagline: "Anime, film & culture criticism" },
    CuratedChannel { id: "UC8CCOJRfR3y5l8LBKkL9pbw", name: "ReHacQ−リハック−", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/QUGSypHhG9pJENGYJEL0yhqQWQaM7WuqSXxUVcMjwkuMRVq0hFLdlOLnNv60f-7RYvWWqsb9=s176-c-k-c0x00ffffff-no-rj", tagline: "Long-form interviews, society & debates" },
    CuratedChannel { id: "UC8yHePe_RgUBE-waRWy6olw", name: "PIVOT 公式チャンネル", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/Lm58Y_ADA-v5yYc90tyme_bG2Blb3ZPZrULSVWITIA6yVBvjX8WNm_YOSYaf-zvKNyJ3fqaguH8=s176-c-k-c0x00ffffff-no-rj", tagline: "Business, economy & expert discussions" },
    CuratedChannel { id: "UCPiv_s6_ov-zGGZz1JOvb2Q", name: "GENKI LABO", category: "essays", tier: "native", pfp: "https://yt3.googleusercontent.com/7mg-RuWPHI-_-AKdElyGI705bp3e2G045dBMxVR-WQRFpQOueBsIH-aUNUldRfr0joIrGlJPd4Q=s176-c-k-c0x00ffffff-no-rj", tagline: "Hands-on science experiments & explanations" },
    // === Daily Vlogs, Tokyo/Japan Street & Travel ===
    CuratedChannel { id: "UCuDdJRJ6qR-wGILbpq-FXCw", name: "スーツ 旅行 / Suit Travel", category: "vlog", tier: "native", pfp: "https://yt3.googleusercontent.com/rnLhKvqQUfAnFQmUc1pdcRqu6qT3a0WiCmwROD768iuHQ2GvpyRFcvLdMO5rjD2A9PVq6D-g9Q=s176-c-k-c0x00ffffff-no-rj", tagline: "Narration-dense Japan trains & travel" },
    CuratedChannel { id: "UCoOJhQHVjtRM1ObXX7xiXHA", name: "Choki", category: "vlog", tier: "native", pfp: "https://yt3.googleusercontent.com/WhgkX08KUDoU7KnlPw49d0mQV9fHufhERWKJuPqPz3QL0wuRjtmQZPTUlmy_V62eZFYrxpdnDQ=s176-c-k-c0x00ffffff-no-rj", tagline: "Cozy aesthetic daily life & captions" },
    CuratedChannel { id: "UC-kl8i6lq_ObZAn4kTL2WHA", name: "in living.", category: "vlog", tier: "native", pfp: "https://yt3.googleusercontent.com/udLpSQNlBczkfTDpv1yCl14odVqPtRnwDcPjl8xsxJgVhgK_aPfEYRlEXJcTp16NLNH3Jy0ahw=s176-c-k-c0x00ffffff-no-rj", tagline: "Everyday Tokyo solo living & routine" },
    CuratedChannel { id: "UCMWuA3HeWpYUcEpxyjGN3-Q", name: "OKUDAIRA BASE", category: "vlog", tier: "native", pfp: "https://yt3.googleusercontent.com/g8zfCH3wmVeKBeDXpB2G4n9lW_b7AaR2Z5FyASZblD8TS-fTlngxwSycps9k5o6wKnRwNapO=s176-c-k-c0x00ffffff-no-rj", tagline: "Mindful home, cooking & craft vlogs" },
    CuratedChannel { id: "UC_RDtmUq7RISJ4mFKAhjzTg", name: "Namiのくらし", category: "vlog", tier: "native", pfp: "https://yt3.googleusercontent.com/fbxSkoC6KBSSyoLDe7-SsxVi9IISUI6TVbWrXjfnjsS9PmSJjvBeFO0B3HvlBLGQR5GqYoEiuw4=s176-c-k-c0x00ffffff-no-rj", tagline: "Warm Tokyo daily vlogs & food" },
    CuratedChannel { id: "UCEAvwlv0ZtJrSsgaA2CewOw", name: "きまぐれクック", category: "vlog", tier: "native", pfp: "https://yt3.googleusercontent.com/V9vqCReo54e46kIrqbYQvKba3h52Yh71csIGqiIhXua7FWZTthM_PN0plzLIaVUeu5caEIjHm7c=s176-c-k-c0x00ffffff-no-rj", tagline: "Seafood prep, cooking & lively narration" },
    // === Podcasts, Casual Talk & Comedy / Variety ===
    CuratedChannel { id: "UCOx-oLP9tOhiYwSK_m-yVxA", name: "オモコロチャンネル", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_l4CI2o6qQVlSr4i6JglORVw_sb1f8k9pMzmONStWFQeWo=s176-c-k-c0x00ffffff-no-rj", tagline: "Hilarious group banter & creative variety" },
    CuratedChannel { id: "UCIR2mQ77wHrLMreV45nYhgw", name: "かまいたちチャンネル", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/lAHqwbi9pf9Obmq9WWrfcKvYpBSVioTZYWlCEQjoR2lIkacwzxK1G4GGRpCBuCHef7Dd1uyesA=s176-c-k-c0x00ffffff-no-rj", tagline: "Top Japanese comedy duo talk & variety" },
    CuratedChannel { id: "UChwgNUWPM-ksOP3BbfQHS5Q", name: "ジャルジャルタワー", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_njZpJPcIVSg8iYZBZGmy_u5v0jeaD-IcmMkg-Tuf4pew=s176-c-k-c0x00ffffff-no-rj", tagline: "Daily natural-dialogue comedy sketches" },
    CuratedChannel { id: "UCNvcNd31bA-XERO6LGy4blw", name: "さらば青春の光", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/NjkGoCEJAM2wDMwpj4DeK3iW3KpRUJNjxzdVo-aXLWrXW85z2FuGFM0V-IS2SZgpS8JSHXYe0g=s176-c-k-c0x00ffffff-no-rj", tagline: "Sharp Japanese comedy talk & skits" },
    CuratedChannel { id: "UCynIYcsBwTrwBIecconPN2A", name: "東海オンエア", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_m1E-jlAzFTnp_jejKVfgrLMIieFkzvKDamVXJzwiSGhCg=s176-c-k-c0x00ffffff-no-rj", tagline: "Iconic Japanese group challenges & banter" },
    CuratedChannel { id: "UC9x4XNrxWVcl1Kvf2vlt6QQ", name: "はじめしゃちょー", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/0KVCl_7XS0e6THDRqygC0hiUXjqDAaDGUVITLREGEnbjscem5gss6WTWgznH_jvXVs_DEAFprA=s176-c-k-c0x00ffffff-no-rj", tagline: "Big-scale Japanese variety & experiments" },
    CuratedChannel { id: "UCibEhpu5HP45-w7Bq1ZIulw", name: "Fischer's-フィッシャーズ-", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/cU2SumNlCGP6N3F3c8F_mN8DoF9Qg_d8BbXW04-3XydU90LpgjfQnte4s8neEeLXIr7VrCaLHw=s176-c-k-c0x00ffffff-no-rj", tagline: "Energetic friends variety & casual speech" },
    CuratedChannel { id: "UCs-Kh0ZmPjR0K_tMhqbmjZA", name: "Kevin's English Room", category: "talk", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_kWXTpkmV6BgSW-j7zxvWP8E_VnIxSjuMiMNeR0PFreJXU=s176-c-k-c0x00ffffff-no-rj", tagline: "Cultural comparisons & playful Japanese talk" },
    // === Gaming Commentary & Story Let's Plays ===
    CuratedChannel { id: "UCMJiPpN_09F0aWpQrgbc_qg", name: "キヨ。", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_lnsD4qhoHrQHhzMCOm9FdGYYR_Uu3U1k86vlUd_UhLCQQ=s176-c-k-c0x00ffffff-no-rj", tagline: "Expressive story & horror game commentary" },
    CuratedChannel { id: "UCZMRuagdTBKmmrFtSMN48Xw", name: "牛沢", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/cgd73ZPow1fRbhFwG2PAPbtf4Wo6a6efni0N6kPeRoOn7Vp4Yn8wJpeaOr9tTLZXay9QlwNs=s176-c-k-c0x00ffffff-no-rj", tagline: "Witty narrative RPG & adventure let's plays" },
    CuratedChannel { id: "UC2GuoutVyegg6PUK88lLpjw", name: "兄者弟者 (2BRO.)", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_mY01nvMqNK2aQMl6XsYebHf5H4E5R6BQnwUAtsCMpWdy8=s176-c-k-c0x00ffffff-no-rj", tagline: "Smooth cinematic co-op & story gaming" },
    CuratedChannel { id: "UCPVr7clenPjpD7WNsSI3UBQ", name: "レトルト", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_lUpx43I4OxejW6WUZBtXOESIjonQiI1B62X4NabGJli2U=s176-c-k-c0x00ffffff-no-rj", tagline: "Indie & mystery games with clear narration" },
    CuratedChannel { id: "UChn5TjkeEqd-JxzizMVSkOw", name: "ハヤトの野望", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/pRZYvVKeZQBWVNRgwsV_vX0K7Fy6kuP2l26RJtkfEQ77PxgqIZThLeqfMCbYSeAyw0uJ0qMJ9Q=s176-c-k-c0x00ffffff-no-rj", tagline: "Strategy & simulation sandbox narration" },
    CuratedChannel { id: "UC82xOcBv3-Hu6ZIk-KZccDg", name: "ポッキー", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/QNG6IEUgenKkFqlpZXOlUiQ8dQXk7PVmTUPaYHS-z7HcgUrz9zfVE5Py64SAIkWR2cSEcnutbA=s176-c-k-c0x00ffffff-no-rj", tagline: "Indie & story-driven game commentary" },
    CuratedChannel { id: "UC8QEgcJgjrJWy4B43aXxsAQ", name: "Kuzuha Channel", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_kOiA-_aFW-Qz7jxl0wCPDRAKIYL7wDIgs9-iKo7NjztcA=s176-c-k-c0x00ffffff-no-rj", tagline: "Fast casual VTuber gaming & banter" },
    CuratedChannel { id: "UCENoC6MLc4pL-vehJyzSWmg", name: "もこう", category: "gaming", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_nxG-ix9m2rmJhqdL251ymA1aW5GH1jjO2X68cbdWe2jA=s176-c-k-c0x00ffffff-no-rj", tagline: "Classic competitive & retro game commentary" },
    // === Tech, Film/Anime Analysis & Creative Craft ===
    CuratedChannel { id: "UCCiOsYX3Q3wtgvtep-x_yjA", name: "さいとうなおき2", category: "tech", tier: "native", pfp: "https://yt3.googleusercontent.com/gZ4ZQwhqle9_SehIS96ALDaeSvxOAN10sfeQPHYdCB1Skk87NYfWKjD1P5xvifFZZXKsC_2vVng=s176-c-k-c0x00ffffff-no-rj", tagline: "Pro illustrator critiques & art craft" },
    CuratedChannel { id: "UCVPz_nauEJpqPxxvYiOpCHQ", name: "カズチャンネル", category: "tech", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_lxMH0MeaTZXN7UCU93JRJHht6EgNiFpK3egEh8RHazktE=s176-c-k-c0x00ffffff-no-rj", tagline: "Friendly gadget reviews & daily tech" },
    CuratedChannel { id: "UC-IdN5EFZvzzZGqgul8eXKQ", name: "戸田覚ガジェット", category: "tech", tier: "native", pfp: "https://yt3.googleusercontent.com/pz-nIMyR9Lr2d0EZEviwmS7Yzyu0xvWXhIY10esHdrQPBbrWoq9Wd_qFiiu8TkYdIQEbwNF61w=s176-c-k-c0x00ffffff-no-rj", tagline: "In-depth PC, phone & tech reviews" },
    CuratedChannel { id: "UCnN8OnxWo-zhuS9Qv4wvR9g", name: "瀬戸弘司 (setokoji)", category: "tech", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_nbeIuNcFVbBoKDU1gEpqBjZD7Aeqda5fh7WoCsV-tPHw=s176-c-k-c0x00ffffff-no-rj", tagline: "High-energy gadgets, cameras & creative talk" },
    CuratedChannel { id: "UCW01sMEVYQdhcvkrhbxdBpw", name: "リュウジのバズレシピ", category: "tech", tier: "native", pfp: "https://yt3.googleusercontent.com/inMscMmCgi4X2tNg_9rKuBb2BchsgzcAsbcdC_HOJdGHYYf0slW8aii8OkutfqmIFyx3CStKQg=s176-c-k-c0x00ffffff-no-rj", tagline: "Casual Japanese cooking & banter" },
    CuratedChannel { id: "UC3p5OTQsMEnmZktWUkw_Y0A", name: "コウケンテツ Kitchen", category: "tech", tier: "native", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_krl9zUBCHUfrNr6Rjns0K3Z_bT0MXfyrnTy_oXf2fyyw=s176-c-k-c0x00ffffff-no-rj", tagline: "Warm home cooking with clear speech" },
    // === News, Documentaries & Current Affairs ===
    CuratedChannel { id: "UCGCZAYq5Xxojl_tSXcVJhiQ", name: "ANNnewsCH", category: "news", tier: "native", pfp: "https://yt3.googleusercontent.com/YNCCp1NNe4z2aL7Iv82YHL8qKYmU6uOSn8NKep4qKRBK_E2XJCF5evjRiArUbs-gmLX2dnwtIQ=s176-c-k-c0x00ffffff-no-rj", tagline: "Japanese broadcast news & documentaries" },
    CuratedChannel { id: "UCeCmAYh1ylwIsgGrmqaklzg", name: "TBS NEWS DIG", category: "news", tier: "native", pfp: "https://yt3.googleusercontent.com/E-A54dDrjqIAfIqwdEGPolaKeVj-jW4kEQR-M6BMR-hiBtw1DhwM_kXGT-4uezIq0-ioeoElZg=s176-c-k-c0x00ffffff-no-rj", tagline: "Investigative features & society reports" },
    CuratedChannel { id: "UCkKVQ_GNjd8FbAuT6xDcWgg", name: "テレ東BIZ", category: "news", tier: "native", pfp: "https://yt3.googleusercontent.com/PUQe-7Ajgckju_giU_DYJRFMxm2AsegFqsuyKwzXAfkmNjRWyUTyJBFsuCtQxwVBCUQTHUg3=s176-c-k-c0x00ffffff-no-rj", tagline: "Economics, tech & Japan business features" },
    CuratedChannel { id: "UC1ipzc08F-FjrZ5jIaZVPIw", name: "FNNプライムオンライン", category: "news", tier: "native", pfp: "https://yt3.googleusercontent.com/Px5pCuwMApeQ8kh4WcKshvsWi2ZRbhkRRaX5O9SE1pgyLNEQBirHPzz-FeGJ8PtMTtZb4OSlneg=s176-c-k-c0x00ffffff-no-rj", tagline: "Daily Japan news & society explainers" },
    CuratedChannel { id: "UCk5a240pQsTVT9CWPnTyIJw", name: "ABEMAニュース", category: "news", tier: "native", pfp: "https://yt3.googleusercontent.com/4BXNoPDbAHfqEH-KNYC71Rt9VIamw1U5QOEGRIom1Kkh931yLsQYJ_rD2Wy0VDqZ2XClU1LfU_Q=s176-c-k-c0x00ffffff-no-rj", tagline: "Live debates & modern Japan discussions" },
];

/// Dedicated Comprehensible Input / Learner Shelf (cleanly separated from Native Home!).
pub const CURATED_LEARNER_CHANNELS: &[CuratedChannel] = &[
    CuratedChannel { id: "UC8dWfySP_cKDMFj6aFfQbFA", name: "YUYUの日本語Podcast", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/gSp7_d8NvgTPBOFfJTSsVt-auJq89Jb6hp1XV7JdQRYIMbGD84TJapNfnil2z2rlQHuH6xZ7vg=s176-c-k-c0x00ffffff-no-rj", tagline: "Natural intermediate Japanese podcast" },
    CuratedChannel { id: "UCh-GhnQ7qDQmS6Bz3pGc1Mw", name: "あかね的日本語教室", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/ytc/AIdro_kykxNolZAhyFMec4m7G-1XvOaIVU5IY1hZDE867JdwFw=s176-c-k-c0x00ffffff-no-rj", tagline: "Real-life Japan vlogs with clear Japanese" },
    CuratedChannel { id: "UC_NROu3WWx1KZ7tNl275F7A", name: "Speak Japanese Naturally", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/vNhlOnvOL0J1xhCZJ3urGA7R0LJ6HVJzg1GUdJ53Lk8wqkKzK_6nhJf4QjcOEJyM_N55aFjGHw=s176-c-k-c0x00ffffff-no-rj", tagline: "Gentle cultural vlogs with manual JP subs" },
    CuratedChannel { id: "UCc8QJqwkWe9RcKYZTY2Ezuw", name: "Bite Size Japanese", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/a42FWVc84Dn89sx5cy0gmaW5iu7S_aclBW6h6ruo2P5nVo_LS7hYZQKpzqOURncgMwiiYWHX4lc=s176-c-k-c0x00ffffff-no-rj", tagline: "Short daily Japanese conversation topics" },
    CuratedChannel { id: "UCaXIrZ5Ere4lC4cdPE_ujXA", name: "けんさんおかえり", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/WdMna2oNs-rUT7VGfZUNjQxJy8fEGI5GTs8Dv7CHnaQStDGV4DCMnSEe0uNN79iQ7hXjKMRQxw=s176-c-k-c0x00ffffff-no-rj", tagline: "Story-based comprehensible input vlogs" },
    CuratedChannel { id: "UCu6sZrHyl4hSS2PvlUo2XZA", name: "Japanese with Shun", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/1UgKCIYvokbbW75LZATQeU_DMnWgQiZa9MWRQP4UrWpWfGWMqLt4ajijMbO2yNv00wiUYkxBFA=s176-c-k-c0x00ffffff-no-rj", tagline: "Clear everyday Japanese podcasts & walks" },
    CuratedChannel { id: "UC0ujXryUUwILURRKt9Eh7Nw", name: "三本塾 -Sambon Juku-", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/-2vZ9JD-_xx2aH683tYEvur72_UbA_qhpha72OjmirSLF_Es3dNClr_rlsIBoNC9EeXzWB6ClQ=s176-c-k-c0x00ffffff-no-rj", tagline: "All-Japanese nuanced grammar & culture" },
    CuratedChannel { id: "UCH88l3_ltyJm67gAFzDFNRw", name: "Nihongo con Teppei", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/t0qOk45vOWlmIhQYwjNQGT3UI7W47TQSR7xWfOwaSkpMvy7N8jhAJkfkdN6ucxH5Sy42AtvgrQ=s176-c-k-c0x00ffffff-no-rj", tagline: "Repetitive comprehensible audio immersion" },
    CuratedChannel { id: "UCXo8kuCtqLjL1EH6m4FJJNA", name: "Natural Japanese (NIJ)", category: "learner", tier: "learner", pfp: "https://yt3.googleusercontent.com/8gW0hZ6KQyJUecx8nwTmU9NkDxNYhd7DKCJsat3_Ig_efr72Quh122Yixs7b_V1rvsGpjdtLIA=s176-c-k-c0x00ffffff-no-rj", tagline: "Guided natural Japanese immersion" },
];

pub fn curated_channel_by_id(id: &str) -> Option<&'static CuratedChannel> {
    if id.is_empty() {
        return None;
    }
    CURATED_NATIVE_CHANNELS
        .iter()
        .chain(CURATED_LEARNER_CHANNELS.iter())
        .find(|c| c.id == id)
}

pub fn is_curated_learner_channel(id: &str, name: &str) -> bool {
    if !id.is_empty() && CURATED_LEARNER_CHANNELS.iter().any(|c| c.id == id) {
        return true;
    }
    let nl = name.to_ascii_lowercase();
    nl.contains("bite size japanese")
        || nl.contains("speak japanese naturally")
        || nl.contains("comprehensible japanese")
        || nl.contains("japanese with ")
        || nl.contains("nihongo con teppei")
        || nl.contains("learn japanese")
        || nl.contains("easy japanese")
        || nl.contains("japanese listening")
        || nl.contains("japanese podcast")
        || nl.contains("okkeijapanese")
        || nl.contains("moshimoshi yusuke")
        || nl.contains("jlpt")
        || nl.contains("日本語の森")
        || nl.contains("yuyuの日本語")
        || nl.contains("あかね的日本語")
        || nl.contains("けんさんおかえり")
        || nl.contains("日本語教室")
        || nl.contains("日本語学習")
}

fn is_learner_title(title: &str) -> bool {
    let tl = title.to_ascii_lowercase();
    tl.contains("japanese listening")
        || tl.contains("learn japanese")
        || tl.contains("comprehensible japanese")
        || tl.contains("jlpt n")
        || tl.contains("japanese podcast for")
        || title.contains("日本語学習")
        || title.contains("聴解練習")
}

/// Strict Immersion Quality Gate: excludes Shorts (<2m), music/BGM/silent/ASMR, and low-effort placeholders.
pub fn passes_immersion_quality_gate(v: &FeedVideo, allow_short: bool) -> bool {
    let t = v.title.trim();
    if t.is_empty() || !is_japanese_video(&v.title, &v.channel) {
        return false;
    }
    let tl = t.to_ascii_lowercase();
    // 1. Shorts & micro-clips
    if !allow_short {
        if tl.contains("#shorts") || t.contains("#ショート") || tl.contains("shorts") && v.duration_secs > 0 && v.duration_secs < 120 {
            return false;
        }
        if v.duration_secs > 0 && v.duration_secs < 120 {
            return false;
        }
    }
    // 2. Music videos, BGM, ambient, silent ASMR, karaoke, covers
    const MUSIC_NOISE: &[&str] = &[
        "official music video",
        "music video",
        "(mv)",
        "【mv】",
        "[mv]",
        " mv ",
        "official video",
        "official audio",
        "lyric video",
        "作業用bgm",
        "睡眠用bgm",
        "勉強用bgm",
        "lo-fi",
        "lofi",
        "1時間耐久",
        "耐久bgm",
        "歌ってみた",
        "弾いてみた",
        "踊ってみた",
        "カラオケ",
        "karaoke",
        "full ver",
        "teaser",
        "ティザー",
        "配信待機所",
        "雨音",
        "環境音",
        "no talking",
    ];
    for pat in MUSIC_NOISE {
        if tl.contains(pat) || t.contains(pat) {
            return false;
        }
    }
    // Avoid upcoming/premiere placeholders with 0:00 duration when duration string is explicitly "0:00"
    if v.duration == "0:00" {
        return false;
    }
    true
}

/// Persistent per-channel Comprehension Fingerprint (shared across accounts; evaluated live against any user's VocabStore in <0.2ms!).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChannelFingerprint {
    pub channel_id: String,
    #[serde(default)]
    pub channel_name: String,
    #[serde(default)]
    pub channel_pfp: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub channel_tier: String, // "native" | "learner"
    #[serde(default)]
    pub manual_cc_rate: f32, // 0.0..1.0
    #[serde(default)]
    pub avg_wpm: u16,
    #[serde(default)]
    pub sample_videos: u16,
    /// Top sampled content lemmas: (lemma, reading, weighted_count)
    #[serde(default)]
    pub sample_lemmas: Vec<(String, String, u32)>,
    #[serde(default)]
    pub updated_at_unix: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ChannelFingerprintStore {
    #[serde(default)]
    pub channels: HashMap<String, ChannelFingerprint>,
}

impl ChannelFingerprintStore {
    pub fn load(path: &Path) -> Self {
        if path.exists() {
            if let Ok(raw) = fs::read_to_string(path) {
                if let Ok(store) = serde_json::from_str::<Self>(&raw) {
                    return store;
                }
            }
        }
        Self::default()
    }

    pub fn save(&self, path: &Path) {
        if let Ok(json) = serde_json::to_string(self) {
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, path);
            }
        }
    }

    /// Evaluate a user's personal comprehension % (0..100) for a profiled channel in <0.2ms!
    pub fn evaluate_comprehension(
        &self,
        channel_id: &str,
        vocab: &VocabStore,
        jmdict: Option<&LocalJmDict>,
    ) -> Option<(u8, f32, u16)> {
        let fp = self.channels.get(channel_id)?;
        if fp.sample_lemmas.is_empty() {
            return None;
        }
        let mut total_w: u64 = 0;
        let mut known_w: u64 = 0;
        for (lemma, reading, cnt) in &fp.sample_lemmas {
            let w = (*cnt).max(1) as u64;
            let (st, _) = vocab.resolve_status(jmdict, lemma, reading, false);
            if st == WordStatus::Ignored {
                continue;
            }
            total_w += w;
            if st == WordStatus::Known {
                known_w += w;
            }
        }
        if total_w < 12 {
            return None;
        }
        let pct = ((known_w * 100) / total_w).min(100) as u8;
        Some((pct, fp.manual_cc_rate, fp.avg_wpm))
    }

    /// Update a channel's comprehension fingerprint from newly loaded Japanese subtitle cues!
    pub fn record_from_cues(
        &mut self,
        channel_id: &str,
        channel_name: &str,
        channel_pfp: &str,
        duration_secs: f64,
        is_manual_cc: bool,
        cues: &[subs::SubtitleCue],
        morph: &MorphAnalyzer,
        jmdict: Option<&LocalJmDict>,
        jmnedict: Option<&LocalNameDict>,
    ) {
        if channel_id.is_empty() || cues.is_empty() {
            return;
        }
        let mut counts: HashMap<(String, String), u32> = HashMap::new();
        let mut total_tokens: u32 = 0;
        for c in cues.iter().take(260) {
            let toks = morph.tokenize_line_full(&c.text, jmdict, jmnedict, None);
            for tk in toks {
                if tk.annotation || tk.pos == "記号" || tk.lemma.is_empty() || !tk.content || tk.ignore {
                    continue;
                }
                total_tokens += 1;
                *counts.entry((tk.lemma, tk.reading)).or_insert(0) += 1;
            }
        }
        if total_tokens < 20 {
            return;
        }
        let span_secs = if duration_secs >= 30.0 {
            duration_secs
        } else {
            let last_end = cues.last().map(|c| c.end).unwrap_or(60.0);
            last_end.max(60.0)
        };
        let wpm = ((total_tokens as f64) / (span_secs / 60.0)).round().clamp(15.0, 320.0) as u16;
        let curated = curated_channel_by_id(channel_id);
        let entry = self
            .channels
            .entry(channel_id.to_string())
            .or_insert_with(|| ChannelFingerprint {
                channel_id: channel_id.to_string(),
                channel_name: curated.map(|c| c.name.to_string()).unwrap_or_else(|| channel_name.to_string()),
                channel_pfp: curated.map(|c| c.pfp.to_string()).unwrap_or_else(|| channel_pfp.to_string()),
                category: curated.map(|c| c.category.to_string()).unwrap_or_else(|| "talk".to_string()),
                channel_tier: if is_curated_learner_channel(channel_id, channel_name) {
                    "learner".to_string()
                } else {
                    "native".to_string()
                },
                ..Default::default()
            });
        if !channel_name.is_empty() && entry.channel_name.is_empty() {
            entry.channel_name = channel_name.to_string();
        }
        if !channel_pfp.is_empty() && entry.channel_pfp.is_empty() {
            entry.channel_pfp = channel_pfp.to_string();
        }
        // Merge existing sampled lemmas with gentle decay so recent videos stay fresh
        let mut merged: HashMap<(String, String), u32> = HashMap::new();
        for (l, r, c) in &entry.sample_lemmas {
            let decayed = ((*c as f32) * 0.72).round().max(1.0) as u32;
            merged.insert((l.clone(), r.clone()), decayed);
        }
        for (k, c) in counts {
            *merged.entry(k).or_insert(0) += c;
        }
        let mut vec: Vec<(String, String, u32)> = merged
            .into_iter()
            .map(|((l, r), c)| (l, r, c))
            .collect();
        vec.sort_by(|a, b| b.2.cmp(&a.2));
        vec.truncate(360);
        entry.sample_lemmas = vec;
        let prev_n = entry.sample_videos.min(8) as f32;
        let new_n = prev_n + 1.0;
        entry.manual_cc_rate = (entry.manual_cc_rate * prev_n + if is_manual_cc { 1.0 } else { 0.0 }) / new_n;
        entry.avg_wpm = (((entry.avg_wpm as f32) * prev_n + (wpm as f32)) / new_n).round() as u16;
        entry.sample_videos = entry.sample_videos.saturating_add(1);
        entry.updated_at_unix = timeutil::now_unix_secs();
    }
}

/// Category-specific native Japanese YouTube discovery seed waves (for infinite breadth!).
fn category_seed_queries(cat: &str, wave: usize) -> Vec<(&'static str, &'static str)> {
    let essays: &[&str] = &[
        "言語学 歴史 解説 面白い",
        "科学 宇宙 わかりやすく解説",
        "心理学 哲学 教養 解説",
        "世界史 日本史 解説 考察",
        "経済 社会 仕組み 解説",
        "アニメ 映画 考察 解説",
        "歴史 ミステリー 雑学 解説",
        "数学 物理 面白い 授業",
        "日本文化 伝統 解説 ドキュメンタリー",
        "本 要約 書評 解説 おすすめ",
    ];
    let vlog: &[&str] = &[
        "日常 Vlog 日本 東京",
        "一人暮らし ルーティン Vlog",
        "日本 旅行 Vlog グルメ",
        "京都 大阪 散歩 Vlog",
        "社会人 休日 Vlog 日本",
        "田舎暮らし 古民家 Vlog",
        "北海道 沖縄 一人旅 Vlog",
        "東京 カフェ 食べ歩き 散歩",
        "日本 キャンプ 車中泊 Vlog",
        "大学生 勉強 朝活 ルーティン",
    ];
    let talk: &[&str] = &[
        "雑談 ラジオ 面白い トーク",
        "ゆるい ポッドキャスト 日本語 対談",
        "コント 漫才 面白い 企画",
        "日本 文化 面白い 検証",
        "街歩き 食べ歩き グルメ トーク",
        "面白い 企画 バラエティ 日本",
        "インタビュー 対談 面白い 話",
        "あるある コント 日常 笑い",
        "大食い チャレンジ グルメ 企画",
        "旅行 珍道中 バラエティ 企画",
    ];
    let gaming: &[&str] = &[
        "ゲーム実況 ストーリー 面白い",
        "ホラーゲーム 実況 面白い",
        "インディーゲーム 実況 おすすめ",
        "RPG ストーリー 実況 解説",
        "ゼルダ ポケモン 実況 考察",
        "レトロゲーム 解説 実況",
        "マインクラフト 建築 実況 企画",
        "モンハン エルデンリング 実況 解説",
        "任天堂 ゲーム 考察 まとめ",
        "ゲーム 歴史 解説 ゆっくり",
    ];
    let tech: &[&str] = &[
        "ガジェット レビュー 解説 おすすめ",
        "AI テクノロジー 最新 解説",
        "料理 レシピ プロ 解説",
        "イラスト 描き方 デザイン 解説",
        "カメラ PC デスクツアー 紹介",
        "映画 アニメ 制作 解説",
        "DIY ものづくり 修理 クラフト",
        "スマホ 家電 比較 レビュー",
        "建築 インテリア ルームツアー 日本",
        "車 バイク レビュー ドライブ 日本",
    ];
    let news: &[&str] = &[
        "ドキュメンタリー 日本 特集",
        "ニュース 解説 深掘り 日本",
        "世界 情勢 わかりやすく解説",
        "経済 ニュース 特集 解説",
        "ビジネス 起業 キャリア 対談",
        "日本 社会 問題 報道 特集",
        "密着 取材 職人 ドキュメンタリー",
        "最新 トレンド ニュース 解説",
    ];
    let learner: &[&str] = &[
        "日本語 ポッドキャスト 聴解 字幕",
        "Comprehensible Japanese 日本語 字幕",
        "日本語 日常会話 Vlog 字幕",
        "N3 N2 日本語 リスニング ポッドキャスト",
    ];

    match cat {
        "essays" => vec![
            (essays[wave % essays.len()], "essays"),
            (essays[(wave + 3) % essays.len()], "essays"),
        ],
        "vlog" => vec![
            (vlog[wave % vlog.len()], "vlog"),
            (vlog[(wave + 3) % vlog.len()], "vlog"),
        ],
        "talk" => vec![
            (talk[wave % talk.len()], "talk"),
            (talk[(wave + 3) % talk.len()], "talk"),
        ],
        "gaming" => vec![
            (gaming[wave % gaming.len()], "gaming"),
            (gaming[(wave + 3) % gaming.len()], "gaming"),
        ],
        "tech" => vec![
            (tech[wave % tech.len()], "tech"),
            (tech[(wave + 3) % tech.len()], "tech"),
        ],
        "news" => vec![
            (news[wave % news.len()], "news"),
            (news[(wave + 3) % news.len()], "news"),
        ],
        "learner" => vec![
            (learner[wave % learner.len()], "learner"),
            (learner[(wave + 1) % learner.len()], "learner"),
        ],
        _ => vec![
            (essays[wave % essays.len()], "essays"),
            (essays[(wave + 5) % essays.len()], "essays"),
            (vlog[wave % vlog.len()], "vlog"),
            (vlog[(wave + 5) % vlog.len()], "vlog"),
            (talk[wave % talk.len()], "talk"),
            (talk[(wave + 5) % talk.len()], "talk"),
            (gaming[wave % gaming.len()], "gaming"),
            (gaming[(wave + 5) % gaming.len()], "gaming"),
            (tech[wave % tech.len()], "tech"),
            (news[wave % news.len()], "news"),
        ],
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YoutubeVideo {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub channel: String,
    #[serde(default)]
    pub duration_secs: f64,
    #[serde(default)]
    pub has_subs: bool,
    #[serde(default)]
    pub added_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct YoutubeStore {
    #[serde(default)]
    pub videos: Vec<YoutubeVideo>,
}

impl YoutubeStore {
    pub fn load(path: &Path) -> Self {
        if path.exists() {
            if let Ok(raw) = fs::read_to_string(path) {
                if let Ok(store) = serde_json::from_str::<Self>(&raw) {
                    return store;
                }
            }
        }
        Self::default()
    }

    pub fn save(&self, path: &Path) {
        if let Ok(json) = serde_json::to_string_pretty(self) {
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, path);
            } else {
                let _ = fs::write(path, &json);
            }
        }
    }
}

pub fn is_valid_yt_id(s: &str) -> bool {
    s.len() == 11
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Extracts an 11-character YouTube video ID from any standard YouTube URL or raw ID.
pub fn extract_video_id(input: &str) -> Option<String> {
    let s = input.trim();
    if is_valid_yt_id(s) {
        return Some(s.to_string());
    }
    if let Some((_, q)) = s.split_once('?') {
        for kv in q.split('&') {
            if let Some(("v", val)) = kv.split_once('=') {
                let clean = val.split('#').next().unwrap_or(val);
                if is_valid_yt_id(clean) {
                    return Some(clean.to_string());
                }
            }
        }
    }
    let stripped = s
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .trim_start_matches("www.")
        .trim_start_matches("m.");
    let path = stripped.split('?').next().unwrap_or(stripped);
    let path = path.split('#').next().unwrap_or(path);
    let segs: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    if segs.len() >= 2 && segs[0] == "youtu.be" && is_valid_yt_id(segs[1]) {
        return Some(segs[1].to_string());
    }
    if segs.len() >= 3
        && matches!(segs[1], "shorts" | "embed" | "live" | "v")
        && is_valid_yt_id(segs[2])
    {
        return Some(segs[2].to_string());
    }
    None
}

pub fn find_yt_dlp(app_root: &Path) -> Option<PathBuf> {
    for local_name in ["yt-dlp.exe", "yt-dlp"] {
        let local = app_root.join("tools").join("yt-dlp").join(local_name);
        if local.exists() {
            return Some(local);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in ["yt-dlp.exe", "yt-dlp"] {
                let p = dir.join(name);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    for extra in ["/opt/homebrew/bin/yt-dlp", "/usr/local/bin/yt-dlp"] {
        let p = PathBuf::from(extra);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

/// Cached directory lookup for `yt_subs_dir`: maps `video_id -> PathBuf` keyed by dir mtime
/// so scoring 200+ YouTube videos NEVER runs 400× `fs::read_dir` scans!
pub fn find_sub_file(yt_subs_dir: &Path, video_id: &str) -> Option<PathBuf> {
    use std::sync::{OnceLock, RwLock};
    static SUB_DIR_INDEX: OnceLock<RwLock<HashMap<PathBuf, (u64, HashMap<String, PathBuf>)>>> = OnceLock::new();
    let dir_sig = fs::metadata(yt_subs_dir)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs().wrapping_mul(1_000_000_000).wrapping_add(d.subsec_nanos() as u64))
        .unwrap_or(0);
    if dir_sig != 0 {
        let idx_map = SUB_DIR_INDEX.get_or_init(|| RwLock::new(HashMap::new()));
        if let Ok(r) = idx_map.read() {
            if let Some((sig, by_vid)) = r.get(yt_subs_dir) {
                if *sig == dir_sig {
                    return by_vid.get(video_id).cloned();
                }
            }
        }
        // Rebuild compact dir map once when directory mtime changes
        let mut by_vid: HashMap<String, (u8, PathBuf)> = HashMap::new();
        if let Ok(rd) = fs::read_dir(yt_subs_dir) {
            for entry in rd.flatten() {
                let fname = entry.file_name().to_string_lossy().to_string();
                if !(fname.ends_with(".vtt") || fname.ends_with(".srt")) {
                    continue;
                }
                let Some((vid, rest)) = fname.split_once('.') else { continue };
                let prio: u8 = match rest {
                    "ja.vtt" => 0,
                    "ja.srt" => 1,
                    "ja-orig.vtt" => 2,
                    "ja-orig.srt" => 3,
                    "vtt" => 4,
                    "srt" => 5,
                    _ => 6,
                };
                let replace = by_vid.get(vid).map(|(p, _)| prio < *p).unwrap_or(true);
                if replace {
                    by_vid.insert(vid.to_string(), (prio, entry.path()));
                }
            }
        }
        let flat: HashMap<String, PathBuf> = by_vid.into_iter().map(|(k, (_, p))| (k, p)).collect();
        let res = flat.get(video_id).cloned();
        if let Ok(mut w) = idx_map.write() {
            w.insert(yt_subs_dir.to_path_buf(), (dir_sig, flat));
        }
        return res;
    }
    for name in [
        format!("{}.ja.vtt", video_id),
        format!("{}.ja.srt", video_id),
        format!("{}.ja-orig.vtt", video_id),
        format!("{}.ja-orig.srt", video_id),
        format!("{}.vtt", video_id),
        format!("{}.srt", video_id),
    ] {
        let p = yt_subs_dir.join(name);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

/// Fetches video metadata + Japanese subtitles (manual or auto-generated) via bundled `yt-dlp`.
pub fn fetch_video_and_subs(
    app_root: &Path,
    yt_subs_dir: &Path,
    video_id: &str,
) -> Result<YoutubeVideo, String> {
    let _ = fs::create_dir_all(yt_subs_dir);
    let url = format!("https://www.youtube.com/watch?v={}", video_id);

    let mut title = format!("YouTube ({})", video_id);
    let mut channel = String::new();
    let mut duration_secs = 0.0f64;

    if let Some(ytdlp) = find_yt_dlp(app_root) {
        let out_tpl = yt_subs_dir.join(format!("{}.%(ext)s", video_id));
        let mut cmd = Command::new(&ytdlp);
        cmd.args([
            "--no-check-certificates",
            "--no-playlist",
            "--skip-download",
            "--write-sub",
            "--write-auto-sub",
            "--sub-langs",
            "ja,ja-orig,ja.*",
            "--sub-format",
            "vtt/srt",
            "--print-json",
            "-o",
        ])
        .arg(&out_tpl)
        .arg(&url);

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }

        if let Ok(out) = cmd.output() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            for line in stdout.lines() {
                if line.trim_start().starts_with('{') {
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(line) {
                        if let Some(t) = v.get("title").and_then(|x| x.as_str()) {
                            if !t.trim().is_empty() {
                                title = t.trim().to_string();
                            }
                        }
                        if let Some(ch) = v
                            .get("channel")
                            .or_else(|| v.get("uploader"))
                            .and_then(|x| x.as_str())
                        {
                            channel = ch.trim().to_string();
                        }
                        if let Some(d) = v.get("duration").and_then(|x| x.as_f64()) {
                            duration_secs = d;
                        }
                        break;
                    }
                }
            }
        }
    }

    let has_subs = find_sub_file(yt_subs_dir, video_id).is_some();

    Ok(YoutubeVideo {
        id: video_id.to_string(),
        title,
        channel,
        duration_secs,
        has_subs,
        added_at: timeutil::now_utc_rfc3339(),
    })
}

fn xml_unescape(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
}

fn extract_tag<'a>(block: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{}>", tag);
    let close = format!("</{}>", tag);
    let start = block.find(&open)? + open.len();
    let end = block[start..].find(&close)? + start;
    Some(&block[start..end])
}

#[cfg(windows)]
fn winhttp_request_text(
    host_s: &str,
    method_s: &str,
    path_s: &str,
    body_opt: Option<&[u8]>,
) -> Result<String, String> {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Networking::WinHttp::*;

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    struct Handle(*mut c_void);
    impl Drop for Handle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { WinHttpCloseHandle(self.0); }
            }
        }
    }

    let agent = to_wide("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36");
    let host = to_wide(host_s);
    let verb = to_wide(method_s);
    let path = to_wide(path_s);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err("WinHttpOpen failed".into());
    }
    unsafe { WinHttpSetTimeouts(session.0, 4_000, 4_000, 6_000, 9_000); }

    let connect = Handle(unsafe {
        WinHttpConnect(session.0, host.as_ptr(), INTERNET_DEFAULT_HTTPS_PORT, 0)
    });
    if connect.0.is_null() {
        return Err("WinHttpConnect failed".into());
    }

    let request = Handle(unsafe {
        WinHttpOpenRequest(
            connect.0,
            verb.as_ptr(),
            path.as_ptr(),
            null(),
            null(),
            null(),
            WINHTTP_FLAG_SECURE,
        )
    });
    if request.0.is_null() {
        return Err("WinHttpOpenRequest failed".into());
    }

    let headers_w = if body_opt.is_some() {
        Some(to_wide(
            "Content-Type: application/json; charset=utf-8\r\nAccept-Language: ja-JP,ja;q=0.9\r\nOrigin: https://www.youtube.com\r\nReferer: https://www.youtube.com/\r\n",
        ))
    } else {
        None
    };

    let (hdr_ptr, hdr_len) = match &headers_w {
        Some(h) => (h.as_ptr(), (h.len() - 1) as u32),
        None => (null(), 0),
    };
    let (body_ptr, body_len) = match body_opt {
        Some(b) => (b.as_ptr() as *mut c_void, b.len() as u32),
        None => (null_mut(), 0),
    };

    if unsafe {
        WinHttpSendRequest(
            request.0,
            hdr_ptr,
            hdr_len,
            body_ptr,
            body_len,
            body_len,
            0,
        )
    } == 0
    {
        return Err("WinHttpSendRequest failed".into());
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err("WinHttpReceiveResponse failed".into());
    }

    let mut resp_bytes = Vec::new();
    loop {
        let mut avail: u32 = 0;
        if unsafe { WinHttpQueryDataAvailable(request.0, &mut avail) } == 0 || avail == 0 {
            break;
        }
        let mut chunk = vec![0u8; avail as usize];
        let mut read: u32 = 0;
        if unsafe {
            WinHttpReadData(
                request.0,
                chunk.as_mut_ptr() as *mut c_void,
                avail,
                &mut read,
            )
        } == 0
            || read == 0
        {
            break;
        }
        chunk.truncate(read as usize);
        resp_bytes.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&resp_bytes).to_string())
}

#[cfg(not(windows))]
fn winhttp_request_text(
    host_s: &str,
    method_s: &str,
    path_s: &str,
    body_opt: Option<&[u8]>,
) -> Result<String, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let url = format!("https://{}{}", host_s, path_s);
    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args([
        "-sSL",
        "--max-time",
        "15",
        "-X",
        method_s,
        "-H",
        "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "-H",
        "Accept-Language: ja-JP,ja;q=0.9,en;q=0.5",
        "-H",
        "Origin: https://www.youtube.com",
        "-H",
        "Referer: https://www.youtube.com/",
    ]);
    if body_opt.is_some() {
        cmd.args(["-H", "Content-Type: application/json", "--data-binary", "@-"]);
        cmd.stdin(Stdio::piped());
    }
    cmd.arg(&url).stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning curl: {}", e))?;
    if let Some(body) = body_opt {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(body);
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("curl wait failed: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "HTTP request to {} failed: {}",
            host_s,
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn winhttp_get_text(host_s: &str, path_s: &str) -> Result<String, String> {
    winhttp_request_text(host_s, "GET", path_s, None)
}

/// Fast 4-second neutral-English GET for un-translated Atom XML & oEmbed verification
/// (never stalls ImmersionTube feeds if a YouTube RSS endpoint hangs, and never triggers `hl=ja` auto-translation!).
fn winhttp_get_untranslated_fast(host_s: &str, path_s: &str) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        let url = format!("https://{}{}", host_s, path_s);
        let out = Command::new("/usr/bin/curl")
            .args([
                "-sSL",
                "--connect-timeout",
                "3",
                "--max-time",
                "4",
                "-H",
                "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                "-H",
                "Accept-Language: en-US,en;q=0.9",
                &url,
            ])
            .output()
            .map_err(|e| format!("Failed spawning curl: {}", e))?;
        if !out.status.success() {
            return Err(format!("HTTP fast GET failed for {}", path_s));
        }
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    }
    #[cfg(windows)]
    {
        winhttp_get_text(host_s, path_s)
    }
}

fn innertube_post(endpoint: &str, payload: &serde_json::Value) -> Result<serde_json::Value, String> {
    let body = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
    let path = format!("/youtubei/v1/{}?prettyPrint=false", endpoint);
    let raw = winhttp_request_text("www.youtube.com", "POST", &path, Some(&body))?;
    serde_json::from_str(&raw).map_err(|e| format!("InnerTube JSON parse error: {}", e))
}

fn innertube_jp_context() -> serde_json::Value {
    serde_json::json!({
        "client": {
            "clientName": "WEB",
            "clientVersion": "2.20250501.00.00",
            "hl": "ja",
            "gl": "JP"
        }
    })
}

pub fn has_japanese_chars(s: &str) -> bool {
    s.chars().any(|c| {
        ('\u{3040}'..='\u{30FF}').contains(&c) || ('\u{4E00}'..='\u{9FFF}').contains(&c)
    })
}

fn has_kana(s: &str) -> bool {
    s.chars().any(|c| ('\u{3040}'..='\u{30FF}').contains(&c))
}

fn has_hangul(s: &str) -> bool {
    s.chars().any(|c| ('\u{AC00}'..='\u{D7AF}').contains(&c) || ('\u{1100}'..='\u{11FF}').contains(&c))
}

/// Strict Japanese-only content gate: keeps ImmersionTube 100% pure Japanese even when browsing
/// broad topics or searching with English queries.
pub fn is_japanese_video(title: &str, channel: &str) -> bool {
    if has_hangul(title) || has_hangul(channel) {
        return false;
    }
    // Reject obvious Shorts spam markers
    let tl = title.to_lowercase();
    if tl.contains("#shorts") || tl.contains("#short ") {
        return false;
    }
    if has_kana(title) || has_kana(channel) {
        return true;
    }
    // Allow pure-kanji titles only if >= 2 kanji AND doesn't look exclusively simplified Chinese
    let kanji_cnt = title
        .chars()
        .filter(|c| ('\u{4E00}'..='\u{9FFF}').contains(c))
        .count();
    let zh_only = ['这', '个', '们', '来', '为', '没', '说', '还', '给', '对', '里', '么'];
    if kanji_cnt >= 2 && !title.chars().any(|c| zh_only.contains(&c)) {
        return true;
    }
    false
}

/// Process-wide cache of verified native-Japanese status for pure-Latin YouTube channels/videos
/// so English channels whose titles YouTube auto-translates under `hl=ja` (e.g. RealLifeLore,
/// Veritasium, MrBeast, Kurzgesagt, Johnny Harris) are NEVER allowed into ImmersionTube,
/// while genuine Japanese channels with English names (HikakinTV, THE FIRST TAKE, QuizKnock) pass!
fn channel_native_jp_cache() -> &'static Mutex<HashMap<String, bool>> {
    static CACHE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn verify_channel_native_jp_atom(channel_id: &str) -> Option<bool> {
    if channel_id.is_empty() {
        return None;
    }
    let path = format!("/feeds/videos.xml?channel_id={}", channel_id);
    let xml = winhttp_get_untranslated_fast("www.youtube.com", &path).ok()?;
    let mut titles: Vec<String> = Vec::new();
    let mut rest = xml.as_str();
    while let Some(pos) = rest.find("<entry>") {
        let after = &rest[pos + 7..];
        let Some(end) = after.find("</entry>") else { break };
        let block = &after[..end];
        if let Some(t) = extract_tag(block, "title") {
            let clean = xml_unescape(t);
            if !clean.is_empty() {
                titles.push(clean);
                if titles.len() >= 8 {
                    break;
                }
            }
        }
        rest = &after[end + 8..];
    }
    if titles.is_empty() {
        return None;
    }
    let jp_cnt = titles
        .iter()
        .filter(|t| has_kana(t) || is_japanese_video(t, ""))
        .count();
    Some(jp_cnt >= 2 || (titles.len() <= 2 && jp_cnt >= 1))
}

fn verify_video_native_jp_oembed(video_id: &str) -> Option<bool> {
    if !is_valid_yt_id(video_id) {
        return None;
    }
    let path = format!(
        "/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D{}&format=json",
        video_id
    );
    let txt = winhttp_get_untranslated_fast("www.youtube.com", &path).ok()?;
    let j: serde_json::Value = serde_json::from_str(&txt).ok()?;
    let orig_title = j["title"].as_str().unwrap_or("");
    let orig_author = j["author_name"].as_str().unwrap_or("");
    if orig_title.is_empty() && orig_author.is_empty() {
        return None;
    }
    Some(is_japanese_video(orig_title, orig_author))
}

/// Verifies whether a YouTube channel is natively Japanese (0ms fast-path when channel name has JP chars;
/// otherwise checks un-translated Atom RSS feed once and caches permanently).
pub fn is_native_japanese_channel(channel_id: &str, channel_name: &str) -> bool {
    if has_japanese_chars(channel_name) {
        return true;
    }
    if channel_id.is_empty() {
        return false;
    }
    if let Some(&cached) = channel_native_jp_cache().lock().unwrap().get(channel_id) {
        return cached;
    }
    if let Some(is_jp) = verify_channel_native_jp_atom(channel_id) {
        channel_native_jp_cache()
            .lock()
            .unwrap()
            .insert(channel_id.to_string(), is_jp);
        return is_jp;
    }
    false
}

/// Drops English / non-Japanese auto-translated & auto-dubbed channels (like RealLifeLore, Veritasium, MrBeast)
/// in parallel using YouTube's un-translated Atom XML / oEmbed metadata (cached per channel_id!).
pub fn filter_native_japanese_channels(items: &mut Vec<FeedVideo>) {
    let mut to_check: Vec<(String, Option<String>, String)> = Vec::new(); // (cache_key, Some(cid) or None, fallback_vid)
    let mut seen_keys: HashSet<String> = HashSet::new();
    {
        let cache = channel_native_jp_cache().lock().unwrap();
        for v in items.iter() {
            if has_japanese_chars(&v.channel) {
                continue;
            }
            let key = if !v.channel_id.is_empty() {
                v.channel_id.clone()
            } else {
                format!("vid:{}", v.id)
            };
            if !cache.contains_key(&key) && seen_keys.insert(key.clone()) {
                let cid_opt = if !v.channel_id.is_empty() {
                    Some(v.channel_id.clone())
                } else {
                    None
                };
                to_check.push((key, cid_opt, v.id.clone()));
            }
        }
    }

    if !to_check.is_empty() {
        let mut handles = Vec::new();
        for (key, cid_opt, vid) in to_check.into_iter().take(20) {
            handles.push(std::thread::spawn(move || {
                let res = if let Some(cid) = cid_opt {
                    verify_channel_native_jp_atom(&cid)
                        .or_else(|| verify_video_native_jp_oembed(&vid))
                } else {
                    verify_video_native_jp_oembed(&vid)
                };
                (key, res)
            }));
        }
        let mut cache = channel_native_jp_cache().lock().unwrap();
        for h in handles {
            if let Ok((key, Some(is_jp))) = h.join() {
                cache.insert(key, is_jp);
            }
        }
    }

    let cache = channel_native_jp_cache().lock().unwrap();
    items.retain(|v| {
        if has_japanese_chars(&v.channel) {
            return true;
        }
        let key = if !v.channel_id.is_empty() {
            v.channel_id.clone()
        } else {
            format!("vid:{}", v.id)
        };
        // Only keep a pure-Latin channel if un-translated Atom/oEmbed verified it as genuinely Japanese!
        cache.get(&key).copied().unwrap_or(false)
    });
}

/// Fast built-in English -> natural native Japanese YouTube search localization.
pub fn quick_localize_jp(raw: &str) -> Option<String> {
    let q = raw.trim();
    if q.is_empty() || has_japanese_chars(q) {
        return Some(q.to_string());
    }
    let key = q.to_lowercase();
    let mapped = match key.as_str() {
        "gaming" | "games" | "game" => "ゲーム実況",
        "horror" | "horror games" | "horror game" => "ホラーゲーム 実況",
        "minecraft" => "マインクラフト 実況",
        "zelda" => "ゼルダの伝説 実況",
        "pokemon" => "ポケモン 実況",
        "mario" => "マリオ 実況",
        "nintendo" => "任天堂 ゲーム 解説",
        "retro games" | "retro gaming" => "レトロゲーム 解説 実況",
        "rpg" | "jrpg" => "RPG ゲーム実況",
        "fps" | "apex" | "valorant" => "FPS 実況 日本",
        "cooking" | "food" | "recipes" | "recipe" => "料理 レシピ 美味しい",
        "ramen" => "ラーメン グルメ 日本",
        "street food" | "japanese food" => "食べ歩き グルメ 日本",
        "coffee" | "cafe" => "カフェ コーヒー Vlog",
        "vlog" | "vlogs" | "daily life" => "日常 Vlog 日本",
        "travel" | "japan travel" => "日本 旅行 Vlog",
        "tokyo" => "東京 散歩 Vlog",
        "kyoto" => "京都 旅行 Vlog",
        "camping" | "solo camp" => "ソロキャンプ Vlog 日本",
        "tech" | "technology" | "gadgets" => "ガジェット テクノロジー レビュー",
        "ai" | "artificial intelligence" => "AI 最新 解説",
        "coding" | "programming" | "software" => "プログラミング 解説",
        "science" => "科学 雑学 解説",
        "space" | "astronomy" => "宇宙 解説 ドキュメンタリー",
        "history" => "歴史 解説 わかりやすく",
        "philosophy" => "哲学 解説",
        "psychology" => "心理学 解説",
        "math" | "mathematics" => "数学 解説 面白い",
        "anime" => "アニメ 考察 解説",
        "manga" => "漫画 紹介 解説",
        "movies" | "movie" | "film" => "映画 解説 レビュー",
        "music" => "音楽 解説 ミュージック",
        "podcast" | "podcasts" | "radio" => "ポッドキャスト ラジオ 雑談 日本語",
        "comedy" | "funny" => "コント 漫才 面白い",
        "news" => "ニュース 解説 最新",
        "documentary" | "documentaries" => "ドキュメンタリー 日本",
        "finance" | "investing" | "economics" => "経済 投資 解説",
        "fitness" | "workout" | "gym" => "筋トレ ルーティン 解説",
        "cars" | "car" | "jdm" => "車 レビュー 解説",
        "art" | "drawing" | "illustration" => "イラスト 描き方 メイキング",
        "books" | "reading" => "読書 本 紹介 解説",
        "fashion" => "ファッション コーデ 日本",
        "minimalism" => "ミニマリスト ルームツアー",
        "nature" | "animals" | "cats" | "dogs" => "動物 自然 癒し 日本",
        "chess" | "shogi" => "将棋 解説 対局",
        "diy" => "DIY 作り方 日本",
        "fishing" => "釣り 日本",
        _ => return None,
    };
    Some(mapped.to_string())
}

fn json_text(v: &serde_json::Value) -> String {
    if let Some(s) = v.as_str() {
        return s.trim().to_string();
    }
    if let Some(s) = v.get("simpleText").and_then(|x| x.as_str()) {
        return s.trim().to_string();
    }
    if let Some(s) = v.get("content").and_then(|x| x.as_str()) {
        return s.trim().to_string();
    }
    if let Some(runs) = v.get("runs").and_then(|x| x.as_array()) {
        let mut out = String::new();
        for r in runs {
            if let Some(t) = r.get("text").and_then(|x| x.as_str()) {
                out.push_str(t);
            }
        }
        return out.trim().to_string();
    }
    String::new()
}

fn parse_video_renderer(vr: &serde_json::Value, category: &str, source: &str) -> Option<FeedVideo> {
    let id = vr.get("videoId").and_then(|x| x.as_str())?.trim();
    if !is_valid_yt_id(id) {
        return None;
    }
    let title = json_text(&vr["title"]);
    if title.is_empty() {
        return None;
    }
    let channel = json_text(&vr["ownerText"]);
    let channel = if channel.is_empty() {
        json_text(&vr["longBylineText"])
    } else {
        channel
    };
    let channel = if channel.is_empty() {
        "YouTube".to_string()
    } else {
        channel
    };

    let channel_id = vr["ownerText"]["runs"][0]["navigationEndpoint"]["browseEndpoint"]["browseId"]
        .as_str()
        .or_else(|| {
            vr["longBylineText"]["runs"][0]["navigationEndpoint"]["browseEndpoint"]["browseId"]
                .as_str()
        })
        .or_else(|| {
            vr["channelThumbnailSupportedRenderers"]["channelThumbnailWithLinkRenderer"]
                ["navigationEndpoint"]["browseEndpoint"]["browseId"]
                .as_str()
        })
        .unwrap_or("")
        .to_string();

    let channel_pfp = vr["channelThumbnailSupportedRenderers"]["channelThumbnailWithLinkRenderer"]
        ["thumbnail"]["thumbnails"][0]["url"]
        .as_str()
        .unwrap_or("")
        .to_string();

    let duration = json_text(&vr["lengthText"]);
    // Skip livestreams with no duration? Allow them, but skip sub-60s Shorts when obvious
    if duration == "SHORTS" {
        return None;
    }
    let views = json_text(&vr["shortViewCountText"]);
    let published = json_text(&vr["publishedTimeText"]);

    let mut has_cc = false;
    if let Some(badges) = vr.get("badges").and_then(|x| x.as_array()) {
        for b in badges {
            let lbl = b["metadataBadgeRenderer"]["label"]
                .as_str()
                .unwrap_or("");
            if lbl.contains("自動吹き替え") || lbl.eq_ignore_ascii_case("Auto-dubbed") {
                return None;
            }
            if lbl.contains("字幕") || lbl.eq_ignore_ascii_case("CC") {
                has_cc = true;
            }
        }
    }

    let duration_secs = parse_duration_secs(&duration);
    let view_count = parse_view_count(&views);
    let channel_tier = if is_curated_learner_channel(&channel_id, &channel) {
        "learner".to_string()
    } else {
        "native".to_string()
    };
    Some(FeedVideo {
        id: id.to_string(),
        title,
        channel,
        category: category.to_string(),
        published,
        known_pct: 0,
        unknown_count: 0,
        tier: String::new(),
        score: 0.0,
        channel_id,
        channel_pfp,
        duration,
        duration_secs,
        views,
        view_count,
        has_cc,
        source: source.to_string(),
        manual_cc: has_cc,
        richness_score: 0.0,
        comp_source: String::new(),
        channel_tier,
        wpm: 0,
        taste_reason: String::new(),
    })
}

fn parse_compact_video_renderer(
    cvr: &serde_json::Value,
    category: &str,
    source: &str,
) -> Option<FeedVideo> {
    let id = cvr.get("videoId").and_then(|x| x.as_str())?.trim();
    if !is_valid_yt_id(id) {
        return None;
    }
    let title = json_text(&cvr["title"]);
    if title.is_empty() {
        return None;
    }
    let channel = json_text(&cvr["longBylineText"]);
    let channel = if channel.is_empty() {
        json_text(&cvr["shortBylineText"])
    } else {
        channel
    };
    let channel = if channel.is_empty() {
        "YouTube".to_string()
    } else {
        channel
    };
    let channel_id =
        cvr["longBylineText"]["runs"][0]["navigationEndpoint"]["browseEndpoint"]["browseId"]
            .as_str()
            .unwrap_or("")
            .to_string();
    let channel_pfp = cvr["channelThumbnail"]["thumbnails"][0]["url"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let duration = json_text(&cvr["lengthText"]);
    let views = json_text(&cvr["shortViewCountText"]);
    let published = json_text(&cvr["publishedTimeText"]);

    let duration_secs = parse_duration_secs(&duration);
    let view_count = parse_view_count(&views);
    let channel_tier = if is_curated_learner_channel(&channel_id, &channel) {
        "learner".to_string()
    } else {
        "native".to_string()
    };
    Some(FeedVideo {
        id: id.to_string(),
        title,
        channel,
        category: category.to_string(),
        published,
        known_pct: 0,
        unknown_count: 0,
        tier: String::new(),
        score: 0.0,
        channel_id,
        channel_pfp,
        duration,
        duration_secs,
        views,
        view_count,
        has_cc: false,
        source: source.to_string(),
        manual_cc: false,
        richness_score: 0.0,
        comp_source: String::new(),
        channel_tier,
        wpm: 0,
        taste_reason: String::new(),
    })
}

fn parse_lockup_view_model(
    lvm: &serde_json::Value,
    category: &str,
    source: &str,
    fallback_channel: &str,
    fallback_ch_id: &str,
    fallback_pfp: &str,
) -> Option<FeedVideo> {
    let id = lvm.get("contentId").and_then(|x| x.as_str())?.trim();
    if !is_valid_yt_id(id) {
        return None;
    }
    let meta = &lvm["metadata"]["lockupMetadataViewModel"];
    let title = json_text(&meta["title"]);
    if title.is_empty() {
        return None;
    }

    let mut channel = String::new();
    let mut views = String::new();
    let mut published = String::new();
    let mut has_cc = false;

    if let Some(rows) = meta["metadata"]["contentMetadataViewModel"]["metadataRows"].as_array() {
        for (idx, row) in rows.iter().enumerate() {
            if let Some(parts) = row.get("metadataParts").and_then(|x| x.as_array()) {
                for p in parts {
                    let txt = json_text(&p["text"]);
                    if txt.is_empty() {
                        continue;
                    }
                    if idx == 0 && channel.is_empty() && !txt.contains("回視聴") && !txt.ends_with("前") {
                        channel = txt;
                    } else if txt.contains("回視聴") || p["accessibilityLabel"].as_str().unwrap_or("").contains("回視聴") {
                        views = txt;
                    } else if txt.contains("前") || txt.contains("配信") {
                        published = txt;
                    }
                }
            }
            if let Some(badges) = row.get("badges").and_then(|x| x.as_array()) {
                for b in badges {
                    let lbl = b["badgeViewModel"]["badgeText"].as_str().unwrap_or("");
                    if lbl.contains("字幕") || lbl.eq_ignore_ascii_case("CC") {
                        has_cc = true;
                    }
                }
            }
        }
    }

    if channel.is_empty() {
        channel = if !fallback_channel.is_empty() {
            fallback_channel.to_string()
        } else {
            "YouTube".to_string()
        };
    }

    let ch_img = &meta["image"]["decoratedAvatarViewModel"];
    let channel_pfp = ch_img["avatar"]["avatarViewModel"]["image"]["sources"][0]["url"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_pfp)
        .to_string();
    let channel_id = ch_img["rendererContext"]["commandContext"]["onTap"]["innertubeCommand"]
        ["browseEndpoint"]["browseId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or(fallback_ch_id)
        .to_string();

    // Extract duration badge from thumbnail overlays if present
    let mut duration = String::new();
    if let Some(overlays) = lvm["contentImage"]["thumbnailViewModel"]["overlays"].as_array() {
        for ov in overlays {
            if let Some(badges) = ov["thumbnailOverlayBadgeViewModel"]["thumbnailBadges"].as_array() {
                for b in badges {
                    let t = b["thumbnailBadgeViewModel"]["text"].as_str().unwrap_or("");
                    if t.contains(':') {
                        duration = t.to_string();
                    }
                }
            }
            if let Some(badges) = ov["thumbnailBottomOverlayViewModel"]["badges"].as_array() {
                for b in badges {
                    let t = b["thumbnailBadgeViewModel"]["text"].as_str().unwrap_or("");
                    if t.contains(':') {
                        duration = t.to_string();
                    }
                }
            }
        }
    }

    let duration_secs = parse_duration_secs(&duration);
    let view_count = parse_view_count(&views);
    let channel_tier = if is_curated_learner_channel(&channel_id, &channel) {
        "learner".to_string()
    } else {
        "native".to_string()
    };
    Some(FeedVideo {
        id: id.to_string(),
        title,
        channel,
        category: category.to_string(),
        published,
        known_pct: 0,
        unknown_count: 0,
        tier: String::new(),
        score: 0.0,
        channel_id,
        channel_pfp,
        duration,
        duration_secs,
        views,
        view_count,
        has_cc,
        source: source.to_string(),
        manual_cc: has_cc,
        richness_score: 0.0,
        comp_source: String::new(),
        channel_tier,
        wpm: 0,
        taste_reason: String::new(),
    })
}

/// Recursively walks an InnerTube JSON subtree collecting all video items and the last continuation token.
fn collect_innertube_videos(
    node: &serde_json::Value,
    category: &str,
    source: &str,
    fallback_ch: &str,
    fallback_ch_id: &str,
    fallback_pfp: &str,
    out: &mut Vec<FeedVideo>,
    seen: &mut HashSet<String>,
    cont: &mut Option<String>,
) {
    match node {
        serde_json::Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                if let Some(v) = parse_video_renderer(vr, category, source) {
                    if seen.insert(v.id.clone()) {
                        out.push(v);
                    }
                }
                return;
            }
            if let Some(cvr) = map.get("compactVideoRenderer") {
                if let Some(v) = parse_compact_video_renderer(cvr, category, source) {
                    if seen.insert(v.id.clone()) {
                        out.push(v);
                    }
                }
                return;
            }
            if let Some(lvm) = map.get("lockupViewModel") {
                if let Some(v) = parse_lockup_view_model(
                    lvm,
                    category,
                    source,
                    fallback_ch,
                    fallback_ch_id,
                    fallback_pfp,
                ) {
                    if seen.insert(v.id.clone()) {
                        out.push(v);
                    }
                }
                return;
            }
            if let Some(cir) = map.get("continuationItemRenderer") {
                if let Some(tok) = cir["continuationEndpoint"]["continuationCommand"]["token"]
                    .as_str()
                {
                    if !tok.is_empty() {
                        *cont = Some(tok.to_string());
                    }
                }
                return;
            }
            for (_, v) in map {
                collect_innertube_videos(
                    v,
                    category,
                    source,
                    fallback_ch,
                    fallback_ch_id,
                    fallback_pfp,
                    out,
                    seen,
                    cont,
                );
            }
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                collect_innertube_videos(
                    v,
                    category,
                    source,
                    fallback_ch,
                    fallback_ch_id,
                    fallback_pfp,
                    out,
                    seen,
                    cont,
                );
            }
        }
        _ => {}
    }
}

/// Fast (~400ms), native Japan-region YouTube search via InnerTube (`gl=JP`, `hl=ja`) with
/// infinite pagination (`continuation`) and strict Japanese-only filtering.
pub fn innertube_search_jp(
    localized_query: &str,
    continuation: Option<&str>,
    category: &str,
    source: &str,
) -> Result<SearchPage, String> {
    let payload = if let Some(tok) = continuation.filter(|s| !s.trim().is_empty()) {
        serde_json::json!({
            "context": innertube_jp_context(),
            "continuation": tok
        })
    } else {
        serde_json::json!({
            "context": innertube_jp_context(),
            "query": localized_query,
            "params": "EgIQAQ%3D%3D" // Type: Video only
        })
    };

    let root = innertube_post("search", &payload)?;
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let mut cont = None;

    let search_node = if continuation.is_some() {
        &root["onResponseReceivedCommands"]
    } else {
        &root["contents"]
    };
    collect_innertube_videos(
        search_node,
        category,
        source,
        "",
        "",
        "",
        &mut items,
        &mut seen,
        &mut cont,
    );

    // Keep strictly native Japanese content (blocks auto-translated/auto-dubbed English channels like RealLifeLore!)
    let mut jp_only: Vec<FeedVideo> = items
        .iter()
        .filter(|v| is_japanese_video(&v.title, &v.channel))
        .cloned()
        .collect();
    filter_native_japanese_channels(&mut jp_only);

    Ok(SearchPage {
        items: jp_only,
        continuation: cont,
        localized_query: localized_query.to_string(),
    })
}

/// Fetches real YouTube "Up Next" Japanese recommendations + real channel PFP & ID for any video!
pub fn innertube_next_jp(
    video_id: &str,
    continuation: Option<&str>,
) -> Result<RelatedPage, String> {
    let payload = if let Some(tok) = continuation.filter(|s| !s.trim().is_empty()) {
        serde_json::json!({
            "context": innertube_jp_context(),
            "continuation": tok
        })
    } else {
        serde_json::json!({
            "context": innertube_jp_context(),
            "videoId": video_id
        })
    };

    let root = innertube_post("next", &payload)?;

    let mut channel_id = String::new();
    let mut channel_name = String::new();
    let mut channel_pfp = String::new();

    if let Some(prim) = root["contents"]["twoColumnWatchNextResults"]["results"]["results"]
        ["contents"]
        .as_array()
    {
        for block in prim {
            if let Some(sec) = block.get("videoSecondaryInfoRenderer") {
                let owner = &sec["owner"]["videoOwnerRenderer"];
                channel_name = json_text(&owner["title"]);
                channel_id = owner["navigationEndpoint"]["browseEndpoint"]["browseId"]
                    .as_str()
                    .unwrap_or("")
                    .to_string();
                if let Some(thumbs) = owner["thumbnail"]["thumbnails"].as_array() {
                    channel_pfp = thumbs
                        .last()
                        .or_else(|| thumbs.first())
                        .and_then(|t| t["url"].as_str())
                        .unwrap_or("")
                        .to_string();
                }
                break;
            }
        }
    }

    let mut items = Vec::new();
    let mut seen = HashSet::new();
    seen.insert(video_id.to_string());
    let mut cont = None;

    let rel_node = if continuation.is_some() {
        &root["onResponseReceivedEndpoints"]
    } else {
        &root["contents"]["twoColumnWatchNextResults"]["secondaryResults"]
    };
    collect_innertube_videos(
        rel_node,
        "related",
        "related",
        "",
        "",
        "",
        &mut items,
        &mut seen,
        &mut cont,
    );

    let mut jp_only: Vec<FeedVideo> = items
        .into_iter()
        .filter(|v| is_japanese_video(&v.title, &v.channel))
        .collect();
    filter_native_japanese_channels(&mut jp_only);

    Ok(RelatedPage {
        items: jp_only,
        channel_id,
        channel_name,
        channel_pfp,
        continuation: cont,
    })
}

/// Browses any Japanese YouTube channel's full video catalog (30 videos/page + infinite continuation!).
pub fn innertube_channel_videos(
    channel_id: &str,
    continuation: Option<&str>,
) -> Result<ChannelPage, String> {
    let payload = if let Some(tok) = continuation.filter(|s| !s.trim().is_empty()) {
        serde_json::json!({
            "context": innertube_jp_context(),
            "continuation": tok
        })
    } else {
        serde_json::json!({
            "context": innertube_jp_context(),
            "browseId": channel_id,
            "params": "EgZ2aWRlb3PyBgQKAjoA" // Videos tab
        })
    };

    let root = innertube_post("browse", &payload)?;
    let ph_vm = &root["header"]["pageHeaderRenderer"]["content"]["pageHeaderViewModel"];
    let channel_name = root["header"]["pageHeaderRenderer"]["pageTitle"]
        .as_str()
        .or_else(|| root["metadata"]["channelMetadataRenderer"]["title"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let norm_img = |raw: &str| -> String {
        let t = raw.trim();
        if t.starts_with("//") {
            format!("https:{t}")
        } else {
            t.to_string()
        }
    };
    let channel_pfp = norm_img(
        ph_vm["image"]["decoratedAvatarViewModel"]["avatar"]["avatarViewModel"]["image"]["sources"]
            .as_array()
            .and_then(|arr| arr.last())
            .and_then(|s| s["url"].as_str())
            .or_else(|| {
                root["metadata"]["channelMetadataRenderer"]["avatar"]["thumbnails"]
                    .as_array()
                    .and_then(|arr| arr.last())
                    .and_then(|s| s["url"].as_str())
            })
            .unwrap_or(""),
    );
    let channel_banner = norm_img(
        ph_vm["banner"]["imageBannerViewModel"]["image"]["sources"]
            .as_array()
            .and_then(|arr| arr.last())
            .and_then(|s| s["url"].as_str())
            .or_else(|| {
                root["header"]["c4TabbedHeaderRenderer"]["banner"]["thumbnails"]
                    .as_array()
                    .and_then(|arr| arr.last())
                    .and_then(|s| s["url"].as_str())
            })
            .or_else(|| {
                root["header"]["c4TabbedHeaderRenderer"]["tvBanner"]["thumbnails"]
                    .as_array()
                    .and_then(|arr| arr.last())
                    .and_then(|s| s["url"].as_str())
            })
            .unwrap_or(""),
    );
    let mut meta_parts: Vec<String> = Vec::new();
    if let Some(rows) = ph_vm["metadata"]["contentMetadataViewModel"]["metadataRows"].as_array() {
        for row in rows {
            if let Some(parts) = row["metadataParts"].as_array() {
                for p in parts {
                    if let Some(txt) = p["text"]["content"].as_str() {
                        let t = txt.trim();
                        if !t.is_empty() && meta_parts.len() < 3 {
                            meta_parts.push(t.to_string());
                        }
                    }
                }
            }
        }
    }
    let channel_meta = meta_parts.join(" · ");

    let mut items = Vec::new();
    let mut seen = HashSet::new();
    let mut cont = None;

    let grid_node = if continuation.is_some() {
        &root["onResponseReceivedActions"]
    } else {
        &root["contents"]
    };
    collect_innertube_videos(
        grid_node,
        "channel",
        "channel",
        &channel_name,
        channel_id,
        &channel_pfp,
        &mut items,
        &mut seen,
        &mut cont,
    );

    Ok(ChannelPage {
        channel_id: channel_id.to_string(),
        channel_name,
        channel_pfp,
        channel_banner,
        channel_meta,
        items,
        continuation: cont,
    })
}

fn parse_atom_entries(
    xml: &str,
    channel_id: &str,
    fallback_ch: &str,
    category: &str,
    channel_pfp: &str,
) -> Vec<FeedVideo> {
    let mut out = Vec::new();
    for chunk in xml.split("<entry>").skip(1) {
        let entry = chunk.split("</entry>").next().unwrap_or(chunk);
        let Some(vid) = extract_tag(entry, "yt:videoId") else { continue };
        let vid = vid.trim();
        if !is_valid_yt_id(vid) {
            continue;
        }
        let title = extract_tag(entry, "title")
            .map(xml_unescape)
            .unwrap_or_default()
            .trim()
            .to_string();
        if title.is_empty() {
            continue;
        }
        let channel = extract_tag(entry, "name")
            .map(xml_unescape)
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| fallback_ch.to_string());
        let published = extract_tag(entry, "published")
            .unwrap_or("")
            .trim()
            .to_string();
        let view_count = entry
            .find("media:statistics views=\"")
            .and_then(|pos| {
                let rest = &entry[pos + "media:statistics views=\"".len()..];
                let end = rest.find('"')?;
                rest[..end].parse::<u64>().ok()
            })
            .unwrap_or(0);
        let channel_tier = if is_curated_learner_channel(channel_id, &channel) || category == "learner" {
            "learner".to_string()
        } else {
            "native".to_string()
        };
        out.push(FeedVideo {
            id: vid.to_string(),
            title,
            channel,
            category: category.to_string(),
            published,
            known_pct: 0,
            unknown_count: 0,
            tier: String::new(),
            score: 0.0,
            channel_id: channel_id.to_string(),
            channel_pfp: channel_pfp.to_string(),
            duration: String::new(),
            duration_secs: 0,
            views: String::new(),
            view_count,
            has_cc: false,
            source: "curated".to_string(),
            manual_cc: false,
            richness_score: 0.0,
            comp_source: String::new(),
            channel_tier,
            wpm: 0,
            taste_reason: String::new(),
        });
    }
    out
}

/// Hybrid ImmersionTube Breadth & Depth Discovery Engine:
/// Combines in parallel:
/// 1. Curated Japanese immersion RSS channels (Wave 0)
/// 2. OAuth-connected Japanese Subscriptions & adjacent creator mixup (fresh uploads + related channels!)
/// 3. OAuth Liked-Video Taste Graph & keywords (when connected — excludes the liked videos themselves!)
/// 4. Local Watch-history related-video graph (ONLY when `fresh_mixup == false` — excluded in Fresh Mixup mode!)
/// 5. User's custom saved tabs (`yt_tabs`) via InnerTube `/search` (`gl=JP`)
/// 6. Diverse Japanese YouTube category discovery waves rotated by `seed_salt`
/// 7. Purple Priority / Learning vocabulary discovery seed
pub fn fetch_hybrid_immersion_wave(
    recent_video_ids: &[String],
    custom_tab_queries: &[String],
    priority_words: &[String],
    sub_channel_ids: &[String],
    oauth_liked_ids: &[String],
    oauth_taste_keywords: &[String],
    fresh_mixup: bool,
    seed_salt: usize,
    cat: &str,
    wave: usize,
) -> Vec<FeedVideo> {
    let mut handles: Vec<std::thread::JoinHandle<Vec<FeedVideo>>> = Vec::new();
    let eff_wave = wave.wrapping_add(seed_salt);

    // 1. Wave 0 pulls from the verified Curated Native Richness Roster (or Separate Learner Roster for cat=="learner")
    if wave == 0 && matches!(cat, "foryou" | "all" | "essays" | "vlog" | "talk" | "gaming" | "tech" | "news" | "learner") {
        let pool: Vec<&CuratedChannel> = if cat == "learner" {
            CURATED_LEARNER_CHANNELS.iter().collect()
        } else if cat == "foryou" || cat == "all" {
            // Rotate across a balanced multi-pillar slice (up to 16 native channels) so Home is fast & rich across all 6 genres!
            let total = CURATED_NATIVE_CHANNELS.len();
            let mut chosen = Vec::new();
            let step = (eff_wave * 5) % total.max(1);
            for i in 0..16.min(total) {
                let idx = (step + i * 3) % total;
                let ch = &CURATED_NATIVE_CHANNELS[idx];
                if !chosen.iter().any(|x: &&CuratedChannel| x.id == ch.id) {
                    chosen.push(ch);
                }
            }
            chosen
        } else {
            CURATED_NATIVE_CHANNELS.iter().filter(|c| c.category == cat).collect()
        };
        for ch in pool {
            let cid_s = ch.id.to_string();
            let cname_s = ch.name.to_string();
            let cat_s = ch.category.to_string();
            let pfp_s = ch.pfp.to_string();
            handles.push(std::thread::spawn(move || {
                let path = format!("/feeds/videos.xml?channel_id={}", cid_s);
                match winhttp_get_text("www.youtube.com", &path) {
                    Ok(xml) => parse_atom_entries(&xml, &cid_s, &cname_s, &cat_s, &pfp_s)
                        .into_iter()
                        .take(5)
                        .collect(),
                    Err(_) => Vec::new(),
                }
            }));
        }
    }

    // 2. OAuth / Subscribed Japanese Channels -> fresh uploads + adjacent creator mixup!
    if matches!(cat, "foryou" | "all") && !sub_channel_ids.is_empty() {
        let start = (eff_wave * 2) % sub_channel_ids.len();
        let take_n = if wave == 0 { 8 } else { 3 }.min(sub_channel_ids.len());
        let mut picked = HashSet::new();
        for offset in 0..take_n {
            let cid = sub_channel_ids[(start + offset) % sub_channel_ids.len()].clone();
            let do_adjacent = offset < 2 || (fresh_mixup && offset == 2);
            if picked.insert(cid.clone()) {
                handles.push(std::thread::spawn(move || {
                    let path = format!("/feeds/videos.xml?channel_id={}", cid);
                    let mut out = match winhttp_get_text("www.youtube.com", &path) {
                        Ok(xml) => {
                            let mut v = parse_atom_entries(&xml, &cid, "", "foryou", "");
                            for it in &mut v {
                                it.source = "oauth_sub".to_string();
                            }
                            v.into_iter().take(4).collect::<Vec<_>>()
                        }
                        Err(_) => Vec::new(),
                    };
                    // Pull fresh adjacent creators via InnerTube /next from one of this channel's latest uploads!
                    if do_adjacent {
                        if let Some(seed_vid) = out.first().map(|x| x.id.clone()) {
                            if let Ok(rp) = innertube_next_jp(&seed_vid, None) {
                                for mut rel in rp.items.into_iter().take(10) {
                                    // Prefer genuinely different creators in Fresh Mixup mode
                                    if rel.channel_id != cid {
                                        rel.source = "oauth_mixup".to_string();
                                        out.push(rel);
                                    }
                                }
                            }
                        }
                    }
                    out
                }));
            }
        }
    }

    // 3. OAuth Liked-Video Taste Graph -> discover fresh adjacent Japanese content (liked IDs themselves are excluded later!)
    if matches!(cat, "foryou" | "all") && !oauth_liked_ids.is_empty() {
        let start = (eff_wave * 2) % oauth_liked_ids.len();
        let take_n = 2.min(oauth_liked_ids.len());
        let mut picked = HashSet::new();
        for offset in 0..take_n {
            let vid = oauth_liked_ids[(start + offset) % oauth_liked_ids.len()].clone();
            if picked.insert(vid.clone()) {
                handles.push(std::thread::spawn(move || {
                    match innertube_next_jp(&vid, None) {
                        Ok(mut rp) => {
                            for it in &mut rp.items {
                                it.source = "oauth_taste".to_string();
                            }
                            rp.items
                        }
                        Err(_) => Vec::new(),
                    }
                }));
            }
        }
    }

    // 3b. OAuth Taste Keyword Mixup -> search fresh Japanese videos around the user's YouTube interests
    if matches!(cat, "foryou" | "all") && !oauth_taste_keywords.is_empty() {
        let kw = oauth_taste_keywords[eff_wave % oauth_taste_keywords.len()].clone();
        let q = if has_japanese_chars(&kw) {
            format!("{} 日本語", kw)
        } else {
            format!("{} 日本語 解説 OR vlog", kw)
        };
        handles.push(std::thread::spawn(move || {
            match innertube_search_jp(&q, None, "foryou", "oauth_mixup") {
                Ok(sp) => sp.items.into_iter().take(12).collect(),
                Err(_) => Vec::new(),
            }
        }));
    }

    // 4. Local watch-history related video graph ("Because you watched...") — ONLY when Fresh Mixup is OFF!
    if !fresh_mixup && matches!(cat, "foryou" | "all") && !recent_video_ids.is_empty() {
        let start = (wave * 2) % recent_video_ids.len();
        let take_n = if wave == 0 { 3 } else { 2 }.min(recent_video_ids.len());
        let mut picked = HashSet::new();
        for offset in 0..take_n {
            let vid = recent_video_ids[(start + offset) % recent_video_ids.len()].clone();
            if picked.insert(vid.clone()) {
                handles.push(std::thread::spawn(move || {
                    match innertube_next_jp(&vid, None) {
                        Ok(rp) => rp.items,
                        Err(_) => Vec::new(),
                    }
                }));
            }
        }
    }

    // 5. User's custom saved tabs blended into For You
    if cat == "foryou" && !custom_tab_queries.is_empty() && wave <= 2 {
        let start = (eff_wave * 2) % custom_tab_queries.len();
        let take_n = 2.min(custom_tab_queries.len());
        let mut picked = HashSet::new();
        for offset in 0..take_n {
            let raw_q = custom_tab_queries[(start + offset) % custom_tab_queries.len()].clone();
            let loc_q = quick_localize_jp(&raw_q).unwrap_or_else(|| {
                if has_japanese_chars(&raw_q) {
                    raw_q
                } else {
                    format!("{} 日本語", raw_q)
                }
            });
            if picked.insert(loc_q.clone()) {
                handles.push(std::thread::spawn(move || {
                    match innertube_search_jp(&loc_q, None, "foryou", "tab") {
                        Ok(sp) => sp.items,
                        Err(_) => Vec::new(),
                    }
                }));
            }
        }
    }

    // 6. Broad / Category-specific native Japanese YouTube discovery seeds (ALWAYS rotated by eff_wave so live JP YouTube stays fresh!)
    for (seed_q, seed_cat) in category_seed_queries(cat, eff_wave) {
        let q_s = seed_q.to_string();
        let c_s = seed_cat.to_string();
        handles.push(std::thread::spawn(move || {
            match innertube_search_jp(&q_s, None, &c_s, "discover") {
                Ok(sp) => sp.items,
                Err(_) => Vec::new(),
            }
        }));
    }

    // 7. Purple Priority / Learning vocab discovery seed (surface fresh videos containing target words!)
    if cat == "foryou" && !priority_words.is_empty() {
        let w = priority_words[eff_wave % priority_words.len()].clone();
        let q = format!("{} 解説 OR 雑談 OR 実況", w);
        handles.push(std::thread::spawn(move || {
            match innertube_search_jp(&q, None, "foryou", "priority") {
                Ok(sp) => sp.items.into_iter().take(10).collect(),
                Err(_) => Vec::new(),
            }
        }));
    }

    let mut all = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let allow_learner = cat == "learner";
    for h in handles {
        if let Ok(list) = h.join() {
            for mut item in list {
                if item.channel_tier.is_empty() || is_learner_title(&item.title) {
                    item.channel_tier = if is_curated_learner_channel(&item.channel_id, &item.channel) || is_learner_title(&item.title) {
                        "learner".to_string()
                    } else {
                        "native".to_string()
                    };
                }
                if !allow_learner && item.channel_tier == "learner" {
                    continue;
                }
                if !passes_immersion_quality_gate(&item, false) {
                    continue;
                }
                if seen.insert(item.id.clone()) {
                    all.push(item);
                }
            }
        }
    }
    filter_native_japanese_channels(&mut all);
    all
}

/// Fetches fresh uploads specifically for the user's Taste-boosted channels & keywords (fast parallel pass).
pub fn fetch_taste_boosted_wave(
    taste: &crate::models::YtTasteProfile,
    seed_salt: usize,
) -> Vec<FeedVideo> {
    let mut handles: Vec<std::thread::JoinHandle<Vec<FeedVideo>>> = Vec::new();
    // Top 4 taste-boosted channels
    let mut ch_list: Vec<(&String, &f32)> = taste
        .boosted_channels
        .iter()
        .filter(|(_, sc)| **sc > 0.4)
        .collect();
    ch_list.sort_by(|a, b| b.1.total_cmp(a.1));
    for (cid, _) in ch_list.into_iter().take(4) {
        let cid_s = cid.clone();
        let curated = curated_channel_by_id(&cid_s);
        let cname_s = curated.map(|c| c.name.to_string()).unwrap_or_default();
        let ccat_s = curated.map(|c| c.category.to_string()).unwrap_or_else(|| "foryou".to_string());
        let cpfp_s = curated.map(|c| c.pfp.to_string()).unwrap_or_default();
        handles.push(std::thread::spawn(move || {
            let path = format!("/feeds/videos.xml?channel_id={}", cid_s);
            match winhttp_get_text("www.youtube.com", &path) {
                Ok(xml) => {
                    let mut v = parse_atom_entries(&xml, &cid_s, &cname_s, &ccat_s, &cpfp_s);
                    for it in &mut v {
                        it.source = "taste_ch".to_string();
                    }
                    v.into_iter().take(4).collect()
                }
                Err(_) => Vec::new(),
            }
        }));
    }
    // 1-2 learned taste keywords
    if !taste.boosted_keywords.is_empty() {
        let kw = taste.boosted_keywords[seed_salt % taste.boosted_keywords.len()].clone();
        let q = if has_japanese_chars(&kw) {
            format!("{} 日本語", kw)
        } else {
            format!("{} 日本語 解説", kw)
        };
        handles.push(std::thread::spawn(move || {
            match innertube_search_jp(&q, None, "foryou", "taste_kw") {
                Ok(sp) => sp.items.into_iter().take(10).collect(),
                Err(_) => Vec::new(),
            }
        }));
    }
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for h in handles {
        if let Ok(list) = h.join() {
            for item in list {
                if item.channel_tier != "learner"
                    && passes_immersion_quality_gate(&item, false)
                    && seen.insert(item.id.clone())
                {
                    out.push(item);
                }
            }
        }
    }
    out
}

/// Full Richness + Comprehension Fingerprint + Multi-Signal Taste Scorer for ImmersionTube!
#[allow(clippy::too_many_arguments)]
pub fn score_immersion_feed_rich(
    items: &mut Vec<FeedVideo>,
    morph: Option<&MorphAnalyzer>,
    jmdict: Option<&LocalJmDict>,
    jmnedict: Option<&LocalNameDict>,
    freq: Option<&FreqStore>,
    yt_subs_dir: Option<&Path>,
    fingerprints: Option<&ChannelFingerprintStore>,
    taste: Option<&crate::models::YtTasteProfile>,
    mined_channels: &HashSet<String>,
    sub_channel_ids: &HashSet<String>,
    vocab: &VocabStore,
    watched_ids: &HashSet<String>,
) {
    // Hard-strip dismissed videos from "Not interested"
    if let Some(t) = taste {
        if !t.dismissed_video_ids.is_empty() {
            let dis: HashSet<&str> = t.dismissed_video_ids.iter().map(|s| s.as_str()).collect();
            items.retain(|v| !dis.contains(v.id.as_str()));
        }
    }

    let km = KnowledgeModel::build_with_freq(vocab, freq);
    // Memoize channel fingerprint comprehension per channel_id (avoids re-evaluating same channel 10-40x across 420+ videos!)
    let mut ch_fp_memo: HashMap<String, Option<(u8, f32, u16)>> = HashMap::new();

    for it in items.iter_mut() {
        // Fill curated metadata (PFP, category, tier) if missing
        if let Some(cur) = curated_channel_by_id(&it.channel_id) {
            if it.channel_pfp.is_empty() {
                it.channel_pfp = cur.pfp.to_string();
            }
            if it.category.is_empty() || it.category == "foryou" || it.category == "all" {
                it.category = cur.category.to_string();
            }
            it.channel_tier = cur.tier.to_string();
        } else if it.channel_tier.is_empty() {
            it.channel_tier = if is_curated_learner_channel(&it.channel_id, &it.channel) {
                "learner".to_string()
            } else {
                "native".to_string()
            };
        }

        let mut total = 0usize;
        let mut known = 0usize;
        let mut priority_hits = 0usize;
        let mut frontier_prob_sum = 0.0f64;
        let mut unknown_set: HashSet<String> = HashSet::new();
        let mut used_exact_subs = false;
        let mut used_channel_fp = false;

        // 1) Exact cached subtitle transcript (highest accuracy — Sudachi lemma counts cached per file mtime/len so repeat scoring takes <0.05ms!)
        if let Some(mp) = morph {
            use std::sync::{Arc, OnceLock, RwLock};
            #[derive(Clone)]
            struct YtSubLemmaItem {
                lemma: String,
                reading: String,
                content: bool,
                ignore: bool,
                count: u32,
            }
            static YT_SUB_LEMMA_CACHE: OnceLock<RwLock<HashMap<PathBuf, (u64, Arc<Vec<YtSubLemmaItem>>)>>> =
                OnceLock::new();
            if let Some(sub_path) = yt_subs_dir.and_then(|dir| find_sub_file(dir, &it.id)) {
                let sig = fs::metadata(&sub_path)
                    .ok()
                    .map(|m| {
                        let mt = m
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_secs())
                            .unwrap_or(0);
                        m.len().wrapping_mul(31) ^ mt
                    })
                    .unwrap_or(0);
                let cache = YT_SUB_LEMMA_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
                let cached_arc: Option<Arc<Vec<YtSubLemmaItem>>> = cache
                    .read()
                    .ok()
                    .and_then(|r| r.get(&sub_path).filter(|(s, _)| *s == sig).map(|(_, v)| Arc::clone(v)));
                let lemmas_arc = if let Some(hit) = cached_arc {
                    hit
                } else {
                    let lines: Vec<String> = subs::load_subtitles(&sub_path)
                        .ok()
                        .map(|cues| cues.into_iter().take(140).map(|c| c.text).collect())
                        .unwrap_or_default();
                    let mut map: HashMap<(String, String), (bool, bool, u32)> = HashMap::new();
                    for txt in &lines {
                        let toks = mp.tokenize_line_full(txt, jmdict, jmnedict, None);
                        for tk in toks {
                            if tk.annotation || tk.pos == "記号" || tk.lemma.is_empty() {
                                continue;
                            }
                            let e = map
                                .entry((tk.lemma, tk.reading))
                                .or_insert((tk.content, tk.ignore, 0));
                            if tk.content {
                                e.0 = true;
                            }
                            if !tk.ignore {
                                e.1 = false;
                            }
                            e.2 = e.2.saturating_add(1);
                        }
                    }
                    let vec: Arc<Vec<YtSubLemmaItem>> = Arc::new(
                        map.into_iter()
                            .map(|((lemma, reading), (content, ignore, count))| YtSubLemmaItem {
                                lemma,
                                reading,
                                content,
                                ignore,
                                count,
                            })
                            .collect(),
                    );
                    if jmdict.is_some() {
                        if let Ok(mut w) = cache.write() {
                            if w.len() >= 512 {
                                w.clear();
                            }
                            w.insert(sub_path, (sig, Arc::clone(&vec)));
                        }
                    }
                    vec
                };
                if !lemmas_arc.is_empty() {
                    used_exact_subs = true;
                    it.has_cc = true;
                    for item in lemmas_arc.iter() {
                        let active = (item.content && !item.ignore)
                            || vocab.overrides_auto_ignore(jmdict, &item.lemma, &item.reading);
                        if !active {
                            continue;
                        }
                        let (st, canon) = vocab.resolve_status(jmdict, &item.lemma, &item.reading, false);
                        if st == WordStatus::Ignored {
                            continue;
                        }
                        let cnt = item.count as usize;
                        total += cnt;
                        match st {
                            WordStatus::Known => known += cnt,
                            WordStatus::Learning | WordStatus::Priority => {
                                priority_hits += cnt;
                                if unknown_set.insert(canon.clone()) {
                                    frontier_prob_sum += km.predict_prob_full(&canon, &item.reading, jmdict, freq);
                                }
                            }
                            WordStatus::Unknown => {
                                if unknown_set.insert(canon.clone()) {
                                    frontier_prob_sum += km.predict_prob_full(&canon, &item.reading, jmdict, freq);
                                }
                            }
                            WordStatus::Ignored => {}
                        }
                    }
                }
            }
        }

        // 2) Channel Comprehension Fingerprint (memoized per channel_id across the entire feed!)
        let mut ch_fp_pct: Option<u8> = None;
        if let Some(fps) = fingerprints {
            if !it.channel_id.is_empty() {
                let fp_res = *ch_fp_memo
                    .entry(it.channel_id.clone())
                    .or_insert_with(|| fps.evaluate_comprehension(&it.channel_id, vocab, jmdict));
                if let Some((fp_pct, manual_rate, avg_wpm)) = fp_res {
                    ch_fp_pct = Some(fp_pct);
                    if manual_rate >= 0.45 {
                        it.manual_cc = true;
                        it.has_cc = true;
                    }
                    if it.wpm == 0 && avg_wpm > 0 {
                        it.wpm = avg_wpm;
                    }
                }
            }
        }

        // 3) Title tokenization (cached per title string so repeat /api/yt/home hits run 0 Sudachi parses!)
        if let Some(mp) = morph {
            if !used_exact_subs {
                use std::sync::{Arc, OnceLock, RwLock};
                static YT_TITLE_TOK_CACHE: OnceLock<RwLock<HashMap<u64, Arc<Vec<(String, String, bool, bool)>>>>> =
                    OnceLock::new();
                let mut th: u64 = 0xcbf29ce484222325;
                for &b in it.title.as_bytes() {
                    th ^= b as u64;
                    th = th.wrapping_mul(0x100000001b3);
                }
                let tcache = YT_TITLE_TOK_CACHE.get_or_init(|| RwLock::new(HashMap::new()));
                let toks_arc = if let Some(hit) = tcache.read().ok().and_then(|r| r.get(&th).map(Arc::clone)) {
                    hit
                } else {
                    let v: Arc<Vec<(String, String, bool, bool)>> = Arc::new(
                        mp.tokenize_line_full(&it.title, jmdict, jmnedict, None)
                            .into_iter()
                            .filter(|tk| !tk.annotation && tk.pos != "記号" && !tk.lemma.is_empty())
                            .map(|tk| (tk.lemma, tk.reading, tk.content, tk.ignore))
                            .collect(),
                    );
                    if jmdict.is_some() {
                        if let Ok(mut w) = tcache.write() {
                            if w.len() >= 4096 {
                                w.clear();
                            }
                            w.insert(th, Arc::clone(&v));
                        }
                    }
                    v
                };
                for (lemma, reading, content, ignore) in toks_arc.iter() {
                    let active = (*content && !*ignore)
                        || vocab.overrides_auto_ignore(jmdict, lemma, reading);
                    if !active {
                        continue;
                    }
                    let (st, canon) = vocab.resolve_status(jmdict, lemma, reading, false);
                    if st == WordStatus::Ignored {
                        continue;
                    }
                    total += 1;
                    match st {
                        WordStatus::Known => known += 1,
                        WordStatus::Learning | WordStatus::Priority => {
                            priority_hits += 1;
                            if unknown_set.insert(canon.clone()) {
                                frontier_prob_sum += km.predict_prob_full(&canon, reading, jmdict, freq);
                            }
                        }
                        WordStatus::Unknown => {
                            if unknown_set.insert(canon.clone()) {
                                frontier_prob_sum += km.predict_prob_full(&canon, reading, jmdict, freq);
                            }
                        }
                        WordStatus::Ignored => {}
                    }
                }
            }
        }

        let unk = unknown_set.len();
        it.unknown_count = unk as u16;
        if used_exact_subs && total > 0 {
            it.known_pct = ((known * 100) / total) as u8;
            it.comp_source = "exact".to_string();
        } else if let Some(fp_pct) = ch_fp_pct {
            used_channel_fp = true;
            it.known_pct = fp_pct;
            it.comp_source = "channel".to_string();
        } else if total > 0 {
            it.known_pct = ((known * 100) / total) as u8;
            it.comp_source = "title".to_string();
        } else {
            it.known_pct = 0;
            it.comp_source = String::new();
        }

        it.tier = match unk {
            1 if total >= 2 => "T1".to_string(),
            2 if total >= 3 => "T2".to_string(),
            3 if total >= 4 => "T3".to_string(),
            _ => String::new(),
        };

        let mut sc = 0.0f64;
        let mut reason = String::new();

        // Comprehension Sweet-Spot (i+1: 76%..94%) strongly rewarded!
        let pct = it.known_pct as f64;
        if (used_exact_subs || used_channel_fp) && (76.0..=94.0).contains(&pct) {
            sc += 34.0;
            reason = "Sweet Spot · i+1".to_string();
        } else if (used_exact_subs || used_channel_fp) && pct > 94.0 {
            sc += 24.0;
        } else if (used_exact_subs || used_channel_fp) && pct >= 62.0 {
            sc += 22.0;
        } else if unk == 1 && total >= 2 {
            sc += 36.0;
        } else if unk == 2 && total >= 3 {
            sc += 30.0;
        } else if unk == 3 && total >= 4 {
            sc += 24.0;
        } else if total > 0 {
            sc += (pct * 0.28).min(24.0);
        }

        if unk > 0 {
            let avg_frontier = frontier_prob_sum / (unk as f64);
            sc += avg_frontier * 14.0;
        }
        // Purple Priority / Learning vocab jackpot
        if priority_hits > 0 {
            sc += ((priority_hits as f64) * 18.0).min(32.0);
            if reason.is_empty() {
                reason = "Target Vocab".to_string();
            }
        }

        // Richness signals: Manual JP CC, Auto CC, Optimal Immersion Duration (6m–42m), Spoken Density (WPM)
        let mut rich = 35.0f64;
        if it.manual_cc {
            sc += 18.0;
            rich += 28.0;
        } else if it.has_cc {
            sc += 7.0;
            rich += 12.0;
        }
        if (360..=2520).contains(&it.duration_secs) {
            sc += 10.0;
            rich += 16.0;
        } else if (180..360).contains(&it.duration_secs) || (2521..=4500).contains(&it.duration_secs) {
            sc += 4.0;
            rich += 8.0;
        }
        if it.wpm >= 70 {
            sc += 8.0;
            rich += 14.0;
        } else if it.wpm >= 45 {
            sc += 4.0;
            rich += 7.0;
        }
        if curated_channel_by_id(&it.channel_id).is_some() {
            sc += 8.0;
            rich += 10.0;
        }
        it.richness_score = rich.clamp(0.0, 100.0);

        // Active Multi-Signal Taste Profile boosts
        if sub_channel_ids.contains(&it.channel_id) {
            sc += 16.0;
            if reason.is_empty() {
                reason = "Subscribed".to_string();
            }
        }
        if mined_channels.contains(&it.channel_id) || mined_channels.contains(&it.channel) {
            sc += 14.0;
            if reason.is_empty() {
                reason = "Mined Creator".to_string();
            }
        }
        if let Some(t) = taste {
            if let Some(&ch_b) = t.boosted_channels.get(&it.channel_id) {
                sc += (ch_b as f64) * 9.0;
                if ch_b > 0.6 && reason.is_empty() {
                    reason = "Matches Your Taste".to_string();
                }
            }
            if let Some(&cat_b) = t.boosted_categories.get(&it.category) {
                sc += (cat_b as f64) * 5.0;
            }
            if t.favorite_genres.iter().any(|g| g == &it.category) {
                sc += 11.0;
                if reason.is_empty() {
                    reason = "Favorite Genre".to_string();
                }
            }
            let title_lc = it.title.to_lowercase();
            let kw_hits = t
                .boosted_keywords
                .iter()
                .filter(|kw| !kw.is_empty() && title_lc.contains(&kw.to_lowercase()))
                .count();
            if kw_hits > 0 {
                sc += ((kw_hits as f64) * 10.0).min(24.0);
                if reason.is_empty() {
                    reason = "Matches Your Taste".to_string();
                }
            }
        }

        // Source weighting
        match it.source.as_str() {
            "taste_ch" => {
                sc += 16.0;
                if reason.is_empty() {
                    reason = "Matches Your Taste".to_string();
                }
            }
            "taste_kw" => sc += 13.0,
            "oauth_sub" => {
                sc += 15.0;
                if reason.is_empty() {
                    reason = "From Subscriptions".to_string();
                }
            }
            "oauth_taste" | "oauth_mixup" => {
                sc += 13.0;
                if reason.is_empty() {
                    reason = "Your YouTube Taste".to_string();
                }
            }
            "related" => sc += 11.0,
            "tab" => sc += 9.0,
            "priority" => sc += 10.0,
            "curated" => sc += 7.0,
            _ => {}
        }

        if reason.is_empty() && it.manual_cc {
            reason = "Manual JP CC".to_string();
        }
        it.taste_reason = reason;

        // Demote already-watched videos
        if watched_ids.contains(&it.id) {
            sc -= 35.0;
        }
        it.score = sc;
    }

    // First sort by raw score
    items.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| b.published.cmp(&a.published))
    });

    // Channel diversity smoothing so no single creator dominates
    let mut ch_counts: HashMap<String, usize> = HashMap::new();
    for it in items.iter_mut() {
        let key = if !it.channel_id.is_empty() {
            it.channel_id.clone()
        } else {
            it.channel.clone()
        };
        let c = ch_counts.entry(key).or_insert(0);
        if *c > 0 {
            let penalty = ((*c as f64) * 7.5).min(36.0);
            it.score -= penalty;
        }
        *c += 1;
    }

    items.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| b.published.cmp(&a.published))
    });
}

/// Fresh Mixup pass: hard-excludes all watch history / completed / already-liked videos,
/// applies slight deterministic mixup jitter so adjacent great videos rotate freshly, and enforces strong creator diversity.
pub fn apply_fresh_mixup_filter(
    items: &mut Vec<FeedVideo>,
    exclude_ids: &HashSet<String>,
    seed_salt: usize,
) {
    items.retain(|it| !exclude_ids.contains(&it.id));
    for it in items.iter_mut() {
        let mut h: u64 = (seed_salt as u64).wrapping_mul(0x9E3779B97F4A7C15);
        for b in it.id.bytes() {
            h = h.wrapping_mul(1099511628211).wrapping_add(b as u64);
        }
        // Slight ±6.5 pt mixup jitter so fresh adjacent creators & topics rise up!
        let unit = ((h % 1000) as f64) / 1000.0; // 0.0..1.0
        it.score += (unit - 0.5) * 13.0;
    }
    items.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| b.published.cmp(&a.published))
    });
    // Stronger channel diversity pass for fresh mixup
    let mut ch_counts: HashMap<String, usize> = HashMap::new();
    for it in items.iter_mut() {
        let key = if !it.channel_id.is_empty() {
            it.channel_id.clone()
        } else {
            it.channel.clone()
        };
        let c = ch_counts.entry(key).or_insert(0);
        if *c > 0 {
            it.score -= ((*c as f64) * 9.5).min(45.0);
        }
        *c += 1;
    }
    items.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then_with(|| b.published.cmp(&a.published))
    });
}

/// Fallback search via bundled `yt-dlp` if InnerTube ever fails.
pub fn search_youtube_jp_fallback(
    app_root: &Path,
    localized_query: &str,
    count: usize,
) -> Result<Vec<FeedVideo>, String> {
    let Some(ytdlp) = find_yt_dlp(app_root) else {
        return Err("yt-dlp.exe not found in tools/yt-dlp/".into());
    };
    let q = localized_query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let spec = format!("ytsearch{}:{}", count.clamp(4, 24), q);
    let mut cmd = Command::new(&ytdlp);
    cmd.args([
        "--no-check-certificates",
        "--flat-playlist",
        "--dump-single-json",
        &spec,
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("Failed running yt-dlp search: {}", e))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let root: serde_json::Value =
        serde_json::from_str(&stdout).map_err(|_| "No search results returned".to_string())?;
    let entries = root["entries"].as_array().cloned().unwrap_or_default();
    let mut items = Vec::new();
    for e in entries {
        let Some(id) = e.get("id").and_then(|v| v.as_str()) else { continue };
        if !is_valid_yt_id(id) {
            continue;
        }
        let title = e
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if title.is_empty() {
            continue;
        }
        let channel = e
            .get("channel")
            .or_else(|| e.get("uploader"))
            .and_then(|v| v.as_str())
            .unwrap_or("YouTube")
            .trim()
            .to_string();
        if !is_japanese_video(&title, &channel) {
            continue;
        }
        let channel_id = e
            .get("channel_id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let duration_secs = e
            .get("duration")
            .and_then(|v| v.as_f64())
            .map(|d| d.max(0.0) as u32)
            .unwrap_or(0);
        let view_count = e
            .get("view_count")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let channel_tier = if is_curated_learner_channel(&channel_id, &channel) {
            "learner".to_string()
        } else {
            "native".to_string()
        };
        items.push(FeedVideo {
            id: id.to_string(),
            title,
            channel,
            category: "search".to_string(),
            published: String::new(),
            known_pct: 0,
            unknown_count: 0,
            tier: String::new(),
            score: 0.0,
            channel_id,
            channel_pfp: String::new(),
            duration: String::new(),
            duration_secs,
            views: String::new(),
            view_count,
            has_cc: false,
            source: "search".to_string(),
            manual_cc: false,
            richness_score: 0.0,
            comp_source: String::new(),
            channel_tier,
            wpm: 0,
            taste_reason: String::new(),
        });
    }
    filter_native_japanese_channels(&mut items);
    Ok(items)
}

// ============================================================================
// Pure-Rust Zero-Chrome YouTube HLS Stream Proxy (VISIONOS InnerTube + M3U8)
// Strips YouTube native CC tracks & English AI dubs; serves clean native H.264
// + Japanese AAC streams to <video> (both hover previews and full player!).
// ============================================================================

const YT_HLS_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

struct HlsProxyStore {
    url_to_tok: HashMap<String, String>,
    tok_to_url: HashMap<String, String>,
    order: std::collections::VecDeque<String>,
    next_id: u64,
}

impl HlsProxyStore {
    fn new() -> Self {
        Self {
            url_to_tok: HashMap::new(),
            tok_to_url: HashMap::new(),
            order: std::collections::VecDeque::new(),
            next_id: 1,
        }
    }

    fn is_allowed_googlevideo(url: &str) -> bool {
        let Some(rest) = url.strip_prefix("https://") else {
            return false;
        };
        let host = rest.split('/').next().unwrap_or("");
        let host_only = host.split(':').next().unwrap_or("");
        host_only == "googlevideo.com" || host_only.ends_with(".googlevideo.com")
    }

    fn register(&mut self, url: &str) -> Option<String> {
        let u = url.trim();
        if !Self::is_allowed_googlevideo(u) {
            return None;
        }
        if let Some(tok) = self.url_to_tok.get(u) {
            return Some(tok.clone());
        }
        while self.order.len() >= 18_000 {
            if let Some(old_tok) = self.order.pop_front() {
                if let Some(old_url) = self.tok_to_url.remove(&old_tok) {
                    self.url_to_tok.remove(&old_url);
                }
            }
        }
        let tok = format!("{:x}", self.next_id);
        self.next_id = self.next_id.wrapping_add(1);
        self.url_to_tok.insert(u.to_string(), tok.clone());
        self.tok_to_url.insert(tok.clone(), u.to_string());
        self.order.push_back(tok.clone());
        Some(tok)
    }

    fn lookup(&self, tok: &str) -> Option<String> {
        self.tok_to_url.get(tok).cloned()
    }
}

fn hls_proxy_store() -> &'static Mutex<HlsProxyStore> {
    static STORE: OnceLock<Mutex<HlsProxyStore>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HlsProxyStore::new()))
}

fn hls_visitor_cache() -> &'static Mutex<Option<(String, std::time::Instant)>> {
    static VIS: OnceLock<Mutex<Option<(String, std::time::Instant)>>> = OnceLock::new();
    VIS.get_or_init(|| Mutex::new(None))
}

fn hls_manifest_cache() -> &'static Mutex<HashMap<String, (String, std::time::Instant)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (String, std::time::Instant)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn hls_http_get_bytes(url: &str, range_hdr: Option<&str>, timeout_secs: &str) -> Result<(u16, String, Vec<u8>), String> {
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("/usr/bin/curl");
        cmd.args([
            "-sSL",
            "--connect-timeout",
            "5",
            "--max-time",
            timeout_secs,
            "-H",
            &format!("User-Agent: {}", YT_HLS_UA),
            "-w",
            "\n__SANGO_META__:%{http_code}|%{content_type}",
        ]);
        if let Some(rng) = range_hdr {
            if !rng.trim().is_empty() {
                cmd.args(["-H", &format!("Range: {}", rng.trim())]);
            }
        }
        cmd.arg(url);
        let out = cmd.output().map_err(|e| format!("curl failed: {}", e))?;
        if !out.status.success() {
            return Err("Upstream HLS fetch failed".into());
        }
        let marker = b"\n__SANGO_META__:";
        let stdout = out.stdout;
        if let Some(pos) = stdout.windows(marker.len()).rposition(|w| w == marker) {
            let meta = String::from_utf8_lossy(&stdout[pos + marker.len()..]);
            let mut parts = meta.trim().splitn(2, '|');
            let code: u16 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(200);
            let ct = parts.next().unwrap_or("application/octet-stream").trim().to_string();
            let body = stdout[..pos].to_vec();
            return Ok((code, ct, body));
        }
        Ok((200, "application/octet-stream".to_string(), stdout))
    }
    #[cfg(windows)]
    {
        let _ = (url, range_hdr, timeout_secs);
        Err("HLS proxy curl unavailable on Windows".into())
    }
}

fn hls_http_post_json(url: &str, headers: &[(&str, &str)], body: &[u8]) -> Result<String, String> {
    #[cfg(not(windows))]
    {
        use std::io::Write;
        use std::process::Stdio;
        let mut cmd = Command::new("/usr/bin/curl");
        cmd.args([
            "-sSL",
            "--connect-timeout",
            "5",
            "--max-time",
            "10",
            "-X",
            "POST",
            "-H",
            "Content-Type: application/json",
        ]);
        for (k, v) in headers {
            cmd.args(["-H", &format!("{}: {}", k, v)]);
        }
        cmd.args(["--data-binary", "@-", url])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("curl spawn failed: {}", e))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(body);
        }
        let out = child.wait_with_output().map_err(|e| format!("curl wait failed: {}", e))?;
        if !out.status.success() {
            return Err("InnerTube player POST failed".into());
        }
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    }
    #[cfg(windows)]
    {
        let _ = (url, headers, body);
        Err("HLS player POST unavailable on Windows".into())
    }
}

fn get_yt_visitor_data(force_refresh: bool) -> Result<String, String> {
    if !force_refresh {
        if let Ok(guard) = hls_visitor_cache().lock() {
            if let Some((ref vd, ts)) = *guard {
                if ts.elapsed().as_secs() < 1800 && !vd.is_empty() {
                    return Ok(vd.clone());
                }
            }
        }
    }
    let (code, _, bytes) = hls_http_get_bytes("https://www.youtube.com/sw.js_data", None, "8")?;
    if code >= 400 {
        return Err(format!("sw.js_data HTTP {}", code));
    }
    let raw = String::from_utf8_lossy(&bytes);
    let trimmed = raw.trim_start_matches(")]}'").trim();
    let val: serde_json::Value = serde_json::from_str(trimmed).map_err(|e| e.to_string())?;
    let vd = val
        .get(0)
        .and_then(|v| v.get(2))
        .and_then(|v| v.get(0))
        .and_then(|v| v.get(0))
        .and_then(|v| v.get(13))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if vd.is_empty() {
        return Err("Missing visitorData in sw.js_data".into());
    }
    if let Ok(mut guard) = hls_visitor_cache().lock() {
        *guard = Some((vd.clone(), std::time::Instant::now()));
    }
    Ok(vd)
}

fn resolve_yt_hls_manifest_url(video_id: &str, force_refresh: bool) -> Result<String, String> {
    if !is_valid_yt_id(video_id) {
        return Err("Invalid YouTube video ID".into());
    }
    if !force_refresh {
        if let Ok(guard) = hls_manifest_cache().lock() {
            if let Some((ref u, ts)) = guard.get(video_id) {
                if ts.elapsed().as_secs() < 5400 {
                    return Ok(u.clone());
                }
            }
        }
    }

    for attempt in 0..2 {
        let vd = get_yt_visitor_data(attempt == 1)?;
        let payload = serde_json::json!({
            "context": {
                "client": {
                    "clientName": "VISIONOS",
                    "clientVersion": "1.02",
                    "deviceMake": "Apple",
                    "deviceModel": "RealityDevice17,1",
                    "osName": "visionOS",
                    "osVersion": "26.5.23O471",
                    "userAgent": YT_HLS_UA,
                    "visitorData": vd,
                    "hl": "ja",
                    "gl": "JP"
                }
            },
            "videoId": video_id,
            "contentCheckOk": true,
            "racyCheckOk": true
        });
        let body = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
        let raw = hls_http_post_json(
            "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
            &[
                ("User-Agent", YT_HLS_UA),
                ("X-Goog-Visitor-Id", &vd),
                ("X-YouTube-Client-Name", "101"),
                ("X-YouTube-Client-Version", "1.02"),
            ],
            &body,
        )?;
        let val: serde_json::Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
        let status = val["playabilityStatus"]["status"].as_str().unwrap_or("");
        if let Some(hls_url) = val["streamingData"]["hlsManifestUrl"].as_str() {
            if !hls_url.is_empty() {
                if let Ok(mut guard) = hls_manifest_cache().lock() {
                    if guard.len() > 256 {
                        guard.clear();
                    }
                    guard.insert(video_id.to_string(), (hls_url.to_string(), std::time::Instant::now()));
                }
                return Ok(hls_url.to_string());
            }
        }
        if status != "LOGIN_REQUIRED" {
            return Err(format!("YouTube HLS unavailable ({})", status));
        }
    }
    Err("YouTube HLS manifest unavailable".into())
}

fn extract_m3u8_attr<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("{}=\"", key);
    let idx = line.find(&needle)?;
    let rest = &line[idx + needle.len()..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

fn extract_m3u8_height(line: &str) -> u32 {
    let Some(idx) = line.find("RESOLUTION=") else {
        return 0;
    };
    let rest = &line[idx + 11..];
    let token = rest.split(',').next().unwrap_or("");
    token
        .split('x')
        .nth(1)
        .and_then(|h| h.trim().parse::<u32>().ok())
        .unwrap_or(0)
}

fn strip_m3u8_attr(line: &str, key: &str) -> String {
    let needle = format!(",{}=\"", key);
    if let Some(idx) = line.find(&needle) {
        let after_start = idx + needle.len();
        if let Some(rel_end) = line[after_start..].find('"') {
            let mut out = String::with_capacity(line.len());
            out.push_str(&line[..idx]);
            out.push_str(&line[after_start + rel_end + 1..]);
            return out;
        }
    }
    line.to_string()
}

fn replace_m3u8_uri(line: &str, new_uri: &str) -> String {
    if let Some(idx) = line.find("URI=\"") {
        let after_start = idx + 5;
        if let Some(rel_end) = line[after_start..].find('"') {
            let mut out = String::with_capacity(line.len());
            out.push_str(&line[..after_start]);
            out.push_str(new_uri);
            out.push_str(&line[after_start + rel_end..]);
            return out;
        }
    }
    line.to_string()
}

fn rewrite_master_m3u8(raw: &str, preview: bool) -> String {
    let lines: Vec<&str> = raw.lines().collect();
    let mut header_lines: Vec<String> = Vec::new();
    let mut audio_by_group: HashMap<String, Vec<String>> = HashMap::new();
    let mut audio_group_order: Vec<String> = Vec::new();
    let mut variants: Vec<(u32, String, String, String)> = Vec::new(); // (height, audio_group, inf_line, url)

    let mut i = 0usize;
    while i < lines.len() {
        let ln = lines[i].trim();
        if ln.is_empty() {
            i += 1;
            continue;
        }
        if ln.starts_with("#EXT-X-MEDIA:") {
            // Strip ALL YouTube native subtitle/caption tracks completely!
            if ln.contains("TYPE=SUBTITLES") || ln.contains("hls_timedtext_playlist") {
                i += 1;
                continue;
            }
            if ln.contains("TYPE=AUDIO") {
                let grp = extract_m3u8_attr(ln, "GROUP-ID").unwrap_or("default").to_string();
                if !audio_by_group.contains_key(&grp) {
                    audio_group_order.push(grp.clone());
                }
                audio_by_group.entry(grp).or_default().push(ln.to_string());
                i += 1;
                continue;
            }
        } else if ln.starts_with("#EXT-X-STREAM-INF:") {
            if i + 1 < lines.len() {
                let url_ln = lines[i + 1].trim();
                let is_h264 = ln.contains("avc1");
                if is_h264 && url_ln.starts_with("https://") {
                    let h = extract_m3u8_height(ln);
                    let audio_grp = extract_m3u8_attr(ln, "AUDIO").unwrap_or("").to_string();
                    let cleaned_inf = strip_m3u8_attr(ln, "SUBTITLES");
                    variants.push((h, audio_grp, cleaned_inf, url_ln.to_string()));
                }
                i += 2;
                continue;
            }
        } else if ln.starts_with('#') {
            header_lines.push(ln.to_string());
        }
        i += 1;
    }

    // Filter variants cleanly
    let selected_variants: Vec<(u32, String, String, String)> = if preview {
        // Hover preview: pick ONE crisp lightweight H.264 stream (prefer 480p -> 360p -> lowest)
        let mut best: Option<(u32, String, String, String)> = None;
        for target_h in [480u32, 360u32, 720u32, 240u32] {
            if let Some(v) = variants.iter().find(|v| v.0 == target_h) {
                best = Some(v.clone());
                break;
            }
        }
        if let Some(b) = best {
            vec![b]
        } else {
            variants.into_iter().take(1).collect()
        }
    } else {
        // Full ImmersionTube player: keep crisp 360p..1080p H.264 ladder (drop blurry 144p/240p if 360p+ exist)
        let crisp: Vec<_> = variants.iter().filter(|v| v.0 >= 360).cloned().collect();
        if !crisp.is_empty() { crisp } else { variants }
    };

    let needed_audio_groups: HashSet<String> = selected_variants
        .iter()
        .map(|v| v.1.clone())
        .filter(|g| !g.is_empty())
        .collect();

    let mut store = hls_proxy_store().lock().unwrap();
    let p_suffix = if preview { "&p=1" } else { "" };

    let mut out = String::with_capacity(raw.len());
    if header_lines.is_empty() {
        out.push_str("#EXTM3U\n#EXT-X-VERSION:3\n");
    } else {
        for hl in header_lines {
            out.push_str(&hl);
            out.push('\n');
        }
    }

    // Emit ONLY the Japanese / original audio track per needed group (drops English AI dubs!)
    for grp in audio_group_order {
        if !needed_audio_groups.is_empty() && !needed_audio_groups.contains(&grp) {
            continue;
        }
        let Some(tracks) = audio_by_group.get(&grp) else { continue };
        let chosen = tracks
            .iter()
            .find(|t| t.contains("LANGUAGE=\"ja\"") && !t.contains("dubbed-auto"))
            .or_else(|| tracks.iter().find(|t| t.contains("DEFAULT=YES") && !t.contains("dubbed-auto")))
            .or_else(|| tracks.iter().find(|t| !t.contains("dubbed-auto")))
            .or_else(|| tracks.first());
        if let Some(tr) = chosen {
            if let Some(orig_uri) = extract_m3u8_attr(tr, "URI") {
                if let Some(tok) = store.register(orig_uri) {
                    let proxy_uri = format!("/api/yt/hls/p?t={}&k=m{}", tok, p_suffix);
                    let mut rewritten = replace_m3u8_uri(tr, &proxy_uri);
                    rewritten = rewritten.replace("DEFAULT=NO", "DEFAULT=YES");
                    out.push_str(&rewritten);
                    out.push('\n');
                }
            }
        }
    }

    // Emit selected video variants
    for (_, _, inf_line, url) in selected_variants {
        if let Some(tok) = store.register(&url) {
            out.push_str(&inf_line);
            out.push('\n');
            out.push_str(&format!("/api/yt/hls/p?t={}&k=m{}\n", tok, p_suffix));
        }
    }
    out
}

fn rewrite_media_m3u8(raw: &str, preview: bool) -> String {
    let mut store = hls_proxy_store().lock().unwrap();
    let mut out = String::with_capacity(raw.len());
    let mut seg_count = 0usize;
    let max_preview_segs = 10usize; // ~50s crisp preview loop
    let mut saw_endlist = false;

    for raw_ln in raw.lines() {
        let ln = raw_ln.trim();
        if ln.is_empty() {
            continue;
        }
        if preview && seg_count >= max_preview_segs {
            break;
        }
        if ln.starts_with("#EXT-X-MAP:") {
            if let Some(orig_uri) = extract_m3u8_attr(ln, "URI") {
                if let Some(tok) = store.register(orig_uri) {
                    let proxy_uri = format!("/api/yt/hls/p?t={}&k=s", tok);
                    out.push_str(&replace_m3u8_uri(ln, &proxy_uri));
                    out.push('\n');
                    continue;
                }
            }
        }
        if ln.starts_with("https://") {
            if let Some(tok) = store.register(ln) {
                out.push_str(&format!("/api/yt/hls/p?t={}&k=s\n", tok));
                seg_count += 1;
            }
            continue;
        }
        if ln == "#EXT-X-ENDLIST" {
            saw_endlist = true;
        }
        out.push_str(ln);
        out.push('\n');
    }
    if preview && !saw_endlist {
        out.push_str("#EXT-X-ENDLIST\n");
    }
    out
}

pub fn fetch_yt_hls_master(video_id: &str, preview: bool) -> Result<String, String> {
    let manifest_url = resolve_yt_hls_manifest_url(video_id, false)?;
    let (code, _, bytes) = hls_http_get_bytes(&manifest_url, None, "10")?;
    let body_bytes = if code >= 400 {
        // Cached manifest may have expired; resolve fresh once
        let fresh_url = resolve_yt_hls_manifest_url(video_id, true)?;
        let (code2, _, bytes2) = hls_http_get_bytes(&fresh_url, None, "10")?;
        if code2 >= 400 {
            return Err(format!("Master M3U8 HTTP {}", code2));
        }
        bytes2
    } else {
        bytes
    };
    let raw = String::from_utf8_lossy(&body_bytes);
    if !raw.contains("#EXTM3U") {
        return Err("Invalid M3U8 response".into());
    }
    Ok(rewrite_master_m3u8(&raw, preview))
}

pub fn fetch_yt_hls_proxy(
    token: &str,
    kind: &str,
    preview: bool,
    range_hdr: Option<&str>,
) -> Result<(u16, String, Vec<u8>), String> {
    let url = {
        let store = hls_proxy_store().lock().unwrap();
        store.lookup(token).ok_or_else(|| "Unknown or expired HLS token".to_string())?
    };
    if kind == "m" {
        let (code, _, bytes) = hls_http_get_bytes(&url, None, "10")?;
        if code >= 400 {
            return Err(format!("Media playlist HTTP {}", code));
        }
        let raw = String::from_utf8_lossy(&bytes);
        let rewritten = rewrite_media_m3u8(&raw, preview);
        return Ok((200, "application/vnd.apple.mpegurl; charset=utf-8".to_string(), rewritten.into_bytes()));
    }
    let (code, ct, bytes) = hls_http_get_bytes(&url, range_hdr, "20")?;
    let clean_ct = if ct.is_empty() || ct == "application/octet-stream" {
        "video/mp2t".to_string()
    } else {
        ct
    };
    Ok((code, clean_ct, bytes))
}

// ============================================================================
// Persistent Disk-Backed YouTube Curation Pool + Per-Reload Re-Surfacing
// Runs network curation on background cycles (30m) instead of blocking reloads!
// ============================================================================

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct YtCurationPoolStore {
    #[serde(default)]
    pub updated_at_unix: u64,
    #[serde(default)]
    pub cycle_count: u64,
    #[serde(default)]
    pub native_pool: Vec<FeedVideo>,
    #[serde(default)]
    pub learner_pool: Vec<FeedVideo>,
}

impl YtCurationPoolStore {
    pub fn load(path: &Path) -> Self {
        fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str::<Self>(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string(self) {
            let tmp = path.with_extension("json.tmp");
            if fs::write(&tmp, &json).is_ok() {
                let _ = fs::rename(&tmp, path);
            } else {
                let _ = fs::write(path, &json);
            }
        }
    }

    /// Merges a freshly fetched background wave into the rolling disk-backed curation pool
    /// (newest items prioritized first, strictly deduplicated, bounded to keep RAM & JSON crisp).
    pub fn merge_wave(
        &mut self,
        fresh_native: Vec<FeedVideo>,
        fresh_learner: Vec<FeedVideo>,
        now_unix: u64,
    ) {
        if !fresh_native.is_empty() {
            let mut merged: Vec<FeedVideo> = Vec::with_capacity(420);
            let mut seen: HashSet<String> = HashSet::new();
            for v in fresh_native.into_iter().chain(self.native_pool.drain(..)) {
                if v.channel_tier != "learner" && seen.insert(v.id.clone()) {
                    merged.push(v);
                    if merged.len() >= 420 {
                        break;
                    }
                }
            }
            self.native_pool = merged;
        }
        if !fresh_learner.is_empty() {
            let mut merged_l: Vec<FeedVideo> = Vec::with_capacity(96);
            let mut seen_l: HashSet<String> = HashSet::new();
            for v in fresh_learner.into_iter().chain(self.learner_pool.drain(..)) {
                if seen_l.insert(v.id.clone()) {
                    merged_l.push(v);
                    if merged_l.len() >= 96 {
                        break;
                    }
                }
            }
            self.learner_pool = merged_l;
        }
        self.updated_at_unix = now_unix;
        self.cycle_count = self.cycle_count.saturating_add(1);
    }
}

/// Fast local per-reload re-surfacing: preserves taste & comprehension tiering while
/// rotating which top-tier videos surface in Hero, Picked For Your Taste, and Genre shelves
/// on every reload without re-running network curation!
pub fn re_surface_for_reload(pool: &mut [FeedVideo], reload_salt: usize) {
    if pool.len() <= 1 {
        return;
    }
    let mix = |id: &str, salt: usize| -> f64 {
        let mut h: u64 = 0xcbf29ce484222325u64 ^ (salt as u64).wrapping_mul(0x9e3779b97f4a7c15);
        for b in id.as_bytes() {
            h ^= *b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        h ^= h >> 33;
        h = h.wrapping_mul(0xff51afd7ed558ccd);
        h ^= h >> 33;
        // Uniform in [-1.0, +1.0]
        ((h as f64 / u64::MAX as f64) * 2.0) - 1.0
    };
    // Bounded jitter keeps high-taste & high-richness creators near the top while surfacing fresh picks each reload!
    let mut keyed: Vec<(f64, usize)> = pool
        .iter()
        .enumerate()
        .map(|(i, v)| (v.score + mix(&v.id, reload_salt) * 18.0, i))
        .collect();
    keyed.sort_by(|a, b| b.0.total_cmp(&a.0));
    let snapshot: Vec<FeedVideo> = keyed.into_iter().map(|(_, idx)| pool[idx].clone()).collect();
    pool.clone_from_slice(&snapshot);
}
