use super::*;


#[derive(Clone, Serialize)]
pub(super) struct ClientErrorEntry {
    kind: String,
    message: String,
    source: String,
    line: u32,
    col: u32,
    stack: String,
    tab: String,
    url: String,
    count: u64,
    first_seen: String,
    last_seen: String,
}

#[derive(Default)]
pub(super) struct RouteLatencyRing {
    count: u64,
    max_ms: f64,
    last_ms: f64,
    samples: VecDeque<f64>,
}

impl RouteLatencyRing {
    fn record(&mut self, ms: f64) {
        self.count = self.count.saturating_add(1);
        self.last_ms = ms;
        if ms > self.max_ms {
            self.max_ms = ms;
        }
        if self.samples.len() >= 128 {
            self.samples.pop_front();
        }
        self.samples.push_back(ms);
    }

    fn summary(&self) -> serde_json::Value {
        let mut sorted: Vec<f64> = self.samples.iter().copied().collect();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let pct = |p: f64| -> f64 {
            if sorted.is_empty() {
                return 0.0;
            }
            let idx = (((sorted.len() - 1) as f64) * p).round() as usize;
            (sorted[idx.min(sorted.len() - 1)] * 100.0).round() / 100.0
        };
        serde_json::json!({
            "count": self.count,
            "p50_ms": pct(0.50),
            "p95_ms": pct(0.95),
            "max_ms": (self.max_ms * 100.0).round() / 100.0,
            "last_ms": (self.last_ms * 100.0).round() / 100.0,
        })
    }
}

pub(super) struct TelemetryStore {
    boot_unix_secs: i64,
    total_requests: u64,
    client_error_total: u64,
    routes: BTreeMap<String, RouteLatencyRing>,
    client_errors: VecDeque<ClientErrorEntry>,
}

impl TelemetryStore {
    fn new() -> Self {
        Self {
            boot_unix_secs: timeutil::now_unix_secs(),
            total_requests: 0,
            client_error_total: 0,
            routes: BTreeMap::new(),
            client_errors: VecDeque::with_capacity(100),
        }
    }

    fn record_request(&mut self, bucket: &str, elapsed_ms: f64) {
        self.total_requests = self.total_requests.saturating_add(1);
        self.routes
            .entry(bucket.to_string())
            .or_default()
            .record(elapsed_ms);
    }

    fn record_client_error(
        &mut self,
        kind: String,
        message: String,
        source: String,
        line: u32,
        col: u32,
        stack: String,
        tab: String,
        url: String,
    ) {
        let now = timeutil::now_utc_rfc3339();
        self.client_error_total = self.client_error_total.saturating_add(1);
        if let Some(existing) = self.client_errors.iter_mut().find(|e| {
            e.kind == kind && e.message == message && e.source == source && e.line == line
        }) {
            existing.count = existing.count.saturating_add(1);
            existing.last_seen = now;
            if !tab.is_empty() {
                existing.tab = tab;
            }
            return;
        }
        if self.client_errors.len() >= 100 {
            self.client_errors.pop_front();
        }
        self.client_errors.push_back(ClientErrorEntry {
            kind,
            message,
            source,
            line,
            col,
            stack,
            tab,
            url,
            count: 1,
            first_seen: now.clone(),
            last_seen: now,
        });
    }
}

pub(super) fn telemetry_store() -> &'static Mutex<TelemetryStore> {
    static STORE: OnceLock<Mutex<TelemetryStore>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(TelemetryStore::new()))
}

pub(super) fn classify_telemetry_bucket(method: &Method, path: &str) -> String {
    let m = method.as_str();
    if is_spa_page_route(path) {
        return format!("{} /", m);
    }
    let norm = if path == "/api/state"
        || path == "/api/vocab"
        || path == "/api/cards"
        || path == "/api/dms"
        || path == "/api/dms/send"
        || path == "/api/compare"
        || path == "/api/arena"
        || path == "/api/dict"
        || path == "/api/dict/search"
        || path == "/api/tokenize"
        || path == "/api/accounts"
        || path == "/api/accounts/register"
        || path == "/api/accounts/login"
        || path == "/api/telemetry/error"
        || path == "/api/debug/telemetry"
    {
        path
    } else if path.starts_with("/api/cards/") {
        "/api/cards/:id"
    } else if path.starts_with("/api/dms/") {
        "/api/dms/*"
    } else if path.starts_with("/api/dict/") {
        "/api/dict/*"
    } else if path.starts_with("/api/anime/") {
        "/api/anime/*"
    } else if path.starts_with("/api/yt/") {
        "/api/yt/*"
    } else if path.starts_with("/api/accounts/") {
        "/api/accounts/*"
    } else if path.starts_with("/api/") {
        "/api/*"
    } else if path.starts_with("/stream") || path.starts_with("/hls/") || path.starts_with("/media/") {
        "/media/*"
    } else if path.starts_with("/cover/") || path.starts_with("/banner/") || path.starts_with("/logo/") {
        "/assets/*"
    } else {
        "OTHER"
    };
    format!("{} {}", m, norm)
}

pub(super) struct RouteTimer {
    bucket: String,
    started: std::time::Instant,
}

impl RouteTimer {
    pub(super) fn start(method: &Method, path: &str) -> Self {
        Self {
            bucket: classify_telemetry_bucket(method, path),
            started: std::time::Instant::now(),
        }
    }
}

impl Drop for RouteTimer {
    fn drop(&mut self) {
        let ms = self.started.elapsed().as_secs_f64() * 1000.0;
        if let Ok(mut store) = telemetry_store().lock() {
            store.record_request(&self.bucket, ms);
        }
    }
}

pub(super) fn matches(path_only: &str) -> bool {
    path_only == "/api/telemetry/error" || path_only == "/api/debug/telemetry"
}

pub(super) fn handle(
    mut req: Request,
    method: Method,
    path_only: &str,
    state_arc: Arc<Mutex<SharedState>>,
) {
    // Runtime Observability: client JS error beacon + per-route latency telemetry
    if method == Method::Post && path_only == "/api/telemetry/error" {
        let body = match read_body_string(&mut req) {
            Ok(b) => b,
            Err(e) => return respond_err(req, 400, &e),
        };
        if body.len() > 8192 {
            return respond_err(req, 413, "Telemetry payload too large");
        }
        let v: serde_json::Value = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(e) => return respond_err(req, 400, &format!("Invalid JSON: {}", e)),
        };
        let clip = |key: &str, max_chars: usize| -> String {
            v[key]
                .as_str()
                .unwrap_or("")
                .trim()
                .chars()
                .take(max_chars)
                .collect()
        };
        let kind = {
            let k = clip("kind", 48);
            if k.is_empty() { "error".to_string() } else { k }
        };
        let message = clip("message", 512);
        if message.is_empty() {
            return respond_err(req, 400, "Missing error message");
        }
        let source = clip("source", 256);
        let line = v["line"].as_u64().unwrap_or(0).min(u32::MAX as u64) as u32;
        let col = v["col"].as_u64().unwrap_or(0).min(u32::MAX as u64) as u32;
        let stack = clip("stack", 1024);
        let tab = clip("tab", 64);
        let url = clip("url", 256);
        if let Ok(mut store) = telemetry_store().lock() {
            store.record_client_error(kind, message, source, line, col, stack, tab, url);
        }
        respond_json(req, 200, &serde_json::json!({ "ok": true }));
        return;
    }
    if method == Method::Get && path_only == "/api/debug/telemetry" {
        let sandbox_mode = state_arc.lock().unwrap().sandbox_mode;
        let payload = if let Ok(store) = telemetry_store().lock() {
            let uptime_secs = (timeutil::now_unix_secs() - store.boot_unix_secs).max(0);
            let mut routes_map = serde_json::Map::new();
            for (k, ring) in &store.routes {
                routes_map.insert(k.clone(), ring.summary());
            }
            let errs: Vec<&ClientErrorEntry> = store.client_errors.iter().rev().collect();
            serde_json::json!({
                "ok": true,
                "uptime_secs": uptime_secs,
                "sandbox_mode": sandbox_mode,
                "total_requests": store.total_requests,
                "client_error_total": store.client_error_total,
                "client_errors": errs,
                "routes": routes_map,
            })
        } else {
            serde_json::json!({ "ok": false, "error": "Telemetry lock poisoned" })
        };
        respond_json(req, 200, &payload);
        return;
    }
    respond_err(req, 404, "Not found");
}
