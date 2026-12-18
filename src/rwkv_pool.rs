use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
#[cfg(test)]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// FSRS-5 power-law forgetting curve constants:
/// R(t, S) = (1 + FSRS_FACTOR * t / S)^(-FSRS_DECAY)
/// Chosen so R(S, S) = (1 + 19/81)^(-0.5) = 0.90 exactly.
const FSRS_FACTOR: f64 = 19.0 / 81.0;
const FSRS_DECAY: f64 = 0.5;
const MS_PER_DAY: f64 = 86_400_000.0;
const MAX_DAILY_HISTORY_DAYS: usize = 120;
const MAX_STORED_CARDS: usize = 30_000;

/// Public per-account RWKV memory & consistency summary consumed by
/// `routes_anki.rs`, `routes_arena.rs`, and `knowledge.rs`.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RwkvUserSummary {
    pub has_data: bool,
    pub source: String,
    pub reviews_7d: u32,
    pub review_days_7d: u32,
    pub retention_pct: f64,
    pub mean_r: f64,
    pub tracked_words: usize,
    pub updated_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct StoredCardMemory {
    word: String,
    #[serde(default)]
    note_id: i64,
    #[serde(default)]
    interval_days: f64,
    #[serde(default)]
    reps: u32,
    #[serde(default)]
    lapses: u32,
    #[serde(default)]
    due: i64,
    #[serde(default)]
    last_review_ms: u64,
    #[serde(default)]
    base_elapsed_days: Option<f64>,
    #[serde(default)]
    synced_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct RwkvDiskStore {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    source: String,
    #[serde(default)]
    updated_at_ms: u64,
    #[serde(default)]
    daily_reviews: BTreeMap<String, u32>,
    #[serde(default)]
    override_reviews_7d: Option<u32>,
    #[serde(default)]
    override_passed_7d: Option<u32>,
    #[serde(default)]
    override_review_days_7d: Option<u32>,
    #[serde(default)]
    override_retention_pct: Option<f64>,
    #[serde(default)]
    cards: BTreeMap<String, StoredCardMemory>,
}

struct CachedDiskEntry {
    mtime: Option<SystemTime>,
    bak_mtime: Option<SystemTime>,
    store: Arc<RwkvDiskStore>,
}

fn disk_cache() -> &'static Mutex<HashMap<(PathBuf, String), CachedDiskEntry>> {
    static CACHE: OnceLock<Mutex<HashMap<(PathBuf, String), CachedDiskEntry>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn write_lock_for(path: &Path) -> &'static Mutex<()> {
    use std::hash::{DefaultHasher, Hash, Hasher};
    static LOCKS: [Mutex<()>; 32] = [const { Mutex::new(()) }; 32];
    let mut h = DefaultHasher::new();
    path.hash(&mut h);
    &LOCKS[(h.finish() as usize) % LOCKS.len()]
}

struct HostBridgeCache {
    checked_at: Instant,
    status: Option<serde_json::Value>,
}

fn host_bridge_cache() -> &'static Mutex<Option<HostBridgeCache>> {
    static BRIDGE: OnceLock<Mutex<Option<HostBridgeCache>>> = OnceLock::new();
    BRIDGE.get_or_init(|| Mutex::new(None))
}

#[cfg(test)]
static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn sanitize_acct_id(acct_id: &str) -> String {
    let cleaned: String = acct_id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

fn stats_file_path(app_root: &Path, acct_id: &str) -> PathBuf {
    let safe = sanitize_acct_id(acct_id);
    app_root
        .join("profile")
        .join(format!("rwkv_stats_{}.json", safe))
}

fn fmt_ymd_from_days(days_since_epoch: i64) -> String {
    let z = days_since_epoch + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let yr = if m <= 2 { y + 1 } else { y };
    format!("{:04}-{:02}-{:02}", yr, m, d)
}

fn days_from_ymd(ymd: &str) -> Option<i64> {
    if ymd.len() < 10 {
        return None;
    }
    let y: i64 = ymd.get(0..4)?.parse().ok()?;
    let m: u32 = ymd.get(5..7)?.parse().ok()?;
    let d: u32 = ymd.get(8..10)?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let y_adj = if m <= 2 { y - 1 } else { y };
    let era = if y_adj >= 0 { y_adj } else { y_adj - 399 } / 400;
    let yoe = (y_adj - era * 400) as u64;
    let m_adj = if m > 2 { m - 3 } else { m + 9 } as u64;
    let doy = (153 * m_adj + 2) / 5 + (d as u64) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146097 + (doe as i64) - 719468)
}

fn days_from_ms(ms: u64) -> i64 {
    (ms / 86_400_000) as i64
}

fn load_store_checked_disk(app_root: &Path, acct_id: &str) -> Result<RwkvDiskStore, String> {
    let safe = sanitize_acct_id(acct_id);
    let path = stats_file_path(app_root, &safe);
    crate::vocab::load_json_checked::<RwkvDiskStore>(&path)
        .map(|opt| opt.unwrap_or_default())
        .map_err(|e| format!("Corrupt RWKV stats file {}: {}", path.display(), e))
}

fn load_store(app_root: &Path, acct_id: &str) -> Arc<RwkvDiskStore> {
    let safe = sanitize_acct_id(acct_id);
    let path = stats_file_path(app_root, &safe);
    let bak_path = crate::vocab::backup_path_for(&path);
    let disk_mtime = std::fs::metadata(&path).ok().and_then(|m| m.modified().ok());
    let bak_mtime = std::fs::metadata(&bak_path).ok().and_then(|m| m.modified().ok());
    let key = (app_root.to_path_buf(), safe);

    if let Ok(guard) = disk_cache().lock() {
        if let Some(cached) = guard.get(&key) {
            if cached.mtime == disk_mtime && cached.bak_mtime == bak_mtime {
                return cached.store.clone();
            }
        }
    }

    match crate::vocab::load_json_checked::<RwkvDiskStore>(&path) {
        Ok(opt) => {
            let store = Arc::new(opt.unwrap_or_default());
            if let Ok(mut guard) = disk_cache().lock() {
                guard.insert(
                    key,
                    CachedDiskEntry {
                        mtime: disk_mtime,
                        bak_mtime,
                        store: store.clone(),
                    },
                );
            }
            store
        }
        Err(e) => {
            // Read-only fallback ONLY: NEVER cache a corrupt read as Default!
            eprintln!(
                "[rwkv_pool] Corrupt RWKV stats at {}: {} (returning read-only empty fallback without caching)",
                path.display(),
                e
            );
            Arc::default()
        }
    }
}

fn save_store(app_root: &Path, acct_id: &str, store: &RwkvDiskStore) -> Result<(), String> {
    let safe = sanitize_acct_id(acct_id);
    let path = stats_file_path(app_root, &safe);
    crate::vocab::save_json_with_backup(&path, store)
        .map_err(|e| format!("Failed saving rwkv stats file {}: {}", path.display(), e))?;
    let bak_path = crate::vocab::backup_path_for(&path);
    let disk_mtime = std::fs::metadata(&path).ok().and_then(|m| m.modified().ok());
    let bak_mtime = std::fs::metadata(&bak_path).ok().and_then(|m| m.modified().ok());
    let key = (app_root.to_path_buf(), safe);
    if let Ok(mut guard) = disk_cache().lock() {
        guard.insert(
            key,
            CachedDiskEntry {
                mtime: disk_mtime,
                bak_mtime,
                store: Arc::new(store.clone()),
            },
        );
    }
    Ok(())
}

/// Pure-Rust RWKV-distilled / FSRS-5 calibrated memory retrievability estimator.
///
/// Computes `R(t) ∈ [0.0, 1.0]` from card interval (days), total reps, total lapses,
/// and elapsed days since last review.
/// - Zero-rep unseen cards return a low baseline prior (`0.15`).
/// - Studied cards use lapse-calibrated stability `S_cal` with FSRS-5 power-law decay:
///   `R(t) = (1 + (19/81) * t / S_cal)^(-0.5)`.
pub fn estimate_card_retrievability(
    interval_days: f64,
    reps: u32,
    lapses: u32,
    elapsed_days: f64,
) -> f64 {
    if reps == 0 && interval_days <= 0.0 {
        return 0.15;
    }
    let s0 = if interval_days > 0.0 {
        interval_days
    } else {
        // Learning-step card (Anki stores negative seconds or 0 for learning steps)
        0.35 + 0.25 * (reps.min(6) as f64)
    };
    let eff_reps = reps.max(1) as f64;
    let lapse_rate = (lapses as f64 / eff_reps).clamp(0.0, 1.5);
    // RWKV-distilled stability calibration:
    // frequent lapses compress stability; successful review depth gently reinforces stability.
    let lapse_factor = (-0.32 * lapse_rate).exp();
    let rep_reinforce = 1.0 + 0.04 * (1.0 + eff_reps).ln();
    let s_cal = (s0 * lapse_factor * rep_reinforce).clamp(0.15, 36_500.0);
    let t = elapsed_days.max(0.0);
    let r = (1.0 + FSRS_FACTOR * (t / s_cal)).powf(-FSRS_DECAY);
    r.clamp(0.0, 1.0)
}

fn resolve_card_elapsed_days(card: &StoredCardMemory, now_ms: u64) -> f64 {
    if let Some(base) = card.base_elapsed_days {
        let extra_days = if card.synced_at_ms > 0 && now_ms > card.synced_at_ms {
            (now_ms - card.synced_at_ms) as f64 / MS_PER_DAY
        } else {
            0.0
        };
        return (base.max(0.0) + extra_days).max(0.0);
    }
    if card.last_review_ms > 0 && now_ms >= card.last_review_ms {
        return (now_ms - card.last_review_ms) as f64 / MS_PER_DAY;
    }
    // If `due` is an epoch timestamp (seconds or milliseconds)
    if card.due > 1_000_000_000 {
        let due_ms = if card.due > 1_000_000_000_000 {
            card.due as f64
        } else {
            (card.due as f64) * 1000.0
        };
        let ivl_days = card.interval_days.max(0.0);
        let overdue_days = ((now_ms as f64) - due_ms) / MS_PER_DAY;
        return (ivl_days + overdue_days).max(0.0);
    }
    // Collection-relative Anki `due` without explicit `last_review_ms`:
    // estimate steady-state mid-interval elapsed time plus drift since last sync.
    let baseline = if card.interval_days > 0.0 {
        0.5 * card.interval_days
    } else if card.reps > 0 {
        0.5
    } else {
        0.0
    };
    let since_sync = if card.synced_at_ms > 0 && now_ms > card.synced_at_ms {
        (now_ms - card.synced_at_ms) as f64 / MS_PER_DAY
    } else {
        0.0
    };
    (baseline + since_sync).max(0.0)
}

fn card_retrievability_at(card: &StoredCardMemory, now_ms: u64) -> f64 {
    let t = resolve_card_elapsed_days(card, now_ms);
    estimate_card_retrievability(card.interval_days, card.reps, card.lapses, t)
}

fn probe_host_rwkv_bridge_cached() -> Option<serde_json::Value> {
    if cfg!(test) {
        return None;
    }
    if let Ok(guard) = host_bridge_cache().lock() {
        if let Some(ref c) = *guard {
            if c.checked_at.elapsed() < Duration::from_secs(20) {
                return c.status.clone();
            }
        }
    }
    let probed = match crate::anki_tunnel::invoke_local_rwkv_bridge(
        "GET",
        "/status",
        None,
        Duration::from_millis(250),
    ) {
        Ok((200, val)) => {
            let installed = val["installed"].as_bool().unwrap_or(false);
            let has_ckpt = val["has_checkpoint"].as_bool().unwrap_or(false);
            if installed && has_ckpt {
                Some(val)
            } else {
                None
            }
        }
        _ => None,
    };
    if let Ok(mut guard) = host_bridge_cache().lock() {
        *guard = Some(HostBridgeCache {
            checked_at: Instant::now(),
            status: probed.clone(),
        });
    }
    probed
}

fn summarize_store(
    store: &RwkvDiskStore,
    acct_id: &str,
    ref_day_num: i64,
    now_ms: u64,
    allow_host_bridge: bool,
) -> RwkvUserSummary {
    let mut reviews_7d: u32 = 0;
    let mut review_days_7d: u32 = 0;
    let mut has_daily_history = false;

    if !store.daily_reviews.is_empty() {
        has_daily_history = true;
        for back in 0..7 {
            let ymd = fmt_ymd_from_days(ref_day_num - back);
            let cnt = *store.daily_reviews.get(&ymd).unwrap_or(&0);
            if cnt > 0 {
                reviews_7d = reviews_7d.saturating_add(cnt);
                review_days_7d += 1;
            }
        }
    } else {
        if let Some(r7) = store.override_reviews_7d {
            reviews_7d = r7;
        }
        if let Some(d7) = store.override_review_days_7d {
            review_days_7d = d7.min(7);
        }
    }

    let mut r_sum = 0.0f64;
    let mut studied_cards = 0usize;
    let mut total_reps: u64 = 0;
    let mut total_lapses: u64 = 0;

    for card in store.cards.values() {
        if card.reps > 0 || card.interval_days > 0.0 {
            let r = card_retrievability_at(card, now_ms);
            r_sum += r;
            studied_cards += 1;
            total_reps += card.reps as u64;
            total_lapses += card.lapses as u64;
        }
    }

    let mean_r = if studied_cards > 0 {
        (r_sum / (studied_cards as f64)).clamp(0.0, 1.0)
    } else {
        0.0
    };

    let mut retention_pct = if let Some(ov) = store.override_retention_pct {
        ov.clamp(0.0, 100.0)
    } else if let Some(passed) = store.override_passed_7d {
        let denom = reviews_7d.max(passed);
        if denom > 0 {
            ((passed.min(denom) as f64) * 100.0 / (denom as f64)).clamp(0.0, 100.0)
        } else {
            0.0
        }
    } else if studied_cards > 0 {
        let emp_pass = if total_reps > 0 {
            1.0 - ((total_lapses as f64) / ((total_reps as f64) + 1.0)).min(0.85)
        } else {
            mean_r
        };
        ((0.55 * mean_r + 0.45 * emp_pass) * 100.0).clamp(0.0, 100.0)
    } else {
        0.0
    };

    let mut has_data = has_daily_history
        || !store.cards.is_empty()
        || reviews_7d > 0
        || store.override_retention_pct.is_some();

    let mut source = if !store.source.trim().is_empty() {
        store.source.clone()
    } else if has_data {
        "rwkv-fsrs".to_string()
    } else {
        "none".to_string()
    };

    let mut out_mean_r = mean_r;

    // For host owner (`default`), blend/prefer live local `sango_rwkv_bridge` status when active.
    if allow_host_bridge && acct_id == "default" {
        if let Some(bridge) = probe_host_rwkv_bridge_cached() {
            source = if has_data {
                "rwkv-bridge+sync".to_string()
            } else {
                "rwkv-bridge".to_string()
            };
            if let Some(br_ret) = bridge
                .get("true_retention_pct")
                .or_else(|| bridge.get("retention_pct"))
                .and_then(|v| v.as_f64())
            {
                if br_ret.is_finite() && br_ret > 0.0 {
                    retention_pct = br_ret.clamp(0.0, 100.0);
                    has_data = true;
                }
            }
            if let Some(br_r) = bridge.get("mean_r").and_then(|v| v.as_f64()) {
                if br_r.is_finite() && br_r > 0.0 {
                    out_mean_r = br_r.clamp(0.0, 1.0);
                    has_data = true;
                }
            }
            if reviews_7d == 0 {
                if let Some(br_r7) = bridge.get("reviews_7d").and_then(|v| v.as_u64()) {
                    reviews_7d = br_r7 as u32;
                    if reviews_7d > 0 {
                        has_data = true;
                    }
                }
            }
            if review_days_7d == 0 {
                if let Some(br_d7) = bridge.get("review_days_7d").and_then(|v| v.as_u64()) {
                    review_days_7d = (br_d7 as u32).min(7);
                    if review_days_7d > 0 {
                        has_data = true;
                    }
                }
            }
        }
    }

    RwkvUserSummary {
        has_data,
        source,
        reviews_7d,
        review_days_7d: review_days_7d.min(7),
        retention_pct: (retention_pct * 10.0).round() / 10.0,
        mean_r: (out_mean_r * 1000.0).round() / 1000.0,
        tracked_words: store.cards.len(),
        updated_at_ms: store.updated_at_ms,
    }
}

/// Syncs per-account Anki revlog & card-memory snapshots atomically to
/// `profile/rwkv_stats_<acct_id>.json` and returns the updated `RwkvUserSummary`.
///
/// Works identically for BOTH host owner (`default`) and remote `sango2anki` peers.
pub fn sync_user_revlog(
    app_root: &Path,
    acct_id: &str,
    payload: &serde_json::Value,
) -> Result<RwkvUserSummary, String> {
    if !payload.is_object() {
        return Err("RWKV revlog payload must be a JSON object".to_string());
    }
    let now_ms = payload["now_ms"]
        .as_u64()
        .filter(|&v| v > 0)
        .unwrap_or_else(now_unix_ms);

    let path = stats_file_path(app_root, acct_id);
    let _write_guard = write_lock_for(&path).lock().unwrap_or_else(|e| e.into_inner());
    let mut store = load_store_checked_disk(app_root, acct_id)?;
    store.version = 1;
    store.updated_at_ms = store.updated_at_ms.max(now_ms);

    if let Some(src) = payload["source"].as_str() {
        let s = src.trim();
        if !s.is_empty() {
            store.source = s.chars().take(48).collect();
        }
    }
    if store.source.is_empty() {
        store.source = if acct_id == "default" {
            "host-local".to_string()
        } else {
            "sango2anki".to_string()
        };
    }

    // 1. Ingest daily review counts (`[["YYYY-MM-DD", count], ...]` or `[{ date, count }, ...]`)
    if let Some(arr) = payload["reviews_by_day"].as_array() {
        for item in arr {
            if let Some(pair) = item.as_array() {
                if pair.len() >= 2 {
                    if let (Some(date), Some(cnt)) = (pair[0].as_str(), pair[1].as_u64()) {
                        let d = date.trim();
                        if days_from_ymd(d).is_some() {
                            store.daily_reviews.insert(d[..10].to_string(), cnt.min(100_000) as u32);
                        }
                    }
                }
            } else if let Some(obj) = item.as_object() {
                let d = obj
                    .get("date")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                let cnt = obj
                    .get("count")
                    .or_else(|| obj.get("reviews"))
                    .and_then(|v| v.as_u64());
                if let Some(c) = cnt {
                    if days_from_ymd(d).is_some() {
                        store.daily_reviews.insert(d[..10].to_string(), c.min(100_000) as u32);
                    }
                }
            }
        }
        while store.daily_reviews.len() > MAX_DAILY_HISTORY_DAYS {
            if let Some(oldest) = store.daily_reviews.keys().next().cloned() {
                store.daily_reviews.remove(&oldest);
            } else {
                break;
            }
        }
    }

    // 2. Optional explicit aggregate metrics (from revlog aggregator or bridge)
    if let Some(r7) = payload["reviews_7d"].as_u64() {
        store.override_reviews_7d = Some(r7.min(500_000) as u32);
    }
    if let Some(p7) = payload["passed_7d"].as_u64() {
        store.override_passed_7d = Some(p7.min(500_000) as u32);
    }
    if let Some(d7) = payload["review_days_7d"].as_u64() {
        store.override_review_days_7d = Some((d7 as u32).min(7));
    }
    if let Some(ret) = payload
        .get("true_retention_pct")
        .or_else(|| payload.get("retention_pct"))
        .and_then(|v| v.as_f64())
    {
        if ret.is_finite() {
            store.override_retention_pct = Some(ret.clamp(0.0, 100.0));
        }
    }

    // 3. Ingest per-card memory snapshots
    if payload["replace_cards"].as_bool().unwrap_or(false) {
        store.cards.clear();
    }
    if let Some(cards_arr) = payload["cards"].as_array() {
        for c in cards_arr {
            let word = c["word"].as_str().unwrap_or("").trim();
            if word.is_empty() {
                continue;
            }
            let note_id = c["note_id"].as_i64().unwrap_or(0);
            let interval_raw = c["interval"]
                .as_f64()
                .or_else(|| c["interval_days"].as_f64())
                .unwrap_or(0.0);
            // Anki uses negative intervals for intraday learning seconds; normalize to 0 days here.
            let interval_days = if interval_raw.is_finite() && interval_raw > 0.0 {
                interval_raw.min(36_500.0)
            } else {
                0.0
            };
            let reps = c["reps"].as_u64().unwrap_or(0).min(100_000) as u32;
            let lapses = c["lapses"].as_u64().unwrap_or(0).min(100_000) as u32;
            let due = c["due"].as_i64().unwrap_or(0);
            let last_review_ms = c["last_review_ms"].as_u64().unwrap_or(0);
            let base_elapsed_days = c["elapsed_days"]
                .as_f64()
                .filter(|v| v.is_finite() && *v >= 0.0);

            let incoming = StoredCardMemory {
                word: word.to_string(),
                note_id,
                interval_days,
                reps,
                lapses,
                due,
                last_review_ms,
                base_elapsed_days,
                synced_at_ms: now_ms,
            };

            // Compare review recency first so an older/stale Anki snapshot never overwrites
            // newer state, while newer real lapses (higher last_review_ms) always apply.
            let replace = match store.cards.get(word) {
                None => true,
                Some(prev) => should_replace_card(prev, &incoming),
            };
            if replace {
                if store.cards.len() >= MAX_STORED_CARDS && !store.cards.contains_key(word) {
                    continue;
                }
                store.cards.insert(word.to_string(), incoming);
            }
        }
    }

    save_store(app_root, acct_id, &store)?;
    let ref_day = days_from_ms(now_ms);
    Ok(summarize_store(&store, acct_id, ref_day, now_ms, true))
}

/// Loads the latest per-account RWKV memory & consistency summary (gracefully
/// returning empty defaults if the user has not synced Anki yet).
pub fn load_user_summary(app_root: &Path, acct_id: &str) -> RwkvUserSummary {
    let store = load_store(app_root, acct_id);
    let now_ms = now_unix_ms();
    let ref_day = days_from_ms(now_ms);
    summarize_store(&store, acct_id, ref_day, now_ms, true)
}

/// Returns up to 120 days of `YYYY-MM-DD -> review_count` history for the Living Timeline.
pub fn load_user_daily_reviews(app_root: &Path, acct_id: &str) -> BTreeMap<String, u32> {
    load_store(app_root, acct_id).daily_reviews.clone()
}

/// Loads a rolling-7-day RWKV summary anchored at a specific `YYYY-MM-DD` day
/// so Arena historical curves remain continuous across Monday–Sunday week boundaries.
pub fn load_user_summary_for_day(
    app_root: &Path,
    acct_id: &str,
    ref_ymd: &str,
) -> RwkvUserSummary {
    let store = load_store(app_root, acct_id);
    let now_ms = now_unix_ms();
    let today_day = days_from_ms(now_ms);
    let ref_day = days_from_ymd(ref_ymd).unwrap_or(today_day);
    let is_today = ref_day >= today_day;
    summarize_store(&store, acct_id, ref_day, now_ms, is_today)
}

/// Returns canonical word -> predicted retrievability `R(t) ∈ [0.0, 1.0]` for an account.
pub fn word_retrievability_map(app_root: &Path, acct_id: &str) -> HashMap<String, f64> {
    let store = load_store(app_root, acct_id);
    if store.cards.is_empty() {
        return HashMap::new();
    }
    let now_ms = now_unix_ms();
    let mut out = HashMap::with_capacity(store.cards.len());
    for (word, card) in &store.cards {
        let r = card_retrievability_at(card, now_ms);
        out.insert(word.clone(), (r * 10_000.0).round() / 10_000.0);
    }
    out
}

/// Healthy retention sweet-spot curve (0..=10 pts):
/// - Peaks at full `10.0` across `82%–94%` retention so healthy forgetting isn't punished.
/// - Tapers smoothly below `82%` (down to `0` at `45%`).
/// - Tapers gently above `94%` (still `7.5` at `100%`) so over-reviewing is nudged, not harshly penalized.
pub fn retention_sweet_spot_points(retention_pct: f64) -> f64 {
    if !retention_pct.is_finite() || retention_pct <= 0.0 {
        return 0.0;
    }
    let r = retention_pct.clamp(0.0, 100.0);
    if (82.0..=94.0).contains(&r) {
        10.0
    } else if r < 82.0 {
        let frac = ((r - 45.0) / (82.0 - 45.0)).clamp(0.0, 1.0);
        (frac.powf(1.25) * 10.0).clamp(0.0, 10.0)
    } else {
        let over = ((r - 94.0) / 6.0).clamp(0.0, 1.0);
        (10.0 - over * 2.5).clamp(0.0, 10.0)
    }
}

/// Computes the dedicated 20-point **Consistency + Retention** Immersion Grade pillar:
/// - Up to `10.0 pts` for daily review consistency (`review_days_7d` out of 7 + steady `reviews_7d`)
/// - Up to `10.0 pts` for healthy retention sweet spot (`82%–94%` peak)
///
/// Returns `(total_0_20, consistency_0_10, sweet_spot_0_10)`.
pub fn compute_consistency_retention_score(summary: &RwkvUserSummary) -> (f64, f64, f64) {
    if !summary.has_data {
        return (0.0, 0.0, 0.0);
    }
    let days_pts = if summary.review_days_7d == 0 {
        0.0
    } else {
        ((summary.review_days_7d.min(7) as f64) / 7.0).powf(0.85) * 7.0
    };
    let vol_pts = if summary.reviews_7d == 0 {
        0.0
    } else {
        ((summary.reviews_7d as f64) / 70.0).min(1.0).powf(0.75) * 3.0
    };
    let consistency = (days_pts + vol_pts).clamp(0.0, 10.0);

    let effective_ret = if summary.retention_pct > 0.0 {
        summary.retention_pct
    } else {
        summary.mean_r * 100.0
    };
    let sweet_spot = if summary.reviews_7d > 0 || summary.tracked_words > 0 {
        retention_sweet_spot_points(effective_ret)
    } else {
        0.0
    };
    let total = (consistency + sweet_spot).clamp(0.0, 20.0);
    (total, consistency, sweet_spot)
}

/// Decides whether an incoming Anki card snapshot should replace the stored card for the same word.
/// Compares review recency (`last_review_ms`) FIRST so stale snapshots never overwrite newer cards,
/// while newer legitimate lapses always apply.
fn should_replace_card(prev: &StoredCardMemory, incoming: &StoredCardMemory) -> bool {
    match (prev.last_review_ms > 0, incoming.last_review_ms > 0) {
        (true, true) => {
            if incoming.last_review_ms > prev.last_review_ms {
                true
            } else if incoming.last_review_ms < prev.last_review_ms {
                false
            } else {
                // Equal timestamp: accept only strictly advancing progress, never regressing.
                incoming.reps > prev.reps
                    || (incoming.reps == prev.reps
                        && (incoming.lapses > prev.lapses
                            || (incoming.lapses == prev.lapses
                                && incoming.interval_days > prev.interval_days)))
            }
        }
        (false, true) => true,
        (true, false) => false,
        (false, false) => {
            incoming.reps > prev.reps
                || (incoming.reps == prev.reps && incoming.interval_days > prev.interval_days)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> PathBuf {
        let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "sango_rwkv_pool_test_{}_{}_{}",
            tag,
            std::process::id(),
            seq
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_retrievability_decay_and_lapse_calibration() {
        let r0 = estimate_card_retrievability(14.0, 6, 0, 0.0);
        let r7 = estimate_card_retrievability(14.0, 6, 0, 7.0);
        let r14 = estimate_card_retrievability(14.0, 6, 0, 14.0);
        let r60 = estimate_card_retrievability(14.0, 6, 0, 60.0);

        assert!((r0 - 1.0).abs() < 1e-6);
        assert!(r0 > r7 && r7 > r14 && r14 > r60 && r60 > 0.0);
        // At t ~= S, FSRS power-law retrievability hovers right around 0.90
        assert!(r14 > 0.87 && r14 < 0.94, "unexpected r14={}", r14);

        // Card with repeated lapses should decay faster than clean card at same interval
        let r_leech = estimate_card_retrievability(14.0, 6, 5, 14.0);
        assert!(
            r_leech < r14,
            "leech card r={} should be lower than clean card r={}",
            r_leech,
            r14
        );

        // Unseen card (0 reps, 0 interval) has low baseline prior
        let r_new = estimate_card_retrievability(0.0, 0, 0, 0.0);
        assert!(r_new <= 0.20 && r_new >= 0.0);
    }

    #[test]
    fn test_retention_sweet_spot_band_and_taper() {
        let s82 = retention_sweet_spot_points(82.0);
        let s88 = retention_sweet_spot_points(88.0);
        let s94 = retention_sweet_spot_points(94.0);
        assert!((s82 - 10.0).abs() < 1e-6);
        assert!((s88 - 10.0).abs() < 1e-6);
        assert!((s94 - 10.0).abs() < 1e-6);

        // Below 82% tapers smoothly down
        let s75 = retention_sweet_spot_points(75.0);
        let s60 = retention_sweet_spot_points(60.0);
        let s40 = retention_sweet_spot_points(40.0);
        assert!(s75 < 10.0 && s75 > s60 && s60 > s40 && s40 == 0.0);

        // Above 94% tapers gently (never harshly penalized)
        let s99 = retention_sweet_spot_points(99.0);
        let s100 = retention_sweet_spot_points(100.0);
        assert!(s99 < 10.0 && s99 > s100 && s100 >= 7.0);

        // Full 20pt pillar check for consistent user in sweet spot
        let ideal = RwkvUserSummary {
            has_data: true,
            source: "sango2anki".into(),
            reviews_7d: 140,
            review_days_7d: 7,
            retention_pct: 89.0,
            mean_r: 0.89,
            tracked_words: 200,
            updated_at_ms: 1,
        };
        let (tot, cons, sw) = compute_consistency_retention_score(&ideal);
        assert!((tot - 20.0).abs() < 1e-6);
        assert!((cons - 10.0).abs() < 1e-6);
        assert!((sw - 10.0).abs() < 1e-6);

        // Empty user with no Anki data gets clean 0
        let empty = RwkvUserSummary::default();
        assert_eq!(compute_consistency_retention_score(&empty), (0.0, 0.0, 0.0));
    }

    #[test]
    fn test_per_user_isolation_and_atomic_persistence() {
        let root = temp_root("isolation");
        let now_ms = now_unix_ms();
        let today = fmt_ymd_from_days(days_from_ms(now_ms));
        let yest = fmt_ymd_from_days(days_from_ms(now_ms) - 1);

        // Empty account returns clean defaults
        let empty = load_user_summary(&root, "peer_ghost");
        assert!(!empty.has_data);
        assert_eq!(empty.tracked_words, 0);
        assert!(word_retrievability_map(&root, "peer_ghost").is_empty());

        // Sync Owner (`default`)
        let owner_payload = serde_json::json!({
            "source": "host-local",
            "now_ms": now_ms,
            "reviews_by_day": [[today, 45], [yest, 35]],
            "true_retention_pct": 90.5,
            "cards": [
                { "word": "食べる", "note_id": 101, "interval": 30, "reps": 8, "lapses": 0, "last_review_ms": now_ms - 5 * 86_400_000 },
                { "word": "走る", "note_id": 102, "interval": 10, "reps": 4, "lapses": 1, "last_review_ms": now_ms - 8 * 86_400_000 }
            ]
        });
        let owner_sum = sync_user_revlog(&root, "default", &owner_payload).unwrap();
        assert!(owner_sum.has_data);
        assert_eq!(owner_sum.reviews_7d, 80);
        assert_eq!(owner_sum.review_days_7d, 2);
        assert_eq!(owner_sum.tracked_words, 2);
        assert!((owner_sum.retention_pct - 90.5).abs() < 0.1);

        // Sync Remote Peer (`u-alice`)
        let peer_payload = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms,
            "reviews_by_day": [[today, 12]],
            "cards": [
                { "word": "猫", "note_id": 501, "interval": 21, "reps": 5, "lapses": 0, "last_review_ms": now_ms - 2 * 86_400_000 }
            ]
        });
        let peer_sum = sync_user_revlog(&root, "u-alice", &peer_payload).unwrap();
        assert!(peer_sum.has_data);
        assert_eq!(peer_sum.source, "sango2anki");
        assert_eq!(peer_sum.reviews_7d, 12);
        assert_eq!(peer_sum.review_days_7d, 1);
        assert_eq!(peer_sum.tracked_words, 1);

        // Strict per-account isolation
        let owner_map = word_retrievability_map(&root, "default");
        let peer_map = word_retrievability_map(&root, "u-alice");
        assert!(owner_map.contains_key("食べる"));
        assert!(!owner_map.contains_key("猫"));
        assert!(peer_map.contains_key("猫"));
        assert!(!peer_map.contains_key("食べる"));
        assert!(*owner_map.get("食べる").unwrap() > *owner_map.get("走る").unwrap());

        // Files persisted atomically at profile/rwkv_stats_<acct_id>.json
        assert!(root.join("profile").join("rwkv_stats_default.json").exists());
        assert!(root.join("profile").join("rwkv_stats_u-alice.json").exists());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_sync_refuses_to_overwrite_corrupt_store_and_recovers_from_bak() {
        let root = temp_root("corrupt_fail_closed");
        let prof_dir = root.join("profile");
        std::fs::create_dir_all(&prof_dir).unwrap();
        let corrupt_path = stats_file_path(&root, "u_corrupt");
        std::fs::write(&corrupt_path, "{corrupt_rwkv_json").unwrap();

        let now_ms = now_unix_ms();
        let payload = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms,
            "cards": [
                { "word": "奇跡", "note_id": 1, "interval": 10, "reps": 3, "lapses": 0, "last_review_ms": now_ms }
            ]
        });
        let err = sync_user_revlog(&root, "u_corrupt", &payload);
        assert!(err.is_err(), "sync_user_revlog must fail closed on corrupt disk store");
        assert_eq!(
            std::fs::read_to_string(&corrupt_path).unwrap(),
            "{corrupt_rwkv_json",
            "corrupt primary file must remain untouched"
        );

        // Now test valid .bak recovery: two valid syncs create .bak, then corrupt primary
        let p1 = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms,
            "cards": [
                { "word": "約束", "note_id": 10, "interval": 15, "reps": 4, "lapses": 0, "last_review_ms": now_ms }
            ]
        });
        sync_user_revlog(&root, "u_bak", &p1).unwrap();
        let p2 = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms + 1000,
            "cards": [
                { "word": "記憶", "note_id": 11, "interval": 12, "reps": 3, "lapses": 0, "last_review_ms": now_ms + 1000 }
            ]
        });
        sync_user_revlog(&root, "u_bak", &p2).unwrap();
        let bak_path = crate::vocab::backup_path_for(&stats_file_path(&root, "u_bak"));
        assert!(bak_path.exists(), "save_json_with_backup must maintain .bak");

        // Corrupt primary; next sync must recover from .bak and preserve "約束"
        std::fs::write(stats_file_path(&root, "u_bak"), "{{truncated").unwrap();
        let p3 = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms + 2000,
            "cards": [
                { "word": "挑戦", "note_id": 12, "interval": 8, "reps": 2, "lapses": 0, "last_review_ms": now_ms + 2000 }
            ]
        });
        let sum = sync_user_revlog(&root, "u_bak", &p3).unwrap();
        assert!(sum.tracked_words >= 2);
        let map = word_retrievability_map(&root, "u_bak");
        assert!(map.contains_key("約束"), "must recover prior word from .bak");
        assert!(map.contains_key("挑戦"), "must persist newly synced word");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_concurrent_sync_user_revlog_no_lost_updates() {
        let root = temp_root("concurrent_sync");
        let now_ms = now_unix_ms();
        let r1 = root.clone();
        let r2 = root.clone();

        let t1 = std::thread::spawn(move || {
            for i in 0..15u32 {
                let payload = serde_json::json!({
                    "source": "anki-a",
                    "now_ms": now_ms + u64::from(i),
                    "cards": [{
                        "word": format!("単語A{}", i),
                        "note_id": i as i64,
                        "interval": 10,
                        "reps": 2,
                        "lapses": 0,
                        "last_review_ms": now_ms + u64::from(i)
                    }]
                });
                sync_user_revlog(&r1, "shared_user", &payload).unwrap();
            }
        });

        let t2 = std::thread::spawn(move || {
            for i in 0..15u32 {
                let payload = serde_json::json!({
                    "source": "anki-b",
                    "now_ms": now_ms + u64::from(i),
                    "cards": [{
                        "word": format!("単語B{}", i),
                        "note_id": 100 + i as i64,
                        "interval": 12,
                        "reps": 3,
                        "lapses": 0,
                        "last_review_ms": now_ms + u64::from(i)
                    }]
                });
                sync_user_revlog(&r2, "shared_user", &payload).unwrap();
            }
        });

        t1.join().unwrap();
        t2.join().unwrap();

        let map = word_retrievability_map(&root, "shared_user");
        for i in 0..15u32 {
            assert!(map.contains_key(&format!("単語A{}", i)), "lost 単語A{}", i);
            assert!(map.contains_key(&format!("単語B{}", i)), "lost 単語B{}", i);
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn test_stale_anki_snapshot_does_not_overwrite_newer_card() {
        let root = temp_root("stale_snapshot");
        let now_ms = now_unix_ms();
        let day_ms: u64 = 86_400_000;
        let fresh_ts = now_ms - day_ms;
        let stale_ts = fresh_ts - 10 * day_ms;

        // 1. Sync fresh card: 冒険 at 30-day interval, 5 reps, 0 lapses, recent review
        let fresh = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms,
            "cards": [{
                "word": "冒険",
                "note_id": 42,
                "interval": 30,
                "reps": 5,
                "lapses": 0,
                "last_review_ms": fresh_ts
            }]
        });
        sync_user_revlog(&root, "audit", &fresh).unwrap();
        let r_before = word_retrievability_map(&root, "audit")["冒険"];
        assert!(r_before > 0.90, "fresh 30d card should have high R, got {}", r_before);

        // 2. Sync stale snapshot: 1-day interval, SAME 5 reps, 2 lapses, 10 days older -> MUST be rejected!
        let stale = serde_json::json!({
            "source": "sango2anki",
            "now_ms": stale_ts,
            "cards": [{
                "word": "冒険",
                "note_id": 42,
                "interval": 1,
                "reps": 5,
                "lapses": 2,
                "last_review_ms": stale_ts
            }]
        });
        sync_user_revlog(&root, "audit", &stale).unwrap();
        let r_after_stale = word_retrievability_map(&root, "audit")["冒険"];
        assert!(
            (r_after_stale - r_before).abs() < 1e-3,
            "stale snapshot must NOT drop retrievability: before={}, after={}",
            r_before,
            r_after_stale
        );
        let stored = load_store(&root, "audit");
        assert!(Arc::ptr_eq(&stored, &load_store(&root, "audit")));
        let card = stored.cards.get("冒険").expect("冒険 stored");
        assert_eq!(card.interval_days, 30.0);
        assert_eq!(card.reps, 5);
        assert_eq!(card.lapses, 0);
        assert_eq!(card.last_review_ms, fresh_ts);

        // 3. Equal-timestamp regression (lower interval, same reps/lapses) -> MUST be rejected!
        let eq_regress = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms,
            "cards": [{
                "word": "冒険",
                "note_id": 42,
                "interval": 1,
                "reps": 5,
                "lapses": 0,
                "last_review_ms": fresh_ts
            }]
        });
        sync_user_revlog(&root, "audit", &eq_regress).unwrap();
        let card_eq = load_store(&root, "audit").cards["冒険"].clone();
        assert_eq!(card_eq.interval_days, 30.0, "equal-timestamp weaker card must not overwrite");

        // 4. Legitimate NEWER lapse (higher last_review_ms) -> MUST apply!
        let newer_lapse_ts = now_ms;
        let newer_lapse = serde_json::json!({
            "source": "sango2anki",
            "now_ms": newer_lapse_ts,
            "cards": [{
                "word": "冒険",
                "note_id": 42,
                "interval": 1,
                "reps": 6,
                "lapses": 1,
                "last_review_ms": newer_lapse_ts
            }]
        });
        sync_user_revlog(&root, "audit", &newer_lapse).unwrap();
        let card_lapsed = load_store(&root, "audit").cards["冒険"].clone();
        assert_eq!(card_lapsed.interval_days, 1.0, "newer real lapse must apply");
        assert_eq!(card_lapsed.reps, 6);
        assert_eq!(card_lapsed.lapses, 1);
        assert_eq!(card_lapsed.last_review_ms, newer_lapse_ts);

        // 5. Missing/zero timestamp handling:
        //    - untimestamped snapshot must NOT overwrite a timestamped card
        let zero_ts = serde_json::json!({
            "source": "legacy",
            "now_ms": now_ms,
            "cards": [{
                "word": "冒険",
                "note_id": 42,
                "interval": 90,
                "reps": 20,
                "lapses": 0,
                "last_review_ms": 0
            }]
        });
        sync_user_revlog(&root, "audit", &zero_ts).unwrap();
        let card_after_zero = load_store(&root, "audit").cards["冒険"].clone();
        assert_eq!(card_after_zero.last_review_ms, newer_lapse_ts);
        assert_eq!(card_after_zero.reps, 6);

        //    - among two untimestamped cards, strictly advancing reps/interval wins, then timestamped wins
        let z1 = serde_json::json!({
            "source": "legacy",
            "now_ms": now_ms,
            "cards": [{ "word": "旅路", "interval": 10, "reps": 3, "lapses": 0, "last_review_ms": 0 }]
        });
        sync_user_revlog(&root, "audit", &z1).unwrap();
        let z_weaker = serde_json::json!({
            "source": "legacy",
            "now_ms": now_ms,
            "cards": [{ "word": "旅路", "interval": 1, "reps": 3, "lapses": 1, "last_review_ms": 0 }]
        });
        sync_user_revlog(&root, "audit", &z_weaker).unwrap();
        assert_eq!(load_store(&root, "audit").cards["旅路"].interval_days, 10.0);

        let z_timestamped = serde_json::json!({
            "source": "sango2anki",
            "now_ms": now_ms,
            "cards": [{ "word": "旅路", "interval": 14, "reps": 4, "lapses": 0, "last_review_ms": fresh_ts }]
        });
        sync_user_revlog(&root, "audit", &z_timestamped).unwrap();
        assert_eq!(load_store(&root, "audit").cards["旅路"].last_review_ms, fresh_ts);

        let _ = std::fs::remove_dir_all(&root);
    }
}
