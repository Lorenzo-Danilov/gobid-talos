//! OpenCode's access rules (`packages/server/src/auth.ts`, `middleware/authorization.ts`), in Rust.
//!
//! A request carries Basic `opencode:<secret>` in `Authorization`, or the same base64 in `?auth_token=`.
//! The secret is the server password, or a session token a pairing link issued: `<expiry>.<mac>`,
//! signed with a key derived from the password, so changing the password revokes every paired device.

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use hyper::Request;
use sha2::{Digest, Sha256};

const USERNAME: &str = "opencode";
const SESSION_KEY: &str = "opencode-session-v1";
/// RFC 6265bis caps cookie lifetimes at 400 days; OpenCode's sessions last as long.
const SESSION_SECONDS: u64 = 400 * 24 * 60 * 60;

fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut block = [0u8; BLOCK];
    if key.len() > BLOCK {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Sha256::new();
    inner.update(block.map(|b| b ^ 0x36));
    inner.update(message);
    let mut outer = Sha256::new();
    outer.update(block.map(|b| b ^ 0x5c));
    outer.update(inner.finalize());
    outer.finalize().into()
}

/// OpenCode's `sign`: HMAC(HMAC(password, label), payload), base64url without padding.
fn sign(password: &str, payload: &str) -> String {
    let key = hmac_sha256(password.as_bytes(), SESSION_KEY.as_bytes());
    URL_SAFE_NO_PAD.encode(hmac_sha256(&key, payload.as_bytes()))
}

fn equal(a: &str, b: &str) -> bool {
    // Compare digests, so the time taken says nothing about where the strings differ.
    Sha256::digest(a.as_bytes()) == Sha256::digest(b.as_bytes())
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default()
}

/// 16 random bytes, base64url: pairing codes and new passwords.
pub(crate) fn random_token() -> String {
    URL_SAFE_NO_PAD.encode(uuid::Uuid::new_v4().as_bytes())
}

pub(crate) fn issue_session(password: &str) -> String {
    let stamp = (now() + SESSION_SECONDS).to_string();
    let mac = sign(password, &stamp);
    format!("{stamp}.{mac}")
}

pub(crate) fn verify_session(token: &str, password: &str) -> bool {
    let Some((stamp, mac)) = token.split_once('.') else {
        return false;
    };
    // Like OpenCode, the signature is what counts: the stamp only has to be a number it signed.
    !stamp.is_empty() && stamp.bytes().all(|b| b.is_ascii_digit()) && equal(mac, &sign(password, stamp))
}

fn secret_ok(decoded: &str, password: &str) -> bool {
    let Some((user, secret)) = decoded.split_once(':') else {
        return false;
    };
    !password.is_empty() && user == USERNAME && (equal(secret, password) || verify_session(secret, password))
}

fn decode(b64: &str) -> Option<String> {
    STANDARD.decode(b64.trim()).ok().and_then(|bytes| String::from_utf8(bytes).ok())
}

fn query_token<B>(request: &Request<B>) -> Option<String> {
    let query = request.uri().query()?;
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == "auth_token").then(|| percent_decode(value))
    })
}

pub(crate) fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                match u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or(""), 16) {
                    Ok(b) => {
                        out.push(b);
                        i += 3;
                        continue;
                    }
                    Err(_) => out.push(b'%'),
                }
            }
            b'+' => out.push(b' '),
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub(crate) fn authorized<B>(request: &Request<B>, password: &str) -> bool {
    if let Some(token) = query_token(request) {
        return decode(&token).is_some_and(|d| secret_ok(&d, password));
    }
    request
        .headers()
        .get(hyper::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Basic ").or_else(|| v.strip_prefix("basic ")))
        .and_then(decode)
        .is_some_and(|d| secret_ok(&d, password))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn basic(user: &str, secret: &str) -> Request<()> {
        let header = format!("Basic {}", STANDARD.encode(format!("{user}:{secret}")));
        Request::builder().header("authorization", header).body(()).unwrap()
    }

    #[test]
    fn hmac_matches_rfc_4231_case_2() {
        let mac = hmac_sha256(b"Jefe", b"what do ya want for nothing?");
        let hex: String = mac.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(hex, "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
    }

    #[test]
    fn the_password_or_a_paired_session_lets_a_request_in() {
        let token = issue_session("pw");
        assert!(authorized(&basic("opencode", "pw"), "pw"));
        assert!(authorized(&basic("opencode", &token), "pw"));
        assert!(!authorized(&basic("opencode", &token), "another password"));
        assert!(!authorized(&basic("someone", "pw"), "pw"));
        assert!(!authorized(&basic("opencode", "wrong"), "pw"));
        assert!(!authorized(&Request::builder().body(()).unwrap(), "pw"));
        let query = format!("/api/event?auth_token={}", STANDARD.encode(format!("opencode:{token}")).replace('=', "%3D"));
        assert!(authorized(&Request::builder().uri(query).body(()).unwrap(), "pw"));
    }
}
