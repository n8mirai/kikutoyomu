//! Pure-Rust MDict (`.mdx` v2.0) & Yomitan (`.zip`) Dictionary Importer + Multi-Dictionary Engine.
//!
//! Compiles standard unencrypted MDict v2.0 files (Sankoku 8, Meikyo 3, Shinmeikai 8,
//! Digital Daijisen, Super Daijirin 4, Reikai Gakushuu 9, etc.) and Yomitan `.zip` term banks
//! (`index.json` + `term_bank_*.json`) into compact, reading-keyed `.sdict.tsv` indices under
//! `data/dictionaries/` for sub-second startup and <0.05ms lookups.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use flate2::read::ZlibDecoder;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::dict::{LocalMonoDict, MonoDictGroup};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DictManifestEntry {
    pub id: String,
    pub short_name: String,
    pub full_name: String,
    pub format: String, // "mdx" | "yomitan_zip"
    pub priority: i32,
    pub enabled: bool,
    pub entry_count: usize,
    pub tsv_file: String,
    #[serde(default)]
    pub source_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DictManifest {
    pub version: u32,
    pub dictionaries: Vec<DictManifestEntry>,
}

pub struct LoadedMonoDict {
    pub meta: DictManifestEntry,
    by_word_reading: HashMap<(String, String), Vec<String>>,
    by_word: HashMap<String, (String, Vec<String>)>,
}

pub struct MultiMonoDict {
    pub dicts: Vec<LoadedMonoDict>,
    pub fallback: Option<LocalMonoDict>,
    pub dicts_dir: PathBuf,
}

fn katakana_to_hira(s: &str) -> String {
    s.chars()
        .map(|c| {
            let u = c as u32;
            if (0x30A1..=0x30F6).contains(&u) {
                char::from_u32(u - 0x60).unwrap_or(c)
            } else {
                c
            }
        })
        .collect()
}

fn clean_reading_str(raw: &str) -> String {
    let stripped = strip_html_tags(raw);
    let decoded = decode_html_entities(&stripped);
    let mut out = String::with_capacity(decoded.len());
    for c in decoded.chars() {
        // Keep hiragana, katakana, and long vowel mark `ー`; strip accent markers/dots/hyphens/spaces/digits
        if ('\u{3041}'..='\u{3096}').contains(&c) || c == 'ー' {
            out.push(c);
        } else if ('\u{30A1}'..='\u{30F6}').contains(&c) {
            let u = c as u32;
            out.push(char::from_u32(u - 0x60).unwrap_or(c));
        }
    }
    out
}

fn decode_html_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some(rel_semi) = s[i..].find(';') {
                if rel_semi <= 12 {
                    let ent = &s[i + 1..i + rel_semi];
                    let decoded = match ent {
                        "amp" => Some('&'),
                        "lt" => Some('<'),
                        "gt" => Some('>'),
                        "quot" => Some('"'),
                        "apos" => Some('\''),
                        "nbsp" => Some(' '),
                        _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                            u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32)
                        }
                        _ if ent.starts_with('#') => {
                            ent[1..].parse::<u32>().ok().and_then(char::from_u32)
                        }
                        _ => None,
                    };
                    if let Some(ch) = decoded {
                        out.push(ch);
                        i += rel_semi + 1;
                        continue;
                    }
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn strip_html_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        if ch == '<' {
            in_tag = true;
        } else if ch == '>' {
            in_tag = false;
        } else if !in_tag {
            out.push(ch);
        }
    }
    out
}

fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_ws = true;
    for ch in s.chars() {
        if ch.is_whitespace() || ch == '\u{00A0}' || ch == '\u{3000}' {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(ch);
            prev_ws = false;
        }
    }
    out.trim().to_string()
}

/// Removes balanced `<tag ...>...</tag>` subtrees (case-insensitive tag name) from HTML.
fn remove_tag_subtrees(html: &str, tag_name: &str) -> String {
    let open_pat = format!("<{}", tag_name);
    let close_pat = format!("</{}", tag_name);
    if !html.contains(&open_pat) {
        return html.to_string();
    }
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    let len = html.len();
    while i < len {
        if html[i..].starts_with(&open_pat) {
            let after = &html[i + open_pat.len()..];
            let next_ch = after.chars().next();
            if matches!(next_ch, Some(' ' | '>' | '/' | '\t' | '\n' | '\r')) {
                if let Some(gt) = html[i..].find('>') {
                    let is_self_closing = html[i..i + gt].ends_with('/');
                    let mut cursor = i + gt + 1;
                    if !is_self_closing {
                        let mut depth = 1usize;
                        while cursor < len && depth > 0 {
                            if html[cursor..].starts_with(&open_pat) {
                                let nc = html[cursor + open_pat.len()..].chars().next();
                                if matches!(nc, Some(' ' | '>' | '/' | '\t' | '\n' | '\r')) {
                                    if let Some(g2) = html[cursor..].find('>') {
                                        if !html[cursor..cursor + g2].ends_with('/') {
                                            depth += 1;
                                        }
                                        cursor += g2 + 1;
                                        continue;
                                    }
                                }
                            } else if html[cursor..].starts_with(&close_pat) {
                                if let Some(g2) = html[cursor..].find('>') {
                                    depth -= 1;
                                    cursor += g2 + 1;
                                    continue;
                                }
                            }
                            let ch = html[cursor..].chars().next().unwrap();
                            cursor += ch.len_utf8();
                        }
                    }
                    i = cursor;
                    continue;
                }
            }
        }
        let ch = html[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Extracts inner HTML of all balanced elements matching `<tag_name ... attr_substr ...>...</tag_name>`.
fn extract_balanced_elements(html: &str, tag_name: &str, attr_substr: &str, skip_attr_substr: &str) -> Vec<String> {
    let open_pat = format!("<{}", tag_name);
    let close_pat = format!("</{}", tag_name);
    let mut results = Vec::new();
    let mut i = 0;
    let len = html.len();
    while i < len {
        let Some(rel) = html[i..].find(&open_pat) else { break };
        let start = i + rel;
        let after_name = start + open_pat.len();
        let next_ch = html[after_name..].chars().next();
        if !matches!(next_ch, Some(' ' | '>' | '/' | '\t' | '\n' | '\r')) {
            i = after_name;
            continue;
        }
        let Some(gt_rel) = html[start..].find('>') else { break };
        let open_tag = &html[start..start + gt_rel + 1];
        let body_start = start + gt_rel + 1;
        if open_tag.ends_with("/>") {
            i = body_start;
            continue;
        }
        let matches_attr = attr_substr.is_empty() || open_tag.contains(attr_substr);
        let skipped = !skip_attr_substr.is_empty() && open_tag.contains(skip_attr_substr);
        if !matches_attr || skipped {
            i = body_start;
            continue;
        }
        // Balance nested tags of the same `tag_name`
        let mut depth = 1usize;
        let mut cursor = body_start;
        while cursor < len && depth > 0 {
            if html[cursor..].starts_with(&open_pat) {
                let nc = html[cursor + open_pat.len()..].chars().next();
                if matches!(nc, Some(' ' | '>' | '/' | '\t' | '\n' | '\r')) {
                    if let Some(g2) = html[cursor..].find('>') {
                        if !html[cursor..cursor + g2].ends_with('/') {
                            depth += 1;
                        }
                        cursor += g2 + 1;
                        continue;
                    }
                }
            } else if html[cursor..].starts_with(&close_pat) {
                if let Some(g2) = html[cursor..].find('>') {
                    depth -= 1;
                    if depth == 0 {
                        results.push(html[body_start..cursor].to_string());
                        cursor += g2 + 1;
                        break;
                    }
                    cursor += g2 + 1;
                    continue;
                }
            }
            let ch = html[cursor..].chars().next().unwrap();
            cursor += ch.len_utf8();
        }
        i = cursor;
    }
    results
}

fn strip_leading_editorial_tags(s: &str) -> &str {
    let mut cur = s.trim();
    for _ in 0..3 {
        // Strip leading Daijisen classical form marker like `文わかりにく・し` or `文かた・し`
        if let Some(after_bun) = cur.strip_prefix('文') {
            let mut idx = 0usize;
            let mut saw_dot = false;
            let mut kana_count = 0usize;
            for (bpos, ch) in after_bun.char_indices() {
                if ('\u{3041}'..='\u{3096}').contains(&ch) || ch == 'ー' {
                    kana_count += 1;
                    idx = bpos + ch.len_utf8();
                } else if ch == '・' {
                    saw_dot = true;
                    idx = bpos + ch.len_utf8();
                } else {
                    break;
                }
            }
            if saw_dot && kana_count >= 2 && idx < after_bun.len() {
                let rest = after_bun[idx..].trim();
                if rest.chars().count() >= 4 {
                    cur = rest;
                    continue;
                }
            }
        }
        // Strip leading `《...》` etymology / grammar preamble when real definition prose follows it
        if cur.starts_with('《') {
            if let Some(end_rel) = cur.find('》') {
                let rest = cur[end_rel + '》'.len_utf8()..].trim();
                if rest.chars().count() >= 4 {
                    cur = rest;
                    continue;
                }
            }
        }
        break;
    }
    cur
}

fn clean_sense_text(raw_html: &str) -> Option<String> {
    let mut h = raw_html.to_string();
    for drop_tag in &["rt", "ExG", "example", "hinshi", "HinshiSahen", "POS", "Header", "MAccentAudioG"] {
        h = remove_tag_subtrees(&h, drop_tag);
    }
    // Strip Sankoku/Shinmeikai/Daijirin inline example/note/ruby spans if nested inside 語釈
    if h.contains("data-name=\"用例")
        || h.contains("data-name=\"補説")
        || h.contains("data-name=\"言換M\"")
        || h.contains("data-name=\"ルビ")
    {
        h = strip_data_name_spans(&h, &["用例", "用例G", "補説G", "言換M", "ルビG", "ルビ"]);
    }
    let plain = strip_html_tags(&h);
    let dec = decode_html_entities(&plain);
    let base = collapse_ws(&dec)
        .trim_start_matches(|c: char| matches!(c, '△' | '▲' | '▽' | '▼' | '・' | '：' | ':' | ' '))
        .trim()
        .to_string();
    // Skip pure bracket-only etymology/grammar preambles (e.g. `《「分け」と同語源》`, `《動詞の連用形に付いて複合語を作る》`)
    if base.starts_with('《') && base.ends_with('》') && base.matches('《').count() == 1 {
        return None;
    }
    let cleaned = strip_leading_editorial_tags(&base)
        .trim_start_matches(|c: char| matches!(c, '△' | '▲' | '▽' | '▼' | '・' | '：' | ':' | ' '))
        .trim()
        .to_string();
    if cleaned.chars().count() < 3 {
        return None;
    }
    // Skip pure cross-reference stubs like `→...` or `⇒...`
    if (cleaned.starts_with('→') || cleaned.starts_with('⇒') || cleaned.starts_with('⇨')) && cleaned.chars().count() < 24 {
        return None;
    }
    Some(cleaned)
}

fn strip_data_name_spans(html: &str, names: &[&str]) -> String {
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    let len = html.len();
    while i < len {
        if html[i..].starts_with("<span") {
            if let Some(gt) = html[i..].find('>') {
                let open = &html[i..i + gt + 1];
                let drop = names.iter().any(|nm| {
                    open.contains(&format!("data-name=\"{}\"", nm))
                });
                if drop {
                    let mut depth = 1usize;
                    let mut cur = i + gt + 1;
                    while cur < len && depth > 0 {
                        if html[cur..].starts_with("<span") {
                            if let Some(g2) = html[cur..].find('>') {
                                if !html[cur..cur + g2].ends_with('/') {
                                    depth += 1;
                                }
                                cur += g2 + 1;
                                continue;
                            }
                        } else if html[cur..].starts_with("</span") {
                            if let Some(g2) = html[cur..].find('>') {
                                depth -= 1;
                                cur += g2 + 1;
                                continue;
                            }
                        }
                        let ch = html[cur..].chars().next().unwrap();
                        cur += ch.len_utf8();
                    }
                    i = cur;
                    continue;
                }
            }
        }
        let ch = html[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Extracts `(reading_hira, clean_senses)` from a single Japanese MDX HTML record.
/// Supports Sankoku 8, Shinmeikai 8, Daijirin 4, Meikyo 3, Digital Daijisen, Reikai 9, and generic MDX.
fn extract_mdx_reading_and_senses(html: &str) -> (String, Vec<String>) {
    // 1. Extract clean reading from publisher headword markup
    let reading_raw = extract_balanced_elements(html, "span", "data-name=\"見出仮名\"", "")
        .into_iter()
        .next()
        .or_else(|| extract_balanced_elements(html, "headword", "class=\"カナ\"", "").into_iter().next())
        .or_else(|| extract_balanced_elements(html, "headword", "class=\"見出\"", "").into_iter().next())
        .or_else(|| extract_balanced_elements(html, "headword", "class=\"kana", "").into_iter().next())
        .unwrap_or_default();
    let reading_clean = if reading_raw.is_empty() {
        String::new()
    } else {
        // Strip accent tags inside 見出仮名 before extracting kana
        let no_acc = strip_data_name_spans(&reading_raw, &["アクセント", "平板", "アクセントG"]);
        clean_reading_str(&no_acc)
    };

    // 2. Extract semantic definition senses
    let mut raw_senses = extract_balanced_elements(html, "span", "data-name=\"語釈\"", "");
    if raw_senses.is_empty() {
        raw_senses = extract_balanced_elements(html, "meaning", "", "class=\"C\"");
    }
    if raw_senses.is_empty() {
        raw_senses = extract_balanced_elements(html, "div", "class=\"meaning\"", "");
    }

    let mut senses: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for rs in raw_senses {
        if let Some(s) = clean_sense_text(&rs) {
            if seen.insert(s.clone()) {
                senses.push(s);
                if senses.len() >= 6 {
                    break;
                }
            }
        }
    }

    // Generic fallback for unknown MDX schemas
    if senses.is_empty() {
        let mut h = html.to_string();
        for drop_tag in &["head", "style", "script", "Header", "header", "rt", "example", "ExG"] {
            h = remove_tag_subtrees(&h, drop_tag);
        }
        if let Some(s) = clean_sense_text(&h) {
            let trimmed: String = s.chars().take(240).collect();
            if trimmed.chars().count() >= 4 {
                senses.push(trimmed);
            }
        }
    }

    (reading_clean, senses)
}

fn read_u32_be(r: &mut impl Read) -> Result<u32, String> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b).map_err(|e| format!("MDX read u32 failed: {}", e))?;
    Ok(u32::from_be_bytes(b))
}

fn read_u64_be(r: &mut impl Read) -> Result<u64, String> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b).map_err(|e| format!("MDX read u64 failed: {}", e))?;
    Ok(u64::from_be_bytes(b))
}

fn decompress_mdx_block(raw: &[u8]) -> Result<Vec<u8>, String> {
    if raw.len() < 8 {
        return Err("MDX block too short".into());
    }
    let comp_type = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]);
    let payload = &raw[8..];
    match comp_type {
        0 => Ok(payload.to_vec()),
        2 => {
            let mut dec = ZlibDecoder::new(payload);
            let mut out = Vec::with_capacity(payload.len() * 3);
            dec.read_to_end(&mut out)
                .map_err(|e| format!("MDX zlib decompress failed: {}", e))?;
            Ok(out)
        }
        other => Err(format!("Unsupported MDX compression type: {}", other)),
    }
}

/// Pure-Rust streaming MDict v2.0 compiler: parses an `.mdx` file directly into a compact
/// reading-keyed `.sdict.tsv` file (`word\treading\tsense1 ｜ sense2 ...`) and returns entry count.
pub fn compile_mdx_to_sdict_tsv(mdx_path: &Path, out_tsv: &Path) -> Result<usize, String> {
    let file = File::open(mdx_path).map_err(|e| format!("Cannot open MDX: {}", e))?;
    let mut r = BufReader::with_capacity(1 << 20, file);

    // 1. Header
    let hlen = read_u32_be(&mut r)? as usize;
    let mut hbuf = vec![0u8; hlen];
    r.read_exact(&mut hbuf).map_err(|e| format!("MDX header read failed: {}", e))?;
    let _adler = read_u32_be(&mut r)?;

    // Verify UTF-16LE header & unencrypted v2.0
    let u16s: Vec<u16> = hbuf
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .collect();
    let hdr_xml = String::from_utf16_lossy(&u16s);
    if hdr_xml.contains("Encrypted=\"2\"") || hdr_xml.contains("Encrypted=\"Yes\"") {
        return Err("Encrypted MDX files are not supported".into());
    }

    // 2. Key block header (v2.0: 5 x u64 BE + 4-byte adler32)
    let num_blocks = read_u64_be(&mut r)? as usize;
    let _num_entries = read_u64_be(&mut r)? as usize;
    let _kb_info_decomp_size = read_u64_be(&mut r)? as usize;
    let kb_info_size = read_u64_be(&mut r)? as usize;
    let kb_size = read_u64_be(&mut r)? as usize;
    let _kb_hdr_adler = read_u32_be(&mut r)?;

    let mut kb_info_raw = vec![0u8; kb_info_size];
    r.read_exact(&mut kb_info_raw).map_err(|e| format!("MDX kb_info read failed: {}", e))?;
    let kb_info = decompress_mdx_block(&kb_info_raw)?;

    let mut block_specs: Vec<(usize, usize)> = Vec::with_capacity(num_blocks);
    let mut pos = 0usize;
    for _ in 0..num_blocks {
        if pos + 10 > kb_info.len() {
            return Err("Truncated MDX key block info".into());
        }
        pos += 8; // b_entries
        let first_sz = u16::from_be_bytes([kb_info[pos], kb_info[pos + 1]]) as usize;
        pos += 2 + first_sz + 1;
        let last_sz = u16::from_be_bytes([kb_info[pos], kb_info[pos + 1]]) as usize;
        pos += 2 + last_sz + 1;
        let c_sz = u64::from_be_bytes(kb_info[pos..pos + 8].try_into().unwrap()) as usize;
        let d_sz = u64::from_be_bytes(kb_info[pos + 8..pos + 16].try_into().unwrap()) as usize;
        pos += 16;
        block_specs.push((c_sz, d_sz));
    }

    // 3. Parse all key blocks into `(rec_offset, key_text)`
    let mut kb_data = vec![0u8; kb_size];
    r.read_exact(&mut kb_data).map_err(|e| format!("MDX kb_data read failed: {}", e))?;

    let mut keys: Vec<(u64, String)> = Vec::with_capacity(120_000);
    let mut kpos = 0usize;
    for (c_sz, _) in block_specs {
        let dec = decompress_mdx_block(&kb_data[kpos..kpos + c_sz])?;
        kpos += c_sz;
        let mut p = 0usize;
        while p + 8 < dec.len() {
            let rec_off = u64::from_be_bytes(dec[p..p + 8].try_into().unwrap());
            p += 8;
            let Some(nul_rel) = dec[p..].iter().position(|&b| b == 0) else { break };
            let kt = String::from_utf8_lossy(&dec[p..p + nul_rel]).to_string();
            p += nul_rel + 1;
            keys.push((rec_off, kt));
        }
    }
    drop(kb_data);

    // 4. Record block header
    let num_rec_blocks = read_u64_be(&mut r)? as usize;
    let _num_rec_entries = read_u64_be(&mut r)? as usize;
    let _rec_info_size = read_u64_be(&mut r)? as usize;
    let _rec_data_size = read_u64_be(&mut r)? as usize;

    let mut rec_blocks: Vec<(usize, usize)> = Vec::with_capacity(num_rec_blocks);
    let mut total_decomp: u64 = 0;
    for _ in 0..num_rec_blocks {
        let rc = read_u64_be(&mut r)? as usize;
        let rd = read_u64_be(&mut r)? as usize;
        rec_blocks.push((rc, rd));
        total_decomp += rd as u64;
    }

    // Group key indices by their decompressed offset order (keys are sorted by offset in MDX v2.0!)
    // Stream through record blocks linearly so peak RAM stays minimal even on 90MB Daijisen!
    let mut key_order: Vec<usize> = (0..keys.len()).collect();
    key_order.sort_by_key(|&i| keys[i].0);

    // Compute exact end offset for each key
    let mut key_ends: Vec<u64> = vec![total_decomp; keys.len()];
    for w in 0..key_order.len() {
        let cur_i = key_order[w];
        let cur_off = keys[cur_i].0;
        // Find next strictly greater offset (multiple keys can share an offset)
        let mut end_off = total_decomp;
        for nxt in w + 1..key_order.len() {
            let no = keys[key_order[nxt]].0;
            if no > cur_off {
                end_off = no;
                break;
            }
        }
        key_ends[cur_i] = end_off;
    }

    // Store parsed non-link canonical records keyed by their MDX key string, plus alias links
    let mut canonical_records: HashMap<String, Vec<(String, Vec<String>)>> = HashMap::with_capacity(80_000);
    let mut links: Vec<(String, String)> = Vec::with_capacity(keys.len());

    let mut ko_cursor = 0usize;
    let mut decomp_base: u64 = 0;
    for (rc, rd) in rec_blocks {
        let mut raw_blk = vec![0u8; rc];
        r.read_exact(&mut raw_blk).map_err(|e| format!("MDX rec block read failed: {}", e))?;
        let block_end = decomp_base + (rd as u64);

        // Check if any key starts inside `[decomp_base, block_end)`
        if ko_cursor < key_order.len() && keys[key_order[ko_cursor]].0 < block_end {
            let dec = decompress_mdx_block(&raw_blk)?;
            while ko_cursor < key_order.len() && keys[key_order[ko_cursor]].0 < block_end {
                let ki = key_order[ko_cursor];
                ko_cursor += 1;
                let off = keys[ki].0;
                if off < decomp_base {
                    continue;
                }
                let local_start = (off - decomp_base) as usize;
                let local_end = ((key_ends[ki].min(block_end)) - decomp_base) as usize;
                if local_start >= dec.len() || local_end <= local_start {
                    continue;
                }
                let slice = &dec[local_start..local_end.min(dec.len())];
                let trimmed_slice = match slice.iter().position(|&b| b == 0) {
                    Some(nul) => &slice[..nul],
                    None => slice,
                };
                let rec_str = String::from_utf8_lossy(trimmed_slice).trim().to_string();
                let key_str = keys[ki].1.trim().to_string();
                if key_str.is_empty() || rec_str.is_empty() {
                    continue;
                }
                if let Some(target) = rec_str.strip_prefix("@@@LINK=") {
                    let tgt = target.trim().to_string();
                    if !tgt.is_empty() && tgt != key_str {
                        links.push((key_str, tgt));
                    }
                } else {
                    let (reading, senses) = extract_mdx_reading_and_senses(&rec_str);
                    if !senses.is_empty() {
                        canonical_records.entry(key_str).or_default().push((reading, senses));
                    }
                }
            }
        }
        decomp_base = block_end;
    }

    // Build final deduplicated `(word, reading) -> senses` map
    let mut final_map: HashMap<(String, String), Vec<String>> = HashMap::with_capacity(140_000);

    let mut insert_entry = |word: &str, reading: &str, senses: &[String]| {
        let w = word.trim();
        if w.is_empty()
            || w.starts_with('@')
            || w.chars().all(|c| c.is_ascii_digit() || c == '-' || c == '_')
            || w.contains('【')
            || w.len() > 96
        {
            return;
        }
        let r_hira = katakana_to_hira(reading.trim());
        let entry = final_map.entry((w.to_string(), r_hira)).or_default();
        for s in senses {
            if entry.len() >= 6 {
                break;
            }
            if !entry.contains(s) {
                entry.push(s.clone());
            }
        }
    };

    for (k, recs) in &canonical_records {
        for (rd, senses) in recs {
            insert_entry(k, rd, senses);
            if !rd.is_empty() && rd != k {
                insert_entry(rd, rd, senses);
            }
        }
    }

    // Resolve `@@@LINK=` chains
    let link_map: HashMap<&str, &str> = links.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    for (alias, target) in &links {
        let mut cur = target.as_str();
        for _ in 0..3 {
            if canonical_records.contains_key(cur) {
                break;
            }
            if let Some(&nxt) = link_map.get(cur) {
                cur = nxt;
            } else {
                break;
            }
        }
        if let Some(recs) = canonical_records.get(cur) {
            for (rd, senses) in recs {
                insert_entry(alias, rd, senses);
            }
        }
    }

    // Write compact `.sdict.tsv` atomically
    if let Some(parent) = out_tsv.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create dictionaries dir failed: {}", e))?;
    }
    let tmp = out_tsv.with_extension("tsv.tmp");
    let out_f = File::create(&tmp).map_err(|e| format!("Create sdict tmp failed: {}", e))?;
    let mut bw = BufWriter::with_capacity(1 << 20, out_f);

    let mut rows: Vec<((String, String), Vec<String>)> = final_map.into_iter().collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    let mut written = 0usize;
    for ((w, rd), senses) in rows {
        if senses.is_empty() {
            continue;
        }
        let joined = senses
            .iter()
            .map(|s| s.replace(['\t', '\n', '\r'], " "))
            .collect::<Vec<_>>()
            .join(" ｜ ");
        writeln!(bw, "{}\t{}\t{}", w, rd, joined).map_err(|e| format!("Write sdict failed: {}", e))?;
        written += 1;
    }
    bw.flush().map_err(|e| format!("Flush sdict failed: {}", e))?;
    drop(bw);
    fs::rename(&tmp, out_tsv).map_err(|e| format!("Rename sdict failed: {}", e))?;
    Ok(written)
}

/// Recursively flattens Yomitan v3 `structured-content` JSON glosses into clean plain text,
/// skipping `<rt>` ruby tags and `example` boxes.
fn flatten_yomitan_content(v: &Value, out: &mut String) {
    match v {
        Value::String(s) => out.push_str(s),
        Value::Array(arr) => {
            for item in arr {
                flatten_yomitan_content(item, out);
            }
        }
        Value::Object(map) => {
            if let Some(tag) = map.get("tag").and_then(|t| t.as_str()) {
                if matches!(tag, "rt" | "rp" | "img") {
                    return;
                }
            }
            if let Some(data) = map.get("data").and_then(|d| d.as_object()) {
                if let Some(ct) = data.get("content").and_then(|c| c.as_str()) {
                    if matches!(ct, "example-sentence" | "examples" | "attribution" | "notes") {
                        return;
                    }
                }
            }
            if let Some(content) = map.get("content") {
                flatten_yomitan_content(content, out);
                if matches!(
                    map.get("tag").and_then(|t| t.as_str()),
                    Some("li" | "div" | "p" | "br")
                ) {
                    if !out.ends_with('\n') && !out.is_empty() {
                        out.push('\n');
                    }
                }
            }
        }
        _ => {}
    }
}

/// Pure-Rust Yomitan `.zip` dictionary compiler (`index.json` + `term_bank_*.json`).
/// Returns `(title, entry_count)` after writing compact reading-keyed `.sdict.tsv`.
pub fn compile_yomitan_zip_to_sdict_tsv(zip_path: &Path, out_tsv: &Path) -> Result<(String, usize), String> {
    let file = File::open(zip_path).map_err(|e| format!("Cannot open Yomitan zip: {}", e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {}", e))?;

    let mut title = zip_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Yomitan Dict")
        .to_string();

    if let Ok(mut idx_f) = archive.by_name("index.json") {
        let mut raw = String::new();
        if idx_f.read_to_string(&mut raw).is_ok() {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if let Some(t) = v.get("title").and_then(|x| x.as_str()) {
                    if !t.trim().is_empty() {
                        title = t.trim().to_string();
                    }
                }
            }
        }
    }

    let mut bank_names: Vec<String> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(f) = archive.by_index(i) {
            let name = f.name().to_string();
            if name.starts_with("term_bank_") && name.ends_with(".json") {
                bank_names.push(name);
            }
        }
    }
    bank_names.sort();
    if bank_names.is_empty() {
        return Err("Zip file contains no Yomitan term_bank_*.json files".into());
    }

    let mut final_map: HashMap<(String, String), Vec<String>> = HashMap::with_capacity(60_000);

    for bname in bank_names {
        let mut f = archive.by_name(&bname).map_err(|e| format!("Read {} failed: {}", bname, e))?;
        let mut raw = String::new();
        f.read_to_string(&mut raw).map_err(|e| format!("Read {} text failed: {}", bname, e))?;
        let Ok(Value::Array(rows)) = serde_json::from_str::<Value>(&raw) else { continue };
        for row in rows {
            let Some(arr) = row.as_array() else { continue };
            if arr.len() < 6 {
                continue;
            }
            let term = arr[0].as_str().unwrap_or("").trim();
            if term.is_empty() {
                continue;
            }
            let reading = katakana_to_hira(arr[1].as_str().unwrap_or("").trim());
            let mut defs: Vec<String> = Vec::new();
            if let Some(gloss_arr) = arr[5].as_array() {
                for g in gloss_arr {
                    let mut buf = String::new();
                    flatten_yomitan_content(g, &mut buf);
                    for line in buf.lines() {
                        let cl = collapse_ws(line);
                        if cl.chars().count() >= 3 && !defs.contains(&cl) {
                            defs.push(cl);
                            if defs.len() >= 6 {
                                break;
                            }
                        }
                    }
                    if defs.len() >= 6 {
                        break;
                    }
                }
            }
            if !defs.is_empty() {
                let entry = final_map.entry((term.to_string(), reading)).or_default();
                for d in defs {
                    if entry.len() >= 6 {
                        break;
                    }
                    if !entry.contains(&d) {
                        entry.push(d);
                    }
                }
            }
        }
    }

    if let Some(parent) = out_tsv.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Create dictionaries dir failed: {}", e))?;
    }
    let tmp = out_tsv.with_extension("tsv.tmp");
    let out_f = File::create(&tmp).map_err(|e| format!("Create sdict tmp failed: {}", e))?;
    let mut bw = BufWriter::with_capacity(1 << 20, out_f);
    let mut rows: Vec<((String, String), Vec<String>)> = final_map.into_iter().collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    let mut written = 0usize;
    for ((w, rd), senses) in rows {
        if senses.is_empty() {
            continue;
        }
        let joined = senses
            .iter()
            .map(|s| s.replace(['\t', '\n', '\r'], " "))
            .collect::<Vec<_>>()
            .join(" ｜ ");
        writeln!(bw, "{}\t{}\t{}", w, rd, joined).map_err(|e| format!("Write sdict failed: {}", e))?;
        written += 1;
    }
    bw.flush().map_err(|e| format!("Flush sdict failed: {}", e))?;
    drop(bw);
    fs::rename(&tmp, out_tsv).map_err(|e| format!("Rename sdict failed: {}", e))?;
    Ok((title, written))
}

impl LoadedMonoDict {
    pub fn load_from_sdict_tsv(meta: DictManifestEntry, path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Open {} failed: {}", path.display(), e))?;
        let reader = BufReader::with_capacity(1 << 20, file);
        let mut by_word_reading: HashMap<(String, String), Vec<String>> = HashMap::with_capacity(60_000);
        let mut by_word: HashMap<String, (String, Vec<String>)> = HashMap::with_capacity(60_000);

        for line in reader.lines().map_while(Result::ok) {
            let mut parts = line.splitn(3, '\t');
            let Some(w) = parts.next() else { continue };
            let Some(rd) = parts.next() else { continue };
            let Some(defs_raw) = parts.next() else { continue };
            let w_trim = w.trim();
            if w_trim.is_empty() {
                continue;
            }
            let defs: Vec<String> = defs_raw
                .split(" ｜ ")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .take(6)
                .collect();
            if defs.is_empty() {
                continue;
            }
            let r_hira = katakana_to_hira(rd.trim());
            if !r_hira.is_empty() {
                by_word_reading.insert((w_trim.to_string(), r_hira.clone()), defs.clone());
            }
            by_word.entry(w_trim.to_string()).or_insert((r_hira, defs));
        }

        Ok(Self {
            meta,
            by_word_reading,
            by_word,
        })
    }

    pub fn lookup(&self, word: &str, reading: &str) -> Option<Vec<String>> {
        let w = word.trim();
        let r_hira = katakana_to_hira(reading.trim());

        // 1. Exact `(word, reading)` match — guaranteed zero homophone/reading collision!
        if !w.is_empty() && !r_hira.is_empty() {
            if let Some(defs) = self.by_word_reading.get(&(w.to_string(), r_hira.clone())) {
                return Some(defs.clone());
            }
        }
        // 2. Word-keyed lookup ONLY when reading doesn't conflict with entry's tagged reading
        if !w.is_empty() {
            if let Some((entry_r, defs)) = self.by_word.get(w) {
                let conflicts = !entry_r.is_empty() && !r_hira.is_empty() && entry_r != &r_hira;
                if !conflicts {
                    return Some(defs.clone());
                }
            }
        }
        // 3. Fallback to pure-reading lookup ONLY when `word` has NO kanji!
        //    (Never map kanji `難い (にくい)` onto bare kana `にくい`, which collides with homophone `憎い`!)
        let word_has_kanji = w.chars().any(|c| {
            ('\u{4E00}'..='\u{9FFF}').contains(&c) || ('\u{3400}'..='\u{4DBF}').contains(&c) || c == '々'
        });
        if !word_has_kanji && !r_hira.is_empty() && r_hira != w {
            if let Some(defs) = self.by_word_reading.get(&(r_hira.clone(), r_hira.clone())) {
                return Some(defs.clone());
            }
            if let Some((entry_r, defs)) = self.by_word.get(&r_hira) {
                if entry_r.is_empty() || entry_r == &r_hira {
                    return Some(defs.clone());
                }
            }
        }
        None
    }
}

fn known_kokugo_preset(filename: &str) -> Option<(&'static str, &'static str, &'static str, i32)> {
    if filename.contains("三省堂国語") {
        Some(("sankoku8", "三省堂8", "三省堂国語辞典 第八版", 10))
    } else if filename.contains("明鏡") {
        Some(("meikyo3", "明鏡3", "明鏡国語辞典 第三版", 20))
    } else if filename.contains("新明解") {
        Some(("smk8", "新明解8", "新明解国語辞典 第八版", 30))
    } else if filename.contains("デジタル大辞泉") || filename.contains("大辞泉") {
        Some(("daijisen", "大辞泉", "デジタル大辞泉", 40))
    } else if filename.contains("大辞林") {
        Some(("daijirin4", "大辞林4", "スーパー大辞林 第四版", 50))
    } else if filename.contains("例解学習国語") {
        Some(("reikai9", "例解9", "例解学習国語辞典 第九版", 60))
    } else {
        None
    }
}

pub fn slugify_dict_id(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if ch == '_' || ch == '-' || ch == ' ' {
            if !out.ends_with('_') && !out.is_empty() {
                out.push('_');
            }
        }
    }
    let out = out.trim_matches('_').to_string();
    if out.len() >= 3 {
        out
    } else {
        use std::collections::hash_map::DefaultHasher;
        use std::hash::{Hash, Hasher};
        let mut h = DefaultHasher::new();
        name.hash(&mut h);
        format!("dict_{:08x}", h.finish() as u32)
    }
}

impl MultiMonoDict {
    pub fn load_or_bootstrap(data_root: &Path, fallback: Option<LocalMonoDict>) -> Self {
        let dicts_dir = data_root.join("dictionaries");
        let _ = fs::create_dir_all(&dicts_dir);
        let manifest_path = dicts_dir.join("manifest.json");
        const CURRENT_MANIFEST_VERSION: u32 = 3;
        let mut manifest: DictManifest = fs::read_to_string(&manifest_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<DictManifest>(&raw).ok())
            .filter(|m| m.version >= CURRENT_MANIFEST_VERSION)
            .unwrap_or_else(|| DictManifest {
                version: CURRENT_MANIFEST_VERSION,
                dictionaries: Vec::new(),
            });

        // Auto-discover & compile any newly added curated MDX kokugo dicts from `data/dicts_mdx` or `data/dictionaries`
        let mut changed = false;
        let scan_roots = [dicts_dir.clone(), data_root.join("dicts_mdx")];
        let mut discovered_mdx: Vec<PathBuf> = Vec::new();
        let mut discovered_zip: Vec<PathBuf> = Vec::new();
        for sr in &scan_roots {
            collect_dict_files(sr, &mut discovered_mdx, &mut discovered_zip);
        }
        discovered_mdx.sort();
        discovered_zip.sort();

        for mdx_p in discovered_mdx {
            let fname = mdx_p.file_name().and_then(|s| s.to_str()).unwrap_or("");
            // Skip bilingual JE/EJ dictionaries (Jitendex, Longman) from monolingual kokugo pipeline unless directly dropped into data/dictionaries/
            let in_user_dir = mdx_p.parent().map_or(false, |p| p == dicts_dir);
            let preset = known_kokugo_preset(fname);
            if preset.is_none() && !in_user_dir {
                continue;
            }
            let (id, short_name, full_name, prio) = if let Some((id, sn, fnm, pr)) = preset {
                (id.to_string(), sn.to_string(), fnm.to_string(), pr)
            } else {
                let stem = mdx_p.file_stem().and_then(|s| s.to_str()).unwrap_or("dict");
                let sn: String = stem.chars().take(10).collect();
                (slugify_dict_id(stem), sn, stem.to_string(), 80)
            };
            if manifest.dictionaries.iter().any(|d| d.id == id && dicts_dir.join(&d.tsv_file).exists()) {
                continue;
            }
            let tsv_name = format!("{}.sdict.tsv", id);
            let tsv_path = dicts_dir.join(&tsv_name);
            match compile_mdx_to_sdict_tsv(&mdx_p, &tsv_path) {
                Ok(cnt) if cnt > 0 => {
                    manifest.dictionaries.retain(|d| d.id != id);
                    manifest.dictionaries.push(DictManifestEntry {
                        id,
                        short_name,
                        full_name,
                        format: "mdx".into(),
                        priority: prio,
                        enabled: true,
                        entry_count: cnt,
                        tsv_file: tsv_name,
                        source_file: fname.to_string(),
                    });
                    changed = true;
                }
                Ok(_) => {}
                Err(e) => eprintln!("[ext_dict] Failed compiling {}: {}", fname, e),
            }
        }

        for zip_p in discovered_zip {
            let in_user_dir = zip_p.parent().map_or(false, |p| p == dicts_dir);
            if !in_user_dir {
                continue;
            }
            let fname = zip_p.file_name().and_then(|s| s.to_str()).unwrap_or("");
            let stem = zip_p.file_stem().and_then(|s| s.to_str()).unwrap_or("yomitan");
            let id = slugify_dict_id(stem);
            if manifest.dictionaries.iter().any(|d| d.id == id && dicts_dir.join(&d.tsv_file).exists()) {
                continue;
            }
            let tsv_name = format!("{}.sdict.tsv", id);
            let tsv_path = dicts_dir.join(&tsv_name);
            match compile_yomitan_zip_to_sdict_tsv(&zip_p, &tsv_path) {
                Ok((title, cnt)) if cnt > 0 => {
                    let sn: String = title.chars().take(10).collect();
                    manifest.dictionaries.retain(|d| d.id != id);
                    manifest.dictionaries.push(DictManifestEntry {
                        id,
                        short_name: sn,
                        full_name: title,
                        format: "yomitan_zip".into(),
                        priority: 15, // User-imported Yomitan dictionaries take top priority!
                        enabled: true,
                        entry_count: cnt,
                        tsv_file: tsv_name,
                        source_file: fname.to_string(),
                    });
                    changed = true;
                }
                Ok(_) => {}
                Err(e) => eprintln!("[ext_dict] Failed compiling Yomitan zip {}: {}", fname, e),
            }
        }

        manifest.dictionaries.sort_by_key(|d| (d.priority, d.id.clone()));
        if changed {
            if let Ok(json) = serde_json::to_string_pretty(&manifest) {
                let _ = fs::write(&manifest_path, json);
            }
        }

        let mut loaded = Vec::new();
        for entry in manifest.dictionaries {
            let tsv_path = dicts_dir.join(&entry.tsv_file);
            if !tsv_path.exists() {
                continue;
            }
            match LoadedMonoDict::load_from_sdict_tsv(entry.clone(), &tsv_path) {
                Ok(d) => loaded.push(d),
                Err(e) => eprintln!("[ext_dict] Failed loading {}: {}", entry.id, e),
            }
        }

        Self {
            dicts: loaded,
            fallback,
            dicts_dir,
        }
    }

    pub fn save_manifest(&self) {
        let manifest = DictManifest {
            version: 1,
            dictionaries: self.dicts.iter().map(|d| d.meta.clone()).collect(),
        };
        if let Ok(json) = serde_json::to_string_pretty(&manifest) {
            let _ = fs::write(self.dicts_dir.join("manifest.json"), json);
        }
    }

    pub fn import_bytes(&mut self, filename: &str, bytes: &[u8]) -> Result<DictManifestEntry, String> {
        let lower = filename.to_ascii_lowercase();
        let is_zip = lower.ends_with(".zip");
        let is_mdx = lower.ends_with(".mdx");
        if !is_zip && !is_mdx {
            return Err("Only Yomitan .zip and MDict .mdx dictionaries are supported".into());
        }
        let _ = fs::create_dir_all(&self.dicts_dir);
        let safe_name: String = filename
            .chars()
            .map(|c| if c == '/' || c == '\\' || c == '\0' { '_' } else { c })
            .collect();
        let raw_path = self.dicts_dir.join(&safe_name);
        fs::write(&raw_path, bytes).map_err(|e| format!("Save uploaded dict failed: {}", e))?;

        let stem = Path::new(&safe_name).file_stem().and_then(|s| s.to_str()).unwrap_or("dict");
        let preset = known_kokugo_preset(&safe_name);
        let (id, mut short_name, mut full_name, prio) = if let Some((id, sn, fnm, pr)) = preset {
            (id.to_string(), sn.to_string(), fnm.to_string(), pr)
        } else {
            (slugify_dict_id(stem), stem.chars().take(10).collect(), stem.to_string(), 15)
        };
        let tsv_name = format!("{}.sdict.tsv", id);
        let tsv_path = self.dicts_dir.join(&tsv_name);

        let entry_count = if is_zip {
            let (title, cnt) = compile_yomitan_zip_to_sdict_tsv(&raw_path, &tsv_path)?;
            full_name = title.clone();
            short_name = title.chars().take(10).collect();
            cnt
        } else {
            compile_mdx_to_sdict_tsv(&raw_path, &tsv_path)?
        };
        if entry_count == 0 {
            let _ = fs::remove_file(&tsv_path);
            return Err("No valid dictionary entries found in file".into());
        }

        let meta = DictManifestEntry {
            id: id.clone(),
            short_name,
            full_name,
            format: if is_zip { "yomitan_zip".into() } else { "mdx".into() },
            priority: prio,
            enabled: true,
            entry_count,
            tsv_file: tsv_name,
            source_file: safe_name,
        };
        let loaded = LoadedMonoDict::load_from_sdict_tsv(meta.clone(), &tsv_path)?;
        self.dicts.retain(|d| d.meta.id != id);
        self.dicts.push(loaded);
        self.dicts.sort_by_key(|d| (d.meta.priority, d.meta.id.clone()));
        self.save_manifest();
        Ok(meta)
    }

    pub fn set_enabled(&mut self, id: &str, enabled: bool) -> bool {
        if let Some(d) = self.dicts.iter_mut().find(|d| d.meta.id == id) {
            d.meta.enabled = enabled;
            self.save_manifest();
            true
        } else {
            false
        }
    }

    pub fn delete_dict(&mut self, id: &str) -> bool {
        if let Some(pos) = self.dicts.iter().position(|d| d.meta.id == id) {
            let removed = self.dicts.remove(pos);
            let _ = fs::remove_file(self.dicts_dir.join(&removed.meta.tsv_file));
            if !removed.meta.source_file.is_empty() {
                let src = self.dicts_dir.join(&removed.meta.source_file);
                if src.exists() {
                    let _ = fs::remove_file(src);
                }
            }
            self.save_manifest();
            true
        } else {
            false
        }
    }

    pub fn list_meta(&self) -> Vec<DictManifestEntry> {
        self.dicts.iter().map(|d| d.meta.clone()).collect()
    }

    pub fn total_curated_entries(&self) -> usize {
        self.dicts.iter().filter(|d| d.meta.enabled).map(|d| d.meta.entry_count).sum()
    }

    /// Queries ALL enabled curated dictionaries (Sankoku 8, Meikyo 3, Shinmeikai 8, Daijisen,
    /// Daijirin 4, Reikai 9, plus any user Yomitan `.zip`/`.mdx` imports) with strict reading matching.
    /// Falls back to Wiktionary ONLY when zero curated dictionaries define `(word, reading)`.
    pub fn lookup_groups(&self, word: &str, reading: &str) -> Vec<MonoDictGroup> {
        let mut groups = Vec::new();
        for d in &self.dicts {
            if !d.meta.enabled {
                continue;
            }
            if let Some(defs) = d.lookup(word, reading) {
                if !defs.is_empty() {
                    groups.push(MonoDictGroup {
                        id: d.meta.id.clone(),
                        name: d.meta.short_name.clone(),
                        full_name: d.meta.full_name.clone(),
                        defs,
                        def_tokens: Vec::new(),
                        comp_pct: None,
                        ready: false,
                    });
                }
            }
        }
        if groups.is_empty() {
            if let Some(ref fb) = self.fallback {
                if let Some(defs) = fb.lookup(word, reading) {
                    if !defs.is_empty() {
                        groups.push(MonoDictGroup {
                            id: "wiktionary".into(),
                            name: "Wiktionary".into(),
                            full_name: "Wiktionary 国語辞典".into(),
                            defs,
                            def_tokens: Vec::new(),
                            comp_pct: None,
                            ready: false,
                        });
                    }
                }
            }
        }
        groups
    }

    /// Looks up across all enabled curated dictionaries using the entry's primary word, reading,
    /// and same-entry alternate kanji forms (`other_forms` / parser `lemma` for `uk` kana-first entries).
    /// - For kana-only `uk` headwords (e.g. `にくい` when text had `難っ`), tries kanji forms (`難い`)
    ///   first to avoid bare-kana homophone mixing (`憎い` vs `難い`).
    /// - For mixed kanji/kana headwords (e.g. `分かりにくい`), tries `word`, then kanji alternates
    ///   (`分かり難い`), then pure reading (`わかりにくい`) if no curated dictionary matched.
    pub fn lookup_groups_for_entry(
        &self,
        word: &str,
        reading: &str,
        alt_forms: &[String],
    ) -> Vec<MonoDictGroup> {
        let has_kanji = |s: &str| {
            s.chars().any(|c| {
                ('\u{4E00}'..='\u{9FFF}').contains(&c) || ('\u{3400}'..='\u{4DBF}').contains(&c) || c == '々'
            })
        };
        let mut candidates: Vec<&str> = Vec::new();
        let word_has_k = has_kanji(word);
        if !word_has_k {
            for a in alt_forms {
                if !a.is_empty() && has_kanji(a) && !candidates.contains(&a.as_str()) {
                    candidates.push(a.as_str());
                }
            }
            if !word.is_empty() && !candidates.contains(&word) {
                candidates.push(word);
            }
        } else {
            if !word.is_empty() {
                candidates.push(word);
            }
            for a in alt_forms {
                if !a.is_empty() && has_kanji(a) && !candidates.contains(&a.as_str()) {
                    candidates.push(a.as_str());
                }
            }
        }

        // First pass: check curated dicts across ordered candidate spellings, picking the best match per dictionary
        let mut groups: Vec<MonoDictGroup> = Vec::new();
        for d in &self.dicts {
            if !d.meta.enabled {
                continue;
            }
            let mut found: Option<Vec<String>> = None;
            for cand in &candidates {
                if let Some(defs) = d.lookup(cand, reading) {
                    if !defs.is_empty() {
                        found = Some(defs);
                        break;
                    }
                }
            }
            if let Some(defs) = found {
                groups.push(MonoDictGroup {
                    id: d.meta.id.clone(),
                    name: d.meta.short_name.clone(),
                    full_name: d.meta.full_name.clone(),
                    defs,
                    def_tokens: Vec::new(),
                    comp_pct: None,
                    ready: false,
                });
            }
        }
        // If NO curated dictionary matched any kanji spelling (e.g. an unusual mixed spelling like `分かりにくい`),
        // try pure reading (`わかりにくい`) across curated dicts ONLY if reading has >= 4 kana (low homophone risk).
        if groups.is_empty() && word_has_k && reading.chars().count() >= 4 {
            let r_hira = katakana_to_hira(reading);
            for d in &self.dicts {
                if !d.meta.enabled {
                    continue;
                }
                if let Some(defs) = d.lookup(&r_hira, &r_hira) {
                    if !defs.is_empty() {
                        groups.push(MonoDictGroup {
                            id: d.meta.id.clone(),
                            name: d.meta.short_name.clone(),
                            full_name: d.meta.full_name.clone(),
                            defs,
                            def_tokens: Vec::new(),
                            comp_pct: None,
                            ready: false,
                        });
                    }
                }
            }
        }
        if groups.is_empty() {
            if let Some(ref fb) = self.fallback {
                for cand in &candidates {
                    if let Some(defs) = fb.lookup(cand, reading) {
                        if !defs.is_empty() {
                            groups.push(MonoDictGroup {
                                id: "wiktionary".into(),
                                name: "Wiktionary".into(),
                                full_name: "Wiktionary 国語辞典".into(),
                                defs,
                                def_tokens: Vec::new(),
                                comp_pct: None,
                                ready: false,
                            });
                            break;
                        }
                    }
                }
            }
        }
        groups
    }

    /// Backwards-compatible single-list lookup returning the top curated dictionary's senses.
    pub fn lookup(&self, word: &str, reading: &str) -> Option<Vec<String>> {
        self.lookup_groups(word, reading).into_iter().next().map(|g| g.defs)
    }

    pub fn benchmark_definitions(&self, freq: Option<&crate::dict::FreqStore>, limit: usize) -> Vec<(String, String)> {
        // Sample directly from our top curated kokugo dictionary (e.g. Sankoku 8) so Monolingual Readiness %
        // reflects real Japanese dictionary prose rather than Wiktionary!
        if let Some(first_curated) = self.dicts.iter().find(|d| d.meta.enabled) {
            let mut scored: Vec<(u32, String, String)> = Vec::new();
            for (w, (_, defs)) in &first_curated.by_word {
                let wlen = w.chars().count();
                if !(2..=6).contains(&wlen) {
                    continue;
                }
                let Some(first) = defs.first() else { continue };
                let dlen = first.chars().count();
                if !(8..=95).contains(&dlen) {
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
            if !scored.is_empty() {
                let step = (scored.len() / limit.max(1)).max(1);
                return scored
                    .into_iter()
                    .step_by(step)
                    .take(limit)
                    .map(|(_, w, d)| (w, d))
                    .collect();
            }
        }
        if let Some(ref fb) = self.fallback {
            return fb.benchmark_definitions(freq, limit);
        }
        Vec::new()
    }

    pub fn entry_count(&self) -> usize {
        let curated = self.total_curated_entries();
        if curated > 0 {
            curated
        } else {
            self.fallback.as_ref().map(|f| f.entry_count()).unwrap_or(0)
        }
    }
}

fn collect_dict_files(dir: &Path, mdx_out: &mut Vec<PathBuf>, zip_out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            collect_dict_files(&p, mdx_out, zip_out);
        } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
            let low = ext.to_ascii_lowercase();
            if low == "mdx" {
                mdx_out.push(p);
            } else if low == "zip" {
                zip_out.push(p);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::write::SimpleFileOptions;

    #[test]
    fn yomitan_zip_structured_content_import_and_reading_isolation() {
        let tmp = std::env::temp_dir().join(format!("sango_yomi_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let zip_path = tmp.join("test_kokugo.zip");
        {
            let f = File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = SimpleFileOptions::default();
            zw.start_file("index.json", opts).unwrap();
            zw.write_all(r#"{"title":"テスト国語辞典","format":3,"revision":"1.0"}"#.as_bytes()).unwrap();
            zw.start_file("term_bank_1.json", opts).unwrap();
            zw.write_all(
                r#"[
                    ["難い","にくい","", "", 0, [{"type":"structured-content","content":["しづらい。困難である。",{"tag":"span","data":{"content":"example-sentence"},"content":"例文スキップ"}]}], 1, ""],
                    ["難い","かたい","", "", 0, ["容易にはできない。むずかしい。"], 2, ""],
                    ["説明","せつめい","", "", 0, ["事柄の内容や意味などを、よくわかるようにときあかすこと。"], 3, ""]
                ]"#.as_bytes(),
            )
            .unwrap();
            zw.finish().unwrap();
        }
        let out_tsv = tmp.join("test_kokugo.sdict.tsv");
        let (title, count) = compile_yomitan_zip_to_sdict_tsv(&zip_path, &out_tsv).unwrap();
        assert_eq!(title, "テスト国語辞典");
        assert!(count >= 3, "expected >=3 entries, got {}", count);

        let meta = DictManifestEntry {
            id: "test_kokugo".into(),
            short_name: "テスト国語".into(),
            full_name: title,
            format: "yomitan_zip".into(),
            priority: 1,
            enabled: true,
            entry_count: count,
            tsv_file: "test_kokugo.sdict.tsv".into(),
            source_file: "test_kokugo.zip".into(),
        };
        let loaded = LoadedMonoDict::load_from_sdict_tsv(meta, &out_tsv).unwrap();
        let nikui = loaded.lookup("難い", "にくい").expect("難い(にくい)");
        assert!(nikui[0].contains("しづらい"), "got {:?}", nikui);
        assert!(!nikui[0].contains("例文スキップ"), "example leaked: {:?}", nikui);
        let katai = loaded.lookup("難い", "かたい").expect("難い(かたい)");
        assert!(katai[0].contains("容易にはできない"), "got {:?}", katai);
        assert!(loaded.lookup("難い", "ぜんぜんちがう").is_none(), "reading conflict must be rejected");
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    #[ignore]
    fn verify_compiled_curated_mdx_dictionaries() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let data_dir = root.join("data");
        let fallback = LocalMonoDict::load_from_tsv(&data_dir.join("monolingual-ja.tsv")).ok();
        let t0 = std::time::Instant::now();
        let multi = MultiMonoDict::load_or_bootstrap(&data_dir, fallback);
        println!("\n=== CURATED KOKUGO ENGINE BOOTSTRAPPED IN {:.2}s ===", t0.elapsed().as_secs_f64());
        for m in multi.list_meta() {
            println!("  [{}] {} ({}) — {} entries [{}]", m.id, m.full_name, m.short_name, m.entry_count, m.format);
        }
        assert!(multi.dicts.len() >= 6, "expected 6 curated kokugo MDX dicts, got {}", multi.dicts.len());

        for (w, r) in [
            ("説明", "せつめい"),
            ("難い", "にくい"),
            ("難い", "かたい"),
            ("分かり難い", "わかりにくい"),
            ("感じる", "かんじる"),
            ("訳", "わけ"),
        ] {
            let groups = multi.lookup_groups(w, r);
            println!("\nLookup {} ({}) -> {} dict hits:", w, r, groups.len());
            for g in &groups {
                println!("  [{}] {}", g.name, g.defs.first().map(|s| s.as_str()).unwrap_or(""));
                for d in &g.defs {
                    assert!(!d.contains('<') && !d.contains('>'), "HTML leaked in {} for {}: {}", g.name, w, d);
                    assert!(!d.contains("sa-row godan"), "Kaikki stub leaked in {} for {}: {}", g.name, w, d);
                }
            }
            assert!(!groups.is_empty(), "expected hits for {} ({})", w, r);
            if w == "難い" && r == "にくい" {
                assert!(
                    !groups[0].defs[0].contains("復讐") && !groups[0].defs[0].contains("にくらしい"),
                    "Primary curated dict for 難い(にくい) should be 難い, got: {}",
                    groups[0].defs[0]
                );
                for g in &groups {
                    for d in &g.defs {
                        assert!(
                            !d.contains("硬度") && !d.contains("形を変えない"),
                            "Wrong reading 硬い(かたい) polluted 難い(にくい) in {}: {}",
                            g.name, d
                        );
                    }
                }
            }
            if w == "訳" && r == "わけ" {
                for g in &groups {
                    assert!(
                        !g.defs[0].starts_with('《'),
                        "Editorial etymology preamble leaked as sense #1 in {}: {}",
                        g.name, g.defs[0]
                    );
                }
            }
        }
    }
}
