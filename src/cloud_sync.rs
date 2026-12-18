use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::path::Path;

use crate::models::{HistoryEntry, Playlist, UserProfile};
use crate::vocab::WordStatus;

#[derive(Debug, Clone)]
struct HttpJsonResp {
    status: u16,
    body: String,
    etag: Option<String>,
    cloud_revision: Option<u64>,
}

#[derive(Debug, Clone, Default)]
pub struct CloudSnapshot {
    pub profile: Option<UserProfile>,
    pub revision: u64,
    pub etag: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PushOutcome {
    Ok {
        revision: u64,
        etag: Option<String>,
    },
    Conflict {
        remote_revision: Option<u64>,
        remote_etag: Option<String>,
    },
}

fn parse_http_response_with_headers(raw: &str) -> HttpJsonResp {
    let mut rest = raw;
    let mut status: u16 = 0;
    let mut etag: Option<String> = None;
    let mut cloud_revision: Option<u64> = None;

    while rest.starts_with("HTTP/") {
        let (hdr_block, after) = if let Some((h, b)) = rest.split_once("\r\n\r\n") {
            (h, b)
        } else if let Some((h, b)) = rest.split_once("\n\n") {
            (h, b)
        } else {
            break;
        };
        let mut lines = hdr_block.lines();
        if let Some(status_line) = lines.next() {
            status = status_line
                .split_whitespace()
                .nth(1)
                .and_then(|s| s.parse::<u16>().ok())
                .unwrap_or(0);
        }
        etag = None;
        cloud_revision = None;
        for line in lines {
            if let Some((k, v)) = line.split_once(':') {
                let kl = k.trim().to_ascii_lowercase();
                let val = v.trim();
                if kl == "etag" && !val.is_empty() {
                    etag = Some(val.to_string());
                } else if kl == "x-cloud-revision" {
                    cloud_revision = val.parse::<u64>().ok();
                }
            }
        }
        rest = after;
        // Skip intermediate 1xx responses (e.g. 100 Continue)
        if !(100..200).contains(&status) {
            break;
        }
    }

    HttpJsonResp {
        status,
        body: rest.to_string(),
        etag,
        cloud_revision,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedOutboundUrl {
    pub scheme: String,
    pub host: String,
    pub port: u16,
    pub path_and_query: String,
    pub origin: String,
}

/// Returns `true` for any IP address that MUST NEVER be contacted by server-side outbound fetches
/// (loopback, RFC1918 private, link-local / cloud metadata, unspecified, broadcast, multicast,
/// documentation, CGNAT, benchmarking, reserved, IPv6 ULA/link-local/site-local, and IPv4-mapped/NAT64 forms).
pub fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let oct = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || oct[0] == 0
                || (oct[0] == 100 && (oct[1] & 0b1100_0000) == 64) // 100.64.0.0/10 CGNAT
                || (oct[0] == 198 && (oct[1] & 0xfe) == 18)        // 198.18.0.0/15 benchmark
                || oct[0] >= 240                                   // 240.0.0.0/4 reserved
        }
        IpAddr::V6(v6) => {
            let segs = v6.segments();
            // IPv4-mapped ::ffff:a.b.c.d
            if segs[0] == 0
                && segs[1] == 0
                && segs[2] == 0
                && segs[3] == 0
                && segs[4] == 0
                && segs[5] == 0xffff
            {
                let v4 = Ipv4Addr::new(
                    (segs[6] >> 8) as u8,
                    (segs[6] & 0xff) as u8,
                    (segs[7] >> 8) as u8,
                    (segs[7] & 0xff) as u8,
                );
                return is_disallowed_ip(IpAddr::V4(v4));
            }
            // NAT64 well-known prefix 64:ff9b::/96
            if segs[0] == 0x0064
                && segs[1] == 0xff9b
                && segs[2] == 0
                && segs[3] == 0
                && segs[4] == 0
                && segs[5] == 0
            {
                let v4 = Ipv4Addr::new(
                    (segs[6] >> 8) as u8,
                    (segs[6] & 0xff) as u8,
                    (segs[7] >> 8) as u8,
                    (segs[7] & 0xff) as u8,
                );
                return is_disallowed_ip(IpAddr::V4(v4));
            }
            // ::, ::1, and deprecated IPv4-compatible ::a.b.c.d
            if segs[0] == 0
                && segs[1] == 0
                && segs[2] == 0
                && segs[3] == 0
                && segs[4] == 0
                && segs[5] == 0
            {
                return true;
            }
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (segs[0] & 0xfe00) == 0xfc00 // fc00::/7 unique local
                || (segs[0] & 0xffc0) == 0xfe80 // fe80::/10 link-local
                || (segs[0] & 0xffc0) == 0xfec0 // fec0::/10 site-local
                || (segs[0] == 0x2001 && segs[1] == 0x0db8) // documentation
        }
    }
}

/// Syntactically parses and validates an outbound `http://` or `https://` URL against SSRF targets:
/// rejects non-http(s) schemes, credentials (`@`), control chars, internal/local hostnames,
/// obfuscated numeric IPv4 literals, and all disallowed IP ranges.
pub fn validate_outbound_public_url(raw: &str) -> Result<ParsedOutboundUrl, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL must not be empty".into());
    }
    if trimmed.len() > 2048 {
        return Err("URL is too long".into());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL contains invalid control or whitespace characters".into());
    }
    let (scheme, default_port, rest) = if trimmed.len() >= 8 && trimmed[..8].eq_ignore_ascii_case("https://") {
        ("https".to_string(), 443u16, &trimmed[8..])
    } else if trimmed.len() >= 7 && trimmed[..7].eq_ignore_ascii_case("http://") {
        ("http".to_string(), 80u16, &trimmed[7..])
    } else {
        return Err("URL must start with http:// or https://".into());
    };

    let split_idx = rest
        .find(|c| c == '/' || c == '?' || c == '#')
        .unwrap_or(rest.len());
    let authority = &rest[..split_idx];
    let after_auth = &rest[split_idx..];
    let without_frag = after_auth.split('#').next().unwrap_or("");
    let path_and_query = if without_frag.is_empty() {
        "/".to_string()
    } else if without_frag.starts_with('?') {
        format!("/{}", without_frag)
    } else {
        without_frag.to_string()
    };

    if authority.is_empty() {
        return Err("URL is missing a host".into());
    }
    if authority.contains('@') || authority.contains('\\') {
        return Err("URL authority must not contain credentials or backslashes".into());
    }

    let (host, port, origin_host) = if authority.starts_with('[') {
        let Some(end_bracket) = authority.find(']') else {
            return Err("Invalid IPv6 host literal".into());
        };
        let ip_str = &authority[1..end_bracket];
        let tail = &authority[end_bracket + 1..];
        let port = if tail.is_empty() {
            default_port
        } else if let Some(p_str) = tail.strip_prefix(':') {
            let p = p_str.parse::<u16>().map_err(|_| "Invalid URL port".to_string())?;
            if p == 0 {
                return Err("Invalid URL port 0".into());
            }
            p
        } else {
            return Err("Invalid authority suffix after IPv6 literal".into());
        };
        let v6: Ipv6Addr = ip_str
            .parse()
            .map_err(|_| "Invalid IPv6 address literal".to_string())?;
        if is_disallowed_ip(IpAddr::V6(v6)) {
            return Err("Blocked loopback, private, or link-local IPv6 destination".into());
        }
        let canon = v6.to_string();
        let origin_h = format!("[{}]", canon);
        (canon, port, origin_h)
    } else {
        let (host_raw, port) = if let Some((h, p_str)) = authority.rsplit_once(':') {
            if h.contains(':') {
                return Err("Unbracketed IPv6 literal is not allowed".into());
            }
            let p = p_str.parse::<u16>().map_err(|_| "Invalid URL port".to_string())?;
            if p == 0 {
                return Err("Invalid URL port 0".into());
            }
            (h, p)
        } else {
            (authority, default_port)
        };
        let host = host_raw.trim_end_matches('.').to_ascii_lowercase();
        if host.is_empty()
            || host.starts_with('.')
            || host.contains("..")
            || host.starts_with('-')
            || host.ends_with('-')
            || !host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        {
            return Err("Invalid hostname".into());
        }
        if let Ok(ip) = host.parse::<IpAddr>() {
            if is_disallowed_ip(ip) {
                return Err("Blocked loopback, private, or link-local IP destination".into());
            }
        } else {
            if host == "localhost"
                || host.ends_with(".localhost")
                || host.ends_with(".local")
                || host.ends_with(".internal")
                || host.ends_with(".home.arpa")
                || host.ends_with(".localdomain")
            {
                return Err("Blocked local or internal hostname".into());
            }
            if !host.contains('.') {
                return Err("Host must be a public domain name or public IP".into());
            }
            // Reject octal/hex/shortened IPv4 forms like 0177.0.0.1, 127.1, 0x7f.0.0.1:
            // every valid public DNS TLD begins with an ASCII letter (including punycode `xn--`).
            let tld = host.rsplit('.').next().unwrap_or("");
            if tld.is_empty() || !tld.as_bytes()[0].is_ascii_alphabetic() {
                return Err("Blocked non-public or numeric hostname".into());
            }
        }
        let origin_h = host.clone();
        (host, port, origin_h)
    };

    let origin = if port == default_port {
        format!("{}://{}", scheme, origin_host)
    } else {
        format!("{}://{}:{}", scheme, origin_host, port)
    };
    Ok(ParsedOutboundUrl {
        scheme,
        host,
        port,
        path_and_query,
        origin,
    })
}

/// Validates an outbound public URL AND resolves DNS via `ToSocketAddrs`, rejecting the request
/// if DNS fails or if ANY resolved IP belongs to a loopback, private, link-local, multicast,
/// broadcast, unspecified, or reserved range.
pub fn resolve_and_validate_outbound_public_url(raw: &str) -> Result<(ParsedOutboundUrl, Vec<IpAddr>), String> {
    let parsed = validate_outbound_public_url(raw)?;
    if let Ok(ip) = parsed.host.parse::<IpAddr>() {
        if is_disallowed_ip(ip) {
            return Err("Blocked loopback, private, or link-local IP destination".into());
        }
        return Ok((parsed, vec![ip]));
    }
    let addrs = (parsed.host.as_str(), parsed.port)
        .to_socket_addrs()
        .map_err(|e| format!("Failed resolving host '{}': {}", parsed.host, e))?;
    let mut ips: Vec<IpAddr> = Vec::new();
    for sa in addrs {
        let ip = sa.ip();
        if is_disallowed_ip(ip) {
            return Err(format!(
                "Host '{}' resolved to disallowed IP address {}",
                parsed.host, ip
            ));
        }
        if !ips.contains(&ip) {
            ips.push(ip);
        }
    }
    if ips.is_empty() {
        return Err(format!("Host '{}' resolved to no addresses", parsed.host));
    }
    Ok((parsed, ips))
}

/// Canonical `scheme://host[:port]` origin for a valid public outbound URL.
pub fn url_origin(raw: &str) -> Option<String> {
    validate_outbound_public_url(raw).ok().map(|p| p.origin)
}

/// Returns `host_secret.trim()` ONLY when `target_url` is a valid public URL whose canonical origin
/// matches `host_cloud_sync_url`'s canonical origin; otherwise returns `""`.
pub fn secret_for_origin<'a>(target_url: &str, host_cloud_sync_url: &str, host_secret: &'a str) -> &'a str {
    let sec = host_secret.trim();
    if sec.is_empty() {
        return "";
    }
    match (url_origin(target_url), url_origin(host_cloud_sync_url)) {
        (Some(t), Some(h)) if t == h => sec,
        _ => "",
    }
}

/// Builds a `curl --resolve host:port:ip` argument pinning a validated resolved IP (defeating DNS rebinding).
pub fn curl_resolve_arg(parsed: &ParsedOutboundUrl, ips: &[IpAddr]) -> Option<String> {
    if parsed.host.parse::<IpAddr>().is_ok() {
        return None;
    }
    let ip = ips
        .iter()
        .copied()
        .find(|ip| ip.is_ipv4())
        .or_else(|| ips.first().copied())?;
    match ip {
        IpAddr::V4(v4) => Some(format!("{}:{}:{}", parsed.host, parsed.port, v4)),
        IpAddr::V6(v6) => Some(format!("{}:{}:[{}]", parsed.host, parsed.port, v6)),
    }
}

/// Clean URL parser for `https://host[:port]/base_path` (no external crates).
fn parse_https_url(raw: &str) -> Result<(String, u16, String, bool), String> {
    let parsed = validate_outbound_public_url(raw)?;
    let base_path = parsed.path_and_query.trim_end_matches('/').to_string();
    let base_path = if base_path == "/" { String::new() } else { base_path };
    Ok((parsed.host, parsed.port, base_path, parsed.scheme == "https"))
}

#[cfg(windows)]
fn winhttp_json_req_ex(
    method: &str,
    base_url: &str,
    subpath: &str,
    secret: &str,
    body: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> Result<HttpJsonResp, String> {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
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

    let (_parsed, _resolved_ips) = resolve_and_validate_outbound_public_url(base_url)?;
    let (host_s, port, base_path, secure) = parse_https_url(base_url)?;
    let full_path = format!("{}{}", base_path, subpath);

    let agent = to_wide("kiku-jp-immersion/0.1");
    let host = to_wide(&host_s);
    let verb = to_wide(method);
    let path = to_wide(&full_path);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err(format!("WinHttpOpen failed ({})", unsafe { GetLastError() }));
    }
    unsafe { WinHttpSetTimeouts(session.0, 8_000, 8_000, 15_000, 20_000); }

    let connect = Handle(unsafe { WinHttpConnect(session.0, host.as_ptr(), port, 0) });
    if connect.0.is_null() {
        return Err(format!("WinHttpConnect failed ({})", unsafe { GetLastError() }));
    }

    let flags = if secure { WINHTTP_FLAG_SECURE } else { 0 };
    let request = Handle(unsafe {
        WinHttpOpenRequest(connect.0, verb.as_ptr(), path.as_ptr(), null(), null(), null(), flags)
    });
    if request.0.is_null() {
        return Err(format!("WinHttpOpenRequest failed ({})", unsafe { GetLastError() }));
    }

    let mut hdrs = String::from("Content-Type: application/json\r\nAccept: application/json\r\n");
    if !secret.trim().is_empty() {
        hdrs.push_str(&format!("Authorization: Bearer {}\r\n", secret.trim()));
    }
    for (k, v) in extra_headers {
        hdrs.push_str(&format!("{}: {}\r\n", k, v));
    }
    let headers_w = to_wide(&hdrs);
    let bytes = body.map(|b| b.as_bytes()).unwrap_or(&[]);
    let ptr = if bytes.is_empty() {
        null_mut()
    } else {
        bytes.as_ptr() as *mut c_void
    };

    let ok = unsafe {
        WinHttpSendRequest(
            request.0,
            headers_w.as_ptr(),
            (headers_w.len() - 1) as u32,
            ptr,
            bytes.len() as u32,
            bytes.len() as u32,
            0,
        )
    };
    if ok == 0 {
        return Err(format!("Cloud Sync send failed ({})", unsafe { GetLastError() }));
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err(format!("Cloud Sync receive failed ({})", unsafe { GetLastError() }));
    }

    let mut status: u32 = 0;
    let mut slen: u32 = std::mem::size_of::<u32>() as u32;
    unsafe {
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            &mut status as *mut u32 as *mut c_void,
            &mut slen,
            null_mut(),
        );
    }

    let query_custom_hdr = |name: &str| -> Option<String> {
        let name_w = to_wide(name);
        let mut buf_len: u32 = 0;
        unsafe {
            WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_CUSTOM,
                name_w.as_ptr(),
                null_mut(),
                &mut buf_len,
                null_mut(),
            );
        }
        if buf_len == 0 {
            return None;
        }
        let mut buf = vec![0u16; (buf_len as usize / 2) + 2];
        let mut actual = (buf.len() * 2) as u32;
        let ok = unsafe {
            WinHttpQueryHeaders(
                request.0,
                WINHTTP_QUERY_CUSTOM,
                name_w.as_ptr(),
                buf.as_mut_ptr() as *mut c_void,
                &mut actual,
                null_mut(),
            )
        };
        if ok == 0 {
            return None;
        }
        let wlen = (actual as usize / 2).min(buf.len());
        let s = String::from_utf16_lossy(&buf[..wlen]).trim_end_matches('\0').trim().to_string();
        if s.is_empty() { None } else { Some(s) }
    };

    let etag = query_custom_hdr("ETag");
    let cloud_revision = query_custom_hdr("X-Cloud-Revision").and_then(|s| s.parse::<u64>().ok());

    let mut resp_bytes = Vec::new();
    loop {
        let mut avail: u32 = 0;
        if unsafe { WinHttpQueryDataAvailable(request.0, &mut avail) } == 0 || avail == 0 {
            break;
        }
        let mut chunk = vec![0u8; avail as usize];
        let mut read: u32 = 0;
        if unsafe { WinHttpReadData(request.0, chunk.as_mut_ptr() as *mut c_void, avail, &mut read) } == 0
            || read == 0
        {
            break;
        }
        chunk.truncate(read as usize);
        resp_bytes.extend_from_slice(&chunk);
    }

    Ok(HttpJsonResp {
        status: status as u16,
        body: String::from_utf8_lossy(&resp_bytes).to_string(),
        etag,
        cloud_revision,
    })
}

#[cfg(not(windows))]
fn winhttp_json_req_ex(
    method: &str,
    base_url: &str,
    subpath: &str,
    secret: &str,
    body: Option<&str>,
    extra_headers: &[(&str, &str)],
) -> Result<HttpJsonResp, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let (parsed, resolved_ips) = resolve_and_validate_outbound_public_url(base_url)?;
    let (_host, _port, base_path, _secure) = parse_https_url(base_url)?;
    let url = format!("{}{}{}", parsed.origin, base_path, subpath);

    let mut cmd = Command::new("/usr/bin/curl");
    cmd.args([
        "-sS",
        "-i",
        "--http1.1",
        "--proto",
        "=http,https",
        "--max-redirs",
        "0",
        "--max-time",
        "20",
        "-X",
        method,
        "-H",
        "Content-Type: application/json",
        "-H",
        "Accept: application/json",
        "-H",
        "User-Agent: kiku-jp-immersion/0.1",
    ]);
    if let Some(res_arg) = curl_resolve_arg(&parsed, &resolved_ips) {
        cmd.args(["--resolve", &res_arg]);
    }
    if !secret.trim().is_empty() {
        cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
    }
    for (k, v) in extra_headers {
        cmd.args(["-H", &format!("{}: {}", k, v)]);
    }
    if body.is_some() {
        cmd.args(["--data-binary", "@-"]);
        cmd.stdin(Stdio::piped());
    }
    cmd.arg(&url).stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning curl: {}", e))?;
    if let Some(b) = body {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(b.as_bytes());
        }
    }
    let out = child
        .wait_with_output()
        .map_err(|e| format!("curl wait failed: {}", e))?;
    if !out.status.success() {
        return Err(format!(
            "Cloud sync request failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    Ok(parse_http_response_with_headers(&raw))
}

fn winhttp_json_req(
    method: &str,
    base_url: &str,
    subpath: &str,
    secret: &str,
    body: Option<&str>,
) -> Result<(u16, String), String> {
    let resp = winhttp_json_req_ex(method, base_url, subpath, secret, body, &[])?;
    Ok((resp.status, resp.body))
}

fn profile_subpath(account_id: &str) -> String {
    let clean: String = account_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if clean.is_empty() || clean == "default" {
        "/profile".to_string()
    } else {
        format!("/profile/{}", clean)
    }
}

pub fn pull_profile_with_rev(base_url: &str, secret: &str, account_id: &str) -> Result<CloudSnapshot, String> {
    let subpath = profile_subpath(account_id);
    let resp = winhttp_json_req_ex("GET", base_url, &subpath, secret, None, &[])?;
    if resp.status == 404 {
        return Ok(CloudSnapshot {
            profile: None,
            revision: 0,
            etag: None,
        });
    }
    if resp.status < 200 || resp.status >= 300 {
        return Err(format!(
            "Cloud pull HTTP {}: {}",
            resp.status,
            resp.body.chars().take(160).collect::<String>()
        ));
    }
    if resp.body.trim().is_empty() || resp.body.trim() == "null" {
        return Ok(CloudSnapshot {
            profile: None,
            revision: 0,
            etag: None,
        });
    }
    let mut prof: UserProfile = serde_json::from_str(&resp.body)
        .map_err(|e| format!("Invalid cloud profile JSON: {}", e))?;
    let rev = resp
        .cloud_revision
        .filter(|&r| r >= 1)
        .unwrap_or_else(|| prof.cloud_revision.max(1));
    prof.cloud_revision = rev;
    if resp.etag.is_some() {
        prof.cloud_etag = resp.etag.clone();
    }
    Ok(CloudSnapshot {
        profile: Some(prof),
        revision: rev,
        etag: resp.etag,
    })
}

#[allow(dead_code)]
pub fn pull_profile(base_url: &str, secret: &str, account_id: &str) -> Result<Option<UserProfile>, String> {
    Ok(pull_profile_with_rev(base_url, secret, account_id)?.profile)
}

pub fn push_profile_conditional(
    base_url: &str,
    secret: &str,
    account_id: &str,
    profile: &UserProfile,
    base_revision: u64,
    base_etag: Option<&str>,
) -> Result<PushOutcome, String> {
    let mut clean = profile.clone();
    clean.config.toggl_api_token.clear();
    clean.config.gemini_api_key.clear();
    clean.cloud_revision = base_revision.saturating_add(1);
    let json = serde_json::to_string(&clean).map_err(|e| format!("Serialize error: {}", e))?;
    let subpath = profile_subpath(account_id);
    let rev_str = base_revision.to_string();
    let mut extra: Vec<(&str, &str)> = vec![("X-Base-Revision", rev_str.as_str())];
    if let Some(et) = base_etag.map(str::trim).filter(|s| !s.is_empty()) {
        if base_revision > 0 {
            extra.push(("If-Match", et));
        }
    }
    let resp = winhttp_json_req_ex("PUT", base_url, &subpath, secret, Some(&json), &extra)?;
    if resp.status == 409 || resp.status == 412 {
        let parsed: serde_json::Value = serde_json::from_str(&resp.body).unwrap_or_default();
        let remote_revision = resp
            .cloud_revision
            .or_else(|| parsed["revision"].as_u64());
        let remote_etag = resp
            .etag
            .or_else(|| parsed["etag"].as_str().map(|s| s.to_string()));
        return Ok(PushOutcome::Conflict {
            remote_revision,
            remote_etag,
        });
    }
    if resp.status < 200 || resp.status >= 300 {
        return Err(format!(
            "Cloud push HTTP {}: {}",
            resp.status,
            resp.body.chars().take(160).collect::<String>()
        ));
    }
    let parsed: serde_json::Value = serde_json::from_str(&resp.body).unwrap_or_default();
    let revision = resp
        .cloud_revision
        .or_else(|| parsed["revision"].as_u64())
        .unwrap_or_else(|| base_revision.saturating_add(1));
    let etag = resp
        .etag
        .or_else(|| parsed["etag"].as_str().map(|s| s.to_string()));
    Ok(PushOutcome::Ok { revision, etag })
}

#[allow(dead_code)]
pub fn push_profile(base_url: &str, secret: &str, account_id: &str, profile: &UserProfile) -> Result<(), String> {
    match push_profile_conditional(
        base_url,
        secret,
        account_id,
        profile,
        profile.cloud_revision,
        profile.cloud_etag.as_deref(),
    )? {
        PushOutcome::Ok { .. } => Ok(()),
        PushOutcome::Conflict { remote_revision, .. } => Err(format!(
            "Cloud push conflict (remote revision {:?})",
            remote_revision
        )),
    }
}

/// Ensures every row in `history` has a globally unique `id` while preserving the shared
/// logical `session_id` on split chunks (SG-021 migration). Returns `true` if any row changed.
pub fn migrate_duplicate_history_ids(
    history: &mut [HistoryEntry],
    deleted_ids: &BTreeSet<String>,
) -> bool {
    let mut existing: HashSet<String> = history.iter().map(|h| h.id.clone()).collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut migrated = false;

    for h in history.iter_mut() {
        if seen.insert(h.id.clone()) {
            continue;
        }
        let orig_id = h.id.clone();
        if h.session_id.is_none() {
            h.session_id = Some(orig_id.clone());
        }
        let mut n: u32 = 2;
        loop {
            let cand = format!("{}-c{}", orig_id, n);
            if !existing.contains(&cand) && !seen.contains(&cand) && !deleted_ids.contains(&cand) {
                h.id = cand.clone();
                existing.insert(cand.clone());
                seen.insert(cand);
                migrated = true;
                break;
            }
            n = n.saturating_add(1);
        }
    }
    migrated
}

fn word_state_tie_rank(status: WordStatus, unignored: bool) -> u8 {
    match status {
        WordStatus::Known => 5,
        WordStatus::Ignored => 4,
        WordStatus::Priority => 3,
        WordStatus::Learning => 2,
        WordStatus::Unknown => {
            if unignored {
                1
            } else {
                0
            }
        }
    }
}

/// Convergent, timestamp-aware merge of remote cloud profile into local profile so multiple
/// Sango instances preserve progress while respecting newer demotions and playlist deletions (SG-013)!
pub fn merge_profiles(local: &mut UserProfile, mut remote: UserProfile) {
    // 1. Vocab: per-word LWW merge using `word_edited_at` timestamps; ties (including legacy 0==0)
    //    use a deterministic symmetric precedence order (Known > Ignored > Priority > Learning > Unignored > Unknown)
    //    so merge(A, B) == merge(B, A) and demotions beat stale snapshots!
    let mut all_words: BTreeSet<String> = BTreeSet::new();
    for s in [
        &local.vocab.known,
        &local.vocab.learning,
        &local.vocab.priority,
        &local.vocab.ignored,
        &local.vocab.unignored,
        &remote.vocab.known,
        &remote.vocab.learning,
        &remote.vocab.priority,
        &remote.vocab.ignored,
        &remote.vocab.unignored,
    ] {
        all_words.extend(s.iter().cloned());
    }
    all_words.extend(local.vocab.word_edited_at.keys().cloned());
    all_words.extend(remote.vocab.word_edited_at.keys().cloned());

    let local_snap = local.vocab.clone();
    for w in all_words {
        let l_ts = local_snap.word_edited_at.get(&w).copied().unwrap_or(0);
        let r_ts = remote.vocab.word_edited_at.get(&w).copied().unwrap_or(0);
        let l_st = local_snap.status_of(&w);
        let l_unig = local_snap.unignored.contains(&w);
        let r_st = remote.vocab.status_of(&w);
        let r_unig = remote.vocab.unignored.contains(&w);

        let (win_st, win_unig, win_ts) = if l_ts > r_ts {
            (l_st, l_unig, l_ts)
        } else if r_ts > l_ts {
            (r_st, r_unig, r_ts)
        } else if word_state_tie_rank(r_st, r_unig) > word_state_tie_rank(l_st, l_unig) {
            (r_st, r_unig, r_ts)
        } else {
            (l_st, l_unig, l_ts)
        };
        local.vocab.apply_merged_word_state(&w, win_st, win_unig, win_ts);
    }

    for (day, &cnt) in &remote.vocab.daily_known {
        let entry = local.vocab.daily_known.entry(day.clone()).or_insert(0);
        if cnt > *entry {
            *entry = cnt;
        }
    }
    if remote.vocab.updated_at > local.vocab.updated_at {
        local.vocab.updated_at.clone_from(&remote.vocab.updated_at);
    }

    // 2. History: union deletion tombstones first so deleted sessions NEVER resurrect from cloud sync,
    //    migrate any legacy duplicate row IDs before deduplicating by id, keeping longer duration & toggl_synced=true
    local.deleted_history_ids.extend(remote.deleted_history_ids);
    migrate_duplicate_history_ids(&mut local.history, &local.deleted_history_ids);
    migrate_duplicate_history_ids(&mut remote.history, &local.deleted_history_ids);
    let mut hist_map: BTreeMap<String, HistoryEntry> = BTreeMap::new();
    for h in local.history.drain(..) {
        if !local.deleted_history_ids.contains(&h.id) {
            hist_map.insert(h.id.clone(), h);
        }
    }
    for rh in remote.history {
        if local.deleted_history_ids.contains(&rh.id) {
            continue;
        }
        if let Some(lh) = hist_map.get_mut(&rh.id) {
            if rh.duration_secs > lh.duration_secs {
                lh.duration_secs = rh.duration_secs;
                lh.ended_at = rh.ended_at.clone();
            }
            if rh.toggl_synced && !lh.toggl_synced {
                lh.toggl_synced = true;
                lh.toggl_entry_id = rh.toggl_entry_id;
                lh.toggl_error = None;
            }
            if lh.session_id.is_none() && rh.session_id.is_some() {
                lh.session_id = rh.session_id;
            }
        } else {
            hist_map.insert(rh.id.clone(), rh);
        }
    }
    let mut merged_hist: Vec<HistoryEntry> = hist_map.into_values().collect();
    merged_hist.sort_by(|a, b| b.started_at.cmp(&a.started_at).then_with(|| a.id.cmp(&b.id)));
    local.history = merged_hist;

    // 3. Episode progress: keep higher completions & newer last_played_at position
    for (k, rp) in remote.progress {
        match local.progress.get_mut(&k) {
            Some(lp) => {
                if rp.completions > lp.completions {
                    lp.completions = rp.completions;
                }
                if rp.last_played_at > lp.last_played_at {
                    lp.position_secs = rp.position_secs;
                    lp.last_played_at = rp.last_played_at;
                    if rp.duration_secs > 0.0 {
                        lp.duration_secs = rp.duration_secs;
                    }
                }
            }
            None => {
                local.progress.insert(k, rp);
            }
        }
    }

    // 4. Custom anime metadata: union by id
    for ca in remote.custom_anime {
        if !local.custom_anime.iter().any(|x| x.id == ca.id) {
            local.custom_anime.push(ca);
        }
    }

    // 5. Playlists: revision-aware LWW merge with deletion tombstones (SG-013)
    for (pid, r_del) in remote.deleted_playlist_ids {
        let entry = local.deleted_playlist_ids.entry(pid).or_insert(0);
        if r_del > *entry {
            *entry = r_del;
        }
    }
    let mut pl_map: BTreeMap<String, (Playlist, u64)> = BTreeMap::new();
    for pl in local.playlists.drain(..) {
        let ts = local.playlist_updated_at.get(&pl.id).copied().unwrap_or(0);
        pl_map.insert(pl.id.clone(), (pl, ts));
    }
    for rpl in remote.playlists {
        let r_ts = remote.playlist_updated_at.get(&rpl.id).copied().unwrap_or(0);
        match pl_map.get_mut(&rpl.id) {
            Some((lpl, l_ts)) => {
                let remote_wins = if r_ts != *l_ts {
                    r_ts > *l_ts
                } else {
                    (rpl.items.len(), &rpl.name, &rpl.description)
                        > (lpl.items.len(), &lpl.name, &lpl.description)
                };
                if remote_wins {
                    *lpl = rpl;
                    *l_ts = r_ts;
                }
            }
            None => {
                pl_map.insert(rpl.id.clone(), (rpl, r_ts));
            }
        }
    }
    for (pid, r_ts) in remote.playlist_updated_at {
        let entry = local.playlist_updated_at.entry(pid).or_insert(0);
        if r_ts > *entry {
            *entry = r_ts;
        }
    }
    let mut merged_playlists: Vec<Playlist> = Vec::new();
    for (pid, (pl, ts)) in pl_map {
        if let Some(&del_ts) = local.deleted_playlist_ids.get(&pid) {
            if del_ts >= ts {
                continue;
            }
        }
        if ts > 0 {
            local.playlist_updated_at.insert(pid, ts);
        }
        merged_playlists.push(pl);
    }
    merged_playlists.sort_by(|a, b| a.id.cmp(&b.id));
    local.playlists = merged_playlists;

    // 6. Anki daily card counts: keep higher count per day
    for (day, cnt) in remote.anki_card_counts {
        let entry = local.anki_card_counts.entry(day).or_insert(0);
        if cnt > *entry {
            *entry = cnt;
        }
    }

    // 7. Autopilot dismissals, daily budget counter, & user continuum overrides
    local.autopilot_dismissed.extend(remote.autopilot_dismissed);
    if remote.autopilot_accepted_today.0 > local.autopilot_accepted_today.0 {
        local.autopilot_accepted_today = remote.autopilot_accepted_today;
    } else if remote.autopilot_accepted_today.0 == local.autopilot_accepted_today.0 {
        local.autopilot_accepted_today.1 = local
            .autopilot_accepted_today
            .1
            .max(remote.autopilot_accepted_today.1);
    }
    for (w, p) in remote.continuum_overrides {
        if p.is_finite() {
            local
                .continuum_overrides
                .entry(w)
                .or_insert_with(|| p.clamp(0.0, 1.0));
        }
    }
    let now_unix = crate::timeutil::now_unix_secs();
    for (w, exp) in remote.flex_cooldowns {
        if exp > now_unix {
            let entry = local.flex_cooldowns.entry(w).or_insert(0);
            if exp > *entry {
                *entry = exp;
            }
        }
    }
    local.flex_cooldowns.retain(|_, exp| *exp > now_unix);

    // 8. Track latest observed remote revision metadata
    if remote.cloud_revision > local.cloud_revision {
        local.cloud_revision = remote.cloud_revision;
        local.cloud_etag = remote.cloud_etag;
    }
}

/// Finds the official Google `gemini` CLI (bundled portable tools/node OR global npm/PATH).
pub fn find_gemini_cli(app_root: &Path) -> Option<std::path::PathBuf> {
    let portable = app_root
        .join("tools")
        .join("node")
        .join("node_modules")
        .join(".bin")
        .join("gemini.cmd");
    if portable.exists() {
        return Some(portable);
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        let global = Path::new(&appdata).join("npm").join("gemini.cmd");
        if global.exists() {
            return Some(global);
        }
    }
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in ["gemini.cmd", "gemini.exe", "gemini"] {
                let p = dir.join(name);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Checks whether the user has already signed into Google via the official `gemini` CLI.
pub fn is_gemini_cli_signed_in() -> bool {
    let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) else {
        return false;
    };
    let gdir = Path::new(&home).join(".gemini");
    gdir.join("oauth_creds.json").exists() || gdir.join("google_accounts.json").exists()
}

// ================= CLOUDFLARE R2 REMOTE MEDIA STORAGE & STREAMING =================

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct RemoteMediaFile {
    pub key: String,
    #[serde(default)]
    pub size: u64,
}

fn encode_url_seg(s: &str) -> String {
    use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
    utf8_percent_encode(s, NON_ALPHANUMERIC).to_string()
}

pub fn remote_stream_url(base_url: &str, secret: &str, series_id: &str, filename: &str) -> String {
    let base = base_url.trim().trim_end_matches('/');
    format!(
        "{}/media/{}/{}?k={}",
        base,
        encode_url_seg(series_id),
        encode_url_seg(filename),
        encode_url_seg(secret.trim())
    )
}

pub fn list_remote_media(base_url: &str, secret: &str) -> Result<Vec<RemoteMediaFile>, String> {
    let (status, body) = winhttp_json_req("GET", base_url, "/media-list", secret, None)?;
    if status < 200 || status >= 300 {
        return Err(format!("R2 media-list HTTP {}", status));
    }
    let parsed: serde_json::Value =
        serde_json::from_str(&body).map_err(|e| format!("Invalid media-list JSON: {}", e))?;
    let files: Vec<RemoteMediaFile> = parsed
        .get("files")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    Ok(files)
}

#[allow(dead_code)]
pub fn delete_remote_media(base_url: &str, secret: &str, key: &str) -> Result<(), String> {
    let rest = key.trim_start_matches('/');
    let encoded_path: String = rest
        .split('/')
        .map(encode_url_seg)
        .collect::<Vec<_>>()
        .join("/");
    let sub = format!("/{}", encoded_path);
    let (status, _) = winhttp_json_req("DELETE", base_url, &sub, secret, None)?;
    if status < 200 || status >= 300 {
        return Err(format!("R2 delete HTTP {} for {}", status, key));
    }
    Ok(())
}

pub fn head_remote_media(base_url: &str, secret: &str, key: &str) -> Result<Option<u64>, String> {
    #[cfg(not(windows))]
    {
        let (parsed, resolved_ips) = resolve_and_validate_outbound_public_url(base_url)?;
        let rest = key.trim_start_matches('/');
        let encoded_path: String = rest
            .split('/')
            .map(encode_url_seg)
            .collect::<Vec<_>>()
            .join("/");
        let base = base_url.trim().trim_end_matches('/');
        let url = format!("{}/{}", base, encoded_path);
        let mut cmd = std::process::Command::new("/usr/bin/curl");
        cmd.args([
            "-sS",
            "--http1.1",
            "--proto",
            "=http,https",
            "--max-redirs",
            "0",
            "-g",
            "-I",
            "--max-time",
            "15",
        ]);
        if let Some(res_arg) = curl_resolve_arg(&parsed, &resolved_ips) {
            cmd.args(["--resolve", &res_arg]);
        }
        if !secret.trim().is_empty() {
            cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
        }
        cmd.arg(&url);
        let out = cmd.output().map_err(|e| format!("curl HEAD failed: {}", e))?;
        if !out.status.success() {
            return Err(format!(
                "R2 HEAD failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let hdrs = String::from_utf8_lossy(&out.stdout);
        let first_line = hdrs.lines().next().unwrap_or("");
        if first_line.contains(" 404") {
            return Ok(None);
        }
        if !first_line.contains(" 200") && !first_line.contains(" 206") {
            return Err(format!("R2 HEAD unexpected status: {}", first_line.trim()));
        }
        for line in hdrs.lines() {
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case("content-length") {
                    if let Ok(sz) = v.trim().parse::<u64>() {
                        return Ok(Some(sz));
                    }
                }
            }
        }
        Ok(Some(0))
    }
    #[cfg(windows)]
    {
        let list = list_remote_media(base_url, secret)?;
        let clean = key.trim_start_matches('/');
        Ok(list.into_iter().find(|f| f.key == clean).map(|f| f.size))
    }
}

/// Fetches the first 16 bytes of a remote R2 media object via HTTP Range (`0-15`) and checks
/// whether it contains non-zero header bytes (catches sparse/all-zero unwritten torrent uploads!).
/// Returns `Ok(true)` if valid non-zero header, `Ok(false)` if empty or all-zero sparse file.
pub fn check_remote_media_header(
    base_url: &str,
    secret: &str,
    key: &str,
) -> Result<bool, String> {
    let clean = key.trim_start_matches('/');
    let encoded_path = clean
        .split('/')
        .map(encode_url_seg)
        .collect::<Vec<_>>()
        .join("/");
    let base = base_url.trim().trim_end_matches('/');
    let url = format!("{}/{}", base, encoded_path);
    #[cfg(not(windows))]
    {
        let (parsed, resolved_ips) = resolve_and_validate_outbound_public_url(base_url)?;
        let mut cmd = std::process::Command::new("/usr/bin/curl");
        cmd.args([
            "-sS",
            "--http1.1",
            "--proto",
            "=http,https",
            "--max-redirs",
            "0",
            "-g",
            "--max-time",
            "12",
            "-r",
            "0-15",
            "-f",
        ]);
        if let Some(res_arg) = curl_resolve_arg(&parsed, &resolved_ips) {
            cmd.args(["--resolve", &res_arg]);
        }
        if !secret.trim().is_empty() {
            cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
        }
        cmd.arg(&url);
        let out = cmd
            .output()
            .map_err(|e| format!("curl range check failed: {}", e))?;
        if !out.status.success() {
            return Err(format!(
                "R2 header check failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            ));
        }
        let bytes = &out.stdout;
        if bytes.len() < 16 {
            return Ok(false);
        }
        // All-zero first 16 bytes = sparse/unwritten aria2 preallocation file!
        let all_zero = bytes.iter().take(16).all(|&b| b == 0);
        Ok(!all_zero)
    }
    #[cfg(windows)]
    {
        let _ = url;
        Ok(true)
    }
}

#[cfg(not(windows))]
pub fn upload_media_file(
    base_url: &str,
    secret: &str,
    series_id: &str,
    filename: &str,
    local_path: &Path,
    content_type: &str,
) -> Result<(), String> {
    use std::fs::File;
    use std::io::{Read, Write};
    use std::process::{Command, Stdio};

    let (parsed, resolved_ips) = resolve_and_validate_outbound_public_url(base_url)?;
    let file_size = std::fs::metadata(local_path)
        .map_err(|e| format!("Stat failed: {}", e))?
        .len();
    let base = base_url.trim().trim_end_matches('/');

    // Small files (<= 48 MB): single PUT
    // CRITICAL: `--http1.1` avoids macOS LibreSSL 3.3.6 HTTP/2 `curl: (55)/(56) sslv3 alert bad record mac`!
    // `-g` / `--globoff` prevents `curl: (3) bad range in URL` on `[SP01]`/`[Group]` filenames!
    // Automatic 3-attempt retry with backoff handles transient edge/TLS hiccups cleanly.
    if file_size <= 48 * 1024 * 1024 {
        let url = format!(
            "{}/media/{}/{}",
            base,
            encode_url_seg(series_id),
            encode_url_seg(filename)
        );
        let mut last_err = String::new();
        for attempt in 1..=3u32 {
            let mut cmd = Command::new("/usr/bin/curl");
            cmd.args([
                "-sS",
                "--http1.1",
                "--proto",
                "=http,https",
                "--max-redirs",
                "0",
                "-g",
                "--max-time",
                "300",
                "-X",
                "PUT",
                "-T",
                &local_path.to_string_lossy(),
                "-H",
                &format!("Content-Type: {}", content_type),
                "-H",
                "Expect:",
                "-w",
                "\n%{http_code}",
            ]);
            if let Some(res_arg) = curl_resolve_arg(&parsed, &resolved_ips) {
                cmd.args(["--resolve", &res_arg]);
            }
            if !secret.trim().is_empty() {
                cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
            }
            cmd.arg(&url);
            match cmd.output() {
                Ok(out) if out.status.success() => {
                    let raw = String::from_utf8_lossy(&out.stdout);
                    let (body_txt, code_s) = raw.rsplit_once('\n').unwrap_or(("", &raw));
                    let status: u16 = code_s.trim().parse().unwrap_or(0);
                    if (200..300).contains(&status) {
                        return Ok(());
                    }
                    let bsnip: String = body_txt.trim().chars().take(160).collect();
                    last_err = if bsnip.is_empty() {
                        format!("R2 upload HTTP {} for {}", status, filename)
                    } else {
                        format!("R2 upload HTTP {} for {}: {}", status, filename, bsnip)
                    };
                }
                Ok(out) => {
                    last_err = format!(
                        "R2 upload failed (attempt {}/3): {}",
                        attempt,
                        String::from_utf8_lossy(&out.stderr).trim()
                    );
                }
                Err(e) => {
                    last_err = format!("curl upload failed (attempt {}/3): {}", attempt, e);
                }
            }
            if attempt < 3 {
                std::thread::sleep(std::time::Duration::from_secs(attempt as u64 * 2));
            }
        }
        return Err(last_err);
    }

    // Large files (> 48 MB): 24 MB R2 Multipart Upload (zero 100 MB Worker limit!)
    let key = format!("media/{}/{}", series_id, filename);
    let create_sub = format!(
        "/r2-mpu/create?key={}&ct={}",
        encode_url_seg(&key),
        encode_url_seg(content_type)
    );
    let (cst, cbody) = winhttp_json_req("POST", base, &create_sub, secret, Some("{}"))?;
    if cst < 200 || cst >= 300 {
        return Err(format!("R2 MPU create HTTP {}: {}", cst, cbody));
    }
    let cjson: serde_json::Value = serde_json::from_str(&cbody).map_err(|e| e.to_string())?;
    let upload_id = cjson
        .get("uploadId")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "Missing uploadId from R2 MPU".to_string())?
        .to_string();

    const PART_SIZE: usize = 24 * 1024 * 1024;
    let mut f = File::open(local_path).map_err(|e| format!("Open failed: {}", e))?;
    let mut buf = vec![0u8; PART_SIZE];
    let mut parts = Vec::new();
    let mut part_num: u32 = 1;

    loop {
        let mut filled = 0usize;
        while filled < PART_SIZE {
            let n = f.read(&mut buf[filled..]).map_err(|e| format!("Read failed: {}", e))?;
            if n == 0 {
                break;
            }
            filled += n;
        }
        if filled == 0 {
            break;
        }

        let part_url = format!(
            "{}/r2-mpu/part?key={}&uploadId={}&partNumber={}",
            base,
            encode_url_seg(&key),
            encode_url_seg(&upload_id),
            part_num
        );
        let mut part_etag: Option<String> = None;
        let mut last_part_err = String::new();
        for attempt in 1..=5u32 {
            if attempt > 1 {
                let backoff_secs = (1u64 << (attempt - 1).min(4)).min(12);
                std::thread::sleep(std::time::Duration::from_secs(backoff_secs));
            }
            let mut cmd = Command::new("/usr/bin/curl");
            cmd.args([
                "-sS",
                "--http1.1",
                "--proto",
                "=http,https",
                "--max-redirs",
                "0",
                "-g",
                "--max-time",
                "300",
                "-X",
                "PUT",
                "-H",
                "Content-Type: application/octet-stream",
                "-H",
                "Expect:",
                "--data-binary",
                "@-",
                "-w",
                "\n%{http_code}",
            ]);
            if let Some(res_arg) = curl_resolve_arg(&parsed, &resolved_ips) {
                cmd.args(["--resolve", &res_arg]);
            }
            if !secret.trim().is_empty() {
                cmd.args(["-H", &format!("Authorization: Bearer {}", secret.trim())]);
            }
            cmd.arg(&part_url)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            match cmd.spawn() {
                Ok(mut child) => {
                    let write_res = if let Some(mut stdin) = child.stdin.take() {
                        stdin.write_all(&buf[..filled])
                    } else {
                        Ok(())
                    };
                    if let Err(e) = write_res {
                        last_part_err = format!("Write part {} failed (attempt {}/5): {}", part_num, attempt, e);
                    } else {
                        match child.wait_with_output() {
                            Ok(out) if out.status.success() => {
                                let raw = String::from_utf8_lossy(&out.stdout);
                                let (pbody, pcode_s) = raw.rsplit_once('\n').unwrap_or((&raw, "0"));
                                let pstatus: u16 = pcode_s.trim().parse().unwrap_or(0);
                                if (200..300).contains(&pstatus) {
                                    if let Ok(pjson) = serde_json::from_str::<serde_json::Value>(pbody) {
                                        if let Some(etag) = pjson.get("etag").and_then(|v| v.as_str()) {
                                            part_etag = Some(etag.to_string());
                                            break;
                                        }
                                    }
                                    last_part_err = format!("Missing etag on part {} response: {}", part_num, pbody.trim());
                                } else {
                                    last_part_err = format!("R2 part {} HTTP {}: {}", part_num, pstatus, pbody.trim());
                                }
                            }
                            Ok(out) => {
                                last_part_err = format!(
                                    "R2 part {} failed (attempt {}/5): {}",
                                    part_num,
                                    attempt,
                                    String::from_utf8_lossy(&out.stderr).trim()
                                );
                            }
                            Err(e) => {
                                last_part_err = format!("Wait part {} failed: {}", part_num, e);
                            }
                        }
                    }
                }
                Err(e) => {
                    last_part_err = format!("Spawn curl part {} failed: {}", part_num, e);
                }
            }
            if attempt < 3 {
                std::thread::sleep(std::time::Duration::from_secs(attempt as u64 * 2));
            }
        }
        let etag = part_etag.ok_or_else(|| last_part_err)?;
        parts.push(serde_json::json!({ "partNumber": part_num, "etag": etag }));
        part_num += 1;
    }

    let comp_sub = format!(
        "/r2-mpu/complete?key={}&uploadId={}",
        encode_url_seg(&key),
        encode_url_seg(&upload_id)
    );
    let comp_body = serde_json::json!({ "parts": parts }).to_string();
    let (fst, fbody) = winhttp_json_req("POST", base, &comp_sub, secret, Some(&comp_body))?;
    if fst < 200 || fst >= 300 {
        return Err(format!("R2 MPU complete HTTP {}: {}", fst, fbody));
    }
    Ok(())
}

#[cfg(windows)]
pub fn upload_media_file(
    base_url: &str,
    secret: &str,
    series_id: &str,
    filename: &str,
    local_path: &Path,
    content_type: &str,
) -> Result<(), String> {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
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

    let bytes = std::fs::read(local_path).map_err(|e| format!("Read failed: {}", e))?;
    let (_parsed, _resolved_ips) = resolve_and_validate_outbound_public_url(base_url)?;
    let (host_s, port, base_path, secure) = parse_https_url(base_url)?;
    let full_path = format!(
        "{}/media/{}/{}",
        base_path,
        encode_url_seg(series_id),
        encode_url_seg(filename)
    );
    let agent = to_wide("Mingo-Kiku/1.0");
    let host = to_wide(&host_s);
    let verb = to_wide("PUT");
    let path = to_wide(&full_path);

    let session = Handle(unsafe {
        WinHttpOpen(agent.as_ptr(), WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, null(), null(), 0)
    });
    if session.0.is_null() {
        return Err(format!("WinHttpOpen failed ({})", unsafe { GetLastError() }));
    }
    unsafe { WinHttpSetTimeouts(session.0, 10_000, 10_000, 120_000, 120_000); }
    let connect = Handle(unsafe { WinHttpConnect(session.0, host.as_ptr(), port, 0) });
    if connect.0.is_null() {
        return Err(format!("WinHttpConnect failed ({})", unsafe { GetLastError() }));
    }
    let flags = if secure { WINHTTP_FLAG_SECURE } else { 0 };
    let request = Handle(unsafe {
        WinHttpOpenRequest(connect.0, verb.as_ptr(), path.as_ptr(), null(), null(), null(), flags)
    });
    if request.0.is_null() {
        return Err(format!("WinHttpOpenRequest failed ({})", unsafe { GetLastError() }));
    }
    let mut hdr = format!("Content-Type: {}\r\n", content_type);
    if !secret.trim().is_empty() {
        hdr.push_str(&format!("Authorization: Bearer {}\r\n", secret.trim()));
    }
    let headers = to_wide(&hdr);
    if unsafe {
        WinHttpSendRequest(
            request.0,
            headers.as_ptr(),
            (headers.len() - 1) as u32,
            bytes.as_ptr() as *mut c_void,
            bytes.len() as u32,
            bytes.len() as u32,
            0,
        )
    } == 0
    {
        return Err(format!("R2 upload send failed ({})", unsafe { GetLastError() }));
    }
    if unsafe { WinHttpReceiveResponse(request.0, null_mut()) } == 0 {
        return Err(format!("R2 upload receive failed ({})", unsafe { GetLastError() }));
    }
    let mut status: u32 = 0;
    let mut slen: u32 = std::mem::size_of::<u32>() as u32;
    unsafe {
        WinHttpQueryHeaders(
            request.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            null(),
            &mut status as *mut u32 as *mut c_void,
            &mut slen,
            null_mut(),
        );
    }
    if status < 200 || status >= 300 {
        return Err(format!("R2 upload HTTP {}", status));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use proptest::prelude::*;

    fn vocab_ops_strategy() -> impl Strategy<Value = Vec<(u8, u8)>> {
        prop::collection::vec((0u8..14, 0u8..5), 0..40)
    }

    fn build_profile(ops: &[(u8, u8)]) -> UserProfile {
        const WORDS: [&str; 14] = [
            "猫", "犬", "鳥", "魚", "山", "川", "海", "空", "食べる", "飲む", "走る", "書く", "読む", "見る",
        ];
        const STATUSES: [&str; 5] = ["known", "learning", "priority", "ignore", "unknown"];
        let mut p = UserProfile::default();
        for &(wi, si) in ops {
            let w = WORDS[wi as usize % WORDS.len()];
            let s = STATUSES[si as usize % STATUSES.len()];
            p.vocab.set_status_with_override(w, s, s == "unknown");
        }
        p
    }

    fn assert_vocab_pairwise_disjoint(v: &crate::vocab::VocabStore) {
        let sets = [
            ("known", &v.known),
            ("priority", &v.priority),
            ("learning", &v.learning),
            ("ignored", &v.ignored),
            ("unignored", &v.unignored),
        ];
        for i in 0..sets.len() {
            for j in (i + 1)..sets.len() {
                let overlap: Vec<&String> = sets[i].1.intersection(sets[j].1).collect();
                assert!(
                    overlap.is_empty(),
                    "VocabStore sets `{}` and `{}` overlapped on {:?}",
                    sets[i].0,
                    sets[j].0,
                    overlap
                );
            }
        }
    }

    proptest! {
        #[test]
        fn prop_merge_profiles_disjoint_monotonic_and_idempotent(
            local_ops in vocab_ops_strategy(),
            remote_ops in vocab_ops_strategy(),
            deleted_id in "[a-z0-9_-]{3,12}",
        ) {
            let mut local = build_profile(&local_ops);
            let mut remote = build_profile(&remote_ops);

            // Seed tombstone invariant check
            local.deleted_history_ids.insert(deleted_id.clone());
            remote.history.push(HistoryEntry {
                id: deleted_id.clone(),
                anime_id: "test".to_string(),
                anime_title: "Test".to_string(),
                episode_id: "ep1".to_string(),
                episode_title: "Ep 1".to_string(),
                playlist_id: None,
                playlist_name: None,
                started_at: "2026-01-01T00:00:00Z".to_string(),
                ended_at: "2026-01-01T00:10:00Z".to_string(),
                duration_secs: 600,
                toggl_entry_id: None,
                toggl_synced: false,
                toggl_error: None,
                words_looked_up: 0,
                words_marked_known: 0,
                looked_up_words: Vec::new(),
                learning_words: Vec::new(),
                known_words: Vec::new(),
                session_id: None,
                party_with: Vec::new(),
            });

            // Capture symmetric reverse-merge inputs to prove SG-013 commutativity / convergence
            let mut rev_local = remote.clone();
            let rev_remote = local.clone();
            // Also ensure legacy timestamp-0 profiles preserve known-union semantics
            let mut leg_local = local.clone();
            leg_local.vocab.word_edited_at.clear();
            let mut leg_remote = remote.clone();
            leg_remote.vocab.word_edited_at.clear();
            let expected_legacy_known: BTreeSet<String> =
                leg_local.vocab.known.union(&leg_remote.vocab.known).cloned().collect();
            merge_profiles(&mut leg_local, leg_remote);
            prop_assert_eq!(&leg_local.vocab.known, &expected_legacy_known);

            merge_profiles(&mut local, remote);
            merge_profiles(&mut rev_local, rev_remote);

            // 1. All 5 vocab sets remain strictly pairwise disjoint
            assert_vocab_pairwise_disjoint(&local.vocab);

            // 2. Commutativity / convergence: merge(A, B) == merge(B, A)
            prop_assert_eq!(&local.vocab.known, &rev_local.vocab.known);
            prop_assert_eq!(&local.vocab.learning, &rev_local.vocab.learning);
            prop_assert_eq!(&local.vocab.priority, &rev_local.vocab.priority);
            prop_assert_eq!(&local.vocab.ignored, &rev_local.vocab.ignored);
            prop_assert_eq!(&local.vocab.unignored, &rev_local.vocab.unignored);

            // 3. Tombstoned history entry never resurrects
            prop_assert!(!local.history.iter().any(|h| h.id == deleted_id));

            // 4. Idempotency: merging a profile with itself preserves all vocab sets identically
            let snap = local.clone();
            merge_profiles(&mut local, snap.clone());
            prop_assert_eq!(&local.vocab.known, &snap.vocab.known);
            prop_assert_eq!(&local.vocab.priority, &snap.vocab.priority);
            prop_assert_eq!(&local.vocab.learning, &snap.vocab.learning);
            prop_assert_eq!(&local.vocab.ignored, &snap.vocab.ignored);
            prop_assert_eq!(&local.vocab.unignored, &snap.vocab.unignored);
        }
    }

    #[test]
    fn test_sg013_cloud_merge_preserves_demotions_and_playlist_deletions_convergent() {
        // Seed identical base snapshot on Machine A and Machine B
        let mut base = UserProfile::default();
        base.vocab.apply_merged_word_state("食べる", WordStatus::Known, false, 1000);
        base.vocab.apply_merged_word_state("飲む", WordStatus::Known, false, 1000);
        base.playlists.push(Playlist {
            id: "pl-1".into(),
            name: "Night Watch".into(),
            description: "Old desc".into(),
            items: Vec::new(),
        });
        base.playlist_updated_at.insert("pl-1".into(), 1000);
        base.playlists.push(Playlist {
            id: "pl-keep".into(),
            name: "Keep Me".into(),
            description: String::new(),
            items: Vec::new(),
        });
        base.playlist_updated_at.insert("pl-keep".into(), 1000);

        // Machine A makes offline edits: demotes 食べる -> Learning, demotes 飲む -> Unknown, deletes pl-1
        let mut machine_a = base.clone();
        machine_a.vocab.apply_merged_word_state("食べる", WordStatus::Learning, false, 2000);
        machine_a.vocab.apply_merged_word_state("飲む", WordStatus::Unknown, false, 2000);
        machine_a.playlists.retain(|p| p.id != "pl-1");
        machine_a.deleted_playlist_ids.insert("pl-1".into(), 2000);

        // Machine B is stale (still has 食べる & 飲む Known and pl-1 present, plus adds its own new word)
        let mut machine_b = base.clone();
        machine_b.vocab.apply_merged_word_state("走る", WordStatus::Known, false, 1500);

        // Merge BOTH directions and repeat twice to prove full convergence!
        let mut ab = machine_a.clone();
        merge_profiles(&mut ab, machine_b.clone());
        merge_profiles(&mut ab, machine_b.clone());

        let mut ba = machine_b.clone();
        merge_profiles(&mut ba, machine_a.clone());
        merge_profiles(&mut ba, machine_a.clone());

        for (label, m) in [("A<-B", &ab), ("B<-A", &ba)] {
            assert!(
                !m.vocab.known.contains("食べる") && m.vocab.learning.contains("食べる"),
                "{}: demoted word must stay Learning",
                label
            );
            assert!(
                !m.vocab.known.contains("飲む") && !m.vocab.learning.contains("飲む"),
                "{}: demoted-to-unknown word must not revive as Known",
                label
            );
            assert!(
                m.vocab.known.contains("走る"),
                "{}: independent word from Machine B must be preserved",
                label
            );
            assert!(
                !m.playlists.iter().any(|p| p.id == "pl-1"),
                "{}: deleted playlist must NOT resurrect",
                label
            );
            assert!(
                m.playlists.iter().any(|p| p.id == "pl-keep"),
                "{}: non-deleted playlist must remain",
                label
            );
        }

        // Exact convergence between both merge orders
        assert_eq!(ab.vocab.known, ba.vocab.known);
        assert_eq!(ab.vocab.learning, ba.vocab.learning);
        assert_eq!(ab.vocab.word_edited_at, ba.vocab.word_edited_at);
        assert_eq!(
            ab.playlists.iter().map(|p| &p.id).collect::<Vec<_>>(),
            ba.playlists.iter().map(|p| &p.id).collect::<Vec<_>>()
        );
        assert_eq!(ab.deleted_playlist_ids, ba.deleted_playlist_ids);
    }

    #[test]
    fn test_parse_http_response_with_headers_extracts_etag_and_revision() {
        let raw = "HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nETag: \"rev-7\"\r\nX-Cloud-Revision: 7\r\n\r\n{\"conflict\":true,\"revision\":7}";
        let parsed = parse_http_response_with_headers(raw);
        assert_eq!(parsed.status, 409);
        assert_eq!(parsed.etag.as_deref(), Some("\"rev-7\""));
        assert_eq!(parsed.cloud_revision, Some(7));
        assert_eq!(parsed.body, "{\"conflict\":true,\"revision\":7}");
    }

    #[test]
    fn test_sec001_and_sec003_ssrf_ip_and_url_validator() {
        // Blocked IP literals (loopback, RFC1918, link-local, ULA, unspecified, broadcast, multicast, CGNAT, v4-mapped)
        for blocked in [
            "127.0.0.1",
            "127.255.255.254",
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.254",
            "192.168.1.1",
            "169.254.169.254",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "100.64.0.1",
            "::1",
            "::",
            "fc00::1",
            "fd12:3456::1",
            "fe80::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.5",
            "::ffff:169.254.169.254",
            "64:ff9b::127.0.0.1",
        ] {
            let ip: IpAddr = blocked.parse().unwrap();
            assert!(is_disallowed_ip(ip), "expected IP {} to be disallowed", blocked);
        }
        // Allowed public IPs
        for allowed in ["1.1.1.1", "8.8.8.8", "93.184.216.34", "2606:4700:4700::1111"] {
            let ip: IpAddr = allowed.parse().unwrap();
            assert!(!is_disallowed_ip(ip), "expected public IP {} to be allowed", allowed);
        }

        // Blocked URLs
        for bad_url in [
            "",
            "file:///etc/passwd",
            "ftp://example.com/a.png",
            "gopher://127.0.0.1:70/",
            "http://127.0.0.1:42172",
            "http://[::1]:42172/profile",
            "http://localhost:42172/profile",
            "http://sub.localhost/x",
            "http://printer.local/x",
            "http://metadata.google.internal/computeMetadata/v1/",
            "http://169.254.169.254/latest/meta-data/",
            "http://10.0.0.1/secret",
            "http://192.168.0.1/secret",
            "http://172.16.1.2/secret",
            "http://0.0.0.0:8080/",
            "http://0177.0.0.1/",
            "http://2130706433/",
            "http://0x7f000001/",
            "https://safe.example.com@127.0.0.1/",
            "https://example.com\\@127.0.0.1/",
            "https://example.com/\r\nX-Injected: 1",
        ] {
            assert!(
                validate_outbound_public_url(bad_url).is_err(),
                "expected URL '{}' to be rejected",
                bad_url
            );
        }

        // Allowed public URLs
        let ok1 = validate_outbound_public_url("https://sango.n8kako-mingo.workers.dev/").unwrap();
        assert_eq!(ok1.origin, "https://sango.n8kako-mingo.workers.dev");
        let ok2 = validate_outbound_public_url("https://1.1.1.1/avatar.png").unwrap();
        assert_eq!(ok2.origin, "https://1.1.1.1");

        // Bearer secret origin guard
        assert_eq!(
            secret_for_origin(
                "https://sango.example.workers.dev/profile/u1",
                "https://sango.example.workers.dev",
                "EXACT_HEAD_SENTINEL"
            ),
            "EXACT_HEAD_SENTINEL"
        );
        assert_eq!(
            secret_for_origin(
                "https://evil.example.com/profile/u1",
                "https://sango.example.workers.dev",
                "EXACT_HEAD_SENTINEL"
            ),
            ""
        );
        assert_eq!(
            secret_for_origin(
                "http://127.0.0.1:42172",
                "http://127.0.0.1:42172",
                "EXACT_HEAD_SENTINEL"
            ),
            ""
        );
    }

    #[test]
    fn test_sec001_pull_profile_never_connects_to_loopback_capture() {
        use std::net::TcpListener;
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();
        let hit = Arc::new(AtomicBool::new(false));
        let hit_bg = Arc::clone(&hit);
        let handle = std::thread::spawn(move || {
            for _ in 0..20 {
                if listener.accept().is_ok() {
                    hit_bg.store(true, Ordering::SeqCst);
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        });

        let err = pull_profile_with_rev(
            &format!("http://127.0.0.1:{}", port),
            "EXACT_HEAD_SENTINEL",
            "default",
        )
        .unwrap_err();
        assert!(
            err.to_ascii_lowercase().contains("blocked") || err.to_ascii_lowercase().contains("loopback"),
            "unexpected error: {}",
            err
        );
        let _ = handle.join();
        assert!(!hit.load(Ordering::SeqCst), "loopback capture must receive zero connections");
    }
}
