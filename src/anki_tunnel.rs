//! `sango2anki` — Multi-user reverse long-poll tunnel & AnkiConnect bridge.
//!
//! Architecture:
//! - Remote Sango users run the zero-dependency `sango2anki` agent on the machine where Anki Desktop
//!   is open (`GET /api/anki/tunnel/poll` + `POST /api/anki/tunnel/reply`, authenticated strictly by
//!   a per-account bearer token `s2a_<hex>`).
//! - Any browser or phone logged into that Sango account invokes `/api/anki/tunnel/rpc` and
//!   `/api/anki/media/<filename>`, which route cleanly through that account's tunnel (zero CORS,
//!   zero port-forwarding, works over Cloudflare Tunnel).
//! - For the host owner (`default`), if no external `sango2anki` tunnel is connected, Sango
//!   transparently falls back to the host's local loopback AnkiConnect (`127.0.0.1:8765`).
//!   Non-owner accounts NEVER reach the host's local AnkiConnect.

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde::{Deserialize, Serialize};

use crate::auth;
use crate::timeutil;

pub const SANGO2ANKI_CLIENT_MJS: &str = include_str!("../tools/sango2anki.mjs");
pub const SANGO2ANKI_CLIENT_PY: &str = include_str!("../tools/sango2anki.py");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TunnelRpcJob {
    pub req_id: String,
    pub action: String,
    pub params: serde_json::Value,
}

struct PendingWaiter {
    slot: Arc<(Mutex<Option<serde_json::Value>>, Condvar)>,
}

struct AccountTunnelSlot {
    agent_name: String,
    anki_version: String,
    last_seen: Instant,
    connected_polls: usize,
    queue: VecDeque<TunnelRpcJob>,
    pending: HashMap<String, PendingWaiter>,
}

impl AccountTunnelSlot {
    fn new() -> Self {
        Self {
            agent_name: String::new(),
            anki_version: String::new(),
            last_seen: Instant::now() - Duration::from_secs(3600),
            connected_polls: 0,
            queue: VecDeque::new(),
            pending: HashMap::new(),
        }
    }

    fn is_live(&self) -> bool {
        self.connected_polls > 0 || self.last_seen.elapsed() < Duration::from_secs(35)
    }
}

struct CachedMedia {
    bytes: Vec<u8>,
    mime: &'static str,
    cached_at: Instant,
}

pub struct AnkiTunnelHub {
    slots: Mutex<HashMap<String, Arc<(Mutex<AccountTunnelSlot>, Condvar)>>>,
    media_cache: Mutex<HashMap<(String, String), CachedMedia>>,
    next_id: AtomicU64,
}

impl AnkiTunnelHub {
    pub fn new() -> Self {
        Self {
            slots: Mutex::new(HashMap::new()),
            media_cache: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
        }
    }

    fn get_or_create_slot(&self, account_id: &str) -> Arc<(Mutex<AccountTunnelSlot>, Condvar)> {
        let mut map = self.slots.lock().unwrap();
        map.entry(account_id.to_string())
            .or_insert_with(|| Arc::new((Mutex::new(AccountTunnelSlot::new()), Condvar::new())))
            .clone()
    }

    /// Called by a remote `sango2anki` CLI agent (`GET /api/anki/tunnel/poll`).
    /// Blocks up to `wait_timeout` waiting for the next queued AnkiConnect RPC for `account_id`.
    pub fn poll_next(
        &self,
        account_id: &str,
        agent_name: &str,
        anki_version: &str,
        wait_timeout: Duration,
    ) -> Option<TunnelRpcJob> {
        let slot_arc = self.get_or_create_slot(account_id);
        let (lock, cvar) = &*slot_arc;
        let deadline = Instant::now() + wait_timeout;

        let mut st = lock.lock().unwrap();
        st.connected_polls = st.connected_polls.saturating_add(1);
        st.last_seen = Instant::now();
        if !agent_name.trim().is_empty() {
            st.agent_name = agent_name.trim().chars().take(64).collect();
        }
        if !anki_version.trim().is_empty() {
            st.anki_version = anki_version.trim().chars().take(32).collect();
        }

        let job = loop {
            if let Some(j) = st.queue.pop_front() {
                break Some(j);
            }
            let now = Instant::now();
            if now >= deadline {
                break None;
            }
            let rem = deadline.saturating_duration_since(now);
            let (guard, timeout_res) = cvar.wait_timeout(st, rem).unwrap();
            st = guard;
            if timeout_res.timed_out() && st.queue.is_empty() {
                break None;
            }
        };

        st.connected_polls = st.connected_polls.saturating_sub(1);
        st.last_seen = Instant::now();
        job
    }

    /// Called by a remote `sango2anki` CLI agent (`POST /api/anki/tunnel/reply`).
    pub fn submit_reply(
        &self,
        account_id: &str,
        req_id: &str,
        response: serde_json::Value,
    ) -> bool {
        let slot_arc = self.get_or_create_slot(account_id);
        let (lock, _) = &*slot_arc;
        let waiter_opt = {
            let mut st = lock.lock().unwrap();
            st.last_seen = Instant::now();
            st.pending.remove(req_id)
        };
        if let Some(waiter) = waiter_opt {
            let (wlock, wcvar) = &*waiter.slot;
            let mut wg = wlock.lock().unwrap();
            *wg = Some(response);
            wcvar.notify_all();
            true
        } else {
            false
        }
    }

    /// Dispatches an RPC strictly through `account_id`'s active `sango2anki` reverse tunnel.
    pub fn call_via_tunnel(
        &self,
        account_id: &str,
        action: &str,
        params: serde_json::Value,
        timeout: Duration,
    ) -> Result<serde_json::Value, String> {
        let slot_arc = self.get_or_create_slot(account_id);
        let (lock, cvar) = &*slot_arc;

        let req_id = format!(
            "r-{}-{}",
            self.next_id.fetch_add(1, Ordering::Relaxed),
            timeutil::now_unix_millis() % 100_000
        );
        let waiter_slot = Arc::new((Mutex::new(None), Condvar::new()));

        {
            let mut st = lock.lock().unwrap();
            if !st.is_live() {
                return Err("No sango2anki tunnel connected for this account".to_string());
            }
            st.pending.insert(
                req_id.clone(),
                PendingWaiter {
                    slot: Arc::clone(&waiter_slot),
                },
            );
            st.queue.push_back(TunnelRpcJob {
                req_id: req_id.clone(),
                action: action.to_string(),
                params,
            });
            cvar.notify_one();
        }

        let (wlock, wcvar) = &*waiter_slot;
        let deadline = Instant::now() + timeout;
        let mut wg = wlock.lock().unwrap();
        while wg.is_none() {
            let now = Instant::now();
            if now >= deadline {
                // Clean up expired waiter so memory stays strictly bounded
                let mut st = lock.lock().unwrap();
                st.pending.remove(&req_id);
                return Err(format!("sango2anki tunnel timed out waiting for `{}`", action));
            }
            let (next_g, tr) = wcvar
                .wait_timeout(wg, deadline.saturating_duration_since(now))
                .unwrap();
            wg = next_g;
            if tr.timed_out() && wg.is_none() {
                let mut st = lock.lock().unwrap();
                st.pending.remove(&req_id);
                return Err(format!("sango2anki tunnel timed out waiting for `{}`", action));
            }
        }
        Ok(wg.take().unwrap_or(serde_json::Value::Null))
    }

    pub fn tunnel_snapshot(&self, account_id: &str) -> (bool, String, String, u64) {
        let map = self.slots.lock().unwrap();
        if let Some(slot_arc) = map.get(account_id) {
            let st = slot_arc.0.lock().unwrap();
            let live = st.is_live();
            let age = st.last_seen.elapsed().as_secs();
            return (live, st.agent_name.clone(), st.anki_version.clone(), age);
        }
        (false, String::new(), String::new(), 0)
    }

    /// Unified AnkiConnect invocation for `account_id`:
    /// 1. If `account_id` has a live `sango2anki` tunnel, always route through their tunnel.
    /// 2. Otherwise, ONLY for host owner `"default"`, fall back transparently to host local `127.0.0.1:8765`.
    /// 3. Non-owner accounts NEVER touch the host's local AnkiConnect.
    pub fn invoke_for_account(
        &self,
        account_id: &str,
        action: &str,
        params: serde_json::Value,
        local_url: Option<&str>,
        timeout: Duration,
    ) -> Result<serde_json::Value, String> {
        let (tunnel_live, _, _, _) = self.tunnel_snapshot(account_id);
        if tunnel_live {
            return self.call_via_tunnel(account_id, action, params, timeout);
        }
        if account_id == "default" {
            let url = local_url.unwrap_or("http://127.0.0.1:8765");
            return invoke_local_ankiconnect(url, action, &params, timeout);
        }
        Err("Connect your Anki using the sango2anki tunnel command to rep & sync your decks".to_string())
    }

    /// Fetch raw Anki `collection.media` file bytes (images, audio, custom `@font-face` fonts)
    /// with an LRU-bounded per-account in-memory cache so card flips & audio replays are <1ms.
    pub fn fetch_media_cached(
        &self,
        account_id: &str,
        filename: &str,
        local_url: Option<&str>,
    ) -> Result<(Vec<u8>, &'static str), String> {
        let key = (account_id.to_string(), filename.to_string());
        {
            let cache = self.media_cache.lock().unwrap();
            if let Some(hit) = cache.get(&key) {
                if hit.cached_at.elapsed() < Duration::from_secs(3600) {
                    return Ok((hit.bytes.clone(), hit.mime));
                }
            }
        }

        let resp = self.invoke_for_account(
            account_id,
            "retrieveMediaFile",
            serde_json::json!({ "filename": filename }),
            local_url,
            Duration::from_secs(12),
        )?;
        if let Some(err) = resp.get("error").and_then(|v| v.as_str()) {
            return Err(format!("Anki media error: {}", err));
        }
        let b64 = match resp.get("result") {
            Some(serde_json::Value::String(s)) if !s.is_empty() => s,
            _ => return Err("Media file not found in Anki collection.media".to_string()),
        };
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64.as_bytes())
            .map_err(|e| format!("Invalid Anki media base64: {}", e))?;
        let mime = guess_media_mime(filename);

        if bytes.len() <= 6 * 1024 * 1024 {
            let mut cache = self.media_cache.lock().unwrap();
            if cache.len() >= 256 {
                // Evict oldest quarter
                let mut oldest: Vec<((String, String), Instant)> = cache
                    .iter()
                    .map(|(k, v)| (k.clone(), v.cached_at))
                    .collect();
                oldest.sort_by_key(|(_, ts)| *ts);
                for (k, _) in oldest.into_iter().take(64) {
                    cache.remove(&k);
                }
            }
            cache.insert(
                key,
                CachedMedia {
                    bytes: bytes.clone(),
                    mime,
                    cached_at: Instant::now(),
                },
            );
        }

        Ok((bytes, mime))
    }
}

pub fn global_hub() -> &'static AnkiTunnelHub {
    static HUB: OnceLock<AnkiTunnelHub> = OnceLock::new();
    HUB.get_or_init(AnkiTunnelHub::new)
}

/// Cryptographically strong per-account tunnel token (`s2a_<32hex>`).
pub fn generate_tunnel_token(account_id: &str) -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};

    let mut seed = Vec::with_capacity(96);
    seed.extend_from_slice(account_id.as_bytes());
    seed.extend_from_slice(&timeutil::now_unix_millis().to_le_bytes());
    for i in 0u8..4 {
        let rs = RandomState::new();
        let mut h = rs.build_hasher();
        h.write_u8(i);
        h.write_u64(timeutil::now_unix_millis() as u64);
        seed.extend_from_slice(&h.finish().to_le_bytes());
    }
    let digest = auth::sha256(&seed);
    let mut hex = String::with_capacity(36);
    hex.push_str("s2a_");
    for b in &digest[..16] {
        hex.push_str(&format!("{:02x}", b));
    }
    hex
}

pub fn guess_media_mime(filename: &str) -> &'static str {
    let ext = filename
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/opus",
        "wav" => "audio/wav",
        "m4a" | "aac" => "audio/mp4",
        "webm" => "audio/webm",
        "mp4" => "video/mp4",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ttc" => "font/collection",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "css" => "text/css; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Strictly loopback-only HTTP client for the host's local AnkiConnect (`127.0.0.1:8765`).
pub fn invoke_local_ankiconnect(
    url_str: &str,
    action: &str,
    params: &serde_json::Value,
    timeout: Duration,
) -> Result<serde_json::Value, String> {
    let stripped = url_str
        .trim()
        .strip_prefix("http://")
        .unwrap_or(url_str.trim())
        .split('/')
        .next()
        .unwrap_or("127.0.0.1:8765");
    let (host, port) = match stripped.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().unwrap_or(8765)),
        None => (stripped, 8765),
    };
    if host != "127.0.0.1" && !host.eq_ignore_ascii_case("localhost") {
        return Err("Host AnkiConnect bridge only allows 127.0.0.1 / localhost".to_string());
    }
    let addr = format!("127.0.0.1:{}", port);
    let sock_addr: std::net::SocketAddr = addr
        .parse()
        .unwrap_or_else(|_| "127.0.0.1:8765".parse().unwrap());
    let mut stream = TcpStream::connect_timeout(&sock_addr, Duration::from_secs(2))
        .map_err(|_| "Local AnkiConnect not reachable on 127.0.0.1:8765".to_string())?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let payload = serde_json::json!({
        "action": action,
        "version": 6,
        "params": params,
    });
    let payload_bytes = serde_json::to_vec(&payload).unwrap_or_default();
    let http_req = format!(
        "POST / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        port,
        payload_bytes.len()
    );
    stream
        .write_all(http_req.as_bytes())
        .and_then(|_| stream.write_all(&payload_bytes))
        .map_err(|_| "Failed writing to local AnkiConnect".to_string())?;

    let mut resp_buf = Vec::new();
    stream
        .read_to_end(&mut resp_buf)
        .map_err(|_| "Failed reading from local AnkiConnect".to_string())?;
    let body_start = resp_buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|p| p + 4)
        .unwrap_or(0);
    let resp_str = String::from_utf8_lossy(&resp_buf[body_start..]);
    serde_json::from_str::<serde_json::Value>(resp_str.trim())
        .map_err(|e| format!("Invalid AnkiConnect JSON: {}", e))
}

/// Strictly loopback-only HTTP client for the host's local `sango_rwkv_bridge` Anki add-on (`127.0.0.1:8766`).
pub fn invoke_local_rwkv_bridge(
    method: &str,
    path: &str,
    body_opt: Option<&serde_json::Value>,
    timeout: Duration,
) -> Result<(u16, serde_json::Value), String> {
    if !path.starts_with('/') || path.contains('\r') || path.contains('\n') {
        return Err("Invalid RWKV bridge path".to_string());
    }
    let sock_addr: std::net::SocketAddr = "127.0.0.1:8766".parse().unwrap();
    let mut stream = TcpStream::connect_timeout(&sock_addr, Duration::from_millis(800))
        .map_err(|_| "Local sango_rwkv_bridge not reachable on 127.0.0.1:8766".to_string())?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let payload_bytes = match body_opt {
        Some(v) => serde_json::to_vec(v).unwrap_or_else(|_| b"{}".to_vec()),
        None => Vec::new(),
    };
    let http_req = if body_opt.is_some() {
        format!(
            "{} {} HTTP/1.1\r\nHost: 127.0.0.1:8766\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            method,
            path,
            payload_bytes.len()
        )
    } else {
        format!(
            "{} {} HTTP/1.1\r\nHost: 127.0.0.1:8766\r\nConnection: close\r\n\r\n",
            method, path
        )
    };
    stream
        .write_all(http_req.as_bytes())
        .and_then(|_| {
            if !payload_bytes.is_empty() {
                stream.write_all(&payload_bytes)
            } else {
                Ok(())
            }
        })
        .map_err(|_| "Failed writing to local sango_rwkv_bridge".to_string())?;

    let mut resp_buf = Vec::new();
    stream
        .read_to_end(&mut resp_buf)
        .map_err(|_| "Failed reading from local sango_rwkv_bridge".to_string())?;
    let header_end = resp_buf
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .unwrap_or(0);
    let head_str = String::from_utf8_lossy(&resp_buf[..header_end]);
    let status_code = head_str
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(502);
    let body_start = if header_end > 0 { header_end + 4 } else { 0 };
    let resp_str = String::from_utf8_lossy(&resp_buf[body_start..]);
    let json_val = serde_json::from_str::<serde_json::Value>(resp_str.trim())
        .map_err(|e| format!("Invalid sango_rwkv_bridge JSON: {}", e))?;
    Ok((status_code, json_val))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;

    #[test]
    fn test_tunnel_rpc_roundtrip_and_isolation() {
        let hub = Arc::new(AnkiTunnelHub::new());
        let hub_agent = Arc::clone(&hub);

        // Spawn simulated remote sango2anki agent for peer account "u-alice-1"
        let agent = thread::spawn(move || {
            let job = hub_agent
                .poll_next("u-alice-1", "alice-mbp", "v6", Duration::from_secs(3))
                .expect("agent should receive queued RPC job");
            assert_eq!(job.action, "deckNames");
            let ok = hub_agent.submit_reply(
                "u-alice-1",
                &job.req_id,
                serde_json::json!({ "result": ["Sango::Mining", "Kaishi 1.5k"], "error": null }),
            );
            assert!(ok);
        });

        // Wait briefly for agent poll to register as live
        for _ in 0..40 {
            if hub.tunnel_snapshot("u-alice-1").0 {
                break;
            }
            thread::sleep(Duration::from_millis(15));
        }
        let (live, name, ver, _) = hub.tunnel_snapshot("u-alice-1");
        assert!(live && name == "alice-mbp" && ver == "v6");

        // Another user ("u-bob-2") MUST NOT see Alice's tunnel or reach host loopback
        assert!(!hub.tunnel_snapshot("u-bob-2").0);
        let bob_err = hub.invoke_for_account(
            "u-bob-2",
            "deckNames",
            serde_json::json!({}),
            None,
            Duration::from_millis(200),
        );
        assert!(bob_err.is_err());

        // Alice's browser call resolves cleanly through her tunnel
        let res = hub
            .invoke_for_account(
                "u-alice-1",
                "deckNames",
                serde_json::json!({}),
                None,
                Duration::from_secs(3),
            )
            .expect("alice RPC should succeed");
        assert_eq!(res["result"][0], "Sango::Mining");

        agent.join().unwrap();
    }

    #[test]
    fn test_token_format_and_media_mimes() {
        let t1 = generate_tunnel_token("default");
        let t2 = generate_tunnel_token("u-schoenin-17163");
        assert!(t1.starts_with("s2a_") && t1.len() == 36);
        assert!(t2.starts_with("s2a_") && t2.len() == 36);
        assert_ne!(t1, t2);
        assert_eq!(guess_media_mime("_YUMIN.ttf"), "font/ttf");
        assert_eq!(guess_media_mime("_HGRKK.ttc"), "font/collection");
        assert_eq!(guess_media_mime("voice_01.mp3"), "audio/mpeg");
        assert_eq!(guess_media_mime("frame.webp"), "image/webp");
    }
}
