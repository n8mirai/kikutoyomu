#[path = "src/digest.rs"]
mod digest;

use flate2::{write::GzEncoder, Compression};
use std::{env, fs, io::Write, path::PathBuf};

// Compress once at build time. Hash the uncompressed bytes so a compressor
// upgrade alone doesn't invalidate an unchanged browser cache entry.
fn bundle(name: &str, extension: &str, data: &[u8]) -> String {
    assert!(!data.is_empty(), "missing UI bundle {name}");
    let hash: String = digest::sha256(data).iter().map(|b| format!("{b:02x}")).collect();
    println!("cargo:rustc-env=SANGO_{name}_HASH={hash}");
    let file = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join(format!("{name}.gz"));
    let mut gzip = GzEncoder::new(fs::File::create(file).unwrap(), Compression::best());
    gzip.write_all(data).unwrap();
    gzip.finish().unwrap();
    format!("/ui/{}-{hash}.{extension}", name.to_ascii_lowercase())
}

fn main() {
    let dir = PathBuf::from("src/ui");
    println!("cargo:rerun-if-changed=src/digest.rs");
    println!("cargo:rerun-if-changed=src/ui/manifest.txt");
    let manifest = fs::read_to_string(dir.join("manifest.txt")).expect("read UI manifest");
    let mut html = String::new();
    let mut css = String::new();
    let mut js = String::new();
    let mut arena = String::from("'use strict';\n");
    for rel in manifest.lines().map(str::trim).filter(|p| !p.is_empty() && !p.starts_with('#')) {
        let path = dir.join(rel);
        println!("cargo:rerun-if-changed={}", path.display());
        let content = fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("Failed to read {}: {e}", path.display()));
        match rel {
            "js/engines/arena3d.js" => arena.push_str(&content),
            p if p.ends_with(".js") => js.push_str(&content),
            p if p.ends_with(".css") => css.push_str(&content),
            p if p.ends_with(".html") => html.push_str(&content),
            _ => panic!("Unsupported UI partial {rel}"),
        }
    }
    assert!(arena.contains("function loadArenaData("), "missing Arena entry point");
    let style = bundle("STYLE", "css", css.as_bytes());
    let app = bundle("APP", "js", js.as_bytes());
    let arena = bundle("ARENA", "js", arena.as_bytes());

    // In dev the same markers surround the inline manifest content. Only
    // replace the empty slots, leaving the early font bootstrap untouched.
    let html = html.replace("\r\n", "\n");
    let styles = "<style>\n</style>";
    let scripts = "<script>\n</script>";
    assert_eq!(html.matches(styles).count(), 1, "expected one CSS slot");
    assert_eq!(html.matches(scripts).count(), 1, "expected one JS slot");
    let html = html.replace(styles, &format!(
        r#"<link rel="stylesheet" href="{style}">
<link rel="preload" as="script" href="{app}">"#
    )).replace(scripts, &format!(
        r#"<script src="{app}" data-arena-src="{arena}"></script>"#
    ));
    bundle("SHELL", "html", html.as_bytes());

    println!("cargo:rerun-if-changed=assets/vendor/three.module.min.js");
    bundle("THREE", "js", &fs::read("assets/vendor/three.module.min.js").unwrap());
}
