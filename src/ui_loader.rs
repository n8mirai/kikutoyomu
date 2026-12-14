use std::env;
use std::fs;
use std::path::{Path, PathBuf};

use crate::auth;

use std::io::Read;
use std::sync::OnceLock;

/// Only compressed bytes live in the executable. Identity responses share
/// one lazy, thread-safe decode, even under concurrent requests.
pub struct UiAsset {
    pub path: &'static str,
    pub content_type: &'static str,
    pub etag: &'static str,
    gzip: &'static [u8],
    raw: OnceLock<Vec<u8>>,
}

impl UiAsset {
    pub fn bytes(&self, gzip: bool) -> &[u8] {
        if gzip {
            return self.gzip;
        }
        self.raw.get_or_init(|| {
            let mut data = Vec::new();
            flate2::read::GzDecoder::new(self.gzip)
                .read_to_end(&mut data)
                .expect("invalid embedded UI asset");
            data
        })
    }
}

macro_rules! asset {
    ($name:literal, $path:expr, $mime:literal) => {
        UiAsset {
            path: $path,
            content_type: concat!($mime, "; charset=utf-8"),
            etag: concat!("W/\"sango-", env!(concat!("SANGO_", $name, "_HASH")), "\""),
            gzip: include_bytes!(concat!(env!("OUT_DIR"), "/", $name, ".gz")),
            raw: OnceLock::new(),
        }
    };
}

pub static SHELL: UiAsset = asset!("SHELL", "/", "text/html");
pub static THREE: UiAsset = asset!("THREE", "/vendor/three.module.min.js", "application/javascript");
pub static BUNDLES: [UiAsset; 3] = [
    asset!("STYLE", concat!("/ui/style-", env!("SANGO_STYLE_HASH"), ".css"), "text/css"),
    asset!("APP", concat!("/ui/app-", env!("SANGO_APP_HASH"), ".js"), "application/javascript"),
    asset!("ARENA", concat!("/ui/arena-", env!("SANGO_ARENA_HASH"), ".js"), "application/javascript"),
];

/// Returns true when `SANGO_DEV_UI=1` (or `true`/`yes`/`on`) is set, enabling instant
/// hot-assembly of `src/ui/*` straight from disk on every SPA page request (~3ms, zero Cargo rebuild).
pub fn is_dev_ui_enabled() -> bool {
    match env::var("SANGO_DEV_UI") {
        Ok(v) => matches!(
            v.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        ),
        Err(_) => false,
    }
}

/// Resolves the on-disk `src/ui` directory for `SANGO_DEV_UI=1` hot-reloading.
pub fn dev_ui_dir() -> PathBuf {
    if let Ok(explicit) = env::var("SANGO_UI_DIR") {
        let p = PathBuf::from(explicit);
        if p.join("manifest.txt").exists() {
            return p;
        }
    }
    if let Ok(cwd) = env::current_dir() {
        let cand = cwd.join("src").join("ui");
        if cand.join("manifest.txt").exists() {
            return cand;
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("ui")
}

/// Assembles all modular UI partials listed in `ui_dir/manifest.txt` into one HTML document.
pub fn assemble_ui_from_dir(ui_dir: &Path) -> Result<String, String> {
    let manifest_path = ui_dir.join("manifest.txt");
    let manifest = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("read {}: {}", manifest_path.display(), e))?;
    let mut out = String::with_capacity(2 * 1024 * 1024);
    for raw_line in manifest.lines() {
        let rel = raw_line.trim();
        if rel.is_empty() || rel.starts_with('#') {
            continue;
        }
        let part_path = ui_dir.join(rel);
        let content = fs::read_to_string(&part_path)
            .map_err(|e| format!("read {}: {}", part_path.display(), e))?;
        out.push_str(&content);
    }
    Ok(out)
}

/// Hot-loads and assembles `src/ui/*` from disk with a fresh SHA-256 ETag.
pub fn load_dev_ui_bytes() -> Result<(Vec<u8>, String), String> {
    let html = assemble_ui_from_dir(&dev_ui_dir())?;
    let raw = html.into_bytes();
    let digest = auth::sha256(&raw);
    let etag = format!(
        "W/\"sango-dev-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}\"",
        digest[0], digest[1], digest[2], digest[3], digest[4], digest[5], digest[6], digest[7]
    );
    Ok((raw, etag))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_matches_dev_manifest_and_fingerprints() {
        let inline = assemble_ui_from_dir(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/ui")).unwrap();
        let shell = std::str::from_utf8(SHELL.bytes(false)).unwrap();
        assert!(shell.starts_with("<!doctype html>"));
        assert!(shell.contains("id=\"yt-stage-sub-btn\""));
        assert!(shell.contains("id=\"yt-stage-ch-pill\""));
        assert!(shell.contains("data-arena-src="));
        assert!(!shell.contains("function getActivePopWord()"));
        for asset in BUNDLES.iter().chain([&SHELL, &THREE]) {
            let raw = asset.bytes(false);
            let hash: String = auth::sha256(raw).iter().map(|b| format!("{b:02x}")).collect();
            assert!(asset.etag.contains(&hash));
            assert!(asset.bytes(true).len() < raw.len());
        }
        for asset in &BUNDLES {
            assert!(shell.contains(asset.path));
            let code = std::str::from_utf8(asset.bytes(false)).unwrap();
            assert!(code.starts_with("'use strict';") || asset.path.ends_with(".css"));
        }
        let [style, app, arena] = &BUNDLES;
        let css = std::str::from_utf8(style.bytes(false)).unwrap();
        let js = std::str::from_utf8(app.bytes(false)).unwrap();
        let engine = std::str::from_utf8(arena.bytes(false)).unwrap().strip_prefix("'use strict';\n").unwrap();
        assert!(inline.contains(css));
        assert!(inline.contains(engine));
        assert!(inline.replacen(engine, "", 1).contains(js));
        assert!(js.contains("function getActivePopWord()"));
        assert!(!js.contains("function loadArenaData("));
        let (dev_bytes, etag) = load_dev_ui_bytes().unwrap();
        assert!(etag.starts_with("W/\"sango-dev-"));
        assert_eq!(dev_bytes, inline.as_bytes());
    }

    fn collect_files_by_ext(dir: &Path, ext: &str, out: &mut Vec<PathBuf>) {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_dir() {
                    collect_files_by_ext(&p, ext, out);
                } else if p.extension().and_then(|s| s.to_str()) == Some(ext) {
                    out.push(p);
                }
            }
        }
    }

    #[test]
    fn test_no_inline_script_close_tag_in_js_partials() {
        let js_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("src")
            .join("ui")
            .join("js");
        let mut js_files = Vec::new();
        collect_files_by_ext(&js_dir, "js", &mut js_files);
        assert!(!js_files.is_empty(), "Expected JS partials under src/ui/js");
        for p in js_files {
            let src = fs::read_to_string(&p).expect("read js partial");
            let lower = src.to_ascii_lowercase();
            assert!(
                !lower.contains("</script"),
                "Forbidden literal `</script` found in {} (breaks inline HTML <script> block!)",
                p.display()
            );
        }
    }

    #[test]
    fn test_all_ui_css_and_js_files_registered_in_manifest() {
        let ui_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("src")
            .join("ui");
        let manifest = fs::read_to_string(ui_dir.join("manifest.txt")).expect("read manifest.txt");
        let listed: std::collections::HashSet<&str> = manifest
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .collect();
        for (sub, ext) in [("css", "css"), ("js", "js")] {
            let mut found = Vec::new();
            collect_files_by_ext(&ui_dir.join(sub), ext, &mut found);
            for p in found {
                let rel = p
                    .strip_prefix(&ui_dir)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/");
                assert!(
                    listed.contains(rel.as_str()),
                    "UI file {} exists on disk but is missing from src/ui/manifest.txt!",
                    rel
                );
            }
        }
    }

    #[test]
    fn test_body_html_has_no_duplicate_ids() {
        let body_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("src")
            .join("ui")
            .join("body.html");
        let html = fs::read_to_string(&body_path).expect("read body.html");
        let mut seen = std::collections::HashMap::<String, usize>::new();
        let mut dupes = Vec::new();
        for (line_idx, line) in html.lines().enumerate() {
            let mut rest = line;
            while let Some(pos) = rest.find("id=\"") {
                // Ensure preceded by whitespace or '<' (not data-id=" or aria-id=")
                let ok_prefix = pos == 0
                    || matches!(rest.as_bytes()[pos - 1], b' ' | b'\t' | b'\n' | b'\r');
                let after = &rest[pos + 4..];
                if ok_prefix {
                    if let Some(end) = after.find('"') {
                        let id = &after[..end];
                        if !id.is_empty() {
                            if let Some(prev_line) = seen.insert(id.to_string(), line_idx + 1) {
                                dupes.push(format!("#{} (lines {} & {})", id, prev_line, line_idx + 1));
                            }
                        }
                    }
                }
                rest = after;
            }
        }
        assert!(
            dupes.is_empty(),
            "Duplicate HTML id attributes in src/ui/body.html: {}",
            dupes.join(", ")
        );
    }
}
