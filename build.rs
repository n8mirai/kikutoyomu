use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let ui_dir = manifest_dir.join("src").join("ui");
    let manifest_path = ui_dir.join("manifest.txt");

    println!("cargo:rerun-if-changed={}", manifest_path.display());

    let manifest = fs::read_to_string(&manifest_path)
        .unwrap_or_else(|e| panic!("Failed to read {}: {}", manifest_path.display(), e));

    let mut assembled = String::with_capacity(2 * 1024 * 1024);
    for raw_line in manifest.lines() {
        let rel = raw_line.trim();
        if rel.is_empty() || rel.starts_with('#') {
            continue;
        }
        let part_path = ui_dir.join(rel);
        println!("cargo:rerun-if-changed={}", part_path.display());
        let content = fs::read_to_string(&part_path)
            .unwrap_or_else(|e| panic!("Failed to read UI partial {}: {}", part_path.display(), e));
        assembled.push_str(&content);
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let out_file = out_dir.join("ui.html");
    fs::write(&out_file, assembled.as_bytes())
        .unwrap_or_else(|e| panic!("Failed to write {}: {}", out_file.display(), e));
}
