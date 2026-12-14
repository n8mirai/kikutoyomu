use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use flate2::write::GzEncoder;
use flate2::Compression;
use std::fs;
use std::io::Write;
use std::path::Path;
use tiny_http::Request;

use crate::timeutil;

pub const SESSION_COOKIE_NAME: &str = "sango_session";
pub const ENGINE_COOKIE_NAME: &str = "sango_engine_session";
pub const ENGINE_SESSION_SUBJECT: &str = "__engine_admin__";
pub const SESSION_TTL_SECS: u64 = 90 * 24 * 60 * 60; // 90 days
pub const ENGINE_TTL_SECS: u64 = 30 * 24 * 60 * 60;  // 30 days

pub use crate::digest::sha256;

/// Pure-Rust RFC 2104 HMAC-SHA256.
pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        let kh = sha256(key);
        k_block[..32].copy_from_slice(&kh);
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }
    let mut i_key_pad = [0x36u8; 64];
    let mut o_key_pad = [0x5cu8; 64];
    for i in 0..64 {
        i_key_pad[i] ^= k_block[i];
        o_key_pad[i] ^= k_block[i];
    }

    let mut inner = Vec::with_capacity(64 + msg.len());
    inner.extend_from_slice(&i_key_pad);
    inner.extend_from_slice(msg);
    let inner_hash = sha256(&inner);

    let mut outer = [0u8; 96];
    outer[..64].copy_from_slice(&o_key_pad);
    outer[64..].copy_from_slice(&inner_hash);
    sha256(&outer)
}

/// Constant-time equality comparison to prevent timing side-channels.
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[derive(Clone)]
pub struct SessionSigner {
    key: [u8; 32],
}

impl SessionSigner {
    #[cfg(test)]
    pub fn from_bytes(key: [u8; 32]) -> Self {
        Self { key }
    }

    /// Load persistent 32-byte HMAC signing key from `data/session_secret.key`,
    /// or generate a fresh CSPRNG key on first boot so sessions survive server restarts.
    pub fn load_or_create(app_root: &Path) -> Self {
        let key_path = app_root.join("data").join("session_secret.key");
        if let Ok(raw) = fs::read_to_string(&key_path) {
            if let Ok(bytes) = URL_SAFE_NO_PAD.decode(raw.trim()) {
                if bytes.len() == 32 {
                    let mut k = [0u8; 32];
                    k.copy_from_slice(&bytes);
                    return Self { key: k };
                }
            }
        }
        let mut key = [0u8; 32];
        let mut filled = false;
        #[cfg(unix)]
        {
            use std::io::Read;
            if let Ok(mut f) = fs::File::open("/dev/urandom") {
                if f.read_exact(&mut key).is_ok() {
                    filled = true;
                }
            }
        }
        if !filled {
            // Fallback high-entropy seed hashed through SHA-256
            let mut seed = Vec::with_capacity(128);
            seed.extend_from_slice(&timeutil::now_unix_millis().to_le_bytes());
            seed.extend_from_slice(&std::process::id().to_le_bytes());
            seed.extend_from_slice(app_root.to_string_lossy().as_bytes());
            let ptr_val = (&seed as *const Vec<u8>) as usize;
            seed.extend_from_slice(&ptr_val.to_le_bytes());
            key = sha256(&seed);
        }
        if let Some(p) = key_path.parent() {
            let _ = fs::create_dir_all(p);
        }
        let encoded = URL_SAFE_NO_PAD.encode(key);
        let _ = fs::write(&key_path, &encoded);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&key_path, fs::Permissions::from_mode(0o600));
        }
        Self { key }
    }

    /// Issue a signed token: `<account_id>.<exp_unix_secs>.<b64url_hmac>`
    pub fn sign(&self, account_id: &str) -> String {
        let now_secs = (timeutil::now_unix_millis().max(0) as u64) / 1000;
        let exp = now_secs.saturating_add(SESSION_TTL_SECS);
        self.sign_with_exp(account_id, exp)
    }

    pub fn sign_with_exp(&self, account_id: &str, exp_unix_secs: u64) -> String {
        let payload = format!("{}.{}", account_id, exp_unix_secs);
        let sig = hmac_sha256(&self.key, payload.as_bytes());
        format!("{}.{}", payload, URL_SAFE_NO_PAD.encode(sig))
    }

    /// Verify token signature and expiry; returns verified `account_id` if valid.
    pub fn verify(&self, token: &str) -> Option<String> {
        let mut parts = token.trim().split('.');
        let acct = parts.next()?;
        let exp_str = parts.next()?;
        let sig_b64 = parts.next()?;
        if parts.next().is_some() || acct.is_empty() || acct.len() > 96 {
            return None;
        }
        let exp: u64 = exp_str.parse().ok()?;
        let now_secs = (timeutil::now_unix_millis().max(0) as u64) / 1000;
        if now_secs > exp {
            return None;
        }
        let sig_bytes = URL_SAFE_NO_PAD.decode(sig_b64).ok()?;
        let payload = format!("{}.{}", acct, exp_str);
        let expected = hmac_sha256(&self.key, payload.as_bytes());
        if ct_eq(&sig_bytes, &expected) {
            Some(acct.to_string())
        } else {
            None
        }
    }
}

pub fn parse_cookie_value(req: &Request, name: &str) -> Option<String> {
    for h in req.headers() {
        if h.field.equiv("Cookie") {
            for pair in h.value.as_str().split(';') {
                let trimmed = pair.trim();
                if let Some((k, v)) = trimmed.split_once('=') {
                    if k.trim() == name {
                        let val = v.trim();
                        if !val.is_empty() {
                            return Some(val.to_string());
                        }
                    }
                }
            }
        }
    }
    None
}

pub fn build_session_cookie_header(token: &str, is_https: bool) -> String {
    if is_https {
        format!(
            "{}={}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age={}",
            SESSION_COOKIE_NAME, token, SESSION_TTL_SECS
        )
    } else {
        format!(
            "{}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}",
            SESSION_COOKIE_NAME, token, SESSION_TTL_SECS
        )
    }
}

pub fn build_clear_session_cookie_header(is_https: bool) -> String {
    if is_https {
        format!(
            "{}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0",
            SESSION_COOKIE_NAME
        )
    } else {
        format!(
            "{}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
            SESSION_COOKIE_NAME
        )
    }
}

pub fn build_engine_cookie_header(token: &str, is_https: bool) -> String {
    if is_https {
        format!(
            "{}={}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age={}",
            ENGINE_COOKIE_NAME, token, ENGINE_TTL_SECS
        )
    } else {
        format!(
            "{}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}",
            ENGINE_COOKIE_NAME, token, ENGINE_TTL_SECS
        )
    }
}

pub fn build_clear_engine_cookie_header(is_https: bool) -> String {
    if is_https {
        format!(
            "{}=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0",
            ENGINE_COOKIE_NAME
        )
    } else {
        format!(
            "{}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
            ENGINE_COOKIE_NAME
        )
    }
}

/// True ONLY for direct loopback requests (127.0.0.1 / localhost / [::1]) NOT forwarded through a public proxy/tunnel.
pub fn is_local_request(req: &Request) -> bool {
    let mut host_val: Option<&str> = None;
    for h in req.headers() {
        if h.field.equiv("X-Forwarded-Host")
            || h.field.equiv("X-Forwarded-Proto")
            || h.field.equiv("CF-Connecting-IP")
            || h.field.equiv("CF-Ray")
        {
            return false;
        }
        if h.field.equiv("Host") {
            host_val = Some(h.value.as_str().trim());
        }
    }
    let Some(host) = host_val else {
        return false;
    };
    let host_only = if host.starts_with('[') {
        host.split(']').next().unwrap_or("")
    } else {
        host.split(':').next().unwrap_or("")
    };
    matches!(
        host_only.to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "[::1" | "::1"
    )
}

pub fn is_https_request(req: &Request) -> bool {
    for h in req.headers() {
        if h.field.equiv("X-Forwarded-Proto") {
            return h.value.as_str().trim().eq_ignore_ascii_case("https");
        }
    }
    !is_local_request(req)
}

fn allows_gzip(value: &str) -> bool {
    value.split(',').any(|item| {
        let mut fields = item.split(';');
        fields.next().unwrap_or_default().trim().eq_ignore_ascii_case("gzip")
            && fields.all(|param| match param.split_once('=') {
                Some((name, value)) if name.trim().eq_ignore_ascii_case("q") => {
                    value.trim().parse::<f32>().is_ok_and(|q| q > 0.0 && q <= 1.0)
                }
                _ => true,
            })
    })
}

pub fn accepts_gzip(req: &Request) -> bool {
    req.headers().iter().any(|h| h.field.equiv("Accept-Encoding") && allows_gzip(h.value.as_str()))
}

pub fn if_none_match_matches(req: &Request, etag: &str) -> bool {
    fn norm(s: &str) -> &str {
        s.trim().trim_start_matches("W/").trim()
    }
    let target = norm(etag);
    req.headers().iter().any(|h| {
        h.field.equiv("If-None-Match")
            && h.value
                .as_str()
                .split(',')
                .any(|cand| {
                    let c = norm(cand);
                    c == "*" || c == target
                })
    })
}

pub struct PreparedStaticAsset {
    pub raw: &'static [u8],
    pub gzip: Option<Vec<u8>>,
    pub etag: String,
    pub content_type: &'static str,
}

pub fn prepare_static_asset(
    raw: &'static [u8],
    content_type: &'static str,
    compressible: bool,
) -> PreparedStaticAsset {
    let digest = sha256(raw);
    let etag = format!(
        "W/\"sango-a-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}\"",
        digest[0], digest[1], digest[2], digest[3], digest[4], digest[5], digest[6], digest[7]
    );
    let gzip = if compressible && raw.len() > 256 {
        compress_gzip_once(raw).filter(|g| g.len() + 32 < raw.len())
    } else {
        None
    };
    PreparedStaticAsset {
        raw,
        gzip,
        etag,
        content_type,
    }
}

/// Fast pure-Rust gzip compression for dynamic HTTP JSON payloads (> 1 KB).
pub fn compress_gzip_fast(data: &[u8]) -> Option<Vec<u8>> {
    let mut enc = GzEncoder::new(Vec::with_capacity(data.len() / 4 + 64), Compression::fast());
    enc.write_all(data).ok()?;
    let out = enc.finish().ok()?;
    if out.len() > 20 && out.starts_with(&[0x1f, 0x8b]) {
        Some(out)
    } else {
        None
    }
}

fn compress_gzip_once(data: &[u8]) -> Option<Vec<u8>> {
    let mut enc = GzEncoder::new(Vec::with_capacity(data.len() / 3 + 64), Compression::best());
    enc.write_all(data).ok()?;
    let out = enc.finish().ok()?;
    if out.len() > 20 && out.starts_with(&[0x1f, 0x8b]) {
        Some(out)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn to_hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{:02x}", b)).collect()
    }

    #[test]
    fn test_sha256_and_rfc4231_hmac_vectors() {
        // FIPS 180-4 vector for "abc"
        assert_eq!(
            to_hex(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        // RFC 4231 Test Case 2: key = "Jefe", data = "what do ya want for nothing?"
        assert_eq!(
            to_hex(&hmac_sha256(b"Jefe", b"what do ya want for nothing?")),
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn test_session_signer_roundtrip_and_tamper_rejection() {
        let signer = SessionSigner::from_bytes([0x42; 32]);
        let tok = signer.sign("u-alana-7138");
        assert_eq!(signer.verify(&tok).as_deref(), Some("u-alana-7138"));

        // Tampering with account id must fail
        let tampered = tok.replacen("u-alana-7138", "default", 1);
        assert_eq!(signer.verify(&tampered), None);

        // Expired token must fail
        let expired = signer.sign_with_exp("default", 1_000_000);
        assert_eq!(signer.verify(&expired), None);

        // Different key must fail
        let other = SessionSigner::from_bytes([0x99; 32]);
        assert_eq!(other.verify(&tok), None);
    }

    #[test]
    fn test_gzip_precompression() {
        let sample = "hello sango japanese immersion ".repeat(200);
        let gz = compress_gzip_once(sample.as_bytes()).expect("gzip should compress sample");
        assert!(gz.len() < sample.len() / 4);
        assert_eq!(&gz[..2], &[0x1f, 0x8b]);
    }
}
