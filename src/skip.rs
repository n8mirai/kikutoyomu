use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SkipRange {
    pub start: f64,
    pub end: f64,
    #[serde(default)]
    pub source: String, // "chapters" | "acoustic"
    #[serde(default)]
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EpisodeSkip {
    #[serde(default)]
    pub intro: Option<SkipRange>,
    #[serde(default)]
    pub outro: Option<SkipRange>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SeriesSkipStore {
    #[serde(default)]
    pub version: u32,
    #[serde(default)]
    pub scanned_at: String,
    #[serde(default)]
    pub episodes: BTreeMap<String, EpisodeSkip>,
}

pub fn skip_file_path(series_dir: &Path) -> PathBuf {
    series_dir.join(".skip_segments.json")
}

pub fn load_series_skip(series_dir: &Path) -> Option<SeriesSkipStore> {
    let p = skip_file_path(series_dir);
    let raw = fs::read_to_string(p).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn save_series_skip(series_dir: &Path, store: &SeriesSkipStore) {
    let _ = fs::create_dir_all(series_dir);
    let p = skip_file_path(series_dir);
    if let Ok(json) = serde_json::to_string_pretty(store) {
        let tmp = p.with_extension("json.tmp");
        if fs::write(&tmp, &json).is_ok() {
            let _ = fs::rename(&tmp, &p);
        } else {
            let _ = fs::write(&p, &json);
        }
    }
}

/// One episode input for skip detection: `(episode_id, season, duration_secs, local_or_https_source)`.
#[derive(Debug, Clone)]
pub struct SkipEpisodeInput {
    pub episode_id: String,
    pub season: u32,
    pub duration_secs: f64,
    pub media_input: String,
}

/// Fast-path: check embedded MKV/MP4 chapters via `ffprobe` for explicit OP / Opening / ED / Ending markers.
fn probe_embedded_chapters(media_input: &str, duration_secs: f64) -> Option<EpisodeSkip> {
    let out = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_chapters",
            "-of",
            "json",
            media_input,
        ])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let chs = val.get("chapters")?.as_array()?;
    if chs.is_empty() {
        return None;
    }
    let mut intro: Option<SkipRange> = None;
    let mut outro: Option<SkipRange> = None;
    for ch in chs {
        let st = ch
            .get("start_time")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<f64>().ok())
            .unwrap_or(0.0);
        let en = ch
            .get("end_time")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<f64>().ok())
            .unwrap_or(0.0);
        let dur = en - st;
        if !(50.0..=135.0).contains(&dur) {
            continue;
        }
        let title = ch
            .get("tags")
            .and_then(|t| t.get("title"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_lowercase();
        let is_op = title == "op"
            || title.starts_with("op ")
            || title.contains("opening")
            || title.contains("intro")
            || title.contains("オープニング");
        let is_ed = title == "ed"
            || title.starts_with("ed ")
            || title.contains("ending")
            || title.contains("outro")
            || title.contains("credits")
            || title.contains("エンディング");
        if is_op && st <= 480.0 && intro.is_none() {
            intro = Some(SkipRange {
                start: (st * 10.0).round() / 10.0,
                end: (en * 10.0).round() / 10.0,
                source: "chapters".into(),
                confidence: 0.99,
            });
        } else if is_ed && (duration_secs <= 0.0 || st >= duration_secs * 0.6) && outro.is_none() {
            outro = Some(SkipRange {
                start: (st * 10.0).round() / 10.0,
                end: (en * 10.0).round() / 10.0,
                source: "chapters".into(),
                confidence: 0.99,
            });
        }
    }
    if intro.is_some() || outro.is_some() {
        Some(EpisodeSkip { intro, outro })
    } else {
        None
    }
}

/// 4-band log-energy acoustic fingerprint at 0.5-second frames (2 Hz), Z-normalized per band.
/// Band 0: 0–250 Hz (bass/kick), Band 1: 250–600 Hz (rhythm), Band 2: 600–1200 Hz (vocals/melody), Band 3: 1200–2000 Hz (highs).
fn extract_acoustic_fingerprint(media_input: &str, start_sec: f64, length_sec: f64) -> Option<Vec<[f32; 4]>> {
    if length_sec < 40.0 {
        return None;
    }
    let ss = format!("{:.2}", start_sec.max(0.0));
    let dur = format!("{:.2}", length_sec);
    let out = Command::new("ffmpeg")
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-ss",
            &ss,
            "-t",
            &dur,
            "-i",
            media_input,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "4000",
            "-f",
            "s16le",
            "-",
        ])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() || out.stdout.len() < 4000 * 2 * 30 {
        return None;
    }

    // Decode mono 4000 Hz s16le samples
    let samples: Vec<f32> = out
        .stdout
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect();

    // 0.5s frame = 2000 samples @ 4000 Hz. Compute 4-band Goertzel/filterbank energy per frame.
    const FRAME_LEN: usize = 2000; // 0.5s
    const SR: f32 = 4000.0;
    // Representative center frequencies for 4 perceptually distinct music bands
    const BAND_FREQS: [[f32; 3]; 4] = [
        [80.0, 140.0, 210.0],
        [310.0, 420.0, 540.0],
        [700.0, 900.0, 1120.0],
        [1350.0, 1600.0, 1850.0],
    ];
    let coeffs: [[f32; 3]; 4] = BAND_FREQS.map(|arr| {
        arr.map(|f| 2.0 * (2.0 * std::f32::consts::PI * f / SR).cos())
    });

    let n_frames = samples.len() / FRAME_LEN;
    if n_frames < 60 {
        return None;
    }

    let mut frames: Vec<[f32; 4]> = Vec::with_capacity(n_frames);
    for fi in 0..n_frames {
        let slice = &samples[fi * FRAME_LEN..(fi + 1) * FRAME_LEN];
        // Stride by 2 (1000 taps per 0.5s window -> super fast!)
        let mut band_e = [0.0f32; 4];
        for b in 0..4 {
            let mut sum_p = 0.0f32;
            for k in 0..3 {
                let c = coeffs[b][k];
                let mut s1 = 0.0f32;
                let mut s2 = 0.0f32;
                for &x in slice.iter().step_by(2) {
                    let s0 = x + c * s1 - s2;
                    s2 = s1;
                    s1 = s0;
                }
                let p = (s1 * s1 + s2 * s2 - c * s1 * s2).max(0.0);
                sum_p += p;
            }
            band_e[b] = (sum_p + 1e-4).ln();
        }
        frames.push(band_e);
    }

    // Z-normalize each band across the window so loudness / encoding differences cancel out
    for b in 0..4 {
        let mean = frames.iter().map(|f| f[b]).sum::<f32>() / (frames.len() as f32);
        let var = frames.iter().map(|f| (f[b] - mean).powi(2)).sum::<f32>() / (frames.len() as f32);
        let std = var.sqrt().max(0.15);
        for f in &mut frames {
            f[b] = (f[b] - mean) / std;
        }
    }
    // L2-normalize each 4-vector so dot product = cosine similarity in [-1, 1]
    for f in &mut frames {
        let norm = (f[0] * f[0] + f[1] * f[1] + f[2] * f[2] + f[3] * f[3]).sqrt();
        if norm > 1e-4 {
            for x in f.iter_mut() {
                *x /= norm;
            }
        }
    }

    Some(frames)
}

/// Finds the strongest shared contiguous musical segment (55s..125s) between two 0.5s-frame fingerprints.
/// Returns `(start_idx_a, start_idx_b, len_frames, mean_similarity)`.
fn best_shared_run(a: &[[f32; 4]], b: &[[f32; 4]]) -> Option<(usize, usize, usize, f32)> {
    const MIN_FRAMES: usize = 110; // 55 seconds
    const MAX_FRAMES: usize = 250; // 125 seconds
    const THRESH: f32 = 0.58;
    const MAX_GAP: usize = 8; // allow up to 4s momentary dialogue over music

    if a.len() < MIN_FRAMES || b.len() < MIN_FRAMES {
        return None;
    }
    let mut best: Option<(usize, usize, usize, f32)> = None;
    let mut best_score: f32 = 0.0;

    let min_lag = -(a.len() as isize - MIN_FRAMES as isize);
    let max_lag = b.len() as isize - MIN_FRAMES as isize;

    for lag in min_lag..=max_lag {
        let start_a = if lag < 0 { (-lag) as usize } else { 0 };
        let start_b = if lag > 0 { lag as usize } else { 0 };
        let overlap = (a.len() - start_a).min(b.len() - start_b);
        if overlap < MIN_FRAMES {
            continue;
        }

        // Compute raw dot-product similarity curve along this lag
        let mut sims: Vec<f32> = Vec::with_capacity(overlap);
        for k in 0..overlap {
            let va = a[start_a + k];
            let vb = b[start_b + k];
            sims.push(va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2] + va[3] * vb[3]);
        }

        // 5-frame (2.5s) moving average to smooth transient dialogue
        let mut run_start: Option<usize> = None;
        let mut gap = 0usize;
        let mut run_end = 0usize;

        for k in 0..overlap {
            let lo = k.saturating_sub(2);
            let hi = (k + 2).min(overlap - 1);
            let mut sm = 0.0f32;
            for j in lo..=hi {
                sm += sims[j];
            }
            sm /= (hi - lo + 1) as f32;

            if sm >= THRESH {
                if run_start.is_none() {
                    run_start = Some(k);
                }
                run_end = k + 1;
                gap = 0;
            } else if run_start.is_some() {
                gap += 1;
                if gap > MAX_GAP {
                    let rs = run_start.unwrap();
                    let len = run_end.saturating_sub(rs);
                    if (MIN_FRAMES..=MAX_FRAMES).contains(&len) {
                        let mean = sims[rs..run_end].iter().sum::<f32>() / (len as f32);
                        let score = mean * (len as f32).sqrt();
                        if mean >= 0.62 && score > best_score {
                            best_score = score;
                            best = Some((start_a + rs, start_b + rs, len, mean));
                        }
                    }
                    run_start = None;
                    gap = 0;
                }
            }
        }
        if let Some(rs) = run_start {
            let len = run_end.saturating_sub(rs);
            if (MIN_FRAMES..=MAX_FRAMES).contains(&len) {
                let mean = sims[rs..run_end].iter().sum::<f32>() / (len as f32);
                let score = mean * (len as f32).sqrt();
                if mean >= 0.62 && score > best_score {
                    best_score = score;
                    best = Some((start_a + rs, start_b + rs, len, mean));
                }
            }
        }
    }
    best
}

/// Matches a canonical OP/ED template slice against another episode's fingerprint window.
fn match_template(template: &[[f32; 4]], target: &[[f32; 4]]) -> Option<(usize, f32)> {
    let tlen = template.len();
    if tlen < 80 || target.len() < tlen {
        return None;
    }
    let mut best_pos = 0usize;
    let mut best_sim = 0.0f32;
    for pos in 0..=(target.len() - tlen) {
        let mut s = 0.0f32;
        for k in 0..tlen {
            let a = template[k];
            let b = target[pos + k];
            s += a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
        }
        let mean = s / (tlen as f32);
        if mean > best_sim {
            best_sim = mean;
            best_pos = pos;
        }
    }
    if best_sim >= 0.60 {
        Some((best_pos, best_sim))
    } else {
        None
    }
}

/// Detects intro (OP) and outro (ED) timestamps across all episodes of a series.
/// 1) Fast-checks embedded MKV/MP4 chapters first.
/// 2) For episodes missing explicit chapters, runs acoustic cross-episode waveform fingerprinting!
pub fn detect_series_skips(episodes: &[SkipEpisodeInput]) -> SeriesSkipStore {
    let mut result_map: BTreeMap<String, EpisodeSkip> = BTreeMap::new();
    if episodes.is_empty() {
        return SeriesSkipStore {
            version: 1,
            scanned_at: crate::timeutil::now_utc_rfc3339(),
            episodes: result_map,
        };
    }

    // Group episodes by season so S1 and S2 don't fight over different OP/ED songs!
    let mut by_season: BTreeMap<u32, Vec<&SkipEpisodeInput>> = BTreeMap::new();
    for ep in episodes {
        by_season.entry(ep.season).or_default().push(ep);
    }

    for (_season, eps) in by_season {
        // Step 1: Fast embedded chapter check
        let mut need_intro_acoustic: Vec<&SkipEpisodeInput> = Vec::new();
        let mut need_outro_acoustic: Vec<&SkipEpisodeInput> = Vec::new();

        for ep in &eps {
            if let Some(ch_skip) = probe_embedded_chapters(&ep.media_input, ep.duration_secs) {
                let need_i = ch_skip.intro.is_none();
                let need_o = ch_skip.outro.is_none();
                result_map.insert(ep.episode_id.clone(), ch_skip);
                if need_i {
                    need_intro_acoustic.push(ep);
                }
                if need_o {
                    need_outro_acoustic.push(ep);
                }
            } else {
                need_intro_acoustic.push(ep);
                need_outro_acoustic.push(ep);
            }
        }

        // Step 2: Acoustic Intro detection (first 7.5 min = 450s)
        if need_intro_acoustic.len() >= 2 {
            let mut fps: Vec<(String, Vec<[f32; 4]>)> = Vec::new();
            for ep in &need_intro_acoustic {
                let win = if ep.duration_secs > 120.0 {
                    ep.duration_secs.min(450.0)
                } else {
                    450.0
                };
                if let Some(fp) = extract_acoustic_fingerprint(&ep.media_input, 0.0, win) {
                    fps.push((ep.episode_id.clone(), fp));
                }
            }
            if fps.len() >= 2 {
                // Find consensus OP template across up to 5 sampled episodes
                let sample_n = fps.len().min(5);
                let mut best_tmpl: Option<(Vec<[f32; 4]>, f32)> = None;
                for i in 0..sample_n {
                    for j in (i + 1)..sample_n {
                        if let Some((sa, _sb, len, sim)) = best_shared_run(&fps[i].1, &fps[j].1) {
                            let score = sim * (len as f32).sqrt();
                            if best_tmpl.as_ref().map_or(true, |b| score > b.1) {
                                best_tmpl = Some((fps[i].1[sa..sa + len].to_vec(), score));
                            }
                        }
                    }
                }
                if let Some((tmpl, _)) = best_tmpl {
                    let dur_sec = (tmpl.len() as f64) * 0.5;
                    for (eid, fp) in &fps {
                        if let Some((pos, sim)) = match_template(&tmpl, fp) {
                            let st = (pos as f64) * 0.5;
                            let en = st + dur_sec;
                            let entry = result_map.entry(eid.clone()).or_default();
                            if entry.intro.is_none() {
                                entry.intro = Some(SkipRange {
                                    start: (st * 10.0).round() / 10.0,
                                    end: (en * 10.0).round() / 10.0,
                                    source: "acoustic".into(),
                                    confidence: (sim * 100.0).round() / 100.0,
                                });
                            }
                        }
                    }
                }
            }
        }

        // Step 3: Acoustic Outro detection (last 5.5 min = 330s)
        let outro_candidates: Vec<&SkipEpisodeInput> = need_outro_acoustic
            .into_iter()
            .filter(|e| e.duration_secs >= 600.0)
            .collect();
        if outro_candidates.len() >= 2 {
            let mut fps: Vec<(String, f64, Vec<[f32; 4]>)> = Vec::new();
            for ep in &outro_candidates {
                let win_start = (ep.duration_secs - 330.0).max(0.0);
                let win_len = ep.duration_secs - win_start;
                if let Some(fp) = extract_acoustic_fingerprint(&ep.media_input, win_start, win_len) {
                    fps.push((ep.episode_id.clone(), win_start, fp));
                }
            }
            if fps.len() >= 2 {
                let sample_n = fps.len().min(5);
                let mut best_tmpl: Option<(Vec<[f32; 4]>, f32)> = None;
                for i in 0..sample_n {
                    for j in (i + 1)..sample_n {
                        if let Some((sa, _sb, len, sim)) = best_shared_run(&fps[i].2, &fps[j].2) {
                            let score = sim * (len as f32).sqrt();
                            if best_tmpl.as_ref().map_or(true, |b| score > b.1) {
                                best_tmpl = Some((fps[i].2[sa..sa + len].to_vec(), score));
                            }
                        }
                    }
                }
                if let Some((tmpl, _)) = best_tmpl {
                    let dur_sec = (tmpl.len() as f64) * 0.5;
                    for (eid, win_start, fp) in &fps {
                        if let Some((pos, sim)) = match_template(&tmpl, fp) {
                            let st = win_start + (pos as f64) * 0.5;
                            let en = st + dur_sec;
                            let entry = result_map.entry(eid.clone()).or_default();
                            if entry.outro.is_none() {
                                entry.outro = Some(SkipRange {
                                    start: (st * 10.0).round() / 10.0,
                                    end: (en * 10.0).round() / 10.0,
                                    source: "acoustic".into(),
                                    confidence: (sim * 100.0).round() / 100.0,
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    SeriesSkipStore {
        version: 1,
        scanned_at: crate::timeutil::now_utc_rfc3339(),
        episodes: result_map,
    }
}
