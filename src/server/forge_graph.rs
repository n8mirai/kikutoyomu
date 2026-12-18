//! Real Rust-parsed static AST/source-graph analyzer for Sango Forge (`GET /api/forge/graph`).
//!
//! Zero external dependencies, zero hand-curated JSON lies:
//! - Walks real files under `src/` and `workers/`
//! - Extracts real Rust `mod` / `use crate::` / `use super::` module edges
//! - Extracts real HTTP `/api/...` route ownership in `src/server/*.rs`
//! - Extracts real JS `api('/api/...')` / `forgeApi('/api/...')` / `fetch('/api/...')` / `EventSource('/api/...')` callers
//! - Extracts real SQLite `CREATE TABLE` schemas and `data/*.json` storage links
//! - Extracts top public symbols (`pub fn`, `struct`, `function`), LOC, test count, and live `git status` dirty overlay.

use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
pub struct AstGraphNode {
    pub id: String,
    pub label: String,
    pub path: String,
    pub layer: u8,         // 0=Frontend, 1=Routes, 2=Core Rust, 3=Edge & Storage
    pub kind: String,      // "js" | "css" | "html" | "route" | "rust" | "worker" | "storage"
    pub group: String,     // directory/subfolder grouping
    pub loc: usize,
    pub tests: usize,
    pub routes: Vec<String>,
    pub symbols: Vec<String>,
    pub dirty: bool,
    pub added: usize,
    pub removed: usize,
    pub in_deg: usize,
    pub out_deg: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct AstGraphEdge {
    pub from: String,
    pub to: String,
    pub kind: String,      // "api" | "use" | "db"
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AstGraphPayload {
    pub ok: bool,
    pub generated_ms: u64,
    pub stats: AstGraphStats,
    pub nodes: Vec<AstGraphNode>,
    pub edges: Vec<AstGraphEdge>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AstGraphStats {
    pub total_files: usize,
    pub total_loc: usize,
    pub total_routes: usize,
    pub total_edges: usize,
    pub dirty_files: usize,
    pub api_edges: usize,
    pub rust_edges: usize,
    pub db_edges: usize,
}

fn walk_source_files(root: &Path, rel_dir: &str, depth: usize, out: &mut Vec<String>) {
    if depth > 5 {
        return;
    }
    let abs = root.join(rel_dir);
    let Ok(entries) = fs::read_dir(&abs) else {
        return;
    };
    let mut items: Vec<_> = entries.flatten().collect();
    items.sort_by_key(|e| e.file_name());
    for ent in items {
        let fname = ent.file_name().to_string_lossy().to_string();
        if fname.starts_with('.') || fname == "node_modules" || fname == "target" || fname == "vendor" {
            continue;
        }
        let rel = if rel_dir.is_empty() {
            fname.clone()
        } else {
            format!("{}/{}", rel_dir, fname)
        };
        let p = ent.path();
        if p.is_dir() {
            walk_source_files(root, &rel, depth + 1, out);
        } else if p.is_file() {
            let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("");
            if matches!(ext, "rs" | "js" | "mjs" | "ts" | "html" | "css") {
                out.push(rel);
            }
        }
    }
}

/// Extract quoted `/api/...` route strings from source text, normalized to base path.
pub fn extract_api_paths(src: &str) -> Vec<String> {
    let bytes = src.as_bytes();
    let mut found: BTreeSet<String> = BTreeSet::new();
    let mut i = 0usize;
    while i + 5 < bytes.len() {
        let q = bytes[i];
        if q == b'"' || q == b'\'' || q == b'`' {
            if bytes[i + 1..].starts_with(b"/api/") {
                let mut j = i + 1;
                while j < bytes.len() && bytes[j] != q && bytes[j] != b'\n' && bytes[j] != b'\r' {
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == q {
                    if let Ok(raw) = std::str::from_utf8(&bytes[i + 1..j]) {
                        let clean = normalize_api_route(raw);
                        if clean.len() > 5 {
                            found.insert(clean);
                        }
                    }
                    i = j + 1;
                    continue;
                }
            }
        }
        i += 1;
    }
    found.into_iter().collect()
}

fn normalize_api_route(raw: &str) -> String {
    let base = raw
        .split('?')
        .next()
        .unwrap_or(raw)
        .split("${")
        .next()
        .unwrap_or(raw)
        .trim();
    let trimmed = base.trim_end_matches('/');
    if trimmed.is_empty() {
        "/api/".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Extract Rust `mod foo;`, `use crate::foo`, and `use super::foo` module targets.
pub fn extract_rust_imports(src: &str, rel_path: &str) -> Vec<String> {
    let mut targets: BTreeSet<String> = BTreeSet::new();
    let is_server_file = rel_path.starts_with("src/server/");
    for raw_line in src.lines() {
        let line = raw_line.trim();
        if line.starts_with("//") || line.starts_with("/*") {
            continue;
        }
        if let Some(rest) = line.strip_prefix("mod ").or_else(|| line.strip_prefix("pub mod ")).or_else(|| line.strip_prefix("pub(crate) mod ")) {
            let ident = rest
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .next()
                .unwrap_or("");
            if !ident.is_empty() && ident != "tests" {
                if is_server_file {
                    targets.insert(format!("src/server/{}.rs", ident));
                } else {
                    targets.insert(format!("src/{}.rs", ident));
                    targets.insert(format!("src/{}/mod.rs", ident));
                }
            }
        } else if let Some(rest) = line.strip_prefix("use crate::").or_else(|| line.strip_prefix("pub use crate::")) {
            let mut segs = rest.split("::");
            let s1 = segs
                .next()
                .unwrap_or("")
                .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_');
            let s2 = segs
                .next()
                .unwrap_or("")
                .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_');
            if !s1.is_empty() {
                if s1 == "server" && !s2.is_empty() {
                    targets.insert(format!("src/server/{}.rs", s2));
                } else {
                    targets.insert(format!("src/{}.rs", s1));
                    targets.insert(format!("src/{}/mod.rs", s1));
                }
            }
        } else if let Some(rest) = line.strip_prefix("use super::") {
            let ident = rest
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .next()
                .unwrap_or("");
            if !ident.is_empty() && is_server_file {
                targets.insert(format!("src/server/{}.rs", ident));
            }
        } else if line.contains("crate::") {
            // Inline `crate::japanese::foo(...)` or `crate::dict::bar` references
            for part in line.split("crate::").skip(1) {
                let s1 = part
                    .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .next()
                    .unwrap_or("");
                if !s1.is_empty() && s1 != "server" {
                    targets.insert(format!("src/{}.rs", s1));
                    targets.insert(format!("src/{}/mod.rs", s1));
                }
            }
        }
    }
    targets.into_iter().collect()
}

/// Extract real Rust symbols (`pub fn`, `fn`, `struct`, `enum`) and test count.
pub fn extract_rust_symbols(src: &str) -> (Vec<String>, usize) {
    let mut syms: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut tests = 0usize;
    for raw_line in src.lines() {
        let line = raw_line.trim();
        if line == "#[test]" || line.starts_with("#[test]") {
            tests += 1;
            continue;
        }
        if syms.len() >= 14 {
            continue;
        }
        let candidate = line
            .strip_prefix("pub fn ")
            .or_else(|| line.strip_prefix("pub(crate) fn "))
            .or_else(|| line.strip_prefix("pub(super) fn "))
            .or_else(|| line.strip_prefix("pub struct "))
            .or_else(|| line.strip_prefix("pub enum "))
            .or_else(|| line.strip_prefix("fn "));
        if let Some(rest) = candidate {
            let ident = rest
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .next()
                .unwrap_or("");
            if ident.len() >= 3 && !ident.starts_with("test_") && seen.insert(ident.to_string()) {
                syms.push(ident.to_string());
            }
        }
    }
    (syms, tests)
}

/// Extract top JS function declarations (`function foo(` / `async function foo(`).
pub fn extract_js_symbols(src: &str) -> Vec<String> {
    let mut syms: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for raw_line in src.lines() {
        if syms.len() >= 14 {
            break;
        }
        let line = raw_line.trim();
        let rest = line
            .strip_prefix("async function ")
            .or_else(|| line.strip_prefix("function "))
            .or_else(|| line.strip_prefix("export async function "))
            .or_else(|| line.strip_prefix("export function "));
        if let Some(r) = rest {
            let ident = r
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '$')
                .next()
                .unwrap_or("");
            if ident.len() >= 3 && seen.insert(ident.to_string()) {
                syms.push(ident.to_string());
            }
        }
    }
    syms
}

/// Extract real SQLite table names (`CREATE TABLE ...`) and `data/*.json(l)` file references.
pub fn extract_storage_refs(src: &str) -> Vec<String> {
    let mut refs: BTreeSet<String> = BTreeSet::new();
    for raw_line in src.lines() {
        if raw_line.trim() == "#[cfg(test)]" {
            break;
        }
        let upper = raw_line.to_ascii_uppercase();
        if let Some(pos) = upper.find("CREATE TABLE") {
            let after = raw_line[pos + 12..].trim();
            let after = after
                .strip_prefix("IF NOT EXISTS")
                .or_else(|| after.strip_prefix("if not exists"))
                .unwrap_or(after)
                .trim();
            let tbl = after
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .next()
                .unwrap_or("");
            if tbl.len() >= 2 {
                refs.insert(format!("db:{}", tbl));
            }
        }
        // Scan `"data/foo.json"` or `"data/foo.jsonl"` or `.join("foo.json")`
        for marker in ["\"data/", "\"profile/"] {
            if let Some(pos) = raw_line.find(marker) {
                let tail = &raw_line[pos + 1..];
                if let Some(end) = tail.find('"') {
                    let p = &tail[..end];
                    if (p.ends_with(".json") || p.ends_with(".jsonl") || p.ends_with(".db") || p.ends_with(".sqlite"))
                        && !p.contains('{')
                    {
                        refs.insert(format!("store:{}", p));
                    }
                }
            }
        }
    }
    refs.into_iter().collect()
}

fn collect_git_dirty_map(app_root: &Path) -> HashMap<String, (usize, usize)> {
    let mut map: HashMap<String, (usize, usize)> = HashMap::new();
    if let Ok(out) = Command::new("git")
        .args(["diff", "--numstat", "HEAD"])
        .current_dir(app_root)
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let parts: Vec<&str> = line.split('\t').collect();
                if parts.len() >= 3 {
                    let p = parts[2].trim().to_string();
                    let a = parts[0].parse::<usize>().unwrap_or(0);
                    let r = parts[1].parse::<usize>().unwrap_or(0);
                    map.insert(p, (a, r));
                }
            }
        }
    }
    if let Ok(out) = Command::new("git")
        .args(["status", "--porcelain"])
        .current_dir(app_root)
        .output()
    {
        if out.status.success() {
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                if line.len() >= 4 {
                    let p = line[3..].split(" -> ").last().unwrap_or(&line[3..]).trim().trim_matches('"').to_string();
                    map.entry(p).or_insert((0, 0));
                }
            }
        }
    }
    map
}

pub fn build_static_ast_graph(app_root: &Path, now_ms: u64) -> AstGraphPayload {
    let mut disk_files: Vec<String> = Vec::new();
    walk_source_files(app_root, "src", 0, &mut disk_files);
    walk_source_files(app_root, "workers", 0, &mut disk_files);

    let file_set: HashSet<String> = disk_files.iter().cloned().collect();
    let dirty_map = collect_git_dirty_map(app_root);

    let mut nodes: Vec<AstGraphNode> = Vec::new();
    let mut route_owners: Vec<(String, String)> = Vec::new(); // (route_prefix, owner_file_path)
    let mut js_calls: Vec<(String, Vec<String>)> = Vec::new();
    let mut rust_imports: Vec<(String, Vec<String>)> = Vec::new();
    let mut storage_links: Vec<(String, Vec<String>)> = Vec::new();
    let mut storage_nodes_set: BTreeSet<String> = BTreeSet::new();

    for rel in &disk_files {
        let abs = app_root.join(rel);
        let Ok(src) = fs::read_to_string(&abs) else {
            continue;
        };
        let loc = src.lines().count();
        let label = Path::new(rel)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(rel)
            .to_string();
        let group = Path::new(rel)
            .parent()
            .and_then(|p| p.to_str())
            .unwrap_or("")
            .to_string();

        let (layer, kind) = if rel.starts_with("src/ui/") {
            let k = if rel.ends_with(".js") || rel.ends_with(".mjs") {
                "js"
            } else if rel.ends_with(".css") {
                "css"
            } else {
                "html"
            };
            (0u8, k.to_string())
        } else if rel.starts_with("src/server/") {
            (1u8, "route".to_string())
        } else if rel.starts_with("workers/") {
            (3u8, "worker".to_string())
        } else {
            (2u8, "rust".to_string())
        };

        let mut routes: Vec<String> = Vec::new();
        let mut symbols: Vec<String> = Vec::new();
        let mut tests = 0usize;

        if rel.ends_with(".rs") {
            let (s, t) = extract_rust_symbols(&src);
            symbols = s;
            tests = t;
            let imps = extract_rust_imports(&src, rel);
            if !imps.is_empty() {
                rust_imports.push((rel.clone(), imps));
            }
            let st_refs = extract_storage_refs(&src);
            if !st_refs.is_empty() {
                for r in &st_refs {
                    storage_nodes_set.insert(r.clone());
                }
                storage_links.push((rel.clone(), st_refs));
            }
            if rel.starts_with("src/server/") {
                let rts = extract_api_paths(&src);
                for rt in &rts {
                    route_owners.push((rt.clone(), rel.clone()));
                }
                routes = rts;
            }
        } else if rel.ends_with(".js") || rel.ends_with(".mjs") || rel.ends_with(".ts") {
            symbols = extract_js_symbols(&src);
            let calls = extract_api_paths(&src);
            if !calls.is_empty() {
                js_calls.push((rel.clone(), calls));
            }
        }

        let (dirty, added, removed) = match dirty_map.get(rel) {
            Some(&(a, r)) => (true, a, r),
            None => (false, 0, 0),
        };

        nodes.push(AstGraphNode {
            id: rel.clone(),
            label,
            path: rel.clone(),
            layer,
            kind,
            group,
            loc,
            tests,
            routes,
            symbols,
            dirty,
            added,
            removed,
            in_deg: 0,
            out_deg: 0,
        });
    }

    // Add real parsed SQLite tables & JSON data stores into Layer 3 (cap to top 24 most-referenced)
    let mut store_ref_counts: HashMap<String, usize> = HashMap::new();
    for (_, refs) in &storage_links {
        for r in refs {
            *store_ref_counts.entry(r.clone()).or_insert(0) += 1;
        }
    }
    let mut ranked_stores: Vec<(usize, String)> = storage_nodes_set
        .into_iter()
        .map(|s| (*store_ref_counts.get(&s).unwrap_or(&1), s))
        .collect();
    ranked_stores.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let kept_stores: HashSet<String> = ranked_stores.iter().take(20).map(|(_, s)| s.clone()).collect();
    for (_, st_id) in ranked_stores.into_iter().take(20) {
        let lbl = st_id
            .strip_prefix("db:")
            .or_else(|| st_id.strip_prefix("store:"))
            .unwrap_or(&st_id)
            .to_string();
        let is_db = st_id.starts_with("db:");
        nodes.push(AstGraphNode {
            id: st_id.clone(),
            label: lbl.clone(),
            path: if is_db { format!("SQLite table {}", lbl) } else { lbl },
            layer: 3,
            kind: "storage".to_string(),
            group: if is_db { "sqlite".to_string() } else { "data".to_string() },
            loc: 0,
            tests: 0,
            routes: Vec::new(),
            symbols: Vec::new(),
            dirty: false,
            added: 0,
            removed: 0,
            in_deg: 0,
            out_deg: 0,
        });
    }

    // Sort route_owners longest-prefix first, preferring dedicated `routes_*.rs` over `mod.rs`
    route_owners.sort_by(|a, b| {
        let a_mod = a.1.ends_with("/mod.rs") as u8;
        let b_mod = b.1.ends_with("/mod.rs") as u8;
        b.0.len().cmp(&a.0.len()).then_with(|| a_mod.cmp(&b_mod))
    });

    let mut edge_agg: BTreeMap<(String, String, String), BTreeSet<String>> = BTreeMap::new();

    // 1. Exact JS -> Rust HTTP Route edges
    for (js_file, calls) in &js_calls {
        for call_route in calls {
            let mut matched_owner: Option<&str> = None;
            // Exact match first, then longest prefix match
            for (rt, owner) in &route_owners {
                if call_route == rt {
                    matched_owner = Some(owner.as_str());
                    break;
                }
            }
            if matched_owner.is_none() {
                for (rt, owner) in &route_owners {
                    if call_route.starts_with(rt.as_str()) || rt.starts_with(call_route.as_str()) {
                        matched_owner = Some(owner.as_str());
                        break;
                    }
                }
            }
            if let Some(owner) = matched_owner {
                if owner != js_file.as_str() {
                    edge_agg
                        .entry((js_file.clone(), owner.to_string(), "api".to_string()))
                        .or_default()
                        .insert(call_route.clone());
                }
            }
        }
    }

    // 2. Exact Rust -> Rust (`mod` / `use`) edges
    for (rs_file, imps) in &rust_imports {
        for target in imps {
            if target != rs_file && file_set.contains(target) {
                let lbl = Path::new(target)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .unwrap_or("use")
                    .to_string();
                edge_agg
                    .entry((rs_file.clone(), target.clone(), "use".to_string()))
                    .or_default()
                    .insert(lbl);
            }
        }
    }

    // 3. Exact Rust -> Storage (`CREATE TABLE` / `data/*.json`) edges
    for (rs_file, refs) in &storage_links {
        for st_id in refs {
            if kept_stores.contains(st_id) {
                let lbl = st_id
                    .strip_prefix("db:")
                    .or_else(|| st_id.strip_prefix("store:"))
                    .unwrap_or(st_id)
                    .to_string();
                edge_agg
                    .entry((rs_file.clone(), st_id.clone(), "db".to_string()))
                    .or_default()
                    .insert(lbl);
            }
        }
    }

    let mut in_deg: HashMap<String, usize> = HashMap::new();
    let mut out_deg: HashMap<String, usize> = HashMap::new();
    let mut edges: Vec<AstGraphEdge> = Vec::with_capacity(edge_agg.len());
    let mut api_edges = 0usize;
    let mut rust_edges = 0usize;
    let mut db_edges = 0usize;

    for ((from, to, kind), lbls) in edge_agg {
        *out_deg.entry(from.clone()).or_insert(0) += 1;
        *in_deg.entry(to.clone()).or_insert(0) += 1;
        match kind.as_str() {
            "api" => api_edges += 1,
            "use" => rust_edges += 1,
            "db" => db_edges += 1,
            _ => {}
        }
        edges.push(AstGraphEdge {
            from,
            to,
            kind,
            labels: lbls.into_iter().take(12).collect(),
        });
    }

    let mut total_loc = 0usize;
    let mut total_routes = 0usize;
    let mut dirty_files = 0usize;
    for n in &mut nodes {
        n.in_deg = *in_deg.get(&n.id).unwrap_or(&0);
        n.out_deg = *out_deg.get(&n.id).unwrap_or(&0);
        total_loc += n.loc;
        total_routes += n.routes.len();
        if n.dirty {
            dirty_files += 1;
        }
    }

    // Sort within each layer by connectivity + LOC descending so hot hubs sit cleanly at top
    nodes.sort_by(|a, b| {
        a.layer
            .cmp(&b.layer)
            .then_with(|| (b.in_deg + b.out_deg).cmp(&(a.in_deg + a.out_deg)))
            .then_with(|| b.loc.cmp(&a.loc))
            .then_with(|| a.id.cmp(&b.id))
    });

    AstGraphPayload {
        ok: true,
        generated_ms: now_ms,
        stats: AstGraphStats {
            total_files: disk_files.len(),
            total_loc,
            total_routes,
            total_edges: edges.len(),
            dirty_files,
            api_edges,
            rust_edges,
            db_edges,
        },
        nodes,
        edges,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_api_paths_and_rust_imports_and_storage() {
        let js = r#"
            const a = await forgeApi('/api/forge/sessions');
            const b = await api(`/api/forge/transcript?id=${id}`);
            const c = fetch("/api/cards/mine");
        "#;
        let apis = extract_api_paths(js);
        assert!(apis.contains(&"/api/forge/sessions".to_string()));
        assert!(apis.contains(&"/api/forge/transcript".to_string()));
        assert!(apis.contains(&"/api/cards/mine".to_string()));

        let rs = r#"
            mod routes_forge;
            use crate::japanese::tokenize;
            use crate::server::forge_graph;
            pub fn build_static_ast_graph() {}
            #[test]
            fn test_sample() {}
            const SQL: &str = "CREATE TABLE IF NOT EXISTS vocab_known (word TEXT)";
            const P: &str = "data/forge_sessions.json";
        "#;
        let imps = extract_rust_imports(rs, "src/server/mod.rs");
        assert!(imps.contains(&"src/server/routes_forge.rs".to_string()));
        assert!(imps.contains(&"src/japanese.rs".to_string()));
        assert!(imps.contains(&"src/server/forge_graph.rs".to_string()));

        let (syms, tests) = extract_rust_symbols(rs);
        assert!(syms.contains(&"build_static_ast_graph".to_string()));
        assert_eq!(tests, 1);

        let stores = extract_storage_refs(rs);
        assert!(stores.contains(&"db:vocab_known".to_string()));
        assert!(stores.contains(&"store:data/forge_sessions.json".to_string()));
    }
}
